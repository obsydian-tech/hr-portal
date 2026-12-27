import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { REPO } from '../infra-harness';
import { lambdaNamed, settingsOf } from '../rec-04/iam';
import { plain, unmarshall } from '../nh-365/store';

/**
 * NH-368 (ER-04): the sign-in trigger (lambda/cognitoPostAuth), the link rule (lambda/shared/people-link.mjs) and the back-fill script
 * (scripts/people/link-signins-to-record.mjs) as the tests use them, with fixed companies, sign-ins, people and planted values.
 * The trigger and the script run in a fresh Node process against ./fake-aws (nh-366's copy: a core-people table that refuses what DynamoDB
 * refuses and evaluates every condition, plus calls that fail, answer slowly or never answer and honour the abort signal, and a context whose
 * clock can be set). Nothing reaches AWS, Cognito, Postmark or any AI.
 */
export { REPO, plain, unmarshall };
export const POST_AUTH_FILE = join(REPO, 'lambda', 'cognitoPostAuth', 'index.mjs');
export const LINK_FILE = join(REPO, 'lambda', 'shared', 'people-link.mjs');
export const EVENTS_FILE = join(REPO, 'lambda', 'shared', 'people-events.mjs');
export const SCRIPT_FILE = join(REPO, 'scripts', 'people', 'link-signins-to-record.mjs');
export const EXPRESSION_FILE = join(__dirname, 'fake-aws', 'expression.mjs');
export const TABLE = 'naleko-people-dev-core-people';
export const TABLE_PROD = 'naleko-people-prod-core-people';
export const TENANTS = 'naleko-people-dev-tenants';
export const TENANTS_PROD = 'naleko-people-prod-tenants';
export const DEV_ACCOUNT = '424556617428';
export const PROD_ACCOUNT = '937137806477';
const FAKE_AWS = join(__dirname, 'fake-aws');

export const A = 'ten_aaaaaaaaaaaaaaaaaaaaaaaaaa';
export const B = 'ten_bbbbbbbbbbbbbbbbbbbbbbbbbb';
export const L = 'ten_llllllllllllllllllllllllll';

export type AV = Record<string, any>;
export type Row = Record<string, AV>;
export type Tables = Record<string, Row[]>;
type Plain = string | number | boolean | null | undefined | Plain[] | { [k: string]: Plain };

/** A row as DynamoDB stores it, from plain values. */
export function av(values: Record<string, Plain>): Row {
  const one = (v: Plain): AV => v === null ? { NULL: true } : typeof v === 'string' ? { S: v } : typeof v === 'number' ? { N: String(v) } : typeof v === 'boolean' ? { BOOL: v }
    : Array.isArray(v) ? { L: v.map(one) } : { M: Object.fromEntries(Object.entries(v as Record<string, Plain>).filter(([, x]) => x !== undefined).map(([k, x]) => [k, one(x)])) };
  const out: Row = {};
  for (const [k, x] of Object.entries(values)) if (x !== undefined) out[k] = one(x);
  return out;
}

// ---------------------------------------------------------------- planted values and fixed people

/** Values that may never reach a log line the link step writes, nor the script's output (AC-6, AC-8). */
export const SECRET = {
  email: 'thandi.link@sunbird-planted.example', emailCaps: 'Thandi.Link@Sunbird-Planted.example', first: 'Thandiwe', last: 'Plantedlinkname',
  phone: '082 555 0168', last4: '6631', idCt: 'Uk9XSURDSVBIRVJMSU5LMDA=',
};
/** Sign-in ids (Cognito subs). */
export const SUB = {
  thandi: '0a1b2c3d-1111-4c4c-8d8d-00000000a001', other: '0a1b2c3d-2222-4c4c-8d8d-00000000a002', hr: '0a1b2c3d-3333-4c4c-8d8d-00000000a003',
  bee: '0a1b2c3d-4444-4c4c-8d8d-00000000b001', both: '0a1b2c3d-5555-4c4c-8d8d-00000000ab01', legacy: '0a1b2c3d-6666-4c4c-8d8d-00000000c001',
};
const id = (n: string) => `0190f0e0-3680-4000-8000-${n.padStart(12, '0')}`;
export const E = { thandi: id('a1'), bee: id('b1'), legacy: id('c1'), twin1: id('d1'), twin2: id('d2'), other: id('e1') };
export const NOW_OLD = '2026-11-20T08:00:00.000Z';

/** An employees row (plain fields; tenant_id may be left out for a legacy row). */
export function employee(eid: string, over: Record<string, Plain> = {}): Row {
  return av({ employee_id: eid, first_name: SECRET.first, last_name: SECRET.last, email: SECRET.email, phone: SECRET.phone, stage: 'INVITED', step: 'DOCUMENTS', id_number_last4: SECRET.last4, tenant_id: A, created_at: NOW_OLD, ...over });
}
/** A Member row: this sign-in belongs to this company. */
export const member = (sub: string, tenant: string): Row => av({ pk: `USER#${sub}`, sk: `TENANT#${tenant}`, tenant_id: tenant, created_at: NOW_OLD });

/** The PROFILE item NH-366's copy writes (origin migration), with every index key and a planted phone and name. */
export function profile(tenant: string, pid: string, over: Record<string, Plain> = {}): Row {
  return av({
    pk: `TENANT#${tenant}#PERSON#${pid}`, sk: 'PROFILE', tenant_id: tenant, kind: 'PROFILE', person_id: pid, origin: 'migration', changed_by: 'migration:copy-employees', changed_at: NOW_OLD,
    first_name: SECRET.first, last_name: SECRET.last, status: 'NEW', start_date: '2099-01-05', work_email: SECRET.email, phone: SECRET.phone, employee_id: pid,
    job_title: 'Baker', department: 'Kitchen', manager_id: 'mgr-7', manager_name: 'Lindiwe Mokoena', version: 3, list_key: `NEW#${SECRET.last.toLowerCase()}#${SECRET.first.toLowerCase()}`,
    mgr_key: `TENANT#${tenant}#MGR#mgr-7`, due: 'DUE', due_at: `2099-01-05#TENANT#${tenant}#PERSON#${pid}#PROFILE`, open_employment: 'EMP#2099-01-05', ...over,
  });
}
/** The other items of a person (they must never be touched). */
export function otherItems(tenant: string, pid: string): Row[] {
  const pk = `TENANT#${tenant}#PERSON#${pid}`;
  const common = { pk, tenant_id: tenant, person_id: pid, origin: 'migration', changed_by: 'migration:copy-employees', changed_at: NOW_OLD };
  return [
    av({ ...common, sk: 'SECURE', kind: 'SECURE', id_number: { ct: SECRET.idCt, last4: SECRET.last4 } }),
    av({ ...common, sk: 'EMP#2099-01-05', kind: 'EMP', start_date: '2099-01-05', source: 'HR' }),
    av({ ...common, sk: 'JOB#2099-01-05#1', kind: 'JOB', effective_from: '2099-01-05', seq: '1', job_title: 'Baker' }),
  ];
}

/** The tables of the trigger's world: the employees table, the company list, TalentFlow's users and both core-people tables. */
export function tables(over: Partial<Record<'employees' | 'tenants' | 'core' | 'tf' | 'coreProd' | 'tenantsProd', Row[]>> = {}): Tables {
  return {
    employees: over.employees ?? [],
    [TENANTS]: over.tenants ?? [],
    [TENANTS_PROD]: over.tenantsProd ?? [],
    'talent-flow-users': over.tf ?? [],
    [TABLE]: over.core ?? [],
    [TABLE_PROD]: over.coreProd ?? [],
  };
}
/** Thandi of company A: invited, a Member row, a PROFILE copied by NH-366 (no user_sub), the other items, a TalentFlow user row of the same address. */
export function thandiWorld(o: { row?: Record<string, Plain>; prof?: Record<string, Plain> | null; tf?: boolean } = {}): Tables {
  return tables({
    employees: [employee(E.thandi, o.row ?? {})],
    tenants: [member(SUB.thandi, A), member(SUB.hr, A)],
    core: [...(o.prof === null ? [] : [profile(A, E.thandi, o.prof ?? {})]), ...otherItems(A, E.thandi)],
    tf: o.tf === false ? [] : [av({ PK: 'USER#tf-user-1', SK: 'PROFILE', userId: 'tf-user-1', GSI1PK: `EMAIL#${SECRET.email}`, lastLoginAt: NOW_OLD })],
  });
}

/** A Cognito PostAuthentication event for a sign-in (userName is the address, as this pool does). verified null leaves email_verified out. */
export function signInEvent(sub: string, email: string, verified: string | boolean | null = 'true', extra: Record<string, unknown> = {}) {
  const userAttributes: Record<string, unknown> = { sub, email, 'cognito:user_status': 'CONFIRMED' };
  if (verified !== null) userAttributes['email_verified'] = verified;
  return {
    version: '1', region: 'af-south-1', userPoolId: 'af-south-1_Nh368Fake', userName: email, triggerSource: 'PostAuthentication_Authentication',
    callerContext: { awsSdkVersion: 'aws-sdk-unknown-unknown', clientId: 'nh368client' },
    request: { userAttributes, newDeviceUsed: false }, response: {}, ...extra,
  };
}

// ---------------------------------------------------------------- running the trigger

export type Call = { service: string; op?: string; table?: string; input?: any; level?: string; message?: string; extra?: any; fault?: string };
export type Run = { response: any; error?: { name?: string; message: string }; calls: Call[]; tables: Tables; logs: Call[]; elapsedMs: number; all: string };

const SETTING_VALUES: Record<string, string> = {
  LEGACY_TENANT_ID: '', TENANTS_TABLE: TENANTS, EMPLOYEES_TABLE: 'employees', TALENT_FLOW_USERS_TABLE: 'talent-flow-users', CORE_PEOPLE_TABLE: TABLE,
};
/** The settings cognitoPostAuth has in infra/lambdas.tf, with test values. A setting the test has no value for is a setup error. */
export function postAuthSettings(): Record<string, string> {
  const found = lambdaNamed('cognitoPostAuth')[0];
  if (!found) throw new Error('no cognitoPostAuth in infra/');
  const out: Record<string, string> = {};
  for (const name of settingsOf(found.block).keys()) {
    if (!(name in SETTING_VALUES)) throw new Error(`test setup: cognitoPostAuth has a setting ${name} that this test has no value for`);
    out[name] = SETTING_VALUES[name]!;
  }
  return out;
}
/** The same function on prod settings: every table name the prod one (the code must take the core-people table from its setting). */
export function postAuthProdSettings(): Record<string, string> {
  const s = postAuthSettings();
  return { ...s, ...(s['TENANTS_TABLE'] ? { TENANTS_TABLE: TENANTS_PROD } : {}), ...(s['CORE_PEOPLE_TABLE'] ? { CORE_PEOPLE_TABLE: TABLE_PROD } : {}) };
}

export type WorldExtra = { coreFaults?: { op: string; name?: string; delay?: number; hang?: boolean }[]; bySigninEmpty?: boolean; context?: 'none' | { remaining: number }; raceBeforeWrite?: unknown; fail?: unknown };

/** Runs the real trigger once in a fresh process. */
export function postAuth(event: unknown, t: Tables, extra: WorldExtra = {}, env: Record<string, string> = postAuthSettings()): Run {
  const dir = mkdtempSync(join(tmpdir(), 'nh-368-lambda-'));
  const worldFile = join(dir, 'world.json');
  const eventFile = join(dir, 'event.json');
  writeFileSync(worldFile, JSON.stringify({ indexes: { by_signin: ['user_sub', 'tenant_id'], by_work_email: ['email_key'] /* child lock nh-368.2: NH-449 step B's index */ }, secrets: {}, cognito: { users: [] }, tables: structuredClone(t), ...structuredClone(extra) }));
  writeFileSync(eventFile, JSON.stringify(event));
  const r = spawnSync(process.execPath, ['--no-warnings', '--require', join(FAKE_AWS, 'cjs-hook.cjs'), '--import', join(FAKE_AWS, 'register.mjs'), join(FAKE_AWS, 'run.mjs'), POST_AUTH_FILE, eventFile], {
    cwd: dir, encoding: 'utf8', timeout: 60_000, maxBuffer: 64 * 1024 * 1024,
    env: { PATH: process.env['PATH'] ?? '', TEN03_WORLD: worldFile, AWS_REGION: 'af-south-1', AWS_ACCESS_KEY_ID: 'nh368-fake', AWS_SECRET_ACCESS_KEY: 'nh368-fake', POWERTOOLS_DEV: 'false', POWERTOOLS_TRACE_ENABLED: 'false', ...env },
  });
  const all = `${r.stdout ?? ''}\n${r.stderr ?? ''}`;
  const line = (r.stdout ?? '').split('\n').find((l) => l.startsWith('@@TEN03@@'));
  if (!line) return { response: undefined, error: { name: 'NoResult', message: all.slice(-2000) }, calls: [], tables: t, logs: [], elapsedMs: NaN, all };
  const out = JSON.parse(line.slice('@@TEN03@@'.length));
  const calls = (out.calls ?? []) as Call[];
  return { response: out.response, error: out.error, calls, tables: out.tables, logs: calls.filter((c) => c.service === 'log'), elapsedMs: Number(out.elapsedMs), all: [JSON.stringify(calls), all.replace(line, '')].join('\n') };
}

// ---------------------------------------------------------------- reading a run

export const isCore = (c: Call) => (c.service === 'dynamodb' || c.service === 'dynamodb-wait') && /^naleko-people-(dev|prod)-core-people$/.test(c.table ?? '');
export const coreCalls = (r: Run) => r.calls.filter((c) => c.service === 'dynamodb' && isCore(c));
export const coreOps = (r: Run) => coreCalls(r).map((c) => c.op);
export const rowsOf = (t: Tables, table = TABLE) => (t[table] ?? []).map((x) => unmarshall(x as any));
export const profileOf = (t: Tables, tenant: string, pid: string, table = TABLE) => rowsOf(t, table).find((i) => i['pk'] === `TENANT#${tenant}#PERSON#${pid}` && i['sk'] === 'PROFILE');
export const employeeOf = (t: Tables, eid: string) => (t['employees'] ?? []).map((x) => unmarshall(x as any)).find((r) => r['employee_id'] === eid);
/** Log lines whose message names this word (PERSON_LINK_FAILED, ...). */
export const logsNamed = (r: Run, word: string) => r.logs.filter((l) => String(l.message ?? '').includes(word));
/** Every log line the link step wrote: the PERSON_LINK_* lines, and every line from the first core-people call on. */
export function linkStepLogs(r: Run): Call[] {
  const first = r.calls.findIndex((c) => isCore(c));
  return r.calls.filter((c, i) => c.service === 'log' && (/PERSON_LINK/.test(String(c.message ?? '')) || (first >= 0 && i > first)));
}
export const squash = (s: unknown) => String(s ?? '').replace(/\s+/g, ' ').trim();

// ---------------------------------------------------------------- the module

export type Mod = Record<string, any>;
let linkMod: Mod | undefined;
/** The link module, or a stand-in whose every export throws "not built" when the file does not exist yet. */
export async function linkModule(): Promise<Mod> {
  if (!linkMod) linkMod = existsSync(LINK_FILE) ? await import(pathToFileURL(LINK_FILE).href) : new Proxy({}, { get: (_t, k) => (typeof k === 'string' && k !== 'then' ? () => { throw new Error('lambda/shared/people-link.mjs does not exist yet (NH-368 builds it)'); } : undefined) });
  return linkMod!;
}
let expr: Mod | undefined;
/** The fake's own condition reader (AttributeValue form), to judge a key or condition expression by what it matches. */
export async function expression(): Promise<Mod> { return (expr ??= await import(pathToFileURL(EXPRESSION_FILE).href)); }

// ---------------------------------------------------------------- the back-fill script

export type Sts = { Account: string; Arn: string };
export const sts = (Account: string): Sts => ({ Account, Arn: `arn:aws:sts::${Account}:assumed-role/nh368/nh368` });
export type Out = { code: number; stdout: string; stderr: string; tables: Tables; calls: Call[]; writes: Call[]; all: string };
const WRITE = /^(PutItem|UpdateItem|DeleteItem|BatchWriteItem|TransactWriteItems)$/;

/** Runs the back-fill script once. */
export function runScript(args: string[], world: { tables: Tables; sts?: Sts; stsFails?: boolean; pageSize?: number }, env: Record<string, string> = {}): Out {
  const dir = mkdtempSync(join(tmpdir(), 'nh-368-script-'));
  const worldFile = join(dir, 'world.json');
  writeFileSync(worldFile, JSON.stringify({ indexes: { by_signin: ['user_sub', 'tenant_id'] }, secrets: {}, pageSize: 3, cognito: { users: [] }, ...structuredClone(world) }));
  let code = 0; let stdout = ''; let stderr = '';
  try {
    stdout = execFileSync(process.execPath, ['--no-warnings', '--require', join(FAKE_AWS, 'cjs-hook.cjs'), '--import', join(FAKE_AWS, 'register.mjs'), join(FAKE_AWS, 'script-run.mjs'), SCRIPT_FILE, ...args], {
      cwd: dir, encoding: 'utf8', timeout: 120_000, maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'],
      env: { PATH: `${join(FAKE_AWS, 'bin')}:${process.env['PATH'] ?? ''}`, TEN03_WORLD: worldFile, TEN03_WORLD_OUT: join(dir, 'after.json'), AWS_REGION: 'af-south-1', AWS_ACCESS_KEY_ID: 'nh368-fake', AWS_SECRET_ACCESS_KEY: 'nh368-fake', ...env },
    });
  } catch (e: any) { code = e.status ?? 1; stdout = String(e.stdout ?? ''); stderr = String(e.stderr ?? ''); }
  const after = existsSync(join(dir, 'after.json')) ? JSON.parse(readFileSync(join(dir, 'after.json'), 'utf8')) : { tables: world.tables, calls: [] };
  const calls = (after.calls ?? []) as Call[];
  const logs = calls.filter((c) => c.service === 'log').map((c) => JSON.stringify(c));
  return { code, stdout, stderr, tables: after.tables as Tables, calls, writes: calls.filter((c) => c.service === 'dynamodb' && WRITE.test(c.op ?? '')), all: [stdout, stderr, ...logs].join('\n') };
}
/** Count lines of the script's output: "<label>: <number>" (label of letters, digits, spaces and underscores), lower-cased label -> number. */
export function countsOf(out: string): Record<string, number> {
  const m: Record<string, number> = {};
  for (const line of out.split('\n')) {
    const x = /^\s*([A-Za-z][A-Za-z0-9 _]*?)\s*:\s*(\d+)\s*$/.exec(line);
    if (x) m[x[1]!.toLowerCase().replace(/ /g, '_')] = (m[x[1]!.toLowerCase().replace(/ /g, '_')] ?? 0) + Number(x[2]);
  }
  return m;
}
