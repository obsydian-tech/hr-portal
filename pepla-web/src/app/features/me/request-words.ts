import { formatDate } from '../../ds';
import type { MyRequest, RequestType } from '../../core/people/my-requests.service';

/** NH-373 step C: the words of the employee's request screens (kit, D-373.26 to D-373.29a, W-373.4, W-373.5). */
export const DETAIL: Record<RequestType, string> = { bank_account: 'bank account', legal_name: 'legal name', id_number: 'ID number', tax_number: 'tax number', date_of_birth: 'date of birth' };
export const titleOf = (type: RequestType) => `Your ${DETAIL[type] ?? 'details'} change`;
export const W = {
  cancelAsk: 'Cancel this request?',
  keep: 'Keep it',
  cancel: 'Cancel request',
  view: 'View',
  uploadFailed: 'The file could not be uploaded. Try again.',
  bankOpen: 'You already have a bank account change waiting. Cancel it on My details to send a new one.',
  sendFailed: 'This could not be sent. Your changes are still here. Try again.',
  notFound: "We can't find this request.",
  same: 'This is the same as what we have.',
  proof: 'Upload the proof first.',
  after: ['HR approves or declines it.', 'My details shows "Waiting for HR" at the top until then.'],
};
/** The date in Johannesburg, as the kit writes it ("9 Dec"). */
export const sastDate = (iso: string) => formatDate(new Date(new Date(iso).getTime() + 2 * 3600 * 1000).toISOString().slice(0, 10) + 'T12:00:00');
/** The compact card's line (D-373.26). Declined requests show the card's own "Reason: …". */
export function lineOf(r: MyRequest): string | undefined {
  if (r.status === 'waiting') return r.request_type === 'bank_account'
    ? `Sent ${sastDate(r.created_at ?? '')}. Your pay still goes to your current account until HR approves it.`
    : `Sent ${sastDate(r.created_at ?? '')}. HR will check it.`;
  if (r.status === 'approved') return `Approved ${sastDate(r.decided_at ?? r.created_at ?? '')}.`;
  return undefined;
}
const DAY = 24 * 3600 * 1000;
/** Waiting requests, and those decided in the last 14 days; never cancelled ones. */
export const onMyDetails = (list: MyRequest[], now = Date.now()) =>
  list.filter((r) => r.status === 'waiting' || ((r.status === 'approved' || r.status === 'declined') && !!r.decided_at && now - new Date(r.decided_at).getTime() <= 14 * DAY));
