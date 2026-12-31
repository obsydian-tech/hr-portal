/**
 * NH-458 (HD-01): who may do what in the help desk. All of it is here. The checks run in this order, and the first refusal answers:
 * token and company, paused (writes), module, role or named right, open to staff (employee calls), then the row itself.
 * A row this person may not see, another company's row and a missing row give the same 404.
 */
import { DynamoDBClient, GetItemCommand, QueryCommand } from '@aws-sdk/client-dynamodb';
import { unmarshall } from '@aws-sdk/util-dynamodb';
import { HR_GROUP, isIdToken, json } from '../hr-group.mjs';
import { inCompany } from '../membership.mjs';
import { requireModule } from '../modules.mjs';
import { refuseWhilePaused } from '../paused.mjs';
import { rolesOf } from '../roles.mjs';
import { notFound, ownsRow, requireTenant, tenantKey } from '../tenant.mjs';
import * as keys from './keys.mjs';
import { groupsOf, isOpen, settingName, standInsOf, topicsOf } from './settings.mjs';

const db = new DynamoDBClient({});
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const PERSON_KEY = /^TENANT#([^#]+)#PERSON#([A-Za-z0-9-]{1,64})$/;
const PROFILE_FIELDS = ['pk', 'sk', 'tenant_id', 'person_id', 'status', 'department', 'user_sub', 'first_name', 'last_name', 'preferred_name'];
export const GONE = ['LEFT', 'WITHDRAWN'];

export const noStore = (r) => ({ ...r, headers: { ...(r.headers ?? {}), 'Cache-Control': 'no-store' } });
export const notReady = () => json(501, { error: 'NOT_READY' });
const forbidden = () => json(403, { error: 'Forbidden' });

// ---------------------------------------------------------------- reads

/** One row of this company, the latest unless the caller lists (NH-462). */
export async function readRow(key, tenantId, { latest = true } = {}) {
  const out = await db.send(new GetItemCommand({ TableName: process.env.HELP_DESK_TABLE, Key: { pk: { S: key.pk }, sk: { S: key.sk } }, ConsistentRead: latest }));
  const row = out.Item ? unmarshall(out.Item) : null;
  return ownsRow(row, tenantId) ? row : null;
}
const settingValue = async (tenantId, name) => (await readRow(keys.settingActive(tenantId, name), tenantId))?.value ?? null;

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

/** The HR people of one company, as { sub }: the only read of the sign-in list. Switched-off sign-ins are left out. */
export async function hrPeopleOf(tenantId) {
  const { CognitoIdentityProviderClient, ListUsersInGroupCommand } = await import('@aws-sdk/client-cognito-identity-provider');
  const pool = new CognitoIdentityProviderClient({});
  const on = [];
  let token;
  do {
    const page = await pool.send(new ListUsersInGroupCommand({ UserPoolId: process.env.COGNITO_POOL_ID, GroupName: HR_GROUP, Limit: 60, NextToken: token }));
    on.push(...(page.Users ?? []).filter((u) => u.Enabled !== false));
    token = page.NextToken;
  } while (token);
  return (await inCompany(on, tenantId)).map((u) => ({ sub: (u.Attributes ?? []).find((a) => a.Name === 'sub')?.Value }));
}

// ---------------------------------------------------------------- who is named, and since when

const isTime = (t) => typeof t === 'string' && t !== '';
/** The later of the moments; null when one is missing, so a damaged setting names nobody. */
const latest = (...times) => (times.every(isTime) ? times.reduce((a, b) => (a > b ? a : b)) : null);
const earliest = (times) => { const real = times.filter(isTime); return real.length ? real.reduce((a, b) => (a < b ? a : b)) : null; };
export const sastDay = (now) => new Date(now + 2 * 3600_000).toISOString().slice(0, 10);
const dayStart = (day) => new Date(`${day}T00:00:00.000+02:00`).toISOString();

export async function readNamed(tenantId) {
  const [topics, groups, standIns] = await Promise.all(['TOPICS', 'GROUPS', 'STAND_INS'].map((n) => settingValue(tenantId, n)));
  return { topics: topicsOf(topics), groups: groupsOf(groups), standIns: standInsOf(standIns), today: sastDay(Date.now()) };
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
export const namedAnywhere = (named, personId) => named.topics.some((t) => namedSince(named, t, personId) !== null);

/** Is this person named for any topic, shown or hidden: directly, through a group, or as a stand-in today. */
export const isNamedAnywhere = async (tenantId, personId) => namedAnywhere(await readNamed(tenantId), personId);

/** The one rule for reading a question from the HR side. */
export function mayRead(head, named, { personId, isHr }) {
  if (personId && personId === head.asker_id) return false;
  if (Array.isArray(head.limit) && !(personId && head.limit.includes(personId))) return false;
  if (isHr) return true;
  if (!personId) return false;
  if (head.handed_to === personId) return true;
  const topic = head.topic_id ? named.topics.find((t) => t.id === head.topic_id) : null;
  const since = topic ? namedSince(named, topic, personId, head.asker_id) : null;
  return since !== null && head.topic_since >= since;
}

/** Nobody on the limit can read it any more: the one door an Administrator has. */
export async function isStuck(tenantId, head, named) {
  if (!Array.isArray(head.limit)) return false;
  let hr;
  for (const personId of head.limit) {
    const profile = await readProfile(tenantId, personId);
    if (!profile?.user_sub || GONE.includes(profile.status)) continue;
    if (mayRead(head, named, { personId, isHr: false })) return false;
    if (!mayRead(head, named, { personId, isHr: true })) continue;
    hr ??= await hrPeopleOf(tenantId);
    if (hr.some((p) => p.sub === profile.user_sub)) return false;
  }
  return true;
}

// ---------------------------------------------------------------- the order of the checks

export const bodyOf = (event) => {
  try { return JSON.parse(event.isBase64Encoded ? Buffer.from(event.body ?? '', 'base64').toString('utf8') : event.body ?? '{}') ?? {}; } catch { return {}; }
};

export const mayUseItem = (row, me, isHr) => row?.state === 'PUBLISHED' && (
  row.audience?.kind === 'all'
  || (row.audience?.kind === 'department' && typeof me.department === 'string' && me.department !== '' && row.audience.department === me.department)
  || (row.audience?.kind === 'hr' && isHr));

/** Employee calls: a record, open to staff (HR and Administrators pass), then the item or the asker's own question. */
export async function employee(ctx, rule) {
  const { tenantId, sub, isHr, isAdmin, id } = ctx;
  const me = await readMe(tenantId, sub);
  if (me.kind !== 'ok') return json(403, { error: 'NO_RECORD' });
  ctx.me = me;
  if (!isHr && !isAdmin && !isOpen(await settingValue(tenantId, 'OPEN'))) return json(403, { error: 'NOT_OPEN' });
  if (!rule.row) return null;
  if (!ID.test(id)) return notFound();
  if (rule.row === 'item') {
    ctx.row = await readRow(keys.item(tenantId, id), tenantId);
    return mayUseItem(ctx.row, me, isHr) ? null : notFound();
  }
  const head = await readRow(keys.question(tenantId, id), tenantId);
  ctx.row = head;
  return head && head.asker_id === me.personId ? null : notFound();
}

/** Question calls of the HR side: HR, someone named for a topic, or the one person a question was handed to. */
export async function questionSide(ctx, rule) {
  const { tenantId, sub, isHr, isAdmin, event } = ctx;
  let id = ctx.id;
  if (rule.hrOnly && !isHr && !(rule.admin && isAdmin)) return forbidden();
  const me = await readMe(tenantId, sub);
  ctx.me = me;
  if (me.kind === 'bad') return forbidden();
  const outsider = !isHr && !(rule.admin && isAdmin);
  if (outsider && me.kind === 'none') return forbidden();
  if (rule.upload) {
    const body = bodyOf(event);
    if (body.for !== 'reply') return isHr ? null : forbidden();
    id = typeof body.question_id === 'string' ? body.question_id : '';
  } else if (!rule.row && isHr) return null;
  const named = await readNamed(tenantId);
  ctx.named = named;
  const isNamed = !outsider || namedAnywhere(named, me.personId);
  if (!rule.row && !rule.upload) return isNamed ? null : forbidden();
  let head = null;
  // Someone handed this question knows it is there, so a limit that leaves them out answers 404; anyone else with no right hears 403 either way.
  const refuse = () => (rule.upload && !isHr ? forbidden() : isNamed || (head && head.handed_to === me.personId) ? notFound() : forbidden());
  if (!ID.test(id)) return refuse();
  head = await readRow(keys.question(tenantId, id), tenantId);
  if (!head) return refuse();
  ctx.row = head;
  // NH-466: only through the Administrator's door for a stuck question. Such a caller never gets anything of the question.
  const door = async () => { const open = head.asker_id !== me.personId && (await isStuck(tenantId, head, named)); if (open) ctx.adminDoor = true; return open; };
  if (rule.hrOnly && !isHr) return (await door()) ? null : refuse();
  if (mayRead(head, named, { personId: me.personId, isHr })) return null;
  if (rule.admin && isAdmin && (await door())) return null;
  return refuse();
}
/** NH-466: the question row and who is named, read again and judged again. The refusal, or null with ctx.row and ctx.named renewed. */
export async function judgeAgain(ctx) {
  const { tenantId, isHr, me } = ctx;
  const [named, head] = await Promise.all([readNamed(tenantId), readRow(keys.question(tenantId, ctx.row.question_id ?? ctx.id), tenantId)]);
  if (head && mayRead(head, named, { personId: me.personId, isHr })) { ctx.row = head; ctx.named = named; return null; }
  return isHr || namedAnywhere(named, me.personId) || (head && head.handed_to === me.personId) ? notFound() : forbidden();
}

export async function library({ tenantId, isHr, id }, rule) {
  if (!isHr) return forbidden();
  if (!rule.row) return null;
  return ID.test(id) && (await readRow(keys.item(tenantId, id), tenantId)) ? null : notFound();
}

export async function settings({ isHr, isAdmin, event }, rule) {
  if (!isAdmin && !(isHr && !rule.adminOnly)) return forbidden();
  return rule.type && !settingName(event.pathParameters?.type ?? '', { saving: rule.saving }) ? notFound() : null;
}

export async function maker({ tenantId, sub, id }) {
  const row = ID.test(id) ? await readRow(keys.upload(tenantId, id), tenantId) : null;
  return row && sub && row.maker_sub === sub ? null : notFound();
}

/** null when the call may go on, else the answer. `into.ctx` hands on what the checks have read (NH-462). */
export async function refusalFor(event, rule, into = {}) {
  const claims = event.requestContext?.authorizer?.jwt?.claims;
  if (!claims || !isIdToken(claims)) return forbidden();
  const { tenantId, refusal } = requireTenant(event);
  if (refusal) return refusal;
  const paused = event.routeKey.startsWith('GET ') ? null : refuseWhilePaused(event);
  if (paused) return paused;
  const off = await requireModule(event, 'help_desk');
  if (off) return off;
  const { roles } = rolesOf(event);
  const ctx = { event, tenantId, sub: String(claims.sub ?? ''), isHr: roles.includes('hr_staff'), isAdmin: roles.includes('admin'), id: String(event.pathParameters?.id ?? '') };
  into.ctx = ctx;
  return rule.check(ctx, rule);
}

/** One call: its checks, then its own work (NOT_READY until a card gives it one). Every answer is no-store; a fault is one line (error name and call) and is thrown again. */
export async function serve(event, rules) {
  const rule = Object.prototype.hasOwnProperty.call(rules, event?.routeKey ?? '') ? rules[event.routeKey] : null;
  try {
    if (!rule) throw new Error('Unknown event');
    const passed = {};
    return noStore((await refusalFor(event, rule, passed)) ?? (rule.work ? await rule.work(passed.ctx) : notReady()));
  } catch (err) {
    console.error(JSON.stringify({ level: 'ERROR', message: 'HELP_DESK_FAILED', error: err?.name ?? 'Error', call: rule ? event.routeKey : 'unknown' }));
    throw err;
  }
}
