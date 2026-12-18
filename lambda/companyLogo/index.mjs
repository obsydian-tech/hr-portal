/**
 * NH-393 (MT-07) step A: the company logo.
 *  POST   /v1/admin/company/logo/upload-link  { contentType, fileSize } -> a signed PUT into the waiting place
 *  POST   /v1/admin/company/logo               { uploadId } -> check, re-draw, store two clean PNGs, point the card at them
 *  DELETE /v1/admin/company/logo               -> remove the card's logo and its two copies
 * Order: the admin role on an ID token (403, no AWS call), then requireTenant (403), then the work. The company only from the sign-in.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { DynamoDBClient, GetItemCommand, TransactWriteItemsCommand } from '@aws-sdk/client-dynamodb';
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { holds } from '../shared/roles.mjs';
import { requireTenant } from '../shared/tenant.mjs';
import { refuseWhilePaused } from '../shared/paused.mjs';
import { ulid } from '../shared/departments.mjs';
import { BOXES, MAX_BYTES, WORDS, checkPicture, redraw, tooBig } from '../shared/logo-picture.mjs';

const dynamo = new DynamoDBClient({});
const s3 = new S3Client({});
const HEADERS = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'private, no-store' };
const answer = (statusCode, body) => ({ statusCode, headers: HEADERS, body: JSON.stringify(body) });
const cardKey = (tenantId) => ({ pk: { S: `TENANT#${tenantId}` }, sk: { S: 'PROFILE' } });
const log = (tenantId, route, result) => console.log(JSON.stringify({ event: 'company_logo', tenant_id: tenantId, route, result }));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const LOGO_ID = /^[0-9a-f]{32}$/;
const TYPES = ['image/png', 'image/jpeg'];
const EXPIRES = 900;

function bodyOf(event) {
  let raw = event?.body;
  if (raw === undefined || raw === null || raw === '') return { ok: true, value: undefined };
  if (event?.isBase64Encoded) raw = Buffer.from(raw, 'base64').toString('utf8');
  try { return { ok: true, value: JSON.parse(raw) }; } catch { return { ok: false }; }
}
const extraKeys = (body, allowed) => Object.keys(body).filter((k) => !allowed.includes(k)).sort();
const logoOf = (tenantId, logoId) => (logoId ? {
  header: `${process.env.LOGO_BASE_URL}/logos/${tenantId}/${logoId}/header.png`,
  large: `${process.env.LOGO_BASE_URL}/logos/${tenantId}/${logoId}/large.png`,
} : null);
const copies = (tenantId, logoId) => ['header', 'large'].map((n) => `logos/${tenantId}/${logoId}/${n}.png`);

async function readCard(tenantId) {
  const r = await dynamo.send(new GetItemCommand({ TableName: process.env.TENANTS_TABLE, Key: cardKey(tenantId), ConsistentRead: true }));
  const c = r.Item;
  if (!c || c.tenant_id?.S !== tenantId) return null;
  return { logoId: c.logo_id?.S ?? null };
}
async function removeCopies(tenantId, logoId) {
  if (!logoId) return;
  for (const key of copies(tenantId, logoId)) {
    try { await s3.send(new DeleteObjectCommand({ Bucket: process.env.LOGO_BUCKET, Key: key })); } catch { /* left over, harmless */ }
  }
}
async function dropWaiting(key) {
  try { await s3.send(new DeleteObjectCommand({ Bucket: process.env.LOGO_WAITING_BUCKET, Key: key })); } catch { /* the bucket expires it */ }
}

/** The card change and one history line, in one transaction. */
async function swap(tenantId, sub, from, to) {
  const at = new Date();
  const iso = at.toISOString();
  const values = { ':tenant': { S: tenantId } };
  let condition = 'attribute_exists(pk) AND tenant_id = :tenant AND ';
  if (from) { condition += 'logo_id = :old'; values[':old'] = { S: from }; } else condition += 'attribute_not_exists(logo_id)';
  let update;
  if (to) { update = 'SET logo_id = :new'; values[':new'] = { S: to }; } else update = 'REMOVE logo_id';
  const v = (x) => (x === null ? { NULL: true } : { S: x });
  await dynamo.send(new TransactWriteItemsCommand({
    TransactItems: [
      { Update: { TableName: process.env.TENANTS_TABLE, Key: cardKey(tenantId), UpdateExpression: update, ConditionExpression: condition, ExpressionAttributeValues: values } },
      {
        Put: {
          TableName: process.env.TENANTS_TABLE,
          Item: {
            pk: { S: `TENANT#${tenantId}` }, sk: { S: `HISTORY#${iso}#${ulid(at.getTime())}` }, tenant_id: { S: tenantId }, kind: { S: 'DETAILS' },
            by: { S: sub }, at: { S: iso }, changes: { L: [{ M: { field: { S: 'logo' }, from: v(from), to: v(to) } }] },
          },
          ConditionExpression: 'attribute_not_exists(pk)',
        },
      },
    ],
  }));
}

/** After a refused transaction: 404 for no card, 409 with the latest when the logo moved, else rethrow. */
async function refused(tenantId, route, read) {
  const now = await readCard(tenantId);
  if (!now) { log(tenantId, route, 'NOT_FOUND'); return answer(404, { error: 'Not found' }); }
  if (now.logoId !== read) { log(tenantId, route, 'CHANGED'); return answer(409, { error: 'CHANGED', logo: logoOf(tenantId, now.logoId) }); }
  return null;
}

async function uploadLink(tenantId, route, body) {
  if (body === undefined || body === null || typeof body !== 'object' || Array.isArray(body)) return answer(400, { error: 'BAD_VALUE', field: 'body' });
  const extra = extraKeys(body, ['contentType', 'fileSize']);
  if (extra.length) { log(tenantId, route, 'NOT_ALLOWED'); return answer(400, { error: 'NOT_ALLOWED', fields: extra }); }
  if (!TYPES.includes(body.contentType)) { log(tenantId, route, 'KIND'); return answer(400, { problems: { logo: WORDS.kind } }); }
  const size = body.fileSize;
  if (typeof size !== 'number' || !Number.isInteger(size) || size < 1) return answer(400, { error: 'BAD_VALUE', field: 'fileSize' });
  if (size > MAX_BYTES) { log(tenantId, route, 'TOO_BIG'); return answer(400, { problems: { logo: tooBig(size) } }); }
  const uploadId = randomUUID();
  const url = await getSignedUrl(s3, new PutObjectCommand({ Bucket: process.env.LOGO_WAITING_BUCKET, Key: `waiting/${tenantId}/${uploadId}`, ContentType: body.contentType, ContentLength: size }), {
    expiresIn: EXPIRES, signableHeaders: new Set(['content-type', 'content-length']),
  });
  log(tenantId, route, 'LINK');
  return answer(200, { url, uploadId, expiresIn: EXPIRES, headers: { 'Content-Type': body.contentType } });
}

async function bytesOf(res) {
  if (typeof res.Body?.transformToByteArray === 'function') return res.Body.transformToByteArray();
  const parts = [];
  for await (const p of res.Body) parts.push(Buffer.from(p));
  return new Uint8Array(Buffer.concat(parts));
}

async function saveLogo(tenantId, sub, route, body) {
  if (body === undefined || body === null || typeof body !== 'object' || Array.isArray(body)) return answer(400, { error: 'BAD_VALUE', field: 'uploadId' });
  const extra = extraKeys(body, ['uploadId']);
  if (extra.length) { log(tenantId, route, 'NOT_ALLOWED'); return answer(400, { error: 'NOT_ALLOWED', fields: extra }); }
  if (typeof body.uploadId !== 'string' || !UUID.test(body.uploadId)) return answer(400, { error: 'BAD_VALUE', field: 'uploadId' });
  const key = `waiting/${tenantId}/${body.uploadId}`;
  let res;
  try { res = await s3.send(new GetObjectCommand({ Bucket: process.env.LOGO_WAITING_BUCKET, Key: key })); } catch (e) {
    if (e?.name === 'NoSuchKey' || e?.$metadata?.httpStatusCode === 404) { log(tenantId, route, 'NOT_FOUND'); return answer(404, { error: 'Not found' }); }
    throw e;
  }
  if (typeof res.ContentLength === 'number' && res.ContentLength > MAX_BYTES) {
    await dropWaiting(key); log(tenantId, route, 'TOO_BIG');
    return answer(400, { problems: { logo: tooBig(res.ContentLength) } });
  }
  const bytes = await bytesOf(res);
  const pic = checkPicture(bytes);
  if (!pic.ok) { await dropWaiting(key); log(tenantId, route, 'REFUSED'); return answer(400, { problems: { logo: pic.words } }); }
  const card = await readCard(tenantId);
  if (!card) { await dropWaiting(key); log(tenantId, route, 'NOT_FOUND'); return answer(404, { error: 'Not found' }); }
  const logoId = randomBytes(16).toString('hex');
  for (const name of ['header', 'large']) {
    await s3.send(new PutObjectCommand({ Bucket: process.env.LOGO_BUCKET, Key: `logos/${tenantId}/${logoId}/${name}.png`, Body: redraw(pic, BOXES[name]), ContentType: 'image/png' }));
  }
  try { await swap(tenantId, sub, card.logoId, logoId); } catch (e) {
    await removeCopies(tenantId, logoId);
    if (e?.name === 'TransactionCanceledException' || e?.name === 'ConditionalCheckFailedException') {
      const r = await refused(tenantId, route, card.logoId);
      if (r) return r;
    }
    throw e;
  }
  await dropWaiting(key);
  await removeCopies(tenantId, card.logoId);
  log(tenantId, route, 'SAVED');
  return answer(200, { logo: logoOf(tenantId, logoId) });
}

async function removeLogo(tenantId, sub, route, body) {
  if (body !== undefined && body !== null && typeof body === 'object' && !Array.isArray(body) && Object.keys(body).length) {
    return answer(400, { error: 'NOT_ALLOWED', fields: Object.keys(body).sort() });
  }
  const card = await readCard(tenantId);
  if (!card) { log(tenantId, route, 'NOT_FOUND'); return answer(404, { error: 'Not found' }); }
  if (!card.logoId) return answer(200, { logo: null });
  try { await swap(tenantId, sub, card.logoId, null); } catch (e) {
    if (e?.name === 'TransactionCanceledException' || e?.name === 'ConditionalCheckFailedException') {
      const r = await refused(tenantId, route, card.logoId);
      if (r) return r;
    }
    throw e;
  }
  await removeCopies(tenantId, card.logoId);
  log(tenantId, route, 'REMOVED');
  return answer(200, { logo: null });
}

export const handler = async (event) => {
  const route = event?.routeKey ?? event?.requestContext?.routeKey ?? '';
  if (!holds(event, { roles: ['admin'] })) return answer(403, { error: 'Forbidden' });
  const { tenantId, refusal } = requireTenant(event);
  if (refusal) return { ...refusal, headers: { ...(refusal.headers ?? {}), 'Cache-Control': 'private, no-store' } };
  const paused = refuseWhilePaused(event);
  if (paused) return { ...paused, headers: { ...(paused.headers ?? {}), 'Cache-Control': 'private, no-store' } };
  const sub = event.requestContext.authorizer.jwt.claims.sub;
  const parsed = bodyOf(event);
  if (!parsed.ok) return answer(400, { error: 'BAD_VALUE', field: 'body' });
  try {
    if (route === 'POST /v1/admin/company/logo/upload-link') return await uploadLink(tenantId, route, parsed.value);
    if (route === 'POST /v1/admin/company/logo') return await saveLogo(tenantId, sub, route, parsed.value);
    if (route === 'DELETE /v1/admin/company/logo') return await removeLogo(tenantId, sub, route, parsed.value);
    return answer(404, { error: 'Not found' });
  } catch (e) {
    console.error(JSON.stringify({ event: 'company_logo', tenant_id: tenantId, route, result: 'ERROR', error: e?.name ?? 'Error' }));
    return answer(500, { error: 'Something went wrong' });
  }
};
