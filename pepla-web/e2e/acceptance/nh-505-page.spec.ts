import type { BrowserContext, Locator, Page } from '@playwright/test';
import { ON_DEV, expect } from './support/fixtures';
import { P, enter, test as base, type World } from './support/nh-459/world';
import { inSight, sideways } from './support/nh-380-page/team';
import { AnswersFake } from './support/nh-461/desk-fake';
import { AskFake } from './support/nh-462/ask-fake';
import { DocsFake } from './support/nh-463/docs-fake';
import { XLSX } from './support/nh-464/sheet';
import { SheetsFake } from './support/nh-464/sheets-fake';
import { many } from './support/nh-464/world';
import { topic } from './support/nh-465/world';
import { topics } from './support/nh-466/world';
import { card, field, hop, main, press, words } from './support/nh-466/page';
import { HRS, MARK, MINE, NEW, W, file, files, fits, focused, go, isReady, oneByOne, picker, remove, row, settle, test, type Desk } from './support/nh-468/page';
import { drawn } from './support/nh-468/photos';
import { q } from './support/nh-468/world';
import { watchErrors } from './support/rec-ui/harness';
import { WORDS } from './support/nh-505/world';

/**
 * NH-505 (HD-11 follow-up, red), second part: what the three pages that send a file say at the day's limit, at 1280 and at 390 (AC-9, AC-10). Spec
 * onboarding-cards/specs/NH-505.md, section 5; what these tests settle where it is silent is in cards/nh-505.md. The question pages stand on NH-468's server and store,
 * a document on NH-463's stand-in, a spreadsheet on NH-464's. The answer "429 DAILY_LIMIT" is given here (nh-505.spec.ts proves the real one), each time with another
 * number than the server's own, so a number written into the page shows. No AWS, no AI.
 */
const noDev = (): void => test.skip(ON_DEV, 'Runs before merge, with the stand-ins.');
const f = (name: string) => `${MARK} ${name}`;
const CHECK = /^\/uploads\/[^/]+\/check$/;
const full = (limit: number) => ({ status: 429, body: { error: 'DAILY_LIMIT', limit } });
const named = (label: string) => new RegExp(`^\\s*${label}\\s*(\\(optional\\))?\\s*\\*?\\s*$`);
const box = (page: Page, label: string): Locator => main(page).getByRole('textbox', { name: named(label) });
const again = (page: Page): Locator => main(page).getByRole('button', { name: /try again/i });
const [ASKED, REPLIED, HR_REPLY, HR_ASK] = [/^\/questions$/, /^\/questions\/[^/]+\/reply$/, /^\/hr\/questions\/[^/]+\/reply$/, /\/ask-back$/];
/** This file was stopped by the limit: the words once, and only the button that removes it. */
async function stopped(page: Page, name: string, limit: number): Promise<void> {
  await expect(row(page, name), name).toContainText(WORDS(limit));
  expect((await row(page, name).innerText()).split('You have sent').length - 1, `${name}: once`).toBe(1);
  await expect(row(page, name)).not.toContainText(W.failed);
  await expect(row(page, name).getByRole('button'), `${name}: nothing to press but Remove`).toHaveCount(1);
  await expect(remove(page, name)).toBeVisible();
}
/** Photos wait at the door of the page's own reading until the test lets them in, so one is still being made smaller when the limit comes. */
async function slowPhotos(page: Page): Promise<() => Promise<void>> {
  await page.evaluate(() => {
    const w = window as any; const real = w.createImageBitmap.bind(w);
    w.photosAsked = 0;
    const gate = new Promise<void>((ok) => { w.letPhotosIn = ok; });
    w.createImageBitmap = async (...a: unknown[]) => { w.photosAsked += 1; await gate; return real(...a); };
  });
  return () => page.evaluate(() => (window as any).letPhotosIn());
}
const photoBegun = (page: Page): Promise<void> => expect.poll(() => page.evaluate(() => (window as any).photosAsked), { message: 'the photo is being read' }).toBeGreaterThan(0);

/** The one place that takes files, where it stands. `words_` fills it in, `sendIt` sends it, `kept` says what was typed is still there. */
type Place = { name: string; path: string; rows: () => ReturnType<typeof q>; limit: number; start: (page: Page) => Promise<void>; sendIt: (page: Page) => Locator; kept: (page: Page) => Promise<void>; posts: RegExp; sent: (page: Page) => Promise<void> };
const TYPED = 'My certificate is here.';
const typed = (at: (page: Page) => Locator) => async (page: Page): Promise<void> => { await expect(at(page)).toHaveValue(TYPED); };
const PLACES: Place[] = [
  {
    name: 'a new question', path: NEW, limit: 7, posts: ASKED, rows: () => topics([topic('travel', { name: 'Travel', extra_questions: [{ id: 'where', label: 'Where to?', kind: 'text', required: false }] })]),
    start: async (page) => {
      await expect(main(page).getByRole('radio', { name: /^No, send it to HR/ })).toBeVisible();
      await box(page, 'Your question').fill(TYPED);
      await main(page).getByRole('combobox', { name: named('Topic') }).selectOption({ label: 'Travel' });
      await box(page, 'Where to\\?').fill('To Durban');
      await main(page).getByRole('radio', { name: /^No, send it to HR/ }).check();
    },
    sendIt: (page) => press(main(page), 'Send to HR'), kept: async (page) => { await typed((p) => box(p, 'Your question'))(page); await expect(box(page, 'Where to\\?')).toHaveValue('To Durban'); },
    sent: async (page) => { await expect(page).toHaveURL(/\/ask-hr\/questions\/[\w-]+$/); },
  },
  { name: 'writing back', path: `${MINE}/q1`, limit: 21, posts: REPLIED, rows: () => q('q1'), start: (page) => box(page, 'Write back to HR').fill(TYPED), sendIt: (page) => press(main(page), 'Send'), kept: typed((p) => box(p, 'Write back to HR')), sent: async (page) => { await expect(card(page, 'Messages')).toContainText(TYPED); } },
  { name: "HR's reply", path: `${HRS}/q1`, limit: 101, posts: HR_REPLY, rows: () => q('q1'), start: (page) => field(main(page), 'Your reply').fill(TYPED), sendIt: (page) => press(main(page), 'Send the reply'), kept: typed((p) => field(main(p), 'Your reply')), sent: async (page) => { await expect(card(page, 'Messages')).toContainText(TYPED); } },
  {
    name: "HR's question back", path: `${HRS}/q1`, limit: 3, posts: HR_ASK, rows: () => q('q1'), start: async (page) => { await press(main(page), 'Ask Sipho something').click(); await field(main(page), 'Your question').fill(TYPED); },
    sendIt: (page) => press(main(page), 'Send'), kept: typed((p) => field(main(p), 'Your question')), sent: async (page) => { await expect(card(page, 'Messages')).toContainText(TYPED); },
  },
];
const open = async (w: World, s: Desk, p: Place): Promise<void> => { await go(w, s, p.path, p.rows()); await p.start(w.page); };

// ================================================================================================ AC-9
test.describe('NH-505 AC-9: files on a question at the limit', () => {
  test.beforeEach(noDev);
  for (const p of PLACES) {
    test(`AC-9 ${p.name}: the server's number in the words and no "Try again"; the files behind it make no call, the big photo too; typed words and ready files stay, and go without the refused ones`, async ({ page, w, s }) => {
      await open(w, s, p);
      await picker(page).setInputFiles(file(f('first.pdf')));
      await isReady(page, f('first.pdf'));
      const letIn = await slowPhotos(page);
      s.next('POST', CHECK, full(p.limit));
      const slow = s.hold('PUT', /store/);
      await picker(page).setInputFiles([file(f('over.pdf')), file(f('behind.docx'))]);
      await slow.reached;
      await picker(page).setInputFiles(file(f('photo.jpg'), drawn('small')));
      await photoBegun(page);
      expect(s.trail, 'over.pdf is on its way, the others wait').toEqual([...oneByOne(f('first.pdf')), `link ${f('over.pdf')}`, `file ${f('over.pdf')}`]);
      slow.go();
      for (const n of ['over.pdf', 'behind.docx', 'photo.jpg']) await stopped(page, f(n), p.limit);
      await letIn();
      await page.waitForTimeout(900); // nothing is to happen: a photo this small would be on its way long before
      for (const n of ['over.pdf', 'behind.docx', 'photo.jpg']) await stopped(page, f(n), p.limit);
      expect(s.trail, 'no call for the files behind it').toEqual(oneByOne(f('first.pdf'), f('over.pdf')));
      await isReady(page, f('first.pdf'));
      await expect(again(page)).toHaveCount(0);
      await p.kept(page);
      await fits(page, `${p.name} at the limit`);

      await p.sendIt(page).click();
      await settle(page);
      expect(s.posts(p.posts), 'never without the refused files, silently').toHaveLength(0);
      await focused(page, f('over.pdf'));
      await p.kept(page);
      for (const n of ['over.pdf', 'behind.docx', 'photo.jpg']) { await remove(page, f(n)).click(); await expect(row(page, f(n))).toHaveCount(0); }
      await expect(words(main(page), WORDS(p.limit))).toHaveCount(0);
      await p.sendIt(page).click();
      await p.sent(page);
      expect(s.posts(p.posts).map((c) => c.body.files), 'once, with the ready one only').toEqual([s.ids(f('first.pdf'))]);
      expect(s.trail, 'nothing went up again').toEqual(oneByOne(f('first.pdf'), f('over.pdf')));
    });
  }

  for (const p of [PLACES[0]!, PLACES[2]!]) {
    test(`AC-9 ${p.name}: send pressed while the files go: nothing is sent, and the focus goes to the first refused file`, async ({ page, w, s }) => {
      await open(w, s, p);
      const slow = s.hold('PUT', /store/);
      s.next('POST', CHECK, full(p.limit));
      await picker(page).setInputFiles([file(f('over.pdf')), file(f('behind.pdf'))]);
      await slow.reached;
      await p.sendIt(page).click();
      await expect(p.sendIt(page)).toHaveAttribute('aria-busy', 'true');
      slow.go();
      await stopped(page, f('behind.pdf'), p.limit);
      await focused(page, f('over.pdf'));
      await expect(p.sendIt(page)).not.toHaveAttribute('aria-busy', 'true');
      await settle(page);
      expect(s.posts(p.posts)).toHaveLength(0);
      await p.kept(page);
      expect(s.trail).toEqual(oneByOne(f('over.pdf')));
    });
  }

  test('AC-9 A file picked afterwards asks the server again, and the stopped ones stay as they are; at the limit still, it says so with the number of that answer', async ({ page, w, s }) => {
    const p = PLACES[1]!;
    await open(w, s, p);
    s.next('POST', CHECK, full(20));
    await picker(page).setInputFiles([file(f('over.pdf')), file(f('behind.pdf'))]);
    await stopped(page, f('behind.pdf'), 20);
    s.next('POST', CHECK, full(35));
    await picker(page).setInputFiles(file(f('later.pdf')));
    await stopped(page, f('later.pdf'), 35);
    await picker(page).setInputFiles(file(f('tomorrow.pdf')));
    await isReady(page, f('tomorrow.pdf'));
    for (const n of ['over.pdf', 'behind.pdf']) await stopped(page, f(n), 20);
    expect(s.trail).toEqual(oneByOne(f('over.pdf'), f('later.pdf'), f('tomorrow.pdf')));
  });

  test('AC-9 A file alone was enough to write back: with the file gone, words are needed', async ({ page, w, s }) => {
    await go(w, s, `${MINE}/q1`, q('q1'));
    s.next('POST', CHECK, full(20));
    await picker(page).setInputFiles(file(f('over.pdf')));
    await stopped(page, f('over.pdf'), 20);
    await remove(page, f('over.pdf')).click();
    await expect(main(page).locator('pp-file')).toHaveCount(0);
    await press(main(page), 'Send').click();
    await expect(words(main(page), W.required).first()).toBeVisible();
    expect(s.posts(REPLIED)).toHaveLength(0);
    await box(page, 'Write back to HR').fill(TYPED);
    await press(main(page), 'Send').click();
    await expect(card(page, 'Messages')).toContainText(TYPED);
    expect(s.posts(REPLIED).map((c) => [c.status, c.body.files ?? []])).toEqual([[200, []]]);
  });

  test('AC-9 Any other 429 is not the limit: the file could not be uploaded, "Try again" sends it, and the next file goes', async ({ page, w, s }) => {
    await open(w, s, PLACES[0]!);
    for (const [name, body] of [['busy.pdf', { message: 'Too Many Requests' }], ['odd.pdf', { error: 'TOO_MANY', limit: 20 }], ['empty.pdf', null]] as const) {
      s.next('POST', CHECK, { status: 429, body });
      await picker(page).setInputFiles([file(f(name)), file(f(`next to ${name}`))]);
      await expect(row(page, f(name))).toContainText(W.failed);
      await isReady(page, f(`next to ${name}`));
      await press(row(page, f(name)), W.again).click();
      await isReady(page, f(name));
      for (const n of [name, `next to ${name}`]) await remove(page, f(n)).click();
      await expect.poll(() => files(page)).toEqual([]);
    }
    await expect(main(page)).not.toContainText('You have sent');
  });
});

// ================================================================================================ AC-10
type Library = { page: Page; docs: DocsFake; sheets: SheetsFake };
const hr = base.extend<{ d: Library }>({
  d: async ({ w, page, context }, use, info) => {
    if (ON_DEV) return use(null as unknown as Library);
    const errors = watchErrors(page);
    const docs = new DocsFake(); const answers = new AnswersFake(); const sheets = new SheetsFake(answers); const ask = new AskFake();
    const put: ((c: BrowserContext) => Promise<void>)[] = info.title.includes('spreadsheet') ? [(c) => answers.install(c), (c) => sheets.install(c)] : [(c) => ask.install(c), (c) => docs.install(c)];
    for (const p of put) await p(context);
    w.desk.mode = 'open-200';
    await enter(w, P.hr);
    await use({ page, docs, sheets });
    docs.letGo(); sheets.release(); answers.release(); ask.letGo();
    expect(errors, 'nothing goes wrong in the page').toEqual([]);
  },
});
const HOME = '/help-desk/answers';
const PICK = (page: Page): Locator => main(page).locator('input[type="file"]');
const fileField = (page: Page): Locator => main(page).locator('pp-field:has(input[type="file"])');
/** What "File" says is wrong: what its input is described by, without the hint. */
const wrong = (page: Page, hint: string): Promise<string> => PICK(page).evaluate((e, h) => (e.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean).map((i) => document.getElementById(i)?.textContent?.trim() ?? '').filter((t) => t && t !== h).join(' '), hint);
const DOC_HINT = 'PDF or Word. We refuse files with a password.';
const SHEET_HINT = 'Excel or CSV. The first row needs the headings Question, Answer and Topic.';
async function seen(page: Page, line: string, what: string): Promise<void> {
  const l = fileField(page).getByText(line, { exact: true });
  await expect(l, `${what}: once, under "File"`).toHaveCount(1);
  await inSight(page, l, `${what}: the words`);
  expect(await l.evaluate((e) => e.scrollWidth - e.clientWidth), `${what}: not cut`).toBeLessThanOrEqual(1);
  expect(await sideways(page), `${what}: nothing off the side`).toBeLessThanOrEqual(0);
}

hr.describe('NH-505 AC-10: a document and a spreadsheet at the limit', () => {
  hr.beforeEach(noDev);
  hr('AC-10 A new document: the words under "File" and no "Try again"; the form stays and waits; removed, a later file is asked for again and the document is made', async ({ d: { page, docs } }) => {
    await hop(page, `${HOME}/new/document`);
    await box(page, 'Title').fill('Leave policy 2027');
    await main(page).getByRole('combobox', { name: 'Topic', exact: true }).selectOption({ label: 'Leave and sick days' });
    docs.trouble('check', { status: 429, error: 'DAILY_LIMIT', limit: 8 });
    await PICK(page).setInputFiles(file('policy.pdf', 20_480));
    await expect.poll(() => wrong(page, DOC_HINT)).toBe(WORDS(8));
    await seen(page, WORDS(8), 'a document');
    await expect(again(page)).toHaveCount(0);
    await expect(main(page)).not.toContainText(W.failed);
    await expect(fileField(page).getByRole('listitem'), 'the file stands there as refused').toHaveCount(1);
    for (const b of ['Publish', 'Save as a draft']) { await press(main(page), b).click(); await page.waitForTimeout(300); expect(docs.writes(), `"${b}" waits`).toEqual([]); expect(await wrong(page, DOC_HINT)).toBe(WORDS(8)); }
    await expect(box(page, 'Title')).toHaveValue('Leave policy 2027');
    await expect(main(page).getByRole('combobox', { name: 'Topic', exact: true }).locator('option:checked')).toHaveText('Leave and sick days');
    await press(main(page), 'Remove policy.pdf').click();
    await expect.poll(() => wrong(page, DOC_HINT)).toBe('');
    await PICK(page).setInputFiles(file('tomorrow.pdf', 20_480));
    await expect(fileField(page)).toContainText('Checked and ready');
    await expect(main(page)).not.toContainText('You have sent');
    await press(main(page), 'Publish').click();
    await expect(page).toHaveURL((u) => u.pathname === HOME);
    expect(docs.of('create').map((c) => [c.body.title, c.body.upload_id])).toEqual([['Leave policy 2027', docs.uploads.at(-1)!.id]]);
  });

  hr('AC-10 The page of an existing document says it too, and the document can be saved without the file', async ({ d: { page, docs } }) => {
    const it = docs.add({ title: 'Leave policy' });
    await hop(page, `${HOME}/${it.id}`);
    await expect(press(main(page), 'Open document')).toBeVisible();
    await box(page, 'Title').fill('Leave policy 2027');
    docs.trouble('check', { status: 429, error: 'DAILY_LIMIT', limit: 102 });
    await PICK(page).setInputFiles(file('policy.pdf', 20_480));
    await expect.poll(() => wrong(page, DOC_HINT)).toBe(WORDS(102));
    await seen(page, WORDS(102), 'an existing document');
    await expect(again(page)).toHaveCount(0);
    await expect(box(page, 'Title')).toHaveValue('Leave policy 2027');
    await press(main(page), 'Remove policy.pdf').click();
    await press(main(page), 'Publish').click();
    await expect(page).toHaveURL((u) => u.pathname === HOME);
    expect(docs.of('save').map((c) => [c.body.title, 'upload_id' in c.body])).toEqual([['Leave policy 2027', false]]);
  });

  hr('AC-10 A spreadsheet: the words under "File", no "Try again", nothing else changes; another file asks again', async ({ d: { page, sheets } }) => {
    await hop(page, `${HOME}/spreadsheet`);
    await expect(main(page).locator('h1:not([data-before])')).toHaveText('Check your questions and answers');
    sheets.trouble('read', { status: 429, body: { error: 'DAILY_LIMIT', limit: 9 } });
    sheets.files.set('answers.xlsx', { rows: many(2) });
    await PICK(page).setInputFiles(file('answers.xlsx', 5000, XLSX));
    await expect.poll(() => wrong(page, SHEET_HINT)).toBe(WORDS(9));
    await seen(page, WORDS(9), 'a spreadsheet');
    await expect(again(page)).toHaveCount(0);
    await expect(main(page)).not.toContainText(W.failed);
    await expect(main(page).getByRole('button', { name: /^Cancel upload/ }), 'nothing is on its way any more').toHaveCount(0);
    await expect(main(page).getByRole('table')).toHaveCount(0);
    await settle(page);
    expect(sheets.calls.map((c) => c.name), 'not tried again by itself').toEqual(['upload', 'store', 'read']);
    await PICK(page).setInputFiles(file('answers.xlsx', 5000, XLSX));
    await expect(main(page).getByRole('table').locator('tbody tr')).toHaveCount(2);
    await expect(main(page)).not.toContainText('You have sent');
  });

  hr('AC-10 Any other 429 for a document is not the limit, straight after one that was too', async ({ d: { page, docs } }) => {
    await hop(page, `${HOME}/new/document`);
    for (const [body, says] of [[{ status: 429, error: 'DAILY_LIMIT', limit: 6 }, WORDS(6)], [{ status: 429, error: 'TOO_MANY', limit: 20 }, W.failed], [{ status: 429, message: 'Too Many Requests' }, W.failed]] as const) {
      docs.trouble('check', body);
      await PICK(page).setInputFiles(file('policy.pdf', 20_480));
      await expect.poll(() => wrong(page, DOC_HINT)).toBe(says);
      await press(main(page), 'Remove policy.pdf').click();
      await expect.poll(() => wrong(page, DOC_HINT)).toBe('');
    }
  });

  hr('AC-10 Any other 429 for a spreadsheet is not the limit, straight after one that was too', async ({ d: { page, sheets } }) => {
    await hop(page, `${HOME}/spreadsheet`);
    for (const [body, says] of [[{ error: 'DAILY_LIMIT', limit: 6 }, WORDS(6)], [{ error: 'TOO_MANY', limit: 20 }, W.failed], [{ message: 'Too Many Requests' }, W.failed], [null, W.failed]] as const) {
      const before = sheets.of('read').length;
      sheets.trouble('read', { status: 429, body });
      await PICK(page).setInputFiles(file('answers.xlsx', 5000, XLSX));
      await expect.poll(() => sheets.of('read').length).toBe(before + 1);
      await expect.poll(() => wrong(page, SHEET_HINT)).toBe(says);
    }
  });
});
