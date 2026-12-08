import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Locator, Page, TestInfo } from '@playwright/test';
import { ON_DEV, avatarButton, test as serverTest, type SignInPage } from './support/fixtures';
import type { CognitoFake } from './support/cognito-fake';
import type { ModulesFake } from './support/mod-02/modules-fake';
import { REPO } from './support/rec-14/lambda-harness';
import { checker, readDoc } from './support/rec-14/schema';
import { baseCommit, textAt } from './support/rec-06.2/terraform';
import { runSeed } from './support/rec-06.2/seed';
import {
  H, K, P, ROUTE, TABLE, W, act, busOf, changed, describe as say, guestVoter, ivOf, read, sqsOf, statusOf, token, voteBody,
  voteRow, oldVoteRow, votesOf, withChange, withIv, withRows, world, bodyOf as answerOf, IDEM_TABLE, type Req, type Run, type Tables,
} from './support/int-01/world';
import {
  K4, P as P4, SECRET, W as W4, act as act4, book as book4, byTemplate, ivRow as ivRow4, world as world4, type Run as Run4,
} from './support/int-04/world';
import { WHO, enter, iso, quiet, type HireFake, type Who } from './support/rec-ui/harness';
import { personHeader, type RecordFake } from './support/rec-ui-02/record';
import type { EventsFake } from './support/rec-ui-02/notes';
import { IW, canOf, guest, inApp, interviewsDrawn, iv, person, readChosen, readRows, rowsOf, voted, type InterviewsFake, type Iv } from './support/int-ui/interviews';
import { bookedIv, rescheduleButton, wordsIn, type ScheduleFake } from './support/int-ui/schedule';
import {
  CW, REASONS, actionButton, allowedWords, anyDialog, dangerOf, dialogOf, expect, isOff, isPhone, lineOf, main, mainButtonOf, menuOf,
  moreActions, noteOf, openAction, reasonOf, reasonsIn, secondaryOf, test, type Action, type CloseFake,
} from './support/int-ui/close';

/**
 * NH-290 step A · INT-UI-03 leftovers: the interview close route's later steps (Jira NH-290, epic NH-223, amber, standard lane).
 * Lock acceptance-lock/nh-290, with child lock acceptance-lock/int-01.5 (int-01.spec.ts: did not happen with feedback is 409 HAS_FEEDBACK)
 * in the same commit. Spec: /mnt/project-files/onboarding-cards/specs/NH-290.md (rules A1 to A6, AC-A1 to AC-A7, decisions D-290.1 to
 * D-290.13), checked in two rounds (specs/NH-290-spec-check-1.md and -2.md). Where the spec is silent, cards/nh-290.md says what these
 * tests take (T-290.1 up). Step B (help pictures, lock nh-290-help) is not here.
 *
 * Server tests (AC-A1, AC-A2) run the real lambda/scheduleInterview against INT-01's fake AWS (support/int-01/world.ts) at INT-01's
 * clock (23 Nov 2026 12:00 UTC); the email line of AC-A2 runs it against INT-04's world (support/int-04/world.ts), where the email step
 * has its settings. AC-A3 reads api/openapi.yaml, the Lambda's key lists and the generated types. AC-A5 reads scripts/ci/seed-dev.py and
 * runs its seed_int_ui03 against REC-06.2's in-memory DynamoDB (support/rec-06.2/fake-boto3). These run once, at 1280.
 * Page tests (AC-A4, AC-A6, AC-A7) use INT-UI-03's fakes (support/int-ui/close.ts) unchanged, at 1280 and 390, page time 19 Nov 2026
 * 10:00 in Johannesburg. A 409 HAS_FEEDBACK is the close fake's `refuse()`, since the locked fake answers as the server did before this card.
 *
 * Expected red before the build: AC-A1 to AC-A5. Green on develop and on the build: AC-A6 and AC-A7 (the five INT-UI-03 lock-check
 * leftovers, each proved by a planted fault in the kit). No test here runs on pepla-dev (D-290.7). No test calls Bedrock or any paid AI.
 */

// ================================================================ server helpers (INT-01's, re-stated: they are not exported)

const once = (testInfo: TestInfo) => {
  serverTest.skip(ON_DEV, 'No-backend run only: it runs the code against a fake AWS or reads files.');
  serverTest.skip(testInfo.project.name !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
};
const REASON: Record<number, string> = { 400: 'Bad request', 409: 'Conflict' };
const EVENT_SOURCE = 'talent-flow.interviews';
const ivNo = (n: number) => `1a7e2900-0000-4000-8000-${String(n).padStart(12, '0')}`;
const FUT = H(24);
const PAST = H(-1);
const zoned = (iso8601: string) => new Date(Date.parse(iso8601) + 2 * 3_600_000).toISOString().replace(/\.\d{3}Z$/, '+02:00');
const CANCEL = (reason = 'CANDIDATE_ASKED', o: Record<string, unknown> = {}) => ({ action: 'cancel', reason, ...o });
const DNH = (reason = 'CANDIDATE_DID_NOT_COME', o: Record<string, unknown> = {}) => ({ action: 'did_not_happen', reason, ...o });
const DONE = (reason = 'FEEDBACK_GIVEN_ANOTHER_WAY', o: Record<string, unknown> = {}) => ({ action: 'complete', reason, ...o });
const RES = (o: Record<string, unknown> = {}) => ({ action: 'reschedule', ...o });
type Close = 'cancel' | 'did_not_happen' | 'complete';
const BODY: Record<Close, (reason?: string, o?: Record<string, unknown>) => Record<string, unknown>> = { cancel: CANCEL, did_not_happen: DNH, complete: DONE };
/** A non-Other reason of each action. */
const PLAIN_REASON: Record<Close, string> = { cancel: 'PANEL_NOT_AVAILABLE', did_not_happen: 'INTERVIEWER_DID_NOT_COME', complete: 'PANEL_MEMBER_CANNOT_GIVE_FEEDBACK' };
/** The interview each action is allowed on: cancel before the start, the other two after it. */
const atFor = (a: Close) => (a === 'cancel' ? FUT : PAST);

/** One world with these interviews (each with its guest link when it has a guest). */
const w = (...ivs: Parameters<typeof withIv>[1][]) => ivs.reduce<Tables>((t, x) => withIv(t, x), world());
/** A new-format vote from a panel person (or the guest) on an interview, and the row's count. */
const withVote = (t: Tables, cand: string, id: string, voter: string) =>
  withChange(withRows(t, [voteRow(cand, id, voter)]), `CANDIDATE#${cand}`, `INTERVIEW#${id}`, { votesSubmitted: 1 });

function refused(r: Run, status: number, code: string, field: string | undefined, label: string) {
  expect.soft(statusOf(r), `${label}: ${status} ${code}${field ? ` ${field}` : ''} (got ${say(r)})`).toBe(status);
  expect.soft(answerOf(r), `${label}: the body is { error, code${field ? ', field' : ''} } exactly`).toEqual({ error: REASON[status], code, ...(field ? { field } : {}) });
}
/** Nothing in any table changed (the request-key table left out), nothing on the bus, nothing queued (no email). */
function nothing(before: Tables, r: Run, label: string) {
  expect.soft(changed(before, r.tables), `${label}: nothing written`).toEqual([]);
  expect.soft(busOf(r).map((e: any) => e.detailType), `${label}: nothing sent on the bus`).toEqual([]);
  expect.soft(sqsOf(r).length, `${label}: nothing queued (no email)`).toBe(0);
}
const ok = (r: Run, status: number, label: string) => { expect.soft(statusOf(r), `${label}: ${status} (got ${say(r)})`).toBe(status); return answerOf(r) as any; };
const ivEvents = (r: { calls: any[] }) => busOf(r).filter((e: any) => e.source === EVENT_SOURCE);
const canOfRead = (r: Run, id: string) => ((answerOf(r)?.interviews ?? []) as any[]).find((x) => x?.id === id)?.can;
/** The same world, with the request-key table of an earlier run (so a second call with the same key sees what the first left). */
const withKeysOf = (t: Tables, r: Run): Tables => ({ ...structuredClone(t), [IDEM_TABLE]: structuredClone(r.tables[IDEM_TABLE] ?? []) });

// ================================================================ AC-A1 G-1

serverTest.describe('NH-290 step A · the close route (server)', () => {
  serverTest('AC-A1 G-1 Did not happen on a booked, started interview with a new-format vote from a panel person or the guest is 409 HAS_FEEDBACK with nothing written, no event, no email and the key released; before the start and on a closed interview it stays 409 NOT_ALLOWED_NOW (also with a vote); with no feedback (or only an old-format vote) 200', async ({}, testInfo) => {
    once(testInfo);
    const G = token(290);
    const base = w({ id: ivNo(1), cand: K.book, at: PAST, guest: G });
    for (const [label, voter] of [['a panel person', P.p1], ['the guest', guestVoter(G)]] as [string, string][]) {
      const t = withVote(base, K.book, ivNo(1), voter);
      const key = `nh290-key-${label.replace(/\W/g, '')}`;
      const r = act(W.recruiter, K.book, ivNo(1), DNH(), t, { key });
      refused(r, 409, 'HAS_FEEDBACK', undefined, `feedback from ${label}`);
      nothing(t, r, `feedback from ${label}`);
      // The key is released: the same key on the same interview, now without the vote, is judged again (200), not answered from a kept key.
      const again = act(W.recruiter, K.book, ivNo(1), DNH(), withKeysOf(base, r), { key });
      expect.soft(statusOf(again), `feedback from ${label}: the same key is judged again after the refusal (got ${say(again)})`).toBe(200);
      expect.soft(ivOf(again.tables, K.book, ivNo(1))?.['status'], `feedback from ${label}: the second try did it`).toBe('DID_NOT_HAPPEN');
    }
    // Before the start: NOT_ALLOWED_NOW, also when a vote row is there.
    const early = w({ id: ivNo(2), cand: K.book, at: FUT });
    for (const [label, t] of [['before the start', early], ['before the start, with a vote row', withVote(early, K.book, ivNo(2), P.p1)]] as [string, Tables][]) {
      const r = act(W.recruiter, K.book, ivNo(2), DNH(), t);
      refused(r, 409, 'NOT_ALLOWED_NOW', undefined, label);
      nothing(t, r, label);
    }
    // A closed interview (each closed status), with a vote: NOT_ALLOWED_NOW.
    for (const status of ['CANCELLED', 'COMPLETED', 'DID_NOT_HAPPEN']) {
      const t = withVote(w({ id: ivNo(3), cand: K.book, at: PAST, status }), K.book, ivNo(3), P.p1);
      const r = act(W.recruiter, K.book, ivNo(3), DNH(), t);
      refused(r, 409, 'NOT_ALLOWED_NOW', undefined, `${status} with a vote`);
      nothing(t, r, `${status} with a vote`);
      const bare = w({ id: ivNo(3), cand: K.book, at: PAST, status });
      refused(act(W.recruiter, K.book, ivNo(3), DNH(), bare), 409, 'NOT_ALLOWED_NOW', undefined, `${status} with no vote`);
    }
    // No feedback: 200 as today; an old-format vote is not feedback (hasFeedback is unchanged).
    const free = w({ id: ivNo(4), cand: K.book, at: PAST });
    const r0 = act(W.recruiter, K.book, ivNo(4), DNH(), free);
    ok(r0, 200, 'no feedback');
    expect.soft(ivEvents(r0).map((e: any) => e.detailType), 'no feedback: the event').toEqual(['INTERVIEW_DID_NOT_HAPPEN']);
    const old = withRows(free, [oldVoteRow(K.book, ivNo(4), P.p1)]);
    ok(act(W.recruiter, K.book, ivNo(4), DNH(), old), 200, 'only an old-format vote');
  });

  serverTest('AC-A1 G-1 The race of AC-27 (b1): a vote lands between did not happen\'s read and its write: did not happen is 409 HAS_FEEDBACK, the vote stays, the interview stays SCHEDULED, no event (the second refusal point)', async ({}, testInfo) => {
    once(testInfo);
    const t = w({ id: ivNo(5), cand: K.book, at: PAST, guest: token(291) });
    const voteReq: Req = { route: ROUTE.vote, who: W.p1, path: { id: ivNo(5) }, body: voteBody() };
    const b = act(W.recruiter, K.book, ivNo(5), DNH(), t, { race: { when: 'before', match: `INTERVIEW#${ivNo(5)}`, table: TABLE.state, second: voteReq } });
    refused(b, 409, 'HAS_FEEDBACK', undefined, 'did not happen after the vote won');
    const row = ivOf(b.tables, K.book, ivNo(5));
    expect.soft([row?.['status'], row?.['closed_reason'], votesOf(b.tables, K.book, ivNo(5)).length, ivEvents(b).length], 'SCHEDULED, no close reason, the vote kept, no event').toEqual(['SCHEDULED', undefined, 1, 0]);
    expect.soft(sqsOf(b).length, 'nothing queued').toBe(0);
  });

  serverTest('AC-A1 G-1 Nothing else moves: cancel and mark as done keep their refusals (NOT_CANCELLABLE, NOT_ALLOWED_NOW) with a vote, reschedule keeps HAS_FEEDBACK, and can.did_not_happen in the read is false with feedback, true without it after the start, false before it', async ({}, testInfo) => {
    once(testInfo);
    const started = withVote(w({ id: ivNo(6), cand: K.book, at: PAST }), K.book, ivNo(6), P.p1);
    refused(act(W.recruiter, K.book, ivNo(6), CANCEL(), started), 409, 'NOT_CANCELLABLE', undefined, 'cancel after the start, with a vote');
    for (const status of ['CANCELLED', 'COMPLETED', 'DID_NOT_HAPPEN']) {
      const closed = withVote(w({ id: ivNo(7), cand: K.book, at: PAST, status }), K.book, ivNo(7), P.p1);
      refused(act(W.recruiter, K.book, ivNo(7), CANCEL(), closed), 409, 'NOT_CANCELLABLE', undefined, `cancel on ${status}, with a vote`);
      refused(act(W.recruiter, K.book, ivNo(7), DONE(), closed), 409, 'NOT_ALLOWED_NOW', undefined, `mark as done on ${status}, with a vote`);
    }
    const early = withVote(w({ id: ivNo(8), cand: K.book, at: FUT }), K.book, ivNo(8), P.p1);
    refused(act(W.recruiter, K.book, ivNo(8), DONE(), early), 409, 'NOT_ALLOWED_NOW', undefined, 'mark as done before the start, with a vote row');
    refused(act(W.recruiter, K.book, ivNo(8), RES({ at: zoned(H(72)) }), early), 409, 'HAS_FEEDBACK', undefined, 'reschedule with a vote');
    ok(act(W.recruiter, K.book, ivNo(6), DONE(), started), 200, 'mark as done after the start, with a vote');
    // The read's can.did_not_happen.
    const rd = (t: Tables, id: string) => { const r = read(W.recruiter, K.book, t); ok(r, 200, 'the read'); return canOfRead(r, id)?.did_not_happen; };
    expect.soft(rd(started, ivNo(6)), 'can.did_not_happen with feedback').toBe(false);
    expect.soft(rd(w({ id: ivNo(9), cand: K.book, at: PAST }), ivNo(9)), 'can.did_not_happen after the start, no feedback').toBe(true);
    expect.soft(rd(w({ id: ivNo(9), cand: K.book, at: FUT }), ivNo(9)), 'can.did_not_happen before the start').toBe(false);
  });

  // ================================================================ AC-A2 G-3

  serverTest('AC-A2 G-3 For each close action the reason text is trimmed (JavaScript trim) before it is judged and stored: outer spaces, tabs and line breaks go, the inside is kept byte for byte; 500 characters plus outer spaces is 200 with the 500 stored; 501 after trimming is 400; spaces only is 400 INVALID_FIELD reason_note with Other and with any other reason, writing nothing; a note that is not a string is 400', async ({}, testInfo) => {
    once(testInfo);
    const L500 = `Room ${'x'.repeat(489)} flood`;
    expect(L500.length).toBe(500);
    const L501 = `${L500}d`;
    for (const a of ['cancel', 'did_not_happen', 'complete'] as Close[]) {
      const id = ivNo(10);
      const t = w({ id, cand: K.book, at: atFor(a) });
      const stored = (r: Run) => ivOf(r.tables, K.book, id)?.['closed_note'];
      const cases: Array<[string, Record<string, unknown>, string]> = [
        ['Other, outer spaces', BODY[a]('OTHER', { reason_note: '  Room flooded  ' }), 'Room flooded'],
        ['Other, outer tab and line break', BODY[a]('OTHER', { reason_note: '\t Room flooded \n' }), 'Room flooded'],
        ['another reason, outer spaces', BODY[a](PLAIN_REASON[a], { reason_note: '  Late start  ' }), 'Late start'],
        ['Other, 500 characters plus outer spaces', BODY[a]('OTHER', { reason_note: `   ${L500}   ` }), L500],
        ['Other, no outer spaces (kept byte for byte)', BODY[a]('OTHER', { reason_note: 'Room  flooded,\tsee  notes' }), 'Room  flooded,\tsee  notes'],
      ];
      for (const [label, body, want] of cases) {
        const r = act(W.recruiter, K.book, id, body, t);
        ok(r, 200, `${a}: ${label}`);
        expect.soft(stored(r), `${a}: ${label}: closed_note stored`).toBe(want);
      }
      const bad: Array<[string, Record<string, unknown>]> = [
        ['Other, spaces only', BODY[a]('OTHER', { reason_note: '   ' })],
        ['Other, a tab and a line break only', BODY[a]('OTHER', { reason_note: '\t\n' })],
        ['another reason, spaces only', BODY[a](PLAIN_REASON[a], { reason_note: '    ' })],
        ['Other, 501 characters after trimming', BODY[a]('OTHER', { reason_note: `  ${L501}  ` })],
        ['Other, 501 characters', BODY[a]('OTHER', { reason_note: L501 })],
        ['Other, a number', BODY[a]('OTHER', { reason_note: 12345 })],
        ['Other, an empty string', BODY[a]('OTHER', { reason_note: '' })],
      ];
      for (const [label, body] of bad) {
        const r = act(W.recruiter, K.book, id, body, t);
        refused(r, 400, 'INVALID_FIELD', 'reason_note', `${a}: ${label}`);
        nothing(t, r, `${a}: ${label}`);
      }
    }
  });

  serverTest('AC-A2 G-3 Reschedule\'s reason_note is not touched (D-290.3): "  x  " is stored as reschedule_note exactly as sent', async ({}, testInfo) => {
    once(testInfo);
    const t = w({ id: ivNo(11), cand: K.book, at: FUT });
    const r = act(W.recruiter, K.book, ivNo(11), RES({ at: zoned(H(72)), reason_note: '  x  ' }), t);
    ok(r, 200, 'reschedule with outer spaces in the note');
    expect.soft(ivOf(r.tables, K.book, ivNo(11))?.['reschedule_note'], 'stored as sent').toBe('  x  ');
  });

  serverTest('AC-A2 G-3 The cancel email to the panel (E5P) carries the trimmed Other text: "Reason: Room flooded" with no outer spaces, and the row stores "Room flooded"', async ({}, testInfo) => {
    once(testInfo);
    const t = world4();
    const b = book4(W4.recruiter, K4.book, { type: 'TECHNICAL', at: '2026-12-03T07:30:00.000Z', length_minutes: 75, where: 'IN_PERSON', place: SECRET.place, panel: [P4.p1, P4.p2] }, t);
    const id = String((answerOf(b as unknown as Run) as any)?.interview_id ?? '');
    expect(statusOf(b as unknown as Run), `the booking (${say(b as unknown as Run)})`).toBe(201);
    const cn: Run4 = act4(W4.recruiter, K4.book, id, { action: 'cancel', reason: 'OTHER', reason_note: '  Room flooded  ' }, b.tables);
    expect(statusOf(cn as unknown as Run), `the cancel (${say(cn as unknown as Run)})`).toBe(200);
    expect.soft(ivRow4(cn.tables, K4.book, id)?.['closed_note'], 'closed_note').toBe('Room flooded');
    const panel = byTemplate(cn, 'E5P');
    expect.soft(panel.length, 'an E5P to each of the two panel people').toBe(2);
    for (const m of panel) {
      const lines = String(m.text ?? '').split('\n');
      expect.soft(lines.filter((l) => l.startsWith('Reason:')), `${m.recipientEmail}: the reason line`).toEqual(['Reason: Room flooded']);
      expect.soft(String(m.html ?? ''), `${m.recipientEmail}: the html never holds the untrimmed text`).not.toContain('  Room flooded');
    }
  });

  // ================================================================ AC-A3 G-4

  serverTest('AC-A3 G-4 api/openapi.yaml: the PATCH has a required JSON requestBody, one closed object with action required, describing every key scheduleInterview accepts for the four actions and no other, with the enums and limits of rule A3 and a description naming each action; it accepts the bodies the server accepts and refuses the ones it refuses', async ({}, testInfo) => {
    once(testInfo);
    const doc = readDoc();
    const op = doc.paths?.['/v1/candidates/{id}/interviews/{interviewId}']?.patch;
    expect(op, 'the PATCH is still in the file').toBeTruthy();
    expect(op?.requestBody?.required, 'the request body is required').toBe(true);
    const s = op?.requestBody?.content?.['application/json']?.schema;
    expect(s, 'an application/json schema').toBeTruthy();
    expect.soft(s?.type, 'an object').toBe('object');
    expect.soft(s?.additionalProperties, 'closed: additionalProperties false').toBe(false);
    expect.soft(s?.required, 'only action is required').toEqual(['action']);
    // The keys and enums come from the Lambda itself, read now, so a later card that changes both stays green.
    const server = serverLists();
    const actions = Object.keys(server.actionKeys).sort();
    expect(actions, 'control: the four actions read from int01.mjs').toEqual(['cancel', 'complete', 'did_not_happen', 'reschedule']);
    const accepted = [...new Set(Object.values(server.actionKeys).flat())].sort();
    expect(accepted, 'control: the keys read from int01.mjs').toEqual(expect.arrayContaining(['action', 'at', 'guest_email', 'length_minutes', 'panel', 'place', 'reason', 'reason_note', 'video_link', 'where']));
    expect.soft(Object.keys(s?.properties ?? {}).sort(), 'every key the server accepts is described, and no other').toEqual(accepted);
    const p = s?.properties ?? {};
    expect.soft([...(p.action?.enum ?? [])].sort(), 'action: the four actions').toEqual(actions);
    const reasons = [...new Set(server.reasons.flat())].sort();
    expect(reasons, 'control: eight distinct close reasons').toHaveLength(8);
    expect.soft([...(p.reason?.enum ?? [])].sort(), 'reason: exactly the eight distinct reasons, OTHER once').toEqual(reasons);
    expect.soft((p.reason?.enum ?? []).length, 'reason: no duplicates').toBe(reasons.length);
    expect.soft([p.reason_note?.type, p.reason_note?.minLength, p.reason_note?.maxLength], 'reason_note: a string of 1 to 500').toEqual(['string', 1, 500]);
    expect.soft(p.at?.type, 'at: a string').toBe('string');
    expect.soft(p.length_minutes?.type, 'length_minutes: an integer').toBe('integer');
    expect.soft([...(p.where?.enum ?? [])].sort(), 'where: IN_PERSON or ONLINE').toEqual(['IN_PERSON', 'ONLINE']);
    expect.soft([p.place?.type, p.video_link?.type], 'place and video_link: strings').toEqual(['string', 'string']);
    expect.soft([p.panel?.type, p.panel?.items?.type, p.panel?.minItems], 'panel: an array of strings, at least one').toEqual(['array', 'string', 1]);
    expect.soft(p.guest_email?.type, 'guest_email: a string').toBe('string');
    const desc = String(s?.description ?? op?.requestBody?.description ?? '');
    for (const a of actions) expect.soft(desc, `the description names ${a}`).toContain(a);
    // What the schema lets through, judged by the same validator the answer checks use.
    const c = checker(doc);
    const good: Array<[string, unknown]> = [
      ['cancel', { action: 'cancel', reason: 'CANDIDATE_ASKED' }],
      ['cancel with Other', { action: 'cancel', reason: 'OTHER', reason_note: 'Room flooded' }],
      ['did not happen', { action: 'did_not_happen', reason: 'INTERVIEWER_DID_NOT_COME', reason_note: 'Train late' }],
      ['mark as done', { action: 'complete', reason: 'PANEL_MEMBER_CANNOT_GIVE_FEEDBACK' }],
      ['reschedule, every key', { action: 'reschedule', at: '2026-12-01T10:00:00+02:00', length_minutes: 45, where: 'ONLINE', place: 'Room 4', video_link: 'https://meet.example/x', panel: ['p1'], guest_email: 'guest@example.org', reason_note: 'Moved' }],
      ['reschedule, guest removed', { action: 'reschedule', guest_email: null }],
    ];
    for (const [label, body] of good) expect.soft(c.check(s, body), `accepted: ${label}`).toEqual([]);
    const badBodies: Array<[string, unknown]> = [
      ['no action', { reason: 'CANDIDATE_ASKED' }], ['an unknown action', { action: 'delete' }], ['an unknown reason', { action: 'cancel', reason: 'BORED' }],
      ['an extra key', { action: 'cancel', reason: 'CANDIDATE_ASKED', company: 'ten_x' }], ['type (refused on reschedule)', { action: 'reschedule', type: 'FINAL' }],
      ['an empty note', { action: 'cancel', reason: 'OTHER', reason_note: '' }], ['a 501-character note', { action: 'cancel', reason: 'OTHER', reason_note: 'x'.repeat(501) }],
      ['an empty panel', { action: 'reschedule', panel: [] }], ['where PHONE', { action: 'reschedule', where: 'PHONE' }], ['length as text', { action: 'reschedule', length_minutes: '45' }],
      ['not an object', ['cancel']],
    ];
    for (const [label, body] of badBodies) expect.soft(c.check(s, body).length, `refused: ${label}`).toBeGreaterThan(0);
  });

  serverTest('AC-A3 G-4 Nothing else in api/openapi.yaml changes (judged on this change: every other path, operation part and component equals the base\'s, as parsed YAML), the routes still match the file, and the committed openapi.d.ts is exactly what npm run api:types makes from it', async ({}, testInfo) => {
    once(testInfo);
    const PATH = '/v1/candidates/{id}/interviews/{interviewId}';
    const yaml = require('js-yaml');
    const now = yaml.load(readFileSync(join(REPO, 'api', 'openapi.yaml'), 'utf8'));
    const was = yaml.load(textAt(baseCommit(), 'api/openapi.yaml') ?? '{}');
    // Only the change that adds the request body is judged here (T-290.4): after it lands, the base has it too and a later card may change the file.
    if (!was?.paths?.[PATH]?.patch?.requestBody) {
      const strip = (d: any) => { const x = structuredClone(d); delete x?.paths?.[PATH]?.patch?.requestBody; return x; };
      expect.soft(JSON.stringify(strip(now)), 'apart from the one requestBody, the file is the base\'s').toBe(JSON.stringify(strip(was)));
    }
    const routes = runNode([join(REPO, 'scripts', 'ci', 'routes-match-openapi.mjs')], REPO);
    expect.soft(routes.code, `scripts/ci/routes-match-openapi.mjs passes (${routes.out.slice(-400)})`).toBe(0);
    const dir = mkdtempSync(join(tmpdir(), 'nh-290-types-'));
    try {
      const out = join(dir, 'openapi.d.ts');
      const gen = runNode([join(REPO, 'pepla-web', 'node_modules', 'openapi-typescript', 'bin', 'cli.js'), '../api/openapi.yaml', '-o', out], join(REPO, 'pepla-web'));
      expect(gen.code, `openapi-typescript ran (${gen.out.slice(-400)})`).toBe(0);
      const committed = readFileSync(join(REPO, 'pepla-web', 'src', 'app', 'core', 'api', 'openapi.d.ts'), 'utf8');
      expect.soft(committed === readFileSync(out, 'utf8'), 'the committed openapi.d.ts equals npm run api:types').toBe(true);
      const opText = committed.slice(committed.indexOf('PATCH_v1_candidates_id_interviews_interviewId: {'));
      const block = opText.slice(0, opText.indexOf('\n    };\n') + 1 || 4000);
      expect.soft(block, 'the generated PATCH has a request body with the close reasons').toMatch(/requestBody:\s*\{[\s\S]*"application\/json":[\s\S]*did_not_happen[\s\S]*PANEL_MEMBER_CANNOT_GIVE_FEEDBACK/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // ================================================================ AC-A5 the dev seed

  serverTest('AC-A5 Seed (text, judged on this change): seed_int_ui03 gives each SAGA row an email on the blackhole domain and deletes its cancel interview\'s E5P guard rows by exact key with delete_item, scans nothing and writes no PANEL_CONFIG row; every other seed function (seed_int04 included) is the base\'s byte for byte', async ({}, testInfo) => {
    once(testInfo);
    const src = readFileSync(join(REPO, 'scripts', 'ci', 'seed-dev.py'), 'utf8');
    const body = fnOf(src, 'seed_int_ui03');
    expect(body, 'seed-dev.py still has seed_int_ui03').not.toBe('');
    expect.soft(body, 'it writes an email on the SAGA row').toMatch(/"email"\s*:\s*\{\s*"S"/);
    expect.soft(body, 'on the blackhole domain (MAIL_DOMAIN)').toMatch(/MAIL_DOMAIN|blackhole\.postmarkapp\.com/);
    expect.soft(body, 'it deletes from talent-flow-notifications').toMatch(/talent-flow-notifications/);
    expect.soft(body, 'the guard rows by their key (INTERVIEW_EMAIL#...E5P...)').toMatch(/INTERVIEW_EMAIL#/);
    expect.soft(/\bscan\b|"scan"|'scan'|\bScan\b/.test(body), 'it scans nothing').toBe(false);
    expect.soft(body, 'it writes no PANEL_CONFIG row of its own').not.toMatch(/PANEL_CONFIG/);
    const was = textAt(baseCommit(), 'scripts/ci/seed-dev.py') ?? '';
    // Judged only on the change that edits seed_int_ui03 (T-290.4), so a later card that changes another seed function is not judged here.
    if (fnOf(was, 'seed_int_ui03') !== body) {
      const names = [...new Set([...fnNames(src), ...fnNames(was)])].filter((n) => n !== 'seed_int_ui03');
      expect.soft(names, 'control: seed_int04 is among the functions compared').toContain('seed_int04');
      const moved = names.filter((n) => fnOf(src, n) !== fnOf(was, n));
      expect.soft(moved, 'no other function of seed-dev.py changed').toEqual([]);
      const outside = (s: string) => s.split(/\n(?=def |[^\s#])/).filter((x) => !x.startsWith('def ')).join('\n');
      expect.soft(outside(src) === outside(was), 'nothing outside the functions changed (constants and main)').toBe(true);
    }
  });

  serverTest('AC-A5 Seed, run for real against an in-memory DynamoDB: each width\'s candidate gets a distinct blackhole email that the email step\'s pattern accepts, the cancel interview\'s E5P guard row of the panel login (sequence 2) is deleted by its exact key, no other notification row is touched, no scan, and no config row is written', async ({}, testInfo) => {
    once(testInfo);
    const ids = JSON.parse(readFileSync(join(__dirname, 'support', 'int-ui', 'dev-ids-03.json'), 'utf8')) as Record<string, { candidate: string; cancel: { id: string }; done: { id: string } }>;
    const TEN = 'ten_nh290aaaaaaaaaaaaaaaaaaaaa';
    const PANEL = 'sub-nh290-panel-login';
    const HR = 'sub-nh290-hr-login';
    const S = (v: string) => ({ S: v });
    const guard = (iv: string, seq: number, tpl: string, who: string) => ({ PK: S(`INTERVIEW_EMAIL#${iv}#${seq}#${tpl}#${who}`), SK: S('EMAIL'), status: S('SENT') });
    const other = { PK: S('INTERVIEW_EMAIL#iv-someone-else#2#E5P#sub-x'), SK: S('EMAIL'), status: S('SENT') };
    const notifications = [...Object.values(ids).map((x) => guard(x.cancel.id, 2, 'E5P', PANEL)), other];
    const run = runSeed({ 'talent-flow-state': [], 'talent-flow-notifications': notifications } as never, 'seed_int_ui03', [TEN, PANEL, HR]);
    expect(run.code, `seed_int_ui03 ran (${run.stderr.slice(-600)})`).toBe(0);
    const sagas = (run.tables['talent-flow-state'] ?? []).filter((r: any) => r['SK']?.S === 'SAGA');
    expect(sagas.length, 'one SAGA row per width').toBe(Object.keys(ids).length);
    const emails = sagas.map((r: any) => r['email']?.S as string | undefined);
    for (const e of emails) {
      expect.soft(e, 'an email on the blackhole domain').toMatch(/^[^@\s,;<>]+@blackhole\.postmarkapp\.com$/);
      expect.soft(e && !/^pepla-e2e-/.test(e), `${e}: not a dev sign-in address`).toBe(true);
    }
    expect.soft(new Set(emails).size, 'one email per candidate').toBe(emails.length);
    const dels = run.calls.filter((c) => c.op === 'DeleteItem' && c.params?.['TableName'] === 'talent-flow-notifications');
    const keys = dels.map((c) => `${c.params?.['Key']?.PK?.S}|${c.params?.['Key']?.SK?.S}`);
    for (const x of Object.values(ids)) expect.soft(keys, `${x.cancel.id}: its E5P guard row (sequence 2, the panel login) is deleted by key`).toContain(`INTERVIEW_EMAIL#${x.cancel.id}#2#E5P#${PANEL}|EMAIL`);
    const mine = new Set(Object.values(ids).map((x) => x.cancel.id));
    expect.soft(keys.filter((k) => !/^INTERVIEW_EMAIL#([^#]+)#\d+#E5P#/.test(k) || !mine.has(/^INTERVIEW_EMAIL#([^#]+)#/.exec(k)![1]!) || !k.endsWith('|EMAIL')), 'every notification delete is an E5P guard row of this seed\'s cancel interviews').toEqual([]);
    expect.soft(dels.filter((c) => Object.keys(c.params?.['Key'] ?? {}).sort().join() !== 'PK,SK'), 'each by its exact key (PK and SK)').toEqual([]);
    expect.soft(run.calls.filter((c) => /^(Scan|BatchWriteItem|TransactWriteItems)$/.test(c.op)).map((c) => `${c.op} ${c.params?.['TableName']}`), 'no scan, batch or transaction').toEqual([]);
    expect.soft(run.calls.filter((c) => c.op === 'Query' && c.params?.['TableName'] === 'talent-flow-notifications').length, 'no query of the notifications table').toBe(0);
    expect.soft(run.calls.filter((c) => /^(PutItem|UpdateItem)$/.test(c.op) && c.params?.['TableName'] !== 'talent-flow-state').map((c) => `${c.op} ${c.params?.['TableName']}`), 'writes go to the state table only (no config row)').toEqual([]);
  });
});

// ================================================================ server reading helpers

function runNode(args: string[], cwd: string): { code: number; out: string } {
  try {
    const out = execFileSync(process.execPath, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 120_000, maxBuffer: 64 * 1024 * 1024 });
    return { code: 0, out };
  } catch (e: any) {
    return { code: typeof e.status === 'number' ? e.status : 1, out: `${e.stdout ?? ''}${e.stderr ?? ''}${e.message ?? ''}` };
  }
}
/** ACTION_KEYS from lambda/scheduleInterview/int01.mjs and the three reason lists from lambda/shared/interview-lifecycle.mjs, read now. */
function serverLists(): { actionKeys: Record<string, string[]>; reasons: string[][] } {
  const src = readFileSync(join(REPO, 'lambda', 'scheduleInterview', 'int01.mjs'), 'utf8');
  const m = /const ACTION_KEYS\s*=\s*\{([\s\S]*?)\};/.exec(src);
  const actionKeys: Record<string, string[]> = {};
  for (const e of (m?.[1] ?? '').matchAll(/(\w+)\s*:\s*\[([^\]]*)\]/g)) actionKeys[e[1]!] = [...e[2]!.matchAll(/'([^']+)'/g)].map((x) => x[1]!);
  const lib = join(REPO, 'lambda', 'shared', 'interview-lifecycle.mjs');
  const r = runNode(['--input-type=module', '-e', `import * as L from ${JSON.stringify(`file://${lib}`)}; console.log(JSON.stringify([L.CANCEL_REASONS, L.DNH_REASONS, L.DONE_REASONS]));`], REPO);
  expect(r.code, `the reason lists load (${r.out.slice(-300)})`).toBe(0);
  return { actionKeys, reasons: JSON.parse(r.out.trim().split('\n').at(-1) ?? '[]') };
}
/** A top-level Python function's text (from `def name(` to the next top-level line), or ''. */
function fnOf(src: string, name: string): string {
  const i = src.indexOf(`\ndef ${name}(`);
  if (i < 0) return '';
  const rest = src.slice(i + 1);
  const end = rest.slice(4).search(/\n(?=[^\s#\n])/);
  return end < 0 ? rest : rest.slice(0, end + 4 + 1);
}
const fnNames = (src: string) => [...src.matchAll(/^def (\w+)\(/gm)].map((x) => x[1]!);

// ================================================================ page set-up (INT-UI-03's helpers, re-stated)

const noBackendOnly = () => test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the fake API.');
const desktopOnly = (why: string) => test.skip(test.info().project.name !== 'desktop-1280', `Desktop only: ${why}`);
type Fx = {
  page: Page; signIn: SignInPage; cognito: CognitoFake | null; modules: ModulesFake | null; hire: HireFake | null; record: RecordFake | null;
  events: EventsFake | null; interviews: InterviewsFake | null; sched: ScheduleFake | null; closer: CloseFake | null;
};
const BONGANI = 'cand-bongani';
const B_CAND = 'cand-b2';
const sast = (day: number, hh: number, mm = 0) => iso(Date.UTC(2026, 10, day, hh - 2, mm));
const SIPHO = () => person('Sipho Ndlovu', 'WAITING', { person_id: 'sub-a-sipho' });
/** Booked, five days ahead: cancel and reschedule. */
const futureIv = (id = 'iv-f', extra: Partial<Iv> = {}): Iv => bookedIv(id, sast(24, 10), { type: 'CULTURE_FIT', can: canOf({ reschedule: true, cancel: true }), panel: [SIPHO()], ...extra });
/** Started two hours ago, nobody has given feedback: did not happen and mark as done. */
const startedIv = (id = 'iv-s', extra: Partial<Iv> = {}): Iv => iv(id, sast(19, 8), 'SCHEDULED', {
  type: 'PHONE_SCREEN', sequence: 1, can: canOf({ did_not_happen: true, mark_done: true }), panel: [SIPHO()], ...extra,
});
const typeOf = (a: Action) => (a === 'cancel' ? 'CULTURE_FIT' : 'PHONE_SCREEN');
const HAS_FEEDBACK = { status: 409, body: { error: 'Conflict', code: 'HAS_FEEDBACK' } };

async function openAt(page: Page, id: string, query = ''): Promise<void> {
  await page.goto(`/hire/candidates/${id}${query}`);
  await expect(personHeader(page).or(main(page).getByText(IW.notFound, { exact: true })).first()).toBeVisible();
}
async function onTab(fx: Fx, list: Iv[], chosen?: string): Promise<void> {
  fx.sched!.set(BONGANI, list, { done: 1, total: 3 });
  await enter(fx.page, fx.signIn, fx.cognito, fx.modules, fx.hire, WHO.recruiterA);
  await openAt(fx.page, BONGANI, `?tab=interviews${chosen ? `&interview=${chosen}` : ''}`);
  await interviewsDrawn(fx.page);
  if (chosen) await expect.poll(async () => (await readRows(fx.page)).findIndex((r) => r.selected)).toBe(list.findIndex((x) => x.id === chosen));
}
async function chooseRow(page: Page, n: number): Promise<void> {
  await rowsOf(page).nth(n).click();
  await expect.poll(async () => (await readRows(page)).findIndex((r) => r.selected), { message: `row ${n} is chosen` }).toBe(n);
}
async function choose(d: Locator, words: string): Promise<void> {
  await reasonOf(d, words).check();
  await expect(reasonOf(d, words)).toBeChecked();
}
async function press(d: Locator, a: Action): Promise<void> {
  await mainButtonOf(d, a).click();
  await quiet(d.page());
}
/** The danger message sits above the reasons in the dialog body. */
const messageOnTop = (d: Locator) => d.locator('.pp-modal-dialog__body').evaluate((b) => {
  const m = b.querySelector('.pp-section-message--danger');
  const r = b.querySelector('[role="radio"], input[type="radio"]');
  return !!m && !!r && !!(m.compareDocumentPosition(r) & Node.DOCUMENT_POSITION_FOLLOWING);
});
const bodyOfCall = (c: { body: unknown }) => c.body as Record<string, unknown>;

// ================================================================ AC-A4 the page and HAS_FEEDBACK

test.describe('AC-A4 Page: 409 HAS_FEEDBACK', () => {
  test.beforeEach(noBackendOnly);

  test('AC-A4 Did not happen answered 409 HAS_FEEDBACK: exactly one re-read, W-9c at the top of the dialog body, the main button off, the choice and text kept, no second PATCH; the same when the re-read shows feedback, shows none, or fails', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer };
    await onTab(fx, [startedIv('iv-s', { panel: [SIPHO(), person('Lerato Mokoena', 'WAITING', { person_id: 'sub-a-lerato' })] })], 'iv-s');
    const cases: Array<[string, () => void]> = [
      ['the re-read shows feedback', () => { const x = sched!.listOf(BONGANI)[0]!; x.panel = [SIPHO(), voted('Lerato Mokoena', 'YES', 4, null, { person_id: 'sub-a-lerato' })]; x.can = canOf({ mark_done: true }); }],
      ['the re-read shows no feedback', () => { /* the interview stays as the page drew it */ }],
      ['the re-read fails', () => interviews!.refuse({ status: 500, id: BONGANI })],
    ];
    for (const [label, before] of cases) {
      sched!.set(BONGANI, [startedIv('iv-s', { panel: [SIPHO(), person('Lerato Mokoena', 'WAITING', { person_id: 'sub-a-lerato' })] })], { done: 1, total: 3 });
      await openAt(page, BONGANI, '?tab=interviews&interview=iv-s');
      await interviewsDrawn(page);
      const writes = closer!.writes.length;
      const d = await openAction(page, 'did_not_happen', 'PHONE_SCREEN');
      await choose(d, CW.other);
      await noteOf(d).fill(`Kept: ${label}`);
      before();
      const reads = interviews!.reads(BONGANI).length;
      closer!.refuse(HAS_FEEDBACK);
      await press(d, 'did_not_happen');
      await expect(dangerOf(d).getByText(CW.hasFeedback, { exact: true }), `${label}: W-9c`).toBeVisible();
      await expect(d.getByText(CW.changed, { exact: true }), `${label}: not W-N1`).toHaveCount(0);
      await expect(d.getByText(CW.saveFail, { exact: true }), `${label}: not the save-failure line`).toHaveCount(0);
      expect(await messageOnTop(d), `${label}: the message is above the reasons`).toBe(true);
      await expect.poll(() => interviews!.reads(BONGANI).length - reads, `${label}: exactly one re-read`).toBe(1);
      expect(await isOff(mainButtonOf(d, 'did_not_happen')), `${label}: the main button off`).toBe(true);
      await expect(reasonOf(d, CW.other), `${label}: the choice kept`).toBeChecked();
      await expect(noteOf(d), `${label}: the text kept`).toHaveValue(`Kept: ${label}`);
      await mainButtonOf(d, 'did_not_happen').click({ force: true }).catch(() => undefined);
      await page.waitForTimeout(400);
      expect(closer!.writes.length - writes, `${label}: one PATCH, no second`).toBe(1);
      expect(interviews!.reads(BONGANI).length - reads, `${label}: still one re-read`).toBe(1);
      interviews!.lift();
      await secondaryOf(d, 'did_not_happen').click();
      await expect(d).toBeHidden();
    }
  });

  test('AC-A4 Did not happen answered 409 HAS_FEEDBACK while the re-read shows it already DID_NOT_HAPPEN (someone else did it): the dialog closes as after 200, the interview stays chosen with its new status', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer };
    await onTab(fx, [futureIv('iv-f'), startedIv('iv-s')], 'iv-s');
    const d = await openAction(page, 'did_not_happen', 'PHONE_SCREEN');
    await choose(d, REASONS.did_not_happen[0]![1]);
    const x = sched!.listOf(BONGANI).find((i) => i.id === 'iv-s')!;
    x.status = 'DID_NOT_HAPPEN'; x.closed_reason = 'INTERVIEWER_DID_NOT_COME'; x.can = canOf('none');
    const reads = interviews!.reads(BONGANI).length;
    closer!.refuse(HAS_FEEDBACK);
    await press(d, 'did_not_happen');
    await expect(d, 'closed as saved').toBeHidden();
    expect(closer!.writes.at(-1)!.status).toBe(409);
    expect(interviews!.reads(BONGANI).length - reads, 'one re-read').toBe(1);
    expect((await readRows(page)).findIndex((r) => r.selected), 'the same interview stays chosen').toBe(1);
    expect((await readChosen(page)).text).toContain(IW.didNotHappen);
    await expect(anyDialog(page)).toHaveCount(0);
  });

  test('AC-A4 Cancel and Mark as done answered 409 HAS_FEEDBACK (the server never sends it for them): W-N1, not W-9c, the main button off, the choice kept, no second PATCH', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer };
    await onTab(fx, [futureIv('iv-f'), startedIv('iv-s', { panel: [voted('Lerato Mokoena', 'YES', 4, null, { person_id: 'sub-a-lerato' }), SIPHO()] })], 'iv-f');
    for (const [row, a] of [[0, 'cancel'], [1, 'complete']] as const) {
      await chooseRow(page, row);
      const writes = closer!.writes.length;
      const d = await openAction(page, a, typeOf(a));
      await choose(d, REASONS[a][0]![1]);
      closer!.refuse(HAS_FEEDBACK);
      await press(d, a);
      await expect(dangerOf(d).getByText(CW.changed, { exact: true }), `${a}: W-N1`).toBeVisible();
      await expect(d.getByText(CW.hasFeedback, { exact: true }), `${a}: not W-9c`).toHaveCount(0);
      await expect(d.getByText(CW.saveFail, { exact: true }), `${a}: not the save-failure line`).toHaveCount(0);
      expect(await isOff(mainButtonOf(d, a)), `${a}: the main button off`).toBe(true);
      await expect(reasonOf(d, REASONS[a][0]![1])).toBeChecked();
      await page.waitForTimeout(300);
      expect(closer!.writes.length - writes, `${a}: one PATCH`).toBe(1);
      await secondaryOf(d, a).click();
      await expect(d).toBeHidden();
    }
  });
});

// ================================================================ AC-A6 words stay

test.describe('AC-A6 Words and email lines stay', () => {
  test.beforeEach(noBackendOnly);

  test('AC-A6 With the company\'s interview emails ON (and candidate emails ON), the cancel dialog shows no sentence about emails, with and without a guest: no line without a guest, only "The guest\'s link stops working." with one; every word in it is an approved or existing word', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer };
    sched!.panelConfig.A = { interview_emails: 'ON', candidate_interview_emails: 'ON', guestAllowed: true };
    await onTab(fx, [futureIv('iv-f'), futureIv('iv-fg', { type: 'FINAL', at: sast(26, 10), panel: [SIPHO(), guest('Naledi Guest', 'WAITING', { email: 'naledi@example.org' })] })], 'iv-f');
    for (const [row, key, line] of [[0, 'CULTURE_FIT', ''], [1, 'FINAL', CW.cancelGuest]] as const) {
      await chooseRow(page, row);
      const d = await openAction(page, 'cancel', key);
      expect(await lineOf(d), `${key}: the line`).toBe(line);
      for (const state of ['opened', 'a reason chosen']) {
        if (state === 'a reason chosen') await choose(d, REASONS.cancel[0]![1]);
        const text = await d.innerText();
        expect(text, `${key}, ${state}: nothing about emails`).not.toMatch(/e-?mail/i);
        expect(text, `${key}, ${state}: never the first sentence`).not.toContain(CW.cancelFirst);
        const okWords = allowedWords(key);
        const bad = (await wordsIn(d)).map((x) => x.replace(/[\s  ]+/g, ' ').trim()).filter((x) => x && !okWords.has(x));
        expect(bad, `${key}, ${state}: only approved or existing words`).toEqual([]);
      }
      await secondaryOf(d, 'cancel').click();
      await expect(d).toBeHidden();
    }
  });
});

// ================================================================ AC-A7 the five INT-UI-03 lock-check leftovers

test.describe('AC-A7 INT-UI-03 lock-check leftovers', () => {
  test.beforeEach(noBackendOnly);

  /** Presses Tab until `target` has focus (at most 60 presses). */
  const tabTo = async (page: Page, target: Locator, what: string) => {
    for (let i = 0; i < 60; i++) {
      if (await target.evaluate((el) => el === document.activeElement)) return;
      await page.keyboard.press('Tab');
    }
    throw new Error(`Tab never reached ${what}`);
  };

  test('AC-A7 (a) Cancel and Did not happen can each be done start to finish with the keyboard only at 1280: Tab to More actions, the menu keys (Enter, End, Home, ArrowDown), a reason with Space and the arrows, the text, the main button with Enter', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer }) => {
    desktopOnly('the menu keys are the desktop menu\'s; the phone buttons are INT-UI-03 AC-9\'s');
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer };
    // Did not happen.
    await onTab(fx, [startedIv('iv-s')], 'iv-s');
    await rowsOf(page).first().focus();
    await tabTo(page, moreActions(page), 'More actions');
    await page.keyboard.press('Enter');
    const item = (n: string) => menuOf(page).getByRole('menuitem', { name: n, exact: true });
    await expect(item(CW.didNotHappen), 'the first item takes focus').toBeFocused();
    await page.keyboard.press('End');
    await expect(item(CW.markDone)).toBeFocused();
    await page.keyboard.press('Home');
    await expect(item(CW.didNotHappen)).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(item(CW.markDone)).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(item(CW.didNotHappen), 'ArrowDown wraps to the first item').toBeFocused();
    await page.keyboard.press('Enter');
    const d = dialogOf(page, 'did_not_happen', 'PHONE_SCREEN');
    await expect(d).toBeVisible();
    await expect.poll(() => d.evaluate((el) => el.contains(document.activeElement)), 'focus moves into the dialog').toBe(true);
    const first = reasonOf(d, REASONS.did_not_happen[0]![1]);
    await tabTo(page, first, 'the first reason');
    await page.keyboard.press('Space');
    await expect(first).toBeChecked();
    await page.keyboard.press('ArrowDown');
    await expect(reasonOf(d, REASONS.did_not_happen[1]![1])).toBeChecked();
    await page.keyboard.press('ArrowDown');
    await expect(reasonOf(d, CW.other)).toBeChecked();
    await tabTo(page, noteOf(d), 'Describe the reason');
    await page.keyboard.type('Did not happen by keyboard');
    await tabTo(page, mainButtonOf(d, 'did_not_happen'), 'Save');
    await page.keyboard.press('Enter');
    await expect(d).toBeHidden();
    expect(bodyOfCall(closer!.writes.at(-1)!)).toEqual({ action: 'did_not_happen', reason: 'OTHER', reason_note: 'Did not happen by keyboard' });
    expect(closer!.writes.at(-1)!.status).toBe(200);
    // Cancel.
    sched!.set(BONGANI, [futureIv('iv-f')], { done: 1, total: 3 });
    await openAt(page, BONGANI, '?tab=interviews&interview=iv-f');
    await interviewsDrawn(page);
    await rowsOf(page).first().focus();
    await tabTo(page, moreActions(page), 'More actions');
    await page.keyboard.press('Enter');
    await expect(item(CW.cancel), 'the only item takes focus').toBeFocused();
    await page.keyboard.press('End');
    await expect(item(CW.cancel)).toBeFocused();
    await page.keyboard.press('Enter');
    const c = dialogOf(page, 'cancel', 'CULTURE_FIT');
    await expect(c).toBeVisible();
    const firstC = reasonOf(c, REASONS.cancel[0]![1]);
    await tabTo(page, firstC, 'the first reason');
    await page.keyboard.press('Space');
    await expect(firstC).toBeChecked();
    await page.keyboard.press('ArrowDown');
    await expect(reasonOf(c, REASONS.cancel[1]![1])).toBeChecked();
    await tabTo(page, mainButtonOf(c, 'cancel'), 'Cancel interview');
    await page.keyboard.press('Enter');
    await expect(c).toBeHidden();
    expect(bodyOfCall(closer!.writes.at(-1)!)).toEqual({ action: 'cancel', reason: 'PANEL_NOT_AVAILABLE' });
    expect(closer!.writes.at(-1)!.status).toBe(200);
    expect((await readChosen(page)).text).toContain(IW.cancelled);
  });

  for (const [label, refusal] of [['a failed save (500)', { status: 500, body: { error: 'Internal error' } }], ['a refusal (409 NOT_CANCELLABLE)', { status: 409, body: { error: 'Conflict', code: 'NOT_CANCELLABLE' } }]] as const) {
    test(`AC-A7 (b) A late answer that arrives after the dialog was closed, for ${label}: it only re-reads the tab once and opens nothing (no dialog, no message, nothing chosen in a new opening)`, async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer }) => {
      const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer };
      await onTab(fx, [futureIv('iv-f')], 'iv-f');
      const d = await openAction(page, 'cancel', 'CULTURE_FIT');
      await choose(d, CW.other);
      await noteOf(d).fill('Late answer text');
      closer!.refuse({ hold: true, ...refusal });
      await mainButtonOf(d, 'cancel').click();
      await expect.poll(() => closer!.heldCount).toBe(1);
      await page.keyboard.press('Escape');
      await expect(d).toBeHidden();
      const reads = interviews!.reads(BONGANI).length;
      closer!.release();
      await expect.poll(() => interviews!.reads(BONGANI).length - reads, 'the late answer re-reads the tab').toBe(1);
      await quiet(page);
      await page.waitForTimeout(500);
      expect(interviews!.reads(BONGANI).length - reads, 'exactly one re-read').toBe(1);
      await expect(anyDialog(page), 'opens nothing').toHaveCount(0);
      await expect(page.locator('.pp-section-message--danger, .pp-flag, .pp-toast'), 'no message anywhere').toHaveCount(0);
      expect(closer!.writes, 'one PATCH').toHaveLength(1);
      const again = await openAction(page, 'cancel', 'CULTURE_FIT');
      expect((await reasonsIn(again)).filter((r) => r.checked), 'a new opening starts empty').toEqual([]);
      await expect(dangerOf(again), 'and with no message').toHaveCount(0);
      await secondaryOf(again, 'cancel').click();
    });
  }

  test('AC-A7 (c) On the chosen booked interview the close actions come after "Reschedule" in the page order: on desktop the More actions button follows Reschedule, on a phone each action button follows Reschedule and sits below it', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer };
    await onTab(fx, [futureIv('iv-f'), startedIv('iv-s', { can: canOf({ reschedule: true, did_not_happen: true, mark_done: true }) })], 'iv-f');
    for (const [row, acts] of [[0, ['cancel']], [1, ['did_not_happen', 'complete']]] as const) {
      await chooseRow(page, row);
      const re = rescheduleButton(page);
      await expect(re, `row ${row}: Reschedule shows`).toBeVisible();
      const after = async (l: Locator) => l.evaluate((el, r) => !!(r!.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING), await re.elementHandle());
      if (isPhone()) {
        const rb = (await re.boundingBox())!;
        for (const a of acts) {
          const b = actionButton(page, a as Action);
          await expect(b).toBeVisible();
          expect(await after(b), `${a}: after Reschedule in the page`).toBe(true);
          expect((await b.boundingBox())!.y, `${a}: below Reschedule`).toBeGreaterThanOrEqual(rb.y + rb.height - 1);
        }
      } else {
        await expect(moreActions(page)).toBeVisible();
        expect(await after(moreActions(page)), 'More actions after Reschedule in the page').toBe(true);
      }
    }
  });

  test('AC-A7 (d) Signing out with the More actions menu open (no dialog) closes the menu; after company B\'s Recruiter signs in in the same tab (no reload) no menu or item of A\'s shows at any moment', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer }) => {
    desktopOnly('the menu is the desktop one');
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer };
    sched!.set(B_CAND, [futureIv('iv-b', { type: 'FINAL', can: canOf({ reschedule: true }), panel: [person('Lindiwe Peters', 'WAITING', { person_id: 'sub-b-lindiwe' })] })]);
    await onTab(fx, [startedIv('iv-s')], 'iv-s');
    await moreActions(page).click();
    await expect(menuOf(page)).toBeVisible();
    await expect(menuOf(page).getByRole('menuitem', { name: CW.didNotHappen, exact: true })).toBeVisible();
    await avatarButton(page).dispatchEvent('click');
    await page.getByRole('menuitem', { name: 'Sign out', exact: true }).dispatchEvent('click');
    await expect(page).toHaveURL(/\/sign-in/);
    await expect(page.getByRole('menuitem', { name: CW.didNotHappen }), 'signing out closes A\'s menu').toHaveCount(0);
    await expect(page.getByRole('menuitem', { name: CW.markDone }), 'and its items').toHaveCount(0);
    const aWords = ['More actions for the phone screen interview', CW.didNotHappen, CW.markDone, 'Bongani'];
    await page.evaluate((words) => {
      const seen: string[] = [];
      (window as unknown as { __seenA: string[] }).__seenA = seen;
      const check = () => {
        const all = document.documentElement.outerHTML;
        for (const x of words) if (all.includes(x)) seen.push(`${x} at ${location.pathname}${location.search}`);
      };
      new MutationObserver(check).observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
      check();
    }, aWords);
    modules!.answers.B = ['onboarding', 'recruitment'];
    const who: Who = WHO.recruiterB;
    if (cognito!.subOf(who.email) === undefined) cognito!.addAccount(who);
    modules!.assign(who.email, who.company);
    hire!.assign(who);
    await signIn.signInAs(who);
    await expect(page).toHaveURL(who.lands!);
    await inApp(page, `/hire/candidates/${B_CAND}?tab=interviews&interview=iv-b`);
    await interviewsDrawn(page);
    await quiet(page);
    await expect(page.locator('[role="menu"], .pp-dropdown-menu__menu'), 'no menu').toHaveCount(0);
    await expect(moreActions(page), 'B\'s interview has no close action').toHaveCount(0);
    const seen = await page.evaluate(() => (window as unknown as { __seenA?: string[] }).__seenA ?? ['the watcher is gone: the page was loaded again']);
    expect(seen, 'nothing of A\'s menu at any moment').toEqual([]);
  });

  test('AC-A7 (e) A refusal whose re-read fails, for Cancel (NOT_CANCELLABLE) and Did not happen (NOT_ALLOWED_NOW): W-N1, the main button off, the choice kept, no second PATCH', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer };
    await onTab(fx, [futureIv('iv-f'), startedIv('iv-s')], 'iv-f');
    for (const [id, a, clock] of [['iv-f', 'cancel', sast(24, 11)], ['iv-s', 'did_not_happen', sast(19, 7)]] as const) {
      // A fresh tab each time: a failed re-read leaves the tab on its failure line.
      sched!.set(BONGANI, [futureIv('iv-f'), startedIv('iv-s')], { done: 1, total: 3 });
      await openAt(page, BONGANI, `?tab=interviews&interview=${id}`);
      await interviewsDrawn(page);
      sched!.now = Date.parse(clock);
      const writes = closer!.writes.length;
      const d = await openAction(page, a, typeOf(a));
      await choose(d, REASONS[a][0]![1]);
      interviews!.refuse({ status: 500, id: BONGANI });
      await press(d, a);
      await expect(dangerOf(d).getByText(CW.changed, { exact: true }), `${a}: W-N1`).toBeVisible();
      await expect(d.getByText(CW.saveFail, { exact: true }), `${a}: not the save-failure line`).toHaveCount(0);
      expect(closer!.writes.at(-1)!.status, `${a}: the server refused`).toBe(409);
      expect(await isOff(mainButtonOf(d, a)), `${a}: the main button off`).toBe(true);
      await expect(reasonOf(d, REASONS[a][0]![1])).toBeChecked();
      await mainButtonOf(d, a).click({ force: true }).catch(() => undefined);
      await page.waitForTimeout(400);
      expect(closer!.writes.length - writes, `${a}: no second PATCH`).toBe(1);
      sched!.now = hire!.world.now;
      await secondaryOf(d, a).click();
      await expect(d).toBeHidden();
    }
  });
});
