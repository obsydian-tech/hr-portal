import type { Locator, Page } from '@playwright/test';
import { ON_DEV, expect } from './support/fixtures';
import type { World } from './support/nh-459/world';
import type { Row } from './support/nh-458/world';
import { topic } from './support/nh-465/world';
import { card, field, hop, main, press, readable, who, words } from './support/nh-466/page';
import { hrSaid, topics } from './support/nh-466/world';
import { HRS, MINE, NEW, file, fits, go, isReady, oneByOne, picker, row, settle, test, type Desk } from './support/nh-468/page';
import { q } from './support/nh-468/world';
import { ARABIC, CLOSE, FAMILY, HALVES, LTR, NEW_REFUSED, OLD_REFUSED, OPEN, PASTED_PHONE, PHONE, RTL, SMILE, at } from './support/nh-515/signs';

/**
 * NH-515 (HD-08 follow-up, red), second part: the pages, at 1280 and at 390 (AC-6 to AC-10). Spec onboarding-cards/specs/NH-515.md, sections 4, 5 and 7; what these tests settle
 * where it is silent is in cards/nh-515.md (T-515.n). The pages talk to the real help desk functions of this tree on a stand-in AWS (support/nh-468/page.ts), so a sign the
 * server refuses and the page forgets shows here as a question that does not arrive. It is Monday 11 January 2027, 09:14. Every person and word is invented.
 */
test.beforeEach(() => { test.skip(ON_DEV, 'Runs before merge, with the stand-in.'); });

/** W-1. Iggie has not chosen it yet: it stands here only, so a change is one line. */
const W1 = 'Enter a number, for example 1000';
const DATE_LINE = 'Enter the date like this: 23 Nov 2026.';
const [REQUIRED, TOO_LONG, NOT_SENT, CHANGED] = ['This is required', 'This is too long', 'This could not be sent. Your changes are still here. Try again.', 'This page has changed. Check it and send it again.'] as const;
const [ASKED, REPLIED, OUTCOME] = [/^\/questions$/, /^\/questions\/[^/]+\/reply$/, /\/outcome$/];

// ---------------------------------------------------------------- the form
const [WHERE, WHY, NIGHTS, ROOMS, LEAVING, BACK, HOW] = ['Where to?', 'Why do you travel?', 'How many nights?', 'How many rooms?', 'Which day do you leave?', 'Which day are you back?', 'How do you travel?'] as const;
/** One of the choices holds a hidden sign, as HR once saved it. */
const CHOICE = `By${at(0x202d)} bus`;
const TRAVEL = topic('travel', {
  name: 'Travel',
  extra_questions: [
    { id: 'where', label: WHERE, kind: 'text', required: false }, { id: 'why', label: WHY, kind: 'long_text', required: false }, { id: 'nights', label: NIGHTS, kind: 'number', required: false }, { id: 'day', label: LEAVING, kind: 'date', required: false },
    { id: 'how', label: HOW, kind: 'choice', required: false, choices: ['On foot', CHOICE] },
  ],
});
/** The same kinds, but they must be answered. */
const TRIP = topic('trip', { name: 'Trip', extra_questions: [{ id: 'where', label: WHERE, kind: 'text', required: true }, { id: 'rooms', label: ROOMS, kind: 'number', required: true }, { id: 'back', label: BACK, kind: 'date', required: true }] });
const SETTINGS = (): Row[] => topics([TRAVEL, TRIP, topic('pay', { name: 'Pay' })]);
const named = (label: string) => new RegExp(`^\\s*${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*(\\(optional\\))?\\s*\\*?\\s*$`);
const box = (page: Page, label: string): Locator => main(page).getByRole('textbox', { name: named(label) });
const list = (page: Page, label: string): Locator => main(page).getByRole('combobox', { name: named(label) });
const question = (page: Page): Locator => box(page, 'Your question');
const no = (page: Page): Locator => main(page).getByRole('radio', { name: /^No, send it to HR/ });
const toHr = (page: Page): Locator => press(main(page), 'Send to HR');
const turnTo = (page: Page, name: string): Promise<unknown> => list(page, 'Topic').selectOption({ label: name });
async function form(w: World, s: Desk, about: string | null = 'Travel', typed = 'Hello there'): Promise<void> {
  await go(w, s, NEW, SETTINGS());
  await expect(no(w.page)).toBeVisible();
  await paste(question(w.page), typed);
  if (about) await turnTo(w.page, about);
  await no(w.page).check();
}
/** Puts a text in a box as pasting does, sign by sign: the test tool itself would turn half a picture sign into another sign on its way to the browser. */
const paste = async (control: Locator, text: string): Promise<void> => {
  await expect(control).toBeEditable();
  await control.evaluate((e, codes) => {
    const el = e as HTMLInputElement;
    el.focus();
    el.value = codes.map((c) => String.fromCharCode(c)).join('');
    el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertFromPaste' }));
  }, Array.from({ length: text.length }, (_x, i) => text.charCodeAt(i)));
};
/** The line under a field, and no other line there. */
const under = (control: Locator, want: string | null, what: string): Promise<void> => expect.poll(() => control.evaluate((e) => [...(e.closest('.pp-field') ?? e).querySelectorAll('.pp-field__error')].map((x) => x.textContent!.trim()).filter(Boolean).join(' | ') || null), { message: `${what}: the line under it` }).toBe(want);
const lines = (page: Page): Promise<string[]> => main(page).locator('.pp-field__error').evaluateAll((all) => all.map((e) => e.textContent!.trim()).filter(Boolean));
/** Presses "Send to HR" while the server is down, so the form stays, and gives what the page sent; fails when it sent nothing. */
async function tried(page: Page, s: Desk, what: string): Promise<any> {
  const before = s.posts(ASKED).length;
  s.next('POST', ASKED, 500);
  await toHr(page).click();
  await expect.poll(async () => (s.posts(ASKED).length > before ? 'sent' : (await lines(page)).join(' | ')), { message: `${what}: it is sent` }).toBe('sent');
  await expect(words(main(page), NOT_SENT)).toBeVisible();
  await expect(toHr(page)).not.toHaveAttribute('aria-busy', 'true');
  return s.posts(ASKED).at(-1)!.body;
}
/** Presses "Send to HR" and nothing leaves. */
async function stops(page: Page, s: Desk, control: Locator, line: string, what: string): Promise<void> {
  const before = s.posts(ASKED).length;
  await toHr(page).click();
  await under(control, line, what);
  await expect(control, `${what}: the focus goes there`).toBeFocused();
  expect(s.posts(ASKED).length, `${what}: nothing is sent`).toBe(before);
}
async function arrives(page: Page, s: Desk, what: string): Promise<any> {
  await toHr(page).click();
  await expect(page, `${what}: it is sent`).toHaveURL(/\/ask-hr\/questions\/[\w-]+$/);
  const last = s.posts(ASKED).at(-1)!;
  expect(last.status, `${what}: the server takes it`).toBe(201);
  return last.body;
}

/** Every sign the server refuses that has nothing to do with a line, one after the other. */
const JUNK = [...NEW_REFUSED, ...OLD_REFUSED].filter((c) => ![0x0b, 0x0c, 0x85].includes(c)).map(at).join('');
const ALL_JUNK = `${JUNK}${HALVES.map((h) => `${at(h)}.`).join('')}`; // a full stop between them, or two halves make one whole
const DOTS = HALVES.map(() => '.').join('');
/** What must stay as it is: an empty line, a tab, two spaces, the hard spaces, U+2028 and U+2029, and the signs just outside each group. */
const STAYS = `One\n\ntwo${at(0x09)}three  four${at(0xa0)}five${at(0x202f)}six${at(0x2028)}seven${at(0x2029)}eight${at(0x2065)}nine${at(0x206a)}ten`;
/** What somebody pasted, and what must arrive: a phone number from the contacts, breaks of old programs, picture signs and Arabic. */
const PASTED = `  Call me on ${PASTED_PHONE}.\nLine two${at(0x0b)}line three${at(0x0c)}line four${at(0x85)}line five ${SMILE} ${FAMILY}${JUNK}\n${ARABIC} a${LTR}b${RTL}c ${ALL_JUNK} ${STAYS} end${CLOSE} `;
const ARRIVES = `Call me on ${PHONE}.\nLine two\nline three\nline four\nline five ${SMILE} ${FAMILY}\n${ARABIC} a${LTR}b${RTL}c ${DOTS} ${STAYS} end`;
const NOTHING = ` ${OPEN}${CLOSE}\n${at(0x2069)} `;

// ================================================================================================ AC-6
test.describe('NH-515 AC-6: hidden signs that came along with pasted text', () => {
  test('AC-6 Ask HR a question: the question, a one-line and a long answer go without them; breaks, picture signs and Arabic stay; a choice goes as the setting has it', async ({ page, w, s }) => {
    await form(w, s, 'Travel', PASTED);
    await paste(box(page, WHY), PASTED);
    await paste(box(page, WHERE), ` ${PASTED_PHONE}${at(0x09)}or${at(0x0b)}the${at(0x0c)}desk${at(0x85)}in${at(0x2028)}the${at(0x2029)}hall${ALL_JUNK} ${SMILE}${RTL} `);
    await list(page, HOW).selectOption({ index: 2 });
    const sent = await arrives(page, s, 'the pasted words');
    expect(sent.words).toBe(ARRIVES);
    expect(sent.extra).toEqual({ where: `${PHONE} or the desk in the hall${DOTS} ${SMILE}${RTL}`, why: ARRIVES, how: CHOICE });
  });

  test('AC-6 Only hidden signs is an empty box: "This is required" where words are needed, not sent along where they are not. The box itself is left as it was typed', async ({ page, w, s }) => {
    await form(w, s, 'Trip', NOTHING);
    await box(page, WHERE).fill(`${OPEN} ${CLOSE}`);
    await box(page, ROOMS).fill('2');
    await box(page, BACK).fill('15 Jan 2027');
    await stops(page, s, question(page), REQUIRED, 'the question');
    await under(box(page, WHERE), REQUIRED, 'a one-line answer that must be given');
    expect([await question(page).inputValue(), await box(page, WHERE).inputValue()], 'the page does not change what is in the boxes').toEqual([NOTHING, `${OPEN} ${CLOSE}`]);
    await question(page).fill('Hello');
    await turnTo(page, 'Travel');
    await box(page, WHERE).fill(`${OPEN}${CLOSE}`);
    await box(page, WHY).fill(NOTHING);
    expect((await arrives(page, s, 'optional ones left empty')).extra).toEqual({});
  });

  test('AC-6 The length counts after they are taken out: exactly as long as it may be is sent, one more is "This is too long"', async ({ page, w, s }) => {
    await form(w, s, 'Travel', `${OPEN}${'a'.repeat(4000)}${CLOSE}`);
    await box(page, WHERE).fill(`${OPEN}${'b'.repeat(200)}${CLOSE}`);
    await box(page, WHY).fill(`${OPEN}${'c'.repeat(2000)}${CLOSE}`);
    for (const [label, most] of [['Your question', 4000], [WHERE, 200], [WHY, 2000]] as const) {
      const typed = await box(page, label).inputValue();
      await box(page, label).fill(`${OPEN}${'d'.repeat(most + 1)}`);
      await stops(page, s, box(page, label), TOO_LONG, label);
      await box(page, label).fill(typed);
    }
    const sent = await arrives(page, s, 'as long as it may be');
    expect([sent.words, sent.extra.where, sent.extra.why].map((x: string) => x.length)).toEqual([4000, 200, 2000]);
  });

  const EMPLOYEE = (state: 'WAITING' | 'EMPLOYEE'): Row[] => [...q('q1', { state, ...(state === 'EMPLOYEE' ? { changed: '2027-01-09T09:30:00.000Z', version: 2 } : {}) }), ...(state === 'EMPLOYEE' ? [hrSaid('q1', '2027-01-09T09:30:00.000Z', 'Which number?', undefined, { by_name: who('hr-a') })] : [])];
  type Way = { name: string; path: string; rows: () => Row[]; label: string; first?: string; send: string; post: RegExp; shown: string };
  const WAYS: Way[] = [
    { name: 'the employee writes back', path: `${MINE}/q1`, rows: () => EMPLOYEE('WAITING'), label: 'Write back to HR', send: 'Send', post: REPLIED, shown: 'Messages' },
    ...['Yes, sorted', 'Not sorted'].map((first): Way => ({ name: `the employee says "${first}" with words`, path: `${MINE}/q1`, rows: () => EMPLOYEE('EMPLOYEE'), label: 'Write back to HR', first, send: 'Send', post: OUTCOME, shown: 'Messages' })),
    { name: 'HR replies', path: `${HRS}/q1`, rows: () => q('q1'), label: 'Your reply', send: 'Send the reply', post: /\/reply$/, shown: 'Messages' },
    { name: 'HR asks back', path: `${HRS}/q1`, rows: () => q('q1'), label: 'Your question', first: 'Ask Sipho something', send: 'Send', post: /\/ask-back$/, shown: 'Messages' },
    { name: 'HR writes a note', path: `${HRS}/q1`, rows: () => q('q1'), label: 'Your note', first: 'Add a note only HR sees', send: 'Save', post: /\/notes$/, shown: 'Notes only HR sees' },
  ];
  for (const way of WAYS) {
    test(`AC-6 ${way.name}: sent without the hidden signs, and the same words with one more of them is the same request again`, async ({ page, w, s }) => {
      await go(w, s, way.path, way.rows());
      const into = box(page, way.label);
      if (way.first) await press(main(page), way.first).click();
      const button = press(main(page), way.send);
      if (!/^(Yes|Not)/.test(way.first ?? '')) {
        await expect(into).toBeVisible();
        await into.fill(NOTHING);
        await button.click();
        await under(into, REQUIRED, 'only hidden signs');
      }
      await into.fill(`${OPEN}${'d'.repeat(4001)}`);
      await button.click();
      await under(into, TOO_LONG, 'one too many');
      expect(s.posts(way.post), 'nothing is sent').toHaveLength(0);

      const typed: [string, string][] = [['Something else', 'Something else'], [PASTED, ARRIVES], [`${PASTED}${at(0x2066)}`, ARRIVES]];
      for (const [i, [t]] of typed.entries()) {
        if (i < 2) s.next('POST', way.post, 500);
        await paste(into, t);
        await button.click();
        await expect.poll(() => s.posts(way.post).length, { message: `press ${i + 1} is sent` }).toBe(i + 1);
        if (i < 2) await expect(button).not.toHaveAttribute('aria-busy', 'true');
      }
      await expect.poll(() => s.posts(way.post).map((c) => c.status), { message: 'the server takes it' }).toEqual([500, 500, 200]);
      const sent = s.posts(way.post).map((c) => c.body);
      expect(sent.map((b) => b.words)).toEqual(typed.map(([, t]) => t));
      expect(sent[2].request_id, 'the same request again').toBe(sent[1].request_id);
      expect(sent[1].request_id, 'other words are another request').not.toBe(sent[0].request_id);
      await expect(card(page, way.shown)).toContainText('line five');
    });
  }

  for (const [say, outcome] of [['Yes, sorted', 'sorted'], ['Not sorted', 'not_sorted']] as const) {
    test(`AC-6 "${say}" with only hidden signs in the box goes without words`, async ({ page, w, s }) => {
      await go(w, s, `${MINE}/q1`, EMPLOYEE('EMPLOYEE'));
      await press(main(page), say).click();
      await box(page, 'Write back to HR').fill(NOTHING);
      await press(main(page), 'Send').click();
      await expect.poll(() => s.posts(OUTCOME).map((c) => [c.status, c.body.outcome, c.body.words ?? ''])).toEqual([[200, outcome, '']]);
      expect((await s.rows()).filter((r) => r.sk.startsWith('MSG#')), 'no message is written').toHaveLength(2);
    });
  }

  test('AC-6 Asking: the same words with one more hidden sign is the same request again; another number is another one', async ({ page, w, s }) => {
    await form(w, s, 'Travel', `Call ${PASTED_PHONE}`);
    await box(page, NIGHTS).fill('1 000');
    const first = await tried(page, s, 'the first time');
    await question(page).fill(`${at(0x2067)}Call ${PASTED_PHONE}${CLOSE} `);
    await box(page, NIGHTS).fill('1,000');
    const again = await tried(page, s, 'with one more sign');
    expect([again.words, again.extra, again.request_id]).toEqual([`Call ${PHONE}`, { nights: 1000 }, first.request_id]);
    await box(page, NIGHTS).fill('1001');
    expect((await tried(page, s, 'another number')).request_id).not.toBe(first.request_id);
  });
});

// ================================================================================================ AC-7
test.describe('NH-515 AC-7: numbers', () => {
  const [HARD, NARROW] = [at(0xa0), at(0x202f)];
  const READ: [string, number][] = [
    ['1 000', 1000], [`1${HARD}000`, 1000], [`1${NARROW}000`, 1000], ['1 000 000', 1_000_000], [`1${HARD}000${NARROW}000`, 1_000_000], ['1 000,50', 1000.5], ['1 000.50', 1000.5], ['1,000.50', 1000.5], ['1,000', 1000], ['1,000,000', 1_000_000], ['1.000', 1], ['1,5', 1.5], ['1.5', 1.5],
    ['0,125', 0.125], [',5', 0.5], ['-3', -3], ['0', 0], ['12', 12], ['1000', 1000], ['12 345', 12_345], ['123,456', 123_456], ['-1 000', -1000], ['-1,000', -1000], ['1000,5', 1000.5], ['1000,000', 1000], ['1,50', 1.5], ['12,3456', 12.3456], [' 7 ', 7],
    ['999999999999999', 999_999_999_999_999], ['999 999 999 999 999', 999_999_999_999_999], ['12345678901234.5', 12_345_678_901_234.5], ['0.000001', 0.000001], [`${OPEN}1 000${CLOSE}`, 1000],
  ];
  const NOT = ['abc', '5 days', 'R500', '2 3', '10 00', '1000 000', '1e5', '0x10', '0 125', '123456789012345.67', '0.1234567890123456789', '1234567890123456', '1 234 567 890 123 456', '1,234,567,890,123,456', '1 0000', '1 000 00', '1,000,00', '1.5.2', '1,5,2', '--3', '-', 'Infinity', 'NaN', '0.0000001'];

  test('AC-7 Every way of typing a number is sent as the number it is', async ({ page, w, s }) => {
    test.setTimeout(120_000);
    await form(w, s);
    for (const [typed, want] of READ) {
      await box(page, NIGHTS).fill(typed);
      expect.soft((await tried(page, s, JSON.stringify(typed))).extra, `${JSON.stringify(typed)} is sent as`).toEqual({ nights: want });
    }
    await box(page, NIGHTS).fill('');
    expect((await tried(page, s, 'left empty')).extra, 'an empty optional one is not sent').toEqual({});
    await box(page, NIGHTS).fill('1 000,50');
    expect((await arrives(page, s, 'the last one')).extra).toEqual({ nights: 1000.5 });
    await expect(main(page)).toContainText('1000.5');
  });

  for (const [must, about, label] of [['optional', 'Travel', NIGHTS], ['required', 'Trip', ROOMS]] as const) {
    test(`AC-7 What is not a number, in ${must === 'optional' ? 'an optional' : 'a required'} question: a line under that box, the focus there, nothing sent, everything typed stays; mended, it is sent`, async ({ page, w, s }) => {
      test.setTimeout(120_000);
      await form(w, s, about, 'Hello there');
      await box(page, WHERE).fill('Durban');
      if (must === 'required') {
        await box(page, BACK).fill('15 Jan 2027');
        await stops(page, s, box(page, label), REQUIRED, 'left empty');
      }
      for (const typed of NOT) {
        await box(page, label).fill(typed);
        await question(page).focus();
        await stops(page, s, box(page, label), W1, JSON.stringify(typed));
        expect([await question(page).inputValue(), await box(page, WHERE).inputValue(), await box(page, label).inputValue()], `${typed}: what was typed stays`).toEqual(['Hello there', 'Durban', typed]);
        expect(await lines(page), `${typed}: only there`).toEqual([W1]);
      }
      await box(page, label).fill('1 000');
      const sent = await arrives(page, s, 'mended');
      expect(sent.extra).toMatchObject({ where: 'Durban', [must === 'optional' ? 'nights' : 'rooms']: 1000 });
    });
  }

  test('AC-7 Wrong in two places: both lines, and the first wrong box gets the focus; an optional one that is emptied is sent without', async ({ page, w, s }) => {
    await form(w, s);
    await box(page, NIGHTS).fill('5 days');
    await box(page, LEAVING).fill('45/45/2027');
    await stops(page, s, box(page, NIGHTS), W1, 'the number');
    await under(box(page, LEAVING), DATE_LINE, 'the date');
    await question(page).fill('');
    await stops(page, s, question(page), REQUIRED, 'the question comes first');
    await under(box(page, NIGHTS), W1, 'the number still');
    await question(page).fill('Hello again');
    await box(page, NIGHTS).fill('');
    await stops(page, s, box(page, LEAVING), DATE_LINE, 'only the date now');
    await under(box(page, NIGHTS), null, 'the number');
    await box(page, LEAVING).fill('');
    expect(await arrives(page, s, 'both emptied')).toMatchObject({ words: 'Hello again', extra: {} });
  });
});

// ================================================================================================ AC-8
test.describe('NH-515 AC-8: dates', () => {
  const pick = async (page: Page, label: string, day: RegExp): Promise<void> => {
    await main(page).getByRole('button', { name: `Choose ${label.toLowerCase()}`, exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: day }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  };
  const FRIDAY = /^Friday 22 January 2027/;

  for (const [must, about, label, id, rest] of [['optional', 'Travel', LEAVING, 'day', {}], ['required', 'Trip', BACK, 'back', { where: 'Durban', rooms: 2 }]] as const) {
    test(`AC-8 A wrong date in ${must === 'optional' ? 'an optional' : 'a required'} question: the date box's own line under it and nothing sent, also when a good date stood there; mended by typing, in the calendar${must === 'optional' ? ', or emptied' : ''}, it is sent`, async ({ page, w, s }) => {
      await form(w, s, about);
      const day = box(page, label);
      if (must === 'required') { await box(page, WHERE).fill('Durban'); await box(page, ROOMS).fill('2'); }
      await day.fill('45/45/2027');
      await stops(page, s, day, DATE_LINE, 'never a good one');
      await expect(day, 'what was typed stays').toHaveValue('45/45/2027');
      await day.fill('15 Jan 2027');
      expect((await tried(page, s, 'mended by typing')).extra).toEqual({ ...rest, [id]: '2027-01-15' });
      await under(day, null, 'mended');

      await day.fill('31 Nov 2027');
      await stops(page, s, day, 'November has 30 days. Check the date, for example 30 Nov 2027.', 'after a good one');
      await pick(page, label, FRIDAY);
      await expect(day).toHaveValue('22 Jan 2027');
      expect((await tried(page, s, 'mended in the calendar')).extra).toEqual({ ...rest, [id]: '2027-01-22' });
      await under(day, null, 'mended in the calendar');

      await day.fill('soon');
      await stops(page, s, day, DATE_LINE, 'once more');
      await day.fill('');
      if (must === 'required') { await stops(page, s, day, REQUIRED, 'emptied'); await day.fill('2027-01-29'); }
      expect((await arrives(page, s, 'emptied, or a date again')).extra).toEqual({ ...rest, ...(must === 'required' ? { [id]: '2027-01-29' } : {}) });
    });
  }

  /** What stands in the box decides: a wrong date is pointed out, a good one is sent, an empty box blocks nothing. */
  async function asItStands(page: Page, s: Desk, when: string): Promise<void> {
    await question(page).focus();
    const stands = await box(page, LEAVING).inputValue();
    if (stands === '45/45/2027') { await stops(page, s, box(page, LEAVING), DATE_LINE, when); return; }
    expect(['', '15 Jan 2027'], `${when}: the box`).toContain(stands);
    expect((await tried(page, s, `${when}, with "${stands}" in the box`)).extra).toEqual(stands ? { day: '2027-01-15' } : {});
  }

  test('AC-8 A wrong date, then another topic and back: what the box shows then is what counts, and an empty box blocks nothing', async ({ page, w, s }) => {
    await form(w, s);
    for (const good of [null, '15 Jan 2027']) {
      if (good) await box(page, LEAVING).fill(good);
      await box(page, LEAVING).fill('45/45/2027');
      await stops(page, s, box(page, LEAVING), DATE_LINE, 'the wrong date');
      await turnTo(page, 'Pay');
      await expect(box(page, LEAVING)).toHaveCount(0);
      expect((await tried(page, s, 'under another topic')).extra).toEqual({});
      await turnTo(page, 'Travel');
      await expect(box(page, LEAVING)).toBeVisible();
      await asItStands(page, s, good ? 'back, after a good date' : 'back');
    }
  });

  test('AC-8 A wrong date, then "Yes" and "No" at the private question: the box is empty then and blocks nothing', async ({ page, w, s }) => {
    await form(w, s);
    await box(page, LEAVING).fill('45/45/2027');
    await stops(page, s, box(page, LEAVING), DATE_LINE, 'the wrong date');
    await main(page).getByRole('radio', { name: /^Yes/ }).check();
    await expect(box(page, LEAVING)).toHaveCount(0);
    await no(page).check();
    await question(page).fill('Hello again');
    if (!(await box(page, LEAVING).count())) await turnTo(page, 'Travel');
    await expect(box(page, LEAVING)).toBeVisible();
    await asItStands(page, s, 'after Yes and No');
  });

  for (const down of [false, true]) {
    test(`AC-8 A wrong date typed while the form is loaded again${down ? ', which fails first' : ''}: it is not dropped in silence, and an empty box blocks nothing`, async ({ page, w, s }) => {
      await form(w, s);
      await box(page, LEAVING).fill('15 Jan 2027');
      const slow = s.hold('POST', ASKED);
      await toHr(page).click();
      await slow.reached;
      await s.change({ help_desk: topics([{ ...TRAVEL, reply_days: 5 }, TRIP]) });
      if (down) s.next('GET', /^\/ask-form$/, 500);
      await box(page, LEAVING).fill('45/45/2027');
      await box(page, NIGHTS).focus();
      slow.go();
      await expect.poll(() => s.posts(ASKED).map((c) => c.status)).toEqual([409]);
      if (down) await press(main(page), 'Try again').click(); else await expect(words(main(page), CHANGED)).toBeVisible();
      await expect(toHr(page)).not.toHaveAttribute('aria-busy', 'true');
      await expect(box(page, LEAVING)).toBeVisible();
      await asItStands(page, s, 'after the form came again');
    });
  }
});

// ================================================================================================ AC-9
test('NH-515 AC-9 With the lines about a number and a date showing, nothing runs off the side or is cut, and light and dark can be read', async ({ page, w, s }) => {
  await form(w, s, 'Trip');
  await box(page, WHERE).fill('Durban');
  await box(page, ROOMS).fill('5 rooms please');
  await box(page, BACK).fill('31 Nov 2027');
  await stops(page, s, box(page, ROOMS), W1, 'the number');
  const line = 'November has 30 days. Check the date, for example 30 Nov 2027.';
  await under(box(page, BACK), line, 'the date');
  for (const [label, said] of [[ROOMS, W1], [BACK, line]] as const) {
    await expect(box(page, label), 'a screen reader says it with the box').toHaveAccessibleDescription(new RegExp(said.replace(/[.?]/g, '\\$&')));
    const at_ = words(main(page), said);
    await at_.scrollIntoViewIfNeeded();
    await expect(at_).toBeInViewport({ ratio: 1 });
  }
  await fits(page, 'both lines');
  await readable(page, 'main', 'both lines');
});

// ================================================================================================ AC-10
test.describe('NH-515 AC-10: together with a file', () => {
  const FILE = 'Zebra9 ticket.pdf';
  /** The form is filled in, a file is going up and "Send to HR" was pressed. */
  async function waiting(w: World, s: Desk, fill: () => Promise<void> = async () => undefined): Promise<{ go: () => void }> {
    await form(w, s);
    await fill();
    const slow = s.hold('PUT', /store/);
    await picker(w.page).setInputFiles([file(FILE)]);
    await slow.reached;
    await toHr(w.page).click();
    await expect(toHr(w.page)).toHaveAttribute('aria-busy', 'true');
    return slow;
  }
  /** The line shows, nothing was sent and the file waits. */
  async function stopped(page: Page, s: Desk, control: Locator, line: string, what: string): Promise<void> {
    await under(control, line, what);
    await expect(control, `${what}: the focus goes there`).toBeFocused();
    await isReady(page, FILE);
    await settle(page);
    expect(s.posts(ASKED), `${what}: nothing is sent`).toHaveLength(0);
    await expect(toHr(page), 'and it can be pressed again').not.toHaveAttribute('aria-busy', 'true');
  }
  /** Sent in the end, with that same file, which went up once. */
  async function goes(page: Page, s: Desk, want: Record<string, unknown>, what: string): Promise<void> {
    expect(await arrives(page, s, what)).toMatchObject({ ...want, files: s.ids(FILE) });
    expect(s.posts(ASKED), what).toHaveLength(1);
    expect(s.trail, 'the file went up once').toEqual(oneByOne(FILE));
  }

  test('AC-10 Asking while the file is still going up: the words and answers go without hidden signs, the file with them', async ({ page, w, s }) => {
    const slow = await waiting(w, s, async () => { await paste(question(page), PASTED); await box(page, WHERE).fill(PASTED_PHONE); await box(page, NIGHTS).fill('1 000'); });
    slow.go();
    await expect(page).toHaveURL(/\/ask-hr\/questions\/[\w-]+$/);
    expect(s.posts(ASKED).map((c) => [c.status, c.body.words, c.body.extra, c.body.files])).toEqual([[201, ARRIVES, { where: PHONE, nights: 1000 }, s.ids(FILE)]]);
  });

  test('AC-10 Changed while the file goes up: a number from 5 to 7 is sent as 7, and another date, answer and choice as they stand then', async ({ page, w, s }) => {
    const slow = await waiting(w, s, async () => { await box(page, NIGHTS).fill('5'); await box(page, LEAVING).fill('15 Jan 2027'); await box(page, WHERE).fill('Durban'); });
    await box(page, NIGHTS).fill('7');
    await box(page, LEAVING).fill('16 Jan 2027');
    await list(page, HOW).selectOption({ index: 2 });
    await box(page, WHERE).fill(`Cape Town${CLOSE}`);
    slow.go();
    await expect(page).toHaveURL(/\/ask-hr\/questions\/[\w-]+$/);
    expect(s.posts(ASKED).map((c) => [c.status, c.body.extra, c.body.files])).toEqual([[201, { nights: 7, day: '2027-01-16', where: 'Cape Town', how: CHOICE }, s.ids(FILE)]]);
  });

  test('AC-10 A number made wrong while the file goes up: the line, the focus there, nothing sent, the file stays; mended, it goes', async ({ page, w, s }) => {
    const slow = await waiting(w, s, () => box(page, NIGHTS).fill('5'));
    await box(page, NIGHTS).fill('abc');
    slow.go();
    await stopped(page, s, box(page, NIGHTS), W1, 'the number');
    await box(page, NIGHTS).fill('6');
    await goes(page, s, { extra: { nights: 6 } }, 'mended');
  });

  for (const left of [true, false]) {
    test(`AC-10 A good date made wrong while the file goes up${left ? '' : ', still being typed when the file is there'}: the line, nothing sent, the file stays; mended, it goes`, async ({ page, w, s }) => {
      const slow = await waiting(w, s, () => box(page, LEAVING).fill('15 Jan 2027'));
      await box(page, LEAVING).fill('45/45/2027');
      if (left) await box(page, NIGHTS).focus();
      slow.go();
      await stopped(page, s, box(page, LEAVING), DATE_LINE, 'the date');
      await box(page, LEAVING).fill('17 Jan 2027');
      await goes(page, s, { extra: { day: '2027-01-17' } }, 'mended');
    });
  }

  test('AC-10 Another good date, still being typed when the file is there: that date is sent, not the one from before', async ({ page, w, s }) => {
    const slow = await waiting(w, s, () => box(page, LEAVING).fill('15 Jan 2027'));
    await box(page, LEAVING).fill('16 Jan 2027');
    await expect(box(page, LEAVING)).toBeFocused();
    slow.go();
    await expect(page).toHaveURL(/\/ask-hr\/questions\/[\w-]+$/);
    expect(s.posts(ASKED).map((c) => [c.status, c.body.extra, c.body.files])).toEqual([[201, { day: '2027-01-16' }, s.ids(FILE)]]);
  });

  test('AC-10 Another topic without questions while the file goes up: sent under that topic, without the answers of the first', async ({ page, w, s }) => {
    const slow = await waiting(w, s, () => box(page, NIGHTS).fill('5'));
    await turnTo(page, 'Pay');
    slow.go();
    await expect(page).toHaveURL(/\/ask-hr\/questions\/[\w-]+$/);
    expect(s.posts(ASKED).map((c) => [c.status, c.body.topic_id, c.body.extra, c.body.files])).toEqual([[201, 'pay', {}, s.ids(FILE)]]);
  });

  test('AC-10 Another topic while the file goes up: its own questions are asked before anything is sent', async ({ page, w, s }) => {
    const slow = await waiting(w, s, () => box(page, NIGHTS).fill('5'));
    await turnTo(page, 'Trip');
    slow.go();
    await stopped(page, s, box(page, WHERE), REQUIRED, 'the first one that must be answered');
    for (const l of [ROOMS, BACK]) await under(box(page, l), REQUIRED, l);
    await turnTo(page, 'Pay');
    await goes(page, s, { topic_id: 'pay', extra: {} }, 'under a topic without questions');
  });

  test('AC-10 The words emptied while the file goes up: "This is required" and nothing sent; a page that locks the box meanwhile sends what stands in it', async ({ page, w, s }) => {
    const slow = await waiting(w, s, () => box(page, NIGHTS).fill('1 000'));
    const open = await question(page).isEditable();
    if (open) await question(page).fill('');
    slow.go();
    if (open) { await stopped(page, s, question(page), REQUIRED, 'the question'); await question(page).fill('Hello there'); await goes(page, s, { words: 'Hello there' }, 'mended'); return; }
    await expect(page).toHaveURL(/\/ask-hr\/questions\/[\w-]+$/);
    expect(s.posts(ASKED).map((c) => [c.status, c.body.words, c.body.extra, c.body.files])).toEqual([[201, 'Hello there', { nights: 1000 }, s.ids(FILE)]]);
  });

  test('AC-10 The page is left while it waits for the file: nothing is sent, not then and not later, from asking and from writing back', async ({ page, w, s }) => {
    const slow = await waiting(w, s, () => box(page, NIGHTS).fill('1 000'));
    await hop(page, MINE);
    await expect(question(page)).toHaveCount(0);
    slow.go();
    await settle(page);
    expect(s.posts(ASKED), 'asking').toHaveLength(0);

    await s.change({ help_desk: q('q1') });
    await hop(page, `${MINE}/q1`);
    await box(page, 'Write back to HR').fill(PASTED_PHONE);
    const second = s.hold('PUT', /store/);
    await picker(page).setInputFiles([file('Zebra9 second.pdf')]);
    await second.reached;
    await press(main(page), 'Send').click();
    await expect(press(main(page), 'Send')).toHaveAttribute('aria-busy', 'true');
    await hop(page, MINE);
    await expect(box(page, 'Write back to HR')).toHaveCount(0);
    second.go();
    await settle(page);
    expect(s.posts(REPLIED), 'writing back').toHaveLength(0);
  });

  for (const [what, path, label, button, post] of [['the employee writes back', `${MINE}/q1`, 'Write back to HR', 'Send', REPLIED], ['HR replies', `${HRS}/q1`, 'Your reply', 'Send the reply', /^\/hr\/questions\/[^/]+\/reply$/]] as const) {
    test(`AC-10 ${what} with a file that is still going up: the words go without hidden signs. ${what.startsWith('HR') ? 'Only hidden signs: "This is required", and the file stays' : 'Only hidden signs: the file goes without words'}`, async ({ page, w, s }) => {
      await go(w, s, path, q('q1'));
      const into = box(page, label);
      await expect(into).toBeVisible();
      await into.fill(NOTHING);
      const slow = s.hold('PUT', /store/);
      await picker(page).setInputFiles([file(FILE)]);
      await slow.reached;
      await press(main(page), button).click();
      if (what.startsWith('HR')) { await under(into, REQUIRED, 'only hidden signs'); expect(s.posts(post)).toHaveLength(0); await paste(into, PASTED); await press(main(page), button).click(); }
      slow.go();
      await expect.poll(() => s.posts(post).map((c) => [c.status, c.body.words ?? '', c.body.files])).toEqual([[200, what.startsWith('HR') ? ARRIVES : '', s.ids(FILE)]]);
      if (what.startsWith('HR')) return;
      await expect(into).toHaveValue('');
      await paste(into, PASTED);
      await picker(page).setInputFiles([file('Zebra9 second.pdf')]);
      await isReady(page, 'Zebra9 second.pdf');
      await press(main(page), button).click();
      await expect.poll(() => s.posts(post).slice(1).map((c) => [c.status, c.body.words, c.body.files])).toEqual([[200, ARRIVES, s.ids('Zebra9 second.pdf')]]);
    });
  }

  test('AC-10 "Yes, sorted" with a file and only hidden signs: the file goes without words', async ({ page, w, s }) => {
    await go(w, s, `${MINE}/q1`, [...q('q1', { state: 'EMPLOYEE', changed: '2027-01-09T09:30:00.000Z', version: 2 }), hrSaid('q1', '2027-01-09T09:30:00.000Z', 'Which number?', undefined, { by_name: who('hr-a') })]);
    await press(main(page), 'Yes, sorted').click();
    await box(page, 'Write back to HR').fill(NOTHING);
    await picker(page).setInputFiles([file(FILE)]);
    await isReady(page, FILE);
    await press(main(page), 'Send').click();
    await expect.poll(() => s.posts(OUTCOME).map((c) => [c.status, c.body.outcome, c.body.words ?? '', c.body.files])).toEqual([[200, 'sorted', '', s.ids(FILE)]]);
    await expect(row(page, FILE)).toHaveCount(1);
  });
});
