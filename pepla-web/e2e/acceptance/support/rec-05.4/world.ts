import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { httpEvent, type Failure, type PoolUser, type Row, type Run, type Tables } from '../rec-14/lambda-harness';
import { A, B, D, TENANTS, authorizerOf, av, companyRows, fileOf, plain, settings, type Caller } from '../rec-02/world';

/**
 * REC-05.4 (NH-326): the world of the Approve offers tick routes (spec onboarding-cards/specs/NH-326.md, rules 1 to 5).
 *
 * It runs the real handler lambda/adminOfferApprovers in a fresh Node process per call (a cold Lambda) against this card's fake AWS
 * (./fake-aws, copied from ../rec-05/fake-aws with code added only: AdminRemoveUserFromGroup, the pool's own group list so a group
 * the pool does not have is ResourceNotFoundException, and one group's read failing). ../rec-05 is read, never changed.
 *
 * Companies are REC-02's rows (support/rec-02/world.ts companyRows): A is the founding company (Recruitment on by default), B has
 * Recruitment on, D has it off. LEGACY_TENANT_ID is A in every run, so a person with no Member row would be A's if the code ever took
 * the founding company for them (it must not: REC-14 rule 12, spec rule 3).
 *
 * In this pool a person's Cognito user name is their sub (infra/cognito.tf username_attributes = ["email"]), so `username` = `sub`.
 * Every person has a phone number and a staff number attribute, so an answer that leaks one is seen. All names are made up.
 */
export { A, B, D, plain };
export type { Caller, PoolUser, Row, Run, Tables };

export const POOL = 'af-south-1_Rec01Fake'; // settings() COGNITO_POOL_ID
export const HANDLER = 'adminOfferApprovers';
export const TICK = 'perm-approve-offers';
export const ROLES = ['admin', 'hr_staff', 'manager', 'employee', 'guest'];
export const PERMS = ['perm-recruitment', 'perm-it', 'perm-approve-offers'];
/** lambda/shared/roles.mjs OLD_GROUPS keys (read 30 Nov on develop 9e1e243). */
export const OLD_GROUPS = [
  'naleko-talentflow-admin', 'TalentFlowAdmin', 'naleko-onboarding-hr', 'naleko-talentflow-hr', 'HRDirector', 'naleko-talentflow-hiringmanager',
  'HiringManager', 'PanelMember', 'FinanceLead', 'naleko-it-provisioning', 'ITAdmin', 'ITSpecialist', 'ComplianceOfficer',
];
/** The old group names the dev sign-in pool has (spec rule 3: ListGroups on naleko-dev-user-pool, 30 Nov). */
export const DEV_OLD_GROUPS = ['naleko-onboarding-hr', 'naleko-talentflow-hr', 'naleko-it-provisioning'];
/** The groups of this fake pool by default: every new name, the three dev old names, and FinanceLead and TalentFlowAdmin (so the locked tick can be seen). */
export const POOL_GROUPS = [...ROLES, ...PERMS, ...DEV_OLD_GROUPS, 'FinanceLead', 'TalentFlowAdmin'];

type P = { sub: string; given: string; family: string; groups: string[]; company: 'A' | 'B' | 'D' | 'none' | 'AB'; enabled?: boolean; status?: string; attrs?: Record<string, string> };
const person = (sub: string, given: string, family: string, groups: string[], company: P['company'], more: Partial<P> = {}): P => ({ sub, given, family, groups, company, ...more });

/**
 * The people. Listed for A's Admin (CONFIRMED, enabled, in admin/hr_staff/employee, one Member row for A): adminA .. customRolesA.
 * Not listed: the rest.
 */
export const PEOPLE = {
  // A, listed
  adminA: person('sub-r054-admin-a', 'Nomvula', 'Admin', ['admin'], 'A'),
  hrRecA: person('sub-r054-hr-rec-a', 'Pieter', 'van der Merwe', ['hr_staff', 'perm-recruitment', 'perm-it'], 'A'),
  empA: person('sub-r054-emp-a', 'Kagiso', 'Sithole', ['employee'], 'A'),
  empTickA: person('sub-r054-emp-tick-a', 'buhle', 'Molefe', ['employee', TICK], 'A'), // lower-case given name: the sort ignores case
  hrOldA: person('sub-r054-hr-old-a', 'Mpho', 'Radebe', ['hr_staff', 'naleko-talentflow-hr'], 'A'),
  mgrEmpA: person('sub-r054-mgr-emp-a', 'Refilwe', 'Dlamini', ['manager', 'employee'], 'A'),
  itEmpA: person('sub-r054-it-emp-a', 'Sizwe', 'Ndlovu', ['employee', 'perm-it'], 'A'),
  financeA: person('sub-r054-finance-a', 'Ayanda', 'Mkhize', ['employee', 'FinanceLead'], 'A'),
  financeTickA: person('sub-r054-finance-tick-a', 'Busi', 'Shabalala', ['employee', 'FinanceLead', TICK], 'A'),
  tfAdminA: person('sub-r054-tf-admin-a', 'Chris', 'Naidoo', ['hr_staff', 'TalentFlowAdmin'], 'A'),
  isAdminAttrA: person('sub-r054-is-admin-a', 'Dumisani', 'Mabaso', ['employee'], 'A', { attrs: { 'custom:isAdmin': 'true' } }),
  customRolesA: person('sub-r054-custom-roles-a', 'Esther', 'Hadebe', ['employee'], 'A', { attrs: { 'custom:roles': '["ADMIN"]' } }),
  nameless: person('sub-r054-nameless-a', '', '', ['employee'], 'A'),
  // A, not listed
  noMemberA: person('sub-r054-no-member-a', 'Fikile', 'Ngcobo', ['employee'], 'none'),
  noMemberTickA: person('sub-r054-no-member-tick-a', 'Gugu', 'Zwane', ['hr_staff', TICK], 'none'),
  twoMemberA: person('sub-r054-two-member-a', 'Hlengiwe', 'Khoza', ['employee'], 'AB'),
  disabledA: person('sub-r054-disabled-a', 'Itumeleng', 'Mokoena', ['employee'], 'A', { enabled: false }),
  unconfirmedA: person('sub-r054-unconfirmed-a', 'Jabu', 'Buthelezi', ['employee'], 'A', { status: 'FORCE_CHANGE_PASSWORD' }),
  managerOnlyA: person('sub-r054-manager-only-a', 'Karabo', 'Mazibuko', ['manager'], 'A'),
  guestOnlyA: person('sub-r054-guest-only-a', 'Lebo', 'Ntuli', ['guest'], 'A'),
  tickOnlyA: person('sub-r054-tick-only-a', 'Mandla', 'Gumede', [TICK], 'A'),
  // B
  adminB: person('sub-r054-admin-b', 'Lerato', 'Bontle', ['admin'], 'B'),
  empB: person('sub-r054-emp-b', 'Oupa', 'Vilakazi', ['employee'], 'B'),
  empTickB: person('sub-r054-emp-tick-b', 'Palesa', 'Msimang', ['employee', TICK], 'B'),
  // D (Recruitment off)
  adminD: person('sub-r054-admin-d', 'Dineo', 'Moloi', ['admin'], 'D'),
  empD: person('sub-r054-emp-d', 'Sello', 'Mthethwa', ['employee'], 'D'),
};
export type Key = keyof typeof PEOPLE;
export const SUB = Object.fromEntries(Object.entries(PEOPLE).map(([k, v]) => [k, v.sub])) as Record<Key, string>;
/** Who A's Admin must see, and who B's Admin must see. */
export const LISTED_A: Key[] = ['adminA', 'hrRecA', 'empA', 'empTickA', 'hrOldA', 'mgrEmpA', 'itEmpA', 'financeA', 'financeTickA', 'tfAdminA', 'isAdminAttrA', 'customRolesA', 'nameless'];
export const LISTED_B: Key[] = ['adminB', 'empB', 'empTickB'];
export const NOT_LISTED_A: Key[] = ['noMemberA', 'noMemberTickA', 'twoMemberA', 'disabledA', 'unconfirmedA', 'managerOnlyA', 'guestOnlyA', 'tickOnlyA'];

export const emailOf = (k: Key) => `${PEOPLE[k].sub.replace(/^sub-/, '')}@sunbird-bakery.co.za`;
export const phoneOf = (k: Key) => `+2782${String(Object.keys(PEOPLE).indexOf(k)).padStart(7, '0')}`;
export const STAFF_NO = (k: Key) => `STAFF-${PEOPLE[k].sub.toUpperCase()}`;
/** The name the answer must carry: given and family name, else the email. */
export const nameOf = (k: Key) => [PEOPLE[k].given, PEOPLE[k].family].filter(Boolean).join(' ') || emailOf(k);

export function poolUser(p: P, key?: string): PoolUser {
  const k = (key ?? Object.entries(PEOPLE).find(([, v]) => v.sub === p.sub)?.[0]) as Key;
  return {
    username: p.sub, sub: p.sub, enabled: p.enabled ?? true, status: p.status ?? 'CONFIRMED', groups: [...p.groups],
    attributes: {
      sub: p.sub, email: k ? emailOf(k) : `${p.sub}@sunbird-bakery.co.za`, email_verified: 'true', ...(p.given ? { given_name: p.given } : {}), ...(p.family ? { family_name: p.family } : {}),
      phone_number: k ? phoneOf(k) : '+27820000000', 'custom:staff_number': k ? STAFF_NO(k) : 'STAFF-X', ...(p.attrs ?? {}),
    },
  };
}
const member = (sub: string, c: string) => av({ pk: `USER#${sub}`, sk: `TENANT#${c}`, tenant_id: c, created_at: '2026-11-01T08:00:00.000Z' });
function membersOf(p: P): Row[] {
  if (p.company === 'none') return [];
  if (p.company === 'AB') return [member(p.sub, A), member(p.sub, B)];
  return [member(p.sub, { A, B, D }[p.company])];
}

export type World = { tables: Tables; users: PoolUser[]; groups: string[] };
/** The seeded world: the company rows, every Member row, every pool user. Each call hands back its own copy. */
export function world(extra: P[] = []): World {
  const all = [...Object.values(PEOPLE), ...extra];
  return {
    tables: { [TENANTS]: [...companyRows(), ...all.flatMap(membersOf)] },
    users: all.map((p) => poolUser(p)),
    groups: [...POOL_GROUPS],
  };
}
/** n more employees of A (for the 60-a-page read), named so they sort after everyone else. */
export function manyEmployees(n: number): P[] {
  return Array.from({ length: n }, (_, i) => person(`sub-r054-bulk-${String(i + 1).padStart(3, '0')}`, 'Zz Bulk', String(i + 1).padStart(3, '0'), ['employee'], 'A'));
}
/** The same world after a run: the tables and the pool as the run left them. */
export const after = (w: World, r: RunOut): World => ({ tables: r.tables, users: r.cognito?.users ?? w.users, groups: w.groups });

// ---------------------------------------------------------------- callers

const callerOf = (k: Key, extra: Partial<Caller> = {}): Caller => {
  const p = PEOPLE[k];
  const company = p.company === 'A' || p.company === 'B' || p.company === 'D' ? p.company : null;
  return { name: k, groups: p.groups, sub: p.sub, company, claims: { given_name: p.given, family_name: p.family, email: emailOf(k) }, ...extra };
};
export const C = {
  adminA: callerOf('adminA'),
  adminB: callerOf('adminB'),
  adminD: callerOf('adminD'),
  /** HR with the Recruitment tick and no admin role: a Recruiter. */
  recruiterA: callerOf('hrRecA'),
  /** HR without the admin role and without the Recruitment tick. */
  hrA: { ...callerOf('hrOldA'), name: 'HR without the admin role', groups: ['hr_staff'] },
  empTickA: callerOf('empTickA'),
  adminAccessToken: { ...callerOf('adminA'), name: 'A\'s Admin with an access token', claims: { token_use: 'access' } },
  adminNoCompany: { ...callerOf('adminA'), name: 'an Admin whose token has no company', company: null },
} satisfies Record<string, Caller>;

// ---------------------------------------------------------------- runs

export type Opts = { headers?: Record<string, string>; query?: Record<string, string>; env?: Record<string, string>; fail?: Failure; cognitoFail?: string[]; cognitoFailGroups?: string[]; groups?: string[]; rawBody?: string | null };
export type RunOut = Run & { cognito?: { users: PoolUser[] } };

const FAKE_AWS = join(__dirname, 'fake-aws');
export const ENV = (extra: Record<string, string> = {}) => settings({ LEGACY_TENANT_ID: A, ...extra });

function runHandler(event: unknown, w: World, o: Opts): RunOut {
  const dir = mkdtempSync(join(tmpdir(), 'rec-05.4-'));
  const worldFile = join(dir, 'world.json');
  writeFileSync(worldFile, JSON.stringify({
    tables: structuredClone(w.tables), secrets: {}, pageSize: 4, indexes: {},
    cognito: { users: structuredClone(w.users), groups: [...(o.groups ?? w.groups)] },
    ...(o.fail ? { fail: o.fail } : {}), ...(o.cognitoFail ? { cognitoFail: o.cognitoFail } : {}), ...(o.cognitoFailGroups ? { cognitoFailGroups: o.cognitoFailGroups } : {}),
  }));
  const eventFile = join(dir, 'event.json');
  writeFileSync(eventFile, JSON.stringify(event));
  const out = execFileSync(process.execPath, ['--no-warnings', '--require', join(FAKE_AWS, 'cjs-hook.cjs'), '--import', join(FAKE_AWS, 'register.mjs'), join(FAKE_AWS, 'run.mjs'), fileOf(HANDLER), eventFile], {
    cwd: dir, encoding: 'utf8', timeout: 30_000, maxBuffer: 32 * 1024 * 1024,
    env: { PATH: process.env['PATH'] ?? '', TEN03_WORLD: worldFile, AWS_REGION: 'af-south-1', AWS_ACCESS_KEY_ID: 'rec054-fake', AWS_SECRET_ACCESS_KEY: 'rec054-fake', POWERTOOLS_DEV: 'false', POWERTOOLS_TRACE_ENABLED: 'false', ...ENV(o.env) },
  });
  const line = out.split('\n').find((l) => l.startsWith('@@TEN03@@'));
  if (!line) throw new Error(`the run printed no result:\n${out.slice(-2000)}`);
  const r = JSON.parse(line.slice('@@TEN03@@'.length));
  return { response: r.response, error: r.error, calls: r.calls, tables: r.tables, cognito: r.cognito };
}

export const LIST_ROUTE = 'GET /v1/admin/company/offer-approvers';
export const SET_ROUTE = 'PUT /v1/admin/company/offer-approvers/{personId}';

function event(routeKey: string, who: Caller, personId: string | undefined, body: unknown, o: Opts): any {
  const [method, route] = routeKey.split(' ') as [string, string];
  const e = httpEvent({ authorizer: authorizerOf(who), path: personId === undefined ? undefined : { personId }, query: o.query, headers: o.headers, body });
  const raw = route.replace('{personId}', encodeURIComponent(personId ?? ''));
  e.routeKey = routeKey;
  e.rawPath = raw;
  e.requestContext.routeKey = routeKey;
  e.requestContext.http.method = method;
  e.requestContext.http.path = raw;
  if (o.rawBody !== undefined) { if (o.rawBody === null) delete e.body; else e.body = o.rawBody; }
  return e;
}
/** GET the list as `who`. */
export const list = (who: Caller, w: World, o: Opts = {}) => runHandler(event(LIST_ROUTE, who, undefined, undefined, o), w, o);
/** PUT { approve_offers } (or any body) on one person as `who`. */
export const set = (who: Caller, personId: string, body: unknown, w: World, o: Opts = {}) => runHandler(event(SET_ROUTE, who, personId, body, o), w, o);

// ---------------------------------------------------------------- reading a run

export const statusOf = (r: Run) => r.response?.statusCode as number | undefined;
export const bodyOf = (r: Run): any => { try { return JSON.parse(r.response?.body ?? 'null'); } catch { return r.response?.body; } };
export const describe = (r: Run) => `${statusOf(r)} ${JSON.stringify(bodyOf(r)).slice(0, 400)}${r.error ? ` (threw ${r.error.name}: ${r.error.message.slice(0, 200)})` : ''}`;
export const awsCalls = (r: Run) => r.calls.filter((c: any) => c.service !== 'log' && c.service !== 'step') as any[];
export const cognitoCalls = (r: Run) => awsCalls(r).filter((c) => c.service === 'cognito');
export const dynamoCalls = (r: Run) => awsCalls(r).filter((c) => c.service === 'dynamodb');
export const GROUP_WRITES = /^Admin(AddUserToGroup|RemoveUserFromGroup|CreateUser|DeleteUser|UpdateUserAttributes|DeleteUserAttributes|DisableUser|EnableUser|SetUserPassword|ResetUserPassword)$/;
export const cognitoWrites = (r: Run) => cognitoCalls(r).filter((c) => GROUP_WRITES.test(c.op) || /^(CreateGroup|DeleteGroup|UpdateGroup)$/.test(c.op));
export const tableWrites = (r: Run) => dynamoCalls(r).filter((c) => /PutItem|UpdateItem|DeleteItem|BatchWriteItem|TransactWriteItems/.test(c.op));
export const isModulesRead = (c: any) => c.service === 'dynamodb' && c.op === 'GetItem' && JSON.stringify(c.input?.Key ?? {}).includes('PROFILE');
export const logLines = (r: Run) => r.calls.filter((c: any) => c.service === 'log').map((c: any) => ({ level: String(c.level), text: `${c.message}${c.extra === undefined ? '' : ' ' + JSON.stringify(c.extra)}` }));
/** The audit rows (sk ACCESS#...) in the company list. */
export const accessRows = (t: Tables) => (t[TENANTS] ?? []).map(plain).filter((x) => String(x['sk'] ?? '').startsWith('ACCESS#'));
/** The groups a person is in after a run. */
export const groupsAfter = (r: RunOut, sub: string) => [...((r.cognito?.users ?? []).find((u) => u.sub === sub)?.groups ?? [])].sort();
export const groupsIn = (w: World, sub: string) => [...(w.users.find((u) => u.sub === sub)?.groups ?? [])].sort();
export { TENANTS };
