/** NH-468 (HD-11): files on questions: the link to send one, taking them into a message, and opening one. The store's packages load only when they are used (lambda/shared's own tests have none). */
import { json } from '../hr-group.mjs';
import { notFound } from '../tenant.mjs';
import { bodyOf, readRow } from './access.mjs';
import * as keys from './keys.mjs';
import { REQUEST, hash, invalid, letters, put, save } from './questions.mjs';

// As in ../proof-file.mjs, which loads the storage library.
const BAD_NAME = /[\u0000-\u001f\u007f\p{Cf}]/u;
const DAY = 86_400_000;
const MOST = 5;
const MOST_BYTES = 10_485_760;
const ENDS = { 'application/pdf': /\.pdf$/i, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': /\.docx$/i, 'image/jpeg': /\.jpe?g$/i, 'image/png': /\.png$/i };
const s3 = async () => { const lib = await import('@aws-sdk/client-s3'); return { ...lib, store: new lib.S3Client({}) }; };
const sign = async (store, command, more) => (await import('@aws-sdk/s3-request-presigner')).getSignedUrl(store, command, more);

// ---------------------------------------------------------------- the link to send one

async function linkTo(tenantId, id, row) {
  const { PutObjectCommand, store } = await s3();
  const url = await sign(store, new PutObjectCommand({ Bucket: process.env.UPLOAD_BUCKET, Key: `help-desk-incoming/${tenantId}/${id}`, ContentType: row.type, ContentLength: row.size }), { expiresIn: 900, signableHeaders: new Set(['content-type', 'content-length']) });
  return { upload_id: id, url, headers: { 'Content-Type': row.type }, expires_in: 900 };
}
async function start({ tenantId, sub }, b, more) {
  const { name, type, size } = b;
  if (typeof b.request_id !== 'string' || !REQUEST.test(b.request_id)) return invalid('request_id');
  if (typeof type !== 'string' || !Object.hasOwn(ENDS, type)) return invalid(typeof name === 'string' && !Object.values(ENDS).some((e) => e.test(name)) ? 'name' : 'type');
  if (typeof name !== 'string' || !name || name.length > 200 || BAD_NAME.test(name) || !ENDS[type].test(name)) return invalid('name');
  if (!Number.isInteger(size) || size < 1 || size > MOST_BYTES) return invalid('size');
  const id = `upl_${letters(hash(tenantId, sub, b.for, more.question_id ?? '', b.request_id), 26)}`;
  const key = keys.upload(tenantId, id);
  const repeat = async () => {
    const row = await readRow(key, tenantId);
    if (!row) return null;
    const same = row.name === name && row.type === type && row.size === size && row.state === 'WAITING' && Date.now() - Date.parse(row.created_at) <= DAY;
    return same ? json(200, await linkTo(tenantId, id, row)) : json(409, { error: 'REQUEST_USED' });
  };
  const again = await repeat();
  if (again) return again;
  const now = Date.now();
  const row = { ...key, tenant_id: tenantId, upload_id: id, maker_sub: sub, for: b.for, ...more, name, type, size, state: 'WAITING', created_at: new Date(now).toISOString(), expires_at: Math.floor((now + DAY) / 1000) };
  if (!(await save([put(row)]))) {
    const other = await repeat();
    if (!other) throw new Error('The upload could not be saved');
    return other;
  }
  return json(201, await linkTo(tenantId, id, row));
}
export async function startForQuestion(ctx) {
  const b = bodyOf(ctx.event);
  return b.for === 'question' ? start(ctx, b, {}) : invalid('for');
}
/** HR's reply (createUpload in documents.mjs hands it over): the question is the one the access check has just let the caller read. */
export const startReply = ({ tenantId, sub, body }) => start({ tenantId, sub }, body, { question_id: body.question_id });

// ---------------------------------------------------------------- taking them into a message

/** The ids sent with a message, or null when the list itself is wrong. */
export function idsIn(b) {
  const f = b.files;
  if (f === undefined || f === null) return [];
  return Array.isArray(f) && f.length <= MOST && f.every((x) => typeof x === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(x)) && new Set(f).size === f.length ? f : null;
}
export const shownFiles = (list) => (Array.isArray(list) ? list : []).filter((f) => f && typeof f === 'object' && ['id', 'name', 'type'].every((k) => typeof f[k] === 'string') && typeof f.size === 'number')
  .map((f) => ({ id: f.id, name: f.name, type: f.type, size: f.size, ...(typeof f.pages === 'number' ? { pages: f.pages } : {}) }));

/** The files of one sending call. `judge` before every try; `rows` go into the call's own transaction; `leftOver` when nothing was saved. */
export function filesOf(ctx, ids, purpose, questionId) {
  const { tenantId, sub } = ctx;
  let ups = [];
  const marked = new Set();
  const refuse = (upload_id, code) => json(400, { error: 'INVALID_FIELD', field: 'files', upload_id, code });
  return {
    async judge() {
      ups = [];
      for (const id of ids) {
        const u = await readRow(keys.upload(tenantId, id), tenantId);
        if (!u || u.maker_sub !== sub || u.for !== purpose || (purpose === 'reply' && u.question_id !== questionId)) return refuse(id, 'INVALID');
        if (Date.now() - Date.parse(u.created_at) > DAY) return refuse(id, 'UPLOAD_GONE');
        if (u.state !== 'READY' || u.used_by || !u.file) return refuse(id, 'INVALID');
        ups.push(u);
      }
      if (ups.some((u) => !String(u.file.key).startsWith(`help-desk/${tenantId}/`))) throw new Error('A file outside the company');
      for (const u of ups) {
        if (marked.has(u.upload_id)) continue;
        const { PutObjectTaggingCommand, store } = await s3();
        try {
          await store.send(new PutObjectTaggingCommand({ Bucket: process.env.UPLOAD_BUCKET, Key: u.file.key, Tagging: { TagSet: [{ Key: 'helpdesk', Value: 'kept' }] } }));
        } catch (err) { if (err?.name !== 'NoSuchKey') throw err; return refuse(u.upload_id, 'INVALID'); }
        marked.add(u.upload_id);
      }
      return null;
    },
    entries: () => ups.map((u) => ({ id: u.upload_id, name: u.file.name, type: u.file.type, size: u.file.size, ...(u.file.pages === undefined ? {} : { pages: u.file.pages }) })),
    rows: (id, messageId, at) => ups.flatMap((u) => [
      put({ ...keys.questionFile(tenantId, id, u.upload_id), tenant_id: tenantId, file_id: u.upload_id, message_id: messageId, name: u.file.name, type: u.file.type, size: u.file.size, pages: u.file.pages, key: u.file.key, at }),
      { Update: { TableName: process.env.HELP_DESK_TABLE, Key: { pk: { S: keys.upload(tenantId, u.upload_id).pk }, sk: { S: keys.upload(tenantId, u.upload_id).sk } }, UpdateExpression: 'SET used_by = :q', ConditionExpression: 'attribute_not_exists(used_by) AND tenant_id = :t', ExpressionAttributeValues: { ':q': { S: id }, ':t': { S: tenantId } } } },
    ]),
    async leftOver() {
      for (const id of marked) {
        let row = null;
        try { row = await readRow(keys.upload(tenantId, id), tenantId); } catch { /* said below */ }
        if (!row?.used_by) console.warn(JSON.stringify({ level: 'WARN', message: 'HELP_DESK_FILE_LEFT_OVER', tenant_id: tenantId, upload_id: id }));
      }
    },
  };
}
/** Runs a sending call; whatever way it ends without saving, the files it had marked are written down. */
export async function withFiles(files, work) {
  let saved = false;
  try { return await work(() => { saved = true; }); } finally { if (!saved) await files.leftOver(); }
}

// ---------------------------------------------------------------- opening one

/** `ctx.row` has just been judged. `first` runs once the file is known to be there (HR's side writes who opened it). */
export async function openFile(ctx, side, first = async () => {}) {
  const { tenantId, event } = ctx;
  const id = ctx.row.question_id ?? ctx.id;
  const fileId = String(event.pathParameters?.fileId ?? '');
  const f = /^[A-Za-z0-9_-]{1,64}$/.test(fileId) ? await readRow(keys.questionFile(tenantId, id, fileId), tenantId) : null;
  if (!f) return notFound();
  if (!String(f.key).startsWith(`help-desk/${tenantId}/`)) throw new Error('A file outside the company');
  await first();
  const { GetObjectCommand, store } = await s3();
  const name = String(f.name ?? 'file').replace(/[^A-Za-z0-9._ -]/g, '_') || 'file';
  const inline = ['application/pdf', 'image/jpeg', 'image/png'].includes(f.type);
  const url = await sign(store, new GetObjectCommand({ Bucket: process.env.UPLOAD_BUCKET, Key: f.key, ResponseContentType: f.type, ResponseContentDisposition: `${inline ? 'inline' : 'attachment'}; filename="${name}"`, ResponseCacheControl: 'private, no-store' }), { expiresIn: 300 });
  console.log(JSON.stringify({ level: 'INFO', message: 'QUESTION_FILE_OPENED', tenant_id: tenantId, question_id: id, side }));
  return json(200, { url, expires_in: 300 });
}
