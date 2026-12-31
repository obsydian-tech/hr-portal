import { execFileSync } from 'node:child_process';
import { attributes } from '../infra-harness';
import { STACKS, policyLines, resourcesOf } from '../rec-04/iam';

/**
 * Child lock nh-527.1 (31 Dec 2026, PH-07). First part: what the older permission-check tests (nh-384 AC-10, nh-436-a AC-A6, nh-448 AC-11) allow on the pull
 * request that brings myPhones in: one function more, its one PutItem and its one DeleteItem on the phones table, and for each of the two that the check
 * cannot read the key rule and the encryption key's rule on the role. Nothing else may move and nothing may go away. allow/nh-527.json holds the lines.
 * Second part (below): what the older tests that list or count every AWS part leave out.
 */
const exists = (root: string, commit: string, path: string): boolean => {
  try { execFileSync('git', ['cat-file', '-e', `${commit}:${path}`], { cwd: root, stdio: 'pipe' }); return true; } catch { return false; }
};
const CODE = 'lambda/myPhones/index.mjs';
/** True on the pull request that brings the function in (the base does not have it yet, this tree does). */
export const nh527Landing = (root: string, base: string): boolean => !exists(root, base, CODE) && exists(root, 'HEAD', CODE);

const COUNTS = /^functions read: (\d+), workflows read: (\d+), calls found: (\d+), allowed: (\d+), missing: (\d+), key missing: (\d+), could not judge: (\d+), warnings: (\d+), accepted: (\d+)$/;
const NAMES = ['functions read', 'workflows read', 'calls found', 'allowed', 'missing', 'key missing', 'could not judge', 'warnings', 'accepted'];
const MOVES: Record<string, number> = { 'functions read': 1, 'calls found': 2, 'could not judge': 4 };
export const LINES = ['PutItem', 'DeleteItem'].flatMap((op) => ['a condition on the statement is not understood', 'key module.kms_pii.aws_kms_key.this: role statement on the key not fully readable']
  .map((why) => `could not judge myPhones dynamodb:${op} table/naleko-people-dev-phones ${why}`)).sort();

/** A printed line with its spaces squeezed and its code location "(lambda/...)" taken off. */
export const bare = (l: string): string => l.replace(/\s+/g, ' ').trim().replace(/ \(lambda\/(myPhones\/[\w./-]+|shared\/phones)\.mjs:\d+\)$/, '');
const minus = (xs: string[], ys: string[]): string[] => {
  const rest = [...ys];
  return xs.filter((x) => { const i = rest.indexOf(x); if (i < 0) return true; rest.splice(i, 1); return false; });
};
/** Every reason the check's output `mine` is not develop's `was` moved by NH-527 alone; empty when it is. */
export function nh527MoveProblems(was: string, mine: string): string[] {
  const line = (s: string) => s.split('\n').find((x) => x.startsWith('functions read:')) ?? '';
  const [a, b] = [COUNTS.exec(line(was)), COUNTS.exec(line(mine))];
  if (!a || !b) return [`a "functions read:" line could not be read (develop: "${line(was)}", here: "${line(mine)}")`];
  const why: string[] = [];
  NAMES.forEach((n, i) => { const moved = Number(b[i + 1]) - Number(a[i + 1]); if (moved !== (MOVES[n] ?? 0)) why.push(`${n}: moved by ${moved}, this card moves it by ${MOVES[n] ?? 0}`); });
  const moving = (l: string) => l.startsWith('functions read:') || /^## could not judge \(\d+\)$/.test(l.trim());
  const [w, m] = [was, mine].map((s) => s.split('\n').filter((l) => l.trim() && !moving(l)).map((l) => l.replace(/\s+/g, ' ').trim())) as [string[], string[]];
  const [added, gone] = [minus(m, w).map(bare).sort(), minus(w, m)];
  if (gone.length) why.push(`lines that went away: ${JSON.stringify(gone)}`);
  if (JSON.stringify(added) !== JSON.stringify(LINES)) why.push(`the new lines are not myPhones' four: ${JSON.stringify(added)}`);
  return why;
}

// ---------------------------------------------------------------- what the older tests that list or count every AWS part leave out

const same = (l: string): string => l.replaceAll('${var.aws_region}', 'af-south-1');
const ROW = '{"ForAllValues:StringLike":{"dynamodb:LeadingKeys":["PHONE#*"]},"StringEqualsIfExists":{"dynamodb:ReturnValues":"NONE"}}';
const KEY = '{"StringEquals":{"kms:ViaService":"dynamodb.af-south-1.amazonaws.com","kms:EncryptionContext:aws:dynamodb:tableName":"aws_dynamodb_table.phones.name"}}';
/** myPhones' whole policy, line by line; nh-527.spec.ts AC-13 judges it. */
const POLICY = [
  ...['DeleteItem', 'PutItem'].map((a) => `Allow dynamodb:${a} aws_dynamodb_table.phones.arn ${ROW}`),
  ...['Decrypt', 'DescribeKey', 'GenerateDataKey'].map((a) => `Allow kms:${a} module.kms_pii.key_arn ${KEY}`),
  ...['CreateLogStream', 'PutLogEvents'].map((a) => `Allow logs:${a} arn:aws:logs:af-south-1:000000000000:log-group:/aws/lambda/myPhones:* null`),
];
/** The one new table: its label AND its name. */
export const isNh527Table = (b: { labels: string[]; body: string }): boolean => b.labels[1] === 'phones' && (attributes(b.body).get('name') ?? '').trim() === '"naleko-people-${var.environment}-phones"';
export const nh527Tables = () => STACKS.flatMap((s) => resourcesOf(s, 'aws_dynamodb_table').filter(isNh527Table));
/** True only for myPhones' own policy while it holds exactly the seven lines: none missing, none extra. */
export const isNh527Policy = (key: string, pairs: string[] | undefined): boolean => key.replace(/^infra\//, '') === 'my_phones' && JSON.stringify((pairs ?? []).map(same).sort()) === JSON.stringify([...POLICY].sort());
/** The same for the role, read from the Terraform. */
export const isNh527RoleExact = (key: string): boolean => /^(infra\/)?my_phones$/.test(key) && isNh527Policy('my_phones', policyLines()['infra/my_phones']?.pairs);
/** The address of the role or its own policy, only while the policy is exact (nh-252 AC-5). */
export const isNh527Iam = (address: string): boolean => /^(infra\/)?aws_iam_role(_policy)?\.my_phones$/.test(address) && isNh527RoleExact('my_phones');
/** This card's ten Terraform resources, by exact type and label (chat-15 AC-12, an add-only check). */
const RESOURCES = ['aws_dynamodb_table.phones', 'aws_cloudwatch_log_group.my_phones', 'aws_iam_role.my_phones', 'aws_iam_role_policy.my_phones', 'aws_lambda_function.my_phones', 'aws_apigatewayv2_integration.my_phones',
  'aws_lambda_permission.my_phones', 'aws_cloudwatch_metric_alarm.my_phones_errors', 'aws_apigatewayv2_route.my_phones_put', 'aws_apigatewayv2_route.my_phones_remove'];
export const isNh527Resource = (address: string): boolean => address.startsWith('infra/') && RESOURCES.includes(address.slice('infra/'.length));
