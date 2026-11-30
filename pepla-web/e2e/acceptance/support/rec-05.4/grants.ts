/**
 * Child lock rec-05.4 (REC-05.4, NH-326): what the Users and roles screen's Lambda adds that older locked tests pinned.
 *
 * One new Lambda, adminOfferApprovers, in infra/, with its own role and one policy (`aws_iam_role_policy.admin_offer_approvers`), one
 * integration, two routes (`admin_offer_approvers_list`, `admin_offer_approvers_set`) and one permission, all labelled admin_offer_approvers*.
 * Its role goes once on the PII key's read list (D-T-5.4.1: the tenants table is encrypted with that key) and its name once on the Lambda
 * error alarm list. rec-05.4.spec.ts AC-8 judges all of it line by line.
 *
 * The older IAM checks refuse any new policy or grant, so each leaves out exactly the lines below on exactly this policy key, by their exact
 * text: a policy of this label whose lines differ from the list in any way is not left out. A grant line is "Allow <action> <resource>
 * <condition>" as policyLines() writes it; a key is "<stack>/<policy label>".
 */

import { policyLines } from '../rec-04/iam';

/** The policy key of the new role. */
export const REC054_ROLE_KEY = 'infra/admin_offer_approvers';
/** The function's name (the alarm list, the log group). */
export const REC054_FUNCTION = 'adminOfferApprovers';
/** How the role's ARN is written on the PII key's read list in infra/kms.tf. */
export const REC054_KMS_READER = 'aws_iam_role.admin_offer_approvers.arn';

const POOL = 'aws_cognito_user_pool.naleko_dev.arn';
const TENANTS = 'aws_dynamodb_table.tenants.arn';
const LOGS = 'arn:aws:logs:af-south-1:000000000000:log-group:/aws/lambda/adminOfferApprovers:*';
/** Every line the role may hold, and no other. */
export const REC054_LINES: readonly string[] = [
  ...['AdminAddUserToGroup', 'AdminGetUser', 'AdminListGroupsForUser', 'AdminRemoveUserFromGroup', 'ListUsersInGroup'].map((a) => `Allow cognito-idp:${a} ${POOL} null`),
  ...['GetItem', 'PutItem', 'Query'].map((a) => `Allow dynamodb:${a} ${TENANTS} null`),
  ...['CreateLogGroup', 'CreateLogStream', 'PutLogEvents'].map((a) => `Allow logs:${a} ${LOGS} null`),
  'Allow xray:PutTelemetryRecords * null',
  'Allow xray:PutTraceSegments * null',
];

/** True for the new role's policy key, or for its role label. */
export const isRec054Role = (key: string, role = ''): boolean => key === REC054_ROLE_KEY || role === 'admin_offer_approvers';
/** True only for this policy key with exactly the pinned lines (nothing more, nothing less, none unreadable). */
export const isRec054Policy = (key: string, pairs?: string[]): boolean =>
  key === REC054_ROLE_KEY && !!pairs && pairs.length === REC054_LINES.length && [...pairs].sort().join('\n') === [...REC054_LINES].sort().join('\n');
/** True only for one of the pinned lines on this policy key. */
export const isRec054Grant = (line: string, key: string): boolean => key === REC054_ROLE_KEY && REC054_LINES.includes(line);
/** True for a Terraform address ("<stack>/<type>.<label>") of the Lambda's own resources, by exact type and label. */
export const isRec054Resource = (address: string): boolean =>
  /^infra\/(aws_lambda_function|aws_iam_role|aws_iam_role_policy|aws_apigatewayv2_integration|aws_lambda_permission)\.admin_offer_approvers$/.test(address)
  || /^infra\/aws_apigatewayv2_route\.admin_offer_approvers_(list|set)$/.test(address);

/**
 * For a check that walks roles by label (ten-02 AC-13): true only when `role` is the new role's label and its policy, read from the
 * Terraform now, is exactly the pinned lines.
 */
export const isRec054RoleExact = (role: string): boolean => role === 'admin_offer_approvers' && isRec054Policy(REC054_ROLE_KEY, policyLines()[REC054_ROLE_KEY]?.pairs);

/**
 * infra/kms.tf with the new role's read-list line taken out once, and the comment line straight above it if there is one (as rec-09.2 does for
 * manageDrafts). A second copy, a different role, or any other change leaves a difference, so a byte-for-byte check of the result still fails.
 */
export const withoutRec054KmsLine = (text: string): string => {
  const lines = text.split('\n');
  const i = lines.findIndex((l) => l.trim().replace(/,$/, '') === REC054_KMS_READER);
  if (i < 0) return text;
  const from = i > 0 && /^\s*#/.test(lines[i - 1]!) ? i - 1 : i;
  return [...lines.slice(0, from), ...lines.slice(i + 1)].join('\n');
};
