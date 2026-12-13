import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPO } from '../infra-harness';
import { A, B, SUB, MAIL, STAFF } from '../ten-02/world';
import { httpEvent, jwtAuthorizer } from '../ten-02/lambda-harness';
import { av, pid, profile as profile370, secure, emp, job as job370, hist, show, req, type Row, type Person } from '../nh-370/world';

/**
 * NH-371 (ER-07) step A: HR's edits and Change job, server half. Runs the real handlers (lambda/personUpdate/index.mjs,
 * lambda/personChangeJob/index.mjs and, for the two-figure Show, lambda/revealPersonField/index.mjs) once per call, in a fresh Node process,
 * against ./fake-aws (nh-370's copy plus: KMS Encrypt that records its KeyId and plain text). The people rows are nh-370's, so a record
 * looks as the record page reads it. Nothing reaches AWS or any AI. Spec: onboarding-cards/specs/NH-371.md.
 */
export { REPO, A, B, SUB, MAIL, STAFF, av, pid, secure, emp, hist, show, req };
export type { Row, Person };
export const UPDATE_HANDLER = join(REPO, 'lambda', 'personUpdate', 'index.mjs');
export const JOB_HANDLER = join(REPO, 'lambda', 'personChangeJob', 'index.mjs');
export const REVEAL_HANDLER = join(REPO, 'lambda', 'revealPersonField', 'index.mjs');
export const UPDATE_DIR = join(REPO, 'lambda', 'personUpdate');
export const JOB_DIR = join(REPO, 'lambda', 'personChangeJob');
export const TABLE = 'nh371-core-people-under-test';
export const KEY_ARN = 'arn:aws:kms:af-south-1:111122223333:key/nh371-pii-key-under-test';
export const OTHER_KEY_ARN = 'arn:aws:kms:af-south-1:111122223333:key/nh371-some-other-key';
export const BUS = 'nh371-bus-under-test';
/** Friday 12 Dec 2026, 10:00 in South Africa. */
export const NOW = '2026-12-12T08:00:00.000Z';
export const TODAY = '2026-12-12';
const FAKE_AWS = join(__dirname, 'fake-aws');

export const REFUSED = { error: 'Only HR can change a record' };
export const FAILED = { error: 'Something went wrong' };
export const NOT_FOUND = { error: 'Not found' };
export const ct = (plain: string, key = KEY_ARN) => Buffer.from(`kms:${key}|${plain}`, 'utf8').toString('base64');

export const profile = (p: Person & { first?: string; last?: string; preferred?: string; status?: string; employee_id?: string | null; extra?: Record<string, unknown> }): Row => profile370(p);
export const job = (p: Person, from: string, o: { to?: string; title?: string; seq?: number; reason?: string; dept?: string; manager?: string | null; managerName?: string | null; location?: string | null; workType?: string | null; due?: boolean } = {}): Row => {
  const r = job370(p, from, { to: o.to, title: o.title, seq: o.seq, reason: o.reason, dept: o.dept });
  const t = p.tenant ?? A;
  if (o.manager === null) { delete r['manager_id']; delete r['manager_name']; } else if (o.manager !== undefined) { r['manager_id'] = av(o.manager); r['manager_name'] = av(o.managerName ?? 'Pieter van Wyk'); }
  if (o.location === null) delete r['location']; else if (o.location !== undefined) r['location'] = av(o.location);
  if (o.workType === null) delete r['work_type']; else if (o.workType !== undefined) r['work_type'] = av(o.workType);
  if (o.due) { r['due'] = av('DUE'); r['due_at'] = av(`${from}#TENANT#${t}#PERSON#${p.id}#JOB#${from}#${o.seq ?? 1}`); }
  return r;
};
/** A PAY line. `plain` is whole cents as digits. */
export function pay(p: Person, from: string, o: { plain?: string; alt?: string; currency?: string; period?: string; key?: string } = {}): Row {
  const t = p.tenant ?? A;
  const r: Row = {
    pk: av(`TENANT#${t}#PERSON#${p.id}`), sk: av(`PAY#${from}`), kind: av('PAY'), tenant_id: av(t), person_id: av(p.id), origin: av('app'), changed_by: av('sub-someone'), changed_at: av('2026-12-01T09:00:00.000Z'),
    effective_from: av(from), salary: av({ ct: ct(o.plain ?? '3200000', o.key) }), currency: av(o.currency ?? 'ZAR'), period: av(o.period ?? 'month'), approved_by: av('sub-approver'),
  };
  if (o.alt !== undefined) { r['salary_alt'] = av({ ct: ct(o.alt, o.key) }); r['period_alt'] = av('annum'); }
  return r;
}
/** A whole person of company A (or p.tenant): PROFILE, one employment, one job line, no pay line unless asked. */
export function whole(p: Person & { employee_id?: string | null; status?: string; extra?: Record<string, unknown> } = { id: pid(1) }, o: { pay?: boolean } = {}): Row[] {
  return [
    profile(p), secure(p, { id_number: { plain: '9407145012088' }, bank_account: { plain: '{"bank":"FNB"}', last4: '4417' } }),
    emp(p, '2025-03-01', { source: 'offer:offer-0001' }), job(p, '2025-03-01', { title: 'Consultant', reason: 'Hire' }),
    ...(o.pay ? [pay(p, '2025-03-01')] : []),
  ];
}

// ---------------------------------------------------------------- callers

export type Who = 'hrA' | 'hrB' | 'empA' | 'agentA' | 'noTenant' | 'accessHrA' | 'adminA' | 'managerA' | 'guestA' | 'noGroupsA' | 'ownerA' | 'oldOwnerA' | 'hrANamed' | 'hrANoName' | 'hrMail' | 'hrUnverified';
const base = { sub: 'sub-nh371-a', email: 'someone@company-a.example', email_verified: 'true', tenant_id: A };
export const OWN_EMAIL = 'Hr.Caller@Company-A.example';
export const HR_SUB = 'sub-hr-caller-a';
export function authorizer(who: Who): unknown {
  switch (who) {
    case 'hrA': return jwtAuthorizer({ ...base, sub: HR_SUB, email: 'hr.caller@company-a.example', 'cognito:groups': '[hr_staff]' });
    case 'hrB': return jwtAuthorizer({ ...base, sub: 'sub-hr-caller-b', email: 'hr.caller@company-b.example', tenant_id: B, 'cognito:groups': '[hr_staff]' });
    case 'hrANamed': return jwtAuthorizer({ ...base, sub: HR_SUB, 'cognito:groups': '[hr_staff]', given_name: 'Naledi', family_name: 'Sithole' });
    case 'hrANoName': return jwtAuthorizer({ ...base, sub: HR_SUB, email: 'noname@company-a.example', 'cognito:groups': '[hr_staff]' });
    case 'hrMail': return jwtAuthorizer({ ...base, sub: 'sub-other-sign-in', email: OWN_EMAIL.toUpperCase(), 'cognito:groups': '[hr_staff]' });
    case 'hrUnverified': return jwtAuthorizer({ ...base, sub: 'sub-other-sign-in', email: OWN_EMAIL, email_verified: 'false', 'cognito:groups': '[hr_staff]' });
    case 'empA': return jwtAuthorizer({ ...base, 'cognito:groups': '[employee]' });
    case 'agentA': return { lambda: { actor: 'AGENT', tenant_id: A } };
    case 'noTenant': return jwtAuthorizer({ ...base, tenant_id: undefined, 'cognito:groups': '[hr_staff]' });
    case 'accessHrA': return jwtAuthorizer({ ...base, token_use: 'access', 'cognito:groups': '[hr_staff]' });
    case 'adminA': return jwtAuthorizer({ ...base, 'cognito:groups': '[admin]' });
    case 'ownerA': return jwtAuthorizer({ ...base, sub: HR_SUB, 'cognito:groups': '[hr_staff admin]', given_name: 'Olwethu', family_name: 'Owner' });
    case 'oldOwnerA': return jwtAuthorizer({ ...base, sub: HR_SUB, 'cognito:groups': '[hr_staff TalentFlowAdmin]', 'custom:isAdmin': 'true' });
    case 'managerA': return jwtAuthorizer({ ...base, 'cognito:groups': '[manager perm-recruitment]' });
    case 'guestA': return jwtAuthorizer({ ...base, 'cognito:groups': '[guest]' });
    case 'noGroupsA': return jwtAuthorizer({ ...base, 'cognito:groups': undefined });
    default: throw new Error(String(who));
  }
}
export const NOT_HR: Who[] = ['accessHrA', 'empA', 'managerA', 'adminA', 'guestA', 'noGroupsA', 'agentA'];

// ---------------------------------------------------------------- one call

export type Call = { service: string; op?: string; table?: string; input?: any; level?: string; message?: string; keyId?: string; plain?: string; bus?: string; source?: string; detailType?: string; detail?: any };
export type Run = { status: number; body: any; raw: string; headers: Record<string, string>; response: any; error?: { name?: string; message: string }; calls: Call[]; logs: string[]; dynamo: Call[]; queries: Call[]; kms: Call[]; events: Call[]; tables: Record<string, Row[]>; all: string };
export type WorldOpts = {
  rows?: Row[]; pageRows?: number; fail?: unknown; now?: string; kmsFail?: boolean; kmsEncryptFail?: boolean; kmsKey?: string | null;
  failTransactItem?: { index: number; times?: number }; clashBeforeTransact?: unknown; ignoreProjection?: boolean;
};
export type Ask = { route: 'update' | 'job' | 'reveal'; id?: string; who?: Who; authorizer?: unknown; body?: unknown; query?: Record<string, string>; headers?: Record<string, string> };
const ROUTES = {
  update: { handler: UPDATE_HANDLER, key: 'PATCH /v1/people/{id}', method: 'PATCH', path: (id: string) => `/v1/people/${id}` },
  job: { handler: JOB_HANDLER, key: 'POST /v1/people/{id}/job-changes', method: 'POST', path: (id: string) => `/v1/people/${id}/job-changes` },
  reveal: { handler: REVEAL_HANDLER, key: 'POST /v1/people/{id}/reveal', method: 'POST', path: (id: string) => `/v1/people/${id}/reveal` },
} as const;

export function call(a: Ask, w: WorldOpts = {}, env: Record<string, string | undefined> = {}): Run {
  const r0 = ROUTES[a.route];
  const id = a.id ?? pid(1);
  const event = httpEvent({ authorizer: a.authorizer ?? authorizer(a.who ?? 'hrA'), path: { id }, query: a.query, headers: a.headers, body: 'body' in a ? a.body : undefined });
  event.routeKey = r0.key; event.rawPath = r0.path(id); event.requestContext.routeKey = r0.key;
  event.requestContext.http.path = r0.path(id); event.requestContext.http.method = r0.method;
  const dir = mkdtempSync(join(tmpdir(), 'nh-371-'));
  const worldFile = join(dir, 'world.json');
  const eventFile = join(dir, 'event.json');
  const world = {
    tables: { [TABLE]: w.rows ?? [] }, indexes: {}, secrets: {}, cognito: { users: [] }, tablesOut: true,
    ...(w.pageRows ? { queryPageSize: w.pageRows } : {}), ...(w.ignoreProjection ? { ignoreProjection: true } : {}), ...(w.fail ? { fail: w.fail } : {}),
    ...(w.failTransactItem ? { failTransactItem: w.failTransactItem } : {}), ...(w.clashBeforeTransact ? { clashBeforeTransact: w.clashBeforeTransact } : {}),
    kmsKey: w.kmsKey === null ? undefined : (w.kmsKey ?? KEY_ARN), ...(w.kmsFail ? { kmsFail: true } : {}), ...(w.kmsEncryptFail ? { kmsEncryptFail: true } : {}), now: w.now ?? NOW,
  };
  writeFileSync(worldFile, JSON.stringify(world));
  writeFileSync(eventFile, JSON.stringify(event));
  const none = (name: string, message: string): Run => ({ status: NaN, body: null, raw: '', headers: {}, response: undefined, error: { name, message }, calls: [], logs: [], dynamo: [], queries: [], kms: [], events: [], tables: {}, all: '' });
  if (!existsSync(r0.handler)) return none('NotBuilt', `${r0.handler} does not exist yet (NH-371 builds it)`);
  const envVars: Record<string, string> = { CORE_PEOPLE_TABLE: TABLE, KMS_KEY_ARN: KEY_ARN, EVENT_BUS_NAME: BUS };
  for (const [k, v] of Object.entries(env)) { if (v === undefined) delete envVars[k]; else envVars[k] = v; }
  const r = spawnSync(process.execPath, ['--no-warnings', '--require', join(FAKE_AWS, 'cjs-hook.cjs'), '--import', join(FAKE_AWS, 'register.mjs'), join(FAKE_AWS, 'run.mjs'), r0.handler, eventFile], {
    cwd: dir, encoding: 'utf8', timeout: 120_000, maxBuffer: 256 * 1024 * 1024,
    env: { PATH: process.env['PATH'] ?? '', TEN03_WORLD: worldFile, AWS_REGION: 'af-south-1', AWS_ACCESS_KEY_ID: 'nh371-fake', AWS_SECRET_ACCESS_KEY: 'nh371-fake', POWERTOOLS_DEV: 'false', POWERTOOLS_TRACE_ENABLED: 'false', ...envVars },
  });
  const all = `${r.stdout ?? ''}\n${r.stderr ?? ''}`;
  const line = (r.stdout ?? '').split('\n').find((l) => l.startsWith('@@TEN03@@'));
  if (!line) return { ...none('NoResult', all.slice(-3000)), all };
  const out = JSON.parse(line.slice('@@TEN03@@'.length));
  const response = out.response;
  const raw = typeof response?.body === 'string' ? response.body : JSON.stringify(response?.body ?? null);
  let body: unknown = raw;
  try { body = JSON.parse(raw); } catch { /* not JSON */ }
  const calls = (out.calls ?? []) as Call[];
  const logs = calls.filter((c) => c.service === 'log').map((c) => String(c.message ?? JSON.stringify(c)));
  const headers = Object.fromEntries(Object.entries((response?.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), String(v)]));
  const dynamo = calls.filter((c) => c.service === 'dynamodb');
  return {
    status: Number(response?.statusCode), body, raw, headers, response, error: out.error, calls, logs, dynamo, queries: dynamo.filter((c) => c.op === 'Query'),
    kms: calls.filter((c) => c.service === 'kms'), events: calls.filter((c) => c.service === 'events'), tables: out.tables ?? {}, all: [...logs, all.replace(line, '')].join('\n'),
  };
}
export const logObjects = (r: Run): Record<string, any>[] => r.logs.map((l) => { try { return JSON.parse(l); } catch { return { message: l }; } });
export const logsNamed = (r: Run, name: string) => logObjects(r).filter((l) => JSON.stringify(l).includes(name));
/** The stored items of a kind after a run. */
export const itemsOf = (r: Run, kind: string): Row[] => (r.tables[TABLE] ?? []).filter((i) => i['kind']?.S === kind);
export const rowsOf = (r: Run): Row[] => r.tables[TABLE] ?? [];
export const un = (x: any): any => {
  if (x === undefined || x === null) return x;
  if ('S' in x) return x.S; if ('N' in x) return Number(x.N); if ('BOOL' in x) return x.BOOL; if ('NULL' in x) return null;
  if ('L' in x) return x.L.map(un); if ('M' in x) return Object.fromEntries(Object.entries(x.M).map(([k, v]) => [k, un(v)]));
  return x;
};
export const item = (r: Run, sk: string, pk?: string): any => { const f = rowsOf(r).find((i) => i['sk']?.S === sk && (!pk || i['pk']?.S === pk)); return f ? Object.fromEntries(Object.entries(f).map(([k, v]) => [k, un(v)])) : undefined; };
export const itemsAs = (r: Run, kind: string): any[] => itemsOf(r, kind).map((f) => Object.fromEntries(Object.entries(f).map(([k, v]) => [k, un(v)])));
export const key = (id: string, t = A) => `TENANT#${t}#PERSON#${id}`;
/** What the transaction(s) the handler sent contained, as plain item lists. */
export const transactions = (r: Run): any[][] => r.dynamo.filter((c) => c.op === 'TransactWriteItems').map((c) => c.input.TransactItems);
export const writes = (r: Run) => r.dynamo.filter((c) => /^(PutItem|UpdateItem|DeleteItem|BatchWriteItem|TransactWriteItems)$/.test(String(c.op)));
/** Every stored row of a run as the rows the next call starts from. */
export const next = (r: Run): Row[] => rowsOf(r);
