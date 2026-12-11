// REC-09 rule 4: the person a flag title names. FEEDBACK-001 names the first panel member who owes feedback; STRONGNO-001 names the
// person who voted Strong no. Pure on rows already read; the names come from people-names.mjs.
import { feedbackDueAt } from './feedback-due.mjs';
import { namesOf } from './people-names.mjs';

/** Panel members whose feedback is due (the interview's time plus feedbackDueHours has passed) and who have not voted, in panel order. */
export function pendingFeedback(interviews, votes, slaThresholds, now = Date.now()) {
  return feedbackOwed(interviews, votes, slaThresholds, now).map((o) => o.id);
}

/** NH-345: the same list as pendingFeedback, each with the due time of the interview it is owed for. */
export function feedbackOwed(interviews, votes, slaThresholds, now = Date.now()) {
  const people = [];
  for (const iv of interviews ?? []) {
    if (!['SCHEDULED', 'COMPLETED'].includes(iv.status)) continue;
    const due = feedbackDueAt(iv.scheduledAt, slaThresholds);
    if (!due || Date.parse(due) > now) continue;
    const voted = new Set((votes ?? []).filter((v) => v.interviewId === iv.interviewId).map((v) => v.voterId));
    for (const m of iv.panelMemberIds ?? []) if (!voted.has(m)) people.push({ id: m, dueAt: due });
  }
  return people;
}

/** NH-345: the feedback due time of the person the flag title names (RULE-FEEDBACK-001 only), or null. */
export function flagDueAt(ruleId, { interviews, votes, slaThresholds }) {
  if (ruleId !== 'RULE-FEEDBACK-001') return null;
  return feedbackOwed(interviews, votes, slaThresholds)[0]?.dueAt ?? null;
}

/** The rules whose title names a panel member instead of the candidate. */
export const namesAPerson = (ruleId) => ruleId === 'RULE-STRONGNO-001' || ruleId === 'RULE-FEEDBACK-001';

/** The name a rule's title uses in place of the candidate's, or '' when the rule names the candidate (or the person has no name). */
export async function flagPersonName(tenantId, ruleId, { interviews, votes, slaThresholds }) {
  let id;
  if (ruleId === 'RULE-STRONGNO-001') id = (votes ?? []).find((v) => v.rating === 'STRONG_NO')?.voterId;
  else if (ruleId === 'RULE-FEEDBACK-001') id = feedbackOwed(interviews, votes, slaThresholds)[0]?.id;
  if (!id) return null;
  return (await namesOf(tenantId, [id]))[id] ?? '';
}

// NH-363: what a hiring manager who may not decide must not see. A flag is a vote flag when it is one of the two default rules or
// any of its conditions reads a vote result (a company can write its own rule on these). Score numbers are stripped from every tile.
export const VOTE_FLAG_RULES = Object.freeze(['RULE-STRONGNO-001', 'RULE-PANEL-001']);
export const VOTE_SIGNALS = Object.freeze(['STRONG_NO_COUNT', 'PANEL_SPLIT_FLAG', 'PANEL_CONSENSUS', 'EVALUATION_RESULT']);
export const SCORE_SIGNALS = Object.freeze(['FINAL_SCORE', 'CANDIDATE_RISK_SCORE']);

/** True when the rule shows how people voted: either default vote rule, or any condition on a vote-result signal. */
export const showsVotes = (rule) => VOTE_FLAG_RULES.includes(rule?.id) || (rule?.conditions ?? []).some((c) => VOTE_SIGNALS.includes(c?.signal));

/** The tile without any score number: no Score pill and no score signal in why.signals_seen. Other fields unchanged. */
export function withoutScoreNumbers(tile) {
  const seen = tile.why?.signals_seen;
  return {
    ...tile,
    signals: (tile.signals ?? []).filter((s) => s?.label !== 'Score'),
    why: Array.isArray(seen) ? { ...tile.why, signals_seen: seen.filter((s) => !SCORE_SIGNALS.includes(s?.signal)) } : tile.why,
  };
}
