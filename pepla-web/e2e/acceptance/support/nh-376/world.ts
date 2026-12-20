import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPO } from '../infra-harness';

/**
 * NH-376 (ER-12) step A, lock nh-376: leaving and rehire, server half. Spec: onboarding-cards/specs/NH-376.md (checks passed round 2).
 * Card notes (the contract the tests pin beyond the spec's words): ../../cards/nh-376.md (T-376A.x).
 *
 * Each call runs the real code once, in a fresh Node process (a cold Lambda), against ./fake-aws: nh-395's fake (company list, Cognito,
 * the core-people table and its indexes, KMS, EventBridge) plus, marked "NH-376", this card's table name, the due_dates index the daily
 * job reads, a Cognito pool where the email works as a name (the Naleko pool's alias) and one Cognito call that fails with a named error.
 * The people stream is stood in for by lambda/shared/people-events.mjs (the stream's own rule), run on the PROFILE before and after a call.
 * Nothing reaches AWS or any AI. All people, companies, emails and ids are invented test data.
 */
export { REPO };
export const FAKE_AWS = join(__dirname, 'fake-aws');
export const LAMBDA = join(REPO, 'lambda');
export const LEAVING = join(LAMBDA, 'personLeaving', 'index.mjs');
export const LEFT_SIGNIN = join(LAMBDA, 'personLeftSignIn', 'index.mjs');
export const DAILY = join(LAMBDA, 'peopleDaily', 'index.mjs');
export const GET = join(LAMBDA, 'personGet', 'index.mjs');
export const REVEAL = join(LAMBDA, 'revealPersonField', 'index.mjs');
export const CHANGE_JOB = join(LAMBDA, 'personChangeJob', 'index.mjs');
export const ITEMS = join(LAMBDA, 'shared', 'people-items.mjs');
export const EVENTS = join(LAMBDA, 'shared', 'people-events.mjs');
export const CORE = 'nh376-core-people-under-test';
export const TENANTS = 'naleko-people-dev-tenants';
export const EMPLOYEES = 'employees';
export const POOL = 'af-south-1_Nh376Pool';
export const KEY_ARN = 'arn:aws:kms:af-south-1:424556617428:key/nh376-fake';
export const BUS = 'nh376-bus';

/** Companies (invented ids). A: the company under test. B: the second company. F: the sign-in fallback company (a third one). */
export const A = 'ten_aaaa0376aaaaaaaaaaaaaaaaaa';
export const B = 'ten_bbbb0376bbbbbbbbbbbbbbbbbb';
export const F = 'ten_ffff0376ffffffffffffffffff';

/** Monday 21 Dec 2026, 10:00 in South Africa (UTC+2), the same date in UTC. */
export const NOW = '2026-12-21T08:00:00.000Z';
export const TODAY = '2026-12-21';
export const NOTICE = 'POST /v1/people/{id}/notice';
export const WITHDRAW = 'POST /v1/people/{id}/notice/withdraw';
export const REHIRE = 'POST /v1/people/{id}/rehire';
export const ROUTES = [NOTICE, WITHDRAW, REHIRE];
export const REFUSED = { error: 'Only HR can change a record' };
export const NOT_FOUND = { error: 'Not found' };
export const PAUSED = { error: 'Company paused' };
export const FAILED = { error: 'Something went wrong' };
export const REASONS = ['RESIGNATION', 'DISMISSAL', 'CONTRACT_END', 'RETIREMENT', 'DEATH'];

/** One set of settings for every handler of this card (each reads the ones it needs). */
export const ENV: Record<string, string> = {
  CORE_PEOPLE_TABLE: CORE, TENANTS_TABLE: TENANTS, EMPLOYEES_TABLE: EMPLOYEES, COGNITO_POOL_ID: POOL, SIGN_IN_FALLBACK_TENANT_ID: F,
  KMS_KEY_ARN: KEY_ARN, EVENT_BUS_NAME: BUS, ENVIRONMENT: 'dev', AI_CALLS_ENABLED: 'false',
};

// ---------------------------------------------------------------------------------------------------------------- rows

type AV = Record<string, any>;
export type Row = Record<string, AV>;
export type Tables = Record<string, Row[]>;
export const av = (v: unknown): AV => (v === null ? { NULL: true } : typeof v === 'number' ? { N: String(v) } : typeof v === 'boolean' ? { BOOL: v }
  : Array.isArray(v) ? { L: v.map(av) } : typeof v === 'object' ? { M: Object.fromEntries(Object.entries(v as Record<string, unknown>).filter(([, x]) => x !== undefined).map(([k, x]) => [k, av(x)])) } : { S: String(v) });
export const row = (o: Record<string, unknown>): Row => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined).map(([k, v]) => [k, av(v)]));
export const un = (x: any): any => {
  if (x === undefined || x === null) return x;
  if ('S' in x) return x.S; if ('N' in x) return Number(x.N); if ('BOOL' in x) return x.BOOL; if ('NULL' in x) return null;
  if ('L' in x) return x.L.map(un); if ('M' in x) return Object.fromEntries(Object.entries(x.M).map(([k, v]) => [k, un(v)]));
  if ('SS' in x) return x.SS;
  return x;
};
export const plain = (r: Row | undefined): Record<string, any> | undefined => (r ? Object.fromEntries(Object.entries(r).map(([k, v]) => [k, un(v)])) : undefined);
/** A person id in the UUID v7 shape. */
export const pid = (n: number) => `0194a376-0000-7000-8000-${String(n).padStart(12, '0')}`;
export const pk = (id: string, t = A) => `TENANT#${t}#PERSON#${id}`;
const stamp = (t: string, id: string) => ({ tenant_id: t, person_id: id, origin: 'app', changed_by: 'sub-someone', changed_at: '2026-12-01T09:00:00.000Z' });
export const ct = (digits: string) => Buffer.from(`kms:${digits}`, 'utf8').toString('base64');

export type P = {
  id: string; tenant?: string; status?: string; first?: string; last?: string; start?: string; version?: number; sub?: string | null; email?: string | null;
  employee_id?: string | null; open?: string | null; job?: Record<string, unknown>; extra?: Record<string, unknown>;
};
export const DEFAULT_JOB = { job_title: 'Baker', department: 'Kitchen', location: 'Rosebank', work_type: 'Permanent' };
/** A PROFILE as the store holds it. `open`: the open employment's start date (null: none). */
export function profile(p: P): Row {
  const t = p.tenant ?? A;
  const first = p.first ?? 'Ayanda';
  const last = p.last ?? `Dube${p.id.slice(-3)}`;
  const status = p.status ?? 'ACTIVE';
  const start = p.start ?? '2025-03-01';
  const job = p.job ?? DEFAULT_JOB;
  return row({
    pk: pk(p.id, t), sk: 'PROFILE', kind: 'PROFILE', ...stamp(t, p.id), first_name: first, last_name: last, status, start_date: start,
    ...job, ...(job['manager_id'] ? { mgr_key: `TENANT#${t}#MGR#${job['manager_id']}` } : {}),
    ...(p.email === null ? {} : { work_email: p.email ?? `${first.toLowerCase()}.${p.id.slice(-3)}@sunbird-test.example` }),
    ...(p.sub === null ? {} : { user_sub: p.sub ?? `sub-n376-${p.id.slice(-3)}` }),
    phone: '082 555 0147', date_of_birth: '1994-07-14', staff_number: 'SB-0042',
    ...(p.employee_id ? { employee_id: p.employee_id } : {}),
    list_key: `${status}#${last.toLowerCase()}#${first.toLowerCase()}`, version: p.version ?? 7,
    ...(p.open === null ? {} : { open_employment: `EMP#${p.open ?? start}` }),
    ...(p.extra ?? {}),
  });
}
/** An EMP item. `end` and `reason` for one that ended (or is on notice); `due` its due date (none unless given). */
export function emp(p: P, start: string, o: { end?: string; reason?: string; due?: string; source?: string } = {}): Row {
  const t = p.tenant ?? A;
  return row({
    pk: pk(p.id, t), sk: `EMP#${start}`, kind: 'EMP', ...stamp(t, p.id), start_date: start, source: o.source ?? 'hr',
    ...(o.end ? { end_date: o.end } : {}), ...(o.reason ? { leave_reason: o.reason } : {}),
    ...(o.due ? { due: 'DUE', due_at: `${o.due}#${pk(p.id, t)}#EMP#${start}` } : {}),
  });
}
/** A JOB line. */
export function job(p: P, from: string, o: { to?: string; seq?: number; title?: string; reason?: string; manager?: string; managerName?: string; due?: boolean } = {}): Row {
  const t = p.tenant ?? A;
  const seq = o.seq ?? 1;
  return row({
    pk: pk(p.id, t), sk: `JOB#${from}#${seq}`, kind: 'JOB', ...stamp(t, p.id), effective_from: from, ...(o.to ? { effective_to: o.to } : {}),
    job_title: o.title ?? 'Baker', department: 'Kitchen', location: 'Rosebank', work_type: 'Permanent', reason: o.reason ?? 'Hire',
    ...(o.manager ? { manager_id: o.manager, manager_name: o.managerName ?? 'Pieter Manager' } : {}),
    ...(o.due ? { due: 'DUE', due_at: `${from}#${pk(p.id, t)}#JOB#${from}#${seq}` } : {}),
  });
}
/** A PAY line; `digits` is whole cents. */
export function pay(p: P, from: string, digits = '3200000'): Row {
  const t = p.tenant ?? A;
  return row({ pk: pk(p.id, t), sk: `PAY#${from}`, kind: 'PAY', ...stamp(t, p.id), effective_from: from, salary: { ct: ct(digits) }, currency: 'ZAR', period: 'month' });
}
/** A whole Active person: PROFILE, one open employment from 2025-03-01, one job line. */
export const active = (p: P): Row[] => [profile({ ...p, status: p.status ?? 'ACTIVE' }), emp(p, p.start ?? '2025-03-01'), job(p, p.start ?? '2025-03-01')];
/** A Left person: the employment 2025-03-01 to `end` (Resignation), the job line, a salary line. As peopleDaily leaves it: open_employment kept. */
export const left = (p: P, end = '2026-11-30'): Row[] => [
  profile({ ...p, status: 'LEFT', open: '2025-03-01' }), emp(p, '2025-03-01', { end, reason: 'RESIGNATION' }), job(p, '2025-03-01'), pay(p, '2025-03-01'),
];
export const member = (sub: string, tenant: string): Row => row({ pk: `USER#${sub}`, sk: `TENANT#${tenant}`, tenant_id: tenant, created_at: '2026-11-16T08:00:00.000Z' });
export const card = (id: string, status = 'ACTIVE'): Row => row({ pk: `TENANT#${id}`, sk: 'PROFILE', tenant_id: id, name: `Company ${id.slice(4, 8)}`, status, country: 'ZA', created_at: '2026-11-16T08:00:00.000Z', modules: ['onboarding'] });
export const caseRow = (employeeId: string, stage: string, tenant = A): Row => row({ employee_id: employeeId, stage, tenant_id: tenant, first_name: 'Old', last_name: 'Case' });

// ---------------------------------------------------------------------------------------------------------------- the pool

export type User = { username: string; sub: string; enabled?: boolean; status?: string; groups: string[]; attributes: Record<string, string> };
export const user = (sub: string, email: string, groups: string[] = ['employee'], enabled = true): User => ({ username: sub, sub, enabled, status: 'CONFIRMED', groups, attributes: { sub, email, email_verified: 'true' } });

export type World = { tables: Tables; users: User[]; extra?: Record<string, unknown> };
export const tableNames = [CORE, TENANTS, EMPLOYEES, 'talent-flow-users'];
/** A world: the core-people rows, Member rows and pool users given; the company cards of A, B and F always there. */
export function world(people: Row[] = [], o: { members?: Row[]; users?: User[]; cases?: Row[]; extra?: Record<string, unknown> } = {}): World {
  return {
    tables: { [CORE]: [...people], [TENANTS]: [card(A), card(B), card(F), ...(o.members ?? [])], [EMPLOYEES]: [...(o.cases ?? [])], 'talent-flow-users': [] },
    users: [...(o.users ?? [])], extra: o.extra,
  };
}

// ---------------------------------------------------------------------------------------------------------------- one run

export type Call = { service: string; op?: string; table?: string; input?: any; level?: string; message?: any; [k: string]: any };
export type Run = { response: any; error?: { name: string; message: string; stack: string }; calls: Call[]; tables: Tables; cognito?: any; status: number | undefined; body: any; headers: Record<string, string>; before: World };

/** Runs `handler` once with `event` in a fresh process. `env` replaces settings (undefined removes one). */
export function run(handler: string, event: unknown, w: World, env: Record<string, string | undefined> = {}): Run {
  const dir = mkdtempSync(join(tmpdir(), 'nh-376-'));
  const worldFile = join(dir, 'world.json');
  const eventFile = join(dir, 'event.json');
  writeFileSync(eventFile, JSON.stringify(event));
  writeFileSync(worldFile, JSON.stringify({ tables: structuredClone(w.tables), secrets: {}, cognito: { users: structuredClone(w.users) }, pageSize: 25, now: NOW, ...(w.extra ?? {}) }));
  const settings: Record<string, string> = { ...ENV };
  for (const [k, v] of Object.entries(env)) { if (v === undefined) delete settings[k]; else settings[k] = v; }
  const r = spawnSync(process.execPath, ['--no-warnings', '--require', join(FAKE_AWS, 'cjs-hook.cjs'), '--import', join(FAKE_AWS, 'register.mjs'), join(FAKE_AWS, 'run.mjs'), handler, eventFile], {
    cwd: dir, encoding: 'utf8', timeout: 90_000, maxBuffer: 64 * 1024 * 1024,
    env: { PATH: `${join(FAKE_AWS, 'bin')}:${process.env['PATH'] ?? ''}`, TEN03_WORLD: worldFile, AWS_REGION: 'af-south-1', AWS_ACCESS_KEY_ID: 'nh376-fake', AWS_SECRET_ACCESS_KEY: 'nh376-fake', POWERTOOLS_DEV: 'false', POWERTOOLS_TRACE_ENABLED: 'false', ...settings },
  });
  const line = (r.stdout ?? '').split('\n').find((l) => l.startsWith('@@TEN03@@'));
  if (!line) {
    const tail = `${r.stdout ?? ''}${r.stderr ?? ''}`.slice(-2000);
    return { response: undefined, error: { name: 'NoResult', message: tail, stack: '' }, calls: [], tables: w.tables, cognito: { users: w.users }, status: undefined, body: undefined, headers: {}, before: w };
  }
  const out = JSON.parse(line.slice('@@TEN03@@'.length));
  let body: any = out.response?.body;
  try { body = typeof body === 'string' ? JSON.parse(body) : body; } catch { /* not JSON */ }
  const headers = Object.fromEntries(Object.entries((out.response?.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), String(v)]));
  return { response: out.response, error: out.error, calls: out.calls ?? [], tables: out.tables ?? {}, cognito: out.cognito, status: out.response?.statusCode, body, headers, before: w };
}
/** The world a run left behind (its tables and pool). */
export const after = (r: Run): World => ({ tables: r.tables, users: r.cognito?.users ?? r.before.users, extra: r.before.extra });

// ---------------------------------------------------------------------------------------------------------------- callers and events

export type Caller = { sub: string; email: string; groups: string[]; tenant?: string | null; paused?: boolean; token?: 'id' | 'access'; verified?: boolean; given?: string; family?: string };
export const HR_A: Caller = { sub: 'sub-n376-hr-a', email: 'naledi.hr@sunbird-test.example', groups: ['hr_staff'], given: 'Naledi', family: 'Hrperson' };
export const OWNER_A: Caller = { sub: 'sub-n376-owner-a', email: 'thandi.owner@sunbird-test.example', groups: ['hr_staff', 'admin'], given: 'Thandi', family: 'Owner' };
export const HR_B: Caller = { sub: 'sub-n376-hr-b', email: 'zanele.hr@mokoena-test.example', groups: ['hr_staff'], tenant: B, given: 'Zanele', family: 'Companyb' };
/** The JWT authorizer's claims as API Gateway passes an ID token's (groups as "[a b]"). */
export function claimsOf(c: Caller): Record<string, unknown> {
  return {
    sub: c.sub, email: c.email, email_verified: c.verified === false ? 'false' : 'true', token_use: c.token ?? 'id', 'cognito:username': c.sub, 'cognito:groups': `[${c.groups.join(' ')}]`,
    ...(c.given ? { given_name: c.given } : {}), ...(c.family ? { family_name: c.family } : {}),
    ...(c.tenant === null ? {} : { tenant_id: c.tenant ?? A }), ...(c.paused ? { company_paused: 'true' } : {}),
  };
}
/** An HTTP API (payload 2.0) event for one of the three routes. `authorizer` replaces the JWT block (the Agent API's Lambda authoriser). */
export function httpEvent(route: string, id: string, body: unknown, caller: Caller | null, authorizer?: unknown): any {
  const [method, template] = route.split(' ') as [string, string];
  const rawPath = template.replace('{id}', encodeURIComponent(id));
  return {
    version: '2.0', routeKey: route, rawPath, rawQueryString: '', headers: { 'content-type': 'application/json' }, pathParameters: { id },
    requestContext: {
      http: { method, path: rawPath, protocol: 'HTTP/1.1', sourceIp: '198.51.100.76', userAgent: 'nh-376-acceptance' }, routeKey: route, stage: '$default', requestId: 'nh376-req',
      ...(authorizer ? { authorizer } : caller ? { authorizer: { jwt: { claims: claimsOf(caller), scopes: null } } } : {}),
    },
    ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }), isBase64Encoded: false,
  };
}
/** One call of personLeaving. */
export const leaving = (route: string, id: string, body: unknown, w: World, caller: Caller | null = HR_A, o: { authorizer?: unknown; env?: Record<string, string | undefined> } = {}): Run =>
  run(LEAVING, httpEvent(route, id, body, caller, o.authorizer), w, o.env);
/** A person.left event as EventBridge hands it to the consumer. */
export const leftEvent = (tenant: string, person: string, o: Record<string, unknown> = {}) => ({
  version: '0', id: 'nh376-event', 'detail-type': 'person.left', source: 'naleko.people', account: '424556617428', time: NOW, region: 'af-south-1', resources: [],
  detail: { tenant_id: tenant, person_id: person, change_id: 'nh376-change', origin: 'daily', actor: 'peopleDaily', at: NOW, status_from: 'ON_NOTICE', ...o },
});
export const signIn = (event: unknown, w: World, env: Record<string, string | undefined> = {}): Run => run(LEFT_SIGNIN, event, w, env);
/** The daily job once, on `today` (10 past midnight in South Africa that day). */
export const daily = (w: World, today: string): Run => run(DAILY, { source: 'aws.events', 'detail-type': 'Scheduled Event' }, { ...w, extra: { ...(w.extra ?? {}), now: `${prevDay(today)}T22:10:00.000Z` } });
export function prevDay(day: string): string { const d = new Date(`${day}T00:00:00Z`); d.setUTCDate(d.getUTCDate() - 1); return d.toISOString().slice(0, 10); }
export function nextDay(day: string): string { const d = new Date(`${day}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); }
/** HR's read of the record (personGet), as HR A. */
export const read = (id: string, w: World, caller: Caller = HR_A): Run => run(GET, httpEvent('GET /v1/people/{id}', id, undefined, caller), w);
/** Show the salary (revealPersonField), as HR A. */
export const reveal = (id: string, w: World, caller: Caller = HR_A): Run => run(REVEAL, httpEvent('POST /v1/people/{id}/reveal', id, { field: 'salary' }, caller), w);
/** Change job (personChangeJob), as HR A. */
export const changeJob = (id: string, body: unknown, w: World, caller: Caller = HR_A): Run => run(CHANGE_JOB, httpEvent('POST /v1/people/{id}/job-changes', id, body, caller), w);

// ---------------------------------------------------------------------------------------------------------------- reading a run

export const rowsOf = (w: World | Run, t = CORE): Row[] => (w as any).tables?.[t] ?? [];
export const itemOf = (w: World | Run, id: string, sk: string, t = A): Record<string, any> | undefined => plain(rowsOf(w).find((r) => r['pk']?.S === pk(id, t) && r['sk']?.S === sk));
export const itemsOf = (w: World | Run, id: string, kind: string, t = A): Record<string, any>[] => rowsOf(w).filter((r) => r['pk']?.S === pk(id, t) && r['kind']?.S === kind).map((r) => plain(r)!);
export const awsCalls = (r: Run): Call[] => r.calls.filter((c) => c.service !== 'log');
export const dynamo = (r: Run): Call[] => r.calls.filter((c) => c.service === 'dynamodb');
export const cognitoCalls = (r: Run): Call[] => r.calls.filter((c) => c.service === 'cognito');
export const cognitoWrites = (r: Run): Call[] => cognitoCalls(r).filter((c) => !/^(AdminGetUser|AdminListGroupsForUser|ListUsersInGroup|ListUsers)$/.test(String(c.op)));
export const tableWrites = (r: Run): Call[] => dynamo(r).filter((c) => /^(PutItem|UpdateItem|DeleteItem|BatchWriteItem|TransactWriteItems)$/.test(String(c.op)));
export const tableReads = (r: Run): Call[] => dynamo(r).filter((c) => /^(GetItem|Query|Scan|BatchGetItem|TransactGetItems)$/.test(String(c.op)));
export const transactions = (r: Run): any[][] => dynamo(r).filter((c) => c.op === 'TransactWriteItems').map((c) => c.input.TransactItems);
export const logLines = (r: Run): string[] => r.calls.filter((c) => c.service === 'log').map((c) => (typeof c.message === 'string' ? c.message : JSON.stringify(c.message)));
export const logObjects = (r: Run): Record<string, any>[] => logLines(r).map((l) => { try { return JSON.parse(l); } catch { return { message: l }; } });
/** The log words (the `message` field of each JSON line). */
export const words = (r: Run): string[] => logObjects(r).map((l) => String(l['message'] ?? ''));
export const userAfter = (r: Run, sub: string): User | undefined => (r.cognito?.users ?? []).find((u: User) => u.sub === sub);

/** The people stream's events (lambda/shared/people-events.mjs eventFor) for every item the run changed or added. */
export function streamEvents(r: Run): { detailType: string; detail: any }[] {
  const before = new Map(rowsOf(r.before).map((x) => [`${x['pk']?.S}|${x['sk']?.S}`, x]));
  const records = rowsOf(r).filter((x) => JSON.stringify(before.get(`${x['pk']?.S}|${x['sk']?.S}`) ?? null) !== JSON.stringify(x))
    .map((x, i) => { const old = before.get(`${x['pk']?.S}|${x['sk']?.S}`); return { eventID: `nh376-${i}`, eventName: old ? 'MODIFY' : 'INSERT', dynamodb: { ...(old ? { OldImage: old } : {}), NewImage: x } }; });
  const dir = mkdtempSync(join(tmpdir(), 'nh-376-st-'));
  const file = join(dir, 'records.json');
  writeFileSync(file, JSON.stringify(records));
  const code = `import(${JSON.stringify(EVENTS)}).then((m) => { const rs = JSON.parse(require('node:fs').readFileSync(${JSON.stringify(file)}, 'utf8')); process.stdout.write(JSON.stringify(rs.map((x) => m.eventFor(x)).filter(Boolean))); })`;
  const out = spawnSync(process.execPath, ['-e', code], { encoding: 'utf8' });
  if (out.status !== 0) throw new Error(`the stream rule did not run: ${out.stderr}`);
  return JSON.parse(out.stdout);
}
