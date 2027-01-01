/**
 * NH-373 (ER-09): POST /v1/people/{id}/requests/{request_id}/decide. HR (or the owner) approves or declines a waiting request; nobody decides
 * their own. An approval copies the asked-for value onto the record as it is stored (no decrypt, no encrypt), keeps the old one on the request,
 * moves the version and writes history; a decline only closes the request. One transaction.
 */
import { randomUUID } from 'node:crypto';
import { DynamoDBClient, GetItemCommand, TransactWriteItemsCommand } from '@aws-sdk/client-dynamodb';
import { unmarshall } from '@aws-sdk/util-dynamodb';
import { requireTenant } from '../shared/tenant.mjs';
import { refuseWhilePaused } from '../shared/paused.mjs';
import { decideRequestCommand, personKey } from '../shared/people-items.mjs';
import { sastToday } from '../shared/people-values.mjs';
import { bankChecks, kept } from '../shared/bank-guard.mjs';
import { FAILED, SECURE_TYPES, findRequest, forHr, hrOrOwner, isOwnRecord, json, log, nameOf, proofKey } from '../shared/person-requests.mjs';
import { freshPassword } from '../shared/fresh-password.mjs';
import { closeProof } from '../shared/proof-file.mjs';
import { S3Client } from '@aws-sdk/client-s3';

const ddb = new DynamoDBClient({});
const s3 = new S3Client({ region: 'af-south-1' });
const CONTROL = /[\u0000-\u001f\u007f]/;

async function read(table, pk, tenantId, requestId) {
  const get = async (sk) => { const g = await ddb.send(new GetItemCommand({ TableName: table, Key: { pk: { S: pk }, sk: { S: sk } }, ConsistentRead: true })); return g.Item ? unmarshall(g.Item) : null; };
  const profile = await get('PROFILE');
  if (!profile || profile.tenant_id !== tenantId) return null;
  const sec = await get('SECURE');
  const secure = sec && sec.tenant_id === tenantId ? sec : null;
  const r = await findRequest(ddb, table, pk, tenantId, requestId);
  return r ? { profile, secure, r } : null;
}

export const handler = async (event) => {
  const claims = event?.requestContext?.authorizer?.jwt?.claims;
  if (!claims || !hrOrOwner(event)) return json(403, { error: 'Only HR can decide a request' });
  const { tenantId, refusal } = requireTenant(event);
  if (refusal) return { ...refusal, headers: { ...(refusal.headers ?? {}), 'Cache-Control': 'no-store' } };
  const paused = refuseWhilePaused(event);
  if (paused) return { ...paused, headers: { ...(paused.headers ?? {}), 'Cache-Control': 'no-store' } };
  const id = event.pathParameters?.id;
  if (typeof id !== 'string' || !/^[A-Za-z0-9-]{1,64}$/.test(id)) return json(400, { error: 'BAD_ID' });
  const requestId = event.pathParameters?.request_id;
  if (typeof requestId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(requestId)) return json(404, { error: 'Not found' });
  let body;
  try { body = JSON.parse(event.body ?? ''); } catch { return json(400, { error: 'NOT_ALLOWED' }); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return json(400, { error: 'NOT_ALLOWED' });
  const extra = Object.keys(body).filter((k) => !['decision', 'reason', 'version'].includes(k));
  if (extra.length) return json(400, { error: 'NOT_ALLOWED', fields: extra });
  if (!['approve', 'decline'].includes(body.decision)) return json(400, { error: 'NOT_ALLOWED', fields: ['decision'] });
  const table = process.env.CORE_PEOPLE_TABLE;
  const pk = personKey(tenantId, id);
  try {
    const got = await read(table, pk, tenantId, requestId);
    if (!got) return json(404, { error: 'Not found' });
    const { profile, secure, r } = got;
    if (r.request_status !== 'OPEN') return json(409, { error: 'NOT_WAITING' });
    if (isOwnRecord(profile, claims)) return json(403, { error: 'OWN_REQUEST' });
    const approve = body.decision === 'approve';
    if (approve && (profile.status === 'LEFT' || profile.status === 'WITHDRAWN')) return json(409, { error: 'RECORD_CLOSED' });
    if (approve && r.request_type === 'bank_account' && !freshPassword(claims, Date.now())) {
      log('PASSWORD_NEEDED', { tenant_id: tenantId, route: 'POST /v1/people/{id}/requests/{request_id}/decide', person_id: id });
      return json(403, { error: 'PASSWORD_NEEDED' });
    }
    let reason;
    if (!approve) {
      reason = typeof body.reason === 'string' ? body.reason.trim() : '';
      if (reason.length < 1 || reason.length > 500 || CONTROL.test(reason)) return json(400, { problems: { reason: 'Write a reason to decline.' } });
    }
    if (approve && body.version !== profile.version) return json(409, { error: 'CHANGED' });
    const at = new Date().toISOString();
    const name = nameOf(claims);
    const t = r.request_type;
    const decision = { request_id: r.request_id, created_at: r.created_at, request_type: t, decision: approve ? 'APPROVED' : 'DECLINED', decided_by: claims.sub, decided_by_name: name, ...(approve ? {} : { reason }) };
    let live = null;
    if (t === 'bank_account') { live = await bankChecks({ ddb, table, tenantId, personId: id, profile, request: r }); decision.guard_results = kept(live, at); }
    if (approve) {
      decision.effective_from = sastToday();
      decision.expected_version = profile.version;
      const history = [];
      if (SECURE_TYPES.includes(t)) {
        decision.secure = { field: t, value: r.new_value, ...(t === 'bank_account' ? { bank_hash: typeof r.new_bank_hash === 'string' ? r.new_bank_hash : null } : {}) };
        if (secure?.[t]) decision.previous_value = secure[t];
        history.push({ hist_id: randomUUID(), field: t, changed_by_name: name });
      } else if (t === 'legal_name') {
        const first = r.new_value.first_name; const last = r.new_value.last_name;
        decision.profile_set = { first_name: first, last_name: last };
        decision.list = { status: profile.status, first_name: first, last_name: last };
        for (const [f, v] of [['first_name', first], ['last_name', last]]) if (profile[f] !== v) history.push({ hist_id: randomUUID(), field: f, ...(profile[f] !== undefined ? { old: profile[f] } : {}), new: v, changed_by_name: name });
      } else {
        decision.profile_set = { date_of_birth: r.new_value.date };
        history.push({ hist_id: randomUUID(), field: 'date_of_birth', ...(profile.date_of_birth !== undefined ? { old: profile.date_of_birth } : {}), new: r.new_value.date, changed_by_name: name });
      }
      decision.history = history;
    }
    try {
      await ddb.send(new TransactWriteItemsCommand(decideRequestCommand(table, { tenant_id: tenantId, person_id: id, origin: 'hr', changed_by: claims.sub, changed_at: at }, decision)));
    } catch (e) {
      if (e?.name === 'TransactionCanceledException') return json(409, { error: 'CHANGED' });
      throw e;
    }
    if (!approve && typeof r.proof_document_id === 'string' && r.proof_document_id !== '') {
      await closeProof(s3, process.env.UPLOAD_BUCKET, proofKey(tenantId, id, r.proof_document_id), { tenant_id: tenantId, person_id: id, request_id: r.request_id });
    }
    log('REQUEST_DECIDED', { tenant_id: tenantId, person_id: id, request_id: r.request_id, request_type: t, status: decision.decision });
    const after = await read(table, pk, tenantId, requestId);
    return json(200, forHr(after.r, after.profile, after.secure, claims, t === 'bank_account' ? { ...live, kept_at: at } : null));
  } catch (err) {
    console.error(JSON.stringify({ level: 'ERROR', message: 'REQUEST_DECIDE_FAILED', name: err?.name }));
    return json(500, FAILED);
  }
};
