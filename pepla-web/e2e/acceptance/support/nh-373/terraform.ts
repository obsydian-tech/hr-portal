import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO, attributes, stripComments, type Block } from '../infra-harness';
import { STACKS, filesOf, resourcesOf, valueOf, policyLines } from '../rec-04/iam';

/**
 * NH-373 (ER-09) step A: the Terraform of the five change-request Lambdas as the tests read it (D-373.21, D-373.21a). Also the exact
 * things older locks leave out once this card's build is in (the child locks listed in onboarding-cards/nh-373/): each helper matches
 * only NH-373's own resources and lines, by exact type, label and text, so a renamed, widened or extra thing still counts against the
 * older check.
 */
export { REPO, STACKS, filesOf, resourcesOf, valueOf, policyLines };
export const read = (rel: string) => readFileSync(join(REPO, rel), 'utf8');
export type Fn = { fn: string; label: string; role: string; log: string; routes: string[]; settings: string[] };
export const PROOF: Fn = { fn: 'myRequestProofLink', label: 'my_request_proof_link', role: 'naleko-myRequestProofLink-role', log: '/aws/lambda/myRequestProofLink', routes: ['POST /v1/me/requests/proof-link'], settings: ['CORE_PEOPLE_TABLE', 'UPLOAD_BUCKET'] };
export const MINE: Fn = { fn: 'myRequests', label: 'my_requests', role: 'naleko-myRequests-role', log: '/aws/lambda/myRequests', routes: ['GET /v1/me/requests', 'POST /v1/me/requests', 'POST /v1/me/requests/{request_id}/cancel'], settings: ['CORE_PEOPLE_TABLE', 'KMS_KEY_ARN', 'UPLOAD_BUCKET'] };
export const READ: Fn = { fn: 'personRequestsRead', label: 'person_requests_read', role: 'naleko-personRequestsRead-role', log: '/aws/lambda/personRequestsRead', routes: ['GET /v1/people/requests', 'GET /v1/people/{id}/requests/{request_id}', 'POST /v1/people/{id}/requests/{request_id}/proof-link'], settings: ['CORE_PEOPLE_TABLE', 'EVENT_BUS_NAME', 'UPLOAD_BUCKET'] };
export const REVEAL: Fn = { fn: 'revealRequestValue', label: 'reveal_request_value', role: 'naleko-revealRequestValue-role', log: '/aws/lambda/revealRequestValue', routes: ['POST /v1/people/{id}/requests/{request_id}/reveal'], settings: ['CORE_PEOPLE_TABLE', 'EVENT_BUS_NAME', 'KMS_KEY_ARN'] };
export const DECIDE: Fn = { fn: 'personRequestDecide', label: 'person_request_decide', role: 'naleko-personRequestDecide-role', log: '/aws/lambda/personRequestDecide', routes: ['POST /v1/people/{id}/requests/{request_id}/decide'], settings: ['CORE_PEOPLE_TABLE'] };
export const ALL = [PROOF, MINE, READ, REVEAL, DECIDE];
export const ALL_ROUTES = ALL.flatMap((x) => x.routes);

/** NH-373's own Terraform resources, by exact stack, type and label (one integration per Lambda; routes and permissions below). */
export const NH373_RESOURCES = ALL.flatMap((x) => [
  `infra/aws_lambda_function.${x.label}`, `infra/aws_iam_role.${x.label}`, `infra/aws_iam_role_policy.${x.label}`,
  `infra/aws_apigatewayv2_integration.${x.label}`, `infra/aws_lambda_permission.${x.label}`,
]);
/** The nine route labels (route key -> label). */
export const ROUTE_LABELS: Record<string, string> = {
  'POST /v1/me/requests/proof-link': 'my_request_proof_link', 'GET /v1/me/requests': 'my_requests_list', 'POST /v1/me/requests': 'my_requests_create',
  'POST /v1/me/requests/{request_id}/cancel': 'my_requests_cancel', 'GET /v1/people/requests': 'person_requests_read_list', 'GET /v1/people/{id}/requests/{request_id}': 'person_requests_read_one',
  'POST /v1/people/{id}/requests/{request_id}/proof-link': 'person_requests_read_proof_link', 'POST /v1/people/{id}/requests/{request_id}/reveal': 'reveal_request_value',
  'POST /v1/people/{id}/requests/{request_id}/decide': 'person_request_decide',
};
const ROUTE_RESOURCES = Object.values(ROUTE_LABELS).map((l) => `infra/aws_apigatewayv2_route.${l}`);
export const isNh373Resource = (address: string): boolean => [...NH373_RESOURCES, ...ROUTE_RESOURCES].some((r) => r === address || r === `infra/${address}`);

const LOG = (fn: string, a: string) => `Allow logs:${a} arn:aws:logs:af-south-1:000000000000:log-group:/aws/lambda/${fn}:* null`;
const XRAY = ['Allow xray:PutTelemetryRecords * null', 'Allow xray:PutTraceSegments * null'];
const VIA = '{"StringEquals":{"kms:ViaService":"dynamodb.af-south-1.amazonaws.com","kms:EncryptionContext:aws:dynamodb:tableName":"aws_dynamodb_table.core_people.name"}}';
const VIA_S3 = '{"StringEquals":{"kms:ViaService":"s3.af-south-1.amazonaws.com","kms:EncryptionContext:aws:s3:arn":"aws_s3_bucket.document_uploads.arn"}}';
const TABLE = 'aws_dynamodb_table.core_people.arn';
const BY_SIGNIN = '${aws_dynamodb_table.core_people.arn}/index/by_signin';
const OPEN_REQUESTS = '${aws_dynamodb_table.core_people.arn}/index/open_requests';
const PREFIX = '${aws_s3_bucket.document_uploads.arn}/person-requests/*';
const KEY = 'module.kms_pii.key_arn';
const BUS = 'Allow events:PutEvents aws_cloudwatch_event_bus.naleko_onboarding.arn null';
const base = (fn: string) => [LOG(fn, 'CreateLogStream'), LOG(fn, 'PutLogEvents'), ...XRAY];
const viaRead = [`Allow kms:Decrypt ${KEY} ${VIA}`, `Allow kms:DescribeKey ${KEY} ${VIA}`];
const viaWrite = [...viaRead, `Allow kms:GenerateDataKey ${KEY} ${VIA}`];
/**
 * D-373.21's lines for each role, exactly, as policyLines prints them, with the two lines the tests writer added (kit decisions T-1, T-2):
 * myRequestProofLink reads by_signin, so it needs the table key through DynamoDB (Decrypt, DescribeKey), as every by_signin reader has;
 * myRequests looks at the proof file with a one-byte GetObject, so it holds the spec's named fallback line (Decrypt through S3).
 */
export const EXPECTED: Record<string, string[]> = {
  my_request_proof_link: [...base('myRequestProofLink'), `Allow dynamodb:Query ${BY_SIGNIN} null`, ...viaRead, `Allow s3:PutObject ${PREFIX} null`, `Allow kms:GenerateDataKey ${KEY} ${VIA_S3}`],
  my_requests: [
    ...base('myRequests'), `Allow dynamodb:Query ${BY_SIGNIN} null`, `Allow dynamodb:Query ${TABLE} null`, `Allow dynamodb:GetItem ${TABLE} null`, `Allow dynamodb:PutItem ${TABLE} null`, `Allow dynamodb:UpdateItem ${TABLE} null`,
    `Allow kms:Encrypt ${KEY} null`, ...viaWrite, `Allow s3:GetObject ${PREFIX} null`, `Allow kms:Decrypt ${KEY} ${VIA_S3}`,
  ],
  person_requests_read: [...base('personRequestsRead'), `Allow dynamodb:Query ${OPEN_REQUESTS} null`, `Allow dynamodb:Query ${TABLE} null`, `Allow dynamodb:GetItem ${TABLE} null`, ...viaRead, `Allow kms:Decrypt ${KEY} ${VIA_S3}`, BUS, `Allow s3:GetObject ${PREFIX} null`],
  reveal_request_value: [...base('revealRequestValue'), `Allow dynamodb:GetItem ${TABLE} null`, `Allow dynamodb:Query ${TABLE} null`, `Allow dynamodb:ConditionCheckItem ${TABLE} null`, `Allow dynamodb:PutItem ${TABLE} null`, `Allow kms:Decrypt ${KEY} null`, `Allow kms:DescribeKey ${KEY} null`, BUS],
  person_request_decide: [...base('personRequestDecide'), `Allow dynamodb:GetItem ${TABLE} null`, `Allow dynamodb:Query ${TABLE} null`, `Allow dynamodb:PutItem ${TABLE} null`, `Allow dynamodb:UpdateItem ${TABLE} null`, `Allow dynamodb:ConditionCheckItem ${TABLE} null`, ...viaWrite],
};
const same = (a: string[] | undefined, b: string[]) => !!a && JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
/**
 * Child lock nh-374.1 (NH-374 step A): the one line NH-374 adds to three of these roles, exactly (support/nh-374-older/grants.ts; judged in nh-374.spec.ts AC-A10).
 * A policy is NH-373's while it holds exactly its lines above, or those lines plus the one line here for that role.
 */
export const NH374_EXTRA: Record<string, string> = {
  my_requests: 'Allow secretsmanager:GetSecretValue aws_secretsmanager_secret.bank_hash_key.arn null',
  person_requests_read: `Allow dynamodb:Query \${aws_dynamodb_table.core_people.arn}/index/bank_account null`,
  person_request_decide: `Allow dynamodb:Query \${aws_dynamodb_table.core_people.arn}/index/bank_account null`,
};
/**
 * Child lock nh-373.4 (NH-435): the lines NH-435 adds to three of these roles (D-435.2, D-435.5; allow/nh-435.json), exactly: the proof file's tag
 * (PutObjectTagging), the write of the tag-back, and the close by copying the file onto itself (GetObject, PutObject, PutObjectTagging, and the
 * key through S3). A policy is NH-373's while it holds its lines above, plus NH-374's one line and/or all of the lines here for that role.
 */
export const NH435_EXTRA: Record<string, string[]> = {
  my_request_proof_link: [`Allow s3:PutObjectTagging ${PREFIX} null`],
  my_requests: [`Allow s3:PutObject ${PREFIX} null`, `Allow s3:PutObjectTagging ${PREFIX} null`, `Allow kms:GenerateDataKey ${KEY} ${VIA_S3}`],
  person_request_decide: [
    `Allow s3:GetObject ${PREFIX} null`, `Allow s3:PutObject ${PREFIX} null`, `Allow s3:PutObjectTagging ${PREFIX} null`,
    `Allow kms:Decrypt ${KEY} ${VIA_S3}`, `Allow kms:GenerateDataKey ${KEY} ${VIA_S3}`,
  ],
};
const withExtra = (label: string): string[] => [...EXPECTED[label]!, ...(NH374_EXTRA[label] ? [NH374_EXTRA[label]!] : [])];
/** Every set of lines a role may hold: its own, with NH-374's line, with NH-435's lines, or with both (child lock nh-373.4). */
const allowed = (label: string): string[][] => {
  const n435 = NH435_EXTRA[label] ?? [];
  return [EXPECTED[label]!, withExtra(label), [...EXPECTED[label]!, ...n435], [...withExtra(label), ...n435]];
};
/** True only for one of NH-373's own role policies (key "<stack>/<label>" or the label) holding exactly its lines above (child lock nh-374.1: or those plus NH-374's one line). */
export const isNh373Policy = (key: string, pairs: string[] | undefined): boolean => {
  const label = key.replace(/^infra\//, '');
  return label in EXPECTED && allowed(label).some((x) => same(pairs, x)); // child lock nh-373.4: or with NH-435's lines
};
/** True only for one of the lines above on NH-373's own role policy, and only while that policy is exactly its lines. */
export const isNh373Grant = (line: string, key: string): boolean => {
  const label = key.replace(/^infra\//, '');
  if (!(label in EXPECTED)) return false;
  return isNh373Policy(`infra/${label}`, policyLines()[`infra/${label}`]?.pairs) && [...withExtra(label), ...(NH435_EXTRA[label] ?? [])].includes(line);
};
/** True only for the policy block of one of NH-373's own roles, while it holds exactly its lines. */
export function isNh373PolicyBlock(b: { labels: string[]; raw: string }): boolean {
  if (b.labels[0] !== 'aws_iam_role_policy' || !(b.labels[1]! in EXPECTED)) return false;
  const mine = resourcesOf('infra', 'aws_iam_role_policy').find((x) => x.labels[1] === b.labels[1]);
  return !!mine && mine.raw === b.raw && isNh373Policy(`infra/${b.labels[1]}`, policyLines()[`infra/${b.labels[1]}`]?.pairs);
}
/** True for the role key ("<label>" or "infra/<label>") of one of NH-373's five Lambdas. Their exact lines are judged in nh-373.spec.ts AC-13. */
export const isNh373RoleKey = (key: string): boolean => ALL.some((x) => key === x.label || key === `infra/${x.label}`);
export function roleLabelByName(name: string): string | undefined {
  return resourcesOf('infra', 'aws_iam_role').find((b) => (attributes(b.body).get('name') ?? '') === `"${name}"`)?.labels[1];
}

export const blocksOf = (type: string) => STACKS.flatMap((stack) => resourcesOf(stack, type).map((block) => ({ stack, block })));
export const functionsNamed = (name: string) => blocksOf('aws_lambda_function').filter(({ stack, block }) => valueOf(stack, attributes(block.body).get('function_name')) === name);
export const requestRoutes = () => blocksOf('aws_apigatewayv2_route').filter(({ block }) => /\/v1\/me\/requests|\/v1\/people\/requests|\/v1\/people\/\{id\}\/requests/.test(attributes(block.body).get('route_key') ?? ''));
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

/**
 * Child locks nh-369.8, nh-370.7 and nh-371.6 (NH-373 step A): the HR routes this card adds under /v1/people, as the older route checks read
 * route_key (quoted, spaces gone). Each is judged in nh-373.spec.ts AC-13 (its integration, its Lambda and its JWT authorizer).
 */
export const NH373_PEOPLE_ROUTE_KEYS = [
  '"GET/v1/people/requests"',
  '"GET/v1/people/{id}/requests/{request_id}"',
  '"POST/v1/people/{id}/requests/{request_id}/proof-link"',
  '"POST/v1/people/{id}/requests/{request_id}/reveal"',
  '"POST/v1/people/{id}/requests/{request_id}/decide"',
];
export const isNh373PeopleRouteKey = (routeKey: string | undefined): boolean => NH373_PEOPLE_ROUTE_KEYS.includes((routeKey ?? '').replace(/\s+/g, ''));
