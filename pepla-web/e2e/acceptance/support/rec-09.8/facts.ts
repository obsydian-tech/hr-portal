import { runModule, callsOfStep, type HelperRun } from '../rec-14/lambda-harness';
import { settings } from '../rec-04/world';
import { NOW, TABLE, rowsOf, type Tables } from '../rec-09/world';

/**
 * REC-UI-05.2 (NH-331), child lock rec-09.8: what the tiles answer's `why.facts` must hold for the two time rules, worked out here from
 * the candidate row as stored in the world and the clock, never copied from the build (spec onboarding-cards/specs/REC-UI-05.2.md,
 * R-1 and AC-14). Nothing here is application code.
 */
export const HOUR_MS = 3_600_000;
export const DAY_MS = 86_400_000;
/** The South African calendar day (UTC+2, no daylight saving) of a time, YYYY-MM-DD. */
export const sastDay = (ms: number) => new Date(ms + 2 * HOUR_MS).toISOString().slice(0, 10);
/** An ISO time `h` hours before NOW. */
export const hoursBefore = (h: number, now = NOW) => new Date(Date.parse(now) - h * HOUR_MS).toISOString();

/** The candidate row (plain values). */
export const sagaPlain = (t: Tables, id: string) => {
  const r = rowsOf(t, TABLE.state).find((x) => x['PK'] === `CANDIDATE#${id}` && x['SK'] === 'SAGA');
  if (!r) throw new Error(`no candidate row for ${id}`);
  return r;
};
/** The active version of a company's setting in the world. */
export function activeVersion(t: Tables, company: string, type: string): number {
  const rows = rowsOf(t, TABLE.config).filter((r) => r['PK'] === `TENANT#${company}` && r['configType'] === type && r['isActive'] === true);
  if (rows.length !== 1) throw new Error(`company ${company} has ${rows.length} active ${type} rows`);
  return Number(rows[0]!['version']);
}

/**
 * The facts the server must send for a candidate: stage, whole days since stageEnteredAt at `now`, the SAST day it entered, the limit in
 * hours exactly as set, the due time (entered + limit) and the version of the time limits whose data gave the limit.
 */
export function factsOf(t: Tables, id: string, o: { stage: string; limitHours: number; limitVersion?: number; now?: string }) {
  const saga = sagaPlain(t, id);
  const entered = Date.parse(String(saga['stageEnteredAt']));
  if (!Number.isFinite(entered)) throw new Error(`candidate ${id} has no readable stageEnteredAt`);
  const now = Date.parse(o.now ?? NOW);
  return {
    stage: o.stage,
    daysInStage: Math.floor((now - entered) / DAY_MS),
    enteredStageOn: sastDay(entered),
    limitHours: o.limitHours,
    dueAt: new Date(entered + o.limitHours * HOUR_MS).toISOString(),
    limitVersion: o.limitVersion ?? activeVersion(t, String(saga['tenant_id']), 'SLA_THRESHOLDS'),
  };
}

/** The key names of `facts` (none may appear on a stored row). */
export const FACT_KEYS = ['facts', 'daysInStage', 'enteredStageOn', 'limitHours', 'dueAt', 'limitVersion'];

/**
 * Runs the shared settings reader lambda/shared/recruitment-settings.mjs in a fresh process against the world: step 1 lockedVersions
 * (reads the active versions only, unchanged by this card), step 2 settingsForRead for the same candidate, each with its own fresh cache.
 */
export function readSettings(t: Tables, company: string, cand: string): { run: HelperRun; locked: any; read: any; activeReads: number; readReads: any[] } {
  const row = sagaPlain(t, cand);
  const run = runModule([{ fn: 'lockedVersions', args: [company, row, {}] }, { fn: 'settingsForRead', args: [company, row, {}] }], { tables: t, env: settings({}) });
  const config = (calls: any[]) => calls.filter((c: any) => c.service === 'dynamodb' && c.table === TABLE.config);
  return {
    run,
    locked: run.results[0]?.value,
    read: run.results[1]?.value,
    activeReads: config(callsOfStep(run.calls, 0)).length,
    readReads: config(callsOfStep(run.calls, 1)),
  };
}
