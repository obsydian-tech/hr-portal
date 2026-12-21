import type { Page, Route } from '@playwright/test';
import type { CognitoFake, FakeAccount } from './support/cognito-fake';
import { DocumentsFake } from './support/documents-fake';
import { EmployeesFake } from './support/employees-fake';
import { FAKE, ON_DEV, avatarButton, expect, test as base, type Login, type SignInPage } from './support/fixtures';
import { ModulesFake } from './support/mod-02/modules-fake';
import { PeopleFake } from './support/nh-369/people-fake';
import { RecordFake } from './support/nh-370/record-fake';
import { RequestsFake } from './support/nh-373-hr/requests-fake';
import { PAUSED_BODY, PauseFake, Traffic, W as W395, claimsOf, inReach, markTokens } from './support/nh-395-page/world';
import { SetUpFake, UsersFake, W as W397, type Company, type Line } from './support/nh-397-page/world';
import { forgetSignIn } from './support/sign-in-again';

/**
 * NH-432 (NH-397 leftovers), lock nh-432: the Users and roles page is not opened by its address while the company is paused.
 * Spec: onboarding-cards/specs/NH-432.md, section 4, AC-1 to AC-10; decisions D-432.1 to D-432.6. Card notes: cards/nh-432.md.
 *
 * Every test opens the app at 1280 and 390 (AC-10 at 390 only) against stand-ins, imported and not changed: "my company", the
 * paused mark in the tokens and the request log (support/nh-395-page/world.ts), the set-up read and Users and roles
 * (support/nh-397-page/world.ts), the modules read (MOD-02), and the earlier cards' page stand-ins. The one thing added here is a
 * gate in front of "my company" that fails (500) or holds a chosen person's read and lets everything else through to the NH-395
 * stand-in. No dev test: these are screens and the server's refusal is proven by NH-395 AC-A13. No new words: the banner is
 * W-395.1 and the save line is the Users and roles page's own. Company names and people are test data, never Sunbird Bakery
 * (NH-411). Nothing here calls AWS, Bedrock or any paid AI.
 */
type Fixtures = {
  pause: PauseFake | null; traffic: Traffic; list: EmployeesFake | null; docs: DocumentsFake | null; people: PeopleFake | null; rec: RecordFake | null;
  req: RequestsFake | null; modules: ModulesFake | null; setup: SetUpFake | null; users: UsersFake | null; gate: CompanyGate | null;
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
  // Installed after "my company" on the same page, so it is asked first; it lets every read it does not fail or hold through.
  gate: [async ({ page, cognito, pause }, use) => { if (ON_DEV || !pause) return use(null); const g = new CompanyGate((e) => cognito!.subOf(e)); await g.install(page); await use(g); }, { auto: true }],
  traffic: [async ({ context }, use) => { const t = new Traffic(); t.track(context); await use(t); }, { auto: true }],
});
test.beforeEach(() => test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the stand-ins (no dev test).'));
test.use({ actionTimeout: 15_000 });

/**
 * In front of the NH-395 "my company" stand-in: GET /v1/company for a person named in `fail` is answered 500; for a person named in
 * `hold` it waits until release(), then goes on to the stand-in (which answers it then). Everything else goes straight through.
 */
class CompanyGate {
  readonly fail = new Set<string>();
  readonly hold = new Set<string>();
  /** The reads held so far (each one counted when it arrived). */
  heldCount = 0;
  private held: Route[] = [];
  constructor(private readonly subOf: (email: string) => string | undefined) {}
  async install(page: Page): Promise<void> {
    await page.route((url) => /\.invalid$/.test(url.hostname) && /\/v1\/company\/?$/.test(url.pathname), (route) => this.handle(route));
  }
  release(): void {
    this.hold.clear();
    for (const r of this.held.splice(0)) void r.fallback().catch(() => undefined);
  }
  private is(set: Set<string>, sub: unknown): boolean {
    for (const email of set) if (sub && this.subOf(email) === sub) return true;
    return false;
  }
  private async handle(route: Route): Promise<void> {
    const req = route.request();
    if (req.method() !== 'GET') return route.fallback();
    const sub = claimsOf(req.headers()['authorization'])?.['sub'];
    if (this.is(this.fail, sub)) {
      return route.fulfill({ status: 500, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, body: JSON.stringify({ error: 'Internal Server Error' }) }).catch(() => undefined);
    }
    if (this.is(this.hold, sub)) { this.heldCount++; this.held.push(route); return; }
    return route.fallback();
  }
}

// ---------------------------------------------------------------- the people (test data, cards/nh-432.md)
const PASSWORD = 'winter-protea-2026';
const KESTREL = 'kestrel-freight.co.za';
const UMOYA = 'umoya-water.co.za';
type Who = FakeAccount & { lands: RegExp; company: Company };
const P = {
  admin: { email: `nomsa.dlamini@${KESTREL}`, givenName: 'Nomsa', familyName: 'Dlamini', groups: ['admin'], lands: /\/admin\/ask-batsi$/, company: 'A' } as Who,
  adminHr: { email: `thandi.dube@${KESTREL}`, givenName: 'Thandi', familyName: 'Dube', groups: ['admin', 'hr_staff'], lands: /\/hr$/, company: 'A' } as Who,
  hr: { ...FAKE.hr, lands: /\/hr$/, company: 'A' } as Who,
  recruiter: { email: `sipho.zulu@${KESTREL}`, givenName: 'Sipho', familyName: 'Zulu', groups: ['hr_staff', 'perm-recruitment'], lands: /\/hr$/, company: 'A' } as Who,
  employee: { ...FAKE.employee, lands: /\/start$/, company: 'A' } as Who,
  adminB: { email: `sibusiso.mahlangu@${UMOYA}`, givenName: 'Sibusiso', familyName: 'Mahlangu', groups: ['admin'], lands: /\/admin\/ask-batsi$/, company: 'B' } as Who,
};
const login = (w: Who): Login => ({ email: w.email, password: PASSWORD, givenName: w.givenName });
const NAME_A = 'Kestrel Freight (Pty) Ltd';
const NAMES_A = ['Thandi Dube', 'Nomsa Dlamini', 'Kagiso Sithole', 'Bongani Mthembu'];
const NAMES_B = ['Lindiwe Zulu', 'Ayanda Peters'];

type S = { page: Page; signIn: SignInPage; cognito: CognitoFake | null; pause: PauseFake | null; modules: ModulesFake | null; setup: SetUpFake | null; users: UsersFake | null; req: RequestsFake | null };

/** Each company's pause and modules. A paused company has no modules (NH-395 step A). The tokens are left alone (see tokensFollowCompany). */
function company(s: S, o: { a?: boolean; b?: boolean; modules?: string[] } = {}): void {
  s.pause!.answers.A.paused = o.a ?? false;
  s.pause!.answers.B.paused = o.b ?? false;
  s.modules!.answers.A = o.a ? [] : [...(o.modules ?? [])];
  s.modules!.answers.B = o.b ? [] : [...(o.modules ?? [])];
  s.users!.hasRecruitment = (c) => s.modules!.answers[c].includes('recruitment');
}
/** The tokens agree with the company: each carries the mark while its person's company is paused when it is issued. */
function tokensFollowCompany(s: S) {
  return markTokens(s.cognito!, (email) => s.pause!.pausedFor(email));
}
function known(s: S, who: Who): void {
  if (s.cognito!.subOf(who.email) === undefined) s.cognito!.addAccount(who);
  for (const f of [s.pause, s.modules, s.setup, s.users]) f!.assign(who.email, who.company);
  s.req!.emails.set(who.email.toLowerCase(), who.company);
}
async function enter(s: S, who: Who): Promise<void> {
  known(s, who);
  await s.signIn.open();
  await s.signIn.signInAs(login(who));
  await expect(s.page).toHaveURL(who.lands, { timeout: 20_000 });
}
/** Sign in on the sign-in page already on screen (after signOut), with no page load, as a person does. */
async function enterHere(s: S, who: Who): Promise<void> {
  known(s, who);
  await s.signIn.signInAs(login(who));
  await expect(s.page).toHaveURL(who.lands, { timeout: 20_000 });
}
async function leave(s: S): Promise<void> { await forgetSignIn(s.page); }
/** A real sign-out through the account menu: no page load. */
async function signOut(page: Page): Promise<void> {
  await avatarButton(page).click();
  await page.getByRole('menuitem', { name: 'Sign out', exact: true }).click();
  await expect(page).toHaveURL(/\/sign-in/);
}
/** A page of the app, drawn (a heading in its main part has words) and quiet. */
async function visit(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await expect(page.locator('main').getByRole('heading').first()).not.toHaveText('', { timeout: 15_000 });
  await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => undefined);
  await page.waitForTimeout(300);
}
/** The address typed into the browser: a page load. Waits for the page to settle wherever it ends. */
async function typed(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => undefined);
  await page.waitForTimeout(800);
}
/** The address changed inside the running app (back/forward style), with no page load: the app's router takes it. */
async function inApp(page: Page, path: string): Promise<void> {
  await page.evaluate((p) => { history.pushState(null, '', p); window.dispatchEvent(new PopStateEvent('popstate', { state: null })); }, path);
}

const main = (page: Page) => page.locator('main');
const isPhone = (page: Page) => (page.viewportSize()?.width ?? 1280) < 768;
/** The staff notice: a pp-banner holding W-395.1 (NH-395). */
const staffBanner = (page: Page) => page.locator('pp-banner').filter({ hasText: W395.staff });
const usersHeading = (page: Page) => main(page).getByRole('heading', { name: 'Users and roles', exact: true });
const rowOf = (page: Page, name: string) => main(page).locator('tr').filter({ hasText: name });
const drawer = (page: Page) => page.getByRole('dialog', { name: 'Edit roles' });
/** GET /v1/company reads the page sent from request number `since` on. */
const companyReads = (t: Traffic, since = 0) => t.seen.slice(since).filter((r) => r.method === 'GET' && /\/v1\/company\/?$/.test(r.path));
/** Waits until the sign-in's own GET /v1/company has been sent (and the page is quiet), so a later count starts after it. */
async function signInRead(page: Page, t: Traffic, since: number): Promise<void> {
  await expect.poll(() => companyReads(t, since).length, { message: 'the sign-in read GET /v1/company', timeout: 15_000 }).toBeGreaterThan(0);
  await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => undefined);
  await page.waitForTimeout(500);
}
const usersReads = (users: UsersFake, since = 0) => users.calls.slice(since).filter((c) => c.method === 'GET');

const line = (id: string, name: string, email: string, roles: string[]): Line => ({ id, name, email, roles, ticks: [], approve_offers: false, approve_offers_locked: false });
function peopleAB(users: UsersFake): void {
  users.people.A = [
    line('p-thandi', 'Thandi Dube', P.adminHr.email, ['admin', 'hr_staff']),
    line('p-nomsa', 'Nomsa Dlamini', P.admin.email, ['admin']),
    line('p-kagiso', 'Kagiso Sithole', `kagiso.sithole@${KESTREL}`, ['employee']),
    line('p-bongani', 'Bongani Mthembu', `bongani.mthembu@${KESTREL}`, ['employee', 'manager']),
  ];
  users.people.B = [
    line('p-sibusiso', 'Sibusiso Mahlangu', P.adminB.email, ['admin', 'hr_staff']),
    line('p-lindiwe', 'Lindiwe Zulu', `lindiwe.zulu@${UMOYA}`, ['hr_staff']),
    line('p-ayanda', 'Ayanda Peters', `ayanda.peters@${UMOYA}`, ['employee']),
  ];
}

/** Refused like AC-1: on the person's own first page, the page not drawn, the banner shown, no call to Users and roles. */
async function expectRefused(page: Page, users: UsersFake, who: Who, since: number, where: string): Promise<void> {
  await expect(page, `${where}: sent to their own first page`).toHaveURL(who.lands, { timeout: 15_000 });
  await expect(main(page).getByRole('heading').first(), `${where}: the first page is drawn`).not.toHaveText('', { timeout: 15_000 });
  await page.waitForTimeout(800);
  await expect(page, `${where}: and stays there`).toHaveURL(who.lands);
  await expect(usersHeading(page), `${where}: no "Users and roles" heading`).toHaveCount(0);
  await expect(staffBanner(page), `${where}: the paused banner is shown`).toBeVisible();
  expect(usersReads(users, since), `${where}: no GET /v1/admin/users call`).toEqual([]);
}
/** Opened: the Users and roles heading and exactly this company's people. */
async function expectOpen(page: Page, mine: string[], theirs: string[], where: string): Promise<void> {
  await expect(page, `${where}: on /admin/users`).toHaveURL(/\/admin\/users$/, { timeout: 15_000 });
  await expect(usersHeading(page).first(), `${where}: the page is drawn`).toBeVisible({ timeout: 15_000 });
  for (const n of mine) await expect(rowOf(page, n), `${where}: ${n} is listed`).toHaveCount(1);
  for (const n of theirs) await expect(rowOf(page, n), `${where}: ${n} (another company) is not listed`).toHaveCount(0);
}

// ================================================================ AC-1 to AC-4: the address while paused
test.describe('NH-432: Users and roles by its address while paused (1280 and 390)', () => {
  test('AC-1 Paused company, an Administrator types /admin/users: ends on /admin/ask-batsi with no "Users and roles" heading, the paused banner shown and no GET /v1/admin/users; an Administrator who is also HR ends on /hr the same way', async ({ page, signIn, cognito, pause, modules, setup, users, req }) => {
    test.setTimeout(150_000);
    const s: S = { page, signIn, cognito, pause, modules, setup, users, req };
    company(s, { a: true });
    tokensFollowCompany(s);
    peopleAB(users!);
    for (const who of [P.admin, P.adminHr]) {
      await enter(s, who);
      const since = users!.calls.length;
      await typed(page, '/admin/users');
      await expectRefused(page, users!, who, since, `${who.givenName}`);
      await leave(s);
    }
  });

  test('AC-2 Not paused: the same Administrator opens /admin/users and sees the list, once with Recruitment on and once with no modules', async ({ page, signIn, cognito, pause, modules, setup, users, req }) => {
    test.setTimeout(150_000);
    const s: S = { page, signIn, cognito, pause, modules, setup, users, req };
    tokensFollowCompany(s);
    peopleAB(users!);
    for (const mods of [['onboarding', 'recruitment'], []]) {
      company(s, { a: false, modules: mods });
      await enter(s, P.admin);
      await visit(page, '/admin/users');
      await expectOpen(page, NAMES_A, NAMES_B, `modules [${mods.join(', ')}]`);
      await expect(staffBanner(page), 'no paused banner').toHaveCount(0);
      await leave(s);
    }
  });

  test('AC-3 No page load: the Administrator of paused company A signs out, the Administrator of company B (not paused) signs in on the same page and goes to /admin/users: it opens with only B\'s list', async ({ page, signIn, cognito, pause, modules, setup, users, req, traffic, gate }) => {
    test.setTimeout(150_000);
    const s: S = { page, signIn, cognito, pause, modules, setup, users, req };
    company(s, { a: true, b: false, modules: ['onboarding'] });
    tokensFollowCompany(s);
    peopleAB(users!);
    await enter(s, P.admin);
    await expect(staffBanner(page), 'A is paused').toBeVisible();
    await signOut(page);
    gate!.hold.add(P.adminB.email);
    await enterHere(s, P.adminB);
    await expect.poll(() => gate!.heldCount, { message: 'B\'s own sign-in read is sent (and held)' }).toBeGreaterThan(0);
    const since = traffic.seen.length;
    await inApp(page, '/admin/users');
    await page.waitForTimeout(1_500);
    await expect(page, 'while B\'s read is held, B is not sent away on A\'s answer').not.toHaveURL(/ask-batsi/);
    await expect(staffBanner(page), 'while B\'s read is held, no paused banner').toHaveCount(0);
    gate!.release();
    await expectOpen(page, NAMES_B, NAMES_A, 'B');
    await expect(staffBanner(page), 'B is not paused: no banner').toHaveCount(0);
    await page.waitForTimeout(1_000);
    expect(companyReads(traffic, since), 'the move inside the app made no second GET /v1/company (D-432.3)').toHaveLength(0);
  });

  test('AC-3 No page load, the reverse: A (not paused) opens /admin/users and signs out, the Administrator of paused company B signs in on the same page and goes to /admin/users: B is sent to /admin/ask-batsi and none of A\'s answers is used', async ({ page, signIn, cognito, pause, modules, setup, users, req }) => {
    test.setTimeout(150_000);
    const s: S = { page, signIn, cognito, pause, modules, setup, users, req };
    company(s, { a: false, b: true, modules: ['onboarding'] });
    tokensFollowCompany(s);
    peopleAB(users!);
    await enter(s, P.admin);
    await visit(page, '/admin/users');
    await expectOpen(page, NAMES_A, NAMES_B, 'A');
    await signOut(page);
    await enterHere(s, P.adminB);
    const since = users!.calls.length;
    await inApp(page, '/admin/users');
    await expectRefused(page, users!, P.adminB, since, 'B');
    for (const n of [...NAMES_A, ...NAMES_B]) await expect(rowOf(page, n), `${n} is not shown`).toHaveCount(0);
  });

  test('AC-4 The company read happens once: after AC-1\'s steps the page load that typed /admin/users made exactly one GET /v1/company (two in all with the sign-in)', async ({ page, signIn, cognito, pause, modules, setup, users, req, traffic }) => {
    test.setTimeout(120_000);
    const s: S = { page, signIn, cognito, pause, modules, setup, users, req };
    company(s, { a: true });
    tokensFollowCompany(s);
    peopleAB(users!);
    const start = traffic.seen.length;
    await enter(s, P.admin);
    await signInRead(page, traffic, start);
    const since = traffic.seen.length;
    const usersSince = users!.calls.length;
    await typed(page, '/admin/users');
    await expectRefused(page, users!, P.admin, usersSince, 'typed');
    await page.waitForTimeout(1_200);
    expect(companyReads(traffic, since), 'the typed load: exactly one GET /v1/company').toHaveLength(1);
    expect(companyReads(traffic, start), 'the sign-in and the typed load: two in all (nh-388 AC-A12)').toHaveLength(2);
  });
});

// ================================================================ AC-5 to AC-8: what stays, a failed read, token and read disagree
test.describe('NH-432: what stays open, a failed read, the token against the read (1280 and 390)', () => {
  test('AC-5 Paused: /admin/set-up still opens', async ({ page, signIn, cognito, pause, modules, setup, users, req }) => {
    test.setTimeout(120_000);
    const s: S = { page, signIn, cognito, pause, modules, setup, users, req };
    company(s, { a: true });
    tokensFollowCompany(s);
    await enter(s, P.admin);
    await visit(page, '/admin/set-up');
    await expect(page, 'still on /admin/set-up').toHaveURL(/\/admin\/set-up$/);
    await expect(main(page).getByRole('heading', { name: W397.heading(NAME_A), exact: true }), 'the Set-up page is drawn').toBeVisible();
    await expect(staffBanner(page), 'with the paused banner').toBeVisible();
  });

  test('AC-6 The company read fails (500) and the company is in fact paused: /admin/users opens, and a save is refused by the server (403 "Company paused", token marked) with the page\'s own save-failed line', async ({ page, signIn, cognito, pause, modules, setup, users, req, gate, traffic }) => {
    test.setTimeout(150_000);
    const s: S = { page, signIn, cognito, pause, modules, setup, users, req };
    company(s, { a: true });
    tokensFollowCompany(s);
    peopleAB(users!);
    gate!.fail.add(P.admin.email);
    await enter(s, P.admin);
    const since = traffic.seen.length;
    await visit(page, '/admin/users');
    expect(companyReads(traffic, since).length, 'the typed load asked for the company').toBeGreaterThan(0);
    expect(traffic.seen.slice(since).filter((r) => /\/v1\/company\/?$/.test(r.path)).every((r) => r.marked), 'the token carries the paused mark').toBe(true);
    await expectOpen(page, NAMES_A, NAMES_B, 'failed read');
    await main(page).getByRole('button', { name: "Edit Kagiso Sithole's roles", exact: true }).click();
    await expect(drawer(page)).toBeVisible();
    users!.nextWrite = { status: 403, body: PAUSED_BODY };
    await drawer(page).getByRole('checkbox', { name: W397.hrBox, exact: true }).check();
    await drawer(page).getByRole('button', { name: 'Save roles', exact: true }).click();
    await expect(drawer(page).getByText(W397.saveFail, { exact: true }), 'the existing save-failed line').toBeVisible();
    expect(users!.writes(), 'the save was sent and refused').toHaveLength(1);
    await expect(page.getByText(W397.saved, { exact: true }), 'not saved').toHaveCount(0);
  });

  test('AC-7 HR, a recruiter and an employee still go to their own first page for /admin/users while paused; the page is not drawn; each typed load made no GET /v1/admin/users and at most one GET /v1/company', async ({ page, signIn, cognito, pause, modules, setup, users, req, traffic }) => {
    test.setTimeout(180_000);
    const s: S = { page, signIn, cognito, pause, modules, setup, users, req };
    company(s, { a: true });
    tokensFollowCompany(s);
    peopleAB(users!);
    for (const who of [P.hr, P.recruiter, P.employee]) {
      const before = traffic.seen.length;
      await enter(s, who);
      await signInRead(page, traffic, before);
      const since = traffic.seen.length;
      await typed(page, '/admin/users');
      await expect(page, `${who.givenName}: their own first page`).toHaveURL(who.lands);
      await expect(usersHeading(page), `${who.givenName}: the page is not drawn`).toHaveCount(0);
      await page.waitForTimeout(600);
      expect(companyReads(traffic, since).length, `${who.givenName}: at most one GET /v1/company`).toBeLessThanOrEqual(1);
      await leave(s);
    }
    expect(usersReads(users!), 'no Users and roles call for any of them').toEqual([]);
  });

  test('AC-8 The sign-in token says not paused but GET /v1/company says paused: /admin/users is refused like AC-1 (the read decides, as the menu does)', async ({ page, signIn, cognito, pause, modules, setup, users, req, traffic }) => {
    test.setTimeout(120_000);
    const s: S = { page, signIn, cognito, pause, modules, setup, users, req };
    company(s, { a: true });
    // No markTokens: every token the stand-in issues is unmarked (not paused).
    peopleAB(users!);
    await enter(s, P.admin);
    const since = traffic.seen.length;
    const usersSince = users!.calls.length;
    await typed(page, '/admin/users');
    const reads = traffic.seen.slice(since).filter((r) => /\/v1\/company\/?$/.test(r.path));
    expect(reads.length, 'the typed load asked for the company').toBeGreaterThan(0);
    expect(reads.some((r) => r.marked), 'the token does not carry the paused mark').toBe(false);
    await expectRefused(page, users!, P.admin, usersSince, 'token not paused, read paused');
  });
});

// ================================================================ AC-9: a held read and a change of person, no page load
test.describe('NH-432: a held read and a change of person (1280 and 390)', () => {
  for (const bPaused of [false, true]) {
    test(`AC-9 Held read, no page load: A's read is held and /admin/users asked for; A signs out and Administrator B (${bPaused ? 'paused' : 'not paused'}) signs in on the same page and goes to /admin/users: B is judged on B's own answer (${bPaused ? 'sent to /admin/ask-batsi' : 'the page opens'}), before and after A's held answer (paused) is released, and A's answer is never used`, async ({ page, signIn, cognito, pause, modules, setup, users, req, gate }) => {
      test.setTimeout(180_000);
      const s: S = { page, signIn, cognito, pause, modules, setup, users, req };
      company(s, { a: true, b: bPaused, modules: ['onboarding'] });
      tokensFollowCompany(s);
      peopleAB(users!);
      known(s, P.admin);
      gate!.hold.add(P.admin.email);
      await enter(s, P.admin);
      await expect.poll(() => gate!.heldCount, { message: 'A\'s company read is held' }).toBeGreaterThan(0);
      await inApp(page, '/admin/users');
      await page.waitForTimeout(1_000);
      await signOut(page);
      await enterHere(s, P.adminB);
      const since = users!.calls.length;
      await inApp(page, '/admin/users');
      const judge = async (when: string) => {
        if (bPaused) await expectRefused(page, users!, P.adminB, since, `B paused, ${when}`);
        else {
          await expectOpen(page, NAMES_B, NAMES_A, `B not paused, ${when}`);
          await expect(staffBanner(page), `B not paused, ${when}: no paused banner`).toHaveCount(0);
        }
      };
      await judge('A\'s read still held');
      gate!.release();
      await expect.poll(() => pause!.calls.filter((c) => c.company === 'A').length, { message: 'A\'s held read was answered (paused)' }).toBeGreaterThan(0);
      await page.waitForTimeout(1_500);
      await judge('after A\'s answer');
    });
  }
});

// ================================================================ AC-10: the phone
test.describe('NH-432: the phone (390 wide only)', () => {
  test('AC-10 At 390 wide, paused, /admin/users typed: the landing page\'s heading and the banner are visible and not under the top bar', async ({ page, signIn, cognito, pause, modules, setup, users, req }) => {
    test.skip(!isPhone(page), 'The phone check runs at 390 wide only.');
    test.setTimeout(120_000);
    const s: S = { page, signIn, cognito, pause, modules, setup, users, req };
    company(s, { a: true });
    tokensFollowCompany(s);
    peopleAB(users!);
    await enter(s, P.admin);
    await typed(page, '/admin/users');
    await expect(page, 'sent to the first page').toHaveURL(P.admin.lands);
    await expect(usersHeading(page), 'not the Users and roles page').toHaveCount(0);
    await inReach(page, main(page).getByRole('heading').first(), 'the landing page\'s heading');
    await inReach(page, staffBanner(page), 'the paused banner');
    expect(await page.evaluate(() => ({ w: window.innerWidth, s: document.scrollingElement!.scrollWidth, x: Math.round(window.visualViewport?.offsetLeft ?? 0) })), 'the page does not scroll sideways at 390').toEqual({ w: 390, s: 390, x: 0 });
  });
});
