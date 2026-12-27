/**
 * NH-375 (ER-11): saves one batch of an upload (up to 25 people), from the upload queue. It trusts nothing in the message but the upload's
 * address: the company, who confirmed it, the day and every row's checks come from the UPLOAD item and the row's own values, and each person
 * is built by newPersonCommand. A retried batch writes the same keys, so it saves each person once and counts once.
 */
import * as db from '../shared/people-upload-db.mjs';
import { marshall, unmarshall } from '@aws-sdk/util-dynamodb';
import { TENANT_ID_PATTERN } from '../shared/tenant.mjs';
import { newPersonCommand, personKey } from '../shared/people-items.mjs';
import { COLUMNS, checkRow, displayName, personIdFor, todayOf, uploadKey } from '../shared/people-upload.mjs';
import { finishIfDone } from '../shared/people-upload-finish.mjs';

const log = (message, extra = {}) => console.log(JSON.stringify({ level: 'INFO', message, ...extra }));
const refuse = (reason) => log('UPLOAD_MESSAGE_REFUSED', { reason });
const KEYS = COLUMNS.filter((c) => c !== 'manager_email');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Everything the message holds that the saver will not use is refused, so a stray key never reaches an item. */
function readMessage(raw) {
  let m;
  try { m = JSON.parse(raw); } catch { return null; }
  if (!m || typeof m !== 'object' || Array.isArray(m)) return null;
  if (typeof m.tenant_id !== 'string' || !TENANT_ID_PATTERN.test(m.tenant_id)) return null;
  if (typeof m.upload_id !== 'string' || !UUID.test(m.upload_id) || !Number.isInteger(m.batch) || m.batch < 1 || !Array.isArray(m.rows)) return null;
  return m;
}

function valuesOf(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  if (Object.keys(v).some((k) => !KEYS.includes(k))) return null;
  const out = {};
  for (const c of COLUMNS) out[c] = c === 'manager_email' ? '' : typeof v[c] === 'string' ? v[c] : '';
  if (Object.values(v).some((x) => typeof x !== 'string')) return null;
  return out;
}

async function managerOf(upload, manager, rowsInMessage) {
  if (!manager || typeof manager !== 'object') return { none: true };
  if (manager.row !== undefined) {
    const other = rowsInMessage.find((r) => r.row === manager.row);
    const name = other
      ? displayName({ first_name: other.values.first_name, last_name: other.values.last_name, preferred_name: other.values.preferred_name })
      : (typeof manager.name === 'string' && manager.name.length >= 1 && manager.name.length <= 201 && !/[\u0000-\u001f\u007f]/.test(manager.name) ? manager.name : null);
    if (!Number.isInteger(manager.row) || manager.row < 1 || !name) return { dropped: true };
    return { manager_id: personIdFor(upload.upload_id, manager.row, upload.created_at), manager_name: name };
  }
  if (typeof manager.person_id === 'string' && /^[A-Za-z0-9-]{1,64}$/.test(manager.person_id)) {
    const got = await db.get(marshall({ pk: personKey(upload.tenant_id, manager.person_id), sk: 'PROFILE' }));
    const p = got.Item ? unmarshall(got.Item) : null;
    if (p && p.kind === 'PROFILE' && p.tenant_id === upload.tenant_id && ['NEW', 'ACTIVE', 'ON_NOTICE'].includes(p.status)) return { manager_id: manager.person_id, manager_name: displayName(p) };
  }
  return { dropped: true };
}

function personInput(upload, row, values, mgr) {
  const v = values;
  const base = { tenant_id: upload.tenant_id, person_id: personIdFor(upload.upload_id, row, upload.created_at), origin: 'upload', changed_by: upload.created_by, changed_at: new Date().toISOString() };
  const profile = { first_name: v.first_name, last_name: v.last_name, status: 'ACTIVE', start_date: v.start_date, work_email: v.email, upload_id: upload.upload_id };
  for (const k of ['preferred_name', 'phone', 'personal_email', 'address', 'staff_number']) if (v[k] !== '') profile[k] = v[k];
  if (v.emergency_name !== '') profile.emergency_contact = [{ name: v.emergency_name, relationship: v.emergency_relationship, phone: v.emergency_phone }];
  const job = { effective_from: v.start_date, seq: 1 };
  for (const k of ['job_title', 'department', 'location', 'work_type']) if (v[k] !== '') job[k] = v[k];
  if (mgr.manager_id) { job.manager_id = mgr.manager_id; job.manager_name = mgr.manager_name; }
  return { input: base, parts: { profile, employment: { start_date: v.start_date, source: 'upload' }, job } };
}

const JUDGED = new Set(['None', 'ConditionalCheckFailed', 'ValidationError']);
/** A cancelled transaction is a row's own fault only when every reason is one we can read; anything else might be throttling. */
const readable = (e) => Array.isArray(e?.CancellationReasons) && e.CancellationReasons.length > 0 && e.CancellationReasons.every((x) => x && typeof x.Code === 'string' && JUDGED.has(x.Code));

async function saveBatch(record) {
  const m = readMessage(record.body);
  if (!m) { refuse('BAD_MESSAGE'); return { dropped: true }; }
  const got = await db.get(marshall({ pk: uploadKey(m.tenant_id, m.upload_id), sk: 'UPLOAD' }));
  const upload = got.Item ? unmarshall(got.Item) : null;
  if (!upload || upload.kind !== 'UPLOAD' || upload.tenant_id !== m.tenant_id || upload.upload_id !== m.upload_id) { refuse('NO_UPLOAD'); return { dropped: true }; }
  if (upload.status !== 'SAVING') { refuse('NOT_SAVING'); return { dropped: true }; }
  const today = todayOf(upload.created_at);
  const rows = m.rows.map((r) => ({ row: r?.row, values: valuesOf(r?.values), manager: r?.manager })).filter((r) => Number.isInteger(r.row));
  let saved = 0; let dropped = 0;
  const failed = [];
  for (const r of rows) {
    if (!r.values) { failed.push(r.row); continue; }
    const norm = checkRow(r.values, today);
    if (norm.problems.length || norm.values.email !== r.values.email || norm.values.start_date !== r.values.start_date) { failed.push(r.row); continue; }
    const mgr = await managerOf(upload, r.manager, rows.filter((x) => x.values).map((x) => ({ row: x.row, values: x.values })));
    if (mgr.dropped) dropped++;
    try {
      const { input, parts } = personInput(upload, r.row, norm.values, mgr);
      await db.transact(newPersonCommand(process.env.CORE_PEOPLE_TABLE, input, parts).TransactItems);
      saved++;
    } catch (e) {
      if (e?.name === 'TransactionCanceledException' || e?.name === 'ValidationException' || /^people-items:/.test(String(e?.message))) {
        if (e?.name === 'TransactionCanceledException' && !readable(e)) throw e;
        // Already saved by this very upload (a retry)? Then it counts as saved.
        const have = await db.get(marshall({ pk: personKey(upload.tenant_id, personIdFor(upload.upload_id, r.row, upload.created_at)), sk: 'PROFILE' }));
        if (have.Item && unmarshall(have.Item).upload_id === upload.upload_id) saved++; else failed.push(r.row);
      } else throw e;
    }
  }
  try {
    await db.update(({
      TableName: process.env.CORE_PEOPLE_TABLE,
      Key: marshall({ pk: uploadKey(upload.tenant_id, upload.upload_id), sk: 'UPLOAD' }),
      ConditionExpression: 'NOT contains(done_batches, :batch)',
      UpdateExpression: 'ADD saved :n, failed :f, done_batches :b SET failed_rows = list_append(if_not_exists(failed_rows, :none), :rows)',
      ExpressionAttributeValues: { ':n': { N: String(saved) }, ':f': { N: String(failed.length) }, ':b': { NS: [String(m.batch)] }, ':batch': { N: String(m.batch) }, ':none': { L: [] }, ':rows': { L: failed.slice(0, Math.max(0, 100 - (upload.failed_rows?.length ?? 0))).map((n) => ({ N: String(n) })) } },
    }));
    log('UPLOAD_BATCH_SAVED', { upload_id: upload.upload_id, batch: m.batch, saved, failed: failed.length, manager_dropped: dropped });
  } catch (e) {
    if (e?.name !== 'ConditionalCheckFailedException') throw e;
  }
  await finishIfDone(upload.tenant_id, upload.upload_id, new Date().toISOString());
  return { saved };
}

export async function handler(event) {
  const batchItemFailures = [];
  for (const record of event?.Records ?? []) {
    try { await saveBatch(record); } catch (e) {
      console.warn(JSON.stringify({ message: 'UPLOAD_BATCH_FAILED', error: e?.name ?? 'Error' }));
      batchItemFailures.push({ itemIdentifier: record.messageId });
    }
  }
  return { batchItemFailures };
}
