import { policyLines } from '../nh-252/iam';
import type { Entry } from '../nh-252/text';

/**
 * Child lock nh-252.1 (NH-252 AC-5, for ASK-REC-02 step A, NH-303, spec AC-15).
 *
 * NH-252 AC-5 refuses every IAM resource that develop fee10cc did not have. ASK-REC-02 step A must add exactly one: the inline policy
 * `aws_iam_role_policy.ai_chat_ask_rec_02` in talent-flow-infra, on the existing talentFlowAiChat role (aws_iam_role.ai_chat). It holds
 * GetItem and Query on the roles table (list_roles) and lambda:InvokeFunction on the tiles function (list_flags). ask-rec-02.spec.ts
 * AC-15 judges it in full.
 *
 * AC-5 leaves out exactly that one address, and only while all of this holds:
 *   - the address is talent-flow-infra/aws_iam_role_policy.ai_chat_ask_rec_02;
 *   - its name, role and for_each are exactly the pinned ones below (as inventory() writes them: text without whitespace);
 *   - its policy reads as a document and holds exactly the three pinned lines (as policyLines() writes them), nothing more, nothing less.
 * Another address, another name or role, a for_each, a wildcard, another action, another table or function, a KMS line, a condition, a
 * Deny, a fourth line or a missing line is not left out, so AC-5 still fails on it. Every other AC-5 line (nothing gone, every other
 * resource unchanged, the three files of rule 6, no table item) is unchanged.
 *
 * Child lock nh-252.2 (ASK-REC-02 step B, NH-303 AC-19): step B adds exactly one line to this policy, PutItem on
 * naleko-pending-actions (NH2522_STEP_B_LINE). The policy is left out when it holds exactly the three lines below, or exactly those
 * three and that one line; no other form. Name, role, address and for_each stay pinned as before.
 *
 * Data only: no application code.
 */
export const NH2521_ADDR = 'talent-flow-infra/aws_iam_role_policy.ai_chat_ask_rec_02';
/** The key policyLines() gives the same policy ("<stack>/<label>"). */
export const NH2521_KEY = 'talent-flow-infra/ai_chat_ask_rec_02';
/** The one new inventory entry AC-5 accepts. */
export const NH2521_ENTRY: Entry = { addr: NH2521_ADDR, for_each: '', name: '"ask-rec-02-recruitment-reads-ai-chat"', role: 'aws_iam_role.ai_chat.id' };
/** Every line the new policy may hold, and no other. */
export const NH2521_LINES: readonly string[] = [
  'Allow dynamodb:GetItem aws_dynamodb_table.talent_flow_roles.arn null',
  'Allow dynamodb:Query aws_dynamodb_table.talent_flow_roles.arn null',
  'Allow lambda:InvokeFunction aws_lambda_function.get_intelligence_tiles.arn null',
];

/** Child lock nh-252.2: the one line ASK-REC-02 step B adds, as policyLines() writes it. */
export const NH2522_STEP_B_LINE = 'Allow dynamodb:PutItem arn:aws:dynamodb:af-south-1:000000000000:table/naleko-pending-actions null';
const sameAs = (pairs: readonly string[] | undefined, want: readonly string[]) => !!pairs && pairs.length === want.length && [...pairs].sort().join('\n') === [...want].sort().join('\n');
/** Exactly the three lines, or exactly the three and the step B line (child lock nh-252.2). */
const exactLines = (pairs?: readonly string[]) => sameAs(pairs, NH2521_LINES) || sameAs(pairs, [...NH2521_LINES, NH2522_STEP_B_LINE]);

/** True only for the one ASK-REC-02 policy, with exactly its pinned name, role, for_each and lines. */
export const isNh2521New = (e: Entry): boolean => {
  if (e.addr !== NH2521_ADDR || JSON.stringify(e) !== JSON.stringify(NH2521_ENTRY)) return false;
  const p = policyLines()[NH2521_KEY];
  return !!p && p.role === 'ai_chat' && p.squash === undefined && exactLines(p.pairs);
};
