import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPO } from '../infra-harness';
import { A, B } from '../ten-02/world';
import { httpEvent, jwtAuthorizer } from '../ten-02/lambda-harness';
import { BANK, KEY_ARN, OTHER_KEY_ARN, av, ct, emp, hist, job, pay, pid, req, secure, show, type Person, type Row } from '../nh-370/world';

/**
 * NH-372 (ER-08) step A: an employee's own record, server half. Runs the real handlers (lambda/getMyDetails, lambda/updateMyDetails and
 * lambda/revealMyField, index.mjs each) once per call, in a fresh Node process, against ./fake-aws (nh-370's copy plus: this card's table
 * name and the by_signin index, which answers its keys only as the real KEYS_ONLY index does). The item builders and the planted
 * ciphertexts are nh-370's (support/nh-370/world.ts), so the same stand-in KMS key opens them. Nothing reaches AWS or any AI.
 * Spec: onboarding-cards/specs/NH-372.md.
 */
export { REPO, A, B, BANK, KEY_ARN, OTHER_KEY_ARN, av, ct, emp, hist, job, pay, pid, req, secure, show };
export type { Person, Row };
export const GET_HANDLER = join(REPO, 'lambda', 'getMyDetails', 'index.mjs');
export const PATCH_HANDLER = join(REPO, 'lambda', 'updateMyDetails', 'index.mjs');
export const REVEAL_HANDLER = join(REPO, 'lambda', 'revealMyField', 'index.mjs');
export const DIRS = { get: join(REPO, 'lambda', 'getMyDetails'), patch: join(REPO, 'lambda', 'updateMyDetails'), reveal: join(REPO, 'lambda', 'revealMyField') };
export const TABLE = 'nh372-core-people-under-test';
export const BUS = 'nh372-bus-under-test';
export const NOW = '2026-12-12T08:00:00.000Z';
const FAKE_AWS = join(__dirname, 'fake-aws');

export const FORBIDDEN = { error: 'Forbidden' };
export const NOT_FOUND = { error: "We can't find your record. Ask your HR team." };
export const FAILED = { error: 'Something went wrong' };
export const NOT_HELD = { error: 'Not on the record' };
export const UNKNOWN = { error: 'Unknown field' };
export const TOP_KEYS = ['me', 'emergency_contacts', 'job', 'hidden', 'capped'].sort();
export const ME_KEYS = ['first_name', 'last_name', 'preferred_name', 'status', 'start_date', 'job_title', 'department', 'manager_name', 'signin_email', 'phone', 'personal_email', 'address', 'date_of_birth', 'version'].sort();
export const HIDDEN_KEYS = ['id_number', 'tax_number', 'bank_account', 'salary'].sort();
export const FIELDS = ['id_number', 'tax_number', 'bank_account', 'salary'] as const;
export type Field = (typeof FIELDS)[number];

/** The signed-in employee (sub S) and the other people of the stand-in. */
export const SUB = { me: 'sub-nh372-me-0001', other: 'sub-nh372-other-0002', hr: 'sub-nh372-hr-0003' };
export const MAIL = { me: 'thandi.mokoena@sunbirdbakery.example', hr: 'naledi.sithole@sunbirdbakery.example' };
export const ME: Person = { id: pid(1, 'me') };
export const SAVED_BY = 'Thandiwe Mokoena';

// ---------------------------------------------------------------- the person as the store holds them

export type Contact = { name: string; relationship?: string; phone: string };
export const CONTACT_1: Contact = { name: 'Sizwe Mokoena', relationship: 'Brother', phone: '083 555 0192' };
export const CONTACT_2: Contact = { name: 'Ayanda Khumalo', relationship: 'Friend', phone: '084 555 0177' };
export const ADDRESS = '14 Bree Street, Cape Town, 8001';
/** The PROFILE of a person. `sub` is the linked sign-in (user_sub); the fields an employee may change are on it. */
export function profile(p: Person & { sub?: string | null; first?: string; last?: string; preferred?: string | null; status?: string; version?: number; extra?: Record<string, unknown> }): Row {
  const t = p.tenant ?? A;
  const o: Record<string, unknown> = {
    pk: `TENANT#${t}#PERSON#${p.id}`, sk: 'PROFILE', kind: 'PROFILE', tenant_id: t, person_id: p.id, origin: 'migration', changed_by: 'sub-someone', changed_at: '2026-12-01T09:00:00.000Z',
    first_name: p.first ?? 'Thandiwe', last_name: p.last ?? 'Mokoena', ...(p.preferred === null ? {} : { preferred_name: p.preferred ?? 'Thandi' }),
    status: p.status ?? 'ACTIVE', start_date: '2025-03-01', job_title: 'Senior Sales Consultant', department: 'Sales', manager_name: 'Pieter van Wyk',
    manager_id: '0193b3c0-mgr0-7000-8000-000000000001', location: 'Cape Town', work_type: 'Full time', staff_number: 'SB-0042',
    work_email: MAIL.me, phone: '082 555 0147', personal_email: 'thandi.private@mail.example', date_of_birth: '1994-07-14',
    address: ADDRESS, emergency_contact: [CONTACT_1],
    employee_id: p.id, list_key: 'ACTIVE#mokoena#thandiwe', version: p.version ?? 4, open_employment: 'EMP#2025-03-01',
    ...(p.sub === null ? {} : { user_sub: p.sub ?? SUB.me }),
    ...(p.extra ?? {}),
  };
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined).map(([k, v]) => [k, av(v)]));
}
/** A whole person: PROFILE (linked to S), SECURE (ID, tax, bank), one employment, one job line, one pay line. */
export function whole(p: Person & { sub?: string | null; status?: string } = ME): Row[] {
  return [
    profile(p), secure(p, { id_number: { plain: '9407145012088' }, tax_number: { plain: '1234567890', last4: '7890' }, bank_account: { plain: BANK, last4: '4417' } }),
    emp(p, '2025-03-01', { source: 'offer:offer-0001' }), job(p, '2025-03-01', { title: 'Senior Sales Consultant', reason: 'Hire' }), pay(p, '2025-03-01'),
  ];
}

// ---------------------------------------------------------------- callers

export type Who = 'me' | 'meNoName' | 'meB' | 'meAndHr' | 'meAndAdmin' | 'other' | 'accessMe' | 'hrA' | 'managerA' | 'adminA' | 'guestA' | 'noGroupsA' | 'agentA' | 'noTenant';
const claims = (o: Record<string, unknown>) => jwtAuthorizer({ sub: SUB.me, email: MAIL.me, email_verified: 'true', tenant_id: A, 'cognito:groups': '[employee]', given_name: 'Thandiwe', family_name: 'Mokoena', ...o });
export function authorizer(who: Who): unknown {
  switch (who) {
    case 'me': return claims({});
    case 'meNoName': return claims({ given_name: undefined, family_name: undefined });
    case 'meB': return claims({ tenant_id: B });
    case 'meAndHr': return claims({ 'cognito:groups': '[employee hr_staff]' });
    case 'meAndAdmin': return claims({ 'cognito:groups': '[admin employee]' });
    case 'other': return claims({ sub: SUB.other, email: 'sipho.dube@sunbirdbakery.example', given_name: 'Sipho', family_name: 'Dube' });
    case 'accessMe': return claims({ token_use: 'access' });
    case 'hrA': return claims({ sub: SUB.hr, email: MAIL.hr, 'cognito:groups': '[hr_staff]', given_name: 'Naledi', family_name: 'Sithole' });
    case 'managerA': return claims({ 'cognito:groups': '[manager perm-recruitment]' });
    case 'adminA': return claims({ 'cognito:groups': '[admin]' });
    case 'guestA': return claims({ 'cognito:groups': '[guest]' });
    case 'noGroupsA': return claims({ 'cognito:groups': undefined });
    case 'agentA': return { lambda: { actor: 'AGENT', tenant_id: A } };
    case 'noTenant': return claims({ tenant_id: undefined });
    default: throw new Error(who);
  }
}
/** Callers that are not an employee's ID token: each gets 403 Forbidden and no read. */
export const NOT_EMPLOYEE: Who[] = ['accessMe', 'hrA', 'managerA', 'adminA', 'guestA', 'noGroupsA', 'agentA'];

// ---------------------------------------------------------------- one call

export type Call = { service: string; op?: string; table?: string; input?: any; level?: string; message?: string; keyId?: string; bus?: string; source?: string; detailType?: string; detail?: any };
export type Run = { status: number; body: any; raw: string; headers: Record<string, string>; response: any; error?: { name?: string; message: string }; calls: Call[]; logs: string[]; dynamo: Call[]; queries: Call[]; index: Call[]; table: Call[]; writes: Call[]; kms: Call[]; events: Call[]; tables: Record<string, Row[]>; all: string };
export type WorldOpts = {
  rows?: Row[]; pageRows?: number; ignoreProjection?: boolean; fail?: unknown; now?: string; kmsFail?: boolean; kmsKey?: string | null;
  failTransactItem?: { index: number; times?: number }; eventsPartial?: { failIndex: number; times?: number }; indexPlant?: Row[];
};
export type Route = 'get' | 'patch' | 'reveal';
export type Ask = { route: Route; who?: Who; authorizer?: unknown; body?: unknown; query?: Record<string, string>; headers?: Record<string, string>; path?: Record<string, string> };
const ROUTE: Record<Route, { key: string; path: string; method: string; handler: string }> = {
  get: { key: 'GET /v1/me/details', path: '/v1/me/details', method: 'GET', handler: GET_HANDLER },
  patch: { key: 'PATCH /v1/me/details', path: '/v1/me/details', method: 'PATCH', handler: PATCH_HANDLER },
  reveal: { key: 'POST /v1/me/details/reveal', path: '/v1/me/details/reveal', method: 'POST', handler: REVEAL_HANDLER },
};
const WRITE = /^(PutItem|UpdateItem|DeleteItem|BatchWriteItem|TransactWriteItems)$/;

export function call(a: Ask, w: WorldOpts = {}, env: Record<string, string | undefined> = {}): Run {
  const r0 = ROUTE[a.route];
  const body = a.route === 'get' ? ('body' in a ? a.body : undefined) : ('body' in a ? a.body : a.route === 'reveal' ? { field: 'id_number' } : { version: 4, address: '1 New Road, Cape Town, 8001' });
  const event = httpEvent({ authorizer: a.authorizer ?? authorizer(a.who ?? 'me'), path: a.path, query: a.query, headers: a.headers, body });
  event.routeKey = r0.key; event.rawPath = r0.path; event.requestContext.routeKey = r0.key;
  event.requestContext.http.path = r0.path; event.requestContext.http.method = r0.method;
  const dir = mkdtempSync(join(tmpdir(), 'nh-372-'));
  const worldFile = join(dir, 'world.json');
  const eventFile = join(dir, 'event.json');
  const world = {
    tables: { [TABLE]: w.rows ?? [] }, indexes: {}, secrets: {}, cognito: { users: [] }, tablesOut: true,
    ...(w.pageRows ? { queryPageSize: w.pageRows } : {}),
    ...(w.ignoreProjection ? { ignoreProjection: true } : {}), ...(w.fail ? { fail: w.fail } : {}),
    ...(w.failTransactItem ? { failTransactItem: w.failTransactItem } : {}), ...(w.eventsPartial ? { eventsPartial: w.eventsPartial } : {}),
    ...(w.indexPlant ? { indexPlant: { index: 'by_signin', rows: w.indexPlant } } : {}),
    kmsKey: w.kmsKey === null ? undefined : (w.kmsKey ?? KEY_ARN), ...(w.kmsFail ? { kmsFail: true } : {}), now: w.now ?? NOW,
  };
  writeFileSync(worldFile, JSON.stringify(world));
  writeFileSync(eventFile, JSON.stringify(event));
  const none = (name: string, message: string): Run => ({ status: NaN, body: null, raw: '', headers: {}, response: undefined, error: { name, message }, calls: [], logs: [], dynamo: [], queries: [], index: [], table: [], writes: [], kms: [], events: [], tables: {}, all: '' });
  if (!existsSync(r0.handler)) return none('NotBuilt', `${r0.handler} does not exist yet (NH-372 builds it)`);
  const envVars: Record<string, string> = { CORE_PEOPLE_TABLE: TABLE, KMS_KEY_ARN: KEY_ARN, EVENT_BUS_NAME: BUS };
  for (const [k, v] of Object.entries(env)) { if (v === undefined) delete envVars[k]; else envVars[k] = v; }
  const r = spawnSync(process.execPath, ['--no-warnings', '--require', join(FAKE_AWS, 'cjs-hook.cjs'), '--import', join(FAKE_AWS, 'register.mjs'), join(FAKE_AWS, 'run.mjs'), r0.handler, eventFile], {
    cwd: dir, encoding: 'utf8', timeout: 120_000, maxBuffer: 256 * 1024 * 1024,
    env: { PATH: process.env['PATH'] ?? '', TEN03_WORLD: worldFile, AWS_REGION: 'af-south-1', AWS_ACCESS_KEY_ID: 'nh372-fake', AWS_SECRET_ACCESS_KEY: 'nh372-fake', POWERTOOLS_DEV: 'false', POWERTOOLS_TRACE_ENABLED: 'false', ...envVars },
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
    index: queries.filter((c) => c.input?.IndexName !== undefined), table: dynamo.filter((c) => !(c.op === 'Query' && c.input?.IndexName !== undefined)), writes: dynamo.filter((c) => WRITE.test(c.op ?? '')),
    kms: calls.filter((c) => c.service === 'kms'), events: calls.filter((c) => c.service === 'events' || c.service === 'events-failed'), tables: out.tables ?? {}, all: [...logs, all.replace(line, '')].join('\n'),
  };
}
export const logObjects = (r: Run): Record<string, any>[] => r.logs.map((l) => { try { return JSON.parse(l); } catch { return { message: l }; } });
export const logsNamed = (r: Run, name: string) => logObjects(r).filter((l) => JSON.stringify(l).includes(name));
/** The stored items of a kind after a run. */
export const itemsOf = (r: Run, kind: string): Row[] => (r.tables[TABLE] ?? []).filter((i) => i['kind']?.S === kind);
/** The order of the calls that matter for a Show: a short word for each. */
export function order(r: Run): string[] {
  return r.calls.flatMap((c) => {
    if (c.service === 'dynamodb') return [c.op === 'Query' ? (c.input?.IndexName ? `Query:${c.input.IndexName}` : 'Query') : c.op === 'GetItem' ? `GetItem:${String(c.input?.Key?.sk?.S ?? '?').split('#')[0]}` : String(c.op)];
    if (c.service === 'events' || c.service === 'events-failed') return ['PutEvents'];
    if (c.service === 'kms') return ['Decrypt'];
    return [];
  });
}
/** Every string any recorded DynamoDB call used that starts TENANT# (keys and key conditions). */
export const keyStrings = (r: Run): string[] => r.dynamo.flatMap((c) => {
  const out: string[] = [];
  const walk = (x: any) => { if (x && typeof x === 'object') for (const v of Object.values(x)) { if (typeof v === 'string' && /^TENANT#/.test(v)) out.push(v); else if (v && typeof v === 'object') walk(v); } };
  walk(c.input);
  return out;
});
/** An expression with its #names put back. */
export const resolved = (expr: string | undefined, names: Record<string, string> | undefined) => String(expr ?? '').replace(/#\w+/g, (m) => names?.[m] ?? m);
