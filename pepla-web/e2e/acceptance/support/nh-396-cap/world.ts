import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPO } from '../infra-harness';

/**
 * NH-396 (MT-10) step B, lock nh-396-cap: the invitation limit of a company Naleko has not met yet. Runs the real code (createEmployee,
 * resendInvite, getCompanyModules, the guided lift script) once per call, in a fresh Node process, against ./fake-aws: a copy of NH-394's fake
 * (a set clock, a batch of events in one warm process, the company list with its keys and conditions, Cognito, Postmark and EventBridge that
 * record every call), with one thing added: world.fail may name a table and a key start. Every company, person and address here is invented
 * test data. Nothing reaches AWS, Postmark or any AI.
 * Spec: onboarding-cards/specs/NH-396.md step B. Card notes (the contract the tests pin beyond the spec's words): ../../cards/nh-396-cap.md.
 */
export { REPO };
export const FAKE_AWS = join(__dirname, 'fake-aws');
export const LAMBDA = join(REPO, 'lambda');
export const CREATE_FN = join(LAMBDA, 'createEmployee', 'index.mjs');
export const RESEND_FN = join(LAMBDA, 'resendInvite', 'index.mjs');
export const MODULES_FN = join(LAMBDA, 'getCompanyModules', 'index.mjs');
export const HELPER = join(LAMBDA, 'shared', 'invite-limit.mjs');
export const SCRIPT = join(REPO, 'scripts', 'tenancy', 'lift-invite-limit.mjs');
export const TENANTS = 'naleko-people-dev-tenants';
export const PROD_TENANTS = 'naleko-people-prod-tenants';
export const CORE = 'nh396-core-people-under-test';

/** Companies (invented ids). L is not yet met (invite_limit 20); A and B are ordinary; LB is a second limited company. */
export const L = 'ten_1111039611111111111111111a';
export const LB = 'ten_2222039622222222222222222b';
export const A = 'ten_aaaa0396aaaaaaaaaaaaaaaaaa';
export const B = 'ten_bbbb0396bbbbbbbbbbbbbbbbbb';
export const NAME: Record<string, string> = { [L]: 'Kestrel Freight (Pty) Ltd', [LB]: 'Umoya Water Co', [A]: 'Sunbird Bakery (Pty) Ltd', [B]: 'Baobab Couriers' };
export const LIMIT = 20;
/** Every run's clock unless a test moves it: Monday 21 Dec 2026, 08:00 UTC (10:00 in South Africa). Its South Africa day. */
export const NOW = '2026-12-21T08:00:00.000Z';
export const DAY = '2026-12-21';
export const LIMIT_ANSWER = { error: 'INVITE_LIMIT' };
export const PAUSED_ANSWER = { error: 'Company paused' };

type AV = Record<string, any>;
export type Row = Record<string, AV>;
export type Tables = Record<string, Row[]>;
export type Call = { service: string; op?: string; table?: string; input?: any; level?: string; message?: any; [k: string]: any };
export type Run = { responses: any[]; response: any; error?: { name: string; message: string; stack: string }; calls: Call[]; tables: Tables; cognito: any };
export type World = { tables: Tables; cognito?: any; now?: string; fail?: unknown; postmarkFail?: boolean; [k: string]: unknown };

const s = (v: string) => ({ S: v });
const n = (v: number) => ({ N: String(v) });
/** A company card (TENANT#<id> / PROFILE). `limit` adds invite_limit (a Number); `extra` adds other attributes. */
export function card(id: string, o: { limit?: number; status?: string; extra?: Row } = {}): Row {
  return {
    pk: s(`TENANT#${id}`), sk: s('PROFILE'), tenant_id: s(id), name: s(NAME[id] ?? `Company ${id.slice(4, 8)}`), status: s(o.status ?? 'ACTIVE'),
    country: s('ZA'), created_at: s('2026-12-01T08:00:00.000Z'), modules: { SS: ['onboarding', 'recruitment'] },
    ...(o.limit === undefined ? {} : { invite_limit: n(o.limit) }), ...(o.extra ?? {}),
  };
}
/** The day's invitation count of a company (TENANT#<id> / INVITES#<South Africa day>), as step B keeps it. */
export const counter = (id: string, day: string, count: number): Row => ({ pk: s(`TENANT#${id}`), sk: s(`INVITES#${day}`), tenant_id: s(id), n: n(count), expires_at: n(Math.floor(Date.parse(`${day}T00:00:00.000Z`) / 1000) + 3 * 86400) });
export const member = (sub: string, tenant: string): Row => ({ pk: s(`USER#${sub}`), sk: s(`TENANT#${tenant}`), tenant_id: s(tenant), created_at: s('2026-12-01T08:00:00.000Z') });

export const SUB = {
  hrL: '0396c000-0000-4000-8000-0000000c0001', hrLB: '0396c000-0000-4000-8000-0000000c0002', hrA: '0396c000-0000-4000-8000-0000000c0003',
  hrB: '0396c000-0000-4000-8000-0000000c0004', empL: '0396c000-0000-4000-8000-0000000c0005',
};
/** An employee row waiting for its first sign-in (stage INVITED), of `tenant`, so resend has someone to send to. */
export function employee(id: string, tenant: string, email: string, stage = 'INVITED'): Row {
  return {
    employee_id: s(id), first_name: s('Ayanda'), middle_name: s(''), last_name: s('Zulu'), email: s(email), phone: s('082 000 0396'), department: s('Operations'),
    job_title: s('Driver'), stage: s(stage), created_at: s('2026-12-14T08:00:00.000Z'), created_by: s(SUB.hrL), hr_staff_id: s('E2EHR396'), hr_staff_name: s('Lindiwe Khumalo'),
    hr_staff_email: s('lindiwe.khumalo@kestrel-nh396.example'), tenant_id: s(tenant),
  };
}
export const TABLE_NAMES = [
  TENANTS, PROD_TENANTS, CORE, 'employees', 'employee_invites', 'naleko-idempotency-keys', 'onboarding-events', 'talent-flow-state', 'talent-flow-config', 'documents', 'document-verification',
];
/** A world with the four companies' cards (L limited to 20), their HR Member rows and nothing else. */
export function world(o: { cards?: Row[]; rows?: Row[]; employees?: Row[]; now?: string } = {}): World {
  const tables: Tables = Object.fromEntries(TABLE_NAMES.map((t) => [t, []]));
  tables[TENANTS] = [
    ...(o.cards ?? [card(L, { limit: LIMIT }), card(LB, { limit: LIMIT }), card(A), card(B)]),
    member(SUB.hrL, L), member(SUB.hrLB, LB), member(SUB.hrA, A), member(SUB.hrB, B), ...(o.rows ?? []),
  ];
  tables['employees'] = o.employees ?? [];
  return { tables, now: o.now ?? NOW, cognito: { users: [] } };
}

/** One set of settings for the three handlers (each reads the ones it needs). */
export const ENV: Record<string, string> = {
  TENANTS_TABLE: TENANTS, CORE_PEOPLE_TABLE: CORE, INVITES_TABLE: 'employee_invites', IDEMPOTENCY_TABLE: 'naleko-idempotency-keys', COGNITO_POOL_ID: 'af-south-1_Nh396Pool',
  LOGIN_URL: 'https://app.naleko.example/sign-in', APP_URL: 'https://app.naleko.example', POSTMARK_API_TOKEN: 'nh396-fake-token', POSTMARK_SENDER_EMAIL: 'noreply@naleko.example',
  EVENT_BUS_NAME: 'nh396-bus', SFN_STATE_MACHINE_ARN: 'arn:aws:states:af-south-1:424556617428:stateMachine:nh396', KMS_KEY_ARN: 'arn:aws:kms:af-south-1:424556617428:key/nh396-fake',
  INVITE_TEST_LINK: 'false', LOGO_BASE_URL: 'https://d396logos.cloudfront.example', ENVIRONMENT: 'dev', AI_CALLS_ENABLED: 'false', LEGACY_TENANT_ID: 'ten_ffff0396ffffffffffffffffff',
};

// -------------------------------------------------------------------------------------------------------------- callers and events
export type Who = 'hrL' | 'hrLB' | 'hrA' | 'hrB';
const TENANT_OF: Record<Who, string> = { hrL: L, hrLB: LB, hrA: A, hrB: B };
const MAIL_OF: Record<Who, string> = {
  hrL: 'lindiwe.khumalo@kestrel-nh396.example', hrLB: 'sipho.dube@umoya-nh396.example', hrA: 'thandi.mokoena@sunbird-nh396.example', hrB: 'pieter.vanwyk@baobab-nh396.example',
};
/** The JWT authorizer's claims of an HR person's ID token (groups as "[a b]"). `paused` adds company_paused "true". */
export function claims(who: Who, o: { paused?: boolean; groups?: string[] } = {}): Record<string, unknown> {
  return {
    sub: SUB[who], email: MAIL_OF[who], email_verified: 'true', given_name: 'Lindiwe', family_name: 'Khumalo', token_use: 'id', 'cognito:username': SUB[who],
    'cognito:groups': `[${(o.groups ?? ['hr_staff']).join(' ')}]`, iss: 'https://cognito-idp.af-south-1.amazonaws.com/af-south-1_Nh396Pool', aud: 'nh396client',
    tenant_id: TENANT_OF[who], ...(o.paused ? { company_paused: 'true' } : {}),
  };
}
type Ask = { route: string; path?: Record<string, string>; body?: unknown; headers?: Record<string, string>; query?: Record<string, string>; at?: string };
function httpEvent(a: Ask, c: Record<string, unknown> | null): any {
  const [method, template] = a.route.split(' ') as [string, string];
  const rawPath = template.replace(/\{([^}]+)\}/g, (_m, k) => encodeURIComponent(a.path?.[k] ?? 'x'));
  return {
    version: '2.0', routeKey: a.route, rawPath, rawQueryString: new URLSearchParams(a.query ?? {}).toString(),
    headers: { 'content-type': 'application/json', ...(a.headers ?? {}) }, ...(a.query ? { queryStringParameters: a.query } : {}), ...(a.path ? { pathParameters: a.path } : {}),
    requestContext: {
      http: { method, path: rawPath, protocol: 'HTTP/1.1', sourceIp: '198.51.100.96', userAgent: 'nh-396-cap-acceptance' }, routeKey: a.route, stage: '$default', requestId: 'nh396-req',
      ...(c ? { authorizer: { jwt: { claims: c, scopes: null } } } : {}),
    },
    ...(a.body === undefined ? {} : { body: typeof a.body === 'string' ? a.body : JSON.stringify(a.body) }), isBase64Encoded: false,
    ...(a.at ? { '@at': a.at } : {}),
  };
}
/** A valid "Register a new employee" body for an invented person (no HR partner, so the only pool calls are the invite's). */
export function person(i: number | string, domain = 'kestrel-nh396.example'): Record<string, string> {
  return { first_name: 'Ayanda', last_name: `Zulu${i}`, email: `ayanda.zulu${i}@${domain}`, phone: '082 000 0396', department: 'Operations', job_title: 'Driver', planned_start_date: '2027-01-11' };
}
export type EvOpts = { paused?: boolean; key?: string; headers?: Record<string, string>; query?: Record<string, string>; at?: string; groups?: string[] };
export const createEvent = (who: Who, body: unknown, o: EvOpts = {}) =>
  httpEvent({ route: 'POST /v1/employees', body, headers: { ...(o.key ? { 'idempotency-key': o.key } : {}), ...(o.headers ?? {}) }, query: o.query, at: o.at }, claims(who, o));
export const resendEvent = (who: Who, id: string, o: EvOpts = {}) =>
  httpEvent({ route: 'POST /v1/employees/{id}/invite', path: { id }, headers: o.headers, query: o.query, at: o.at }, claims(who, o));
export const companyEvent = (who: Who) => httpEvent({ route: 'GET /v1/company' }, claims(who));
export const modulesEvent = (who: Who) => httpEvent({ route: 'GET /v1/company/modules' }, claims(who));

function spawn(args: string[], w: World, env: Record<string, string>, stdin = '', tag = 'nh-396-cap-'): { status: number | null; stdout: string; stderr: string; dir: string } {
  const dir = mkdtempSync(join(tmpdir(), tag));
  const worldFile = join(dir, 'world.json');
  writeFileSync(worldFile, JSON.stringify({ pageSize: 25, ...structuredClone(w) }));
  const r = spawnSync(process.execPath, ['--no-warnings', '--require', join(FAKE_AWS, 'cjs-hook.cjs'), '--import', join(FAKE_AWS, 'register.mjs'), ...args], {
    cwd: dir, encoding: 'utf8', timeout: 120_000, maxBuffer: 128 * 1024 * 1024, input: stdin,
    env: {
      PATH: `${join(FAKE_AWS, 'bin')}:${process.env['PATH'] ?? ''}`, TEN03_WORLD: worldFile, TEN03_WORLD_OUT: join(dir, 'after.json'), AWS_REGION: 'af-south-1',
      AWS_ACCESS_KEY_ID: 'nh396-fake', AWS_SECRET_ACCESS_KEY: 'nh396-fake', POWERTOOLS_DEV: 'false', POWERTOOLS_TRACE_ENABLED: 'false', TZ: 'UTC', ...env,
    },
  });
  return { status: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '', dir };
}

/** Calls `handler` with each event in turn in one fresh process (a warm Lambda after the first). The tables after the last one come back. */
export function run(handler: string, events: unknown[] | unknown, w: World, env: Record<string, string> = ENV): Run {
  const dir = mkdtempSync(join(tmpdir(), 'nh-396-cap-ev-'));
  const eventFile = join(dir, 'event.json');
  writeFileSync(eventFile, JSON.stringify(Array.isArray(events) ? { '@batch': events } : events));
  const r = spawn([join(FAKE_AWS, 'run.mjs'), handler, eventFile], w, env);
  const line = r.stdout.split('\n').find((l) => l.startsWith('@@TEN03@@'));
  if (!line) throw new Error(`the run of ${handler.replace(REPO + '/', '')} printed no result:\n${(r.stdout + r.stderr).slice(-3000)}`);
  const out = JSON.parse(line.slice('@@TEN03@@'.length));
  return { responses: out.responses ?? [out.response], response: out.response, error: out.error, calls: out.calls ?? [], tables: out.tables ?? {}, cognito: out.cognito };
}
/** The world a run left, for the next run (same clock unless `now` is given). */
export const after = (r: Run, w: World, now?: string): World => ({ ...w, tables: r.tables, cognito: r.cognito, now: now ?? w.now, fail: undefined, postmarkFail: undefined });

export type ScriptRun = { code: number; out: string; tables: Tables; calls: Call[]; lines: string[] };
/** The guided lift script, once, under the fake AWS, with `stdin` as the operator's typed answers. */
export function script(args: string[], w: World, stdin = ''): ScriptRun {
  const r = spawn([join(FAKE_AWS, 'script-run.mjs'), SCRIPT, ...args], { ...w, now: undefined }, {}, stdin, 'nh-396-cap-sc-');
  const afterFile = join(r.dir, 'after.json');
  const done = existsSync(afterFile) ? JSON.parse(readFileSync(afterFile, 'utf8')) : { tables: w.tables, calls: [] };
  const out = `${r.stdout}\n${r.stderr}`;
  return { code: r.status ?? 1, out, tables: done.tables, calls: done.calls ?? [], lines: out.split('\n').map((l) => l.trim()).filter(Boolean) };
}

// ------------------------------------------------------------------------------------------------------------------ reading runs
export const statusOf = (res: any): number | undefined => res?.statusCode;
export function bodyOf(res: any): any {
  try { return typeof res?.body === 'string' ? JSON.parse(res.body) : res?.body; } catch { return res?.body; }
}
export const say = (res: any, r?: Run): string => `${statusOf(res)} ${String(res?.body ?? '').slice(0, 300)}${r?.error ? ` threw ${r.error.name}: ${r.error.message.slice(0, 300)}` : ''}`;
export const plain = (row: Row | undefined): Record<string, any> | undefined => (row ? Object.fromEntries(Object.entries(row).map(([k, v]) => [k, v?.S ?? (v?.N !== undefined ? Number(v.N) : undefined) ?? v?.BOOL ?? v?.SS ?? v?.L ?? v?.M ?? v])) : undefined);
export const rows = (t: Tables, table: string) => (t[table] ?? []).map((r) => plain(r)!);
export const cardIn = (t: Tables, id: string, table = TENANTS) => rows(t, table).find((r) => r['pk'] === `TENANT#${id}` && r['sk'] === 'PROFILE');
export const countersIn = (t: Tables, table = TENANTS) => rows(t, table).filter((r) => /^INVITES#/.test(String(r['sk'])));
export const countOf = (t: Tables, id: string, day: string): number | undefined => countersIn(t).find((r) => r['pk'] === `TENANT#${id}` && r['sk'] === `INVITES#${day}`)?.['n'];
export const historyIn = (t: Tables, id: string, table = TENANTS) => rows(t, table).filter((r) => r['pk'] === `TENANT#${id}` && String(r['sk']).startsWith('HISTORY#'));
export const logLines = (calls: Call[]): string[] => calls.filter((c) => c.service === 'log').map((c) => `${typeof c.message === 'string' ? c.message : JSON.stringify(c.message)}${c.extra === undefined ? '' : ' ' + JSON.stringify(c.extra)}`);
export const awsCalls = (calls: Call[]): Call[] => calls.filter((c) => c.service !== 'log');
export const WRITE_OP = /^(PutItem|UpdateItem|DeleteItem|BatchWriteItem|TransactWriteItems)$/;
export const cognitoCalls = (calls: Call[]) => calls.filter((c) => c.service === 'cognito' || /cognito/i.test(c.service));
export const mails = (calls: Call[]) => calls.filter((c) => c.service === 'postmark');
export const events = (calls: Call[]) => calls.filter((c) => c.service === 'events' || c.service === 'sfn' || c.service === 'sqs');
