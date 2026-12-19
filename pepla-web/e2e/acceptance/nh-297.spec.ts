import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ON_DEV, expect, test } from './support/fixtures';
import { REPO, LAMBDA } from './support/rec-02/lambda-harness';
import {
  A, BODY, C, ISO, K3, NOT_AWAITED, R, R3, SUB, bodyOf, cancel, conflict, confirm, describe, eventsOf, gone, historyOf, pendingBy, pendingOf, patchCandidate, record, sagaOf,
  statusOf, stateOf, wroteNothing, withPending, world, type Caller, type Run, type Tables,
} from './support/nh-297/world';

/**
 * NH-297 · Only the person a waiting Not hired waits for may confirm it (with NH-256: when only HR decides, it waits for HR). Red. Jira NH-297
 * and NH-256. One test per acceptance criterion, written from the card before any code. Spec: /mnt/project-files/onboarding-cards/specs/NH-297.md
 * (spec check rounds 1 and 2: NH-297-spec-check.md, NH-297-spec-check-r2.md). Notes: cards/nh-297.md. Review page:
 * /mnt/project-files/onboarding-cards/nh-297/NH-297-tests-for-review.md (the bar: "What these tests must catch").
 *
 * AC-1 to AC-9 run the real recordNotHired handler (and the real updateCandidate handler in AC-5 (b)) in a fresh Node process each call,
 * against REC-14's fake AWS over REC-02's world (companies A and B with the real Standard pack): support/nh-297/world.ts. AC-10 reads files as
 * text and compares this change with develop. AC-11 to AC-13 (the hiring manager's screen) are in nh-297-screen.spec.ts. Nothing calls AWS or
 * any AI. No dev test (D-297.8): each test here runs once, at 1280.
 *
 * Pinned by the test writer where the spec leaves a choice (each is in cards/nh-297.md):
 *  - T-297.1 "Nothing written" is: no DynamoDB write, no event, no queue and no Lambda call, the saga row deep-equal to before and no history
 *            row added (a refusal also leaves the stored decision exactly as it was).
 *  - T-297.2 A person who may not decide at all (a manager under HR_ONLY, another candidate's manager, a panel member, company B) is judged as
 *            REC-02 judges them: 403 or 404, never 200, never NOT_AWAITED-with-a-write. Only a person who may decide and is not the one awaited
 *            gets exactly 403 { error: 'Forbidden', code: 'NOT_AWAITED' } (D-297.5).
 *  - T-297.3 "Stored before the call" rows are written straight into the world (an older row, as prod holds them), recorded by R1.
 *  - T-297.4 AC-5 (b) runs the real updateCandidate handler as R2 (PATCH hiringManagerId); the world is the one that handler wrote.
 *  - T-297.5 AC-10's file checks look at a change that carries this card's test files (merge-base with origin/develop, as nh-355 AC-10 does), so
 *            a later card's change is not judged here. No test pins a file's text or a hash (standing list line 14).
 */

const once = (projectName: string) => {
  test.skip(ON_DEV, 'No-backend run only: it runs the code against a fake AWS or reads files.');
  test.skip(projectName !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
};
const [M, M2, P, RB, MB] = [C.hmC1, C.hmOther, C.panelA, C.recruiterB, C.managerB];
const [R1, R2, R3C] = [C.recruiter, C.recruiter2, C.recruiter3];
const K1 = R.n1; // MID, hiring manager M
const K2 = R.j1; // JUNIOR (HR_ONLY), hiring manager M
const KN = R.n2; // no hiring manager
const KB = R.b1; // company B's own candidate (hiring manager hmB)
const DECISION_EVENT_KEYS = ['at', 'by', 'candidate_id', 'role_id', 'tenant_id'];

/** A refusal: the answer is `want`, and nothing was written, sent or changed (T-297.1). `before` is the world the call started from. */
function refused(label: string, before: Tables, id: string, r: Run, want: Array<[number, unknown | undefined]>) {
  const got = [statusOf(r), bodyOf(r)];
  expect.soft(want.some(([s, b]) => s === got[0] && (b === undefined || JSON.stringify(b) === JSON.stringify(got[1]))), `${label}: ${want.map(([s, b]) => `${s}${b ? ' ' + JSON.stringify(b) : ''}`).join(' or ')} (${describe(r)})`).toBe(true);
  expect.soft(wroteNothing(r), `${label}: nothing written, sent or called`).toBe(true);
  expect.soft(stateOf(r.tables, id), `${label}: the saga row and its history are as they were`).toEqual(stateOf(before, id));
  expect.soft(eventsOf(r), `${label}: no event`).toEqual([]);
}
/** The decision became final: the writes of REC-02 rule 3, one event, one history row. */
function finalised(label: string, before: Tables, id: string, r: Run, o: { from: string; by: string; confirmedBy: string; reason?: string }) {
  expect.soft(statusOf(r), `${label}: 200 (${describe(r)})`).toBe(200);
  const s = sagaOf(r.tables, id) ?? {};
  expect.soft([s['currentStage'], s['stage_before_not_hired'], s['reason_code'], s['decided_by_kind']], `${label}: Not hired from ${o.from} with the reason`).toEqual(['NOT_HIRED', o.from, o.reason ?? 'NOT_RIGHT_EXPERIENCE', 'PERSON']);
  expect.soft([s['decided_by'], s['confirmed_by']], `${label}: decided_by is the one who recorded it, confirmed_by the one who confirmed`).toEqual([o.by, o.confirmedBy]);
  expect.soft(String(s['not_hired_at'] ?? ''), `${label}: not_hired_at is a time`).toMatch(ISO);
  expect.soft(gone(pendingOf(r.tables, id)), `${label}: the waiting decision is gone`).toBe(true);
  const ev = eventsOf(r);
  expect.soft(ev.map((e) => e.detailType), `${label}: one CandidateNotHired and no other event`).toEqual(['CandidateNotHired']);
  expect.soft(Object.keys(ev[0]?.detail ?? {}).sort(), `${label}: the event holds only tenant_id, candidate_id, role_id, by and at`).toEqual(DECISION_EVENT_KEYS);
  const h = historyOf(r.tables, id).filter((x) => !historyOf(before, id).some((y) => y['SK'] === x['SK']));
  expect.soft(h.map((x) => [x['fromStage'], x['toStage']]), `${label}: one new history row, from the open stage to NOT_HIRED`).toEqual([[o.from, 'NOT_HIRED']]);
}
/** The call recorded a waiting decision (and nothing else changed): the answer and the stored row say who it waits for. */
function waits(label: string, before: Tables, id: string, r: Run, by: string, awaiting: unknown) {
  expect.soft([statusOf(r), bodyOf(r)], `${label}: 200 and waiting (${describe(r)})`).toEqual([200, { candidateId: id, pending: true, awaiting }]);
  const p = pendingOf(r.tables, id) ?? {};
  expect.soft([p['by'], p['reason_code'], p['awaiting']], `${label}: the stored decision names who recorded it, the reason and who it waits for`).toEqual([by, 'NOT_RIGHT_EXPERIENCE', awaiting]);
  expect.soft(String(p['at'] ?? ''), `${label}: and when`).toMatch(ISO);
  const s = sagaOf(r.tables, id) ?? {};
  expect.soft(s['currentStage'], `${label}: the stage is unchanged`).toBe(sagaOf(before, id)?.['currentStage']);
  expect.soft(eventsOf(r), `${label}: no event yet`).toEqual([]);
  expect.soft(historyOf(r.tables, id).length, `${label}: no history row yet`).toBe(historyOf(before, id).length);
}
const hmOf = (id: string, personId: string) => ({ kind: 'HIRING_MANAGER', personId });
const HR = { kind: 'HR' };

test.describe('NH-297 only the person a waiting Not hired waits for may confirm it (Lambda tests)', () => {
  // ---------------------------------------------------------------- AC-1

  test('AC-1 HR_OR_HM, a Recruiter records Not hired on a candidate with a hiring manager: it waits for that hiring manager, in the answer and in the stored decision', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(3 * 60_000);
    const t = world();
    waits('R1 records on K1', t, K1, record(R1, K1, t), SUB.recA, hmOf(K1, SUB.hmA));
    // The same on a second Recruiter and on another candidate with a hiring manager of its own (K3's is R3, not M).
    waits('R2 records on K1', t, K1, record(R2, K1, t), 'sub-rec2-a', hmOf(K1, SUB.hmA));
    waits('R1 records on K3', t, K3, record(R1, K3, t), SUB.recA, hmOf(K3, R3));
  });

  // ---------------------------------------------------------------- AC-2

  test('AC-2 Only the named hiring manager confirms it: another Recruiter is 403 NOT_AWAITED with nothing written; the recorder is 409 SAME_PERSON; the named manager completes it', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(4 * 60_000);
    const w = record(R1, K1, world());
    expect.soft(statusOf(w), `R1 records (${describe(w)})`).toBe(200);
    const t = w.tables;
    refused('another Recruiter (R2) confirming', t, K1, confirm(R2, K1, t), [[403, NOT_AWAITED]]);
    refused('the recorder (R1) confirming', t, K1, confirm(R1, K1, t), [[409, conflict('SAME_PERSON')]]);
    refused('another manager (M2) confirming', t, K1, confirm(M2, K1, t), [[403, undefined], [404, undefined]]);
    refused('a panel member (P) confirming', t, K1, confirm(P, K1, t), [[403, undefined], [404, undefined]]);
    refused('company B\'s Recruiter confirming', t, K1, confirm(RB, K1, t), [[404, undefined]]);
    // The refusals left the decision waiting for M, so M still completes it.
    finalised('M confirms', t, K1, confirm(M, K1, t), { from: 'INTERVIEW', by: SUB.recA, confirmedBy: SUB.hmA });
  });

  // ---------------------------------------------------------------- AC-3

  test('AC-3 HR_ONLY (NH-256): a Recruiter records on a candidate that has a hiring manager: it waits for HR, in the answer and the stored decision; the hiring manager cannot confirm, a second Recruiter does', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(3 * 60_000);
    const w = record(R1, K2, world());
    waits('R1 records on K2 (HR_ONLY)', world(), K2, w, SUB.recA, HR);
    const t = w.tables;
    refused('the hiring manager (M) confirming under HR_ONLY', t, K2, confirm(M, K2, t), [[403, undefined]]);
    refused('the recorder (R1) confirming', t, K2, confirm(R1, K2, t), [[409, conflict('SAME_PERSON')]]);
    finalised('R2 confirms', t, K2, confirm(R2, K2, t), { from: 'APPLIED', by: SUB.recA, confirmedBy: 'sub-rec2-a' });
  });

  // ---------------------------------------------------------------- AC-4

  test('AC-4 A decision that waits for HR works as today: no hiring manager, or the hiring manager recorded it; the recorder is SAME_PERSON and a second Recruiter confirms', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(4 * 60_000);
    // No hiring manager on the candidate.
    const n = record(R1, KN, world());
    waits('R1 records on KN (no hiring manager)', world(), KN, n, SUB.recA, HR);
    refused('R1 confirming their own', n.tables, KN, confirm(R1, KN, n.tables), [[409, conflict('SAME_PERSON')]]);
    finalised('R2 confirms on KN', n.tables, KN, confirm(R2, KN, n.tables), { from: 'SCREENING', by: SUB.recA, confirmedBy: 'sub-rec2-a' });
    // The hiring manager records (allowed under HR_OR_HM): it waits for HR.
    const m = record(M, K1, world());
    waits('M records on K1', world(), K1, m, SUB.hmA, HR);
    refused('M confirming their own', m.tables, K1, confirm(M, K1, m.tables), [[409, conflict('SAME_PERSON')]]);
    finalised('R2 confirms M\'s decision', m.tables, K1, confirm(R2, K1, m.tables), { from: 'INTERVIEW', by: SUB.hmA, confirmedBy: 'sub-rec2-a' });
    // Any Recruiter other than the recorder may confirm one that waits for HR, including a Recruiter who is a hiring manager elsewhere.
    finalised('R3 confirms M\'s decision', m.tables, K1, confirm(R3C, K1, m.tables), { from: 'INTERVIEW', by: SUB.hmA, confirmedBy: R3 });
    // A person who is not a Recruiter may not confirm one that waits for HR: the other hiring manager and a panel member.
    refused('another manager (M2) confirming one that waits for HR', m.tables, K1, confirm(M2, K1, m.tables), [[403, undefined], [404, undefined]]);
    refused('a panel member confirming one that waits for HR', m.tables, K1, confirm(P, K1, m.tables), [[403, undefined], [404, undefined]]);
  });

  // ---------------------------------------------------------------- AC-5

  test('AC-5 (a) A row stored before this card: waiting for a hiring manager under HR_ONLY is not confirmed by the hiring manager or by HR; cancel and record again, and it waits for HR', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(4 * 60_000);
    const t = withPending(world(), K2, pendingBy(SUB.recA, hmOf(K2, SUB.hmA)));
    refused('R2 confirming a stored HIRING_MANAGER row under HR_ONLY', t, K2, confirm(R2, K2, t), [[403, NOT_AWAITED]]);
    refused('M confirming it (may not decide under HR_ONLY)', t, K2, confirm(M, K2, t), [[403, undefined]]);
    refused('R3 confirming it', t, K2, confirm(R3C, K2, t), [[403, NOT_AWAITED]]);
    const c = cancel(R2, K2, t);
    expect.soft([statusOf(c), gone(pendingOf(c.tables, K2))], `R2 cancels it (${describe(c)})`).toEqual([200, true]);
    const again = record(R1, K2, c.tables);
    waits('R1 records again', c.tables, K2, again, SUB.recA, HR);
    finalised('R2 confirms the new one', again.tables, K2, confirm(R2, K2, again.tables), { from: 'APPLIED', by: SUB.recA, confirmedBy: 'sub-rec2-a' });
  });

  test('AC-5 (b) The skip attempt: a Recruiter changes the hiring manager through PATCH, then confirms; neither they, the new hiring manager nor the old one can; cancel and record again waits for the new one', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(5 * 60_000);
    const w = record(R1, K1, world());
    expect.soft(statusOf(w), `R1 records on K1 (${describe(w)})`).toBe(200);
    const p = patchCandidate(R2, K1, { hiringManagerId: SUB.hm2A }, w.tables);
    expect.soft(statusOf(p), `R2 changes K1's hiring manager to M2 through the real updateCandidate (${describe(p)})`).toBe(200);
    expect.soft(sagaOf(p.tables, K1)?.['hiringManagerId'], 'the hiring manager is now M2').toBe(SUB.hm2A);
    expect.soft(pendingOf(p.tables, K1)?.['awaiting'], 'and the stored decision still names M').toEqual(hmOf(K1, SUB.hmA));
    const t = p.tables;
    refused('R2 (who made the change) confirming', t, K1, confirm(R2, K1, t), [[403, NOT_AWAITED]]);
    refused('R3 confirming', t, K1, confirm(R3C, K1, t), [[403, NOT_AWAITED]]);
    refused('M2 (the new hiring manager) confirming a decision that waits for M', t, K1, confirm(M2, K1, t), [[403, NOT_AWAITED]]);
    refused('M (no longer the hiring manager) confirming', t, K1, confirm(M, K1, t), [[404, undefined]]);
    const c = cancel(R2, K1, t);
    expect.soft([statusOf(c), gone(pendingOf(c.tables, K1))], `R2 cancels it (${describe(c)})`).toEqual([200, true]);
    const again = record(R1, K1, c.tables);
    waits('R1 records again', c.tables, K1, again, SUB.recA, hmOf(K1, SUB.hm2A));
    finalised('M2 confirms the new one', again.tables, K1, confirm(M2, K1, again.tables), { from: 'INTERVIEW', by: SUB.recA, confirmedBy: SUB.hm2A });
  });

  test('AC-5 (c) A stored decision whose waiting-for part cannot be read waits for HR: a second Recruiter confirms, the manager is refused, the recorder is SAME_PERSON; a readable one is still followed', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(8 * 60_000);
    const shapes: Array<[string, unknown]> = [
      ['awaiting missing', 'NONE'], ['awaiting null', null], ['awaiting a string', 'HIRING_MANAGER'], ['a lower-case kind', { kind: 'hiring_manager', personId: SUB.hmA }],
      ['HIRING_MANAGER with no personId', { kind: 'HIRING_MANAGER' }], ['HIRING_MANAGER with an empty personId', { kind: 'HIRING_MANAGER', personId: '' }],
      ['HIRING_MANAGER with a number as personId', { kind: 'HIRING_MANAGER', personId: 4021 }], ['an unknown kind', { kind: 'PANEL', personId: SUB.hmA }],
    ];
    for (const [label, awaiting] of shapes) {
      const t = withPending(world(), K1, pendingBy(SUB.recA, awaiting));
      refused(`${label}: the recorder confirming`, t, K1, confirm(R1, K1, t), [[409, conflict('SAME_PERSON')]]);
      refused(`${label}: the hiring manager confirming`, t, K1, confirm(M, K1, t), [[403, undefined], [404, undefined]]);
      refused(`${label}: another manager confirming`, t, K1, confirm(M2, K1, t), [[403, undefined], [404, undefined]]);
      finalised(`${label}: a second Recruiter confirming`, t, K1, confirm(R2, K1, t), { from: 'INTERVIEW', by: SUB.recA, confirmedBy: 'sub-rec2-a' });
    }
    // A readable one is followed exactly (the same row shape, with a good personId).
    const good = withPending(world(), K1, pendingBy(SUB.recA, hmOf(K1, SUB.hmA)));
    refused('a readable HIRING_MANAGER row: R2 confirming', good, K1, confirm(R2, K1, good), [[403, NOT_AWAITED]]);
    finalised('a readable HIRING_MANAGER row: M confirming', good, K1, confirm(M, K1, good), { from: 'INTERVIEW', by: SUB.recA, confirmedBy: SUB.hmA });
    // And a stored HR row is confirmed by a second Recruiter, and refused to the hiring manager who may decide.
    const hr = withPending(world(), K1, pendingBy(SUB.recA, HR));
    refused('a stored HR row: M confirming', hr, K1, confirm(M, K1, hr), [[403, undefined], [404, undefined]]);
    finalised('a stored HR row: R2 confirming', hr, K1, confirm(R2, K1, hr), { from: 'INTERVIEW', by: SUB.recA, confirmedBy: 'sub-rec2-a' });
  });

  // ---------------------------------------------------------------- AC-6

  test('AC-6 A Recruiter who is the named hiring manager: a decision recorded by someone else waits for them; one they record themselves waits for HR, never for themselves', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(5 * 60_000);
    const w = record(R1, K3, world());
    waits('R1 records on K3', world(), K3, w, SUB.recA, hmOf(K3, R3));
    refused('R2 confirming a decision that waits for R3', w.tables, K3, confirm(R2, K3, w.tables), [[403, NOT_AWAITED]]);
    finalised('R3 confirms the decision that waits for them', w.tables, K3, confirm(R3C, K3, w.tables), { from: 'INTERVIEW', by: SUB.recA, confirmedBy: R3 });
    // R3 records on their own candidate: it cannot wait for themselves.
    const own = record(R3C, K3, world());
    waits('R3 records on K3', world(), K3, own, R3, HR);
    refused('R3 confirming their own', own.tables, K3, confirm(R3C, K3, own.tables), [[409, conflict('SAME_PERSON')]]);
    finalised('R1 confirms R3\'s decision', own.tables, K3, confirm(R1, K3, own.tables), { from: 'INTERVIEW', by: R3, confirmedBy: SUB.recA });
  });

  // ---------------------------------------------------------------- AC-7

  test('AC-7 Nothing from the request decides who confirms: forged bodies, queries and headers change nothing; the person is the sign-in\'s user_id, else its sub', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(6 * 60_000);
    const w = record(R1, K1, world());
    const t = w.tables;
    const forged = {
      body: { personId: SUB.hmA, awaiting: hmOf(K1, SUB.hmA), confirmedBy: SUB.hmA, confirmed_by: SUB.hmA, by: SUB.hmA, user_id: SUB.hmA, sub: SUB.hmA },
      query: { personId: SUB.hmA, user_id: SUB.hmA, confirmedBy: SUB.hmA, by: SUB.hmA },
      headers: { 'x-person-id': SUB.hmA, 'X-User-Id': SUB.hmA, 'x-confirmed-by': SUB.hmA, user_id: SUB.hmA },
    };
    refused('R2 confirming with M named in the body, query and headers', t, K1, confirm(R2, K1, t, forged), [[403, NOT_AWAITED]]);
    refused('M2 confirming with M named in the body, query and headers', t, K1, confirm(M2, K1, t, forged), [[403, NOT_AWAITED], [404, undefined]]);
    // M with someone else named: still M.
    const as = confirm(M, K1, t, { body: { personId: 'sub-rec2-a', confirmedBy: 'sub-rec2-a', by: 'sub-rec2-a', awaiting: HR, user_id: 'sub-rec2-a' }, query: { personId: 'sub-rec2-a' }, headers: { 'x-person-id': 'sub-rec2-a' } });
    finalised('M confirming with R2 named in the request', t, K1, as, { from: 'INTERVIEW', by: SUB.recA, confirmedBy: SUB.hmA });
    // A manager whose sign-in carries user_id = M's id while sub is another value is M (callerId reads user_id first).
    const viaUserId: Caller = { ...M, name: 'manager whose user_id is M and whose sub is another value', sub: 'sub-someone-else-a', claims: { user_id: SUB.hmA } };
    finalised('a sign-in whose user_id is M\'s id (sub another value)', t, K1, confirm(viaUserId, K1, t), { from: 'INTERVIEW', by: SUB.recA, confirmedBy: SUB.hmA });
    // A Recruiter whose sub is M's id but whose user_id is another person's is not M: they are that other person.
    const viaSub: Caller = { ...R2, name: 'Recruiter whose sub is M\'s id and whose user_id is another person', sub: SUB.hmA, claims: { user_id: 'tf-legacy-other-person' } };
    refused('a sign-in whose sub is M\'s id but whose user_id is another person', t, K1, confirm(viaSub, K1, t), [[403, NOT_AWAITED]]);
    // A manager whose sub is M's id but whose user_id is another person's is not M either (and not K1's hiring manager at all).
    refused('a manager whose sub is M\'s id but whose user_id is another person', t, K1, confirm({ ...M, claims: { user_id: 'tf-legacy-other-person' } }, K1, t), [[403, undefined], [404, undefined]]);
  });

  // ---------------------------------------------------------------- AC-8

  test('AC-8 Cancel is unchanged: the recorder, the awaited manager and any other Recruiter cancel (200, the stage unchanged); another manager, a panel member and company B are refused with the decision kept', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(5 * 60_000);
    const w = record(R1, K1, world());
    const t = w.tables;
    for (const who of [R1, M, R2, R3C]) {
      const c = cancel(who, K1, t);
      expect.soft(statusOf(c), `${who.name} cancels (${describe(c)})`).toBe(200);
      expect.soft(gone(pendingOf(c.tables, K1)), `${who.name} cancels: the decision is gone`).toBe(true);
      expect.soft(sagaOf(c.tables, K1)?.['currentStage'], `${who.name} cancels: the candidate stays at Interview`).toBe('INTERVIEW');
      expect.soft(eventsOf(c), `${who.name} cancels: no event`).toEqual([]);
    }
    for (const who of [M2, P, MB, RB]) {
      const c = cancel(who, K1, t);
      expect.soft([403, 404], `${who.name} cancelling is refused (${describe(c)})`).toContain(statusOf(c));
      expect.soft(pendingOf(c.tables, K1), `${who.name} cancelling: the decision is kept`).toEqual(pendingOf(t, K1));
      expect.soft(wroteNothing(c), `${who.name} cancelling: nothing written`).toBe(true);
    }
  });

  // ---------------------------------------------------------------- AC-9

  test('AC-9 Company B: record, confirm and cancel on A\'s candidate and A\'s people on B\'s candidate are 404 with nothing written; B\'s own manager still confirms B\'s own decision', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(6 * 60_000);
    const w = record(R1, K1, world());
    const t = withPending(w.tables, KB, pendingBy('sub-someone-b', hmOf(KB, SUB.hmB)));
    for (const who of [RB, MB]) {
      refused(`${who.name} recording on A's K1`, t, K1, record(who, K1, t), [[404, undefined]]);
      refused(`${who.name} confirming A's K1`, t, K1, confirm(who, K1, t), [[404, undefined]]);
      refused(`${who.name} cancelling A's K1`, t, K1, cancel(who, K1, t), [[404, undefined]]);
    }
    const forged = { headers: { 'x-tenant-id': 'ten_bbbbbbbbbbbbbbbbbbbbbbbbbb', tenant_id: 'ten_bbbbbbbbbbbbbbbbbbbbbbbbbb' }, query: { tenant_id: 'ten_bbbbbbbbbbbbbbbbbbbbbbbbbb', companyId: 'ten_bbbbbbbbbbbbbbbbbbbbbbbbbb' } };
    for (const who of [R1, R2, M]) {
      refused(`${who.name} recording on B's candidate`, t, KB, record(who, KB, t), [[404, undefined]]);
      refused(`${who.name} confirming B's candidate`, t, KB, confirm(who, KB, t, forged), [[404, undefined]]);
      refused(`${who.name} cancelling B's candidate`, t, KB, cancel(who, KB, t, forged), [[404, undefined]]);
    }
    // Controls: B's own rules work in B, so the refusals above are the company check and not a missing setting.
    refused('B\'s Recruiter confirming B\'s decision that waits for B\'s manager', t, KB, confirm(RB, KB, t), [[403, NOT_AWAITED]]);
    finalised('B\'s manager confirming B\'s own decision', t, KB, confirm(MB, KB, t), { from: 'INTERVIEW', by: 'sub-someone-b', confirmedBy: SUB.hmB });
  });

  // ---------------------------------------------------------------- AC-10

  test('AC-10 Code: no person or company read from a request value; recruitment-access.mjs not changed; no model client', async ({}, testInfo) => {
    once(testInfo.project.name);
    const FILE = join(LAMBDA, 'shared', 'recruitment-actions', 'record-not-hired.mjs');
    const text = readFileSync(FILE, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
    const fromRequest = [...text.matchAll(/\b(body|query|queryStringParameters|pathParameters|headers)\b\s*(?:\?\.|\.|\[\s*['"`])\s*(person\w*|tenant\w*|company\w*|user_?[iI]d|sub|confirmed\w*|awaiting|by)\b/g)].map((m) => m[0]);
    expect.soft(fromRequest, 'record-not-hired.mjs reads no person, company or awaiting value from a body, query, path or header').toEqual([]);
    expect.soft(/ctx\.personId/.test(text) && /ctx\.tenantId/.test(text), 'the person and the company are ctx.personId and ctx.tenantId (the sign-in)').toBe(true);
    expect.soft(/bedrock|anthropic|openai|InvokeModel|Converse/i.test(text), 'record-not-hired.mjs names no model client').toBe(false);

    // A change that carries this card's tests (T-297.5).
    const git = (...a: string[]) => execFileSync('git', a, { cwd: REPO, encoding: 'utf8' }).trim();
    let base = '';
    for (const ref of ['origin/develop', 'develop']) { try { base = git('merge-base', 'HEAD', ref); break; } catch { /* next */ } }
    if (!base && process.env['GITHUB_ACTIONS'] === 'true') {
      try { git('rev-parse', '--verify', '-q', 'HEAD^1'); } catch { git('fetch', '--no-tags', '--quiet', '--depth=2', 'origin', process.env['GITHUB_SHA'] ?? git('rev-parse', 'HEAD')); }
      try { base = git('rev-parse', 'HEAD^1'); } catch { /* stays empty */ }
    }
    expect(base, 'develop is known (git merge-base HEAD origin/develop)').not.toBe('');
    const changedFiles = git('diff', '--name-only', '--no-renames', base, 'HEAD', '--', '.').split('\n').filter(Boolean);
    const OWN = /^pepla-web\/e2e\/acceptance\/(nh-297(-screen)?\.spec\.ts|cards\/nh-297\.md|support\/nh-297\/)/;
    if (changedFiles.some((f) => OWN.test(f))) {
      expect.soft(changedFiles.filter((f) => f === 'lambda/shared/recruitment-access.mjs'), 'lambda/shared/recruitment-access.mjs is not changed (D-297.6)').toEqual([]);
      expect.soft(changedFiles.filter((f) => /^(infra|talent-flow-infra|bootstrap)\//.test(f)), 'no Terraform or IAM file is changed (no AWS change on this card)').toEqual([]);
      const added = changedFiles.filter((f) => /\.(m?js|cjs|ts|py)$/.test(f) && !OWN.test(f)).flatMap((f) => git('diff', '-U0', base, 'HEAD', '--', f).split('\n').filter((l) => l.startsWith('+') && !l.startsWith('+++')));
      expect.soft(added.filter((l) => /bedrock|anthropic|openai|client-bedrock|InvokeModel|Converse/i.test(l)), 'no added line names a model client').toEqual([]);
    }
  });
});
