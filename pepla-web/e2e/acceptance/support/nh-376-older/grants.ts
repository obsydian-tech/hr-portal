import { policyLines, resourcesOf } from '../rec-04/iam';

/**
 * Child lock nh-376.1 (NH-376, ER-12 step A, 19 Dec 2026): what step A adds that older locked tests pinned. Step A adds two Lambdas with
 * their own roles and policies: personLeaving (label person_leaving; three JWT routes on one integration, one invoke permission) and
 * personLeftSignIn (label person_left_sign_in; an EventBridge rule and target on the onboarding bus, an invoke permission, an on-failure
 * queue and a target dead-letter queue with its queue policy, three alarms and a log metric filter with its alarm); both log groups on the
 * list in infra/cloudwatch.tf. infra/kms.tf is NOT touched: each role holds its own key read through DynamoDB (T-376A.8).
 * nh-376.spec.ts AC-A11 and AC-A15 judge every line itself and allow/nh-376.json declares the IAM lines; the older checks leave out exactly
 * these things, by exact text, label and role, and nothing else, so a renamed, widened or extra thing still counts.
 */
export const LEAVING = 'person_leaving';
export const SIGN_IN = 'person_left_sign_in';
/** Step A's own Terraform resources, by exact stack, type and label. */
export const NH376_RESOURCES = [
  'infra/aws_iam_role.person_leaving',
  'infra/aws_iam_role_policy.person_leaving',
  'infra/aws_lambda_function.person_leaving',
  'infra/aws_apigatewayv2_integration.person_leaving',
  'infra/aws_apigatewayv2_route.person_notice',
  'infra/aws_apigatewayv2_route.person_notice_withdraw',
  'infra/aws_apigatewayv2_route.person_rehire',
  'infra/aws_lambda_permission.person_leaving',
  'infra/aws_iam_role.person_left_sign_in',
  'infra/aws_iam_role_policy.person_left_sign_in',
  'infra/aws_lambda_function.person_left_sign_in',
  'infra/aws_lambda_function_event_invoke_config.person_left_sign_in',
  'infra/aws_cloudwatch_event_rule.person_left_sign_in',
  'infra/aws_cloudwatch_event_target.person_left_sign_in',
  'infra/aws_lambda_permission.person_left_sign_in',
  'infra/aws_sqs_queue.person_left_sign_in_failed',
  'infra/aws_sqs_queue.person_left_dead_letter',
  'infra/aws_sqs_queue_policy.person_left_dead_letter',
  'infra/aws_cloudwatch_metric_alarm.person_left_sign_in_failed',
  'infra/aws_cloudwatch_metric_alarm.person_left_dead_letter',
  'infra/aws_cloudwatch_metric_alarm.person_left_sign_in_errors',
  'infra/aws_cloudwatch_metric_alarm.person_left_sign_in_left_on',
  'infra/aws_cloudwatch_log_metric_filter.person_left_sign_in_left_on',
];
/** `address` is "infra/<type>.<label>" or "<type>.<label>". */
export const isNh376Resource = (address: string): boolean => NH376_RESOURCES.includes(address.replace(/^(infra\/)?/, 'infra/'));
/** The three routes step A adds (D-376.5, D-376.9a, D-376.12). */
export const NH376_ROUTE_KEYS = ['POST /v1/people/{id}/notice', 'POST /v1/people/{id}/notice/withdraw', 'POST /v1/people/{id}/rehire'];
/** True for one of the three route keys, written with or without the space and quotes ("POST/v1/..." as some readers squash it). */
export const isNh376RouteKey = (key: string): boolean => NH376_ROUTE_KEYS.some((k) => key.replace(/["\s]/g, '') === k.replace(/\s/g, ''));

const R = String.raw;
const REGION = R`(af-south-1|\$\{var\.aws_region\})`;
const CORE = R`(aws_dynamodb_table\.core_people\.arn|\$\{aws_dynamodb_table\.core_people\.arn\}|arn:aws:dynamodb:[^ :]+:[^ :]+:table\/[\w$.{}-]*core[\w$.{}-]*)`;
const BY_SIGNIN = R`(\$\{aws_dynamodb_table\.core_people\.arn\}|arn:aws:dynamodb:[^ :]+:[^ :]+:table\/[\w$.{}-]*core[\w$.{}-]*)\/index\/by_signin`;
const EMPLOYEES = R`(aws_dynamodb_table\.employees\.arn|arn:aws:dynamodb:[^ :]+:[^ :]+:table\/employees)`;
const TENANTS = R`(aws_dynamodb_table\.tenants\.arn|arn:aws:dynamodb:[^ :]+:[^ :]+:table\/[\w$.{}-]*tenants)`;
const POOL = R`(aws_cognito_user_pool\.naleko_dev\.arn|arn:aws:cognito-idp:[^ :]+:[^ :]+:userpool\/[\w$.{}-]+)`;
const KEY = R`(module\.kms_pii\.key_arn|arn:aws:kms:[^ :]+:[^ :]+:key\/[\w$.{}-]+)`;
const VIA = R` \{"StringEquals":\{"kms:ViaService":"dynamodb\.${REGION}\.amazonaws\.com"\}\}`;
const LOG = (fn: string) => R`arn:aws:logs:${REGION}:[^:\s]+:log-group:\/aws\/lambda\/${fn}:\*`;
const FAILQ = R`(aws_sqs_queue\.person_left_sign_in_failed\.arn|arn:aws:sqs:[^ :]+:[^ :]+:[\w$.{}-]*person-left-sign-in-failed[\w$.{}-]*)`;
/** personLeaving's role policy, line by line, as "action resource[ condition]" (spec AC-A15; allow/nh-376.json holds the same lines). */
export const NH376_LEAVING_LINES: RegExp[] = [
  new RegExp(R`^cognito-idp:(AdminGetUser|AdminListGroupsForUser) ${POOL}$`),
  new RegExp(R`^dynamodb:(GetItem|Query|UpdateItem|PutItem|ConditionCheckItem) ${CORE}$`),
  new RegExp(R`^dynamodb:GetItem ${EMPLOYEES}$`),
  new RegExp(R`^kms:(Decrypt|GenerateDataKey|DescribeKey) ${KEY}${VIA}$`),
  new RegExp(R`^logs:(CreateLogStream|PutLogEvents) ${LOG('personLeaving')}$`),
  /^xray:(PutTraceSegments|PutTelemetryRecords) \*$/,
];
/** personLeftSignIn's role policy, line by line (spec AC-A15). No table write, no AdminEnableUser, no group action. */
export const NH376_SIGN_IN_LINES: RegExp[] = [
  new RegExp(R`^cognito-idp:(AdminGetUser|AdminDisableUser|AdminUserGlobalSignOut) ${POOL}$`),
  new RegExp(R`^dynamodb:GetItem ${CORE}$`),
  new RegExp(R`^dynamodb:Query ${BY_SIGNIN}$`),
  new RegExp(R`^dynamodb:Query ${TENANTS}$`),
  new RegExp(R`^kms:(Decrypt|DescribeKey) ${KEY}${VIA}$`),
  new RegExp(R`^logs:(CreateLogStream|PutLogEvents) ${LOG('personLeftSignIn')}$`),
  new RegExp(R`^sqs:SendMessage ${FAILQ}$`),
  /^xray:(PutTraceSegments|PutTelemetryRecords) \*$/,
];
const normal = (line: string): { action: string; resource: string; cond: string } | undefined => {
  const m = /^(?:Allow\s+)?(\S+) (\S+)(?: (null|\{.*\}))?$/.exec(line.trim());
  return m ? { action: m[1]!, resource: m[2]!, cond: m[3] && m[3] !== 'null' ? m[3] : '' } : undefined;
};
const text = (n: { action: string; resource: string; cond: string }): string => `${n.action} ${n.resource}${n.cond ? ` ${n.cond}` : ''}`;
const LEAVING_ROLE = /(^|\/)person_leaving$/;
const SIGN_IN_ROLE = /(^|\/)person_left_sign_in$/;
const linesFor = (keyOrFn: string): RegExp[] | undefined =>
  LEAVING_ROLE.test(keyOrFn) || keyOrFn === 'personLeaving' ? NH376_LEAVING_LINES
    : SIGN_IN_ROLE.test(keyOrFn) || keyOrFn === 'personLeftSignIn' ? NH376_SIGN_IN_LINES : undefined;
/** True only for one of step A's own lines on that line's own role. `key` is "<stack>/<label>" or the label. */
export const isNh376Grant = (line: string, key: string): boolean => {
  const n = normal(line);
  const set = linesFor(key);
  return !!n && !!set && set.some((re) => re.test(text(n)));
};
/** The same, for readers that hold the function (or role), action and resource apart. */
export const isNh376Row = (fn: string, action: string, resource: string): boolean => {
  const set = linesFor(fn);
  return !!set && set.some((re) => re.test(`${action} ${resource}`));
};
/** True for step A's two role labels (person_leaving, person_left_sign_in), with or without the stack. */
export const isNh376Label = (label: string): boolean => LEAVING_ROLE.test(label) || SIGN_IN_ROLE.test(label);
/** True only for one of step A's two role policies holding exactly its own lines: no other line, no line twice, each kind at least once. */
export const isNh376Policy = (key: string, pairs: string[] | undefined): boolean => {
  const set = linesFor(key);
  if (!set || !pairs || !pairs.length) return false;
  if (new Set(pairs).size !== pairs.length) return false;
  const texts = pairs.map((l) => { const n = normal(l); return n ? text(n) : ''; });
  return texts.every((t) => set.some((re) => re.test(t))) && set.every((re) => texts.some((t) => re.test(t)));
};
/** True only for step A's own policy block (aws_iam_role_policy.<label> in infra) holding exactly its lines, for readers that walk blocks. */
export function isNh376PolicyBlock(b: { labels: string[]; raw: string }): boolean {
  if (b.labels[0] !== 'aws_iam_role_policy' || (b.labels[1] !== LEAVING && b.labels[1] !== SIGN_IN)) return false;
  const mine = resourcesOf('infra', 'aws_iam_role_policy').find((x) => x.labels[1] === b.labels[1]);
  return !!mine && mine.raw === b.raw && isNh376Policy(`infra/${b.labels[1]}`, policyLines()[`infra/${b.labels[1]}`]?.pairs);
}
/** The two log groups step A adds to the list in infra/cloudwatch.tf. */
export const NH376_LOG_GROUPS = ['/aws/lambda/personLeaving', '/aws/lambda/personLeftSignIn'];
/** True only when `label` is one of step A's two roles and its policy (read from infra as rec-04/iam reads it) holds exactly its lines. */
export const isNh376RoleExact = (label: string): boolean =>
  isNh376Label(label) && isNh376Policy(`infra/${label}`, policyLines()[`infra/${label}`]?.pairs);
