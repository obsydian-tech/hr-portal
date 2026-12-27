import { execFileSync, spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { REPO, attributes, blocks, stripComments, tfFiles } from '../infra-harness';
import { parseLine, type Line } from '../nh-436-a/role';

/**
 * NH-403 AC-2 and AC-9: what Terraform says about the sender address and the two roles. The roles are read the way the pins check reads them
 * (`pins.mjs iam`: one line per action and resource). Nothing here holds the address, a file's text or a list of roles.
 */
export const STACKS = ['infra', 'talent-flow-infra'] as const;
export type Stack = (typeof STACKS)[number];
const PINS_MJS = join(__dirname, '..', 'pins', 'pins.mjs');

function filesUnder(dir: string, keep: RegExp): string[] {
  return readdirSync(dir).filter((f) => f !== '.terraform' && f !== 'node_modules').flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? filesUnder(p, keep) : keep.test(f) ? [p] : [];
  });
}
/** Every setting whose name says it is a sender or the organiser, in any .tf file of the stack: { where, name, value }. */
export function senderSettings(stack: Stack): { where: string; name: string; value: string }[] {
  return filesUnder(join(REPO, stack), /\.tf$/).flatMap((file) => {
    const src = stripComments(readFileSync(file, 'utf8'));
    return [...src.matchAll(/^[ \t]*"?([A-Z][A-Z0-9_]*(?:SENDER|ORGANISER)[A-Z0-9_]*)"?[ \t]*[=:][ \t]*([^\n]*?)[ \t]*,?[ \t]*$/gm)]
      .map((m) => ({ where: `${relative(REPO, file)}:${src.slice(0, m.index).split('\n').length}`, name: m[1]!, value: m[2]! }));
  });
}
/** What a setting's value comes to in its stack: `local.x` is followed to what the local holds, anything else stays as written. */
export function followed(stack: Stack, value: string): string {
  let v = value.replace(/^"\$\{(.*)\}"$/, '$1').trim();
  for (let i = 0; i < 5; i++) {
    const name = /^local\.([A-Za-z0-9_]+)$/.exec(v)?.[1];
    if (!name) return v;
    const next = blocks(tfFiles(join(REPO, stack)), 'locals').map((b) => attributes(b.body).get(name)).find((x) => x !== undefined);
    if (next === undefined) return v;
    v = next.replace(/^"\$\{(.*)\}"$/, '$1').trim();
  }
  return v;
}
/** The default of `variable "sender_email"` of the stack ('' when there is none or it is not one plain text). */
export function senderDefault(stack: Stack): { count: number; value: string } {
  const found = blocks(tfFiles(join(REPO, stack)), 'variable').filter((b) => b.labels[0] === 'sender_email');
  return { count: found.length, value: /^"([^"$]*)"$/.exec(attributes(found[0]?.body ?? '').get('default') ?? '')?.[1] ?? '' };
}
/** Lines of a .tfvars file that set sender_email (there should be none: the default is the one place). */
export const senderTfvars = (stack: Stack): string[] => filesUnder(join(REPO, stack), /\.tfvars(\.json)?$/)
  .filter((f) => /(^|\n)\s*"?sender_email"?\s*[=:]/.test(readFileSync(f, 'utf8'))).map((f) => relative(REPO, f));

/** The environment settings of the Lambda named `fn` (its name may come from a local; whitespace is taken out of each value). */
export function settingsOf(fn: string): { stack: Stack; env: Map<string, string> } | undefined {
  for (const stack of STACKS) {
    for (const b of blocks(tfFiles(join(REPO, stack)), 'resource')) {
      if (b.labels[0] !== 'aws_lambda_function' || followed(stack, attributes(b.body).get('function_name') ?? '') !== `"${fn}"`) continue;
      const vars = /\bvariables\s*=\s*(?:merge\([^{]*)?\{([\s\S]*?)\n\s*\}/.exec(b.body)?.[1] ?? '';
      return { stack, env: attributes(vars) };
    }
  }
  return undefined;
}

export type Owners = Record<string, string[]>;
const cache = new Map<string, Owners>();
/** Every IAM line of the repository by its owner, as the pins check reads them, on disk or at a commit. */
export function iamOwners(at?: string): Owners {
  const k = at ?? '';
  if (!cache.has(k)) {
    const r = spawnSync(process.execPath, [PINS_MJS, 'iam', '--root', REPO, ...(at ? ['--at', at] : [])], { cwd: REPO, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
    const j = JSON.parse(r.stdout) as { owners?: Record<string, { lines?: string[] }> };
    cache.set(k, Object.fromEntries(Object.entries(j.owners ?? {}).map(([o, v]) => [o, v.lines ?? []])));
  }
  return cache.get(k)!;
}
export const statements = (lines: string[] | undefined): Line[] => (lines ?? []).filter((l) => /^(Allow|Deny) /.test(l)).map(parseLine);
/** The entries of the PII key's read list, one per role. */
export function readList(owners: Owners): string[] {
  const line = (owners['infra/module.kms_pii'] ?? []).find((l) => /^dynamodb_read_role_arns = /.test(l)) ?? '';
  return [...line.replace(/^dynamodb_read_role_arns = \[/, '').matchAll(/"[^"]*"|[^,\]\s]+/g)].map((m) => m[0]);
}
/** True on the pull request that brings the build in: the start has no sender_email variable and this tree has one. */
export function landing(base: string): boolean {
  let was = '';
  try { was = execFileSync('git', ['show', `${base}:infra/variables.tf`], { cwd: REPO, encoding: 'utf8', stdio: 'pipe' }); } catch { /* no such file then */ }
  return !/variable\s+"sender_email"/.test(was) && senderDefault('infra').count > 0;
}
