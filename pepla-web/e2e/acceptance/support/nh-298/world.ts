import { A, B, NOW, R, SUB, TABLE, ago, av, plain, rowsOf, type Run, type Tables, type Row } from '../rec-15c/world';
import { K } from '../rec-15/world';
import { LOCK_V1, Q, interviewRow, rowsOfCandidate, withNewVersion, world as world15c } from '../rec-15c/world';

/**
 * NH-298: the card's own world and helpers (spec onboarding-cards/specs/NH-298.md). Nothing here is application code.
 *
 * It is REC-15 step C's world (companies A and B with the real Standard pack, REC-04's roles, REC-15's candidates and the record's candidates
 * with their interview rows, at REC-15's fixed clock NOW) with the rows below added. The list runs the real lambda/getCandidates and the record
 * the real lambda/getCandidate, each call a fresh Node process against REC-14's fake AWS (REC-15's runRoute). Nothing calls AWS or any AI.
 *
 * The Standard pack's interview rule: JUNIOR needs PHONE_SCREEN, MID adds TECHNICAL, SENIOR adds BEHAVIORAL. A level the rule does not name needs
 * nothing (0 of 0).
 *
 * Interview rows of company A added here (Fleet controller, hiring manager hmA, MID unless said):
 *   mixed    PHONE_SCREEN cancelled, TECHNICAL did not happen, TECHNICAL scheduled, BEHAVIORAL completed (not required for MID): 0 of 2.
 *   zero     level INTERN, which the rule does not name, PHONE_SCREEN completed: 0 of 0.
 *   locked   held to every setting's version 1 (LOCK_V1), PHONE_SCREEN completed. With INTERVIEW_TYPES v2 active (MID needs all three) it is
 *            still counted by v1: 1 of 2.
 *   unlocked the same rows, no settingVersions: counted by the active version, 1 of 2 today, 1 of 3 with v2.
 *   paged    six interview rows, four cancelled ones first, then PHONE_SCREEN and TECHNICAL completed: 2 of 2 (2 of 3 with v2). AC-1 also
 *            runs the list with Query pages of 4, so the two that count are on the second page.
 *   other    held to STAGE_CONFIG v1 only (INTERVIEW_TYPES not locked), PHONE_SCREEN completed. With STAGE_CONFIG v2 and INTERVIEW_TYPES v2 active it
 *            is counted by the active INTERVIEW_TYPES (1 of 3) and its STAGE_CONFIG v1 row is still read.
 * Offer rows of company A (each its own candidate, hiring manager hmA, an offer written the way createOffer writes it, offers.mjs, with the lock
 * TENANT#<company>#OFFER_LIVE#<candidate> / LOCK naming it):
 *   sent (SENT: true); draft, waiting, approved (false); noLock (no lock, no old row: false); emptyLock (a lock with no live_offer_id: false);
 *   missing (a lock naming an offer that is not there: false); bOffer (a lock naming an offer stamped company B: false); otherCand (a lock naming
 *   a SENT offer of another candidate: false); declined, withdrawn, expired, accepted (a lock still naming an ended offer: false);
 *   lockB (a lock under A's key but stamped B, naming a SENT offer of A: false); oldSent (old-shape CANDIDATE#/OFFER row OFFER_SENT: true);
 *   oldSentNew (old-shape row in state SENT: true); oldMoved (old OFFER_SENT that the migration moved, moved_to: false); oldDraft (old IN_APPROVAL: false).
 * Company B:
 *   Q.bCand (Interview, B's role, 1 of 2) gets an interview row stamped company A under its key, TECHNICAL completed: B still reads 1 of 2.
 *   bLockA (Offer): B's lock names an offer of A (A-stamped, SENT, for this candidate): false.   bSent (Offer): B's own SENT offer: true.
 *
 * Every offer carries a salary, a currency, dates, a drafter id and a drafter name no list field could hold, so a text check on the whole answer
 * finds any of them.
 */
export { A, B, NOW, R, SUB, TABLE, Q, LOCK_V1, ago, av, plain, rowsOf };
export type { Run, Tables, Row };

const id = (tag: string) => `CAND-298NH298${tag.toUpperCase().replace(/[^0-9A-Z]/g, '').padEnd(8, 'Z').slice(0, 8)}ZZZZZZ1`;
export const N = {
  mixed: id('mixed'), zero: id('zero'), locked: id('locked'), unlocked: id('unlockd'), other: id('lockstg'), missIv: id('missiv'), missOther: id('missstg'),
  sent: id('osent'), draft: id('odraft'), waiting: id('owait'), approved: id('oappr'), noLock: id('onolock'), emptyLock: id('oempty'), missing: id('omiss'),
  bOffer: id('oboffer'), otherCand: id('oother'), declined: id('odecl'), withdrawn: id('owith'), expired: id('oexp'), accepted: id('oacc'), lockB: id('olockb'),
  oldSent: id('oldsnt'), oldSentNew: id('oldnew'), oldMoved: id('oldmov'), oldDraft: id('olddrft'),
  bLockA: id('blocka'), bSent: id('bsent'), paged: id('paged'),
};

/** What only an offer holds: none of it may ever be in a list answer. */
/** Older candidates at Offer with no offer row at all (rec-15's o1 and o2, rec-15c's offer). */
export const K_OFFER_IDS = [K.o1, K.o2, Q.offer];
export const SALARY = 734298;
export const OFFER_TEXT = { salary: String(SALARY), currency: 'ZAR', start: '2027-02-01', expiry: '2027-01-15', drafter: 'sub-nh298-drafter', drafterName: 'Zz Drafter Nh298', note: 'zz-nh298-offer-note' };
let n = 0;
const offerIdOf = (tag: string) => `offer-29800000-0000-4000-8000-${tag.toLowerCase().replace(/[^0-9a-z]/g, '').padEnd(12, '0').slice(0, 12)}`;
export const O: Record<string, string> = {};
const oid = (tag: string) => (O[tag] = offerIdOf(tag));

/** The offer row createOffer writes (offers.mjs), in `state`. */
export function offerRow(offerId: string, candidateId: string, state: string, company = A): Row {
  const at = '2026-11-20T08:00:00.000Z';
  n += 1;
  return av({
    PK: `OFFER#${offerId}`, SK: 'OFFER', offer_id: offerId, candidate_id: candidateId, role_id: R.fleet, candidate_name: 'Nh298 Offerperson', role_title: 'Fleet controller',
    state, version: 3, salary: SALARY, currency: OFFER_TEXT.currency, start_date: OFFER_TEXT.start, expiry_date: OFFER_TEXT.expiry, notes: OFFER_TEXT.note,
    drafted_by: OFFER_TEXT.drafter, drafted_by_name: OFFER_TEXT.drafterName, created_at: at, updated_at: at, approval_history: [],
    history: [{ at, by: OFFER_TEXT.drafter, from: null, to: 'DRAFT' }, ...(state === 'DRAFT' ? [] : [{ at, by: OFFER_TEXT.drafter, from: 'DRAFT', to: state }])],
    GSI2PK: `TENANT#${company}#OFFER`, GSI2SK: `${at}#${offerId}`, tenant_id: company,
  });
}
export const lockPk = (company: string, candidateId: string) => `TENANT#${company}#OFFER_LIVE#${candidateId}`;
/** The lock row under `keyCompany`'s key, stamped `rowCompany`; with no offer id it is a released lock. */
export const lockRow = (candidateId: string, liveOfferId: string | null, keyCompany = A, rowCompany = keyCompany): Row =>
  av({ PK: lockPk(keyCompany, candidateId), SK: 'LOCK', ...(liveOfferId ? { live_offer_id: liveOfferId } : {}), tenant_id: rowCompany });
/** An old-shape offer row (CANDIDATE#<id> / OFFER, REC-03's shape), with moved_to when the offer migration moved it. */
export const oldOfferRow = (candidateId: string, state: string, company = A, movedTo?: string): Row => av({
  PK: `CANDIDATE#${candidateId}`, SK: 'OFFER', offerId: `OFFER#${candidateId}`, candidateId, tenant_id: company, tenantId: company, state, positionLevel: 'MID',
  baseSalary: SALARY, currency: OFFER_TEXT.currency, approvalChain: [], currentApprovalStep: 0, configVersion: '1', interactionLog: [], createdAt: ago(100), updatedAt: ago(50),
  ...(movedTo ? { moved_to: movedTo } : {}),
});

type Iv = { n: number; type: string; status: string; panel: string[]; company?: string };
const iv = (k: number, type: string, status: string, company?: string): Iv => ({ n: k, type, status, panel: [SUB.panelA], ...(company ? { company } : {}) });
type C = Parameters<typeof rowsOfCandidate>[1];
const cand = (first: string, last: string, stage: string, o: Partial<C> = {}): C => ({ first, last, company: A, stage, role: R.fleet, hm: SUB.hmA, entered: 10, ...o });

/** The interview candidates of company A this card adds (their expected numbers on the plain world are in WANT). */
export const IV_CANDS: Record<string, C> = {
  [N.mixed]: cand('Nh298', 'Mixed', 'INTERVIEW', { ivs: [iv(1, 'PHONE_SCREEN', 'CANCELLED'), iv(2, 'TECHNICAL', 'DID_NOT_HAPPEN'), iv(3, 'TECHNICAL', 'SCHEDULED'), iv(4, 'BEHAVIORAL', 'COMPLETED')] }),
  [N.zero]: cand('Nh298', 'Zero', 'INTERVIEW', { level: 'INTERN', extra: { positionLevel: 'INTERN' }, ivs: [iv(1, 'PHONE_SCREEN', 'COMPLETED')] }),
  [N.locked]: cand('Nh298', 'Locked', 'INTERVIEW', { extra: { settingVersions: LOCK_V1 }, ivs: [iv(1, 'PHONE_SCREEN', 'COMPLETED')] }),
  [N.unlocked]: cand('Nh298', 'Unlocked', 'INTERVIEW', { ivs: [iv(1, 'PHONE_SCREEN', 'COMPLETED')] }),
  [N.other]: cand('Nh298', 'Otherlock', 'INTERVIEW', { extra: { settingVersions: { STAGE_CONFIG: 1 } }, ivs: [iv(1, 'PHONE_SCREEN', 'COMPLETED')] }),
  // Six interview rows: four cancelled first, the two COMPLETED required ones after them, so with pages of 4 they are on the second page: 2 of 2.
  [N.paged]: cand('Nh298', 'Paged', 'INTERVIEW', { ivs: [iv(1, 'PHONE_SCREEN', 'CANCELLED'), iv(2, 'PHONE_SCREEN', 'CANCELLED'), iv(3, 'TECHNICAL', 'CANCELLED'), iv(4, 'TECHNICAL', 'CANCELLED'), iv(5, 'PHONE_SCREEN', 'COMPLETED'), iv(6, 'TECHNICAL', 'COMPLETED')] }),
};
/** Interview rows held to a setting version that is not there (AC-6, D-298.4): only in the world `withMissingVersions` makes. */
export const MISSING_CANDS: Record<string, C> = {
  [N.missIv]: cand('Nh298', 'Missingtypes', 'INTERVIEW', { extra: { settingVersions: { INTERVIEW_TYPES: 7 } }, ivs: [iv(1, 'PHONE_SCREEN', 'COMPLETED')] }),
  [N.missOther]: cand('Nh298', 'Missingstage', 'INTERVIEW', { extra: { settingVersions: { STAGE_CONFIG: 9 } }, ivs: [iv(1, 'PHONE_SCREEN', 'COMPLETED')] }),
};

/** The offer candidates (every one at Offer, Fleet, hmA) and what offer_sent must be for a Recruiter of their company. */
export const OFFER_WANT: Record<string, boolean> = {
  [N.sent]: true, [N.draft]: false, [N.waiting]: false, [N.approved]: false, [N.noLock]: false, [N.emptyLock]: false, [N.missing]: false, [N.bOffer]: false,
  [N.otherCand]: false, [N.declined]: false, [N.withdrawn]: false, [N.expired]: false, [N.accepted]: false, [N.lockB]: false,
  [N.oldSent]: true, [N.oldSentNew]: true, [N.oldMoved]: false, [N.oldDraft]: false,
};
export const OFFER_LABEL: Record<string, string> = {
  [N.sent]: 'SENT', [N.draft]: 'DRAFT', [N.waiting]: 'WAITING_APPROVAL', [N.approved]: 'APPROVED', [N.noLock]: 'no lock row', [N.emptyLock]: 'a lock with no live_offer_id',
  [N.missing]: 'a lock naming a missing offer', [N.bOffer]: 'a lock naming an offer of company B', [N.otherCand]: 'a lock naming another candidate\'s SENT offer',
  [N.declined]: 'DECLINED', [N.withdrawn]: 'WITHDRAWN', [N.expired]: 'EXPIRED', [N.accepted]: 'ACCEPTED', [N.lockB]: 'a lock under A\'s key stamped company B',
  [N.oldSent]: 'old-shape OFFER_SENT', [N.oldSentNew]: 'old-shape SENT', [N.oldMoved]: 'old-shape OFFER_SENT moved by the migration', [N.oldDraft]: 'old-shape IN_APPROVAL',
};

function offerRows(): Row[] {
  const out: Row[] = [];
  const person = (cid: string, last: string, company = A, role = R.fleet, hm = SUB.hmA) => rowsOfCandidate(cid, cand('Nh298', last, 'OFFER', { company, role, hm }));
  const withLock = (cid: string, last: string, state: string) => { const o = oid(last); out.push(...person(cid, last), offerRow(o, cid, state), lockRow(cid, o)); };
  withLock(N.sent, 'Sent', 'SENT');
  withLock(N.draft, 'Draft', 'DRAFT');
  withLock(N.waiting, 'Waiting', 'WAITING_APPROVAL');
  withLock(N.approved, 'Approved', 'APPROVED');
  withLock(N.declined, 'Declined', 'DECLINED');
  withLock(N.withdrawn, 'Withdrawn', 'WITHDRAWN');
  withLock(N.expired, 'Expired', 'EXPIRED');
  withLock(N.accepted, 'Accepted', 'ACCEPTED');
  out.push(...person(N.noLock, 'Nolock'));
  out.push(...person(N.emptyLock, 'Emptylock'), lockRow(N.emptyLock, null));
  out.push(...person(N.missing, 'Missing'), lockRow(N.missing, oid('Missing')));
  { const o = oid('Boffer'); out.push(...person(N.bOffer, 'Boffer'), offerRow(o, N.bOffer, 'SENT', B), lockRow(N.bOffer, o)); }
  { const o = oid('Othercand'); out.push(...person(N.otherCand, 'Othercand'), offerRow(o, N.sent, 'SENT'), lockRow(N.otherCand, o)); }
  { const o = oid('Lockb'); out.push(...person(N.lockB, 'Lockb'), offerRow(o, N.lockB, 'SENT'), lockRow(N.lockB, o, A, B)); }
  out.push(...person(N.oldSent, 'Oldsent'), oldOfferRow(N.oldSent, 'OFFER_SENT'));
  out.push(...person(N.oldSentNew, 'Oldsentnew'), oldOfferRow(N.oldSentNew, 'SENT'));
  out.push(...person(N.oldMoved, 'Oldmoved'), oldOfferRow(N.oldMoved, 'OFFER_SENT', A, offerIdOf('moved')));
  out.push(...person(N.oldDraft, 'Olddraft'), oldOfferRow(N.oldDraft, 'IN_APPROVAL'));
  // Company B.
  { const o = oid('Blocka'); out.push(...person(N.bLockA, 'Blocka', B, R.b, SUB.hmB), offerRow(o, N.bLockA, 'SENT', A), lockRow(N.bLockA, o, B)); }
  { const o = oid('Bsent'); out.push(...person(N.bSent, 'Bsent', B, R.b, SUB.hmB), offerRow(o, N.bSent, 'SENT', B), lockRow(N.bSent, o, B)); }
  // A's interview row under B's candidate's key (company A stamp): B never counts it.
  out.push(interviewRow(Q.bCand, B, { n: 9, type: 'TECHNICAL', status: 'COMPLETED', panel: [SUB.panelA], company: A }));
  return out;
}

/** REC-15 step C's world with this card's rows. Each call hands back its own copy. */
export function world(): Tables {
  const t = world15c();
  t[TABLE.state] = [...(t[TABLE.state] ?? []), ...Object.entries(IV_CANDS).flatMap(([k, c]) => rowsOfCandidate(k, c)), ...offerRows()];
  return t;
}
/** The world with company A's INTERVIEW_TYPES at a new active v2 in which MID needs all three types (and STAGE_CONFIG at a new v2 too). */
export function withNewerSettings(): Tables {
  const a = withNewVersion(world(), A, 'INTERVIEW_TYPES', (d) => ({ ...d, requiredByLevel: { ...d.requiredByLevel, MID: ['PHONE_SCREEN', 'TECHNICAL', 'BEHAVIORAL'] } }));
  return withNewVersion(a.t, A, 'STAGE_CONFIG', (d) => ({ ...d })).t;
}
/** The world with the two candidates held to a setting version that is not there. */
export function withMissingVersions(t: Tables = world()): Tables {
  const out = structuredClone(t);
  out[TABLE.state] = [...(out[TABLE.state] ?? []), ...Object.entries(MISSING_CANDS).flatMap(([k, c]) => rowsOfCandidate(k, c))];
  return out;
}

// ---------------------------------------------------------------- readers

const S = (v: any) => (v && typeof v === 'object' && 'S' in v ? v.S : v);
export type Read = { op: string; table: string; pk?: string; sk?: string; index?: string; keyPk?: string; raw: string };
/** Every DynamoDB call of the run that is not a write, in order, with its key (GetItem) or its partition value (Query). */
export function readsOf(r: Run): Read[] {
  return (r.calls as any[])
    .filter((c) => c.service === 'dynamodb' && !/PutItem|UpdateItem|DeleteItem|BatchWriteItem|TransactWriteItems/.test(c.op))
    .map((c) => ({
      op: c.op, table: String(c.table ?? c.input?.TableName ?? ''), pk: S(c.input?.Key?.PK), sk: S(c.input?.Key?.SK), index: c.input?.IndexName,
      keyPk: S(c.input?.ExpressionAttributeValues?.[':pk']), raw: JSON.stringify(c.input ?? {}),
    }));
}
/** A Query of one candidate's INTERVIEW# rows (the state table itself, PK = CANDIDATE#<id>). */
export const isInterviewQuery = (x: Read) => x.op === 'Query' && !x.index && /^CANDIDATE#/.test(String(x.keyPk ?? ''));
export const interviewQueries = (r: Run) => readsOf(r).filter(isInterviewQuery);
/** A read of an offer: a lock key, an OFFER# row, or an old CANDIDATE#.../OFFER row. */
export const isOfferRead = (x: Read) =>
  (x.pk !== undefined && (/#OFFER_LIVE#/.test(x.pk) || x.pk.startsWith('OFFER#'))) || x.sk === 'OFFER' || x.sk === 'LOCK' || /OFFER_LIVE|"OFFER#|"S":"OFFER"/.test(x.raw);
export const offerReads = (r: Run) => readsOf(r).filter(isOfferRead);
/** A GetItem of one settings version row on the config table (PK TENANT#<c>, SK CONFIG#<type>#v<n>). */
export const isVersionRead = (x: Read) => x.op === 'GetItem' && /talent-flow-config/.test(x.table) && /^CONFIG#[A-Z_]+#v\d+$/.test(String(x.sk ?? ''));
/** A Query of the active settings (GSI1-active-configs). */
export const isActiveSettingsQuery = (x: Read) => x.op === 'Query' && x.index === 'GSI1-active-configs';
/** The candidate id a read is about, when it names one. */
export function candidateOfRead(x: Read): string | undefined {
  for (const v of [x.keyPk, x.pk]) {
    const m = /(?:^CANDIDATE#|#OFFER_LIVE#)(CAND-[0-9A-Z]+)/.exec(String(v ?? ''));
    if (m) return m[1];
  }
  return undefined;
}

/** The fault for the nth call (of `op`) that `pick` finds on a clean run of the same request. */
export function failNth(clean: Run, op: 'GetItem' | 'Query', pick: (x: Read) => boolean, message = 'SECRET-DETAIL nh298 planted read failure') {
  const same = readsOf(clean).filter((x) => x.op === op);
  const i = same.findIndex(pick);
  return i < 0 ? undefined : { service: 'dynamodb' as const, ops: [op], nth: i + 1, name: 'ProvisionedThroughputExceededException', message };
}
