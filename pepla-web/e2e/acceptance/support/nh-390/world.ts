import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPO } from '../infra-harness';
import { httpEvent } from '../ten-02/lambda-harness';

/**
 * NH-390 (MT-04, step A): creating a company. Each run is the real createCompany / lookupInvite / redeemInvite handler, or the real guided
 * script, once, in a fresh Node process, against ./fake-aws (nh-388's fake with a few marked additions: AdminDeleteUser, the sub as a username,
 * a Lambda client that runs the real createCompany for the script). Nothing reaches AWS, Postmark or any AI. The world is plain data, so one
 * run's result (tables and sign-in pool) is the next run's start: create, then send, then look up the link, then use it.
 * Spec: onboarding-cards/specs/NH-390.md step A. Contract the tests pin: cards/nh-390.md.
 */
export const FAKE_AWS = join(__dirname, 'fake-aws');
export const POOL = 'af-south-1_Nh390Fake';
export const TENANTS = 'naleko-people-dev-tenants';
export const INVITES = 'employee_invites';
export const A = 'ten_aaaaaaaaaaaaaaaaaaaaaaaaaa';
export const B = 'ten_bbbbbbbbbbbbbbbbbbbbbbbbbb';
export const CARD = { A: 'Kestrel Freight (Pty) Ltd', B: 'Umoya Water Co' } as const;
export const APP_URL = 'https://app.nh390.example';
export const TEST_MAILBOX = 'company-admin-test@blackhole.postmarkapp.com';
export const OPERATOR = 'arn:aws:sts::424556617428:assumed-role/nh390-operator/nh390-test';
export const NOW = '2026-12-14T08:00:00.000Z';
export const GROUPS = ['admin', 'hr_staff', 'employee', 'manager', 'it_specialist', 'e2e-robots', 'perm-recruitment', 'naleko-onboarding-hr', 'naleko-talentflow-hr'];
export const FN_FILE = join(REPO, 'lambda', 'createCompany', 'index.mjs');
export const FILE = {
  createCompany: FN_FILE,
  lookupInvite: join(REPO, 'lambda', 'lookupInvite', 'index.mjs'),
  redeemInvite: join(REPO, 'lambda', 'redeemInvite', 'index.mjs'),
  script: join(REPO, 'scripts', 'tenancy', 'create-company.mjs'),
} as const;

export const ADMIN_EMAIL = 'john.doe@mokoena-test.example';
export const NEW_COMPANY = { name: 'Mokoena Logistics', country: 'ZA', firstName: 'John', lastName: 'Doe', email: ADMIN_EMAIL, createdBy: OPERATOR };

type AV = Record<string, any>;
export type Row = Record<string, AV>;
export type Tables = Record<string, Row[]>;
export type User = { username: string; sub?: string; enabled?: boolean; attributes: Record<string, string>; groups: string[]; status?: string; password?: string; created?: string };
export type Cognito = { users: User[]; groups?: string[]; seq?: number };
export type World = { tables: Tables; cognito: Cognito };
export type Call = { service: string; op?: string; input?: any; level?: string; message?: any; fn?: string; payload?: any; table?: string };
export type Run = { response: any; error?: { name?: string; message: string }; calls: Call[]; logs: string[]; tables: Tables; cognito: Cognito; mail: any[]; all: string; status?: number; body?: any; raw: string };

const s = (v: string) => ({ S: v });
export const hashOf = (t: string) => createHash('sha256').update(t, 'utf8').digest('hex');
/** A link's secret part (43 URL-safe characters). */
export const tokenOf = (k: string) => (`nh390${k}`.replace(/[^A-Za-z0-9_-]/g, '') + 'x'.repeat(43)).slice(0, 43);
export const STRONG = 'Blue-kettle-7!x';

const card = (id: string, name: string, extra: Row = {}): Row => ({ pk: s(`TENANT#${id}`), sk: s('PROFILE'), tenant_id: s(id), name: s(name), status: s('ACTIVE'), created_at: s('2026-10-01T08:00:00.000Z'), ...extra });
const member = (sub: string, id: string): Row => ({ pk: s(`USER#${sub}`), sk: s(`TENANT#${id}`), tenant_id: s(id), created_at: s('2026-10-01T08:00:00.000Z') });
const employee = (id: string, email: string, tenant: string): Row => ({ employee_id: s(id), email: s(email), first_name: s('John'), last_name: s('Smith'), stage: s('INVITED'), tenant_id: s(tenant), planned_start_date: s('2099-02-01'), hr_staff_name: s('Thandi Hr') });
const invite = (k: string, emp: string, tenant: string, over: Row = {}): Row => ({ token_hash: s(hashOf(tokenOf(k))), employee_id: s(emp), created_at: s('2026-12-01T08:00:00.000Z'), expires_at: s('2099-01-01T00:00:00.000Z'), sent_by: s('HR'), tenant_id: s(tenant), ...over });

/** Company A (the first one) and B, each with a person who has a sign-in; one employee of A with a live employee link (`empLink`). */
export function world(): World {
  const tables: Tables = {
    'talent-flow-config': [],
    [TENANTS]: [
      card(A, CARD.A, { founding: { BOOL: true }, modules: { SS: ['onboarding', 'recruitment'] } }),
      card(B, CARD.B, { modules: { SS: ['onboarding'] } }),
      member('sub-hr-a', A), member('sub-emp-a1', A), member('sub-hr-b', B),
    ],
    [INVITES]: [invite('empLink', 'emp-a-0001', A)],
    employees: [employee('emp-a-0001', 'john.smith@company-a.example', A)],
  };
  const cognito: Cognito = {
    groups: GROUPS,
    seq: 100,
    users: [
      { username: 'thandi.hr@company-a.example', sub: 'sub-hr-a', attributes: { email: 'thandi.hr@company-a.example', given_name: 'Thandi', family_name: 'Hr' }, groups: ['hr_staff'], status: 'CONFIRMED', password: 'x', created: '2026-10-01T08:00:00.000Z' },
      { username: 'bongani.hr@company-b.example', sub: 'sub-hr-b', attributes: { email: 'bongani.hr@company-b.example', given_name: 'Bongani', family_name: 'Hr' }, groups: ['hr_staff'], status: 'CONFIRMED', password: 'x', created: '2026-10-01T08:00:00.000Z' },
      { username: 'john.smith@company-a.example', sub: 'sub-emp-a1', attributes: { email: 'john.smith@company-a.example', given_name: 'John', family_name: 'Smith' }, groups: ['employee'], status: 'FORCE_CHANGE_PASSWORD', created: '2026-10-01T08:00:00.000Z' },
    ],
  };
  return { tables, cognito };
}

/** The settings createCompany needs (Terraform gives them in production). TEST_ADDRESS, no test link, unless a run says otherwise. */
export function fnEnv(extra: Record<string, string> = {}): Record<string, string> {
  return {
    TENANTS_TABLE: TENANTS, COGNITO_POOL_ID: POOL, APP_URL, INVITES_TABLE: INVITES, POSTMARK_API_TOKEN: 'nh390-fake-token', POSTMARK_SENDER_EMAIL: 'sender@obsydian-test.example',
    COMPANY_ADMIN_EMAIL_MODE: 'TEST_ADDRESS', COMPANY_ADMIN_TEST_EMAIL: TEST_MAILBOX, COMPANY_ADMIN_TEST_LINK: 'false', ...extra,
  };
}
/** The settings the two public invite routes have (the old legacy rule is on, as on dev today). */
export function publicEnv(extra: Record<string, string> = {}): Record<string, string> {
  return { TENANTS_TABLE: TENANTS, COGNITO_POOL_ID: POOL, INVITES_TABLE: INVITES, LEGACY_TENANT_ID: A, APP_URL, ...extra };
}

export type Opts = { world?: World; env?: Record<string, string>; unset?: string[]; fail?: unknown; extra?: Record<string, unknown>; now?: string };

function spawnEnv(worldFile: string, env: Record<string, string>): Record<string, string> {
  return { PATH: process.env['PATH'] ?? '', TEN03_WORLD: worldFile, AWS_REGION: 'af-south-1', AWS_ACCESS_KEY_ID: 'nh390-fake', AWS_SECRET_ACCESS_KEY: 'nh390-fake', POWERTOOLS_DEV: 'false', POWERTOOLS_TRACE_ENABLED: 'false', ...env };
}
const worldJson = (o: Opts, w: World) => JSON.stringify({ tables: w.tables, secrets: {}, cognito: w.cognito, now: o.now ?? NOW, createCompanyFile: FN_FILE, ...(o.fail ? { fail: o.fail } : {}), ...(o.extra ?? {}) });
const logsOf = (calls: Call[]) => calls.filter((c) => c.service === 'log').map((c) => `${c.level} ${typeof c.message === 'string' ? c.message : JSON.stringify(c.message)} ${(c as any).extra ? JSON.stringify((c as any).extra) : ''}`);

/** One real handler, once, in a fresh process. `event` is the whole event (for createCompany the request itself). */
export function runFile(file: string, event: unknown, o: Opts = {}, baseEnv: Record<string, string> = fnEnv()): Run {
  const w = o.world ?? world();
  const dir = mkdtempSync(join(tmpdir(), 'nh-390-'));
  const worldFile = join(dir, 'world.json');
  const eventFile = join(dir, 'event.json');
  writeFileSync(worldFile, worldJson(o, w));
  writeFileSync(eventFile, JSON.stringify(event));
  const env = { ...baseEnv, ...(o.env ?? {}) };
  for (const k of o.unset ?? []) delete env[k];
  const r = spawnSync(process.execPath, ['--no-warnings', '--require', join(FAKE_AWS, 'cjs-hook.cjs'), '--import', join(FAKE_AWS, 'register.mjs'), join(FAKE_AWS, 'run.mjs'), file, eventFile], {
    cwd: dir, encoding: 'utf8', timeout: 90_000, maxBuffer: 64 * 1024 * 1024, env: spawnEnv(worldFile, env),
  });
  const all = `${r.stdout ?? ''}\n${r.stderr ?? ''}`;
  const line = (r.stdout ?? '').split('\n').find((l) => l.startsWith('@@TEN03@@'));
  if (!line) return { response: undefined, error: { name: 'NoResult', message: all.slice(-3000) }, calls: [], logs: [], tables: w.tables, cognito: w.cognito, mail: [], all, raw: '' };
  const out = JSON.parse(line.slice('@@TEN03@@'.length));
  const calls = (out.calls ?? []) as Call[];
  const logs = logsOf(calls);
  const mail = calls.filter((c) => c.service === 'postmark').map((c) => c.message);
  const response = out.response;
  const raw = typeof response?.body === 'string' ? response.body : JSON.stringify(response ?? null);
  let body: any = raw;
  try { body = JSON.parse(raw); } catch { /* not JSON */ }
  return { response, error: out.error, calls, logs, tables: out.tables ?? w.tables, cognito: out.cognito ?? w.cognito, mail, all: [raw, ...logs, JSON.stringify(mail)].join('\n'), status: Number(response?.statusCode), body, raw };
}

/** createCompany, asked directly (not through the web): the request is the event. Its answer is `r.response`. */
export const fn = (request: Record<string, unknown>, o: Opts = {}): Run => runFile(FN_FILE, request, o);
/** The World a run leaves behind, to start the next run from. */
export const after = (r: Run): World => ({ tables: r.tables, cognito: r.cognito });
export const create = (over: Record<string, unknown> = {}, o: Opts = {}): Run => fn({ action: 'create', ...NEW_COMPANY, ...over }, o);

const publicEvent = (path: string, body: unknown) => {
  const e = httpEvent({ body });
  e.requestContext.http.method = 'POST';
  e.requestContext.http.path = path;
  e.rawPath = path;
  return e;
};
export const lookup = (token: unknown, o: Opts = {}): Run => runFile(FILE.lookupInvite, publicEvent('/v1/invites/lookup', { token }), o, publicEnv());
export const redeem = (token: unknown, password: string, o: Opts = {}): Run => runFile(FILE.redeemInvite, publicEvent('/v1/invites/redeem', { token, password }), o, publicEnv());

/** The token inside a link of the shape <APP_URL>/set-password#token=<43 characters>. */
export const tokenIn = (link: unknown): string => (typeof link === 'string' ? /^https:\/\/app\.nh390\.example\/set-password#token=([A-Za-z0-9_-]{43})$/.exec(link)?.[1] ?? '' : '');

/** The whole made-and-sent journey: create, then send (the dev link switched on so the test can use it). Returns each run and the link. */
export function made(over: Record<string, unknown> = {}, w?: World): { c: Run; s: Run; tenantId: string; sub: string; link: string; token: string } {
  const c = create(over, { world: w });
  const tenantId = c.response?.tenantId as string;
  const sent = fn({ action: 'send', tenantId }, { world: after(c), env: { COMPANY_ADMIN_TEST_LINK: 'true' } });
  const link = sent.response?.link as string;
  return { c, s: sent, tenantId, sub: c.response?.adminSub as string, link, token: tokenIn(link) };
}

// ---- reading a world --------------------------------------------------------------------------------------------------------------
export const plain = (r: Row): Record<string, any> => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v?.S ?? v?.N ?? v?.BOOL ?? v?.SS ?? v?.L ?? v?.M ?? v]));
export const rows = (w: { tables: Tables }, table: string): Record<string, any>[] => (w.tables[table] ?? []).map(plain);
export const cardOf = (w: { tables: Tables }, id: string) => rows(w, TENANTS).find((r) => r['pk'] === `TENANT#${id}` && r['sk'] === 'PROFILE');
export const userOf = (w: { cognito: Cognito }, email: string) => w.cognito.users.find((u) => u.username.toLowerCase() === email.toLowerCase());
/** Every write the run made (DynamoDB), by operation and table. */
export const writes = (r: Run) => r.calls.filter((c) => c.service === 'dynamodb' && /^(PutItem|UpdateItem|DeleteItem|BatchWriteItem|TransactWriteItems)$/.test(c.op ?? ''));
export const cognitoOps = (r: Run) => r.calls.filter((c) => c.service === 'cognito').map((c) => c.op as string);
/** Everything a run answered, logged or mailed, as one text (to look for a link, address or password). */
export const everything = (r: Run) => [r.raw, ...r.logs, JSON.stringify(r.mail), JSON.stringify(r.calls.filter((c) => c.service === 'log' || c.service === 'http'))].join('\n');

// ---- the guided script ------------------------------------------------------------------------------------------------------------
export type ScriptRun = { code: number; stdout: string; stderr: string; out: string; world: World; calls: Call[]; invokes: Call[] };
/** The guided script, once, under the fake AWS; stdin is the typed answers, one per line. */
export function script(args: string[], stdin: string, o: Opts = {}): ScriptRun {
  const w = o.world ?? world();
  const dir = mkdtempSync(join(tmpdir(), 'nh-390-script-'));
  const worldFile = join(dir, 'world.json');
  writeFileSync(worldFile, worldJson(o, w));
  const outFile = join(dir, 'after.json');
  const env = { ...fnEnv(), ...(o.env ?? {}), TEN03_WORLD_OUT: outFile };
  for (const k of o.unset ?? []) delete env[k];
  const r = spawnSync(process.execPath, ['--no-warnings', '--require', join(FAKE_AWS, 'cjs-hook.cjs'), '--import', join(FAKE_AWS, 'register.mjs'), join(FAKE_AWS, 'script-run.mjs'), FILE.script, ...args], {
    cwd: dir, encoding: 'utf8', timeout: 120_000, maxBuffer: 64 * 1024 * 1024, input: stdin, env: { ...spawnEnv(worldFile, env), PATH: `${join(FAKE_AWS, 'bin')}:${process.env['PATH'] ?? ''}` },
  });
  const done = existsSync(outFile) ? JSON.parse(readFileSync(outFile, 'utf8')) : { tables: w.tables, cognito: w.cognito, calls: [] };
  const calls = (done.calls ?? []) as Call[];
  return { code: r.status ?? 1, stdout: r.stdout ?? '', stderr: r.stderr ?? '', out: `${r.stdout ?? ''}\n${r.stderr ?? ''}`, world: { tables: done.tables, cognito: done.cognito }, calls, invokes: calls.filter((c) => c.service === 'lambda') };
}
/** The five typed answers, in the order the script asks: name, country, first Administrator, email, modules (then yes). */
export const ANSWERS = (over: Partial<{ name: string; country: string; admin: string; email: string; modules: string; go: string; confirm: string }> = {}): string =>
  [over.name ?? 'Mokoena Logistics', over.country ?? 'South Africa', over.admin ?? 'John Doe', over.email ?? ADMIN_EMAIL, over.modules ?? 'Onboarding, Recruitment', over.go ?? 'yes', ...(over.confirm !== undefined ? [over.confirm] : [])].join('\n') + '\n';

export const git = (...a: string[]): string => execFileSync('git', a, { cwd: REPO, encoding: 'utf8', stdio: 'pipe' });
