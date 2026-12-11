import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { attributes, blocks, stripComments, type Block } from '../infra-harness';
import { STACKS, filesOf, resourcesOf, valueOf, type Stack } from '../rec-04/iam';
import { REPO } from '../infra-harness';
import { policyOf } from '../onb-15/tf-policy';

/**
 * NH-365 (ER-01): the core-people store, read from both Terraform stacks as text (there is no Terraform here; the PR's required
 * Terraform check runs the real plan). Also the filters the older locked checks use to leave out exactly what NH-365 adds
 * (child locks ops-05.11, chat-02.4, rec-08.3 and the IAM children, see cards/nh-365.md).
 */
export { REPO, STACKS, filesOf, resourcesOf, valueOf };
export type { Block, Stack };
export const TABLE_LABEL = 'core_people';
export const TABLE_NAME_TF = '"naleko-people-${var.environment}-core-people"';
export const FUNCTION_NAME = 'peopleChangeStream';
export const ROLE_NAME = 'naleko-peopleChangeStream-role';
export const QUEUE_NAME = 'naleko-people-stream-dlq';
export const NEW_FILE = 'infra/core-people.tf';
export const read = (rel: string) => readFileSync(join(REPO, rel), 'utf8');

/** Nested blocks `name { ... }` directly inside a block body (depth 0 of that body), as their inner text. */
export function subBlocks(body: string, name: string): string[] {
  const src = stripComments(body);
  const out: string[] = [];
  let depth = 0;
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!;
    if (c === '"') { i++; while (i < src.length && src[i] !== '"') i += src[i] === '\\' ? 2 : 1; continue; }
    if (c === '{' || c === '[' || c === '(') { depth++; continue; }
    if (c === '}' || c === ']' || c === ')') { depth--; continue; }
    if (depth !== 0) continue;
    const m = new RegExp(`^${name}\\s*\\{`).exec(src.slice(i));
    if (!m || /[\w.]/.test(src[i - 1] ?? ' ')) continue;
    const open = i + m[0].length - 1;
    let d = 0;
    let j = open;
    for (; j < src.length; j++) {
      const x = src[j]!;
      if (x === '"') { j++; while (j < src.length && src[j] !== '"') j += src[j] === '\\' ? 2 : 1; continue; }
      if (x === '{') d++;
      if (x === '}') { d--; if (d === 0) break; }
    }
    out.push(src.slice(open + 1, j));
    i = j;
  }
  return out;
}

/** NH-365's one table, for the older table counts (ops-05 AC-7, chat-02 AC-31, rec-08 AC-8): the label core_people AND that name. Any other table still counts. */
export const isNh365Table = (b: { labels: string[]; body: string }): boolean =>
  b.labels[1] === TABLE_LABEL && (attributes(b.body).get('name') ?? '').trim() === TABLE_NAME_TF;

/** Every aws_dynamodb_table named naleko-people-${var.environment}-core-people, in either stack. */
export function coreTables(): { stack: Stack; block: Block }[] {
  return STACKS.flatMap((stack) => resourcesOf(stack, 'aws_dynamodb_table').filter((b) => (attributes(b.body).get('name') ?? '') === TABLE_NAME_TF).map((block) => ({ stack, block })));
}

export type Gsi = { name: string; hash: string; range: string | undefined; projection: string; include: string[] };
/** The table's global secondary indexes, read from its body. */
export function gsisOf(body: string): Gsi[] {
  return subBlocks(body, 'global_secondary_index').map((g) => {
    const a = attributes(g);
    const unq = (v: string | undefined) => (v === undefined ? undefined : v.replace(/^"|"$/g, ''));
    const list = a.get('non_key_attributes');
    return {
      name: unq(a.get('name'))!,
      hash: unq(a.get('hash_key'))!,
      range: unq(a.get('range_key')),
      projection: unq(a.get('projection_type'))!,
      include: list ? [...list.matchAll(/"([^"]*)"/g)].map((m) => m[1]!) : [],
    };
  });
}
/** The table's attribute declarations as "name:type". */
export const attributeDecls = (body: string) => subBlocks(body, 'attribute').map((x) => { const a = attributes(x); return `${(a.get('name') ?? '').replace(/"/g, '')}:${(a.get('type') ?? '').replace(/"/g, '')}`; });

/** Resources in both stacks of a type whose text names `needle` (comments out, whitespace squashed). */
export const naming = (type: string, needle: RegExp) => STACKS.flatMap((stack) => resourcesOf(stack, type).filter((b) => needle.test(stripComments(b.raw).replace(/\s+/g, ''))).map((block) => ({ stack, block })));

export function lambdaFn(): { stack: Stack; block: Block }[] {
  return STACKS.flatMap((stack) => resourcesOf(stack, 'aws_lambda_function').filter((b) => valueOf(stack, attributes(b.body).get('function_name')) === FUNCTION_NAME).map((block) => ({ stack, block })));
}

/** The role's policy document, statement by statement, as the IAM readers see it. */
export function rolePolicies(roleLabel: string) {
  return STACKS.flatMap((stack) => resourcesOf(stack, 'aws_iam_role_policy').filter((b) => (attributes(b.body).get('role') ?? '').replace(/\.(name|id)$/, '') === `aws_iam_role.${roleLabel}`).map((block) => ({ stack, block })));
}
export function statementsOf(block: Block): Record<string, unknown>[] {
  const doc = policyOf({ type: 'aws_iam_role_policy', name: block.labels[1]!, raw: block.raw, body: block.body, attrs: attributes(block.body) }) as { Statement: unknown };
  return (Array.isArray(doc.Statement) ? doc.Statement : [doc.Statement]) as Record<string, unknown>[];
}

// ---------------------------------------------------------------- older IAM checks (child lock IAM children of nh-365)

/** The role label NH-365 adds: found by its role name, so a role renamed or relabelled is no longer left out. */
export function nh365RoleLabel(): string | undefined {
  const r = resourcesOf('infra', 'aws_iam_role').find((b) => (attributes(b.body).get('name') ?? '') === `"${ROLE_NAME}"`);
  return r?.labels[1];
}
const LOG = String.raw`arn:aws:logs:(af-south-1|\$\{var\.aws_region\}):[^:\s]+:log-group:\/aws\/lambda\/peopleChangeStream:\*`;
const STREAM = String.raw`aws_dynamodb_table\.core_people\.stream_arn`;
const KEY = String.raw`module\.kms_pii\.key_arn`;
const BUS = String.raw`aws_cloudwatch_event_bus\.naleko_onboarding\.arn`;
const DLQ = String.raw`aws_sqs_queue\.people_stream_dlq\.arn`;
const VIA = String.raw`"kms:ViaService":"dynamodb\.(af-south-1|\$\{var\.aws_region\})\.amazonaws\.com"`;
const TNAME = String.raw`"kms:EncryptionContext:aws:dynamodb:tableName":"aws_dynamodb_table\.core_people\.name"`;
/** The decrypt condition: StringEquals with exactly both keys, in either order. */
const KMS_COND = String.raw`\{"StringEquals":\{(${VIA},${TNAME}|${TNAME},${VIA})\}\}`;
/** D-365.17's lines exactly, as "Effect action resource condition" (policyLines in support/rec-04). */
export const NH365_LINES = [
  new RegExp(String.raw`^Allow logs:CreateLogStream ${LOG} null$`),
  new RegExp(String.raw`^Allow logs:PutLogEvents ${LOG} null$`),
  /^Allow xray:PutTraceSegments \* null$/,
  /^Allow xray:PutTelemetryRecords \* null$/,
  ...['GetRecords', 'GetShardIterator', 'DescribeStream', 'ListStreams'].map((a) => new RegExp(String.raw`^Allow dynamodb:${a} ${STREAM} null$`)),
  new RegExp(String.raw`^Allow kms:Decrypt ${KEY} ${KMS_COND}$`),
  new RegExp(String.raw`^Allow kms:DescribeKey ${KEY} ${KMS_COND}$`),
  new RegExp(String.raw`^Allow events:PutEvents ${BUS} null$`),
  new RegExp(String.raw`^Allow sqs:SendMessage ${DLQ} null$`),
];
/** True only for one of D-365.17's lines on NH-365's own role policy (key "<stack>/<policy label>" or the label alone). */
export const isNh365Grant = (line: string, key: string): boolean =>
  /(^|\/)people_change_stream$/.test(key) && NH365_LINES.some((re) => re.test(line));
/** True only for NH-365's role, for checks that list roles ("<stack>/<role label>" or the label). */
export const isNh365RoleKey = (key: string): boolean => {
  const l = nh365RoleLabel();
  return !!l && (key === l || key === `infra/${l}`);
};
/** True only for NH-365's own role policy holding exactly D-365.17's twelve lines, each once (key "<stack>/<label>" or the label). */
export const isNh365Policy = (key: string, pairs: string[] | undefined): boolean =>
  /^(infra\/)?people_change_stream$/.test(key) && !!pairs && pairs.length === NH365_LINES.length && NH365_LINES.every((re) => pairs.filter((l) => re.test(l)).length === 1);
/** NH-365's own Terraform resources, by exact stack, type and label (cards/nh-365.md T-365.13), for older checks that list
 *  new resources ("<stack>/<type>.<label>"). Nothing else is left out: a renamed or extra resource still counts. */
export const NH365_RESOURCES = [
  'infra/aws_dynamodb_table.core_people',
  'infra/aws_lambda_function.people_change_stream',
  'infra/aws_lambda_event_source_mapping.people_change_stream',
  'infra/aws_sqs_queue.people_stream_dlq',
  'infra/aws_iam_role.people_change_stream',
  'infra/aws_iam_role_policy.people_change_stream',
  'infra/aws_cloudwatch_metric_alarm.people_stream_behind',
  'infra/aws_cloudwatch_metric_alarm.people_stream_dlq_not_empty',
];
export const isNh365Resource = (address: string): boolean => NH365_RESOURCES.includes(address) || NH365_RESOURCES.includes(`infra/${address}`);
