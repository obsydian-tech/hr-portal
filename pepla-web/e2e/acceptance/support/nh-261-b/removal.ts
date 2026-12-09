import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { blocks, stripComments, type Block } from '../infra-harness';
import { ROOT, textAt } from '../rec-06.2/terraform';

/**
 * NH-261 step B: the public employee lookup (GET /v1/employees/lookup, Lambda lookupEmployeeEmail, Terraform name lookup_employee_email)
 * is taken away for good. Spec: /mnt/project-files/onboarding-cards/specs/NH-261.md (D-261.3 remove it all, D-261.4 keep the log group).
 *
 * Shared by nh-261-b.spec.ts and by the older locked tests this removal touches (child locks nh-261.1, chat-15.12, be-18.5, mod-01.18,
 * nh-252.3, onb-21.1, onb-22.11, rec-05-kms.2, rec-09-kms.1, rec-06.1.3, rec-16.9, rec-15b.7, rec-15c.6, rec-15d.5, ten-03.21, ten-02.14,
 * ten-04.12). Those tests excuse ONLY the lookup's own things, and ONLY when lookupGone() is true, so a half-done removal is not hidden
 * by them (nh-261-b.spec.ts judges the removal itself). Nothing here runs Terraform or calls AWS.
 */
export { ROOT, textAt };
export const FN = 'lookupEmployeeEmail';
export const TF = 'lookup_employee_email';
export const ROUTE = 'GET /v1/employees/lookup';
export const PATH = '/v1/employees/lookup';
export const ROLE_ARN = `aws_iam_role.${TF}.arn`;
export const LAMBDA_DIR = join(ROOT, 'lambda', FN);
/** The six Terraform blocks the removal takes away (spec section 2, items 1 to 3). */
export const GONE_BLOCKS = [
  `resource.aws_apigatewayv2_integration.${TF}`,
  `resource.aws_apigatewayv2_route.${TF}`,
  `resource.aws_lambda_permission.${TF}`,
  `resource.aws_lambda_function.${TF}`,
  `resource.aws_iam_role.${TF}`,
  `resource.aws_iam_role_policy.${TF}`,
].sort();
/** D-261.4: the log group stays, so infra/cloudwatch.tf may keep naming it, on these lines only. */
export const LOG_GROUP_LINE = /^\s*"\/aws\/lambda\/lookupEmployeeEmail",?\s*$/;

const STACKS = ['infra', 'talent-flow-infra'];
const SKIP_DIRS = new Set(['.terraform', 'node_modules', '.git']);

/** Every file under a folder of the repository now (relative paths), .terraform and node_modules left out. */
export function filesUnder(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    if (!existsSync(d)) return;
    for (const n of readdirSync(d)) {
      if (SKIP_DIRS.has(n)) continue;
      const p = join(d, n);
      if (statSync(p).isDirectory()) walk(p);
      else out.push(relative(ROOT, p));
    }
  };
  walk(join(ROOT, dir));
  return out.sort();
}

/** Lines of the Terraform stacks that still name the lookup (log-group lines of infra/cloudwatch.tf excepted), as "file:line: text". */
export function terraformMentions(): string[] {
  const found: string[] = [];
  for (const stack of STACKS) {
    for (const f of filesUnder(stack)) {
      if (/\.(zip|png|jpg)$/.test(f)) continue;
      const lines = readFileSync(join(ROOT, f), 'utf8').split('\n');
      lines.forEach((l, i) => {
        if (!/lookup_employee_email|lookupEmployeeEmail|\/v1\/employees\/lookup\b/.test(l)) return;
        if (f === 'infra/cloudwatch.tf' && LOG_GROUP_LINE.test(l)) return;
        found.push(`${f}:${i + 1}: ${l.trim()}`);
      });
    }
  }
  return found;
}

/**
 * True when the removal is whole in this tree: the Lambda folder is gone, no Terraform names the lookup outside the kept log-group lines,
 * and neither API description holds the path. The older tests' child locks excuse the lookup's own lines only when this is true.
 */
export function lookupGone(): boolean {
  if (existsSync(LAMBDA_DIR)) return false;
  if (terraformMentions().length) return false;
  for (const f of ['api/openapi.yaml', 'lambda/serveDocs/spec.yaml']) {
    const p = join(ROOT, f);
    if (existsSync(p) && /^\s{2}\/v1\/employees\/lookup:\s*$/m.test(readFileSync(p, 'utf8'))) return false;
  }
  return true;
}

/** True when a policy key, role key or Terraform address names the lookup's own role, policy or function (and nothing else). */
export const isLookupKey = (key: string): boolean => new RegExp(`(^|[./:\\s])(${TF}|${FN})($|[.\\s:-])|naleko-${FN}-(role|policy)`).test(key);
/** True for the one key-list entry the removal takes out of kms_pii's allowed_role_arns. */
export const isLookupArn = (entry: string): boolean => entry.replace(/[\s,]/g, '') === ROLE_ARN;

/** Every .tf file of a stack (modules included) at a commit: repository path -> text. */
export function stackAt(base: string, stack: string): Map<string, string> {
  const names = execFileSync('git', ['ls-tree', '-r', '--name-only', base, `${stack}/`], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    .split('\n').filter((n) => n.endsWith('.tf'));
  return new Map(names.map((n) => [n, textAt(base, n) ?? '']));
}
/** Every .tf file of a stack (modules included) now: repository path -> text. */
export function stackNow(stack: string): Map<string, string> {
  return new Map(filesUnder(stack).filter((f) => f.endsWith('.tf')).map((f) => [f, readFileSync(join(ROOT, f), 'utf8')]));
}

const KINDS = ['resource', 'data', 'module', 'output', 'variable', 'locals', 'moved', 'removed', 'import', 'provider', 'terraform', 'check'];
/** Top-level blocks of a set of files, keyed "kind.label.label" (in a module folder the folder comes first; locals, terraform and provider by file and position). Value: text without comments or spaces. */
export function blockMap(files: Map<string, string>): Map<string, string> {
  const out = new Map<string, string>();
  for (const [path, text] of files) {
    const folder = path.split('/').slice(0, -1).join('/');
    const scope = folder === 'infra' || folder === 'talent-flow-infra' ? '' : `${folder}:`;
    const src = stripComments(text);
    const seen = new Map<string, number>();
    for (const b of topLevel(src)) {
      if (!KINDS.includes(b.kind)) continue;
      let key = `${scope}${[b.kind, ...b.labels].join('.')}`;
      if (!b.labels.length) { const n = (seen.get(`${path}:${b.kind}`) ?? 0) + 1; seen.set(`${path}:${b.kind}`, n); key = `${path}:${b.kind}#${n}`; }
      out.set(key, b.raw.replace(/\s+/g, ''));
    }
  }
  return out;
}

/** Blocks at depth 0 of comment-free HCL. */
function topLevel(src: string): { kind: string; labels: string[]; raw: string }[] {
  const out: { kind: string; labels: string[]; raw: string }[] = [];
  const re = /^([A-Za-z_][A-Za-z0-9_]*)((?:[ \t]+"[^"]*")*)[ \t]*\{/gm;
  let depth = 0;
  let i = 0;
  for (let m = re.exec(src); m; m = re.exec(src)) {
    // depth at m.index
    for (; i < m.index; i++) depth += depthStep(src, i);
    if (depth !== 0) continue;
    const open = m.index + m[0].length - 1;
    const end = closeAt(src, open);
    out.push({ kind: m[1]!, labels: [...m[2]!.matchAll(/"([^"]*)"/g)].map((l) => l[1]!), raw: src.slice(m.index, end) });
    i = end;
    re.lastIndex = end;
  }
  return out;
}
function depthStep(src: string, i: number): number {
  const c = src[i];
  return c === '{' ? 1 : c === '}' ? -1 : 0;
}
function closeAt(src: string, open: number): number {
  let d = 0;
  let inStr = false;
  for (let i = open; i < src.length; i++) {
    const c = src[i];
    if (inStr) { if (c === '\\') i++; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true;
    else if (c === '{') d++;
    else if (c === '}') { d--; if (d === 0) return i + 1; }
  }
  return src.length;
}

/** The entries of a list attribute `name = [ ... ]` inside a block body (comments stripped), as written, spaces removed. */
export function listOf(body: string, name: string): string[] | null {
  const src = stripComments(body);
  const m = new RegExp(`(^|\\n)\\s*${name}\\s*=\\s*\\[`).exec(src);
  if (!m) return null;
  const open = m.index + m[0].length - 1;
  let d = 0;
  let inStr = false;
  let cur = '';
  const items: string[] = [];
  for (let i = open; i < src.length; i++) {
    const c = src[i]!;
    if (inStr) { cur += c; if (c === '\\') { cur += src[++i]; } else if (c === '"') inStr = false; continue; }
    if (c === '"') { inStr = true; cur += c; continue; }
    if (c === '[' || c === '{' || c === '(') { d++; if (d === 1) continue; }
    if (c === ']' || c === '}' || c === ')') { d--; if (d === 0) break; }
    if (c === ',' && d === 1) { if (cur.trim()) items.push(cur.replace(/\s+/g, '')); cur = ''; continue; }
    cur += c;
  }
  if (cur.trim()) items.push(cur.replace(/\s+/g, ''));
  return items;
}

/** A module block of infra/ by name, from a file map. */
export function moduleBody(files: Map<string, string>, name: string): Block | undefined {
  for (const [path, text] of files) {
    if (path.split('/').length !== 2) continue;
    const src = stripComments(text);
    const re = new RegExp(`^module\\s+"${name}"\\s*\\{`, 'm');
    const m = re.exec(src);
    if (!m) continue;
    const open = m.index + m[0].length - 1;
    const end = closeAt(src, open);
    return { file: path, labels: [name], body: src.slice(open + 1, end - 1), start: m.index, raw: src.slice(m.index, end), source: text };
  }
  return undefined;
}
export { blocks };

// ---------------------------------------------------------------- for the older tests' child locks

let goneCache: boolean | undefined;
/** lookupGone(), read once per test process. */
export const gone = (): boolean => (goneCache ??= lookupGone());
/** The six resource types the removal deletes. */
const GONE_TYPES = ['aws_apigatewayv2_integration', 'aws_apigatewayv2_route', 'aws_lambda_permission', 'aws_lambda_function', 'aws_iam_role', 'aws_iam_role_policy'];
/**
 * True for an infra/ address of one of the six removed blocks, written any of the ways the older tests write it ("infra/aws_iam_role.x",
 * "aws_iam_role.x", "infra/x" for a role policy, or the bare name), and only when the removal is whole (gone()). Never true for talent-flow-infra/.
 */
export function excusedAddr(addr: string): boolean {
  if (!gone()) return false;
  const a = addr.replace(/^infra[/:]/, '');
  if (a.startsWith('talent-flow-infra')) return false;
  if (a === TF) return true;
  const [type, name, ...rest] = a.split('.');
  return rest.length === 0 && name === TF && GONE_TYPES.includes(type!);
}
/** True for the one kms_pii allowed_role_arns entry the removal takes out, and only when the removal is whole. */
export const excusedArn = (entry: string): boolean => gone() && entry.replace(/[\s,]/g, '') === ROLE_ARN;
/** True for "lookupEmployeeEmail" in the alarm or dashboard Lambda list, and only when the removal is whole. */
export const excusedName = (name: string): boolean => gone() && name.replace(/[\s",]/g, '') === FN;
/** The base list as it is after the removal: the lookup's own entry taken out (only when the removal is whole). */
export const baseWithoutLookup = <T extends string>(list: T[], is: (x: string) => boolean = excusedArn): T[] => list.filter((x) => !is(x));

/**
 * For the tests that pin infra/kms.tf by hash: the file as it was before the removal, the one lookup line put back where it stood (after
 * review_document_verification's line, in allowed_role_arns). Only when the removal is whole and the line is not there; otherwise the text as is.
 */
export function withLookupKmsLine(text: string): string {
  if (!gone() || text.includes(ROLE_ARN)) return text;
  const anchor = '    aws_iam_role.review_document_verification.arn,\n';
  const i = text.indexOf(anchor);
  if (i < 0 || text.indexOf(anchor, i + 1) >= 0) return text;
  return text.slice(0, i + anchor.length) + `    ${ROLE_ARN},\n` + text.slice(i + anchor.length);
}
