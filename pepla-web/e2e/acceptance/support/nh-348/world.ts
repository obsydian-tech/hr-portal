import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { C } from '../rec-04/callers';
import { fileOf, settings } from '../rec-04/world';
import { runHandler } from '../rec-14/lambda-harness';
import { CLOCK } from '../rec-15/world';
import { candidateRow } from '../rec-15/world';
import { withNewVersion } from '../rec-15c/world';
import {
  A, B, H, HANDLER, NOW, P, R, RACE_FILE, SUB, TABLE, W, apiEvent, av, call, interviewRow, plain, pool, rowsOf, withPanelConfig, withRows, withSetting, world as world01,
  type Caller, type O, type Req, type Run, type Tables,
} from '../int-01/world';

/**
 * NH-348 (INT-UI-02 follow-ups F-2 and F-5): the server half's world. Nothing here is application code.
 *
 * INT-01's world (support/int-01/world.ts: REC-15 step D's companies, company A with the real Standard pack and interview_emails 'ON',
 * company B with the Standard pack too, company D with Recruitment off, the people p1, p2, p3 of A and pB of B, a fixed clock NOW),
 * plus the candidates below. The Standard pack writes INTERVIEW_TYPES for A as a copy of the built-in list, labels included
 * ("Phone Screen", "Culture Fit"), so A's answer is the "pack copy" case of D-348.10 (cards/nh-348.md).
 *
 * Candidates (company A, Interview stage, role Fleet controller, hiring manager hmA unless it says otherwise):
 *   junior JUNIOR level   mid MID level   senior SENIOR level   odd a level no setting knows ("EXEC")   bare no level at all
 *   locked MID, locked to INTERVIEW_TYPES version 1 (settingVersions), for the type_label order (D-348.4)
 *   lockedAll MID, locked to the PANEL_CONFIG and INTERVIEW_TYPES versions a test gives (lockedCand; lock check round 1, fix 1)
 *   bee    company B, MID, hiring manager hmB (withoutSettings(t, B) takes every settings row of B away: the "no settings rows" case)
 */
export { A, B, H, P, SUB, TABLE, W, av, plain, rowsOf, withPanelConfig, withRows, withSetting, withNewVersion };
export type { Caller, O, Run, Tables };

export const N = {
  junior: 'CAND-NH348JUNIORAAAAAAAAAAA1', mid: 'CAND-NH348MIDAAAAAAAAAAAAAA1', senior: 'CAND-NH348SENIORAAAAAAAAAAA1', odd: 'CAND-NH348ODDAAAAAAAAAAAAAA1',
  bare: 'CAND-NH348BAREAAAAAAAAAAAAA1', locked: 'CAND-NH348LOCKEDAAAAAAAAAAA1', bee: 'CAND-NH348BEEBBBBBBBBBBBBBB1',
  lockedAll: 'CAND-NH348LOCKALLAAAAAAAAAA1',
} as const;
/** Words that may sit in a stored row but never in the options answer (S4). */
export const SECRET = { first: 'Zzfirstnh', last: 'Zzlastnh', email: 'zz.nh348.candidate@outside.test' };

export const ROUTE_OPTIONS = 'GET /v1/candidates/{id}/interview-options';
export const ROUTE_READ = 'GET /v1/candidates/{id}/interviews';
// The options read runs on scheduleInterview (S1): INT-01's runner finds the handler by route.
HANDLER[ROUTE_OPTIONS] = 'scheduleInterview';

function cand(id: string, level: string | null, o: { company?: string; extra?: Record<string, any> } = {}) {
  const row = candidateRow(id, {
    first: SECRET.first, last: SECRET.last, company: o.company ?? A, stage: 'INTERVIEW', role: o.company === B ? R.b : R.fleet, hm: o.company === B ? SUB.hmB : SUB.hmA,
    entered: 10, ...(level ? { level } : {}), extra: { configVersion: '1', email: SECRET.email, ...(o.extra ?? {}) },
  });
  if (level === null) delete row['positionLevel'];
  return row;
}

let base: Tables | undefined;
/** INT-01's world with this card's candidates. Each call hands back its own copy. */
export function world(): Tables {
  if (!base) {
    base = withRows(world01(), [
      cand(N.junior, 'JUNIOR'), cand(N.mid, 'MID'), cand(N.senior, 'SENIOR'), cand(N.odd, 'EXEC'), cand(N.bare, null),
      cand(N.locked, 'MID', { extra: { settingVersions: { INTERVIEW_TYPES: 1 } } }), cand(N.bee, 'MID', { company: B }),
    ]);
  }
  return structuredClone(base);
}

/** lock check round 1, fix 1 (D-348.2): a company A MID candidate locked to the settings versions given (not in world(): add it with withRows). */
export const lockedCand = (versions: Record<string, number>) => cand(N.lockedAll, 'MID', { extra: { settingVersions: versions } });

export type TypeRow = { key: string; label: string; optional: boolean; default_length_minutes?: number };
/** Company A's own interview types, in its own order: two of its own names, a type the built-in list does not have, a type whose
 *  saved name is the built-in one, a name with spaces round it. */
export const OWN_TYPES: TypeRow[] = [
  { key: 'CASE_STUDY', label: 'Case study chat', optional: false, default_length_minutes: 90 },
  { key: 'PHONE_SCREEN', label: 'Screening call', optional: false, default_length_minutes: 30 },
  { key: 'FINAL', label: 'Final', optional: true },
  { key: 'TECHNICAL', label: '  Tech deep dive  ', optional: false, default_length_minutes: 120 },
];
/** What the answer must say for OWN_TYPES (label trimmed; the built-in name is null, D-348.10; a length only where the row has one). */
export const OWN_ANSWER = [
  { key: 'CASE_STUDY', label: 'Case study chat', default_length_minutes: 90 },
  { key: 'PHONE_SCREEN', label: 'Screening call', default_length_minutes: 30 },
  { key: 'FINAL', label: null },
  { key: 'TECHNICAL', label: 'Tech deep dive', default_length_minutes: 120 },
];
export const DEFAULT_KEYS = ['PHONE_SCREEN', 'TECHNICAL', 'BEHAVIORAL', 'CULTURE_FIT', 'FINAL'];

/** Company A's active INTERVIEW_TYPES replaced (the version stays). */
export const withTypes = (t: Tables, types: unknown, company = A) => withSetting(t, company, 'INTERVIEW_TYPES', (d) => ({ ...d, types }));
/** Every settings row of company `c` taken away (a company that never got the Standard pack). */
export function withoutSettings(t: Tables, c: string): Tables {
  const out = structuredClone(t);
  out[TABLE.config] = (out[TABLE.config] ?? []).filter((r) => !String(plain(r)['PK']).startsWith(`TENANT#${c}`));
  return out;
}
/** An old PANEL_CONFIG row of A, saved before the NH-253 shape check: it still carries `rules` (D-348.2, AC-2). */
export const withOldPanelRow = (t: Tables, votes: Record<string, number>, sizes: Record<string, number>) =>
  withSetting(t, A, 'PANEL_CONFIG', (d) => ({ ...d, panelSize: sizes, rules: { votesRequired: votes, quorum: 'ALL' }, hrMayEnterForMember: true }));

export const options = (who: Caller, cand: string, t: Tables, o: O & { query?: Record<string, string>; headers?: Record<string, string>; body?: unknown } = {}): Run =>
  call({ route: ROUTE_OPTIONS, who, path: { id: cand }, ...(o.query ? { query: o.query } : {}), ...(o.headers ? { headers: o.headers } : {}), ...(o.body !== undefined ? { body: o.body } : {}) } as Req, t, o);

/** An interview row of a candidate (INT-01's format). */
export const ivRow = (cand: string, id: string, type: string, o: { company?: string; panel?: string[]; at?: string } = {}) =>
  interviewRow({ id, cand, type, at: o.at ?? H(30), company: o.company, panel: o.panel ?? [P.p1, P.p2] });

/** The callers this card names. */
export const WHO = {
  recruiter: W.recruiter,
  hm: W.hm,
  p1: W.p1,
  hrNoTick: C.hrNoTick,
  adminOnly: C.adminOnly,
  noGroups: C.noGroups,
  employee: C.employee,
  recruiterB: W.recruiterB,
  recruiterD: C.recruiterD,
} satisfies Record<string, Caller>;

/**
 * Lock check round 1, fix 2 (standing line 6): several requests to the scheduleInterview handler in ONE process, one after the other
 * (a warm Lambda), so an answer kept between calls and not keyed by company shows. INT-01's call() starts a fresh process each time.
 * The same settings and clock as INT-01's call(). Gives back each request's answer, as { statusCode, body } (body parsed).
 */
export function inOneProcess(reqs: Req[], t: Tables): { run: Run; answers: Array<{ status: number | undefined; body: any }> } {
  const run = runHandler(join(__dirname, 'in-one-process.mjs'), { events: reqs.map((q) => apiEvent(q)) }, {
    tables: t, cognito: { users: pool() },
    env: {
      ...settings({ ROLES_TABLE_NAME: 'talent-flow-roles', IDEMPOTENCY_TABLE: TABLE.idempotency, TOKEN_TTL_DAYS: '7' }),
      NODE_OPTIONS: [`--import=${pathToFileURL(CLOCK).href}`, `--import=${pathToFileURL(RACE_FILE).href}`].join(' '),
      REC15_NOW: NOW,
      NH348_HANDLER: fileOf('scheduleInterview'),
    },
  });
  let parsed: any = null;
  try { parsed = JSON.parse(run.response?.body ?? 'null'); } catch { parsed = null; }
  const answers = ((parsed?.answers ?? []) as any[]).map((a) => {
    let body: any = a?.body;
    try { body = JSON.parse(a?.body ?? 'null'); } catch { /* as sent */ }
    return { status: a?.statusCode, body };
  });
  return { run, answers };
}
