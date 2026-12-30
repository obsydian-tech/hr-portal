/**
 * NH-462 (HD-05): an employee finds and reads an answer. Who may call is in access.mjs, and so is the one rule for who may see an
 * answer (mayUseItem). Lists use ordinary reads; opening an answer uses the row the access check has just read and the published
 * version. One place in this file lists rows and one adds to a count, and single rows are read with readRow of access.mjs: the
 * permission check counts each place. No log line holds a typed word, a title or a text.
 */
import { gunzipSync } from 'node:zlib';
import { DynamoDBClient, QueryCommand, UpdateItemCommand } from '@aws-sdk/client-dynamodb';
import { unmarshall } from '@aws-sdk/util-dynamodb';
import { json } from '../hr-group.mjs';
import { refuseWhilePaused } from '../paused.mjs';
import { ownsRow } from '../tenant.mjs';
import { mayUseItem, readRow } from './access.mjs';
import * as keys from './keys.mjs';
import { PRIVATE_TOPIC, readSetting, topicsOf } from './settings.mjs';

const db = new DynamoDBClient({});
/** The kinds a list shows today; HD-06 adds documents. */
const LISTED = ['question', 'article', 'link', 'document'];
const MOST_SENT = 100;
const MOST_OFTEN = 4;
const MOST_TYPED = 100;
const TEXT_LENGTH = 160;

/** Every row of one group, to the end, at half the price of a latest read. */
async function listRows(tenantId, pk, prefix) {
  const rows = [];
  let start;
  do {
    const out = await db.send(new QueryCommand({
      TableName: process.env.HELP_DESK_TABLE,
      KeyConditionExpression: prefix ? 'pk = :pk AND begins_with(sk, :v)' : 'pk = :pk',
      ExpressionAttributeValues: { ':pk': { S: pk }, ...(prefix ? { ':v': { S: prefix } } : {}) },
      ExclusiveStartKey: start,
    }));
    rows.push(...(out.Items ?? []).map((i) => unmarshall(i)).filter((r) => ownsRow(r, tenantId)));
    start = out.LastEvaluatedKey;
  } while (start);
  return rows;
}

/** The answers this person may see, of the kinds a list shows. */
async function visible({ tenantId, me, isHr }) {
  const all = await listRows(tenantId, keys.item(tenantId, 'x').pk, 'ITEM#');
  return all.filter((r) => mayUseItem(r, me, isHr) && LISTED.includes(r.kind));
}
const newest = (a, b) => {
  const [x, y] = [String(a.confirmed_at ?? ''), String(b.confirmed_at ?? '')];
  if (x !== y) return x > y ? -1 : 1;
  return a.item_id < b.item_id ? -1 : 1;
};
const searchable = (r) => r.searchable !== false;
const unzip = (row) => gunzipSync(row.words).toString('utf8');
/** A search row counts only when it holds the published words. */
const current = (row, item) => row && searchable(item) && row.version === item.published_version;

// ---------------------------------------------------------------- words

const SMALL = new Set(('a an and any are ca can do does for from get have how i in is it many me much my of on or the there to we what when where who will with wo you your '
  + 'ain cant did dont has im ive was whats wont').split(' '));
/** "n't", "'s" and the like, at the end of a word only. */
const ENDING = /(?<=\p{L})(?:n['’]t|['’](?:s|m|d|re|ve|ll))(?![\p{L}\p{N}])/gu;
const wordsOf = (text) => String(text ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(ENDING, '').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
/** A typed word of four letters or more loses one final "s". */
const stem = (w) => ([...w].length >= 4 && w.endsWith('s') ? w.slice(0, -1) : w);
/** One or two characters must be the whole word; anything longer is the start of one. */
const matches = (typed, word) => ([...typed].length <= 2 ? word === typed : word.startsWith(typed));

function parse(q) {
  const all = wordsOf(q);
  const telling = all.filter((w) => !SMALL.has(w));
  const wanted = [...new Set((telling.length ? telling : all).map(stem))];
  return { all: all.map(stem), wanted, need: Math.ceil((wanted.length * 2) / 3) };
}
const together = (all, words) => words.some((_w, i) => all.every((t, n) => i + n < words.length && matches(t, words[i + n])));

/** Where the first word found starts in a one-line text, counted in characters; null when none is in it. */
function firstFound(text, wanted) {
  for (const m of text.matchAll(/[\p{L}\p{M}\p{N}]+(?:['’][\p{L}\p{M}\p{N}]+)*/gu)) {
    if (wordsOf(m[0]).some((w) => wanted.some((t) => matches(t, w)))) return [...text.slice(0, m.index)].length;
  }
  return null;
}
const oneLine = (text) => String(text ?? '').replace(/\s+/g, ' ').trim();
/** At most 160 characters of one line, around `at` or from the start, cut at spaces, with "…" where something is cut off. */
function piece(text, at = null) {
  const c = [...text];
  if (c.length <= TEXT_LENGTH) return text;
  let start = Math.max(0, Math.min((at ?? 0) - 60, c.length - (TEXT_LENGTH - 1)));
  if (start > 0 && c[start - 1] !== ' ') {
    const space = c.indexOf(' ', start);
    if (space >= 0 && space < c.length - 1) start = space + 1;
  }
  const lead = start > 0 ? '…' : '';
  let end = c.length;
  if (end - start > TEXT_LENGTH - lead.length) {
    end = start + TEXT_LENGTH - lead.length - 1;
    const hard = end;
    while (end > start && c[end] !== ' ') end -= 1;
    if (end === start) end = hard; // one word longer than the whole piece
  }
  return `${lead}${c.slice(start, end).join('').trim()}${end < c.length ? '…' : ''}`;
}

const listed = (r, text, page = null) => ({
  id: r.item_id, kind: r.kind, title: r.title, text, confirmed_at: r.confirmed_at ?? null, confirmed_by_name: r.confirmed_by_name ?? null,
  ...(r.kind === 'link' ? { url: r.url } : {}), ...(r.kind === 'document' ? { page } : {}),
});
/** The page of the first word found in the words of a PDF; null when none is in them. */
function pageOf(item, body, wanted) {
  if (item.kind !== 'document' || item.file?.type !== 'application/pdf') return null;
  for (const m of body.matchAll(/[\p{L}\p{M}\p{N}]+(?:['’][\p{L}\p{M}\p{N}]+)*/gu)) {
    if (wordsOf(m[0]).some((w) => wanted.some((t) => matches(t, w)))) return body.slice(0, m.index).split('\f').length;
  }
  return null;
}

// ---------------------------------------------------------------- the four calls

const topicsNow = async (tenantId) => topicsOf((await readSetting(tenantId, 'TOPICS')).value);

/** The welcome line, the shown topics with "Something private" last, and up to four questions, one from each topic in turn. */
export async function home(ctx) {
  const { tenantId } = ctx;
  const [page, topics, items] = await Promise.all([readSetting(tenantId, 'PAGE'), topicsNow(tenantId), visible(ctx)]);
  const shown = topics.filter((t) => t.shown === true);
  const questions = items.filter((r) => r.kind === 'question').sort(newest);
  const queues = shown.map((t) => questions.filter((r) => r.topic_id === t.id));
  const often = [];
  while (often.length < MOST_OFTEN && queues.some((q) => q.length)) {
    for (const queue of queues) if (queue.length && often.length < MOST_OFTEN) often.push(queue.shift());
  }
  return json(200, {
    welcome: page.value.welcome,
    topics: [...shown, PRIVATE_TOPIC].map((t) => ({ id: t.id, name: t.name })),
    often: often.map((r) => ({ id: r.item_id, title: r.title })),
  });
}

async function byWords(ctx, typed) {
  const { tenantId } = ctx;
  const { all, wanted, need } = parse(typed);
  if (!wanted.length) return json(200, { total: 0, items: [] });
  const items = await visible(ctx);
  const byItem = new Map();
  for (const row of await listRows(tenantId, keys.searchPart(tenantId, 'x', 1).pk)) {
    if (!byItem.has(row.item_id)) byItem.set(row.item_id, []);
    byItem.get(row.item_id).push(row);
  }
  const found = [];
  for (const item of items) {
    const parts = (byItem.get(item.item_id) ?? []).filter((row) => current(row, item))
      .sort((a, b) => Number(a.sk.split('#').pop()) - Number(b.sk.split('#').pop()));
    const body = parts.map(unzip).join('');
    const title = wordsOf(item.title);
    const places = [[title, 5], [item.kind === 'link' ? wordsOf(item.summary) : [], 3], [wordsOf(body), 1]];
    let hits = 0;
    let score = 0;
    for (const t of wanted) {
      const best = places.find(([words]) => words.some((w) => matches(t, w)));
      if (best) { hits += 1; score += best[1]; }
    }
    if (hits < need) continue;
    if (together(all, title)) score += 5;
    found.push({ item, body, score });
  }
  found.sort((a, b) => b.score - a.score || newest(a.item, b.item));
  return json(200, {
    total: found.length,
    items: found.slice(0, MOST_SENT).map(({ item, body }) => {
      if (item.kind === 'link') return listed(item, piece(oneLine(item.summary)));
      const text = oneLine(body);
      return listed(item, piece(text, firstFound(text, wanted)), pageOf(item, body, wanted));
    }),
  });
}

async function byTopic(ctx, id) {
  const { tenantId } = ctx;
  const topic = id === PRIVATE_TOPIC.id ? undefined : (await topicsNow(tenantId)).find((t) => t.shown === true && t.id === id);
  if (!topic) return json(200, { topic: null, total: 0, items: [] });
  const found = (await visible(ctx)).filter((r) => r.topic_id === topic.id).sort(newest);
  const sent = found.slice(0, MOST_SENT);
  const textOf = async (item) => {
    if (item.kind === 'link') return piece(oneLine(item.summary));
    if (!searchable(item)) return '';
    const row = await readRow(keys.searchPart(tenantId, item.item_id, 1), tenantId, { latest: false });
    return current(row, item) ? piece(oneLine(unzip(row))) : '';
  };
  const items = [];
  for (let i = 0; i < sent.length; i += 10) {
    items.push(...(await Promise.all(sent.slice(i, i + 10).map(async (r) => listed(r, await textOf(r))))));
  }
  return json(200, { topic: { id: topic.id, name: topic.name }, total: found.length, items });
}

export async function search(ctx) {
  const { q, topic } = ctx.event.queryStringParameters ?? {};
  const bad = json(400, { error: 'BAD_QUERY' });
  if ((q === undefined) === (topic === undefined)) return bad;
  if (topic !== undefined) return byTopic(ctx, topic);
  const typed = q.trim();
  const length = [...typed].length; // a picture sign is one character
  return length < 1 || length > MOST_TYPED ? bad : byWords(ctx, typed);
}

/** Adds one to a count of the South African month, on a row that names no person and no answer. */
export async function count(tenantId, field) {
  const { pk, sk } = keys.month(tenantId, new Date(Date.now() + 2 * 3600_000).toISOString().slice(0, 7));
  await db.send(new UpdateItemCommand({
    TableName: process.env.HELP_DESK_TABLE,
    Key: { pk: { S: pk }, sk: { S: sk } },
    UpdateExpression: 'SET tenant_id = :t ADD #f :one',
    ExpressionAttributeNames: { '#f': field },
    ExpressionAttributeValues: { ':t': { S: tenantId }, ':one': { N: '1' } },
  }));
}
/** HR and Administrators open answers to check them, and are not counted. */
export const counted = ({ isHr, isAdmin }) => !isHr && !isAdmin;

/** One answer: the item row the access check has just read, and the version of it that is published. */
export async function openItem(ctx) {
  const { tenantId, row, event } = ctx;
  const version = await readRow(keys.itemVersion(tenantId, row.item_id, row.published_version), tenantId);
  if (!version) throw new Error('The version is missing');
  const topic = (await topicsNow(tenantId)).find((t) => t.shown === true && t.id === row.topic_id);
  const f = version.file;
  const words = row.kind === 'link' ? { summary: version.summary, url: version.url } : row.kind === 'document' ? { file: f ? { name: f.name, type: f.type, size: f.size, ...(f.pages === undefined ? {} : { pages: f.pages }), has_words: f.has_words } : null } : LISTED.includes(row.kind) ? { words: version.words ?? '' } : {};
  // A paused company may look but not change. A count that fails never hides the answer.
  if (counted(ctx) && !refuseWhilePaused(event)) {
    try { await count(tenantId, 'answers_opened'); } catch (err) {
      console.error(JSON.stringify({ level: 'ERROR', message: 'HELP_DESK_COUNT_FAILED', error: err?.name ?? 'Error', call: event.routeKey }));
    }
  }
  return json(200, {
    id: row.item_id, kind: row.kind, title: row.title, ...words, topic: topic ? { id: topic.id, name: topic.name } : null,
    confirmed_at: row.confirmed_at ?? null, confirmed_by_name: row.confirmed_by_name ?? null,
  });
}

/** "Yes, this answered my question". Counting is all it does, so a count that fails fails the call. */
export async function helped(ctx) {
  if (counted(ctx)) await count(ctx.tenantId, 'answers_helped');
  return json(200, {});
}
