import { policyLines } from '../rec-04/iam';

/**
 * Child lock nh-321.1 (NH-321 step A, 20 Dec 2026): what step A adds that older locked tests pinned. Step A adds one Lambda, candidateCv,
 * in infra/candidate-cv.tf: its log group, role and one policy (label candidate_cv), the function, one integration, five JWT routes on the
 * TalentFlow API, one invoke permission, and a metric filter and alarm on CV_OLD_NOT_REMOVED; and candidateCv on lambda_names in
 * infra/alarms.tf and infra/dashboards.tf. infra/kms.tf is NOT touched. nh-321.spec.ts AC-A11, AC-A12 and the AC-A15 text guard judge every
 * line and resource itself, and allow/nh-321.json declares the IAM lines; the older checks leave out exactly these things, by exact stack,
 * type and label, and nothing else, so a renamed, widened or extra thing still counts.
 */
export const NH321_FN = 'candidateCv';
/** Step A's own Terraform resources, by exact stack, type and label (cards/nh-321.md T-321.13: the builder uses these labels). */
export const NH321_RESOURCES = [
  'infra/aws_cloudwatch_log_group.candidate_cv',
  'infra/aws_iam_role.candidate_cv',
  'infra/aws_iam_role_policy.candidate_cv',
  'infra/aws_lambda_function.candidate_cv',
  'infra/aws_apigatewayv2_integration.candidate_cv',
  'infra/aws_apigatewayv2_route.candidate_cv_upload_link',
  'infra/aws_apigatewayv2_route.candidate_cv_save',
  'infra/aws_apigatewayv2_route.candidate_cv_read',
  'infra/aws_apigatewayv2_route.candidate_cv_open',
  'infra/aws_apigatewayv2_route.candidate_cv_remove',
  'infra/aws_lambda_permission.candidate_cv',
  'infra/aws_cloudwatch_log_metric_filter.candidate_cv_old_not_removed',
  'infra/aws_cloudwatch_metric_alarm.candidate_cv_old_not_removed',
];
/** `address` is "infra/<type>.<label>" or "<type>.<label>". */
export const isNh321Resource = (address: string): boolean => NH321_RESOURCES.includes(address.replace(/^(infra\/)?/, 'infra/'));
/** The five route keys step A adds. */
export const NH321_ROUTE_KEYS = ['POST /v1/candidates/{id}/cv/upload-link', 'PUT /v1/candidates/{id}/cv', 'GET /v1/candidates/{id}/cv', 'POST /v1/candidates/{id}/cv/open', 'DELETE /v1/candidates/{id}/cv'];
/** True for one of the five route keys, written with or without the space and quotes. */
export const isNh321RouteKey = (key: string): boolean => NH321_ROUTE_KEYS.some((k) => key.replace(/["\s]/g, '') === k.replace(/\s/g, ''));

/**
 * The candidateCv policy's 23 action and resource pairs (AC-A12 lines 1 to 10), as support/rec-04/iam.ts policyLines() prints them,
 * with the region and account written as REGION and ACCOUNT (the readers resolve them differently) and conditions with sorted keys.
 */
const NH321_PAIRS = [
  ...['s3:PutObject', 's3:GetObject', 's3:GetObjectVersion', 's3:DeleteObject', 's3:DeleteObjectVersion'].map((a) => `Allow ${a} \${aws_s3_bucket.document_uploads.arn}/recruitment/*/candidates/*/cv/* null`),
  'Allow s3:ListBucketVersions aws_s3_bucket.document_uploads.arn {"StringLike":{"s3:prefix":"recruitment/*/candidates/*/cv/"}}',
  ...['kms:GenerateDataKey', 'kms:Decrypt'].map((a) => `Allow ${a} module.kms_pii.key_arn {"StringEquals":{"kms:EncryptionContext:aws:s3:arn":"aws_s3_bucket.document_uploads.arn","kms:ViaService":"s3.REGION.amazonaws.com"}}`),
  ...['kms:Decrypt', 'kms:DescribeKey'].map((a) => `Allow ${a} module.kms_pii.key_arn {"StringEquals":{"kms:EncryptionContext:aws:dynamodb:tableName":"aws_dynamodb_table.tenants.name","kms:ViaService":"dynamodb.REGION.amazonaws.com"}}`),
  'Allow dynamodb:GetItem aws_dynamodb_table.tenants.arn null',
  ...['dynamodb:GetItem', 'dynamodb:PutItem', 'dynamodb:DeleteItem', 'dynamodb:ConditionCheckItem'].map((a) => `Allow ${a} arn:aws:dynamodb:REGION:ACCOUNT:table/talent-flow-state null`),
  'Allow dynamodb:GetItem arn:aws:dynamodb:REGION:ACCOUNT:table/talent-flow-roles null',
  ...['kms:Decrypt', 'kms:DescribeKey', 'kms:GenerateDataKey'].map((a) => `Allow ${a} data.aws_kms_key.talent_flow.arn null`),
  ...['logs:CreateLogStream', 'logs:PutLogEvents'].map((a) => `Allow ${a} arn:aws:logs:REGION:ACCOUNT:log-group:/aws/lambda/candidateCv:* null`),
  ...['xray:PutTraceSegments', 'xray:PutTelemetryRecords'].map((a) => `Allow ${a} * null`),
].sort();
const sortKeys = (v: unknown): unknown => Array.isArray(v) ? v.map(sortKeys) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)).map(([k, x]) => [k, sortKeys(x)])) : v;
/** One printed pair in the form above: region and account as words, the condition's keys sorted, "Allow " in front. */
export const nh321Normal = (pair: string): string => {
  const p = pair.trim().replace(/\$\{var\.aws_region\}|af-south-1/g, 'REGION').replace(/\$\{var\.aws_account_id\}|\b\d{12}\b/g, 'ACCOUNT');
  const m = /^(?:Allow\s+)?(\S+) (\S+)(?: (null|\{.*\}))?$/.exec(p);
  if (!m) return p;
  let cond = m[3] ?? 'null';
  if (cond !== 'null') { try { cond = JSON.stringify(sortKeys(JSON.parse(cond))); } catch { /* left as it is: will not match */ } }
  return `Allow ${m[1]} ${m[2]} ${cond}`;
};
/** True for step A's role label (candidate_cv), with or without the stack. */
export const isNh321Label = (label: string): boolean => /(^|\/)candidate_cv$/.test(label);
/** True only for step A's own role policy holding exactly its 23 pairs: no other pair, no pair twice, none missing. */
export const isNh321Policy = (key: string, pairs: string[] | undefined): boolean => {
  if (!isNh321Label(key) || !pairs || !pairs.length || new Set(pairs).size !== pairs.length) return false;
  return JSON.stringify(pairs.map(nh321Normal).sort()) === JSON.stringify(NH321_PAIRS);
};
/** The same, for readers that hold the function (or role), action and resource apart (no condition: judged by nh-321.spec.ts AC-A12). */
export const isNh321Row = (fnOrRole: string, action: string, resource: string): boolean =>
  (isNh321Label(fnOrRole) || fnOrRole === NH321_FN) && NH321_PAIRS.some((p) => p.split(' ')[1] === action && p.split(' ')[2] === nh321Normal(`${action} ${resource}`).split(' ')[2]);
/** True only when `label` is step A's role and its policy (read from infra as rec-04/iam reads it) holds exactly its pairs. */
export const isNh321RoleExact = (label: string): boolean => isNh321Label(label) && isNh321Policy(`infra/${label.replace(/^.*\//, '')}`, policyLines()[`infra/${label.replace(/^.*\//, '')}`]?.pairs);
