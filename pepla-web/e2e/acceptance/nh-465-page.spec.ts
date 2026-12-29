import type { Locator, Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { ON_DEV, expect } from './support/fixtures';
import { inSight, sideways } from './support/nh-380-page/team';
import { COMPANY, P, enter, signOutInApp, test as base, type Person, type World } from './support/nh-459/world';
import { AskFake, one as answer, row } from './support/nh-462/ask-fake';
import { AFTER, HR_ONLY, MineFake, SENT_AT, change, emptyDesk, hrSaid, question, topic, type Question, type Seen } from './support/nh-465/mine-fake';
import { drawsIcon, watchErrors } from './support/rec-ui/harness';

/**
 * NH-465 (HD-08, red): asking HR a question, "Your question is with HR", My questions, one question and Something private, at 1280 and at 390 (AC-16 to
 * AC-21). No AWS and no AI: support/nh-465/mine-fake.ts answers the calls in the browser as the spec fixes them. The words are those of spec sections 3,
 * 6 and 10, and no others. What these tests settle where the spec is silent is in cards/nh-465.md (T-465.n). It is Wednesday 13 January 2027, 09:00.
 */
type Set_ = { w: World; page: Page; api: MineFake; ask: AskFake };
const test = base.extend<{ d: Set_ }>({
  d: async ({ w, page, context }, use) => {
    if (ON_DEV) return use(null as unknown as Set_);
    const api = new MineFake();
    const ask = new AskFake();
    await ask.install(context);
    await api.install(context, page);
    w.desk.mode = 'open-200';
    const errors = watchErrors(page);
    await use({ w, page, api, ask });
    api.letGo();
    expect(errors, 'nothing goes wrong in the page').toEqual([]);
  },
});
test.beforeEach(() => { test.skip(ON_DEV, 'Runs before merge, with the stand-in.'); });

const NOW = '2027-01-13T07:00:00.000Z';
const [HOME, NEW, MINE, PRIVATE] = ['/ask-hr', '/ask-hr/new', '/ask-hr/questions', '/ask-hr/private'] as const;
const WRONG = 'Something went wrong';
const AGAIN = 'Try again';
const REQUIRED = 'This is required';
const TOO_LONG = 'This is too long';
const NOT_SENT = 'This could not be sent. Your changes are still here. Try again.';
const CHANGED = 'This page has changed. Check it and send it again.';
const HR_READS = 'Everyone on the HR team can read this question.';
const reads = (name: string) => `${name} will read this question.`;
const SECRET = 'Is this private, or about someone in HR?';
const main = (page: Page): Locator => page.locator('main');
const h1 = (page: Page): Locator => page.locator('main h1');
const words = (page: Page, text: string): Locator => main(page).getByText(text, { exact: true });
const press = (page: Page, name: string): Locator => main(page).getByRole('button', { name, exact: true }).or(main(page).getByRole('link', { name, exact: true }));
/** A field by its label; "(optional)" may follow it. */
const named = (label: string) => new RegExp(`^\\s*${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*(\\(optional\\))?\\s*\\*?\\s*$`);
const field = (page: Page, label: string): Locator => main(page).getByRole('textbox', { name: named(label) }).or(main(page).getByRole('combobox', { name: named(label) }));
const box = (page: Page): Locator => field(page, 'Your question');
const back = (page: Page): Locator => field(page, 'Write back to HR');
const group = (page: Page, label: string): Locator => main(page).getByRole('group', { name: named(label) }).or(main(page).getByRole('radiogroup', { name: named(label) })).first();
const radio = (page: Page, label: string, option: string): Locator => group(page, label).getByRole('radio', { name: new RegExp(`^${option}`) });
const no = (page: Page): Locator => radio(page, SECRET, 'No, send it to HR');
const yes = (page: Page): Locator => radio(page, SECRET, 'Yes');
const sendIt = (page: Page): Locator => main(page).getByRole('button', { name: 'Send to HR', exact: true });
/** The line under a field, read through what the field itself points at. */
const under = (page: Page, control: Locator, want: string | null, what: string): Promise<void> => expect.poll(async () => {
  const text = (await control.evaluate((e) => { const at = e.closest('fieldset, .pp-field') ?? e; return [...at.querySelectorAll('.pp-field__error')].map((x) => x.textContent!.trim()).join(' | '); }));
  return text || null;
}, { message: `${what}: the line under it` }).toBe(want);
const tab = (page: Page, name: string): Promise<void> => expect(page, 'the tab name').toHaveTitle(`${name} · ${COMPANY}`);
const textOf = async (page: Page): Promise<string> => (await main(page).innerText()).replace(/\s+/g, ' ');
/** These stand on the page in this order. */
const inOrder = (page: Page, want: string[], what: string): Promise<void> => expect.poll(async () => {
  const all = await textOf(page);
  let at = 0;
  for (const w of want) { const i = all.indexOf(w, at); if (i < 0) return `no "${w}" after ${JSON.stringify(all.slice(0, at).slice(-60))} in: ${all}`; at = i + w.length; }
  return 'in order';
}, { message: what }).toBe('in order');
const has = async (page: Page, text: string, n = 1): Promise<void> => expect(words(page, text), text).toHaveCount(n);

/** Goes to an address inside the running app, as Back does, so what the app keeps in memory stays. `state`: what that history entry holds. */
async function hop(page: Page, path: string, state: Record<string, unknown> | null = null): Promise<void> {
  await page.evaluate(([p, s]) => { const held = s && { ...(s as object), navigationId: 1 }; history.pushState(held, '', p as string); dispatchEvent(new PopStateEvent('popstate', { state: held })); }, [path, state] as const);
}
/** Leaves the page for the search page, so the next address is a new page. */
async function away(page: Page): Promise<void> { await hop(page, HOME); await expect(h1(page)).toHaveText('Ask HR'); }
async function start(d: Set_, path: string, who: Person = P.employee): Promise<void> {
  await enter(d.w, who);
  await d.page.clock.setFixedTime(NOW);
  d.api.clear();
  await hop(d.page, path);
  await expect(d.page).toHaveURL(path);
  if (path === HOME) await expect(h1(d.page)).toHaveText('Ask HR'); // child lock nh-465.4 (NH-467, HD-10): the first page has a search box too now, so wait until it is gone
}
async function pick(page: Page, label: string, option: string): Promise<void> {
  await field(page, label).selectOption({ label: option });
}
/** What a list has chosen. */
const chosen = (page: Page, label: string, want: string, what = label): Promise<void> => expect.poll(() => field(page, label).evaluate((e) => (e as HTMLSelectElement).selectedOptions[0]?.textContent!.trim()), { message: `${what}: what is chosen` }).toBe(want);
const WORDS = 'I need a letter for my bank.\nIt is for a home loan.';
/** The form is there: the topics came in. */
const ready = async (page: Page): Promise<void> => { await expect(field(page, 'Topic')).toBeVisible(); await expect(no(page)).toBeVisible(); };
/** Every typed value on the screen, and every word. */
const onScreen = (page: Page): Promise<string> => page.evaluate(() => [document.body.innerText, ...[...document.querySelectorAll('input, textarea')].map((e) => (e as HTMLInputElement).value)].join('\n'));
/** The typed words are nowhere a later person or a log could read them: the address, the tab name, cookies and the browser's two stores. */
async function nowhere(page: Page, secret: string, when: string): Promise<void> {
  const seen = await page.evaluate(() => JSON.stringify([location.href, document.title, document.cookie, Object.entries(localStorage), Object.entries(sessionStorage), document.referrer]));
  const plain = decodeURIComponent(seen.replace(/%(?![0-9A-Fa-f]{2})/g, '%25')).toLowerCase();
  for (const form of [secret, encodeURIComponent(secret), secret.replaceAll(' ', '+')]) expect(plain.includes(form.toLowerCase()) || seen.includes(form), `${when}: "${form}" in the address, the tab name or a store`).toBe(false);
}
/** Nothing off the side; the heading, every field and every button can be read and tapped. */
async function fits(page: Page, what: string): Promise<void> {
  expect(await sideways(page), `${what}: nothing off the side`).toBeLessThanOrEqual(0);
  expect(await main(page).evaluate((m) => { const out: string[] = []; for (let e: Element | null = m; e; e = e.parentElement) if (e.scrollWidth > e.clientWidth + 1) out.push(`${e.tagName} ${e.className}: ${e.scrollWidth} in ${e.clientWidth}`); return out; }), `${what}: nothing scrolls sideways`).toEqual([]);
  // To the top first: a heading half under the bar already counts as scrolled into view.
  await main(page).evaluate((m) => { for (let e: Element | null = m; e; e = e.parentElement) e.scrollTop = 0; });
  await inSight(page, h1(page), `${what}: the heading`);
  for (const b of await main(page).locator('button:not(.pp-date-picker button), a.pp-button, textarea').all()) if (await b.isVisible()) await inSight(page, b, `${what}: "${(await b.innerText()).trim() || await b.getAttribute('aria-label') || 'a field'}"`);
}
/** Light and dark: every word can be read, and every field, button and group has a name. */
async function readable(page: Page, what: string): Promise<void> {
  for (const theme of ['light', 'dark']) {
    await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme);
    await page.evaluate(() => Promise.all(document.getAnimations().filter((x) => x.effect?.getTiming().iterations !== Infinity).map((x) => x.finished.catch(() => undefined))).then(() => undefined));
    const { violations } = await new AxeBuilder({ page }).include('main').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    expect.soft(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`), `${what}, ${theme}`).toEqual([]);
  }
  await page.evaluate(() => document.documentElement.removeAttribute('data-theme'));
}
const bodies = (api: MineFake, name: 'send' | 'reply' | 'outcome') => api.of(name).map((c) => c.body);
const ID = /^[A-Za-z0-9_-]{8,64}$/;

// ================================================================================================ AC-16

test.describe('AC-16: the form', () => {
  test('nothing is chosen at first; "No" shows who can read it and "Send to HR"; what is sent is what was typed, and nothing about the person', async ({ d }) => {
    const { page, api } = d;
    await start(d, NEW);
    await ready(page);
    await expect(h1(page)).toHaveText('Ask HR a question');
    await tab(page, 'Ask HR a question');
    await expect(box(page)).toHaveValue('');
    await chosen(page, 'Topic', 'No topic');
    await expect(no(page)).not.toBeChecked();
    await expect(yes(page)).not.toBeChecked();
    await expect(group(page, SECRET)).toContainText('We show you who to speak to instead');
    await inOrder(page, ['Ask HR a question', 'Your question', 'Topic', SECRET], 'as drawn');
    await has(page, 'Something private', 0);
    await fits(page, 'the form');
    await box(page).fill(WORDS);
    // Nothing chosen: there is no way to send, or it says that the choice is needed.
    if (await sendIt(page).count()) { await has(page, HR_READS); await sendIt(page).click(); await under(page, group(page, SECRET), REQUIRED, 'the choice'); }
    expect(api.of('send')).toEqual([]);
    await no(page).check();
    await has(page, HR_READS);
    await expect(sendIt(page)).toBeVisible();
    await pick(page, 'Topic', 'Pay and payslips');
    await has(page, HR_READS);
    await has(page, reads('Johan Visser'));
    await inOrder(page, [HR_READS, reads('Johan Visser'), 'Send to HR'], 'who reads it stands above the button');
    await fits(page, 'the form, ready to send');
    await pick(page, 'Topic', 'No topic');
    await has(page, reads('Johan Visser'), 0);
    await has(page, HR_READS);
    await nowhere(page, 'home loan', 'while typing');
    await sendIt(page).click();
    await expect(page).toHaveURL(/\/ask-hr\/questions\/q-sent-1$/);
    const [sent] = bodies(api, 'send');
    expect(sent.request_id).toMatch(ID);
    expect(sent).toMatchObject({ words: WORDS, topic_id: '', seen: 'seen-none-1' });
    expect(Object.keys(sent).filter((k) => !['request_id', 'words', 'topic_id', 'seen', 'extra', 'after_item', ...(sent.files?.length ? [] : ['files'])].includes(k)), 'nothing else is sent (child lock nh-465.2: from HD-11 on, a list of files, empty here)').toEqual([]);
    expect(api.calls.map((c) => c.name), 'the answer of the send is shown: no other call').toEqual(['form', 'send']);
  });

  test('extra questions of a topic: each kind, the setting\'s own labels, the lines under them; answers typed under another topic are not sent', async ({ d }) => {
    const { page, api } = d;
    api.desk.topics.push(topic('travel', 'Travel', { extra_questions: [{ id: 'who', label: 'Where to?', kind: 'text', required: false }, { id: 'nights', label: 'How many nights?', kind: 'number', required: false }] }));
    await start(d, NEW);
    await ready(page);
    for (const label of ['Who is the letter for?', 'Where to?']) await expect(field(page, label)).toHaveCount(0);
    await no(page).check();
    await pick(page, 'Topic', 'Travel');
    await field(page, 'Where to?').fill('Durban');
    await field(page, 'How many nights?').fill('3');
    await pick(page, 'Topic', 'Letters and certificates');
    await expect(field(page, 'Where to?')).toHaveCount(0);
    await expect(field(page, 'Who is the letter for?'), 'the same id under another topic is another question').toHaveValue('');
    await inOrder(page, ['Topic', 'Who is the letter for?', 'Anything else?', 'When do you need it?', 'How many copies?', 'How do you want it?', 'Must it show your pay?', SECRET], 'in the order of the setting');
    await fits(page, 'the extra questions');
    await readable(page, 'the form');

    await sendIt(page).click();
    await under(page, box(page), REQUIRED, 'the words');
    await expect(box(page), 'the first wrong field has the focus').toBeFocused();
    await under(page, field(page, 'Who is the letter for?'), REQUIRED, 'a required text');
    await under(page, field(page, 'When do you need it?'), REQUIRED, 'a required date');
    await under(page, field(page, 'Anything else?'), null, 'one that may stay empty');
    await box(page).fill('a'.repeat(4001));
    await field(page, 'Who is the letter for?').fill('b'.repeat(201));
    await field(page, 'Anything else?').fill('c'.repeat(2001));
    await sendIt(page).click();
    await under(page, box(page), TOO_LONG, '4,001 characters');
    await under(page, field(page, 'Who is the letter for?'), TOO_LONG, '201 characters');
    await under(page, field(page, 'Anything else?'), TOO_LONG, '2,001 characters');
    await box(page).fill('A letter');
    await sendIt(page).click();
    await expect(field(page, 'Who is the letter for?'), 'the first wrong field has the focus').toBeFocused();
    expect(api.of('send'), 'nothing was sent').toEqual([]);

    await field(page, 'Who is the letter for?').fill('My bank');
    await field(page, 'Anything else?').fill('Two lines.\nPlease.');
    await field(page, 'When do you need it?').fill('15 Jan 2027');
    await field(page, 'How many copies?').fill('2');
    await pick(page, 'How do you want it?', 'Printed');
    await radio(page, 'Must it show your pay?', 'No').check();
    await sendIt(page).click();
    await expect(h1(page)).toHaveText('Your question is with HR');
    expect(bodies(api, 'send')[0]).toMatchObject({ words: 'A letter', topic_id: 'letters', seen: 'seen-letters-1' });
    expect(bodies(api, 'send')[0].extra, 'these answers and no other').toEqual({ who: 'My bank', more: 'Two lines.\nPlease.', when: '2027-01-15', copies: 2, how: 'Printed', pay: false });

    await hop(page, NEW);
    await ready(page);
    await box(page).fill('Another');
    await no(page).check();
    await pick(page, 'Topic', 'Travel');
    await expect(field(page, 'Where to?'), 'nothing is left of the one that was sent').toHaveValue('');
    await sendIt(page).click();
    await expect.poll(() => api.of('send').length).toBe(2);
    expect(bodies(api, 'send')[1].extra ?? {}, 'nothing answered').toEqual({});
  });

  test('words and topic come along from a search and from an answer; what another person left in the history is ignored', async ({ d }) => {
    const { page, api, ask } = d;
    ask.desk.finds['zebra crossing'] = [row('i1', { title: 'The zebra answer' })];
    ask.desk.answers = [answer('i1', { title: 'The zebra answer', topic: { id: 'pay', name: 'Pay and payslips' } })];
    await start(d, HOME);
    const search = main(page).getByRole('searchbox');
    await search.fill('zebra crossing');
    await search.press('Enter');
    await expect(words(page, 'The zebra answer')).toBeVisible();
    await press(page, 'Ask HR a question').click();
    await ready(page);
    await expect(box(page)).toHaveValue('zebra crossing');
    await page.goBack();
    await main(page).locator('a').filter({ hasText: 'The zebra answer' }).click();
    await press(page, 'No, ask HR').click();
    await ready(page);
    await expect(box(page)).toHaveValue('zebra crossing');
    await chosen(page, 'Topic', 'Pay and payslips');
    await no(page).check();
    await has(page, reads('Johan Visser'));
    await sendIt(page).click();
    await expect.poll(() => bodies(api, 'send')).toEqual([expect.objectContaining({ words: 'zebra crossing', topic_id: 'pay', seen: 'seen-pay-1', after_item: 'i1' })]);

    const sub = d.w.cognito.subOf(P.employee.email);
    const from = async (state: Record<string, unknown>) => { await away(page); await hop(page, NEW, { helpDesk: { words: 'giraffe', topic_id: 'pay', after_item: 'i1', ...state } }); await ready(page); };
    await from({ sub });
    await expect(box(page), 'their own').toHaveValue('giraffe');
    for (const other of ['somebody-else', '', undefined]) {
      await from({ sub: other });
      await expect(box(page), `left by ${String(other)}`).toHaveValue('');
      await chosen(page, 'Topic', 'No topic');
    }
    await from({ sub, topic_id: 'gone' });
    await expect(box(page), 'a topic that is no longer there').toHaveValue('giraffe');
    await chosen(page, 'Topic', 'No topic');
    const long = 'giraffe '.repeat(40).trim();
    await from({ sub, words: long });
    await expect(box(page), 'more than 100 characters are kept whole').toHaveValue(long);
  });

  /** From the search page or an answer to the form, with the words "my boss Themba" carried along. */
  async function carried(d: Set_, by: 'a search' | 'an answer'): Promise<void> {
    const { page, ask } = d;
    ask.desk.finds['my boss themba'] = [row('i1', { title: 'Speaking up' })];
    ask.desk.answers = [answer('i1', { title: 'Speaking up' })];
    await start(d, HOME);
    await main(page).getByRole('searchbox').fill('my boss themba');
    await main(page).getByRole('searchbox').press('Enter');
    await expect(words(page, 'Speaking up')).toBeVisible();
    if (by === 'an answer') { await main(page).locator('a').filter({ hasText: 'Speaking up' }).click(); await expect(h1(page)).toHaveText('Speaking up'); }
    await press(page, by === 'an answer' ? 'No, ask HR' : 'Ask HR a question').click();
    await ready(page);
    await expect(box(page)).toHaveValue('my boss themba');
  }
  /** Back, up to four times: the typed words are nowhere, and nothing is sent. */
  async function goneFor(d: Set_, typed: RegExp, sends: number): Promise<void> {
    const { page, api } = d;
    for (let i = 1; i <= 4; i++) {
      await page.goBack({ timeout: 5_000 }).catch(() => null);
      await page.waitForTimeout(400);
      const at = new URL(page.url()).pathname;
      expect(await onScreen(page), `${i} back, at ${at}`).not.toMatch(typed);
      if (at === HOME) await expect(words(page, 'Topics'), 'the search page shows the home page').toBeVisible();
      if (at === NEW) await expect(box(page)).toHaveValue('');
      await nowhere(page, 'themba', `${i} back`);
    }
    expect(api.of('send').length, 'no other question').toBe(sends);
  }

  for (const by of ['a search', 'an answer'] as const) {
    test(`"Yes" sends nothing, hides the send button and forgets the words: Back shows them nowhere (from ${by})`, async ({ d }) => {
      const { page, api, ask } = d;
      await carried(d, by);
      await box(page).fill('my boss themba shouts at me');
      await no(page).check();
      await expect(sendIt(page)).toBeVisible();
      ask.clear();
      await yes(page).check();
      await expect(sendIt(page)).toHaveCount(0);
      await has(page, HR_READS, 0);
      expect(await onScreen(page), 'the words are gone from the screen').not.toMatch(/themba/i);
      await fits(page, 'after "Yes"');
      await press(page, 'Something private').click();
      await expect(page).toHaveURL(PRIVATE);
      await expect(h1(page)).toHaveText('Something private');
      await nowhere(page, 'themba', 'on the private page');
      expect(api.of('send'), 'nothing is sent').toEqual([]);
      await goneFor(d, /themba/i, 0);
      expect(ask.calls.filter((c) => c.q !== null).map((c) => c.q), 'and nothing is searched for again').toEqual([]);
    });

    test(`after sending, Back shows the words nowhere and makes no second question (from ${by})`, async ({ d }) => {
      const { page, api } = d;
      await carried(d, by);
      await no(page).check();
      await sendIt(page).click();
      await expect(h1(page)).toHaveText('Your question is with HR');
      expect(await page.evaluate(() => JSON.stringify(history.state ?? {})), 'the next page keeps no state of the search').not.toContain('helpDesk"');
      await goneFor(d, /themba/i, 1);
      await hop(page, NEW);
      await ready(page);
      await expect(box(page), 'a new form is empty').toHaveValue('');
    });
  }

  test('typing the same words again works as before, in the search and in the form', async ({ d }) => {
    const { page, api } = d;
    await carried(d, 'a search');
    await no(page).check();
    await sendIt(page).click();
    await expect(h1(page)).toHaveText('Your question is with HR');
    await hop(page, HOME);
    await main(page).getByRole('searchbox').fill('my boss themba');
    await main(page).getByRole('searchbox').press('Enter');
    await expect(words(page, 'Speaking up')).toBeVisible();
    await press(page, 'Ask HR a question').click();
    await ready(page);
    await expect(box(page)).toHaveValue('my boss themba');
    await no(page).check();
    await sendIt(page).click();
    await expect.poll(() => api.of('send').length).toBe(2);
    const [a, b] = bodies(api, 'send');
    expect(a.request_id === b.request_id, 'another question, another request').toBe(false);
  });

  test('a failed send keeps everything and the same request; changed words are a new request; two taps send one', async ({ d }) => {
    const { page, api } = d;
    await start(d, NEW);
    await ready(page);
    await box(page).fill(WORDS);
    await pick(page, 'Topic', 'Letters and certificates');
    await field(page, 'Who is the letter for?').fill('My bank');
    await field(page, 'When do you need it?').fill('15 Jan 2027');
    await no(page).check();
    for (const what of ['error', 'offline', [403, { error: 'Forbidden' }]] as const) {
      api.trouble('send', what as never);
      const n = api.of('send').length;
      await sendIt(page).click();
      await has(page, NOT_SENT);
      await expect.poll(() => api.of('send').length).toBe(n + 1);
      await expect(box(page)).toHaveValue(WORDS);
      await expect(field(page, 'Who is the letter for?')).toHaveValue('My bank');
      await expect(page).toHaveURL(NEW);
    }
    const ids = () => bodies(api, 'send').map((b) => b.request_id);
    expect(new Set(ids()).size, 'the same request each time').toBe(1);
    const change_: [string, () => Promise<void>][] = [['the words', () => box(page).fill('Other words')], ['an answer', () => field(page, 'Who is the letter for?').fill('My landlord')], ['the topic', () => pick(page, 'Topic', 'No topic')]];
    for (const [what, act] of change_) {
      await act();
      const before = ids().at(-1);
      api.trouble('send');
      await sendIt(page).click();
      await has(page, NOT_SENT);
      await expect.poll(() => ids().at(-1) !== before, { message: `${what} changed: a new request` }).toBe(true);
    }
    api.trouble('send', [409, { error: 'REQUEST_USED', id: 'q-1' }]);
    let n = api.of('send').length;
    await sendIt(page).click();
    await expect.poll(() => api.of('send').length).toBe(n + 1);
    await expect(box(page), 'used already: everything stays').toHaveValue('Other words');
    await expect(sendIt(page)).toBeEnabled();
    api.hold('send');
    n = api.of('send').length;
    await sendIt(page).dblclick();
    await expect.poll(() => api.waiting()).toBe(1);
    await expect(sendIt(page), 'busy while it is sent').toHaveAttribute('aria-busy', 'true');
    await sendIt(page).click({ force: true, timeout: 2_000 }).catch(() => undefined);
    await page.waitForTimeout(300);
    expect(api.of('send').length, 'two taps, one call').toBe(n + 1);
    expect(ids().at(-1) === ids().at(-2), 'a used request is not used again').toBe(false);
    api.letGo();
    await expect(h1(page)).toHaveText('Your question is with HR');
  });

  test('AC-7 someone is named, or the topic is hidden, while the form is open: the words stay, the new line shows, and the person sends again', async ({ d }) => {
    const { page, api } = d;
    await start(d, NEW);
    await ready(page);
    await box(page).fill(WORDS);
    await pick(page, 'Topic', 'Leave and sick days');
    await no(page).check();
    await has(page, reads('Priya Naidoo'), 0);
    api.desk.topics[0] = topic('leave', 'Leave and sick days', { readers: { hr: true, names: ['Priya Naidoo', 'Payroll'] }, seen: 'seen-leave-2' });
    await sendIt(page).click();
    await has(page, CHANGED);
    await has(page, reads('Priya Naidoo'));
    await has(page, reads('Payroll'));
    await expect(box(page)).toHaveValue(WORDS);
    await chosen(page, 'Topic', 'Leave and sick days');
    await expect(no(page)).toBeChecked();
    await inOrder(page, [CHANGED, 'Send to HR'], 'above the button');
    await fits(page, 'the form changed');
    await page.waitForTimeout(300);
    expect(api.of('send').length, 'never by itself').toBe(1);
    expect(api.of('form').length, 'the form was read again').toBe(2);

    api.desk.topics.shift();
    await sendIt(page).click();
    await chosen(page, 'Topic', 'No topic', 'hidden');
    await has(page, CHANGED);
    await has(page, reads('Priya Naidoo'), 0);
    await has(page, HR_READS);
    await expect(box(page)).toHaveValue(WORDS);
    await sendIt(page).click();
    await expect(h1(page)).toHaveText('Your question is with HR');
    expect(bodies(api, 'send').map((b) => [b.topic_id, b.seen])).toEqual([['leave', 'seen-leave-1'], ['leave', 'seen-leave-2'], ['', 'seen-none-1']]);
  });

  test('the form cannot be read: "Something went wrong", "Try again", no send button without a reader line, and the words stay', async ({ d }) => {
    const { page, api } = d;
    await enter(d.w, P.employee);
    await page.clock.setFixedTime(NOW);
    for (const what of ['error', 'offline'] as const) {
      await away(page);
      api.trouble('form', what);
      await hop(page, NEW);
      await has(page, WRONG);
      await expect(sendIt(page)).toHaveCount(0);
      await box(page).fill('Typed while it was down');
      await press(page, AGAIN).click();
      await ready(page);
      await has(page, WRONG, 0);
      await expect(box(page)).toHaveValue('Typed while it was down');
    }
    // It fails when it is read again after a change.
    await no(page).check();
    api.trouble('send', [409, { error: 'FORM_CHANGED' }]);
    api.trouble('form');
    await sendIt(page).click();
    await has(page, WRONG);
    await expect(sendIt(page)).toHaveCount(0);
    await expect(box(page)).toHaveValue('Typed while it was down');
    await press(page, AGAIN).click();
    await expect(sendIt(page)).toBeVisible();
    await has(page, HR_READS);
  });

  test('a shared phone: after signing out, the next person going back never sees the words, the questions or the private people of the one before', async ({ d }) => {
    const { page, api, w } = d;
    api.desk.questions = [question('q1', { title: 'About Themba' })];
    api.desk.private = { people: [{ name: 'Themba Private', job_title: null, phone: null, email: null, in_hr: false }], outside: null };
    const theirs = emptyDesk();
    theirs.questions = [question('q9', { title: 'Of the second one' })];
    api.per.set(P.other.email, theirs);
    await start(d, MINE);
    await has(page, 'About Themba');
    await hop(page, `${MINE}/q1`);
    await expect(h1(page)).toHaveText('About Themba');
    await hop(page, PRIVATE);
    await expect(words(page, 'Themba Private').first()).toBeVisible();
    await hop(page, NEW, { helpDesk: { sub: w.cognito.subOf(P.employee.email), words: 'Themba again', topic_id: null, after_item: null } });
    await ready(page);
    await expect(box(page)).toHaveValue('Themba again');
    await box(page).fill('Themba again and again');
    await signOutInApp(page);
    if (w.cognito.subOf(P.other.email) === undefined) w.cognito.addAccount(P.other);
    await w.signIn.signInAs(P.other);
    await expect(page).toHaveURL(P.other.lands);
    api.clear();
    const seen = new Set<string>();
    for (let i = 1; i <= 7; i++) {
      await page.goBack({ timeout: 5_000 }).catch(() => null);
      await page.waitForTimeout(450);
      seen.add(new URL(page.url()).pathname);
      expect(await onScreen(page), `${i} back, at ${page.url()}`).not.toMatch(/themba/i);
    }
    expect([...seen], "the history really holds the first person's pages").toEqual(expect.arrayContaining([NEW]));
    expect(api.calls.every((c) => c.email === P.other.email)).toBe(true);
  });
});

// ================================================================================================ AC-17

test.describe('AC-17: "Your question is with HR"', () => {
  test.use({ timezoneId: 'America/New_York' });
  test('once after sending, with the approved lines and South African times; a reload is the question page; "See my questions" goes on', async ({ d }) => {
    const { page, api } = d;
    await start(d, NEW);
    await ready(page);
    await box(page).fill(WORDS);
    await pick(page, 'Topic', 'Letters and certificates');
    await field(page, 'Who is the letter for?').fill('My bank');
    await field(page, 'When do you need it?').fill('15 Jan 2027');
    await radio(page, 'Must it show your pay?', 'Yes').check();
    await no(page).check();
    api.desk.topics.find((t) => t.id === 'letters')!.readers = { hr: true, names: ['Payroll'] };
    await sendIt(page).click();
    await expect(h1(page)).toHaveText('Your question is with HR');
    await expect(h1(page), 'the heading has the focus').toBeFocused();
    await inOrder(page, ['Your question is with HR', 'Sent on Monday 11 January, 09:14', AFTER, 'I need a letter for my bank.', 'Letters and certificates', 'It is for a home loan.', 'Who is the letter for?', 'My bank', 'When do you need it?', 'Must it show your pay?', 'Yes', HR_READS, reads('Payroll'), 'See my questions'], 'as drawn');
    await expect(main(page)).not.toContainText('How many copies?');
    await expect(back(page), 'nothing to type here').toHaveCount(0);
    await fits(page, 'just sent');
    await readable(page, 'just sent');
    expect(api.of('one'), 'no second call').toEqual([]);
    await nowhere(page, 'home loan', 'just sent');

    await page.reload();
    await expect(h1(page)).toHaveText('I need a letter for my bank.');
    await has(page, 'Sent on Monday 11 January, 09:14', 0);
    await expect(back(page)).toBeVisible();
    await tab(page, 'My questions');
  });
  test('it is shown once: on to My questions and Back is the question page', async ({ d }) => {
    const { page } = d;
    await start(d, NEW);
    await ready(page);
    await box(page).fill('Short one');
    await no(page).check();
    await sendIt(page).click();
    await expect(h1(page)).toHaveText('Your question is with HR');
    await press(page, 'See my questions').click();
    await expect(page).toHaveURL(MINE);
    await has(page, 'Short one');
    await page.goBack();
    await expect(h1(page)).toHaveText('Short one');
    await expect(back(page)).toBeVisible();
  });
});

// ================================================================================================ AC-18

const LIST = (): Question[] => [
  question('w', { title: 'With HR one', topic: 'Pay and payslips', asked_at: '2027-01-08T08:00:00.000Z', changed_at: '2027-01-08T08:00:00.000Z' }),
  question('r', { title: 'Replied one', state: 'EMPLOYEE', hr_last: 'reply', changed_at: '2027-01-12T08:30:00.000Z' }),
  question('k', { title: 'Asked back one', state: 'EMPLOYEE', hr_last: 'ask', changed_at: '2027-01-11T08:30:00.000Z' }),
  question('s', { title: 'Sorted one', state: 'CLOSED', closed_by: 'asker', asked_at: '2026-12-10T08:00:00.000Z', changed_at: '2026-12-18T08:00:00.000Z' }),
  question('c', { title: 'Closed one', state: 'CLOSED', closed_by: 'hr', asked_at: '2026-12-01T08:00:00.000Z', changed_at: '2026-12-14T22:30:00.000Z' }),
];
const card = (page: Page, title: string): Locator => main(page).locator('a').filter({ hasText: title });

test.describe('AC-18: My questions', () => {
  test('every state with its words, icon and day; changes to my details among them; open first, newest on top; no cancelled one', async ({ d }) => {
    const { page, api } = d;
    api.desk.questions = LIST();
    api.desk.changes = [change('c-wait', { created_at: '2027-01-10T08:00:00.000Z' }), change('c-yes', { request_type: 'legal_name', status: 'approved', created_at: '2026-12-15T08:00:00.000Z', decided_at: '2026-12-16T08:00:00.000Z' }), change('c-no', { request_type: 'tax_number', status: 'declined', decided_at: '2026-12-13T08:00:00.000Z', created_at: '2026-12-12T08:00:00.000Z', reason: 'The proof is not clear' }), change('c-off', { request_type: 'id_number', status: 'cancelled' })];
    await start(d, MINE);
    await expect(h1(page)).toHaveText('My questions');
    await tab(page, 'My questions');
    const TITLES = ['Replied one', 'Asked back one', 'Your bank account change', 'With HR one', 'Sorted one', 'Your legal name change', 'Closed one', 'Your tax number change'];
    await inOrder(page, ['What you asked HR, and changes you asked for.', ...TITLES], 'open first, then the newest');
    const LOOK: [string, string, string, string | null, string][] = [
      ['With HR one', 'With HR', 'Asked on Friday 8 January', 'circle-dashed', `${MINE}/w`], ['Replied one', 'HR replied', 'Replied Tuesday 12 January', 'message-square', `${MINE}/r`], ['Asked back one', 'Waiting for you', 'HR asked on Monday 11 January', 'clock', `${MINE}/k`],
      ['Sorted one', 'Sorted', 'Closed 18 December 2026', 'circle-check', `${MINE}/s`], ['Closed one', 'Closed', 'Closed 15 December 2026', 'circle-check', `${MINE}/c`], ['Your bank account change', 'With HR', 'Asked on Sunday 10 January', 'circle-dashed', '/me/requests/c-wait'],
      ['Your legal name change', 'Approved', 'Approved 16 Dec', null, '/me/requests/c-yes'], ['Your tax number change', 'Declined', 'The proof is not clear', null, '/me/requests/c-no'],
    ];
    for (const [title, lozenge, line, icon, href] of LOOK) {
      const c = card(page, title);
      await expect(c, title).toHaveCount(1);
      await expect(c.getByText(lozenge, { exact: true }).first(), `${title}: ${lozenge}`).toBeVisible();
      await expect(c, title).toContainText(line);
      await expect(c).toHaveAttribute('href', href);
      if (icon) expect(await drawsIcon(c.locator('pp-lozenge'), icon), `${title}: ${icon}`).toBe(true);
    }
    for (const t of ['Your bank account change', 'Your legal name change']) await expect(card(page, t)).toContainText('Change to my details');
    await expect(card(page, 'With HR one')).toContainText('Pay and payslips');
    await expect(card(page, 'Replied one')).not.toContainText('Change to my details');
    await expect(main(page)).not.toContainText('ID number');
    await expect(press(page, 'Ask HR a question')).toHaveAttribute('href', NEW);
    await fits(page, 'My questions');
    await readable(page, 'My questions');
    await card(page, 'Replied one').click();
    await expect(page).toHaveURL(`${MINE}/r`);
  });

  test('either call failing leaves the other\'s cards, and is never "No questions yet"; "Try again" asks only for what failed', async ({ d }) => {
    const { page, api } = d;
    api.desk.questions = LIST().slice(0, 1);
    api.desk.changes = [change('c1')];
    await start(d, HOME);
    for (const [bad, there, gone] of [['list', 'Your bank account change', 'With HR one'], ['changes', 'With HR one', 'Your bank account change']] as const) {
      for (const what of ['error', 'offline'] as const) {
        api.trouble(bad, what);
        await hop(page, MINE);
        await has(page, WRONG);
        await has(page, there);
        await has(page, gone, 0);
        await has(page, 'No questions yet', 0);
        await expect(press(page, 'Ask HR a question')).toBeVisible();
        await fits(page, `${bad} failed`);
        api.clear();
        await press(page, AGAIN).click();
        await has(page, gone);
        await has(page, WRONG, 0);
        expect(api.calls.map((c) => c.name)).toEqual([bad]);
        await away(page);
      }
    }
    api.desk = emptyDesk();
    api.trouble('list');
    await hop(page, MINE);
    await has(page, WRONG);
    await has(page, 'No questions yet', 0);
  });

  test('nothing yet: "No questions yet" and the button; only a cancelled change is nothing too; not while it loads', async ({ d }) => {
    const { page, api } = d;
    api.desk.changes = [change('c1', { status: 'cancelled' })];
    await start(d, HOME);
    api.hold('list');
    await hop(page, MINE);
    await expect.poll(() => api.waiting()).toBe(1);
    await page.waitForTimeout(300);
    await has(page, 'No questions yet', 0);
    api.letGo();
    await has(page, 'No questions yet');
    await fits(page, 'no questions');
    await press(page, 'Ask HR a question').click();
    await expect(page).toHaveURL(NEW);
  });

  test('without the employee role no change request call is made, and the questions show', async ({ d }) => {
    const { page, api } = d;
    api.desk.questions = LIST().slice(0, 1);
    await start(d, MINE, P.manager);
    await has(page, 'With HR one');
    await page.waitForTimeout(300);
    expect(api.of('changes')).toEqual([]);
    await has(page, WRONG, 0);
  });
});

// ================================================================================================ AC-19

const open = async (d: Set_, q: Question, path = `${MINE}/${q.id}`): Promise<void> => {
  d.api.desk.questions = [q];
  await away(d.page);
  d.api.clear();
  await hop(d.page, path);
  await expect(h1(d.page)).toHaveText(q.title);
};
const BOTH = { hr: true, names: ['Johan Visser'] };
const choice = (page: Page, name: 'Yes, sorted' | 'Not sorted'): Locator => main(page).getByRole('button', { name, exact: true }).or(main(page).getByRole('radio', { name, exact: true }));
const sendBack = (page: Page): Locator => main(page).getByRole('button', { name: 'Send', exact: true });

test.describe('AC-19: one question', () => {
  test('in each state, closed too: the messages, the right controls and who can read it; HTML shows as text; the tab name tells nothing', async ({ d }) => {
    const { page } = d;
    const HTML = '<b>bold</b> <img src="x" onerror="document.title=\'taken\'"> &amp; {{ 1 + 1 }}';
    const more = { title: 'About my illness', topic: 'Leave and sick days', readers: BOTH, extra: [{ id: 'who', label: 'Who is the letter for?', kind: 'text', value: 'My doctor' }] };
    const mine = { id: 'm1', side: 'asker' as const, name: 'Zodwa Ngcobo', at: SENT_AT, words: 'First line.\nSecond line.' };
    await start(d, HOME);

    await open(d, question('q1', { ...more, after_send: AFTER, messages: [mine] }));
    await inOrder(page, ['About my illness', 'Leave and sick days', 'Messages', 'Zodwa Ngcobo', 'asked', 'First line. Second line.'], 'with HR');
    await inOrder(page, [HR_READS, reads('Johan Visser'), 'Write back to HR', 'Send'], 'who reads it stands above the box');
    await inOrder(page, ['Messages', 'First line.', 'Who is the letter for?', 'My doctor'], 'the extra answers under the first message');
    await expect(main(page)).toContainText('Mon 11 Jan, 09:14');
    await has(page, AFTER);
    await has(page, 'Is this sorted?', 0);
    await expect(words(page, 'First line.\nSecond line.')).toHaveCSS('white-space', /pre/);
    await tab(page, 'My questions');
    const crumbs = main(page).locator('nav[aria-label="Breadcrumb"] a');
    expect(await crumbs.evaluateAll((as) => as.map((a) => [a.textContent!.trim(), a.getAttribute('href')]))).toEqual([['My questions', MINE]]);
    await fits(page, 'with HR');
    await readable(page, 'with HR');

    await open(d, question('q2', { ...more, state: 'EMPLOYEE', hr_last: 'reply', messages: [mine, hrSaid(HTML), hrSaid('And more.', '2027-01-12T09:00:00.000Z', 'hr2')] }));
    await inOrder(page, ['Zodwa Ngcobo', 'asked', 'Second line.', 'Lerato Mokoena', 'replied', HTML, 'Lerato Mokoena', 'And more.'], 'HR replied');
    await expect(main(page)).toContainText('Tue 12 Jan, 10:30');
    await expect(main(page).locator('b:has-text("bold"), img[src="x"]')).toHaveCount(0);
    await inOrder(page, ['Is this sorted?', 'Yes, sorted', 'Not sorted'], 'the question is theirs');
    await inOrder(page, [HR_READS, reads('Johan Visser'), 'Write back to HR'], 'who reads it');
    await has(page, AFTER, 0);
    await tab(page, 'My questions');
    await fits(page, 'HR replied');
    await readable(page, 'HR replied');

    for (const closed_by of ['asker', 'hr'] as const) {
      await open(d, question(`q-${closed_by}`, { ...more, state: 'CLOSED', closed_by, readers: { hr: false, names: ['Priya Naidoo'] } }));
      await has(page, 'Is this sorted?', 0);
      await has(page, reads('Priya Naidoo'));
      await has(page, HR_READS, 0);
      await expect(back(page)).toBeVisible();
      await expect(sendBack(page)).toBeVisible();
      await fits(page, `closed by ${closed_by}`);
    }
    await open(d, question('q-none', { state: 'CLOSED', closed_by: 'asker', readers: { hr: false, names: [] } }));
    await expect(main(page)).not.toContainText('read this question');
  });

  test('writing back: words are needed, two taps send one, the message and the new line show; a closed one opens again', async ({ d }) => {
    const { page, api } = d;
    await start(d, HOME);
    for (const [what, q] of [['with HR', question('q1', { after_send: AFTER })], ['closed', question('q2', { state: 'CLOSED', closed_by: 'hr' })]] as const) {
      await open(d, q);
      await sendBack(page).click();
      await under(page, back(page), REQUIRED, `${what}, no words`);
      await expect(back(page)).toBeFocused();
      await back(page).fill('a'.repeat(4001));
      await sendBack(page).click();
      await under(page, back(page), TOO_LONG, what);
      expect(api.of('reply')).toEqual([]);
      await back(page).fill('One more\nthing');
      await nowhere(page, 'One more', what);
      api.trouble('reply');
      await sendBack(page).click();
      await has(page, NOT_SENT);
      await expect(back(page)).toHaveValue('One more\nthing');
      api.hold('reply');
      await sendBack(page).dblclick();
      await expect.poll(() => api.waiting()).toBe(1);
      await page.waitForTimeout(300);
      api.letGo();
      await inOrder(page, ['Zodwa Ngcobo', 'asked', `Words of ${q.id}`, 'One more thing', AFTER], `${what}: it is there, and with HR`);
      await expect(back(page)).toHaveValue('');
      await has(page, NOT_SENT, 0);
      const sent = bodies(api, 'reply');
      expect(sent.map((b) => [b.words, b.seen]), `${what}: one failed, one sent`).toEqual([['One more\nthing', `readers-${q.id}-1`], ['One more\nthing', `readers-${q.id}-1`]]);
      expect(new Set(sent.map((b) => b.request_id)).size, 'a retry keeps the request').toBe(1);
      expect(sent[0].request_id).toMatch(ID);
      await back(page).fill('One more\nthing');
      await sendBack(page).click();
      await expect.poll(() => api.of('reply').length).toBe(3);
      expect(bodies(api, 'reply')[2].request_id === sent[0].request_id, 'the same words again are a new message').toBe(false);
    }
  });

  test('AC-10 "Yes, sorted" and "Not sorted", with and without words; "Not sorted" may go without', async ({ d }) => {
    const { page, api } = d;
    const start_ = () => question('q1', { state: 'EMPLOYEE', hr_last: 'reply', version: 4, messages: [question('q1').messages[0]!, hrSaid('It is ready.')] });
    await start(d, HOME);
    for (const [name, outcome] of [['Yes, sorted', 'sorted'], ['Not sorted', 'not_sorted']] as const) {
      for (const text of ['', 'Thank you']) {
        await open(d, start_());
        await choice(page, name).click();
        if (text) await back(page).fill(text);
        await sendBack(page).click();
        await has(page, 'Is this sorted?', 0);
        expect(api.of('reply')).toEqual([]);
        const [b] = bodies(api, 'outcome');
        expect(b).toMatchObject({ outcome, ...(outcome === 'sorted' ? { version: 4 } : {}), ...(text ? { words: text, seen: 'readers-q1-1' } : {}) });
        expect(b.words ?? '', name).toBe(text);
        expect(b.request_id).toMatch(ID);
        if (outcome === 'sorted') await has(page, AFTER, 0); else await has(page, AFTER);
        if (text) await expect(main(page)).toContainText('Thank you');
      }
    }
    await open(d, start_());
    await sendBack(page).click();
    await page.waitForTimeout(300);
    expect(api.of('reply', 'outcome'), 'nothing chosen and nothing typed: nothing is sent').toEqual([]);
    await choice(page, 'Yes, sorted').click();
    api.hold('outcome');
    await sendBack(page).dblclick();
    await expect.poll(() => api.waiting()).toBe(1);
    await page.waitForTimeout(300);
    expect(api.of('outcome').length, 'two taps, one call').toBe(1);
  });

  test('AC-10, AC-7 HR replied, or somebody new can read it, while the page was open: the new words show, the typed ones and the choice stay, and the person sends again', async ({ d }) => {
    const { page, api } = d;
    await start(d, HOME);
    const q = question('q1', { state: 'EMPLOYEE', hr_last: 'reply', messages: [question('q1').messages[0]!, hrSaid('It is ready.')] });
    await open(d, q);
    await choice(page, 'Yes, sorted').click();
    await back(page).fill('Thank you');
    q.messages.push(hrSaid('Wait, one more thing.', '2027-01-13T06:30:00.000Z', 'hr2'));
    q.version = 2;
    await sendBack(page).click();
    await has(page, CHANGED, 2); // NH-563 (child lock nh-465.3): the line stands under the buttons and beside "Send"
    await expect(main(page)).toContainText('Wait, one more thing.');
    await expect(back(page)).toHaveValue('Thank you');
    await expect.poll(() => choice(page, 'Yes, sorted').evaluate((e) => e.getAttribute('aria-pressed') ?? e.getAttribute('aria-checked') ?? String((e as HTMLInputElement).checked)), { message: 'the choice stays' }).toBe('true');
    await fits(page, 'changed');
    Object.assign(q, { version: 3, readers: BOTH, seen: 'readers-q1-2' });
    await sendBack(page).click();
    await has(page, reads('Johan Visser'));
    await has(page, CHANGED, 2); // NH-563 (child lock nh-465.3): the line stands under the buttons and beside "Send"
    await expect(back(page)).toHaveValue('Thank you');
    await page.waitForTimeout(300);
    expect(api.of('outcome').length, 'never by itself').toBe(2);
    await sendBack(page).click();
    await has(page, 'Is this sorted?', 0);
    await has(page, CHANGED, 0);
    expect(bodies(api, 'outcome').map((b) => [b.version, b.seen])).toEqual([[1, 'readers-q1-1'], [2, 'readers-q1-1'], [3, 'readers-q1-2']]);

    const w = question('q2', { after_send: AFTER });
    await open(d, w);
    await back(page).fill('More words');
    Object.assign(w, { readers: BOTH, seen: 'readers-q2-2', version: 2 });
    await sendBack(page).click();
    await has(page, CHANGED);
    await has(page, reads('Johan Visser'));
    await expect(back(page)).toHaveValue('More words');
    await sendBack(page).click();
    await expect(back(page)).toHaveValue('');
    expect(bodies(api, 'reply').map((b) => b.seen)).toEqual(['readers-q2-1', 'readers-q2-2']);
  });

  test('not there: "Something went wrong" and a way to My questions; another failure can be tried again; from one question to the next nothing typed goes along', async ({ d }) => {
    const { page, api } = d;
    await start(d, HOME);
    await hop(page, `${MINE}/gone`);
    await has(page, WRONG);
    await tab(page, 'My questions');
    await expect(main(page).locator(`a[href="${MINE}"]:not(nav a)`).filter({ visible: true }), 'a way on besides the breadcrumb').not.toHaveCount(0);
    await expect(back(page)).toHaveCount(0);
    await fits(page, 'not there');
    for (const what of ['error', 'offline'] as const) {
      await away(page);
      api.desk.questions = [question('q1'), question('q2')];
      api.trouble('one', what);
      await hop(page, `${MINE}/q1`);
      await has(page, WRONG);
      await press(page, AGAIN).click();
      await expect(h1(page)).toHaveText('Question q1');
    }
    await back(page).fill('For the first one');
    await hop(page, `${MINE}/q2`);
    await expect(h1(page)).toHaveText('Question q2');
    await expect(back(page)).toHaveValue('');
    await expect(main(page)).not.toContainText('Words of q1');
  });
});

// ================================================================================================ AC-20

const LERATO = { name: 'Lerato Mokoena', job_title: 'Owner', phone: '011 555 0100', email: 'lerato@made.example', in_hr: false };
const CCMA = ['Someone outside the company', 'The CCMA gives free advice on problems at work.', 'Go to the CCMA website'];
const SPEAK = 'Speak to one of these people. You do not have to type anything here.';

test.describe('AC-20: Something private', () => {
  test('the approved words, a phone link, a bare email link, the fixed CCMA link, and no field to type in', async ({ d }) => {
    const { page, api } = d;
    api.desk.private.people = [LERATO, { name: 'Sipho Dube', job_title: 'HR manager', phone: null, email: null, in_hr: true }];
    await start(d, PRIVATE);
    await expect(h1(page)).toHaveText('Something private');
    await tab(page, 'Something private');
    await inOrder(page, ['Something private', SPEAK, 'Lerato Mokoena', 'Owner', 'not in HR', '011 555 0100', 'Email Lerato', 'Sipho Dube', 'HR manager', ...CCMA], 'as drawn');
    expect((await textOf(page)).split('not in HR').length - 1, 'only for the one who is not').toBe(1);
    const crumbs = main(page).locator('nav[aria-label="Breadcrumb"] a');
    expect(await crumbs.evaluateAll((as) => as.map((a) => [a.textContent!.trim(), a.getAttribute('href')]))).toEqual([['Ask HR', HOME]]);
    expect((await main(page).locator('a[href^="tel:"]').evaluateAll((as) => as.map((a) => a.getAttribute('href')!.replace(/[\s%20-]/g, '')))), 'the phone number can be tapped').toEqual(['tel:0115550100'.replace(/[\s%20-]/g, '')]);
    expect(await main(page).locator('a[href^="mailto:"]').evaluateAll((as) => as.map((a) => [a.textContent!.trim(), a.getAttribute('href')])), 'no subject and no text').toEqual([['Email Lerato', 'mailto:lerato@made.example']]);
    const site = main(page).locator('a').filter({ hasText: 'Go to the CCMA website' });
    expect(await site.evaluate((a) => [(a as HTMLAnchorElement).href.replace(/\/$/, ''), a.getAttribute('target'), (a.getAttribute('rel') ?? '').split(' ').sort().join(' ')])).toEqual(['https://www.ccma.org.za', '_blank', 'noopener noreferrer']);
    await expect(main(page).locator('input, textarea, select, [contenteditable], [role="textbox"], [role="searchbox"], [role="combobox"]'), 'no box to type in').toHaveCount(0);
    await fits(page, 'Something private');
    await readable(page, 'Something private');
    expect(api.calls.map((c) => c.name), 'one call, and nothing is reported').toEqual(['private']);
  });
  test('nobody named yet; neither; no outside route; a failure guesses nothing', async ({ d }) => {
    const { page, api } = d;
    await start(d, PRIVATE);
    await inOrder(page, ['Something private', 'Nobody yet', ...CCMA], 'nobody named yet');
    await has(page, SPEAK, 0);
    const again = async () => { await away(page); await hop(page, PRIVATE); await expect(h1(page)).toHaveText('Something private'); };
    api.desk.private = { people: [], outside: null };
    await again();
    await has(page, 'Nobody yet');
    for (const t of [SPEAK, ...CCMA]) await expect(main(page)).not.toContainText(t);
    api.desk.private = { people: [LERATO], outside: null };
    await again();
    await has(page, SPEAK);
    await expect(main(page)).not.toContainText('CCMA');
    await has(page, 'Nobody yet', 0);
    for (const what of ['error', 'offline'] as const) {
      api.trouble('private', what);
      await again();
      await has(page, WRONG);
      await expect(main(page)).not.toContainText('CCMA');
      await has(page, 'Nobody yet', 0);
      await has(page, SPEAK, 0);
      await fits(page, 'the private page failed');
      await press(page, AGAIN).click();
      await has(page, SPEAK);
      await has(page, WRONG, 0);
    }
  });
});

// ================================================================================================ AC-21

test.describe('AC-21: long words, the keyboard', () => {
  test('4,000 characters without a space, and long names, stay on the screen on every page', async ({ d }) => {
    const { page, api } = d;
    const long = 'Onregmatigeafwesigheidsverlofaansoekvorm'.repeat(100);
    const who = 'Nomathemba-Lindokuhle van der Merwe-Hlongwane';
    const name = who.replaceAll(' ', '').repeat(3);
    const q = question('q1', { title: `${long.slice(0, 59)}…`, topic: name, readers: { hr: true, names: [name, 'Payroll'] }, state: 'EMPLOYEE', hr_last: 'reply', extra: [{ id: 'more', label: name, kind: 'long_text', value: long.slice(0, 2000) }], messages: [{ id: 'm1', side: 'asker', name, at: SENT_AT, words: long }, { ...hrSaid(long), name }] });
    api.desk.questions = [q];
    api.desk.topics = [topic('t', name, { readers: { hr: true, names: [name] }, extra_questions: [{ id: 'a', label: name, kind: 'text', required: false }] })];
    api.desk.private.people = [{ ...LERATO, name: who, job_title: name, email: `${name}@made.example` }];
    await start(d, `${MINE}/q1`);
    await expect(h1(page)).toHaveText(q.title);
    await fits(page, 'one question');
    await hop(page, MINE);
    await expect(card(page, q.title)).toBeVisible();
    await fits(page, 'My questions');
    await hop(page, PRIVATE);
    await expect(words(page, who).first()).toBeVisible();
    await fits(page, 'Something private');
    await hop(page, NEW);
    await ready(page);
    await box(page).fill(long);
    await pick(page, 'Topic', name);
    await no(page).check();
    await expect(sendIt(page)).toBeVisible();
    await fits(page, 'the form');
    await sendIt(page).click();
    await expect(h1(page)).toHaveText('Your question is with HR');
    await fits(page, 'just sent');
  });
  test('with the keyboard alone: a question is written, the choice is made and it is sent', async ({ d }) => {
    const { page, api } = d;
    await start(d, NEW);
    await ready(page);
    await box(page).focus();
    await page.keyboard.type('By keyboard');
    const focused = () => page.evaluate(() => { const e = document.activeElement as HTMLInputElement; return e?.type === 'radio' || e?.getAttribute('role') === 'radio' ? 'radio' : (e?.textContent ?? '').trim(); });
    for (let i = 0; i < 6 && (await focused()) !== 'radio'; i++) await page.keyboard.press('Tab');
    await page.keyboard.press('Space');
    await expect(no(page)).toBeChecked();
    await expect(sendIt(page)).toBeVisible();
    for (let i = 0; i < 6 && (await focused()) !== 'Send to HR'; i++) await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    await expect(h1(page)).toHaveText('Your question is with HR');
    await expect(h1(page)).toBeFocused();
    expect(bodies(api, 'send').map((b) => b.words)).toEqual(['By keyboard']);
  });
});

// ================================================================================================ added after the lock check, round 1

test.describe('What was typed', () => {
  test('AC-16 after "Yes" the words are gone for good: changing to "No" brings back neither the words nor the extra answers', async ({ d }) => {
    const { page, api } = d;
    await start(d, NEW);
    await ready(page);
    await box(page).fill('my boss themba shouts at me');
    await pick(page, 'Topic', 'Letters and certificates');
    await field(page, 'Who is the letter for?').fill('Themba');
    await yes(page).check();
    await no(page).check();
    await expect(box(page)).toHaveValue('');
    await pick(page, 'Topic', 'Letters and certificates');
    await expect(field(page, 'Who is the letter for?')).toHaveValue('');
    expect(await onScreen(page)).not.toMatch(/themba/i);
    expect(api.of('send')).toEqual([]);
  });
  test('AC-7 the form changed: the extra answers stay too, and go along the second time', async ({ d }) => {
    const { page, api } = d;
    await start(d, NEW);
    await ready(page);
    await box(page).fill('A letter');
    await pick(page, 'Topic', 'Letters and certificates');
    await field(page, 'Who is the letter for?').fill('My bank');
    await field(page, 'When do you need it?').fill('15 Jan 2027');
    await no(page).check();
    Object.assign(api.desk.topics.find((t) => t.id === 'letters')!, { readers: { hr: true, names: ['Priya Naidoo'] }, seen: 'seen-letters-2' });
    await sendIt(page).click();
    await has(page, CHANGED);
    await expect(field(page, 'Who is the letter for?')).toHaveValue('My bank');
    await sendIt(page).click();
    await expect(h1(page)).toHaveText('Your question is with HR');
    expect(bodies(api, 'send').map((b) => b.extra)).toEqual([{ who: 'My bank', when: '2027-01-15' }, { who: 'My bank', when: '2027-01-15' }]);
  });
  test('AC-16 typed words are never written to the log of the browser', async ({ d }) => {
    const { page, api } = d;
    const log: string[] = [];
    page.on('console', (m) => log.push(m.text()));
    page.on('console', (m) => { for (const a of m.args()) void a.jsonValue().then((v) => log.push(JSON.stringify(v))).catch(() => undefined); });
    await start(d, NEW);
    await ready(page);
    await box(page).fill('themba one');
    await no(page).check();
    api.trouble('send');
    await sendIt(page).click();
    await has(page, NOT_SENT);
    await sendIt(page).click();
    await expect(h1(page)).toHaveText('Your question is with HR');
    await page.waitForTimeout(200);
    expect(log.join('\n')).not.toMatch(/themba/i);
  });
  test('AC-10, AC-7 HR replied and the question cannot be read again at once: after "Try again" the typed words are still there', async ({ d }) => {
    const { page, api } = d;
    await start(d, HOME);
    const q = question('q1', { state: 'EMPLOYEE', hr_last: 'reply' });
    await open(d, q);
    await back(page).fill('Thank you');
    Object.assign(q, { readers: BOTH, seen: 'readers-q1-2', version: 2 });
    api.trouble('one');
    await sendBack(page).click();
    await has(page, WRONG);
    await press(page, AGAIN).click();
    await has(page, reads('Johan Visser'));
    await expect(back(page)).toHaveValue('Thank you');
  });
});

export type { Seen };
void HR_ONLY;
