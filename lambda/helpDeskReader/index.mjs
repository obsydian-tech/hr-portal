/** NH-458 (HD-01), NH-463 (HD-06): checks one uploaded file (1 call). Who may call what is in shared/help-desk/access.mjs. */
import { fork } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { ownsRow, requireTenant } from '../shared/tenant.mjs';
import { json } from '../shared/hr-group.mjs';
import { maker, noStore, notReady, readRow, refusalFor } from '../shared/help-desk/access.mjs';
import { partsOf } from '../shared/help-desk/files.mjs';
import * as keys from '../shared/help-desk/keys.mjs';

const RULES = {
  'POST /v1/help-desk/uploads/{id}/check': { check: maker, row: 'upload' },
};
const TYPES = { pdf: 'application/pdf', word: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' };
// The AWS libraries are loaded on first use, so this file can be imported where only the shared folder has them (its unit tests).
let aws = null;
const sdk = async () => {
  aws ??= (async () => {
    const [d, s, u] = await Promise.all([import('@aws-sdk/client-dynamodb'), import('@aws-sdk/client-s3'), import('@aws-sdk/util-dynamodb')]);
    return {
      db: new d.DynamoDBClient({}), store: new s.S3Client({}),
      GetObjectCommand: s.GetObjectCommand, PutObjectCommand: s.PutObjectCommand, TransactWriteItemsCommand: d.TransactWriteItemsCommand, marshall: u.marshall,
    };
  })();
  return aws;
};
const PROGRAM = fileURLToPath(new URL('./check-file.mjs', import.meta.url));
const MAX_MS = 20_000;
const MAX_MB = 1300;

/** Runs the check in its own program, stopped by time or by its real memory. */
function look(bytes) {
  return new Promise((ok, fail) => {
    const env = process.env.LD_LIBRARY_PATH ? { LD_LIBRARY_PATH: process.env.LD_LIBRARY_PATH } : {};
    const child = fork(PROGRAM, [], { env, serialization: 'advanced', stdio: ['ignore', 'ignore', 'ignore', 'ipc'], execArgv: ['--max-old-space-size=1024'] });
    let looked = null; let answer = null; let fault = null;
    const stop = () => { answer ??= looked ? { ...looked, words: null } : { code: 'BROKEN' }; child.kill('SIGKILL'); };
    const clock = setTimeout(stop, MAX_MS);
    const watch = setInterval(() => {
      try { if (Number(readFileSync(`/proc/${child.pid}/statm`, 'utf8').split(' ')[1]) * 4096 > MAX_MB * 1048576) stop(); } catch (e) { if (child.exitCode === null && child.signalCode === null) { fault = e; stop(); } }
    }, 20);
    child.on('message', (m) => { if (m.looked) looked = m.looked; else if (m.done) answer ??= m.done.code ? { code: m.done.code } : { ...looked, words: m.done.words }; });
    child.on('error', (e) => { fault = e; });
    // its last message can still be on its way when it has ended: both ends must be in
    Promise.all(['exit', 'disconnect'].map((e) => new Promise((done) => { child.once(e, done); }))).then(() => {
      clearTimeout(clock); clearInterval(watch);
      if (fault) fail(fault); else ok(answer ?? (looked ? { ...looked, words: null } : { code: 'BROKEN' }));
    });
    child.send(bytes, () => {});
  });
}

const answerOf = (row) => (row.state === 'READY'
  ? { state: 'READY', file: { name: row.file.name, type: row.file.type, size: row.file.size, ...(row.file.pages === undefined ? {} : { pages: row.file.pages }), has_words: row.file.has_words } }
  : { state: 'REFUSED', code: row.code });

async function work(event) {
  const { tenantId } = requireTenant(event);
  const id = event.pathParameters.id;
  const row = await readRow(keys.upload(tenantId, id), tenantId);
  if (!ownsRow(row, tenantId)) throw new Error('The upload is gone');
  if (row.for !== 'document') return notReady();
  if (Date.now() - Date.parse(row.created_at) > 86_400_000) return json(409, { error: 'UPLOAD_GONE' });
  if (row.state !== 'WAITING') return json(200, answerOf(row));
  const { db, store, GetObjectCommand, PutObjectCommand, TransactWriteItemsCommand, marshall } = await sdk();
  let bytes;
  try {
    const got = await store.send(new GetObjectCommand({ Bucket: process.env.UPLOAD_BUCKET, Key: `help-desk-incoming/${tenantId}/${id}` }));
    bytes = Buffer.from(await got.Body.transformToByteArray());
  } catch (e) {
    if (e?.name !== 'AccessDenied' && e?.name !== 'NoSuchKey' && e?.name !== 'AccessDeniedException') throw e;
    console.warn(JSON.stringify({ level: 'WARN', message: 'HELP_DESK_FILE_NOT_READ' }));
    return json(409, { error: 'NO_FILE' });
  }
  let r = bytes.length === row.size ? await look(bytes) : { code: 'BROKEN' };
  if (!r.code && TYPES[r.type] !== row.type) r = { code: 'NOT_PDF_OR_WORD' };
  const parts = r.words ? partsOf(r.words, r.type === 'pdf') : [];
  let change = { state: 'REFUSED', code: r.code };
  if (!r.code) {
    const fileId = `fil_${randomBytes(16).toString('hex')}`;
    const key = `help-desk/${tenantId}/${fileId}`;
    await store.send(new PutObjectCommand({ Bucket: process.env.UPLOAD_BUCKET, Key: key, Body: bytes, ContentType: row.type, Tagging: 'helpdesk=unused' }));
    change = {
      state: 'READY', words_bytes: r.words ? Buffer.byteLength(r.words) : 0, parts: parts.length,
      file: { file_id: fileId, name: row.name, type: row.type, size: row.size, ...(r.pages ? { pages: r.pages } : {}), has_words: Boolean(r.words), key },
    };
  }
  const TableName = process.env.HELP_DESK_TABLE;
  try {
    await db.send(new TransactWriteItemsCommand({
      TransactItems: [
        { Put: { TableName, Item: marshall({ ...row, ...change }), ConditionExpression: '#s = :w', ExpressionAttributeNames: { '#s': 'state' }, ExpressionAttributeValues: marshall({ ':w': 'WAITING' }) } },
        ...parts.map((p) => ({ Put: { TableName, Item: marshall({ ...keys.uploadWords(tenantId, id, p.part), tenant_id: tenantId, upload_id: id, ...p, words: gzipSync(p.words), expires_at: row.expires_at }) } })),
      ],
    }));
  } catch (e) {
    if (e?.name !== 'TransactionCanceledException') throw e;
    const now = await readRow(keys.upload(tenantId, id), tenantId);
    if (!now || now.state === 'WAITING') throw e;
    return json(200, answerOf(now));
  }
  return json(200, answerOf({ ...row, ...change }));
}

export const handler = async (event) => {
  if (event?.requestContext) {
    const { refusal } = requireTenant(event); // the company comes from the token only
    if (refusal) return noStore(refusal);
  }
  const rule = Object.hasOwn(RULES, event?.routeKey ?? '') ? RULES[event.routeKey] : null;
  try {
    if (!rule) throw new Error('Unknown event');
    return noStore((await refusalFor(event, rule)) ?? (await work(event)));
  } catch (err) {
    console.error(JSON.stringify({ level: 'ERROR', message: 'HELP_DESK_FAILED', error: err?.name ?? 'Error', call: rule ? event.routeKey : 'unknown' }));
    throw err;
  }
};
