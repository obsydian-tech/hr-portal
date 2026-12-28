import type { Locator, Page } from '@playwright/test';
import { ON_DEV, avatarButton, type SignInPage } from './support/fixtures';
import type { CognitoFake } from './support/cognito-fake';
import type { ModulesFake } from './support/mod-02/modules-fake';
import { WHO, enter, iso, quiet, watchErrors, type HireFake } from './support/rec-ui/harness';
import { personHeader, type RecordFake } from './support/rec-ui-02/record';
import { tab } from './support/rec-ui-02/notes';
import { IW, canOf, inApp, interviewsDrawn, iv, person, readChosen, readRows, rowsOf, type InterviewsFake, type Iv } from './support/int-ui/interviews';
import { GOOD, SW, anyDrawer, bookedIv, field, fillBooking, mainButton, openReschedule, openSchedule, typeDate, type ScheduleFake } from './support/int-ui/schedule';
import { REASONS, anyDialog, mainButtonOf, openAction, reasonOf, type Action, type CloseFake } from './support/int-ui/close';
import { FW, captureButton, expect, fillSheet, heldIn, isPhone, main, picker, sheetOf, submitOf, test, type Snapshot, type VoteFake } from './support/rec-ui-03/capture';

/**
 * NH-483 · A panel left open when the page moves to another candidate: the booking and reschedule drawer, the close dialog and the feedback
 * sheet shut on every new address, so nothing typed for one candidate can be saved from another candidate's page.
 * Lock acceptance-lock/nh-483. Spec: onboarding-cards/specs/NH-483.md (AC-1 to AC-10, D-483.1 to D-483.5), with its check's F-1 and F-2.
 * Page only. Where the spec is silent, cards/nh-483.md says what these tests take (T-483.1 up).
 *
 * "Goes back" is the browser's own Back with the page still loaded: `goBack` fails when the page was loaded afresh, because then nothing
 * would be open anyway. A save on its way is held back by its stand-in (`refuse({ hold: true })`) and let go with `release()`.
 *
 * Every test runs at 1280 and 390 wide. Page time is 19 Nov 2026 10:00 in Johannesburg. No test calls Bedrock or any paid AI.
 */

type Fx = {
  page: Page; signIn: SignInPage; cognito: CognitoFake | null; modules: ModulesFake | null; hire: HireFake | null; record: RecordFake | null;
  interviews: InterviewsFake | null; sched: ScheduleFake | null; closer: CloseFake | null; voter: VoteFake | null;
};
/** Every panel that can be open for Bongani. */
type Panel = 'book' | 'reschedule' | Action | 'feedback';

const BONGANI = 'cand-bongani';
const TENDAI = 'cand-tendai';
/** A time on a November 2026 day, given in Johannesburg hours. */
const sast = (day: number, hh: number) => iso(Date.UTC(2026, 10, day, hh - 2));
const SIPHO = () => person('Sipho Ndlovu', 'WAITING', { person_id: 'sub-a-sipho' });
const CRITERIA: Snapshot = [{ key: 'forklift_safety', label: 'Forklift safety' }, { key: 'route_planning', label: 'Route planning' }];
const SHEET = FW.title('Bongani', 'Mthembu');

/** Bongani's interview that the panel is opened on. */
const FUTURE = { type: 'CULTURE_FIT', words: 'Culture fit', make: (): Iv => bookedIv('iv-main', sast(23, 10), { type: 'CULTURE_FIT' }) };
const STARTED = {
  type: 'PHONE_SCREEN', words: 'Phone screen',
  make: (): Iv => iv('iv-main', sast(18, 9), 'SCHEDULED', { type: 'PHONE_SCREEN', sequence: 1, can: canOf({ did_not_happen: true, mark_done: true, capture_feedback: true }), panel: [SIPHO()] }),
};
const ON = { book: FUTURE, reschedule: FUTURE, cancel: FUTURE, did_not_happen: STARTED, complete: STARTED, feedback: STARTED } as const;

/** Tendai has two interviews and the first is chosen; left to itself the page would choose the last, so a lost choice shows. */
const tendais = (): Iv[] => [bookedIv('iv-t1', sast(25, 9), { type: 'BEHAVIORAL' }), bookedIv('iv-t2', sast(27, 9), { type: 'FINAL' })];
const TENDAI_ROWS = ['> Behavioral', 'Final'];
const TENDAI_AT = `/hire/candidates/${TENDAI}?tab=interviews&interview=iv-t1`;
const bonganiAt = (id = 'iv-main') => `/hire/candidates/${BONGANI}?tab=interviews&interview=${id}`;

// ---------------------------------------------------------------- what the page shows
const rows = async (page: Page) => (await readRows(page)).map((r) => `${r.selected ? '> ' : ''}${/Phone screen|Technical|Behavioral|Culture fit|Final/.exec(r.text)?.[0] ?? r.text}`);
const words = async (page: Page) => (await page.locator('body').innerText()).split('\n').map((s) => s.trim()).filter(Boolean);
const scheduleMark = (page: Page) => new URL(page.url()).searchParams.get('schedule');
/** No drawer, dialog or feedback page, whoever it is for. On a phone the feedback sheet is a page of its own, not a dialog. */
async function nothingOpen(page: Page): Promise<void> {
  await expect(anyDrawer(page), 'no drawer').toHaveCount(0);
  await expect(anyDialog(page), 'no close dialog').toHaveCount(0);
  await expect(page.getByRole('dialog'), 'nothing else open').toHaveCount(0);
  await expect(page.getByRole('button', { name: FW.submit, exact: true }), 'no feedback sheet').toHaveCount(0);
}
/** Every save sent, from any panel, for anyone. */
const sent = (fx: Fx) => [...fx.sched!.writes, ...fx.closer!.writes, ...fx.voter!.posts].map((c) => ({ path: c.path, status: c.status }));
const pathOf = (p: Panel) => (p === 'book' ? `/v1/candidates/${BONGANI}/interviews` : p === 'feedback' ? '/v1/interviews/iv-main/votes' : `/v1/candidates/${BONGANI}/interviews/iv-main`);

// ---------------------------------------------------------------- steps
async function signedIn(fx: Fx, p: Panel): Promise<void> {
  fx.voter!.snapshot('iv-main', CRITERIA);
  fx.sched!.set(BONGANI, [ON[p].make(), bookedIv('iv-other', sast(30, 9), { type: 'FINAL' })], { done: 1, total: 3 });
  fx.sched!.set(TENDAI, tendais(), { done: 0, total: 2 });
  await enter(fx.page, fx.signIn, fx.cognito, fx.modules, fx.hire, WHO.recruiterA);
}
const nameShown = (page: Page, name: 'Tendai' | 'Bongani') => expect(personHeader(page)).toContainText(name);
/** Tendai's page, then Bongani's, with no page load between them. Bongani's interview that the panel is for is chosen. */
async function tendaiThenBongani(fx: Fx, p: Panel, bongani = bonganiAt()): Promise<void> {
  await signedIn(fx, p);
  await fx.page.goto(TENDAI_AT);
  await nameShown(fx.page, 'Tendai');
  await interviewsDrawn(fx.page);
  await inApp(fx.page, bongani);
  await nameShown(fx.page, 'Bongani');
  await interviewsDrawn(fx.page);
  await quiet(fx.page);
}
/** The browser goes back (`by` entries, or forward when positive) and the page stays loaded. */
async function goBack(page: Page, by = -1): Promise<void> {
  await page.evaluate(() => { (window as unknown as { still?: boolean }).still = true; });
  await page.evaluate((n) => history.go(n), by);
  await quiet(page);
  expect(await page.evaluate(() => (window as unknown as { still?: boolean }).still), 'the page was not loaded afresh').toBe(true);
}
/** Back on Tendai's page: the panel is gone and Tendai's interviews show, the chosen one still chosen. */
async function onTendai(page: Page): Promise<void> {
  await nothingOpen(page);
  await nameShown(page, 'Tendai');
  await expect.poll(() => rows(page), { message: 'Tendai\'s interviews' }).toEqual(TENDAI_ROWS);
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
/** Opens the panel and fills it in, ready to send. Returns its main button. */
async function fillIn(fx: Fx, p: Panel): Promise<Locator> {
  const { page } = fx;
  if (p === 'book') { const d = await openSchedule(page); await fillBooking(d, { ...GOOD, note: 'Bring your licence.' }); return mainButton(d); }
  if (p === 'reschedule') { const d = await openReschedule(page, ON[p].type); await typeDate(d, '26 Nov 2026'); return mainButton(d, SW.reschedule); }
  if (p === 'feedback') { const s = await openSheet(page); await fillSheet(s, { person: 'Sipho Ndlovu', scores: [4, 3], decision: 'Yes', notes: 'Calm under pressure.', criteria: CRITERIA }); return submitOf(s); }
  const d = await openAction(page, p, ON[p].type);
  const reason = reasonOf(d, REASONS[p][0]![1]);
  await reason.check();
  await expect(reason).toBeChecked();
  return mainButtonOf(d, p);
}
/** The stand-in that answers this panel's save. */
const standIn = (fx: Fx, p: Panel): { heldCount: number; release(): void } => (p === 'book' || p === 'reschedule' ? fx.sched! : p === 'feedback' ? fx.voter! : fx.closer!);
/** Fills the panel in and presses its main button. The save is held back; `thenAbort`: the server saves, and its answer is lost. */
async function sendHeld(fx: Fx, p: Panel, thenAbort = false): Promise<void> {
  const button = await fillIn(fx, p);
  if (p === 'book' || p === 'reschedule') fx.sched!.refuse({ kind: p, hold: true, thenAbort });
  else if (p === 'feedback') fx.voter!.refuse({ hold: true, thenAbort });
  else fx.closer!.refuse({ hold: true });
  await button.click();
  await expect.poll(() => standIn(fx, p).heldCount, { message: 'the save is on its way' }).toBe(1);
}
/** Lets the save go and waits until the server has answered it and the page has had time to act on it. It was sent once, for Bongani. */
async function land(fx: Fx, p: Panel): Promise<void> {
  standIn(fx, p).release();
  const status = p === 'book' || p === 'feedback' ? 201 : 200;
  await expect.poll(() => sent(fx), { message: 'sent once, for Bongani, and saved' }).toEqual([{ path: expect.stringMatching(new RegExp(`${pathOf(p)}$`)), status }]);
  await quiet(fx.page);
}
/** The drawer holds nothing a person typed or chose. */
async function expectEmpty(d: Locator): Promise<void> {
  const filled = () => d.evaluate((root) => [...root.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>('input, select, textarea')]
    .filter((e) => (e instanceof HTMLInputElement && (e.type === 'radio' || e.type === 'checkbox') ? e.checked : e.value !== '')).map((e) => e.value));
  await expect(field(d, SW.type)).toBeVisible();
  await expect.poll(filled, { message: 'every field is empty' }).toEqual([]);
  await expect(d.getByText('Sipho Ndlovu'), 'nobody chosen for the panel').toHaveCount(0);
}
/** Books from Tendai's page: an empty drawer under Tendai's name, and one booking, for Tendai. */
async function bookTendai(fx: Fx): Promise<void> {
  const d = await openSchedule(fx.page);
  await expect(d).toContainText('Tendai Ncube');
  await expect(d).not.toContainText('Bongani');
  await expectEmpty(d);
  await fillBooking(d, GOOD);
  await mainButton(d).click();
  await expect(d).toBeHidden();
  await expect.poll(async () => (await rows(fx.page)).length, { message: 'Tendai\'s new interview shows' }).toBe(3);
  expect(sent(fx), 'one booking, for Tendai').toEqual([{ path: expect.stringMatching(new RegExp(`/v1/candidates/${TENDAI}/interviews$`)), status: 201 }]);
}

test.beforeEach(() => test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the fake API.'));

// ================================================================ AC-1 Booking
test.describe('AC-1 Booking', () => {
  test('AC-1 The booking drawer filled in for Bongani, then back to Tendai: it shuts and nothing is sent; "Schedule an interview" opens an empty drawer under Tendai\'s name, and saving it sends one booking, for Tendai', async ({ page, signIn, cognito, modules, hire, record, interviews, sched, closer, voter }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, interviews, sched, closer, voter };
    const errors = watchErrors(page);
    await tendaiThenBongani(fx, 'book');
    await fillIn(fx, 'book');
    await goBack(page);
    await onTendai(page);
    expect(sent(fx), 'nothing was sent for anyone').toEqual([]);
    await bookTendai(fx);
    expect(errors, 'no page error').toEqual([]);
  });
});

// ================================================================ AC-2 Real clicks
test.describe('AC-2 Real clicks', () => {
  test('AC-2 Tendai, the list, Bongani, all by real clicks, the booking drawer filled in, then back two entries: it shuts and nothing is sent; a booking made then is Tendai\'s', async ({ page, signIn, cognito, modules, hire, record, interviews, sched, closer, voter }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, interviews, sched, closer, voter };
    await signedIn(fx, 'book');
    await page.goto(TENDAI_AT);
    await nameShown(page, 'Tendai');
    await interviewsDrawn(page);
    // On a phone the breadcrumb's link to the list is not shown; the menu has one.
    if (isPhone()) {
      await page.getByRole('button', { name: 'Open menu', exact: true }).click();
      await page.getByRole('link', { name: 'Candidates', exact: true }).filter({ visible: true }).click();
    } else await main(page).getByRole('link', { name: 'Candidates', exact: true }).click();
    await expect(page).toHaveURL(/\/hire\/candidates$/);
    await main(page).locator(`a[href*="${BONGANI}"]`).filter({ visible: true }).first().click();
    await nameShown(page, 'Bongani');
    await tab(page, IW.tab).click();
    await interviewsDrawn(page);
    await quiet(page);
    await fillIn(fx, 'book');
    await goBack(page, -2);
    await onTendai(page);
    expect(sent(fx), 'nothing was sent for anyone').toEqual([]);
    await bookTendai(fx);
  });
});

// ================================================================ AC-3 Reschedule
test.describe('AC-3 Reschedule', () => {
  test('AC-3 The reschedule drawer changed for Bongani, then back to Tendai: it shuts and nothing is sent', async ({ page, signIn, cognito, modules, hire, record, interviews, sched, closer, voter }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, interviews, sched, closer, voter };
    await tendaiThenBongani(fx, 'reschedule');
    await fillIn(fx, 'reschedule');
    await goBack(page);
    await onTendai(page);
    expect(sent(fx), 'nothing was sent').toEqual([]);
  });
});

// ================================================================ AC-4 Close dialog
test.describe('AC-4 Close dialog', () => {
  for (const p of ['cancel', 'did_not_happen', 'complete'] as const) {
    test(`AC-4 The close dialog (${p}) open for Bongani with a reason chosen, then back to Tendai: it shuts and nothing is sent`, async ({ page, signIn, cognito, modules, hire, record, interviews, sched, closer, voter }) => {
      const fx: Fx = { page, signIn, cognito, modules, hire, record, interviews, sched, closer, voter };
      await tendaiThenBongani(fx, p);
      await fillIn(fx, p);
      await goBack(page);
      await onTendai(page);
      expect(sent(fx), 'nothing was sent').toEqual([]);
    });
  }
});

// ================================================================ AC-5 Feedback
test.describe('AC-5 Feedback', () => {
  test('AC-5 The feedback sheet filled in for Bongani, then back to Tendai: it shuts, Tendai\'s page shows and nothing is sent; opened again on Bongani\'s page it is empty', async ({ page, signIn, cognito, modules, hire, record, interviews, sched, closer, voter }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, interviews, sched, closer, voter };
    await tendaiThenBongani(fx, 'feedback');
    await fillIn(fx, 'feedback');
    await goBack(page);
    await onTendai(page);
    expect(sent(fx), 'nothing was sent').toEqual([]);
    await goBack(page, 1);
    await nameShown(page, 'Bongani');
    await nothingOpen(page);
    await interviewsDrawn(page);
    const fresh = await openSheet(page);
    const held = await heldIn(fresh);
    expect({ person: held.person, decision: held.decision, notes: held.notes }).toEqual({ person: '', decision: null, notes: '' });
    await expect(submitOf(fresh), 'nothing is chosen, so it cannot be sent').toBeDisabled();
    expect(sent(fx)).toEqual([]);
  });
});

// ================================================================ AC-6 A save on its way
test.describe('AC-6 A save on its way', () => {
  for (const p of ['book', 'reschedule', 'cancel', 'feedback'] as const) {
    test(`AC-6 Back to Tendai while Bongani's save is on its way (${p}): the panel shuts; once it lands it was sent once, for Bongani, Tendai's interviews are not read again, the chosen one stays, nothing opens and there is no page error`, async ({ page, signIn, cognito, modules, hire, record, interviews, sched, closer, voter }) => {
      const fx: Fx = { page, signIn, cognito, modules, hire, record, interviews, sched, closer, voter };
      const errors = watchErrors(page);
      await tendaiThenBongani(fx, p);
      await sendHeld(fx, p);
      await goBack(page);
      await onTendai(page);
      const before = await words(page);
      const reads = interviews!.reads().length;
      await land(fx, p);
      expect(interviews!.reads().length, 'no interviews are read').toBe(reads);
      await onTendai(page);
      expect((await readChosen(page)).text).toContain('Behavioral');
      expect(await words(page), 'the page says what it said before').toEqual(before);
      expect(errors, 'no page error').toEqual([]);
    });
  }

  test('AC-6 Signed out while Bongani\'s feedback is on its way: when it lands no interviews are read', async ({ page, signIn, cognito, modules, hire, record, interviews, sched, closer, voter }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, interviews, sched, closer, voter };
    await tendaiThenBongani(fx, 'feedback');
    await sendHeld(fx, 'feedback');
    // An open drawer covers the account menu, so the clicks go straight to it, as in NH-480.
    await avatarButton(page).dispatchEvent('click');
    await page.getByRole('menuitem', { name: 'Sign out', exact: true }).dispatchEvent('click');
    await expect(page).toHaveURL(/\/sign-in/);
    const reads = interviews!.reads().length;
    await land(fx, 'feedback');
    expect(interviews!.reads().length, 'nothing is read').toBe(reads);
    await expect(page).toHaveURL(/\/sign-in/);
  });
});

// ================================================================ AC-7 The address
test.describe('AC-7 The address', () => {
  test('AC-7 Bongani\'s drawer opened by `schedule=new`, then back to Tendai: the drawer shuts, Tendai\'s address has no `schedule`, also after choosing tabs, and a reload opens no drawer', async ({ page, signIn, cognito, modules, hire, record, interviews, sched, closer, voter }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, interviews, sched, closer, voter };
    await tendaiThenBongani(fx, 'book', `${bonganiAt()}&schedule=new`);
    await expect(anyDrawer(page)).toBeVisible();
    expect(scheduleMark(page), 'the address opened it').toBe('new');
    await goBack(page);
    await onTendai(page);
    expect(scheduleMark(page), 'Tendai\'s address').toBeNull();
    await tab(page, 'Overview').click();
    await expect(page).toHaveURL(/tab=overview/);
    expect(scheduleMark(page), 'after choosing Overview').toBeNull();
    await tab(page, IW.tab).click();
    await interviewsDrawn(page);
    await expect(page).toHaveURL(/tab=interviews/);
    expect(scheduleMark(page), 'after choosing Interviews').toBeNull();
    await page.reload();
    await interviewsDrawn(page);
    await quiet(page);
    await onTendai(page);
    expect(scheduleMark(page)).toBeNull();
  });
});

// ================================================================ AC-8 The new address asks for a panel
test.describe('AC-8 The new address asks for a panel', () => {
  test('AC-8 The booking drawer filled in for Bongani, then back to Tendai\'s address with `schedule=new`: an empty drawer for Tendai shows and stays, and the address keeps its mark', async ({ page, signIn, cognito, modules, hire, record, interviews, sched, closer, voter }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, interviews, sched, closer, voter };
    await signedIn(fx, 'book');
    // Tendai's interviews are held back the first time, so the page has moved on before the address could open its drawer.
    interviews!.refuse({ id: TENDAI, hold: true });
    await page.goto(`${TENDAI_AT}&schedule=new`);
    await nameShown(page, 'Tendai');
    await expect.poll(() => interviews!.heldCount).toBe(1);
    await inApp(page, bonganiAt());
    await nameShown(page, 'Bongani');
    interviews!.release();
    await interviewsDrawn(page);
    await quiet(page);
    await nothingOpen(page);
    await fillIn(fx, 'book');
    await goBack(page);
    await nameShown(page, 'Tendai');
    const d = anyDrawer(page);
    await expect(d).toHaveCount(1);
    await expect(d).toContainText('Tendai Ncube');
    await expect(d).not.toContainText('Bongani');
    await expectEmpty(d);
    expect(scheduleMark(page), 'the address keeps its mark').toBe('new');
    expect(sent(fx)).toEqual([]);
  });
});

// ================================================================ AC-9 Same candidate
test.describe('AC-9 Same candidate', () => {
  /** Two addresses of Bongani: another interview first, then the one the panel is for. */
  async function twoAddresses(fx: Fx, p: Panel): Promise<void> {
    await signedIn(fx, p);
    await fx.page.goto(bonganiAt('iv-other'));
    await nameShown(fx.page, 'Bongani');
    await interviewsDrawn(fx.page);
    await inApp(fx.page, bonganiAt());
    await expect.poll(async () => (await rows(fx.page)).find((r) => r.startsWith('>'))).toBe(`> ${ON[p].words}`);
    await quiet(fx.page);
  }
  async function onFirstAddress(page: Page): Promise<void> {
    await nothingOpen(page);
    await nameShown(page, 'Bongani');
    await expect.poll(async () => (await rows(page)).find((r) => r.startsWith('>')), { message: 'the first address chose the final interview' }).toBe('> Final');
  }
  const chooseMain = async (page: Page, p: Panel) => {
    await rowsOf(page).filter({ hasText: ON[p].words }).getByText(ON[p].words).first().click();
    await expect.poll(async () => (await readChosen(page)).text).toContain(ON[p].words);
  };

  for (const p of ['book', 'reschedule', 'cancel', 'feedback'] as const) {
    test(`AC-9 The panel (${p}) filled in, then back to another address of the same candidate: it shuts and nothing is sent`, async ({ page, signIn, cognito, modules, hire, record, interviews, sched, closer, voter }) => {
      const fx: Fx = { page, signIn, cognito, modules, hire, record, interviews, sched, closer, voter };
      await twoAddresses(fx, p);
      await fillIn(fx, p);
      await goBack(page);
      await onFirstAddress(page);
      expect(sent(fx), 'nothing was sent').toEqual([]);
    });
  }

  for (const [p, lost] of [['book', false], ['reschedule', false], ['cancel', false], ['feedback', false], ['feedback', true]] as const) {
    test(`AC-9 Back to another address of the same candidate while the save is on its way (${p}${lost ? ', its answer lost' : ''}): the panel shuts, and once it lands the interviews are read again and show what was saved`, async ({ page, signIn, cognito, modules, hire, record, interviews, sched, closer, voter }) => {
      const fx: Fx = { page, signIn, cognito, modules, hire, record, interviews, sched, closer, voter };
      const errors = watchErrors(page);
      await twoAddresses(fx, p);
      await sendHeld(fx, p, lost);
      await goBack(page);
      await onFirstAddress(page);
      const reads = interviews!.reads(BONGANI).length;
      await land(fx, p);
      await expect.poll(() => interviews!.reads(BONGANI).length - reads, { message: 'the interviews were read again' }).toBeGreaterThan(0);
      await onFirstAddress(page);
      if (p === 'book') await expect.poll(() => rows(page)).toEqual(['Culture fit', 'Technical', '> Final']);
      else {
        await chooseMain(page, p);
        if (p === 'reschedule') await expect.poll(async () => (await readChosen(page)).text).toContain('26 Nov 2026');
        else if (p === 'cancel') await expect.poll(async () => (await readChosen(page)).text).toContain(IW.cancelled);
        else await expect(captureButton(page), 'the feedback is in, so it is not asked for again').toHaveCount(0);
      }
      await nothingOpen(page);
      expect(errors, 'no page error').toEqual([]);
    });
  }
});

// ================================================================ AC-10 Not shut by mistake
test.describe('AC-10 Not shut by mistake', () => {
  for (const p of ['book', 'reschedule', 'cancel', 'feedback'] as const) {
    test(`AC-10 The first page opened (${p}): the panel opens, stays open and saves once, and there is no page error`, async ({ page, signIn, cognito, modules, hire, record, interviews, sched, closer, voter }) => {
      const fx: Fx = { page, signIn, cognito, modules, hire, record, interviews, sched, closer, voter };
      const errors = watchErrors(page);
      await signedIn(fx, p);
      await page.goto(bonganiAt());
      await nameShown(page, 'Bongani');
      await interviewsDrawn(page);
      await quiet(page);
      const button = await fillIn(fx, p);
      await quiet(page);
      await expect(button, 'still open').toBeVisible();
      await button.click();
      await nothingOpen(page);
      await land(fx, p);
      expect(errors, 'no page error').toEqual([]);
    });
  }

  test('AC-10 The screen turned on its side and back: the booking drawer stays open with what was typed, and saves for Bongani', async ({ page, signIn, cognito, modules, hire, record, interviews, sched, closer, voter }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, interviews, sched, closer, voter };
    await tendaiThenBongani(fx, 'book');
    const button = await fillIn(fx, 'book');
    const upright = page.viewportSize()!;
    for (const size of [{ width: upright.height, height: upright.width }, upright]) {
      await page.setViewportSize(size);
      await quiet(page);
      const d = anyDrawer(page);
      await expect(d).toBeVisible();
      await expect(field(d, SW.note)).toHaveValue('Bring your licence.');
      await expect(field(d, SW.dateTime)).toHaveValue(/24 Nov 2026, 10:00$/);
    }
    await button.click();
    await nothingOpen(page);
    await land(fx, 'book');
  });
});
