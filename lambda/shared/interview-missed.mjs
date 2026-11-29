// REC-09.4 (NH-314): the one judgement of the "Missed interview" signal, used by the hourly job, the rules engine and the tiles.
// The marker on the candidate's row names the interview and the time it was marked for. The signal holds only while that same
// interview is still booked for that same time, nobody has scored it, and the candidate is still in the process.
// It takes no time limit and no clock: the hourly job tested the limit once, when it wrote the marker (decision D-6).

import { normaliseStage } from './recruitment-stages.mjs';

const SCHEDULED = 'SCHEDULED';
const CLOSED_STAGES = new Set(['HIRED', 'NOT_HIRED']);

/**
 * @param {object} saga       the candidate's SAGA row
 * @param {object[]} interviews the candidate's own INTERVIEW# rows
 * @param {object[]} votes      ALL of the candidate's VOTE# rows (not only those of one interview)
 * @returns {true|null}
 */
export function missedNow(saga, interviews, votes) {
  if (!saga || !saga.interviewMissedId || !saga.interviewMissedSlot) return null;
  if (!saga.tenant_id) return null;
  if (CLOSED_STAGES.has(normaliseStage(saga))) return null;
  const iv = (interviews ?? []).find((r) => r && r.interviewId === saga.interviewMissedId);
  if (!iv) return null;
  if (iv.tenant_id !== saga.tenant_id) return null;
  if (iv.status !== SCHEDULED || iv.scheduledAt !== saga.interviewMissedSlot) return null;
  if ((votes ?? []).some((v) => v && v.interviewId === iv.interviewId)) return null;
  return true;
}
