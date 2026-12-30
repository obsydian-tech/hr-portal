import type { Locator, Page } from '@playwright/test';
import { ON_DEV, expect } from './support/fixtures';
import { P, enter, test as base, type World } from './support/nh-459/world';
import { AnswersFake, sast, type Item } from './support/nh-461/desk-fake';
import { dark, faint, judge, see, visit } from './support/nh-503/dark';

/**
 * NH-509 (DARK-04), lock nh-509: the help desk's "Company answers" screens in dark, by the two rules of NH-503 (words can be read, no
 * white patch). Card notes: cards/nh-509.md. Guards: the app is already right, so all of this is green on the day it is written.
 * At 1280 the device is dark; at 390 the device is light and Dark is saved. Stand-ins only: no backend, no AI.
 */
type Desk = { w: World; page: Page; api: AnswersFake };
const test = base.extend<{ d: Desk }>({
  d: async ({ w, page, context }, use) => {
    if (ON_DEV) return use(null as unknown as Desk);
    const api = new AnswersFake();
    await api.install(context);
    await dark(page);
    await enter(w, P.hr);
    await use({ w, page, api });
  },
});
test.describe.configure({ timeout: 3 * 60_000 });
test.beforeEach(() => { test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the stand-ins.'); });

const HOME = '/help-desk/answers';
type Kind = 'article' | 'link' | 'question';
/** The new form's heading, and what a person types in each box. */
const FORM: Record<Kind, { heading: string; typed: Record<string, string> }> = {
  article: { heading: 'Write an article', typed: { Title: 'Night shifts', Article: 'Tea at two.\n\nHome at six.' } },
  link: { heading: 'Add a link', typed: { Link: 'https://fund.example/', Title: 'Fund site', 'What is it for?': 'Your balance.' } },
  question: { heading: 'Question and answer', typed: { Question: 'When is payday?', Answer: 'On the 25th.' } },
};
const KINDS = Object.keys(FORM) as Kind[];
const main = (page: Page): Locator => page.locator('main');
const box = (page: Page, name: string): Locator => main(page).getByRole('textbox', { name, exact: true });
const button = (page: Page, name: string): Locator => main(page).getByRole('button', { name, exact: true });
const words = (page: Page, text: string): Locator => main(page).getByText(text, { exact: true });
const heading = (page: Page, name: string): Locator => main(page).getByRole('heading', { level: 1, name, exact: true });
/**
 * axe passes over what is typed or chosen in a box, and words scrolled out of sight (at 1280 the page scrolls inside its frame). So every word
 * of the page is also measured by itself, wherever the page is scrolled to. A button that is off may be faint.
 */
async function allRead(page: Page, screen: string): Promise<void> {
  const own = main(page).locator('xpath=.//*[text()[normalize-space()]][not(self::option or self::style or self::script)][not(ancestor-or-self::*[@disabled or @aria-disabled="true"])]');
  const boxes = main(page).locator('input:not([type="radio"]), textarea, select');
  expect.soft(await faint(own.or(boxes).filter({ visible: true })), `${screen}: words nobody can read in dark, anywhere on the page`).toEqual([]);
}

test('AC-1 The list of Company answers, and its Add menu, are dark and can be read', async ({ d: { page, api } }) => {
  api.add({ kind: 'question', title: 'When is payday?', topic_id: 'pay' });
  api.add({ title: 'Night shifts', topic_id: 't-1', audience: { kind: 'department', department: 'Packing' }, due: true });
  api.add({ kind: 'link', title: 'Fund site', audience: { kind: 'hr' } });
  api.add({ title: 'Only a draft', state: 'DRAFT' });
  for (let i = 1; i <= 6; i++) api.add({ title: `Shift rule ${i}` });

  await visit(page, HOME, main(page).getByRole('row').filter({ hasText: 'Only a draft' }));
  // One of each mark, and the page buttons under the list: without them this would judge a poorer list.
  await expect(main(page).locator('table pp-lozenge').filter({ hasText: 'Check again' })).toBeVisible();
  await expect(main(page).locator('table pp-lozenge').filter({ hasText: 'Draft' })).toBeVisible();
  await expect(main(page).locator('pp-pagination')).toContainText('of 10');
  await allRead(page, HOME);
  await main(page).getByRole('textbox').or(main(page).getByRole('searchbox')).first().fill('shift');
  await expect(main(page).getByRole('row').filter({ hasText: 'Only a draft' })).toHaveCount(0);
  await allRead(page, HOME);

  await button(page, 'Add').click();
  // Child lock nh-509.1 (NH-464, HD-07): the Add menu has a fourth choice, "Upload a spreadsheet".
  await expect(page.getByRole('menuitem')).toHaveCount(4);
  await judge(page, 'the Add menu', { within: '[role="menu"]', heading: page.getByRole('menuitem').first() });

  await visit(page, `${HOME}?q=nothing-has-this`, words(page, 'No answers'));
});

for (const kind of KINDS) {
  const { heading: name, typed } = FORM[kind];
  test(`AC-2 The new ${kind} form is dark and can be read: empty, with its errors, and filled in but not saved`, async ({ d: { page, api } }) => {
    const path = `${HOME}/new/${kind}`;
    await visit(page, path, button(page, 'Publish'), { heading: heading(page, name) });

    // The errors under the boxes, and the Department list that only "One department" shows.
    await main(page).getByRole('radio', { name: 'One department', exact: true }).check({ force: true });
    await button(page, 'Publish').click();
    await expect(words(page, 'This is required')).toHaveCount(Object.keys(typed).length + 2);
    await see(page, path, words(page, 'This is required'), { heading: heading(page, name) });
    await allRead(page, `${path} with its errors`);

    for (const [label, text] of Object.entries(typed)) await box(page, label).fill(text);
    await main(page).getByRole('combobox', { name: 'Topic', exact: true }).selectOption({ label: 'Pay and payslips' });
    await main(page).getByRole('combobox', { name: 'Department', exact: true }).selectOption({ label: 'Packing' });
    api.trouble('create', 'error', 1);
    await button(page, 'Publish').click();
    await see(page, path, words(page, 'This could not be saved. Your changes are still here. Try again.'), { heading: heading(page, name) });
    await allRead(page, path);
  });

  test(`AC-3 A saved ${kind} is dark and can be read: published, and changed by someone else`, async ({ d: { page, api } }) => {
    const [title, ...rest] = kind === 'link' ? ['Fund site'] : Object.values(typed);
    const it: Item = api.add({ id: `saved-${kind}`, kind, title: title!, ...(kind === 'link' ? { summary: 'Your balance.', url: 'https://fund.example/' } : { words: rest[0]! }), review_on: sast(40) });
    const path = `${HOME}/${it.id}`;
    const confirmed = kind === 'link' ? 'Checked by Lerato Mokoena, 4 Jan 2027' : 'Confirmed by Lerato Mokoena in HR, 4 Jan 2027';
    await visit(page, path, words(page, confirmed), { heading: heading(page, title!) });
    for (const [label, text] of Object.entries(typed)) await expect(box(page, label)).toHaveValue(text);
    await allRead(page, path);

    api.otherSaves(it, { title: 'Their title' });
    await button(page, 'Publish').click();
    await see(page, path, words(page, 'Someone else changed this. Here is the latest.'), { heading: heading(page, 'Their title') });
    await allRead(page, `${path} changed by someone else`);
  });
}
