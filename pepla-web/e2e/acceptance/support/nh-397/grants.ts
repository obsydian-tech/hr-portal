import { policyLines, resourcesOf } from '../rec-04/iam';

/**
 * Child locks of nh-397 (NH-397, MT-11 step A): what step A adds that older locked tests pinned. Step A adds one new Lambda,
 * companySetUp, with its own role and policy (label company_set_up), one integration, one route (GET /v1/admin/company/set-up) and one
 * invoke permission; its log group on the list in infra/cloudwatch.tf; one line on the PII key's read list (dynamodb_read_role_arns) in
 * infra/kms.tf (D-397.8, D-397.9). nh-397.spec.ts AC-A12 judges every line itself and allow/nh-397.json declares them; the older checks
 * leave out exactly these things, by exact text, label and role, and nothing else, so a renamed, widened or extra thing still counts.
 */
export const ROLE_LABEL = 'company_set_up';
/** Step A's own Terraform resources, by exact stack, type and label. */
export const NH397_RESOURCES = [
  'infra/aws_iam_role.company_set_up',
  'infra/aws_iam_role_policy.company_set_up',
  'infra/aws_lambda_function.company_set_up',
  'infra/aws_apigatewayv2_integration.company_set_up',
  'infra/aws_apigatewayv2_route.company_set_up',
  'infra/aws_lambda_permission.company_set_up',
];
/** `address` is "infra/<type>.<label>" or "<type>.<label>". */
export const isNh397Resource = (address: string): boolean => NH397_RESOURCES.includes(address.replace(/^(infra\/)?/, 'infra/'));

const TENANTS = String.raw`(aws_dynamodb_table\.tenants\.arn|arn:aws:dynamodb:[^ :]+:[^ :]+:table\/[\w$.{}-]*tenants)`;
const BY_COMPANY = String.raw`(\$\{aws_dynamodb_table\.core_people\.arn\}|arn:aws:dynamodb:[^ :]+:[^ :]+:table\/[\w$.{}-]*core[\w$.{}-]*)\/index\/by_company`;
const POOL = String.raw`(aws_cognito_user_pool\.naleko_dev\.arn|arn:aws:cognito-idp:[^ :]+:[^ :]+:userpool\/[\w$.{}-]+)`;
const LOG = String.raw`arn:aws:logs:(af-south-1|\$\{var\.aws_region\}):[^:\s]+:log-group:\/aws\/lambda\/companySetUp:\*`;
/** companySetUp's role policy, line by line, as "action resource" (spec A3; allow/nh-397.json holds the same lines). Read only. */
export const NH397_LINES: RegExp[] = [
  new RegExp(String.raw`^dynamodb:(GetItem|Query) ${TENANTS}$`),
  new RegExp(String.raw`^dynamodb:Query ${BY_COMPANY}$`),
  new RegExp(String.raw`^cognito-idp:ListUsersInGroup ${POOL}$`),
  new RegExp(String.raw`^logs:(CreateLogGroup|CreateLogStream|PutLogEvents) ${LOG}$`),
  /^xray:(PutTraceSegments|PutTelemetryRecords) \*$/,
];
const normal = (line: string): { action: string; resource: string; cond: string } | undefined => {
  const m = /^(?:Allow\s+)?(\S+) (\S+)(?: (null|\{.*\}))?$/.exec(line.trim());
  return m ? { action: m[1]!, resource: m[2]!, cond: m[3] && m[3] !== 'null' ? m[3] : '' } : undefined;
};
/** No condition on any of step A's lines: a line with one is not step A's. */
const text = (n: { action: string; resource: string; cond: string }): string => `${n.action} ${n.resource}${n.cond ? ` ${n.cond}` : ''}`;
const ROLE = /(^|\/)company_set_up$/;
/** True only for one of companySetUp's own lines on companySetUp's own role. `key` is "<stack>/<label>" or the label. */
export const isNh397Grant = (line: string, key: string): boolean => {
  const n = normal(line);
  return !!n && ROLE.test(key) && NH397_LINES.some((re) => re.test(text(n)));
};
/** The same, for readers that hold the function, action and resource apart. */
export const isNh397Row = (fn: string, action: string, resource: string): boolean =>
  (fn === 'companySetUp' || ROLE.test(fn)) && NH397_LINES.some((re) => re.test(`${action} ${resource}`));
/** The same, for readers that list a function's lines as "Allow <action> <resource>[ null]". */
export const isNh397Line = (fn: string, line: string): boolean => {
  const n = normal(line);
  return !!n && (fn === 'companySetUp' || ROLE.test(fn)) && NH397_LINES.some((re) => re.test(text(n)));
};
/** The same, for readers that name the role by its Terraform label only (company_set_up). */
export const isNh397Label = (label: string): boolean => ROLE.test(label);
/** True only for companySetUp's own role policy holding exactly the lines above: no other line, each kind at least once. */
export const isNh397Policy = (key: string, pairs: string[] | undefined): boolean => {
  if (!ROLE.test(key) || !pairs || !pairs.length) return false;
  if (new Set(pairs).size !== pairs.length) return false;
  const texts = pairs.map((l) => { const n = normal(l); return n ? text(n) : ''; });
  return texts.every((t) => NH397_LINES.some((re) => re.test(t))) && NH397_LINES.every((re) => texts.some((t) => re.test(t)));
};
/** The one entry step A adds to the PII key's read list (dynamodb_read_role_arns), as the readers squash it. */
export const NH397_KMS_READER = 'aws_iam_role.company_set_up.arn';
export const isNh397KmsEntry = (entry: string): boolean => entry.replace(/["\s]/g, '') === NH397_KMS_READER;
/** infra/kms.tf with companySetUp's one read-list line (and the comment lines directly above it) taken out once. */
export const withoutNh397KmsLine = (text: string): string =>
  text.replace(/(?:^[ \t]*#[^\n]*\n)*^[ \t]*aws_iam_role\.company_set_up\.arn,[ \t]*\n/m, '');
/** companySetUp's log group, the one entry step A adds to the list in infra/cloudwatch.tf. */
export const NH397_LOG_GROUP = '/aws/lambda/companySetUp';
/** True only for companySetUp's own policy block (aws_iam_role_policy.company_set_up in infra) holding exactly the lines above, for readers that walk Terraform blocks. */
export function isNh397PolicyBlock(b: { labels: string[]; raw: string }): boolean {
  if (b.labels[0] !== 'aws_iam_role_policy' || b.labels[1] !== ROLE_LABEL) return false;
  const mine = resourcesOf('infra', 'aws_iam_role_policy').find((x) => x.labels[1] === ROLE_LABEL);
  return !!mine && mine.raw === b.raw && isNh397Policy(`infra/${ROLE_LABEL}`, policyLines()[`infra/${ROLE_LABEL}`]?.pairs);
}
