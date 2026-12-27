import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { REPO, A, B, L, TABLE, TABLE_PROD, TENANTS, TENANTS_PROD, DEV_ACCOUNT, PROD_ACCOUNT, POST_AUTH_FILE, NOW_OLD, SUB, av, member, employee, tables, signInEvent, postAuthSettings, postAuthProdSettings, coreCalls, coreOps, rowsOf, profileOf, logsNamed, linkStepLogs, linkModule, unmarshall, type AV, type Call, type Row, type Run, type Tables, type WorldExtra } from '../nh-368/world';

/**
 * NH-449 (ER-16 follow-up) step B: the sign-in trigger's second way to find a person (by work email, for a person with no usable `employees`
 * row) and the back-fill script scripts/people/add-email-keys.mjs, as the tests use them. Companies, sign-ins and the older people come from
 * ../nh-368/world; the trigger and the script run here, once per call, in a fresh Node process against ./fake-aws (nh-449's copy plus the
 * by_work_email index as infra/core-people.tf declares it: KEYS_ONLY and sparse). Nothing reaches AWS, Cognito, Postmark or any AI.
 * Every person, address and number here is invented.
 */
export { REPO, A, B, L, TABLE, TABLE_PROD, TENANTS, TENANTS_PROD, DEV_ACCOUNT, PROD_ACCOUNT, NOW_OLD, SUB, av, member, employee, tables, signInEvent, postAuthSettings, postAuthProdSettings, coreCalls, coreOps, rowsOf, profileOf, logsNamed, linkStepLogs, linkModule, unmarshall };
export type { AV, Call, Row, Run, Tables };
export const ITEMS_FILE = join(REPO, 'lambda', 'shared', 'people-items.mjs');
export const EVENTS_FILE = join(REPO, 'lambda', 'shared', 'people-events.mjs');
export const SCRIPT_FILE = join(REPO, 'scripts', 'people', 'add-email-keys.mjs');
const FAKE_AWS = join(__dirname, 'fake-aws');
/** The indexes of core-people the trigger and the script read: a row is in an index only when it carries all of that index's keys. */
export const INDEXES = { by_signin: ['user_sub', 'tenant_id'], by_work_email: ['email_key'], by_company: ['tenant_id', 'list_key'] };

/** The address of the uploaded manager, as HR typed it and as the login holds it. No log line and no script output may show any of these. */
export const MAIL = 'hana.uploaded@planted-link.example';
export const MAIL_TYPED = 'Hana.Uploaded@Planted-Link.example';
export const PLANTED = { first: 'Hanaplanted', last: 'Uploadedplanted', phone: '082 555 0449' };
const id = (n: string) => `0190f0e0-4492-4000-8000-${n.padStart(12, '0')}`;
export const P = { hana: id('a1'), twin: id('a2'), other: id('a3'), extra: id('a4'), bHana: id('b1'), bOther: id('b2') };
export const KEY = (t: string, mail = MAIL) => `TENANT#${t}#EMAIL#${mail}`;
type Over = Record<string, any>;

/** A person as Upload staff writes them: no employee_id, no user_sub, no `employees` row; every index key of the item. */
export function uploaded(t: string, pid: string, over: Over = {}): Row {
  const status = String(over['status'] ?? 'ACTIVE');
  return av({
    pk: `TENANT#${t}#PERSON#${pid}`, sk: 'PROFILE', tenant_id: t, kind: 'PROFILE', person_id: pid, origin: 'upload', changed_by: 'sub-hr-uploader', changed_at: NOW_OLD, upload_id: 'upl-449',
    first_name: PLANTED.first, last_name: PLANTED.last, status, start_date: '2025-03-01', work_email: MAIL, email_key: KEY(t), phone: PLANTED.phone, job_title: 'Depot Manager', version: 4,
    list_key: `${status}#${PLANTED.last.toLowerCase()}#${PLANTED.first.toLowerCase()}`, ...over,
  });
}
/** The person's other items: none may ever change, and none carries email_key. */
export const itemsBeside = (t: string, pid: string): Row[] => [
  av({ pk: `TENANT#${t}#PERSON#${pid}`, sk: 'EMP#2025-03-01', kind: 'EMP', tenant_id: t, person_id: pid, start_date: '2025-03-01', changed_at: NOW_OLD }),
  av({ pk: `TENANT#${t}#PERSON#${pid}`, sk: 'JOB#2025-03-01#1', kind: 'JOB', tenant_id: t, person_id: pid, effective_from: '2025-03-01', changed_at: NOW_OLD }),
];
export const TF_ROW = (mail = MAIL): Row => av({ PK: 'USER#tf-user-449', SK: 'PROFILE', userId: 'tf-user-449', GSI1PK: `EMAIL#${mail}`, lastLoginAt: NOW_OLD });
/** Hana of company A: a sign-in and a member row, an uploaded PROFILE, no `employees` row; a TalentFlow row of the same address (the tracking after the step). */
export function hanaWorld(core: Row[] = [uploaded(A, P.hana)], over: { employees?: Row[]; tenants?: Row[] } = {}): Tables {
  return tables({ employees: over.employees ?? [], tenants: over.tenants ?? [member(SUB.thandi, A)], core: [...core, ...itemsBeside(A, P.hana)], tf: [TF_ROW()] });
}
/** Hana's sign-in: the login's own spelling of the address has capitals, as people type it. */
export const hana = (o: { verified?: string | boolean | null; email?: string; sub?: string } = {}) => signInEvent(o.sub ?? SUB.thandi, o.email ?? MAIL_TYPED, o.verified === undefined ? 'true' : o.verified);
export const trackedTf = (r: Run) => (r.tables['talent-flow-users'] ?? []).some((x) => x['lastLoginAt']?.S !== undefined && x['lastLoginAt']!.S !== NOW_OLD);

export type Extra = Omit<WorldExtra, 'coreFaults'> & { coreFaults?: { op: string; index?: string; name?: string; delay?: number; hang?: boolean }[] };
/** Runs the real trigger once in a fresh process, with by_work_email there. */
export function signIn(event: unknown, t: Tables, extra: Extra = {}, env: Record<string, string> = postAuthSettings()): Run {
  const dir = mkdtempSync(join(tmpdir(), 'nh-449-link-'));
  const worldFile = join(dir, 'world.json');
  const eventFile = join(dir, 'event.json');
  writeFileSync(worldFile, JSON.stringify({ indexes: INDEXES, secrets: {}, cognito: { users: [] }, tables: structuredClone(t), ...structuredClone(extra) }));
  writeFileSync(eventFile, JSON.stringify(event));
  const r = spawnSync(process.execPath, ['--no-warnings', '--require', join(FAKE_AWS, 'cjs-hook.cjs'), '--import', join(FAKE_AWS, 'register.mjs'), join(FAKE_AWS, 'run.mjs'), POST_AUTH_FILE, eventFile], {
    cwd: dir, encoding: 'utf8', timeout: 60_000, maxBuffer: 64 * 1024 * 1024,
    env: { PATH: process.env['PATH'] ?? '', TEN03_WORLD: worldFile, AWS_REGION: 'af-south-1', AWS_ACCESS_KEY_ID: 'nh449-fake', AWS_SECRET_ACCESS_KEY: 'nh449-fake', POWERTOOLS_DEV: 'false', POWERTOOLS_TRACE_ENABLED: 'false', ...env },
  });
  const all = `${r.stdout ?? ''}\n${r.stderr ?? ''}`;
  const line = (r.stdout ?? '').split('\n').find((l) => l.startsWith('@@TEN03@@'));
  if (!line) return { response: undefined, error: { name: 'NoResult', message: all.slice(-2000) }, calls: [], tables: t, logs: [], elapsedMs: NaN, all };
  const out = JSON.parse(line.slice('@@TEN03@@'.length));
  const calls = (out.calls ?? []) as Call[];
  return { response: out.response, error: out.error, calls, tables: out.tables, logs: calls.filter((c) => c.service === 'log'), elapsedMs: Number(out.elapsedMs), all: [JSON.stringify(calls), all.replace(line, '')].join('\n') };
}

// ---------------------------------------------------------------- reading a run

/** The by_work_email lookups of a run (asked, also when they failed). */
export const emailLookups = (r: Run) => coreCalls(r).filter((c) => c.op === 'Query' && c.input?.IndexName === 'by_work_email');
const WRITES = /^(PutItem|UpdateItem|DeleteItem|BatchWriteItem|TransactWriteItems)$/;
export const coreWrites = (r: Run) => coreCalls(r).filter((c) => WRITES.test(c.op ?? ''));
export const coreText = (t: Tables, table = TABLE) => JSON.stringify(t[table] ?? []);
/** The PERSON_LINK_* lines as "NAME reason" (or "NAME" when the line has no reason), in order. */
export const linkLines = (r: Run) => r.logs.filter((l) => /^PERSON_LINK/.test(String(l.message ?? ''))).map((l) => {
  const reason = /"reason":"([^"]+)"/.exec(JSON.stringify(l.extra ?? {}))?.[1];
  return `${l.message}${reason ? ` ${reason}` : ''}`;
});
export const extraOf = (l: Call | undefined) => JSON.stringify(l?.extra ?? {});

// ---------------------------------------------------------------- modules of the repository

export type Mod = Record<string, any>;
export const load = async (file: string): Promise<Mod> => import(pathToFileURL(file).href);

// ---------------------------------------------------------------- the back-fill script

export type Sts = { Account: string; Arn: string };
export const sts = (Account: string): Sts => ({ Account, Arn: `arn:aws:sts::${Account}:assumed-role/nh449/nh449` });
export type Out = { code: number; stdout: string; stderr: string; tables: Tables; calls: Call[]; dynamo: Call[]; writes: Call[]; all: string };
/** Runs add-email-keys.mjs once. */
export function addKeys(args: string[], world: { tables: Tables; sts?: Sts; stsFails?: boolean; queryPageSize?: number; pageSize?: number; raceBeforeWrite?: unknown; coreFaults?: unknown }): Out {
  const dir = mkdtempSync(join(tmpdir(), 'nh-449-keys-'));
  const worldFile = join(dir, 'world.json');
  writeFileSync(worldFile, JSON.stringify({ indexes: INDEXES, secrets: {}, cognito: { users: [] }, ...structuredClone(world) }));
  let code = 0; let stdout = ''; let stderr = '';
  try {
    stdout = execFileSync(process.execPath, ['--no-warnings', '--require', join(FAKE_AWS, 'cjs-hook.cjs'), '--import', join(FAKE_AWS, 'register.mjs'), join(FAKE_AWS, 'script-run.mjs'), SCRIPT_FILE, ...args], {
      cwd: dir, encoding: 'utf8', timeout: 120_000, maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'],
      env: { PATH: `${join(FAKE_AWS, 'bin')}:${process.env['PATH'] ?? ''}`, TEN03_WORLD: worldFile, TEN03_WORLD_OUT: join(dir, 'after.json'), AWS_REGION: 'af-south-1', AWS_ACCESS_KEY_ID: 'nh449-fake', AWS_SECRET_ACCESS_KEY: 'nh449-fake' },
    });
  } catch (e: any) { code = e.status ?? 1; stdout = String(e.stdout ?? ''); stderr = String(e.stderr ?? ''); }
  const after = existsSync(join(dir, 'after.json')) ? JSON.parse(readFileSync(join(dir, 'after.json'), 'utf8')) : { tables: world.tables, calls: [] };
  const calls = (after.calls ?? []) as Call[];
  const dynamo = calls.filter((c) => c.service === 'dynamodb');
  return { code, stdout, stderr, tables: after.tables as Tables, calls, dynamo, writes: dynamo.filter((c) => WRITES.test(c.op ?? '')), all: [stdout, stderr, ...calls.filter((c) => c.service === 'log').map((c) => JSON.stringify(c))].join('\n') };
}
/** The script's "<label>: <number>" lines. Any other line it printed is in `other`. */
export function countsOf(out: string): { counts: Record<string, number>; other: string[] } {
  const counts: Record<string, number> = {}; const other: string[] = [];
  for (const l of out.split('\n').map((x) => x.trim()).filter(Boolean)) { const m = /^([a-z_]+): (\d+)$/.exec(l); if (m) counts[m[1]!] = Number(m[2]); else other.push(l); }
  return { counts, other };
}
/** Old people of two companies: no key, a right key, a wrong key, a key with no address, no address, and a SECURE item (never a person). */
export function oldPeople(): Tables {
  const none = { email_key: undefined };
  const core = [
    uploaded(A, P.hana, { ...none, work_email: MAIL_TYPED }), // no key yet, typed with capitals
    uploaded(A, P.twin, { work_email: 'right@planted-link.example', email_key: KEY(A, 'right@planted-link.example'), status: 'LEFT' }),
    uploaded(A, P.other, { work_email: 'moved@planted-link.example', email_key: KEY(A, 'before@planted-link.example') }),
    uploaded(A, P.extra, { work_email: undefined, email_key: KEY(A, 'gone@planted-link.example') }),
    uploaded(A, id('a5'), { work_email: undefined, ...none }),
    uploaded(B, P.bHana, { ...none }),
    av({ pk: `TENANT#${A}#PERSON#${P.hana}`, sk: 'SECURE', kind: 'SECURE', tenant_id: A, person_id: P.hana, list_key: 'ACTIVE#x', work_email: MAIL }),
  ];
  return tables({ core, coreProd: structuredClone(core), tenants: [av({ pk: `TENANT#${A}`, sk: 'PROFILE', tenant_id: A }), av({ pk: `TENANT#${B}`, sk: 'PROFILE', tenant_id: B }), member(SUB.thandi, A)], tenantsProd: [av({ pk: `TENANT#${A}`, sk: 'PROFILE', tenant_id: A }), av({ pk: `TENANT#${B}`, sk: 'PROFILE', tenant_id: B })] });
}
export const keyOfPerson = (t: Tables, tenant: string, pid: string, table = TABLE) => profileOf(t, tenant, pid, table)?.['email_key'];
