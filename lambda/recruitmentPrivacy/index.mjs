/**
 * REC-08 (NH-242) recruitmentPrivacy: the CandidateCreated notice (built, off), the daily removal job, and four routes
 * (notice resend, remove-now, removals log, views log). The company always comes from the sign-in or from the stored row, never
 * from the body, query, path or headers. Logs hold no candidate name, address, phone or ids.
 */
import { randomUUID } from 'node:crypto';
import { DynamoDBClient, GetItemCommand, QueryCommand, ScanCommand, PutItemCommand, UpdateItemCommand, DeleteItemCommand } from '@aws-sdk/client-dynamodb';
import { S3Client, ListObjectVersionsCommand, DeleteObjectsCommand } from '@aws-sdk/client-s3';
import { SQSClient, SendMessageCommand } from '@aws-sdk/client-sqs';
import { marshall, unmarshall } from '@aws-sdk/util-dynamodb';
import { json } from '../shared/hr-group.mjs';
import { ownsRow, userIdOf, requireTenant } from '../shared/tenant.mjs';
import { modulesOf, requireModule } from '../shared/modules.mjs';
import { isRecruiter, isAdmin } from '../shared/recruitment-access.mjs';
import { normaliseStage } from '../shared/recruitment-stages.mjs';
import { activeSettings, TEMPLATE_TEXTS } from '../shared/recruitment-settings.mjs';
import { contactOf } from '../shared/people-contacts.mjs';

const db = new DynamoDBClient({});
const s3 = new S3Client({});
const sqs = new SQSClient({});
const STATE = () => process.env.STATE_TABLE_NAME ?? 'talent-flow-state';
const EVENTS = () => process.env.TALENT_FLOW_EVENTS_TABLE ?? 'talent-flow-events';
const REMOVALS = () => process.env.REMOVALS_TABLE_NAME ?? 'recruitment-removals';
const TENANTS = () => process.env.TENANTS_TABLE;
const ROLES = () => process.env.ROLES_TABLE_NAME ?? 'talent-flow-roles';
const IDEM = () => process.env.IDEMPOTENCY_TABLE_NAME ?? 'talent-flow-idempotency-keys';
const CAP = 50;
const DAY = 86400_000;

const notFound = () => json(404, { error: 'Not found' });
const forbidden = () => json(403, { error: 'Forbidden' });
const conflict = (code) => json(409, { error: 'Conflict', code });
const bad = (code) => json(400, { error: 'Bad request', code });

const get = async (Table, Key) => { const r = await db.send(new GetItemCommand({ TableName: Table, Key: marshall(Key), ConsistentRead: true })); return r.Item ? unmarshall(r.Item) : null; };
async function queryAll(input) {
  const out = [];
  let start;
  do {
    const r = await db.send(new QueryCommand({ ...input, ...(start ? { ExclusiveStartKey: start } : {}) }));
    out.push(...(r.Items ?? []).map((i) => unmarshall(i)));
    start = r.LastEvaluatedKey;
  } while (start);
  return out;
}
const del = (Table, Key) => db.send(new DeleteItemCommand({ TableName: Table, Key: marshall(Key) }));
const saga = (id) => get(STATE(), { PK: `CANDIDATE#${id}`, SK: 'SAGA' });

// ------------------------------------------------------------------ the notice

const enabled = () => process.env.CANDIDATE_NOTICE_ENABLED === 'true';
const fill = (t, v) => String(t ?? '').replace(/\{([a-z_]+)\}/g, (_m, k) => (v[k] ?? ''));

async function setNotice(id, notice) {
  await db.send(new UpdateItemCommand({ TableName: STATE(), Key: marshall({ PK: `CANDIDATE#${id}`, SK: 'SAGA' }), UpdateExpression: 'SET notice = :n', ConditionExpression: 'attribute_exists(PK)', ExpressionAttributeValues: marshall({ ':n': notice }) }));
}

async function queueNotice(row, tenant) {
  const id = row.candidateId;
  const n = Number(row.notice?.n ?? 0) + 1;
  const at = new Date().toISOString();
  try {
    const settings = await activeSettings(tenant);
    const tpl = settings?.EMAIL_TEMPLATES?.candidate_notice ?? TEMPLATE_TEXTS.candidate_notice;
    const company = (await get(TENANTS(), { pk: `TENANT#${tenant}`, sk: 'PROFILE' }))?.name ?? '';
    const role = row.role_id ? (await get(ROLES(), { pk: `TENANT#${tenant}`, sk: `ROLE#${row.role_id}` }))?.job_title : undefined;
    const values = { company, role: role ?? row.positionTitle ?? '' };
    const contact = await contactOf(tenant, row.added_by ?? row.created_by);
    await sqs.send(new SendMessageCommand({
      QueueUrl: process.env.NOTIFICATION_QUEUE_URL, MessageGroupId: tenant, MessageDeduplicationId: `notice-${id}-${n}`,
      MessageBody: JSON.stringify({ type: 'CANDIDATE_NOTICE', tenant_id: tenant, candidate_id: id, n, recipientEmail: row.email, subject: fill(tpl.subject, values).replace(/[\r\n]+/g, ' '), text: fill(tpl.body, values), ...(contact?.email ? { reply_to: contact.email } : {}) }),
    }));
    await setNotice(id, { status: 'QUEUED', at, n });
    return true;
  } catch (e) {
    console.error('Notice not queued', { error: e?.name ?? 'Error' });
    await setNotice(id, { status: 'FAILED', at, n });
    return false;
  }
}

async function onCreated(detail) {
  const id = detail?.candidateId;
  if (typeof id !== 'string') return;
  const row = await saga(id);
  if (!row?.tenant_id) return;
  if (!enabled()) { await setNotice(id, { status: 'NOT_SENT_DISABLED', at: new Date().toISOString() }); return; }
  await queueNotice(row, row.tenant_id);
}

// ------------------------------------------------------------------ the removal routine

async function removeCandidate(tenant, row, basis, stage) {
  const id = row.candidateId;
  const counts = { rows: 0, events: 0, files: 0 };
  const offers = (await queryAll({ TableName: STATE(), IndexName: 'GSI2', KeyConditionExpression: 'GSI2PK = :p', FilterExpression: 'candidate_id = :c', ExpressionAttributeValues: marshall({ ':p': `TENANT#${tenant}#OFFER`, ':c': id }) })).map((o) => o.offer_id);
  // NH-321 (0): mark the candidate as being removed before any delete; every CV route answers 404 from now on.
  await db.send(new UpdateItemCommand({ TableName: STATE(), Key: marshall({ PK: `CANDIDATE#${id}`, SK: 'SAGA' }), UpdateExpression: 'SET removing_at = :at', ConditionExpression: 'attribute_exists(PK)', ExpressionAttributeValues: marshall({ ':at': new Date().toISOString() }) }));
  const rows = await queryAll({ TableName: STATE(), KeyConditionExpression: 'PK = :p', ExpressionAttributeValues: marshall({ ':p': `CANDIDATE#${id}` }) });
  // (a) every version under each offer's exact prefix
  for (const o of offers) counts.files += await emptyPrefix(`recruitment/${tenant}/offers/${o}/`);
  // NH-321 (a+): every version under the candidate's own folder (the CV, old versions, unsaved uploads), before any row goes.
  counts.files += await sweepFolder(tenant, id);
  // (b) scoring links
  const links = new Set();
  for (const r of rows) {
    if (String(r.SK).startsWith('INTERVIEW#')) for (const h of [r.guest_link_hash, r.removed_guest_link_hash]) if (h) links.add(h);
    if (String(r.SK).startsWith('SCORING_LINK#')) links.add(String(r.SK).slice('SCORING_LINK#'.length));
  }
  for (const l of links) { await del(STATE(), { PK: `SCORING_LINK#${l}`, SK: 'META' }); counts.rows++; }
  // (c) offers and the lock
  for (const o of offers) { await del(STATE(), { PK: `OFFER#${o}`, SK: 'OFFER' }); counts.rows++; }
  await del(STATE(), { PK: `TENANT#${tenant}#OFFER_LIVE#${id}`, SK: 'LOCK' });
  // (d) events
  for (const e of await queryAll({ TableName: EVENTS(), KeyConditionExpression: 'PK = :p', ExpressionAttributeValues: marshall({ ':p': `CANDIDATE#${id}` }) })) { await del(EVENTS(), { PK: e.PK, SK: e.SK }); counts.events++; }
  // (e) the other rows
  for (const r of rows) if (r.SK !== 'SAGA') { await del(STATE(), { PK: r.PK, SK: r.SK }); counts.rows++; }
  // (f) tombstone
  await db.send(new PutItemCommand({ TableName: STATE(), Item: marshall({ PK: `TENANT#${tenant}#REMOVED`, SK: id, tenant_id: tenant, candidate_id: id, role_id_at_removal: row.role_id ?? null, stage_at_removal: stage, removed_at: new Date().toISOString(), basis }) }));
  // (g) the candidate row, (h) the snapshot
  await del(STATE(), { PK: `CANDIDATE#${id}`, SK: 'SAGA' }); counts.rows++;
  // NH-321 (g+): an upload that landed during the run.
  // A failure here must not stop step (h): the daily re-sweep of tombstoned folders covers it.
  // What it deleted before it failed is counted (emptyPrefix adds to `counts` after each batch).
  try { await sweepFolder(tenant, id, counts); } catch { console.error('Second sweep failed'); }
  await del(STATE(), { PK: `TENANT#${tenant}#SNAP`, SK: `CAND#${id}` }); counts.rows++;
  return counts;
}

/** NH-321: delete every version under recruitment/<tenant>/candidates/<id>/; answers how many versions (not markers) went. */
const sweepFolder = (tenant, id, total) => emptyPrefix(`recruitment/${tenant}/candidates/${id}/`, total);

/** Every version and delete marker under one exact prefix ending in "/"; adds the versions that went to `total.files` after each batch and answers how many. One call site each for the list and the delete. */
async function emptyPrefix(Prefix, total = { files: 0 }) {
  const before = total.files; let KeyMarker; let VersionIdMarker;
  do {
    const r = await s3.send(new ListObjectVersionsCommand({ Bucket: process.env.UPLOAD_BUCKET, Prefix, KeyMarker, VersionIdMarker }));
    const all = [...(r.Versions ?? []), ...(r.DeleteMarkers ?? [])].filter((v) => v.Key.startsWith(Prefix)).map((v) => ({ Key: v.Key, VersionId: v.VersionId }));
    if (all.length) {
      const d = await s3.send(new DeleteObjectsCommand({ Bucket: process.env.UPLOAD_BUCKET, Delete: { Objects: all, Quiet: true } }));
      const kept = new Set((d?.Errors ?? []).map((x) => JSON.stringify([x.Key, x.VersionId])));
      total.files += (r.Versions ?? []).filter((v) => v.Key.startsWith(Prefix) && !kept.has(JSON.stringify([v.Key, v.VersionId]))).length;
      // A batch delete answers 200 even when some keys fail. Stop here so the rows (the only pointer to the prefix) stay and the next run retries.
      if (d?.Errors?.length) throw new Error('S3 delete failed');
    }
    KeyMarker = r.IsTruncated ? r.NextKeyMarker : undefined; VersionIdMarker = r.IsTruncated ? r.NextVersionIdMarker : undefined;
  } while (KeyMarker);
  return total.files - before;
}

/** NH-321: the folders of candidates tombstoned in the last 2 days are swept again (a link signed before the removal lasts 15 minutes). */
async function resweep(tenant) {
  const since = new Date(Date.now() - 2 * DAY).toISOString();
  let tombs = [];
  try { tombs = await queryAll({ TableName: STATE(), KeyConditionExpression: 'PK = :p', FilterExpression: 'removed_at >= :since', ExpressionAttributeValues: marshall({ ':p': `TENANT#${tenant}#REMOVED`, ':since': since }) }); } catch { console.error('Re-sweep failed'); return; }
  for (const t of tombs) if (String(t.removed_at ?? '') >= since && typeof t.SK === 'string') { try { await sweepFolder(tenant, t.SK); } catch { console.error('Re-sweep failed'); } }
}

async function writeLog(tenant, basis, counts, by) {
  const at = new Date().toISOString();
  await db.send(new PutItemCommand({ TableName: REMOVALS(), Item: marshall({ PK: `TENANT#${tenant}`, SK: `${at}#${randomUUID()}`, tenant_id: tenant, at, basis, counts, by }) }));
  return at;
}

async function markFailed(id) {
  console.error('Removal failed');
  try {
    await db.send(new UpdateItemCommand({ TableName: STATE(), Key: marshall({ PK: `CANDIDATE#${id}`, SK: 'SAGA' }), UpdateExpression: 'SET removal_failed_at = :at', ConditionExpression: 'attribute_exists(PK)', ExpressionAttributeValues: marshall({ ':at': new Date().toISOString() }) }));
  } catch { /* gone already */ }
}

async function companyIds() {
  const ids = [];
  let start;
  do {
    const r = await db.send(new ScanCommand({ TableName: TENANTS(), FilterExpression: 'sk = :p', ExpressionAttributeValues: marshall({ ':p': 'PROFILE' }), ProjectionExpression: 'pk', ...(start ? { ExclusiveStartKey: start } : {}) }));
    for (const i of r.Items ?? []) { const pk = unmarshall(i).pk; if (typeof pk === 'string' && pk.startsWith('TENANT#')) ids.push(pk.slice(7)); }
    start = r.LastEvaluatedKey;
  } while (start);
  return ids;
}

async function runJob() {
  const today = new Date().toISOString().slice(0, 10);
  for (const tenant of await companyIds()) {
    try { await runCompany(tenant, today); } catch { console.error('Removal failed'); }
  }
}

async function runCompany(tenant, today) {
  await resweep(tenant);
  if (!(await modulesOf(tenant)).includes('recruitment')) console.info('Module off, removals only');
  const keys = await queryAll({ TableName: STATE(), IndexName: 'remove-on-index', KeyConditionExpression: 'tenant_id = :t AND remove_on <= :d', ExpressionAttributeValues: marshall({ ':t': tenant, ':d': `${today}~` }) });
  const ids = [...new Set(keys.map((k) => String(k.PK)).filter((p) => p.startsWith('CANDIDATE#')).map((p) => p.slice(10)))];
  const counts = { rows: 0, events: 0, files: 0 };
  let removed = 0; let due = 0;
  for (const id of ids) {
    // Re-read the row: the index only says where to look. Company, stage and date are judged again on the row itself.
    const row = await saga(id);
    if (!row || row.tenant_id !== tenant || row.currentStage !== 'NOT_HIRED' || String(row.remove_on ?? '9').slice(0, 10) > today) continue;
    due++;
    if (removed >= CAP) continue;
    const lock = await get(STATE(), { PK: `TENANT#${tenant}#OFFER_LIVE#${id}`, SK: 'LOCK' });
    if (lock?.live_offer_id) { console.info('Offer live, skipped'); continue; }
    try {
      const c = await removeCandidate(tenant, row, 'RETENTION', 'NOT_HIRED');
      for (const k of Object.keys(counts)) counts[k] += c[k];
      removed++;
    } catch { await markFailed(id); }
  }
  if (due > CAP) console.warn('Removal capped', { removed, due });
  if (removed > 0) await writeLog(tenant, 'RETENTION', counts, 'SYSTEM');
}

// ------------------------------------------------------------------ routes

const bodyOf = (event) => { try { return JSON.parse(event.body ?? 'null'); } catch { return undefined; } };

async function route(event) {
  const rk = event.routeKey ?? event.requestContext?.routeKey ?? '';
  const { tenantId, refusal } = requireTenant(event);
  if (refusal) return refusal;
  const off = await requireModule(event, 'recruitment');
  if (off) return off;
  const person = userIdOf(event);
  const id = event.pathParameters?.id;
  if (rk === 'GET /v1/recruitment/removals') {
    if (!isAdmin(event)) return forbidden();
    const items = await queryAll({ TableName: REMOVALS(), KeyConditionExpression: 'PK = :p', ExpressionAttributeValues: marshall({ ':p': `TENANT#${tenantId}` }), ScanIndexForward: false });
    return json(200, { items: items.map((i) => ({ at: i.at, basis: i.basis, counts: i.counts, by: i.by })) });
  }
  if (rk === 'GET /v1/candidates/{id}/views') {
    if (!isAdmin(event)) return forbidden();
    const row = await saga(id);
    const tomb = row ? null : await get(STATE(), { PK: `TENANT#${tenantId}#REMOVED`, SK: String(id) });
    if (!(row && ownsRow(row, tenantId)) && !tomb) return notFound();
    const items = await queryAll({ TableName: STATE(), KeyConditionExpression: 'PK = :p', ExpressionAttributeValues: marshall({ ':p': `TENANT#${tenantId}#VIEWS#${id}` }) });
    return json(200, { items: items.map((i) => ({ person_id: i.person_id, kind: i.kind, at: i.at, offer_id: i.offer_id })) });
  }
  if (rk === 'POST /v1/candidates/{id}/notice/resend') {
    if (!isRecruiter(event)) return forbidden();
    const row = await saga(id);
    if (!row || !ownsRow(row, tenantId)) return notFound();
    if (!enabled()) return conflict('NOTICE_OFF');
    if (['QUEUED', 'SENT'].includes(row.notice?.status) && Date.now() - Date.parse(row.notice.at) < DAY) return conflict('TOO_SOON');
    const ok = await queueNotice(row, tenantId);
    return ok ? json(200, { status: 'QUEUED' }) : json(502, { error: 'Not queued' });
  }
  if (rk === 'POST /v1/candidates/{id}/remove-now') {
    if (!isRecruiter(event)) return forbidden();
    const key = event.headers?.['idempotency-key'] ?? event.headers?.['Idempotency-Key'];
    const idemKey = key ? { idempotencyKey: `TENANT#${tenantId}#REMOVE_NOW#${person}#${id}#${key}` } : null;
    if (idemKey) {
      const seen = await get(IDEM(), idemKey).catch((e) => { console.error('Repeat request not read', { error: e?.name ?? 'Error' }); return null; });
      if (seen?.answer) return JSON.parse(seen.answer);
    }
    const row = await saga(id);
    if (!row || !ownsRow(row, tenantId)) return notFound();
    const body = bodyOf(event);
    if (!body || typeof body !== 'object' || body.confirm_candidate_id !== id) return bad('CONFIRM_MISMATCH');
    // Old stage names (CONTRACT_SIGNING, PRE_BOARDING, ONBOARDING) also mean Hired until the stage move has run.
    if (normaliseStage(row) === 'HIRED') return conflict('HIRED');
    const lock = await get(STATE(), { PK: `TENANT#${tenantId}#OFFER_LIVE#${id}`, SK: 'LOCK' });
    if (lock?.live_offer_id) return conflict('OFFER_LIVE');
    let counts;
    try { counts = await removeCandidate(tenantId, row, 'REQUESTED', 'NOT_HIRED'); } catch { await markFailed(id); return json(500, { error: 'Something went wrong' }); }
    await writeLog(tenantId, 'REQUESTED', counts, person);
    const answer = json(200, { candidateId: id, removed: true });
    if (idemKey) await db.send(new PutItemCommand({ TableName: IDEM(), Item: marshall({ ...idemKey, answer: JSON.stringify(answer), expiresAt: Math.floor(Date.now() / 1000) + 48 * 3600 }) })).catch((e) => { console.error('Repeat request not saved', { error: e?.name ?? 'Error' }); });
    return answer;
  }
  return notFound();
}

export const handler = async (event) => {
  if (event?.requestContext?.http) return route(event);
  if (event?.['detail-type'] === 'CandidateCreated') return onCreated(event.detail);
  if (event?.source === 'aws.events') return runJob();
  return undefined;
};
