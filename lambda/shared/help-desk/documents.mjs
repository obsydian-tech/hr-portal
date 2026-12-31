/**
 * NH-463 (HD-06): uploads of a policy document by HR, the words of a checked file, and the short links to open a file.
 * The company comes from the token only. No log line holds a file name, a title, a word or a key.
 */
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { DynamoDBClient, PutItemCommand, QueryCommand } from '@aws-sdk/client-dynamodb';
import { PutObjectCommand, PutObjectTaggingCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { marshall, unmarshall } from '@aws-sdk/util-dynamodb';
import { json } from '../hr-group.mjs';
import { BAD_NAME } from '../proof-file.mjs';
import { notFound, ownsRow } from '../tenant.mjs';
import * as keys from './keys.mjs';
import { readOne } from './file-link.mjs';
import { startReply } from './question-files.mjs';

export const PDF = 'application/pdf';
export const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
export const MOST_BYTES = 10_485_760;
const DAY_MS = 86_400_000;
const db = new DynamoDBClient({});
const store = new S3Client({ requestChecksumCalculation: 'WHEN_REQUIRED' });


/** Every row whose key starts so, to the end, ordered by their part number. */
export async function partRows(tenantId, pk, prefix) {
  const rows = [];
  let start;
  do {
    const out = await db.send(new QueryCommand({
      TableName: process.env.HELP_DESK_TABLE, KeyConditionExpression: 'pk = :pk AND begins_with(sk, :v)', ExpressionAttributeValues: { ':pk': { S: pk }, ':v': { S: prefix } }, ConsistentRead: true, ExclusiveStartKey: start,
    }));
    rows.push(...(out.Items ?? []).map((i) => unmarshall(i)).filter((r) => ownsRow(r, tenantId)));
    start = out.LastEvaluatedKey;
  } while (start);
  return rows.sort((a, b) => a.part - b.part);
}
export const uploadParts = (tenantId, id) => { const k = keys.uploadWords(tenantId, id, 1); return partRows(tenantId, k.pk, k.sk.replace(/1$/, '')); };
export const itemParts = (tenantId, id, fileId) => { const k = keys.itemWords(tenantId, id, fileId, 1); return partRows(tenantId, k.pk, k.sk.replace(/1$/, '')); };

/** What an answer may say about a file. */
export const fileFacing = (f) => (f ? { name: f.name, type: f.type, size: f.size, ...(f.pages === undefined ? {} : { pages: f.pages }), has_words: f.has_words } : undefined);

// ---------------------------------------------------------------- POST /hr/uploads

const fieldWrong = (field) => json(400, { error: 'INVALID_FIELD', field });
async function linkFor(tenantId, row) {
  const url = await getSignedUrl(store, new PutObjectCommand({ Bucket: process.env.UPLOAD_BUCKET, Key: `help-desk-incoming/${tenantId}/${row.upload_id}`, ContentType: row.type, ContentLength: row.size }), { expiresIn: 900, signableHeaders: new Set(['content-type', 'content-length']) });
  return { upload_id: row.upload_id, url, headers: { 'Content-Type': row.type }, expires_in: 900 };
}
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const CSV = 'text/csv';
export const MOST_SHEET_BYTES = 2_097_152;
/** What each kind of upload may be: its types, the ending its name must have, and the most bytes. */
const KINDS = {
  document: { most: MOST_BYTES, ends: { [PDF]: /\.pdf$/i, [DOCX]: /\.docx$/i } },
  sheet: { most: MOST_SHEET_BYTES, ends: { [XLSX]: /\.xlsx$/i, [CSV]: /\.csv$/i } }, // NH-464 (HD-07)
};
export async function createUpload({ tenantId, sub, body }) {
  if (body.for === 'reply') return startReply({ tenantId, sub, body }); // NH-468: a file for HR's reply on a question
  if (typeof body.for !== 'string' || !Object.hasOwn(KINDS, body.for)) return fieldWrong('for');
  const kind = KINDS[body.for];
  if (typeof body.request_id !== 'string' || !/^[A-Za-z0-9_-]{8,64}$/.test(body.request_id)) return fieldWrong('request_id');
  const { name, type, size } = body;
  if (typeof type !== 'string' || !Object.hasOwn(kind.ends, type)) return fieldWrong('type');
  if (typeof name !== 'string' || name.length < 1 || name.length > 200 || BAD_NAME.test(name) || !kind.ends[type].test(name)) return fieldWrong('name');
  if (!Number.isInteger(size) || size < 1 || size > kind.most) return fieldWrong('size');
  const hash = BigInt(`0x${createHash('sha256').update(JSON.stringify([tenantId, sub, body.request_id])).digest('hex')}`).toString(36).padStart(50, '0');
  const id = `upl_${hash.slice(-26)}`;
  const repeat = (row) => (row.state === 'WAITING' && row.for === body.for && row.name === name && row.type === type && row.size === size && Date.now() - Date.parse(row.created_at) < DAY_MS
    ? linkFor(tenantId, row).then((l) => json(200, l)) : json(409, { error: 'REQUEST_USED' }));
  const was = await readOne(keys.upload(tenantId, id), tenantId);
  if (was) return repeat(was);
  const now = Date.now();
  const row = { tenant_id: tenantId, upload_id: id, maker_sub: sub, for: body.for, name, type, size, state: 'WAITING', created_at: new Date(now).toISOString(), expires_at: Math.floor(now / 1000) + 86_400 };
  try {
    await db.send(new PutItemCommand({ TableName: process.env.HELP_DESK_TABLE, Item: marshall({ ...row, ...keys.upload(tenantId, id) }), ConditionExpression: 'attribute_not_exists(pk)' }));
  } catch (err) {
    if (err?.name !== 'ConditionalCheckFailedException') throw err;
    return repeat(await readOne(keys.upload(tenantId, id), tenantId));
  }
  return json(201, await linkFor(tenantId, row));
}

// ---------------------------------------------------------------- saving a document

/** The upload a save names, when it may be used; null when it may not. */
export async function usableUpload(tenantId, sub, id) {
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(id)) return null;
  const row = await readOne(keys.upload(tenantId, id), tenantId);
  if (!row || row.maker_sub !== sub || row.for !== 'document' || row.state !== 'READY' || row.used_by || Date.now() - Date.parse(row.created_at) >= DAY_MS) return null;
  return row;
}
/** The words of a checked upload, all of them. Fewer than the row says is a fault. */
export async function wordsOfUpload(tenantId, row) {
  const parts = await uploadParts(tenantId, row.upload_id);
  if (parts.length !== (row.parts ?? 0)) throw new Error('Words are missing');
  return parts;
}
/** The bucket as a parameter, as proof-file.mjs does: the permission check judges an object-tagging call with a named bucket as a call on the bucket. */
const tag = (bucket, key) => store.send(new PutObjectTaggingCommand({ Bucket: bucket, Key: key, Tagging: { TagSet: [{ Key: 'helpdesk', Value: 'kept' }] } }));
/** Marks the checked file as kept. Only a clear "no such file" is a refusal; anything else is thrown. */
export async function keep(row) {
  try {
    await tag(process.env.UPLOAD_BUCKET, row.file.key);
    return true;
  } catch (err) { if (err?.name === 'NoSuchKey') return false; throw err; }
}
export const gz = (text) => gzipSync(Buffer.from(text, 'utf8'));


