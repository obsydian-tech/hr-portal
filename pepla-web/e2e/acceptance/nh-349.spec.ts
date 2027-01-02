import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import type { Locator, Page } from '@playwright/test';
import { ON_DEV, avatarButton, type SignInPage } from './support/fixtures';
import type { CognitoFake } from './support/cognito-fake';
import type { ModulesFake } from './support/mod-02/modules-fake';
import { WHO, enter, iso, quiet, watchErrors, type HireFake, type Who } from './support/rec-ui/harness';
import { personHeader, type RecordFake } from './support/rec-ui-02/record';
import type { EventsFake } from './support/rec-ui-02/notes';
import { IW, inApp, interviewsDrawn, typeWords, type InterviewsFake, type Iv } from './support/int-ui/interviews';
import {
  DEFAULT_KEYS, GOOD, GOOD_AT, PEOPLE_A, PEOPLE_B, SW, TIMES, allowedWords, anyDrawer, bookedIv, cancelButton, choosePeople, closePanel, dateTimeErrors,
  dateTimeField, dateTimeGroup, dayText, drawerOf, expect, field, fieldBox, fillBooking, main, mainButton, openPanel, openReschedule, openSchedule, pick,
  pickerAction, pickerDays, pickerPanel, radio, scheduleButton, summaryHeading, summaryOf, test, timeList, typeDateTime, wordsIn, type ScheduleFake, type SchedCall,
} from './support/int-ui/schedule';

/**
 * NH-349 · Schedule drawer: one "Date and time" part from the design system (INT-UI-02 F-3). Jira NH-349, epic NH-223, amber.
 * Lock acceptance-lock/nh-349 (one squashed commit with the child locks int-ui-02.5 and nh-288-help.4 and the move of the 14 design
 * system pins from 617e17d to 8985af1). Spec: onboarding-cards/specs/NH-349.md (spec checks 1 and 2 passed): AC-1 to AC-15, D-349.1-15.
 * Where the spec is silent, cards/nh-349.md says what these tests take (T-349.1 up).
 *
 * The drawer's "Date" picker and "Time" list become one field "Date and time" as the kit draws it: a text field, the action "Choose date
 * and time", and a panel with the calendar and a listbox "Time". The value is a day plus "HH:MM", so the booked `at` is the same string
 * as today ("YYYY-MM-DDTHH:MM:00+02:00") in any browser time zone (AC-5, the Berlin summer-time night).
 *
 * Every test runs at 1280 and 390 wide unless it says why not. Page time is 19 Nov 2026 10:00 in Johannesburg (08:00 UTC), a Thursday,
 * except where a test moves the clock. The fakes are int-ui-02's (support/int-ui/schedule.ts). No dev test (D-349.12): int-ui-02 AC-11
 * (moved in child lock int-ui-02.5) is the dev proof. No test calls Bedrock or any paid AI.
 */

const noBackendOnly = () => test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the fake API.');
const phone = () => test.info().project.name === 'phone-390';

type Fx = {
  page: Page; signIn: SignInPage; cognito: CognitoFake | null; modules: ModulesFake | null; hire: HireFake | null; record: RecordFake | null;
  events: EventsFake | null; interviews: InterviewsFake | null; sched: ScheduleFake | null;
};

const BONGANI = 'cand-bongani';
const B_CAND = 'cand-b2';
const LINE = 'Bongani Mthembu · Fleet controller';
// NH-361 moved it to 87d660e: design system PR 77, phone tab strip; NH-364 moved it to 08f4186: design system PR 78, employee record parts; NH-387 moved it to 0a95cdc: design system PR 79, company logo box, company frame and word fixes; the captured screens are the same; NH-402 moved it to 3cab6e2: design system, white Board columns only (project/components/records/pipeline-board.*, built components.css); the captured screens are the same; NH-484 moved it to 0a9a8d9: design system PRs 82 and 83, new kit screens (CV card, employee record; NH-396 moved it to 24f59ef: design system PR 84, sign-up screens; NH-507 moved it to 2580190: design system PR 85, the sign-in box on small phones; NH-573 moved it to 5235644: design system PR 89, top bar; NH-574 moved it to 5308a3d: design system PR 90, top bar on phones and measured More) and one added rule for the review document list; the captured screens are the same.
const NEW_REF = '5308a3d7e0fbcaaf1b37d6334d7bd61cc67770b7';
const BAD_WORDS = /\b(null|undefined|NaN)\b|Invalid Date|\[object Object\]|⟦/;
/** A time on a November 2026 day, given in Johannesburg hours. */
const sast = (day: number, hh: number, mm = 0) => iso(Date.UTC(2026, 10, day, hh - 2, mm));
/** The rest of a good booking (everything but the day and time). */
const REST = { type: GOOD.type, length: GOOD.length, where: GOOD.where, place: GOOD.place, people: GOOD.people };
const GOOD_BODY = { type: 'TECHNICAL', at: GOOD_AT, length_minutes: 60, where: 'IN_PERSON', place: GOOD.place, panel: ['sub-a-sipho'] };

async function asRecruiter(fx: Fx, who: Who = WHO.recruiterA): Promise<void> {
  await enter(fx.page, fx.signIn, fx.cognito, fx.modules, fx.hire, who);
}
async function openAt(page: Page, id: string, query = ''): Promise<void> {
  await page.goto(`/hire/candidates/${id}${query}`);
  await expect(personHeader(page).or(main(page).getByText(IW.notFound, { exact: true })).first()).toBeVisible();
}
/** Signs in as A's Recruiter and opens Bongani's Interviews tab with these interviews. */
async function onTab(fx: Fx, list: Iv[], query = '?tab=interviews'): Promise<void> {
  fx.sched!.set(BONGANI, list, { done: 1, total: 3 });
  await asRecruiter(fx);
  await openAt(fx.page, BONGANI, query);
  await interviewsDrawn(fx.page);
}
async function press(d: Locator, name: string = SW.schedule): Promise<void> {
  await mainButton(d, name).click();
  await quiet(d.page());
}
const lastWrite = (s: ScheduleFake): SchedCall => s.writes.at(-1)!;
/** A day button in the open panel, by the start of its name ("Tuesday 24 November 2026"). */
const dayButton = (page: Page, name: string): Locator => pickerPanel(page).getByRole('button', { name: new RegExp(`^${name}(, today)?$`) });
const timeOption = (page: Page, t: string): Locator => timeList(page).getByRole('option', { name: t, exact: true });
/** Is focus inside this element? */
const focusIn = (l: Locator) => l.evaluate((el) => el.contains(document.activeElement));
/** The summary line of the Date and time field, if any. */
const dateTimeLine = async (d: Locator) => ((await summaryOf(d))?.lines ?? []).filter((l) => l.startsWith(`${SW.dateTime}: `));

// ================================================================ AC-1 One field
test.describe('AC-1 One field, as the kit draws it', () => {
  test.beforeEach(noBackendOnly);

  for (const mode of ['Schedule', 'Reschedule'] as const) {
    test(`AC-1 ${mode}: one pp-field "Date and time" holding .pp-date-picker > .pp-text-field > input and the action "Choose date and time" (aria-haspopup dialog, aria-expanded false), W-1 as its help; no "Date" or "Time" control, no select of times, no pp-form-row, no fieldset for the time; rule 4's order`, async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched }) => {
      const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched };
      await onTab(fx, mode === 'Schedule' ? [] : [bookedIv('iv-r', sast(25, 14))], mode === 'Schedule' ? '?tab=interviews' : '?tab=interviews&interview=iv-r');
      const d = mode === 'Schedule' ? await openSchedule(page) : await openReschedule(page, 'TECHNICAL');
      const shape = await d.evaluate((drawer) => {
        const fields = [...drawer.querySelectorAll('.pp-field')].filter((f) => (f.querySelector(':scope > .pp-field__label, :scope > label.pp-field__label')?.textContent ?? '').replace('*', '').trim() === 'Date and time');
        const f = fields[0];
        const input = f?.querySelector('.pp-date-picker > .pp-text-field > input.pp-text-field__input') as HTMLInputElement | null;
        const action = f?.querySelector('.pp-date-picker > .pp-text-field > button.pp-text-field__action');
        const label = f?.querySelector('label.pp-field__label') as HTMLLabelElement | null;
        return {
          fields: fields.length,
          labelFor: !!label && !!input && label.htmlFor === input.id,
          input: !!input, action: action?.getAttribute('aria-label') ?? null, haspopup: action?.getAttribute('aria-haspopup') ?? null,
          expanded: action?.getAttribute('aria-expanded') ?? null,
          help: (f?.querySelector('.pp-field__help')?.textContent ?? '').replace(/\s+/g, ' ').trim(),
          inFieldset: !!f?.closest('fieldset'), inRow: !!f?.closest('pp-form-row, .pp-form-row'),
          rows: drawer.querySelectorAll('pp-form-row, .pp-form-row').length,
          timeSelects: [...drawer.querySelectorAll('select')].filter((s) => [...(s as HTMLSelectElement).options].some((o) => /^\d{2}:\d{2}$/.test((o.textContent ?? '').trim()))).length,
          pickers: drawer.querySelectorAll('.pp-date-picker').length,
        };
      });
      expect(shape, 'one field, the kit\'s markup').toEqual({
        fields: 1, labelFor: true, input: true, action: SW.pickerButton, haspopup: 'dialog', expanded: 'false', help: SW.sast,
        inFieldset: false, inRow: false, rows: 0, timeSelects: 0, pickers: 1,
      });
      await expect(d.getByLabel(SW.time, { exact: true }), 'no control labelled "Time" while the panel is closed').toHaveCount(0);
      await expect(d.getByLabel('Date', { exact: true }), 'no control labelled "Date"').toHaveCount(0);
      await expect(d.getByRole('group', { name: SW.dateTime, exact: true }), 'no group (fieldset) "Date and time"').toHaveCount(0);
      await expect(dateTimeField(d)).toBeVisible();
      await expect(pickerAction(d)).toBeVisible();
      const labels = await d.evaluate((el) => [...el.querySelectorAll('.pp-field__label, legend')].map((l) => (l.textContent ?? '').replace('(optional)', '').replace('*', '').replace(/\s+/g, ' ').trim()).filter((t, i, a) => t && a.indexOf(t) === i));
      const want = mode === 'Schedule'
        ? [SW.type, SW.dateTime, SW.length, SW.where, SW.place, SW.panel, SW.note]
        : [SW.type, SW.dateTime, SW.length, SW.where, SW.place, SW.panel, SW.reason];
      expect(labels, 'rule 4\'s order, Date and time second').toEqual(mode === 'Schedule' ? want.filter((l) => l !== SW.place) : want);
    });
  }
});

// ================================================================ AC-2 The panel
test.describe('AC-2 The panel', () => {
  test.beforeEach(noBackendOnly);

  test('AC-2 It opens from the action and from Alt + Down, never on focus or on typing; it holds the calendar and a listbox "Time" with the 96 times "00:00" to "23:45"; the earliest day is today in SAST', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched };
    await onTab(fx, []);
    const d = await openSchedule(page);
    const input = dateTimeField(d);
    await input.focus();
    await page.waitForTimeout(300);
    await expect(pickerPanel(page), 'not on focus').toHaveCount(0);
    await input.pressSequentially('24 Nov');
    await page.waitForTimeout(300);
    await expect(pickerPanel(page), 'not on typing').toHaveCount(0);
    await input.fill('');
    await input.press('Alt+ArrowDown');
    await expect(pickerPanel(page), 'Alt + Down opens it').toBeVisible();
    await expect(pickerAction(d)).toHaveAttribute('aria-expanded', 'true');
    await closePanel(d);
    await expect(pickerAction(d)).toHaveAttribute('aria-expanded', 'false');
    await pickerAction(d).click();
    await expect(pickerPanel(page), 'the action opens it').toBeVisible();
    await expect(pickerPanel(page).getByRole('grid')).toBeVisible();
    await expect(pickerPanel(page).locator('.pp-date-picker__title')).toHaveText('November 2026');
    await expect(pickerPanel(page).getByRole('columnheader')).toHaveCount(7);
    await expect(timeList(page), 'a listbox named "Time"').toHaveCount(1);
    const options = await timeList(page).getByRole('option').allInnerTexts();
    expect(options.map((t) => t.trim()), 'the 96 times in 15-minute steps').toEqual(TIMES);
    await expect(timeList(page).locator('[role="option"][aria-selected="true"]'), 'no time chosen yet').toHaveCount(0);
    await expect(dayButton(page, 'Wednesday 18 November 2026'), 'yesterday is off').toBeDisabled();
    await expect(dayButton(page, 'Thursday 19 November 2026'), 'today in SAST is the earliest day').toBeEnabled();
    await expect(pickerPanel(page).getByRole('button', { name: 'Thursday 19 November 2026, today', exact: true })).toHaveCount(1);
  });

  test.describe('with the browser in UTC at 22:30 on 30 Nov (00:30 on 1 Dec in Johannesburg)', () => {
    test.use({ timezoneId: 'UTC' });

    test('AC-2 The earliest day the panel allows is 1 Dec (30 Nov is off), as int-ui-02 AC-4 says', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched }) => {
      const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched };
      const late = Date.UTC(2026, 10, 30, 22, 30);
      await page.clock.setFixedTime(late);
      hire!.world.now = late;
      sched!.now = late;
      await onTab(fx, []);
      const d = await openSchedule(page);
      await openPanel(d);
      // The panel opens on the earliest month it allows (December); 30 Nov shows in its first row.
      await expect(pickerPanel(page).locator('.pp-date-picker__title')).toHaveText('December 2026');
      await expect(dayButton(page, 'Monday 30 November 2026')).toBeDisabled();
      await expect(dayButton(page, 'Tuesday 1 December 2026')).toBeEnabled();
      await dayButton(page, 'Thursday 3 December 2026').click();
      await timeOption(page, '10:00').click();
      await expect(dateTimeField(d)).toHaveValue('Thu 3 Dec 2026, 10:00');
      await typeDateTime(d, '30 Nov 2026, 10:00');
      await expect.poll(() => dateTimeErrors(d)).toEqual([SW.pickerNotAllowed]);
    });
  });

  test('AC-2 Reschedule: no day limit (a day before today can be chosen in the panel)', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched };
    await onTab(fx, [bookedIv('iv-r', sast(25, 14))], '?tab=interviews&interview=iv-r');
    const d = await openReschedule(page, 'TECHNICAL');
    await openPanel(d);
    await expect(dayButton(page, 'Tuesday 10 November 2026')).toBeEnabled();
    await expect(timeList(page).getByRole('option')).toHaveCount(96);
  });
});

// ================================================================ AC-3 Choosing
test.describe('AC-3 Choosing', () => {
  test.beforeEach(noBackendOnly);

  test('AC-3 Day then time: "Tue 24 Nov 2026, 10:00", the panel closes, focus on the input, aria-expanded false. A day alone keeps the panel open, reads "Tue 24 Nov 2026" and moves focus to the Time list. Another day keeps the time; another time keeps the day. Escape closes without change', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched };
    await onTab(fx, []);
    const d = await openSchedule(page);
    const input = dateTimeField(d);
    await openPanel(d);
    await dayButton(page, 'Tuesday 24 November 2026').click();
    await expect(input).toHaveValue('Tue 24 Nov 2026');
    await page.waitForTimeout(300);
    await expect(pickerPanel(page), 'a day alone: the panel stays open').toBeVisible();
    await expect.poll(() => focusIn(timeList(page)), 'focus moves to the Time list').toBe(true);
    await timeOption(page, '10:00').click();
    await expect(pickerPanel(page), 'both set: the panel closes').toHaveCount(0);
    await expect(input).toHaveValue('Tue 24 Nov 2026, 10:00');
    await expect(input, 'focus back on the field').toBeFocused();
    await expect(pickerAction(d)).toHaveAttribute('aria-expanded', 'false');
    // Another day keeps the time.
    await openPanel(d);
    await expect(timeOption(page, '10:00')).toHaveAttribute('aria-selected', 'true');
    await expect(dayButton(page, 'Tuesday 24 November 2026')).toHaveAttribute('aria-pressed', 'true');
    await dayButton(page, 'Wednesday 25 November 2026').click();
    await expect(pickerPanel(page), 'the time was kept, so both are set: it closes').toHaveCount(0);
    await expect(input).toHaveValue('Wed 25 Nov 2026, 10:00');
    // Another time keeps the day.
    await openPanel(d);
    await timeOption(page, '14:30').click();
    await expect(pickerPanel(page)).toHaveCount(0);
    await expect(input).toHaveValue('Wed 25 Nov 2026, 14:30');
    // Escape closes without change.
    await openPanel(d);
    await page.keyboard.press('Escape');
    await expect(pickerPanel(page)).toHaveCount(0);
    await expect(d, 'Escape in the panel closes the panel only').toBeVisible();
    await expect(input).toHaveValue('Wed 25 Nov 2026, 14:30');
    await expect(input).toBeFocused();
    // Booked as shown.
    await fillBooking(d, REST);
    await press(d);
    await expect(d).toBeHidden();
    expect((lastWrite(sched!).body as Record<string, unknown>)['at']).toBe('2026-11-25T14:30:00+02:00');
  });

  test('AC-3 Time then day: the panel stays open after the time (focus to the calendar), closes after the day, and reads "Tue 24 Nov 2026, 10:00"', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched };
    await onTab(fx, []);
    const d = await openSchedule(page);
    const input = dateTimeField(d);
    await openPanel(d);
    await timeOption(page, '10:00').click();
    await page.waitForTimeout(300);
    await expect(pickerPanel(page), 'a time alone: the panel stays open').toBeVisible();
    await expect.poll(() => focusIn(pickerPanel(page).getByRole('grid')), 'focus moves to the calendar').toBe(true);
    await expect(input, 'no day yet: no text').toHaveValue('');
    await dayButton(page, 'Tuesday 24 November 2026').click();
    await expect(pickerPanel(page)).toHaveCount(0);
    await expect(input).toHaveValue('Tue 24 Nov 2026, 10:00');
    await expect(input).toBeFocused();
    await expect(pickerAction(d)).toHaveAttribute('aria-expanded', 'false');
  });
});

// ================================================================ AC-4 Typing
test.describe('AC-4 Typing', () => {
  test.beforeEach(noBackendOnly);

  test('AC-4 Each accepted form reads as that day and time and is rewritten on leaving the field ("Fri" for a Tuesday is ignored); "24 Nov 2026" sets the day only and pressing shows W-N5', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched };
    await onTab(fx, []);
    const d = await openSchedule(page);
    const input = dateTimeField(d);
    const cases: Array<[string, string]> = [
      ['24 Nov 2026, 10:00', 'Tue 24 Nov 2026, 10:00'], ['24 Nov 2026 10:00', 'Tue 24 Nov 2026, 10:00'], ['Tue 24 Nov 2026, 10:00', 'Tue 24 Nov 2026, 10:00'],
      ['Fri 24 Nov 2026, 10:00', 'Tue 24 Nov 2026, 10:00'], ['24/11/2026 10:00', 'Tue 24 Nov 2026, 10:00'], ['2026-11-24 10:00', 'Tue 24 Nov 2026, 10:00'],
      ['24 November 2026, 9:45', 'Tue 24 Nov 2026, 09:45'], ['Wednesday 25 Nov 2026 14:30', 'Wed 25 Nov 2026, 14:30'],
    ];
    for (const [typed, shown] of cases) {
      await input.fill('');
      await typeDateTime(d, typed);
      await expect(input, typed).toHaveValue(shown);
      expect(await dateTimeErrors(d), `${typed}: no message`).toEqual([]);
    }
    await expect(pickerPanel(page), 'typing never opens the panel').toHaveCount(0);
    // The last typed value is the one booked.
    await typeDateTime(d, '24 Nov 2026, 10:00');
    await fillBooking(d, REST);
    await typeDateTime(d, '24 Nov 2026');
    await expect(input).toHaveValue('Tue 24 Nov 2026');
    expect(await dateTimeErrors(d), 'a day with no time: no message from the part').toEqual([]);
    await press(d);
    expect(await dateTimeErrors(d)).toEqual([SW.timeEmpty]);
    expect(await dateTimeLine(d)).toEqual([`${SW.dateTime}: ${SW.timeEmpty}`]);
    expect(sched!.writes).toHaveLength(0);
    await typeDateTime(d, 'Tue 24 Nov 2026, 10:00');
    await press(d);
    await expect(d).toBeHidden();
    expect(lastWrite(sched!).body).toEqual(GOOD_BODY);
  });

  test('AC-4 Messages: "tomorrowish" WT-1; "31 Nov 2026, 10:00" the days line; "24 Nov 2026, 10:07" WT-2; a day before today "Choose a date the calendar allows."; each under the field, in the summary as "Date and time: …" on press, and nothing is sent', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched };
    await onTab(fx, []);
    const d = await openSchedule(page);
    await fillBooking(d, REST);
    const cases: Array<[string, string]> = [
      ['tomorrowish', SW.pickerFormat], ['31 Nov 2026, 10:00', pickerDays('November', 30, 2026)], ['24 Nov 2026, 10:07', SW.pickerTime],
      ['18 Nov 2026, 10:00', SW.pickerNotAllowed], ['24 Nov 2026, 25:00', SW.pickerTime],
    ];
    for (const [typed, message] of cases) {
      await typeDateTime(d, typed);
      await expect.poll(() => dateTimeErrors(d), `${typed}: under the field`).toEqual([message]);
      await press(d);
      expect(await dateTimeErrors(d), `${typed}: one message`).toEqual([message]);
      expect(await dateTimeLine(d), `${typed}: in the summary`).toEqual([`${SW.dateTime}: ${message}`]);
      expect(sched!.writes, `${typed}: nothing sent`).toHaveLength(0);
    }
    expect(SW.pickerFormat).toBe('Enter the date and time like this: 23 Nov 2026, 10:00.');
    expect(SW.pickerTime).toBe('Choose a time from the list, in 15-minute steps.');
    // Fixing it clears the message and books.
    await typeDateTime(d, '24 Nov 2026, 10:00');
    await expect.poll(() => dateTimeErrors(d)).toEqual([]);
    await press(d);
    await expect(d).toBeHidden();
    expect(sched!.writes).toHaveLength(1);
    expect(lastWrite(sched!).body).toEqual(GOOD_BODY);
  });
});

// ================================================================ AC-5 The booked time
async function bookThroughPanel(fx: Fx, day: string, time: string, month?: string): Promise<Locator> {
  const d = await openSchedule(fx.page);
  await openPanel(d);
  if (month) {
    for (let i = 0; i < 12 && (await pickerPanel(fx.page).locator('.pp-date-picker__title').innerText()).trim() !== month; i++) {
      await pickerPanel(fx.page).getByRole('button', { name: /^Next month/ }).click();
    }
  }
  await dayButton(fx.page, day).click();
  await timeOption(fx.page, time).click();
  await expect(pickerPanel(fx.page)).toHaveCount(0);
  await fillBooking(d, REST);
  return d;
}

test.describe('AC-5 The booked time is unchanged', () => {
  test.beforeEach(noBackendOnly);

  test('AC-5 "Tue 24 Nov 2026, 10:00" chosen in the panel sends exactly the rule 6 body with `at: "2026-11-24T10:00:00+02:00"`', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched };
    await onTab(fx, []);
    const d = await bookThroughPanel(fx, 'Tuesday 24 November 2026', '10:00');
    await expect(dateTimeField(d)).toHaveValue('Tue 24 Nov 2026, 10:00');
    await press(d);
    await expect(d).toBeHidden();
    expect(sched!.writes).toHaveLength(1);
    expect(lastWrite(sched!).body).toEqual(GOOD_BODY);
    expect(Object.keys(lastWrite(sched!).body as object)).toEqual(Object.keys(GOOD_BODY));
  });

  test.describe('with the browser in UTC', () => {
    test.use({ timezoneId: 'UTC' });
    test('AC-5 With the browser in UTC, the panel\'s "Tue 24 Nov 2026, 10:00" and the typed one both send "2026-11-24T10:00:00+02:00"', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched }) => {
      const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched };
      await onTab(fx, []);
      let d = await bookThroughPanel(fx, 'Tuesday 24 November 2026', '10:00');
      await press(d);
      await expect(d).toBeHidden();
      expect((lastWrite(sched!).body as Record<string, unknown>)['at']).toBe(GOOD_AT);
      d = await openSchedule(page);
      await fillBooking(d, { ...REST, type: 'Final' });
      await typeDateTime(d, '24 Nov 2026, 10:00');
      await press(d);
      await expect(d).toBeHidden();
      expect((lastWrite(sched!).body as Record<string, unknown>)['at']).toBe(GOOD_AT);
    });
  });

  test.describe('with the browser in Europe/Berlin on 20 Mar 2026', () => {
    test.use({ timezoneId: 'Europe/Berlin' });
    test('AC-5 With the browser in Europe/Berlin, "Sun 29 Mar 2026, 02:30" (a time that does not exist in Berlin that night) is sent as "2026-03-29T02:30:00+02:00", through the panel and typed', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched }) => {
      const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched };
      const march = Date.UTC(2026, 2, 20, 8, 0);
      await page.clock.setFixedTime(march);
      hire!.world.now = march;
      sched!.now = march;
      await onTab(fx, []);
      let d = await bookThroughPanel(fx, 'Sunday 29 March 2026', '02:30', 'March 2026');
      await expect(dateTimeField(d)).toHaveValue('Sun 29 Mar 2026, 02:30');
      await press(d);
      await expect(d).toBeHidden();
      expect((lastWrite(sched!).body as Record<string, unknown>)['at'], 'through the panel').toBe('2026-03-29T02:30:00+02:00');
      d = await openSchedule(page);
      await fillBooking(d, { ...REST, type: 'Final' });
      await typeDateTime(d, '29 Mar 2026, 02:30');
      await expect(dateTimeField(d)).toHaveValue('Sun 29 Mar 2026, 02:30');
      await press(d);
      await expect(d).toBeHidden();
      expect((lastWrite(sched!).body as Record<string, unknown>)['at'], 'typed').toBe('2026-03-29T02:30:00+02:00');
      expect(sched!.writes).toHaveLength(2);
    });
  });
});

// ================================================================ AC-6 Reschedule
test.describe('AC-6 Reschedule', () => {
  test.beforeEach(noBackendOnly);

  test('AC-6 The field opens filled from `at` in SAST ("Wed 25 Nov 2026, 14:00"); opening and closing the panel, or choosing the same day and time again, is no change; a new time sends `at`', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched };
    await onTab(fx, [bookedIv('iv-r', sast(25, 14))], '?tab=interviews&interview=iv-r');
    const d = await openReschedule(page, 'TECHNICAL');
    const input = dateTimeField(d);
    await expect(input).toHaveValue('Wed 25 Nov 2026, 14:00');
    await expect(mainButton(d, SW.reschedule)).toBeDisabled();
    await openPanel(d);
    await expect(timeOption(page, '14:00'), 'the time chosen').toHaveAttribute('aria-selected', 'true');
    await expect(dayButton(page, 'Wednesday 25 November 2026'), 'the day chosen').toHaveAttribute('aria-pressed', 'true');
    await closePanel(d);
    await expect(mainButton(d, SW.reschedule), 'open and close is no change').toBeDisabled();
    await openPanel(d);
    await dayButton(page, 'Wednesday 25 November 2026').click();
    await expect(pickerPanel(page)).toHaveCount(0);
    await openPanel(d);
    await timeOption(page, '14:00').click();
    await expect(pickerPanel(page)).toHaveCount(0);
    await expect(input).toHaveValue('Wed 25 Nov 2026, 14:00');
    await expect(mainButton(d, SW.reschedule), 'the same day and time is no change').toBeDisabled();
    await openPanel(d);
    await timeOption(page, '15:15').click();
    await expect(mainButton(d, SW.reschedule)).toBeEnabled();
    await press(d, SW.reschedule);
    await expect(d).toBeHidden();
    expect(lastWrite(sched!).body).toEqual({ action: 'reschedule', at: '2026-11-25T15:15:00+02:00' });
  });

  test('AC-6 An interview at 10:10 opens with "…, 10:10" and a Time list of 97 with 10:10 chosen in its sorted place; a length-only change sends no `at`; the Schedule drawer\'s list stays 96 with no 10:10', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched };
    await onTab(fx, [bookedIv('iv-o', sast(25, 10, 10))], '?tab=interviews&interview=iv-o');
    let d = await openReschedule(page, 'TECHNICAL');
    await expect(dateTimeField(d)).toHaveValue('Wed 25 Nov 2026, 10:10');
    await openPanel(d);
    const times = (await timeList(page).getByRole('option').allInnerTexts()).map((t) => t.trim());
    expect(times).toHaveLength(97);
    expect(times.slice(40, 43)).toEqual(['10:00', '10:10', '10:15']);
    expect(times.filter((t) => t !== '10:10'), 'the other 96 as in Schedule').toEqual(TIMES);
    await expect(timeOption(page, '10:10')).toHaveAttribute('aria-selected', 'true');
    await expect(timeList(page).locator('[role="option"][aria-selected="true"]')).toHaveCount(1);
    await closePanel(d);
    await pick(d, SW.length, '30 minutes');
    await press(d, SW.reschedule);
    await expect(d).toBeHidden();
    expect(lastWrite(sched!).body).toEqual({ action: 'reschedule', length_minutes: 30 });
    d = await openSchedule(page);
    await openPanel(d);
    const schedTimes = (await timeList(page).getByRole('option').allInnerTexts()).map((t) => t.trim());
    expect(schedTimes).toEqual(TIMES);
  });

  test('AC-6 A started interview with no feedback: a panel-only change sends `{ action, panel }`, with no W-10a and no picker message', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched };
    await onTab(fx, [bookedIv('iv-s', sast(17, 10))], '?tab=interviews&interview=iv-s');
    const d = await openReschedule(page, 'TECHNICAL');
    await expect(dateTimeField(d)).toHaveValue('Tue 17 Nov 2026, 10:00');
    await openPanel(d);
    await closePanel(d);
    await choosePeople(d, ['Lerato Mokoena']);
    await press(d, SW.reschedule);
    await expect(d).toBeHidden();
    const body = lastWrite(sched!).body as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(['action', 'panel']);
  });
});

// ================================================================ AC-7 Messages
test.describe('AC-7 Messages as today, one at a time', () => {
  test.beforeEach(noBackendOnly);

  test('AC-7 Nothing filled: one message under the field, W-N4, and "Fix 5 things to continue"; a day but no time: W-N5; a day and time not after now: W-10a; a summary link moves focus to the field\'s input', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched };
    await onTab(fx, []);
    let d = await openSchedule(page);
    await press(d);
    expect(await dateTimeErrors(d)).toEqual([SW.dateEmpty]);
    const s = await summaryOf(d);
    expect(s!.heading).toBe(summaryHeading(5));
    expect(s!.lines).toEqual([`${SW.type}: ${SW.typeEmpty}`, `${SW.dateTime}: ${SW.dateEmpty}`, `${SW.length}: ${SW.lengthEmpty}`, `${SW.where}: ${SW.whereEmpty}`, `${SW.panel}: ${SW.panelEmpty}`]);
    await d.locator('.pp-form-error-summary').getByRole('link', { name: `${SW.dateTime}: ${SW.dateEmpty}` }).click();
    await expect(dateTimeField(d), 'the link focuses the field\'s input').toBeFocused();
    // A fresh drawer for the rest (T-349.4: with the summary on top the people list opens off an 800-high screen).
    await cancelButton(d).click();
    await expect(d).toBeHidden();
    d = await openSchedule(page);
    await fillBooking(d, REST);
    await typeDateTime(d, '24 Nov 2026');
    await press(d);
    expect(await dateTimeErrors(d)).toEqual([SW.timeEmpty]);
    expect((await summaryOf(d))!.lines).toEqual([`${SW.dateTime}: ${SW.timeEmpty}`]);
    expect((await summaryOf(d))!.heading).toBe(summaryHeading(1));
    await typeDateTime(d, '19 Nov 2026, 09:45');
    await press(d);
    expect(await dateTimeErrors(d)).toEqual([SW.future]);
    expect((await summaryOf(d))!.lines).toEqual([`${SW.dateTime}: ${SW.future}`]);
    expect(sched!.writes).toHaveLength(0);
  });

  test('AC-7 `400 AT_IN_PAST`: W-10a under the field and in the summary, everything kept, nothing else shown', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched };
    await onTab(fx, []);
    const d = await openSchedule(page);
    await fillBooking(d, GOOD);
    sched!.refuse({ kind: 'book', status: 400, body: { error: 'Bad request', code: 'AT_IN_PAST', field: 'at' } });
    await press(d);
    await expect.poll(() => dateTimeErrors(d)).toEqual([SW.future]);
    expect((await summaryOf(d))!.lines).toEqual([`${SW.dateTime}: ${SW.future}`]);
    await expect(dateTimeField(d), 'kept').toHaveValue('Tue 24 Nov 2026, 10:00');
    await expect(field(d, SW.place)).toHaveValue(GOOD.place);
    await d.locator('.pp-form-error-summary').getByRole('link', { name: `${SW.dateTime}: ${SW.future}` }).click();
    await expect(dateTimeField(d)).toBeFocused();
  });
});

// ================================================================ AC-8 Other date pickers (guard)
test.describe('AC-8 Other date pickers unchanged (guard, green before the build)', () => {
  test('AC-8 /dev/parity "date-picker|Field": "23 Nov 2026" with no weekday, the action "Choose start date", a panel with no Time list; choosing a day shows "24 Nov 2026" and closes it', async ({ page }) => {
    test.skip(ON_DEV, 'Runs in the no-backend run only.');
    await page.goto('/dev/parity');
    const section = page.locator('section[data-parity="date-picker|Field"]');
    await section.waitFor();
    const input = section.getByLabel(/^Start date/);
    await expect(input).toHaveValue('23 Nov 2026');
    const action = section.getByRole('button', { name: 'Choose start date', exact: true });
    await expect(action).toBeVisible();
    await expect(section.getByLabel(/^Date of birth/)).toHaveValue(/^\d{1,2} [A-Z][a-z]{2} \d{4}$/);
    await action.click();
    // The panel the action opened (the "Calendar open" section draws an inline one of its own).
    const panel = page.locator('.pp-date-picker__panel[role="dialog"]:not(section[data-parity="date-picker|Calendar open"] .pp-date-picker__panel)');
    await expect(panel).toBeVisible();
    await expect(panel.getByRole('listbox'), 'no Time list').toHaveCount(0);
    await expect(panel.locator('.pp-date-picker__times'), 'no Time list').toHaveCount(0);
    expect(await panel.evaluate((el) => el.classList.contains('pp-date-picker__panel--with-time'))).toBe(false);
    await panel.getByRole('button', { name: /^Tuesday 24 November 2026/ }).click();
    await expect(panel).toHaveCount(0);
    await expect(input).toHaveValue('24 Nov 2026');
    await input.fill('31 Nov 2026');
    await input.blur();
    await expect(input, 'a date-only picker never turns its text into a day with a time').toHaveValue('31 Nov 2026');
  });
});

// ================================================================ AC-9 Words
test.describe('AC-9 Words', () => {
  test.beforeEach(noBackendOnly);

  test('AC-9 Every visible string and accessible name in the drawer and in the open panel, in every state, is an approved INT-UI-02 or NH-288 word, a date picker word, "Time", "Choose date and time", WT-1 or WT-2; no "Date" label, no "null", "undefined", "NaN" or "⟦"', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched };
    const errors = watchErrors(page);
    await onTab(fx, [bookedIv('iv-o', sast(25, 10, 10))]);
    const allowed = allowedWords({ typeLabels: DEFAULT_KEYS.map((k) => typeWords(k)!), people: PEOPLE_A.map((x) => x.name), first: 'Bongani', extra: [LINE, 'Reschedule the technical interview', GOOD.place] });
    const seen: string[] = [];
    const read = async (d: Locator, state: string) => {
      const words = [...await wordsIn(d)];
      if (await pickerPanel(page).count()) words.push(...await wordsIn(pickerPanel(page)));
      for (const w of words) seen.push(`${state}: ${w}`);
      const bad = words.filter((w) => !allowed(w) || BAD_WORDS.test(w));
      expect(bad, `${state}: only approved words`).toEqual([]);
      expect(words.filter((w) => w.trim() === 'Date'), `${state}: no "Date"`).toEqual([]);
      await expect(d.locator('.pp-field__label, legend').filter({ hasText: /^\s*Date\s*\*?\s*$/ }), `${state}: no "Date" label`).toHaveCount(0);
    };
    let d = await openSchedule(page);
    await read(d, 'schedule, closed');
    await openPanel(d);
    await read(d, 'schedule, panel open');
    await dayButton(page, 'Tuesday 24 November 2026').click();
    await read(d, 'schedule, a day alone');
    await timeOption(page, '10:00').click();
    await read(d, 'schedule, day and time');
    for (const t of ['tomorrowish', '31 Nov 2026, 10:00', '24 Nov 2026, 10:07', '18 Nov 2026, 10:00']) {
      await typeDateTime(d, t);
      await read(d, `typed "${t}"`);
    }
    await dateTimeField(d).fill('');
    await dateTimeField(d).blur();
    await press(d);
    await read(d, 'nothing filled, pressed');
    await typeDateTime(d, '24 Nov 2026');
    await press(d);
    await read(d, 'a day, no time, pressed');
    await cancelButton(d).click();
    await expect(d).toBeHidden();
    d = await openReschedule(page, 'TECHNICAL');
    await read(d, 'reschedule 10:10, closed');
    await openPanel(d);
    await read(d, 'reschedule 10:10, panel open');
    await closePanel(d);
    expect(seen.some((s) => s.endsWith(': Time')), 'the list is named "Time"').toBe(true);
    expect(seen.some((s) => s.endsWith(`: ${SW.pickerButton}`))).toBe(true);
    expect(seen.some((s) => s.endsWith(`: ${SW.pickerFormat}`)), 'WT-1 seen').toBe(true);
    expect(seen.some((s) => s.endsWith(`: ${SW.pickerTime}`)), 'WT-2 seen').toBe(true);
    expect(errors).toEqual([]);
  });
});

// ================================================================ AC-10 Fit
test.describe('AC-10 Phone and desktop fit', () => {
  test.beforeEach(noBackendOnly);

  test('AC-10 The open panel (calendar and Time list) sits inside the window, nothing scrolls sideways, the Time list scrolls inside itself with the chosen time in view; once it closes the field and the main button are reachable and not under the top bar', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched };
    await onTab(fx, [bookedIv('iv-r', sast(25, 16, 45))], '?tab=interviews&interview=iv-r');
    for (const mode of ['schedule', 'reschedule'] as const) {
      const d = mode === 'schedule' ? await openSchedule(page) : await openReschedule(page, 'TECHNICAL');
      if (mode === 'schedule') await typeDateTime(d, '24 Nov 2026, 18:30');
      await page.waitForTimeout(600);
      await openPanel(d);
      await page.waitForTimeout(300);
      const chosen = mode === 'schedule' ? '18:30' : '16:45';
      const fit = await page.evaluate((t) => {
        const panel = document.querySelector('.pp-date-picker__panel[role="dialog"]')!;
        const list = panel.querySelector('[role="listbox"]') as HTMLElement;
        const opt = [...list.querySelectorAll('[role="option"]')].find((o) => (o.textContent ?? '').trim() === t)!;
        const r = panel.getBoundingClientRect(), l = list.getBoundingClientRect(), o = opt.getBoundingClientRect();
        const grid = panel.querySelector('[role="grid"]')!.getBoundingClientRect();
        return {
          vw: document.documentElement.clientWidth, vh: innerHeight, left: r.left, right: r.right, top: r.top, bottom: r.bottom,
          sideways: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1 || (panel as HTMLElement).scrollWidth > (panel as HTMLElement).clientWidth + 1,
          listScrolls: list.scrollHeight > list.clientHeight + 1 && ['auto', 'scroll'].includes(getComputedStyle(list).overflowY),
          optionInList: o.top >= l.top - 1 && o.bottom <= l.bottom + 1, optionInWindow: o.top >= 0 && o.bottom <= innerHeight,
          gridInWindow: grid.left >= -1 && grid.right <= document.documentElement.clientWidth + 1 && grid.top >= -1 && grid.bottom <= innerHeight + 1,
          listInWindow: l.left >= -1 && l.right <= document.documentElement.clientWidth + 1,
        };
      }, chosen);
      const where = `[${test.info().project.name}] ${mode}`;
      expect(fit.left, `${where}: the panel starts inside the window`).toBeGreaterThanOrEqual(-1);
      expect(fit.right, `${where}: the panel ends inside the window`).toBeLessThanOrEqual(fit.vw + 1);
      expect(fit.top, `${where}: panel top in the window`).toBeGreaterThanOrEqual(-1);
      expect(fit.bottom, `${where}: panel bottom in the window`).toBeLessThanOrEqual(fit.vh + 1);
      expect(fit.sideways, `${where}: nothing scrolls sideways`).toBe(false);
      expect(fit.listScrolls, `${where}: the Time list scrolls inside itself`).toBe(true);
      expect(fit.optionInList && fit.optionInWindow, `${where}: the chosen time ${chosen} is in view`).toBe(true);
      expect(fit.gridInWindow && fit.listInWindow, `${where}: the calendar and the list are in the window`).toBe(true);
      if (phone()) {
        const grid = (await pickerPanel(page).getByRole('grid').boundingBox())!;
        const list = (await timeList(page).boundingBox())!;
        expect(list.y, `${where}: on a phone the Time list sits under the calendar`).toBeGreaterThanOrEqual(grid.y + grid.height - 1);
        // D-349.15: on a phone the panel is the bottom sheet date-picker.md describes: its bottom edge on the window's bottom edge, and
        // across the window's width (at most the phone gutter left free on each side).
        const gutter = await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--layout-gutter-phone')) || 16);
        expect(fit.bottom, `${where}: on a phone the panel is a bottom sheet (its bottom edge on the window's bottom edge)`).toBeGreaterThanOrEqual(fit.vh - 1);
        expect(fit.left <= gutter + 1 && fit.right >= fit.vw - gutter - 1, `${where}: on a phone the sheet spans the window's width (left ${fit.left}, right ${fit.right}, gutter ${gutter})`).toBe(true);
      } else {
        const grid = (await pickerPanel(page).getByRole('grid').boundingBox())!;
        const list = (await timeList(page).boundingBox())!;
        expect(list.x, `${where}: at 1280 the Time list sits beside the calendar`).toBeGreaterThanOrEqual(grid.x + grid.width - 1);
      }
      await closePanel(d);
      const after = await d.evaluate((drawer) => {
        const out: string[] = [];
        const width = document.documentElement.clientWidth;
        for (const el of [drawer.querySelector('.pp-date-picker input'), drawer.querySelector('.pp-date-picker button'), ...drawer.querySelectorAll('.pp-drawer__footer button')] as HTMLElement[]) {
          if (!el) { out.push('missing'); continue; }
          el.scrollIntoView({ block: 'center' });
          const r = el.getBoundingClientRect();
          if (r.width === 0 || r.height === 0) { out.push(`${el.tagName} not visible`); continue; }
          if (r.left < -1 || r.right > width + 1) out.push(`${el.tagName} cut off sideways`);
          const hit = document.elementFromPoint(r.left + r.width / 2, r.top + Math.min(r.height / 2, 10));
          if (hit && !el.contains(hit) && !hit.contains(el)) out.push(`${el.tagName} "${el.getAttribute('aria-label') ?? el.textContent?.trim()}" covered by ${hit.tagName.toLowerCase()}.${String(hit.className).split(' ')[0]}`);
        }
        const bar = document.querySelector('pp-top-navigation');
        const b = bar?.getBoundingClientRect();
        if (b && b.height) { const top = document.elementFromPoint(width / 2, b.top + b.height / 2); if (top && bar!.contains(top)) out.push('the top bar shows over the drawer'); }
        if (document.documentElement.scrollWidth > width + 1) out.push('the page scrolls sideways');
        return out;
      });
      expect(after, `${where}: after the panel closes`).toEqual([]);
      await expect(mainButton(d, mode === 'schedule' ? SW.schedule : SW.reschedule)).toBeInViewport();
      await cancelButton(d).click();
      await expect(d).toBeHidden();
    }
  });
});

// ================================================================ AC-11 Keyboard only
test.describe('AC-11 Keyboard only', () => {
  test.beforeEach(noBackendOnly);

  const tabTo = async (page: Page, target: Locator, what: string, shift = false) => {
    for (let i = 0; i < 14; i++) {
      if (await target.evaluate((el) => el === document.activeElement || el.contains(document.activeElement))) return;
      await page.keyboard.press(shift ? 'Shift+Tab' : 'Tab');
    }
    throw new Error(`Tab never reached ${what}`);
  };
  async function restByKeyboard(page: Page, d: Locator): Promise<void> {
    await tabTo(page, field(d, SW.length), 'Length');
    for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowDown');
    await tabTo(page, radio(d, SW.inPerson), 'In person');
    await page.keyboard.press('Space');
    await tabTo(page, field(d, SW.place), 'Place');
    await page.keyboard.type('Boardroom 4');
    await tabTo(page, field(d, SW.panel), 'Panel');
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('option', { name: 'Sipho Ndlovu', exact: true })).toBeVisible();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Tab');
    await tabTo(page, mainButton(d), 'Schedule an interview');
    await page.keyboard.press('Enter');
    await expect(d).toBeHidden();
  }
  const BODY = { type: 'TECHNICAL', at: GOOD_AT, length_minutes: 60, where: 'IN_PERSON', place: 'Boardroom 4', panel: ['sub-a-sipho'] };

  test('AC-11 By typing: from the tab\'s button to the saved interview with the keyboard only', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched };
    await onTab(fx, []);
    await scheduleButton(page).focus();
    await page.keyboard.press('Enter');
    const d = drawerOf(page);
    await expect(field(d, SW.type)).toBeFocused();
    await page.keyboard.type('T');
    await tabTo(page, dateTimeField(d), 'Date and time');
    await page.keyboard.type('24 Nov 2026, 10:00');
    await restByKeyboard(page, d);
    expect(lastWrite(sched!).body).toEqual(BODY);
  });

  test('AC-11 Through the panel: Alt + Down, the grid arrows, Enter on the day, the Time list (Down, Enter); Escape closes the panel, then the drawer, and focus returns to the button that opened it', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched };
    await onTab(fx, []);
    await scheduleButton(page).focus();
    await page.keyboard.press('Enter');
    const d = drawerOf(page);
    await expect(field(d, SW.type)).toBeFocused();
    await page.keyboard.type('T');
    await tabTo(page, dateTimeField(d), 'Date and time');
    await page.keyboard.press('Alt+ArrowDown');
    await expect(pickerPanel(page)).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? '')).toBe('Thursday 19 November 2026, today');
    for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowRight');
    await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? '')).toBe('Tuesday 24 November 2026');
    await page.keyboard.press('Enter');
    await expect(dateTimeField(d)).toHaveValue('Tue 24 Nov 2026');
    await expect.poll(() => focusIn(timeList(page)), 'focus in the Time list').toBe(true);
    const focusedTime = () => page.evaluate(() => (document.activeElement?.getAttribute('role') === 'option' ? (document.activeElement.textContent ?? '').trim() : ''));
    const start = TIMES.indexOf(await focusedTime());
    expect(start, 'a time in the list has focus').toBeGreaterThanOrEqual(0);
    const target = TIMES.indexOf('10:00');
    for (let i = start; i < target; i++) await page.keyboard.press('ArrowDown');
    for (let i = start; i > target; i--) await page.keyboard.press('ArrowUp');
    await expect.poll(focusedTime).toBe('10:00');
    await page.keyboard.press('Enter');
    await expect(pickerPanel(page)).toHaveCount(0);
    await expect(dateTimeField(d)).toHaveValue('Tue 24 Nov 2026, 10:00');
    await expect(dateTimeField(d)).toBeFocused();
    // Escape: the panel, then the drawer.
    await page.keyboard.press('Alt+ArrowDown');
    await expect(pickerPanel(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(pickerPanel(page)).toHaveCount(0);
    await expect(d, 'the first Escape closes the panel only').toBeVisible();
    await expect(dateTimeField(d)).toBeFocused();
    await expect(dateTimeField(d)).toHaveValue('Tue 24 Nov 2026, 10:00');
    await restByKeyboard(page, d);
    expect(lastWrite(sched!).body).toEqual(BODY);
    await scheduleButton(page).focus();
    await page.keyboard.press('Enter');
    await expect(field(d, SW.type)).toBeFocused();
    await tabTo(page, dateTimeField(d), 'Date and time');
    await page.keyboard.press('Alt+ArrowDown');
    await expect(pickerPanel(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(pickerPanel(page)).toHaveCount(0);
    await expect(d).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(d).toBeHidden();
    await expect(scheduleButton(page), 'focus returns to the button').toBeFocused();
  });
});

// ================================================================ AC-12 Accessibility
test.describe('AC-12 Accessibility', () => {
  test.beforeEach(noBackendOnly);

  test('AC-12 axe finds no serious or critical issue in the drawer with the panel closed and open (a day and a time chosen, and nothing chosen)', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched };
    await onTab(fx, []);
    const d = await openSchedule(page);
    await page.waitForTimeout(600);
    const scan = async (state: string) => {
      let b = new AxeBuilder({ page }).include('.pp-drawer').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']);
      if (await pickerPanel(page).count()) b = b.include('.pp-date-picker__panel');
      const r = await b.analyze();
      const bad = r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`);
      expect(bad, `${state}: no serious or critical issue`).toEqual([]);
    };
    await scan('closed, empty');
    await openPanel(d);
    await scan('open, nothing chosen');
    await dayButton(page, 'Tuesday 24 November 2026').click();
    await scan('open, a day alone');
    await timeOption(page, '10:00').click();
    await scan('closed, day and time');
    await openPanel(d);
    await scan('open, day and time');
  });
});

// ================================================================ AC-13 Company switch
test.describe('AC-13 Company switch', () => {
  test.beforeEach(noBackendOnly);

  test('AC-13 A\'s Recruiter signs out with the panel open and a day and time typed; B\'s Recruiter signs in in the same tab: no panel is open, and no A day, time or text shows at any moment', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched };
    sched!.set(B_CAND, []);
    await onTab(fx, []);
    const d = await openSchedule(page);
    await typeDateTime(d, '27 Nov 2026, 16:45');
    await expect(dateTimeField(d)).toHaveValue('Fri 27 Nov 2026, 16:45');
    await openPanel(d);
    await expect(timeOption(page, '16:45'), 'A\'s time is chosen in the open panel').toHaveAttribute('aria-selected', 'true');
    await avatarButton(page).dispatchEvent('click');
    await page.getByRole('menuitem', { name: 'Sign out', exact: true }).dispatchEvent('click');
    await expect(page).toHaveURL(/\/sign-in/);
    await expect(pickerPanel(page), 'signing out closes the panel').toHaveCount(0);
    await expect(anyDrawer(page)).toHaveCount(0);
    const aWords = ['27 Nov 2026', 'Friday 27 November 2026', '16:45', 'Bongani'];
    await page.evaluate((words) => {
      const seen: string[] = [];
      (window as unknown as { __seenA: string[] }).__seenA = seen;
      const check = () => {
        const all = `${document.documentElement.outerHTML} ${[...document.querySelectorAll('input, textarea')].map((x) => (x as HTMLInputElement).value).join(' ')}`;
        for (const w of words) if (all.includes(w)) seen.push(`${w} at ${location.pathname}${location.search}`);
      };
      new MutationObserver(check).observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
      document.addEventListener('input', check, true);
      check();
    }, aWords);
    const seenA = () => page.evaluate(() => (window as unknown as { __seenA?: string[] }).__seenA ?? ['the watcher is gone: the page was loaded again']);
    modules!.answers.B = ['onboarding', 'recruitment'];
    const who = WHO.recruiterB;
    if (cognito!.subOf(who.email) === undefined) cognito!.addAccount(who);
    modules!.assign(who.email, who.company);
    hire!.assign(who);
    await signIn.signInAs(who);
    await expect(page).toHaveURL(who.lands!);
    await inApp(page, `/hire/candidates/${B_CAND}?tab=interviews`);
    await interviewsDrawn(page);
    const b = await openSchedule(page);
    await expect(pickerPanel(page), 'no panel open for B').toHaveCount(0);
    await expect(dateTimeField(b), 'no A text').toHaveValue('');
    await expect(pickerAction(b)).toHaveAttribute('aria-expanded', 'false');
    await quiet(page);
    expect(await seenA(), 'nothing of A at any moment').toEqual([]);
    expect(PEOPLE_B.length).toBeGreaterThan(0);
  });
});

// ================================================================ AC-14 Sync
test.describe('AC-14 Sync', () => {
  test('AC-14 sync.json names the new design system ref 5308a3d (40 hex), every synced file matches its hash, and the synced component CSS has the date and time classes', async () => {
    test.skip(test.info().project.name !== 'desktop-1280' || ON_DEV, 'Reads files once, in the no-backend desktop run.');
    const dir = join(__dirname, '..', '..', 'src', 'styles', 'design-system');
    const sync = JSON.parse(readFileSync(join(dir, 'sync.json'), 'utf8')) as { ref: string; files: Record<string, string> };
    expect(sync.ref).toMatch(/^[0-9a-f]{40}$/);
    expect(sync.ref, 'the ref of design system PR 83 (NH-484, one calm employee record), which keeps the date and time part of PR 75').toBe(NEW_REF);
    for (const [f, hash] of Object.entries(sync.files)) expect(createHash('sha256').update(readFileSync(join(dir, f))).digest('hex'), f).toBe(hash);
    const css = readFileSync(join(dir, 'components.css'), 'utf8');
    for (const c of ['.pp-date-picker__panel--with-time', '.pp-date-picker__calendar', '.pp-date-picker__times', '.pp-date-picker__time']) expect(css, c).toContain(c);
  });
});
