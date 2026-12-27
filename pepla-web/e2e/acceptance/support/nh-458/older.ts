import { execFileSync, spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { REPO, attributes } from '../infra-harness';
import { CALLS } from './calls';
import { STACKS, policyLines, resourcesOf } from '../rec-04/iam';

/**
 * Child lock nh-458.1 (HD-01, 27 Dec 2026): what the older tests leave out once the help desk's server frame is in. Each helper matches this card's
 * own table, roles, policies, rules and lines only, by exact name, and a policy only while it holds exactly the lines of support/nh-458/rules.mjs. A
 * renamed, widened or extra thing still counts against the older test. nh-458.spec.ts judges the things themselves (AC-10 and AC-12).
 */
const FN: Record<string, string> = { help_desk_me: 'helpDeskMe', help_desk_hr: 'helpDeskHr', help_desk_reader: 'helpDeskReader' };
const bare = (key: string): string => key.replace(/^infra\//, '');

/** The one new table: its label AND its name (mod-01, chat-02 AC-31, ops-05 AC-7, onb-22 AC-8, rec-08). */
export const isNh458Table = (b: { labels: string[]; body: string }): boolean =>
  b.labels[1] === 'help_desk' && (attributes(b.body).get('name') ?? '').trim() === '"naleko-people-${var.environment}-help-desk"';
export const nh458Tables = () => STACKS.flatMap((stack) => resourcesOf(stack, 'aws_dynamodb_table').filter(isNh458Table));

type Line = { action: string; resource: string; cond: unknown };
/** One printed line ("Allow action resource locks") as rules.mjs writes it; the reader prints the region by name. */
const parsed = (line: string): Line => {
  const m = /^Allow (\S+) (\S+) (null|\{.*\})$/.exec(line);
  return m ? { action: m[1]!, resource: m[2]!, cond: JSON.parse(m[3]!.replaceAll('.af-south-1.amazonaws.com', '.${var.aws_region}.amazonaws.com')) } : { action: `?${line}`, resource: '?', cond: null };
};
const known = new Map<string, boolean>();
/** True only for one of the three roles' own policies ("infra/<label>" or the label) holding exactly its lines: none missing, none extra. */
export function isNh458Policy(key: string, pairs: string[] | undefined): boolean {
  const fn = FN[bare(key)];
  if (!fn || !pairs?.length) return false;
  const input = JSON.stringify({ [fn]: pairs.map(parsed) });
  if (!known.has(input)) {
    const r = spawnSync(process.execPath, [join(__dirname, 'stand-in', 'role.mjs')], { input, encoding: 'utf8' });
    const v = JSON.parse(r.stdout)[fn] as { missing: string[]; extra: string[] };
    known.set(input, v.missing.length === 0 && v.extra.length === 0);
  }
  return known.get(input)!;
}
/** The same for a role label, read from the Terraform. */
export const isNh458RoleExact = (key: string): boolean => bare(key) in FN && isNh458Policy(key, policyLines()[`infra/${bare(key)}`]?.pairs);
/** True for one line of one of the three policies, only while that policy is exact. */
export const isNh458Grant = (line: string, key: string): boolean => isNh458RoleExact(key) && policyLines()[`infra/${bare(key)}`]!.pairs!.includes(line);
/** True for the policy block of one of the three roles, only while it is exact. */
export const isNh458PolicyBlock = (b: { labels: string[]; raw: string }): boolean =>
  b.labels[0] === 'aws_iam_role_policy' && (b.labels[1] ?? '') in FN && isNh458RoleExact(b.labels[1]!) && resourcesOf('infra', 'aws_iam_role_policy').some((x) => x.labels[1] === b.labels[1] && x.raw === b.raw);

/** True for the address of one of the three roles or its own policy ("infra/aws_iam_role.<label>"), only while the policy is exact (nh-252 AC-5). */
export const isNh458Iam = (address: string): boolean => {
  const m = /^(?:infra\/)?aws_iam_role(?:_policy)?\.(\w+)$/.exec(address);
  return !!m && isNh458RoleExact(m[1]!);
};

/** The two cleaning rules of nh-458.spec.ts AC-12, by name and prefix; any other new rule still counts (nh-435 AC-4). */
export const isNh458Rule = (r: { id: string; prefix?: string }): boolean =>
  (r.id === 'help-desk-incoming' && r.prefix === 'help-desk-incoming/') || (r.id === 'help-desk-unused' && r.prefix === 'help-desk/');

// ---------------------------------------------------------------- the permission check (nh-384 AC-10, nh-448 AC-11, nh-436-a)

const exists = (root: string, commit: string, path: string): boolean => {
  try { execFileSync('git', ['cat-file', '-e', `${commit}:${path}`], { cwd: root, stdio: 'pipe' }); return true; } catch { return false; }
};
/** True on the pull request that brings the three functions in. */
export const nh458Landing = (root: string, base: string): boolean => !exists(root, base, 'lambda/helpDeskMe/index.mjs') && exists(root, 'HEAD', 'lambda/helpDeskMe/index.mjs');

const COUNTS = /^functions read: (\d+), workflows read: (\d+), calls found: (\d+), allowed: (\d+), missing: (\d+), key missing: (\d+), could not judge: (\d+), warnings: (\d+), accepted: (\d+)$/;
const NAMES = ['functions read', 'workflows read', 'calls found', 'allowed', 'missing', 'key missing', 'could not judge', 'warnings', 'accepted'];
const squeeze = (l: string) => l.replace(/(\.m?[jt]s):\d+\)/g, '$1)').replace(/\s+/g, ' ').trim();
const minus = (xs: string[], ys: string[]): string[] => {
  const rest = [...ys];
  return xs.filter((x) => { const i = rest.indexOf(x); if (i < 0) return true; rest.splice(i, 1); return false; });
};
/** A new line may only say that the check cannot read a lock, a key or a name of one of the three functions. It may never say MISSING. */
const OURS = /^could not judge helpDesk(Me|Hr|Reader) \S+ \S+ (a condition on the statement is not understood|key module\.kms_pii\.aws_kms_key\.this: role statement on the key not fully readable|(name|input) not readable( \(transaction items\))?) \(lambda\/[\w./-]+\.mjs\)$/;

/** Every reason the check's output `mine` is not develop's `was` moved by the three new functions alone; empty when it is. The exact lines are in allow/nh-458.json. */
export function nh458MoveProblems(was: string, mine: string): string[] {
  const line = (s: string) => s.split('\n').find((x) => x.startsWith('functions read:')) ?? '';
  const [a, b] = [COUNTS.exec(line(was)), COUNTS.exec(line(mine))];
  if (!a || !b) return [`a "functions read:" line could not be read (develop: "${line(was)}", here: "${line(mine)}")`];
  const moved = Object.fromEntries(NAMES.map((n, i) => [n, Number(b[i + 1]) - Number(a[i + 1])])) as Record<string, number>;
  const why: string[] = [];
  if (moved['functions read'] !== 3) why.push(`functions read: moved by ${moved['functions read']}, this card adds three`);
  for (const n of ['workflows read', 'missing', 'key missing', 'warnings', 'accepted']) if (moved[n] !== 0) why.push(`${n}: moved by ${moved[n]}, this card does not move it`);
  const moving = (l: string) => l.startsWith('functions read:') || /^## could not judge \(\d+\)$/.test(l.trim());
  const [w, m] = [was, mine].map((s) => s.split('\n').filter((l) => l.trim() && !moving(l)).map(squeeze)) as [string[], string[]];
  const [added, gone] = [minus(m, w), minus(w, m)];
  const strange = added.filter((l) => !OURS.test(l));
  if (strange.length) why.push(`new lines that are not the three functions': ${JSON.stringify(strange)}`);
  if (gone.length) why.push(`lines that went away: ${JSON.stringify(gone)}`);
  if (moved['could not judge'] !== added.length) why.push(`could not judge: moved by ${moved['could not judge']}, but ${added.length} new lines are printed`);
  return why;
}

/** Terraform text with the one "USER#*" of helpDeskHr's own policy (its Query on Member rows) taken out once, for ten-01 AC-1; any other USER# still counts. */
export const withoutNh458MemberKey = (text: string): string => {
  const start = text.search(/resource\s+"aws_iam_role_policy"\s+"help_desk_hr"\s*\{/);
  if (start < 0) return text;
  const next = text.slice(start + 1).search(/^resource\s+"/m);
  const end = next < 0 ? text.length : start + 1 + next;
  return text.slice(0, start) + text.slice(start, end).replace(/("dynamodb:LeadingKeys"\s*=\s*\[?\s*)"USER#\*"/, '$1') + text.slice(end);
};

/** The 49 calls in the company B walk (ten-04 AC-7). No walk company has the help desk, so on dev each must answer 403 (mod-01 AC-10 holds their modules). nh-458.spec.ts AC-4 walks all 49 with it on. */
export const NH458_WALK_ROWS = Object.fromEntries(CALLS.map((c) => [c.key, { kind: 'off' as const }]));

const TYPES = ['aws_dynamodb_table', 'aws_lambda_function', 'aws_iam_role', 'aws_iam_role_policy', 'aws_cloudwatch_log_group', 'aws_cloudwatch_metric_alarm', 'aws_apigatewayv2_integration', 'aws_apigatewayv2_route',
  'aws_lambda_permission', 'aws_lambda_event_source_mapping', 'aws_lambda_function_event_invoke_config', 'aws_sqs_queue', 'aws_cloudwatch_event_rule', 'aws_cloudwatch_event_target'];
/** This card's own Terraform resources ("infra/<type>.<label>"): the types of Design section 8, with a label that starts with help_desk (chat-15 AC-12, an add-only check). */
export const isNh458Resource = (address: string): boolean => {
  const m = /^infra\/(\w+)\.help_desk(?:_\w+)?$/.exec(address);
  return !!m && TYPES.includes(m[1]!);
};
/** One of the 49 calls, on its own function. The module and pause check sits in their shared code; nh-458.spec.ts AC-6 runs all 49, off and paused (nh-395 AC-A5). */
export const isNh458Call = (key: string, fn: string): boolean => CALLS.some((c) => c.key === key && c.fn === fn);
