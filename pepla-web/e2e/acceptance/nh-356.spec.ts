import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { ON_DEV, expect, test } from './support/fixtures';
import { LAMBDA, REPO, conditionsHold } from './support/rec-03/lambda-harness';
import { C } from './support/rec-03/callers';
import { C as C10, NAME as NAME10, PENDING as PENDING10, STATE as STATE10, rowsOf as rowsOf10, withRows } from './support/rec-10/harness';
import { createOfferRegion } from './support/nh-356/offers-as-develop';
import {
  A, B, NOT_HIRED_REASON, REASON, TABLE, av, bodyOf, cancel, cand, changed, claimsOf, conflict, confirm, create, dbWrites, describe, eventsOf, historyOf,
  key, lock, lockKey, lockPk, move, newOffer, notHired, offerAppears, offerId, offersOf, oldRowKey, pending, person, plain, proposal, rowAt, rowsOf,
  runApproved, sagaChanges, sagaKey, sagaOf, sagaUpdateOf, statusOf, tables10, withSecond, withdraw, world, writeTouching, WHO,
  type Appear, type Key, type Row, type Run, type Tables, type Who,
} from './support/nh-356/world';

/**
 * NH-356 · A move or Not hired must not save when an offer appeared after the check (F-5), and no offer while Not hired waits (F-4). Red.
 * Server only. One test per acceptance criterion, written from the card before any code. Spec: /mnt/project-files/onboarding-cards/specs/
 * NH-356.md (spec check round 2 passed: NH-356-spec-check.md). Notes: cards/nh-356.md. Review page: /mnt/project-files/onboarding-cards/
 * nh-356/NH-356-tests-for-review.md (the bar: "What these tests must catch").
 *
 * Every run is the real handler (advanceCandidateStage, recordNotHired, manageOffers, runApprovedAction) in a fresh Node process, over this
 * card's own copy of REC-03's fake AWS (support/nh-356/fake-aws, D-356.9). The copy can make an offer appear between a check and its write
 * (an offer row, its lock and offer_seq one more on the candidate row, all at once, as createOffer writes them after this card), change
 * the candidate row between createOffer's read and its write, and cancel a transaction with one reason per item (or with one exact
 * reasons shape). The world is NH-355's (REC-03's companies A and B with the real Standard pack); Batsi runs over REC-10's world. Nothing
 * calls AWS or any AI. No screen and no dev test (D-356.6, D-356.8): each test runs once, at 1280.
 *
 * Pinned by the test writer where the spec leaves a choice (each is in cards/nh-356.md):
 *  - T-356.1 "An offer appears" is tried at two moments on every order-1 path: just after the check's last read (the candidate's
 *            old-shape offer row, read last by live-offer.mjs) and just before the write. The first catches a condition built from a
 *            fresh read of the candidate row instead of the row the check used; the second a write with no counter condition at all.
 *  - T-356.2 "Nothing written" on a refusal is: the state table is exactly the world plus what appeared (nothing of the caller's own),
 *            no event, no new idempotency entry. A failed conditional write call is not a write.
 *  - T-356.3 Order 2 (create offer loses) is tried just before createOffer's transaction and just after its last check read.
 *  - T-356.4 AC-9's "only the offer_seq term" is judged on the condition each write sends, evaluated on rows: it holds on the row the
 *            caller read, fails when offer_seq, the stage or the company differ, and still holds when an unrelated field changed. Forward
 *            moves and moves between other stages are judged on what they send (no offer_seq anywhere) and on a run where offer_seq moves
 *            under them (still 200).
 *  - T-356.5 AC-10 judges only a change that carries this card's test files (merge-base with origin/develop, as nh-355 AC-10 does).
 *            Nothing here pins a file's text or hash (standing list line 14); offers.mjs's two older pins move to child locks rec-05.5.1
 *            and rec-16.10 (support/nh-356/offers-as-develop.ts), and AC-10 only looks at where offer_seq is named.
 *  - T-356.6 Batsi's race cases end REFUSED with the route's own code (OFFER_LIVE, NOT_IN_OFFER, NOT_HIRED_PENDING): runApprovedAction
 *            passes a 409's code through (D-356.2 step 4).
 */

const once = (projectName: string) => {
  test.skip(ON_DEV, 'No-backend run only: it runs the code against a fake AWS or reads files.');
  test.skip(projectName !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
};
const IDEM = 'talent-flow-idempotency-keys';

/** The world as it is once `appear` has happened (what the fake applies, applied here too). */
function applied(t: Tables, appear: Appear): Tables {
  const out = structuredClone(t);
  const rows = out[TABLE.state]!;
  const same = (r: Row, k: Key) => JSON.stringify(r['PK']) === JSON.stringify(k.PK) && JSON.stringify(r['SK']) === JSON.stringify(k.SK);
  for (const r of appear.put ?? []) {
    const at = rows.findIndex((x) => same(x, { PK: r['PK'] as any, SK: r['SK'] as any }));
    if (at >= 0) rows[at] = structuredClone(r); else rows.push(structuredClone(r));
  }
  for (const s of appear.set ?? []) {
    const target = rows.find((x) => same(x, s.key))!;
    Object.assign(target, structuredClone(s.fields ?? {}));
    for (const n of s.remove ?? []) delete target[n];
  }
  return out;
}
/** Two moments an offer can appear on an order-1 path (T-356.1). */
const MOMENTS = (id: string): [string, { after?: Key; before?: Key }][] => [
  ['just after the check', { after: oldRowKey(id) }],
  ['just before the write', { before: sagaKey(id) }],
];
/** A refusal with `code`, and nothing of the caller's own written (T-356.2). */
function refused(label: string, expected: Tables, r: Run, code: string) {
  expect.soft([statusOf(r), bodyOf(r)], `${label}: 409 ${code} (${describe(r)})`).toEqual([409, conflict(code)]);
  expect.soft(changed(expected, r.tables), `${label}: the state table is the world plus what appeared, nothing else`).toEqual([]);
  expect.soft(eventsOf(r).map((e) => e.detailType), `${label}: no event`).toEqual([]);
  expect.soft(r.calls.filter((c: any) => /^(sqs|lambda|sfn|ses)$/.test(c.service)).map((c: any) => c.service), `${label}: no queue, Lambda or email`).toEqual([]);
  expect.soft((r.tables[IDEM] ?? []).length, `${label}: no idempotency entry`).toBe((expected[IDEM] ?? []).length);
}
const seqLabel = (seq?: number) => (seq === undefined ? 'row with no offer_seq' : `row with offer_seq ${seq}`);
const SEQS = [undefined, 2];

/** The condition a write sent, as a case conditionsHold can evaluate on any row. */
function condOf(u: any) {
  return { expr: String(u?.ConditionExpression ?? ''), names: u?.ExpressionAttributeNames ?? {}, values: u?.ExpressionAttributeValues ?? {} };
}
/** The names a write's update sets, removes or adds (attribute names resolved). */
function updatedNames(u: any): { set: string[]; other: string[] } {
  const expr = String(u?.UpdateExpression ?? '');
  const names = u?.ExpressionAttributeNames ?? {};
  const name = (x: string) => (x.startsWith('#') ? names[x] ?? x : x);
  const clauses = [...expr.matchAll(/\b(SET|REMOVE|ADD|DELETE)\b([\s\S]*?)(?=\b(?:SET|REMOVE|ADD|DELETE)\b|$)/g)];
  const set: string[] = [];
  const other: string[] = [];
  for (const [, kind, body] of clauses) {
    if (kind === 'SET') for (const part of body!.split(/,(?![^(]*\))/)) { const lhs = part.split('=')[0]!.trim(); if (lhs) set.push(name(lhs)); }
    else for (const part of body!.split(',')) { const n = part.trim().split(/\s+/)[0]; if (n) other.push(`${kind} ${name(n)}`); }
  }
  return { set, other };
}
const mentionsSeq = (u: any) => /offer_seq/.test(JSON.stringify({ c: u?.ConditionExpression ?? '', n: u?.ExpressionAttributeNames ?? {}, v: u?.ExpressionAttributeValues ?? {} }));

test.describe('NH-356 a move, Not hired or confirm loses to an offer made after its check; no offer while Not hired waits (Lambda tests)', () => {
  // ---------------------------------------------------------------- AC-1

  test('AC-1 Order 1, move back: the move back from Offer checks (no offer), then an offer appears before its write: 409 OFFER_LIVE, nothing moved', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(3 * 60_000);
    for (const seq of SEQS) {
      for (const [when, at] of MOMENTS(cand(`AC1${seq ?? 'N'}`))) {
        const id = cand(`AC1${seq ?? 'N'}`);
        const t = world([person(id, 'OFFER', { seq })]);
        const ap = offerAppears(id, at, seq);
        const r = move(C.recruiter, id, 'INTERVIEW', t, { offerAppears: [ap.appear] });
        refused(`back from Offer, ${seqLabel(seq)}, offer appears ${when}`, applied(t, ap.appear), r, 'OFFER_LIVE');
        expect.soft(sagaOf(r.tables, id)?.['currentStage'], `${seqLabel(seq)}, ${when}: the candidate is still in Offer`).toBe('OFFER');
        expect.soft(historyOf(r.tables, id), `${seqLabel(seq)}, ${when}: no history row`).toEqual([]);
      }
    }
  });

  // ---------------------------------------------------------------- AC-2

  test('AC-2 Order 1, Not hired: with no second person and with one, an offer that appears after the check stops it: 409 OFFER_LIVE, no decision, no pending', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(4 * 60_000);
    for (const second of [false, true]) {
      for (const seq of SEQS) {
        for (const [when, at] of MOMENTS(cand(`AC2${second ? 'S' : 'O'}${seq ?? 'N'}`))) {
          const id = cand(`AC2${second ? 'S' : 'O'}${seq ?? 'N'}`);
          const t = withSecond(world([person(id, 'OFFER', { seq })]), second);
          const ap = offerAppears(id, at, seq);
          const r = notHired(C.recruiter, id, t, { offerAppears: [ap.appear], headers: { 'Idempotency-Key': `nh356-ac2-${second}-${seq}-${when.length}` } });
          const label = `Not hired ${second ? 'with' : 'without'} a second person, ${seqLabel(seq)}, offer appears ${when}`;
          refused(label, applied(t, ap.appear), r, 'OFFER_LIVE');
          const s = sagaOf(r.tables, id) ?? {};
          expect.soft([s['currentStage'], s['not_hired_pending'], s['not_hired_at']], `${label}: still in Offer, no pending, no decision`).toEqual(['OFFER', undefined, undefined]);
        }
      }
    }
  });

  // ---------------------------------------------------------------- AC-3

  test('AC-3 Order 1, confirm: a pending Not hired, confirmed by the other person; an offer (row, lock and offer_seq) appears after the check: 409 OFFER_LIVE, pending stays', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(3 * 60_000);
    for (const seq of SEQS) {
      for (const [when, at] of MOMENTS(cand(`AC3${seq ?? 'N'}`))) {
        const id = cand(`AC3${seq ?? 'N'}`);
        const t = withSecond(world([person(id, 'OFFER', { seq, extra: plain(pending()) })]), true);
        const ap = offerAppears(id, at, seq);
        const r = confirm(C.hmC1, id, t, { offerAppears: [ap.appear] });
        const label = `confirm, ${seqLabel(seq)}, offer appears ${when}`;
        refused(label, applied(t, ap.appear), r, 'OFFER_LIVE');
        const s = sagaOf(r.tables, id) ?? {};
        expect.soft([s['currentStage'], s['not_hired_pending']?.['by']], `${label}: still in Offer, the pending decision stays`).toEqual(['OFFER', 'sub-rec-a']);
      }
    }
    // Control: with nothing in between, the same confirm saves (so the refusals above come from the offer).
    const id = cand('AC3CTRL');
    const t = withSecond(world([person(id, 'OFFER', { extra: plain(pending()) })]), true);
    const r = confirm(C.hmC1, id, t);
    expect.soft([statusOf(r), sagaOf(r.tables, id)?.['currentStage']], `control: confirm with no offer saves (${describe(r)})`).toEqual([200, 'NOT_HIRED']);
  });

  // ---------------------------------------------------------------- AC-4

  test('AC-4 Order 2, create offer: createOffer reads the candidate in Offer, then the candidate moves back, is made Not hired or gets a pending decision: 409, no offer, lock empty', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(4 * 60_000);
    const CHANGES: [string, Record<string, any>, string][] = [
      ['moved back to Interview', { currentStage: 'INTERVIEW' }, 'NOT_IN_OFFER'],
      ['made Not hired', { currentStage: 'NOT_HIRED', stage_before_not_hired: 'OFFER', not_hired_at: '2026-12-01T08:00:00.000Z', reason_code: NOT_HIRED_REASON }, 'NOT_IN_OFFER'],
      ['given a pending Not hired', plain(pending()), 'NOT_HIRED_PENDING'],
    ];
    let n = 0;
    for (const seq of SEQS) {
      for (const [what, fields, code] of CHANGES) {
        // T-356.3: just before the transaction (any write touching the lock) and just after createOffer's last check read.
        for (const [when, at] of [['just before its write', { before: lockKey(cand(`AC4${++n}`)) }], ['just after its check', { after: oldRowKey(cand(`AC4${n}`)) }]] as [string, { before?: Key; after?: Key }][]) {
          const id = cand(`AC4${n}`);
          const t = world([person(id, 'OFFER', { seq })]);
          const change: Appear = { ...at, set: [{ key: sagaKey(id), fields: av(fields) }] };
          const r = create(C.recruiter, id, t, { offerAppears: [change] });
          const label = `create offer, ${seqLabel(seq)}, candidate ${what} ${when}`;
          expect.soft([statusOf(r), bodyOf(r)], `${label}: 409 ${code} (${describe(r)})`).toEqual([409, conflict(code)]);
          expect.soft(offersOf(r.tables, id), `${label}: no offer row`).toEqual([]);
          expect.soft(rowAt(r.tables, lockPk(A, id), 'LOCK')?.['live_offer_id'], `${label}: the lock names no offer`).toBeUndefined();
          expect.soft(sagaOf(r.tables, id)?.['offer_seq'], `${label}: offer_seq unchanged`).toBe(seq);
          expect.soft(changed(applied(t, change), r.tables), `${label}: nothing else written`).toEqual([]);
          expect.soft(eventsOf(r).map((e) => e.detailType), `${label}: no event`).toEqual([]);
        }
      }
      ++n;
    }
  });

  // ---------------------------------------------------------------- AC-5

  test('AC-5 F-4: create offer while a Not hired waits for its second person is 409 NOT_HIRED_PENDING and writes nothing; once cancelled, 201 and offer_seq one more', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(3 * 60_000);
    for (const seq of [undefined, 4]) {
      const id = cand(`AC5${seq ?? 'N'}`);
      const t = withSecond(world([person(id, 'OFFER', { seq, extra: plain(pending()) })]), true);
      const r = create(C.recruiter, id, t);
      const label = `create offer with a pending Not hired, ${seqLabel(seq)}`;
      expect.soft([statusOf(r), bodyOf(r)], `${label}: 409 NOT_HIRED_PENDING (${describe(r)})`).toEqual([409, conflict('NOT_HIRED_PENDING')]);
      expect.soft(dbWrites(r).map((c) => c.op), `${label}: no write sent at all`).toEqual([]);
      expect.soft(changed(t, r.tables), `${label}: nothing written`).toEqual([]);
      expect.soft(eventsOf(r).map((e) => e.detailType), `${label}: no event`).toEqual([]);

      const off = cancel(C.recruiter, id, t);
      expect.soft(statusOf(off), `the pending decision is cancelled (${describe(off)})`).toBe(200);
      const made = create(C.recruiter, id, off.tables);
      expect.soft(statusOf(made), `after the cancel, create offer is 201 (${describe(made)})`).toBe(201);
      expect.soft(offersOf(made.tables, id).map((o) => o['state']), 'one DRAFT offer').toEqual(['DRAFT']);
      expect.soft(rowAt(made.tables, lockPk(A, id), 'LOCK')?.['live_offer_id'], 'the lock names it').toBe(bodyOf(made)?.offer_id);
      expect.soft(sagaOf(made.tables, id)?.['offer_seq'], `offer_seq is ${(seq ?? 0) + 1}`).toBe((seq ?? 0) + 1);
    }
  });

  // ---------------------------------------------------------------- AC-6

  test('AC-6 Batsi: approved MOVE_STAGE back from Offer and NOT_HIRED lose to an offer that appears; DRAFT_OFFER with a pending Not hired or a candidate that left Offer is refused', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(4 * 60_000);
    const id = C10.offer;
    const claimed = (p: Parameters<typeof proposal>[0], who: Who = 'r2') => proposal({ ...p, status: 'APPROVED', run: 'RUNNING', approvedBy: WHO[who].email });
    const payload = (actionId: string) => ({ action_id: actionId, tenant_id: A, claims: claimsOf('r2') });
    const MOVE = { id: 'act-nh356-move-0001', type: 'MOVE_STAGE', params: { candidate_id: id, to: 'INTERVIEW', reason: REASON }, candidateId: id, candidateName: NAME10.offer, expected: 'OFFER' };
    const NOT = { id: 'act-nh356-nothired-0001', type: 'NOT_HIRED', params: { candidate_id: id, reason: NOT_HIRED_REASON }, candidateId: id, candidateName: NAME10.offer, expected: 'OFFER' };
    const OFFER = { id: 'act-nh356-offer-0001', type: 'DRAFT_OFFER', params: { candidate_id: id, salary: 356000, currency: 'ZAR', start_date: '2027-06-01', expiry_date: '2027-05-15' }, candidateId: id, candidateName: NAME10.offer, expected: 'OFFER' };
    const saga = (t: Tables) => rowsOf10(t, STATE10).find((r) => r['PK'] === `CANDIDATE#${id}` && r['SK'] === 'SAGA');
    const nothing = (label: string, r: Run, statusBefore = 'APPROVED') => {
      expect.soft([saga(r.tables)?.['currentStage'], saga(r.tables)?.['not_hired_pending'], saga(r.tables)?.['not_hired_at']], `${label}: still in Offer, no pending, no decision`).toEqual(['OFFER', undefined, undefined]);
      expect.soft(rowsOf10(r.tables, STATE10).filter((x) => x['PK'] === `CANDIDATE#${id}` && String(x['SK']).startsWith('STAGE#')), `${label}: no history row`).toEqual([]);
      expect.soft(eventsOf(r).map((e) => e.detailType), `${label}: no event`).toEqual([]);
      expect.soft(rowsOf10(r.tables, PENDING10).find((x) => String(x['actionId']).startsWith('act-nh356'))?.['status'], `${label}: the proposal row is not written here`).toBe(statusBefore);
    };
    for (const p of [MOVE, NOT]) {
      for (const [when, at] of MOMENTS(id)) {
        const t = withRows([claimed(p)], tables10());
        const ap = offerAppears(id, at);
        const r = runApproved(payload(p.id), t, { offerAppears: [ap.appear] });
        const label = `${p.type}, offer appears ${when}`;
        expect.soft(r.response, `${label}: REFUSED OFFER_LIVE (${JSON.stringify(r.response)})`).toMatchObject({ run_status: 'REFUSED', error_code: 'OFFER_LIVE' });
        nothing(label, r);
        expect.soft(rowsOf10(r.tables, STATE10).filter((x) => String(x['PK']).startsWith('OFFER#')).map((x) => x['offer_id']), `${label}: only the offer that appeared`).toEqual([ap.offer]);
      }
      const ran = runApproved(payload(p.id), withRows([claimed(p)], tables10()));
      expect.soft(ran.response?.run_status, `control: ${p.type} with nothing in between runs (${JSON.stringify(ran.response)})`).toBe('RAN');
    }
    // DRAFT_OFFER for a candidate with a pending Not hired (F-4).
    {
      const t = withRows([claimed(OFFER)], tables10());
      Object.assign(t[STATE10]!.find((r) => plain(r)['PK'] === `CANDIDATE#${id}` && plain(r)['SK'] === 'SAGA')!, pending());
      const r = runApproved(payload(OFFER.id), t);
      expect.soft(r.response, `DRAFT_OFFER with a pending Not hired: REFUSED NOT_HIRED_PENDING (${JSON.stringify(r.response)})`).toMatchObject({ run_status: 'REFUSED', error_code: 'NOT_HIRED_PENDING' });
      expect.soft(rowsOf10(r.tables, STATE10).filter((x) => String(x['PK']).startsWith('OFFER#')), 'DRAFT_OFFER with a pending Not hired: no offer row').toEqual([]);
      expect.soft(eventsOf(r).map((e) => e.detailType), 'DRAFT_OFFER with a pending Not hired: no event').toEqual([]);
    }
    // DRAFT_OFFER whose candidate moves back between createOffer's read and its write (order 2).
    {
      const t = withRows([claimed(OFFER)], tables10());
      const r = runApproved(payload(OFFER.id), t, { offerAppears: [{ before: lockKey(id), set: [{ key: sagaKey(id), fields: av({ currentStage: 'INTERVIEW' }) }] }] });
      expect.soft(r.response, `DRAFT_OFFER, candidate moved back before the write: REFUSED NOT_IN_OFFER (${JSON.stringify(r.response)})`).toMatchObject({ run_status: 'REFUSED', error_code: 'NOT_IN_OFFER' });
      expect.soft(rowsOf10(r.tables, STATE10).filter((x) => String(x['PK']).startsWith('OFFER#')), 'DRAFT_OFFER, candidate moved back: no offer row').toEqual([]);
      expect.soft(saga(r.tables)?.['offer_seq'], 'DRAFT_OFFER, candidate moved back: offer_seq unchanged').toBeUndefined();
    }
    const ranOffer = runApproved(payload(OFFER.id), withRows([claimed(OFFER)], tables10()));
    expect.soft(ranOffer.response?.run_status, `control: DRAFT_OFFER with nothing in between runs (${JSON.stringify(ranOffer.response)})`).toBe('RAN');
  });

  // ---------------------------------------------------------------- AC-7

  test('AC-7 No race: move back, Not hired, confirm and create offer answer as on develop, on rows with and without offer_seq; a withdrawn offer does not block', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(5 * 60_000);
    for (const seq of SEQS) {
      const s = seqLabel(seq);
      const ids = { back: cand(`AC7B${seq ?? 'N'}`), nh: cand(`AC7N${seq ?? 'N'}`), pend: cand(`AC7P${seq ?? 'N'}`), make: cand(`AC7M${seq ?? 'N'}`), held: cand(`AC7H${seq ?? 'N'}`), iv: cand(`AC7I${seq ?? 'N'}`) };
      const heldOffer = offerId();
      const t = world([
        person(ids.back, 'OFFER', { seq }), person(ids.nh, 'OFFER', { seq }), person(ids.pend, 'OFFER', { seq }), person(ids.make, 'OFFER', { seq }),
        person(ids.held, 'OFFER', { seq }), newOffer(heldOffer, ids.held, 'SENT'), lock(ids.held, heldOffer), person(ids.iv, 'INTERVIEW', { seq }),
      ]);
      const back = move(C.recruiter, ids.back, 'INTERVIEW', t);
      expect.soft([statusOf(back), sagaOf(back.tables, ids.back)?.['currentStage'], sagaOf(back.tables, ids.back)?.['offer_seq']], `${s}: move back from Offer is 200, offer_seq left as it was (${describe(back)})`).toEqual([200, 'INTERVIEW', seq]);
      expect.soft(eventsOf(back).map((e) => e.detailType), `${s}: one CandidateMoved`).toEqual(['CandidateMoved']);
      const nh = notHired(C.recruiter, ids.nh, withSecond(t, false));
      expect.soft([statusOf(nh), sagaOf(nh.tables, ids.nh)?.['currentStage'], sagaOf(nh.tables, ids.nh)?.['offer_seq']], `${s}: Not hired is 200 (${describe(nh)})`).toEqual([200, 'NOT_HIRED', seq]);
      const rec = notHired(C.recruiter, ids.pend, withSecond(t, true));
      expect.soft([statusOf(rec), bodyOf(rec)?.pending, sagaOf(rec.tables, ids.pend)?.['not_hired_pending']?.['by']], `${s}: Not hired with a second person is 200 pending (${describe(rec)})`).toEqual([200, true, C.recruiter.sub]);
      const conf = confirm(C.hmC1, ids.pend, rec.tables);
      expect.soft([statusOf(conf), sagaOf(conf.tables, ids.pend)?.['currentStage']], `${s}: confirm is 200 (${describe(conf)})`).toEqual([200, 'NOT_HIRED']);
      const made = create(C.recruiter, ids.make, t);
      expect.soft([statusOf(made), sagaOf(made.tables, ids.make)?.['offer_seq']], `${s}: create offer is 201 and offer_seq ${(seq ?? 0) + 1} (${describe(made)})`).toEqual([201, (seq ?? 0) + 1]);
      const held = create(C.recruiter, ids.held, t);
      expect.soft([statusOf(held), bodyOf(held)], `${s}: create offer with a live offer is 409 OFFER_EXISTS`).toEqual([409, conflict('OFFER_EXISTS')]);
      expect.soft(sagaOf(held.tables, ids.held)?.['offer_seq'], `${s}: OFFER_EXISTS leaves offer_seq`).toBe(seq);
      const iv = create(C.recruiter, ids.iv, t);
      expect.soft([statusOf(iv), bodyOf(iv)], `${s}: create offer outside Offer is 409 NOT_IN_OFFER`).toEqual([409, conflict('NOT_IN_OFFER')]);
      const heldBack = move(C.recruiter, ids.held, 'INTERVIEW', t);
      expect.soft([statusOf(heldBack), bodyOf(heldBack)], `${s}: move back with a live offer is 409 OFFER_LIVE as today`).toEqual([409, conflict('OFFER_LIVE')]);

      // A withdrawn offer (lock released, offer_seq left bumped) does not block a later move back or Not hired.
      const gone = withdraw(C.recruiter, bodyOf(made)?.offer_id, 1, made.tables);
      expect.soft(statusOf(gone), `${s}: the new offer is withdrawn (${describe(gone)})`).toBe(200);
      expect.soft([rowAt(gone.tables, lockPk(A, ids.make), 'LOCK')?.['live_offer_id'], sagaOf(gone.tables, ids.make)?.['offer_seq']], `${s}: the withdraw releases the lock and leaves offer_seq`).toEqual([undefined, (seq ?? 0) + 1]);
      const after = move(C.recruiter, ids.make, 'INTERVIEW', gone.tables);
      expect.soft(statusOf(after), `${s}: move back after the withdraw is 200 (${describe(after)})`).toBe(200);
      const afterNh = notHired(C.recruiter, ids.make, withSecond(gone.tables, false));
      expect.soft(statusOf(afterNh), `${s}: Not hired after the withdraw is 200 (${describe(afterNh)})`).toBe(200);
    }
  });

  // ---------------------------------------------------------------- AC-8

  test('AC-8 Company walk: B\'s create offer on A\'s candidate is 404 and A\'s row is unchanged; the candidate write carries the sign-in\'s company and is refused on another company\'s row', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(3 * 60_000);
    const id = cand('AC8');
    const t = world([person(id, 'OFFER')]);
    const forged = { headers: { 'x-tenant-id': B, 'X-Tenant-Id': B, 'tenant-id': B, tenant_id: B }, query: { tenant_id: B, tenantId: B, companyId: B } };
    for (const [label, x] of [['plain', {}], ['with B named in headers and query', forged]] as const) {
      const r = create(C.recruiterB, id, t, x);
      expect.soft([statusOf(r), bodyOf(r)], `B's create offer on A's candidate (${label}): 404`).toEqual([404, { error: 'Not found' }]);
      expect.soft(dbWrites(r).map((c) => c.op), `B's create offer (${label}): no write sent`).toEqual([]);
      expect.soft(sagaOf(r.tables, id)?.['offer_seq'], `B's create offer (${label}): A's row has no offer_seq`).toBeUndefined();
      expect.soft(changed(t, r.tables), `B's create offer (${label}): nothing changed`).toEqual([]);
    }
    for (const [label, r] of [['move back', move(C.recruiterB, id, 'INTERVIEW', t)], ['Not hired', notHired(C.recruiterB, id, t)]] as const) {
      expect.soft(statusOf(r), `B's ${label} on A's candidate: 404 (${describe(r)})`).toBe(404);
      expect.soft(dbWrites(r).map((c) => c.op), `B's ${label}: no write sent`).toEqual([]);
      expect.soft(r.calls.filter((c: any) => c.service === 'dynamodb' && JSON.stringify(c.input ?? {}).includes(lockPk(A, id))).length, `B's ${label}: A's lock is never read`).toBe(0);
    }
    // A's own create, with B forged in every place a request can carry a company: the candidate Update holds on A's row, not on B's.
    const mine = create(C.recruiter, id, t, forged);
    expect.soft(statusOf(mine), `A's create offer with B forged: 201 (${describe(mine)})`).toBe(201);
    const u = sagaUpdateOf(writeTouching(mine, id), id);
    expect.soft(u, 'create offer\'s transaction holds an Update of the candidate row').toBeTruthy();
    const read = (t[TABLE.state] ?? []).find((r) => plain(r)['PK'] === `CANDIDATE#${id}` && plain(r)['SK'] === 'SAGA')!;
    const c = condOf(u);
    expect.soft(conditionsHold([{ ...c, row: read }, { ...c, row: { ...read, tenant_id: { S: B } } }, { ...c, row: Object.fromEntries(Object.entries(read).filter(([k]) => k !== 'tenant_id')) }]),
      'the candidate Update\'s condition holds on A\'s row and is refused on a row of company B and on a row with no company').toEqual([true, false, false]);
  });

  // ---------------------------------------------------------------- AC-9

  test('AC-9 Exact writes: create offer sends offer Put, lock Update, candidate Update (offer_seq only); move back and both Not hired writes add only the offer_seq term; other moves send none', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(4 * 60_000);
    for (const seq of SEQS) {
      const s = seqLabel(seq);
      const id = cand(`AC9C${seq ?? 'N'}`);
      const t = world([person(id, 'OFFER', { seq })]);
      const read = (t[TABLE.state] ?? []).find((r) => plain(r)['PK'] === `CANDIDATE#${id}` && plain(r)['SK'] === 'SAGA')!;
      const r = create(C.recruiter, id, t);
      expect.soft(statusOf(r), `${s}: create offer 201 (${describe(r)})`).toBe(201);
      const tx = dbWrites(r).filter((c) => c.op === 'TransactWriteItems');
      expect.soft(tx.length, `${s}: one transaction`).toBe(1);
      const items = (tx[0]?.input?.TransactItems ?? []) as any[];
      const shape = items.map((i) => { const k = Object.keys(i)[0]!; const v = i[k]; const kk = v.Item ?? v.Key; return `${k} ${kk?.PK?.S?.replace(/#[^#]*$/, '#…')} ${kk?.SK?.S}`; });
      expect.soft(shape, `${s}: exactly three items: offer Put, lock Update, candidate Update`).toEqual(['Put OFFER#… OFFER', `Update TENANT#${A}#OFFER_LIVE#… LOCK`, 'Update CANDIDATE#… SAGA']);
      const u = items[2]?.Update;
      expect.soft(updatedNames(u), `${s}: the candidate Update sets offer_seq and nothing else`).toEqual({ set: ['offer_seq'], other: [] });
      const before = plain(read);
      const after = sagaOf(r.tables, id) ?? {};
      expect.soft({ ...after, offer_seq: undefined }, `${s}: nothing else on the candidate row changed (not updatedAt, not updatedBy)`).toEqual({ ...before, offer_seq: undefined });
      const c = condOf(u);
      const without = (row: Row, n: string) => Object.fromEntries(Object.entries(row).filter(([k]) => k !== n));
      expect.soft(conditionsHold([
        { ...c, row: read },
        { ...c, row: { ...read, currentStage: { S: 'INTERVIEW' } } },
        { ...c, row: { ...read, ...pending() } },
        { ...c, row: { ...read, tenant_id: { S: B } } },
        { ...c, row: without(read, 'tenant_id') },
      ]), `${s}: the candidate condition holds on the row read, and fails on another stage, a pending Not hired, another company or no company`).toEqual([true, false, false, false, false]);
    }
    // The stage in the condition is the stored one, not the normalised one (D-356.2 step 2: ':was' exactly as read).
    {
      const id = cand('AC9OLDNAME');
      const r = create(C.recruiter, id, world([person(id, 'OFFER_APPROVAL')]));
      expect.soft([statusOf(r), sagaOf(r.tables, id)?.['offer_seq']], `a candidate stored under an old Offer name: create offer 201, offer_seq 1 (${describe(r)})`).toEqual([201, 1]);
    }

    // Move back from Offer and the two Not hired writes: the condition they send, judged on rows (T-356.4).
    for (const seq of SEQS) {
      const s = seqLabel(seq);
      const ids = { back: cand(`AC9B${seq ?? 'N'}`), nh: cand(`AC9N${seq ?? 'N'}`), pend: cand(`AC9P${seq ?? 'N'}`), conf: cand(`AC9F${seq ?? 'N'}`) };
      const t = world([person(ids.back, 'OFFER', { seq }), person(ids.nh, 'OFFER', { seq }), person(ids.pend, 'OFFER', { seq }), person(ids.conf, 'OFFER', { seq, extra: plain(pending()) })]);
      const runs: [string, string, Run][] = [
        ['move back from Offer', ids.back, move(C.recruiter, ids.back, 'INTERVIEW', t)],
        ['Not hired, final write', ids.nh, notHired(C.recruiter, ids.nh, withSecond(t, false))],
        ['Not hired, pending write', ids.pend, notHired(C.recruiter, ids.pend, withSecond(t, true))],
        ['confirm, final write', ids.conf, confirm(C.hmC1, ids.conf, withSecond(t, true))],
      ];
      for (const [what, id, r] of runs) {
        expect.soft(statusOf(r), `${s}, ${what}: 200 (${describe(r)})`).toBe(200);
        const read = (t[TABLE.state] ?? []).find((x) => plain(x)['PK'] === `CANDIDATE#${id}` && plain(x)['SK'] === 'SAGA')!;
        const c = condOf(sagaUpdateOf(writeTouching(r, id), id));
        const bumped = { ...read, offer_seq: { N: String((seq ?? 0) + 1) } };
        expect.soft(conditionsHold([
          { ...c, row: read },
          { ...c, row: bumped },
          { ...c, row: { ...read, currentStage: { S: 'INTERVIEW' } } },
          { ...c, row: { ...read, tenant_id: { S: B } } },
          { ...c, row: { ...read, updatedAt: { S: '2026-12-09T09:00:00.000Z' }, updatedBy: { S: 'sub-someone-else' }, interview_note: { S: 'x' } } },
        ]), `${s}, ${what}: the condition holds on the row read; fails when offer_seq, the stage or the company changed; holds when an unrelated field changed`).toEqual([true, false, false, false, true]);
      }
    }

    // Forward moves and moves back between other stages: no offer_seq in what they send, and an offer_seq that moves under them does not stop them.
    for (const [from, to] of [['SCREENING', 'INTERVIEW'], ['INTERVIEW', 'SCREENING'], ['APPLIED', 'SCREENING']]) {
      const id = cand(`AC9M${from.slice(0, 3)}${to.slice(0, 3)}`);
      const t = world([person(id, from!, { seq: 2 })]);
      const r = move(C.recruiter, id, to!, t, { offerAppears: [{ before: sagaKey(id), set: [{ key: sagaKey(id), fields: av({ offer_seq: 3 }) }] }] });
      expect.soft([statusOf(r), sagaOf(r.tables, id)?.['currentStage']], `${from} to ${to} with offer_seq moving under it: 200 (${describe(r)})`).toEqual([200, to]);
      expect.soft(mentionsSeq(sagaUpdateOf(writeTouching(r, id), id)), `${from} to ${to}: the write names no offer_seq`).toBe(false);
    }
  });

  // ---------------------------------------------------------------- AC-11

  test('AC-11 Cancel answers: three per-item reasons answer by item; a one-code message, no reasons, or any other length keep today\'s rule; nothing is written', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(4 * 60_000);
    let n = 0;
    const check = (label: string, code: string, x: { appear?: Appear; cancelTx?: { reasons?: string[] | null; message?: string } }, seq?: number) => {
      const id = cand(`AC11${++n}`);
      const t = world([person(id, 'OFFER', { seq })]);
      const appear = x.appear ? (JSON.parse(JSON.stringify(x.appear).split('@ID@').join(id)) as Appear) : undefined;
      const r = create(C.recruiter, id, t, { ...(appear ? { offerAppears: [appear] } : {}), ...(x.cancelTx ? { cancelTx: { touches: lockKey(id), ...x.cancelTx } } : {}) });
      expect.soft([statusOf(r), bodyOf(r)?.code], `${label}: 409 ${code} (${describe(r)})`).toEqual([409, code]);
      expect.soft(changed(appear ? applied(t, appear) : t, r.tables), `${label}: nothing written`).toEqual([]);
      expect.soft(offersOf(r.tables, id).filter((o) => !JSON.stringify(appear ?? {}).includes(String(o['offer_id']))), `${label}: no offer row of this call`).toEqual([]);
    };
    const ID = '@ID@';
    const lockTaken = (bump: boolean): Appear => ({
      before: key(lockPk(A, ID), 'LOCK'),
      put: [newOffer('offer-35600000-0000-4000-8000-0000000a1100', ID, 'DRAFT'), lock(ID, 'offer-35600000-0000-4000-8000-0000000a1100')],
      ...(bump ? { set: [{ key: key(`CANDIDATE#${ID}`, 'SAGA'), fields: av({ offer_seq: 1 }) }] } : {}),
    });
    // Three per-item reasons, from the fake's real cancel (D-356.2 step 3).
    check('lock taken in between (reasons None, ConditionalCheckFailed, None)', 'OFFER_EXISTS', { appear: lockTaken(false) });
    check('lock taken and offer_seq bumped in between (reasons None, ConditionalCheckFailed, ConditionalCheckFailed)', 'OFFER_EXISTS', { appear: lockTaken(true) });
    // Both conditions failed: the lock is judged first (D-356.2 step 3 lists it first), so the answer is OFFER_EXISTS, not the candidate's.
    check('lock taken and the candidate moved back in between (reasons None, ConditionalCheckFailed, ConditionalCheckFailed)', 'OFFER_EXISTS', { appear: { ...lockTaken(false), set: [{ key: key(`CANDIDATE#${ID}`, 'SAGA'), fields: av({ currentStage: 'INTERVIEW' }) }] } });
    check('lock taken and a pending Not hired added in between (both conditions failed)', 'OFFER_EXISTS', { appear: { ...lockTaken(false), set: [{ key: key(`CANDIDATE#${ID}`, 'SAGA'), fields: pending() }] } });
    check('candidate stored under an old Offer name in between, still Offer, no pending (candidate condition failed)', 'OFFER_BUSY', { appear: { before: key(`CANDIDATE#${ID}`, 'SAGA'), set: [{ key: key(`CANDIDATE#${ID}`, 'SAGA'), fields: av({ currentStage: 'OFFER_APPROVAL' }) }] } });
    // Three reasons with no failed condition.
    check('three reasons, none a failed condition', 'OFFER_BUSY', { cancelTx: { reasons: ['None', 'TransactionConflict', 'None'], message: 'Transaction cancelled, please refer cancellation reasons for specific reasons [None, TransactionConflict, None]' } });
    // Any other shape: today's rule word for word (OFFER_EXISTS when empty or holding ConditionalCheckFailed, else OFFER_BUSY).
    check('no array, one code in the message: ConditionalCheckFailed', 'OFFER_EXISTS', { cancelTx: { reasons: null, message: 'Transaction cancelled, please refer cancellation reasons for specific reasons [ConditionalCheckFailed]' } });
    check('no array, one code in the message: TransactionConflict', 'OFFER_BUSY', { cancelTx: { reasons: null, message: 'Transaction cancelled, please refer cancellation reasons for specific reasons [TransactionConflict]' } });
    check('no array and no codes at all', 'OFFER_EXISTS', { cancelTx: { reasons: null, message: 'Transaction cancelled' } });
    check('an empty array', 'OFFER_EXISTS', { cancelTx: { reasons: [], message: 'Transaction cancelled' } });
    check('an array of one: ConditionalCheckFailed', 'OFFER_EXISTS', { cancelTx: { reasons: ['ConditionalCheckFailed'] } });
    check('an array of two: None, ConditionalCheckFailed', 'OFFER_EXISTS', { cancelTx: { reasons: ['None', 'ConditionalCheckFailed'] } });
    check('an array of two: None, TransactionConflict', 'OFFER_BUSY', { cancelTx: { reasons: ['None', 'TransactionConflict'] } });
    check('an array of four with a failed condition last', 'OFFER_EXISTS', { cancelTx: { reasons: ['None', 'None', 'None', 'ConditionalCheckFailed'] } });
  });

  // ---------------------------------------------------------------- AC-10

  test('AC-10 Code: only offers.mjs, move-candidate.mjs and record-not-hired.mjs change under lambda/; no infra; no model client; offer_seq is set only inside createOffer', async ({}, testInfo) => {
    once(testInfo.project.name);
    const dir = join(LAMBDA, 'shared', 'recruitment-actions');
    const THREE = ['offers.mjs', 'move-candidate.mjs', 'record-not-hired.mjs'];
    // offer_seq is named only in the three files; in offers.mjs only inside createOffer's region; nothing outside createOffer sets or removes it.
    const files: string[] = [];
    const walk = (d: string) => { for (const f of readdirSync(d)) { const p = join(d, f); if (f === 'node_modules') continue; if (statSync(p).isDirectory()) walk(p); else if (/\.(m?js|cjs)$/.test(f)) files.push(p); } };
    walk(LAMBDA);
    const naming = files.filter((f) => /offer_seq/.test(readFileSync(f, 'utf8'))).map((f) => f.slice(LAMBDA.length + 1));
    expect.soft(naming.filter((f) => !THREE.map((x) => `shared/recruitment-actions/${x}`).includes(f)), 'no file under lambda/ but the three names offer_seq').toEqual([]);
    const offers = readFileSync(join(dir, 'offers.mjs'), 'utf8');
    const region = createOfferRegion(offers);
    expect(region, 'offers.mjs still has createOffer, followed by the approvers comment').not.toBe('');
    expect.soft(region, 'createOffer names offer_seq').toMatch(/offer_seq/);
    expect.soft(offers.replace(region, '').match(/^.*offer_seq.*$/gm) ?? [], 'offers.mjs names offer_seq nowhere outside createOffer\'s region').toEqual([]);
    for (const f of ['move-candidate.mjs', 'record-not-hired.mjs']) {
      const text = readFileSync(join(dir, f), 'utf8');
      expect.soft(text.match(/^.*\b(SET|REMOVE|ADD|DELETE)\b[^'"`\n]*offer_seq.*$/gm) ?? [], `${f} never sets or removes offer_seq`).toEqual([]);
    }

    // A change that carries this card's tests (T-356.5).
    const git = (...a: string[]) => execFileSync('git', a, { cwd: REPO, encoding: 'utf8' }).trim();
    let base = '';
    for (const ref of ['origin/develop', 'develop']) { try { base = git('merge-base', 'HEAD', ref); break; } catch { /* next */ } }
    if (!base && process.env['GITHUB_ACTIONS'] === 'true') {
      try { git('rev-parse', '--verify', '-q', 'HEAD^1'); } catch { git('fetch', '--no-tags', '--quiet', '--depth=2', 'origin', process.env['GITHUB_SHA'] ?? git('rev-parse', 'HEAD')); }
      try { base = git('rev-parse', 'HEAD^1'); } catch { /* stays empty */ }
    }
    expect(base, 'develop is known (git merge-base HEAD origin/develop)').not.toBe('');
    const changedFiles = git('diff', '--name-only', '--no-renames', base, 'HEAD', '--', '.').split('\n').filter(Boolean);
    const OWN = /^pepla-web\/e2e\/acceptance\/(nh-356\.spec\.ts|cards\/nh-356\.md|support\/nh-356\/)/;
    if (changedFiles.some((f) => OWN.test(f))) {
      const allowed = THREE.map((x) => `lambda/shared/recruitment-actions/${x}`);
      expect.soft(changedFiles.filter((f) => f.startsWith('lambda/') && !allowed.includes(f)), 'under lambda/ only the three files change (not live-offer.mjs, not offer-states.mjs, no handler)').toEqual([]);
      expect.soft(changedFiles.filter((f) => /^(infra|talent-flow-infra|bootstrap)\//.test(f)), 'infra/ and talent-flow-infra/ are not changed').toEqual([]);
      expect.soft(changedFiles.filter((f) => /^pepla-web\/e2e\/acceptance\/support\/rec-03\/fake-aws\//.test(f)), 'the shared REC-03 fake AWS is not changed').toEqual([]);
      const added = changedFiles.filter((f) => /\.(m?js|cjs|ts|py)$/.test(f) && !OWN.test(f)).flatMap((f) => git('diff', '-U0', base, 'HEAD', '--', f).split('\n').filter((l) => l.startsWith('+') && !l.startsWith('+++')));
      expect.soft(added.filter((l) => /bedrock|anthropic|openai|client-bedrock|InvokeModel|Converse/i.test(l)), 'no added line names a model client').toEqual([]);
    }
  });
});
