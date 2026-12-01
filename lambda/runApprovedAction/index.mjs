/**
 * REC-10: runApprovedAction
 *
 * Runs one approved Recruitment proposal, as the person who approved it. There is no API route: only approveAgentAction's role may
 * invoke this function, once, right after it has claimed the row (PENDING_APPROVAL -> APPROVED, run_status RUNNING).
 *
 * Event: { action_id, tenant_id, claims }. `claims` is a copy of the approver's own verified sign-in claims, which approveAgentAction
 * took from the request's authorizer and from nothing else. This function trusts only that copy, and only after the checks below.
 *
 * Order, and nothing is skipped:
 *   1. read the row (GetItem, ownsItem on the company in the event), else NOT_FOUND
 *   2. the row is claimed for this caller: status APPROVED, run_status RUNNING, approved_by equal to the claims' email, else NOT_CLAIMED
 *   3. the stand-in event { requestContext.authorizer.jwt.claims } goes through the checks the type's HTTP handler runs, imported from
 *      where they live: hr_staff, the Recruiter role, requireTenant (must be the row's company), requireModule('recruitment'), callerId
 *   4. the stored fields fit the type's schema again (INVALID_PROPOSAL)
 *   5. for a move, Not hired or offer: the candidate is still in the stage the proposal was made in (STALE)
 *   6. the same core the screen runs, with ctx = { tenantId, personId: callerId(event), event }
 *
 * The answer is a code, never a sentence and never an exception's words: { run_status: 'RAN' | 'REFUSED' | 'FAILED', error_code?, result_ref? }.
 * This function never throws, never writes the proposal row (approveAgentAction does), never retries, and calls no model.
 */
import { DynamoDBClient, GetItemCommand } from '@aws-sdk/client-dynamodb';
import { marshall, unmarshall } from '@aws-sdk/util-dynamodb';
import { ownsItem, ownsRow, requireTenant } from '../shared/tenant.mjs';
import { requireModule } from '../shared/modules.mjs';
import { hrOnly } from '../shared/hr-group.mjs';
import { requireRecruiter, callerId } from '../shared/recruitment-access.mjs';
import { normaliseStage } from '../shared/recruitment-stages.mjs';
import { paramsFit } from '../shared/proposals.mjs';
import { moveCandidate } from '../shared/recruitment-actions/move-candidate.mjs';
import { recordNotHired } from '../shared/recruitment-actions/record-not-hired.mjs';
import { createOffer, nameOf } from '../shared/recruitment-actions/offers.mjs';
import { addCandidate } from '../shared/recruitment-actions/add-candidate.mjs';

const db = new DynamoDBClient({ region: process.env.AWS_REGION ?? 'af-south-1' });
const PENDING = () => process.env.PENDING_ACTIONS_TABLE ?? 'naleko-pending-actions';
const STATE = () => process.env.STATE_TABLE_NAME ?? 'talent-flow-state';

const refused = (error_code) => ({ run_status: 'REFUSED', error_code });
const failed = () => ({ run_status: 'FAILED', error_code: 'RUN_FAILED' });
/** A refusal a handler check gave (403 and the like) as a code. */
const codeOfStatus = (statusCode) => (statusCode === 404 ? 'NOT_FOUND' : 'NOT_ALLOWED');

/** The types that move or decide on a candidate who must still be where the proposal found them. */
const NEEDS_SAME_STAGE = new Set(['MOVE_STAGE', 'NOT_HIRED', 'DRAFT_OFFER']);

async function rowOf(actionId, tenantId) {
  const got = await db.send(new GetItemCommand({ TableName: PENDING(), Key: marshall({ actionId }), ConsistentRead: true }));
  return ownsItem(got.Item, tenantId) ? unmarshall(got.Item) : null;
}

/** The code a core's answer maps to: 200 and 201 ran; 403 and 404 are refusals; 400 and 409 carry the core's own code. */
function endOf(answer, resultRef) {
  const status = Number(answer?.statusCode);
  if (status === 200 || status === 201) return { run_status: 'RAN', result_ref: resultRef(answer) };
  if (status === 403) return refused('NOT_ALLOWED');
  if (status === 404) return refused('NOT_FOUND');
  if (status === 400 || status === 409) {
    let code;
    try { code = JSON.parse(answer.body ?? 'null')?.code; } catch { code = undefined; }
    return refused(typeof code === 'string' && /^[A-Z][A-Z0-9_]{1,40}$/.test(code) ? code : 'INVALID');
  }
  return failed();
}

const bodyOf = (answer) => { try { return JSON.parse(answer?.body ?? 'null') ?? {}; } catch { return {}; } };

export const handler = async (payload) => {
  try {
    const actionId = payload?.action_id;
    const claims = payload?.claims;
    if (typeof actionId !== 'string' || actionId === '' || typeof payload?.tenant_id !== 'string' || !claims || typeof claims !== 'object' || Array.isArray(claims)) {
      return refused('NOT_CLAIMED');
    }
    const row = await rowOf(actionId, payload.tenant_id);
    if (!row) return refused('NOT_FOUND');
    if (row.status !== 'APPROVED' || row.run_status !== 'RUNNING' || typeof claims.email !== 'string' || claims.email === '' || row.approved_by !== claims.email) {
      return refused('NOT_CLAIMED');
    }

    // The stand-in event: a full copy of the approver's claims, unchanged, where the helpers read them.
    const event = { requestContext: { authorizer: { jwt: { claims: { ...claims } } } } };
    if (hrOnly(event, 'Forbidden')) return refused('NOT_ALLOWED');
    const notRecruiter = requireRecruiter(event);
    if (notRecruiter) return refused('NOT_ALLOWED');
    const { tenantId, refusal } = requireTenant(event);
    if (refusal || tenantId !== row.tenant_id) return refused('NOT_ALLOWED');
    const moduleOff = await requireModule(event, 'recruitment');
    if (moduleOff) return refused(codeOfStatus(moduleOff.statusCode));
    const personId = callerId(event);
    if (!personId) return refused('NOT_ALLOWED');

    const { type, params } = row;
    if (!paramsFit(type, params)) return refused('INVALID_PROPOSAL');

    if (NEEDS_SAME_STAGE.has(type)) {
      const got = await db.send(new GetItemCommand({ TableName: STATE(), Key: marshall({ PK: `CANDIDATE#${params.candidate_id}`, SK: 'SAGA' }), ConsistentRead: true }));
      const saga = got.Item ? unmarshall(got.Item) : null;
      if (!saga || !ownsRow(saga, tenantId)) return refused('NOT_FOUND');
      if (typeof row.expected !== 'string' || normaliseStage(saga) !== row.expected) return refused('STALE');
    }

    const ctx = { tenantId, personId, event };
    switch (type) {
      case 'MOVE_STAGE':
        return endOf(await moveCandidate(ctx, { candidateId: params.candidate_id, to: params.to, reason: params.reason }), () => ({ kind: 'CANDIDATE', id: params.candidate_id }));
      case 'NOT_HIRED':
        return endOf(await recordNotHired(ctx, { candidateId: params.candidate_id, reason: params.reason, note: params.note, idempotencyKey: actionId }), () => ({ kind: 'CANDIDATE', id: params.candidate_id }));
      case 'DRAFT_OFFER':
        return endOf(await createOffer({ ...ctx, personName: nameOf(event) }, params), (a) => ({ kind: 'OFFER', id: bodyOf(a).offer_id }));
      case 'ADD_CANDIDATE':
        return endOf(await addCandidate(ctx, { body: params, headerKey: actionId }), (a) => ({ kind: 'CANDIDATE', id: bodyOf(a).candidateId }));
      default:
        return refused('INVALID_PROPOSAL');
    }
  } catch (err) {
    console.error(JSON.stringify({ event: 'run_approved_action_failed', errorName: err?.name ?? 'Error' }));
    return failed();
  }
};
