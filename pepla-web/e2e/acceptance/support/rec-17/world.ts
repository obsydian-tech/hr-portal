import { join } from 'node:path';
import { REPO } from '../rec-14/lambda-harness';
import { apiEvent, oldVoteRow, type Req } from '../int-01/world';
import { terraformRoutes } from '../ten-04/tf';
import {
  A, B, C, H, NOW, P, R, REC_U, SUB, TABLE, TENANTS, X, av, bodyOf, describe, evaluate, firings, flagsFor, interviewRow, invoke, logsOf, monitor, notifRows, plain, pool, rowsOf, seedRow, statusOf,
  stream, tiles, voteRow, withRows, withSetting, world as world09, queued, draftRows, drafts, DRAFT,
  type Caller, type O9, type Run, type Tables,
} from '../rec-09/world';

/**
 * REC-17 (NH-307): the world of "last heard from" and the two gone-quiet flags (spec onboarding-cards/specs/NH-307.md, AC-1 to AC-15).
 * Nothing here is application code.
 *
 * It is REC-09's world (INT-01's companies A and B with the real Standard pack, their Recruiters, hiring managers, panel members and
 * employees, the fixed clock NOW = 2026-11-23 12:00 UTC) with the candidates below added. The fake AWS is REC-14's, unchanged.
 * Every candidate is company A's unless it says otherwise. `heard` is how many hours before NOW the candidate was last heard from
 * (the stored field `last_heard_from_at`); `null` means the row has no such field (an old row). The hiring manager is hmA (Fleet
 * controller) unless it says otherwise.
 */
export { A, B, C, H, NOW, P, R, REC_U, SUB, TABLE, TENANTS, X, av, bodyOf, describe, evaluate, firings, flagsFor, interviewRow, invoke, logsOf, monitor, notifRows, plain, pool, rowsOf, statusOf, stream, tiles, voteRow, withRows, withSetting, queued, draftRows, drafts, DRAFT };
export type { Caller, O9, Run, Tables };

export const DAY = 24;
const uidc = (n: string) => `CAND-17REC17${n}`.padEnd(27, 'A').slice(0, 27) + '1';
/** The candidates of this card. */
export const K = {
  quiet: uidc('QUIETAAA'), near: uidc('NEARAAA'), strong: uidc('STRONGAA'), strong39: uidc('STRONG39A'), noScore: uidc('NOSCOREA'), legacy: uidc('LEGACYAA'),
  future: uidc('FUTUREAA'), past: uidc('PASTAAA'), cancelled: uidc('CANCELAA'), hired: uidc('HIREDAA'), notHired: uidc('NOTHIRED'), oldNoField: uidc('OLDNOFLD'),
  freshNoField: uidc('FRESHNOF'), hm2: uidc('HMTWOAAA'), lateB: uidc('QUIETBBB'), today: uidc('TODAYAAA'), interview: uidc('INTERVAL'), offer: uidc('OFFERAAA'), screening: uidc('SCREENIN'),
  sink: uidc('SINKAAAA'),
};
export const NO_EMAIL_ID = uidc('NOEMAILA');
/** The day the card goes live on the test environment (LAST_HEARD_COUNTS_FROM): 3 days before NOW. */
export const GO_LIVE = '2026-11-20';
export const GO_LIVE_ENV = { LAST_HEARD_COUNTS_FROM: GO_LIVE };

type Spec = { first: string; last: string; stage?: string; heard?: number | null; src?: string; created?: number; company?: string; role?: string; hm?: string; score?: number; extra?: Record<string, any> };
function cand(id: string, s: Spec) {
  const heard = s.heard === undefined ? DAY * 6 : s.heard;
  return seedRow(id, s.first, s.last, s.stage ?? 'APPLIED', 1, {
    company: s.company, role: s.role, hm: s.hm,
    extra: {
      ...(s.created !== undefined ? { createdAt: H(-s.created), appliedDate: H(-s.created) } : { createdAt: H(-DAY * 40), appliedDate: H(-DAY * 40) }),
      ...(heard === null ? {} : { last_heard_from_at: H(-heard), last_heard_from_source: s.src ?? 'APPLIED' }),
      ...(s.score !== undefined ? { finalScore: s.score } : {}), ...(s.extra ?? {}),
    },
  });
}
const SPECS: Record<string, Spec> = {
  [K.quiet]: { first: 'Quin', last: 'Quiet', heard: DAY * 5 },
  [K.near]: { first: 'Nia', last: 'Near', heard: DAY * 4 },
  [K.strong]: { first: 'Sipho', last: 'Strong', heard: DAY * 6, score: 4.0 },
  [K.strong39]: { first: 'Stella', last: 'Almost', heard: DAY * 6, score: 3.9 },
  [K.noScore]: { first: 'Nomsa', last: 'Noscore', heard: DAY * 6 },
  [K.legacy]: { first: 'Lungi', last: 'Legacy', heard: DAY * 6 },
  [K.future]: { first: 'Fiona', last: 'Future', heard: DAY * 6 },
  [K.past]: { first: 'Pat', last: 'Past', heard: DAY * 6 },
  [K.cancelled]: { first: 'Cara', last: 'Cancelled', heard: DAY * 6 },
  [K.hired]: { first: 'Hanna', last: 'Hired', stage: 'HIRED', heard: DAY * 30 },
  [K.notHired]: { first: 'Nick', last: 'Nothired', stage: 'NOT_HIRED', heard: DAY * 30 },
  [K.oldNoField]: { first: 'Olga', last: 'Oldrow', heard: null, created: DAY * 30, stage: 'INTERVIEW' },
  [K.freshNoField]: { first: 'Fred', last: 'Freshrow', heard: null, created: DAY * 6 },
  [K.hm2]: { first: 'Wanda', last: 'Warehouse', heard: DAY * 6, role: R.warehouse, hm: SUB.hm2A },
  [K.lateB]: { first: 'Bee', last: 'Quiet', heard: DAY * 6, company: B, role: R.b, hm: SUB.hmB },
  [K.today]: { first: 'Tess', last: 'Today', heard: 2 },
  [K.interview]: { first: 'Ivan', last: 'Interviewing', stage: 'INTERVIEW', heard: DAY * 6 },
  [K.offer]: { first: 'Olive', last: 'Offered', stage: 'OFFER', heard: DAY * 6 },
  [K.screening]: { first: 'Sam', last: 'Screening', stage: 'SCREENING', heard: DAY * 6 },
  [K.sink]: { first: 'Sid', last: 'Sink', heard: DAY * 6 },
};

let base: Tables | undefined;
/** REC-09's world with this card's candidates and the interviews of the three that have one. Each call hands back its own copy. */
export function world(): Tables {
  if (!base) {
    const interviews = [
      interviewRow({ id: 'iv-17-future', cand: K.future, at: H(48), panel: [P.p1] }),
      interviewRow({ id: 'iv-17-past', cand: K.past, at: H(-3), panel: [P.p1] }),
      oldVoteRow(K.legacy, 'iv-17-legacy', P.p1),
      interviewRow({ id: 'iv-17-cancelled', cand: K.cancelled, at: H(48), status: 'CANCELLED', panel: [P.p1] }),
    ];
    base = withRows(world09(), [...Object.entries(SPECS).map(([id, s]) => cand(id, s)), ...interviews]);
  }
  return structuredClone(base);
}
/** A candidate's stored row (plain values). */
export const sagaOf = (t: Tables, id: string) => rowsOf(t, TABLE.state).find((r) => r['PK'] === `CANDIDATE#${id}` && r['SK'] === 'SAGA')!;
export const withSaga = (t: Tables, id: string, change: Record<string, any>): Tables => {
  const out = structuredClone(t);
  out[TABLE.state] = (out[TABLE.state] ?? []).map((r) => {
    if (r['PK']?.['S'] !== `CANDIDATE#${id}` || r['SK']?.['S'] !== 'SAGA') return r;
    const m: Record<string, any> = { ...plain(r), ...change };
    for (const [k, v] of Object.entries(change)) if (v === undefined) delete m[k];
    return av(m);
  });
  return out;
};
/** What the row says: the last heard from time and its source (undefined parts when the row has none). */
export const heardOf = (t: Tables, id: string) => { const s = sagaOf(t, id); return { at: s['last_heard_from_at'] as string | undefined, source: s['last_heard_from_source'] as string | undefined }; };
/** The hours a time is before NOW. */
export const hoursBefore = (iso: string | undefined) => (iso === undefined ? undefined : Math.round((Date.parse(NOW) - Date.parse(iso)) / 3_600_000));

// ---------------------------------------------------------------- runs

/** A time `days` days after NOW (the fake clock of a run). */
export const later = (days: number, extraHours = 0) => new Date(Date.parse(NOW) + days * 86_400_000 + extraHours * 3_600_000).toISOString();

/** Any route of any handler, as `who` (undefined: no sign-in), in REC-09's world. */
export function route(handler: string, routeKey: string, who: Caller | undefined, a: { path?: Record<string, string>; body?: unknown; headers?: Record<string, string>; query?: Record<string, string> }, t: Tables, o: O9 = {}): Run {
  const q: Req = { route: routeKey, ...(who ? { who } : {}), path: a.path ?? {}, body: a.body, headers: a.headers, query: a.query };
  return invoke(handler, apiEvent(q), t, o);
}
/** The Lambda folder Terraform gives a route key; undefined when no route has that key. */
export const handlerOfRoute = (key: string) => terraformRoutes(REPO).find((r) => r.key === key)?.handler ?? undefined;
export const REPLIED = 'POST /v1/candidates/{id}/replied';
export const RECORD = 'GET /v1/candidates/{id}';
/** POST /v1/candidates/{id}/replied. The handler is the one Terraform names for the route. */
export function replied(who: Caller | undefined, id: string, t: Tables, o: O9 & { headers?: Record<string, string>; query?: Record<string, string>; body?: unknown } = {}): Run {
  const handler = handlerOfRoute(REPLIED);
  if (!handler) return { response: undefined, error: { name: 'NoRoute', message: `Terraform has no route ${REPLIED}`, stack: '' }, calls: [], tables: t };
  return route(handler, REPLIED, who, { path: { id }, headers: o.headers, query: o.query, body: o.body }, t, o);
}
/** GET /v1/candidates/{id} (the record). */
export const record = (who: Caller, id: string, t: Tables, o: O9 = {}): Run => route('getCandidate', RECORD, who, { path: { id } }, t, o);

/**
 * One pass of flags at `now`: the hourly job, then the rule engine on every candidate row the job changed (what the stream does on
 * AWS), plus the rows named in `also` (a row somebody changed). The flags are the notification rows, event rows and drafts that come out.
 * A test that moves the clock and changes no row only gets a flag if the hourly job (or the engine itself) makes it.
 */
export function pass(t: Tables, o: O9 & { also?: string[] } = {}): { m: Run; e: Run | undefined; t: Tables; ids: string[] } {
  const now = o.now ?? NOW;
  const m = monitor(t, now, { env: o.env, pool: o.pool });
  const sagas = (tt: Tables) => Object.fromEntries(rowsOf(tt, TABLE.state).filter((r) => r['SK'] === 'SAGA').map((r) => [r['PK'] as string, JSON.stringify(r)]));
  const before = sagas(t);
  const after = sagas(m.tables);
  const ids = [...new Set([...Object.keys(after).filter((pk) => before[pk] !== after[pk]).map((pk) => pk.replace('CANDIDATE#', '')), ...(o.also ?? [])])];
  if (ids.length === 0) return { m, e: undefined, t: m.tables, ids };
  const e = evaluate(m.tables, ids, { now, env: o.env, pool: o.pool });
  return { m, e, t: e.tables, ids };
}
/** The flags of one rule for one candidate in a world: who was told, and the title. */
export const told = (t: Tables, rule: string, id: string) => flagsFor(t, rule, id);
export const whoOf = (rows: Record<string, any>[]) => rows.map((n) => String(n['PK']).replace(/^USER#/, '')).sort();
/** The tile for a rule on a candidate, as the tiles route answers it. */
export function tileOf(t: Tables, rule: string, id: string, o: O9 = {}) {
  const r = tiles(C.recruiter, t, o);
  return (bodyOf(r).tiles as any[] | undefined)?.find((x) => x.ruleId === rule && x.entityId === id);
}
export const tileIds = (t: Tables, id: string, o: O9 = {}): string[] => ((bodyOf(tiles(C.recruiter, t, o)).tiles as any[] | undefined) ?? []).filter((x) => x.entityId === id).map((x) => x.ruleId).sort();

export const QUIET = 'RULE-QUIET-001';
export const STRONG = 'RULE-QUIETSTRONG-001';
export const RETIRED_IDS = ['RULE-DROP-001', 'RULE-COOLING-001', 'RULE-HIPO-001', 'RULE-FASTTRACK-001', 'RULE-RISK-001', 'RULE-EVAL-001'];
export const TITLE = { quiet: (first: string, last: string) => `${first} ${last} has gone quiet`, strong: 'Strong candidate going quiet' };
/** The rows of the draft marker (pinned: PK CANDIDATE#<id>, SK DRAFTMARK#candidate_check_in). */
export const markerRows = (t: Tables, id: string) => rowsOf(t, TABLE.state).filter((r) => r['PK'] === `CANDIDATE#${id}` && String(r['SK']).startsWith('DRAFTMARK#') && r['cleared_at'] === undefined);
export const checkIns = (t: Tables, id?: string) => draftRows(t).filter((d) => d['kind'] === 'candidate_check_in' && (id === undefined || d['candidate_id'] === id));
export const draftIdOf = (d: Record<string, any>) => String(d['SK']).replace('DRAFT#', '');
export const read = (...p: string[]) => require('node:fs').readFileSync(join(REPO, ...p), 'utf8') as string;
