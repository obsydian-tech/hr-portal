import type { Locator, Page } from '@playwright/test';
import { ON_DEV, avatarButton, type SignInPage } from './support/fixtures';
import type { CognitoFake } from './support/cognito-fake';
import type { ModulesFake } from './support/mod-02/modules-fake';
import { WHO, enter, iso, quiet, watchErrors, type HireFake } from './support/rec-ui/harness';
import { personHeader, type RecordFake } from './support/rec-ui-02/record';
import { SOURCE, chooseNotes, moved, movedLine, readLines, tab, type EventsFake, type Row } from './support/rec-ui-02/notes';
import { inApp, interviewsDrawn, readChosen, readRows, type InterviewsFake, type Iv } from './support/int-ui/interviews';
import {
  GOOD, SW, anyDrawer, bookedHelp, bookedIv, cancelButton, drawerOf, expect, field, fillBooking, mainButton, openReschedule, openSchedule, rescheduleTitle, test, typeDate,
  type ScheduleFake,
} from './support/int-ui/schedule';

/**
 * NH-480 · The booking or reschedule drawer shut while its save is on the way: once the save lands, the Interviews tab and the Notes history
 * are read again, whatever the answer was; not after sign-out, and not for another candidate.
 * Lock acceptance-lock/nh-480. Spec: onboarding-cards/specs/NH-480.md (AC-1 to AC-8, D-480.1 to D-480.3). Page only.
 * Where the spec is silent, cards/nh-480.md says what these tests take (T-480.1 up).
 *
 * The save is held back by the schedule stand-in (`refuse({ hold: true })`) and let go with `release()`. The history stand-in does not add
 * interview rows by itself, so a test sets the new row once the save has landed.
 *
 * Every test runs at 1280 and 390 wide. Page time is 19 Nov 2026 10:00 in Johannesburg. No test calls Bedrock or any paid AI.
 */

type Fx = {
  page: Page; signIn: SignInPage; cognito: CognitoFake | null; modules: ModulesFake | null; hire: HireFake | null; record: RecordFake | null;
  events: EventsFake | null; interviews: InterviewsFake | null; sched: ScheduleFake | null;
};
type Kind = 'book' | 'reschedule';

const BONGANI = 'cand-bongani';
const TENDAI = 'cand-tendai';
const ME = WHO.recruiterA.full;
const NOW = Date.UTC(2026, 10, 19, 8, 0, 0);
/** A time on a November 2026 day, given in Johannesburg hours. */
const sast = (day: number, hh: number) => iso(Date.UTC(2026, 10, day, hh - 2));

const OLD: Row = moved('2026-11-10T08:00:00.000Z', 'APPLIED', 'INTERVIEW', 'Naledi Zungu');
const OLD_LINE = movedLine('Bongani', 'INTERVIEW', 'Naledi Zungu');
const savedRow = (kind: string, interviewType: string): Row => ({ kind, source: SOURCE.interviews, at: iso(NOW - 60_000), by_name: ME, detail: { interviewType } });
const BOOKED = { row: savedRow('INTERVIEW_BOOKED', 'TECHNICAL'), line: `${ME} booked the technical interview.` };
const RESCHEDULED = { row: savedRow('INTERVIEW_RESCHEDULED', 'CULTURE_FIT'), line: `${ME} rescheduled the culture fit interview.` };

/** Two interviews. The first is the one the person chose; left to itself the page would choose the last, so a lost choice shows. */
const twoInterviews = (): Iv[] => [bookedIv('iv-chosen', sast(23, 10), { type: 'CULTURE_FIT' }), bookedIv('iv-later', sast(27, 10), { type: 'FINAL' })];

// ---------------------------------------------------------------- steps
const summaries = async (page: Page) => (await readLines(page)).map((l) => l.summary);
/** The types of the rows, in order, with the chosen one marked. */
const rows = async (page: Page) => (await readRows(page)).map((r) => `${r.selected ? '> ' : ''}${/Phone screen|Technical|Behavioral|Culture fit|Final/.exec(r.text)?.[0] ?? r.text}`);
const BEFORE = ['> Culture fit', 'Final'];
const WITH_NEW = ['> Culture fit', 'Technical', 'Final'];
/** The page's visible words, one per line. */
const words = async (page: Page) => (await page.locator('app-root').innerText()).split('\n').map((s) => s.trim()).filter(Boolean);

/** Bongani's record with the first interview chosen. Notes was opened once (one read, the old line only); the Interviews tab shows now. */
async function onInterviews(fx: Fx): Promise<void> {
  fx.sched!.set(BONGANI, twoInterviews(), { done: 1, total: 3 });
  fx.sched!.set(TENDAI, [bookedIv('iv-tendai', sast(25, 9), { type: 'PHONE_SCREEN' })]);
  fx.events!.set(BONGANI, [OLD]);
  await enter(fx.page, fx.signIn, fx.cognito, fx.modules, fx.hire, WHO.recruiterA);
  await fx.page.goto(`/hire/candidates/${BONGANI}?tab=interviews&interview=iv-chosen`);
  await expect(personHeader(fx.page)).toBeVisible();
  await interviewsDrawn(fx.page);
  await chooseNotes(fx.page);
  await expect.poll(() => summaries(fx.page)).toEqual([OLD_LINE]);
  expect(fx.events!.reads(BONGANI)).toHaveLength(1);
  await tab(fx.page, 'Interviews').click();
  await interviewsDrawn(fx.page);
  await quiet(fx.page);
  expect(await rows(fx.page)).toEqual(BEFORE);
}
/** Opens the drawer, fills it in and presses its main button. The save is held back; `answer` is what it gets in the end. */
async function sendHeld(fx: Fx, kind: Kind, answer: { status?: number; body?: unknown; thenAbort?: boolean } = {}): Promise<Locator> {
  let d: Locator;
  if (kind === 'book') { d = await openSchedule(fx.page); await fillBooking(d, GOOD); }
  else { d = await openReschedule(fx.page, 'CULTURE_FIT'); await typeDate(d, '26 Nov 2026'); }
  fx.sched!.refuse({ kind, hold: true, ...answer });
  await mainButton(d, kind === 'book' ? SW.schedule : SW.reschedule).click();
  await expect.poll(() => fx.sched!.heldCount, { message: 'the save is on its way' }).toBe(1);
  return d;
}
type Way = 'Cancel' | 'Close' | 'Escape';
async function shut(page: Page, d: Locator, way: Way): Promise<void> {
  if (way === 'Cancel') await cancelButton(d).click();
  else if (way === 'Close') await d.getByRole('button', { name: SW.close, exact: true }).click();
  else await page.keyboard.press('Escape');
  await expect(anyDrawer(page)).toHaveCount(0);
}
/** Lets the save go, and waits until the server has answered it and the page has had time to act on it. */
async function land(fx: Fx, status: number): Promise<void> {
  fx.sched!.release();
  await expect.poll(() => fx.sched!.writes[0]!.status, { message: 'the server has answered the save' }).toBe(status);
  await quiet(fx.page);
}
/** The save's row is in the history now: choosing Notes shows it above the old line, not the kept history. */
async function notesShow(fx: Fx, saved: { row: Row; line: string }): Promise<void> {
  fx.events!.set(BONGANI, [OLD, saved.row]);
  await chooseNotes(fx.page);
  await expect.poll(() => summaries(fx.page), { message: 'the new line, above the old one' }).toEqual([saved.line, OLD_LINE]);
}
const nothingOpen = async (page: Page) => {
  await expect(page.getByRole('dialog'), 'no drawer or dialog').toHaveCount(0);
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
};
/** Words that a message would add: every line on the page now that was not there before, without the lines the interviews themselves draw. */
const newWords = (before: string[], after: string[], drawn: RegExp) => after.filter((l) => !before.includes(l) && !drawn.test(l));

test.beforeEach(() => test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the fake API.'));

// ================================================================ AC-1 Booking
test.describe('AC-1 Booking', () => {
  for (const way of ['Cancel', 'Close', 'Escape'] as const) {
    test(`AC-1 Booked, and the drawer shut with ${way} while the save is on its way: once it lands the tab shows the new interview, the chosen one stays chosen, the interviews were read once more, nothing opens, and Notes shows "booked"`, async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched }) => {
      const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched };
      const errors = watchErrors(page);
      await onInterviews(fx);
      const before = await words(page);
      const d = await sendHeld(fx, 'book');
      await shut(page, d, way);
      const reads = interviews!.reads(BONGANI).length;
      await land(fx, 201);
      await expect.poll(() => rows(page), { message: 'the new interview, and the same one chosen' }).toEqual(WITH_NEW);
      expect((await readChosen(page)).text).toContain('Culture fit');
      expect(interviews!.reads(BONGANI).length - reads, 'the interviews were read once more').toBe(1);
      expect(sched!.writes.map((w) => [w.kind, w.status]), 'one booking was sent').toEqual([['book', 201]]);
      await nothingOpen(page);
      expect(newWords(before, await words(page), /Technical|24 Nov 2026|Durban depot/), 'no message').toEqual([]);
      await notesShow(fx, BOOKED);
      expect(errors, 'no console error').toEqual([]);
    });
  }
});

// ================================================================ AC-2 Reschedule
test.describe('AC-2 Reschedule', () => {
  test('AC-2 Rescheduled, and the drawer shut with Escape while the save is on its way: once it lands the tab shows the new date, the interviews were read once more, nothing opens, and Notes shows "rescheduled"', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched };
    await onInterviews(fx);
    const before = await words(page);
    expect((await readChosen(page)).text).toContain('23 Nov 2026');
    const d = await sendHeld(fx, 'reschedule');
    await shut(page, d, 'Escape');
    const reads = interviews!.reads(BONGANI).length;
    await land(fx, 200);
    await expect.poll(async () => (await readChosen(page)).text, { message: 'the new date' }).toContain('26 Nov 2026');
    expect((await readChosen(page)).text).not.toContain('23 Nov 2026');
    expect(await rows(page), 'the same one chosen').toEqual(BEFORE);
    expect(interviews!.reads(BONGANI).length - reads, 'the interviews were read once more').toBe(1);
    expect(sched!.writes.map((w) => [w.kind, w.status]), 'one reschedule was sent').toEqual([['reschedule', 200]]);
    await nothingOpen(page);
    expect(newWords(before, await words(page), /26 Nov 2026/), 'no message').toEqual([]);
    await notesShow(fx, RESCHEDULED);
  });
});

// ================================================================ AC-3 Answer lost
test.describe('AC-3 Answer lost', () => {
  for (const kind of ['book', 'reschedule'] as const) {
    test(`AC-3 The drawer shut, then the connection drops after the server saved (${kind}): the tab shows what was saved, and so does Notes`, async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched }) => {
      const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched };
      await onInterviews(fx);
      const d = await sendHeld(fx, kind, { thenAbort: true });
      await shut(page, d, 'Escape');
      await land(fx, kind === 'book' ? 201 : 200);
      if (kind === 'book') await expect.poll(() => rows(page), { message: 'the new interview' }).toEqual(WITH_NEW);
      else await expect.poll(async () => (await readChosen(page)).text, { message: 'the new date' }).toContain('26 Nov 2026');
      await nothingOpen(page);
      await expect(page.getByText(SW.saveFail, { exact: true })).toHaveCount(0);
      await notesShow(fx, kind === 'book' ? BOOKED : RESCHEDULED);
    });
  }

  test('AC-3 The drawer shut, then a gateway error (504) although the server saved: the tab shows the new interview, and so does Notes', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched };
    await onInterviews(fx);
    const d = await sendHeld(fx, 'book', { status: 504, body: { message: 'Endpoint request timed out' } });
    await shut(page, d, 'Escape');
    // The stand-in saves nothing when it refuses, so the test puts the saved booking in the list.
    const [chosen, later] = twoInterviews();
    sched!.set(BONGANI, [chosen!, bookedIv('iv-saved', sast(24, 10)), later!], { done: 1, total: 3 });
    await land(fx, 504);
    await expect.poll(() => rows(page), { message: 'the new interview' }).toEqual(WITH_NEW);
    await nothingOpen(page);
    await expect(page.getByText(SW.saveFail, { exact: true })).toHaveCount(0);
    await notesShow(fx, BOOKED);
  });
});

// ================================================================ AC-4 Refused
test.describe('AC-4 Refused', () => {
  const REFUSALS: Array<{ kind: Kind; status: number; code?: string }> = [
    { kind: 'book', status: 500 }, { kind: 'book', status: 409, code: 'TYPE_ALREADY_BOOKED' }, { kind: 'reschedule', status: 409, code: 'HAS_FEEDBACK' },
  ];
  for (const r of REFUSALS) {
    test(`AC-4 The drawer shut, then the server refuses (${r.kind}, ${r.code ?? r.status}): the page says what it said before, and no drawer or message opens`, async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched }) => {
      const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched };
      await onInterviews(fx);
      const before = await words(page);
      const d = await sendHeld(fx, r.kind, { status: r.status, ...(r.code ? { body: { error: 'Conflict', code: r.code } } : {}) });
      await shut(page, d, 'Escape');
      await land(fx, r.status);
      await interviewsDrawn(page);
      expect(await rows(page)).toEqual(BEFORE);
      expect(await words(page), 'nothing on the page changed').toEqual(before);
      await nothingOpen(page);
      expect(sched!.writes, 'not sent again').toHaveLength(1);
    });
  }
});

// ================================================================ AC-5 Opened again
test.describe('AC-5 Opened again', () => {
  test('AC-5 The drawer opened again and a note typed before the first save lands: it stays open, the note stays, the type just booked is listed as already booked, and it can still be sent', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched };
    await onInterviews(fx);
    await shut(page, await sendHeld(fx, 'book'), 'Escape');
    const d = await openSchedule(page);
    await expect(d.getByText(bookedHelp(['Culture fit', 'Final']), { exact: true }), 'the first save has not landed').toBeVisible();
    await field(d, SW.note).fill('Bring your licence.');
    await land(fx, 201);
    await expect(d).toBeVisible();
    await expect(d.getByText(bookedHelp(['Technical', 'Culture fit', 'Final']), { exact: true }), 'the type just booked').toBeVisible();
    await expect(field(d, SW.note)).toHaveValue('Bring your licence.');
    await expect(d.getByText(SW.saveFail, { exact: true })).toHaveCount(0);
    // The second opening is a booking of its own.
    await fillBooking(d, { ...GOOD, type: 'Phone screen', time: '14:00' });
    await expect(field(d, SW.note)).toHaveValue('Bring your licence.');
    await mainButton(d).click();
    await expect(d).toBeHidden();
    await expect.poll(async () => (await readRows(page)).length).toBe(4);
    expect(sched!.writes.map((w) => [(w.body as { type: string }).type, w.status])).toEqual([['TECHNICAL', 201], ['PHONE_SCREEN', 201]]);
  });
});

// ================================================================ AC-6 Signed out
test.describe('AC-6 Signed out', () => {
  for (const shutFirst of [true, false]) {
    test(`AC-6 Signed out while the save is on its way (the drawer ${shutFirst ? 'shut first' : 'still open'}): when it lands no interviews and no history are read`, async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched }) => {
      const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched };
      await onInterviews(fx);
      const d = await sendHeld(fx, 'book');
      if (shutFirst) await shut(page, d, 'Escape');
      // An open drawer covers the account menu, so the clicks go straight to it, as in INT-UI-02 and INT-UI-03.
      await avatarButton(page).dispatchEvent('click');
      await page.getByRole('menuitem', { name: 'Sign out', exact: true }).dispatchEvent('click');
      await expect(page).toHaveURL(/\/sign-in/);
      const reads = [interviews!.reads().length, events!.reads().length];
      await land(fx, 201);
      expect([interviews!.reads().length, events!.reads().length], 'nothing is read').toEqual(reads);
      await expect(page).toHaveURL(/\/sign-in/);
    });
  }
});

// ================================================================ AC-7 Another candidate
test.describe('AC-7 Another candidate', () => {
  for (const kind of ['book', 'reschedule'] as const) {
    test(`AC-7 Another candidate opened after shutting the drawer (${kind}): when the save lands, that candidate's interviews are not read a second time and the page stays as it was`, async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched }) => {
      const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched };
      await onInterviews(fx);
      await shut(page, await sendHeld(fx, kind), 'Escape');
      await inApp(page, `/hire/candidates/${TENDAI}?tab=interviews`);
      await expect.poll(() => rows(page)).toEqual(['> Phone screen']);
      await quiet(page);
      const before = await words(page);
      const reads = interviews!.reads().length;
      expect(interviews!.reads(TENDAI)).toHaveLength(1);
      await land(fx, kind === 'book' ? 201 : 200);
      expect(interviews!.reads(TENDAI), 'read once in all').toHaveLength(1);
      expect(interviews!.reads().length, 'nobody else\'s are read either').toBe(reads);
      expect(await words(page)).toEqual(before);
      await nothingOpen(page);
    });
  }
});

// ================================================================ AC-8 Nothing sent
test.describe('AC-8 Nothing sent', () => {
  test('AC-8 Each drawer shut before anything is sent, with Cancel, Close and Escape, also after a press that only found empty fields: no interviews and no history are read again', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched };
    await onInterviews(fx);
    const reads = interviews!.reads().length;
    for (const way of ['Cancel', 'Close', 'Escape'] as const) {
      const book = await openSchedule(page);
      await field(book, SW.note).fill('Not sent');
      if (way === 'Close') { await mainButton(book).click(); await expect(book.getByText(SW.typeEmpty).first()).toBeVisible(); }
      await shut(page, book, way);
      const move = await openReschedule(page, 'CULTURE_FIT');
      await typeDate(move, '26 Nov 2026');
      await shut(page, move, way);
      await expect(drawerOf(page, rescheduleTitle('CULTURE_FIT'))).toHaveCount(0);
    }
    await quiet(page);
    expect(sched!.writes, 'nothing was sent').toEqual([]);
    expect(interviews!.reads().length, 'the interviews are not read again').toBe(reads);
    expect(await rows(page)).toEqual(BEFORE);
    await chooseNotes(page);
    await expect.poll(() => summaries(page)).toEqual([OLD_LINE]);
    await quiet(page);
    expect(events!.reads(BONGANI), 'the kept history is still the one read').toHaveLength(1);
  });
});
