import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Child locks of nh-406 (NH-406, MT-04 follow-up): what the card adds that older locked tests pinned. It adds two lines to the existing
 * adminCreateUser role policy (talent-flow-infra: dynamodb:PutItem on the tenants table, cognito-idp:AdminDeleteUser on the Naleko pool), names
 * that role once, by ARN, in the PII key's read list (infra/kms.tf dynamodb_read_role_arns), and the function itself writes the new sign-in's
 * Member row (one PutItem on the company list) and may delete the sign-in it just made. nh-406.spec.ts AC-8 judges every line itself and
 * allow/nh-406.json declares them; the older checks below leave out exactly these things, by exact text, label and role, and nothing else,
 * so a renamed, widened or extra thing still counts against the older check.
 */
const ROLE = /(^|\/)admin_create_user$/;
const TENANTS = String.raw`arn:aws:dynamodb:(af-south-1|\$\{var\.aws_region\}):[^:\s]+:table\/\$\{local\.tf_tenants_table\}`;
const POOL = String.raw`arn:aws:cognito-idp:(af-south-1|\$\{var\.aws_region\}):[^:\s]+:userpool\/\$\{local\.tf_naleko_pool_id\}`;
/** The two new lines, as "action resource". */
export const NH406_LINES: RegExp[] = [
  new RegExp(String.raw`^dynamodb:PutItem ${TENANTS}$`),
  new RegExp(String.raw`^cognito-idp:AdminDeleteUser ${POOL}$`),
];
const normal = (line: string): { action: string; resource: string } | undefined => {
  const m = /^(?:Allow )?(\S+) (\S+)(?: null)?$/.exec(line.trim());
  return m ? { action: m[1]!, resource: m[2]! } : undefined;
};
/** True only for one of the two new lines on the adminCreateUser role policy. `key` is "<stack>/<label>" or the label. */
export const isNh406Grant = (line: string, key: string): boolean => {
  if (!ROLE.test(key)) return false;
  const n = normal(line.replace(/^Allow\s+/, 'Allow '));
  return !!n && NH406_LINES.some((re) => re.test(`${n.action} ${n.resource}`));
};
/** The same, for readers that hold the function (or role label), action and resource apart. */
export const isNh406Row = (fn: string, action: string, resource: string): boolean =>
  (fn === 'adminCreateUser' || ROLE.test(fn)) && NH406_LINES.some((re) => re.test(`${action} ${resource}`));
/** The adminCreateUser role's ARN as kms.tf names it in dynamodb_read_role_arns. */
export const NH406_KMS_READER = '"arn:aws:iam::${var.aws_account_id}:role/talent-flow/talent-flow-role-adminCreateUser"';
/** True for that one entry, however a reader squashes it (quotes and spaces aside). */
export const isNh406KmsEntry = (entry: string): boolean => entry.replace(/["\s]/g, '') === NH406_KMS_READER.replace(/["\s]/g, '');
/** infra/kms.tf with the adminCreateUser read-list line (and the comment lines directly above it) taken out once, for older checks that hash the file. */
export const withoutNh406KmsLine = (text: string): string =>
  text.replace(/(?:^[ \t]*#[^\n]*\n)*^[ \t]*"arn:aws:iam::\$\{var\.aws_account_id\}:role\/talent-flow\/talent-flow-role-adminCreateUser",[ \t]*\n/m, '');
/** The company list name the older stand-in worlds use. adminCreateUser's one write there is the new sign-in's Member row. */
export const isNh406MemberPut = (call: { service?: string; op?: string; table?: string; input?: any }, sub?: string): boolean =>
  call.service === 'dynamodb' && call.op === 'PutItem' && /tenants$/.test(String(call.table ?? call.input?.TableName ?? ''))
  && /^USER#/.test(String(call.input?.Item?.pk?.S ?? '')) && /^TENANT#ten_[0-9a-z]{26}$/.test(String(call.input?.Item?.sk?.S ?? ''))
  && call.input?.ConditionExpression === 'attribute_not_exists(pk)' && (sub === undefined || call.input?.Item?.pk?.S === `USER#${sub}`);
/** adminCreateUser's role policy lines on develop 61dc978 (pins.mjs iam), for older checks that pinned that one policy's text. */
export const NH406_POLICY_BEFORE = (): string[] => JSON.parse(readFileSync(join(__dirname, 'admin-create-user-policy.61dc978.json'), 'utf8')).lines as string[];
/** adminCreateUser's role policy lines now (pins.mjs iam over the repository). */
export const nh406PolicyNow = (repo: string): string[] =>
  JSON.parse(execFileSync(process.execPath, [join(__dirname, '..', 'pins', 'pins.mjs'), 'iam', '--root', repo], { cwd: repo, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }))
    .owners['talent-flow-infra/aws_iam_role_policy.admin_create_user']?.lines ?? [];
/** True when the policy is the develop one plus exactly the two NH-406 lines (each once), nothing removed. */
export const isNh406PolicyMove = (repo: string): boolean => {
  const now = nh406PolicyNow(repo);
  const before = NH406_POLICY_BEFORE();
  const extra = now.filter((l) => !before.includes(l));
  return before.every((l) => now.includes(l)) && extra.length === 2 && new Set(extra).size === 2 && extra.every((l) => isNh406Grant(l, 'admin_create_user'));
};
