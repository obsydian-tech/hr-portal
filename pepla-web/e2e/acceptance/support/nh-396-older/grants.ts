import { withoutNh403KmsLines } from '../nh-403-older/grants'; // child lock nh-403.1
import { policyLines } from '../rec-04/iam';
/**
 * Child lock nh-396.1 (NH-396, MT-10 step A, 21 Dec 2026). Step A adds three Lambdas (signUpStart, signUpConfirm, selfSignUpCompany)
 * with their roles, policies, two public routes with integrations and permissions, and one secret (random_password.sign_up_ip_secret)
 * in infra/, and three lines in infra/kms.tf: selfSignUpCompany on the encrypt list (allowed_role_arns), signUpStart and signUpConfirm on
 * the read list (dynamodb_read_role_arns). Older locks that list "what may be new" or "what may be on the key's lists" name them here, by
 * exact type and label; nh-396.spec.ts AC-A18 judges each of them (what they hold, that each is on its list once, no wildcard).
 */
const LABELS = ['sign_up_start', 'sign_up_confirm', 'self_sign_up_company'];
export const NH396_RESOURCES = [
  ...['aws_iam_role', 'aws_iam_role_policy', 'aws_lambda_function'].flatMap((t) => LABELS.map((l) => `infra/${t}.${l}`)),
  ...['aws_apigatewayv2_integration', 'aws_apigatewayv2_route', 'aws_lambda_permission'].flatMap((t) => LABELS.slice(0, 2).map((l) => `infra/${t}.${l}`)),
  'infra/random_password.sign_up_ip_secret',
];
export const isNh396Resource = (address: string): boolean => NH396_RESOURCES.includes(address.replace(/^(infra\/)?/, 'infra/'));

/** The two entries step A adds to the PII key's read list (dynamodb_read_role_arns), as the readers squash it. */
export const NH396_KMS_READERS = ['aws_iam_role.sign_up_start.arn', 'aws_iam_role.sign_up_confirm.arn'];
/** The one entry step A adds to the key's encrypt list (allowed_role_arns). */
export const NH396_KMS_ENTRY = 'aws_iam_role.self_sign_up_company.arn';
const squash = (entry: string): string => entry.replace(/["\s]/g, '');
export const isNh396KmsReader = (entry: string): boolean => NH396_KMS_READERS.includes(squash(entry));
export const isNh396KmsEntry = (entry: string): boolean => isNh396KmsReader(entry) || squash(entry) === NH396_KMS_ENTRY;
/** infra/kms.tf with step A's three lines (and the comment lines directly above each) taken out once each. */
export const withoutNh396KmsLines = (text: string): string =>
  withoutNh403KmsLines( /* child lock nh-403: its two read-list lines, for the four checks that hash infra/kms.tf */ [...NH396_KMS_READERS, NH396_KMS_ENTRY].reduce(
    (t, arn) => t.replace(new RegExp(`(?:^[ \\t]*#[^\\n]*\\n)*^[ \\t]*${arn.replace(/\./g, '\\.')},[ \\t]*\\n`, 'm'), ''),
    text,
  ));

/**
 * Child lock nh-396.1 (second cut, on develop after step B): int-01 AC-16 and int-01f AC-8 compare every policy with a stored baseline, so
 * they must leave out step A's three own role policies, only while each holds exactly the lines of spec section 5 (as rec-04/iam's
 * policyLines() reads them; the order of lines and of the LeadingKeys list does not count, a line twice does).
 */
const LEAD = (keys: string[]) => JSON.stringify({ 'ForAllValues:StringLike': { 'dynamodb:LeadingKeys': keys } });
const TENANTS_ARN = 'aws_dynamodb_table.tenants.arn';
const POOL_ARN = 'aws_cognito_user_pool.naleko_dev.arn';
const logs = (fn: string) => ['CreateLogGroup', 'CreateLogStream', 'PutLogEvents'].map((a) => `Allow logs:${a} arn:aws:logs:af-south-1:000000000000:log-group:/aws/lambda/${fn}:* null`);
const XRAY_LINES = ['Allow xray:PutTelemetryRecords * null', 'Allow xray:PutTraceSegments * null'];
export const NH396_POLICY_LINES: Record<string, string[]> = {
  sign_up_start: [
    `Allow cognito-idp:AdminGetUser ${POOL_ARN} null`,
    ...['GetItem', 'PutItem', 'UpdateItem'].map((a) => `Allow dynamodb:${a} ${TENANTS_ARN} ${LEAD(['SIGNUP#*', 'SIGNUPIP#*', 'SIGNUPDAY#*'])}`),
    'Allow secretsmanager:GetSecretValue var.turnstile_secret_arn null', ...logs('signUpStart'), ...XRAY_LINES,
  ],
  sign_up_confirm: [
    ...['GetItem', 'UpdateItem'].map((a) => `Allow dynamodb:${a} ${TENANTS_ARN} ${LEAD(['SIGNUP#*', 'SIGNUPDAY#*'])}`),
    'Allow lambda:InvokeFunction aws_lambda_function.self_sign_up_company.arn null', ...logs('signUpConfirm'), ...XRAY_LINES,
  ],
  self_sign_up_company: [
    ...['AdminAddUserToGroup', 'AdminCreateUser', 'AdminDeleteUser', 'AdminGetUser', 'AdminListGroupsForUser'].map((a) => `Allow cognito-idp:${a} ${POOL_ARN} null`),
    `Allow dynamodb:GetItem ${TENANTS_ARN} null`, `Allow dynamodb:PutItem ${TENANTS_ARN} null`, `Allow dynamodb:Query ${TENANTS_ARN} null`,
    'Allow dynamodb:PutItem aws_dynamodb_table.employee_invites.arn null', 'Allow dynamodb:UpdateItem aws_dynamodb_table.employee_invites.arn null',
    'Allow dynamodb:Query ${aws_dynamodb_table.employee_invites.arn}/index/employee-index null',
    `Allow dynamodb:UpdateItem ${TENANTS_ARN} ${LEAD(['SIGNUP#*', 'SIGNUPDAY#*'])}`, ...logs('selfSignUpCompany'), ...XRAY_LINES,
  ],
};
const sortDeep = (v: unknown): unknown => Array.isArray(v) ? v.map(sortDeep).sort() : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)).map(([k, x]) => [k, sortDeep(x)])) : v;
const normalLine = (line: string): string => {
  const m = /^(Allow \S+ \S+) (null|\{.*\})$/.exec(line.trim());
  if (!m) return `?${line}`;
  if (m[2] === 'null') return `${m[1]} null`;
  try { return `${m[1]} ${JSON.stringify(sortDeep(JSON.parse(m[2]!)))}`; } catch { return `?${line}`; }
};
/** True only for one of step A's three own role policies (key "infra/<label>") holding exactly its lines: none missing, none extra, none twice. */
export const isNh396Policy = (key: string, pairs: string[] | undefined): boolean => {
  const m = /^infra\/(sign_up_start|sign_up_confirm|self_sign_up_company)$/.exec(key);
  if (!m || !pairs || new Set(pairs).size !== pairs.length) return false;
  const want = NH396_POLICY_LINES[m[1]!]!.map(normalLine).sort();
  const got = pairs.map(normalLine).sort();
  return JSON.stringify(want) === JSON.stringify(got);
};
/** True only when `label` is one of step A's three roles and its policy (read from infra as rec-04/iam reads it) holds exactly its lines. */
export const isNh396RoleExact = (label: string): boolean =>
  /^(sign_up_start|sign_up_confirm|self_sign_up_company)$/.test(label) && isNh396Policy(`infra/${label}`, policyLines()[`infra/${label}`]?.pairs);
