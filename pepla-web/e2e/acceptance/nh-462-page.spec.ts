import type { Locator, Page } from '@playwright/test';
import { ON_DEV, expect } from './support/fixtures';
import { inSight, sideways } from './support/nh-380-page/team';
import { COMPANY, P, enter, signOutInApp, test as base, type Person, type World } from './support/nh-459/world';
import { drawsIcon, watchErrors } from './support/rec-ui/harness';
import { AskFake, PRIVATE, TOPICS, WELCOME, emptyDesk, one, row, type Desk, type Row } from './support/nh-462/ask-fake';

/**
 * NH-462 (HD-05): Ask HR, what a search finds, one topic, and one answer, at 1280 and at 390 (AC-13 to AC-16). No AWS and no AI: support/nh-462/ask-fake.ts
 * answers the four calls in the browser as the spec fixes them. The words are those of spec sections 5 and 8, and no others. What these tests settle
 * where the spec is silent is in cards/nh-462.md (T-462.n).
 */
type Set_ = { w: World; page: Page; api: AskFake };
const test = base.extend<{ d: Set_ }>({
  d: async ({ w, page, context }, use) => {
    if (ON_DEV) return use(null as unknown as Set_);
    const api = new AskFake();
    await api.install(context);
    w.desk.mode = 'open-200';
    const errors = watchErrors(page);
    await use({ w, page, api });
    api.letGo();
    expect(errors, 'nothing goes wrong in the page').toEqual([]);
  },
});
test.beforeEach(() => { test.skip(ON_DEV, 'Runs before merge, with the stand-in.'); });

const HOME = '/ask-hr';
const LABEL = 'What do you need help with?';
const WRONG = 'Something went wrong';
const ASK = 'Ask HR a question';
const NONE = 'No answer for this yet';
const main = (page: Page): Locator => page.locator('main');
const h1 = (page: Page): Locator => page.locator('main h1');
const box = (page: Page): Locator => main(page).getByRole('searchbox', { name: LABEL, exact: true });
const words = (page: Page, text: string): Locator => main(page).getByText(text, { exact: true });
const press = (page: Page, name: string): Locator => main(page).getByRole('button', { name, exact: true }).or(main(page).getByRole('link', { name, exact: true }));
const linkOf = (page: Page, title: string): Locator => main(page).locator('a').filter({ hasText: title });
/** What the page says, line by line, without the breadcrumbs (a phone draws only the last), the search box's label and the words only a screen reader hears after a link. */
const lines = async (page: Page): Promise<string[]> => (await main(page).evaluate((m) => { const t = (m as HTMLElement).innerText; const n = (m.querySelector('nav[aria-label="Breadcrumb"]') as HTMLElement | null)?.innerText.trim() ?? ''; return n ? t.replace(n, '') : t; })).split(/[\n\t]/).map((l) => l.replace(/\s*\(opens in a new tab\)/, '').replace(/\s+/g, ' ').trim()).filter((l) => l && l !== LABEL);
const says = (page: Page, want: string[], what: string): Promise<void> => expect.poll(() => lines(page), { message: what }).toEqual(want);
const tab = (page: Page, name: string): Promise<void> => expect(page, 'the tab name').toHaveTitle(`${name} · ${COMPANY}`);
const pause = (page: Page, ms = 2_700): Promise<void> => page.waitForTimeout(ms);

/** Goes to an address inside the running app, as Back does, so what the page keeps in memory stays. */
async function hop(page: Page, path: string): Promise<void> {
  await page.evaluate((p) => { history.pushState(null, '', p); dispatchEvent(new PopStateEvent('popstate', { state: null })); }, path);
}
async function start(d: Set_, path = HOME, who: Person = P.employee): Promise<void> {
  await enter(d.w, who);
  d.api.clear();
  // Child lock nh-462.2 (NH-467, HD-10): the first page of an employee has a search box with the same label now, so wait until that page is gone.
  await d.page.locator('main h1').first().evaluate((h) => h.setAttribute('data-before', ''), undefined, { timeout: 10_000 }).catch(() => undefined);
  await hop(d.page, path);
  await expect(d.page.locator('main h1:not([data-before])')).toHaveCount(1);
  await expect(d.page.locator(path.startsWith('/ask-hr/answers/') ? 'main h1' : 'main input[type="search"]')).toHaveCount(1);
}
/** Types and presses Enter (the phone's search key sends the same key). */
async function search(page: Page, text: string): Promise<void> { await box(page).fill(text); await box(page).press('Enter'); }
/** Nothing off the side; the heading and every button can be read and tapped. */
async function fits(page: Page, what: string): Promise<void> {
  expect(await sideways(page), `${what}: nothing off the side`).toBeLessThanOrEqual(0);
  // The frame scrolls inside itself, so the document alone does not show it: nothing around or in the page may be wider than its own box.
  expect(await main(page).evaluate((m) => { const out: string[] = []; for (let e: Element | null = m; e; e = e.parentElement) if (e.scrollWidth > e.clientWidth + 1) out.push(`${e.tagName} ${e.className}: ${e.scrollWidth} in ${e.clientWidth}`); return out; }), `${what}: nothing scrolls sideways`).toEqual([]);
  await inSight(page, h1(page), `${what}: the heading`);
  for (const b of await main(page).locator('button, a.pp-button').all()) if (await b.isVisible()) await inSight(page, b, `${what}: "${(await b.innerText()).trim() || await b.getAttribute('aria-label')}"`);
}
const off = (d: Desk, ...ids: string[]) => d.topics.filter((t) => !ids.includes(t.id));

// ================================================================================================ AC-13

test.describe('AC-13: the home page', () => {
  test('as drawn, with twelve topics: the words, the icons, where each thing goes; "See all 12 topics" shows the rest in place', async ({ d }) => {
    const { page, api } = d;
    api.desk.often = [{ id: 'q1', title: 'How many days of leave do I get?' }, { id: 'q2', title: 'When is payday?' }];
    await start(d);
    await expect(h1(page)).toHaveText('Ask HR');
    await tab(page, 'Ask HR');
    await expect(box(page)).toHaveAttribute('placeholder', 'Try: annual leave');
    const five = TOPICS.slice(0, 5).map((t) => t.name);
    await says(page, ['Ask HR', WELCOME, 'People often ask', 'How many days of leave do I get?', 'When is payday?', 'Topics', ...five, 'See all 12 topics', ASK, 'Something private'], 'the home page');
    for (const name of ['People often ask', 'Topics']) await expect(main(page).getByRole('heading', { name, exact: true })).toBeVisible();
    await expect(linkOf(page, 'When is payday?')).toHaveAttribute('href', '/ask-hr/answers/q2');
    await expect(press(page, ASK)).toHaveAttribute('href', '/ask-hr/new');
    await expect(press(page, 'Something private')).toHaveAttribute('href', '/ask-hr/private');
    const icon = (name: string, want: string) => expect.poll(() => drawsIcon(main(page).getByText(name, { exact: true }).locator('xpath=ancestor-or-self::*[.//*[local-name()="svg"]][1]'), want), { message: `${name}: ${want}` }).toBe(true);
    for (const [i, want] of ['calendar-days', 'landmark', 'file-text', 'id-card', 'clock'].entries()) await icon(five[i]!, want);
    await icon('See all 12 topics', 'layout-grid');
    await fits(page, 'home');

    await press(page, 'See all 12 topics').click();
    await expect(words(page, 'See all 12 topics')).toHaveCount(0);
    const all = await lines(page);
    expect(all.slice(all.indexOf('Topics') + 1, all.indexOf(ASK)), 'all twelve, in place').toEqual(TOPICS.map((t) => t.name));
    await expect(linkOf(page, 'Bakery floor'), 'the first new one').toBeFocused();
    for (const name of ['Bakery floor', 'Something else']) await icon(name, 'circle-help');
    const card = main(page).locator('pp-card').filter({ has: page.getByRole('heading', { name: 'Topics', exact: true }) });
    expect(await drawsIcon(card.getByText(PRIVATE.name, { exact: true }).locator('xpath=ancestor-or-self::*[.//*[local-name()="svg"]][1]'), 'shield')).toBe(true);
    await expect(card.getByRole('link', { name: PRIVATE.name, exact: true })).toHaveAttribute('href', '/ask-hr/private');
    await fits(page, 'home with every topic');
    expect(api.calls.map((c) => c.name), 'one call for the home page, none for the rest').toEqual(['home']);
    await linkOf(page, 'Bakery floor').click();
    await expect(page).toHaveURL('/ask-hr?topic=t-1');
  });
  test('six topics are all shown and seven are not; no questions, no "People often ask"; no standard leave topic, no example', async ({ d }) => {
    const { page, api } = d;
    api.desk.topics = [...off(api.desk, 'private').slice(1, 6), PRIVATE];
    await start(d);
    await expect(box(page)).toHaveAttribute('placeholder', LABEL);
    await says(page, ['Ask HR', WELCOME, 'Topics', ...api.desk.topics.map((t) => t.name), ASK, 'Something private'], 'six topics');
    const seven = emptyDesk();
    seven.topics = [...seven.topics.slice(0, 6), PRIVATE];
    api.desk = seven;
    await page.reload();
    await says(page, ['Ask HR', WELCOME, 'Topics', ...seven.topics.slice(0, 5).map((t) => t.name), 'See all 7 topics', ASK, 'Something private'], 'seven topics');
    await expect(box(page)).toHaveAttribute('placeholder', 'Try: annual leave');
  });
  test('the read fails: "Something went wrong" and "Try again" in place of the two cards; the search box and both buttons stay and work', async ({ d }) => {
    const { page, api } = d;
    api.desk.finds['shift'] = [row('s1')];
    await enter(d.w, P.employee);
    // Child lock nh-462.3 (NH-504): a 403 NO_RECORD now shows "We can't find your record. Ask your HR team." (nh-504-page); the other failures stay.
    for (const what of ['error', 'offline'] as const) {
      api.trouble('home', what);
      await page.goto(HOME);
      await says(page, ['Ask HR', WRONG, 'Try again', ASK, 'Something private'], `home, ${what}`);
      await expect(box(page)).toBeVisible();
      await press(page, 'Try again').click();
      await expect(words(page, 'Topics')).toBeVisible();
      await expect(words(page, WRONG)).toHaveCount(0);
    }
    api.trouble('home');
    await page.goto(HOME);
    await expect(words(page, WRONG)).toBeVisible();
    await search(page, 'shift');
    await expect(words(page, '1 answer')).toBeVisible();
    await expect(words(page, WRONG), 'the failure belonged to the home page').toHaveCount(0);
  });
  test('a long welcome line, topic and question stay on the screen', async ({ d }) => {
    const long = 'Onregmatigeafwesigheidsverlofaansoekvorm'.repeat(5);
    d.api.desk = { ...emptyDesk(), welcome: `${'Ask us about anything at work. '.repeat(6)}`, topics: [{ id: 't-9', name: long }, PRIVATE], often: [{ id: 'q1', title: long }] };
    await start(d);
    await expect(words(d.page, 'People often ask')).toBeVisible();
    await fits(d.page, 'long words');
  });
});

// ================================================================================================ AC-14

const FOUND: Row[] = [
  row('q1', { title: 'How many days of annual leave do I get?', text: 'You get 15 working days of paid annual leave a year.' }),
  row('a1', { kind: 'article', title: 'Planning leave over December', text: '…what to do before the site closes…', confirmed_by_name: 'Priya Naidoo', confirmed_at: '2026-11-02T08:00:00.000Z' }),
  row('l1', { kind: 'link', title: 'Leave calculator', text: 'Work out how many days you have left.', url: 'https://made.example/leave?a=1', confirmed_by_name: 'Priya Naidoo', confirmed_at: '2026-11-02T08:00:00.000Z' }),
  row('q2', { title: 'Who approves my leave?', text: '', confirmed_by_name: null }),
];
const SAID = [
  'How many days of annual leave do I get?', 'Question and answer', 'You get 15 working days of paid annual leave a year.', 'Confirmed by Lerato Mokoena, 4 Jan 2027',
  'Planning leave over December', 'Article', '…what to do before the site closes…', 'Confirmed by Priya Naidoo, 2 Nov 2026',
  'Leave calculator', 'Link, opens another website', 'Work out how many days you have left.', 'Checked by Priya Naidoo, 2 Nov 2026',
  'Who approves my leave?', 'Question and answer',
];

test.describe('AC-14: what a search finds', () => {
  test('answers, as drawn: the count, a card for each with its kind, text and who confirmed it, and HR below; no welcome line', async ({ d }) => {
    const { page, api } = d;
    api.desk.finds['annual leave'] = FOUND;
    await start(d);
    await search(page, 'annual leave');
    await says(page, ['Ask HR', '4 answers', ...SAID, 'Not what you need?', 'HR can answer you directly. We keep the words you typed.', ASK], 'the results');
    await expect(box(page)).toHaveValue('annual leave');
    await expect(box(page), 'no example here').toHaveAttribute('placeholder', LABEL);
    await tab(page, 'Ask HR');
    for (const [title, icon] of [[FOUND[0]!.title, 'circle-help'], [FOUND[1]!.title, 'notebook-pen'], [FOUND[2]!.title, 'external-link']] as const) {
      expect(await drawsIcon(words(page, title).locator('xpath=ancestor::*[.//*[local-name()="svg"]][1]'), icon), `${title}: ${icon}`).toBe(true);
    }
    await fits(page, 'results');
    await linkOf(page, 'Planning leave over December').click();
    await expect(page).toHaveURL('/ask-hr/answers/a1');
  });
  test('"1 answer" for one, and the count is of all of them when more were found than are sent', async ({ d }) => {
    const { page, api } = d;
    api.desk.finds['one'] = [FOUND[0]!];
    api.desk.finds['many'] = Array.from({ length: 130 }, (_x, i) => row(`m${i}`));
    await start(d);
    await search(page, 'one');
    await expect(words(page, '1 answer')).toBeVisible();
    await search(page, 'many');
    await expect(words(page, '130 answers')).toBeVisible();
  });
  test('nothing found, as drawn', async ({ d }) => {
    const { page } = d;
    await start(d);
    await search(page, 'letter for my bank');
    await says(page, ['Ask HR', 'No answers', NONE, 'Send it to HR. Your words are already filled in on the next page.', ASK], 'nothing found');
    await fits(page, 'nothing found');
  });
  test('the search fails: "Something went wrong", never "No answers"; the button to HR stays; "Try again" sends the same words again', async ({ d }) => {
    const { page, api } = d;
    api.desk.finds['payslip'] = [FOUND[0]!];
    await start(d);
    for (const what of ['error', 'offline'] as const) {
      api.clear();
      api.trouble('search', what, 2);
      await search(page, 'payslip');
      for (const again of [false, true]) {
        if (again) await press(page, 'Try again').click();
        await expect.poll(() => api.of('search').length).toBe(again ? 2 : 1);
        await says(page, ['Ask HR', WRONG, 'Try again', ASK], `the search fails (${what})`);
      }
      await expect(box(page)).toHaveValue('payslip');
      await press(page, 'Try again').click();
      await expect(words(page, '1 answer')).toBeVisible();
      await expect(words(page, WRONG)).toHaveCount(0);
      expect(api.of('search').map((c) => c.q)).toEqual(['payslip', 'payslip', 'payslip']);
      await page.goto(HOME);
    }
  });
  test('typing a question is one call, two seconds after the last key; two letters send nothing; Enter sends at once, from one letter', async ({ d }) => {
    const { page, api } = d;
    await start(d);
    await box(page).evaluate((e) => { e.addEventListener('input', () => { (window as any).lastKey = Date.now(); }); });
    await box(page).pressSequentially('sick note rules', { delay: 120 });
    const last = await page.evaluate(() => (window as any).lastKey as number);
    await expect.poll(() => api.of('search').length, { timeout: 8_000 }).toBe(1);
    const waited = api.of('search')[0]!.at - last;
    expect(waited, `sent ${waited} ms after the last key`).toBeGreaterThanOrEqual(1_900);
    expect(waited, `sent ${waited} ms after the last key`).toBeLessThan(4_500);
    await pause(page);
    expect(api.of('search').map((c) => c.q), 'one question, one call').toEqual(['sick note rules']);

    await box(page).press('Enter');
    await box(page).pressSequentially(' ');
    await pause(page);
    expect(api.of('search').length, 'the same words are not sent twice in a row').toBe(1);

    await box(page).fill('uk');
    await pause(page);
    expect(api.of('search').length, 'two letters wait for Enter').toBe(1);
    const at = Date.now();
    await search(page, 'x');
    await expect.poll(() => api.of('search').length).toBe(2);
    expect(api.of('search')[1]!.at - at, 'at once').toBeLessThan(1_500);
    await search(page, 'three');
    await expect.poll(() => api.of('search').length).toBe(3);
    await pause(page);
    expect(api.of('search').map((c) => c.q), 'Enter ends the wait: it does not send them again').toEqual(['sick note rules', 'x', 'three']);
  });
  test('while waiting the box is busy and says nothing; a slow answer to older words never replaces the newer one, or an older failure', async ({ d }) => {
    const { page, api } = d;
    api.desk.finds = { older: [row('o', { title: 'The older answer' })], newer: [row('n', { title: 'The newer answer' })] };
    await start(d);
    api.hold((s) => s.q === 'older' || s.q === 'broken');
    await search(page, 'older');
    await expect.poll(() => api.waiting()).toBe(1);
    await expect(main(page).locator('pp-search [aria-busy="true"]')).toHaveCount(1);
    const waiting = await lines(page);
    expect(waiting.filter((l) => /answer(s)?$|answer for this|wrong|Searching|Loading/i.test(l) && l !== ASK), 'no words while it waits').toEqual([]);
    api.trouble('search');
    await search(page, 'broken');
    await expect.poll(() => api.waiting()).toBe(2);
    await search(page, 'newer');
    await expect(words(page, 'The newer answer')).toBeVisible();
    api.letGo();
    await page.waitForTimeout(600);
    await says(page, ['Ask HR', '1 answer', 'The newer answer', 'Question and answer', 'Text of n', 'Confirmed by Lerato Mokoena, 4 Jan 2027', 'Not what you need?', 'HR can answer you directly. We keep the words you typed.', ASK], 'the newer answer stays');
    await expect(main(page).locator('[aria-busy="true"]')).toHaveCount(0);
  });
  test('clearing the box brings the home page back with no new call, and stops a search that was about to go', async ({ d }) => {
    const { page, api } = d;
    api.desk.finds['annual leave'] = FOUND;
    await start(d);
    await expect(words(page, 'Topics')).toBeVisible();
    await box(page).fill('something');
    await main(page).getByRole('button', { name: 'Clear search', exact: true }).click();
    await pause(page);
    expect(api.of('search'), 'cleared before it was sent').toEqual([]);
    await search(page, 'annual leave');
    await expect(words(page, '4 answers')).toBeVisible();
    await main(page).getByRole('button', { name: 'Clear search', exact: true }).click();
    await expect(words(page, WELCOME)).toBeVisible();
    await expect(words(page, 'Topics')).toBeVisible();
    await expect(words(page, '4 answers')).toHaveCount(0);
    await expect(words(page, FOUND[0]!.title)).toHaveCount(0);
    expect(api.calls.map((c) => c.name)).toEqual(['home', 'search']);
  });
  test('250 characters: the first 100 are searched and nothing fails; the box keeps every one; a picture sign on the hundredth place does no harm', async ({ d }) => {
    const { page, api } = d;
    const LONG = Array.from({ length: 60 }, (_x, i) => `word${i}`).join(' ').slice(0, 250);
    await start(d);
    await search(page, LONG);
    await expect(words(page, NONE)).toBeVisible();
    expect(api.of('search').map((c) => [c.q, c.status])).toEqual([[LONG.slice(0, 100).trim(), 200]]);
    await expect(box(page)).toHaveValue(LONG);
    await fits(page, 'a long question');
    api.clear();
    await search(page, `${'a'.repeat(99)}\u{1F912}${'b'.repeat(20)}`);
    await expect.poll(() => api.of('search').length).toBe(1);
    await expect(words(page, NONE)).toBeVisible();
    expect(api.of('search')[0]!.q, 'no half sign is sent').toMatch(/^a{99}(\u{1F912})?$/u);
  });
  test('a link opens the website itself in a new tab, which cannot tell where the person came from; only https addresses are links', async ({ d }) => {
    const { page, api } = d;
    const told: (string | undefined)[] = [];
    await page.context().route('https://made.example/**', (r) => { told.push(r.request().headers()['referer']); return r.fulfill({ contentType: 'text/html', body: '<!doctype html><title>The site</title>' }); });
    const BAD = ['http://made.example/plain', 'javascript:document.title="taken"', ' javascript:alert(1)', 'data:text/html,x', '//made.example/x', '/hr/people', 'httpsx://made.example', ''];
    const bad = BAD.map((url, i) => row(`b${i}`, { kind: 'link', title: `Planted ${i}`, url }));
    api.desk.finds['links'] = [FOUND[2]!, ...bad];
    api.desk.inTopic['pay'] = [FOUND[2]!, ...bad];
    api.desk.answers = [one('l1', { kind: 'link', title: 'Leave calculator', words: undefined, summary: 'One line.', url: 'https://made.example/leave?a=1' }), ...bad.map((b) => one(b.id, { kind: 'link', title: b.title, words: undefined, summary: 'One line.', url: b.url }))];
    const opens = async (where: string) => {
      const link = linkOf(page, 'Leave calculator').and(main(page).locator('[href^="https:"]'));
      await expect(link, where).toHaveAttribute('href', 'https://made.example/leave?a=1');
      const [site] = await Promise.all([page.context().waitForEvent('page'), link.click()]);
      await site.waitForLoadState();
      expect(await site.evaluate(() => [location.href, window.opener === null, document.referrer]), where).toEqual(['https://made.example/leave?a=1', true, '']);
      await site.close();
    };
    const noBad = async (where: string) => {
      const hrefs = await main(page).locator('a').evaluateAll((as) => as.map((a) => a.getAttribute('href') ?? ''));
      expect(hrefs.filter((h) => !/^(https:\/\/made\.example\/leave|\/ask-hr)/.test(h)), `${where}: no other link`).toEqual([]);
    };
    await start(d);
    await search(page, 'links');
    await opens('results');
    await expect(words(page, 'Planted 1'), 'the answer is still shown').toBeVisible();
    await noBad('results');
    await hop(page, '/ask-hr?topic=pay');
    await expect(h1(page)).toHaveText('Pay and payslips');
    await opens('a topic');
    await noBad('a topic');
    await hop(page, '/ask-hr/answers/l1');
    await expect(h1(page)).toHaveText('Leave calculator');
    await opens('the answer page');
    for (const b of bad.slice(0, 5)) {
      await hop(page, `/ask-hr/answers/${b.id}`);
      await expect(h1(page)).toHaveText(b.title);
      await noBad(`the answer page of ${b.url}`);
    }
    expect(told, 'the site is told nothing').toEqual([undefined, undefined, undefined]);
  });
});

test.describe('AC-14: one topic', () => {
  test('its name, its answers and HR below; typing searches everything; Back returns to it with no new call', async ({ d }) => {
    const { page, api } = d;
    api.desk.inTopic['leave'] = FOUND;
    api.desk.finds['payday'] = [row('p', { title: 'When is payday?' })];
    await start(d);
    await linkOf(page, 'Leave and sick days').click();
    await expect(page).toHaveURL('/ask-hr?topic=leave');
    await says(page, ['Leave and sick days', ...SAID, 'Not what you need?', 'HR can answer you directly.', ASK], 'the topic');
    await expect(h1(page)).toHaveText('Leave and sick days');
    await tab(page, 'Leave and sick days');
    await expect(main(page).getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'Ask HR', exact: true })).toHaveAttribute('href', HOME);
    await expect(box(page)).toHaveValue('');
    await fits(page, 'a topic');
    await search(page, 'payday');
    await expect(words(page, 'When is payday?')).toBeVisible();
    await expect(h1(page)).toHaveText('Ask HR');
    await tab(page, 'Ask HR');
    expect(api.of('search').map((c) => [c.q, c.topic])).toEqual([['payday', null]]);
    await page.goBack();
    await expect(h1(page)).toHaveText('Leave and sick days');
    await tab(page, 'Leave and sick days');
    await page.goBack();
    await expect(words(page, WELCOME)).toBeVisible();
    await tab(page, 'Ask HR');
    expect(api.calls.map((c) => c.name)).toEqual(['home', 'topic', 'search']);
  });
  test('no answers in it; a failed read; and a topic that no longer shows goes back to the home page', async ({ d }) => {
    const { page, api } = d;
    await start(d, '/ask-hr?topic=pay');
    await says(page, ['Pay and payslips', 'No answers', ASK], 'an empty topic');
    await fits(page, 'an empty topic');
    api.trouble('topic');
    await page.reload();
    await says(page, ['Ask HR', WRONG, 'Try again', ASK], 'the read fails');
    await expect(h1(page)).toHaveText('Ask HR');
    await press(page, 'Try again').click();
    await expect(h1(page)).toHaveText('Pay and payslips');
    for (const id of ['gone', 'private']) {
      await hop(page, `/ask-hr?topic=${id}`);
      await expect(page, id).toHaveURL(HOME);
      await expect(words(page, WELCOME), id).toBeVisible();
    }
  });
});

// ================================================================================================ AC-15

test.describe('AC-15: one answer', () => {
  test('the text in paragraphs, line breaks kept, page code and web addresses as typed; the breadcrumbs, the tab name and who confirmed it', async ({ d }) => {
    const { page, api } = d;
    const CODE = '<b>bold</b> <img src=x onerror="document.title=\'taken\'"> &amp; {{ 1 + 1 }}';
    api.desk.answers = [one('q1', { title: 'How many <i>days</i>?', words: `First line.\nSecond line.\n\nSee https://made.example/x\r\n\r\n${CODE}\n\n\n\nLast.` }), one('q2', { title: 'No topic', topic: null, confirmed_by_name: null }), one('f1', { kind: 'file', title: 'A form of a later card', words: undefined })];
    await start(d, '/ask-hr/answers/q1');
    await expect(h1(page)).toHaveText('How many <i>days</i>?');
    await tab(page, 'How many <i>days</i>?');
    const text = main(page).locator('p').filter({ hasNot: page.locator('*') });
    await expect.poll(async () => (await text.allInnerTexts()).map((t) => t.trim())).toEqual(expect.arrayContaining(['First line.\nSecond line.', 'See https://made.example/x', CODE, 'Last.']));
    const all = await lines(page);
    expect(all).toEqual(['How many <i>days</i>?', 'First line.', 'Second line.', 'See https://made.example/x', CODE, 'Last.', 'Confirmed by Lerato Mokoena in HR, 4 Jan 2027', 'Did this answer your question?', 'Yes', 'No, ask HR']);
    await expect(main(page).locator('a[href*="made.example"], b, i, img')).toHaveCount(0);
    const crumbs = main(page).locator('nav[aria-label="Breadcrumb"] a');
    expect(await crumbs.evaluateAll((as) => as.map((a) => [a.textContent!.trim(), a.getAttribute('href')]))).toEqual([['Ask HR', HOME], ['Leave and sick days', '/ask-hr?topic=leave']]);
    await fits(page, 'an answer');
    await crumbs.nth(1).click();
    await expect(h1(page)).toHaveText('Leave and sick days');
    await hop(page, '/ask-hr/answers/q2');
    await says(page, ['No topic', 'Words of q2', 'Did this answer your question?', 'Yes', 'No, ask HR'], 'no topic and no name');
    expect(await crumbs.evaluateAll((as) => as.map((a) => a.textContent!.trim())), 'no topic, no crumb for it').toEqual(['Ask HR']);
    await hop(page, '/ask-hr/answers/f1');
    await expect(h1(page), 'a kind this card does not know').toHaveText('A form of a later card');
  });
  test('a link opened by its address: its title, its one line, and the title again as the way to the website', async ({ d }) => {
    const { page, api } = d;
    api.desk.answers = [one('l1', { kind: 'link', title: 'Leave calculator', words: undefined, summary: 'Work out your days.', url: 'https://made.example/leave' })];
    await start(d, '/ask-hr/answers/l1');
    await says(page, ['Leave calculator', 'Work out your days.', 'Leave calculator', 'Checked by Lerato Mokoena, 4 Jan 2027', 'Did this answer your question?', 'Yes', 'No, ask HR'], 'a link');
    await expect(main(page).locator('a[href="https://made.example/leave"]')).toHaveCount(1);
  });
  test('"Yes": a double tap sends one, the button stays pressed and only the thank-you is added; when it fails it goes back and says so', async ({ d }) => {
    const { page, api } = d;
    api.desk.answers = [one('q1')];
    await start(d, '/ask-hr/answers/q1');
    const yes = main(page).getByRole('button', { name: 'Yes', exact: true });
    await expect(yes).toHaveAttribute('aria-pressed', 'false');
    const before = await lines(page);
    // Child lock nh-462.3 (NH-504): a 403 NO_RECORD now shows "We can't find your record. Ask your HR team." (nh-504-page); the other failures stay.
    for (const what of ['error', 'offline'] as const) {
      api.trouble('helped', what);
      await yes.click();
      await expect(words(page, WRONG), what).toBeVisible();
      await expect(yes, what).toHaveAttribute('aria-pressed', 'false');
      await fits(page, '"Yes" failed');
    }
    api.clear();
    api.hold((s) => s.name === 'helped');
    await yes.dblclick();
    await expect(yes).toHaveAttribute('aria-pressed', 'true');
    api.letGo();
    await expect.poll(() => api.of('helped').map((c) => [c.id, c.status])).toEqual([['q1', 200]]);
    await yes.click({ force: true });
    await page.waitForTimeout(400);
    await expect(yes).toHaveAttribute('aria-pressed', 'true');
    expect(api.of('helped').length, 'once').toBe(1);
    // Child lock nh-462.4 (NH-518): after a saved "Yes" the one new line is the thank-you (nh-518-page).
    expect(await lines(page), 'only the thank-you is new').toEqual([...before, 'Thanks for letting us know.']);
  });
  test('missing: heading "Ask HR", "No answers" and the button to HR; the page asks nothing more, so the four reasons look the same', async ({ d }) => {
    const { page, api } = d;
    await start(d, '/ask-hr/answers/gone');
    await says(page, ['Ask HR', 'No answers', ASK], 'missing');
    await expect(h1(page)).toHaveText('Ask HR');
    await tab(page, 'Ask HR');
    await expect(press(page, ASK)).toHaveAttribute('href', '/ask-hr/new');
    expect(api.calls.map((c) => c.name)).toEqual(['open']);
    await fits(page, 'missing');
  });
  test('any other failure: "Something went wrong" and "Try again"; one heading all the time, while loading too', async ({ d }) => {
    const { page, api } = d;
    api.desk.answers = [one('q1', { title: 'Found at last' })];
    await start(d);
    api.hold((s) => s.name === 'open');
    await hop(page, '/ask-hr/answers/q1');
    await expect.poll(() => api.waiting()).toBe(1);
    await expect(h1(page)).toHaveText('Ask HR');
    await tab(page, 'Ask HR');
    await expect(words(page, 'No answers')).toHaveCount(0);
    api.letGo();
    await expect(h1(page)).toHaveText('Found at last');
    // Child lock nh-462.3 (NH-504): a 403 NO_RECORD now shows "We can't find your record. Ask your HR team." (nh-504-page); the other failures stay.
    for (const what of ['error', 'offline'] as const) {
      api.trouble('open', what);
      await page.reload();
      await says(page, ['Ask HR', WRONG, 'Try again'], what);
      await expect(h1(page)).toHaveText('Ask HR');
      await tab(page, 'Ask HR');
      await press(page, 'Try again').click();
      await expect(h1(page)).toHaveText('Found at last');
    }
  });
  test('a title of 200 characters, and a long web address in the text, stay on the screen', async ({ d }) => {
    const long = 'Afwesigheidsverlofaansoekvorm '.repeat(7).slice(0, 199) + 's';
    const address = `https://made.example/${'Afwesigheidsverlof'.repeat(8)}`; // nowhere to break it
    d.api.desk.answers = [one('q1', { title: long, words: `Read ${address} first.`, topic: { id: 'leave', name: 'Leave, sick days, family days and every other kind of day' } })];
    d.api.desk.finds['long'] = [row('q1', { title: long, text: address.slice(0, 160) }), row('l1', { kind: 'link', title: long, text: address.slice(0, 160), url: address })];
    await start(d, '/ask-hr/answers/q1');
    await expect(h1(d.page)).toHaveText(long);
    await fits(d.page, 'a long title');
    await hop(d.page, HOME);
    await search(d.page, 'long');
    await expect(words(d.page, '2 answers')).toBeVisible();
    await fits(d.page, 'long titles in the results');
  });
});

test.describe('AC-14, AC-15: the day is the South African one', () => {
  test.use({ timezoneId: 'America/New_York' });
  test('on a phone set to New York: confirmed at half past midnight on 5 January says 5 Jan', async ({ d }) => {
    const at = '2027-01-04T22:30:00.000Z';
    d.api.desk.finds['day'] = [row('q1', { confirmed_at: at })];
    d.api.desk.answers = [one('q1', { confirmed_at: at })];
    await start(d);
    await search(d.page, 'day');
    await expect(words(d.page, 'Confirmed by Lerato Mokoena, 5 Jan 2027')).toBeVisible();
    await linkOf(d.page, 'Answer q1').click();
    await expect(words(d.page, 'Confirmed by Lerato Mokoena in HR, 5 Jan 2027')).toBeVisible();
  });
});

// ================================================================================================ AC-16

/** The typed words are nowhere a later person or a log could read them: the address, the tab name, cookies and the browser's two stores. */
async function nowhere(page: Page, secret: string, when: string): Promise<void> {
  const seen = await page.evaluate(() => JSON.stringify([location.href, document.title, document.cookie, Object.entries(localStorage), Object.entries(sessionStorage), document.referrer]));
  for (const form of [secret, encodeURIComponent(secret), secret.replaceAll(' ', '+')]) expect(decodeURIComponent(seen.replace(/%(?![0-9A-Fa-f]{2})/g, '%25')).toLowerCase().includes(form.toLowerCase()) || seen.includes(form), `${when}: "${form}" in ${page.url()}`).toBe(false);
}
const handed = (page: Page): Promise<unknown> => page.evaluate(() => (history.state as { helpDesk?: unknown } | null)?.helpDesk ?? null);

test.describe('AC-16: the words go with the person', () => {
  test('to the asking page: from nothing found, results, a topic, an answer, home and a missing answer, exactly what the next card reads', async ({ d }) => {
    const { page, api, w } = d;
    const LONG = `zebra ${Array.from({ length: 60 }, (_x, i) => `word${i}`).join(' ')}`.slice(0, 250);
    api.desk.finds['zebra crossing'] = [row('q1', { title: 'The zebra answer' })];
    api.desk.inTopic['pay'] = [row('q2', { title: 'The pay answer' })];
    api.desk.often = [{ id: 'q3', title: 'The often answer' }];
    api.desk.answers = [one('q1', { title: 'The zebra answer' }), one('q2', { title: 'The pay answer', topic: TOPICS[1]! }), one('q3', { title: 'The often answer', topic: null })];
    await start(d);
    const sub = w.cognito.subOf(P.employee.email);
    const goes = async (from: string, name: string, want: Record<string, unknown>) => {
      await press(page, name).click();
      await expect(page, from).toHaveURL('/ask-hr/new');
      expect(await handed(page), from).toEqual({ sub, words: '', topic_id: null, after_item: null, ...want });
      if (want['words']) await nowhere(page, String(want['words']).slice(0, 14), from);
      await page.goBack();
    };
    await goes('home', ASK, {});
    await search(page, LONG);
    await expect(words(page, NONE)).toBeVisible();
    await goes('nothing found, with 250 characters', ASK, { words: LONG });
    await expect(box(page), 'Back: every character is there').toHaveValue(LONG);
    await search(page, 'zebra crossing');
    await expect(words(page, 'The zebra answer')).toBeVisible();
    await goes('results', ASK, { words: 'zebra crossing' });
    api.trouble('search');
    await search(page, 'zebra broken');
    await expect(words(page, WRONG)).toBeVisible();
    await goes('a failed search', ASK, { words: 'zebra broken' });
    await search(page, 'zebra crossing');
    await linkOf(page, 'The zebra answer').click();
    await expect(h1(page)).toHaveText('The zebra answer');
    await goes('an answer that was searched for', 'No, ask HR', { words: 'zebra crossing', topic_id: 'leave', after_item: 'q1' });
    await hop(page, '/ask-hr?topic=pay');
    await expect(words(page, 'The pay answer')).toBeVisible();
    await goes('a topic', ASK, { topic_id: 'pay' });
    await linkOf(page, 'The pay answer').click();
    await expect(h1(page)).toHaveText('The pay answer');
    await goes('an answer from a topic', 'No, ask HR', { topic_id: 'pay', after_item: 'q2' });
    await hop(page, HOME);
    await linkOf(page, 'The often answer').click();
    await expect(h1(page)).toHaveText('The often answer');
    await goes('an answer with no topic', 'No, ask HR', { after_item: 'q3' });
    await hop(page, '/ask-hr/answers/gone');
    await expect(words(page, 'No answers')).toBeVisible();
    await goes('a missing answer', ASK, {});
  });
  test('Back from an answer brings the words and answers back with no new call; a reload asks once; Back from the results is the home page; the words are never in the address, tab or stores', async ({ d }) => {
    const { page, api } = d;
    api.desk.finds['panic attacks'] = [row('q1', { title: 'Someone to talk to' })];
    api.desk.answers = [one('q1', { title: 'Someone to talk to' })];
    await start(d);
    await expect(words(page, 'Topics')).toBeVisible();
    await search(page, 'panic attacks');
    await expect(words(page, '1 answer')).toBeVisible();
    await nowhere(page, 'panic', 'results');
    const back = async (when: string) => { await expect(words(page, 'Someone to talk to'), when).toBeVisible(); await expect(words(page, '1 answer'), when).toBeVisible(); await expect(box(page), when).toHaveValue('panic attacks'); };
    for (const n of [1, 2]) {
      await linkOf(page, 'Someone to talk to').click();
      await expect(words(page, 'Words of q1')).toBeVisible();
      await nowhere(page, 'panic', 'an answer');
      await page.goBack();
      await back(`Back, ${n}`);
      expect(api.of('open').length, 'an opened answer is asked for each time').toBe(n);
    }
    await pause(page);
    expect(api.of('search').length, 'no new call').toBe(1);
    await page.reload();
    await back('after a reload');
    await pause(page);
    expect(api.of('search').map((c) => c.q), 'one new call').toEqual(['panic attacks', 'panic attacks']);
    await nowhere(page, 'panic', 'a reload');
    await page.goBack();
    await expect(words(page, WELCOME)).toBeVisible();
    await expect(box(page)).toHaveValue('');
    await expect(words(page, '1 answer')).toHaveCount(0);
    await hop(page, '/ask-hr?view=answers');
    await expect(words(page, WELCOME), 'the results address with no words is the home page').toBeVisible();
    await expect(box(page)).toHaveValue('');
  });
  test('after five minutes it asks again; until then it does not', async ({ d }) => {
    const { page, api } = d;
    api.desk.finds['night shift'] = [row('q1', { title: 'Night work' })];
    api.desk.answers = [one('q1', { title: 'Night work' })];
    await start(d);
    await expect(words(page, 'Topics')).toBeVisible();
    await page.evaluate(() => { const real = Date.now.bind(Date); (window as any).ahead = 0; Date.now = () => real() + (window as any).ahead; });
    await search(page, 'night shift');
    await expect(words(page, '1 answer')).toBeVisible();
    const there = async (minutes: number) => {
      await linkOf(page, 'Night work').click();
      await expect(words(page, 'Words of q1')).toBeVisible();
      await page.evaluate((m) => { (window as any).ahead += m * 60_000; }, minutes);
      await page.goBack();
      await expect(words(page, '1 answer')).toBeVisible();
    };
    await there(4);
    expect(api.of('search').length, 'after four minutes').toBe(1);
    api.desk.finds['night shift'] = [row('q1', { title: 'Night work, changed by HR' })];
    await there(1.2);
    await expect(words(page, 'Night work, changed by HR'), 'after five').toBeVisible();
    expect(api.of('search').length).toBe(2);
    await page.goBack();
    await expect(words(page, 'Topics')).toBeVisible();
    expect(api.of('home').length, 'the home page too').toBe(2);
  });
  test('the next person to sign in on that tab, going back, never sees the words, the answers or the home page of the one before', async ({ d }) => {
    const { page, api } = d;
    const mine = emptyDesk();
    mine.welcome = 'Hello from the other office.';
    api.per.set(P.other.email, mine);
    api.desk.often = [{ id: 'q7', title: 'Only for the first one' }];
    api.desk.finds['harassed by themba'] = [row('q1', { title: 'Speaking up at work' })];
    api.desk.answers = [one('q1', { title: 'Speaking up at work' })];
    await start(d);
    await expect(words(page, 'Only for the first one')).toBeVisible();
    await search(page, 'harassed by themba');
    await linkOf(page, 'Speaking up at work').click();
    await expect(h1(page)).toHaveText('Speaking up at work');
    await press(page, 'No, ask HR').click();
    await expect(page).toHaveURL('/ask-hr/new');
    // One of the first person's searches is still on its way when they sign out.
    await page.goBack();
    await page.goBack();
    await expect(words(page, '1 answer')).toBeVisible();
    api.hold((s) => s.q === 'themba again');
    await search(page, 'themba again');
    await expect.poll(() => api.waiting()).toBe(1);
    await signOutInApp(page);
    await d.w.signIn.signInAs(await added(d.w, P.other));
    await expect(page).toHaveURL(P.other.lands);
    api.letGo(); // it comes in while the second one is there
    api.clear();
    const clean = async (when: string) => {
      await page.waitForTimeout(500);
      expect(await page.evaluate(() => [document.body.innerText, ...[...document.querySelectorAll('input, textarea')].map((e) => (e as HTMLInputElement).value)].join('\n')), when).not.toMatch(/themba|harassed|Speaking up|Only for the first/i);
    };
    await clean('signed in');
    let seenHere = 0;
    for (let i = 1; i <= 8; i++) {
      await page.goBack({ timeout: 5_000 }).catch(() => null);
      await clean(`${i} back, at ${page.url()}`);
      if (new URL(page.url()).pathname === HOME) { seenHere++; await expect(words(page, mine.welcome)).toBeVisible(); await expect(box(page)).toHaveValue(''); }
    }
    expect(seenHere, 'the history really holds the first person\'s pages').toBeGreaterThan(0);
    expect(api.calls.filter((c) => c.q !== null).map((c) => c.q), 'nothing the first one typed is sent for the second').toEqual([]);
    expect(api.of('home').every((c) => c.email === P.other.email)).toBe(true);
    expect(api.of('home').length, 'the second one gets their own').toBeGreaterThan(0);
  });
  test('an answer that comes in after the next person signed in is not kept for them: the same words are asked again and answered by their own company', async ({ d }) => {
    const { page, api } = d;
    api.per.set(P.other.email, emptyDesk());
    api.desk.finds['night shift'] = [row('q8', { title: 'Of the first company' })];
    await start(d);
    api.hold((s) => s.q === 'night shift');
    await search(page, 'night shift');
    await expect.poll(() => api.waiting()).toBe(1);
    await signOutInApp(page);
    await d.w.signIn.signInAs(await added(d.w, P.other));
    await expect(page).toHaveURL(P.other.lands);
    api.letGo();
    await page.waitForTimeout(500);
    api.clear();
    await hop(page, HOME);
    await search(page, 'night shift');
    await expect(words(page, NONE)).toBeVisible();
    expect(api.of('search').map((c) => [c.q, c.email])).toEqual([['night shift', P.other.email]]);
  });
});
async function added(w: World, p: Person): Promise<Person> { if (w.cognito.subOf(p.email) === undefined) w.cognito.addAccount(p); return p; }
