import AxeBuilder from '@axe-core/playwright';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { REPO } from './support/infra-harness';
import { ON_DEV, avatarButton, expect, test as base, type Login } from './support/fixtures';
import type { CognitoFake, FakeAccount } from './support/cognito-fake';
import { ModulesFake } from './support/mod-02/modules-fake';
import { PeopleFake, many } from './support/nh-369/people-fake';
import { DocumentsFake } from './support/documents-fake';
import { PauseFake, W as PAUSED_WORDS } from './support/nh-395-page/world';
import { signedInTitle } from './support/nh-388/titles';
import { forgetSignIn } from './support/sign-in-again';
import { KEYS, UploadFake, type Problem } from './support/nh-375-page/upload-fake';

/**
 * NH-375 step B (ER-11) the Upload staff page /hr/people/upload and its two buttons on People (spec onboarding-cards/specs/NH-375.md,
 * AC-B1 to AC-B7; decisions D-375.3, D-375.4, D-375.5, D-375.16, D-375.19, D-375.20; words W-375.0 to W-375.23 and W-375.T in section 5,
 * taken under rule 7a and tested as written). Choices the spec left open are T-375B.1 to T-375B.10 in cards/nh-375-page.md.
 * Every test opens the app at 1280 and 390 against stand-ins: the NH-369 people stand-in (the People page), the NH-395 "my company"
 * stand-in (paused or not) and this card's stand-in for step A's three routes (support/nh-375-page/upload-fake.ts). The server is step A
 * (nh-375.spec.ts; its dev test AC-A14 proved the routes, the queue and company B on pepla-dev). No dev test in step B (item 9).
 * All names, emails and numbers in the files below are invented test data. Nothing here calls AWS, Bedrock or any paid AI.
 */
type Fixtures = { people: PeopleFake | null; modules: ModulesFake | null; docs: DocumentsFake | null; pause: PauseFake | null; up: UploadFake | null };
const test = base.extend<Fixtures>({
  people: [async ({ context }, use) => { if (ON_DEV) return use(null); const f = new PeopleFake(); await f.install(context); await use(f); }, { auto: true }],
  modules: [async ({ context, cognito }, use) => { if (ON_DEV) return use(null); const f = new ModulesFake((e) => cognito!.subOf(e)); await f.install(context); await use(f); }, { auto: true }],
  docs: [async ({ context, baseURL }, use) => { if (ON_DEV) return use(null); const f = new DocumentsFake(new URL(baseURL!).origin); await f.install(context); await use(f); }, { auto: true }],
  // "My company": not paused unless a test says so.
  pause: [async ({ page, cognito }, use) => { if (ON_DEV) return use(null); const f = new PauseFake((e) => cognito!.subOf(e)); f.answers.A.paused = false; f.answers.B.paused = false; await f.install(page); await use(f); }, { auto: true }],
  up: [async ({ context, cognito }, use) => { if (ON_DEV) return use(null); const f = new UploadFake((e) => cognito!.subOf(e)); await f.install(context); await use(f); }, { auto: true }],
});
const screen = () => test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the stand-ins.');
const phone = (page: Page) => (page.viewportSize()?.width ?? 1280) < 768;
const main = (page: Page) => page.locator('main');
const clean = (s: string) => s.replace(/\s+/g, ' ').trim();
const UPLOAD = '/hr/people/upload';
const PEOPLE = '/hr/people';

// ---- Words (spec section 5; W-375.x "to confirm" under rule 7a, tested as written)
const W0 = 'Upload staff';
const W2 = 'Add the people who already work here from one file. Every row is checked before anything is saved.';
const W3 = ['Save your sheet as a CSV file.', 'One person per row, up to 1,000 rows.', 'ID, tax and bank numbers are not uploaded. Each person adds them later with proof.', 'Nobody gets an email.'];
const W4 = 'Download the template';
const W5 = 'Staff file';
const W6 = 'Choose a CSV file of 1 MB or less.';
const W7 = 'This file has more than 1,000 people. Split it into smaller files.';
const W8 = (names: string) => `These columns were not read: ${names}.`;
const W9 = 'ID, tax, bank and pay details are never uploaded.';
const W10 = (k: number) => (k === 1 ? '1 row needs fixing.' : `${k} rows need fixing.`);
const W11 = 'Rows to fix';
const W12: Record<string, string> = {
  REQUIRED: 'This is required', TOO_LONG: 'This is too long', EMAIL_FORMAT: 'Check the email address', PHONE_FORMAT: 'Use numbers and spaces only, like 081 234 5678.',
  DATE_FORMAT: 'Use a date like 2025-03-01', START_FUTURE: 'This date is in the future. Use Add a person for someone who has not started yet.', START_TOO_OLD: 'Check the year',
  EMERGENCY_INCOMPLETE: "Add the emergency contact's name and phone", STAFF_NUMBER_FORMAT: 'Use letters, numbers, spaces, dots, slashes or dashes',
  EMAIL_IN_PEOPLE: 'This person is already in People', EMAIL_LEFT: 'This person left. Use Rehire on their record.', EMAIL_IN_ONBOARDING: 'This person is already being onboarded',
  EMAIL_TWICE: 'This email is on more than one row', MANAGER_SELF: 'A person cannot be their own manager', MANAGER_LEFT: 'This manager has left',
  MANAGER_UNKNOWN: 'No one in the file or in People has this email', MANAGER_LOOP: 'These managers report to each other',
  STAFF_NUMBER_TAKEN: 'This staff number is already used in People', STAFF_NUMBER_TWICE: 'This staff number is on more than one row',
};
const W12_FILE: Record<string, string> = { NO_ROWS: 'The file has no people in it.', TOO_MANY_PEOPLE: 'This would take People past 5,000 people.', TOO_MANY_ROWS: W7 };
/** "The file needs a {column} column." (T-375B.6: "a" or "an" before the column word is accepted.) */
const W12_COLUMN = (col: string) => new RegExp(`The file needs an? ${col} column\\.`);
const W13 = 'Fix these rows in your file, then choose it again. Nothing has been saved.';
const W14 = (n: number) => (n === 1 ? '1 person is ready to add.' : `${n} people are ready to add.`);
const W15 = (n: number) => (n === 1 ? 'Add 1 person' : `Add ${n} people`);
const W16 = 'They are added as Active. Nobody gets an email.';
/** T-375B.4: "..." as written, or the one-character ellipsis. */
const W17 = (saved: number, total: number) => new RegExp(`Adding people(\\.\\.\\.|…) ${saved} of ${total}`);
const W18 = (n: number) => `${n} people added.`;
const W19 = (saved: number, total: number, rows: string) => `${saved} of ${total} people added. These rows could not be saved: ${rows}.`;
const W20 = (saved: number, total: number) => `${saved} of ${total} people added. The rest could not be saved. Check People before you upload again.`;
const W21 = 'Another upload is still running. Wait for it to finish.';
const W22_CHECK = 'The file could not be checked. Try again.';
const W22_ADD = 'The people could not be added. Try again.';
const W23 = 'Go to People';
/** W-375.T: the 17 column headers of D-375.4, in order (the template, and the words of the Column cell). */
const HEADERS = [
  'First name', 'Last name', 'Preferred name', 'Email', 'Job title', 'Department', 'Manager email', 'Location', 'Work type', 'Start date', 'Phone',
  'Personal email', 'Address', 'Emergency contact name', 'Emergency contact relationship', 'Emergency contact phone', 'Staff number',
];
const COLUMN_WORD: Record<string, string> = Object.fromEntries(KEYS.map((k, i) => [k, HEADERS[i]!]));

// ---- The page's parts
const heading = (page: Page) => main(page).getByRole('heading', { level: 1, name: W0, exact: true });
const fileInput = (page: Page) => main(page).locator('pp-file-upload input[type="file"]');
const addButton = (page: Page) => main(page).getByRole('button', { name: /^Add \d[\d,]* (people|person)$/ });
const problemsTable = (page: Page) => main(page).locator('table').filter({ has: page.locator('caption', { hasText: W11 }) });
const previewTable = (page: Page) => main(page).locator('table').filter({ has: page.getByRole('columnheader', { name: 'Email', exact: true }) });
const tryAgain = (page: Page) => main(page).getByRole('button', { name: 'Try again', exact: true });
const progressBar = (page: Page) => main(page).locator('pp-progress-bar');
const exportButton = (page: Page) => main(page).getByRole('button', { name: 'Export', exact: true });
const uploadEntry = (scope: Locator) => scope.getByRole('link', { name: W0, exact: true }).or(scope.getByRole('button', { name: W0, exact: true }));

// ---- Files (invented test data)
type Person = Partial<Record<(typeof KEYS)[number], string>>;
const FIRST = ['Thandi', 'Sipho', 'Lerato', 'Pieter', 'Ayesha', 'Johan', 'Nomsa', 'Kagiso', 'Fatima', 'Bongani'];
const LAST = ['Mokoena', 'Dube', 'Naidoo', 'van Wyk', 'Khumalo', 'Botha', 'Dlamini', 'Sithole', 'Essop', 'Cele'];
/** n clean people (row 2 is the first), every value a string as the file has it. */
const staff = (n: number): Person[] => Array.from({ length: n }, (_x, i) => ({
  first_name: FIRST[i % 10]!, last_name: `${LAST[Math.floor(i / 10) % 10]!}${i >= 100 ? String(i) : ''}`, email: `upload.test.${i + 1}@kestrel-freight.co.za`,
  job_title: 'Driver', department: 'Transport', start_date: '01/03/2025',
}));
/** A CSV of these people under the template headers (or given ones). */
function csv(rows: Person[], opts: { headers?: string[]; keys?: readonly string[]; sep?: string; eol?: string; bom?: boolean } = {}): string {
  const keys = opts.keys ?? KEYS;
  const headers = opts.headers ?? keys.map((k) => COLUMN_WORD[k] ?? k);
  const sep = opts.sep ?? ',';
  const eol = opts.eol ?? '\r\n';
  const cell = (v: string | undefined) => (v === undefined ? '' : v.includes(sep) || /["\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  return (opts.bom ? '\ufeff' : '') + [headers.join(sep), ...rows.map((r) => keys.map((k) => cell((r as Record<string, string>)[k])).join(sep))].join(eol) + eol;
}
/** Each row sent, as { row, key: value } with blank values left out and values trimmed (T-375B.2: blanks may be sent as "" or left out). */
const sent = (rows: Array<Record<string, unknown>>) => rows.map((r) => Object.fromEntries(Object.entries(r).filter(([k, v]) => k === 'row' || String(v).trim() !== '').map(([k, v]) => [k, k === 'row' ? v : String(v).trim()])));
const expected = (people: Person[], firstRow = 2) => people.map((p, i) => ({ row: firstRow + i, ...Object.fromEntries(Object.entries(p).filter(([, v]) => v !== undefined && v.trim() !== '').map(([k, v]) => [k, v!.trim()])) }));

/** 10 Dec 2026, 10:00 in South Africa: the moment every test runs at (in the past, so the stand-in's tokens stay good). */
const AT = '2026-12-10T08:00:00Z';
const HR_B: FakeAccount & Login = { email: 'zodwa.mkhize@umoya-water.co.za', password: 'winter-protea-2026', givenName: 'Zodwa', familyName: 'Mkhize', groups: ['hr_staff'] };

async function signInAs(page: Page, signIn: any, cognito: CognitoFake | null, modules: ModulesFake | null, who: Login, lands: RegExp, company: 'A' | 'B' = 'A'): Promise<void> {
  if (cognito && cognito.subOf(who.email) === undefined) cognito.addAccount(who as unknown as FakeAccount);
  modules?.assign(who.email, company);
  await signIn.open();
  await signIn.signInAs(who);
  await expect(page).toHaveURL(lands, { timeout: 20_000 });
}
async function open(page: Page, signIn: any, cognito: CognitoFake | null, modules: ModulesFake | null, hr: Login, path = UPLOAD): Promise<void> {
  await signInAs(page, signIn, cognito, modules, hr, /\/hr$/);
  await page.clock.install({ time: new Date(AT) });
  await page.goto(path);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/\S/);
}
async function choose(page: Page, name: string, content: string | Buffer, mimeType = 'text/csv'): Promise<void> {
  await fileInput(page).setInputFiles({ name, mimeType, buffer: typeof content === 'string' ? Buffer.from(content, 'utf8') : content });
}
/** The visible text of the main area, spaces folded. */
const said = async (page: Page) => clean(await main(page).innerText());
/** Chooses a clean file of n people and waits for the ready answer. */
async function readyWith(page: Page, n: number): Promise<void> {
  await choose(page, 'staff.csv', csv(staff(n)));
  await expect(main(page).getByText(W14(n), { exact: true }), 'the ready summary').toBeVisible();
}
/** On the page, visible, inside the screen sideways, its middle not covered by anything (the top bar included), and below the top bar. */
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
  if (bar) expect(box.y, `${what}: not under the top bar`).toBeGreaterThanOrEqual(bar.y + bar.height - 1);
  expect(await el.evaluate((n) => { const r = n.getBoundingClientRect(); const t = document.elementFromPoint(r.left + Math.min(r.width / 2, 40), r.top + Math.min(r.height / 2, 12)); return !!t && (t === n || n.contains(t)); }), `${what}: not covered or clipped`).toBe(true);
}
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test.describe('NH-375 step B Upload staff page (1280 and 390)', () => {
  test.use({ actionTimeout: 15_000 });

  test('AC-B1 Buttons: Upload staff (default button) right after Export in the same row, and as the action of the empty "No one yet"; both open /hr/people/upload; both hidden while the company is paused; Add a person and Export stay where they were', async ({ page, signIn, cognito, modules, people, pause, up, hr }) => {
    screen();
    test.setTimeout(180_000);
    people!.people = many(3);
    await open(page, signIn, cognito, modules, hr, PEOPLE);
    await expect(main(page).locator('table tbody tr'), 'the list is drawn').toHaveCount(3);
    const btn = uploadEntry(main(page));
    await expect(btn, 'one Upload staff on a list with people').toHaveCount(1);
    await expect(btn).toBeVisible();
    await expect(btn, 'a default button, not primary').toHaveClass(/\bpp-button--default\b/);
    await expect(btn).not.toHaveClass(/\bpp-button--primary\b/);
    await expect(main(page).locator('pp-page-header').getByText(W0), 'not in the page header').toHaveCount(0);
    // Right after Export, in the same row: the next control after Export in that row is Upload staff.
    const order = await exportButton(page).evaluate((exp, word) => {
      const row = exp.parentElement!;
      const controls = [...row.querySelectorAll('a, button')].filter((n) => !!(n as HTMLElement).offsetParent || n === exp);
      const i = controls.indexOf(exp);
      return { next: clean(controls[i + 1]?.textContent ?? ''), sameRow: controls.some((n) => clean(n.textContent ?? '') === word) };
      function clean(s: string) { return s.replace(/\s+/g, ' ').trim(); }
    }, W0);
    expect(order.sameRow, 'Upload staff sits in the row that holds Export').toBe(true);
    expect(order.next, 'the next control after Export is Upload staff').toBe(W0);
    const e = (await exportButton(page).boundingBox())!;
    const u = (await btn.boundingBox())!;
    if (!phone(page) || Math.abs(u.y - e.y) < 4) {
      expect(Math.abs(u.y - e.y), 'on the same line as Export').toBeLessThan(4);
      expect(u.x, 'to the right of Export').toBeGreaterThan(e.x + e.width - 1);
    } else {
      expect(u.y, 'on a phone it may wrap below Export, never above').toBeGreaterThan(e.y);
    }
    // Nothing else moves (nh-369 AC-11 judges the rest).
    await expect(main(page).locator('pp-page-header').getByRole('link', { name: 'Add a person' }).or(main(page).locator('pp-page-header').getByRole('button', { name: 'Add a person' })), 'Add a person stays in the header').toHaveCount(1);
    await expect(exportButton(page), 'Export is on the page once').toHaveCount(1);
    expect(u.y, 'and both sit above the table').toBeLessThan((await main(page).locator('table').boundingBox())!.y);
    await btn.click();
    await expect(page, 'Upload staff opens /hr/people/upload').toHaveURL(/\/hr\/people\/upload$/);
    await expect(heading(page)).toBeVisible();
    // The empty company: "No one yet" gains the action.
    people!.people = [];
    await page.goto(PEOPLE);
    const empty = main(page).locator('pp-empty-state').filter({ hasText: 'No one yet' });
    await expect(empty, 'the empty company').toBeVisible();
    await expect(uploadEntry(empty), 'Upload staff is the empty state\'s action').toHaveCount(1);
    await expect(uploadEntry(main(page)), 'and the row button is still there').toHaveCount(2);
    await uploadEntry(empty).click();
    await expect(page, 'the empty state\'s Upload staff opens /hr/people/upload').toHaveURL(/\/hr\/people\/upload$/);
    await expect(heading(page)).toBeVisible();
    // A filter with no match is not the empty company: no action there.
    await page.goto(`${PEOPLE}?q=zzz`);
    await expect(main(page).getByText('No people match', { exact: true })).toBeVisible();
    await expect(main(page).locator('pp-empty-state').filter({ hasText: 'No people match' }).getByText(W0), 'no Upload staff inside "No people match"').toHaveCount(0);
    // Paused: neither.
    pause!.answers.A.paused = true;
    for (const list of [many(3), []]) {
      people!.people = list;
      await page.goto(PEOPLE);
      await expect(page.locator('pp-banner').first(), 'the paused notice shows').toBeVisible();
      await expect(list.length ? main(page).locator('table tbody tr') : main(page).getByText('No one yet', { exact: true })).toHaveCount(list.length || 1);
      await page.waitForTimeout(300);
      await expect(page.getByText(W0, { exact: true }), `paused, ${list.length ? 'a list' : 'empty'}: no Upload staff anywhere`).toHaveCount(0);
    }
    expect(up!.callsTo('check').length + up!.callsTo('add').length, 'nothing was checked or added').toBe(0);
  });

  test('AC-B2 File step: heading and browser title, W-375.2 to W-375.5, the template is a CSV of the 17 headers (BOM, CRLF, staff-upload-template.csv) made with no call; the Staff file field (pp-file-upload, accept .csv,text/csv) refuses a file over 1 MB or not .csv with W-375.6 and no call; "upload" is never read as a person id; an employee is turned away with no call', async ({ page, signIn, cognito, modules, up, hr, employee }) => {
    screen();
    test.setTimeout(180_000);
    await open(page, signIn, cognito, modules, hr);
    await expect(heading(page), 'the heading').toBeVisible();
    await expect(page).toHaveTitle(signedInTitle(W0));
    await expect(main(page).getByText(W2, { exact: true }), 'the intro').toBeVisible();
    const items = main(page).getByRole('listitem').filter({ hasText: /CSV file|per row|not uploaded|gets an email/ });
    await expect(items, 'the rules list, in order').toHaveText(W3);
    expect(up!.callsTo('current').length, 'the page asked for the current upload on open').toBeGreaterThanOrEqual(1);
    expect(up!.callsTo('current').every((c) => /^Bearer /.test(c.auth)), 'with the token').toBe(true);
    expect(up!.callsTo('misread'), '"upload" is never read as a person id').toEqual([]);
    await expect(main(page).locator('pp-person-header'), 'not the record page').toHaveCount(0);
    // The file field.
    const field = main(page).locator('pp-field').filter({ has: page.locator('pp-file-upload') });
    await expect(field, 'one pp-file-upload inside a pp-field').toHaveCount(1);
    await expect(fileInput(page), `labelled ${W5}`).toHaveAccessibleName(W5);
    await expect(fileInput(page)).toHaveAttribute('accept', '.csv,text/csv');
    // The template.
    const before = up!.calls.length;
    const apiCalls: string[] = [];
    const seen = (r: { url(): string; method(): string }) => { try { const h = new URL(r.url()).hostname; if (h.endsWith('.invalid') && r.method() !== 'OPTIONS') apiCalls.push(r.url()); } catch { /* ignore */ } };
    page.on('request', seen);
    const dl = page.waitForEvent('download');
    await main(page).getByRole('link', { name: W4, exact: true }).or(main(page).getByRole('button', { name: W4, exact: true })).click();
    const file = await dl;
    expect(file.suggestedFilename(), 'the template\'s name').toBe('staff-upload-template.csv');
    const bytes = readFileSync((await file.path())!);
    expect([...bytes.subarray(0, 3)], 'a byte-order mark first').toEqual([0xef, 0xbb, 0xbf]);
    expect(bytes.subarray(3).toString('utf8'), 'exactly the 17 headers in order, comma separated, ending CRLF, no example rows').toBe(`${HEADERS.join(',')}\r\n`);
    await page.waitForTimeout(300);
    page.off('request', seen);
    expect(apiCalls, 'made in the browser, with no call').toEqual([]);
    expect(up!.calls.length).toBe(before);
    // Refusals before any call.
    const big = Buffer.from(csv(staff(1)) + `${'x'.repeat(1_200_000)}\r\n`, 'utf8');
    for (const [name, content, mime] of [['staff.csv', big, 'text/csv'], ['staff.xlsx', Buffer.from(csv(staff(2))), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'], ['staff.txt', Buffer.from(csv(staff(2))), 'text/plain']] as const) {
      await choose(page, name, content, mime);
      await expect(field.getByText(W6, { exact: true }), `${name}: the field's error`).toBeVisible();
      await page.waitForTimeout(300);
      expect(up!.callsTo('check').length, `${name}: no check call`).toBe(0);
      await expect(addButton(page), `${name}: nothing to add`).toHaveCount(0);
    }
    // A good file clears the error and is checked once.
    await choose(page, 'staff.csv', csv(staff(2)));
    await expect(main(page).getByText(W14(2), { exact: true })).toBeVisible();
    await expect(field.getByText(W6, { exact: true }), 'the error goes').toHaveCount(0);
    expect(up!.callsTo('check').length, 'one check call').toBe(1);
    expect(up!.callsTo('check')[0]!.auth, 'with the token').toMatch(/^Bearer /);
    // An employee: hrGuard sends them away; no upload call.
    await forgetSignIn(page);
    const n = up!.calls.length;
    await signInAs(page, signIn, cognito, modules, employee, /\/start$/);
    await page.goto(UPLOAD);
    // T-375B.15: wait for the guard to send them to their first page and for that page to be drawn (its timing is the machine's, not a
    // fixed time), then the same 800 ms as before for any late upload call or late return to the page to show.
    await expect(page, 'an employee does not stay on the page: they are sent to their first page').toHaveURL(/\/start$/);
    await expect(page.getByRole('heading', { level: 1 }), 'their own page is drawn').toHaveText(/\S/);
    await page.waitForTimeout(800);
    expect(new URL(page.url()).pathname, 'and they are not sent back to it').not.toBe(UPLOAD);
    await expect(page.getByRole('heading', { level: 1, name: W0, exact: true })).toHaveCount(0);
    expect(up!.calls.length, 'and no upload call').toBe(n);
  });

  test('AC-B3 Reading: BOM, semicolons, quoted commas and line breaks, blank lines, header case and a trailing * read into the right rows and line numbers; a leading \' before = + - @ is taken off; columns not in the template are listed (W-375.8) and never sent; a bank, ID, tax or pay column adds W-375.9; a missing required column says so; over 1,000 rows shows W-375.7 with no call', async ({ page, signIn, cognito, modules, up, hr }) => {
    screen();
    test.setTimeout(240_000);
    await open(page, signIn, cognito, modules, hr);
    // File 1: comma, BOM, CRLF, shuffled columns with odd header case and a trailing *, three columns not in the template.
    const keys1 = ['email', 'last_name', 'first_name', 'start_date', 'job_title', 'department', 'manager_email', 'address', 'phone', 'staff_number', 'preferred_name', 'emergency_name', 'emergency_relationship', 'emergency_phone', 'personal_email', 'location', 'work_type'];
    const headers1 = [' EMAIL* ', 'last name*', 'First Name*', 'start date', 'Job Title', 'department', 'Manager Email', 'Address', 'Phone', 'Staff number', 'Preferred name', 'Emergency contact name', 'Emergency contact relationship', 'Emergency contact phone', 'Personal email', 'Location', 'Work type'];
    const extraHeads = ['Notes', 'Bank account', 'ID number'];
    const people1: Person[] = [
      { email: 'thandi.mokoena@kestrel-freight.co.za', last_name: 'Mokoena', first_name: 'Thandi', start_date: '2025-03-01', job_title: 'Senior Sales Consultant', department: 'Sales', manager_email: 'pieter.vanwyk@kestrel-freight.co.za', address: '12 Long St, Cape Town', phone: "'+27 81 234 5678", staff_number: "'-0042", preferred_name: 'Tee', emergency_name: 'Sipho Mokoena', emergency_relationship: 'Brother', emergency_phone: '082 555 0101', personal_email: 'thandi.m@example.com', location: 'Cape Town', work_type: 'Full time' },
      { email: 'pieter.vanwyk@kestrel-freight.co.za', last_name: 'van Wyk', first_name: 'Pieter', start_date: '1/3/2025', job_title: "'=SUM(A1)", department: "'@Sales", address: 'Unit 4\r\nRose Court', staff_number: "'abc" },
      { email: 'lerato.naidoo@kestrel-freight.co.za', last_name: 'Naidoo', first_name: 'Lerato', start_date: '2025/03/01', job_title: 'He said "hi"', department: 'Transport' },
    ];
    const extras = [['call before Friday', '1234567890', '8001015009087'], ['', '62004455667', ''], ['', '', '9202204720082']];
    const allKeys = [...keys1, 'x_notes', 'x_bank', 'x_id'];
    const rows1 = people1.map((p, i) => ({ ...p, x_notes: extras[i]![0], x_bank: extras[i]![1], x_id: extras[i]![2] })) as Person[];
    const text1 = csv(rows1, { keys: allKeys, headers: [...headers1, ...extraHeads], bom: true });
    // Blank lines between rows (an empty line and one of only separators); the quoted line break spans two lines.
    const lines = text1.split('\r\n');
    const withBlanks = [lines[0], lines[1], '', lines[2], lines[3], ',,,,', lines[4], ''].join('\r\n');
    await choose(page, 'Staff list.csv', withBlanks);
    await expect(main(page).getByText(W14(3), { exact: true }), 'three people read').toBeVisible();
    expect(up!.callsTo('check').length, 'one check').toBe(1);
    const c1 = up!.callsTo('check')[0]!;
    expect(Object.keys(c1.body as object), 'the body holds only rows').toEqual(['rows']);
    const got = up!.rowsOf(c1);
    for (const r of got) {
      for (const k of Object.keys(r)) expect.soft(k === 'row' || (KEYS as readonly string[]).includes(k), `row ${r['row']}: "${k}" is a template key`).toBe(true);
      for (const [k, v] of Object.entries(r)) if (k !== 'row') expect.soft(typeof v, `row ${r['row']} ${k} is a string`).toBe('string');
      expect.soft(Number.isInteger(r['row']), 'row is a whole number').toBe(true);
    }
    // Line numbers: header 1, Thandi 2, blank 3, Pieter 4 (and 5, the quoted line break), Lerato 6 after the line of separators... see below.
    const want1 = [
      { row: 2, ...people1[0], phone: '+27 81 234 5678', staff_number: '-0042' },
      { row: 4, ...people1[1], job_title: '=SUM(A1)', department: '@Sales', address: 'Unit 4\r\nRose Court', staff_number: "'abc" },
      { row: 7, ...people1[2] },
    ].map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, k === 'row' ? v : String(v).trim()])));
    const norm = (rows: Array<Record<string, unknown>>) => sent(rows).map((r) => ({ ...r, ...(typeof r['address'] === 'string' ? { address: (r['address'] as string).replace(/\r\n/g, '\n') } : {}) }));
    expect(norm(got), 'every value under its own column, line numbers as in the file, the leading \' taken off only before = + - @').toEqual(norm(want1 as Array<Record<string, unknown>>));
    expect(c1.raw, 'nothing from the columns not in the template is sent').not.toMatch(/call before Friday|1234567890|8001015009087|62004455667|9202204720082/);
    await expect(main(page).getByText(W8('Notes, Bank account, ID number'), { exact: true }), 'the columns not read, by name, in file order').toBeVisible();
    await expect(main(page).getByText(W9, { exact: true }), 'and the line about ID, tax, bank and pay').toBeVisible();
    // File 2: semicolons, LF, no BOM; a comma inside a value needs no quotes; a quoted semicolon; one unknown column that is not money or ID.
    const p2: Person[] = [{ first_name: 'Nomsa', last_name: 'Dlamini', email: 'nomsa.dlamini@kestrel-freight.co.za', start_date: '2024-07-15', address: '5 Main Rd, Paarl', job_title: 'Clerk; payroll' }];
    const text2 = csv(p2.map((p) => ({ ...p, x: 'blue' })) as Person[], { keys: [...KEYS, 'x'], headers: [...HEADERS, 'Favourite colour'], sep: ';', eol: '\n' });
    await choose(page, 'semi.csv', text2);
    await expect.poll(() => up!.callsTo('check').length, { message: 'the new file is checked' }).toBe(2);
    await expect(main(page).getByText(W14(1), { exact: true })).toBeVisible();
    expect(sent(up!.rowsOf(up!.callsTo('check')[1]!)), 'a semicolon file reads by semicolons').toEqual(expected(p2));
    await expect(main(page).getByText(W8('Favourite colour'), { exact: true })).toBeVisible();
    await expect(main(page).getByText(W9, { exact: true }), 'no ID, tax, bank or pay column: no such line').toHaveCount(0);
    for (const word of ['Tax number', 'Salary', 'Passport', 'Branch code', 'Pay rate', 'Identity']) {
      const n = up!.callsTo('check').length;
      await choose(page, `${word}.csv`, csv(staff(1).map((p) => ({ ...p, x: '123' })) as Person[], { keys: [...KEYS, 'x'], headers: [...HEADERS, word] }));
      await expect.poll(() => up!.callsTo('check').length).toBe(n + 1);
      await expect(main(page).getByText(W8(word), { exact: true }), `${word} is not read`).toBeVisible();
      await expect(main(page).getByText(W9, { exact: true }), `${word} adds W-375.9`).toBeVisible();
    }
    // A missing required column.
    const n3 = up!.callsTo('check').length;
    await choose(page, 'no-email.csv', csv(staff(2), { keys: KEYS.filter((k) => k !== 'email') }));
    await expect(main(page).getByText(W12_COLUMN('Email')), 'the missing column, by its template word').toBeVisible();
    await page.waitForTimeout(300);
    await expect(addButton(page), 'nothing to add').toHaveCount(0);
    expect(up!.callsTo('check').slice(n3).every((c) => up!.rowsOf(c).every((r) => !('email' in r) || r['email'] === '')), 'no email invented').toBe(true);
    // 1,000 rows go; 1,001 do not.
    const n4 = up!.callsTo('check').length;
    await choose(page, 'thousand.csv', csv(staff(1000)));
    await expect(main(page).getByText(W14(1000), { exact: true }), '1,000 rows are read and checked').toBeVisible({ timeout: 30_000 });
    expect(up!.callsTo('check').length).toBe(n4 + 1);
    expect(up!.rowsOf(up!.callsTo('check').at(-1)!).length, 'all 1,000 rows sent').toBe(1000);
    await choose(page, 'too-many.csv', csv(staff(1001)));
    await expect(main(page).getByText(W7, { exact: true }), 'over 1,000').toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(500);
    expect(up!.callsTo('check').length, 'with no call').toBe(n4 + 1);
    await expect(addButton(page), 'and nothing to add').toHaveCount(0);
  });

  test('AC-B4 Check answer: problems show W-375.10, the table "Rows to fix" (Row, Column, What to fix) with each code\'s words, "and {k} more" past 200, W-375.13 and no Add; whole-file problems show their words; ready shows W-375.14, a preview of the first 50 (Name, Email, Job title, Department, Manager, Start date "1 Mar 2025"), the primary Add {n} people and W-375.16; a failed check shows W-375.22 and Try again sends the same rows; a paused refusal shows the paused notice', async ({ page, signIn, cognito, modules, up, hr }) => {
    screen();
    test.setTimeout(240_000);
    await open(page, signIn, cognito, modules, hr);
    // Every row code once (rows 2 to 20), plus a second problem on row 2.
    const codes = Object.keys(W12);
    const cols = ['first_name', 'last_name', 'email', 'phone', 'start_date', 'start_date', 'start_date', 'emergency_phone', 'staff_number', 'email', 'email', 'email', 'email', 'manager_email', 'manager_email', 'manager_email', 'manager_email', 'staff_number', 'staff_number'];
    const problems: Problem[] = codes.map((code, i) => ({ row: i + 2, column: cols[i]!, code }));
    problems.splice(1, 0, { row: 2, column: 'department', code: 'TOO_LONG' });
    up!.nextCheck.push({ status: 200, body: { total: 19, ready: false, problems, problems_total: problems.length, file_problems: [], people: [] } });
    await choose(page, 'staff.csv', csv(staff(19)));
    await expect(main(page).getByText(W10(19), { exact: true }), '19 rows need fixing (rows, not problems)').toBeVisible();
    const t = problemsTable(page);
    await expect(t, 'the problems table, captioned Rows to fix').toBeVisible();
    await expect(t.getByRole('columnheader'), 'its headers').toHaveText(['Row', 'Column', 'What to fix']);
    const rows = t.locator('tbody tr');
    await expect(rows, 'one line per problem').toHaveCount(problems.length);
    const cellText = async (i: number) => (await rows.nth(i).getByRole('cell').allInnerTexts()).map((s) => clean(s).replace(/^(Row|Column|What to fix)\s*/, ''));
    for (let i = 0; i < problems.length; i++) {
      const p = problems[i]!;
      expect.soft(await cellText(i), `line ${i + 1}: row, the column's template word, the code's words`).toEqual([String(p.row), COLUMN_WORD[p.column]!, W12[p.code]!]);
    }
    await expect(main(page).getByText(W13, { exact: true })).toBeVisible();
    await expect(addButton(page), 'no Add with problems').toHaveCount(0);
    await expect(previewTable(page), 'no preview with problems').toHaveCount(0);
    // One row.
    up!.nextCheck.push({ status: 200, body: { total: 3, ready: false, problems: [{ row: 3, column: 'email', code: 'EMAIL_TWICE' }, { row: 3, column: 'staff_number', code: 'STAFF_NUMBER_TWICE' }], problems_total: 2, file_problems: [], people: [] } });
    await choose(page, 'one.csv', csv(staff(3)));
    await expect(main(page).getByText(W10(1), { exact: true }), '1 row needs fixing').toBeVisible();
    await expect(problemsTable(page).locator('tbody tr')).toHaveCount(2);
    // Past 200: the first 200 and "and {k} more".
    const many200 = Array.from({ length: 200 }, (_x, i) => ({ row: i + 2, column: 'email', code: 'EMAIL_FORMAT' }));
    up!.nextCheck.push({ status: 200, body: { total: 450, ready: false, problems: many200, problems_total: 437, file_problems: [], people: [] } });
    await choose(page, 'lots.csv', csv(staff(450)));
    await expect(problemsTable(page).locator('tbody tr'), 'the first 200 lines').toHaveCount(200);
    await expect(main(page).getByText(/(^|\s)and 237 more\.?$/), 'and 237 more').toBeVisible();
    await expect(addButton(page)).toHaveCount(0);
    // Whole-file problems.
    for (const code of ['NO_ROWS', 'TOO_MANY_PEOPLE', 'TOO_MANY_ROWS']) {
      up!.nextCheck.push({ status: 200, body: { total: 2, ready: false, problems: [], problems_total: 0, file_problems: [code], people: [] } });
      await choose(page, `${code}.csv`, csv(staff(2)));
      await expect(main(page).getByText(W12_FILE[code]!, { exact: true }), `${code}: its words`).toBeVisible();
      await page.waitForTimeout(200);
      await expect(addButton(page), `${code}: no Add`).toHaveCount(0);
      await expect(previewTable(page), `${code}: no preview`).toHaveCount(0);
    }
    // Ready: 60 people, a preview of the first 50.
    const sixty = staff(60);
    sixty[0] = { ...sixty[0], preferred_name: 'Tee', manager_email: sixty[1]!.email };
    sixty[2] = { ...sixty[2], job_title: '', department: '' };
    await choose(page, 'sixty.csv', csv(sixty));
    await expect(main(page).getByText(W14(60), { exact: true }), 'the ready summary').toBeVisible();
    await expect(problemsTable(page), 'no problems table when ready').toHaveCount(0);
    await expect(main(page).getByText(W13, { exact: true })).toHaveCount(0);
    const pv = previewTable(page);
    await expect(pv.getByRole('columnheader'), 'the preview\'s headers').toHaveText(['Name', 'Email', 'Job title', 'Department', 'Manager', 'Start date']);
    await expect(pv.locator('tbody tr'), 'the first 50').toHaveCount(50);
    const pcells = async (i: number) => (await pv.locator('tbody tr').nth(i).getByRole('cell').allInnerTexts()).map((s) => clean(s).replace(/^(Name|Email|Job title|Department|Manager|Start date)\s*/, ''));
    expect(await pcells(0), 'the answer\'s name, email, job, department, manager\'s name and the date as "1 Mar 2025"').toEqual(['Tee', sixty[0]!.email, 'Driver', 'Transport', 'Sipho Mokoena', '1 Mar 2025']);
    expect(await pcells(2), 'blanks are empty cells').toEqual(['Lerato Mokoena', sixty[2]!.email, '', '', '', '1 Mar 2025']);
    const add = addButton(page);
    await expect(add, 'Add 60 people').toHaveText(W15(60));
    await expect(add, 'the primary button').toHaveClass(/\bpp-button--primary\b/);
    await expect(main(page).getByText(W16, { exact: true })).toBeVisible();
    // One person.
    await readyWith(page, 1);
    await expect(addButton(page)).toHaveText(W15(1));
    // A failed check: W-375.22 and Try again sends the same rows, without choosing the file again.
    up!.nextCheck.push({ status: 500, body: { error: 'Something went wrong' } });
    const n = up!.callsTo('check').length;
    await choose(page, 'four.csv', csv(staff(4)));
    await expect(main(page).getByText(W22_CHECK, { exact: true }), 'the check failed').toBeVisible();
    await expect(addButton(page)).toHaveCount(0);
    await tryAgain(page).click();
    await expect(main(page).getByText(W14(4), { exact: true }), 'Try again checks the same file').toBeVisible();
    const [first, again] = up!.callsTo('check').slice(n);
    expect(up!.callsTo('check').length, 'one more call').toBe(n + 2);
    expect(again!.body, 'with the same rows').toEqual(first!.body);
    // Paused (403 "Company paused"): the app's paused notice, nothing to add.
    up!.nextCheck.push({ status: 403, body: { error: 'Company paused' } });
    await choose(page, 'five.csv', csv(staff(5)));
    await expect(page.locator('pp-banner').filter({ hasText: PAUSED_WORDS.staff }), 'the paused notice').toBeVisible();
    await expect(addButton(page)).toHaveCount(0);
  });

  test('AC-B5 Adding: Add sends the same rows once (a second press does nothing), shows W-375.17 and pp-progress-bar, reads the current upload every 3 seconds until it is not SAVING, then W-375.18, W-375.19 or W-375.20 and Go to People; opening the page while an upload runs shows it; 409, 422, 403 paused and other failures (with Try again on the same file)', async ({ page, signIn, cognito, modules, up, hr }) => {
    screen();
    test.setTimeout(300_000);
    await open(page, signIn, cognito, modules, hr);
    await readyWith(page, 60);
    const checked = up!.callsTo('check').at(-1)!;
    up!.hold = true;
    await addButton(page).click();
    await expect.poll(() => up!.callsTo('add').length, { message: 'one add call' }).toBe(1);
    await addButton(page).click({ force: true, timeout: 2_000 }).catch(() => undefined);
    await addButton(page).click({ force: true, timeout: 2_000 }).catch(() => undefined);
    up!.hold = false;
    up!.release();
    await expect(main(page).getByText(W17(0, 60)), 'Adding people... 0 of 60').toBeVisible();
    await page.waitForTimeout(500);
    expect(up!.callsTo('add').length, 'a second press sends nothing').toBe(1);
    const added = up!.callsTo('add')[0]!;
    expect(added.body, 'the same rows the check saw').toEqual(checked.body);
    expect(added.auth).toMatch(/^Bearer /);
    const bar = progressBar(page).locator('progress');
    await expect(bar, 'a pp-progress-bar').toHaveCount(1);
    await expect(bar).toHaveAttribute('max', '60');
    await expect(bar).toHaveAttribute('value', '0');
    await expect(fileInput(page), 'no file step while adding').toHaveCount(0);
    // Every 3 seconds.
    const reads = () => up!.callsTo('current').length;
    const r0 = reads();
    await page.waitForTimeout(2_600);
    expect(reads() - r0, 'not faster than every 3 seconds (at most one read in 2.6 s)').toBeLessThanOrEqual(1);
    up!.progress({ saved: 25 });
    const ra = reads();
    await page.clock.runFor(3_100);
    await expect.poll(reads, { message: 'a read within 3 seconds', timeout: 1_500 }).toBeGreaterThan(ra);
    await expect(main(page).getByText(W17(25, 60)), '25 of 60 after the next read').toBeVisible();
    await expect(bar).toHaveAttribute('value', '25');
    const r1 = reads();
    await page.clock.runFor(3_100);
    await expect.poll(reads, { message: 'and again 3 seconds later', timeout: 1_500 }).toBeGreaterThan(r1);
    up!.progress({ saved: 60, status: 'SAVED' });
    await page.clock.runFor(3_100);
    await expect(main(page).getByText(W18(60), { exact: true }), 'SAVED: 60 people added.').toBeVisible();
    const r2 = reads();
    await page.clock.runFor(12_000);
    await page.waitForTimeout(500);
    expect(reads(), 'reading stops once the upload is not SAVING').toBe(r2);
    const go = main(page).getByRole('link', { name: W23, exact: true });
    await expect(go).toBeVisible();
    await go.click();
    await expect(page, 'Go to People').toHaveURL(/\/hr\/people$/);
    // Opening the page while an upload runs shows its progress; then the two other endings.
    up!.start('A', 60, { saved: 40 });
    await page.goto(UPLOAD);
    await expect(main(page).getByText(W17(40, 60)), 'an upload already running shows its progress').toBeVisible();
    await expect(fileInput(page), 'not the file step').toHaveCount(0);
    up!.progress({ saved: 58, failed: 2, failed_rows: [7, 12], status: 'SAVED_WITH_PROBLEMS' });
    await page.clock.runFor(3_100);
    await expect(main(page).getByText(W19(58, 60, '7, 12'), { exact: true }), 'SAVED_WITH_PROBLEMS names the rows').toBeVisible();
    await expect(main(page).getByRole('link', { name: W23, exact: true })).toBeVisible();
    up!.start('A', 60, { saved: 40 });
    await page.goto(UPLOAD);
    await expect(main(page).getByText(W17(40, 60))).toBeVisible();
    up!.progress({ status: 'STOPPED', stuck: true });
    await page.clock.runFor(3_100);
    await expect(main(page).getByText(W20(40, 60), { exact: true }), 'STOPPED').toBeVisible();
    await expect(main(page).getByRole('link', { name: W23, exact: true })).toBeVisible();
    // A finished upload on open: the file step.
    await page.goto(UPLOAD);
    await expect(fileInput(page), 'a finished upload does not hold the page').toHaveCount(1);
    await expect(main(page).getByText(W20(40, 60), { exact: true })).toHaveCount(0);
    // 409.
    await readyWith(page, 3);
    up!.nextAdd.push({ status: 409, body: { code: 'UPLOAD_RUNNING' } });
    await addButton(page).click();
    await expect(main(page).getByText(W21, { exact: true }), '409').toBeVisible();
    // 422: the problems as AC-B4.
    await readyWith(page, 3);
    up!.nextAdd.push({ status: 422, body: { problems: [{ row: 3, column: 'email', code: 'EMAIL_IN_PEOPLE' }], problems_total: 1, file_problems: [] } });
    await addButton(page).click();
    await expect(main(page).getByText(W10(1), { exact: true }), '422 shows the problems').toBeVisible();
    await expect(problemsTable(page).locator('tbody tr')).toHaveCount(1);
    expect((await problemsTable(page).locator('tbody tr').first().getByRole('cell').allInnerTexts()).map((s) => clean(s).replace(/^(Row|Column|What to fix)\s*/, ''))).toEqual(['3', 'Email', W12['EMAIL_IN_PEOPLE']]);
    await expect(addButton(page), 'and no Add').toHaveCount(0);
    // Another failure: W-375.22 with Try again, on the same file.
    await readyWith(page, 3);
    up!.nextAdd.push({ status: 500, body: { error: 'Something went wrong' } });
    const n = up!.callsTo('add').length;
    await addButton(page).click();
    await expect(main(page).getByText(W22_ADD, { exact: true }), 'a 500').toBeVisible();
    await tryAgain(page).click();
    await expect(main(page).getByText(W17(0, 3)), 'Try again adds the same file').toBeVisible();
    const [a1, a2] = up!.callsTo('add').slice(n);
    expect(up!.callsTo('add').length).toBe(n + 2);
    expect(a2!.body, 'with the same rows').toEqual(a1!.body);
    up!.progress({ saved: 3, status: 'SAVED' });
    await page.clock.runFor(3_100);
    await expect(main(page).getByText(W18(3), { exact: true })).toBeVisible();
    // 403 paused.
    await page.goto(UPLOAD);
    await readyWith(page, 2);
    up!.nextAdd.push({ status: 403, body: { error: 'Company paused' } });
    await addButton(page).click();
    await expect(page.locator('pp-banner').filter({ hasText: PAUSED_WORDS.staff }), '403 paused: the app\'s paused notice').toBeVisible();
    await expect(main(page).getByText(W17(0, 2))).toHaveCount(0);
  });

  test('AC-B6 Phone and desktop: every heading, button, the progress and the problems table (stacked on a phone) are on the screen, not under the top bar and not covered; nothing scrolls sideways; built from pp-* parts with no styles of its own; verify:design passes; axe finds nothing serious', async ({ page, signIn, cognito, modules, up, hr }, testInfo) => {
    screen();
    test.setTimeout(240_000);
    if (testInfo.project.name === 'desktop-1280') {
      const route = readFileSync(join(REPO, 'pepla-web', 'src', 'app', 'app.routes.ts'), 'utf8');
      const at = route.indexOf("path: 'people/upload'");
      expect(at, 'the route people/upload exists').toBeGreaterThan(0);
      expect(at, 'before people/:id, so "upload" is never read as an id').toBeLessThan(route.indexOf("path: 'people/:id'"));
      const v = spawnSync(process.execPath, [join(REPO, 'pepla-web', 'scripts', 'verify-design.mjs')], { cwd: join(REPO, 'pepla-web'), encoding: 'utf8', timeout: 120_000 });
      expect(v.status, `verify:design passes (${(v.stdout + v.stderr).slice(-500)})`).toBe(0);
    }
    const axe = async (what: string) => {
      const r = await new AxeBuilder({ page }).include('main').analyze();
      const bad = r.violations.filter((x) => x.impact === 'serious' || x.impact === 'critical');
      expect(bad.map((x) => `${x.id}: ${x.nodes.map((n) => n.target.join(' ')).join(', ')}`), `${what}: axe finds nothing serious or critical`).toEqual([]);
    };
    await open(page, signIn, cognito, modules, hr);
    // The file step.
    await inReach(page, heading(page), 'the heading');
    await inReach(page, main(page).getByRole('link', { name: W4, exact: true }).or(main(page).getByRole('button', { name: W4, exact: true })), 'Download the template');
    await inReach(page, main(page).locator('pp-file-upload label.pp-file-upload__browse'), 'the choose-a-file button');
    expect(await sideways(page), 'file step: nothing scrolls sideways').toBeLessThanOrEqual(1);
    await axe('file step');
    // Problems.
    const problems: Problem[] = Array.from({ length: 6 }, (_x, i) => ({ row: i + 2, column: i % 2 ? 'emergency_relationship' : 'manager_email', code: i % 2 ? 'TOO_LONG' : 'MANAGER_UNKNOWN' }));
    up!.nextCheck.push({ status: 200, body: { total: 7, ready: false, problems, problems_total: 6, file_problems: [], people: [] } });
    await choose(page, 'staff.csv', csv(staff(7)));
    const t = problemsTable(page);
    await expect(t).toBeVisible();
    await inReach(page, main(page).getByText(W10(6), { exact: true }), 'the summary');
    await inReach(page, t.locator('tbody tr').first(), 'the first problem');
    await inReach(page, t.locator('tbody tr').last(), 'the last problem');
    if (phone(page)) {
      const box = (await t.locator('tbody tr').first().getByRole('cell').nth(0).boundingBox())!;
      const box2 = (await t.locator('tbody tr').first().getByRole('cell').nth(2).boundingBox())!;
      expect(box2.y, 'on a phone the table is stacked: a row\'s cells sit one under another').toBeGreaterThan(box.y + 4);
    }
    expect(await sideways(page), 'problems: nothing scrolls sideways').toBeLessThanOrEqual(1);
    await axe('problems');
    // Ready.
    await readyWith(page, 3);
    await inReach(page, addButton(page), 'Add 3 people');
    expect(await sideways(page), 'ready: nothing scrolls sideways').toBeLessThanOrEqual(1);
    await axe('ready');
    // Adding and done.
    await addButton(page).click();
    await expect(main(page).getByText(W17(0, 3))).toBeVisible();
    await inReach(page, progressBar(page), 'the progress');
    expect(await sideways(page), 'adding: nothing scrolls sideways').toBeLessThanOrEqual(1);
    await axe('adding');
    up!.progress({ saved: 3, status: 'SAVED' });
    await page.clock.runFor(3_100);
    await expect(main(page).getByText(W18(3), { exact: true })).toBeVisible();
    await inReach(page, main(page).getByRole('link', { name: W23, exact: true }), 'Go to People');
    // The page code: built from pp-* parts, no styles of its own.
    if (testInfo.project.name === 'desktop-1280') {
      const route = readFileSync(join(REPO, 'pepla-web', 'src', 'app', 'app.routes.ts'), 'utf8');
      const m = /path: 'people\/upload',\s*loadComponent: \(\) => import\('([^']+)'\)/.exec(route);
      expect(m, 'the route loads a page component').not.toBeNull();
      const src = readFileSync(join(REPO, 'pepla-web', 'src', 'app', `${m![1]!.replace(/^\.\//, '')}.ts`), 'utf8');
      expect(src, 'no styles of its own').not.toMatch(/\bstyles\s*:|styleUrls?\s*:|\sstyle="/);
      for (const part of ['pp-page-header', 'pp-field', 'pp-file-upload', 'pp-progress-bar', 'ppTable', 'ppButton']) expect.soft(src, `uses ${part}`).toContain(part);
    }
  });

  test('AC-B7 Company walk on screen: company B\'s HR opening /hr/people/upload while company A\'s upload runs sees the file step, not A\'s progress, even in the same browser and page load right after A\'s HR signs out', async ({ page, signIn, cognito, modules, pause, up, hr }) => {
    screen();
    test.setTimeout(180_000);
    up!.assign(hr.email, 'A');
    up!.assign(HR_B.email, 'B');
    pause!.assign(HR_B.email, 'B');
    await open(page, signIn, cognito, modules, hr);
    await readyWith(page, 30);
    await addButton(page).click();
    await expect(main(page).getByText(W17(0, 30)), 'A\'s upload runs').toBeVisible();
    up!.progress({ saved: 25 });
    await page.clock.runFor(3_100);
    await expect(main(page).getByText(W17(25, 30))).toBeVisible();
    // B in the same browser and the same page load: A signs out from the menu, B signs in and reaches the page inside the app.
    if (cognito && cognito.subOf(HR_B.email) === undefined) cognito.addAccount(HR_B);
    modules?.assign(HR_B.email, 'B');
    await avatarButton(page).click();
    await page.getByRole('menuitem', { name: 'Sign out', exact: true }).click();
    await expect(page).toHaveURL(/\/sign-in/);
    const n = up!.calls.length;
    await signIn.signInAs(HR_B);
    await expect(page).toHaveURL(/\/hr$/, { timeout: 20_000 });
    await page.evaluate((to) => { history.pushState({}, '', to); window.dispatchEvent(new PopStateEvent('popstate', { state: {} })); }, UPLOAD);
    await expect(page).toHaveURL(/\/hr\/people\/upload$/);
    await expect(heading(page)).toBeVisible();
    await expect.poll(() => up!.calls.slice(n).filter((c) => c.route === 'current' && c.company === 'B').length, { message: 'B\'s page asks with B\'s token' }).toBeGreaterThanOrEqual(1);
    await expect(fileInput(page), 'B sees the file step').toHaveCount(1);
    await page.waitForTimeout(500);
    expect(await said(page), 'not A\'s progress').not.toMatch(/Adding people|25 of 30|0 of 30/);
    await expect(progressBar(page), 'no progress bar').toHaveCount(0);
    expect(up!.calls.slice(n).every((c) => c.company === 'B'), 'every call after B signs in carries B\'s token').toBe(true);
    // B adds their own upload; A's is untouched and still running.
    await readyWith(page, 2);
    await addButton(page).click();
    await expect(main(page).getByText(W17(0, 2)), 'B\'s own upload').toBeVisible();
    expect(up!.current.A!.status, 'A\'s upload is still its own').toBe('SAVING');
    expect(up!.current.B!.total).toBe(2);
  });
});
