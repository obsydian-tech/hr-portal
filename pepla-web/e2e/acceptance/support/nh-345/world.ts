import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { CLOCK } from '../rec-15/world';
import { HOOKS } from '../int-04/world';
import {
  A, B, C, H, K, NOW, OFFER, P, REC_U, SUB, TABLE, X, av, bodyOf, evaluate, interviewRow, liveLock, monitor, offerRowOf, plain, rowsOf, seedRow,
  statusOf, tiles as tiles09, voteRow, withRows, world as world09, type O9, type Run, type Tables,
} from '../rec-09/world';
import { R } from '../int-01/world';
import type { Caller } from '../rec-04/world';

/**
 * NH-345 (REC-UI-05 leftovers L-1, L-3, L-4): the server world of the card (spec onboarding-cards/specs/NH-345.md, AC-1 to AC-5a). Nothing
 * here is application code.
 *
 * It is REC-09's world (companies A and B with the real Standard pack, INT-01's people, the fixed clock NOW 2026-11-23 12:00 UTC) with the
 * live offers this card reads, written the way lambda/shared/recruitment-actions/offers.mjs writes them: the offer row PK OFFER#<id>, SK OFFER
 * (tenant_id, candidate_id, state, drafted_by, drafted_by_name), and the candidate's lock row PK TENANT#<company>#OFFER_LIVE#<candidate>, SK LOCK
 * with live_offer_id (REC-09's `liveLock`). The dev seed has no offer waiting for approval, so every offer here is made by the test.
 *
 * The flags come from the real hourly job and the real rule engine on these rows (no rule is rewritten):
 *   - "Offer approval waiting" (RULE-APPROVAL-001): an offer WAITING_APPROVAL submitted 49 hours before NOW; the hourly job at NOW copies the
 *     wait onto the candidate's row (age 2 days), the engine then fires the rule.
 *   - "Offer expires {day}" (RULE-OFFER-001): a SENT offer that expires two days after NOW (REC-09's EXPIRY).
 *   - "Feedback overdue from {name}" (RULE-FEEDBACK-001): interviews whose feedback is past due (INT-01's rows).
 * After the engine has run, the tiles answer is read with the offer and lock rows changed in place: the tiles Lambda reads them at request
 * time, so one engine run serves every case of AC-3.
 */
export { A, B, C, H, K, NOW, OFFER, P, REC_U, SUB, TABLE, X, av, bodyOf, evaluate, plain, rowsOf, statusOf };
export type { Run, Tables, Caller };

/** The candidates this card adds (company A unless it says otherwise). */
export const K5 = {
  /** A candidate in Offer whose hiring manager is hm2A (AC-5a), with an offer waiting for approval. */
  hm2: 'CAND-NH345HM2OFFERAAAAAAAA1',
  /** A candidate in Interview with two interviews whose feedback is past due (AC-4). */
  fb: 'CAND-NH345FEEDBACKAAAAAAAA1',
  /** Company B's candidate in Interview with feedback past due (AC-4, B's own due hours). */
  fbB: 'CAND-NH345FEEDBACKBBBBBBBB1',
};
/** Offer ids of this card. */
export const O5 = {
  /** A's offer for K.appr, waiting for approval, drafted by Lerato Mokoena (X.ap1). */
  appr: 'offer-nh345appr00000001',
  /** A's offer for K.offer, sent, expiring two days after NOW, drafted by A's Recruiter SUB.recA (Thandi Dube). */
  sent: 'offer-nh345sent00000001',
  /** A's offer for K5.hm2, waiting for approval, drafted by hm2A. */
  hm2: 'offer-nh345hm2000000001',
  /** B's own offer for K.offerB, waiting for approval. */
  b: 'offer-nh345bbbb00000001',
  /** A's offer row naming B's candidate (company walk trap). */
  aForB: 'offer-nh345aforb0000001',
  /** A's second offer for K.appr, sent (state traps). */
  apprSent: 'offer-nh345apprsent0001',
  /** A's offer row of another candidate (K.noEmail), waiting for approval. */
  other: 'offer-nh345other000001',
};
export const NAME = { lerato: 'Lerato Mokoena', thandi: 'Thandi Dube', hm2: 'Refilwe Sithole', bDrafter: 'Bongi Bhengu' };

/** Submitted 49 hours before NOW: the hourly job at NOW counts a wait of 2 whole days. */
export const SUBMITTED = H(-49);

/** An offer row as offers.mjs stores it, with the drafter's name (REC-09's offerRowOf plus drafted_by_name). */
export function offerRow(id: string, cand: string, o: { company?: string; state?: string; expiry?: string; drafter?: string; drafterName?: string | null; submittedAt?: string } = {}) {
  const row = plain(offerRowOf(id, cand, { company: o.company, state: o.state, expiry: o.expiry, drafter: o.drafter, submittedAt: o.submittedAt }));
  if (o.drafterName !== null) row['drafted_by_name'] = o.drafterName ?? NAME.lerato;
  return av(row);
}
export { liveLock };
/** The lock row an accepted offer leaves (offers.mjs accept: offer_id and expires_at, no live_offer_id). */
export const acceptedLock = (company: string, cand: string, offerId: string) => av({ PK: `TENANT#${company}#OFFER_LIVE#${cand}`, SK: 'LOCK', offer_id: offerId, expires_at: H(24 * 30), tenant_id: company });

/** The rows of this card's world, before the hourly job and the engine run. */
function rows() {
  return [
    // AC-1: A's offer waiting for approval, drafted by Lerato Mokoena.
    offerRow(O5.appr, K.appr, { state: 'WAITING_APPROVAL', submittedAt: SUBMITTED, drafter: X.ap1, drafterName: NAME.lerato }), liveLock(A, K.appr, O5.appr),
    // AC-2: A's sent offer expiring in two days, drafted by A's Recruiter.
    offerRow(O5.sent, K.offer, { state: 'SENT', drafter: SUB.recA, drafterName: NAME.thandi }), liveLock(A, K.offer, O5.sent),
    // AC-5a: hm2A's candidate with an offer waiting, drafted by hm2A.
    seedRow(K5.hm2, 'Warehouse', 'Offer', 'OFFER', 10, { role: R.warehouse, hm: SUB.hm2A }),
    offerRow(O5.hm2, K5.hm2, { state: 'WAITING_APPROVAL', submittedAt: SUBMITTED, drafter: SUB.hm2A, drafterName: NAME.hm2 }), liveLock(A, K5.hm2, O5.hm2),
    // AC-5: B's own offer waiting, for B's own candidate.
    offerRow(O5.b, K.offerB, { company: B, state: 'WAITING_APPROVAL', submittedAt: SUBMITTED, drafter: X.apB, drafterName: NAME.bDrafter }), liveLock(B, K.offerB, O5.b),
    // AC-4: two interviews of A's candidate, feedback past due for two different people at different times.
    seedRow(K5.fb, 'Feed', 'Back', 'INTERVIEW', 10),
    seedRow(K5.fbB, 'Bee', 'Feedback', 'INTERVIEW', 10, { company: B, role: R.b, hm: SUB.hmB }),
  ];
}
/** The interviews of AC-4: `early` (panel p2, 100 hours before NOW) and `late` (panel p1, 60 hours before NOW). */
export const IV = { early: 'iv-nh345-early', late: 'iv-nh345-late', b: 'iv-nh345-b' };
export const IV_AT = { early: H(-100), late: H(-60), b: H(-100) };
export function interviews(order: 'early-first' | 'late-first' = 'early-first') {
  const early = interviewRow({ id: IV.early, cand: K5.fb, at: IV_AT.early, panel: [P.p2] });
  const late = interviewRow({ id: IV.late, cand: K5.fb, at: IV_AT.late, panel: [P.p1] });
  return order === 'early-first' ? [early, late] : [late, early];
}
export const interviewB = () => interviewRow({ id: IV.b, cand: K5.fbB, at: IV_AT.b, company: B, panel: [P.pB ?? SUB.panelB] });
export { voteRow, withRows };

let base: Tables | undefined;
/**
 * REC-09's world with this card's rows, after the hourly job and the engine have run at NOW on every candidate of this card:
 * the snapshots and flags are made. Each call hands back its own copy.
 */
export function world(): Tables {
  if (!base) {
    const t = withRows(world09(), [...rows(), ...interviews(), interviewB()]);
    const m = monitor(t);
    if (m.error) throw new Error(`nh-345 world: hourly job threw ${m.error.message}`);
    const e = evaluate(m.tables, [K.appr, K.offer, K5.hm2, K.offerB, K5.fb, K5.fbB]);
    if (e.error) throw new Error(`nh-345 world: engine threw ${e.error.message}`);
    base = e.tables;
  }
  return structuredClone(base);
}

// ---------------------------------------------------------------- changing rows in place

const keyOf = (r: any) => `${r['PK']?.['S']}|${r['SK']?.['S']}`;
/** The world with these rows put in (a row with the same PK and SK is replaced). */
export function put(t: Tables, ...add: any[]): Tables {
  const out = structuredClone(t);
  const keys = new Set(add.map(keyOf));
  out[TABLE.state] = [...(out[TABLE.state] ?? []).filter((r) => !keys.has(keyOf(r))), ...add];
  return out;
}
/** The world without the row of this PK and SK. */
export function drop(t: Tables, pk: string, sk: string): Tables {
  const out = structuredClone(t);
  out[TABLE.state] = (out[TABLE.state] ?? []).filter((r) => keyOf(r) !== `${pk}|${sk}`);
  return out;
}
/** A row changed in place (throws unless exactly one row has this PK and SK). */
export function change(t: Tables, pk: string, sk: string, values: Record<string, unknown>): Tables {
  const out = structuredClone(t);
  let found = 0;
  out[TABLE.state] = (out[TABLE.state] ?? []).map((r) => {
    if (keyOf(r) !== `${pk}|${sk}`) return r;
    found++;
    const m: Record<string, any> = { ...plain(r), ...values };
    for (const [k, v] of Object.entries(values)) if (v === undefined) delete m[k];
    return av(m);
  });
  if (found !== 1) throw new Error(`nh-345 change: ${found} rows for ${pk} ${sk}`);
  return out;
}
export const lockPk = (company: string, cand: string) => `TENANT#${company}#OFFER_LIVE#${cand}`;
export const offerPk = (id: string) => `OFFER#${id}`;

// ---------------------------------------------------------------- runs

/** The preload that can make one read fail (support/nh-345/fail-read.mjs), with REC-09's own preloads. */
const FAIL = join(__dirname, 'fail-read.mjs');
const NODE_OPTIONS_FAIL = [CLOCK, HOOKS, FAIL].map((f) => `--import=${pathToFileURL(f).href}`).join(' ');
export type O5 = O9 & { query?: Record<string, string>; headers?: Record<string, string>; claims?: Record<string, unknown>; failPk?: string };
/** GET /v1/intelligence/tiles as `who`. `failPk`: every GetItem whose PK is this value throws. */
export function tiles(who: Caller, t: Tables, o: O5 = {}): Run {
  const { failPk, ...rest } = o;
  if (!failPk) return tiles09(who, t, rest);
  return tiles09(who, t, { ...rest, env: { ...(rest.env ?? {}), NODE_OPTIONS: NODE_OPTIONS_FAIL, NH345_FAIL_PK: failPk } });
}
export type Tile = { id: string; ruleId: string; entityId: string; title: string; why: Record<string, unknown>; offer?: unknown; dueAt?: unknown; [k: string]: unknown };
/** The tiles of an answer. */
export const tilesOf = (r: Run): Tile[] => ((bodyOf(r)?.tiles ?? []) as Tile[]);
/** The one tile of this rule and candidate (undefined when there is none). */
export const tileOf = (r: Run, ruleId: string, cand: string): Tile | undefined => tilesOf(r).find((x) => x.ruleId === ruleId && x.entityId === cand);
/** DynamoDB calls the run made that are not reads. */
export const writesOf = (r: Run): string[] => r.calls.filter((c: any) => c.service === 'dynamodb' && !['Query', 'GetItem', 'Scan', 'BatchGetItem'].includes(c.op)).map((c: any) => `${c.op} ${c.table}`);

/** Callers of this card beyond REC-04's: a second Recruiter of A (rec2, never the drafter) and A's Recruiter REC_U. */
export const CC = {
  rec2: { name: 'Second Recruiter of A', groups: ['hr_staff', 'perm-recruitment'], sub: X.rec2 } as Caller,
  recU: { name: 'Recruiter REC_U of A', groups: ['hr_staff', 'perm-recruitment'], sub: REC_U } as Caller,
};
