import { execFileSync } from 'node:child_process';
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import type { CognitoFake, FakeAccount } from './support/cognito-fake';
import { DocumentsFake, storedEmployee as screenPerson, type FakePerson } from './support/documents-fake';
import { FAKE, ON_DEV, expect, test as base, type SignInPage } from './support/fixtures';
import { ModulesFake } from './support/mod-02/modules-fake';
import { PauseFake } from './support/nh-395-page/world';
import { CHECK_HOST, Asked, PersonCheckFake, REFUSE, SENT, SITE_KEY, SignUpFake, W, created, expectFieldError, notSeen, openDoor, pathOf, type Answer, type SignUpCall } from './support/nh-396-page/world';
import { MAIL, REPO, TEST_PASS, after, at, awsCalls, confirm, form as serverForm, later, newCards, start as serverStart, started, type World } from './support/nh-396/world';
import { NONE, SetUpFake, W as SETUP } from './support/nh-397-page/world';
import { RegistrationFake, threePartners } from './support/onb-03/registration-fake';
import { InviteFake as LinkFake, newToken } from './support/onb-17/invite-fake';
import { InviteFake as ResendFake } from './support/onb-18/invite-fake';
import { forgetSignIn } from './support/sign-in-again';
import { openSheet } from './support/site-16/links';

/**
 * NH-396 (MT-10) step C, lock nh-396-page: the self sign-up screens. Spec: onboarding-cards/specs/NH-396.md step C, AC-C1 to
 * AC-C9; words section 7 as Iggie approved them on 28 Dec 2026; screens section 9 (design system PR 84). What the tests fix beyond the
 * spec's words (the two settings' names, the person check, 409 ADDRESS_IN_USE): cards/nh-396-page.md, T-396C.x.
 *
 * Every screen test runs at 1280 and 390 against stand-ins (support/nh-396-page/world.ts and the ones earlier cards made). Tests
 * marked "once" run a script or a handler and run at 1280 only. No dev test: step A's AC-A17 proves the real routes, and a
 * company made on dev could not be removed (D-396.22). Nothing here calls Cloudflare, AWS, Bedrock or any paid AI.
 */
type Fixtures = {
  origin: string; api: SignUpFake; check: PersonCheckFake; asked: Asked; links: LinkFake; pause: PauseFake; setup: SetUpFake;
  modules: ModulesFake; people: RegistrationFake; docs: DocumentsFake; resend: ResendFake; door: { door: number; key: number } | null; open: boolean; siteKey: string;
};
const test = base.extend<Fixtures>({
  /** The door: open for every test but those that say otherwise. */
  open: [true, { option: true }],
  /** The person check's key; '' as on pepla-dev. */
  siteKey: [SITE_KEY, { option: true }],
  origin: async ({ baseURL }, use) => { await use(new URL(baseURL!).origin); },
  asked: [async ({ context }, use) => { const a = new Asked(); a.track(context); await use(a); }, { auto: true }],
  door: [async ({ context, origin, open, siteKey }, use) => { await use(open ? await openDoor(context, origin, siteKey) : null); }, { auto: true }],
  api: [async ({ context, origin }, use) => { const f = new SignUpFake(origin); await f.install(context); await use(f); }, { auto: true }],
  check: [async ({ context }, use) => { const f = new PersonCheckFake(); await f.install(context); await use(f); }, { auto: true }],
  links: async ({ context, origin, cognito }, use) => { const f = new LinkFake(origin, cognito); await f.install(context); await use(f); },
  people: [async ({ context, origin }, use) => { const f = new RegistrationFake(origin); f.partners = threePartners(FAKE.hr.email); await f.install(context); await use(f); }, { auto: true }],
  docs: async ({ context, origin }, use) => { const f = new DocumentsFake(origin); await f.install(context); await use(f); },
  resend: async ({ context, origin, docs }, use) => { void docs; const f = new ResendFake(origin); await f.install(context); await use(f); },
  modules: async ({ context, cognito }, use) => { const f = new ModulesFake((e) => cognito!.subOf(e)); await f.install(context); await use(f); },
  setup: async ({ context, cognito, origin }, use) => { const f = new SetUpFake(origin, (e) => cognito!.subOf(e)); await f.install(context); await use(f); },
  pause: async ({ page, cognito }, use) => { const f = new PauseFake((e) => cognito!.subOf(e)); await f.install(page); await use(f); },
});
test.beforeEach(() => test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the stand-ins.'));
test.use({ actionTimeout: 15_000 });
const once = (): void => test.skip(test.info().project.name !== 'desktop-1280', 'Runs once, at 1280: it runs a script or a handler.');
const phoneOnly = (): void => test.skip(test.info().project.name !== 'phone-390', 'Phone only: the desktop screens are judged by the other tests.');

// ---------------------------------------------------------------- the person signing up (invented)
const PATH = '/get-started';
const ME = { companyName: 'Marula Freight (Pty) Ltd', country: 'Zambia', code: 'ZM', name: 'Naledi Khumalo', email: 'naledi@marula-freight.example' };
type Who = typeof ME;
const PASSWORD = 'winter-Protea-2026';
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const clean = (s: string) => s.replace(/\s+/g, ' ').trim();

// ---------------------------------------------------------------- the screens, found by their words
const formOf = (p: Page) => p.getByRole('form', { name: W.heading, exact: true });
const codeForm = (p: Page) => p.getByRole('form', { name: W.codeHeading, exact: true });
const f = {
  company: (p: Page) => formOf(p).getByLabel(W.company, { exact: true }),
  country: (p: Page) => formOf(p).getByLabel(W.country, { exact: true }),
  name: (p: Page) => formOf(p).getByLabel(W.name, { exact: true }),
  email: (p: Page) => formOf(p).getByLabel(W.email, { exact: true }),
  tick: (p: Page) => formOf(p).getByRole('checkbox'),
  send: (p: Page) => formOf(p).getByRole('button', { name: W.send, exact: true }),
  code: (p: Page) => codeForm(p).getByLabel(W.code, { exact: true }),
  create: (p: Page) => codeForm(p).getByRole('button', { name: W.create, exact: true }),
  resend: (p: Page) => p.getByRole('button', { name: new RegExp(`^${W.resend}`) }),
  different: (p: Page) => p.getByRole('link', { name: W.different, exact: true }).or(p.getByRole('button', { name: W.different, exact: true })),
  slot: (p: Page) => p.getByRole('group', { name: 'Person check' }),
  widget: (p: Page) => p.locator('[data-person-check-widget]'),
};
const h1 = (p: Page) => p.getByRole('heading', { level: 1 });
/**
 * A message for the whole form: an alert above its first field (kit: a danger section message at the top).
 * Child lock nh-396-page.1: the message of the case before may carry the same words and leave the page while it is read,
 * so one reading (one message, visible, its words, above the first field) is judged at once and read again until it holds.
 */
async function expectTopMessage(p: Page, scope: Locator, text: string, what: string): Promise<void> {
  await expect(scope.locator('[aria-busy="true"]'), `${what}: the answer is in`).toHaveCount(0);
  await p.evaluate(() => new Promise<void>((go) => requestAnimationFrame(() => requestAnimationFrame(() => go()))));
  const quick = expect.configure({ timeout: 2_000 });
  await expect(async () => {
    const m = scope.getByRole('alert').filter({ hasText: text });
    await quick(scope.locator('[aria-busy="true"]'), `${what}: the answer is in`).toHaveCount(0);
    await quick(m, `${what}: "${text}" is said once, as an alert`).toHaveCount(1);
    await quick(m, what).toBeVisible();
    const read = await m.evaluate((n) => {
      const first = n.closest('form')!.querySelector('input:not([type="hidden"])')!;
      return { words: (n as HTMLElement).innerText.replace(/\s+/g, ' ').trim(), above: !!(n.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING) };
    });
    quick(read.words, `${what}: these words and no others`).toBe(text);
    quick(read.above, `${what}: above the first field`).toBe(true);
  }, what).toPass({ timeout: 15_000 });
}
/** Every error and message on the page now (the fields' own and the form's). */
const said = (p: Page) => p.locator('[role="alert"], .pp-field__error').evaluateAll((ns) => ns.filter((n) => !n.parentElement!.closest('[role="alert"], .pp-field__error')).map((n) => (n as HTMLElement).innerText.replace(/\s+/g, ' ').trim()).filter(Boolean));

async function openForm(p: Page): Promise<void> {
  await p.goto(PATH);
  await expect(h1(p)).toHaveText(W.heading, { timeout: 30_000 });
}
async function fill(p: Page, who: Who = ME): Promise<void> {
  await f.company(p).fill(who.companyName);
  await f.country(p).selectOption({ label: who.country });
  await f.name(p).fill(who.name);
  await f.email(p).fill(who.email);
  await f.tick(p).check();
}
/** The person check has answered: the widget's own hidden field holds it. */
async function solved(p: Page): Promise<void> {
  await expect(f.widget(p), 'the person check is drawn').toHaveCount(1, { timeout: 15_000 });
  await expect(f.widget(p).locator('input')).toHaveValue(/^person-/);
}
async function toCode(p: Page, who: Who = ME): Promise<void> {
  await openForm(p);
  await fill(p, who);
  await solved(p);
  await f.send(p).click();
  await expect(h1(p)).toHaveText(W.codeHeading);
}
async function tryCode(p: Page, code = '482913'): Promise<void> {
  await f.code(p).fill(code);
  await f.create(p).click();
}
const answers = async (p: Page) => ({
  companyName: await f.company(p).inputValue(), country: await f.country(p).evaluate((s) => (s as HTMLSelectElement).selectedOptions[0]?.label ?? ''),
  name: await f.name(p).inputValue(), email: await f.email(p).inputValue(), terms: await f.tick(p).isChecked(),
});
const kept = (who: Who = ME) => ({ companyName: who.companyName, country: who.country, name: who.name, email: who.email, terms: true });
/** A start holds exactly the six keys with the person's answers and a check answer, and nothing that says who is signed in. */
function expectStart(c: SignUpCall | undefined, who: Who = ME): void {
  expect(Object.keys(c?.body ?? {}).sort(), 'exactly six keys').toEqual(['check', 'companyName', 'country', 'email', 'name', 'terms']);
  const { check, ...rest } = c!.body!;
  expect(rest).toEqual({ companyName: who.companyName, country: who.code, name: who.name, email: who.email, terms: true });
  expect(String(check), 'the person check\'s own answer').toMatch(/^person-/);
  expect([c!.authorization, c!.search], 'no sign-in token, nothing in the address').toEqual([null, '']);
}
const settle = (p: Page, ms = 700) => p.waitForTimeout(ms);
/** Every check answer a start carried was a new one. */
const checksUsed = (api: SignUpFake) => api.starts().map((c) => String(c.body?.['check']));

// ================================================================ AC-C1
const SITE = ['/', '/Home', '/product/recruitment', '/product/onboarding', '/product/compliance', '/product/leave', '/trust', '/platform'];
/** Where each "Get started" on the page leads, the phone's menu included. */
async function startLinks(p: Page, phone: boolean): Promise<Array<string | null>> {
  if (phone) await openSheet(p);
  const out = await p.locator('a').evaluateAll((ns) => ns.filter((n) => (n.textContent ?? '').replace(/\s+/g, ' ').trim() === 'Get started').map((n) => n.getAttribute('href')));
  if (phone) await p.keyboard.press('Escape');
  return out;
}

test.describe('NH-396 step C: Get started on the public site', () => {
  test('AC-C1 Door open: every "Get started" on each public page leads to /get-started, and pressing one opens the form', async ({ page, door, api, isMobile }) => {
    test.setTimeout(240_000);
    const phone = isMobile || (page.viewportSize()?.width ?? 1280) < 768;
    for (const path of SITE) {
      await page.goto(path);
      await expect(page.locator('footer')).toBeAttached({ timeout: 30_000 });
      await expect.poll(async () => (await startLinks(page, phone)).filter((h) => h !== PATH), { message: `${path}: no "Get started" leads anywhere else`, timeout: 15_000 }).toEqual([]);
      expect((await startLinks(page, phone)).length, `${path}: the header or menu, the closing band and the footer each have one`).toBeGreaterThanOrEqual(3);
    }
    expect(door!.door, 'the setting selfSignUp: false was found in the app and switched on (cards/nh-396-page.md T-396C.1)').toBeGreaterThan(0);
    await page.goto('/product/leave');
    await page.locator('main').getByRole('link', { name: 'Get started', exact: true }).first().click();
    await expect(page).toHaveURL(new RegExp(`${PATH}$`));
    await expect(h1(page)).toHaveText(W.heading);
    await expect(page).toHaveTitle(/Naleko People/);
    expect(api.calls, 'opening the form asks the server nothing').toEqual([]);
  });

  test.describe('door shut', () => {
    test.use({ open: false });
    test('AC-C1 Door shut (as committed): every "Get started" stays #get-started, /get-started is the not-found page, and nothing is asked of the sign-up routes or the person check', async ({ page, api, check, isMobile }) => {
      test.setTimeout(240_000);
      const phone = isMobile || (page.viewportSize()?.width ?? 1280) < 768;
      for (const path of SITE) {
        await page.goto(path);
        await expect(page.locator('footer')).toBeAttached({ timeout: 30_000 });
        const got = await startLinks(page, phone);
        expect([...new Set(got)], `${path}: "Get started" stays a place on the page`).toEqual(['#get-started']);
      }
      const view = async (path: string) => { await page.goto(path); await expect(h1(page)).toBeVisible({ timeout: 30_000 }); return { h1: clean(await h1(page).innerText()), main: clean(await page.locator('main').first().innerText()), title: await page.title() }; };
      const missing = await view('/nh-396-no-such-page');
      expect(await view(PATH), '/get-started is the not-found page').toEqual(missing);
      expect(new URL(page.url()).pathname, 'and stays where it is').toBe(PATH);
      await expect(page.locator('form')).toHaveCount(0);
      expect([api.calls.length, check.asked.length], 'nothing was asked').toEqual([0, 0]);
    });
  });

  test('AC-C1 The door is shut in the committed settings and open on pepla-dev, and pepla-dev gets every setting the app has (once)', () => {
    once();
    const committed = settingsOf(readFileSync(join(REPO, 'pepla-web', 'src', 'environments', 'environment.ts'), 'utf8'));
    expect(committed['selfSignUp'], 'committed: shut').toBe(false);
    const dir = mkdtempSync(join(tmpdir(), 'nh396-env-'));
    try {
      for (const d of ['bin', 'hr-portal/src/environments', 'pepla-web/src/environments', 'scripts/ci']) mkdirSync(join(dir, d), { recursive: true });
      cpSync(join(REPO, 'scripts', 'ci', 'dev-frontend-env.sh'), join(dir, 'scripts', 'ci', 'dev-frontend-env.sh'));
      // A stand-in for the aws command: the dev account's number, and one made-up value for every other question.
      writeFileSync(join(dir, 'bin', 'aws'), '#!/bin/sh\ncase "$*" in *get-caller-identity*) echo 424556617428;; *get-apis*) echo https://made-up.example.invalid;; *) echo made-up;; esac\n');
      chmodSync(join(dir, 'bin', 'aws'), 0o755);
      execFileSync('bash', ['scripts/ci/dev-frontend-env.sh'], { cwd: dir, env: { PATH: `${join(dir, 'bin')}:${process.env['PATH']}` }, stdio: 'pipe' });
      const dev = settingsOf(readFileSync(join(dir, 'pepla-web', 'src', 'environments', 'environment.ts'), 'utf8'));
      expect(dev['selfSignUp'], 'pepla-dev: open').toBe(true);
      expect(Object.keys(dev).sort(), 'the same settings as the committed file (one missing stops the dev build)').toEqual(Object.keys(committed).sort());
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
/** The settings object of an environment.ts (it is a plain object with no imports). */
function settingsOf(ts: string): Record<string, unknown> {
  const body = /export const environment\s*(?::[^=]+)?=\s*(\{[\s\S]*\})\s*(?:as const)?\s*;?\s*$/.exec(ts.trim())?.[1];
  expect(body, 'environment.ts holds one settings object').toBeTruthy();
  return new Function(`return (${body});`)() as Record<string, unknown>;
}

// ================================================================ AC-C2
test.describe('NH-396 step C: the form', () => {
  test('AC-C2 The words, the three countries, the tick (empty) and the person check between the tick and the button; "terms" and "privacy notice" are links that change nothing; opening the page sends nothing', async ({ page, api, door }) => {
    await openForm(page);
    expect(door!.key, 'the setting turnstileSiteKey: \'\' was found and given a made-up key (cards/nh-396-page.md T-396C.2)').toBeGreaterThan(0);
    await expect(page.getByText(W.lead, { exact: true })).toBeVisible();
    await expect(h1(page), 'one heading').toHaveCount(1);
    for (const x of [f.company, f.country, f.name, f.email, f.tick, f.send]) await expect(x(page)).toBeVisible();
    expect(await f.country(page).locator('option:not([disabled])').allInnerTexts()).toEqual(W.countries);
    await expect(f.email(page)).toHaveAccessibleDescription(new RegExp(esc(W.emailHelp)));
    await expect(f.email(page)).toHaveAttribute('type', 'email');
    await expect(f.tick(page), 'nobody is ticked in for').not.toBeChecked();
    await expect(f.tick(page)).toHaveAccessibleName(W.tick);
    await expect(page.getByText('Work email')).toHaveCount(0);
    await solved(page);
    await expect(f.slot(page).locator('[data-person-check-widget]'), 'the widget sits in the group named "Person check", with the app\'s key').toHaveAttribute('data-person-check-widget', SITE_KEY);
    const order = await formOf(page).evaluate((form) => {
      const all = [...form.querySelectorAll('input:not([type="hidden"]),select,[data-person-check-widget],button[type="submit"]')];
      return all.map((n) => n.matches('[data-person-check-widget]') ? 'check' : n.matches('select') ? 'country' : n.matches('button') ? 'button' : (n as HTMLInputElement).type === 'checkbox' ? 'tick' : (n as HTMLInputElement).type);
    });
    expect(order, 'top to bottom').toEqual(['text', 'country', 'text', 'email', 'tick', 'check', 'button']);
    // The two links: no page exists for either yet (Q-396.6), so a press may do nothing, but never tick, untick, lose answers or open a not-found page.
    await f.company(page).fill(ME.companyName);
    await f.name(page).fill(ME.name);
    for (const ticked of [false, true]) {
      if (ticked) await f.tick(page).check();
      for (const words of ['terms', 'privacy notice']) {
        const link = formOf(page).getByRole('link', { name: words, exact: true });
        await expect(link, `"${words}" is a link`).toBeVisible();
        const other = page.context().waitForEvent('page', { timeout: 1_200 }).catch(() => null);
        await link.click({ force: true });
        const tab = await other;
        if (tab) { await tab.waitForLoadState(); await expect(tab.locator('form, h1').first()).toBeVisible(); expect(await tab.getByRole('heading', { level: 1 }).innerText(), `"${words}" opens a real page`).not.toMatch(/not found|does not exist|can't find/i); await tab.close(); }
        expect(pathOf(page), `"${words}" keeps the person on the form`).toBe(PATH);
        expect(await f.tick(page).isChecked(), `"${words}" does not change the tick`).toBe(ticked);
        expect([await f.company(page).inputValue(), await f.name(page).inputValue()], `"${words}" keeps the answers`).toEqual([ME.companyName, ME.name]);
      }
    }
    expect(api.calls, 'nothing sent').toEqual([]);
  });

  test('AC-C2 Pressing with nothing typed says all four errors, each at its own field, and sends nothing; a bad address and a one-word name are refused; putting each right clears it and one start goes', async ({ page, api }) => {
    await openForm(page);
    await solved(page);
    await f.send(page).click();
    await expectFieldError(f.company(page), W.errCompany, 'company');
    await expectFieldError(f.name(page), W.errName, 'name');
    await expectFieldError(f.email(page), W.errEmail, 'email');
    await expectFieldError(f.tick(page), W.errTick, 'tick');
    await expect.poll(async () => (await said(page)).sort(), 'the four errors and no other message').toEqual([W.errCompany, W.errName, W.errEmail, W.errTick].sort());
    await expect(f.email(page), 'the help line stays').toHaveAccessibleDescription(new RegExp(esc(W.emailHelp)));
    await fill(page);
    for (const bad of ['naledi', 'naledi@', 'naledi@marula', '   ']) {
      await f.email(page).fill(bad);
      await f.send(page).click();
      await expectFieldError(f.email(page), W.errEmail, `"${bad}"`);
      await expect.poll(() => said(page), `"${bad}": only the email is wrong`).toEqual([W.errEmail]);
    }
    await f.email(page).fill(ME.email);
    await f.company(page).fill('   ');
    await f.send(page).click();
    await expectFieldError(f.company(page), W.errCompany, 'spaces only');
    await f.company(page).fill(ME.companyName);
    expect(api.calls, 'nothing was sent while a field was wrong').toEqual([]);
    // One word: the page may refuse it itself or pass on the server's refusal; the person reads the same thing.
    api.nextStart.push(REFUSE.field('name'));
    await f.name(page).fill('Naledi');
    await f.send(page).click();
    await expectFieldError(f.name(page), W.errName, 'one word');
    api.nextStart.length = 0;
    const before = api.starts().length;
    await f.name(page).fill(ME.name);
    await solved(page);
    await f.send(page).click();
    await expect(h1(page)).toHaveText(W.codeHeading);
    expect(api.starts().length - before, 'one start').toBe(1);
    expectStart(api.starts().at(-1));
  });

  test('AC-C2 The server\'s own refusals of a field, and a company name that is not allowed (W-396.C1), are said at that field with the answers kept, and sending again works', async ({ page, api }) => {
    await openForm(page);
    await fill(page);
    const cases: Array<[Answer, (p: Page) => Locator, string]> = [
      [REFUSE.field('companyName'), f.company, W.errCompany], [REFUSE.field('name'), f.name, W.errName], [REFUSE.field('email'), f.email, W.errEmail],
      [REFUSE.field('terms'), f.tick, W.errTick], [REFUSE.reserved, f.company, W.reserved],
    ];
    for (const [answer, field, words] of cases) {
      api.nextStart.push(answer);
      const n = api.starts().length;
      await solved(page);
      await f.send(page).click();
      await expectFieldError(field(page), words, words);
      await expect.poll(() => said(page), `${words}: alone`).toEqual([words]);
      expect(await answers(page), `${words}: the answers are kept`).toEqual(kept());
      await settle(page, 300);
      expect(api.starts().length - n, `${words}: one press, one start`).toBe(1);
    }
    await f.company(page).fill('Marula Haulage');
    await solved(page);
    await f.send(page).click();
    await expect(h1(page)).toHaveText(W.codeHeading);
    expectStart(api.starts().at(-1), { ...ME, companyName: 'Marula Haulage' });
    expect(new Set(checksUsed(api)).size, 'every start carried a new check answer').toBe(api.starts().length);
  });

  test('AC-C2 One start for a double press, with exactly the six keys, for each country; the button is busy meanwhile; the address never goes into the page\'s own address', async ({ page, api }) => {
    test.setTimeout(120_000);
    for (const [country, code] of [['South Africa', 'ZA'], ['Zimbabwe', 'ZW'], ['Zambia', 'ZM']] as const) {
      const n = api.starts().length;
      await openForm(page);
      await fill(page, { ...ME, country });
      await solved(page);
      api.hold = true;
      await f.send(page).dblclick();
      await expect.poll(() => api.starts().length - n).toBe(1);
      await f.send(page).click({ force: true, timeout: 2_000 }).catch(() => undefined);
      await settle(page, 400);
      expect(api.starts().length - n, `${country}: one start however often it is pressed`).toBe(1);
      expect((await f.send(page).getAttribute('aria-busy')) === 'true' || (await f.send(page).isDisabled()), 'the button shows it is working').toBe(true);
      api.release();
      await expect(h1(page)).toHaveText(W.codeHeading);
      expectStart(api.starts().at(-1), { ...ME, country, code });
      expect(page.url(), 'the address bar holds no email').not.toContain('marula-freight');
    }
    expect(api.confirms(), 'the code screen sends nothing by itself').toEqual([]);
  });

  test('AC-C2 The code screen is word for word the same for an address that has an account and one that does not, and a code in dev\'s answer is never shown or filled in', async ({ page, api }) => {
    const seen: string[] = [];
    const extra: Answer[] = [SENT, { status: 202, body: { status: 'sent', code: '739164' } }];
    const people = ['naledi@marula-freight.example', 'sipho@baobab-trading.example'];
    for (let i = 0; i < 2; i++) {
      api.nextStart.push(extra[i]!);
      await toCode(page, { ...ME, email: people[i]! });
      await expect(page.getByText(W.codeLead(people[i]!), { exact: true }), 'W-396.9').toBeVisible();
      for (const x of [f.code, f.create, f.different]) await expect(x(page)).toBeVisible();
      await expect(f.resend(page)).toBeVisible();
      await settle(page, 400); // a code filled in a moment later counts too
      await expect(f.code(page), 'the person types the code').toHaveValue('');
      expect(await said(page), 'no message').toEqual([]);
      seen.push(clean(await page.locator('body').innerText()).replaceAll(people[i]!, '{email}').replace(/\(\d+s\)/, '(s)'));
    }
    expect(seen[1], 'the same screen').toBe(seen[0]);
    expect(seen[1]).not.toContain('739164');
    expect(api.confirms(), 'no confirm was sent').toEqual([]);
  });
});

test.describe('NH-396 step C: with no person check key, as on pepla-dev', () => {
  test.use({ siteKey: '' });
  test('AC-C2 No key: no person check is drawn or asked for, and the start and a new code carry the word test-pass (T-396C.2)', async ({ page, api, check }) => {
    api.testMode = true;
    await page.clock.install();
    await openForm(page);
    await fill(page);
    await page.clock.runFor(1_000);
    await expect(f.widget(page), 'no person check on the form').toHaveCount(0);
    await f.send(page).click();
    await expect(h1(page)).toHaveText(W.codeHeading);
    await page.clock.runFor(31_000);
    await f.resend(page).click();
    await expect.poll(async () => { await page.clock.runFor(300); return api.starts().length; }, { message: 'a new code' }).toBe(2);
    expect(checksUsed(api), 'the word pepla-dev\'s server takes').toEqual(['test-pass', 'test-pass']);
    await expect(f.widget(page)).toHaveCount(0);
    expect(check.asked, 'Cloudflare is not asked').toEqual([]);
  });
});

// ================================================================ AC-C3
test.describe('NH-396 step C: the code', () => {
  test('AC-C3 One confirm for each press, never by itself; a wrong code says the tries left, then locked, each at the Code field; an unfinished code sends nothing', async ({ page, api }) => {
    await toCode(page);
    for (const short of ['', '4829', 'abcdef']) {
      await f.code(page).fill(short);
      await f.create(page).click();
      await settle(page, 300);
      expect(api.confirms(), `"${short}" is not sent`).toEqual([]);
    }
    await expect(f.code(page)).toHaveAttribute('autocomplete', 'one-time-code');
    await expect(f.code(page)).toHaveAttribute('inputmode', 'numeric');
    await f.code(page).fill('');
    await f.code(page).pressSequentially('482913');
    await settle(page);
    expect(api.confirms(), 'typing the sixth number sends nothing').toEqual([]);
    api.hold = true;
    api.nextConfirm.push(REFUSE.wrong(4));
    await f.create(page).dblclick();
    await expect.poll(() => api.confirms().length).toBe(1);
    await settle(page, 400);
    api.release();
    await expectFieldError(f.code(page), W.wrong(4), 'first wrong code');
    expect(api.confirms().length, 'a double press sends one').toBe(1);
    expect(api.confirms()[0]!.body, 'exactly the address and the code').toEqual({ email: ME.email, code: '482913' });
    expect([api.confirms()[0]!.authorization, api.confirms()[0]!.search]).toEqual([null, '']);
    for (const left of [3, 2, 1]) {
      api.nextConfirm.push(REFUSE.wrong(left));
      await tryCode(page, `10000${left}`);
      await expectFieldError(f.code(page), W.wrong(left), `${left} left`);
      await expect.poll(() => said(page), 'only the newest message').toEqual([W.wrong(left)]);
    }
    api.nextConfirm.push(REFUSE.locked);
    await tryCode(page, '100009');
    await expectFieldError(f.code(page), W.locked, 'locked');
    await expect.poll(() => said(page)).toEqual([W.locked]);
    await expect(f.resend(page), 'a new code can still be asked for').toBeVisible();
    expect([api.confirms().length, api.starts().length], 'five presses, five confirms, and no new start').toEqual([5, 1]);
    await expect(page.getByText(W.codeLead(ME.email), { exact: true }), 'the screen stays').toBeVisible();
  });

  test('AC-C3 "Send a new code" waits 30 seconds after a code is sent, sends one start with the same answers and a new check, then waits again; an expired code says W-396.12 and a new code clears it', async ({ page, api }) => {
    await page.clock.install();
    await openForm(page);
    await fill(page);
    await page.clock.runFor(1_000);
    await solved(page);
    await f.send(page).click();
    await expect(h1(page)).toHaveText(W.codeHeading);
    await expect(f.resend(page)).toBeDisabled();
    await expect(f.resend(page), 'the seconds are on it, as on the reset page').toHaveAccessibleName(/^Send a new code \((30|29)s\)$/);
    await f.resend(page).click({ force: true, timeout: 1_000 }).catch(() => undefined);
    await page.clock.runFor(20_000);
    await expect(f.resend(page), 'still waiting after 20 seconds').toBeDisabled();
    expect(api.starts().length).toBe(1);
    api.nextConfirm.push(REFUSE.expired);
    await tryCode(page);
    await page.clock.runFor(100);
    await expectFieldError(f.code(page), W.expired, 'expired');
    await page.clock.runFor(11_000);
    await expect(f.resend(page)).toHaveAccessibleName(W.resend);
    await expect(f.resend(page), 'in use after 30 seconds').toBeEnabled();
    await f.resend(page).click();
    // The new check may be drawn when the button is pressed, or have been there already.
    await expect.poll(async () => { await page.clock.runFor(300); return api.starts().length; }, { message: 'one new start' }).toBe(2);
    expectStart(api.starts()[1]);
    expect(new Set(checksUsed(api)).size, 'with a new check answer (each works once)').toBe(2);
    await page.clock.runFor(500);
    await expect(f.resend(page), 'and waits again').toBeDisabled();
    await expect(page.getByText(W.expired), 'the old code\'s message is gone').toHaveCount(0);
    await page.clock.runFor(2_000);
    expect(api.starts().length, 'one press, one start').toBe(2);
    await expect(page.getByText(W.codeLead(ME.email), { exact: true })).toBeVisible();
    // The limits the server can answer a new code with.
    for (const [i, [answer, words]] of ([[REFUSE.tooMany, W.tooMany], [REFUSE.full, W.full], [REFUSE.check, W.check], [REFUSE.broken, W.failed]] as Array<[Answer, string]>).entries()) {
      await page.clock.runFor(31_000);
      api.nextStart.push(answer);
      await f.resend(page).click();
      await expect.poll(async () => { await page.clock.runFor(300); return api.starts().length; }, { message: `new code, ${words}: sent` }).toBe(3 + i);
      await page.clock.runFor(300);
      await expectTopMessage(page, codeForm(page), words, `new code: ${words}`);
      await page.clock.runFor(2_000);
      expect(api.starts().length, `new code, ${words}: not sent again by itself`).toBe(3 + i);
    }
  });

  test('AC-C3 "Use a different email" goes back to the form with every answer kept; the next start holds the new address and the code screen names it', async ({ page, api }) => {
    await toCode(page);
    api.nextConfirm.push(REFUSE.wrong(4));
    await tryCode(page);
    await expectFieldError(f.code(page), W.wrong(4), 'wrong');
    await f.different(page).click();
    await expect(h1(page)).toHaveText(W.heading);
    expect(await answers(page), 'kept').toEqual(kept());
    await expect.poll(() => said(page), 'no old message').toEqual([]);
    const other = { ...ME, email: 'naledi.k@marula-freight.example' };
    await f.email(page).fill(other.email);
    await solved(page);
    await f.send(page).click();
    await expect(page.getByText(W.codeLead(other.email), { exact: true })).toBeVisible();
    await expect(f.code(page), 'the old code is gone').toHaveValue('');
    await expect.poll(() => said(page), 'and so is its message').toEqual([]);
    expectStart(api.starts()[1], other);
    api.nextConfirm.push(REFUSE.wrong(4));
    await tryCode(page, '555666');
    await expect.poll(() => api.confirms().length).toBe(2);
    expect(api.confirms()[1]!.body, 'the confirm goes with the new address').toEqual({ email: other.email, code: '555666' });
  });
});

// ================================================================ AC-C4 and AC-C5
const NALEDI: FakeAccount = { email: ME.email, givenName: 'Naledi', familyName: 'Khumalo', groups: ['admin', 'hr_staff'] };
const THANDI: FakeAccount = { email: 'thandi.dube@umoya-water.example', givenName: 'Thandi', familyName: 'Dube', groups: ['admin', 'hr_staff'] };
type Home = { pause: PauseFake; setup: SetUpFake; modules: ModulesFake };
/** Company A is the one that signed itself up (limited when it says so); company B was made by Naleko. */
function companies(s: Home, limited: boolean): void {
  s.pause.answers.A = { name: ME.companyName, paused: false, ...(limited ? { limited: true } : {}) };
  s.pause.answers.B = { name: 'Umoya Water Co', paused: false };
  s.modules.answers.A = []; s.modules.answers.B = [];
  s.setup.facts = { A: { ...NONE }, B: { ...NONE } };
  for (const x of [s.pause, s.setup, s.modules]) { x.assign(NALEDI.email, 'A'); x.assign(THANDI.email, 'B'); }
}
const setUpList = (p: Page) => p.locator('main').locator('pp-checklist').filter({ has: p.getByRole('heading', { name: SETUP.list, exact: true }) });
async function signInAs(p: Page, signIn: SignInPage, cognito: CognitoFake, who: FakeAccount): Promise<void> {
  if (cognito.subOf(who.email) === undefined) cognito.addAccount(who);
  await signIn.open();
  await signIn.signInAs({ email: who.email, password: 'winter-protea-2026' });
  await expect(p).toHaveURL(/\/hr$/, { timeout: 20_000 });
  await expect(setUpList(p), 'the set-up card is on Today').toBeVisible({ timeout: 20_000 });
}

test.describe('NH-396 step C: the company is made', () => {
  test('AC-C4 The right code opens "Set your password" for the new Administrator; the token is never in an address sent to a server; after the password they land on HR Today with the set-up card', async ({ page, api, links, pause, setup, modules, asked }) => {
    test.setTimeout(120_000);
    companies({ pause, setup, modules }, true);
    const token = newToken();
    links.add({ company: ME.companyName, hrPartnerName: '', person: NALEDI, state: 'ok' }, token);
    api.nextConfirm.push(created(token));
    const visited: string[] = [];
    page.on('framenavigated', (fr) => { if (fr === page.mainFrame()) visited.push(fr.url()); });
    await toCode(page);
    await tryCode(page);
    await expect(h1(page)).toHaveText('Set your password', { timeout: 20_000 });
    expect(pathOf(page)).toBe('/set-password');
    await expect(page.getByLabel('Email', { exact: true }), 'their own address').toHaveValue(ME.email);
    await expect(page.getByText(ME.companyName), 'their own company').toBeVisible();
    await expect.poll(() => page.url(), { message: 'the token leaves the address bar' }).not.toContain(token);
    expect(visited.filter((u) => u.split('#')[0]!.includes(token)), 'the token was only ever after the #').toEqual([]);
    await page.getByLabel('New password', { exact: true }).fill(PASSWORD);
    await page.getByRole('button', { name: 'Set password and continue', exact: true }).click();
    await expect(page, 'HR Today, not the employee\'s start page').toHaveURL(/\/hr$/, { timeout: 30_000 });
    await expect(h1(page)).toHaveText(/Naledi/);
    await expect(setUpList(page), 'with the set-up card').toBeVisible({ timeout: 20_000 });
    expect([api.confirms().length, links.lookups().length, links.redeems().length], 'one of each').toEqual([1, 1, 1]);
    const inAddress = asked.all.filter((r) => r.url.split('#')[0]!.includes(token) || Object.values(r.headers).some((v) => v.includes(token)));
    expect(inAddress.map((r) => `${r.method} ${r.path}`), 'no request held the token in its address or headers').toEqual([]);
    expect(asked.all.filter((r) => r.body.includes(token)).map((r) => r.path.replace(/^.*\/v1/, '/v1')).sort(), 'only the two link routes got it').toEqual(['/v1/invites/lookup', '/v1/invites/redeem']);
  });

  test('AC-C4 Only the first Administrator (admin and hr_staff) is newly let in after setting a password: someone in no role, or in hr_staff or admin alone, is told signing in did not work, as today, and no session is kept', async ({ page, links }) => {
    test.setTimeout(120_000);
    for (const [i, groups] of [[], ['hr_staff'], ['admin']].entries()) {
      const token = newToken();
      links.add({ company: ME.companyName, hrPartnerName: '', person: { ...NALEDI, email: `someone.${i}@marula-freight.example`, groups }, state: 'ok' }, token);
      await page.goto('about:blank');
      await page.goto(`/set-password#token=${token}`);
      await page.getByLabel('New password', { exact: true }).fill(PASSWORD);
      await page.getByRole('button', { name: 'Set password and continue', exact: true }).click();
      await expect(page.getByText('Your password is set, but signing in did not work. Try again.'), `groups [${groups}]`).toBeVisible({ timeout: 20_000 });
      expect(pathOf(page)).toBe('/set-password');
      expect(await page.evaluate(() => [...Object.keys(localStorage), ...Object.keys(sessionStorage)].filter((k) => /idToken|accessToken|refreshToken/.test(k))), `groups [${groups}]: no session is kept`).toEqual([]);
    }
  });

  test('AC-C5 A company that signed itself up sees W-396.13 once with the set-up card on Today and once on the Set-up page; a company Naleko made does not see it on Today', async ({ page, signIn, cognito, pause, setup, modules }) => {
    test.setTimeout(120_000);
    companies({ pause, setup, modules }, true);
    const heading = page.locator('main').getByText(W.welcome, { exact: true });
    const line = page.locator('main').getByText(W.welcomeLine, { exact: true });
    await signInAs(page, signIn, cognito!, NALEDI);
    await expect(heading, 'Today: the heading').toBeVisible();
    await expect(line, 'Today: the line, once').toHaveCount(1);
    await expect(line).toBeVisible();
    await expect(heading, 'said once').toHaveCount(1);
    await page.goto('/admin/set-up');
    await expect(setUpList(page)).toBeVisible({ timeout: 20_000 });
    await expect(heading, 'Set-up page: the heading').toBeVisible();
    await expect(line, 'Set-up page: the line, once').toHaveCount(1);
    await expect(heading, 'said once').toHaveCount(1);
    await forgetSignIn(page);
    await signInAs(page, signIn, cognito!, THANDI);
    await settle(page);
    await expect(line, 'a company Naleko made: not on Today').toHaveCount(0);
    await expect(heading).toHaveCount(0);
    // After the call the limit is lifted, and the message goes.
    await forgetSignIn(page);
    companies({ pause, setup, modules }, false);
    await signInAs(page, signIn, cognito!, NALEDI);
    await settle(page);
    await expect(line, 'limit lifted: gone from Today').toHaveCount(0);
  });
});

// ================================================================ AC-C6
const LIMIT: { status: number; body: unknown } = { status: 429, body: { error: 'INVITE_LIMIT' } };
const LERATO = { first: 'Lerato', last: 'Molefe', email: 'lerato.molefe@marula-freight.example', phone: '072 555 0142', department: 'Finance', title: 'Bookkeeper', start: '1 Dec 2026' };
const label = (p: Page, name: string) => p.getByLabel(new RegExp(`^${esc(name)}`));
const registerButton = (p: Page) => p.getByRole('button', { name: `Register ${LERATO.first}`, exact: true });
/** Register a new employee, filled in up to the confirmation step. */
async function toConfirmation(p: Page, signIn: SignInPage): Promise<void> {
  await p.goto('/hr/employees/new');
  await expect(signIn.email).toBeVisible();
  await signIn.signInAs({ email: FAKE.hr.email, password: 'winter-protea-2026' });
  await expect(label(p, 'First name')).toBeVisible({ timeout: 20_000 });
  await label(p, 'First name').fill(LERATO.first);
  await label(p, 'Last name').fill(LERATO.last);
  await label(p, 'Email address').fill(LERATO.email);
  await label(p, 'Phone number').fill(LERATO.phone);
  await p.getByRole('button', { name: 'Next: job and start date', exact: true }).click();
  await label(p, 'Department').selectOption({ label: LERATO.department });
  await label(p, 'Job title').fill(LERATO.title);
  await label(p, 'Start date').fill(LERATO.start);
  await label(p, 'Start date').press('Tab');
  await p.getByRole('button', { name: 'Next: HR partner', exact: true }).click();
  await p.getByRole('button', { name: 'Next: check details', exact: true }).click();
  await expect(registerButton(p)).toBeVisible();
}
/** Answers the next registrations with these, then as the stand-in does. Returns what was sent. */
async function answerRegister(p: Page, next: Array<{ status: number; body: unknown }>): Promise<string[]> {
  const sent: string[] = [];
  await p.route((u) => /\.invalid$/.test(u.hostname) && /\/v1\/employees$/.test(u.pathname), async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    sent.push(route.request().postData() ?? '');
    const a = next.shift();
    if (!a) return route.fallback();
    return route.fulfill({ status: a.status, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, body: JSON.stringify(a.body) });
  });
  return sent;
}
const limitWords = (p: Page) => p.locator('main').getByText(W.limit, { exact: true });
const ayanda = (): FakePerson => ({ employee: screenPerson({ first_name: 'Ayanda', last_name: 'Zulu', email: 'ayanda.zulu@marula-freight.example', stage: 'INVITED', job_title: 'Bookkeeper', department: 'Finance' }), documents: [] });
const resendButton = (p: Page) => p.getByRole('button', { name: 'Resend link', exact: true });
async function openAyanda(p: Page, signIn: SignInPage, docs: DocumentsFake, resend: ResendFake): Promise<string> {
  const who = ayanda();
  const id = String((who.employee as Record<string, unknown>)['employee_id']);
  docs.add(who);
  resend.set(id, { status: 'ok', sentAt: '2026-11-11T12:32:00.000Z', expiresAt: '2026-11-18T12:32:00.000Z', sentTo: 'ayanda.zulu@marula-freight.example' });
  await p.goto(`/hr/employees/${encodeURIComponent(id)}`);
  await expect(signIn.email).toBeVisible();
  await signIn.signInAs({ email: FAKE.hr.email, password: 'winter-protea-2026' });
  await expect(resendButton(p)).toBeVisible({ timeout: 20_000 });
  return id;
}
/** Answers the next resends of any link with these, then as the stand-in does. */
async function answerResend(p: Page, next: Array<{ status: number; body: unknown }>): Promise<{ posts: number }> {
  const seen = { posts: 0 };
  await p.route((u) => /\.invalid$/.test(u.hostname) && /\/v1\/employees\/[^/]+\/invite$/.test(u.pathname), async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    seen.posts++;
    const a = next.shift();
    if (!a) return route.fallback();
    return route.fulfill({ status: a.status, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, body: JSON.stringify(a.body) });
  });
  return seen;
}

test.describe('NH-396 step C: twenty invitations a day', () => {
  test('AC-C6 Register a new employee over the limit says W-396.14, keeps every answer and switches the button off for this visit; the server is asked once', async ({ page, signIn }) => {
    test.setTimeout(120_000);
    const sent = await answerRegister(page, [LIMIT]);
    await toConfirmation(page, signIn);
    const before = clean(await page.locator('main dl').allInnerTexts().then((t) => t.join(' ')));
    expect(before, 'the confirmation shows the answers').toContain(LERATO.email);
    await registerButton(page).click();
    await expect(limitWords(page), 'W-396.14, once').toHaveCount(1);
    await expect(limitWords(page)).toBeVisible();
    expect(await limitWords(page).evaluate((n) => !!n.closest('[role="alert"],[role="status"],[aria-live]')), 'and it is announced').toBe(true);
    await expect(registerButton(page), 'switched off').toBeDisabled();
    await expect(page.getByText('Registering did not work.', { exact: false }), 'not the general failure').toHaveCount(0);
    expect(clean(await page.locator('main dl').allInnerTexts().then((t) => t.join(' '))), 'the answers are as they were').toBe(before);
    await registerButton(page).click({ force: true, timeout: 2_000 }).catch(() => undefined);
    // Back a step and forward again: the same visit, so the button stays off and the answers are there.
    await page.getByRole('button', { name: 'Previous', exact: true }).click();
    await page.getByRole('button', { name: 'Previous', exact: true }).click();
    await expect(label(page, 'Job title')).toHaveValue(LERATO.title);
    await page.getByRole('button', { name: 'Next: HR partner', exact: true }).click();
    await page.getByRole('button', { name: 'Next: check details', exact: true }).click();
    await expect(registerButton(page), 'still off in this visit').toBeDisabled();
    expect(sent.length, 'one call in all').toBe(1);
    // A new visit may try again: tomorrow, or after the call.
    await page.reload();
    await expect(signIn.email.or(registerButton(page)).or(label(page, 'First name')).first()).toBeVisible({ timeout: 20_000 });
    await expect(limitWords(page), 'the message is not kept').toHaveCount(0);
  });

  test('AC-C6 Any other failure to register keeps today\'s words and leaves the button on, a busy gateway\'s 429 included', async ({ page, signIn }) => {
    test.setTimeout(120_000);
    const sent = await answerRegister(page, [{ status: 429, body: { message: 'Too Many Requests' } }, { status: 500, body: { error: 'Failed to create employee' } }]);
    await toConfirmation(page, signIn);
    for (const n of [1, 2]) {
      await registerButton(page).click();
      await expect.poll(() => sent.length).toBe(n);
      await expect(page.getByText('Registering did not work. Your answers are kept.', { exact: true })).toBeVisible();
      await expect(limitWords(page)).toHaveCount(0);
      await expect(registerButton(page)).toBeEnabled();
    }
    await registerButton(page).click();
    await expect(h1(page), 'and it can still go through').toHaveText(`${LERATO.first} ${LERATO.last} is registered`, { timeout: 20_000 });
  });

  test('AC-C6 "Resend link" over the limit says W-396.14 in the Invite link card, leaves the link as it was and switches the button off for this visit; another 429 is not the limit', async ({ page, signIn, docs, resend }) => {
    test.setTimeout(120_000);
    const seen = await answerResend(page, [{ status: 429, body: { message: 'Too Many Requests' } }, LIMIT]);
    await openAyanda(page, signIn, docs, resend);
    const card = page.locator('.pp-card').filter({ has: page.getByRole('heading', { name: 'Invite link', exact: true }) });
    await resendButton(page).click();
    await expect(card.getByText('The welcome email was not sent.', { exact: true }), 'the gateway being busy: today\'s words').toBeVisible();
    await expect(limitWords(page)).toHaveCount(0);
    await expect(resendButton(page)).toBeEnabled();
    const facts = clean(await card.locator('dl').innerText());
    await resendButton(page).click();
    await expect(card.getByText(W.limit, { exact: true }), 'W-396.14 in the card, once').toHaveCount(1);
    await expect(card.getByText(W.limit, { exact: true })).toBeVisible();
    expect(await limitWords(page).evaluate((n) => !!n.closest('[role="alert"],[role="status"],[aria-live]')), 'and it is announced').toBe(true);
    await expect(resendButton(page)).toBeDisabled();
    expect(clean(await card.locator('dl').innerText()), 'the link is as it was').toBe(facts);
    await resendButton(page).click({ force: true, timeout: 2_000 }).catch(() => undefined);
    await settle(page, 400);
    expect(seen.posts, 'nothing more was sent').toBe(2);
  });
});

// ================================================================ AC-C7
test.describe('NH-396 step C: when it cannot go on', () => {
  test('AC-C7 Full for today, too many attempts, a failed check and a general failure each say their words above the form, keep the answers and send nothing twice; pressing again sends one more with a new check', async ({ page, api }) => {
    test.setTimeout(120_000);
    await openForm(page);
    await fill(page);
    const cases: Array<[Answer, string]> = [[REFUSE.full, W.full], [REFUSE.tooMany, W.tooMany], [REFUSE.check, W.check], [REFUSE.broken, W.failed], [REFUSE.shut, W.failed]];
    for (const [answer, words] of cases) {
      const n = api.starts().length;
      api.nextStart.push(answer);
      await solved(page);
      await f.send(page).click();
      await expect.poll(() => api.starts().length - n, `${words}: sent`).toBeGreaterThan(0); // the last message may hold the same words
      await expectTopMessage(page, formOf(page), words, words);
      await expect.poll(() => said(page), 'nothing else is said').toEqual([words]);
      expect(await answers(page), `${words}: the answers are kept`).toEqual(kept());
      await settle(page);
      expect(api.starts().length - n, `${words}: sent once`).toBe(1);
      await expect(f.send(page), 'the button can be pressed again').toBeEnabled();
    }
    const n = api.starts().length;
    api.nextStart.push('offline');
    await solved(page);
    await f.send(page).click();
    await expect(formOf(page).getByRole('alert').filter({ hasText: /Something went wrong\. Please try again\.|We can't reach Naleko People\. Check your connection and try again\./ }), 'no connection').toHaveCount(1);
    await settle(page);
    expect(api.starts().length - n, 'no connection: not sent again by itself').toBe(1);
    await solved(page);
    await f.send(page).click();
    await expect(h1(page), 'then it goes through').toHaveText(W.codeHeading);
    expect(new Set(checksUsed(api)).size, 'every start carried a new check answer').toBe(api.starts().length);
  });

  test('AC-C7 On the code screen: full for today, an address that has an account by now (W-396.21) and a general failure say their words above the form; the screen and the address stay and one press is one confirm', async ({ page, api }) => {
    await toCode(page);
    const cases: Array<[Answer, string]> = [[REFUSE.full, W.full], [REFUSE.inUse, W.inUse], [REFUSE.broken, W.failed], [REFUSE.shut, W.failed]];
    for (const [i, [answer, words]] of cases.entries()) {
      api.nextConfirm.push(answer);
      await tryCode(page);
      await expect.poll(() => api.confirms().length, `${words}: sent`).toBeGreaterThan(i); // the last message may hold the same words
      await expectTopMessage(page, codeForm(page), words, words);
      await expect.poll(() => said(page), 'nothing else is said').toEqual([words]);
      await settle(page, 400);
      expect(api.confirms().length, `${words}: one press, one confirm`).toBe(i + 1);
      await expect(page.getByText(W.codeLead(ME.email), { exact: true })).toBeVisible();
    }
    expect(pathOf(page)).toBe(PATH);
    expect(api.starts().length, 'no new start').toBe(1);
  });

  test('AC-C7 With no answer from the person check nothing is sent: when the widget cannot load the page says W-396.19; while it is still working the answers stay', async ({ page, api, check }) => {
    check.mode = 'blocked';
    await openForm(page);
    await fill(page);
    await f.send(page).click();
    await expectTopMessage(page, formOf(page), W.check, 'the widget did not load');
    expect(await answers(page)).toEqual(kept());
    check.mode = 'waits';
    await openForm(page);
    await fill(page);
    await expect(f.widget(page)).toHaveCount(1);
    await f.send(page).click();
    await settle(page);
    expect(await answers(page)).toEqual(kept());
    await expect(h1(page)).toHaveText(W.heading);
    expect(api.calls, 'no start without a check answer').toEqual([]);
  });

  test('AC-C7 The server says 409 ADDRESS_IN_USE only for a right code whose address got a sign-in meanwhile; a wrong code for a known address stays "wrong" and other failures stay the general one (once)', () => {
    once();
    test.setTimeout(180_000);
    const st = started();
    const now = at(st.w, later(60, st.w.now));
    const taken = structuredClone(now);
    taken.cognito.users.push({ username: MAIL.one, sub: 'sub-existing-1', attributes: { email: MAIL.one, given_name: 'Old', family_name: 'Hand' }, groups: ['employee'], status: 'CONFIRMED', password: 'x', created: '2026-10-01T08:00:00.000Z' });
    for (const [what, w] of [['a sign-in made since the start', taken], ['one made in the same moment', { ...now, existsOnCreate: true } as World]] as const) {
      const r = confirm({ email: MAIL.one, code: st.code }, w);
      expect.soft([r.status, r.body, newCards(after(r)).length], `${what}: ${r.raw}`).toEqual([409, { error: 'ADDRESS_IN_USE' }, 0]);
    }
    const wrongCode = st.code === '111111' ? '222222' : '111111';
    const guess = confirm({ email: MAIL.one, code: wrongCode }, taken);
    expect.soft([guess.status, guess.body], 'a wrong code learns nothing about the address').toEqual([400, { status: 'wrong', triesLeft: 4 }]);
    const known = serverStart(serverForm({ email: MAIL.knownBox, check: TEST_PASS }), now);
    const k = confirm({ email: MAIL.knownBox, code: '111111' }, at(after(known), later(30, now.now)));
    expect.soft([known.status, k.status, k.body], 'a known address: "wrong", as for any other').toEqual([202, 400, { status: 'wrong', triesLeft: 4 }]);
    const fails = confirm({ email: MAIL.one, code: st.code }, { ...now, fail: { service: 'dynamodb', ops: ['TransactWriteItems'], message: 'boom' } } as World);
    expect.soft([fails.status, fails.body], 'another failure').toEqual([500, { error: 'Something went wrong' }]);
    const down = confirm({ email: MAIL.one, code: st.code }, { ...now, fail: { service: 'dynamodb', ops: ['GetItem'], message: 'boom' } } as World);
    expect.soft([down.status, down.body], 'the note cannot be read').toEqual([500, { error: 'Something went wrong' }]);
    expect.soft(awsCalls(guess).filter((c) => c.service === 'cognito').length, 'the wrong code asked the sign-in pool nothing').toBe(0);
  });
});

// ================================================================ AC-C8
test.describe('NH-396 step C: on a phone', () => {
  test('AC-C8 The form (empty, with every error, with a message above it) and the code screen in each state: nothing clipped, covered or under the top bar', async ({ page, api }) => {
    phoneOnly();
    test.setTimeout(180_000);
    const body = page.locator('body');
    await openForm(page);
    await solved(page);
    expect(await notSeen(body), 'the form').toEqual([]);
    await f.send(page).click();
    await expect(f.tick(page)).toHaveAttribute('aria-invalid', 'true');
    expect(await notSeen(body), 'the form with every error').toEqual([]);
    const long = { ...ME, companyName: 'Marula Freight and Cold Storage Logistics Southern Africa (Pty) Ltd', email: 'nokuthula-precious.mahlangu-vilakazi@marula-freight-and-cold-storage.example' };
    await fill(page, long);
    api.nextStart.push(REFUSE.reserved);
    await f.send(page).click();
    await expectFieldError(f.company(page), W.reserved, 'reserved');
    expect(await notSeen(body), 'a name that is not allowed').toEqual([]);
    api.nextStart.push(REFUSE.check);
    await solved(page);
    await f.send(page).click();
    await expectTopMessage(page, formOf(page), W.check, 'check');
    expect(await notSeen(body), 'a message above the form').toEqual([]);
    await solved(page);
    await f.send(page).click();
    await expect(h1(page)).toHaveText(W.codeHeading);
    expect(await notSeen(body), 'the code screen, with a long address').toEqual([]);
    const states: Array<[string, Answer, string]> = [['wrong', REFUSE.wrong(1), W.wrong(1)], ['locked', REFUSE.locked, W.locked], ['expired', REFUSE.expired, W.expired], ['in use', REFUSE.inUse, W.inUse], ['failed', REFUSE.broken, W.failed]];
    for (const [what, answer, words] of states) {
      api.nextConfirm.push(answer);
      await tryCode(page);
      await expect(page.getByText(words, { exact: true })).toBeVisible();
      expect(await notSeen(body), `the code screen: ${what}`).toEqual([]);
    }
  });

  test('AC-C8 Register a new employee with the limit message: the message, the answers and both buttons are in reach', async ({ page, signIn }) => {
    phoneOnly();
    test.setTimeout(120_000);
    await answerRegister(page, [LIMIT]);
    await toConfirmation(page, signIn);
    await registerButton(page).click();
    await expect(limitWords(page)).toBeVisible();
    expect(await notSeen(page.locator('main'))).toEqual([]);
  });

  test('AC-C8 The employee page with the limit message: the message and the card are in reach', async ({ page, signIn, docs, resend }) => {
    phoneOnly();
    test.setTimeout(120_000);
    await answerResend(page, [LIMIT]);
    await openAyanda(page, signIn, docs, resend);
    await resendButton(page).click();
    await expect(limitWords(page)).toBeVisible();
    expect(await notSeen(page.locator('main').locator('.pp-card').filter({ has: page.getByRole('heading', { name: 'Invite link', exact: true }) }))).toEqual([]);
  });
});

// ================================================================ AC-C9
test('AC-C9 The whole sign-up asks only the app, its own API, Google Fonts and the person check; the person check is asked only on /get-started and never told who the person is', async ({ page, api, asked, check, origin }) => {
  await page.goto('/');
  await expect(page.locator('footer')).toBeAttached({ timeout: 30_000 });
  await page.goto('/sign-in');
  await expect(page.getByRole('heading', { name: 'Sign in', exact: true })).toBeVisible();
  await settle(page);
  expect(check.asked, 'no person check on the site or the sign-in page').toEqual([]);
  await toCode(page);
  api.nextConfirm.push(REFUSE.wrong(4));
  await tryCode(page);
  await expectFieldError(f.code(page), W.wrong(4), 'wrong');
  expect(check.asked.length, 'the person check was asked for').toBeGreaterThan(0);
  const app = new URL(origin).host;
  const hosts = [...new Set(asked.all.map((r) => r.host))].filter((h) => h !== app && !/\.invalid$/.test(h) && !['fonts.googleapis.com', 'fonts.gstatic.com', CHECK_HOST].includes(h) && !/^cognito-idp\./.test(h));
  expect(hosts, 'no other host').toEqual([]);
  const told = asked.all.filter((r) => r.host === CHECK_HOST && /marula|naledi/i.test(decodeURIComponent(r.url) + r.body));
  expect(told, 'the check gets no name or address').toEqual([]);
  // The widget passes on what the page gives it, so the page must not give it who the person is: on the form, for a new code, or back on the form.
  await f.different(page).click();
  await solved(page);
  api.nextStart.push(REFUSE.broken);
  await f.send(page).click();
  await expectTopMessage(page, formOf(page), W.failed, 'failed');
  await solved(page);
  const given = await page.evaluate(() => (window as unknown as { personCheckTold?: string[] }).personCheckTold ?? []);
  expect(given.length, 'the widget was drawn').toBeGreaterThan(0);
  expect(given.filter((t) => /marula|naledi/i.test(t)), 'the page gives the check no name or address').toEqual([]);
  expect(asked.all.filter((r) => /marula|naledi/i.test(decodeURIComponent(r.url))).map((r) => r.path), 'and no address anywhere holds one').toEqual([]);
});
