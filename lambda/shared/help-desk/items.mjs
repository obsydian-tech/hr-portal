/**
 * NH-461 (HD-04): articles, questions and links. Who may call these is in access.mjs; the calls themselves are answered through
 * items-calls.mjs. One rule keeps drafts hidden: the item row always describes what staff may see, so a change to a published
 * item waits in a newer version row until it is published. Search rows hold published words only.
 * Every write to an item row raises `rev` and is conditional on the one read at the start of the call.
 */
import { createHash } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import { DynamoDBClient, GetItemCommand, QueryCommand, TransactWriteItemsCommand } from '@aws-sdk/client-dynamodb';
import { marshall, unmarshall } from '@aws-sdk/util-dynamodb';
import { json } from '../hr-group.mjs';
import { notFound, ownsRow } from '../tenant.mjs';
import * as keys from './keys.mjs';
import { mayRead, readMe, readRow } from './reading.mjs';
import { readSetting } from './settings.mjs';
import { sameWords, tidyRow } from './sheet-words.mjs';
import { fileFacing, gz, itemParts, keep, usableUpload, wordsOfUpload } from './documents.mjs';

export const KINDS = ['question', 'article', 'link', 'document'];
const DOC = 'document';
export const MOST_ITEMS = 1000;
export const MOST_WORDS = 3_145_728;
const PAGE = 8;
const db = new DynamoDBClient({});
const plain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const whole = (n) => Number.isInteger(n) && n >= 1;
const sastDay = (ms = Date.now()) => new Date(ms + 2 * 3600_000).toISOString().slice(0, 10);
const bytesOf = (words) => Buffer.byteLength(words ?? '', 'utf8');

export async function read(key, tenantId) {
  const out = await db.send(new GetItemCommand({ TableName: process.env.HELP_DESK_TABLE, Key: { pk: { S: key.pk }, sk: { S: key.sk } }, ConsistentRead: true }));
  const row = out.Item ? unmarshall(out.Item) : null;
  return row && ownsRow(row, tenantId) ? row : null;
}
/** Pages through one partition's rows, newest or oldest first, until `enough` rows are in. */
async function rowsIn(tenantId, pk, condition, value, { forward = true, limit, enough = Infinity } = {}) {
  const rows = [];
  let start;
  do {
    const out = await db.send(new QueryCommand({
      TableName: process.env.HELP_DESK_TABLE, KeyConditionExpression: `pk = :pk AND ${condition}`, ExpressionAttributeValues: { ':pk': { S: pk }, ':v': { S: value } },
      ScanIndexForward: forward, Limit: limit, ConsistentRead: true, ExclusiveStartKey: start,
    }));
    rows.push(...(out.Items ?? []).map((i) => unmarshall(i)).filter((r) => ownsRow(r, tenantId)));
    start = out.LastEvaluatedKey;
  } while (start && rows.length < enough);
  return rows;
}
/** One transaction of whole rows: [key, row, condition]. Keep one read, one list and one save here: the permission check counts each place. */
export const saveRows = (rows, more = []) => db.send(new TransactWriteItemsCommand({
  TransactItems: [...rows.map(([key, row, only = {}]) => ({ Put: { TableName: process.env.HELP_DESK_TABLE, Item: itemOf(key, row), ...only } })), ...more],
}));
const QUESTION_ID = /^[A-Za-z0-9_-]{1,64}$/;
/**
 * NH-467: the one mark a saved reply leaves on its question. No version, moment or place in a list moves, and nothing says where the answer is.
 * Only while the question has no limit, by what mayRead means by one: a list. It goes in the same transaction as the item.
 * Not in questions.mjs: importing that file from here hides some of the function's calls from the permission check.
 */
const markSaved = (head) => ({ Update: {
  TableName: process.env.HELP_DESK_TABLE, Key: marshall(keys.question(head.tenant_id, head.question_id)), UpdateExpression: 'SET #s = :yes',
  ConditionExpression: '#t = :t AND (attribute_not_exists(#l) OR NOT attribute_type(#l, :list))',
  ExpressionAttributeNames: { '#s': 'saved_answer', '#t': 'tenant_id', '#l': 'limit' }, ExpressionAttributeValues: marshall({ ':yes': true, ':t': head.tenant_id, ':list': 'L' }),
} });

const readAll = (tenantId) => rowsIn(tenantId, keys.item(tenantId, 'x').pk, 'begins_with(sk, :v)', 'ITEM#');

// ---------------------------------------------------------------- what HR typed

const trimmed = (v) => (typeof v === 'string' ? v.trim() : v);
const contentOf = (b) => ({
  kind: b.kind, title: trimmed(b.title), ...(b.kind === 'link' ? { summary: trimmed(b.summary), url: trimmed(b.url) } : b.kind === DOC ? { upload_id: b.upload_id } : { words: trimmed(b.words) }), topic_id: b.topic_id, audience: b.audience,
});
const audienceKey = (a) => (plain(a) ? JSON.stringify([a.kind, a.department ?? null, Object.keys(a).sort()]) : JSON.stringify(a));
const same = (a, b) => ['kind', 'title', 'words', 'summary', 'url', 'upload_id', 'topic_id'].every((k) => (a[k] ?? null) === (b[k] ?? null)) && audienceKey(a.audience) === audienceKey(b.audience);

function day(v) { const d = /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(`${v}T00:00:00Z`) : null; return d && !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v; }
function dayProblem(v) {
  if (v === undefined || v === null || v === '') return 'REQUIRED';
  if (typeof v !== 'string' || !day(v)) return 'INVALID';
  const today = sastDay();
  return v > today && v <= `${Number(today.slice(0, 4)) + 3}${today.slice(4)}` ? null : 'INVALID';
}
async function check(tenantId, b, c, item) {
  const problems = [];
  const bad = (field, code) => { if (code) problems.push({ field, code }); };
  const text = (v, most, oneLine) => (v === undefined || v === null || v === '' ? 'REQUIRED' : typeof v !== 'string' ? 'INVALID' : v.length > most ? 'TOO_LONG' : oneLine && /[\r\n]/.test(v) ? 'INVALID' : null);
  bad('kind', c.kind === undefined || c.kind === null || c.kind === '' ? 'REQUIRED' : !KINDS.includes(c.kind) || (item && item.kind !== c.kind) ? 'INVALID' : null);
  bad('title', text(c.title, 200));
  if (c.kind === 'link') {
    bad('summary', text(c.summary, 200, true));
    let u = text(c.url, 2000);
    if (!u) { try { const w = new URL(c.url); if (!/^https:\/\//.test(c.url) || w.protocol !== 'https:' || w.username || w.password || /\s/.test(c.url)) u = 'INVALID'; } catch { u = 'INVALID'; } }
    bad('url', u);
    if (b.words) bad('words', 'INVALID');
  } else if (c.kind === DOC) {
    for (const k of ['words', 'summary', 'url']) if (b[k]) bad(k, 'INVALID');
  } else {
    bad('words', text(c.words, 20_000));
    for (const k of ['summary', 'url']) if (b[k]) bad(k, 'INVALID');
  }
  if (c.topic_id === undefined || c.topic_id === null || c.topic_id === '') bad('topic_id', 'REQUIRED');
  else if (typeof c.topic_id !== 'string' || c.topic_id === 'private') bad('topic_id', 'INVALID');
  else if (c.topic_id !== item?.topic_id) {
    const setting = await readSetting(tenantId, 'TOPICS');
    if (!(setting.value?.topics ?? []).some((t) => t.id === c.topic_id && t.shown === true)) bad('topic_id', 'INVALID');
  }
  const a = c.audience;
  if (a === undefined || a === null) bad('audience', 'REQUIRED');
  else if (!plain(a) || !['all', 'department', 'hr'].includes(a.kind) || Object.keys(a).length !== (a.kind === 'department' ? 2 : 1)) bad('audience', 'INVALID');
  else if (a.kind === 'department') bad('audience', typeof a.department !== 'string' || a.department.trim() === '' ? 'INVALID' : a.department.length > 120 ? 'TOO_LONG' : null);
  bad('review_on', dayProblem(b.review_on));
  return problems;
}

// ---------------------------------------------------------------- answers

const words = (v) => (v.kind === 'link' ? { summary: v.summary ?? null, url: v.url ?? null } : v.kind === DOC ? { file: fileFacing(v.file) ?? null } : { words: v.words ?? '' });
const answer = (id, item, v) => ({
  id, kind: v.kind, title: v.title, ...words(v), topic_id: v.topic_id, audience: v.audience, review_on: v.review_on, state: item.state, version: item.version, published_version: item.published_version ?? null,
  confirmed_at: item.confirmed_at ?? null, confirmed_by_name: item.confirmed_by_name ?? null, searchable: item.searchable !== false,
});
const listed = (r, today) => ({
  id: r.item_id, kind: r.kind, title: r.title, ...(r.kind === 'link' ? { summary: r.summary, url: r.url } : r.kind === DOC ? { file: fileFacing(r.file) ?? null } : {}), topic_id: r.topic_id, audience: r.audience, review_on: r.review_on, state: r.state, version: r.version,
  published_version: r.published_version ?? null, confirmed_at: r.confirmed_at ?? null, confirmed_by_name: r.confirmed_by_name ?? null, searchable: r.searchable !== false, due: isDue(r, today),
});
const isDue = (r, today) => r.state === 'PUBLISHED' && typeof r.review_on === 'string' && r.review_on <= today;

async function latestOf(tenantId, item) {
  const v = await read(keys.itemVersion(tenantId, item.item_id, item.version), tenantId);
  if (!v) throw new Error('The version is missing');
  return v;
}
async function answerNow(tenantId, id, status = 200) {
  for (let i = 0; ; i += 1) {
    const item = await read(keys.item(tenantId, id), tenantId);
    if (!item) return notFound();
    try { return json(status, answer(id, item, await latestOf(tenantId, item))); } catch (err) { if (i) throw err; }
  }
}
/** True when the transaction lost to someone else; every other failure is thrown by the caller. */
export function lost(err) {
  if (err?.name !== 'TransactionCanceledException') return false;
  const codes = (err.CancellationReasons ?? []).map((r) => r?.Code).filter((c) => c && c !== 'None');
  return codes.length > 0 && codes.every((c) => c === 'ConditionalCheckFailed' || c === 'TransactionConflict');
}
const stale = async (tenantId, id) => json(409, { error: 'STALE_VERSION', version: (await read(keys.item(tenantId, id), tenantId)).version });
const itemOf = (key, row) => marshall({ ...row, ...key }, { removeUndefinedValues: true });
export const ifNew = { ConditionExpression: 'attribute_not_exists(pk)' };
const ifRev = (item) => (item.rev === undefined
  ? { ConditionExpression: 'attribute_exists(pk) AND attribute_not_exists(rev)' }
  : { ConditionExpression: 'rev = :r', ExpressionAttributeValues: { ':r': { N: String(item.rev) } } });
const facing = (v) => ({ kind: v.kind, title: v.title, summary: v.summary, url: v.url, ...(v.kind === DOC ? { file: v.file } : {}), topic_id: v.topic_id, audience: v.audience, review_on: v.review_on, words_bytes: v.kind === DOC ? v.words_bytes ?? 0 : bytesOf(v.words), searchable: true });

// ---------------------------------------------------------------- the file of a document (NH-463)

/** The upload a save names, or a problem with it. */
async function uploadFor(tenantId, sub, uploadId, problems) {
  if (uploadId === undefined || uploadId === null || uploadId === '') { problems.push({ field: 'upload_id', code: 'REQUIRED' }); return null; }
  const up = await usableUpload(tenantId, sub, uploadId);
  if (!up) problems.push({ field: 'upload_id', code: 'INVALID' });
  return up;
}
const fileOf = (up) => ({ file: up.file, parts: up.parts ?? 0, words_bytes: up.words_bytes ?? 0 });
/** The rows that move a checked upload onto an item: its words, and the upload marked used. Null when the file is gone from the store. */
async function moved(tenantId, id, up) {
  const parts = await wordsOfUpload(tenantId, up);
  if (!(await keep(up))) return null;
  return [
    ...parts.map((p) => [keys.itemWords(tenantId, id, up.file.file_id, p.part), { tenant_id: tenantId, item_id: id, part: p.part, ...(p.first_page === undefined ? {} : { first_page: p.first_page }), words: p.words }]),
    [keys.upload(tenantId, up.upload_id), { ...up, used_by: id }, { ConditionExpression: 'attribute_not_exists(used_by)' }],
  ];
}
const badUpload = () => json(400, { error: 'INVALID_ITEM', problems: [{ field: 'upload_id', code: 'INVALID' }] });

// ---------------------------------------------------------------- the seven calls: ({ tenantId, sub, name, id, body, query }) => answer

export const idFrom = (start, of) => start + BigInt(`0x${createHash('sha256').update(JSON.stringify(of)).digest('hex')}`).toString(36).padStart(50, '0').slice(-26);
/** The two rows of a new draft, for one typed by hand and for one from a sheet. */
function newDraft(tenantId, sub, id, content) {
  const at = new Date().toISOString();
  const item = { tenant_id: tenantId, item_id: id, state: 'DRAFT', ...facing(content), rev: 1, version: 1, published_version: null, created_at: at, created_by: sub, changed_at: at, changed_by: sub, confirmed_at: null, confirmed_by: null, confirmed_by_name: null };
  return { item, rows: [
    [keys.item(tenantId, id), item, ifNew],
    [keys.itemVersion(tenantId, id, 1), { tenant_id: tenantId, item_id: id, version: 1, ...content, saved_at: at, saved_by: sub }, ifNew],
  ] };
}
const badField = (field) => json(400, { error: 'INVALID_FIELD', field });
export async function create({ tenantId, sub, body }) {
  if (typeof body.request_id !== 'string' || !/^[A-Za-z0-9_-]{8,64}$/.test(body.request_id)) return badField('request_id');
  const id = idFrom('itm_', [tenantId, sub, body.request_id]);
  const c = contentOf(body);
  // NH-467: a reply saved as an answer. The question is only read and marked; nothing of it goes on the item, its version or a log line.
  const from = body.from_question;
  const saving = from !== undefined && from !== null;
  if (saving && (typeof from !== 'string' || !QUESTION_ID.test(from))) return badField('from_question');
  if (saving && body.kind !== 'question') return badField('kind');
  const repeat = async () => {
    if (!(await read(keys.item(tenantId, id), tenantId))) return null;
    const first = await read(keys.itemVersion(tenantId, id, 1), tenantId);
    return first && same(c, first) ? answerNow(tenantId, id) : json(409, { error: 'REQUEST_USED', id });
  };
  // The caller is looked at before the question: somebody who left, or two records on one sign-in, learns nothing of it. HR with no record goes on.
  const me = saving ? await readMe(tenantId, sub) : null;
  if (me?.kind === 'bad') return json(403, { error: 'Forbidden' });
  // A second try only when somebody else's write to the question came first: it is read and judged again.
  for (let i = 0; ; i += 1) {
    const question = saving ? await readRow(keys.question(tenantId, from), tenantId) : null;
    // `library` has let only HR this far, so no topic or named person is needed to judge.
    if (saving && !(question && mayRead(question, null, { personId: me.personId ?? null, isHr: true }))) return notFound();
    const again = await repeat();
    if (again) return again;
    const problems = await check(tenantId, body, c, null);
    const up = c.kind === DOC ? await uploadFor(tenantId, sub, c.upload_id, problems) : null;
    if (problems.length) return json(400, { error: 'INVALID_ITEM', problems });
    if ((await readAll(tenantId)).length >= MOST_ITEMS) return json(409, { error: 'LIBRARY_FULL' });
    if (saving && Array.isArray(question.limit)) return json(409, { error: 'QUESTION_LIMITED' });
    if (saving && !question.first_reply_at) return json(409, { error: 'NO_REPLY_YET' });
    const extra = up ? await moved(tenantId, id, up) : [];
    if (!extra) return badUpload();
    const at = new Date().toISOString();
    const content = { ...c, review_on: body.review_on, ...(up ? fileOf(up) : {}) };
    const item = { tenant_id: tenantId, item_id: id, state: 'DRAFT', ...facing(content), rev: 1, version: 1, published_version: null, created_at: at, created_by: sub, changed_at: at, changed_by: sub, confirmed_at: null, confirmed_by: null, confirmed_by_name: null };
    try {
      await saveRows([
        [keys.item(tenantId, id), item, ifNew],
        [keys.itemVersion(tenantId, id, 1), { tenant_id: tenantId, item_id: id, version: 1, ...content, saved_at: at, saved_by: sub }, ifNew],
        ...extra,
      ], saving ? [markSaved(question)] : []);
    } catch (err) {
      const other = lost(err) ? await repeat() : null;
      if (other) return other;
      if (up && lost(err)) return badUpload();
      if (saving && lost(err) && i === 0) continue;
      throw err;
    }
    return json(201, answer(id, item, content));
  }
}
export const get = ({ tenantId, id }) => answerNow(tenantId, id);

/** The item row and its latest version, or the answer that ends the call. */
async function open({ tenantId, id, body }) {
  if (!whole(body.version)) return { end: json(400, { error: 'INVALID_FIELD', field: 'version' }) };
  const item = await read(keys.item(tenantId, id), tenantId);
  if (!item) return { end: notFound() };
  if (item.version !== body.version) return { end: json(409, { error: 'STALE_VERSION', version: item.version }) };
  return { item, latest: await latestOf(tenantId, item) };
}
export async function save(ctx) {
  const { tenantId, sub, id, body } = ctx;
  if (Object.hasOwn(body, 'from_question')) return badField('from_question'); // only a new item can come from a question
  const { end, item, latest } = await open(ctx);
  if (end) return end;
  const c = contentOf(body);
  if (c.kind === DOC && body.upload_id === undefined) c.upload_id = latest.upload_id;
  const problems = await check(tenantId, body, c, latest);
  const up = c.kind === DOC && latest.kind === DOC && c.upload_id !== latest.upload_id ? await uploadFor(tenantId, sub, c.upload_id, problems) : null;
  if (problems.length) return json(400, { error: 'INVALID_ITEM', problems });
  if (same(c, latest) && latest.review_on === body.review_on) return json(200, answer(id, item, latest));
  const extra = up ? await moved(tenantId, id, up) : [];
  if (!extra) return badUpload();
  const at = new Date().toISOString();
  const content = { ...c, review_on: body.review_on, ...(c.kind === DOC ? (up ? fileOf(up) : { file: latest.file, parts: latest.parts, words_bytes: latest.words_bytes }) : {}) };
  const version = item.version + 1;
  const next = { ...item, ...(item.state === 'PUBLISHED' ? {} : facing(content)), version, rev: (item.rev ?? 0) + 1, changed_at: at, changed_by: sub };
  try {
    await saveRows([
      [keys.item(tenantId, id), next, ifRev(item)],
      [keys.itemVersion(tenantId, id, version), { tenant_id: tenantId, item_id: id, version, ...content, saved_at: at, saved_by: sub }, ifNew],
      ...extra,
    ]);
  } catch (err) { if (lost(err)) return stale(tenantId, id); throw err; }
  return json(200, answer(id, next, content));
}
/** The search rows of a document: its words when it may be searched, and empty rows for any part it no longer has. */
async function documentRows(tenantId, id, item, latest, searchable) {
  const parts = latest.file?.has_words ? await itemParts(tenantId, id, latest.file.file_id) : [];
  if (parts.length !== (latest.file?.has_words ? latest.parts ?? 0 : 0)) throw new Error('Words are missing');
  const n = Math.max(1, parts.length);
  const rows = [];
  for (let i = 1; i <= Math.max(n, item.search_parts ?? 1); i += 1) {
    const p = searchable && i <= parts.length ? parts[i - 1] : null;
    rows.push([keys.searchPart(tenantId, id, i), { tenant_id: tenantId, item_id: id, version: item.version, part: i, ...(p?.first_page === undefined ? {} : { first_page: p.first_page }), words: p ? p.words : gz('') }]);
  }
  return { rows, n };
}
const emptied = (tenantId, id, item) => Array.from({ length: Math.max(1, item.search_parts ?? 1) }, (_x, i) => [keys.searchPart(tenantId, id, i + 1), searchRow(tenantId, id, item.version, '')]);
const searchRow = (tenantId, id, version, text) => ({ tenant_id: tenantId, item_id: id, version, words: gzipSync(Buffer.from(text ?? '', 'utf8')) });

export async function publish(ctx) {
  const { tenantId, sub, name, id } = ctx;
  if (Object.hasOwn(ctx.body, 'from_question')) return badField('from_question');
  const { end, item, latest } = await open(ctx);
  if (end) return end;
  if (!KINDS.includes(latest.kind)) return json(400, { error: 'INVALID_ITEM', problems: [{ field: 'kind', code: 'INVALID' }] });
  const wrong = dayProblem(latest.review_on);
  if (wrong) return json(400, { error: 'INVALID_ITEM', problems: [{ field: 'review_on', code: wrong }] });
  const others = (await readAll(tenantId)).filter((r) => r.item_id !== id && r.state === 'PUBLISHED' && r.searchable !== false).reduce((n, r) => n + (r.words_bytes ?? 0), 0);
  const at = new Date().toISOString();
  const searchable = others + (latest.kind === DOC ? latest.words_bytes ?? 0 : bytesOf(latest.words)) <= MOST_WORDS;
  const doc = latest.kind === DOC ? await documentRows(tenantId, id, item, latest, searchable) : null;
  const next = { ...item, ...facing(latest), ...(doc ? { search_parts: doc.n } : {}), searchable, state: 'PUBLISHED', published_version: item.version, rev: (item.rev ?? 0) + 1, changed_at: at, changed_by: sub, confirmed_at: at, confirmed_by: sub, confirmed_by_name: name };
  try {
    await saveRows([
      [keys.item(tenantId, id), next, ifRev(item)],
      [keys.itemVersion(tenantId, id, item.version), { ...latest, published_at: at, published_by: sub }],
      ...(doc ? doc.rows : [[keys.searchPart(tenantId, id, 1), searchRow(tenantId, id, item.version, searchable ? latest.words : '')]]),
    ]);
  } catch (err) { if (lost(err)) return stale(tenantId, id); throw err; }
  return json(200, answer(id, next, latest));
}
export async function unpublish(ctx) {
  const { tenantId, sub, id } = ctx;
  const { end, item, latest } = await open(ctx);
  if (end) return end;
  if (item.state !== 'PUBLISHED') return json(200, answer(id, item, latest));
  const next = { ...item, ...facing(latest), state: 'OFF', rev: (item.rev ?? 0) + 1, changed_at: new Date().toISOString(), changed_by: sub };
  try {
    await saveRows([
      [keys.item(tenantId, id), next, ifRev(item)],
      ...(latest.kind === DOC ? emptied(tenantId, id, item) : [[keys.searchPart(tenantId, id, 1), searchRow(tenantId, id, item.version, '')]]),
    ]);
  } catch (err) { if (lost(err)) return stale(tenantId, id); throw err; }
  return json(200, answer(id, next, latest));
}
export async function versions({ tenantId, id, query }) {
  const from = query.next;
  if (from !== undefined && !/^[1-9]\d{0,3}$/.test(from)) return json(400, { error: 'BAD_QUERY' });
  const first = keys.itemVersion(tenantId, id, 1);
  const rows = await rowsIn(tenantId, first.pk, from ? 'sk < :v' : 'begins_with(sk, :v)', from ? keys.itemVersion(tenantId, id, Number(from)).sk : 'V#', { forward: false, limit: 51, enough: 51 });
  const page = rows.slice(0, 50);
  return json(200, {
    versions: page.map((v) => ({ version: v.version, kind: v.kind, title: v.title, ...words(v), topic_id: v.topic_id, audience: v.audience, review_on: v.review_on, saved_at: v.saved_at ?? null, published_at: v.published_at ?? null })),
    ...(rows.length > 50 ? { next: page.at(-1).version } : {}),
  });
}

const FILTERS = { kind: ['question', 'article', 'document', 'link'], state: ['published', 'draft', 'due'] };
async function textOf(tenantId, r) {
  if (r.kind === 'link') return '';
  if (r.kind === DOC) {
    const v = await read(keys.itemVersion(tenantId, r.item_id, r.state === 'PUBLISHED' ? r.published_version : r.version), tenantId);
    if (!v?.file?.has_words) return '';
    return (await itemParts(tenantId, r.item_id, v.file.file_id)).map((p) => gunzipSync(p.words).toString('utf8')).join('');
  }
  if (r.state === 'PUBLISHED' && r.searchable !== false) {
    const row = await read(keys.searchPart(tenantId, r.item_id, 1), tenantId);
    return row?.words ? gunzipSync(row.words).toString('utf8') : '';
  }
  return (await read(keys.itemVersion(tenantId, r.item_id, r.state === 'PUBLISHED' ? r.published_version : r.version), tenantId))?.words ?? '';
}
export async function list({ tenantId, query }) {
  const bad = json(400, { error: 'BAD_QUERY' });
  for (const [k, allowed] of Object.entries(FILTERS)) if (query[k] !== undefined && !allowed.includes(query[k])) return bad;
  if (query.page !== undefined && !/^[1-9]\d{0,5}$/.test(query.page)) return bad;
  if (query.page_size !== undefined && !['8', '100'].includes(query.page_size)) return bad;
  const PAGE = Number(query.page_size ?? 8);
  if ((query.q ?? '').length > 100) return bad;
  const today = sastDay();
  const all = await readAll(tenantId);
  let rows = all.filter((r) => (!query.topic || r.topic_id === query.topic)
    && (!query.state || (query.state === 'draft' ? r.state !== 'PUBLISHED' : query.state === 'due' ? isDue(r, today) : r.state === 'PUBLISHED')));
  const typed = (query.q ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  if (typed.length) {
    const hits = [];
    for (let i = 0; i < rows.length; i += 10) {
      hits.push(...(await Promise.all(rows.slice(i, i + 10).map(async (r) => {
        const text = `${r.title}\n${r.summary ?? ''}\n${await textOf(tenantId, r)}`.toLowerCase();
        return typed.every((w) => text.includes(w)) ? r : null;
      }))).filter(Boolean));
    }
    rows = hits;
  }
  const counts = { all: rows.length, ...Object.fromEntries(FILTERS.kind.map((k) => [k, rows.filter((r) => r.kind === k).length])) };
  if (query.kind) rows = rows.filter((r) => r.kind === query.kind);
  rows.sort((a, b) => (String(b.changed_at ?? '') > String(a.changed_at ?? '') ? 1 : String(b.changed_at ?? '') < String(a.changed_at ?? '') ? -1 : a.item_id < b.item_id ? -1 : 1));
  const page = Math.min(Number(query.page ?? 1), Math.max(1, Math.ceil(rows.length / PAGE)));
  const published = all.filter((r) => r.state === 'PUBLISHED').length;
  return json(200, { items: rows.slice((page - 1) * PAGE, page * PAGE).map((r) => listed(r, today)), total: rows.length, page, page_size: PAGE, counts, published, drafts: all.length - published });
}

// ---------------------------------------------------------------- NH-464 (HD-07): many questions from a sheet

const MOST_ROWS = 500;
/** The rows as sent, tidied; null when the shape is wrong. */
function rowsOf(body) {
  const rows = body.rows;
  if (!Array.isArray(rows) || rows.length < 1 || rows.length > MOST_ROWS) return null;
  const seen = new Set(); let bytes = 0;
  for (const r of rows) {
    if (!plain(r) || !whole(r.row) || r.row > 1_048_576 || seen.has(r.row)) return null;
    seen.add(r.row);
    for (const k of ['question', 'answer', 'topic']) { if (typeof r[k] !== 'string') return null; bytes += bytesOf(r[k]); }
  }
  return bytes > MOST_WORDS ? null : rows.map(tidyRow);
}
const sheetId = (tenantId, question) => idFrom('itm_', [tenantId, 'sheet', sameWords(question)]);
async function judge(tenantId, rows) {
  const [setting, all] = await Promise.all([readSetting(tenantId, 'TOPICS'), readAll(tenantId)]);
  const topics = new Map(setting.value.topics.filter((t) => t.shown === true).map((t) => [sameWords(t.name), t.id]));
  const ids = new Set(all.map((r) => r.item_id));
  const titles = new Set(all.filter((r) => r.kind === 'question').map((r) => sameWords(String(r.title ?? ''))));
  const good = new Set();
  const judged = rows.map((r) => {
    const q = sameWords(r.question);
    const id = sheetId(tenantId, r.question);
    const topic_id = topics.get(sameWords(r.topic));
    if (q && (titles.has(q) || ids.has(id))) return { row: r.row, exists: true, problems: [], id };
    const problems = [];
    const text = (field, most) => { if (!r[field]) problems.push({ field, code: 'REQUIRED' }); else if (r[field].length > most) problems.push({ field, code: 'TOO_LONG' }); };
    text('question', 200); text('answer', 20_000);
    if (!r.topic || !topic_id) problems.push({ field: 'topic', code: 'NOT_FOUND' });
    if (good.has(q)) problems.push({ field: 'question', code: 'TWICE' });
    if (!problems.length) good.add(q);
    return { row: r.row, exists: false, problems, id, content: { kind: 'question', title: r.question, words: r.answer, topic_id, audience: { kind: 'all' } } };
  });
  return { judged, rows: judged.map(({ row, exists, problems }) => ({ row, exists, problems })), room: Math.max(0, MOST_ITEMS - all.length) };
}
const badRows = () => json(400, { error: 'INVALID_FIELD', field: 'rows' });

export async function checkSheet({ tenantId, body }) {
  const sent = rowsOf(body);
  if (!sent) return badRows();
  const { rows, room } = await judge(tenantId, sent);
  return json(200, { rows, room });
}
function inAYear() {
  const today = sastDay();
  const day = `${Number(today.slice(0, 4)) + 1}${today.slice(4)}`;
  return day.endsWith('-02-29') ? day.replace('-02-29', '-02-28') : day;
}
const reasons = (err) => (err?.name === 'TransactionCanceledException' ? (err.CancellationReasons ?? []).map((r) => r?.Code) : []);
/** True when this call made the draft, false when it was there. */
async function addOne(tenantId, sub, id, content) {
  for (let i = 0; ; i += 1) {
    try { await saveRows(newDraft(tenantId, sub, id, content).rows); return true; } catch (err) {
      const why = reasons(err);
      if (why.includes('ConditionalCheckFailed')) return false;
      if (!why.includes('TransactionConflict')) throw err;
      if (await read(keys.item(tenantId, id), tenantId)) return false;
      if (i) throw err;
    }
  }
}
export async function saveSheet({ tenantId, sub, body }) {
  const sent = rowsOf(body);
  if (!sent) return badRows();
  const { judged, rows, room } = await judge(tenantId, sent);
  if (judged.some((r) => r.problems.length)) return json(409, { error: 'ROWS_CHANGED', rows, room });
  const todo = judged.filter((r) => !r.exists);
  if (todo.length > room) return json(409, { error: 'LIBRARY_FULL', room });
  const review_on = inAYear();
  let next = 0; let added = 0; let failed = null;
  await Promise.all(Array.from({ length: 10 }, async () => {
    while (next < todo.length && !failed) {
      const r = todo[next]; next += 1;
      try { if (await addOne(tenantId, sub, r.id, { ...r.content, review_on })) added += 1; } catch (err) { failed ??= err; }
    }
  }));
  if (failed) throw failed;
  return json(200, { added, already: sent.length - added });
}
