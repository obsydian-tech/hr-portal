import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { ON_DEV, type SignInPage } from './support/fixtures';
import type { CognitoFake } from './support/cognito-fake';
import type { ModulesFake } from './support/mod-02/modules-fake';
import { COMPANY_ID, WHO, enter, quiet, watchErrors, type HireFake, type Who } from './support/rec-ui/harness';
import { RW, detailsCard, main, nextStepCard, openRecord, personHeader, readDetails, readHeader, readNextStep, tabNames } from './support/rec-ui-02/record';
import { CAND, MGR, enterAs, seedWorld } from './support/nh-301-b/world';
import {
  CW, DOCX, KIT_ADDED, KIT_CV, LIMIT, PDF, chooseLabel, cvButton, cvCard, expect, fileInput, fileOf, fileRow, giveTyped, mgrTest, removeDialog, replaceWith, test, wordsIn,
  type CvFake, type CvRefusal, type Step,
} from './support/nh-321-page/cv';

/**
 * NH-321 step B · The CV card on the candidate record (Jira NH-321, red; lock acceptance-lock/nh-321-page). Spec:
 * onboarding-cards/specs/NH-321.md, D-321.18 to D-321.20, "Screen words" (W-321.1 to W-321.10) and "Step B lock nh-321-page" (AC-B1 to
 * AC-B12). Kit: recruitment.html "Candidate: overview, with a CV", "Remove the CV" (and phone), design system 40cfe2b. Where the spec is
 * silent, cards/nh-321-page.md says what these tests take (T-321B.x). Every test runs at 1280 and 390 wide unless it says why not. AC-B11 is a
 * guard (it passes before and after); every other test fails until the card is built. No dev test: step A's AC-A15 is this card's one.
 * Nothing here calls Bedrock or any paid AI.
 */

type Fx = { page: Page; signIn: SignInPage; cognito: CognitoFake | null; modules: ModulesFake | null; hire: HireFake | null };
const BONGANI = 'cand-bongani';
const NEW_PDF = fileOf('Bongani CV 2026.pdf', PDF, 1_258_291); // 1.2 MB
const NEW_ADDED = CW.added('3 Nov 2026', 'Thandi Dube');
const phone = () => test.info().project.name === 'phone-390';
const noBackendOnly = () => test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the stand-in API.');
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

async function recruiterOn(fx: Fx, id = BONGANI, who: Who = WHO.recruiterA): Promise<void> {
  await enter(fx.page, fx.signIn, fx.cognito, fx.modules, fx.hire, who);
  await openRecord(fx.page, id);
}
/** Moves to another record inside the app, with no reload. */
const moveTo = (page: Page, id: string) => page.evaluate((to) => { history.pushState({}, '', `/hire/candidates/${to}`); dispatchEvent(new PopStateEvent('popstate', { state: {} })); }, id);
const words = (page: Page, s: string) => cvCard(page).getByText(s, { exact: true });
/** The saved file's row: its name, its size and who added it when, and nothing of an upload left. */
async function savedRow(page: Page, name: string, size: string, added: string): Promise<void> {
  const row = fileRow(page, name);
  await expect(row).toHaveCount(1);
  await expect(row.getByText(name, { exact: true })).toBeVisible();
  await expect(row.getByText(size, { exact: true })).toBeVisible();
  await expect(row.getByText(added, { exact: true })).toBeVisible();
  await expect(cvCard(page).getByText(CW.uploading)).toHaveCount(0);
  await expect(words(page, CW.none)).toHaveCount(0);
}
async function recruiterButtons(page: Page, name: string): Promise<void> {
  await expect(cvButton(page, CW.open)).toBeVisible();
  await expect(cvButton(page, CW.replace)).toBeVisible();
  await expect(cvButton(page, CW.removeFile(name))).toBeVisible();
}
/** No company id, company key or key of the store travels in any call the card made. */
function noCompany(cv: CvFake): void {
  for (const c of cv.calls.filter((x) => x.step !== 'put')) {
    expect(c.search, `${c.method} ${c.path}: no query`).toBe('');
    const all = `${c.path} ${JSON.stringify(Object.entries(c.headers).filter(([k]) => k !== 'authorization'))} ${JSON.stringify(c.body)}`;
    for (const id of Object.values(COMPANY_ID)) expect(all).not.toContain(id);
    expect(all, `${c.method} ${c.path}: no company named`).not.toMatch(/"(x-)?(company|tenant)[\w-]*"/i);
  }
}

test.describe('NH-321 step B · Recruiter', () => {
  test.beforeEach(noBackendOnly);

  // ============================================================== AC-B1
  test('AC-B1 No CV yet: on Overview, under "Candidate details" in the same column, a card "CV" says "No CV yet." and offers "Upload a PDF or Word file"; no file row, Open, Replace or Remove; not on the other tabs', async ({ page, signIn, cognito, modules, hire, cv }) => {
    await recruiterOn({ page, signIn, cognito, modules, hire });
    await expect(cvCard(page)).toHaveCount(1);
    await expect(words(page, CW.none)).toBeVisible();
    await expect(words(page, CW.upload)).toBeVisible();
    await expect(fileInput(page)).toHaveCount(1);
    await expect(fileInput(page), 'the control is named by its words').toHaveAccessibleName(CW.upload);
    await expect(cvCard(page).getByRole('listitem')).toHaveCount(0);
    for (const b of [CW.open, CW.replace]) await expect(cvButton(page, b)).toHaveCount(0);
    await expect(cvCard(page).getByRole('button', { name: /^Remove/ })).toHaveCount(0);
    const d = (await detailsCard(page).boundingBox())!, c = (await cvCard(page).boundingBox())!;
    expect(c.y, 'the card is under Candidate details').toBeGreaterThanOrEqual(d.y + d.height);
    expect(c.y - (d.y + d.height), 'straight under it').toBeLessThan(40);
    expect(Math.abs(c.x - d.x) + Math.abs(c.width - d.width), 'in the same column, as wide').toBeLessThanOrEqual(2);
    await quiet(page);
    expect(cv!.of('read', BONGANI).length, 'the CV is read once').toBe(1);
    expect(cv!.acts, 'and nothing else is asked for').toEqual([]);
    for (const tab of ['Interviews', 'Notes']) {
      await main(page).getByRole('tab', { name: new RegExp(`^${tab}`) }).click();
      await quiet(page);
      await expect(cvCard(page), `${tab}: no CV card`).toHaveCount(0);
    }
  });

  // ============================================================== AC-B2
  test('AC-B2 Upload a PDF: link, file, save, in that order, with the file\'s own name, type and size; the row counts "Uploading, n%", then shows the name, size and "Added {date} by {name}" (the Johannesburg day) with Open, Replace and Remove', async ({ page, signIn, cognito, modules, hire, cv }) => {
    const errors = watchErrors(page);
    await recruiterOn({ page, signIn, cognito, modules, hire });
    cv!.refuse('put', { hold: true });
    await fileInput(page).setInputFiles(NEW_PDF);
    const row = fileRow(page, NEW_PDF.name);
    await expect(row.getByText(CW.uploading)).toBeVisible();
    await expect(row.getByRole('progressbar')).toHaveCount(1);
    await expect(row.getByRole('button', { name: CW.cancelUpload(NEW_PDF.name), exact: true })).toBeVisible();
    await expect.poll(() => cv!.heldCount).toBe(1);
    expect(cv!.acts, 'the save waits for the file').toEqual(['link', 'put']);
    cv!.release();
    await savedRow(page, NEW_PDF.name, '1.2 MB', NEW_ADDED);
    await recruiterButtons(page, NEW_PDF.name);
    await expect(words(page, CW.upload).filter({ visible: true }), 'the first upload gives way to Replace').toHaveCount(0);
    await quiet(page);
    expect(cv!.acts).toEqual(['link', 'put', 'save']);
    const [link, put, save] = ['link', 'put', 'save'].map((s) => cv!.of(s as Step)[0]!) as [ReturnType<CvFake['of']>[number], ReturnType<CvFake['of']>[number], ReturnType<CvFake['of']>[number]];
    expect(link.body).toEqual({ file_name: NEW_PDF.name, content_type: PDF, file_size: NEW_PDF.buffer.length });
    expect(put.headers['content-type']).toBe(PDF);
    expect((put.body as Buffer).equals(NEW_PDF.buffer), 'the file itself, byte for byte').toBe(true);
    expect(put.headers['authorization'], 'the sign-in token never goes to the file store').toBeUndefined();
    expect(put.status).toBe(200);
    expect(Object.keys(save.body as object).sort()).toEqual(['file_name', 'key']);
    expect((save.body as { file_name: string }).file_name).toBe(NEW_PDF.name);
    expect(`/${(save.body as { key: string }).key}`, 'the key the link answer gave').toBe(put.path);
    expect(link.id + save.id).toBe(BONGANI + BONGANI);
    noCompany(cv!);
    expect(errors).toEqual([]);
    await page.reload();
    await savedRow(page, NEW_PDF.name, '1.2 MB', NEW_ADDED);
  });

  test('AC-B2 A Word .docx uploads as Word, also when the browser knows no type for it, and an upper-case .PDF and a file of exactly 5 MB are taken', async ({ page, signIn, cognito, modules, hire, cv }) => {
    await recruiterOn({ page, signIn, cognito, modules, hire });
    const cases: Array<[string, string, number, string]> = [['bongani.docx', '', 30_000, DOCX], ['bongani.docx', DOCX, 30_000, DOCX], ['BONGANI.PDF', PDF, 2048, PDF], ['five.pdf', PDF, LIMIT, PDF]];
    for (const [i, [name, type, size, sent]] of cases.entries()) {
      cv!.cvs.delete(BONGANI);
      await openRecord(page, BONGANI);
      await expect(words(page, CW.none)).toBeVisible();
      await giveTyped(page, name, type, size);
      await expect(fileRow(page, name).getByText(NEW_ADDED, { exact: true }), `${name} (${type || 'no type'}, ${size})`).toBeVisible();
      expect(cv!.of('link')[i]!.body).toEqual({ file_name: name, content_type: sent, file_size: size });
      expect(cv!.of('put')[i]!.headers['content-type']).toBe(sent);
    }
  });

  test('AC-B2 Cancel upload stops it: the row goes, "No CV yet." is back and nothing is saved, even when the file arrives after all', async ({ page, signIn, cognito, modules, hire, cv }) => {
    await recruiterOn({ page, signIn, cognito, modules, hire });
    // Pressed while the link is still being asked for: the file is not sent and nothing is saved.
    cv!.refuse('link', { hold: true });
    await fileInput(page).setInputFiles(NEW_PDF);
    await expect.poll(() => cv!.heldCount).toBe(1);
    await cvButton(page, CW.cancelUpload(NEW_PDF.name)).click();
    cv!.release();
    await quiet(page);
    expect(cv!.acts).toEqual(['link']);
    await expect(words(page, CW.none)).toBeVisible();

    cv!.refuse('put', { hold: true });
    await fileInput(page).setInputFiles(NEW_PDF);
    await expect.poll(() => cv!.heldCount).toBe(1);
    await cvButton(page, CW.cancelUpload(NEW_PDF.name)).click();
    await expect(fileRow(page, NEW_PDF.name)).toHaveCount(0);
    await expect(words(page, CW.none)).toBeVisible();
    cv!.release();
    await quiet(page);
    expect(cv!.of('save')).toEqual([]);
    await expect(cvCard(page)).not.toContainText(NEW_PDF.name);

    // During a Replace: the earlier CV is still there.
    cv!.cvs.set(BONGANI, { ...KIT_CV });
    await openRecord(page, BONGANI);
    cv!.refuse('put', { hold: true });
    await replaceWith(page, NEW_PDF);
    await expect.poll(() => cv!.heldCount).toBe(1);
    await cvButton(page, CW.cancelUpload(NEW_PDF.name)).click();
    cv!.release();
    await quiet(page);
    await savedRow(page, KIT_CV.file_name, '212 KB', KIT_ADDED);
    await recruiterButtons(page, KIT_CV.file_name);
    expect(cv!.of('save')).toEqual([]);
  });

  // ============================================================== AC-B3
  const REFUSED: Array<[string, { name: string; type: string; size: number }, string | null]> = [
    ['a .doc', { name: 'bongani.doc', type: 'application/msword', size: 9000 }, CW.oldWord('bongani.doc')],
    ['an upper-case .DOC with no type', { name: 'BONGANI.DOC', type: '', size: 9000 }, CW.oldWord('BONGANI.DOC')],
    ['a .png', { name: 'photo.png', type: 'image/png', size: 9000 }, CW.wrongType('photo.png')],
    ['a picture named .pdf', { name: 'photo.pdf', type: 'image/png', size: 9000 }, CW.wrongType('photo.pdf')],
    ['a .docm', { name: 'macro.docm', type: 'application/vnd.ms-word.document.macroEnabled.12', size: 9000 }, CW.wrongType('macro.docm')],
    ['a PDF type on a .txt name', { name: 'notes.txt', type: PDF, size: 9000 }, CW.wrongType('notes.txt')],
    ['a 6 MB PDF', { name: 'big.pdf', type: PDF, size: 6 * 1024 * 1024 }, CW.tooBig],
    ['a PDF one byte over 5 MB', { name: 'over.pdf', type: PDF, size: LIMIT + 1 }, CW.tooBig],
    ['an empty PDF', { name: 'empty.pdf', type: PDF, size: 0 }, null],
  ];
  test('AC-B3 A .doc, a .png, a 6 MB PDF and the like are refused before any call, each with its own words on the field; a good file then clears them', async ({ page, signIn, cognito, modules, hire, cv }) => {
    await recruiterOn({ page, signIn, cognito, modules, hire });
    const messages = [CW.oldWord('x'), CW.wrongType('x'), CW.tooBig, CW.saveFail].map((m) => new RegExp(`^${esc(m).replace(/^x/, '.+')}$`));
    for (const [label, f, said] of REFUSED) {
      await giveTyped(page, f.name, f.type, f.size);
      if (said) {
        await expect(words(page, said), `${label}: "${said}"`).toBeVisible();
        await expect(fileInput(page), `${label}: the words are on the field`).toHaveAccessibleDescription(new RegExp(esc(said)));
      }
      const shown = (await wordsIn(cvCard(page))).filter((w) => messages.some((m) => m.test(w)));
      expect(shown, `${label}: one message, its own`).toEqual(said ? [said] : [expect.any(String)]);
      await expect(words(page, CW.none), label).toBeVisible();
      await page.waitForTimeout(150);
      expect(cv!.acts, `${label}: no call at all`).toEqual([]);
    }
    await fileInput(page).setInputFiles(NEW_PDF);
    await savedRow(page, NEW_PDF.name, '1.2 MB', NEW_ADDED);
    for (const m of messages) await expect(cvCard(page).getByText(m)).toHaveCount(0);
  });

  test('AC-B3 Replace refuses the same files the same way, before any call, and the CV stays', async ({ page, signIn, cognito, modules, hire, cv }) => {
    cv!.cvs.set(BONGANI, { ...KIT_CV });
    await recruiterOn({ page, signIn, cognito, modules, hire });
    for (const [f, said] of [
      [fileOf('new.doc', 'application/msword', 900), CW.oldWord('new.doc')], [fileOf('new.png', 'image/png', 900), CW.wrongType('new.png')],
      [fileOf('new.pdf', PDF, 6 * 1024 * 1024), CW.tooBig],
    ] as const) {
      await replaceWith(page, f);
      await expect(words(page, said)).toBeVisible();
      await expect(fileRow(page, KIT_CV.file_name).getByText(KIT_ADDED, { exact: true })).toBeVisible();
      await page.waitForTimeout(150);
      expect(cv!.acts).toEqual([]);
    }
  });

  // ============================================================== AC-B4
  test('AC-B4 The server says the file is not a CV (NOT_A_CV_FILE): "{file name} couldn\'t be accepted. Save it as a new PDF and upload it again." on the row, not the save words; an earlier CV is still there', async ({ page, signIn, cognito, modules, hire, cv }) => {
    await recruiterOn({ page, signIn, cognito, modules, hire });
    const said = CW.wrongType(NEW_PDF.name);
    cv!.refuse('save', { status: 400, body: { error: 'Bad request', code: 'NOT_A_CV_FILE' } });
    await fileInput(page).setInputFiles(NEW_PDF);
    await expect(cvCard(page).getByRole('listitem').getByText(said, { exact: true })).toBeVisible();
    await expect(main(page).getByText(CW.saveFail, { exact: true })).toHaveCount(0);
    await expect(cvButton(page, CW.open), 'there is no CV to open').toHaveCount(0);

    cv!.cvs.set(BONGANI, { ...KIT_CV });
    await openRecord(page, BONGANI);
    cv!.refuse('save', { status: 400, body: { error: 'Bad request', code: 'NOT_A_CV_FILE' } });
    await replaceWith(page, NEW_PDF);
    await expect(cvCard(page).getByRole('listitem').getByText(said, { exact: true })).toBeVisible();
    await savedRow(page, KIT_CV.file_name, '212 KB', KIT_ADDED);
    await recruiterButtons(page, KIT_CV.file_name);
    await expect(main(page).getByText(CW.saveFail, { exact: true })).toHaveCount(0);
  });

  const FAILS: Array<[string, Step, CvRefusal, string[]]> = [
    ['the link answers 500', 'link', { status: 500 }, ['link']],
    ['the link call drops', 'link', { abort: true }, ['link']],
    ['the file store refuses the file (403)', 'put', { status: 403, body: { Code: 'AccessDenied' } }, ['link', 'put']],
    ['the file never arrives', 'put', { abort: true }, ['link', 'put']],
    ['the save answers 500', 'save', { status: 500 }, ['link', 'put', 'save']],
    ['the save answers 400 INVALID_KEY', 'save', { status: 400, body: { error: 'Bad request', code: 'INVALID_KEY' } }, ['link', 'put', 'save']],
    ['the save call drops', 'save', { abort: true }, ['link', 'put', 'save']],
  ];
  for (const [label, step, refusal, made] of FAILS) {
    test(`AC-B4 When ${label}: "Your change could not be saved. Try again." once, no later call, the earlier CV still shown; the next try works and clears the words`, async ({ page, signIn, cognito, modules, hire, cv }) => {
      cv!.cvs.set(BONGANI, { ...KIT_CV });
      await recruiterOn({ page, signIn, cognito, modules, hire });
      cv!.refuse(step, refusal);
      await replaceWith(page, NEW_PDF);
      await expect(main(page).getByText(CW.saveFail, { exact: true })).toBeVisible();
      await savedRow(page, KIT_CV.file_name, '212 KB', KIT_ADDED);
      await recruiterButtons(page, KIT_CV.file_name);
      await expect(cvCard(page).getByText(CW.uploading), 'nothing is still uploading').toHaveCount(0);
      await quiet(page);
      expect(cv!.acts).toEqual(made);
      await expect(main(page).getByText(CW.saveFail, { exact: true })).toHaveCount(1);
      await replaceWith(page, NEW_PDF);
      await savedRow(page, NEW_PDF.name, '1.2 MB', NEW_ADDED);
      await expect(main(page).getByText(CW.saveFail, { exact: true })).toHaveCount(0);
    });
  }

  test('AC-B4 A first upload that fails says the same words, and there is still no CV and a way to choose a file', async ({ page, signIn, cognito, modules, hire, cv }) => {
    await recruiterOn({ page, signIn, cognito, modules, hire });
    cv!.refuse('save', { status: 500 });
    await fileInput(page).setInputFiles(NEW_PDF);
    await expect(main(page).getByText(CW.saveFail, { exact: true })).toHaveCount(1);
    await expect(cvButton(page, CW.open)).toHaveCount(0);
    await fileInput(page).setInputFiles(NEW_PDF);
    await savedRow(page, NEW_PDF.name, '1.2 MB', NEW_ADDED);
    await expect(main(page).getByText(CW.saveFail, { exact: true })).toHaveCount(0);
  });

  // ============================================================== AC-B5
  test('AC-B5 Open: no link is asked for on load, hover or focus; each press asks once and opens that link in a new tab that has no hold on this page', async ({ page, context, signIn, cognito, modules, hire, cv }) => {
    cv!.cvs.set(BONGANI, { ...KIT_CV });
    await recruiterOn({ page, signIn, cognito, modules, hire });
    await savedRow(page, KIT_CV.file_name, '212 KB', KIT_ADDED);
    await recruiterButtons(page, KIT_CV.file_name);
    if (!phone()) await cvButton(page, CW.open).hover();
    await cvButton(page, CW.open).focus();
    await quiet(page);
    expect(cv!.acts, 'no link before a press').toEqual([]);
    const here = page.url();
    for (const n of [1, 2]) {
      const [tab] = await Promise.all([context.waitForEvent('page'), cvButton(page, CW.open).click()]);
      await expect(tab).toHaveURL(cv!.openLinks[n - 1]!);
      await expect(tab.getByText('stored CV')).toBeVisible();
      expect(await tab.evaluate(() => window.opener === null), 'noopener').toBe(true);
      await tab.close();
      await quiet(page);
      expect(cv!.of('open').length, `press ${n}`).toBe(n);
    }
    expect(page.url(), 'the record stays where it was').toBe(here);
    expect(cv!.of('open').every((c) => c.id === BONGANI && (!c.hasBody || JSON.stringify(c.body) === '{}'))).toBe(true);
    noCompany(cv!);
  });

  for (const [label, refusal] of [['500', { status: 500 }], ['404', { status: 404, body: { error: 'Not found' } }], ['no answer', { abort: true }]] as Array<[string, CvRefusal]>) {
    test(`AC-B5 Open that fails (${label}) shows "Your change could not be saved. Try again." and leaves no new tab; the next press works and clears the words`, async ({ page, context, signIn, cognito, modules, hire, cv }) => {
      cv!.cvs.set(BONGANI, { ...KIT_CV });
      await recruiterOn({ page, signIn, cognito, modules, hire });
      cv!.refuse('open', refusal);
      await cvButton(page, CW.open).click();
      await expect(words(page, CW.saveFail)).toBeVisible();
      await quiet(page);
      expect(context.pages().length, 'no tab is left open').toBe(1);
      expect(cv!.of('open').length).toBe(1);
      const [tab] = await Promise.all([context.waitForEvent('page'), cvButton(page, CW.open).click()]);
      await expect(tab).toHaveURL(cv!.openLinks[0]!);
      await tab.close();
      await expect(words(page, CW.saveFail)).toHaveCount(0);
    });
  }

  // ============================================================== AC-B6
  test('AC-B6 Replace: link, file, save, then the new row stands in place of the old one', async ({ page, signIn, cognito, modules, hire, cv }) => {
    cv!.cvs.set(BONGANI, { ...KIT_CV });
    await recruiterOn({ page, signIn, cognito, modules, hire });
    await savedRow(page, KIT_CV.file_name, '212 KB', KIT_ADDED);
    cv!.refuse('put', { hold: true });
    const word = fileOf('Bongani new.docx', DOCX, 40_960, 'PK\u0003\u0004');
    await replaceWith(page, word);
    await expect(fileRow(page, word.name).getByText(CW.uploading)).toBeVisible();
    await expect.poll(() => cv!.heldCount).toBe(1);
    cv!.release();
    await savedRow(page, word.name, '40 KB', NEW_ADDED);
    await recruiterButtons(page, word.name);
    await expect(cvCard(page).getByRole('listitem')).toHaveCount(1);
    await expect(cvCard(page)).not.toContainText(KIT_CV.file_name);
    expect(cv!.acts, 'no separate remove').toEqual(['link', 'put', 'save']);
    expect(cv!.of('link')[0]!.body).toEqual({ file_name: word.name, content_type: DOCX, file_size: 40_960 });
  });

  test('AC-B6 The address moves to another candidate while a file is on its way: that candidate gets nothing of it, on screen or in a call', async ({ page, signIn, cognito, modules, hire, cv }) => {
    await recruiterOn({ page, signIn, cognito, modules, hire });
    cv!.refuse('put', { hold: true });
    await fileInput(page).setInputFiles(NEW_PDF);
    await expect.poll(() => cv!.heldCount).toBe(1);
    await moveTo(page, 'cand-tendai');
    await expect.poll(async () => (await personHeader(page).count()) && (await readHeader(page)).name).toBe('Tendai Ncube');
    await expect(words(page, CW.none)).toBeVisible();
    cv!.release();
    await quiet(page);
    await expect(words(page, CW.none)).toBeVisible();
    await expect(cvCard(page)).not.toContainText(NEW_PDF.name);
    expect(cv!.calls.filter((c) => c.id === 'cand-tendai').map((c) => c.step), 'only the read').toEqual(['read']);
  });

  // ============================================================== AC-B7
  test('AC-B7 Remove asks first: the dialog "Remove {file name}?" with Cancel and Remove; Cancel, Escape and Close call nothing; Remove calls DELETE once and the card is back to "No CV yet."', async ({ page, signIn, cognito, modules, hire, cv }) => {
    cv!.cvs.set(BONGANI, { ...KIT_CV });
    await recruiterOn({ page, signIn, cognito, modules, hire });
    const ask = async () => {
      await cvButton(page, CW.removeFile(KIT_CV.file_name)).click();
      await expect(removeDialog(page).getByRole('heading', { name: CW.removeTitle(KIT_CV.file_name), exact: true })).toBeVisible();
      await expect(removeDialog(page).getByRole('button', { name: CW.remove, exact: true })).toBeVisible();
    };
    const ways: Array<[string, () => Promise<void>]> = [
      ['Cancel', () => removeDialog(page).getByRole('button', { name: CW.cancel, exact: true }).click()],
      ['Escape', () => page.keyboard.press('Escape')],
      ['Close', () => removeDialog(page).getByRole('button', { name: 'Close', exact: true }).click()],
    ];
    for (const [label, leave] of ways) {
      await ask();
      await leave();
      await expect(removeDialog(page), label).toHaveCount(0);
      await page.waitForTimeout(200);
      expect(cv!.acts, `${label} calls nothing`).toEqual([]);
      await savedRow(page, KIT_CV.file_name, '212 KB', KIT_ADDED);
    }
    await ask();
    cv!.refuse('remove', { hold: true });
    // Two quick presses in one go: the second must not send a second DELETE.
    await removeDialog(page).getByRole('button', { name: CW.remove, exact: true }).evaluate((b) => { (b as HTMLElement).click(); (b as HTMLElement).click(); });
    await expect.poll(() => cv!.heldCount).toBe(1);
    cv!.release();
    await expect(removeDialog(page)).toHaveCount(0);
    await expect(words(page, CW.none)).toBeVisible();
    await expect(words(page, CW.upload)).toBeVisible();
    await expect(cvCard(page)).not.toContainText(KIT_CV.file_name);
    await quiet(page);
    expect(cv!.acts).toEqual(['remove']);
    expect(cv!.of('remove')[0]!.id).toBe(BONGANI);
    noCompany(cv!);
  });

  test('AC-B7 A Remove that fails says "Your change could not be saved. Try again." and the CV is still shown', async ({ page, signIn, cognito, modules, hire, cv }) => {
    cv!.cvs.set(BONGANI, { ...KIT_CV });
    await recruiterOn({ page, signIn, cognito, modules, hire });
    cv!.refuse('remove', { status: 500 });
    await cvButton(page, CW.removeFile(KIT_CV.file_name)).click();
    await removeDialog(page).getByRole('button', { name: CW.remove, exact: true }).click();
    await expect(page.getByText(CW.saveFail, { exact: true })).toBeVisible();
    if (await removeDialog(page).count()) await removeDialog(page).getByRole('button', { name: CW.cancel, exact: true }).click();
    await savedRow(page, KIT_CV.file_name, '212 KB', KIT_ADDED);
    await recruiterButtons(page, KIT_CV.file_name);
    expect(cv!.acts).toEqual(['remove']);
  });

  // ============================================================== AC-B9
  test('AC-B9 The CV read answers 404 or 403: no card and no message, and the rest of the page is word for word what it is with the card', async ({ page, signIn, cognito, modules, hire, cv }) => {
    cv!.cvs.set(BONGANI, { ...KIT_CV });
    await recruiterOn({ page, signIn, cognito, modules, hire });
    await savedRow(page, KIT_CV.file_name, '212 KB', KIT_ADDED);
    await quiet(page);
    const all = (await main(page).innerText()).replace(/\s+/g, ' ').trim();
    const card = (await cvCard(page).innerText()).replace(/\s+/g, ' ').trim();
    expect(all).toContain(card);
    for (const [status, body] of [[404, { error: 'Not found' }], [403, { error: 'Forbidden' }]] as const) {
      const before = cv!.of('read').length;
      cv!.refuse('read', { status, body });
      await openRecord(page, BONGANI);
      await quiet(page);
      expect(cv!.of('read').length, `${status}: the page asked`).toBe(before + 1);
      await expect(cvCard(page), `${status}: no card`).toHaveCount(0);
      expect((await main(page).innerText()).replace(/\s+/g, ' ').trim(), `${status}: nothing else changed`).toBe(all.replace(card, '').replace(/\s+/g, ' ').trim());
    }
  });

  for (const [label, refusal] of [['500', { status: 500 }], ['no answer', { abort: true }]] as Array<[string, CvRefusal]>) {
    test(`AC-B9 A failed read (${label}): the card says "The CV could not be loaded." with "Try again", the record works, and Try again brings the CV`, async ({ page, signIn, cognito, modules, hire, cv }) => {
      cv!.cvs.set(BONGANI, { ...KIT_CV });
      cv!.refuse('read', refusal);
      await recruiterOn({ page, signIn, cognito, modules, hire });
      await expect(words(page, CW.loadFail)).toBeVisible();
      await expect(words(page, CW.none), 'a failure is not "No CV yet."').toHaveCount(0);
      await expect(fileInput(page), 'and nothing to upload over a CV nobody could read').toHaveCount(0);
      expect((await readDetails(page)).map((d) => d[0])).toContain('Email');
      await expect(main(page).getByRole('button', { name: RW.move, exact: true })).toBeEnabled();
      const before = cv!.of('read').length;
      await cvButton(page, CW.tryAgain).click();
      await savedRow(page, KIT_CV.file_name, '212 KB', KIT_ADDED);
      await expect(words(page, CW.loadFail)).toHaveCount(0);
      expect(cv!.of('read').length).toBe(before + 1);
    });
  }

  test('AC-B9 A slow read holds nothing up and draws no card; moving to another candidate drops it: the late answer never shows there', async ({ page, signIn, cognito, modules, hire, cv }) => {
    cv!.cvs.set(BONGANI, { ...KIT_CV });
    cv!.refuse('read', { hold: true });
    await recruiterOn({ page, signIn, cognito, modules, hire });
    await expect.poll(() => cv!.heldCount).toBe(1);
    await expect(detailsCard(page)).toBeVisible();
    await expect(cvCard(page), 'no card before the answer').toHaveCount(0);
    await moveTo(page, 'cand-tendai');
    await expect.poll(async () => (await personHeader(page).count()) && (await readHeader(page)).name).toBe('Tendai Ncube');
    await expect(words(page, CW.none)).toBeVisible();
    cv!.release();
    await quiet(page);
    await expect(words(page, CW.none)).toBeVisible();
    expect(await page.content()).not.toContain(KIT_CV.file_name);
  });

  test('AC-B9 A Recruiter of company B sees their own candidate\'s card, and nothing of A\'s CV when they type A\'s candidate id', async ({ page, signIn, cognito, modules, hire, cv }) => {
    cv!.cvs.set(BONGANI, { ...KIT_CV });
    modules!.answers.B = ['onboarding', 'recruitment'];
    await recruiterOn({ page, signIn, cognito, modules, hire }, 'cand-b1', WHO.recruiterB);
    await expect(words(page, CW.none)).toBeVisible();
    await openRecord(page, BONGANI);
    await expect(main(page).getByText(RW.notFound, { exact: true })).toBeVisible();
    await quiet(page);
    await expect(cvCard(page)).toHaveCount(0);
    expect(await page.content()).not.toContain(KIT_CV.file_name);
    expect(cv!.of('read', BONGANI).every((c) => c.status === 404)).toBe(true);
    noCompany(cv!);
  });

  // ============================================================== AC-B10
  test('AC-B10 The card, its states, a refused file\'s row and the dialog are on screen, not cut off, covered or under the top bar, and nothing scrolls sideways, with a long file name too; Open, Replace and Choose file are large at 390 and the kit\'s size at 1280', async ({ page, signIn, cognito, modules, hire, cv }) => {
    await recruiterOn({ page, signIn, cognito, modules, hire });
    const heading = cvCard(page).getByRole('heading', { name: CW.title, exact: true });
    const seen = async (what: string, parts: ReturnType<typeof cvButton>[]) => {
      for (const p of parts) {
        await expect(p, what).toBeVisible();
        const problems = await p.evaluate(async (el) => {
          el.scrollIntoView({ block: 'center', inline: 'nearest' });
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
          const out: string[] = [];
          const r = el.getBoundingClientRect(), width = document.documentElement.clientWidth;
          const name = (el.getAttribute('aria-label') ?? el.textContent ?? '').trim();
          if (r.width < 1 || r.height < 1) out.push(`${name}: no size`);
          if (r.left < -1 || r.right > width + 1) out.push(`${name}: cut off sideways (${Math.round(r.left)} to ${Math.round(r.right)})`);
          const bar = document.querySelector('pp-top-navigation')?.getBoundingClientRect();
          if (bar && !el.closest('[aria-modal="true"]') && r.top < bar.bottom - 1) out.push(`${name}: under the top bar`);
          if (r.top < -1 || r.bottom > innerHeight + 1) out.push(`${name}: off the screen`);
          const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          if (!hit || (!el.contains(hit) && !hit.contains(el))) out.push(`${name}: covered by ${hit?.tagName}`);
          if (document.documentElement.scrollWidth > width + 1) out.push(`the page scrolls sideways (${document.documentElement.scrollWidth})`);
          return out;
        });
        expect(problems, what).toEqual([]);
      }
    };
    const size = async (l: ReturnType<typeof cvButton>, name: string, browse = false) => {
      expect(await l.evaluate((b) => b.classList.contains('pp-button--large')), `${name}: large at 390 only`).toBe(phone());
      const h = (await l.boundingBox())!.height;
      if (phone()) expect(h, `${name}: 44 or more high`).toBeGreaterThanOrEqual(44); else if (!browse) expect(h, `${name}: the kit's 40`).toBeLessThan(44);
    };
    await expect(words(page, CW.none)).toBeVisible();
    await seen('no CV', [heading, words(page, CW.none), words(page, CW.upload), chooseLabel(page)]);
    await size(chooseLabel(page), 'Choose file', true);

    // NH-477 AC-4: the server refuses a file. Every line of the sentence is in the open, and inside every box around it that cuts off what does not fit.
    const said = CW.wrongType(KIT_CV.file_name);
    const refusedRow = async (what: string) => {
      const sentence = cvCard(page).getByRole('listitem').getByText(said, { exact: true });
      await seen(what, [heading, sentence]);
      const cut = await sentence.evaluate((el) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        const lines = [...range.getClientRects()], out: string[] = lines.length ? [] : ['no text is drawn'];
        for (const l of lines) {
          const hit = document.elementFromPoint(l.left + l.width / 2, l.top + l.height / 2);
          if (!hit || !el.contains(hit)) out.push(`a line is covered by ${hit?.tagName}`);
        }
        for (let box: Element | null = el; box && box !== document.body; box = box.parentElement) {
          const css = getComputedStyle(box), b = box.getBoundingClientRect();
          const x = css.overflowX !== 'visible', y = css.overflowY !== 'visible';
          if (lines.some((l) => (x && (l.left < b.left - 1 || l.right > b.right + 1)) || (y && (l.top < b.top - 1 || l.bottom > b.bottom + 1)))) out.push(`cut off by ${box.tagName} ${box.className}`);
        }
        return out;
      });
      expect(cut, `${what}: the whole sentence`).toEqual([]);
    };
    const kitFile = fileOf(KIT_CV.file_name, PDF, KIT_CV.size);
    const notACv: CvRefusal = { status: 400, body: { error: 'Bad request', code: 'NOT_A_CV_FILE' } };
    cv!.refuse('save', notACv);
    await fileInput(page).setInputFiles(kitFile);
    await refusedRow('a refused first upload');
    cv!.cvs.set(BONGANI, { ...KIT_CV });
    await openRecord(page, BONGANI);
    cv!.refuse('save', notACv);
    await replaceWith(page, kitFile);
    await refusedRow('a refused Replace');

    const long = 'Curriculum-Vitae-Bongani-Sibusiso-Mthembu-Fleet-Controller-December-2026-final-signed.pdf';
    const noBreaks = long.replace(/-/g, '_');
    for (const name of [KIT_CV.file_name, long, noBreaks]) {
      cv!.cvs.set(BONGANI, { ...KIT_CV, file_name: name });
      await openRecord(page, BONGANI);
      await expect(cvButton(page, CW.open)).toBeVisible();
      const remove = cvButton(page, CW.removeFile(name));
      await seen(name, [heading, fileRow(page, name).getByText(KIT_ADDED, { exact: true }), cvButton(page, CW.open), cvButton(page, CW.replace), remove]);
      for (const b of [CW.open, CW.replace]) await size(cvButton(page, b), b);
      if (name === noBreaks) continue; // the kit's dialog title does not break a word with no hyphen or space (T-321B.8, a design system follow-up)
      await remove.click();
      const d = removeDialog(page);
      await seen(`the dialog for ${name}`, [d.getByRole('heading', { name: CW.removeTitle(name), exact: true }), d.getByRole('button', { name: CW.cancel, exact: true }), d.getByRole('button', { name: CW.remove, exact: true })]);
      await d.getByRole('button', { name: CW.cancel, exact: true }).click();
    }
    cv!.refuse('read', { status: 500 });
    await openRecord(page, BONGANI);
    await expect(words(page, CW.loadFail)).toBeVisible();
    await seen('failed read', [heading, words(page, CW.loadFail), cvButton(page, CW.tryAgain)]);
    await size(cvButton(page, CW.tryAgain), CW.tryAgain);
  });

  // ============================================================== AC-B11 (guard: passes before and after)
  test('AC-B11 (guard) The rest of the record is as before: the tabs, Next step, Candidate details, Batsi\'s flag, and Not hired, Move and Decide', async ({ page, context, signIn, cognito, modules, hire, record, cv }) => {
    cv!.cvs.set(BONGANI, { ...KIT_CV });
    record!.set(BONGANI, { can_move: true, can_decide: true });
    const title = 'Over time in Interview';
    await context.route((url) => /\/v1\/intelligence\/tiles$/.test(url.pathname), (route) => route.fulfill({
      status: route.request().method() === 'OPTIONS' ? 204 : 200,
      headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type', 'content-type': 'application/json' },
      body: route.request().method() === 'OPTIONS' ? '' : JSON.stringify({ total: 1, tiles: [{
        id: 'tile-nh321', mode: 'per-entity', priority: 'HIGH', title, description: title, entityType: 'CANDIDATE', entityId: BONGANI, entityName: 'Bongani Mthembu', currentStage: 'INTERVIEW',
        signals: [], actions: [], createdAt: '2026-11-19T07:00:00.000Z', ruleId: 'RULE-SLA-001', why: { rule_id: 'RULE-SLA-001', signals_seen: [{ signal: 'DAYS_IN_CURRENT_STAGE', value: 9 }], rule_version: 4 },
      }] }),
    }));
    await recruiterOn({ page, signIn, cognito, modules, hire });
    await quiet(page);
    expect((await tabNames(page)).map((t) => t.replace(/ ?\d+$/, ''))).toEqual(['Overview', 'Interviews', 'Notes']);
    expect(await readNextStep(page)).toMatchObject({ subtitle: 'Interview to Offer', messages: [{ title: 'Bongani cannot move on yet', body: 'Every required interview must be done first.' }], buttons: [] });
    await expect(nextStepCard(page)).toBeVisible();
    expect(await readDetails(page)).toEqual([['Email', 'bongani.mthembu@example.org'], ['Phone', '083 555 0198'], ['Level', 'Mid']]);
    const note = main(page).locator('.pp-section-message--agent').filter({ hasText: title });
    await expect(note).toHaveCount(1);
    await expect(note.getByRole('link', { name: 'Why Batsi flagged this', exact: true })).toHaveAttribute('href', '/hire/why/tile-nh321');
    expect((await personHeader(page).getByRole('button').allInnerTexts()).map((t) => t.trim())).toEqual(['Not hired', 'Move', 'Decide']);
  });

  // ============================================================== AC-B12
  test('AC-B12 Every word in the card and the dialog, seen or read out, is one the spec or the kit gives, in every state; the page\'s files hold no style attribute', async ({ page, signIn, cognito, modules, hire, cv }) => {
    const n = NEW_PDF.name, k = KIT_CV.file_name;
    const ALLOWED: RegExp[] = [
      CW.title, CW.none, CW.upload, CW.tooBig, CW.open, CW.replace, CW.remove, CW.cancel, CW.tryAgain, CW.saveFail, CW.loadFail, KIT_ADDED, NEW_ADDED, '212 KB', '1.2 MB', 'Uploaded',
      ...[n, k].flatMap((f) => [f, CW.removeFile(f), CW.removeTitle(f), CW.cancelUpload(f), CW.wrongType(f), `Uploading ${f}`]), CW.oldWord('old.doc'), CW.wrongType('photo.png'),
      'Choose file', 'Close', // the kit's own control words (pp-file-upload's button, the dialog's corner button)
    ].map((s) => new RegExp(`^${esc(s)}$`));
    ALLOWED.push(CW.uploading, /^\d{1,3}%$/);
    const check = async (state: string) => {
      const said = await wordsIn(cvCard(page).or(removeDialog(page)));
      expect(said.length, `${state}: something is drawn`).toBeGreaterThan(0);
      expect(said.filter((s) => !ALLOWED.some((a) => a.test(s))), `${state}: no other words`).toEqual([]);
    };
    await recruiterOn({ page, signIn, cognito, modules, hire });
    await expect(words(page, CW.none)).toBeVisible();
    await check('no CV');
    await giveTyped(page, 'old.doc', 'application/msword', 500);
    await expect(words(page, CW.oldWord('old.doc'))).toBeVisible();
    await check('.doc');
    await giveTyped(page, 'photo.png', 'image/png', 500);
    await expect(words(page, CW.wrongType('photo.png'))).toBeVisible();
    await check('.png');
    cv!.refuse('put', { hold: true });
    await fileInput(page).setInputFiles(NEW_PDF);
    await expect(cvCard(page).getByText(CW.uploading)).toBeVisible();
    await check('uploading');
    cv!.refuse('save', { status: 500 });
    await expect.poll(() => cv!.heldCount).toBe(1);
    cv!.release();
    await expect(words(page, CW.saveFail)).toBeVisible();
    await check('save failed');
    cv!.refuse('save', { status: 400, body: { error: 'Bad request', code: 'NOT_A_CV_FILE' } });
    await fileInput(page).setInputFiles(NEW_PDF);
    await expect(words(page, CW.wrongType(n))).toBeVisible();
    await check('not a CV file');
    await fileInput(page).setInputFiles(NEW_PDF);
    await savedRow(page, n, '1.2 MB', NEW_ADDED);
    await check('saved');
    cv!.cvs.set(BONGANI, { ...KIT_CV });
    await openRecord(page, BONGANI);
    await cvButton(page, CW.removeFile(k)).click();
    await expect(removeDialog(page)).toBeVisible();
    await check('dialog');
    cv!.refuse('read', { status: 500 });
    await openRecord(page, BONGANI);
    await expect(words(page, CW.loadFail)).toBeVisible();
    await check('failed read');

    // NH-346's rule, for the page and for any file of the recruitment screens that calls the CV routes.
    const dir = join(__dirname, '..', '..', 'src', 'app', 'features', 'recruitment');
    const files = readdirSync(dir).filter((f) => f.endsWith('.ts') && !f.endsWith('.spec.ts') && (f === 'candidate-record.page.ts' || /\/cv\b/.test(readFileSync(join(dir, f), 'utf8'))));
    for (const f of files) expect(readFileSync(join(dir, f), 'utf8'), `${f}: no style attribute`).not.toMatch(/\sstyle=['"]|\[(attr\.)?style[\].]|ngStyle/);
  });
});

// ================================================================ AC-B8
mgrTest.describe('NH-321 step B · Hiring manager', () => {
  mgrTest.beforeEach(noBackendOnly);
  const HIRE_MINE = /\/hire\/mine(\?.*)?$/;
  const openMine = async (page: Page, id: string) => { await page.goto(`/hire/mine/candidates/${id}`); await expect(personHeader(page)).toBeVisible(); await quiet(page); };

  mgrTest('AC-B8 The role\'s hiring manager sees the CV with Open only, or "No CV yet." alone: no upload, Replace or Remove; Open opens the link in a new tab', async ({ page, context, signIn, mgr, cv }) => {
    seedWorld(mgr!);
    cv!.cvs.set(CAND.bongani, { ...KIT_CV });
    await enterAs(page, signIn, MGR.a, HIRE_MINE);
    await openMine(page, CAND.bongani);
    await savedRow(page, KIT_CV.file_name, '212 KB', KIT_ADDED);
    expect(await cvCard(page).getByRole('button').evaluateAll((bs) => bs.map((b) => (b.getAttribute('aria-label') ?? b.textContent ?? '').trim())), 'Open is the only button').toEqual([CW.open]);
    expect((await wordsIn(cvCard(page))).filter((w) => ![CW.title, CW.open, KIT_CV.file_name, '212 KB', KIT_ADDED].includes(w)), 'no other words').toEqual([]);
    await expect(fileInput(page)).toHaveCount(0);
    expect(cv!.acts, 'no link before a press').toEqual([]);
    const [tab] = await Promise.all([context.waitForEvent('page'), cvButton(page, CW.open).click()]);
    await expect(tab).toHaveURL(cv!.openLinks[0]!);
    expect(await tab.evaluate(() => window.opener === null), 'noopener').toBe(true);
    await tab.close();
    expect(cv!.acts).toEqual(['open']);

    await openMine(page, CAND.tendai);
    expect((await wordsIn(cvCard(page))).sort(), '"No CV yet." alone').toEqual([CW.title, CW.none].sort());
    await expect(cvCard(page).getByRole('button')).toHaveCount(0);
    await expect(fileInput(page)).toHaveCount(0);
  });

  mgrTest('AC-B8 A manager who only sits on the candidate\'s panel sees no CV card and no message (the read answers 404)', async ({ page, signIn, mgr, cv }) => {
    seedWorld(mgr!);
    cv!.cvs.set(CAND.vusi, { ...KIT_CV });
    await enterAs(page, signIn, MGR.a, HIRE_MINE);
    await openMine(page, CAND.vusi);
    await expect(cvCard(page)).toHaveCount(0);
    expect(cv!.of('read', CAND.vusi).map((c) => c.status), 'the page asked and was told 404').toEqual([404]);
    expect(await page.content()).not.toContain(KIT_CV.file_name);
    await expect(main(page).getByText(/^(The CV could not be loaded\.|No CV yet\.)$/)).toHaveCount(0);
  });
});
