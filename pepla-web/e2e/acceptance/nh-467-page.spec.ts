import type { Locator, Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { ON_DEV, expect } from './support/fixtures';
import { openNav } from './support/mod-02/shell-snapshot';
import { inSight, sideways } from './support/nh-380-page/team';
import { OFF, P, enter, settled, signOutInApp, test as base, type Person, type World } from './support/nh-459/world';
import { AskFake, row as answerRow } from './support/nh-462/ask-fake';
import { MineFake, hrSaid, question } from './support/nh-465/mine-fake';
import { HelpTodayFake, NOTHING, replied, some, waitingRow } from './support/nh-467/today-fake';
import { watchErrors } from './support/rec-ui/harness';

/**
 * NH-467 (HD-10, amber): the pages, at 1280 and at 390: Today for HR and for an employee, the number in the menu, the drawers "Save this as a company
 * answer" and "Add a question for someone", and who added a question (AC-3, 4, 8, 9, 11, 14 and spec 6.3). No AWS and no AI: stand-ins in the browser
 * answer the calls as the spec fixes them. The words are those of the spec and no others. What these tests settle where the spec is silent is in
 * cards/nh-467.md (T-467.n). It is Wednesday 13 January 2027, half past midnight in South Africa and still Tuesday in London.
 */
type Set_ = { w: World; page: Page; today: HelpTodayFake; mine: MineFake; ask: AskFake };
const test = base.extend<{ d: Set_ }>({
  d: async ({ w, page, context }, use) => {
    if (ON_DEV) return use(null as unknown as Set_);
    const [today, mine, ask] = [new HelpTodayFake(), new MineFake(), new AskFake()];
    await ask.install(context);
    await mine.install(context, page);
    await today.install(context);
    w.desk.mode = 'open-200';
    const errors = watchErrors(page);
    await use({ w, page, today, mine, ask });
    today.letGo();
    expect(errors, 'nothing goes wrong in the page').toEqual([]);
  },
});
test.beforeEach(() => { test.skip(ON_DEV, 'Runs before merge, with the stand-in.'); });

const NOW = Date.parse('2027-01-12T22:30:00.000Z');
const WRONG = 'Something went wrong';
const main = (page: Page): Locator => page.locator('main');
const squeeze = (s: string | null): string => (s ?? '').replace(/\s+/g, ' ').trim();
/** Goes to an address inside the running app, as Back does, so what the app keeps in memory stays, and waits until the other page is there. */
async function hop(page: Page, path: string): Promise<void> {
  await page.evaluate((p) => {
    for (const h of document.querySelectorAll('main h1')) h.setAttribute('data-before', '');
    history.pushState(null, '', p); dispatchEvent(new PopStateEvent('popstate', { state: null }));
  }, path);
  await expect(page).toHaveURL(path);
  await expect(page.locator('main h1:not([data-before])').first(), `${path} opened`).toBeAttached();
}
/** Presses a link and waits until the other page is there. */
async function follow(page: Page, link: Locator, path: string, what?: string): Promise<void> {
  await page.evaluate(() => { for (const h of document.querySelectorAll('main h1')) h.setAttribute('data-before', ''); });
  await link.click();
  await expect(page, what).toHaveURL(path);
  await expect(page.locator('main h1:not([data-before])').first(), `${path} opened`).toBeAttached();
}
/** A page of HR's without anything of the help desk on it. */
const ELSEWHERE = '/hr/employees';
/** Signed in on the day of these tests; HR's Today is opened again on that day. */
async function start(d: Set_, who: Person, path = who.lands): Promise<void> {
  await enter(d.w, who);
  await d.page.clock.setFixedTime(NOW);
  if (who.lands === '/hr') await hop(d.page, ELSEWHERE);
  if (who.lands === '/hr' || path !== who.lands) await hop(d.page, path);
}
async function readable(page: Page, what: string): Promise<void> {
  for (const theme of ['light', 'dark']) {
    await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme);
    await page.evaluate(() => Promise.all(document.getAnimations().filter((x) => x.effect?.getTiming().iterations !== Infinity).map((x) => x.finished.catch(() => undefined))).then(() => undefined));
    const { violations } = await new AxeBuilder({ page }).include('main').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    expect.soft(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`), `${what}, ${theme}`).toEqual([]);
  }
  await page.evaluate(() => document.documentElement.removeAttribute('data-theme'));
}
/** Nothing is wider than the screen, and each of these can be read and pressed. */
async function fits(page: Page, what: string, ...these: Locator[]): Promise<void> {
  expect(await sideways(page), `${what}: nothing off the side`).toBeLessThanOrEqual(0);
  expect(await main(page).evaluate((m) => { const out: string[] = []; for (let e: Element | null = m; e; e = e.parentElement) if (e.scrollWidth > e.clientWidth + 1) out.push(`${e.tagName}: ${e.scrollWidth} in ${e.clientWidth}`); return out; }), `${what}: nothing scrolls sideways`).toEqual([]);
  for (const l of these) await inSight(page, l, `${what}: ${squeeze(await l.innerText().catch(() => '')).slice(0, 60)}`);
}

// ---------------------------------------------------------------- the menu
const entry = (page: Page): Locator => page.locator('pp-side-navigation a[href="/help-desk/questions"]');
/** What stands beside "Questions" and what is read out; null when nothing does. */
const beside = (page: Page): Promise<string | null> => entry(page).evaluate((a) => {
  const c = [...a.querySelectorAll('*')].find((e) => !e.children.length && e.closest('svg') === null && /\d/.test(e.textContent ?? ''));
  return c ? `${(c.textContent ?? '').trim()} | ${c.getAttribute('aria-label') ?? c.closest('[aria-label]')?.getAttribute('aria-label') ?? ''}` : null;
});
const count = (page: Page, want: string | null, when: string): Promise<void> => expect.poll(() => beside(page), { message: `the number beside "Questions", ${when}` }).toBe(want === null ? null : `${want} | ${want} waiting`);

// ---------------------------------------------------------------- HR's Today
/** The number's own box on Today: the smallest thing that holds the words and a number and is not the card with the list. */
const tile = (page: Page): Locator => main(page).locator('pp-stat').filter({ hasText: 'Questions waiting' });
const card = (page: Page): Locator => main(page).locator('pp-card').filter({ has: page.getByRole('heading', { name: 'Questions waiting', exact: true }) });
/** Each row as it reads: question, from, topic, reply by. */
const rows = (page: Page): Promise<string[][]> => card(page).locator('tbody tr').evaluateAll((trs) => trs.map((tr) => [...tr.querySelectorAll('td, th')].map((c) => (c.textContent ?? '').replace(/\s+/g, ' ').trim())));
const everyWhere = (page: Page): Locator => main(page).getByText('Questions waiting');
/** The rest of Today is there: the counts and the list of new employees. */
const restWorks = async (page: Page, when: string): Promise<void> => {
  await expect(main(page).getByRole('heading', { name: 'New employees', exact: true }), `${when}: the rest of Today`).toBeVisible();
  await expect(main(page).getByRole('heading', { level: 1 }), when).toHaveText(/^Welcome back, /);
};
const THREE = [
  waitingRow('w1', { title: 'My payslip is wrong', from: 'Mandla Dlamini', topic: 'Pay and payslips', reply_by: '2027-01-08', late_days: 2 }),
  waitingRow('w2', { title: 'Can I get a letter for my bank?', from: 'Zodwa Ngcobo', topic: null, reply_by: '2027-01-12', late_days: 1 }),
  waitingRow('w3', { title: 'When is the shop closed?', from: 'Ayesha Jacobs', topic: 'Leave and sick days', reply_by: '2027-01-13', late_days: 0 }),
];

test.describe('AC-8: Today for HR', () => {
  test('the number, how many are late, the three with the longest wait, and the way to each of them and to all', async ({ d }) => {
    const { page, today } = d;
    today.hr = { waiting: 7, late: 2, capped: false, questions: THREE };
    await start(d, P.hr);
    await expect(tile(page)).toHaveCount(1);
    await expect(tile(page)).toContainText(/Questions waiting\s*7\s*2 are late/);
    await expect(card(page)).toContainText('The longest wait is first');
    expect(await rows(page)).toEqual([
      ['My payslip is wrong', 'Mandla Dlamini', 'Pay and payslips', 'Late by 2 days'], ['Can I get a letter for my bank?', 'Zodwa Ngcobo', 'No topic', 'Late by 1 day'],
      ['When is the shop closed?', 'Ayesha Jacobs', 'Leave and sick days', 'Today'],
    ]);
    // Late is drawn as danger and today as a warning; the late line under the number is danger too.
    const look = (l: Locator) => l.evaluate((e) => getComputedStyle(e).color);
    const [late, late1, now] = await Promise.all(['Late by 2 days', 'Late by 1 day', 'Today'].map((t) => look(card(page).getByText(t, { exact: true }))));
    expect(late, 'both late ones look the same').toBe(late1);
    expect(now, 'today does not look like late').not.toBe(late);
    await restWorks(page, 'with questions waiting');
    await fits(page, 'Today', card(page).getByText('Late by 2 days'), card(page).getByRole('link', { name: 'See all 7' }));
    await readable(page, 'Today for HR');
    await follow(page, card(page).getByRole('link', { name: 'Can I get a letter for my bank?' }), '/help-desk/questions/w2');
    await hop(page, '/hr');
    await follow(page, card(page).getByRole('link', { name: 'See all 7' }), '/help-desk/questions');
    await hop(page, '/hr');
    await follow(page, tile(page).getByRole('link'), '/help-desk/questions', 'the number leads to all of them');
  });

  test('it stands after what is there for a Recruiter and before "Change requests"', async ({ d }) => {
    const { page, today } = d;
    today.hr = { waiting: 7, late: 2, capped: false, questions: THREE };
    await start(d, P.hr);
    await expect(card(page)).toBeVisible();
    const order = await main(page).evaluate((m) => {
      const at = (s: string) => { const e = m.querySelector(s); return e ? [...m.querySelectorAll('*')].indexOf(e) : -1; };
      const mine = [...m.querySelectorAll('*')].findIndex((e) => !e.children.length && (e.textContent ?? '').trim() === 'Questions waiting');
      return { mine, requests: at('app-today-requests'), setUp: at('app-set-up-today') };
    });
    expect(order.requests, 'Change requests has its place on Today').toBeGreaterThan(-1);
    expect(order.mine, 'before "Change requests"').toBeLessThan(order.requests);
    expect(order.mine, 'after the page heading').toBeGreaterThan(order.setUp);
  });

  test('one late says "1 is late", none late says nothing; a date to come is a date; nothing waiting is a 0 without a card; more than 2,000 is "2,000+"', async ({ d }) => {
    const { page, today } = d;
    const again = async (hr: typeof today.hr) => { today.hr = hr; await page.clock.setFixedTime(NOW + 120_000 * ++turn); await hop(page, ELSEWHERE); await hop(page, '/hr'); };
    let turn = 0;
    today.hr = { waiting: 1, late: 1, capped: false, questions: [THREE[1]!] };
    await start(d, P.hr);
    await expect(tile(page)).toContainText(/Questions waiting\s*1\s*1 is late/);
    await expect(card(page).getByRole('link', { name: 'See all 1' })).toBeVisible();
    await again(some(1, { questions: [waitingRow('w9', { reply_by: '2027-01-14' })] }));
    await expect.poll(() => rows(page)).toEqual([['Question w9', 'Zodwa Ngcobo', 'Pay and payslips', 'Thu 14 Jan']]);
    await expect(main(page)).not.toContainText(/late/i);
    await again(NOTHING);
    await expect(tile(page)).toContainText(/Questions waiting\s*0/);
    await expect(card(page), 'no empty card').toHaveCount(0);
    await expect(main(page).getByText(/See all/)).toHaveCount(0);
    await again({ waiting: 2000, late: 0, capped: true, questions: THREE });
    await expect(tile(page)).toContainText('2,000+');
    await expect(card(page).getByRole('link', { name: 'See all 2,000+' })).toBeVisible();
    // Half past midnight in South Africa, still the 13th in universal time: what is due on the 14th is due today.
    today.hr = some(1, { questions: [waitingRow('w9', { reply_by: '2027-01-14' })] });
    await page.clock.setFixedTime(Date.parse('2027-01-13T22:30:00Z'));
    await hop(page, ELSEWHERE);
    await hop(page, '/hr');
    await expect.poll(() => rows(page).then((r) => r.map((c) => c[3]))).toEqual(['Today']);
  });

  test('while it loads there is no 0; a failure says so, "Try again" reads it again, and the rest of Today works all the time', async ({ d }) => {
    const { page, today } = d;
    today.hr = { waiting: 7, late: 2, capped: false, questions: THREE };
    today.trouble.hr = 'error';
    await start(d, P.hr);
    const wrong = main(page).getByText(WRONG, { exact: true });
    await expect(wrong).toBeVisible();
    await expect(tile(page), 'no number that is not true').toHaveCount(0);
    await restWorks(page, 'after a failure');
    await count(page, null, 'after a failure');
    today.trouble.hr = 'offline';
    await main(page).getByRole('button', { name: 'Try again', exact: true }).click();
    await expect.poll(() => today.of('hr').length).toBeGreaterThan(1);
    await expect(wrong).toBeVisible();
    today.trouble.hr = null;
    today.hold('hr');
    await main(page).getByRole('button', { name: 'Try again', exact: true }).click();
    await expect.poll(() => today.waiting()).toBe(1);
    await expect(wrong, 'it is asking again').toHaveCount(0);
    await expect(tile(page).filter({ hasText: /\d/ }), 'no number yet').toHaveCount(0);
    await restWorks(page, 'while it loads');
    today.letGo();
    await expect(tile(page)).toContainText('7');
    await expect(card(page)).toBeVisible();
    await count(page, '7', 'after the second try');
  });

  test('refused: nothing of it on Today; the help desk switched off: nothing, and no call', async ({ d }) => {
    const { page, today } = d;
    today.hr = { waiting: 7, late: 2, capped: false, questions: THREE };
    today.trouble.hr = 'refused';
    await start(d, P.hr);
    await expect.poll(() => today.of('hr').length).toBeGreaterThan(0);
    await settled(page);
    await expect(everyWhere(page)).toHaveCount(0);
    await expect(main(page).getByText(WRONG)).toHaveCount(0);
    await restWorks(page, 'refused');
    await signOutInApp(page);
    today.trouble.hr = null;
    today.calls.length = 0;
    d.w.modules.answers.A = [...OFF];
    await enter(d.w, P.hrAdmin);
    await settled(page);
    await restWorks(page, 'switched off');
    await expect(everyWhere(page)).toHaveCount(0);
    expect(today.of('hr'), 'the help desk is off: nobody asks').toEqual([]);
  });
});

test.describe('AC-9: the number in the menu', () => {
  for (const [who, say] of [[P.hr, 'HR'], [P.employee, 'an employee who answers'], [P.manager, 'a manager who answers'], [P.admin, 'an Administrator who answers']] as const) {
    test(`${say}: the number stands beside "Questions" and is read out`, async ({ d }) => {
      const { page, today } = d;
      d.w.desk.mode = { answers: true };
      today.hr = some(3);
      await start(d, who);
      await count(page, '3', 'three wait');
      await openNav(page);
      await expect(entry(page)).toBeVisible();
      await expect(entry(page).getByText('3', { exact: true })).toBeVisible();
      await expect(page.locator('pp-side-navigation').getByLabel('3 waiting', { exact: true })).toHaveCount(1);
    });
  }

  test('nothing at 0, "2,000+" at the end of the count, nothing after a failure or a refusal', async ({ d }) => {
    const { page, today } = d;
    let turn = 0;
    const again = async () => { await page.clock.setFixedTime(NOW + 120_000 * ++turn); const n = today.of('hr').length; await hop(page, ELSEWHERE); await hop(page, '/hr'); await expect.poll(() => today.of('hr').length).toBeGreaterThan(n); };
    today.hr = some(12);
    await start(d, P.hr);
    await count(page, '12', 'twelve wait');
    today.hr = NOTHING;
    await again();
    await count(page, null, 'nobody waits');
    today.hr = some(2000, { capped: true });
    await again();
    await count(page, '2,000+', 'at the end of the count');
    today.trouble.hr = 'error';
    await again();
    await count(page, null, 'after a failure, never an old number');
    today.trouble.hr = null;
    today.hr = some(4);
    await again();
    await count(page, '4', 'it works again');
    today.trouble.hr = 'refused';
    await again();
    await count(page, null, 'refused');
  });

  test('ten pages in a minute are one call; after a minute only Today and Questions ask again; nothing asks by itself', async ({ d }) => {
    const { page, today } = d;
    today.hr = some(5);
    await start(d, P.hr);
    await count(page, '5', 'at first');
    await settled(page);
    const at = NOW + 600_000;
    await page.clock.setFixedTime(at);
    await hop(page, '/hr/employees');
    await hop(page, '/hr');
    await expect.poll(() => today.of('hr').length).toBeGreaterThan(1);
    await settled(page);
    today.calls.length = 0;
    today.hr = some(6);
    await page.clock.setFixedTime(at + 50_000);
    for (const path of ['/help-desk/questions', '/hr', '/help-desk/answers', '/hr', '/help-desk/questions', '/ask-hr', '/hr', '/help-desk/questions', '/help-desk/answers', '/hr']) { await hop(page, path); await page.waitForTimeout(60); }
    await settled(page);
    expect(today.of('hr').length, 'ten pages inside the minute').toBe(0);
    await count(page, '5', 'still the answer of this minute');
    await hop(page, '/help-desk/answers');
    await page.clock.setFixedTime(at + 70_000);
    await hop(page, '/hr/employees');
    await settled(page);
    expect(today.of('hr').length, 'another page does not ask, however old the answer').toBe(0);
    await hop(page, '/help-desk/questions');
    await count(page, '6', 'Questions opened after a minute');
    expect(today.of('hr').length).toBe(1);
    today.hr = some(8);
    await page.clock.setFixedTime(at + 140_000);
    await hop(page, '/hr');
    await count(page, '8', 'Today opened after a minute');
    await expect(tile(page), 'the same answer on Today').toContainText('8');
    expect(today.of('hr').length, 'one call for the menu and Today together').toBe(2);
  });

  test('no timer: hours on one page make no call', async ({ d }) => {
    const { page, today } = d;
    await page.clock.install({ time: NOW });
    today.hr = some(5);
    await enter(d.w, P.hr);
    await count(page, '5', 'at first');
    await settled(page);
    const n = today.of('hr').length;
    expect(n, 'signing in on Today is one call').toBe(1);
    await page.clock.fastForward('30:00');
    await page.clock.fastForward('10:00');
    await settled(page);
    expect(today.of('hr').length).toBe(n);
  });

  test('somebody else signs in: the first person\'s number is never seen, not from memory and not from a late answer', async ({ d }) => {
    const { page, today } = d;
    today.hrPer.set(P.hr.email, some(41)).set(P.hrAdmin.email, some(3));
    await start(d, P.hr);
    await count(page, '41', 'the first person');
    today.hold('hr');
    await page.clock.setFixedTime(NOW + 300_000);
    await hop(page, ELSEWHERE);
    await hop(page, '/hr');
    await expect.poll(() => today.waiting()).toBe(1);
    // Everything the menu and Today ever show from now on.
    await signOutInApp(page);
    await page.evaluate(() => {
      const w = window as unknown as { seen: string[] };
      w.seen = [];
      new MutationObserver(() => { for (const e of document.querySelectorAll('pp-side-navigation, main')) if (/\b41\b/.test(e.textContent ?? '')) w.seen.push('41'); }).observe(document.body, { childList: true, subtree: true, characterData: true });
    });
    const n = today.of('hr', P.hrAdmin.email).length;
    if (d.w.cognito.subOf(P.hrAdmin.email) === undefined) d.w.cognito.addAccount(P.hrAdmin);
    await d.w.signIn.signInAs(P.hrAdmin);
    await expect(page).toHaveURL(/\/hr/);
    await expect.poll(() => today.of('hr', P.hrAdmin.email).length).toBeGreaterThan(n);
    await count(page, null, 'while the second person\'s answer is on its way');
    today.letLastGo();
    await count(page, '3', 'the second person');
    today.letGo();
    await settled(page);
    await count(page, '3', 'after the first person\'s late answer');
    expect(await page.evaluate(() => (window as unknown as { seen?: string[] }).seen ?? 'the page was loaded again'), 'the first person\'s number').toEqual([]);
  });

  test('people without "Questions" in their menu never cause the call', async ({ d }) => {
    const { page, today } = d;
    today.hr = some(5);
    await start(d, P.hr);
    await count(page, '5', 'HR has the entry');
    const asked = today.of('hr').length;
    await page.clock.setFixedTime(Date.now());
    await signOutInApp(page);
    for (const who of [P.employee, P.manager, P.admin]) {
      await start(d, who);
      await settled(page);
      await expect(entry(page), who.label).toHaveCount(0);
      expect(today.of('hr').length, `${who.label}: no call`).toBe(asked);
      await page.clock.setFixedTime(Date.now());
      await signOutInApp(page);
    }
  });
});

// ---------------------------------------------------------------- an employee's Today
const LONG = 'You can fetch your letter at the office from Friday. Bring your ID book, and ask for it at the front…';
const replyCard = (page: Page, title: string): Locator => main(page).locator('pp-card').filter({ hasText: title });
const searchBox = (page: Page): Locator => main(page).getByRole('searchbox', { name: 'What do you need help with?' }).or(main(page).getByRole('textbox', { name: 'What do you need help with?' }));
const nothing = async (page: Page, when: string): Promise<void> => {
  for (const words of ['HR replied', 'HR has a question for you', 'Read the reply', 'Read the question', 'What do you need help with?']) await expect(main(page).getByText(words, { exact: true }), `${when}: "${words}"`).toHaveCount(0);
};

test.describe('AC-11: Today for an employee', () => {
  test('a card for HR\'s reply and one for HR\'s question, newest first, each with its words and a way to that question', async ({ d }) => {
    const { page, today } = d;
    today.replied = [replied('q1', { title: 'I need a letter for my bank.', words: LONG }), replied('q2', { title: 'My leave days', kind: 'ask', words: 'Which days do you mean?' }), replied('q3')];
    await start(d, P.employee);
    await expect(main(page).getByRole('heading', { level: 1 })).toHaveText('Welcome, Zodwa');
    const [one, two] = [replyCard(page, 'I need a letter for my bank.'), replyCard(page, 'My leave days')];
    await expect(one.getByRole('heading', { name: 'HR replied', exact: true })).toBeVisible();
    await expect(one).toContainText(LONG);
    await expect(two.getByRole('heading', { name: 'HR has a question for you', exact: true })).toBeVisible();
    await expect(two).toContainText('Which days do you mean?');
    await expect(two).not.toContainText('HR replied');
    await expect(main(page).getByRole('link', { name: 'Read the reply' })).toHaveCount(2);
    await expect(main(page).getByRole('link', { name: 'Read the question' })).toHaveCount(1);
    const all = squeeze(await main(page).innerText());
    const at = ['Welcome, Zodwa', 'I need a letter for my bank.', 'My leave days', 'Title of q3', 'What do you need help with?', 'Consent'].map((x) => all.indexOf(x));
    expect(at, `in this order, above the page's other cards: ${all}`).toEqual([...at].sort((a, b) => a - b));
    expect(at).not.toContain(-1);
    await fits(page, 'Today', one.getByRole('link', { name: 'Read the reply' }), two.getByRole('link', { name: 'Read the question' }), searchBox(page));
    const tall = (await one.getByRole('link', { name: 'Read the reply' }).boundingBox())!.height;
    expect(tall, 'a large button').toBeGreaterThanOrEqual(44);
    await readable(page, 'Today for an employee');
    await follow(page, one.getByRole('link', { name: 'Read the reply' }), '/ask-hr/questions/q1');
    await hop(page, '/start');
    await follow(page, two.getByRole('link', { name: 'Read the question' }), '/ask-hr/questions/q2');
  });

  test('coming back reads again: read, the card stays; written back, it is gone', async ({ d }) => {
    const { page, today } = d;
    today.replied = [replied('q1', { title: 'My payslip' })];
    await start(d, P.employee);
    await expect(replyCard(page, 'My payslip')).toBeVisible();
    // On a shared phone nothing of it may stay behind.
    const stores = await page.evaluate(() => JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage), document.cookie, history.state]));
    expect(stores, 'the reply is kept in no store of the browser').not.toContain('My payslip');
    await follow(page, main(page).getByRole('link', { name: 'Read the reply' }), '/ask-hr/questions/q1');
    await hop(page, '/start');
    await expect(replyCard(page, 'My payslip'), 'reading it does not take it away').toBeVisible();
    today.replied = [];
    await hop(page, '/ask-hr/questions');
    await hop(page, '/start');
    await expect(searchBox(page)).toBeVisible();
    await expect(replyCard(page, 'My payslip')).toHaveCount(0);
  });

  test('the search: "Try: payslip", the words go to the answers and are never in the address; with nothing typed it opens Ask HR', async ({ d }) => {
    const { page, ask } = d;
    const secret = 'my payslip & 50% of it?';
    ask.desk.finds[secret] = [answerRow('a1', { title: 'Where do I find my payslip?' })];
    const been: string[] = [];
    page.on('request', (r) => { if (r.isNavigationRequest()) been.push(r.url()); });
    page.on('framenavigated', (f) => been.push(f.url()));
    await start(d, P.employee);
    await expect(main(page).getByRole('heading', { name: 'Ask HR', exact: true })).toBeVisible();
    await expect(searchBox(page)).toHaveAttribute('placeholder', 'Try: payslip');
    await searchBox(page).fill(secret);
    await searchBox(page).press('Enter');
    await expect(page).toHaveURL('/ask-hr?view=answers');
    await expect(main(page).getByText('Where do I find my payslip?')).toBeVisible();
    await expect(searchBox(page)).toHaveValue(secret);
    const seen = [...been, await page.title(), await page.evaluate(() => JSON.stringify([location.href, Object.entries(localStorage), Object.entries(sessionStorage), document.cookie]))].map((x) => decodeURIComponent(x.replace(/%(?![0-9A-Fa-f]{2})/g, '%25').replaceAll('+', ' '))).join('\n');
    expect(seen.includes('payslip'), 'the words are in no address, tab name or store').toBe(false);
    await hop(page, '/start');
    await searchBox(page).fill('   ');
    await searchBox(page).press('Enter');
    await expect(page).toHaveURL('/ask-hr');
    await expect(main(page).getByRole('heading', { level: 1 })).toHaveText('Ask HR');
  });

  test('there whatever the rest of the page does: loading, consent not given, given with documents owed, refused, offline', async ({ d, me }) => {
    const { page, today } = d;
    today.replied = [replied('q1', { title: 'My payslip' })];
    const there = async (when: string) => { await expect(replyCard(page, 'My payslip').getByRole('link', { name: 'Read the reply' }), when).toBeVisible(); await expect(searchBox(page), when).toBeVisible(); };
    await start(d, P.employee);
    await expect(main(page).getByRole('button', { name: 'Accept and continue' })).toBeVisible();
    await there('consent not given');
    await main(page).getByRole('checkbox').check();
    await main(page).getByRole('button', { name: 'Accept and continue' }).click();
    await expect(main(page).getByText(/^You agreed to the privacy notice/)).toBeVisible();
    await there('documents owed');
    me!.holdGets = true;
    await page.reload();
    await expect(main(page).getByRole('heading', { level: 1 })).toBeVisible();
    await there('the rest is loading');
    me!.release();
    await settled(page);
    me!.nextGets.push({ status: 403, body: { error: 'This page is for new employees' } });
    await page.reload();
    await expect(main(page).getByText('This page is for new employees')).toBeVisible();
    await there('the rest is refused');
    me!.nextGets.push('offline', 'offline');
    await page.reload();
    await expect(main(page).getByRole('button', { name: 'Try again' })).toBeVisible();
    await there('the rest is offline');
  });

  test('a failure leaves the search and the page as they are, without a word about it; closed to staff: nothing, and nothing is asked', async ({ d }) => {
    const { page, today } = d;
    today.replied = [replied('q1')];
    for (const t of ['error', 'offline', 'refused'] as const) {
      today.trouble.replied = t;
      const n = today.of('replied').length;
      if (t === 'error') await start(d, P.employee); else { await hop(page, '/ask-hr'); await hop(page, '/start'); }
      await expect.poll(() => today.of('replied').length).toBeGreaterThan(n);
      await settled(page);
      await expect(searchBox(page), t).toBeVisible();
      await expect(main(page).getByText('HR replied'), t).toHaveCount(0);
      await expect(main(page).getByText(WRONG), t).toHaveCount(0);
      await expect(main(page).getByRole('button', { name: 'Accept and continue' }), `${t}: the rest of the page`).toBeVisible();
    }
    today.trouble.replied = null;
    today.calls.length = 0;
    await signOutInApp(page);
    d.w.desk.mode = 'NOT_OPEN';
    await enter(d.w, P.other);
    await settled(page);
    await expect(main(page).getByRole('button', { name: 'Accept and continue' })).toBeVisible();
    await nothing(page, 'closed to staff');
    expect(today.of('replied'), 'closed to staff: nothing is asked').toEqual([]);
  });

  test('the next person never sees the first person\'s replies, not even from a late answer', async ({ d }) => {
    const { page, today } = d;
    today.repliedPer.set(P.employee.email, [replied('q1', { title: 'Private to Zodwa' })]).set(P.other.email, [replied('q2', { title: 'For Ayesha' })]);
    today.hold('replied');
    await start(d, P.employee);
    await expect.poll(() => today.waiting()).toBeGreaterThan(0);
    await signOutInApp(page);
    today.stopHolding();
    await d.w.cognito.addAccount(P.other);
    await d.w.signIn.signInAs(P.other);
    await expect(replyCard(page, 'For Ayesha')).toBeVisible();
    today.letGo();
    await settled(page);
    await expect(main(page).getByText('Private to Zodwa')).toHaveCount(0);
    await expect(replyCard(page, 'For Ayesha')).toBeVisible();
  });
});

test.describe('Spec 6.3: a question HR added, on the employee\'s page', () => {
  test('"Added by" stands under it, "Added by HR" without a name, and nothing on an ordinary question; a question back says "HR asked"', async ({ d }) => {
    const { page, mine } = d;
    const back = { ...hrSaid('Which month do you mean?', '2027-01-12T09:00:00.000Z', 'hr2'), kind: 'ask' };
    mine.desk.questions = [
      question('q1', { state: 'EMPLOYEE', hr_last: 'ask', added_by: 'Nandi Buthelezi', messages: [{ id: 'm1', side: 'asker', name: 'Zodwa Ngcobo', at: '2027-01-11T07:14:00.000Z', words: 'He asks about a payslip.' }, back] } as never),
      question('q2', { added_by: null } as never),
      question('q3', { state: 'EMPLOYEE', hr_last: 'reply', messages: [{ id: 'm1', side: 'asker', name: 'Zodwa Ngcobo', at: '2027-01-11T07:14:00.000Z', words: 'Mine.' }, hrSaid('Here it is.')] }),
    ];
    await start(d, P.employee, '/ask-hr/questions/q1');
    await expect(main(page).getByText('Added by Nandi Buthelezi', { exact: true })).toBeVisible();
    const text = squeeze(await main(page).innerText());
    expect(text, 'HR asked').toMatch(/HR asked|Lerato Mokoena asked/i);
    expect(text, 'not "HR replied"').not.toMatch(/replied/i);
    await fits(page, 'the question', main(page).getByText('Added by Nandi Buthelezi'));
    await hop(page, '/ask-hr/questions');
    await hop(page, '/ask-hr/questions/q2');
    await expect(main(page).getByText('Added by HR', { exact: true })).toBeVisible();
    await hop(page, '/ask-hr/questions');
    await hop(page, '/ask-hr/questions/q3');
    await expect(main(page).getByText('Here it is.')).toBeVisible();
    await expect(main(page).getByText(/Added by/)).toHaveCount(0);
    expect(squeeze(await main(page).innerText())).toMatch(/replied/i);
  });
});
