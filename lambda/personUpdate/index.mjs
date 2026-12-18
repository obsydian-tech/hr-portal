/**
 * NH-371 (ER-07): PATCH /v1/people/{id}. HR edits a section of a person's record: nine fields, one transaction (the PROFILE guarded by its
 * version, one HIST line per changed field). HR only; the company comes from the token only. Never a hidden value, never a delete.
 */
import { randomUUID } from 'node:crypto';
import { DynamoDBClient, GetItemCommand, TransactWriteItemsCommand } from '@aws-sdk/client-dynamodb';
import { unmarshall } from '@aws-sdk/util-dynamodb';
import { hrOnly } from '../shared/hr-group.mjs';
import { rolesOf } from '../shared/roles.mjs';
import { requireTenant } from '../shared/tenant.mjs';
import { refuseWhilePaused } from '../shared/paused.mjs';
import { personKey, profileUpdateCommand } from '../shared/people-items.mjs';
import { EDITABLE, checkEdit, sastToday } from '../shared/people-values.mjs';

const ddb = new DynamoDBClient({});
const HEADERS = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' };
const json = (statusCode, body) => ({ statusCode, headers: HEADERS, body: JSON.stringify(body) });
const log = (message, extra = {}) => console.log(JSON.stringify({ level: 'INFO', message, ...extra }));
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

export const handler = async (event) => {
  const refused = hrOnly(event, 'Only HR can change a record');
  if (refused) return json(403, { error: 'Only HR can change a record' });
  const { tenantId, refusal } = requireTenant(event);
  if (refusal) return refusal;
  const paused = refuseWhilePaused(event);
  if (paused) return paused;
  const claims = event.requestContext.authorizer.jwt.claims;
  const id = event.pathParameters?.id;
  if (typeof id !== 'string' || !/^[A-Za-z0-9-]{1,64}$/.test(id)) return json(400, { error: 'BAD_ID' });
  let body;
  try { body = JSON.parse(event.body ?? ''); } catch { return json(400, { error: 'Unknown field' }); }
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some((k) => k !== 'expected_version' && k !== 'set')) return json(400, { error: 'Unknown field' });
  const set = body.set;
  if (!set || typeof set !== 'object' || Array.isArray(set) || Object.keys(set).length === 0 || Object.keys(set).some((k) => !EDITABLE.includes(k))) return json(400, { error: 'Unknown field' });
  const ev = body.expected_version;
  if (!Number.isInteger(ev) || ev < 1) return json(400, { error: 'BAD_VALUE', field: 'expected_version' });
  const table = process.env.CORE_PEOPLE_TABLE;
  try {
    const got = await ddb.send(new GetItemCommand({ TableName: table, Key: { pk: { S: personKey(tenantId, id) }, sk: { S: 'PROFILE' } }, ConsistentRead: true }));
    if (!got.Item || got.Item.tenant_id?.S !== tenantId) return json(404, { error: 'Not found' });
    const profile = unmarshall(got.Item);
    if (profile.status === 'LEFT' || profile.status === 'WITHDRAWN') return json(409, { error: 'RECORD_CLOSED' });
    const owner = rolesOf(event).roles.includes('admin');
    const mail = String(claims.email ?? '').trim().toLowerCase();
    const verified = claims.email_verified === true || String(claims.email_verified ?? '').toLowerCase() === 'true';
    const mine = (typeof profile.user_sub === 'string' && profile.user_sub !== '' && profile.user_sub === claims.sub)
      || (verified && mail !== '' && String(profile.work_email ?? '').trim().toLowerCase() === mail);
    if (mine && !owner) return json(403, { error: 'OWN_RECORD' });
    const today = sastToday();
    const changes = {};
    for (const f of Object.keys(set)) {
      const c = checkEdit(f, set[f], today);
      if (!c.ok) return json(400, { error: 'BAD_VALUE', field: f });
      if (!same(c.value, profile[f])) changes[f] = c.value;
    }
    if (Object.keys(changes).length === 0) return json(400, { error: 'NOTHING_CHANGED' });
    if (profile.version !== ev) return json(409, { error: 'CHANGED' });
    const name = [claims.given_name, claims.family_name].filter(Boolean).join(' ').trim() || claims.email;
    const at = new Date().toISOString();
    const first = changes.first_name ?? profile.first_name;
    const last = changes.last_name ?? profile.last_name;
    const history = Object.keys(changes).map((f) => ({ hist_id: randomUUID(), field: f, ...(profile[f] !== undefined ? { old: profile[f] } : {}), new: changes[f], changed_by_name: name }));
    const input = { tenant_id: tenantId, person_id: id, origin: 'hr', changed_by: claims.sub, changed_at: at };
    const named = 'first_name' in changes || 'last_name' in changes;
    await ddb.send(new TransactWriteItemsCommand(profileUpdateCommand(table, input, { expected_version: ev, set: changes, history, ...(named ? { list: { status: profile.status, first_name: first, last_name: last } } : {}) })));
    log('PERSON_UPDATED', { tenant_id: tenantId, person_id: id, fields: Object.keys(changes), count: Object.keys(changes).length });
    return json(200, { version: ev + 1, changed: Object.keys(changes) });
  } catch (err) {
    if (err?.name === 'TransactionCanceledException') return json(409, { error: 'CHANGED' });
    console.error(JSON.stringify({ level: 'ERROR', message: 'PERSON_UPDATE_FAILED', name: err?.name }));
    return json(500, { error: 'Something went wrong' });
  }
};
