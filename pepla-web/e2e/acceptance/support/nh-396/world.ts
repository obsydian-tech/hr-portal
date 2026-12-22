import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPO } from '../infra-harness';

/**
 * NH-396 (MT-10) step A, lock nh-396: self sign-up on the server. Runs the real handlers (lambda/signUpStart, lambda/signUpConfirm,
 * lambda/selfSignUpCompany and, for AC-A10, lambda/lookupInvite and lambda/redeemInvite) once per call, in a fresh Node process (a cold Lambda),
 * against ./fake-aws: a copy of NH-396-cap's fake (the company list with its keys and conditions, Cognito, Postmark that records every message,
 * a set clock, one warm process for a batch of events), with one thing changed: its Lambda client runs selfSignUpCompany in the same process,
 * with that function's own settings, so signUpConfirm and selfSignUpCompany share one fake world. Every company, person and address here is
 * invented test data. Nothing reaches AWS, Postmark or any AI.
 * Spec: onboarding-cards/specs/NH-396.md step A. Card notes (the contract the tests pin beyond the spec's words): ../../cards/nh-396.md.
 */
export { REPO };
export const FAKE_AWS = join(__dirname, 'fake-aws');
export const LAMBDA = join(REPO, 'lambda');
export const FILE = {
  start: join(LAMBDA, 'signUpStart', 'index.mjs'),
  confirm: join(LAMBDA, 'signUpConfirm', 'index.mjs'),
  company: join(LAMBDA, 'selfSignUpCompany', 'index.mjs'),
  lookup: join(LAMBDA, 'lookupInvite', 'index.mjs'),
  redeem: join(LAMBDA, 'redeemInvite', 'index.mjs'),
} as const;
export const TENANTS = 'naleko-people-dev-tenants';
export const INVITES = 'employee_invites';
export const POOL = 'af-south-1_Nh396Fake';
export const ROUTE = { start: 'POST /v1/sign-up/start', confirm: 'POST /v1/sign-up/confirm' } as const;

/** Companies (invented ids): A and B are ordinary and active. */
export const A = 'ten_aaaa0396aaaaaaaaaaaaaaaaaa';
export const B = 'ten_bbbb0396bbbbbbbbbbbbbbbbbb';
export const NAME = { A: 'Kestrel Freight (Pty) Ltd', B: 'Umoya Water Co' };
/** The clock of every run unless a test moves it: Monday 21 Dec 2026, 08:00 UTC (10:00 in South Africa). */
export const NOW = '2026-12-21T08:00:00.000Z';
export const APP = 'https://app.nh396.example';
export const SENDER = 'sender@obsydian-test.example';
export const TERMS = '2026-12-a';
export const IP_SECRET = 'nh396-ip-secret-not-a-real-one';
export const TEST_PASS = 'test-pass';
export const CHECK_TEST_PASS = { check: TEST_PASS };
export const NALEKO_NOTICE = 'hello-nh396@naleko-staff.example';
export const OPERATOR = 'arn:aws:sts::424556617428:assumed-role/nh396-operator/nh396-test';

/** The person who signs up (invented). Blackhole addresses get an email in the test-address mode; OUTSIDE never does until REAL. */
export const MAIL = {
  one: 'mary.dlamini.nh396@blackhole.postmarkapp.com',
  two: 'john.baker.nh396@blackhole.postmarkapp.com',
  three: 'ayanda.zulu.nh396@blackhole.postmarkapp.com',
  four: 'peter.naidoo.nh396@blackhole.postmarkapp.com',
  known: 'thandi.hr@company-a.example',
  knownBox: 'sipho.known.nh396@blackhole.postmarkapp.com',
  outside: 'mary.dlamini@fresh-company.example',
};
/** A good request body of the sign-up form (exactly the six keys). */
export const FORM = { companyName: 'Dlamini Logistics', country: 'ZA', name: 'Mary Dlamini', email: MAIL.one, terms: true, check: TEST_PASS };
export const form = (over: Record<string, unknown> = {}): Record<string, unknown> => ({ ...FORM, ...over });

type AV = Record<string, any>;
export type Row = Record<string, AV>;
export type Tables = Record<string, Row[]>;
export type User = { username: string; sub?: string; enabled?: boolean; attributes: Record<string, string>; groups: string[]; status?: string; password?: string; created?: string };
export type Cognito = { users: User[]; groups?: string[]; seq?: number };
export type Call = { service: string; op?: string; table?: string; input?: any; level?: string; message?: any; fn?: string; payload?: any; phase?: string; [k: string]: any };
export type Run = {
  status: number | undefined; body: any; raw: string; response: any; responses: any[]; error?: { name: string; message: string; stack: string };
  calls: Call[]; tables: Tables; cognito: Cognito; logs: string[]; mails: any[]; all: string; headers: Record<string, string>;
};
/** land: nothing. fail: a world.fail (service, ops, message, table?, pk?, nth?). lambda*: see fake-aws/client-lambda.mjs. */
export type World = {
  tables: Tables; cognito: Cognito; now?: string; postmarkFail?: boolean; fail?: unknown; lambdaFail?: string; lambdaStub?: Record<string, unknown>;
  raceBeforeWrite?: unknown; existsOnCreate?: unknown; cognitoFail?: string[];
  /** fake-aws/client-dynamodb.mjs landBeforeOp: another caller's finished writes land just before this run's nth `op` (two requests at once). */
  landBeforeOp?: { op: string; table?: string; nth?: number; tables: Tables };
};

const s = (v: string) => ({ S: v });
export const hashOf = (t: string) => createHash('sha256').update(t, 'utf8').digest('hex');
export const tokenOfKey = (k: string) => (`nh396${k}`.replace(/[^A-Za-z0-9_-]/g, '') + 'x'.repeat(43)).slice(0, 43);
export const STRONG = 'Blue-kettle-7!x';
/** The key of a waiting note, as the spec gives it: SIGNUP#<sha256 of the lower-cased email>. */
export const noteKey = (email: string): string => `SIGNUP#${hashOf(email.toLowerCase())}`;

const card = (id: string, name: string, extra: Row = {}): Row => ({ pk: s(`TENANT#${id}`), sk: s('PROFILE'), tenant_id: s(id), name: s(name), status: s('ACTIVE'), created_at: s('2026-10-01T08:00:00.000Z'), country: s('ZA'), ...extra });
const member = (sub: string, id: string): Row => ({ pk: s(`USER#${sub}`), sk: s(`TENANT#${id}`), tenant_id: s(id), created_at: s('2026-10-01T08:00:00.000Z') });
const employee = (id: string, email: string, tenant: string): Row => ({ employee_id: s(id), email: s(email), first_name: s('John'), last_name: s('Smith'), stage: s('INVITED'), tenant_id: s(tenant), planned_start_date: s('2099-02-01'), hr_staff_name: s('Thandi Hr') });
const invite = (k: string, emp: string, tenant: string): Row => ({ token_hash: s(hashOf(tokenOfKey(k))), employee_id: s(emp), created_at: s('2026-12-01T08:00:00.000Z'), expires_at: s('2099-01-01T00:00:00.000Z'), sent_by: s('HR'), tenant_id: s(tenant) });
export const GROUPS = ['admin', 'hr_staff', 'employee', 'manager', 'it_specialist', 'e2e-robots', 'perm-recruitment', 'naleko-onboarding-hr', 'naleko-talentflow-hr'];

/** Companies A and B with a person who has a sign-in each (A's HR is MAIL.known), and one sign-in at a blackhole address (MAIL.knownBox). */
export function world(o: { now?: string } = {}): World {
  const user = (sub: string, email: string, group: string, status = 'CONFIRMED'): User => ({
    username: email, sub, attributes: { email, given_name: 'Test', family_name: 'Person' }, groups: [group], status, password: 'x', created: '2026-10-01T08:00:00.000Z',
  });
  return {
    now: o.now ?? NOW,
    tables: {
      [TENANTS]: [
        card(A, NAME.A, { founding: { BOOL: true }, modules: { SS: ['onboarding', 'recruitment'] } }), card(B, NAME.B, { modules: { SS: ['onboarding'] } }),
        member('sub-hr-a', A), member('sub-emp-a1', A), member('sub-hr-b', B), member('sub-box-a', A),
      ],
      'naleko-people-prod-tenants': [],
      [INVITES]: [invite('empLink', 'emp-a-0001', A)],
      employees: [employee('emp-a-0001', 'john.smith@company-a.example', A)],
      'talent-flow-config': [], 'talent-flow-state': [],
    },
    cognito: {
      groups: GROUPS, seq: 100,
      users: [user('sub-hr-a', MAIL.known, 'hr_staff'), user('sub-hr-b', 'bongani.hr@company-b.example', 'hr_staff'), user('sub-emp-a1', 'john.smith@company-a.example', 'employee', 'FORCE_CHANGE_PASSWORD'), user('sub-box-a', MAIL.knownBox, 'hr_staff')],
    },
  };
}

// ------------------------------------------------------------------------------------------------------------ settings
/** signUpStart's settings (as Terraform gives them on dev, with the door open and the test person check). `undefined` for a key: left out. */
export const ENV_START: Record<string, string> = {
  TENANTS_TABLE: TENANTS, COGNITO_POOL_ID: POOL, SELF_SIGN_UP: 'OPEN', PERSON_CHECK_MODE: 'TEST', SIGN_UP_EMAIL_MODE: 'TEST_ADDRESS', SIGN_UP_TEST_CODE: 'false',
  SIGN_UP_DAILY_EMAILS: '200', SIGN_UP_DAILY_COMPANIES: '20', SIGN_UP_TERMS_VERSION: TERMS, SIGN_UP_IP_SECRET: IP_SECRET, ENVIRONMENT: 'dev',
  APP_URL: APP, POSTMARK_API_TOKEN: 'nh396-fake-token', POSTMARK_SENDER_EMAIL: SENDER,
};
export const ENV_CONFIRM: Record<string, string> = {
  TENANTS_TABLE: TENANTS, SELF_SIGN_UP: 'OPEN', SIGN_UP_DAILY_COMPANIES: '20', SIGN_UP_DAILY_EMAILS: '200', ENVIRONMENT: 'dev',
};
export const ENV_COMPANY: Record<string, string> = {
  TENANTS_TABLE: TENANTS, COGNITO_POOL_ID: POOL, INVITES_TABLE: INVITES, APP_URL: APP, POSTMARK_API_TOKEN: 'nh396-fake-token', POSTMARK_SENDER_EMAIL: SENDER,
  SIGN_UP_NOTICE_MODE: 'TEST_ADDRESS', SIGN_UP_NOTICE_EMAIL: NALEKO_NOTICE, SIGN_UP_DAILY_COMPANIES: '20', ENVIRONMENT: 'dev', SELF_SIGN_UP: 'OPEN',
  // createCompany's own settings, in case the builder's shared piece reads them (the test link is never given: the token is in the answer).
  COMPANY_ADMIN_EMAIL_MODE: 'TEST_ADDRESS', COMPANY_ADMIN_TEST_EMAIL: 'company-admin-test@blackhole.postmarkapp.com', COMPANY_ADMIN_TEST_LINK: 'false',
};
export const ENV_PUBLIC_INVITE: Record<string, string> = { TENANTS_TABLE: TENANTS, COGNITO_POOL_ID: POOL, INVITES_TABLE: INVITES, LEGACY_TENANT_ID: A, APP_URL: APP };
export type Env = Record<string, string | undefined>;
const merged = (base: Record<string, string>, over: Env = {}): Record<string, string> => {
  const m: Record<string, string> = { ...base };
  for (const [k, v] of Object.entries(over)) { if (v === undefined) delete m[k]; else m[k] = v; }
  return m;
};

// ------------------------------------------------------------------------------------------------------------ events
export type Ask = { body?: unknown; rawBody?: string; headers?: Record<string, string>; ip?: string; at?: string };
/** An HTTP API (payload 2.0) event of a public route (no sign-in). The connection address is `ip` (sourceIp), default one fixed address. */
export function eventOf(route: string, a: Ask = {}): any {
  const [method, path] = route.split(' ') as [string, string];
  const e: any = {
    version: '2.0', routeKey: route, rawPath: path, rawQueryString: '', headers: { 'content-type': 'application/json', ...(a.headers ?? {}) },
    requestContext: { http: { method, path, protocol: 'HTTP/1.1', sourceIp: a.ip ?? '198.51.100.96', userAgent: 'nh-396-acceptance' }, routeKey: route, stage: '$default', requestId: 'nh396-req' },
    isBase64Encoded: false,
  };
  if (a.rawBody !== undefined) e.body = a.rawBody;
  else if (a.body !== undefined) e.body = typeof a.body === 'string' ? a.body : JSON.stringify(a.body);
  if (a.at) e['@at'] = a.at;
  return e;
}

// ------------------------------------------------------------------------------------------------------------ running
const said = (c: Call): string => `${typeof c.message === 'string' ? c.message : JSON.stringify(c.message)}${c.extra === undefined ? '' : ' ' + JSON.stringify(c.extra)}`;
type RunOpts = { env?: Env; envCompany?: Env; world?: World; fileOverride?: string; };

/** Runs a handler file once (or a batch of events in one warm process) against `w`. `envBase` is that function's settings. */
export function runFile(file: string, event: unknown, w: World, envBase: Record<string, string>, o: RunOpts = {}): Run {
  const dir = mkdtempSync(join(tmpdir(), 'nh-396-'));
  writeFileSync(join(dir, 'event.json'), JSON.stringify(Array.isArray(event) ? { '@batch': event } : event));
  const env = merged(envBase, o.env);
  const lambdaEnv = { selfSignUpCompany: merged(ENV_COMPANY, o.envCompany) };
  writeFileSync(join(dir, 'world.json'), JSON.stringify({
    tables: structuredClone(w.tables), cognito: structuredClone(w.cognito), now: w.now ?? NOW, pageSize: 25, secrets: {},
    ...(w.postmarkFail ? { postmarkFail: true } : {}), ...(w.cognitoFail ? { cognitoFail: w.cognitoFail } : {}), ...(w.fail ? { fail: w.fail } : {}), ...(w.lambdaFail ? { lambdaFail: w.lambdaFail } : {}),
    ...(w.lambdaStub ? { lambdaStub: w.lambdaStub } : {}), ...(w.raceBeforeWrite ? { raceBeforeWrite: w.raceBeforeWrite } : {}), ...(w.existsOnCreate ? { existsOnCreate: w.existsOnCreate } : {}), ...(w.landBeforeOp ? { landBeforeOp: w.landBeforeOp } : {}),
    lambdaFiles: { selfSignUpCompany: FILE.company }, lambdaEnv,
  }));
  const r = spawnSync(process.execPath, ['--no-warnings', '--require', join(FAKE_AWS, 'cjs-hook.cjs'), '--import', join(FAKE_AWS, 'register.mjs'), join(FAKE_AWS, 'run.mjs'), file, join(dir, 'event.json')], {
    cwd: dir, encoding: 'utf8', timeout: 90_000, maxBuffer: 64 * 1024 * 1024,
    env: { PATH: `${join(FAKE_AWS, 'bin')}:${process.env['PATH'] ?? ''}`, TEN03_WORLD: join(dir, 'world.json'), AWS_REGION: 'af-south-1', AWS_ACCESS_KEY_ID: 'nh396-fake', AWS_SECRET_ACCESS_KEY: 'nh396-fake', POWERTOOLS_DEV: 'false', POWERTOOLS_TRACE_ENABLED: 'false', ...env },
  });
  const all = `${r.stdout ?? ''}\n${r.stderr ?? ''}`;
  const line = (r.stdout ?? '').split('\n').find((l) => l.startsWith('@@TEN03@@'));
  if (!line) throw new Error(`the run of ${file.replace(REPO + '/', '')} printed no result:\n${all.slice(-3000)}`);
  const out = JSON.parse(line.slice('@@TEN03@@'.length));
  const response = out.response;
  let body: any = response?.body;
  try { body = typeof body === 'string' && body ? JSON.parse(body) : body; } catch { /* not JSON */ }
  const calls: Call[] = out.calls ?? [];
  return {
    status: response?.statusCode, body, raw: typeof response?.body === 'string' ? response.body : JSON.stringify(response ?? null), response, responses: out.responses ?? [response],
    error: out.error, calls, tables: out.tables ?? {}, cognito: out.cognito ?? { users: [] }, logs: calls.filter((c) => c.service === 'log').map(said),
    mails: calls.filter((c) => c.service === 'postmark' && !c.failed).map((c) => c.message), all: all.split('\n').filter((l) => !l.startsWith('@@TEN03@@')).join('\n'), headers: response?.headers ?? {},
  };
}
/** The public route `route` once (or a batch of asks in one warm process). */
export function call(route: string, ask: Ask | Ask[], w: World = world(), env: Env = {}, envCompany: Env = {}): Run {
  const file = route === ROUTE.start ? FILE.start : FILE.confirm;
  const base = route === ROUTE.start ? ENV_START : ENV_CONFIRM;
  const evs = Array.isArray(ask) ? ask.map((a) => eventOf(route, a)) : eventOf(route, ask);
  return runFile(file, evs, w, base, { env, envCompany });
}
export const start = (body: unknown, w: World = world(), env: Env = {}, ask: Ask = {}): Run => call(ROUTE.start, { body, ...ask }, w, env);
export const confirm = (body: unknown, w: World = world(), env: Env = {}, envCompany: Env = {}, ask: Ask = {}): Run => call(ROUTE.confirm, { body, ...ask }, w, env, envCompany);
/** selfSignUpCompany itself, asked directly (the event is the request, as signUpConfirm sends it). */
export const company = (event: unknown, w: World = world(), env: Env = {}): Run => runFile(FILE.company, event, w, ENV_COMPANY, { env });
const publicInvite = (path: string, body: unknown): any => eventOf(`POST ${path}`, { body });
export const lookup = (token: unknown, w: World): Run => runFile(FILE.lookup, publicInvite('/v1/invites/lookup', { token }), w, ENV_PUBLIC_INVITE);
export const redeem = (token: unknown, password: string, w: World): Run => runFile(FILE.redeem, publicInvite('/v1/invites/redeem', { token, password }), w, ENV_PUBLIC_INVITE);

/** The world after a run (its tables and pool), with the same clock unless `now` is given. */
export const after = (r: Run, now?: string, w?: World): World => ({ tables: r.tables, cognito: r.cognito, now: now ?? w?.now ?? NOW });
/** An ISO time `seconds` after `from`. */
export const later = (seconds: number, from = NOW): string => new Date(Date.parse(from) + seconds * 1000).toISOString();
export const at = (w: World, now: string): World => ({ ...w, now });

// ------------------------------------------------------------------------------------------------------------ reading a run
export const awsCalls = (r: Run): Call[] => r.calls.filter((c) => c.service !== 'log' && c.service !== 'step');
const WRITE = /^(PutItem|UpdateItem|DeleteItem|BatchWriteItem|TransactWriteItems)$/;
export const writes = (r: Run): Call[] => awsCalls(r).filter((c) => c.service === 'dynamodb' && WRITE.test(String(c.op)) && !c.failed);
export const cognitoOps = (r: Run): string[] => r.calls.filter((c) => c.service === 'cognito').map((c) => c.op as string);
/** The calls made by one function of a confirm run: 'confirm' (signUpConfirm's own) or 'company' (selfSignUpCompany's, run in the same process). */
export function callsOf(r: Run, who: 'confirm' | 'company'): Call[] {
  const out: Call[] = [];
  let inside = false;
  for (const c of r.calls) {
    if (c.service === 'run') { inside = c.phase === 'begin'; continue; }
    if ((who === 'company') === inside) out.push(c);
  }
  return out;
}
export const rowsOf = (w: { tables: Tables }, table = TENANTS): Row[] => w.tables[table] ?? [];
export const plain = (r: Row | undefined): Record<string, any> => Object.fromEntries(Object.entries(r ?? {}).map(([k, v]) => [k, v?.S ?? v?.N ?? v?.BOOL ?? v?.SS ?? v?.L ?? v?.M ?? v]));
/** The waiting note of an address (SIGNUP#<hash> / PENDING), as plain values, or undefined. */
export const noteOf = (w: { tables: Tables }, email: string): Record<string, any> | undefined => {
  const r = rowsOf(w).find((x) => x['pk']?.S === noteKey(email));
  return r ? plain(r) : undefined;
};
export const rawNote = (w: { tables: Tables }, email: string): Row | undefined => rowsOf(w).find((x) => x['pk']?.S === noteKey(email));
export const cardsOf = (w: { tables: Tables }): Record<string, any>[] => rowsOf(w).filter((x) => x['sk']?.S === 'PROFILE').map(plain);
export const newCards = (w: { tables: Tables }): Record<string, any>[] => cardsOf(w).filter((c) => c['tenant_id'] !== A && c['tenant_id'] !== B);
export const rowsWith = (w: { tables: Tables }, prefix: string): Row[] => rowsOf(w).filter((x) => String(x['pk']?.S ?? '').startsWith(prefix));
export const userOf = (w: { cognito: Cognito }, email: string): User | undefined => w.cognito.users.find((u) => u.username.toLowerCase() === email.toLowerCase());
export const sameTables = (a: { tables: Tables }, b: { tables: Tables }): boolean => JSON.stringify(a.tables) === JSON.stringify(b.tables);
export const sameUsers = (a: { cognito: Cognito }, b: { cognito: Cognito }): boolean => JSON.stringify(a.cognito.users) === JSON.stringify(b.cognito.users);
/** The six-digit code in the code email of a run (its text and its HTML must agree), or ''. */
export function codeOf(r: Run): string {
  const m = r.mails[0];
  if (!m) return '';
  const t = String(m.TextBody ?? '').match(/\b\d{6}\b/g) ?? [];
  const h = String(m.HtmlBody ?? '').replace(/<[^>]+>/g, ' ').match(/\b\d{6}\b/g) ?? [];
  return t.length === 1 && h.length === 1 && t[0] === h[0] ? t[0]! : '';
}
export const day = (iso: string): string => new Date(Date.parse(iso) + 2 * 3600 * 1000).toISOString().slice(0, 10);

/** A start for `email` (a good form otherwise) in `w`; returns the run, the world after it and the code from its email ('' if none). */
export function started(email = MAIL.one, w: World = world(), over: Record<string, unknown> = {}, env: Env = {}, ask: Ask = {}): { run: Run; w: World; code: string } {
  const run = start(form({ email, ...over }), w, env, ask);
  return { run, w: after(run, undefined, w), code: codeOf(run) };
}
/** A start, then a confirm with the right code: the whole made-company journey. */
export function made(email = MAIL.one, w: World = world(), over: Record<string, unknown> = {}, env: Env = {}): { s: Run; c: Run; w: World; token: string; code: string } {
  const st = started(email, w, over, env);
  const c = confirm({ email, code: st.code }, at(st.w, later(120, st.w.now)));
  return { s: st.run, c, w: after(c), token: String(c.body?.token ?? ''), code: st.code };
}
/** A world where a confirm with the right code has marked the note CONFIRMED but selfSignUpCompany has not run (its call fails). */
export function confirmedNote(email = MAIL.one, w: World = world(), over: Record<string, unknown> = {}): { w: World; code: string; start: Run; confirmAt: string } {
  const st = started(email, w, over);
  const confirmAt = later(120, st.w.now);
  const c = confirm({ email, code: st.code }, { ...at(st.w, confirmAt), lambdaFail: 'missing' });
  return { w: { ...after(c), now: confirmAt }, code: st.code, start: st.run, confirmAt };
}
