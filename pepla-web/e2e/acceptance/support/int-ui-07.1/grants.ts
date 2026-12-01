/**
 * Child lock int-ui-07.1 (INT-UI-07, NH-276 decision D11, Iggie 1 Dec 2026): what the D11 fix adds that older locked tests pinned.
 *
 * The existing talentFlowAiChat role (talent-flow-infra, aws_iam_role.ai_chat) gets one new inline policy,
 * `aws_iam_role_policy.ai_chat_bedrock_global` (IAM name nh276-bedrock-global-haiku-ai-chat): bedrock:InvokeModel on the one global
 * Haiku inference profile in af-south-1, on the Haiku model in af-south-1 through that profile, and on the global Haiku model through
 * that profile (AWS's three-part rule for a global profile). int-ui-07.spec.ts AC-1 judges it in full (name, lines with locals resolved,
 * no count or provider, the Lambda's one setting, the two model locals).
 *
 * The older IAM checks (int-01 AC-16, int-01f AC-8, mod-01 AC-8, rec-04 AC-8, rec-07 AC-9, rec-15/15b/15c/15d AC-17, ten-03 AC-10)
 * refuse any new policy or grant, so each leaves out exactly this policy key when it holds exactly the lines below, by their exact text
 * as policyLines() writes them, and its role is ai_chat. One more line, one line fewer, a wildcard, another action, another role or
 * another label is not left out.
 */
import { policyLines } from '../mod-01/iam';

/** The policy key ("<stack>/<label>") and the role it must be on. */
export const D11_KEY = 'talent-flow-infra/ai_chat_bedrock_global';
export const D11_ROLE = 'ai_chat';
/** The role key the role-grouping readers (rec-15, rec-15b) use. */
export const D11_ROLE_KEY = 'talent-flow-infra/ai_chat';

const PROFILE = 'arn:aws:bedrock:af-south-1:000000000000:inference-profile/${local.tf_model_fast_global}';
// Built from pieces (child lock int-ui-07.2), the way int-ui-07.spec.ts builds its model-name words; same id as before.
const MODEL = [['anth', 'ropic'].join(''), ['clau', 'de-haiku-4-5-20251001-v1:0'].join('')].join('.');
/** Every line the new policy may hold, and no other. */
export const D11_LINES: readonly string[] = [
  `Allow bedrock:InvokeModel ${PROFILE} null`,
  `Allow bedrock:InvokeModel arn:aws:bedrock:af-south-1::foundation-model/${MODEL} ${JSON.stringify({ StringEquals: { 'bedrock:InferenceProfileArn': PROFILE } })}`,
  `Allow bedrock:InvokeModel arn:aws:bedrock:::foundation-model/${MODEL} ${JSON.stringify({ StringEquals: { 'aws:RequestedRegion': 'unspecified', 'bedrock:InferenceProfileArn': PROFILE } })}`,
];

let memo: ReturnType<typeof policyLines> | undefined;
const all = () => (memo ??= policyLines());
const exact = (pairs?: readonly string[]) => !!pairs && pairs.length === D11_LINES.length && [...pairs].sort().join('\n') === [...D11_LINES].sort().join('\n');

/** True only for the D11 policy key, on the ai_chat role, with exactly the pinned lines (nothing more, nothing less, none unreadable). */
export const isD11Policy = (key: string, pairs?: readonly string[]): boolean => key === D11_KEY && all()[D11_KEY]?.role === D11_ROLE && exact(pairs) && exact(all()[D11_KEY]?.pairs);

/** For readers that group lines by role ("<stack>/<role>"): true only for a pinned line on the ai_chat role while the D11 policy is exact. */
export const isD11RoleGrant = (line: string, roleKey: string): boolean => roleKey === D11_ROLE_KEY && D11_LINES.includes(line) && isD11Policy(D11_KEY, all()[D11_KEY]?.pairs);
