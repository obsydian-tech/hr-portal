/**
 * NH-396-cap: NH-389's runSeed (support/nh-389/world.ts) with the clock set to a chosen moment (seed-at.py moves time.time only).
 * Used by AC-B10 to run the seed at 23:00 UTC, when the South Africa day is already the next day.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPO, SEED, nalekoGroups, type Out } from '../nh-389/world';

let counter = 0;
export function runSeedAt(atMs: number): Out {
  const dir = mkdtempSync(join(tmpdir(), `nh-396-cap-seed-${process.pid}-${++counter}-`));
  const world = { tables: {}, cognito: { users: { naleko: {}, tf: {} }, nosub: [], groups: { naleko: nalekoGroups(), tf: [] as string[] } }, secrets: {} };
  writeFileSync(join(dir, 'world.json'), JSON.stringify(world));
  const r = spawnSync('python3', ['-I', join(__dirname, 'seed-at.py'), String(atMs / 1000), join(__dirname, '..', 'nh-389', 'seed-run.py'), SEED, join(dir, 'world.json'), join(dir, 'after.json')],
    { cwd: REPO, encoding: 'utf8', timeout: 180_000, maxBuffer: 64 * 1024 * 1024 });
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
