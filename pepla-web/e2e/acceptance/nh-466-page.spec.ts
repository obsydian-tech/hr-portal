import type { Page } from '@playwright/test';
import { ON_DEV, expect } from './support/fixtures';
import { signOutInApp } from './support/nh-459/world';
import { drawsIcon } from './support/rec-ui/harness';
import {
  COMPANY, LIST, P, W, at, card, choose, chosen, colleague, colleagueNote, dialog, field, fits, folk, go, h1, hop, inOrder, isChosen, item, link, list, main, nowhere, offered, onScreen, options, press, readable, ready, saysAt, squeeze, tab, table, tappable, test,
  textOf, titles, who, words, type Server,
} from './support/nh-466/page';
import { A, LEAVE, LETTERS, WHO, answered, assign, by, close, crew, hrSaid, limit, noteRow, openedRow, q, reply as replyAs, request, standIns, type Q } from './support/nh-466/world';
import type { Row } from './support/nh-458/world';

/**
 * NH-466 (HD-09, red) · HR answers questions: the list, one question, sending, the two drawers and closing, at 1280 and at 390 (AC-19 to AC-23).
 * The server's own criteria are in nh-466.spec.ts. Spec: onboarding-cards/specs/NH-466.md. Choices where it is silent: cards/nh-466.md (T-466.n).
 * The pages talk to the real help desk function of this tree on a stand-in AWS (support/nh-466/page.ts). It is Monday 11 January 2027, 09:14.
 */
test.beforeEach(() => { test.skip(ON_DEV, 'Runs before merge, with the stand-in.'); });
const wide = (page: Page): boolean => page.viewportSize()!.width >= 1000;
/** A question in the state HR left it in. */
const withEmployee = (id = 'q1', more: Q = {}): Row[] => [...q(id, { state: 'EMPLOYEE', changed: '2027-01-09T09:30:00.000Z', version: 2, ...more }), hrSaid(id, '2027-01-09T09:30:00.000Z', 'We are looking into it.')];
const shut = (id = 'q1', more: Q = {}): Row[] => [...q(id, { state: 'CLOSED', changed: '2027-01-10T08:00:00.000Z', version: 3, ...more }), hrSaid(id, '2027-01-09T09:30:00.000Z', 'We are looking into it.')];
const reply = (page: Page) => field(main(page), W.yourReply);
const send = (page: Page) => press(main(page), W.sendReply);
const messages = (page: Page) => card(page, W.messages);
const SECRET = 'Quokka77 sick note';

// ================================================================================================ AC-19: the list
/** Six waiting, two with the employee, two closed; today is Monday 11 January. */
const DESK = (): Row[] => [
  ...answered({ pay: [by.name('named-a')], letters: [by.group('g1')] }), ...crew({ g1: [['member-a']] }),
  ...q('late5', { at: '2027-01-01T08:00:00.000Z', reply_by: '2027-01-06', words: 'My payslip is short' }), ...q('late1', { at: '2027-01-04T08:00:00.000Z', reply_by: '2027-01-10', topic: LETTERS, asker: 'zodwa-a', words: 'Letter for my bank' }),
  ...q('today', { at: '2027-01-05T08:00:00.000Z', reply_by: '2027-01-11', topic: LEAVE, words: 'Leave next year' }), ...q('open', { at: '2027-01-06T08:00:00.000Z', reply_by: '2027-01-13', topic: null, handed: 'handed-a', words: 'My boots are worn' }),
  ...q('gone', { at: '2027-01-07T08:00:00.000Z', reply_by: '2027-01-14', handed: 'left-a', words: 'Who has my file' }), ...q('shut-in', { at: '2027-01-08T08:00:00.000Z', reply_by: '2027-01-15', topic: LEAVE, limit: ['hr-a'], words: 'About my doctor' }),
  ...withEmployee('emp1', { at: '2026-12-20T08:00:00.000Z', words: 'Overtime on Sunday' }), ...withEmployee('emp2', { at: '2026-12-21T08:00:00.000Z', changed: '2027-01-10T23:30:00.000Z', words: 'My new address' }),
  ...shut('done1', { at: '2026-12-10T08:00:00.000Z', changed: '2027-01-03T08:00:00.000Z', words: 'Old question' }), ...shut('done2', { at: '2026-12-11T08:00:00.000Z', changed: '2027-01-08T08:00:00.000Z', words: 'Newer question' }),
];
const HR_TAB = ['My payslip is short', 'Letter for my bank', 'Leave next year', 'My boots are worn', 'Who has my file', `About my doctor${W.W2}`];
const TABS = ['Waiting for HR', 'Waiting for the employee', 'Closed'] as const;
const many = (n: number, words = 'Question number'): Row[] => Array.from({ length: n }, (_x, i) => q(`n${String(i).padStart(4, '0')}`, { at: new Date(Date.UTC(2027, 0, 1, 8) + i * 60_000).toISOString(), words: `${words} ${i}` })).flat();

test.describe('AC-19: the list', () => {
  test('NH-466 AC-19 The questions that wait for HR, as drawn: every kind of cell, the counts, the longest wait first', async ({ page, w, s }) => {
    await go(w, s, LIST, DESK());
    await expect(h1(page)).toHaveText(W.title);
    const [sipho, zodwa] = [who('sipho-a'), who('zodwa-a')];
    await expect.poll(() => table(page).then((r) => r.map((c) => c.map(squeeze)))).toEqual([
      [HR_TAB[0], sipho, 'Topic pay', who('named-a'), 'Fri 1 Jan', W.W13(5)], [HR_TAB[1], zodwa, 'Topic letters', 'Crew g1 a', 'Mon 4 Jan', W.late1], [HR_TAB[2], sipho, 'Topic leave', W.everyone, 'Tue 5 Jan', W.today],
      [HR_TAB[3], sipho, W.noTopic, who('handed-a'), 'Wed 6 Jan', 'Wed 13 Jan'], [HR_TAB[4], sipho, 'Topic pay', W.nobody, 'Thu 7 Jan', 'Thu 14 Jan'], [HR_TAB[5], sipho, 'Topic leave', W.W2, 'Fri 8 Jan', 'Fri 15 Jan'],
    ]);
    await expect(words(main(page), W.waiting(6))).toBeVisible();
    for (const [i, n] of ['6', '2', ''].entries()) expect(squeeze((await main(page).getByRole('tab').nth(i).textContent())!).replace(TABS[i]!, '').trim(), `the count of "${TABS[i]}"`).toBe(n);
    expect(await main(page).locator('table thead th').evaluateAll((ths) => ths.map((t) => t.textContent!.trim()))).toEqual([...W.columns]);
    await expect(page).toHaveTitle(`${W.title} · ${COMPANY}`);
    const row = (title: string) => main(page).locator('table tbody tr').filter({ hasText: title });
    expect(await drawsIcon(row('About my doctor').locator('.pp-lozenge'), 'lock'), 'the lock on a limited question').toBe(true);
    await expect(row('My payslip').locator('.pp-lozenge--danger')).toHaveText(W.W13(5));
    await expect(row('Leave next year').locator('.pp-lozenge--warning')).toHaveText(W.today);
    await expect(row('My boots').locator('.pp-lozenge'), 'an ordinary date is no warning').toHaveCount(0);
    await expect(main(page).getByRole('navigation', { name: /pages$/i }), 'one page only').toHaveCount(0);
    if (!wide(page)) await expect(row('My boots').locator('[data-label="Reply by"]'), 'on a phone each cell says what it is').toHaveCount(1);
    await link(main(page), 'My boots are worn').click();
    await expect(page).toHaveURL(at('open'));
    await ready(page, 'My boots are worn');
    await expect(page, 'the tab name says nothing about the question').toHaveTitle(`${W.title} · ${COMPANY}`);
  });

  test('NH-466 AC-19 The other two tabs: who waits longest first, the newest closed first, and the last column by its own name', async ({ page, w, s }) => {
    await go(w, s, LIST, DESK());
    await expect.poll(() => titles(page)).toEqual(HR_TAB);
    await tab(page, TABS[1]).click();
    await expect.poll(() => table(page).then((r) => r.map((c) => [c[0], c[4], c[5]]))).toEqual([['Overtime on Sunday', expect.stringContaining('Sun 20 Dec'), 'Sat 9 Jan'], ['My new address', expect.stringContaining('Mon 21 Dec'), 'Mon 11 Jan']]);
    await expect(main(page).locator('table thead th').last()).toHaveText(W.W1.employee);
    await expect(page).toHaveURL(/[?&]tab=employee/);
    await expect(main(page).getByText(/Late by|^Today$/), 'nothing is late while the employee has it').toHaveCount(0);
    await tab(page, TABS[2]).click();
    await expect.poll(() => table(page).then((r) => r.map((c) => [c[0], c[5]]))).toEqual([['Newer question', 'Fri 8 Jan'], ['Old question', 'Sun 3 Jan']]);
    await expect(main(page).locator('table thead th').last()).toHaveText(W.W1.closed);
    await expect(words(main(page), W.waiting(6)), 'the counts do not change with the tab').toBeVisible();
    await page.reload();
    await expect.poll(() => titles(page), 'the tab is in the address').toEqual(['Newer question', 'Old question']);
    await expect(tab(page, TABS[2])).toHaveAttribute('aria-selected', 'true');
  });

  test('NH-466 AC-19 Topic and "Answered by" narrow the list, alone and together, stand in the address, and Back takes them away', async ({ page, w, s }) => {
    await go(w, s, LIST, DESK());
    await expect.poll(() => titles(page)).toEqual(HR_TAB);
    const [topic, answerer] = [list(main(page), W.topic), list(main(page), W.answeredBy)];
    expect(await chosen(topic)).toBe(W.allTopics);
    expect(await chosen(answerer)).toBe(W.anyone);
    expect((await options(topic)).slice(1).sort(), 'the topics found in this tab').toEqual([W.noTopic, 'Topic leave', 'Topic letters', 'Topic pay']);
    expect((await options(answerer)).slice(1).sort(), 'the people and groups found in this tab').toEqual(['Crew g1 a', who('handed-a'), who('named-a')].sort());
    await topic.selectOption({ label: 'Topic pay' });
    await expect.poll(() => titles(page)).toEqual([HR_TAB[0], HR_TAB[4]]);
    await answerer.selectOption({ label: who('named-a') });
    await expect.poll(() => titles(page)).toEqual([HR_TAB[0]]);
    const address = new URL(page.url()).searchParams;
    expect([address.get('topic'), address.get('answered_by')], 'both in the address').toEqual(['pay', 'person:named-a']);
    await expect(words(main(page), W.waiting(6)), 'the count is of all of them').toBeVisible();
    await page.reload();
    await expect.poll(() => titles(page)).toEqual([HR_TAB[0]]);
    await expect.poll(() => chosen(list(main(page), W.answeredBy))).toBe(who('named-a'));
    await page.goBack();
    await expect.poll(() => titles(page)).toEqual([HR_TAB[0], HR_TAB[4]]);
    await list(main(page), W.topic).selectOption({ label: W.noTopic });
    await expect.poll(() => titles(page)).toEqual([HR_TAB[3]]);
    await list(main(page), W.topic).selectOption({ label: W.allTopics });
    await expect.poll(() => titles(page)).toEqual(HR_TAB);
  });

  test('NH-466 AC-19 The search waits until the typing stops, starts at page 1, and what was typed is in no address, tab name or store', async ({ page, w, s }) => {
    await go(w, s, LIST, [...many(45), ...q('zebra', { at: '2027-01-02T08:00:00.000Z', asker: 'zodwa-a', words: 'Zebra crossing at the gate' })]);
    await expect.poll(async () => (await titles(page)).length).toBe(20);
    const pages = main(page).getByRole('navigation', { name: /pages$/i });
    await expect(pages).toContainText('46');
    await pages.getByRole('link', { name: 'Next page' }).click();
    await expect.poll(async () => (await titles(page))[0]).toBe('Question number 20');
    await expect(page).toHaveURL(/[?&]page=2/);
    const before = s.lists().length;
    const box = main(page).getByRole('searchbox', { name: 'Search' });
    await expect(box).toHaveAttribute('placeholder', 'Name or words');
    await box.pressSequentially('question num', { delay: 25 });
    await expect.poll(async () => (await titles(page))[0], 'from the first page').toBe('Question number 0');
    await expect(pages).toContainText('45');
    const asked = s.lists().slice(before);
    expect(asked.map((c) => c.query['q']).filter(Boolean), 'one search for the whole word').toEqual(['question num']);
    expect(asked.at(-1)!.query['page'] ?? '1').toBe('1');
    await box.fill('zodwa');
    await expect.poll(() => titles(page)).toEqual(['Zebra crossing at the gate']);
    await nowhere(page, 'zodwa', 'after a search');
    expect(page.url()).not.toContain('page=');
    await tab(page, TABS[2]).click();
    await expect(words(main(page), W.W3)).toBeVisible();
    await expect(page).toHaveURL(/tab=closed/);
    await nowhere(page, 'zodwa', 'after a search and another tab');
    await tab(page, TABS[0]).click();
    await box.fill('');
    await expect.poll(async () => (await titles(page)).length, 'the empty box finds everything again').toBe(20);
    // The server takes 2 to 60 characters: one letter or a whole paragraph must not end in a fault.
    for (const typed of ['z', 'question '.repeat(12)]) {
      await box.fill(typed);
      await page.waitForTimeout(900);
      await expect(words(main(page), W.wrong), `${typed.length} characters`).toHaveCount(0);
      expect.soft(s.lists().map((c) => c.query['q'] ?? '').filter((x) => x && ([...x].length < 2 || [...x].length > 60)), 'nothing sent that the server refuses').toEqual([]);
    }
  });

  test('NH-466 AC-19 Nothing there, a search cut short, and a list of more than 2,000', async ({ page, w, s }) => {
    test.slow();
    await go(w, s, LIST, [...many(301), ...q('last', { at: '2027-01-08T08:00:00.000Z', topic: LEAVE, words: 'Zebra at the gate' })]);
    await expect.poll(async () => (await titles(page)).length).toBe(20);
    await expect(words(main(page), W.W4), 'no search, no line').toHaveCount(0);
    const box = main(page).getByRole('searchbox', { name: 'Search' });
    await box.fill('zebra');
    await expect(words(main(page), W.W4), 'the search did not get to it, and says so').toBeVisible();
    await list(main(page), W.topic).selectOption({ label: 'Topic leave' });
    await expect.poll(() => titles(page)).toEqual(['Zebra at the gate']);
    await expect(words(main(page), W.W4)).toHaveCount(0);
    await box.fill('giraffe');
    await expect(words(main(page), W.W3)).toBeVisible();
    await expect(words(main(page), W.wrong)).toHaveCount(0);
    await s.change({ help_desk: many(2001, 'Many') });
    await hop(page, `${LIST}?tab=closed`);
    await expect(words(main(page), W.waiting('2,000+'))).toBeVisible({ timeout: 20_000 });
    expect(squeeze((await main(page).getByRole('tab').first().textContent())!)).toMatch(/^Waiting for HR ?2,000\+$/);
  });

  test('NH-466 AC-19 A list that fails says so and tries again; it never looks empty, and a slow older answer never replaces a newer one', async ({ page, w, s }) => {
    s.next('GET', /^\/hr\/questions$/, 500, 9);
    await go(w, s, LIST, DESK());
    await expect(words(main(page), W.wrong)).toBeVisible();
    await expect(h1(page)).toHaveText(W.title);
    await expect(words(main(page), W.W3)).toHaveCount(0);
    s.mend();
    await press(main(page), W.again).click();
    await expect.poll(() => titles(page)).toEqual(HR_TAB);
    s.next('GET', /^\/hr\/questions$/, 'offline');
    await tab(page, TABS[1]).click();
    await expect(words(main(page), W.wrong)).toBeVisible();
    await expect(main(page).locator('table'), 'the other tab\'s rows do not stay').toHaveCount(0);
    const slow = s.hold('GET', /^\/hr\/questions$/);
    await press(main(page), W.again).click();
    await slow.reached;
    await tab(page, TABS[2]).click();
    await expect.poll(() => titles(page)).toEqual(['Newer question', 'Old question']);
    const n = s.lists().filter((c) => c.status === 200).length;
    slow.go();
    await expect.poll(() => s.lists().filter((c) => c.status === 200).length, 'the slow answer came in').toBe(n + 1);
    await page.waitForTimeout(300);
    expect(await titles(page), 'the closed ones stay').toEqual(['Newer question', 'Old question']);
  });

  test('NH-466 AC-19 Somebody outside HR who answers a topic sees only their own, in the same list', async ({ page, w, s }) => {
    s.me = WHO.named;
    await go(w, s, LIST, DESK(), [], P.employee);
    await expect.poll(() => titles(page)).toEqual([HR_TAB[0], HR_TAB[4]]);
    await expect(words(main(page), W.waiting(2))).toBeVisible();
    expect(await onScreen(page), 'nothing of a limited question').not.toContain('doctor');
  });
});

// ================================================================================================ AC-20: one question
/** Beside the bank account that waits already (world.ts): a new name. */
const CHANGES = [request(A, 'sipho-a', 'req-name-a', 'legal_name', 'OPEN', '2027-01-07T08:00:00.000Z')];
const FULL = (): Row[] => {
  const [head, first] = q('q1', { topic: LETTERS, at: '2027-01-08T08:00:00.000Z', reply_by: '2027-01-13', words: 'A letter for my bank\nIt is for a home loan.' });
  return [
    ...answered({ letters: [by.group('g1')] }), ...crew({ g1: [['member-a'], ['second-a']] }), head!, { ...first!, extra: [{ id: 'x1', label: 'Who it is for', kind: 'text', value: 'My bank' }, { id: 'x2', label: 'Needed by', kind: 'date', value: '2027-01-15' }, { id: 'x3', label: 'Signed copy', kind: 'yes_no', value: false }] },
    noteRow('q1', 'n1', 'hrtwo', 'Checked the payroll file', undefined, { by_name: who('hrtwo-a') }), { ...openedRow('q1', 'hrtwo', '2027-01-09'), name: who('hrtwo-a') },
    ...item({ id: 'help1', topic: 'letters', title: 'How to get a letter' }), ...item({ id: 'help2', topic: 'letters', title: 'Letter template' }), ...item({ id: 'help3', topic: 'letters', title: 'Who signs letters' }), ...item({ id: 'help4', topic: 'letters', title: 'Letters for a visa' }),
    ...item({ id: 'draft', topic: 'letters', title: 'Draft about letters', state: 'DRAFT' }), ...item({ id: 'other', topic: 'pay', title: 'About pay' }),
  ];
};

test.describe('AC-20: one question', () => {
  test('NH-466 AC-20 For HR, while it waits: the heading, who can see it, the messages, the note, the person, who answers, answers that may help and who opened it', async ({ page, w, s }) => {
    await go(w, s, at(), FULL(), CHANGES);
    await ready(page, 'A letter for my bank');
    if (wide(page)) await expect(main(page).getByRole('navigation', { name: /breadcrumb/i }).getByRole('link', { name: W.title, exact: true })).toHaveAttribute('href', LIST);
    const head = main(page).locator('pp-page-header');
    await inOrder(head, ['A letter for my bank', 'Topic letters', 'Reply by Wed 13 Jan'], 'the heading');
    await expect(words(head, W.sees)).toBeVisible();
    await expect(words(head, W.W5.also('Crew g1 a')), 'the group the employee was told of').toBeVisible();
    await expect(press(main(page), W.limit)).toBeEnabled();
    await expect(page).toHaveTitle(`${W.title} · ${COMPANY}`);

    await inOrder(messages(page), [`${who('sipho-a')} asked`, 'A letter for my bank', 'It is for a home loan.', 'Fri 8 Jan, 10:00', 'Who it is for', 'My bank', 'Needed by', 'Friday 15 January 2027', 'Signed copy', 'No'], 'the first message and its extra answers');
    expect((await messages(page).innerText()).split('\n').map((l) => l.trim()), 'the line break stands').toEqual(expect.arrayContaining(['A letter for my bank', 'It is for a home loan.']));
    await expect(messages(page), 'a note is never among the messages').not.toContainText('payroll file');
    await inOrder(card(page, W.W7.heading), [who('hrtwo-a'), 'Checked the payroll file', 'Sat 9 Jan'], 'the note');
    const box = card(page, W.replyTo);
    await expect(field(box, W.yourReply)).toHaveValue('');
    for (const b of [W.sendReply, W.askHim, W.addNote]) await expect(press(box, b)).toBeEnabled();
    await expect(press(main(page), W.W8.button), 'HR has said nothing yet').toBeDisabled();
    await expect(main(page).getByText(W.W8.line)).toHaveCount(0);

    const person = card(page, who('sipho-a'));
    await inOrder(person, ['Forklift driver, Warehouse', 'Manager', 'Kagiso Molefe', 'Started', '3 March 2024', 'Contract', 'Permanent', 'Change request waiting', 'Bank account', 'Legal name', W.record], 'the person');
    await expect(link(person, 'Bank account')).toHaveAttribute('href', '/hr/people/sipho-a/requests/req-bank-a');
    await expect(link(person, 'Legal name')).toHaveAttribute('href', '/hr/people/sipho-a/requests/req-name-a');
    await expect(link(person, W.record)).toHaveAttribute('href', '/hr/people/sipho-a');
    await inOrder(card(page, W.answeredBy), ['Crew g1 a'], 'who answers');
    for (const n of ['member-a', 'second-a']) await expect(card(page, W.answeredBy)).toContainText(who(n));
    await expect(press(card(page, W.answeredBy), W.W9.choose)).toBeEnabled();
    const help = card(page, W.help);
    await expect(help.getByRole('link'), 'three at most').toHaveCount(3);
    for (const a of await help.getByRole('link').all()) await expect(a).toHaveAttribute('href', /^\/help-desk\/answers\/help[1-4]$/);
    await inOrder(card(page, W.opened), [`${who('hr-a')} opened it`, 'Mon 11 Jan, 09:14', `${who('hrtwo-a')} opened it`, 'Sat 9 Jan, 10:00'], 'the newest opening first');
    const asked = s.calls.filter((c) => c.path === '/hr/items');
    expect(asked.map((c) => c.query), 'only the topic is sent to find answers').toEqual([{ topic: 'letters', state: 'published' }]);
    for (const c of s.calls) expect(JSON.stringify([c.path, c.query]), 'the question\'s words are in no address').not.toMatch(/bank|home loan|letter for/i);
  });

  test('NH-466 AC-20 With the employee, and closed: what HR said, no reply date, when it can be closed, and that the employee can open it again', async ({ page, w, s }) => {
    await go(w, s, at(), [...withEmployee(), hrSaid('q1', '2027-01-09T10:00:00.000Z', 'Which month?', undefined, { kind: 'ask', by_name: who('hrtwo-a') }), ...shut('q2')]);
    await ready(page);
    await expect(main(page).getByText(/^Reply by/)).toHaveCount(0);
    await inOrder(messages(page), [`${who('sipho-a')} asked`, 'Words of q1', 'replied', 'We are looking into it.', `${who('hrtwo-a')} asked`, 'Which month?'], 'a reply and a question back');
    await expect(reply(page), 'HR may write again').toBeVisible();
    await expect(press(main(page), W.W8.button)).toBeEnabled();
    await expect(card(page, W.W7.heading), 'no notes, no card').toHaveCount(0);
    await expect(card(page, W.help), 'no answers found, no card').toHaveCount(0);
    await hop(page, at('q2'));
    await ready(page, 'Words of q2');
    await expect(words(main(page), W.W8.line)).toBeVisible();
    await expect(main(page).getByText(/^Reply by/)).toHaveCount(0);
    for (const b of [W.sendReply, W.askHim, W.W8.button]) await expect(press(main(page), b), `closed: no "${b}"`).toHaveCount(0);
    await expect(reply(page)).toHaveCount(0);
    await press(main(page), W.addNote).click();
    await field(main(page), W.W7.field).fill('Filed on paper');
    await press(main(page), W.W7.save).click();
    await expect(card(page, W.W7.heading)).toContainText('Filed on paper');
    expect((await s.head('q2')).state, 'a note does not open it').toBe('CLOSED');
    await expect(reply(page)).toHaveCount(0);
  });

  test('NH-466 AC-20 Somebody outside HR sees the messages, their own notes and a short line about the person, and none of HR\'s buttons', async ({ page, w, s }) => {
    s.me = WHO.named;
    await go(w, s, at(), [...answered({ pay: [by.name('named-a')] }), ...withEmployee(), noteRow('q1', 'n1', 'hrtwo', 'Colleague wrote this'), noteRow('q1', 'n2', 'named', 'My own line'), ...item({ id: 'h1', topic: 'pay', title: 'About pay' })], [], P.employee);
    await ready(page);
    await expect(messages(page)).toContainText('We are looking into it.');
    await expect(card(page, W.W7.heading)).toContainText('My own line');
    await expect(card(page, who('sipho-a'))).toContainText('Forklift driver, Warehouse');
    for (const b of [W.sendReply, W.askHim, W.addNote, W.W8.button]) await expect(press(main(page), b)).toBeVisible();
    for (const b of [W.limit, W.W9.choose]) await expect(press(main(page), b), `no "${b}"`).toHaveCount(0);
    for (const c of [W.opened, W.help]) await expect(card(page, c), `no "${c}"`).toHaveCount(0);
    const all = await onScreen(page);
    for (const t of ['Colleague wrote', 'Manager', 'Started', 'Contract', 'Change request', W.record, 'Kagiso', 'null', 'undefined']) expect(all, `"${t}" is not there`).not.toContain(t);
    expect(s.calls.filter((c) => !['/hr/questions/q1', '/hr/today'].includes(c.path)), 'and nothing else is asked for').toEqual([]);
    await reply(page).fill('It is fixed now.');
    await send(page).click();
    await expect(messages(page)).toContainText('It is fixed now.');
    expect(await onScreen(page)).not.toContain('Kagiso');
  });

  test('NH-466 AC-20 A message holding HTML shows as text; a person who left has no links and no empty lines; no topic, no answers to look for', async ({ page, w, s }) => {
    const html = 'Hello <b>bold</b><img src=x onerror="window.hit=1"> and <script>window.hit=1</script>';
    await go(w, s, at(), [...q('q1', { topic: null, words: html }), noteRow('q1', 'n1', 'hrtwo', html), ...q('q2', { topic: null }).map((r) => (r.sk === 'HEAD' ? r : { ...r, by_name: who('sipho-a') }))], [folk('sipho-a', { status: 'LEFT' })]);
    await expect(messages(page)).toContainText(html);
    await expect(card(page, W.W7.heading)).toContainText(html);
    expect(await page.evaluate(() => (window as unknown as { hit?: number }).hit), 'nothing in it runs').toBeUndefined();
    await expect(main(page).locator('img[src="x"], script, .pp-timeline b')).toHaveCount(0);
    await expect(main(page).locator('pp-page-header')).toContainText(W.noTopic);
    await expect(card(page, W.help)).toHaveCount(0);
    expect(s.calls.filter((c) => c.path === '/hr/items'), 'no topic, no call').toEqual([]);
    const noRecord = async () => {
      for (const t of ['Manager', 'Started', 'Contract', 'Change request waiting']) await expect(words(main(page), t), `no empty "${t}"`).toHaveCount(0);
      await expect(link(main(page), W.record), 'there is no record to open').toHaveCount(0);
      expect(await onScreen(page)).not.toMatch(/\bnull\b|undefined/);
    };
    await noRecord();
    await expect(card(page, W.answeredBy)).toContainText(W.everyone);
    // The name is still known, from the message they wrote.
    await page.goto(at('q2'));
    await expect(card(page, who('sipho-a')), 'the card with the name').toBeVisible();
    await noRecord();
  });

  test('NH-466 AC-20 Limited, nobody left to answer, and somebody who stands in: the words for each; answers that may help failing takes nothing else away', async ({ page, w, s }) => {
    s.next('GET', /^\/hr\/items$/, 500, 9);
    await go(w, s, at(), [
      ...answered({ pay: [by.name('away-a')] }), ...standIns([{ away_id: 'away-a', person_id: 'standin-a', from: '2027-01-01', to: '2027-01-31', since: '2026-12-01T08:00:00.000Z' }]), ...item({ id: 'h1', topic: 'pay', title: 'About pay' }),
      ...q('q1'), ...q('q2', { limit: ['hr-a', 'hrtwo-a'], topic: LEAVE }), ...q('q3', { handed: 'left-a' }), ...q('q4', { topic: LEAVE }),
    ]);
    await ready(page);
    await expect.poll(() => s.calls.filter((c) => c.path === '/hr/items').length, 'answers were looked for').toBeGreaterThan(0);
    for (const n of ['away-a', 'standin-a']) await expect(card(page, W.answeredBy), 'who answers, and who stands in for whom').toContainText(who(n));
    await expect(card(page, W.help)).toHaveCount(0);
    await expect(words(main(page), W.wrong)).toHaveCount(0);
    await expect(reply(page)).toBeVisible();
    await hop(page, at('q2'));
    await ready(page, 'Words of q2');
    const line = main(page).locator('pp-page-header').getByText(W.W5.only);
    await expect(line).toBeVisible();
    const names = W.W5.only.exec((await line.innerText()).trim())![1]!;
    for (const n of ['hr-a', 'hrtwo-a']) expect(names).toContain(who(n));
    await expect(words(main(page), W.sees), 'not everyone any more').toHaveCount(0);
    await expect(card(page, W.answeredBy)).toContainText(W.W2);
    await hop(page, at('q3'));
    await ready(page, 'Words of q3');
    await expect(card(page, W.answeredBy)).toContainText(W.nobody);
    await hop(page, at('q4'));
    await ready(page, 'Words of q4');
    await expect(card(page, W.answeredBy)).toContainText(W.everyone);
  });

  test('NH-466 AC-20 Loading and failing under the heading "Questions"; a question that is not yours or not there says the same, with the way back', async ({ page, w, s }) => {
    const slow = s.hold('GET', /questions\/q1$/);
    await go(w, s, at(), [...q('q1'), ...q('q2', { limit: ['hrtwo-a'] })]);
    await slow.reached;
    await expect(h1(page)).toHaveText(W.title);
    s.next('GET', /questions\/q9$/, 500);
    slow.go();
    await ready(page);
    await hop(page, at('q9'));
    await expect(h1(page)).toHaveText(W.title);
    await expect(words(main(page), W.wrong)).toBeVisible();
    expect(await onScreen(page), 'the last question is gone').not.toContain('Words of q1');
    await press(main(page), W.again).click();
    const gone = async (id: string) => {
      await expect(words(main(page), W.wrong), id).toBeVisible();
      await expect(h1(page)).toHaveText(W.title);
      await expect(press(main(page), W.again), `${id}: trying again does not help`).toHaveCount(0);
      const back = main(page).locator('pp-section-message').getByRole('link', { name: W.title, exact: true });
      await expect(back).toHaveAttribute('href', LIST);
      return textOf(main(page));
    };
    const missing = await gone('not there');
    await hop(page, LIST);
    await hop(page, at('q2'));
    expect(await gone('limited to others'), 'word for word the same').toBe(missing);
    s.me = WHO.zodwa;
    await hop(page, LIST);
    await hop(page, at('q1'));
    await gone('403');
    await main(page).locator('pp-section-message').getByRole('link', { name: W.title, exact: true }).click();
    await expect(page).toHaveURL(LIST);
  });
});

// ================================================================================================ AC-21: sending
const ID = /^[A-Za-z0-9_-]{8,64}$/;
test.describe('AC-21: sending', () => {
  test('NH-466 AC-21 A reply: the button is busy, two presses send one, the page shows what the server saved, the box is empty and "Reply sent"; nothing is said of an email', async ({ page, w, s }) => {
    await go(w, s, at(), q('q1'));
    await ready(page);
    await reply(page).fill('  Your letter is ready.\nCome by at ten.  ');
    const slow = s.hold('POST', /reply$/);
    await send(page).click();
    await slow.reached;
    await expect(send(page)).toHaveAttribute('aria-busy', 'true');
    await send(page).click({ force: true }).catch(() => undefined);
    slow.go();
    await expect(words(page.locator('body'), W.replySent)).toBeVisible();
    await expect(reply(page)).toHaveValue('');
    await inOrder(messages(page), ['Words of q1', `${who('hr-a')} replied`, 'Your letter is ready.', 'Come by at ten.'], 'the reply is under the question');
    expect(s.posts('/reply')).toHaveLength(1);
    const { files = [], ...sent } = s.posts('/reply')[0]!.body as Record<string, unknown>; // child lock nh-466.2: from HD-11 on, a list of files, empty here
    expect(files).toEqual([]);
    expect(sent).toEqual({ request_id: expect.stringMatching(ID), version: 1, words: 'Your letter is ready.\nCome by at ten.' });
    await expect(page.locator('body')).not.toContainText(/get an email/i);
    await expect(main(page).getByText(/^Reply by/), 'it waits for the employee now').toHaveCount(0);
    await expect(press(main(page), W.W8.button)).toBeEnabled();
    await reply(page).fill('One thing more.');
    await send(page).click();
    await expect(messages(page)).toContainText('One thing more.');
    expect(s.posts('/reply').map((c) => c.body.version), 'the next one stands on the new version').toEqual([1, 2]);
    expect(new Set(s.posts('/reply').map((c) => c.body.request_id)).size).toBe(2);
  });

  test('NH-466 AC-21 The same card asks the employee something or keeps a note; each keeps its own words until it is sent, and Cancel sends nothing', async ({ page, w, s }) => {
    await go(w, s, at(), q('q1'));
    await ready(page);
    await reply(page).fill('Half a reply');
    await press(main(page), W.askHim).click();
    await expect(main(page).getByRole('heading', { name: W.W6.heading, exact: true })).toBeVisible();
    const asks = field(main(page), W.W6.field);
    await expect(asks, 'the reply is not carried over').toHaveValue('');
    await expect(asks).toBeFocused();
    await asks.fill('Which bank?');
    await press(main(page), W.W6.cancel).click();
    await expect(reply(page)).toHaveValue('Half a reply');
    await press(main(page), W.addNote).click();
    const note = field(main(page), W.W7.field);
    await expect(note).toHaveValue('');
    await note.fill('Payroll knows');
    await press(main(page), W.W7.cancel).click();
    expect(s.posts(), 'nothing was sent').toEqual([]);
    await press(main(page), W.askHim).click();
    await expect(asks).toHaveValue('Which bank?');
    await press(main(page), W.W6.send).click();
    await expect(words(page.locator('body'), W.W10)).toBeVisible();
    await inOrder(messages(page), ['Words of q1', `${who('hr-a')} asked`, 'Which bank?'], 'the question back');
    await expect(reply(page), 'the half reply is still there').toHaveValue('Half a reply');
    await press(main(page), W.addNote).click();
    await expect(note).toHaveValue('Payroll knows');
    await press(main(page), W.W7.save).click();
    await expect(card(page, W.W7.heading)).toContainText('Payroll knows');
    await expect(messages(page)).not.toContainText('Payroll knows');
    await expect(reply(page)).toHaveValue('Half a reply');
    expect(s.posts().map((c) => [c.path.split('/').pop(), c.body.words])).toEqual([['ask-back', 'Which bank?'], ['notes', 'Payroll knows']]);
    expect((await s.head()).hr_last).toBe('ask');
    await press(main(page), W.askHim).click();
    await expect(asks, 'sent, so empty').toHaveValue('');
  });

  test('NH-466 AC-21 Nothing typed and too much typed are said at the field and not sent', async ({ page, w, s }) => {
    await go(w, s, at(), q('q1'));
    await ready(page);
    await reply(page).fill('  \n ');
    await send(page).click();
    await saysAt(main(page), reply(page), W.required);
    await expect(reply(page)).toBeFocused();
    await reply(page).fill('x'.repeat(4001));
    await send(page).click();
    await saysAt(main(page), reply(page), W.tooLong);
    expect(s.posts()).toEqual([]);
    await reply(page).fill('é'.repeat(4000));
    await send(page).click();
    await expect(words(page.locator('body'), W.replySent)).toBeVisible();
  });

  test('NH-466 AC-21 A colleague replied first: their reply shows, the words stay, nothing is sent until the second press, and the eye is taken to the new message', async ({ page, w, s }) => {
    await go(w, s, at(), q('q1'));
    await ready(page);
    await reply(page).fill('My own answer');
    await colleague(s, 'Lerato was first');
    await send(page).click();
    await expect(messages(page)).toContainText('Lerato was first');
    const line = words(main(page), W.changed);
    await expect(line).toBeVisible();
    await expect(reply(page)).toHaveValue('My own answer');
    expect(s.posts('/reply').map((c) => c.status)).toEqual([409]);
    expect((await line.boundingBox())!.y, 'the line stands above the button').toBeLessThan((await send(page).boundingBox())!.y);
    await expect.poll(() => page.evaluate(() => { const e = document.activeElement as HTMLElement; return [e.innerText.includes('Lerato was first'), e.innerText.includes('Words of q1')]; }), 'the focus is on the new message alone').toEqual([true, false]);
    await page.waitForTimeout(500);
    expect(s.posts('/reply'), 'it does not send by itself').toHaveLength(1);
    await send(page).click();
    await expect(words(page.locator('body'), W.replySent)).toBeVisible();
    await expect(line, 'the line is gone').toHaveCount(0);
    await inOrder(messages(page), ['Lerato was first', 'My own answer'], 'both stand, in order');
    expect(s.posts('/reply').map((c) => c.body.version)).toEqual([1, 2]);
  });

  test('NH-466 AC-21 The same for a question back; a note does not mind what else happened', async ({ page, w, s }) => {
    await go(w, s, at(), q('q1'));
    await ready(page);
    await colleague(s, 'Lerato was first');
    await press(main(page), W.addNote).click();
    await field(main(page), W.W7.field).fill('A line for us');
    await press(main(page), W.W7.save).click();
    await expect(card(page, W.W7.heading)).toContainText('A line for us');
    await s.they(close(WHO.hr2, { version: 2 }));
    await s.change({ help_desk: withEmployee('q1', { version: 7 }) });
    await press(main(page), W.askHim).click();
    await field(main(page), W.W6.field).fill('Which bank?');
    await press(main(page), W.W6.send).click();
    await expect(words(main(page), W.changed)).toBeVisible();
    await expect(field(main(page), W.W6.field)).toHaveValue('Which bank?');
    await press(main(page), W.W6.send).click();
    await expect(messages(page)).toContainText('Which bank?');
    expect(s.posts('/ask-back').map((c) => c.status)).toEqual([409, 200]);
  });

  test('NH-466 AC-21 A failure keeps the words and the request, so pressing again never sends twice; other words are a new request', async ({ page, w, s }) => {
    await go(w, s, at(), q('q1'));
    await ready(page);
    await reply(page).fill('First words');
    s.next('POST', /reply$/, 'offline');
    s.next('POST', /reply$/, 500);
    for (let i = 0; i < 2; i += 1) {
      await send(page).click();
      await expect.poll(() => s.posts('/reply').length).toBe(i + 1);
      await expect(words(main(page), W.notSent)).toBeVisible();
      await expect(send(page)).toBeEnabled();
      await expect(reply(page)).toHaveValue('First words');
    }
    await send(page).click();
    await expect(messages(page)).toContainText('First words');
    await expect(words(main(page), W.notSent)).toHaveCount(0);
    const ids = s.posts('/reply').map((c) => c.body.request_id);
    expect(new Set(ids).size, 'three tries, one request').toBe(1);
    await reply(page).fill('Second words');
    s.next('POST', /reply$/, 'offline');
    await send(page).click();
    await expect(words(main(page), W.notSent)).toBeVisible();
    await reply(page).fill('Second words, better');
    await send(page).click();
    await expect(messages(page)).toContainText('Second words, better');
    expect(new Set(s.posts('/reply').map((c) => c.body.request_id)).size, 'each set of words its own').toBe(3);
  });

  test('NH-466 AC-21 A request that was used before gets a new one at the next press', async ({ page, w, s }) => {
    await go(w, s, at(), q('q1'));
    await ready(page);
    await reply(page).fill('First words');
    // A colleague's words were already saved under this very request.
    s.next('POST', /reply$/, async () => { await colleagueSame(s); });
    await send(page).click();
    await expect(words(main(page), W.notSent)).toBeVisible();
    await expect(reply(page)).toHaveValue('First words');
    await page.waitForTimeout(800);
    expect(s.posts('/reply').map((c) => c.status), 'it does not send by itself').toEqual([409]);
    await send(page).click();
    await expect.poll(() => new Set(s.posts('/reply').map((c) => c.body.request_id)).size, 'a new request').toBe(2);
  });

  test('NH-466 AC-21 Somebody limited it meanwhile: the question and the typed words leave the screen at once', async ({ page, w, s }) => {
    for (const [i, what] of ([['reply', W.yourReply, W.sendReply], ['note', W.W7.field, W.W7.save], ['ask', W.W6.field, W.W6.send]] as const).entries()) {
      const id = `q${i + 1}`;
      if (i === 0) await go(w, s, at(id), [...q('q1'), ...q('q2'), ...q('q3')]); else await hop(page, at(id));
      await ready(page, `Words of ${id}`);
      if (what[0] === 'note') await press(main(page), W.addNote).click();
      if (what[0] === 'ask') await press(main(page), W.askHim).click();
      await field(main(page), what[1]).fill(SECRET);
      await s.they(limit(WHO.hr2, { people: ['hrtwo-a'] }, {}, id));
      await press(main(page), what[2]).click();
      await expect(words(main(page), W.wrong), what[0]).toBeVisible();
      await expect(h1(page)).toHaveText(W.title);
      const all = await onScreen(page);
      for (const t of [SECRET, `Words of ${id}`, who('sipho-a')]) expect(all, `${what[0]}: "${t}" is gone`).not.toContain(t);
      await expect(main(page).locator('pp-section-message').getByRole('link', { name: W.title, exact: true })).toBeVisible();
    }
  });

  test('NH-466 AC-21 Typed words are in no address, tab name or store, not taken to another question, and gone after signing out', async ({ page, w, s }) => {
    const lines: string[] = [];
    page.on('console', (m) => lines.push(m.text()));
    await go(w, s, at(), [...q('q1'), ...q('q2')]);
    await ready(page);
    await reply(page).fill(SECRET);
    await nowhere(page, SECRET, 'while typing');
    s.next('POST', /reply$/, 'offline');
    await send(page).click();
    await expect(words(main(page), W.notSent)).toBeVisible();
    await nowhere(page, SECRET, 'after a failure');
    await hop(page, at('q2'));
    await ready(page, 'Words of q2');
    await expect(reply(page)).toHaveValue('');
    await press(main(page), W.addNote).click();
    await field(main(page), W.W7.field).fill(SECRET);
    await signOutInApp(page);
    expect(await onScreen(page)).not.toContain(SECRET);
    await nowhere(page, SECRET, 'after signing out');
    await page.goBack();
    await page.waitForTimeout(500);
    expect(await onScreen(page), 'Back shows nothing').not.toMatch(/Quokka77|Words of q2/);
    expect(lines.join('\n'), 'nor in the browser\'s log').not.toContain('Quokka77');
  });
});
/** The used request: whatever the page sends next, its request stands on the server already with other words of a colleague. */
async function colleagueSame(s: Server): Promise<void> {
  const mine = s.posts('/reply').at(-1)!.body;
  await s.they(replyAs(WHO.hr2, { version: 1, words: 'Other words', request_id: mine.request_id }));
}

// ================================================================================================ AC-22: the drawers and closing
const openWho = async (page: Page) => { await press(card(page, W.answeredBy), W.W9.choose).click(); const d = dialog(page, W.W9.choose); await expect(d).toBeVisible(); await expect(list(d, W.topic)).toBeVisible(); return d; };
const openLimit = async (page: Page) => { await press(main(page), W.limit).click(); const d = dialog(page, W.limit); await expect(d).toBeVisible(); await expect.poll(() => offered(d, W.limit).then((o) => o.includes(W.W12.only))).toBe(true); return d; };
const find = async (page: Page, typed: string, name: string) => {
  const d = dialog(page, W.W9.choose);
  const box = d.getByPlaceholder('Search for a person').or(d.getByRole('combobox', { name: 'Search for a person', exact: true })).first();
  await box.fill('');
  await box.pressSequentially(typed);
  await page.getByRole('option').filter({ hasText: name }).click();
};
const tick = (page: Page, id: string) => dialog(page, W.limit).getByRole('checkbox', { name: who(id) });
const save = (page: Page, name: string) => press(dialog(page, name), 'Save');

test.describe('AC-22: the two drawers and closing', () => {
  test('NH-466 AC-22 "Choose who answers": to a person found by name, back to the topic\'s own answerer, and to another topic', async ({ page, w, s }) => {
    await go(w, s, at(), [...answered({ pay: [by.name('named-a')], letters: [by.group('g1')] }), ...crew({ g1: [['member-a']] }), ...q('q1', { reply_by: '2027-01-13' })]);
    await ready(page);
    let d = await openWho(page);
    await expect(words(d, W.W9.line)).toBeVisible();
    expect(await chosen(list(d, W.topic))).toBe('Topic pay');
    const topics = await options(list(d, W.topic));
    expect(topics.sort(), 'the shown topics, without the private one or a hidden one').toEqual(['Topic leave', 'Topic letters', 'Topic pay']);
    expect(await isChosen(d, W.who, who('named-a')), 'the topic\'s own answerer').toBe(true);
    await choose(d, W.who, W.aPerson);
    await save(page, W.W9.choose).click();
    await expect(words(d, W.required).first(), 'nobody chosen').toBeVisible();
    expect(s.posts()).toEqual([]);
    const box = d.getByPlaceholder('Search for a person').or(d.getByRole('combobox', { name: 'Search for a person', exact: true })).first();
    await box.pressSequentially('ndlovu');
    await expect.poll(() => s.calls.filter((c) => c.path === '/people' && c.status === 200).length).toBeGreaterThan(0);
    await page.waitForTimeout(300);
    await expect(page.getByRole('option').filter({ hasText: who('sipho-a') }), 'the asker is not offered').toHaveCount(0);
    await find(page, 'mokoena', who('hrtwo-a'));
    await save(page, W.W9.choose).click();
    await expect(d).toHaveCount(0);
    await expect(card(page, W.answeredBy)).toContainText(who('hrtwo-a'));
    await expect(card(page, W.answeredBy), 'instead of the topic\'s own').not.toContainText(who('named-a'));
    await expect(press(main(page), W.W11.copy), 'HR has a list').toHaveCount(0);
    expect(s.posts('/assign')[0]!.body).toMatchObject({ version: 1, person_id: 'hrtwo-a' });

    d = await openWho(page);
    await choose(d, W.who, who('named-a'));
    await save(page, W.W9.choose).click();
    await expect(card(page, W.answeredBy)).toContainText(who('named-a'));
    expect(s.posts('/assign')[1]!.body, 'taken back').toMatchObject({ version: 2, person_id: null });

    d = await openWho(page);
    await list(d, W.topic).selectOption({ label: 'Topic letters' });
    await expect.poll(() => isChosen(d, W.who, 'Crew g1 a'), 'the new topic\'s own').toBe(true);
    await save(page, W.W9.choose).click();
    await expect(main(page).locator('pp-page-header')).toContainText('Topic letters');
    await expect(card(page, W.answeredBy)).toContainText('Crew g1 a');
    await expect(words(main(page), W.W5.also('Crew g1 a'))).toBeVisible();
    await expect(main(page).getByText('Reply by Wed 13 Jan'), 'the promised date stays').toBeVisible();
    const head = await s.head();
    expect([head.topic_id, head.handed_to, head.version]).toEqual(['letters', null, 4]);

    d = await openWho(page);
    await list(d, W.topic).selectOption({ label: 'Topic leave' });
    await expect.poll(() => isChosen(d, W.who, W.everyone), 'nobody is named for leave').toBe(true);
    await press(d, 'Cancel').click();
    await expect(d).toHaveCount(0);
    expect(s.posts('/assign'), 'Cancel sends nothing').toHaveLength(3);
    await expect(main(page).locator('pp-page-header')).toContainText('Topic letters');
  });

  test('NH-466 AC-22 Handed to somebody without a list of questions: the page says so and copies the link; typed words stay', async ({ page, w, s, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => undefined);
    await go(w, s, at(), q('q1', { topic: LEAVE }));
    await ready(page);
    await reply(page).fill('Half a reply');
    const d = await openWho(page);
    expect(await isChosen(d, W.who, W.everyone)).toBe(true);
    await choose(d, W.who, W.aPerson);
    await find(page, 'jacobs', who('member-a'));
    await save(page, W.W9.choose).click();
    await expect(words(main(page), W.W11.line(who('member-a')))).toBeVisible();
    await expect(reply(page)).toHaveValue('Half a reply');
    await press(main(page), W.W11.copy).click();
    await expect(words(page.locator('body'), W.W11.copied)).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(new URL(at(), page.url()).href);
  });

  test('NH-466 AC-22 On a limited question only the people on the limit are offered', async ({ page, w, s }) => {
    await go(w, s, at(), q('q1', { limit: ['hr-a', 'hrthree-a'] }));
    await ready(page);
    const d = await openWho(page);
    await choose(d, W.who, W.aPerson);
    // A list of their names, or the search with everybody else left out.
    const select = d.getByRole('combobox', { name: W.aPerson, exact: true }).and(d.locator('select'));
    if (await select.count()) {
      expect((await options(select)).filter(Boolean).sort()).toEqual([who('hr-a'), who('hrthree-a')]);
      await select.selectOption({ label: who('hrthree-a') });
    } else {
      const box = d.getByPlaceholder('Search for a person').or(d.getByRole('combobox', { name: 'Search for a person', exact: true })).first();
      const before = s.calls.length;
      await box.pressSequentially('mokoena');
      await expect.poll(() => s.calls.length).toBeGreaterThan(before);
      await page.waitForTimeout(400);
      await expect(page.getByRole('option').filter({ hasText: who('hrtwo-a') })).toHaveCount(0);
      await find(page, 'radebe', who('hrthree-a'));
    }
    await save(page, W.W9.choose).click();
    await expect(card(page, W.answeredBy)).toContainText(who('hrthree-a'));
    expect((await s.head()).handed_to).toBe('hrthree-a');
  });

  test('NH-466 AC-22 "Limit who can see it": only the ticked people, a line that others may have read it, and lifted again', async ({ page, w, s }) => {
    await go(w, s, at(), [...answered({ pay: [by.name('named-a')] }), ...q('q1')]);
    await ready(page);
    let d = await openLimit(page);
    expect(await isChosen(d, W.limit, W.everyone)).toBe(true);
    await expect(words(d, W.W12.already)).toHaveCount(0);
    await choose(d, W.limit, W.W12.only);
    await expect(words(d, W.W12.already)).toBeVisible();
    await expect(d.getByRole('checkbox'), 'HR with a record and the one named; not the asker').toHaveCount(5);
    for (const id of ['hr-a', 'hrtwo-a', 'hrthree-a', 'named-a']) await expect(tick(page, id)).not.toBeChecked();
    await expect(save(page, W.limit), 'nobody ticked').toBeDisabled();
    await tick(page, 'hr-a').check();
    await expect(save(page, W.limit)).toBeEnabled();
    await tick(page, 'hr-a').uncheck();
    await expect(save(page, W.limit)).toBeDisabled();
    await tick(page, 'hr-a').check();
    await tick(page, 'named-a').check();
    await expect(words(d, W.W12.notYou)).toHaveCount(0);
    await save(page, W.limit).click();
    await expect(d).toHaveCount(0);
    expect(s.posts('/limit')[0]!.body.people.slice().sort()).toEqual(['hr-a', 'named-a']);
    const line = main(page).locator('pp-page-header').getByText(W.W5.only);
    await expect(line).toContainText(who('hr-a'));
    await expect(line).toContainText(who('named-a'));
    await expect(h1(page)).toHaveText('Words of q1');

    d = await openLimit(page);
    expect(await isChosen(d, W.limit, W.W12.only), 'it opens as it stands').toBe(true);
    for (const [id, on] of [['hr-a', true], ['named-a', true], ['hrtwo-a', false]] as const) await expect(tick(page, id)).toBeChecked({ checked: on });
    await choose(d, W.limit, W.everyone);
    await press(d, 'Cancel').click();
    expect(s.posts('/limit'), 'Cancel sends nothing').toHaveLength(1);
    await openLimit(page);
    await choose(dialog(page, W.limit), W.limit, W.everyone);
    await save(page, W.limit).click();
    await expect(words(main(page), W.sees)).toBeVisible();
    expect(s.posts('/limit')[1]!.body.people, 'lifted').toBeNull();
    expect((await s.head()).limit).toBeNull();
  });

  test('NH-466 AC-22 Leaving yourself off says what it means first, also with a colleague of the same name on it; then the page goes to the list, without the question', async ({ page, w, s }) => {
    const twin = folk('hrtwo-a', { first_name: 'Nandi', last_name: 'Buthelezi', job_title: 'Other office' });
    await go(w, s, at(), [...q('q1', { words: 'About Nandi' }), ...q('q2')], [twin]);
    await ready(page, 'About Nandi');
    await reply(page).fill(SECRET);
    const d = await openLimit(page);
    await choose(d, W.limit, W.W12.only);
    await tick(page, 'hr-a').and(d.getByRole('checkbox')).filter({ visible: true }).nth((await names(page)).findIndex((n) => n.includes('Other office'))).check();
    await expect(words(d, W.W12.notYou)).toBeVisible();
    await save(page, W.limit).click();
    await expect(page).toHaveURL(LIST);
    await expect.poll(() => titles(page)).toEqual(['Words of q2']);
    expect((await s.head()).limit).toEqual(['hrtwo-a']);
    expect(await onScreen(page)).not.toMatch(/About Nandi|Quokka77/);
  });
  /** The descriptions of the tick boxes that carry this caller's name, in order. */
  const names = (page: Page) => tick(page, 'hr-a').evaluateAll((es) => es.map((e) => (e.closest('.pp-checkbox, pp-checkbox') as HTMLElement).innerText));

  test('NH-466 AC-22 HR without a record of their own is never on the limit: the line shows for whoever is ticked', async ({ page, w, s }) => {
    s.me = WHO.paperless;
    await go(w, s, at(), q('q1'));
    await ready(page);
    const d = await openLimit(page);
    await choose(d, W.limit, W.W12.only);
    await tick(page, 'hrtwo-a').check();
    await expect(words(d, W.W12.notYou)).toBeVisible();
    await press(d, 'Cancel').click();
    await ready(page);
  });

  test('NH-466 AC-22 In both drawers: a change meanwhile shows and waits for a second press, a failed save keeps the choice, and a question limited meanwhile is gone', async ({ page, w, s }) => {
    await go(w, s, at(), [...answered({ pay: [by.name('named-a')] }), ...q('q1'), ...q('q2')]);
    await ready(page);
    let d = await openWho(page);
    await choose(d, W.who, W.aPerson);
    await find(page, 'mokoena', who('hrtwo-a'));
    s.next('POST', /assign$/, 500);
    await save(page, W.W9.choose).click();
    await expect(words(d, W.notSaved)).toBeVisible();
    await colleague(s, 'Lerato was first');
    await save(page, W.W9.choose).click();
    await expect(words(d, W.changed)).toBeVisible();
    await expect(words(d, W.notSaved)).toHaveCount(0);
    await page.waitForTimeout(800); // a page that tries again by itself has done so by now
    expect((await s.head()).handed_to, 'nothing is saved yet').toBeNull();
    await save(page, W.W9.choose).click();
    await expect(d).toHaveCount(0);
    await expect(card(page, W.answeredBy)).toContainText(who('hrtwo-a'));
    await expect(messages(page)).toContainText('Lerato was first');
    expect(s.posts('/assign').map((c) => c.status || 500)).toEqual([500, 409, 200]);

    d = await openLimit(page);
    await choose(d, W.limit, W.W12.only);
    await tick(page, 'hr-a').check();
    s.next('POST', /limit$/, 'offline');
    await save(page, W.limit).click();
    await expect(words(d, W.notSaved)).toBeVisible();
    await expect(tick(page, 'hr-a')).toBeChecked();
    await s.they(assign(WHO.hr2, { version: 3, topic_id: 'leave' }));
    await save(page, W.limit).click();
    await expect(words(d, W.changed)).toBeVisible();
    await expect(tick(page, 'hr-a')).toBeChecked();
    await page.waitForTimeout(800);
    expect((await s.head()).limit, 'nothing is saved yet').toBeNull();
    await save(page, W.limit).click();
    await expect(d).toHaveCount(0);
    await expect(main(page).locator('pp-page-header').getByText(W.W5.only)).toBeVisible();

    for (const what of ['who', 'limit'] as const) {
      const id = what === 'who' ? 'q2' : 'q3';
      if (what === 'limit') await s.change({ help_desk: q('q3') });
      await hop(page, at(id));
      await ready(page, `Words of ${id}`);
      d = what === 'who' ? await openWho(page) : await openLimit(page);
      if (what === 'who') { await choose(d, W.who, W.aPerson); await find(page, 'radebe', who('hrthree-a')); } else { await choose(d, W.limit, W.W12.only); await tick(page, 'hr-a').check(); }
      await s.they(limit(WHO.hr2, { people: ['hrtwo-a'] }, {}, id));
      await press(d, 'Save').click();
      await expect(words(main(page), W.wrong)).toBeVisible();
      await expect(page.getByRole('dialog')).toHaveCount(0);
      expect(await onScreen(page)).not.toContain(`Words of ${id}`);
    }
  });

  test('NH-466 AC-22 A drawer that cannot load says so and tries again; it never offers an empty choice', async ({ page, w, s }) => {
    await go(w, s, at(), q('q1'));
    await ready(page);
    s.next('GET', /settings\/topics$/, 500);
    s.next('GET', /settings$/, 500);
    await press(main(page), W.W9.choose).click();
    let d = dialog(page, W.W9.choose);
    await expect(words(d, W.wrong)).toBeVisible();
    await press(d, W.again).click();
    await expect(list(d, W.topic)).toBeVisible();
    await press(d, 'Cancel').click();
    s.next('GET', /questions\/q1$/, 500);
    await press(main(page), W.limit).click();
    d = dialog(page, W.limit);
    await expect(words(d, W.wrong)).toBeVisible();
    await press(d, W.again).click();
    await choose(d, W.limit, W.W12.only);
    await expect(d.getByRole('checkbox').first()).toBeVisible();
  });

  test('NH-466 AC-22 Closing asks first; a change meanwhile shows and is not closed over; a failure keeps it open', async ({ page, w, s }) => {
    await go(w, s, at(), withEmployee());
    await ready(page);
    const button = press(main(page), W.W8.button);
    await button.click();
    const d = dialog(page, W.W8.heading);
    await expect(words(d, W.W8.line)).toBeVisible();
    await press(d, W.W8.cancel).click();
    await expect(d).toHaveCount(0);
    expect(s.posts(), 'Cancel sends nothing').toEqual([]);
    const yes = d.getByRole('button').filter({ hasNotText: W.W8.cancel }).filter({ hasText: /\S/ });
    s.next('POST', /close$/, 500);
    await button.click();
    await yes.click();
    await expect(words(page.locator('body'), W.notSaved).or(words(page.locator('body'), W.notSent)).first()).toBeVisible();
    await s.change({ help_desk: [...q('q1', { version: 3, changed: '2027-01-11T07:20:00.000Z', more: { hr_last: 'reply' } }), { ...hrSaid('q1', '2027-01-11T07:20:00.000Z', 'Still not sorted'), side: 'asker', by: 'sipho-a', kind: undefined }] });
    if (!(await d.isVisible())) await button.click();
    await yes.click();
    await expect(words(page.locator('body'), W.changed)).toBeVisible();
    await expect(messages(page), 'the employee\'s new words show').toContainText('Still not sorted');
    await page.waitForTimeout(800); // a page that tries again by itself has done so by now
    expect((await s.head()).state).toBe('WAITING');
  });

  test('NH-466 AC-22 Limited meanwhile: pressing "Close this question" or opening "Limit who can see it" takes the question and the typed words off the screen', async ({ page, w, s }) => {
    await go(w, s, at(), [...withEmployee(), ...withEmployee('q2')]);
    for (const id of ['q1', 'q2']) {
      if (id === 'q2') await hop(page, at(id));
      await ready(page, `Words of ${id}`);
      await reply(page).fill(SECRET);
      if (id === 'q1') await press(main(page), W.W8.button).click();
      await s.they(limit(WHO.hr2, { version: 2, people: ['hrtwo-a'] }, {}, id));
      if (id === 'q1') await dialog(page, W.W8.heading).getByRole('button').filter({ hasNotText: W.W8.cancel }).filter({ hasText: /\S/ }).click(); else await press(main(page), W.limit).click();
      await expect(words(main(page), W.wrong), id).toBeVisible();
      await expect(page.getByRole('dialog').or(page.getByRole('alertdialog'))).toHaveCount(0);
      expect(await onScreen(page), id).not.toMatch(/Quokka77|Words of q/);
    }
  });

  test('NH-466 AC-22 Closed: the reply box goes, the page says how it opens again', async ({ page, w, s }) => {
    await go(w, s, at(), withEmployee());
    await ready(page);
    await press(main(page), W.W8.button).click();
    const d = dialog(page, W.W8.heading);
    await d.getByRole('button').filter({ hasNotText: W.W8.cancel }).filter({ hasText: /\S/ }).click();
    await expect(d).toHaveCount(0);
    await expect(reply(page)).toHaveCount(0);
    await expect(words(main(page), W.W8.line)).toBeVisible();
    expect(s.posts().map((c) => [c.path, c.body])).toEqual([['/hr/questions/q1/close', { version: 2 }]]);
    const head = await s.head();
    expect([head.state, head.closed_by]).toEqual(['CLOSED', 'hr']);
  });
});

// ================================================================================================ AC-23: phone, keyboard, light and dark
const LONG = 'W'.repeat(4000);
const LONG_NAME = { first_name: 'Nomathembakhanyisile', last_name: 'VanderWesthuizenMokoenaBuitendag' };
test.describe('AC-23: at 390 and 1280, by keyboard, light and dark', () => {
  const people = () => [folk('sipho-a', LONG_NAME), folk('hrtwo-a', LONG_NAME), folk('named-a', LONG_NAME)];
  const desk = (): Row[] => { const rows = [...answered({ pay: [by.name('named-a')] }), ...withEmployee('q1', { words: LONG }), noteRow('q1', 'n1', 'hrtwo', LONG), ...q('q2', { words: LONG, limit: ['hr-a', 'hrtwo-a'] }), ...item({ id: 'h1', topic: 'pay', title: 'T'.repeat(150) })]; return rows; };

  test('NH-466 AC-23 4,000 characters without a space and long names: nothing is cut or off the side, on both pages and in both drawers', async ({ page, w, s }) => {
    await go(w, s, LIST, desk(), people());
    await expect.poll(async () => (await titles(page)).length).toBe(1);
    await fits(page, main(page), 'the list');
    await tappable(page, 'the list');
    await hop(page, at());
    await expect(messages(page)).toBeVisible();
    await expect(card(page, W.help)).toBeVisible();
    await reply(page).fill(LONG);
    await fits(page, main(page), 'one question');
    await tappable(page, 'one question');
    await openWho(page);
    await fits(page, dialog(page, W.W9.choose), 'who answers');
    await press(dialog(page, W.W9.choose), 'Cancel').click();
    const d = await openLimit(page);
    await choose(d, W.limit, W.W12.only);
    await expect(d.getByRole('checkbox').first()).toBeVisible();
    await fits(page, d, 'who can see it');
    await inOrder(d, ['Cancel', 'Save'], 'the buttons of the drawer');
    await press(d, 'Cancel').click();
    await hop(page, at('q2'));
    await expect(main(page).locator('pp-page-header').getByText(W.W5.only)).toBeVisible();
    await fits(page, main(page), 'a limited question');
  });

  test('NH-466 AC-23 By keyboard alone: reply, both drawers and closing; the focus goes in and comes back', async ({ page, w, s }) => {
    await go(w, s, at(), withEmployee());
    await ready(page);
    const inside = (name: string) => page.evaluate((n) => { const d = document.activeElement?.closest('[role="dialog"], [role="alertdialog"]'); return !!d && (document.getElementById(d.getAttribute('aria-labelledby') ?? '')?.textContent ?? '').trim() === n; }, name);
    for (const [button, name] of [[press(main(page), W.limit), W.limit], [press(main(page), W.W9.choose), W.W9.choose], [press(main(page), W.W8.button), W.W8.heading]] as const) {
      await button.focus();
      await page.keyboard.press('Enter');
      await expect(dialog(page, name)).toBeVisible();
      await expect.poll(() => inside(name), `${name}: the focus goes in`).toBe(true);
      for (let i = 0; i < 12; i += 1) { await page.keyboard.press('Tab'); expect(await inside(name), `${name}: and stays in`).toBe(true); }
      await page.keyboard.press('Escape');
      await expect(dialog(page, name)).toHaveCount(0);
      await expect(button, `${name}: and comes back`).toBeFocused();
    }
    expect(s.posts(), 'Escape sends nothing').toEqual([]);
    await reply(page).focus();
    await page.keyboard.type('Typed by hand');
    await page.keyboard.press('Tab');
    const choose = main(page).locator('input[type="file"]'); // child lock nh-466.2: from HD-11 on, "Add a file" stands between the box and the button
    if (await choose.count()) { await expect(choose).toBeFocused(); await page.keyboard.press('Tab'); }
    await expect(send(page)).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(messages(page)).toContainText('Typed by hand');
  });

  test('NH-466 AC-23 Both pages and both drawers can be read in light and dark, and every control has a name', async ({ page, w, s }) => {
    test.slow();
    await go(w, s, LIST, [...DESK(), ...FULL()]);
    await expect.poll(async () => (await titles(page)).length).toBeGreaterThan(5);
    await readable(page, 'main', 'the list');
    await hop(page, at());
    await expect(card(page, W.help)).toBeVisible();
    await readable(page, 'main', 'one question');
    await openWho(page);
    await readable(page, '[role="dialog"]', 'who answers');
    await press(dialog(page, W.W9.choose), 'Cancel').click();
    await choose(await openLimit(page), W.limit, W.W12.only);
    await expect(dialog(page, W.limit).getByRole('checkbox').first()).toBeVisible();
    await readable(page, '[role="dialog"]', 'who can see it');
  });
});
