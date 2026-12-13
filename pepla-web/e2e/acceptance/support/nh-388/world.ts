import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPO } from '../infra-harness';
import { A, B, MAIL, SUB, STAFF, TENANTS } from '../ten-02/world';
import { httpEvent, jwtAuthorizer } from '../ten-02/lambda-harness';

/**
 * NH-388 (MT-02) step A, the server half: GET /v1/company on the getCompanyModules Lambda (spec step A items 1 to 4, D-388.2).
 * Each call runs the real handler (lambda/getCompanyModules/index.mjs) once, in a fresh Node process (a cold Lambda, so the
 * 60-second cache never carries between calls), against ./fake-aws (nh-369's copy, unchanged). Nothing reaches AWS or any AI.
 * Spec: onboarding-cards/specs/NH-388.md. Card notes: ../../cards/nh-388.md.
 */
export { REPO, A, B, TENANTS };
export const HANDLER = join(REPO, 'lambda', 'getCompanyModules', 'index.mjs');
const FAKE_AWS = join(__dirname, 'fake-aws');

/** The sample company names on the server side (T-388.2): none is a name the app tests use, so a leak is plain. */
export const CARD_NAME = { A: 'Kestrel Freight (Pty) Ltd', B: 'Umoya Water Co' };

type AV = Record<string, any>;
export type Row = Record<string, AV>;

/** A company card (TENANT#<id> / PROFILE) as the seed and the back-fill write it. `name: null` leaves the name out. */
export function card(o: { id: string; name?: string | null; status?: string | null; tenant?: string; modules?: string[]; founding?: boolean }): Row {
  const r: Row = { pk: { S: `TENANT#${o.id}` }, sk: { S: 'PROFILE' }, tenant_id: { S: o.tenant ?? o.id }, country: { S: 'ZA' }, created_at: { S: '2026-11-16T00:00:00Z' } };
  if (o.name !== null) r['name'] = { S: o.name ?? (o.id === B ? CARD_NAME.B : CARD_NAME.A) };
  if (o.status !== null) r['status'] = { S: o.status ?? 'ACTIVE' };
  if (o.modules) r['modules'] = { SS: o.modules };
  if (o.founding) r['founding'] = { BOOL: true };
  return r;
}
/** The membership rows the company list also holds (never a company card). */
const member = (sub: string, id: string): Row => ({ pk: { S: `USER#${sub}` }, sk: { S: `TENANT#${id}` }, tenant_id: { S: id } });

/** Companies A (founding, no modules attribute) and B (onboarding), plus membership rows. */
export function cards(): Row[] {
  return [card({ id: A, founding: true }), card({ id: B, modules: ['onboarding'] }), member(SUB.hrA, A), member(SUB.hrB, B)];
}

export type Who = 'hrA' | 'hrB' | 'empA' | 'guestA' | 'managerA' | 'adminA' | 'noTenant';
export function authorizer(who: Who): unknown {
  const base = (sub: string, email: string, tenant: string | undefined, groups: string) =>
    jwtAuthorizer({ sub, email, email_verified: 'true', 'cognito:groups': groups, ...(tenant ? { tenant_id: tenant } : {}) });
  switch (who) {
    case 'hrA': return base(SUB.hrA, MAIL.hrA, A, '[hr_staff]');
    case 'hrB': return base(SUB.hrB, MAIL.hrB, B, '[hr_staff]');
    case 'empA': return base(SUB.a1, MAIL.a1, A, '[employee]');
    case 'guestA': return base('sub-guest-a', 'guest@company-a.example', A, '[guest]');
    case 'managerA': return base('sub-manager-a', 'manager@company-a.example', A, '[manager]');
    case 'adminA': return base('sub-admin-a', 'admin@company-a.example', A, '[admin]');
    case 'noTenant': return jwtAuthorizer({ sub: SUB.hrA, email: MAIL.hrA, email_verified: 'true', 'cognito:groups': '[hr_staff]', 'custom:staff_id': STAFF.hrA });
    default: throw new Error(who);
  }
}

export type Call = { service: string; op?: string; input?: any; level?: string; message?: string };
export type Run = { status: number; body: any; raw: string; headers: Record<string, string>; error?: { name?: string; message: string }; calls: Call[]; logs: string[]; dynamo: Call[] };

/** The route the event is for: 'company' (GET /v1/company), 'modules' (GET /v1/company/modules) or 'none' (no route fields at all). */
export type Ask = { route?: 'company' | 'modules' | 'none'; who?: Who; query?: Record<string, string>; headers?: Record<string, string>; body?: unknown; path?: Record<string, string> };

export function call(a: Ask, w: { rows?: Row[]; fail?: unknown } = {}): Run {
  const route = a.route ?? 'company';
  const path = route === 'modules' ? '/v1/company/modules' : '/v1/company';
  const event = httpEvent({ authorizer: authorizer(a.who ?? 'hrA'), query: a.query, headers: a.headers, body: a.body, path: a.path });
  if (route === 'none') {
    delete event.routeKey; delete event.rawPath; delete event.requestContext.routeKey; delete event.requestContext.http.path;
  } else {
    event.routeKey = `GET ${path}`;
    event.rawPath = path;
    event.requestContext.routeKey = `GET ${path}`;
    event.requestContext.http.path = path;
  }
  const dir = mkdtempSync(join(tmpdir(), 'nh-388-'));
  const worldFile = join(dir, 'world.json');
  const eventFile = join(dir, 'event.json');
  writeFileSync(worldFile, JSON.stringify({ tables: { [TENANTS]: w.rows ?? cards() }, secrets: {}, cognito: { users: [] }, tablesOut: false, ...(w.fail ? { fail: w.fail } : {}) }));
  writeFileSync(eventFile, JSON.stringify(event));
  const r = spawnSync(process.execPath, ['--no-warnings', '--require', join(FAKE_AWS, 'cjs-hook.cjs'), '--import', join(FAKE_AWS, 'register.mjs'), join(FAKE_AWS, 'run.mjs'), HANDLER, eventFile], {
    cwd: dir, encoding: 'utf8', timeout: 60_000, maxBuffer: 64 * 1024 * 1024,
    env: { PATH: process.env['PATH'] ?? '', TEN03_WORLD: worldFile, AWS_REGION: 'af-south-1', AWS_ACCESS_KEY_ID: 'nh388-fake', AWS_SECRET_ACCESS_KEY: 'nh388-fake', TENANTS_TABLE: TENANTS, LEGACY_TENANT_ID: A, POWERTOOLS_DEV: 'false', POWERTOOLS_TRACE_ENABLED: 'false' },
  });
  const all = `${r.stdout ?? ''}\n${r.stderr ?? ''}`;
  const line = (r.stdout ?? '').split('\n').find((l) => l.startsWith('@@TEN03@@'));
  if (!line) return { status: NaN, body: null, raw: '', headers: {}, error: { name: 'NoResult', message: all.slice(-3000) }, calls: [], logs: [], dynamo: [] };
  const out = JSON.parse(line.slice('@@TEN03@@'.length));
  const response = out.response;
  const raw = typeof response?.body === 'string' ? response.body : JSON.stringify(response?.body ?? null);
  let body: unknown = raw;
  try { body = JSON.parse(raw); } catch { /* not JSON */ }
  const calls = (out.calls ?? []) as Call[];
  const logs = calls.filter((c) => c.service === 'log').map((c) => String(c.message ?? JSON.stringify(c)));
  const headers = Object.fromEntries(Object.entries((response?.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), String(v)]));
  return { status: Number(response?.statusCode), body, raw, headers, error: out.error, calls, logs, dynamo: calls.filter((c) => c.service === 'dynamodb') };
}

/** Runs scripts/ci/seed-dev.py against MOD-01's fake boto3 (support/mod-01/seed-run.py, frozen) and gives back the company cards. */
export function runSeed(rows: Row[]): { code: number; cards: Row[]; stderr: string } {
  const dir = mkdtempSync(join(tmpdir(), 'nh-388-seed-'));
  writeFileSync(join(dir, 'world.json'), JSON.stringify({ tables: { [TENANTS]: rows } }));
  const r = spawnSync('python3', ['-I', join(__dirname, '..', 'mod-01', 'seed-run.py'), join(REPO, 'scripts', 'ci', 'seed-dev.py'), join(dir, 'world.json'), join(dir, 'after.json')], { encoding: 'utf8', timeout: 120_000 });
  const after = existsSync(join(dir, 'after.json')) ? JSON.parse(readFileSync(join(dir, 'after.json'), 'utf8')) : { code: 1, tables: {} };
  const all = (after.tables?.[TENANTS] ?? []) as Row[];
  return { code: r.status === 0 ? after.code : (r.status ?? 1), cards: all.filter((x) => x['sk']?.S === 'PROFILE'), stderr: `${r.stderr ?? ''}`.slice(-2000) };
}

/** infra/env/dev.tfvars founding_tenant_id, the company the dev seed writes first. */
export function devFoundingId(): string {
  const m = /^\s*founding_tenant_id\s*=\s*"(ten_[0-9a-z]{26})"/m.exec(readFileSync(join(REPO, 'infra', 'env', 'dev.tfvars'), 'utf8'));
  if (!m) throw new Error('infra/env/dev.tfvars has no founding_tenant_id');
  return m[1]!;
}
/** Company B's card name exactly as scripts/ci/seed-dev.py writes it (AC-A15 reads it there, so MT-03's rename does not move the test). */
export function seedCompanyBName(): string {
  const seed = readFileSync(join(REPO, 'scripts', 'ci', 'seed-dev.py'), 'utf8');
  const id = /^SECOND_TENANT_ID\s*=\s*"(ten_[0-9a-z]{26})"/m.exec(seed)?.[1];
  if (!id) throw new Error('seed-dev.py has no SECOND_TENANT_ID');
  const rows = runSeed([]).cards;
  const b = rows.find((r) => r['tenant_id']?.S === id);
  const name = b?.['name']?.S;
  if (!name) throw new Error('the seed wrote no name for company B');
  return name;
}
