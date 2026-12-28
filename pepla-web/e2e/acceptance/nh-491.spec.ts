import type { Locator, Page } from '@playwright/test';
import { ON_DEV, avatarButton, type SignInPage } from './support/fixtures';
import type { CognitoFake } from './support/cognito-fake';
import type { ModulesFake } from './support/mod-02/modules-fake';
import { WHO, enter, iso, quiet, watchErrors, type HireFake } from './support/rec-ui/harness';
import { personHeader, type RecordFake } from './support/rec-ui-02/record';
import { tab, type EventsFake } from './support/rec-ui-02/notes';
import { IW, canOf, inApp, interviewsDrawn, interviewsRegion, iv, person, readRows, rowsOf, type InterviewsFake, type Iv } from './support/int-ui/interviews';
import {
  GOOD, SW, anyDrawer, bookedIv, cancelButton, fillBooking, mainButton, openReschedule, openSchedule, rescheduleButton, scheduleButton, typeDate,
  type ScheduleFake,
} from './support/int-ui/schedule';
import { REASONS, anyDialog, mainButtonOf, menuName, openAction, openerOf, reasonOf, type Action, type CloseFake } from './support/int-ui/close';
import { FW, captureButton, expect, fillSheet, picker, sheetOf, submitOf, test, type Snapshot, type VoteFake } from './support/rec-ui-03/capture';

/**
 * NH-491 · Keyboard focus after the Interviews tab is read again: once the tab is drawn again, focus goes back to the button or row it was
 * on, or to the button that opened the drawer or dialog; if that is gone, to the chosen interview; if the list is gone, to "Try again".
 * Focus is only put back, never taken: a first read, a person who moved focus, sign-out, another candidate or address, and an old opener
 * move nothing. The loading look stays.
 * Lock acceptance-lock/nh-491. Spec: onboarding-cards/specs/NH-491.md (AC-1 to AC-10, D-491.1 to D-491.4, spec check round 1 F-1 to F-3).
 * Page only. Where the spec is silent, cards/nh-491.md says what these tests take (T-491.1 up).
 *
 * A save is held back by its stand-in (`refuse({ hold: true })`) and let go with `release()`.
 * Every test runs at 1280 and 390 wide. Page time is 19 Nov 2026 10:00 in Johannesburg. No test calls Bedrock or any paid AI.
 */

type Fx = {
  page: Page; signIn: SignInPage; cognito: CognitoFake | null; modules: ModulesFake | null; hire: HireFake | null; record: RecordFake | null;
  events: EventsFake | null; interviews: InterviewsFake | null; sched: ScheduleFake | null; closer: CloseFake | null; voter: VoteFake | null;
};

const BONGANI = 'cand-bongani';
const TENDAI = 'cand-tendai';
/** A time on a November 2026 day, given in Johannesburg hours. */
const sast = (day: number, hh: number) => iso(Date.UTC(2026, 10, day, hh - 2));
const SIPHO = () => person('Sipho Ndlovu', 'WAITING', { person_id: 'sub-a-sipho' });
const CRITERIA: Snapshot = [{ key: 'forklift_safety', label: 'Forklift safety' }, { key: 'route_planning', label: 'Route planning' }];

/** T-491.1 The chosen interview is the middle one of three: neither the first row nor the one the page chooses by itself (the last), so focus
 *  on the wrong row shows. */
const FUTURE = { type: 'CULTURE_FIT', words: 'Culture fit', make: (): Iv => bookedIv('iv-chosen', sast(23, 10), { type: 'CULTURE_FIT' }) };
/** An interview that has started: it can be marked as done or as did not happen, and feedback can be given. */
const STARTED = {
  type: 'PHONE_SCREEN', words: 'Phone screen',
  make: (): Iv => iv('iv-chosen', sast(18, 9), 'SCHEDULED', { type: 'PHONE_SCREEN', sequence: 1, can: canOf({ did_not_happen: true, mark_done: true, capture_feedback: true }), panel: [SIPHO()] }),
};
const ON: Record<Action | 'feedback', typeof FUTURE> = { cancel: FUTURE, did_not_happen: STARTED, complete: STARTED, feedback: STARTED };
const LATER = () => bookedIv('iv-later', sast(27, 10), { type: 'FINAL' });
/** The row above the chosen one: before it in time. */
const FIRST = (chosen: Iv) => bookedIv('iv-first', chosen.type === 'PHONE_SCREEN' ? sast(17, 10) : sast(21, 10), { type: 'BEHAVIORAL' });
const at = (id = 'iv-chosen', who = BONGANI) => `/hire/candidates/${who}?tab=interviews&interview=${id}`;

// ---------------------------------------------------------------- where focus is
/** T-491.2 "Nothing has focus": the page itself (or nothing at all) is the focused element. */
const onNothing = (page: Page) => page.evaluate(() => !document.activeElement || document.activeElement === document.body);
/** Waits long enough for any focus the page puts back to have landed (the page's own timers are 50 ms; a render or two). */
const settle = async (page: Page) => { await quiet(page); await page.waitForTimeout(300); };
async function expectNothing(page: Page, why: string): Promise<void> {
  await settle(page);
  expect(await onNothing(page), `${why}: nothing has focus`).toBe(true);
}
/** Marks the element that has focus now, to check later that it still has it. */
const mark = (page: Page) => page.evaluate(() => { (window as unknown as { was?: Element | null }).was = document.activeElement; });
const stillMarked = (page: Page) => page.evaluate(() => { const w = (window as unknown as { was?: Element | null }).was; return !!w && w === document.activeElement && w.isConnected; });
/** The chosen row in the list: the one drawn as chosen. Focus is on it, or on something inside it, and it shows these words. */
async function expectOnChosenRow(page: Page, words: string): Promise<void> {
  await expect.poll(async () => {
    const rows = await readRows(page);
    const chosen = rows.findIndex((r) => r.selected);
    const inRow = await rowsOf(page).evaluateAll((lis) => lis.findIndex((li) => li.isConnected && li.contains(document.activeElement)));
    return { focusedRow: inRow, chosenRow: chosen, words: rows[chosen]?.text.includes(words) ?? false };
  }, { message: 'focus is on the chosen interview in the list' }).toEqual({ focusedRow: expect.any(Number), chosenRow: expect.any(Number), words: true });
  const r = await readRows(page);
  const focused = await rowsOf(page).evaluateAll((lis) => lis.findIndex((li) => li.contains(document.activeElement)));
  expect(focused, 'focus is in a row of the list').toBeGreaterThanOrEqual(0);
  expect(focused, 'the chosen row, not another one').toBe(r.findIndex((x) => x.selected));
}

/** Focus is not taken out of an open drawer or dialog: it is inside it, or on nothing, never on the page behind it. */
const notTakenFrom = (open: Locator) => open.evaluate((el) => { const a = document.activeElement; return !a || a === document.body || el.contains(a); });

// ---------------------------------------------------------------- what the page shows
const rows = async (page: Page) => (await readRows(page)).map((r) => `${r.selected ? '> ' : ''}${/Phone screen|Technical|Behavioral|Culture fit|Final/.exec(r.text)?.[0] ?? r.text}`);
const words = async (page: Page) => (await page.locator('body').innerText()).split('\n').map((s) => s.trim()).filter(Boolean);
/** Lines on the page now that were not there before, without the lines the interviews themselves draw. */
const newWords = (before: string[], after: string[], drawn: RegExp) => after.filter((l) => !before.includes(l) && !drawn.test(l));
async function nothingOpen(page: Page): Promise<void> {
  await expect(anyDrawer(page), 'no drawer').toHaveCount(0);
  await expect(anyDialog(page), 'no close dialog').toHaveCount(0);
  await expect(page.getByRole('dialog'), 'nothing else open').toHaveCount(0);
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
}
const tryAgain = (page: Page) => page.getByRole('main').getByText(IW.failed, { exact: true }).locator('xpath=ancestor::*[contains(@class,"pp-section-message")][1]').getByRole('button', { name: IW.tryAgain, exact: true });
/** T-491.3 Focus on nothing, as when the place that had it was taken off the page. A click on plain words does not do this here: it puts
 *  focus on the page's main area (it can take focus), so the tests let go of focus instead. */
async function loseFocus(page: Page): Promise<void> {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  expect(await onNothing(page), 'focus is on nothing').toBe(true);
}

// ---------------------------------------------------------------- steps
async function signedIn(fx: Fx, first: Iv = FUTURE.make()): Promise<void> {
  fx.voter!.snapshot('iv-chosen', CRITERIA);
  fx.sched!.set(BONGANI, [FIRST(first), first, LATER()], { done: 1, total: 3 });
  fx.sched!.set(TENDAI, [bookedIv('iv-tendai', sast(25, 9), { type: 'PHONE_SCREEN' })]);
  fx.events!.set(BONGANI, []);
  await enter(fx.page, fx.signIn, fx.cognito, fx.modules, fx.hire, WHO.recruiterA);
}
/** Bongani's record by its address, the Interviews tab drawn with the first interview chosen. */
async function onTab(fx: Fx, first?: Iv): Promise<void> {
  await signedIn(fx, first);
  await fx.page.goto(at());
  await expect(personHeader(fx.page)).toBeVisible();
  await interviewsDrawn(fx.page);
  await settle(fx.page);
}
/** Opens the booking drawer, fills it in and presses its main button; the save is held back. */
async function bookHeld(fx: Fx, answer: { status?: number; body?: unknown } = {}): Promise<Locator> {
  const d = await openSchedule(fx.page);
  await fillBooking(d, GOOD);
  fx.sched!.refuse({ kind: 'book', hold: true, ...answer });
  await mainButton(d, SW.schedule).click();
  await expect.poll(() => fx.sched!.heldCount, { message: 'the save is on its way' }).toBe(1);
  return d;
}
async function rescheduleHeld(fx: Fx): Promise<Locator> {
  const d = await openReschedule(fx.page, 'CULTURE_FIT');
  await typeDate(d, '26 Nov 2026');
  fx.sched!.refuse({ kind: 'reschedule', hold: true });
  await mainButton(d, SW.reschedule).click();
  await expect.poll(() => fx.sched!.heldCount, { message: 'the save is on its way' }).toBe(1);
  return d;
}
/** Opens the close dialog for the chosen interview, chooses the first reason and presses its main button; the save is held back. */
async function closeHeld(fx: Fx, a: Action, answer: { status?: number; body?: unknown } = {}): Promise<Locator> {
  const d = await openAction(fx.page, a, ON[a].type);
  const reason = reasonOf(d, REASONS[a][0]![1]);
  await reason.check();
  await expect(reason).toBeChecked();
  fx.closer!.refuse({ hold: true, ...answer });
  await mainButtonOf(d, a).click();
  await expect.poll(() => fx.closer!.heldCount, { message: 'the save is on its way' }).toBe(1);
  return d;
}
type Way = 'Cancel' | 'Close' | 'Escape';
async function shutDrawer(page: Page, d: Locator, way: Way): Promise<void> {
  if (way === 'Cancel') await cancelButton(d).click();
  else if (way === 'Close') await d.getByRole('button', { name: SW.close, exact: true }).click();
  else await page.keyboard.press('Escape');
  await expect(anyDrawer(page)).toHaveCount(0);
}
async function shutDialog(page: Page): Promise<void> {
  await page.keyboard.press('Escape');
  await expect(anyDialog(page)).toHaveCount(0);
}
/** Lets the held save go and waits until the server has answered it and the tab has been drawn again. */
async function landBooking(fx: Fx, status: number): Promise<void> {
  fx.sched!.release();
  await expect.poll(() => fx.sched!.writes.at(-1)?.status, { message: 'the server has answered the save' }).toBe(status);
  await interviewsDrawn(fx.page);
}
async function landClose(fx: Fx, status = 200): Promise<void> {
  fx.closer!.release();
  await expect.poll(() => fx.closer!.writes.at(-1)?.status, { message: 'the server has answered the save' }).toBe(status);
  await interviewsDrawn(fx.page);
}
/** The browser goes back one entry and the page stays loaded. */
async function goBack(page: Page): Promise<void> {
  await page.evaluate(() => { (window as unknown as { still?: boolean }).still = true; });
  await page.evaluate(() => history.back());
  await quiet(page);
  expect(await page.evaluate(() => (window as unknown as { still?: boolean }).still), 'the page was not loaded afresh').toBe(true);
}
/** Two addresses of Bongani in one page: first the later interview chosen, then (in the app) the first one. Back goes to the first address. */
async function twoAddresses(fx: Fx, first?: Iv): Promise<void> {
  await signedIn(fx, first);
  await fx.page.goto(at('iv-later'));
  await interviewsDrawn(fx.page);
  await inApp(fx.page, at());
  await expect.poll(async () => (await rows(fx.page)).find((r) => r.startsWith('>')), { message: 'the second address chose the first interview' }).toMatch(/^> /);
  await expect.poll(async () => (await readRows(fx.page)).find((r) => r.selected)?.text ?? '').toContain((first ? STARTED : FUTURE).words);
  await settle(fx.page);
}
/** Back on the first address: the later interview chosen, nothing open. */
async function onFirstAddress(page: Page): Promise<void> {
  await expect.poll(async () => (await rows(page)).find((r) => r.startsWith('>')), { message: 'the first address chose the final interview' }).toBe('> Final');
  await nothingOpen(page);
}
async function openSheet(page: Page): Promise<Locator> {
  await captureButton(page).click();
  const s = sheetOf(page, FW.title('Bongani', 'Mthembu'));
  await expect(picker(s)).toBeVisible();
  // The drawer slides in, and the Decision radios are checked with `force`: wait until it stands still inside the window.
  await expect.poll(() => s.evaluate((el) => new Promise<boolean>((done) => {
    const a = el.getBoundingClientRect();
    requestAnimationFrame(() => requestAnimationFrame(() => { const b = el.getBoundingClientRect(); done(Math.abs(a.x - b.x) < 0.5 && Math.abs(a.y - b.y) < 0.5 && b.right <= innerWidth + 1); }));
  })), { message: 'the sheet has stopped moving' }).toBe(true);
  return s;
}

test.beforeEach(() => test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the stand-ins.'));

// ================================================================ AC-1 Normal booking
test.describe('AC-1 Normal booking', () => {
  test('AC-1 A booking saved the normal way: once the tab is drawn again, focus is on "Schedule an interview"', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter };
    await onTab(fx);
    const d = await openSchedule(page);
    await fillBooking(d, GOOD);
    await mainButton(d, SW.schedule).click();
    await expect(anyDrawer(page)).toHaveCount(0);
    await expect.poll(async () => (await readRows(page)).length, { message: 'the new interview shows' }).toBe(4);
    await expect(scheduleButton(page)).toBeFocused();
  });
});

// ================================================================ AC-2 Booking shut while it saves
test.describe('AC-2 Booking shut while it saves', () => {
  for (const way of ['Cancel', 'Close', 'Escape'] as const) {
    test(`AC-2 The booking drawer shut with ${way} while the save is on its way: once it lands and the tab is drawn again, focus is on "Schedule an interview"`, async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter }) => {
      const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter };
      await onTab(fx);
      await shutDrawer(page, await bookHeld(fx), way);
      await landBooking(fx, 201);
      await expect(scheduleButton(page)).toBeFocused();
    });
  }
});

test.describe('AC-2 Same row', () => {
  test('AC-2 The booking drawer shut, then focus moved to a row that is not the chosen one before the save lands: once the tab is drawn again, focus is on that same row (spec step 2)', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter };
    await onTab(fx);
    await shutDrawer(page, await bookHeld(fx), 'Escape');
    await rowsOf(page).first().focus();
    await expect(rowsOf(page).first()).toBeFocused();
    await landBooking(fx, 201);
    await expect.poll(async () => (await readRows(page)).length, { message: 'the new interview shows' }).toBe(4);
    await expect.poll(() => rows(page), { message: 'the chosen one is still chosen' }).toEqual(['Behavioral', '> Culture fit', 'Technical', 'Final']);
    await expect(rowsOf(page).first(), 'the same row as before, the first one').toBeFocused();
    expect((await readRows(page))[0]!.text).toContain('Behavioral');
  });
});

// ================================================================ AC-3 Reschedule shut while it saves
test.describe('AC-3 Reschedule shut while it saves', () => {
  test('AC-3 The reschedule drawer shut with Escape while the save is on its way: once it lands and the tab is drawn again, focus is on "Reschedule"', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter };
    await onTab(fx);
    await shutDrawer(page, await rescheduleHeld(fx), 'Escape');
    await landBooking(fx, 200);
    await expect.poll(async () => (await readRows(page)).find((r) => r.selected)?.text ?? '').toContain('26 Nov 2026');
    await expect(rescheduleButton(page)).toBeFocused();
  });
});

// ================================================================ AC-4 Close dialog shut while it saves
test.describe('AC-4 Close dialog shut while it saves', () => {
  for (const a of ['cancel', 'did_not_happen', 'complete'] as const) {
    test(`AC-4 The close dialog (${a}) shut with Escape while the save is on its way: once it lands and the tab is drawn again, focus is on the chosen interview in the list`, async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter }) => {
      const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter };
      await onTab(fx, ON[a].make());
      await closeHeld(fx, a);
      await shutDialog(page);
      await landClose(fx);
      await expectOnChosenRow(page, ON[a].words);
    });
  }
});

// ================================================================ AC-5 Close dialog refused, then shut
test.describe('AC-5 Close dialog refused, then shut', () => {
  for (const a of ['cancel', 'complete'] as const) {
    test(`AC-5 The close dialog (${a}) refused, the tab read while it stays open, then shut with Escape: focus is on the button that opened it ("More actions ..." at 1280, the action's own button at 390)`, async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter }) => {
      const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter };
      await onTab(fx, ON[a].make());
      const reads = interviews!.reads(BONGANI).length;
      const d = await closeHeld(fx, a, { status: 409, body: { error: 'Conflict', code: a === 'cancel' ? 'NOT_CANCELLABLE' : 'NOT_ALLOWED_NOW' } });
      fx.closer!.release();
      await expect.poll(() => fx.closer!.writes.at(-1)?.status).toBe(409);
      await expect.poll(() => interviews!.reads(BONGANI).length - reads, { message: 'the tab was read while the dialog stays open' }).toBeGreaterThan(0);
      await expect(d).toBeVisible();
      await settle(page);
      expect(await notTakenFrom(d), 'while the dialog is open, focus is not put on the page behind it').toBe(true);
      await shutDialog(page);
      const opener = openerOf(page, a);
      await expect(opener, 'the button that opened it is still there').toBeVisible();
      await expect(opener).toBeFocused();
      if (test.info().project.name === 'desktop-1280') await expect(opener).toHaveAccessibleName(menuName(ON[a].type));
    });
  }
});

// ================================================================ AC-6 Refused as already booked, then Cancel
test.describe('AC-6 Refused as already booked', () => {
  for (const way of ['Cancel', 'Escape'] as const) {
    test(`AC-6 A booking refused as already booked (the drawer reads the tab and stays open), then shut with ${way}: focus is on "Schedule an interview"`, async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter }) => {
      const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter };
      await onTab(fx);
      const reads = interviews!.reads(BONGANI).length;
      const d = await bookHeld(fx, { status: 409, body: { error: 'Conflict', code: 'TYPE_ALREADY_BOOKED' } });
      await landBooking(fx, 409);
      await expect.poll(() => interviews!.reads(BONGANI).length - reads, { message: 'the drawer read the tab' }).toBeGreaterThan(0);
      await expect(d).toBeVisible();
      await settle(page);
      expect(await notTakenFrom(d), 'while the drawer is open, focus is not put on the page behind it').toBe(true);
      await shutDrawer(page, d, way);
      await expect(scheduleButton(page)).toBeFocused();
    });
  }
});

// ================================================================ AC-7 Try again
test.describe('AC-7 Try again', () => {
  test('AC-7 The tab could not be loaded; "Try again" pressed with the keyboard and the read works: focus is on the chosen interview in the list', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter };
    await signedIn(fx);
    interviews!.refuse({ status: 500 });
    await page.goto(at());
    await expect(tryAgain(page)).toBeVisible();
    await tryAgain(page).focus();
    await page.keyboard.press('Enter');
    await expect.poll(() => rowsOf(page).count(), { message: 'the list shows' }).toBe(3);
    await expectOnChosenRow(page, FUTURE.words);
  });

  test('AC-7 "Try again" pressed with the keyboard and the second read fails too: focus is on "Try again"', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter };
    await signedIn(fx);
    interviews!.refuse({ status: 500, once: false });
    await page.goto(at());
    await expect(tryAgain(page)).toBeVisible();
    await tryAgain(page).focus();
    await page.keyboard.press('Enter');
    await expect.poll(() => interviews!.reads(BONGANI).length, { message: 'read a second time' }).toBe(2);
    await expect(tryAgain(page)).toBeVisible();
    await expect(tryAgain(page)).toBeFocused();
  });
});

// ================================================================ AC-8 First booking
test.describe('AC-8 First booking', () => {
  test('AC-8 No interviews yet; booked from the empty tab\'s "Schedule an interview": the empty look is gone and focus is on "Schedule an interview" under the new list', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter };
    await enter(page, signIn, cognito, modules, hire, WHO.recruiterA);
    sched!.set(BONGANI, [], { done: 0, total: 3 });
    events!.set(BONGANI, []);
    await page.goto(`/hire/candidates/${BONGANI}?tab=interviews`);
    await expect(page.getByRole('main').getByText(IW.empty, { exact: true })).toBeVisible();
    await settle(page);
    const d = await openSchedule(page);
    await fillBooking(d, GOOD);
    await mainButton(d).click();
    await expect(anyDrawer(page)).toHaveCount(0);
    await expect.poll(() => rowsOf(page).count(), { message: 'the new interview shows' }).toBe(1);
    await expect(page.getByRole('main').getByText(IW.empty, { exact: true }), 'the empty look is gone').toHaveCount(0);
    await expect(scheduleButton(page)).toBeFocused();
  });
});

// ================================================================ AC-9 Guards
test.describe('AC-9 Guards', () => {
  test('AC-9 (a) The page opened by its address (first read): focus is not moved', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter };
    await onTab(fx);
    await expectNothing(page, 'after the first read');
  });

  test('AC-9 (b) The booking drawer shut, then focus moved to the "Interviews" tab button before the save lands: it stays there', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter };
    await onTab(fx);
    await shutDrawer(page, await bookHeld(fx), 'Escape');
    await tab(page, 'Interviews').focus();
    await mark(page);
    await landBooking(fx, 201);
    await settle(page);
    expect(await stillMarked(page), 'focus stays on the "Interviews" tab button').toBe(true);
  });

  test('AC-9 (b) The booking drawer shut, then the Notes tab chosen before the save lands: focus stays on the "Notes" tab button and Notes stays chosen', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter };
    await onTab(fx);
    await shutDrawer(page, await bookHeld(fx), 'Escape');
    await tab(page, 'Notes').click();
    await expect(tab(page, 'Notes')).toHaveAttribute('aria-selected', 'true');
    await tab(page, 'Notes').focus();
    await mark(page);
    fx.sched!.release();
    await expect.poll(() => fx.sched!.writes.at(-1)?.status).toBe(201);
    await settle(page);
    expect(await stillMarked(page), 'focus stays on the "Notes" tab button').toBe(true);
    await expect(tab(page, 'Notes')).toHaveAttribute('aria-selected', 'true');
  });

  test('AC-9 (b) The save has landed and the tab is still being read when focus is moved to the "Interviews" tab button: once the tab is drawn, it stays there', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter };
    await onTab(fx);
    await shutDrawer(page, await bookHeld(fx), 'Escape');
    await expect(scheduleButton(page), 'focus went back to the button that opened the drawer').toBeFocused();
    interviews!.refuse({ hold: true });
    fx.sched!.release();
    await expect.poll(() => interviews!.heldCount ?? 0, { message: 'the tab is being read' }).toBe(1);
    await tab(page, 'Interviews').focus();
    await mark(page);
    interviews!.release();
    await expect.poll(async () => (await readRows(page)).length, { message: 'the new interview shows' }).toBe(4);
    await settle(page);
    expect(await stillMarked(page), 'focus stays on the "Interviews" tab button').toBe(true);
  });

  test('AC-9 (c) The booking drawer shut, then opened again before the first save lands: focus stays where it is in the drawer', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter };
    await onTab(fx);
    await shutDrawer(page, await bookHeld(fx), 'Escape');
    const d = await openSchedule(page);
    await settle(page);
    expect(await d.evaluate((el) => el.contains(document.activeElement)), 'focus is in the drawer').toBe(true);
    await mark(page);
    await landBooking(fx, 201);
    await settle(page);
    await expect(d).toBeVisible();
    expect(await stillMarked(page), 'focus stays where it was in the drawer').toBe(true);
  });

  test('AC-9 (d) Signed out while the save is on its way: when it lands, focus is not moved', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter };
    await onTab(fx);
    await shutDrawer(page, await bookHeld(fx), 'Escape');
    await avatarButton(page).dispatchEvent('click');
    await page.getByRole('menuitem', { name: 'Sign out', exact: true }).dispatchEvent('click');
    await expect(page).toHaveURL(/\/sign-in/);
    await settle(page);
    await mark(page);
    fx.sched!.release();
    await expect.poll(() => fx.sched!.writes.at(-1)?.status).toBe(201);
    await settle(page);
    await expect(page).toHaveURL(/\/sign-in/);
    expect(await stillMarked(page), 'focus is where the sign-in page put it').toBe(true);
  });

  for (const kind of ['book', 'cancel'] as const) {
    test(`AC-9 (e) Another candidate opened before the save lands (${kind}): focus is not moved, on that page's first read or when the save lands`, async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter }) => {
      const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter };
      await onTab(fx);
      if (kind === 'book') await shutDrawer(page, await bookHeld(fx), 'Escape');
      else { await closeHeld(fx, 'cancel'); await shutDialog(page); }
      await inApp(page, at('iv-tendai', TENDAI));
      await expect(personHeader(page)).toContainText('Tendai');
      await interviewsDrawn(page);
      await expectNothing(page, 'Tendai\'s first read');
      if (kind === 'book') fx.sched!.release(); else fx.closer!.release();
      await expect.poll(() => (kind === 'book' ? fx.sched! : fx.closer!).writes.at(-1)?.status).toBe(kind === 'book' ? 201 : 200);
      await expectNothing(page, 'when Bongani\'s save lands');
    });
  }

  // F-1 of the spec check: the button that opened a drawer or dialog counts only while it is open or its save is on the way.
  test('AC-9 (f) A booking saved, then focus let go and another address of the same candidate opened: its read does not move focus', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter };
    await twoAddresses(fx);
    const d = await openSchedule(page);
    await fillBooking(d, GOOD);
    await mainButton(d).click();
    await expect(anyDrawer(page)).toHaveCount(0);
    await expect.poll(async () => (await readRows(page)).length, { message: 'the new interview shows' }).toBe(4);
    await settle(page);
    await loseFocus(page);
    await goBack(page);
    await onFirstAddress(page);
    await expectNothing(page, 'after the first address is read');
  });

  test('AC-9 (f) A booking still on its way when the page goes back to another address of the same candidate; focus let go; the save lands and the tab is read again: focus is not moved', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter };
    await twoAddresses(fx);
    await bookHeld(fx);
    await goBack(page);
    await onFirstAddress(page);
    await settle(page);
    await loseFocus(page);
    const reads = interviews!.reads(BONGANI).length;
    await landBooking(fx, 201);
    await expect.poll(() => interviews!.reads(BONGANI).length - reads, { message: 'the tab was read again' }).toBeGreaterThan(0);
    await onFirstAddress(page);
    await expectNothing(page, 'after the late save');
  });

  test('AC-9 (f) Feedback still on its way when the page goes back to another address of the same candidate; focus let go; the feedback lands late and the tab is read again: focus is not moved', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter };
    await twoAddresses(fx, STARTED.make());
    const s = await openSheet(page);
    await fillSheet(s, { person: 'Sipho Ndlovu', scores: [4, 3], decision: 'Yes', notes: 'Calm under pressure.', criteria: CRITERIA });
    voter!.refuse({ hold: true });
    await submitOf(s).click();
    await expect.poll(() => voter!.heldCount, { message: 'the feedback is on its way' }).toBe(1);
    await goBack(page);
    await onFirstAddress(page);
    await settle(page);
    await loseFocus(page);
    const reads = interviews!.reads(BONGANI).length;
    voter!.release();
    await expect.poll(() => voter!.posts.at(-1)?.status).toBe(201);
    await expect.poll(() => interviews!.reads(BONGANI).length - reads, { message: 'the tab was read again' }).toBeGreaterThan(0);
    await interviewsDrawn(page);
    await expectNothing(page, 'after the late feedback');
  });
});

// ================================================================ AC-10 Nothing else changes
test.describe('AC-10 Nothing else changes', () => {
  test('AC-10 While the tab is read again it shows its loading look: no list and no "Schedule an interview" button until the answer is drawn', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter };
    await onTab(fx);
    const d = await openSchedule(page);
    await fillBooking(d, GOOD);
    interviews!.refuse({ hold: true });
    await mainButton(d).click();
    await expect.poll(() => interviews!.heldCount ?? 0, { message: 'the read is on its way' }).toBe(1);
    await expect(anyDrawer(page)).toHaveCount(0);
    const region = await interviewsRegion(page);
    await expect(region.locator('.pp-skeleton').first(), 'the loading look').toBeVisible();
    await expect(rowsOf(page), 'no list while it reads').toHaveCount(0);
    await expect(scheduleButton(page), 'no "Schedule an interview" while it reads').toHaveCount(0);
    interviews!.release();
    await expect.poll(async () => (await readRows(page)).length, { message: 'the new interview shows' }).toBe(4);
    await expect(region.locator('.pp-skeleton'), 'the loading look is gone').toHaveCount(0);
  });

  const CASES = [
    { name: 'a booking saved the normal way', ac: 'AC-1', after: ['Behavioral', 'Culture fit', '> Technical', 'Final'], drawn: /Technical|24 Nov 2026|Durban depot/ },
    { name: 'the booking drawer shut while it saves', ac: 'AC-2', after: ['Behavioral', '> Culture fit', 'Technical', 'Final'], drawn: /Technical|24 Nov 2026|Durban depot/ },
    { name: 'the reschedule drawer shut while it saves', ac: 'AC-3', after: ['Behavioral', '> Culture fit', 'Final'], drawn: /26 Nov 2026/ },
    { name: 'the cancel dialog shut while it saves', ac: 'AC-4', after: ['Behavioral', '> Culture fit', 'Final'], drawn: new RegExp(`^(${IW.cancelled}|${REASONS.cancel[0]![1]})$`) },
  ] as const;
  for (const c of CASES) {
    test(`AC-10 ${c.ac}, ${c.name}: the interviews are read once more, the same interview is chosen as before this card, nothing opens and no words are added`, async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter }) => {
      const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter };
      const errors = watchErrors(page);
      await onTab(fx);
      const before = await words(page);
      const reads = interviews!.reads(BONGANI).length;
      if (c.ac === 'AC-1') {
        const d = await openSchedule(page);
        await fillBooking(d, GOOD);
        await mainButton(d).click();
        await expect(anyDrawer(page)).toHaveCount(0);
      } else if (c.ac === 'AC-2') { await shutDrawer(page, await bookHeld(fx), 'Escape'); await landBooking(fx, 201); }
      else if (c.ac === 'AC-3') { await shutDrawer(page, await rescheduleHeld(fx), 'Escape'); await landBooking(fx, 200); }
      else { await closeHeld(fx, 'cancel'); await shutDialog(page); await landClose(fx); }
      await expect.poll(() => rows(page), { message: 'the same interview is chosen' }).toEqual([...c.after]);
      await settle(page);
      expect(interviews!.reads(BONGANI).length - reads, 'the interviews were read once more').toBe(1);
      await nothingOpen(page);
      expect(newWords(before, await words(page), c.drawn), 'no words are added').toEqual([]);
      expect(errors, 'no page error').toEqual([]);
    });
  }
});
