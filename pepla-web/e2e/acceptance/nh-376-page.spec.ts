import AxeBuilder from '@axe-core/playwright';
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { REPO } from './support/infra-harness';
import { ON_DEV, expect, test as base, type Login } from './support/fixtures';
import type { CognitoFake, FakeAccount } from './support/cognito-fake';
import { ModulesFake } from './support/mod-02/modules-fake';
import { PeopleFake, type FakePerson } from './support/nh-369/people-fake';
import { DocumentsFake } from './support/documents-fake';
import { RecordFake, answer, type RecordAnswer } from './support/nh-370/record-fake';
import { EditFake } from './support/nh-371-page/edit-fake';
import { PauseFake } from './support/nh-395-page/world';
import { LeavingFake } from './support/nh-376-page/leaving-fake';
import { forgetSignIn } from './support/sign-in-again';

/**
 * NH-376 step B (ER-12) the leaving and rehire buttons on the record page /hr/people/:id (spec onboarding-cards/specs/NH-376.md,
 * AC-B1 to AC-B9; decisions D-376.20 to D-376.22; words W-376.1 to W-376.17 in section 5, taken under rule 7a and tested as written).
 * Choices the spec left open are T-376B.1 to T-376B.9 in cards/nh-376-page.md. Every test opens the app at 1280 and 390 against
 * stand-ins: the NH-370 record stand-in (GET), the NH-369 people stand-in (the manager search), the NH-371 edit stand-in (so a Change
 * job on a Left record is refused as today), the NH-395 "my company" stand-in (paused or not) and this card's stand-in for the three
 * step A routes (support/nh-376-page/leaving-fake.ts). The server is step A (nh-376.spec.ts). No dev test in step B (item 9: the
 * stand-ins prove the page; AC-A16 proved the routes on pepla-dev). Nothing here calls AWS, Bedrock or any paid AI.
 */
type Fixtures = { rec: RecordFake | null; people: PeopleFake | null; modules: ModulesFake | null; docs: DocumentsFake | null; edit: EditFake | null; pause: PauseFake | null; leave: LeavingFake | null };
const test = base.extend<Fixtures>({
  rec: [async ({ context }, use) => { if (ON_DEV) return use(null); const f = new RecordFake(); await f.install(context); await use(f); }, { auto: true }],
  people: [async ({ context }, use) => { if (ON_DEV) return use(null); const f = new PeopleFake(); await f.install(context); await use(f); }, { auto: true }],
  modules: [async ({ context, cognito }, use) => { if (ON_DEV) return use(null); const f = new ModulesFake((e) => cognito!.subOf(e)); await f.install(context); await use(f); }, { auto: true }],
  docs: [async ({ context, baseURL }, use) => { if (ON_DEV) return use(null); const f = new DocumentsFake(new URL(baseURL!).origin); await f.install(context); await use(f); }, { auto: true }],
  edit: [async ({ context, rec, people }, use) => { if (ON_DEV || !rec || !people) return use(null); const f = new EditFake(rec); await f.install(context); await use(f); }, { auto: true }],
  // "My company": not paused unless a test says so.
  pause: [async ({ page, cognito }, use) => { if (ON_DEV) return use(null); const f = new PauseFake((e) => cognito!.subOf(e)); f.answers.A.paused = false; await f.install(page); await use(f); }, { auto: true }],
  leave: [async ({ context, rec, edit }, use) => { if (ON_DEV || !rec || !edit) return use(null); const f = new LeavingFake(rec); await f.install(context); await use(f); }, { auto: true }],
});
const screen = () => test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the stand-ins.');
const phone = (page: Page) => (page.viewportSize()?.width ?? 1280) < 768;
const main = (page: Page) => page.locator('main');
const header = (page: Page) => page.locator('pp-person-header');
const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true });
const clean = (s: string) => s.replace(/\s+/g, ' ').trim();
const field = (scope: Locator, label: string) => scope.getByLabel(label, { exact: true });
/** The pp-field around a labelled control: where its error line goes. */
const fieldBox = (scope: Locator, label: string) => scope.locator('pp-field').filter({ has: scope.page().getByLabel(label, { exact: true }) });

// ---- Words (spec section 5; W-376.x "to confirm" under rule 7a, tested as written)
const NAME = 'Thandi Mokoena';
const ACTIONS = /^(Record notice|Change notice|Withdraw notice|Rehire)$/; // W-376.1
const REASONS: [string, string][] = [['RESIGNATION', 'Resignation'], ['DISMISSAL', 'Dismissal'], ['CONTRACT_END', 'Contract ended'], ['RETIREMENT', 'Retirement'], ['DEATH', 'Death']]; // W-376.2
const W4 = (last: string, leaves: string) => `Their last day at work is ${last}. On ${leaves} they are marked Left and their sign-in is switched off.`;
const W7 = (name: string, last: string) => `Withdraw ${name}'s notice? Their last working day was going to be ${last}. They will be Active again.`;
const W9 = {
  TOO_FAR: 'Choose a date within the next year.',
  BEFORE_START: (d: string) => `Choose a date on or after their start date, ${d}.`,
  NEEDS_OWNER: 'A date more than 3 months back needs the company owner.',
  START_BEFORE_LEFT: (d: string) => `Choose a start date after their last working day, ${d}.`,
};
const W10 = 'Another HR person must do this on your own record.';
const W11 = 'This is the same person';
const W12 = 'Their new job';
const W13 = 'This opens a new employment on the same record. Their earlier history stays.';
const W14 = 'Their sign-in stays switched off. Add their pay with Change job once they are rehired.';
const W16 = 'Their documents were never checked, so they stay a New employee until HR checks them.';
const W17 = (d: string) => `A planned job or pay change is dated ${d}. Choose a start date after it.`;
const W15 = { status: 'Status', last_day: 'Last working day', leave_reason: 'Reason for leaving', start_date: 'Start date' };
// NH-371's words, reused by D-376.22.
const MANAGER = { MANAGER_NOT_FOUND: 'That person could not be found.', MANAGER_NOT_ACTIVE: 'That person has left.', MANAGER_LOOP: "A person can't be their own manager, or report to someone who reports to them." };
const CHANGED = 'Someone else changed this. Here is the latest.';
const FAILED = 'This could not be saved. Your changes are still here. Try again.';

// ---- Drawers
const noticeDrawer = (page: Page, kind: 'Record' | 'Change') => page.getByRole('dialog', { name: `${kind} notice for ${NAME}`, exact: true }); // W-376.5
const rehireDrawer = (page: Page) => page.getByRole('dialog', { name: `Rehire ${NAME}`, exact: true }); // W-376.5
const withdrawDrawer = (page: Page, last: string) => page.getByRole('dialog').filter({ hasText: W7(NAME, last) }); // W-376.7 (no heading in the spec, T-376B.3)
const action = (page: Page, name: string) => header(page).getByRole('button', { name, exact: true });
const actionsOnPage = (page: Page) => main(page).getByRole('button', { name: ACTIONS });
const saveNotice = (d: Locator) => d.getByRole('button', { name: 'Save notice', exact: true }); // W-376.6
const cancelIn = (d: Locator) => d.getByRole('button', { name: 'Cancel', exact: true });
const rehireIn = (d: Locator) => d.getByRole('button', { name: 'Rehire', exact: true });
const sameBox = (d: Locator) => d.getByRole('checkbox', { name: W11, exact: true });

/** A whole record of Thandi Mokoena (version 4, started 1 Mar 2025) as personGet answers after step A. */
const person = (id: string, over: Record<string, unknown> = {}, employment: Record<string, unknown> = {}, rest: Record<string, unknown> = {}): RecordAnswer => answer({
  person: { person_id: id, ...over } as any,
  employment: { start_date: '2025-03-01', end_date: null, source: 'offer', leave_reason: null, ...employment },
  employments: 1,
  jobs: [{ effective_from: '2025-03-01', effective_to: null, job_title: 'Senior Sales Consultant', department: 'Sales', manager_name: 'Pieter van Wyk', location: 'Cape Town', work_type: null, reason: 'Hire', when: 'current' }],
  ...rest,
} as any);
const onNotice = (id: string, last = '2027-01-31', reason = 'RESIGNATION') => person(id, { status: 'ON_NOTICE' }, { end_date: last, leave_reason: reason });
const left = (id: string, last = '2026-11-30') => person(id, { status: 'LEFT' }, { end_date: last, leave_reason: 'RESIGNATION' });
const put = (rec: RecordFake, a: RecordAnswer) => rec.records.set(a['person'].person_id, a);
const listPerson = (o: Partial<FakePerson> & { person_id: string; first_name: string; last_name: string }): FakePerson => ({ status: 'ACTIVE', job_title: null, department: null, manager_name: null, start_date: null, ...o });

/** 10 Dec 2026, 10:00 in South Africa: the moment every test runs at (in the past, so the stand-in's tokens stay good). */
const AT = '2026-12-10T08:00:00Z';

async function signInAs(page: Page, signIn: any, cognito: CognitoFake | null, modules: ModulesFake | null, who: Login, lands: RegExp): Promise<void> {
  if (cognito && cognito.subOf(who.email) === undefined) cognito.addAccount(who as unknown as FakeAccount);
  modules?.assign(who.email, 'A');
  await signIn.open();
  await signIn.signInAs(who);
  await expect(page).toHaveURL(lands, { timeout: 20_000 });
}
async function open(page: Page, signIn: any, cognito: CognitoFake | null, modules: ModulesFake | null, hr: Login, path: string): Promise<void> {
  await signInAs(page, signIn, cognito, modules, hr, /\/hr$/);
  await page.clock.install({ time: new Date(AT) });
  await go(page, path);
}
async function go(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/\S/);
}
async function typeDate(input: Locator, text: string): Promise<void> {
  await input.fill(text);
  await input.press('Tab');
}
async function chooseManager(page: Page, d: Locator, typed: string, name: RegExp): Promise<void> {
  const mgr = d.getByRole('combobox', { name: 'Manager' });
  await mgr.fill('');
  await mgr.pressSequentially(typed, { delay: 40 });
  await page.getByRole('listbox').getByRole('option', { name }).click();
}
/** Fill the Record or Change notice drawer. */
async function fillNotice(d: Locator, reasonWord: string, date: string): Promise<void> {
  await field(d, 'Reason for leaving').selectOption({ label: reasonWord });
  await typeDate(field(d, 'Last working day'), date);
}
/** On the page, visible, inside the screen sideways, its middle not covered by anything (the top bar included), and below the top bar
 * unless it sits in a drawer laid over it. */
async function inReach(page: Page, el: Locator, what: string): Promise<void> {
  await expect(el, `${what}: on the page`).toHaveCount(1);
  await el.scrollIntoViewIfNeeded();
  await expect(el, `${what}: visible`).toBeVisible();
  const box = (await el.boundingBox())!;
  const width = page.viewportSize()?.width ?? 1280;
  expect(box.x, `${what}: not cut off on the left`).toBeGreaterThanOrEqual(-1);
  expect(box.x + box.width, `${what}: not cut off on the right`).toBeLessThanOrEqual(width + 1);
  const nav = page.locator('pp-top-navigation');
  const bar = (await nav.count()) ? await nav.first().boundingBox() : null;
  if (bar && !(await el.evaluate((n) => !!n.closest('[role="dialog"], pp-top-navigation')))) expect(box.y, `${what}: not under the top bar`).toBeGreaterThanOrEqual(bar.y + bar.height - 1);
  expect(await el.evaluate((n) => { const r = n.getBoundingClientRect(); const t = document.elementFromPoint(r.left + r.width / 2, r.top + Math.min(r.height / 2, 12)); return !!t && (t === n || n.contains(t)); }), `${what}: not covered or clipped`).toBe(true);
}
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test.describe('NH-376 step B leaving and rehire on the record page (1280 and 390)', () => {
  test.use({ actionTimeout: 15_000 });

  test('AC-B1 Buttons by status: in the record header on every tab, Active has Record notice only, On notice has Change notice and Withdraw notice only, Left has Rehire only; New, Withdrawn, the HR user\'s own record and a paused company have none', async ({ page, signIn, cognito, modules, rec, pause, hr }) => {
    screen();
    test.setTimeout(240_000);
    put(rec!, person('p-act'));
    put(rec!, onNotice('p-ntc'));
    put(rec!, left('p-left'));
    put(rec!, person('p-new', { status: 'NEW', start_date: '2027-01-04' }, { start_date: '2027-01-04' }));
    put(rec!, person('p-wd', { status: 'WITHDRAWN' }));
    put(rec!, person('p-own', { work_email: hr.email.toUpperCase(), first_name: 'Jane', last_name: 'Smith', preferred_name: null }));
    put(rec!, onNotice('p-own2'));
    rec!.records.get('p-own2')!['person'].work_email = hr.email;
    await open(page, signIn, cognito, modules, hr, '/hr/people/p-act');
    const want: [string, string[]][] = [['p-act', ['Record notice']], ['p-ntc', ['Change notice', 'Withdraw notice']], ['p-left', ['Rehire']]];
    for (const [id, names] of want) {
      for (const t of ['', 'personal', 'job', 'documents']) {
        await go(page, `/hr/people/${id}${t ? `?tab=${t}` : ''}`);
        for (const n of names) await expect(action(page, n), `${id} ${t || 'overview'}: ${n} in the record header`).toBeVisible();
        await expect(header(page).getByRole('button', { name: ACTIONS }), `${id} ${t || 'overview'}: exactly ${names.join(' and ')}`).toHaveCount(names.length);
        await expect(actionsOnPage(page), `${id} ${t || 'overview'}: none of them anywhere else on the page`).toHaveCount(names.length);
      }
    }
    for (const id of ['p-new', 'p-wd', 'p-own', 'p-own2']) {
      await go(page, `/hr/people/${id}`);
      await expect(header(page), `${id}: the header is drawn`).toBeVisible();
      await page.waitForTimeout(300);
      await expect(actionsOnPage(page), `${id}: no leaving or rehire button`).toHaveCount(0);
      await expect(page.getByRole('button', { name: ACTIONS }), `${id}: none at all`).toHaveCount(0);
    }
    // A paused company: none, on any status.
    pause!.answers.A.paused = true;
    for (const id of ['p-act', 'p-ntc', 'p-left']) {
      await go(page, `/hr/people/${id}`);
      await expect(page.locator('pp-banner').first(), 'the paused notice shows').toBeVisible();
      await expect(header(page)).toBeVisible();
      await page.waitForTimeout(300);
      await expect(page.getByRole('button', { name: ACTIONS }), `${id} paused: no leaving or rehire button`).toHaveCount(0);
    }
  });

  test('AC-B2 Record notice: the drawer "Record notice for {name}" offers the five reasons in order and a Last working day picker; W-376.4 names the last day and the day after (month and year ends too); Cancel and Esc send nothing; Save notice sends exactly expected_version, reason code and last_day once with the ID token; after 200 the pill reads On notice and the header "Last day {date} · {reason}"', async ({ page, signIn, cognito, modules, rec, leave, hr }) => {
    screen();
    test.setTimeout(300_000);
    put(rec!, person('p-rn'));
    REASONS.forEach((_r, i) => put(rec!, person(`p-r${i}`)));
    await open(page, signIn, cognito, modules, hr, '/hr/people/p-rn');
    // Open, look, and close without sending.
    for (const how of ['Cancel', 'Escape'] as const) {
      await action(page, 'Record notice').click();
      const d = noticeDrawer(page, 'Record');
      await expect(d, 'the drawer opens with its heading').toBeVisible();
      const reasons = (await field(d, 'Reason for leaving').locator('option:not([disabled])').allInnerTexts()).map(clean);
      expect(reasons, 'W-376.2: the five reasons in order').toEqual(REASONS.map(([, w]) => w));
      await expect(field(d, 'Last working day'), 'the Last working day picker').toBeVisible();
      await fillNotice(d, 'Resignation', '31 Jan 2027');
      await expect(d.getByText(W4('31 Jan 2027', '1 Feb 2027'), { exact: true }), 'W-376.4 with the day after').toBeVisible();
      await typeDate(field(d, 'Last working day'), '28 Feb 2027');
      await expect(d.getByText(W4('28 Feb 2027', '1 Mar 2027'), { exact: true }), 'W-376.4 at a month end').toBeVisible();
      await typeDate(field(d, 'Last working day'), '31 Dec 2026');
      await expect(d.getByText(W4('31 Dec 2026', '1 Jan 2027'), { exact: true }), 'W-376.4 at a year end').toBeVisible();
      if (how === 'Cancel') await cancelIn(d).click(); else await page.keyboard.press('Escape');
      await expect(d, `${how} closes it`).toHaveCount(0);
    }
    expect(leave!.calls.length, 'nothing sent').toBe(0);
    // Save: one call, the exact body, one call even when pressed twice while it waits.
    await action(page, 'Record notice').click();
    let d = noticeDrawer(page, 'Record');
    await fillNotice(d, 'Resignation', '31 Jan 2027');
    leave!.hold = true;
    await saveNotice(d).click();
    await saveNotice(d).click({ force: true, timeout: 2_000 }).catch(() => undefined);
    await page.waitForTimeout(400);
    leave!.hold = false; leave!.release();
    await expect(d, '200 closes the drawer').toHaveCount(0);
    expect(leave!.of('notice', 'p-rn').map((c) => c.body), 'one POST with exactly the three keys').toEqual([{ expected_version: 4, reason: 'RESIGNATION', last_day: '2027-01-31' }]);
    expect(leave!.of('notice', 'p-rn')[0]!.auth, 'with the ID token').toMatch(/^Bearer eyJ/);
    expect(leave!.calls.map((c) => `${c.method} ${c.route}`), 'no other leaving call').toEqual(['POST notice']);
    await expect(header(page), 'the pill reads On notice').toContainText('On notice');
    await expect(header(page), 'the last-day fact with the reason').toContainText('Last day 31 Jan 2027 · Resignation');
    await expect(action(page, 'Change notice'), 'now Change notice').toBeVisible();
    await expect(action(page, 'Record notice'), 'and no Record notice').toHaveCount(0);
    // Every reason sends its own code and shows its own word.
    for (const [i, [code, word]] of REASONS.entries()) {
      await go(page, `/hr/people/p-r${i}`);
      await action(page, 'Record notice').click();
      d = noticeDrawer(page, 'Record');
      await fillNotice(d, word, '15 Mar 2027');
      await saveNotice(d).click();
      await expect(d).toHaveCount(0);
      expect(leave!.of('notice', `p-r${i}`).map((c) => c.body), `${word}: its code`).toEqual([{ expected_version: 4, reason: code, last_day: '2027-03-15' }]);
      await expect(header(page), `${word}: the header`).toContainText(`Last day 15 Mar 2027 · ${word}`);
    }
  });

  test('AC-B3 Change and withdraw: Change notice opens "Change notice for {name}" with the stored reason and last day, and Save notice sends the new values with the version; Withdraw notice shows W-376.7, Keep notice sends nothing, Withdraw notice sends exactly expected_version; after 200 the pill reads Active, the last-day fact is gone and Record notice is back', async ({ page, signIn, cognito, modules, rec, leave, hr }) => {
    screen();
    test.setTimeout(240_000);
    put(rec!, onNotice('p-cn', '2027-01-31', 'RETIREMENT'));
    await open(page, signIn, cognito, modules, hr, '/hr/people/p-cn');
    await expect(header(page), 'the stored notice in the header').toContainText('Last day 31 Jan 2027 · Retirement');
    await action(page, 'Change notice').click();
    const d = noticeDrawer(page, 'Change');
    await expect(d, 'the drawer opens with its heading').toBeVisible();
    expect(clean(await field(d, 'Reason for leaving').locator('option:checked').innerText()), 'the stored reason').toBe('Retirement');
    await expect(field(d, 'Last working day'), 'the stored last day').toHaveValue('31 Jan 2027');
    await expect(d.getByText(W4('31 Jan 2027', '1 Feb 2027'), { exact: true }), 'W-376.4 for the stored day').toBeVisible();
    await typeDate(field(d, 'Last working day'), '15 Feb 2027');
    await expect(d.getByText(W4('15 Feb 2027', '16 Feb 2027'), { exact: true }), 'W-376.4 follows the new day').toBeVisible();
    await field(d, 'Reason for leaving').selectOption({ label: 'Resignation' });
    await saveNotice(d).click();
    await expect(d).toHaveCount(0);
    expect(leave!.of('notice', 'p-cn').map((c) => c.body), 'the new values with the version').toEqual([{ expected_version: 4, reason: 'RESIGNATION', last_day: '2027-02-15' }]);
    await expect(header(page), 'the header follows').toContainText('Last day 15 Feb 2027 · Resignation');
    await expect(header(page)).toContainText('On notice');
    // Withdraw: Keep notice first, then Withdraw notice.
    await action(page, 'Withdraw notice').click();
    let w = withdrawDrawer(page, '15 Feb 2027');
    await expect(w, 'W-376.7 with the name and the last day').toBeVisible();
    await w.getByRole('button', { name: 'Keep notice', exact: true }).click();
    await expect(w, 'Keep notice closes it').toHaveCount(0);
    expect(leave!.of('withdraw').length, 'Keep notice sends nothing').toBe(0);
    await action(page, 'Withdraw notice').click();
    w = withdrawDrawer(page, '15 Feb 2027');
    await w.getByRole('button', { name: 'Withdraw notice', exact: true }).click();
    await expect(w, '200 closes it').toHaveCount(0);
    expect(leave!.of('withdraw', 'p-cn').map((c) => c.body), 'exactly the version read after the change').toEqual([{ expected_version: 5 }]);
    expect(leave!.of('withdraw', 'p-cn')[0]!.auth, 'with the ID token').toMatch(/^Bearer eyJ/);
    await expect(header(page), 'the pill reads Active').toContainText('Active');
    await expect(header(page), 'the last-day fact is gone').not.toContainText('Last day');
    await expect(action(page, 'Record notice'), 'Record notice is back').toBeVisible();
    await expect(header(page).getByRole('button', { name: ACTIONS })).toHaveCount(1);
  });

  test('AC-B4 Rehire: "Rehire {name}" starts empty with W-376.11 unticked, W-376.12, W-376.13 and W-376.14; Rehire stays disabled until "This is the same person" is ticked; it sends exactly D-376.13\'s shape (trimmed, blank job fields left out); after 200 the pill reads New employee and the header "Starts {date}"; waiting_for_documents shows W-376.16; LINE_AFTER_START shows W-376.17 and keeps the drawer', async ({ page, signIn, cognito, modules, rec, people, leave, hr }) => {
    screen();
    test.setTimeout(300_000);
    put(rec!, left('p-rh'));
    put(rec!, left('p-rh2'));
    put(rec!, left('p-rh3'));
    people!.people = [
      listPerson({ person_id: 'p-nomsa', first_name: 'Nomsa', last_name: 'Dube', job_title: 'Head of Kitchen' }),
      listPerson({ person_id: 'p-nomgone', first_name: 'Nomthandazo', last_name: 'Botha', job_title: 'Clerk', status: 'LEFT' }),
    ];
    leave!.names.set('p-nomsa', 'Nomsa Dube');
    await open(page, signIn, cognito, modules, hr, '/hr/people/p-rh');
    await action(page, 'Rehire').click();
    let d = rehireDrawer(page);
    await expect(d, 'the drawer opens with its heading').toBeVisible();
    await expect(sameBox(d), 'W-376.11, not ticked').not.toBeChecked();
    await expect(d.getByText(W12, { exact: true }), 'W-376.12').toBeVisible();
    await expect(d.getByText(W13, { exact: true }), 'W-376.13').toBeVisible();
    await expect(d.getByText(W14, { exact: true }), 'W-376.14').toBeVisible();
    for (const f of ['Job title', 'Department', 'Location', 'Work type']) await expect(field(d, f), `${f} starts empty: a new job (T-376B.4)`).toHaveValue('');
    await expect(d.getByRole('combobox', { name: 'Manager' }), 'Manager starts empty').toHaveValue('');
    await typeDate(field(d, 'Start date'), '1 Mar 2027');
    await field(d, 'Job title').fill('  Baker ');
    await field(d, 'Department').fill('Kitchen ');
    await chooseManager(page, d, 'Nom', /Nomsa Dube/);
    await field(d, 'Location').fill('Rosebank');
    await field(d, 'Work type').fill(' Permanent');
    await expect(rehireIn(d), 'not ticked: Rehire is disabled').toBeDisabled();
    await sameBox(d).check();
    await expect(rehireIn(d), 'ticked: Rehire is enabled').toBeEnabled();
    await sameBox(d).uncheck();
    await expect(rehireIn(d), 'unticked again: disabled again').toBeDisabled();
    await rehireIn(d).click({ force: true, timeout: 2_000 }).catch(() => undefined);
    expect(leave!.calls.length, 'a disabled Rehire sends nothing').toBe(0);
    await sameBox(d).check();
    await rehireIn(d).click();
    await expect(d, '200 closes the drawer').toHaveCount(0);
    expect(leave!.of('rehire', 'p-rh').map((c) => c.body), 'exactly D-376.13\'s shape').toEqual([{ expected_version: 4, start_date: '2027-03-01', same_person: true, job: { job_title: 'Baker', department: 'Kitchen', manager_id: 'p-nomsa', location: 'Rosebank', work_type: 'Permanent' } }]);
    expect(leave!.of('rehire', 'p-rh')[0]!.auth, 'with the ID token').toMatch(/^Bearer eyJ/);
    await expect(header(page), 'the pill reads New employee').toContainText('New employee');
    await expect(header(page), 'and the start').toContainText('Starts 1 Mar 2027');
    await expect(header(page), 'no Left fact any more').not.toContainText('Left 30 Nov 2026');
    await expect(page.getByText(W16, { exact: true }), 'no W-376.16 when the answer does not ask for it').toHaveCount(0);
    await expect(page.getByRole('button', { name: ACTIONS }), 'a New employee has none of the buttons').toHaveCount(0);
    // Only a job title: the blank job fields are left out; waiting_for_documents shows W-376.16.
    leave!.waiting = true;
    await go(page, '/hr/people/p-rh2');
    await action(page, 'Rehire').click();
    d = rehireDrawer(page);
    await typeDate(field(d, 'Start date'), '4 Jan 2027');
    await field(d, 'Job title').fill('Driver');
    await sameBox(d).check();
    await rehireIn(d).click();
    await expect(d).toHaveCount(0);
    expect(leave!.of('rehire', 'p-rh2').map((c) => c.body), 'only the job title in job').toEqual([{ expected_version: 4, start_date: '2027-01-04', same_person: true, job: { job_title: 'Driver' } }]);
    await expect(page.getByText(W16, { exact: true }), 'W-376.16').toBeVisible();
    await expect(header(page)).toContainText('Starts 4 Jan 2027');
    // LINE_AFTER_START keeps the drawer and says the date.
    leave!.waiting = false;
    await go(page, '/hr/people/p-rh3');
    await action(page, 'Rehire').click();
    d = rehireDrawer(page);
    await typeDate(field(d, 'Start date'), '1 Mar 2027');
    await field(d, 'Job title').fill('Baker');
    await sameBox(d).check();
    leave!.next.rehire.push({ status: 409, body: { error: 'LINE_AFTER_START', effective_from: '2027-04-01' } });
    await rehireIn(d).click();
    await expect(d.getByText(W17('1 Apr 2027'), { exact: true }), 'W-376.17 with the date').toBeVisible();
    await expect(d, 'the drawer stays open').toBeVisible();
    await expect(field(d, 'Job title'), 'with what was typed').toHaveValue('Baker');
    await typeDate(field(d, 'Start date'), '5 Apr 2027');
    await rehireIn(d).click();
    await expect(d).toHaveCount(0);
    expect(leave!.of('rehire', 'p-rh3').at(-1)!.body.start_date, 'the second try sends the new date').toBe('2027-04-05');
  });

  test('AC-B5 Errors: TOO_FAR, BEFORE_START (with the start date) and NEEDS_OWNER under Last working day; START_BEFORE_LEFT (with the last day), TOO_FAR and NEEDS_OWNER under Start date; MANAGER_* under Manager; OWN_RECORD W-376.10; anything else the failure line; each keeps the drawer and what was typed; CHANGED says so and reads the record again, and the next save carries the new version; WRONG_STATUS reads again and shows the record as it now is', async ({ page, signIn, cognito, modules, rec, people, leave, hr }) => {
    screen();
    test.setTimeout(300_000);
    put(rec!, person('p-er'));
    put(rec!, left('p-erl'));
    people!.people = [listPerson({ person_id: 'p-nomsa', first_name: 'Nomsa', last_name: 'Dube', job_title: 'Head of Kitchen' })];
    await open(page, signIn, cognito, modules, hr, '/hr/people/p-er');
    await action(page, 'Record notice').click();
    let d = noticeDrawer(page, 'Record');
    await fillNotice(d, 'Dismissal', '20 Jan 2027');
    const notice: [number, unknown, string, string | null][] = [
      [400, { error: 'TOO_FAR' }, W9.TOO_FAR, 'Last working day'],
      [400, { error: 'BEFORE_START' }, W9.BEFORE_START('1 Mar 2025'), 'Last working day'],
      [403, { error: 'NEEDS_OWNER' }, W9.NEEDS_OWNER, 'Last working day'],
      [403, { error: 'OWN_RECORD' }, W10, null],
      [500, { error: 'Something went wrong' }, FAILED, null],
      [403, { error: 'Only HR can change a record' }, FAILED, null],
    ];
    for (const [status, body, words, under] of notice) {
      leave!.next.notice.push({ status, body });
      await saveNotice(d).click();
      const where = under ? fieldBox(d, under) : d;
      await expect(where.getByText(words, { exact: true }), `${(body as any).error}: its words${under ? ` under ${under}` : ''}`).toBeVisible();
      await expect(d, `${(body as any).error}: the drawer stays open`).toBeVisible();
      await expect(field(d, 'Last working day'), `${(body as any).error}: what was typed stays`).toHaveValue('20 Jan 2027');
      expect(clean(await field(d, 'Reason for leaving').locator('option:checked').innerText())).toBe('Dismissal');
    }
    // CHANGED: the words, one re-read, and the next save carries the version read again.
    const a = rec!.records.get('p-er')!; a['person'].version = 9;
    leave!.next.notice.push({ status: 409, body: { error: 'CHANGED' } });
    const reads = rec!.reads('p-er').length;
    await saveNotice(d).click();
    await expect(page.getByText(CHANGED, { exact: true }).first(), 'CHANGED: its words').toBeVisible();
    await expect.poll(() => rec!.reads('p-er').length - reads, { message: 'CHANGED reads the record again' }).toBe(1);
    if (await d.count()) await page.keyboard.press('Escape');
    await expect(d).toHaveCount(0);
    await action(page, 'Record notice').click();
    d = noticeDrawer(page, 'Record');
    await fillNotice(d, 'Dismissal', '20 Jan 2027');
    await saveNotice(d).click();
    await expect(d).toHaveCount(0);
    expect(leave!.of('notice', 'p-er').at(-1)!.body.expected_version, 'the next save carries the version read again').toBe(9);
    // WRONG_STATUS: someone else's change made the person Left; the page reads again and shows it.
    put(rec!, person('p-ws'));
    await go(page, '/hr/people/p-ws');
    await action(page, 'Record notice').click();
    d = noticeDrawer(page, 'Record');
    await fillNotice(d, 'Resignation', '31 Jan 2027');
    put(rec!, left('p-ws'));
    leave!.next.notice.push({ status: 409, body: { error: 'WRONG_STATUS', status: 'LEFT' } });
    await saveNotice(d).click();
    await expect(header(page), 'WRONG_STATUS: the record as it now is').toContainText('Left 30 Nov 2026');
    await expect(d, 'and the notice drawer is gone').toHaveCount(0);
    await expect(action(page, 'Rehire'), 'Rehire is offered').toBeVisible();
    await expect(action(page, 'Record notice')).toHaveCount(0);
    // The withdraw drawer (D-376.22 covers it too): a failure keeps it open with the failure line; CHANGED says so, reads again once, and the person is still On notice.
    put(rec!, onNotice('p-ew'));
    await go(page, '/hr/people/p-ew');
    await action(page, 'Withdraw notice').click();
    d = withdrawDrawer(page, '31 Jan 2027');
    const withdrawIn = () => d.getByRole('button', { name: 'Withdraw notice', exact: true });
    leave!.next.withdraw.push({ status: 500, body: { error: 'Something went wrong' } });
    await withdrawIn().click();
    await expect(d.getByText(FAILED, { exact: true }), 'withdraw failure: the failure line in the drawer').toBeVisible();
    await expect(d, 'withdraw failure: the drawer stays open').toBeVisible();
    rec!.records.get('p-ew')!['person'].version = 7;
    leave!.next.withdraw.push({ status: 409, body: { error: 'CHANGED' } });
    const wReads = rec!.reads('p-ew').length;
    await withdrawIn().click();
    await expect(page.getByText(CHANGED, { exact: true }).first(), 'withdraw CHANGED: its words').toBeVisible();
    await expect.poll(() => rec!.reads('p-ew').length - wReads, { message: 'withdraw CHANGED reads the record again once' }).toBe(1);
    await expect(header(page), 'withdraw CHANGED: still On notice').toContainText('On notice');
    if (await d.count()) await page.keyboard.press('Escape');
    await expect(d).toHaveCount(0);
    await page.waitForLoadState('networkidle');
    expect(rec!.reads('p-ew').length - wReads, 'withdraw CHANGED reads the record again exactly once').toBe(1);
    await action(page, 'Withdraw notice').click();
    await withdrawIn().click();
    await expect(d, 'a real withdraw closes it').toHaveCount(0);
    expect(leave!.of('withdraw', 'p-ew').map((c) => c.body.expected_version), 'one call per press, the last with the version read again').toEqual([4, 4, 7]);
    // The rehire drawer.
    await go(page, '/hr/people/p-erl');
    await action(page, 'Rehire').click();
    d = rehireDrawer(page);
    await typeDate(field(d, 'Start date'), '1 Mar 2027');
    await field(d, 'Job title').fill('Baker');
    await chooseManager(page, d, 'Nomsa', /Nomsa Dube/);
    await sameBox(d).check();
    const rehire: [number, unknown, string, string | null][] = [
      [400, { error: 'START_BEFORE_LEFT' }, W9.START_BEFORE_LEFT('30 Nov 2026'), 'Start date'],
      [400, { error: 'TOO_FAR' }, W9.TOO_FAR, 'Start date'],
      [403, { error: 'NEEDS_OWNER' }, W9.NEEDS_OWNER, 'Start date'],
      [400, { error: 'MANAGER_NOT_FOUND' }, MANAGER.MANAGER_NOT_FOUND, 'Manager'],
      [400, { error: 'MANAGER_NOT_ACTIVE' }, MANAGER.MANAGER_NOT_ACTIVE, 'Manager'],
      [400, { error: 'MANAGER_LOOP' }, MANAGER.MANAGER_LOOP, 'Manager'],
      [403, { error: 'OWN_RECORD' }, W10, null],
      [500, { error: 'Something went wrong' }, FAILED, null],
    ];
    for (const [status, body, words, under] of rehire) {
      leave!.next.rehire.push({ status, body });
      await rehireIn(d).click();
      const where = under ? d.locator('pp-field').filter({ hasText: under === 'Manager' ? /^\s*Manager/ : /^\s*Start date/ }) : d;
      await expect(where.getByText(words, { exact: true }).first(), `${(body as any).error}: its words${under ? ` under ${under}` : ''}`).toBeVisible();
      await expect(d, `${(body as any).error}: the drawer stays open`).toBeVisible();
      await expect(field(d, 'Job title'), `${(body as any).error}: what was typed stays`).toHaveValue('Baker');
      await expect(field(d, 'Start date')).toHaveValue('1 Mar 2027');
      await expect(sameBox(d)).toBeChecked();
    }
    expect(leave!.of('rehire', 'p-erl').length, 'one call per press').toBe(rehire.length);
  });

  test('AC-B6 Left record: the header says "Left {last working day}", there is no Edit and no Change job (as today), and Rehire is offered', async ({ page, signIn, cognito, modules, rec, hr }) => {
    screen();
    put(rec!, left('p-lf', '2026-11-30'));
    await open(page, signIn, cognito, modules, hr, '/hr/people/p-lf');
    await expect(header(page), 'W-376.8: Left with the date').toContainText('Left 30 Nov 2026');
    await expect(header(page)).not.toContainText('Last day');
    await expect(action(page, 'Rehire')).toBeVisible();
    await go(page, '/hr/people/p-lf?tab=personal');
    await expect(main(page).getByRole('heading', { name: 'Contact', exact: true })).toBeVisible();
    await expect(main(page).getByRole('button', { name: /^Edit\b/ }), 'no Edit').toHaveCount(0);
    await expect(action(page, 'Rehire')).toBeVisible();
    await go(page, '/hr/people/p-lf?tab=job');
    await expect(main(page).getByRole('heading', { name: 'Job history', exact: true })).toBeVisible();
    await expect(main(page).getByRole('button', { name: 'Change job', exact: true }), 'no Change job').toHaveCount(0);
    await expect(action(page, 'Rehire')).toBeVisible();
  });

  test('AC-B7 Recent changes: the four new history fields show on Overview as "Status", "Last working day", "Reason for leaving" and "Start date" changed by the person who did it', async ({ page, signIn, cognito, modules, rec, hr }) => {
    screen();
    put(rec!, person('p-rc', {}, {}, { recent_changes: [
      { field: 'status', at: '2026-12-09T08:14:00Z', by: 'Naledi Sithole' },
      { field: 'last_day', at: '2026-12-09T08:14:00Z', by: 'Naledi Sithole' },
      { field: 'leave_reason', at: '2026-12-09T08:14:00Z', by: 'Naledi Sithole' },
      { field: 'start_date', at: '2026-12-08T07:00:00Z', by: 'Sipho Ndlovu' },
    ] }));
    await open(page, signIn, cognito, modules, hr, '/hr/people/p-rc');
    const box = main(page).locator('pp-card').filter({ has: page.getByRole('heading', { name: 'Recent changes', exact: true }) });
    await expect(box).toBeVisible();
    const items = (await box.locator('li').allInnerTexts()).map(clean);
    expect(items, 'W-376.15: each line with its label, in the order the server sends').toEqual([
      `9 Dec 2026, 10:14 · ${W15.status} changed by Naledi Sithole`,
      `9 Dec 2026, 10:14 · ${W15.last_day} changed by Naledi Sithole`,
      `9 Dec 2026, 10:14 · ${W15.leave_reason} changed by Naledi Sithole`,
      `8 Dec 2026, 09:00 · ${W15.start_date} changed by Sipho Ndlovu`,
    ]);
  });

  test('AC-B8 Phone: at 390 the header buttons, every drawer heading, field and button are on the screen, not under the top bar and not covered; the drawers scroll to every field; nothing scrolls sideways', async ({ page, signIn, cognito, modules, rec, leave, hr }, testInfo) => {
    screen();
    test.skip(testInfo.project.name !== 'phone-390', 'The phone criterion runs at 390 only.');
    test.setTimeout(240_000);
    put(rec!, person('p-ph'));
    put(rec!, onNotice('p-phn'));
    put(rec!, left('p-phl'));
    await open(page, signIn, cognito, modules, hr, '/hr/people/p-ph');
    await inReach(page, action(page, 'Record notice'), 'Record notice');
    expect(await sideways(page), 'nothing scrolls sideways').toBeLessThanOrEqual(0);
    await action(page, 'Record notice').click();
    let d = noticeDrawer(page, 'Record');
    await expect(d).toBeVisible();
    await fillNotice(d, 'Resignation', '31 Jan 2027');
    await inReach(page, d.getByRole('heading', { name: `Record notice for ${NAME}`, exact: true }), 'Record notice heading');
    for (const f of ['Reason for leaving', 'Last working day']) await inReach(page, field(d, f), f);
    await inReach(page, d.getByText(W4('31 Jan 2027', '1 Feb 2027'), { exact: true }), 'W-376.4');
    await inReach(page, saveNotice(d), 'Save notice');
    await inReach(page, cancelIn(d), 'Cancel');
    expect(await sideways(page), 'drawer open: nothing scrolls sideways').toBeLessThanOrEqual(0);
    await page.keyboard.press('Escape');
    await go(page, '/hr/people/p-phn');
    for (const n of ['Change notice', 'Withdraw notice']) await inReach(page, action(page, n), n);
    await action(page, 'Change notice').click();
    d = noticeDrawer(page, 'Change');
    await inReach(page, d.getByRole('heading', { name: `Change notice for ${NAME}`, exact: true }), 'Change notice heading');
    for (const f of ['Reason for leaving', 'Last working day']) await inReach(page, field(d, f), f);
    await inReach(page, saveNotice(d), 'Save notice');
    await page.keyboard.press('Escape');
    await action(page, 'Withdraw notice').click();
    const w = withdrawDrawer(page, '31 Jan 2027');
    await inReach(page, w.getByText(W7(NAME, '31 Jan 2027'), { exact: true }), 'W-376.7');
    await inReach(page, w.getByRole('button', { name: 'Withdraw notice', exact: true }), 'Withdraw notice in the drawer');
    await inReach(page, w.getByRole('button', { name: 'Keep notice', exact: true }), 'Keep notice');
    await page.keyboard.press('Escape');
    await go(page, '/hr/people/p-phl');
    await inReach(page, action(page, 'Rehire'), 'Rehire');
    await action(page, 'Rehire').click();
    d = rehireDrawer(page);
    await expect(d).toBeVisible();
    await inReach(page, d.getByRole('heading', { name: `Rehire ${NAME}`, exact: true }), 'Rehire heading');
    await inReach(page, sameBox(d), W11);
    for (const f of ['Start date', 'Job title', 'Department', 'Location', 'Work type']) await inReach(page, field(d, f), f);
    await inReach(page, d.getByRole('combobox', { name: 'Manager' }), 'Manager');
    for (const t of [W12, W13, W14]) await inReach(page, d.getByText(t, { exact: true }), t);
    await inReach(page, rehireIn(d), 'Rehire in the drawer');
    await inReach(page, cancelIn(d), 'Cancel');
    expect(await sideways(page), 'rehire drawer open: nothing scrolls sideways').toBeLessThanOrEqual(0);
    expect(leave!.calls.length, 'nothing sent').toBe(0);
  });

  test('AC-B9 Design system and access: the drawers are built from pp-drawer, pp-drawer-footer, pp-field, pp-select, pp-date-picker, pp-checkbox and pp-autocomplete; the page code has no styles of its own; verify:design passes; axe finds nothing serious or critical with each drawer open; an employee opening a record is sent where hrGuard sends them with no call', async ({ page, signIn, cognito, modules, rec, leave, hr, employee }, testInfo) => {
    screen();
    test.setTimeout(240_000);
    if (testInfo.project.name === 'desktop-1280') {
      const app = join(REPO, 'pepla-web', 'src', 'app');
      const hrDir = join(app, 'features', 'hr');
      const files = readdirSync(hrDir, { recursive: true }).map(String).filter((f) => f.endsWith('.ts') && !f.endsWith('.spec.ts'));
      const mine = files.filter((f) => /Record notice|Withdraw notice|Rehire/.test(readFileSync(join(hrDir, f), 'utf8')));
      expect(mine.length, 'the leaving screens live under features/hr').toBeGreaterThan(0);
      for (const f of mine) expect.soft(readFileSync(join(hrDir, f), 'utf8'), `${f}: no styles of its own`).not.toMatch(/\bstyles\s*:|styleUrls?\s*:|\sstyle="|\[style[.\]]|\[ngStyle\]/);
      const v = spawnSync(process.execPath, [join(REPO, 'pepla-web', 'scripts', 'verify-design.mjs')], { cwd: join(REPO, 'pepla-web'), encoding: 'utf8', timeout: 120_000 });
      expect(v.status, `verify:design passes (${(v.stdout + v.stderr).slice(-500)})`).toBe(0);
    }
    put(rec!, person('p-ds'));
    put(rec!, onNotice('p-dsn'));
    put(rec!, left('p-dsl'));
    await open(page, signIn, cognito, modules, hr, '/hr/people/p-ds');
    const axe = async (what: string) => {
      // Let the drawer's opening motion end first: mid-fade colours are not the page's colours.
      await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
      const results = await new AxeBuilder({ page }).analyze();
      expect(results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.impact}: ${v.id} :: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`), `axe: ${what}`).toEqual([]);
    };
    /** pp-drawer draws its dialog as div.pp-drawer[role=dialog] in the overlay layer. */
    const isDrawer = (d: Locator, what: string) => expect(d, what).toHaveClass(/(^|\s)pp-drawer(\s|$)/);
    await action(page, 'Record notice').click();
    let d = noticeDrawer(page, 'Record');
    await expect(d).toBeVisible();
    await isDrawer(d, 'a pp-drawer');
    await expect(d.locator('pp-drawer-footer'), 'with a pp-drawer-footer').toHaveCount(1);
    await expect(fieldBox(d, 'Reason for leaving').locator('pp-select'), 'Reason for leaving is a pp-select in a pp-field').toHaveCount(1);
    await expect(fieldBox(d, 'Last working day').locator('pp-date-picker'), 'Last working day is a pp-date-picker in a pp-field').toHaveCount(1);
    await fillNotice(d, 'Resignation', '31 Jan 2027');
    await axe('Record notice open');
    await page.keyboard.press('Escape');
    await expect(d).toHaveCount(0);
    await go(page, '/hr/people/p-dsn');
    await action(page, 'Withdraw notice').click();
    const w = withdrawDrawer(page, '31 Jan 2027');
    await expect(w).toBeVisible();
    await isDrawer(w, 'Withdraw is a pp-drawer too');
    await expect(w.locator('pp-drawer-footer'), 'with a pp-drawer-footer').toHaveCount(1);
    await axe('Withdraw notice open');
    await page.keyboard.press('Escape');
    await go(page, '/hr/people/p-dsl');
    await action(page, 'Rehire').click();
    d = rehireDrawer(page);
    await expect(d).toBeVisible();
    await isDrawer(d, 'a pp-drawer');
    await expect(d.locator('pp-drawer-footer'), 'with a pp-drawer-footer').toHaveCount(1);
    await expect(d.locator('pp-checkbox').filter({ hasText: W11 }), 'W-376.11 is a pp-checkbox').toHaveCount(1);
    await expect(fieldBox(d, 'Start date').locator('pp-date-picker'), 'Start date is a pp-date-picker').toHaveCount(1);
    await expect(d.locator('pp-field').filter({ hasText: /^\s*Manager/ }).locator('pp-autocomplete'), 'Manager is the pp-autocomplete picker').toHaveCount(1);
    await axe('Rehire open');
    await page.keyboard.press('Escape');
    expect(leave!.calls.length, 'nothing sent').toBe(0);
    // An employee.
    await forgetSignIn(page);
    await signInAs(page, signIn, cognito, modules, employee, /\/start$/);
    const before = rec!.calls.length + leave!.calls.length;
    await page.goto('/hr/people/p-ds');
    await expect(page, 'an employee is sent where hrGuard sends them').toHaveURL(/\/start$/);
    await page.waitForTimeout(400);
    expect(rec!.calls.length + leave!.calls.length, 'and no call is made').toBe(before);
  });
});
