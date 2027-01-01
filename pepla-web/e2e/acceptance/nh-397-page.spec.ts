import type { Locator, Page } from '@playwright/test';
import type { CognitoFake, FakeAccount } from './support/cognito-fake';
import { DocumentsFake } from './support/documents-fake';
import { EmployeesFake } from './support/employees-fake';
import { FAKE, ON_DEV, avatarButton, expect, test as base, type Login, type SignInPage } from './support/fixtures';
import { ModulesFake } from './support/mod-02/modules-fake';
import { closeNav, navItems, openNav } from './support/mod-02/shell-snapshot';
import { PeopleFake } from './support/nh-369/people-fake';
import { RecordFake } from './support/nh-370/record-fake';
import { RequestsFake, request, rid } from './support/nh-373-hr/requests-fake';
import { PauseFake, Traffic, inReach, markTokens } from './support/nh-395-page/world';
import { ALL, NONE, ROW_GO, SetUpFake, UsersFake, W, type Company, type Facts, type Line } from './support/nh-397-page/world';
import { forgetSignIn } from './support/sign-in-again';
import { typePassword } from './support/nh-558/password'; // NH-558: a bank change asks for the password first

/**
 * NH-397 (MT-11) step B, lock nh-397-page: the Set-up page and the Company set-up card on Today, Users and roles for every company,
 * and the owner's Change requests screens. Spec: onboarding-cards/specs/NH-397.md, step B, AC-B1 to AC-B10; decisions D-397.1,
 * D-397.7, D-397.9 to D-397.20; words W-397.1 to W-397.17 (section 7; the lines marked "wording owed" take the recommended option,
 * rule 7a). Card notes: cards/nh-397-page.md.
 *
 * Every test opens the app at 1280 and 390 (AC-B9 at 390 only) against stand-ins: "my company" (support/nh-395-page/world.ts, paused or
 * not), the set-up read and Users and roles (support/nh-397-page/world.ts: step A's two routes), the modules read (MOD-02), the change
 * requests (NH-373), the People list and the record (NH-369, NH-370) and the Cognito stand-in. No dev test: step A's AC-A13 proves the
 * real server; these are screens. Company names and people are test data and never Sunbird Bakery (NH-411). Nothing here calls AWS,
 * Bedrock or any paid AI.
 */
type Fixtures = {
  pause: PauseFake | null; traffic: Traffic; list: EmployeesFake | null; docs: DocumentsFake | null; people: PeopleFake | null; rec: RecordFake | null;
  req: RequestsFake | null; modules: ModulesFake | null; setup: SetUpFake | null; users: UsersFake | null;
};
const test = base.extend<Fixtures>({
  list: [async ({ context, baseURL }, use) => { if (ON_DEV) return use(null); const f = new EmployeesFake(new URL(baseURL!).origin); await f.install(context); await use(f); }, { auto: true }],
  docs: [async ({ context, baseURL }, use) => { if (ON_DEV) return use(null); const f = new DocumentsFake(new URL(baseURL!).origin); await f.install(context); await use(f); }, { auto: true }],
  rec: [async ({ context }, use) => { if (ON_DEV) return use(null); const f = new RecordFake(); await f.install(context); await use(f); }, { auto: true }],
  people: [async ({ context }, use) => { if (ON_DEV) return use(null); const f = new PeopleFake(); await f.install(context); await use(f); }, { auto: true }],
  req: [async ({ page, context }, use) => { if (ON_DEV) return use(null); const f = new RequestsFake(); await f.install(page, context); await use(f); }, { auto: true }],
  modules: [async ({ context, cognito }, use) => { if (ON_DEV) return use(null); const f = new ModulesFake((e) => cognito!.subOf(e)); await f.install(context); await use(f); }, { auto: true }],
  setup: [async ({ context, cognito, baseURL }, use) => { if (ON_DEV) return use(null); const f = new SetUpFake(new URL(baseURL!).origin, (e) => cognito!.subOf(e)); await f.install(context); await use(f); }, { auto: true }],
  users: [async ({ context, cognito, baseURL }, use) => { if (ON_DEV) return use(null); const f = new UsersFake(new URL(baseURL!).origin, (e) => cognito!.subOf(e)); await f.install(context); await use(f); }, { auto: true }],
  pause: [async ({ page, cognito }, use) => { if (ON_DEV) return use(null); const f = new PauseFake((e) => cognito!.subOf(e)); await f.install(page); await use(f); }, { auto: true }],
  traffic: [async ({ context }, use) => { const t = new Traffic(); t.track(context); await use(t); }, { auto: true }],
});
test.beforeEach(() => test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the stand-ins (no dev test in step B).'));
test.use({ actionTimeout: 15_000 });

// ---------------------------------------------------------------- the people (test data, cards/nh-397-page.md T-1)
const PASSWORD = 'winter-protea-2026';
const KESTREL = 'kestrel-freight.co.za';
const UMOYA = 'umoya-water.co.za';
type Who = FakeAccount & { lands: RegExp; company: Company };
const P = {
  admin: { email: `nomsa.dlamini@${KESTREL}`, givenName: 'Nomsa', familyName: 'Dlamini', groups: ['admin'], lands: /\/admin\/ask-batsi$/, company: 'A' } as Who,
  adminHr: { email: `thandi.dube@${KESTREL}`, givenName: 'Thandi', familyName: 'Dube', groups: ['admin', 'hr_staff'], lands: /\/hr$/, company: 'A' } as Who,
  adminHr2: { email: `palesa.nkosi@${KESTREL}`, givenName: 'Palesa', familyName: 'Nkosi', groups: ['admin', 'hr_staff'], lands: /\/hr$/, company: 'A' } as Who,
  hr: { ...FAKE.hr, lands: /\/hr$/, company: 'A' } as Who,
  recruiter: { email: `sipho.zulu@${KESTREL}`, givenName: 'Sipho', familyName: 'Zulu', groups: ['hr_staff', 'perm-recruitment'], lands: /\/hr$/, company: 'A' } as Who,
  employee: { ...FAKE.employee, lands: /\/start$/, company: 'A' } as Who,
  adminB: { email: `sibusiso.mahlangu@${UMOYA}`, givenName: 'Sibusiso', familyName: 'Mahlangu', groups: ['admin'], lands: /\/admin\/ask-batsi$/, company: 'B' } as Who,
  adminHrB: { email: `lindiwe.zulu@${UMOYA}`, givenName: 'Lindiwe', familyName: 'Zulu', groups: ['admin', 'hr_staff'], lands: /\/hr$/, company: 'B' } as Who,
};
const login = (w: Who): Login => ({ email: w.email, password: PASSWORD, givenName: w.givenName });
const NAME_A = 'Kestrel Freight (Pty) Ltd';
const NAME_B = 'Umoya Water Co';

type S = { page: Page; signIn: SignInPage; cognito: CognitoFake | null; pause: PauseFake | null; modules: ModulesFake | null; setup: SetUpFake | null; users: UsersFake | null; req: RequestsFake | null };

/** Company A's modules, and whether it is paused. A paused company has no modules (NH-395 step A). */
function company(s: S, o: { paused?: boolean; modules?: string[] } = {}): void {
  const paused = o.paused ?? false;
  s.pause!.answers.A.paused = paused;
  s.pause!.answers.B.paused = false;
  s.modules!.answers.A = paused ? [] : [...(o.modules ?? [])];
  s.modules!.answers.B = [];
  s.users!.hasRecruitment = (c) => (c === 'A' ? s.modules!.answers.A.includes('recruitment') : false);
  markTokens(s.cognito!, (email) => s.pause!.pausedFor(email));
}
async function enter(s: S, who: Who): Promise<void> {
  if (s.cognito!.subOf(who.email) === undefined) s.cognito!.addAccount(who);
  for (const f of [s.pause, s.modules, s.setup, s.users]) f!.assign(who.email, who.company);
  s.req!.emails.set(who.email.toLowerCase(), who.company);
  await s.signIn.open();
  await s.signIn.signInAs(login(who));
  await expect(s.page).toHaveURL(who.lands, { timeout: 20_000 });
}
/** Sign in on the sign-in page already on screen (after signOut), with no page load, as a person does. */
async function enterHere(s: S, who: Who): Promise<void> {
  if (s.cognito!.subOf(who.email) === undefined) s.cognito!.addAccount(who);
  for (const f of [s.pause, s.modules, s.setup, s.users]) f!.assign(who.email, who.company);
  s.req!.emails.set(who.email.toLowerCase(), who.company);
  await s.signIn.signInAs(login(who));
  await expect(s.page).toHaveURL(who.lands, { timeout: 20_000 });
}
async function gotoByMenu(page: Page, label: string): Promise<void> {
  await openNav(page);
  await navItems(page).filter({ hasText: new RegExp(`^\\s*${label}\\s*$`) }).first().click();
  await expect(page).toHaveURL(/\/admin\/set-up$/);
  await page.waitForTimeout(800);
}
async function leave(s: S): Promise<void> { await forgetSignIn(s.page); }
/** A real sign-out through the account menu, so the browser's own storage stays (the hidden card is kept there). */
async function signOut(page: Page): Promise<void> {
  await avatarButton(page).click();
  await page.getByRole('menuitem', { name: 'Sign out', exact: true }).click();
  await expect(page).toHaveURL(/\/sign-in/);
}
async function visit(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await expect(page.locator('main').getByRole('heading').first()).not.toHaveText('', { timeout: 15_000 });
  await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => undefined);
  await page.waitForTimeout(300);
}

const main = (page: Page) => page.locator('main');
const isPhone = (page: Page) => (page.viewportSize()?.width ?? 1280) < 768;
const linkOrButton = (scope: Locator, name: string) => scope.getByRole('link', { name, exact: true }).or(scope.getByRole('button', { name, exact: true }));
const clean = (s: string) => s.replace(/\s+/g, ' ').trim();
/** The Company set-up checklist (the same part on the Set-up page and on Today). */
const list = (page: Page) => main(page).locator('pp-checklist').filter({ has: page.getByRole('heading', { name: W.list, exact: true }) });
const rowsOf = (page: Page) => list(page).locator('li.pp-checklist-row');
const modulesCard = (page: Page) => main(page).locator('pp-card').filter({ has: page.getByRole('heading', { name: W.modules, exact: true }) });

/** The sidebar, as groups in the order drawn: the group's heading (first group has none) and its items. */
async function menu(page: Page): Promise<Array<{ heading: string; labels: string[]; hrefs: string[] }>> {
  return page.evaluate(() => {
    const out: Array<{ heading: string; labels: string[]; hrefs: string[] }> = [{ heading: '', labels: [], hrefs: [] }];
    const t = (n: Element | null) => (n?.textContent ?? '').replace(/\s+/g, ' ').trim();
    for (const el of Array.from(document.querySelectorAll('pp-side-navigation .pp-side-navigation__heading, pp-side-navigation a.pp-side-navigation__item'))) {
      if (el.matches('.pp-side-navigation__heading')) out.push({ heading: t(el), labels: [], hrefs: [] });
      else { const g = out[out.length - 1]!; g.labels.push(t(el.querySelector('.pp-side-navigation__label') ?? el)); g.hrefs.push(el.getAttribute('href') ?? ''); }
    }
    return out;
  });
}
const group = async (page: Page, heading: string) => (await menu(page)).find((g) => g.heading === heading);
const allLabels = async (page: Page) => (await menu(page)).flatMap((g) => g.labels);

// ---------------------------------------------------------------- the checklist, checked the same way on the page and on Today
const FACTS = (o: Partial<Facts>): Facts => ({ ...NONE, ...o });
const doneOf = (f: Facts): boolean[] => [true, f.details, f.logo || f.colour, f.people, f.hr];
const BUTTON = [null, W.start, W.start, W.invite, W.start];

/** Five rows in order, done ones with the "Done" lozenge and no button, open ones with their button (the Invite button only with HR), the count in the part's own words. */
async function expectList(page: Page, f: Facts, o: { hr: boolean }, where: string): Promise<void> {
  await expect(list(page), `${where}: one checklist`).toHaveCount(1);
  const rows = rowsOf(page);
  await expect(rows, `${where}: five rows`).toHaveCount(5);
  const done = doneOf(f);
  for (let i = 0; i < 5; i++) {
    const r = rows.nth(i);
    await expect(r.locator('.pp-checklist-row__label'), `${where}: row ${i + 1} words`).toHaveText(W.rows[i]!, { useInnerText: true });
    if (done[i]) {
      await expect(r.getByText(W.done, { exact: true }), `${where}: "${W.rows[i]}" is Done`).toHaveCount(1);
      await expect(r.getByRole('link').or(r.getByRole('button')), `${where}: "${W.rows[i]}" is done, no button`).toHaveCount(0);
    } else {
      await expect(r.getByText(W.done, { exact: true }), `${where}: "${W.rows[i]}" is not Done`).toHaveCount(0);
      const b = BUTTON[i]!;
      const shown = i === 3 && !o.hr ? 0 : 1; // Invite goes to People, which only HR can open (D-397.17)
      await expect(linkOrButton(r, b), `${where}: "${W.rows[i]}" has "${b}" ${shown ? '' : 'not '}shown`).toHaveCount(shown);
    }
  }
  const n = done.filter(Boolean).length;
  await expect(list(page).locator('.pp-checklist__count'), `${where}: the count`).toHaveText(W.count(n, 5), { useInnerText: true });
}

// ---------------------------------------------------------------- the worlds
const PID = 'p-lerato';
const REQ = 'req_0b9a4f3e-6c1d-4e2a-9f7b-2d5c8e1a7b40';
const BANK_ASKED = { bank: 'Capitec', branch: '470010', type: 'Savings', account_number: '1234569035' };
/** Company A's waiting requests: a bank account, a legal name, a date of birth (oldest first). */
function requestsA(req: RequestsFake): void {
  req.put('A', request({ request: { request_id: REQ, request_type: 'bank_account', person_name: 'Lerato Khumalo', created_at: '2026-12-10T16:40:00.000Z' } }), PID);
  req.put('A', request({ request: { request_id: rid(2), request_type: 'legal_name', person_name: 'Sipho Dube', created_at: '2026-12-11T09:00:00.000Z' } }), 'p-sipho');
  req.put('A', request({ request: { request_id: rid(3), request_type: 'date_of_birth', person_name: 'Anele Naidoo', created_at: '2026-12-12T10:30:00.000Z' } }), 'p-anele');
  req.asked.set(`${PID}/${REQ}`, BANK_ASKED);
}
const TITLES = ['Lerato Khumalo asked to change the bank account', 'Sipho Dube asked to change the legal name', 'Anele Naidoo asked to change the date of birth'];
const line = (id: string, name: string, email: string, roles: string[], ticks: string[] = []): Line => ({ id, name, email, roles, ticks, approve_offers: ticks.includes('perm-approve-offers'), approve_offers_locked: false });
/** A's people as Users and roles lists them: one Administrator who is the only HR holder, one Administrator, an employee and a manager. */
function peopleA(users: UsersFake): void {
  users.people.A = [
    line('p-thandi', 'Thandi Dube', P.adminHr.email, ['admin', 'hr_staff']),
    line('p-nomsa', 'Nomsa Dlamini', P.admin.email, ['admin']),
    line('p-kagiso', 'Kagiso Sithole', `kagiso.sithole@${KESTREL}`, ['employee']),
    line('p-bongani', 'Bongani Mthembu', `bongani.mthembu@${KESTREL}`, ['employee', 'manager']),
  ];
  users.people.B = [
    line('p-lindiwe', 'Lindiwe Zulu', P.adminHrB.email, ['admin', 'hr_staff']),
    line('p-ayanda', 'Ayanda Peters', `ayanda.peters@${UMOYA}`, ['employee']),
  ];
}

// ================================================================ AC-B1 and AC-B2: the Set-up page
test.describe('NH-397 step B: the Set-up page (1280 and 390)', () => {
  test('AC-B1 An Administrator of a company with Employee Records only sees "Set-up" first in Settings with no module; it opens /admin/set-up with heading W-397.1 and the company name, the checklist W-397.3 with the five rows in order, and the Modules card; one read of the set-up route', async ({ page, signIn, cognito, pause, modules, setup, users, req }) => {
    test.setTimeout(120_000);
    const s: S = { page, signIn, cognito, pause, modules, setup, users, req };
    company(s, { modules: [] });
    setup!.facts.A = FACTS({ details: true });
    await enter(s, P.admin);
    await openNav(page);
    const settings = await group(page, 'Settings');
    expect(settings, 'a Settings group').toBeTruthy();
    expect(settings!.labels[0], 'Set-up is first in Settings').toBe(W.menuSetUp);
    expect(settings!.hrefs[0], 'and goes to /admin/set-up').toBe('/admin/set-up');
    expect(settings!.labels.filter((l) => l === W.menuSetUp), 'one entry').toHaveLength(1);
    await navItems(page).filter({ hasText: /^\s*Set-up\s*$/ }).click();
    await expect(page).toHaveURL(/\/admin\/set-up$/);
    await expect(main(page).getByRole('heading', { name: W.heading(NAME_A), exact: true }), 'W-397.1').toBeVisible();
    await expect.poll(() => setup!.reads().length, { message: 'one read of the set-up route' }).toBe(1);
    await expectList(page, FACTS({ details: true }), { hr: false }, 'Set-up page');
    await expect(modulesCard(page), 'the Modules card').toHaveCount(1);
    await expect(main(page).getByText(W.hrLine), 'the HR line is for HR holders only').toHaveCount(0);
    await page.waitForTimeout(500);
    expect(setup!.reads().length, 'still one read').toBe(1);
    expect(setup!.calls.every((c) => c.search === '' && c.rawBody === null), 'the read sends no query and no body').toBe(true);
  });

  test('AC-B1 HR, a recruiter and an employee have no Set-up entry; /admin/set-up, /admin/users and /admin/requests send them to their own first page and no call is made to those routes; an Administrator who is also HR sees the HR line W-397.2 on the page', async ({ page, signIn, cognito, pause, modules, setup, users, req }) => {
    test.setTimeout(180_000);
    const s: S = { page, signIn, cognito, pause, modules, setup, users, req };
    company(s, { modules: ['onboarding'] });
    for (const [who, lands] of [[P.hr, /\/hr$/], [P.recruiter, /\/hr$/], [P.employee, /\/start$/]] as Array<[Who, RegExp]>) {
      await enter(s, who);
      await openNav(page);
      expect(await allLabels(page), `${who.givenName}: no Set-up entry`).not.toContain(W.menuSetUp);
      await closeNav(page);
      for (const path of ['/admin/set-up', '/admin/users', '/admin/requests']) {
        await page.goto(path);
        await expect(page, `${who.givenName}: ${path} sends them to their own first page`).toHaveURL(lands);
      }
      await leave(s);
    }
    expect(setup!.calls, 'no set-up read for any of them').toEqual([]);
    expect(users!.calls, 'no Users and roles call for any of them').toEqual([]);
    await enter(s, P.adminHr);
    await visit(page, '/admin/set-up');
    await expect(main(page).getByText(W.hrLine, { exact: true }), 'W-397.2').toBeVisible();
    await expect(main(page).getByRole('heading', { name: W.heading(NAME_A), exact: true })).toBeVisible();
  });

  test('AC-B1 The page is always reachable: a paused company\'s Administrator still opens it and sees the list (it is a look); when the read fails it says W-397.14 and "Try again" reads again', async ({ page, signIn, cognito, pause, modules, setup, users, req }) => {
    test.setTimeout(120_000);
    const s: S = { page, signIn, cognito, pause, modules, setup, users, req };
    company(s, { paused: true });
    setup!.facts.A = FACTS({ colour: true });
    await enter(s, P.admin);
    await visit(page, '/admin/set-up');
    await expectList(page, FACTS({ colour: true }), { hr: false }, 'paused');
    await leave(s);
    company(s, { modules: [] });
    setup!.mode = 'server-error';
    await enter(s, P.admin);
    await page.goto('/admin/set-up');
    await expect(main(page).getByText(W.loadFail, { exact: true }), 'W-397.14').toBeVisible();
    await expect(rowsOf(page), 'no rows').toHaveCount(0);
    for (const bad of ['Internal Server Error', 'stack trace']) await expect(page.getByText(bad, { exact: false }), 'none of the server\'s words').toHaveCount(0);
    setup!.mode = 'ok';
    setup!.facts.A = FACTS({ people: true });
    await linkOrButton(main(page), 'Try again').click();
    await expectList(page, FACTS({ people: true }), { hr: false }, 'after Try again');
    await expect(main(page).getByText(W.loadFail), 'the failure line goes').toHaveCount(0);
  });

  test('AC-B2 The ticks follow the server: for each answer the done rows, the "Done" lozenge, the count and the buttons match; Set your password is always done; Logo and colour is done when either is saved; Invite shows only to HR', async ({ page, signIn, cognito, pause, modules, setup, users, req }) => {
    test.setTimeout(240_000);
    const s: S = { page, signIn, cognito, pause, modules, setup, users, req };
    company(s, { modules: ['onboarding'] });
    const cases: Facts[] = [NONE, FACTS({ details: true }), FACTS({ logo: true }), FACTS({ colour: true }), FACTS({ logo: true, colour: true }), FACTS({ people: true, hr: true }), ALL];
    await enter(s, P.adminHr);
    for (const f of cases) {
      setup!.facts.A = f;
      await visit(page, '/admin/set-up');
      await expectList(page, f, { hr: true }, `HR holder ${JSON.stringify(f)}`);
    }
    await leave(s);
    await enter(s, P.admin);
    for (const f of [NONE, FACTS({ details: true, people: true })]) {
      setup!.facts.A = f;
      await visit(page, '/admin/set-up');
      await expectList(page, f, { hr: false }, `no HR ${JSON.stringify(f)}`);
    }
  });

  test('AC-B2 Each open row\'s button goes to its page: Company details /admin/company, Logo and colour /admin/logo-and-colour, Give someone HR access /admin/users, Invite your team /hr/people', async ({ page, signIn, cognito, pause, modules, setup, users, req }) => {
    test.setTimeout(180_000);
    const s: S = { page, signIn, cognito, pause, modules, setup, users, req };
    company(s, { modules: ['onboarding'] });
    setup!.facts.A = NONE;
    await enter(s, P.adminHr);
    for (const i of [1, 2, 3, 4]) {
      await visit(page, '/admin/set-up');
      await linkOrButton(rowsOf(page).nth(i), BUTTON[i]!).click();
      await expect(page, `"${W.rows[i]}" goes to ${ROW_GO[i]}`).toHaveURL(new RegExp(`${ROW_GO[i]!.replace(/\//g, '\\/')}$`));
    }
  });

  test('AC-B3 Modules card: Employee Records always On; Onboarding, Recruitment and Ask Batsi On or Off from the modules read; the line W-397.9 is plain words with no link, phone or email; with Employee Records only, W-397.10 and W-397.11 show above the list, and with more they do not', async ({ page, signIn, cognito, pause, modules, setup, users, req }) => {
    test.setTimeout(180_000);
    const s: S = { page, signIn, cognito, pause, modules, setup, users, req };
    company(s, { modules: [] });
    await enter(s, P.admin);
    await visit(page, '/admin/set-up');
    const card = modulesCard(page);
    await expect(card.getByRole('columnheader', { name: 'Module', exact: true })).toHaveCount(1);
    await expect(card.getByRole('columnheader', { name: 'Status', exact: true })).toHaveCount(1);
    const status = async (name: string) => clean(await card.getByRole('row').filter({ has: page.getByRole('cell', { name, exact: true }) }).getByRole('cell').nth(1).innerText());
    expect(await status('Employee Records'), 'Employee Records').toBe('On');
    for (const m of ['Onboarding', 'Recruitment', 'Ask Batsi']) expect(await status(m), `${m} is Off`).toBe('Off');
    await expect(card.getByText(W.contact, { exact: true }), 'W-397.9').toBeVisible();
    const text = clean(await card.innerText());
    expect(text, 'no phone, email or address in the card').not.toMatch(/@|https?:|www\.|\+?\d[\d ()-]{6,}/);
    await expect(card.locator('a[href], [href]'), 'no link in the card').toHaveCount(0);
    await expect(card.getByRole('link'), 'no link role in the card').toHaveCount(0);
    const only = main(page).getByText(W.onlyHeading, { exact: true });
    await expect(only, 'W-397.10').toBeVisible();
    await expect(main(page).getByText(W.onlyLine, { exact: true }), 'W-397.11').toBeVisible();
    const above = (await only.boundingBox())!.y < (await card.getByRole('table').boundingBox())!.y;
    expect(above, 'the Employee Records message sits above the list').toBe(true);
    await leave(s);
    company(s, { modules: ['onboarding', 'ask_batsi'] });
    await enter(s, P.admin);
    await visit(page, '/admin/set-up');
    expect(await status('Employee Records')).toBe('On');
    expect(await status('Onboarding')).toBe('On');
    expect(await status('Ask Batsi')).toBe('On');
    expect(await status('Recruitment')).toBe('Off');
    await expect(main(page).getByText(W.onlyHeading, { exact: true }), 'W-397.10 only for Employee Records alone').toHaveCount(0);
    await expect(main(page).getByText(W.onlyLine, { exact: true })).toHaveCount(0);
  });
});

// ================================================================ AC-B4: the card on Today
test.describe('NH-397 step B: the Company set-up card on Today (1280 and 390)', () => {
  test('AC-B4 An Administrator who is also HR sees the card first on Today while a row is open: the same rows, count and buttons as the page, above the Recruiter section, Change requests and the counts', async ({ page, signIn, cognito, pause, modules, setup, users, req }) => {
    test.setTimeout(180_000);
    const s: S = { page, signIn, cognito, pause, modules, setup, users, req };
    company(s, { modules: ['onboarding', 'recruitment'] });
    requestsA(req!);
    const f = FACTS({ details: true, people: true });
    setup!.facts.A = f;
    await enter(s, P.adminHr);
    await visit(page, '/hr');
    await expect(main(page).getByRole('heading', { name: 'Change requests', exact: true }), 'the Change requests card is there').toBeVisible();
    await expectList(page, f, { hr: true }, 'Today');
    const top = (await list(page).boundingBox())!;
    const others = main(page).locator('pp-card, pp-stat-row, app-today-requests, app-recruitment-today');
    const n = await others.count();
    expect(n, 'the Today page has other blocks').toBeGreaterThan(0);
    for (let i = 0; i < n; i++) {
      const o = others.nth(i);
      if (await o.evaluate((e, l) => l.contains(e) || e.contains(l), await list(page).elementHandle())) continue;
      const b = await o.boundingBox();
      if (b && b.height > 0) expect(top.y, `the card is above block ${i + 1}`).toBeLessThan(b.y);
    }
    await linkOrButton(rowsOf(page).nth(2), W.start).click();
    await expect(page).toHaveURL(/\/admin\/logo-and-colour$/);
  });

  test('AC-B4 Not shown: when all five are done, while paused, when the read fails (no message either), and to HR who is not an Administrator, who makes no set-up read', async ({ page, signIn, cognito, pause, modules, setup, users, req }) => {
    test.setTimeout(240_000);
    const s: S = { page, signIn, cognito, pause, modules, setup, users, req };
    company(s, { modules: ['onboarding'] });
    setup!.facts.A = ALL;
    await enter(s, P.adminHr);
    await visit(page, '/hr');
    await page.waitForTimeout(500);
    await expect(list(page), 'all done: no card').toHaveCount(0);
    expect(setup!.reads().length, 'the read was made').toBeGreaterThan(0);
    await leave(s);

    company(s, { paused: true });
    setup!.facts.A = NONE;
    await enter(s, P.adminHr);
    await visit(page, '/hr');
    await page.waitForTimeout(500);
    await expect(list(page), 'paused: no card').toHaveCount(0);
    await leave(s);

    company(s, { modules: ['onboarding'] });
    setup!.mode = 'server-error';
    await enter(s, P.adminHr);
    await visit(page, '/hr');
    await page.waitForTimeout(500);
    await expect(list(page), 'failed read: no card').toHaveCount(0);
    for (const t of [W.loadFail, 'Internal Server Error', 'Try again']) await expect(main(page).getByText(t, { exact: false }), `failed read: no "${t}" on Today`).toHaveCount(0);
    await expect(main(page).getByRole('heading', { name: /^Welcome back, Thandi$/ }), 'Today itself still opens').toBeVisible();
    await leave(s);

    setup!.mode = 'ok';
    setup!.facts.A = NONE;
    const before = setup!.calls.length;
    for (const who of [P.hr, P.recruiter]) {
      await enter(s, who);
      await visit(page, '/hr');
      await page.waitForTimeout(500);
      await expect(list(page), `${who.givenName}: no card`).toHaveCount(0);
      await leave(s);
    }
    expect(setup!.calls.length, 'HR who is not an Administrator makes no set-up read').toBe(before);
  });

  test('AC-B4 "Hide this list" hides the card for this person in this browser: still hidden after a reload, shown for another person and another company in the same browser, hidden again for the first person; the Set-up page keeps the list and its menu entry', async ({ page, signIn, cognito, pause, modules, setup, users, req }) => {
    test.setTimeout(240_000);
    const s: S = { page, signIn, cognito, pause, modules, setup, users, req };
    company(s, { modules: ['onboarding'] });
    setup!.facts.A = NONE;
    setup!.facts.B = NONE;
    await enter(s, P.adminHr);
    await visit(page, '/hr');
    await expect(list(page)).toHaveCount(1);
    await expect(main(page).getByRole('button', { name: W.hide, exact: true })).toHaveCount(1);
    const writes = traffic0(s);
    await main(page).getByRole('button', { name: W.hide, exact: true }).click();
    await expect(list(page), 'hidden at once').toHaveCount(0);
    await page.reload();
    await expect(main(page).getByRole('heading').first()).not.toHaveText('');
    await page.waitForTimeout(600);
    await expect(list(page), 'still hidden after a reload').toHaveCount(0);
    expect(writes(), 'hiding sends nothing to any server').toEqual([]);
    const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }));
    expect(stored, 'what the browser keeps names no person').not.toMatch(/thandi|dube|@kestrel/i);
    await visit(page, '/admin/set-up');
    await expect(list(page), 'the Set-up page still has the list').toHaveCount(1);
    await expect(main(page).getByRole('button', { name: W.hide, exact: true }), 'no hide control on the page').toHaveCount(0);
    await openNav(page);
    expect(await allLabels(page), 'the menu entry stays').toContain(W.menuSetUp);
    await closeNav(page);
    await visit(page, '/hr');
    await signOut(page);
    await enter(s, P.adminHr2);
    await visit(page, '/hr');
    await expect(list(page), 'another person, same company, same browser: shown').toHaveCount(1);
    await signOut(page);
    await enter(s, P.adminHrB);
    await visit(page, '/hr');
    await expect(list(page), 'another company, same browser: shown').toHaveCount(1);
    await signOut(page);
    await enter(s, P.adminHr);
    await visit(page, '/hr');
    await page.waitForTimeout(500);
    await expect(list(page), 'the first person again: still hidden').toHaveCount(0);
  });
});
/** A function that says which writes the page sent since now. */
function traffic0(s: S): () => string[] {
  const seen: string[] = [];
  s.page.on('request', (r) => { if (/\.invalid$/.test(new URL(r.url()).hostname) && !['GET', 'HEAD', 'OPTIONS'].includes(r.method())) seen.push(`${r.method()} ${new URL(r.url()).pathname}`); });
  return () => seen;
}

// ================================================================ AC-B5: Users and roles for every company
test.describe('NH-397 step B: Users and roles for every company (1280 and 390)', () => {
  const rowOf = (page: Page, name: string) => main(page).locator('tr').filter({ hasText: name });
  const edit = (page: Page, name: string) => main(page).getByRole('button', { name: `Edit ${name}'s roles`, exact: true });
  const drawer = (page: Page) => page.getByRole('dialog', { name: 'Edit roles' });

  test('AC-B5 An Administrator of a company without Recruitment sees "Users and roles" in the menu and opens /admin/users: the list of people, the field "Extra access" holding the checkbox "HR" and no "Approve offers"', async ({ page, signIn, cognito, pause, modules, setup, users, req }) => {
    test.setTimeout(120_000);
    const s: S = { page, signIn, cognito, pause, modules, setup, users, req };
    company(s, { modules: ['onboarding'] });
    peopleA(users!);
    await enter(s, P.admin);
    await openNav(page);
    const entry = navItems(page).filter({ hasText: /^\s*Users and roles\s*$/ });
    await expect(entry, 'the entry is there with no Recruitment').toHaveCount(1);
    await expect(entry).toHaveAttribute('href', '/admin/users');
    await entry.click();
    await expect(page).toHaveURL(/\/admin\/users$/);
    await expect(main(page).getByRole('heading', { name: 'Users and roles', exact: true }).first()).toBeVisible();
    await expect.poll(() => users!.reads().length).toBe(1);
    for (const n of ['Thandi Dube', 'Nomsa Dlamini', 'Kagiso Sithole', 'Bongani Mthembu']) await expect(rowOf(page, n), `${n} is listed`).toHaveCount(1);
    await expect(rowOf(page, 'Thandi Dube'), 'Roles show Admin and HR').toContainText('Admin, HR');
    await edit(page, 'Kagiso Sithole').click();
    await expect(drawer(page)).toBeVisible();
    const field = drawer(page).getByRole('group', { name: W.extra, exact: true });
    await expect(field, 'the field keeps today\'s label').toHaveCount(1);
    await expect(field.getByRole('checkbox', { name: W.hrBox, exact: true }), 'the HR box').toHaveCount(1);
    await expect(drawer(page).getByRole('checkbox', { name: 'Approve offers' }), 'no Approve offers without Recruitment').toHaveCount(0);
    await expect(drawer(page).getByText('Approve offers'), 'not even its words').toHaveCount(0);
  });

  test('AC-B5 Giving HR sends exactly { "hr": true } and shows "Saved."; taking it away sends { "hr": false }; an Administrator gives themselves HR on their own line the same way; the row\'s Roles follow', async ({ page, signIn, cognito, pause, modules, setup, users, req }) => {
    test.setTimeout(180_000);
    const s: S = { page, signIn, cognito, pause, modules, setup, users, req };
    company(s, { modules: ['onboarding'] });
    peopleA(users!);
    await enter(s, P.admin);
    await visit(page, '/admin/users');
    await edit(page, 'Kagiso Sithole').click();
    await drawer(page).getByRole('checkbox', { name: W.hrBox, exact: true }).check();
    await drawer(page).getByRole('button', { name: 'Save roles', exact: true }).click();
    await expect(main(page).getByText(W.saved, { exact: true })).toBeVisible();
    let w = users!.writes();
    expect(w.length, 'one write').toBe(1);
    expect(JSON.parse(w[0]!.rawBody!), 'exactly { hr: true }').toEqual({ hr: true });
    expect(w[0]!.path.endsWith('/p-kagiso')).toBe(true);
    await expect(rowOf(page, 'Kagiso Sithole'), 'now HR').toContainText('HR');
    await edit(page, 'Kagiso Sithole').click();
    await drawer(page).getByRole('checkbox', { name: W.hrBox, exact: true }).uncheck();
    await drawer(page).getByRole('button', { name: 'Save roles', exact: true }).click();
    await expect.poll(() => users!.writes().length).toBe(2);
    expect(JSON.parse(users!.writes()[1]!.rawBody!), 'exactly { hr: false }').toEqual({ hr: false });
    await expect(rowOf(page, 'Kagiso Sithole').getByRole('cell').nth(1), 'no longer HR').not.toContainText('HR');
    await edit(page, 'Nomsa Dlamini').click();
    await drawer(page).getByRole('checkbox', { name: W.hrBox, exact: true }).check();
    await drawer(page).getByRole('button', { name: 'Save roles', exact: true }).click();
    await expect.poll(() => users!.writes().length).toBe(3);
    w = users!.writes();
    expect(JSON.parse(w[2]!.rawBody!), 'their own line: exactly { hr: true }').toEqual({ hr: true });
    expect(w[2]!.path.endsWith('/p-nomsa')).toBe(true);
    await expect(rowOf(page, 'Nomsa Dlamini'), 'they hold HR now').toContainText('Admin, HR');
  });

  test('AC-B5 The last HR person: the 409 LAST_HR shows W-397.13, the box stays as it was, and the old "could not save" line is not used; any other refusal keeps the old words', async ({ page, signIn, cognito, pause, modules, setup, users, req }) => {
    test.setTimeout(180_000);
    const s: S = { page, signIn, cognito, pause, modules, setup, users, req };
    company(s, { modules: ['onboarding'] });
    peopleA(users!);
    await enter(s, P.admin);
    await visit(page, '/admin/users');
    await edit(page, 'Thandi Dube').click();
    const box = drawer(page).getByRole('checkbox', { name: W.hrBox, exact: true });
    await expect(box).toBeChecked();
    await box.uncheck();
    await drawer(page).getByRole('button', { name: 'Save roles', exact: true }).click();
    await expect(drawer(page).getByText(W.lastHr, { exact: true }), 'W-397.13').toBeVisible();
    await expect(box, 'the box is as it was').toBeChecked();
    await expect(page.getByText(W.saveFail), 'not the old line').toHaveCount(0);
    await expect(page.getByText(W.saved, { exact: true })).toHaveCount(0);
    expect(JSON.parse(users!.writes()[0]!.rawBody!)).toEqual({ hr: false });
    await drawer(page).getByRole('button', { name: 'Cancel', exact: true }).click();
    await edit(page, 'Kagiso Sithole').click();
    users!.nextWrite = { status: 500, body: { error: 'Internal Server Error' } };
    await drawer(page).getByRole('checkbox', { name: W.hrBox, exact: true }).check();
    await drawer(page).getByRole('button', { name: 'Save roles', exact: true }).click();
    await expect(drawer(page).getByText(W.saveFail, { exact: true }), 'any other refusal keeps the old words').toBeVisible();
    await expect(page.getByText(W.lastHr)).toHaveCount(0);
  });

  test('AC-B5 With Recruitment on, "Approve offers" shows in the same field next to "HR"; each change is its own write with one key (never both in one body)', async ({ page, signIn, cognito, pause, modules, setup, users, req }) => {
    test.setTimeout(180_000);
    const s: S = { page, signIn, cognito, pause, modules, setup, users, req };
    company(s, { modules: ['onboarding', 'recruitment'] });
    peopleA(users!);
    await enter(s, P.admin);
    await visit(page, '/admin/users');
    await edit(page, 'Kagiso Sithole').click();
    const field = drawer(page).getByRole('group', { name: W.extra, exact: true });
    await expect(field.getByRole('checkbox', { name: W.hrBox, exact: true })).toHaveCount(1);
    await expect(field.getByRole('checkbox', { name: /^Approve offers/ }), 'Approve offers is in the same field').toHaveCount(1);
    await field.getByRole('checkbox', { name: /^Approve offers/ }).check();
    await drawer(page).getByRole('button', { name: 'Save roles', exact: true }).click();
    await expect(main(page).getByText(W.saved, { exact: true })).toBeVisible();
    expect(users!.writes().map((c) => JSON.parse(c.rawBody!))).toEqual([{ approve_offers: true }]);
    await edit(page, 'Bongani Mthembu').click();
    await field.getByRole('checkbox', { name: W.hrBox, exact: true }).check();
    await field.getByRole('checkbox', { name: /^Approve offers/ }).check();
    await drawer(page).getByRole('button', { name: 'Save roles', exact: true }).click();
    await expect.poll(() => users!.writes().length, { message: 'two writes for two changes' }).toBe(3);
    const bodies = users!.writes().slice(1).map((c) => JSON.parse(c.rawBody!));
    for (const b of bodies) expect(Object.keys(b), 'one key in each body').toHaveLength(1);
    expect(bodies.map((b) => Object.keys(b)[0]).sort(), 'one for HR, one for the tick').toEqual(['approve_offers', 'hr']);
    expect(users!.calls.filter((c) => c.method === 'PUT' && (JSON.parse(c.rawBody!).approve_offers === undefined)).every((c) => c.rawBody === '{"hr":true}')).toBe(true);
    await expect(main(page).getByText(W.saved, { exact: true })).toBeVisible();
  });

  test('AC-B5 While paused Users and roles is not offered: not in the menu', async ({ page, signIn, cognito, pause, modules, setup, users, req }) => {
    test.setTimeout(120_000);
    const s: S = { page, signIn, cognito, pause, modules, setup, users, req };
    company(s, { paused: true });
    peopleA(users!);
    await enter(s, P.admin);
    await openNav(page);
    expect(await allLabels(page), 'no Users and roles while paused').not.toContain('Users and roles');
    await expect(page.getByRole('link', { name: 'Users and roles', exact: true })).toHaveCount(0);
    expect(await allLabels(page), 'Set-up is still offered while paused').toContain(W.menuSetUp);
  });
});

// ================================================================ AC-B6 to AC-B8: the owner's screens
test.describe('NH-397 step B: the owner\'s Change requests (1280 and 390)', () => {
  const cards = (page: Page) => main(page).locator('pp-request-card');
  const fullCard = (page: Page) => main(page).locator('pp-request-card').first();
  const btn = (scope: Page | Locator, name: string) => scope.getByRole('button', { name, exact: true });

  test('AC-B6 An Administrator without HR sees "Change requests" in their menu (Records) and /admin/requests lists the waiting requests as Today\'s card shows them, each with Open; with none it says "No one yet"; an Administrator who is also HR does not get the entry', async ({ page, signIn, cognito, pause, modules, setup, users, req }) => {
    test.setTimeout(180_000);
    const s: S = { page, signIn, cognito, pause, modules, setup, users, req };
    company(s, { modules: ['onboarding'] });
    await enter(s, P.admin);
    await openNav(page);
    const records = await group(page, 'Records');
    expect(records?.labels, 'in Records').toContain(W.menuRequests);
    expect(records!.hrefs[records!.labels.indexOf(W.menuRequests)]).toBe('/admin/requests');
    await closeNav(page);
    await visit(page, '/admin/requests');
    await expect(main(page).getByText(W.none, { exact: true }), 'none waiting').toBeVisible();
    await expect(cards(page)).toHaveCount(0);
    requestsA(req!);
    await visit(page, '/admin/requests');
    await expect(cards(page), 'three waiting').toHaveCount(3);
    for (const t of TITLES) {
      const c = cards(page).filter({ hasText: t });
      await expect(c, t).toHaveCount(1);
      await expect(btn(c, 'Open'), `${t}: Open`).toHaveCount(1);
    }
    await expect(main(page).getByText('Waiting for HR').first(), 'as Today\'s card shows them').toBeVisible();
    expect(req!.of('list').length, 'read from the same route as Today').toBeGreaterThan(0);
    await leave(s);
    await enter(s, P.adminHr);
    await openNav(page);
    expect(await allLabels(page), 'an Administrator who is also HR has no such entry').not.toContain(W.menuRequests);
  });

  test('AC-B7 Open goes to /admin/requests/{person}/{request} in the Administrator\'s frame: breadcrumbs and links stay under /admin, the current value shows its last four with no Show and no call to the record\'s reveal route, Show on the asked-for value and the proof link work, Approve sends the same call as HR\'s page', async ({ page, signIn, cognito, pause, modules, setup, users, req }) => {
    test.setTimeout(180_000);
    const s: S = { page, signIn, cognito, pause, modules, setup, users, req };
    company(s, { modules: ['onboarding'] });
    requestsA(req!);
    const reveals: string[] = [];
    page.on('request', (r) => { if (/\/v1\/people\/[^/]+\/reveal$/.test(new URL(r.url()).pathname)) reveals.push(r.url()); });
    await enter(s, P.admin);
    await visit(page, '/admin/requests');
    await btn(cards(page).filter({ hasText: TITLES[0]! }), 'Open').click();
    await expect(page).toHaveURL(new RegExp(`/admin/requests/${PID}/${REQ}$`));
    await expect(fullCard(page)).toBeVisible();
    await expect(fullCard(page)).toContainText(TITLES[0]!);
    await openNav(page);
    expect(await allLabels(page), 'the Administrator\'s frame').toContain('Back to Today');
    expect(await allLabels(page), 'not the HR frame').not.toContain('People');
    await closeNav(page);
    const crumbs = page.locator('pp-breadcrumbs a');
    expect(await crumbs.count(), 'breadcrumbs with a way back').toBeGreaterThan(0);
    const crumbHrefs = await crumbs.evaluateAll((as) => as.map((a) => a.getAttribute('href') ?? ''));
    expect(crumbHrefs.every((h) => h.startsWith('/admin/')), `every crumb stays under /admin (${crumbHrefs.join(', ')})`).toBe(true);
    await expect(page.locator('pp-breadcrumbs a').filter({ hasText: /^\s*Change requests\s*$/ }), 'a way back to Change requests').toHaveAttribute('href', '/admin/requests');
    expect(await main(page).locator('a[href^="/hr"]').count(), 'no link into /hr on the page').toBe(0);
    const shows = main(page).getByRole('button', { name: /^Show\b/ });
    await expect(shows, 'one Show (the asked-for value); none on the current value').toHaveCount(1);
    await expect(fullCard(page), 'the current value: last four').toContainText('•••• 4417');
    expect(req!.of('reveal').length, 'no Show on load').toBe(0);
    await closeNav(page);
    await shows.click();
    await expect.poll(() => req!.of('reveal').length, { message: 'Show asks the server for the asked-for value' }).toBe(1);
    await expect(fullCard(page)).toContainText('1234569035');
    await page.evaluate(() => { (window as any).__opened = []; window.open = ((u: string) => { (window as any).__opened.push(u); return null; }) as any; });
    await fullCard(page).getByRole('link', { name: /capitec-letter\.pdf/ }).click();
    await expect.poll(() => req!.of('proof').length, { message: 'the proof link works' }).toBe(1);
    await btn(fullCard(page), 'Approve').click();
    await typePassword(page, 'hr'); // NH-558
    await expect(fullCard(page)).toContainText('Approved');
    const d = req!.of('decide');
    expect(d.length).toBe(1);
    expect(d[0]!.body, 'the same call as HR\'s page').toEqual({ decision: 'approve', version: 4 });
    expect(reveals, 'no call to the record\'s reveal route').toEqual([]);
  });

  test('AC-B7 Decline needs a reason, then sends decision, reason and version; Approve and Decline are gone after; CHANGED, NOT_WAITING, RECORD_CLOSED and OWN_REQUEST behave as on HR\'s page', async ({ page, signIn, cognito, pause, modules, setup, users, req }) => {
    test.setTimeout(240_000);
    const s: S = { page, signIn, cognito, pause, modules, setup, users, req };
    company(s, { modules: ['onboarding'] });
    requestsA(req!);
    const own = request({ request: { request_id: rid(4), request_type: 'tax_number', person_name: 'Nomsa Dlamini', own: true } });
    req!.put('A', own, 'p-nomsa');
    await enter(s, P.admin);
    // Decline
    await visit(page, `/admin/requests/${PID}/${REQ}`);
    await btn(fullCard(page), 'Decline').click();
    await expect(fullCard(page).getByText('Write a reason to decline.', { exact: true })).toBeVisible();
    expect(req!.of('decide').length, 'no call without a reason').toBe(0);
    await fullCard(page).getByRole('textbox', { name: 'Reason, if you decline' }).fill('  The letter is for another account.  ');
    await btn(fullCard(page), 'Decline').click();
    await expect(fullCard(page)).toContainText('Declined');
    expect(req!.of('decide').map((c) => c.body)).toEqual([{ decision: 'decline', reason: 'The letter is for another account.', version: 4 }]);
    await expect(btn(main(page), 'Approve')).toHaveCount(0);
    await expect(btn(main(page), 'Decline')).toHaveCount(0);
    // Someone else first (CHANGED)
    const a2 = req!.one('p-sipho', rid(2))!;
    await visit(page, `/admin/requests/p-sipho/${rid(2)}`);
    a2.person.version = 9;
    await btn(fullCard(page), 'Approve').click();
    await expect(main(page).getByText('Someone else changed this. Here is the latest.', { exact: true })).toBeVisible();
    // Left (RECORD_CLOSED on a click)
    const a3 = req!.one('p-anele', rid(3))!;
    await visit(page, `/admin/requests/p-anele/${rid(3)}`);
    a3.person.status = 'LEFT';
    await btn(fullCard(page), 'Approve').click();
    await expect(main(page).getByText("This person has left, so the change can't be approved. You can still decline it.", { exact: true })).toBeVisible();
    // Their own request
    await visit(page, `/admin/requests/p-nomsa/${rid(4)}`);
    await expect(main(page).getByText("You can't decide your own request. Another HR person or the owner can.", { exact: true })).toBeVisible();
    await expect(btn(main(page), 'Approve')).toHaveCount(0);
    await expect(btn(main(page), 'Decline')).toHaveCount(0);
    // Not found goes back to Change requests in this frame
    await visit(page, `/admin/requests/${PID}/${rid(99)}`);
    await expect(main(page).getByText("We can't find this request.", { exact: true })).toBeVisible();
    const back = main(page).locator('a[href="/admin/requests"]');
    expect(await back.count(), 'a way back in the Administrator\'s frame').toBeGreaterThan(0);
    expect(await main(page).locator('a[href^="/hr"]').count(), 'no link into /hr').toBe(0);
    await back.last().click();
    await expect(page).toHaveURL(/\/admin\/requests$/);
  });

  test('AC-B8 Company B: B\'s owner sees only B\'s requests; opening A\'s request by address shows the not-found state with nothing of A; B\'s set-up page and Users and roles show only B', async ({ page, signIn, cognito, pause, modules, setup, users, req }) => {
    test.setTimeout(240_000);
    const s: S = { page, signIn, cognito, pause, modules, setup, users, req };
    company(s, { modules: ['onboarding'] });
    requestsA(req!);
    req!.put('B', request({ request: { request_id: rid(9), request_type: 'tax_number', person_name: 'Zanele Mokoena' } }), 'p-zanele');
    setup!.facts.A = FACTS({ details: true, logo: true, people: true });
    setup!.facts.B = FACTS({ details: true });
    peopleA(users!);
    // Company A first, in this same browser, with answers that differ from B's, then a real sign-out (the browser's own storage stays).
    await enter(s, P.adminHr);
    await visit(page, '/hr');
    await expectList(page, FACTS({ details: true, logo: true, people: true }), { hr: true }, 'company A Today (first, same browser)');
    await visit(page, '/admin/set-up');
    await expectList(page, FACTS({ details: true, logo: true, people: true }), { hr: true }, 'company A Set-up (first, same browser)');
    await signOut(page);
    setup!.mode = 'hold';
    await enterHere(s, P.adminHrB);
    await page.waitForTimeout(1200);
    await expect(list(page), 'B right after A, no page load: no card from A').toHaveCount(0);
    setup!.release();
    await expectList(page, FACTS({ details: true }), { hr: true }, 'company B Today right after A (no page load)');
    await gotoByMenu(page, 'Set-up');
    await expectList(page, FACTS({ details: true }), { hr: true }, 'company B Set-up right after A (no page load)');
    await signOut(page);
    await enter(s, P.admin);
    await visit(page, '/admin/requests');
    await expect(cards(page).first(), 'A\'s owner sees A\'s requests').toBeVisible();
    await signOut(page);
    await enter(s, P.adminB);
    await visit(page, '/admin/requests');
    await expect(cards(page)).toHaveCount(1);
    await expect(cards(page).first()).toContainText('Zanele Mokoena asked to change the tax number');
    for (const t of ['Lerato Khumalo', 'Sipho Dube', 'Anele Naidoo']) await expect(page.getByText(t), `nothing of A (${t})`).toHaveCount(0);
    await page.goto(`/admin/requests/${PID}/${REQ}`);
    await expect(main(page).getByText("We can't find this request.", { exact: true })).toBeVisible();
    for (const t of ['Lerato', 'Khumalo', '4417', '9035', 'capitec']) await expect(page.getByText(t, { exact: false }), `nothing of A (${t})`).toHaveCount(0);
    await visit(page, '/admin/set-up');
    await expectList(page, FACTS({ details: true }), { hr: false }, 'company B Set-up');
    await expect(main(page).getByRole('heading', { name: W.heading(NAME_B), exact: true })).toBeVisible();
    await visit(page, '/admin/users');
    await expect(main(page).locator('tr').filter({ hasText: 'Ayanda Peters' })).toHaveCount(1);
    for (const t of ['Thandi Dube', 'Kagiso Sithole', 'Nomsa Dlamini']) await expect(main(page).getByText(t), `nothing of A (${t})`).toHaveCount(0);
    // B's Administrator who is also HR, same browser: Today's card and the Set-up page show B's answers, not A's.
    await signOut(page);
    setup!.mode = 'hold'; // B's read waits: until it comes back, nothing kept in this browser from A may be shown as B's card
    await enterHere(s, P.adminHrB);
    await page.waitForTimeout(1200);
    await expect(list(page), 'while B\'s read is on its way, no card from A\'s kept answer').toHaveCount(0);
    setup!.release();
    await expectList(page, FACTS({ details: true }), { hr: true }, 'company B Today (same browser as A)');
    await gotoByMenu(page, 'Set-up');
    await expectList(page, FACTS({ details: true }), { hr: true }, 'company B Set-up (same browser as A)');
  });
});

// ================================================================ AC-B9: the phone
test.describe('NH-397 step B: the phone (390 wide only)', () => {
  test('AC-B9 At 390 wide every heading and button is visible and not under the top bar on the Set-up page, Today with the card, the Users and roles drawer, the owner\'s list and the owner\'s request page', async ({ page, signIn, cognito, pause, modules, setup, users, req }) => {
    test.skip(!isPhone(page), 'The phone check runs at 390 wide only.');
    test.setTimeout(240_000);
    const s: S = { page, signIn, cognito, pause, modules, setup, users, req };
    company(s, { modules: ['onboarding'] });
    requestsA(req!);
    peopleA(users!);
    setup!.facts.A = NONE;
    // A page: the shared reach check (visible, not cut off, not under the top bar, not covered). A drawer covers the whole screen, top bar
    // included, so it is judged by what a person sees: on the screen, not cut off sideways, not covered by anything but its own parts.
    const inView = async (el: Locator, what: string) => {
      await el.scrollIntoViewIfNeeded();
      await expect(el, `${what}: visible`).toBeVisible();
      const box = (await el.boundingBox())!;
      expect(box.x, `${what}: not cut off on the left`).toBeGreaterThanOrEqual(-1);
      expect(box.x + box.width, `${what}: not cut off on the right`).toBeLessThanOrEqual(391);
      expect(box.y, `${what}: on the screen`).toBeGreaterThanOrEqual(-1);
      expect(await el.evaluate((n) => { const r = n.getBoundingClientRect(); const t = document.elementFromPoint(r.left + r.width / 2, r.top + Math.min(r.height / 2, 12)); return !!t && (t === n || n.contains(t)); }), `${what}: not covered`).toBe(true);
    };
    // A page wider than the phone: the phone browser then widens itself, so the 390 viewport check alone cannot see a button pushed off the edge.
    const flat = async (what: string) => expect(await page.evaluate(() => ({ w: window.innerWidth, s: document.scrollingElement!.scrollWidth, x: Math.round(window.visualViewport?.offsetLeft ?? 0) })), `${what}: the page does not scroll sideways at 390`).toEqual({ w: 390, s: 390, x: 0 });
    const reach = async (where: string, scope: Locator, drawer = false) => {
      const check = async (el: Locator, what: string) => { await (drawer ? inView(el, what) : inReach(page, el, what)); await flat(what); };
      await flat(where);
      for (const h of await scope.getByRole('heading').all()) if (await h.isVisible()) await check(h, `${where}: heading "${clean(await h.innerText()).slice(0, 30)}"`);
      for (const b of await scope.getByRole('button').or(scope.getByRole('link')).all()) if (await b.isVisible()) await check(b, `${where}: "${clean((await b.innerText().catch(() => '')) || (await b.getAttribute('aria-label')) || '').slice(0, 30)}"`);
    };
    await enter(s, P.adminHr);
    await visit(page, '/admin/set-up');
    await reach('Set-up page', main(page));
    await visit(page, '/hr');
    await expect(list(page)).toHaveCount(1);
    await reach('Today with the card', list(page));
    await visit(page, '/admin/users');
    await main(page).getByRole('button', { name: "Edit Kagiso Sithole's roles", exact: true }).click();
    await page.waitForTimeout(700);
    await reach('Users and roles drawer', page.getByRole('dialog', { name: 'Edit roles' }), true);
    await leave(s);
    await enter(s, P.admin);
    await visit(page, '/admin/requests');
    await reach('the owner\'s list', main(page));
    await visit(page, `/admin/requests/${PID}/${REQ}`);
    await reach('the owner\'s request page', main(page));
  });
});

// ================================================================ AC-B10: what stays as it is
test.describe('NH-397 step B: unchanged (1280 and 390)', () => {
  test('AC-B10 Landing after sign-in is as before; the Company, Logo and colour and Ask Batsi pages open; HR\'s request page stays in the HR frame and HR\'s menu gains nothing', async ({ page, signIn, cognito, pause, modules, setup, users, req }) => {
    test.setTimeout(240_000);
    const s: S = { page, signIn, cognito, pause, modules, setup, users, req };
    company(s, { modules: ['onboarding'] });
    requestsA(req!);
    peopleA(users!);
    await enter(s, P.admin); // lands on /admin/ask-batsi (enter checks it)
    for (const [path, heading] of [['/admin/company', 'Company'], ['/admin/logo-and-colour', 'Logo and colour'], ['/admin/ask-batsi', 'Ask Batsi']] as const) {
      await page.goto(path);
      await expect(page, `${path} opens`).toHaveURL(new RegExp(`${path.replace(/\//g, '\\/')}$`));
      await expect(main(page).getByRole('heading').first(), `${path} has its heading`).toBeVisible();
      expect(clean(await main(page).getByRole('heading').first().innerText()).length, `${heading}: words`).toBeGreaterThan(0);
    }
    await leave(s);
    await enter(s, P.adminHr); // lands on /hr
    await leave(s);
    await enter(s, P.hr);
    await visit(page, `/hr/people/${PID}/requests/${REQ}`);
    await expect(page.locator('pp-breadcrumbs a').filter({ hasText: /^\s*People\s*$/ }), 'HR\'s crumbs stay as they were').toHaveAttribute('href', '/hr/people');
    await openNav(page);
    expect(await allLabels(page), 'HR\'s menu gains nothing').not.toContain(W.menuRequests);
    expect(await allLabels(page)).not.toContain(W.menuSetUp);
    await closeNav(page);
  });
});
