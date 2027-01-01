import type { Locator, Page } from '@playwright/test';
import { ON_DEV, expect } from './support/fixtures';
import { P, enter, hop, test as base, type World } from './support/nh-459/world';
import { inSight, sideways } from './support/nh-380-page/team';
import { watchErrors } from './support/rec-ui/harness';
import { AskFake } from './support/nh-462/ask-fake';
import { DocsFake, PDF, type Item } from './support/nh-463/docs-fake';

/**
 * NH-517 (HD-06 follow-up): on the page of an existing document, the "cannot see inside" line for a new file without words (AC-1), and nothing saved
 * while a file that did not get in stands in "File" (AC-2 to AC-5), at 1280 and at 390 (AC-6). Same stand-ins as nh-463-page.spec.ts
 * (support/nh-463/docs-fake.ts): no AWS and no AI. Every word is in the app already. What these tests settle beyond the spec: cards/nh-517.md.
 */
type Desk = { w: World; page: Page; api: DocsFake };
const test = base.extend<{ d: Desk }>({
  d: async ({ w, page, context }, use) => {
    if (ON_DEV) return use(null as unknown as Desk);
    const ask = new AskFake();
    await ask.install(context);
    const api = new DocsFake();
    await api.install(context);
    w.desk.mode = 'open-200';
    const errors = watchErrors(page);
    await use({ w, page, api });
    api.letGo();
    ask.letGo();
    expect(errors, 'nothing goes wrong in the page').toEqual([]);
  },
});
test.beforeEach(() => { test.skip(ON_DEV, 'Runs before merge, with the stand-ins.'); });

const HOME = '/help-desk/answers';
const W1 = 'Employees can open it, but the search cannot see inside.';
const HINT = 'PDF or Word. We refuse files with a password.';
const READY = 'Checked and ready';
const REQUIRED = 'This is required';
const REFUSED = (name: string) => `${name} couldn't be accepted. Save it as a new PDF and upload it again.`;
const TOO_BIG = 'This file is 12.4 MB. Choose a file up to 10 MB.';
const NOT_SENT = 'The file could not be uploaded. Try again.';
const NOT_SAVED = 'This could not be saved. Your changes are still here. Try again.';
const KB = 1024;
const BUTTONS = ['Publish', 'Save as a draft'] as const;

type Pick = { name: string; mimeType: string; buffer: Buffer };
const pdf = (name: string, size: number): Pick => ({ name, mimeType: PDF, buffer: Buffer.alloc(size, 0x41) });
const main = (page: Page): Locator => page.locator('main');
const h1 = (page: Page): Locator => page.locator('main h1:not([data-before])');
const box = (page: Page, name: string): Locator => main(page).getByRole('textbox', { name, exact: true });
const button = (page: Page, name: string): Locator => main(page).getByRole('button', { name, exact: true });
const words = (page: Page, text: string): Locator => main(page).getByText(text, { exact: true });
/** The file input of "File": the one the "Choose file" button opens. */
const picker = (page: Page): Locator => main(page).locator('input[type="file"]');
const fileField = (page: Page): Locator => main(page).locator('pp-field:has(input[type="file"])');
/** The rows of "File" (the saved document's own row is outside it). */
const rows = (page: Page): Locator => fileField(page).getByRole('listitem');
/** The error of "File": what its input is described by, without the hint. */
const fileError = (page: Page): Promise<string> => picker(page).evaluate((e, hint) => (e.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean).map((i) => document.getElementById(i)?.textContent?.trim() ?? '').filter((t) => t !== hint).join(' '), HINT);

async function open(d: Desk, more: Parameters<DocsFake['add']>[0] = {}): Promise<Item> {
  const it = d.api.add({ title: 'Leave policy', ...more });
  await enter(d.w, P.hr);
  await hop(d.page, `${HOME}/${it.id}`);
  await expect(h1(d.page)).toHaveText('Leave policy');
  await expect(button(d.page, 'Open document')).toBeVisible();
  return it;
}
/** "Add a document", filled in, nothing chosen in "File". */
async function newDoc(d: Desk): Promise<void> {
  await enter(d.w, P.hr);
  await hop(d.page, `${HOME}/new/document`);
  await expect(h1(d.page)).toHaveText('Add a document');
  await box(d.page, 'Title').fill('Leave policy 2027');
  await main(d.page).getByRole('combobox', { name: 'Topic', exact: true }).selectOption({ label: 'Leave and sick days' });
}
/** Picks a file and waits until its row in "File" is ready. */
async function ready(page: Page, f: Pick): Promise<void> {
  await picker(page).setInputFiles(f);
  await expect(rows(page).filter({ hasText: f.name }).filter({ hasText: READY })).toHaveCount(1);
}
async function fits(page: Page, what: string): Promise<void> {
  expect(await sideways(page), `${what}: nothing off the side`).toBeLessThanOrEqual(0);
  await inSight(page, h1(page), `${what}: the heading`);
  // The file input is drawn as its "Choose file" label, which is checked as a button of its own.
  for (const b of [...await main(page).getByRole('button').all(), ...await main(page).locator('label.pp-file-upload__browse').all()]) if (await b.isVisible() && await b.evaluate((e) => e.tagName !== 'INPUT')) await inSight(page, b, `${what}: "${(await b.innerText()).trim() || await b.getAttribute('aria-label')}"`);
}
const backOnList = async (page: Page): Promise<void> => { await expect(page).toHaveURL((u) => u.pathname === HOME); await expect(h1(page)).toHaveText('Company answers'); };

type Bad = { what: string; set: (a: DocsFake) => void; file: Pick; line: string; size: string };
/** The four ways a file does not get in (spec section 2). */
const BAD: Bad[] = [
  { what: 'refused by our check', set: (a) => { a.verdicts.set('macro.pdf', { refused: 'RISKY' }); }, file: pdf('macro.pdf', 20 * KB), line: REFUSED('macro.pdf'), size: '20 KB' },
  { what: 'not PDF or Word', set: () => undefined, file: { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.alloc(3 * KB, 0x43) }, line: REFUSED('notes.txt'), size: '3 KB' },
  { what: 'over 10 MB', set: () => undefined, file: pdf('big.pdf', 13_002_342), line: TOO_BIG, size: '12.4 MB' },
  { what: 'could not be sent', set: (a) => a.trouble('store', { status: 403, error: 'AccessDenied' }), file: pdf('lost.pdf', 5 * KB), line: NOT_SENT, size: '5 KB' },
];
async function refuse(d: Desk, b: Bad): Promise<void> {
  b.set(d.api);
  await picker(d.page).setInputFiles(b.file);
  await expect.poll(() => fileError(d.page), b.what).toBe(b.line);
}
/** Presses the button, which must send nothing, keep the page and the sentence, and put the cursor in "File". */
async function waits(d: Desk, label: string, line: string): Promise<void> {
  const { page, api } = d;
  const path = new URL(page.url()).pathname;
  const before = api.writes().length;
  await button(page, label).click();
  await expect.poll(() => fileField(page).evaluate((e) => e.contains(document.activeElement)), `"${label}": the cursor goes to "File"`).toBe(true);
  // Nothing is to happen, so there is nothing to wait for: a save would be on its way within this time.
  await page.waitForTimeout(400);
  expect(api.writes().slice(before), `"${label}": nothing is saved, published or taken off`).toEqual([]);
  expect(new URL(page.url()).pathname, `"${label}": the page stays`).toBe(path);
  expect(await fileError(page), `"${label}": the sentence stays`).toBe(line);
  await expect(fileField(page).getByText(line, { exact: true })).toBeVisible();
  await expect(words(page, REQUIRED)).toHaveCount(0);
}

// ---------------------------------------------------------------- AC-1 (and AC-6 with the line)

test.describe('AC-1: a new file without words on the page of an existing document', () => {
  test('the line shows once, straight under "File", and goes when the file is removed or another is picked', async ({ d }) => {
    const { page, api } = d;
    await open(d);
    for (const n of ['scan.pdf', 'scan-2.pdf']) api.verdicts.set(n, { has_words: false });
    await expect(words(page, W1), 'no line at first').toHaveCount(0);
    await ready(page, pdf('scan.pdf', 40 * KB));
    await expect(words(page, W1)).toHaveCount(1);
    await expect(main(page).getByRole('status').filter({ hasText: W1 }), 'said aloud as a status').toHaveCount(1);
    const y = async (l: Locator) => (await l.boundingBox())!;
    const [file, line, title] = [await y(fileField(page)), await y(words(page, W1)), await y(box(page, 'Title'))];
    expect(line.y, 'under "File"').toBeGreaterThanOrEqual(file.y + file.height - 1);
    expect(line.y + line.height, 'above "Title"').toBeLessThanOrEqual(title.y + 1);
    // AC-6
    await inSight(page, words(page, W1), 'the line');
    await fits(page, 'with the line');

    await button(page, 'Remove scan.pdf').click();
    await expect(words(page, W1), 'gone with the file').toHaveCount(0);
    await ready(page, pdf('scan-2.pdf', 40 * KB));
    await expect(words(page, W1)).toHaveCount(1);
    await ready(page, pdf('words.pdf', 40 * KB));
    await expect(words(page, W1), 'gone with a file that has words').toHaveCount(0);
    await ready(page, pdf('scan.pdf', 40 * KB));
    await expect(words(page, W1)).toHaveCount(1);
    await refuse(d, BAD[0]!);
    await expect(words(page, W1), 'gone with a refused file').toHaveCount(0);
  });

  test('a saved document that has no words itself does not show the line when it is opened, nor with a new file that has words', async ({ d }) => {
    const { page, api } = d;
    await open(d, { file: { name: 'old-scan.pdf', type: PDF, size: 40 * KB, pages: 2, has_words: false } });
    await expect(words(page, W1)).toHaveCount(0);
    await ready(page, pdf('words.pdf', 40 * KB));
    await expect(words(page, W1)).toHaveCount(0);
    api.verdicts.set('scan.pdf', { has_words: false });
    await ready(page, pdf('scan.pdf', 40 * KB));
    await expect(words(page, W1), 'it shows for the new file').toHaveCount(1);
  });
});

// ---------------------------------------------------------------- AC-2 and AC-3 (and AC-6 with the refused row)

for (const b of BAD) for (const label of BUTTONS) {
  test(`AC-2 and AC-3: an existing document, a new file ${b.what}: "${label}" saves nothing until the file is removed, then saves without it`, async ({ d }) => {
    const { page, api } = d;
    const it = await open(d);
    await box(page, 'Title').fill('Leave policy 2027');
    await refuse(d, b);
    await expect(rows(page), 'the refused file is a row').toHaveCount(1);
    expect((await rows(page).innerText()).replace(/\s+/g, ' ').trim(), 'its name and its size, no words of its own').toBe(`${b.file.name} ${b.size}`);
    await expect(rows(page).getByRole('button'), 'one button, no "Try again"').toHaveCount(1);
    await expect(button(page, `Remove ${b.file.name}`)).toBeVisible();
    await waits(d, label, b.line);
    expect([it.state, it.published_version, it.versions.length], 'staff keep the document').toEqual(['PUBLISHED', 1, 1]);
    await expect(box(page, 'Title'), 'what was typed stays').toHaveValue('Leave policy 2027');
    // AC-6
    await inSight(page, fileField(page).getByText(b.line, { exact: true }), 'the sentence');
    await fits(page, 'with the refused file');

    await button(page, `Remove ${b.file.name}`).click();
    await expect.poll(() => fileError(page), 'no message is left under "File"').toBe('');
    await expect(rows(page), 'the row is gone').toHaveCount(0);
    await expect(words(page, b.line)).toHaveCount(0);
    await expect(words(page, REQUIRED)).toHaveCount(0);
    await button(page, label).click();
    await backOnList(page);
    expect(api.writes(), 'saved once, as before').toEqual(['save', label === 'Publish' ? 'publish' : 'unpublish']);
    expect(api.of('save')[0]!.body, 'the save does not name a file').not.toHaveProperty('upload_id');
    expect(api.of('save')[0]!.body).toMatchObject({ title: 'Leave policy 2027' });
  });
}

test('AC-2: closing the file window without choosing changes nothing, and a second refused file takes the place of the first', async ({ d }) => {
  const { page } = d;
  await open(d);
  await refuse(d, BAD[0]!);
  await picker(page).setInputFiles([]);
  await waits(d, 'Publish', BAD[0]!.line);
  await expect(button(page, 'Remove macro.pdf')).toBeVisible();
  await refuse(d, BAD[1]!);
  await expect(rows(page)).toHaveCount(1);
  await expect(button(page, 'Remove notes.txt')).toBeVisible();
  await waits(d, 'Save as a draft', BAD[1]!.line);
});

// ---------------------------------------------------------------- AC-4

for (const b of BAD) {
  test(`AC-4: an existing document, a file ${b.what}, then a good one: the good one is saved`, async ({ d }) => {
    const { page, api } = d;
    const it = await open(d);
    // A good file before the refused one is not kept either.
    await ready(page, pdf('first.pdf', KB));
    await refuse(d, b);
    await waits(d, 'Publish', b.line);
    await ready(page, pdf('good.pdf', 2 * KB));
    await expect.poll(() => fileError(page), 'the refusal is cleared').toBe('');
    await expect(rows(page)).toHaveCount(1);
    await button(page, 'Publish').click();
    await backOnList(page);
    expect(api.writes()).toEqual(['save', 'publish']);
    expect(api.of('save')[0]!.body.upload_id).toBe(api.uploads.find((u) => u.name === 'good.pdf')!.id);
    expect(api.latest(it).file!.name).toBe('good.pdf');
  });
}

// ---------------------------------------------------------------- AC-5

test('AC-5: Add a document, made but not published, then a refused file: neither button sends anything; removed, the made document is kept', async ({ d }) => {
  const { page, api } = d;
  await newDoc(d);
  api.verdicts.set('scan.pdf', { has_words: false });
  await ready(page, pdf('scan.pdf', 40 * KB));
  await expect(words(page, W1)).toHaveCount(1);
  api.trouble('publish');
  await button(page, 'Publish').click();
  await expect(words(page, NOT_SAVED)).toBeVisible();
  expect(api.writes(), 'made, and not published').toEqual(['create', 'publish']);
  await expect(words(page, W1), 'here the line stays under the heading, once').toHaveCount(1);
  expect((await words(page, W1).boundingBox())!.y).toBeLessThan((await fileField(page).boundingBox())!.y);
  for (const b of BAD) {
    await refuse(d, b);
    for (const label of BUTTONS) await waits(d, label, b.line);
  }
  await button(page, 'Remove lost.pdf').click();
  await expect.poll(() => fileError(page)).toBe('');
  await expect(rows(page)).toHaveCount(0);
  api.clear();
  await button(page, 'Publish').click();
  await backOnList(page);
  expect(api.writes()).toEqual(['save', 'publish']);
  expect(api.of('save')[0]!.body).not.toHaveProperty('upload_id');
});

test('AC-5: Add a document with nothing saved yet: a refused file has its row, and once it is removed a file is still required', async ({ d }) => {
  const { page, api } = d;
  await newDoc(d);
  await refuse(d, BAD[0]!);
  for (const label of BUTTONS) await waits(d, label, BAD[0]!.line);
  await fits(page, 'Add a document with a refused file');
  await button(page, 'Remove macro.pdf').click();
  await expect(rows(page)).toHaveCount(0);
  await expect(words(page, BAD[0]!.line)).toHaveCount(0);
  await button(page, 'Publish').click();
  await expect.poll(() => fileError(page)).toBe(REQUIRED);
  await ready(page, pdf('good.pdf', KB));
  await expect.poll(() => fileError(page)).toBe('');
  await button(page, 'Publish').click();
  await backOnList(page);
  expect(api.writes()).toEqual(['create', 'publish']);
  expect(api.of('create')[0]!.body.upload_id).toBe(api.uploads.find((u) => u.name === 'good.pdf')!.id);
});
