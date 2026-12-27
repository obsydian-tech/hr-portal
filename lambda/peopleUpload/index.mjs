/**
 * NH-375 (ER-11): upload current staff. POST /v1/people/uploads/check (check a file, save nothing), POST /v1/people/uploads (check again,
 * record the upload and queue the rows in batches of 25) and GET /v1/people/uploads/current. HR only; the company comes from the token only.
 * The rows are saved later by peopleUploadSave, one batch at a time.
 */
import { randomUUID } from 'node:crypto';
import { DynamoDBClient, QueryCommand } from '@aws-sdk/client-dynamodb';
import * as db from '../shared/people-upload-db.mjs';
import { SQSClient, SendMessageCommand } from '@aws-sdk/client-sqs';
import { marshall, unmarshall } from '@aws-sdk/util-dynamodb';
import { hrOnly, json } from '../shared/hr-group.mjs';
import { requireTenant } from '../shared/tenant.mjs';
import { refuseWhilePaused } from '../shared/paused.mjs';
import { companyRows } from '../shared/company-rows.mjs';
import { sastToday } from '../shared/people-values.mjs';
import { BATCH_SIZE, COLUMNS, MAX_ROWS, STUCK_MS, checkFile, currentKey, displayName, messageValues, uploadKey } from '../shared/people-upload.mjs';
import { finishIfDone } from '../shared/people-upload-finish.mjs';

const ddb = new DynamoDBClient({});
const sqs = new SQSClient({});
const log = (message, extra = {}) => console.log(JSON.stringify({ level: 'INFO', message, ...extra }));
const REFUSED = 'Only HR can upload staff';
const MAX_BODY = 2 * 1024 * 1024;
const FIELDS = ['person_id', 'status', 'work_email', 'first_name', 'last_name', 'preferred_name', 'staff_number', 'kind', 'tenant_id'];
const bad = (error = 'BAD_BODY') => json(400, { error });

function readBody(event) {
  const raw = event.isBase64Encoded ? Buffer.from(event.body ?? '', 'base64').toString('utf8') : (event.body ?? '');
  if (Buffer.byteLength(raw, 'utf8') > MAX_BODY) return { refusal: bad('TOO_LARGE') };
  let body;
  try { body = JSON.parse(raw); } catch { return { refusal: bad() }; }
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some((k) => k !== 'rows')) return { refusal: bad() };
  if (!Array.isArray(body.rows)) return { refusal: bad() };
  if (body.rows.length > MAX_ROWS) return { refusal: bad('TOO_MANY_ROWS') };
  const seen = new Set();
  for (const r of body.rows) {
    if (!r || typeof r !== 'object' || Array.isArray(r) || !Number.isInteger(r.row) || r.row < 1) return { refusal: bad() };
    if (seen.has(r.row)) return { refusal: bad() };
    seen.add(r.row);
    for (const [k, v] of Object.entries(r)) {
      if (k === 'row') continue;
      if (!COLUMNS.includes(k) || typeof v !== 'string' || v.length > 300) return { refusal: bad() };
    }
  }
  return { rows: body.rows };
}

async function readPeople(tenantId) {
  const out = [];
  let start;
  do {
    const page = await ddb.send(new QueryCommand({
      TableName: process.env.CORE_PEOPLE_TABLE,
      IndexName: 'by_company',
      KeyConditionExpression: '#t = :t',
      ProjectionExpression: FIELDS.map((_f, i) => `#f${i}`).join(', '),
      ExpressionAttributeNames: { '#t': 'tenant_id', ...Object.fromEntries(FIELDS.map((f, i) => [`#f${i}`, f])) },
      ExpressionAttributeValues: { ':t': { S: tenantId } },
      ...(start ? { ExclusiveStartKey: start } : {}),
    }));
    out.push(...(page.Items ?? []).map((i) => unmarshall(i)));
    start = page.LastEvaluatedKey;
  } while (start);
  return out.filter((r) => r.tenant_id === tenantId && r.kind === 'PROFILE');
}

async function checkAll(tenantId, rows) {
  const people = await readPeople(tenantId);
  const cases = await companyRows(process.env.EMPLOYEES_TABLE, tenantId, { project: ['email'] });
  const onboarding = new Set(cases.map((c) => String(c.email?.S ?? '').trim().toLocaleLowerCase('en')).filter(Boolean));
  const result = checkFile(rows, { people, onboarding, today: sastToday() });
  return { ...result, ready: result.problems.length === 0 && result.file_problems.length === 0 };
}

const problemsBody = (r) => ({ problems: r.problems.slice(0, 200), problems_total: r.problems.length, file_problems: r.file_problems });

async function check(event, tenantId) {
  const body = readBody(event);
  if (body.refusal) return body.refusal;
  const r = await checkAll(tenantId, body.rows);
  log('UPLOAD_CHECKED', { total: body.rows.length, problems: r.problems.length });
  const people = r.rows.slice(0, 50).map((x) => ({
    row: x.row,
    name: displayName({ first_name: x.values.first_name, last_name: x.values.last_name, preferred_name: x.values.preferred_name }),
    email: x.values.email, job_title: x.values.job_title || null, department: x.values.department || null, manager: x.manager?.name ?? null, start_date: x.values.start_date,
  }));
  return json(200, { total: body.rows.length, ready: r.ready, ...problemsBody(r), people });
}

const stopTransaction = (tenantId, uploadId, nowIso) => ({ TransactItems: [
  { Update: { TableName: process.env.CORE_PEOPLE_TABLE, Key: marshall({ pk: uploadKey(tenantId, uploadId), sk: 'UPLOAD' }), ConditionExpression: 'tenant_id = :t', UpdateExpression: 'SET #s = :stopped, finished_at = :now', ExpressionAttributeNames: { '#s': 'status' }, ExpressionAttributeValues: marshall({ ':t': tenantId, ':stopped': 'STOPPED', ':now': nowIso }) } },
  { Update: { TableName: process.env.CORE_PEOPLE_TABLE, Key: marshall({ pk: currentKey(tenantId), sk: 'UPLOAD' }), ConditionExpression: 'upload_id = :u', UpdateExpression: 'SET running = :f', ExpressionAttributeValues: marshall({ ':u': uploadId, ':f': false }) } },
] });

async function readCurrent(tenantId) {
  const cur = await db.get(marshall({ pk: currentKey(tenantId), sk: 'UPLOAD' }));
  return cur.Item ? unmarshall(cur.Item) : null;
}

async function add(event, tenantId, claims) {
  const body = readBody(event);
  if (body.refusal) return body.refusal;
  const r = await checkAll(tenantId, body.rows);
  if (!r.ready) return json(422, problemsBody(r));
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const uploadId = randomUUID();
  const batches = [];
  for (let i = 0; i < r.rows.length; i += BATCH_SIZE) batches.push(r.rows.slice(i, i + BATCH_SIZE));
  const name = ([claims.given_name, claims.family_name].filter(Boolean).join(' ').trim() || String(claims.email ?? '')).slice(0, 200);
  const cutoff = new Date(now - STUCK_MS).toISOString();
  const table = process.env.CORE_PEOPLE_TABLE;
  let stopOld;
  for (let attempt = 0; attempt < 2; attempt++) {
    const cur = await readCurrent(tenantId);
    stopOld = cur && cur.running === true && cur.started_at < cutoff ? cur.upload_id : undefined;
    const items = [
      { Put: { TableName: table, Item: marshall({ pk: uploadKey(tenantId, uploadId), sk: 'UPLOAD', kind: 'UPLOAD', tenant_id: tenantId, upload_id: uploadId, status: 'SAVING', total: r.rows.length, queued_rows: r.rows.length, batches_total: batches.length, saved: 0, failed: 0, failed_rows: [], created_at: nowIso, created_by: String(claims.sub ?? ''), created_by_name: name }), ConditionExpression: 'attribute_not_exists(pk)' } },
      { Put: { TableName: table, Item: marshall({ pk: currentKey(tenantId), sk: 'UPLOAD', kind: 'UPLOAD_CURRENT', tenant_id: tenantId, upload_id: uploadId, running: true, started_at: nowIso }), ConditionExpression: 'attribute_not_exists(pk) OR running = :false OR started_at < :cutoff', ExpressionAttributeValues: marshall({ ':false': false, ':cutoff': cutoff }) } },
      ...(stopOld ? [{ Update: { TableName: table, Key: marshall({ pk: uploadKey(tenantId, stopOld), sk: 'UPLOAD' }), ConditionExpression: '#s = :saving', UpdateExpression: 'SET #s = :stopped, finished_at = :now', ExpressionAttributeNames: { '#s': 'status' }, ExpressionAttributeValues: marshall({ ':saving': 'SAVING', ':stopped': 'STOPPED', ':now': nowIso }) } }] : []),
    ];
    try { await db.transact(items); break; } catch (e) {
      if (e?.name !== 'TransactionCanceledException') throw e;
      const reasons = e.CancellationReasons ?? [];
      const oldFinished = stopOld && reasons[2]?.Code === 'ConditionalCheckFailed' && reasons[1]?.Code !== 'ConditionalCheckFailed';
      if (oldFinished && attempt === 0) continue;
      return json(409, { code: 'UPLOAD_RUNNING' });
    }
  }
  const messages = batches.map((rows, i) => ({
    Id: String(i + 1),
    MessageGroupId: uploadId,
    MessageDeduplicationId: `${uploadId}#${i + 1}`,
    MessageBody: JSON.stringify({ upload_id: uploadId, tenant_id: tenantId, batch: i + 1, rows: rows.map((x) => ({ row: x.row, values: messageValues(x.values), ...(x.manager ? { manager: x.manager } : {}) })) }),
  }));
  let pending = messages;
  for (let tries = 0; tries < 3 && pending.length; tries++) {
    const failed = [];
    for (const m of pending) {
      try {
        await sqs.send(new SendMessageCommand({ QueueUrl: process.env.UPLOAD_QUEUE_URL, MessageBody: m.MessageBody, MessageGroupId: m.MessageGroupId, MessageDeduplicationId: m.MessageDeduplicationId }));
      } catch { failed.push(m); }
    }
    pending = failed;
  }
  const queuedBatches = batches.length - pending.length;
  const queuedRows = batches.slice(0, batches.length).reduce((n, b, i) => (pending.some((p) => p.Id === String(i + 1)) ? n : n + b.length), 0);
  log('UPLOAD_QUEUED', { upload_id: uploadId, total: r.rows.length, batches: queuedBatches });
  if (queuedBatches === 0) {
    await db.transact(stopTransaction(tenantId, uploadId, nowIso).TransactItems);
    return json(503, { error: 'Something went wrong' });
  }
  if (pending.length) {
    await db.update(({ TableName: table, Key: marshall({ pk: uploadKey(tenantId, uploadId), sk: 'UPLOAD' }), UpdateExpression: 'SET batches_total = :n, queued_rows = :q', ExpressionAttributeValues: marshall({ ':n': queuedBatches, ':q': queuedRows }) }));
    await finishIfDone(tenantId, uploadId, new Date().toISOString());
  }
  return json(202, { upload_id: uploadId, total: r.rows.length, queued_rows: queuedRows });
}

async function current(tenantId) {
  const cur = await readCurrent(tenantId);
  if (!cur) return json(200, { upload: null });
  const got = await db.get(marshall({ pk: uploadKey(tenantId, cur.upload_id), sk: 'UPLOAD' }));
  const u = got.Item ? unmarshall(got.Item) : null;
  if (!u || u.tenant_id !== tenantId) return json(200, { upload: null });
  const stuck = u.status === 'SAVING' && Date.now() - Date.parse(u.created_at) > STUCK_MS;
  return json(200, { upload: {
    upload_id: u.upload_id, status: stuck ? 'STOPPED' : u.status, ...(stuck ? { stuck: true } : {}), total: u.total, saved: u.saved ?? 0, failed: u.failed ?? 0, failed_rows: u.failed_rows ?? [],
    created_at: u.created_at, created_by_name: u.created_by_name ?? null, finished_at: u.finished_at ?? null,
  } });
}

export async function handler(event) {
  if (hrOnly(event, REFUSED)) return json(403, { error: REFUSED });
  const t = requireTenant(event);
  if (t.refusal) return t.refusal;
  const route = String(event.routeKey ?? '');
  if (route === 'GET /v1/people/uploads/current') {
    try { return await current(t.tenantId); } catch { return json(500, { error: 'Something went wrong' }); }
  }
  if (route !== 'POST /v1/people/uploads/check' && route !== 'POST /v1/people/uploads') return json(404, { error: 'Not found' });
  const paused = refuseWhilePaused(event);
  if (paused) return paused;
  try {
    return route.endsWith('/check') ? await check(event, t.tenantId) : await add(event, t.tenantId, event.requestContext.authorizer.jwt.claims);
  } catch (e) {
    console.warn(JSON.stringify({ message: 'UPLOAD_FAILED', error: e?.name ?? 'Error' }));
    return json(500, { error: 'Something went wrong' });
  }
}
