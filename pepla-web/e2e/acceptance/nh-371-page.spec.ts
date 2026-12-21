import AxeBuilder from '@axe-core/playwright';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Locator, Page, Request } from '@playwright/test';
import { REPO } from './support/infra-harness';
import { ON_DEV, expect, test as base, type Login } from './support/fixtures';
import type { CognitoFake, FakeAccount } from './support/cognito-fake';
import { ModulesFake } from './support/mod-02/modules-fake';
import { PeopleFake, type FakePerson } from './support/nh-369/people-fake';
import { DocumentsFake } from './support/documents-fake';
import { RecordFake, answer, type RecordAnswer } from './support/nh-370/record-fake';
import { EditFake } from './support/nh-371-page/edit-fake';
import { forgetSignIn } from './support/sign-in-again';

/**
 * NH-371 step C (ER-07) HR edits and Change job on the record page /hr/people/:id (spec onboarding-cards/specs/NH-371.md, AC-23 to
 * AC-31; decisions D-371.29 to D-371.31 and, for what the spec left open, D-371.C1 to D-371.C9 in onboarding-cards/DECISIONS.md).
 * AC-23 to AC-30 open the app at 1280 and 390 against stand-ins: the NH-370 record stand-in (GET and Show), the NH-369 people stand-in
 * (the manager search) and this card's edit stand-in (support/nh-371-page/edit-fake.ts: PATCH /v1/people/{id} and
 * POST /v1/people/{id}/job-changes, to step A's contract). AC-31 is the one dev test (@pepla-dev). The server is step A (nh-371.spec.ts).
 * Words marked "to confirm" in the spec (W-371.x) are tested as written; if Iggie changes one, a child lock moves that line.
 * Nothing here calls AWS, Bedrock or any paid AI.
 */
type Fixtures = { rec: RecordFake | null; people: PeopleFake | null; modules: ModulesFake | null; docs: DocumentsFake | null; edit: EditFake | null };
const test = base.extend<Fixtures>({
  rec: [async ({ context }, use) => { if (ON_DEV) return use(null); const f = new RecordFake(); await f.install(context); await use(f); }, { auto: true }],
  people: [async ({ context }, use) => { if (ON_DEV) return use(null); const f = new PeopleFake(); await f.install(context); await use(f); }, { auto: true }],
  modules: [async ({ context, cognito }, use) => { if (ON_DEV) return use(null); const f = new ModulesFake((e) => cognito!.subOf(e)); await f.install(context); await use(f); }, { auto: true }],
  docs: [async ({ context, baseURL }, use) => { if (ON_DEV) return use(null); const f = new DocumentsFake(new URL(baseURL!).origin); await f.install(context); await use(f); }, { auto: true }],
  // After the record and people stand-ins: the newest route is asked first, and it hands GET and Show back to the record stand-in.
  edit: [async ({ context, rec, people }, use) => { if (ON_DEV || !rec || !people) return use(null); const f = new EditFake(rec); await f.install(context); await use(f); }, { auto: true }],
});
const screen = () => test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the stand-ins.');
const phone = (page: Page) => (page.viewportSize()?.width ?? 1280) < 768;
const main = (page: Page) => page.locator('main');
const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true });
const clean = (s: string) => s.replace(/\s+/g, ' ').trim();
/** The value cell of a row in a description list inside `scope`. */
const row = (scope: Locator, term: string): Locator => scope.locator('dt').filter({ hasText: new RegExp(`^\\s*${term}\\s*$`) }).locator('xpath=following-sibling::dd[1]');
/** A section of the Personal tab: the card or section card whose heading is `name` (heading level 2 or 3). */
const card = (page: Page, name: string): Locator => main(page).locator('pp-section-card, pp-card').filter({ has: page.getByRole('heading', { name, exact: true }) });
const editButton = (page: Page, section: string) => main(page).getByRole('button', { name: `Edit ${section.toLowerCase()}`, exact: true });
const edits = (page: Page) => main(page).getByRole('button', { name: /^Edit\b/ });
const save = (scope: Locator) => scope.getByRole('button', { name: 'Save', exact: true });
const cancel = (scope: Locator) => scope.getByRole('button', { name: 'Cancel', exact: true });
const drawer = (page: Page) => page.getByRole('dialog', { name: 'Change job' });
const changeJob = (page: Page) => main(page).getByRole('button', { name: 'Change job', exact: true });
const field = (scope: Locator, label: string) => scope.getByLabel(label, { exact: true });

const NOT_HELD = 'Not on the record yet';
// Screen words (spec section 3; W-371.x are "to confirm" under rule 7a, D-371.C3 for the field lines).
const W2 = "Email can't be changed here. It is how they sign in.";
const W4 = 'No manager';
const W5 = 'Search for a person';
const W8 = (d: string) => `There is already a change on ${d}. Replace it?`;
const W9 = 'This change is dated in the past. Lines after it keep their own details.';
const W10 = (d: string) => `There is already a planned change on ${d}. You can change it by choosing that date, or add another once it has taken effect.`;
const W11 = 'Changes older than 3 months need the owner.';
const W12 = "You can't change your own record here. Ask the owner.";
const W13 = { MANAGER_NOT_FOUND: 'That person could not be found.', MANAGER_NOT_ACTIVE: 'That person has left.', MANAGER_LOOP: "A person can't be their own manager, or report to someone who reports to them." };
const LINE = { phone: 'Use numbers and spaces only, like 081 234 5678.', personal_email: 'Check the email address', date_of_birth: 'Enter a real date', amounts: 'Enter an amount, for example 32000.00' };
const CHANGED = 'Someone else changed this. Here is the latest.';
const FAILED = 'This could not be saved. Your changes are still here. Try again.';

const HELD = { id_number: { held: true, last4: '2088' }, tax_number: { held: true, last4: '7890' }, bank_account: { held: true, last4: '4417' }, salary: { held: true, currency: 'ZAR' } };
const SECRETS = { id_number: '9407145012088', tax_number: '1234567890', bank_account: { bank: 'FNB', branch: '250655', type: 'Cheque', account_number: '62001234417' }, salary: { currency: 'ZAR', effective_from: '2025-03-01', amounts: [{ period: 'month', value: '28000.00' }] } };
const SIZWE = { name: 'Sizwe Mokoena', relationship: 'Brother', phone: '083 555 0192' };
const CURRENT = { effective_from: '2025-03-01', effective_to: null, job_title: 'Senior Sales Consultant', department: 'Sales', manager_name: 'Pieter van Wyk', location: 'Cape Town', work_type: null, reason: 'Hire', when: 'current' };
/** A whole record of Thandi Mokoena (version 4) with every Personal value held. */
const person = (id: string, over: Record<string, unknown> = {}, rest: Record<string, unknown> = {}): RecordAnswer => answer({
  person: { person_id: id, personal_email: 'thandi.m@example.com', address: '14 Bree Street, Cape Town, 8001', date_of_birth: '1994-07-14', staff_number: 'SB-0147', ...over } as any,
  emergency_contacts: [SIZWE], hidden: HELD, jobs: [CURRENT], ...rest,
} as any);
const put = (rec: RecordFake, a: RecordAnswer, secrets: Record<string, unknown> = SECRETS) => { rec.records.set(a['person'].person_id, a); rec.secrets.set(a['person'].person_id, secrets as any); };
const listPerson = (o: Partial<FakePerson> & { person_id: string; first_name: string; last_name: string }): FakePerson => ({ status: 'ACTIVE', job_title: null, department: null, manager_name: null, start_date: null, ...o });

/** "14 Dec 2026" for an ISO date, as the page writes dates. */
const dayText = (iso: string) => { const [y, m, d] = iso.split('-').map(Number); return `${d} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m! - 1]} ${y}`; };
/** The date picker's name for a day: "Thursday 10 December 2026". */
const dayName = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  const w = new Date(Date.UTC(y!, m! - 1, d!)).getUTCDay();
  return `${['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][w]} ${d} ${['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][m! - 1]} ${y}`;
};

async function signInAs(page: Page, signIn: any, cognito: CognitoFake | null, modules: ModulesFake | null, who: Login, lands: RegExp): Promise<void> {
  if (cognito && cognito.subOf(who.email) === undefined) cognito.addAccount(who as unknown as FakeAccount);
  modules?.assign(who.email, 'A');
  await signIn.open();
  await signIn.signInAs(who);
  await expect(page).toHaveURL(lands, { timeout: 20_000 });
}
/** Sign in as HR; with `at`, the page's clock is set to that moment (a moment in the past, so the stand-in's tokens stay good). */
async function open(page: Page, signIn: any, cognito: CognitoFake | null, modules: ModulesFake | null, hr: Login, path: string, at?: string): Promise<void> {
  await signInAs(page, signIn, cognito, modules, hr, /\/hr$/);
  if (at) await page.clock.install({ time: new Date(at) });
  await page.goto(path);
  await expect(page.getByRole('heading', { level: 1 })).not.toHaveText('');
}
/** Every call the page makes to an API (not the app itself, not a preflight). */
function apiCalls(page: Page, baseURL: string): { method: string; path: string }[] {
  const seen: { method: string; path: string }[] = [];
  const own = new URL(baseURL).origin;
  page.on('request', (r: Request) => { if (r.method() !== 'OPTIONS' && /^https?:/.test(r.url()) && !r.url().startsWith(own) && /\.invalid\//.test(r.url())) seen.push({ method: r.method(), path: new URL(r.url()).pathname + new URL(r.url()).search }); });
  return seen;
}
/** Type a date into a date picker and commit it. */
async function typeDate(input: Locator, text: string): Promise<void> {
  await input.fill(text);
  await input.press('Tab');
}
/** Open the drawer's calendar for "Takes effect" and step it to a month ("September 2026"). */
async function calendarTo(page: Page, month: string): Promise<Locator> {
  const d = drawer(page);
  await d.getByRole('button', { name: /^Choose takes effect/i }).click();
  const panel = page.locator('.pp-date-picker__panel');
  await expect(panel).toBeVisible();
  const want = (s: string) => { const [m, y] = s.split(' '); return Number(y) * 12 + ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'].indexOf(m!); };
  const prevButton = panel.getByRole('button', { name: /^Previous month/ });
  for (let i = 0; i < 30; i++) {
    const label = String(await prevButton.getAttribute('aria-label'));
    const now = want(label.replace(/^Previous month,\s*/, '')) + 1;
    if (now === want(month)) break;
    await panel.getByRole('button', { name: now > want(month) ? /^Previous month/ : /^Next month/ }).click();
    await expect(prevButton, 'the calendar moved').not.toHaveAttribute('aria-label', label);
  }
  await expect(panel.getByRole('grid', { name: month, exact: true })).toBeVisible();
  return panel;
}
const dayButton = (panel: Locator, iso: string) => panel.getByRole('button', { name: new RegExp(`^${dayName(iso)}(, today)?$`) });

test.describe('NH-371 step C record page edits and Change job (1280 and 390)', () => {
  test.use({ actionTimeout: 15_000 });
  test('AC-23 Edit buttons: Contact, Emergency contacts and Identity each show Edit (Home address is edited with Contact, D-371.C1); Email, ID number, Tax number and Bank account have none; none for Left or Withdrawn; none on the HR user\'s own record, which says W-371.12; New, Active and On notice can be edited; Show works as before', async ({ page, signIn, cognito, modules, rec, hr }) => {
    screen();
    for (const [i, s] of ['NEW', 'ACTIVE', 'ON_NOTICE'].entries()) put(rec!, person(`p-open-${i}`, { status: s }));
    put(rec!, person('p-left', { status: 'LEFT' }));
    put(rec!, person('p-wd', { status: 'WITHDRAWN' }));
    put(rec!, person('p-own', { work_email: hr.email.toUpperCase(), first_name: 'Jane', last_name: 'Smith', preferred_name: null }));
    await open(page, signIn, cognito, modules, hr, '/hr/people/p-open-1?tab=personal');
    for (const i of [0, 1, 2]) {
      await page.goto(`/hr/people/p-open-${i}?tab=personal`);
      await expect(editButton(page, 'Contact'), `status ${i}: Edit contact`).toBeVisible();
      await expect(editButton(page, 'Emergency contacts'), 'Edit emergency contacts').toBeVisible();
      await expect(editButton(page, 'Identity'), 'Edit identity').toBeVisible();
      await expect(edits(page), 'exactly three Edit buttons: none for Email, ID number, Tax number or Bank account').toHaveCount(3);
      await expect(card(page, 'Bank account').getByRole('button', { name: /^Edit/ }), 'no Edit on Bank account').toHaveCount(0);
      await expect(card(page, 'Contact'), 'Email stays a row of Contact').toContainText('thandi.mokoena@sunbirdbakery.co.za');
      await expect(main(page).getByText(W12, { exact: true }), 'not the own-record line').toHaveCount(0);
    }
    for (const id of ['p-left', 'p-wd']) {
      await page.goto(`/hr/people/${id}?tab=personal`);
      await expect(card(page, 'Contact')).toBeVisible();
      await expect(edits(page), `${id}: no Edit on a closed record`).toHaveCount(0);
      await expect(main(page).getByText(W12, { exact: true }), `${id}: and not the own-record line`).toHaveCount(0);
    }
    await page.goto('/hr/people/p-own?tab=personal');
    await expect(card(page, 'Contact')).toBeVisible();
    await expect(edits(page), 'own record: no Edit').toHaveCount(0);
    await expect(main(page).getByText(W12, { exact: true }).first(), 'own record: W-371.12 instead').toBeVisible();
    // Show is unchanged: a Show per held hidden value, and one press calls the reveal route once and shows the value.
    await page.goto('/hr/people/p-open-1?tab=personal');
    const shows = main(page).getByRole('button', { name: /^Show\b/ });
    await expect(shows, 'three Shows: ID number, Tax number, Account').toHaveCount(3);
    await row(card(page, 'Identity'), 'ID number').getByRole('button', { name: /^Show\b/ }).click();
    await expect(row(card(page, 'Identity'), 'ID number')).toContainText('9407145012088');
    expect(rec!.reveals('id_number').length, 'one reveal call').toBe(1);
  });

  test('AC-24 Edit and save: Edit shows the form with the stored values; Cancel puts them back with no call; Save sends one PATCH with expected_version and only the changed fields (a cleared optional field as null); 200 shows the new values and version without a reload after one re-read; a second press makes no second call; nothing changed makes no call; BAD_VALUE shows its line under its field and keeps the form; 409 says W and reads again; 403 and 500 keep the form with the failure line; a name change reaches the header and breadcrumb', async ({ page, signIn, cognito, modules, rec, edit, hr }) => {
    screen();
    test.setTimeout(240_000);
    put(rec!, person('p-ed'));
    await open(page, signIn, cognito, modules, hr, '/hr/people/p-ed?tab=personal');
    await page.evaluate(() => { (window as any).__nh371 = 'same page'; });
    const contact = card(page, 'Contact');
    // Edit and Cancel.
    await editButton(page, 'Contact').click();
    await expect(field(contact, 'Mobile'), 'the stored mobile').toHaveValue('082 555 0147');
    await expect(field(contact, 'Personal email')).toHaveValue('thandi.m@example.com');
    await expect(field(contact, 'Home address')).toHaveValue('14 Bree Street, Cape Town, 8001');
    await expect(contact.getByText(W2, { exact: true }), 'W-371.2 in the form').toBeVisible();
    await expect(contact.getByLabel('Email', { exact: true }), 'no field for the sign-in email').toHaveCount(0);
    await field(contact, 'Mobile').fill('099 999 9999');
    await cancel(contact).click();
    await expect(row(contact, 'Mobile'), 'Cancel puts the stored value back').toHaveText('082 555 0147');
    expect(edit!.patches().length, 'Cancel makes no call').toBe(0);
    // Save: one PATCH, only the changed fields, a cleared optional field as null.
    const reads = rec!.reads('p-ed').length;
    await editButton(page, 'Contact').click();
    await field(contact, 'Mobile').fill('083 111 2222');
    await field(contact, 'Personal email').fill('');
    await save(contact).click();
    await expect(row(contact, 'Mobile'), 'the new value shows').toHaveText('083 111 2222');
    await expect(row(contact, 'Personal email'), 'the cleared value').toHaveText(NOT_HELD);
    expect(edit!.patches('p-ed').map((c) => c.body), 'one PATCH with the version and the two changed fields').toEqual([{ expected_version: 4, set: { phone: '083 111 2222', personal_email: null } }]);
    expect(edit!.patches()[0]!.auth, 'with the ID token').toMatch(/^Bearer eyJ/);
    expect(rec!.reads('p-ed').length - reads, 'one re-read after the save').toBe(1);
    expect(await page.evaluate(() => (window as any).__nh371), 'no reload').toBe('same page');
    // The next save carries the new version.
    await editButton(page, 'Contact').click();
    await field(contact, 'Home address').fill('  2 Long Street, Cape Town, 8001  ');
    await save(contact).click();
    await expect(row(contact, 'Home address')).toHaveText('2 Long Street, Cape Town, 8001');
    expect(edit!.patches('p-ed')[1]!.body, 'the new version, the trimmed address only').toEqual({ expected_version: 5, set: { address: '2 Long Street, Cape Town, 8001' } });
    // A second press while saving makes no second call.
    edit!.hold = true;
    await editButton(page, 'Contact').click();
    await field(contact, 'Mobile').fill('083 111 3333');
    await save(contact).click();
    await save(contact).click({ force: true, timeout: 2_000 }).catch(() => undefined);
    await field(contact, 'Mobile').press('Enter', { timeout: 2_000 }).catch(() => undefined);
    await page.waitForTimeout(400);
    expect(edit!.patches('p-ed').length, 'still one call for that save').toBe(3);
    edit!.hold = false;
    edit!.release();
    await expect(row(contact, 'Mobile')).toHaveText('083 111 3333');
    // Nothing changed: no call.
    const before = edit!.patches().length;
    await editButton(page, 'Identity').click();
    const identity = card(page, 'Identity');
    if (await save(identity).isEnabled()) await save(identity).click();
    await page.waitForTimeout(400);
    expect(edit!.patches().length, 'nothing changed: no PATCH').toBe(before);
    if (await cancel(identity).count()) await cancel(identity).click();
    // BAD_VALUE: the field's own line under it, the form stays open with what was typed.
    for (const [f, label, typed] of [['phone', 'Mobile', '12'], ['personal_email', 'Personal email', 'thandi@']] as const) {
      edit!.next.patch.push({ status: 400, body: { error: 'BAD_VALUE', field: f } });
      await editButton(page, 'Contact').click();
      await field(contact, label).fill(typed);
      await save(contact).click();
      await expect(field(contact, label), `${f}: the line under its field`).toHaveAccessibleDescription(new RegExp(LINE[f].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
      await expect(field(contact, label), `${f}: what was typed stays`).toHaveValue(typed);
      await expect(save(contact), `${f}: the form stays open`).toBeVisible();
      await cancel(contact).click();
    }
    edit!.next.patch.push({ status: 400, body: { error: 'BAD_VALUE', field: 'address' } });
    await editButton(page, 'Contact').click();
    await field(contact, 'Home address').fill('x');
    await save(contact).click();
    await expect(field(contact, 'Home address'), 'address: the field is marked (its words are owed, D-371.C3)').toHaveAttribute('aria-invalid', 'true');
    await expect(field(contact, 'Mobile'), 'and only that field').not.toHaveAttribute('aria-invalid', 'true');
    await cancel(contact).click();
    edit!.next.patch.push({ status: 400, body: { error: 'BAD_VALUE', field: 'date_of_birth' } });
    await editButton(page, 'Identity').click();
    await typeDate(field(identity, 'Date of birth'), '2 Jan 1990');
    await save(identity).click();
    await expect(field(identity, 'Date of birth'), 'date of birth: W-371.14').toHaveAccessibleDescription(new RegExp(LINE.date_of_birth));
    expect(edit!.patches().at(-1)!.body.set, 'the date is sent as a date').toEqual({ date_of_birth: '1990-01-02' });
    await cancel(identity).click();
    // 409 CHANGED: the warning and the latest values, read again.
    put(rec!, person('p-ed', { phone: '084 000 0000', version: rec!.records.get('p-ed')!['person'].version + 1 }));
    edit!.next.patch.push({ status: 409, body: { error: 'CHANGED' } });
    const r409 = rec!.reads('p-ed').length;
    await editButton(page, 'Contact').click();
    await field(contact, 'Personal email').fill('new@example.com');
    await save(contact).click();
    await expect(contact.getByText(CHANGED, { exact: true }), '409: the line').toBeVisible();
    await expect(row(contact, 'Mobile'), 'and the latest values').toHaveText('084 000 0000');
    expect(rec!.reads('p-ed').length - r409, 'read again once').toBe(1);
    // 403 and 500: the failure line, the form open with what was typed.
    for (const status of [403, 500]) {
      edit!.next.patch.push({ status, body: { error: status === 403 ? 'OWN_RECORD' : 'Something went wrong' } });
      await editButton(page, 'Contact').click();
      await field(contact, 'Mobile').fill('082 000 0001');
      await save(contact).click();
      await expect(contact.getByText(FAILED, { exact: true }), `${status}: the failure line`).toBeVisible();
      await expect(field(contact, 'Mobile'), `${status}: what was typed stays`).toHaveValue('082 000 0001');
      await cancel(contact).click();
    }
    // Identity: the stored values, a name change and a cleared preferred name; the header and breadcrumb follow after the re-read.
    await editButton(page, 'Identity').click();
    await expect(field(identity, 'First name')).toHaveValue('Thandiwe');
    await expect(field(identity, 'Last name')).toHaveValue('Mokoena');
    await expect(field(identity, 'Preferred name')).toHaveValue('Thandi');
    await expect(field(identity, 'Staff number')).toHaveValue('SB-0147');
    await expect(field(identity, 'Date of birth')).toHaveValue(/14 Jul(y)? 1994|1994-07-14|14\/07\/1994/);
    await field(identity, 'Last name').fill('Mokoena-Dube');
    await field(identity, 'Preferred name').fill('');
    await save(identity).click();
    await expect(page.getByRole('heading', { level: 1 }), 'the header shows the new name').toHaveText('Thandiwe Mokoena-Dube');
    await expect(page.getByRole('navigation', { name: 'Breadcrumb' }), 'and the breadcrumb').toContainText('Thandiwe Mokoena-Dube');
    const last = edit!.patches().at(-1)!.body;
    expect(last.set, 'only the changed names, the cleared one as null').toEqual({ last_name: 'Mokoena-Dube', preferred_name: null });
  });

  test('AC-25 Emergency contacts: the repeat group adds up to 2 (the add button gives way to "You can add up to 2."), removes one, and an emptied list saves []; each save sends emergency_contact only', async ({ page, signIn, cognito, modules, rec, edit, hr }) => {
    screen();
    test.setTimeout(240_000);
    put(rec!, person('p-ec'));
    await open(page, signIn, cognito, modules, hr, '/hr/people/p-ec?tab=personal');
    const em = card(page, 'Emergency contacts');
    await editButton(page, 'Emergency contacts').click();
    const group = em.getByRole('group', { name: 'Emergency contacts', exact: true });
    await expect(group.locator('fieldset'), 'one contact').toHaveCount(1);
    await expect(field(group.locator('fieldset').nth(0), 'Name')).toHaveValue('Sizwe Mokoena');
    await group.getByRole('button', { name: 'Add another emergency contact', exact: true }).click();
    await expect(group.locator('fieldset'), 'two contacts').toHaveCount(2);
    await expect(group.getByRole('button', { name: /^Add another/ }), 'no add button at 2').toHaveCount(0);
    await expect(group.getByText('You can add up to 2.', { exact: true })).toBeVisible();
    const second = group.locator('fieldset').nth(1);
    await field(second, 'Name').fill('Lerato Mokoena');
    await field(second, 'Relationship').fill('Sister');
    await field(second, 'Phone').fill('082 444 0101');
    await save(em).click();
    await expect(row(em, 'Lerato Mokoena'), 'the second contact shows').toHaveText('Sister · 082 444 0101');
    expect(edit!.patches('p-ec')[0]!.body, 'both contacts, the list only').toEqual({ expected_version: 4, set: { emergency_contact: [SIZWE, { name: 'Lerato Mokoena', relationship: 'Sister', phone: '082 444 0101' }] } });
    // Remove one.
    await editButton(page, 'Emergency contacts').click();
    await group.getByRole('button', { name: 'Remove emergency contact 1', exact: true }).click();
    await expect(group.locator('fieldset')).toHaveCount(1);
    await save(em).click();
    await expect(row(em, 'Lerato Mokoena')).toBeVisible();
    await expect(em.locator('dt').filter({ hasText: 'Sizwe Mokoena' }), 'the removed one is gone').toHaveCount(0);
    expect(edit!.patches('p-ec')[1]!.body, 'the one left').toEqual({ expected_version: 5, set: { emergency_contact: [{ name: 'Lerato Mokoena', relationship: 'Sister', phone: '082 444 0101' }] } });
    // Both gone: the last one emptied saves [].
    await editButton(page, 'Emergency contacts').click();
    const only = group.locator('fieldset').nth(0);
    for (const l of ['Name', 'Relationship', 'Phone']) await field(only, l).fill('');
    await save(em).click();
    await expect(em.getByText('No emergency contacts yet', { exact: true })).toBeVisible();
    expect(edit!.patches('p-ec')[2]!.body, 'an empty list').toEqual({ expected_version: 6, set: { emergency_contact: [] } });
  });

  test('AC-26 Change job opens: on Job and pay the button opens the drawer with each field filled from the record; Esc, Cancel and Close close it with no call; none for Left, Withdrawn or the HR user\'s own record; Takes effect defaults to today and its calendar runs from 3 months back to 1 year ahead in SAST (clamped to the month\'s last day); Reason offers Promotion, Transfer, Pay change, Other', async ({ page, signIn, cognito, modules, rec, edit, people, hr }) => {
    screen();
    test.setTimeout(240_000);
    put(rec!, person('p-cj', { work_type: 'Permanent' }));
    put(rec!, person('p-left', { status: 'LEFT' }));
    put(rec!, person('p-wd', { status: 'WITHDRAWN' }));
    put(rec!, person('p-own', { work_email: hr.email.toUpperCase(), first_name: 'Jane', last_name: 'Smith', preferred_name: null }));
    // 22:30 UTC on 9 Dec is 00:30 on 10 Dec in South Africa.
    await open(page, signIn, cognito, modules, hr, '/hr/people/p-cj?tab=job', '2026-12-09T22:30:00Z');
    const reads = rec!.reads().length;
    for (const how of ['Escape', 'Cancel', 'Close'] as const) {
      await changeJob(page).click();
      const d = drawer(page);
      await expect(d, 'the drawer opens').toBeVisible();
      await expect(field(d, 'Job title')).toHaveValue('Senior Sales Consultant');
      await expect(field(d, 'Department')).toHaveValue('Sales');
      await expect(d.getByRole('combobox', { name: 'Manager' }), 'the current manager').toHaveValue('Pieter van Wyk');
      await expect(field(d, 'Location')).toHaveValue('Cape Town');
      await expect(field(d, 'Work type')).toHaveValue('Permanent');
      await expect(field(d, 'Takes effect'), 'today in SAST').toHaveValue('10 Dec 2026');
      const reasons = (await field(d, 'Reason').locator('option:not([disabled])').allInnerTexts()).map(clean);
      expect(reasons, 'the four reasons').toEqual(['Promotion', 'Transfer', 'Pay change', 'Other']);
      if (how === 'Escape') await page.keyboard.press('Escape');
      else if (how === 'Cancel') await d.locator('pp-drawer-footer').getByRole('button', { name: 'Cancel', exact: true }).click();
      else await d.getByRole('button', { name: 'Close', exact: true }).click();
      await expect(d, `${how} closes it`).toHaveCount(0);
    }
    expect(edit!.calls.length, 'no save call').toBe(0);
    expect(people!.listCalls().length, 'no search call').toBe(0);
    expect(rec!.reads().length, 'no read').toBe(reads);
    // The calendar's range.
    await changeJob(page).click();
    let panel = await calendarTo(page, 'September 2026');
    await expect(dayButton(panel, '2026-09-10'), '3 months back to the day can be picked').toBeEnabled();
    await expect(dayButton(panel, '2026-09-09'), 'a day before cannot').toBeDisabled();
    await drawer(page).getByRole('button', { name: /^Choose takes effect/i }).click();
    panel = await calendarTo(page, 'December 2027');
    await expect(dayButton(panel, '2027-12-10'), '1 year ahead to the day can be picked').toBeEnabled();
    await expect(dayButton(panel, '2027-12-11'), 'a day after cannot').toBeDisabled();
    await drawer(page).getByRole('button', { name: /^Choose takes effect/i }).click();
    await page.keyboard.press('Escape');
    await expect(drawer(page)).toHaveCount(0);
    // Clamped: on 31 May three months back is the last day of February.
    await page.clock.setFixedTime(new Date('2026-05-31T08:00:00Z'));
    await page.reload();
    await changeJob(page).click();
    await expect(field(drawer(page), 'Takes effect')).toHaveValue('31 May 2026');
    panel = await calendarTo(page, 'February 2026');
    await expect(dayButton(panel, '2026-02-28'), '31 May: 28 Feb can be picked').toBeEnabled();
    await expect(dayButton(panel, '2026-02-27'), 'and 27 Feb cannot').toBeDisabled();
    await drawer(page).getByRole('button', { name: /^Choose takes effect/i }).click();
    await page.keyboard.press('Escape');
    // No Change job for Left, Withdrawn or the HR user's own record.
    for (const id of ['p-left', 'p-wd', 'p-own']) {
      await page.goto(`/hr/people/${id}?tab=job`);
      await expect(main(page).getByRole('heading', { name: 'Job history', exact: true })).toBeVisible();
      await expect(changeJob(page), `${id}: no Change job`).toHaveCount(0);
      if (id === 'p-own') await expect(main(page).getByText(W12, { exact: true }).first(), 'own record: W-371.12').toBeVisible();
    }
  });

  test('AC-27 Change job sends: only changed fields in job; an unchanged manager is not sent; No manager sends null; the manager search calls GET /v1/people?q= once per pause, lists names with job title, never the person themself or anyone Left or Withdrawn, and picking one sends their id; salary sends the chosen currency and month-then-annum amounts as typed after trimming; nothing chosen keeps Save disabled; one POST per press', async ({ page, signIn, cognito, modules, rec, edit, people, hr }) => {
    screen();
    test.setTimeout(240_000);
    put(rec!, person('p-cj', {}, { hidden: { ...HELD, salary: { held: true, currency: 'ZMW' } } }));
    put(rec!, person('p-nopay', {}, { hidden: { ...HELD, salary: { held: false, currency: null } } }));
    people!.people = [
      listPerson({ person_id: 'p-cj', first_name: 'Thandiwe', last_name: 'Mokoena', preferred_name: 'Thandi', job_title: 'Senior Sales Consultant' }),
      listPerson({ person_id: 'p-sizwe', first_name: 'Sizwe', last_name: 'Mokoena', job_title: 'Baker' }),
      listPerson({ person_id: 'p-nomsa', first_name: 'Nomsa', last_name: 'Dube', job_title: 'Head of Sales' }),
      listPerson({ person_id: 'p-nomvula', first_name: 'Nomvula', last_name: 'Khumalo', job_title: 'Driver', status: 'ON_NOTICE' }),
      listPerson({ person_id: 'p-nomgone', first_name: 'Nomthandazo', last_name: 'Botha', job_title: 'Clerk', status: 'LEFT' }),
      listPerson({ person_id: 'p-nomwd', first_name: 'Nompumelelo', last_name: 'Cele', job_title: 'Clerk', status: 'WITHDRAWN' }),
    ];
    await open(page, signIn, cognito, modules, hr, '/hr/people/p-cj?tab=job', '2026-12-10T08:00:00Z');
    // Nothing chosen: Save stays disabled.
    await changeJob(page).click();
    let d = drawer(page);
    await expect(save(d), 'nothing changed: Save is disabled').toBeDisabled();
    // A job title only.
    await field(d, 'Job title').fill('  Team Lead ');
    await field(d, 'Reason').selectOption('Promotion');
    await expect(save(d)).toBeEnabled();
    await save(d).click();
    await expect(d).toHaveCount(0);
    expect(edit!.jobs('p-cj').map((c) => c.body), 'one POST: the title only, no manager, no salary').toEqual([{ expected_version: 4, effective_from: '2026-12-10', reason: 'Promotion', job: { job_title: 'Team Lead' } }]);
    // The manager search.
    await changeJob(page).click();
    d = drawer(page);
    const mgr = d.getByRole('combobox', { name: 'Manager' });
    await expect(mgr, 'W-371.5').toHaveAttribute('placeholder', W5);
    await mgr.fill('');
    const calls0 = people!.listCalls().length;
    await mgr.pressSequentially('Nom', { delay: 40 });
    await expect.poll(() => people!.listCalls().length - calls0, { message: 'a call after the pause' }).toBeGreaterThan(0);
    await page.waitForTimeout(700);
    const nomCalls = people!.listCalls().slice(calls0);
    expect(nomCalls.map((c) => c.query['q']), 'one call per pause, with what was typed').toEqual(['Nom']);
    const opts = page.getByRole('listbox').getByRole('option');
    await expect(opts).toHaveCount(2);
    const texts = (await opts.allInnerTexts()).map(clean);
    expect(texts[0], 'a name with its job title').toMatch(/Nomsa Dube.*Head of Sales/);
    expect(texts[1], 'on notice is listed too').toMatch(/Nomvula Khumalo.*Driver/);
    expect(texts.join(' '), 'never Left or Withdrawn').not.toMatch(/Nomthandazo|Nompumelelo/);
    await mgr.fill('');
    await mgr.pressSequentially('Mokoena', { delay: 40 });
    await expect(page.getByRole('listbox').getByRole('option'), 'never the person themself').toHaveCount(1);
    await expect(page.getByRole('listbox').getByRole('option').first()).toContainText('Sizwe Mokoena');
    await mgr.fill('');
    await mgr.pressSequentially('Nomsa', { delay: 40 });
    await page.getByRole('listbox').getByRole('option', { name: /Nomsa Dube/ }).click();
    await field(d, 'Reason').selectOption('Transfer');
    await save(d).click();
    await expect(d).toHaveCount(0);
    expect(edit!.jobs('p-cj')[1]!.body, 'the picked manager\'s id only').toEqual({ expected_version: 5, effective_from: '2026-12-10', reason: 'Transfer', job: { manager_id: 'p-nomsa' } });
    // No manager.
    await changeJob(page).click();
    d = drawer(page);
    await d.getByRole('button', { name: W4, exact: true }).click();
    await save(d).click();
    await expect(d).toHaveCount(0);
    expect(edit!.jobs('p-cj')[2]!.body.job, 'W-371.4 sends null').toEqual({ manager_id: null });
    // Salary: the current pay line's currency first; month then annum, trimmed; the job left out when only pay changes.
    await changeJob(page).click();
    d = drawer(page);
    await d.getByRole('checkbox', { name: 'Salary', exact: true }).check();
    const currency = field(d, 'Currency');
    await expect(currency, 'the current pay line\'s currency').toHaveValue('ZMW');
    expect((await currency.locator('option:not([disabled])').allInnerTexts()).map(clean), 'W-371.6').toEqual(['ZAR', 'ZMW', 'ZWG', 'USD']);
    await expect(save(d), 'Salary chosen with no amount: Save is disabled').toBeDisabled();
    await field(d, 'CTC per annum').fill(' 384000.00 ');
    await field(d, 'CTC per month').fill('32000.00 ');
    await currency.selectOption('USD');
    await field(d, 'Reason').selectOption('Pay change');
    edit!.hold = true;
    await save(d).click();
    await save(d).click({ force: true, timeout: 2_000 }).catch(() => undefined);
    await save(d).press('Enter', { timeout: 2_000 }).catch(() => undefined);
    await page.waitForTimeout(400);
    expect(edit!.jobs('p-cj').length, 'one POST per press').toBe(4);
    edit!.hold = false;
    edit!.release();
    await expect(d).toHaveCount(0);
    expect(edit!.jobs('p-cj')[3]!.body, 'the chosen currency; both figures, month first, trimmed').toEqual({ expected_version: 7, effective_from: '2026-12-10', reason: 'Pay change', salary: { currency: 'USD', amounts: [{ period: 'month', value: '32000.00' }, { period: 'annum', value: '384000.00' }] } });
    // One figure; no pay line held: ZAR first.
    await page.goto('/hr/people/p-nopay?tab=job');
    await changeJob(page).click();
    d = drawer(page);
    await d.getByRole('checkbox', { name: 'Salary', exact: true }).check();
    await expect(field(d, 'Currency'), 'no pay line: ZAR').toHaveValue('ZAR');
    await field(d, 'CTC per annum').fill('384000');
    await save(d).click();
    await expect(d).toHaveCount(0);
    expect(edit!.jobs('p-nopay')[0]!.body.salary, 'the one figure').toEqual({ currency: 'ZAR', amounts: [{ period: 'annum', value: '384000' }] });
  });

  test('AC-28 Dates and confirms: a past date shows W-371.9 above Save; SAME_DATE shows W-371.8 with Replace (sends again with replace: true) and Cancel (no call); FUTURE_LINE_EXISTS W-371.10 with the date; NEEDS_OWNER W-371.11; OWN_RECORD W-371.12; the three MANAGER answers W-371.13; a bad amount its line; CHANGED reads again and keeps the drawer\'s values; the drawer stays open on each', async ({ page, signIn, cognito, modules, rec, edit, hr }) => {
    screen();
    test.setTimeout(240_000);
    put(rec!, person('p-dt'));
    await open(page, signIn, cognito, modules, hr, '/hr/people/p-dt?tab=job', '2026-12-10T08:00:00Z');
    await changeJob(page).click();
    const d = drawer(page);
    await field(d, 'Job title').fill('Team Lead');
    await expect(d.getByText(W9, { exact: true }), 'today: no back-dated note').toHaveCount(0);
    await typeDate(field(d, 'Takes effect'), '9 Dec 2026');
    const note = d.getByText(W9, { exact: true });
    await expect(note, 'a past date: W-371.9').toBeVisible();
    expect(await note.evaluate((n, s) => !!(n.compareDocumentPosition(s!) & Node.DOCUMENT_POSITION_FOLLOWING), await save(d).elementHandle()), 'above Save (before it in reading order)').toBe(true);
    await typeDate(field(d, 'Takes effect'), '10 Dec 2026');
    await expect(note, 'back to today: gone').toHaveCount(0);
    // SAME_DATE.
    edit!.next.job.push({ status: 409, body: { error: 'SAME_DATE', job: true, pay: false } });
    await save(d).click();
    const confirm = d.getByText(W8('10 Dec 2026'), { exact: true });
    await expect(confirm, 'W-371.8').toBeVisible();
    await d.locator('.pp-drawer__body').getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(confirm, 'Cancel takes the question away').toHaveCount(0);
    await expect(d, 'the drawer stays open').toBeVisible();
    expect(edit!.jobs().length, 'Cancel makes no call').toBe(1);
    edit!.next.job.push({ status: 409, body: { error: 'SAME_DATE', job: true, pay: true } });
    await save(d).click();
    await expect(confirm).toBeVisible();
    await d.getByRole('button', { name: 'Replace', exact: true }).click();
    await expect(d, 'replaced: the drawer closes').toHaveCount(0);
    const [first, , third] = edit!.jobs().map((c) => c.body);
    expect(third, 'Replace sends the same change again with replace: true').toEqual({ ...first, replace: true });
    expect(first.replace ?? false, 'the first send did not replace').toBe(false);
    // The other answers, each with the drawer kept open.
    const answers: [unknown, string][] = [
      [{ error: 'FUTURE_LINE_EXISTS', line: 'job', effective_from: '2027-02-01' }, W10('1 Feb 2027')],
      [{ error: 'NEEDS_OWNER' }, W11],
      [{ error: 'OWN_RECORD' }, W12],
      [{ error: 'MANAGER_NOT_FOUND' }, W13.MANAGER_NOT_FOUND],
      [{ error: 'MANAGER_NOT_ACTIVE' }, W13.MANAGER_NOT_ACTIVE],
      [{ error: 'MANAGER_LOOP' }, W13.MANAGER_LOOP],
    ];
    await changeJob(page).click();
    for (const [body, words] of answers) {
      const status = (body as any).error === 'NEEDS_OWNER' || (body as any).error === 'OWN_RECORD' ? 403 : (body as any).error === 'FUTURE_LINE_EXISTS' ? 409 : 400;
      edit!.next.job.push({ status, body });
      await field(d, 'Job title').fill('Team Lead');
      await save(d).click();
      await expect(d.getByText(words, { exact: true }), `${(body as any).error}: its words`).toBeVisible();
      await expect(field(d, 'Job title'), `${(body as any).error}: the drawer keeps what was typed`).toHaveValue('Team Lead');
    }
    // A bad amount.
    edit!.next.job.push({ status: 400, body: { error: 'BAD_VALUE', field: 'amounts' } });
    await d.getByRole('checkbox', { name: 'Salary', exact: true }).check();
    await field(d, 'CTC per month').fill('32000.001');
    await save(d).click();
    await expect(d.getByText(LINE.amounts, { exact: true }), 'W-371.14 for the amount').toBeVisible();
    // CHANGED: read again, the drawer keeps its values.
    put(rec!, person('p-dt', { version: 9, job_title: 'Someone else\'s title' }));
    edit!.next.job.push({ status: 409, body: { error: 'CHANGED' } });
    const reads = rec!.reads('p-dt').length;
    await save(d).click();
    await expect.poll(() => rec!.reads('p-dt').length - reads, { message: 'CHANGED reads the record again' }).toBe(1);
    await expect(d, 'the drawer stays open').toBeVisible();
    await expect(field(d, 'Job title'), 'with the values typed').toHaveValue('Team Lead');
    await expect(field(d, 'CTC per month')).toHaveValue('32000.001');
    await field(d, 'CTC per month').fill('32000.00');
    await save(d).click();
    await expect(d).toHaveCount(0);
    expect(edit!.jobs().at(-1)!.body.expected_version, 'the next save carries the version read again').toBe(9);
  });

  test('AC-29 After saving: 200 closes the drawer and one re-read follows with no other call; Job history shows the new line (Current or Upcoming, From), the line before shows its new end; the header changes only for a line in force; Recent changes names the field; Show then gives both figures month first', async ({ page, signIn, cognito, modules, rec, edit, hr, baseURL }) => {
    screen();
    test.setTimeout(240_000);
    put(rec!, person('p-af'));
    // In force today.
    const now = person('p-af', { job_title: 'Team Lead' }, {
      jobs: [
        { effective_from: '2026-12-10', effective_to: null, job_title: 'Team Lead', department: 'Sales', manager_name: 'Pieter van Wyk', location: 'Cape Town', work_type: null, reason: 'Promotion', when: 'current' },
        { ...CURRENT, effective_to: '2026-12-09', when: 'past' },
      ],
      recent_changes: [{ field: 'job_title', at: '2026-12-10T08:00:00Z', by: 'Jane Smith' }, { field: 'salary', at: '2026-12-10T08:00:00Z', by: 'Jane Smith' }],
    });
    edit!.after.set('p-af', now);
    const seen = apiCalls(page, baseURL!);
    await open(page, signIn, cognito, modules, hr, '/hr/people/p-af?tab=job', '2026-12-10T08:00:00Z');
    await expect(page.locator('pp-person-header')).toContainText('Senior Sales Consultant');
    await changeJob(page).click();
    const d = drawer(page);
    await field(d, 'Job title').fill('Team Lead');
    await d.getByRole('checkbox', { name: 'Salary', exact: true }).check();
    await field(d, 'CTC per month').fill('32000.00');
    await field(d, 'CTC per annum').fill('384000.00');
    const from = seen.length;
    await save(d).click();
    await expect(d, 'the drawer closes').toHaveCount(0);
    const hist = main(page).getByRole('list', { name: 'Job history' }).getByRole('listitem');
    await expect(hist.first(), 'the new line, current').toContainText('Team Lead');
    await page.waitForTimeout(400);
    expect(seen.slice(from).map((c) => `${c.method} ${c.path}`), 'the POST and one re-read, nothing else').toEqual(['POST /v1/people/p-af/job-changes', 'GET /v1/people/p-af']);
    const lines = (await hist.allInnerTexts()).map(clean);
    expect(lines[0], 'Current').toMatch(/Team Lead.*Current/);
    expect(lines[0]).toMatch(/10 Dec 2026/);
    expect(lines[1], 'the line before ends the day before').toMatch(/^1 Mar 2025 to 9 Dec 2026 Senior Sales Consultant/);
    await expect(page.locator('pp-person-header'), 'in force: the header changes').toContainText('Team Lead');
    rec!.secrets.set('p-af', { ...SECRETS, salary: { currency: 'ZAR', effective_from: '2026-12-10', amounts: [{ period: 'annum', value: '384000.00' }, { period: 'month', value: '32000.00' }] } } as any);
    const sal = row(main(page), 'Salary');
    await sal.getByRole('button', { name: /^Show\b/ }).click();
    await expect(sal).toContainText('CTC per month R 32 000.00');
    const text = clean(await sal.innerText());
    expect(text.indexOf('CTC per month R 32 000.00'), 'month first, then annum').toBeLessThan(text.indexOf('CTC per annum R 384 000.00'));
    expect(text.indexOf('CTC per annum R 384 000.00')).toBeGreaterThan(-1);
    await tab(page, 'Overview').click();
    await expect(main(page).locator('pp-card, pp-section-card').filter({ has: page.getByRole('heading', { name: 'Recent changes', exact: true }) }), 'Recent changes names the field').toContainText('Job title changed');
    // Upcoming: the header stays.
    put(rec!, person('p-up'));
    edit!.after.set('p-up', person('p-up', {}, {
      jobs: [
        { effective_from: '2027-02-01', effective_to: null, job_title: 'Sales Manager', department: 'Sales', manager_name: null, location: null, work_type: null, reason: 'Promotion', when: 'upcoming' },
        { ...CURRENT, effective_to: '2027-01-31', when: 'current' },
      ],
    }));
    await page.goto('/hr/people/p-up?tab=job');
    await changeJob(page).click();
    await field(drawer(page), 'Job title').fill('Sales Manager');
    await typeDate(field(drawer(page), 'Takes effect'), '1 Feb 2027');
    await save(drawer(page)).click();
    await expect(drawer(page)).toHaveCount(0);
    expect(edit!.jobs('p-up')[0]!.body.effective_from, 'the date chosen').toBe('2027-02-01');
    const up = (await hist.allInnerTexts()).map(clean);
    expect(up[0], 'Upcoming, From').toMatch(/^From 1 Feb 2027 Sales Manager.*Upcoming$/);
    expect(up[1], 'the current line now ends').toMatch(/^1 Mar 2025 to 31 Jan 2027 Senior Sales Consultant.*Current$/);
    await expect(page.locator('pp-person-header'), 'a future line leaves the header').toContainText('Senior Sales Consultant');
    await expect(page.locator('pp-person-header')).not.toContainText('Sales Manager');
  });

  test('AC-30 Phone and design system: at 390 the Edit buttons, the forms, Change job, the drawer (a full-height sheet), Save and Cancel are visible, at least 44 px tall and not under the top bar, nothing scrolls sideways; the page uses the named parts and no styles of its own; verify:design passes; axe finds nothing serious with a form open and with the drawer open; each field has a label; focus moves into the form or drawer and back to its button; an employee is sent where hrGuard sends them with no call', async ({ page, signIn, cognito, modules, rec, edit, hr, employee }, testInfo) => {
    screen();
    test.setTimeout(240_000);
    if (testInfo.project.name === 'desktop-1280') {
      const app = join(REPO, 'pepla-web', 'src', 'app');
      const routes = readFileSync(join(app, 'app.routes.ts'), 'utf8');
      const m = /path:\s*'people\/:id'\s*,\s*loadComponent:\s*\(\)\s*=>\s*import\('([^']+)'\)/.exec(routes);
      expect(m, 'the record page route').not.toBeNull();
      const src = readFileSync(join(app, `${m![1]!.replace(/^\.\//, '')}.ts`), 'utf8');
      for (const tag of ['pp-section-card', 'pp-repeat-group', 'pp-drawer', 'pp-person-header', 'pp-dated-history']) expect.soft(src, `uses <${tag}>`).toContain(`<${tag}`);
      expect.soft(src, 'uses ppButton').toMatch(/\bppButton\b/);
      expect.soft(src, 'no styles of its own').not.toMatch(/\bstyles\s*:|styleUrls?\s*:|\sstyle="|\[style[.\]]|\[ngStyle\]/);
      const v = spawnSync(process.execPath, [join(REPO, 'pepla-web', 'scripts', 'verify-design.mjs')], { cwd: join(REPO, 'pepla-web'), encoding: 'utf8', timeout: 120_000 });
      expect(v.status, `verify:design passes (${(v.stdout + v.stderr).slice(-500)})`).toBe(0);
    }
    put(rec!, person('p-ph'));
    await open(page, signIn, cognito, modules, hr, '/hr/people/p-ph?tab=personal');
    const sideways = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    const bar = async () => (phone(page) ? (await page.locator('pp-top-navigation').boundingBox())! : { y: 0, height: 0 });
    const fits = async (l: Locator, what: string) => {
      await l.scrollIntoViewIfNeeded();
      await expect(l, `${what}: visible`).toBeVisible();
      const b = (await l.boundingBox())!;
      const t = await bar();
      if (phone(page)) {
        expect(b.height, `${what}: at least 44 px tall`).toBeGreaterThanOrEqual(44);
        expect(b.y, `${what}: not under the top bar`).toBeGreaterThanOrEqual(t.y + t.height - 1);
        expect(b.x + b.width, `${what}: inside the screen`).toBeLessThanOrEqual(391);
      }
    };
    for (const s of ['Contact', 'Emergency contacts', 'Identity']) await fits(editButton(page, s), `Edit ${s}`);
    expect(await sideways(), 'nothing scrolls sideways').toBeLessThanOrEqual(0);
    // A form open: focus in it, its fields labelled, axe, Save and Cancel, and focus back to Edit.
    await editButton(page, 'Contact').click();
    const contact = card(page, 'Contact');
    await expect.poll(() => page.evaluate(() => document.activeElement?.closest('form')?.getAttribute('aria-label') ?? ''), { message: 'focus moves into the form' }).toBe('Contact');
    await fits(save(contact), 'Save');
    await fits(cancel(contact), 'Cancel');
    expect(await sideways(), 'form open: nothing scrolls sideways').toBeLessThanOrEqual(0);
    const unlabelled = async (scope: Locator) => scope.locator('input:not([type="hidden"]), select, textarea').evaluateAll((els) => els.filter((e) => {
      const id = e.getAttribute('id'); const byFor = id ? document.querySelector(`label[for="${id}"]`) : null;
      return !(e.getAttribute('aria-label') || e.getAttribute('aria-labelledby') || byFor || e.closest('label'));
    }).length);
    expect(await unlabelled(contact), 'each field has a label').toBe(0);
    let results = await new AxeBuilder({ page }).analyze();
    expect(results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.impact}: ${v.id}`), 'axe with a form open').toEqual([]);
    await cancel(contact).click();
    await expect(editButton(page, 'Contact'), 'focus back to Edit').toBeFocused();
    await editButton(page, 'Emergency contacts').click();
    const em = card(page, 'Emergency contacts');
    await fits(em.getByRole('button', { name: /^Add another/ }), 'Add another');
    expect(await unlabelled(em), 'the contact fields are labelled').toBe(0);
    await cancel(em).click();
    // The drawer.
    await tab(page, 'Job and pay').click();
    await fits(changeJob(page), 'Change job');
    await changeJob(page).click();
    const d = drawer(page);
    await expect(d).toBeVisible();
    await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]')), { message: 'focus moves into the drawer' }).toBe(true);
    if (phone(page)) {
      const b = (await d.boundingBox())!;
      expect(b.width, 'the drawer is a full-width sheet').toBeGreaterThanOrEqual(389);
      expect(b.height, 'and full height').toBeGreaterThanOrEqual(843);
    }
    await d.getByRole('checkbox', { name: 'Salary', exact: true }).check();
    expect(await unlabelled(d), 'each drawer field has a label').toBe(0);
    for (const [l, w] of [[save(d), 'drawer Save'], [d.locator('pp-drawer-footer').getByRole('button', { name: 'Cancel', exact: true }), 'drawer Cancel']] as const) {
      await expect(l, `${w}: visible`).toBeVisible();
      if (phone(page)) expect((await l.boundingBox())!.height, `${w}: at least 44 px`).toBeGreaterThanOrEqual(44);
    }
    results = await new AxeBuilder({ page }).analyze();
    expect(results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.impact}: ${v.id}`), 'axe with the drawer open').toEqual([]);
    await page.keyboard.press('Escape');
    await expect(d).toHaveCount(0);
    await expect(changeJob(page), 'focus back to Change job').toBeFocused();
    expect(edit!.calls.length, 'nothing saved').toBe(0);
    // An employee.
    await forgetSignIn(page);
    await signInAs(page, signIn, cognito, modules, employee, /\/start$/);
    const before = rec!.calls.length + edit!.calls.length;
    await page.goto('/hr/people/p-ph?tab=personal');
    await expect(page, 'an employee is sent where hrGuard sends them').toHaveURL(/\/start$/);
    await page.waitForTimeout(400);
    expect(rec!.calls.length + edit!.calls.length, 'and no call is made').toBe(before);
  });
});

// ---------------------------------------------------------------- AC-31 On pepla-dev (judged after merge)

/** A valid South African ID number for a person born 1990-01-01, with the Luhn check digit. */
function saId(seed: number): string {
  const body = `900101${String(5000 + (seed % 4999)).padStart(4, '0')}08`;
  let sum = 0;
  for (let i = 0; i < 12; i++) { let d = Number(body[i]); if (i % 2 === 1) { d *= 2; if (d > 9) d -= 9; } sum += d; }
  return `${body}${(10 - (sum % 10)) % 10}`;
}

test('AC-31 @pepla-dev The page on the real API: A\'s HR edits a registered person\'s mobile on Personal and sees it saved and in Recent changes; Change job with a title and both CTC figures dated today shows as Current in Job history, in the header, and Show salary gives both figures; company B\'s HR gets NH-370\'s not-found page and no Edit', async ({ page, signIn, hr }, testInfo) => {
  test.skip(!ON_DEV, 'Runs on pepla-dev only: AC-23 to AC-30 hold the rest before merge.');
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
  page.off('response', listen);
  const h = { Authorization: `Bearer ${token}` };
  const partners = (await (await page.request.get(`${api}/v1/hr-partners`, { headers: h })).json().catch(() => ({}))) as any;
  const list0 = partners.hr_partners ?? partners.partners ?? partners ?? [];
  const hrId = list0[0]?.hr_staff_id ?? list0[0]?.staff_id ?? list0[0]?.id;
  const last = `Nhedpg${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
  const created = await page.request.post(`${api}/v1/employees`, { headers: { ...h, 'Content-Type': 'application/json' }, data: { first_name: 'Ereo', last_name: last, email: `e2e.run-nh371p-${Date.now()}@blackhole.postmarkapp.com`, phone: '000 000 0000', department: 'Operations', job_title: 'Tester', hr_staff_id: hrId, planned_start_date: '2020-01-01', id_number: saId(Date.now()) } });
  expect(created.status(), 'createEmployee answers 201').toBe(201);
  let personId = '';
  for (let i = 0; i < 13 && !personId; i++) {
    const r = await (await page.request.get(`${api}/v1/people?q=${encodeURIComponent(last)}&status=all`, { headers: h })).json().catch(() => ({})) as any;
    personId = (r.people ?? []).find((p: any) => p.last_name === last)?.person_id ?? '';
    if (personId && (await page.request.get(`${api}/v1/people/${personId}`, { headers: h })).status() !== 200) personId = '';
    if (!personId) await new Promise((res) => setTimeout(res, 5_000));
  }
  expect(personId, 'within 60 seconds A\'s HR reads the record').toBeTruthy();
  // Edit the mobile through the page (the browser's PATCH and its preflight).
  await page.goto(`/hr/people/${personId}?tab=personal`);
  await expect(page.getByRole('heading', { level: 1 })).toContainText(last);
  const contact = card(page, 'Contact');
  await editButton(page, 'Contact').click();
  await field(contact, 'Mobile').fill('082 555 0199');
  await save(contact).click();
  await expect(row(contact, 'Mobile'), 'saved').toHaveText('082 555 0199');
  await tab(page, 'Overview').click();
  await expect(main(page).locator('pp-card, pp-section-card').filter({ has: page.getByRole('heading', { name: 'Recent changes', exact: true }) }), 'listed in Recent changes').toContainText('Mobile changed');
  // Change job dated today, with both figures (the browser's POST).
  await tab(page, 'Job and pay').click();
  await changeJob(page).click();
  const d = drawer(page);
  await field(d, 'Job title').fill('Page lead');
  await d.getByRole('checkbox', { name: 'Salary', exact: true }).check();
  await field(d, 'Currency').selectOption('ZAR');
  await field(d, 'CTC per month').fill('32000.00');
  await field(d, 'CTC per annum').fill('384000.00');
  await field(d, 'Reason').selectOption('Promotion');
  await save(d).click();
  await expect(d, 'saved: the drawer closes').toHaveCount(0);
  await expect(main(page).getByRole('list', { name: 'Job history' }).getByRole('listitem').first(), 'Current in Job history').toContainText(/Page lead[\s\S]*Current/);
  await expect(page.locator('pp-person-header'), 'the header').toContainText('Page lead');
  const sal = row(main(page), 'Salary');
  await sal.getByRole('button', { name: /^Show\b/ }).click();
  await expect(sal).toContainText('CTC per month R 32 000.00');
  await expect(sal).toContainText('CTC per annum R 384 000.00');
  // Company B.
  await forgetSignIn(page);
  await signIn.open();
  await signIn.signInAs({ ...hr, email: bLogin.email, password: bLogin.password } as Login);
  await expect(page, 'company B is signed in before the record opens').toHaveURL(/\/hr$/, { timeout: 30_000 });
  await page.goto(`/hr/people/${personId}?tab=personal`);
  await expect(main(page).getByText('This person could not be found.', { exact: true })).toBeVisible();
  await expect(edits(page), 'and no Edit').toHaveCount(0);
});
