/**
 * NH-460 (HD-03) step A: the five settings calls of helpDeskHr. Who may call them is in access.mjs, unchanged; what a setting may hold and
 * how it is read is in settings.mjs. Every save is a new version row that is never changed afterwards.
 */
import { randomInt } from 'node:crypto';
import { DynamoDBClient, QueryCommand, TransactWriteItemsCommand } from '@aws-sdk/client-dynamodb';
import { marshall, unmarshall } from '@aws-sdk/util-dynamodb';
import { json } from '../hr-group.mjs';
import { ownsRow, requireTenant } from '../tenant.mjs';
import { noStore, refusalFor } from './access.mjs';
import * as keys from './keys.mjs';
import { PRIVATE_TOPIC, SETTINGS, answerOf, check, countryOf, needsCountry, readActive, readSetting, settingName, standardValue, trimmed } from './settings.mjs';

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

async function readAll({ tenantId }) {
  const all = await Promise.all(Object.entries(SETTINGS).map(async ([word, type]) => [word, answer(type, await readSetting(tenantId, type))]));
  return json(200, { settings: Object.fromEntries(all) });
}

async function readOne({ tenantId, type }) {
  return json(200, answer(type, await readSetting(tenantId, type)));
}

/** The server gives every new topic and question its id. */
const withIds = (type, value) => (type !== 'TOPICS' ? value : {
  topics: value.topics.map((t) => ({ ...t, id: t.id ?? newId('t-'), extra_questions: t.extra_questions.map((q) => ({ ...q, id: q.id ?? newId('x-') })) })),
});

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
    return { ...s, answerers: mine?.answerers ?? [], extra_questions: [...s.extra_questions, ...added] };
  });
  return { topics: [...back, ...now.filter((t) => !standardIds.has(t.id)).map((t) => ({ ...t, shown: false }))] };
}

/**
 * The new version row and the ACTIVE row in one transaction: the version row only if it is not there, ACTIVE only if it still holds the
 * version this save was made from. A lost race is 409 and writes nothing; any other failure is thrown.
 */
async function write({ tenantId, type, sub }, from, value) {
  const row = (key) => marshall({ ...key, tenant_id: tenantId, version: from + 1, saved_by: sub, saved_at: new Date().toISOString(), value }, { removeUndefinedValues: true });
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
  return write(call, version, withIds(call.type, value));
}

async function backToStandard(call) {
  const { refused, version, country, current } = await inForce(call);
  if (refused) return refused;
  const value = call.type === 'TOPICS' ? topicsReset(current) : standardValue(call.type, country);
  // Checked like a save. Its size is the one rule the standard words could push over, by a few hundred bytes, and that is no reason to refuse.
  const problems = check(call.type, value, current, { country }).filter((p) => p.code !== 'TOO_BIG');
  if (problems.length) throw new Error('The standard does not pass its own check');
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
  return json(200, { versions: page.map(answerOf), ...(more && page.length ? { next: String(page.at(-1).version) } : {}) });
}

const SETTINGS_CALLS = [
  'GET /v1/help-desk/settings',
  'GET /v1/help-desk/settings/{type}',
  'PUT /v1/help-desk/settings/{type}',
  'GET /v1/help-desk/settings/{type}/versions',
  'POST /v1/help-desk/settings/{type}/standard',
];
export const isSettingsCall = (routeKey) => SETTINGS_CALLS.includes(routeKey);

/** Each call by name, not looked up in a table, so check-permissions.py can follow every AWS request to this function. */
async function work(routeKey, call) {
  switch (routeKey) {
    case 'GET /v1/help-desk/settings': return readAll(call);
    case 'GET /v1/help-desk/settings/{type}': return readOne(call);
    case 'PUT /v1/help-desk/settings/{type}': return save(call);
    case 'GET /v1/help-desk/settings/{type}/versions': return versions(call);
    case 'POST /v1/help-desk/settings/{type}/standard': return backToStandard(call);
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
