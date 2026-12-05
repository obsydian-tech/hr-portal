import { NH2521_ADDR, isNh2521New } from '../nh-252.1/grants';
import { inventory } from '../nh-252/text';

/**
 * Child lock ask-rec-02.2 (ASK-REC-02 AC-15, NH-303 step A).
 *
 * AC-15 compares the Recruitment assistant's role (aws_iam_role.ai_chat) with the commit where develop was. On the card's own PR
 * (PR 688) that commit lacked the step A policy, so it was "new". Since PR 688 merged, every later PR is compared with a develop that
 * already holds it, so nothing is new and AC-15 failed on every PR (length 0, expected 1).
 *
 * AC-15 now judges this one policy in either of two states, and in no other:
 *   - new in the change: exactly one new policy on the role, and it is ai_chat_ask_rec_02 (PR 688's shape);
 *   - already on develop: no new policy on the role, and ai_chat_ask_rec_02 is on both sides with the same text (comments and
 *     spacing aside).
 * In both states it must also be exactly as nh-252.1 pins it (support/nh-252.1/grants.ts: address, name, role, no for_each, the three
 * permission lines, readable as a document), so NH-252 AC-5 and AC-15 accept the same one policy. AC-15's own checks (actions,
 * no "*", no KMS, the table and function named) then run on it as before.
 * Any other new policy on the role, a second one, a delete of it, a change to it or a change to its pinned lines gives an empty
 * list, a wrong name or a failed pin, so AC-15 fails.
 *
 * Data and helpers only: no application code.
 */
export const ASK_REC_02_POLICY = 'ai_chat_ask_rec_02';

type Policy = { name: string; body: string };

/** The policies AC-15 judges as the card's one policy: [] when neither state holds. */
export function judgedPolicies<T extends Policy>(mine: T[], before: T[], squash: (s: string) => string): { judged: T[]; isNew: boolean } {
  const added = mine.filter((m) => !before.some((p) => p.name === m.name));
  if (added.length > 0) return { judged: added, isNew: true };
  const now = mine.filter((m) => m.name === ASK_REC_02_POLICY);
  const was = before.filter((p) => p.name === ASK_REC_02_POLICY);
  const same = now.length === 1 && was.length === 1 && squash(now[0]!.body) === squash(was[0]!.body);
  return { judged: same ? now : [], isNew: false };
}

/** True when the policy in the working tree is exactly as nh-252.1 pins it (name, role, no for_each, three lines). */
export function pinnedAsNh2521(repo: string): boolean {
  const entry = inventory(repo).filter((e) => e.addr === NH2521_ADDR);
  return entry.length === 1 && isNh2521New(entry[0]!);
}
