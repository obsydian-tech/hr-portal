import AxeBuilder from '@axe-core/playwright';
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { Locator, Page, Request } from '@playwright/test';
import { REPO } from './support/infra-harness';
import { ON_DEV, expect, test as base, type Login } from './support/fixtures';
import type { CognitoFake, FakeAccount } from './support/cognito-fake';
import { ModulesFake } from './support/mod-02/modules-fake';
import { listOf } from './support/onb-06/documents-fake';
import { MyDetailsFake, NOT_FOUND, details, type Details } from './support/nh-372/me-fake';
import { forgetSignIn } from './support/sign-in-again';

/**
 * NH-372 step B (ER-08) the employee's own page: /me (spec onboarding-cards/specs/NH-372.md, AC-13 to AC-21; AC-22 is dropped, check F-6).
 * Every test opens the app against stand-ins at 1280 and 390: the My details stand-in (support/nh-372/me-fake.ts, D-372.7, D-372.9, D-372.11) and
 * the older ONB-05 and ONB-06 stand-ins every employee page has (support/fixtures.ts). The server is step A (nh-372.spec.ts).
 * The words marked "to confirm" (W-372.2, W-372.3, W-372.4, W-372.6) are tested as written; if Iggie changes one, a child lock moves that line.
 * Nothing here calls AWS, Bedrock or any paid AI.
 */
type Fixtures = { mine: MyDetailsFake | null; modules: ModulesFake | null };
const test = base.extend<Fixtures>({
  mine: [async ({ context }, use) => { if (ON_DEV) return use(null); const f = new MyDetailsFake(); await f.install(context); await use(f); }, { auto: true }],
  modules: [async ({ context, cognito }, use) => { if (ON_DEV) return use(null); const f = new ModulesFake((e) => cognito!.subOf(e)); await f.install(context); await use(f); }, { auto: true }],
});
const screen = () => test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the stand-ins (AC-22 dropped, check F-6).');
const isPhone = (page: Page) => (page.viewportSize()?.width ?? 1280) < 768;
const main = (page: Page) => page.locator('main');
const sidebar = (page: Page) => page.getByRole('navigation', { name: 'Main', exact: true });
const heading = (page: Page, name: string) => main(page).getByRole('heading', { name, exact: true });
/** The card a heading names (a section card or a plain card). */
const card = (page: Page, name: string) => main(page).locator('pp-section-card, pp-card').filter({ has: page.getByRole('heading', { name, exact: true }) });
/** The value cell of a row in a description list. */
const row = (scope: Locator, term: string): Locator => scope.locator('dt').filter({ hasText: new RegExp(`^\\s*${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`) }).locator('xpath=following-sibling::dd[1]');
const show = (scope: Locator) => scope.getByRole('button', { name: /^Show\b/ });
const clean = (s: string) => s.replace(/\s+/g, ' ').trim();
const text = async (l: Locator) => clean(await l.innerText());

const NOT_HELD = 'Not on the record yet';
const ID = '9407145012088';
const TAX = '0123452210';
const BANK = { bank: 'FNB', branch: '250655', type: 'Cheque', account_number: '62001234417' };
const SECRETS = { id_number: ID, tax_number: TAX, bank_account: BANK, salary: { currency: 'ZAR', effective_from: '2026-09-01', amounts: [{ period: 'month', value: '32000.00' }] } };
const CHANGED = 'Someone else changed this. Here is the latest.';
const FAILED = 'This could not be saved. Your changes are still here. Try again.';
const ADMIN = { email: 'nomsa.dlamini@sunbird-bakery.co.za', givenName: 'Nomsa', familyName: 'Dlamini', groups: ['admin'], password: 'winter-protea-2026' };

async function signInAs(page: Page, signIn: any, cognito: CognitoFake | null, modules: ModulesFake | null, who: Login, lands: RegExp): Promise<void> {
  if (cognito && cognito.subOf(who.email) === undefined) cognito.addAccount(who as unknown as FakeAccount);
  modules?.assign(who.email, 'A');
  await signIn.open();
  await signIn.signInAs(who);
  await expect(page).toHaveURL(lands, { timeout: 20_000 });
}
/** Sign in as the employee and open /me by its address (a fresh app, so nothing is cached from /start). */
async function openMe(page: Page, signIn: any, cognito: CognitoFake | null, modules: ModulesFake | null, employee: Login): Promise<void> {
  await signInAs(page, signIn, cognito, modules, employee, /\/start$/);
  await page.goto('/me');
}
async function openSidebar(page: Page): Promise<void> {
  const menu = page.getByRole('button', { name: 'Open menu', exact: true });
  if (isPhone(page) || (await menu.isVisible())) {
    await expect(async () => {
      const box = await sidebar(page).boundingBox();
      if (!box || box.x < 0 || box.x + box.width <= 0) await menu.click();
      await page.waitForTimeout(400);
      const now = await sidebar(page).boundingBox();
      expect(now && now.x >= 0 && now.x < 390, 'the drawer is on screen').toBe(true);
    }).toPass({ timeout: 15_000 });
  }
  await expect(sidebar(page)).toBeVisible();
}
const loaded = (page: Page) => expect(page.getByRole('heading', { level: 1 }), 'the page has loaded').toBeVisible({ timeout: 15_000 });

test.describe('NH-372 My details page (1280 and 390)', () => {
  test('AC-13 Getting there: the employee sidebar shows Today, My onboarding, then Records with My details (marked on /me); the My details tile opens /me; title "My details · Naleko People"; HR\'s and Admin\'s sidebars have no My details; HR or signed-out at /me are sent where employeeGuard sends them, with no /v1/me/details call; one GET per open', async ({ page, signIn, cognito, modules, mine, employee, hr }) => {
    screen();
    await signInAs(page, signIn, cognito, modules, employee, /\/start$/);
    await openSidebar(page);
    await expect(sidebar(page).getByRole('link'), 'Today, My onboarding, then My details').toHaveText(['Today', 'My onboarding', 'My details']);
    const records = sidebar(page).getByText('Records', { exact: true });
    await expect(records, 'under the group "Records" (W-372.6)').toBeVisible();
    const link = sidebar(page).getByRole('link', { name: 'My details', exact: true });
    expect(await records.evaluate((h, l) => !!(h.compareDocumentPosition(l as Node) & Node.DOCUMENT_POSITION_FOLLOWING), await link.elementHandle()), 'My details comes after the Records heading').toBe(true);
    await expect(link).toHaveAttribute('href', '/me');
    await link.click();
    await expect(page).toHaveURL(/\/me$/);
    await loaded(page);
    await expect(page, 'browser title').toHaveTitle('My details · Naleko People');
    await openSidebar(page);
    await expect(sidebar(page).getByRole('link', { name: 'My details', exact: true }), 'marked on /me').toHaveAttribute('aria-current', 'page');
    if (isPhone(page)) await page.keyboard.press('Escape');
    // The launcher's tile.
    await page.goto('/start');
    const trigger = page.locator('pp-top-navigation').getByRole('button', { name: 'Modules', exact: true });
    await trigger.click();
    const tile = page.getByRole('dialog', { name: 'Modules', exact: true }).locator('[data-module="records"]');
    await expect(tile, 'the employee\'s tile reads My details').toContainText('My details');
    await tile.click();
    await expect(page, 'and opens /me').toHaveURL(/\/me$/);
    await loaded(page);
    // One GET per open.
    const before = mine!.gets().length;
    await page.reload();
    await loaded(page);
    await page.waitForTimeout(500);
    expect(mine!.gets().length - before, 'one GET per page open').toBe(1);
    // HR: no My details, and /me sends them away with no call.
    await forgetSignIn(page);
    await signInAs(page, signIn, cognito, modules, hr, /\/hr$/);
    await openSidebar(page);
    await expect(sidebar(page).getByRole('link', { name: 'My details', exact: true }), 'HR\'s sidebar has no My details').toHaveCount(0);
    await expect(sidebar(page).getByRole('link', { name: 'People', exact: true }), 'HR\'s Records still holds People').toBeVisible();
    if (isPhone(page)) await page.keyboard.press('Escape');
    const calls = mine!.calls.length;
    await page.goto('/me');
    await expect(page, 'HR is sent where employeeGuard sends them').not.toHaveURL(/\/me$/);
    await page.waitForTimeout(400);
    expect(mine!.calls.length, 'with no /v1/me/details call').toBe(calls);
    // An Admin.
    await forgetSignIn(page);
    await signInAs(page, signIn, cognito, modules, ADMIN as unknown as Login, /\/admin\/ask-batsi$/);
    await openSidebar(page);
    await expect(sidebar(page).getByRole('link', { name: 'My details', exact: true }), 'an Admin\'s sidebar has no My details').toHaveCount(0);
    // Signed out.
    await forgetSignIn(page);
    await page.goto('/me');
    await expect(page, 'signed out: to the sign-in page').toHaveURL(/\/sign-in/);
    await page.waitForTimeout(300);
    expect(mine!.calls.length, 'with no /v1/me/details call').toBe(calls);
  });

  test('AC-14 What it shows: the header and six sections in the kit\'s order and words, blank parts left out, "Not on the record yet" and no Show for what is not held, the sign-in email with plain "Ask HR to change this", the note, contact lines or W-372.2, Job with Since and Started/Starts at the SAST edge, Documents from /v1/me/documents (names and states, the empty line on 404, the failure line and Try again); no bank change, request, status, staff number, location, history or Who pressed Show', async ({ page, signIn, cognito, modules, mine, myDocuments, employee }) => {
    screen();
    mine!.details = details();
    myDocuments!.answer = listOf({ NATIONAL_ID: 'ACCEPTED', BANK_CONFIRMATION: 'WITH_HR', MATRIC_CERTIFICATE: 'SENT_BACK' });
    await openMe(page, signIn, cognito, modules, employee);
    await loaded(page);
    await expect(page.getByRole('heading', { level: 1 }), 'the name: preferred, then last').toHaveText('Thandi Mokoena');
    await expect(page.locator('pp-person-header'), 'job · department · manager').toContainText('Senior Sales Consultant · Sales · Manager Pieter van Wyk');
    const order = (await main(page).getByRole('heading').evaluateAll((hs) => hs.filter((h) => h.getAttribute('aria-level') !== '1' && h.tagName !== 'H1').map((h) => (h.textContent ?? '').trim())));
    expect(order, 'the six sections in the kit\'s order').toEqual(['Contact', 'Emergency contacts', 'Bank account', 'Identity', 'Job', 'Documents']);
    const contact = card(page, 'Contact');
    for (const [t, v] of [['Mobile', '082 555 0147'], ['Personal email', 'thandi.m@example.com'], ['Home address', '14 Bree Street, Cape Town, 8001']]) expect(await text(row(contact, t!)), t).toBe(v);
    const signin = row(contact, 'Sign-in email');
    await expect(signin).toContainText('john.doe@mokoena-logistics.co.za');
    await expect(signin.getByText('Ask HR to change this', { exact: true }), 'the line under it').toBeVisible();
    await expect(signin.locator('a, button'), '"Ask HR to change this" is plain text: no link, no button').toHaveCount(0);
    await expect(contact.getByText('You can change these yourself. HR sees each change.', { exact: true }), 'the note under the values').toBeVisible();
    const emergency = card(page, 'Emergency contacts');
    expect(await text(row(emergency, 'Sizwe Mokoena')), 'the contact\'s line').toBe('Brother · 083 555 0192');
    await expect(row(card(page, 'Bank account'), 'Account'), 'the account, hidden').toContainText('•••• 4417');
    const identity = card(page, 'Identity');
    expect(await text(row(identity, 'Legal name'))).toBe('Thandiwe Mokoena');
    await expect(row(identity, 'ID number')).toContainText('••••••••• 0861');
    await expect(row(identity, 'Tax number')).toContainText('•••••• 2210');
    expect(await text(row(identity, 'Date of birth'))).toBe('14 Jul 1994');
    const job = card(page, 'Job');
    expect(await text(row(job, 'Job title'))).toContain('Senior Sales Consultant');
    for (const s of ['Since 1 Sep 2026', 'Started 1 Mar 2025', 'To change your job or pay, ask HR.']) expect(await text(job), s).toContain(s);
    await expect(row(job, 'Salary'), 'the salary, hidden with its sign').toContainText('R •• •••');
    for (const c of [card(page, 'Bank account'), identity, job]) await expect(c.getByText('Showing this is recorded').first(), 'the notice beside Show').toBeVisible();
    const docs = card(page, 'Documents');
    await expect(docs.getByRole('listitem'), 'the uploaded documents in the app\'s words').toHaveText(['National ID · Accepted', 'Bank account confirmation letter · With HR', 'Matric certificate · Needs a new copy']);
    // Never on this page.
    const body = await text(main(page));
    // Child lock nh-372-page.1 (NH-373 step C, D-373.26): Change bank account and Request a change now belong on this page; with no request, no request card.
    for (const never of ['Who pressed Show', 'Staff number', 'Location', 'Recent changes', 'Job history', 'Waiting for HR', 'Active', 'Work email', 'Phone number', 'Masked']) expect(body, `no "${never}"`).not.toContain(never);
    await expect(main(page).locator('pp-request-card'), 'no request, no request card').toHaveCount(0);

    // Blank parts left out and values not held.
    mine!.details = details({
      me: { preferred_name: null, department: null, manager_name: null, phone: null, personal_email: null, address: null, date_of_birth: null },
      emergency_contacts: [{ name: 'Ayanda Khumalo', relationship: null, phone: '084 555 0177' }],
      job: { since: null },
      hidden: { id_number: { held: false, last4: null }, tax_number: { held: false, last4: null }, bank_account: { held: false, last4: null }, salary: { held: false, currency: null } },
    });
    await page.reload();
    await loaded(page);
    await expect(page.getByRole('heading', { level: 1 }), 'no preferred name: first, then last').toHaveText('Thandiwe Mokoena');
    expect(clean(await page.locator('pp-person-header .pp-person-header__role').innerText()), 'blank parts left out, no stray dots').toBe('Senior Sales Consultant');
    for (const t of ['Mobile', 'Personal email', 'Home address']) expect(await text(row(card(page, 'Contact'), t)), `${t} not held`).toBe(NOT_HELD);
    expect(await text(row(card(page, 'Identity'), 'Date of birth'))).toBe(NOT_HELD);
    for (const [c, t] of [['Bank account', 'Account'], ['Identity', 'ID number'], ['Identity', 'Tax number'], ['Job', 'Salary']] as const) expect(await text(row(card(page, c), t)), `${t} not held`).toBe(NOT_HELD);
    await expect(show(main(page)), 'no Show for anything not held').toHaveCount(0);
    expect(await text(row(card(page, 'Emergency contacts'), 'Ayanda Khumalo')), 'no relationship: the phone alone').toBe('084 555 0177');
    expect(await text(card(page, 'Job')), 'no Since without a job line').not.toContain('Since');
    mine!.details = details({ emergency_contacts: [] });
    await page.reload();
    await loaded(page);
    await expect(card(page, 'Emergency contacts').getByText('No emergency contacts yet', { exact: true }), 'none: W-372.2').toBeVisible();

    // Started or Starts at the SAST edge (the next day starts at 22:00 UTC).
    mine!.details = details({ me: { start_date: '2026-12-13' } });
    await page.clock.install({ time: new Date('2026-12-12T21:59:00Z') });
    await page.reload();
    await loaded(page);
    expect(await text(card(page, 'Job')), '23:59 SAST the day before: Starts').toContain('Starts 13 Dec 2026');
    await page.clock.setFixedTime(new Date('2026-12-12T22:01:00Z'));
    await page.reload();
    await loaded(page);
    expect(await text(card(page, 'Job')), '00:01 SAST that day: Started').toContain('Started 13 Dec 2026');
  });

  test('AC-14 Documents: one GET /v1/me/documents; nothing uploaded and a refused call (404, 403) give "No documents yet"; a failure gives "Documents could not be loaded." and Try again shows them', async ({ page, signIn, cognito, modules, mine, myDocuments, employee }) => {
    screen();
    mine!.details = details();
    myDocuments!.answer = listOf();
    await openMe(page, signIn, cognito, modules, employee);
    await loaded(page);
    await expect(card(page, 'Documents').getByText('No documents yet', { exact: true }), 'nothing uploaded').toBeVisible();
    await page.waitForTimeout(300);
    const docCalls = () => myDocuments!.calls.filter((c) => c.method === 'GET' && c.pageUrl.endsWith('/me')).length;
    expect(docCalls(), 'one GET /v1/me/documents').toBe(1);
    for (const status of [404, 403]) {
      myDocuments!.nextGets.push({ status, body: { error: NOT_FOUND } });
      await page.reload();
      await loaded(page);
      await expect(card(page, 'Documents').getByText('No documents yet', { exact: true }), `${status}: the empty line`).toBeVisible();
    }
    myDocuments!.answer = listOf({ NATIONAL_ID: 'ACCEPTED' });
    myDocuments!.nextGets.push({ status: 500, body: { error: 'Something went wrong' } });
    await page.reload();
    await loaded(page);
    const docs = card(page, 'Documents');
    await expect(docs.getByText('Documents could not be loaded.', { exact: true }), 'the failure line').toBeVisible();
    await docs.getByRole('button', { name: 'Try again', exact: true }).click();
    await expect(docs.getByRole('listitem'), 'Try again shows them').toHaveText(['National ID · Accepted']);
  });

  test('AC-15 Edit contact: Edit focuses Mobile with the current values and no sign-in email field; Save sends one PATCH with version and the Contact fields only; 200 shows the saved values without a reload and keeps the new version; 400 problems under their fields with the typed values kept; 409 CHANGED shows the latest; 409 closed, 500 and no network show the failed line and keep the draft; Cancel restores the view and focuses Edit', async ({ page, signIn, cognito, modules, mine, employee }) => {
    screen();
    mine!.details = details();
    await openMe(page, signIn, cognito, modules, employee);
    await loaded(page);
    const contact = card(page, 'Contact');
    const edit = contact.getByRole('button', { name: 'Edit contact', exact: true });
    await edit.click();
    const mobile = contact.getByLabel('Mobile', { exact: true });
    await expect(mobile, 'Edit focuses Mobile').toBeFocused();
    await expect(mobile).toHaveValue('082 555 0147');
    await expect(contact.getByLabel('Personal email', { exact: true })).toHaveValue('thandi.m@example.com');
    await expect(contact.getByLabel('Home address', { exact: true })).toHaveValue('14 Bree Street, Cape Town, 8001');
    await expect(contact.getByLabel(/Sign-in email/), 'the sign-in email is not a field').toHaveCount(0);
    await mobile.fill('071 555 0101');
    const gets = mine!.gets().length;
    await contact.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(row(contact, 'Mobile'), 'the saved value, from the answer').toHaveText('071 555 0101');
    expect(mine!.patches().length, 'one PATCH').toBe(1);
    const sent = mine!.patches()[0]!.body;
    expect(sent.version, 'with the version the page read').toBe(4);
    expect(sent.phone, 'and the new Mobile').toBe('071 555 0101');
    expect(Object.keys(sent).filter((k) => !['version', 'phone', 'personal_email', 'address'].includes(k)), 'the Contact fields only').toEqual([]);
    for (const k of ['personal_email', 'address'] as const) if (k in sent) expect(sent[k], `${k} as it was`).toBe(details().me[k]);
    expect(mine!.patches()[0]!.query, 'no id in the address').toBe('');
    expect(mine!.gets().length, 'no reload').toBe(gets);
    await expect(main(page).getByRole('status').filter({ hasText: /^Saved$/ }), 'a short polite "Saved" (W-372.3)').toBeVisible();
    await expect(edit, 'Edit has focus again').toBeFocused();
    // The new version is kept.
    await edit.click();
    await contact.getByLabel('Home address', { exact: true }).fill('22 Long Street, Cape Town, 8001');
    await contact.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(row(contact, 'Home address')).toHaveText('22 Long Street, Cape Town, 8001');
    expect(mine!.patches()[1]!.body.version, 'a second edit sends the new version').toBe(5);
    // 400 problems.
    await edit.click();
    await contact.getByLabel('Mobile', { exact: true }).fill('abc 082');
    await contact.getByLabel('Personal email', { exact: true }).fill('not an email');
    mine!.nextPatches.push({ status: 400, body: { problems: { phone: 'Use numbers and spaces only, like 081 234 5678.', personal_email: 'Check the email address' } } });
    await contact.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(contact.getByLabel('Mobile', { exact: true }), 'the problem under Mobile').toHaveAccessibleDescription(/Use numbers and spaces only, like 081 234 5678\./);
    await expect(contact.getByLabel('Personal email', { exact: true }), 'the problem under Personal email').toHaveAccessibleDescription(/Check the email address/);
    await expect(contact.getByLabel('Mobile', { exact: true }), 'the typed value stays').toHaveValue('abc 082');
    await expect(contact.getByLabel('Personal email', { exact: true })).toHaveValue('not an email');
    // 409 CHANGED: the latest.
    mine!.nextPatches.push({ status: 409, body: { error: 'CHANGED', latest: details({ me: { phone: '072 000 1111', address: '22 Long Street, Cape Town, 8001', version: 9 } }) } });
    await contact.getByLabel('Mobile', { exact: true }).fill('073 555 0000');
    await contact.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(contact.getByText(CHANGED, { exact: true }), 'the card\'s changed line').toBeVisible();
    await expect(row(contact, 'Mobile'), 'with the latest values').toHaveText('072 000 1111');
    await edit.click();
    await contact.getByRole('button', { name: 'Save', exact: true }).click();
    await expect.poll(() => mine!.patches().at(-1)?.body.version, 'the next save sends the latest version').toBe(9);
    // 409 closed, 500 and no network: the failed line and the draft kept.
    await expect(contact.getByRole('button', { name: 'Edit contact', exact: true })).toBeVisible();
    for (const canned of [{ status: 409, body: { error: 'RECORD_CLOSED' } }, { status: 403, body: { error: 'Forbidden' } }, { status: 500, body: { error: 'Something went wrong' } }, 'offline'] as const) {
      await edit.click();
      await contact.getByLabel('Mobile', { exact: true }).fill('074 555 1234');
      mine!.nextPatches.push(canned as any);
      await contact.getByRole('button', { name: 'Save', exact: true }).click();
      const what = typeof canned === 'string' ? canned : String(canned.status);
      await expect(contact.getByText(FAILED, { exact: true }), `${what}: the failed line`).toBeVisible();
      await expect(contact.getByLabel('Mobile', { exact: true }), `${what}: the draft kept`).toHaveValue('074 555 1234');
      // Cancel restores the view and focuses Edit.
      await contact.getByRole('button', { name: 'Cancel', exact: true }).click();
      await expect(row(contact, 'Mobile'), `${what}: Cancel shows the stored value`).not.toHaveText('074 555 1234');
      await expect(edit, `${what}: Cancel puts focus on Edit`).toBeFocused();
    }
  });

  test('AC-16 Edit emergency contacts: Add another up to 2 then "You can add up to 2.", Remove, Save sends the list only; one empty item saves []; problems under the right contact\'s field; 409 CHANGED and 500 handled as Contact', async ({ page, signIn, cognito, modules, mine, employee }) => {
    screen();
    mine!.details = details();
    await openMe(page, signIn, cognito, modules, employee);
    await loaded(page);
    const em = card(page, 'Emergency contacts');
    const edit = em.getByRole('button', { name: 'Edit emergency contacts', exact: true });
    await edit.click();
    const group = em.getByRole('group', { name: 'Emergency contacts', exact: true });
    const item = (n: number) => group.locator('fieldset').filter({ has: page.locator('legend', { hasText: new RegExp(`^\\s*Emergency contact ${n}\\s*$`) }) });
    await expect(item(1).getByLabel('Name', { exact: true }), 'Edit focuses the first field').toBeFocused();
    await expect(item(1).getByLabel('Name', { exact: true })).toHaveValue('Sizwe Mokoena');
    await expect(item(1).getByLabel('Relationship', { exact: true })).toHaveValue('Brother');
    await expect(item(1).getByLabel('Phone', { exact: true })).toHaveValue('083 555 0192');
    await group.getByRole('button', { name: 'Add another emergency contact', exact: true }).click();
    await expect(item(2), 'a second contact').toBeVisible();
    await expect(group.getByText('You can add up to 2.', { exact: true }), 'at two, the limit line').toBeVisible();
    await expect(group.getByRole('button', { name: /^Add another/ }), 'and no Add button').toHaveCount(0);
    await item(2).getByLabel('Name', { exact: true }).fill('Ayanda Khumalo');
    await item(2).getByLabel('Relationship', { exact: true }).fill('Friend');
    await item(2).getByLabel('Phone', { exact: true }).fill('084 555 0177');
    await em.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(row(em, 'Ayanda Khumalo'), 'both contacts shown').toHaveText('Friend · 084 555 0177');
    const sent = mine!.patches()[0]!.body;
    expect(Object.keys(sent).sort(), 'version and the list only').toEqual(['emergency_contacts', 'version']);
    expect(sent.emergency_contacts, 'the two contacts').toEqual([{ name: 'Sizwe Mokoena', relationship: 'Brother', phone: '083 555 0192' }, { name: 'Ayanda Khumalo', relationship: 'Friend', phone: '084 555 0177' }]);
    // Remove.
    await edit.click();
    await group.getByRole('button', { name: /^Remove/ }).first().click();
    await expect(group.locator('fieldset'), 'one left').toHaveCount(1);
    await em.getByRole('button', { name: 'Save', exact: true }).click();
    await expect.poll(() => mine!.patches().length).toBe(2);
    expect(mine!.patches()[1]!.body.emergency_contacts, 'the list after Remove').toHaveLength(1);
    // One empty item saves [].
    await expect(edit).toBeVisible();
    await edit.click();
    for (const f of ['Name', 'Relationship', 'Phone']) await item(1).getByLabel(f, { exact: true }).fill('');
    await em.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(em.getByText('No emergency contacts yet', { exact: true }), 'none stored').toBeVisible();
    expect(mine!.patches()[2]!.body.emergency_contacts, 'one empty item saves []').toEqual([]);
    // With none stored, Edit shows one empty contact.
    await edit.click();
    await expect(group.locator('fieldset'), 'one empty contact').toHaveCount(1);
    await expect(item(1).getByLabel('Name', { exact: true })).toHaveValue('');
    // Problems by contact and field.
    await item(1).getByLabel('Name', { exact: true }).fill('Sizwe Mokoena');
    await item(1).getByLabel('Phone', { exact: true }).fill('083 555 0192');
    await group.getByRole('button', { name: 'Add another emergency contact', exact: true }).click();
    await item(2).getByLabel('Phone', { exact: true }).fill('084 abc');
    mine!.nextPatches.push({ status: 400, body: { problems: { 'emergency_contacts.1.name': 'This is required', 'emergency_contacts.1.phone': 'Use numbers and spaces only, like 081 234 5678.' } } });
    await em.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(item(2).getByLabel('Name', { exact: true }), 'under the second contact\'s Name').toHaveAccessibleDescription(/This is required/);
    await expect(item(2).getByLabel('Phone', { exact: true }), 'under the second contact\'s Phone').toHaveAccessibleDescription(/Use numbers and spaces only/);
    await expect(item(1).getByLabel('Name', { exact: true }), 'not under the first').not.toHaveAccessibleDescription(/This is required/);
    await expect(item(2).getByLabel('Phone', { exact: true }), 'the typed value stays').toHaveValue('084 abc');
    // 500 and 409.
    await item(2).getByLabel('Name', { exact: true }).fill('Ayanda Khumalo');
    await item(2).getByLabel('Phone', { exact: true }).fill('084 555 0177');
    mine!.nextPatches.push({ status: 500, body: { error: 'Something went wrong' } });
    await em.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(em.getByText(FAILED, { exact: true }), '500: the failed line').toBeVisible();
    await expect(item(2).getByLabel('Name', { exact: true }), 'and the draft kept').toHaveValue('Ayanda Khumalo');
    mine!.nextPatches.push({ status: 409, body: { error: 'CHANGED', latest: details({ emergency_contacts: [{ name: 'Lerato Mokoena', relationship: 'Sister', phone: '082 000 0000' }], me: { version: 12 } }) } });
    await em.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(em.getByText(CHANGED, { exact: true }), '409: the changed line').toBeVisible();
    await expect(row(em, 'Lerato Mokoena'), 'with the latest list').toHaveText('Sister · 082 000 0000');
  });

  test('AC-17 Show your own: no full value in the page or any answer before Show; Show calls the reveal route once with the field and shows it (bank and salary in the HR record\'s format, from one shared formatter); Hide, 2 minutes and leaving hide it; 403, 404 and 500 keep it hidden with the failure line; a second press while working makes no second call', async ({ page, signIn, cognito, modules, mine, employee }, testInfo) => {
    screen();
    if (testInfo.project.name === 'desktop-1280') {
      // One formatter in core/people/, used by both pages (D-372.15): the words live in one file only.
      const app = join(REPO, 'pepla-web', 'src', 'app');
      const files: string[] = [];
      const walk = (d: string) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else if (/\.ts$/.test(f) && !/\.spec\.ts$/.test(f)) files.push(p); } };
      walk(app);
      const holding = files.filter((f) => readFileSync(f, 'utf8').includes('CTC per month')).map((f) => relative(app, f));
      expect(holding.length, `the salary words live in one file (${holding.join(', ')})`).toBe(1);
      expect(holding[0], 'under core/people/').toMatch(/^core\/people\//);
      const formatter = holding[0]!.replace(/\.ts$/, '');
      const record = readFileSync(join(app, 'features', 'hr', 'person-record.page.ts'), 'utf8');
      expect(record, 'the HR record page uses it').toContain(`core/people/${formatter.split('/').pop()}`);
      const routes = readFileSync(join(app, 'app.routes.ts'), 'utf8');
      const pageFile = /path:\s*'me'[\s\S]*?import\('\.\/([^']+)'\)\.then\(\(m\) => m\.\w+\)\s*,\s*title:\s*'My details · Naleko People'/.exec(routes)?.[1];
      expect(pageFile, 'the /me page').toBeTruthy();
      expect(readFileSync(join(app, `${pageFile}.ts`), 'utf8'), 'My details uses it').toContain(`core/people/${formatter.split('/').pop()}`);
    }
    mine!.details = details();
    mine!.secrets = SECRETS;
    await page.clock.install();
    await openMe(page, signIn, cognito, modules, employee);
    await loaded(page);
    const everything = async () => `${await page.locator('body').innerText()}${await page.content()}${await page.locator('body').ariaSnapshot()}`;
    const none = async (why: string) => { const t = await everything(); for (const s of [ID, TAX, '62001234417', '250655', '32 000', '32000']) expect(t, `${why}: ${s.slice(0, 4)}… is not in the page`).not.toContain(s); };
    await none('before Show');
    expect(JSON.stringify(mine!.details), 'no answer the page got holds a full value').not.toMatch(new RegExp(`${ID}|${TAX}|62001234417`));
    const identity = card(page, 'Identity');
    // ID number.
    await show(row(identity, 'ID number')).click();
    await expect(row(identity, 'ID number')).toContainText(ID);
    await expect(row(identity, 'ID number')).toContainText(/Shown to you, .+/);
    expect(mine!.reveals().map((c) => c.body), 'one call, with the field only').toEqual([{ field: 'id_number' }]);
    expect(mine!.reveals()[0]!.path, 'to the employee\'s own route').toBe('/v1/me/details/reveal');
    await row(identity, 'ID number').getByRole('button', { name: /^Hide\b/ }).click();
    await expect(row(identity, 'ID number')).not.toContainText(ID);
    await none('after Hide');
    // Tax number, then 2 minutes.
    await show(row(identity, 'Tax number')).click();
    await expect(row(identity, 'Tax number')).toContainText(TAX);
    await page.clock.fastForward('01:50');
    await expect(row(identity, 'Tax number'), 'still shown before 2 minutes').toContainText(TAX);
    await page.clock.fastForward('00:15');
    await expect(row(identity, 'Tax number'), 'hidden after 2 minutes').not.toContainText(TAX);
    // Bank account and salary, formatted as the HR record.
    await show(row(card(page, 'Bank account'), 'Account')).click();
    await expect(row(card(page, 'Bank account'), 'Account'), 'bank, branch, type and account number').toContainText('FNB · 250655 · Cheque · 62001234417');
    await show(row(card(page, 'Job'), 'Salary')).click();
    await expect(row(card(page, 'Job'), 'Salary'), 'NH-370\'s words and money format').toContainText('CTC per month R 32 000.00 · From 1 Sep 2026');
    // Leaving the page hides it.
    await page.goto('/start');
    await page.goto('/me');
    await loaded(page);
    await none('after leaving and coming back');
    // Failures keep it hidden with the failure line.
    for (const status of [403, 404, 500]) {
      mine!.nextReveals.push({ status, body: { error: status === 404 ? 'Not on the record' : status === 403 ? 'Forbidden' : 'Something went wrong' } });
      await show(row(card(page, 'Identity'), 'ID number')).click();
      await expect(row(card(page, 'Identity'), 'ID number'), `${status}: the failure line`).toContainText('Batsi could not record the reveal, so the number stays hidden.');
      await none(`${status}`);
      await page.reload();
      await loaded(page);
    }
    mine!.nextReveals.push({ status: 500, body: { error: 'Something went wrong' } });
    await show(row(card(page, 'Job'), 'Salary')).click();
    await expect(row(card(page, 'Job'), 'Salary'), 'the salary noun').toContainText('the salary stays hidden');
    // One press while working.
    await page.reload();
    await loaded(page);
    mine!.hold = true;
    const before = mine!.reveals().length;
    const btn = show(row(card(page, 'Identity'), 'Tax number'));
    await btn.click();
    await btn.click({ force: true, timeout: 2_000 }).catch(() => undefined);
    await page.waitForTimeout(300);
    mine!.hold = false;
    mine!.release();
    await expect(row(card(page, 'Identity'), 'Tax number')).toContainText(TAX);
    expect(mine!.reveals().length - before, 'a second press while working makes no second call').toBe(1);
    // A bank answer with blank parts leaves them out.
    mine!.secrets = { ...SECRETS, bank_account: { bank: 'FNB', branch: null, type: null, account_number: '62001234417' } };
    await page.reload();
    await loaded(page);
    await show(row(card(page, 'Bank account'), 'Account')).click();
    await expect(row(card(page, 'Bank account'), 'Account'), 'blank parts are left out').toContainText('FNB · 62001234417');
    expect(clean(await row(card(page, 'Bank account'), 'Account').innerText()), 'no empty part').not.toMatch(/·\s*·/);
  });

  test('AC-18 States: skeletons while loading; 404 shows "We can\'t find your record. Ask your HR team."; 500 shows "Your details could not be loaded." and Try again repeats the GET; LEFT and WITHDRAWN show no Edit buttons', async ({ page, signIn, cognito, modules, mine, employee }) => {
    screen();
    mine!.details = details();
    await signInAs(page, signIn, cognito, modules, employee, /\/start$/);
    mine!.hold = true;
    await page.goto('/me');
    await expect(main(page).locator('pp-skeleton-group'), 'skeletons while loading').toBeVisible();
    mine!.hold = false;
    mine!.release();
    await loaded(page);
    await expect(main(page).locator('pp-skeleton-group').first(), 'gone once loaded').toBeHidden();
    mine!.nextGets.push({ status: 404, body: { error: NOT_FOUND } });
    await page.reload();
    await expect(main(page).getByText(NOT_FOUND, { exact: true }), '404: the server\'s words').toBeVisible();
    await expect(main(page).getByRole('button', { name: /^Edit/ }), 'and nothing to edit').toHaveCount(0);
    mine!.nextGets.push({ status: 500, body: { error: 'Something went wrong' } });
    await page.reload();
    await expect(main(page).getByText('Your details could not be loaded.', { exact: true }), '500: W-372.4').toBeVisible();
    const before = mine!.gets().length;
    await main(page).getByRole('button', { name: 'Try again', exact: true }).click();
    await loaded(page);
    expect(mine!.gets().length - before, 'Try again repeats the GET').toBe(1);
    await expect(card(page, 'Contact'), 'and shows the page').toBeVisible();
    for (const status of ['LEFT', 'WITHDRAWN']) {
      mine!.details = details({ me: { status } });
      await page.reload();
      await loaded(page);
      await expect(main(page).getByRole('button', { name: /^Edit/ }), `${status}: no Edit buttons`).toHaveCount(0);
    }
  });

  test('AC-19 Phone (390): one column; every heading, Edit, Save, Cancel, Add, Remove and Show visible, not under the top bar, at least 44 px; nothing scrolls sideways; the edit inputs carry the D-372.18 type and autocomplete', async ({ page, signIn, cognito, modules, mine, employee }, testInfo) => {
    screen();
    test.skip(testInfo.project.name !== 'phone-390', 'The phone criterion.');
    mine!.details = details();
    await openMe(page, signIn, cognito, modules, employee);
    await loaded(page);
    const bar = (await page.locator('pp-top-navigation').boundingBox())!;
    const sideways = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    const inView = async (l: Locator, what: string, tall = true) => {
      await l.scrollIntoViewIfNeeded();
      await expect(l, what).toBeVisible();
      const b = (await l.boundingBox())!;
      expect(b.y, `${what}: not under the top bar`).toBeGreaterThanOrEqual(bar.y + bar.height - 1);
      expect(b.x + b.width, `${what}: inside the screen`).toBeLessThanOrEqual(391);
      if (tall) expect(b.height, `${what}: at least 44 px`).toBeGreaterThanOrEqual(43.5);
    };
    await inView(page.getByRole('heading', { level: 1 }), 'the name', false);
    const names = ['Contact', 'Emergency contacts', 'Bank account', 'Identity', 'Job', 'Documents'];
    const lefts = new Set<number>();
    for (const n of names) { await inView(heading(page, n), n, false); lefts.add(Math.round((await card(page, n).boundingBox())!.x)); }
    expect(lefts.size, 'one column: every section starts at the same left edge').toBe(1);
    for (const b of await show(main(page)).all()) await inView(b, 'a Show');
    expect(await sideways(), 'nothing scrolls sideways').toBeLessThanOrEqual(0);
    // Contact edit.
    const contact = card(page, 'Contact');
    await inView(contact.getByRole('button', { name: 'Edit contact', exact: true }), 'Edit contact');
    await contact.getByRole('button', { name: 'Edit contact', exact: true }).click();
    for (const [label, type, auto] of [['Mobile', 'tel', 'tel'], ['Personal email', 'email', 'email'], ['Home address', null, 'street-address']] as const) {
      const f = contact.getByLabel(label, { exact: true });
      if (type) await expect(f, `${label}: type`).toHaveAttribute('type', type);
      await expect(f, `${label}: autocomplete`).toHaveAttribute('autocomplete', auto);
    }
    for (const b of ['Save', 'Cancel']) await inView(contact.getByRole('button', { name: b, exact: true }), `Contact ${b}`);
    expect(await sideways(), 'nothing scrolls sideways while editing').toBeLessThanOrEqual(0);
    await contact.getByRole('button', { name: 'Cancel', exact: true }).click();
    // Emergency contacts edit.
    const em = card(page, 'Emergency contacts');
    await inView(em.getByRole('button', { name: 'Edit emergency contacts', exact: true }), 'Edit emergency contacts');
    await em.getByRole('button', { name: 'Edit emergency contacts', exact: true }).click();
    await inView(em.getByRole('button', { name: 'Add another emergency contact', exact: true }), 'Add another emergency contact');
    await em.getByRole('button', { name: 'Add another emergency contact', exact: true }).click();
    for (const p of await em.getByLabel('Phone', { exact: true }).all()) { await expect(p, 'contact Phone: type').toHaveAttribute('type', 'tel'); await expect(p, 'contact Phone: autocomplete').toHaveAttribute('autocomplete', 'tel'); }
    for (const r of await em.getByRole('button', { name: /^Remove/ }).all()) await inView(r, 'Remove');
    for (const b of ['Save', 'Cancel']) await inView(em.getByRole('button', { name: b, exact: true }), `Emergency contacts ${b}`);
    expect(await sideways(), 'nothing scrolls sideways with two contacts').toBeLessThanOrEqual(0);
  });

  test('AC-20 Design system and access: the page uses the parts the spec names and no styles of its own; verify:design passes; one level-one heading; axe finds nothing serious or critical in view and edit modes; each Show and Edit is named for its field or section', async ({ page, signIn, cognito, modules, mine, employee }, testInfo) => {
    screen();
    if (testInfo.project.name === 'desktop-1280') {
      const app = join(REPO, 'pepla-web', 'src', 'app');
      const routes = readFileSync(join(app, 'app.routes.ts'), 'utf8');
      const block = /\{\s*(?:\/\/[^\n]*\n\s*)*path:\s*'me',([\s\S]*?)\n\s{2}\},/.exec(routes)?.[1] ?? '';
      expect(block, '/me has employeeGuard').toMatch(/canActivate:\s*\[employeeGuard\]/);
      expect(block, '/me is in the employee frame').toMatch(/features\/start\/employee-shell'\)\.then\(\(m\) => m\.EmployeeShell\)/);
      const pageFile = /import\('\.\/([^']+)'\)\.then\(\(m\) => m\.\w+\)\s*,\s*title:\s*'My details · Naleko People'/.exec(block)?.[1];
      expect(pageFile, 'the page, titled "My details · Naleko People"').toBeTruthy();
      const src = readFileSync(join(app, `${pageFile}.ts`), 'utf8');
      for (const tag of ['pp-person-header', 'pp-section-card', 'pp-repeat-group', 'pp-description-list', 'pp-masked-field', 'pp-card', 'pp-field', 'pp-skeleton-group', 'pp-section-message']) expect.soft(src, `uses <${tag}>`).toContain(`<${tag}`);
      expect.soft(src, 'uses ppButton').toMatch(/\bppButton\b/);
      expect.soft(src, 'provides a PpRevealLog on /me').toMatch(/provide:\s*PpRevealLog/);
      expect.soft(src, 'no styles of its own').not.toMatch(/\bstyles\s*:|styleUrls?\s*:|\sstyle="|\[style[.\]]|\[ngStyle\]/);
      const v = spawnSync(process.execPath, [join(REPO, 'pepla-web', 'scripts', 'verify-design.mjs')], { cwd: join(REPO, 'pepla-web'), encoding: 'utf8', timeout: 120_000 });
      expect(v.status, `verify:design passes (${(v.stdout + v.stderr).slice(-500)})`).toBe(0);
    }
    mine!.details = details();
    await openMe(page, signIn, cognito, modules, employee);
    await loaded(page);
    const axe = async (what: string) => {
      const results = await new AxeBuilder({ page }).analyze();
      const bad = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.impact}: ${v.id} :: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`);
      expect(bad, `axe in ${what}`).toEqual([]);
    };
    await expect(page.getByRole('heading', { level: 1 }), 'one level-one heading').toHaveCount(1);
    await axe('view mode');
    const shows = await show(main(page)).all();
    const words = [/Bank account|Account/i, /ID number/i, /Tax number/i, /Salary/i];
    expect(shows.length, 'a Show per held field').toBe(words.length);
    for (const [i, b] of shows.entries()) {
      const named = await expect(b).toHaveAccessibleName(words[i]!, { timeout: 500 }).then(() => true, () => false);
      const described = await expect(b).toHaveAccessibleDescription(/\S/, { timeout: 500 }).then(() => true, () => false);
      const term = clean(await b.evaluate((e) => e.closest('dd')?.previousElementSibling?.textContent ?? ''));
      expect(named || (described && words[i]!.test(term)), `Show ${i + 1} is named for its field (${term})`).toBe(true);
    }
    for (const [section, name] of [['Contact', 'Edit contact'], ['Emergency contacts', 'Edit emergency contacts']] as const) {
      await expect(card(page, section).getByRole('button', { name, exact: true }), `Edit is named for ${section}`).toBeVisible();
      await card(page, section).getByRole('button', { name, exact: true }).click();
      await axe(`${section} edit mode`);
      await card(page, section).getByRole('button', { name: 'Cancel', exact: true }).click();
    }
  });

  test('AC-21 No other calls: the page itself calls only GET and PATCH /v1/me/details, POST /v1/me/details/reveal and GET /v1/me/documents; never a /v1/people or /v1/employees route; never an id in any address', async ({ page, signIn, cognito, modules, mine, employee }) => {
    screen();
    mine!.details = details();
    mine!.secrets = SECRETS;
    const seen: { method: string; url: string }[] = [];
    const appOrigin = () => new URL(page.url() || 'http://localhost').origin;
    page.on('request', (r: Request) => { if (r.method() !== 'OPTIONS' && !r.url().startsWith(appOrigin()) && /^https?:/.test(r.url())) seen.push({ method: r.method(), url: r.url() }); });
    await openMe(page, signIn, cognito, modules, employee);
    await loaded(page);
    const contact = card(page, 'Contact');
    await contact.getByRole('button', { name: 'Edit contact', exact: true }).click();
    await contact.getByLabel('Mobile', { exact: true }).fill('071 555 0101');
    await contact.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(row(contact, 'Mobile')).toHaveText('071 555 0101');
    await show(row(card(page, 'Identity'), 'ID number')).click();
    await expect(row(card(page, 'Identity'), 'ID number')).toContainText(ID);
    await page.waitForTimeout(300);
    const api = seen.filter((s) => s.url.startsWith('https://employees-api.invalid/'));
    const mineCalls = api.filter((s) => /\/v1\/me\/(details|documents)/.test(new URL(s.url).pathname)).map((s) => `${s.method} ${new URL(s.url).pathname}${new URL(s.url).search}`);
    expect([...new Set(mineCalls)].sort(), 'the page\'s own calls').toEqual(['GET /v1/me/details', 'GET /v1/me/documents', 'PATCH /v1/me/details', 'POST /v1/me/details/reveal']);
    expect(api.filter((s) => /\/v1\/(people|employees)\b/.test(new URL(s.url).pathname)).map((s) => s.url), 'never a people or employees route').toEqual([]);
    const ids = /p-[a-z0-9]|[0-9a-f]{8}-[0-9a-f]{4}-|PERSON#|TENANT#|EMP-|person_id|employee_id|tenant/i;
    expect(seen.filter((s) => /\/v1\/me\//.test(s.url) && ids.test(s.url)).map((s) => s.url), 'never an id in the page\'s addresses').toEqual([]);
    for (const c of mine!.calls) expect(c.query, `${c.method} ${c.path}: no query`).toBe('');
  });
});

export type { Details };
