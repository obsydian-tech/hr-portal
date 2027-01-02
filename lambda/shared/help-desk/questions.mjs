/**
 * NH-465 (HD-08): an employee asks HR, reads their own questions, writes back, says it is sorted or not, and finds the private page.
 * Who may call is in access.mjs (the asker only). No word of a question, no title and no extra answer is ever on the question row or in a log line;
 * nothing goes to the event line and no MAIL row is written. One place in this file lists messages, one lists by person, one writes in a transaction.
 */
import { createHash } from 'node:crypto';
import { DynamoDBClient, QueryCommand, TransactWriteItemsCommand } from '@aws-sdk/client-dynamodb';
import { marshall, unmarshall } from '@aws-sdk/util-dynamodb';
import { json } from '../hr-group.mjs';
import { displayName } from '../people-values.mjs';
import { ownsRow } from '../tenant.mjs';
import { bodyOf, mayRead, mayUseItem, readRow, sastDay } from './access.mjs';
import * as keys from './keys.mjs';
import { filesOf, idsIn, openFile, shownFiles, withFiles } from './question-files.mjs';
import { count, counted } from './search.mjs';
import { firstMessage, messages, peopleOf, titleOf, wordsOf } from './reading.mjs';
export { firstMessage, messages, peopleOf, titleOf, wordsOf } from './reading.mjs';
import { groupsOf, readSetting, standInsOf, topicCopy, topicsOf } from './settings.mjs';

const db = new DynamoDBClient({});
export const ID = /^[A-Za-z0-9_-]{1,64}$/;
export const REQUEST = /^[A-Za-z0-9_-]{8,64}$/;
const MOST_LISTED = 200;
export const TRIES = 3;
const WEEK = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const NUMBERS = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];

export const plain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
export const hash = (...parts) => createHash('sha256').update(JSON.stringify(parts)).digest();
export const letters = (bytes, n) => [...bytes].slice(0, n).map((b) => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join('');
export const mark = (...parts) => hash(...parts).toString('hex').slice(0, 24);
export const invalid = (field) => json(400, { error: 'INVALID_FIELD', field });
const formChanged = () => json(409, { error: 'FORM_CHANGED' });
const stale = () => json(409, { error: 'STALE_VERSION' });
export const say = (message, tenantId, id, state) => console.log(JSON.stringify({ level: 'INFO', message, tenant_id: tenantId, question_id: id, state }));
export const body = (ctx) => { const b = bodyOf(ctx.event); return plain(b) ? b : {}; };

// ---------------------------------------------------------------- settings and who can read

export async function settingsOf(tenantId) {
  const types = ['TOPICS', 'GROUPS', 'STAND_INS', 'TIMES', 'PAGE'];
  const [topics, groups, standIns, times, page] = (await Promise.all(types.map((t) => readSetting(tenantId, t)))).map((r) => r.value);
  return { topics: topicsOf(topics), times, page, named: { topics: topicsOf(topics), groups: groupsOf(groups), standIns: standInsOf(standIns), today: sastDay(Date.now()) } };
}
export const strip = (named, id) => ({
  ...named, topics: named.topics.map((t) => ({ ...t, answerers: (t.answerers ?? []).filter((a) => !(a.kind === 'person' && a.id === id)) })),
  groups: named.groups.map((g) => ({ ...g, members: (g.members ?? []).filter((m) => m.person_id !== id) })),
});
/** Who else can read a question, by the one rule of access.mjs. { hr, names, ids }: ids go into `seen` only. */
export async function readersOf(head, named, people) {
  const others = (ids) => [...new Set(ids)].filter((id) => typeof id === 'string' && ID.test(id) && id !== head.asker_id);
  if (Array.isArray(head.limit)) {
    const found = await people.valid(others(head.limit));
    return { hr: false, names: found.map(({ p }) => displayName(p)), ids: found.map(({ id }) => `person ${id}`) };
  }
  const topic = head.topic_id ? named.topics.find((t) => t.id === head.topic_id) : null;
  const answerers = topic?.answerers ?? [];
  const may = (id, n) => mayRead(head, n, { personId: id, isHr: false });
  const only = (a) => ({ ...named, standIns: [], topics: topic ? [{ ...topic, answerers: [a] }] : [] });
  const direct = answerers.filter((a) => a.kind === 'person' && may(a.id, only(a))).map((a) => a.id);
  const standing = named.standIns.map((s) => s.person_id).filter((id) => id && may(id, strip(named, id)));
  // HR's stand-in (NH-470, 6.2), by the stored mark alone: only on a question that everyone in HR answers.
  const marked = named.standIns.filter((s) => s.away_in_hr === true && named.today >= s.from && named.today <= s.to);
  const byMark = { ...named, hrAway: new Map(marked.map((s) => [s.person_id, marked.filter((x) => x.person_id === s.person_id)])) };
  const forHr = answerers.length ? [] : marked.map((s) => s.person_id).filter((id) => may(id, byMark));
  const persons = await people.valid(others([...direct, ...standing, ...forHr, head.handed_to]));
  const names = persons.map(({ p }) => displayName(p));
  const ids = persons.map(({ id }) => `person ${id}`);
  const done = new Set();
  for (const a of answerers.filter((x) => x.kind === 'group')) {
    const group = named.groups.find((g) => g.id === a.id);
    if (!group || done.has(a.id)) continue;
    const members = others((group.members ?? []).map((m) => m.person_id)).filter((id) => may(id, only(a)));
    for (let i = 0; i < members.length; i += 10) if ((await people.valid(members.slice(i, i + 10))).length) { done.add(a.id); names.push(group.name); ids.push(`group ${a.id}`); break; }
  }
  return { hr: true, names, ids };
}
export const shown = ({ hr, names }) => ({ hr, names });
const seenOf = (readers, ...more) => mark(readers.hr, [...readers.ids].sort(), ...more);

/** What the form says about one topic (null for none), read as of `moment`. */
async function formOf(topic, set, people, personId, moment) {
  const readers = await readersOf({ asker_id: personId, topic_id: topic?.id ?? '', topic_since: moment }, set.named, people);
  return { readers: shown(readers), seen: seenOf(readers, topic ? topicCopy(topic) : null, daysFor(topic, set)) };
}
export const daysFor = (topic, set) => topic?.reply_days ?? set.times.reply_days;

// ---------------------------------------------------------------- dates and sentences

const utc = (day) => new Date(`${day}T00:00:00.000Z`);
function replyBy(moment, days, workingDays) {
  let at = utc(sastDay(Date.parse(moment))).getTime();
  const works = Array.isArray(workingDays) && workingDays.length ? workingDays : ['MON', 'TUE', 'WED', 'THU', 'FRI'];
  for (let left = days; left > 0;) { at += 86_400_000; if (works.includes(WEEK[new Date(at).getUTCDay()])) left -= 1; }
  return new Date(at).toISOString().slice(0, 10);
}
function sentence(head, page) {
  const today = sastDay(Date.now());
  if (head.state !== 'WAITING' || typeof head.reply_by !== 'string' || head.reply_by < today) return null;
  const d = utc(head.reply_by);
  const date = `${DAY_NAMES[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}${head.reply_by.slice(0, 4) === today.slice(0, 4) ? '' : ` ${head.reply_by.slice(0, 4)}`}`;
  const n = head.reply_days;
  const number = NUMBERS[n] || String(n);
  return page.after_send.replaceAll('{days} working days', n === 1 ? 'one working day' : `${number} working days`).replaceAll('{days}', number).replaceAll('{date}', date);
}
// ---------------------------------------------------------------- reads

const line = (head, first) => ({
  id: head.question_id, title: titleOf(wordsOf(first)), topic: head.topic?.name ?? null, state: head.state ?? null, hr_last: head.hr_last ?? null, closed_by: head.closed_by ?? null,
  asked_at: head.asked_at ?? null, changed_at: head.changed_at ?? null,
});

async function view(ctx, head, set) {
  const { tenantId, me } = ctx;
  const s = set ?? await settingsOf(tenantId);
  const all = [];
  for await (const m of messages(tenantId, head.question_id)) all.push(m);
  const readers = await readersOf(head, s.named, peopleOf(tenantId));
  const mine = (m) => (m.side ? m.side === 'asker' : m.by === head.asker_id);
  return {
    ...line(head, all[0]), extra: all[0]?.extra ?? [], reply_by: head.reply_by ?? null, reply_days: head.reply_days ?? null, version: head.version ?? null,
    readers: shown(readers), seen: seenOf(readers), after_send: sentence(head, s.page), ...(head.source === 'hr' ? { added_by: head.added_by_name ?? null } : {}),
    messages: all.map((m) => ({ id: m.message_id, side: mine(m) ? 'asker' : 'hr', name: mine(m) ? displayName(me.profile) : m.by_name ?? null, at: m.at ?? null, words: wordsOf(m), files: shownFiles(m.files), ...(!mine(m) && m.kind === 'ask' ? { kind: 'ask' } : {}) })),
  };
}

// ---------------------------------------------------------------- writes

/** Taken off the day index when it closes. */
export const { OFF_THE_DAY } = keys;
const CROSSED = ['ConditionalCheckFailed', 'TransactionConflict'];
/** true when saved, false when somebody else's write came first: read again. */
export async function save(rows) {
  try {
    await db.send(new TransactWriteItemsCommand({ TransactItems: rows }));
    return true;
  } catch (err) {
    if (err?.name === 'TransactionCanceledException' && (err.CancellationReasons ?? []).some((r) => CROSSED.includes(r.Code))) return false;
    throw err;
  }
}
export const put = (row) => ({ Put: { TableName: process.env.HELP_DESK_TABLE, Item: marshall(row, { removeUndefinedValues: true }), ConditionExpression: 'attribute_not_exists(pk)' } });
export function change(head, fields) {
  const names = { '#v': 'version', '#t': 'tenant_id' };
  const values = { ':v': head.version, ':t': head.tenant_id };
  const set = [];
  const gone = [];
  Object.entries(fields).forEach(([k, v], i) => { names[`#f${i}`] = k; if (v === undefined) gone.push(`#f${i}`); else { values[`:f${i}`] = v; set.push(`#f${i} = :f${i}`); } });
  const k = keys.question(head.tenant_id, head.question_id);
  return { Update: { TableName: process.env.HELP_DESK_TABLE, Key: marshall(k), UpdateExpression: `SET ${set.join(', ')}${gone.length ? ` REMOVE ${gone.join(', ')}` : ''}`, ConditionExpression: '#v = :v AND #t = :t', ExpressionAttributeNames: names, ExpressionAttributeValues: marshall(values) } };
}
export const waiting = (tenantId, id, moment, days, works) => {
  const by = replyBy(moment, days, works);
  return { state: 'WAITING', waiting_since: moment, reply_by: by, reply_days: days, closed_at: null, closed_by: null, ...keys.hrList(tenantId, 'WAITING', moment, id), ...keys.byDay(tenantId, by, id) };
};

/**
 * NH-467: the one mark a saved reply leaves on its question. No version, moment or place in a list moves, and nothing says where the answer is.
 * Only while the question has no limit, by what mayRead means by one: a list. It goes in the same transaction as the item.
 */
export const markSaved = (head) => ({ Update: {
  TableName: process.env.HELP_DESK_TABLE, Key: marshall(keys.question(head.tenant_id, head.question_id)), UpdateExpression: 'SET #s = :yes',
  ConditionExpression: '#t = :t AND (attribute_not_exists(#l) OR NOT attribute_type(#l, :list))',
  ExpressionAttributeNames: { '#s': 'saved_answer', '#t': 'tenant_id', '#l': 'limit' }, ExpressionAttributeValues: marshall({ ':yes': true, ':t': head.tenant_id, ':list': 'L' }),
} });

// ---------------------------------------------------------------- checking what is sent

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\p{Cs}]/u;
const BREAK = /[\n\r\u2028\u2029]/;
const goodNumber = (v) => typeof v === 'number' && Math.abs(v) <= 999_999_999_999_999 && (v === 0 || Math.abs(v) >= 0.000001);
export const goodWords = (w, max) => typeof w === 'string' && w.trim() !== '' && [...w.trim()].length <= max && !CONTROL.test(w);
const realDay = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;
const FITS = {
  text: (v) => goodWords(v, 200) && !BREAK.test(v), long_text: (v) => goodWords(v, 2000), date: realDay, number: goodNumber, choice: (v, q) => (q.choices ?? []).includes(v), yes_no: (v) => typeof v === 'boolean',
};
const empty = (v) => v === undefined || v === null || (typeof v === 'string' && v.trim() === '');
const tidy = (v) => (typeof v === 'string' ? v.trim() : v);
const extraIn = (b) => (plain(b.extra) ? Object.fromEntries(Object.entries(b.extra).filter(([, v]) => !empty(v)).map(([k, v]) => [k, tidy(v)])) : {});
/** { bad } or { list }: the answers with their question as it is now. */
function checkExtra(b, topic) {
  if (b.extra !== undefined && b.extra !== null && !plain(b.extra)) return { bad: true };
  const given = extraIn(b);
  const asked = topic?.extra_questions ?? [];
  if (Object.keys(b.extra ?? {}).some((k) => !asked.some((q) => q.id === k))) return { bad: true };
  const list = [];
  for (const q of asked) {
    const v = given[q.id];
    if (v === undefined) { if (q.required) return { bad: true }; continue; }
    if (!FITS[q.kind]?.(v, q)) return { bad: true };
    list.push({ id: q.id, label: q.label, kind: q.kind, value: v });
  }
  return { list };
}
const sorted = (o) => Object.entries(o).sort(([a], [b]) => (a < b ? -1 : 1));

// ---------------------------------------------------------------- the seven calls

export async function askForm(ctx) {
  const set = await settingsOf(ctx.tenantId);
  const people = peopleOf(ctx.tenantId);
  const moment = new Date().toISOString();
  const topics = [];
  for (const t of set.topics.filter((x) => x.shown === true && x.id !== 'private')) topics.push({ id: t.id, name: t.name, extra_questions: t.extra_questions ?? [], ...await formOf(t, set, people, ctx.me.personId, moment) });
  return json(200, { topics, none: await formOf(null, set, people, ctx.me.personId, moment) });
}

export async function send(ctx) {
  const { tenantId, me } = ctx;
  const b = body(ctx);
  if (typeof b.request_id !== 'string' || !REQUEST.test(b.request_id)) return invalid('request_id');
  const id = `q_${letters(hash(tenantId, me.personId, b.request_id), 26)}`;
  const topicId = b.topic_id ?? '';
  const ids = idsIn(b);
  const before = async () => {
    const head = await readRow(keys.question(tenantId, id), tenantId);
    if (!head) return null;
    if (head.asker_id !== me.personId) throw new Error('Not this person\'s question');
    const first = await firstMessage(tenantId, id);
    const same = topicId === (head.topic_id ?? '') && typeof b.words === 'string' && b.words.trim() === wordsOf(first) && JSON.stringify(ids) === JSON.stringify(shownFiles(first?.files).map((f) => f.id))
      && JSON.stringify(sorted(extraIn(b))) === JSON.stringify(sorted(Object.fromEntries((first?.extra ?? []).map((e) => [e.id, e.value]))));
    return same ? json(200, await view(ctx, head)) : json(409, { error: 'REQUEST_USED', id });
  };
  const old = await before();
  if (old) return old;
  if (!goodWords(b.words, 4000)) return invalid('words');
  if (typeof topicId !== 'string') return invalid('topic_id');
  if (!ids) return invalid('files');
  const files = filesOf(ctx, ids, 'question');
  return withFiles(files, async (saved) => {
  for (let i = 0; i < TRIES; i += 1) {
    const moment = new Date().toISOString();
    const set = await settingsOf(tenantId);
    const topic = topicId === '' ? null : set.topics.find((t) => t.id === topicId && t.shown === true && t.id !== 'private');
    if (topic === undefined) return invalid('topic_id');
    const now = await formOf(topic, set, peopleOf(tenantId), me.personId, moment);
    if (b.seen !== now.seen) return formChanged();
    const { bad, list } = checkExtra(b, topic);
    if (bad) return invalid('extra');
    const wrong = await files.judge();
    if (wrong) return (await before()) ?? wrong;
    const head = {
      ...keys.question(tenantId, id), tenant_id: tenantId, question_id: id, asker_id: me.personId, topic_id: topicId, topic_since: moment, topic: topic ? topicCopy(topic) : null, asked_at: moment, changed_at: moment,
      hr_last: null, handed_to: null, limit: null, version: 1, source: 'asker', ...waiting(tenantId, id, moment, daysFor(topic, set), set.times.working_days), ...keys.byPerson(tenantId, me.personId, moment, id),
    };
    const mid = `m_${letters(hash(id, 'first'), 26)}`;
    const message = { ...keys.message(tenantId, id, moment, mid), tenant_id: tenantId, message_id: mid, by: me.personId, side: 'asker', at: moment, words: b.words.trim(), files: files.entries(), extra: list };
    if (await save([put(head), put(message), ...files.rows(id, mid, moment)])) {
      saved();
      say('QUESTION_ASKED', tenantId, id, head.state);
      await countAfter(ctx, b.after_item);
      return json(201, await view(ctx, head, set));
    }
    const lost = await before();
    if (lost) return lost;
  }
  return stale();
  });
}
async function countAfter(ctx, itemId) {
  if (typeof itemId !== 'string' || !ID.test(itemId)) return;
  try {
    if (counted(ctx) && mayUseItem(await readRow(keys.item(ctx.tenantId, itemId), ctx.tenantId), ctx.me, ctx.isHr)) await count(ctx.tenantId, 'asked_after');
  } catch (err) { console.error(JSON.stringify({ level: 'ERROR', message: 'HELP_DESK_COUNT_FAILED', error: err?.name ?? 'Error', call: ctx.event.routeKey })); }
}

/** The person's own questions, newest asked first. One more than the most listed is enough to say there are more. */
async function ownRows({ tenantId, me }) {
  const heads = [];
  let start;
  do {
    const out = await db.send(new QueryCommand({
      TableName: process.env.HELP_DESK_TABLE, IndexName: 'by_person', KeyConditionExpression: 'person_pk = :p', ExpressionAttributeValues: { ':p': { S: keys.byPerson(tenantId, me.personId, 'x', 'x').person_pk } },
      ScanIndexForward: false, ExclusiveStartKey: start,
    }));
    heads.push(...(out.Items ?? []).map((i) => unmarshall(i)).filter((r) => ownsRow(r, tenantId) && r.asker_id === me.personId && r.sk === 'HEAD'));
    start = out.LastEvaluatedKey;
  } while (start && heads.length <= MOST_LISTED);
  return heads;
}
export async function mine(ctx) {
  const { tenantId } = ctx;
  const heads = await ownRows(ctx);
  const kept = heads.slice(0, MOST_LISTED);
  const questions = [];
  for (let i = 0; i < kept.length; i += 10) questions.push(...await Promise.all(kept.slice(i, i + 10).map(async (h) => line(h, await firstMessage(tenantId, h.question_id)))));
  const closed = (q) => (q.state === 'CLOSED' ? 1 : 0);
  questions.sort((a, b) => closed(a) - closed(b) || (String(a.changed_at ?? '') < String(b.changed_at ?? '') ? 1 : -1));
  return json(200, { questions, more: heads.length > MOST_LISTED });
}

// ---------------------------------------------------------------- NH-467: what HR wrote back, for the employee's Today

const [REPLIES, SHOWN_FOR, FIRST_WORDS] = [3, 14 * 86_400_000, 100];
/** The first words of a message on one line, cut at a space. */
function opening(words) {
  const all = [...words.replace(/\s+/g, ' ').trim()];
  if (all.length <= FIRST_WORDS) return all.join('');
  const at = all.slice(0, FIRST_WORDS + 1).lastIndexOf(' ');
  return `${all.slice(0, at > 0 ? at : FIRST_WORDS).join('')}\u2026`;
}
const newestMessage = async (tenantId, id) => { for await (const m of messages(tenantId, id, 1, undefined, undefined, true)) return m; return null; };
const old = (moment) => !(Date.now() - Date.parse(moment) <= SHOWN_FOR);
/** At most three of the person's questions where the last word is HR's: a reply for 14 days, a question back while HR still waits. */
export async function replied(ctx) {
  const { tenantId } = ctx;
  const heads = (await ownRows(ctx)).slice(0, MOST_LISTED).sort((a, b) => String(b.changed_at ?? '').localeCompare(String(a.changed_at ?? '')));
  const found = [];
  for (const h of heads) {
    // Closing moves changed_at past the reply, so only stop once no later question can hold a newer one.
    if (found.length === REPLIES && String(h.changed_at ?? '') <= found[REPLIES - 1].at) break;
    const closed = h.state === 'CLOSED';
    if (h.state === 'WAITING' || (closed && (h.closed_by === 'asker' || h.hr_last === 'ask'))) continue;
    if (old(h.changed_at) && !(h.state === 'EMPLOYEE' && h.hr_last === 'ask')) continue;
    const m = await newestMessage(tenantId, h.question_id);
    if (!m || (m.side ? m.side === 'asker' : m.by === h.asker_id)) continue;
    const kind = m.kind === 'ask' ? 'ask' : 'reply';
    if (kind === 'ask' ? closed : old(m.at)) continue;
    found.push({ head: h, id: h.question_id, kind, words: opening(wordsOf(m)), at: m.at });
    found.sort((a, b) => String(b.at).localeCompare(String(a.at)));
    found.length = Math.min(found.length, REPLIES);
  }
  return Promise.all(found.map(async ({ head, id, kind, words, at }) => ({ id, title: titleOf(wordsOf(await firstMessage(tenantId, head.question_id))), kind, words, at })));
}

export const one = async (ctx) => json(200, await view(ctx, ctx.row));

/** Writing back, sorted and not sorted. `words` may be '' for an outcome. */
async function act(ctx, kind, b, words, ids) {
  const { tenantId, me } = ctx;
  const id = ctx.row.question_id;
  const k = keys.once(tenantId, id, `asker-${b.request_id}`);
  const what = mark(kind, words, ...(ids.length ? [ids] : []));
  const says = words !== '' || ids.length > 0;
  const files = filesOf(ctx, ids, 'question');
  return withFiles(files, async (saved) => {
  let head = ctx.row;
  for (let i = 0; i < TRIES; i += 1) {
    if (i > 0) head = await readRow(keys.question(tenantId, id), tenantId);
    const sent = await readRow(k, tenantId);
    if (sent) return sent.what === what ? json(200, await view(ctx, await readRow(keys.question(tenantId, id), tenantId))) : json(409, { error: 'REQUEST_USED', id });
    const moment = new Date().toISOString();
    const set = await settingsOf(tenantId);
    if (says && b.seen !== seenOf(await readersOf(head, set.named, peopleOf(tenantId)))) return formChanged();
    if (!says && kind === 'sorted' && head.state === 'CLOSED' && head.closed_by === 'asker') return json(200, await view(ctx, head, set));
    if (!says && kind === 'not_sorted' && head.state === 'WAITING') return json(200, await view(ctx, head, set));
    if (kind === 'sorted' && b.version !== head.version) return stale();
    const wrong = await files.judge();
    if (wrong) {
      const now = await readRow(k, tenantId); // the same request may have been saved a moment ago
      if (now) continue;
      return wrong;
    }
    const topic = set.topics.find((t) => t.id === head.topic_id);
    const next = kind === 'sorted'
      ? { state: 'CLOSED', closed_at: moment, closed_by: 'asker', ...keys.hrList(tenantId, 'CLOSED', moment, id), ...OFF_THE_DAY }
      : head.state === 'WAITING' ? {} : waiting(tenantId, id, moment, daysFor(topic, set), set.times.working_days);
    const mid = `m_${letters(hash(id, b.request_id), 26)}`;
    const rows = [
      change(head, { ...next, changed_at: moment, version: head.version + 1 }),
      ...(says ? [put({ ...keys.message(tenantId, id, moment, mid), tenant_id: tenantId, message_id: mid, by: me.personId, side: 'asker', at: moment, words, files: files.entries() })] : []),
      ...files.rows(id, mid, moment),
      put({ ...k, tenant_id: tenantId, what, expires_at: Math.floor(Date.now() / 1000) + 86_400 }),
    ];
    if (await save(rows)) {
      saved();
      say(kind === 'reply' ? 'QUESTION_REPLIED' : 'QUESTION_OUTCOME', tenantId, id, next.state ?? head.state);
      return json(200, await view(ctx, await readRow(keys.question(tenantId, id), tenantId), set));
    }
  }
  return stale();
  });
}

export async function reply(ctx) {
  const b = body(ctx);
  if (typeof b.request_id !== 'string' || !REQUEST.test(b.request_id)) return invalid('request_id');
  const ids = idsIn(b);
  if (!(ids?.length && empty(b.words)) && !goodWords(b.words, 4000)) return invalid('words');
  if (!ids) return invalid('files');
  return act(ctx, 'reply', b, empty(b.words) ? '' : b.words.trim(), ids);
}
export async function outcome(ctx) {
  const b = body(ctx);
  if (typeof b.request_id !== 'string' || !REQUEST.test(b.request_id)) return invalid('request_id');
  if (!['sorted', 'not_sorted'].includes(b.outcome)) return invalid('outcome');
  if (!empty(b.words) && !goodWords(b.words, 4000)) return invalid('words');
  if (b.outcome === 'sorted' && !Number.isInteger(b.version)) return invalid('version');
  const ids = idsIn(b);
  if (!ids) return invalid('files');
  return act(ctx, b.outcome, b, empty(b.words) ? '' : b.words.trim(), ids);
}
export const file = (ctx) => openFile(ctx, 'asker');

export async function privateContacts(ctx) {
  const value = (await readSetting(ctx.tenantId, 'PRIVATE')).value;
  const people = [];
  for (const p of (Array.isArray(value.people) ? value.people : []).slice(0, 2)) {
    const [found] = ID.test(p?.person_id ?? '') ? await peopleOf(ctx.tenantId).present([p.person_id]) : [];
    if (found) people.push({ name: displayName(found.p), job_title: p.job_title || null, phone: p.phone || null, email: p.email || null, in_hr: p.in_hr === true });
  }
  return json(200, { people, outside: value.outside_route === true ? { kind: 'ccma' } : null });
}
