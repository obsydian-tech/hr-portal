/** NH-469 (HD-12): the only reads of people's names for the help desk settings and the person search. */
import { DynamoDBClient, QueryCommand } from '@aws-sdk/client-dynamodb';
import { unmarshall } from '@aws-sdk/util-dynamodb';
import { displayName } from '../person-requests.mjs';
import { tenantKey } from '../tenant.mjs';

const db = new DynamoDBClient({});
const GONE = ['LEFT', 'WITHDRAWN'];
const AT_ONCE = 20;
const CAP = 5000;
const RECORD = ['pk', 'sk', 'tenant_id', 'person_id', 'first_name', 'last_name', 'preferred_name', 'status', 'job_title', 'user_sub'];
const LISTED = ['kind', 'tenant_id', 'person_id', 'first_name', 'last_name', 'preferred_name', 'status', 'job_title', 'department'];
const PERSON_KEY = /^TENANT#([^#]+)#PERSON#([A-Za-z0-9_-]{1,64})$/;

async function inBatches(list, work) {
  const out = [];
  for (let i = 0; i < list.length; i += AT_ONCE) out.push(...(await Promise.all(list.slice(i, i + AT_ONCE).map(work))));
  return out;
}
const projection = (fields) => ({
  Select: 'SPECIFIC_ATTRIBUTES', ProjectionExpression: fields.map((f) => `#${f}`).join(', '), names: Object.fromEntries(fields.map((f) => [`#${f}`, f])),
});

/** One person's record in this company, or null. A failed read is thrown. */
export async function recordOf(tenantId, personId, more = []) {
  const { names, ...p } = projection([...RECORD, ...more]);
  const out = await db.send(new QueryCommand({
    TableName: process.env.CORE_PEOPLE_TABLE, KeyConditionExpression: '#pk = :pk AND #sk = :sk', ...p, ExpressionAttributeNames: names,
    ExpressionAttributeValues: { ':pk': { S: tenantKey(tenantId, 'PERSON', personId) }, ':sk': { S: 'PROFILE' } }, ConsistentRead: true,
  }));
  const row = out.Items?.[0] ? unmarshall(out.Items[0]) : null;
  return row && row.tenant_id === tenantId ? row : null;
}
/** `known`: a Map that belongs to one company and one run, so that each person is read once in it. */
export async function recordsOf(tenantId, ids, more = [], known = new Map()) {
  const list = [...new Set(ids)];
  const rows = await inBatches(list, (id) => { if (!known.has(id)) known.set(id, recordOf(tenantId, id, more)); return known.get(id); });
  return new Map(list.map((id, i) => [id, rows[i]]));
}
/** NH-472: the end date on the person's latest employment row, or null. */
export async function lastDayOf(tenantId, personId) {
  const { names, ...p } = projection(['pk', 'sk', 'tenant_id', 'end_date']);
  const out = await db.send(new QueryCommand({
    TableName: process.env.CORE_PEOPLE_TABLE, KeyConditionExpression: '#pk = :pk AND begins_with(#sk, :sk)', ...p, ExpressionAttributeNames: names,
    ExpressionAttributeValues: { ':pk': { S: tenantKey(tenantId, 'PERSON', personId) }, ':sk': { S: 'EMP#' } }, ConsistentRead: true, ScanIndexForward: false, Limit: 1,
  }));
  const row = out.Items?.[0] ? unmarshall(out.Items[0]) : null;
  return row && row.tenant_id === tenantId ? row.end_date ?? null : null;
}
export const refusalOf = (row) => (!row || GONE.includes(row.status) ? 'UNKNOWN_PERSON' : !row.user_sub ? 'NO_SIGN_IN' : null);
export async function peopleMap(tenantId, ids) {
  const found = await recordsOf(tenantId, ids);
  return Object.fromEntries([...found].filter(([, r]) => r).map(([id, r]) => [id, { name: displayName(r), job_title: r.job_title ?? null, active: refusalOf(r) === null }]));
}

async function nameBySignIn(tenantId, sub) {
  const out = await db.send(new QueryCommand({
    TableName: process.env.CORE_PEOPLE_TABLE, IndexName: 'by_signin', KeyConditionExpression: '#s = :s AND #t = :t',
    ExpressionAttributeNames: { '#s': 'user_sub', '#t': 'tenant_id' }, ExpressionAttributeValues: { ':s': { S: sub }, ':t': { S: tenantId } }, Limit: 2,
  }));
  if ((out.Items ?? []).length !== 1) return null;
  const m = PERSON_KEY.exec(out.Items[0].pk?.S ?? '');
  if (!m || m[1] !== tenantId) return null;
  const row = await recordOf(tenantId, m[2]);
  return row ? displayName(row) || null : null;
}
/** sign-in -> name, one lookup for each different saver. */
export async function saverNames(tenantId, subs) {
  const list = [...new Set(subs.filter((s) => typeof s === 'string' && s !== ''))];
  const names = await inBatches(list, (s) => nameBySignIn(tenantId, s));
  return new Map(list.map((s, i) => [s, names[i]]));
}

const fold = (s) => String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('en');
const words = (s) => fold(s).split(/\s+/).filter(Boolean);
async function everyone(tenantId) {
  const { names, ...p } = projection(LISTED);
  const rows = [];
  let start;
  do {
    const page = await db.send(new QueryCommand({
      TableName: process.env.CORE_PEOPLE_TABLE, IndexName: 'by_company', KeyConditionExpression: '#tenant_id = :t', ...p, ExpressionAttributeNames: names,
      ExpressionAttributeValues: { ':t': { S: tenantId } }, ...(start ? { ExclusiveStartKey: start } : {}),
    }));
    rows.push(...(page.Items ?? []).map((i) => unmarshall(i)));
    start = page.LastEvaluatedKey;
  } while (start && rows.length < CAP);
  if (start || rows.length > CAP) { rows.length = Math.min(rows.length, CAP); console.log(JSON.stringify({ level: 'INFO', message: 'HELP_DESK_PEOPLE_CAPPED', count: CAP })); }
  return rows.filter((r) => r.tenant_id === tenantId && r.kind === 'PROFILE' && !GONE.includes(r.status));
}
/** How many people have an email address, have none, and have one but never signed in. Counts only. */
export async function countPeople(tenantId) {
  const own = await recordsOf(tenantId, (await everyone(tenantId)).map((r) => r.person_id), ['work_email']);
  const n = { with_email: 0, without_email: 0, not_signed_in: 0 };
  for (const r of own.values()) {
    if (!r || GONE.includes(r.status)) continue;
    if (!r.work_email) n.without_email += 1;
    else { n.with_email += 1; if (!r.user_sub) n.not_signed_in += 1; }
  }
  return n;
}
export async function findPeople(tenantId, q) {
  const typed = words(q);
  const found = (await everyone(tenantId))
    .filter((r) => { const has = [r.first_name, r.last_name, r.preferred_name].flatMap(words); return typed.every((t) => has.some((w) => w.startsWith(t))); })
    .sort((a, b) => fold(a.last_name).localeCompare(fold(b.last_name), 'en') || fold(a.first_name).localeCompare(fold(b.first_name), 'en') || (a.person_id < b.person_id ? -1 : 1));
  const ten = found.slice(0, 10);
  const own = await recordsOf(tenantId, ten.map((r) => r.person_id));
  return {
    people: ten.map((r) => ({ person_id: r.person_id, name: displayName(r), job_title: r.job_title ?? null, department: r.department ?? null, sign_in: !!own.get(r.person_id)?.user_sub })),
    more: found.length > 10,
  };
}
