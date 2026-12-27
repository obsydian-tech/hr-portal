import { policyLines, resourcesOf } from '../rec-04/iam';

/**
 * Child locks of NH-379 (ER-15, step A, 23 Dec 2026): what step A adds that older locked tests pinned. Step A adds one Lambda,
 * readRequestProof (label read_request_proof), with its own role and policy, started by its own EventBridge rule on the onboarding bus
 * (target, invoke permission), one Lambda retry then an on-failure queue with an alarm, and its log group on the list in
 * infra/cloudwatch.tf. infra/kms.tf is NOT touched: the role holds its own key reads (through DynamoDB, through S3 for the bucket, and
 * directly for the asked number only with {tenant_id, person_id} as context). No AI right in step A (D-379.3).
 * nh-379.spec.ts AC-1, AC-12 and AC-16 judge every line itself and allow/nh-379.json declares the IAM lines; the older checks leave out
 * exactly these things, by exact text, label and role, and nothing else, so a renamed, widened or extra thing still counts.
 */
export const READER = 'read_request_proof';
export const READER_FN = 'readRequestProof';
/** Step A's own Terraform resources, by exact stack, type and label. */
export const NH379_RESOURCES = [
  'infra/aws_iam_role.read_request_proof',
  'infra/aws_iam_role_policy.read_request_proof',
  'infra/aws_lambda_function.read_request_proof',
  'infra/aws_lambda_function_event_invoke_config.read_request_proof',
  'infra/aws_cloudwatch_event_rule.read_request_proof',
  'infra/aws_cloudwatch_event_target.read_request_proof',
  'infra/aws_lambda_permission.read_request_proof',
  'infra/aws_sqs_queue.read_request_proof_failed',
  'infra/aws_cloudwatch_metric_alarm.read_request_proof_failed',
];
/** `address` is "infra/<type>.<label>" or "<type>.<label>". */
export const isNh379Resource = (address: string): boolean => NH379_RESOURCES.includes(address.replace(/^(infra\/)?/, 'infra/'));

const R = String.raw;
const REGION = R`(af-south-1|\$\{var\.aws_region\})`;
const CORE = R`(aws_dynamodb_table\.core_people\.arn|\$\{aws_dynamodb_table\.core_people\.arn\}|arn:aws:dynamodb:[^ :]+:[^ :]+:table\/[\w$.{}-]*core[\w$.{}-]*)`;
const TENANTS = R`(aws_dynamodb_table\.tenants\.arn|\$\{aws_dynamodb_table\.tenants\.arn\}|arn:aws:dynamodb:[^ :]+:[^ :]+:table\/[\w$.{}-]*tenants)`;
const KEY = R`(module\.kms_pii\.key_arn|arn:aws:kms:[^ :]+:[^ :]+:key\/[\w$.{}-]+)`;
const LEAD = R`"ForAllValues:StringLike":\{"dynamodb:LeadingKeys":\["TENANT#\*#PERSON#\*"\]\}`;
const ATTRS = R`"ForAllValues:StringEquals":\{"dynamodb:Attributes":\["pk","sk","tenant_id","request_status","batsi_line"\]\}`;
const NONE = R`"StringEqualsIfExists":\{"dynamodb:ReturnValues":"NONE"\}`;
const VIA_TABLE = (t: 'core_people' | 'tenants') => R`\{"StringEquals":\{"kms:ViaService":"dynamodb\.${REGION}\.amazonaws\.com","kms:EncryptionContext:aws:dynamodb:tableName":"aws_dynamodb_table\.${t}\.name"\}\}`;
const VIA_S3 = R`\{"StringEquals":\{"kms:ViaService":"s3\.${REGION}\.amazonaws\.com","kms:EncryptionContext:aws:s3:arn":"aws_s3_bucket\.document_uploads\.arn"\}\}`;
const CONTEXT = R`\{"ForAllValues:StringEquals":\{"kms:EncryptionContextKeys":\["tenant_id","person_id"\]\},"Null":\{"kms:EncryptionContext:tenant_id":"false","kms:EncryptionContext:person_id":"false"\}\}`;
const LOG = R`arn:aws:logs:${REGION}:[^:\s]+:log-group:\/aws\/lambda\/readRequestProof:\*`;
const FAILQ = R`(aws_sqs_queue\.read_request_proof_failed\.arn|arn:aws:sqs:[^ :]+:[^ :]+:naleko-read-request-proof-failed)`;
const PROOFS = R`(\$\{aws_s3_bucket\.document_uploads\.arn\}|arn:aws:s3:::[\w$.{}-]+)\/person-requests\/\*`;
/** readRequestProof's role policy, line by line, as "action resource[ condition]" (spec section 7; allow/nh-379.json holds the same lines). */
export const NH379_LINES: RegExp[] = [
  new RegExp(R`^dynamodb:(GetItem|Query) ${CORE} \{${LEAD}\}$`),
  new RegExp(R`^dynamodb:UpdateItem ${CORE} \{${LEAD},${ATTRS},${NONE}\}$`),
  new RegExp(R`^dynamodb:GetItem ${TENANTS}$`),
  new RegExp(R`^kms:(Decrypt|DescribeKey) ${KEY} ${VIA_TABLE('core_people')}$`),
  new RegExp(R`^kms:(Decrypt|DescribeKey) ${KEY} ${VIA_TABLE('tenants')}$`),
  new RegExp(R`^kms:Decrypt ${KEY} ${VIA_S3}$`),
  new RegExp(R`^kms:Decrypt ${KEY} ${CONTEXT}$`),
  new RegExp(R`^logs:(CreateLogStream|PutLogEvents) ${LOG}$`),
  new RegExp(R`^s3:GetObject ${PROOFS}$`),
  new RegExp(R`^sqs:SendMessage ${FAILQ}$`),
  /^xray:(PutTraceSegments|PutTelemetryRecords) \*$/,
];
const normal = (line: string): { action: string; resource: string; cond: string } | undefined => {
  const m = /^(?:Allow\s+)?(\S+) (\S+)(?: (null|\{.*\}))?$/.exec(line.trim());
  return m ? { action: m[1]!, resource: m[2]!, cond: m[3] && m[3] !== 'null' ? m[3] : '' } : undefined;
};
const text = (n: { action: string; resource: string; cond: string }): string => `${n.action} ${n.resource}${n.cond ? ` ${n.cond}` : ''}`;
const ROLE = /(^|\/)read_request_proof$/;
const linesFor = (keyOrFn: string): RegExp[] | undefined => (ROLE.test(keyOrFn) || keyOrFn === READER_FN ? NH379_LINES : undefined);
/** True only for one of step A's own lines on its own role. `key` is "<stack>/<label>" or the label. */
export const isNh379Grant = (line: string, key: string): boolean => {
  const n = normal(line);
  const set = linesFor(key);
  return !!n && !!set && set.some((re) => re.test(text(n)));
};
/** True for step A's role label (read_request_proof), with or without the stack. */
export const isNh379Label = (label: string): boolean => ROLE.test(label);
/** True only for step A's role policy holding exactly its own lines: no other line, no line twice, each kind at least once. */
export const isNh379Policy = (key: string, pairs: string[] | undefined): boolean => {
  const set = linesFor(key);
  if (!set || !pairs || !pairs.length) return false;
  if (new Set(pairs).size !== pairs.length) return false;
  const texts = pairs.map((l) => { const n = normal(l); return n ? text(n) : ''; });
  return texts.every((t) => set.some((re) => re.test(t))) && set.every((re) => texts.some((t) => re.test(t)));
};
/** True only for step A's own policy block (aws_iam_role_policy.read_request_proof in infra) holding exactly its lines. */
export function isNh379PolicyBlock(b: { labels: string[]; raw: string }): boolean {
  if (b.labels[0] !== 'aws_iam_role_policy' || b.labels[1] !== READER) return false;
  const mine = resourcesOf('infra', 'aws_iam_role_policy').find((x) => x.labels[1] === b.labels[1]);
  return !!mine && mine.raw === b.raw && isNh379Policy(`infra/${READER}`, policyLines()[`infra/${READER}`]?.pairs);
}
/** The log group step A adds to the list in infra/cloudwatch.tf. */
export const NH379_LOG_GROUPS = ['/aws/lambda/readRequestProof'];
/** True only when `label` is step A's role and its policy (read from infra as rec-04/iam reads it) holds exactly its lines. */
export const isNh379RoleExact = (label: string): boolean => isNh379Label(label) && isNh379Policy(`infra/${READER}`, policyLines()[`infra/${READER}`]?.pairs);
