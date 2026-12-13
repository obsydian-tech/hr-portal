import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPO } from '../infra-harness';

/**
 * NH-389 (MT-03): the pepla-dev seed (scripts/ci/seed-dev.py) and the logins loader (scripts/ci/load-e2e-logins.py), each run once in a
 * fresh python process against a fake boto3 (./seed-run.py, ./loader-run.py). Nothing reaches AWS or any AI. The fake REMEMBERS what the
 * seed does (users, groups, secrets, rows) so a test can read it back, and the world a run leaves can be fed to the next run.
 * Spec: onboarding-cards/specs/NH-389.md. Card notes: ../../cards/nh-389.md.
 */
export { REPO };

export const SEED = join(REPO, 'scripts', 'ci', 'seed-dev.py');
export const LOADER = join(REPO, 'scripts', 'ci', 'load-e2e-logins.py');
export const TENANTS = 'naleko-people-dev-tenants';
export const MAIL_DOMAIN = 'blackhole.postmarkapp.com';
export const SECRET_PREFIX = 'pepla-dev/e2e/';

type AV = Record<string, any>;
export type Row = Record<string, AV>;
export type Tables = Record<string, Row[]>;
export type CognitoUser = { attrs: Record<string, string>; groups: string[]; password: string | null };
export type CognitoWorld = { groups: { naleko: string[]; tf: string[] }; users: { naleko: Record<string, CognitoUser>; tf: Record<string, CognitoUser> }; nosub: string[] };
export type WorldIn = { tables?: Tables; cognito?: Partial<CognitoWorld> & { groups?: Partial<CognitoWorld['groups']> }; secrets?: Record<string, { username: string; password: string }>; refuseNameUpdateFor?: string[] };
export type World = { tables: Tables; cognito: CognitoWorld; secrets: Record<string, { username: string; password: string }> };
export type Out = { code: number; stdout: string; stderr: string; tables: Tables; cognito: CognitoWorld; secrets: Record<string, { username: string; password: string }>; createdGroups: { pool: string; name: string }[]; createdSecrets: string[]; world: World };

const seedText = (): string => readFileSync(SEED, 'utf8');
const first = (re: RegExp, what: string): string => {
  const m = re.exec(seedText());
  if (!m) throw new Error(`scripts/ci/seed-dev.py has no ${what}`);
  return m[1]!;
};

/** The three dev companies' ids, as the seed and infra/env/dev.tfvars hold them. */
export const A = ((): string => {
  const m = /^\s*founding_tenant_id\s*=\s*"(ten_[0-9a-z]{26})"/m.exec(readFileSync(join(REPO, 'infra', 'env', 'dev.tfvars'), 'utf8'));
  if (!m) throw new Error('infra/env/dev.tfvars has no founding_tenant_id');
  return m[1]!;
})();
export const B = first(/^SECOND_TENANT_ID\s*=\s*"(ten_[0-9a-z]{26})"/m, 'SECOND_TENANT_ID');
export const C = first(/^WALK_TENANT_ID\s*=\s*"(ten_[0-9a-z]{26})"/m, 'WALK_TENANT_ID');
const NS = first(/^NS\s*=\s*uuid\.UUID\("([0-9a-f-]{36})"\)/m, 'NS');

export const login = (role: string): string => `pepla-e2e-${role.toLowerCase()}@${MAIL_DOMAIN}`;
export const subOf = (role: string): string => `sub-${login(role)}`;

/** python's uuid.uuid5(NS, name) */
export function uuid5(name: string, ns: string = NS): string {
  const h = createHash('sha1').update(Buffer.from(ns.replace(/-/g, ''), 'hex')).update(name, 'utf8').digest();
  h[6] = (h[6]! & 0x0f) | 0x50;
  h[8] = (h[8]! & 0x3f) | 0x80;
  const x = h.subarray(0, 16).toString('hex');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}

/** The group names Terraform makes on the Naleko pool (infra/cognito.tf): the only groups the seed may use there. */
export function nalekoGroups(): string[] {
  const tf = readFileSync(join(REPO, 'infra', 'cognito.tf'), 'utf8');
  return [...tf.matchAll(/resource\s+"aws_cognito_user_group"[^{]*\{[^}]*?\bname\s*=\s*"([^"]+)"/g)].map((m) => m[1]!);
}

/** The eight people in DEMO_PEOPLE, as written in the seed file (first, last, department, title, stage). */
export function demoPeople(): { first: string; last: string; dept: string; title: string; stage: string }[] {
  const block = /^DEMO_PEOPLE\s*=\s*\[([\s\S]*?)^\]/m.exec(seedText())?.[1] ?? '';
  return [...block.matchAll(/\(\s*"([^"]+)",\s*"([^"]+)",\s*"([^"]+)",\s*"([^"]+)",\s*"([^"]+)"\s*\)/g)].map((m) => ({ first: m[1]!, last: m[2]!, dept: m[3]!, title: m[4]!, stage: m[5]! }));
}
/** departments.mjs STARTING: the four names every company starts with. */
export function startingNames(): string[] {
  const t = readFileSync(join(REPO, 'scripts', 'tenancy', 'company-seeds', 'departments.mjs'), 'utf8');
  const m = /export const STARTING = \[([^\]]*)\];/.exec(t);
  return [...(m?.[1] ?? '').matchAll(/'([^']+)'/g)].map((x) => x[1]!);
}

const S = (v: string): AV => ({ S: v });
/** A company card as the seed writes it (no modules: the seed sets them). */
export function companyCard(id: string, name: string, extra: Row = {}): Row {
  return { pk: S(`TENANT#${id}`), sk: S('PROFILE'), tenant_id: S(id), name: S(name), status: S('ACTIVE'), country: S('ZA'), created_at: S('2026-11-17T00:00:00Z'), ...extra };
}
/** A department list row as the company list stores it. `ids` give each department a fixed id (stable across a test). */
export function departmentRow(id: string, version: number, deps: { id: string; name: string }[]): Row {
  return {
    pk: S(`TENANT#${id}`), sk: S('DEPARTMENTS'), tenant_id: S(id), version: { N: String(version) },
    departments: { L: deps.map((d) => ({ M: { id: S(d.id), name: S(d.name), status: S('ACTIVE') } })) },
    updated_at: S('2026-12-01T00:00:00Z'), updated_by: S('fixture'),
  };
}
/** A fixed, well-formed department id: dep_ then 26 Crockford characters. */
export const depId = (n: number): string => `dep_01FIXTURE${String(n).padStart(13, '0')}`;

let counter = 0;
/** Runs scripts/ci/seed-dev.py once. A second run takes the first run's `world`. */
export function runSeed(w: WorldIn = {}): Out {
  const dir = mkdtempSync(join(tmpdir(), `nh-389-seed-${process.pid}-${++counter}-`));
  const groups = { naleko: nalekoGroups(), tf: [] as string[], ...(w.cognito?.groups ?? {}) };
  const world = {
    tables: w.tables ?? {},
    cognito: { users: { naleko: {}, tf: {} }, nosub: [], ...(w.cognito ?? {}), groups },
    secrets: w.secrets ?? {},
    ...(w.refuseNameUpdateFor ? { refuseNameUpdateFor: w.refuseNameUpdateFor } : {}),
  };
  writeFileSync(join(dir, 'world.json'), JSON.stringify(world));
  const r = spawnSync('python3', ['-I', join(__dirname, 'seed-run.py'), SEED, join(dir, 'world.json'), join(dir, 'after.json')], { cwd: REPO, encoding: 'utf8', timeout: 180_000, maxBuffer: 64 * 1024 * 1024 });
  const after = existsSync(join(dir, 'after.json')) ? JSON.parse(readFileSync(join(dir, 'after.json'), 'utf8')) : null;
  if (!after) throw new Error(`the seed-run fake wrote nothing: ${(r.stderr ?? '').slice(-1500)}`);
  const code = r.status === 0 ? Number(after.code) : (r.status ?? 1);
  return {
    code, stdout: r.stdout ?? '', stderr: r.stderr ?? '',
    tables: after.tables, cognito: after.cognito, secrets: after.secrets,
    createdGroups: after.created_groups, createdSecrets: after.created_secrets,
    world: { tables: after.tables, cognito: after.cognito, secrets: after.secrets },
  };
}

export const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
export const lines = (o: Out): string[] => `${o.stdout}\n${o.stderr}`.split('\n');
export const warnings = (o: Out): string[] => lines(o).filter((l) => /^warning/i.test(l.trim()));

// ---------------------------------------------------------------- reading what a run left

export const tenantRows = (o: Out): Row[] => o.tables[TENANTS] ?? [];
export const cardOf = (o: Out, id: string): Row | undefined => tenantRows(o).find((r) => r['pk']?.S === `TENANT#${id}` && r['sk']?.S === 'PROFILE');
export const deptRowOf = (o: Out, id: string): Row | undefined => tenantRows(o).find((r) => r['pk']?.S === `TENANT#${id}` && r['sk']?.S === 'DEPARTMENTS');
export const deptsOf = (o: Out, id: string): { version: number; names: string[]; items: { id: string; name: string; status: string }[] } | null => {
  const row = deptRowOf(o, id);
  if (!row) return null;
  const items = (row['departments']?.L ?? []).map((d: AV) => ({ id: d.M.id.S as string, name: d.M.name.S as string, status: d.M.status.S as string }));
  return { version: Number(row['version']?.N), names: items.map((d: { name: string }) => d.name), items };
};
/** Every Member row: which login (by its sub) belongs to which company. */
export const memberRows = (o: Out): { sub: string; tenant: string; row: Row }[] =>
  tenantRows(o).filter((r) => String(r['pk']?.S).startsWith('USER#') && String(r['sk']?.S).startsWith('TENANT#'))
    .map((row) => ({ sub: String(row['pk']!.S).slice('USER#'.length), tenant: String(row['sk']!.S).slice('TENANT#'.length), row }));
export const employeesOf = (o: Out): Row[] => o.tables['employees'] ?? [];
export const tenantOfRow = (r: Row): string => String(r['tenant_id']?.S ?? '');
export const moduleSet = (r: Row | undefined): string[] => [...(r?.['modules']?.SS ?? [])].sort();

// ---------------------------------------------------------------- the logins loader

export type LoaderOut = { code: number; stdout: string; stderr: string; env: Record<string, string>; envText: string; requested: string[] };
/** The password the loader's fake hands out for a secret (so a test can look for it in the output). */
export const fakePassword = (role: string): string => `Pp1!fake-${role}-secret`;
export function runLoader(account = '424556617428'): LoaderOut {
  const dir = mkdtempSync(join(tmpdir(), `nh-389-loader-${process.pid}-${++counter}-`));
  const envFile = join(dir, 'github-env.txt');
  writeFileSync(envFile, '');
  const r = spawnSync('python3', ['-I', join(__dirname, 'loader-run.py'), LOADER, join(dir, 'out.json')], {
    cwd: REPO, encoding: 'utf8', timeout: 60_000, env: { PATH: process.env['PATH'] ?? '', GITHUB_ENV: envFile, FAKE_ACCOUNT: account },
  });
  const out = existsSync(join(dir, 'out.json')) ? JSON.parse(readFileSync(join(dir, 'out.json'), 'utf8')) : { code: 1, requested: [] };
  const envText = readFileSync(envFile, 'utf8');
  const env = Object.fromEntries(envText.split('\n').filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
  return { code: r.status === 0 ? Number(out.code) : (r.status ?? 1), stdout: r.stdout ?? '', stderr: r.stderr ?? '', env, envText, requested: out.requested ?? [] };
}
