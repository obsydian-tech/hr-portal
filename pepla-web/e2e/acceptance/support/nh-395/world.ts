import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPO } from '../infra-harness';

/**
 * NH-395 step A (MT-09) · pause and lift a company. Runs the real code (a handler, the shared helper, the guided script) once per call,
 * in a fresh Node process, against ./fake-aws: nh-390-b's fake (company list, Cognito, Lambda, STS, the script runner) with nh-373's
 * people pieces (client-dynamodb.mjs, client-kms.mjs, client-s3.mjs, world.mjs: the core-people table, its indexes, dotted projections,
 * a KMS that records its key). Code added here only, marked "NH-395". Nothing reaches AWS or any AI.
 * Spec: onboarding-cards/specs/NH-395.md. Card notes (the contract the tests pin): ../../cards/nh-395.md.
 */
export { REPO };
export const FAKE_AWS = join(__dirname, 'fake-aws');
export const LAMBDA = join(REPO, 'lambda');
export const SCRIPT = join(REPO, 'scripts', 'tenancy', 'pause-company.mjs');
export const HELPER = join(LAMBDA, 'shared', 'paused.mjs');
export const TENANTS = 'naleko-people-dev-tenants';
export const PROD_TENANTS = 'naleko-people-prod-tenants';
export const CORE = 'nh395-core-people-under-test';

/** Companies of the stand-in (invented ids). A and B are active, P is the paused one, F the founding company. */
export const A = 'ten_aaaa0395aaaaaaaaaaaaaaaaaa';
export const B = 'ten_bbbb0395bbbbbbbbbbbbbbbbbb';
export const P = 'ten_pppp0395pppppppppppppppppp';
export const F = 'ten_ffff0395ffffffffffffffffff';

/** The answer every refused write gives (D-395.2). */
export const PAUSED_ANSWER = { error: 'Company paused' };

type AV = Record<string, any>;
export type Row = Record<string, AV>;
export type Tables = Record<string, Row[]>;
export type Call = { service: string; op?: string; table?: string; input?: any; level?: string; message?: any; [k: string]: any };
export type Run = { response: any; error?: { name: string; message: string; stack: string }; calls: Call[]; tables: Tables; cognito?: any };

/** A row as DynamoDB stores it, from plain values (strings, numbers, booleans, string lists as SS). */
export function row(values: Record<string, string | number | boolean | string[] | null | undefined>): Row {
  const out: Row = {};
  for (const [k, v] of Object.entries(values)) {
    if (v === undefined) continue;
    out[k] = v === null ? { NULL: true } : Array.isArray(v) ? { SS: v } : typeof v === 'number' ? { N: String(v) } : typeof v === 'boolean' ? { BOOL: v } : { S: v };
  }
  return out;
}
/** The company card (TENANT#<id> / PROFILE). */
export const card = (id: string, o: { status?: string; modules?: string[] | null; founding?: boolean; name?: string } = {}): Row =>
  row({ pk: `TENANT#${id}`, sk: 'PROFILE', tenant_id: id, name: o.name ?? `Company ${id.slice(4, 8)}`, status: o.status ?? 'ACTIVE', country: 'ZA', created_at: '2026-11-16T08:00:00.000Z', ...(o.founding ? { founding: true } : {}), ...(o.modules === null ? {} : { modules: o.modules ?? ['onboarding', 'recruitment'] }) });
/** A Member row (USER#<sub> / TENANT#<id>). */
export const member = (sub: string, tenant: string): Row => row({ pk: `USER#${sub}`, sk: `TENANT#${tenant}`, tenant_id: tenant, created_at: '2026-11-16T08:00:00.000Z' });

/** Every table name a handler of this card may be given (empty unless a test fills it). The fake knows each one's keys. */
export const TABLE_NAMES = [
  TENANTS, CORE, 'talent-flow-state', 'talent-flow-config', 'talent-flow-notifications', 'talent-flow-users', 'talent-flow-roles', 'talent-flow-idempotency-keys',
  'it-tasks', 'provisioning-bundles', 'employees', 'documents', 'document-verification', 'employee_consents', 'employee_invites', 'onboarding-events',
  'naleko-idempotency-keys', 'external-verification-requests', 'naleko-pending-actions', 'naleko-agent-audit',
];
export const emptyTables = (): Tables => Object.fromEntries(TABLE_NAMES.map((t) => [t, []]));

/** One set of settings for every handler of this card (each reads the ones it needs). */
export const ENV: Record<string, string> = {
  TENANTS_TABLE: TENANTS, CORE_PEOPLE_TABLE: CORE, STATE_TABLE_NAME: 'talent-flow-state', CONFIG_TABLE_NAME: 'talent-flow-config', NOTIFICATIONS_TABLE_NAME: 'talent-flow-notifications',
  USERS_TABLE_NAME: 'talent-flow-users', ROLES_TABLE_NAME: 'talent-flow-roles', IT_TASKS_TABLE: 'it-tasks', BUNDLES_TABLE: 'provisioning-bundles', EMPLOYEES_TABLE: 'employees',
  DOCUMENTS_TABLE: 'documents', VERIFICATIONS_TABLE: 'document-verification', CONSENTS_TABLE: 'employee_consents', EMPLOYEE_CONSENTS_TABLE: 'employee_consents',
  INVITES_TABLE: 'employee_invites', IDEMPOTENCY_TABLE: 'naleko-idempotency-keys', PENDING_ACTIONS_TABLE: 'naleko-pending-actions',
  KMS_KEY_ARN: 'arn:aws:kms:af-south-1:424556617428:key/nh395-fake', UPLOAD_BUCKET: 'nh395-uploads-under-test', EVENT_BUS_NAME: 'nh395-bus', EVENTBRIDGE_BUS_NAME: 'nh395-bus', EB_BUS_NAME: 'nh395-bus',
  COGNITO_POOL_ID: 'af-south-1_Nh395Pool', HM_COGNITO_POOL_ID: 'af-south-1_Nh395Pool', SFN_STATE_MACHINE_ARN: 'arn:aws:states:af-south-1:424556617428:stateMachine:nh395',
  POSTMARK_API_TOKEN: 'nh395-fake-token', POSTMARK_SENDER_EMAIL: 'noreply@naleko.example', FRONTEND_URL: 'https://app.naleko.example', ENVIRONMENT: 'dev', AI_CALLS_ENABLED: 'false',
  NOTIFICATION_QUEUE_URL: 'https://sqs.af-south-1.amazonaws.com/424556617428/nh395', BEDROCK_MODEL_ID: 'not-called',
  LOGIN_URL: 'https://app.naleko.example/sign-in', APP_URL: 'https://app.naleko.example', STATE_TABLE: 'talent-flow-state', HR_EMAIL: 'hr@blackhole.postmarkapp.com',
  HM_IT_EMAIL_MODE: 'TEST_ADDRESS', HM_IT_TEST_EMAIL: 'test@blackhole.postmarkapp.com', INTERVIEW_EMAIL_MODE: 'TEST_ADDRESS', INTERVIEW_TEST_EMAIL: 'test@blackhole.postmarkapp.com',
  CANDIDATE_NOTICE_MODE: 'TEST_ADDRESS', CANDIDATE_NOTICE_TEST_EMAIL: 'test@blackhole.postmarkapp.com',
};

export type WorldIn = { tables?: Tables; cognito?: unknown; secrets?: Record<string, Record<string, string>>; fail?: unknown; extra?: Record<string, unknown> };

function spawn(args: string[], w: WorldIn, env: Record<string, string | undefined>, stdin = '', tag = 'nh-395-'): { status: number | null; stdout: string; stderr: string; dir: string } {
  const dir = mkdtempSync(join(tmpdir(), tag));
  const worldFile = join(dir, 'world.json');
  writeFileSync(worldFile, JSON.stringify({ tables: structuredClone(w.tables ?? emptyTables()), secrets: w.secrets ?? {}, cognito: w.cognito ?? { users: [] }, pageSize: 25, ...(w.fail ? { fail: w.fail } : {}), ...(w.extra ?? {}) }));
  const clean: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) if (v !== undefined) clean[k] = v;
  const r = spawnSync(process.execPath, ['--no-warnings', '--require', join(FAKE_AWS, 'cjs-hook.cjs'), '--import', join(FAKE_AWS, 'register.mjs'), ...args], {
    cwd: dir, encoding: 'utf8', timeout: 60_000, maxBuffer: 64 * 1024 * 1024, input: stdin,
    env: {
      PATH: `${join(FAKE_AWS, 'bin')}:${process.env['PATH'] ?? ''}`, TEN03_WORLD: worldFile, TEN03_WORLD_OUT: join(dir, 'after.json'), AWS_REGION: 'af-south-1',
      AWS_ACCESS_KEY_ID: 'nh395-fake', AWS_SECRET_ACCESS_KEY: 'nh395-fake', POWERTOOLS_DEV: 'false', POWERTOOLS_TRACE_ENABLED: 'false', ...clean,
    },
  });
  return { status: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '', dir };
}

/** Calls `handler` once with `event` in a fresh process (a cold Lambda). `env` replaces ENV when given (null: no setting at all). */
export function run(handler: string, event: unknown, w: WorldIn = {}, env: Record<string, string | undefined> | null = ENV): Run {
  const dir = mkdtempSync(join(tmpdir(), 'nh-395-ev-'));
  const eventFile = join(dir, 'event.json');
  writeFileSync(eventFile, JSON.stringify(event));
  const r = spawn([join(FAKE_AWS, 'run.mjs'), handler, eventFile], w, env ?? {});
  const line = r.stdout.split('\n').find((l) => l.startsWith('@@TEN03@@'));
  if (!line) throw new Error(`the run of ${handler.replace(REPO + '/', '')} printed no result:\n${(r.stdout + r.stderr).slice(-3000)}`);
  const out = JSON.parse(line.slice('@@TEN03@@'.length));
  return { response: out.response, error: out.error, calls: out.calls ?? [], tables: out.tables ?? {}, cognito: out.cognito };
}

export type ScriptRun = { code: number; stdout: string; stderr: string; out: string; tables: Tables; calls: Call[]; lines: string[] };
/** The guided script, once, under the fake AWS, with `stdin` as the operator's typed answers. */
export function script(args: string[], w: WorldIn, stdin = '', env: Record<string, string> = {}): ScriptRun {
  const r = spawn([join(FAKE_AWS, 'script-run.mjs'), SCRIPT, ...args], w, env, stdin, 'nh-395-sc-');
  const after = join(r.dir, 'after.json');
  const done = existsSync(after) ? JSON.parse(readFileSync(after, 'utf8')) : { tables: w.tables ?? {}, calls: [] };
  const out = `${r.stdout}\n${r.stderr}`;
  return { code: r.status ?? 1, stdout: r.stdout, stderr: r.stderr, out, tables: done.tables, calls: done.calls ?? [], lines: out.split('\n').map((l) => l.trim()).filter(Boolean) };
}

export type Step = { fn: string; args?: unknown[] } | { get: string };
export type HelperRun = { results: { ok: boolean; value?: any; undefined?: boolean; error?: { name: string; message: string } }[]; exports: string[]; calls: Call[]; importError?: { message: string } };
/** Imports lambda/shared/paused.mjs in a fresh process and runs the steps in order. */
export function helper(steps: Step[], env: Record<string, string> = {}): HelperRun {
  const dir = mkdtempSync(join(tmpdir(), 'nh-395-h-'));
  const stepsFile = join(dir, 'steps.json');
  writeFileSync(stepsFile, JSON.stringify(steps));
  const r = spawn([join(FAKE_AWS, 'helper-run.mjs'), HELPER, stepsFile], { tables: {} }, env);
  const line = r.stdout.split('\n').find((l) => l.startsWith('@@TEN03@@'));
  if (!line) return { results: [], exports: [], calls: [], importError: { message: (r.stdout + r.stderr).slice(-2000) } };
  return JSON.parse(line.slice('@@TEN03@@'.length));
}

// ---------------------------------------------------------------------------------------------------------------- events

export type Caller = { sub: string; email: string; groups: string[]; tenant?: string | null; paused?: unknown; extra?: Record<string, unknown> };
/** The JWT authorizer's claims, as API Gateway passes an ID token's claims (groups as "[a b]"). `paused` undefined: no claim at all. */
export function claimsOf(c: Caller): Record<string, unknown> {
  return {
    sub: c.sub, email: c.email, email_verified: 'true', token_use: 'id', 'cognito:username': c.sub, 'cognito:groups': `[${c.groups.join(' ')}]`,
    iss: 'https://cognito-idp.af-south-1.amazonaws.com/af-south-1_Nh395Pool', aud: 'nh395client',
    ...(c.tenant === null ? {} : { tenant_id: c.tenant ?? A }),
    ...(c.paused === undefined ? {} : { company_paused: c.paused }),
    ...(c.extra ?? {}),
  };
}
export type Ask = { method?: string; path?: Record<string, string>; body?: unknown; headers?: Record<string, string>; query?: Record<string, string> };
/** An HTTP API (payload 2.0) event for `route` ("PATCH /v1/people/{id}"), with a signed-in caller (or none). */
export function httpEvent(route: string, ask: Ask, caller: Caller | null): any {
  const [method, template] = route.split(' ') as [string, string];
  const rawPath = template.replace(/\{([^}]+)\}/g, (_m, k) => encodeURIComponent(ask.path?.[k] ?? 'x'));
  const query = ask.query ?? {};
  return {
    version: '2.0', routeKey: route, rawPath, rawQueryString: new URLSearchParams(query).toString(),
    headers: { 'content-type': 'application/json', ...(ask.headers ?? {}) },
    ...(Object.keys(query).length ? { queryStringParameters: query } : {}),
    ...(ask.path ? { pathParameters: ask.path } : {}),
    requestContext: {
      http: { method, path: rawPath, protocol: 'HTTP/1.1', sourceIp: '198.51.100.39', userAgent: 'nh-395-acceptance' },
      routeKey: route, stage: '$default', requestId: 'nh395-req',
      ...(caller ? { authorizer: { jwt: { claims: claimsOf(caller), scopes: null } } } : {}),
    },
    ...(ask.body === undefined ? {} : { body: typeof ask.body === 'string' ? ask.body : JSON.stringify(ask.body) }),
    isBase64Encoded: false,
  };
}

/** Every call to an outside service (log lines left out). */
export const awsCalls = (calls: Call[]): Call[] => calls.filter((c) => c.service !== 'log');
export const named = (calls: Call[]): string[] => awsCalls(calls).map((c) => `${c.service} ${c.op ?? ''}${c.table ? ' ' + c.table : c.input?.TableName ? ' ' + c.input.TableName : ''}`.trim());
export const logLines = (calls: Call[]): string[] => calls.filter((c) => c.service === 'log').map((c) => `${typeof c.message === 'string' ? c.message : JSON.stringify(c.message)}${c.extra === undefined ? '' : ' ' + JSON.stringify(c.extra)}`);
/** The answer's status and parsed body. */
export function answer(r: Run): { status: number | undefined; body: any; headers: Record<string, string> } {
  let body: any = r.response?.body;
  try { body = typeof body === 'string' ? JSON.parse(body) : body; } catch { /* not JSON */ }
  return { status: r.response?.statusCode, body, headers: r.response?.headers ?? {} };
}
