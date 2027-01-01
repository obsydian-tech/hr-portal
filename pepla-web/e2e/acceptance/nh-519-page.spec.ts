import type { Locator, Page } from '@playwright/test';
import { ON_DEV, expect } from './support/fixtures';
import { signOutInApp } from './support/nh-459/world';
import { one as readsOwn, outcome, reply as writesBack } from './support/nh-465/world';
import { W, at, card, dialog, field, fits, go, hop, inOrder, list, main, nowhere, onScreen, press, readable, ready, test, who, words, type Server } from './support/nh-466/page';
import { WHO, askBack, close, hrSaid, limit, noteRow, openedRow, q, reply as replyAs, type Q, type Step } from './support/nh-466/world';
import { HRS, MARK, W as F, file, go as goWithFiles, isReady, nowhere as noFileName, oneByOne, picker, settle, test as withFiles, type Desk } from './support/nh-468/page';
import { fileRow, withFile } from './support/nh-468/world';
import type { Row } from './support/nh-458/world';

/**
 * NH-519 (amber) · A question that is closed while HR is typing, and no name to show, at 1280 and at 390 (AC-1 to AC-11).
 * Spec: onboarding-cards/specs/NH-519.md. What these tests settle or leave free where it is silent: cards/nh-519.md (T-519.n).
 * The pages talk to the real help desk functions of this tree on the stand-in AWS of NH-466 (AC-11: of NH-468, with files). It is Monday 11 January 2027, 09:14.
 * Every person and word is invented.
 */
test.beforeEach(() => { test.skip(ON_DEV, 'Runs before merge, with the stand-in.'); });

/** The words Iggie has not chosen yet (W-1 to W-4 of the spec). They stand here only, so a later change is one line. */
const N = { closed: 'This question is closed', unsent: 'Your message was not sent.', reply: 'Reply', ask: 'Ask something', they: 'They can write back to open it again.', asked: 'Asked', hr: 'HR' } as const;

// ---------------------------------------------------------------- the questions
/** HR has replied once: it is with the employee, version 2, and may be closed. */
const open = (id = 'q1', more: Q = {}): Row[] => [...q(id, { state: 'EMPLOYEE', changed: '2027-01-09T09:30:00.000Z', version: 2, ...more }), hrSaid(id, '2027-01-09T09:30:00.000Z', 'We are looking into it.')];
type Both = Pick<Server | Desk, 'they'>;
const colleagueCloses = (s: Both, version = 2, id = 'q1') => s.they(close(WHO.hr2, { version }, {}, id));
const colleagueSays = (s: Both, said: string, version = 2, id = 'q1') => s.they(replyAs(WHO.hr2, { version, words: said, request_id: 'colleague-01' }, {}, id));
/** Sipho reads his question, then closes it, or writes back. */
const employeeCloses = async (s: Both, id = 'q1') => { await s.they(readsOwn(WHO.sipho, id, { as: 'own' }) as Step); await s.they(outcome(WHO.sipho, { version: '{{own:version}}' }, {}, id) as Step); };
const employeeWrites = async (s: Both, said: string, id = 'q1') => { await s.they(readsOwn(WHO.sipho, id, { as: 'own' }) as Step); await s.they(writesBack(WHO.sipho, { words: said, seen: '{{own:seen}}', request_id: `back-${said.length}-0001` }, {}, id) as Step); };

// ---------------------------------------------------------------- the page
const reply = (page: Page): Locator => field(main(page), W.yourReply);
const asks = (page: Page): Locator => field(main(page), W.W6.field);
const note = (page: Page): Locator => field(main(page), W.W7.field);
const messages = (page: Page): Locator => card(page, W.messages);
const reads = (s: Server, id = 'q1') => s.calls.filter((c) => c.method === 'GET' && c.path === `/hr/questions/${id}`).length;
/** Reply and question back: how to get to the box, the box, its button, its call and what is said when it went. */
const KINDS = [
  { kind: 'reply', box: W.yourReply, send: W.sendReply, end: '/reply', went: W.replySent, open: async (_page: Page) => undefined as void },
  { kind: 'question back', box: W.W6.field, send: W.W6.send, end: '/ask-back', went: W.W10, open: (page: Page) => press(main(page), W.askHim).click() },
] as const;
const flag = (page: Page, text: string): Locator => words(page.locator('body'), text);
/** Not said now. Looked at once: a flag goes away by itself, so waiting for it to be gone would hide it. */
const notSaid = async (page: Page, texts: readonly string[], what: string): Promise<void> => { for (const t of texts) expect(await flag(page, t).count(), `${what}: no "${t}"`).toBe(0); };
async function saveNote(page: Page, text: string): Promise<void> {
  if (await press(main(page), W.W6.cancel).count()) await press(main(page), W.W6.cancel).click(); // from the question back
  await press(main(page), W.addNote).click();
  await note(page).fill(text);
  await press(main(page), W.W7.save).click();
  await expect(card(page, W.W7.heading)).toContainText(text);
}
async function closeIt(page: Page): Promise<Locator> {
  await press(main(page), W.W8.button).click();
  const d = dialog(page, W.W8.heading);
  await press(d, W.W8.button).click();
  return d;
}
/** The question is closed, and the message stands there with exactly these words, locked. `null`: there is no such box. */
async function unsent(page: Page, typed: { reply?: string; ask?: string }, line: string = W.W8.line): Promise<void> {
  await expect(words(main(page), N.closed)).toHaveCount(1);
  await expect(words(main(page), N.closed)).toBeVisible();
  await expect(words(main(page), N.unsent)).toHaveCount(1);
  await expect(words(main(page), N.unsent)).toBeVisible();
  await expect(main(page).locator('.pp-section-message--warning').filter({ hasText: N.closed }), 'in the warning colour').toContainText(N.unsent);
  await inOrder(main(page), ['Words of q', N.closed, N.unsent, line], 'where the reply card was');
  for (const [name, text] of [[W.yourReply, typed.reply], [W.W6.field, typed.ask]] as const) {
    const box = field(main(page), name);
    if (text === undefined) { await expect(box, `no box "${name}"`).toHaveCount(0); continue; }
    await expect(box, name).toHaveCount(1);
    await expect(box, `${name}: exactly as typed`).toHaveValue(text);
    await expect(box, 'it cannot be changed').not.toBeEditable();
    await expect(box, 'it can be selected').toBeEnabled();
  }
  await noButtons(page);
  await expect(words(main(page), line)).toBeVisible();
  for (const t of [W.notSent, W.changed]) await expect(words(page.locator('body'), t), `no "${t}"`).toHaveCount(0);
}
async function noButtons(page: Page): Promise<void> {
  for (const b of [W.sendReply, W.askHim, N.ask, W.W6.send, W.W8.button]) await expect(press(main(page), b), `closed: no "${b}"`).toHaveCount(0);
}
/** Closed, and nothing is called unsent. */
async function quiet(page: Page): Promise<void> {
  await expect(words(main(page), W.W8.line)).toBeVisible();
  await noButtons(page);
  await page.waitForTimeout(200);
  for (const t of [N.closed, N.unsent]) await expect(words(main(page), t), `no "${t}"`).toHaveCount(0);
  for (const b of [reply(page), asks(page)]) await expect(b).toHaveCount(0);
}
/** The focus is on the message (or its heading), not on the page as a whole, and it is in sight. */
const onMessage = (page: Page): Promise<void> => expect.poll(() => page.evaluate((h) => {
  const e = document.activeElement as HTMLElement; const r = e.getBoundingClientRect();
  return [e.innerText?.includes(h), e.innerText?.includes('Words of q'), r.top < innerHeight && r.bottom > 0];
}, N.closed), { message: 'the focus is on the message, in sight' }).toEqual([true, false, true]);
const onNew = (page: Page, text: string): Promise<void> => expect.poll(() => page.evaluate((t) => { const e = document.activeElement as HTMLElement; return [e.innerText?.includes(t), e.innerText?.includes('Words of q1')]; }, text), { message: `the focus is on "${text}" alone` }).toEqual([true, false]);
/** How often this stands among the messages. */
const times = async (page: Page, text: string): Promise<number> => (await messages(page).innerText()).split(text).length - 1;

const TYPED = '  Your letter is ready.\n\n  Come by at ten. ';

// ================================================================================================ AC-1
test.describe('NH-519 AC-1: closed while HR was typing', () => {
  for (const k of KINDS) {
    test(`AC-1 A colleague closed it: one press of "${k.send}", one call, one read; the page shows it closed, says it was not sent and keeps the words`, async ({ page, w, s }) => {
      await go(w, s, at(), open());
      await ready(page);
      await k.open(page);
      await field(main(page), k.box).fill(TYPED);
      await colleagueCloses(s);
      const before = reads(s);
      const slow = s.hold('GET', /questions\/q1$/);
      await press(main(page), k.send).click();
      await slow.reached;
      await expect(press(main(page), k.send), 'busy until the page has read it again').toHaveAttribute('aria-busy', 'true');
      await press(main(page), k.send).click({ force: true }).catch(() => undefined);
      await expect(words(main(page), W.notSent)).toHaveCount(0);
      slow.go();
      await unsent(page, k.kind === 'reply' ? { reply: TYPED } : { ask: TYPED });
      await onMessage(page);
      await expect(press(main(page), W.addNote)).toBeVisible();
      await page.waitForTimeout(400);
      expect(s.posts().map((c) => [c.path, c.status, c.body.words]), 'one press, one call').toEqual([[`/hr/questions/q1${k.end}`, 409, TYPED.trim()]]);
      expect(reads(s) - before, 'one read').toBe(1);
      await notSaid(page, [k.went], 'refused');
      expect(await times(page, 'Come by at ten.'), 'not among the messages').toBe(0);
    });
  }

  test('AC-1 The employee closed it: the same', async ({ page, w, s }) => {
    await go(w, s, at(), open());
    await ready(page);
    await reply(page).fill(TYPED);
    await employeeCloses(s);
    await press(main(page), W.sendReply).click();
    await unsent(page, { reply: TYPED });
    await onMessage(page);
    expect(s.posts().map((c) => c.status)).toEqual([409]);
  });
});

// ================================================================================================ AC-2
test.describe('NH-519 AC-2: closed, and open again before the page has read', () => {
  for (const k of KINDS) {
    test(`AC-2 The employee wrote back (${k.kind}): the new message, "This page has changed", the words stay, nothing goes by itself; the next press sends on the new version`, async ({ page, w, s }) => {
      await go(w, s, at(), open());
      await ready(page);
      await k.open(page);
      await field(main(page), k.box).fill('My answer');
      await colleagueCloses(s);
      // Two new messages: the eye is taken to the first.
      s.next('GET', /questions\/q1$/, async () => { await employeeWrites(s, 'Still not sorted'); await colleagueSays(s, 'I am on it', 4); });
      await press(main(page), k.send).click();
      await expect(words(main(page), W.changed)).toBeVisible();
      await inOrder(messages(page), ['We are looking into it.', 'Still not sorted', 'I am on it'], 'the new messages show');
      await expect(field(main(page), k.box)).toHaveValue('My answer');
      await expect(field(main(page), k.box)).toBeEditable();
      await onNew(page, 'Still not sorted');
      for (const t of [N.closed, N.unsent, W.notSent]) await expect(words(main(page), t)).toHaveCount(0);
      await page.waitForTimeout(500);
      expect(s.posts(), 'it does not send by itself').toHaveLength(1);
      await press(main(page), k.send).click();
      await expect(flag(page, k.went)).toBeVisible();
      await expect(messages(page)).toContainText('My answer');
      expect(s.posts(k.end).map((c) => [c.status, c.body.version])).toEqual([[409, 2], [200, 5]]);
    });
  }
});

// ================================================================================================ AC-3
/** The next call like this one waits for `go`, and then fails. */
async function failsLate(page: Page, method: string, path: RegExp, status: number): Promise<{ reached: Promise<void>; go: () => void }> {
  let go!: () => void; let here!: () => void; let used = false;
  const gate = new Promise<void>((r) => { go = r; });
  const reached = new Promise<void>((r) => { here = r; });
  await page.route((u) => path.test(u.pathname), async (r) => {
    if (used || r.request().method() !== method) return r.fallback();
    used = true; here(); await gate;
    await r.fulfill({ status, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, body: '{"message":"no"}' }).catch(() => undefined);
  });
  return { reached, go };
}

test.describe('NH-519 AC-3: the read goes wrong, or comes too late', () => {
  test('AC-3 A 500 and no connection: the old question and the words stay, "This could not be sent", and the button works; the next press ends as it should', async ({ page, w, s }) => {
    await go(w, s, at(), open());
    await ready(page);
    await reply(page).fill(TYPED);
    await colleagueCloses(s);
    for (const [i, how] of ([500, 'offline'] as const).entries()) {
      s.next('GET', /questions\/q1$/, how);
      await press(main(page), W.sendReply).click();
      await expect.poll(() => reads(s), String(how)).toBe(i + 2);
      await expect(words(main(page), W.notSent)).toBeVisible();
      await expect(reply(page)).toHaveValue(TYPED);
      await expect(reply(page)).toBeEditable();
      await expect(messages(page)).toContainText('We are looking into it.');
      await expect(press(main(page), W.sendReply)).not.toHaveAttribute('aria-busy', 'true');
      await expect(words(main(page), N.closed), 'a read that failed is not a closed question').toHaveCount(0);
      expect(s.posts()).toHaveLength(i + 1);
    }
    await press(main(page), W.sendReply).click();
    await unsent(page, { reply: TYPED });
    await onMessage(page);
  });

  test('AC-3 Limited at that very moment (404, 403): the question and the words are off the screen', async ({ page, w, s }) => {
    await go(w, s, at(), [...open(), ...open('q2')]);
    for (const id of ['q1', 'q2']) {
      if (id === 'q2') await hop(page, at(id));
      await ready(page, `Words of ${id}`);
      await reply(page).fill('Quokka77 sick note');
      await colleagueCloses(s, 2, id);
      if (id === 'q1') s.next('GET', /questions\/q1$/, async () => { await s.they(limit(WHO.hr2, { version: 3, people: ['hrtwo-a'] }, {}, id)); }); else s.next('GET', /questions\/q2$/, 403);
      await press(main(page), W.sendReply).click();
      await expect(words(main(page), W.wrong), id).toBeVisible();
      expect(await onScreen(page), id).not.toMatch(/Quokka77|Words of q|Sipho|This question is closed/);
    }
  });

  /** On another question meanwhile: nothing of the first lands there, what is typed there stays, and it can be sent. */
  const elsewhere = async (page: Page, s: Server, id: string, what: string, held: { reached: Promise<void>; go: () => void }): Promise<void> => {
    await held.reached;
    await hop(page, at(id));
    await ready(page, `Words of ${id}`);
    await expect(page.getByRole('dialog').or(page.getByRole('alertdialog')), `${what}: no box of the first question`).toHaveCount(0);
    await reply(page).fill(`Typed on ${id}`);
    held.go();
    await page.waitForTimeout(500);
    await expect(main(page).locator('h1'), what).toHaveText(`Words of ${id}`);
    await expect(reply(page), `${what}: what is typed stays`).toHaveValue(`Typed on ${id}`);
    await expect(reply(page)).toBeEditable();
    await notSaid(page, [N.closed, N.unsent, W.notSent, W.notSaved, W.changed, W.wrong, W.replySent, W.W10], what);
    expect(await onScreen(page), what).not.toContain('Half a word');
    await press(main(page), W.sendReply).click();
    await expect(messages(page), `${what}: it can be sent`).toContainText(`Typed on ${id}`);
    expect(s.posts('/reply').at(-1)).toMatchObject({ path: `/hr/questions/${id}/reply`, status: 200 });
    await expect(flag(page, W.replySent)).toBeVisible();
    await page.getByRole('button', { name: /^Dismiss/ }).first().click({ timeout: 1500 }).catch(() => undefined);
    await expect(flag(page, W.replySent)).toHaveCount(0, { timeout: 15_000 });
  };
  const LATE = ['it is closed', 'it is open again', 'it is limited', 'it fails'] as const;
  test('AC-3 Gone to another question while the page reads again: a late answer, whatever it says, changes nothing there', async ({ page, w, s }) => {
    test.slow();
    await go(w, s, at('a0'), LATE.flatMap((_x, i) => [...open(`a${i}`), ...open(`b${i}`)]));
    for (const [i, what] of LATE.entries()) {
      const id = `a${i}`;
      if (i) await hop(page, at(id));
      await ready(page, `Words of ${id}`);
      await reply(page).fill('Half a word');
      await colleagueCloses(s, 2, id);
      const held = what === 'it fails' ? await failsLate(page, 'GET', new RegExp(`/${id}$`), 500) : s.hold('GET', new RegExp(`questions/${id}$`));
      await press(main(page), W.sendReply).click();
      await held.reached;
      if (what === 'it is open again') await employeeWrites(s, 'Still not sorted', id);
      if (what === 'it is limited') await s.they(limit(WHO.hr2, { version: 3, people: ['hrtwo-a'] }, {}, id));
      await elsewhere(page, s, `b${i}`, what, held);
    }
  });

  const CALLS = [
    { what: 'the person\'s own close', end: 'close', start: async (page: Page) => { await reply(page).fill('Half a word'); await closeIt(page); } },
    { what: 'a reply', end: 'reply', start: async (page: Page) => { await reply(page).fill('Half a word'); await press(main(page), W.sendReply).click(); } },
    { what: 'a question back', end: 'ask-back', start: async (page: Page) => { await press(main(page), W.askHim).click(); await asks(page).fill('Half a word'); await press(main(page), W.W6.send).click(); } },
    { what: 'a note', end: 'notes', start: async (page: Page) => { await press(main(page), W.addNote).click(); await note(page).fill('Half a word'); await press(main(page), W.W7.save).click(); } },
  ];
  for (const c of CALLS) {
    test(`AC-3 Gone to another question while ${c.what} is under way: it works, somebody was first, it is limited, or it fails, and nothing lands there`, async ({ page, w, s }) => {
      test.slow();
      const HOW = ['it works', 'somebody was first', 'it is limited', 'it fails'] as const;
      await go(w, s, at('a0'), HOW.flatMap((_x, i) => [...open(`a${i}`), ...open(`b${i}`)]));
      for (const [i, how] of HOW.entries()) {
        const id = `a${i}`;
        if (i) await hop(page, at(id));
        await ready(page, `Words of ${id}`);
        if (how === 'somebody was first') await colleagueSays(s, 'I was first', 2, id);
        if (how === 'it is limited') await s.they(limit(WHO.hr2, { version: 2, people: ['hrtwo-a'] }, {}, id));
        const held = how === 'it fails' ? await failsLate(page, 'POST', new RegExp(`/${id}/${c.end}$`), 500) : s.hold('POST', new RegExp(`${id}/${c.end}$`));
        await c.start(page);
        await elsewhere(page, s, `b${i}`, `${c.what}: ${how}`, held);
      }
    });
  }
});

// ================================================================================================ AC-4
/** A drawer is open and has something to save. */
async function drawerReady(page: Page, which: 'who' | 'limit'): Promise<Locator> {
  await press(main(page), which === 'who' ? W.W9.choose : W.limit).click();
  const d = dialog(page, which === 'who' ? W.W9.choose : W.limit);
  if (which === 'who') { await expect(list(d, W.topic)).toBeVisible(); await list(d, W.topic).selectOption({ label: 'Topic leave' }); return d; }
  const { choose } = await import('./support/nh-466/page');
  await choose(d, W.limit, W.W12.only);
  await d.getByRole('checkbox', { name: who('hrtwo-a') }).check();
  return d;
}
const inside = (d: Locator): Promise<boolean> => d.evaluate((e) => e.contains(document.activeElement));

test.describe('NH-519 AC-4: the page finds out another way', () => {
  test('AC-4 (a) Half a reply, then a note saved after a colleague closed it: the message with the words, and the focus on it', async ({ page, w, s }) => {
    await go(w, s, at(), open());
    await ready(page);
    await reply(page).fill(TYPED);
    await colleagueCloses(s);
    await saveNote(page, 'A line for us');
    await unsent(page, { reply: TYPED });
    await onMessage(page);
    expect(s.posts().map((c) => c.path.split('/').pop()), 'the reply was never sent').toEqual(['notes']);
  });

  test('AC-4 (b) Half a reply, or half a question back, then the person closes it themselves', async ({ page, w, s }) => {
    await go(w, s, at(), [...open(), ...open('q2')]);
    for (const [i, k] of KINDS.entries()) {
      const id = `q${i + 1}`;
      if (i) await hop(page, at(id));
      await ready(page, `Words of ${id}`);
      await k.open(page);
      await field(main(page), k.box).fill(TYPED);
      const d = await closeIt(page);
      await expect(d).toHaveCount(0);
      await unsent(page, i ? { ask: TYPED } : { reply: TYPED });
      await onMessage(page);
    }
  });

  for (const which of ['who', 'limit'] as const) {
    test(`AC-4 (c) Half a reply, then the drawer "${which === 'who' ? W.W9.choose : W.limit}" is refused because it was closed: the focus stays in the drawer; behind it the message stands`, async ({ page, w, s }) => {
      await go(w, s, at(), open());
      await ready(page);
      await reply(page).fill(TYPED);
      const d = await drawerReady(page, which);
      await colleagueCloses(s);
      await press(d, W.W7.save).click();
      await expect(words(d, W.changed)).toBeVisible();
      await expect(main(page).getByText(N.closed, { exact: true })).toHaveCount(1);
      await page.waitForTimeout(500);
      await expect(d).toBeVisible();
      expect(await inside(d), 'the focus is not pulled out of the drawer').toBe(true);
      await press(d, W.W7.cancel).click();
      await expect(d).toHaveCount(0);
      await unsent(page, { reply: TYPED });
    });
  }

  test('AC-4 Half a reply and half a question back: both boxes, each under its own name. Open again on the same page: both are back in their boxes and can be sent', async ({ page, w, s }) => {
    await go(w, s, at(), open());
    await ready(page);
    await reply(page).fill(TYPED);
    await press(main(page), W.askHim).click();
    await asks(page).fill('Which bank?\n');
    await colleagueCloses(s);
    await press(main(page), W.W6.send).click();
    await unsent(page, { reply: TYPED, ask: 'Which bank?\n' });
    await employeeWrites(s, 'Still not sorted');
    await saveNote(page, 'He wrote back');
    await expect(messages(page)).toContainText('Still not sorted');
    for (const t of [N.closed, N.unsent]) await expect(words(main(page), t), 'open again: no message').toHaveCount(0);
    await expect(reply(page)).toHaveValue(TYPED);
    await expect(reply(page)).toBeEditable();
    await press(main(page), W.askHim).click();
    await expect(asks(page)).toHaveValue('Which bank?\n');
    await expect(asks(page)).toBeEditable();
    await press(main(page), W.W6.send).click();
    await expect(flag(page, W.W10)).toBeVisible();
    await press(main(page), W.sendReply).click();
    await expect(flag(page, W.replySent)).toBeVisible();
    await inOrder(messages(page), ['Still not sorted', 'Which bank?', 'Come by at ten.'], 'both went');
  });

  test('AC-4 Nothing typed, or only spaces: closed as today, without the message; nor on a question that was closed already', async ({ page, w, s }) => {
    await go(w, s, at(), [...open(), ...open('q2'), ...open('q3'), ...open('q4', { state: 'CLOSED', version: 3 })]);
    await ready(page);
    await reply(page).fill('  \n ');
    await colleagueCloses(s);
    await saveNote(page, 'A line for us');
    await quiet(page);
    await hop(page, at('q2'));
    await ready(page, 'Words of q2');
    await press(main(page), W.askHim).click();
    await asks(page).fill(' \n');
    await closeIt(page);
    await quiet(page);
    await hop(page, at('q3'));
    await ready(page, 'Words of q3');
    await closeIt(page);
    await quiet(page);
    await hop(page, at('q4'));
    await ready(page, 'Words of q4');
    await quiet(page);
  });
});

// ================================================================================================ AC-5
/** The send got no answer. `saved`: the server has it all the same. */
async function lost(page: Page, s: Server, k: (typeof KINDS)[number], typed: string, how: 500 | 'offline', saved: boolean): Promise<void> {
  await k.open(page);
  await field(main(page), k.box).fill(typed);
  s.next('POST', new RegExp(`${k.end}$`), how);
  await press(main(page), k.send).click();
  await expect(words(main(page), W.notSent)).toBeVisible();
  if (saved) await s.they((k.kind === 'reply' ? replyAs : askBack)(WHO.hr, s.posts(k.end).at(-1)!.body));
}
test.describe('NH-519 AC-5: the answer to a send got lost', () => {
  for (const [i, k] of KINDS.entries()) {
    const how = i ? 500 : 'offline';
    test(`AC-5 (a) A ${k.kind} was saved, then closed: pressing again says it went, it stands there once, and nothing is called unsent`, async ({ page, w, s }) => {
      await go(w, s, at(), open());
      await ready(page);
      await lost(page, s, k, 'It is at the desk.', how, true);
      await colleagueCloses(s, 3);
      await press(main(page), k.send).click();
      await expect(flag(page, k.went)).toBeVisible();
      await quiet(page);
      expect(await times(page, 'It is at the desk.')).toBe(1);
    });

    test(`AC-5 (b) A ${k.kind} was saved, then closed, and the page learns it by a note: nothing is called unsent, and the box is empty when it opens again`, async ({ page, w, s }) => {
      await go(w, s, at(), open());
      await ready(page);
      await lost(page, s, k, '  It is at the desk.\n', how, true);
      await colleagueCloses(s, 3);
      await saveNote(page, 'A line for us');
      await quiet(page);
      expect(await times(page, 'It is at the desk.')).toBe(1);
      await employeeWrites(s, 'Still not sorted');
      await saveNote(page, 'He wrote back');
      await expect(messages(page)).toContainText('Still not sorted');
      await k.open(page);
      await expect(field(main(page), k.box), 'it was sent, so it is empty').toHaveValue('');
    });

    test(`AC-5 (c) A ${k.kind} was saved, and the person closes the question: first "This page has changed", then closed, and nothing is called unsent`, async ({ page, w, s }) => {
      await go(w, s, at(), open());
      await ready(page);
      await lost(page, s, k, 'It is at the desk.', how, true);
      const d = await closeIt(page);
      await expect(words(page.locator('body'), W.changed)).toBeVisible();
      await expect(messages(page), 'the page has it already, before the closing').toContainText('It is at the desk.');
      await press(d, W.W8.button).click();
      await expect(d).toHaveCount(0);
      await quiet(page);
      expect(await times(page, 'It is at the desk.')).toBe(1);
    });

    test(`AC-5 (d) A ${k.kind} was not saved, then closed: the message with the words`, async ({ page, w, s }) => {
      await go(w, s, at(), open());
      await ready(page);
      await lost(page, s, k, TYPED, how, false);
      await colleagueCloses(s);
      await saveNote(page, 'A line for us');
      await unsent(page, i ? { ask: TYPED } : { reply: TYPED });
      await onMessage(page);
    });

    test(`AC-5 (e) A ${k.kind} was saved, and the box was changed before the closing: the message with the changed words`, async ({ page, w, s }) => {
      await go(w, s, at(), open());
      await ready(page);
      await lost(page, s, k, 'It is at the desk.', how, true);
      await field(main(page), k.box).fill('It is at the desk. Bring your card.');
      await colleagueCloses(s, 3);
      await saveNote(page, 'A line for us');
      await unsent(page, i ? { ask: 'It is at the desk. Bring your card.' } : { reply: 'It is at the desk. Bring your card.' });
      expect(await times(page, 'It is at the desk.')).toBe(1);
    });
  }

  for (const k of KINDS) test(`AC-5 (f) A ${k.kind} with a pasted hidden sign was saved, its answer lost, then closed: nothing is called unsent`, async ({ page, w, s }) => {
    await go(w, s, at(), open());
    await ready(page);
    await lost(page, s, k, 'Call \u202A083 555 0142\u202C today.', 500, true);
    expect(s.posts(k.end).at(-1)!.body.words).toBe('Call 083 555 0142 today.');
    await colleagueCloses(s, 3);
    await saveNote(page, 'A line for us');
    await quiet(page);
    expect(await times(page, 'Call 083 555 0142 today.')).toBe(1);
  });

  test('AC-5 (d) The same words from somebody else do not make it sent: they stood there before the press, they are of the other kind, or it was never sent at all', async ({ page, w, s }) => {
    await go(w, s, at(), [...open(), ...open('q2'), ...open('q3')]);
    await ready(page);
    await lost(page, s, KINDS[0], 'We are looking into it.', 500, false);
    await colleagueCloses(s);
    await saveNote(page, 'A line for us');
    await unsent(page, { reply: 'We are looking into it.' });

    await hop(page, at('q2'));
    await ready(page, 'Words of q2');
    await lost(page, s, KINDS[0], 'Which month?', 500, false);
    await s.they(askBack(WHO.hr2, { version: 2, words: 'Which month?', request_id: 'colleague-02' }, {}, 'q2'));
    await colleagueCloses(s, 3, 'q2');
    await saveNote(page, 'A line for us');
    await expect(messages(page)).toContainText('Which month?');
    await unsent(page, { reply: 'Which month?' });

    await hop(page, at('q3'));
    await ready(page, 'Words of q3');
    await reply(page).fill('Come by at ten.');
    await colleagueSays(s, 'Come by at ten.', 2, 'q3');
    await colleagueCloses(s, 3, 'q3');
    await saveNote(page, 'A line for us');
    await expect(messages(page)).toContainText('Come by at ten.');
    await unsent(page, { reply: 'Come by at ten.' });
  });

  for (const [i, k] of KINDS.entries()) {
    test(`AC-5 A ${k.kind} was saved but its answer got lost, and the other box holds something half typed, then closed: only that is called unsent`, async ({ page, w, s }) => {
      await go(w, s, at(), open());
      await ready(page);
      if (i) await reply(page).fill(TYPED);
      await lost(page, s, k, 'It is at the desk.', 500, true);
      if (!i) {
        await press(main(page), W.askHim).click();
        await asks(page).fill(TYPED);
      }
      await colleagueCloses(s, 3);
      await saveNote(page, 'A line for us');
      await unsent(page, i ? { reply: TYPED } : { ask: TYPED });
      expect(await times(page, 'It is at the desk.')).toBe(1);
    });
  }

  test('AC-5 The same, and pressing "Send the reply" again finds the reply: only the half question back is called unsent', async ({ page, w, s }) => {
    await go(w, s, at(), open());
    await ready(page);
    await lost(page, s, KINDS[0], 'It is at the desk.', 500, true);
    await press(main(page), W.askHim).click();
    await asks(page).fill(TYPED);
    await press(main(page), W.W6.cancel).click();
    await colleagueCloses(s, 3);
    await press(main(page), W.sendReply).click();
    await expect(flag(page, W.replySent)).toBeVisible();
    await unsent(page, { ask: TYPED });
  });

  test('AC-5 (d) The employee wrote the same words after the press, then it was closed: the reply is still unsent', async ({ page, w, s }) => {
    await go(w, s, at(), open());
    await ready(page);
    await lost(page, s, KINDS[0], 'Thank you.', 500, false);
    await employeeWrites(s, 'Thank you.');
    await colleagueSays(s, 'All done', 3);
    await colleagueCloses(s, 4);
    await saveNote(page, 'A line for us');
    await expect(messages(page)).toContainText('Thank you.');
    await unsent(page, { reply: 'Thank you.' });
  });
});

// ================================================================================================ AC-6
test.describe('NH-519 AC-6: a note while the message shows', () => {
  test('AC-6 "Add a note only HR sees" and typing at once: the words are in "Your note". Saved empty, the focus is there too. Saved, the message and the unsent words stay', async ({ page, w, s }) => {
    await go(w, s, at(), open());
    await ready(page);
    await reply(page).fill(TYPED);
    await press(main(page), W.askHim).click();
    await asks(page).fill('Which bank?');
    await colleagueCloses(s);
    await press(main(page), W.W6.send).click();
    await unsent(page, { reply: TYPED, ask: 'Which bank?' });
    await press(main(page), W.addNote).click();
    await expect(note(page), 'not in a locked box').toBeFocused();
    await page.keyboard.type('Filed on paper');
    await expect(note(page)).toHaveValue('Filed on paper');
    await unsent(page, { reply: TYPED, ask: 'Which bank?' });
    await note(page).fill('');
    await press(main(page), W.W7.save).focus();
    await page.keyboard.press('Enter');
    await expect(words(main(page), W.required)).toBeVisible();
    await expect(note(page), 'to the empty note').toBeFocused();
    await page.keyboard.type('On paper, room 4');
    await press(main(page), W.W7.save).click();
    await expect(card(page, W.W7.heading)).toContainText('On paper, room 4');
    await unsent(page, { reply: TYPED, ask: 'Which bank?' });
    expect(s.posts('/notes').map((c) => [c.status, c.body.words])).toEqual([[200, 'On paper, room 4']]);
  });

  test('AC-6 A half-typed note stays open, with its words, through the person\'s own close, with half a reply and without; it can then be saved', async ({ page, w, s }) => {
    await go(w, s, at(), [...open(), ...open('q2')]);
    for (const id of ['q1', 'q2']) {
      if (id === 'q2') await hop(page, at(id));
      await ready(page, `Words of ${id}`);
      if (id === 'q1') await reply(page).fill(TYPED);
      await press(main(page), W.addNote).click();
      await note(page).fill('Payroll knows');
      const d = await closeIt(page);
      await expect(d).toHaveCount(0);
      await expect(words(main(page), W.W8.line)).toBeVisible();
      await expect(note(page)).toHaveValue('Payroll knows');
      await expect(note(page)).toBeEditable();
      if (id === 'q1') await unsent(page, { reply: TYPED }); else await quiet(page);
      await press(main(page), W.W7.save).click();
      await expect(card(page, W.W7.heading)).toContainText('Payroll knows');
      if (id === 'q1') await unsent(page, { reply: TYPED }); else await quiet(page);
    }
  });

  test('AC-6 A note saved while the message shows does not pull the focus back to the message', async ({ page, w, s }) => {
    await go(w, s, at(), open());
    await ready(page);
    await reply(page).fill(TYPED);
    await closeIt(page);
    await unsent(page, { reply: TYPED });
    await onMessage(page);
    await saveNote(page, 'A line for us');
    await page.waitForTimeout(300);
    expect(await page.evaluate((h) => { const e = document.activeElement as HTMLElement; return e !== document.body && e.innerText.includes(h); }, N.closed), 'the focus is not on the message').toBe(false);
  });

  test('AC-6 A half-typed note stays open, with its words, when a drawer finds the closing', async ({ page, w, s }) => {
    await go(w, s, at(), open());
    await ready(page);
    await press(main(page), W.addNote).click();
    await note(page).fill('Payroll knows');
    const d = await drawerReady(page, 'who');
    await colleagueCloses(s);
    await press(d, W.W7.save).click();
    await expect(words(d, W.changed)).toBeVisible();
    await press(d, W.W7.cancel).click();
    await expect(d).toHaveCount(0);
    await expect(words(main(page), W.W8.line)).toBeVisible();
    await expect(note(page)).toHaveValue('Payroll knows');
  });
});

// ================================================================================================ AC-7
test('NH-519 AC-7 The words that were not sent are in no address, tab name, store or log, not on the next question, and gone after signing out', async ({ page, w, s }) => {
  const lines: string[] = [];
  page.on('console', (m) => lines.push(m.text()));
  const SECRET = 'Quokka77 sick note';
  await go(w, s, at(), [...open(), ...open('q2'), ...open('q3', { state: 'CLOSED', version: 3 })]);
  await ready(page);
  await reply(page).fill(SECRET);
  await colleagueCloses(s);
  await press(main(page), W.sendReply).click();
  await unsent(page, { reply: SECRET });
  await nowhere(page, 'Quokka77', 'while the message shows');
  for (const id of ['q3', 'q2']) {
    await hop(page, at(id));
    await ready(page, `Words of ${id}`);
    expect(await onScreen(page), id).not.toMatch(/Quokka77|This question is closed/);
  }
  await hop(page, at());
  await ready(page);
  expect(await onScreen(page), 'back on the first: not kept').not.toMatch(/Quokka77|This question is closed/);
  await hop(page, at('q2'));
  await ready(page, 'Words of q2');
  await reply(page).fill(SECRET);
  await closeIt(page);
  await unsent(page, { reply: SECRET });
  await signOutInApp(page);
  expect(await onScreen(page)).not.toContain('Quokka77');
  await nowhere(page, 'Quokka77', 'after signing out');
  await page.goBack();
  await page.waitForTimeout(500);
  expect(await onScreen(page), 'Back shows nothing').not.toMatch(/Quokka77|Words of q/);
  expect(lines.join('\n'), 'nor in the browser\'s log').not.toContain('Quokka77');
});

// ================================================================================================ AC-8 and AC-9
/** The first line of each entry of a list of events: who, and what they did. */
const firstLines = (page: Page, label: string): Promise<string[]> => main(page).locator(`ol[aria-label="${label}"] .pp-timeline__summary`).evaluateAll((all) => all.map((e) => (e as HTMLElement).innerText.trim()));
/** Exactly this text, with no space too many: a browser hides double spaces, so the page's own text is read. */
const exactly = async (l: Locator, text: string): Promise<void> => { await expect(l).toHaveCount(1); await expect.poll(() => l.evaluate((e) => e.textContent)).toMatch(new RegExp(`^\\s?${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s?$`)); };
const TWICE = (by_name: unknown): Row[] => {
  const rows = open('q1', { asker: 'left-a' });
  return [rows[0]!, { ...rows[1]!, by_name }, rows[2]!, { ...hrSaid('q1', '2027-01-09T09:00:00.000Z', 'One thing more'), side: 'asker', by: 'left-a', by_name, kind: undefined }];
};
for (const [what, name] of [['null', null], ['empty', ''], ['only spaces', '   ']] as const) {
  test(`NH-519 AC-8 The person who asked has no name (${what}): every line is whole, open and closed`, async ({ page, w, s }) => {
    await go(w, s, at(), TWICE(name));
    await ready(page);
    expect(await firstLines(page, W.messages)).toEqual([N.asked, N.asked, expect.stringMatching(/replied$/)]);
    const sound = async (when: string) => {
      expect(await onScreen(page), when).not.toMatch(/\bnull\b|undefined/);
      for (const h of await main(page).getByRole('heading').all()) expect((await h.innerText()).trim(), `${when}: no empty heading`).not.toBe('');
      expect((await main(page).locator('h2').allInnerTexts()).map((t) => t.trim()).filter((t) => ![W.messages, N.reply, N.ask, W.addNote, W.answeredBy, W.opened, W.W7.heading, N.closed].includes(t)), `${when}: no card of the person`).toEqual([]);
      await expect(main(page).getByRole('link', { name: W.record })).toHaveCount(0);
    };
    await exactly(card(page, N.reply).getByRole('heading', { name: N.reply, exact: true }), N.reply);
    await exactly(press(main(page), N.ask), N.ask);
    await sound('open');
    await press(main(page), N.ask).click();
    await exactly(main(page).getByRole('heading', { name: N.ask, exact: true }), N.ask);
    await asks(page).fill('Which bank?');
    await sound('asking');
    await press(main(page), W.W6.cancel).click();
    await press(main(page), W.W8.button).click();
    const d = dialog(page, W.W8.heading);
    await exactly(d.getByText(/can write back/), N.they);
    await press(d, W.W8.button).click();
    await expect(d).toHaveCount(0);
    await exactly(main(page).getByText(/can write back/), N.they);
    await unsent(page, { ask: 'Which bank?' }, N.they);
    await sound('closed');
  });
}
test('NH-519 AC-8 A name with spaces around and inside it gives the first name; with a name every line is as it was', async ({ page, w, s }) => {
  await go(w, s, at(), TWICE('  Sipho   Ndlovu '));
  await ready(page);
  await exactly(main(page).getByRole('heading', { name: W.replyTo, exact: true }), W.replyTo);
  await exactly(press(main(page), W.askHim), W.askHim);
  for (const l of (await firstLines(page, W.messages)).slice(0, 2)) expect(l.replace(/\s+/g, ' ')).toBe(`${who('sipho-a')} asked`);
  await expect(main(page).locator('h2').filter({ hasText: /Sipho\s+Ndlovu/ }), 'the card of the person').toHaveCount(1);
  await press(main(page), W.askHim).click();
  await exactly(main(page).getByRole('heading', { name: W.askHim, exact: true }), W.askHim);
  await press(main(page), W.W6.cancel).click();
  await press(main(page), W.W8.button).click();
  const d = dialog(page, W.W8.heading);
  await exactly(d.getByText(/can write back/), W.W8.line);
  await press(d, W.W8.button).click();
  await expect(d).toHaveCount(0);
  await exactly(main(page).getByText(/can write back/), W.W8.line);
});

test('NH-519 AC-9 Somebody of HR without a name (null, empty, only spaces) is "HR": a reply, a question back, a note and who opened it', async ({ page, w, s }) => {
  const none = [null, '', '   '];
  await go(w, s, at(), [
    ...q('q1', { state: 'EMPLOYEE', changed: '2027-01-09T09:30:00.000Z', version: 9 }),
    ...none.flatMap((by_name, i) => [
      hrSaid('q1', `2027-01-09T09:1${i}:00.000Z`, 'By nobody', undefined, { by_name }), hrSaid('q1', `2027-01-09T09:2${i}:00.000Z`, 'By nobody?', undefined, { by_name, kind: 'ask' }), noteRow('q1', `n${i}`, 'hrtwo', 'Noted', undefined, { by_name }),
      { ...openedRow('q1', 'hrtwo', `2027-01-0${5 + i}`), name: by_name },
    ]),
    noteRow('q1', 'n9', 'hrtwo', 'Noted by name', undefined, { by_name: who('hrtwo-a') }),
  ]);
  await ready(page);
  expect(await firstLines(page, W.messages)).toEqual([`${who('sipho-a')} asked`, ...none.map(() => 'HR replied'), ...none.map(() => 'HR asked')]);
  expect(await firstLines(page, W.W7.heading)).toEqual([...none.map(() => N.hr), who('hrtwo-a')]);
  expect(await firstLines(page, W.opened)).toEqual([`${who('hr-a')} opened it`, ...none.map(() => 'HR opened it')]);
  expect(await onScreen(page)).not.toMatch(/\bnull\b|undefined/);
});

// ================================================================================================ AC-10
test('NH-519 AC-10 4,000 characters without a space in both boxes: nothing off the side, light and dark can be read, and by keyboard alone the words are reached and selected', async ({ page, w, s }) => {
  test.setTimeout(90_000);
  const [long, other] = ['m'.repeat(4000), 'W'.repeat(4000)];
  await go(w, s, at(), open());
  await ready(page);
  await reply(page).fill(long);
  await press(main(page), W.askHim).click();
  await asks(page).fill(other);
  await closeIt(page);
  await unsent(page, { reply: long, ask: other });
  await onMessage(page);
  for (const [box, text] of [[reply(page), long], [asks(page), other]] as const) {
    for (let i = 0; i < 40 && !(await box.evaluate((e) => e === document.activeElement)); i += 1) await page.keyboard.press('Tab');
    await expect(box, 'Tab reaches it').toBeFocused();
    await page.keyboard.press('ControlOrMeta+a');
    expect(await box.evaluate((e: HTMLTextAreaElement) => e.value.slice(e.selectionStart, e.selectionEnd)), 'all of it can be copied').toBe(text);
    await page.keyboard.type('x');
    await expect(box, 'typing changes nothing').toHaveValue(text);
    expect((await box.boundingBox())!.height, 'more than one line to read').toBeGreaterThan(60);
  }
  await fits(page, main(page), 'closed with words left');
  await readable(page, 'main', 'closed with words left');
});

// ================================================================================================ AC-11: with NH-468's files
withFiles.describe('NH-519 AC-11: files', () => {
  withFiles.beforeEach(() => { withFiles.skip(ON_DEV, 'Runs before merge, with the stand-in.'); });
  const f = (name: string) => `${MARK} ${name}`;
  const add = async (page: Page, name: string) => { await picker(page).setInputFiles(file(f(name))); await isReady(page, f(name)); };
  const REPLY = /\/reply$/;
  /** The closed page lists no file that was not sent, and takes none. */
  const noFiles = async (page: Page) => { await expect(main(page).locator('pp-file')).toHaveCount(0); await expect(picker(page)).toHaveCount(0); };

  withFiles('AC-11 A file and words, closed meanwhile: the message with the words. Open again on the same page, the file is still attached and goes along without going up again', async ({ page, w, s }) => {
    await goWithFiles(w, s, `${HRS}/q1`, open());
    await reply(page).fill(TYPED);
    await add(page, 'signed.pdf');
    await colleagueCloses(s);
    await press(main(page), W.sendReply).click();
    await unsent(page, { reply: TYPED });
    await onMessage(page);
    await noFiles(page);
    await noFileName(page, MARK, 'while the message shows');
    await employeeWrites(s, 'Still not sorted');
    await saveNote(page, 'He wrote back');
    await expect(words(main(page), N.closed)).toHaveCount(0);
    await expect(reply(page)).toHaveValue(TYPED);
    await isReady(page, f('signed.pdf'));
    await press(main(page), W.sendReply).click();
    await inOrder(messages(page), ['Still not sorted', 'Come by at ten.', f('signed.pdf')], 'it went with its file');
    expect(s.posts(REPLY).map((c) => [c.status, c.body.files])).toEqual([[409, s.ids(f('signed.pdf'))], [200, s.ids(f('signed.pdf'))]]);
    expect(s.trail).toEqual(oneByOne(f('signed.pdf')));
  });

  withFiles('AC-11 A file alone, on the reply or on the question back, closed by the person themselves: the message without a box', async ({ page, w, s }) => {
    await goWithFiles(w, s, `${HRS}/q1`, [...open(), ...open('q2')]);
    for (const [i, k] of KINDS.entries()) {
      if (i) await hop(page, `${HRS}/q2`);
      await ready(page, `Words of q${i + 1}`);
      await k.open(page);
      await expect(field(main(page), k.box)).toBeVisible();
      await add(page, 'signed.pdf');
      const d = await closeIt(page);
      await expect(d).toHaveCount(0);
      await unsent(page, {});
      await onMessage(page);
      await noFiles(page);
    }
  });

  withFiles('AC-11 A reply with a file was saved but its answer got lost, then closed: nothing is called unsent, and the file is gone from the box too', async ({ page, w, s }) => {
    await goWithFiles(w, s, `${HRS}/q1`, open());
    await reply(page).fill('Here is your letter.');
    await add(page, 'signed.pdf');
    s.next('POST', REPLY, 500);
    await press(main(page), W.sendReply).click();
    await expect(words(main(page), W.notSent)).toBeVisible();
    await s.they(replyAs(WHO.hr, s.posts(REPLY)[0]!.body));
    await colleagueCloses(s, 3);
    await saveNote(page, 'A line for us');
    await quiet(page);
    await expect(messages(page).locator('pp-file')).toHaveCount(1);
    await employeeWrites(s, 'Still not sorted');
    await saveNote(page, 'He wrote back');
    await expect(reply(page)).toHaveValue('');
    await expect(card(page, W.replyTo).locator('pp-file')).toHaveCount(0);
  });

  withFiles('AC-11 Under a file from an employee without a name there is no "From"; a name with a space in front gives the first name', async ({ page, w, s }) => {
    const named = (id: string, by_name: unknown): Row[] => { const rows = withFile(id, 'f1', { asker: 'left-a' }, { name: f('card.jpg') }); return [rows[0]!, { ...rows[1]!, by_name }, rows[2]!]; };
    await goWithFiles(w, s, `${HRS}/q1`, [...named('q1', null), ...named('q2', ''), ...named('q3', '   '), ...named('q4', '  Sipho Ndlovu')]);
    for (const id of ['q1', 'q2', 'q3']) {
      if (id !== 'q1') await hop(page, `${HRS}/${id}`);
      await ready(page, `Words of ${id}`);
      const shown = messages(page).locator('pp-file');
      await expect(shown).toContainText(f('card.jpg'));
      expect(await shown.innerText(), id).not.toMatch(/From|null|undefined/);
      await expect(shown.locator('.pp-file__status:visible'), `${id}: no empty line with a sign either`).toHaveCount(0);
    }
    await hop(page, `${HRS}/q4`);
    await ready(page, 'Words of q4');
    await expect(words(messages(page).locator('pp-file'), F.from('Sipho'))).toBeVisible();
  });

  withFiles('AC-11 A file on an earlier message: after "This page has changed" the focus is still on the first new message, open again or a colleague first', async ({ page, w, s }) => {
    const FILED = (id: string): Row[] => {
      const rows = open(id);
      const shown = (fid: string) => [{ id: fid, name: f(`${fid}.jpg`), type: 'image/jpeg', size: 1234 }];
      return [rows[0]!, { ...rows[1]!, files: shown('f1') }, { ...rows[2]!, files: shown('f2') }, fileRow(id, 'f1'), fileRow(id, 'f2')];
    };
    await goWithFiles(w, s, `${HRS}/q1`, [...FILED('q1'), ...FILED('q2')]);
    await ready(page);
    await reply(page).fill('My answer');
    await colleagueCloses(s);
    s.next('GET', /questions\/q1$/, async () => { await employeeWrites(s, 'Still not sorted'); });
    await press(main(page), W.sendReply).click();
    await expect(words(main(page), W.changed)).toBeVisible();
    await onNew(page, 'Still not sorted');
    await press(main(page), W.sendReply).click();
    await expect(messages(page)).toContainText('My answer');
    await hop(page, `${HRS}/q2`);
    await ready(page, 'Words of q2');
    await reply(page).fill('My answer');
    await colleagueSays(s, 'I was first', 2, 'q2');
    await press(main(page), W.sendReply).click();
    await expect(words(main(page), W.changed)).toBeVisible();
    await onNew(page, 'I was first');
  });

  withFiles('AC-11 "Send the reply" waits for a file, and a drawer shows that it was closed: the message once, no "Reply sent" when the file is there, the focus still in the drawer; the page works on', async ({ page, w, s }) => {
    await goWithFiles(w, s, `${HRS}/q1`, open());
    await reply(page).fill(TYPED);
    const slow = s.hold('PUT', /store/);
    await picker(page).setInputFiles(file(f('slow.pdf')));
    await slow.reached;
    await press(main(page), W.sendReply).click();
    await expect(press(main(page), W.sendReply)).toHaveAttribute('aria-busy', 'true');
    const d = await drawerReady(page, 'who');
    await colleagueCloses(s);
    await press(d, W.W7.save).click();
    await expect(words(d, W.changed)).toBeVisible();
    await expect(main(page).getByText(N.closed, { exact: true })).toHaveCount(1);
    slow.go();
    await expect.poll(() => s.trail.length, { message: 'the file is up' }).toBe(3);
    await settle(page);
    await notSaid(page, [W.replySent, W.W10], 'closed meanwhile');
    await expect(main(page).getByText(N.closed, { exact: true })).toHaveCount(1);
    expect(await inside(d), 'the focus stays in the drawer').toBe(true);
    expect(s.posts(REPLY).filter((c) => c.status === 200)).toHaveLength(0);
    await press(d, W.W7.cancel).click();
    await expect(d).toHaveCount(0);
    await unsent(page, { reply: TYPED });
    await saveNote(page, 'A line for us');
    await unsent(page, { reply: TYPED });
  });
});
