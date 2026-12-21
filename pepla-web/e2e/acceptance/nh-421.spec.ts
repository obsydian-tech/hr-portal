import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ON_DEV, expect, test } from './support/fixtures';
import { LAMBDA, REPO, conditionsHold } from './support/rec-03/lambda-harness';
import { C } from './support/rec-03/callers';
import {
  A, B, HM, HM2, HM_AWAITS, HR_AWAITS, NOT_HIRED_REASON, OTHER_REASON, REC, REC2, REC3, T0, T1, TABLE, av, bodyOf, cancel, cand, change, changed, condOf, confirm,
  conflict, counterMoves, decisionGone, decisionReplaced, describe, eventsOf, historyOf, notHired, offerAppears, offerEnded, oldRowKey, person, plain, rowGone,
  sagaKey, sagaOf, sagaReads, sagaRow, sagaWrites, stageMoves, statusOf, waiting, waitingOf, withSecond, world, dbWrites,
  type Appear, type Caller, type Run, type Tables, type Waiting, type When,
} from './support/nh-421/world';

/**
 * NH-421 · Confirming a waiting Not hired must check the waiting decision it read (small race). Red. Server only. One test per acceptance
 * criterion, written from the card before any code. Spec: /mnt/project-files/specs/NH-421.md (spec check round 2 passed:
 * NH-421-spec-check.md, NH-421-spec-check-r2.md). Notes: cards/nh-421.md. Review page: /mnt/project-files/onboarding-cards/nh-421/
 * NH-421-tests-for-review.md (the bar: "What these tests must catch").
 *
 * Every run is the real recordNotHired handler (confirm, record or cancel Not hired) in a fresh Node process, over this card's own copy of
 * NH-356's fake AWS (support/nh-421/fake-aws; one addition: a changed row can be dropped). The copy can make a change appear once between
 * a check and a write: the waiting decision cancelled, cancelled and recorded again, an offer made, a stage moved, the row gone. The world
 * is NH-355's (REC-03's companies A and B with the real Standard pack). Nothing calls AWS or any AI. No screen and no dev test (D-421.3):
 * each test runs once, at 1280.
 *
 * Pinned by the test writer where the spec leaves a choice (each is in cards/nh-421.md):
 *  - T-421.1 A change is tried at two moments where it matters: just after the check's last read (the candidate's old-shape offer row, read
 *            last by live-offer.mjs) and just before the write. The first catches a condition built from a fresh read of the row instead of the
 *            row the check used; the second a write with no condition at all.
 *  - T-421.2 "Nothing written" on a miss is: the state table is exactly the world plus what the other writer did, no event, no history row,
 *            no other put, no queue, Lambda or email, exactly one write of the saga row (no retry) and no write of any kind after it.
 *  - T-421.3 "One fresh read" (spec rule 2) is: after the failed write exactly one GetItem of the candidate's row, with ConsistentRead true,
 *            asked of every answer that needs it (NOT_OPEN and NOTHING_PENDING; OFFER_LIVE may answer from the offer rows alone).
 *  - T-421.4 The condition the confirm write sends is judged on rows (as nh-356 AC-9): it holds on the row as read, fails when the stage,
 *            offer_seq, the company, the recorder or the time of the waiting decision differ or the decision is gone, and holds when an
 *            unrelated field changed. No condition text is pinned (standing list line 14).
 *  - T-421.5 AC-6: a row without `by` is confirmed in the fake with decided_by empty (the fake stores a missing value as NULL, the real client
 *            refuses it); the test judges only the answer, the stage and the reason there. See the review page, finding L-1.
 *  - T-421.6 AC-9 judges only a change that carries this card's test files (merge-base with origin/develop, as nh-355 AC-10 does), and then
 *            also asks that record-not-hired.mjs is among the changed files (so the tests are red on develop, as AC-9 of every card is).
 */

const once = (projectName: string) => {
  test.skip(ON_DEV, 'No-backend run only: it runs the code against a fake AWS or reads files.');
  test.skip(projectName !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
};
const IDEM = 'talent-flow-idempotency-keys';
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const WRITE_OPS = /PutItem|UpdateItem|DeleteItem|BatchWriteItem|TransactWriteItems/;
const NH_FILE = 'lambda/shared/recruitment-actions/record-not-hired.mjs';

/** The world as it is once `appear` has happened (what the fake applies, applied here too). */
function applied(t: Tables, appear: Appear): Tables {
  const out = structuredClone(t);
  const rows = out[TABLE.state]!;
  const same = (r: any, k: any) => JSON.stringify(r['PK']) === JSON.stringify(k.PK) && JSON.stringify(r['SK']) === JSON.stringify(k.SK);
  for (const r of appear.put ?? []) {
    const at = rows.findIndex((x) => same(x, r));
    if (at >= 0) rows[at] = structuredClone(r); else rows.push(structuredClone(r));
  }
  for (const k of appear.drop ?? []) {
    const at = rows.findIndex((x) => same(x, k));
    if (at >= 0) rows.splice(at, 1);
  }
  for (const s of appear.set ?? []) {
    const target = rows.find((x) => same(x, s.key))!;
    Object.assign(target, structuredClone(s.fields ?? {}));
    for (const n of s.remove ?? []) delete target[n];
  }
  return out;
}
/** Two moments a change can happen on the confirm path (T-421.1). */
const MOMENTS = (id: string): [string, When][] => [
  ['just after the check', { after: oldRowKey(id) }],
  ['just before the write', { before: sagaKey(id) }],
];
const BEFORE = (id: string): When => ({ before: sagaKey(id) });
const seqLabel = (seq?: number) => (seq === undefined ? 'row with no offer_seq' : `row with offer_seq ${seq}`);
const SEQS = [undefined, 2];

/** The two ways a waiting decision is confirmed: by the hiring manager it waits for, and by a second Recruiter. */
const KINDS: { name: string; who: Caller; sub: string; awaits: Waiting }[] = [
  { name: 'the hiring manager confirms', who: C.hmC1, sub: HM, awaits: HM_AWAITS },
  { name: 'a second Recruiter confirms', who: C.recruiter2, sub: REC2, awaits: HR_AWAITS },
];

/**
 * A miss: the answer is 409 `code` and nothing of the caller's own was written (T-421.2). `expected` is the world plus what the other
 * writer did. `read`: the answer needed a fresh read of the candidate's row (T-421.3).
 */
function missed(label: string, id: string, expected: Tables, r: Run, code: string, read: boolean) {
  expect.soft([statusOf(r), bodyOf(r)], `${label}: 409 ${code} (${describe(r)})`).toEqual([409, conflict(code)]);
  expect.soft(changed(expected, r.tables), `${label}: the state table is the world plus what the other writer did, nothing else`).toEqual([]);
  expect.soft(eventsOf(r).map((e) => e.detailType), `${label}: no event`).toEqual([]);
  expect.soft(r.calls.filter((c: any) => /^(sqs|lambda|sfn|ses)$/.test(c.service)).map((c: any) => c.service), `${label}: no queue, Lambda or email`).toEqual([]);
  expect.soft(dbWrites(r).filter((c) => c.op === 'PutItem').length, `${label}: no history row and no other put`).toBe(0);
  expect.soft((r.tables[IDEM] ?? []).length, `${label}: no idempotency entry`).toBe((expected[IDEM] ?? []).length);
  const writes = sagaWrites(r, id);
  expect.soft(writes.length, `${label}: exactly one write of the candidate's row, no retry`).toBe(1);
  const at = writes[0] ? r.calls.indexOf(writes[0]) : -1;
  const after = at < 0 ? [] : r.calls.slice(at + 1);
  expect.soft(after.filter((c: any) => c.service === 'dynamodb' && WRITE_OPS.test(c.op)).map((c: any) => c.op), `${label}: no write of any kind after the failed one`).toEqual([]);
  if (read) {
    const reads = at < 0 ? [] : sagaReads(r, id).filter((c) => r.calls.indexOf(c) > at);
    expect.soft(reads.length, `${label}: one fresh read of the candidate's row after the failed write`).toBe(1);
    expect.soft(reads[0]?.input?.ConsistentRead, `${label}: and it is a consistent read`).toBe(true);
  }
}
/** The candidate was not made Not hired. */
function stillOpen(label: string, r: Run, id: string) {
  const s = sagaOf(r.tables, id) ?? {};
  expect.soft([s['currentStage'] === 'NOT_HIRED', s['not_hired_at'], s['decided_by'], s['confirmed_by']], `${label}: not made Not hired (no decision, no confirmer)`).toEqual([false, undefined, undefined, undefined]);
  expect.soft(historyOf(r.tables, id), `${label}: no history row`).toEqual([]);
}
/** The decision became final: the writes of REC-02 rule 3, one event, one history row. */
function finalised(label: string, id: string, r: Run, o: { from: string; by?: string; confirmedBy: string; reason: string; note?: string }) {
  expect.soft(statusOf(r), `${label}: 200 (${describe(r)})`).toBe(200);
  expect.soft(bodyOf(r), `${label}: the answer names the candidate and Not hired`).toEqual({ candidateId: id, stage: 'NOT_HIRED' });
  const s = sagaOf(r.tables, id) ?? {};
  expect.soft([s['currentStage'], s['stage_before_not_hired'], s['reason_code'], s['reason_note'], s['decided_by_kind']], `${label}: Not hired from ${o.from} with the reason and note of the decision read`).toEqual(['NOT_HIRED', o.from, o.reason, o.note, 'PERSON']);
  if (o.by !== undefined) expect.soft(s['decided_by'], `${label}: decided_by is the one who recorded it`).toBe(o.by);
  expect.soft(s['confirmed_by'], `${label}: confirmed_by is the one who confirmed`).toBe(o.confirmedBy);
  expect.soft(String(s['not_hired_at'] ?? ''), `${label}: not_hired_at is a time`).toMatch(ISO);
  expect.soft(s['not_hired_pending'], `${label}: the waiting decision is gone`).toBeUndefined();
  const ev = eventsOf(r);
  expect.soft(ev.map((e) => e.detailType), `${label}: one CandidateNotHired and no other event`).toEqual(['CandidateNotHired']);
  expect.soft(historyOf(r.tables, id).map((x) => [x['fromStage'], x['toStage'], x['reason_code']]), `${label}: one history row, from the open stage to NOT_HIRED, with the reason`).toEqual([[o.from, 'NOT_HIRED', o.reason]]);
}

test.describe('NH-421 confirming a waiting Not hired checks the decision it read (Lambda tests)', () => {
  // ---------------------------------------------------------------- AC-1

  test('AC-1 Decision cancelled between the read and the write: 409 NOTHING_PENDING, the candidate stays open, nothing written', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(3 * 60_000);
    for (const [k, kind] of KINDS.entries()) {
      for (const seq of SEQS) {
        for (const [when, at] of MOMENTS(cand(`AC1${k}${seq ?? 'N'}`))) {
          const id = cand(`AC1${k}${seq ?? 'N'}`);
          const t = withSecond(world([person(id, 'INTERVIEW', { seq, waiting: waiting({ awaiting: kind.awaits }) })]), true);
          const ap = decisionGone(id, at);
          const r = confirm(kind.who, id, t, { offerAppears: [ap] });
          const label = `${kind.name}, ${seqLabel(seq)}, the decision is cancelled ${when}`;
          missed(label, id, applied(t, ap), r, 'NOTHING_PENDING', true);
          stillOpen(label, r, id);
          expect.soft(sagaOf(r.tables, id)?.['currentStage'], `${label}: still in Interview`).toBe('INTERVIEW');
          expect.soft(waitingOf(r.tables, id), `${label}: no decision on the row (the other writer removed it)`).toBeUndefined();
        }
      }
    }
  });

  // ---------------------------------------------------------------- AC-2

  test('AC-2 Decision replaced between the read and the write (another recorder, another time, also waiting for another person): 409 NOTHING_PENDING, the new decision exactly as the other writer left it', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(4 * 60_000);
    for (const [k, kind] of KINDS.entries()) {
      const seq = k === 0 ? undefined : 2;
      const other = kind.awaits === HM_AWAITS ? { kind: 'HIRING_MANAGER', personId: HM2 } : HR_AWAITS;
      const REPLACEMENTS: [string, Waiting][] = [
        ['another recorder and another time', waiting({ by: REC3, at: T1, reason_code: OTHER_REASON, awaiting: kind.awaits })],
        ['another recorder, another time, waiting for another person', waiting({ by: REC3, at: T1, reason_code: OTHER_REASON, note: 'Started elsewhere', awaiting: other })],
        ['another recorder, the same time', waiting({ by: REC3, at: T0, awaiting: kind.awaits })],
      ];
      for (const [what, next] of REPLACEMENTS) {
        for (const [when, at] of MOMENTS(cand(`AC2${k}`))) {
          const id = cand(`AC2${k}`);
          const t = withSecond(world([person(id, 'INTERVIEW', { seq, waiting: waiting({ awaiting: kind.awaits }) })]), true);
          const ap = decisionReplaced(id, at, next);
          const r = confirm(kind.who, id, t, { offerAppears: [ap] });
          const label = `${kind.name}, replaced by ${what}, ${when}`;
          missed(label, id, applied(t, ap), r, 'NOTHING_PENDING', true);
          stillOpen(label, r, id);
          expect.soft(waitingOf(r.tables, id), `${label}: the new decision is exactly as the other writer left it`).toEqual(next);
        }
      }
    }
  });

  // ---------------------------------------------------------------- AC-3

  test('AC-3 Decision replaced by one with the same recorder and a new time: 409 NOTHING_PENDING, the new reason is kept, the candidate is not Not hired', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(3 * 60_000);
    for (const [k, kind] of KINDS.entries()) {
      for (const [when, at] of MOMENTS(cand(`AC3${k}`))) {
        const id = cand(`AC3${k}`);
        const t = withSecond(world([person(id, 'INTERVIEW', { waiting: waiting({ awaiting: kind.awaits }) })]), true);
        const next = waiting({ by: REC, at: T1, reason_code: OTHER_REASON, note: 'Recorded again with another reason', awaiting: kind.awaits });
        const ap = decisionReplaced(id, at, next);
        const r = confirm(kind.who, id, t, { offerAppears: [ap] });
        const label = `${kind.name}, the recorder cancelled and recorded again, ${when}`;
        missed(label, id, applied(t, ap), r, 'NOTHING_PENDING', true);
        stillOpen(label, r, id);
        expect.soft(waitingOf(r.tables, id), `${label}: the new reason, note and time are kept on the row`).toEqual(next);
        expect.soft(sagaOf(r.tables, id)?.['reason_code'], `${label}: the old reason was not made final`).toBeUndefined();
      }
    }
  });

  // ---------------------------------------------------------------- AC-4

  test('AC-4 No race, the normal confirm: both ways answer 200 with the reason, note and recorder of the decision they read; the write is conditioned on that decision; the other answers are as today', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(4 * 60_000);
    for (const [k, kind] of KINDS.entries()) {
      for (const note of [undefined, 'The panel agreed']) {
        for (const seq of SEQS) {
          const id = cand(`AC4${k}${note ? 'W' : 'O'}${seq ?? 'N'}`);
          const t = withSecond(world([person(id, 'SCREENING', { seq, waiting: waiting({ awaiting: kind.awaits, reason_code: OTHER_REASON, ...(note ? { note } : {}) }) })]), true);
          const r = confirm(kind.who, id, t);
          const label = `${kind.name}${note ? ' (with a note)' : ''}, ${seqLabel(seq)}`;
          finalised(label, id, r, { from: 'SCREENING', by: REC, confirmedBy: kind.sub, reason: OTHER_REASON, note });
          expect.soft(eventsOf(r)[0]?.detail?.['by'], `${label}: the event names the recorder`).toBe(REC);
        }
      }
    }

    // (b) What the write sends, judged on rows (T-421.4).
    for (const [k, kind] of KINDS.entries()) {
      for (const seq of SEQS) {
        const id = cand(`AC4B${k}${seq ?? 'N'}`);
        const t = withSecond(world([person(id, 'INTERVIEW', { seq, waiting: waiting({ awaiting: kind.awaits }) })]), true);
        const read = sagaRow(t, id)!;
        const r = confirm(kind.who, id, t);
        const label = `${kind.name}, ${seqLabel(seq)}`;
        expect.soft(statusOf(r), `${label}: 200 (${describe(r)})`).toBe(200);
        const writes = sagaWrites(r, id);
        expect.soft(writes.map((w) => w.op), `${label}: one UpdateItem of the candidate's row`).toEqual(['UpdateItem']);
        const c = condOf(writes[0]?.input);
        const withWaiting = (w: Waiting | null) => {
          const { not_hired_pending: _gone, ...rest } = read as any;
          return w ? { ...rest, not_hired_pending: av({ not_hired_pending: w })['not_hired_pending'] } : rest;
        };
        const was = waiting({ awaiting: kind.awaits });
        const bumped = { ...read, offer_seq: { N: String((seq ?? 0) + 1) } };
        expect.soft(conditionsHold([
          { ...c, row: read },
          { ...c, row: bumped },
          { ...c, row: { ...read, currentStage: { S: 'OFFER' } } },
          { ...c, row: { ...read, tenant_id: { S: B } } },
          { ...c, row: withWaiting(null) },
          { ...c, row: withWaiting(waiting({ awaiting: kind.awaits, by: REC3 })) },
          { ...c, row: withWaiting(waiting({ awaiting: kind.awaits, at: T1 })) },
          { ...c, row: withWaiting({ ...was, by: REC3, at: T1 }) },
          { ...c, row: { ...read, updatedAt: { S: '2026-12-09T09:00:00.000Z' }, updatedBy: { S: 'sub-someone-else' }, interview_note: { S: 'x' } } },
        ]), `${label}: the condition holds on the row read; fails when the stage, offer_seq, the company, the recorder or the time of the decision differ or the decision is gone; holds when an unrelated field changed`)
          .toEqual([true, false, false, false, false, false, false, false, true]);
      }
    }

    // (c) The other answers of the route, as today (nothing else moves).
    {
      const id = cand('AC4C');
      const t = withSecond(world([person(id, 'INTERVIEW', { waiting: waiting() })]), true);
      const own = confirm(C.recruiter, id, t);
      expect.soft([statusOf(own), bodyOf(own)], `the recorder confirming their own decision: 409 SAME_PERSON (${describe(own)})`).toEqual([409, conflict('SAME_PERSON')]);
      expect.soft(changed(t, own.tables), 'SAME_PERSON writes nothing').toEqual([]);
      const wrong = confirm(C.recruiter2, id, t);
      expect.soft([statusOf(wrong), bodyOf(wrong)], `a Recruiter confirming a decision that waits for the hiring manager: 403 NOT_AWAITED (${describe(wrong)})`).toEqual([403, { error: 'Forbidden', code: 'NOT_AWAITED' }]);
      expect.soft(changed(t, wrong.tables), 'NOT_AWAITED writes nothing').toEqual([]);
      const none = cand('AC4D');
      const t2 = withSecond(world([person(none, 'INTERVIEW')]), true);
      const nothing = confirm(C.hmC1, none, t2);
      expect.soft([statusOf(nothing), bodyOf(nothing)], `confirming with no waiting decision at all: 409 NOTHING_PENDING (${describe(nothing)})`).toEqual([409, conflict('NOTHING_PENDING')]);
      expect.soft(changed(t2, nothing.tables), 'and writes nothing').toEqual([]);
      const cancelled = cancel(C.recruiter, id, t);
      expect.soft([statusOf(cancelled), bodyOf(cancelled)], `cancel still lets a waiting decision go (${describe(cancelled)})`).toEqual([200, { candidateId: id, pending: false }]);
      expect.soft(waitingOf(cancelled.tables, id), 'the cancelled decision is gone').toBeUndefined();
      const rec = cand('AC4E');
      const t3 = withSecond(world([person(rec, 'INTERVIEW')]), true);
      const recorded = notHired(C.recruiter, rec, t3);
      expect.soft([statusOf(recorded), bodyOf(recorded)?.pending], `record with a second person still waits (${describe(recorded)})`).toEqual([200, true]);
      expect.soft(waitingOf(recorded.tables, rec), 'the recorded decision names the recorder, the reason and who it waits for').toMatchObject({ by: REC, reason_code: NOT_HIRED_REASON, awaiting: HM_AWAITS });
    }
  });

  // ---------------------------------------------------------------- AC-5

  test('AC-5 Order of answers on a miss: a live offer is OFFER_LIVE; a closed stage, a missing row or another company is NOT_OPEN; a decision missing or changed is NOTHING_PENDING; otherwise NOT_OPEN', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(6 * 60_000);
    const NEW = waiting({ by: REC3, at: T1, reason_code: OTHER_REASON });
    type Case = { name: string; make: (id: string, when: When, seq?: number) => Appear; code: string; read: boolean; left: 'same' | 'gone' | 'new' };
    const CASES: Case[] = [
      // (a) a live offer wins over everything else
      { name: '(a) a live offer appears, the decision untouched', make: (id, w, s) => offerAppears(id, w, s), code: 'OFFER_LIVE', read: false, left: 'same' },
      { name: '(a) a live offer appears and the decision is cancelled', make: (id, w, s) => offerAppears(id, w, s, { remove: ['not_hired_pending'] }), code: 'OFFER_LIVE', read: false, left: 'gone' },
      { name: '(a) a live offer appears and the decision is replaced', make: (id, w, s) => offerAppears(id, w, s, { fields: { not_hired_pending: NEW } }), code: 'OFFER_LIVE', read: false, left: 'new' },
      // (b) the stage is closed, the row is gone or it is another company's
      { name: '(b) the candidate becomes Hired, the decision untouched', make: (id, w) => stageMoves(id, w, 'HIRED'), code: 'NOT_OPEN', read: true, left: 'same' },
      { name: '(b) the candidate becomes Hired and the decision is replaced', make: (id, w) => stageMoves(id, w, 'HIRED', { fields: { not_hired_pending: NEW } }), code: 'NOT_OPEN', read: true, left: 'new' },
      { name: '(b) the candidate became Not hired by someone else, which removed the decision', make: (id, w) => stageMoves(id, w, 'NOT_HIRED', { remove: ['not_hired_pending'], fields: { not_hired_at: T1, reason_code: OTHER_REASON, decided_by: REC3 } }), code: 'NOT_OPEN', read: true, left: 'gone' },
      { name: '(b) the row is gone', make: (id, w) => rowGone(id, w), code: 'NOT_OPEN', read: true, left: 'same' },
      { name: '(b) the row is another company\'s now', make: (id, w) => change(id, w, { fields: { tenant_id: B } }), code: 'NOT_OPEN', read: true, left: 'same' },
      { name: '(b) the row is another company\'s now and the decision is replaced', make: (id, w) => change(id, w, { fields: { tenant_id: B, not_hired_pending: NEW } }), code: 'NOT_OPEN', read: true, left: 'new' },
      // (c) the decision is missing or changed while the stage is open
      { name: '(c) the stage moves between two open stages and the decision is cancelled', make: (id, w) => stageMoves(id, w, 'SCREENING', { remove: ['not_hired_pending'] }), code: 'NOTHING_PENDING', read: true, left: 'gone' },
      { name: '(c) the stage moves between two open stages and the decision is replaced', make: (id, w) => stageMoves(id, w, 'SCREENING', { fields: { not_hired_pending: NEW } }), code: 'NOTHING_PENDING', read: true, left: 'new' },
      { name: '(c) the counter moves with no live offer and the decision is replaced', make: (id, w, s) => counterMoves(id, w, (s ?? 0) + 1, { fields: { not_hired_pending: NEW } }), code: 'NOTHING_PENDING', read: true, left: 'new' },
      // (d) everything else
      { name: '(d) the stage moves between two open stages, the decision untouched', make: (id, w) => stageMoves(id, w, 'SCREENING'), code: 'NOT_OPEN', read: true, left: 'same' },
      { name: '(d) the counter moves with no offer at all, the decision untouched', make: (id, w, s) => counterMoves(id, w, (s ?? 0) + 1), code: 'NOT_OPEN', read: true, left: 'same' },
      { name: '(d) an offer was made and withdrawn (lock empty, counter one more), the decision untouched', make: (id, w, s) => offerEnded(id, w, s), code: 'NOT_OPEN', read: true, left: 'same' },
    ];
    const ORIGINAL = waiting();
    for (const [i, c] of CASES.entries()) {
      for (const seq of SEQS) {
        const moments: [string, (id: string) => When][] = [['just before the write', BEFORE]];
        if (c.name.startsWith('(d) the stage') || c.name.startsWith('(d) the counter') || c.name.startsWith('(c) the stage moves between two open stages and the decision is cancelled')) moments.push(['just after the check', (id) => ({ after: oldRowKey(id) })]);
        for (const [when, at] of moments) {
          const id = cand(`AC5${String.fromCharCode(65 + i)}${seq ?? 'N'}${when.length}`);
          const t = withSecond(world([person(id, 'INTERVIEW', { seq, waiting: ORIGINAL })]), true);
          const ap = c.make(id, at(id), seq);
          const r = confirm(C.hmC1, id, t, { offerAppears: [ap] });
          const label = `${c.name}, ${seqLabel(seq)}, ${when}`;
          missed(label, id, applied(t, ap), r, c.code, c.read);
          if (c.name.startsWith('(b) the row is gone')) { expect.soft(sagaOf(r.tables, id), `${label}: the row is still gone`).toBeUndefined(); continue; }
          const left = c.left === 'same' ? ORIGINAL : c.left === 'new' ? NEW : undefined;
          expect.soft(waitingOf(r.tables, id), `${label}: the decision is as the other writer left it`).toEqual(left);
          expect.soft(sagaOf(r.tables, id)?.['confirmed_by'], `${label}: nobody is recorded as the confirmer`).toBeUndefined();
        }
      }
    }
  });

  // ---------------------------------------------------------------- AC-6

  test('AC-6 A waiting decision with no time and no recorder, or with one of them missing, is confirmable while it stays so and never lets a newer decision through', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(5 * 60_000);
    const SHAPES: { name: string; omit: string[] }[] = [
      { name: 'no at and no by (as an old row would be)', omit: ['at', 'by'] },
      { name: 'no at only', omit: ['at'] },
      { name: 'no by only', omit: ['by'] },
    ];
    for (const [i, shape] of SHAPES.entries()) {
      const old = waiting({}, shape.omit);
      const mk = (tag: string) => cand(`AC6${i}${tag}`);
      const make = (id: string) => withSecond(world([person(id, 'INTERVIEW', { waiting: old })]), true);
      // No race: the right person confirms the decision as it stands.
      {
        const id = mk('C');
        const r = confirm(C.hmC1, id, make(id));
        finalised(`${shape.name}, no race`, id, r, { from: 'INTERVIEW', by: shape.omit.includes('by') ? undefined : REC, confirmedBy: HM, reason: NOT_HIRED_REASON });
      }
      // A newer decision, or none, gets in before the write.
      const NEWER: [string, string, Waiting | null][] = [
        ['the decision is cancelled', 'G', null],
        ['replaced by a newer one (another recorder, a later time)', 'N', waiting({ by: REC3, at: T1, reason_code: OTHER_REASON })],
        ...(shape.omit.includes('at') && !shape.omit.includes('by') ? [['replaced by one from the same recorder with a time', 'S', waiting({ by: REC, at: T1, reason_code: OTHER_REASON })] as [string, string, Waiting]] : []),
        ...(shape.omit.includes('by') && !shape.omit.includes('at') ? [['replaced by one at the same time from another recorder', 'T', waiting({ by: REC3, at: T0, reason_code: OTHER_REASON })] as [string, string, Waiting]] : []),
      ];
      for (const [what, tag, next] of NEWER) {
        const id = mk(tag);
        const t = make(id);
        const ap = next ? decisionReplaced(id, BEFORE(id), next) : decisionGone(id, BEFORE(id));
        const r = confirm(C.hmC1, id, t, { offerAppears: [ap] });
        const label = `${shape.name}, ${what}`;
        missed(label, id, applied(t, ap), r, 'NOTHING_PENDING', true);
        stillOpen(label, r, id);
        expect.soft(waitingOf(r.tables, id), `${label}: the row holds what the other writer left`).toEqual(next ?? undefined);
      }
    }
  });

  // ---------------------------------------------------------------- AC-7

  test('AC-7 Direct path unchanged: with second confirmation off, record Not hired decides at once and its write has no waiting-decision term, whatever is on the row', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(3 * 60_000);
    // (a) No waiting decision on the row: 200 at once.
    {
      const id = cand('AC7A');
      const t = withSecond(world([person(id, 'INTERVIEW')]), false);
      const read = sagaRow(t, id)!;
      const r = notHired(C.recruiter, id, t, { headers: { 'Idempotency-Key': 'nh421-ac7-a' } });
      expect.soft([statusOf(r), bodyOf(r)], `no waiting decision: 200 at once (${describe(r)})`).toEqual([200, { candidateId: id, stage: 'NOT_HIRED' }]);
      const s = sagaOf(r.tables, id) ?? {};
      expect.soft([s['currentStage'], s['reason_code'], s['decided_by'], s['confirmed_by']], 'decided by the recorder, no confirmer').toEqual(['NOT_HIRED', NOT_HIRED_REASON, REC, undefined]);
      expect.soft(eventsOf(r).map((e) => e.detailType), 'one CandidateNotHired').toEqual(['CandidateNotHired']);
      const writes = sagaWrites(r, id);
      expect.soft(writes.map((w) => w.op), 'one UpdateItem of the candidate\'s row').toEqual(['UpdateItem']);
      const c = condOf(writes[0]?.input);
      expect.soft(JSON.stringify(c), 'the write\'s ConditionExpression, names and values carry no waiting-decision term').not.toMatch(/not_hired_pending/);
      const leftover = { ...read, not_hired_pending: av({ not_hired_pending: waiting() })['not_hired_pending'] };
      const bumped = { ...read, offer_seq: { N: '1' } };
      expect.soft(conditionsHold([
        { ...c, row: read },
        { ...c, row: leftover },
        { ...c, row: bumped },
        { ...c, row: { ...read, currentStage: { S: 'OFFER' } } },
        { ...c, row: { ...read, tenant_id: { S: B } } },
      ]), 'the condition holds on the row read and on a row that has an older waiting decision; fails when the counter, the stage or the company differ')
        .toEqual([true, true, false, false, false]);
    }
    // The same card's confirm write does carry a term about the waiting decision (so the contrast is the card's, not an accident of this fake).
    {
      const id = cand('AC7K');
      const t = withSecond(world([person(id, 'INTERVIEW', { waiting: waiting() })]), true);
      const r = confirm(C.hmC1, id, t);
      expect.soft(statusOf(r), `the confirm saves (${describe(r)})`).toBe(200);
      expect.soft(JSON.stringify(condOf(sagaWrites(r, id)[0]?.input)), 'the confirm write\'s condition carries a term about the waiting decision').toMatch(/not_hired_pending/);
    }
    // (b) An older waiting decision on the row: the recorder decides at once, the decision goes, even if it is replaced before the write.
    for (const [what, ap] of [['untouched', undefined], ['cancelled before the write', 'gone'], ['replaced before the write', 'new']] as const) {
      const id = cand(`AC7B${what.length}`);
      const t = withSecond(world([person(id, 'INTERVIEW', { waiting: waiting({ by: REC2, awaiting: HR_AWAITS }) })]), false);
      const race = ap === undefined ? undefined : ap === 'gone' ? decisionGone(id, BEFORE(id)) : decisionReplaced(id, BEFORE(id), waiting({ by: REC3, at: T1 }));
      const r = notHired(C.recruiter, id, t, { ...(race ? { offerAppears: [race] } : {}), headers: { 'Idempotency-Key': `nh421-ac7-b-${what.length}` } });
      expect.soft([statusOf(r), bodyOf(r)], `an older waiting decision ${what}: 200 at once (${describe(r)})`).toEqual([200, { candidateId: id, stage: 'NOT_HIRED' }]);
      const s = sagaOf(r.tables, id) ?? {};
      expect.soft([s['currentStage'], s['decided_by'], s['confirmed_by'], s['not_hired_pending']], `an older waiting decision ${what}: decided by the recorder, no confirmer, no decision left`).toEqual(['NOT_HIRED', REC, undefined, undefined]);
    }
    // (c) A decision with no recorder or time on the row does not stop the direct path either.
    {
      const id = cand('AC7C');
      const t = withSecond(world([person(id, 'INTERVIEW', { waiting: waiting({}, ['at', 'by']) })]), false);
      const r = notHired(C.recruiter, id, t, { headers: { 'Idempotency-Key': 'nh421-ac7-c' } });
      expect.soft([statusOf(r), sagaOf(r.tables, id)?.['currentStage']], `a decision with no recorder or time on the row: 200 at once (${describe(r)})`).toEqual([200, 'NOT_HIRED']);
    }
  });

  // ---------------------------------------------------------------- AC-8

  test('AC-8 Company B: B\'s people confirming A\'s waiting candidate get 404 and nothing is written; B\'s own confirm saves and touches nothing of A\'s', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(3 * 60_000);
    const a = cand('AC8A');
    const b = cand('AC8B');
    const rows = [
      person(a, 'INTERVIEW', { waiting: waiting() }),
      person(b, 'INTERVIEW', { company: B, waiting: waiting({ by: 'sub-rec-b', awaiting: { kind: 'HIRING_MANAGER', personId: 'sub-hm-b' } }) }),
    ];
    const t = withSecond(withSecond(world(rows), true), true, B);
    for (const [who, name] of [[C.managerB, 'B\'s manager'], [C.recruiterB, 'B\'s Recruiter']] as [Caller, string][]) {
      const r = confirm(who, a, t);
      expect.soft(statusOf(r), `${name} confirming A's waiting candidate: 404 (${describe(r)})`).toBe(404);
      expect.soft(changed(t, r.tables), `${name}: nothing written, A's row and decision are as they were`).toEqual([]);
      expect.soft(eventsOf(r), `${name}: no event`).toEqual([]);
      expect.soft(dbWrites(r), `${name}: no write of any kind`).toEqual([]);
    }
    // B's own candidate, confirmed by B's hiring manager: saved, and A's rows are untouched.
    const r = confirm(C.managerB, b, t);
    expect.soft(statusOf(r), `B's manager confirming B's own waiting candidate: 200 (${describe(r)})`).toBe(200);
    expect.soft(sagaOf(r.tables, b)?.['currentStage'], 'B\'s candidate is Not hired').toBe('NOT_HIRED');
    expect.soft(changed(t, r.tables).filter((k) => k.startsWith(`CANDIDATE#${a}`)), 'A\'s candidate rows did not change').toEqual([]);
    expect.soft(waitingOf(r.tables, a), 'A\'s waiting decision is as it was').toEqual(waiting());
    // B's own candidate, its decision replaced before the write: B's confirm is refused as in AC-2, and A's rows are untouched.
    const b2 = cand('AC8C');
    const t2 = withSecond(withSecond(world([person(a, 'INTERVIEW', { waiting: waiting() }), person(b2, 'INTERVIEW', { company: B, waiting: waiting({ by: 'sub-rec-b', awaiting: { kind: 'HIRING_MANAGER', personId: 'sub-hm-b' } }) })]), true), true, B);
    const next = waiting({ by: 'sub-rec-b2', at: T1, reason_code: OTHER_REASON, awaiting: { kind: 'HIRING_MANAGER', personId: 'sub-hm-b' } });
    const ap = decisionReplaced(b2, BEFORE(b2), next);
    const r2 = confirm(C.managerB, b2, t2, { offerAppears: [ap] });
    missed('B\'s decision replaced before the write', b2, applied(t2, ap), r2, 'NOTHING_PENDING', true);
    expect.soft(waitingOf(r2.tables, b2), 'B\'s new decision is exactly as the other writer left it').toEqual(next);
    expect.soft(changed(t2, r2.tables).filter((k) => k.startsWith(`CANDIDATE#${a}`)), 'A\'s candidate rows did not change').toEqual([]);
  });

  // ---------------------------------------------------------------- AC-9

  test('AC-9 Code: the build changes record-not-hired.mjs and nothing else under lambda/, nothing in infra/, talent-flow-infra/, bootstrap/, the API description or the app; no model client', async ({}, testInfo) => {
    once(testInfo.project.name);
    const text = readFileSync(join(LAMBDA, 'shared', 'recruitment-actions', 'record-not-hired.mjs'), 'utf8');
    expect.soft(/bedrock|anthropic|openai|InvokeModel|Converse/i.test(text), 'record-not-hired.mjs names no model client').toBe(false);
    expect.soft(/\bcomplete\(/.test(text), 'complete() is still the one place a candidate becomes Not hired').toBe(true);

    // A change that carries this card's tests (T-421.6).
    const git = (...a: string[]) => execFileSync('git', a, { cwd: REPO, encoding: 'utf8' }).trim();
    let base = '';
    for (const ref of ['origin/develop', 'develop']) { try { base = git('merge-base', 'HEAD', ref); break; } catch { /* next */ } }
    if (!base && process.env['GITHUB_ACTIONS'] === 'true') {
      try { git('rev-parse', '--verify', '-q', 'HEAD^1'); } catch { git('fetch', '--no-tags', '--quiet', '--depth=2', 'origin', process.env['GITHUB_SHA'] ?? git('rev-parse', 'HEAD')); }
      try { base = git('rev-parse', 'HEAD^1'); } catch { /* stays empty */ }
    }
    expect(base, 'develop is known (git merge-base HEAD origin/develop)').not.toBe('');
    const changedFiles = git('diff', '--name-only', '--no-renames', base, 'HEAD', '--', '.').split('\n').filter(Boolean);
    const OWN = /^pepla-web\/e2e\/acceptance\/(nh-421\.spec\.ts|cards\/nh-421\.md|support\/nh-421\/)/;
    if (changedFiles.some((f) => OWN.test(f))) {
      expect.soft(changedFiles, 'the build changes record-not-hired.mjs').toContain(NH_FILE);
      expect.soft(changedFiles.filter((f) => f.startsWith('lambda/') && f !== NH_FILE), 'under lambda/ only record-not-hired.mjs changes (not recruitment-access.mjs, not live-offer.mjs, not a handler)').toEqual([]);
      expect.soft(changedFiles.filter((f) => /^(infra|talent-flow-infra|bootstrap)\//.test(f)), 'infra/, talent-flow-infra/ and bootstrap/ are not changed').toEqual([]);
      expect.soft(changedFiles.filter((f) => f === 'api/openapi.yaml' || f.startsWith('pepla-web/src/')), 'the API description and the app are not changed').toEqual([]);
      const added = changedFiles.filter((f) => /\.(m?js|cjs|ts|py)$/.test(f) && !OWN.test(f)).flatMap((f) => git('diff', '-U0', base, 'HEAD', '--', f).split('\n').filter((l) => l.startsWith('+') && !l.startsWith('+++')));
      expect.soft(added.filter((l) => /bedrock|anthropic|openai|client-bedrock|InvokeModel|Converse/i.test(l)), 'no added line names a model client').toEqual([]);
    }
  });
});
