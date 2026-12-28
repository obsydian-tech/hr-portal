import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { ON_DEV, type SignInPage } from './support/fixtures';
import type { CognitoFake } from './support/cognito-fake';
import type { ModulesFake } from './support/mod-02/modules-fake';
import { WHO, enter, iso, quiet, watchErrors, type HireFake } from './support/rec-ui/harness';
import { personHeader, type RecordFake } from './support/rec-ui-02/record';
import {
  MARK, NW, SOURCE, added, addedLine, chooseNotes, eventsOf, moved, movedLine, readDays, readLines, sastExact, tab, timeline, type EventsFake, type Row,
} from './support/rec-ui-02/notes';
import { IW, canOf, interviewsDrawn, iv, person, readChosen, readRows, voted, type InterviewsFake, type Iv } from './support/int-ui/interviews';
import { GOOD, bookedIv, cancelButton, drawerOf, fillBooking, mainButton, openReschedule, openSchedule, rescheduleTitle, typeDate, SW, type ScheduleFake } from './support/int-ui/schedule';
import { REASONS, dialogOf, mainButtonOf, openAction, reasonOf, secondaryOf, type Action, type CloseFake } from './support/int-ui/close';
import { FW, cancelOf, captureButton, expect, fillSheet, isPhone, main, picker, sheetOf, submitOf, test, type Snapshot, type VoteFake } from './support/rec-ui-03/capture';

/**
 * NH-457 · Interview history on the candidate's Notes tab: booked, rescheduled, cancelled, did not happen, marked as done and done by
 * itself each show as one line, in the words approved on 25 Nov (W-15), and the history is read again after a saved interview action.
 * Lock acceptance-lock/nh-457. Spec: onboarding-cards/specs/NH-457.md (AC-1 to AC-8, D-457.1 to D-457.8), its check
 * NH-457-spec-check.md (round 2 PASS). Page only: the server already stores and returns these events. Where the spec is silent,
 * cards/nh-457.md says what these tests take (T-457.1 up).
 *
 * The rows go through the history stand-in of REC-UI-02 step 4 (support/rec-ui-02/notes.ts) as the server sends them: `source`
 * talent-flow.interviews, the kind, `by_name`, and `detail` with `interviewType` and `reason_code`. That stand-in adds rows by itself
 * only for a Move and a Not hired, so AC-7 sets the new row itself once the interview save has landed.
 *
 * Every test runs at 1280 and 390 wide. Page time is 19 Nov 2026 10:00 in Johannesburg (08:00 UTC). AC-8 runs on pepla-dev only and
 * only reads. No test calls Bedrock or any paid AI.
 */

const noBackendOnly = () => test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the fake API.');

type Fx = {
  page: Page; signIn: SignInPage; cognito: CognitoFake | null; modules: ModulesFake | null; hire: HireFake | null; record: RecordFake | null;
  events: EventsFake | null; interviews: InterviewsFake | null; sched: ScheduleFake | null; closer: CloseFake | null; voter: VoteFake | null;
};

const BONGANI = 'cand-bongani';
const MIN = 60_000;
const HOUR = 3_600_000;
const NOW = Date.UTC(2026, 10, 19, 8, 0, 0);
const ago = (ms: number) => iso(NOW - ms);
/** A time on a November 2026 day, given in Johannesburg hours. */
const sast = (day: number, hh: number, mm = 0) => iso(Date.UTC(2026, 10, day, hh - 2, mm));

// ---------------------------------------------------------------- the rows and the approved words
type Kind = 'INTERVIEW_BOOKED' | 'INTERVIEW_RESCHEDULED' | 'INTERVIEW_CANCELLED' | 'INTERVIEW_DID_NOT_HAPPEN' | 'INTERVIEW_MARKED_DONE' | 'INTERVIEW_DONE';
const KINDS: Kind[] = ['INTERVIEW_BOOKED', 'INTERVIEW_RESCHEDULED', 'INTERVIEW_CANCELLED', 'INTERVIEW_DID_NOT_HAPPEN', 'INTERVIEW_MARKED_DONE', 'INTERVIEW_DONE'];
/** An interview event as the server returns it. */
const event = (at: string, kind: string, by_name: string | null, detail: Record<string, unknown>, source: string = SOURCE.interviews): Row => ({ kind, source, at, by_name, detail });
/** The approved lines (Iggie, 25 Nov 2026, W-15 "name first"), full stops included. `reason` is the label, or null for D-457.4. */
const reasonPart = (reason: string | null) => (reason === null ? '' : ` Reason: ${reason}.`);
const LINES = {
  booked: (name: string, type: string) => `${name} booked the ${type} interview.`,
  rescheduled: (name: string, type: string) => `${name} rescheduled the ${type} interview.`,
  cancelled: (name: string, type: string, reason: string | null) => `${name} cancelled the ${type} interview.${reasonPart(reason)}`,
  didNotHappen: (name: string, type: string, reason: string | null) => `${name} recorded that the ${type} interview did not happen.${reasonPart(reason)}`,
  markedDone: (name: string, type: string, reason: string | null) => `${name} marked the ${type} interview as done.${reasonPart(reason)}`,
  done: (type: string) => `The ${type} interview is done. Everyone gave feedback.`,
};

// ---------------------------------------------------------------- steps
const summaries = async (page: Page) => (await readLines(page)).map((l) => l.summary);
async function openAt(fx: Fx, query = ''): Promise<void> {
  await enter(fx.page, fx.signIn, fx.cognito, fx.modules, fx.hire, WHO.recruiterA);
  await fx.page.goto(`/hire/candidates/${BONGANI}${query}`);
  await expect(personHeader(fx.page)).toBeVisible();
}
/** Bongani's Notes tab with these rows, once `count` lines have drawn and nothing more is on its way. */
async function onNotes(fx: Fx, rows: Row[], count: number): Promise<void> {
  fx.events!.set(BONGANI, rows);
  await openAt(fx);
  await chooseNotes(fx.page);
  await expect(eventsOf(fx.page).first()).toBeVisible();
  await quiet(fx.page);
  await expect(eventsOf(fx.page), 'how many lines are drawn').toHaveCount(count);
}

// ================================================================ AC-1 Words
test.describe('AC-1 Words', () => {
  test.beforeEach(noBackendOnly);

  test('AC-1 One row of each kind gives exactly its approved line, in one line: the name in bold with the person\'s picture; "done by itself" has the icon and no name', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter };
    const errors = watchErrors(page);
    const type = { interviewType: 'PHONE_SCREEN' };
    await onNotes(fx, [
      event(ago(1 * HOUR), 'INTERVIEW_BOOKED', 'Naledi Zungu', type),
      event(ago(2 * HOUR), 'INTERVIEW_RESCHEDULED', 'Thandi Dube', type),
      event(ago(3 * HOUR), 'INTERVIEW_CANCELLED', 'Naledi Zungu', { ...type, reason_code: 'CANDIDATE_ASKED' }),
      event(ago(4 * HOUR), 'INTERVIEW_DID_NOT_HAPPEN', 'Thandi Dube', { ...type, reason_code: 'CANDIDATE_DID_NOT_COME' }),
      event(ago(5 * HOUR), 'INTERVIEW_MARKED_DONE', '  Precious Mwale ', { ...type, reason_code: 'FEEDBACK_GIVEN_ANOTHER_WAY' }),
      event(ago(6 * HOUR), 'INTERVIEW_DONE', null, type),
    ], 6);
    const by = (bold: string, avatar: string) => ({ bold, marker: { avatar, icon: false }, detail: null, change: null });
    const want = [
      { summary: 'Naledi Zungu booked the phone screen interview.', ...by('Naledi Zungu', 'NZ') },
      { summary: 'Thandi Dube rescheduled the phone screen interview.', ...by('Thandi Dube', 'TD') },
      { summary: 'Naledi Zungu cancelled the phone screen interview. Reason: Candidate asked.', ...by('Naledi Zungu', 'NZ') },
      { summary: 'Thandi Dube recorded that the phone screen interview did not happen. Reason: Candidate did not come.', ...by('Thandi Dube', 'TD') },
      { summary: 'Precious Mwale marked the phone screen interview as done. Reason: Feedback was given another way.', ...by('Precious Mwale', 'PM') },
      { summary: 'The phone screen interview is done. Everyone gave feedback.', bold: null, marker: { avatar: null, icon: true }, detail: null, change: null },
    ];
    const lines = await readLines(page);
    expect(lines.map(({ summary, bold, marker, detail, change }) => ({ summary, bold, marker, detail, change }))).toEqual(want);
    expect(errors, 'no console error').toEqual([]);
  });
});

// ================================================================ AC-2 Reasons
test.describe('AC-2 Reasons', () => {
  test.beforeEach(noBackendOnly);

  test('AC-2 Each approved reason of the three groups shows its label ("Other" as "Reason: Other."); a code from another group, an unknown code or none leaves the "Reason:" sentence out; booked, rescheduled and "done by itself" never have one', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter };
    const T = 'TECHNICAL', N = 'Naledi Zungu';
    const groups = [
      { kind: 'INTERVIEW_CANCELLED', line: LINES.cancelled, reasons: [['CANDIDATE_ASKED', 'Candidate asked'], ['PANEL_NOT_AVAILABLE', 'Panel not available'], ['CANDIDATE_WITHDREW', 'Candidate withdrew'], ['OTHER', 'Other']], foreign: 'CANDIDATE_DID_NOT_COME' },
      { kind: 'INTERVIEW_DID_NOT_HAPPEN', line: LINES.didNotHappen, reasons: [['CANDIDATE_DID_NOT_COME', 'Candidate did not come'], ['INTERVIEWER_DID_NOT_COME', 'Interviewer did not come'], ['OTHER', 'Other']], foreign: 'FEEDBACK_GIVEN_ANOTHER_WAY' },
      { kind: 'INTERVIEW_MARKED_DONE', line: LINES.markedDone, reasons: [['FEEDBACK_GIVEN_ANOTHER_WAY', 'Feedback was given another way'], ['PANEL_MEMBER_CANNOT_GIVE_FEEDBACK', 'Someone on the panel cannot give feedback'], ['OTHER', 'Other']], foreign: 'CANDIDATE_ASKED' },
    ] as const;
    const rows: Row[] = [];
    const want: string[] = [];
    const add = (kind: string, name: string | null, detail: Record<string, unknown>, line: string) => { rows.push(event(ago((rows.length + 1) * MIN), kind, name, { interviewType: T, ...detail })); want.push(line); };
    for (const g of groups) {
      for (const [code, label] of g.reasons) add(g.kind, N, { reason_code: code }, g.line(N, 'technical', label));
      // D-457.4: another group's code, an unknown one (also one every object answers to), null, or no code at all.
      for (const detail of [{ reason_code: g.foreign }, { reason_code: MARK.unknownCode }, { reason_code: 'constructor' }, { reason_code: null }, {}]) add(g.kind, N, detail, g.line(N, 'technical', null));
    }
    add('INTERVIEW_BOOKED', N, { reason_code: 'CANDIDATE_ASKED' }, LINES.booked(N, 'technical'));
    add('INTERVIEW_RESCHEDULED', N, { reason_code: 'OTHER' }, LINES.rescheduled(N, 'technical'));
    add('INTERVIEW_DONE', null, { reason_code: 'OTHER' }, LINES.done('technical'));
    await onNotes(fx, rows, rows.length);
    expect(await summaries(page)).toEqual(want);
  });
});

// ================================================================ AC-3 Types
test.describe('AC-3 Types', () => {
  test.beforeEach(noBackendOnly);

  test('AC-3 The five built-in types and a company\'s own key (SITE_VISIT) are written in lower case inside the sentence', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter };
    const types = [['PHONE_SCREEN', 'phone screen'], ['TECHNICAL', 'technical'], ['BEHAVIORAL', 'behavioral'], ['CULTURE_FIT', 'culture fit'], ['FINAL', 'final'], ['SITE_VISIT', 'site visit']] as const;
    const rows = types.flatMap(([key], i) => [
      event(ago((2 * i + 1) * MIN), 'INTERVIEW_BOOKED', 'Thandi Dube', { interviewType: key }),
      event(ago((2 * i + 2) * MIN), 'INTERVIEW_DONE', null, { interviewType: key }),
    ]);
    await onNotes(fx, rows, rows.length);
    expect(await summaries(page)).toEqual(types.flatMap(([, words]) => [`Thandi Dube booked the ${words} interview.`, `The ${words} interview is done. Everyone gave feedback.`]));
  });
});

// ================================================================ AC-4 Not drawn
test.describe('AC-4 Not drawn', () => {
  test.beforeEach(noBackendOnly);

  test('AC-4 Not drawn: a named event with no name, any of the six with no type, the same kinds from another source, and any other kind from talent-flow.interviews; the stage move beside them still is', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter };
    const errors = watchErrors(page);
    const rows: Row[] = [moved(ago(20 * HOUR), 'APPLIED', 'INTERVIEW', 'Naledi Zungu')];
    const add = (kind: string, name: string | null, detail: Record<string, unknown>, source?: string) => rows.push(event(ago((rows.length + 1) * MIN), kind, name, detail, source));
    const full = { interviewType: 'TECHNICAL', reason_code: 'OTHER' };
    for (const kind of KINDS) {
      // D-457.3: no name, until W-15b has words.
      if (kind !== 'INTERVIEW_DONE') for (const none of [null, '', '   ']) add(kind, none, full);
      // D-457.5: no type.
      for (const detail of [{ reason_code: 'OTHER' }, { interviewType: null, reason_code: 'OTHER' }, { interviewType: ' ', reason_code: 'OTHER' }]) add(kind, kind === 'INTERVIEW_DONE' ? null : 'Thandi Dube', detail);
      // The same kind from another source.
      for (const source of [SOURCE.workflow, SOURCE.stage, 'talent-flow.interviews.copy']) add(kind, kind === 'INTERVIEW_DONE' ? null : 'Thandi Dube', full, source);
    }
    for (const kind of ['InterviewScheduled', 'INTERVIEW_REMINDER', 'INTERVIEW_FEEDBACK_GIVEN', 'INTERVIEW_', 'constructor']) add(kind, 'Thandi Dube', full);
    await onNotes(fx, rows, 1);
    expect(await summaries(page)).toEqual([movedLine('Bongani', 'INTERVIEW', 'Naledi Zungu')]);
    expect(errors, 'no console error').toEqual([]);
  });
});

// ================================================================ AC-5 Nothing leaks
test.describe('AC-5 Nothing leaks', () => {
  test.beforeEach(noBackendOnly);

  test('AC-5 Marker text in every other field of the row and its detail (note, place, link, email, interview id, actor), and unknown codes, never reach the page text, an attribute or the title', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter };
    const secret = {
      reason_note: 'LEAK-reason-note', note: 'LEAK-note', place: 'LEAK-place', video_link: 'https://leak.example.org/room', guest_email: 'leak.guest@example.org', email: 'leak.person@example.org',
      interviewId: 'LEAK-interview-id', interview_id: 'LEAK-interview-id-2', actor: 'LEAK-actor', by: 'LEAK-by', panel: ['LEAK-panel'], at: 'LEAK-at', LEAKKEY: 'LEAK-value',
    };
    const rows: Row[] = [moved(ago(20 * HOUR), 'APPLIED', 'INTERVIEW', 'Naledi Zungu')];
    for (const kind of KINDS) for (const code of ['OTHER', 'LEAK_CODE']) rows.push(event(ago(rows.length * MIN), kind, kind === 'INTERVIEW_DONE' ? null : 'Thandi Dube', { ...secret, interviewType: 'TECHNICAL', reason_code: code }));
    // Rows that are not drawn carry them too: no name, and no type.
    rows.push(event(ago(50 * MIN), 'INTERVIEW_CANCELLED', null, { ...secret, interviewType: 'TECHNICAL', reason_code: 'LEAK_CODE' }), event(ago(51 * MIN), 'INTERVIEW_BOOKED', 'Thandi Dube', secret));
    fx.events!.set(BONGANI, rows);
    await openAt(fx);
    await chooseNotes(page);
    await expect(eventsOf(page).first()).toBeVisible();
    await quiet(page);
    // The app's own part of the page and the title, not the page source: its head holds inlined styles and scripts.
    const html = await page.locator('app-root').evaluate((el) => el.outerHTML);
    expect(html, 'the history drew').toContain('Naledi Zungu');
    const seen = `${html}\n${await page.title()}`;
    for (const bad of ['LEAK', 'leak.', ...Object.values(MARK), 'talent-flow', ...KINDS]) expect(seen.includes(bad), `"${bad}" is on the page, as text or in an attribute`).toBe(false);
  });

  test('AC-5 A name holding HTML shows as text and runs nothing', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter };
    const evil = '<img src=x onerror="window.__nh457=1">';
    fx.events!.set(BONGANI, [
      moved(ago(3 * HOUR), 'APPLIED', 'INTERVIEW', 'Naledi Zungu'),
      event(ago(HOUR), 'INTERVIEW_CANCELLED', evil, { interviewType: 'FINAL', reason_code: 'CANDIDATE_ASKED' }),
      event(ago(2 * HOUR), 'INTERVIEW_BOOKED', 'Thandi Dube', { interviewType: '<b id="nh457-b">x</b>' }),
    ]);
    await openAt(fx);
    await chooseNotes(page);
    await expect(eventsOf(page).first()).toBeVisible();
    await quiet(page);
    await expect(timeline(page).locator('img'), 'no picture made from the name').toHaveCount(0);
    await expect(page.locator('#nh457-b')).toHaveCount(0);
    expect(await page.evaluate(() => (window as unknown as { __nh457?: number }).__nh457)).toBeUndefined();
    // Before the build no interview line is drawn at all; once one is, the name is in it as written.
    for (const l of await readLines(page)) if (l.summary.includes('cancelled')) expect([l.bold, l.summary]).toEqual([evil, LINES.cancelled(evil, 'final', 'Candidate asked')]);
  });
});

// ================================================================ AC-6 Together
test.describe('AC-6 Together', () => {
  test.beforeEach(noBackendOnly);

  test('AC-6 Interview lines and stage moves mix newest first under the right South African day, each with its own time', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter };
    const T = { interviewType: 'TECHNICAL' };
    // 23:30 on 17 Nov in Johannesburg is 21:30 UTC; 00:30 on 18 Nov is 22:30 UTC on 17 Nov.
    const at = { done: ago(20 * MIN), offer: ago(10 * MIN), move: ago(3 * HOUR), dayAfter: '2026-11-17T22:30:00.000Z', late: '2026-11-17T21:30:00.000Z', noon: '2026-11-17T10:00:00.000Z', added: '2026-11-03T10:00:00.000Z' };
    await onNotes(fx, [
      added(at.added),
      event(at.noon, 'INTERVIEW_BOOKED', 'Thandi Dube', T),
      moved(at.late, 'APPLIED', 'SCREENING', 'Naledi Zungu'),
      event(at.dayAfter, 'INTERVIEW_RESCHEDULED', 'Thandi Dube', T),
      moved(at.move, 'SCREENING', 'INTERVIEW', 'Naledi Zungu'),
      event(at.done, 'INTERVIEW_DONE', null, T),
      moved(at.offer, 'INTERVIEW', 'OFFER', 'Naledi Zungu'),
    ], 7);
    expect(await readDays(page)).toEqual([
      { day: NW.today, lines: [movedLine('Bongani', 'OFFER', 'Naledi Zungu'), LINES.done('technical'), movedLine('Bongani', 'INTERVIEW', 'Naledi Zungu')] },
      { day: '18 Nov 2026', lines: [LINES.rescheduled('Thandi Dube', 'technical')] },
      { day: '17 Nov 2026', lines: [movedLine('Bongani', 'SCREENING', 'Naledi Zungu'), LINES.booked('Thandi Dube', 'technical')] },
      { day: '3 Nov 2026', lines: [addedLine('Bongani')] },
    ]);
    const lines = await readLines(page);
    expect([1, 3, 5].map((i) => [lines[i]!.time, lines[i]!.title, lines[i]!.datetime])).toEqual([
      ['20 min ago', sastExact(at.done), at.done],
      ['18 Nov 2026, 00:30', '18 Nov 2026, 00:30', at.dayAfter],
      ['17 Nov 2026, 12:00', '17 Nov 2026, 12:00', at.noon],
    ]);
  });
});

// ================================================================ AC-7 Fresh
const SIPHO = () => person('Sipho Ndlovu', 'WAITING', { person_id: 'sub-a-sipho', due_at: sast(21, 8) });
const THABO = () => person('Thabo Khumalo', 'WAITING', { person_id: 'sub-a-thabo' });
/** Five days ahead: can be cancelled and rescheduled. */
const futureIv = (): Iv => bookedIv('iv-f', sast(24, 10), { type: 'CULTURE_FIT', can: canOf({ reschedule: true, cancel: true }), panel: [SIPHO()] });
/** Started two hours ago, no feedback yet: did not happen and mark as done. */
const startedIv = (): Iv => iv('iv-s', sast(19, 8), 'SCHEDULED', { type: 'PHONE_SCREEN', sequence: 1, can: canOf({ did_not_happen: true, mark_done: true }), panel: [SIPHO()] });
/** Started yesterday; these people still owe feedback. */
const owedIv = (waiting: Iv['panel']): Iv => iv('iv-g', sast(18, 9), 'SCHEDULED', {
  type: 'FINAL', sequence: 1, can: canOf({ capture_feedback: true, mark_done: true }), panel: [voted('Lerato Mokoena', 'YES', 4, null, { person_id: 'sub-a-lerato' }), ...waiting],
});
const SNAP: Snapshot = [{ key: 'forklift_safety', label: 'Forklift safety' }, { key: 'route_planning', label: 'Route planning' }];
const SHEET = FW.title('Bongani', 'Mthembu');

const ME = WHO.recruiterA.full;
const OLD: Row = moved('2026-11-10T08:00:00.000Z', 'APPLIED', 'INTERVIEW', 'Naledi Zungu');
const OLD_LINE = movedLine('Bongani', 'INTERVIEW', 'Naledi Zungu');

type CloseCase = { action: Action; type: string; make: () => Iv; status: string; kind: Kind; line: string };
const CLOSES: CloseCase[] = [
  { action: 'cancel', type: 'CULTURE_FIT', make: futureIv, status: IW.cancelled, kind: 'INTERVIEW_CANCELLED', line: LINES.cancelled(ME, 'culture fit', 'Candidate asked') },
  { action: 'did_not_happen', type: 'PHONE_SCREEN', make: startedIv, status: IW.didNotHappen, kind: 'INTERVIEW_DID_NOT_HAPPEN', line: LINES.didNotHappen(ME, 'phone screen', 'Candidate did not come') },
  { action: 'complete', type: 'PHONE_SCREEN', make: startedIv, status: IW.done, kind: 'INTERVIEW_MARKED_DONE', line: LINES.markedDone(ME, 'phone screen', 'Feedback was given another way') },
];
const closeRow = (c: CloseCase): Row => event(ago(MIN), c.kind, ME, { interviewType: c.type, reason_code: REASONS[c.action][0]![0] });

/** Opens the record with this interview, opens Notes (one read, the old line only), then goes back to the Interviews tab. */
async function notesThenInterviews(fx: Fx, x: Iv): Promise<void> {
  fx.voter!.snapshot(x.id, SNAP);
  fx.sched!.set(BONGANI, [x], { done: 1, total: 3 });
  fx.events!.set(BONGANI, [OLD]);
  await openAt(fx, `?tab=interviews&interview=${x.id}`);
  await interviewsDrawn(fx.page);
  await chooseNotes(fx.page);
  await expect.poll(() => summaries(fx.page)).toEqual([OLD_LINE]);
  expect(fx.events!.reads(BONGANI)).toHaveLength(1);
  await tab(fx.page, 'Interviews').click();
  await interviewsDrawn(fx.page);
  await expect.poll(async () => (await readRows(fx.page)).findIndex((r) => r.selected)).toBe(0);
}
/** The save has landed: its row is in the history now. Choosing Notes reads again and shows it above the old line. */
async function newLineShows(fx: Fx, row: Row, line: string): Promise<void> {
  await quiet(fx.page);
  const before = fx.events!.reads(BONGANI).length;
  fx.events!.set(BONGANI, [OLD, row]);
  await chooseNotes(fx.page);
  await expect.poll(() => summaries(fx.page), { message: 'the new line, above the old one' }).toEqual([line, OLD_LINE]);
  expect(fx.events!.reads(BONGANI).length, 'choosing Notes read the history again').toBeGreaterThan(before);
}
async function chooseFirstReason(d: Locator, a: Action): Promise<void> {
  const radio = reasonOf(d, REASONS[a][0]![1]);
  await radio.check();
  await expect(radio).toBeChecked();
}
async function openSheet(page: Page): Promise<Locator> {
  await captureButton(page).click();
  const s = sheetOf(page, SHEET);
  await expect(picker(s)).toBeVisible();
  // The drawer slides in, and the Decision radios are checked with `force`: wait until it stands still inside the window.
  await expect.poll(() => s.evaluate((el) => new Promise<boolean>((done) => {
    const a = el.getBoundingClientRect();
    requestAnimationFrame(() => requestAnimationFrame(() => { const b = el.getBoundingClientRect(); done(Math.abs(a.x - b.x) < 0.5 && Math.abs(a.y - b.y) < 0.5 && b.right <= innerWidth + 1); }));
  })), { message: 'the sheet has stopped moving' }).toBe(true);
  return s;
}
const sheetGone = async (page: Page) => {
  await expect(page.getByRole('dialog', { name: SHEET, exact: true })).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1, name: SHEET, exact: true })).toHaveCount(0);
  await interviewsDrawn(page);
};

test.describe('AC-7 Fresh', () => {
  test.beforeEach(noBackendOnly);

  for (const lost of [false, true]) {
    test(`AC-7 Notes opened, then an interview booked${lost ? ' whose answer is lost on the way (the tab finds it saved)' : ''}: choosing Notes again reads again and shows "booked"`, async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter }) => {
      const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter };
      await notesThenInterviews(fx, futureIv());
      const d = await openSchedule(page);
      await fillBooking(d, GOOD);
      if (lost) sched!.refuse({ kind: 'book', thenAbort: true });
      await mainButton(d).click();
      await expect(d).toBeHidden();
      await expect.poll(async () => (await readRows(page)).length, { message: 'the booking is in the tab' }).toBe(2);
      await newLineShows(fx, event(ago(MIN), 'INTERVIEW_BOOKED', ME, { interviewType: 'TECHNICAL' }), LINES.booked(ME, 'technical'));
    });
  }

  test('AC-7 Notes opened, then the interview rescheduled: choosing Notes again reads again and shows "rescheduled"', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter };
    await notesThenInterviews(fx, futureIv());
    const d = await openReschedule(page, 'CULTURE_FIT');
    await typeDate(d, '26 Nov 2026');
    await mainButton(d, SW.reschedule).click();
    await expect(d).toBeHidden();
    expect(sched!.writes.at(-1)!.status).toBe(200);
    await newLineShows(fx, event(ago(MIN), 'INTERVIEW_RESCHEDULED', ME, { interviewType: 'CULTURE_FIT' }), LINES.rescheduled(ME, 'culture fit'));
  });

  for (const c of CLOSES) {
    test(`AC-7 Notes opened, then the interview closed (${c.action}): choosing Notes again reads again and shows the new line`, async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter }) => {
      const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter };
      await notesThenInterviews(fx, c.make());
      const d = await openAction(page, c.action, c.type);
      await chooseFirstReason(d, c.action);
      await mainButtonOf(d, c.action).click();
      await expect(d).toBeHidden();
      await expect.poll(async () => (await readChosen(page)).text).toContain(c.status);
      await newLineShows(fx, closeRow(c), c.line);
    });

    test(`AC-7 The close dialog (${c.action}) shut with Escape while its save is on the way: once the save lands, choosing Notes reads again and shows the new line`, async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter }) => {
      const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter };
      await notesThenInterviews(fx, c.make());
      const d = await openAction(page, c.action, c.type);
      await chooseFirstReason(d, c.action);
      closer!.refuse({ hold: true });
      await mainButtonOf(d, c.action).click();
      await expect.poll(() => closer!.heldCount, { message: 'the save is on its way' }).toBe(1);
      await page.keyboard.press('Escape');
      await expect(d).toBeHidden();
      closer!.release();
      await expect.poll(async () => (await readChosen(page)).text, { message: 'the save landed' }).toContain(c.status);
      expect(closer!.writes.map((w) => w.status)).toEqual([200]);
      await newLineShows(fx, closeRow(c), c.line);
    });
  }

  test('AC-7 Notes opened, then the last feedback owed saved: choosing Notes again reads again and shows "done by itself"', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter };
    await notesThenInterviews(fx, owedIv([SIPHO()]));
    const s = await openSheet(page);
    await fillSheet(s, { person: 'Sipho Ndlovu', scores: [5, 3], decision: 'Yes', criteria: SNAP });
    await submitOf(s).click();
    await sheetGone(page);
    expect(voter!.posts.map((p) => p.status)).toEqual([201]);
    await newLineShows(fx, event(ago(MIN), 'INTERVIEW_DONE', null, { interviewType: 'FINAL' }), LINES.done('final'));
  });

  test('AC-7 Notes opened, then feedback saved while someone else still owes theirs: choosing Notes again reads the history again; with no new row the old line stands alone', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter };
    await notesThenInterviews(fx, owedIv([SIPHO(), THABO()]));
    const s = await openSheet(page);
    await fillSheet(s, { person: 'Sipho Ndlovu', scores: [5, 3], decision: 'Yes', criteria: SNAP });
    await submitOf(s).click();
    await sheetGone(page);
    expect(voter!.posts.map((p) => p.status)).toEqual([201]);
    await quiet(page);
    await chooseNotes(page);
    await expect.poll(() => events!.reads(BONGANI).length, { message: 'the history is read again' }).toBeGreaterThan(1);
    await expect.poll(() => summaries(page)).toEqual([OLD_LINE]);
  });

  test('AC-7 Every drawer, dialog and sheet shut before anything is sent: choosing Notes reads nothing', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter };
    // One interview that offers every action.
    const x = owedIv([SIPHO()]);
    x.can = canOf('all');
    await notesThenInterviews(fx, x);
    const book = await openSchedule(page);
    await cancelButton(book).click();
    await expect(book).toBeHidden();
    const move = await openReschedule(page, 'FINAL');
    await cancelButton(move).click();
    await expect(drawerOf(page, rescheduleTitle('FINAL'))).toBeHidden();
    for (const [i, a] of (['cancel', 'did_not_happen', 'complete'] as const).entries()) {
      const d = await openAction(page, a, 'FINAL');
      await chooseFirstReason(d, a);
      if (i === 0) await page.keyboard.press('Escape'); else await secondaryOf(d, a).click();
      await expect(dialogOf(page, a, 'FINAL')).toBeHidden();
    }
    const s = await openSheet(page);
    await cancelOf(s).click();
    await sheetGone(page);
    await chooseNotes(page);
    await expect.poll(() => summaries(page)).toEqual([OLD_LINE]);
    await quiet(page);
    expect([sched!.writes.length, closer!.writes.length, voter!.posts.length], 'nothing was sent').toEqual([0, 0, 0]);
    expect(events!.reads(BONGANI), 'the kept history is still the one read').toHaveLength(1);
  });

  test('AC-7 Each interview line is visible, not under the top bar, not covered, not cut off, and nothing scrolls sideways (390 and 1280)', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter };
    const N = 'Nompumelelo Vilakazi-Mahlangu';
    const T = { interviewType: 'CULTURE_FIT' };
    await onNotes(fx, [
      event(ago(1 * HOUR), 'INTERVIEW_BOOKED', N, T),
      event(ago(2 * HOUR), 'INTERVIEW_RESCHEDULED', N, T),
      event('2026-11-17T13:05:00.000Z', 'INTERVIEW_CANCELLED', N, { ...T, reason_code: 'PANEL_NOT_AVAILABLE' }),
      event('2026-11-17T12:05:00.000Z', 'INTERVIEW_DID_NOT_HAPPEN', N, { ...T, reason_code: 'INTERVIEWER_DID_NOT_COME' }),
      event('2026-11-16T12:05:00.000Z', 'INTERVIEW_MARKED_DONE', N, { ...T, reason_code: 'PANEL_MEMBER_CANNOT_GIVE_FEEDBACK' }),
      event('2026-11-16T11:05:00.000Z', 'INTERVIEW_DONE', null, T),
    ], 6);
    const problems = await page.evaluate(async () => {
      const out: string[] = [];
      const width = document.documentElement.clientWidth;
      const bar = document.querySelector('pp-top-navigation')?.getBoundingClientRect();
      if (!bar || !bar.height) out.push('no top bar to compare with');
      for (const el of document.querySelectorAll<HTMLElement>('main .pp-timeline__summary, main .pp-timeline__time, main .pp-timeline__marker')) {
        // A box that clips keeps the scroll the page gave it: scrollIntoView may scroll one and hide the fault.
        const clips: Array<[Element, number, number]> = [];
        for (let a = el.parentElement; a; a = a.parentElement) {
          const cs = getComputedStyle(a);
          if (/hidden|clip/.test(cs.overflowX + cs.overflowY)) clips.push([a, a.scrollTop, a.scrollLeft]);
        }
        el.scrollIntoView({ block: 'center', inline: 'nearest' });
        for (const [a, t, l] of clips) { a.scrollTop = t; a.scrollLeft = l; }
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        const r = el.getBoundingClientRect();
        const label = `${el.className} "${(el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 60)}"`;
        if (!r.width || !r.height || getComputedStyle(el).visibility === 'hidden') { out.push(`${label} is not visible`); continue; }
        if (r.left < -1 || r.right > width + 1) out.push(`${label} is cut off sideways`);
        if (bar && r.top < bar.bottom - 1 && r.bottom > 0) out.push(`${label} is under the top bar`);
        if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX !== 'visible') out.push(`${label} is cut off by its own box`);
        for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
          const cs = getComputedStyle(a);
          if (!/hidden|clip/.test(cs.overflowX + cs.overflowY) && cs.clipPath === 'none') continue;
          const b = a.getBoundingClientRect();
          if (r.top < b.top - 1 || r.bottom > b.bottom + 1 || r.left < b.left - 1 || r.right > b.right + 1) { out.push(`${label} is cut off by ${a.tagName.toLowerCase()}`); break; }
        }
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        if (hit && !el.contains(hit) && !hit.contains(el)) out.push(`${label} is covered by ${hit.tagName.toLowerCase()}`);
      }
      if (document.documentElement.scrollWidth > width + 1) out.push(`the page scrolls sideways (${document.documentElement.scrollWidth} wide)`);
      return out;
    });
    expect(problems).toEqual([]);
    expect(await page.evaluate(() => innerWidth)).toBe(isPhone() ? 390 : 1280);
  });
});

// ================================================================ AC-8 pepla-dev (judged after merge)
test.describe('AC-8 pepla-dev', () => {
  test.skip(!ON_DEV, 'AC-8 runs on pepla-dev only.');
  type DevIds = { candidate: string; cancel: { type: string } };
  const ALL = JSON.parse(readFileSync(join(__dirname, 'support', 'int-ui', 'dev-ids-03.json'), 'utf8')) as Record<string, DevIds>;

  test('AC-8 @pepla-dev The company A HR login opens Notes on this width\'s INT-UI-03 seeded candidate and sees a real stored line "{name} cancelled the {type} interview. Reason: Candidate asked."', async ({ page, signIn, hr }) => {
    const dev = ALL[test.info().project.name]!;
    await signIn.open();
    await signIn.signInAs(hr);
    await expect(page).toHaveURL('/hr');
    await page.goto(`/hire/candidates/${dev.candidate}`);
    await expect(personHeader(page)).toBeVisible();
    await chooseNotes(page);
    await expect(eventsOf(page).first().or(main(page).getByText(NW.empty, { exact: true })).or(main(page).getByText(NW.failed, { exact: true })).first()).toBeVisible({ timeout: 30_000 });
    await expect(main(page).getByText(NW.failed, { exact: true })).toHaveCount(0);
    // The history keeps every earlier run's events, so the test looks for one such line, not an exact list, and pins no name.
    const tail = ` cancelled the ${dev.cancel.type.toLowerCase()} interview. Reason: Candidate asked.`;
    const line = (await readLines(page)).find((l) => l.summary.endsWith(tail));
    expect(line, `a line "{name}${tail}"`).toBeTruthy();
    expect(line!.bold, 'the name, in bold').toBeTruthy();
    expect(line!.summary).toBe(`${line!.bold}${tail}`);
    test.info().annotations.push({ type: 'record', description: page.url() });
  });
});
