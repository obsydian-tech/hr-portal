/**
 * NH-355: is there an open offer for this candidate? One reader shared by move-candidate.mjs and record-not-hired.mjs.
 *
 *   openOfferOf(tenantId, candidateId) -> { offer_id, state } | null
 *
 * Order: the company's lock row, then the offer row it names, then the candidate's old-shape row. Open = DRAFT, WAITING_APPROVAL,
 * APPROVED or SENT (the new row's state read through mapState). The old row counts only when it has not been moved (no moved_to) and its
 * stored state is one of today's live list. Every read is consistent. A read error is thrown, never read as "no offer".
 * The company comes only from tenantId (the sign-in). Nothing here calls a model.
 */
import { DynamoDBClient, GetItemCommand } from '@aws-sdk/client-dynamodb';
import { marshall, unmarshall } from '@aws-sdk/util-dynamodb';
import { ownsRow, tenantKey } from '../tenant.mjs';
import { mapState } from '../offer-states.mjs';

const db = new DynamoDBClient({});
const STATE = () => process.env.STATE_TABLE_NAME ?? 'talent-flow-state';

const OPEN = ['DRAFT', 'WAITING_APPROVAL', 'APPROVED', 'SENT'];
const OLD_LIVE = ['IN_APPROVAL', 'OFFER_SENT', 'WAITING_APPROVAL', 'APPROVED', 'SENT'];

async function get(key) {
  const got = await db.send(new GetItemCommand({ TableName: STATE(), Key: marshall(key), ConsistentRead: true }));
  return got.Item ? unmarshall(got.Item) : null;
}

export async function openOfferOf(tenantId, candidateId) {
  const lock = await get({ PK: tenantKey(tenantId, 'OFFER_LIVE', candidateId), SK: 'LOCK' });
  if (lock && lock.live_offer_id && ownsRow(lock, tenantId)) {
    const offerId = lock.live_offer_id;
    const offer = await get({ PK: `OFFER#${offerId}`, SK: 'OFFER' });
    let reason = null;
    if (!offer) reason = 'missing';
    else if (!ownsRow(offer, tenantId)) reason = 'other_company';
    else if (offer.candidate_id !== candidateId) reason = 'other_candidate';
    else if (!OPEN.includes(mapState(offer.state))) reason = 'ended';
    if (!reason) return { offer_id: offerId, state: mapState(offer.state) };
    console.warn('openOfferOf: lock ignored', { candidate_id: candidateId, offer_id: offerId, reason });
  }
  const old = await get({ PK: `CANDIDATE#${candidateId}`, SK: 'OFFER' });
  if (old && ownsRow(old, tenantId) && !old.moved_to && OLD_LIVE.includes(old.state)) return { offer_id: null, state: old.state };
  return null;
}
