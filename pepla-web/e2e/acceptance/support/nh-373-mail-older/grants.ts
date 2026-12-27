import { NH403_LINES } from '../nh-403-older/grants';
import { policyLines, resourcesOf } from '../rec-04/iam';

/**
 * Child lock nh-373-mail.1 (NH-373 step B, the change-request emails, 20 Dec 2026): what step B adds that older locked tests pinned.
 * Step B adds one Lambda, sendPersonRequestEmail (label send_person_request_email), with its own role and inline policy, a rule on the
 * onboarding bus (request.created, request.approved, request.declined) with its target and invoke permission, a failure queue
 * (person_request_email_failed) that the role may send to, a log metric filter and two alarms, its log group on the list in
 * infra/cloudwatch.tf and one setting (person_request_email_mode). nh-373-mail.spec.ts AC-B1 and AC-B5 judge every line and resource
 * itself and allow/nh-373-mail.json declares the IAM lines; the older checks leave out exactly these things, by exact type, label and
 * text, and nothing else, so a renamed, widened or extra thing still counts.
 */
export const LABEL = 'send_person_request_email';
export const QUEUE = 'person_request_email_failed';
/** Step B's own Terraform resources, by exact stack, type and label. */
export const NH373_MAIL_RESOURCES = [
  'infra/aws_iam_role.send_person_request_email',
  'infra/aws_iam_role_policy.send_person_request_email',
  'infra/aws_lambda_function.send_person_request_email',
  'infra/aws_lambda_function_event_invoke_config.send_person_request_email',
  'infra/aws_cloudwatch_event_rule.send_person_request_email',
  'infra/aws_cloudwatch_event_target.send_person_request_email',
  'infra/aws_lambda_permission.send_person_request_email',
  'infra/aws_sqs_queue.person_request_email_failed',
  'infra/aws_cloudwatch_log_metric_filter.person_request_email_trouble',
  'infra/aws_cloudwatch_metric_alarm.person_request_email_trouble',
  'infra/aws_cloudwatch_metric_alarm.person_request_email_failed',
  // Only if the builder makes the log group in the card's file (D-373B.17) instead of on the list in cloudwatch.tf (T-373M.10).
  'infra/aws_cloudwatch_log_group.send_person_request_email',
];
/** `address` is "infra/<type>.<label>" or "<type>.<label>". */
export const isNh373MailResource = (address: string): boolean => NH373_MAIL_RESOURCES.includes(address.replace(/^(infra\/)?/, 'infra/'));
/** The one setting step B adds (default TEST_ADDRESS; nh-373-mail.spec.ts AC-B5 pins it). */
export const NH373_MAIL_VARIABLES = ['person_request_email_mode'];
/** The log group step B adds to the list in infra/cloudwatch.tf. */
export const NH373_MAIL_LOG_GROUPS = ['/aws/lambda/sendPersonRequestEmail'];
export const NH373_MAIL_FUNCTIONS = ['sendPersonRequestEmail'];

const LOG = (a: string) => `Allow logs:${a} arn:aws:logs:af-south-1:000000000000:log-group:/aws/lambda/sendPersonRequestEmail:* null`;
const TBL = 'aws_dynamodb_table.core_people.arn';
const KEY = 'module.kms_pii.key_arn';
/** The key through DynamoDB only: with the table-name context (as step A's writers) or with ViaService alone (D-373.25's words). */
const VIA = [
  '{"StringEquals":{"kms:ViaService":"dynamodb.af-south-1.amazonaws.com","kms:EncryptionContext:aws:dynamodb:tableName":"aws_dynamodb_table.core_people.name"}}',
  '{"StringEquals":{"kms:ViaService":"dynamodb.af-south-1.amazonaws.com"}}',
];
/**
 * Child lock nh-373-mail.3 (NH-436 step A, 25 Dec 2026, D-436.1): the role's table lines are either NH-373 step B's three (no condition) or,
 * exactly, NH-436 step A's: GetItem and Query on a person's partition only, and UpdateItem on the nine marker and key names only, on a
 * person's partition, nothing returned, as rec-04/iam's policyLines prints them (condition keys in the .tf's order, spec N-2). nh-436-a.spec.ts
 * AC-A1 judges the narrowed form itself; here either form is the role's own, and nothing else is.
 */
const READ_436 = '{"ForAllValues:StringLike":{"dynamodb:LeadingKeys":["TENANT#*#PERSON#*"]}}';
const WRITE_436 = '{"ForAllValues:StringEquals":{"dynamodb:Attributes":["pk","sk","tenant_id","msg_created","msg_created_at","msg_created_id","msg_decided","msg_decided_at","msg_decided_id"]},"ForAllValues:StringLike":{"dynamodb:LeadingKeys":["TENANT#*#PERSON#*"]},"StringEqualsIfExists":{"dynamodb:ReturnValues":["NONE"]},"Null":{"dynamodb:Attributes":"false"}}';
const TABLE_LINES = (narrow: boolean) => (narrow
  ? [`Allow dynamodb:GetItem ${TBL} ${READ_436}`, `Allow dynamodb:Query ${TBL} ${READ_436}`, `Allow dynamodb:UpdateItem ${TBL} ${WRITE_436}`]
  : [`Allow dynamodb:GetItem ${TBL} null`, `Allow dynamodb:Query ${TBL} null`, `Allow dynamodb:UpdateItem ${TBL} null`]);
const base = (via: string, group: boolean, narrow = false) => [
  ...TABLE_LINES(narrow),
  ...['Decrypt', 'DescribeKey', 'GenerateDataKey'].map((a) => `Allow kms:${a} ${KEY} ${via}`),
  ...(group ? [LOG('CreateLogGroup')] : []), LOG('CreateLogStream'), LOG('PutLogEvents'),
  `Allow sqs:SendMessage aws_sqs_queue.${QUEUE}.arn null`, 'Allow xray:PutTelemetryRecords * null', 'Allow xray:PutTraceSegments * null',
].sort();
/** D-373.25's lines for the role, exactly, as rec-04/iam's policyLines prints them (each of the four allowed forms, each with step B's or NH-436 step A's table lines; child lock nh-403.1: each with or without its one GetItem line on the company list). */
export const NH373_MAIL_EXPECTED: string[][] = VIA.flatMap((v) => [base(v, false), base(v, true), base(v, false, true), base(v, true, true)])
  .flatMap((x) => [x, [...x, ...NH403_LINES[LABEL]!].sort()]);
const sameAsOne = (pairs: string[] | undefined) => !!pairs && NH373_MAIL_EXPECTED.some((x) => JSON.stringify([...pairs].sort()) === JSON.stringify(x));
const ROLE = /(^|\/)send_person_request_email$/;
/** True only for step B's role policy (key "<stack>/<label>" or the label) holding exactly its lines. */
export const isNh373MailPolicy = (key: string, pairs: string[] | undefined): boolean => ROLE.test(key) && sameAsOne(pairs);
/** True only when `label` is step B's role and its policy (read from infra as rec-04/iam reads it) holds exactly its lines. */
export const isNh373MailRoleExact = (label: string): boolean => ROLE.test(label) && sameAsOne(policyLines()[`infra/${LABEL}`]?.pairs);
/** True only for one of step B's lines on its own role, and only while that policy is exactly its lines. */
export const isNh373MailGrant = (line: string, key: string): boolean => ROLE.test(key) && isNh373MailRoleExact(LABEL) && (policyLines()[`infra/${LABEL}`]?.pairs ?? []).includes(line);
/** True only for step B's own policy block (aws_iam_role_policy.send_person_request_email), holding exactly its lines. */
export function isNh373MailPolicyBlock(b: { labels: string[]; raw: string }): boolean {
  if (b.labels[0] !== 'aws_iam_role_policy' || b.labels[1] !== LABEL) return false;
  const mine = resourcesOf('infra', 'aws_iam_role_policy').find((x) => x.labels[1] === LABEL);
  return !!mine && mine.raw === b.raw && isNh373MailRoleExact(LABEL);
}
/** The bus rule step B adds: exactly naleko.people and its three request types (judged in nh-373-mail.spec.ts AC-B1). */
export const NH373_MAIL_RULE = { label: LABEL, source: ['naleko.people'], detailTypes: ['request.approved', 'request.created', 'request.declined'] };
/**
 * True only for step B's own log filter or alarm (D-373B.17: on SEND_FAILED and SEND_UNKNOWN of sendPersonRequestEmail), by exact type and
 * label, in a file at the infra root (not in infra/modules). nh-294 reads every filter and alarm that says SEND_UNKNOWN as the hiring
 * manager's; these two are not, and nh-373-mail.spec.ts AC-B5 judges them.
 */
export function isNh373MailAlarmBlock(b: { labels: string[]; file: string }): boolean {
  if (!['aws_cloudwatch_log_metric_filter', 'aws_cloudwatch_metric_alarm'].includes(b.labels[0]!)) return false;
  return isNh373MailResource(`${b.labels[0]}.${b.labels[1]}`) && /(^|\/)infra\/[^/]+\.tf$/.test(b.file.replace(/\\/g, '/'));
}
