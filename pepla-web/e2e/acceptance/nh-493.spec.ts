import type { Locator, Page } from '@playwright/test';
import { ON_DEV, expect, test as base, type Login } from './support/fixtures';
import type { CognitoFake, FakeAccount } from './support/cognito-fake';
import { ModulesFake } from './support/mod-02/modules-fake';
import { PeopleFake, type FakePerson as ListPerson } from './support/nh-369/people-fake';
import { DocumentsFake, storedDocument, storedEmployee, type FakePerson } from './support/documents-fake';
import { RecordFake, answer, type RecordAnswer } from './support/nh-370/record-fake';
import { EditFake } from './support/nh-371-page/edit-fake';
import { PauseFake } from './support/nh-395-page/world';
import { LeavingFake } from './support/nh-376-page/leaving-fake';
import { PersonHold } from './support/nh-493/hold';

/**
 * NH-493 · A panel left open when the record page moves to another employee. Change job, Record or Change notice, Withdraw notice, Rehire
 * and Who pressed Show shut when the person in the address changes, and a late answer (a save, its refusal, the re-read after a save, the
 * documents) for a person no longer in the address changes nothing on the page. So nothing typed for Thandi Mokoena can be saved on Sipho
 * Dlamini, and Thandi's record or documents never show under Sipho's address.
 * Lock acceptance-lock/nh-493. Spec: onboarding-cards/specs/NH-493.md (AC-1 to AC-10, D-493.1 to D-493.7), with its check's leftovers
 * L-A and L-D (specs/NH-493-spec-check.md). Page only. Where the spec is silent, cards/nh-493.md says what these tests take (T-493.1 up).
 *
 * "Goes back" is a jump of two or more entries of the browser's history with the page still loaded (as when choosing an entry from the
 * Back button's list, or Forward): `jump` fails when the page was loaded afresh, because then nothing would be open anyway. One press of
 * Back lands on the People list, which removes the page, so it cannot show the fault.
 * A save on its way is held by its own stand-in (`hold`, then `release()`); one person's read is held by support/nh-493/hold.ts.
 *
 * Every test runs at 1280 and 390 wide, against the stand-ins only. There is no dev test (spec item 9). No test calls AWS, Bedrock or any
 * paid AI.
 */
type Fixtures = {
  rec: RecordFake | null; people: PeopleFake | null; modules: ModulesFake | null; docs: DocumentsFake | null; edit: EditFake | null;
  pause: PauseFake | null; leave: LeavingFake | null; held: PersonHold | null; errors: string[];
};
const test = base.extend<Fixtures>({
  rec: [async ({ context }, use) => { if (ON_DEV) return use(null); const f = new RecordFake(); await f.install(context); await use(f); }, { auto: true }],
  people: [async ({ context }, use) => { if (ON_DEV) return use(null); const f = new PeopleFake(); await f.install(context); await use(f); }, { auto: true }],
  modules: [async ({ context, cognito }, use) => { if (ON_DEV) return use(null); const f = new ModulesFake((e) => cognito!.subOf(e)); await f.install(context); await use(f); }, { auto: true }],
  docs: [async ({ context, baseURL }, use) => { if (ON_DEV) return use(null); const f = new DocumentsFake(new URL(baseURL!).origin); await f.install(context); await use(f); }, { auto: true }],
  // After the record and people stand-ins: the newest route is asked first, and each of these hands back what it does not answer.
  edit: [async ({ context, rec, people }, use) => { if (ON_DEV || !rec || !people) return use(null); const f = new EditFake(rec); await f.install(context); await use(f); }, { auto: true }],
  pause: [async ({ page, cognito }, use) => { if (ON_DEV) return use(null); const f = new PauseFake((e) => cognito!.subOf(e)); f.answers.A.paused = false; await f.install(page); await use(f); }, { auto: true }],
  leave: [async ({ context, rec, edit }, use) => { if (ON_DEV || !rec || !edit) return use(null); const f = new LeavingFake(rec); await f.install(context); await use(f); }, { auto: true }],
  // Last of all, so it is asked first: it holds one person's read and then hands it on.
  held: [async ({ context, baseURL, leave, docs }, use) => { if (ON_DEV || !leave || !docs) return use(null); const f = new PersonHold(new URL(baseURL!).origin); await f.install(context); await use(f); }, { auto: true }],
  errors: [async ({ page }, use) => { const e: string[] = []; page.on('pageerror', (x) => e.push(x.message)); await use(e); }, { auto: true }],
});
const screen = () => test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the stand-ins.');

// ---------------------------------------------------------------- the two people
const THANDI = 'p-a';
const SIPHO = 'p-b';
const T_NAME = 'Thandi Mokoena';
const S_NAME = 'Sipho Dlamini';
type Status = 'ACTIVE' | 'ON_NOTICE' | 'LEFT';
const JOB_T = { job_title: 'Senior Sales Consultant', department: 'Sales', location: 'Cape Town', work_type: 'Full time' };
const JOB_S = { job_title: 'Driver', department: 'Logistics', location: 'Durban', work_type: 'Shift' };
/** Thandi is version 4 and Sipho version 7, so a version sent for the wrong person shows. */
const T_VERSION = 4;
const S_VERSION = 7;
const EMPLOYMENT: Record<Status, (who: 'T' | 'S') => Record<string, unknown>> = {
  ACTIVE: () => ({ start_date: '2025-03-01', end_date: null, source: 'offer', leave_reason: null }),
  ON_NOTICE: (who) => (who === 'T' ? { start_date: '2025-03-01', end_date: '2027-01-31', source: 'offer', leave_reason: 'RESIGNATION' } : { start_date: '2025-03-01', end_date: '2027-02-15', source: 'offer', leave_reason: 'CONTRACT_END' }),
  LEFT: (who) => ({ start_date: '2025-03-01', end_date: who === 'T' ? '2026-11-30' : '2026-10-31', source: 'offer', leave_reason: 'RESIGNATION' }),
};
const thandi = (status: Status = 'ACTIVE', person: Record<string, unknown> = {}, rest: Record<string, unknown> = {}): RecordAnswer => answer({
  person: { person_id: THANDI, first_name: 'Thandiwe', last_name: 'Mokoena', preferred_name: 'Thandi', status, version: T_VERSION, ...JOB_T, ...person } as any,
  employment: EMPLOYMENT[status]('T'), ...rest,
} as any);
const sipho = (status: Status = 'ACTIVE', person: Record<string, unknown> = {}, rest: Record<string, unknown> = {}): RecordAnswer => answer({
  person: { person_id: SIPHO, first_name: 'Sipho', last_name: 'Dlamini', preferred_name: null, status, version: S_VERSION, work_email: 'sipho.dlamini@sunbirdbakery.co.za', phone: '082 555 0233', manager_name: 'Pieter van Wyk', ...JOB_S, ...person } as any,
  employment: EMPLOYMENT[status]('S'), ...rest,
} as any);
const listed = (o: Partial<ListPerson> & { person_id: string; first_name: string; last_name: string }): ListPerson => ({ status: 'ACTIVE', job_title: null, department: null, manager_name: null, start_date: null, ...o });
const LIST = (): ListPerson[] => [listed({ person_id: THANDI, first_name: 'Thandiwe', last_name: 'Mokoena', preferred_name: 'Thandi' }), listed({ person_id: SIPHO, first_name: 'Sipho', last_name: 'Dlamini' })];

// ---------------------------------------------------------------- the page's own words (no new words in this card)
const CHANGED_WORDS = 'Someone else changed this. Here is the latest.';
const FAILED = 'This could not be saved. Your changes are still here. Try again.';
const PAUSED_STAFF = 'Your company is paused. You can look at and export your records. To change anything, contact us.';
const NOT_CHECKED = 'Their documents were never checked, so they stay a New employee until HR checks them.';
const DOCS_FAILED = 'Documents could not be loaded.';
const LOAD_FAILED = 'The record could not be loaded.';
const PAGE_NOTES = [CHANGED_WORDS, FAILED, PAUSED_STAFF, NOT_CHECKED, DOCS_FAILED];

// ---------------------------------------------------------------- moving about
const AT = '2026-12-10T08:00:00Z';
const phone = (page: Page) => (page.viewportSize()?.width ?? 1280) < 768;
const main = (page: Page) => page.locator('main');
const h1 = (page: Page) => page.getByRole('heading', { level: 1 });
const field = (scope: Locator, label: string) => scope.getByLabel(label, { exact: true });
const header = (page: Page) => page.locator('pp-person-header');
const headerButton = (page: Page, name: string) => header(page).getByRole('button', { name, exact: true });
const tabButton = (page: Page, name: string) => page.getByRole('tab', { name, exact: true });
const dialog = (page: Page, name: string) => page.getByRole('dialog', { name, exact: true });

async function signedIn(page: Page, signIn: any, cognito: CognitoFake | null, modules: ModulesFake | null, hr: Login): Promise<void> {
  if (cognito && cognito.subOf(hr.email) === undefined) cognito.addAccount(hr as unknown as FakeAccount);
  modules?.assign(hr.email, 'A');
  await signIn.open();
  await signIn.signInAs(hr);
  await expect(page).toHaveURL(/\/hr$/, { timeout: 20_000 });
  await page.clock.install({ time: new Date(AT) });
}
/** A fresh load of a record. It marks the window, so a later `jump` can tell the page was not loaded again. */
async function visit(page: Page, id: string, name: string, query = ''): Promise<void> {
  await page.goto(`/hr/people/${id}${query}`);
  await expect(h1(page)).toHaveText(name);
  await page.evaluate(() => { (window as any).__nh493 = 'still loaded'; });
}
/** The People list by real clicks: the breadcrumb at 1280, the menu at 390 (where the record's breadcrumb has no People link, L-3). */
async function toList(page: Page): Promise<void> {
  if (phone(page)) {
    await page.getByRole('button', { name: 'Open menu', exact: true }).click();
    await page.getByRole('link', { name: 'People', exact: true }).filter({ visible: true }).click();
  } else await main(page).getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'People', exact: true }).click();
  await expect(page).toHaveURL(/\/hr\/people(\?.*)?$/);
}
async function openFromList(page: Page, id: string, name: string): Promise<void> {
  await main(page).locator(`a[href*="/hr/people/${id}"]`).filter({ visible: true }).first().click();
  await expect(h1(page)).toHaveText(name);
}
/**
 * Sipho's record (a fresh load), then by real clicks the People list and Thandi's record, and Thandi's tab if one is named. Returns how many
 * entries back Sipho's record is: two, or three when a tab was chosen.
 */
async function siphoThenThandi(page: Page, people: PeopleFake, tab?: string, query = ''): Promise<number> {
  people.people = LIST();
  await visit(page, SIPHO, S_NAME, query);
  await toList(page);
  await openFromList(page, THANDI, T_NAME);
  if (!tab) return 2;
  await tabButton(page, tab).click();
  await expect(tabButton(page, tab)).toHaveAttribute('aria-selected', 'true');
  return 3;
}
/** Jump `n` entries of history (negative is back) and land on a record, with the page still loaded. */
async function jump(page: Page, n: number, id: string, name: string): Promise<void> {
  await page.evaluate((k) => history.go(k), n);
  await expect(page).toHaveURL(new RegExp(`/hr/people/${id}(\\?.*)?$`));
  await expect(h1(page)).toHaveText(name);
  expect(await page.evaluate(() => (window as any).__nh493), 'the page was not loaded afresh (T-493.1)').toBe('still loaded');
}
/** A short wait for anything that would still happen after a step: a late draw, a save, a re-read. */
const settle = (page: Page) => page.waitForTimeout(700);

/** No drawer of any kind is open, whoever it is for. */
async function nothingOpen(page: Page, why: string): Promise<void> {
  await expect(page.getByRole('dialog'), `${why}: no panel is open`).toHaveCount(0);
}
/** No save of any kind was sent, for anyone. */
function nothingSent(edit: EditFake, leave: LeavingFake, why: string): void {
  expect(edit.calls.map((c) => `${c.kind} ${c.id}`), `${why}: no edit or job change sent`).toEqual([]);
  expect(leave.calls.map((c) => `${c.route} ${c.id}`), `${why}: no notice, withdrawal or rehire sent`).toEqual([]);
}
/** Sipho's record is on the page under his own address, with none of the page's notes. */
async function siphoStays(page: Page, why: string): Promise<void> {
  await expect(page, `${why}: Sipho's address`).toHaveURL(new RegExp(`/hr/people/${SIPHO}(\\?.*)?$`));
  await expect(h1(page), `${why}: Sipho's record`).toHaveText(S_NAME);
  await expect(header(page), `${why}: Sipho's own job in the header`).toContainText('Driver');
  await expect(header(page), `${why}: nothing of Thandi's job`).not.toContainText('Senior Sales Consultant');
  const text = await page.locator('body').innerText();
  for (const w of PAGE_NOTES) expect(text, `${why}: no "${w}"`).not.toContain(w);
}
async function pick(scope: Locator, label: string, option: string): Promise<void> { await field(scope, label).selectOption({ label: option }); }
async function typeDay(scope: Locator, label: string, d: string): Promise<void> { await field(scope, label).fill(d); await field(scope, label).press('Tab'); }

// ---------------------------------------------------------------- the five saves
type Save = 'job' | 'notice' | 'withdraw' | 'rehire' | 'contact';
const STATUS_FOR: Record<Save, Status> = { job: 'ACTIVE', notice: 'ACTIVE', withdraw: 'ON_NOTICE', rehire: 'LEFT', contact: 'ACTIVE' };
/** The tab a save is made from (none: the header, on the first tab). */
const TAB_FOR: Record<Save, string | undefined> = { job: 'Job and pay', notice: undefined, withdraw: undefined, rehire: undefined, contact: 'Personal' };

/** Open the panel for `name` and fill it in as HR would. Returns the panel. */
async function fill(page: Page, what: Save, name: string, v: 1 | 2 = 1): Promise<Locator> {
  if (what === 'job') {
    if (!(await tabButton(page, 'Job and pay').getAttribute('aria-selected'))?.includes('true')) await tabButton(page, 'Job and pay').click();
    await main(page).getByRole('button', { name: 'Change job', exact: true }).click();
    const d = dialog(page, 'Change job');
    await field(d, 'Location').fill(v === 1 ? 'Johannesburg' : 'Pietermaritzburg');
    return d;
  }
  if (what === 'notice') {
    await headerButton(page, 'Record notice').click();
    const d = dialog(page, `Record notice for ${name}`);
    await pick(d, 'Reason for leaving', v === 1 ? 'Resignation' : 'Dismissal');
    await typeDay(d, 'Last working day', v === 1 ? '31 Jan 2027' : '26 Feb 2027');
    return d;
  }
  if (what === 'withdraw') {
    await headerButton(page, 'Withdraw notice').click();
    const d = dialog(page, `Withdraw notice for ${name}`);
    await expect(d).toBeVisible();
    return d;
  }
  if (what === 'rehire') {
    await headerButton(page, 'Rehire').click();
    const d = dialog(page, `Rehire ${name}`);
    await d.getByRole('checkbox', { name: 'This is the same person', exact: true }).check();
    await typeDay(d, 'Start date', v === 1 ? '5 Jan 2027' : '12 Jan 2027');
    await field(d, 'Job title').fill(v === 1 ? 'Area Sales Manager' : 'Senior Driver');
    return d;
  }
  if (!(await tabButton(page, 'Personal').getAttribute('aria-selected'))?.includes('true')) await tabButton(page, 'Personal').click();
  await main(page).getByRole('button', { name: 'Edit contact', exact: true }).click();
  const c = main(page).locator('pp-section-card').filter({ has: page.getByRole('heading', { name: 'Contact', exact: true }) });
  await field(c, 'Mobile').fill(v === 1 ? '082 555 0199' : '083 555 0101');
  return c;
}
const MAIN_BUTTON: Record<Save, string> = { job: 'Save', notice: 'Save notice', withdraw: 'Withdraw notice', rehire: 'Rehire', contact: 'Save' };
const press = (scope: Locator, what: Save) => scope.getByRole('button', { name: MAIN_BUTTON[what], exact: true }).click();
/** The calls a save of this kind sent, for one person. */
function callsOf(edit: EditFake, leave: LeavingFake, what: Save, id?: string): { id: string; body: any }[] {
  if (what === 'job') return edit.jobs(id);
  if (what === 'contact') return edit.patches(id);
  return leave.of(what, id);
}
/** The stand-in that answers a save of this kind. */
const fakeOf = (edit: EditFake, leave: LeavingFake, what: Save): EditFake | LeavingFake => (what === 'job' || what === 'contact' ? edit : leave);
/** Make the next answer of a save of this kind a given status and body. */
function refuseNext(edit: EditFake, leave: LeavingFake, what: Save, status: number, body: unknown): void {
  if (what === 'job') edit.next.job.push({ status, body });
  else if (what === 'contact') edit.next.patch.push({ status, body });
  else leave.next[what].push({ status, body });
}
const saveUrl = (what: Save, id: string) => new RegExp(`/v1/people/${id}${{ job: '/job-changes', notice: '/notice', withdraw: '/notice/withdraw', rehire: '/rehire', contact: '' }[what]}$`);
/** What a save of each kind sends for its one change (only the field changed, for the person it was typed for). */
function expectSent(what: Save, c: { id: string; body: any }, id: string, version: number, v: 1 | 2, why: string): void {
  expect(c.id, `${why}: sent for the right person`).toBe(id);
  expect(c.body?.expected_version, `${why}: with that person's own version`).toBe(version);
  if (what === 'job') { expect(c.body?.job, `${why}: only the one field changed`).toEqual({ location: v === 1 ? 'Johannesburg' : 'Pietermaritzburg' }); expect(c.body?.salary, `${why}: no pay`).toBeUndefined(); }
  if (what === 'contact') expect(c.body?.set, `${why}: only the one field changed`).toEqual({ phone: v === 1 ? '082 555 0199' : '083 555 0101' });
  if (what === 'notice') expect({ reason: c.body?.reason, last_day: c.body?.last_day }, `${why}: the notice typed`).toEqual(v === 1 ? { reason: 'RESIGNATION', last_day: '2027-01-31' } : { reason: 'DISMISSAL', last_day: '2027-02-26' });
  if (what === 'rehire') { expect(c.body?.start_date, `${why}: the start date typed`).toBe(v === 1 ? '2027-01-05' : '2027-01-12'); expect(c.body?.job?.job_title, `${why}: the job typed`).toBe(v === 1 ? 'Area Sales Manager' : 'Senior Driver'); }
}

test.describe('NH-493 record panels shut on another person', () => {
  test.use({ actionTimeout: 15_000 });

  // ---------------------------------------------------------------- AC-1 and AC-2: Change job
  test('AC-1 Change job filled in for Thandi; moving to Sipho\'s record (Forward) shuts it and sends nothing; opened on Sipho it holds his own job, and one field changed sends one job change for Sipho with his version and only that field', async ({ page, signIn, cognito, modules, rec, people, edit, leave, hr, errors }) => {
    screen();
    rec!.records.set(THANDI, thandi()); rec!.records.set(SIPHO, sipho());
    people!.people = LIST();
    await signedIn(page, signIn, cognito, modules, hr);
    // Thandi's Job and pay (a fresh load), the list, Sipho; then back to Thandi, where Change job is filled in, and Forward to Sipho.
    await visit(page, THANDI, T_NAME, '?tab=job');
    await toList(page);
    await openFromList(page, SIPHO, S_NAME);
    await jump(page, -2, THANDI, T_NAME);
    await fill(page, 'job', T_NAME);
    await jump(page, 2, SIPHO, S_NAME);
    await settle(page);
    await nothingOpen(page, 'on Sipho\'s record');
    nothingSent(edit!, leave!, 'after moving');
    await siphoStays(page, 'after moving');
    const d = await (async () => { await tabButton(page, 'Job and pay').click(); await main(page).getByRole('button', { name: 'Change job', exact: true }).click(); return dialog(page, 'Change job'); })();
    await expect(d, 'Change job opens again on Sipho').toBeVisible();
    for (const [label, v] of [['Job title', 'Driver'], ['Department', 'Logistics'], ['Location', 'Durban'], ['Work type', 'Shift']] as const) await expect(field(d, label), `Sipho's own ${label}`).toHaveValue(v);
    await field(d, 'Location').fill('Pietermaritzburg');
    await d.getByRole('button', { name: 'Save', exact: true }).click();
    await expect.poll(() => edit!.jobs().length, 'one job change sent').toBe(1);
    expectSent('job', edit!.jobs()[0]!, SIPHO, S_VERSION, 2, 'Sipho\'s change');
    expect(edit!.jobs(THANDI), 'nothing for Thandi').toEqual([]);
    expect(errors, 'no page error').toEqual([]);
  });

  test('AC-2 By real clicks (Sipho, the People list by the breadcrumb at 1280 or the menu at 390, Thandi, then back two entries, three when a tab was chosen): Change job and Record notice filled in for Thandi shut on Sipho\'s record, nothing is sent, and each opens again with Sipho\'s own details', async ({ page, signIn, cognito, modules, rec, people, edit, leave, hr, errors }) => {
    screen();
    rec!.records.set(THANDI, thandi()); rec!.records.set(SIPHO, sipho());
    await signedIn(page, signIn, cognito, modules, hr);
    // Three entries: a tab was chosen on Thandi's record.
    let back = await siphoThenThandi(page, people!, 'Job and pay');
    expect(back).toBe(3);
    await fill(page, 'job', T_NAME);
    await jump(page, -back, SIPHO, S_NAME);
    await settle(page);
    await nothingOpen(page, 'Change job, back three');
    nothingSent(edit!, leave!, 'Change job, back three');
    await tabButton(page, 'Job and pay').click();
    await main(page).getByRole('button', { name: 'Change job', exact: true }).click();
    const d = dialog(page, 'Change job');
    await expect(field(d, 'Job title'), 'Sipho\'s own job title').toHaveValue('Driver');
    await expect(field(d, 'Location'), 'Sipho\'s own location').toHaveValue('Durban');
    await d.getByRole('button', { name: 'Cancel', exact: true }).click();
    await nothingOpen(page, 'after Cancel');

    // Two entries: no tab chosen.
    await visit(page, SIPHO, S_NAME);
    await toList(page);
    await openFromList(page, THANDI, T_NAME);
    back = 2;
    await fill(page, 'notice', T_NAME);
    await jump(page, -back, SIPHO, S_NAME);
    await settle(page);
    await nothingOpen(page, 'Record notice, back two');
    nothingSent(edit!, leave!, 'Record notice, back two');
    await headerButton(page, 'Record notice').click();
    const n = dialog(page, `Record notice for ${S_NAME}`);
    await expect(n, 'Record notice opens for Sipho').toBeVisible();
    await expect(field(n, 'Reason for leaving'), 'no reason carried over').toHaveValue('');
    await expect(field(n, 'Last working day'), 'no day carried over').toHaveValue('');
    await expect(n.getByRole('button', { name: 'Save notice', exact: true }), 'nothing to save yet').toBeDisabled();
    expect(errors, 'no page error').toEqual([]);
  });

  // ---------------------------------------------------------------- AC-3 to AC-6: the other four panels
  test('AC-3 Record notice (Thandi Active) and Change notice (Thandi On notice): moving to Sipho\'s record shuts it and sends nothing; opened again on Sipho it holds his own values, empty for Active and his own reason and last day for On notice', async ({ page, signIn, cognito, modules, rec, people, edit, leave, hr, errors }) => {
    screen();
    await signedIn(page, signIn, cognito, modules, hr);
    for (const status of ['ACTIVE', 'ON_NOTICE'] as const) {
      const word = status === 'ACTIVE' ? 'Record' : 'Change';
      rec!.records.set(THANDI, thandi(status)); rec!.records.set(SIPHO, sipho(status));
      const back = await siphoThenThandi(page, people!);
      await headerButton(page, `${word} notice`).click();
      const d = dialog(page, `${word} notice for ${T_NAME}`);
      await pick(d, 'Reason for leaving', 'Retirement');
      await typeDay(d, 'Last working day', '29 Jan 2027');
      await jump(page, -back, SIPHO, S_NAME);
      await settle(page);
      await nothingOpen(page, `${word} notice`);
      nothingSent(edit!, leave!, `${word} notice`);
      await headerButton(page, `${word} notice`).click();
      const s = dialog(page, `${word} notice for ${S_NAME}`);
      await expect(s, `${word} notice opens for Sipho`).toBeVisible();
      if (status === 'ACTIVE') {
        await expect(field(s, 'Reason for leaving'), 'Active: no reason').toHaveValue('');
        await expect(field(s, 'Last working day'), 'Active: no day').toHaveValue('');
      } else {
        await expect(field(s, 'Reason for leaving'), 'On notice: Sipho\'s own reason').toHaveValue(/CONTRACT_END|Contract ended/);
        await expect(field(s, 'Last working day'), 'On notice: Sipho\'s own last day').toHaveValue(/15 Feb 2027|2027-02-15|15\/02\/2027/);
        await expect(s, 'not Thandi\'s day').not.toContainText('29 Jan 2027');
      }
      await s.getByRole('button', { name: 'Cancel', exact: true }).click();
    }
    expect(errors, 'no page error').toEqual([]);
  });

  test('AC-4 Withdraw notice opened for Thandi: moving to Sipho\'s record shuts it and nothing is sent', async ({ page, signIn, cognito, modules, rec, people, edit, leave, hr, errors }) => {
    screen();
    rec!.records.set(THANDI, thandi('ON_NOTICE')); rec!.records.set(SIPHO, sipho('ON_NOTICE'));
    await signedIn(page, signIn, cognito, modules, hr);
    const back = await siphoThenThandi(page, people!);
    await fill(page, 'withdraw', T_NAME);
    await jump(page, -back, SIPHO, S_NAME);
    await settle(page);
    await nothingOpen(page, 'Withdraw notice');
    nothingSent(edit!, leave!, 'Withdraw notice');
    await expect(headerButton(page, 'Withdraw notice'), 'Sipho can still withdraw his own notice').toBeVisible();
    expect(errors, 'no page error').toEqual([]);
  });

  test('AC-5 Rehire filled in for Thandi: moving to Sipho\'s record shuts it and nothing is sent; opened again on Sipho it is empty, with "This is the same person" unticked', async ({ page, signIn, cognito, modules, rec, people, edit, leave, hr, errors }) => {
    screen();
    rec!.records.set(THANDI, thandi('LEFT')); rec!.records.set(SIPHO, sipho('LEFT'));
    await signedIn(page, signIn, cognito, modules, hr);
    const back = await siphoThenThandi(page, people!);
    await fill(page, 'rehire', T_NAME);
    await jump(page, -back, SIPHO, S_NAME);
    await settle(page);
    await nothingOpen(page, 'Rehire');
    nothingSent(edit!, leave!, 'Rehire');
    await headerButton(page, 'Rehire').click();
    const d = dialog(page, `Rehire ${S_NAME}`);
    await expect(d, 'Rehire opens for Sipho').toBeVisible();
    await expect(d.getByRole('checkbox', { name: 'This is the same person', exact: true }), 'unticked').not.toBeChecked();
    await expect(field(d, 'Start date'), 'no start date').toHaveValue('');
    for (const label of ['Job title', 'Department', 'Location', 'Work type']) await expect(field(d, label), `no ${label}`).toHaveValue('');
    await expect(d.getByRole('button', { name: 'Rehire', exact: true }), 'nothing to rehire with yet').toBeDisabled();
    expect(errors, 'no page error').toEqual([]);
  });

  test('AC-6 Who pressed Show open for Thandi: moving to Sipho\'s record shuts it; opened on Sipho it lists only his own', async ({ page, signIn, cognito, modules, rec, people, edit, leave, hr, errors }) => {
    screen();
    rec!.records.set(THANDI, thandi('ACTIVE', {}, { shows: [{ field: 'id_number', by: 'Naledi Sithole', at: '2026-12-09T08:00:00Z' }] }));
    rec!.records.set(SIPHO, sipho());
    await signedIn(page, signIn, cognito, modules, hr);
    const back = await siphoThenThandi(page, people!);
    await main(page).getByRole('button', { name: 'Who pressed Show', exact: true }).click();
    const d = dialog(page, 'Who pressed Show');
    await expect(d, 'open for Thandi').toContainText('Naledi Sithole');
    await jump(page, -back, SIPHO, S_NAME);
    await settle(page);
    await nothingOpen(page, 'Who pressed Show');
    nothingSent(edit!, leave!, 'Who pressed Show');
    await main(page).getByRole('button', { name: 'Who pressed Show', exact: true }).click();
    await expect(d, 'Sipho has no line').toContainText('No one has pressed Show yet');
    await expect(d, 'no line of Thandi\'s').not.toContainText('Naledi Sithole');
    expect(errors, 'no page error').toEqual([]);
  });

  // ---------------------------------------------------------------- AC-7: a save on its way
  const OUTCOMES = {
    saved: undefined,
    refused: { status: 409, body: { error: 'CHANGED' } },
    paused: { status: 403, body: { error: 'Company paused' } },
  } as const;
  for (const what of ['job', 'notice', 'withdraw', 'rehire', 'contact'] as const) {
    for (const [outcome, forced] of Object.entries(OUTCOMES)) {
      test(`AC-7 ${what} saved for Thandi, then moving to Sipho's record before the answer (${outcome}) lands: it was sent once, for Thandi; Sipho's record stays, no panel opens, no note or error line shows, no one is read again, no page error; Sipho's next ${what} sends his own version`, async ({ page, signIn, cognito, modules, rec, people, edit, leave, hr, errors }) => {
        screen();
        const status = STATUS_FOR[what];
        rec!.records.set(THANDI, thandi(status)); rec!.records.set(SIPHO, sipho(status));
        await signedIn(page, signIn, cognito, modules, hr);
        const back = await siphoThenThandi(page, people!, TAB_FOR[what]);
        const panel = await fill(page, what, T_NAME);
        const fake = fakeOf(edit!, leave!, what);
        if (forced) refuseNext(edit!, leave!, what, forced.status, forced.body);
        // A rehire that lands says Thandi's documents were never checked, so a page note set before the check would show (lock check round 1).
        if (what === 'rehire' && !forced) leave!.waiting = true;
        fake.hold = true;
        await press(panel, what);
        await expect.poll(() => callsOf(edit!, leave!, what, THANDI).length, 'Thandi\'s save is on its way').toBe(1);
        await jump(page, -back, SIPHO, S_NAME);
        await settle(page);
        const reads = rec!.reads().length;
        const landed = page.waitForResponse((r) => saveUrl(what, THANDI).test(new URL(r.url()).pathname) && r.request().method() !== 'OPTIONS');
        fake.hold = false; fake.release();
        await landed;
        await settle(page);
        expect(callsOf(edit!, leave!, what, THANDI).length, 'sent once, for Thandi').toBe(1);
        expectSent(what, callsOf(edit!, leave!, what, THANDI)[0]!, THANDI, T_VERSION, 1, 'Thandi\'s save');
        expect(callsOf(edit!, leave!, what, SIPHO), 'nothing for Sipho').toEqual([]);
        await siphoStays(page, `after Thandi's ${outcome} answer`);
        await nothingOpen(page, `after Thandi's ${outcome} answer`);
        await expect(page.getByRole('alert'), 'no error line').toHaveCount(0);
        expect(rec!.reads().length, 'neither person is read again').toBe(reads);
        expect(errors, 'no page error').toEqual([]);
        // Sipho's own next save, of the same kind.
        const mine = await fill(page, what, S_NAME, 2);
        await press(mine, what);
        await expect.poll(() => callsOf(edit!, leave!, what, SIPHO).length, `Sipho's ${what} is sent`).toBe(1);
        expectSent(what, callsOf(edit!, leave!, what, SIPHO)[0]!, SIPHO, S_VERSION, 2, `Sipho's ${what}`);
        expect(errors, 'no page error').toEqual([]);
      });
    }
  }

  // ---------------------------------------------------------------- AC-8 and AC-9: late reads
  test('AC-8 Thandi\'s re-read after a saved Change job lands after Sipho\'s record: Sipho\'s record stays under his address, and a notice recorded then names Sipho and goes to Sipho with his version', async ({ page, signIn, cognito, modules, rec, people, edit, leave, held, hr, errors }) => {
    screen();
    rec!.records.set(THANDI, thandi()); rec!.records.set(SIPHO, sipho());
    await signedIn(page, signIn, cognito, modules, hr);
    const back = await siphoThenThandi(page, people!, 'Job and pay');
    const d = await fill(page, 'job', T_NAME);
    held!.hold('read', THANDI);
    await d.getByRole('button', { name: 'Save', exact: true }).click();
    await expect.poll(() => held!.waiting('read', THANDI), 'Thandi\'s re-read waits').toBe(1);
    expect(edit!.jobs(THANDI).length, 'Thandi\'s change was saved').toBe(1);
    await jump(page, -back, SIPHO, S_NAME);
    await settle(page);
    const late = page.waitForResponse((r) => new URL(r.url()).pathname === `/v1/people/${THANDI}` && r.request().method() === 'GET');
    held!.release('read', THANDI);
    await late;
    await settle(page);
    await siphoStays(page, 'after Thandi\'s late re-read');
    await nothingOpen(page, 'after Thandi\'s late re-read');
    await headerButton(page, 'Record notice').click();
    const n = dialog(page, `Record notice for ${S_NAME}`);
    await expect(n, 'the notice names Sipho').toBeVisible();
    await expect(dialog(page, `Record notice for ${T_NAME}`), 'not Thandi').toHaveCount(0);
    await pick(n, 'Reason for leaving', 'Dismissal');
    await typeDay(n, 'Last working day', '26 Feb 2027');
    await n.getByRole('button', { name: 'Save notice', exact: true }).click();
    await expect.poll(() => leave!.of('notice').length, 'one notice sent').toBe(1);
    expectSent('notice', leave!.of('notice')[0]!, SIPHO, S_VERSION, 2, 'the notice');
    expect(errors, 'no page error').toEqual([]);
  });

  for (const how of ['answer', 'fail'] as const) {
    test(`AC-9 Thandi's documents ${how === 'answer' ? 'answer' : 'failure'} lands after Sipho's: Sipho's own documents stay, nothing of Thandi's is listed${how === 'fail' ? ', and "Documents could not be loaded." does not show' : ''}`, async ({ page, signIn, cognito, modules, rec, people, docs, held, hr, errors }) => {
      screen();
      const ea = storedEmployee({ employee_id: 'EMP-A', first_name: 'Thandiwe', last_name: 'Mokoena', stage: 'DOCUMENTS_SUBMITTED', step: 'IN_REVIEW' } as any);
      const eb = storedEmployee({ employee_id: 'EMP-B', first_name: 'Sipho', last_name: 'Dlamini', stage: 'DOCUMENTS_SUBMITTED', step: 'IN_REVIEW' } as any);
      docs!.add({ employee: ea, documents: [storedDocument({ document_id: 'doc-a1', document_type: 'NATIONAL_ID', file_name: 'thandi-id.pdf', ocr_status: 'PENDING', uploaded_at: '2026-11-10T11:00:00Z' }), storedDocument({ document_id: 'doc-a2', document_type: 'TERTIARY_QUALIFICATION', file_name: 'thandi-degree.pdf', ocr_status: 'PENDING', uploaded_at: '2026-11-10T11:00:00Z' })] } as FakePerson);
      docs!.add({ employee: eb, documents: [storedDocument({ document_id: 'doc-b1', document_type: 'BANK_CONFIRMATION', file_name: 'sipho-bank.pdf', ocr_status: 'PENDING', uploaded_at: '2026-11-10T11:00:00Z' })] } as FakePerson);
      rec!.records.set(THANDI, thandi('ACTIVE', { employee_id: 'EMP-A' })); rec!.records.set(SIPHO, sipho('ACTIVE', { employee_id: 'EMP-B' }));
      await signedIn(page, signIn, cognito, modules, hr);
      const links = () => main(page).locator('a[href*="/hr/documents/"]').evaluateAll((as) => as.map((a) => a.getAttribute('href') ?? ''));
      people!.people = LIST();
      await visit(page, SIPHO, S_NAME, '?tab=documents');
      await expect.poll(links, 'Sipho\'s one document').toEqual([expect.stringContaining('doc-b1')]);
      await toList(page);
      await openFromList(page, THANDI, T_NAME);
      held!.hold('docs', 'EMP-A');
      await tabButton(page, 'Documents').click();
      await expect.poll(() => held!.waiting('docs', 'EMP-A'), 'Thandi\'s documents read waits').toBe(1);
      await jump(page, -3, SIPHO, S_NAME);
      await expect.poll(links, 'Sipho\'s own document is drawn first').toEqual([expect.stringContaining('doc-b1')]);
      const late = page.waitForResponse((r) => new URL(r.url()).pathname.includes('/v1/employees/EMP-A/') && r.request().method() === 'GET');
      held!.release('docs', 'EMP-A', how);
      await late;
      await settle(page);
      await expect(page).toHaveURL(new RegExp(`/hr/people/${SIPHO}\\?tab=documents`));
      await expect(h1(page)).toHaveText(S_NAME);
      expect(await links(), 'only Sipho\'s own document').toEqual([expect.stringContaining('doc-b1')]);
      const text = await main(page).innerText();
      for (const w of ['thandi-id.pdf', 'thandi-degree.pdf', DOCS_FAILED]) expect(text, `no "${w}" on Sipho's page`).not.toContain(w);
      expect(errors, 'no page error').toEqual([]);
    });
  }

  // ---------------------------------------------------------------- AC-10: not shut by mistake (guards, green before the build)
  test('AC-10 On the first record opened each panel opens and saves as before: Change job, Record notice, Withdraw notice, Rehire, and Who pressed Show opens', async ({ page, signIn, cognito, modules, rec, edit, leave, hr, errors }) => {
    screen();
    rec!.records.set(THANDI, thandi()); rec!.records.set(SIPHO, sipho('ON_NOTICE')); rec!.records.set('p-c', answer({ person: { person_id: 'p-c', first_name: 'Ayanda', last_name: 'Nkosi', preferred_name: null, status: 'LEFT', version: 2 } as any, employment: EMPLOYMENT.LEFT('T') } as any));
    await signedIn(page, signIn, cognito, modules, hr);
    await visit(page, THANDI, T_NAME, '?tab=job');
    let d = await fill(page, 'job', T_NAME);
    await press(d, 'job');
    await expect(d, 'Change job shuts once saved').toHaveCount(0);
    expect(edit!.jobs().length, 'one job change').toBe(1);
    expectSent('job', edit!.jobs()[0]!, THANDI, T_VERSION, 1, 'Change job');
    await expect.poll(() => rec!.reads(THANDI).length, 'read again after the save, as before').toBeGreaterThanOrEqual(2);
    d = await fill(page, 'notice', T_NAME);
    await press(d, 'notice');
    await expect.poll(() => leave!.of('notice').length, 'one notice').toBe(1);
    expectSent('notice', leave!.of('notice')[0]!, THANDI, T_VERSION + 1, 1, 'Record notice, after the job change moved the version on');
    await expect(d, 'Record notice shuts once saved').toHaveCount(0);
    await tabButton(page, 'Overview').click();
    await main(page).getByRole('button', { name: 'Who pressed Show', exact: true }).click();
    await expect(dialog(page, 'Who pressed Show'), 'Who pressed Show opens').toBeVisible();

    await visit(page, SIPHO, S_NAME);
    d = await fill(page, 'withdraw', S_NAME);
    await press(d, 'withdraw');
    await expect.poll(() => leave!.of('withdraw').length, 'one withdrawal').toBe(1);
    expectSent('withdraw', leave!.of('withdraw')[0]!, SIPHO, S_VERSION, 1, 'Withdraw notice');

    await visit(page, 'p-c', 'Ayanda Nkosi');
    d = await fill(page, 'rehire', 'Ayanda Nkosi');
    await press(d, 'rehire');
    await expect.poll(() => leave!.of('rehire').length, 'one rehire').toBe(1);
    expectSent('rehire', leave!.of('rehire')[0]!, 'p-c', 2, 1, 'Rehire');
    expect(errors, 'no page error').toEqual([]);
  });

  test('AC-10 Choosing another tab of the same record (here with the browser\'s Back) shuts nothing: Change job stays open with what was typed, and saves it for Thandi', async ({ page, signIn, cognito, modules, rec, edit, leave, hr, errors }) => {
    screen();
    rec!.records.set(THANDI, thandi()); rec!.records.set(SIPHO, sipho());
    await signedIn(page, signIn, cognito, modules, hr);
    await visit(page, THANDI, T_NAME);
    await tabButton(page, 'Job and pay').click();
    await expect(page).toHaveURL(/tab=job/);
    const d = await fill(page, 'job', T_NAME);
    await page.evaluate(() => history.go(-1));
    await expect(page).not.toHaveURL(/tab=job/);
    await expect(h1(page)).toHaveText(T_NAME);
    await settle(page);
    await expect(d, 'still open after the tab changed').toBeVisible();
    await expect(field(d, 'Location'), 'what was typed is kept').toHaveValue('Johannesburg');
    await press(d, 'job');
    await expect.poll(() => edit!.jobs().length).toBe(1);
    expectSent('job', edit!.jobs()[0]!, THANDI, T_VERSION, 1, 'Change job');
    expect(leave!.calls, 'nothing else sent').toEqual([]);
    expect(errors, 'no page error').toEqual([]);
  });

  test('AC-10 A phone or screen turned from upright to sideways and back keeps the Change job drawer and what was typed (spec-check L-D: run, not only read)', async ({ page, signIn, cognito, modules, rec, edit, hr, errors }) => {
    screen();
    rec!.records.set(THANDI, thandi()); rec!.records.set(SIPHO, sipho());
    await signedIn(page, signIn, cognito, modules, hr);
    await visit(page, THANDI, T_NAME, '?tab=job');
    const d = await fill(page, 'job', T_NAME);
    const size = page.viewportSize()!;
    await page.setViewportSize({ width: size.height, height: size.width });
    await settle(page);
    await page.setViewportSize(size);
    await settle(page);
    await expect(d, 'still open after turning').toBeVisible();
    await expect(field(d, 'Location'), 'what was typed is kept').toHaveValue('Johannesburg');
    await press(d, 'job');
    await expect.poll(() => edit!.jobs().length).toBe(1);
    expectSent('job', edit!.jobs()[0]!, THANDI, T_VERSION, 1, 'Change job');
    expect(errors, 'no page error').toEqual([]);
  });

  test('AC-10 "Try again" after a failed load still works, and Change job then opens with that person\'s details', async ({ page, signIn, cognito, modules, rec, hr, errors }) => {
    screen();
    rec!.records.set(THANDI, thandi()); rec!.records.set(SIPHO, sipho());
    rec!.failRead = 1;
    await signedIn(page, signIn, cognito, modules, hr);
    await page.goto(`/hr/people/${THANDI}?tab=job`);
    await expect(main(page).getByRole('heading', { name: LOAD_FAILED, exact: true })).toBeVisible();
    await main(page).getByRole('button', { name: 'Try again', exact: true }).click();
    await expect(h1(page)).toHaveText(T_NAME);
    await main(page).getByRole('button', { name: 'Change job', exact: true }).click();
    await expect(field(dialog(page, 'Change job'), 'Job title')).toHaveValue('Senior Sales Consultant');
    expect(errors, 'no page error').toEqual([]);
  });

  test('AC-10 A Change job still on its way when HR comes back to the same person (Thandi, Sipho, Thandi again) finishes on Thandi: Thandi\'s record is on her own address, nothing goes to Sipho, and her next save goes to her (spec-check L-A)', async ({ page, signIn, cognito, modules, rec, people, edit, leave, hr, errors }) => {
    screen();
    rec!.records.set(THANDI, thandi()); rec!.records.set(SIPHO, sipho());
    await signedIn(page, signIn, cognito, modules, hr);
    const back = await siphoThenThandi(page, people!, 'Job and pay');
    const d = await fill(page, 'job', T_NAME);
    edit!.hold = true;
    await press(d, 'job');
    await expect.poll(() => edit!.jobs(THANDI).length).toBe(1);
    await jump(page, -back, SIPHO, S_NAME);
    await jump(page, back, THANDI, T_NAME);
    await settle(page);
    const landed = page.waitForResponse((r) => saveUrl('job', THANDI).test(new URL(r.url()).pathname) && r.request().method() === 'POST');
    edit!.hold = false; edit!.release();
    await landed;
    await settle(page);
    await expect(page).toHaveURL(new RegExp(`/hr/people/${THANDI}\\?tab=job`));
    await expect(h1(page)).toHaveText(T_NAME);
    expect(edit!.jobs(SIPHO), 'nothing for Sipho').toEqual([]);
    expect(leave!.calls, 'nothing else sent').toEqual([]);
    const mine = await fill(page, 'job', T_NAME, 2);
    await press(mine, 'job');
    await expect.poll(() => edit!.jobs(THANDI).length, 'Thandi\'s next change is sent').toBe(2);
    expect(edit!.jobs(THANDI)[1]!.body?.job, 'only the one field').toEqual({ location: 'Pietermaritzburg' });
    expect(edit!.jobs(SIPHO), 'still nothing for Sipho').toEqual([]);
    expect(errors, 'no page error').toEqual([]);
  });
});
