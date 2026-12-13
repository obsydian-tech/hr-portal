import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPO } from '../infra-harness';
import { A, B, SUB, MAIL, STAFF, authorizerOf } from '../ten-02/world';
import { httpEvent, jwtAuthorizer } from '../ten-02/lambda-harness';

/**
 * NH-370 (ER-06) step A: HR's record page, server half. Runs the real handlers (lambda/personGet/index.mjs and
 * lambda/revealPersonField/index.mjs) once per call, in a fresh Node process, against ./fake-aws (nh-369's copy plus: a table Query in sort
 * key order, a projection that follows a dotted path, KMS that records the KeyId and refuses a ciphertext of another key). Nothing reaches
 * AWS or any AI. Spec: onboarding-cards/specs/NH-370.md. Card notes: ../../cards/nh-370.md.
 */
export { REPO, A, B, SUB, MAIL, STAFF };
export const GET_HANDLER = join(REPO, 'lambda', 'personGet', 'index.mjs');
export const REVEAL_HANDLER = join(REPO, 'lambda', 'revealPersonField', 'index.mjs');
export const GET_DIR = join(REPO, 'lambda', 'personGet');
export const REVEAL_DIR = join(REPO, 'lambda', 'revealPersonField');
export const TABLE = 'nh370-core-people-under-test';
export const KEY_ARN = 'arn:aws:kms:af-south-1:111122223333:key/nh370-pii-key-under-test';
export const OTHER_KEY_ARN = 'arn:aws:kms:af-south-1:111122223333:key/nh370-some-other-key';
export const BUS = 'nh370-bus-under-test';
export const NOW = '2026-12-12T08:00:00.000Z';
const FAKE_AWS = join(__dirname, 'fake-aws');

export const GET_REFUSED = { error: 'Only HR can see a record' };
export const REVEAL_REFUSED = { error: 'Only HR can show a number' };
export const FAILED = { error: 'Something went wrong' };
export const GET_KEYS = ['person', 'employment', 'jobs', 'hidden', 'open_requests', 'recent_changes', 'shows', 'capped'].sort();
export const PERSON_KEYS = ['person_id', 'employee_id', 'first_name', 'last_name', 'preferred_name', 'status', 'start_date', 'job_title', 'department', 'manager_name', 'location', 'work_type', 'staff_number', 'work_email', 'phone', 'personal_email', 'date_of_birth', 'version'].sort();
export const EMPLOYMENT_KEYS = ['start_date', 'end_date', 'source'].sort();
export const JOB_KEYS = ['effective_from', 'effective_to', 'job_title', 'department', 'manager_name', 'location', 'work_type', 'reason', 'when'].sort();
export const HIDDEN_KEYS = ['id_number', 'tax_number', 'bank_account', 'salary'].sort();
export const FIELDS = ['id_number', 'tax_number', 'bank_account', 'salary'] as const;
export type Field = (typeof FIELDS)[number];

// ---------------------------------------------------------------- a person's partition as the store holds it

type AV = Record<string, any>;
export type Row = Record<string, AV>;
export const av = (v: unknown): AV => (v === null ? { NULL: true } : typeof v === 'number' ? { N: String(v) } : typeof v === 'boolean' ? { BOOL: v }
  : Array.isArray(v) ? { L: v.map(av) } : typeof v === 'object' ? { M: Object.fromEntries(Object.entries(v as Record<string, unknown>).filter(([, x]) => x !== undefined).map(([k, x]) => [k, av(x)])) } : { S: String(v) });
const row = (o: Record<string, unknown>): Row => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined).map(([k, v]) => [k, av(v)]));
export const pid = (n: number, tag = 'a') => `0193b3c0-${tag.padEnd(4, '0').slice(0, 4)}-7000-8000-${String(n).padStart(12, '0')}`;
/** A ciphertext as the fake KMS reads it: base64 of kms:<key>|<plain text>. */
export const ct = (plain: string, key = KEY_ARN) => Buffer.from(`kms:${key}|${plain}`, 'utf8').toString('base64');
const common = (tenant: string, id: string) => ({ tenant_id: tenant, person_id: id, origin: 'app', changed_by: 'sub-someone', changed_at: '2026-12-01T09:00:00.000Z' });

export type Person = { id: string; tenant?: string };
/** The PROFILE item. Fields a record page must never hand out are on it on purpose (address, emergency contact, user_sub, manager_id). */
export function profile(p: Person & { first?: string; last?: string; preferred?: string; status?: string; employee_id?: string | null; extra?: Record<string, unknown> }): Row {
  const t = p.tenant ?? A;
  return row({
    pk: `TENANT#${t}#PERSON#${p.id}`, sk: 'PROFILE', kind: 'PROFILE', ...common(t, p.id),
    first_name: p.first ?? 'Thandiwe', last_name: p.last ?? 'Mokoena', ...(p.preferred !== undefined ? { preferred_name: p.preferred } : {}),
    status: p.status ?? 'ACTIVE', start_date: '2025-03-01', job_title: 'Senior Sales Consultant', department: 'Sales', manager_name: 'Pieter van Wyk',
    manager_id: '0193b3c0-mgr0-7000-8000-000000000001', location: 'Cape Town', work_type: 'Full time', staff_number: 'SB-0042',
    work_email: 'thandi.mokoena@sunbirdbakery.example', phone: '082 555 0147', personal_email: 'thandi.private@mail.example', date_of_birth: '1994-07-14',
    address: { line1: '12 Long Street', city: 'Cape Town' }, emergency_contact: { name: 'Sipho Mokoena', phone: '083 555 0100' },
    employee_id: p.employee_id === null ? undefined : (p.employee_id ?? p.id), user_sub: 'sub-user-of-the-person', list_key: 'ACTIVE#mokoena#thandiwe', version: 4, open_employment: 'EMP#2025-03-01',
    ...(p.extra ?? {}),
  });
}
export type SecureOpts = { id_number?: { plain: string; last4?: string | null } | null; tax_number?: { plain: string; last4?: string | null } | null; bank_account?: { plain: string; last4?: string | null } | null };
export function secure(p: Person, o: SecureOpts, key = KEY_ARN): Row {
  const t = p.tenant ?? A;
  const f = (v?: { plain: string; last4?: string | null } | null) => (v ? { ct: ct(v.plain, key), ...(v.last4 === null ? {} : { last4: v.last4 ?? v.plain.slice(-4) }) } : undefined);
  return row({ pk: `TENANT#${t}#PERSON#${p.id}`, sk: 'SECURE', kind: 'SECURE', ...common(t, p.id), id_number: f(o.id_number), tax_number: f(o.tax_number), bank_account: f(o.bank_account), bank_hash: 'hash-of-the-account-0001', proof_document_id: 'doc-proof-1' });
}
export const BANK = JSON.stringify({ bank: 'FNB', branch: '250655', type: 'Cheque', account_number: '62001234417' });
export function emp(p: Person, start: string, o: { end?: string; source?: string } = {}): Row {
  const t = p.tenant ?? A;
  return row({ pk: `TENANT#${t}#PERSON#${p.id}`, sk: `EMP#${start}`, kind: 'EMP', ...common(t, p.id), start_date: start, source: o.source ?? 'hr', end_date: o.end, leave_reason: o.end ? 'Resigned' : undefined });
}
export function job(p: Person, from: string, o: { to?: string; title?: string; seq?: number; reason?: string; dept?: string } = {}): Row {
  const t = p.tenant ?? A;
  return row({ pk: `TENANT#${t}#PERSON#${p.id}`, sk: `JOB#${from}#${o.seq ?? 1}`, kind: 'JOB', ...common(t, p.id), effective_from: from, effective_to: o.to, job_title: o.title ?? 'Consultant', department: o.dept ?? 'Sales', manager_name: 'Pieter van Wyk', manager_id: '0193b3c0-mgr0-7000-8000-000000000001', location: 'Cape Town', work_type: 'Full time', reason: o.reason });
}
export function pay(p: Person, from: string, o: { cents?: string; plain?: string; currency?: string; period?: string } = {}): Row {
  const t = p.tenant ?? A;
  return row({ pk: `TENANT#${t}#PERSON#${p.id}`, sk: `PAY#${from}`, kind: 'PAY', ...common(t, p.id), effective_from: from, salary: { ct: ct(o.plain ?? o.cents ?? '3200000') }, currency: o.currency ?? 'ZAR', period: o.period ?? 'month', approved_by: 'sub-approver' });
}
export function req(p: Person, at: string, id: string, o: { status?: string; type?: string } = {}): Row {
  const t = p.tenant ?? A;
  return row({ pk: `TENANT#${t}#PERSON#${p.id}`, sk: `REQ#${at}#${id}`, kind: 'REQ', ...common(t, p.id), request_id: id, request_type: o.type ?? 'bank_account', created_at: at, request_status: o.status ?? 'OPEN', new_value: { ct: ct('NEW-REQUEST-VALUE-0001'), last4: '0001' }, display_name: 'Thandi', batsi_line: 'a line' });
}
export function hist(p: Person, at: string, id: string, field: string, o: { old?: unknown; neu?: unknown } = {}): Row {
  const t = p.tenant ?? A;
  return row({ pk: `TENANT#${t}#PERSON#${p.id}`, sk: `HIST#${at}#${id}`, kind: 'HIST', ...common(t, p.id), changed_at: at, hist_id: id, field, ...(['id_number', 'tax_number', 'bank_account', 'salary'].includes(field) ? { changed: true } : { old: o.old ?? 'OLD-VALUE-X', new: o.neu ?? 'NEW-VALUE-Y' }) });
}
export function show(p: Person, at: string, id: string, field: Field, by = 'Naledi Sithole'): Row {
  const t = p.tenant ?? A;
  return row({ pk: `TENANT#${t}#PERSON#${p.id}`, sk: `SHOW#${at}#${id}`, kind: 'SHOW', ...common(t, p.id), changed_at: at, show_id: id, field, shown_by_name: by });
}
/** A whole person of company A: PROFILE, SECURE (ID and bank), one employment, one job line, one pay line. */
export function whole(p: Person & { employee_id?: string | null } = { id: pid(1) }): Row[] {
  return [
    profile(p), secure(p, { id_number: { plain: '9407145012088' }, tax_number: { plain: '1234567890', last4: '7890' }, bank_account: { plain: BANK, last4: '4417' } }),
    emp(p, '2025-03-01', { source: 'offer:offer-0001' }), job(p, '2025-03-01', { title: 'Consultant', reason: 'Hire' }), pay(p, '2025-03-01'),
  ];
}

// ---------------------------------------------------------------- callers

export type Who = 'hrA' | 'hrB' | 'empA' | 'agentA' | 'noTenant' | 'accessHrA' | 'adminA' | 'managerA' | 'guestA' | 'noGroupsA' | 'oldAdminA' | 'hrANamed' | 'hrANoName';
export function authorizer(who: Who): unknown {
  const base = { sub: 'sub-nh370-a', email: 'someone@company-a.example', email_verified: 'true', tenant_id: A };
  switch (who) {
    case 'hrA': case 'hrB': case 'empA': case 'agentA': case 'noTenant': return authorizerOf(who);
    case 'hrANamed': return jwtAuthorizer({ sub: SUB.hrA, email: MAIL.hrA, email_verified: 'true', 'cognito:groups': '[hr_staff]', tenant_id: A, given_name: 'Naledi', family_name: 'Sithole' });
    case 'hrANoName': return jwtAuthorizer({ sub: SUB.hrA, email: MAIL.hrA, email_verified: 'true', 'cognito:groups': '[hr_staff]', tenant_id: A });
    case 'accessHrA': return jwtAuthorizer({ ...base, sub: SUB.hrA, token_use: 'access', 'cognito:groups': '[hr_staff]', 'custom:staff_id': STAFF.hrA });
    case 'adminA': return jwtAuthorizer({ ...base, 'cognito:groups': '[admin]' });
    case 'oldAdminA': return jwtAuthorizer({ ...base, 'cognito:groups': '[TalentFlowAdmin]', 'custom:isAdmin': 'true' });
    case 'managerA': return jwtAuthorizer({ ...base, 'cognito:groups': '[manager perm-recruitment]' });
    case 'guestA': return jwtAuthorizer({ ...base, 'cognito:groups': '[guest]' });
    case 'noGroupsA': return jwtAuthorizer({ ...base, 'cognito:groups': undefined });
    default: throw new Error(who);
  }
}
export const NOT_HR: Who[] = ['accessHrA', 'empA', 'managerA', 'adminA', 'oldAdminA', 'guestA', 'noGroupsA', 'agentA'];

// ---------------------------------------------------------------- one call

export type Call = { service: string; op?: string; table?: string; input?: any; level?: string; message?: string; keyId?: string; bus?: string; source?: string; detailType?: string; detail?: any };
export type Run = { status: number; body: any; raw: string; headers: Record<string, string>; response: any; error?: { name?: string; message: string }; calls: Call[]; logs: string[]; dynamo: Call[]; queries: Call[]; kms: Call[]; events: Call[]; tables: Record<string, Row[]>; all: string };
export type WorldOpts = {
  rows?: Row[]; pageRows?: number; ignoreProjection?: boolean; fail?: unknown; now?: string; kmsFail?: boolean; kmsKey?: string | null;
  failTransactItem?: { index: number; times?: number }; eventsPartial?: { failIndex: number; times?: number };
};
export type Ask = { route: 'get' | 'reveal'; id?: string; who?: Who; authorizer?: unknown; body?: unknown; query?: Record<string, string>; headers?: Record<string, string> };

export function call(a: Ask, w: WorldOpts = {}, env: Record<string, string | undefined> = {}): Run {
  const get = a.route === 'get';
  const id = a.id ?? pid(1);
  const path = get ? `/v1/people/${id}` : `/v1/people/${id}/reveal`;
  const event = httpEvent({ authorizer: a.authorizer ?? authorizer(a.who ?? 'hrA'), path: { id }, query: a.query, headers: a.headers, body: get ? undefined : ('body' in a ? a.body : { field: 'id_number' }) });
  const key = get ? 'GET /v1/people/{id}' : 'POST /v1/people/{id}/reveal';
  event.routeKey = key; event.rawPath = path; event.requestContext.routeKey = key;
  event.requestContext.http.path = path; event.requestContext.http.method = get ? 'GET' : 'POST';
  const handler = get ? GET_HANDLER : REVEAL_HANDLER;
  const dir = mkdtempSync(join(tmpdir(), 'nh-370-'));
  const worldFile = join(dir, 'world.json');
  const eventFile = join(dir, 'event.json');
  const world = {
    tables: { [TABLE]: w.rows ?? [] }, indexes: {}, secrets: {}, cognito: { users: [] }, tablesOut: true,
    ...(w.pageRows ? { queryPageSize: w.pageRows } : {}),
    ...(w.ignoreProjection ? { ignoreProjection: true } : {}), ...(w.fail ? { fail: w.fail } : {}),
    ...(w.failTransactItem ? { failTransactItem: w.failTransactItem } : {}), ...(w.eventsPartial ? { eventsPartial: w.eventsPartial } : {}),
    kmsKey: w.kmsKey === null ? undefined : (w.kmsKey ?? KEY_ARN), ...(w.kmsFail ? { kmsFail: true } : {}), now: w.now ?? NOW,
  };
  writeFileSync(worldFile, JSON.stringify(world));
  writeFileSync(eventFile, JSON.stringify(event));
  const none = (name: string, message: string): Run => ({ status: NaN, body: null, raw: '', headers: {}, response: undefined, error: { name, message }, calls: [], logs: [], dynamo: [], queries: [], kms: [], events: [], tables: {}, all: '' });
  if (!existsSync(handler)) return none('NotBuilt', `${handler} does not exist yet (NH-370 builds it)`);
  const envVars: Record<string, string> = { CORE_PEOPLE_TABLE: TABLE, KMS_KEY_ARN: KEY_ARN, EVENT_BUS_NAME: BUS };
  for (const [k, v] of Object.entries(env)) { if (v === undefined) delete envVars[k]; else envVars[k] = v; }
  const r = spawnSync(process.execPath, ['--no-warnings', '--require', join(FAKE_AWS, 'cjs-hook.cjs'), '--import', join(FAKE_AWS, 'register.mjs'), join(FAKE_AWS, 'run.mjs'), handler, eventFile], {
    cwd: dir, encoding: 'utf8', timeout: 120_000, maxBuffer: 256 * 1024 * 1024,
    env: { PATH: process.env['PATH'] ?? '', TEN03_WORLD: worldFile, AWS_REGION: 'af-south-1', AWS_ACCESS_KEY_ID: 'nh370-fake', AWS_SECRET_ACCESS_KEY: 'nh370-fake', POWERTOOLS_DEV: 'false', POWERTOOLS_TRACE_ENABLED: 'false', ...envVars },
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
/** The order of the recorded calls that matter for a Show: a short word for each. */
export function order(r: Run): string[] {
  return r.calls.flatMap((c) => {
    if (c.service === 'dynamodb') return [`${c.op}${c.op === 'GetItem' ? `:${c.input?.Key?.sk?.S?.split('#')[0] ?? '?'}` : ''}`];
    if (c.service === 'events') return ['PutEvents'];
    if (c.service === 'kms') return ['Decrypt'];
    return [];
  });
}
/** Every attribute value of the stored items of a kind after a run. */
export const itemsOf = (r: Run, kind: string): Row[] => (r.tables[TABLE] ?? []).filter((i) => i['kind']?.S === kind);
