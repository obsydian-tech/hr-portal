/**
 * NH-460 (HD-03) step A: the five settings calls of helpDeskHr. Who may call them is in access.mjs, unchanged; what a setting may hold and
 * how it is read is in settings.mjs. Every save is a new version row that is never changed afterwards.
 */
import { randomInt } from 'node:crypto';
import { DynamoDBClient, QueryCommand, TransactWriteItemsCommand } from '@aws-sdk/client-dynamodb';
import { marshall, unmarshall } from '@aws-sdk/util-dynamodb';
import { json } from '../hr-group.mjs';
import { rolesOf } from '../roles.mjs';
import { ownsRow, requireTenant } from '../tenant.mjs';
import { noStore, refusalFor } from './access.mjs';
import * as keys from './keys.mjs';
import { closeOrOpen, confirmPrivate, readyList, savePrivate, standInFacts } from './opening.mjs';
import { findPeople, peopleMap, recordsOf, refusalOf, saverNames } from './people.mjs';
import { noticesOf } from './private-refresh.mjs';
import { PRIVATE_TOPIC, SETTINGS, answerOf, check, countryOf, needsCountry, readActive, readSetting, settingName, standInNow, standardValue, trimmed } from './settings.mjs';

const db = new DynamoDBClient({});
const PAGE = 50;
const ID_LETTERS = 'abcdefghijklmnopqrstuvwxyz0123456789';
const newId = (prefix) => prefix + Array.from({ length: 10 }, () => ID_LETTERS[randomInt(ID_LETTERS.length)]).join('');

const bodyOf = (event) => {
  try { return JSON.parse(event.isBase64Encoded ? Buffer.from(event.body ?? '', 'base64').toString('utf8') : event.body ?? '{}') ?? {}; } catch { return {}; }
};
const wholeFromZero = (n) => Number.isInteger(n) && n >= 0;
const invalidField = (field) => json(400, { error: 'INVALID_FIELD', field });
const stale = (version) => json(409, { error: 'STALE_VERSION', version });
/** Something private sits beside the topics, never inside them. */
const answer = (type, setting) => (type === 'TOPICS' ? { ...setting, fixed_topics: [PRIVATE_TOPIC] } : setting);

const personIds = (type, value) => (type === 'TOPICS' ? (value?.topics ?? []).flatMap((t) => (t.answerers ?? []).filter((a) => a.kind === 'person').map((a) => a.id))
  : type === 'GROUPS' ? (value?.groups ?? []).flatMap((g) => (g.members ?? []).map((m) => m.person_id))
    : type === 'STAND_INS' ? (value?.stand_ins ?? []).flatMap((s) => [s.away_id, s.person_id]) : []);
/** Names beside the values: who is in topics and groups, and who saved each. One read for each different person and saver. */
async function withNames(tenantId, found) {
  const ids = found.flatMap(([type, a]) => personIds(type, a.value));
  const people = ids.length ? await peopleMap(tenantId, ids) : {};
  const savers = await saverNames(tenantId, found.map(([, a]) => a.saved_by));
  return found.map(([type, a]) => ({
    ...a, saved_by_name: savers.get(a.saved_by) ?? null,
    ...(type === 'TOPICS' || type === 'GROUPS' || type === 'STAND_INS' ? { people: Object.fromEntries([...new Set(personIds(type, a.value))].filter((id) => people[id]).map((id) => [id, people[id]])) } : {}),
  }));
}

async function readAll({ tenantId }) {
  const found = await Promise.all(Object.entries(SETTINGS).map(async ([word, type]) => [word, type, await readSetting(tenantId, type)]));
  const named = await withNames(tenantId, found.map(([, type, a]) => [type, a]));
  return json(200, { settings: Object.fromEntries(found.map(([word, type], i) => [word, answer(type, named[i])])) });
}

/** NH-472: who confirmed (the server's own refresh saves a version with no saver), and the notices, which Administrators alone get. */
async function privateExtras(tenantId, event, confirmed) {
  const row = await readActive(tenantId, 'PRIVATE');
  const by = row?.confirmed_by ?? row?.saved_by;
  return {
    ...(confirmed ? { confirmed_by_name: (await saverNames(tenantId, [by])).get(by) ?? null, confirmed_at: row?.confirmed_at ?? row?.saved_at ?? null } : {}),
    notices: rolesOf(event).roles.includes('admin') ? await noticesOf(tenantId, row) : [],
  };
}

async function readOne({ event, tenantId, type }) {
  const [named] = await withNames(tenantId, [[type, await readSetting(tenantId, type)]]);
  return json(200, type === 'PRIVATE' ? { ...named, ...await privateExtras(tenantId, event, named.confirmed) } : answer(type, named));
}

/** The groups as they stand now, and which of them a topic uses. */
const groupsNow = async (tenantId) => new Set(((await readActive(tenantId, 'GROUPS'))?.value?.groups ?? []).map((g) => g.id));
const groupsInUse = async (tenantId) => new Set(((await readActive(tenantId, 'TOPICS'))?.value?.topics ?? []).flatMap((t) => (t.answerers ?? []).filter((a) => a.kind === 'group').map((a) => a.id)));

/** People and groups named for the first time, and groups taken away while in use. */
async function whoProblems(tenantId, type, value, current) {
  const out = [];
  const asked = [];
  if (type === 'TOPICS') {
    const was = new Map((current?.topics ?? []).map((t) => [t.id, t]));
    let groups;
    for (const [i, t] of value.topics.entries()) {
      for (const a of t.answerers) {
        if (was.get(t.id)?.answerers?.some((x) => x.kind === a.kind && x.id === a.id)) continue;
        if (a.kind === 'person') asked.push([`topics.${i}.answerers`, a.id]);
        else { groups ??= await groupsNow(tenantId); if (!groups.has(a.id)) out.push({ path: `topics.${i}.answerers`, code: 'UNKNOWN_GROUP' }); }
      }
    }
  }
  if (type === 'GROUPS') {
    const was = new Map((current?.groups ?? []).map((g) => [g.id, g]));
    value.groups.forEach((g, i) => g.members.forEach((m, j) => { if (!was.get(g.id)?.members?.some((x) => x.person_id === m.person_id)) asked.push([`groups.${i}.members.${j}`, m.person_id]); }));
    const kept = new Set(value.groups.map((g) => g.id));
    const gone = [...was.keys()].filter((id) => !kept.has(id));
    if (gone.length) { const used = await groupsInUse(tenantId); if (gone.some((id) => used.has(id))) out.push({ path: 'groups', code: 'GROUP_IN_USE' }); }
  }
  if (type === 'STAND_INS') {
    const fresh = value.stand_ins.map((s, i) => [s, i]).filter(([s]) => !standInNow(current?.stand_ins ?? [], s));
    const own = await recordsOf(tenantId, fresh.flatMap(([s]) => [s.away_id, s.person_id]));
    for (const [s, i] of fresh) {
      if (refusalOf(own.get(s.away_id)) === 'UNKNOWN_PERSON') out.push({ path: `stand_ins.${i}.away_id`, code: 'UNKNOWN_PERSON' });
      const code = refusalOf(own.get(s.person_id));
      if (code) out.push({ path: `stand_ins.${i}.person_id`, code });
    }
  }
  const found = await recordsOf(tenantId, asked.map(([, id]) => id));
  for (const [path, id] of asked) { const code = refusalOf(found.get(id)); if (code) out.push({ path, code }); }
  return out;
}

/** When a topic became "everyone in HR": the server's own, never the body's. Missing means it always was. */
function withHrSince({ hr_since: _sent, ...t }, was, at) {
  if (t.answerers.length) return t;
  const since = (was?.answerers ?? []).length ? at : was?.hr_since;
  return since === undefined ? t : { ...t, hr_since: since };
}

/** The server gives every new topic and question its id. */
const withIds = (type, value, current, at) => {
  if (type === 'GROUPS') {
    const was = new Map((current?.groups ?? []).map((g) => [g.id, g]));
    return { groups: value.groups.map((g) => ({ id: g.id ?? newId('g-'), name: g.name, members: g.members.map((m) => ({ person_id: m.person_id, since: was.get(g.id)?.members?.find((x) => x.person_id === m.person_id)?.since || at })) })) };
  }
  if (type !== 'TOPICS') return value;
  const wasT = new Map((current?.topics ?? []).map((t) => [t.id, t]));
  const sinceOf = (t, a) => wasT.get(t.id)?.answerers?.find((x) => x.kind === a.kind && x.id === a.id)?.since || at;
  return { topics: value.topics.map((t) => ({ ...t, id: t.id ?? newId('t-'), answerers: t.answerers.map((a) => ({ kind: a.kind, id: a.id, since: sinceOf(t, a) })), extra_questions: t.extra_questions.map((q) => ({ ...q, id: q.id ?? newId('x-') })) })).map((t) => withHrSince(t, wasT.get(t.id), at)) };
};

/**
 * Back to standard on TOPICS (F-2): the standard topics first, with any question the company added to them, then the company's own topics,
 * hidden. Nothing is ever removed, and hidden topics may share a name, so this never fails the shape check.
 */
function topicsReset(current) {
  const standard = standardValue('TOPICS').topics;
  const now = current.topics;
  const standardIds = new Set(standard.map((t) => t.id));
  const back = standard.map((s) => {
    const mine = now.find((t) => t.id === s.id);
    const added = (mine?.extra_questions ?? []).filter((q) => !s.extra_questions.some((x) => x.id === q.id));
    return { ...s, answerers: mine?.answerers ?? [], ...(mine?.hr_since === undefined ? {} : { hr_since: mine.hr_since }), extra_questions: [...s.extra_questions, ...added] };
  });
  return { topics: [...back, ...now.filter((t) => !standardIds.has(t.id)).map((t) => ({ ...t, shown: false }))] };
}

/**
 * The new version row and the ACTIVE row in one transaction: the version row only if it is not there, ACTIVE only if it still holds the
 * version this save was made from. A lost race is 409 and writes nothing; any other failure is thrown.
 */
async function write({ tenantId, type, sub }, from, value, at = new Date().toISOString()) {
  const row = (key) => marshall({ ...key, tenant_id: tenantId, version: from + 1, saved_by: sub, saved_at: at, value }, { removeUndefinedValues: true });
  const TableName = process.env.HELP_DESK_TABLE;
  const stillFrom = from === 0
    ? { ConditionExpression: 'attribute_not_exists(pk)' }
    : { ConditionExpression: '#v = :v', ExpressionAttributeNames: { '#v': 'version' }, ExpressionAttributeValues: { ':v': { N: String(from) } } };
  try {
    await db.send(new TransactWriteItemsCommand({ TransactItems: [
      { Put: { TableName, Item: row(keys.settingVersion(tenantId, type, from + 1)), ConditionExpression: 'attribute_not_exists(pk)' } },
      { Put: { TableName, Item: row(keys.settingActive(tenantId, type)), ...stillFrom } },
    ] }));
  } catch (err) {
    const lost = err?.name === 'TransactionCanceledException' && (err.CancellationReasons ?? []).some((r) => r?.Code === 'ConditionalCheckFailed');
    if (!lost) throw err;
    return stale((await readActive(tenantId, type))?.version ?? 0);
  }
  return json(200, { version: from + 1, value });
}

/** What both kinds of save start from. An older copy is refused before anything is judged against the newer value. */
async function inForce({ tenantId, type, body }) {
  if (!wholeFromZero(body.expected_version)) return { refused: invalidField('expected_version') };
  const row = await readActive(tenantId, type);
  const version = row?.version ?? 0;
  if (version !== body.expected_version) return { refused: stale(version) };
  const country = needsCountry(type) ? await countryOf(tenantId) : null;
  return { version, country, current: row?.value ?? standardValue(type, country) };
}

async function save(call) {
  const { refused, version, country, current } = await inForce(call);
  if (refused) return refused;
  const value = trimmed(call.type, call.body.value);
  const problems = check(call.type, value, current, { country });
  if (problems.length) return json(400, { error: 'INVALID_SETTING', problems });
  if (call.type === 'PRIVATE') return savePrivate(call.tenantId, call.sub, value, call.body.expected_version);
  const who = await whoProblems(call.tenantId, call.type, value, current);
  if (who.length) return json(400, { error: 'INVALID_SETTING', problems: who });
  const at = new Date().toISOString();
  const next = call.type === 'STAND_INS' ? await standInFacts(call.tenantId, value, current, at) : withIds(call.type, value, current, at);
  return write(call, version, next, at);
}

async function backToStandard(call) {
  const { refused, version, country, current } = await inForce(call);
  if (refused) return refused;
  const value = call.type === 'TOPICS' ? topicsReset(current) : standardValue(call.type, country);
  // Checked like a save. Its size is the one rule the standard words could push over, by a few hundred bytes, and that is no reason to refuse.
  const problems = check(call.type, value, current, { country }).filter((p) => p.code !== 'TOO_BIG');
  if (problems.length) throw new Error('The standard does not pass its own check');
  if (call.type === 'PRIVATE') return savePrivate(call.tenantId, call.sub, value, call.body.expected_version);
  if (call.type === 'GROUPS') { const who = await whoProblems(call.tenantId, call.type, value, current); if (who.length) return json(400, { error: 'INVALID_SETTING', problems: who }); }
  return write(call, version, value);
}

/** Newest first, 50 to a page. `next` is only a version number: the company's key is always built from the token. */
async function versions({ tenantId, type, event }) {
  const cursor = event.queryStringParameters?.next;
  if (cursor !== undefined && !/^[1-9]\d{0,5}$/.test(cursor)) return invalidField('next');
  const { pk } = keys.settingActive(tenantId, type);
  const prefix = `${type}#V#`;
  const out = await db.send(new QueryCommand({
    TableName: process.env.HELP_DESK_TABLE,
    KeyConditionExpression: 'pk = :pk AND begins_with(sk, :v)',
    ExpressionAttributeValues: { ':pk': { S: pk }, ':v': { S: prefix } },
    ScanIndexForward: false,
    Limit: PAGE + 1, // one more than a page, so "next" is given only when there is more
    ConsistentRead: true,
    ...(cursor ? { ExclusiveStartKey: { pk: { S: pk }, sk: { S: keys.settingVersion(tenantId, type, Number(cursor)).sk } } } : {}),
  }));
  const rows = (out.Items ?? []).map((item) => unmarshall(item)).filter((row) => ownsRow(row, tenantId));
  const page = rows.slice(0, PAGE);
  // DynamoDB also stops a page at 1 MB, which large topic lists reach before 50.
  const more = rows.length > PAGE || Boolean(out.LastEvaluatedKey);
  const savers = await saverNames(tenantId, page.map((r) => r.saved_by));
  return json(200, { versions: page.map((r) => ({ ...answerOf(r), saved_by_name: savers.get(r.saved_by) ?? null })), ...(more && page.length ? { next: String(page.at(-1).version) } : {}) });
}

async function people({ tenantId, event }) {
  const q = String(event.queryStringParameters?.q ?? '').trim();
  if (q.length < 2 || q.length > 60) return invalidField('q');
  return json(200, await findPeople(tenantId, q));
}

/** The two calls that carry only the version they were read at. */
const withVersion = ({ body }, run) => (wholeFromZero(body.expected_version) ? run(body.expected_version) : invalidField('expected_version'));

const SETTINGS_CALLS = [
  'GET /v1/help-desk/people',
  'GET /v1/help-desk/settings',
  'GET /v1/help-desk/settings/{type}',
  'PUT /v1/help-desk/settings/{type}',
  'GET /v1/help-desk/settings/{type}/versions',
  'POST /v1/help-desk/settings/{type}/standard',
  'GET /v1/help-desk/settings/ready',
  'POST /v1/help-desk/settings/private/confirm',
  'POST /v1/help-desk/settings/open',
];
export const isSettingsCall = (routeKey) => SETTINGS_CALLS.includes(routeKey);

/** Each call by name, not looked up in a table, so check-permissions.py can follow every AWS request to this function. */
async function work(routeKey, call) {
  switch (routeKey) {
    case 'GET /v1/help-desk/people': return people(call);
    case 'GET /v1/help-desk/settings': return readAll(call);
    case 'GET /v1/help-desk/settings/{type}': return readOne(call);
    case 'PUT /v1/help-desk/settings/{type}': return save(call);
    case 'GET /v1/help-desk/settings/{type}/versions': return versions(call);
    case 'POST /v1/help-desk/settings/{type}/standard': return backToStandard(call);
    case 'GET /v1/help-desk/settings/ready': return json(200, await readyList(call.tenantId, call.sub));
    case 'POST /v1/help-desk/settings/private/confirm': return withVersion(call, (expected) => confirmPrivate(call.tenantId, call.sub, expected));
    case 'POST /v1/help-desk/settings/open': return typeof call.body.open === 'boolean' ? withVersion(call, (expected) => closeOrOpen(call.tenantId, call.sub, expected, call.body.open)) : invalidField('open');
    default: throw new Error('Unknown event');
  }
}

/** As access.mjs serve(), with the call's own work in place of NOT_READY. `rule` is the call's own line of the function's table. */
export async function serveSettings(event, rule) {
  try {
    const refusal = await refusalFor(event, rule);
    if (refusal) return noStore(refusal);
    const word = event.pathParameters?.type;
    return noStore(await work(event.routeKey, {
      event,
      tenantId: requireTenant(event).tenantId,
      sub: String(event.requestContext.authorizer.jwt.claims.sub ?? ''),
      type: word === undefined ? null : settingName(word),
      body: bodyOf(event),
    }));
  } catch (err) {
    console.error(JSON.stringify({ level: 'ERROR', message: 'HELP_DESK_FAILED', error: err?.name ?? 'Error', call: event.routeKey }));
    throw err;
  }
}
