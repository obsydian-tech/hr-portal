import { httpEvent, runHandler, type Row, type Run, type Tables } from '../rec-02/lambda-harness';
import { A, AGENT_SECRET, SUB, TABLE, authorizerOf, av, fileOf, plain, settings, type Caller } from '../rec-02/world';
import { C as C02 } from '../rec-02/callers';
import { ROUTE, R, byLevel, candidate, eventsOf, historyOf, sagaOf, stateWrites, anyWrite, world as rec02World, withRules } from '../rec-02/decide';

/**
 * NH-297: the card's own world and helpers. Nothing here is application code.
 *
 * The world is REC-02's (companies A and B with the real Standard pack, written by the real pack script, and REC-02's candidates), used as it
 * is, plus one candidate and one person this card needs:
 *   K1  R.n1   INTERVIEW, MID, hiring manager M (hmA). The level's decider is HR_OR_HM.
 *   K2  R.j1   APPLIED, JUNIOR, hiring manager M. The JUNIOR level's decider is HR_ONLY (so the hiring manager may not decide it).
 *   K3  new    INTERVIEW, MID, hiring manager R3, who is a Recruiter too (M-2 of the spec check).
 *   KN  R.n2   SCREENING, no hiring manager.
 *   KB  R.b1   company B's own candidate (hiring manager hmB), for the company walk.
 * Second confirmation is on at every level. Each call runs the real handler in a fresh Node process against REC-14's fake AWS.
 */

export { A, SUB, TABLE, R, ROUTE, plain, sagaOf, historyOf, eventsOf, stateWrites, anyWrite, byLevel };
export type { Caller, Row, Run, Tables };

/** A Recruiter who is also the named hiring manager of K3 (R3). */
export const R3 = 'sub-rec3-a';
export const K3 = 'CAND-02NH297AAAAAAAAAAAAAAA3';
export const C = {
  ...C02,
  /** R3: hr_staff and the Recruitment tick, and the hiring manager of K3. */
  recruiter3: { name: 'A third Recruiter, the hiring manager of K3', groups: ['hr_staff', 'perm-recruitment'], sub: R3 } satisfies Caller,
};

export const BODY = { reason: 'NOT_RIGHT_EXPERIENCE' };
export const FORBIDDEN = { error: 'Forbidden' };
export const NOT_AWAITED = { error: 'Forbidden', code: 'NOT_AWAITED' };
export const conflict = (code: string) => ({ error: 'Conflict', code });
export const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;

/** The version every setting of a candidate is locked to (REC-12): a candidate that has none is locked by its first read, which is a write. */
const LOCKED = Object.fromEntries(['APPROVAL_RULES', 'EMAIL_TEMPLATES', 'INTELLIGENCE_RULES', 'INTERVIEW_TYPES', 'PANEL_CONFIG', 'REJECTION_RULES', 'SCORING_WEIGHTS', 'SENIORITY_PROFILES', 'SENTIMENT_SCALE', 'SLA_THRESHOLDS', 'STAGE_CONFIG'].map((k) => [k, 1]));

/**
 * The world of the card: A and B packed, second confirmation on, JUNIOR decided by HR only, plus K3. Each candidate of the card is locked to
 * version 1 of every setting, as a candidate that has been read once is (so a refusal's "nothing written" is not spoiled by the one-time lock).
 * Each call hands back its own copy.
 */
export function world(): Tables {
  const t = withRules(rec02World(), { decider: byLevel('HR_OR_HM', { JUNIOR: 'HR_ONLY' }), secondConfirmation: byLevel(true) });
  t[TABLE.state] = [...(t[TABLE.state] ?? []), candidate(K3, { stage: 'INTERVIEW', hm: R3, first: 'Kagiso', last: 'Three' })];
  const ours = [R.n1, R.n2, R.j1, R.b1, K3].map((id) => `CANDIDATE#${id}`);
  t[TABLE.state] = t[TABLE.state].map((r) => {
    const p = plain(r);
    return ours.includes(p['PK']) && p['SK'] === 'SAGA' ? av({ ...p, settingVersions: LOCKED }) : r;
  });
  return t;
}

// ---------------------------------------------------------------- calls

export type Ask = { id: string; body?: unknown; headers?: Record<string, string>; query?: Record<string, string>; claims?: Record<string, unknown> };
/** Runs one route of the Lambda `handler` as `caller`, as API Gateway (HTTP API, payload 2.0) hands it over. */
function run(handler: string, route: string, caller: Caller, a: Ask, t: Tables): Run {
  const [method, template] = route.split(' ') as [string, string];
  const path = template.replace('{id}', a.id);
  const event = httpEvent({ authorizer: authorizerOf(caller, a.claims ?? {}), path: { id: a.id }, query: a.query, body: a.body, headers: a.headers });
  event.routeKey = route;
  event.rawPath = path;
  event.requestContext.routeKey = route;
  event.requestContext.http.method = method;
  event.requestContext.http.path = path;
  return runHandler(fileOf(handler), event, { tables: t, secrets: { [AGENT_SECRET]: { AWSCURRENT: 'nh297-agent-key' } }, env: settings(), cognito: { users: [] } });
}
const NOT_HIRED = (route: string, caller: Caller, a: Ask, t: Tables) => run('recordNotHired', route, caller, a, t);
export const record = (who: Caller, id: string, t: Tables, a: Partial<Ask> = {}) => NOT_HIRED(ROUTE.notHired, who, { id, body: BODY, ...a }, t);
export const confirm = (who: Caller, id: string, t: Tables, a: Partial<Ask> = {}) => NOT_HIRED(ROUTE.confirm, who, { id, body: {}, ...a }, t);
export const cancel = (who: Caller, id: string, t: Tables, a: Partial<Ask> = {}) => NOT_HIRED(ROUTE.cancel, who, { id, body: {}, ...a }, t);
/** PATCH /v1/candidates/{id}: the real updateCandidate Lambda (a Recruiter may change a candidate's hiring manager at any stage). */
export const patchCandidate = (who: Caller, id: string, body: unknown, t: Tables) => run('updateCandidate', 'PATCH /v1/candidates/{id}', who, { id, body }, t);

export const statusOf = (r: Run) => Number(r.response?.statusCode);
export const bodyOf = (r: Run) => { try { return JSON.parse(r.response?.body ?? 'null'); } catch { return r.response?.body; } };
export const describe = (r: Run) => `${statusOf(r)} ${JSON.stringify(bodyOf(r)).slice(0, 200)}${r.error ? ` (threw ${r.error.name}: ${r.error.message.slice(0, 160)})` : ''}`;

// ---------------------------------------------------------------- stored rows

/** Puts `pending` (plain values) on a candidate's saga row of `t`, as an earlier recording would have left it. `undefined` removes it. */
export function withPending(t: Tables, id: string, pending: Record<string, any> | undefined): Tables {
  const rows = t[TABLE.state] ?? [];
  const i = rows.findIndex((r) => plain(r)['PK'] === `CANDIDATE#${id}` && plain(r)['SK'] === 'SAGA');
  if (i < 0) throw new Error(`no saga row for ${id}`);
  const p = plain(rows[i]);
  if (pending === undefined) delete p['not_hired_pending']; else p['not_hired_pending'] = pending;
  rows[i] = av(p);
  return t;
}
/** A waiting decision as REC-02 stores it (`by` recorded it), with `awaiting` as given (`NONE` leaves the key out). */
export const pendingBy = (by: string, awaiting: unknown | 'NONE', reason = 'NOT_RIGHT_EXPERIENCE') => ({
  by, reason_code: reason, at: '2026-12-10T09:00:00.000Z', ...(awaiting === 'NONE' ? {} : { awaiting }),
});
export const pendingOf = (t: Tables, id: string) => sagaOf(t, id)?.['not_hired_pending'];
export const gone = (v: unknown) => v === undefined || v === null;

/** True when the run wrote nothing at all: no table write, no event, no queue, no Lambda, no other service. */
export const wroteNothing = (r: Run) => anyWrite(r).length === 0;
/** The saga row and every history row of a candidate, as plain values (what a refusal must leave as it was). */
export const stateOf = (t: Tables, id: string) => ({ saga: sagaOf(t, id) ?? null, history: historyOf(t, id) });
