import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPO } from '../infra-harness';

/**
 * NH-371 (ER-07) step B: the daily job (lambda/peopleDaily), the manager-name refresh in lambda/peopleChangeStream and
 * scripts/people/arm-due.mjs, as the tests run them. Each run is a fresh Node process (a cold Lambda) against ./fake-aws: nh-371's copy
 * plus (marked NH-371-daily) the table names below, every index answering only what infra/core-people.tf projects (due_dates: keys only),
 * a due list that can lag the table (world.staleDue), a clock that moves world.msPerCall ms with each DynamoDB call, and a Lambda context
 * whose getRemainingTimeInMillis counts down from 120 s on that clock. Nothing reaches AWS or any AI. Spec: onboarding-cards/specs/NH-371.md.
 */
export { REPO };
export const A = 'ten_aaaaaaaaaaaaaaaaaaaaaaaaaa';
export const B = 'ten_bbbbbbbbbbbbbbbbbbbbbbbbbb';
export const DAILY_DIR = join(REPO, 'lambda', 'peopleDaily');
export const DAILY_HANDLER = join(DAILY_DIR, 'index.mjs');
export const STREAM_DIR = join(REPO, 'lambda', 'peopleChangeStream');
export const STREAM_HANDLER = join(STREAM_DIR, 'index.mjs');
export const ARM_SCRIPT = join(REPO, 'scripts', 'people', 'arm-due.mjs');
export const EVENTS_FILE = join(REPO, 'lambda', 'shared', 'people-events.mjs');
export const TABLE = 'nh371d-core-people-under-test';
export const EMPLOYEES = 'nh371d-employees-under-test';
export const DEV_CORE = 'naleko-people-dev-core-people';
export const DEV_TENANTS = 'naleko-people-dev-tenants';
export const BUS = 'nh371d-bus-under-test';
export const DEV_ACCOUNT = '424556617428';
export const PROD_ACCOUNT = '937137806477';
/** Monday 14 Dec 2026, 10:00 in South Africa. */
export const NOW = '2026-12-14T08:00:00.000Z';
export const TODAY = '2026-12-14';
export const TOMORROW = '2026-12-15';
const FAKE_AWS = join(__dirname, 'fake-aws');

// ---------------------------------------------------------------- rows

type AV = Record<string, any>;
export type Row = Record<string, AV>;
export const av = (v: unknown): AV => (v === null ? { NULL: true } : typeof v === 'number' ? { N: String(v) } : typeof v === 'boolean' ? { BOOL: v }
  : Array.isArray(v) ? { L: v.map(av) } : typeof v === 'object' ? { M: Object.fromEntries(Object.entries(v as Record<string, unknown>).filter(([, x]) => x !== undefined).map(([k, x]) => [k, av(x)])) } : { S: String(v) });
export const row = (o: Record<string, unknown>): Row => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined).map(([k, v]) => [k, av(v)]));
export const un = (x: any): any => {
  if (x === undefined || x === null) return x;
  if ('S' in x) return x.S; if ('N' in x) return Number(x.N); if ('BOOL' in x) return x.BOOL; if ('NULL' in x) return null;
  if ('L' in x) return x.L.map(un); if ('M' in x) return Object.fromEntries(Object.entries(x.M).map(([k, v]) => [k, un(v)]));
  return x;
};
export const plainRow = (r: Row | undefined): Record<string, any> | undefined => (r ? Object.fromEntries(Object.entries(r).map(([k, v]) => [k, un(v)])) : undefined);
/** A person id (UUID v7 shape); `tag` keeps the people of one test apart. */
export const pid = (n: number, tag = 'd') => `0193c4d0-${tag.padEnd(4, '0').slice(0, 4)}-7000-8000-${String(n).padStart(12, '0')}`;
export const pk = (id: string, t = A) => `TENANT#${t}#PERSON#${id}`;
export const due = (date: string, key: string, sk: string) => `${date}#${key}#${sk}`;
export const MGR = '0193c4d0-mgr0-7000-8000-000000000001';
const common = (t: string, id: string) => ({ tenant_id: t, person_id: id, origin: 'app', changed_by: 'sub-someone', changed_at: '2026-12-01T09:00:00.000Z' });

export type P = {
  id: string; tenant?: string; rowTenant?: string; status?: string; start?: string; employee_id?: string | null; version?: number;
  first?: string; last?: string; preferred?: string; dueAt?: string | null; job?: Record<string, unknown>; extra?: Record<string, unknown>;
};
/** A PROFILE item as the store holds it. dueAt: the due key's date (null: no due key). */
export function profile(p: P): Row {
  const t = p.tenant ?? A;
  const first = p.first ?? 'Thandiwe';
  const last = p.last ?? `Mokoena-${p.id.slice(-4)}`;
  const status = p.status ?? 'NEW';
  const job = p.job ?? { job_title: 'Consultant', department: 'Sales', manager_id: MGR, manager_name: 'Pieter van Wyk', location: 'Cape Town', work_type: 'Full time' };
  return row({
    pk: pk(p.id, t), sk: 'PROFILE', kind: 'PROFILE', ...common(p.rowTenant ?? t, p.id), first_name: first, last_name: last,
    ...(p.preferred !== undefined ? { preferred_name: p.preferred } : {}), status, start_date: p.start ?? TODAY,
    ...job, ...(job['manager_id'] ? { mgr_key: `TENANT#${t}#MGR#${job['manager_id']}` } : {}),
    work_email: `${first.toLowerCase()}.${p.id.slice(-4)}@sunbird.example`, phone: '082 555 0147', personal_email: 'private.person@mail.example',
    date_of_birth: '1994-07-14', staff_number: 'SB-0042', address: '12 Long Street, Cape Town',
    employee_id: p.employee_id === null ? undefined : (p.employee_id ?? `emp-${p.id.slice(-6)}`), user_sub: `sub-of-${p.id.slice(-6)}`,
    list_key: `${status}#${last.toLowerCase()}#${first.toLowerCase()}`, version: p.version ?? 3, open_employment: 'EMP#2025-03-01',
    ...(p.dueAt === null ? {} : { due: 'DUE', due_at: due(p.dueAt ?? p.start ?? TODAY, pk(p.id, t), 'PROFILE') }),
    ...(p.extra ?? {}),
  });
}
/** A JOB line. dueAt: the date of its due key (none unless given). */
export function job(p: { id: string; tenant?: string; rowTenant?: string }, from: string, o: { seq?: number; to?: string; title?: string; dept?: string; manager?: string | null; managerName?: string; location?: string | null; workType?: string | null; reason?: string; dueAt?: string } = {}): Row {
  const t = p.tenant ?? A;
  const sk = `JOB#${from}#${o.seq ?? 1}`;
  return row({
    pk: pk(p.id, t), sk, kind: 'JOB', ...common(p.rowTenant ?? t, p.id), effective_from: from, effective_to: o.to,
    job_title: o.title ?? 'Consultant', department: o.dept ?? 'Sales',
    ...(o.manager === null ? {} : { manager_id: o.manager ?? MGR, manager_name: o.managerName ?? 'Pieter van Wyk' }),
    ...(o.location === null ? {} : { location: o.location ?? 'Cape Town' }), ...(o.workType === null ? {} : { work_type: o.workType ?? 'Full time' }),
    reason: o.reason ?? 'Promotion', ...(o.dueAt ? { due: 'DUE', due_at: due(o.dueAt, pk(p.id, t), sk) } : {}),
  });
}
/** An EMP item; dueAt: the date of its due key. */
export function emp(p: { id: string; tenant?: string }, start: string, o: { end?: string; dueAt?: string } = {}): Row {
  const t = p.tenant ?? A;
  const sk = `EMP#${start}`;
  return row({ pk: pk(p.id, t), sk, kind: 'EMP', ...common(t, p.id), start_date: start, source: 'hr', end_date: o.end, leave_reason: o.end ? 'Resigned' : undefined, ...(o.dueAt ? { due: 'DUE', due_at: due(o.dueAt, pk(p.id, t), sk) } : {}) });
}
/** An onboarding case row of the employees table (key employee_id). */
export const employee = (employee_id: string, tenant: string, stage: string): Row => row({ employee_id, tenant_id: tenant, stage, first_name: 'Case', last_name: 'Row', email: 'case.row@sunbird.example' });
/** A day `n` days after `day` (negative: before). */
export const shift = (day: string, n: number) => { const d = new Date(`${day}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

// ---------------------------------------------------------------- a run

export type Call = { service: string; op?: string; table?: string; input?: any; message?: string; at?: number; returned?: string[]; detailType?: string; detail?: any; failed?: boolean };
export type Run = {
  response: any; error?: { name?: string; message: string }; calls: Call[]; logs: string[]; dynamo: Call[]; tables: Record<string, Row[]>; tick: number; all: string; exit?: number | null; stdout?: string;
};
export type WorldOpts = {
  rows?: Row[]; employees?: Row[]; now?: string; msPerCall?: number; staleDue?: Row[]; pageRows?: number; fail?: unknown;
  clashBeforeTransact?: unknown; raceBeforeWrite?: unknown; tenants?: Row[]; sts?: { Account: string; Arn?: string }; extraTables?: Record<string, Row[]>;
};
const INDEXES = { due_dates: ['due', 'due_at'], by_manager: ['mgr_key', 'list_key'], by_company: ['tenant_id', 'list_key'], by_signin: ['user_sub', 'tenant_id'] };

function worldFile(w: WorldOpts, tables: Record<string, Row[]>): string {
  const dir = mkdtempSync(join(tmpdir(), 'nh-371-daily-'));
  const file = join(dir, 'world.json');
  writeFileSync(file, JSON.stringify({
    tables, indexes: INDEXES, secrets: {}, cognito: { users: [] }, postmark: { modes: [] }, now: w.now ?? NOW,
    ...(w.msPerCall ? { msPerCall: w.msPerCall } : {}), ...(w.staleDue ? { staleDue: w.staleDue } : {}), ...(w.pageRows ? { queryPageSize: w.pageRows } : {}),
    ...(w.fail ? { fail: w.fail } : {}), ...(w.clashBeforeTransact ? { clashBeforeTransact: w.clashBeforeTransact } : {}), ...(w.raceBeforeWrite ? { raceBeforeWrite: w.raceBeforeWrite } : {}),
    ...(w.sts ? { sts: w.sts } : {}),
  }));
  return file;
}
function parse(stdout: string, stderr: string, base: Partial<Run> = {}): Run {
  const all = `${stdout ?? ''}\n${stderr ?? ''}`;
  const line = (stdout ?? '').split('\n').find((l) => l.startsWith('@@TEN03@@'));
  if (!line) return { response: undefined, error: { name: 'NoResult', message: all.slice(-3000) }, calls: [], logs: [], dynamo: [], tables: {}, tick: 0, all, ...base };
  const out = JSON.parse(line.slice('@@TEN03@@'.length));
  const calls = (out.calls ?? []) as Call[];
  const logs = calls.filter((c) => c.service === 'log').map((c) => String(c.message ?? JSON.stringify(c)));
  return { response: out.response, error: out.error, calls, logs, dynamo: calls.filter((c) => c.service === 'dynamodb'), tables: out.tables ?? {}, tick: Number(out.tick ?? 0), all: [...logs, all.replace(line, '')].join('\n'), ...base };
}
function runHandler(handler: string, event: unknown, w: WorldOpts, tables: Record<string, Row[]>, env: Record<string, string>): Run {
  if (!existsSync(handler)) return { response: undefined, error: { name: 'NotBuilt', message: `${handler} does not exist yet (NH-371 step B builds it)` }, calls: [], logs: [], dynamo: [], tables: {}, tick: 0, all: '' };
  const file = worldFile(w, tables);
  const eventFile = join(file, '..', 'event.json');
  writeFileSync(eventFile, JSON.stringify(event));
  const r = spawnSync(process.execPath, ['--no-warnings', '--require', join(FAKE_AWS, 'cjs-hook.cjs'), '--import', join(FAKE_AWS, 'register.mjs'), join(FAKE_AWS, 'run.mjs'), handler, eventFile], {
    cwd: join(file, '..'), encoding: 'utf8', timeout: 170_000, maxBuffer: 512 * 1024 * 1024,
    env: { PATH: process.env['PATH'] ?? '', TEN03_WORLD: file, AWS_REGION: 'af-south-1', AWS_ACCESS_KEY_ID: 'nh371d-fake', AWS_SECRET_ACCESS_KEY: 'nh371d-fake', POWERTOOLS_DEV: 'false', POWERTOOLS_TRACE_ENABLED: 'false', ...env },
  });
  return parse(r.stdout ?? '', r.stderr ?? '');
}

/** The scheduled event EventBridge sends. A date planted in it must change nothing (D-371.21: no event.today). */
export const SCHEDULED = { version: '0', id: 'nh371d-event', 'detail-type': 'Scheduled Event', source: 'aws.events', account: '111122223333', time: NOW, region: 'af-south-1', resources: ['arn:aws:events:af-south-1:111122223333:rule/people-daily'], detail: {} };
/** One night of peopleDaily over `rows` (core-people) and `employees`. */
export function daily(w: WorldOpts = {}, event: unknown = SCHEDULED): Run {
  return runHandler(DAILY_HANDLER, event, w, { [TABLE]: w.rows ?? [], [EMPLOYEES]: w.employees ?? [], ...(w.extraTables ?? {}) }, { CORE_PEOPLE_TABLE: TABLE, EMPLOYEES_TABLE: EMPLOYEES });
}
/** One batch of the core-people stream through peopleChangeStream, with `rows` in the table. */
export function stream(records: unknown[], w: WorldOpts = {}): Run {
  return runHandler(STREAM_HANDLER, { Records: records }, w, { [TABLE]: w.rows ?? [] }, { EVENT_BUS_NAME: BUS, CORE_PEOPLE_TABLE: TABLE });
}
/** scripts/people/arm-due.mjs with `args`, on the dev table names, the account from w.sts (the SDK and the aws command line agree). */
export function armDue(args: string[], w: WorldOpts = {}): Run {
  const file = worldFile(w, { [DEV_CORE]: w.rows ?? [], [DEV_TENANTS]: w.tenants ?? [] });
  const out = join(file, '..', 'out.json');
  const r = spawnSync(process.execPath, ['--no-warnings', '--require', join(FAKE_AWS, 'cjs-hook.cjs'), '--import', join(FAKE_AWS, 'register.mjs'), join(FAKE_AWS, 'script-run.mjs'), ARM_SCRIPT, ...args], {
    cwd: REPO, encoding: 'utf8', timeout: 120_000, maxBuffer: 64 * 1024 * 1024,
    env: { PATH: `${join(FAKE_AWS, 'bin')}:${process.env['PATH'] ?? ''}`, TEN03_WORLD: file, TEN03_WORLD_OUT: out, AWS_REGION: 'af-south-1', AWS_ACCESS_KEY_ID: 'nh371d-fake', AWS_SECRET_ACCESS_KEY: 'nh371d-fake' },
  });
  const got = existsSync(out) ? JSON.parse(readFileSync(out, 'utf8')) : { tables: {}, calls: [] };
  const calls = (got.calls ?? []) as Call[];
  return { response: undefined, calls, logs: calls.filter((c) => c.service === 'log').map((c) => String(c.message)), dynamo: calls.filter((c) => c.service === 'dynamodb'), tables: got.tables ?? {}, tick: 0, all: `${r.stdout ?? ''}\n${r.stderr ?? ''}`, exit: r.status, stdout: r.stdout ?? '' };
}

// ---------------------------------------------------------------- reading a run

export const logObjects = (r: Run): Record<string, any>[] => r.logs.map((l) => { try { return JSON.parse(l); } catch { return { message: l }; } });
export const logsNamed = (r: Run, name: string) => logObjects(r).filter((l) => JSON.stringify(l).includes(name));
/** The counts of the one PEOPLE_DAILY_DONE line (undefined when there is not exactly one). */
export function counts(r: Run): Record<string, number> | undefined {
  const d = logsNamed(r, 'PEOPLE_DAILY_DONE');
  return d.length === 1 ? d[0] : undefined;
}
export const rowsOf = (r: Run, table = TABLE): Row[] => r.tables[table] ?? [];
export const itemOf = (r: Run | Row[], key: string, sk: string): Record<string, any> | undefined => {
  const rows = Array.isArray(r) ? r : rowsOf(r);
  return plainRow(rows.find((i) => i['pk']?.S === key && i['sk']?.S === sk));
};
export const writes = (r: Run) => r.dynamo.filter((c) => /^(PutItem|UpdateItem|DeleteItem|BatchWriteItem|TransactWriteItems)$/.test(String(c.op)));
/** Every key string TENANT#... named anywhere in a call's input. */
export function keysIn(c: Call): string[] {
  const out: string[] = [];
  const walk = (x: any) => { if (x && typeof x === 'object') for (const v of Object.values(x)) { if (typeof v === 'string' && /^TENANT#/.test(v)) out.push(v); else walk(v); } };
  walk(c.input);
  return out;
}
/** Each transaction a run sent, as the list of (pk, sk) of its items. */
export const transactionKeys = (r: Run): string[][] => r.dynamo.filter((c) => c.op === 'TransactWriteItems').map((c) => (c.input.TransactItems as any[]).map((x) => { const p = Object.values(x)[0] as any; const k = p.Item ?? p.Key; return `${k.pk?.S}|${k.sk?.S}`; }));
/** The table as a sorted text, to compare two moments. */
export const snapshot = (rows: Row[]) => rows.map((x) => JSON.stringify(Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))))).sort().join('\n');

// ---------------------------------------------------------------- stream records

let seq = 5000;
/** A DynamoDB stream record of the core-people table as Lambda receives it (NEW_AND_OLD_IMAGES). */
export function record(eventName: 'INSERT' | 'MODIFY' | 'REMOVE', newImage?: Row, oldImage?: Row, id?: string) {
  const n = ++seq;
  const img = newImage ?? oldImage!;
  return {
    eventID: id ?? `evt-371d-${n}`, eventName, eventSource: 'aws:dynamodb', awsRegion: 'af-south-1',
    dynamodb: {
      ApproximateCreationDateTime: 1765699200, Keys: { pk: img['pk'], sk: img['sk'] },
      ...(newImage ? { NewImage: newImage } : {}), ...(oldImage ? { OldImage: oldImage } : {}),
      SequenceNumber: `2${String(n).padStart(20, '0')}`, SizeBytes: 300, StreamViewType: 'NEW_AND_OLD_IMAGES',
    },
    eventSourceARN: `arn:aws:dynamodb:af-south-1:111122223333:table/${TABLE}/stream/2026-12-11T00:00:00.000`,
  };
}
/** A copy of a row with attributes set (undefined removes). */
export function withAttrs(r: Row, set: Record<string, unknown>): Row {
  const out: Row = { ...r };
  for (const [k, v] of Object.entries(set)) { if (v === undefined) delete out[k]; else out[k] = av(v); }
  return out;
}
