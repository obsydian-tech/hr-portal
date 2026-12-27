import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { REPO } from '../infra-harness';

/**
 * NH-436 step A (S-4), lock nh-436-a: helpers that read sendPersonRequestEmail's role from Terraform and the table calls the real handler
 * sends. Spec: onboarding-cards/specs/NH-436.md D-436.1 to D-436.5, AC-A1 to AC-A6. The contract the tests pin beyond the spec's words is in
 * cards/nh-436-a.md (T-436A.n).
 *
 * The role is read the way the pins check reads it (`pins.mjs iam`: one line per action and resource, the condition as JSON with its keys
 * sorted). Nothing is copied from the .tf file into a test: the attribute list and the key pattern are read at run time (T-436A.1).
 */
export const PINS_MJS = join(__dirname, '..', 'pins', 'pins.mjs');
export const ROLE_LABEL = 'send_person_request_email';
export const OWNER = `infra/aws_iam_role_policy.${ROLE_LABEL}`;
export const TBL = 'aws_dynamodb_table.core_people.arn';

export type Line = { effect: string; action: string; resource: string; cond: Record<string, Record<string, unknown>> | null; raw: string };

/** Every line pins.mjs prints for the role's inline policy (statement lines only, `name =` and `role =` left out). */
export function roleLines(root = REPO): Line[] {
  const r = spawnSync(process.execPath, [PINS_MJS, 'iam', '--root', root], { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  let iam: { owners?: Record<string, { lines?: string[] }> } = {};
  try { iam = JSON.parse(r.stdout); } catch { /* read as no lines: every test then fails */ }
  return (iam.owners?.[OWNER]?.lines ?? []).filter((l) => /^(Allow|Deny) /.test(l)).map(parseLine);
}

/** "Allow dynamodb:GetItem aws_dynamodb_table.core_people.arn {...}" as its four parts. */
export function parseLine(raw: string): Line {
  const m = /^(Allow|Deny) (\S+) (\S+) (.*)$/.exec(raw);
  if (!m) return { effect: '', action: '', resource: '', cond: null, raw };
  let cond: Line['cond'] = null;
  try { cond = JSON.parse(m[4]!); } catch { cond = { unreadable: { text: m[4] } }; }
  return { effect: m[1]!, action: m[2]!, resource: m[3]!, cond, raw };
}

/** A condition value as a list (IAM reads "x" and ["x"] the same). */
export const list = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : v === undefined || v === null ? [] : [String(v)]);

/** IAM StringLike: `*` is any run of characters (none included), `?` is one character, everything else is itself; case counts. */
export function iamLike(pattern: string, value: string): boolean {
  const re = pattern.split('').map((c) => (c === '*' ? '.*' : c === '?' ? '.' : c.replace(/[.+^${}()|[\]\\]/g, '\\$&'))).join('');
  return new RegExp(`^${re}$`, 's').test(value);
}

/** The attribute list and key patterns of the role's UpdateItem line, read from Terraform (empty when the line is not there). */
export function writeRule(lines: Line[]): { attributes: string[]; leading: string[]; returnValues: string[]; line?: Line } {
  const u = lines.filter((l) => l.effect === 'Allow' && l.action === 'dynamodb:UpdateItem');
  const line = u.length === 1 ? u[0] : undefined;
  const c = line?.cond ?? {};
  return {
    attributes: list(c['ForAllValues:StringEquals']?.['dynamodb:Attributes']),
    leading: list(c['ForAllValues:StringLike']?.['dynamodb:LeadingKeys']),
    returnValues: list(c['StringEqualsIfExists']?.['dynamodb:ReturnValues']),
    line,
  };
}

// ---------------------------------------------------------------- the names a table call names (AWS: the top-level attributes)

const FUNCTIONS = new Set(['attribute_exists', 'attribute_not_exists', 'attribute_type', 'begins_with', 'contains', 'size', 'if_not_exists', 'list_append']);
const WORDS = new Set(['SET', 'REMOVE', 'ADD', 'DELETE', 'AND', 'OR', 'NOT', 'IN', 'BETWEEN']);

/**
 * The top-level attribute names one expression names (T-436A.3): every name or `#placeholder` (read through ExpressionAttributeNames) that
 * is not a function, a key word or a `:value`, and is not a nested part (after a `.`); a path `a.b[0]` counts as `a`. A placeholder that is
 * not in ExpressionAttributeNames is kept as written, so it can never pass as a listed name.
 */
export function namesInExpression(expr: string | undefined, names: Record<string, string> = {}): string[] {
  if (!expr) return [];
  const out: string[] = [];
  const re = /(\.?)(#[A-Za-z0-9_]+|:[A-Za-z0-9_]+|[A-Za-z_][A-Za-z0-9_]*)(\s*\()?/g;
  for (const m of expr.matchAll(re)) {
    const [, dot, tok, call] = m;
    if (dot || tok!.startsWith(':')) continue;
    if (call && FUNCTIONS.has(tok!)) continue;
    if (WORDS.has(tok!.toUpperCase()) && !tok!.startsWith('#')) continue;
    out.push(tok!.startsWith('#') ? (Object.hasOwn(names, tok!) ? names[tok!]! : tok!) : tok!);
  }
  return out;
}

/** Every top-level attribute name one UpdateItem input names: its Key, UpdateExpression, ConditionExpression and ExpressionAttributeNames. */
export function namesOfUpdate(input: any): string[] {
  const names: Record<string, string> = input?.ExpressionAttributeNames ?? {};
  return [...new Set([
    ...Object.keys(input?.Key ?? {}),
    ...namesInExpression(input?.UpdateExpression, names),
    ...namesInExpression(input?.ConditionExpression, names),
    ...Object.values(names).map((n) => String(n).split(/[.[]/)[0]!),
  ])].sort();
}

/** A key value as text: a raw AttributeValue ({ S: "..." }) or a plain string. */
export const keyText = (v: any): string => (v && typeof v === 'object' && 'S' in v ? String(v.S) : typeof v === 'string' ? v : JSON.stringify(v ?? null));

/** The partition key value a GetItem or Query sends (a Query's from `pk = :x` in its KeyConditionExpression). */
export function partitionOf(op: string | undefined, input: any): string | undefined {
  if (op === 'GetItem' || op === 'UpdateItem') return input?.Key?.pk === undefined ? undefined : keyText(input.Key.pk);
  if (op === 'Query') {
    const names: Record<string, string> = input?.ExpressionAttributeNames ?? {};
    const m = /(#[A-Za-z0-9_]+|\bpk\b)\s*=\s*(:[A-Za-z0-9_]+)/.exec(String(input?.KeyConditionExpression ?? ''));
    if (!m) return undefined;
    if (m[1] !== 'pk' && names[m[1]!] !== 'pk') return undefined;
    const v = input?.ExpressionAttributeValues?.[m[2]!];
    return v === undefined ? undefined : keyText(v);
  }
  return undefined;
}
