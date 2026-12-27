import { join } from 'node:path';
import { LAMBDA, emptyTables, httpEvent, run as run395, type Caller, type Row, type Run } from '../nh-395/world';
import {
  A, B, ENV, HR, PEOPLE, POOL_GROUPS, SUB, TENANTS, emailOf, member, put as putApprovers, world as world397, type Key, type World,
} from '../nh-397/world';

/**
 * NH-433, lock nh-433: the role move route (PUT /v1/admin/users/{userId}, lambda/adminUpdateUser/index.js) must not leave a company
 * with no HR person. Spec: onboarding-cards/specs/NH-433.md (AC-1 to AC-11). Card notes (the contract the tests pin): ../../cards/nh-433.md.
 *
 * The world is nh-397's (support/nh-397/world.ts, read, never changed): companies A, O, R and B, their Member rows, and a pool where A's
 * counted HR holders are ownerA (admin and HR) and hrA, next to HR sign-ins that do not count for A (disabled, unconfirmed, two companies,
 * no Member row, company B's, O's and R's). Two things are added here, nothing is changed there:
 *  - every person also has a TalentFlow users row (USER#<sub> / PROFILE, tenant_id of their company), which adminUpdateUser reads first;
 *  - every sign-in's username is its email, as adminUpdateUser names it (AdminListGroupsForUser with the row's email). The nh-395 fake
 *    pool also finds a person by sub, so the take-away route (adminOfferApprovers, by sub) runs against the same world.
 * Each call runs the real handler once in a fresh Node process against nh-395's fake AWS. Nothing reaches AWS or any AI.
 */
export { A, B, HR, PEOPLE, SUB, TENANTS, emailOf, type Key, type World };

export const USERS = 'talent-flow-users';
export const MOVE_HANDLER = join(LAMBDA, 'adminUpdateUser', 'index.js');
export const MOVE_ROUTE = 'PUT /v1/admin/users/{userId}';
export const LAST_HR = { error: 'LAST_HR' };
export const COUNT_FAILED = { error: 'Failed to verify HR holders' };

const companyOfRow = (k: Key): string => {
  const c = PEOPLE[k].company;
  return c === 'none' || c === 'two' ? A : c;
};
/** The TalentFlow users row of a person (the old app's roles list is a plain list; adminUpdateUser keeps it when a body has none). */
export const usersRow = (k: Key, over: Record<string, unknown> = {}): Row => {
  const v: Record<string, any> = {
    PK: { S: `USER#${PEOPLE[k].sub}` }, SK: { S: 'PROFILE' }, userId: { S: PEOPLE[k].sub }, email: { S: emailOf(k) },
    givenName: { S: PEOPLE[k].given }, familyName: { S: PEOPLE[k].family }, roles: { L: [] }, activeRole: { S: 'HR' }, status: { S: 'ACTIVE' },
    createdAt: { S: '2026-12-01T08:00:00.000Z' }, updatedAt: { S: '2026-12-01T08:00:00.000Z' }, tenant_id: { S: companyOfRow(k) },
  };
  for (const [key, val] of Object.entries(over)) { if (val === null) delete v[key]; else v[key] = typeof val === 'string' ? { S: val } : val; }
  return v;
};

export type W433 = {
  /** nh-397 world options: drop people, set a person's groups. */
  drop?: Key[]; groups?: Partial<Record<Key, string[]>>;
  /** Only these of A's two counted HR holders (ownerA, hrA) keep hr_staff. */
  hrKeep?: Key[];
  /** Users rows to change (e.g. { hrA: { status: 'INACTIVE' } }). */
  rows?: Partial<Record<Key, Record<string, unknown>>>;
  /** Put this many HR sign-ins that do not count for A at the START of the pool (so A's holders sit on later pages). */
  fillers?: number;
};
/** A filler HR sign-in that never counts for A: in turn disabled, not confirmed, company B's, two companies, no Member row. */
const filler = (i: number) => {
  const sub = `sub-n433-filler-${String(i).padStart(3, '0')}`;
  const kind = i % 5;
  return {
    user: {
      username: `${sub.replace(/^sub-/, '')}@example-filler.co.za`, sub, enabled: kind !== 0, status: kind === 1 ? 'FORCE_CHANGE_PASSWORD' : 'CONFIRMED', groups: [HR],
      attributes: { sub, email: `${sub.replace(/^sub-/, '')}@example-filler.co.za`, email_verified: 'true', given_name: 'Filler', family_name: `Hr${i}` },
    },
    members: kind === 2 ? [member(sub, B)] : kind === 3 ? [member(sub, A), member(sub, B)] : kind === 4 ? [] : [member(sub, A)],
  };
};

/** The seeded world for the role move route: nh-397's, plus users rows, usernames that are emails, and optional fillers. */
export function world(o: W433 = {}): World {
  const groups: Partial<Record<Key, string[]>> = {};
  if (o.hrKeep) for (const k of ['ownerA', 'hrA'] as Key[]) if (!o.hrKeep.includes(k)) groups[k] = PEOPLE[k].groups.filter((g) => g !== HR);
  const w = world397({ drop: o.drop, groups: { ...groups, ...(o.groups ?? {}) } });
  const users = w.users.map((u) => ({ ...u, username: String(u.attributes?.email ?? u.username) }));
  const keys = (Object.keys(PEOPLE) as Key[]).filter((k) => !(o.drop ?? []).includes(k));
  w.tables[USERS] = keys.map((k) => usersRow(k, o.rows?.[k] ?? {}));
  const fill = Array.from({ length: o.fillers ?? 0 }, (_, i) => filler(i + 1));
  w.tables[TENANTS] = [...(w.tables[TENANTS] ?? []), ...fill.flatMap((f) => f.members)];
  return { ...w, users: [...fill.map((f) => f.user), ...users] };
}
/** The same world after a run: the tables and the pool as the run left them. */
export const after = (w: World, r: Run): World => ({ tables: r.tables, users: r.cognito?.users ?? w.users, extra: w.extra });

export type Opts = { fail?: unknown; cognitoFail?: string[]; env?: Record<string, string | undefined>; rawBody?: string };
/** PUT /v1/admin/users/{userId} as `who` (the role move route), with `body`. `env` entries set to undefined remove that setting. */
export function move(who: Caller, userId: string, body: unknown, w: World, o: Opts = {}): Run {
  const e = httpEvent(MOVE_ROUTE, { path: { userId }, body }, who);
  if (o.rawBody !== undefined) e.body = o.rawBody;
  const env: Record<string, string | undefined> = { ...ENV, ...(o.env ?? {}) };
  return run395(MOVE_HANDLER, e, {
    tables: w.tables, cognito: { users: w.users, groups: POOL_GROUPS }, fail: o.fail,
    extra: { indexes: { by_company: ['tenant_id', 'list_key'] }, ...(o.cognitoFail ? { cognitoFail: o.cognitoFail } : {}), ...(w.extra ?? {}) },
  }, env);
}
/** PUT /v1/admin/company/offer-approvers/{personId} with { hr: false } (NH-397's take-away route) on the same world. */
export const takeAway = (who: Caller, personId: string, w: World) => putApprovers(who, personId, { hr: false }, w);

// ---------------------------------------------------------------- reading a run

export const awsCalls = (r: Run) => r.calls.filter((c) => c.service !== 'log');
export const cognitoCalls = (r: Run) => awsCalls(r).filter((c) => c.service === 'cognito');
export const dynamoCalls = (r: Run) => awsCalls(r).filter((c) => c.service === 'dynamodb');
/** The calls that make the count: the hr_staff group list and the company list (Member rows). */
export const countCalls = (r: Run) => awsCalls(r).filter((c) => (c.service === 'cognito' && c.op === 'ListUsersInGroup')
  || (c.service === 'dynamodb' && String(c.input?.TableName ?? c.table ?? '') === TENANTS));
export const poolWrites = (r: Run) => cognitoCalls(r).filter((c) => /^Admin(AddUserToGroup|RemoveUserFromGroup|CreateUser|DeleteUser|UpdateUserAttributes|DisableUser|EnableUser)$/.test(c.op ?? ''));
export const tableWrites = (r: Run) => dynamoCalls(r).filter((c) => /^(PutItem|UpdateItem|DeleteItem|BatchWriteItem|TransactWriteItems)$/.test(c.op ?? ''));
export const groupMoves = (r: Run) => cognitoCalls(r).filter((c) => /^Admin(AddUserToGroup|RemoveUserFromGroup)$/.test(c.op ?? '')).map((c) => `${c.op} ${c.input?.GroupName}`).sort();
export const groupsAfter = (r: Run, sub: string) => [...(((r.cognito?.users ?? []) as any[]).find((u) => u.sub === sub)?.groups ?? [])].sort();
export const usersRowAfter = (r: Run, sub: string) => (r.tables[USERS] ?? []).find((x) => x['PK']?.S === `USER#${sub}`);
