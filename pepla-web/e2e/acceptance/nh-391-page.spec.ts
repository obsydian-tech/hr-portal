import AxeBuilder from '@axe-core/playwright';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import type { CognitoFake, FakeAccount } from './support/cognito-fake';
import { DocumentsFake } from './support/documents-fake';
import { EmployeesFake } from './support/employees-fake';
import { FAKE, ON_DEV, avatarButton, expect, test as base, type SignInPage } from './support/fixtures';
import { REPO } from './support/infra-harness';
import { navHeadings, navItems, openNav } from './support/mod-02/shell-snapshot';
import { ModulesFake } from './support/mod-02/modules-fake';
import { CompanyFake, NAMES } from './support/nh-388/company-fake';
import { DETAILS_PATH, DetailsFake, type Card, type Company } from './support/nh-391-page/details-fake';
import { forgetSignIn } from './support/sign-in-again';

/**
 * NH-391 (MT-05) step B, lock nh-391-page: the Company page (/admin/company) where an Administrator views and edits the company's
 * name, country, registration number, address and size, with the Changes list. Spec: onboarding-cards/specs/NH-391.md, step B and
 * AC-B1 to AC-B10, decisions D-391.3, .10, .12, .13; words W-391.1 to W-391.9 (the server's own words, W-391.10, come from step A's
 * lambda/shared/company-details.mjs through the stand-in). AC-B11 is the late-save guard NH-392's spec put on this step
 * (cards/nh-391.md "Notes for step B"). Card notes for these tests: cards/nh-391-page.md.
 *
 * Every test opens the app at 1280 and 390 against stand-ins: the details routes (support/nh-391-page/details-fake.ts, to step A's
 * contract and judged by step A's own checkBody), GET /v1/company (NH-388's stand-in, which counts the reads), the modules route.
 * No dev test (spec: item 9; step A's AC-A14 proves the real route). Words marked "to confirm" are tested as written; if Iggie changes
 * one, a child lock moves that line. Nothing here calls AWS, Bedrock or any paid AI.
 */
type Fixtures = { details: DetailsFake | null; company: CompanyFake | null; modules: ModulesFake | null; list: EmployeesFake | null; docs: DocumentsFake | null };

// ---------------------------------------------------------------- the words (spec "Words")
const W = {
  page: 'Company', // W-391.2
  card: 'Company details',
  cardNote: 'Your people see this name in the header and in every email.',
  changes: 'Changes',
  changesNote: 'Every change, who made it and when. Only Administrators see this.',
  saved: 'Company details saved', // W-391.3
  notAdded: 'Not added yet', // W-391.7
  noChanges: 'No changes yet', // W-391.8
  loadFail: 'Company details could not be loaded.', // W-391.9
  tryAgain: 'Try again',
  changed: 'Someone else changed this. Here is the latest.', // W-391.4 (pp-section-card)
  failed: 'This could not be saved. Your changes are still here. Try again.',
  chooseRange: 'Choose a range.', // W-391.6
  unknown: 'An Administrator', // W-391.5
  naleko: 'Naleko',
};
const LABELS = ['Company name', 'Country', 'Registration number', 'Address', 'Company size']; // W-391.1, in this order
const COUNTRY: Record<string, string> = { ZA: 'South Africa', ZW: 'Zimbabwe', ZM: 'Zambia' }; // W-391.6
const SIZE: Record<string, string> = { MICRO: 'Micro, 1 to 50 people', SMALL: 'Small, 51 to 200 people', MEDIUM: 'Medium, 201 to 500 people', LARGE: 'Large, over 500 people' };
const PRODUCT = 'Naleko People';
const SCREEN = '/admin/company';

// ---------------------------------------------------------------- the companies (cards/nh-391-page.md T-1)
const A_NAME = NAMES.A; // "Kestrel Freight (Pty) Ltd": the frame's name (NH-388 stand-in) and the card's are the same company
const B_NAME = NAMES.B; // "Umoya Water Co"
const OLD_ADDRESS = '4 Long Street, Cape Town, 8001';
const A_ADDRESS = '12 Dock Road, Cape Town, 8001';
const CARDS: Record<Company, Card> = {
  A: {
    details: { name: A_NAME, country: 'ZA', registration_number: null, address: A_ADDRESS, size: 'SMALL' },
    version: 3,
    history: [
      { kind: 'DETAILS', at: '2026-12-10T08:15:00.000Z', who: 'Nomsa Dlamini', changes: [{ field: 'address', from: OLD_ADDRESS, to: A_ADDRESS }, { field: 'size', from: null, to: 'SMALL' }] },
      { kind: 'DETAILS', at: '2026-12-09T13:05:00.000Z', who: null, changes: [{ field: 'registration_number', from: '2019/123456/07', to: null }] },
      { kind: 'DETAILS', at: '2026-12-08T07:40:00.000Z', who: 'Nomsa Dlamini', changes: [{ field: 'country', from: 'ZW', to: 'ZA' }] },
      { kind: 'CREATED', at: '2026-12-01T06:00:00.000Z', how: 'onboarding_call' },
    ],
  },
  B: { details: { name: B_NAME, country: 'ZM', registration_number: '120034567', address: null, size: null }, version: 0, history: [] },
};
/** Every value of A's that B must never see (the name, the address, the old address, the people). */
const A_VALUES = [A_NAME, A_ADDRESS, OLD_ADDRESS, '2019/123456/07', 'Nomsa Dlamini', 'Small, 51 to 200 people'];
/** The Changes lines A's card answers, newest first: [time as the audit row writes it in SAST, actor, sentence]. */
const A_LINES: Array<[string, string, string]> = [
  ['10 Dec 2026, 10:15', 'Nomsa Dlamini', `changed the address from "${OLD_ADDRESS}" to "${A_ADDRESS}"`],
  ['10 Dec 2026, 10:15', 'Nomsa Dlamini', 'set the company size to "Small, 51 to 200 people"'],
  ['9 Dec 2026, 15:05', W.unknown, 'removed the registration number'],
  ['8 Dec 2026, 09:40', 'Nomsa Dlamini', 'changed the country from "Zimbabwe" to "South Africa"'],
  ['1 Dec 2026, 08:00', W.naleko, `created ${A_NAME} after the onboarding call`],
];

// ---------------------------------------------------------------- the people
const PASSWORD = 'winter-protea-2026';
type Who = FakeAccount & { company: Company; lands: string };
const who = (p: Who): Who => p;
const KESTREL = 'kestrel-freight.co.za';
const P = {
  adminA: who({ email: `nomsa.dlamini@${KESTREL}`, givenName: 'Nomsa', familyName: 'Dlamini', groups: ['admin'], company: 'A', lands: '/admin/ask-batsi' }),
  adminHrA: who({ email: `thandi.dube@${KESTREL}`, givenName: 'Thandi', familyName: 'Dube', groups: ['admin', 'hr_staff'], company: 'A', lands: '/hr' }),
  adminTicksA: who({ email: `anele.khoza@${KESTREL}`, givenName: 'Anele', familyName: 'Khoza', groups: ['admin', 'perm-it', 'perm-approve-offers'], company: 'A', lands: '/admin/ask-batsi' }),
  adminB: who({ email: 'lerato.molefe@umoya-water.co.za', givenName: 'Lerato', familyName: 'Molefe', groups: ['admin'], company: 'B', lands: '/admin/ask-batsi' }),
  hrA: who({ ...FAKE.hr, company: 'A', lands: '/hr' }),
  hrTickA: who({ email: `sipho.zulu@${KESTREL}`, givenName: 'Sipho', familyName: 'Zulu', groups: ['hr_staff', 'perm-recruitment'], company: 'A', lands: '/hr' }),
  empA: who({ ...FAKE.employee, company: 'A', lands: '/start' }),
  managerEmpA: who({ email: `refilwe.sithole@${KESTREL}`, givenName: 'Refilwe', familyName: 'Sithole', groups: ['manager', 'employee'], company: 'A', lands: '/start' }),
  guestHrA: who({ email: `bongani.cele@${KESTREL}`, givenName: 'Bongani', familyName: 'Cele', groups: ['guest', 'hr_staff'], company: 'A', lands: '/hr' }),
};
const fullName = (w: Who) => `${w.givenName} ${w.familyName}`;

const test = base.extend<Fixtures>({
  list: [async ({ context, baseURL }, use) => { if (ON_DEV) return use(null); const f = new EmployeesFake(new URL(baseURL!).origin); await f.install(context); await use(f); }, { auto: true }],
  docs: [async ({ context, baseURL }, use) => { if (ON_DEV) return use(null); const f = new DocumentsFake(new URL(baseURL!).origin); await f.install(context); await use(f); }, { auto: true }],
  modules: [async ({ context, cognito }, use) => { if (ON_DEV) return use(null); const f = new ModulesFake((e) => cognito!.subOf(e)); await f.install(context); await use(f); }, { auto: true }],
  company: [async ({ context, cognito }, use) => { if (ON_DEV) return use(null); const f = new CompanyFake((e) => cognito!.subOf(e)); await f.install(context); await use(f); }, { auto: true }],
  details: [async ({ context, cognito }, use) => { if (ON_DEV) return use(null); const f = new DetailsFake((e) => cognito!.subOf(e), CARDS); await f.install(context); await use(f); }, { auto: true }],
});
test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the stand-ins (no dev test in step B).');

type World = { page: Page; signIn: SignInPage; cognito: CognitoFake | null; company: CompanyFake | null; modules: ModulesFake | null; details: DetailsFake | null };
const pathOf = (page: Page) => new URL(page.url()).pathname;
const isPhone = (page: Page) => (page.viewportSize()?.width ?? 1280) < 768;
const main = (page: Page) => page.locator('main');

/** Signs in (on the sign-in page the app already shows, with `here`: no page load) and waits for the first page. */
async function enter(w: World, p: Who, opts: { here?: boolean } = {}): Promise<void> {
  if (w.cognito && w.cognito.subOf(p.email) === undefined) w.cognito.addAccount(p);
  w.company?.assign(p.email, p.company);
  w.modules?.assign(p.email, p.company);
  w.details?.assign(p.email, p.company, fullName(p));
  if (opts.here) await expect(w.page, 'the app shows the sign-in page').toHaveURL(/\/sign-in(\?|$)/, { timeout: 15_000 });
  else await w.signIn.open();
  await w.signIn.signInAs({ email: p.email, password: PASSWORD });
  await expect.poll(() => pathOf(w.page), { message: `${p.givenName} lands on ${p.lands}`, timeout: 20_000 }).toBe(p.lands);
  await expect(main(w.page).locator('h1, h2').first()).toBeVisible({ timeout: 20_000 });
}
/** Signs out with the account menu, inside the app (no page load), and waits for the sign-in page. */
async function signOut(page: Page): Promise<void> {
  await page.keyboard.press('Escape');
  await avatarButton(page).click();
  await page.getByRole('menuitem', { name: 'Sign out', exact: true }).click();
  await expect(page).toHaveURL(/\/sign-in/, { timeout: 15_000 });
}
/** Opens the page from the side menu (no page load). */
async function viaMenu(page: Page): Promise<void> {
  await openNav(page);
  await navItems(page).filter({ hasText: /^\s*Company\s*$/ }).click();
  await expect.poll(() => pathOf(page)).toBe(SCREEN);
}
/** Opens the page by its address (a page load) and waits until the details are drawn. */
async function openPage(page: Page): Promise<void> {
  await page.goto(SCREEN);
  await expect(page.getByRole('heading', { level: 1, name: W.page, exact: true })).toBeVisible({ timeout: 15_000 });
  await expect(detailsCard(page)).toBeVisible({ timeout: 15_000 });
}
/** The items of one side menu group, in drawn order. */
const groupItems = (page: Page, heading: string): Promise<string[]> => page.locator('pp-side-navigation ul.pp-side-navigation__section').evaluateAll((uls, h) => {
  const ul = uls.find((u) => (u.querySelector('.pp-side-navigation__heading')?.textContent ?? '').trim() === h);
  return ul ? [...ul.querySelectorAll('a.pp-side-navigation__item')].map((a) => (a.querySelector('.pp-side-navigation__label')?.textContent ?? '').replace(/\s+/g, ' ').trim()) : [];
}, heading);

const detailsCard = (page: Page): Locator => main(page).locator('pp-section-card').filter({ has: page.getByRole('heading', { name: W.card, exact: true }) });
const changesCard = (page: Page): Locator => main(page).locator('pp-card').filter({ has: page.getByRole('heading', { name: W.changes, exact: true }) });
const editButton = (page: Page) => main(page).getByRole('button', { name: 'Edit company details', exact: true });
const saveButton = (page: Page) => detailsCard(page).getByRole('button', { name: 'Save', exact: true });
const cancelButton = (page: Page) => detailsCard(page).getByRole('button', { name: 'Cancel', exact: true });
/** A field by its accessible name (a required mark the field hides from screen readers is not part of it). */
const control = (scope: Locator, label: string) => scope.getByRole('textbox', { name: label, exact: true }).or(scope.getByRole('combobox', { name: label, exact: true }));
const input = (page: Page, label: string) => control(detailsCard(page), label);
const fieldOf = (page: Page, label: string) => detailsCard(page).locator('pp-field').filter({ has: page.getByRole('textbox', { name: label, exact: true }).or(page.getByRole('combobox', { name: label, exact: true })) });
/** The view's five rows: [label, value]. */
const viewRows = (page: Page): Promise<string[][]> => detailsCard(page).locator('dt').evaluateAll((dts) => dts.map((dt) => [dt, dt.nextElementSibling]).map(([dt, dd]) => [(dt!.textContent ?? '').replace(/\s+/g, ' ').trim(), (dd?.textContent ?? '').replace(/\s+/g, ' ').trim()]));
const rowsOf = (d: Card['details']): string[][] => [
  ['Company name', d.name ?? W.notAdded], ['Country', d.country ? COUNTRY[d.country]! : W.notAdded], ['Registration number', d.registration_number ?? W.notAdded],
  ['Address', d.address ?? W.notAdded], ['Company size', d.size ? SIZE[d.size]! : W.notAdded],
];
/** The Changes lines as drawn: [time, actor, sentence]. */
const changeLines = (page: Page): Promise<string[][]> => changesCard(page).locator('li').evaluateAll((lis) => lis.map((li) => {
  const t = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
  const strong = t(li.querySelector('strong')?.textContent);
  const whole = t(li.querySelector('.pp-audit-event__sentence')?.textContent ?? li.querySelector('summary')?.textContent);
  return [t(li.querySelector('time')?.textContent), strong, whole.startsWith(strong) ? whole.slice(strong.length).trim() : whole];
}));
/** The selected option's words of a select. */
const chosen = (select: Locator) => select.evaluate((s) => { const el = s as HTMLSelectElement; return (el.selectedOptions[0]?.textContent ?? '').trim(); });
const optionWords = (select: Locator) => select.evaluate((s) => [...(s as HTMLSelectElement).options].map((o) => (o.textContent ?? '').trim()));

/** Remembers, in the page, every needle that appears at any moment in the page's text, its labels or its tab title. In-app navigation keeps it. */
async function watchFor(page: Page, needles: string[]): Promise<void> {
  await page.evaluate((n) => {
    const w = window as unknown as { __nh391seen: string[] };
    w.__nh391seen = [];
    const look = () => {
      const labels = [...document.querySelectorAll('[aria-label], [title], img[alt], input, select')].map((e) => `${e.getAttribute('aria-label') ?? ''} ${e.getAttribute('title') ?? ''} ${e.getAttribute('alt') ?? ''} ${(e as HTMLInputElement).value ?? ''}`).join(' ');
      const text = `${document.title} ${document.body?.textContent ?? ''} ${labels}`;
      for (const s of n) if (text.includes(s) && !w.__nh391seen.includes(s)) w.__nh391seen.push(s);
    };
    new MutationObserver(look).observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
    setInterval(look, 25);
    look();
  }, needles);
}
const seen = (page: Page): Promise<string[]> => page.evaluate(() => (window as unknown as { __nh391seen: string[] }).__nh391seen);

/** Calls to the app's own APIs (the stand-in hosts end in .invalid), as "METHOD path". */
function apiCalls(page: Page): string[] {
  const out: string[] = [];
  page.on('request', (r) => { const u = new URL(r.url()); if (r.method() !== 'OPTIONS' && u.hostname.endsWith('.invalid')) out.push(`${r.method()} ${u.pathname}`); });
  return out;
}
const BROWSER_HEADERS = /^(accept|accept-language|user-agent|referer|origin|sec-[\w-]+|content-length|connection|host|accept-encoding)$/i;

test.describe('NH-391 step B the Company page (1280 and 390)', () => {
  test.use({ actionTimeout: 15_000 });

  // ================================================================ AC-B1
  test('AC-B1 An Administrator has "Company" first in Settings in the Admin frame; it opens /admin/company with heading "Company" and tab "Company · {company}"; the landing after sign-in is unchanged (Ask Batsi)', async ({ page, signIn, cognito, company, modules, details }) => {
    const w = { page, signIn, cognito, company, modules, details };
    for (const p of [P.adminA, P.adminTicksA]) {
      await forgetSignIn(page);
      await enter(w, p);
      expect(pathOf(page), `${p.givenName}: the landing is still Ask Batsi (D-391.13)`).toBe('/admin/ask-batsi');
      await openNav(page);
      expect(await navHeadings(page), `${p.givenName}: the group is still "Settings" (D-391.12)`).toContain('Settings');
      const settings = await groupItems(page, 'Settings');
      // Child lock nh-397-page (NH-397 step B, MT-11): "Set-up" is first in Settings, so "Company" is second (nh-397-page AC-B1 judges Set-up).
      expect(settings.slice(0, 2), `${p.givenName}: Set-up, then "Company" (journey 4's order): ${settings.join(', ')}`).toEqual(['Set-up', W.page]);
      expect(settings.filter((l) => l === W.page), `${p.givenName}: one "Company" item`).toHaveLength(1);
      expect(settings, `${p.givenName}: Ask Batsi stays in Settings`).toContain('Ask Batsi');
      const entry = navItems(page).filter({ hasText: /^\s*Company\s*$/ });
      await expect(entry).toHaveAttribute('href', SCREEN);
      await entry.click();
      await expect.poll(() => pathOf(page)).toBe(SCREEN);
      await expect(page.getByRole('heading', { level: 1, name: W.page, exact: true })).toBeVisible();
      await expect(detailsCard(page)).toBeVisible();
      await expect.poll(() => page.title(), { message: 'the tab names the page and the company' }).toBe(`${W.page} · ${A_NAME}`);
      await openNav(page);
      await expect(navItems(page).filter({ hasText: /^\s*Company\s*$/ }), 'the menu marks Company as the page').toHaveAttribute('aria-current', 'page');
    }
  });

  test('AC-B1 An Administrator who is also HR has "Company" first in Settings in the HR frame; it opens /admin/company; their landing is still HR home', async ({ page, signIn, cognito, company, modules, details }) => {
    await enter({ page, signIn, cognito, company, modules, details }, P.adminHrA);
    expect(pathOf(page), 'lands on HR home').toBe('/hr');
    await openNav(page);
    const settings = await groupItems(page, 'Settings');
    // Child lock nh-397-page (NH-397 step B, MT-11): "Set-up" is first in Settings, so "Company" is second.
    expect(settings.slice(0, 2), `the HR frame's Settings starts with Set-up, then Company: ${settings.join(', ')}`).toEqual(['Set-up', W.page]);
    await navItems(page).filter({ hasText: /^\s*Company\s*$/ }).click();
    await expect.poll(() => pathOf(page)).toBe(SCREEN);
    await expect(page.getByRole('heading', { level: 1, name: W.page, exact: true })).toBeVisible();
    await expect(detailsCard(page)).toBeVisible();
  });

  // ================================================================ AC-B2
  test('AC-B2 The view: "Company details" with its note, the five labels in order with their values (country and size in words), "Not added yet" for each empty one; one details read; no "Naleko People" on the page', async ({ page, signIn, cognito, company, modules, details }) => {
    const w = { page, signIn, cognito, company, modules, details };
    for (const [p, own] of [[P.adminA, 'A'], [P.adminB, 'B']] as const) {
      await forgetSignIn(page);
      const before = details!.gets().length;
      await enter(w, p);
      await openPage(page);
      await expect.poll(() => viewRows(page), { message: `${p.givenName}: the five rows` }).toEqual(rowsOf(CARDS[own].details));
      await expect(detailsCard(page).getByText(W.cardNote, { exact: true }), 'the card\'s note').toBeVisible();
      await expect(editButton(page), 'one Edit button').toHaveCount(1);
      await expect(main(page).locator('input, select'), 'the view has no fields').toHaveCount(0);
      expect(details!.gets().length - before, `${p.givenName}: one GET ${DETAILS_PATH} for the page`).toBe(1);
      const call = details!.gets().at(-1)!;
      expect(call.url.search, 'the read names nothing (no company in the query)').toBe('');
      expect(Object.keys(call.headers).filter((h) => !BROWSER_HEADERS.test(h)).sort(), 'only the sign-in token goes with it').toEqual(['authorization']);
      expect(call.headers['authorization'], 'an ID token').toMatch(/^Bearer eyJ/);
      expect(await main(page).innerText(), `no "${PRODUCT}" in the page`).not.toContain(PRODUCT);
    }
  });

  // ================================================================ AC-B3
  test('AC-B3 Edit shows the five fields with today\'s values; Save sends one PATCH with version and the five fields and nothing else; the view shows the new values and "Company details saved"; the frame, the phone home link and the tab show the new name at once with no second GET /v1/company', async ({ page, signIn, cognito, company, modules, details }) => {
    await enter({ page, signIn, cognito, company, modules, details }, P.adminA);
    await openPage(page);
    const companyReads = company!.gets().length;
    await editButton(page).click();
    await expect(input(page, 'Company name'), 'Company name holds today\'s name').toHaveValue(A_NAME);
    await expect(input(page, 'Company name'), 'Company name is marked required (spec: "Company name (text, required)")').toHaveAttribute('required');
    for (const other of ['Registration number', 'Address'] as const) await expect(input(page, other), `${other} is not marked required`).not.toHaveAttribute('required');
    expect(await chosen(input(page, 'Country')), 'Country shows South Africa').toBe('South Africa');
    expect(await optionWords(input(page, 'Country')), 'the country choices').toEqual(['South Africa', 'Zimbabwe', 'Zambia']);
    await expect(input(page, 'Registration number'), 'empty registration number').toHaveValue('');
    await expect(input(page, 'Address')).toHaveValue(A_ADDRESS);
    expect(await chosen(input(page, 'Company size')), 'Company size shows the band in words').toBe(SIZE['SMALL']);
    expect(await optionWords(input(page, 'Company size')), 'the four bands, and no "Choose a range." when the card has a size').toEqual(Object.values(SIZE));

    const NEW = 'Kestrel Cold Chain';
    await input(page, 'Company name').fill(NEW);
    await input(page, 'Country').selectOption({ label: 'Zambia' });
    await input(page, 'Registration number').fill('2021/654321/07');
    await saveButton(page).click();
    await expect.poll(() => details!.patches().length, { message: 'one PATCH' }).toBe(1);
    await expect(editButton(page), 'the view is back').toBeVisible();
    await page.waitForTimeout(300);
    expect(details!.patches(), 'exactly one PATCH').toHaveLength(1);
    const call = details!.patches()[0]!;
    const body = JSON.parse(call.rawBody ?? 'null') as Record<string, unknown>;
    expect(Object.keys(body).sort(), 'the body is version and the five fields, nothing else (no company id)').toEqual(['address', 'country', 'name', 'registration_number', 'size', 'version']);
    expect(body['version'], 'the version the page read').toBe(3);
    expect([body['name'], body['country'], body['registration_number'], body['address'], body['size']], 'the five fields as typed').toEqual([NEW, 'ZM', '2021/654321/07', A_ADDRESS, 'SMALL']);
    expect(call.url.search, 'no query').toBe('');
    expect(Object.keys(call.headers).filter((h) => !BROWSER_HEADERS.test(h)).sort(), 'no header but the sign-in token and the content type').toEqual(['authorization', 'content-type']);
    expect(call.status, 'the stand-in saved it').toBe(200);

    await expect.poll(() => viewRows(page), { message: 'the view shows the saved values' }).toEqual(rowsOf({ ...CARDS.A.details, name: NEW, country: 'ZM', registration_number: '2021/654321/07' }));
    await expect(page.getByText(W.saved, { exact: true }), `"${W.saved}"`).toBeVisible();
    await expect.poll(() => page.title(), { message: 'the tab follows the new name at once' }).toBe(`${W.page} · ${NEW}`);
    if (isPhone(page)) {
      await expect(page.getByRole('banner').getByRole('link', { name: `${NEW} home`, exact: true }), 'the phone top bar\'s home link names the new company').toBeVisible();
    } else {
      await expect(page.getByRole('navigation', { name: 'Main' }).locator('.pp-side-navigation__header .pp-company-logo'), 'the side menu shows the new name').toHaveText(NEW);
    }
    await expect(page.getByRole('banner').getByRole('link', { name: `${A_NAME} home`, exact: true }), 'the old name is gone from the top bar').toHaveCount(0);
    expect(company!.gets().length, 'no second GET /v1/company (D-391.10; nh-388 AC-A12)').toBe(companyReads);
    expect(details!.gets().length, 'no second details read: the save answer is shown').toBe(1);

    // A second save sends the version the first save answered with (a stale one would be refused by the server for every second save).
    await editButton(page).click();
    await input(page, 'Address').fill('2 Harbour Road, Durban');
    await saveButton(page).click();
    await expect.poll(() => details!.patches().length, { message: 'a second PATCH' }).toBe(2);
    expect(JSON.parse(details!.patches()[1]!.rawBody ?? 'null')['version'], 'the second save sends the version the first save answered with (4)').toBe(4);
    expect(details!.patches()[1]!.status, 'the stand-in saved the second one too').toBe(200);
  });

  test('AC-B3 A save that does not change the name leaves the frame alone; Cancel brings back the view unchanged and sends nothing', async ({ page, signIn, cognito, company, modules, details }) => {
    await enter({ page, signIn, cognito, company, modules, details }, P.adminA);
    await openPage(page);
    await editButton(page).click();
    await input(page, 'Company name').fill('Somebody Else Holdings');
    await input(page, 'Address').fill('1 Nowhere Lane');
    await cancelButton(page).click();
    await expect(editButton(page), 'the view is back').toBeVisible();
    await expect(editButton(page), 'focus goes back to Edit').toBeFocused();
    expect(await viewRows(page), 'the view is unchanged').toEqual(rowsOf(CARDS.A.details));
    expect(details!.patches(), 'Cancel sends nothing').toHaveLength(0);
    await editButton(page).click();
    await expect(input(page, 'Company name'), 'Edit again starts from the saved values').toHaveValue(A_NAME);
    await input(page, 'Address').fill('7 Harbour Road, Gqeberha, 6001');
    await saveButton(page).click();
    await expect.poll(() => viewRows(page)).toEqual(rowsOf({ ...CARDS.A.details, address: '7 Harbour Road, Gqeberha, 6001' }));
    expect(await page.title(), 'the tab keeps the name').toBe(`${W.page} · ${A_NAME}`);
  });

  // ================================================================ AC-B4
  test('AC-B4 A 400 shows each of the server\'s messages under its field and keeps the typing; a 409 shows the latest values and "Someone else changed this. Here is the latest."; a 500 or no network shows the could-not-save line and keeps the typing', async ({ page, signIn, cognito, company, modules, details }) => {
    await enter({ page, signIn, cognito, company, modules, details }, P.adminA);
    await openPage(page);
    // 400: two problems at once (step A's own words).
    await editButton(page).click();
    const LONG_REG = 'R'.repeat(41);
    await input(page, 'Company name').fill('12345');
    await input(page, 'Registration number').fill(LONG_REG);
    await saveButton(page).click();
    await expect.poll(() => details!.patches().at(-1)?.status, { message: 'the stand-in answered 400' }).toBe(400);
    await expect(fieldOf(page, 'Company name'), 'the name\'s message under the name').toContainText('Check the company name');
    await expect(fieldOf(page, 'Registration number'), 'the number\'s message under the number').toContainText('Use 40 characters or fewer');
    await expect(fieldOf(page, 'Company name'), 'not the number\'s message').not.toContainText('Use 40 characters or fewer');
    await expect(input(page, 'Company name'), 'the typing stays').toHaveValue('12345');
    await expect(input(page, 'Registration number')).toHaveValue(LONG_REG);
    await expect(input(page, 'Company name')).toHaveAttribute('aria-invalid', 'true');
    await expect(page.getByText(W.saved, { exact: true }), 'no saved flag').toHaveCount(0);
    await cancelButton(page).click();

    // 409: someone else saved in between.
    details!.changeElsewhere('A', { address: '99 Other Road, Durban, 4001' });
    await editButton(page).click();
    await input(page, 'Address').fill('5 Mine Road, Cape Town, 8001');
    await saveButton(page).click();
    await expect.poll(() => details!.patches().at(-1)?.status, { message: 'the stand-in answered 409' }).toBe(409);
    await expect(detailsCard(page).getByText(W.changed, { exact: true }), W.changed).toBeVisible();
    await expect.poll(() => viewRows(page), { message: 'the view shows the latest, not what was typed' }).toEqual(rowsOf({ ...CARDS.A.details, address: '99 Other Road, Durban, 4001' }));
    await expect(page.getByText(W.saved, { exact: true })).toHaveCount(0);
    expect(details!.cards.A.details.address, 'nothing overwrote the other save').toBe('99 Other Road, Durban, 4001');
    await expect(changesCard(page), 'the Changes list shows the other save').toContainText('Mpho Ndaba');

    // 500 and offline: the typing stays.
    for (const mode of ['fail', 'offline'] as const) {
      details!.writeMode = mode;
      await editButton(page).click();
      await input(page, 'Address').fill(`3 Kept Street (${mode})`);
      await saveButton(page).click();
      await expect(detailsCard(page).getByText(W.failed, { exact: true }), `${mode}: ${W.failed}`).toBeVisible();
      await expect(input(page, 'Address'), `${mode}: the typing stays`).toHaveValue(`3 Kept Street (${mode})`);
      await expect(saveButton(page), `${mode}: Save can be pressed again`).toBeEnabled();
      await expect(page.getByText(W.saved, { exact: true })).toHaveCount(0);
      expect(await main(page).innerText(), `${mode}: none of the server's words`).not.toMatch(/Something went wrong|internetdisconnected/);
      await cancelButton(page).click();
    }
    details!.writeMode = 'ok';
    expect(details!.cards.A.details.address, 'no failed save changed the card').toBe('99 Other Road, Durban, 4001');

    // A 400, then a good save: the old messages do not come back on the next Edit.
    await editButton(page).click();
    await input(page, 'Company name').fill('12345');
    await saveButton(page).click();
    await expect(fieldOf(page, 'Company name'), 'the 400 again').toContainText('Check the company name');
    await input(page, 'Company name').fill(A_NAME);
    await input(page, 'Address').fill('7 Good Save Road, Cape Town, 8001');
    await saveButton(page).click();
    await expect(page.getByText(W.saved, { exact: true }), 'the good save').toBeVisible();
    await editButton(page).click();
    await expect(fieldOf(page, 'Company name'), 'no old message after a good save').not.toContainText('Check the company name');
    await expect(input(page, 'Company name'), 'not marked wrong after a good save').not.toHaveAttribute('aria-invalid', 'true');
    await cancelButton(page).click();
  });

  // ================================================================ AC-B5
  test('AC-B5 Changes: heading and note; the lines newest first with one line per changed field, the actor\'s name, "An Administrator" for no name, "Naleko" for the created line, and the time; "No changes yet" when there are none; a save adds its lines at the top', async ({ page, signIn, cognito, company, modules, details }) => {
    const w = { page, signIn, cognito, company, modules, details };
    await enter(w, P.adminA);
    await openPage(page);
    await expect(changesCard(page).getByText(W.changesNote, { exact: true }), 'the note').toBeVisible();
    await expect(changesCard(page).locator('ul[ppAuditLog] > li[ppAuditEvent]'), 'one audit row per changed field').toHaveCount(A_LINES.length);
    const got = await changeLines(page);
    // Lines of one save share a time: their order between them is free.
    const key = (l: string[]) => l.join(' | ');
    expect(got.map((l) => l[0]), 'newest first (times)').toEqual(A_LINES.map((l) => l[0]));
    expect(got.map(key).sort(), 'the lines').toEqual(A_LINES.map(key).sort());
    for (const li of await changesCard(page).locator('li[ppAuditEvent]').all()) await expect(li.locator('.pp-audit-event__where'), 'where: Company').toHaveText('Company');
    expect(await changesCard(page).innerText(), 'no id, sub or code in the list').not.toMatch(/onboarding_call|SMALL|\bZA\b|\bZW\b|HISTORY#|ten_/);

    // A save adds its line at the top, with the saver's name; the created line follows the new name.
    await editButton(page).click();
    await input(page, 'Company name').fill('Kestrel Cold Chain');
    await saveButton(page).click();
    await expect.poll(async () => (await changeLines(page))[0]?.slice(1), { message: 'the new line is first' }).toEqual([fullName(P.adminA), `changed the company name from "${A_NAME}" to "Kestrel Cold Chain"`]);
    await expect.poll(async () => (await changeLines(page)).at(-1)?.slice(1), { message: 'the created line names the company as it is now' }).toEqual([W.naleko, 'created Kestrel Cold Chain after the onboarding call']);

    // Company B has no lines.
    await forgetSignIn(page);
    await enter(w, P.adminB);
    await openPage(page);
    await expect(changesCard(page).getByText(W.noChanges, { exact: true }), W.noChanges).toBeVisible();
    await expect(changesCard(page).locator('li'), 'no lines').toHaveCount(0);
  });

  // ================================================================ AC-B6
  test('AC-B6 HR, HR with a tick, a manager, an employee and a guest with HR: no "Company" entry in any frame; /admin/company sends them where the admin guard does today; no details call', async ({ page, signIn, cognito, company, modules, details }) => {
    const w = { page, signIn, cognito, company, modules, details };
    for (const p of [P.hrA, P.hrTickA, P.managerEmpA, P.empA, P.guestHrA]) {
      await forgetSignIn(page);
      await enter(w, p);
      await openNav(page);
      expect(await groupItems(page, 'Settings'), `${p.givenName}: no Company in Settings`).not.toContain(W.page);
      await expect(navItems(page).filter({ hasText: /^\s*Company\s*$/ }), `${p.givenName}: no Company item`).toHaveCount(0);
      expect(await page.locator(`a[href="${SCREEN}"]`).count(), `${p.givenName}: no link to ${SCREEN}`).toBe(0);
      await page.goto(SCREEN);
      await expect.poll(() => pathOf(page), { message: `${p.givenName} is sent to ${p.lands}` }).toBe(p.lands);
      await expect(main(page).locator('h1').first()).toBeVisible();
      await expect(page.getByRole('heading', { name: W.card, exact: true }), `${p.givenName}: no details card`).toHaveCount(0);
    }
    expect(details!.calls.filter((c) => c.method !== 'OPTIONS'), 'no details call for any of them').toEqual([]);
  });

  // ================================================================ AC-B7
  test('AC-B7 A company B Administrator sees B\'s values only; signing out as A and in as B with B\'s answer held back shows none of A\'s values at any moment', async ({ page, signIn, cognito, company, modules, details }) => {
    const w = { page, signIn, cognito, company, modules, details };
    await enter(w, P.adminB);
    await openPage(page);
    expect(await viewRows(page), 'B\'s own values').toEqual(rowsOf(CARDS.B.details));
    const text = await main(page).innerText();
    for (const v of A_VALUES) expect(text, `none of A's values: ${v}`).not.toContain(v);
    // B's card has no size: Edit offers "Choose a range." as the empty choice (W-391.6), and shows B's own values.
    await editButton(page).click();
    await expect(input(page, 'Company name')).toHaveValue(B_NAME);
    await expect(input(page, 'Registration number')).toHaveValue('120034567');
    expect(await chosen(input(page, 'Country')), 'B is in Zambia').toBe('Zambia');
    expect(await chosen(input(page, 'Company size')), 'no size yet: "Choose a range."').toBe(W.chooseRange);
    expect(await optionWords(input(page, 'Company size')), 'the empty choice and the four bands').toEqual([W.chooseRange, ...Object.values(SIZE)]);
    await cancelButton(page).click();

    await forgetSignIn(page);
    await enter(w, P.adminA);
    await openPage(page);
    await expect.poll(() => viewRows(page)).toEqual(rowsOf(CARDS.A.details));
    await signOut(page);
    await watchFor(page, A_VALUES);
    details!.readMode = 'hold';
    await enter(w, P.adminB, { here: true });
    await viaMenu(page);
    await expect.poll(() => details!.heldCount(), { message: 'B\'s read is on its way' }).toBe(1);
    await page.waitForTimeout(500);
    details!.release();
    await expect.poll(() => viewRows(page), { message: 'B\'s values arrive' }).toEqual(rowsOf(CARDS.B.details));
    await page.waitForTimeout(300);
    expect(await seen(page), 'none of A\'s values showed at any moment after A signed out').toEqual([]);
  });

  test('AC-B7 A\'s read still on its way when A signs out is dropped: B, signed in on the same page, never sees A\'s values', async ({ page, signIn, cognito, company, modules, details }) => {
    const w = { page, signIn, cognito, company, modules, details };
    await enter(w, P.adminA);
    details!.readMode = 'hold';
    await viaMenu(page);
    await expect.poll(() => details!.heldCount(), { message: 'A\'s read is on its way' }).toBe(1);
    await signOut(page);
    await watchFor(page, A_VALUES);
    await enter(w, P.adminB, { here: true });
    await viaMenu(page);
    await expect.poll(() => details!.heldCount(), { message: 'B\'s read is on its way too' }).toBe(2);
    details!.release();
    await expect.poll(() => viewRows(page), { message: 'B\'s values' }).toEqual(rowsOf(CARDS.B.details));
    await page.waitForTimeout(500);
    expect(await viewRows(page), 'still B\'s values').toEqual(rowsOf(CARDS.B.details));
    expect(await seen(page), 'none of A\'s values showed at any moment').toEqual([]);
  });

  // ================================================================ AC-B8
  test('AC-B8 Layout: Changes beside the details at 1280 and below them at 390; every heading, field and button (Edit, Save, Cancel, Try again) visible and not under the top bar; a 100-character name wraps and nothing scrolls sideways; axe finds no serious or critical issue in view, edit and error states; the page uses the design system parts', async ({ page, signIn, cognito, company, modules, details }) => {
    const LONG = `Kestrel Freight and Cold Chain Logistics of the Western Cape and the Eastern Cape Holdings Group Ltd`.slice(0, 100);
    expect(LONG.length).toBe(100);
    details!.cards.A.details.name = LONG;
    await enter({ page, signIn, cognito, company, modules, details }, P.adminA);
    await openPage(page);
    const sideways = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    const bar = async () => (isPhone(page) ? (await page.locator('pp-top-navigation').boundingBox())! : { y: 0, height: 0 });
    const fits = async (l: Locator, what: string) => {
      await l.scrollIntoViewIfNeeded();
      await expect(l, `${what}: visible`).toBeVisible();
      const b = (await l.boundingBox())!;
      const t = await bar();
      expect(b.y, `${what}: not under the top bar`).toBeGreaterThanOrEqual(t.y + t.height - 1);
      expect(b.x + b.width, `${what}: inside the screen`).toBeLessThanOrEqual((page.viewportSize()?.width ?? 1280) + 1);
      expect(b.x, `${what}: inside the screen`).toBeGreaterThanOrEqual(-1);
    };
    const d = (await detailsCard(page).boundingBox())!;
    const c = (await changesCard(page).boundingBox())!;
    if (isPhone(page)) expect(c.y, 'at 390 Changes sits below the details').toBeGreaterThanOrEqual(d.y + d.height - 1);
    else {
      expect(c.x, 'at 1280 Changes sits beside the details, to the right').toBeGreaterThanOrEqual(d.x + d.width - 1);
      expect(Math.abs(c.y - d.y), 'at 1280 both start at the same height').toBeLessThanOrEqual(4);
    }
    for (const h of [page.getByRole('heading', { level: 1, name: W.page, exact: true }), page.getByRole('heading', { name: W.card, exact: true }), page.getByRole('heading', { name: W.changes, exact: true })]) await fits(h, `heading ${await h.innerText()}`);
    const nameCell = detailsCard(page).locator('dd').first();
    await expect(nameCell).toHaveText(LONG);
    const nb = (await nameCell.boundingBox())!;
    expect(nb.x + nb.width, 'the long name stays inside the screen').toBeLessThanOrEqual((page.viewportSize()?.width ?? 1280) + 1);
    if (isPhone(page)) expect(nb.height, 'the long name wraps onto more than one line at 390').toBeGreaterThan(30);
    expect(await sideways(), 'nothing scrolls sideways (view)').toBeLessThanOrEqual(0);
    await fits(editButton(page), 'Edit');
    const serious = async (what: string) => {
      const r = await new AxeBuilder({ page }).include('main').analyze();
      expect(r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.impact}: ${v.id}`), `axe, ${what}`).toEqual([]);
    };
    await serious('view');
    await editButton(page).click();
    for (const l of LABELS) await fits(input(page, l), `field ${l}`);
    await fits(saveButton(page), 'Save');
    await fits(cancelButton(page), 'Cancel');
    expect(await sideways(), 'nothing scrolls sideways (edit)').toBeLessThanOrEqual(0);
    await serious('edit');
    details!.writeMode = 'fail';
    await saveButton(page).click();
    await expect(detailsCard(page).getByText(W.failed, { exact: true })).toBeVisible();
    await serious('could not save');
    details!.writeMode = 'ok';
    await input(page, 'Company name').fill('');
    await saveButton(page).click();
    await expect(fieldOf(page, 'Company name')).toContainText('Enter the company name.');
    await serious('a field problem');
    await cancelButton(page).click();
    // The load failure state, with its Try again.
    details!.readMode = 'fail';
    await page.goto(SCREEN);
    const again = main(page).getByRole('button', { name: W.tryAgain, exact: true });
    await fits(again, 'Try again');
    await serious('could not load');
    if (!isPhone(page)) {
      const app = join(REPO, 'pepla-web', 'src', 'app');
      const routes = readFileSync(join(app, 'app.routes.ts'), 'utf8');
      const m = routes.match(/path:\s*'company'[^\n]*?import\('(\.\/[^']+)'\)/);
      expect(m, 'the company route under admin loads a page').not.toBeNull();
      const src = readFileSync(join(app, `${m![1]!.replace(/^\.\//, '')}.ts`), 'utf8');
      for (const tag of ['<pp-page-header', '<pp-section-card', 'ppAuditLog', 'ppAuditEvent']) expect.soft(src, `uses ${tag}`).toContain(tag);
      const v = spawnSync(process.execPath, [join(REPO, 'pepla-web', 'scripts', 'verify-design.mjs')], { cwd: join(REPO, 'pepla-web'), encoding: 'utf8', timeout: 120_000 });
      expect(v.status, `verify:design passes (${(v.stdout + v.stderr).slice(-500)})`).toBe(0);
    }
  });

  // ================================================================ AC-B9
  test('AC-B9 A failed read shows "Company details could not be loaded." and Try again, which reads again; a skeleton shows while it loads; none of the server\'s words', async ({ page, signIn, cognito, company, modules, details }) => {
    await enter({ page, signIn, cognito, company, modules, details }, P.adminA);
    for (const mode of ['fail', 'forbidden', 'offline'] as const) {
      details!.readMode = mode;
      const before = details!.gets().length;
      await page.goto(SCREEN);
      await expect(main(page).getByText(W.loadFail, { exact: true }), `${mode}: ${W.loadFail}`).toBeVisible();
      await expect(page.getByRole('heading', { name: W.card, exact: true }), `${mode}: no details card`).toHaveCount(0);
      await expect(editButton(page), `${mode}: no Edit`).toHaveCount(0);
      expect(await main(page).innerText(), `${mode}: none of the server's words`).not.toMatch(/Something went wrong|Forbidden|internetdisconnected/);
      details!.readMode = 'hold';
      await main(page).getByRole('button', { name: W.tryAgain, exact: true }).click();
      await expect.poll(() => details!.gets().length - before, { message: `${mode}: Try again reads again` }).toBe(2);
      await expect(main(page).locator('pp-skeleton-group, pp-skeleton').first(), `${mode}: a skeleton while it loads`).toBeVisible();
      await expect(main(page).getByText(W.loadFail, { exact: true }), `${mode}: the failure line goes while it reads again`).toHaveCount(0);
      details!.release();
      await expect.poll(() => viewRows(page), { message: `${mode}: the details after Try again` }).toEqual(rowsOf(CARDS.A.details));
    }
  });

  // ================================================================ AC-B10
  test('AC-B10 Users and roles and Ask Batsi still open as before for an Administrator, from the menu and by address, after the Company page; only the Company page reads the details', async ({ page, signIn, cognito, company, modules, details }) => {
    const calls = apiCalls(page);
    await enter({ page, signIn, cognito, company, modules, details }, P.adminA);
    await expect(page.getByRole('heading', { level: 1, name: 'Ask Batsi', exact: true })).toBeVisible();
    expect(calls.filter((c) => c.endsWith(DETAILS_PATH)), 'Ask Batsi (the landing) reads no details').toEqual([]);
    await viaMenu(page);
    await expect.poll(() => viewRows(page)).toEqual(rowsOf(CARDS.A.details));
    await openNav(page);
    await navItems(page).filter({ hasText: /^\s*Users and roles\s*$/ }).click();
    await expect.poll(() => pathOf(page)).toBe('/admin/users');
    await expect(page.getByRole('heading', { level: 1, name: 'Users and roles', exact: true })).toBeVisible();
    await openNav(page);
    await navItems(page).filter({ hasText: /^\s*Ask Batsi\s*$/ }).click();
    await expect.poll(() => pathOf(page)).toBe('/admin/ask-batsi');
    await expect(page.getByRole('heading', { level: 1, name: 'Ask Batsi', exact: true })).toBeVisible();
    await page.goto('/admin/users');
    await expect(page.getByRole('heading', { level: 1, name: 'Users and roles', exact: true })).toBeVisible();
    await page.waitForTimeout(300);
    expect(calls.filter((c) => c.endsWith(DETAILS_PATH)), 'one details read, by the Company page only').toEqual([`GET ${DETAILS_PATH}`]);
  });

  // ================================================================ AC-B11 (NH-392 spec, note (d) / F-12)
  test('AC-B11 A save answer that arrives after a sign-out is dropped: A saves a new name with the answer held back, signs out, B signs in on the same page (B\'s read held back too), then A\'s 200 arrives: B\'s frame and tab never show A\'s new name and no "Company details saved" flag shows', async ({ page, signIn, cognito, company, modules, details }) => {
    const w = { page, signIn, cognito, company, modules, details };
    const NEW = 'Kestrel Renamed Late';
    await enter(w, P.adminA);
    await viaMenu(page);
    await expect.poll(() => viewRows(page)).toEqual(rowsOf(CARDS.A.details));
    await editButton(page).click();
    await input(page, 'Company name').fill(NEW);
    details!.writeMode = 'hold';
    await saveButton(page).click();
    await expect.poll(() => details!.heldCount(), { message: 'A\'s save is on its way' }).toBe(1);
    await signOut(page);
    await watchFor(page, [NEW, W.saved]);
    details!.readMode = 'hold';
    await enter(w, P.adminB, { here: true });
    await viaMenu(page);
    await expect.poll(() => details!.heldCount(), { message: 'B\'s read is on its way too' }).toBe(2);
    details!.release('writes');
    await expect.poll(() => details!.patches()[0]?.status, { message: 'A\'s save answered 200' }).toBe(200);
    await page.waitForTimeout(700);
    details!.release();
    await expect.poll(() => viewRows(page), { message: 'B\'s values' }).toEqual(rowsOf(CARDS.B.details));
    await page.waitForTimeout(500);
    expect(await seen(page), 'neither A\'s new name nor the saved flag showed at any moment').toEqual([]);
    expect(await page.title(), 'B\'s tab').toBe(`${W.page} · ${B_NAME}`);
    expect(company!.answers.B.name, 'B\'s frame name is B\'s').toBe(B_NAME);
  });
});
