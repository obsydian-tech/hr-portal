import type { Locator, Page } from '@playwright/test';
import { ON_DEV, expect } from './support/fixtures';
import { P, enter, hop, signOutInApp, test as base, type World } from './support/nh-459/world';
import { watchErrors } from './support/rec-ui/harness';
import { AskFake, one, row, type Row } from './support/nh-462/ask-fake';
import { DocsFake, FILES, PDF, WORD, type DocFile, type Seen } from './support/nh-463/docs-fake';

/**
 * NH-463 child lock nh-463.2 (build review F-1, 30 Dec 2026): on HR's page of an existing document, "Publish" and "Save as a draft" wait while a new file
 * is still being sent or checked. Spec section 6 and T-463.22: both buttons point to "File" ("This is required") until a file is ready. Same stand-ins as
 * nh-463-page.spec.ts (support/nh-463/docs-fake.ts), once at 1280 and once at 390, before merge.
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


const itemPage = async (d: Desk) => {
  const it = d.api.add({ title: 'Leave policy' });
  await enter(d.w, P.hr);
  await at(d, `${HOME}/${it.id}`);
  await expect(button(d.page, 'Open document')).toBeVisible();
  return it;
};

for (const stage of ['store', 'check'] as const) {
  for (const label of ['Publish', 'Save as a draft']) {
    test(`AC-14 an existing document, a new file still being ${stage === 'store' ? 'sent' : 'checked'}: "${label}" saves nothing, stays on the page and points to "File"`, async ({ d }) => {
      const { page, api } = d;
      await itemPage(d);
      api.hold((s) => s.name === stage);
      api.clear();
      await picker(page).setInputFiles(pdf('leave-policy-2027.pdf', 200 * KB));
      await expect.poll(() => api.waiting()).toBe(1);
      await button(page, label).click();
      await expect(words(page, REQUIRED)).toBeVisible();
      expect(saves(api), 'nothing is saved, nothing is taken off').toEqual([]);
      await expect(page).toHaveURL((u) => u.pathname !== HOME);
      // Once the file is ready the same button saves it, with the upload.
      api.letGo();
      // The saved document's own file also reads "Checked and ready", so the new file makes two.
      await expect(words(page, READY)).toHaveCount(2);
      await button(page, label).click();
      await backOnList(page);
      const sent = saves(api);
      expect(sent.length, 'one save once the file is ready').toBeGreaterThanOrEqual(1);
      expect(JSON.stringify(sent[0]!.body), 'the save names the new upload').toContain('upload_id');
    });
  }
}
