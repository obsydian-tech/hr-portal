import type { Locator, Page } from '@playwright/test';
import { ON_DEV, expect } from './support/fixtures';
import { P, enter, hop, test as base, type_, type World } from './support/nh-459/world';
import { devEmployeesApi, watchIdToken } from './support/nh-411/company-name';
import { inSight, sideways } from './support/nh-380-page/team';
import { watchErrors } from './support/rec-ui/harness';
import { AnswersFake } from './support/nh-461/desk-fake';
import { CSV, XLSX, listed } from './support/nh-464/sheet';
import { SheetsFake, type Read } from './support/nh-464/sheets-fake';
import type { Line } from './support/nh-464/world';

/**
 * NH-464 (HD-07): the page "Check your questions and answers", at 1280 and at 390 (AC-14 to AC-16), and the one test on the test system (AC-17). Before merge there is no AWS and no AI:
 * support/nh-464/sheets-fake.ts answers the calls in the browser as the spec fixes them. The words are the ones of spec sections 5 and 9, and no others. Choices where the spec is
 * silent: cards/nh-464.md.
 */
type Desk = { w: World; page: Page; api: AnswersFake; sheets: SheetsFake };
const test = base.extend<{ d: Desk }>({
  d: async ({ w, page, context }, use) => {
    if (ON_DEV) return use(null as unknown as Desk);
    const api = new AnswersFake(); const sheets = new SheetsFake(api);
    await api.install(context); await sheets.install(context);
    const errors = watchErrors(page);
    await use({ w, page, api, sheets });
    api.release(); sheets.release();
    expect(errors, 'nothing goes wrong in the page').toEqual([]);
  },
});
const before = (): void => test.skip(ON_DEV, 'Runs before merge, with the stand-in.');

const HOME = '/help-desk/answers';
const HERE = `${HOME}/spreadsheet`;
const HELP = 'Excel or CSV. The first row needs the headings Question, Answer and Topic.';
const NOT_SENT = 'The file could not be uploaded. Try again.';
const NOT_CHECKED = 'The file could not be checked. Try again.';
const NOT_SAVED = 'This could not be saved. Your changes are still here. Try again.';
const NO_ROOM = 'There is not enough room. Company answers can hold 1,000.';
const FIX = 'Fix the rows here, or leave them out.';
const THERE = 'Already in Company answers';
const PAY = 'Pay and payslips'; const LEAVE = 'Leave and sick days';
const main = (page: Page): Locator => page.locator('main');
const h1 = (page: Page): Locator => page.locator('main h1:not([data-before])');
const button = (page: Page, name: string | RegExp): Locator => main(page).getByRole('button', { name, exact: true });
const addButton = (page: Page): Locator => main(page).getByRole('button', { name: /^Add \d/ });
const picker = (page: Page): Locator => main(page).locator('input[type="file"]');
const table = (page: Page): Locator => main(page).getByRole('table', { name: 'Rows in the spreadsheet' });
const rows = (page: Page): Locator => table(page).locator('tbody tr');
const rowOf = (page: Page, n: number): Locator => rows(page).filter({ has: page.locator('td:first-child', { hasText: new RegExp(`^\\s*${n}\\s*$`) }) });
const cell = (page: Page, name: string): Locator => main(page).getByLabel(name, { exact: true });
/** Words on the page, however the page cuts them into elements: the text of `main` as shown, one space for any white space. */
const text = async (page: Page): Promise<string> => (await main(page).innerText()).replace(/\s+/g, ' ');
const says = (page: Page, words: string): Promise<void> => expect.poll(() => text(page), { message: `the page says "${words}"` }).toContain(words);
const saysNot = async (page: Page, words: string | RegExp): Promise<void> => { const t = await text(page); if (typeof words === 'string') expect(t).not.toContain(words); else expect(t).not.toMatch(words); };
/** The result of each row on the page: its number and what the last cell says. */
const results = (page: Page): Promise<string[]> => rows(page).evaluateAll((rs) => rs.map((r) => { const c = [...r.querySelectorAll('td, th')] as HTMLElement[]; return `${c[0]!.innerText.trim()}: ${c.at(-1)!.innerText.trim().split(/\s*\n\s*/).filter((x) => x && x !== 'Result').join(', ')}`; }));
const options = (l: Locator): Promise<string[]> => l.locator('option').evaluateAll((os) => os.map((o) => (o.textContent ?? '').replace(/\u00a0/g, ' ').trim()));
const chosen = (l: Locator): Promise<string> => l.evaluate((s) => ((s as HTMLSelectElement).selectedOptions[0]?.textContent ?? '').replace(/\u00a0/g, ' ').trim());
const isBusy = (l: Locator): Promise<boolean> => l.evaluate((b) => b.getAttribute('aria-busy') === 'true' || b.getAttribute('aria-disabled') === 'true' || (b as HTMLButtonElement).disabled);
const fieldError = (page: Page): Promise<string[]> => picker(page).evaluate((e) => (e.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean).map((i) => document.getElementById(i)).filter((x) => !!x && /error/.test(x.id)).flatMap((x) => (x as HTMLElement).innerText.split('\n').map((l) => l.trim()).filter(Boolean)));

const line = (row: number, question: string, answer = `Answer ${row}`, topic = PAY): Line => ({ row, question, answer, topic });
const many = (n: number, from = 2): Line[] => Array.from({ length: n }, (_x, i) => line(from + i, `Question number ${from + i}?`));
/** The library page or the sheet page, inside the running app, as HR. */
async function at(d: Desk, path = HERE): Promise<void> { await hop(d.page, path); await expect(h1(d.page)).toHaveCount(1); }
async function open(d: Desk): Promise<void> { await enter(d.w, P.hr); await at(d); await expect(picker(d.page)).toHaveCount(1); }
const send = (page: Page, name: string, o: { bytes?: Buffer; browserType?: string } = {}): Promise<void> => picker(page).setInputFiles({ name, mimeType: o.browserType ?? (name.endsWith('.csv') ? CSV : XLSX), buffer: o.bytes ?? Buffer.from(`made up ${name}`) });
/** HR picks a file the reader reads as these rows, and the rows are on the page. */
async function sheet(d: Desk, list: Line[], more: Partial<Extract<Read, { rows: Line[] }>> = {}, name = 'Our FAQ.xlsx'): Promise<void> {
  d.sheets.files.set(name, { rows: list, ...more });
  await open(d);
  await send(d.page, name);
  await expect(table(d.page)).toBeVisible();
}
/** Types in a field and leaves it. */
async function type(page: Page, field: string, words: string): Promise<void> { await cell(page, field).fill(words); await cell(page, field).blur(); }
/** Every heading, button and field can be read and tapped, and nothing hangs off the side. */
async function fits(page: Page, what: string): Promise<void> {
  expect(await sideways(page), `${what}: nothing off the side`).toBeLessThanOrEqual(0);
  await inSight(page, h1(page), `${what}: the heading`);
  for (const b of await main(page).locator('button').all()) if (await b.isVisible()) await inSight(page, b, `${what}: "${(await b.innerText()).trim() || await b.getAttribute('aria-label')}"`);
  const cut = await main(page).evaluate((m) => [...m.querySelectorAll<HTMLElement>('td, caption, p, input:not([type=file]), textarea, select')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && (r.left < -1 || r.right > innerWidth + 1); }).map((e) => (e.innerText || e.getAttribute('aria-label') || e.tagName).slice(0, 60)));
  expect(cut, `${what}: nothing cut off`).toEqual([]);
}
const onList = async (page: Page): Promise<void> => { await expect(page).toHaveURL((u) => u.pathname === HOME); await expect(h1(page)).toHaveText('Company answers'); };

// ---------------------------------------------------------------- AC-14

test.describe('AC-14: choosing the file', () => {
  test.beforeEach(before);
  test('from the Add menu to the page as drawn; nothing is asked of the server before a file is chosen', async ({ d }) => {
    const { page, sheets } = d;
    await enter(d.w, P.hr);
    await at(d, HOME);
    await button(page, 'Add').click();
    await page.getByRole('menuitem', { name: 'Upload a spreadsheet', exact: true }).click();
    await expect(page).toHaveURL(HERE);
    await expect(h1(page)).toHaveText('Check your questions and answers');
    await expect(page).toHaveTitle(/^Check your questions and answers · /);
    await expect(main(page).getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'Company answers', exact: true })).toHaveAttribute('href', HOME);
    await expect(main(page).getByText('File', { exact: true })).toBeVisible();
    await says(page, HELP);
    await expect(table(page)).toHaveCount(0);
    await expect(addButton(page)).toHaveCount(0);
    await fits(page, 'the empty page');
    expect(sheets.calls).toEqual([]);
  });
  test('the way of a file: a link for its own type and size, the very bytes to the store, read, checked; nothing saved', async ({ d }) => {
    const { page, sheets, api } = d;
    await open(d);
    // Windows calls a CSV file an Excel one, and some browsers say nothing: the ending decides
    for (const [name, browserType, want] of [['FAQ.csv', 'application/vnd.ms-excel', CSV], ['FAQ.XLSX', '', XLSX]] as const) {
      sheets.calls.length = 0;
      const list = [line(2, 'When is payday?', '=1+1\nTwo'), line(5, '-5 days?')];
      sheets.files.set(name, { rows: list });
      if (await table(page).count()) { await at(d, HOME); await at(d); }
      const bytes = Buffer.from(`Zoë’s ${name}`);
      await send(page, name, { bytes, browserType });
      await expect(rows(page)).toHaveCount(2);
      expect(sheets.calls.map((c) => c.name)).toEqual(['upload', 'store', 'read', 'check']);
      const [up, put, , check] = sheets.calls;
      expect(up!.body).toEqual({ for: 'sheet', name, type: want, size: bytes.length, request_id: expect.stringMatching(/^[A-Za-z0-9_-]{8,64}$/) });
      expect(put!.headers['content-type']).toBe(want);
      expect(put!.headers['authorization'], 'the sign-in does not go to the store').toBeUndefined();
      if (put!.bytes) expect(put!.bytes.toString('hex')).toBe(bytes.toString('hex'));
      expect(check!.body.rows, 'each row as it was read, unchanged').toEqual(list);
      await says(page, `From ${name}. 2 rows read.`);
    }
    expect(api.writes()).toEqual([]);
  });
  test('each thing that can go wrong has its own words on the field, and HR can choose again', async ({ d }) => {
    const { page, sheets } = d;
    await open(d);
    const no = (name: string) => `${name} couldn't be accepted. Save it as a new Excel or CSV file and upload it again.`;
    const cases: { name: string; read?: Read; bytes?: Buffer; first?: () => void; want: string[]; calls?: number }[] = [
      { name: 'Policy.pdf', want: [no('Policy.pdf')], calls: 0 }, { name: 'Old one.xls', want: [no('Old one.xls')], calls: 0 }, { name: 'Macro.xlsm', want: [no('Macro.xlsm')], calls: 0 },
      { name: 'Big.csv', bytes: Buffer.alloc(Math.round(12.4 * 1024 * 1024), 97), want: ['This file is 12.4 MB. Choose a file up to 2 MB.'], calls: 0 },
      { name: 'Not one.xlsx', read: { code: 'NOT_A_SHEET' }, want: [no('Not one.xlsx')] }, { name: 'Broken.csv', read: { code: 'BROKEN' }, want: [no('Broken.csv')] },
      { name: 'One column.xlsx', read: { code: 'NO_COLUMN', columns: ['Topic'] }, want: ['The file needs a Topic column.'] }, { name: 'Two columns.xlsx', read: { code: 'NO_COLUMN', columns: ['Question', 'Answer'] }, want: ['The file needs a Question column.', 'The file needs a Answer column.'] },
      { name: 'Empty.xlsx', read: { code: 'NO_ROWS' }, want: ['The file has no questions in it.'] }, { name: 'Long.xlsx', read: { code: 'TOO_BIG' }, want: ['This file is too big. Split it into smaller files with up to 500 rows each.'] },
      { name: 'No file.xlsx', read: { status: 409, error: 'NO_FILE' }, want: [NOT_SENT] }, { name: 'Gone.xlsx', read: { status: 409, error: 'UPLOAD_GONE' }, want: [NOT_SENT] },
      { name: 'No link.xlsx', first: () => sheets.trouble('upload', 'error'), want: [NOT_SENT] }, { name: 'No store.xlsx', first: () => sheets.trouble('store', 'error'), want: [NOT_SENT] }, { name: 'Store offline.xlsx', first: () => sheets.trouble('store', 'offline'), want: [NOT_SENT] },
      { name: 'Reader down.xlsx', first: () => sheets.trouble('read', 'error'), want: [NOT_SENT] }, { name: 'Reader offline.xlsx', first: () => sheets.trouble('read', 'offline'), want: [NOT_SENT] },
    ];
    for (const c of cases) {
      sheets.calls.length = 0;
      if (c.read) sheets.files.set(c.name, c.read);
      c.first?.();
      await send(page, c.name, { ...(c.bytes ? { bytes: c.bytes } : {}) });
      await expect.poll(async () => (await fieldError(page)).map((l) => l.replace('needs an Answer', 'needs a Answer')), { message: c.name }).toEqual(c.want); // "a" or "an" is left free
      await expect(table(page)).toHaveCount(0);
      await expect(main(page).getByRole('button', { name: /^Cancel upload/ }), `${c.name}: nothing is on its way any more`).toHaveCount(0);
      if (c.calls !== undefined) expect(sheets.calls, c.name).toHaveLength(c.calls);
      expect(sheets.of('check', 'save'), c.name).toEqual([]);
    }
    await fits(page, 'with an error');
    sheets.files.set('Good.xlsx', { rows: many(2) });
    await send(page, 'Good.xlsx');
    await expect(rows(page)).toHaveCount(2);
    await saysNot(page, NOT_SENT);
  });
  test('exactly 2 MB is sent, one byte more is not', async ({ d }) => {
    const { page, sheets } = d;
    await open(d);
    await send(page, 'Over.csv', { bytes: Buffer.alloc(2 * 1024 * 1024 + 1, 97) });
    await expect.poll(async () => (await fieldError(page)).join()).toContain('Choose a file up to 2 MB.');
    expect(sheets.calls).toEqual([]);
    sheets.files.set('Fits.csv', { rows: many(1) });
    await send(page, 'Fits.csv', { bytes: Buffer.alloc(2 * 1024 * 1024, 97) });
    await expect(rows(page)).toHaveCount(1);
  });
  test('while it is sent and read the file is shown with its progress; cancel stops it, whatever comes back', async ({ d }) => {
    const { page, sheets } = d;
    await open(d);
    for (const step of ['upload', 'store', 'read', 'check'] as const) {
      const name = `At ${step}.xlsx`;
      sheets.files.set(name, { rows: many(3) });
      await send(page, 'Policy.pdf');
      await expect.poll(() => fieldError(page)).toHaveLength(1);
      sheets.hold(step);
      await send(page, name);
      await expect.poll(() => sheets.waiting(step)).toBe(1);
      expect(await fieldError(page), 'the words about the file before are gone').toEqual([]);
      const item = main(page).getByRole('listitem').filter({ hasText: name });
      await expect(item).toBeVisible();
      await expect(item.getByRole('progressbar')).toHaveCount(1);
      if (step === 'check') { sheets.release(step); await expect(rows(page)).toHaveCount(3); break; }
      const sent = sheets.calls.length;
      await main(page).getByRole('button', { name: `Cancel upload of ${name}`, exact: true }).click();
      await expect(item).toHaveCount(0);
      sheets.release(step);
      await page.waitForTimeout(300);
      expect(sheets.calls.length, `cancelled at ${step}: nothing more is sent`).toBe(sent);
      expect(await fieldError(page), 'no words after a cancel').toEqual([]);
      await expect(table(page)).toHaveCount(0);
    }
  });
  test('a slow answer about an older file never replaces a newer one', async ({ d }) => {
    const { page, sheets } = d;
    await open(d);
    for (const [step, old] of [['read', { rows: many(3) }], ['read', { code: 'BROKEN' }], ['check', { rows: many(3) }]] as const) {
      sheets.calls.length = 0;
      if (await table(page).count()) { await at(d, HOME); await at(d); }
      sheets.files.set('Old.xlsx', old as Read);
      sheets.files.set('New.xlsx', { rows: many(1, 40) });
      sheets.hold(step);
      await send(page, 'Old.xlsx');
      await expect.poll(() => sheets.waiting(step)).toBe(1);
      sheets.stopHolding(step);
      await send(page, 'New.xlsx');
      await expect(rows(page)).toHaveCount(1);
      sheets.release();
      await page.waitForTimeout(300);
      await expect(rows(page)).toHaveCount(1);
      await says(page, 'From New.xlsx. 1 row read.');
      await saysNot(page, 'Old.xlsx');
    }
    // the older rows are checked while the newer file is still being read
    await at(d, HOME); await at(d);
    sheets.hold('check'); sheets.hold('read');
    await send(page, 'Old.xlsx');
    await expect.poll(() => sheets.waiting('read')).toBe(1);
    sheets.release('read', false);
    await expect.poll(() => sheets.waiting('check')).toBe(1);
    await send(page, 'New.xlsx');
    await expect.poll(() => sheets.waiting('read')).toBe(1);
    sheets.release('check');
    await page.waitForTimeout(300);
    await expect(table(page), 'the older rows do not appear').toHaveCount(0);
    await expect(main(page).getByRole('listitem').filter({ hasText: 'New.xlsx' })).toBeVisible();
    sheets.release();
    await expect(rows(page)).toHaveCount(1);
    await says(page, 'From New.xlsx. 1 row read.');
  });
  test('the rows could not be checked the first time: its words, and "Try again" checks the same rows', async ({ d }) => {
    const { page, sheets } = d;
    await open(d);
    sheets.files.set('FAQ.xlsx', { rows: many(2) });
    sheets.trouble('check', 'error', 2);
    await send(page, 'FAQ.xlsx');
    await says(page, NOT_CHECKED);
    await expect(table(page), 'never "all ready"').toHaveCount(0);
    await button(page, 'Try again').click();
    await expect.poll(() => sheets.of('check').length).toBe(2);
    await says(page, NOT_CHECKED);
    await button(page, 'Try again').click();
    await expect(rows(page)).toHaveCount(2);
    await saysNot(page, NOT_CHECKED);
    expect(sheets.calls.map((c) => c.name), 'the file is not sent again').toEqual(['upload', 'store', 'read', 'check', 'check', 'check']);
    expect(sheets.of('check').map((c) => c.body)).toEqual([0, 1, 2].map(() => ({ rows: many(2) })));
  });
  test('the topics cannot be read: "Something went wrong" and "Try again" in place of the table', async ({ d }) => {
    const { page, sheets, api } = d;
    await open(d);
    api.trouble('topics', 'error', 20);
    sheets.files.set('FAQ.xlsx', { rows: [line(2, 'Q?', 'x', 'Parking')] });
    await send(page, 'FAQ.xlsx');
    await says(page, 'Something went wrong');
    await expect(table(page)).toHaveCount(0);
    await expect(addButton(page)).toHaveCount(0);
    api.trouble('topics', 'error', 0);
    (api as unknown as { troubles: unknown[] }).troubles.length = 0;
    await button(page, 'Try again').click();
    await expect(table(page)).toBeVisible();
    await saysNot(page, 'Something went wrong');
    await expect.poll(async () => (await options(cell(page, 'Topic, row 2'))).slice(-3)).toEqual([LEAVE, PAY, 'Bakery floor']);
  });
  test('a paused company: no choice in a menu, and at the address the heading and no file field', async ({ d }) => {
    const { page, sheets } = d;
    await open(d); // while it is not paused, the field is there
    d.w.company.answers.A.paused = true;
    await type_(page, HOME);
    await expect(h1(page)).toHaveText('Company answers');
    await expect(button(page, 'Add')).toHaveCount(0);
    await at(d);
    await expect(h1(page)).toHaveText('Check your questions and answers');
    await page.waitForTimeout(300);
    await expect(picker(page)).toHaveCount(0);
    expect(sheets.calls).toEqual([]);
  });
});

// ---------------------------------------------------------------- AC-15

test.describe('AC-15: the rows', () => {
  test.beforeEach(before);
  test('as drawn: 24 rows, two to fix, columns that were not read, each result beside its row', async ({ d }) => {
    const { page, api } = d;
    const list = many(24); list[2] = line(4, 'When is payday?', ''); list[9] = line(11, 'Where do I park?', 'Behind the shop.\nNot in front.', 'Parking'); list[1]!.answer = 'One line.\n\nAnother line.'; list[3]!.topic = '  pay AND payslips';
    await sheet(d, list, { unread: ['Owner', 'Date'] });
    await expect(h1(page)).toHaveText('Check your questions and answers');
    await says(page, 'From Our FAQ.xlsx. 24 rows read.');
    await says(page, 'These columns were not read: Owner, Date.');
    const warning = main(page).getByRole('region', { name: '2 rows need fixing' });
    await expect(warning).toContainText(`The other 22 are ready. ${FIX}`);
    expect(await table(page).locator('thead th').evaluateAll((hs) => hs.map((h) => (h.textContent ?? '').trim()))).toEqual(['Row', 'Question', 'Answer', 'Topic', 'Result']);
    expect(await results(page)).toEqual(list.map((l) => `${l.row}: ${l.row === 4 ? 'No answer' : l.row === 11 ? 'Topic not found' : 'Ready'}`));
    await expect(rowOf(page, 2)).toContainText('Question number 2?');
    await expect(rowOf(page, 2)).toContainText('Answer 2');
    await expect(rowOf(page, 2)).toContainText(PAY);
    expect(await rowOf(page, 3).getByText('One line.').evaluate((e) => (e as HTMLElement).innerText), 'line breaks are kept').toMatch(/One line\.\n\n?Another line\./);
    // a cell with a problem is a field with what the sheet says; the others are not
    expect(await table(page).locator('input, textarea, select').evaluateAll((es) => es.map((e) => `${e.tagName} ${e.getAttribute('aria-label') ?? (e as HTMLInputElement).labels?.[0]?.textContent?.trim()}`))).toEqual(['TEXTAREA Answer, row 4', 'SELECT Topic, row 11']);
    await expect(cell(page, 'Answer, row 4')).toHaveValue('');
    expect(await chosen(cell(page, 'Topic, row 11')), 'the sheet\'s own word is still there to see').toBe('Parking');
    expect((await options(cell(page, 'Topic, row 11'))).filter((o) => o !== 'Parking'), 'then the topics that are shown').toEqual([LEAVE, PAY, 'Bakery floor']);
    await expect(button(page, 'Add 22 as drafts')).toBeVisible();
    await expect(button(page, 'Cancel')).toBeVisible();
    await expect(main(page).getByRole('navigation', { name: /pages/i })).toHaveCount(0);
    await fits(page, 'the rows');
    await button(page, 'Cancel').click();
    await onList(page);
    expect([api.writes(), d.sheets.of('save')], 'cancel saves nothing').toEqual([[], []]);
  });
  test('the words for one, for none ready, and when some are there already', async ({ d }) => {
    const { page, api, sheets } = d;
    api.add({ kind: 'question', title: 'Known one?', state: 'DRAFT' });
    await open(d);
    const cases: [string, Line[], string | null, string, string | null][] = [
      ['one row, ready', many(1), null, 'From one row, ready.csv. 1 row read.', 'Add 1 as a draft'],
      ['one bad, one good', [line(2, 'A?', ''), line(3, 'B?')], '1 row needs fixing', `The other one is ready. ${FIX}`, 'Add 1 as a draft'],
      ['none ready', [line(2, 'A?', ''), line(3, 'B?', '')], '2 rows need fixing', FIX, null],
      ['some there', [line(2, 'A?', ''), line(3, 'B?'), line(4, 'C?'), line(5, 'known  ONE?')], '1 row needs fixing', `2 are ready. ${FIX}`, 'Add 2 as drafts'],
      ['all there', [line(2, 'Known one?', '', 'Parking'), line(3, 'KNOWN ONE?')], null, 'From all there.csv. 2 rows read.', null],
    ];
    for (const [name, list, warning, words, add] of cases) {
      if (await table(page).count()) { await at(d, HOME); await at(d); }
      sheets.files.set(`${name}.csv`, { rows: list });
      await send(page, `${name}.csv`);
      await expect(rows(page), name).toHaveCount(list.length);
      await says(page, words);
      if (warning) { await expect(main(page).getByRole('region', { name: warning })).toBeVisible(); expect((await text(page)).includes('The other'), name).toBe(words.startsWith('The other')); if (!add) await saysNot(page, /\b(is|are) ready\./); } else await saysNot(page, /need(s)? fixing|Fix the rows/);
      if (add) await expect(button(page, add), name).toBeVisible(); else await expect(addButton(page), name).toHaveCount(0);
      await saysNot(page, 'These columns were not read');
      if (name === 'all there') { expect(await results(page)).toEqual([`2: ${THERE}`, `3: ${THERE}`]); await expect(table(page).locator('input, textarea, select')).toHaveCount(0); }
    }
  });
  test('every problem has its own words, one lozenge for each', async ({ d }) => {
    const { page } = d;
    await sheet(d, [line(2, ''), line(3, 'A?', ''), line(4, 'q'.repeat(201)), line(5, 'B?', 'a'.repeat(20_001)), line(6, 'C?', 'x', ''), line(7, 'D?'), line(8, 'd?'), line(9, '', '', 'Parking')]);
    expect(await results(page)).toEqual(['2: No question', '3: No answer', '4: This is too long', '5: This is too long', '6: Topic not found', '7: Ready', '8: This question is on more than one row', '9: No question, No answer, Topic not found']);
    await expect(rowOf(page, 9).locator('pp-lozenge')).toHaveCount(3);
    for (const f of ['Question, row 2', 'Answer, row 3', 'Question, row 4', 'Answer, row 5', 'Topic, row 6', 'Question, row 8', 'Question, row 9', 'Answer, row 9', 'Topic, row 9']) await expect(cell(page, f), f).toBeVisible();
    await expect(cell(page, 'Question, row 8')).toHaveValue('d?');
    await expect(table(page).locator('input, textarea, select')).toHaveCount(9);
    await fits(page, 'fields on every row');
  });
  test('fixing an answer, a topic and a double question: checked again on leaving the field, counted, and the field stays', async ({ d }) => {
    const { page, sheets } = d;
    await sheet(d, [line(2, 'A?', ''), line(3, 'B?', 'x', 'Parking'), line(4, 'C?'), line(5, 'c?')]);
    await expect(button(page, 'Add 1 as a draft')).toBeVisible();
    await cell(page, 'Answer, row 2').fill('First\nand second');
    await page.waitForTimeout(200);
    expect(sheets.of('check'), 'not while HR is still typing').toHaveLength(1);
    await cell(page, 'Answer, row 2').blur();
    await expect(button(page, 'Add 2 as drafts')).toBeVisible();
    expect(sheets.of('check').at(-1)!.body.rows, 'all rows are checked again').toEqual([line(2, 'A?', 'First\nand second'), line(3, 'B?', 'x', 'Parking'), line(4, 'C?'), line(5, 'c?')]);
    await cell(page, 'Topic, row 3').selectOption({ label: LEAVE });
    await cell(page, 'Topic, row 3').blur();
    await expect(button(page, 'Add 3 as drafts')).toBeVisible();
    await type(page, 'Question, row 5', 'D?');
    await expect(button(page, 'Add 4 as drafts')).toBeVisible();
    expect(await results(page)).toEqual(['2: Ready', '3: Ready', '4: Ready', '5: Ready']);
    await saysNot(page, /fixing|leave them out/);
    await expect(cell(page, 'Answer, row 2'), 'a cell that became a field stays one').toHaveValue('First\nand second');
    expect(await chosen(cell(page, 'Topic, row 3'))).toBe(LEAVE);
    await expect(cell(page, 'Question, row 5')).toHaveValue('D?');
    const n = sheets.of('check').length;
    await cell(page, 'Question, row 5').focus(); await cell(page, 'Question, row 5').blur();
    await page.waitForTimeout(200);
    expect(sheets.of('check'), 'left unchanged: nothing is asked').toHaveLength(n);
    await type(page, 'Answer, row 2', '');
    await expect.poll(() => results(page)).toEqual(['2: No answer', '3: Ready', '4: Ready', '5: Ready']);
    await expect(button(page, 'Add 3 as drafts')).toBeVisible();
  });
  test('the add button is busy until the newest answer is in, and an older one is dropped', async ({ d }) => {
    const { page, sheets } = d;
    await sheet(d, [line(2, 'A?'), line(3, 'B?', ''), line(4, 'C?', '')]);
    sheets.hold('check');
    await type(page, 'Answer, row 3', 'x');
    await expect.poll(() => sheets.waiting('check')).toBe(1);
    expect(await isBusy(addButton(page))).toBe(true);
    await type(page, 'Answer, row 4', 'y');
    await expect.poll(() => sheets.waiting('check')).toBe(2);
    await addButton(page).evaluate((b) => (b as HTMLButtonElement).click());
    sheets.release('check', false); // the older answer: row 4 still without one
    await page.waitForTimeout(300);
    expect(await isBusy(addButton(page)), 'still waiting for the newest').toBe(true);
    await expect(cell(page, 'Answer, row 4')).toHaveValue('y');
    sheets.release('check');
    await expect(button(page, 'Add 3 as drafts')).toBeVisible();
    await expect.poll(() => isBusy(addButton(page))).toBe(false);
    expect(sheets.of('save'), 'pressed while busy: nothing sent').toEqual([]);
    // and the newer answer first, the older one after it
    sheets.hold('check');
    await type(page, 'Answer, row 3', '');
    await expect.poll(() => sheets.waiting('check')).toBe(1);
    sheets.stopHolding('check');
    await type(page, 'Answer, row 3', 'again');
    await expect.poll(() => sheets.of('check').filter((c) => c.status === 200).length).toBe(4);
    await expect.poll(() => results(page)).toEqual(['2: Ready', '3: Ready', '4: Ready']);
    sheets.release();
    await page.waitForTimeout(300);
    expect(await results(page), 'the old answer changes nothing').toEqual(['2: Ready', '3: Ready', '4: Ready']);
  });
  test('a check that fails keeps what was typed, nothing can be added until it is checked, and "Try again" checks it', async ({ d }) => {
    const { page, sheets } = d;
    await sheet(d, [line(2, 'A?'), line(3, 'B?', '')]);
    sheets.trouble('check', 'offline');
    await type(page, 'Answer, row 3', 'typed by hand');
    await says(page, NOT_CHECKED);
    await expect(cell(page, 'Answer, row 3')).toHaveValue('typed by hand');
    if (await addButton(page).count()) await addButton(page).evaluate((b) => (b as HTMLButtonElement).click());
    await page.waitForTimeout(200);
    expect(sheets.of('save')).toEqual([]);
    await button(page, 'Try again').click();
    await expect(button(page, 'Add 2 as drafts')).toBeVisible();
    await saysNot(page, NOT_CHECKED);
    expect(sheets.of('check').at(-1)!.body.rows[1].answer).toBe('typed by hand');
    expect(sheets.of('upload')).toHaveLength(1);
  });
  test('51 rows: 50 a page, the ones to fix first, and the order does not move while HR fixes; 50 rows: one page in the sheet\'s order', async ({ d }) => {
    const { page, sheets } = d;
    const list = many(51); list[29]!.answer = ''; list[50]!.topic = 'Parking';
    await sheet(d, list);
    const numbers = async () => (await results(page)).map((r) => Number(r.split(':')[0]));
    const order = [31, 52, ...list.map((l) => l.row).filter((r) => r !== 31 && r !== 52)];
    expect(await numbers()).toEqual(order.slice(0, 50));
    await expect(main(page).getByRole('region', { name: '2 rows need fixing' })).toContainText('The other 49 are ready.');
    await fits(page, 'two pages');
    await type(page, 'Answer, row 31', 'Fixed');
    await expect(button(page, 'Add 50 as drafts')).toBeVisible();
    expect(await numbers(), 'nothing jumps').toEqual(order.slice(0, 50));
    const next = main(page).getByRole('navigation', { name: /pages/i });
    await next.getByRole('link', { name: 'Next page' }).or(next.getByRole('button', { name: 'Next page' })).click();
    await expect.poll(numbers).toEqual(order.slice(50));
    await expect(button(page, 'Add 50 as drafts'), 'counts both pages').toBeVisible();
    await button(page, 'Add 50 as drafts').click();
    await onList(page);
    expect(sheets.of('save').map((c) => c.body.rows.map((r: Line) => r.row).sort((a: number, b: number) => a - b)), 'both pages are sent').toEqual([list.map((l) => l.row).filter((r) => r !== 52)]);
    await at(d);
    const fifty = many(50, 100); fifty[40]!.answer = '';
    sheets.files.set('Fifty.xlsx', { rows: fifty });
    await send(page, 'Fifty.xlsx');
    await expect(rows(page)).toHaveCount(50);
    expect(await numbers()).toEqual(fifty.map((l) => l.row));
    await expect(main(page).getByRole('navigation', { name: /pages/i })).toHaveCount(0);
  });
  test('page code in a cell, a heading or the name of the file is shown as typed and never runs', async ({ d }) => {
    const { page } = d;
    const code = '<img src=x onerror="window.__ran=1"><b>bold</b>';
    await sheet(d, [line(2, code, `${code}\n=1+1`), line(3, `=1+1 ${code}`, '', code), line(4, '=HYPERLINK("https://made.example")', "'=cmd|x", PAY)], { unread: [code] }, `${code}.xlsx`.replace(/\//g, '-'));
    await says(page, `From ${`${code}.xlsx`.replace(/\//g, '-')}. 3 rows read.`);
    await says(page, `These columns were not read: ${code}.`);
    await expect(rowOf(page, 2)).toContainText(code);
    await expect(rowOf(page, 2)).toContainText('=1+1');
    await expect(rowOf(page, 4)).toContainText('=HYPERLINK("https://made.example")');
    await expect(rowOf(page, 4)).toContainText("'=cmd|x");
    expect(await chosen(cell(page, 'Topic, row 3'))).toBe(code);
    await page.waitForTimeout(200);
    expect(await page.evaluate(() => (window as unknown as { __ran?: number }).__ran ?? 0)).toBe(0);
    await expect(main(page).locator('img[src="x"], a[href*="made.example"]')).toHaveCount(0);
    await fits(page, 'long words');
  });
});

// ---------------------------------------------------------------- AC-16

test.describe('AC-16: adding', () => {
  test.beforeEach(before);
  test('only the ready rows are sent, once, after the press; then Company answers with the new ones on top', async ({ d }) => {
    const { page, sheets, api } = d;
    api.add({ kind: 'question', title: 'Known one?' });
    await sheet(d, [line(2, 'A?', 'Yes\n=1+1'), line(3, 'B?', ''), line(4, 'Known one?'), line(5, 'C?')]);
    await page.waitForTimeout(300);
    expect(sheets.of('save'), 'nothing before the press').toEqual([]);
    sheets.hold('save');
    await button(page, 'Add 2 as drafts').evaluate((b) => { (b as HTMLButtonElement).click(); (b as HTMLButtonElement).click(); });
    await expect.poll(() => sheets.of('save').length).toBe(1);
    await expect.poll(() => isBusy(addButton(page))).toBe(true);
    await addButton(page).evaluate((b) => (b as HTMLButtonElement).click());
    await page.waitForTimeout(300);
    expect(sheets.of('save').map((c) => c.body)).toEqual([{ rows: [line(2, 'A?', 'Yes\n=1+1'), line(5, 'C?')] }]);
    sheets.release();
    await onList(page);
    await expect.poll(async () => (await main(page).locator('table tbody tr a').allTextContents()).map((t) => t.trim())).toEqual(['A?', 'C?', 'Known one?']);
    await expect(main(page).locator('table tbody tr').first()).toContainText('Draft');
  });
  test('one that fails keeps everything, and the next press sends the same rows', async ({ d }) => {
    const { page, sheets } = d;
    await sheet(d, [line(2, 'A?', ''), line(3, 'B?')]);
    await type(page, 'Answer, row 2', 'By hand');
    await expect(button(page, 'Add 2 as drafts')).toBeVisible();
    for (const what of ['error', 'offline'] as const) {
      sheets.trouble('save', what);
      const n = sheets.of('save').length;
      await button(page, 'Add 2 as drafts').click();
      await expect.poll(() => sheets.of('save').length).toBe(n + 1);
      await says(page, NOT_SAVED);
      await expect(cell(page, 'Answer, row 2')).toHaveValue('By hand');
      await expect(page).toHaveURL(HERE);
      await expect.poll(() => isBusy(addButton(page))).toBe(false);
    }
    await fits(page, 'after a failure');
    await button(page, 'Add 2 as drafts').click();
    await onList(page);
    const sent = sheets.of('save').map((c) => JSON.stringify(c.body));
    expect([sent.length, new Set(sent).size]).toEqual([3, 1]);
  });
  test('rows that changed since: the new results are shown, nothing was added, and HR can fix them here', async ({ d }) => {
    const { page, sheets, api } = d;
    await sheet(d, [line(2, 'A?', 'x', LEAVE), line(3, 'B?'), line(4, 'C?')]);
    api.topics = api.topics.map((t) => (t.id === 'leave' ? { ...t, shown: false } : t));
    api.add({ kind: 'question', title: 'C?', state: 'DRAFT' });
    await button(page, 'Add 3 as drafts').click();
    await expect.poll(() => results(page)).toEqual(['2: Topic not found', '3: Ready', `4: ${THERE}`]);
    await expect(page).toHaveURL(HERE);
    await expect(main(page).getByRole('region', { name: '1 row needs fixing' })).toBeVisible();
    expect(api.items).toHaveLength(1);
    await expect(cell(page, 'Topic, row 2')).toBeVisible();
    await cell(page, 'Topic, row 2').selectOption({ label: PAY });
    await cell(page, 'Topic, row 2').blur();
    await button(page, 'Add 2 as drafts').click();
    await onList(page);
    expect(sheets.of('save').at(-1)!.body.rows.map((r: Line) => r.row)).toEqual([2, 3]);
  });
  test('not enough room: its line and no add button, from the check and from the press; exactly enough is fine', async ({ d }) => {
    const { page, sheets, api } = d;
    sheets.others = 998;
    await sheet(d, many(3));
    await says(page, NO_ROOM);
    await expect(addButton(page)).toHaveCount(0);
    await expect(button(page, 'Cancel')).toBeVisible();
    await fits(page, 'no room');
    await at(d, HOME); await at(d);
    sheets.files.set('Two.xlsx', { rows: many(2) });
    await send(page, 'Two.xlsx');
    await expect(button(page, 'Add 2 as drafts')).toBeVisible();
    await saysNot(page, NO_ROOM);
    sheets.others = 999;
    await button(page, 'Add 2 as drafts').click();
    await says(page, NO_ROOM);
    await expect(addButton(page)).toHaveCount(0);
    await expect(page).toHaveURL(HERE);
    expect(api.items).toEqual([]);
  });
});

// ---------------------------------------------------------------- AC-17

test.describe('AC-17: on the test system', () => {
  test('AC-17 @pepla-dev Marula Foods: HR uploads a fixed sheet of two rows on the page and adds them once; the same sheet again finds both already there, one of each', async ({ page, signIn }, testInfo) => {
    test.skip(!ON_DEV, 'Runs on the test system only.');
    test.skip(testInfo.project.name !== 'desktop-1280', 'Runs once: two widths would add the same rows at the same time.');
    test.setTimeout(6 * 60_000);
    const login = { email: process.env['E2E_HR_FACTORY_EMAIL'] ?? '', password: process.env['E2E_HR_FACTORY_PASSWORD'] ?? '' };
    expect(!!login.email && !!login.password, 'the Marula Foods HR sign-in is loaded (load-e2e-logins.py)').toBe(true);
    const token = watchIdToken(page);
    await signIn.open();
    await signIn.signInAs(login);
    await expect.poll(token, { message: 'the sign-in hands over an ID token', timeout: 60_000 }).not.toBe('');
    await expect(page.getByRole('main').first()).toBeVisible({ timeout: 60_000 });
    const ask = async (path: string): Promise<{ status: number; body: any }> => {
      const r = await page.request.get(`${devEmployeesApi()}/v1/help-desk${path}`, { headers: { Authorization: `Bearer ${token()}` } });
      return { status: r.status(), body: await r.json().catch(() => null) };
    };
    const TOPIC = 'Something else';
    const topics = await ask('/settings/topics');
    expect(topics.status, `the topics of Marula Foods can be read; if not, its help desk is off or paused: ${JSON.stringify(topics.body)}`).toBe(200);
    expect((topics.body.value.topics as { name: string; shown: boolean }[]).filter((t) => t.shown).map((t) => t.name), `Marula Foods shows the topic "${TOPIC}", which the sheet names`).toContain(TOPIC);

    const questions = ['NH-464 check: is the first row read?', 'NH-464 check: is the second row read?'];
    const bytes = listed(...questions.map((q, i) => [q, `Made by the NH-464 check, row ${i + 2}. It stays a draft.`, TOPIC]));
    const found = async (): Promise<string[]> => {
      const r = await ask(`/hr/items?q=${encodeURIComponent('NH-464 check')}`);
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      return (r.body.items as { title: string }[]).map((i) => i.title).filter((t) => questions.includes(t)).sort();
    };
    const take = async (): Promise<string[]> => {
      await hop(page, HERE);
      await expect(h1(page)).toHaveText('Check your questions and answers', { timeout: 30_000 });
      await picker(page).setInputFiles({ name: 'NH-464 check.xlsx', mimeType: XLSX, buffer: bytes });
      await expect(rows(page), 'the real store took the file and the deployed reader read it').toHaveCount(2, { timeout: 90_000 });
      for (const q of questions) await expect(rows(page).filter({ hasText: q })).toHaveCount(1);
      return (await results(page)).map((r) => r.replace(/^\d+: /, ''));
    };
    const first = await take();
    for (const r of first) expect(['Ready', THERE], 'ready, or there from an earlier run').toContain(r);
    const ready = first.filter((r) => r === 'Ready').length;
    if (ready) {
      await button(page, ready === 1 ? 'Add 1 as a draft' : `Add ${ready} as drafts`).click();
      await expect(page).toHaveURL((u) => u.pathname === HOME, { timeout: 60_000 });
    } else await hop(page, HOME);
    await expect(h1(page)).toHaveText('Company answers', { timeout: 30_000 });
    expect(await found(), 'one of each').toEqual([...questions].sort());
    expect(await take(), 'the same sheet again').toEqual([THERE, THERE]);
    await expect(addButton(page)).toHaveCount(0);
    expect(await found(), 'still one of each').toEqual([...questions].sort());
  });
});
