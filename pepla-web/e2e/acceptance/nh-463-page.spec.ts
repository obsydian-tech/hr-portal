import type { Locator, Page } from '@playwright/test';
import { ON_DEV, expect } from './support/fixtures';
import { P, enter, hop, signOutInApp, test as base, type World } from './support/nh-459/world';
import { inSight, sideways } from './support/nh-380-page/team';
import { watchErrors } from './support/rec-ui/harness';
import { AskFake, one, row, type Row } from './support/nh-462/ask-fake';
import { DocsFake, FILES, PDF, WORD, type DocFile, type Seen } from './support/nh-463/docs-fake';

/**
 * NH-463 (HD-06): Add a document, "Replaces", and the document on the other pages, at 1280 and at 390 (AC-14 to AC-16). No AWS and no AI:
 * support/nh-463/docs-fake.ts answers HR's calls, the upload, the store and the file links in the browser as spec section 4 fixes them (nh-463.spec.ts
 * proves the real server does the same), and support/nh-462/ask-fake.ts answers the staff search. The words are those of spec sections 6 and 9, and
 * no others. Where the spec is silent, what these tests settle is in cards/nh-463.md (T-463.n).
 */
type Desk = { w: World; page: Page; api: DocsFake; ask: AskFake };
const test = base.extend<{ d: Desk }>({
  d: async ({ w, page, context }, use) => {
    if (ON_DEV) return use(null as unknown as Desk);
    const ask = new AskFake();
    await ask.install(context);
    const api = new DocsFake();
    await api.install(context);
    w.desk.mode = 'open-200';
    const errors = watchErrors(page);
    await use({ w, page, api, ask });
    api.letGo();
    ask.letGo();
    expect(errors, 'nothing goes wrong in the page').toEqual([]);
  },
});
test.beforeEach(() => { test.skip(ON_DEV, 'Runs before merge, with the stand-ins.'); });

const HOME = '/help-desk/answers';
const NEW = `${HOME}/new/document`;
const LINE = 'Employees can search the words inside it.';
const W1 = 'Employees can open it, but the search cannot see inside.';
const HINT = 'PDF or Word. We refuse files with a password.';
const READY = 'Checked and ready';
const REQUIRED = 'This is required';
const REFUSED = (name: string) => `${name} couldn't be accepted. Save it as a new PDF and upload it again.`;
const TOO_BIG = 'This file is 12.4 MB. Choose a file up to 10 MB.';
const NOT_SENT = 'The file could not be uploaded. Try again.';
const NOT_OPENED = 'The document could not be opened. Try again.';
const NO_TAB = 'If no new tab opened, use this link.';
const NOT_SAVED = 'This could not be saved. Your changes are still here. Try again.';
const CHANGED = 'Someone else changed this. Here is the latest.';
const WENT_WRONG = 'Something went wrong';
const KB = 1024;
const main = (page: Page): Locator => page.locator('main');
const h1 = (page: Page): Locator => page.locator('main h1:not([data-before])');
const box = (page: Page, name: string): Locator => main(page).getByRole('textbox', { name, exact: true });
const choice = (page: Page, name: string): Locator => main(page).getByRole('combobox', { name, exact: true });
const button = (page: Page, name: string): Locator => main(page).getByRole('button', { name, exact: true });
const words = (page: Page, text: string): Locator => main(page).getByText(text, { exact: true });
/** The file input of "File": the one the "Choose file" button opens. */
const picker = (page: Page): Locator => main(page).locator('input[type="file"]');
const fileField = (page: Page): Locator => main(page).locator('pp-field:has(input[type="file"])');
const fileError = (page: Page): Promise<string> => picker(page).evaluate((e) => (e.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean).map((i) => document.getElementById(i)?.textContent?.trim() ?? '').filter((t) => t !== 'PDF or Word. We refuse files with a password.').join(' '));
const errorOf = (field: Locator): Promise<string> => field.evaluate((e) => (e.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean).map((i) => document.getElementById(i)?.textContent?.trim() ?? '').join(' '));
const options = (l: Locator): Promise<string[]> => l.locator('option').evaluateAll((os) => os.map((o) => (o.textContent ?? '').replace(/\u00a0/g, ' ').trim()));
const chosen = (l: Locator): Promise<string> => l.evaluate((s) => ((s as HTMLSelectElement).selectedOptions[0]?.textContent ?? '').replace(/\u00a0/g, ' ').trim());
const pdf = (name: string, size: number) => ({ name, mimeType: PDF, buffer: Buffer.alloc(size, 0x41) });
const docx = (name: string, size: number) => ({ name, mimeType: WORD, buffer: Buffer.alloc(size, 0x42) });
async function pickWho(page: Page, name: string): Promise<void> {
  await main(page).getByRole('group', { name: 'Who can see it' }).getByText(name, { exact: true }).click();
  await expect(main(page).getByRole('radio', { name, exact: true })).toBeChecked();
}
const who = (page: Page): Promise<string> => main(page).getByRole('group', { name: 'Who can see it' }).locator('input:checked').evaluate((i) => (i.closest('label')?.textContent ?? document.querySelector(`label[for="${i.id}"]`)?.textContent ?? '').trim());
async function at(d: Desk, path: string): Promise<void> {
  if (new URL(d.page.url()).pathname.startsWith(HOME) && path !== HOME) { await hop(d.page, HOME); await expect(h1(d.page)).toHaveText('Company answers'); }
  await hop(d.page, path);
  await expect(h1(d.page)).toHaveCount(1);
}
async function newDoc(d: Desk): Promise<void> {
  await enter(d.w, P.hr);
  await at(d, NEW);
  await expect(h1(d.page)).toHaveText('Add a document');
  await expect(choice(d.page, 'Topic')).toBeVisible();
}
/** Picks a file and waits until it is checked and ready. */
async function ready(page: Page, f: { name: string; mimeType: string; buffer: Buffer }): Promise<void> {
  await picker(page).setInputFiles(f);
  await expect(words(page, READY)).toBeVisible();
}
async function fill(page: Page, title = 'Leave policy 2027'): Promise<void> {
  await box(page, 'Title').fill(title);
  await choice(page, 'Topic').selectOption({ label: 'Leave and sick days' });
}
const backOnList = async (page: Page): Promise<void> => { await expect(page).toHaveURL((u) => u.pathname === HOME); await expect(h1(page)).toHaveText('Company answers'); };
async function fits(page: Page, what: string): Promise<void> {
  expect(await sideways(page), `${what}: nothing off the side`).toBeLessThanOrEqual(0);
  await inSight(page, h1(page), `${what}: the heading`);
  // The file input is drawn as its "Choose file" label, which is checked as a button of its own.
  for (const b of [...await main(page).getByRole('button').all(), ...await main(page).locator('label.pp-file-upload__browse').all()]) if (await b.isVisible() && await b.evaluate((e) => e.tagName !== 'INPUT')) await inSight(page, b, `${what}: "${(await b.innerText()).trim() || await b.getAttribute('aria-label')}"`);
}
/** The writes of the answers, without the upload's own. */
const saves = (api: DocsFake): Seen[] => api.of('create', 'save', 'publish', 'unpublish');

// ---------------------------------------------------------------- AC-14

test.describe('AC-14: Add a document', () => {
  test('the page as drawn: words, the empty form, nothing chosen in "Replaces"', async ({ d }) => {
    const { page } = d;
    await newDoc(d);
    await expect(page).toHaveTitle(/^Add a document · /);
    await expect(main(page).getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'Company answers' }).or(main(page).getByRole('link', { name: 'Company answers', exact: true }))).toHaveCount(1);
    await expect(words(page, LINE)).toBeVisible();
    await expect(words(page, W1)).toHaveCount(0);
    await expect(main(page).locator('.pp-field__label').filter({ hasText: /^File$/ })).toHaveCount(1);
    await expect(words(page, HINT)).toBeVisible();
    await expect(main(page).getByText('Choose file', { exact: true })).toBeVisible();
    await expect(box(page, 'Title')).toHaveValue('');
    await expect(choice(page, 'Topic')).toBeVisible();
    await expect(main(page).getByRole('group', { name: 'Who can see it' })).toBeVisible();
    await expect(choice(page, 'Check it again on')).toBeVisible();
    const replaces = main(page).getByRole('combobox', { name: /^Replaces/ });
    await expect(replaces).toBeVisible();
    await expect(main(page).locator('.pp-field__label').filter({ hasText: 'Replaces' })).toHaveText(/^Replaces\s*\(optional\)$/);
    expect(await chosen(replaces), 'nothing chosen at first').toBe('');
    await expect(button(page, 'Save as a draft')).toBeVisible();
    await expect(button(page, 'Publish')).toBeVisible();
    await expect(main(page)).not.toContainText('Coming soon');
    await fits(page, 'Add a document');
  });

  test('a PDF: its own progress with cancel while sending, then name, "6 pages, 310 KB", "Checked and ready" and remove', async ({ d }) => {
    const { page, api } = d;
    await newDoc(d);
    api.hold((s) => s.name === 'store');
    await picker(page).setInputFiles(pdf('leave-policy.pdf', 310 * KB));
    const cancel = button(page, 'Cancel upload of leave-policy.pdf');
    await expect(cancel).toBeVisible();
    await expect(main(page).getByRole('progressbar', { name: 'Uploading leave-policy.pdf' }).or(main(page).locator('progress[aria-label="Uploading leave-policy.pdf"]'))).toHaveCount(1);
    await fits(page, 'while sending');
    api.letGo();
    await expect(words(page, READY)).toBeVisible();
    await expect(main(page).getByText('leave-policy.pdf', { exact: true })).toBeVisible();
    await expect(main(page).getByText('6 pages, 310 KB', { exact: true })).toBeVisible();
    await expect(button(page, 'Remove leave-policy.pdf')).toBeVisible();
    await expect(cancel).toHaveCount(0);
    const [up] = api.of('upload');
    expect(up!.body, 'the upload asked for').toMatchObject({ for: 'document', name: 'leave-policy.pdf', type: PDF, size: 310 * KB });
    expect(up!.body.request_id).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
    const [sent] = api.of('store');
    expect([sent!.path, sent!.headers['content-type'], sent!.body], 'the file goes to the link it was given, with its headers').toEqual([`/in/${api.uploads[0]!.id}`, PDF, 310 * KB]);
    expect(api.of('check').map((c) => c.id)).toEqual([api.uploads[0]!.id]);
    await fits(page, 'a file checked and ready');
  });

  test('one page is "1 page", a Word file shows its size only', async ({ d }) => {
    const { page, api } = d;
    await newDoc(d);
    api.verdicts.set('one.pdf', { pages: 1 });
    await ready(page, pdf('one.pdf', 12 * KB));
    await expect(main(page).getByText('1 page, 12 KB', { exact: true })).toBeVisible();
    await ready(page, docx('rules.docx', 310 * KB));
    await expect(main(page).getByText('310 KB', { exact: true })).toBeVisible();
    await expect(main(page).getByText(/pages?,/)).toHaveCount(0);
    expect(api.of('upload').at(-1)!.body).toMatchObject({ name: 'rules.docx', type: WORD });
  });

  test('a file without words: W-1 in place of the search line', async ({ d }) => {
    const { page, api } = d;
    await newDoc(d);
    api.verdicts.set('scan.pdf', { has_words: false });
    await ready(page, pdf('scan.pdf', 40 * KB));
    await expect(words(page, W1)).toBeVisible();
    await expect(words(page, LINE)).toHaveCount(0);
    await button(page, 'Remove scan.pdf').click();
    await ready(page, pdf('words.pdf', 40 * KB));
    await expect(words(page, LINE)).toBeVisible();
    await expect(words(page, W1)).toHaveCount(0);
  });

  test('each thing that goes wrong has its line, under "File", and the rest of the form stays filled in', async ({ d }) => {
    const { page, api } = d;
    await newDoc(d);
    await fill(page);
    await pickWho(page, 'Only HR');
    api.verdicts.set('macro.pdf', { refused: 'RISKY' });
    const cases: [string, () => void, { name: string; mimeType: string; buffer: Buffer }, string, boolean][] = [
      ['refused by our check', () => undefined, pdf('macro.pdf', 20 * KB), REFUSED('macro.pdf'), true],
      ['not PDF or Word', () => undefined, { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('x') }, REFUSED('notes.txt'), false],
      ['a sheet', () => undefined, { name: 'staff.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from('x') }, REFUSED('staff.xlsx'), false],
      ['over 10 MB', () => undefined, pdf('big.pdf', 13_002_342), TOO_BIG, false],
      ['the upload call fails', () => api.trouble('upload'), pdf('a.pdf', KB), NOT_SENT, true],
      ['the upload call is offline', () => api.trouble('upload', 'offline'), pdf('a.pdf', KB), NOT_SENT, true],
      ['sending to the store fails', () => api.trouble('store', { status: 403, error: 'AccessDenied' }), pdf('b.pdf', KB), NOT_SENT, true],
      ['the check fails', () => api.trouble('check'), pdf('c.pdf', KB), NOT_SENT, true],
      ['no file there (NO_FILE)', () => api.trouble('check', { status: 409, error: 'NO_FILE' }), pdf('d.pdf', KB), NOT_SENT, true],
      ['the upload is gone (UPLOAD_GONE)', () => api.trouble('check', { status: 409, error: 'UPLOAD_GONE' }), pdf('e.pdf', KB), NOT_SENT, true],
    ];
    for (const [what, set, file, line, calls] of cases) {
      const before = api.of('upload').length;
      set();
      await picker(page).setInputFiles(file);
      await expect.poll(() => fileError(page), what).toBe(line);
      await expect(fileField(page).getByText(line, { exact: true }), `${what}: shown under "File"`).toBeVisible();
      await expect(words(page, READY), what).toHaveCount(0);
      expect(api.of('upload').length - before, `${what}: ${calls ? 'one upload' : 'no upload is asked for'}`).toBe(calls ? 1 : 0);
      await expect(box(page, 'Title'), `${what}: the title stays`).toHaveValue('Leave policy 2027');
      expect(await chosen(choice(page, 'Topic')), `${what}: the topic stays`).toBe('Leave and sick days');
      await expect(main(page).getByRole('radio', { name: 'Only HR', exact: true }), `${what}: who can see it stays`).toBeChecked();
      await fits(page, what);
    }
    await ready(page, pdf('good.pdf', KB));
    expect(await fileError(page), 'a good file clears the line').toBe('');
    await expect(box(page, 'Title')).toHaveValue('Leave policy 2027');
    expect(saves(api), 'nothing was saved on the way').toEqual([]);
  });

  test('until a file is ready the two buttons only point to "File"', async ({ d }) => {
    const { page, api } = d;
    await newDoc(d);
    await fill(page);
    for (const name of ['Save as a draft', 'Publish']) {
      await button(page, name).click();
      await expect.poll(() => fileError(page), name).toBe(REQUIRED);
      await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest('.pp-field')?.querySelector('input[type="file"]')), `${name}: the cursor goes to "File"`).toBe(true);
    }
    api.hold((s) => s.name === 'check');
    await picker(page).setInputFiles(pdf('slow.pdf', KB));
    await expect(button(page, 'Cancel upload of slow.pdf')).toBeVisible();
    await button(page, 'Publish').click();
    await expect.poll(() => fileError(page), 'while it is being checked').toBe(REQUIRED);
    api.letGo();
    await expect(words(page, READY)).toBeVisible();
    await expect.poll(() => fileError(page)).toBe('');
    expect(saves(api), 'nothing saved').toEqual([]);
    await expect(box(page, 'Title')).toHaveValue('Leave policy 2027');
  });

  test('remove and choose again: a new upload with a new request_id, and that file is the one saved', async ({ d }) => {
    const { page, api } = d;
    await newDoc(d);
    await fill(page);
    await ready(page, pdf('first.pdf', KB));
    await button(page, 'Remove first.pdf').click();
    await expect(main(page).getByText('first.pdf', { exact: true })).toHaveCount(0);
    await expect(words(page, READY)).toHaveCount(0);
    await button(page, 'Save as a draft').click();
    await expect.poll(() => fileError(page), 'a removed file is no file').toBe(REQUIRED);
    expect(saves(api)).toEqual([]);
    await ready(page, pdf('second.pdf', 2 * KB));
    const ids = api.of('upload').map((u) => u.body.request_id);
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size, 'each file its own request_id').toBe(2);
    await button(page, 'Save as a draft').click();
    await backOnList(page);
    const [made] = api.of('create');
    expect(made!.body.upload_id).toBe(api.uploads.find((u) => u.name === 'second.pdf')!.id);
    expect(api.writes(), 'a draft is saved, nothing published').toEqual(['create']);
  });

  test('a slow first answer after a second file never replaces the second', async ({ d }) => {
    const { page, api } = d;
    await newDoc(d);
    await fill(page);
    api.hold((s) => s.name === 'check' && s.id === api.uploads.find((u) => u.name === 'old.pdf')?.id);
    await picker(page).setInputFiles(pdf('old.pdf', KB));
    await expect.poll(() => api.waiting()).toBe(1);
    await ready(page, pdf('new.pdf', 3 * KB));
    api.letGo();
    await expect.poll(() => api.of('check').filter((c) => c.status === 200).length).toBe(2);
    await page.waitForTimeout(300);
    await expect(main(page).getByText('new.pdf', { exact: true })).toBeVisible();
    await expect(main(page).getByText('old.pdf', { exact: true })).toHaveCount(0);
    await button(page, 'Publish').click();
    await backOnList(page);
    expect(api.of('create')[0]!.body.upload_id, 'the newer file is saved').toBe(api.uploads.find((u) => u.name === 'new.pdf')!.id);
  });

  test('Publish: one new document, with the upload in place of words, then published; a double tap does it once', async ({ d }) => {
    const { page, api } = d;
    await newDoc(d);
    await fill(page);
    await pickWho(page, 'One department');
    await choice(page, 'Department').selectOption({ label: 'Packing' });
    await ready(page, pdf('leave-policy.pdf', 310 * KB));
    api.hold((s) => s.name === 'create');
    await button(page, 'Publish').dblclick();
    await expect(button(page, 'Publish')).toHaveAttribute('aria-busy', 'true');
    api.letGo();
    await backOnList(page);
    expect(api.writes()).toEqual(['create', 'publish']);
    const body = api.of('create')[0]!.body;
    expect(Object.keys(body).sort()).toEqual(['audience', 'kind', 'request_id', 'review_on', 'title', 'topic_id', 'upload_id']);
    expect(body).toMatchObject({ kind: 'document', title: 'Leave policy 2027', topic_id: 'leave', audience: { kind: 'department', department: 'Packing' }, upload_id: api.uploads[0]!.id });
    expect(api.items[0]!.versions[0]!.file).toMatchObject({ name: 'leave-policy.pdf', pages: 6 });
    expect(api.items[0]!.state).toBe('PUBLISHED');
  });

  test('a save that fails keeps the form and the file; trying again saves it', async ({ d }) => {
    const { page, api } = d;
    await newDoc(d);
    await fill(page);
    await ready(page, pdf('leave-policy.pdf', KB));
    api.trouble('create');
    await button(page, 'Publish').click();
    await expect(main(page).getByRole('alert').filter({ hasText: NOT_SAVED })).toBeVisible();
    await expect(box(page, 'Title')).toHaveValue('Leave policy 2027');
    await expect(words(page, READY)).toBeVisible();
    await expect(button(page, 'Publish')).not.toHaveAttribute('aria-busy', 'true');
    await button(page, 'Publish').click();
    await backOnList(page);
    expect(api.writes()).toEqual(['create', 'create', 'publish']);
    expect(api.of('upload'), 'the file is not sent again').toHaveLength(1);
    expect(api.of('create').map((c) => c.body.request_id)[0]).toBe(api.of('create')[1]!.body.request_id);
  });

  test('the title is checked as in NH-461\'s forms', async ({ d }) => {
    const { page, api } = d;
    await newDoc(d);
    await choice(page, 'Topic').selectOption({ label: 'Leave and sick days' });
    await ready(page, pdf('a.pdf', KB));
    await button(page, 'Publish').click();
    await expect.poll(() => errorOf(box(page, 'Title'))).toBe(REQUIRED);
    await box(page, 'Title').fill('x'.repeat(201));
    await button(page, 'Publish').click();
    await expect.poll(() => errorOf(box(page, 'Title'))).toBe('This is too long');
    expect(saves(api)).toEqual([]);
  });
});

// ---------------------------------------------------------------- AC-15

test.describe('AC-15: Replaces', () => {
  test('choosing an "Only HR" document sets "Only HR" and its topic; Publish is one PUT on it, then publish, and no take off', async ({ d }) => {
    const { page, api } = d;
    api.add({ id: 'itm_open', title: 'Open policy' });
    const hrOnly = api.add({ id: 'itm_hronly', title: 'Disciplinary code', topic_id: 't-old', audience: { kind: 'hr' } });
    api.add({ id: 'itm_art', kind: 'article', title: 'An article, not a document' });
    await newDoc(d);
    const replaces = main(page).getByRole('combobox', { name: /^Replaces/ });
    await expect.poll(() => options(replaces).then((o) => o.filter(Boolean))).toEqual(['Open policy', 'Disciplinary code']);
    await expect(main(page).getByRole('radio', { name: 'Everyone', exact: true })).toBeChecked();
    await replaces.selectOption({ label: 'Disciplinary code' });
    await expect(main(page).getByRole('radio', { name: 'Only HR', exact: true }), 'its own "Who can see it"').toBeChecked();
    await expect.poll(() => chosen(choice(page, 'Topic')), 'its own topic, a hidden one too').toBe('Old topic');
    await box(page, 'Title').fill('Disciplinary code 2027');
    await ready(page, pdf('code-2027.pdf', KB));
    await button(page, 'Publish').click();
    await backOnList(page);
    expect(api.writes(), 'one PUT, one publish').toEqual(['save', 'publish']);
    const put = api.of('save')[0]!;
    expect([put.id, put.body.version, put.body.upload_id, put.body.audience, put.body.topic_id, put.body.kind]).toEqual(['itm_hronly', 1, api.uploads[0]!.id, { kind: 'hr' }, 't-old', 'document']);
    expect(api.of('publish')[0]!.id).toBe('itm_hronly');
    expect(api.of('create'), 'no new document').toEqual([]);
    expect([hrOnly.versions.length, hrOnly.state, hrOnly.published_version]).toEqual([2, 'PUBLISHED', 2]);
  });

  test('a department document sets that department; HR can change it after', async ({ d }) => {
    const { page, api } = d;
    api.add({ id: 'itm_pack', title: 'Packing rules', topic_id: 'pay', audience: { kind: 'department', department: 'Packing' } });
    await newDoc(d);
    await main(page).getByRole('combobox', { name: /^Replaces/ }).selectOption({ label: 'Packing rules' });
    await expect(main(page).getByRole('radio', { name: 'One department', exact: true })).toBeChecked();
    await expect.poll(() => chosen(choice(page, 'Department'))).toBe('Packing');
    await expect.poll(() => chosen(choice(page, 'Topic'))).toBe('Pay and payslips');
    await pickWho(page, 'Everyone');
    await box(page, 'Title').fill('Packing rules 2027');
    await ready(page, pdf('p.pdf', KB));
    await button(page, 'Publish').click();
    await backOnList(page);
    expect(api.of('save')[0]!.body.audience).toEqual({ kind: 'all' });
  });

  test('Save as a draft is one PUT and nothing else: staff keep the old file', async ({ d }) => {
    const { page, api } = d;
    const live = api.add({ id: 'itm_live', title: 'Leave policy' });
    await newDoc(d);
    await main(page).getByRole('combobox', { name: /^Replaces/ }).selectOption({ label: 'Leave policy' });
    await expect.poll(() => api.of('get').length).toBe(1);
    await box(page, 'Title').fill('Leave policy 2027');
    await ready(page, pdf('new-leave.pdf', KB));
    await button(page, 'Save as a draft').click();
    await backOnList(page);
    expect(api.writes(), 'no take off').toEqual(['save']);
    expect([live.state, live.published_version, live.versions.length]).toEqual(['PUBLISHED', 1, 2]);
  });

  test('more than 100 documents: every one can be chosen', async ({ d }) => {
    const { page, api } = d;
    for (let i = 1; i <= 103; i++) api.add({ id: `itm_d${String(i).padStart(3, '0')}`, title: `Policy ${i}` });
    await newDoc(d);
    const replaces = main(page).getByRole('combobox', { name: /^Replaces/ });
    await expect.poll(() => options(replaces).then((o) => o.filter(Boolean).length)).toBe(103);
    expect((await options(replaces)).filter(Boolean)).toEqual(Array.from({ length: 103 }, (_, i) => `Policy ${i + 1}`));
    const lists = api.of('list').filter((c) => c.query['kind'] === 'document');
    expect(lists.map((c) => [c.query['page_size'], c.query['page'] ?? '1'])).toEqual([['100', '1'], ['100', '2']]);
    await replaces.selectOption({ label: 'Policy 103' });
    await expect.poll(() => api.of('get').map((c) => c.id)).toEqual(['itm_d103']);
  });

  test('if reading the chosen document fails: "Something went wrong" and "Try again", and saving waits', async ({ d }) => {
    const { page, api } = d;
    api.add({ id: 'itm_hronly', title: 'Disciplinary code', audience: { kind: 'hr' } });
    await newDoc(d);
    await box(page, 'Title').fill('Disciplinary code 2027');
    await ready(page, pdf('c.pdf', KB));
    api.trouble('get');
    await main(page).getByRole('combobox', { name: /^Replaces/ }).selectOption({ label: 'Disciplinary code' });
    await expect(words(page, WENT_WRONG)).toBeVisible();
    await button(page, 'Publish').click();
    await button(page, 'Save as a draft').click();
    await page.waitForTimeout(500);
    expect(saves(api), 'nothing is saved while the document is not read').toEqual([]);
    await expect(main(page).getByRole('radio', { name: 'Everyone', exact: true })).toBeChecked();
    await button(page, 'Try again').click();
    await expect(main(page).getByRole('radio', { name: 'Only HR', exact: true })).toBeChecked();
    await expect(words(page, WENT_WRONG)).toHaveCount(0);
    await button(page, 'Publish').click();
    await backOnList(page);
    expect(api.writes()).toEqual(['save', 'publish']);
    expect(api.of('save')[0]!.body.audience).toEqual({ kind: 'hr' });
  });

  test('someone else changed it first (409): NH-461\'s line, nothing typed is lost, and the next try saves', async ({ d }) => {
    const { page, api } = d;
    const doc = api.add({ id: 'itm_live', title: 'Leave policy' });
    await newDoc(d);
    await main(page).getByRole('combobox', { name: /^Replaces/ }).selectOption({ label: 'Leave policy' });
    await expect.poll(() => api.of('get').length).toBe(1);
    await box(page, 'Title').fill('Leave policy 2027');
    await choice(page, 'Topic').selectOption({ label: 'Pay and payslips' });
    await ready(page, pdf('l.pdf', KB));
    api.otherSaves(doc, { title: 'Leave policy (by someone else)' });
    await button(page, 'Publish').click();
    await expect(words(page, CHANGED)).toBeVisible();
    await expect(box(page, 'Title')).toHaveValue('Leave policy 2027');
    expect(await chosen(choice(page, 'Topic'))).toBe('Pay and payslips');
    await expect(words(page, READY)).toBeVisible();
    expect(api.of('save').map((c) => c.status)).toEqual([409]);
    await button(page, 'Publish').click();
    await backOnList(page);
    expect(api.of('save').map((c) => [c.status, c.body.version])).toEqual([[409, 1], [200, 2]]);
    expect(api.writes()).toEqual(['save', 'save', 'publish']);
    expect(doc.versions.at(-1)!.title).toBe('Leave policy 2027');
  });
});

// ---------------------------------------------------------------- AC-16

test.describe('AC-16: the other pages', () => {
  test('"Upload" on the list, beside "Add", opens Add a document; not there when the company is paused', async ({ d }) => {
    const { page } = d;
    await enter(d.w, P.hr);
    await at(d, HOME);
    const up = main(page).getByRole('link', { name: 'Upload', exact: true }).or(button(page, 'Upload'));
    await expect(up).toBeVisible();
    await expect(button(page, 'Add')).toBeVisible();
    await fits(page, 'the list');
    await up.click();
    await expect(page).toHaveURL((u) => u.pathname === NEW);
    await expect(h1(page)).toHaveText('Add a document');
  });
  test('a paused company has no "Upload"', async ({ d }) => {
    d.api.add({ id: 'itm_paused', title: 'Night shift rota', file: { name: 'rota.pdf', type: PDF, size: 20 * KB, pages: 1, has_words: true } });
    d.w.company.answers.A.paused = true;
    await enter(d.w, P.hr);
    await at(d, HOME);
    await expect(main(d.page).getByText('Night shift rota'), 'the list has loaded').toBeVisible();
    await expect(main(d.page).getByRole('link', { name: 'Upload', exact: true }).or(button(d.page, 'Upload'))).toHaveCount(0);
    await expect(main(d.page).getByText('Upload', { exact: true })).toHaveCount(0);
    await expect(button(d.page, 'Add')).toHaveCount(0);
  });

  const FILE: DocFile = { name: 'leave-policy.pdf', type: PDF, size: 310 * KB, pages: 6, has_words: true };

  test('HR\'s page of a document: the file in place of the text; "Open document" opens the tab first, then sends it to the link', async ({ d }) => {
    const { page, api } = d;
    api.add({ id: 'itm_live', title: 'Leave policy', file: FILE });
    await enter(d.w, P.hr);
    await at(d, `${HOME}/itm_live`);
    await expect(h1(page)).toHaveText('Leave policy');
    await expect(main(page).getByText('leave-policy.pdf', { exact: true })).toBeVisible();
    await expect(main(page).getByText('6 pages, 310 KB', { exact: true })).toBeVisible();
    await expect(box(page, 'Title')).toHaveValue('Leave policy');
    await expect(main(page).getByRole('textbox', { name: 'Article' })).toHaveCount(0);
    await expect(main(page).getByText('Choose file', { exact: true })).toBeVisible();
    await fits(page, 'a document');
    api.hold((s) => s.name === 'file');
    const opened = page.waitForEvent('popup');
    await button(page, 'Open document').click();
    const tab = await opened;
    expect(api.waiting(), 'the tab opens before the link is had').toBe(1);
    api.letGo();
    await expect.poll(() => tab.url()).toBe(`${FILES}/hr/itm_live/1`);
    await expect(main(page).getByText(NO_TAB)).toBeVisible();
    await expect(main(page).getByRole('link', { name: 'Open the file' })).toHaveAttribute('href', `${FILES}/hr/itm_live/1`);
    expect(await tab.evaluate(() => window.opener), 'the tab cannot reach back').toBeNull();
    await tab.close();
  });

  test('HR\'s page: with no new tab the link still opens it; a link that cannot be had says so', async ({ d }) => {
    const { page, api } = d;
    api.add({ id: 'itm_live', title: 'Leave policy', file: FILE });
    await enter(d.w, P.hr);
    await at(d, `${HOME}/itm_live`);
    await expect(button(page, 'Open document')).toBeVisible();
    await page.evaluate(() => { window.open = () => null; });
    await button(page, 'Open document').click();
    const link = main(page).getByRole('link', { name: 'Open the file' });
    await expect(link).toHaveAttribute('href', `${FILES}/hr/itm_live/1`);
    await expect(main(page).getByText(NO_TAB)).toBeVisible();
    api.trouble('file');
    await button(page, 'Open document').click();
    await expect(main(page).getByText(NOT_OPENED, { exact: true })).toBeVisible();
    await expect(link, 'no old link is left').toHaveCount(0);
  });

  test('HR\'s page: "Choose file" brings a new version of the same document', async ({ d }) => {
    const { page, api } = d;
    const doc = api.add({ id: 'itm_live', title: 'Leave policy', file: FILE });
    await enter(d.w, P.hr);
    await at(d, `${HOME}/itm_live`);
    await ready(page, pdf('leave-2027.pdf', 20 * KB));
    await button(page, 'Publish').click();
    await backOnList(page);
    expect(api.of('save')[0]!.body.upload_id).toBe(api.uploads[0]!.id);
    expect(api.of('create')).toEqual([]);
    expect(doc.versions.at(-1)!.file!.name).toBe('leave-2027.pdf');
    expect(doc.published_version).toBe(2);
  });

  test('HR\'s page: saving without a new file keeps the file (no upload_id sent)', async ({ d }) => {
    const { page, api } = d;
    const doc = api.add({ id: 'itm_live', title: 'Leave policy', file: FILE });
    await enter(d.w, P.hr);
    await at(d, `${HOME}/itm_live`);
    await box(page, 'Title').fill('Leave policy, kept');
    await button(page, 'Publish').click();
    await backOnList(page);
    expect('upload_id' in api.of('save')[0]!.body).toBe(false);
    expect(doc.versions.at(-1)!.file).toEqual(FILE);
  });

  const doc = (id: string, file: DocFile) => one(id, { kind: 'document', title: 'Leave policy', words: undefined, ...({ file } as object) });
  const found = (id: string, page: number | null): Row => row(id, { kind: 'document', title: 'Leave policy', text: 'Twenty one days of leave', ...({ page } as object) });

  test('staff results: "Document, page 2", or "Document" with no page; the card opens the document\'s page', async ({ d }) => {
    const { page, ask } = d;
    ask.desk.finds['leave'] = [found('itm_p', 2), found('itm_w', null)];
    ask.desk.finds['leave'][1]!.title = 'Leave rules';
    ask.desk.answers.push(doc('itm_p', FILE));
    await enter(d.w, P.employee);
    await hop(page, '/ask-hr');
    await expect(h1(page)).toHaveText('Ask HR'); // child lock nh-463.10 (NH-467, HD-10): the first page has a search box too now, so wait until it is gone
    const search = main(page).getByRole('searchbox');
    await search.fill('leave');
    await search.press('Enter');
    const cards = main(page).locator('pp-card');
    await expect(cards).toHaveCount(2);
    await expect(cards.nth(0).getByText('Document, page 2', { exact: true })).toBeVisible();
    await expect(cards.nth(1).getByText('Document', { exact: true })).toBeVisible();
    await expect(cards.nth(1)).not.toContainText('page');
    await fits(page, 'the results');
    await cards.nth(0).getByRole('link', { name: 'Leave policy' }).click();
    await expect(page).toHaveURL((u) => u.pathname === '/ask-hr/answers/itm_p');
    await expect(h1(page)).toHaveText('Leave policy');
  });

  test('the staff page of a document: the file\'s name, "6 pages" and "Open document"; from page 2 it opens at page 2', async ({ d }) => {
    const { page, ask, api } = d;
    ask.desk.finds['leave'] = [found('itm_p', 2)];
    ask.desk.answers.push(doc('itm_p', FILE));
    api.staffFiles.add('itm_p');
    await enter(d.w, P.employee);
    await hop(page, '/ask-hr');
    await expect(h1(page)).toHaveText('Ask HR'); // child lock nh-463.10 (NH-467, HD-10): the first page has a search box too now, so wait until it is gone
    const search = main(page).getByRole('searchbox');
    await search.fill('leave');
    await search.press('Enter');
    await main(page).getByRole('link', { name: 'Leave policy' }).click();
    await expect(h1(page)).toHaveText('Leave policy');
    await expect(words(page, 'leave-policy.pdf')).toBeVisible();
    await expect(words(page, '6 pages')).toBeVisible();
    await fits(page, 'the staff page');
    // Lock check F-2: here too the tab opens before the link is asked for (a tab opened after the answer is blocked on Safari), and cannot reach back.
    api.hold((s) => s.name === 'staffFile');
    const opened = page.waitForEvent('popup');
    await button(page, 'Open document').click();
    const tab = await opened;
    expect(api.waiting(), 'the tab opens before the link is had').toBe(1);
    api.letGo();
    await expect.poll(() => tab.url()).toBe(`${FILES}/staff/itm_p#page=2`);
    expect(await tab.evaluate(() => window.opener), 'the tab cannot reach back').toBeNull();
    await expect(main(page).getByRole('link', { name: 'Open the file' })).toHaveAttribute('href', `${FILES}/staff/itm_p#page=2`);
    await tab.close();
  });

  test('the staff page, opened without a page: no page in the link; a Word file has no page count; no new tab, and a failure', async ({ d }) => {
    const { page, ask, api } = d;
    ask.desk.answers.push(doc('itm_p', FILE), doc('itm_w', { name: 'rules.docx', type: WORD, size: 20 * KB, pages: null, has_words: true }));
    api.staffFiles.add('itm_p').add('itm_w');
    await enter(d.w, P.employee);
    await hop(page, '/ask-hr/answers/itm_p');
    await expect(button(page, 'Open document')).toBeVisible();
    await page.evaluate(() => { window.open = () => null; });
    await button(page, 'Open document').click();
    await expect(main(page).getByRole('link', { name: 'Open the file' })).toHaveAttribute('href', `${FILES}/staff/itm_p`);
    await expect(main(page).getByText(NO_TAB)).toBeVisible();
    await hop(page, '/ask-hr/answers/itm_w');
    await expect(words(page, 'rules.docx')).toBeVisible();
    await expect(main(page).getByText(/\bpages?\b/)).toHaveCount(0);
    api.trouble('staffFile');
    await button(page, 'Open document').click();
    await expect(main(page).getByText(NOT_OPENED, { exact: true })).toBeVisible();
    await expect(main(page).getByRole('link', { name: 'Open the file' })).toHaveCount(0);
  });

  test('page code in a file name is shown as typed, on both sides', async ({ d }) => {
    const { page, api, ask } = d;
    const name = '<img src=x onerror="window.__hit=1"><b>Leave</b>.pdf';
    api.add({ id: 'itm_code', title: 'Leave policy', file: { ...FILE, name } });
    ask.desk.answers.push(doc('itm_code', { ...FILE, name }));
    await enter(d.w, P.hr);
    await at(d, `${HOME}/itm_code`);
    await expect(main(page).getByText(name, { exact: true })).toBeVisible();
    await at(d, NEW);
    await picker(page).setInputFiles(pdf(name, KB));
    await expect(main(page).getByText(name, { exact: true }).first()).toBeVisible();
    await expect(main(page).locator('img[src="x"], b')).toHaveCount(0);
    await signOutInApp(page);
    await enter(d.w, P.employee);
    await hop(page, '/ask-hr/answers/itm_code');
    await expect(words(page, name)).toBeVisible();
    await expect(main(page).locator('img[src="x"], b')).toHaveCount(0);
    expect(await page.evaluate(() => (window as unknown as { __hit?: number }).__hit)).toBeUndefined();
  });
});


