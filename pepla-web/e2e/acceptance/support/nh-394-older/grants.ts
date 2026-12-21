import { policyLines, resourcesOf } from '../rec-04/iam';

/**
 * Child lock nh-394.1 (NH-394, MT-08 step A, 20 Dec 2026): what step A adds that older locked tests pinned. Step A adds two Lambdas with
 * their own roles and policies: companyReplyAddress (label company_reply_address; three JWT routes GET/PUT/DELETE
 * /v1/admin/company/reply-address on one integration, one invoke permission) and confirmReplyAddress (label confirm_reply_address; two
 * public routes POST /v1/reply-address/check and /confirm on one integration, one invoke permission); both log groups on the list in
 * infra/cloudwatch.tf; one line each on the PII key's read list (dynamodb_read_role_arns) in infra/kms.tf; two throttle settings on the
 * stage for the two public routes. nh-394.spec.ts AC-A13 judges every line and resource itself and allow/nh-394.json declares the IAM
 * lines; the older checks leave out exactly these things, by exact text, label and role, and nothing else, so a renamed, widened or extra
 * thing still counts.
 */
export const SET = 'company_reply_address';
export const CONFIRM = 'confirm_reply_address';
/** Step A's own Terraform resources, by exact stack, type and label. */
export const NH394_RESOURCES = [
  'infra/aws_iam_role.company_reply_address',
  'infra/aws_iam_role_policy.company_reply_address',
  'infra/aws_lambda_function.company_reply_address',
  'infra/aws_apigatewayv2_integration.company_reply_address',
  'infra/aws_apigatewayv2_route.company_reply_address_get',
  'infra/aws_apigatewayv2_route.company_reply_address_put',
  'infra/aws_apigatewayv2_route.company_reply_address_delete',
  'infra/aws_lambda_permission.company_reply_address',
  'infra/aws_iam_role.confirm_reply_address',
  'infra/aws_iam_role_policy.confirm_reply_address',
  'infra/aws_lambda_function.confirm_reply_address',
  'infra/aws_apigatewayv2_integration.confirm_reply_address',
  'infra/aws_apigatewayv2_route.reply_address_check',
  'infra/aws_apigatewayv2_route.reply_address_confirm',
  'infra/aws_lambda_permission.confirm_reply_address',
];
/** `address` is "infra/<type>.<label>" or "<type>.<label>". */
export const isNh394Resource = (address: string): boolean => NH394_RESOURCES.includes(address.replace(/^(infra\/)?/, 'infra/'));
/** The five routes step A adds; the last two are public (no sign-in), like the invite routes. */
export const NH394_ROUTE_KEYS = ['GET /v1/admin/company/reply-address', 'PUT /v1/admin/company/reply-address', 'DELETE /v1/admin/company/reply-address', 'POST /v1/reply-address/check', 'POST /v1/reply-address/confirm'];
export const NH394_PUBLIC_ROUTE_KEYS = ['POST /v1/reply-address/check', 'POST /v1/reply-address/confirm'];
/** True for one of the five route keys, written with or without the space and quotes ("POST/v1/..." as some readers squash it). */
export const isNh394RouteKey = (key: string): boolean => NH394_ROUTE_KEYS.some((k) => key.replace(/["\s]/g, '') === k.replace(/\s/g, ''));
/** True for one of the two public route keys. */
export const isNh394PublicRouteKey = (key: string): boolean => NH394_PUBLIC_ROUTE_KEYS.some((k) => key.replace(/["\s]/g, '') === k.replace(/\s/g, ''));
/** The two variable/variable-like names step A adds: the email mode setting (default TEST_ADDRESS, nh-394.spec.ts AC-A13 pins it). */
export const NH394_VARIABLES = ['reply_confirm_email_mode'];

type Cond = Record<string, Record<string, unknown>> | null;
interface Line { actions: string[]; resource: RegExp; cond: Cond }
const R = String.raw;
const TENANTS = /^(aws_dynamodb_table\.tenants\.arn|\$\{aws_dynamodb_table\.tenants\.arn\}|arn:aws:dynamodb:[^ :]+:[^ :]+:table\/[\w$.{}-]*tenants)$/;
const LOG = (fn: string) => new RegExp(R`^arn:aws:logs:(af-south-1|\$\{var\.aws_region\}):[^:\s]+:log-group:\/aws\/lambda\/${fn}:\*$`);
/** Company cards and history rows (TENANT#...) and link rows (REPLYLINK#...), nothing else (spec §3). */
const KEYS: Cond = { 'ForAllValues:StringLike': { 'dynamodb:LeadingKeys': ['REPLYLINK#*', 'TENANT#*'] } };
const XRAY: Line = { actions: ['xray:PutTraceSegments', 'xray:PutTelemetryRecords'], resource: /^\*$/, cond: null };
const linesOf = (fn: string): Line[] => [
  { actions: ['dynamodb:GetItem', 'dynamodb:PutItem', 'dynamodb:UpdateItem'], resource: TENANTS, cond: KEYS },
  { actions: ['logs:CreateLogGroup', 'logs:CreateLogStream', 'logs:PutLogEvents'], resource: LOG(fn), cond: null },
  XRAY,
];
/** companyReplyAddress's role policy, line by line (allow/nh-394.json holds the same lines). */
export const NH394_SET_LINES: Line[] = linesOf('companyReplyAddress');
/** confirmReplyAddress's role policy, line by line: the same table rights, its own log group. */
export const NH394_CONFIRM_LINES: Line[] = linesOf('confirmReplyAddress');
const normal = (line: string): { action: string; resource: string; cond: Cond } | undefined => {
  const m = /^(?:Allow\s+)?(\S+) (\S+)(?: (null|\{.*\}))?$/.exec(line.trim());
  if (!m) return undefined;
  let cond: Cond = null;
  if (m[3] && m[3] !== 'null') { try { cond = JSON.parse(m[3]) as Cond; } catch { return undefined; } }
  return { action: m[1]!, resource: m[2]!, cond };
};
/** Object keys and the LeadingKeys list sorted, so the order a builder writes them in does not count. */
const sorted = (v: unknown): unknown => Array.isArray(v) ? v.map(sorted).sort() : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)).map(([k, x]) => [k, sorted(x)])) : v;
const sameCond = (a: Cond, b: Cond): boolean => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));
const matches = (l: Line, n: { action: string; resource: string; cond: Cond }): boolean => l.actions.includes(n.action) && l.resource.test(n.resource) && sameCond(l.cond, n.cond);
const SET_ROLE = /(^|\/)company_reply_address$/;
const CONFIRM_ROLE = /(^|\/)confirm_reply_address$/;
const linesFor = (keyOrFn: string): Line[] | undefined =>
  SET_ROLE.test(keyOrFn) || keyOrFn === 'companyReplyAddress' ? NH394_SET_LINES
    : CONFIRM_ROLE.test(keyOrFn) || keyOrFn === 'confirmReplyAddress' ? NH394_CONFIRM_LINES : undefined;
/** True only for one of step A's own lines on that line's own role. `key` is "<stack>/<label>" or the label. */
export const isNh394Grant = (line: string, key: string): boolean => {
  const n = normal(line);
  const set = linesFor(key);
  return !!n && !!set && set.some((l) => matches(l, n));
};
/** The same, for readers that hold the function (or role), action and resource apart (no condition: judged by nh-394.spec.ts AC-A13). */
export const isNh394Row = (fn: string, action: string, resource: string): boolean => {
  const set = linesFor(fn);
  return !!set && set.some((l) => l.actions.includes(action) && l.resource.test(resource));
};
/** The same, for readers that list a function's lines as "Allow <action> <resource>[ cond]". */
export const isNh394Line = (fn: string, line: string): boolean => isNh394Grant(line, fn);
/** True for step A's two role labels (company_reply_address, confirm_reply_address), with or without the stack. */
export const isNh394Label = (label: string): boolean => SET_ROLE.test(label) || CONFIRM_ROLE.test(label);
/** True only for one of step A's two role policies holding exactly its own lines: no other line, no line twice, each kind at least once. */
export const isNh394Policy = (key: string, pairs: string[] | undefined): boolean => {
  const set = linesFor(key);
  if (!set || !pairs || !pairs.length) return false;
  if (new Set(pairs).size !== pairs.length) return false;
  const ns = pairs.map(normal);
  return ns.every((n) => !!n && set.some((l) => matches(l, n))) && set.every((l) => ns.some((n) => !!n && matches(l, n)));
};
/** True only for step A's own policy block (aws_iam_role_policy.<label> in infra) holding exactly its lines, for readers that walk blocks. */
export function isNh394PolicyBlock(b: { labels: string[]; raw: string }): boolean {
  if (b.labels[0] !== 'aws_iam_role_policy' || (b.labels[1] !== SET && b.labels[1] !== CONFIRM)) return false;
  const mine = resourcesOf('infra', 'aws_iam_role_policy').find((x) => x.labels[1] === b.labels[1]);
  return !!mine && mine.raw === b.raw && isNh394Policy(`infra/${b.labels[1]}`, policyLines()[`infra/${b.labels[1]}`]?.pairs);
}
/** True only when `label` is one of step A's two roles and its policy (read from infra as rec-04/iam reads it) holds exactly its lines. */
export const isNh394RoleExact = (label: string): boolean =>
  isNh394Label(label) && isNh394Policy(`infra/${label}`, policyLines()[`infra/${label}`]?.pairs);
/** The two entries step A adds to the PII key's read list (dynamodb_read_role_arns), as the readers squash them. */
export const NH394_KMS_READERS = ['aws_iam_role.company_reply_address.arn', 'aws_iam_role.confirm_reply_address.arn'];
export const isNh394KmsEntry = (entry: string): boolean => NH394_KMS_READERS.includes(entry.replace(/["\s]/g, ''));
/** infra/kms.tf with step A's two read-list lines (and the comment lines directly above each) taken out once each. */
export const withoutNh394KmsLines = (text: string): string =>
  text
    .replace(/(?:^[ \t]*#[^\n]*\n)*^[ \t]*aws_iam_role\.company_reply_address\.arn,[ \t]*\n/m, '')
    .replace(/(?:^[ \t]*#[^\n]*\n)*^[ \t]*aws_iam_role\.confirm_reply_address\.arn,[ \t]*\n/m, '');
/** The two log groups step A adds to the list in infra/cloudwatch.tf. */
export const NH394_LOG_GROUPS = ['/aws/lambda/companyReplyAddress', '/aws/lambda/confirmReplyAddress'];
