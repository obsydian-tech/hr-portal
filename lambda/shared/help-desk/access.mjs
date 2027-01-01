/**
 * NH-458 (HD-01): who may do what in the help desk. All of it is here. The checks run in this order, and the first refusal answers:
 * token and company, paused (writes), module, role or named right, open to staff (employee calls), then the row itself.
 * A row this person may not see, another company's row and a missing row give the same 404.
 */
import { HR_GROUP, isIdToken, json } from '../hr-group.mjs';
import { companyOfSignIn } from '../membership.mjs';
import { requireModule } from '../modules.mjs';
import { refuseWhilePaused } from '../paused.mjs';
import { rolesOf } from '../roles.mjs';
import { notFound, requireTenant } from '../tenant.mjs';
import * as keys from './keys.mjs';
import { GONE, markedToday, mayRead, namedAnywhere, readAsker, readMe, readNamed, readProfile, readRow, settingValue } from './reading.mjs';
import { isOpen, settingName } from './settings.mjs';
export { GONE, markedToday, mayRead, namedAnywhere, readMe, readNamed, readProfile, readRow, sastDay } from './reading.mjs';

const ID = /^[A-Za-z0-9_-]{1,64}$/;
export const noStore = (r) => ({ ...r, headers: { ...(r.headers ?? {}), 'Cache-Control': 'no-store' } });
export const notReady = () => json(501, { error: 'NOT_READY' });
const forbidden = () => json(403, { error: 'Forbidden' });

// ---------------------------------------------------------------- reads

/** Kept only when it worked: a read that failed is tried again by the next one who asks. */
const once = (kept, key, read) => {
  if (!kept.has(key)) kept.set(key, read().catch((err) => { kept.delete(key); throw err; }));
  return kept.get(key);
};
/** NH-472: the sign-in list, and the company of each person on it, read once and kept for one run or one call. */
export function hrRead() {
  const lists = new Map();
  const companies = new Map();
  return { users: () => once(lists, HR_GROUP, () => signInList()), companyOf: (sub) => once(companies, sub, () => companyOfSignIn(sub)) };
}
async function signInList() {
  const { CognitoIdentityProviderClient, ListUsersInGroupCommand } = await import('@aws-sdk/client-cognito-identity-provider');
  const pool = new CognitoIdentityProviderClient({});
  const users = [];
  let token;
  do {
    const page = await pool.send(new ListUsersInGroupCommand({ UserPoolId: process.env.COGNITO_POOL_ID, GroupName: HR_GROUP, Limit: 60, NextToken: token }));
    users.push(...(page.Users ?? []));
    token = page.NextToken;
  } while (token);
  return users.map((u) => ({ sub: (u.Attributes ?? []).find((a) => a.Name === 'sub')?.Value, on: u.Enabled !== false }));
}

/** The HR people of one company, as { sub, on }: the only read of the sign-in list. Switched-off sign-ins are left out, unless asked for. */
export async function hrPeopleOf(tenantId, { switchedOff = false, read = hrRead() } = {}) {
  const list = (await read.users()).filter((u) => u.sub && (switchedOff || u.on));
  const kept = [];
  for (const u of list) if ((await read.companyOf(u.sub)) === tenantId) kept.push(u);
  return kept;
}

// ---------------------------------------------------------------- HR's stand-in (NH-470, 6.2)

const inHr = (profile, hr) => !!profile?.user_sub && !GONE.includes(profile.status) && hr.some((p) => p.sub === profile.user_sub);
/** Is each of these people in HR now: an active record with a sign-in that is switched on and in the HR group. */
export async function inHrNow(tenantId, ids, { read, profile = (id) => readProfile(tenantId, id) } = {}) {
  const list = [...new Set(ids)];
  if (!list.length) return new Set();
  const hr = await hrPeopleOf(tenantId, { read });
  const yes = new Set();
  for (let i = 0; i < list.length; i += 20) {
    const some = list.slice(i, i + 20);
    (await Promise.all(some.map(profile))).forEach((p, n) => { if (inHr(p, hr)) yes.add(some[n]); });
  }
  return yes;
}
/** The mark alone is not enough: the person away must be in HR at this moment too. Read once for each person asked about, and only when there is a mark. */
export async function withLive(tenantId, named, ...personIds) {
  // A last argument that is not an id: what the caller already read (NH-472).
  const already = typeof personIds.at(-1) === 'object' && personIds.at(-1) !== null ? personIds.pop() : undefined;
  named.hrAway ??= new Map();
  const asked = [...new Set(personIds)].filter((id) => id && !named.hrAway.has(id));
  const marked = new Map(asked.map((id) => [id, markedToday(named, id)]));
  const live = await inHrNow(tenantId, [...marked.values()].flat().map((s) => s.away_id), already);
  for (const [id, entries] of marked) named.hrAway.set(id, entries.filter((s) => live.has(s.away_id)));
  return named;
}
/** Is this person named for any topic, shown or hidden: directly, through a group, or as a stand-in today. */
export const isNamedAnywhere = async (tenantId, personId) => { const named = await readNamed(tenantId); return namedAnywhere(named, personId) || markedToday(named, personId).length > 0; };

/** Nobody on the limit can read it any more: the one door an Administrator has. */
export async function isStuck(tenantId, head, named, { read, profile: profileOf = (id) => readProfile(tenantId, id) } = {}) {
  if (!Array.isArray(head.limit)) return false;
  let hr;
  for (const personId of head.limit) {
    const profile = await profileOf(personId);
    if (!profile?.user_sub || GONE.includes(profile.status)) continue;
    if (mayRead(head, await withLive(tenantId, named, personId, { read, profile: profileOf }), { personId, isHr: false })) return false;
    if (!mayRead(head, named, { personId, isHr: true })) continue;
    hr ??= await hrPeopleOf(tenantId, { read });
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
  const { tenantId, isHr, isAdmin, event } = ctx;
  let id = ctx.id;
  if (rule.hrOnly && !isHr && !(rule.admin && isAdmin)) return forbidden();
  const me = await readAsker(ctx);
  if (!me) return forbidden();
  const outsider = !isHr && !(rule.admin && isAdmin);
  if (outsider && me.kind === 'none') return forbidden();
  if (rule.upload) {
    const body = bodyOf(event);
    if (body.for !== 'reply') return isHr ? null : forbidden();
    id = typeof body.question_id === 'string' ? body.question_id : '';
  } else if (!rule.row && isHr) return null;
  const named = await readNamed(tenantId);
  if (!isHr && me.kind === 'ok') await withLive(tenantId, named, me.personId);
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
  if (!isHr && me.personId) await withLive(tenantId, named, me.personId); // HR's stand-in (NH-470): the mark and the live HR list, as in questionSide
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
