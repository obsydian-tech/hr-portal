/**
 * REC-08: what the card adds to IAM and Terraform, in one place, for rec-08.spec.ts AC-8 and for the older locked tests that refuse
 * any new role, grant or resource (child lock rec-08.1, see cards/rec-08.md).
 *
 * REC-08 adds one Lambda, recruitmentPrivacy, with one new role (D-REC-8.7), in whichever stack the builder puts it (talent-flow-infra is
 * the expected one). Its policy may hold only the lines REC08_RULES allows (rule 8 of the spec, plus the few lines the spec leaves to the
 * builder, each named below). getCandidate gains exactly one line (PutItem on the state table). The role may appear once on the PII key's
 * read list in infra/kms.tf (the tenants table it reads is encrypted with that key), one merge later, as REC-02 and REC-09 did.
 *
 * A grant line is "Effect action resource conditionJSON" as rec-04/iam.ts policyLines() writes it; a key is "<stack>/<policy label>".
 * A REC-08 policy is left out of an older check only when EVERY line of it passes REC08_RULES; one line more (a "*" action, a bucket-wide
 * delete, a write on another table) and it is not left out.
 */
import { attributes } from '../infra-harness';
import { STACKS, lambdaNamed, localsOf, policyLines, resourcesOf, roleResourceOf, valueOf, type Stack } from '../rec-04/iam';

export const REC08_FN = 'recruitmentPrivacy';
/** T5: every Terraform resource REC-08 adds has a label that starts with one of these. */
export const REC08_LABEL = /^(recruitment_privacy|remove_expired_candidates|recruitment_removals|rec08)(_[\w-]+)?$/;
/** How the role's ARN is written on the PII key's read list in infra/kms.tf (TalentFlow roles are named by ARN there). */
export const REC08_KMS_READER = '"arn:aws:iam::${var.aws_account_id}:role/talent-flow/talent-flow-role-recruitmentPrivacy"';

/** The new Lambda's block and stack (undefined before the build). */
export function rec08Lambda(): { stack: Stack; label: string; role: string | undefined } | undefined {
  const found = lambdaNamed(REC08_FN)[0];
  if (!found) return undefined;
  return { stack: found.stack, label: found.block.labels[1]!, role: roleResourceOf(found.block) };
}

/** The policy keys ("<stack>/<label>") of the new role. */
export function rec08PolicyKeys(): string[] {
  const l = rec08Lambda();
  if (!l?.role) return [];
  return Object.entries(policyLines()).filter(([, p]) => p.stack === l.stack && p.role === l.role).map(([k]) => k);
}

/** Every table resource label of both stacks -> its table name, for resources written as aws_dynamodb_table.<label>.arn. */
let labelsMemo: Record<string, string> | undefined;
const localsMemo: Partial<Record<Stack, Record<string, string>>> = {};
function tableLabels(): Record<string, string> {
  if (labelsMemo) return labelsMemo;
  const out: Record<string, string> = {};
  for (const stack of STACKS) for (const b of resourcesOf(stack, 'aws_dynamodb_table')) out[b.labels[1]!] = valueOf(stack, attributes(b.body).get('name'));
  return (labelsMemo = out);
}

/** A resource text with ${local.x} (plain-string locals) and aws_dynamodb_table.<label>.arn resolved to names. */
export function resolveResource(stack: Stack, res: string): string {
  const L = (localsMemo[stack] ??= localsOf(stack));
  const T = tableLabels();
  return res
    .replace(/^"|"$/g, '')
    .replace(/\$\{local\.(\w+)\}/g, (m, k) => L[k] ?? m)
    .replace(/^local\.(\w+)$/, (m, k) => L[k] ?? m)
    .replace(/\$\{aws_dynamodb_table\.([\w-]+)\.arn\}|^aws_dynamodb_table\.([\w-]+)\.arn/g, (m, a, b) => (T[a ?? b] ? `table/${T[a ?? b]}` : m));
}

const TABLE = (name: string) => new RegExp(`(^|:)table/${name}$`);
const INDEX = (name: string, idx: string) => new RegExp(`(^|:)table/${name}/index/(${idx})$`);
const TENANTS = /(^|:)table\/naleko-people-(\$\{var\.environment\}|dev|prod)-tenants$|^aws_dynamodb_table\.tenants\.arn$/;
const BUCKET = /^arn:aws:s3:::\$\{local\.tf_offer_upload_bucket\}$/;
const BUCKET_RECRUITMENT = /^arn:aws:s3:::\$\{local\.tf_offer_upload_bucket\}\/recruitment\/\*$/;
const QUEUE = /^aws_sqs_queue\.talent_flow_notification\.arn$/;
const TF_KEY = /^(aws_kms_key\.talent_flow_state\.arn|data\.aws_kms_key\.talent_flow\.arn)$/;
const QUEUE_KEY = /^aws_kms_key\.talent_flow_agent_audit\.arn$/;
const LOGS = /^arn:aws:logs:[^ ]+:log-group:\/aws\/lambda\/recruitmentPrivacy(:\*)?$/;
const POOL = /^arn:aws:cognito-idp:[^ ]+:userpool\/(\$\{local\.tf_naleko_pool_id\}|\$\{var\.naleko_pool_id\})$/;

/** The ListBucketVersions condition: StringLike s3:prefix "recruitment/*" only (one value, as text or a one-item list). */
export const isRecruitmentPrefixCondition = (cond: unknown): boolean => {
  if (!cond || typeof cond !== 'object') return false;
  const c = cond as Record<string, any>;
  if (Object.keys(c).length !== 1 || !c['StringLike'] || Object.keys(c['StringLike']).length !== 1) return false;
  const v = c['StringLike']['s3:prefix'];
  return v === 'recruitment/*' || (Array.isArray(v) && v.length === 1 && v[0] === 'recruitment/*');
};

type Rule = { what: string; actions: RegExp; resource: (r: string) => boolean; condition?: (c: unknown) => boolean; required?: string[] };
/** Every line the new role may hold. `required` lists the actions that must be there (rule 8). */
export const REC08_RULES: Rule[] = [
  { what: 'state table', actions: /^dynamodb:(GetItem|Query|PutItem|UpdateItem|DeleteItem)$/, resource: (r) => TABLE('talent-flow-state').test(r), required: ['GetItem', 'Query', 'PutItem', 'UpdateItem', 'DeleteItem'] },
  { what: 'state table remove-on-index', actions: /^dynamodb:(GetItem|Query|PutItem|UpdateItem|DeleteItem)$/, resource: (r) => INDEX('talent-flow-state', 'remove-on-index').test(r), required: ['Query'] },
  { what: 'state table GSI2', actions: /^dynamodb:(GetItem|Query|PutItem|UpdateItem|DeleteItem)$/, resource: (r) => INDEX('talent-flow-state', 'GSI2').test(r), required: ['Query'] },
  { what: 'events table', actions: /^dynamodb:(Query|DeleteItem)$/, resource: (r) => TABLE('talent-flow-events').test(r), required: ['Query', 'DeleteItem'] },
  { what: 'removal log table', actions: /^dynamodb:(PutItem|Query)$/, resource: (r) => TABLE('recruitment-removals').test(r), required: ['PutItem', 'Query'] },
  // NH-456 (child lock rec-08.6): the remove-now repeat answer, read and saved.
  { what: 'repeat-request table', actions: /^dynamodb:(GetItem|PutItem)$/, resource: (r) => TABLE('talent-flow-idempotency-keys').test(r), required: ['GetItem', 'PutItem'] },
  { what: 'roles table', actions: /^dynamodb:GetItem$/, resource: (r) => TABLE('talent-flow-roles').test(r) },
  { what: 'config table', actions: /^dynamodb:GetItem$/, resource: (r) => TABLE('talent-flow-config').test(r) },
  // Allowed, not required: the active settings are read through this index today (recruitment-settings.mjs).
  { what: 'config active index', actions: /^dynamodb:Query$/, resource: (r) => INDEX('talent-flow-config', 'GSI1-active-configs').test(r) },
  { what: 'companies table', actions: /^dynamodb:(Scan|GetItem)$/, resource: (r) => TENANTS.test(r), required: ['Scan', 'GetItem'] },
  // Allowed, not required: the Reply-To lookup (people-contacts.mjs) finds the adder's sign-in by a Query on the member rows.
  { what: 'companies table member Query', actions: /^dynamodb:Query$/, resource: (r) => TENANTS.test(r) },
  { what: 'Reply-To lookup', actions: /^cognito-idp:AdminGetUser$/, resource: (r) => POOL.test(r) },
  { what: 'bucket version list', actions: /^s3:ListBucketVersions$/, resource: (r) => BUCKET.test(r), condition: isRecruitmentPrefixCondition, required: ['ListBucketVersions'] },
  { what: 'bucket recruitment deletes', actions: /^s3:(DeleteObject|DeleteObjectVersion)$/, resource: (r) => BUCKET_RECRUITMENT.test(r), required: ['DeleteObject', 'DeleteObjectVersion'] },
  { what: 'notification queue', actions: /^sqs:SendMessage$/, resource: (r) => QUEUE.test(r), required: ['SendMessage'] },
  { what: 'talent-flow key', actions: /^kms:(Decrypt|GenerateDataKey|DescribeKey)$/, resource: (r) => TF_KEY.test(r), required: ['Decrypt', 'GenerateDataKey', 'DescribeKey'] },
  // Allowed, not required: the notification queue is encrypted with the agent audit key, as manageDrafts' grant shows.
  { what: 'queue key', actions: /^kms:(Decrypt|GenerateDataKey)$/, resource: (r) => QUEUE_KEY.test(r) },
  { what: 'own logs', actions: /^logs:(CreateLogGroup|CreateLogStream|PutLogEvents)$/, resource: (r) => LOGS.test(r) },
  { what: 'tracing', actions: /^xray:(PutTraceSegments|PutTelemetryRecords)$/, resource: (r) => r === '*' },
  // Allowed, not required: a failure count sent as a metric (rule 3, "counted for an alarm").
  { what: 'failure metric', actions: /^cloudwatch:PutMetricData$/, resource: (r) => r === '*', condition: () => true },
];

/** Splits a policyLines() line into its parts. */
export function partsOf(line: string): { effect: string; action: string; resource: string; condition: unknown } {
  const [effect, action, ...rest] = line.split(' ');
  const resource = rest.slice(0, -1).join(' ');
  let condition: unknown = null;
  try { condition = JSON.parse(rest[rest.length - 1] ?? 'null'); } catch { condition = rest[rest.length - 1]; }
  return { effect: effect!, action: action!, resource, condition };
}

/** The rule a new-role line passes, or undefined. */
export function ruleOf(line: string, stack: Stack): Rule | undefined {
  const p = partsOf(line);
  if (p.effect !== 'Allow') return undefined;
  const res = resolveResource(stack, p.resource);
  return REC08_RULES.find((r) => r.actions.test(p.action) && r.resource(res) && (r.condition ? r.condition(p.condition) : p.condition === null));
}

/** True when `line` is one the new role's policy may hold. */
export const isRec08Grant = (line: string, stack: Stack = rec08Lambda()?.stack ?? 'talent-flow-infra'): boolean => ruleOf(line, stack) !== undefined;

/** True only for a policy key of the new role whose every line passes REC08_RULES (and that has at least one line). */
export function isRec08Policy(key: string, pairs?: string[]): boolean {
  if (!rec08PolicyKeys().includes(key) || !pairs || pairs.length === 0) return false;
  const stack = key.split('/')[0] as Stack;
  return pairs.every((l) => isRec08Grant(l, stack));
}
/** True for the new role's label (for checks that walk roles). */
export const isRec08Role = (role: string): boolean => {
  const l = rec08Lambda();
  return !!l?.role && role === l.role && rec08PolicyKeys().every((k) => isRec08Policy(k, policyLines()[k]?.pairs));
};

/** True for getCandidate's one new line: PutItem on the state table, no condition. */
export function isRec08GetCandidateLine(line: string, stack: Stack): boolean {
  const p = partsOf(line);
  return p.effect === 'Allow' && p.action === 'dynamodb:PutItem' && TABLE('talent-flow-state').test(resolveResource(stack, p.resource)) && p.condition === null;
}

/** A policy's lines with getCandidate's REC-08 line taken out (once), for older checks that pin getCandidate's grants. */
export function withoutRec08GetCandidateLine(pairs: string[], stack: Stack): string[] {
  const i = pairs.findIndex((l) => isRec08GetCandidateLine(l, stack));
  return i < 0 ? pairs : [...pairs.slice(0, i), ...pairs.slice(i + 1)];
}

/** True for a Terraform address ("<stack>/<type>.<label>") of REC-08's own resources. */
export const isRec08Resource = (address: string): boolean => REC08_LABEL.test(address.split('.').slice(1).join('.'));

/** infra/kms.tf with the new role's read-list line taken out once, and the comment line straight above it if there is one. */
export const withoutRec08KmsLine = (text: string): string => {
  const lines = text.split('\n');
  const i = lines.findIndex((l) => l.trim().replace(/,$/, '') === REC08_KMS_READER);
  if (i < 0) return text;
  const from = i > 0 && /^\s*#/.test(lines[i - 1]!) ? i - 1 : i;
  return [...lines.slice(0, from), ...lines.slice(i + 1)].join('\n');
};

/** The talent_flow_state block's text with REC-08's two additions taken out: the remove-on-index GSI (and its attribute blocks for
 *  tenant_id and remove_on when nothing else uses them) and the view_expires_at TTL, each with the comment lines straight above it. */
export function stateBlockWithoutRec08(raw: string): string {
  const lines = raw.split('\n');
  const out: string[] = [];
  const blockAt = (i: number): number => {
    // The index of the closing line of the { } block that opens on line i.
    let depth = 0;
    for (let j = i; j < lines.length; j++) {
      depth += (lines[j]!.match(/\{/g) ?? []).length - (lines[j]!.match(/\}/g) ?? []).length;
      if (depth === 0) return j;
    }
    return lines.length - 1;
  };
  const bodyOf = (i: number, j: number) => lines.slice(i, j + 1).join('\n');
  const isRec08 = (text: string): boolean =>
    (/^\s*global_secondary_index\s*\{/.test(text) && /name\s*=\s*"remove-on-index"/.test(text))
    || (/^\s*ttl\s*\{/.test(text) && /attribute_name\s*=\s*"view_expires_at"/.test(text))
    || (/^\s*attribute\s*\{/.test(text) && /name\s*=\s*"(remove_on|tenant_id)"/.test(text));
  for (let i = 0; i < lines.length; i++) {
    if (/^\s*(global_secondary_index|ttl|attribute)\s*\{/.test(lines[i]!)) {
      const j = blockAt(i);
      if (isRec08(bodyOf(i, j))) {
        while (out.length && /^\s*#/.test(out[out.length - 1]!)) out.pop();
        i = j;
        continue;
      }
    }
    out.push(lines[i]!);
  }
  return out.join('\n');
}

// ------------------------------------------------------------------------------------------------ the view log (rule 6), for older locks

/** A view row's keys (rule 6): PK TENANT#<t>#VIEWS#<candidate>, SK <kind>#<person>#<10-minute slot>. */
export const REC08_VIEW_PK = /^TENANT#ten_[0-9a-z]+#VIEWS#CAND-[0-9A-Z]+$/; // the older fixtures use shorter made-up ids
export const REC08_VIEW_SK = /^(CANDIDATE_VIEWED|SCORES_VIEWED|OFFER_SALARY_VIEWED)#[^#]+#\d+$/;
const plainS = (v: unknown): unknown => (v && typeof v === 'object' && 'S' in (v as Record<string, unknown>) ? (v as { S: unknown }).S : v);

/** True for a stored row (plain or DynamoDB-typed, as the older fakes keep it) that is a REC-08 view row. */
export function isRec08ViewRow(row: Record<string, unknown> | undefined): boolean {
  if (!row) return false;
  const pk = plainS(row['PK']);
  const sk = plainS(row['SK']);
  return typeof pk === 'string' && typeof sk === 'string' && REC08_VIEW_PK.test(pk) && REC08_VIEW_SK.test(sk);
}

/** True for a recorded fake-AWS call that is REC-08's view-row write: one PutItem on the state table, keys as rule 6, written only if new
 *  (attribute_not_exists(PK)). Any other write (an UpdateItem, a batch, another table, another key) is not left out. */
export function isRec08ViewCall(c: { service?: string; op?: string; table?: string; input?: any }): boolean {
  if (c.service !== 'dynamodb' || !/^PutItem(Command)?$/.test(String(c.op ?? ''))) return false;
  const table = String(c.table ?? c.input?.TableName ?? '');
  if (!/^(talent-flow-state|talent_flow_state)$/.test(table)) return false;
  return isRec08ViewRow(c.input?.Item) && /attribute_not_exists\(\s*PK\s*\)/.test(String(c.input?.ConditionExpression ?? ''));
}

/** offers.mjs: REC-08 changes exactly one line, the salary reveal's recordView call, which now passes the candidate and the offer (rule 6).
 *  For the older byte-for-byte pins (rec-05.5 AC-9, rec-16 AC-6 (c)) that line is read back as its develop text; nothing else is. */
export const REC08_OFFERS_DEVELOP_LINE = "await recordView({ tenantId: ctx.tenantId, personId: ctx.personId, kind: 'OFFER_SALARY_VIEWED', subject: { offer_id: row.offer_id }, at });";
export const REC08_OFFERS_LINE = /^await recordView\(\{ tenantId: ctx\.tenantId, personId: ctx\.personId, kind: 'OFFER_SALARY_VIEWED', candidateId: row\.candidate_id, offerId: row\.offer_id, at(, required: true)? \}\);$/;
export const rec08OffersLineAsDevelop = (line: string): string => (REC08_OFFERS_LINE.test(line.trim()) ? line.replace(line.trim(), REC08_OFFERS_DEVELOP_LINE) : line);
/** The whole of offers.mjs with that one line read back as on develop (once). */
export function offersWithoutRec08(text: string): string {
  let done = false;
  return text.split(/(?<=\n)/).map((l) => {
    if (done || !REC08_OFFERS_LINE.test(l.trim())) return l;
    done = true;
    return rec08OffersLineAsDevelop(l);
  }).join('');
}
/** changedRows() output with REC-08's NEW view rows on the state table left out (a changed or removed row is never left out). */
export const withoutRec08ViewRows = <T extends Record<string, any>>(changes: T[]): T[] =>
  changes.filter((x) => !(/^(talent-flow-state|talent_flow_state)$/.test(String(x['table'])) && !x['removed'] && isRec08ViewRow(x)));
/** For older "no new grant" checks keyed by "<stack>/<policy label>": true only for getCandidate's one REC-08 line on its own policy. */
export const isRec08GetCandidateGrant = (line: string, key: string): boolean =>
  /\/get_candidate$/.test(key) && isRec08GetCandidateLine(line, key.split('/')[0] as Stack);
/** For older "no new IAM role" checks over "<stack>/<role label>": true only for recruitmentPrivacy's own role, every line within the rule. */
export const isRec08RoleKey = (key: string): boolean => {
  const l = rec08Lambda();
  return !!l?.role && key === `${l.stack}/${l.role}` && isRec08Role(l.role);
};
/** REC-08's one table, for the older table counts (chat-02 AC-31, ops-05 AC-7): a REC-08 label AND the name recruitment-removals.
 *  Any other table, whatever its label, still counts (lock check round 1, line 4). */
export const isRec08Table = (b: { labels: string[]; body: string }): boolean =>
  REC08_LABEL.test(b.labels[1] ?? '') && (attributes(b.body).get('name') ?? '').trim() === '"recruitment-removals"';
/** How many of each Terraform type REC-08 may add under its labels (rec-08.spec.ts AC-8). Any other type, or more, fails. */
export const REC08_RESOURCE_BOUNDS: Record<string, [number, number]> = {
  aws_dynamodb_table: [1, 1], aws_lambda_function: [1, 1], aws_iam_role: [1, 1], aws_iam_role_policy: [1, 2], aws_cloudwatch_log_group: [0, 1],
  aws_cloudwatch_event_rule: [2, 2], aws_cloudwatch_event_target: [2, 2], aws_lambda_permission: [2, 3], aws_apigatewayv2_integration: [1, 1],
  aws_apigatewayv2_route: [4, 4], aws_cloudwatch_log_metric_filter: [0, 6], aws_cloudwatch_metric_alarm: [1, 6],
};
