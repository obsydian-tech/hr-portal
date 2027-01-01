import AxeBuilder from '@axe-core/playwright';
import type { Locator, Page } from '@playwright/test';
import type { CognitoFake, FakeAccount } from './support/cognito-fake';
import { DocumentsFake } from './support/documents-fake';
import { EmployeesFake } from './support/employees-fake';
import { FAKE, ON_DEV, expect, test as base, type Login, type SignInPage } from './support/fixtures';
import { ModulesFake } from './support/mod-02/modules-fake';
import { closeNav, navItems, openNav } from './support/mod-02/shell-snapshot';
import { PeopleFake } from './support/nh-369/people-fake';
import { RecordFake } from './support/nh-370/record-fake';
import { FILE_HOST, RequestsFake, request } from './support/nh-373-hr/requests-fake';
import { PauseFake, inReach, markTokens } from './support/nh-395-page/world';
import { SetUpFake, UsersFake, type Company } from './support/nh-397-page/world';
import { forgetSignIn } from './support/sign-in-again';
import { typePassword } from './support/nh-558/password'; // NH-558: a bank change asks for the password first

/**
 * NH-438 (leftovers of NH-373 step D): the change request page opens the proof safely, says when it could not be opened, and drops the
 * signed address after 5 minutes. Spec: onboarding-cards/specs/NH-438.md, AC-1 to AC-6, D-438.1 to D-438.5. Lock acceptance-lock/nh-438.
 * Card notes: cards/nh-438.md.
 *
 * The page is one page in two frames: HR's (/hr/people/:id/requests/:requestId) and the owner's (/admin/requests/:id/:requestId,
 * NH-397), so the tests run in both, each at 1280 and 390, against the stand-ins of NH-373 step D and NH-397 step B, unchanged.
 * How the proof is opened is read from what the page hands to window.open and from the new tab's own request, never from the source.
 * Words: W-438.1, taken under rule 7a and logged; if Iggie changes it, a child lock moves that line. The rest are NH-373's.
 * No dev test: the stand-ins prove all of it. Nothing here calls AWS, Bedrock or any paid AI.
 */
type Fixtures = {
  list: EmployeesFake | null; docs: DocumentsFake | null; rec: RecordFake | null; people: PeopleFake | null; req: RequestsFake | null;
  modules: ModulesFake | null; setup: SetUpFake | null; users: UsersFake | null; pause: PauseFake | null;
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
});
test.beforeEach(() => test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the stand-ins. NH-438 has no dev test.'));
test.use({ actionTimeout: 15_000 });

// ---------------------------------------------------------------- words
const W = {
  failed: 'The proof could not be opened. Try again.', // W-438.1
  fallback: 'If no new tab opened, use this link.', // ONB-15, as today
  openFile: 'Open the file', // ONB-15, as today
  reasonBox: 'Reason, if you decline',
};

// ---------------------------------------------------------------- the world
const PASSWORD = 'winter-protea-2026';
const KESTREL = 'kestrel-freight.co.za';
const PID = 'p-lerato';
const REQ = 'req_0b9a4f3e-6c1d-4e2a-9f7b-2d5c8e1a7b40';
const TITLE = 'Lerato Khumalo asked to change the bank account';
const FILE = 'capitec-letter.pdf';
type Who = FakeAccount & { lands: RegExp; company: Company };
const HR: Who = { ...FAKE.hr, lands: /\/hr$/, company: 'A' };
const OWNER: Who = { email: `nomsa.dlamini@${KESTREL}`, givenName: 'Nomsa', familyName: 'Dlamini', groups: ['admin'], lands: /\/admin\/ask-batsi$/, company: 'A' };
const EMPLOYEE: Who = { ...FAKE.employee, lands: /\/start$/, company: 'A' };
const HR_PATH = `/hr/people/${PID}/requests/${REQ}`;
const OWNER_PATH = `/admin/requests/${PID}/${REQ}`;
/** The same page in its two frames; `away` is the menu entry a person leaves it by. */
const FRAMES = [
  { frame: 'HR page', who: HR, path: HR_PATH, away: 'People', awayUrl: /\/hr\/people$/ },
  { frame: 'admin page', who: OWNER, path: OWNER_PATH, away: 'Change requests', awayUrl: /\/admin\/requests$/ },
];

type S = { page: Page; signIn: SignInPage; cognito: CognitoFake | null; modules: ModulesFake | null; setup: SetUpFake | null; users: UsersFake | null; pause: PauseFake | null; req: RequestsFake | null };
/** Company A with Onboarding on, not paused, and one waiting bank request with a proof file. */
function world(s: S): void {
  s.pause!.answers.A.paused = false;
  s.pause!.answers.B.paused = false;
  s.modules!.answers.A = ['onboarding'];
  s.modules!.answers.B = [];
  s.users!.hasRecruitment = () => false;
  markTokens(s.cognito!, (email) => s.pause!.pausedFor(email));
  s.req!.put('A', request({ request: { request_id: REQ, request_type: 'bank_account', person_name: 'Lerato Khumalo', file_name: FILE } }), PID);
}
async function enter(s: S, who: Who): Promise<void> {
  if (s.cognito!.subOf(who.email) === undefined) s.cognito!.addAccount(who);
  for (const f of [s.pause, s.modules, s.setup, s.users]) f!.assign(who.email, who.company);
  s.req!.emails.set(who.email.toLowerCase(), who.company);
  await s.signIn.open();
  await s.signIn.signInAs({ email: who.email, password: PASSWORD, givenName: who.givenName } as Login);
  await expect(s.page).toHaveURL(who.lands, { timeout: 20_000 });
}

// ---------------------------------------------------------------- the page
const main = (page: Page) => page.locator('main');
const card = (page: Page) => main(page).locator('pp-request-card').first();
const title = (page: Page) => main(page).getByRole('heading', { name: TITLE, exact: true });
const proof = (page: Page) => card(page).getByRole('link', { name: FILE, exact: true });
const btn = (page: Page, name: string) => card(page).getByRole('button', { name, exact: true });
/** W-438.1: the design system's inline message in the error tone, announced as an alert (D-438.3). */
const failure = (page: Page) => main(page).locator('pp-inline-message[role="alert"]').filter({ hasText: W.failed });
const fallback = (page: Page) => main(page).getByText(W.fallback);
const fileLink = (page: Page) => main(page).getByRole('link', { name: W.openFile, exact: true });
const address = (n: number) => new RegExp(`^${FILE_HOST.replace(/\./g, '\\.')}/proof/${n}/`);

async function openRequest(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await expect(title(page)).toBeVisible();
}
async function expectFailure(page: Page, where: string): Promise<void> {
  await expect(failure(page), `${where}: W-438.1 shows, once`).toHaveCount(1);
  await expect(failure(page), `${where}: W-438.1 is visible`).toBeVisible();
  await expect(failure(page), `${where}: the exact words`).toHaveText(W.failed, { useInnerText: true });
  await expect(failure(page), `${where}: in the error tone`).toHaveClass(/(^|\s)pp-inline-message--error(\s|$)/);
}
/** Neither the line, nor its link, nor the signed address anywhere in the page. */
async function expectNoLink(page: Page, where: string): Promise<void> {
  await expect(fallback(page), `${where}: no fallback line`).toHaveCount(0);
  await expect(fileLink(page), `${where}: no fallback link`).toHaveCount(0);
  expect(await page.content(), `${where}: the signed address is nowhere in the page`).not.toContain(FILE_HOST);
}
async function expectLink(page: Page, n: number, where: string): Promise<void> {
  await expect(fallback(page), `${where}: the fallback line`).toBeVisible();
  await expect(fileLink(page), `${where}: the address of proof link ${n}`).toHaveAttribute('href', address(n));
}
/** Records what the page hands to window.open and opens nothing. Null is what a real noopener open answers too. */
async function spyOpen(page: Page): Promise<void> {
  await page.evaluate(() => { (window as any).__opened = []; window.open = ((...a: unknown[]) => { (window as any).__opened.push(a.map((x) => String(x))); return null; }) as any; });
}
const opened = (page: Page): Promise<string[][]> => page.evaluate(() => (window as any).__opened);
const features = (call: string[]) => (call[2] ?? '').split(',').map((f) => f.trim().toLowerCase());

type Forced = number | 'abort' | 'hold';
/** Stands in front of the proof link route: the next calls fail as told, or wait for release(); then NH-373's stand-in answers again. */
async function gateProof(page: Page): Promise<{ next: Forced[]; asked: () => number; release: () => void }> {
  let asked = 0;
  let release = () => {};
  const next: Forced[] = [];
  await page.route((url) => url.pathname === `/v1/people/${PID}/requests/${REQ}/proof-link`, async (route) => {
    if (route.request().method() === 'OPTIONS') return route.fallback();
    asked += 1;
    const f = next.shift();
    if (f === undefined) return route.fallback();
    if (f === 'abort') return route.abort('connectionrefused');
    if (f === 'hold') { await new Promise<void>((r) => { release = r; }); return route.fallback(); }
    return route.fulfill({ status: f, headers: { 'access-control-allow-origin': '*' }, contentType: 'application/json', body: JSON.stringify({ error: 'Something went wrong' }) });
  });
  return { next, asked: () => asked, release: () => release() };
}

// ---------------------------------------------------------------- the clock (page.clock.install() first)
const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const now = (page: Page): Promise<number> => page.evaluate(() => Date.now());
/** Jump to this moment and stop there, so a slow machine cannot run the time on; the page then gets a moment to draw. */
async function stopAt(page: Page, at: number): Promise<void> {
  await page.clock.pauseAt(at);
  await page.clock.runFor(100);
}
/** Click Proof for link n. The link arrived between the two moments given back. */
async function clickProof(page: Page, n: number): Promise<{ from: number; to: number }> {
  const from = await now(page);
  await proof(page).click();
  await expectLink(page, n, `proof link ${n}`);
  return { from, to: await now(page) };
}

// ================================================================ AC-1
test.describe('NH-438 the proof opens safely', () => {
  for (const f of FRAMES) {
    test(`AC-1 ${f.frame}: a Proof click calls window.open once, with the fresh address, a new tab, and features holding both noopener and noreferrer; the real new tab has no opener and sends no referrer`, async ({ page, context, signIn, cognito, modules, setup, users, pause, req }) => {
      const s: S = { page, signIn, cognito, modules, setup, users, pause, req };
      world(s);
      await enter(s, f.who);
      await openRequest(page, f.path);
      // A real new tab first: what the file's own server and page can see of ours.
      const asked = context.waitForEvent('request', (r) => r.url().startsWith(`${FILE_HOST}/`));
      const tab = context.waitForEvent('page');
      await proof(page).click();
      const fresh = await tab;
      await fresh.waitForLoadState('domcontentloaded');
      expect(fresh.url(), 'the address the route gave').toMatch(address(1));
      expect((await (await asked).allHeaders())['referer'], 'the file\'s server is not told where the click came from').toBeUndefined();
      expect(await fresh.evaluate(() => document.referrer), 'no referrer in the new tab').toBe('');
      expect(await fresh.evaluate(() => window.opener === null), 'no opener in the new tab').toBe(true);
      await fresh.close();
      // What the page asks for.
      await spyOpen(page);
      await proof(page).click();
      await expectLink(page, 2, 'after the click');
      const calls = await opened(page);
      expect(calls.length, 'window.open once').toBe(1);
      expect(calls[0]![0], 'with the fresh address').toMatch(address(2));
      expect(calls[0]![1], 'in a new tab').toBe('_blank');
      expect(features(calls[0]!), 'features').toEqual(expect.arrayContaining(['noopener', 'noreferrer']));
      expect(req!.of('proof').length, 'one proof link call per click').toBe(2);
      await expect(page, 'the page itself stays').toHaveURL(new RegExp(`${f.path}$`));
    });
  }
});

// ================================================================ AC-2
test.describe('NH-438 the signed address goes after 5 minutes', () => {
  for (const f of FRAMES) {
    test(`AC-2 ${f.frame}: the fallback line and its address are still there 4:59 after the click and gone at 5:00; a second click inside the 5 minutes shows the new address and the 5 minutes run from that click`, async ({ page, signIn, cognito, modules, setup, users, pause, req }) => {
      test.setTimeout(120_000);
      const s: S = { page, signIn, cognito, modules, setup, users, pause, req };
      world(s);
      await page.clock.install();
      await enter(s, f.who);
      await openRequest(page, f.path);
      await spyOpen(page);
      const first = await clickProof(page, 1);
      await stopAt(page, first.from + 5 * MINUTE - SECOND);
      await expectLink(page, 1, '4:59 after the click');
      await stopAt(page, first.to + 5 * MINUTE);
      await expectNoLink(page, '5:00 after the click');
      await expect(failure(page), 'the time running out is not a failure').toHaveCount(0);
      await expect(proof(page), 'the Proof link itself stays').toBeVisible();

      await page.clock.resume();
      const second = await clickProof(page, 2);
      await stopAt(page, second.from + 3 * MINUTE);
      await expectLink(page, 2, '3:00 after the second click');
      await page.clock.resume();
      const third = await clickProof(page, 3);
      await stopAt(page, second.to + 5 * MINUTE + 30 * SECOND);
      await expectLink(page, 3, 'past the second click\'s 5 minutes: the third click\'s address stays');
      await stopAt(page, third.from + 5 * MINUTE - SECOND);
      await expectLink(page, 3, '4:59 after the third click');
      await stopAt(page, third.to + 5 * MINUTE);
      await expectNoLink(page, '5:00 after the third click');
      expect((await opened(page)).length, 'one new tab per click, none from the clock').toBe(3);
    });
  }

  test('AC-2 HR page: a failed click between two good ones does not shorten the last one\'s 5 minutes', async ({ page, signIn, cognito, modules, setup, users, pause, req }) => {
    test.setTimeout(120_000);
    const s: S = { page, signIn, cognito, modules, setup, users, pause, req };
    world(s);
    await page.clock.install();
    await enter(s, HR);
    await openRequest(page, HR_PATH);
    await spyOpen(page);
    const gate = await gateProof(page);
    const first = await clickProof(page, 1);
    await stopAt(page, first.from + 2 * MINUTE);
    await page.clock.resume();
    gate.next.push(500);
    await proof(page).click();
    await expectFailure(page, 'the second click');
    await expectNoLink(page, 'the second click');
    const third = await clickProof(page, 2);
    await stopAt(page, first.to + 5 * MINUTE + 30 * SECOND);
    await expectLink(page, 2, 'past the first click\'s 5 minutes');
    await stopAt(page, third.to + 5 * MINUTE);
    await expectNoLink(page, '5:00 after the last click');
  });
});

// ================================================================ AC-3
test.describe('NH-438 leaving the page', () => {
  for (const f of FRAMES) {
    test(`AC-3 ${f.frame}: leaving to ${f.away} by the menu and coming back, with no page load, shows no old address and no failure line`, async ({ page, signIn, cognito, modules, setup, users, pause, req }) => {
      test.setTimeout(120_000);
      const s: S = { page, signIn, cognito, modules, setup, users, pause, req };
      world(s);
      await enter(s, f.who);
      await openRequest(page, f.path);
      await spyOpen(page);
      const gate = await gateProof(page);
      /** Out by the menu and back by the browser's Back, inside the app: a page load would clear anything the app kept. */
      const outAndBack = async (what: string) => {
        await openNav(page);
        await navItems(page).filter({ hasText: new RegExp(`^\\s*${f.away}\\s*$`) }).first().click();
        await expect(page).toHaveURL(f.awayUrl);
        await expect(card(page).getByRole('link', { name: FILE, exact: true }), `${what}: the request page is left`).toHaveCount(0);
        await expectNoLink(page, `${what}, on ${f.away}`);
        await expect(main(page).getByText(W.failed), `${what}, on ${f.away}: no failure line`).toHaveCount(0);
        await closeNav(page);
        await page.goBack();
        await expect(page).toHaveURL(new RegExp(`${f.path}$`));
        await expect(title(page)).toBeVisible();
        await page.waitForTimeout(300);
        expect(await page.evaluate(() => Array.isArray((window as any).__opened)), 'no page load on the way').toBe(true);
        await expectNoLink(page, `${what}, back again`);
        await expect(main(page).getByText(W.failed), `${what}, back again: no failure line`).toHaveCount(0);
      };
      await proof(page).click();
      await expectLink(page, 1, 'before leaving');
      await outAndBack('with an address showing');
      gate.next.push(500);
      await proof(page).click();
      await expectFailure(page, 'before leaving');
      await outAndBack('with the failure line showing');
      expect(gate.asked(), 'coming back asks for no proof link by itself').toBe(2);
      expect((await opened(page)).length, 'and opens no tab').toBe(1);
    });
  }
});

// ================================================================ AC-4
test.describe('NH-438 a proof that cannot be opened says so', () => {
  for (const f of FRAMES) {
    test(`AC-4 ${f.frame}: 500, 403, 404 and no answer each show "${W.failed}" with no fallback link and no new tab; the next click takes the line away at once, and when it succeeds the tab opens and the line stays away; Approve still works beside the line`, async ({ page, signIn, cognito, modules, setup, users, pause, req }) => {
      test.setTimeout(120_000);
      const s: S = { page, signIn, cognito, modules, setup, users, pause, req };
      world(s);
      await enter(s, f.who);
      await openRequest(page, f.path);
      await expect(main(page).getByText(W.failed), 'no failure line on load').toHaveCount(0);
      await spyOpen(page);
      const gate = await gateProof(page);
      let good = 0;
      for (const bad of [500, 403, 404, 'abort'] as const) {
        const label = bad === 'abort' ? 'no answer' : String(bad);
        gate.next.push(bad);
        await proof(page).click();
        await expectFailure(page, label);
        await expectNoLink(page, label);
        expect((await opened(page)).length, `${label}: no new tab`).toBe(good);
        await expect(title(page), `${label}: the request stays on screen`).toBeVisible();
        // The next click: held first, so the line has to go on the click and not only on the answer.
        gate.next.push('hold');
        const asked = gate.asked();
        await proof(page).click();
        await expect.poll(() => gate.asked(), { message: `${label}: the next click asks again` }).toBe(asked + 1);
        await expect(main(page).getByText(W.failed), `${label}: the next click takes the line away`).toHaveCount(0);
        gate.release();
        good += 1;
        await expectLink(page, good, `${label}: the next click succeeds`);
        expect((await opened(page)).length, `${label}: and opens the tab`).toBe(good);
        expect((await opened(page)).at(-1)![0], `${label}: with the fresh address`).toMatch(address(good));
        await expect(main(page).getByText(W.failed), `${label}: and no failure line`).toHaveCount(0);
      }
      gate.next.push(500);
      await proof(page).click();
      await expectFailure(page, 'before Approve');
      await btn(page, 'Approve').click();
      await typePassword(page, 'hr'); // NH-558
      await expect(card(page), 'Approve works beside the line').toContainText('Approved');
      expect(req!.of('decide').map((c) => c.body), 'the same call as before').toEqual([{ decision: 'approve', version: 4 }]);
    });
  }

  test('AC-4 HR page: Decline still works beside the failure line, with its reason', async ({ page, signIn, cognito, modules, setup, users, pause, req }) => {
    const s: S = { page, signIn, cognito, modules, setup, users, pause, req };
    world(s);
    await enter(s, HR);
    await openRequest(page, HR_PATH);
    const gate = await gateProof(page);
    await card(page).getByRole('textbox', { name: W.reasonBox }).fill('The letter is for another account.');
    gate.next.push(500);
    await proof(page).click();
    await expectFailure(page, 'before Decline');
    await expect(card(page).getByRole('textbox', { name: W.reasonBox }), 'the reason is kept').toHaveValue('The letter is for another account.');
    await btn(page, 'Decline').click();
    await expect(card(page)).toContainText('Declined');
    expect(req!.of('decide').map((c) => c.body)).toEqual([{ decision: 'decline', reason: 'The letter is for another account.', version: 4 }]);
  });
});

// ================================================================ AC-5
test.describe('NH-438 on the screen', () => {
  for (const f of FRAMES) {
    test(`AC-5 ${f.frame}: the heading, Proof, the failure line and the fallback line are visible, not cut off, not under the top bar, with no sideways scroll, and axe finds nothing serious (390 wide, and 1280)`, async ({ page, signIn, cognito, modules, setup, users, pause, req }) => {
      test.setTimeout(120_000);
      const s: S = { page, signIn, cognito, modules, setup, users, pause, req };
      world(s);
      await enter(s, f.who);
      await openRequest(page, f.path);
      await spyOpen(page);
      const gate = await gateProof(page);
      const width = page.viewportSize()!.width;
      const good = async (where: string, parts: Array<[string, Locator]>) => {
        for (const [what, el] of parts) {
          // As a person scrolls to it: the middle of the screen when the page can, so only a part that cannot get clear of the bar fails.
          await el.evaluate((n) => n.scrollIntoView({ block: 'center' }));
          await inReach(page, el, `${where}: ${what}`);
        }
        // A phone widens its own page to fit something too wide, so the page's width is checked as well as its scroll.
        const w = await page.evaluate(() => ({ inner: window.innerWidth, over: document.documentElement.scrollWidth - document.documentElement.clientWidth }));
        expect(w.inner, `${where}: the page is ${width} wide`).toBeLessThanOrEqual(width + 1);
        expect(w.over, `${where}: no sideways scroll`).toBeLessThanOrEqual(1);
        const results = await new AxeBuilder({ page }).include('main').analyze();
        expect(results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`), `${where}: axe`).toEqual([]);
      };
      await proof(page).click();
      await expectLink(page, 1, 'after a good click');
      await good('with the fallback line', [['heading', title(page)], ['Proof', proof(page)], ['fallback line', fallback(page)], ['Open the file', fileLink(page)]]);
      gate.next.push(500);
      await proof(page).click();
      await expectFailure(page, 'after a failed click');
      await good('with the failure line', [['heading', title(page)], ['Proof', proof(page)], ['failure line', failure(page)]]);
    });
  }
});

// ================================================================ AC-6
test.describe('NH-438 nothing else changes', () => {
  test('AC-6 Who gets in stays as it was: the owner reaches the same page, with the same failure line, at /admin/requests/{person}/{request} and is sent away from HR\'s address; HR reaches HR\'s address and is sent away from the owner\'s; an employee from both, with no request read', async ({ page, signIn, cognito, modules, setup, users, pause, req }) => {
    test.setTimeout(180_000);
    const s: S = { page, signIn, cognito, modules, setup, users, pause, req };
    world(s);
    const gate = await gateProof(page);
    for (const [who, mine, other] of [[OWNER, OWNER_PATH, HR_PATH], [HR, HR_PATH, OWNER_PATH]] as Array<[Who, string, string]>) {
      await enter(s, who);
      await page.goto(other);
      await expect(page, `${who.givenName}: sent away from ${other}`).toHaveURL(who.lands);
      await openRequest(page, mine);
      await expect(btn(page, 'Approve'), `${who.givenName}: can decide`).toBeVisible();
      await expect(btn(page, 'Decline')).toBeVisible();
      gate.next.push(500);
      await proof(page).click();
      await expectFailure(page, `${who.givenName} at ${mine}`);
      await forgetSignIn(page);
    }
    await enter(s, EMPLOYEE);
    const before = req!.calls.length;
    for (const path of [HR_PATH, OWNER_PATH]) {
      await page.goto(path);
      await expect(page, `an employee: sent away from ${path}`).toHaveURL(EMPLOYEE.lands);
    }
    await page.waitForTimeout(400);
    expect(req!.calls.length, 'an employee: no request call').toBe(before);
  });
});
