import type { Locator, Page } from '@playwright/test';
import { ON_DEV, expect } from './support/fixtures';
import { inSight, sideways } from './support/nh-380-page/team';
import { P, enter, test as base, type World } from './support/nh-459/world';
import { AskFake } from './support/nh-462/ask-fake';
import { MineFake, hrSaid, question, type Question } from './support/nh-465/mine-fake';
import { watchErrors } from './support/rec-ui/harness';

/**
 * NH-563 (HD-08 follow-up, green, small): on one question the employee can tell whether "Yes, sorted" and "Not sorted" were saved.
 *  AC-1 after a saved "Yes, sorted" the page says "Thanks for letting us know." where the "Is this sorted?" card was, and a screen reader hears it.
 *  AC-2 after picking either button, before "Send", one line under the buttons says "Now press Send to save this."
 *  AC-3 when saving fails, or the page changed, the failure line shows under the buttons too, not only beside "Send".
 * Screen text only: no server, role, route or AWS change. No AI. support/nh-465/mine-fake.ts answers the calls in the browser. At 1280 and at 390.
 * The words: the thank-you is Iggie's (NH-518, 31 Dec 2026); "Now press Send to save this." is new (rule 7a, D-563.2); the failure lines are today's.
 * What these tests settle where the card is silent is in cards/nh-563.md (T-563.n). It is Wednesday 13 January 2027, 09:00.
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
const MINE = '/ask-hr/questions';
const THANKS = 'Thanks for letting us know.';
const PRESS = 'Now press Send to save this.';
const NOT_SENT = 'This could not be sent. Your changes are still here. Try again.';
const CHANGED = 'This page has changed. Check it and send it again.';
const NO_RECORD_LINE = "We can't find your record. Ask your HR team.";
const HR_READS = 'Everyone on the HR team can read this question.';
const main = (page: Page): Locator => page.locator('main');
const h1 = (page: Page): Locator => page.locator('main h1');
const words = (page: Page, text: string): Locator => main(page).getByText(text, { exact: true });
const has = async (page: Page, text: string, n = 1, what = text): Promise<void> => expect(words(page, text), what).toHaveCount(n);
const btn = (page: Page, name: 'Yes, sorted' | 'Not sorted' | 'Send'): Locator => main(page).getByRole('button', { name, exact: true });
const back = (page: Page): Locator => main(page).getByRole('textbox', { name: /^\s*Write back to HR\s*(\(optional\))?\s*\*?\s*$/ });
const status = (page: Page): Locator => main(page).locator('[role="status"], [aria-live="polite"]');
const alerts = (page: Page, text: string): Locator => main(page).getByRole('alert').filter({ hasText: text });
const pressed = (l: Locator): Promise<string | null> => l.evaluate((e) => e.getAttribute('aria-pressed') ?? e.getAttribute('aria-checked'));
const textOf = async (page: Page): Promise<string> => (await main(page).innerText()).replace(/\s+/g, ' ');
/** These stand on the page in this order (a line may stand twice, each in its own place). */
const inOrder = (page: Page, want: string[], what: string): Promise<void> => expect.poll(async () => {
  const all = await textOf(page);
  let at = 0;
  for (const w of want) { const i = all.indexOf(w, at); if (i < 0) return `no "${w}" after ${JSON.stringify(all.slice(0, at).slice(-60))} in: ${all}`; at = i + w.length; }
  return 'in order';
}, { message: what }).toBe('in order');
/** Goes to an address inside the running app, as Back does, so what the app keeps in memory stays. */
async function hop(page: Page, path: string): Promise<void> {
  await page.evaluate((p) => { history.pushState(null, '', p); dispatchEvent(new PopStateEvent('popstate', { state: null })); }, path);
}
/** The employee's question, HR has replied, so "Is this sorted?" is there. */
const theirs = (id: string, more: Partial<Question> = {}): Question => question(id, { title: `Title of ${id}`, state: 'EMPLOYEE', hr_last: 'reply', version: 4, messages: [question(id).messages[0]!, hrSaid('It is ready.')], ...more });
const signedIn = new WeakSet<Page>();
async function open(d: Set_, ...qs: Question[]): Promise<void> {
  if (!signedIn.has(d.page)) { await enter(d.w, P.employee); await d.page.clock.setFixedTime(NOW); signedIn.add(d.page); }
  d.api.desk.questions = qs;
  d.api.clear();
  await hop(d.page, `${MINE}/${qs[0]!.id}`);
  await expect(h1(d.page)).toHaveText(qs[0]!.title);
  await expect(qs[0]!.state === 'EMPLOYEE' ? btn(d.page, 'Yes, sorted') : btn(d.page, 'Send')).toBeVisible();
}
const outcomes = (api: MineFake) => api.of('outcome');
/** The line, its box, read from above: where it stands against the buttons and the box for words. */
async function box(l: Locator): Promise<{ top: number; bottom: number }> { const b = (await l.boundingBox())!; return { top: b.y, bottom: b.y + b.height }; }
/** Whole, in the open, not under the top bar, not off the side. */
async function seen(page: Page, l: Locator, what: string): Promise<void> {
  await inSight(page, l, what);
  expect(await sideways(page), `${what}: nothing off the side`).toBeLessThanOrEqual(0);
  expect(await l.evaluate((e) => e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1), `${what}: whole, not clipped`).toBe(false);
}

// ================================================================================================ AC-1

test.describe('AC-1: the thank-you after a saved "Yes, sorted"', () => {
  test('shows once the save has come back, once, where the card was, announced as a status; not before', async ({ d }) => {
    const { page, api } = d;
    await open(d, theirs('q1'));
    await expect(words(page, THANKS), 'not before').toHaveCount(0);
    await inOrder(page, ['Messages', 'Is this sorted?', 'Yes, sorted', 'Not sorted', HR_READS, 'Write back to HR'], 'the card is there at first');
    // The status region is on the page, empty, before the words arrive; one that appears with them may not be read out.
    const waiting = await status(page).filter({ hasNotText: /./ }).first().elementHandle({ timeout: 2000 });
    await btn(page, 'Yes, sorted').click();
    await page.waitForTimeout(300);
    await expect(words(page, THANKS), 'picking saves nothing and thanks for nothing').toHaveCount(0);
    expect(outcomes(api), 'nothing is sent until Send').toEqual([]);
    api.hold('outcome');
    await btn(page, 'Send').dblclick();
    await expect.poll(() => api.waiting()).toBe(1);
    await page.waitForTimeout(300);
    await expect(words(page, THANKS), 'not while the save is on its way').toHaveCount(0);
    api.letGo();
    await expect(words(page, THANKS)).toHaveCount(1);
    await expect(words(page, THANKS)).toBeVisible();
    expect(outcomes(api).length, 'two taps, one call').toBe(1);
    await has(page, 'Is this sorted?', 0);
    await inOrder(page, ['Messages', THANKS, HR_READS, 'Write back to HR'], 'where the card was: after the messages, before who reads it and the box');
    const region = status(page).filter({ hasText: THANKS });
    await expect(region, 'announced').toHaveCount(1);
    expect(await region.evaluate((el, was) => el === was, waiting), 'the region that was already there').toBe(true);
    await seen(page, words(page, THANKS), 'the thank-you');
    await page.waitForTimeout(400);
    await expect(words(page, THANKS), 'still one').toHaveCount(1);
  });

  test('also when words went with it; a reply with no choice, and "Not sorted", do not thank', async ({ d }) => {
    const { page, api } = d;
    await open(d, theirs('q1'));
    await btn(page, 'Yes, sorted').click();
    await back(page).fill('Thank you for the letter.');
    await btn(page, 'Send').click();
    await expect(words(page, THANKS)).toHaveCount(1);
    await has(page, 'Thank you for the letter.', 1, 'the words sent are in the messages');
    expect(outcomes(api).map((c) => c.body.outcome)).toEqual(['sorted']);
    await back(page).fill('And one more thing.');
    await btn(page, 'Send').click();
    await expect.poll(() => api.of('reply').length, 'a reply on the closed question').toBe(1);
    await has(page, 'And one more thing.', 1);
    await expect(words(page, THANKS), 'a later reply takes the thank-you away').toHaveCount(0);

    await open(d, theirs('q2'));
    await btn(page, 'Not sorted').click();
    await btn(page, 'Send').click();
    await has(page, 'Is this sorted?', 0);
    await page.waitForTimeout(400);
    await expect(words(page, THANKS), '"Not sorted" is not thanked').toHaveCount(0);

    await open(d, theirs('q3'));
    await back(page).fill('One more thing.');
    await btn(page, 'Send').click();
    await expect.poll(() => api.of('reply').length).toBe(1);
    await page.waitForTimeout(400);
    await expect(words(page, THANKS), 'a reply with no choice is not thanked').toHaveCount(0);
  });

  test('is not shown when the save fails or is refused; a later try that works shows it and the failure lines go', async ({ d }) => {
    const { page, api } = d;
    await open(d, theirs('q1'));
    await btn(page, 'Yes, sorted').click();
    for (const [what, line, how] of [['error', NOT_SENT, 'error'], ['offline', NOT_SENT, 'offline'], ['refused', NO_RECORD_LINE, [403, { error: 'NO_RECORD' }] as [number, unknown]]] as const) {
      api.trouble('outcome', how);
      await btn(page, 'Send').click();
      await expect(words(page, line).first(), what).toBeVisible();
      await page.waitForTimeout(300);
      await expect(words(page, THANKS), `${what}: no thank-you`).toHaveCount(0);
      await has(page, 'Is this sorted?', 1, `${what}: the card stays`);
      expect(await pressed(btn(page, 'Yes, sorted')), `${what}: the choice stays`).toBe('true');
    }
    await btn(page, 'Send').click();
    await expect(words(page, THANKS)).toHaveCount(1);
    for (const line of [NOT_SENT, NO_RECORD_LINE]) await has(page, line, 0, 'the failure lines go');
  });

  test('belongs to the question it was said on: another question opened afterwards does not carry it, and a save that comes back late thanks on neither', async ({ d }) => {
    const { page, api } = d;
    await open(d, theirs('q1'), theirs('q2'));
    await btn(page, 'Yes, sorted').click();
    await btn(page, 'Send').click();
    await expect(words(page, THANKS)).toHaveCount(1);
    await hop(page, `${MINE}/q2`);
    await expect(h1(page)).toHaveText('Title of q2');
    await expect(btn(page, 'Yes, sorted')).toBeVisible();
    await expect(words(page, THANKS), 'q2 has none').toHaveCount(0);
    expect(await pressed(btn(page, 'Yes, sorted')), 'nothing is picked on q2').not.toBe('true');

    await hop(page, `${MINE}/q1`);
    await expect(h1(page)).toHaveText('Title of q1');
    await expect(words(page, THANKS), 'a question opened again starts clean').toHaveCount(0);

    api.desk.questions = [theirs('q3'), theirs('q4')];
    await hop(page, `${MINE}/q3`);
    await expect(h1(page)).toHaveText('Title of q3');
    await btn(page, 'Yes, sorted').click();
    api.hold('outcome');
    await btn(page, 'Send').click();
    await expect.poll(() => api.waiting()).toBe(1);
    await hop(page, `${MINE}/q4`);
    await expect(h1(page)).toHaveText('Title of q4');
    api.letGo();
    await page.waitForTimeout(500);
    await expect(words(page, THANKS), 'q4 is not thanked for q3').toHaveCount(0);
    await btn(page, 'Yes, sorted').click();
    await btn(page, 'Send').click();
    await expect(words(page, THANKS), 'q4 thanks for its own "Yes"').toHaveCount(1);
  });
});

// ================================================================================================ AC-2

test.describe('AC-2: "Now press Send to save this." after a pick and before Send', () => {
  test('appears once, under both buttons and above the box for words, after either pick; not before; nothing is sent by it', async ({ d }) => {
    const { page, api } = d;
    await open(d, theirs('q1'));
    await has(page, PRESS, 0, 'nothing picked: no line');
    for (const name of ['Yes, sorted', 'Not sorted', 'Yes, sorted'] as const) {
      await btn(page, name).click();
      await has(page, PRESS, 1, `after "${name}"`);
      await inOrder(page, ['Is this sorted?', 'Yes, sorted', 'Not sorted', PRESS, HR_READS, 'Write back to HR', 'Send'], `after "${name}": under the buttons, above the box`);
      const [yes, not, line, field] = [await box(btn(page, 'Yes, sorted')), await box(btn(page, 'Not sorted')), await box(words(page, PRESS)), await box(back(page))];
      expect(line.top, `after "${name}": under "Yes, sorted"`).toBeGreaterThanOrEqual(yes.bottom - 1);
      expect(line.top, `after "${name}": under "Not sorted"`).toBeGreaterThanOrEqual(not.bottom - 1);
      expect(line.bottom, `after "${name}": above the box for words`).toBeLessThanOrEqual(field.top + 1);
      await seen(page, words(page, PRESS), `after "${name}": the line`);
      expect(await pressed(btn(page, name)), `"${name}" is the one picked`).toBe('true');
    }
    await page.waitForTimeout(400);
    expect(api.of('reply', 'outcome'), 'picking sends nothing').toEqual([]);
    await has(page, THANKS, 0);
    await btn(page, 'Send').click();
    await expect(words(page, THANKS)).toHaveCount(1);
    await has(page, PRESS, 0, 'saved: the line goes');
  });

  test('goes once "Not sorted" is saved; not shown on a question with no card; not carried to another question', async ({ d }) => {
    const { page, api } = d;
    await open(d, theirs('q1'), theirs('q2'), question('q3', { title: 'Title of q3', after_send: 'HR answers within two working days, by Wednesday 13 January.' }));
    await btn(page, 'Not sorted').click();
    await has(page, PRESS);
    await back(page).fill('Still waiting.');
    await has(page, PRESS, 1, 'typing does not take it away');
    await btn(page, 'Send').click();
    await has(page, 'Is this sorted?', 0);
    await has(page, PRESS, 0, 'saved: the line goes');
    await has(page, 'Still waiting.', 1);

    await hop(page, `${MINE}/q2`);
    await expect(h1(page)).toHaveText('Title of q2');
    await btn(page, 'Yes, sorted').click();
    await has(page, PRESS);
    await hop(page, `${MINE}/q1`);
    await hop(page, `${MINE}/q2`);
    await expect(h1(page)).toHaveText('Title of q2');
    await expect(btn(page, 'Yes, sorted')).toBeVisible();
    await has(page, PRESS, 0, 'opened again: nothing is picked, no line');

    await hop(page, `${MINE}/q3`);
    await expect(h1(page)).toHaveText('Title of q3');
    await expect(btn(page, 'Send')).toBeVisible();
    await has(page, 'Is this sorted?', 0);
    await has(page, PRESS, 0, 'no card, no line');
    await back(page).fill('A word.');
    await has(page, PRESS, 0, 'no card, typing, no line');
    expect(api.of('reply'), 'nothing was sent here').toEqual([]);
  });
});

// ================================================================================================ AC-3

test.describe('AC-3: a failure also shows under the buttons', () => {
  const ways: [string, string, (d: Set_, q: Question) => void][] = [
    ['it could not be sent', NOT_SENT, (d) => d.api.trouble('outcome', 'error')],
    ['the phone is offline', NOT_SENT, (d) => d.api.trouble('outcome', 'offline')],
    ['the page changed', CHANGED, (d, q) => { Object.assign(q, { version: 9, seen: 'readers-q1-2' }); }],
    ['there is no record', NO_RECORD_LINE, (d) => d.api.trouble('outcome', [403, { error: 'NO_RECORD' }])],
  ];
  for (const name of ['Yes, sorted', 'Not sorted'] as const) {
    for (const [what, line, make] of ways) {
      test(`"${name}", ${what}: the line stands under the buttons and beside "Send", and is announced once; the choice and the words stay`, async ({ d }) => {
        const { page, api } = d;
        const q = theirs('q1');
        await open(d, q);
        await btn(page, name).click();
        await back(page).fill('Some words.');
        make(d, q);
        await btn(page, 'Send').click();
        await expect(words(page, line)).toHaveCount(2);
        await inOrder(page, ['Is this sorted?', 'Yes, sorted', 'Not sorted', line, 'Write back to HR', line, 'Send'], 'under the buttons, and beside "Send"');
        const [yes, not, field, ...lines] = [await box(btn(page, 'Yes, sorted')), await box(btn(page, 'Not sorted')), await box(back(page))];
        for (const l of await words(page, line).all()) lines.push(await box(l));
        lines.sort((a, b) => a.top - b.top);
        expect(lines[0]!.top, 'the first is under "Yes, sorted"').toBeGreaterThanOrEqual(yes.bottom - 1);
        expect(lines[0]!.top, 'the first is under "Not sorted"').toBeGreaterThanOrEqual(not.bottom - 1);
        expect(lines[0]!.bottom, 'the first is above the box for words').toBeLessThanOrEqual(field.top + 1);
        expect(lines[1]!.top, 'the second is below the box for words').toBeGreaterThanOrEqual(field.bottom - 1);
        await expect(alerts(page, line), 'announced once, not twice').toHaveCount(1);
        await seen(page, words(page, line).first(), 'the line under the buttons');
        await seen(page, words(page, line).last(), 'the line beside "Send"');
        expect(await pressed(btn(page, name)), 'the choice stays').toBe('true');
        await expect(back(page), 'the words stay').toHaveValue('Some words.');
        await has(page, THANKS, 0);
        expect(api.of('reply'), 'no reply instead').toEqual([]);
        // A later try that works takes both lines away.
        await btn(page, 'Send').click();
        await expect.poll(() => api.of('outcome').length).toBeGreaterThan(1);
        await has(page, 'Is this sorted?', 0);
        await has(page, line, 0, 'both lines go');
      });
    }
  }

  test('no failure line shows under the buttons before anything fails, and a question with no card has none there', async ({ d }) => {
    const { page, api } = d;
    await open(d, theirs('q1'));
    await btn(page, 'Yes, sorted').click();
    for (const line of [NOT_SENT, CHANGED, NO_RECORD_LINE]) await has(page, line, 0, 'before anything fails');
    api.trouble('outcome', 'error');
    await btn(page, 'Send').click();
    await expect(words(page, NOT_SENT)).toHaveCount(2);
    await page.waitForTimeout(400);
    expect(outcomes(api).length, 'one call, not more').toBe(1);

    await open(d, question('q2', { title: 'Title of q2' }));
    await back(page).fill('Words.');
    api.trouble('reply', 'error');
    await btn(page, 'Send').click();
    await expect(words(page, NOT_SENT), 'a plain reply fails as it does today: one line').toHaveCount(1);
  });
});

// ================================================================================================ the page as a whole

test.describe('the page as a whole', () => {
  test('with all three lines on the page nothing goes off the side, and every button and the box can be reached', async ({ d }) => {
    const { page, api } = d;
    await open(d, theirs('q1', { title: 'A long title for the question that the employee asked HR about their leave and a letter for the bank' }));
    await btn(page, 'Yes, sorted').click();
    await back(page).fill('x'.repeat(200));
    api.trouble('outcome', 'error');
    await btn(page, 'Send').click();
    await expect(words(page, NOT_SENT)).toHaveCount(2);
    for (const [l, what] of [[h1(page), 'the heading'], [btn(page, 'Yes, sorted'), '"Yes, sorted"'], [btn(page, 'Not sorted'), '"Not sorted"'], [words(page, PRESS), 'the press-Send line'], [back(page), 'the box for words'], [btn(page, 'Send'), '"Send"']] as const) {
      if (await l.count()) await inSight(page, l, what);
    }
    await btn(page, 'Send').click();
    await expect(words(page, THANKS)).toHaveCount(1);
    await seen(page, words(page, THANKS), 'the thank-you');
  });
});
