import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO, attributes, stripComments, type Block } from '../infra-harness';
import { STACKS, filesOf, resourcesOf, valueOf, policyLines, settingsOf } from '../rec-04/iam';

/**
 * NH-371 (ER-07) step B: the Terraform of the daily job and the stream role's three new lines, as the tests read it (D-371.21, D-371.24,
 * D-371.26, D-371.27). Also the exact things older locks leave out once step B's build is in: each helper matches only NH-371 step B's own
 * resources and lines, by exact type, label, function name and text, so a renamed, widened or extra thing still counts against the older check.
 */
export { REPO, STACKS, filesOf, resourcesOf, valueOf, policyLines, settingsOf };
export const read = (rel: string) => readFileSync(join(REPO, rel), 'utf8');
export const blocksOf = (type: string) => STACKS.flatMap((stack) => resourcesOf(stack, type).map((block) => ({ stack, block })));
export const DAILY_FN = 'peopleDaily';
export const DAILY_LOG = '/aws/lambda/peopleDaily';
export const SCHEDULE = 'cron(10 22 * * ? *)';

/** The peopleDaily function blocks (by function_name, in any stack). */
export const dailyFunctions = () => blocksOf('aws_lambda_function').filter(({ stack, block }) => valueOf(stack, attributes(block.body).get('function_name')) === DAILY_FN);
/** The label of peopleDaily's function and of its role (aws_iam_role.<label>.arn), when there is exactly one function. */
export function dailyLabels(): { fn?: string; role?: string } {
  const f = dailyFunctions();
  if (f.length !== 1) return {};
  return { fn: f[0]!.block.labels[1], role: /^aws_iam_role\.([\w-]+)\.arn$/.exec(attributes(f[0]!.block.body).get('role') ?? '')?.[1] };
}

const TABLE = 'aws_dynamodb_table.core_people.arn';
const KEY = 'module.kms_pii.key_arn';
/** D-371.26's lines, as policyLines prints them (sorted). */
export const DAILY_LINES = [
  `Allow dynamodb:ConditionCheckItem ${TABLE} null`, `Allow dynamodb:GetItem ${TABLE} null`, `Allow dynamodb:PutItem ${TABLE} null`,
  `Allow dynamodb:Query ${TABLE} null`, `Allow dynamodb:UpdateItem ${TABLE} null`,
  'Allow dynamodb:Query ${aws_dynamodb_table.core_people.arn}/index/due_dates null',
  'Allow dynamodb:GetItem aws_dynamodb_table.employees.arn null',
  ...['Decrypt', 'DescribeKey', 'GenerateDataKey'].map((a) => `Allow kms:${a} ${KEY} {"StringEquals":{"kms:ViaService":"dynamodb.af-south-1.amazonaws.com"}}`),
  'Allow logs:CreateLogStream arn:aws:logs:af-south-1:000000000000:log-group:/aws/lambda/peopleDaily:* null',
  'Allow logs:PutLogEvents arn:aws:logs:af-south-1:000000000000:log-group:/aws/lambda/peopleDaily:* null',
  'Allow xray:PutTelemetryRecords * null', 'Allow xray:PutTraceSegments * null',
].sort();
/** Lines printed with ${var.aws_region} or the region, and the account either way, compare as one. */
export const norm = (l: string) => l.replace(/\$\{var\.aws_region\}/g, 'af-south-1').replace(/arn:aws:logs:af-south-1:[^:\s]+:/g, 'arn:aws:logs:af-south-1:000000000000:')
  .replace(/\{"StringEquals":\{(.*)\}\}$/, (_m, inner: string) => `{"StringEquals":{${inner.split(/,(?=")/).sort().join(',')}}}`);
const sameSet = (a: string[] | undefined, b: string[]) => !!a && JSON.stringify(a.map(norm).sort()) === JSON.stringify(b.map(norm).sort());

/** The stream role's three new lines of D-371.27 (the KMS line keeps both conditions of NH-365's statement). */
const BOTH_COND = '{"StringEquals":{"kms:EncryptionContext:aws:dynamodb:tableName":"aws_dynamodb_table.core_people.name","kms:ViaService":"dynamodb.af-south-1.amazonaws.com"}}';
export const STREAM_NEW_LINES = [
  'Allow dynamodb:Query ${aws_dynamodb_table.core_people.arn}/index/by_manager null',
  `Allow dynamodb:UpdateItem ${TABLE} null`,
  `Allow kms:GenerateDataKey ${KEY} ${BOTH_COND}`,
];
/** NH-365's twelve stream lines (D-365.17), as nh-365.spec.ts AC-4 lists them, with the queue label it uses. */
export const STREAM_OLD_LINES = [
  'Allow logs:CreateLogStream arn:aws:logs:af-south-1:000000000000:log-group:/aws/lambda/peopleChangeStream:* null',
  'Allow logs:PutLogEvents arn:aws:logs:af-south-1:000000000000:log-group:/aws/lambda/peopleChangeStream:* null',
  'Allow xray:PutTraceSegments * null', 'Allow xray:PutTelemetryRecords * null',
  ...['GetRecords', 'GetShardIterator', 'DescribeStream', 'ListStreams'].map((x) => `Allow dynamodb:${x} aws_dynamodb_table.core_people.stream_arn null`),
  ...['Decrypt', 'DescribeKey'].map((x) => `Allow kms:${x} ${KEY} ${BOTH_COND}`),
  'Allow events:PutEvents aws_cloudwatch_event_bus.naleko_onboarding.arn null',
  'Allow sqs:SendMessage aws_sqs_queue.people_stream_dlq.arn null',
];

/** True only for peopleDaily's own role policy (key "<stack>/<label>" or the label) holding exactly D-371.26's lines. */
export function isNh371DailyPolicy(key: string, pairs: string[] | undefined): boolean {
  const { role } = dailyLabels();
  if (!role) return false;
  const label = key.replace(/^infra\//, '');
  const mine = Object.entries(policyLines()).filter(([, v]) => v.role === role && v.stack === 'infra');
  return mine.length === 1 && mine[0]![0] === `infra/${label}` && sameSet(pairs, DAILY_LINES);
}
/** True only for one of D-371.26's lines on peopleDaily's own policy, while that policy is exactly D-371.26's lines. */
export function isNh371DailyGrant(line: string, key: string): boolean {
  const label = key.replace(/^infra\//, '');
  const pl = policyLines()[`infra/${label}`];
  return !!pl && isNh371DailyPolicy(`infra/${label}`, pl.pairs) && DAILY_LINES.map(norm).includes(norm(line));
}
/** True only for peopleDaily's own aws_iam_role_policy block (for older checks that list blocks naming the core-people table), while it
 *  holds exactly D-371.26's lines. */
export function isNh371DailyPolicyBlock(b: { labels: string[]; raw: string }): boolean {
  if (b.labels[0] !== 'aws_iam_role_policy') return false;
  const mine = resourcesOf('infra', 'aws_iam_role_policy').find((x) => x.labels[1] === b.labels[1]);
  return !!mine && mine.raw === b.raw && isNh371DailyPolicy(`infra/${b.labels[1]}`, policyLines()[`infra/${b.labels[1]}`]?.pairs);
}
/** True only for peopleDaily's role, for checks that list roles ("<stack>/<role label>" or the label). */
export function isNh371DailyRoleKey(key: string): boolean {
  const { role } = dailyLabels();
  return !!role && (key === role || key === `infra/${role}`);
}
/** True only for NH-365's stream policy holding exactly its twelve lines plus D-371.27's three (for older checks that judge it whole). */
export function isNh371StreamPolicy(key: string, pairs: string[] | undefined): boolean {
  return /^(infra\/)?people_change_stream$/.test(key) && sameSet(pairs, [...STREAM_OLD_LINES, ...STREAM_NEW_LINES]);
}
/** True only for one of D-371.27's three lines on NH-365's stream policy, while that policy is exactly the fifteen lines. */
export function isNh371StreamGrant(line: string, key: string): boolean {
  if (!/(^|\/)people_change_stream$/.test(key)) return false;
  return isNh371StreamPolicy('infra/people_change_stream', policyLines()['infra/people_change_stream']?.pairs) && STREAM_NEW_LINES.map(norm).includes(norm(line));
}

/** Step B's own Terraform resources, by exact stack, type and label: the function, role, policy, rule, target, permission, the metric
 *  filter and the three alarms. Labels are read from the function (its own label and its role's), so a renamed thing still counts. */
export function nh371DailyResources(): string[] {
  const { fn, role } = dailyLabels();
  if (!fn || !role) return [];
  const rules = blocksOf('aws_cloudwatch_event_rule').filter(({ stack, block }) => stack === 'infra' && (attributes(block.body).get('schedule_expression') ?? '') === `"${SCHEDULE}"`.replace(/\s/g, '')).map(({ block }) => block.labels[1]!);
  const targets = blocksOf('aws_cloudwatch_event_target').filter(({ stack, block }) => stack === 'infra' && (attributes(block.body).get('arn') ?? '') === `aws_lambda_function.${fn}.arn`).map(({ block }) => block.labels[1]!);
  const perms = blocksOf('aws_lambda_permission').filter(({ stack, block }) => stack === 'infra' && new RegExp(`^aws_lambda_function\\.${fn}\\.(function_name|arn)$`).test(attributes(block.body).get('function_name') ?? '')).map(({ block }) => block.labels[1]!);
  const filters = blocksOf('aws_cloudwatch_log_metric_filter').filter(({ stack, block }) => stack === 'infra' && (attributes(block.body).get('log_group_name') ?? '') === `"${DAILY_LOG}"`).map(({ block }) => block.labels[1]!);
  const metricNames = filters.map((l) => /metric_transformation\s*\{[\s\S]*?name\s*=\s*"([^"]+)"/.exec(stripComments(blocksOf('aws_cloudwatch_log_metric_filter').find((b) => b.block.labels[1] === l)!.block.body))?.[1]).filter(Boolean);
  const alarms = blocksOf('aws_cloudwatch_metric_alarm').filter(({ stack, block }) => {
    if (stack !== 'infra') return false;
    const a = attributes(block.body);
    return new RegExp(`aws_lambda_function\\.${fn}\\.function_name`).test(a.get('dimensions') ?? '') || metricNames.includes((a.get('metric_name') ?? '').replace(/"/g, ''));
  }).map(({ block }) => block.labels[1]!);
  return [
    `infra/aws_lambda_function.${fn}`, `infra/aws_iam_role.${role}`, ...Object.entries(policyLines()).filter(([, v]) => v.role === role && v.stack === 'infra').map(([k]) => `infra/aws_iam_role_policy.${k.replace('infra/', '')}`),
    ...rules.map((l) => `infra/aws_cloudwatch_event_rule.${l}`), ...targets.map((l) => `infra/aws_cloudwatch_event_target.${l}`), ...perms.map((l) => `infra/aws_lambda_permission.${l}`),
    ...filters.map((l) => `infra/aws_cloudwatch_log_metric_filter.${l}`), ...alarms.map((l) => `infra/aws_cloudwatch_metric_alarm.${l}`),
  ];
}
export const isNh371DailyResource = (address: string): boolean => { const all = nh371DailyResources(); return all.includes(address) || all.includes(`infra/${address}`); };

export function logGroupNames(): string[] {
  const src = stripComments(read('infra/cloudwatch.tf'));
  const m = /lambda_log_groups\s*=\s*toset\(\[([\s\S]*?)\]\)/.exec(src);
  return m ? [...m[1]!.matchAll(/"([^"]+)"/g)].map((x) => x[1]!) : [];
}
export const squashed = (b: Block) => stripComments(b.body).replace(/\s+/g, '');
