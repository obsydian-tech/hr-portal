import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPO } from '../infra-harness';
import { httpEvent } from '../ten-02/lambda-harness';
import { nalekoGroups } from '../nh-389/world';

/**
 * NH-406 (MT-04 follow-up): the add-user route (lambda/adminCreateUser) gives the new sign-in its company. Each run is the real handler (or the
 * real Naleko sign-in trigger, lambda/tenantPreToken), once, in a fresh Node process, against ./fake-aws (nh-390's fake with two marked
 * additions: a DynamoDB failure limited to named tables, and a create answer without the sub). Nothing reaches AWS or any AI. The world is
 * plain data, so one run's result (tables and sign-in pool) can be the next run's start.
 * The seed clean-up (D-406.11) runs scripts/ci/seed-dev.py in python against ./seed-run.py (nh-389's fake boto3 plus the users table and
 * admin_delete_user). Spec: onboarding-cards/specs/NH-406.md. Contract the tests pin: cards/nh-406.md.
 */
export { REPO };
export const FAKE_AWS = join(__dirname, 'fake-aws');
export const FILE = {
  create: join(REPO, 'lambda', 'adminCreateUser', 'index.js'),
  preToken: join(REPO, 'lambda', 'tenantPreToken', 'index.mjs'),
} as const;
export const POOL = 'af-south-1_Nh406Fake';
export const TENANTS = 'naleko-people-dev-tenants';
export const USERS = 'talent-flow-users';
export const A = 'ten_aaaaaaaaaaaaaaaaaaaaaaaaaa';
export const B = 'ten_bbbbbbbbbbbbbbbbbbbbbbbbbb';
export const NOW = '2026-12-14T08:00:00.000Z';
/** The Naleko pool's groups (what Terraform makes there), so a group the body names that the pool lacks is refused as Cognito would. */
export const GROUPS = ['admin', 'hr_staff', 'manager', 'employee', 'guest', 'perm-recruitment', 'perm-it', 'perm-approve-offers', 'e2e-robots', 'it_specialist'];

/** The two Administrators who add people (one per company), and a person of A who already has a sign-in (for the 409 runs). */
export const CALLER = { A: 'sub-admin-a-0001', B: 'sub-admin-b-0002' } as const;
export const EXISTING = { sub: 'sub-existing-a-0003', email: 'zanele.existing@kestrel-nh406.example' } as const;
/** The person every add-user run makes (invented). */
export const NEW_PERSON = { email: 'Thabo.Mokoena@Kestrel-NH406.example', givenName: 'Thabo', familyName: 'Mokoena' } as const;
export const NEW_EMAIL = NEW_PERSON.email.toLowerCase();

type AV = Record<string, any>;
export type Row = Record<string, AV>;
export type Tables = Record<string, Row[]>;
export type User = { username: string; sub?: string; enabled?: boolean; attributes: Record<string, string>; groups: string[]; status?: string; password?: string; created?: string };
export type Cognito = { users: User[]; groups?: string[]; seq?: number };
export type World = { tables: Tables; cognito: Cognito };
export type Call = { service: string; op?: string; input?: any; level?: string; message?: any; table?: string; extra?: any };
export type Run = { response: any; error?: { name?: string; message: string }; calls: Call[]; logs: string[]; tables: Tables; cognito: Cognito; status?: number; body?: any; raw: string; all: string };

const s = (v: string) => ({ S: v });
const card = (id: string, name: string): Row => ({ pk: s(`TENANT#${id}`), sk: s('PROFILE'), tenant_id: s(id), name: s(name), status: s('ACTIVE'), created_at: s('2026-10-01T08:00:00.000Z') });
export const member = (sub: string, id: string): Row => ({ pk: s(`USER#${sub}`), sk: s(`TENANT#${id}`), tenant_id: s(id), created_at: s('2026-10-01T08:00:00.000Z') });
const profile = (sub: string, email: string, company: string): Row => ({
  PK: s(`USER#${sub}`), SK: s('PROFILE'), GSI1PK: s(`EMAIL#${email}`), GSI1SK: s(`USER#${sub}`), userId: s(sub), email: s(email), givenName: s('Zanele'), familyName: s('Existing'),
  fullName: s('Zanele Existing'), roles: { L: [s('HM')] }, activeRole: s('HM'), status: s('ACTIVE'), tenant_id: s(company), createdAt: s(NOW), updatedAt: s(NOW),
});

/** Two companies; each Administrator and the existing person of A have their Member row; the existing person has a users row and a sign-in. */
export function world(): World {
  return {
    tables: {
      [TENANTS]: [card(A, 'Kestrel Freight (Pty) Ltd'), card(B, 'Umoya Water Co'), member(CALLER.A, A), member(CALLER.B, B), member(EXISTING.sub, A)],
      [USERS]: [profile(EXISTING.sub, EXISTING.email, A)],
    },
    cognito: {
      groups: GROUPS,
      seq: 400,
      users: [
        { username: 'admin.a@kestrel-nh406.example', sub: CALLER.A, attributes: { email: 'admin.a@kestrel-nh406.example' }, groups: ['admin', 'hr_staff'], status: 'CONFIRMED' },
        { username: 'admin.b@umoya-nh406.example', sub: CALLER.B, attributes: { email: 'admin.b@umoya-nh406.example' }, groups: ['admin', 'hr_staff'], status: 'CONFIRMED' },
        { username: EXISTING.email, sub: EXISTING.sub, attributes: { email: EXISTING.email }, groups: ['manager'], status: 'CONFIRMED' },
      ],
    },
  };
}

/** The settings Terraform gives adminCreateUser once this card is in. */
export function settings(extra: Record<string, string> = {}): Record<string, string> {
  return { USERS_TABLE_NAME: USERS, COGNITO_POOL_ID: POOL, ENVIRONMENT: 'dev', TENANTS_TABLE: TENANTS, ...extra };
}

export type Caller = { company?: string | null; groups?: string[]; sub?: string; tokenUse?: 'id' | 'access' };
/** The JWT authorizer an Administrator's request arrives with (an ID token of their company, groups as API Gateway hands them over). */
export function authorizer(c: Caller): unknown {
  const company = c.company === undefined ? A : c.company;
  const sub = c.sub ?? (company === B ? CALLER.B : CALLER.A);
  const claims: Record<string, unknown> = {
    sub, email: company === B ? 'admin.b@umoya-nh406.example' : 'admin.a@kestrel-nh406.example', email_verified: 'true', token_use: c.tokenUse ?? 'id',
    'cognito:groups': `[${(c.groups ?? ['admin', 'hr_staff']).join(' ')}]`, iss: `https://cognito-idp.af-south-1.amazonaws.com/${POOL}`,
  };
  if (company !== null) claims['tenant_id'] = company;
  return { jwt: { claims, scopes: null } };
}

export type Opts = { world?: World; env?: Record<string, string>; unset?: string[]; fail?: unknown; extra?: Record<string, unknown>; query?: Record<string, string>; headers?: Record<string, string> };

const logsOf = (calls: Call[]) => calls.filter((c) => c.service === 'log').map((c) => `${c.level} ${typeof c.message === 'string' ? c.message : JSON.stringify(c.message)} ${c.extra ? JSON.stringify(c.extra) : ''}`);

/** One real handler, once, in a fresh process. */
export function runFile(file: string, event: unknown, o: Opts = {}, baseEnv: Record<string, string> = settings()): Run {
  const w = o.world ?? world();
  const dir = mkdtempSync(join(tmpdir(), 'nh-406-'));
  const worldFile = join(dir, 'world.json');
  const eventFile = join(dir, 'event.json');
  writeFileSync(worldFile, JSON.stringify({ tables: w.tables, secrets: {}, cognito: w.cognito, now: NOW, ...(o.fail ? { fail: o.fail } : {}), ...(o.extra ?? {}) }));
  writeFileSync(eventFile, JSON.stringify(event));
  const env = { ...baseEnv, ...(o.env ?? {}) };
  for (const k of o.unset ?? []) delete env[k];
  const r = spawnSync(process.execPath, ['--no-warnings', '--require', join(FAKE_AWS, 'cjs-hook.cjs'), '--import', join(FAKE_AWS, 'register.mjs'), join(FAKE_AWS, 'run.mjs'), file, eventFile], {
    cwd: dir, encoding: 'utf8', timeout: 90_000, maxBuffer: 64 * 1024 * 1024,
    env: { PATH: process.env['PATH'] ?? '', TEN03_WORLD: worldFile, AWS_REGION: 'af-south-1', AWS_ACCESS_KEY_ID: 'nh406-fake', AWS_SECRET_ACCESS_KEY: 'nh406-fake', POWERTOOLS_DEV: 'false', POWERTOOLS_TRACE_ENABLED: 'false', ...env },
  });
  const all = `${r.stdout ?? ''}\n${r.stderr ?? ''}`;
  const line = (r.stdout ?? '').split('\n').find((l) => l.startsWith('@@TEN03@@'));
  if (!line) return { response: undefined, error: { name: 'NoResult', message: all.slice(-3000) }, calls: [], logs: [], tables: w.tables, cognito: w.cognito, raw: '', all };
  const out = JSON.parse(line.slice('@@TEN03@@'.length));
  const calls = (out.calls ?? []) as Call[];
  const logs = logsOf(calls);
  const response = out.response;
  const raw = typeof response?.body === 'string' ? response.body : JSON.stringify(response ?? null);
  let body: any = raw;
  try { body = JSON.parse(raw); } catch { /* not JSON */ }
  return { response, error: out.error, calls, logs, tables: out.tables ?? w.tables, cognito: out.cognito ?? w.cognito, status: Number(response?.statusCode), body, raw, all: [all, ...logs].join('\n') };
}

/** POST /v1/admin/users as a caller, with a body (the new person unless the body says otherwise). */
export function addUser(caller: Caller, body: Record<string, unknown>, o: Opts = {}): Run {
  const event = httpEvent({ authorizer: authorizer(caller), method: 'POST', body: { ...NEW_PERSON, ...body }, query: o.query, headers: o.headers });
  event.routeKey = 'POST /v1/admin/users';
  event.rawPath = '/v1/admin/users';
  event.requestContext.http.path = '/v1/admin/users';
  event.requestContext.routeKey = 'POST /v1/admin/users';
  return runFile(FILE.create, event, o);
}

/** The Naleko pool's sign-in trigger for one sub, as Cognito calls it. `fallback` is SIGN_IN_FALLBACK_TENANT_ID (the safety net). */
export function preToken(sub: string, email: string, w: World, fallback: string | null): Run {
  const event = {
    version: '2', triggerSource: 'TokenGeneration_Authentication', region: 'af-south-1', userPoolId: POOL, userName: email,
    callerContext: { awsSdkVersion: 'aws-sdk-unknown', clientId: 'nh406client' },
    request: { userAttributes: { sub, email, email_verified: 'true' }, groupConfiguration: { groupsToOverride: [], iamRolesToOverride: [], preferredRole: null }, scopes: [] },
    response: { claimsAndScopeOverrideDetails: null },
  };
  return runFile(FILE.preToken, event, { world: w }, { TENANTS_TABLE: TENANTS, ...(fallback ? { SIGN_IN_FALLBACK_TENANT_ID: fallback } : {}) });
}
export const tokenCompany = (r: Run): string | undefined => r.response?.response?.claimsAndScopeOverrideDetails?.idTokenGeneration?.claimsToAddOrOverride?.tenant_id;

// ---- reading a run ----------------------------------------------------------------------------------------------------------------
export const plain = (r: Row): Record<string, any> => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v?.S ?? v?.N ?? v?.BOOL ?? v?.SS ?? v?.L ?? v?.M ?? v]));
export const rows = (w: { tables: Tables }, table: string): Record<string, any>[] => (w.tables[table] ?? []).map(plain);
export const newUser = (r: { cognito: Cognito }) => r.cognito.users.find((u) => u.username.toLowerCase() === NEW_EMAIL);
/** The sub the run made (from the sign-in pool after the run, or from the Cognito answer it got), or ''. */
export const newSub = (r: Run): string => newUser(r)?.sub ?? '';
/** Member rows (pk USER#…, sk TENANT#…) for one sub. */
export const membersOf = (r: { tables: Tables }, sub: string) => rows(r, TENANTS).filter((m) => m['pk'] === `USER#${sub}` && String(m['sk']).startsWith('TENANT#'));
export const cognitoOps = (r: Run) => r.calls.filter((c) => c.service === 'cognito').map((c) => c.op as string);
/** Every outside call in order, as "service op table" (log lines left out). */
export const order = (r: Run) => r.calls.filter((c) => c.service !== 'log').map((c) => `${c.service} ${c.op}${c.table ? ' ' + c.table : ''}`);
export const writes = (r: Run) => r.calls.filter((c) => c.service === 'dynamodb' && /^(PutItem|UpdateItem|DeleteItem|BatchWriteItem|TransactWriteItems)$/.test(c.op ?? ''));
export const describeRun = (r: Run) => `${r.status} ${r.raw.slice(0, 200)}${r.error ? ` (threw ${r.error.name}: ${String(r.error.message).slice(0, 300)})` : ''}`;

// ---- the seed (D-406.11) ------------------------------------------------------------------------------------------------------------
export const SEED = join(REPO, 'scripts', 'ci', 'seed-dev.py');
export const SEED_TENANTS = 'naleko-people-dev-tenants';
export const AC9_EMAIL = 'pepla-e2e-nh406@blackhole.postmarkapp.com';
export type SeedWorld = { tables?: Tables; cognito?: { users?: { naleko?: Record<string, any>; tf?: Record<string, any> }; nosub?: string[] } };
export type SeedOut = { code: number; stdout: string; stderr: string; tables: Tables; cognito: any; calls: any[] };
let counter = 0;
/** Runs scripts/ci/seed-dev.py once against ./seed-run.py. */
export function runSeed(w: SeedWorld = {}): SeedOut {
  const dir = mkdtempSync(join(tmpdir(), `nh-406-seed-${process.pid}-${++counter}-`));
  const world = {
    tables: w.tables ?? {},
    cognito: { users: { naleko: {}, tf: {}, ...(w.cognito?.users ?? {}) }, nosub: w.cognito?.nosub ?? [], groups: { naleko: nalekoGroups(), tf: [] as string[] } },
    secrets: {},
  };
  writeFileSync(join(dir, 'world.json'), JSON.stringify(world));
  const r = spawnSync('python3', ['-I', join(__dirname, 'seed-run.py'), SEED, join(dir, 'world.json'), join(dir, 'after.json')], { cwd: REPO, encoding: 'utf8', timeout: 180_000, maxBuffer: 64 * 1024 * 1024 });
  const after = existsSync(join(dir, 'after.json')) ? JSON.parse(readFileSync(join(dir, 'after.json'), 'utf8')) : null;
  if (!after) throw new Error(`the seed-run fake wrote nothing: ${(r.stderr ?? '').slice(-1500)}`);
  return { code: r.status === 0 ? Number(after.code) : (r.status ?? 1), stdout: r.stdout ?? '', stderr: r.stderr ?? '', tables: after.tables, cognito: after.cognito, calls: after.calls };
}
