import AxeBuilder from '@axe-core/playwright';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { DocumentsFake, storedEmployee } from './support/documents-fake';
import { apiPerson } from './support/employees-fake';
import { ON_DEV, ON_SIGN_IN, avatarButton, type SignInPage } from './support/fixtures';
import { forgetSignIn } from './support/sign-in-again';
import { closeNav, openNav } from './support/mod-02/shell-snapshot';
import { hiddenOrCovered } from './support/onb-03/phone';
import { DocumentFake, type FakeDocument } from './support/onb-15/document-fake';
import { COMPANY_ID, PASSWORD, WHO, quiet, test as base, expect, type Who } from './support/rec-ui/harness';
import { CountFake, SERVER_TEXT, type CountCall } from './support/nh-260/count-fake';

/**
 * NH-260 · "Documents to check" number on every HR page (ONB-10 follow-up). Amber, standard lane. Lock acceptance-lock/nh-260.
 * Spec: /mnt/project-files/onboarding-cards/specs/NH-260.md (rules 1 to 7, AC-1 to AC-11, D-260.1 to D-260.6), spec check passed in
 * round 2 (specs/NH-260-spec-check.md, -2.md). Notes and the test writer's choices: cards/nh-260.md.
 *
 * The app against fakes, at 1280 and 390 wide (AC-10 at 390 only). It uses REC-UI's harness (the people of companies A, B and C, the
 * modules, the Hire API and HR home's employees list; support/rec-ui/harness.ts), ONB-12's person fake (support/documents-fake.ts),
 * ONB-15's document fake (support/onb-15/document-fake.ts) and its own answer to GET /v1/verifications (support/nh-260/count-fake.ts),
 * which builds the waiting answer with the locked ONB-13 helper. It changes none of the locked support files. No pepla-dev test (D-260.6).
 * Nothing calls Bedrock or any paid AI.
 *
 * Pinned by the test writer where the spec leaves a choice (each in cards/nh-260.md):
 *  - D-T-260.1 A "count read" is a GET /v1/verifications whose query is exactly waiting=true. The frame's read and the list's read look
 *              the same; the tests count them together (a fresh load of /hr/documents makes two).
 *  - D-T-260.2 The number is the design system's badge in the sidebar item (`.pp-side-navigation__count`): its text is the bare number and
 *              its spoken name stays "waiting". "No number" is no badge at all.
 *  - D-T-260.3 "Moving through pages" is in-app (links and the sidebar). A full page load starts the app again, as REC-05.3 (D-T-5.3.5)
 *              and the spec's AC-3 ("a fresh load of /hr/documents makes two reads") read it.
 *  - D-T-260.4 The fake answers each company its own number, from the token only. AC-3's race lines up two different numbers and holds
 *              both answers; the sidebar must equal the list's Waiting figure whichever answer lands first.
 *  - D-T-260.5 Someone without hr_staff who still opens the HR frame: an employee or an Admin with the Approve offers tick, on /hire/offers.
 */

const noBackendOnly = () => test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the fakes.');
const phone = () => test.info().project.name === 'phone-390';
const clean = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const LABEL = 'Documents to check';
const REPO = join(__dirname, '..', '..', '..');
/** The document upload API the app was built with (the placeholder in the no-backend run). */
const DOCUMENT_API = new URL(/documentUploadApiUrl\s*:\s*['"`]([^'"`]+)['"`]/.exec(readFileSync(join(REPO, 'pepla-web', 'src', 'environments', 'environment.ts'), 'utf8'))![1]!).origin;
const AI = /\/agent\/|\/ai\/|\/chat|batsi|\/summary|assess-risk|risk-report|bedrock|textract|anthropic|openai/i;
/** Words a failed count read must never put on the page. */
const ERROR_WORDS = [SERVER_TEXT, 'Internal server error', 'ProvisionedThroughput', 'Documents could not be loaded.', 'could not be loaded', 'Something went wrong', 'Forbidden'];

/** An employee or an Admin who holds only the Approve offers tick (no hr_staff): they open the HR frame on /hire/offers. */
const approverA: Who = { email: 'palesa.mahlangu@sunbird-bakery.co.za', givenName: 'Palesa', familyName: 'Mahlangu', groups: ['employee', 'perm-approve-offers'], password: PASSWORD, company: 'A', lands: '/start', full: 'Palesa Mahlangu' };
const adminApproverA: Who = { email: 'musa.radebe@sunbird-bakery.co.za', givenName: 'Musa', familyName: 'Radebe', groups: ['admin', 'perm-approve-offers'], password: PASSWORD, company: 'A', lands: '/admin/ask-batsi', full: 'Musa Radebe' };

const NALEDI = { employee_id: 'EMP-2601', first_name: 'Naledi', last_name: 'Dlamini' };
function documentOf(id: string, type: FakeDocument['document_type']): FakeDocument {
  return {
    document_id: id, employee: NALEDI, document_type: type, file_name: `${type.toLowerCase()}.pdf`, uploaded_at: '2026-11-10T08:00:00.000Z',
    ocr_status: 'MANUAL_REVIEW', ocr_completed_at: '2026-11-10T08:02:00.000Z',
    verification: { confidence: 72, check: 'NEEDS_A_LOOK', read: type === 'BANK_CONFIRMATION' ? { account_holder: 'MS N DLAMINI', bank_name: 'Ubuntu Mutual Bank', account_number: '62001234567', branch_code: '250655', account_type: 'Cheque' } : { name: 'NALEDI', surname: 'DLAMINI' } },
  };
}
const DOC_1 = 'doc_2601000000001';
const DOC_2 = 'doc_2601000000002';

// ---------------------------------------------------------------- fixtures

type Fixtures = { counts: CountFake | null; person: DocumentsFake | null; one: DocumentFake | null };

const test = base.extend<Fixtures>({
  counts: async ({ context, baseURL }, use) => {
    if (ON_DEV) return use(null);
    const fake = new CountFake(new URL(baseURL!).origin);
    await fake.install(context);
    await use(fake);
  },
  // The employee page's one read and the document page's routes, answered in every test so any page opens.
  person: [
    async ({ context, baseURL }, use) => {
      if (ON_DEV) return use(null);
      const fake = new DocumentsFake(new URL(baseURL!).origin);
      fake.add({ employee: storedEmployee({ ...NALEDI }), documents: [] });
      await fake.install(context);
      await use(fake);
    },
    { auto: true },
  ],
  one: [
    async ({ context, baseURL }, use) => {
      if (ON_DEV) return use(null);
      const fake = new DocumentFake(new URL(baseURL!).origin);
      fake.add(documentOf(DOC_1, 'BANK_CONFIRMATION'), documentOf(DOC_2, 'NATIONAL_ID'));
      await fake.install(context);
      await use(fake);
    },
    { auto: true },
  ],
});

type Ctx = { page: Page; signIn: SignInPage; cognito: import('./support/cognito-fake').CognitoFake | null; modules: import('./support/mod-02/modules-fake').ModulesFake | null; hire: import('./support/rec-ui/harness').HireFake | null; counts: CountFake | null; list: import('./support/employees-fake').EmployeesFake | null };

/** The person exists in every fake, once. */
function register(c: Ctx, who: Who): void {
  if (c.cognito && c.cognito.subOf(who.email) === undefined) c.cognito.addAccount(who);
  c.modules?.assign(who.email, who.company);
  c.hire?.assign(who);
  c.counts?.add(who);
}

/** Signed out, opens `path`, signs in there and waits for the page's heading. Returns the number of count reads before the sign-in. */
async function signInAt(c: Ctx, who: Who, path: string): Promise<number> {
  register(c, who);
  await c.page.goto(path);
  await expect(c.signIn.email).toBeVisible();
  const before = c.counts!.reads().length;
  await c.signIn.signInAs(who);
  await expect(c.page).toHaveURL(new RegExp(`${esc(path)}$`));
  await expect(c.page.getByRole('heading', { level: 1 }).first()).toBeVisible({ timeout: 20_000 });
  return before;
}

/** Signs in from the sign-in page and waits for the person's first page. Returns the number of count reads before the sign-in. */
async function enterAs(c: Ctx, who: Who): Promise<number> {
  register(c, who);
  // After this file's own Sign out the tab is already on the sign-in page: the next person signs in right there, with no page load,
  // so whatever the app kept in memory from the last person is still there to go wrong (a page load would wipe it and hide the fault).
  const sameTab = ON_SIGN_IN.test(c.page.url());
  if (sameTab) {
    await c.page.evaluate(() => { (window as unknown as { __nh260?: string }).__nh260 = 'same tab'; });
    await expect(c.signIn.email).toBeVisible();
  } else {
    await c.signIn.open();
  }
  const before = c.counts!.reads().length;
  await c.signIn.signInAs(who);
  await expect(c.page).toHaveURL(new RegExp(`${esc(who.lands!)}$`));
  await expect(c.page.getByRole('heading', { level: 1 }).first()).toBeVisible({ timeout: 20_000 });
  if (sameTab) {
    const mark = await c.page.evaluate(() => (window as unknown as { __nh260?: string }).__nh260);
    expect(mark, 'the next person signed in on the same tab, with no page load').toBe('same tab');
  }
  return before;
}

/** Sign out from the account menu (the HR frame's own Sign out). */
async function signOut(page: Page): Promise<void> {
  await closeNav(page);
  await avatarButton(page).click();
  await page.getByRole('menuitem', { name: 'Sign out', exact: true }).click();
  await expect(page).toHaveURL(ON_SIGN_IN);
}

const docItem = (page: Page): Locator => page.locator('pp-side-navigation a.pp-side-navigation__item[href="/hr/documents"]');
/** The number on "Documents to check", or null when it shows none (D-T-260.2). */
async function shown(page: Page): Promise<string | null> {
  const badge = docItem(page).first().locator('.pp-side-navigation__count');
  return (await badge.count()) ? clean(await badge.textContent()) : null;
}
const sideLink = (page: Page, label: string): Locator => page.locator('pp-side-navigation a.pp-side-navigation__item').filter({ has: page.locator('.pp-side-navigation__label', { hasText: new RegExp(`^\\s*${esc(label)}\\s*$`) }) });
async function clickSide(page: Page, label: string): Promise<void> {
  await openNav(page);
  await sideLink(page, label).first().click();
}
const main = (page: Page) => page.locator('main');
function statValue(page: Page, label: string): Locator {
  const label_ = page.locator('.pp-stat__label').filter({ hasText: new RegExp(`^\\s*${esc(label)}\\s*$`) });
  return main(page).locator('.pp-stat').filter({ has: label_ }).locator('.pp-stat__value');
}
/** The number holds still at `n` (or no number) for a while: nothing later changes it. */
async function holds(page: Page, n: string | null, what: string): Promise<void> {
  await expect.poll(() => shown(page), what).toBe(n);
  await page.waitForTimeout(800);
  expect(await shown(page), `${what} (still, a moment later)`).toBe(n);
}
/** The drawer has finished moving: the item's box is the same twice in a row. */
async function settled(item: Locator): Promise<void> {
  let last = '';
  await expect.poll(async () => {
    const b = JSON.stringify(await item.boundingBox());
    const same = b === last;
    last = b;
    return same;
  }, { intervals: [150, 150, 150, 250, 250, 500], message: 'the drawer stops moving' }).toBe(true);
}
/** No company and no person travels in a count read: the query is exactly waiting=true, no company header, no body (rule 1). */
function companyFree(calls: CountCall[], what: string): void {
  for (const c of calls) {
    expect.soft(c.query, `${what}: the query is exactly waiting=true`).toEqual({ waiting: 'true' });
    expect.soft(Object.keys(c.headers).filter((h) => /tenant|company|organi[sz]ation|x-user|x-person/i.test(h)), `${what}: no company or person header`).toEqual([]);
    const plain = `${c.url.href}\n${JSON.stringify({ ...c.headers, authorization: '<token>' })}\n${c.body ?? ''}`;
    expect.soft(Object.values(COMPANY_ID).filter((id) => plain.includes(id)), `${what}: no company id anywhere in the call`).toEqual([]);
    expect.soft(c.body ?? '', `${what}: no body`).toBe('');
    expect.soft(c.headers['authorization'] ?? '', `${what}: signed in`).toMatch(/^Bearer eyJ/);
  }
}
async function noErrorShown(page: Page, what: string): Promise<void> {
  const text = clean(await page.locator('body').innerText());
  for (const w of ERROR_WORDS) expect.soft(text, `${what}: no "${w}" on the page`).not.toContain(w);
  expect.soft(await page.getByRole('alert').filter({ hasText: /\S/ }).count(), `${what}: no alert`).toBe(0);
}

// ---------------------------------------------------------------- the tests

test.describe('NH-260 "Documents to check" number on every HR page', () => {
  test('AC-1 HR signs in and lands on Today: the sidebar shows the waiting count without the list ever being opened', async ({ page, signIn, cognito, modules, hire, counts, list }) => {
    noBackendOnly();
    const c = { page, signIn, cognito, modules, hire, counts, list };
    const hr = WHO.hrNoTickA;
    const before = await enterAs(c, hr);
    await expect(page).toHaveURL(/\/hr$/);
    await expect.poll(() => shown(page), 'the sidebar shows company A\'s 7').toBe('7');
    expect(await docItem(page).first().locator('.pp-side-navigation__count').getAttribute('aria-label'), 'its spoken name stays "waiting" (rule 5)').toBe('waiting');
    await quiet(page);
    await expect(page, 'still on Today: the list was never opened').toHaveURL(/\/hr$/);
    await expect(page.getByRole('heading', { level: 1 }).first()).not.toHaveText(LABEL);
    const reads = counts!.reads().slice(before);
    expect(reads.length, 'one count read').toBe(1);
    expect(reads[0]!.company, 'with Jane\'s own token (company A)').toBe('A');
    companyFree(reads, 'AC-1');
  });

  test('AC-2 A fresh load of each HR page and of a Hire page, each a new sign-in, shows the number without visiting the list', async ({ page, signIn, cognito, modules, hire, counts, list }) => {
    noBackendOnly();
    const c = { page, signIn, cognito, modules, hire, counts, list };
    const pages: Array<[string, Who, number]> = [
      ['/hr', WHO.recruiterA, 4],
      [`/hr/employees/${NALEDI.employee_id}`, WHO.recruiterA, 5],
      ['/hr/employees/new', WHO.hrNoTickA, 6],
      [`/hr/documents/${DOC_1}`, WHO.hrNoTickA, 8],
      ['/hire/roles', WHO.recruiterA, 9],
    ];
    for (let [path, who, n] of pages) {
      counts!.waiting.A = n; // a different number each time: the number on the page is this sign-in's read
      let before: number;
      if (path.startsWith('/hire')) {
        // Signed out, a Hire link goes to sign-in and then to Today (no way back to the link), so sign in first and then load the
        // Hire page fresh: the app starts again there (D-T-260.3), with Today's read made before the load.
        await enterAs(c, who);
        await expect.poll(() => shown(page), 'Today first').toBe(String(n));
        counts!.waiting.A = n + 1;
        await quiet(page);
        before = counts!.reads().length;
        await page.goto(path);
        await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible({ timeout: 20_000 });
        n = n + 1;
      } else {
        before = await signInAt(c, who, path);
      }
      await expect.poll(() => shown(page), `${path}: the sidebar shows ${n}`).toBe(String(n));
      await quiet(page);
      await expect(page, `${path}: still there, the list never opened`).toHaveURL(new RegExp(`${esc(path)}$`));
      const reads = counts!.reads().slice(before);
      expect(reads.length, `${path}: exactly one count read after this sign-in`).toBe(1);
      companyFree(reads, path);
      await forgetSignIn(page);
    }
  });

  test('AC-3 One read per sign-in across pages; the list adds its own read and its total wins; a fresh load of the list makes two reads and shows the list\'s total in either answer order', async ({ page, signIn, cognito, modules, hire, counts, list }) => {
    noBackendOnly();
    const c = { page, signIn, cognito, modules, hire, counts, list };
    list!.people = [apiPerson({ employee_id: NALEDI.employee_id, first_name: 'Naledi', last_name: 'Dlamini', stage: 'DOCUMENTS_SUBMITTED' })];
    const before = await enterAs(c, WHO.recruiterA);
    const readsNow = () => counts!.reads().length - before;
    await expect.poll(() => shown(page), 'Today: 7').toBe('7');

    // An employee, Add new employee, a Hire page: in-app, no new read, the number stays.
    await main(page).getByRole('link', { name: 'Naledi Dlamini', exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/hr/employees/${NALEDI.employee_id}$`));
    await expect(page.getByRole('heading', { level: 1 }).first()).toHaveText('Naledi Dlamini');
    await quiet(page);
    expect(await shown(page), 'the employee page keeps 7').toBe('7');
    await clickSide(page, 'Today');
    await expect(page).toHaveURL(/\/hr$/);
    await main(page).getByRole('link', { name: 'Add new employee', exact: true }).click();
    await expect(page).toHaveURL(/\/hr\/employees\/new$/);
    await quiet(page);
    expect(await shown(page), 'Add new employee keeps 7').toBe('7');
    await clickSide(page, 'Roles');
    await expect(page).toHaveURL(/\/hire\/roles$/);
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
    await quiet(page);
    expect(await shown(page), 'Roles keeps 7').toBe('7');
    expect(readsNow(), 'one count read for the whole walk').toBe(1);

    // The list: its own read, and the sidebar follows the list's total.
    counts!.waiting.A = 9;
    await clickSide(page, LABEL);
    await expect(page).toHaveURL(/\/hr\/documents$/);
    await expect(statValue(page, 'Waiting'), 'the list\'s Waiting').toHaveText('9');
    await expect.poll(() => shown(page), 'the sidebar follows the list: 9').toBe('9');
    expect(readsNow(), 'the list adds its own read').toBe(2);

    // A fresh load of the list: two reads, two different answers, held; the sidebar ends on the list's total in either order.
    for (const order of ['second first', 'first second'] as const) {
      const from = counts!.reads().length;
      counts!.next.push({ count: 4, hold: true }, { count: 11, hold: true });
      await page.goto('/hr/documents');
      await expect.poll(() => counts!.reads().length - from, `${order}: a fresh load of the list makes two reads`).toBe(2);
      const [a, b] = counts!.reads().slice(from).map((r) => r.seq) as [number, number];
      const [x, y] = order === 'second first' ? [b, a] : [a, b];
      counts!.release(x);
      await page.waitForTimeout(600);
      counts!.release(y);
      await expect(statValue(page, 'Waiting'), `${order}: the list shows its total`).toHaveText(/^(4|11)$/);
      await quiet(page);
      const total = clean(await statValue(page, 'Waiting').textContent());
      await holds(page, total, `${order}: the sidebar shows the list's total (${total})`);
      expect(counts!.reads().length - from, `${order}: exactly two reads`).toBe(2);
    }
    companyFree(counts!.reads().slice(before), 'AC-3');
  });

  test('AC-4 After HR accepts or asks for a new document, the number goes down by one, with no new read', async ({ page, signIn, cognito, modules, hire, counts, list, one }) => {
    noBackendOnly();
    void one;
    const c = { page, signIn, cognito, modules, hire, counts, list };
    const hr = WHO.hrNoTickA;
    let before = await signInAt(c, hr, `/hr/documents/${DOC_1}`);
    await expect.poll(() => shown(page), 'the document page shows 7 (the frame\'s read)').toBe('7');
    await main(page).getByRole('button', { name: 'Accept document', exact: true }).click();
    await expect.poll(() => one!.decisions(DOC_1).length, 'one decision').toBe(1);
    await holds(page, '6', 'after Accept: 6');
    expect(counts!.reads().length - before, 'no new read after deciding').toBe(1);

    // Ask for a new one, on a fresh load of the second document.
    counts!.waiting.A = 6;
    before = counts!.reads().length;
    await page.goto(`/hr/documents/${DOC_2}`);
    await expect.poll(() => shown(page), 'the second document: 6').toBe('6');
    const ask = main(page).getByRole('button', { name: 'Ask for a new one', exact: true });
    await ask.first().click();
    await main(page).getByRole('textbox', { name: 'Reason', exact: true }).fill('The photo is blurred. Please upload a clearer scan.');
    await ask.last().click();
    await expect.poll(() => one!.decisions(DOC_2).length, 'one decision').toBe(1);
    await holds(page, '5', 'after Ask for a new one: 5');
    expect(counts!.reads().length - before, 'one read for the fresh load, none for the decision').toBe(1);
  });

  test('AC-5 People without hr_staff never ask for the count and see no number, on any page they open', async ({ page, signIn, cognito, modules, hire, counts, list }) => {
    noBackendOnly();
    const c = { page, signIn, cognito, modules, hire, counts, list };
    const people: Array<[Who, string[]]> = [
      [WHO.employeeA, []],
      [WHO.tickOnlyA, []],
      [WHO.adminA, []],
      [approverA, ['/hire/offers']],
      [adminApproverA, ['/hire/offers']],
    ];
    for (const [who, more] of people) {
      await enterAs(c, who);
      await quiet(page);
      for (const path of more) {
        await page.goto(path);
        await expect(page).toHaveURL(new RegExp(`${esc(path)}$`));
        await expect(page.locator('pp-side-navigation').first(), `${who.full} on ${path}: the HR frame`).toBeAttached();
        await quiet(page);
        await expect(docItem(page), `${who.full} on ${path}: no "Documents to check"`).toHaveCount(0);
        expect(await page.locator('.pp-side-navigation__count[aria-label="waiting"]').count(), `${who.full} on ${path}: no documents number`).toBe(0);
      }
      await page.waitForTimeout(500);
      expect(counts!.calls.filter((x) => x.email === who.email.toLowerCase()).map((x) => `${x.method} ${x.url.pathname}${x.url.search}`), `${who.full}: no call to /v1/verifications`).toEqual([]);
      await forgetSignIn(page);
    }
    expect(counts!.waitingCalls().map((x) => `${x.email} ${x.url.search}`), 'nobody asked for the waiting documents').toEqual([]);

    // Role taken away: HR signs out and someone without hr_staff signs in on the same tab, then opens the HR frame in-app (Offers).
    await enterAs(c, WHO.hrNoTickA);
    await expect.poll(() => shown(page), 'HR first: 7').toBe('7');
    await signOut(page);
    await enterAs(c, approverA);
    await openNav(page);
    await page.locator('pp-side-navigation a.pp-side-navigation__item[href="/hire/offers"]').first().click();
    await expect(page).toHaveURL(/\/hire\/offers$/);
    await quiet(page);
    expect(counts!.calls.filter((x) => x.email === approverA.email.toLowerCase()).length, 'after HR signed out on this tab: no call for Palesa').toBe(0);
    expect(await shown(page), 'and no number').toBeNull();
  });

  test('AC-6 A failed read (500, then offline) shows no number and no error, the page loads, no retry; the list then works and shows the number', async ({ page, signIn, cognito, modules, hire, counts, list }) => {
    noBackendOnly();
    const c = { page, signIn, cognito, modules, hire, counts, list };
    list!.people = [apiPerson({ employee_id: NALEDI.employee_id, first_name: 'Naledi', last_name: 'Dlamini', stage: 'DOCUMENTS_SUBMITTED' })];
    const hr = WHO.hrNoTickA;

    // A first sign-in that works, so a stale number would have something to show.
    await enterAs(c, hr);
    await expect.poll(() => shown(page), 'a first sign-in: 7').toBe('7');
    counts!.waiting.A = 5;

    for (const [what, plan] of [['500', { status: 500 }], ['offline', { offline: true }]] as const) {
      await signOut(page);
      counts!.next.push(plan);
      const before = await enterAs(c, hr);
      await expect(main(page).getByRole('link', { name: 'Naledi Dlamini', exact: true }), `${what}: Today still loads`).toBeVisible();
      await quiet(page);
      await holds(page, null, `${what}: no number (not the last sign-in's 7)`);
      await noErrorShown(page, what);
      await page.waitForTimeout(1500);
      expect(counts!.reads().length - before, `${what}: one read, no retry`).toBe(1);
      await clickSide(page, LABEL);
      await expect(statValue(page, 'Waiting'), `${what}: the list works`).toHaveText('5');
      await expect.poll(() => shown(page), `${what}: then the sidebar shows 5`).toBe('5');
      await clickSide(page, 'Today');
    }
  });

  test('AC-7 Sign out, then HR of another company signs in on the same tab: only the second read\'s number, never the first person\'s, exactly one new read', async ({ page, signIn, cognito, modules, hire, counts, list }) => {
    noBackendOnly();
    const c = { page, signIn, cognito, modules, hire, counts, list };
    await enterAs(c, WHO.recruiterA);
    await expect.poll(() => shown(page), 'company A: 7').toBe('7');
    await clickSide(page, LABEL);
    await expect(statValue(page, 'Waiting'), 'A opens the list before signing out').toHaveText('7');
    await signOut(page);

    // B's read held: while it waits, no number (never A's 7); then B's 3.
    counts!.next.push({ hold: true });
    let before = await enterAs(c, WHO.recruiterB);
    await expect.poll(() => counts!.reads().length - before, 'B\'s read is asked').toBe(1);
    await holds(page, null, 'while B\'s read waits: no number');
    counts!.release(counts!.reads().at(-1)!.seq);
    await holds(page, '3', 'company B: 3');
    let reads = counts!.reads().slice(before);
    expect(reads.length, 'exactly one new read after B signs in').toBe(1);
    expect(reads[0]!.company, 'with B\'s own token').toBe('B');
    companyFree(reads, 'B');

    // A's read still waiting when A signs out: its late answer never lands on B's sidebar.
    await signOut(page);
    counts!.next.push({ hold: true });
    before = await enterAs(c, WHO.recruiterA);
    await expect.poll(() => counts!.reads().length - before, 'A\'s read is asked').toBe(1);
    const late = counts!.reads().at(-1)!.seq;
    await signOut(page);
    before = await enterAs(c, WHO.recruiterB);
    await expect.poll(() => shown(page), 'company B: 3').toBe('3');
    counts!.release(late);
    await page.waitForTimeout(500);
    await holds(page, '3', 'A\'s late answer changes nothing: 3');
    reads = counts!.reads().slice(before);
    expect(reads.map((r) => r.company), 'one read after B signs in, with B\'s token').toEqual(['B']);
  });

  test('AC-8 When the count is 0 the item shows no number', async ({ page, signIn, cognito, modules, hire, counts, list }) => {
    noBackendOnly();
    const c = { page, signIn, cognito, modules, hire, counts, list };
    counts!.waiting.A = 0;
    const before = await enterAs(c, WHO.hrNoTickA);
    await expect.poll(() => counts!.reads().length - before, 'the read is made').toBe(1);
    await quiet(page);
    await holds(page, null, 'zero: no number');
    await openNav(page);
    expect(clean(await docItem(page).first().innerText()), 'the item reads only "Documents to check"').toBe(LABEL);
  });

  test('AC-9 Only GET, only the documents API host, no AI route', async ({ page, signIn, cognito, modules, hire, counts, list }) => {
    noBackendOnly();
    const c = { page, signIn, cognito, modules, hire, counts, list };
    list!.people = [apiPerson({ employee_id: NALEDI.employee_id, first_name: 'Naledi', last_name: 'Dlamini', stage: 'DOCUMENTS_SUBMITTED' })];
    const seen: Array<{ method: string; url: URL }> = [];
    page.on('request', (r) => {
      const url = new URL(r.url());
      if (url.protocol === 'http:' || url.protocol === 'https:') seen.push({ method: r.method(), url });
    });
    // Company B has onboarding only (no Recruitment), so HR home has no Hire parts: what is seen is the HR frame's own.
    await enterAs(c, WHO.recruiterB);
    await expect.poll(() => shown(page), 'Today: 3').toBe('3');
    await main(page).getByRole('link', { name: 'Naledi Dlamini', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1 }).first()).toHaveText('Naledi Dlamini');
    await quiet(page);

    const verifications = seen.filter((s) => /\/v1\/verifications(\/|$)/.test(s.url.pathname));
    expect(verifications.filter((s) => s.method !== 'OPTIONS').length, 'the count is asked for').toBeGreaterThan(0);
    expect(verifications.filter((s) => s.method !== 'GET' && s.method !== 'OPTIONS').map((s) => `${s.method} ${s.url.pathname}`), 'only GET').toEqual([]);
    expect([...new Set(verifications.map((s) => s.url.origin))], 'only the documents API host').toEqual([DOCUMENT_API]);
    expect(seen.filter((s) => AI.test(s.url.href)).map((s) => s.url.href), 'no AI route is called').toEqual([]);
    companyFree(counts!.reads(), 'AC-9');
  });

  test('AC-10 Phone: with the menu open, "Documents to check" and its number are visible and not under the top bar; every heading and button on the page is clear of it', async ({ page, signIn, cognito, modules, hire, counts, list }) => {
    noBackendOnly();
    test.skip(!phone(), 'Phone width only.');
    const c = { page, signIn, cognito, modules, hire, counts, list };
    list!.people = [apiPerson({ employee_id: NALEDI.employee_id, first_name: 'Naledi', last_name: 'Dlamini', stage: 'DOCUMENTS_SUBMITTED' })];
    await enterAs(c, WHO.recruiterA);
    await expect.poll(() => shown(page), 'Today: 7').toBe('7');
    for (const path of ['/hr', '/hire/roles']) {
      if (path !== '/hr') {
        await clickSide(page, 'Roles');
        await expect(page).toHaveURL(/\/hire\/roles$/);
        await quiet(page);
      }
      expect(await hiddenOrCovered(page), `${path}: every heading and button is visible and clear of the top bar`).toEqual([]);
      await openNav(page);
      const item = docItem(page).first();
      const badge = item.locator('.pp-side-navigation__count');
      await settled(item);
      await expect(item, `${path}: the item is visible`).toBeVisible();
      await expect(badge, `${path}: the number is visible`).toBeVisible();
      await expect(badge).toHaveText('7');
      await item.scrollIntoViewIfNeeded();
      const bar = await page.locator('.pp-top-navigation, [role="banner"]').first().boundingBox();
      for (const [what, box] of [['the item', await item.boundingBox()], ['the number', await badge.boundingBox()]] as const) {
        expect(box, `${path}: ${what} has a box`).not.toBeNull();
        expect(box!.y, `${path}: ${what} starts below the top bar`).toBeGreaterThanOrEqual(bar ? bar.y + bar.height - 1 : 0);
        expect(box!.x + box!.width, `${path}: ${what} is inside the screen`).toBeLessThanOrEqual(390 + 1);
      }
      const hit = await badge.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return !!at && (at === el || el.contains(at) || at.contains(el));
      });
      expect(hit, `${path}: nothing covers the number`).toBe(true);
      await closeNav(page);
    }
  });

  test('AC-11 axe finds no serious or critical issue on HR home with the number showing', async ({ page, signIn, cognito, modules, hire, counts, list }) => {
    noBackendOnly();
    const c = { page, signIn, cognito, modules, hire, counts, list };
    list!.people = [apiPerson({ employee_id: NALEDI.employee_id, first_name: 'Naledi', last_name: 'Dlamini', stage: 'DOCUMENTS_SUBMITTED' })];
    await enterAs(c, WHO.hrNoTickA);
    await expect.poll(() => shown(page), 'Today: 7').toBe('7');
    await quiet(page);
    if (phone()) await openNav(page);
    const results = await new AxeBuilder({ page }).analyze();
    const bad = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    expect(bad.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`), 'no serious or critical issue').toEqual([]);
  });
});
