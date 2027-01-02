/**
 * NH-545: the help desk's reads of a question, moved out of access.mjs, questions.mjs and hr-questions.mjs with no change in behaviour (they export them
 * again), so a function that only reads does not carry the writes and the sign-in list with it. The one rule for reading a question is mayRead.
 */
import { DynamoDBClient, GetItemCommand, QueryCommand } from '@aws-sdk/client-dynamodb';
import { unmarshall } from '@aws-sdk/util-dynamodb';
import { displayName } from '../people-values.mjs';
import { ownsRow, tenantKey } from '../tenant.mjs';
import * as keys from './keys.mjs';
import { groupsOf, standInsOf, standardValue, topicsOf } from './settings.mjs';

const db = new DynamoDBClient({});
const PERSON_KEY = /^TENANT#([^#]+)#PERSON#([A-Za-z0-9-]{1,64})$/;
const PROFILE_FIELDS = ['pk', 'sk', 'tenant_id', 'person_id', 'status', 'department', 'user_sub', 'first_name', 'last_name', 'preferred_name'];
export const GONE = ['LEFT', 'WITHDRAWN'];

/** One row of this company, the latest unless the caller lists (NH-462). */
export async function readRow(key, tenantId, { latest = true } = {}) {
  const out = await db.send(new GetItemCommand({ TableName: process.env.HELP_DESK_TABLE, Key: { pk: { S: key.pk }, sk: { S: key.sk } }, ConsistentRead: latest }));
  const row = out.Item ? unmarshall(out.Item) : null;
  return ownsRow(row, tenantId) ? row : null;
}
export const settingValue = async (tenantId, name) => (await readRow(keys.settingActive(tenantId, name), tenantId))?.value ?? null;

/** One person's profile: a Query that names its fields, the only read of a person's rows the role allows. */
export async function readProfile(tenantId, personId) {
  const names = Object.fromEntries(PROFILE_FIELDS.map((f) => [`#${f}`, f]));
  const out = await db.send(new QueryCommand({
    TableName: process.env.CORE_PEOPLE_TABLE,
    KeyConditionExpression: '#pk = :pk AND #sk = :sk',
    ProjectionExpression: Object.keys(names).join(', '),
    Select: 'SPECIFIC_ATTRIBUTES',
    ExpressionAttributeNames: names,
    ExpressionAttributeValues: { ':pk': { S: tenantKey(tenantId, 'PERSON', personId) }, ':sk': { S: 'PROFILE' } },
    ConsistentRead: true,
  }));
  const row = out.Items?.[0] ? unmarshall(out.Items[0]) : null;
  return ownsRow(row, tenantId) ? row : null;
}

/** The caller's own record: { kind: 'none' } (truly none), { kind: 'bad' } (two, a damaged key, left or withdrawn) or { kind: 'ok', personId, department }. */
export async function readMe(tenantId, sub) {
  if (!sub) return { kind: 'none' };
  const out = await db.send(new QueryCommand({
    TableName: process.env.CORE_PEOPLE_TABLE,
    IndexName: 'by_signin',
    KeyConditionExpression: '#s = :s AND #t = :t',
    ExpressionAttributeNames: { '#s': 'user_sub', '#t': 'tenant_id' },
    ExpressionAttributeValues: { ':s': { S: sub }, ':t': { S: tenantId } },
    Limit: 2,
  }));
  const found = out.Items ?? [];
  if (found.length === 0) return { kind: 'none' };
  const m = PERSON_KEY.exec(found[0].pk?.S ?? '');
  if (found.length > 1 || !m || m[1] !== tenantId || found[0].sk?.S !== 'PROFILE') return { kind: 'bad' };
  const profile = await readProfile(tenantId, m[2]);
  if (!profile || GONE.includes(profile.status)) return { kind: 'bad' };
  return { kind: 'ok', personId: m[2], department: profile.department, profile };
}

const isTime = (t) => typeof t === 'string' && t !== '';
/** The later of the moments; null when one is missing, so a damaged setting names nobody. */
const latest = (...times) => (times.every(isTime) ? times.reduce((a, b) => (a > b ? a : b)) : null);
const earliest = (times) => { const real = times.filter(isTime); return real.length ? real.reduce((a, b) => (a < b ? a : b)) : null; };
export const sastDay = (now) => new Date(now + 2 * 3600_000).toISOString().slice(0, 10);
const dayStart = (day) => new Date(`${day}T00:00:00.000+02:00`).toISOString();

export async function readNamed(tenantId) {
  const [topics, groups, standIns] = await Promise.all(['TOPICS', 'GROUPS', 'STAND_INS'].map((n) => settingValue(tenantId, n)));
  // A company that never saved its topics has the standard ones, all answered by everyone in HR.
  return { topics: topicsOf(topics ?? standardValue('TOPICS')), groups: groupsOf(groups), standIns: standInsOf(standIns), today: sastDay(Date.now()) };
}

/** The moment this person was named for the topic, by name or through a group; null when they are not. */
function namedDirectly(named, topic, personId) {
  const times = [];
  for (const a of topic.answerers ?? []) {
    if (a.kind === 'person' && a.id === personId) times.push(a.since);
    if (a.kind !== 'group') continue;
    for (const m of named.groups.find((g) => g.id === a.id)?.members ?? []) if (m.person_id === personId) times.push(latest(a.since, m.since));
  }
  return earliest(times);
}

function namedSince(named, topic, personId, askerId) {
  const times = [namedDirectly(named, topic, personId)];
  for (const s of named.standIns) {
    if (s.person_id !== personId || s.away_id === askerId || named.today < s.from || named.today > s.to) continue;
    const away = namedDirectly(named, topic, s.away_id);
    if (away) times.push(latest(s.since, dayStart(s.from), away));
  }
  return earliest(times);
}
export const namedAnywhere = (named, personId) => named.topics.some((t) => namedSince(named, t, personId) !== null) || (named.hrAway?.get(personId) ?? []).length > 0;

/** The entries of today that let this person stand in for someone the setting marks as HR. */
export const markedToday = (named, personId) => named.standIns.filter((s) => s.person_id === personId && s.away_in_hr === true && named.today >= s.from && named.today <= s.to);
/** Since when HR's stand-in may read a question of "everyone in HR"; null when they may not. */
function hrStandInSince(named, head, personId) {
  const topic = head.topic_id ? named.topics.find((t) => t.id === head.topic_id) : null;
  if (head.topic_id && (!topic || (topic.answerers ?? []).length)) return null;
  return earliest((named.hrAway?.get(personId) ?? []).filter((s) => s.away_id !== head.asker_id)
    .map((s) => latest(s.since, dayStart(s.from), ...(topic && topic.hr_since !== undefined ? [topic.hr_since] : []))));
}

/** The one rule for reading a question from the HR side. */
export function mayRead(head, named, { personId, isHr }) {
  if (personId && personId === head.asker_id) return false;
  if (Array.isArray(head.limit) && !(personId && head.limit.includes(personId))) return false;
  if (isHr) return true;
  if (!personId) return false;
  if (head.handed_to === personId) return true;
  const topic = head.topic_id ? named.topics.find((t) => t.id === head.topic_id) : null;
  const since = topic ? namedSince(named, topic, personId, head.asker_id) : null;
  if (since !== null && head.topic_since >= since) return true;
  const hrSince = hrStandInSince(named, head, personId);
  return hrSince !== null && isTime(head.topic_since) && head.topic_since >= hrSince;
}

/** The caller of a question call: their own record, or null for a damaged one, two records, or one who left. */
export async function readAsker(ctx) {
  ctx.me = await readMe(ctx.tenantId, ctx.sub);
  return ctx.me.kind === 'bad' ? null : ctx.me;
}

// ---------------------------------------------------------------- messages and people

/** One look at each person for each call, 20 at a time. */
export function peopleOf(tenantId) {
  const known = new Map();
  const one = (id) => { if (!known.has(id)) known.set(id, readProfile(tenantId, id)); return known.get(id); };
  const present = async (ids) => {
    const out = [];
    for (let i = 0; i < ids.length; i += 20) out.push(...await Promise.all(ids.slice(i, i + 20).map(async (id) => ({ id, p: await one(id) }))));
    return out.filter(({ p }) => p && !GONE.includes(p.status));
  };
  return { present, valid: async (ids) => (await present(ids)).filter(({ p }) => p.user_sub) };
}
export function titleOf(words) {
  const line = String(words ?? '').split(/\r?\n/).map((l) => l.replace(/\s+/g, ' ').trim()).find(Boolean) ?? '';
  const all = [...line];
  if (all.length <= 60) return line;
  const at = all.slice(0, 60).lastIndexOf(' ');
  return `${(at > 0 ? all.slice(0, at) : all.slice(0, 59)).join('')}\u2026`;
}

export async function* messages(tenantId, id, size, prefix = keys.message(tenantId, id, 'x', 'x').sk.slice(0, 4), pk = keys.question(tenantId, id).pk, newestFirst = false) {
  let start;
  do {
    const out = await db.send(new QueryCommand({
      TableName: process.env.HELP_DESK_TABLE, KeyConditionExpression: 'pk = :pk AND begins_with(sk, :m)', ExpressionAttributeValues: { ':pk': { S: pk }, ':m': { S: prefix } },
      ConsistentRead: true, Limit: size, ExclusiveStartKey: start, ...(newestFirst ? { ScanIndexForward: false } : {}),
    }));
    for (const i of out.Items ?? []) { const row = unmarshall(i); if (ownsRow(row, tenantId)) yield row; }
    start = out.LastEvaluatedKey;
  } while (start);
}
export async function firstMessage(tenantId, id) { for await (const m of messages(tenantId, id, 1)) return m; return null; }
export const wordsOf = (m) => (typeof m?.words === 'string' ? m.words : '');

// ---------------------------------------------------------------- HR's lists

export const TABS = { hr: 'WAITING', employee: 'EMPLOYEE', closed: 'CLOSED' };
const [MOST, SEARCHED] = [2000, 300];
export const PAGE = 20;
export async function many(list, work) {
  const out = [];
  for (let i = 0; i < list.length; i += 20) out.push(...await Promise.all(list.slice(i, i + 20).map(work)));
  return out;
}

export const topicNow = (h, named) => (h.topic_id ? { id: h.topic_id, name: (h.topic?.id === h.topic_id ? h.topic.name : named.topics.find((t) => t.id === h.topic_id)?.name) ?? null } : null);
/** One tab's rows this person may read, in its own order. */
export async function tabRows(ctx, named, tab) {
  const rows = [];
  let start;
  do {
    const out = await db.send(new QueryCommand({
      TableName: process.env.HELP_DESK_TABLE, IndexName: 'hr_list', KeyConditionExpression: 'hr_pk = :p', ExpressionAttributeValues: { ':p': { S: keys.hrList(ctx.tenantId, TABS[tab], 'x', 'x').hr_pk } },
      ScanIndexForward: tab !== 'closed', ExclusiveStartKey: start,
    }));
    rows.push(...(out.Items ?? []).map((i) => unmarshall(i)).filter((r) => ownsRow(r, ctx.tenantId) && r.sk === 'HEAD' && mayRead(r, named, { personId: ctx.me.personId, isHr: ctx.isHr })));
    start = out.LastEvaluatedKey;
  } while (start && rows.length <= MOST);
  return { rows: rows.slice(0, MOST), capped: rows.length > MOST };
}
const fold = (s) => String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('en').split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** The same rows read again and judged again, so nothing is shown from an index that is a moment behind. */
export const stillThere = async ({ tenantId, me, isHr }, named, tab, rows) => (await many(rows, (h) => readRow(keys.question(tenantId, h.question_id), tenantId))).filter((h) => h && h.state === TABS[tab] && mayRead(h, named, { personId: me.personId, isHr }));
export const askerName = async (people, h) => { const [p] = await people.present([h.asker_id]); return p ? displayName(p.p) : null; };
/** The rows of one tab that hold every word typed: in the asker's name, the topic or the first message. Only the first 300 are looked at. */
export async function searchRows(ctx, named, tab, all, q, { people = peopleOf(ctx.tenantId), first = new Map() } = {}) {
  const rows = await stillThere(ctx, named, tab, all.slice(0, SEARCHED));
  const typed = fold(q);
  const hits = await many(rows, async (h) => {
    const m = await firstMessage(ctx.tenantId, h.question_id);
    first.set(h.question_id, m);
    const has = [await askerName(people, h), topicNow(h, named)?.name, wordsOf(m)].flatMap(fold);
    return typed.length > 0 && typed.every((t) => has.some((w) => w.startsWith(t)));
  });
  return { rows: rows.filter((_h, i) => hits[i]), searchedAll: all.length <= SEARCHED, first };
}
/** A question's title and topic as the list shows them (NH-545: for the phone). */
export const titleAndTopic = async (tenantId, h, named, first) => ({ title: titleOf(wordsOf(first?.get(h.question_id) ?? await firstMessage(tenantId, h.question_id))), topic: topicNow(h, named) });

