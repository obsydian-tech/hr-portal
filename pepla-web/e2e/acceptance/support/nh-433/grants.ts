import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Child lock of nh-433 (NH-433, last-HR check on the role move route): what the card adds that older locked tests pinned.
 * It adds two lines to the existing adminUpdateUser role policy (talent-flow-infra: cognito-idp:ListUsersInGroup on the Naleko pool,
 * dynamodb:Query on the tenants table), and the function reads Member rows (Query on the company list) when, and only when, a move would
 * take hr_staff away. nh-433.spec.ts AC-9 judges every line itself and allow/nh-433.json declares them; the older checks below leave out
 * exactly these things, by exact text, label and kind, and nothing else, so a renamed, widened or extra thing still counts.
 */
const POOL = 'arn:aws:cognito-idp:af-south-1:${var.aws_account_id}:userpool/${local.tf_naleko_pool_id}';
const TENANTS = 'arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_tenants_table}';
/** The two new lines, as pins.mjs iam prints them. */
export const NH433_LINES = [`Allow cognito-idp:ListUsersInGroup ${POOL} null`, `Allow dynamodb:Query ${TENANTS} null`];
/** adminUpdateUser's role policy lines on develop 3ef626d (pins.mjs iam), for older checks that pinned that one policy's text. */
export const NH433_POLICY_BEFORE = (): string[] => JSON.parse(readFileSync(join(__dirname, 'admin-update-user-policy.3ef626d.json'), 'utf8')).lines as string[];
/** adminUpdateUser's role policy lines now (pins.mjs iam over the repository). */
export const nh433PolicyNow = (repo: string): string[] =>
  JSON.parse(execFileSync(process.execPath, [join(__dirname, '..', 'pins', 'pins.mjs'), 'iam', '--root', repo], { cwd: repo, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }))
    .owners['talent-flow-infra/aws_iam_role_policy.admin_update_user']?.lines ?? [];
/** True when the policy is the develop one plus exactly the two NH-433 lines (each once), nothing removed. */
export const isNh433PolicyMove = (repo: string): boolean => {
  const now = nh433PolicyNow(repo);
  const before = NH433_POLICY_BEFORE();
  const extra = now.filter((l) => !before.includes(l));
  return before.every((l) => now.includes(l)) && extra.length === 2 && new Set(extra).size === 2 && extra.every((l) => NH433_LINES.includes(l));
};
/** One read of a person's Member rows on the company list (the count's companiesOf): a Query on pk USER#<sub>, nothing else. */
export const isNh433CountRead = (call: { service?: string; op?: string; table?: string; input?: any }): boolean =>
  call.service === 'dynamodb' && call.op === 'Query' && /tenants$/.test(String(call.table ?? call.input?.TableName ?? ''))
  && /^USER#/.test(String(Object.values(call.input?.ExpressionAttributeValues ?? {}).map((v: any) => v?.S ?? '').find((s: string) => s.startsWith('USER#')) ?? ''));

/**
 * A second counted HR holder of company A for older stand-in worlds whose only HR holder is a person a test moves to another role
 * (ten-05: thandeka.a). A CONFIRMED sign-in in hr_staff only, and its one Member row for company A. Invented.
 */
export const NH433_HOLDER_SUB = 'sub-nh433-second-hr-a';
export const nh433Holder = () => ({
  username: 'second.hr.a@example.test', sub: NH433_HOLDER_SUB, status: 'CONFIRMED', enabled: true,
  attributes: { sub: NH433_HOLDER_SUB, email: 'second.hr.a@example.test', given_name: 'Second', family_name: 'Hrholder' }, groups: ['hr_staff'],
});
/** Its Member row (USER#<sub> / TENANT#<company>), in DynamoDB's own shape. */
export const nh433HolderMember = (company: string) => ({
  pk: { S: `USER#${NH433_HOLDER_SUB}` }, sk: { S: `TENANT#${company}` }, tenant_id: { S: company }, created_at: { S: '2026-12-01T08:00:00.000Z' },
});
