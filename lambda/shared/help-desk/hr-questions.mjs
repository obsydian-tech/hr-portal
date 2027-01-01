/** NH-466 (HD-09): HR's side of a question. The reading rule is access.mjs's mayRead, the writer is questions.mjs. */
import { DynamoDBClient, PutItemCommand, QueryCommand } from '@aws-sdk/client-dynamodb';
import { marshall, unmarshall } from '@aws-sdk/util-dynamodb';
import { json } from '../hr-group.mjs';
import { displayName } from '../people-values.mjs';
import { notFound, ownsRow, tenantKey } from '../tenant.mjs';
import { GONE, hrPeopleOf, isStuck, judgeAgain, markedToday, mayRead, namedAnywhere, readMe, readNamed, readRow, sastDay, withLive } from './access.mjs';
import * as keys from './keys.mjs';
import { recordsOf } from './people.mjs';
import { ID, OFF_THE_DAY, REQUEST, body, change, firstMessage, goodWords, hash, invalid, letters, mark, messages, peopleOf, put, readersOf, save, say, shown, strip, titleOf, wordsOf } from './questions.mjs';
import { filesOf, idsIn, openFile, shownFiles, withFiles } from './question-files.mjs';
import { PAGE, TABS, askerName, many, searchRows, stillThere, tabRows, topicNow } from './reading.mjs';
import { isOpen, readSetting } from './settings.mjs';

const db = new DynamoDBClient({});
const TRIES = 3;
const refused = (field, code) => json(400, { error: 'INVALID_FIELD', field, code });
const conflict = (error) => json(409, { error });
const now = () => new Date().toISOString();

// ---------------------------------------------------------------- shown the same everywhere

const lateDays = (h) => { const today = sastDay(Date.now()); return h.state === 'WAITING' && typeof h.reply_by === 'string' && h.reply_by < today ? Math.round((Date.parse(today) - Date.parse(h.reply_by)) / 86_400_000) : 0; };
const limited = (h) => Array.isArray(h.limit);

/** Who answers this question: only somebody who may read it as the one named for it, whether or not they are in HR. */
export async function answeredBy(h, named, people) {
  if (h.handed_to) {
    const [p] = await people.valid([h.handed_to]);
    return p ? { kind: 'person', id: p.id, name: displayName(p.p) } : { kind: 'nobody', id: null, name: null };
  }
  const topic = h.topic_id ? named.topics.find((t) => t.id === h.topic_id) : null;
  for (const a of topic?.answerers ?? []) {
    const may = (id) => mayRead(h, { ...named, standIns: [], topics: [{ ...topic, answerers: [a] }] }, { personId: id, isHr: false });
    if (a.kind === 'person' && may(a.id)) {
      const [p] = await people.valid([a.id]);
      if (p) return { kind: 'person', id: a.id, name: displayName(p.p) };
    }
    const group = a.kind === 'group' ? named.groups.find((g) => g.id === a.id) : null;
    if (group) {
      const members = await people.valid([...new Set((group.members ?? []).map((m) => m.person_id))].filter(may));
      if (members.length) return { kind: 'group', id: a.id, name: group.name, members: members.map(({ p }) => displayName(p)) };
    }
  }
  // NH-472: whoever answered it left, and nobody is named for it now.
  if (h.came_back) return { kind: 'nobody', id: null, name: null };
  return { kind: limited(h) ? 'limited' : 'hr', id: null, name: null };
}
async function standing(h, named, people) {
  const out = [];
  for (const s of named.standIns) {
    // Judged by this entry alone. HR's own stand-in is told by the stored mark, as readersOf tells the employee: opening a question never reads the sign-in list for HR.
    const hrAway = new Map([[s.person_id, markedToday(named, s.person_id).filter((x) => x === s)]]);
    if (!s.person_id || !mayRead(h, { ...strip(named, s.person_id), standIns: [s], hrAway }, { personId: s.person_id, isHr: false }) || h.handed_to === s.person_id) continue;
    const [p] = await people.valid([s.person_id]);
    const [away] = await people.present([s.away_id]);
    if (p) out.push({ name: displayName(p.p), for: away ? displayName(away.p) : null });
  }
  return out;
}

// ---------------------------------------------------------------- somebody left (NH-472, section 3)

/** The rows of one state, oldest first, as the index has them; `after` and `most` for a part of them. */
export async function headsOf(tenantId, state, { after = null, most = Infinity } = {}) {
  const rows = [];
  let start;
  do {
    const out = await db.send(new QueryCommand({
      TableName: process.env.HELP_DESK_TABLE, IndexName: 'hr_list', KeyConditionExpression: `hr_pk = :p${after ? ' AND hr_sk > :a' : ''}`,
      ExpressionAttributeValues: { ':p': { S: keys.hrList(tenantId, state, 'x', 'x').hr_pk }, ...(after ? { ':a': { S: after } } : {}) }, ExclusiveStartKey: start,
    }));
    rows.push(...(out.Items ?? []).map((i) => unmarshall(i)).filter((r) => ownsRow(r, tenantId) && r.sk === 'HEAD'));
    start = out.LastEvaluatedKey;
  } while (start && rows.length < most);
  return rows.slice(0, most);
}
/**
 * What takes a question from somebody who left, on condition of its version: `handed` empties handed_to and writes one event row,
 * `mark` says who left it with nobody. Nothing else of the question moves.
 */
export function takeBack(tenantId, h, who, { handed, mark }) {
  const at = now();
  const nid = `e_${letters(hash(h.question_id, 'left', h.version, who.person_id), 26)}`;
  return [
    change(h, { ...(handed ? { handed_to: null } : {}), ...(mark ? { came_back: { person_id: who.person_id, name: who.name, left_on: who.left_on } } : {}), version: h.version + 1 }),
    ...(handed ? [put({ ...keys.note(tenantId, h.question_id, at, nid), tenant_id: tenantId, note_id: nid, event: 'left', by: null, at, before: { person_id: who.person_id }, after: { person_id: null } })] : []),
  ];
}
/** One warning for each leaver, newest first, over the waiting rows this caller may read. */
function cameBack(rows) {
  const by = new Map();
  for (const { came_back: c } of rows) if (c) by.set(c.person_id, { name: c.name, left_on: c.left_on ?? null, count: (by.get(c.person_id)?.count ?? 0) + 1 });
  return [...by.values()].sort((a, b) => String(b.left_on ?? '').localeCompare(String(a.left_on ?? '')));
}

// ---------------------------------------------------------------- the list

export async function list(ctx) {
  const { tenantId, event } = ctx;
  const query = event.queryStringParameters ?? {};
  const tab = query.tab || 'hr';
  if (!Object.hasOwn(TABS, tab)) return invalid('tab');
  const q = String(query.q ?? '').trim();
  if (q && (q.length < 2 || q.length > 60)) return invalid('q');
  if (query.page && !/^[1-9]\d{0,5}$/.test(query.page)) return invalid('page');
  const named = ctx.named ?? await readNamed(tenantId); // looked at live for HR's stand-in by questionSide (NH-470)
  const people = peopleOf(tenantId);
  const read = {};
  for (const t of [...new Set(['hr', 'employee', tab])]) read[t] = await tabRows(ctx, named, t);
  const mine = read[tab].rows;
  await people.present([...new Set(mine.map((h) => h.handed_to).filter(Boolean))]);
  const by = new Map();
  for (const h of mine) by.set(h.question_id, await answeredBy(h, named, people));
  const topics = new Map();
  const answerers = new Map();
  for (const h of mine) {
    const t = topicNow(h, named);
    topics.set(t?.id ?? 'none', t ?? { id: 'none', name: null });
    const a = by.get(h.question_id);
    if (a.id) answerers.set(`${a.kind}:${a.id}`, { kind: a.kind, id: a.id, name: a.name });
  }
  let rows = mine.filter((h) => (!query.topic || (h.topic_id || 'none') === query.topic) && (!query.answered_by || query.answered_by === `${by.get(h.question_id).kind}:${by.get(h.question_id).id}`));
  let searchedAll = true;
  const first = new Map();
  const again = (list) => stillThere(ctx, named, tab, list);
  const nameOf = (h) => askerName(people, h);
  if (q) ({ rows, searchedAll } = await searchRows(ctx, named, tab, rows, q, { people, first }));
  const total = rows.length;
  const page = Math.min(Number(query.page || 1), Math.max(1, Math.ceil(total / PAGE)));
  rows = rows.slice((page - 1) * PAGE, page * PAGE);
  if (!q) rows = await again(rows);
  const questions = await many(rows, async (h) => ({
    id: h.question_id, title: titleOf(wordsOf(first.get(h.question_id) ?? await firstMessage(tenantId, h.question_id))), from: await nameOf(h), topic: topicNow(h, named), answered_by: (({ kind, id, name }) => ({ kind, id, name }))(await answeredBy(h, named, people)),
    asked_at: h.asked_at ?? null, reply_by: h.reply_by ?? null, late_days: lateDays(h), state: h.state, hr_last: h.hr_last ?? null, closed_by: h.closed_by ?? null, changed_at: h.changed_at ?? null, limited: limited(h),
  }));
  return json(200, {
    counts: { hr: read.hr.rows.length, employee: read.employee.rows.length }, capped: Object.values(read).some((r) => r.capped), questions, total, page, page_size: PAGE, searched_all: searchedAll,
    came_back: ctx.isHr ? cameBack(read.hr.rows) : [],
    choices: { topics: [...topics.values()], answered_by: [...answerers.values()] },
  });
}

// ---------------------------------------------------------------- one question: the only builder of an answer

export const callerName = (ctx) => {
  const c = ctx.event.requestContext.authorizer.jwt.claims;
  return (ctx.me.profile ? displayName(ctx.me.profile) : '') || [c.given_name, c.family_name].map((n) => String(n ?? '').trim()).filter(Boolean).join(' ') || null;
};
async function recordOpening(ctx, id) {
  const { tenantId, me, sub } = ctx;
  const row = { ...keys.opened(tenantId, id, me.personId ?? `s-${sub}`, sastDay(Date.now())), tenant_id: tenantId, person_id: me.personId ?? null, name: callerName(ctx), at: now() };
  try {
    await db.send(new PutItemCommand({ TableName: process.env.HELP_DESK_TABLE, Item: marshall(row), ConditionExpression: 'attribute_not_exists(pk)' }));
  } catch (err) { if (err?.name !== 'ConditionalCheckFailedException') throw err; }
}
const SHORT = ['pk', 'sk', 'tenant_id', 'person_id', 'status', 'first_name', 'last_name', 'preferred_name', 'job_title', 'department'];
const LONG = [...SHORT, 'manager_name', 'start_date', 'work_type'];
const ASKED = ['pk', 'sk', 'tenant_id', 'request_id', 'request_type', 'request_status', 'created_at'];
async function personRows(tenantId, personId, prefix, fields) {
  const rows = [];
  let start;
  do {
    const out = await db.send(new QueryCommand({
      TableName: process.env.CORE_PEOPLE_TABLE, KeyConditionExpression: '#pk = :pk AND begins_with(#sk, :sk)', ProjectionExpression: fields.map((f) => `#${f}`).join(', '), Select: 'SPECIFIC_ATTRIBUTES',
      ExpressionAttributeNames: Object.fromEntries(fields.map((f) => [`#${f}`, f])), ExpressionAttributeValues: { ':pk': { S: tenantKey(tenantId, 'PERSON', personId) }, ':sk': { S: prefix } }, ConsistentRead: true, ExclusiveStartKey: start,
    }));
    rows.push(...(out.Items ?? []).map((i) => unmarshall(i)).filter((r) => ownsRow(r, tenantId)));
    start = out.LastEvaluatedKey;
  } while (start);
  return rows;
}
async function factsOf(ctx, h, firstRow) {
  const { tenantId, isHr } = ctx;
  const [found] = await personRows(tenantId, h.asker_id, 'PROFILE', isHr ? LONG : SHORT);
  const p = found && !GONE.includes(found.status) ? found : null;
  const short = { name: (p ? displayName(p) : firstRow?.by_name) || null, job_title: p?.job_title ?? null, department: p?.department ?? null };
  if (!isHr) return short;
  const open = p ? (await personRows(tenantId, h.asker_id, 'REQ#', ASKED)).filter((r) => r.request_status === 'OPEN') : [];
  return {
    person_id: p ? h.asker_id : null, ...short, manager_name: p?.manager_name ?? null, start_date: p?.start_date ?? null, work_type: p?.work_type ?? null,
    requests: open.sort((a, b) => (a.created_at < b.created_at ? -1 : 1)).map((r) => ({ id: r.request_id, type: r.request_type })),
  };
}
async function hrRecords(tenantId) {
  const found = await many(await hrPeopleOf(tenantId), ({ sub }) => readMe(tenantId, sub));
  return new Set(found.filter((m) => m.kind === 'ok').map((m) => m.personId));
}
/** Everybody who could read this question if they were on its limit. */
async function chooseFrom(ctx, h, named) {
  const { tenantId } = ctx;
  const inHr = await hrRecords(tenantId);
  const topic = named.topics.find((t) => t.id === h.topic_id);
  const ids = new Set([...inHr, h.handed_to, ...(topic?.answerers ?? []).flatMap((a) => (a.kind === 'person' ? [a.id] : (named.groups.find((g) => g.id === a.id)?.members ?? []).map((m) => m.person_id))), ...named.standIns.map((s) => s.person_id)].filter(Boolean));
  await withLive(tenantId, named, ...ids);
  const may = [...ids].filter((id) => mayRead({ ...h, limit: [id] }, named, { personId: id, isHr: inHr.has(id) }));
  const rows = await recordsOf(tenantId, may);
  return may.filter((id) => rows.get(id)?.user_sub && !GONE.includes(rows.get(id).status)).map((id) => ({ person_id: id, name: displayName(rows.get(id)), job_title: rows.get(id).job_title ?? null, you: id === ctx.me.personId, on_limit: limited(h) && h.limit.includes(id) })).sort((a, b) => a.name.localeCompare(b.name, 'en'));
}

/** `ctx.row` has just been judged for this caller. The opening is written first; without it nothing is read. */
async function view(ctx) {
  const { tenantId, isHr, sub, event } = ctx;
  const h = ctx.row;
  const id = h.question_id ?? ctx.id;
  const head = { ...h, question_id: id };
  await recordOpening(ctx, id);
  const named = ctx.named;
  const people = peopleOf(tenantId);
  const said = [];
  for await (const m of messages(tenantId, id)) said.push(m);
  const kept = [];
  const kindOf = (row) => row.sk.split('#')[0];
  const hrPk = keys.note(tenantId, id, 'x', 'x').pk;
  for await (const r of messages(tenantId, id, undefined, 'NOTE#', hrPk)) if (!r.event && (isHr || (r.by_sub && r.by_sub === sub))) kept.push(r);
  const opened = [];
  if (isHr) for await (const r of messages(tenantId, id, undefined, 'OPEN#', hrPk)) if (kindOf(r) === 'OPEN') opened.push(r);
  const mine = (m) => (m.side ? m.side === 'asker' : m.by === head.asker_id);
  const person = await factsOf(ctx, head, said[0]);
  const by = await answeredBy(head, named, people);
  return {
    id, title: titleOf(wordsOf(said[0])), topic: topicNow(head, named), extra: said[0]?.extra ?? [], state: head.state ?? null, hr_last: head.hr_last ?? null, closed_by: head.closed_by ?? null, asked_at: head.asked_at ?? null,
    changed_at: head.changed_at ?? null, reply_by: head.reply_by ?? null, late_days: lateDays(head), version: head.version ?? null, limited: limited(head),
    messages: said.map((m) => ({ id: m.message_id, side: mine(m) ? 'asker' : 'hr', kind: mine(m) ? null : m.kind ?? 'reply', name: mine(m) ? person.name : m.by_name ?? null, at: m.at ?? null, words: wordsOf(m), files: shownFiles(m.files) })),
    notes: kept.map((n) => ({ id: n.note_id, name: n.by_name ?? null, at: n.at ?? null, words: wordsOf(n) })),
    ...(isHr ? { opened: opened.map((o) => ({ name: o.name ?? null, at: o.at ?? null })).sort((a, b) => (a.at < b.at ? 1 : -1)) } : {}),
    readers: shown(await readersOf(head, named, people)), answered_by: { ...by, stand_ins: await standing(head, named, people) }, person, can: { limit: isHr, assign: isHr },
    ...(isHr && event.routeKey.startsWith('GET ') && event.queryStringParameters?.with === 'readers' ? { choose: await chooseFrom(ctx, head, named) } : {}),
  };
}
export const one = async (ctx) => json(200, await view(ctx));
export const file = (ctx) => openFile(ctx, 'hr', () => recordOpening(ctx, ctx.row.question_id ?? ctx.id));
/** The question as it is now: read again and judged again first. */
const fresh = async (ctx, status = 200, more = {}) => (await judgeAgain(ctx)) ?? json(status, status === 200 ? { ...await view(ctx), ...more } : { ...more, question: await view(ctx) });
const stale = async (ctx) => json(409, { error: 'STALE_VERSION', question: await view(ctx) });

// ---------------------------------------------------------------- the writes

/** Has this person a list of questions of their own: in HR, or named for something while the help desk is open to staff. */
export const hasList = async (tenantId, named, { id, p }) => (await hrPeopleOf(tenantId)).some((x) => x.sub === p.user_sub) || (namedAnywhere(await withLive(tenantId, named, id), id) && isOpen((await readSetting(tenantId, 'OPEN')).value));
const good = (b) => (typeof b.request_id !== 'string' || !REQUEST.test(b.request_id) ? 'request_id' : null);
const wrote = (ctx) => ({ by: ctx.me.personId ?? null, by_sub: ctx.sub, by_name: callerName(ctx) });
export const eventRow = (ctx, h, event, moment, before, after) => {
  const nid = `e_${letters(hash(h.question_id, event, moment, h.version, ctx.sub), 26)}`;
  return put({ ...keys.note(ctx.tenantId, h.question_id, moment, nid), tenant_id: ctx.tenantId, note_id: nid, event, ...wrote(ctx), at: moment, before, after });
};

const answerWith = (kind) => async (ctx) => {
  const { tenantId, sub } = ctx;
  const b = body(ctx);
  const bad = good(b) ?? (Number.isInteger(b.version) ? null : 'version') ?? (goodWords(b.words, 4000) ? null : 'words') ?? (idsIn(b) ? null : 'files');
  if (bad) return invalid(bad);
  const id = ctx.row.question_id;
  const words = b.words.trim();
  const ids = idsIn(b);
  const k = keys.once(tenantId, id, `hr-${b.request_id}`);
  const what = mark(sub, kind, words, ...(ids.length ? [ids] : []));
  const files = filesOf(ctx, ids, 'reply', id);
  return withFiles(files, async (saved) => {
  for (let i = 0; i < TRIES; i += 1) {
    if (i > 0) { const no = await judgeAgain(ctx); if (no) return no; }
    const sent = await readRow(k, tenantId);
    if (sent) return sent.what === what ? fresh(ctx) : conflict('REQUEST_USED');
    const h = ctx.row;
    if (h.state === 'CLOSED') return conflict('QUESTION_CLOSED');
    if (b.version !== h.version || i === TRIES - 1) return stale(ctx);
    const wrong = await files.judge();
    if (wrong) { if (await readRow(k, tenantId)) continue; return wrong; }
    const at = now();
    const mid = `m_${letters(hash(id, 'hr', sub, b.request_id), 26)}`;
    const ok = await save([
      change(h, { state: 'EMPLOYEE', hr_last: kind, changed_at: at, came_back: undefined, version: h.version + 1, ...keys.hrList(tenantId, 'EMPLOYEE', at, id), ...OFF_THE_DAY, ...(kind === 'reply' && !h.first_reply_at ? { first_reply_at: at } : {}) }),
      put({ ...keys.message(tenantId, id, at, mid), tenant_id: tenantId, message_id: mid, by: ctx.me.personId ?? null, by_name: callerName(ctx), side: 'hr', kind, at, words, files: files.entries() }),
      ...files.rows(id, mid, at),
      put({ ...k, tenant_id: tenantId, what, expires_at: Math.floor(Date.now() / 1000) + 86_400 }),
    ]);
    if (ok) { saved(); say('QUESTION_ANSWERED', tenantId, id, 'EMPLOYEE'); return fresh(ctx); }
  }
  return stale(ctx);
  });
};
export const reply = answerWith('reply');
export const askBack = answerWith('ask');

export async function note(ctx) {
  const { tenantId, sub } = ctx;
  const b = body(ctx);
  const bad = good(b) ?? (goodWords(b.words, 4000) ? null : 'words');
  if (bad) return invalid(bad);
  const id = ctx.row.question_id;
  const words = b.words.trim();
  const k = keys.once(tenantId, id, `hr-${b.request_id}`);
  for (let i = 0; i < TRIES; i += 1) {
    const sent = await readRow(k, tenantId);
    if (sent) {
      const old = sent.note_id ? await readRow(keys.note(tenantId, id, sent.at, sent.note_id), tenantId) : null;
      return old && old.by_sub === sub && old.words === words ? fresh(ctx) : conflict('REQUEST_USED');
    }
    const at = now();
    const nid = `n_${letters(hash(id, 'note', sub, b.request_id), 26)}`;
    if (await save([
      put({ ...keys.note(tenantId, id, at, nid), tenant_id: tenantId, note_id: nid, ...wrote(ctx), at, words }),
      put({ ...k, tenant_id: tenantId, note_id: nid, at, expires_at: Math.floor(Date.now() / 1000) + 86_400 }),
    ])) { say('QUESTION_NOTE', tenantId, id, ctx.row.state); return fresh(ctx); }
  }
  throw new Error('The note could not be saved');
}

export async function assign(ctx) {
  const { tenantId } = ctx;
  const b = body(ctx);
  const [hasPerson, hasTopic] = [Object.hasOwn(b, 'person_id'), Object.hasOwn(b, 'topic_id')];
  if (!Number.isInteger(b.version)) return invalid('version');
  if (!hasPerson && !hasTopic) return invalid('person_id');
  if (hasPerson && b.person_id !== null && (typeof b.person_id !== 'string' || !ID.test(b.person_id))) return refused('person_id', 'UNKNOWN_PERSON');
  if (hasTopic && typeof b.topic_id !== 'string') return invalid('topic_id');
  for (let i = 0; i < TRIES; i += 1) {
    if (i > 0) { const no = await judgeAgain(ctx); if (no) return no; }
    const { row: h, named } = ctx;
    const moves = hasTopic && b.topic_id !== (h.topic_id ?? '');
    if (moves && !named.topics.some((t) => t.id === b.topic_id && t.shown === true && t.id !== 'private')) return invalid('topic_id');
    let more = {};
    if (hasPerson && b.person_id !== null) {
      if (b.person_id === h.asker_id) return refused('person_id', 'IS_ASKER');
      const [p] = await peopleOf(tenantId).present([b.person_id]);
      if (!p) return refused('person_id', 'UNKNOWN_PERSON');
      if (!p.p.user_sub) return refused('person_id', 'NO_SIGN_IN');
      if (limited(h) && !h.limit.includes(b.person_id)) return conflict('NOT_ON_LIMIT');
      more = { has_list: await hasList(tenantId, named, p) };
    }
    const handed = hasPerson ? b.person_id : moves ? null : h.handed_to ?? null;
    // "Everyone in HR" on a question with the mark takes the mark away, so it is a change (NH-472).
    if (!moves && handed === (h.handed_to ?? null) && !(hasPerson && h.came_back)) return fresh(ctx, 200, more);
    if (b.version !== h.version || i === TRIES - 1) return stale(ctx);
    const at = now();
    const next = { handed_to: handed, ...(moves ? { topic_id: b.topic_id, topic_since: at } : {}) };
    if (limited(h) && await isStuck(tenantId, { ...h, ...next }, named)) return conflict('NOBODY_LEFT');
    if (await save([
      change(h, { ...next, came_back: undefined, version: h.version + 1 }),
      ...(moves ? [eventRow(ctx, h, 'topic', at, { topic_id: h.topic_id ?? '' }, { topic_id: b.topic_id })] : []),
      ...(handed !== (h.handed_to ?? null) ? [eventRow(ctx, h, 'handed', at, { person_id: h.handed_to ?? null }, { person_id: handed })] : []),
    ])) { say('QUESTION_ASSIGNED', tenantId, h.question_id, h.state); return fresh(ctx, 200, more); }
  }
  return stale(ctx);
}

export async function limit(ctx) {
  const { tenantId, adminDoor } = ctx;
  const b = body(ctx);
  const people = b.people;
  const fine = Array.isArray(people) && people.length >= 1 && people.length <= 20 && people.every((p) => typeof p === 'string' && ID.test(p));
  if (!fine && !(people === null && !adminDoor)) return invalid('people');
  if (!adminDoor && !Number.isInteger(b.version)) return invalid('version');
  const asked = people && [...new Set(people)];
  let wanted = asked;
  for (let i = 0; i < TRIES; i += 1) {
    if (i > 0) {
      if (adminDoor) {
        [ctx.row, ctx.named] = [await readRow(keys.question(tenantId, ctx.row.question_id), tenantId), await readNamed(tenantId)];
        if (!ctx.row || ctx.row.asker_id === ctx.me.personId || !(await isStuck(tenantId, ctx.row, ctx.named))) return notFound();
      } else { const no = await judgeAgain(ctx); if (no) return no; }
    }
    const { row: h, named } = ctx;
    const same = wanted === null ? !limited(h) : limited(h) && h.limit.length === wanted.length && wanted.every((p) => h.limit.includes(p));
    if (same && !adminDoor) return fresh(ctx);
    if (!adminDoor && b.version !== h.version) return stale(ctx);
    if (adminDoor) {
      // Refusing the asker by name would tell the Administrator who asked, so whoever in HR cannot read it is left out without a word (NH-472, F-6).
      const hr = new Set((await hrPeopleOf(tenantId)).map((x) => x.sub));
      const inHr = (await peopleOf(tenantId).valid(asked)).filter(({ p }) => hr.has(p.user_sub));
      if (inHr.length !== asked.length) return invalid('people');
      wanted = asked.filter((personId) => mayRead({ ...h, limit: asked }, named, { personId, isHr: true }));
      if (!wanted.length) return invalid('people');
    }
    const next = { limit: wanted, handed_to: wanted && !wanted.includes(h.handed_to) ? null : h.handed_to ?? null };
    if (wanted && !adminDoor) {
      const after = { ...h, ...next };
      const valid = await peopleOf(tenantId).valid(wanted);
      await withLive(tenantId, named, ...wanted);
      const hr = valid.some(({ id }) => !mayRead(after, named, { personId: id, isHr: false })) ? new Set((await hrPeopleOf(tenantId)).map((x) => x.sub)) : new Set();
      const ok = valid.length === wanted.length && valid.every(({ id, p }) => (hr.has(p.user_sub) ? mayRead(after, named, { personId: id, isHr: true }) : mayRead(after, named, { personId: id, isHr: false })));
      if (!ok) return refused('people', 'CANNOT_READ');
    }
    const at = now();
    if (await save([change(h, { ...next, version: h.version + 1 }), eventRow(ctx, h, adminDoor ? 'freed' : wanted ? 'limited' : 'unlimited', at, { people: h.limit ?? null }, { people: wanted })])) {
      say('QUESTION_LIMITED', tenantId, h.question_id, h.state);
      if (adminDoor || !mayRead({ ...h, ...next }, named, { personId: ctx.me.personId, isHr: true })) return json(200, {});
      return fresh(ctx);
    }
  }
  return adminDoor ? json(409, { error: 'STALE_VERSION' }) : stale(ctx);
}

export async function close(ctx) {
  const { tenantId } = ctx;
  const b = body(ctx);
  if (!Number.isInteger(b.version)) return invalid('version');
  for (let i = 0; i < TRIES; i += 1) {
    if (i > 0) { const no = await judgeAgain(ctx); if (no) return no; }
    const h = ctx.row;
    if (h.state === 'CLOSED') return fresh(ctx);
    if (b.version !== h.version) return stale(ctx);
    if (!h.hr_last) return conflict('NO_REPLY_YET');
    const at = now();
    if (await save([change(h, { state: 'CLOSED', closed_at: at, closed_by: 'hr', changed_at: at, came_back: undefined, version: h.version + 1, ...keys.hrList(tenantId, 'CLOSED', at, h.question_id), ...OFF_THE_DAY })])) {
      say('QUESTION_CLOSED', tenantId, h.question_id, 'CLOSED');
      return fresh(ctx);
    }
  }
  return stale(ctx);
}
