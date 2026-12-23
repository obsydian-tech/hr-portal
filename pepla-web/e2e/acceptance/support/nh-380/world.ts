import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPO } from '../infra-harness';
import { A, B } from '../ten-02/world';
import { httpEvent, jwtAuthorizer } from '../ten-02/lambda-harness';
import { av, pid, type Row } from '../nh-370/world';
import { nalekoGroups } from '../nh-389/world';

/**
 * NH-380 (ER-16) step A: a manager reads their own direct team, server half. Runs the real handler (lambda/getMyTeam/index.mjs) once per
 * call, in a fresh Node process, against ./fake-aws (nh-372's copy plus: this card's table name, the by_manager index that answers only
 * what infra/core-people.tf projects into it, and a refusal of consistent reads on an index). Nothing reaches AWS or any AI.
 * Spec: onboarding-cards/specs/NH-380.md. Every person, address and number here is invented.
 */
export { REPO, A, B, av, pid };
export type { Row };
export const HANDLER = join(REPO, 'lambda', 'getMyTeam', 'index.mjs');
export const DIR = join(REPO, 'lambda', 'getMyTeam');
export const TABLE = 'nh380-core-people-under-test';
export const NOW = '2026-12-22T08:00:00.000Z';
const FAKE_AWS = join(__dirname, 'fake-aws');

export const FORBIDDEN = { error: 'Forbidden' };
export const FAILED = { error: 'Something went wrong' };
export const NO_RECORD = { found: false, people: [], capped: false };
export const TOP_KEYS = ['found', 'people', 'capped'].sort();
export const PERSON_KEYS = ['first_name', 'last_name', 'preferred_name', 'job_title', 'email', 'status', 'start_date'].sort();
/** D-380.5: exactly these names, `status` being a reserved word the handler reaches through #status. */
export const PROJECTION = ['pk', 'sk', 'kind', 'first_name', 'last_name', 'preferred_name', 'job_title', 'work_email', 'start_date', 'status'].sort();

/** The sign-ins of the stand-in. */
export const SUB = {
  m1: 'sub-nh380-manager-one-0001', m2: 'sub-nh380-manager-two-0002', mb: 'sub-nh380-manager-b-0003', boss: 'sub-nh380-boss-0004', stranger: 'sub-nh380-stranger-0005',
  emp: 'sub-nh380-employee-0006', hr: 'sub-nh380-hr-0007', r1: 'sub-nh380-report-one-0008',
};
export const M1 = { id: pid(1, 'm1'), tenant: A };
export const M2 = { id: pid(2, 'm2'), tenant: A };
export const BOSS = { id: pid(3, 'bo'), tenant: A };
/** Company B's manager has the SAME person id as M1 and the same sign-in (D-380.4 and AC-3). */
export const M1B = { id: M1.id, tenant: B };
export const MB = { id: pid(5, 'mb'), tenant: B };
export const MGR_KEY = (t: string, id: string) => `TENANT#${t}#MGR#${id}`;

export type Person = { id: string; tenant: string };
export type PersonOpts = {
  first: string; last: string; preferred?: string | null; status?: string; title?: string | null; email?: string | null; start?: string | null;
  manager?: Person | null; sub?: string; kind?: string; sk?: string; extra?: Record<string, unknown>; noListKey?: boolean;
};
/** The invented values a manager must never be given. They sit on every stored PROFILE on purpose, so a stand-in that returns whole rows shows them. */
export const PRIVATE = {
  phone: '082 555 0147', personal_email: 'private.person@mail.example', address: '14 Bree Street, Cape Town, 8001', date_of_birth: '1994-07-14',
  id_number: '9407145012088', tax_number: '1234567890', bank_account: '62001234417', salary: '32000.00', department: 'Planted Department', location: 'Planted Location',
  staff_number: 'SB-PLANTED-0042', employee_id: 'planted-employee-id', manager_name: 'Planted Manager Name', work_type: 'Planted Work Type', hidden: 'Planted Hidden Value',
};
/** A stored PROFILE as core-people holds it (infra/core-people.tf by_manager reads mgr_key and list_key from it). */
export function person(p: Person, o: PersonOpts): Row {
  const status = o.status ?? 'ACTIVE';
  const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const raw: Record<string, unknown> = {
    pk: `TENANT#${p.tenant}#PERSON#${p.id}`, sk: o.sk ?? 'PROFILE', kind: o.kind ?? 'PROFILE', tenant_id: p.tenant, person_id: p.id, origin: 'app', changed_by: 'sub-someone', changed_at: '2026-12-01T09:00:00.000Z',
    first_name: o.first, last_name: o.last, ...(o.preferred === undefined || o.preferred === null ? {} : { preferred_name: o.preferred }), status,
    ...(o.start === null ? {} : { start_date: o.start ?? '2025-03-01' }), ...(o.title === null ? {} : { job_title: o.title ?? 'Baker' }),
    ...(o.email === null ? {} : { work_email: o.email ?? `${slug(o.first)}.${slug(o.last)}@sunbirdbakery.example` }),
    ...PRIVATE, version: 4, open_employment: 'EMP#2025-03-01',
    ...(o.manager ? { manager_id: o.manager.id, mgr_key: MGR_KEY(o.manager.tenant, o.manager.id) } : {}),
    ...(o.noListKey ? {} : { list_key: `${status}#${slug(o.last)}#${slug(o.first)}` }),
    ...(o.sub ? { user_sub: o.sub } : {}),
    ...(o.extra ?? {}),
  };
  return Object.fromEntries(Object.entries(raw).filter(([, v]) => v !== undefined).map(([k, v]) => [k, av(v)]));
}

/** The names the answer must hold, and the ones it must not (company A's team of M1, company B's team of the same person id). */
export const TEAM_A = {
  /** Listed, in the order the answer must hold: last name, first name, then person id. */
  listed: [
    { id: pid(11, 'r1'), first: 'Anele', last: 'Dlamini', preferred: 'Ane', status: 'ON_NOTICE', title: 'Delivery Driver', email: 'anele.dlamini@sunbirdbakery.example', start: '2024-02-01' },
    { id: pid(12, 'r2'), first: 'Sipho', last: 'Khumalo', preferred: null, status: 'NEW', title: null, email: 'sipho.khumalo@sunbirdbakery.example', start: null },
    { id: pid(13, 'r3'), first: 'Thandiwe', last: 'Mokoena', preferred: 'Zed', status: 'ACTIVE', title: 'Senior Sales Consultant', email: null, start: '2025-03-01' },
    { id: pid(14, 'r4'), first: 'Thandiwe', last: 'Mokoena', preferred: 'Anna', status: 'ACTIVE', title: 'Baker', email: 'thandi.mokoena@sunbirdbakery.example', start: '2023-06-01' },
    { id: pid(15, 'r5'), first: 'Zodwa', last: 'Zulu', preferred: 'Zo', status: 'ACTIVE', title: 'Cashier', email: 'zodwa.zulu@sunbirdbakery.example', start: '2025-11-03' },
  ],
  left: { id: pid(16, 'r6'), first: 'Lindiwe', last: 'Left-Planted', status: 'LEFT', email: 'lindiwe.left@sunbirdbakery.example' },
  withdrawn: { id: pid(17, 'r7'), first: 'Wanda', last: 'Withdrawn-Planted', status: 'WITHDRAWN', email: 'wanda.withdrawn@sunbirdbakery.example' },
  /** Reports to M2, not to M1. */
  ofM2: { id: pid(21, 'r8'), first: 'Mandla', last: 'OfManagerTwo-Planted', status: 'ACTIVE', email: 'mandla.m2@sunbirdbakery.example' },
  /** Reports to the first report (a second level): never listed for M1. */
  second: { id: pid(22, 'r9'), first: 'Second', last: 'Level-Planted', status: 'ACTIVE', email: 'second.level@sunbirdbakery.example' },
};
export const TEAM_B = [
  { id: pid(31, 'b1'), first: 'Bongani', last: 'Elsewhere-Planted', email: 'bongani.elsewhere@companyb.example' },
  { id: pid(32, 'b2'), first: 'Busisiwe', last: 'Elsewhere-Planted', email: 'busisiwe.elsewhere@companyb.example' },
];
/** Every word of company B's team: none may reach company A's answer or logs, and the other way round for A's. */
export const B_WORDS = ['Bongani', 'Busisiwe', 'Elsewhere-Planted', 'companyb.example', MB.id, TEAM_B[0]!.id, TEAM_B[1]!.id];
export const A_WORDS = ['Anele', 'Dlamini', 'Khumalo', 'Mokoena', 'Zulu', 'Left-Planted', 'OfManagerTwo-Planted', 'Level-Planted', 'sunbirdbakery.example'];

/** A whole company A and company B, as core-people holds them. */
export function world(): Row[] {
  const rows: Row[] = [];
  const add = (p: Person, o: PersonOpts) => rows.push(person(p, o));
  add(M1, { first: 'Mpho', last: 'Mahlangu', sub: SUB.m1, manager: BOSS, email: 'mpho.mahlangu@sunbirdbakery.example' });
  add(M2, { first: 'Mary', last: 'Mkhize', sub: SUB.m2, manager: BOSS, email: 'mary.mkhize@sunbirdbakery.example' });
  add(BOSS, { first: 'Bheki', last: 'Boss', sub: SUB.boss, email: 'bheki.boss@sunbirdbakery.example' });
  // Stored in the reverse of the order the answer must hold, so a handler that does not sort shows it.
  for (const r of [...TEAM_A.listed].reverse()) add({ id: r.id, tenant: A }, { ...r, manager: M1 });
  add({ id: TEAM_A.left.id, tenant: A }, { ...TEAM_A.left, manager: M1 });
  add({ id: TEAM_A.withdrawn.id, tenant: A }, { ...TEAM_A.withdrawn, manager: M1 });
  add({ id: TEAM_A.ofM2.id, tenant: A }, { ...TEAM_A.ofM2, manager: M2 });
  add({ id: TEAM_A.second.id, tenant: A }, { ...TEAM_A.second, manager: { id: TEAM_A.listed[2]!.id, tenant: A } });
  // Company B: the same person id and the same sign-in as M1, and company B's own manager.
  add(M1B, { first: 'Mpho', last: 'Bee-Planted', sub: SUB.m1, manager: MB, email: 'mpho.bee@companyb.example' });
  add(MB, { first: 'Bhekisisa', last: 'Bee-Boss-Planted', sub: SUB.mb, email: 'boss.bee@companyb.example' });
  for (const r of TEAM_B) add({ id: r.id, tenant: B }, { ...r, manager: M1B });
  return rows;
}

// ---------------------------------------------------------------- callers

export type Who =
  | 'm1' | 'm2' | 'm1b' | 'mb' | 'stranger' | 'strangerB' | 'm1AndEmployee' | 'm1AndHr' | 'm1AndAdmin' | 'm1WithTicks'
  | 'accessM1' | 'employee' | 'hr' | 'admin' | 'guest' | 'noGroups' | 'near' | 'nearEmployee' | 'agent' | 'noTenant' | 'tickOnly';
const claims = (o: Record<string, unknown>) => jwtAuthorizer({ sub: SUB.m1, email: 'mpho.mahlangu@sunbirdbakery.example', email_verified: 'true', tenant_id: A, 'cognito:groups': '[manager]', given_name: 'Mpho', family_name: 'Mahlangu', ...o });
export function authorizer(who: Who): unknown {
  switch (who) {
    case 'm1': return claims({});
    case 'm2': return claims({ sub: SUB.m2, email: 'mary.mkhize@sunbirdbakery.example' });
    case 'm1b': return claims({ tenant_id: B });
    case 'mb': return claims({ sub: SUB.mb, tenant_id: B });
    case 'stranger': return claims({ sub: SUB.stranger });
    case 'strangerB': return claims({ sub: SUB.stranger, tenant_id: B });
    case 'm1AndEmployee': return claims({ 'cognito:groups': '[manager employee]' });
    case 'm1AndHr': return claims({ 'cognito:groups': '[manager hr_staff]' });
    case 'm1AndAdmin': return claims({ 'cognito:groups': '[admin manager]' });
    case 'm1WithTicks': return claims({ 'cognito:groups': '[manager perm-recruitment perm-it]' });
    case 'accessM1': return claims({ token_use: 'access' });
    case 'employee': return claims({ sub: SUB.emp, 'cognito:groups': '[employee]' });
    case 'hr': return claims({ sub: SUB.hr, 'cognito:groups': '[hr_staff]' });
    case 'admin': return claims({ 'cognito:groups': '[admin]' });
    case 'guest': return claims({ 'cognito:groups': '[guest]' });
    case 'noGroups': return claims({ 'cognito:groups': undefined });
    case 'near': return claims({ 'cognito:groups': '[managers]' });
    case 'nearEmployee': return claims({ 'cognito:groups': '[manager-extra Manager]' });
    case 'agent': return { lambda: { actor: 'AGENT', tenant_id: A } };
    case 'noTenant': return claims({ tenant_id: undefined });
    case 'tickOnly': return claims({ 'cognito:groups': '[perm-recruitment]' });
    default: throw new Error(who);
  }
}
/** Callers that are not a manager's ID token: each gets 403 Forbidden and no read. */
export const NOT_MANAGER: Who[] = ['accessM1', 'employee', 'hr', 'admin', 'guest', 'noGroups', 'near', 'nearEmployee', 'agent', 'tickOnly'];

// ---------------------------------------------------------------- one call

export type Call = { service: string; op?: string; table?: string; input?: any; level?: string; message?: string; keyId?: string; bus?: string };
export type Run = {
  status: number; body: any; raw: string; headers: Record<string, string>; response: any; error?: { name?: string; message: string }; calls: Call[]; logs: string[];
  dynamo: Call[]; queries: Call[]; signin: Call[]; manager: Call[]; other: Call[]; writes: Call[]; kms: Call[]; events: Call[]; all: string;
};
export type WorldOpts = {
  rows?: Row[]; pageRows?: number; ignoreProjection?: boolean; indexAll?: boolean; fail?: unknown; indexPlant?: { index: string; rows: Row[] }; now?: string;
};
export type Ask = { who?: Who; authorizer?: unknown; body?: unknown; query?: Record<string, string>; headers?: Record<string, string>; path?: Record<string, string> };
const WRITE = /^(PutItem|UpdateItem|DeleteItem|BatchWriteItem|TransactWriteItems)$/;

export function call(a: Ask = {}, w: WorldOpts = {}, env: Record<string, string | undefined> = {}): Run {
  const event = httpEvent({ authorizer: 'authorizer' in a ? a.authorizer : authorizer(a.who ?? 'm1'), path: a.path, query: a.query, headers: a.headers, body: a.body });
  event.routeKey = 'GET /v1/me/team'; event.rawPath = '/v1/me/team'; event.requestContext.routeKey = 'GET /v1/me/team';
  event.requestContext.http.path = '/v1/me/team'; event.requestContext.http.method = 'GET';
  const dir = mkdtempSync(join(tmpdir(), 'nh-380-'));
  const worldFile = join(dir, 'world.json');
  const eventFile = join(dir, 'event.json');
  const stand = {
    tables: { [TABLE]: w.rows ?? world() }, indexes: {}, secrets: {}, cognito: { users: [] }, tablesOut: false,
    ...(w.pageRows ? { queryPageSize: w.pageRows } : {}),
    ...(w.ignoreProjection ? { ignoreProjection: true } : {}), ...(w.indexAll ? { indexAll: true } : {}), ...(w.fail ? { fail: w.fail } : {}),
    ...(w.indexPlant ? { indexPlant: w.indexPlant } : {}), now: w.now ?? NOW,
  };
  writeFileSync(worldFile, JSON.stringify(stand));
  writeFileSync(eventFile, JSON.stringify(event));
  const none = (name: string, message: string): Run => ({ status: NaN, body: null, raw: '', headers: {}, response: undefined, error: { name, message }, calls: [], logs: [], dynamo: [], queries: [], signin: [], manager: [], other: [], writes: [], kms: [], events: [], all: '' });
  if (!existsSync(HANDLER)) return none('NotBuilt', `${HANDLER} does not exist yet (NH-380 builds it)`);
  const envVars: Record<string, string> = { CORE_PEOPLE_TABLE: TABLE };
  for (const [k, v] of Object.entries(env)) { if (v === undefined) delete envVars[k]; else envVars[k] = v; }
  const r = spawnSync(process.execPath, ['--no-warnings', '--require', join(FAKE_AWS, 'cjs-hook.cjs'), '--import', join(FAKE_AWS, 'register.mjs'), join(FAKE_AWS, 'run.mjs'), HANDLER, eventFile], {
    cwd: dir, encoding: 'utf8', timeout: 120_000, maxBuffer: 256 * 1024 * 1024,
    env: { PATH: process.env['PATH'] ?? '', TEN03_WORLD: worldFile, AWS_REGION: 'af-south-1', AWS_ACCESS_KEY_ID: 'nh380-fake', AWS_SECRET_ACCESS_KEY: 'nh380-fake', POWERTOOLS_DEV: 'false', POWERTOOLS_TRACE_ENABLED: 'false', ...envVars },
  });
  const all = `${r.stdout ?? ''}\n${r.stderr ?? ''}`;
  const line = (r.stdout ?? '').split('\n').find((l) => l.startsWith('@@TEN03@@'));
  if (!line) return { ...none('NoResult', all.slice(-3000)), all };
  const out = JSON.parse(line.slice('@@TEN03@@'.length));
  const response = out.response;
  const raw = typeof response?.body === 'string' ? response.body : JSON.stringify(response?.body ?? null);
  let parsed: unknown = raw;
  try { parsed = JSON.parse(raw); } catch { /* not JSON */ }
  const calls = (out.calls ?? []) as Call[];
  const logs = calls.filter((c) => c.service === 'log').map((c) => String(c.message ?? JSON.stringify(c)));
  const headers = Object.fromEntries(Object.entries((response?.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), String(v)]));
  const dynamo = calls.filter((c) => c.service === 'dynamodb');
  const queries = dynamo.filter((c) => c.op === 'Query');
  return {
    status: Number(response?.statusCode), body: parsed, raw, headers, response, error: out.error, calls, logs, dynamo, queries,
    signin: queries.filter((c) => c.input?.IndexName === 'by_signin'), manager: queries.filter((c) => c.input?.IndexName === 'by_manager'),
    other: dynamo.filter((c) => !(c.op === 'Query' && (c.input?.IndexName === 'by_signin' || c.input?.IndexName === 'by_manager'))),
    writes: dynamo.filter((c) => WRITE.test(c.op ?? '')), kms: calls.filter((c) => c.service === 'kms'),
    events: calls.filter((c) => c.service === 'events' || c.service === 'events-failed'), all: [...logs, all.replace(line, '')].join('\n'),
  };
}
export const logObjects = (r: Run): Record<string, any>[] => r.logs.map((l) => { try { return JSON.parse(l); } catch { return { message: l }; } });
export const logsNamed = (r: Run, name: string) => logObjects(r).filter((l) => JSON.stringify(l).includes(name));
/** An expression with its #names put back. */
export const resolved = (expr: string | undefined, names: Record<string, string> | undefined) => String(expr ?? '').replace(/#\w+/g, (m) => names?.[m] ?? m);
/** The names a Query's projection asks for, #names put back, sorted. */
export const projected = (q: Call): string[] => String(q.input?.ProjectionExpression ?? '').split(',').map((p) => p.trim()).filter(Boolean)
  .map((p) => p.split('.').map((seg) => (seg.startsWith('#') ? q.input?.ExpressionAttributeNames?.[seg] ?? seg : seg)).join('.')).sort();
/** The string values a Query was given. */
export const valuesOf = (q: Call): string[] => Object.values(q.input?.ExpressionAttributeValues ?? {}).map((v: any) => v?.S).filter((s): s is string => typeof s === 'string').sort();
/** Every string any recorded DynamoDB call used that starts TENANT# (keys and key conditions). */
export const keyStrings = (r: Run): string[] => r.dynamo.flatMap((c) => {
  const out: string[] = [];
  const walk = (x: any) => { if (x && typeof x === 'object') for (const v of Object.values(x)) { if (typeof v === 'string' && /^TENANT#/.test(v)) out.push(v); else if (v && typeof v === 'object') walk(v); } };
  walk(c.input);
  return out;
});

// ---------------------------------------------------------------- the dev seed (scripts/ci/seed-dev.py), run against a fake boto3



export type SeedWorld = { tables: Record<string, Row[]>; cognito: any; secrets: Record<string, unknown> };
export type SeedOut = { code: number; stdout: string; stderr: string; tables: Record<string, Row[]>; world: SeedWorld };
/** Runs the seed once against ./seed-run.py (nh-389's fake boto3 plus the core-people table). A second run takes the first run's `world`. */
export function runSeed(w: Partial<SeedWorld> = {}): SeedOut {
  const dir = mkdtempSync(join(tmpdir(), `nh-380-seed-${process.pid}-`));
  const input = { tables: w.tables ?? {}, cognito: w.cognito ?? { users: { naleko: {}, tf: {} }, nosub: [], groups: { naleko: nalekoGroups(), tf: [] } }, secrets: w.secrets ?? {} };
  writeFileSync(join(dir, 'world.json'), JSON.stringify(input));
  const r = spawnSync('python3', ['-I', join(__dirname, 'seed-run.py'), join(REPO, 'scripts', 'ci', 'seed-dev.py'), join(dir, 'world.json'), join(dir, 'after.json')], { cwd: REPO, encoding: 'utf8', timeout: 180_000, maxBuffer: 64 * 1024 * 1024 });
  if (!existsSync(join(dir, 'after.json'))) throw new Error(`the seed-run fake wrote nothing: ${(r.stderr ?? '').slice(-1500)}`);
  const after = JSON.parse(readFileSync(join(dir, 'after.json'), 'utf8'));
  return { code: r.status === 0 ? Number(after.code) : (r.status ?? 1), stdout: r.stdout ?? '', stderr: r.stderr ?? '', tables: after.tables, world: { tables: after.tables, cognito: after.cognito, secrets: after.secrets } };
}
