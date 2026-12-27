import { policyLines, resourcesOf } from '../rec-04/iam';

/**
 * Child lock nh-375.1 (NH-375, ER-11 step A, 19 Dec 2026): what step A adds that older locked tests pinned. Step A adds two Lambdas with
 * their own roles and policies: peopleUpload (label people_upload; three JWT routes on one integration, one invoke permission) and
 * peopleUploadSave (label people_upload_save; an SQS event source mapping on the FIFO queue people_upload), the FIFO queue with its
 * dead-letter queue, an alarm, and both log groups on the list in infra/cloudwatch.tf. infra/kms.tf is NOT touched.
 * nh-375.spec.ts AC-A13 judges every line and every resource itself and allow/nh-375.json declares the IAM lines; the older checks leave
 * out exactly these things, by exact text, label and role, and nothing else, so a renamed, widened or extra thing still counts.
 */
export const UPLOAD = 'people_upload';
export const SAVE = 'people_upload_save';
/** Step A's own Terraform resources, by exact stack, type and label. */
export const NH375_RESOURCES = [
  'infra/aws_iam_role.people_upload',
  'infra/aws_iam_role_policy.people_upload',
  'infra/aws_lambda_function.people_upload',
  'infra/aws_apigatewayv2_integration.people_upload',
  'infra/aws_apigatewayv2_route.people_upload_check',
  'infra/aws_apigatewayv2_route.people_upload_add',
  'infra/aws_apigatewayv2_route.people_upload_current',
  'infra/aws_lambda_permission.people_upload',
  'infra/aws_iam_role.people_upload_save',
  'infra/aws_iam_role_policy.people_upload_save',
  'infra/aws_lambda_function.people_upload_save',
  'infra/aws_lambda_event_source_mapping.people_upload_save',
  'infra/aws_sqs_queue.people_upload',
  'infra/aws_sqs_queue.people_upload_dlq',
  'infra/aws_cloudwatch_metric_alarm.people_upload_dlq_not_empty',
];
/** `address` is "infra/<type>.<label>" or "<type>.<label>". */
export const isNh375Resource = (address: string): boolean => NH375_RESOURCES.includes(address.replace(/^(infra\/)?/, 'infra/'));
/** The three routes step A adds. */
export const NH375_ROUTE_KEYS = ['POST /v1/people/uploads/check', 'POST /v1/people/uploads', 'GET /v1/people/uploads/current'];
/** True for one of the three route keys, written with or without the space and quotes ("POST/v1/..." as some readers squash it). */
export const isNh375RouteKey = (key: string): boolean => NH375_ROUTE_KEYS.some((k) => key.replace(/["\s]/g, '') === k.replace(/\s/g, ''));

type Cond = Record<string, Record<string, unknown>> | null;
interface Line { actions: string[]; resource: RegExp; cond: Cond }
const R = String.raw;
const CORE = /^(aws_dynamodb_table\.core_people\.arn|\$\{aws_dynamodb_table\.core_people\.arn\}|arn:aws:dynamodb:[^ :]+:[^ :]+:table\/[\w$.{}-]*core[\w$.{}-]*)$/;
const BY_COMPANY = /^(\$\{aws_dynamodb_table\.core_people\.arn\}|arn:aws:dynamodb:[^ :]+:[^ :]+:table\/[\w$.{}-]*core[\w$.{}-]*)\/index\/by_company$/;
const EMPLOYEES = /^(aws_dynamodb_table\.employees\.arn|arn:aws:dynamodb:[^ :]+:[^ :]+:table\/employees)$/;
const TENANT_INDEX = /^(\$\{aws_dynamodb_table\.employees\.arn\}|arn:aws:dynamodb:[^ :]+:[^ :]+:table\/employees)\/index\/tenant-index$/;
const KEY = /^(module\.kms_pii\.key_arn|arn:aws:kms:[^ :]+:[^ :]+:key\/[\w$.{}-]+)$/;
const QUEUE = /^(aws_sqs_queue\.people_upload\.arn|arn:aws:sqs:[^ :]+:[^ :]+:[\w$.{}-]*people-upload\.fifo)$/;
const LOG = (fn: string) => new RegExp(R`^arn:aws:logs:(af-south-1|\$\{var\.aws_region\}):[^:\s]+:log-group:\/aws\/lambda\/${fn}:\*$`);
const UPLOAD_KEYS: Cond = { 'ForAllValues:StringLike': { 'dynamodb:LeadingKeys': ['TENANT#*#UPLOAD#*'] } };
/** Child lock nh-375.2 (NH-423, 22 Dec 2026): the saver's three dynamodb lines carry the key limit (people and upload items only; allow/nh-423.json). */
const SAVE_KEYS: Cond = { 'ForAllValues:StringLike': { 'dynamodb:LeadingKeys': ['TENANT#*#PERSON#*', 'TENANT#*#UPLOAD#*'] } };
const kmsCond = (tables: string | string[]): Cond => ({
  StringEquals: { 'kms:ViaService': 'dynamodb.af-south-1.amazonaws.com', 'kms:EncryptionContext:aws:dynamodb:tableName': tables },
});
const kmsVia = (c: Record<string, unknown>): Record<string, unknown> => ({ ...c, 'kms:ViaService': /^dynamodb\.(af-south-1|\$\{var\.aws_region\})\.amazonaws\.com$/.test(String(c['kms:ViaService'])) ? 'dynamodb.af-south-1.amazonaws.com' : c['kms:ViaService'] });
const XRAY: Line = { actions: ['xray:PutTraceSegments', 'xray:PutTelemetryRecords'], resource: /^\*$/, cond: null };
/** peopleUpload's role policy, line by line (allow/nh-375.json holds the same lines). */
export const NH375_UPLOAD_LINES: Line[] = [
  { actions: ['dynamodb:GetItem', 'dynamodb:PutItem', 'dynamodb:UpdateItem'], resource: CORE, cond: UPLOAD_KEYS },
  { actions: ['dynamodb:Query'], resource: BY_COMPANY, cond: null },
  { actions: ['dynamodb:Query'], resource: TENANT_INDEX, cond: null },
  { actions: ['dynamodb:Scan'], resource: EMPLOYEES, cond: null },
  { actions: ['kms:Decrypt', 'kms:DescribeKey', 'kms:GenerateDataKey'], resource: KEY, cond: kmsCond(['aws_dynamodb_table.core_people.name', 'aws_dynamodb_table.employees.name']) },
  { actions: ['logs:CreateLogStream', 'logs:PutLogEvents'], resource: LOG('peopleUpload'), cond: null },
  { actions: ['sqs:SendMessage'], resource: QUEUE, cond: null },
  XRAY,
];
/** peopleUploadSave's role policy, line by line: its own table only (by key, nh-375.2), no key beyond the one table's, the queue it reads. */
export const NH375_SAVE_LINES: Line[] = [
  { actions: ['dynamodb:GetItem', 'dynamodb:PutItem', 'dynamodb:UpdateItem'], resource: CORE, cond: SAVE_KEYS },
  { actions: ['kms:Decrypt', 'kms:DescribeKey', 'kms:GenerateDataKey'], resource: KEY, cond: kmsCond('aws_dynamodb_table.core_people.name') },
  { actions: ['logs:CreateLogStream', 'logs:PutLogEvents'], resource: LOG('peopleUploadSave'), cond: null },
  { actions: ['sqs:ReceiveMessage', 'sqs:DeleteMessage', 'sqs:GetQueueAttributes'], resource: QUEUE, cond: null },
  XRAY,
];
const normal = (line: string): { action: string; resource: string; cond: Cond } | undefined => {
  const m = /^(?:Allow\s+)?(\S+) (\S+)(?: (null|\{.*\}))?$/.exec(line.trim());
  if (!m) return undefined;
  let cond: Cond = null;
  if (m[3] && m[3] !== 'null') { try { cond = JSON.parse(m[3]) as Cond; } catch { return undefined; } }
  return { action: m[1]!, resource: m[2]!, cond };
};
const sorted = (v: unknown): unknown => Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)).map(([k, x]) => [k, sorted(x)])) : v;
const sameCond = (a: Cond, b: Cond): boolean => {
  const norm = (c: Cond) => (c && c.StringEquals ? { ...c, StringEquals: kmsVia(c.StringEquals) } : c);
  return JSON.stringify(sorted(norm(a))) === JSON.stringify(sorted(norm(b)));
};
const matches = (l: Line, n: { action: string; resource: string; cond: Cond }): boolean => l.actions.includes(n.action) && l.resource.test(n.resource) && sameCond(l.cond, n.cond);
const UPLOAD_ROLE = /(^|\/)people_upload$/;
const SAVE_ROLE = /(^|\/)people_upload_save$/;
const linesFor = (keyOrFn: string): Line[] | undefined =>
  UPLOAD_ROLE.test(keyOrFn) || keyOrFn === 'peopleUpload' ? NH375_UPLOAD_LINES
    : SAVE_ROLE.test(keyOrFn) || keyOrFn === 'peopleUploadSave' ? NH375_SAVE_LINES : undefined;
/** True only for one of step A's own lines on that line's own role. `key` is "<stack>/<label>" or the label. */
export const isNh375Grant = (line: string, key: string): boolean => {
  const n = normal(line);
  const set = linesFor(key);
  return !!n && !!set && set.some((l) => matches(l, n));
};
/** The same, for readers that hold the function (or role), action and resource apart (no condition: judged by nh-375.spec.ts AC-A13). */
export const isNh375Row = (fn: string, action: string, resource: string): boolean => {
  const set = linesFor(fn);
  return !!set && set.some((l) => l.actions.includes(action) && l.resource.test(resource));
};
/** True for step A's two role labels (people_upload, people_upload_save), with or without the stack. */
export const isNh375Label = (label: string): boolean => UPLOAD_ROLE.test(label) || SAVE_ROLE.test(label);
/** True only for one of step A's two role policies holding exactly its own lines: no other line, no line twice, each kind at least once. */
export const isNh375Policy = (key: string, pairs: string[] | undefined): boolean => {
  const set = linesFor(key);
  if (!set || !pairs || !pairs.length) return false;
  if (new Set(pairs).size !== pairs.length) return false;
  const ns = pairs.map(normal);
  return ns.every((n) => !!n && set.some((l) => matches(l, n))) && set.every((l) => ns.some((n) => !!n && matches(l, n)));
};
/** True only for step A's own policy block (aws_iam_role_policy.<label> in infra) holding exactly its lines, for readers that walk blocks. */
export function isNh375PolicyBlock(b: { labels: string[]; raw: string }): boolean {
  if (b.labels[0] !== 'aws_iam_role_policy' || (b.labels[1] !== UPLOAD && b.labels[1] !== SAVE)) return false;
  const mine = resourcesOf('infra', 'aws_iam_role_policy').find((x) => x.labels[1] === b.labels[1]);
  return !!mine && mine.raw === b.raw && isNh375Policy(`infra/${b.labels[1]}`, policyLines()[`infra/${b.labels[1]}`]?.pairs);
}
/** The two log groups step A adds to the list in infra/cloudwatch.tf. */
export const NH375_LOG_GROUPS = ['/aws/lambda/peopleUpload', '/aws/lambda/peopleUploadSave'];
/** True only when `label` is one of step A's two roles and its policy (read from infra as rec-04/iam reads it) holds exactly its lines. */
export const isNh375RoleExact = (label: string): boolean =>
  isNh375Label(label) && isNh375Policy(`infra/${label}`, policyLines()[`infra/${label}`]?.pairs);
