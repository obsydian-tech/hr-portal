/**
 * Child locks of nh-391 (NH-391, MT-05 step A): what step A adds that older locked tests pinned. Step A adds one new Lambda, manageCompany,
 * with its own role and policy, one integration, two routes and one invoke permission (all labelled manage_company, read_company_details and
 * save_company_details), its log group on the list in infra/cloudwatch.tf, and one line on the PII key's read list (dynamodb_read_role_arns)
 * in infra/kms.tf. nh-391.spec.ts AC-A12 judges every line itself and allow/nh-391.json declares them; the older checks below leave out
 * exactly these things, by exact text, label and role, and nothing else, so a renamed, widened or extra thing still counts against the
 * older check.
 */
export const ROLE_LABEL = 'manage_company';
/** manageCompany's own Terraform resources, by exact stack, type and label. */
export const NH391_RESOURCES = [
  'infra/aws_iam_role.manage_company',
  'infra/aws_iam_role_policy.manage_company',
  'infra/aws_lambda_function.manage_company',
  'infra/aws_apigatewayv2_integration.manage_company',
  'infra/aws_apigatewayv2_route.read_company_details',
  'infra/aws_apigatewayv2_route.save_company_details',
  'infra/aws_lambda_permission.manage_company',
];
export const isNh391Resource = (address: string): boolean => NH391_RESOURCES.includes(address) || NH391_RESOURCES.includes(`infra/${address}`);

const TENANTS = String.raw`(aws_dynamodb_table\.tenants\.arn|arn:aws:dynamodb:[^ :]+:[^ :]+:table\/[\w$.{}-]*tenants)`;
const POOL = String.raw`aws_cognito_user_pool\.naleko_dev\.arn`;
const LOG = String.raw`arn:aws:logs:(af-south-1|\$\{var\.aws_region\}):[^:\s]+:log-group:\/aws\/lambda\/manageCompany:\*`;
const LG = String.raw`\{"ForAllValues:StringLike":\{"dynamodb:LeadingKeys":\["TENANT#\*"\]\}\}`;
const LG2 = String.raw`\{"ForAllValues:StringLike":\{"dynamodb:LeadingKeys":\["TENANT#\*","USER#\*"\]\}\}`;
/**
 * manageCompany's role policy, line by line, as "action resource[ condition]". The condition is optional in the match because some older
 * readers drop it; where a reader keeps it, it must be exactly the one D-391's lines carry.
 */
export const NH391_LINES: RegExp[] = [
  new RegExp(String.raw`^cognito-idp:AdminGetUser ${POOL}$`),
  new RegExp(String.raw`^dynamodb:GetItem ${TENANTS}( ${LG})?$`),
  new RegExp(String.raw`^dynamodb:PutItem ${TENANTS}( ${LG})?$`),
  new RegExp(String.raw`^dynamodb:UpdateItem ${TENANTS}( ${LG})?$`),
  new RegExp(String.raw`^dynamodb:Query ${TENANTS}( ${LG2})?$`),
  new RegExp(String.raw`^logs:(CreateLogGroup|CreateLogStream|PutLogEvents) ${LOG}$`),
  /^xray:(PutTraceSegments|PutTelemetryRecords) \*$/,
];
const normal = (line: string): { action: string; resource: string; cond: string } | undefined => {
  const m = /^(?:Allow\s+)?(\S+) (\S+)(?: (null|\{.*\}))?$/.exec(line.trim());
  return m ? { action: m[1]!, resource: m[2]!, cond: m[3] && m[3] !== 'null' ? m[3] : '' } : undefined;
};
const text = (n: { action: string; resource: string; cond: string }): string => `${n.action} ${n.resource}${n.cond ? ` ${n.cond}` : ''}`;
const ROLE = /(^|\/)manage_company$/;
/** True only for one of manageCompany's own lines on manageCompany's own role. `key` is "<stack>/<label>" or the label. */
export const isNh391Grant = (line: string, key: string): boolean => {
  const n = normal(line);
  return !!n && ROLE.test(key) && NH391_LINES.some((re) => re.test(text(n)));
};
/** The same, for readers that hold the function, action and resource apart. */
export const isNh391Row = (fn: string, action: string, resource: string): boolean =>
  (fn === 'manageCompany' || ROLE.test(fn)) && NH391_LINES.some((re) => re.test(`${action} ${resource}`));
/** The same, for readers that list a function's lines as "Allow <action> <resource>[ null]". */
export const isNh391Line = (fn: string, line: string): boolean => {
  const n = normal(line);
  return !!n && (fn === 'manageCompany' || ROLE.test(fn)) && NH391_LINES.some((re) => re.test(text(n)));
};
/** The same, for readers that name the role by its Terraform label only (manage_company). */
export const isNh391Label = (label: string): boolean => ROLE.test(label);
/** The one entry step A adds to the PII key's read list (dynamodb_read_role_arns), as the readers squash it. */
export const NH391_KMS_READER = 'aws_iam_role.manage_company.arn';
export const isNh391KmsEntry = (entry: string): boolean => entry.replace(/["\s]/g, '') === NH391_KMS_READER;
/** True only for manageCompany's own role policy (key "<stack>/<label>" or the label) holding exactly the lines above: no other line, each kind at least once. */
export const isNh391Policy = (key: string, pairs: string[] | undefined): boolean => {
  if (!ROLE.test(key) || !pairs || !pairs.length) return false;
  if (new Set(pairs).size !== pairs.length) return false;
  const texts = pairs.map((l) => { const n = normal(l); return n ? text(n) : ''; });
  return texts.every((t) => NH391_LINES.some((re) => re.test(t))) && NH391_LINES.every((re) => texts.some((t) => re.test(t)));
};
/** infra/kms.tf with manageCompany's one read-list line (and the comment lines directly above it) taken out once, for the older checks that hash the file. */
export const withoutNh391KmsLine = (text: string): string =>
  text.replace(/(?:^[ \t]*#[^\n]*\n)*^[ \t]*aws_iam_role\.manage_company\.arn,[ \t]*\n/m, '');
/** manageCompany's log group, the one entry step A adds to the list in infra/cloudwatch.tf. */
export const NH391_LOG_GROUP = '/aws/lambda/manageCompany';
/**
 * Terraform text with the one "USER#*" in manageCompany's own policy block (its Query's LeadingKeys, so namesOf can read Member rows)
 * taken out once, for ten-01 AC-1, which asks that no Terraform writes a Member row by grepping for USER#. Only inside
 * resource "aws_iam_role_policy" "manage_company", only once: any other USER# still counts.
 */
export const withoutNh391MemberKey = (text: string): string => {
  const start = text.search(/resource\s+"aws_iam_role_policy"\s+"manage_company"\s*\{/);
  if (start < 0) return text;
  let i = text.indexOf('{', start), depth = 0, end = -1;
  for (; i < text.length; i++) { if (text[i] === '{') depth++; else if (text[i] === '}' && --depth === 0) { end = i; break; } }
  if (end < 0) return text;
  const block = text.slice(start, end + 1).replace(/,\s*"USER#\*"/, '');
  return text.slice(0, start) + block + text.slice(end + 1);
};
