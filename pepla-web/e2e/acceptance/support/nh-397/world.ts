import { join } from 'node:path';
import { ENV as ENV395, LAMBDA, REPO, TENANTS, CORE, answer, emptyTables, httpEvent, logLines, row, run as run395, type Call, type Caller, type Row, type Run, type Tables } from '../nh-395/world';

/**
 * NH-397 (MT-11) step A, lock nh-397: the world of Users and roles for every company and the set-up read.
 * Spec: onboarding-cards/specs/NH-397.md step A (AC-A1 to AC-A13). Card notes (the contract the tests pin): ../../cards/nh-397.md.
 *
 * Each call runs the real handler (lambda/adminOfferApprovers/index.mjs or lambda/companySetUp/index.mjs) once, in a fresh Node process,
 * through nh-395's harness and fake AWS (support/nh-395/world.ts and fake-aws, read, never changed): the company list, the core people
 * table with the by_company index given here (infra/core-people.tf: hash tenant_id, range list_key), and a Cognito pool that keeps each
 * person's groups and records every call. Nothing reaches AWS or any AI. All people, companies and ids are invented.
 */
export { REPO, TENANTS, CORE, answer, logLines, row };
export type { Call, Caller, Row, Run, Tables };

export const SETUP_HANDLER = join(LAMBDA, 'companySetUp', 'index.mjs');
export const USERS_HANDLER = join(LAMBDA, 'adminOfferApprovers', 'index.mjs');
export const SETUP_ROUTE = 'GET /v1/admin/company/set-up';
export const LIST_ROUTE = 'GET /v1/admin/company/offer-approvers';
export const SET_ROUTE = 'PUT /v1/admin/company/offer-approvers/{personId}';
export const POOL = 'af-south-1_Nh395Pool'; // nh-395 ENV COGNITO_POOL_ID
export const HR = 'hr_staff';
export const TICK = 'perm-approve-offers';
export const FIVE = ['colour', 'details', 'hr', 'logo', 'people'];

/** Companies (invented ids). A: no modules. O: Onboarding only. R: Onboarding and Recruitment. B: the second company (no modules). */
export const A = 'ten_aaaa0397aaaaaaaaaaaaaaaaaa';
export const O = 'ten_oooo0397oooooooooooooooooo';
export const R = 'ten_rrrr0397rrrrrrrrrrrrrrrrrr';
export const B = 'ten_bbbb0397bbbbbbbbbbbbbbbbbb';
export const NAMES: Record<string, string> = { [A]: 'Sunbird Bakery (Pty) Ltd', [O]: 'Kestrel Freight', [R]: 'Umoya Water Co', [B]: 'Mokoena Logistics' };
const MODULES: Record<string, string[]> = { [A]: [], [O]: ['onboarding'], [R]: ['onboarding', 'recruitment'], [B]: [] };

/** A company card. `over` adds or replaces fields (plain values; null leaves the field out). */
export function card(id: string, over: Record<string, string | boolean | string[] | null> = {}): Row {
  const base: Record<string, string | boolean | string[] | null | undefined> = {
    pk: `TENANT#${id}`, sk: 'PROFILE', tenant_id: id, name: NAMES[id] ?? 'Company', country: 'ZA', status: 'ACTIVE', created_at: '2026-12-01T08:00:00.000Z', how: 'sign-up',
    ...(MODULES[id] && MODULES[id]!.length ? { modules: MODULES[id] } : {}),
  };
  for (const [k, v] of Object.entries(over)) base[k] = v === null ? undefined : v;
  return row(base);
}
/** Everything of the set-up list done on a card: details, a logo and a colour. */
export const DONE_CARD = { registration_number: '2019/123456/07', address: '12 Harbour Road, Durban', size: 'SMALL', logo_id: 'a0a0a0a0b1b1b1b1c2c2c2c2d3d3d3d3', colour: '00668D' };
export const member = (sub: string, tenant: string): Row => row({ pk: `USER#${sub}`, sk: `TENANT#${tenant}`, tenant_id: tenant, created_at: '2026-12-01T08:00:00.000Z' });
/** A row of the core people table as the People list reads it through by_company. */
export const personRow = (tenant: string, n: number, kind = 'PROFILE'): Row =>
  row({ pk: `PERSON#${tenant}#p${n}`, sk: kind === 'PROFILE' ? 'PROFILE' : `${kind}#${n}`, kind, tenant_id: tenant, list_key: `${kind}#${String(n).padStart(4, '0')}`, person_id: `p-${tenant.slice(4, 8)}-${n}`, first_name: `Given${n}`, last_name: `Family${n}`, status: 'ACTIVE' });

type P = { sub: string; given: string; family: string; groups: string[]; company: string | 'none' | 'two'; enabled?: boolean; status?: string };
const p = (sub: string, given: string, family: string, groups: string[], company: P['company'], more: Partial<P> = {}): P => ({ sub, given, family, groups, company, ...more });
/**
 * The people. "Listed" for A's Administrator (CONFIRMED, enabled, admin/hr_staff/employee, one Member row for A): adminA, ownerA, hrA, empA.
 * ownerA is the first Administrator (admin and HR, as NH-390 makes them). hrA is A's second HR holder by default.
 */
export const PEOPLE = {
  adminA: p('sub-n397-admin-a', 'Nomvula', 'Admin', ['admin'], A),
  ownerA: p('sub-n397-owner-a', 'Thandi', 'Owner', ['admin', HR], A),
  hrA: p('sub-n397-hr-a', 'Pieter', 'Hrperson', [HR], A),
  empA: p('sub-n397-emp-a', 'Kagiso', 'Sithole', ['employee'], A),
  mgrA: p('sub-n397-mgr-a', 'Refilwe', 'Manager', ['manager'], A),
  guestA: p('sub-n397-guest-a', 'Lebo', 'Guest', ['guest'], A),
  tickOnlyA: p('sub-n397-tick-only-a', 'Mandla', 'Tickonly', [TICK], A),
  disabledHrA: p('sub-n397-disabled-hr-a', 'Itumeleng', 'Disabled', [HR], A, { enabled: false }),
  unconfirmedHrA: p('sub-n397-unconfirmed-hr-a', 'Jabu', 'Unconfirmed', [HR], A, { status: 'FORCE_CHANGE_PASSWORD' }),
  twoCoHrA: p('sub-n397-two-co-hr-a', 'Hlengiwe', 'Twocompanies', [HR], 'two'),
  noMemberHrA: p('sub-n397-no-member-hr-a', 'Gugu', 'Nomember', [HR], 'none'),
  adminO: p('sub-n397-admin-o', 'Sipho', 'Onboardingadmin', ['admin', HR], O),
  empO: p('sub-n397-emp-o', 'Ayanda', 'Onboardingemp', ['employee'], O),
  adminR: p('sub-n397-admin-r', 'Chris', 'Recruitadmin', ['admin', HR], R),
  hrR: p('sub-n397-hr-r', 'Esther', 'Recruithr', [HR], R),
  empR: p('sub-n397-emp-r', 'Dumisani', 'Recruitemp', ['employee'], R),
  empTickR: p('sub-n397-emp-tick-r', 'Busi', 'Recruittick', ['employee', TICK], R),
  adminB: p('sub-n397-admin-b', 'Ruth', 'Mokoena', ['admin'], B),
  hrB: p('sub-n397-hr-b', 'Zanele', 'Companyb', [HR], B),
  hrB2: p('sub-n397-hr-b2', 'Oupa', 'Companybtwo', [HR], B),
  empB: p('sub-n397-emp-b', 'Palesa', 'Companybemp', ['employee'], B),
};
export type Key = keyof typeof PEOPLE;
export const SUB = Object.fromEntries(Object.entries(PEOPLE).map(([k, v]) => [k, v.sub])) as Record<Key, string>;
export const emailOf = (k: Key) => `${PEOPLE[k].sub.replace(/^sub-/, '')}@example-${PEOPLE[k].company === B ? 'mokoena' : 'sunbird'}.co.za`;
export const nameOf = (k: Key) => `${PEOPLE[k].given} ${PEOPLE[k].family}`;
export const LISTED_A: Key[] = ['adminA', 'ownerA', 'hrA', 'empA'];
export const LISTED_B: Key[] = ['adminB', 'hrB', 'hrB2', 'empB'];
export const A_KEYS = (Object.keys(PEOPLE) as Key[]).filter((k) => k.endsWith('A'));
/** The groups of this fake pool (Terraform makes these; a group not here is refused by AdminAddUserToGroup). */
export const POOL_GROUPS = ['admin', HR, 'manager', 'employee', 'guest', 'perm-recruitment', 'perm-it', TICK, 'naleko-onboarding-hr', 'naleko-talentflow-hr', 'naleko-it-provisioning'];

export type World = { tables: Tables; users: any[]; extra?: Record<string, unknown> };
function membersOf(x: P): Row[] {
  if (x.company === 'none') return [];
  if (x.company === 'two') return [member(x.sub, A), member(x.sub, B)];
  return [member(x.sub, x.company)];
}
const userOf = (k: Key, x: P) => ({
  username: x.sub, sub: x.sub, enabled: x.enabled ?? true, status: x.status ?? 'CONFIRMED', groups: [...x.groups],
  attributes: { sub: x.sub, email: emailOf(k), email_verified: 'true', given_name: x.given, family_name: x.family, phone_number: `+2782${String((Object.keys(PEOPLE) as Key[]).indexOf(k)).padStart(7, '0')}` },
});
/**
 * The seeded world. `cards` replaces company cards by id; `drop` leaves people out; `groups` sets a person's groups; `people` adds core-people rows.
 * Each call hands back its own copy.
 */
export function world(o: { cards?: Record<string, Row>; drop?: Key[]; groups?: Partial<Record<Key, string[]>>; people?: Row[]; moreHrB?: number } = {}): World {
  const keys = (Object.keys(PEOPLE) as Key[]).filter((k) => !(o.drop ?? []).includes(k));
  const more = Array.from({ length: o.moreHrB ?? 0 }, (_, i) => p(`sub-n397-more-hr-b-${String(i + 1).padStart(3, '0')}`, 'More', `Hrb${i + 1}`, [HR], B));
  const tables = emptyTables();
  tables[TENANTS] = [...[A, O, R, B].map((id) => o.cards?.[id] ?? card(id)), ...keys.flatMap((k) => membersOf(PEOPLE[k])), ...more.flatMap(membersOf)];
  tables[CORE] = [...(o.people ?? [])];
  return {
    tables,
    users: [
      ...keys.map((k) => ({ ...userOf(k, PEOPLE[k]), ...(o.groups?.[k] ? { groups: [...o.groups[k]!] } : {}) })),
      ...more.map((x) => ({ username: x.sub, sub: x.sub, enabled: true, status: 'CONFIRMED', groups: [...x.groups], attributes: { sub: x.sub, email: `${x.sub.replace(/^sub-/, '')}@example-mokoena.co.za`, given_name: x.given, family_name: x.family } })),
    ],
  };
}
/** The same world after a run: the tables and the pool as the run left them. */
export const after = (w: World, r: Run): World => ({ tables: r.tables, users: r.cognito?.users ?? w.users, extra: w.extra });

// ---------------------------------------------------------------- callers

export const callerOf = (k: Key, more: Partial<Caller> = {}): Caller => {
  const x = PEOPLE[k];
  return { sub: x.sub, email: emailOf(k), groups: [...x.groups], tenant: x.company === 'none' || x.company === 'two' ? A : x.company, ...more };
};
export const C = {
  adminA: callerOf('adminA'),
  ownerA: callerOf('ownerA'),
  adminO: callerOf('adminO'),
  adminR: callerOf('adminR'),
  adminB: callerOf('adminB'),
  pausedAdminA: callerOf('adminA', { paused: 'true' }),
  pausedOwnerA: callerOf('ownerA', { paused: 'true' }),
};
/** Callers the set-up read refuses (AC-A1), each with why. */
export const REFUSED: [string, Caller][] = [
  ['HR who is not an Administrator', callerOf('hrA')],
  ['an employee', callerOf('empA')],
  ['a manager', callerOf('mgrA')],
  ['a guest', callerOf('guestA')],
  ['a tick-only sign-in', callerOf('tickOnlyA')],
  ['an Administrator\'s access token', callerOf('adminA', { extra: { token_use: 'access' } })],
  ['an Administrator\'s token with no company', callerOf('adminA', { tenant: null })],
];

// ---------------------------------------------------------------- runs

export type Opts = { query?: Record<string, string>; headers?: Record<string, string>; body?: unknown; rawBody?: string | null; fail?: unknown; cognitoFail?: string[]; extra?: Record<string, unknown>; env?: Record<string, string> };
/** Every setting both handlers read (nh-395's list, plus the founding company A for companiesOf's callers). */
export const ENV: Record<string, string> = { ...ENV395, LEGACY_TENANT_ID: A };
function go(handler: string, route: string, who: Caller | null, w: World, path: Record<string, string> | undefined, o: Opts): Run {
  const e = httpEvent(route, { path, query: o.query, headers: o.headers, body: o.body }, who);
  if (o.rawBody !== undefined) { if (o.rawBody === null) delete e.body; else e.body = o.rawBody; }
  return run395(handler, e, {
    tables: w.tables, cognito: { users: w.users, groups: POOL_GROUPS }, fail: o.fail,
    extra: { indexes: { by_company: ['tenant_id', 'list_key'] }, ...(o.cognitoFail ? { cognitoFail: o.cognitoFail } : {}), ...(w.extra ?? {}), ...(o.extra ?? {}) },
  }, { ...ENV, ...(o.env ?? {}) });
}
/** GET /v1/admin/company/set-up as `who`. */
export const setUp = (who: Caller | null, w: World, o: Opts = {}) => go(SETUP_HANDLER, SETUP_ROUTE, who, w, undefined, o);
/** GET the Users and roles list as `who`. */
export const list = (who: Caller, w: World, o: Opts = {}) => go(USERS_HANDLER, LIST_ROUTE, who, w, undefined, o);
/** PUT one person's line with `body` as `who`. */
export const put = (who: Caller, personId: string, body: unknown, w: World, o: Opts = {}) => go(USERS_HANDLER, SET_ROUTE, who, w, { personId }, { ...o, body });

// ---------------------------------------------------------------- reading a run

export const statusOf = (r: Run) => answer(r).status;
export const bodyOf = (r: Run) => answer(r).body;
export const headerOf = (r: Run, name: string) => Object.entries(answer(r).headers ?? {}).find(([k]) => k.toLowerCase() === name.toLowerCase())?.[1];
export const say = (r: Run) => `${statusOf(r)} ${String(JSON.stringify(bodyOf(r)) ?? 'no body').slice(0, 300)}${r.error ? ` threw ${r.error.name}: ${String(r.error.message ?? '').slice(0, 300)}` : ''}`;
export const awsCalls = (r: Run): Call[] => r.calls.filter((c) => c.service !== 'log');
export const cognitoCalls = (r: Run) => awsCalls(r).filter((c) => c.service === 'cognito');
export const dynamoCalls = (r: Run) => awsCalls(r).filter((c) => c.service === 'dynamodb');
export const GROUP_WRITE = /^Admin(AddUserToGroup|RemoveUserFromGroup|CreateUser|DeleteUser|UpdateUserAttributes|DeleteUserAttributes|DisableUser|EnableUser|SetUserPassword|ResetUserPassword|UserGlobalSignOut)$|^(CreateGroup|DeleteGroup|UpdateGroup)$/;
export const cognitoWrites = (r: Run) => cognitoCalls(r).filter((c) => GROUP_WRITE.test(c.op ?? ''));
export const groupMoves = (r: Run) => cognitoCalls(r).filter((c) => /^Admin(AddUserToGroup|RemoveUserFromGroup)$/.test(c.op ?? '')).map((c) => `${c.op} ${c.input?.GroupName} ${c.input?.Username}`);
export const tableWrites = (r: Run) => dynamoCalls(r).filter((c) => /^(PutItem|UpdateItem|DeleteItem|BatchWriteItem|TransactWriteItems)$/.test(c.op ?? ''));
const plain = (x: Row): Record<string, any> => Object.fromEntries(Object.entries(x).map(([k, v]) => [k, v?.S ?? v?.N ?? v?.BOOL ?? v?.SS ?? v]));
/** The audit rows (sk ACCESS#...) in the company list after a run. */
export const accessRows = (t: Tables) => (t[TENANTS] ?? []).map(plain).filter((x) => String(x['sk'] ?? '').startsWith('ACCESS#'));
export const groupsAfter = (r: Run, sub: string) => [...(((r.cognito?.users ?? []) as any[]).find((u) => u.sub === sub)?.groups ?? [])].sort();
export const groupsIn = (w: World, sub: string) => [...(w.users.find((u) => u.sub === sub)?.groups ?? [])].sort();
export const peopleOf = (r: Run): any[] => (Array.isArray(bodyOf(r)?.people) ? bodyOf(r).people : []);
export const idsOf = (r: Run): string[] => peopleOf(r).map((x) => x.id);
