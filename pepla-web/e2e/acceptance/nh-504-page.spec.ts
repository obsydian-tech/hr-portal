import type { Locator, Page, Request, Route } from '@playwright/test';
import { ON_DEV, expect } from './support/fixtures';
import { inSight, sideways } from './support/nh-380-page/team';
import { COMPANY, P, enter, test as base, type Person, type World } from './support/nh-459/world';
import { AskFake, one as answer, row } from './support/nh-462/ask-fake';
import { MineFake, change, hrSaid, question } from './support/nh-465/mine-fake';
import { watchErrors } from './support/rec-ui/harness';

/**
 * NH-504 (green): the six Ask HR pages tell a person with no employee record why they do not work. Spec: onboarding-cards/specs/NH-504.md.
 * Only a 403 whose body is exactly { "error": "NO_RECORD" } shows W-1; every other failure stays as it is today. At 1280 and at 390.
 * No AWS and no AI: the stand-ins of NH-462 and NH-465 answer the calls in the browser, and `Over` below answers the calls a test bends.
 * W-1 is the app's own line (D-504.1). Every person, company and word is invented.
 */
const W1 = "We can't find your record. Ask your HR team.";
const WRONG = 'Something went wrong';
const AGAIN = 'Try again';
const NOT_SENT = 'This could not be sent. Your changes are still here. Try again.';

// ---------------------------------------------------------------- the calls a test can bend
type Name = 'home' | 'search' | 'topic' | 'open' | 'helped' | 'form' | 'send' | 'list' | 'one' | 'reply' | 'outcome' | 'private' | 'changes';
/** [status, body]; a body of undefined is an empty answer. */
type Answer = [number, unknown] | 'offline';
const NO_RECORD: Answer = [403, { error: 'NO_RECORD' }];
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'GET, POST, OPTIONS' };
function nameOf(r: Request): Name | null {
  const u = new URL(r.url());
  const post = r.method() === 'POST';
  if (/\/v1\/me\/requests\/?$/.test(u.pathname)) return post ? null : 'changes';
  const m = /\/v1\/help-desk\/(.+?)\/?$/.exec(u.pathname);
  if (!m) return null;
  const p = m[1]!;
  if (p === 'home') return 'home';
  if (p === 'search') return u.searchParams.has('topic') ? 'topic' : 'search';
  if (/^items\/[^/]+\/helped$/.test(p)) return post ? 'helped' : null;
  if (/^items\/[^/]+$/.test(p)) return 'open';
  if (p === 'ask-form') return 'form';
  if (p === 'private-contacts') return 'private';
  if (p === 'questions') return post ? 'send' : 'list';
  if (/^questions\/[^/]+\/reply$/.test(p)) return 'reply';
  if (/^questions\/[^/]+\/outcome$/.test(p)) return 'outcome';
  if (/^questions\/[^/]+$/.test(p)) return post ? null : 'one';
  return null;
}
/** Counts every call of the six pages by name. A bent call is answered here; any other goes on to the stand-ins. A held call waits for open(). */
class Over {
  readonly seen: Name[] = [];
  private readonly answers = new Map<Name, Answer>();
  private readonly gates = new Map<Name, { waiting: (() => void)[]; shut: boolean }>();
  set(name: Name, a: Answer | null): void { if (a) this.answers.set(name, a); else this.answers.delete(name); }
  count(name: Name): number { return this.seen.filter((n) => n === name).length; }
  hold(name: Name): void { this.gates.set(name, { waiting: [], shut: true }); }
  waiting(name: Name): number { return this.gates.get(name)?.waiting.length ?? 0; }
  open(name: Name): void { const g = this.gates.get(name); if (!g) return; g.shut = false; for (const go of g.waiting.splice(0)) go(); }
  clear(): void { this.seen.length = 0; }
  async install(page: Page): Promise<void> {
    await page.route((u) => /\/v1\/(help-desk\/|me\/requests\/?$)/.test(u.pathname), (r) => this.take(r));
  }
  private async take(route: Route): Promise<void> {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const name = nameOf(req);
    if (!name) return route.fallback();
    this.seen.push(name);
    const a = this.answers.get(name);
    const g = this.gates.get(name);
    if (g?.shut) await new Promise<void>((go) => g.waiting.push(go));
    if (!a) return route.fallback();
    if (a === 'offline') return route.abort('internetdisconnected').catch(() => undefined);
    const [status, body] = a;
    await route.fulfill({ status, headers: { ...CORS, 'cache-control': 'no-store', 'content-type': 'application/json' }, body: body === undefined ? '' : JSON.stringify(body) }).catch(() => undefined);
  }
}

// ---------------------------------------------------------------- the set-up
type Set_ = { w: World; page: Page; ask: AskFake; mine: MineFake; over: Over };
const test = base.extend<{ d: Set_ }>({
  d: async ({ w, page, context }, use) => {
    if (ON_DEV) return use(null as unknown as Set_);
    const ask = new AskFake();
    const mine = new MineFake();
    const over = new Over();
    await ask.install(context);
    await mine.install(context, page);
    await over.install(page); // after the stand-ins: its answers come first
    w.desk.mode = 'open-200';
    ask.desk.answers = [answer('q1', { title: 'Night shift pay' })];
    ask.desk.finds['shift'] = [row('q1', { title: 'Night shift pay' })];
    mine.desk.questions = [question('q1', { title: 'A letter for my bank' })];
    mine.desk.private.people = [{ name: 'Lerato Mokoena', job_title: 'HR manager', phone: null, email: 'lerato@sunbird-bakery.co.za', in_hr: true }];
    const errors = watchErrors(page);
    await use({ w, page, ask, mine, over });
    for (const n of ['home', 'search', 'topic', 'open', 'helped', 'form', 'send', 'list', 'one', 'reply', 'outcome', 'private', 'changes'] as Name[]) over.open(n);
    mine.letGo();
    expect(errors, 'nothing goes wrong in the page').toEqual([]);
  },
});
test.beforeEach(() => { test.skip(ON_DEV, 'Runs before merge, with the stand-ins.'); });

/** An Administrator who is also an employee (spec section 1). */
const ADMIN_EMPLOYEE: Person = { label: 'Administrator and employee', givenName: 'Sizwe', familyName: 'Dube', groups: ['admin', 'employee'], password: 'winter-protea-2026', lands: '/admin/ask-batsi', email: 'sizwe.dube@sunbird-bakery.co.za' };
/** Without a record the server answers every employee call, the help desk's own "today" too, with NO_RECORD. HR and these Administrators may still open the pages. */
async function start(d: Set_, who: Person, record = false): Promise<void> {
  if (!record) d.w.desk.per.set(who.email, 'NO_RECORD');
  await enter(d.w, who);
}

const main = (page: Page): Locator => page.locator('main');
const h1 = (page: Page): Locator => page.locator('main h1');
const words = (page: Page, text: string): Locator => main(page).getByText(text, { exact: true });
const press = (page: Page, name: string): Locator => main(page).getByRole('button', { name, exact: true }).or(main(page).getByRole('link', { name, exact: true }));
const tab = (page: Page, name: string): Promise<void> => expect(page, 'the tab name').toHaveTitle(`${name} · ${COMPANY}`);
const has = (page: Page, text: string, n = 1, what = text): Promise<void> => expect(words(page, text), what).toHaveCount(n);
/** Every word shown in the page below its header, in order. */
const below = (page: Page): Promise<string> => main(page).evaluate((m) => {
  const out: string[] = [];
  const walk = document.createTreeWalker(m, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const at = n.parentElement!;
    if (at.closest('pp-page-header') || !at.checkVisibility({ visibilityProperty: true })) continue;
    const t = (n.textContent ?? '').replace(/\s+/g, ' ').trim();
    if (t) out.push(t);
  }
  return out.join(' ');
});
/** Anything below the header that can be pressed, typed in or chosen. */
const controls = (page: Page): Promise<string[]> => main(page).evaluate((m) => [...m.querySelectorAll('button, a[href], input, textarea, select, [role="button"], [role="link"], [role="radio"], [role="searchbox"], [role="combobox"], [role="textbox"], [contenteditable="true"]')]
  .filter((e) => !e.closest('pp-page-header') && (e as HTMLElement).checkVisibility({ visibilityProperty: true })).map((e) => `${e.tagName.toLowerCase()} "${((e as HTMLElement).innerText || e.getAttribute('aria-label') || '').trim()}"`));

/** The page is its header and W-1, and nothing else: no failure, no button, no box, no field. One call was made, and no more come. */
async function onlyW1(d: Set_, heading: string, read: Name, what: string, calls = 1): Promise<void> {
  const { page, over } = d;
  await expect(words(page, W1), `${what}: W-1`).toBeVisible();
  await expect(h1(page), `${what}: the heading`).toHaveText(heading);
  await tab(page, heading);
  await expect(words(page, W1), `${what}: W-1 once`).toHaveCount(1);
  await expect(main(page).locator('pp-empty-state').getByText(W1, { exact: true }), `${what}: W-1 as the empty state's heading`).toHaveCount(1);
  await expect.poll(() => below(page), { message: `${what}: below the header, W-1 alone` }).toBe(W1);
  expect(await controls(page), `${what}: nothing to press or type in`).toEqual([]);
  for (const t of [WRONG, AGAIN, NOT_SENT, 'Ask HR a question', 'Something private', 'Send to HR', 'No questions yet', 'No answers'].filter((t) => t !== heading)) await has(page, t, 0, `${what}: no "${t}"`);
  await page.waitForTimeout(1_200);
  expect(over.count(read), `${what}: one ${read} call, and it is not tried again by itself`).toBe(calls);
  expect(await below(page), `${what}: still W-1 alone`).toBe(W1);
}
/** Nothing off the side, W-1 not under the top bar, and the page heading is the page's first heading (AC-6). */
async function fits(page: Page, what: string): Promise<void> {
  expect(await sideways(page), `${what}: nothing off the side`).toBeLessThanOrEqual(0);
  expect(await main(page).evaluate((m) => { const out: string[] = []; for (let e: Element | null = m; e; e = e.parentElement) if (e.scrollWidth > e.clientWidth + 1) out.push(`${e.tagName} ${e.className}`); return out; }), `${what}: nothing scrolls sideways`).toEqual([]);
  await main(page).evaluate((m) => { for (let e: Element | null = m; e; e = e.parentElement) e.scrollTop = 0; });
  await inSight(page, h1(page), `${what}: the heading`);
  await inSight(page, words(page, W1), `${what}: W-1`);
  const box = (await words(page, W1).boundingBox())!;
  expect(box.width, `${what}: W-1 has room`).toBeGreaterThan(40);
  // Nothing between W-1 and the window is wider than its own box (a box that scrolls or clips sideways hides part of the line), and W-1 is not clipped.
  expect(await words(page, W1).evaluate((e) => {
    const out: string[] = [];
    if (e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1) out.push(`W-1 itself: ${e.scrollWidth}x${e.scrollHeight} in ${e.clientWidth}x${e.clientHeight}`);
    for (let x: Element | null = e.parentElement; x; x = x.parentElement) if (x.scrollWidth > x.clientWidth + 1) out.push(`${x.tagName} ${x.className}: ${x.scrollWidth} in ${x.clientWidth}`);
    return out;
  }), `${what}: W-1 is not cut off`).toEqual([]);
  expect(await main(page).evaluate((m) => { const f = m.querySelector('h1, h2, h3, h4, h5, h6, [role="heading"]'); return f?.tagName === 'H1' ? (f.textContent ?? '').trim() : `${f?.tagName}: ${(f?.textContent ?? '').trim()}`; }), `${what}: the page heading comes first`).toBe((await h1(page).innerText()).trim());
  await expect(h1(page), `${what}: one page heading`).toHaveCount(1);
}

/** The page reads (spec section 2). `open` types the address; `results` has words carried from the box (see AC-1). */
type Read = { what: string; path: string; read: Name; heading: string };
const READS: Read[] = [
  { what: 'Ask HR, home', path: '/ask-hr', read: 'home', heading: 'Ask HR' },
  { what: 'Ask HR, one topic', path: '/ask-hr?topic=leave', read: 'topic', heading: 'Ask HR' },
  { what: 'one answer', path: '/ask-hr/answers/q1', read: 'open', heading: 'Ask HR' },
  { what: 'asking HR', path: '/ask-hr/new', read: 'form', heading: 'Ask HR a question' },
  { what: 'Something private', path: '/ask-hr/private', read: 'private', heading: 'Something private' },
  { what: 'My questions', path: '/ask-hr/questions', read: 'list', heading: 'My questions' },
  { what: 'one question', path: '/ask-hr/questions/q1', read: 'one', heading: 'My questions' },
];
/** Searches from the box, so the words go along to ?view=answers, as a person does it. */
async function search(page: Page, text: string): Promise<void> {
  const box = main(page).getByRole('searchbox', { name: 'What do you need help with?', exact: true });
  await box.fill(text);
  await box.press('Enter');
  await expect(page).toHaveURL(/\/ask-hr\?view=answers$/);
}

// ================================================================================================ AC-1, AC-6

test.describe('AC-1, AC-6: no record, each page read', () => {
  for (const who of [P.hr, P.hrEmployee, ADMIN_EMPLOYEE]) {
    test(`${who.label}: every page is its heading and W-1 alone, and fits the screen`, async ({ d }) => {
      const { page, over } = d;
      test.slow(); // nine pages
      await start(d, who);
      for (const r of READS) over.set(r.read, NO_RECORD);
      over.set('search', NO_RECORD);
      over.set('changes', [404, { error: 'Not found' }]); // no record: the change requests are not found either
      // The search results, with the words carried from the box: first from the box, then the same address typed again (a reload keeps the words).
      over.set('home', null);
      await page.goto('/ask-hr');
      await expect(words(page, 'Topics')).toBeVisible();
      over.clear();
      await search(page, 'shift');
      await onlyW1(d, 'Ask HR', 'search', 'Ask HR, results');
      await fits(page, 'Ask HR, results');
      await expect(page, 'the words are not put in the address').toHaveURL(/\/ask-hr\?view=answers$/);
      over.clear();
      await page.reload();
      await onlyW1(d, 'Ask HR', 'search', 'Ask HR, results, the address again');
      over.set('home', NO_RECORD);
      for (const r of READS) {
        over.clear();
        await page.goto(r.path);
        await onlyW1(d, r.heading, r.read, r.what);
        await fits(page, r.what);
      }
    });
  }

  test('a refusal is not kept: when the record is there again, each page works; W-1 on one page does not follow the person to the next', async ({ d }) => {
    const { page, over } = d;
    await start(d, P.hr);
    over.set('home', NO_RECORD);
    await page.goto('/ask-hr');
    await onlyW1(d, 'Ask HR', 'home', 'home');
    // The next page reads fine: it shows as always.
    await page.locator('main h1').evaluate((h) => h.setAttribute('data-before', ''));
    await page.evaluate(() => { history.pushState(null, '', '/ask-hr/private'); dispatchEvent(new PopStateEvent('popstate', { state: null })); });
    await expect(page.locator('main h1:not([data-before])')).toHaveText('Something private');
    await expect(main(page).getByRole('heading', { name: 'Lerato Mokoena' })).toBeVisible();
    await has(page, W1, 0, 'no W-1 on Something private');
    // Back to Ask HR: it asks again and shows the topics.
    over.set('home', null);
    over.clear();
    await page.goBack();
    await expect(words(page, 'Topics')).toBeVisible();
    await has(page, W1, 0, 'no W-1 once the home page reads');
    expect(over.count('home'), 'the refusal was not kept: the home page was asked for again').toBe(1);
    for (const n of ['form', 'list', 'one', 'open'] as Name[]) over.set(n, NO_RECORD);
    for (const [path, n, sees] of [['/ask-hr/new', 'form', 'Your question'], ['/ask-hr/questions', 'list', 'A letter for my bank'], ['/ask-hr/questions/q1', 'one', 'Messages'], ['/ask-hr/answers/q1', 'open', 'Did this answer your question?']] as const) {
      await page.goto(path);
      await expect(words(page, W1), path).toBeVisible();
      over.set(n, null);
      await page.reload();
      await expect(main(page).getByText(sees, { exact: true }).first(), `${path}: the page is back`).toBeVisible();
      await has(page, W1, 0, `${path}: no W-1`);
    }
  });
});

// ================================================================================================ AC-2

const CHANGE = 'Your bank account change';
test.describe('AC-2: My questions, both reads', () => {
  const others: [string, Answer][] = [['not found', [404, { error: 'Not found' }]], ['failing', [500, { message: 'Internal Server Error' }]], ['with cards', [200, { requests: [change('c1')] }]]];
  for (const [said, a] of others) {
    test(`questions refused, change requests ${said}: W-1 alone, whichever answer comes first`, async ({ d }) => {
      const { page, over } = d;
      await start(d, P.hrEmployee);
      for (const first of ['changes', 'list'] as const) {
        over.set('list', NO_RECORD);
        over.set('changes', a);
        over.hold('list');
        over.hold('changes');
        over.clear();
        await page.goto('/ask-hr/questions');
        await expect.poll(() => over.waiting('list') + over.waiting('changes'), { message: 'both reads asked' }).toBe(2);
        const second = first === 'list' ? 'changes' : 'list';
        const landed = page.waitForResponse((r) => nameOf(r.request()) === first);
        over.open(first);
        await landed;
        await page.waitForTimeout(400);
        over.open(second);
        await onlyW1(d, 'My questions', 'list', `${said}, the ${first === 'list' ? 'questions' : 'change requests'} first`);
        expect(over.count('changes'), 'the change requests were asked once').toBe(1);
        await has(page, CHANGE, 0, 'no change request card');
        await fits(page, `${said}, ${first} first`);
      }
    });
  }

  test('questions read, change requests not found: as today, their "Something went wrong" and "Try again" stand beside the question cards', async ({ d }) => {
    const { page, over } = d;
    await start(d, P.hrEmployee);
    over.set('changes', [404, { error: 'Not found' }]);
    await page.goto('/ask-hr/questions');
    await expect(main(page).getByText('A letter for my bank', { exact: true })).toBeVisible();
    await has(page, WRONG);
    await expect(press(page, AGAIN)).toBeVisible();
    await has(page, W1, 0, 'no W-1');
    await expect(press(page, 'Ask HR a question')).toBeVisible();
  });

  test('both read: as today, the questions and the change requests, and no W-1', async ({ d }) => {
    const { page, over } = d;
    await start(d, P.hrEmployee);
    over.set('changes', [200, { requests: [change('c1')] }]);
    await page.goto('/ask-hr/questions');
    await expect(main(page).getByText('A letter for my bank', { exact: true })).toBeVisible();
    await expect(main(page).getByText(CHANGE, { exact: true })).toBeVisible();
    await has(page, WRONG, 0);
    await has(page, W1, 0, 'no W-1');
  });
});

// ================================================================================================ AC-3

const alert = (page: Page, text: string): Locator => main(page).getByRole('alert').filter({ hasText: text });
const field = (page: Page, label: string): Locator => main(page).getByRole('textbox', { name: new RegExp(`^\\s*${label.replace(/[?.]/g, '\\$&')}\\s*(\\(optional\\))?\\s*\\*?\\s*$`) });

test.describe('AC-3: an action refused', () => {
  test('sending a question: W-1 where the failure note goes; the words, the topic and the extra answers stay; one call per tap', async ({ d }) => {
    const { page, over } = d;
    await start(d, P.hr);
    await page.goto('/ask-hr/new');
    await expect(main(page).getByRole('combobox', { name: /^\s*Topic/ })).toBeVisible();
    await field(page, 'Your question').fill('I need a letter for my bank.');
    await main(page).getByRole('combobox', { name: /^\s*Topic/ }).selectOption({ label: 'Letters and certificates' });
    await field(page, 'Who is the letter for?').fill('My bank');
    await field(page, 'When do you need it?').fill('15 Jan 2027');
    await main(page).getByRole('radio', { name: /^No, send it to HR/ }).check();
    over.set('send', NO_RECORD);
    over.clear();
    await main(page).getByRole('button', { name: 'Send to HR', exact: true }).click();
    await expect(alert(page, W1), 'W-1, said out loud').toBeVisible();
    await expect(alert(page, W1)).toHaveText(W1);
    await has(page, NOT_SENT, 0, 'not the "could not be sent" line');
    await has(page, WRONG, 0);
    await expect(page).toHaveURL('/ask-hr/new');
    await expect(field(page, 'Your question'), 'the words stay').toHaveValue('I need a letter for my bank.');
    await expect(field(page, 'Who is the letter for?'), 'the extra answer stays').toHaveValue('My bank');
    await expect(field(page, 'When do you need it?'), 'the date stays').toHaveValue(/15/);
    expect(await main(page).getByRole('combobox', { name: /^\s*Topic/ }).evaluate((e) => (e as HTMLSelectElement).selectedOptions[0]?.textContent?.trim()), 'the topic stays').toBe('Letters and certificates');
    await expect(main(page).getByRole('button', { name: 'Send to HR', exact: true }), 'the form stays').toBeVisible();
    await page.waitForTimeout(800);
    expect(over.count('send'), 'one tap, one call').toBe(1);
    await expect(words(page, W1), 'W-1 once').toHaveCount(1);
    await fits(page, 'send refused');
    await main(page).getByRole('button', { name: 'Send to HR', exact: true }).click();
    await expect.poll(() => over.count('send'), { message: 'a second tap, a second call' }).toBe(2);
    await page.waitForTimeout(500);
    expect(over.count('send')).toBe(2);
    await expect(words(page, W1)).toHaveCount(1);
  });

  test('writing back on one question: W-1 where the failure note goes; the words stay; one call', async ({ d }) => {
    const { page, over, mine } = d;
    mine.desk.questions = [question('q1', { title: 'A letter for my bank' })];
    await start(d, P.hr);
    await page.goto('/ask-hr/questions/q1');
    await field(page, 'Write back to HR').fill('One more thing.');
    over.set('reply', NO_RECORD);
    over.clear();
    await main(page).getByRole('button', { name: 'Send', exact: true }).click();
    await expect(alert(page, W1)).toHaveText(W1);
    await has(page, NOT_SENT, 0);
    await expect(field(page, 'Write back to HR'), 'the words stay').toHaveValue('One more thing.');
    await expect(main(page).getByText('Messages', { exact: true }), 'the question stays').toBeVisible();
    await page.waitForTimeout(800);
    expect(over.count('reply'), 'one call').toBe(1);
    await fits(page, 'reply refused');
  });

  test('"Yes, sorted" on one question: W-1 where the failure note goes; the choice and the words stay; one call', async ({ d }) => {
    const { page, over, mine } = d;
    mine.desk.questions = [question('q1', { title: 'A letter for my bank', state: 'EMPLOYEE', hr_last: 'reply', messages: [question('q1').messages[0]!, hrSaid('Your letter is ready.')] })];
    await start(d, P.hr);
    await page.goto('/ask-hr/questions/q1');
    const sorted = main(page).getByRole('button', { name: 'Yes, sorted', exact: true });
    await sorted.click();
    await field(page, 'Write back to HR').fill('Thank you.');
    over.set('outcome', NO_RECORD);
    over.clear();
    await main(page).getByRole('button', { name: 'Send', exact: true }).click();
    await expect(alert(page, W1)).toHaveText(W1);
    await has(page, NOT_SENT, 0);
    await expect(sorted, 'the choice stays').toHaveAttribute('aria-pressed', 'true');
    await expect(field(page, 'Write back to HR'), 'the words stay').toHaveValue('Thank you.');
    await page.waitForTimeout(800);
    expect(over.count('outcome'), 'one call').toBe(1);
    expect(over.count('reply'), 'and no reply instead').toBe(0);
  });

  test('"Yes" on an answer: W-1 where "Something went wrong" goes; the answer stays; one call', async ({ d }) => {
    const { page, over } = d;
    await start(d, P.hr);
    await page.goto('/ask-hr/answers/q1');
    await expect(h1(page)).toHaveText('Night shift pay');
    over.set('helped', NO_RECORD);
    over.clear();
    const yes = main(page).getByRole('button', { name: 'Yes', exact: true });
    await yes.click();
    await expect(alert(page, W1)).toHaveText(W1);
    await has(page, WRONG, 0);
    await expect(yes, 'as on any failure, the button is not pressed').toHaveAttribute('aria-pressed', 'false');
    await expect(main(page).getByText('Did this answer your question?', { exact: true }), 'the answer stays').toBeVisible();
    await page.waitForTimeout(800);
    expect(over.count('helped'), 'one call').toBe(1);
    await fits(page, '"Yes" refused');
  });
});

// ================================================================================================ AC-4

const OTHER: [string, Answer][] = [
  ['a 500', [500, { message: 'Internal Server Error' }]], ['no network', 'offline'], ['403 Forbidden', [403, { error: 'Forbidden' }]], ['403 NOT_OPEN', [403, { error: 'NOT_OPEN' }]],
  ['403 with no body', [403, undefined]], ['403 with another word', [403, { error: 'NO_RECORDS' }]], ['403 with the word elsewhere', [403, { message: 'NO_RECORD' }]], ['500 that says NO_RECORD', [500, { error: 'NO_RECORD' }]],
];
test.describe('AC-4: every other failure as before', () => {
  for (const r of READS) test(`${r.what}: "Something went wrong" and "Try again", never W-1`, async ({ d }) => {
    const { page, over } = d;
    await start(d, P.hrEmployee);
    {
      for (const [said, a] of OTHER) {
        over.set(r.read, a);
        await page.goto(r.path);
        await has(page, WRONG, 1, `${r.what}, ${said}: "Something went wrong"`);
        await expect(press(page, AGAIN), `${r.what}, ${said}: "Try again"`).toBeVisible();
        await has(page, W1, 0, `${r.what}, ${said}: no W-1`);
        await expect(h1(page)).toHaveText(r.heading);
        await tab(page, r.heading);
      }
    }
  });

  test('the results, after a search: "Something went wrong" and "Try again", never W-1', async ({ d }) => {
    const { page, over } = d;
    await start(d, P.hr);
    for (const [said, a] of OTHER) {
      over.set('search', null);
      await page.goto('/ask-hr');
      await expect(words(page, 'Topics')).toBeVisible();
      over.set('search', a);
      await search(page, 'shift');
      await has(page, WRONG, 1, `${said}: "Something went wrong"`);
      await has(page, W1, 0, `${said}: no W-1`);
    }
  });

  test('a 404 with NO_RECORD, on one answer and one question: today\'s "not there" page, not W-1', async ({ d }) => {
    const { page, over } = d;
    await start(d, P.hr);
    for (const body of [{ error: 'Not found' }, { error: 'NO_RECORD' }]) {
      over.set('open', [404, body]);
      await page.goto('/ask-hr/answers/q1');
      await has(page, 'No answers', 1, `one answer, 404 ${body.error}`);
      await expect(press(page, 'Ask HR a question')).toBeVisible();
      await has(page, W1, 0);
      over.set('one', [404, body]);
      await page.goto('/ask-hr/questions/q1');
      await has(page, WRONG, 1, `one question, 404 ${body.error}`);
      await expect(main(page).getByRole('alert').getByRole('link', { name: 'My questions', exact: true }), 'the way back to My questions').toBeVisible();
      await has(page, W1, 0);
    }
  });

  for (const [said, a] of OTHER) test(`each action, ${said}: today\'s failure note, never W-1`, async ({ d }) => {
    const { page, over, mine } = d;
    mine.desk.questions = [question('q1', { title: 'A letter for my bank', state: 'EMPLOYEE', hr_last: 'reply', messages: [question('q1').messages[0]!, hrSaid('Your letter is ready.')] })];
    await start(d, P.hr);
    {
      over.set('send', a);
      await page.goto('/ask-hr/new');
      await field(page, 'Your question').fill('A question.');
      await main(page).getByRole('radio', { name: /^No, send it to HR/ }).check();
      await main(page).getByRole('button', { name: 'Send to HR', exact: true }).click();
      await expect(alert(page, NOT_SENT), `send, ${said}`).toBeVisible();
      await has(page, W1, 0, `send, ${said}: no W-1`);
      for (const n of ['reply', 'outcome'] as const) {
        over.set(n, a);
        await page.goto('/ask-hr/questions/q1');
        if (n === 'outcome') await main(page).getByRole('button', { name: 'Yes, sorted', exact: true }).click();
        await field(page, 'Write back to HR').fill('More words.');
        await main(page).getByRole('button', { name: 'Send', exact: true }).click();
        await expect(alert(page, NOT_SENT), `${n}, ${said}`).toBeVisible();
        await has(page, W1, 0, `${n}, ${said}: no W-1`);
      }
      over.set('helped', a);
      await page.goto('/ask-hr/answers/q1');
      await main(page).getByRole('button', { name: 'Yes', exact: true }).click();
      await expect(alert(page, WRONG), `"Yes", ${said}`).toBeVisible();
      await has(page, W1, 0, `"Yes", ${said}: no W-1`);
    }
  });
});

// ================================================================================================ AC-5

test.describe('AC-5: HR with a record', () => {
  test('every page is as before, and none says W-1', async ({ d }) => {
    const { page } = d;
    await start(d, P.hrEmployee, true);
    const sees: [string, string][] = [['/ask-hr', 'Topics'], ['/ask-hr?topic=leave', 'No answers'], ['/ask-hr/answers/q1', 'Did this answer your question?'], ['/ask-hr/new', 'Your question'],
      ['/ask-hr/private', 'Lerato Mokoena'], ['/ask-hr/questions', 'A letter for my bank'], ['/ask-hr/questions/q1', 'Messages']];
    for (const [path, text] of sees) {
      await page.goto(path);
      await expect(main(page).getByText(text, { exact: true }).first(), path).toBeVisible();
      await page.waitForTimeout(300);
      await has(page, W1, 0, `${path}: no W-1`);
      await has(page, WRONG, 0, `${path}: nothing went wrong`);
    }
  });
});
