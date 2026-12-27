import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPO, SEED, nalekoGroups } from '../nh-389/world';
import type { Row } from './world';

/** NH-458: runs scripts/ci/seed-dev.py against NH-389's fake boto3, with the employee and help desk tables there as well (seed-run.py). */
type Attr = { S?: string; N?: string; BOOL?: boolean; SS?: string[]; L?: Attr[]; M?: Record<string, Attr>; NULL?: boolean };
export type SeedWorld = { tables: Record<string, Record<string, Attr>[]>; cognito: unknown; secrets: unknown };
export type SeedRun = { code: number; stderr: string; world: SeedWorld };
const START = (): SeedWorld => ({ tables: {}, cognito: { users: { naleko: {}, tf: {} }, nosub: [], groups: { naleko: nalekoGroups(), tf: [] } }, secrets: {} });

export function runSeed(world: SeedWorld = START()): SeedRun {
  const dir = mkdtempSync(join(tmpdir(), `nh-458-seed-${process.pid}-`));
  writeFileSync(join(dir, 'world.json'), JSON.stringify(world));
  const r = spawnSync('python3', ['-I', join(__dirname, 'seed-run.py'), join(__dirname, '..', 'nh-389', 'seed-run.py'), SEED, join(dir, 'world.json'), join(dir, 'after.json')],
    { cwd: REPO, encoding: 'utf8', timeout: 150_000, maxBuffer: 64 * 1024 * 1024 });
  if (!existsSync(join(dir, 'after.json'))) throw new Error(`the seed did not finish: ${(r.stderr ?? '').slice(-1500)}`);
  const after = JSON.parse(readFileSync(join(dir, 'after.json'), 'utf8'));
  return { code: r.status === 0 ? Number(after.code) : (r.status ?? 1), stderr: r.stderr ?? '', world: { tables: after.tables, cognito: after.cognito, secrets: after.secrets } };
}

const value = (a: Attr): unknown => (a.S !== undefined ? a.S : a.N !== undefined ? Number(a.N) : a.BOOL !== undefined ? a.BOOL : a.SS ?? (a.L ? a.L.map(value) : a.M ? plain(a.M) : null));
const plain = (r: Record<string, Attr>): Record<string, unknown> => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, value(v)]));
/** One company's rows in the three tables the help desk reads. */
export function rowsOf(run: SeedRun, tenant: string): { help_desk: Row[]; core_people: Row[]; tenants: Row[] } {
  const of = (table: string) => (run.world.tables[`naleko-people-dev-${table}`] ?? []).map(plain).filter((r) => r['tenant_id'] === tenant) as Row[];
  return { help_desk: of('help-desk'), core_people: of('core-people'), tenants: of('tenants') };
}
