import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { policyLines, resourcesOf } from '../rec-04/iam';

/**
 * Child lock nh-545.1 (1 Jan 2027): what the older tests that count or list every AWS part leave out for phoneHr, the phone's read-only function. First part: what the
 * older permission-check tests (nh-384 AC-10, nh-436-a AC-A6, nh-448 AC-11) allow on the pull request that brings it in: one function more, and only the lines "could
 * not judge phoneHr ..." that allow/nh-545.json holds. Nothing may go missing and no line may go away. Second part: its role, its policy only while it holds exactly
 * the lines of allow/nh-545.json, and its eight Terraform resources, by exact label. What the role may do is judged in nh-545.spec.ts AC-8.
 */
const ALLOWED = (): { iam: { role: string; line: string }[]; permission_lines: string[] } => JSON.parse(readFileSync(join(__dirname, '..', '..', 'allow', 'nh-545.json'), 'utf8'));
const exists = (root: string, commit: string, path: string): boolean => {
  try { execFileSync('git', ['cat-file', '-e', `${commit}:${path}`], { cwd: root, stdio: 'pipe' }); return true; } catch { return false; }
};
const CODE = 'lambda/phoneHr/index.mjs';
/** True on the pull request that brings the function in (the base does not have it yet, this tree does). */
export const nh545Landing = (root: string, base: string): boolean => !exists(root, base, CODE) && exists(root, 'HEAD', CODE);

const COUNTS = /^functions read: (\d+), workflows read: (\d+), calls found: (\d+), allowed: (\d+), missing: (\d+), key missing: (\d+), could not judge: (\d+), warnings: (\d+), accepted: (\d+)$/;
const NAMES = ['functions read', 'workflows read', 'calls found', 'allowed', 'missing', 'key missing', 'could not judge', 'warnings', 'accepted'];
const squeezed = (l: string): string => l.replace(/\s+/g, ' ').trim();
/** A printed line without its code location: this card moves shared reads to other files. */
export const bare = (l: string): string => squeezed(l).replace(/ \([\w./-]+:\d+\)$/, '');
/** Every reason the check's output `mine` is not develop's `was` moved by NH-545 alone; empty when it is. */
export function nh545MoveProblems(was: string, mine: string): string[] {
  const line = (s: string) => s.split('\n').find((x) => x.startsWith('functions read:')) ?? '';
  const [a, b] = [COUNTS.exec(line(was)), COUNTS.exec(line(mine))];
  if (!a || !b) return [`a "functions read:" line could not be read (develop: "${line(was)}", here: "${line(mine)}")`];
  const why: string[] = [];
  const moved = Object.fromEntries(NAMES.map((n, i) => [n, Number(b[i + 1]) - Number(a[i + 1])])) as Record<string, number>;
  if (moved['functions read'] !== 1) why.push(`functions read: moved by ${moved['functions read']}, this card moves it by 1`);
  for (const n of ['workflows read', 'missing', 'key missing', 'warnings', 'accepted']) if (moved[n] !== 0) why.push(`${n}: moved by ${moved[n]}, this card does not move it`);
  const moving = (l: string) => l.startsWith('functions read:') || /^## could not judge \(\d+\)$/.test(l.trim());
  const [w, m] = [was, mine].map((s) => new Set(s.split('\n').filter((l) => l.trim() && !moving(l)).map(bare))) as [Set<string>, Set<string>];
  const added = [...m].filter((l) => !w.has(l)).sort();
  const gone = [...w].filter((l) => !m.has(l));
  const want = [...new Set(ALLOWED().permission_lines.map(squeezed))].sort();
  if (gone.length) why.push(`lines that went away: ${JSON.stringify(gone)}`);
  if (JSON.stringify(added) !== JSON.stringify(want)) why.push(`the new lines are not phoneHr's own: ${JSON.stringify(added.filter((l) => !want.includes(l)))} extra, ${JSON.stringify(want.filter((l) => !added.includes(l)))} not there`);
  return why;
}

// ---------------------------------------------------------------- what the older tests that list or count every AWS part leave out

const ordered = (v: unknown): unknown => (Array.isArray(v) ? [...v].sort() : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, ordered(x)])) : v);
/** One line of a policy in one spelling, whichever reader it came from. */
const same = (l: string): string => {
  const m = /^(\S+ \S+ \S+) (.*)$/s.exec(l.replaceAll('${var.aws_region}', 'af-south-1').replaceAll('${var.aws_account_id}', '000000000000').replace(/\$\{([\w.]+)\}/g, '$1'));
  return m ? `${m[1]} ${JSON.stringify(ordered(JSON.parse(m[2]!)))}` : l;
};
const POLICY = (): string[] => ALLOWED().iam.filter((x) => x.role === 'infra/aws_iam_role_policy.phone_hr' && /^(Allow|Deny) /.test(x.line)).map((x) => same(x.line)).sort();
/** True only for phoneHr's own policy while it holds exactly the lines of the allow file: none missing, none extra. */
export const isNh545Policy = (key: string, pairs: string[] | undefined): boolean => key.replace(/^infra\//, '') === 'phone_hr' && POLICY().length > 0 && JSON.stringify((pairs ?? []).map(same).sort()) === JSON.stringify(POLICY());
/** The same for the role, read from the Terraform. */
export const isNh545RoleExact = (key: string): boolean => /^(infra\/)?phone_hr$/.test(key) && isNh545Policy('phone_hr', policyLines()['infra/phone_hr']?.pairs);
/** The address of the role or its own policy, only while the policy is exact (nh-252 AC-5). */
export const isNh545Iam = (address: string): boolean => /^(infra\/)?aws_iam_role(_policy)?\.phone_hr$/.test(address) && isNh545RoleExact('phone_hr');
/** True for the policy's own Terraform block, only while the policy is exact (nh-365 AC-4). */
export const isNh545PolicyBlock = (b: { labels: string[]; raw: string }): boolean =>
  b.labels[0] === 'aws_iam_role_policy' && b.labels[1] === 'phone_hr' && isNh545RoleExact('phone_hr') && resourcesOf('infra', 'aws_iam_role_policy').some((x) => x.labels[1] === 'phone_hr' && x.raw === b.raw);
/** This card's eight Terraform resources, by exact type and label (chat-15 AC-12, an add-only check). */
const RESOURCES = ['aws_cloudwatch_log_group.phone_hr', 'aws_iam_role.phone_hr', 'aws_iam_role_policy.phone_hr', 'aws_lambda_function.phone_hr', 'aws_apigatewayv2_integration.phone_hr', 'aws_lambda_permission.phone_hr',
  'aws_apigatewayv2_route.phone_needs_you', 'aws_apigatewayv2_route.phone_search'];
export const isNh545Resource = (address: string): boolean => address.startsWith('infra/') && RESOURCES.includes(address.slice('infra/'.length));

/** phoneHr's one entry on the personal-data key's list of readers (infra/kms.tf). */
export const NH545_KMS_READER = 'aws_iam_role.phone_hr.arn';
const KMS_READER = NH545_KMS_READER;
export const isNh545KmsEntry = (entry: string): boolean => entry.replace(/["\s]/g, '') === KMS_READER;
/** infra/kms.tf with that line, and the comment lines directly above it, taken out once, for older checks that compare the file. */
export const withoutNh545KmsLine = (text: string): string => text.replace(/(?:^[ \t]*#[^\n]*NH-545[^\n]*\n)*^[ \t]*aws_iam_role\.phone_hr\.arn,[ \t]*\n/m, '');
/** Its name on the lists of watched functions (infra/alarms.tf, infra/dashboards.tf). */
export const NH545_FN = 'phoneHr';
