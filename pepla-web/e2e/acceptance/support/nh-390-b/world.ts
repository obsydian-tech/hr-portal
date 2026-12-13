import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPO } from '../infra-harness';

/**
 * NH-390 step B (MT-04): the read-only check tool scripts/tenancy/check-sign-ins-have-company.mjs, run once, in a fresh Node process, against
 * ./fake-aws (nh-390's fake with two marked additions: ListUserPools, and a pool per id with its own users). Nothing reaches AWS or any AI.
 * The world is plain data: two sign-in pools and the company list. Contract the tests pin: cards/nh-390-b.md. Spec: onboarding-cards/specs/NH-390.md step B.
 */
export { REPO };
export const FAKE_AWS = join(__dirname, 'fake-aws');
export const TOOL = join(REPO, 'scripts', 'tenancy', 'check-sign-ins-have-company.mjs');
export const TENANTS = 'naleko-people-dev-tenants';
export const A = 'ten_aaaaaaaaaaaaaaaaaaaaaaaaaa';
export const B = 'ten_bbbbbbbbbbbbbbbbbbbbbbbbbb';
export const NALEKO_POOL = { id: 'af-south-1_Nh390bNal', name: 'naleko-dev-user-pool' };
export const TF_POOL = { id: 'af-south-1_Nh390bTf', name: 'talent-flow-user-pool' };

type AV = Record<string, any>;
export type Row = Record<string, AV>;
export type PoolUser = { username: string; sub: string; enabled?: boolean; status?: string; attributes: Record<string, string>; groups: string[] };
export type Pools = Record<string, { name: string; users: PoolUser[] }>;
export type World = { tables: Record<string, Row[]>; cognito: { users: PoolUser[]; groups?: string[]; pools: Pools } };
export type Call = { service: string; op?: string; input?: any; level?: string; message?: any; table?: string };
export type ToolRun = { code: number; stdout: string; stderr: string; out: string; world: World; calls: Call[]; lines: string[] };

const s = (v: string) => ({ S: v });
export const member = (sub: string, tenant: string): Row => ({ pk: s(`USER#${sub}`), sk: s(`TENANT#${tenant}`), tenant_id: s(tenant), created_at: s('2026-10-01T08:00:00.000Z') });
export const card = (id: string, name: string): Row => ({ pk: s(`TENANT#${id}`), sk: s('PROFILE'), tenant_id: s(id), name: s(name), status: s('ACTIVE'), created_at: s('2026-10-01T08:00:00.000Z') });
/** A live pending move row of a TalentFlow person (key MIGRATE#<email>, as lambda/tenantPreToken reads it). */
export const pending = (email: string, tenant: string): Row => ({ pk: s(`MIGRATE#${email}`), sk: s(`TENANT#${tenant}`), legacy_user_id: s('tf-old-id'), groups: { L: [s('employee')] }, expires_at: { N: String(Math.floor(Date.now() / 1000) + 86400) } });

/** Names and addresses the tool must never print (invented test data; the words are unlikely in any report line). */
export const PEOPLE = [
  { sub: 'sub-aa-0001', given: 'Zinhle', family: 'Qwertyuiop', email: 'zinhle.qwertyuiop@kestrel-nh390b.example' },
  { sub: 'sub-bb-0002', given: 'Mandla', family: 'Asdfghjkl', email: 'mandla.asdfghjkl@kestrel-nh390b.example' },
  { sub: 'sub-cc-0003', given: 'Palesa', family: 'Zxcvbnmm', email: 'palesa.zxcvbnmm@kestrel-nh390b.example' },
  { sub: 'sub-dd-0004', given: 'Tumi', family: 'Poiuytrew', email: 'tumi.poiuytrew@kestrel-nh390b.example' },
  { sub: 'sub-ee-0005', given: 'Neo', family: 'Lkjhgfdsa', email: 'neo.lkjhgfdsa@kestrel-nh390b.example' },
  { sub: 'sub-ff-0006', given: 'Sizwe', family: 'Mnbvcxzlk', email: 'sizwe.mnbvcxzlk@kestrel-nh390b.example' },
];
export const user = (p: { sub: string; given: string; family: string; email: string }, groups: string[] = ['employee']): PoolUser => ({
  username: p.email, sub: p.sub, status: 'CONFIRMED', attributes: { email: p.email, given_name: p.given, family_name: p.family, 'custom:staff_id': 'STAFF-SECRET-77' }, groups,
});

/** Two pools and the company list. `naleko` and `tf` are the people of each pool, `rows` extra company-list rows. */
export function world(naleko: PoolUser[], tf: PoolUser[], rows: Row[] = []): World {
  return {
    tables: { [TENANTS]: [card(A, 'Kestrel Freight (Pty) Ltd'), card(B, 'Umoya Water Co'), ...rows] },
    cognito: { users: [], groups: ['employee'], pools: { [NALEKO_POOL.id]: { name: NALEKO_POOL.name, users: naleko }, [TF_POOL.id]: { name: TF_POOL.name, users: tf } } },
  };
}

export type Opts = { env?: Record<string, string>; fail?: unknown; extra?: Record<string, unknown>; stdin?: string };

/** The check tool, once, under the fake AWS. `args` are its command-line words. */
export function tool(args: string[], w: World, o: Opts = {}): ToolRun {
  const dir = mkdtempSync(join(tmpdir(), 'nh-390b-'));
  const worldFile = join(dir, 'world.json');
  writeFileSync(worldFile, JSON.stringify({ tables: w.tables, secrets: {}, cognito: w.cognito, ...(o.fail ? { fail: o.fail } : {}), ...(o.extra ?? {}) }));
  const outFile = join(dir, 'after.json');
  const r = spawnSync(process.execPath, ['--no-warnings', '--require', join(FAKE_AWS, 'cjs-hook.cjs'), '--import', join(FAKE_AWS, 'register.mjs'), join(FAKE_AWS, 'script-run.mjs'), TOOL, ...args], {
    cwd: dir, encoding: 'utf8', timeout: 90_000, maxBuffer: 64 * 1024 * 1024, input: o.stdin ?? '',
    env: {
      PATH: `${join(FAKE_AWS, 'bin')}:${process.env['PATH'] ?? ''}`, TEN03_WORLD: worldFile, TEN03_WORLD_OUT: outFile, AWS_REGION: 'af-south-1', AWS_ACCESS_KEY_ID: 'nh390b-fake', AWS_SECRET_ACCESS_KEY: 'nh390b-fake',
      POWERTOOLS_DEV: 'false', POWERTOOLS_TRACE_ENABLED: 'false', ...(o.env ?? {}),
    },
  });
  const done = existsSync(outFile) ? JSON.parse(readFileSync(outFile, 'utf8')) : { tables: w.tables, cognito: w.cognito, calls: [] };
  const out = `${r.stdout ?? ''}\n${r.stderr ?? ''}`;
  return {
    code: r.status ?? 1, stdout: r.stdout ?? '', stderr: r.stderr ?? '', out, world: { tables: done.tables, cognito: done.cognito }, calls: (done.calls ?? []) as Call[],
    lines: out.split('\n').map((l) => l.trim()).filter(Boolean),
  };
}

/** The number on a count line such as "With none: 3" (the first line that starts with the label), or null. */
export function count(run: ToolRun, label: string): number | null {
  const re = new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:\\s*(\\d+)\\s*$`, 'i');
  for (const l of run.lines) {
    const m = re.exec(l);
    if (m) return Number(m[1]);
  }
  return null;
}
/** AWS calls that are not reads. */
export const writes = (calls: Call[]): string[] =>
  calls.filter((c) => c.service !== 'log' && c.service !== 'http' && !/^(Get|Query|List|Describe|BatchGet)/.test(String(c.op ?? ''))).map((c) => `${c.service} ${c.op}`);
