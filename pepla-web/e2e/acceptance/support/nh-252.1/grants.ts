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

const exactLines = (pairs?: readonly string[]) => !!pairs && pairs.length === NH2521_LINES.length && [...pairs].sort().join('\n') === [...NH2521_LINES].sort().join('\n');

/** True only for the one ASK-REC-02 policy, with exactly its pinned name, role, for_each and lines. */
export const isNh2521New = (e: Entry): boolean => {
  if (e.addr !== NH2521_ADDR || JSON.stringify(e) !== JSON.stringify(NH2521_ENTRY)) return false;
  const p = policyLines()[NH2521_KEY];
  return !!p && p.role === 'ai_chat' && p.squash === undefined && exactLines(p.pairs);
};
