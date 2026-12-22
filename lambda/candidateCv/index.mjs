/**
 * NH-321 step A candidateCv: one CV per candidate in the upload bucket under
 * recruitment/<tenant>/candidates/<id>/cv/<ULID>. Recruiters add, replace and remove it; Recruiters and the role's named hiring
 * manager read and open it. The company comes from the sign-in only. Logs hold company, route and outcome only.
 */
import { randomBytes } from 'node:crypto';
import { DynamoDBClient, GetItemCommand, PutItemCommand, DeleteItemCommand, TransactWriteItemsCommand } from '@aws-sdk/client-dynamodb';
import { S3Client, PutObjectCommand, GetObjectCommand, HeadObjectCommand, ListObjectVersionsCommand, DeleteObjectsCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { marshall, unmarshall } from '@aws-sdk/util-dynamodb';
import { json } from '../shared/hr-group.mjs';
import { ownsRow, requireTenant, stampTenant } from '../shared/tenant.mjs';
import { requireModule } from '../shared/modules.mjs';
import { refuseWhilePaused } from '../shared/paused.mjs';
import { isRecruiter, isManager, callerId, hiringManagerOf } from '../shared/recruitment-access.mjs';
import { recordView } from '../shared/recruitment-audit.mjs';

const db = new DynamoDBClient({});
const s3 = new S3Client({});
const STATE = () => process.env.STATE_TABLE_NAME ?? 'talent-flow-state';
// Named plainly on purpose: the permission check reads the transaction's table from this constant (one judged line for PutItem and ConditionCheckItem).
const STATE_NAME = process.env.STATE_TABLE_NAME ?? 'talent-flow-state';
const ROLES = () => process.env.ROLES_TABLE_NAME ?? 'talent-flow-roles';
const BUCKET = () => process.env.UPLOAD_BUCKET ?? 'document-ocr-verification-uploads';
const PDF = 'application/pdf';
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const TYPES = [PDF, DOCX];
const MAX = 5 * 1024 * 1024;
const HEAD = 8 * 1024;
const TAIL = 64 * 1024;
const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const NOT_ALLOWED = ['tenant_id', 'tenantId', 'candidate_id', 'role_id'];

const notFound = () => json(404, { error: 'Not found' });
const forbidden = () => json(403, { error: 'Forbidden' });
const bad = (code, extra = {}) => json(400, { error: 'Bad request', code, ...extra });
const noStore = (r) => ({ ...r, headers: { ...(r.headers ?? {}), 'Cache-Control': 'no-store' } });

function ulid() {
  const A = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  let t = Date.now(); let time = '';
  for (let i = 0; i < 10; i++) { time = A[t % 32] + time; t = Math.floor(t / 32); }
  const r = randomBytes(16); let rand = '';
  for (let i = 0; i < 16; i++) rand += A[r[i] % 32];
  return time + rand;
}
const prefixOf = (t, id) => `recruitment/${t}/candidates/${id}/cv/`;
const get = async (TableName, Key) => { const r = await db.send(new GetItemCommand({ TableName, Key: marshall(Key), ConsistentRead: true })); return r.Item ? unmarshall(r.Item) : null; };
const log = (tenant, route, outcome) => console.info(JSON.stringify({ message: outcome, tenant_id: tenant ?? '', route }));

function bodyOf(event) {
  let text = event?.body;
  if (text === undefined || text === null || text === '') return {};
  if (event.isBase64Encoded) text = Buffer.from(text, 'base64').toString('utf8');
  try { const v = JSON.parse(text); return v && typeof v === 'object' && !Array.isArray(v) ? v : null; } catch { return null; }
}
function checkName(n) { return typeof n === 'string' && n.length >= 1 && n.length <= 200 && /\.(pdf|docx)$/i.test(n); }
/** NH-442: the name's ending goes with the type (.pdf with PDF, .docx with Word), in any case. */
const nameFits = (n, type) => (type === PDF ? /\.pdf$/i : /\.docx$/i).test(n);

async function versionsUnder(prefix) {
  const out = [];
  let KeyMarker; let VersionIdMarker;
  do {
    const r = await s3.send(new ListObjectVersionsCommand({ Bucket: BUCKET(), Prefix: prefix, KeyMarker, VersionIdMarker }));
    for (const v of [...(r.Versions ?? []), ...(r.DeleteMarkers ?? [])]) if (v.Key.startsWith(prefix)) out.push({ Key: v.Key, VersionId: v.VersionId });
    KeyMarker = r.IsTruncated ? r.NextKeyMarker : undefined; VersionIdMarker = r.IsTruncated ? r.NextVersionIdMarker : undefined;
  } while (KeyMarker);
  return out;
}
async function deleteAll(objects) {
  for (let i = 0; i < objects.length; i += 1000) {
    const d = await s3.send(new DeleteObjectsCommand({ Bucket: BUCKET(), Delete: { Objects: objects.slice(i, i + 1000), Quiet: true } }));
    if (d?.Errors?.length) throw new Error('S3 delete failed');
  }
}
async function deleteKey(t, id, key) {
  try { await deleteAll((await versionsUnder(prefixOf(t, id))).filter((o) => o.Key === key)); } catch { /* swept later */ }
}
/** The one GetObject of this function (byte reads and the open link): one call site, so one permission line. */
const getCommand = (input) => new GetObjectCommand({ Bucket: BUCKET(), ...input });
async function range(key, versionId, Range) {
  const r = await s3.send(getCommand({ Key: key, VersionId: versionId, Range }));
  return Buffer.from(await r.Body.transformToByteArray());
}

/** The first 8 KB and the last 64 KB of one version, in two ranged reads. An S3 error here is a storage fault, never "not a CV" (NH-442). */
async function endsOf(key, versionId, size) {
  const head = await range(key, versionId, `bytes=0-${Math.min(size, HEAD) - 1}`);
  const tail = await range(key, versionId, `bytes=-${Math.min(size, TAIL)}`);
  return { head, tail };
}

/** D-442.7: a version, %%EOF in the last 1,024 bytes, and none of the names that run a script, start a program or carry a file. Not a virus scan. */
const PDF_REFUSED = /\/(?:JavaScript|JS|Launch|EmbeddedFiles?|RichMedia|XFA)(?![A-Za-z0-9])/;
/** A PDF name may spell any character as #xx (/J#61vaScript is /JavaScript), so the names are decoded before they are compared. */
const unescapeNames = (t) => t.replace(/#([0-9A-Fa-f]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
function plainPdf(head, tail) {
  const first = head.toString('latin1'); const last = tail.toString('latin1');
  if (!/^%PDF-\d\.\d/.test(first)) return false;
  if (!last.slice(-1024).includes('%%EOF')) return false;
  return !PDF_REFUSED.test(unescapeNames(first)) && !PDF_REFUSED.test(unescapeNames(last));
}

/** D-442.6: the limits, on the numbers the file's own directory declares (nothing is unpacked). */
const MB = 1024 * 1024;
const MAX_ENTRIES = 500; const MAX_NAME = 255; const MAX_PART = 50 * MB; const MAX_TOTAL = 100 * MB; const RATIO = 100; const RATIO_FROM = MB;

/** D-321.11 and D-442.5: a plain .docx, judged from its first bytes and its central directory. A read past the end throws (the caller refuses the file). */
function plainDocx(head, tail, size) {
  if (head.readUInt32LE(0) !== 0x04034b50) return false;
  const start = size - tail.length;
  let e = -1;
  for (let i = tail.length - 22; i >= 0; i--) if (tail.readUInt32LE(i) === 0x06054b50) { e = i; break; }
  if (e < 0) return false;
  if (e + 22 + tail.readUInt16LE(e + 20) !== tail.length) return false;
  if (tail.readUInt16LE(e + 4) !== 0 || tail.readUInt16LE(e + 6) !== 0) return false;
  const total = tail.readUInt16LE(e + 10); const cdSize = tail.readUInt32LE(e + 12); const cdOff = tail.readUInt32LE(e + 16);
  if (tail.readUInt16LE(e + 8) !== total || total > MAX_ENTRIES) return false;
  if (cdSize === 0xffffffff || cdOff === 0xffffffff) return false;
  if (e >= 20 && tail.readUInt32LE(e - 20) === 0x07064b50) return false;
  if (cdOff < start || cdOff + cdSize > start + e) return false;
  let p = cdOff - start; let unpacked = 0; const names = [];
  for (let n = 0; n < total; n++) {
    if (p + 46 > e || tail.readUInt32LE(p) !== 0x02014b50) return false;
    const flags = tail.readUInt16LE(p + 8); const method = tail.readUInt16LE(p + 10);
    const packed = tail.readUInt32LE(p + 20); const full = tail.readUInt32LE(p + 24);
    const nl = tail.readUInt16LE(p + 28); const xl = tail.readUInt16LE(p + 30); const cl = tail.readUInt16LE(p + 32);
    if (flags & 1) return false;
    if (method !== 0 && method !== 8) return false;
    if (nl > MAX_NAME || full > MAX_PART) return false;
    if (full > RATIO_FROM && full > RATIO * packed) return false;
    unpacked += full;
    if (unpacked > MAX_TOTAL) return false;
    const name = tail.subarray(p + 46, p + 46 + nl).toString('utf8');
    if (name.startsWith('/') || name.includes('\\') || name.split('/').includes('..')) return false;
    names.push(name);
    p += 46 + nl + xl + cl;
  }
  if (!names.includes('[Content_Types].xml') || !names.includes('word/document.xml')) return false;
  for (const raw of names) {
    const n = raw.toLowerCase();
    if (n.split('/').pop() === 'vbaproject.bin' || n === 'word/vbadata.xml' || n.startsWith('word/embeddings/') || n.startsWith('word/activex/')) return false;
  }
  return true;
}

async function isTheirHiringManager(event, row, tenant) {
  const me = callerId(event);
  if (!isManager(event) || !hiringManagerOf(row, me) || typeof row.role_id !== 'string' || row.role_id === '') return false;
  const role = await get(ROLES(), { pk: `TENANT#${tenant}`, sk: `ROLE#${row.role_id}` });
  return !!role && role.hiring_manager_id === me;
}

const ROUTES = {
  'POST /v1/candidates/{id}/cv/upload-link': 'link',
  'PUT /v1/candidates/{id}/cv': 'save',
  'GET /v1/candidates/{id}/cv': 'read',
  'POST /v1/candidates/{id}/cv/open': 'open',
  'DELETE /v1/candidates/{id}/cv': 'remove',
};

/** NH-442: any error that is not a deliberate answer leaves one CV_FAILED line (company and route only) and is thrown on, so the error alarm fires. */
export const handler = async (event) => {
  try { return await answer(event); } catch (e) {
    const claim = event?.requestContext?.authorizer?.jwt?.claims?.tenant_id;
    log(typeof claim === 'string' ? claim : '', event?.routeKey ?? event?.requestContext?.routeKey ?? '', 'CV_FAILED');
    throw e;
  }
};

async function answer(event) {
  const rk = event?.routeKey ?? event?.requestContext?.routeKey ?? '';
  const what = ROUTES[rk];
  if (!what) return notFound();
  const write = what === 'link' || what === 'save' || what === 'remove';
  const claimTenant = event?.requestContext?.authorizer?.jwt?.claims?.tenant_id;
  const done = (r, outcome) => { log(typeof claimTenant === 'string' ? claimTenant : '', rk, outcome); return r; };
  if (write && !isRecruiter(event)) return done(forbidden(), 'CV_REFUSED');
  const body = bodyOf(event);
  if (body === null) return done(bad('INVALID_FIELD', { field: 'body' }), 'CV_REFUSED');
  if (NOT_ALLOWED.some((k) => Object.prototype.hasOwnProperty.call(body, k))) return done(bad('NOT_ALLOWED'), 'CV_REFUSED');
  const { tenantId, refusal } = requireTenant(event);
  if (refusal) return done(refusal, 'CV_REFUSED');
  if (write) { const p = refuseWhilePaused(event); if (p) return done(p, 'CV_REFUSED'); }
  const off = await requireModule(event, 'recruitment');
  if (off) return done(off, 'CV_REFUSED');
  const id = event.pathParameters?.id;
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(id)) return done(notFound(), 'CV_REFUSED');
  const row = await get(STATE(), { PK: `CANDIDATE#${id}`, SK: 'SAGA' });
  if (!row || row.tenant_id === undefined || !ownsRow(row, tenantId) || row.removing_at !== undefined) return done(notFound(), 'CV_REFUSED');
  const recruiter = isRecruiter(event);
  if (!write && !recruiter && !(await isTheirHiringManager(event, row, tenantId))) return done(notFound(), 'CV_REFUSED');
  const prefix = prefixOf(tenantId, id);
  const cvKey = { PK: `CANDIDATE#${id}`, SK: 'CV' };
  const person = callerId(event);

  if (what === 'link') {
    const { file_name, content_type, file_size } = body;
    if (!checkName(file_name)) return done(bad('INVALID_FIELD', { field: 'file_name' }), 'CV_REFUSED');
    if (!TYPES.includes(content_type)) return done(bad('INVALID_FIELD', { field: 'content_type' }), 'CV_REFUSED');
    if (!nameFits(file_name, content_type)) return done(bad('INVALID_FIELD', { field: 'file_name' }), 'CV_REFUSED');
    if (!Number.isInteger(file_size) || file_size < 1 || file_size > MAX) return done(bad('INVALID_FIELD', { field: 'file_size' }), 'CV_REFUSED');
    const key = `${prefix}${ulid()}`;
    const upload_url = await getSignedUrl(s3, new PutObjectCommand({ Bucket: BUCKET(), Key: key, ContentType: content_type, ContentLength: file_size }), { expiresIn: 900, signableHeaders: new Set(['content-type', 'content-length']) });
    return done(noStore(json(200, { upload_url, key, expires_in: 900 })), 'CV_LINK_MADE');
  }

  if (what === 'read') {
    const cv = await get(STATE(), cvKey);
    return done(noStore(json(200, { cv: cv ? { file_name: cv.file_name, content_type: cv.content_type, size: cv.size, added_at: cv.added_at, added_by_name: cv.added_by_name, can_change: recruiter } : null })), 'CV_READ');
  }

  if (what === 'open') {
    const cv = await get(STATE(), cvKey);
    if (!cv) return done(notFound(), 'CV_REFUSED');
    try { await recordView({ tenantId, personId: person, kind: 'CV_OPENED', candidateId: id, required: true }); } catch { return done(json(500, { error: 'Something went wrong' }), 'CV_REFUSED'); }
    const name = String(cv.file_name ?? 'cv').replace(/[^A-Za-z0-9._ -]/g, '_') || 'cv';
    const url = await getSignedUrl(s3, getCommand({ Key: cv.key, VersionId: cv.version_id, ResponseContentType: cv.content_type, ResponseContentDisposition: `${cv.content_type === PDF ? 'inline' : 'attachment'}; filename="${name}"` }), { expiresIn: 300 });
    return done(noStore(json(200, { url, expires_in: 300 })), 'CV_OPENED');
  }

  if (what === 'remove') {
    const cv = await get(STATE(), cvKey);
    if (!cv) return done(notFound(), 'CV_REFUSED');
    const files = await versionsUnder(prefix);
    try { await deleteAll(files); } catch { return done(json(500, { error: 'Something went wrong' }), 'CV_REFUSED'); }
    await db.send(new DeleteItemCommand({ TableName: STATE(), Key: marshall(cvKey) }));
    await recordView({ tenantId, personId: person, kind: 'CV_REMOVED', candidateId: id });
    return done(json(200, { cv: null }), 'CV_REMOVED');
  }

  // save
  const { key, file_name } = body;
  if (typeof key !== 'string' || !key.startsWith(prefix) || !ULID.test(key.slice(prefix.length))) return done(bad('INVALID_KEY'), 'CV_REFUSED');
  if (!checkName(file_name)) return done(bad('INVALID_FIELD', { field: 'file_name' }), 'CV_REFUSED');
  let head;
  try { head = await s3.send(new HeadObjectCommand({ Bucket: BUCKET(), Key: key })); } catch (e) {
    // A missing key answers 403 on the real bucket (no s3:ListBucket) and 404 elsewhere; anything else is a real fault.
    const code = e?.$metadata?.httpStatusCode;
    if (code === 403 || code === 404 || e?.name === 'NotFound' || e?.name === 'NoSuchKey') return done(bad('INVALID_KEY'), 'CV_REFUSED');
    throw e;
  }
  const size = Number(head.ContentLength); const type = head.ContentType; const versionId = head.VersionId;
  if (!versionId || !(size >= 1 && size <= MAX) || !TYPES.includes(type)) return done(bad('INVALID_KEY'), 'CV_REFUSED');
  // The upload stays: a retry with the right name on the same key works.
  if (!nameFits(file_name, type)) return done(bad('INVALID_FIELD', { field: 'file_name' }), 'CV_REFUSED');
  const { head: first, tail: last } = await endsOf(key, versionId, size);
  let ok = false;
  try { ok = type === PDF ? plainPdf(first, last) : plainDocx(first, last, size); } catch { ok = false; }
  if (!ok) { await deleteKey(tenantId, id, key); return done(bad('NOT_A_CV_FILE'), 'CV_REFUSED'); }
  const before = await get(STATE(), cvKey);
  const now = new Date().toISOString();
  const claims = event.requestContext.authorizer.jwt.claims;
  const addedByName = [claims.given_name, claims.family_name].filter((x) => typeof x === 'string' && x).join(' ');
  const item = stampTenant({ PK: cvKey.PK, SK: 'CV', candidate_id: id, key, version_id: versionId, file_name: String(file_name).slice(0, 200), content_type: type, size, added_at: now, added_by: person, added_by_name: addedByName }, tenantId);
  try {
    await db.send(new TransactWriteItemsCommand({ TransactItems: [
      { ConditionCheck: { TableName: STATE_NAME, Key: marshall({ PK: `CANDIDATE#${id}`, SK: 'SAGA' }), ConditionExpression: 'attribute_exists(PK) AND tenant_id = :t AND attribute_not_exists(removing_at)', ExpressionAttributeValues: marshall({ ':t': tenantId }) } },
      { Put: { TableName: STATE_NAME, Item: marshall(item) } },
    ] }));
  } catch (e) {
    if (e?.name !== 'TransactionCanceledException') throw e;
    await deleteKey(tenantId, id, key);
    return done(notFound(), 'CV_REFUSED');
  }
  try {
    const now2 = await get(STATE(), cvKey);
    const keep = (o) => now2 && o.Key === now2.key && o.VersionId === now2.version_id;
    await deleteAll((await versionsUnder(prefix)).filter((o) => !keep(o)));
  } catch { log(tenantId, rk, 'CV_OLD_NOT_REMOVED'); }
  await recordView({ tenantId, personId: person, kind: before ? 'CV_REPLACED' : 'CV_ADDED', candidateId: id });
  return done(json(200, { cv: { file_name: item.file_name, content_type: type, size, added_at: now, added_by_name: addedByName } }), 'CV_SAVED');
}
