/**
 * NH-371 (ER-07): POST /v1/people/{id}/job-changes. HR changes a person's job, manager, location, work type and/or pay from a date
 * (today, back-dated up to 3 months, or up to a year ahead). One transaction: the new JOB line, the PAY line, the line before shortened, the
 * PROFILE (version + 1; the job copy only when the new line is the one in force), the HIST lines. Pay is encrypted here. Never a delete.
 */
import { randomUUID } from 'node:crypto';
import { DynamoDBClient, GetItemCommand, QueryCommand, TransactWriteItemsCommand } from '@aws-sdk/client-dynamodb';
import { unmarshall } from '@aws-sdk/util-dynamodb';
import { KMSClient, EncryptCommand } from '@aws-sdk/client-kms';
import { hrOnly } from '../shared/hr-group.mjs';
import { rolesOf } from '../shared/roles.mjs';
import { requireTenant } from '../shared/tenant.mjs';
import { refuseWhilePaused } from '../shared/paused.mjs';
import { personKey, changeJobCommand } from '../shared/people-items.mjs';
import { dayBefore, displayName, isRealDate, sastToday, shiftDate } from '../shared/people-values.mjs';

const ddb = new DynamoDBClient({});
const kms = new KMSClient({});
const HEADERS = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' };
const json = (statusCode, body) => ({ statusCode, headers: HEADERS, body: JSON.stringify(body) });
const log = (message, extra = {}) => console.log(JSON.stringify({ level: 'INFO', message, ...extra }));
const REASONS = ['Promotion', 'Transfer', 'Pay change', 'Other'];
const JOB_KEYS = ['job_title', 'department', 'manager_id', 'location', 'work_type'];
const bad = (field) => json(400, { error: 'BAD_VALUE', field });
const text = (v, max) => (typeof v === 'string' && !/[\u0000-\u001f\u007f]/.test(v) && v.trim().length >= 1 && v.trim().length <= max ? v.trim() : undefined);
const seqOf = (sk) => Number(String(sk).split('#')[2] ?? 1);
const cents = (value) => { const [w, f = ''] = value.split('.'); return `${w.replace(/^0+(?=\d)/, '')}${f.padEnd(2, '0')}`.replace(/^0+(?=\d)/, ''); };
const none = (v) => (v === undefined || v === null || v === '');

async function managerCheck(table, tenantId, personId, managerId) {
  if (managerId === personId) return { problem: 'MANAGER_LOOP' };
  let reads = 0;
  let next = managerId;
  let chosen;
  while (next && reads < 10) {
    reads++;
    const got = await ddb.send(new GetItemCommand({ TableName: table, Key: { pk: { S: personKey(tenantId, next) }, sk: { S: 'PROFILE' } }, ConsistentRead: true }));
    const row = got.Item && got.Item.tenant_id?.S === tenantId ? unmarshall(got.Item) : null;
    if (!row) return chosen ? { row: chosen } : { problem: 'MANAGER_NOT_FOUND' };
    if (!chosen) { chosen = row; if (row.status === 'LEFT' || row.status === 'WITHDRAWN') return { problem: 'MANAGER_NOT_ACTIVE' }; }
    next = row.manager_id;
    if (next === personId) return { problem: 'MANAGER_LOOP' };
  }
  return { row: chosen };
}

export const handler = async (event) => {
  if (hrOnly(event, 'Only HR can change a record')) return json(403, { error: 'Only HR can change a record' });
  const { tenantId, refusal } = requireTenant(event);
  if (refusal) return refusal;
  const paused = refuseWhilePaused(event);
  if (paused) return paused;
  const claims = event.requestContext.authorizer.jwt.claims;
  const id = event.pathParameters?.id;
  if (typeof id !== 'string' || !/^[A-Za-z0-9-]{1,64}$/.test(id)) return json(400, { error: 'BAD_ID' });
  let body;
  try { body = JSON.parse(event.body ?? ''); } catch { return json(400, { error: 'Unknown field' }); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return json(400, { error: 'Unknown field' });
  if (Object.keys(body).some((k) => !['expected_version', 'effective_from', 'reason', 'replace', 'job', 'salary'].includes(k))) return json(400, { error: 'Unknown field' });
  if (!Number.isInteger(body.expected_version) || body.expected_version < 1) return bad('expected_version');
  if ('replace' in body && typeof body.replace !== 'boolean') return bad('replace');
  if (!isRealDate(body.effective_from)) return bad('effective_from');
  if (!REASONS.includes(body.reason)) return bad('reason');
  const given = body.job ?? {};
  if (typeof given !== 'object' || given === null || Array.isArray(given) || Object.keys(given).some((k) => !JOB_KEYS.includes(k))) return json(400, { error: 'Unknown field' });
  const job = {};
  for (const k of Object.keys(given)) {
    const v = given[k];
    if (v === null) { if (k === 'job_title') return bad(k); job[k] = null; continue; }
    const t = text(v, k === 'work_type' ? 60 : k === 'manager_id' ? 64 : 120);
    if (t === undefined || (k === 'manager_id' && !/^[A-Za-z0-9-]{1,64}$/.test(t))) return bad(k);
    job[k] = t;
  }
  let pay;
  if ('salary' in body) {
    const s = body.salary;
    if (!s || typeof s !== 'object' || Array.isArray(s) || Object.keys(s).some((k) => k !== 'currency' && k !== 'amounts')) return json(400, { error: 'Unknown field' });
    if (typeof s.currency !== 'string' || !/^[A-Z]{3}$/.test(s.currency)) return bad('currency');
    const a = s.amounts;
    if (!Array.isArray(a) || a.length < 1 || a.length > 2) return bad('amounts');
    const periods = new Set();
    const figures = {};
    for (const x of a) {
      if (!x || typeof x !== 'object' || Object.keys(x).some((k) => k !== 'period' && k !== 'value')) return bad('amounts');
      if (x.period !== 'month' && x.period !== 'annum') return bad('amounts');
      if (typeof x.value !== 'string' || !/^\d{1,10}(\.\d{1,2})?$/.test(x.value) || !(Number(x.value) > 0)) return bad('amounts');
      if (periods.has(x.period)) return bad('amounts');
      periods.add(x.period); figures[x.period] = cents(x.value);
    }
    pay = { currency: s.currency, figures };
  }
  if (Object.keys(job).length === 0 && !pay) return json(400, { error: 'NOTHING_CHANGED' });
  const table = process.env.CORE_PEOPLE_TABLE;
  const date = body.effective_from;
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
    let ownerYes = mine;
    if (date < shiftDate(today, { months: -3 })) { if (!owner) return json(403, { error: 'NEEDS_OWNER' }); ownerYes = true; }
    if (date > shiftDate(today, { years: 1 })) return json(400, { error: 'TOO_FAR' });

    const items = [];
    let start;
    do {
      const page = await ddb.send(new QueryCommand({ TableName: table, KeyConditionExpression: 'pk = :pk', ExpressionAttributeValues: { ':pk': { S: personKey(tenantId, id) } }, ConsistentRead: true, ...(start ? { ExclusiveStartKey: start } : {}) }));
      items.push(...(page.Items ?? []).map(unmarshall).filter((i) => i.tenant_id === tenantId));
      start = page.LastEvaluatedKey;
    } while (start);
    const lines = items.filter((i) => i.kind === 'JOB').sort((a, b) => (a.effective_from === b.effective_from ? seqOf(a.sk) - seqOf(b.sk) : a.effective_from < b.effective_from ? -1 : 1));
    const pays = items.filter((i) => i.kind === 'PAY');
    const startsFrom = [...lines].reverse().find((l) => l.effective_from <= date);
    if (!startsFrom) return json(400, { error: 'BEFORE_START' });
    const sameJob = lines.filter((l) => l.effective_from === date).pop();
    const samePay = pays.find((p) => p.effective_from === date);
    if ((sameJob || (pay && samePay)) && body.replace !== true) return json(409, { error: 'SAME_DATE', job: !!sameJob, pay: !!(pay && samePay) });
    if (date > today) {
      const fj = lines.find((l) => l.effective_from > today && l.effective_from !== date);
      if (fj) return json(409, { error: 'FUTURE_LINE_EXISTS', line: 'job', effective_from: fj.effective_from });
      const fp = pays.find((p) => p.effective_from > today && p.effective_from !== date);
      if (pay && fp) return json(409, { error: 'FUTURE_LINE_EXISTS', line: 'pay', effective_from: fp.effective_from });
    }
    const base = sameJob ?? startsFrom;
    const next = {};
    for (const k of ['job_title', 'department', 'location', 'work_type']) next[k] = k in job ? job[k] : base[k];
    let managerName = base.manager_name;
    let managerId = base.manager_id;
    if ('manager_id' in job) {
      if (job.manager_id === null) { managerId = undefined; managerName = undefined; } else if (job.manager_id !== base.manager_id) {
        const check = await managerCheck(table, tenantId, id, job.manager_id);
        if (check.problem) return json(400, { error: check.problem });
        managerId = job.manager_id; managerName = displayName(check.row);
      }
    }
    const diffs = [];
    for (const k of ['job_title', 'department', 'location', 'work_type']) if ((next[k] ?? null) !== (base[k] ?? null)) diffs.push({ field: k, old: base[k], new: next[k] ?? null });
    if ((managerId ?? null) !== (base.manager_id ?? null)) diffs.push({ field: 'manager', old: base.manager_name, new: managerName ?? null });
    if (diffs.length === 0 && !pay) return json(400, { error: 'NOTHING_CHANGED' });

    const before = [...lines].reverse().find((l) => l.effective_from < date);
    const after = lines.find((l) => l.effective_from > date);
    const seq = sameJob ? seqOf(sameJob.sk) : 1;
    const jobInput = { effective_from: date, seq, reason: body.reason, ...Object.fromEntries(Object.entries(next).filter(([, v]) => !none(v))), ...(managerId ? { manager_id: managerId, manager_name: managerName } : {}), ...(after ? { effective_to: dayBefore(after.effective_from) } : {}) };
    const others = lines.filter((l) => l !== sameJob);
    const inForce = [...others, { effective_from: date }].filter((l) => l.effective_from <= today).sort((a, b) => (a.effective_from < b.effective_from ? 1 : -1))[0];
    const makeCurrent = inForce ? inForce.effective_from === date : [...others.map((l) => l.effective_from), date].sort()[0] === date;

    let payInput;
    if (pay) {
      const enc = async (digits) => { const out = await kms.send(new EncryptCommand({ KeyId: process.env.KMS_KEY_ARN, Plaintext: Buffer.from(digits, 'utf8') })); return { ct: Buffer.from(out.CiphertextBlob).toString('base64') }; };
      const f = pay.figures;
      const main = f.month !== undefined ? 'month' : 'annum';
      payInput = { effective_from: date, currency: pay.currency, period: main, reason: body.reason, salary: await enc(f[main]), ...(ownerYes ? { approved_by: claims.sub } : {}) };
      if (f.month !== undefined && f.annum !== undefined) { payInput.salary_alt = await enc(f.annum); payInput.period_alt = 'annum'; }
    }
    const name = [claims.given_name, claims.family_name].filter(Boolean).join(' ').trim() || claims.email;
    const history = [...diffs.map((d) => ({ hist_id: randomUUID(), field: d.field, ...(d.old !== undefined ? { old: d.old } : {}), new: d.new, changed_by_name: name })), ...(pay ? [{ hist_id: randomUUID(), field: 'salary', changed_by_name: name }] : [])];
    const input = { tenant_id: tenantId, person_id: id, origin: 'hr', changed_by: claims.sub, changed_at: new Date().toISOString() };
    const shorten = before && before.effective_to !== dayBefore(date) ? { effective_from: before.effective_from, seq: seqOf(before.sk), effective_to: dayBefore(date) } : undefined;
    await ddb.send(new TransactWriteItemsCommand(changeJobCommand(table, input, { expected_version: body.expected_version, job: jobInput, pay: payInput, shorten, replaces: { job: !!sameJob, pay: !!(pay && samePay) }, makeCurrent, history })));
    log('PERSON_JOB_CHANGED', { tenant_id: tenantId, person_id: id, fields: diffs.map((d) => d.field), pay: !!pay, current: makeCurrent });
    return json(200, { version: body.expected_version + 1, effective_from: date, current: makeCurrent });
  } catch (err) {
    if (err?.name === 'TransactionCanceledException') return json(409, { error: 'CHANGED' });
    console.error(JSON.stringify({ level: 'ERROR', message: 'PERSON_JOB_CHANGE_FAILED', name: err?.name }));
    return json(500, { error: 'Something went wrong' });
  }
};
