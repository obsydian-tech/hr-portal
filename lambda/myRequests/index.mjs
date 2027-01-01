/**
 * NH-373 (ER-09): an employee's own change requests. GET /v1/me/requests (the newest 10), POST /v1/me/requests (send one) and
 * POST /v1/me/requests/{request_id}/cancel. The person comes from the sign-in only; nothing names a person or a company.
 */
import { randomUUID } from 'node:crypto';
import { DynamoDBClient, GetItemCommand, QueryCommand, TransactWriteItemsCommand } from '@aws-sdk/client-dynamodb';
import { unmarshall } from '@aws-sdk/util-dynamodb';
import { KMSClient, EncryptCommand } from '@aws-sdk/client-kms';
import { SecretsManagerClient, GetSecretValueCommand } from '@aws-sdk/client-secrets-manager';
import { hashFor } from '../shared/bank-hash.mjs';
import { S3Client, GetObjectCommand } from '@aws-sdk/client-s3';
import { requireTenant } from '../shared/tenant.mjs';
import { refuseWhilePaused } from '../shared/paused.mjs';
import { employeeOnly, findMe, noStore } from '../shared/my-details.mjs';
import { decideRequestCommand, openRequestCommand, personKey } from '../shared/people-items.mjs';
import { ALLOWED_CONTENT_TYPES, parseBody } from '../shared/upload-link.mjs';
import { FAILED, PROOF_ID, REQUEST_TYPES, SECURE_TYPES, checkValue, displayName, findRequest, json, log, mine, nameOf, namesSomeone, proofKey, requestHoldingProof, sameAsNow } from '../shared/person-requests.mjs';
import { BAD_NAME, closeProof, setTag, setTagBack } from '../shared/proof-file.mjs';
import { freshPassword } from '../shared/fresh-password.mjs';
import { contextOf } from '../shared/person-value-key.mjs';

const ddb = new DynamoDBClient({});
const kms = new KMSClient({});
const vault = new SecretsManagerClient({ maxAttempts: 2, requestHandler: { requestTimeout: 2000, connectionTimeout: 2000, throwOnRequestTimeout: true } });
const readKey = async (id) => (await vault.send(new GetSecretValueCommand({ SecretId: id }))).SecretString;
const s3 = new S3Client({ region: 'af-south-1' });
const MAX_PAGES = 5;
const LIST = ['request_id', 'request_type', 'request_status', 'created_at', 'decided_at', 'reason', 'proof_file_name', 'new_value.last4', 'effective_from', 'tenant_id'];

/** A v7 UUID (time first) for the request id. */
function uuid7() {
  const b = Buffer.from(randomUUID().replace(/-/g, ''), 'hex');
  let t = BigInt(Date.now());
  for (let i = 5; i >= 0; i--) { b[i] = Number(t & 0xffn); t >>= 8n; }
  b[6] = 0x70 | (b[6] & 0x0f);
  b[8] = 0x80 | (b[8] & 0x3f);
  const h = b.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

async function list(tenantId, personId) {
  const names = {};
  const projection = LIST.map((p) => p.split('.').map((s) => { names[`#${s}`] = s; return `#${s}`; }).join('.')).join(', ');
  const items = [];
  let start; let pages = 0;
  do {
    const out = await ddb.send(new QueryCommand({
      TableName: process.env.CORE_PEOPLE_TABLE, KeyConditionExpression: 'pk = :pk AND begins_with(sk, :p)', ProjectionExpression: projection, ExpressionAttributeNames: names,
      ExpressionAttributeValues: { ':pk': { S: personKey(tenantId, personId) }, ':p': { S: 'REQ#' } }, ScanIndexForward: false, ConsistentRead: true, ...(start ? { ExclusiveStartKey: start } : {}),
    }));
    pages++;
    items.push(...(out.Items ?? []).map((i) => unmarshall(i)));
    start = out.LastEvaluatedKey;
    if (start && pages >= MAX_PAGES) { log('MY_REQUESTS_CAPPED', { tenant_id: tenantId, person_id: personId }); break; }
  } while (start);
  const own = items.filter((i) => i.tenant_id === tenantId).sort((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0));
  return own.slice(0, 10).map(mine);
}

/**
 * The one write: true when it landed. When DynamoDB cancels it (NH-448): 'condition' when a condition failed and nothing else did, else
 * 'unsure' (a clash with another write at the same instant, or reasons that cannot be read).
 */
async function write(cmd) {
  try {
    await ddb.send(new TransactWriteItemsCommand(cmd));
    return true;
  } catch (e) {
    if (e?.name !== 'TransactionCanceledException') throw e;
    const codes = Array.isArray(e.CancellationReasons) ? e.CancellationReasons.map((r) => r?.Code ?? 'None') : [];
    return codes.length === cmd.TransactItems.length && codes.includes('ConditionalCheckFailed') && codes.every((c) => c === 'None' || c === 'ConditionalCheckFailed') ? 'condition' : 'unsure';
  }
}

async function profileOf(tenantId, personId) {
  const got = await ddb.send(new GetItemCommand({ TableName: process.env.CORE_PEOPLE_TABLE, Key: { pk: { S: personKey(tenantId, personId) }, sk: { S: 'PROFILE' } }, ConsistentRead: true }));
  return got.Item && got.Item.tenant_id?.S === tenantId ? unmarshall(got.Item) : null;
}
const closed = (p) => p.status === 'LEFT' || p.status === 'WITHDRAWN';

export const handler = async (event) => {
  const { claims, refusal: notEmployee } = employeeOnly(event);
  if (notEmployee) return notEmployee;
  const { tenantId, refusal } = requireTenant(event);
  if (refusal) return noStore(refusal);
  const method = event?.requestContext?.http?.method;
  if (method !== 'GET') {
    const paused = refuseWhilePaused(event);
    if (paused) return noStore(paused);
  }
  const route = event?.routeKey ?? '';
  const parsed = parseBody(event);
  if (!parsed.ok) return json(400, { error: 'NOT_ALLOWED', fields: ['body'] });
  const named = namesSomeone(parsed.value) ?? namesSomeone(event.queryStringParameters);
  if (named) return json(400, { error: 'NOT_ALLOWED', fields: [named] });
  const table = process.env.CORE_PEOPLE_TABLE;
  try {
    if (method === 'GET') {
      const me = await findMe(ddb, tenantId, claims.sub);
      if (me.refusal) return me.refusal;
      const requests = await list(tenantId, me.personId);
      log('MY_REQUESTS_READ', { tenant_id: tenantId, person_id: me.personId, count: requests.length });
      return json(200, { requests });
    }
    if (/\/cancel$/.test(route) || /\/cancel$/.test(event?.rawPath ?? '')) {
      const requestId = event.pathParameters?.request_id;
      if (typeof requestId !== 'string' || !/^req_[0-9a-f-]{36}$/.test(requestId)) return json(404, { error: 'Not found' });
      const me = await findMe(ddb, tenantId, claims.sub);
      if (me.refusal) return me.refusal;
      const profile = await profileOf(tenantId, me.personId);
      if (!profile) return json(404, { error: 'Not found' });
      if (closed(profile)) return json(409, { error: 'RECORD_CLOSED' });
      const r = await findRequest(ddb, table, personKey(tenantId, me.personId), tenantId, requestId);
      if (!r) return json(404, { error: 'Not found' });
      if (r.request_status !== 'OPEN') return json(409, { error: 'NOT_WAITING' });
      const at = new Date().toISOString();
      const done = await write(decideRequestCommand(table, { tenant_id: tenantId, person_id: me.personId, origin: 'self', changed_by: claims.sub, changed_at: at }, {
        request_id: r.request_id, created_at: r.created_at, request_type: r.request_type, decision: 'CANCELLED', decided_by: claims.sub, decided_by_name: nameOf(claims),
      }));
      if (done !== true) return json(409, { error: 'NOT_WAITING' });
      if (typeof r.proof_document_id === 'string' && r.proof_document_id !== '') {
        await closeProof(s3, process.env.UPLOAD_BUCKET, proofKey(tenantId, me.personId, r.proof_document_id), { tenant_id: tenantId, person_id: me.personId, request_id: r.request_id });
      }
      log('MY_REQUEST_CANCELLED', { tenant_id: tenantId, person_id: me.personId, request_id: r.request_id, request_type: r.request_type });
      return json(200, { requests: await list(tenantId, me.personId) });
    }
    // Create.
    const body = parsed.value;
    if (!body || typeof body !== 'object' || Array.isArray(body)) return json(400, { error: 'BAD_REQUEST' });
    const extra = Object.keys(body).filter((k) => !['request_type', 'value', 'proof_id', 'file_name'].includes(k));
    if (extra.length) return json(400, { error: 'NOT_ALLOWED', fields: extra });
    const type = body.request_type;
    if (!REQUEST_TYPES.includes(type)) return json(400, { problems: { request_type: 'NOT_VALID' } });
    if (type === 'bank_account' && !freshPassword(claims, Date.now())) {
      log('PASSWORD_NEEDED', { tenant_id: tenantId, route: 'POST /v1/me/requests' });
      return json(403, { error: 'PASSWORD_NEEDED' });
    }
    const checked = checkValue(type, body.value);
    if (!checked.ok) return json(400, { problems: checked.problems });
    if (typeof body.proof_id !== 'string' || !PROOF_ID.test(body.proof_id)) return json(400, { error: 'PROOF_MISSING' });
    if (typeof body.file_name === 'string' && (body.file_name.length > 200 || BAD_NAME.test(body.file_name))) return json(400, { error: 'NOT_ALLOWED', fields: ['file_name'] });
    const me = await findMe(ddb, tenantId, claims.sub);
    if (me.refusal) return me.refusal;
    try {
      // The first byte only: S3 answers the object's whole size in ContentRange and its type. (The permission check reads HeadObject as an
      // s3:HeadObject action IAM does not have, so the file is looked at with a one-byte GetObject on the same key.)
      const head = await s3.send(new GetObjectCommand({ Bucket: process.env.UPLOAD_BUCKET, Key: proofKey(tenantId, me.personId, body.proof_id), Range: 'bytes=0-0' }));
      const size = Number(/\/(\d+)$/.exec(String(head.ContentRange ?? ''))?.[1] ?? head.ContentLength ?? 0);
      head.Body?.destroy?.();
      if (!(size > 0) || !ALLOWED_CONTENT_TYPES.includes(head.ContentType)) return json(400, { error: 'PROOF_MISSING' });
    } catch (e) {
      if (e?.name === 'NoSuchKey' || e?.name === 'NotFound' || e?.name === 'InvalidRange' || e?.$metadata?.httpStatusCode === 404 || e?.$metadata?.httpStatusCode === 416) return json(400, { error: 'PROOF_MISSING' });
      throw e;
    }
    const held = await requestHoldingProof(ddb, table, personKey(tenantId, me.personId), tenantId, body.proof_id);
    if (held) return held.request_status === 'OPEN' && held.request_type === type ? json(409, { error: 'REQUEST_OPEN' }) : json(400, { error: 'PROOF_MISSING' });
    const profile = await profileOf(tenantId, me.personId);
    if (!profile) return json(404, { error: 'Not found' });
    if (closed(profile)) return json(409, { error: 'RECORD_CLOSED' });
    if (sameAsNow(type, checked.value, profile)) return json(400, { error: 'SAME_AS_NOW' });
    const proofAt = proofKey(tenantId, me.personId, body.proof_id);
    const ids = { tenant_id: tenantId, person_id: me.personId };
    // NH-448: give the file back (unused) only when no request holds it; when unsure, leave it on-request.
    const release = async () => {
      let held;
      try { held = await requestHoldingProof(ddb, table, personKey(tenantId, me.personId), tenantId, body.proof_id); } catch { log('PROOF_TAG_KEPT', ids); return; }
      if (held) { log('PROOF_TAG_KEPT', ids); return; }
      await setTagBack(s3, process.env.UPLOAD_BUCKET, proofAt, 'unused', ids);
    };
    await setTag(s3, process.env.UPLOAD_BUCKET, proofAt, 'on-request');
    let outcome;
    try {
      let newValue = checked.value;
      if (SECURE_TYPES.includes(type)) {
        const out = await kms.send(new EncryptCommand({ KeyId: process.env.KMS_KEY_ARN, Plaintext: Buffer.from(checked.plain, 'utf8'), EncryptionContext: contextOf(tenantId, me.personId) }));
        newValue = { ct: Buffer.from(out.CiphertextBlob).toString('base64'), last4: checked.last4 };
      }
      const newHash = type === 'bank_account' ? await hashFor(readKey, tenantId, checked.digits) : null;
      const at = new Date().toISOString();
      const requestId = `req_${uuid7()}`;
      const display = displayName(profile);
      const fileName = typeof body.file_name === 'string' ? body.file_name : '';
      outcome = 'sent';
      outcome = await write(openRequestCommand(table, { tenant_id: tenantId, person_id: me.personId, origin: 'self', changed_by: claims.sub, changed_at: at }, {
        request: { request_id: requestId, request_type: type, created_at: at, request_status: 'OPEN', new_value: newValue, display_name: display, proof_document_id: body.proof_id, ...(fileName ? { proof_file_name: fileName } : {}), ...(newHash ? { new_bank_hash: newHash } : {}) },
      }));
      if (outcome !== true) {
        if (outcome === 'condition') await release(); else log('PROOF_TAG_KEPT', ids);
        return json(409, { error: 'REQUEST_OPEN' });
      }
      log('MY_REQUEST_CREATED', { tenant_id: tenantId, person_id: me.personId, request_id: requestId, request_type: type });
      return json(201, mine({ request_id: requestId, request_type: type, request_status: 'OPEN', created_at: at, proof_file_name: fileName || undefined, new_value: newValue }));
    } catch (e) {
      if (outcome === undefined) await release(); else if (outcome === 'sent') log('PROOF_TAG_KEPT', ids);
      throw e;
    }
  } catch (err) {
    console.error(JSON.stringify({ level: 'ERROR', message: 'MY_REQUESTS_FAILED', name: err?.name }));
    return json(500, FAILED);
  }
};
