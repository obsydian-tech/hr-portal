import { A, B, NOW, R, SUB, TABLE, ago, av, plain, rowsOf, world as world298, readsOf, isInterviewQuery, isVersionRead, isActiveSettingsQuery, failNth, type Read, type Run, type Tables, type Row } from '../nh-298/world';
import { interviewRow, rowsOfCandidate, withNewVersion, withSetting } from '../rec-15c/world';

/**
 * NH-301 step A: the card's own world (spec onboarding-cards/specs/NH-301.md, rules A1 to A3, AC-A1 to AC-A6). Nothing here is application code.
 *
 * It is NH-298's world (REC-15 step C's world: companies A and B with the real Standard pack, REC-04's roles, REC-15's and REC-15 step C's
 * candidates with their interview rows, NH-298's interview and offer candidates, at REC-15's fixed clock NOW) with the candidates below added.
 * The list runs the real lambda/getCandidates and the record the real lambda/getCandidate, each call a fresh Node process against REC-14's fake
 * AWS (REC-15's runRoute). Nothing calls AWS or any AI.
 *
 * The Standard pack: interviews JUNIOR needs PHONE_SCREEN, MID adds TECHNICAL, SENIOR adds BEHAVIORAL (a level it does not name needs nothing).
 * REJECTION_RULES.decider is HR_OR_HM for JUNIOR, MID and SENIOR; a level it does not name (INTERN) falls to HR_ONLY.
 *
 * Company A, Fleet controller (MID), hiring manager hmA, PHONE_SCREEN and TECHNICAL completed ("ready"), unless said:
 *   ready      ready: waiting for hmA's decision.
 *   oldName    the old stage name PANEL_INTERVIEW (read as Interview), ready: waiting.
 *   junior     JUNIOR, PHONE_SCREEN completed only (all JUNIOR needs): waiting.
 *   intern     INTERN (no interview rule, no decider: HR_ONLY), PHONE_SCREEN completed: 0 of 0, waiting for a Recruiter, never for hmA.
 *   short      PHONE_SCREEN completed, TECHNICAL scheduled: not waiting (1 of 2).
 *   foreign    PHONE_SCREEN completed and a TECHNICAL marked completed but stamped company B: not waiting (1 of 2).
 *   pendHr     ready, but a Not hired waits for HR's confirmation: not waiting.
 *   pendHm     ready, but a Not hired waits for hmA's own confirmation: not waiting (D-301.11).
 *   offer      at Offer, both done: not waiting.         hired   Hired, both done: not waiting.
 *   notHired   Not hired from Interview, both done: not waiting.     screening  Screening: not waiting.
 *   other      ready, hiring manager hm2A: waiting for hm2A, never for hmA.
 *   added      ready, hiring manager hm2A, added by the Recruiter recA ("mine" for recA).
 *   paged      six interview rows, four cancelled first, then the two completed ones: ready (AC-A1 also reads with Query pages of 4).
 *   heldRej    ready, held to REJECTION_RULES v1 (settingVersions). The plain world's v1 is the active one, so it waits as `ready` does; the
 *              worlds `heldHrOnly` and `heldHrOrHm` make v1 and the active v2 disagree, and the row must follow v1.
 *   heldTypes  ready, held to INTERVIEW_TYPES v1; with `newerTypes` (v2: MID needs all three) it still waits and `ready` does not.
 *   aNamesHmB  company A's row, ready, whose hiringManagerId is company B's manager: never theirs.
 *   strayB     in company A's list partition but stamped company B, ready, hmA: nobody's.
 * Company B, B's role, hiring manager hmB, ready (B's own interview rows):
 *   bReady     waiting for hmB and for B's Recruiter.
 *   bNamesHmA  company B's row whose hiringManagerId is company A's manager hmA: waiting for B's Recruiter only, never for hmA.
 * Only in `withMissing`: missTypes (held to INTERVIEW_TYPES v7) and missRej (held to REJECTION_RULES v9), both ready: versions that are not there.
 *
 * Every name here is unique in the world ("Nhthreeone" first names, a different last name each), so a text check on a whole answer finds any.
 */
export { A, B, NOW, R, SUB, TABLE, ago, av, plain, rowsOf, readsOf, isInterviewQuery, isVersionRead, isActiveSettingsQuery, failNth };
export type { Read, Run, Tables, Row };

const id = (tag: string) => `CAND-301NH301${tag.toUpperCase().replace(/[^0-9A-Z]/g, '').padEnd(8, 'Z').slice(0, 8)}ZZZZZZ1`;
export const P = {
  ready: id('ready'), oldName: id('oldname'), junior: id('junior'), intern: id('intern'), short: id('short'), foreign: id('foreign'),
  pendHr: id('pendhr'), pendHm: id('pendhm'), offer: id('offer'), hired: id('hired'), notHired: id('nothired'), screening: id('screen'),
  other: id('other'), added: id('added'), paged: id('paged'), heldRej: id('heldrej'), heldTypes: id('heldtyp'), aNamesHmB: id('anameshb'),
  strayB: id('strayb'), bReady: id('bready'), bNamesHmA: id('bnamesha'), missTypes: id('misstyp'), missRej: id('missrej'),
};
export const FIRST = 'Nhthreeone';

type Iv = { n: number; type: string; status: string; panel: string[]; company?: string };
const done = (n: number, type: string, panel: string[] = [SUB.panelA], company?: string): Iv => ({ n, type, status: 'COMPLETED', panel, ...(company ? { company } : {}) });
const planned = (n: number, type: string): Iv => ({ n, type, status: 'SCHEDULED', panel: [SUB.panelA] });
const cancelled = (n: number, type: string): Iv => ({ n, type, status: 'CANCELLED', panel: [SUB.panelA] });
const BOTH = () => [done(1, 'PHONE_SCREEN'), done(2, 'TECHNICAL')];
const BOTH_B = () => [done(1, 'PHONE_SCREEN', [SUB.panelB]), done(2, 'TECHNICAL', [SUB.panelB])];
type C = Parameters<typeof rowsOfCandidate>[1];
const cand = (last: string, stage: string, o: Partial<C> = {}): C => ({ first: FIRST, last, company: A, stage, role: R.fleet, hm: SUB.hmA, entered: 12, ivs: BOTH(), ...o });
const PEND_HR = { by: SUB.recA, reason_code: 'WITHDREW', awaiting: { kind: 'HR' } };
const PEND_HM = { by: SUB.recA, reason_code: 'WITHDREW', awaiting: { kind: 'HIRING_MANAGER', personId: SUB.hmA } };

export const CANDS: Record<string, C> = {
  [P.ready]: cand('Ready', 'INTERVIEW'),
  [P.oldName]: cand('Oldname', 'PANEL_INTERVIEW'),
  [P.junior]: cand('Junior', 'INTERVIEW', { level: 'JUNIOR', ivs: [done(1, 'PHONE_SCREEN')] }),
  [P.intern]: cand('Intern', 'INTERVIEW', { level: 'INTERN', ivs: [done(1, 'PHONE_SCREEN')] }),
  [P.short]: cand('Short', 'INTERVIEW', { ivs: [done(1, 'PHONE_SCREEN'), planned(2, 'TECHNICAL')] }),
  [P.foreign]: cand('Foreign', 'INTERVIEW', { ivs: [done(1, 'PHONE_SCREEN'), done(2, 'TECHNICAL', [SUB.panelA], B)] }),
  [P.pendHr]: cand('Pendinghr', 'INTERVIEW', { extra: { not_hired_pending: PEND_HR } }),
  [P.pendHm]: cand('Pendinghm', 'INTERVIEW', { extra: { not_hired_pending: PEND_HM } }),
  [P.offer]: cand('Atoffer', 'OFFER'),
  [P.hired]: cand('Washired', 'HIRED'),
  [P.notHired]: cand('Wasnothired', 'NOT_HIRED', { extra: { stage_before_not_hired: 'INTERVIEW', not_hired_at: ago(3), reason_code: 'WITHDREW', decided_by: SUB.recA, decided_by_kind: 'PERSON' } }),
  [P.screening]: cand('Atscreening', 'SCREENING', { ivs: [] }),
  [P.other]: cand('Otherhm', 'INTERVIEW', { hm: SUB.hm2A }),
  [P.added]: cand('Addedbyrec', 'INTERVIEW', { hm: SUB.hm2A, extra: { added_by: SUB.recA } }),
  [P.paged]: cand('Pagedivs', 'INTERVIEW', { ivs: [cancelled(1, 'PHONE_SCREEN'), cancelled(2, 'PHONE_SCREEN'), cancelled(3, 'TECHNICAL'), cancelled(4, 'TECHNICAL'), done(5, 'PHONE_SCREEN'), done(6, 'TECHNICAL')] }),
  [P.heldRej]: cand('Heldrules', 'INTERVIEW', { extra: { settingVersions: { REJECTION_RULES: 1 } } }),
  [P.heldTypes]: cand('Heldtypes', 'INTERVIEW', { extra: { settingVersions: { INTERVIEW_TYPES: 1 } } }),
  [P.aNamesHmB]: cand('Namesbmanager', 'INTERVIEW', { hm: SUB.hmB }),
  [P.strayB]: cand('Strayrow', 'INTERVIEW', { extra: { tenant_id: B, tenantId: B } }),
  [P.bReady]: cand('Bready', 'INTERVIEW', { company: B, role: R.b, hm: SUB.hmB, ivs: BOTH_B() }),
  [P.bNamesHmA]: cand('Bnamesamanager', 'INTERVIEW', { company: B, role: R.b, hm: SUB.hmA, ivs: BOTH_B() }),
};
export const MISSING: Record<string, C> = {
  [P.missTypes]: cand('Missingtypes', 'INTERVIEW', { extra: { settingVersions: { INTERVIEW_TYPES: 7 } } }),
  [P.missRej]: cand('Missingrules', 'INTERVIEW', { extra: { settingVersions: { REJECTION_RULES: 9 } } }),
};
/** The full name each of this card's candidates has. */
export const nameOf = (cid: string) => `${FIRST} ${(CANDS[cid] ?? MISSING[cid])!.last}`;

/** Company A's candidates of this card that wait for hmA's decision on the plain world (the explicit list; the record is the other reference). */
export const WAITING_HMA = [P.ready, P.oldName, P.junior, P.paged, P.heldRej, P.heldTypes];
/** Of this card's company A candidates, the ones hmA never sees with awaiting_decision=true on the plain world. */
export const NOT_WAITING_HMA = [P.intern, P.short, P.foreign, P.pendHr, P.pendHm, P.offer, P.hired, P.notHired, P.screening, P.other, P.added, P.aNamesHmB, P.strayB, P.bNamesHmA];
/** This card's company A candidates a Recruiter of A sees waiting on the plain world. */
export const WAITING_REC_A = [P.ready, P.oldName, P.junior, P.intern, P.paged, P.heldRej, P.heldTypes, P.other, P.added, P.aNamesHmB];
/** Every candidate of this card that is company A's (by its stamp), and every one that is B's. */
export const OF_A = Object.keys(CANDS).filter((k) => CANDS[k]!.company === A && k !== P.strayB);
export const OF_B = Object.keys(CANDS).filter((k) => CANDS[k]!.company === B);

function rowsOfCard(cands: Record<string, C>): Row[] {
  return Object.entries(cands).flatMap(([k, c]) => rowsOfCandidate(k, c));
}

/** NH-298's world with this card's candidates. Each call hands back its own copy. */
export function world(): Tables {
  const t = world298();
  t[TABLE.state] = [...(t[TABLE.state] ?? []), ...rowsOfCard(CANDS)];
  return t;
}
/** The world with the two rows held to setting versions that are not there. */
export function withMissing(t: Tables = world()): Tables {
  const out = structuredClone(t);
  out[TABLE.state] = [...(out[TABLE.state] ?? []), ...rowsOfCard(MISSING)];
  return out;
}
const setDecider = (d: any, v: 'HR_ONLY' | 'HR_OR_HM', level?: string) => { for (const l of Object.keys(d.decider)) if (!level || l === level) d.decider[l] = v; return d; };
/** Company A's REJECTION_RULES with the decider set (for every level, or one), same version (the active v1 changed in place). */
export const withDecider = (t: Tables, v: 'HR_ONLY' | 'HR_OR_HM', level?: string) => withSetting(t, A, 'REJECTION_RULES', (d) => setDecider(d, v, level));
/** v1 of A's REJECTION_RULES says HR_ONLY for MID; a new active v2 says HR_OR_HM everywhere. heldRej is held to v1. */
export const heldHrOnly = () => withNewVersion(withDecider(world(), 'HR_ONLY', 'MID'), A, 'REJECTION_RULES', (d) => setDecider(d, 'HR_OR_HM')).t;
/** v1 of A's REJECTION_RULES says HR_OR_HM; a new active v2 says HR_ONLY for MID. heldRej is held to v1. */
export const heldHrOrHm = () => withNewVersion(world(), A, 'REJECTION_RULES', (d) => setDecider(d, 'HR_ONLY', 'MID')).t;
/** A new active INTERVIEW_TYPES v2 for company A in which MID needs all three types. heldTypes is held to v1. */
export const newerTypes = () => withNewVersion(world(), A, 'INTERVIEW_TYPES', (d) => ({ ...d, requiredByLevel: { ...d.requiredByLevel, MID: ['PHONE_SCREEN', 'TECHNICAL', 'BEHAVIORAL'] } })).t;
/** Company A with no REJECTION_RULES row at all (the decision decider falls back to the default HR_OR_HM; the move decider to HR_ONLY). */
export function withoutRejectionRules(t: Tables = world()): Tables {
  const out = structuredClone(t);
  out[TABLE.config] = (out[TABLE.config] ?? []).filter((r) => {
    const p = plain(r);
    return !(p['PK'] === `TENANT#${A}` && String(p['SK'] ?? '').startsWith('CONFIG#REJECTION_RULES#'));
  });
  return out;
}
/** Company A's interview rows of one candidate taken away and replaced (used to make a row not ready). */
export function withInterviews(t: Tables, cid: string, ivs: Iv[], company = A): Tables {
  const out = structuredClone(t);
  out[TABLE.state] = [...(out[TABLE.state] ?? []).filter((r) => { const p = plain(r); return !(p['PK'] === `CANDIDATE#${cid}` && String(p['SK']).startsWith('INTERVIEW#')); }), ...ivs.map((iv) => interviewRow(cid, company, iv))];
  return out;
}
