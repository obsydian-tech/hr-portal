/**
 * Child lock nh-306.1 (NH-306, ASK-REC-04 step A, spec rule 6 and AC-10): what step A adds that older locked tests pinned.
 *
 * The existing talentFlowAiChat role (talent-flow-infra, aws_iam_role.ai_chat) gets one new inline policy,
 * `aws_iam_role_policy.ai_chat_onboarding_key`: GetSecretValue on the onboarding Agent API key (naleko/agent/api-key*), so the onboarding
 * door's lookups can call the Agent API. nh-306.spec.ts AC-10 judges it in full and allow/nh-306.json declares it. The talentFlowAiChat
 * Lambda gets six settings (rule 6): ONBOARDING_AGENT_API_BASE_URL, ONBOARDING_AGENT_API_KEY_SECRET_NAME, AGENT_TENANT_ID,
 * ONBOARDING_MODEL_FAST, ONBOARDING_MODEL_SMART and ONBOARDING_MODEL_ALIASES, by reference.
 *
 * The older IAM checks (int-01 AC-16, int-01f AC-8, mod-01 AC-8, rec-02 AC-11, rec-04 AC-8, rec-07 AC-9, rec-15c/15d AC-17, ten-03 AC-10,
 * int-ui-07 AC-1) refuse any new policy, so each leaves out exactly this policy key when it holds exactly the line below, by its exact
 * text as policyLines() writes it, and its role is ai_chat. One more line, another action, another secret, a wildcard elsewhere, another
 * role or another label is not left out.
 */
import { policyLines } from '../mod-01/iam';

/** The policy key ("<stack>/<label>") and the role it must be on. */
export const NH306_KEY = 'talent-flow-infra/ai_chat_onboarding_key';
export const NH306_ROLE = 'ai_chat';

/** The one line the new policy holds, and no other (policyLines() writes the account id as 000000000000). */
export const NH306_LINES: readonly string[] = [
  'Allow secretsmanager:GetSecretValue arn:aws:secretsmanager:af-south-1:000000000000:secret:naleko/agent/api-key* null',
];

let memo: ReturnType<typeof policyLines> | undefined;
const all = () => (memo ??= policyLines());
const exact = (pairs?: readonly string[]) => !!pairs && pairs.length === NH306_LINES.length && [...pairs].sort().join('\n') === [...NH306_LINES].sort().join('\n');

/** True only for the NH-306 policy key, on the ai_chat role, with exactly the pinned line (nothing more, nothing less, none unreadable). */
export const isNh306Policy = (key: string, pairs?: readonly string[]): boolean =>
  key === NH306_KEY && all()[NH306_KEY]?.role === NH306_ROLE && exact(pairs) && exact(all()[NH306_KEY]?.pairs);

/** For readers that keep their own policy lines (int-ui-07): true while the NH-306 policy holds exactly the pinned line. */
export const nh306PolicyIsExact = (): boolean => isNh306Policy(NH306_KEY, all()[NH306_KEY]?.pairs);

/** The six settings step A adds to the talentFlowAiChat Lambda, as squash() writes them (each optional, these values only). */
export const NH306_SETTINGS: readonly string[] = [
  'ONBOARDING_AGENT_API_BASE_URL="https://${var.naleko_agent_api_id}.execute-api.af-south-1.amazonaws.com"',
  'ONBOARDING_AGENT_API_KEY_SECRET_NAME="naleko/agent/api-key"',
  'AGENT_TENANT_ID=var.founding_tenant_id',
  'ONBOARDING_MODEL_FAST=local.tf_model_fast_global',
  'ONBOARDING_MODEL_SMART=local.tf_model_fast_global',
  'ONBOARDING_MODEL_ALIASES=jsonencode({fast=local.tf_model_fast_global,smart=local.tf_model_fast_global})',
];

/** The role key the role-grouping readers (rec-15, rec-15b) use. */
export const NH306_ROLE_KEY = 'talent-flow-infra/ai_chat';
/** For readers that group lines by role ("<stack>/<role>"): true only for the pinned line on the ai_chat role while the policy is exact. */
export const isNh306RoleGrant = (line: string, roleKey: string): boolean =>
  roleKey === NH306_ROLE_KEY && NH306_LINES.includes(line) && nh306PolicyIsExact();

/** For readers that list IAM resources by address ("<stack>/<type>.<label>", nh-252 AC-5): true only for the NH-306 policy resource while it is exact. */
export const NH306_ADDR = 'talent-flow-infra/aws_iam_role_policy.ai_chat_onboarding_key';
export const isNh306Resource = (addr: string): boolean => addr === NH306_ADDR && nh306PolicyIsExact();
