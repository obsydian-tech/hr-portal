import type { Locator, Page } from '@playwright/test';
import { ON_DEV, expect } from './support/fixtures';
import { signOutInApp } from './support/nh-459/world';
import { apart, details, drawn, looks, place, text, withBlocks } from './support/nh-468/photos';
import { check } from './support/nh-468/photo-world';
import { answerOf } from './support/nh-463/world';
import { HRS, MARK, MINE, NEW, W, file, files, fits, focused, go, isReady, nowhere, oneByOne, picker, remove, row, settle, test, type Desk } from './support/nh-468/page';
import { card, field, hop, inOrder, main, onScreen, press, readable, squeeze, tappable, textOf, who, words } from './support/nh-466/page';
import { DOCX, JPG, PDF, PNG, WHO, fileRow, q, withFile } from './support/nh-468/world';
import { hrSaid, reply as replyAs, topics } from './support/nh-466/world';
import { topic } from './support/nh-465/world';
import type { Row } from './support/nh-458/world';

/**
 * NH-468 (HD-11, red), third part: the pages, at 1280 and at 390 (AC-16 to AC-20). Spec onboarding-cards/specs/NH-468.md, section 6; what these tests settle where it is
 * silent is in cards/nh-468.md (T-468.n). The pages talk to the real help desk functions of this tree on a stand-in AWS, and files go to a small real store on this
 * computer (support/nh-468/page.ts), so what left the page is read byte by byte. It is Monday 11 January 2027, 09:14. Every person, word and picture is invented.
 */
test.beforeEach(() => { test.skip(ON_DEV, 'Runs before merge, with the stand-in.'); });

const MB = 1024 * 1024;
const f = (name: string) => `${MARK} ${name}`;
const named = (label: string) => new RegExp(`^\\s*${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*(\\(optional\\))?\\s*\\*?\\s*$`);
const box = (page: Page, label: string): Locator => main(page).getByRole('textbox', { name: named(label) });
const question = (page: Page): Locator => box(page, 'Your question');
const back = (page: Page): Locator => box(page, 'Write back to HR');
const yourReply = (page: Page): Locator => field(main(page), 'Your reply');
const SECRET = 'Is this private, or about someone in HR?';
const no = (page: Page): Locator => main(page).getByRole('radio', { name: /^No, send it to HR/ });
const yes = (page: Page): Locator => main(page).getByRole('radio', { name: /^Yes/ });
const toHr = (page: Page): Locator => press(main(page), 'Send to HR');
const send = (page: Page): Locator => press(main(page), 'Send');
const sendReply = (page: Page): Locator => press(main(page), 'Send the reply');
const opens = (page: Page): Locator => press(main(page), W.open);
/** A link in a new tab may say so to a screen reader. */
const itsLink = (page: Page): Locator => main(page).getByRole('link', { name: /^Open the file( \(opens in a new tab\))?$/ });
const messages = (page: Page): Locator => card(page, 'Messages');
const says = (page: Page, text_: string): Promise<void> => expect(words(main(page), text_).first(), text_).toBeVisible();
const [ASKED, REPLIED, OUTCOME, HR_REPLY, HR_ASK] = [/^\/questions$/, /^\/questions\/[^/]+\/reply$/, /\/outcome$/, /^\/hr\/questions\/[^/]+\/reply$/, /\/ask-back$/];
/** Sipho's question q1, on its page. HR has answered: it is his turn. */
const HIS_TURN = (): Row[] => [...q('q1', { state: 'EMPLOYEE', changed: '2027-01-09T09:30:00.000Z', version: 2 }), hrSaid('q1', '2027-01-09T09:30:00.000Z', 'Please send your certificate.', undefined, { by_name: who('hr-a') })];
const TOPIC = topics([topic('travel', { name: 'Travel', extra_questions: [{ id: 'where', label: 'Where to?', kind: 'text', required: false }] })]);
/** The form, with a question typed. */
async function form(page: Page, words_ = 'My certificate is here.'): Promise<void> { await expect(no(page)).toBeVisible(); await question(page).fill(words_); }
/** The new tab shows the file. */
const shows = async (tab: Page): Promise<void> => { await expect.poll(() => tab.url()).toMatch(/^https:\/\/files\.test\//); await expect(tab.getByText('The file itself')).toBeVisible(); };
/** Nothing of a file was sent anywhere. */
const nothing = (s: Desk, when: string): void => { expect([s.trail, s.sent.length, s.uploads().length], when).toEqual([[], 0, 0]); };

// ================================================================================================ AC-16
test.describe('NH-468 AC-16: asking', () => {
  test('AC-16 Nothing leaves before "No": a picked file shows its name and size only. Then the files go up one after the other, and the question takes them along in their order', async ({ page, w, s }) => {
    await go(w, s, NEW, TOPIC);
    await form(page);
    await main(page).getByRole('combobox', { name: named('Topic') }).selectOption({ label: 'Travel' });
    await inOrder(main(page), ['Where to?', W.add, '(optional)', W.hint, W.choose, SECRET], 'as drawn, between the extra questions and the private one');
    await expect(picker(page)).toHaveAccessibleName(named(W.add));
    const [photo, paper] = [f('card.jpg'), f('payslip.pdf')];
    await picker(page).setInputFiles([file(photo, drawn('small')), file(paper, 122_880)]);
    await expect(row(page, paper)).toBeVisible();
    await picker(page).setInputFiles([file(f('letter.docx'), 2.5 * MB)]);
    await settle(page);
    expect((await files(page)).map((t) => t.replace(/ (\d+ KB)$/, ' $1')), 'the name and the size, and no word about its state').toEqual([`${photo} ${Math.max(1, Math.round(drawn('small').length / 1024))} KB`, `${paper} 120 KB`, `${f('letter.docx')} 2.5 MB`]);
    await expect(main(page).locator('progress')).toHaveCount(0);
    nothing(s, 'before "No"');
    await question(page).fill('My certificate is here, and more.');
    await toHr(page).click({ timeout: 700 }).catch(() => undefined);
    await settle(page);
    nothing(s, 'nor by the button');

    const slow = s.hold('PUT', /store/);
    await no(page).check();
    await slow.reached;
    await expect(row(page, photo)).toContainText(/Uploading, \d+%/);
    await settle(page);
    expect(s.trail, 'the next one waits').toEqual([`link ${photo}`, `file ${photo}`]);
    slow.go();
    for (const n of [photo, paper, f('letter.docx')]) await isReady(page, n);
    expect(s.trail).toEqual(oneByOne(photo, paper, f('letter.docx')));
    expect(s.uploads().filter((c) => c.body.name).map((c) => [c.path, c.body]), 'each is asked for as it is').toEqual([[photo, JPG, drawn('small').length], [paper, PDF, 122_880], [f('letter.docx'), DOCX, 2.5 * MB]].map(([name, type, size]) => ['/uploads', { for: 'question', name, type, size, request_id: expect.stringMatching(/^[A-Za-z0-9_-]{8,64}$/) }]));
    expect(new Set(s.uploads().map((c) => c.body.request_id).filter(Boolean)).size).toBe(3);
    expect(s.sent[0]!.bytes.equals(drawn('small')), 'a small photo leaves byte for byte').toBe(true);
    expect(s.sent.map((x) => x.type)).toEqual([JPG, PDF, DOCX]);
    await nowhere(page, MARK, 'while the files wait');

    await toHr(page).click();
    await expect(page).toHaveURL(/\/ask-hr\/questions\/[\w-]+$/);
    expect(s.posts(ASKED).map((c) => [c.status, c.body.files]), 'once, with the files in the order they were picked').toEqual([[201, s.ids(photo, paper, f('letter.docx'))]]);
    await expect(main(page).getByRole('heading', { level: 1 })).toHaveText('Your question is with HR');
    await inOrder(main(page), ['My certificate is here, and more.', photo, W.from('Sipho'), paper, W.from('Sipho'), f('letter.docx'), W.from('Sipho')], 'they stand under the question that was sent');
    await expect(opens(page)).toHaveCount(3);
    await nowhere(page, MARK, 'after sending');
    await hop(page, NEW);
    await expect(no(page)).toBeVisible();
    await expect(main(page).locator('pp-file'), 'the next question starts without files').toHaveCount(0);
  });

  test('AC-16 "Yes" sends nothing and forgets the files; one that is going is stopped; going back to "No" brings nothing back', async ({ page, w, s }) => {
    await go(w, s, NEW);
    await form(page);
    await picker(page).setInputFiles([file(f('private.pdf')), file(f('doctor.jpg'), drawn('small'))]);
    await expect(row(page, f('doctor.jpg'))).toBeVisible();
    await yes(page).check();
    await expect(main(page).locator('pp-file')).toHaveCount(0);
    expect(await onScreen(page)).not.toContain(MARK);
    await expect(picker(page), 'nothing private can be added').toHaveCount(0);
    await settle(page);
    nothing(s, 'after "Yes"');
    await no(page).check();
    await expect(picker(page)).toBeAttached();
    await settle(page);
    await expect(main(page).locator('pp-file')).toHaveCount(0);
    nothing(s, 'and "No" again');

    const slow = s.hold('PUT', /store/);
    await picker(page).setInputFiles([file(f('first.pdf')), file(f('second.pdf'))]);
    await slow.reached;
    await yes(page).check();
    await expect.poll(() => s.sent[0]!.stopped, { message: 'the one that was going is stopped' }).toBe(true);
    slow.go();
    await settle(page);
    await no(page).check();
    await settle(page);
    expect(s.trail, 'no check, and the second never starts').toEqual([`link ${f('first.pdf')}`, `file ${f('first.pdf')}`]);
    await expect(main(page).locator('pp-file')).toHaveCount(0);
    await nowhere(page, MARK, 'after "Yes"');
    await question(page).fill('Another question.');
    await toHr(page).click();
    await expect(page).toHaveURL(/\/questions\//);
    expect(s.posts(ASKED)[0]!.body.files ?? [], 'nothing of it is sent').toEqual([]);
  });

  test('AC-16 "Yes" while the link is being made: the file never goes. Picking a file while a big photo is still being read does not bring it back either', async ({ page, w, s }) => {
    await go(w, s, NEW);
    await form(page);
    await no(page).check();
    const slow = s.hold('POST', /^\/uploads$/);
    await picker(page).setInputFiles(file(f('one.pdf')));
    await slow.reached;
    await yes(page).check();
    slow.go();
    await settle(page);
    expect(s.trail).toEqual([`link ${f('one.pdf')}`]);
    await no(page).check();
    await picker(page).setInputFiles(file(f('big.jpg'), drawn('16m-full')));
    await yes(page).check();
    await page.waitForTimeout(1500);
    await no(page).check();
    await settle(page);
    expect(s.trail).toEqual([`link ${f('one.pdf')}`]);
    await expect(main(page).locator('pp-file')).toHaveCount(0);
  });

  test('AC-16 Send pressed while a file is going: the button stays busy, and the question goes once, with every file, when they are ready', async ({ page, w, s }) => {
    await go(w, s, NEW);
    await form(page);
    await no(page).check();
    const slow = s.hold('PUT', /store/);
    await picker(page).setInputFiles([file(f('one.pdf')), file(f('two.pdf'))]);
    await slow.reached;
    await toHr(page).click();
    await expect(toHr(page)).toHaveAttribute('aria-busy', 'true');
    await toHr(page).click({ force: true }).catch(() => undefined);
    await settle(page);
    expect(s.posts(ASKED), 'nothing is sent without its files').toHaveLength(0);
    await expect(toHr(page)).toHaveAttribute('aria-busy', 'true');
    slow.go();
    await expect(page).toHaveURL(/\/questions\//);
    expect(s.posts(ASKED).map((c) => c.body.files)).toEqual([s.ids(f('one.pdf'), f('two.pdf'))]);
  });

  test('AC-16 "Yes" while the question waits for a file: it is not sent, then or later', async ({ page, w, s }) => {
    await go(w, s, NEW);
    await form(page);
    await no(page).check();
    const slow = s.hold('PUT', /store/);
    await picker(page).setInputFiles(file(f('one.pdf')));
    await slow.reached;
    await toHr(page).click();
    await yes(page).check();
    slow.go();
    await settle(page);
    await no(page).check();
    await settle(page);
    expect(s.posts(ASKED)).toHaveLength(0);
    await expect(page).toHaveURL(NEW);
    expect(await onScreen(page)).not.toContain('My certificate is here.');
  });

  test('AC-16 A file that is refused stops the sending: nothing goes, the focus is on that file, the words and the other files stay. Without it the question goes', async ({ page, w, s }) => {
    await go(w, s, NEW);
    await form(page);
    s.refuse(/locked/, 'PASSWORD');
    await no(page).check();
    const slow = s.hold('PUT', /store/);
    await picker(page).setInputFiles([file(f('good.pdf')), file(f('locked.pdf')), file(f('last.pdf'))]);
    await slow.reached;
    await toHr(page).click();
    slow.go();
    await expect(row(page, f('locked.pdf'))).toContainText(W.password);
    await isReady(page, f('last.pdf'));
    await focused(page, f('locked.pdf'));
    await expect(toHr(page)).not.toHaveAttribute('aria-busy', 'true');
    await expect(question(page)).toHaveValue('My certificate is here.');
    await toHr(page).click();
    await settle(page);
    await focused(page, f('locked.pdf'));
    expect(s.posts(ASKED), 'never without the refused one, silently').toHaveLength(0);
    await remove(page, f('locked.pdf')).click();
    await expect(row(page, f('locked.pdf'))).toHaveCount(0);
    await toHr(page).click();
    await expect(page).toHaveURL(/\/questions\//);
    expect(s.posts(ASKED).map((c) => c.body.files)).toEqual([s.ids(f('good.pdf'), f('last.pdf'))]);
    expect(s.trail, 'nothing went up twice').toEqual(oneByOne(f('good.pdf'), f('locked.pdf'), f('last.pdf')));
  });

  test('AC-16 The form changed meanwhile: the files stay and none goes up again; the same with a sending that failed', async ({ page, w, s }) => {
    await go(w, s, NEW);
    await form(page);
    await no(page).check();
    await picker(page).setInputFiles([file(f('one.pdf')), file(f('two.jpg'), drawn('small'))]);
    await isReady(page, f('two.jpg'));
    for (const [how, line] of [[{ status: 409, body: { error: 'FORM_CHANGED' } }, W.changed], [500, W.notSent]] as const) {
      s.next('POST', ASKED, how);
      await toHr(page).click();
      await says(page, line);
      for (const n of ['one.pdf', 'two.jpg']) await isReady(page, f(n));
      await expect(question(page)).toHaveValue('My certificate is here.');
    }
    await toHr(page).click();
    await expect(page).toHaveURL(/\/questions\//);
    const ids = s.ids(f('one.pdf'), f('two.jpg'));
    expect(s.posts(ASKED).map((c) => c.body.files)).toEqual([ids, ids, ids]);
    expect(s.trail).toEqual(oneByOne(f('one.pdf'), f('two.jpg')));
  });

  test('AC-16 The server says that a file cannot be used any more: that one says so and can be tried again, from the file the page still holds; the rest stays', async ({ page, w, s }) => {
    await go(w, s, NEW);
    await form(page);
    await no(page).check();
    await picker(page).setInputFiles([file(f('one.pdf')), file(f('two.pdf'), 5000)]);
    await isReady(page, f('two.pdf'));
    const old = s.ids(f('one.pdf'), f('two.pdf'));
    s.next('POST', ASKED, { status: 400, body: { error: 'INVALID_FIELD', field: 'files', upload_id: old[1], code: 'UPLOAD_GONE' } });
    await toHr(page).click();
    await expect(row(page, f('two.pdf'))).toContainText(W.failed);
    await isReady(page, f('one.pdf'));
    await expect(question(page)).toHaveValue('My certificate is here.');
    await press(row(page, f('two.pdf')), W.again).click();
    await isReady(page, f('two.pdf'));
    expect(s.trail).toEqual(oneByOne(f('one.pdf'), f('two.pdf'), f('two.pdf')));
    expect(s.sent[2]!.bytes.equals(s.sent[1]!.bytes)).toBe(true);
    await toHr(page).click();
    await expect(page).toHaveURL(/\/questions\//);
    const now = s.ids(f('one.pdf'), f('two.pdf'));
    expect(now[1], 'a new upload').not.toBe(old[1]);
    expect(s.posts(ASKED).at(-1)!.body.files).toEqual(now);
  });

  test('AC-16 Five files, then the picker goes away; more than five says so and keeps the first five; with one removed there is room again', async ({ page, w, s }) => {
    await go(w, s, NEW);
    await form(page);
    await no(page).check();
    await picker(page).setInputFiles([1, 2, 3, 4].map((n) => file(f(`${n}.pdf`))));
    await isReady(page, f('4.pdf'));
    await expect(words(main(page), W.W3)).toHaveCount(0);
    await picker(page).setInputFiles([file(f('5.pdf')), file(f('6.pdf'))]);
    await says(page, W.W3);
    await isReady(page, f('5.pdf'));
    expect((await files(page)).map((t) => t.split(' ')[1])).toEqual(['1.pdf', '2.pdf', '3.pdf', '4.pdf', '5.pdf']);
    await expect(picker(page)).toHaveCount(0);
    expect(s.trail.join(), 'the sixth never leaves').not.toContain('6.pdf');
    await remove(page, f('2.pdf')).click();
    await expect(picker(page)).toBeAttached();
    await picker(page).setInputFiles(file(f('7.pdf')));
    await isReady(page, f('7.pdf'));
    await expect(picker(page)).toHaveCount(0);
    await toHr(page).click();
    await expect(page).toHaveURL(/\/questions\//);
    expect(s.posts(ASKED).map((c) => [c.status, c.body.files])).toEqual([[201, s.ids(...[1, 3, 4, 5, 7].map((n) => f(`${n}.pdf`)))]]);
  });

  test('AC-16 Cancel stops a file that is going, and the next one starts; one that is ready can be removed and is not sent', async ({ page, w, s }) => {
    await go(w, s, NEW);
    await form(page);
    await no(page).check();
    const slow = s.hold('PUT', /store/);
    await picker(page).setInputFiles([file(f('one.pdf')), file(f('two.pdf')), file(f('three.pdf'))]);
    await slow.reached;
    await row(page, f('one.pdf')).getByRole('button', { name: `Cancel upload of ${f('one.pdf')}`, exact: true }).click();
    await expect.poll(() => s.sent[0]!.stopped).toBe(true);
    await expect(row(page, f('one.pdf'))).toHaveCount(0);
    await isReady(page, f('three.pdf'));
    slow.go();
    await remove(page, f('three.pdf')).click();
    await toHr(page).click();
    await expect(page).toHaveURL(/\/questions\//);
    expect(s.trail).toEqual([`link ${f('one.pdf')}`, `file ${f('one.pdf')}`, ...oneByOne(f('two.pdf'), f('three.pdf'))]);
    expect(s.posts(ASKED).map((c) => c.body.files)).toEqual([s.ids(f('two.pdf'))]);
  });

  test('AC-16 What the page can see by itself: the wrong kind, too big, and a picture that cannot be read. Each says so, and nothing is sent anywhere', async ({ page, w, s }) => {
    await go(w, s, NEW);
    await form(page);
    await no(page).check();
    const cases: [string, ReturnType<typeof file>, string][] = [
      ['an iPhone photo', file(f('photo.heic'), 5000, 'image/heic'), W.W1], ['an old Word file', file(f('letter.doc'), 5000, 'application/msword'), W.W1], ['a name without an ending', file(f('payslip'), 5000, PDF), W.W1], ['a sheet', file(f('pay.xlsx'), 5000), W.W1],
      ['a PDF of 12.4 MB', file(f('scan.pdf'), Math.round(12.4 * MB)), W.big('12.4')], ['a Word file of 11 MB', file(f('book.docx'), 11 * MB), W.big('11')], ['one byte too many', file(f('edge.pdf'), 10 * MB + 1), W.big('10')],
      ['words named as a photo', file(f('no.jpg'), 5000), W.W2], ['half a PNG', file(f('no.png'), Buffer.from('89504e470d0a1a0a0000000d', 'hex')), W.W2],
      ['a photo of 12.4 MB that is not made smaller', file(f('heavy.jpg'), Buffer.concat([drawn('small'), Buffer.alloc(Math.round(12.4 * MB) - drawn('small').length)])), W.big('12.4')],
    ];
    for (const [what, one, line] of cases) {
      await picker(page).setInputFiles(one);
      await expect(row(page, one.name), what).toContainText(line);
      await toHr(page).click();
      await focused(page, one.name);
      await expect(question(page)).toHaveValue('My certificate is here.');
      await remove(page, one.name).click();
      await expect(main(page).locator('pp-file')).toHaveCount(0);
    }
    nothing(s, 'none of them left the page');
    expect(s.posts(ASKED)).toHaveLength(0);
    await picker(page).setInputFiles([file(f('EXACT.PDF'), 10 * MB), file(f('photo.JPEG'), drawn('small'))]);
    await isReady(page, f('photo.JPEG'));
    await isReady(page, f('EXACT.PDF'));
  });

  test('AC-16 What the check says: each answer in its own words, exactly', async ({ page, w, s }) => {
    await go(w, s, NEW);
    await form(page);
    await no(page).check();
    const cases: [string, string, string][] = [
      ['a.pdf', 'WRONG_KIND', W.W1], ['b.jpg', 'WRONG_KIND', W.W1], ['c.pdf', 'PASSWORD', W.password], ['d.docx', 'PASSWORD', W.password], ['e.pdf', 'RISKY', W.refused(f('e.pdf'))], ['g.docx', 'BROKEN', W.refused(f('g.docx'))], ['h.pdf', 'TOO_LARGE', W.refused(f('h.pdf'))],
      ['i.jpg', 'BROKEN', W.W2], ['j.jpg', 'TOO_LARGE', W.W2],
    ];
    for (const [name, code, line] of cases) {
      s.refuse(new RegExp(` ${name.replace('.', '\\.')}$`), code);
      await picker(page).setInputFiles(file(f(name), name.endsWith('.jpg') ? drawn('small') : 5000));
      const at = row(page, f(name));
      await expect(words(at, line), `${name}: ${code}`).toBeVisible();
      await expect(at).not.toContainText(W.ready);
      await expect(at.getByRole('button', { name: /try again/i }), `${name}: the same file would be refused again`).toHaveCount(0);
      await remove(page, f(name)).click();
    }
  });

  test('AC-16 A file that did not arrive or could not be checked says so, and "Try again" sends the same file; the others stay', async ({ page, w, s }) => {
    await go(w, s, NEW);
    await form(page);
    await no(page).check();
    await picker(page).setInputFiles(file(f('fine.pdf')));
    await isReady(page, f('fine.pdf'));
    const cases: [string, () => void][] = [
      ['link.pdf', () => s.next('POST', /^\/uploads$/, 500)], ['store.pdf', () => s.next('PUT', /store/, 403)], ['check.pdf', () => s.next('POST', /\/check$/, 500)],
      ['nofile.pdf', () => s.next('POST', /\/check$/, { status: 409, body: { error: 'NO_FILE' } })], ['gone.pdf', () => s.next('POST', /\/check$/, { status: 409, body: { error: 'UPLOAD_GONE' } })],
    ];
    for (const [name, trouble] of cases) {
      trouble();
      const one = file(f(name), Buffer.from(`only ${name}`));
      await picker(page).setInputFiles(one);
      await expect(words(row(page, one.name), W.failed), name).toBeVisible();
      await toHr(page).click();
      await focused(page, one.name);
      await press(row(page, one.name), W.again).click();
      await isReady(page, one.name);
      expect(s.sent.at(-1)!.bytes.toString(), name).toBe(`only ${name}`);
      await isReady(page, f('fine.pdf'));
      await remove(page, one.name).click();
    }
    expect(s.posts(ASKED)).toHaveLength(0);
  });

  test('AC-16 The files are only in the page: gone after a reload, and gone for the next person on the same phone, who never sees or sends them', async ({ page, w, s }) => {
    await go(w, s, NEW);
    await form(page);
    await picker(page).setInputFiles([file(f('mine.jpg'), drawn('small')), file(f('mine.pdf'))]);
    await expect(row(page, f('mine.pdf'))).toBeVisible();
    await nowhere(page, MARK, 'before "No"');
    await page.reload();
    await expect(no(page)).toBeVisible();
    await expect(main(page).locator('pp-file')).toHaveCount(0);
    await no(page).check();
    const slow = s.hold('PUT', /store/);
    await picker(page).setInputFiles([file(f('two.pdf')), file(f('three.pdf'))]);
    await slow.reached;
    await signOutInApp(page);
    await expect.poll(() => s.sent[0]!.stopped, { message: 'signing out stops what is going' }).toBe(true);
    slow.go();
    await settle(page);
    expect(s.trail).toEqual([`link ${f('two.pdf')}`, `file ${f('two.pdf')}`]);
    await nowhere(page, MARK, 'after signing out');
    expect(await onScreen(page)).not.toContain(MARK);
    const { P, addPerson } = await import('./support/nh-459/world');
    await addPerson(w, P.other);
    await w.signIn.signInAs(P.other); // on the page that signing out led to: a new load would empty its memory anyway
    await expect(page).toHaveURL(P.other.lands);
    s.me = WHO.zodwa;
    await hop(page, NEW);
    await expect(no(page)).toBeVisible();
    await no(page).check();
    await settle(page);
    await expect(main(page).locator('pp-file')).toHaveCount(0);
    expect(s.trail).toHaveLength(2);
  });
});

// ================================================================================================ AC-17
test.describe('NH-468 AC-17: big photos are made smaller on the page', () => {
  /** A picture drawn by the browser: four colours in the corners, a black bar on top, and a clear hole if asked. */
  const paint = async (page: Page, wide: number, high: number, type: string, hole = false): Promise<Buffer> => Buffer.from(await page.evaluate(async ([w, h, t, clear]) => {
    const c = new OffscreenCanvas(w, h); const g = c.getContext('2d')!;
    [['#d02020', 0, 0], ['#20a020', 1, 0], ['#2040d0', 0, 1], ['#e0c020', 1, 1]].forEach(([k, x, y]) => { g.fillStyle = k as string; g.fillRect((x as number) * (w / 2), (y as number) * (h / 2), w / 2, h / 2); });
    g.fillStyle = '#000'; g.fillRect(0, 0, w, h / 12);
    if (clear) g.clearRect(w / 4, h / 4, w / 2, h / 2);
    const bytes = new Uint8Array(await (await c.convertToBlob({ type: t, quality: 0.9 })).arrayBuffer());
    let out = ''; for (let i = 0; i < bytes.length; i += 32_768) out += String.fromCharCode(...bytes.subarray(i, i + 32_768));
    return btoa(out);
  }, [wide, high, type, hole] as const), 'base64');

  test('AC-17 A photo of 12 million dots taken lying down leaves as a JPG of about 8 million, upright and in the same shape, without its place; the real check takes it', async ({ page, w, s }) => {
    test.setTimeout(120_000);
    await go(w, s, NEW);
    await form(page);
    const photo = withBlocks(await paint(page, 4000, 3000, JPG), [details({ turn: 6, gps: [{ tag: 1, type: 2, value: Buffer.from('S\0') }, { tag: 2, type: 5, value: place(33, 55, 31_416) }], first: [text(0x010e, 'Marigold corner')] })]);
    // More than 10 MB: how heavy it is counts only after it was made smaller.
    const heavy = Buffer.concat([photo, Buffer.alloc(11 * MB - photo.length)]);
    await picker(page).setInputFiles(file(f('street.jpg'), heavy));
    await no(page).check();
    await isReady(page, f('street.jpg'));
    const [out] = s.sent;
    const [was, is] = await looks(page, [photo, out!.bytes]);
    expect([was!.w, was!.h], 'as a person sees it, it stands').toEqual([3000, 4000]);
    expect(is!.w * is!.h, `${is!.w} by ${is!.h}`).toBeGreaterThan(7_500_000);
    expect(is!.w * is!.h, `${is!.w} by ${is!.h}`).toBeLessThanOrEqual(8_100_000);
    expect(Math.abs(is!.w / is!.h - 0.75), 'the same shape, standing').toBeLessThan(0.002);
    expect(apart(was!, is!).mean, 'it looks the same, the right way up').toBeLessThan(4);
    expect(out!.bytes.includes('Marigold'), 'the hidden details are gone').toBe(false);
    expect(s.uploads()[0]!.body, 'asked for as what it is now').toMatchObject({ name: f('street.jpg'), type: JPG, size: out!.bytes.length });
    expect(out!.type).toBe(JPG);
    const { checked } = await check([{ name: 'what left the page', bytes: out!.bytes }]);
    expect(answerOf(checked[0]!.answers[0]!).state).toBe('READY');
  });

  test('AC-17 A photo of 5 million dots, and one of exactly 8 million, leave byte for byte with their own name and kind', async ({ page, w, s }) => {
    await go(w, s, NEW);
    await form(page);
    await no(page).check();
    const five = withBlocks(await paint(page, 2500, 2000, JPG), [details({ turn: 6, first: [text(0x010e, 'Marigold corner')] })]);
    const eight = await paint(page, 3200, 2500, PNG);
    await picker(page).setInputFiles([file(f('five.jpeg'), five), file(f('eight.png'), eight)]);
    await expect.poll(() => s.trail.length).toBe(6);
    expect(s.sent[0]!.bytes.equals(five)).toBe(true);
    expect(s.sent[1]!.bytes.equals(eight)).toBe(true);
    expect(s.uploads().filter((c) => c.body.name).map((c) => [c.body.name, c.body.type])).toEqual([[f('five.jpeg'), JPG], [f('eight.png'), PNG]]);
  });

  test('AC-17 A PNG of over 8 million dots with clear parts leaves on white, as a JPG named so; the real check takes it, and the question goes with it', async ({ page, w, s }) => {
    test.setTimeout(120_000);
    await go(w, s, NEW);
    await form(page);
    await no(page).check();
    const clear = await paint(page, 3600, 2700, PNG, true);
    await picker(page).setInputFiles(file(f('stamp.PNG'), clear));
    const small = /^Zebra9 stamp\.jpg$/;
    await isReady(page, small);
    const [out] = s.sent;
    expect(s.uploads()[0]!.body).toMatchObject({ name: f('stamp.jpg'), type: JPG, size: out!.bytes.length });
    expect(out!.type).toBe(JPG);
    const [was, is] = await looks(page, [clear, out!.bytes]);
    expect(apart(was!, is!).mean, 'the clear part is white').toBeLessThan(4);
    const middle = (24 * 48 + 24) * 3;
    for (const v of is!.dots.slice(middle, middle + 3)) expect(v, 'white in the middle').toBeGreaterThan(248);
    const { checked } = await check([{ name: 'what left the page', bytes: out!.bytes }]);
    expect(answerOf(checked[0]!.answers[0]!).state).toBe('READY');
    await toHr(page).click();
    await expect(page).toHaveURL(/\/questions\//);
  });
});

// ================================================================================================ AC-18
test.describe("NH-468 AC-18: the employee's question", () => {
  const CODE = `${MARK} <img src=x onerror="document.title='run'"><b>bold</b>.pdf`;
  const TALK = (): Row[] => {
    const [head, first] = HIS_TURN();
    const shown = (id: string, name: string, type: string, size: number) => ({ id, name, type, size });
    return [
      ...['f1', 'f2', 'h1'].map((id) => fileRow('q1', id)), { ...head!, version: 3, hr_last: 'ask' }, { ...first!, files: [shown('f1', f('id front.jpg'), JPG, 122_880), shown('f2', CODE, PDF, 2.5 * MB)] },
      hrSaid('q1', '2027-01-09T09:30:00.000Z', 'Here is your letter.', undefined, { by_name: who('hr-a'), files: [shown('h1', f('signed letter.pdf'), PDF, 1000)] }),
      hrSaid('q1', '2027-01-09T10:30:00.000Z', 'Which bank is it for?', undefined, { by_name: who('hr-a'), kind: 'ask' }),
    ];
  };

  test('AC-18 Each message has its own files under it: the name as it was typed, the size and who sent it. A question back says that HR asked', async ({ page, w, s }) => {
    await go(w, s, `${MINE}/q1`, TALK());
    await inOrder(messages(page), ['Words of q1', f('id front.jpg'), '120 KB', W.from('Sipho'), W.open, CODE, '2.5 MB', W.from('Sipho'), W.open, 'Here is your letter.', f('signed letter.pdf'), '1 KB', W.fromHr, W.open, 'asked', 'Which bank is it for?'], 'under the right message');
    expect(await messages(page).locator('pp-file b, pp-file img').count(), 'page code in a name is only text').toBe(0);
    await expect(page).not.toHaveTitle('run');
    await expect(opens(page)).toHaveCount(3);
    await expect(messages(page).getByRole('button', { name: /^(Remove|Cancel)/ }), 'nothing that was sent can be taken away').toHaveCount(0);
    await expect(messages(page)).not.toContainText(W.ready);
    await expect(messages(page).getByRole('list', { name: W.attached, exact: true }).first()).toBeVisible();
    await nowhere(page, MARK, 'one question');
  });

  test('AC-18 Writing back with a file alone is enough; with neither words nor a file it is not; the file is gone from the part once it was sent, and stays when the sending failed', async ({ page, w, s }) => {
    await go(w, s, `${MINE}/q1`, q('q1'));
    await expect(back(page)).toBeVisible();
    await send(page).click();
    await says(page, W.required);
    expect(s.posts(REPLIED)).toHaveLength(0);
    await inOrder(main(page), ['Write back to HR', W.add, W.hint], 'the part stands with the field');
    await picker(page).setInputFiles(file(f('certificate.pdf')));
    await isReady(page, f('certificate.pdf'));
    for (const [how, line] of [[500, W.notSent], [{ status: 409, body: { error: 'FORM_CHANGED' } }, W.changed]] as const) {
      s.next('POST', REPLIED, how);
      await send(page).click();
      await says(page, line);
      await isReady(page, f('certificate.pdf'));
    }
    await send(page).click();
    await expect(messages(page).locator('pp-file')).toHaveCount(1);
    await inOrder(messages(page), ['Words of q1', f('certificate.pdf'), W.from('Sipho')], 'the file is a message of its own');
    await expect(main(page).locator('pp-file'), 'and no longer waits below').toHaveCount(1);
    const last = s.posts(REPLIED).at(-1)!;
    expect([last.status, last.body.files, (last.body.words ?? '').trim()]).toEqual([200, s.ids(f('certificate.pdf')), '']);
    expect(s.trail).toEqual(oneByOne(f('certificate.pdf')));
    await back(page).fill('One more thing.');
    await send(page).click();
    await expect(messages(page)).toContainText('One more thing.');
    expect(s.posts(REPLIED).at(-1)!.body.files ?? [], 'the next one takes nothing along').toEqual([]);
  });

  for (const [press_, outcome, line] of [['Yes, sorted', 'sorted', 'Thank you.'], ['Not sorted', 'not_sorted', '']] as const) {
    test(`AC-18 "Is this sorted?", "${press_}": the files go with that answer${line ? ', words too' : ', also without words'}`, async ({ page, w, s }) => {
      await go(w, s, `${MINE}/q1`, HIS_TURN());
      await press(main(page), press_).click();
      const slow = s.hold('PUT', /store/);
      await picker(page).setInputFiles(file(f('proof.jpg'), drawn('small')));
      await slow.reached;
      if (line) await back(page).fill(line);
      await send(page).click();
      await expect(send(page)).toHaveAttribute('aria-busy', 'true');
      expect(s.posts(OUTCOME)).toHaveLength(0);
      slow.go();
      await expect(messages(page).locator('pp-file')).toHaveCount(1);
      expect(s.posts(REPLIED)).toHaveLength(0);
      expect(s.posts(OUTCOME).map((c) => [c.status, c.body.outcome, c.body.files, c.body.words ?? ''])).toEqual([[200, outcome, s.ids(f('proof.jpg')), line]]);
      await inOrder(messages(page), ['Please send your certificate.', ...(line ? [line] : []), f('proof.jpg'), W.from('Sipho')], 'it stands under his own words');
    });
  }

  test('AC-18 Opening: the tab is there before the answer and then shows the file; the page keeps a link for a browser that opened none; nothing is shown inside the page', async ({ page, w, s }) => {
    await go(w, s, `${MINE}/q1`, TALK());
    const slow = s.hold('GET', /\/files\/f2$/);
    const [tab] = await Promise.all([page.waitForEvent('popup'), opens(page).nth(1).click()]);
    await slow.reached;
    expect(s.opened).toEqual([]);
    slow.go();
    await shows(tab);
    expect(s.calls.filter((c) => c.path.includes('/files/')).map((c) => c.path), 'the one that was pressed, once').toEqual(['/questions/q1/files/f2']);
    await expect(main(page).getByText(W.noTab)).toBeVisible();
    const link = itsLink(page);
    await expect(link).toHaveAttribute('href', tab.url());
    await expect(link).toHaveAttribute('target', '_blank');
    expect(await tab.evaluate(() => window.opener), 'the file cannot reach back into our page').toBeNull();
    await expect(page.locator('iframe, embed, object')).toHaveCount(0);
    await expect(main(page).locator('img[src*="files.test"]')).toHaveCount(0);
    await tab.close();
  });

  test('AC-18 A browser that opens no tab: the link does it. A file that cannot be opened says so, leaves no empty tab, and the next press works', async ({ page, w, s }) => {
    await go(w, s, `${MINE}/q1`, TALK());
    await page.evaluate(() => { (window as any).was = window.open; window.open = () => null; });
    await opens(page).first().click();
    const link = itsLink(page);
    await expect(link).toHaveAttribute('href', /^https:\/\/files\.test\//);
    const [tab] = await Promise.all([page.context().waitForEvent('page'), link.click()]);
    await shows(tab);
    await tab.close();
    await page.evaluate(() => { window.open = (window as any).was; });
    for (const how of [500, 404]) {
      s.next('GET', /\/files\//, how);
      await opens(page).nth(2).click();
      await says(page, W.notOpened);
      await expect.poll(() => page.context().pages().length, { message: 'no empty tab stays' }).toBe(1);
      await expect(messages(page), 'his own question stays').toContainText('Words of q1');
    }
    const [next] = await Promise.all([page.waitForEvent('popup'), opens(page).nth(2).click()]);
    await shows(next);
    await expect(words(main(page), W.notOpened)).toHaveCount(0);
  });
});

// ================================================================================================ AC-19
test.describe("NH-468 AC-19: HR's question", () => {
  const LETTER = (): Row[] => withFile('q1', 'f1', {}, { name: f('certificate.jpg') });

  test('AC-19 The employee\'s file stands under the question; a reply takes its file along and shows it as from HR; the part is empty again', async ({ page, w, s }) => {
    await go(w, s, `${HRS}/q1`, LETTER());
    await inOrder(messages(page), ['Words of q1', f('certificate.jpg'), W.from('Sipho'), W.open], 'his file');
    await inOrder(card(page, 'Reply to Sipho'), ['Your reply', W.add, '(optional)', W.hint, 'Send the reply'], 'the part, as drawn');
    await picker(page).setInputFiles(file(f('signed.pdf')));
    await isReady(page, f('signed.pdf'));
    await expect(card(page, 'Reply to Sipho').getByRole('list', { name: W.attached, exact: true })).toBeVisible();
    expect(s.uploads()[0]).toMatchObject({ path: '/hr/uploads', body: { for: 'reply', question_id: 'q1', name: f('signed.pdf'), type: PDF, size: 122_880 } });
    await sendReply(page).click();
    await says(page, W.required);
    expect(s.posts(HR_REPLY), 'HR writes something too').toHaveLength(0);
    await isReady(page, f('signed.pdf'));
    await yourReply(page).fill('Here is your letter.');
    await sendReply(page).click();
    await inOrder(messages(page), ['Words of q1', f('certificate.jpg'), 'Here is your letter.', f('signed.pdf'), W.fromHr], 'the reply and its file');
    expect(s.posts(HR_REPLY).map((c) => [c.status, c.body])).toEqual([[200, { request_id: expect.any(String), version: 1, words: 'Here is your letter.', files: s.ids(f('signed.pdf')) }]]);
    await expect(card(page, 'Reply to Sipho').locator('pp-file')).toHaveCount(0);
    await nowhere(page, MARK, 'one question for HR');
  });

  test('AC-19 A reply and a question back each keep their own files; a note has no files; sending one leaves the other', async ({ page, w, s }) => {
    await go(w, s, `${HRS}/q1`, q('q1'));
    await yourReply(page).fill('Half a reply');
    await picker(page).setInputFiles(file(f('for the reply.pdf')));
    await isReady(page, f('for the reply.pdf'));
    await press(main(page), 'Ask Sipho something').click();
    const asking = field(main(page), 'Your question');
    await expect(asking).toBeVisible();
    await expect(row(page, f('for the reply.pdf')), 'the reply\'s file is not on the question back').toHaveCount(0);
    await picker(page).setInputFiles(file(f('form to fill in.docx')));
    await isReady(page, f('form to fill in.docx'));
    await press(main(page), 'Cancel').click();
    await isReady(page, f('for the reply.pdf'));
    await expect(row(page, f('form to fill in.docx'))).toHaveCount(0);
    await press(main(page), 'Add a note only HR sees').click();
    await expect(field(main(page), 'Your note')).toBeVisible();
    await expect(picker(page), 'no files on a note').toHaveCount(0);
    await expect(main(page).locator('pp-file')).toHaveCount(0);
    await field(main(page), 'Your note').fill('Payroll knows');
    await press(main(page), 'Save').click();
    await expect(card(page, 'Notes only HR sees')).toContainText('Payroll knows');
    expect(s.posts(/\/notes$/)[0]!.body).not.toHaveProperty('files');
    await press(main(page), 'Ask Sipho something').click();
    await isReady(page, f('form to fill in.docx'));
    await asking.fill('Please fill this in.');
    await press(main(page), 'Send').click();
    await inOrder(messages(page), ['Words of q1', 'asked', 'Please fill this in.', f('form to fill in.docx'), W.fromHr], 'the question back with its file');
    expect(s.posts(HR_ASK).map((c) => [c.status, c.body.files])).toEqual([[200, s.ids(f('form to fill in.docx'))]]);
    await expect(yourReply(page)).toHaveValue('Half a reply');
    await isReady(page, f('for the reply.pdf'));
    await sendReply(page).click();
    await expect(messages(page)).toContainText('Half a reply');
    expect(s.posts(HR_REPLY).map((c) => [c.status, c.body.files])).toEqual([[200, s.ids(f('for the reply.pdf'))]]);
    expect(s.trail).toEqual(oneByOne(f('for the reply.pdf'), f('form to fill in.docx')));
  });

  test('AC-19 A colleague replied first: the files stay with the words, and go with the next press without going up again. A refused one stops the sending here too', async ({ page, w, s }) => {
    await go(w, s, `${HRS}/q1`, q('q1'));
    await yourReply(page).fill('Here it is.');
    s.refuse(/locked/, 'PASSWORD');
    await picker(page).setInputFiles([file(f('signed.pdf')), file(f('locked.pdf'))]);
    await expect(row(page, f('locked.pdf'))).toContainText(W.password);
    await sendReply(page).click();
    await focused(page, f('locked.pdf'));
    expect(s.posts(HR_REPLY)).toHaveLength(0);
    await remove(page, f('locked.pdf')).click();
    await s.they(replyAs(WHO.hr2, { version: 1, words: 'I am on it.', request_id: 'colleague-01' }));
    await sendReply(page).click();
    await says(page, W.changed);
    await expect(messages(page)).toContainText('I am on it.');
    await expect(yourReply(page)).toHaveValue('Here it is.');
    await isReady(page, f('signed.pdf'));
    await sendReply(page).click();
    await inOrder(messages(page), ['I am on it.', 'Here it is.', f('signed.pdf')], 'both replies');
    const ids = s.ids(f('signed.pdf'));
    expect(s.posts(HR_REPLY).filter((c) => c.body.words === 'Here it is.').map((c) => [c.status, c.body.version, c.body.files])).toEqual([[409, 1, ids], [200, 2, ids]]);
    expect(s.trail).toEqual(oneByOne(f('signed.pdf'), f('locked.pdf')));
  });

  for (const status of [404, 403]) {
    test(`AC-19 Opening a file of a question somebody limited (${status}): the question, the files and what was typed leave the screen`, async ({ page, w, s }) => {
      await go(w, s, `${HRS}/q1`, LETTER());
      await yourReply(page).fill('Half a reply');
      await picker(page).setInputFiles(file(f('signed.pdf')));
      await isReady(page, f('signed.pdf'));
      s.next('GET', /\/files\//, { status, body: { error: status === 404 ? 'NOT_FOUND' : 'FORBIDDEN' } });
      await opens(page).first().click();
      await says(page, W.wrong);
      expect(await onScreen(page)).not.toMatch(new RegExp(`${MARK}|Words of q1|Half a reply|Sipho`));
      await expect.poll(() => page.context().pages().length, { message: 'no empty tab stays' }).toBe(1);
      expect(s.opened).toEqual([]);
    });
  }

  test('AC-19 Opening works from HR\'s side, and a fault says so and leaves the question. Files never go along to the next question', async ({ page, w, s }) => {
    await go(w, s, `${HRS}/q1`, [...LETTER(), ...q('q2')]);
    s.next('GET', /\/files\//, 500);
    await opens(page).first().click();
    await says(page, W.notOpened);
    await expect(messages(page)).toContainText('Words of q1');
    const [tab] = await Promise.all([page.waitForEvent('popup'), opens(page).first().click()]);
    await shows(tab);
    await tab.close();
    expect(s.calls.filter((c) => c.path.includes('/files/')).map((c) => [c.path, c.status])).toEqual([['/hr/questions/q1/files/f1', 500], ['/hr/questions/q1/files/f1', 200]]);
    const slow = s.hold('PUT', /store/);
    await picker(page).setInputFiles([file(f('one.pdf')), file(f('two.pdf'))]);
    await slow.reached;
    await yourReply(page).fill('Here it is.');
    await sendReply(page).click();
    await hop(page, `${HRS}/q2`);
    await expect(main(page).getByRole('heading', { level: 1 })).toHaveText('Words of q2');
    slow.go();
    await settle(page);
    expect(s.posts(HR_REPLY), 'nothing is sent on either').toHaveLength(0);
    await expect(main(page).locator('pp-file')).toHaveCount(0);
    expect(s.trail).toEqual([`link ${f('one.pdf')}`, `file ${f('one.pdf')}`]);
  });
});

// ================================================================================================ AC-20
test.describe('NH-468 AC-20: long names, five files, the keyboard, light and dark', () => {
  const LONG = (n: number, end: string) => `${MARK}${String(n).repeat(200 - MARK.length - end.length)}${end}`;
  const FIVE = [LONG(1, '.pdf'), LONG(2, '.docx'), LONG(3, '.pdf'), LONG(4, '.pdf'), LONG(5, '.pdf')];
  const LAID = (): Row[] => { const rows = HIS_TURN(); return [rows[0]!, { ...rows[1]!, files: FIVE.map((name, i) => ({ id: `f${i}`, name: name.replace('Zebra9', 'Zebra8'), type: PDF, size: 122_880 })) }, { ...rows[2]!, files: [{ id: 'h1', name: LONG(6, '.pdf'), type: PDF, size: 122_880 }] }]; };

  for (const [what, path, rows] of [['asking', NEW, () => []], ["the employee's question", `${MINE}/q1`, LAID], ["HR's question", `${HRS}/q1`, LAID]] as [string, string, () => Row[]][]) {
    test(`AC-20 ${what}: five names of 200 characters without a space, and what is refused, fit, can be read and pressed, in light and dark`, async ({ page, w, s }) => {
      test.setTimeout(90_000);
      await go(w, s, path, rows());
      if (path === NEW) { await form(page); await no(page).check(); }
      s.refuse(/^Zebra94/, 'BROKEN');
      await picker(page).setInputFiles(FIVE.map((n) => file(n, 2000)));
      await isReady(page, FIVE[4]!);
      await expect(row(page, FIVE[3]!)).toContainText("couldn't be accepted");
      for (const n of FIVE) expect(squeeze(await textOf(main(page)))).toContain(n);
      await fits(page, what);
      await tappable(page, what);
      await readable(page, 'main', what);
    });
  }

  test('AC-20 By keyboard alone: choose a file, remove it, send, and open a file', async ({ page, w, s }, info) => {
    test.skip(info.project.name !== 'desktop-1280', 'A keyboard belongs to the wide screen.');
    await go(w, s, `${MINE}/q1`, withFile('q1', 'f1', {}, { name: f('old.pdf'), type: PDF }));
    await expect(back(page)).toBeVisible();
    const to = async (l: Locator, name: string): Promise<void> => {
      for (let i = 0; i < 60; i += 1) { if (await l.evaluate((e) => e === document.activeElement).catch(() => false)) return; await page.keyboard.press('Tab'); }
      throw new Error(`the Tab key never reaches ${name}`);
    };
    const chosen = page.waitForEvent('filechooser'); // before the keys: the browser is told in good time that no window of its own may open
    await back(page).focus();
    await to(picker(page), 'the picker');
    await page.keyboard.press('Enter');
    const chooser = await chosen;
    expect(chooser.isMultiple(), 'more than one at once').toBe(true);
    await chooser.setFiles([file(f('one.pdf')), file(f('two.pdf'))]);
    await isReady(page, f('two.pdf'));
    await to(remove(page, f('one.pdf')), '"Remove"');
    await page.keyboard.press('Enter');
    await expect(row(page, f('one.pdf'))).toHaveCount(0);
    await back(page).focus();
    await to(send(page), '"Send"');
    await page.keyboard.press('Enter');
    await expect(messages(page).locator('pp-file')).toHaveCount(2);
    expect(s.posts(REPLIED).map((c) => c.body.files)).toEqual([s.ids(f('two.pdf'))]);
    await page.evaluate(() => { (document.activeElement as HTMLElement | null)?.blur(); });
    await to(opens(page).first(), '"Open the file"');
    const [tab] = await Promise.all([page.waitForEvent('popup'), page.keyboard.press('Enter')]);
    await shows(tab);
  });
});
