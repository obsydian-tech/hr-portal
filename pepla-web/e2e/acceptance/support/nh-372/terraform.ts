import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO, attributes, stripComments, type Block } from '../infra-harness';
import { STACKS, filesOf, resourcesOf, valueOf, policyLines } from '../rec-04/iam';

/**
 * NH-372 (ER-08) step A: the Terraform of the three My details Lambdas as the tests read it (D-372.12, D-372.13). Also the exact things
 * older locks leave out once this card's build is in (child locks nh-365.11, chat-15.18, nh-252.9 and the IAM lists): each helper matches
 * only NH-372's own resources and lines, by exact type, label and text, so a renamed, widened or extra thing still counts against the
 * older check.
 */
export { REPO, STACKS, filesOf, resourcesOf, valueOf, policyLines };
export const read = (rel: string) => readFileSync(join(REPO, rel), 'utf8');
export const GET = { fn: 'getMyDetails', label: 'get_my_details', role: 'naleko-getMyDetails-role', log: '/aws/lambda/getMyDetails', route: 'GET /v1/me/details' };
export const PATCH = { fn: 'updateMyDetails', label: 'update_my_details', role: 'naleko-updateMyDetails-role', log: '/aws/lambda/updateMyDetails', route: 'PATCH /v1/me/details' };
export const REVEAL = { fn: 'revealMyField', label: 'reveal_my_field', role: 'naleko-revealMyField-role', log: '/aws/lambda/revealMyField', route: 'POST /v1/me/details/reveal' };
export const ALL = [GET, PATCH, REVEAL];

/** NH-372's own Terraform resources, by exact stack, type and label. */
export const NH372_RESOURCES = ALL.flatMap((x) => [
  `infra/aws_lambda_function.${x.label}`, `infra/aws_iam_role.${x.label}`, `infra/aws_iam_role_policy.${x.label}`,
  `infra/aws_apigatewayv2_integration.${x.label}`, `infra/aws_apigatewayv2_route.${x.label}`, `infra/aws_lambda_permission.${x.label}`,
]);
export const isNh372Resource = (address: string): boolean => NH372_RESOURCES.includes(address) || NH372_RESOURCES.includes(`infra/${address}`);

const LOG = (fn: string, a: string) => `Allow logs:${a} arn:aws:logs:af-south-1:000000000000:log-group:/aws/lambda/${fn}:* null`;
const XRAY = ['Allow xray:PutTelemetryRecords * null', 'Allow xray:PutTraceSegments * null'];
const VIA = '{"StringEquals":{"kms:ViaService":"dynamodb.af-south-1.amazonaws.com","kms:EncryptionContext:aws:dynamodb:tableName":"aws_dynamodb_table.core_people.name"}}';
const TABLE = 'aws_dynamodb_table.core_people.arn';
const INDEX = '${aws_dynamodb_table.core_people.arn}/index/by_signin';
const KEY = 'module.kms_pii.key_arn';
const base = (fn: string) => [LOG(fn, 'CreateLogStream'), LOG(fn, 'PutLogEvents'), ...XRAY, `Allow dynamodb:Query ${INDEX} null`, `Allow dynamodb:Query ${TABLE} null`];
/** D-372.12's lines for each role, exactly, as policyLines prints them. */
export const EXPECTED: Record<string, string[]> = {
  get_my_details: [...base('getMyDetails'), `Allow kms:Decrypt ${KEY} ${VIA}`, `Allow kms:DescribeKey ${KEY} ${VIA}`],
  update_my_details: [...base('updateMyDetails'), `Allow dynamodb:UpdateItem ${TABLE} null`, `Allow dynamodb:PutItem ${TABLE} null`, `Allow kms:Decrypt ${KEY} ${VIA}`, `Allow kms:DescribeKey ${KEY} ${VIA}`],
  reveal_my_field: [...base('revealMyField'), `Allow dynamodb:GetItem ${TABLE} null`, `Allow kms:Decrypt ${KEY} null`, `Allow kms:DescribeKey ${KEY} null`, 'Allow events:PutEvents aws_cloudwatch_event_bus.naleko_onboarding.arn null'],
};
const same = (a: string[] | undefined, b: string[]) => !!a && JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
/** True only for one of NH-372's own role policies (key "<stack>/<label>" or the label) holding exactly D-372.12's lines. */
export const isNh372Policy = (key: string, pairs: string[] | undefined): boolean => {
  const label = key.replace(/^infra\//, '');
  return label in EXPECTED && same(pairs, EXPECTED[label]!);
};
/** True only for one of D-372.12's lines on NH-372's own role policy, and only while that policy is exactly D-372.12's lines. */
export const isNh372Grant = (line: string, key: string): boolean => {
  const label = key.replace(/^infra\//, '');
  if (!(label in EXPECTED)) return false;
  return isNh372Policy(`infra/${label}`, policyLines()[`infra/${label}`]?.pairs) && EXPECTED[label]!.includes(line);
};
/** True only for the policy block of one of NH-372's own roles, while it holds exactly D-372.12's lines (for nh-365.11). */
export function isNh372PolicyBlock(b: { labels: string[]; raw: string }): boolean {
  if (b.labels[0] !== 'aws_iam_role_policy' || !(b.labels[1]! in EXPECTED)) return false;
  const mine = resourcesOf('infra', 'aws_iam_role_policy').find((x) => x.labels[1] === b.labels[1]);
  return !!mine && mine.raw === b.raw && isNh372Policy(`infra/${b.labels[1]}`, policyLines()[`infra/${b.labels[1]}`]?.pairs);
}
/** True for the role key ("<label>" or "infra/<label>") of one of NH-372's three Lambdas. Their exact lines are judged in nh-372.spec.ts AC-11. */
export const isNh372RoleKey = (key: string): boolean => ALL.some((x) => key === x.label || key === `infra/${x.label}`);
export function roleLabelByName(name: string): string | undefined {
  return resourcesOf('infra', 'aws_iam_role').find((b) => (attributes(b.body).get('name') ?? '') === `"${name}"`)?.labels[1];
}

export const blocksOf = (type: string) => STACKS.flatMap((stack) => resourcesOf(stack, type).map((block) => ({ stack, block })));
export const functionsNamed = (name: string) => blocksOf('aws_lambda_function').filter(({ stack, block }) => valueOf(stack, attributes(block.body).get('function_name')) === name);
export const meDetailsRoutes = () => blocksOf('aws_apigatewayv2_route').filter(({ block }) => /\/v1\/me\/details/.test(attributes(block.body).get('route_key') ?? ''));
export function settingNames(b: Block): string[] {
  const src = stripComments(b.body);
  const m = /variables\s*=\s*\{([\s\S]*?)\}/.exec(src);
  return m ? [...m[1]!.matchAll(/^\s*([A-Z_][A-Z0-9_]*)\s*=/gm)].map((x) => x[1]!).sort() : [];
}
export function logGroupNames(): string[] {
  const src = stripComments(read('infra/cloudwatch.tf'));
  const m = /lambda_log_groups\s*=\s*toset\(\[([\s\S]*?)\]\)/.exec(src);
  return m ? [...m[1]!.matchAll(/"([^"]+)"/g)].map((x) => x[1]!) : [];
}
export const squashed = (b: Block) => stripComments(b.body).replace(/\s+/g, '');
