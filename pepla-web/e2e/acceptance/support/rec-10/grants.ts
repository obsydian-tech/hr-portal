/**
 * REC-10: what the card adds to IAM, in one place, for rec-10.spec.ts AC-11 and for the older locked tests that refuse any new grant
 * (child lock rec-10.1 and its sibling names, see cards/rec-10.md).
 *
 * REC-10 adds, in infra/ only: a new role and policy `run_approved_action` (the run Lambda), one more policy on approveAgentAction's role
 * (`approve_agent_action_rec10`, the invoke only) and one more on nalekoAiChat's role (`naleko_ai_chat_rec10`, reads only), plus the run
 * role once on the PII key's read list in infra/kms.tf. A grant line is "Allow <action> <resource> <condition>" as policyLines() writes it;
 * a key is "<stack>/<policy label>". A REC-10 policy is left out of an older check only when EVERY line of it passes the rule below for
 * its key; one line more (a write on the proposal table, a Scan, a "*", any other table or action) and it is not left out.
 */
import { policyLines } from '../rec-04/iam';

export const REC10_RUN_KEY = 'infra/run_approved_action';
export const REC10_APPROVE_KEY = 'infra/approve_agent_action_rec10';
export const REC10_CHAT_KEY = 'infra/naleko_ai_chat_rec10';
export const REC10_KEYS = [REC10_RUN_KEY, REC10_APPROVE_KEY, REC10_CHAT_KEY] as const;
/** How the run role's ARN is written on the PII key's read list in infra/kms.tf. */
export const REC10_KMS_READER = 'aws_iam_role.run_approved_action.arn';
export const REC10_FUNCTION = 'runApprovedAction';

const T = (names: string) => String.raw`(?:arn:aws:dynamodb:[^ :]+:[^ :]+:table/(?:${names})|aws_dynamodb_table\.(?:${names.replace(/-/g, '_')})\.arn)`;
const TF_KEY = String.raw`data\.aws_kms_key\.talent_flow\.arn`;
const rule = (action: string, resource: string) => new RegExp(`^Allow ${action} ${resource} null$`);

/** Every line each REC-10 policy may hold. */
export const REC10_RULES: Record<string, RegExp[]> = {
  [REC10_RUN_KEY]: [
    rule('logs:(CreateLogGroup|CreateLogStream|PutLogEvents)', String.raw`arn:aws:logs:[^ ]+:log-group:/aws/lambda/runApprovedAction(:\*)?`),
    rule('xray:(PutTraceSegments|PutTelemetryRecords)', String.raw`\*`),
    // The proposal row: read only. The company row (modules, departments): read only.
    rule('dynamodb:GetItem', T('pending_actions|naleko-pending-actions|tenants|naleko-people-dev-tenants')),
    rule('dynamodb:Query', T('tenants|naleko-people-dev-tenants') + String.raw`(/index/tenant-index)?`),
    // The four cores: candidates, offers and their history (talent-flow-state), settings, roles, request keys.
    rule('dynamodb:(GetItem|Query|PutItem|UpdateItem|ConditionCheckItem)', T('talent-flow-state')),
    rule('dynamodb:Query', T('talent-flow-state') + String.raw`/index/[\w-]+`),
    rule('dynamodb:(GetItem|Query)', T('talent-flow-config|talent-flow-roles')),
    rule('dynamodb:Query', T('talent-flow-config|talent-flow-roles') + String.raw`/index/[\w-]+`),
    rule('dynamodb:(GetItem|PutItem|UpdateItem)', T('talent-flow-idempotency-keys')),
    rule('events:PutEvents', String.raw`data\.aws_cloudwatch_event_bus\.talent_flow_bus\.arn`),
    rule('kms:(Decrypt|DescribeKey|GenerateDataKey)', TF_KEY),
  ],
  [REC10_APPROVE_KEY]: [rule('lambda:InvokeFunction', String.raw`aws_lambda_function\.run_approved_action\.arn`)],
  [REC10_CHAT_KEY]: [
    rule('dynamodb:(GetItem|Query|BatchGetItem)', T('talent-flow-state|talent-flow-config|talent-flow-roles')),
    rule('dynamodb:Query', T('talent-flow-state|talent-flow-config|talent-flow-roles') + String.raw`/index/[\w-]+`),
    rule('kms:(Decrypt|DescribeKey)', TF_KEY),
  ],
};

/** True when `line` is one REC-10 may hold on the policy `key`. */
/** A check that reads lines per role ("infra/<role>") sees the two *_rec10 policies' lines under their role's key. */
const ROLE_KEYS: Record<string, string> = { 'infra/approve_agent_action': REC10_APPROVE_KEY, 'infra/naleko_ai_chat': REC10_CHAT_KEY };
export const isRec10Grant = (line: string, key: string): boolean => (REC10_RULES[ROLE_KEYS[key] ?? key] ?? []).some((re) => re.test(line));
/** True only for a REC-10 policy key whose every line passes its rule (and that has at least one line; the approve policy exactly one). */
export const isRec10Policy = (key: string, pairs?: string[]): boolean => {
  if (!REC10_KEYS.includes(key as (typeof REC10_KEYS)[number]) || !pairs || pairs.length === 0) return false;
  if (key === REC10_APPROVE_KEY && pairs.length !== 1) return false;
  return pairs.every((l) => isRec10Grant(l, key));
};
/** True for the run role's policy key or its role label. */
export const isRec10Role = (key: string, role = ''): boolean => key === REC10_RUN_KEY || role === 'run_approved_action';
/** For a check that walks roles by label: true only for the run role whose policy, read now, passes isRec10Policy. */
export const isRec10RoleExact = (role: string): boolean => role === 'run_approved_action' && isRec10Policy(REC10_RUN_KEY, policyLines()[REC10_RUN_KEY]?.pairs);
/** True for a Terraform address ("<stack>/<type>.<label>") of REC-10's own resources, by exact type and label. */
export const isRec10Resource = (address: string): boolean =>
  /^infra\/(aws_lambda_function|aws_iam_role|aws_iam_role_policy|aws_cloudwatch_log_group)\.run_approved_action$/.test(address)
  || /^infra\/aws_iam_role_policy\.(approve_agent_action|naleko_ai_chat)_rec10$/.test(address);

/** infra/kms.tf with the run role's read-list line taken out once, and the comment line straight above it if there is one. */
export const withoutRec10KmsLine = (text: string): string => {
  const lines = text.split('\n');
  const i = lines.findIndex((l) => l.trim().replace(/,$/, '') === REC10_KMS_READER);
  if (i < 0) return text;
  const from = i > 0 && /^\s*#/.test(lines[i - 1]!) ? i - 1 : i;
  return [...lines.slice(0, from), ...lines.slice(i + 1)].join('\n');
};
