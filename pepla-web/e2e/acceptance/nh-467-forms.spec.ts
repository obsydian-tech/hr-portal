import type { Locator, Page } from '@playwright/test';
import { ON_DEV, expect } from './support/fixtures';
import {
  LIST, P, Server, W, at, card, choose, chosen, dialog, field, fits, go, h1, hop, inOrder, link, list, main, nowhere, options, press, readable, ready, squeeze, table, test, who, words,
} from './support/nh-466/page';
import { PAY, WHO, answered, by, crew, bodyOf, limit, noteRow, q, statusOf, step, type Q } from './support/nh-466/world';
import { A, hrMessage, human, pk, type Row } from './support/nh-465/world';
import { callOf } from './support/nh-458/calls';
import { CLOSE, OPEN, PASTED_PHONE, PHONE } from './support/nh-515/signs';

/**
 * NH-467 (HD-10, amber): the two drawers "Save this as a company answer" and "Add a question for someone", and what stands on HR's question afterwards
 * (AC-3, AC-4, the page side of AC-5, AC-9 and AC-14, and spec 6.3), at 1280 and at 390. The pages talk to the REAL helpDeskHr of this tree beside the
 * browser, on the stand-in AWS (support/nh-466/page.ts). No AWS, no AI, no email. The words are those of the spec and no others; W-1 to W-6 stand once,
 * in WORDS. What these tests settle where the spec is silent is in cards/nh-467.md (T-467.n). It is Monday 11 January 2027, 09:14.
 */
test.beforeEach(() => { test.skip(ON_DEV, 'Runs before merge, with the stand-in.'); });

export const WORDS = {
  save: 'Save this as a company answer', saveLine: 'The next person who searches finds it without asking.', help: 'Take out names and anything about one person.', draft: 'Save as a draft', publish: 'Publish',
  add: 'Add a question for someone', addLine: 'For people who phoned, walked in, or cannot sign in.', asking: 'Who is asking?', what: 'What did they ask?', topic: 'Topic', who: 'Who answers?', cancel: 'Cancel', addIt: 'Add the question',
  noEmail: (n: string) => `${n} has no email address. Give them the answer yourself.`,
  W1: 'Saved as an answer', W2: 'This question is limited, so its reply cannot be saved as an answer.', W3: /Found: (.+)\. Press again if this is right\./, W4: 'You cannot add a question for yourself. Use Ask HR.',
  W5: (n: string) => `${n} cannot sign in yet. Give them the answer yourself.`, W6: (n: string) => `Added by ${n}`,
} as const;
const ANSWERS = '/help-desk/answers';
const REPLY_AT = '2027-01-09T08:00:00.000Z';
const ASKED = 'How do I get a letter for my bank?\nIt is for a home loan.';
const REPLIED = 'Ask at the front desk.\nIt takes one working day.';

// ---------------------------------------------------------------- rows
/** One of HR's messages, by one of HR (Lerato unless said). */
const said = (id: string, when: string, text: string, kind: 'reply' | 'ask' = 'reply', person = 'hrtwo-a', name: string | null = null): Row => ({ ...hrMessage(id, when, `hr-${when}`, A, text), kind, by: person, by_name: name ?? who(person) });
/** A question HR replied to: with the employee, or still with HR when `state` says so. */
const replied = (id = 'q1', m: Q = {}, reply = REPLIED): Row[] => [
  ...q(id, { state: 'EMPLOYEE', words: ASKED, changed: REPLY_AT, version: 2, ...m, more: { hr_last: 'reply', first_reply_at: REPLY_AT, ...m.more } }), said(id, REPLY_AT, reply),
];
const MANDLA = human(A, 'mandla-a', { first_name: 'Mandla', last_name: 'Dlamini', job_title: 'Night cleaner', work_email: undefined, user_sub: undefined });
const THABO = human(A, 'thabo-a', { first_name: 'Thabo', last_name: 'Nkosi', job_title: 'Driver', work_email: 'planted.thabo@sunbird.example', user_sub: undefined });
const SIPHOSETHU = human(A, 'sethu-a', { first_name: 'Siphosethu', preferred_name: 'Sipho', last_name: 'van Wyk-Ndlovu', job_title: 'Picker' });
const NEW = [MANDLA, THABO, SIPHOSETHU];

const items = async (s: Server): Promise<any[]> => (await s.rows()).filter((r) => String(r.pk).startsWith(`${pk(A, 'ITEM')}#`) || r.pk === pk(A, 'ITEMS'));
const heads = async (s: Server): Promise<any[]> => { const by_ = new Map<string, any>(); for (const r of await items(s)) if (r.state && r.item_id) by_.set(String(r.item_id), r); return [...by_.values()]; };
/** The server does this for the person at the page, and the page never hears it. */
async function itIsDone(s: Server, path: string, body: Record<string, unknown>): Promise<void> {
  const r = await s.ask(step(callOf('POST', path), s.me, { body }));
  expect(statusOf(r), JSON.stringify(bodyOf(r))).toBe(201);
}
const drawer = (page: Page): Locator => dialog(page, WORDS.save);
const adder = (page: Page): Locator => dialog(page, WORDS.add);
const saveButton = (page: Page): Locator => main(page).getByRole('button', { name: WORDS.save, exact: true });
const saves = (s: Server) => s.posts().filter((c) => /^\/hr\/items/.test(c.path));
const question = (page: Page): Locator => field(drawer(page), 'Question');
const answer = (page: Page): Locator => field(drawer(page), 'Answer');

/** The drawer has slid in. */
const still = (l: Locator): Promise<void> => expect.poll(() => l.evaluate((e) => (e.closest('.cdk-overlay-container') ?? e).getAnimations({ subtree: true }).filter((a) => a.playState === 'running').length)).toBe(0);
/** `readable`, with the colours changing at once: a field that is still fading from light to dark would be measured half way. */
async function inBothThemes(page: Page, part: string, what: string): Promise<void> {
  await page.addStyleTag({ content: '*, *::before, *::after { transition: none !important; }' });
  await readable(page, part, what);
}
/** The drawer at this width: nothing in it is cut or off the side, and its two buttons are on the screen. */
async function drawerFits(page: Page, d: Locator, what: string): Promise<void> {
  await fits(page, d.locator('.pp-drawer__body'), what);
  const wide = page.viewportSize()!.width;
  for (const b of await d.locator('.pp-drawer__footer button').all()) { const r = (await b.boundingBox())!; expect(r.x >= 0 && r.x + r.width <= wide, `${what}: "${await b.innerText()}" is on the screen`).toBe(true); }
}
/** Goes there with the Tab key, as somebody without a mouse does. */
async function tabTo(page: Page, to: Locator): Promise<void> {
  const there = () => to.evaluate((e) => e === document.activeElement);
  for (let i = 0; i < 20 && !(await there()); i++) await page.keyboard.press('Tab');
  await expect(to, 'reached with the Tab key').toBeFocused();
}
/** The people's own departments, which the form offers. */
async function departmentsAre(page: Page, departments: string[]): Promise<void> {
  const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'GET, OPTIONS', 'content-type': 'application/json' };
  await page.route((u) => /\/v1\/people\/?$/.test(u.pathname), (x) => (x.request().method() === 'OPTIONS' ? x.fulfill({ status: 204, headers }) : x.fulfill({ status: 200, headers, body: JSON.stringify({ people: [], total: 0, page: 1, page_size: 50, departments, counts: { people: 40, starting_soon: 0 }, capped: false }) })));
}
async function openSave(page: Page): Promise<Locator> {
  await saveButton(page).click();
  const d = drawer(page);
  await expect(d).toBeVisible();
  await expect(answer(page)).toBeVisible();
  await still(d);
  return d;
}

// ================================================================================================ AC-3
test.describe('AC-3: "Save this as a company answer"', () => {
  test('it starts with the first line of the question that has words, HR\'s newest reply, the topic of today, and Everyone; never a question back or a note', async ({ page, w, s }) => {
    const rows = [
      ...replied('q1', { topic: PAY, words: `\n   \n${ASKED}`, more: { hr_last: 'ask' } }, 'An older reply.'), said('q1', '2027-01-09T09:00:00.000Z', REPLIED), said('q1', '2027-01-09T10:00:00.000Z', 'Which bank is it?', 'ask'),
      noteRow('q1', 'n1', 'hr', 'Zebra7 is a note.'),
    ];
    await go(w, s, at(), rows);
    await expect(saveButton(page)).toHaveCount(1);
    await expect(drawer(page), 'it never opens by itself').toHaveCount(0);
    const d = await openSave(page);
    await inOrder(d, [WORDS.save, WORDS.saveLine, 'Question', 'Answer', WORDS.help, WORDS.topic, 'Who can see it', 'Everyone', 'One department', 'Only HR', WORDS.draft, WORDS.publish], 'as drawn');
    await expect(question(page)).toHaveValue('How do I get a letter for my bank?');
    await expect(answer(page)).toHaveValue(REPLIED);
    await expect(answer(page)).toHaveAccessibleDescription(new RegExp(WORDS.help.replace('.', '\\.')));
    expect(await chosen(list(d, WORDS.topic))).toBe('Topic pay');
    await expect(d.getByRole('radio', { name: 'Everyone', exact: true })).toBeChecked();
    await expect(d.getByText(/Check it again/), 'no date to choose').toHaveCount(0);
    await drawerFits(page, d, 'the drawer');
    await inBothThemes(page, '[role="dialog"]', 'the drawer');
    // Only the keyboard, and back on the button that opened it.
    await page.keyboard.press('Escape');
    await expect(d).toHaveCount(0);
    await expect(saveButton(page), 'the focus is back on the button').toBeFocused();
    await page.keyboard.press('Enter');
    await expect(drawer(page)).toBeVisible();
    await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]')), { message: 'the focus is in the drawer' }).toBe(true);
    expect(saves(s), 'nothing is sent by looking').toEqual([]);
  });

  test('"Save as a draft": a draft for a year, no publishing; then "Saved as an answer" for all of HR and no button', async ({ page, w, s }) => {
    await go(w, s, at(), replied('q1', { topic: PAY }));
    const d = await openSave(page);
    await question(page).fill('How do I get a letter for a bank?');
    await press(d, WORDS.draft).click();
    await expect(page).toHaveURL(ANSWERS);
    await expect(main(page).getByText('How do I get a letter for a bank?')).toBeVisible();
    expect(saves(s).map((c) => [c.path, c.status])).toEqual([['/hr/items', 201]]);
    const { request_id, ...sent } = saves(s)[0]!.body;
    expect(request_id).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
    expect(sent).toEqual({ kind: 'question', title: 'How do I get a letter for a bank?', words: REPLIED, topic_id: 'pay', audience: { kind: 'all' }, review_on: '2028-01-11', from_question: 'q1' });
    expect((await heads(s)).map((i) => i.state)).toEqual(['DRAFT']);
    for (const me of [WHO.hr, WHO.hr2]) {
      s.me = me;
      await hop(page, LIST);
      await expect(h1(page)).toHaveText(W.title);
      await hop(page, at());
      await expect(words(main(page), WORDS.W1)).toBeVisible();
      await expect(saveButton(page)).toHaveCount(0);
    }
  });

  test('"Publish" saves the draft first and then publishes it; the topic, the department and "Only HR" go along', async ({ page, w, s }) => {
    await departmentsAre(page, ['Dispatch', 'Packing']);
    await go(w, s, at(), replied('q1', { topic: PAY }));
    const d = await openSave(page);
    await list(d, WORDS.topic).selectOption({ label: 'Topic leave' });
    await d.getByRole('radio', { name: 'One department', exact: true }).check();
    await press(d, WORDS.publish).click();
    await expect(d.getByText('This is required'), 'which department').toBeVisible();
    expect(saves(s)).toEqual([]);
    const department = list(d, 'Department');
    await expect.poll(() => options(department)).toEqual(expect.arrayContaining(['Dispatch', 'Packing']));
    await department.selectOption({ label: 'Dispatch' });
    await d.getByRole('radio', { name: 'Only HR', exact: true }).check();
    await expect(department, 'only with "One department"').toHaveCount(0);
    await press(d, WORDS.publish).click();
    await expect(page).toHaveURL(ANSWERS);
    const calls = saves(s);
    expect(calls.map((c) => c.path.replace(/items\/[^/]+/, 'items/{id}'))).toEqual(['/hr/items', '/hr/items/{id}/publish']);
    expect(calls[0]!.body).toMatchObject({ topic_id: 'leave', audience: { kind: 'hr' } });
    expect((await heads(s)).map((i) => i.state)).toEqual(['PUBLISHED']);
  });

  test('"One department" saves it for the department HR chose', async ({ page, w, s }) => {
    await departmentsAre(page, ['Dispatch', 'Packing']);
    await go(w, s, at(), replied('q1', { topic: PAY }));
    const d = await openSave(page);
    await d.getByRole('radio', { name: 'One department', exact: true }).check();
    const department = list(d, 'Department');
    await expect(department).toBeVisible();
    await department.selectOption({ label: 'Packing' });
    await press(d, WORDS.draft).click();
    await expect(page).toHaveURL(ANSWERS);
    expect(saves(s).map((c) => c.body)).toMatchObject([{ audience: { kind: 'department', department: 'Packing' } }]);
  });

  test('with the keyboard alone: opened, changed and published', async ({ page, w, s }) => {
    await go(w, s, at(), replied('q1', { topic: PAY }));
    await expect(saveButton(page)).toBeVisible();
    await saveButton(page).focus();
    await page.keyboard.press('Enter');
    await expect(answer(page)).toBeVisible();
    await still(drawer(page));
    await tabTo(page, question(page));
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('Typed by keyboard');
    await tabTo(page, answer(page));
    await tabTo(page, list(drawer(page), WORDS.topic));
    await tabTo(page, press(drawer(page), WORDS.draft));
    await tabTo(page, press(drawer(page), WORDS.publish));
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(ANSWERS);
    expect((await heads(s)).map((i) => [i.title, i.state])).toEqual([['Typed by keyboard', 'PUBLISHED']]);
  });

  test('a question without a topic, or under one that is hidden now: no topic is chosen and one must be; the first line is cut at a space within 200', async ({ page, w, s }) => {
    const long = `${'word '.repeat(60)}end`;
    await go(w, s, at(), [...replied('q1', { topic: null, words: long }), ...replied('q2', { topic: { ...PAY, id: 'hours', name: 'Topic hours' } })]);
    const d = await openSave(page);
    const title = await question(page).inputValue();
    expect(title.length).toBeLessThanOrEqual(200);
    expect(title.length, 'as much as fits').toBeGreaterThan(190);
    expect(long.startsWith(`${title} `), 'cut at a space').toBe(true);
    expect(await chosen(list(d, WORDS.topic))).toBe('');
    await press(d, WORDS.draft).click();
    await expect(d.getByText('This is required')).toBeVisible();
    expect(saves(s)).toEqual([]);
    await page.keyboard.press('Escape');
    await hop(page, LIST);
    await expect(h1(page)).toHaveText(W.title);
    await hop(page, at('q2'));
    const two = await openSave(page);
    expect(await chosen(list(two, WORDS.topic)), 'the topic is hidden now').toBe('');
    expect((await options(list(two, WORDS.topic))).map(squeeze).filter(Boolean).sort()).toEqual(['Topic leave', 'Topic letters', 'Topic pay']);
  });

  test('a publish that fails leaves one draft and the words; pressing again publishes that one', async ({ page, w, s }) => {
    await go(w, s, at(), replied('q1', { topic: PAY }));
    const d = await openSave(page);
    await answer(page).fill('Ask at the desk by the door.');
    s.next('POST', /\/publish$/, 500);
    await press(d, WORDS.publish).click();
    await expect(d.getByText(W.notSaved)).toBeVisible();
    await expect(answer(page)).toHaveValue('Ask at the desk by the door.');
    await page.waitForTimeout(800); // a page that tries again by itself has done so by now
    expect((await heads(s)).map((i) => i.state), 'the draft is there').toEqual(['DRAFT']);
    await press(d, WORDS.publish).click();
    await expect(page).toHaveURL(ANSWERS);
    expect((await heads(s)).map((i) => i.state), 'one answer, not two').toEqual(['PUBLISHED']);
  });

  test('a first save that fails, and one whose answer got lost: the words stay, and the next press makes one answer', async ({ page, w, s }) => {
    await go(w, s, at(), replied('q1', { topic: PAY }));
    const d = await openSave(page);
    s.next('POST', /^\/hr\/items$/, 'offline');
    await press(d, WORDS.draft).click();
    await expect(d.getByText(W.notSaved)).toBeVisible();
    await expect(answer(page)).toHaveValue(REPLIED);
    await page.waitForTimeout(800); // a page that tries again by itself has done so by now
    expect(await heads(s)).toEqual([]);
    // The next one reaches the server, and only its answer is lost: the save itself is done, by the same person with the same body.
    let lost = 0;
    await page.route((u) => /\/v1\/help-desk\/hr\/items$/.test(u.pathname), async (r) => {
      if (r.request().method() !== 'POST' || lost++) return r.fallback();
      await itIsDone(s, '/hr/items', r.request().postDataJSON());
      await r.abort('connectionreset');
    });
    await press(d, WORDS.draft).click();
    await expect.poll(() => lost).toBe(1);
    await expect(d.getByText(W.notSaved)).toBeVisible();
    expect(await heads(s)).toHaveLength(1);
    await answer(page).fill('Changed after the lost answer.');
    await press(d, WORDS.draft).click();
    await expect(page).toHaveURL(ANSWERS);
    const all = await heads(s);
    expect(all.map((i) => i.state), 'still one answer').toEqual(['DRAFT']);
    expect(JSON.stringify(await items(s)), 'with the words of the last press').toContain('Changed after the lost answer.');
  });

  test('two presses at once make one answer', async ({ page, w, s }) => {
    await go(w, s, at(), replied('q1', { topic: PAY }));
    const d = await openSave(page);
    const held = s.hold('POST', /^\/hr\/items$/);
    await press(d, WORDS.draft).evaluate((b: HTMLElement) => { b.click(); b.click(); });
    await held.reached;
    await press(d, WORDS.draft).click({ force: true, timeout: 1000 }).catch(() => undefined);
    held.go();
    await expect(page).toHaveURL(ANSWERS);
    expect(saves(s).filter((c) => c.path === '/hr/items')).toHaveLength(1);
    expect(await heads(s)).toHaveLength(1);
  });

  test('limited by a colleague while HR types: it says so, the words stay, nothing is saved', async ({ page, w, s }) => {
    await go(w, s, at(), replied('q1', { topic: PAY }));
    const d = await openSave(page);
    await answer(page).fill('Half a day of typing.');
    await s.they(limit(WHO.hr2, { version: 2, people: ['hr-a', 'hrtwo-a'] }));
    await press(d, WORDS.publish).click();
    await expect(d.getByText(WORDS.W2)).toBeVisible();
    await expect(answer(page)).toHaveValue('Half a day of typing.');
    await page.waitForTimeout(800); // a page that tries again by itself has done so by now
    expect(await heads(s)).toEqual([]);
    expect(saves(s), 'and nothing is published').toHaveLength(1);
  });

  test('the button on an ordinary question; none before HR replied, on a limited question, and for somebody outside HR; no "Saved as an answer" there either', async ({ page, w, s }) => {
    const rows = [...replied('q0', { topic: PAY, words: 'An ordinary one' }), ...q('q1', { topic: PAY }), ...replied('q2', { topic: PAY, limit: ['hr-a'], words: 'Limited one' }), ...replied('q3', { topic: PAY, limit: ['hr-a'], words: 'Limited and saved', more: { saved_answer: true } }), ...answered({ pay: [by.name('named-a')] })];
    await go(w, s, at(), rows);
    await ready(page);
    await hop(page, LIST);
    await expect(h1(page)).toHaveText(W.title);
    await hop(page, at('q0'));
    await ready(page, 'An ordinary one');
    await expect(saveButton(page)).toBeVisible();
    for (const [id, title] of [['q1', 'Words of q1'], ['q2', 'Limited one'], ['q3', 'Limited and saved']] as const) {
      await hop(page, LIST);
      await expect(h1(page)).toHaveText(W.title);
      await hop(page, at(id));
      await ready(page, title);
      await expect(main(page).getByText(WORDS.save), title).toHaveCount(0);
      await expect(main(page).getByText(WORDS.W1), title).toHaveCount(0);
    }
  });

  test('somebody outside HR who answers the topic reads who added it, and has no button and no line', async ({ page, w, s }) => {
    s.me = WHO.named;
    await go(w, s, at('q4'), [...replied('q4', { topic: PAY, words: 'A plain one', more: { source: 'hr', added_by: 'hr-a', added_by_name: 'Nandi Buthelezi' } }), ...answered({ pay: [by.name('named-a')] })], [], P.employee);
    await ready(page, 'A plain one');
    await expect(main(page).getByText(REPLIED.split('\n')[0]!)).toBeVisible();
    await expect(words(main(page), WORDS.W6('Nandi Buthelezi'))).toBeVisible();
    await expect(main(page).getByText(WORDS.save)).toHaveCount(0);
    await expect(main(page).getByText(WORDS.W1)).toHaveCount(0);
  });

  test('after sending a reply the button stands beside "Reply sent"; nothing opens by itself; it starts with the reply just sent', async ({ page, w, s }) => {
    await go(w, s, at(), q('q1', { topic: PAY, words: ASKED }));
    await ready(page, 'How do I get a letter for my bank?');
    await expect(saveButton(page)).toHaveCount(0);
    await field(main(page), W.yourReply).fill('Come to the office on Friday.');
    await press(main(page), W.sendReply).click();
    const sent = words(page.locator('body'), W.replySent);
    await expect(sent).toBeVisible();
    await expect(saveButton(page).last(), 'below the reply').toBeVisible();
    await expect(drawer(page)).toHaveCount(0);
    // Beside "Reply sent": the smallest part that holds the words and this button is a short message, not the page.
    const beside = page.locator('div, section, p, li').filter({ has: page.getByText(W.replySent, { exact: true }) }).filter({ has: page.getByRole('button', { name: WORDS.save, exact: true }) }).last();
    await expect(beside, 'the button stands beside "Reply sent"').toBeVisible();
    expect((await beside.innerText()).length, 'in the same message').toBeLessThan(200);
    await beside.getByRole('button', { name: WORDS.save, exact: true }).first().click();
    await expect(answer(page)).toHaveValue('Come to the office on Friday.');
  });

  test('what was typed stands in no address, tab name or store of the browser', async ({ page, w, s }) => {
    await go(w, s, at(), replied('q1', { topic: PAY }));
    const d = await openSave(page);
    await answer(page).fill('zebra crossing at the gate');
    await question(page).fill('Where is the quokka?');
    for (const typed of ['zebra crossing', 'quokka']) await nowhere(page, typed, 'while typing');
    await press(d, WORDS.draft).click();
    await expect(page).toHaveURL(ANSWERS);
    await nowhere(page, 'zebra crossing', 'after saving');
    await expect(page).not.toHaveTitle(/quokka/);
  });
});

// ================================================================================================ AC-4
test.describe('AC-4: the check for names and numbers', () => {
  /** What the page says it found, or null. */
  const found = async (page: Page): Promise<string | null> => WORDS.W3.exec(squeeze(await drawer(page).innerText()))?.[1] ?? null;
  const PEOPLE = { asker: 'sethu-a', writer: 'hrthree-a' };
  const rows = (): Row[] => [
    ...replied('q1', { topic: PAY, asker: PEOPLE.asker, more: { hr_last: 'reply' } }, 'A clean older reply.'), said('q1', '2027-01-09T07:00:00.000Z', 'First.', 'reply', PEOPLE.writer),
    // Somebody in HR without a record: only the name the message was sent with is known.
    { ...said('q1', '2027-01-09T07:30:00.000Z', 'Second.', 'reply', 'hr-a', 'Norma Paperless'), by: null },
  ];
  const clean = 'Ask at the front desk.';

  test('each name, email and long number stops the first press of either button: nothing is sent, it says what it found, and the field is ready to change', async ({ page, w, s }) => {
    await go(w, s, at(), rows(), NEW);
    const d = await openSave(page);
    const stops: [string, string, RegExp][] = [
      ['the first name in the record', 'Tell Siphosethu to come.', /Siphosethu/i], ['the name people use', 'Hello Sipho, come by.', /Sipho/i], ['a name with \'s', "Sipho's letter is ready.", /Sipho/i], ['a name with a curly \'s', 'Sipho’s letter is ready.', /Sipho/i],
      ['in capitals', 'SIPHO CAN COME.', /Sipho/i], ['with an accent', 'Dear Síphò', /S[ií]ph[oò]/i], ['the last name', 'Mr van Wyk-Ndlovu', /van Wyk-Ndlovu/i], ['a part of the last name', 'Mr Wyk', /Wyk/i], ['the part after the dash', 'Mr Ndlovu', /Ndlovu/i],
      ['who replied, first name', 'Ask Palesa.', /Palesa/i], ['who replied, last name', 'Ask Ms Radebe.', /Radebe/i], ['who replied without a record', 'Ask Paperless.', /Paperless/i],
      ['an email address', 'Write to letters@sunbird.example now.', /letters@sunbird\.example/], ['an ID number with spaces', 'ID 820314 5083 081', /820314 5083 081/], ['a number with dashes', 'Account 12-34-56', /12-34-56/], ['six digits', 'Badge 123456.', /123456/],
    ];
    let i = 0;
    for (const [what, text, want] of stops) {
      const button = i++ % 2 ? WORDS.publish : WORDS.draft;
      await answer(page).fill(text);
      await press(d, button).click();
      await expect.poll(() => found(page), { message: `${what}: what it found` }).toMatch(want);
      await expect(d.getByText(WORDS.help).first()).toBeVisible();
      await expect(answer(page), `${what}: the field is ready`).toBeFocused();
    }
    await answer(page).fill(clean);
    for (const [text, button] of [['A letter for Sipho', WORDS.publish], ['Is 0215550123 the number?', WORDS.draft]] as const) {
      await question(page).fill(text);
      await press(d, button).click();
      await expect.poll(() => found(page), { message: `in the question: ${text}` }).toMatch(/Sipho|0215550123/);
      await expect(question(page), 'the first field that holds one').toBeFocused();
    }
    await answer(page).fill('Ask Palesa.');
    await press(d, WORDS.draft).click();
    await expect.poll(() => found(page), { message: 'one in each field' }).toMatch(/(?=.*0215550123)(?=.*Palesa)/);
    await expect(question(page)).toBeFocused();
    await drawerFits(page, d, 'the drawer with the line');
    await inBothThemes(page, '[role="dialog"]', 'the drawer with the line');
    expect(saves(s), 'nothing was sent by any of them').toEqual([]);
  });

  for (const button of [WORDS.draft, WORDS.publish]) {
    test(`"${button}": the same press with the same text goes on; changed text is looked at again, also when it holds the same name`, async ({ page, w, s }) => {
      await go(w, s, at(), rows(), NEW);
      const d = await openSave(page);
      await answer(page).fill('Ask Palesa at the desk.');
      await press(d, button).click();
      await expect.poll(() => found(page)).toMatch(/Palesa/);
      await answer(page).fill('Ask Palesa at the front desk.');
      await press(d, button).click();
      await expect.poll(() => found(page)).toMatch(/Palesa/);
      await page.waitForTimeout(300);
      expect(saves(s), 'changed text: checked again').toEqual([]);
      await press(d, button).click();
      await expect(page).toHaveURL(ANSWERS);
      expect((await heads(s)).map((x) => x.state)).toEqual([button === WORDS.draft ? 'DRAFT' : 'PUBLISHED']);
      expect(saves(s)[0]!.body.words).toBe('Ask Palesa at the front desk.');
    });
  }

  test('after a publish that failed, changed words are looked at for names again, and they are the ones published', async ({ page, w, s }) => {
    await go(w, s, at(), rows(), NEW);
    const d = await openSave(page);
    await answer(page).fill('Ask at the desk.');
    s.next('POST', /\/publish$/, 500);
    await press(d, WORDS.publish).click();
    await expect(d.getByText(W.notSaved)).toBeVisible();
    const sent = saves(s).length;
    await answer(page).fill('Ask Palesa at the front desk.');
    await press(d, WORDS.publish).click();
    await expect.poll(() => found(page)).toMatch(/Palesa/);
    await page.waitForTimeout(300);
    expect(saves(s).length, 'a new name: nothing is sent at the first press').toBe(sent);
    await press(d, WORDS.publish).click();
    await expect(page).toHaveURL(ANSWERS);
    expect((await heads(s)).map((i) => i.state)).toEqual(['PUBLISHED']);
    const texts = (await items(s)).map((r) => r.words);
    expect(texts, 'the words on the screen are the ones kept').toContain('Ask Palesa at the front desk.');
    expect(saves(s).filter((c) => /publish/.test(c.path)).length).toBe(2);
    expect(saves(s).filter((c) => c.body?.words === 'Ask Palesa at the front desk.').length, 'sent as a change to the draft').toBe(1);
  });

  test('a name inside a longer word, one letter of a name, a short number and a name nobody here has do not stop it', async ({ page, w, s }) => {
    await go(w, s, at(), [...replied('q1', { topic: PAY, asker: 'mandla-a' })], [{ ...MANDLA, last_name: 'D Dlamini' }]);
    const d = await openSave(page);
    await answer(page).fill('Mandlakazi Street 12345, floor 3. Ask Thabo in room 12 or 34. Dlaminis welcome. D is the door, M too.');
    await press(d, WORDS.draft).click();
    await expect(page).toHaveURL(ANSWERS);
    expect(await heads(s)).toHaveLength(1);
  });
});

// ================================================================================================ AC-5, the page side
const person = (d: Locator, label: string): Locator => d.getByRole('combobox', { name: label, exact: true }).and(d.locator('input')).or(d.getByRole('textbox', { name: label, exact: true }));
async function pick(page: Page, box: Locator, typed: string, name: string): Promise<void> {
  await box.fill('');
  await box.pressSequentially(typed, { delay: 20 });
  await page.getByRole('option').filter({ hasText: name }).click();
  await expect(page.getByRole('option').filter({ hasText: name }), 'the choice is taken before anything else is typed').toHaveCount(0);
}
const answererBox = (d: Locator): Locator => d.getByPlaceholder('Search for a person').last();
async function openAdd(page: Page): Promise<Locator> {
  await main(page).getByRole('button', { name: WORDS.add, exact: true }).click();
  const d = adder(page);
  await expect(d.getByRole('textbox', { name: WORDS.what, exact: true })).toBeVisible();
  await still(d);
  return d;
}
const what = (d: Locator): Locator => field(d, WORDS.what);
const adds = (s: Server) => s.posts('/hr/questions');
const menu = (page: Page): Promise<string | null> => page.locator('pp-side-navigation a[href="/help-desk/questions"]').evaluate((a) => (/\d[\d,+]*/.exec((a.textContent ?? '').trim()) ?? [null])[0]);

test.describe('AC-5: "Add a question for someone"', () => {
  test('as drawn; for somebody without an email: the line, the question in the list with the counts one up, and the focus back on the button', async ({ page, w, s }) => {
    await go(w, s, LIST, [...q('q1', { topic: PAY }), ...answered({ pay: [by.name('named-a')], leave: [by.group('g1')] }), ...crew({ g1: [['member-a']] })], NEW);
    await expect(words(main(page), W.waiting(1))).toBeVisible();
    await expect.poll(() => menu(page)).toBe('1');
    const d = await openAdd(page);
    await inOrder(d, [WORDS.add, WORDS.addLine, WORDS.asking, WORDS.what, WORDS.topic, WORDS.who, WORDS.cancel, WORDS.addIt], 'as drawn');
    await expect(d.getByText(/email address|sign in yet/), 'nothing about anyone yet').toHaveCount(0);
    expect((await options(list(d, WORDS.topic))).map(squeeze)).toEqual(['No topic', 'Topic letters', 'Topic pay', 'Topic leave']);
    expect(await chosen(list(d, WORDS.topic))).toBe('No topic');
    await pick(page, person(d, WORDS.asking), 'mandla', 'Mandla Dlamini');
    await expect(person(d, WORDS.asking)).toHaveValue('Mandla Dlamini, Night cleaner');
    await expect(d.getByText(WORDS.noEmail('Mandla'), { exact: true })).toBeVisible();
    await expect(d.getByText('will get an email'), 'no email is promised').toHaveCount(0);
    await what(d).fill('When does his next payslip come?\nHe works nights.');
    await list(d, WORDS.topic).selectOption({ label: 'Topic pay' });
    await drawerFits(page, d, 'the drawer');
    await inBothThemes(page, '[role="dialog"]', 'the drawer');
    await press(d, WORDS.addIt).click();
    await expect(d).toHaveCount(0);
    await expect(words(main(page), W.waiting(2))).toBeVisible();
    await expect.poll(() => table(page).then((r) => r.map((c) => c.slice(0, 4)))).toContainEqual(['When does his next payslip come?', 'Mandla Dlamini', 'Topic pay', who('named-a')]);
    await expect.poll(() => menu(page), { message: 'the number in the menu' }).toBe('2');
    await expect(main(page).getByRole('button', { name: WORDS.add, exact: true }), 'the focus is back').toBeFocused();
    const { request_id, ...sent } = adds(s)[0]!.body;
    expect(request_id).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
    expect(sent).toEqual({ person_id: 'mandla-a', words: 'When does his next payslip come?\nHe works nights.', topic_id: 'pay', answered_by: null });
    // On its own page: who added it, and that he cannot be reached, above the reply.
    await link(main(page), 'When does his next payslip come?').click();
    await ready(page, 'When does his next payslip come?');
    await expect(words(card(page, W.messages), WORDS.W6(who('hr-a')))).toBeVisible();
    await inOrder(main(page), [W.messages, WORDS.W6(who('hr-a')), WORDS.noEmail('Mandla'), W.yourReply], 'the line stands above the reply');
    await fits(page, main(page), 'the question');
  });

  test('with the keyboard alone: opened, filled in and added', async ({ page, w, s }) => {
    await go(w, s, LIST, [], NEW);
    const open_ = main(page).getByRole('button', { name: WORDS.add, exact: true });
    await expect(open_).toBeVisible();
    await open_.focus();
    await page.keyboard.press('Enter');
    const d = adder(page);
    await expect(what(d)).toBeVisible();
    await still(d);
    await tabTo(page, person(d, WORDS.asking));
    await page.keyboard.type('mandla', { delay: 20 });
    await expect(page.getByRole('option').filter({ hasText: 'Mandla Dlamini' })).toBeVisible();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(person(d, WORDS.asking)).toHaveValue(/^Mandla Dlamini/);
    await tabTo(page, what(d));
    await page.keyboard.type('Asked by keyboard');
    await tabTo(page, list(d, WORDS.topic));
    await tabTo(page, list(d, WORDS.who));
    await tabTo(page, press(d, WORDS.addIt));
    await page.keyboard.press('Enter');
    await expect(d).toHaveCount(0);
    expect(adds(s).map((c) => [c.body.person_id, c.body.words])).toEqual([['mandla-a', 'Asked by keyboard']]);
  });

  test('"Who answers?" follows the topic until HR chooses somebody; the asker is not offered there; "No topic" is sent as none', async ({ page, w, s }) => {
    await go(w, s, LIST, [...answered({ pay: [by.name('named-a')], leave: [by.group('g1')] }), ...crew({ g1: [['member-a']] })], NEW);
    const d = await openAdd(page);
    const answers = list(d, WORDS.who);
    expect(await chosen(answers)).toBe(W.everyone);
    await list(d, WORDS.topic).selectOption({ label: 'Topic pay' });
    await expect.poll(() => chosen(answers)).toBe(who('named-a'));
    await list(d, WORDS.topic).selectOption({ label: 'Topic leave' });
    await expect.poll(() => chosen(answers)).toBe('Crew g1 a');
    await pick(page, person(d, WORDS.asking), 'zodwa', who('zodwa-a'));
    await choose(d, WORDS.who, W.aPerson);
    await answererBox(d).pressSequentially('zodwa', { delay: 20 });
    await page.waitForTimeout(700);
    await expect(page.getByRole('option').filter({ hasText: who('zodwa-a') }), 'the asker is not offered').toHaveCount(0);
    await pick(page, answererBox(d), 'lerato', who('hrtwo-a'));
    await list(d, WORDS.topic).selectOption({ label: 'No topic' });
    await expect(answererBox(d), 'the choice stays when the topic changes').toHaveValue(new RegExp(who('hrtwo-a')));
    await what(d).fill('Where are the lockers?');
    await press(d, WORDS.addIt).click();
    await expect(d).toHaveCount(0);
    expect(adds(s)[0]!.body).toMatchObject({ person_id: 'zodwa-a', topic_id: null, answered_by: 'hrtwo-a' });
    await expect.poll(() => table(page).then((r) => r.map((c) => c.slice(0, 4)))).toEqual([['Where are the lockers?', who('zodwa-a'), W.noTopic, who('hrtwo-a')]]);
  });

  test('somebody with an email who cannot sign in: its own line; somebody who can: no line; an answerer without a list: the link first', async ({ page, context, w, s }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => undefined);
    await go(w, s, LIST, [], NEW);
    const d = await openAdd(page);
    await pick(page, person(d, WORDS.asking), 'zodwa', who('zodwa-a'));
    await expect(d.getByText(/Give them the answer yourself/)).toHaveCount(0);
    await pick(page, person(d, WORDS.asking), 'thabo', 'Thabo Nkosi');
    await expect(d.getByText(WORDS.W5('Thabo'), { exact: true })).toBeVisible();
    await expect(page.getByText('planted.thabo'), 'never the address itself').toHaveCount(0);
    await what(d).fill('Is the depot open on Friday?');
    await choose(d, WORDS.who, W.aPerson);
    await pick(page, answererBox(d), 'johan', who('second-a'));
    await press(d, WORDS.addIt).click();
    await expect(d.getByText(W.W11.line(who('second-a')))).toBeVisible();
    await press(d, W.W11.copy).click();
    await expect(press(d, W.W11.copied)).toBeVisible();
    const id = (await s.rows()).find((r) => r.sk === 'HEAD' && r.asker_id === 'thabo-a')!.question_id;
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(new URL(at(id), page.url()).href);
    await page.keyboard.press('Escape');
    await expect(d).toHaveCount(0);
    await expect.poll(() => table(page).then((r) => r.map((c) => c.slice(0, 2)))).toEqual([['Is the depot open on Friday?', 'Thabo Nkosi']]);
    await link(main(page), 'Is the depot open on Friday?').click();
    await inOrder(main(page), [WORDS.W5('Thabo'), W.yourReply], 'above the reply');
  });

  test('HR\'s own name: the line and the way to Ask HR, and nothing is added', async ({ page, w, s }) => {
    await go(w, s, LIST, [], NEW);
    const d = await openAdd(page);
    await pick(page, person(d, WORDS.asking), 'nandi', who('hr-a'));
    await what(d).fill('My own question.');
    const add = press(d, WORDS.addIt);
    if (await add.isEnabled()) await add.click();
    await expect(d.getByText(WORDS.W4)).toBeVisible();
    await expect(d.getByRole('link', { name: 'Ask HR', exact: true })).toHaveAttribute('href', '/ask-hr');
    expect((await s.rows()).filter((r) => r.sk === 'HEAD')).toEqual([]);
  });

  test('nothing filled in is not sent; a failure keeps every choice and the words; two presses, and a press after a lost answer, add one question', async ({ page, w, s }) => {
    await go(w, s, LIST, [], NEW);
    const d = await openAdd(page);
    await press(d, WORDS.addIt).click();
    await expect(d.getByText('This is required')).toHaveCount(2);
    expect(adds(s)).toEqual([]);
    await pick(page, person(d, WORDS.asking), 'mandla', 'Mandla Dlamini');
    await what(d).fill('x'.repeat(4001));
    await press(d, WORDS.addIt).click();
    await expect(d.getByText('This is too long')).toBeVisible();
    expect(adds(s)).toEqual([]);
    await what(d).fill('Where is my payslip?');
    await list(d, WORDS.topic).selectOption({ label: 'Topic pay' });
    s.next('POST', /^\/hr\/questions$/, 500);
    await press(d, WORDS.addIt).click();
    await expect(d.getByText(W.notSaved).or(d.getByText('This could not be sent. Your changes are still here. Try again.'))).toBeVisible();
    await expect(what(d)).toHaveValue('Where is my payslip?');
    await expect(person(d, WORDS.asking)).toHaveValue('Mandla Dlamini, Night cleaner');
    expect(await chosen(list(d, WORDS.topic))).toBe('Topic pay');
    await page.waitForTimeout(800); // a page that tries again by itself has done so by now
    expect((await s.rows()).filter((r) => r.sk === 'HEAD'), 'nothing is sent again by itself').toEqual([]);
    // This time the server adds it and only the answer is lost.
    let lost = 0;
    await page.route((u) => /\/v1\/help-desk\/hr\/questions$/.test(u.pathname), async (r) => {
      if (r.request().method() !== 'POST' || lost++) return r.fallback();
      await itIsDone(s, '/hr/questions', r.request().postDataJSON());
      await r.abort('connectionreset');
    });
    await press(d, WORDS.addIt).click();
    await expect.poll(() => lost).toBe(1);
    await expect(d.getByText(W.notSaved).or(d.getByText('This could not be sent. Your changes are still here. Try again.'))).toBeVisible(); // the page has heard of it
    await expect(press(d, WORDS.addIt)).toBeEnabled();
    await press(d, WORDS.addIt).evaluate((b: HTMLElement) => { b.click(); b.click(); });
    await expect(d).toHaveCount(0);
    expect((await s.rows()).filter((r) => r.sk === 'HEAD'), 'one question').toHaveLength(1);
    expect(new Set(adds(s).map((c) => c.body.request_id)).size, 'the drawer keeps its mark').toBe(1);
    // Another drawer is another question, also with the same words.
    const again = await openAdd(page);
    await expect(what(again), 'a new drawer is empty').toHaveValue('');
    await pick(page, person(again, WORDS.asking), 'mandla', 'Mandla Dlamini');
    await what(again).fill('Where is my payslip?');
    await list(again, WORDS.topic).selectOption({ label: 'Topic pay' });
    await press(again, WORDS.addIt).click();
    await expect(again).toHaveCount(0);
    expect((await s.rows()).filter((r) => r.sk === 'HEAD')).toHaveLength(2);
  });

  test('hidden signs that came along with pasted text do not stop it: they are left out of what is sent, and a box with nothing else is empty (NH-515)', async ({ page, w, s }) => {
    await go(w, s, LIST, [], NEW);
    const d = await openAdd(page);
    await pick(page, person(d, WORDS.asking), 'mandla', 'Mandla Dlamini');
    await what(d).fill(` ${OPEN}${CLOSE} `);
    await press(d, WORDS.addIt).click();
    await expect(d.getByText('This is required')).toHaveCount(1);
    expect(adds(s)).toEqual([]);
    await what(d).fill(`He asks us to call ${PASTED_PHONE}.\nAfter six.`);
    await press(d, WORDS.addIt).click();
    await expect(d).toHaveCount(0);
    expect(adds(s).map((c) => [c.status, c.body.words])).toEqual([[201, `He asks us to call ${PHONE}.\nAfter six.`]]);
  });

  test('"Cancel" and closing add nothing; somebody outside HR has no such button', async ({ page, w, s }) => {
    await go(w, s, LIST, [], NEW);
    const d = await openAdd(page);
    await what(d).fill('Never mind.');
    await nowhere(page, 'never mind', 'while typing');
    await press(d, WORDS.cancel).click();
    await expect(d).toHaveCount(0);
    await expect(main(page).getByRole('button', { name: WORDS.add, exact: true })).toBeFocused();
    expect(adds(s)).toEqual([]);
  });

  test('a named person sees the list without the button, and on the question who added it and that the person cannot be reached', async ({ page, w, s }) => {
    s.me = WHO.named;
    const added = (id: string, asker: string, name: string | null) => q(id, { topic: PAY, asker, words: `Added ${id}`, more: { source: 'hr', added_by: 'hr-a', added_by_name: name } });
    await go(w, s, LIST, [...added('a1', 'mandla-a', 'Nandi Buthelezi'), ...added('a2', 'zodwa-a', null), ...q('a3', { topic: PAY, words: 'Added a3', asker: 'mandla-a' }), ...answered({ pay: [by.name('named-a')] })], NEW, P.employee);
    await expect.poll(() => table(page).then((r) => r.length)).toBe(3);
    await expect(main(page).getByText(WORDS.add)).toHaveCount(0);
    await link(main(page), 'Added a1').click();
    await inOrder(main(page), [WORDS.W6('Nandi Buthelezi'), WORDS.noEmail('Mandla'), W.yourReply], 'a1');
    await hop(page, LIST);
    await link(main(page), 'Added a2').click();
    await expect(words(main(page), WORDS.W6('HR'))).toBeVisible();
    await expect(main(page).getByText(/Give them the answer yourself/), 'she can sign in').toHaveCount(0);
    await hop(page, LIST);
    await link(main(page), 'Added a3').click();
    await ready(page, 'Added a3');
    await expect(main(page).getByText(/Added by|Give them the answer yourself/), 'an ordinary question says neither').toHaveCount(0);
  });
});

// ================================================================================================ AC-9, after what this person does
test.describe('AC-9: the number in the menu after this person did something', () => {
  const START: Row[] = [...q('q1', { topic: PAY }), ...q('q2', { topic: PAY, words: 'Another one' })];
  const did: [string, string, (page: Page) => Promise<void>][] = [
    ['a reply', '1', async (page) => { await field(main(page), W.yourReply).fill('Here it is.'); await press(main(page), W.sendReply).click(); }],
    ['a question back', '1', async (page) => { await press(main(page), W.askHim).click(); await field(main(page), W.W6.field).fill('Which one?'); await press(main(page), W.W6.send).click(); }],
    ['handing it over', '2', async (page) => {
      await press(main(page), W.W9.choose).click();
      const d = dialog(page, W.W9.choose);
      await choose(d, W.who, W.aPerson);
      await pick(page, d.getByPlaceholder('Search for a person'), 'zodwa', who('zodwa-a'));
      await press(d, 'Save').click();
    }],
    ['another topic', '2', async (page) => { await press(main(page), W.W9.choose).click(); const d = dialog(page, W.W9.choose); await list(d, W.topic).selectOption({ label: 'Topic leave' }); await press(d, 'Save').click(); }],
  ];
  for (const [say, want, act] of did) {
    test(`after ${say}: it is asked again at once, without loading the page`, async ({ page, w, s }) => {
      await go(w, s, at(), START);
      await ready(page);
      await expect.poll(() => menu(page)).toBe('2');
      await page.waitForTimeout(300);
      const n = s.calls.filter((c) => c.path === '/hr/today').length;
      await act(page);
      await expect.poll(() => s.calls.filter((c) => c.path === '/hr/today').length, { message: 'asked again' }).toBe(n + 1);
      await expect.poll(() => menu(page)).toBe(want);
    });
  }

  test('after closing, and after limiting it to somebody else', async ({ page, w, s }) => {
    await go(w, s, at(), [...q('q1', { topic: PAY, more: { hr_last: 'reply', first_reply_at: REPLY_AT } }), said('q1', '2027-01-08T07:00:00.000Z', 'An early reply.'), ...q('q2', { topic: PAY, words: 'Another one' }), ...q('q3', { words: 'A third' })]);
    await expect.poll(() => menu(page)).toBe('3');
    await press(main(page), W.W8.button).click();
    await press(dialog(page, W.W8.heading), W.W8.button).click();
    await expect.poll(() => menu(page), { message: 'closed' }).toBe('2');
    await hop(page, LIST);
    await expect(h1(page)).toHaveText(W.title);
    await hop(page, at('q2'));
    await ready(page, 'Another one');
    const n = s.calls.filter((c) => c.path === '/hr/today').length;
    await press(main(page), W.limit).click();
    const d = dialog(page, W.limit);
    await choose(d, W.limit, W.W12.only);
    await d.getByRole('checkbox', { name: new RegExp(who('hrtwo-a')) }).check();
    const me = d.getByRole('checkbox', { name: new RegExp(who('hr-a')) });
    if (await me.isChecked()) await me.uncheck();
    await press(d, 'Save').click();
    await expect.poll(() => s.calls.filter((c) => c.path === '/hr/today').length).toBeGreaterThan(n);
    await expect.poll(() => menu(page), { message: 'one less for this person' }).toBe('1');
  });
});
