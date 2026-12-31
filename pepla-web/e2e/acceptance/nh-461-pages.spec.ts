import type { Locator, Page } from '@playwright/test';
import { ON_DEV, expect } from './support/fixtures';
import { P, enter, hop, test as base, type World } from './support/nh-459/world';
import { inSight, sideways } from './support/nh-380-page/team';
import { watchErrors } from './support/rec-ui/harness';
import { AnswersFake, OTHER, TOPICS, inAYear, longDay, sast, type Item } from './support/nh-461/desk-fake';

/**
 * NH-461 (HD-04): the five pages, at 1280 and at 390 (AC-14 to AC-17). No AWS and no AI: support/nh-461/desk-fake.ts answers the calls in the
 * browser as the spec fixes them. The words are the ones in spec section 5 and 9, and no others. Choices where the spec is silent: cards/nh-461.md.
 */
type Desk = { w: World; page: Page; api: AnswersFake };
const test = base.extend<{ d: Desk }>({
  d: async ({ w, page, context }, use) => {
    if (ON_DEV) return use(null as unknown as Desk);
    const api = new AnswersFake();
    await api.install(context);
    const errors = watchErrors(page);
    await use({ w, page, api });
    api.release();
    expect(errors, 'nothing goes wrong in the page').toEqual([]);
  },
});
test.beforeEach(() => { test.skip(ON_DEV, 'Runs before merge, with the stand-in.'); });

const WENT_WRONG = 'Something went wrong';
const NOT_SAVED = 'This could not be saved. Your changes are still here. Try again.';
const CHANGED = 'Someone else changed this. Here is the latest.';
const HOME = '/help-desk/answers';
const NEW = { article: `${HOME}/new/article`, link: `${HOME}/new/link`, question: `${HOME}/new/question` };
const main = (page: Page): Locator => page.locator('main');
const h1 = (page: Page): Locator => page.locator('main h1:not([data-before])');
const box = (page: Page, name: string): Locator => main(page).getByRole('textbox', { name, exact: true });
const choice = (page: Page, name: string): Locator => main(page).getByRole('combobox', { name, exact: true });
const searchBox = (page: Page): Locator => main(page).locator('input[placeholder="Words in the answer"]');
const button = (page: Page, name: string): Locator => main(page).getByRole('button', { name, exact: true });
const words = (page: Page, text: string): Locator => main(page).getByText(text, { exact: true });
const rows = (page: Page): Locator => main(page).locator('table tbody tr');
const errorOf = (field: Locator): Promise<string> => field.evaluate((e) => (e.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean).map((i) => document.getElementById(i)?.textContent?.trim() ?? '').join(' '));
const options = (l: Locator): Promise<string[]> => l.locator('option').evaluateAll((os) => os.map((o) => (o.textContent ?? '').replace(/\u00a0/g, ' ').trim()));
const chosen = (l: Locator): Promise<string> => l.evaluate((s) => ((s as HTMLSelectElement).selectedOptions[0]?.textContent ?? '').trim());
const rowTexts = (page: Page): Promise<string[][]> => rows(page).evaluateAll((rs) => rs.map((r) => [...r.querySelectorAll('td, th')].map((c) => (c as HTMLElement).innerText.replace(/\s+/g, ' ').trim())));
const titles = async (page: Page): Promise<string[]> => (await rows(page).locator('a').allTextContents()).map((t) => t.trim());
async function pickWho(page: Page, name: string): Promise<void> {
  await main(page).getByRole('group', { name: 'Who can see it' }).getByText(name, { exact: true }).click();
  await expect(main(page).getByRole('radio', { name, exact: true })).toBeChecked();
}
/**
 * Goes there inside the app. From one item to another it goes through the list, as a person does: the app has no link between two items. The list
 * is let finish first, so none of its calls is still to come; `first` (a call to make fail) is set only then, for the page asked for.
 */
async function at(d: Desk, path: string, first?: () => void): Promise<void> {
  if (new URL(d.page.url()).pathname.startsWith(HOME) && path !== HOME) { await hop(d.page, HOME); await expect(rows(d.page).first().or(words(d.page, 'No answers'))).toBeVisible(); }
  first?.();
  await hop(d.page, path);
  await expect(h1(d.page)).toHaveCount(1);
}
const backOnList = async (page: Page): Promise<void> => { await expect(page).toHaveURL((u) => u.pathname === HOME); await expect(h1(page)).toHaveText('Company answers'); };
/** Every heading and button of the page can be read and tapped, and nothing hangs off the side. */
async function fits(page: Page, what: string): Promise<void> {
  expect(await sideways(page), `${what}: nothing off the side`).toBeLessThanOrEqual(0);
  await inSight(page, h1(page), `${what}: the heading`);
  for (const b of await main(page).getByRole('button').all()) if (await b.isVisible()) await inSight(page, b, `${what}: "${(await b.innerText()).trim() || await b.getAttribute('aria-label')}"`);
}

// ---------------------------------------------------------------- AC-14

test.describe('AC-14: Company answers', () => {
  function library(api: AnswersFake): void {
    api.add({ id: 'q1', kind: 'question', title: 'When is payday?', words: 'On the 25th', topic_id: 'pay', confirmed_at: '2027-01-04T08:00:00.000Z' });
    api.add({ id: 'a1', title: 'Night shifts', words: 'Tea at two', topic_id: 't-1', audience: { kind: 'department', department: 'Packing' }, confirmed_at: '2026-11-02T08:00:00.000Z', due: true });
    api.add({ id: 'l1', kind: 'link', title: 'Fund site', topic_id: 't-old', audience: { kind: 'hr' }, confirmed_at: '2027-02-10T08:00:00.000Z' });
    api.add({ id: 'd1', title: 'Only a draft', state: 'DRAFT' });
    api.add({ id: 'o1', kind: 'question', title: 'Taken off', state: 'OFF', confirmed_at: '2027-02-10T08:00:00.000Z' });
  }
  test('the page as drawn: words, tabs with counts, filters, columns and each row', async ({ d }) => {
    const { page, api } = d;
    library(api);
    api.totals = { published: 48, drafts: 5 };
    await enter(d.w, P.hr);
    await at(d, HOME);
    await expect(h1(page)).toHaveText('Company answers');
    await expect(page).toHaveTitle(/^Company answers · /);
    await expect(words(page, 'What employees find when they search. 48 published, 5 drafts.')).toBeVisible();
    const tabs = page.getByRole('tablist', { name: 'Kind of answer' }).getByRole('tab');
    await expect.poll(async () => (await tabs.allTextContents()).map((t) => t.replace(/\s+/g, ' ').trim())).toEqual(['All5', 'Questions and answers2', 'Articles2', 'Documents', 'Links1']);
    await expect(tabs.first()).toHaveAttribute('aria-selected', 'true');
    await expect(searchBox(page)).toBeVisible();
    const topics = await options(choice(page, 'Topic'));
    expect([topics[0], topics.filter((t) => TOPICS.some((x) => x.shown && x.name === t))]).toEqual(['All topics', TOPICS.filter((t) => t.shown).map((t) => t.name)]);
    await expect.poll(() => options(choice(page, 'Status'))).toEqual(['Published and drafts', 'Published', 'Draft', 'Check again']);
    await expect.poll(() => main(page).locator('table thead th').allInnerTexts().then((ts) => ts.map((t) => t.trim()))).toEqual(['Title', 'Kind', 'Topic', 'Who sees it', 'Confirmed', 'Status']);
    await expect(rows(page)).toHaveCount(5);
    await expect.poll(() => rowTexts(page)).toEqual([
      ['When is payday?', 'Question', 'Pay and payslips', 'Everyone', '4 Jan 2027', 'Published'], ['Night shifts', 'Article', 'Bakery floor', 'Packing', '2 Nov 2026', 'Check again'], ['Fund site', 'Link', 'Old topic', 'Only HR', '10 Feb 2027', 'Published'],
      ['Only a draft', 'Article', 'Leave and sick days', 'Everyone', 'Not yet', 'Draft'], ['Taken off', 'Question', 'Leave and sick days', 'Everyone', 'Not yet', 'Draft'],
    ]);
    await expect.poll(() => main(page).locator('table pp-lozenge').allInnerTexts().then((ts) => ts.map((t) => t.trim())), 'Published is plain text, the others are marked').toEqual(['Check again', 'Draft', 'Draft']);
    const icons = await rows(page).evaluateAll((rs) => rs.slice(0, 3).map((r) => r.querySelector('td svg, th svg')?.innerHTML ?? ''));
    expect(new Set(icons).size, 'an icon for each kind').toBe(3);
    expect(icons).not.toContain('');
    await fits(page, 'the list');
    // child lock nh-461.2 (30 Dec 2026, NH-463 HD-06): the drawn "Upload" button is built beside "Add" (nh-463-page.spec.ts AC-16).
    await expect(main(page)).not.toContainText(/Coming soon|due for a check/i);
  });
  test('one draft is "1 draft"', async ({ d }) => {
    d.api.add({ state: 'DRAFT' });
    await enter(d.w, P.hr);
    await at(d, HOME);
    await expect(words(d.page, 'What employees find when they search. 0 published, 1 draft.')).toBeVisible();
  });
  test('Add offers three kinds, and each opens its page', async ({ d }) => {
    const { page } = d;
    await enter(d.w, P.hr);
    for (const [name, path, heading] of [['Question and answer', NEW.question, 'Question and answer'], ['Write an article', NEW.article, 'Write an article'], ['Add a link', NEW.link, 'Add a link']] as const) {
      await at(d, HOME);
      await button(page, 'Add').click();
      const menu = page.getByRole('menuitem');
      await expect(menu.first()).toBeVisible();
      // Child lock nh-461.3 (NH-464, HD-07): a fourth choice, "Upload a spreadsheet", below the three.
      await expect.poll(async () => (await menu.allInnerTexts()).map((t) => t.trim())).toEqual(['Question and answer', 'Write an article', 'Add a link', 'Upload a spreadsheet']);
      await menu.filter({ hasText: name }).click();
      await expect(page).toHaveURL(path);
      await expect(h1(page)).toHaveText(heading);
      await expect(page).toHaveTitle(new RegExp(`^${heading} · `));
    }
  });
  test('filters, search and page ask the server, sit in the address, and are still there after Back and after a reload', async ({ d }) => {
    const { page, api } = d;
    for (let i = 1; i <= 11; i++) api.add({ id: `a${i}`, title: `Shift rule ${i}`, words: 'night work', topic_id: 'pay' });
    api.add({ title: 'Shift draft', state: 'DRAFT', topic_id: 'pay' });
    api.add({ kind: 'question', title: 'Shift question', topic_id: 'pay' });
    api.add({ title: 'Leave rule', words: 'night work' });
    await enter(d.w, P.hr);
    await at(d, HOME);
    const last = () => api.of('list').at(-1)!.query;
    await choice(page, 'Topic').selectOption({ label: 'Pay and payslips' });
    await expect.poll(last).toMatchObject({ topic: 'pay' });
    await choice(page, 'Status').selectOption({ label: 'Published' });
    await expect.poll(last).toMatchObject({ topic: 'pay', state: 'published' });
    await page.getByRole('tab', { name: /^Articles/ }).click();
    await expect.poll(last).toMatchObject({ topic: 'pay', state: 'published', kind: 'article' });
    await searchBox(page).fill('Night shift');
    await expect.poll(last).toMatchObject({ topic: 'pay', state: 'published', kind: 'article', q: 'Night shift' });
    await expect(rows(page)).toHaveCount(8);
    await expect(main(page)).toContainText(/1–8 of 11/);
    await main(page).getByRole('link', { name: 'Next page' }).or(main(page).getByRole('button', { name: 'Next page' })).click();
    await expect.poll(last).toMatchObject({ page: '2', q: 'Night shift' });
    await expect(rows(page)).toHaveCount(3);
    const there = page.url();
    const seen = await titles(page);
    const kept = async (when: string) => {
      await expect.poll(() => titles(page), { message: when }).toEqual(seen);
      expect(page.url(), when).toBe(there);
      await expect.poll(async () => [await chosen(choice(page, 'Topic')), await chosen(choice(page, 'Status')), await searchBox(page).inputValue()], when).toEqual(['Pay and payslips', 'Published', 'Night shift']);
      await expect(page.getByRole('tab', { name: /^Articles/ }), when).toHaveAttribute('aria-selected', 'true');
    };
    await rows(page).locator('a').first().click();
    await expect(h1(page)).toHaveText(seen[0]!);
    await page.goBack();
    await kept('after Back');
    await page.reload();
    await kept('after a reload');
    await choice(page, 'Status').selectOption({ label: 'Draft' });
    await expect.poll(() => last()['state']).toBe('draft');
    expect(last()['page'] ?? '1', 'another filter starts at the first page').toBe('1');
    await choice(page, 'Status').selectOption({ label: 'Check again' });
    await expect.poll(() => last()['state']).toBe('due');
    await choice(page, 'Status').selectOption({ label: 'Published and drafts' });
    await expect.poll(() => last()['state'] ?? '').toBe('');
  });
  test('nothing to show, and a read that fails', async ({ d }) => {
    const { page, api } = d;
    await enter(d.w, P.hr);
    await at(d, HOME);
    await expect(words(page, 'No answers')).toBeVisible();
    for (const [name, what] of [['list', 'error'], ['list', 'offline'], ['topics', 'error']] as const) {
      api.trouble(name, what, 1);
      await page.reload();
      await expect(words(page, WENT_WRONG), `${name} ${what}`).toBeVisible();
      await expect(words(page, 'No answers'), 'a failed read is not an empty list').toHaveCount(0);
      await button(page, 'Try again').click();
      await expect(words(page, 'No answers')).toBeVisible();
      await expect(words(page, WENT_WRONG)).toHaveCount(0);
    }
  });
  test('a paused company can look, and has no Add, Save as a draft or Publish', async ({ d }) => {
    const { page, api } = d;
    api.add({ id: 'a1', title: 'Night shifts', words: 'Tea at two' });
    d.w.company.answers.A.paused = true;
    await enter(d.w, P.hr);
    await at(d, HOME);
    await expect(rows(page)).toHaveCount(1);
    await expect(button(page, 'Add')).toHaveCount(0);
    for (const path of [`${HOME}/a1`, NEW.article, NEW.link, NEW.question]) {
      await at(d, path);
      if (path.endsWith('a1')) await expect(box(page, 'Article')).toHaveValue('Tea at two');
      else await expect(choice(page, 'Topic')).toBeVisible();
      await expect(button(page, 'Save as a draft'), path).toHaveCount(0);
      await expect(button(page, 'Publish'), path).toHaveCount(0);
    }
  });
});

// ---------------------------------------------------------------- AC-15 and AC-17

type Kind = keyof typeof NEW;
const TITLE: Record<Kind, string> = { article: 'Title', link: 'Title', question: 'Question' };
const FULL: Record<Kind, Record<string, string>> = {
  article: { Title: 'How we book leave', Article: 'Ask first.\n\nThen <b>write</b> it down.' }, question: { Question: 'When is payday?', Answer: 'On the 25th.\nOr the Friday.' }, link: { Link: 'https://fund.example/members?tab=1', Title: 'Fund site', 'What is it for?': 'Your balance.' },
};
const SENT: Record<Kind, Record<string, unknown>> = {
  article: { kind: 'article', title: 'How we book leave', words: FULL.article['Article'] }, question: { kind: 'question', title: 'When is payday?', words: FULL.question['Answer'] }, link: { kind: 'link', title: 'Fund site', summary: 'Your balance.', url: 'https://fund.example/members?tab=1' },
};
async function fill(page: Page, kind: Kind, topic: string | null = 'Pay and payslips'): Promise<void> {
  for (const [name, text] of Object.entries(FULL[kind])) await box(page, name).fill(text);
  if (topic) await choice(page, 'Topic').selectOption({ label: topic });
}
async function openNew(d: Desk, kind: Kind): Promise<void> { await enter(d.w, P.hr); await at(d, NEW[kind]); await expect(choice(d.page, 'Topic')).toBeVisible(); }

test.describe('AC-15: the three forms', () => {
  const LINE: Partial<Record<Kind, string>> = { article: 'For something that needs more than a short answer.', link: 'For something kept somewhere else, such as SharePoint, Google Drive or a website.' };
  for (const kind of ['article', 'link', 'question'] as Kind[]) {
    test(`${kind}: as drawn, saved as a draft, and published`, async ({ d }) => {
      const { page, api } = d;
      await openNew(d, kind);
      if (LINE[kind]) await expect(words(page, LINE[kind]!)).toBeVisible();
      await expect(page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'Company answers', exact: true })).toHaveAttribute('href', HOME);
      for (const name of Object.keys(FULL[kind])) await expect(box(page, name)).toHaveValue('');
      if (kind === 'link') { await expect(words(page, 'One line. Employees see it under the title.')).toBeVisible(); await expect(words(page, 'Employees open it with their own sign-in. We cannot search inside it.')).toBeVisible(); }
      await expect.poll(async () => (await main(page).getByRole('radio').evaluateAll((rs) => rs.map((r) => [(r as HTMLInputElement).labels?.[0]?.textContent?.trim(), (r as HTMLInputElement).checked])))).toEqual([['Everyone', true], ['One department', false], ['Only HR', false]]);
      await expect.poll(async () => (await options(choice(page, 'Topic'))).filter((t) => TOPICS.some((x) => x.name === t)), 'the shown topics, in the company\'s order').toEqual(['Leave and sick days', 'Pay and payslips', 'Bakery floor']);
      expect(TOPICS.map((t) => t.name), 'no topic is chosen').not.toContain(await chosen(choice(page, 'Topic')));
      await expect.poll(() => options(choice(page, 'Check it again on'))).toEqual([`In a year, ${longDay(inAYear())}`]);
      await expect(choice(page, 'Department')).toHaveCount(0);
      await fits(page, kind);

      const body = { ...SENT[kind], topic_id: 'pay', audience: { kind: 'all' }, review_on: inAYear() };
      await fill(page, kind);
      await button(page, 'Save as a draft').click();
      await backOnList(page);
      await expect.poll(() => titles(page)).toEqual([body['title' as never]]);
      expect(api.writes()).toEqual(['create']);
      const { request_id, ...sent } = api.of('create')[0]!.body;
      expect(request_id).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
      expect(sent).toMatchObject(body);
      expect(api.items[0]).toMatchObject({ state: 'DRAFT', versions: [{ version: 1, ...body }] });

      await at(d, NEW[kind]);
      await expect(box(page, TITLE[kind])).toHaveValue('');
      await fill(page, kind, 'Leave and sick days');
      await pickWho(page, 'Only HR');
      await button(page, 'Publish').click();
      await backOnList(page);
      expect(api.writes()).toEqual(['create', 'create', 'publish']);
      expect(api.of('create')[1]!.body).toMatchObject({ ...body, topic_id: 'leave', audience: { kind: 'hr' } });
      expect(api.of('create')[1]!.body.request_id, 'a new form is a new request').not.toBe(request_id);
      expect(api.of('publish')[0]).toMatchObject({ id: api.items[1]!.id, body: { version: 1 } });
      expect(api.items[1]!.state).toBe('PUBLISHED');
    });
    test(`${kind}: empty and too long fields are named, the first one gets the focus, and nothing is sent`, async ({ d }) => {
      const { page, api } = d;
      await openNew(d, kind);
      const names = Object.keys(FULL[kind]);
      for (const press of ['Save as a draft', 'Publish']) {
        await button(page, press).click();
        for (const name of names) await expect.poll(() => errorOf(box(page, name)), name).toContain('This is required');
        await expect.poll(() => errorOf(choice(page, 'Topic')), 'Topic').toContain('This is required');
        await expect(words(page, 'This is required')).toHaveCount(names.length + 1);
        await expect(box(page, names[0]!), 'the first wrong field').toBeFocused();
      }
      await fill(page, kind);
      for (const name of names) await box(page, name).fill(name === 'Link' ? `https://a.example/${'a'.repeat(1983)}` : 'a'.repeat(['Article', 'Answer'].includes(name) ? 20_001 : 201));
      await button(page, 'Publish').click();
      for (const name of names) await expect.poll(() => errorOf(box(page, name)), name).toContain('This is too long');
      await expect(box(page, names[0]!)).toBeFocused();
      await fill(page, kind);
      await box(page, names.at(-1)!).fill('   ');
      await button(page, 'Save as a draft').click();
      await expect.poll(() => errorOf(box(page, names.at(-1)!)), 'only spaces').toContain('This is required');
      await expect(box(page, names.at(-1)!), 'the first wrong field is the last one').toBeFocused();
      expect(api.writes()).toEqual([]);
      await fill(page, kind);
      await button(page, 'Save as a draft').click();
      await backOnList(page);
      expect(api.writes()).toEqual(['create']);
    });
  }
  test('a wrong link', async ({ d }) => {
    const { page, api } = d;
    await openNew(d, 'link');
    await fill(page, 'link');
    for (const bad of ['http://a.example/', 'javascript:alert(1)', 'a.example', 'https://', 'ftp://a.example/']) {
      await box(page, 'Link').fill(bad);
      await button(page, 'Publish').click();
      await expect.poll(() => errorOf(box(page, 'Link')), { message: bad }).toContain('Enter a link that starts with https://');
      await expect(box(page, 'Link')).toBeFocused();
    }
    expect(api.writes()).toEqual([]);
  });
  test('AC-17: one department: the choices are the people\'s own departments, one must be chosen, and it is sent letter for letter', async ({ d }) => {
    const { page, api } = d;
    api.departments = ['Dispatch', 'Night  shift ', 'Packing'];
    await openNew(d, 'article');
    await fill(page, 'article');
    await pickWho(page, 'One department');
    await expect.poll(() => options(choice(page, 'Department'))).toEqual(['Choose a department', 'Dispatch', 'Night  shift', 'Packing']);
    await expect.poll(() => chosen(choice(page, 'Department'))).toBe('Choose a department');
    await button(page, 'Publish').click();
    await expect.poll(() => errorOf(choice(page, 'Department'))).toContain('This is required');
    expect(api.writes()).toEqual([]);
    await choice(page, 'Department').selectOption({ index: 2 });
    await button(page, 'Publish').click();
    await backOnList(page);
    expect(api.of('create')[0]!.body.audience).toEqual({ kind: 'department', department: 'Night  shift ' });
  });
  test('publishing fails after the save: trying again, with the same and with edited text, never makes a second item', async ({ d }) => {
    const { page, api } = d;
    await openNew(d, 'article');
    await fill(page, 'article');
    api.trouble('publish', 'error', 1);
    api.trouble('publish', 'offline', 1);
    await button(page, 'Publish').click();
    await expect(words(page, NOT_SAVED)).toBeVisible();
    await expect(page).toHaveURL(NEW.article);
    await expect(box(page, 'Article')).toHaveValue(FULL.article['Article']!);
    await button(page, 'Publish').click();
    await expect.poll(() => api.of('publish').length).toBe(2);
    await expect(words(page, NOT_SAVED)).toBeVisible();
    await box(page, 'Title').fill('Edited title');
    await button(page, 'Publish').click();
    await backOnList(page);
    expect(api.of('create')).toHaveLength(1);
    expect(api.items).toHaveLength(1);
    expect(api.items[0]).toMatchObject({ state: 'PUBLISHED', published_version: 2 });
    expect(api.latest(api.items[0]!)).toMatchObject({ version: 2, title: 'Edited title' });
    expect(api.of('publish').at(-1)!.body.version, 'the version the save answered').toBe(2);
    expect(api.of('save').every((c) => c.id === api.items[0]!.id)).toBe(true);
  });
  test('a save that fails keeps what was typed, and the next try is the same request', async ({ d }) => {
    const { page, api } = d;
    await openNew(d, 'question');
    await fill(page, 'question');
    await pickWho(page, 'Only HR');
    api.trouble('create', 'error', 1);
    api.trouble('create', 'offline', 1);
    for (const n of [1, 2]) {
      await button(page, 'Save as a draft').click();
      await expect.poll(() => api.of('create').length).toBe(n);
      await expect(words(page, NOT_SAVED)).toBeVisible();
    }
    await expect(box(page, 'Answer')).toHaveValue(FULL.question['Answer']!);
    await expect(main(page).getByRole('radio', { name: 'Only HR' })).toBeChecked();
    await button(page, 'Save as a draft').click();
    await backOnList(page);
    expect(new Set(api.of('create').map((c) => c.body.request_id)).size, 'one form, one request').toBe(1);
    expect(api.items).toHaveLength(1);
  });
  for (const edited of [false, true]) {
    test(`the answer to the first save is lost${edited ? ', and the text is edited since' : ''}: one item, holding what is on the page`, async ({ d }) => {
      const { page, api } = d;
      await openNew(d, 'article');
      await fill(page, 'article');
      api.trouble('create', 'lost', 1);
      await button(page, 'Publish').click();
      await expect(words(page, NOT_SAVED)).toBeVisible();
      if (edited) await box(page, 'Article').fill('Edited since');
      await button(page, 'Publish').click();
      await backOnList(page);
      expect(api.items).toHaveLength(1);
      expect(api.latest(api.items[0]!).words).toBe(edited ? 'Edited since' : FULL.article['Article']);
      expect(api.items[0]).toMatchObject({ state: 'PUBLISHED', published_version: edited ? 2 : 1 });
      expect(api.of('create')).toHaveLength(2);
      if (edited) expect(api.of('get', 'save', 'publish').map((c) => c.name), 'reads the item for its version, saves, publishes').toEqual(['get', 'save', 'publish']);
    });
  }
  test('a double tap sends one request, and the buttons are busy while it is saving', async ({ d }) => {
    const { page, api } = d;
    await openNew(d, 'article');
    await fill(page, 'article');
    api.hold('create');
    await button(page, 'Publish').evaluate((b) => { (b as HTMLButtonElement).click(); (b as HTMLButtonElement).click(); });
    await expect.poll(() => api.of('create').length).toBe(1);
    await expect.poll(() => main(page).getByRole('button', { name: /Publish/ }).evaluate((b) => b.getAttribute('aria-busy') === 'true' || b.getAttribute('aria-disabled') === 'true' || (b as HTMLButtonElement).disabled)).toBe(true);
    await main(page).getByRole('button', { name: /Save as a draft/ }).evaluate((b) => (b as HTMLButtonElement).click());
    await page.waitForTimeout(400);
    expect(api.writes()).toEqual(['create']);
    api.release();
    await backOnList(page);
    expect(api.writes()).toEqual(['create', 'publish']);
  });
  test('the topics or the departments cannot be read: the words and "Try again" in place of the form', async ({ d }) => {
    const { page, api } = d;
    await enter(d.w, P.hr);
    for (const [path, name] of [[NEW.article, 'topics'], [NEW.link, 'people'], [NEW.question, 'topics']] as const) {
      await at(d, path, () => api.trouble(name, 'error', 1));
      await expect(words(page, WENT_WRONG), path).toBeVisible();
      await expect(button(page, 'Publish')).toHaveCount(0);
      await button(page, 'Try again').click();
      await expect(button(page, 'Publish')).toBeVisible();
      await expect(words(page, WENT_WRONG)).toHaveCount(0);
    }
  });
});

// ---------------------------------------------------------------- AC-16

test.describe('AC-16: opening one', () => {
  async function open(d: Desk, it: Item, field: string): Promise<void> { await enter(d.w, P.hr); await at(d, `${HOME}/${it.id}`); await expect(box(d.page, field)).toBeVisible(); }

  test('filled in, with its title as heading and tab name, and who confirmed it', async ({ d }) => {
    const { page, api } = d;
    const when = '2027-01-04T08:00:00.000Z';
    api.add({ id: 'a1', title: 'Night shifts', words: 'Tea at two.\n\nHome at six.', topic_id: 't-1', audience: { kind: 'department', department: 'Packing' }, review_on: sast(40), confirmed_at: when });
    api.add({ id: 'q1', kind: 'question', title: 'When is payday?', words: 'On the 25th', audience: { kind: 'hr' }, confirmed_at: when });
    api.add({ id: 'l1', kind: 'link', title: 'Fund site', summary: 'Your balance.', url: 'https://fund.example/', confirmed_at: when });
    await enter(d.w, P.hr);
    await at(d, `${HOME}/a1`);
    await expect(h1(page)).toHaveText('Night shifts');
    await expect(page).toHaveTitle(/^Night shifts · /);
    await expect(page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'Company answers', exact: true })).toHaveAttribute('href', HOME);
    await expect(box(page, 'Title')).toHaveValue('Night shifts');
    await expect(box(page, 'Article')).toHaveValue('Tea at two.\n\nHome at six.');
    await expect.poll(async () => [await chosen(choice(page, 'Topic')), await chosen(choice(page, 'Department'))]).toEqual(['Bakery floor', 'Packing']);
    await expect(main(page).getByRole('radio', { name: 'One department' })).toBeChecked();
    await expect(words(page, 'Confirmed by Lerato Mokoena in HR, 4 Jan 2027')).toBeVisible();
    await fits(page, 'one item');
    await at(d, `${HOME}/q1`);
    await expect(h1(page)).toHaveText('When is payday?');
    await expect(box(page, 'Question')).toHaveValue('When is payday?');
    await expect(box(page, 'Answer')).toHaveValue('On the 25th');
    await expect(words(page, 'Confirmed by Lerato Mokoena in HR, 4 Jan 2027')).toBeVisible();
    await at(d, `${HOME}/l1`);
    await expect(box(page, 'Link')).toHaveValue('https://fund.example/');
    await expect(box(page, 'What is it for?')).toHaveValue('Your balance.');
    await expect(words(page, 'Checked by Lerato Mokoena, 4 Jan 2027')).toBeVisible();
  });
  test('no confirmed line without a name, or when it is not published', async ({ d }) => {
    const { page, api } = d;
    api.add({ id: 'a1', title: 'No name', confirmed_by_name: null });
    api.add({ id: 'a2', title: 'Taken off', state: 'OFF', confirmed_at: '2027-01-04T08:00:00.000Z', confirmed_by_name: 'Lerato Mokoena' });
    await enter(d.w, P.hr);
    for (const [id, title] of [['a1', 'No name'], ['a2', 'Taken off']] as const) {
      await at(d, `${HOME}/${id}`);
      await expect(box(page, 'Title')).toHaveValue(title);
      await expect(main(page)).not.toContainText(/Confirmed by|Checked by/);
    }
  });
  test('the waiting change of a live answer is what the form shows, and Publish puts it live', async ({ d }) => {
    const { page, api } = d;
    const it = api.add({ title: 'Live title', words: 'Live words' });
    api.otherSaves(it, { title: 'Waiting title', words: 'Waiting words', audience: { kind: 'hr' } });
    await open(d, it, 'Title');
    await expect(box(page, 'Title')).toHaveValue('Waiting title');
    await expect(box(page, 'Article')).toHaveValue('Waiting words');
    await expect(main(page).getByRole('radio', { name: 'Only HR' }), 'the old audience is not saved over it').toBeChecked();
    await button(page, 'Publish').click();
    await backOnList(page);
    expect(api.writes()).toEqual(expect.arrayContaining(['publish']));
    expect(it).toMatchObject({ state: 'PUBLISHED', published_version: 2 });
    expect(it.versions).toHaveLength(2);
  });
  test('a published answer saved as a draft: the change is saved, then it is taken off with the version that save answered', async ({ d }) => {
    const { page, api } = d;
    const it = api.add({ title: 'Night shifts', words: 'Tea at two' });
    await open(d, it, 'Title');
    await box(page, 'Article').fill('Tea at three');
    await button(page, 'Save as a draft').click();
    await backOnList(page);
    expect(api.writes()).toEqual(['save', 'unpublish']);
    expect(api.of('save')[0]).toMatchObject({ id: it.id, body: { version: 1, kind: 'article', title: 'Night shifts', words: 'Tea at three', topic_id: 'leave', audience: { kind: 'all' } } });
    expect(api.of('unpublish')[0]!.body.version).toBe(2);
    expect(it.state).toBe('OFF');
  });
  test('taking it off fails: the failed-save line, the page stays, and pressing again saves nothing new and takes it off', async ({ d }) => {
    const { page, api } = d;
    const it = api.add({ words: 'Tea at two' });
    api.trouble('unpublish', 'error', 1);
    await open(d, it, 'Article');
    await box(page, 'Article').fill('Tea at three');
    await button(page, 'Save as a draft').click();
    await expect(words(page, NOT_SAVED)).toBeVisible();
    await expect(page).toHaveURL(`${HOME}/${it.id}`);
    await expect(box(page, 'Article')).toHaveValue('Tea at three');
    expect([it.state, it.published_version]).toEqual(['PUBLISHED', 1]);
    await button(page, 'Save as a draft').click();
    await backOnList(page);
    expect(it.versions).toHaveLength(2);
    expect(it.state).toBe('OFF');
    expect(api.of('unpublish').map((c) => c.body.version)).toEqual([2, 2]);
    expect(api.calls.filter((c) => c.status === 409), 'with the new version number').toEqual([]);
  });
  test('opened as a draft, published by someone else since: "Save as a draft" does not take their answer off', async ({ d }) => {
    const { page, api } = d;
    const it = api.add({ state: 'DRAFT', words: 'Tea at two' });
    await open(d, it, 'Article');
    api.otherPublishes(it);
    await box(page, 'Article').fill('Tea at three');
    await button(page, 'Save as a draft').click();
    await backOnList(page);
    expect(api.writes()).toEqual(['save']);
    expect(it).toMatchObject({ state: 'PUBLISHED', published_version: 1, confirmed_by_name: OTHER });
  });
  test('someone else saved first: their version is shown with the line, and can be saved from there', async ({ d }) => {
    const { page, api } = d;
    for (const press of ['Save as a draft', 'Publish']) {
      api.clear();
      const it = api.add({ id: `x-${press.length}`, state: 'DRAFT', words: 'Tea at two' });
      if (press === 'Publish') await at(d, `${HOME}/${it.id}`); else await open(d, it, 'Article');
      await expect(box(page, 'Article')).toHaveValue('Tea at two');
      api.otherSaves(it, { title: 'Their title', words: 'Their words', audience: { kind: 'hr' }, topic_id: 'pay' });
      await box(page, 'Article').fill('Mine');
      await button(page, press).click();
      await expect(words(page, CHANGED)).toBeVisible();
      await expect(box(page, 'Title')).toHaveValue('Their title');
      await expect(box(page, 'Article')).toHaveValue('Their words');
      await expect.poll(() => chosen(choice(page, 'Topic'))).toBe('Pay and payslips');
      await expect(main(page).getByRole('radio', { name: 'Only HR' })).toBeChecked();
      await expect(words(page, NOT_SAVED)).toHaveCount(0);
      expect(it.versions.map((v) => v.words)).toEqual(['Tea at two', 'Their words']);
      await box(page, 'Article').fill('Both of us');
      await button(page, press).click();
      await backOnList(page);
      expect(api.latest(it)).toMatchObject({ version: 3, words: 'Both of us', title: 'Their title' });
    }
  });
  test('its own hidden topic and its own department, which nobody has now, stay chosen and can still be saved', async ({ d }) => {
    const { page, api } = d;
    const it = api.add({ state: 'DRAFT', topic_id: 't-old', audience: { kind: 'department', department: 'Old store' } });
    await open(d, it, 'Title');
    await expect.poll(async () => [await chosen(choice(page, 'Topic')), await chosen(choice(page, 'Department'))]).toEqual(['Old topic', 'Old store']);
    await expect.poll(() => options(choice(page, 'Department'))).toEqual(expect.arrayContaining(['Dispatch', 'Packing', 'Site', 'Old store']));
    await box(page, 'Title').fill('New title');
    await button(page, 'Save as a draft').click();
    await backOnList(page);
    expect(api.of('save')[0]!.body).toMatchObject({ topic_id: 't-old', audience: { kind: 'department', department: 'Old store' } });
    expect(api.latest(it).title).toBe('New title');
  });
  test('"Check it again on": its own day is a second choice while it is ahead, chosen when the item is published', async ({ d }) => {
    const { page, api } = d;
    const year = `In a year, ${longDay(inAYear())}`;
    api.add({ id: 'live', title: 'Live', review_on: sast(40) });
    api.add({ id: 'draft', title: 'Draft', state: 'DRAFT', review_on: sast(40) });
    api.add({ id: 'past', title: 'Past', review_on: sast(-3) });
    await enter(d.w, P.hr);
    const seen: Record<string, unknown> = {};
    for (const id of ['live', 'draft', 'past']) {
      await at(d, `${HOME}/${id}`);
      await expect(choice(page, 'Check it again on')).toBeVisible();
      const all = await options(choice(page, 'Check it again on'));
      seen[id] = [all[0], all.length, all.slice(1).every((o) => o.includes(longDay(sast(40)))), (await chosen(choice(page, 'Check it again on'))) === year];
    }
    expect(seen).toEqual({ live: [year, 2, true, false], draft: [year, 2, true, true], past: [year, 1, true, true] });
    await button(page, 'Publish').click();
    await backOnList(page);
    expect(api.of('save')[0]!.body.review_on, 'a past day moves on').toBe(inAYear());
    await at(d, `${HOME}/live`);
    await box(page, 'Title').fill('Live, changed');
    await button(page, 'Publish').click();
    await backOnList(page);
    expect(api.of('save')[1]!.body.review_on, 'its own day is kept').toBe(sast(40));
  });
  test('missing, or another company\'s: the heading stays "Company answers", the words, and no form; one heading while loading', async ({ d }) => {
    const { page, api } = d;
    await enter(d.w, P.hr);
    api.hold('get');
    await hop(page, `${HOME}/itm_nobody-has-this`);
    await expect.poll(() => api.of('get').length).toBe(1);
    await expect(h1(page)).toHaveCount(1);
    await expect(h1(page), 'while loading').toHaveText('Company answers');
    api.release();
    await expect(words(page, WENT_WRONG)).toBeVisible();
    await expect(h1(page)).toHaveText('Company answers');
    await expect(page).toHaveTitle(/^Company answers · /);
    await expect(main(page).getByRole('textbox')).toHaveCount(0);
    await expect(button(page, 'Publish')).toHaveCount(0);
    await fits(page, 'a missing item');
  });
  test('a read that fails can be tried again', async ({ d }) => {
    const { page, api } = d;
    const it = api.add({ title: 'Night shifts' });
    await enter(d.w, P.hr);
    for (const name of ['get', 'topics', 'people'] as const) {
      await at(d, HOME);
      await expect(rows(page)).toHaveCount(1);
      await at(d, `${HOME}/${it.id}`, () => api.trouble(name, 'error', 1));
      await expect(words(page, WENT_WRONG), name).toBeVisible();
      await expect(main(page).getByRole('textbox')).toHaveCount(0);
      await button(page, 'Try again').click();
      await expect(box(page, 'Title')).toHaveValue('Night shifts');
    }
  });
  test('changing an item: an empty field is named and nothing is sent, and a double tap sends one save', async ({ d }) => {
    const { page, api } = d;
    const it = api.add({ state: 'DRAFT', words: 'Tea at two' });
    await open(d, it, 'Article');
    await box(page, 'Article').fill('');
    await button(page, 'Save as a draft').click();
    await expect.poll(() => errorOf(box(page, 'Article'))).toContain('This is required');
    await expect(box(page, 'Article')).toBeFocused();
    expect(api.writes()).toEqual([]);
    await box(page, 'Article').fill('Tea at three');
    api.hold('save');
    await button(page, 'Publish').evaluate((b) => { (b as HTMLButtonElement).click(); (b as HTMLButtonElement).click(); });
    await expect.poll(() => api.of('save').length).toBe(1);
    await page.waitForTimeout(400);
    expect(api.writes()).toEqual(['save']);
    api.release();
    await backOnList(page);
    expect(api.writes()).toEqual(['save', 'publish']);
  });
  test('page code in an answer is shown as typed and never runs', async ({ d }) => {
    const { page, api } = d;
    const code = '<img src=x onerror="window.__ran=1"><b>bold</b>';
    const it = api.add({ title: code, words: `${code}\n<script>window.__ran=1</script>`, confirmed_by_name: code });
    await enter(d.w, P.hr);
    await at(d, HOME);
    await expect.poll(() => titles(page)).toEqual([code]);
    await at(d, `${HOME}/${it.id}`);
    await expect(h1(page)).toHaveText(code);
    await expect(box(page, 'Article')).toHaveValue(`${code}\n<script>window.__ran=1</script>`);
    await expect(main(page).getByText(`Confirmed by ${code} in HR, 4 Jan 2027`, { exact: true })).toBeVisible();
    await page.waitForTimeout(200);
    expect(await page.evaluate(() => (window as unknown as { __ran?: number }).__ran ?? 0)).toBe(0);
    await expect(main(page).locator('img[src="x"]')).toHaveCount(0);
  });
});
