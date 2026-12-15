/**
 * Child locks of nh-393 (NH-393, MT-07 step A): what step A adds that older locked tests pinned. Step A adds one new Lambda, companyLogo,
 * with its own role and policy (label company_logo), one integration, three routes (company_logo_upload_link, company_logo_save,
 * company_logo_remove) and one invoke permission; two new S3 buckets (logo_waiting, company_logos) with their public access blocks,
 * ownership, encryption, the waiting place's lifecycle and CORS, the pictures store's bucket policy; one CloudFront distribution with its
 * origin access control and response headers policy (company_logos); its log group on the list in infra/cloudwatch.tf; one line on the
 * PII key's read list (dynamodb_read_role_arns) in infra/kms.tf. nh-393.spec.ts AC-A11 judges every line itself and allow/nh-393.json
 * declares them; the older checks below leave out exactly these things, by exact text, label and role, and nothing else, so a renamed,
 * widened or extra thing still counts against the older check.
 */
export const ROLE_LABEL = 'company_logo';
/** Step A's own Terraform resources, by exact stack, type and label. */
export const NH393_RESOURCES = [
  'infra/aws_s3_bucket.logo_waiting',
  'infra/aws_s3_bucket_public_access_block.logo_waiting',
  'infra/aws_s3_bucket_ownership_controls.logo_waiting',
  'infra/aws_s3_bucket_server_side_encryption_configuration.logo_waiting',
  'infra/aws_s3_bucket_lifecycle_configuration.logo_waiting',
  'infra/aws_s3_bucket_cors_configuration.logo_waiting',
  'infra/aws_s3_bucket.company_logos',
  'infra/aws_s3_bucket_public_access_block.company_logos',
  'infra/aws_s3_bucket_ownership_controls.company_logos',
  'infra/aws_s3_bucket_server_side_encryption_configuration.company_logos',
  'infra/aws_s3_bucket_policy.company_logos',
  'infra/aws_cloudfront_origin_access_control.company_logos',
  'infra/aws_cloudfront_response_headers_policy.company_logos',
  'infra/aws_cloudfront_distribution.company_logos',
  'infra/aws_iam_role.company_logo',
  'infra/aws_iam_role_policy.company_logo',
  'infra/aws_lambda_function.company_logo',
  'infra/aws_apigatewayv2_integration.company_logo',
  'infra/aws_apigatewayv2_route.company_logo_upload_link',
  'infra/aws_apigatewayv2_route.company_logo_save',
  'infra/aws_apigatewayv2_route.company_logo_remove',
  'infra/aws_lambda_permission.company_logo',
];
/** `address` is "infra/<type>.<label>" or "<type>.<label>"; `[0]` (a count index) is allowed on the waiting place's CORS only. */
export const isNh393Resource = (address: string): boolean => {
  const a = address.replace(/^(infra\/)?/, 'infra/').replace(/^infra\/aws_s3_bucket_cors_configuration\.logo_waiting\[0\]$/, 'infra/aws_s3_bucket_cors_configuration.logo_waiting');
  return NH393_RESOURCES.includes(a);
};

const TENANTS = String.raw`(aws_dynamodb_table\.tenants\.arn|arn:aws:dynamodb:[^ :]+:[^ :]+:table\/[\w$.{}-]*tenants)`;
const LOG = String.raw`arn:aws:logs:(af-south-1|\$\{var\.aws_region\}):[^:\s]+:log-group:\/aws\/lambda\/companyLogo:\*`;
const LG = String.raw`\{"ForAllValues:StringLike":\{"dynamodb:LeadingKeys":\["TENANT#\*"\]\}\}`;
const WAIT = String.raw`\$\{aws_s3_bucket\.logo_waiting\.arn\}\/waiting\/\*`;
const PICS = String.raw`\$\{aws_s3_bucket\.company_logos\.arn\}\/logos\/\*`;
/**
 * companyLogo's role policy, line by line, as "action resource[ condition]" (allow/nh-393.json holds the same lines). The condition is
 * optional in the match because some older readers drop it; where a reader keeps it, it must be exactly the one the spec's lines carry.
 */
export const NH393_LINES: RegExp[] = [
  new RegExp(String.raw`^dynamodb:(GetItem|PutItem|UpdateItem) ${TENANTS}( ${LG})?$`),
  new RegExp(String.raw`^s3:(PutObject|GetObject|DeleteObject) ${WAIT}$`),
  new RegExp(String.raw`^s3:(PutObject|DeleteObject) ${PICS}$`),
  new RegExp(String.raw`^logs:(CreateLogGroup|CreateLogStream|PutLogEvents) ${LOG}$`),
  /^xray:(PutTraceSegments|PutTelemetryRecords) \*$/,
];
const normal = (line: string): { action: string; resource: string; cond: string } | undefined => {
  const m = /^(?:Allow\s+)?(\S+) (\S+)(?: (null|\{.*\}))?$/.exec(line.trim());
  return m ? { action: m[1]!, resource: m[2]!, cond: m[3] && m[3] !== 'null' ? m[3] : '' } : undefined;
};
const text = (n: { action: string; resource: string; cond: string }): string => `${n.action} ${n.resource}${n.cond ? ` ${n.cond}` : ''}`;
const ROLE = /(^|\/)company_logo$/;
/** True only for one of companyLogo's own lines on companyLogo's own role. `key` is "<stack>/<label>" or the label. */
export const isNh393Grant = (line: string, key: string): boolean => {
  const n = normal(line);
  return !!n && ROLE.test(key) && NH393_LINES.some((re) => re.test(text(n)));
};
/** The same, for readers that hold the function, action and resource apart. */
export const isNh393Row = (fn: string, action: string, resource: string): boolean =>
  (fn === 'companyLogo' || ROLE.test(fn)) && NH393_LINES.some((re) => re.test(`${action} ${resource}`));
/** The same, for readers that list a function's lines as "Allow <action> <resource>[ null]". */
export const isNh393Line = (fn: string, line: string): boolean => {
  const n = normal(line);
  return !!n && (fn === 'companyLogo' || ROLE.test(fn)) && NH393_LINES.some((re) => re.test(text(n)));
};
/** The same, for readers that name the role by its Terraform label only (company_logo). */
export const isNh393Label = (label: string): boolean => ROLE.test(label);
/** True only for companyLogo's own role policy (key "<stack>/<label>" or the label) holding exactly the lines above: no other line, each kind at least once. */
export const isNh393Policy = (key: string, pairs: string[] | undefined): boolean => {
  if (!ROLE.test(key) || !pairs || !pairs.length) return false;
  if (new Set(pairs).size !== pairs.length) return false;
  const texts = pairs.map((l) => { const n = normal(l); return n ? text(n) : ''; });
  return texts.every((t) => NH393_LINES.some((re) => re.test(t))) && NH393_LINES.every((re) => texts.some((t) => re.test(t)));
};
/** The one entry step A adds to the PII key's read list (dynamodb_read_role_arns), as the readers squash it. */
export const NH393_KMS_READER = 'aws_iam_role.company_logo.arn';
export const isNh393KmsEntry = (entry: string): boolean => entry.replace(/["\s]/g, '') === NH393_KMS_READER;
/** infra/kms.tf with companyLogo's one read-list line (and the comment lines directly above it) taken out once, for the older checks that hash the file. */
export const withoutNh393KmsLine = (text: string): string =>
  text.replace(/(?:^[ \t]*#[^\n]*\n)*^[ \t]*aws_iam_role\.company_logo\.arn,[ \t]*\n/m, '');
/** companyLogo's log group, the one entry step A adds to the list in infra/cloudwatch.tf. */
export const NH393_LOG_GROUP = '/aws/lambda/companyLogo';
/** The pictures store, the one new bucket kept from destroy (prevent_destroy), by Terraform label. */
export const NH393_PROTECTED = 'aws_s3_bucket.company_logos';
