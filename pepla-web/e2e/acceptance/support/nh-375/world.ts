import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPO } from '../infra-harness';


/**
 * NH-375 (ER-11) step A, lock nh-375: upload current staff, server half. Spec: onboarding-cards/specs/NH-375.md step A, AC-A1 to AC-A15
 * (spec check passed after round 2). Card notes (the contract the tests pin beyond the spec's words): ../../cards/nh-375.md (T-375.x).
 *
 * Each call runs the real code once, in a fresh Node process (a cold Lambda), against ./fake-aws: NH-376's fake (company list, the
 * core-people table, KMS, EventBridge, Cognito) plus, marked "NH-375", this card's table name, the by_company index as it projects, a FIFO
 * queue that records every message with its group and dedup ids (and refuses chosen ones), and number sets in conditions and updates.
 * The queue is stood in for here: the messages one run queued are handed to peopleUploadSave as the SQS events Lambda would give it.
 * The people stream is stood in for by lambda/shared/people-events.mjs, run on the items before and after a call.
 * Nothing reaches AWS or any AI. All people, companies, emails and ids are invented test data.
 */
export const FAKE_AWS = join(__dirname, 'fake-aws');
export const LAMBDA = join(REPO, 'lambda');
export const UPLOAD = join(LAMBDA, 'peopleUpload', 'index.mjs');
export const SAVER = join(LAMBDA, 'peopleUploadSave', 'index.mjs');
export const ITEMS = join(LAMBDA, 'shared', 'people-items.mjs');
export const EVENTS = join(LAMBDA, 'shared', 'people-events.mjs');
export const CORE = 'nh375-core-people-under-test';
export const TENANTS = 'naleko-people-dev-tenants';
export const EMPLOYEES = 'employees';
export const QUEUE = 'https://sqs.af-south-1.amazonaws.com/424556617428/nh375-people-upload.fifo';
export const KEY_ARN = 'arn:aws:kms:af-south-1:424556617428:key/nh375-fake';

export const A = 'ten_aaaa0375aaaaaaaaaaaaaaaaaa';
export const B = 'ten_bbbb0375bbbbbbbbbbbbbbbbbb';
/** The company whose older onboarding rows carry no company (the Founding client): the legacy rule names it. */
export const L = 'ten_llll0375llllllllllllllllll';

/** Monday 21 Dec 2026, 10:00 in South Africa (UTC+2), the same date in UTC. */
export const NOW = '2026-12-21T08:00:00.000Z';
export const TODAY = '2026-12-21';
export const CHECK = 'POST /v1/people/uploads/check';
export const ADD = 'POST /v1/people/uploads';
export const CURRENT = 'GET /v1/people/uploads/current';
export const ROUTES = [CHECK, ADD, CURRENT];
export const PAUSED = { error: 'Company paused' };

export const ENV: Record<string, string> = { CORE_PEOPLE_TABLE: CORE, EMPLOYEES_TABLE: EMPLOYEES, TENANTS_TABLE: TENANTS, UPLOAD_QUEUE_URL: QUEUE, KMS_KEY_ARN: KEY_ARN, ENVIRONMENT: 'dev', AI_CALLS_ENABLED: 'false' };

// ---------------------------------------------------------------------------------------------------------------- rows (as NH-376's world.ts, for this card's companies)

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
export const pid = (n: number) => `0194a375-0000-7000-8000-${String(n).padStart(12, '0')}`;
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
    ...(p.sub === null ? {} : { user_sub: p.sub ?? `sub-n375-${p.id.slice(-3)}` }),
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

export type Call = { service: string; op?: string; table?: string; input?: any; level?: string; message?: any; [k: string]: any };

export type Caller = { sub: string; email: string; groups: string[]; tenant?: string | null; paused?: boolean; token?: 'id' | 'access'; verified?: boolean; given?: string; family?: string };
/** The JWT authorizer's claims as API Gateway passes an ID token's (groups as "[a b]"). */
export function claimsOf(c: Caller): Record<string, unknown> {
  return {
    sub: c.sub, email: c.email, email_verified: c.verified === false ? 'false' : 'true', token_use: c.token ?? 'id', 'cognito:username': c.sub, 'cognito:groups': `[${c.groups.join(' ')}]`,
    ...(c.given ? { given_name: c.given } : {}), ...(c.family ? { family_name: c.family } : {}),
    ...(c.tenant === null ? {} : { tenant_id: c.tenant ?? A }), ...(c.paused ? { company_paused: 'true' } : {}),
  };
}

export type World = { tables: Tables; users: User[]; extra?: Record<string, unknown> };
export const tableNames = [CORE, TENANTS, EMPLOYEES];
/** A world: the core-people rows, Member rows, onboarding cases and `extra` settings given; the company cards of A and B (and L) always there. */
export function world(people: Row[] = [], o: { cases?: Row[]; extra?: Record<string, unknown> } = {}): World {
  return { tables: { [CORE]: [...people], [TENANTS]: [card(A), card(B), card(L)], [EMPLOYEES]: [...(o.cases ?? [])] }, users: [], extra: o.extra };
}

// ---------------------------------------------------------------------------------------------------------------- one run

export type Run = { response: any; error?: { name: string; message: string; stack: string }; calls: Call[]; tables: Tables; status: number | undefined; body: any; headers: Record<string, string>; before: World; at: string };

/** Runs `handler` once with `event` in a fresh process, with the clock at `at`. `env` replaces settings (undefined removes one). */
export function run(handler: string, event: unknown, w: World, env: Record<string, string | undefined> = {}, at: string = NOW): Run {
  const dir = mkdtempSync(join(tmpdir(), 'nh-375-'));
  const worldFile = join(dir, 'world.json');
  const eventFile = join(dir, 'event.json');
  writeFileSync(eventFile, JSON.stringify(event));
  const extra = w.extra ?? {};
  writeFileSync(worldFile, JSON.stringify({ tables: structuredClone(w.tables), secrets: {}, cognito: { users: [] }, pageSize: 25, now: at, ...extra }));
  const settings: Record<string, string> = { ...ENV };
  for (const [k, v] of Object.entries(env)) { if (v === undefined) delete settings[k]; else settings[k] = v; }
  const r = spawnSync(process.execPath, ['--no-warnings', '--require', join(FAKE_AWS, 'cjs-hook.cjs'), '--import', join(FAKE_AWS, 'register.mjs'), join(FAKE_AWS, 'run.mjs'), handler, eventFile], {
    cwd: dir, encoding: 'utf8', timeout: 120_000, maxBuffer: 256 * 1024 * 1024,
    env: { PATH: `${join(FAKE_AWS, 'bin')}:${process.env['PATH'] ?? ''}`, TEN03_WORLD: worldFile, AWS_REGION: 'af-south-1', AWS_ACCESS_KEY_ID: 'nh375-fake', AWS_SECRET_ACCESS_KEY: 'nh375-fake', POWERTOOLS_DEV: 'false', POWERTOOLS_TRACE_ENABLED: 'false', ...settings },
  });
  const line = (r.stdout ?? '').split('\n').find((l) => l.startsWith('@@TEN03@@'));
  if (!line) {
    const tail = `${r.stdout ?? ''}${r.stderr ?? ''}`.slice(-2000);
    return { response: undefined, error: { name: 'NoResult', message: tail, stack: '' }, calls: [], tables: w.tables, status: undefined, body: undefined, headers: {}, before: w, at };
  }
  const out = JSON.parse(line.slice('@@TEN03@@'.length));
  let body: any = out.response?.body;
  try { body = typeof body === 'string' ? JSON.parse(body) : body; } catch { /* not JSON */ }
  const headers = Object.fromEntries(Object.entries((out.response?.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), String(v)]));
  const tablesOut = Object.keys(out.tables ?? {}).length ? out.tables : w.tables;
  return { response: out.response, error: out.error, calls: out.calls ?? [], tables: tablesOut, status: out.response?.statusCode, body, headers, before: w, at };
}
/** The world a run left behind (its tables), with `extra` settings cleared of one-shot fault state. */
export const after = (r: Run): World => ({ tables: r.tables, users: [], extra: r.before.extra });

// ---------------------------------------------------------------------------------------------------------------- callers and events

export const HR_A: Caller = { sub: 'sub-n375-hr-a', email: 'naledi.hr@sunbird-test.example', groups: ['hr_staff'], given: 'Naledi', family: 'Hrperson' };
export const HR_B: Caller = { sub: 'sub-n375-hr-b', email: 'zanele.hr@mokoena-test.example', groups: ['hr_staff'], tenant: B, given: 'Zanele', family: 'Companyb' };
export const HR_L: Caller = { sub: 'sub-n375-hr-l', email: 'lindiwe.hr@founding-test.example', groups: ['hr_staff'], tenant: L, given: 'Lindiwe', family: 'Founding' };
export const HR_NAME = 'Naledi Hrperson';

/** A body row as the page sends it: `row` and the template's keys (all strings). */
export type Line = Record<string, string | number>;
export const BLANK = { first_name: '', last_name: '', email: '', start_date: '' };
export function line(n: number, o: Record<string, string | number | undefined> = {}): Line {
  const out: Line = {
    row: n, first_name: `Thabo${n}`, last_name: `Mokoena${n}`, email: `thabo.${n}@sunbird-test.example`, start_date: '2025-03-01',
  };
  for (const [k, v] of Object.entries(o)) { if (v === undefined) delete out[k]; else out[k] = v; }
  return out;
}
/** An HTTP API (payload 2.0) event for one of the three routes. `raw` sends that text as the body as it is. */
export function uploadEvent(route: string, body: unknown, caller: Caller | null, o: { authorizer?: unknown; raw?: string; query?: Record<string, string>; headers?: Record<string, string> } = {}): any {
  const [method, rawPath] = route.split(' ') as [string, string];
  const text = o.raw ?? (body === undefined ? undefined : JSON.stringify(body));
  return {
    version: '2.0', routeKey: route, rawPath, rawQueryString: Object.entries(o.query ?? {}).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&'),
    ...(o.query ? { queryStringParameters: o.query } : {}), headers: { 'content-type': 'application/json', ...(o.headers ?? {}) }, pathParameters: {},
    requestContext: {
      http: { method, path: rawPath, protocol: 'HTTP/1.1', sourceIp: '198.51.100.75', userAgent: 'nh-375-acceptance' }, routeKey: route, stage: '$default', requestId: 'nh375-req',
      ...(o.authorizer ? { authorizer: o.authorizer } : caller ? { authorizer: { jwt: { claims: claimsOf(caller), scopes: null } } } : {}),
    },
    ...(text === undefined ? {} : { body: text }), isBase64Encoded: false,
  };
}
/** One call of peopleUpload. */
export const call = (route: string, body: unknown, w: World, caller: Caller | null = HR_A, o: { authorizer?: unknown; raw?: string; query?: Record<string, string>; headers?: Record<string, string>; env?: Record<string, string | undefined>; at?: string } = {}): Run =>
  run(UPLOAD, uploadEvent(route, body, caller, o), w, o.env, o.at);
export const rowsBody = (rows: Line[]) => ({ rows });

// ---------------------------------------------------------------------------------------------------------------- the queue

export type Queued = { body: any; group: string; dedup: string };
/** The messages a run put on the queue, in order. */
export const queued = (r: Run): Queued[] => r.calls.filter((c) => c.service === 'sqs' && c.op === 'SendMessage').map((c) => ({ body: c.body, group: c.group, dedup: c.dedup }));
/** An SQS event for peopleUploadSave: one record per message (Lambda's batch size is 1, so a test sends the messages one at a time or together). */
export function sqsEvent(msgs: { body: unknown; group?: string; id?: string }[]): any {
  return {
    Records: msgs.map((m, i) => ({
      messageId: m.id ?? `nh375-msg-${i + 1}`, receiptHandle: `rh-${i}`, body: typeof m.body === 'string' ? m.body : JSON.stringify(m.body),
      attributes: { ApproximateReceiveCount: '1', SentTimestamp: String(Date.parse(NOW)), MessageGroupId: m.group ?? '', MessageDeduplicationId: `d-${i}` },
      messageAttributes: {}, md5OfBody: '', eventSource: 'aws:sqs', eventSourceARN: 'arn:aws:sqs:af-south-1:424556617428:naleko-people-upload.fifo', awsRegion: 'af-south-1',
    })),
  };
}
/** Hands queued messages to the saver (all in one event), once. */
export const save = (msgs: { body: unknown; group?: string; id?: string }[], w: World, env: Record<string, string | undefined> = {}, at: string = NOW): Run => run(SAVER, sqsEvent(msgs), w, env, at);
export const saveQueued = (r: Run, w: World, env: Record<string, string | undefined> = {}, at: string = NOW): Run => save(queued(r).map((q, i) => ({ body: q.body, group: q.group, id: `nh375-msg-${i + 1}` })), w, env, at);
/** The records the saver handed back to SQS to try again. */
export const retried = (r: Run): string[] => ((r.response?.batchItemFailures ?? []) as { itemIdentifier: string }[]).map((x) => x.itemIdentifier);

// ---------------------------------------------------------------------------------------------------------------- reading a run

export const rowsOf = (w: World | Run, t = CORE): Row[] => (w as any).tables?.[t] ?? [];
export const itemOf = (w: World | Run, id: string, sk: string, t = A): Record<string, any> | undefined => plain(rowsOf(w).find((r) => r['pk']?.S === pk(id, t) && r['sk']?.S === sk));
export const itemsOf = (w: World | Run, id: string, kind: string, t = A): Record<string, any>[] => rowsOf(w).filter((r) => r['pk']?.S === pk(id, t) && r['kind']?.S === kind).map((r) => plain(r)!);
/** Every item of one kind in the people table, plain. */
export const kindOf = (w: World | Run, kind: string): Record<string, any>[] => rowsOf(w).filter((r) => r['kind']?.S === kind).map((r) => plain(r)!);
export const uploadPk = (t: string, id: string) => `TENANT#${t}#UPLOAD#${id}`;
export const currentPk = (t: string) => `TENANT#${t}#UPLOAD#CURRENT`;
export const uploadItem = (w: World | Run, id: string, t = A): Record<string, any> | undefined => plain(rowsOf(w).find((r) => r['pk']?.S === uploadPk(t, id) && r['sk']?.S === 'UPLOAD'));
export const currentItem = (w: World | Run, t = A): Record<string, any> | undefined => plain(rowsOf(w).find((r) => r['pk']?.S === currentPk(t) && r['sk']?.S === 'UPLOAD'));
export const awsCalls = (r: Run): Call[] => r.calls.filter((c) => c.service !== 'log');
export const dynamo = (r: Run): Call[] => r.calls.filter((c) => c.service === 'dynamodb');
export const tableWrites = (r: Run): Call[] => dynamo(r).filter((c) => /^(PutItem|UpdateItem|DeleteItem|BatchWriteItem|TransactWriteItems)$/.test(String(c.op)));
export const tableReads = (r: Run): Call[] => dynamo(r).filter((c) => /^(GetItem|Query|Scan|BatchGetItem|TransactGetItems)$/.test(String(c.op)));
export const transactions = (r: Run): any[][] => dynamo(r).filter((c) => c.op === 'TransactWriteItems').map((c) => c.input.TransactItems);
export const logLines = (r: Run): string[] => r.calls.filter((c) => c.service === 'log').map((c) => (typeof c.message === 'string' ? c.message : JSON.stringify(c.message)));
export const logObjects = (r: Run): Record<string, any>[] => logLines(r).map((l) => { try { return JSON.parse(l); } catch { return { message: l }; } });
export const words = (r: Run): string[] => logObjects(r).map((l) => String(l['message'] ?? ''));
/** Nothing was written anywhere: no table write, no message queued. */
export const nothingWritten = (r: Run): string[] => [...tableWrites(r).map((c) => `${c.op} ${c.input?.TableName ?? ''}`), ...queued(r).map((q) => `queued ${q.dedup}`)];

/** The person id the saver must work out for a row (D-375.10): a UUID v7 from the upload's created_at and ten bytes of sha256("<upload id>#<row>"). */
export function personIdFor(uploadId: string, rowNo: number, createdAt: string): string {
  const b = Buffer.alloc(16);
  let t = BigInt(Date.parse(createdAt));
  for (let i = 5; i >= 0; i--) { b[i] = Number(t & 0xffn); t >>= 8n; }
  createHash('sha256').update(`${uploadId}#${rowNo}`).digest().subarray(0, 10).copy(b, 6);
  b[6] = 0x70 | (b[6]! & 0x0f);
  b[8] = 0x80 | (b[8]! & 0x3f);
  const h = b.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** The people stream's events (lambda/shared/people-events.mjs eventFor) for every item the run changed or added. */
export function streamEvents(r: Run): { detailType: string; detail: any }[] {
  const before = new Map(rowsOf(r.before).map((x) => [`${x['pk']?.S}|${x['sk']?.S}`, x]));
  const records = rowsOf(r).filter((x) => JSON.stringify(before.get(`${x['pk']?.S}|${x['sk']?.S}`) ?? null) !== JSON.stringify(x))
    .map((x, i) => { const old = before.get(`${x['pk']?.S}|${x['sk']?.S}`); return { eventID: `nh375-${i}`, eventName: old ? 'MODIFY' : 'INSERT', dynamodb: { ...(old ? { OldImage: old } : {}), NewImage: x } }; });
  const dir = mkdtempSync(join(tmpdir(), 'nh-375-st-'));
  const file = join(dir, 'records.json');
  writeFileSync(file, JSON.stringify(records));
  const code = `import(${JSON.stringify(EVENTS)}).then((m) => { const rs = JSON.parse(require('node:fs').readFileSync(${JSON.stringify(file)}, 'utf8')); process.stdout.write(JSON.stringify(rs.map((x) => m.eventFor(x)).filter(Boolean))); })`;
  const out = spawnSync(process.execPath, ['-e', code], { encoding: 'utf8' });
  if (out.status !== 0) throw new Error(`the stream rule did not run: ${out.stderr}`);
  return JSON.parse(out.stdout);
}
export { randomUUID };
