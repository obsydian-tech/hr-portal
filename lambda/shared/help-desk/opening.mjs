/** NH-470 (HD-13): the two private people, opening and closing, the "ready" list, and what the server adds to a stand-in. */
import { DynamoDBClient, QueryCommand, TransactWriteItemsCommand } from '@aws-sdk/client-dynamodb';
import { marshall, unmarshall } from '@aws-sdk/util-dynamodb';
import { json } from '../hr-group.mjs';
import { displayName } from '../person-requests.mjs';
import { tenantKey } from '../tenant.mjs';
import { hrPeopleOf, inHrNow } from './access.mjs';
import * as keys from './keys.mjs';
import { countPeople, recordsOf, refusalOf, saverNames } from './people.mjs';
import { PRIVATE_TOPIC, countryOf, groupsOf, isOpen, readActive, standInNow, standInsOf, standardValue, today, topicsOf } from './settings.mjs';

const db = new DynamoDBClient({});
const stale = async (tenantId, type) => json(409, { error: 'STALE_VERSION', version: (await readActive(tenantId, type))?.version ?? 0 });

// ---------------------------------------------------------------- writing a version

const NONE = { ConditionExpression: 'attribute_not_exists(pk)' };
const isVersion = (n) => ({ ConditionExpression: '#v = :v', ExpressionAttributeNames: { '#v': 'version' }, ExpressionAttributeValues: { ':v': { N: String(n) } } });
/** Writes the next version; answers why not: 'failed' (a check did not hold) or 'conflict' (two writes met). Any other failure is thrown. */
async function write(tenantId, type, expected, sub, at, value, more = {}, check = null) {
  const row = (k) => marshall({ ...k, tenant_id: tenantId, version: expected + 1, saved_by: sub, saved_at: at, value, ...more }, { removeUndefinedValues: true });
  const version = { Item: row(keys.settingVersion(tenantId, type, expected + 1)), ...NONE };
  const active = { Item: row({ ...keys.settingActive(tenantId, type), ...(type === 'PRIVATE' ? keys.byDay(tenantId, 'private', 'PRIVATE') : {}) }), ...(expected === 0 ? NONE : isVersion(expected)) };
  try {
    await db.send(new TransactWriteItemsCommand({ TransactItems: [
      { Put: { TableName: process.env.HELP_DESK_TABLE, ...version } },
      { Put: { TableName: process.env.HELP_DESK_TABLE, ...active } },
      ...(check ? [{ ConditionCheck: { TableName: process.env.HELP_DESK_TABLE, ...check } }] : []),
    ] }));
    return null;
  } catch (err) {
    const codes = err?.name === 'TransactionCanceledException' ? (err.CancellationReasons ?? []).map((r) => r?.Code) : [];
    if (codes.includes('ConditionalCheckFailed')) return 'failed';
    if (codes.includes('TransactionConflict')) return 'conflict';
    throw err;
  }
}
const checkOf = (tenantId, type, cond) => ({ Key: marshall(keys.settingActive(tenantId, type)), ...cond });

// ---------------------------------------------------------------- the two people

/** The people as they are now: what is wrong with them, and fresh copies. `two`: two are needed. A failed read is thrown. */
async function judge(tenantId, people, two) {
  const problems = [];
  if (people.length > 1 && people[0].person_id === people[1].person_id) problems.push({ path: 'people.1.person_id', code: 'SAME_PERSON' });
  if (people.length < 2 && two) problems.push({ path: 'people', code: 'TWO_NEEDED' });
  const found = await recordsOf(tenantId, people.map((p) => p.person_id), ['work_email']);
  people.forEach((p, i) => { const code = refusalOf(found.get(p.person_id)); if (code) problems.push({ path: `people.${i}.person_id`, code }); });
  if (problems.some((p) => p.path !== 'people') || !people.length) return { problems, people: [] };
  const hr = new Set((await hrPeopleOf(tenantId, { switchedOff: true })).map((p) => p.sub));
  const copies = people.map((p) => {
    const r = found.get(p.person_id);
    return { person_id: p.person_id, phone: p.phone.trim(), name: displayName(r), job_title: r.job_title ?? null, email: r.work_email || null, in_hr: hr.has(r.user_sub) };
  });
  if (copies.length === 2 && copies.every((p) => p.in_hr)) problems.push({ path: 'people', code: 'ONE_OUTSIDE_HR' });
  return { problems, people: copies };
}

/** PUT and "standard" of PRIVATE. Fewer than two people only while closed, and that is checked in the transaction itself. */
export async function savePrivate(tenantId, sub, value, expected) {
  const few = value.people.length < 2;
  for (let tries = 0; tries < 2; tries += 1) {
    const now = (await readActive(tenantId, 'PRIVATE'))?.version ?? 0;
    if (now !== expected) return json(409, { error: 'STALE_VERSION', version: now });
    const open = few ? await readActive(tenantId, 'OPEN') : null;
    const { problems, people } = await judge(tenantId, value.people, few && isOpen(open?.value));
    if (problems.length) return json(400, { error: 'INVALID_SETTING', problems });
    const next = { people, outside_route: value.outside_route };
    const closed = open ? { ConditionExpression: '#v = :v AND #value.#open = :no', ExpressionAttributeNames: { '#v': 'version', '#value': 'value', '#open': 'open' }, ExpressionAttributeValues: { ':v': { N: String(open.version) }, ':no': { BOOL: false } } } : NONE;
    const no = await write(tenantId, 'PRIVATE', expected, sub, new Date().toISOString(), next, {}, few ? checkOf(tenantId, 'OPEN', closed) : null);
    if (!no) return json(200, { version: expected + 1, value: next, confirmed: false });
    if (!few) { if (no === 'conflict') throw Object.assign(new Error('Two writes met'), { name: 'TransactionCanceledException' }); return stale(tenantId, 'PRIVATE'); }
  }
  return stale(tenantId, 'PRIVATE');
}

export async function confirmPrivate(tenantId, sub, expected) {
  for (let tries = 0; tries < 2; tries += 1) {
    const row = await readActive(tenantId, 'PRIVATE');
    if ((row?.version ?? 0) !== expected) return json(409, { error: 'STALE_VERSION', version: row?.version ?? 0 });
    const { problems, people } = await judge(tenantId, row?.value?.people ?? [], true);
    if (problems.length) return json(409, { error: 'NOT_READY_TO_CONFIRM', problems });
    const value = { people, outside_route: row.value.outside_route === true };
    const at = new Date().toISOString();
    if (!(await write(tenantId, 'PRIVATE', expected, sub, at, value, { confirmed: true, confirmed_by: sub, confirmed_at: at }))) {
      return json(200, { version: expected + 1, value, confirmed: true, saved_at: at, saved_by_name: (await saverNames(tenantId, [sub])).get(sub) ?? null });
    }
  }
  return stale(tenantId, 'PRIVATE');
}

/** What stands in the way of opening, by the people as they are now. */
async function openProblems(tenantId, row) {
  const { problems } = await judge(tenantId, row?.value?.people ?? [], true);
  return row?.confirmed === true ? problems : [...problems, { path: 'people', code: 'NOT_CONFIRMED' }];
}

export async function closeOrOpen(tenantId, sub, expected, open) {
  for (let tries = 0; tries < 2; tries += 1) {
    const now = (await readActive(tenantId, 'OPEN'))?.version ?? 0;
    if (now !== expected) return json(409, { error: 'STALE_VERSION', version: now });
    let check = null;
    if (open) {
      const row = await readActive(tenantId, 'PRIVATE');
      const problems = await openProblems(tenantId, row);
      if (problems.length) return json(409, { error: 'NOT_READY_TO_OPEN', problems });
      check = checkOf(tenantId, 'PRIVATE', { ConditionExpression: '#v = :v AND #c = :yes', ExpressionAttributeNames: { '#v': 'version', '#c': 'confirmed' }, ExpressionAttributeValues: { ':v': { N: String(row.version) }, ':yes': { BOOL: true } } });
    }
    if (!(await write(tenantId, 'OPEN', expected, sub, new Date().toISOString(), { open }, {}, check))) return json(200, { version: expected + 1, open });
  }
  return stale(tenantId, 'OPEN');
}

// ---------------------------------------------------------------- the checklist

async function publishedAnswer(tenantId) {
  let start;
  do {
    const page = await db.send(new QueryCommand({
      TableName: process.env.HELP_DESK_TABLE, KeyConditionExpression: 'pk = :pk AND begins_with(sk, :i)', ExpressionAttributeValues: { ':pk': { S: tenantKey(tenantId, 'ITEMS') }, ':i': { S: 'ITEM#' } },
      ConsistentRead: true, ...(start ? { ExclusiveStartKey: start } : {}),
    }));
    const row = (page.Items ?? []).map((i) => unmarshall(i)).find((r) => r.tenant_id === tenantId && r.state === 'PUBLISHED');
    if (row) return row;
    start = page.LastEvaluatedKey;
  } while (start);
  return null;
}
/** One question in any state, by its keys alone. */
async function anyQuestion(tenantId) {
  for (const state of ['WAITING', 'EMPLOYEE', 'CLOSED']) {
    const page = await db.send(new QueryCommand({
      TableName: process.env.HELP_DESK_TABLE, IndexName: 'hr_list', KeyConditionExpression: 'hr_pk = :pk', ProjectionExpression: 'pk, sk', ExpressionAttributeValues: { ':pk': { S: tenantKey(tenantId, 'STATE', state) } }, Limit: 1,
    }));
    if (page.Items?.length) return true;
  }
  return false;
}
async function everyTopicAnswered(tenantId, topics, groups) {
  const ids = (t) => t.answerers.flatMap((a) => (a.kind === 'person' ? [a.id] : (groups.find((g) => g.id === a.id)?.members ?? []).map((m) => m.person_id)));
  const shown = topics.filter((t) => t.shown);
  if (shown.some((t) => !t.answerers.length) && !(await hrPeopleOf(tenantId)).length) return false;
  const named = shown.filter((t) => t.answerers.length);
  const found = await recordsOf(tenantId, named.flatMap(ids));
  return named.every((t) => ids(t).some((id) => refusalOf(found.get(id)) === null));
}

export async function readyList(tenantId) {
  const [topicsRow, groupsRow, priv, open] = await Promise.all(['TOPICS', 'GROUPS', 'PRIVATE', 'OPEN'].map((t) => readActive(tenantId, t)));
  const topics = topicsOf(topicsRow?.value ?? standardValue('TOPICS', await countryOf(tenantId)));
  const answered = await everyTopicAnswered(tenantId, topics, groupsOf(groupsRow?.value));
  const problems = await openProblems(tenantId, priv);
  const answer = await publishedAnswer(tenantId);
  const tested = await anyQuestion(tenantId);
  const people = await countPeople(tenantId);
  const names = await saverNames(tenantId, [topicsRow?.saved_by, priv?.saved_by, answer?.confirmed_by]);
  const confirmed = priv?.confirmed === true;
  const saver = { by: names.get(topicsRow?.saved_by) ?? null, at: topicsRow?.saved_at ?? null };
  return {
    open: isOpen(open?.value), version: open?.version ?? 0, private_confirmed: confirmed,
    checks: {
      topics: { done: (topicsRow?.version ?? 0) > 0, ...saver },
      answerers: { done: answered, ...saver },
      private: { done: !problems.length, by: confirmed ? names.get(priv.saved_by) ?? null : null, at: confirmed ? priv.saved_at : null, ...(problems.length ? { problems } : {}) },
      answer: { done: !!answer, by: names.get(answer?.confirmed_by) ?? null, at: answer?.confirmed_at ?? null },
      test: { done: tested, by: null, at: null },
    },
    topics: topics.filter((t) => t.shown).length + [PRIVATE_TOPIC].length,
    people,
  };
}

// ---------------------------------------------------------------- stand-ins

/** `since` and `away_in_hr`: the server's own, for every entry at every save. */
export async function standInFacts(tenantId, value, current, at) {
  const was = standInsOf(current);
  const hr = await inHrNow(tenantId, value.stand_ins.map((s) => s.away_id));
  return { stand_ins: value.stand_ins.map((s) => {
    const old = standInNow(was, s);
    const away = hr.has(s.away_id);
    const kept = old?.since && old.to >= today() && !(away && old.away_in_hr !== true);
    return { away_id: s.away_id, person_id: s.person_id, from: s.from, to: s.to, since: kept ? old.since : at, away_in_hr: away };
  }) };
}
