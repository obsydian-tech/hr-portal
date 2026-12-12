import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO, attributes, stripComments, type Block } from '../infra-harness';
import { STACKS, filesOf, resourcesOf, valueOf, policyLines, type Stack } from '../rec-04/iam';

/**
 * NH-369 (ER-05): the Terraform of the People list as the tests read it (D-369.12, D-369.13; cards/nh-369.md T-369.1 to T-369.3).
 * Also the exact things older locks leave out once this card's build is in (child locks chat-15.13, nh-252.4 and the IAM lists of
 * nh-369.1): each helper matches only NH-369's own resources and lines, by exact type, label and text, so a renamed, widened or extra
 * thing still counts against the older check.
 */
export { REPO, STACKS, filesOf, resourcesOf, valueOf, policyLines };
export type { Block, Stack };
export const FUNCTION_NAME = 'peopleList';
export const ROLE_NAME = 'naleko-peopleList-role';
export const LOG_GROUP = '/aws/lambda/peopleList';
export const read = (rel: string) => readFileSync(join(REPO, rel), 'utf8');

/** NH-369's own Terraform resources, by exact stack, type and label (T-369.1). The log group is the existing for_each `lambda`. */
export const NH369_RESOURCES = [
  'infra/aws_lambda_function.people_list',
  'infra/aws_iam_role.people_list',
  'infra/aws_iam_role_policy.people_list',
  'infra/aws_apigatewayv2_integration.people_list',
  'infra/aws_apigatewayv2_route.people_list',
  'infra/aws_apigatewayv2_route.people_export',
  'infra/aws_lambda_permission.people_list',
];
export const isNh369Resource = (address: string): boolean => NH369_RESOURCES.includes(address) || NH369_RESOURCES.includes(`infra/${address}`);

const LOG = String.raw`arn:aws:logs:(af-south-1|\$\{var\.aws_region\}):[^:\s]+:log-group:\/aws\/lambda\/peopleList:\*`;
const INDEX = String.raw`\$\{aws_dynamodb_table\.core_people\.arn\}\/index\/by_company`;
const KEY = String.raw`module\.kms_pii\.key_arn`;
const VIA = String.raw`"kms:ViaService":"dynamodb\.(af-south-1|\$\{var\.aws_region\})\.amazonaws\.com"`;
const TNAME = String.raw`"kms:EncryptionContext:aws:dynamodb:tableName":"aws_dynamodb_table\.core_people\.name"`;
const KMS_COND = String.raw`\{"StringEquals":\{(${VIA},${TNAME}|${TNAME},${VIA})\}\}`;
/** D-369.12's seven lines exactly, as "Effect action resource condition" (policyLines in support/rec-04). */
export const NH369_LINES = [
  new RegExp(String.raw`^Allow logs:CreateLogStream ${LOG} null$`),
  new RegExp(String.raw`^Allow logs:PutLogEvents ${LOG} null$`),
  /^Allow xray:PutTraceSegments \* null$/,
  /^Allow xray:PutTelemetryRecords \* null$/,
  new RegExp(String.raw`^Allow dynamodb:Query ${INDEX} null$`),
  new RegExp(String.raw`^Allow kms:Decrypt ${KEY} ${KMS_COND}$`),
  new RegExp(String.raw`^Allow kms:DescribeKey ${KEY} ${KMS_COND}$`),
];
/** True only for NH-369's own role policy (key "<stack>/<label>" or the label) holding exactly the seven lines, each once. */
export const isNh369Policy = (key: string, pairs: string[] | undefined): boolean =>
  /^(infra\/)?people_list$/.test(key) && !!pairs && pairs.length === NH369_LINES.length && NH369_LINES.every((re) => pairs.filter((l) => re.test(l)).length === 1);
/** True only for one of the seven lines on NH-369's own role policy, and only while that policy is exactly the seven. */
export const isNh369Grant = (line: string, key: string): boolean => {
  if (!/(^|\/)people_list$/.test(key)) return false;
  const k = key.includes('/') ? key : `infra/${key}`;
  return isNh369Policy(k, policyLines()[k]?.pairs) && NH369_LINES.some((re) => re.test(line));
};
/** NH-369's role label, found by its role name, so a role renamed or relabelled is no longer left out. */
export function nh369RoleLabel(): string | undefined {
  const r = resourcesOf('infra', 'aws_iam_role').find((b) => (attributes(b.body).get('name') ?? '') === `"${ROLE_NAME}"`);
  return r?.labels[1];
}
export const isNh369RoleKey = (key: string): boolean => {
  const l = nh369RoleLabel();
  return l === 'people_list' && (key === l || key === `infra/${l}`);
};

// ---------------------------------------------------------------- reading blocks for AC-9

export const blocksOf = (type: string) => STACKS.flatMap((stack) => resourcesOf(stack, type).map((block) => ({ stack, block })));
export const squashed = (b: Block) => stripComments(b.body).replace(/\s+/g, '');
/** The functions named peopleList (by function_name), in both stacks. */
export const peopleFunctions = () => blocksOf('aws_lambda_function').filter(({ stack, block }) => valueOf(stack, attributes(block.body).get('function_name')) === FUNCTION_NAME);
/** Every route whose route_key names /v1/people. */
export const peopleRoutes = () => blocksOf('aws_apigatewayv2_route').filter(({ block }) => /\/v1\/people/.test(attributes(block.body).get('route_key') ?? ''));
/** The `variables = { ... }` names of a function. */
export function settingNames(b: Block): string[] {
  const src = stripComments(b.body);
  const m = /variables\s*=\s*\{([\s\S]*?)\}/.exec(src);
  return m ? [...m[1]!.matchAll(/^\s*([A-Z_][A-Z0-9_]*)\s*=/gm)].map((x) => x[1]!).sort() : [];
}
/** The lambda_log_groups set of infra/cloudwatch.tf, as names. */
export function logGroupNames(): string[] {
  const src = stripComments(read('infra/cloudwatch.tf'));
  const m = /lambda_log_groups\s*=\s*toset\(\[([\s\S]*?)\]\)/.exec(src);
  return m ? [...m[1]!.matchAll(/"([^"]+)"/g)].map((x) => x[1]!) : [];
}

/** For nh-365 AC-4 (child lock nh-365.6): true only for infra/'s aws_iam_role_policy.people_list block, while it holds exactly D-369.12's seven lines. */
export function isNh369PolicyBlock(b: { labels: string[]; raw: string }): boolean {
  if (b.labels[0] !== 'aws_iam_role_policy' || b.labels[1] !== 'people_list') return false;
  const mine = resourcesOf('infra', 'aws_iam_role_policy').find((x) => x.labels[1] === 'people_list');
  return !!mine && mine.raw === b.raw && isNh369Policy('infra/people_list', policyLines()['infra/people_list']?.pairs);
}
