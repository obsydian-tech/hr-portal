import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPO } from '../rec-06/lambda-harness';
import { B, employeeIdOf } from '../rec-06/world';

/**
 * NH-367 AC-12 (writer decision D-367.T1): runs one function of scripts/ci/seed-dev.py (the real file, its main() not run) with ./fake-boto3
 * (REC-06.1's, with the dev core-people table's key added) over a world holding a person record for each offer that function puts back
 * to SENT, plus records it must keep: the same id strings under company B, another person of the company, another offer's link.
 */
export const SEED = join(REPO, 'scripts', 'ci', 'seed-dev.py');
export const SEED_CORE = 'naleko-people-dev-core-people';
type AV = Record<string, any>;
export type SeedRun = { code: number; stdout: string; stderr: string; tables: Record<string, AV[]>; calls: { op: string; params: any; error: string | null }[]; planted: { cleared: string[]; kept: string[] } };

const ids = (card: string) => JSON.parse(readFileSync(join(__dirname, '..', card, 'dev-ids.json'), 'utf8')) as Record<string, string>;
/** The offers each seed function resets, whose last accept made a person record. */
export function offersOf(fn: string): string[] {
  if (fn === 'seed_rec06') return [ids('rec-06')['offer']!];
  if (fn === 'seed_rec06_1') return [ids('rec-06.1')['offer1']!, ids('rec-06.1')['offer2']!];
  if (fn === 'seed_rec16') return [ids('rec-16')['offer']!];
  if (fn === 'seed_nh367') return [ids('nh-367')['offer']!];
  throw new Error(`no offers for ${fn}`);
}
const S = (v: string) => ({ S: v });
const item = (tenant: string, pk: string, sk: string, kind: string, person: string) => ({ pk: S(pk), sk: S(sk), tenant_id: S(tenant), kind: S(kind), person_id: S(person), origin: S('offer'), changed_by: S('seed-test'), changed_at: S('2026-12-01T08:00:00.000Z') });
/** A person's record as an accept leaves it (PROFILE, EMP, two JOB lines) and the offer's link. */
function record(tenant: string, eid: string, offerId: string, start = '2030-02-03'): AV[] {
  const pk = `TENANT#${tenant}#PERSON#${eid}`;
  return [item(tenant, pk, 'PROFILE', 'PROFILE', eid), item(tenant, pk, `EMP#${start}`, 'EMP', eid), item(tenant, pk, `JOB#${start}#1`, 'JOB', eid), item(tenant, pk, `JOB#2030-06-01#2`, 'JOB', eid),
    item(tenant, `TENANT#${tenant}#OFFER#${offerId}`, 'PERSON', 'OFFER_LINK', eid)];
}
const keyText = (i: AV) => `${i['pk'].S}|${i['sk'].S}`;

export function runSeedFn(fn: string, args: string[]): SeedRun {
  const tenant = args[0]!;
  const cleared: AV[] = [];
  const kept: AV[] = [];
  for (const oid of offersOf(fn)) {
    const eid = employeeIdOf(tenant, oid);
    cleared.push(...record(tenant, eid, oid));
    kept.push(...record(B, eid, oid)); // the same id strings under company B
  }
  kept.push(...record(tenant, '0190f0e0-1111-4000-8000-0000000000ff', 'offer-someone-else-0001')); // another person and another offer of the company
  const dir = mkdtempSync(join(tmpdir(), 'nh-367-seed-'));
  const worldFile = join(dir, 'world.json');
  writeFileSync(worldFile, JSON.stringify({ tables: { employees: [], 'talent-flow-state': [], [SEED_CORE]: [...cleared, ...kept] }, allowWrites: true, pageSize: 3 }));
  const outFile = join(dir, 'out.json');
  let code = 0;
  let stdout = '';
  let stderr = '';
  try {
    stdout = execFileSync('python3', [join(__dirname, 'fake-boto3', 'run-script.py'), SEED, ...args], {
      cwd: dir, encoding: 'utf8', timeout: 60_000, stdio: ['ignore', 'pipe', 'pipe'],
      env: { PATH: process.env['PATH'] ?? '', REC061_WORLD: worldFile, REC061_OUT: outFile, REC061_CALL: fn, AWS_REGION: 'af-south-1', AWS_DEFAULT_REGION: 'af-south-1', AWS_ACCESS_KEY_ID: 'nh367-fake', AWS_SECRET_ACCESS_KEY: 'nh367-fake', PYTHONDONTWRITEBYTECODE: '1' },
    });
  } catch (e: any) {
    code = typeof e.status === 'number' ? e.status : 1;
    stdout = String(e.stdout ?? '');
    stderr = String(e.stderr ?? e.message ?? '');
  }
  let after: { tables: Record<string, AV[]>; calls: SeedRun['calls']; stderr?: string } = { tables: { [SEED_CORE]: [...cleared, ...kept] }, calls: [] };
  try { after = JSON.parse(readFileSync(outFile, 'utf8')); } catch { /* the runner wrote nothing */ }
  return { code, stdout, stderr: stderr + (after.stderr ?? ''), tables: after.tables, calls: after.calls, planted: { cleared: cleared.map(keyText), kept: kept.map(keyText) } };
}
