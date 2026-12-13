/**
 * Child locks of nh-390 (NH-390, MT-04 step A): what step A adds that older locked tests pinned. Step A adds one new Lambda, createCompany,
 * with its own role and policy (infra/create-company.tf), gives it one line in the PII key's encrypt list, and gives the existing redeemInvite
 * role one more line (a Query on the company list, to count a first Administrator's Member rows). nh-390.spec.ts AC-A8 judges every line
 * itself and allow/nh-390.json declares them; the older checks below leave out exactly these things, by exact text, label and role, and
 * nothing else, so a renamed, widened or extra thing still counts against the older check.
 */
export const ROLE_LABEL = 'create_company';
/** createCompany's own Terraform resources, by exact stack, type and label. The log group is the existing for_each list in cloudwatch.tf. */
export const NH390_RESOURCES = [
  'infra/aws_iam_role.create_company',
  'infra/aws_iam_role_policy.create_company',
  'infra/aws_lambda_function.create_company',
];
export const isNh390Resource = (address: string): boolean => NH390_RESOURCES.includes(address) || NH390_RESOURCES.includes(`infra/${address}`);

const TENANTS = String.raw`(aws_dynamodb_table\.tenants\.arn|arn:aws:dynamodb:[^ :]+:[^ :]+:table\/[\w$.{}-]*tenants)`;
const INVITES = String.raw`aws_dynamodb_table\.employee_invites\.arn`;
const POOL = String.raw`aws_cognito_user_pool\.naleko_dev\.arn`;
const LOG = String.raw`arn:aws:logs:(af-south-1|\$\{var\.aws_region\}):[^:\s]+:log-group:\/aws\/lambda\/createCompany:\*`;
/** createCompany's role policy, line by line, as "action resource" (the Effect Allow and the null condition are checked by the reader). */
export const NH390_LINES: RegExp[] = [
  new RegExp(String.raw`^cognito-idp:AdminCreateUser ${POOL}$`),
  new RegExp(String.raw`^cognito-idp:AdminAddUserToGroup ${POOL}$`),
  new RegExp(String.raw`^cognito-idp:AdminDeleteUser ${POOL}$`),
  new RegExp(String.raw`^cognito-idp:AdminGetUser ${POOL}$`),
  new RegExp(String.raw`^cognito-idp:AdminListGroupsForUser ${POOL}$`),
  new RegExp(String.raw`^dynamodb:PutItem ${TENANTS}$`),
  new RegExp(String.raw`^dynamodb:GetItem ${TENANTS}$`),
  new RegExp(String.raw`^dynamodb:Query ${TENANTS}$`),
  new RegExp(String.raw`^dynamodb:PutItem ${INVITES}$`),
  new RegExp(String.raw`^dynamodb:UpdateItem ${INVITES}$`),
  /^dynamodb:Query (\$\{)?aws_dynamodb_table\.employee_invites\.arn\}?\/index\/employee-index$/,
  new RegExp(String.raw`^logs:(CreateLogGroup|CreateLogStream|PutLogEvents) ${LOG}$`),
  /^xray:(PutTraceSegments|PutTelemetryRecords) \*$/,
];
const normal = (line: string): { action: string; resource: string } | undefined => {
  const m = /^(?:(?:Allow) )?(\S+) (\S+)(?: null)?$/.exec(line.trim());
  return m ? { action: m[1]!, resource: m[2]! } : undefined;
};
const ROLE = /(^|\/)create_company$/;
const REDEEM = /(^|\/)redeem_invite$/;
/** True only for one of createCompany's own lines on createCompany's own role, or redeemInvite's one Query on the company list. `key` is "<stack>/<label>" or the label. */
export const isNh390Grant = (line: string, key: string): boolean => {
  const n = normal(line.replace(/^Allow\s+/, 'Allow '));
  if (!n) return false;
  const text = `${n.action} ${n.resource}`;
  if (ROLE.test(key)) return NH390_LINES.some((re) => re.test(text));
  if (REDEEM.test(key)) return n.action === 'dynamodb:Query' && new RegExp(`^${TENANTS}$`).test(n.resource);
  return false;
};
/** The same, for readers that hold the function, action and resource apart. */
export const isNh390Row = (fn: string, action: string, resource: string): boolean =>
  (fn === 'createCompany' || ROLE.test(fn) ? NH390_LINES.some((re) => re.test(`${action} ${resource}`)) : false) ||
  ((fn === 'redeemInvite' || REDEEM.test(fn)) && action === 'dynamodb:Query' && new RegExp(`^${TENANTS}$`).test(resource));
/** The same, for readers that list a function's lines as "Allow <action> <resource>[ null]". */
export const isNh390Line = (fn: string, line: string): boolean => {
  const n = normal(line);
  return !!n && isNh390Row(fn, n.action, n.resource);
};
/** The same, for readers that name the role by its Terraform label only (create_company). */
export const isNh390Label = (label: string): boolean => ROLE.test(label);
/** The one entry step A adds to the PII key's encrypt list (allowed_role_arns), as the readers squash it. */
export const isNh390KmsEntry = (entry: string): boolean => /^aws_iam_role\.create_company\.arn$/.test(entry.replace(/["\s]/g, ''));
/** True only for createCompany's own role policy (key "<stack>/<label>" or the label) holding exactly the lines above: no other line, each kind at least once. */
export const isNh390Policy = (key: string, pairs: string[] | undefined): boolean => {
  if (!ROLE.test(key) || !pairs || !pairs.length) return false;
  if (new Set(pairs).size !== pairs.length) return false;
  const texts = pairs.map((l) => { const n = normal(l); return n ? `${n.action} ${n.resource}` : ''; });
  return texts.every((t) => NH390_LINES.some((re) => re.test(t))) && NH390_LINES.every((re) => texts.some((t) => re.test(t)));
};
/** infra/kms.tf with createCompany's one line (and the comment lines directly above it) taken out once, for the older checks that hash the file. */
export const withoutNh390KmsLine = (text: string): string =>
  text.replace(/(?:^[ \t]*#[^\n]*\n)*^[ \t]*aws_iam_role\.create_company\.arn,[ \t]*\n/m, '');
export const NH390_KMS_ENTRY = 'aws_iam_role.create_company.arn';
