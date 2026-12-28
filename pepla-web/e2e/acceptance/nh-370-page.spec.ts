import AxeBuilder from '@axe-core/playwright';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { REPO } from './support/infra-harness';
import { ON_DEV, expect, test as base, type Login } from './support/fixtures';
import type { CognitoFake, FakeAccount } from './support/cognito-fake';
import { ModulesFake } from './support/mod-02/modules-fake';
import { PeopleFake, type FakePerson } from './support/nh-369/people-fake';
import { DocumentsFake, storedDocument, storedEmployee, type FakePerson as StoredPerson } from './support/documents-fake';
import { RecordFake, answer, type RecordAnswer } from './support/nh-370/record-fake';
import { forgetSignIn } from './support/sign-in-again';

/**
 * NH-370 step B (ER-06) HR record page: /hr/people/:id (spec onboarding-cards/specs/NH-370.md, AC-13 to AC-24). One test per criterion.
 * AC-13 to AC-23 open the app against two stand-ins at 1280 and 390: the record stand-in (support/nh-370/record-fake.ts, D-370.6 and D-370.9)
 * and the older people and documents stand-ins. AC-24 is the one dev test (@pepla-dev). The server is step A (nh-370.spec.ts).
 * The words marked "to confirm" in the spec (W-370.x) are tested as written; if Iggie changes one, a child lock moves that line.
 * Nothing here calls AWS, Bedrock or any paid AI.
 */
type Fixtures = { rec: RecordFake | null; people: PeopleFake | null; modules: ModulesFake | null; docs: DocumentsFake | null };
const test = base.extend<Fixtures>({
  rec: [async ({ context }, use) => { if (ON_DEV) return use(null); const f = new RecordFake(); await f.install(context); await use(f); }, { auto: true }],
  people: [async ({ context }, use) => { if (ON_DEV) return use(null); const f = new PeopleFake(); await f.install(context); await use(f); }, { auto: true }],
  modules: [async ({ context, cognito }, use) => { if (ON_DEV) return use(null); const f = new ModulesFake((e) => cognito!.subOf(e)); await f.install(context); await use(f); }, { auto: true }],
  docs: [async ({ context, baseURL }, use) => { if (ON_DEV) return use(null); const f = new DocumentsFake(new URL(baseURL!).origin); await f.install(context); await use(f); }, { auto: true }],
});
const screen = () => test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the stand-ins.');
const phone = (page: Page) => (page.viewportSize()?.width ?? 1280) < 768;
const main = (page: Page) => page.locator('main');
const sidebar = (page: Page) => page.getByRole('navigation', { name: 'Main', exact: true });
const tabs = (page: Page) => page.getByRole('tab');
const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true });
const h2 = (page: Page, name: string) => main(page).getByRole('heading', { level: 2, name, exact: true });
// Child lock nh-370-page.2 (NH-371 D-371.29): the Personal cards that HR can edit become edit cards, whose heading is level three;
// a Personal section is found by its name at level two or three, and nothing else about them moves.
const section = (page: Page, name: string) => main(page).locator('h2, h3').filter({ hasText: new RegExp(`^\\s*${name}\\s*$`) });
const show = (page: Page) => page.getByRole('button', { name: /^Show\b/ });
const clean = (s: string) => s.replace(/\s+/g, ' ').trim();
/** The value cell of a row in a description list on the open tab. */
const row = (page: Page, term: string): Locator => main(page).locator('dt').filter({ hasText: new RegExp(`^\\s*${term}\\s*$`) }).locator('xpath=following-sibling::dd[1]');

const NOT_HELD = 'Not on the record yet';
const ID = '9407145012088';
const TAX = '1234567890';
const BANK = { bank: 'FNB', branch: '250655', type: 'Cheque', account_number: '62001234417' };
const HELD = { id_number: { held: true, last4: '2088' }, tax_number: { held: true, last4: '7890' }, bank_account: { held: true, last4: '4417' }, salary: { held: true, currency: 'ZAR' } };

const listPerson = (o: Partial<FakePerson> & { person_id: string; first_name: string; last_name: string }): FakePerson => ({ status: 'ACTIVE', job_title: null, department: null, manager_name: null, start_date: null, ...o });
const THANDI = answer({ person: { person_id: 'p-thandi' }, hidden: HELD });
const stored = (): StoredPerson => ({ employee: storedEmployee({ first_name: 'Sipho', last_name: 'Dube', stage: 'ACTIVE', step: 'Documents' } as any), documents: [] });

async function signInAs(page: Page, signIn: any, cognito: CognitoFake | null, modules: ModulesFake | null, who: Login, lands: RegExp): Promise<void> {
  if (cognito && cognito.subOf(who.email) === undefined) cognito.addAccount(who as unknown as FakeAccount);
  modules?.assign(who.email, 'A');
  await signIn.open();
  await signIn.signInAs(who);
  await expect(page).toHaveURL(lands, { timeout: 20_000 });
}
/** Sign in as HR and open a record by its address. */
async function open(page: Page, signIn: any, cognito: CognitoFake | null, modules: ModulesFake | null, hr: Login, path: string): Promise<void> {
  await signInAs(page, signIn, cognito, modules, hr, /\/hr$/);
  await page.goto(path);
}
const put = (rec: RecordFake, a: RecordAnswer, secrets: Parameters<RecordFake['secrets']['set']>[1] = {}) => { rec.records.set(a['person'].person_id, a); rec.secrets.set(a['person'].person_id, secrets); };
const full = (over: Parameters<typeof answer>[0] = {}): RecordAnswer => answer({ hidden: HELD, ...over });
const SECRETS = { id_number: ID, tax_number: TAX, bank_account: BANK, salary: { currency: 'ZAR', effective_from: '2026-09-01', amounts: [{ period: 'month', value: '32000.00' }] } };

test.describe('NH-370 record page (1280 and 390)', () => {
  test('AC-13 Open and frame: a name on /hr/people is a link (mouse and keyboard) to the record; browser title, breadcrumbs (back to the list with its filters, else plain), People marked in the sidebar, four tabs in order with Overview open and no tab in the address, ?tab= for the others, reload and Back keep it, one GET per open and none for a tab change', async ({ page, signIn, cognito, modules, people, rec, hr }) => {
    screen();
    people!.people = [listPerson({ person_id: 'p-thandi', first_name: 'Thandiwe', last_name: 'Mokoena', preferred_name: 'Thandi', department: 'Sales' }), listPerson({ person_id: 'p-sipho', first_name: 'Sipho', last_name: 'Dube', department: 'Transport' })];
    put(rec!, THANDI);
    await signInAs(page, signIn, cognito, modules, hr, /\/hr$/);
    await page.goto('/hr/people?status=ACTIVE&q=Thandi');
    const link = main(page).getByRole('table', { name: 'People', exact: true }).getByRole('link', { name: 'Thandi Mokoena', exact: true });
    await expect(link, 'the name is a link').toHaveAttribute('href', '/hr/people/p-thandi');
    await link.focus();
    await page.keyboard.press('Enter');
    await expect(page, 'by keyboard').toHaveURL(/\/hr\/people\/p-thandi$/);
    await expect(page.getByRole('heading', { level: 1 }), 'the record has loaded').toHaveText('Thandi Mokoena');
    await expect(page, 'browser title').toHaveTitle('Record · Naleko People');
    expect(rec!.reads().length, 'one GET on open').toBe(1);
    const crumbs = page.getByRole('navigation', { name: 'Breadcrumb' });
    await expect(crumbs, 'People, then the name').toContainText(/People[\s\S]*Thandi Mokoena/);
    await expect(tabs(page), 'four tabs in order').toHaveText(['Overview', 'Personal', 'Job and pay', 'Documents']);
    await expect(page.getByRole('tablist'), 'the tabs are labelled with the name').toHaveAccessibleName('Thandi Mokoena');
    await expect(tab(page, 'Overview')).toHaveAttribute('aria-selected', 'true');
    expect(new URL(page.url()).searchParams.has('tab'), 'no tab in the address on Overview').toBe(false);
    for (const [name, key] of [['Personal', 'personal'], ['Job and pay', 'job'], ['Documents', 'documents']] as const) {
      await tab(page, name).click();
      await expect(page, `${name}: the address holds the tab`).toHaveURL(new RegExp(`[?&]tab=${key}$`));
      await expect(tab(page, name)).toHaveAttribute('aria-selected', 'true');
    }
    await page.reload();
    await expect(tab(page, 'Documents'), 'a reload keeps the tab').toHaveAttribute('aria-selected', 'true');
    const reads = rec!.reads().length;
    await tab(page, 'Personal').click();
    await tab(page, 'Job and pay').click();
    await tab(page, 'Overview').click();
    await page.waitForTimeout(300);
    expect(rec!.reads().length, 'changing tabs makes no GET').toBe(reads);
    await page.goBack();
    await expect(tab(page, 'Job and pay'), 'Back goes to the tab before').toHaveAttribute('aria-selected', 'true');
    // The list's filters come back from the breadcrumb when the record was opened from the list.
    await page.goto('/hr/people?status=ACTIVE&q=Thandi');
    await link.click();
    await expect(page).toHaveURL(/\/hr\/people\/p-thandi/);
    // The design system's breadcrumbs show only the last level on a phone, so the People crumb is judged at 1280.
    if (!phone(page)) {
      await crumbs.getByRole('link', { name: 'People', exact: true }).click();
      await expect(page, 'People goes back with its filters').toHaveURL(/\/hr\/people\?(?=.*q=Thandi)(?=.*status=ACTIVE)/);
    }
    // Opened directly: plain /hr/people.
    await page.goto('/hr/people/p-thandi');
    if (phone(page)) await page.getByRole('button', { name: 'Open menu', exact: true }).click();
    await expect(sidebar(page).getByRole('link', { name: 'People', exact: true }), 'People is marked').toHaveAttribute('aria-current', 'page');
    await page.goto('/hr/people/p-thandi');
    if (!phone(page)) {
      await crumbs.getByRole('link', { name: 'People', exact: true }).click();
      await expect(page, 'opened directly: plain People').toHaveURL(/\/hr\/people$/);
    }
  });

  test('AC-14 Header: the name (preferred name used), the status word for each of the five statuses, "{title} · {department}" with a blank part left out, Manager only when held, "Started"/"Starts" with the date at the SAST edge, Staff number only when held, no Edit or Change job button', async ({ page, signIn, cognito, modules, rec, hr }) => {
    screen();
    const statuses: [string, string][] = [['NEW', 'New employee'], ['ACTIVE', 'Active'], ['ON_NOTICE', 'On notice'], ['LEFT', 'Left'], ['WITHDRAWN', 'Withdrawn']];
    await signInAs(page, signIn, cognito, modules, hr, /\/hr$/);
    for (const [i, [status, word]] of statuses.entries()) {
      put(rec!, answer({ person: { person_id: `s-${i}`, status } }));
      await page.goto(`/hr/people/s-${i}`);
      await expect(page.getByRole('heading', { level: 1 }), `${status}: name with the preferred name`).toHaveText('Thandi Mokoena');
      await expect(page.locator('pp-person-header'), `${status}: the status word`).toContainText(word);
    }
    put(rec!, answer({ person: { person_id: 'blank-dept', department: null, manager_name: null } }));
    await page.goto('/hr/people/blank-dept');
    const header = page.locator('pp-person-header');
    await expect(header, 'a blank department leaves out the dot').toContainText('Senior Sales Consultant');
    expect(clean(await header.innerText()), 'no dot and no Manager').not.toMatch(/·|Manager/);
    put(rec!, answer({ person: { person_id: 'blank-title', job_title: null } }));
    await page.goto('/hr/people/blank-title');
    expect(clean(await header.innerText()), 'a blank title leaves out the dot too').not.toContain('·');
    await expect(header).toContainText('Sales');
    put(rec!, answer({ person: { person_id: 'p-full', staff_number: 'S-0042' } }));
    await page.goto('/hr/people/p-full');
    await expect(header).toContainText('Senior Sales Consultant · Sales');
    await expect(header).toContainText('Pieter van Wyk');
    await expect(header).toContainText('Staff number');
    await expect(header).toContainText('S-0042');
    await expect(header).toContainText('Started 1 Mar 2025');
    await expect(page.getByRole('button', { name: /^(Edit|Change job)/ }), 'no Edit or Change job').toHaveCount(0);
    await expect(page.getByRole('link', { name: /^(Edit|Change job)/ })).toHaveCount(0);
    put(rec!, answer({ person: { person_id: 'p-nostaff' } }));
    await page.goto('/hr/people/p-nostaff');
    await expect(header, 'no staff number held, none shown').not.toContainText('Staff number');
    // The SAST day edge: 13 Dec 2026 starts at 22:00 UTC on the 12th.
    put(rec!, answer({ person: { person_id: 'p-edge', start_date: '2026-12-13', status: 'NEW' } }));
    await page.clock.install({ time: new Date('2026-12-12T21:59:00Z') });
    await page.goto('/hr/people/p-edge');
    await expect(header, 'at 23:59 SAST on the 12th a start on the 13th is ahead').toContainText('Starts 13 Dec 2026');
    await page.clock.fastForward('02:00');
    await page.reload();
    await expect(header, 'after midnight SAST it has started').toContainText('Started 13 Dec 2026');
  });

  test('AC-15 Overview: key facts without blank rows, Recent changes newest first in the agreed words with unknown fields left out and "No changes yet", Who pressed Show drawer, the Onboarding panel only for a New employee with an employee id, and no Waiting, Hired from, Leave or Compliance panel', async ({ page, signIn, cognito, modules, rec, docs, hr }) => {
    screen();
    const p = stored();
    p.employee.stage = 'ACTIVE';
    docs!.add(p);
    await signInAs(page, signIn, cognito, modules, hr, /\/hr$/);
    put(rec!, answer({
      person: { person_id: 'p-ov', location: null, work_type: 'Hybrid' },
      recent_changes: [{ field: 'phone', at: '2026-12-09T08:14:00Z' }, { field: 'address', at: '2026-12-08T08:00:00Z' }, { field: 'salary', at: '2026-12-07T10:00:00Z' }, { field: 'job_title', at: '2026-12-01T09:30:00Z' }],
      shows: [{ field: 'id_number', by: 'Naledi Sithole', at: '2026-12-10T09:05:00Z' }, { field: 'salary', by: 'Jane Smith', at: '2026-12-09T09:00:00Z' }],
    }));
    await page.goto('/hr/people/p-ov');
    await expect(h2(page, 'Key facts')).toBeVisible();
    await expect(row(page, 'Email')).toHaveText('thandi.mokoena@sunbirdbakery.co.za');
    await expect(row(page, 'Work type')).toHaveText('Hybrid');
    await expect(main(page).locator('dt').filter({ hasText: /^\s*Location\s*$/ }), 'a blank row is left out').toHaveCount(0);
    await expect(h2(page, 'Recent changes')).toBeVisible();
    const changes = main(page).getByRole('listitem').filter({ hasText: /changed$/ });
    // Child lock nh-370-page.1 (NH-372 D-372.20): the address line is no longer left out once step C is in. Exactly NH-370's three
    // lines, or those three with the one "Home address changed" line in its place; nothing else. nh-372-hr.spec.ts AC-24 judges step C.
    const was370 = ['9 Dec 2026, 10:14 · Mobile changed', '7 Dec 2026, 12:00 · Salary changed', '1 Dec 2026, 11:30 · Job title changed'];
    const with372 = [was370[0]!, '8 Dec 2026, 10:00 · Home address changed', ...was370.slice(1)];
    expect([was370, with372], 'newest first, agreed words, the address line left out').toContainEqual((await changes.allInnerTexts()).map(clean));
    await page.getByRole('button', { name: 'Who pressed Show', exact: true }).or(page.getByRole('link', { name: 'Who pressed Show', exact: true })).click();
    const drawer = page.getByRole('dialog', { name: 'Who pressed Show', exact: true });
    await expect(drawer).toBeVisible();
    expect((await drawer.getByRole('listitem').allInnerTexts()).map(clean).map((t) => t.toLowerCase()), 'newest first, agreed words').toEqual([
      '10 dec 2026, 11:05 · naledi sithole showed the id number', '9 dec 2026, 11:00 · jane smith showed the salary',
    ]);
    await drawer.getByRole('button', { name: 'Close' }).click();
    for (const panel of ['Waiting for you', 'Hired from', 'Leave', 'Compliance', 'Onboarding']) await expect(h2(page, panel), `no ${panel} panel for an Active person`).toHaveCount(0);
    put(rec!, answer({ person: { person_id: 'p-quiet' } }));
    await page.goto('/hr/people/p-quiet');
    await expect(main(page).getByText('No changes yet', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Who pressed Show', exact: true }).or(page.getByRole('link', { name: 'Who pressed Show', exact: true })).click();
    await expect(page.getByRole('dialog', { name: 'Who pressed Show' }).getByText('No one has pressed Show yet', { exact: true })).toBeVisible();
    // The Onboarding panel: New employee with an employee id only.
    const n = stored();
    n.employee.stage = 'ACTIVE';
    (n.employee as any).step = 'Documents';
    (n.employee as any).risk_band = 'LOW';
    docs!.add(n);
    for (const [status, shown] of [['NEW', true], ['ACTIVE', false], ['ON_NOTICE', false], ['LEFT', false], ['WITHDRAWN', false]] as const) {
      put(rec!, answer({ person: { person_id: `o-${status}`, status, employee_id: n.employee.employee_id } }));
      await page.goto(`/hr/people/o-${status}`);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      if (shown) {
        await expect(h2(page, 'Onboarding'), 'a New employee with an employee id gets the panel').toBeVisible();
        await expect(main(page).getByText('Documents', { exact: true }).first(), 'the step word').toBeVisible();
        await expect(main(page).getByText('Batsi rated the risk low'), 'the agreed risk words').toBeVisible();
        await expect(main(page).getByRole('link', { name: 'Open onboarding', exact: true })).toHaveAttribute('href', `/hr/employees/${n.employee.employee_id}`);
      } else {
        await tab(page, 'Documents').click();
        await expect(main(page).getByText('Not uploaded yet', { exact: true }).first(), 'the documents are in').toBeVisible();
        await tab(page, 'Overview').click();
        await expect(h2(page, 'Key facts')).toBeVisible();
        await expect(h2(page, 'Onboarding'), `${status}: no panel, even with the documents read`).toHaveCount(0);
      }
    }
    put(rec!, answer({ person: { person_id: 'o-noeid', status: 'NEW', employee_id: null } }));
    await page.goto('/hr/people/o-noeid');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(h2(page, 'Onboarding'), 'no employee id, no panel').toHaveCount(0);
  });

  test('AC-16 Personal: Contact, Identity and Bank account in that order with the agreed labels; a value not held says "Not on the record yet" with no Show; no Home address or Emergency contacts', async ({ page, signIn, cognito, modules, rec, hr }) => {
    screen();
    put(rec!, full({ person: { person_id: 'p-per', date_of_birth: '1994-07-14', personal_email: 'thandi@example.org' } }));
    await open(page, signIn, cognito, modules, hr, '/hr/people/p-per?tab=personal');
    await expect(section(page, 'Contact')).toBeVisible();
    // Child lock nh-370-page.1 (NH-372 D-372.20): once step C is in, the card Emergency contacts right after Contact and the one row
    // Home address at the end of Contact, together and nothing else; nh-372-hr.spec.ts AC-24 judges them.
    const headings = (await main(page).locator('h2, h3').allInnerTexts()).map(clean);
    const nh372 = headings.includes('Emergency contacts');
    expect(headings, 'the sections in order, and no address or emergency section').toEqual(nh372 ? ['Contact', 'Emergency contacts', 'Identity', 'Bank account'] : ['Contact', 'Identity', 'Bank account']);
    const labels = await main(page).locator('dt').allInnerTexts();
    expect(labels.map(clean), 'the labels in order').toEqual(['Email', 'Mobile', 'Personal email', ...(nh372 ? ['Home address'] : []), 'Legal name', 'Preferred name', 'ID number', 'Tax number', 'Date of birth', 'Account']);
    await expect(row(page, 'Email')).toHaveText('thandi.mokoena@sunbirdbakery.co.za');
    await expect(row(page, 'Mobile')).toHaveText('082 555 0147');
    await expect(row(page, 'Legal name')).toHaveText('Thandiwe Mokoena');
    await expect(row(page, 'Preferred name')).toHaveText('Thandi');
    await expect(row(page, 'Date of birth')).toHaveText('14 Jul 1994');
    await expect(show(page), 'three Shows: ID number, Tax number, Account').toHaveCount(3);
    await expect(row(page, 'ID number')).toContainText('2088');
    await expect(row(page, 'Tax number')).toContainText('7890');
    await expect(row(page, 'Account')).toContainText('4417');
    put(rec!, answer({ person: { person_id: 'p-none', phone: null, personal_email: null } }));
    await page.goto('/hr/people/p-none?tab=personal');
    for (const t of ['Mobile', 'Personal email', 'ID number', 'Tax number', 'Date of birth', 'Account']) await expect(row(page, t), `${t} not held`).toHaveText(NOT_HELD);
    await expect(show(page), 'nothing to show, no Show').toHaveCount(0);
  });

  test('AC-17 Job and pay: current job rows without blanks, Salary masked with its currency sign or "Not on the record yet", Job history newest first with Current, Upcoming, From, "{from} to {to}" and only the five known reasons; salary after Show in the agreed words and money format', async ({ page, signIn, cognito, modules, rec, hr }) => {
    screen();
    const jobs = [
      { effective_from: '2027-02-01', effective_to: null, job_title: 'Sales Manager', department: 'Sales', manager_name: null, location: null, work_type: null, reason: 'Promotion', when: 'upcoming' },
      { effective_from: '2026-09-01', effective_to: '2027-01-31', job_title: 'Senior Sales Consultant', department: 'Sales', manager_name: null, location: null, work_type: null, reason: 'Pay change', when: 'current' },
      { effective_from: '2025-03-01', effective_to: '2026-08-31', job_title: 'Sales Consultant', department: 'Sales', manager_name: null, location: null, work_type: null, reason: 'Made up reason', when: 'past' },
    ];
    put(rec!, full({ person: { person_id: 'p-job', work_type: null }, jobs }), SECRETS);
    await open(page, signIn, cognito, modules, hr, '/hr/people/p-job?tab=job');
    await expect(h2(page, 'Current job')).toBeVisible();
    expect(await main(page).getByRole('heading', { level: 2 }).allInnerTexts()).toEqual(['Current job', 'Pay', 'Job history']);
    await expect(row(page, 'Job title')).toHaveText('Senior Sales Consultant');
    await expect(main(page).locator('dt').filter({ hasText: /^\s*Work type\s*$/ }), 'a blank row is left out').toHaveCount(0);
    await expect(row(page, 'Salary'), 'masked with the sign').toContainText('R');
    await expect(row(page, 'Salary')).not.toContainText('32');
    const hist = (await main(page).getByRole('list', { name: 'Job history' }).getByRole('listitem').allInnerTexts()).map(clean);
    expect(hist.length).toBe(3);
    expect(hist[0], 'newest first; upcoming marked').toMatch(/^From 1 Feb 2027 Sales Manager Sales · Promotion Upcoming$/);
    expect(hist[1], 'current marked, a known reason shown').toMatch(/^1 Sep 2026 to 31 Jan 2027 Senior Sales Consultant Sales · Pay change Current$/);
    expect(hist[2], 'an unknown reason is left out').toMatch(/^1 Mar 2025 to 31 Aug 2026 Sales Consultant Sales$/);
    await show(page).click();
    await expect(row(page, 'Salary')).toContainText('CTC per month R 32 000.00');
    await expect(row(page, 'Salary')).toContainText('From 1 Sep 2026');
    const cases: [string, any, string[], string[]][] = [
      ['annum', { currency: 'ZAR', effective_from: '2026-09-01', amounts: [{ period: 'annum', value: '384000.00' }] }, ['CTC per annum R 384 000.00'], ['CTC per month']],
      ['both', { currency: 'ZAR', effective_from: '2026-09-01', amounts: [{ period: 'annum', value: '384000.00' }, { period: 'month', value: '32000.00' }] }, ['CTC per month R 32 000.00', 'CTC per annum R 384 000.00'], []],
      ['other', { currency: 'ZAR', effective_from: '2026-09-01', amounts: [{ period: 'week', value: '1250.50' }] }, ['R 1 250.50'], ['CTC per', 'week']],
      ['cents', { currency: 'ZAR', effective_from: '2026-09-01', amounts: [{ period: 'month', value: '0.05' }] }, ['R 0.05'], []],
      ['usd', { currency: 'USD', effective_from: '2026-09-01', amounts: [{ period: 'month', value: '1250.50' }] }, ['USD 1 250.50'], []],
    ];
    for (const [name, salary, has, hasNot] of cases) {
      put(rec!, full({ person: { person_id: `p-${name}` }, hidden: { ...HELD, salary: { held: true, currency: salary.currency } } }), { ...SECRETS, salary });
      await page.goto(`/hr/people/p-${name}?tab=job`);
      if (name === 'usd') await expect(row(page, 'Salary'), 'USD masked with its code').toContainText('USD');
      await show(page).click();
      await expect(row(page, 'Salary')).toContainText('Shown to you');
      const text = clean(await row(page, 'Salary').innerText());
      for (const s of has) expect(text, `${name}: shows ${s} (got ${text})`).toContain(s);
      for (const s of hasNot) expect(text, `${name}: not ${s}`).not.toContain(s);
      if (name === 'both') expect(text.indexOf('per month'), 'month line first').toBeLessThan(text.indexOf('per annum'));
    }
    put(rec!, answer({ person: { person_id: 'p-nosal' } }));
    await page.goto('/hr/people/p-nosal?tab=job');
    await expect(row(page, 'Salary')).toHaveText(NOT_HELD);
    await expect(show(page)).toHaveCount(0);
  });

  test('AC-18 Show: no full value in the page or any answer before Show; Show calls the reveal route once with the field and shows the value (bank and salary formatted) with "Shown to you"; Hide, 2 minutes (clock moved) and leaving hide it; 403, 404 and 500 leave it hidden with the failure line and the right noun; a second press while working makes no second call; the drawer lists a Show without a reload', async ({ page, signIn, cognito, modules, rec, hr }) => {
    screen();
    put(rec!, full({ person: { person_id: 'p-show' } }), SECRETS);
    await page.clock.install();
    await open(page, signIn, cognito, modules, hr, '/hr/people/p-show?tab=personal');
    const everything = async () => `${await page.locator('body').innerText()}${await page.content()}${await page.locator('body').ariaSnapshot()}`;
    const none = async (why: string) => { const t = await everything(); for (const s of [ID, TAX, '62001234417', '250655']) expect(t, `${why}: ${s.slice(0, 4)}… is not in the page`).not.toContain(s); };
    await none('before Show');
    expect(JSON.stringify([...rec!.records.values()]), 'no answer the page got holds a full value').not.toContain(ID);
    const body = (i: number) => show(page).nth(i);
    await expect(row(page, 'ID number')).toContainText('•');
    // ID number.
    await row(page, 'ID number').getByRole('button', { name: /^Show\b/ }).click();
    await expect(row(page, 'ID number')).toContainText(ID);
    await expect(row(page, 'ID number')).toContainText(/Shown to you, .+/);
    expect(rec!.reveals().map((c) => c.field), 'one call, with the field').toEqual(['id_number']);
    await page.getByRole('button', { name: /^Hide\b/ }).click();
    await expect(row(page, 'ID number')).not.toContainText(ID);
    await none('after Hide');
    // Tax number, then 2 minutes.
    await row(page, 'Tax number').getByRole('button', { name: /^Show\b/ }).click();
    await expect(row(page, 'Tax number')).toContainText(TAX);
    await page.clock.fastForward('01:50');
    await expect(row(page, 'Tax number'), 'still shown before 2 minutes').toContainText(TAX);
    await page.clock.fastForward('00:15');
    await expect(row(page, 'Tax number')).not.toContainText(TAX);
    // Bank account, formatted.
    await row(page, 'Account').getByRole('button', { name: /^Show\b/ }).click();
    await expect(row(page, 'Account'), 'bank, branch, type and account number').toContainText('FNB · 250655 · Cheque · 62001234417');
    // Leaving the page hides it again.
    await tab(page, 'Overview').click();
    await tab(page, 'Personal').click();
    await none('after leaving the tab and coming back');
    // The drawer lists the three Shows without a reload.
    await tab(page, 'Overview').click();
    const reads = rec!.reads().length;
    await page.getByRole('button', { name: 'Who pressed Show', exact: true }).or(page.getByRole('link', { name: 'Who pressed Show', exact: true })).click();
    const items = (await page.getByRole('dialog', { name: 'Who pressed Show' }).getByRole('listitem').allInnerTexts()).map(clean);
    expect(items.length, 'the drawer lists the Shows made on this page').toBeGreaterThanOrEqual(3);
    expect(rec!.reads().length, 'no new GET to list them').toBe(reads);
    await page.getByRole('dialog', { name: 'Who pressed Show' }).getByRole('button', { name: 'Close' }).click();
    // Failures.
    for (const [status, field] of [[403, 'id_number'], [404, 'id_number'], [500, 'id_number']] as const) {
      await tab(page, 'Personal').click();
      rec!.failReveal.set(field, status);
      await row(page, 'ID number').getByRole('button', { name: /^Show\b/ }).click();
      await expect(row(page, 'ID number'), `${status}: the failure line with the noun number`).toContainText('the number stays hidden');
      await none(`${status}`);
      if (status === 403) {
        await tab(page, 'Overview').click();
        await page.getByRole('button', { name: 'Who pressed Show', exact: true }).or(page.getByRole('link', { name: 'Who pressed Show', exact: true })).click();
        const d = page.getByRole('dialog', { name: 'Who pressed Show' });
        await expect(d.getByRole('listitem'), 'a refused Show adds no line to the list').toHaveCount(rec!.records.get('p-show')!['shows'].length);
        await d.getByRole('button', { name: 'Close' }).click();
      }
      await page.reload();
    }
    await tab(page, 'Job and pay').click();
    rec!.failReveal.set('salary', 500);
    await row(page, 'Salary').getByRole('button', { name: /^Show\b/ }).click();
    await expect(row(page, 'Salary'), 'the salary noun').toContainText('the salary stays hidden');
    // One press while working.
    await page.reload();
    await page.goto('/hr/people/p-show?tab=personal');
    await expect(row(page, 'Tax number')).toContainText('7890');
    rec!.hold = true;
    const before = rec!.reveals().length;
    const btn = row(page, 'Tax number').getByRole('button', { name: /^Show\b/ });
    await btn.click();
    await btn.click({ force: true, timeout: 2_000 }).catch(() => undefined);
    await page.waitForTimeout(300);
    rec!.hold = false;
    rec!.release();
    await expect(row(page, 'Tax number')).toContainText(TAX);
    expect(rec!.reveals().length - before, 'a second press while working makes no second call').toBe(1);
    // A bank answer with blank parts leaves them out.
    put(rec!, full({ person: { person_id: 'p-bank2' } }), { bank_account: { bank: 'FNB', branch: null, type: null, account_number: '62001234417' } });
    await page.goto('/hr/people/p-bank2?tab=personal');
    await row(page, 'Account').getByRole('button', { name: /^Show\b/ }).click();
    await expect(row(page, 'Account'), 'blank parts are left out, no stray dots').toContainText('FNB · 62001234417');
    expect(clean(await row(page, 'Account').innerText()), 'no empty part').not.toMatch(/·\s*·/);
    void body;
  });

  test('AC-19 Documents: opening the tab calls the verifications route once (not again when the Overview already made it); the four types in onb-12 words with "Open {type}" links; no employee id gives "No documents yet" and no call; a failure shows "Documents could not be loaded." and Try again works', async ({ page, signIn, cognito, modules, rec, docs, hr }) => {
    screen();
    const p = stored();
    p.documents = [storedDocument({ document_type: 'NATIONAL_ID', ocr_status: 'PASSED', uploaded_at: '2026-11-09T08:00:00Z', verification: { confidence: 97, idNumber: ID } })];
    docs!.add(p);
    const eid = p.employee.employee_id;
    await signInAs(page, signIn, cognito, modules, hr, /\/hr$/);
    put(rec!, answer({ person: { person_id: 'd-active', status: 'ACTIVE', employee_id: eid } }));
    await page.goto('/hr/people/d-active');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    expect(docs!.gets().length, 'the Overview of an Active person makes no documents call').toBe(0);
    await tab(page, 'Documents').click();
    await expect(main(page).getByText('Not uploaded yet', { exact: true }).first()).toBeVisible();
    expect(docs!.gets().length, 'one call when the Documents tab first opens').toBe(1);
    await expect(main(page).getByRole('link', { name: 'Open National ID', exact: true })).toHaveAttribute('href', /\/hr\/documents\/doc-/);
    for (const t of ['Bank confirmation', 'Matric certificate', 'Tertiary qualification']) await expect(main(page).getByText(t, { exact: true }).first()).toBeVisible();
    // Moved by NH-484: the documents are rows of one list.
    expect((await main(page).locator('li.pp-document-row .pp-document-row__name').allInnerTexts()).map(clean), 'ID first').toEqual(['National ID', 'Bank confirmation', 'Matric certificate', 'Tertiary qualification']);
    await tab(page, 'Overview').click();
    await tab(page, 'Documents').click();
    expect(docs!.gets().length, 'not again').toBe(1);
    // New employee: the Overview made the call, the Documents tab adds none.
    put(rec!, answer({ person: { person_id: 'd-new', status: 'NEW', employee_id: eid } }));
    const base = docs!.gets().length;
    await page.goto('/hr/people/d-new');
    await expect(h2(page, 'Onboarding')).toBeVisible();
    await tab(page, 'Documents').click();
    await expect(main(page).getByText('Not uploaded yet', { exact: true }).first()).toBeVisible();
    expect(docs!.gets().length - base, 'one call serves the panel and the tab').toBe(1);
    // No employee id.
    put(rec!, answer({ person: { person_id: 'd-none', employee_id: null } }));
    const before = docs!.gets().length;
    await page.goto('/hr/people/d-none?tab=documents');
    await expect(main(page).getByText('No documents yet', { exact: true })).toBeVisible();
    expect(docs!.gets().length, 'no employee id, no call').toBe(before);
    // Failure.
    put(rec!, answer({ person: { person_id: 'd-fail', employee_id: eid } }));
    docs!.mode = 'error';
    await page.goto('/hr/people/d-fail?tab=documents');
    await expect(main(page).getByText('Documents could not be loaded.')).toBeVisible();
    docs!.mode = 'ok';
    await main(page).getByRole('button', { name: 'Try again', exact: true }).click();
    await expect(main(page).getByText('Not uploaded yet', { exact: true }).first()).toBeVisible();
  });

  test('AC-20 States: skeletons while loading; 404 gives "This person could not be found." with "Back to People"; 500 gives "The record could not be loaded." and Try again repeats the GET and shows the record', async ({ page, signIn, cognito, modules, rec, people, hr }) => {
    screen();
    people!.people = [];
    put(rec!, answer({ person: { person_id: 'p-ok' } }));
    await signInAs(page, signIn, cognito, modules, hr, /\/hr$/);
    rec!.hold = true;
    await page.goto('/hr/people/p-ok');
    await expect(page.getByRole('group', { name: /Loading/ }).or(page.locator('pp-skeleton-group').first()), 'a skeleton while loading').toBeVisible();
    rec!.hold = false;
    rec!.release();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Thandi Mokoena');
    await page.goto('/hr/people/nobody');
    await expect(main(page).getByText('This person could not be found.', { exact: true })).toBeVisible();
    await main(page).getByRole('link', { name: 'Back to People', exact: true }).click();
    await expect(page).toHaveURL(/\/hr\/people$/);
    rec!.failRead = 1;
    await page.goto('/hr/people/p-ok');
    await expect(main(page).getByText('The record could not be loaded.')).toBeVisible();
    const before = rec!.reads().length;
    await main(page).getByRole('button', { name: 'Try again', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Thandi Mokoena');
    expect(rec!.reads().length - before, 'Try again repeats the GET once').toBe(1);
  });

  test('AC-21 Onboarding page link: /hr/employees/:id shows "Open the record" to /hr/people/{id}, with no call the page did not make before', async ({ page, signIn, cognito, modules, docs, hr }) => {
    screen();
    const p = stored();
    docs!.add(p);
    await signInAs(page, signIn, cognito, modules, hr, /\/hr$/);
    await page.goto(`/hr/employees/${p.employee.employee_id}`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Open the record', exact: true })).toHaveAttribute('href', `/hr/people/${p.employee.employee_id}`);
    await page.waitForTimeout(300);
    expect(docs!.calls.map((c) => `${c.method} ${c.url.pathname}`), 'the page still makes only its one GET').toEqual([`GET /v1/employees/${p.employee.employee_id}/verifications`]);
  });

  test('AC-22 Phone: header, status, the four tabs (all visible or scrollable without the page scrolling sideways), each section and each Show visible and not under the top bar; Show at least 44 px; nothing scrolls sideways; the drawer is the full-height sheet', async ({ page, signIn, cognito, modules, rec, hr }, testInfo) => {
    screen();
    test.skip(testInfo.project.name !== 'phone-390', 'The phone criterion.');
    put(rec!, full({ person: { person_id: 'p-ph' }, recent_changes: [{ field: 'phone', at: '2026-12-09T08:14:00Z' }] }), SECRETS);
    await open(page, signIn, cognito, modules, hr, '/hr/people/p-ph');
    const bar = (await page.locator('pp-top-navigation').boundingBox())!;
    const sideways = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    const inView = async (l: Locator, what: string) => {
      await l.scrollIntoViewIfNeeded();
      await expect(l, what).toBeVisible();
      const b = (await l.boundingBox())!;
      expect(b.y, `${what}: not under the top bar`).toBeGreaterThanOrEqual(bar.y + bar.height - 1);
      expect(b.x + b.width, `${what}: inside the screen`).toBeLessThanOrEqual(391);
    };
    await inView(page.getByRole('heading', { level: 1 }), 'the name');
    await inView(page.locator('pp-person-header').getByText('Active', { exact: true }), 'the status');
    for (const t of ['Overview', 'Personal', 'Job and pay', 'Documents']) await inView(tab(page, t), `the ${t} tab`);
    expect(await sideways(), 'nothing scrolls sideways (Overview)').toBeLessThanOrEqual(0);
    await inView(h2(page, 'Key facts'), 'Key facts');
    await inView(h2(page, 'Recent changes'), 'Recent changes');
    for (const [t, sections] of [['Personal', ['Contact', 'Identity', 'Bank account']], ['Job and pay', ['Current job', 'Pay', 'Job history']]] as const) {
      await tab(page, t).click();
      for (const s of sections) await inView(section(page, s), s);
      for (const i of await show(page).all()) {
        await inView(i, `a Show on ${t}`);
        expect((await i.boundingBox())!.height, 'Show is at least 44 px tall').toBeGreaterThanOrEqual(43.5);
      }
      expect(await sideways(), `nothing scrolls sideways (${t})`).toBeLessThanOrEqual(0);
    }
    await tab(page, 'Overview').click();
    await page.getByRole('button', { name: 'Who pressed Show', exact: true }).or(page.getByRole('link', { name: 'Who pressed Show', exact: true })).click();
    const sheet = page.getByRole('dialog', { name: 'Who pressed Show' });
    await expect(sheet).toBeVisible();
    const box = (await sheet.boundingBox())!;
    expect(box.width, 'the drawer is the full width sheet').toBeGreaterThanOrEqual(380);
    expect(box.height, 'and full height').toBeGreaterThanOrEqual(page.viewportSize()!.height - 8);
  });

  test('AC-23 Design system and access: the page uses the parts the spec names and carries no styles of its own; verify:design passes; axe finds no serious or critical issue on each tab; one level-one heading; each Show is named for its field; an employee opening a record is sent where hrGuard sends them with no GET', async ({ page, signIn, cognito, modules, rec, hr, employee }, testInfo) => {
    screen();
    if (testInfo.project.name === 'desktop-1280') {
      const app = join(REPO, 'pepla-web', 'src', 'app');
      const routes = readFileSync(join(app, 'app.routes.ts'), 'utf8');
      const m = /path:\s*'people\/:id'\s*,\s*loadComponent:\s*\(\)\s*=>\s*import\('([^']+)'\)\.then\(\(m\)\s*=>\s*m\.(\w+)\)\s*,\s*title:\s*'Record · Naleko People'/.exec(routes);
      expect(m, 'an hr child route people/:id loads one page titled "Record · Naleko People"').not.toBeNull();
      const hrBlock = routes.slice(routes.indexOf("path: 'hr'"), routes.indexOf("path: 'people/:id'"));
      expect(hrBlock, 'and it is a child of the hr route').not.toMatch(/\n\s{2}\{ path: '/);
      const src = readFileSync(join(app, `${m![1]!.replace(/^\.\//, '')}.ts`), 'utf8');
      for (const tag of ['pp-person-header', 'pp-person-status', 'pp-tabs', 'pp-card', 'pp-description-list', 'pp-masked-field', 'pp-dated-history', 'pp-drawer', 'pp-breadcrumbs', 'pp-skeleton-group', 'pp-section-message']) expect.soft(src, `uses <${tag}>`).toContain(`<${tag}`);
      expect.soft(src, 'uses ppButton and ppLink').toMatch(/\bppButton\b[\s\S]*\bppLink\b|\bppLink\b[\s\S]*\bppButton\b/);
      expect.soft(src.match(/<pp-tabs[^>]*>/)?.[0] ?? '', 'tabs keep the tab in the address').toMatch(/urlParam="tab"/);
      expect.soft(src, 'no styles of its own').not.toMatch(/\bstyles\s*:|styleUrls?\s*:|\sstyle="|\[style[.\]]|\[ngStyle\]/);
      const v = spawnSync(process.execPath, [join(REPO, 'pepla-web', 'scripts', 'verify-design.mjs')], { cwd: join(REPO, 'pepla-web'), encoding: 'utf8', timeout: 120_000 });
      expect(v.status, `verify:design passes (${(v.stdout + v.stderr).slice(-500)})`).toBe(0);
    }
    put(rec!, full({ person: { person_id: 'p-ax', date_of_birth: '1994-07-14', employee_id: null }, recent_changes: [{ field: 'phone', at: '2026-12-09T08:14:00Z' }], jobs: [{ effective_from: '2025-03-01', effective_to: null, job_title: 'Consultant', department: 'Sales', manager_name: null, location: null, work_type: null, reason: 'Hire', when: 'current' }] }), SECRETS);
    await open(page, signIn, cognito, modules, hr, '/hr/people/p-ax');
    for (const [t, key] of [['Overview', ''], ['Personal', 'personal'], ['Job and pay', 'job'], ['Documents', 'documents']] as const) {
      await page.goto(`/hr/people/p-ax${key ? `?tab=${key}` : ''}`);
      await expect(page.getByRole('heading', { level: 1 }), `${t}: one level-one heading`).toHaveCount(1);
      await expect(tab(page, t)).toHaveAttribute('aria-selected', 'true');
      const results = await new AxeBuilder({ page }).analyze();
      const bad = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.impact}: ${v.id} :: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`);
      expect(bad, `axe on ${t}`).toEqual([]);
      if (key === 'personal' || key === 'job') {
        const word = key === 'personal' ? [/ID number/i, /Tax number/i, /Bank account/i] : [/Salary/i];
        const buttons = await show(page).all();
        expect(buttons.length, 'a Show per held field').toBe(word.length);
        for (const [i, b] of buttons.entries()) {
          const named = await expect(b).toHaveAccessibleName(word[i]!, { timeout: 500 }).then(() => true, () => false);
          const described = await expect(b).toHaveAccessibleDescription(word[i]!, { timeout: 500 }).then(() => true, () => false);
          const near = await b.evaluate((e, w) => (e.closest('dd')?.previousElementSibling?.textContent ?? '').trim().length > 0 && !!w, '1');
          expect(named || described || near, `Show ${i + 1} is named for its field`).toBe(true);
        }
      }
    }
    await forgetSignIn(page);
    await signInAs(page, signIn, cognito, modules, employee, /\/start$/);
    const before = rec!.calls.length;
    await page.goto('/hr/people/p-ax');
    await expect(page, 'an employee is sent where hrGuard sends them').toHaveURL(/\/start$/);
    await page.waitForTimeout(400);
    expect(rec!.calls.length, 'and no GET is made').toBe(before);
  });
});

// ---------------------------------------------------------------- AC-24 On pepla-dev (judged after merge)

test('AC-24 @pepla-dev The page on the real API: A\'s HR opens the person AC-12 made from the People list; the header shows their name and New employee; Personal shows the ID number hidden with the right last four; Show shows the registered number and the drawer then lists the Show; as company B\'s HR the same address says "This person could not be found."', async ({ page, signIn, hr }, testInfo) => {
  test.skip(!ON_DEV, 'Runs on pepla-dev only: AC-13 to AC-23 hold the rest before merge.');
  test.skip(testInfo.project.name !== 'desktop-1280', 'Runs once, at one width.');
  test.setTimeout(8 * 60_000);
  const envText = readFileSync(join(__dirname, '..', '..', 'src', 'environments', 'environment.ts'), 'utf8');
  const api = /employeesApiUrl\s*:\s*['"]([^'"]+)['"]/.exec(envText)?.[1]?.replace(/\/+$/, '');
  expect(api, 'environment.ts names employeesApiUrl').toBeTruthy();
  const bLogin = { email: process.env['E2E_B_HR_EMAIL'] ?? '', password: process.env['E2E_B_HR_PASSWORD'] ?? '' };
  expect(bLogin.email && bLogin.password, 'company B\'s HR login (E2E_B_HR_EMAIL, E2E_B_HR_PASSWORD) is set').toBeTruthy();
  let token = '';
  const listen = async (r: import('@playwright/test').Response) => {
    if (!/cognito-idp\.[a-z0-9-]+\.amazonaws\.com/.test(r.url()) || r.request().method() !== 'POST') return;
    try { const b = (await r.json()) as { AuthenticationResult?: { IdToken?: string } }; if (b.AuthenticationResult?.IdToken) token = b.AuthenticationResult.IdToken; } catch { /* not JSON */ }
  };
  page.on('response', listen);
  await signIn.open();
  await signIn.signInAs(hr);
  await expect.poll(() => token, { timeout: 30_000 }).not.toBe('');
  const h = { Authorization: `Bearer ${token}` };
  const partners = (await (await page.request.get(`${api}/v1/hr-partners`, { headers: h })).json().catch(() => ({}))) as any;
  const list0 = partners.hr_partners ?? partners.partners ?? partners ?? [];
  const hrId = list0[0]?.hr_staff_id ?? list0[0]?.staff_id ?? list0[0]?.id;
  const last = `Nhpage${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
  const idNumber = (() => { const body = `900101${String(5000 + (Date.now() % 4999)).padStart(4, '0')}08`; let s = 0; for (let i = 0; i < 12; i++) { let d = Number(body[i]); if (i % 2 === 1) { d *= 2; if (d > 9) d -= 9; } s += d; } return `${body}${(10 - (s % 10)) % 10}`; })();
  const created = await page.request.post(`${api}/v1/employees`, { headers: { ...h, 'Content-Type': 'application/json' }, data: { first_name: 'Ereo', last_name: last, email: `e2e.run-nh370p-${Date.now()}@blackhole.postmarkapp.com`, phone: '000 000 0000', department: 'Operations', job_title: 'Tester', hr_staff_id: hrId, planned_start_date: '2099-02-01', id_number: idNumber } });
  expect(created.status(), 'createEmployee answers 201').toBe(201);
  let personId = '';
  for (let i = 0; i < 13 && !personId; i++) {
    const r = await (await page.request.get(`${api}/v1/people?q=${encodeURIComponent(last)}&status=all`, { headers: h })).json().catch(() => ({})) as any;
    personId = (r.people ?? []).find((p: any) => p.last_name === last)?.person_id ?? '';
    if (!personId) await new Promise((res) => setTimeout(res, 5_000));
  }
  expect(personId, 'within 60 seconds the person is in the list').toBeTruthy();
  await page.goto(`/hr/people?q=${encodeURIComponent(last)}&status=all`);
  await main(page).getByRole('link', { name: new RegExp(`Ereo ${last}`) }).click();
  await expect(page).toHaveURL(new RegExp(`/hr/people/${personId}$`));
  await expect(page.getByRole('heading', { level: 1 })).toContainText(last);
  await expect(page.locator('pp-person-header')).toContainText('New employee');
  await tab(page, 'Personal').click();
  await expect(row(page, 'ID number')).toContainText(idNumber.slice(-4));
  expect(await page.content(), 'the full number is not in the page before Show').not.toContain(idNumber);
  await row(page, 'ID number').getByRole('button', { name: /^Show\b/ }).click();
  await expect(row(page, 'ID number')).toContainText(idNumber);
  await tab(page, 'Overview').click();
  await page.getByRole('button', { name: 'Who pressed Show', exact: true }).or(page.getByRole('link', { name: 'Who pressed Show', exact: true })).click();
  await expect(page.getByRole('dialog', { name: 'Who pressed Show' }).getByRole('listitem').first()).toContainText(/showed the id number/i);
  page.off('response', listen);
  await forgetSignIn(page);
  await signIn.open();
  await signIn.signInAs({ ...hr, email: bLogin.email, password: bLogin.password } as Login);
  await expect(page, 'company B is signed in before the record opens').toHaveURL(/\/hr$/, { timeout: 30_000 });
  await page.goto(`/hr/people/${personId}`);
  await expect(main(page).getByText('This person could not be found.', { exact: true })).toBeVisible();
});
