/**
 * NH-372 (ER-08): PATCH /v1/me/details. An employee changes their own mobile, personal email, home address or emergency contacts.
 * One transaction: the PROFILE guarded by company and version, and one HIST line per changed field. Never anyone else's record.
 */
import { randomUUID } from 'node:crypto';
import { DynamoDBClient, TransactWriteItemsCommand } from '@aws-sdk/client-dynamodb';
import { profileUpdateCommand } from '../shared/people-items.mjs';
import { noStore, CHANGEABLE, FAILED, NOT_FOUND, answerOf, checkChanges, contactsOf, findMe, json, log, readPartition, employeeOnly } from '../shared/my-details.mjs';
import { requireTenant } from '../shared/tenant.mjs';
import { refuseWhilePaused } from '../shared/paused.mjs';

const ddb = new DynamoDBClient({});
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

export const handler = async (event) => {
  const who = employeeOnly(event);
  if (who.refusal) return who.refusal;
  const { tenantId, refusal } = requireTenant(event);
  if (refusal) return noStore(refusal);
  const paused = refuseWhilePaused(event);
  if (paused) return noStore(paused);
  const { claims } = who;
  let body;
  try { body = JSON.parse(event.body ?? ''); } catch { return json(400, { error: 'Unknown field' }); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return json(400, { error: 'Unknown field' });
  const notAllowed = Object.keys(body).filter((k) => k !== 'version' && !CHANGEABLE.includes(k));
  if (notAllowed.length) return json(400, { error: 'NOT_ALLOWED', fields: notAllowed });
  if (!Number.isInteger(body.version) || body.version < 1) return json(400, { error: 'BAD_VALUE', field: 'version' });
  if (!CHANGEABLE.some((k) => k in body)) return json(400, { error: 'Unknown field' });
  const checked = checkChanges(body);
  if (checked.problems) return json(400, { problems: checked.problems });
  const table = process.env.CORE_PEOPLE_TABLE;
  try {
    const me = await findMe(ddb, tenantId, claims.sub);
    if (me.refusal) return me.refusal;
    const read = await readPartition(ddb, tenantId, me.personId);
    if (!read.profile) return json(404, NOT_FOUND);
    const profile = read.profile;
    if (profile.status === 'LEFT' || profile.status === 'WITHDRAWN') return json(409, { error: 'RECORD_CLOSED' });
    if (profile.version !== body.version) return json(409, { error: 'CHANGED', latest: answerOf(read) });

    const changes = {};
    for (const [k, v] of Object.entries(checked.values)) {
      const stored = k === 'emergency_contact' ? contactsOf(profile[k]) : (profile[k] ?? '');
      const wanted = k === 'emergency_contact' ? contactsOf(v) : v;
      if (!same(stored, wanted)) changes[k] = v;
    }
    if (Object.keys(changes).length === 0) return json(200, answerOf(read));

    const name = [claims.given_name, claims.family_name].filter(Boolean).join(' ').trim() || claims.email;
    const at = new Date().toISOString();
    const history = Object.keys(changes).map((f) => ({ hist_id: randomUUID(), field: f, ...(profile[f] !== undefined ? { old: profile[f] } : {}), new: changes[f], changed_by_name: name }));
    const input = { tenant_id: tenantId, person_id: me.personId, origin: 'self', changed_by: claims.sub, changed_at: at };
    try {
      await ddb.send(new TransactWriteItemsCommand(profileUpdateCommand(table, input, { expected_version: body.version, set: changes, history })));
    } catch (err) {
      if (err?.name === 'TransactionCanceledException' && err.CancellationReasons?.[0]?.Code === 'ConditionalCheckFailed') {
        const again = await readPartition(ddb, tenantId, me.personId);
        return json(409, { error: 'CHANGED', latest: again.profile ? answerOf(again) : null });
      }
      throw err;
    }
    log('MY_DETAILS_SAVED', { tenant_id: tenantId, person_id: me.personId, fields: Object.keys(changes), count: Object.keys(changes).length });
    return json(200, answerOf({ ...read, profile: { ...profile, ...changes, version: body.version + 1 } }));
  } catch (err) {
    console.error(JSON.stringify({ level: 'ERROR', message: 'MY_DETAILS_SAVE_FAILED', name: err?.name }));
    return json(500, FAILED);
  }
};
