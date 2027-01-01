/** NH-458 (HD-01), NH-463 (HD-06): checks one uploaded file (1 call). Who may call what is in shared/help-desk/access.mjs. */
import { fork } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ownsRow, requireTenant } from '../shared/tenant.mjs';
import { json } from '../shared/hr-group.mjs';
import { maker, noStore, notReady, refusalFor } from '../shared/help-desk/access.mjs';
import { keepChecked, readIncoming, readUpload, saveChecked } from '../shared/help-desk/file-store.mjs';
import { LIMITS, takeOne } from '../shared/help-desk/day-count.mjs';
import { partsOf } from '../shared/help-desk/files.mjs';
import * as keys from '../shared/help-desk/keys.mjs';

const RULES = {
  'POST /v1/help-desk/uploads/{id}/check': { check: maker, row: 'upload' },
};
const TYPES = { jpeg: 'image/jpeg', png: 'image/png', pdf: 'application/pdf', word: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' };
const PROGRAM = fileURLToPath(new URL('./check-file.mjs', import.meta.url));
const MAX_MS = 20_000;
const MAX_MB = 1300;

/** Runs the check in its own program, stopped by time or by its real memory. A sheet (NH-464) names its type and is only read. A file for a question (NH-468) is a photo, a PDF or a Word file, and nothing is read out of it. */
function look(bytes, document, sheet) {
  return new Promise((ok, fail) => {
    const env = process.env.LD_LIBRARY_PATH ? { LD_LIBRARY_PATH: process.env.LD_LIBRARY_PATH } : {};
    const child = fork(PROGRAM, [], { env, serialization: 'advanced', stdio: ['ignore', 'ignore', 'ignore', 'ipc'], execArgv: ['--max-old-space-size=1024'] });
    let looked = null; let answer = null; let fault = null;
    const stop = () => { answer ??= looked ? { ...looked, words: null } : { code: 'BROKEN' }; child.kill('SIGKILL'); };
    const clock = setTimeout(stop, MAX_MS);
    const watch = setInterval(() => {
      try { if (Number(readFileSync(`/proc/${child.pid}/statm`, 'utf8').split(' ')[1]) * 4096 > MAX_MB * 1048576) stop(); } catch (e) { if (child.exitCode === null && child.signalCode === null) { fault = e; stop(); } }
    }, 20);
    child.on('message', (m) => { if (m.looked) looked = m.looked; else if (m.done && sheet) answer ??= m.done; else if (m.done) answer ??= m.done.code ? { code: m.done.code } : m.done.photo ? { type: m.done.type, photo: Buffer.from(m.done.photo) } : { ...looked, words: m.done.words }; });
    child.on('error', (e) => { fault = e; });
    // its last message can still be on its way when it has ended: both ends must be in
    Promise.all(['exit', 'disconnect'].map((e) => new Promise((done) => { child.once(e, done); }))).then(() => {
      clearTimeout(clock); clearInterval(watch);
      if (fault) fail(fault); else ok(answer ?? (looked ? { ...looked, words: null } : { code: 'BROKEN' }));
    });
    child.send(sheet ? { sheet, bytes } : { bytes, document }, () => {});
  });
}

const answerOf = (row) => (row.state === 'READY'
  ? { state: 'READY', file: { name: row.file.name, type: row.file.type, size: row.file.size, ...(row.file.pages === undefined ? {} : { pages: row.file.pages }), ...(row.file.has_words === undefined ? {} : { has_words: row.file.has_words }) } }
  : { state: 'REFUSED', code: row.code });

async function work(event) {
  const { tenantId } = requireTenant(event);
  const id = event.pathParameters.id;
  const row = await readUpload(tenantId, id);
  if (!ownsRow(row, tenantId)) throw new Error('The upload is gone');
  if (!['document', 'sheet', 'question', 'reply'].includes(row.for)) return notReady();
  const document = row.for === 'document';
  if (Date.now() - Date.parse(row.created_at) > 86_400_000) return json(409, { error: 'UPLOAD_GONE' });
  if (row.for !== 'sheet' && row.state !== 'WAITING') return json(200, answerOf(row));
  const kind = row.for === 'question' ? 'files-own' : 'files-hr';
  if (!(await takeOne(tenantId, row.maker_sub, kind))) {
    console.warn(JSON.stringify({ level: 'WARN', message: 'HELP_DESK_FILE_LIMIT', tenant_id: tenantId, kind }));
    return json(429, { error: 'DAILY_LIMIT', limit: LIMITS[kind] });
  }
  const bytes = await readIncoming(tenantId, id);
  if (!bytes) {
    console.warn(JSON.stringify({ level: 'WARN', message: 'HELP_DESK_FILE_NOT_READ' }));
    return json(409, { error: 'NO_FILE' });
  }
  if (row.for === 'sheet') {
    const s = bytes.length === row.size ? await look(bytes, false, row.type) : { code: 'BROKEN' };
    return json(200, s.code ? { state: 'REFUSED', ...s } : { state: 'READY', ...s });
  }
  let r = bytes.length === row.size ? await look(bytes, document) : { code: 'BROKEN' };
  if (!r.code && TYPES[r.type] !== row.type) r = { code: 'NOT_PDF_OR_WORD' };
  if (!document && r.code === 'NOT_PDF_OR_WORD') r = { code: 'WRONG_KIND' };
  const kept = r.photo ?? bytes;
  const type = r.photo ? 'image/jpeg' : row.type;
  const name = r.photo ? row.name.replace(/\.png$/i, '.jpg') : row.name;
  const parts = r.words ? partsOf(r.words, r.type === 'pdf') : [];
  let change = { state: 'REFUSED', code: r.code };
  if (!r.code) {
    const fileId = `fil_${randomBytes(16).toString('hex')}`;
    const key = `help-desk/${tenantId}/${fileId}`;
    await keepChecked(key, kept, type);
    change = {
      state: 'READY', ...(document ? { words_bytes: r.words ? Buffer.byteLength(r.words) : 0, parts: parts.length } : {}),
      file: { file_id: fileId, name, type, size: kept.length, ...(r.pages ? { pages: r.pages } : {}), ...(document ? { has_words: Boolean(r.words) } : {}), key },
    };
  }
  try {
    await saveChecked(tenantId, id, row, change, parts);
  } catch (e) {
    if (e?.name !== 'TransactionCanceledException') throw e;
    const now = await readUpload(tenantId, id);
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
