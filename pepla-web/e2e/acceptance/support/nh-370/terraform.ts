import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO, attributes, stripComments, type Block } from '../infra-harness';
import { STACKS, filesOf, resourcesOf, valueOf, policyLines } from '../rec-04/iam';

/**
 * NH-370 (ER-06) step A: the Terraform of the two record Lambdas as the tests read it (D-370.12, D-370.13). Also the exact things older
 * locks leave out once this card's build is in (child locks chat-15.14, nh-252.5, nh-365.7 and the IAM lists of nh-370.1): each helper matches only
 * NH-370's own resources and lines, by exact type, label and text, so a renamed, widened or extra thing still counts against the older check.
 */
export { REPO, STACKS, filesOf, resourcesOf, valueOf, policyLines };
export const read = (rel: string) => readFileSync(join(REPO, rel), 'utf8');
export const GET = { fn: 'personGet', label: 'person_get', role: 'naleko-personGet-role', log: '/aws/lambda/personGet', route: 'GET /v1/people/{id}' };
export const REVEAL = { fn: 'revealPersonField', label: 'reveal_person_field', role: 'naleko-revealPersonField-role', log: '/aws/lambda/revealPersonField', route: 'POST /v1/people/{id}/reveal' };
export const BOTH = [GET, REVEAL];

/** NH-370's own Terraform resources, by exact stack, type and label. */
export const NH370_RESOURCES = BOTH.flatMap((x) => [
  `infra/aws_lambda_function.${x.label}`, `infra/aws_iam_role.${x.label}`, `infra/aws_iam_role_policy.${x.label}`,
  `infra/aws_apigatewayv2_integration.${x.label}`, `infra/aws_apigatewayv2_route.${x.label}`, `infra/aws_lambda_permission.${x.label}`,
]);
export const isNh370Resource = (address: string): boolean => NH370_RESOURCES.includes(address) || NH370_RESOURCES.includes(`infra/${address}`);

const LOG = (fn: string) => `Allow logs:%A arn:aws:logs:af-south-1:000000000000:log-group:/aws/lambda/${fn}:* null`;
const COND = '{"StringEquals":{"kms:ViaService":"dynamodb.af-south-1.amazonaws.com","kms:EncryptionContext:aws:dynamodb:tableName":"aws_dynamodb_table.core_people.name"}}';
const TABLE = 'aws_dynamodb_table.core_people.arn';
const KEY = 'module.kms_pii.key_arn';
/** D-370.12's lines for each role, exactly, as policyLines prints them (sorted). */
export const EXPECTED: Record<string, string[]> = {
  person_get: [
    `Allow dynamodb:Query ${TABLE} null`,
    `Allow kms:Decrypt ${KEY} ${COND}`, `Allow kms:DescribeKey ${KEY} ${COND}`,
    LOG('personGet').replace('%A', 'CreateLogStream'), LOG('personGet').replace('%A', 'PutLogEvents'),
    'Allow xray:PutTelemetryRecords * null', 'Allow xray:PutTraceSegments * null',
  ],
  reveal_person_field: [
    `Allow dynamodb:ConditionCheckItem ${TABLE} null`, `Allow dynamodb:GetItem ${TABLE} null`, `Allow dynamodb:PutItem ${TABLE} null`, `Allow dynamodb:Query ${TABLE} null`,
    'Allow events:PutEvents aws_cloudwatch_event_bus.naleko_onboarding.arn null',
    `Allow kms:Decrypt ${KEY} null`, `Allow kms:DescribeKey ${KEY} null`,
    LOG('revealPersonField').replace('%A', 'CreateLogStream'), LOG('revealPersonField').replace('%A', 'PutLogEvents'),
    'Allow xray:PutTelemetryRecords * null', 'Allow xray:PutTraceSegments * null',
  ],
};
const same = (a: string[] | undefined, b: string[]) => !!a && JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
/** True only for one of NH-370's own role policies (key "<stack>/<label>" or the label) holding exactly D-370.12's lines. */
export const isNh370Policy = (key: string, pairs: string[] | undefined): boolean => {
  const label = key.replace(/^infra\//, '');
  return label in EXPECTED && same(pairs, EXPECTED[label]!);
};
/** True only for one of D-370.12's lines on NH-370's own role policy, and only while that policy is exactly D-370.12's lines. */
export const isNh370Grant = (line: string, key: string): boolean => {
  const label = key.replace(/^infra\//, '');
  if (!(label in EXPECTED)) return false;
  return isNh370Policy(`infra/${label}`, policyLines()[`infra/${label}`]?.pairs) && EXPECTED[label]!.includes(line);
};
/** True only for the policy block of one of NH-370's own roles, while it holds exactly D-370.12's lines (for nh-365.7). */
export function isNh370PolicyBlock(b: { labels: string[]; raw: string }): boolean {
  if (b.labels[0] !== 'aws_iam_role_policy' || !(b.labels[1]! in EXPECTED)) return false;
  const mine = resourcesOf('infra', 'aws_iam_role_policy').find((x) => x.labels[1] === b.labels[1]);
  return !!mine && mine.raw === b.raw && isNh370Policy(`infra/${b.labels[1]}`, policyLines()[`infra/${b.labels[1]}`]?.pairs);
}
export function roleLabelByName(name: string): string | undefined {
  return resourcesOf('infra', 'aws_iam_role').find((b) => (attributes(b.body).get('name') ?? '') === `"${name}"`)?.labels[1];
}

export const blocksOf = (type: string) => STACKS.flatMap((stack) => resourcesOf(stack, type).map((block) => ({ stack, block })));
export const functionsNamed = (name: string) => blocksOf('aws_lambda_function').filter(({ stack, block }) => valueOf(stack, attributes(block.body).get('function_name')) === name);
export const peopleIdRoutes = () => blocksOf('aws_apigatewayv2_route').filter(({ block }) => /\/v1\/people\/\{id\}/.test(attributes(block.body).get('route_key') ?? ''));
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
/** True for the role key ("<label>" or "infra/<label>") of one of NH-370's two Lambdas (child lock nh-370.1; the roles' exact lines are judged in nh-370.spec.ts AC-9). */
export const isNh370RoleKey = (key: string): boolean => BOTH.some((x) => key === x.label || key === `infra/${x.label}`);
