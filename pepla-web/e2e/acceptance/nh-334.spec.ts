import type { Locator, Page } from '@playwright/test';
import { ON_DEV, ON_SIGN_IN, expect, test as base, type Login, type SignInPage } from './support/fixtures';
import { VERSION } from './support/onb-05/notice';
import { ME_COMPANY, NOT_EMPLOYEE, type MeFake } from './support/onb-05/me-fake';
import { listOf, type DocState, type DocType, type ListAnswer, type MyDocumentsFake } from './support/onb-06/documents-fake';
import { forgetSignIn } from './support/sign-in-again';
import { giveSteps, type StepCode, type StepPerson } from './support/onb-19/step-me';
import { LEFT, META, NAV_LABEL, OFFLINE, TODAY_TRACKER, TRY_AGAIN, describe as stepLine } from './support/onb-19/words';
import { ServerStep, Watch, holdDocumentsList, pageWatcher, slowFor } from './support/nh-334/asks';

/**
 * NH-334 · Today and My onboarding catch up after an upload (HELP-05 follow-up F-1, F-2, S-1). Green.
 * One test per acceptance criterion, written from the card before any code.
 * Spec: /mnt/project-files/onboarding-cards/specs/NH-334.md (decisions D-334.1 to D-334.7). Notes: ./cards/nh-334.md.
 *
 * Screens only, no-backend run, 1280 and 390 wide (AC-10 at 390 only). GET /v1/me is ONB-05's stand-in with ONB-19's
 * `step` (support/onb-19/step-me.ts); GET /v1/me/documents, the upload link and the S3 PUT are ONB-06's stand-in, which
 * puts an uploaded file in the next list as "With HR" by itself. support/nh-334/asks.ts watches every request as it
 * leaves the browser (its time and whose token it carries), and steers what step the server answers from a moment the
 * test picks (`ServerStep`). Every sentence the page shows comes from support/onb-19/words.ts or ONB-06's row words;
 * none is new.
 *
 * Time: the app may ask GET /v1/me again for up to 90 seconds after an upload (D-334.1: about 2, 5, 10, 20 and 40
 * seconds, at most five), so AC-6, AC-8 and AC-9 wait real time (about two minutes each) with test.setTimeout, and
 * never page.clock: the asks are the app's own timers and the Cognito session must keep working.
 *
 * No pepla-dev test (spec: no new role, permission, table, sign-in or company). Nothing here calls an AI service.
 * Locked once accepted: see ./README.md.
 */

const START = /\/start$/;
const ONBOARDING_URL = /\/start\/onboarding$/;
const ACCEPTED_AT = '2026-11-17T08:00:00.000Z';
const SECOND_PASSWORD = 'Second-Employee-1!';

/** The asks after an upload may go on for this long (AC-6). */
const ASK_WINDOW = 90_000;
/** And none in this long after the last one (AC-6). */
const QUIET = 20_000;
/** How long a full page load (sign-in, page.goto) may take before its first check: generous, for a loaded machine. */
const LOAD = 30_000;
/** AC-5 and AC-7: how long the tests count asks for. */
const COUNT_FOR = 15_000;

const noBackendOnly = () => test.skip(ON_DEV, 'Screens against the stand-ins: no-backend run only (the card has no pepla-dev test).');

// ---------------------------------------------------------------- ONB-06's row words (approved 16 Nov), used as they are
const NAMES: Record<DocType, string> = {
  NATIONAL_ID: 'National ID',
  BANK_CONFIRMATION: 'Bank account confirmation letter',
  MATRIC_CERTIFICATE: 'Matric certificate',
  TERTIARY_QUALIFICATION: 'Tertiary qualifications',
};
const BUTTON: Record<DocType, string> = { NATIONAL_ID: 'Upload ID', BANK_CONFIRMATION: 'Upload bank letter', MATRIC_CERTIFICATE: 'Upload matric', TERTIARY_QUALIFICATION: 'Upload qualification' };
const BUTTON_SENT_BACK: Record<DocType, string> = { NATIONAL_ID: 'Upload a new ID', BANK_CONFIRMATION: 'Upload a new letter', MATRIC_CERTIFICATE: 'Upload a new certificate', TERTIARY_QUALIFICATION: 'Upload qualification' };
const SLUG: Record<DocType, string> = { NATIONAL_ID: 'national-id', BANK_CONFIRMATION: 'bank-letter', MATRIC_CERTIFICATE: 'matric', TERTIARY_QUALIFICATION: 'qualifications' };
const WITH_HR = 'With HR';
const BACK = 'Back to your documents';
const CHECKLIST = 'Upload your documents';
/** The loading words of Today and My onboarding (their skeletons' labels). */
const LOADING = ['Loading your start page', 'Loading your steps'];

/** The three upload sentences, from the shipped words. */
const SENTENCES = [LEFT.both, LEFT.id, LEFT.bank];

// ---------------------------------------------------------------- fixtures

const test = base.extend<{ appOrigin: string; watch: Watch; server: ServerStep; stepMe: void }>({
  appOrigin: async ({ baseURL }, use) => {
    await use(new URL(baseURL!).origin);
  },
  // ONB-19's stand-in: GET /v1/me answers the person's `step`.
  stepMe: [
    async ({ me }, use) => {
      if (me) giveSteps(me);
      await use();
    },
    { auto: true },
  ],
  server: async ({ me, stepMe }, use) => {
    void stepMe;
    await use(new ServerStep(me!));
  },
  watch: async ({ page, appOrigin }, use) => {
    await use(new Watch(page, appOrigin));
  },
});

type Fx = { page: Page; signIn: SignInPage; employee: Login; me: MeFake | null; myDocuments: MyDocumentsFake | null };

/** The two required documents in the states given, the optional two as given (else not uploaded). */
const docs = (id: DocState, bank: DocState, more: Partial<Record<DocType, DocState>> = {}): ListAnswer => listOf({ NATIONAL_ID: id, BANK_CONFIRMATION: bank, ...more });

/** Signs the employee in (consent given unless said) with the step and list given; lands on Today. */
async function arrive(fx: Fx, o: { step: StepCode; documents: ListAnswer; consent?: boolean }): Promise<void> {
  const person: StepPerson = { ...fx.me!.defaultPerson(fx.employee.givenName), consents: o.consent === false ? {} : { [VERSION]: ACCEPTED_AT }, step: o.step };
  fx.me!.people.set(fx.employee.email, person);
  fx.myDocuments!.answer = o.documents;
  await fx.signIn.open();
  await fx.signIn.signInAs(fx.employee);
  await expect(fx.page).toHaveURL(START, { timeout: LOAD });
  await expect(welcome(fx.page, fx.employee.givenName)).toBeVisible({ timeout: LOAD });
}

// ---------------------------------------------------------------- the pages, found by their words

const welcome = (page: Page, name: string) => page.getByRole('heading', { level: 1, name: `Welcome, ${name}`, exact: true });
const todayTracker = (page: Page) => page.getByRole('list', { name: TODAY_TRACKER, exact: true });
const todayItems = (page: Page) => todayTracker(page).getByRole('listitem');
const stepsCard = (page: Page) => page.getByRole('list', { name: 'Your steps to Day 1', exact: true });
const row = (page: Page, type: DocType) => page.getByRole('listitem').filter({ has: page.getByText(NAMES[type], { exact: true }) });
const rowAction = (page: Page, type: DocType, sentBack = false) => {
  const name = (sentBack ? BUTTON_SENT_BACK : BUTTON)[type];
  return row(page, type).getByRole('button', { name, exact: true }).or(row(page, type).getByRole('link', { name, exact: true }));
};
const fileInput = (page: Page) => page.locator('input[type="file"]');
const fileRow = (page: Page, name: string) => page.getByRole('listitem').filter({ hasText: name });
const backToDocuments = (page: Page) => page.getByRole('link', { name: BACK, exact: true }).or(page.getByRole('button', { name: BACK, exact: true }));
const sidebar = (page: Page) => page.getByRole('navigation', { name: 'Main', exact: true });
const pdf = (name: string, size = 300_000) => ({ name, mimeType: 'application/pdf', buffer: Buffer.alloc(size, 0x41) });
const clean = (s: string | null) => (s ?? '').replace(/\s+/g, ' ').trim();

/** One item of a tracker, as a screen reader hears it: "Current step: Documents Upload your ID." */
const itemText = async (item: Locator) => clean(await item.textContent());

/** Today's Documents step: current, with exactly `line` under it ('' = no words under it). */
async function expectTodayDocuments(page: Page, line: string, what: string, timeout?: number): Promise<void> {
  await expect(todayTracker(page), `${what}: Today's tracker "${TODAY_TRACKER}"`).toBeVisible(timeout ? { timeout } : undefined);
  await expect(todayItems(page), `${what}: Today's tracker has its two steps`).toHaveCount(2, timeout ? { timeout } : undefined);
  await expect(todayItems(page).nth(0), `${what}: Consent is done`).toHaveText(/^\s*Done: Consent\s*$/, timeout ? { timeout } : undefined);
  const want = line ? new RegExp(`^\\s*Current step: Documents\\s*${line.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`) : /^\s*Current step: Documents\s*$/;
  await expect(todayItems(page).nth(1), `${what}: Documents is the current step${line ? `, with "${line}"` : ', with no line under it'}`).toHaveText(want, timeout ? { timeout } : undefined);
  await expect(todayItems(page).nth(1), `${what}: Documents is marked as the current step`).toHaveAttribute('aria-current', 'step');
}

/** Today's Documents step: done, "Your ID and bank letter are in." */
async function expectTodayDone(page: Page, what: string, timeout?: number): Promise<void> {
  await expect(todayItems(page).nth(1), `${what}: Documents is done, with "${META.documentsDone}"`).toHaveText(/^\s*Done: Documents\s*Your ID and bank letter are in\.\s*$/, timeout ? { timeout } : undefined);
  await expect(todayItems(page).nth(1), `${what}: Documents is not the current step`).not.toHaveAttribute('aria-current', /.+/);
  for (const s of SENTENCES) await expect(page.getByText(s, { exact: true }), `${what}: no "${s}" on Today`).toHaveCount(0);
}

/** My onboarding's Documents step line ('' when there is none), read from "Your steps to Day 1". */
async function onboardingDocumentsLine(page: Page): Promise<string> {
  await expect(stepsCard(page)).toBeVisible({ timeout: LOAD });
  const t = await itemText(stepsCard(page).getByRole('listitem').nth(1));
  const m = /^(Done|Current step|Not started): Documents\s*(.*)$/.exec(t);
  return m ? m[2]!.trim() : `(not the Documents step: ${t})`;
}

/** On a phone the sidebar is a drawer behind "Open menu": open it first. */
async function openSidebar(page: Page): Promise<void> {
  const menu = page.getByRole('button', { name: 'Open menu', exact: true });
  const phone = (page.viewportSize()?.width ?? 1280) < 768;
  if (phone) {
    await expect(menu, 'the menu button, on a phone').toBeVisible();
    await expect(async () => {
      const box = await sidebar(page).boundingBox();
      if (!box || box.x < 0 || box.x + box.width > 390 + 1 || box.x + box.width <= 0) await menu.click();
      await page.waitForTimeout(400);
      const now = await sidebar(page).boundingBox();
      expect(now && now.x >= 0 && now.x < 390, 'the drawer is on screen').toBe(true);
    }).toPass({ timeout: 15_000 });
  }
  await expect(sidebar(page)).toBeVisible();
}

/** "My onboarding" from the sidebar (behind "Open menu" on a phone): no page load. */
async function toMyOnboarding(page: Page): Promise<void> {
  await openSidebar(page);
  await sidebar(page).getByRole('link', { name: NAV_LABEL, exact: true }).click();
  await expect(page).toHaveURL(ONBOARDING_URL);
  await expect(page.getByRole('heading', { level: 1, name: 'Getting started', exact: true })).toBeVisible();
  // On a phone the drawer closes after the link (it slides away): wait until it is off the screen.
  if ((page.viewportSize()?.width ?? 1280) < 768) {
    await expect.poll(async () => {
      const box = await sidebar(page).boundingBox();
      return !box || box.x + box.width <= 0 || box.x >= 390 || !(await sidebar(page).isVisible());
    }, { message: 'the drawer has closed' }).toBe(true);
  }
}

/** From Today, opens one document's upload page with its row button (no page load), and gives one file. Returns the file's name. */
async function giveFrom(page: Page, type: DocType, o: { sentBack?: boolean; name?: string } = {}): Promise<string> {
  await expect(page.getByRole('heading', { name: CHECKLIST, exact: true })).toBeVisible({ timeout: LOAD });
  await rowAction(page, type, o.sentBack).click();
  await expect(page).toHaveURL(new RegExp(`/start/documents/${SLUG[type]}$`));
  await expect(page.getByRole('heading', { level: 1, name: NAMES[type], exact: true })).toBeVisible();
  const name = o.name ?? `${SLUG[type]}-new.pdf`;
  await fileInput(page).setInputFiles(pdf(name));
  await expect(fileRow(page, name).getByText(WITH_HR, { exact: true }), `${name}: "With HR"`).toBeVisible({ timeout: 15_000 });
  return name;
}

async function back(page: Page): Promise<void> {
  await backToDocuments(page).click();
  await expect(page).toHaveURL(START);
  await expect(todayTracker(page)).toBeVisible();
}

/** Waits real time until `until` (ms since the epoch). */
async function waitUntil(page: Page, until: number): Promise<void> {
  const left = until - Date.now();
  if (left > 0) await page.waitForTimeout(left);
}

// ---------------------------------------------------------------- the tests

test.describe('NH-334 Today and My onboarding catch up after an upload', () => {
  // -------------------------------------------------------------- AC-1
  test('AC-1 Today names what is left, the same line My onboarding shows, for every mix of the two required documents; optional documents change nothing', async ({ page, signIn, employee, me, myDocuments }) => {
    noBackendOnly();
    test.setTimeout(6 * 60_000);
    const fx = { page, signIn, employee, me, myDocuments };
    const cases: Array<[string, DocState, DocState, string]> = [
      ['both not uploaded', 'NOT_UPLOADED', 'NOT_UPLOADED', LEFT.both],
      ['ID with HR, bank letter not uploaded', 'WITH_HR', 'NOT_UPLOADED', LEFT.bank],
      ['bank letter with HR, ID not uploaded', 'NOT_UPLOADED', 'WITH_HR', LEFT.id],
      ['ID with HR, bank letter sent back', 'WITH_HR', 'SENT_BACK', LEFT.bank],
      ['ID sent back, bank letter with HR', 'SENT_BACK', 'WITH_HR', LEFT.id],
      ['both sent back', 'SENT_BACK', 'SENT_BACK', LEFT.both],
      ['ID accepted, bank letter not uploaded', 'ACCEPTED', 'NOT_UPLOADED', LEFT.bank],
      ['ID not uploaded, bank letter accepted', 'NOT_UPLOADED', 'ACCEPTED', LEFT.id],
    ];
    const optional: Array<[string, Partial<Record<DocType, DocState>>]> = [
      ['optional ones not uploaded', {}],
      ['matric sent back, qualification not uploaded', { MATRIC_CERTIFICATE: 'SENT_BACK', TERTIARY_QUALIFICATION: 'NOT_UPLOADED' }],
      ['matric with HR, qualification sent back', { MATRIC_CERTIFICATE: 'WITH_HR', TERTIARY_QUALIFICATION: 'SENT_BACK' }],
    ];
    await arrive(fx, { step: 'DOCUMENTS', documents: docs('NOT_UPLOADED', 'NOT_UPLOADED') });
    for (const [what, id, bank, line] of cases) {
      for (const [extra, more] of optional) {
        const label = `${what}; ${extra}`;
        myDocuments!.answer = docs(id, bank, more);
        await page.goto('/start');
        await expect(page.getByRole('heading', { name: CHECKLIST, exact: true }), `${label}: the list is in`).toBeVisible({ timeout: LOAD });
        await expectTodayDocuments(page, line, `${label}: Today`, LOAD);
        for (const s of SENTENCES.filter((x) => x !== line)) await expect(page.getByText(s, { exact: true }), `${label}: Today does not say "${s}"`).toHaveCount(0);
        // My onboarding, same answers: its tracker line is the one Today shows.
        await page.goto('/start/onboarding');
        // The card shows before the list answers (no line while it loads), so the line is read until it settles.
        await expect.poll(() => onboardingDocumentsLine(page), { message: `${label}: My onboarding's Documents line is the same as Today's`, timeout: LOAD }).toBe(line);
      }
    }
  });

  // -------------------------------------------------------------- AC-2
  test('AC-2 Nothing left but the step has not moved: Today keeps Documents as the current step with no line and none of the three sentences', async ({ page, signIn, employee, me, myDocuments }) => {
    noBackendOnly();
    test.setTimeout(3 * 60_000);
    const fx = { page, signIn, employee, me, myDocuments };
    const cases: Array<[string, ListAnswer]> = [
      ['both with HR', docs('WITH_HR', 'WITH_HR')],
      ['ID accepted, bank letter with HR', docs('ACCEPTED', 'WITH_HR')],
      ['both accepted', docs('ACCEPTED', 'ACCEPTED')],
      ['both with HR, matric and qualification not uploaded or sent back', docs('WITH_HR', 'WITH_HR', { MATRIC_CERTIFICATE: 'SENT_BACK', TERTIARY_QUALIFICATION: 'NOT_UPLOADED' })],
    ];
    await arrive(fx, { step: 'DOCUMENTS', documents: cases[0]![1] });
    for (const [what, documents] of cases) {
      myDocuments!.answer = documents;
      await page.goto('/start');
      await expect(page.getByRole('heading', { name: CHECKLIST, exact: true }), `${what}: the list is in`).toBeVisible({ timeout: LOAD });
      await expectTodayDocuments(page, '', what, LOAD);
      for (const s of SENTENCES) await expect(page.getByText(s, { exact: true }), `${what}: no "${s}" on Today`).toHaveCount(0);
      await expect(page.getByText(META.documentsDone, { exact: true }), `${what}: Today does not say the documents are in while the step is Documents (ONB-19: the step is the API's)`).toHaveCount(0);
    }
  });

  // -------------------------------------------------------------- AC-3
  test('AC-3 The list is not ready (a 500, a refusal, no answer): Today\'s Documents line is "Upload your ID and your bank letter." as ONB-05 made it', async ({ page, signIn, employee, me, myDocuments, context }) => {
    noBackendOnly();
    test.setTimeout(3 * 60_000);
    const fx = { page, signIn, employee, me, myDocuments };
    // The list, had it come, would name only the bank letter: so a page that waits for it, or guesses, is seen.
    for (const [what, canned] of [['the list answers 500', { status: 500, body: { message: 'Internal Server Error' } }], ['the list answers 403', { status: 403, body: { error: NOT_EMPLOYEE } }], ['no answer at all', 'offline']] as const) {
      myDocuments!.nextGets.push(canned);
      await arrive(fx, { step: 'DOCUMENTS', documents: docs('WITH_HR', 'NOT_UPLOADED') });
      await expect.poll(() => myDocuments!.gets().length, { message: `${what}: Today asked for the list` }).toBeGreaterThan(0);
      await expectTodayDocuments(page, LEFT.both, what, LOAD);
      await forgetSignIn(page);
      myDocuments!.nextGets.splice(0);
    }
    // The list does not answer while the test looks (held) ...
    const letGo = await holdDocumentsList(context);
    let released = false;
    try {
      await arrive(fx, { step: 'DOCUMENTS', documents: docs('WITH_HR', 'NOT_UPLOADED') });
      await expectTodayDocuments(page, LEFT.both, 'the list has not answered', LOAD);
      await page.waitForTimeout(5_000);
      await expectTodayDocuments(page, LEFT.both, 'the list has still not answered, 5 seconds on');
      // ... and once it answers, the line names what is left: the sentence above was the "not ready" one, not a fixed one.
      released = true;
      await letGo(true);
      await expectTodayDocuments(page, LEFT.bank, 'the list came in late and names only the bank letter', LOAD);
    } finally {
      if (!released) await letGo(false);
    }
  });

  // -------------------------------------------------------------- AC-4
  test('AC-4 The last required upload moves the step without a reload: Today says the documents are in, My onboarding says "Step 3 of 4: In review"; also with the order swapped and with a sent-back letter given again', async ({ page, signIn, employee, me, myDocuments, server, watch }) => {
    noBackendOnly();
    test.setTimeout(3 * 60_000);
    const fx = { page, signIn, employee, me, myDocuments };
    const runs: Array<[string, ListAnswer, DocType, boolean]> = [
      ['ID with HR, the bank letter last', docs('WITH_HR', 'NOT_UPLOADED'), 'BANK_CONFIRMATION', false],
      ['bank letter with HR, the ID last', docs('NOT_UPLOADED', 'WITH_HR'), 'NATIONAL_ID', false],
      ['ID with HR, a sent-back bank letter given again', docs('WITH_HR', 'SENT_BACK'), 'BANK_CONFIRMATION', true],
    ];
    for (const [what, documents, last, sentBack] of runs) {
      server.off();
      await arrive(fx, { step: 'DOCUMENTS', documents });
      const opened = Date.now();
      // The server has moved the step by the time the app asks again.
      server.then([], 'IN_REVIEW');
      await giveFrom(page, last, { sentBack });
      await back(page);
      await expectTodayDone(page, `${what}: back on Today`, 30_000);
      await expect(todayItems(page).nth(0), `${what}: Consent is still done`).toHaveText(/^\s*Done: Consent\s*$/);
      await toMyOnboarding(page);
      await expect(page.getByText(stepLine('IN_REVIEW'), { exact: true }), `${what}: My onboarding says "${stepLine('IN_REVIEW')}"`).toBeVisible();
      await expect(page.getByText(stepLine('DOCUMENTS'), { exact: true }), `${what}: not "${stepLine('DOCUMENTS')}"`).toHaveCount(0);
      expect(watch.loadsFrom(opened), `${what}: no page load from opening the upload page to the end (no reload, no page.goto)`).toBe(0);
      expect(watch.asksFrom(watch.lastPut()).length, `${what}: the app asked GET /v1/me again after the upload`).toBeGreaterThan(0);
      await forgetSignIn(page);
    }
  });

  // -------------------------------------------------------------- AC-5
  test('AC-5 The server is slow: Documents for the first two asks, In review on the third; the pages catch up without a reload and then ask nothing more for 15 seconds', async ({ page, signIn, employee, me, myDocuments, server, watch }) => {
    noBackendOnly();
    test.setTimeout(3 * 60_000);
    const fx = { page, signIn, employee, me, myDocuments };
    await arrive(fx, { step: 'DOCUMENTS', documents: docs('WITH_HR', 'NOT_UPLOADED') });
    const opened = Date.now();
    server.then(['DOCUMENTS', 'DOCUMENTS'], 'IN_REVIEW');
    await giveFrom(page, 'BANK_CONFIRMATION');
    const put = watch.lastPut();
    await back(page);
    // The page holds Documents as the current step, no line, until the third answer.
    await expectTodayDone(page, 'after the third ask', ASK_WINDOW);
    const asks = watch.asksFrom(put);
    expect(asks.length, 'it took three asks: two answered Documents, the third In review').toBe(3);
    expect(server.answered, 'the answers the app got after the upload').toEqual(['DOCUMENTS', 'DOCUMENTS', 'IN_REVIEW']);
    const moved = asks[2]!.at;
    await toMyOnboarding(page);
    await expect(page.getByText(stepLine('IN_REVIEW'), { exact: true }), 'My onboarding caught up too').toBeVisible();
    await waitUntil(page, moved + COUNT_FOR);
    expect(watch.asksFrom(moved + 1).map((a) => `${a.at - moved} ms after the step moved`), `no GET /v1/me in the ${COUNT_FOR / 1000} seconds after the answer that moved the step`).toEqual([]);
    expect(watch.loadsFrom(opened), 'no page load from opening the upload page to the end').toBe(0);
  });

  // -------------------------------------------------------------- AC-6
  test('AC-6 The asks stop: when the step never moves, at least 2 and at most 5 asks, all within 90 seconds, none in the 20 seconds after; the page stays on Documents with no line and no error', async ({ page, signIn, employee, me, myDocuments, watch }) => {
    noBackendOnly();
    test.setTimeout(4 * 60_000);
    const fx = { page, signIn, employee, me, myDocuments };
    await arrive(fx, { step: 'DOCUMENTS', documents: docs('WITH_HR', 'NOT_UPLOADED') });
    const opened = Date.now();
    await giveFrom(page, 'BANK_CONFIRMATION');
    const put = watch.lastPut();
    await back(page);
    await pageWatcher.start(page, { offline: OFFLINE, tryAgain: TRY_AGAIN, loading: LOADING, refusals: [NOT_EMPLOYEE] });
    await waitUntil(page, put + ASK_WINDOW + QUIET);
    const asks = watch.asksFrom(put).map((a) => a.at - put);
    expect(asks.length, `at least 2 asks after the upload (got ${asks.length}: ${asks.join(', ')} ms)`).toBeGreaterThanOrEqual(2);
    expect(asks.length, `at most 5 asks after the upload (got ${asks.length}: ${asks.join(', ')} ms)`).toBeLessThanOrEqual(5);
    expect(asks.filter((t) => t > ASK_WINDOW), `every ask within ${ASK_WINDOW / 1000} seconds of the upload, and none in the ${QUIET / 1000} seconds after the last`).toEqual([]);
    await expectTodayDocuments(page, '', 'the step never moved');
    expect(await pageWatcher.seen(page), 'no connection message, Try again, skeleton or refusal at any time').toEqual([]);
    expect(watch.loadsFrom(opened), 'no page load').toBe(0);
  });

  // -------------------------------------------------------------- AC-7
  test('AC-7 Only the last required upload asks: a first required upload, and a matric or a qualification, ask nothing; Today names the document still left at once', async ({ page, signIn, employee, me, myDocuments, watch }) => {
    noBackendOnly();
    test.setTimeout(3 * 60_000);
    const fx = { page, signIn, employee, me, myDocuments };

    // 1. The ID first, the bank letter still to give.
    await arrive(fx, { step: 'DOCUMENTS', documents: docs('NOT_UPLOADED', 'NOT_UPLOADED') });
    const opened = Date.now();
    await giveFrom(page, 'NATIONAL_ID');
    let put = watch.lastPut();
    await waitUntil(page, put + COUNT_FOR);
    expect(watch.asksFrom(put).length, `the ID with the bank letter still to give: no GET /v1/me in ${COUNT_FOR / 1000} seconds`).toBe(0);
    await back(page);
    await expectTodayDocuments(page, LEFT.bank, 'after the ID, the line names the bank letter at once', 2_000);
    expect(watch.loadsFrom(opened), 'no page load').toBe(0);
    await forgetSignIn(page);

    // 2. Both required ones with HR, step still Documents: a matric, then a qualification.
    for (const type of ['MATRIC_CERTIFICATE', 'TERTIARY_QUALIFICATION'] as const) {
      await arrive(fx, { step: 'DOCUMENTS', documents: docs('WITH_HR', 'WITH_HR') });
      await giveFrom(page, type);
      put = watch.lastPut();
      await waitUntil(page, put + COUNT_FOR);
      expect(watch.asksFrom(put).length, `${NAMES[type]} with both required documents with HR: no GET /v1/me in ${COUNT_FOR / 1000} seconds`).toBe(0);
      await back(page);
      await expectTodayDocuments(page, '', `after ${NAMES[type]}`);
      await forgetSignIn(page);
    }

    // 3. A matric while a required one is still to give.
    await arrive(fx, { step: 'DOCUMENTS', documents: docs('WITH_HR', 'NOT_UPLOADED') });
    await giveFrom(page, 'MATRIC_CERTIFICATE');
    put = watch.lastPut();
    await waitUntil(page, put + COUNT_FOR);
    expect(watch.asksFrom(put).length, `a matric with the bank letter still to give: no GET /v1/me in ${COUNT_FOR / 1000} seconds`).toBe(0);
    await back(page);
    await expectTodayDocuments(page, LEFT.bank, 'after the matric');
  });

  // -------------------------------------------------------------- AC-8
  test('AC-8 A failed ask keeps the page: a 500 then In review ends on Documents done with no error on the way; every ask failing leaves the page as it was, no error, no Try again', async ({ page, signIn, employee, me, myDocuments, server, watch }) => {
    noBackendOnly();
    test.setTimeout(5 * 60_000);
    const fx = { page, signIn, employee, me, myDocuments };
    const words = { offline: OFFLINE, tryAgain: TRY_AGAIN, loading: LOADING, refusals: [NOT_EMPLOYEE] };

    // 1. The first extra ask gets a 500, the next In review.
    await arrive(fx, { step: 'DOCUMENTS', documents: docs('WITH_HR', 'NOT_UPLOADED') });
    await pageWatcher.start(page, words);
    me!.nextGets.push({ status: 500, body: { message: 'Internal Server Error' } });
    server.then([], 'IN_REVIEW');
    await giveFrom(page, 'BANK_CONFIRMATION');
    let put = watch.lastPut();
    await back(page);
    await expectTodayDone(page, 'a 500, then In review', ASK_WINDOW);
    expect(watch.asksFrom(put).length, 'the ask after the 500 still went').toBeGreaterThanOrEqual(2);
    expect(await pageWatcher.seen(page), 'a 500 then In review: no connection message, Try again, skeleton or refusal at any time').toEqual([]);
    await forgetSignIn(page);

    // 2. Every extra ask fails: 500, 403, no answer, in turn.
    server.off();
    await arrive(fx, { step: 'DOCUMENTS', documents: docs('WITH_HR', 'NOT_UPLOADED') });
    await pageWatcher.start(page, words);
    for (let i = 0; i < 12; i++) me!.nextGets.push(i % 3 === 0 ? { status: 500, body: { message: 'Internal Server Error' } } : i % 3 === 1 ? { status: 403, body: { error: NOT_EMPLOYEE } } : 'offline');
    await giveFrom(page, 'BANK_CONFIRMATION');
    put = watch.lastPut();
    await back(page);
    await expectTodayDocuments(page, '', 'every ask failing, just back on Today');
    await waitUntil(page, put + ASK_WINDOW + 5_000);
    expect(watch.asksFrom(put).length, 'the app did ask again').toBeGreaterThan(0);
    await expectTodayDocuments(page, '', 'every ask failed');
    await expect(welcome(page, employee.givenName)).toBeVisible();
    await expect(page.getByRole('heading', { name: CHECKLIST, exact: true }), 'the checklist is still there').toBeVisible();
    await toMyOnboarding(page);
    await expect(page.getByText(stepLine('DOCUMENTS'), { exact: true }), 'My onboarding still says Documents').toBeVisible();
    expect(await pageWatcher.seen(page), 'every ask failed: no connection message, Try again, skeleton or refusal at any time').toEqual([]);
  });

  // -------------------------------------------------------------- AC-9
  test('AC-9 Sign-out stops the asks: once they have started, none with the first person\'s token after sign-out, none for the next person beyond their page\'s own, and nothing of the first person on the next person\'s page', async ({ page, signIn, employee, me, myDocuments, watch, cognito, context }) => {
    noBackendOnly();
    test.setTimeout(4 * 60_000);
    const fx = { page, signIn, employee, me, myDocuments };
    await arrive(fx, { step: 'DOCUMENTS', documents: docs('WITH_HR', 'NOT_UPLOADED') });
    // From here, an ask already on its way when the person signs out comes back late, after the next person is in.
    await slowFor(context, employee.email, 6_000);
    await giveFrom(page, 'BANK_CONFIRMATION');
    const put = watch.lastPut();
    // Sign out from the upload page as soon as the first extra ask has left (D-334.1: about 2 seconds after the
    // upload), so the asks have started, the first is still on its way (its answer is held 6 seconds) and more are due.
    await expect.poll(() => watch.asksFrom(put).length, { message: 'the asks after the last upload start', timeout: 15_000, intervals: [50] }).toBeGreaterThan(0);
    await page.getByRole('button', { name: /^Your account/ }).click();
    await page.getByRole('menuitem', { name: 'Sign out', exact: true }).click();
    await expect(page).toHaveURL(ON_SIGN_IN);
    const out = Date.now();
    expect(out - put, 'signed out within a few seconds of the upload').toBeLessThan(15_000);

    const second = { email: 'ayanda.zulu@sunbird-bakery.co.za', password: SECOND_PASSWORD, givenName: 'Ayanda', familyName: 'Zulu', groups: ['employee'] };
    cognito!.addAccount(second);
    const secondPerson: StepPerson = { firstName: 'Ayanda', company: 'Sunbird Bakery', department: 'Sales', startDate: '2027-01-11', consents: { [VERSION]: ACCEPTED_AT }, step: 'DOCUMENTS' };
    me!.people.set(second.email, secondPerson);
    myDocuments!.answer = docs('NOT_UPLOADED', 'NOT_UPLOADED');
    await signIn.signInAs(second);
    await expect(page).toHaveURL(START, { timeout: 20_000 });
    const inAt = Date.now();
    await expect(welcome(page, 'Ayanda')).toBeVisible();

    // Look at the page every second until the first person's asks would all have gone.
    const firstPersonSeen: string[] = [];
    while (Date.now() < put + ASK_WINDOW + 5_000) {
      const text = clean(await page.locator('body').textContent());
      for (const w of [employee.givenName, 'Operations', 'Starts 1 Dec 2026', ME_COMPANY]) if (text.includes(w) && !firstPersonSeen.includes(w)) firstPersonSeen.push(w);
      await page.waitForTimeout(1_000);
    }
    expect(firstPersonSeen, 'nothing of the first person ever shows on the next person\'s page').toEqual([]);
    const first = employee.email.toLowerCase();
    expect(watch.asks.filter((a) => a.email === first && a.at > out).map((a) => `${a.at - out} ms after sign-out`), 'no GET /v1/me with the first person\'s token after sign-out').toEqual([]);
    const theirs = watch.asks.filter((a) => a.email === second.email && a.at >= inAt - 5_000);
    expect(theirs.length, 'the next person\'s page asks GET /v1/me once, for its own load, and nothing more').toBe(1);
    expect(watch.asks.filter((a) => a.at > out && a.email !== second.email).length, 'no GET /v1/me without a token, or with any other token, after sign-out').toBe(0);
    await expect(welcome(page, 'Ayanda')).toBeVisible();
    await expect(page.getByText('Sales · Starts 11 Jan 2027', { exact: true }), 'the next person\'s own department and start date').toBeVisible();
    await expectTodayDocuments(page, LEFT.both, 'the next person\'s own step and line');
  });

  // -------------------------------------------------------------- AC-10
  test('AC-10 Phone: after the last upload Today\'s tracker and its Documents line are on screen and not under the top bar, and My onboarding is reached through "Open menu"', async ({ page, signIn, employee, me, myDocuments, server }, testInfo) => {
    noBackendOnly();
    test.skip(testInfo.project.name !== 'phone-390', 'The phone criterion: runs at 390 wide.');
    const fx = { page, signIn, employee, me, myDocuments };
    const onScreen = async (part: Locator, what: string) => {
      const viewport = page.viewportSize()!;
      await part.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'nearest' }));
      await expect(part, `${what}: visible`).toBeVisible();
      const b = (await part.boundingBox())!;
      expect(b.x, `${what}: left edge on screen`).toBeGreaterThanOrEqual(0);
      expect(b.x + b.width, `${what}: right edge on screen`).toBeLessThanOrEqual(viewport.width);
      expect(b.y, `${what}: top on screen`).toBeGreaterThanOrEqual(0);
      expect(b.y + b.height, `${what}: bottom on screen`).toBeLessThanOrEqual(viewport.height);
      const onTop = await part.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const hit = document.elementFromPoint(r.x + r.width / 2, r.y + Math.min(r.height / 2, 8));
        return !!hit && (el === hit || el.contains(hit) || hit.contains(el));
      });
      expect(onTop, `${what}: nothing sits on top of it (the top bar included)`).toBe(true);
    };

    // Before: the line names the bank letter, on screen.
    await arrive(fx, { step: 'DOCUMENTS', documents: docs('WITH_HR', 'NOT_UPLOADED') });
    await expectTodayDocuments(page, LEFT.bank, 'phone, before the upload');
    await onScreen(todayItems(page).nth(1), 'phone, before: Today\'s Documents step with "Upload your bank letter."');
    await page.evaluate(() => window.scrollTo(0, 0));

    server.then([], 'IN_REVIEW');
    await giveFrom(page, 'BANK_CONFIRMATION');
    await back(page);
    await expectTodayDone(page, 'phone, after the upload', 30_000);
    const scroll = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, win: window.innerWidth }));
    expect(scroll.doc, 'no sideways scroll').toBeLessThanOrEqual(scroll.win);
    await onScreen(todayTracker(page), 'phone, after: Today\'s tracker');
    await onScreen(todayItems(page).nth(0), 'phone, after: Consent');
    await onScreen(todayItems(page).nth(1), 'phone, after: Documents');
    await onScreen(page.getByText(META.documentsDone, { exact: true }), `phone, after: "${META.documentsDone}"`);
    await page.evaluate(() => window.scrollTo(0, 0));
    await toMyOnboarding(page);
    await onScreen(page.getByText(stepLine('IN_REVIEW'), { exact: true }), `phone: "${stepLine('IN_REVIEW')}"`);
  });

  // -------------------------------------------------------------- AC-11
  test('AC-11 Nothing else moves: before consent, In review and Verified as ONB-05 and ONB-19 made them; the upload page lists only the newest file; only the card\'s calls, each extra ask with the sign-in token and no new header', async ({ page, signIn, employee, me, myDocuments, server, watch }) => {
    noBackendOnly();
    test.setTimeout(3 * 60_000);
    const fx = { page, signIn, employee, me, myDocuments };

    // Before consent: Consent current, Documents not started, no line, no checklist.
    await arrive(fx, { step: 'DOCUMENTS', documents: docs('WITH_HR', 'NOT_UPLOADED'), consent: false });
    await expect(todayItems(page)).toHaveCount(2);
    await expect(todayItems(page).nth(0), 'before consent: Consent is the current step').toHaveText(/^\s*Current step: Consent\s*$/);
    await expect(todayItems(page).nth(1), 'before consent: Documents is not started, no line').toHaveText(/^\s*Not started: Documents\s*$/);
    for (const s of SENTENCES) await expect(page.getByText(s, { exact: true }), `before consent: no "${s}"`).toHaveCount(0);
    expect(myDocuments!.gets().length, 'before consent: the list is never asked for').toBe(0);
    await forgetSignIn(page);

    // In review and Verified: Today says the documents are in, whatever the list says (the step is the API's).
    for (const [step, documents] of [
      ['IN_REVIEW', docs('WITH_HR', 'SENT_BACK')],
      ['IN_REVIEW', docs('NOT_UPLOADED', 'NOT_UPLOADED')],
      ['VERIFIED', docs('ACCEPTED', 'SENT_BACK')],
    ] as const) {
      await arrive(fx, { step, documents });
      await expect(page.getByRole('heading', { name: CHECKLIST, exact: true })).toBeVisible({ timeout: LOAD });
      await expectTodayDone(page, `${step} with ${documents.documents.slice(0, 2).map((d) => d.state).join(' and ')}`);
      await expect(todayItems(page).nth(0)).toHaveText(/^\s*Done: Consent\s*$/);
      await toMyOnboarding(page);
      await expect(page.getByText(stepLine(step), { exact: true }), `${step}: My onboarding as ONB-19 made it`).toBeVisible();
      await forgetSignIn(page);
    }

    // S-1: the upload page lists only the newest file for the ID, the bank letter and the matric.
    const two = (state: DocState, newest: string, older: string) => ({ state, files: [{ fileName: newest, uploadedAt: '2026-11-12T08:15:00.000Z', state }, { fileName: older, uploadedAt: '2026-11-05T08:15:00.000Z', state: 'SENT_BACK' as DocState, returnedAt: '2026-11-06T08:15:00.000Z', returnedBy: 'Pieter van Wyk', reason: 'The letter is older than 3 months.' }] });
    await arrive(fx, {
      step: 'DOCUMENTS',
      documents: listOf({ NATIONAL_ID: two('WITH_HR', 'id-new.pdf', 'id-old.pdf'), BANK_CONFIRMATION: two('WITH_HR', 'bank-new.pdf', 'bank-old.pdf'), MATRIC_CERTIFICATE: two('WITH_HR', 'matric-new.pdf', 'matric-old.pdf') }),
    });
    for (const [type, newest, older] of [['NATIONAL_ID', 'id-new.pdf', 'id-old.pdf'], ['BANK_CONFIRMATION', 'bank-new.pdf', 'bank-old.pdf'], ['MATRIC_CERTIFICATE', 'matric-new.pdf', 'matric-old.pdf']] as const) {
      await page.goto(`/start/documents/${SLUG[type]}`);
      await expect(page.getByRole('heading', { level: 1, name: NAMES[type], exact: true })).toBeVisible({ timeout: LOAD });
      await expect(fileRow(page, newest).getByText(WITH_HR, { exact: true }), `${NAMES[type]}: the newest file`).toBeVisible();
      await expect(page.getByText(older), `${NAMES[type]}: only the newest file is listed (S-1, by design)`).toHaveCount(0);
    }
    await forgetSignIn(page);

    // The calls of a whole run: sign in, the last upload, the asks, Today, My onboarding.
    const from = Date.now();
    await arrive(fx, { step: 'DOCUMENTS', documents: docs('WITH_HR', 'NOT_UPLOADED') });
    server.then(['DOCUMENTS'], 'IN_REVIEW');
    await giveFrom(page, 'BANK_CONFIRMATION');
    const put = watch.lastPut();
    await back(page);
    await expectTodayDone(page, 'the whole run', ASK_WINDOW);
    await toMyOnboarding(page);
    const allowed = ['GET /v1/me', 'GET /v1/me/documents', 'POST /v1/me/consent', 'POST /v1/me/documents/upload-url', 'PUT s3', 'GET /v1/company/modules', 'GET /v1/company']; // child lock of nh-388: + the company name read (MT-02)
    const calls = watch.calls.filter((c) => c.at >= from);
    expect([...new Set(calls.map((c) => c.name).filter((n) => !allowed.includes(n)))], 'every call is one the employee pages made before this card').toEqual([]);
    const extra = watch.asksFrom(put);
    expect(extra.length, 'the extra asks were made').toBeGreaterThanOrEqual(2);
    for (const [i, a] of extra.entries()) {
      expect(a.headers['authorization'] ?? '', `extra ask ${i + 1}: carries the sign-in token`).toMatch(/^Bearer eyJ/);
      expect(a.email, `extra ask ${i + 1}: the person's own token`).toBe(employee.email.toLowerCase());
      expect(Object.keys(a.headers).filter((h) => /^(x-|idempotency)/i.test(h)), `extra ask ${i + 1}: no X- or Idempotency-Key header`).toEqual([]);
    }
  });
});
