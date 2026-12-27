import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO, attributes, stripComments, type Block } from '../infra-harness';
import { STACKS, filesOf, resourcesOf, valueOf, policyLines } from '../rec-04/iam';

/**
 * NH-380 (ER-16) step A: the Terraform of the getMyTeam Lambda as the tests read it (D-380.9, D-380.10). Also the exact things older locks
 * leave out once this card's build is in (child locks nh-365.14, chat-15.22, nh-252.15 and the IAM lists): each helper matches only
 * NH-380's own resources and lines, by exact type, label and text, so a renamed, widened or extra thing still counts against the older check.
 */
export { REPO, STACKS, filesOf, resourcesOf, valueOf, policyLines };
export const read = (rel: string) => readFileSync(join(REPO, rel), 'utf8');
export const TEAM = { fn: 'getMyTeam', label: 'get_my_team', role: 'naleko-getMyTeam-role', log: '/aws/lambda/getMyTeam', route: 'GET /v1/me/team' };

/** NH-380's own Terraform resources, by exact stack, type and label. */
export const NH380_RESOURCES = [
  `infra/aws_lambda_function.${TEAM.label}`, `infra/aws_iam_role.${TEAM.label}`, `infra/aws_iam_role_policy.${TEAM.label}`,
  `infra/aws_apigatewayv2_integration.${TEAM.label}`, `infra/aws_apigatewayv2_route.${TEAM.label}`, `infra/aws_lambda_permission.${TEAM.label}`,
];
export const isNh380Resource = (address: string): boolean => NH380_RESOURCES.includes(address) || NH380_RESOURCES.includes(`infra/${address}`);

const LOG = (a: string) => `Allow logs:${a} arn:aws:logs:af-south-1:000000000000:log-group:/aws/lambda/getMyTeam:* null`;
const XRAY = ['Allow xray:PutTelemetryRecords * null', 'Allow xray:PutTraceSegments * null'];
const VIA = '{"StringEquals":{"kms:ViaService":"dynamodb.af-south-1.amazonaws.com","kms:EncryptionContext:aws:dynamodb:tableName":"aws_dynamodb_table.core_people.name"}}';
const INDEX = (name: string) => `Allow dynamodb:Query \${aws_dynamodb_table.core_people.arn}/index/${name} null`;
const KEY = 'module.kms_pii.key_arn';
/** D-380.9's lines for the role, exactly, as policyLines prints them. The table's own ARN is not among them. */
export const EXPECTED: string[] = [LOG('CreateLogStream'), LOG('PutLogEvents'), ...XRAY, INDEX('by_signin'), INDEX('by_manager'), `Allow kms:Decrypt ${KEY} ${VIA}`, `Allow kms:DescribeKey ${KEY} ${VIA}`];
const same = (a: string[] | undefined, b: string[]) => !!a && JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
/** True only for NH-380's own role policy (key "<stack>/<label>" or the label) holding exactly D-380.9's lines. */
export const isNh380Policy = (key: string, pairs: string[] | undefined): boolean => key.replace(/^infra\//, '') === TEAM.label && same(pairs, EXPECTED);
/** True only for one of D-380.9's lines on NH-380's own role policy, and only while that policy is exactly D-380.9's lines. */
export const isNh380Grant = (line: string, key: string): boolean => {
  if (key.replace(/^infra\//, '') !== TEAM.label) return false;
  return isNh380Policy(`infra/${TEAM.label}`, policyLines()[`infra/${TEAM.label}`]?.pairs) && EXPECTED.includes(line);
};
/** True only for the policy block of NH-380's own role, while it holds exactly D-380.9's lines (for nh-365.14). */
export function isNh380PolicyBlock(b: { labels: string[]; raw: string }): boolean {
  if (b.labels[0] !== 'aws_iam_role_policy' || b.labels[1] !== TEAM.label) return false;
  const mine = resourcesOf('infra', 'aws_iam_role_policy').find((x) => x.labels[1] === TEAM.label);
  return !!mine && mine.raw === b.raw && isNh380Policy(`infra/${TEAM.label}`, policyLines()[`infra/${TEAM.label}`]?.pairs);
}
/** True for the role key ("<label>" or "infra/<label>") of NH-380's Lambda. Its exact lines are judged in nh-380.spec.ts AC-8. */
export const isNh380RoleKey = (key: string): boolean => key === TEAM.label || key === `infra/${TEAM.label}`;
export function roleLabelByName(name: string): string | undefined {
  return resourcesOf('infra', 'aws_iam_role').find((b) => (attributes(b.body).get('name') ?? '') === `"${name}"`)?.labels[1];
}

export const blocksOf = (type: string) => STACKS.flatMap((stack) => resourcesOf(stack, type).map((block) => ({ stack, block })));
export const functionsNamed = (name: string) => blocksOf('aws_lambda_function').filter(({ stack, block }) => valueOf(stack, attributes(block.body).get('function_name')) === name);
export const teamRoutes = () => blocksOf('aws_apigatewayv2_route').filter(({ block }) => /\/v1\/me\/team/.test(attributes(block.body).get('route_key') ?? ''));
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
