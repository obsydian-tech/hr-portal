import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPO } from '../infra-harness';
import { httpEvent, jwtAuthorizer } from '../ten-02/lambda-harness';
import type { Call, Cognito, Row, Run, Tables, World } from '../nh-390/world';

/**
 * NH-391 (MT-05) step A: the company details routes, GET and PATCH /v1/admin/company/details, on the new manageCompany Lambda.
 * Each call runs the real handler (lambda/manageCompany/index.mjs) once, in a fresh Node process (a cold Lambda), against
 * ./fake-aws (nh-390's, with one marked addition: a Query on a table answers in sort key order). Nothing reaches AWS, Postmark or any AI.
 * The world is plain data: a run's tables are the next run's start. Spec: onboarding-cards/specs/NH-391.md step A. Card: cards/nh-391.md.
 *
 * Company A is "Kestrel Freight (Pty) Ltd" (the founding company), B "Umoya Water Co". Every name, address and number here is
 * made up for the tests. The Administrators' sign-in ids are UUIDs, as Cognito's are (namesOf looks up only those).
 */
export type { Call, Cognito, Row, Run, Tables, World };
export const FAKE_AWS = join(__dirname, 'fake-aws');
export const HANDLER = join(REPO, 'lambda', 'manageCompany', 'index.mjs');
export const SHARED = join(REPO, 'lambda', 'shared', 'company-details.mjs');
export const POOL = 'af-south-1_Nh391Fake';
export const TENANTS = 'naleko-people-dev-tenants';
export const A = 'ten_aaaaaaaaaaaaaaaaaaaaaaaaaa';
export const B = 'ten_bbbbbbbbbbbbbbbbbbbbbbbbbb';
export const NAME = { A: 'Kestrel Freight (Pty) Ltd', B: 'Umoya Water Co' } as const;
export const NOW = '2026-12-14T08:00:00.000Z';
export const OPERATOR = 'arn:aws:sts::424556617428:assumed-role/nh391-operator/nh391-test';
/** Sign-in ids (subs). adminA2 is a second Administrator of A; nameless has no name in the pool; adminB is B's. */
export const SUB = {
  adminA: '0a391a01-1111-4111-8111-aaaaaaaaaa01',
  adminA2: '0a391a02-1111-4111-8111-aaaaaaaaaa02',
  nameless: '0a391a03-1111-4111-8111-aaaaaaaaaa03',
  adminB: '0b391b01-2222-4222-8222-bbbbbbbbbb01',
  hrA: '0a391a04-1111-4111-8111-aaaaaaaaaa04',
} as const;
export const MAIL = {
  adminA: 'lindiwe.admin@kestrel-test.example',
  adminA2: 'sipho.admin@kestrel-test.example',
  nameless: 'nameless.admin@kestrel-test.example',
  adminB: 'zanele.admin@umoya-test.example',
  hrA: 'thandi.hr@kestrel-test.example',
} as const;
export const PERSON = { adminA: 'Lindiwe Dlamini', adminA2: 'Sipho Nkosi', adminB: 'Zanele Mokoena' } as const;

const s = (v: string) => ({ S: v });
const ss = (v: string[]) => ({ SS: v });

/** A company card as the seed, the back-fill and createCompany write it (no details_version, no size, number or address). */
export function card(id: string, name: string, extra: Row = {}): Row {
  return { pk: s(`TENANT#${id}`), sk: s('PROFILE'), tenant_id: s(id), name: s(name), country: s('ZA'), status: s('ACTIVE'), created_at: s('2026-10-01T08:00:00.000Z'), ...extra };
}
const member = (sub: string, id: string): Row => ({ pk: s(`USER#${sub}`), sk: s(`TENANT#${id}`), tenant_id: s(id), created_at: s('2026-10-01T08:00:00.000Z') });
/** NH-390's CREATED line: by is the operator's AWS identity, admin_sub the first Administrator. */
export const created = (id: string, at: string, adminSub: string): Row => ({
  pk: s(`TENANT#${id}`), sk: s(`HISTORY#${at}#01JF0000000000000000000000`), tenant_id: s(id), kind: s('CREATED'), by: s(OPERATOR), how: s('naleko-script'), at: s(at), admin_sub: s(adminSub),
});
/** A DETAILS line as step A writes it (for planting history). */
export function details(id: string, at: string, by: string, changes: { field: string; from: string | null; to: string | null }[], ulid = '01JF1111111111111111111111'): Row {
  const v = (x: string | null) => (x === null ? { NULL: true } : s(x));
  return {
    pk: s(`TENANT#${id}`), sk: s(`HISTORY#${at}#${ulid}`), tenant_id: s(id), kind: s('DETAILS'), by: s(by), at: s(at),
    changes: { L: changes.map((c) => ({ M: { field: s(c.field), from: v(c.from), to: v(c.to) } })) },
  };
}

/** Companies A (founding, modules) and B, each with Members, a CREATED line and one MODULES# row on A. */
export function world(o: { cardA?: Row; cardB?: Row; rows?: Row[] } = {}): World {
  const tables: Tables = {
    [TENANTS]: [
      o.cardA ?? card(A, NAME.A, { founding: { BOOL: true }, modules: ss(['onboarding', 'recruitment']), created_by: s(OPERATOR), how: s('naleko-script') }),
      o.cardB ?? card(B, NAME.B, { modules: ss(['onboarding']), created_by: s(OPERATOR), how: s('naleko-script') }),
      member(SUB.adminA, A), member(SUB.adminA2, A), member(SUB.nameless, A), member(SUB.hrA, A), member(SUB.adminB, B),
      created(A, '2026-10-01T08:00:00.000Z', SUB.adminA),
      created(B, '2026-10-02T08:00:00.000Z', SUB.adminB),
      { pk: s(`TENANT#${A}`), sk: s('MODULES#2026-11-01T08:00:00.000Z#01JF2222222222222222222222'), tenant_id: s(A), from: { L: [] }, to: { L: [s('onboarding')] }, by: s(SUB.adminA) },
      ...(o.rows ?? []),
    ],
  };
  const user = (sub: string, email: string, given: string | null, family: string | null, groups: string[]) => ({
    username: sub, sub, enabled: true, status: 'CONFIRMED', password: 'x', created: '2026-10-01T08:00:00.000Z', groups,
    attributes: { sub, email, ...(given ? { given_name: given } : {}), ...(family ? { family_name: family } : {}) },
  });
  const cognito: Cognito = {
    groups: ['admin', 'hr_staff', 'employee', 'manager', 'guest'],
    users: [
      user(SUB.adminA, MAIL.adminA, 'Lindiwe', 'Dlamini', ['admin', 'hr_staff']),
      user(SUB.adminA2, MAIL.adminA2, 'Sipho', 'Nkosi', ['admin']),
      user(SUB.nameless, MAIL.nameless, null, null, ['admin']),
      user(SUB.adminB, MAIL.adminB, 'Zanele', 'Mokoena', ['admin', 'hr_staff']),
      user(SUB.hrA, MAIL.hrA, 'Thandi', 'Hr', ['hr_staff']),
    ],
  } as Cognito;
  return { tables, cognito };
}

/** The settings Terraform gives manageCompany. */
export function env(extra: Record<string, string> = {}): Record<string, string> {
  return { TENANTS_TABLE: TENANTS, COGNITO_POOL_ID: POOL, LEGACY_TENANT_ID: A, ...extra };
}

export type Who = keyof typeof SUB | 'none';
/** The JWT claims API Gateway passes for an ID token. `groups` replaces the person's groups; `token_use: 'access'` makes it an access token. */
export function claims(who: Who, over: Record<string, unknown> = {}): Record<string, unknown> {
  const base: Record<string, [string, string, string]> = {
    adminA: [SUB.adminA, MAIL.adminA, A], adminA2: [SUB.adminA2, MAIL.adminA2, A], nameless: [SUB.nameless, MAIL.nameless, A], adminB: [SUB.adminB, MAIL.adminB, B], hrA: [SUB.hrA, MAIL.hrA, A],
  };
  const [sub, email, tenant] = base[who === 'none' ? 'adminA' : who]!;
  const groups = who === 'hrA' ? '[hr_staff]' : '[admin hr_staff]';
  return { sub, email, email_verified: 'true', token_use: 'id', 'cognito:groups': groups, ...(who === 'none' ? {} : { tenant_id: tenant }), ...over };
}

export type Ask = { who?: Who; claims?: Record<string, unknown>; body?: unknown; rawBody?: string; query?: Record<string, string>; headers?: Record<string, string>; path?: Record<string, string> };
export type Opts = { world?: World; fail?: unknown; extra?: Record<string, unknown>; env?: Record<string, string>; now?: string };

function event(method: 'GET' | 'PATCH', a: Ask): any {
  const e = httpEvent({ authorizer: jwtAuthorizer(a.claims ?? claims(a.who ?? 'adminA')), body: a.rawBody ?? a.body, query: a.query, headers: a.headers, path: a.path });
  e.requestContext.http.method = method;
  e.requestContext.http.path = '/v1/admin/company/details';
  e.requestContext.routeKey = `${method} /v1/admin/company/details`;
  e.routeKey = `${method} /v1/admin/company/details`;
  e.rawPath = '/v1/admin/company/details';
  if (a.rawBody !== undefined) e.body = a.rawBody;
  return e;
}
const logsOf = (calls: Call[]) => calls.filter((c) => c.service === 'log').map((c) => `${c.level} ${typeof c.message === 'string' ? c.message : JSON.stringify(c.message)} ${(c as any).extra ? JSON.stringify((c as any).extra) : ''}`);

/** Any handler file, once, in a fresh process, against ./fake-aws, with the settings given. */
export function runFile(file: string, ev: unknown, o: Opts = {}, settings: Record<string, string> = env()): Run {
  const w = o.world ?? world();
  const dir = mkdtempSync(join(tmpdir(), 'nh-391-'));
  const worldFile = join(dir, 'world.json');
  const eventFile = join(dir, 'event.json');
  writeFileSync(worldFile, JSON.stringify({ tables: w.tables, secrets: {}, cognito: w.cognito, now: o.now ?? NOW, ...(o.fail ? { fail: o.fail } : {}), ...(o.extra ?? {}) }));
  writeFileSync(eventFile, JSON.stringify(ev));
  const r = spawnSync(process.execPath, ['--no-warnings', '--require', join(FAKE_AWS, 'cjs-hook.cjs'), '--import', join(FAKE_AWS, 'register.mjs'), join(FAKE_AWS, 'run.mjs'), file, eventFile], {
    cwd: dir, encoding: 'utf8', timeout: 90_000, maxBuffer: 64 * 1024 * 1024,
    env: { PATH: process.env['PATH'] ?? '', TEN03_WORLD: worldFile, AWS_REGION: 'af-south-1', AWS_ACCESS_KEY_ID: 'nh391-fake', AWS_SECRET_ACCESS_KEY: 'nh391-fake', POWERTOOLS_DEV: 'false', POWERTOOLS_TRACE_ENABLED: 'false', ...settings, ...(o.env ?? {}) },
  });
  const all = `${r.stdout ?? ''}\n${r.stderr ?? ''}`;
  const line = (r.stdout ?? '').split('\n').find((l) => l.startsWith('@@TEN03@@'));
  if (!line) return { response: undefined, error: { name: 'NoResult', message: all.slice(-3000) }, calls: [], logs: [], tables: w.tables, cognito: w.cognito, mail: [], all, raw: '' };
  const out = JSON.parse(line.slice('@@TEN03@@'.length));
  const calls = (out.calls ?? []) as Call[];
  const logs = logsOf(calls);
  const response = out.response;
  const raw = typeof response?.body === 'string' ? response.body : JSON.stringify(response ?? null);
  let body: any = raw;
  try { body = JSON.parse(raw); } catch { /* not JSON */ }
  const mail = calls.filter((c) => c.service === 'postmark').map((c) => c.message);
  return { response, error: out.error, calls, logs, tables: out.tables ?? w.tables, cognito: out.cognito ?? w.cognito, mail, all: [raw, ...logs].join('\n'), status: Number(response?.statusCode), body, raw };
}
/** One real call of manageCompany, once, in a fresh process. */
export function call(method: 'GET' | 'PATCH', a: Ask = {}, o: Opts = {}): Run {
  return runFile(HANDLER, event(method, a), o);
}
export const read = (a: Ask = {}, o: Opts = {}) => call('GET', a, o);
export const save = (body: unknown, a: Ask = {}, o: Opts = {}) => call('PATCH', { ...a, body }, o);
/** The World a run leaves behind. */
export const after = (r: Run): World => ({ tables: r.tables, cognito: r.cognito });

// ---- reading a world --------------------------------------------------------------------------------------------------------------
export const plain = (r: Row): Record<string, any> => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v?.S ?? v?.N ?? v?.BOOL ?? v?.SS ?? v?.L ?? v?.M ?? (v?.NULL ? null : v)]));
export const rows = (w: { tables: Tables }) => (w.tables[TENANTS] ?? []).map(plain);
export const cardRow = (w: { tables: Tables }, id: string) => (w.tables[TENANTS] ?? []).find((r) => r['pk']?.S === `TENANT#${id}` && r['sk']?.S === 'PROFILE');
export const cardOf = (w: { tables: Tables }, id: string) => { const r = cardRow(w, id); return r ? plain(r) : undefined; };
export const historyOf = (w: { tables: Tables }, id: string) => rows(w).filter((r) => r['pk'] === `TENANT#${id}` && String(r['sk']).startsWith('HISTORY#'));
/** The `changes` of a stored DETAILS line as plain { field, from, to }. */
export const changesOf = (line: Record<string, any>) => ((line['changes'] ?? []) as any[]).map((c) => ({ field: c.M.field.S, from: c.M.from.NULL ? null : c.M.from.S, to: c.M.to.NULL ? null : c.M.to.S }));
/** Every DynamoDB / Cognito call the run made. */
export const awsCalls = (r: Run) => r.calls.filter((c) => c.service !== 'log' && c.service !== 'http');
export const writes = (r: Run) => r.calls.filter((c) => c.service === 'dynamodb' && /^(PutItem|UpdateItem|DeleteItem|BatchWriteItem|TransactWriteItems)$/.test(c.op ?? ''));
export const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
/** The answer, every log line and every call's input, as one text (to look for a value that must not be there). */
export const everything = (r: Run) => [r.raw, ...r.logs, JSON.stringify(r.calls.filter((c) => c.service === 'log' || c.service === 'http'))].join('\n');
