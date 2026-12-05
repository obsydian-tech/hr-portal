/**
 * Child lock ask-rec-02-grants (ASK-REC-02 step A, NH-303, spec rule 3 and AC-15): what the step A build adds that older locked
 * tests pinned.
 *
 * The existing talentFlowAiChat role (talent-flow-infra, aws_iam_role.ai_chat) gets one new inline policy,
 * `aws_iam_role_policy.ai_chat_ask_rec_02`: GetItem and Query on the roles table (list_roles), and lambda:InvokeFunction on the tiles
 * function (list_flags asks it with the asker's own sign-in). ask-rec-02.spec.ts AC-15 judges it in full.
 *
 * The older IAM checks (int-01 AC-16, int-01f AC-8, mod-01 AC-8, rec-02 AC-11, rec-04 AC-8, rec-07 AC-9, rec-15/15b/15c/15d AC-17,
 * ten-03 AC-10, int-ui-07 AC-1) refuse any new policy or grant, so each leaves out exactly this policy key when it holds exactly the
 * lines below, by their exact text as policyLines() writes them, and its role is ai_chat. One more line, one line fewer, a wildcard,
 * another action, another table, another function, another role or another label is not left out.
 *
 * Child lock ask-rec-02-grants.1 (ASK-REC-02 step B, NH-303 AC-19): step B adds exactly one line to the same policy, PutItem on
 * naleko-pending-actions (ASKREC02_STEP_B_LINE), for the four propose tools. The policy is left out when it holds exactly the three
 * step A lines, or exactly those three and that one line; no other form. A role-grouped reader leaves out that fourth line only while
 * the policy is in the four-line form. ask-rec-02.1.spec.ts AC-19 judges the line in full.
 */
import { policyLines } from '../mod-01/iam';

/** The policy key ("<stack>/<label>") and the role it must be on. */
export const ASKREC02_KEY = 'talent-flow-infra/ai_chat_ask_rec_02';
export const ASKREC02_ROLE = 'ai_chat';
/** The role key the role-grouping readers (rec-15, rec-15b) use. */
export const ASKREC02_ROLE_KEY = 'talent-flow-infra/ai_chat';

/** Every line the new policy may hold, and no other. */
export const ASKREC02_LINES: readonly string[] = [
  'Allow dynamodb:GetItem aws_dynamodb_table.talent_flow_roles.arn null',
  'Allow dynamodb:Query aws_dynamodb_table.talent_flow_roles.arn null',
  'Allow lambda:InvokeFunction aws_lambda_function.get_intelligence_tiles.arn null',
];

/** Child lock ask-rec-02-grants.1: the one line step B adds (AC-19), as policyLines() writes it. */
export const ASKREC02_STEP_B_LINE = 'Allow dynamodb:PutItem arn:aws:dynamodb:af-south-1:000000000000:table/naleko-pending-actions null';
/** The step B form: the three step A lines and that one line. */
export const ASKREC02_STEP_B_LINES: readonly string[] = [...ASKREC02_LINES, ASKREC02_STEP_B_LINE];

let memo: ReturnType<typeof policyLines> | undefined;
const all = () => (memo ??= policyLines());
const sameAs = (pairs: readonly string[] | undefined, want: readonly string[]) => !!pairs && pairs.length === want.length && [...pairs].sort().join('\n') === [...want].sort().join('\n');
/** Exactly the step A form or exactly the step B form (child lock ask-rec-02-grants.1). */
const exact = (pairs?: readonly string[]) => sameAs(pairs, ASKREC02_LINES) || sameAs(pairs, ASKREC02_STEP_B_LINES);
const stepB = () => sameAs(all()[ASKREC02_KEY]?.pairs, ASKREC02_STEP_B_LINES);

/** True only for the ASK-REC-02 policy key, on the ai_chat role, with exactly the pinned lines (nothing more, nothing less, none unreadable). */
export const isAskRec02Policy = (key: string, pairs?: readonly string[]): boolean =>
  key === ASKREC02_KEY && all()[ASKREC02_KEY]?.role === ASKREC02_ROLE && exact(pairs) && exact(all()[ASKREC02_KEY]?.pairs);

/** For readers that group lines by role ("<stack>/<role>"): true only for a pinned line on the ai_chat role while the policy is exact. */
export const isAskRec02RoleGrant = (line: string, roleKey: string): boolean =>
  roleKey === ASKREC02_ROLE_KEY && (ASKREC02_LINES.includes(line) || (line === ASKREC02_STEP_B_LINE && stepB())) && isAskRec02Policy(ASKREC02_KEY, all()[ASKREC02_KEY]?.pairs);

/** For readers that keep their own policy lines (int-ui-07): true while the ASK-REC-02 policy holds exactly the pinned lines. */
export const askRec02PolicyIsExact = (): boolean => isAskRec02Policy(ASKREC02_KEY, all()[ASKREC02_KEY]?.pairs);
/** The two settings the step A build may add to the talentFlowAiChat Lambda, as squash() writes them (each optional, these values only). */
export const ASKREC02_SETTINGS: readonly string[] = ['ROLES_TABLE_NAME=local.tf_table_roles', 'TILES_FUNCTION_NAME=aws_lambda_function.get_intelligence_tiles.function_name'];
