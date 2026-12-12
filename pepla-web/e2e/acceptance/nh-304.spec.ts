import type { Locator, Page } from '@playwright/test';
import { avatarButton, ON_DEV } from './support/fixtures';
import { chat, type AskFake, type Block, type StoredChat } from './support/nh-304/ask-fake';
import {
  FULL_PAGE, H1, P1, PERSON_PATH, R1, R2, REC_PAGES, W, ask, askButton, chatNav, closeList, composer, ensureList, entry, expect, goTo, inView,
  load, log, norm, openPanel, panel, quiet, said, signedIn, starter, starterList, starterRows, startersOf, test,
} from './support/nh-304/world';

/**
 * NH-304 · ASK-REC-01 · Ask Batsi answers Recruitment questions on the Recruitment pages (amber, standard lane, screen only).
 * Lock acceptance-lock/nh-304. Spec: onboarding-cards/specs/NH-304.md (rules 1 to 15, AC-1 to AC-15; spec check rounds 1 and 2 passed).
 * Where the spec is silent, cards/nh-304.md says what these tests take (T-304.1 to T-304.n); the builder builds exactly that.
 *
 * On a Recruitment page (the /hire pages of the HR shell, rule 1) a Recruiter's new chat goes to the Recruitment assistant
 * (POST /agent/v1/talentflow/chat, body { message, chatId?, screenContext: { view: 'recruitment' } }) and shows Iggie's three starters;
 * a chat keeps the assistant it started with (the list's `assistant` mark); the onboarding panel drops "Which candidates are at risk?".
 *
 * Fake answers only (support/nh-304/ask-fake.ts, two assistants). No test calls Bedrock or any paid AI: the fixture fails a test that
 * reaches a model host. Every test runs at 1280 and 390 wide unless it says why not. No dev test (D-304.10).
 */

test.beforeEach(() => { test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the fake Agent API.'); });
const phoneOnly = (why: string) => test.skip(test.info().project.name !== 'phone-390', `Phone only: ${why}`);

type Fx = { page: Page; signIn: any; cognito: any; modules: any; hire: any };
const fxOf = (a: Fx): Fx => ({ page: page, signIn: a.signIn, cognito: a.cognito, modules: a.modules, hire: a.hire });

/** An answer with each block kind talentFlowAiChat builds (answer-views.mjs: table, facts, list), led by its message as a text block. */
const ANSWER = 'Three candidates are waiting on you.';
const BLOCKS: Block[] = [
  { kind: 'text', text: ANSWER },
  { kind: 'table', title: 'Candidates', columns: [{ key: 'name', label: 'Name' }, { key: 'role', label: 'Role' }, { key: 'stage', label: 'Stage' }, { key: 'days', label: 'Days waiting', num: true }],
    rows: [{ cells: { name: 'Bongani Mthembu', role: 'Fleet controller', stage: 'Interview', days: '4' } }, { cells: { name: 'Tendai Ncube', role: 'Fleet controller', stage: 'Interview', days: '2' } }] },
  { kind: 'facts', title: 'Next interview', items: [{ label: 'Candidate', value: 'Vusi Naidoo' }, { label: 'When', value: '20 Nov 2026, 09:00' }] },
  { kind: 'list', ordered: false, items: ['Kagiso Molefe: offer expires Friday', 'Dineo Kruger: offer in draft'] },
];

/** The keys of a body at every depth, as "a.b" paths. */
function keysOf(v: unknown, at = ''): string[] {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return [];
  return Object.entries(v).flatMap(([k, x]) => [`${at}${k}`, ...keysOf(x, `${at}${k}.`)]);
}

/** Times on the harness clock (19 Nov 2026 10:00 in Johannesburg). */
const sast = (day: string, time: string): string => new Date(`${day}T${time}:00+02:00`).toISOString();
const T = {
  rec: 'Offers for the fleet controller',
  onb: 'Bank letters still outstanding',
  rec2: 'Panel feedback for Bongani',
  onb2: 'Starters for next week',
};
/** A newer onboarding chat and an older Recruitment chat. */
const NEWER_ONB = (): StoredChat[] => [chat(11, T.onb, sast('2026-11-19', '09:00')), chat(12, T.rec, sast('2026-11-18', '15:00'), { assistant: 'recruitment' })];
/** A newer Recruitment chat and an older onboarding chat. */
const NEWER_REC = (): StoredChat[] => [chat(21, T.rec, sast('2026-11-19', '09:30'), { assistant: 'recruitment' }), chat(22, T.onb, sast('2026-11-18', '11:00'))];
const ONB_ONLY = (): StoredChat[] => [chat(31, T.onb, sast('2026-11-19', '09:00')), chat(32, T.onb2, sast('2026-11-17', '09:00'))];
const idOf = (list: StoredChat[], title: string): string => list.find((c) => c.title === title)!.chatId;

/** The panel is a new chat: the greeting, no old message, and these starters. */
async function expectNewChat(scope: Page | Locator, starters: readonly string[]): Promise<void> {
  await expect(starterList(scope), 'a new chat shows its starters').toBeVisible();
  expect(await startersOf(scope)).toEqual([...starters]);
}

// ================================================================ AC-1 Recruitment page asks the Recruitment assistant (rules 2, 3, 4, 5)
test.describe('AC-1 Recruitment page asks the Recruitment assistant', () => {
  for (const path of ['/hire/candidates', '/hire/roles', '/hire/offers', '/hire/candidates/cand-bongani', '/hire/waiting']) {
    test(`AC-1 On ${path} a Recruiter's question goes once to the Recruitment route, body exactly { message, screenContext: { view: 'recruitment' } }, and its table, facts and list show`, async ({ ask: fake, page, signIn, cognito, modules, hire }) => {
      const f = fake!;
      f.reply = (_q, who) => (who === 'recruitment' ? { message: ANSWER, blocks: BLOCKS } : { message: 'Wrong assistant.' });
      await signedIn(page, { page, signIn, cognito, modules, hire }, R1);
      await load(page, path);
      const p = await openPanel(page);
      await ask(p, 'Who is waiting on me today?', ANSWER);
      expect(f.of('recruitment').length, 'one question to the Recruitment route').toBe(1);
      expect(f.of('onboarding').length, 'none to the onboarding route').toBe(0);
      const body = f.of('recruitment')[0]!.body;
      expect(body, 'the body, exactly').toEqual({ message: 'Who is waiting on me today?', screenContext: { view: 'recruitment' } });
      expect(keysOf(body).sort(), 'no other key at any depth').toEqual(['message', 'screenContext', 'screenContext.view']);
      const l = log(p);
      // table
      await expect(l.locator('table')).toHaveCount(1);
      expect((await l.locator('table thead th').allTextContents()).map(norm)).toEqual(['Name', 'Role', 'Stage', 'Days waiting']);
      for (const cell of ['Bongani Mthembu', 'Tendai Ncube', 'Fleet controller', 'Interview', '4', '2']) await expect(l.locator('table td').filter({ hasText: new RegExp(`^\\s*${cell}\\s*$`) }).first(), `cell ${cell}`).toBeVisible();
      // facts
      for (const t of ['Next interview', 'Candidate', 'Vusi Naidoo', 'When', '20 Nov 2026, 09:00']) await expect(said(l, t).first(), `fact ${t}`).toBeVisible();
      // list
      await expect(l.locator('ul.pp-agent-panel__list li')).toHaveText(['Kagiso Molefe: offer expires Friday', 'Dineo Kruger: offer in draft']);
      await expect(said(l, 'Wrong assistant.')).toHaveCount(0);
    });
  }
});

// ================================================================ AC-2 Other HR pages are unchanged
test.describe('AC-2 Other HR pages are unchanged', () => {
  test('AC-2 A Recruiter on /hr and on a person page asks the onboarding route with today\'s body, never the Recruitment route', async ({ ask: fake, page, signIn, cognito, modules, hire }) => {
    const f = fake!;
    await signedIn(page, { page, signIn, cognito, modules, hire }, R1);
    const p = await openPanel(page);
    await ask(p, 'Anything waiting?', /Onboarding answer to: Anything waiting\?/);
    expect(f.of('onboarding').map((c) => c.body)).toEqual([{ message: 'Anything waiting?', screenContext: { view: 'today' } }]);
    await load(page, PERSON_PATH);
    await expect(page.getByRole('heading', { level: 1, name: 'Kagiso Molefe' })).toBeVisible();
    const p2 = await openPanel(page);
    await ask(p2, 'Is Kagiso done?', /Onboarding answer to: Is Kagiso done\?/);
    const second = f.of('onboarding')[1]!.body;
    expect(second.message).toBe('Is Kagiso done?');
    expect(second.screenContext).toEqual({ view: 'person', employeeId: expect.any(String) });
    expect(second.screenContext.employeeId.length, 'the person\'s id').toBeGreaterThan(0);
    expect(f.of('recruitment'), 'nothing to the Recruitment route').toEqual([]);
  });
});

// ================================================================ AC-3 Recruitment starters (rule 6)
test.describe('AC-3 Recruitment starters', () => {
  test('AC-3 On a Recruitment page a new chat shows exactly the three starters, in order, each with an icon; each asks its own words once to the Recruitment route and goes away after', async ({ ask: fake, page, signIn, cognito, modules, hire }) => {
    const f = fake!;
    await signedIn(page, { page, signIn, cognito, modules, hire }, R1);
    await load(page, '/hire/candidates');
    const p = await openPanel(page);
    await expectNewChat(p, W.starters);
    for (let i = 0; i < 3; i++) expect(await starterRows(p).nth(i).locator('svg > *').count(), `starter ${i + 1} draws an icon`).toBeGreaterThan(0);
    for (const other of [W.docs, W.ready('Thandi'), W.risk]) await expect(said(p, other), `no "${other}"`).toHaveCount(0);
    for (const [n, words] of W.starters.entries()) {
      if (n > 0) {
        await p.getByRole('button', { name: W.newChat, exact: true }).click();
        await expectNewChat(p, W.starters);
      }
      await starter(p, words).click();
      await expect(log(p).getByText(`Recruitment answer to: ${words}`)).toBeVisible();
      expect(f.of('recruitment').length, `starter ${n + 1}: asked once`).toBe(n + 1);
      expect(f.of('recruitment')[n]!.body.message, `starter ${n + 1}: its own words`).toBe(words);
      await expect(starterList(p), 'the starters go away once a chat has started').toHaveCount(0);
    }
    expect(f.of('onboarding')).toEqual([]);
  });

  test('AC-3 Offline, the three starters are not available and picking one sends nothing', async ({ ask: fake, context, page, signIn, cognito, modules, hire }) => {
    const f = fake!;
    await signedIn(page, { page, signIn, cognito, modules, hire }, R1);
    await load(page, '/hire/roles');
    const p = await openPanel(page);
    await expectNewChat(p, W.starters);
    await context.setOffline(true);
    for (const words of W.starters) await expect(starter(p, words), `"${words}" cannot be picked`).toBeDisabled();
    await starter(p, W.starters[0]).click({ force: true });
    await page.waitForTimeout(300);
    expect(f.asks(), 'nothing asked').toEqual([]);
    await context.setOffline(false);
    await expect(starter(p, W.starters[0])).toBeEnabled();
  });
});

// ================================================================ AC-4 Onboarding starters
test.describe('AC-4 Onboarding starters', () => {
  test('AC-4 On /hr the panel shows "Who hasn’t sent their documents?" only; on a person page the ready question then the documents one; never "Which candidates are at risk?"', async ({ ask: fake, page, signIn, cognito, modules, hire }) => {
    await signedIn(page, { page, signIn, cognito, modules, hire }, R1);
    const p = await openPanel(page);
    await expectNewChat(p, [W.docs]);
    await expect(said(page, W.risk)).toHaveCount(0);
    await load(page, PERSON_PATH);
    await expect(page.getByRole('heading', { level: 1, name: 'Kagiso Molefe' })).toBeVisible();
    const p2 = await openPanel(page);
    await expectNewChat(p2, [W.ready('Kagiso'), W.docs]);
    await expect(said(page, W.risk)).toHaveCount(0);
    expect(fake!.asks()).toEqual([]);
  });
});

// ================================================================ AC-5 A chat stays with its assistant (rule 3)
test.describe('AC-5 A chat stays with its assistant', () => {
  test('AC-5 (a) A chat started on /hire/candidates, continued after moving to /hr, goes on to the Recruitment route with its chat id', async ({ ask: fake, page, signIn, cognito, modules, hire }) => {
    const f = fake!;
    await signedIn(page, { page, signIn, cognito, modules, hire }, R1);
    await goTo(page, '/hire/candidates');
    const p = await openPanel(page);
    await ask(p, 'First question', /Recruitment answer to: First question/);
    const x = f.of('recruitment')[0]!;
    const id = f.stored(R1.email).find((c) => c.assistant === 'recruitment')!.chatId;
    expect(x.body.chatId, 'a new chat has no id').toBeUndefined();
    await goTo(page, '/hr');
    const p2 = await openPanel(page);
    await ask(p2, 'Second question', /Recruitment answer to: Second question/);
    expect(f.of('recruitment').map((c) => c.body.chatId)).toEqual([undefined, id]);
    expect(f.of('onboarding'), 'nothing to the onboarding route').toEqual([]);
  });

  test('AC-5 (b) A chat started on /hr, continued after moving to /hire/roles, shows no Recruitment starters and goes on to the onboarding route with its chat id', async ({ ask: fake, page, signIn, cognito, modules, hire }) => {
    const f = fake!;
    await signedIn(page, { page, signIn, cognito, modules, hire }, R1);
    const p = await openPanel(page);
    await ask(p, 'First question', /Onboarding answer to: First question/);
    const id = f.stored(R1.email)[0]!.chatId;
    await goTo(page, '/hire/roles');
    const p2 = await openPanel(page);
    await expect(log(p2).getByText('First question', { exact: true })).toBeVisible();
    expect(await startersOf(p2), 'no starters in a chat that has started').toEqual([]);
    await ask(p2, 'Second question', /Onboarding answer to: Second question/);
    expect(f.of('onboarding').map((c) => c.body.chatId)).toEqual([undefined, id]);
    expect(f.of('recruitment'), 'nothing to the Recruitment route').toEqual([]);
  });

  for (const from of ['its own address', '/hire/offers', '/hr'] as const) {
    test(`AC-5 (c) On the full page reached from ${from}, a chat opened from the list asks its own assistant: marked recruitment to the Recruitment route, no mark to ai-chat`, async ({ ask: fake, page, signIn, cognito, modules, hire }) => {
      const f = fake!;
      const list = NEWER_REC();
      f.seed(R1.email, list);
      await signedIn(page, { page, signIn, cognito, modules, hire }, R1);
      if (from === 'its own address') await load(page, FULL_PAGE);
      else {
        await load(page, from);
        await openPanel(page);
        await page.getByRole('button', { name: W.expand, exact: true }).click();
        await expect(page).toHaveURL(new RegExp(`${FULL_PAGE}$`));
      }
      await expect(composer(page)).toBeVisible();
      for (const [title, route, other] of [[T.onb, 'onboarding', 'recruitment'], [T.rec, 'recruitment', 'onboarding'], [T.onb, 'onboarding', 'recruitment']] as const) {
        const before = { mine: f.of(route).length, other: f.of(other).length };
        await ensureList(page);
        await entry(page, title).click();
        await closeList(page);
        await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
        await expect(said(log(page), `Answer to: ${title}`)).toBeVisible();
        await ask(page, `About ${title}?`, new RegExp(`answer to: About ${title}\\?`));
        expect(f.of(route).length, `${title}: one question to the ${route} route`).toBe(before.mine + 1);
        expect(f.of(other).length, `${title}: none to the ${other} route`).toBe(before.other);
        expect(f.of(route).at(-1)!.body.chatId, `${title}: with its own chat id`).toBe(idOf(list, title));
      }
    });
  }
});

// ================================================================ AC-6 The full page follows the page before it (rule 2)
test.describe('AC-6 The full page follows the page before it', () => {
  test('AC-6 Expand from /hire/offers: Recruitment starters and the Recruitment route', async ({ ask: fake, page, signIn, cognito, modules, hire }) => {
    const f = fake!;
    await signedIn(page, { page, signIn, cognito, modules, hire }, R1);
    await load(page, '/hire/offers');
    await openPanel(page);
    await page.getByRole('button', { name: W.expand, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`${FULL_PAGE}$`));
    await expectNewChat(page, W.starters);
    await ask(page, 'Which roles are open?', /Recruitment answer to/);
    expect(f.of('recruitment').length).toBe(1);
    expect(f.of('onboarding')).toEqual([]);
  });

  test('AC-6 Expand from /hr, and the full page loaded from its address with no chats: onboarding starters and ai-chat', async ({ ask: fake, page, signIn, cognito, modules, hire }) => {
    const f = fake!;
    await signedIn(page, { page, signIn, cognito, modules, hire }, R1);
    await openPanel(page);
    await page.getByRole('button', { name: W.expand, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`${FULL_PAGE}$`));
    await expectNewChat(page, [W.docs]);
    await ask(page, 'Who starts Monday?', /Onboarding answer to/);
    await load(page, '/hire/candidates');
    f.seed(R1.email, []);
    await load(page, FULL_PAGE);
    await expect.poll(() => f.of('list').length).toBeGreaterThan(0);
    await quiet(page);
    await expectNewChat(page, [W.docs]);
    await ask(page, 'Who is new?', /Onboarding answer to/);
    expect(f.of('onboarding').length).toBe(2);
    expect(f.of('recruitment')).toEqual([]);
  });

  test('AC-6 HR with only the Approve offers tick reaches the full page from /hire/offers through the Modules launcher: onboarding starters, ai-chat, never the Recruitment route', async ({ ask: fake, page, signIn, cognito, modules, hire }) => {
    const f = fake!;
    await signedIn(page, { page, signIn, cognito, modules, hire }, H1);
    await load(page, '/hire/offers');
    await page.locator('pp-top-navigation').getByRole('button', { name: W.launcher, exact: true }).click();
    await page.locator('[data-module="ask-batsi"]').filter({ visible: true }).first().click();
    await expect(page).toHaveURL(new RegExp(`${FULL_PAGE}$`));
    await expectNewChat(page, [W.docs]);
    await ask(page, 'Which offers wait for me?', /Onboarding answer to/);
    expect(f.of('onboarding').length).toBe(1);
    expect(f.of('recruitment'), 'never the Recruitment route').toEqual([]);
    await expect(said(page, W.notOn)).toHaveCount(0);
  });
});

// ================================================================ AC-7 A continued Recruitment chat that is gone (rule 3)
test.describe('AC-7 A continued Recruitment chat that is gone', () => {
  test('AC-7 Started on a Recruitment page, then answered 404: the error line and Try again, and the next question has no chat id and goes to the Recruitment route', async ({ ask: fake, page, signIn, cognito, modules, hire }) => {
    const f = fake!;
    await signedIn(page, { page, signIn, cognito, modules, hire }, R1);
    await load(page, '/hire/candidates');
    const p = await openPanel(page);
    await ask(p, 'First question', /Recruitment answer to: First question/);
    f.script('recruitment', 'notfound');
    await ask(p, 'Second question');
    await expect(said(log(p), W.error)).toBeVisible();
    await expect(log(p).getByRole('button', { name: W.retry, exact: true })).toBeVisible();
    await ask(p, 'Third question', /Recruitment answer to: Third question/);
    const r = f.of('recruitment');
    expect(r.length).toBe(3);
    expect(r[1]!.body.chatId, 'the second went with the chat id').toBeTruthy();
    expect(r[2]!.body.chatId, 'the third has no chat id').toBeUndefined();
    expect(f.of('onboarding')).toEqual([]);
  });

  test('AC-7 Opened from a list row marked recruitment and deleted in another tab: the error line and Try again, then a new chat to the Recruitment route', async ({ ask: fake, page, signIn, cognito, modules, hire }) => {
    const f = fake!;
    const list = NEWER_REC();
    const id = idOf(list, T.rec);
    f.seed(R1.email, list);
    await signedIn(page, { page, signIn, cognito, modules, hire }, R1);
    await load(page, '/hire/candidates');
    const p = await openPanel(page);
    await expect(said(log(p), `Answer to: ${T.rec}`), 'the Recruitment chat of the list is open').toBeVisible();
    f.deleteBehind(R1.email, id);
    await ask(p, 'Still there?');
    await expect(said(log(p), W.error)).toBeVisible();
    await expect(log(p).getByRole('button', { name: W.retry, exact: true })).toBeVisible();
    await ask(p, 'Start again', /Recruitment answer to: Start again/);
    expect(f.of('recruitment').map((c) => c.body.chatId)).toEqual([id, undefined]);
    expect(f.of('onboarding')).toEqual([]);
  });
});

// ================================================================ AC-8 The last chat opened by itself (rule 9)
test.describe('AC-8 The last chat opened by itself', () => {
  test('AC-8 The panel\'s first opening on /hire/candidates opens the newest Recruitment chat (one read, of that chat), not the newer onboarding one', async ({ ask: fake, page, signIn, cognito, modules, hire }) => {
    const f = fake!;
    const list = NEWER_ONB();
    f.seed(R1.email, list);
    await signedIn(page, { page, signIn, cognito, modules, hire }, R1);
    await load(page, '/hire/candidates');
    const p = await openPanel(page);
    await expect(said(log(p), `Answer to: ${T.rec}`)).toBeVisible();
    await expect(said(log(p), `Answer to: ${T.onb}`)).toHaveCount(0);
    await quiet(page);
    expect(f.of('open').map((c) => c.chatId), 'one read, of the Recruitment chat').toEqual([idOf(list, T.rec)]);
    await ask(p, 'And now?', /Recruitment answer to: And now\?/);
    expect(f.of('recruitment').map((c) => c.body.chatId)).toEqual([idOf(list, T.rec)]);
  });

  test('AC-8 The panel\'s first opening on /hr opens the newest onboarding chat', async ({ ask: fake, page, signIn, cognito, modules, hire }) => {
    const f = fake!;
    const list = NEWER_REC();
    f.seed(R1.email, list);
    await signedIn(page, { page, signIn, cognito, modules, hire }, R1);
    const p = await openPanel(page);
    await expect(said(log(p), `Answer to: ${T.onb}`)).toBeVisible();
    await quiet(page);
    expect(f.of('open').map((c) => c.chatId), 'one read, of the onboarding chat').toEqual([idOf(list, T.onb)]);
  });

  test('AC-8 With only onboarding chats, the panel on a Recruitment page stays a new chat with the Recruitment starters and reads no chat', async ({ ask: fake, page, signIn, cognito, modules, hire }) => {
    const f = fake!;
    f.seed(R1.email, ONB_ONLY());
    await signedIn(page, { page, signIn, cognito, modules, hire }, R1);
    await load(page, '/hire/candidates');
    const p = await openPanel(page);
    await expect.poll(() => f.of('list').length, { message: 'the list was read' }).toBeGreaterThan(0);
    await quiet(page);
    await expectNewChat(p, W.starters);
    expect(f.of('open'), 'no chat read').toEqual([]);
  });

  test('AC-8 The full page loaded from its address opens the newest chat of any assistant: the onboarding one when it is newer; the Recruitment one when it is newer, and asks the Recruitment route with its id', async ({ ask: fake, page, signIn, cognito, modules, hire }) => {
    const f = fake!;
    f.seed(R1.email, NEWER_ONB());
    await signedIn(page, { page, signIn, cognito, modules, hire }, R1);
    await load(page, FULL_PAGE);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(T.onb);
    const recFirst = NEWER_REC();
    f.seed(R1.email, recFirst);
    await load(page, '/hire/candidates');
    await load(page, FULL_PAGE);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(T.rec);
    await expect(said(log(page), `Answer to: ${T.rec}`)).toBeVisible();
    await ask(page, 'More on this?', /Recruitment answer to: More on this\?/);
    expect(f.of('recruitment').map((c) => c.body.chatId)).toEqual([idOf(recFirst, T.rec)]);
    expect(f.of('onboarding')).toEqual([]);
  });
});

// ================================================================ AC-9 One list (rule 10)
test.describe('AC-9 One list', () => {
  test('AC-9 The full page lists both kinds together, newest first in today\'s groups, with no added word or icon; Delete chat and Delete all call today\'s routes for either kind', async ({ ask: fake, page, signIn, cognito, modules, hire }) => {
    const f = fake!;
    const list = [
      chat(41, T.rec, sast('2026-11-19', '09:30'), { assistant: 'recruitment' }),
      chat(42, T.onb, sast('2026-11-19', '08:00')),
      chat(43, T.rec2, sast('2026-11-18', '10:00'), { assistant: 'recruitment' }),
      chat(44, T.onb2, sast('2026-11-15', '10:00')),
    ];
    f.seed(R1.email, list);
    await signedIn(page, { page, signIn, cognito, modules, hire }, R1);
    await load(page, FULL_PAGE);
    await ensureList(page);
    const nav = chatNav(page);
    for (const [name, titles] of [['Today', [T.rec, T.onb]], ['Yesterday', [T.rec2]], ['Previous 7 days', [T.onb2]]] as const) {
      const g = nav.getByRole('list', { name, exact: true });
      const rows = g.getByRole('link').or(g.getByRole('button'));
      expect((await rows.allInnerTexts()).map(norm), `${name}, newest first`).toEqual([...titles]);
    }
    const look = async (title: string) => entry(page, title).evaluate((el) => ({ text: (el as HTMLElement).innerText.replace(/\s+/g, ' ').trim(), svgs: el.querySelectorAll('svg').length, tag: el.tagName, cls: el.className }));
    const marked = await look(T.rec), plain = await look(T.onb);
    expect(marked.text, 'only the title').toBe(T.rec);
    expect({ ...marked, text: '' }, 'a Recruitment row looks like an onboarding row').toEqual({ ...plain, text: '' });
    const navText = norm(await nav.innerText());
    for (const w of ['Recruitment', 'Onboarding', 'Hire']) expect(navText, `no "${w}" in the list`).not.toContain(w);

    // Delete chat, a Recruitment chat and an onboarding chat.
    for (const title of [T.rec, T.onb]) {
      await ensureList(page);
      await entry(page, title).click();
      await closeList(page);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
      await page.getByRole('button', { name: W.deleteChat, exact: true }).first().click();
      const d = page.getByRole('dialog', { name: 'Delete this chat?', exact: true }).or(page.getByRole('alertdialog', { name: 'Delete this chat?', exact: true }));
      await d.getByRole('button', { name: W.deleteChat, exact: true }).click();
      await expect(d).toHaveCount(0);
      await expect.poll(() => f.of('delete-one').map((c) => c.chatId)).toContain(idOf(list, title));
    }
    await ensureList(page);
    await page.getByRole('button', { name: W.deleteAll, exact: true }).first().click();
    const all = page.getByRole('dialog', { name: 'Delete all your chats?', exact: true }).or(page.getByRole('alertdialog', { name: 'Delete all your chats?', exact: true }));
    await all.getByRole('button', { name: W.deleteAll, exact: true }).click();
    await expect.poll(() => f.of('delete-all').length).toBe(1);
    expect(f.stored(R1.email)).toEqual([]);
  });
});

// ================================================================ AC-10 Not a Recruiter on a Recruitment page (rule 7)
test.describe('AC-10 Not a Recruiter on a Recruitment page', () => {
  for (const [label, who] of [['HR with only the Approve offers tick', H1], ['the Approve offers tick only (not HR)', P1]] as const) {
    test(`AC-10 ${label} on /hire/offers: no Ask Batsi button, no panel, no Ask Batsi call`, async ({ ask: fake, page, signIn, cognito, modules, hire }) => {
      const f = fake!;
      await signedIn(page, { page, signIn, cognito, modules, hire }, who);
      await load(page, '/hire/offers');
      await expect(page.locator('main h1').first()).toBeVisible();
      await quiet(page);
      await expect(askButton(page), 'no Ask Batsi button').toHaveCount(0);
      await expect(panel(page), 'no panel').toHaveCount(0);
      await expect(page.locator('pp-agent-panel'), 'no panel in the page').toHaveCount(0);
      expect(f.chatCalls(), 'no chat route, no /v1/chats').toEqual([]);
    });
  }

  test('AC-10 HR with only the Approve offers tick has the button on /hr as today; with the panel open there, moving to /hire/offers leaves no panel', async ({ ask: fake, page, signIn, cognito, modules, hire }) => {
    await signedIn(page, { page, signIn, cognito, modules, hire }, H1);
    await expect(askButton(page)).toBeVisible();
    await openPanel(page);
    await goTo(page, '/hire/offers');
    await expect(page.locator('main h1').first()).toBeVisible();
    await expect(panel(page)).toHaveCount(0);
    await expect(askButton(page)).toHaveCount(0);
    expect(fake!.asks()).toEqual([]);
  });
});

// ================================================================ AC-11 Refusals (rules 5, 8)
test.describe('AC-11 Refusals', () => {
  test('AC-11 The Recruitment route\'s 403, 429 and 500 show today\'s lines; Try again asks the same route again', async ({ ask: fake, page, signIn, cognito, modules, hire }) => {
    const f = fake!;
    await signedIn(page, { page, signIn, cognito, modules, hire }, R1);
    await load(page, '/hire/candidates');
    let p = await openPanel(page);
    f.script('recruitment', 'limit');
    await ask(p, 'Too many?');
    await expect(said(p, W.limit(2))).toBeVisible();
    await p.getByRole('button', { name: W.newChat, exact: true }).click();
    f.script('recruitment', 'failed');
    await ask(p, 'Broken?');
    await expect(said(log(p), W.error)).toBeVisible();
    await log(p).getByRole('button', { name: W.retry, exact: true }).click();
    await expect(log(p).getByText('Recruitment answer to: Broken?')).toBeVisible();
    expect(f.of('recruitment').map((c) => c.body.message)).toEqual(['Too many?', 'Broken?', 'Broken?']);
    await p.getByRole('button', { name: W.newChat, exact: true }).click();
    f.script('recruitment', 'forbidden');
    await ask(p, 'Am I allowed?');
    await expect(said(p, W.notOn)).toBeVisible();
    await expect(said(p, W.notOnNext)).toBeVisible();
    await expect(composer(p), 'the box is off').toBeDisabled();
    expect(f.of('recruitment').length).toBe(4);
    expect(f.of('onboarding')).toEqual([]);
    void p;
  });

  test('AC-11 With Ask Batsi off, the button still shows on /hire pages and the panel shows the not-switched-on lines with the box off', async ({ ask: fake, page, signIn, cognito, modules, hire }) => {
    const f = fake!;
    f.on = false;
    await signedIn(page, { page, signIn, cognito, modules, hire }, R1);
    await load(page, '/hire/roles');
    await expect(askButton(page)).toBeVisible();
    const p = await openPanel(page);
    await expect(said(p, W.notOn)).toBeVisible();
    await expect(said(p, W.notOnNext)).toBeVisible();
    await expect(composer(p)).toBeDisabled();
  });
});

// ================================================================ AC-12 Nothing on page load (rule 12)
test.describe('AC-12 Nothing on page load', () => {
  test('AC-12 Loading each Recruitment page sends no request to either chat route or /v1/chats until Ask Batsi is opened', async ({ ask: fake, page, signIn, cognito, modules, hire }) => {
    test.setTimeout(120_000);
    const f = fake!;
    await signedIn(page, { page, signIn, cognito, modules, hire }, R1);
    for (const path of REC_PAGES) {
      await load(page, path);
      await quiet(page);
      expect(f.chatCalls().map((c) => `${c.method} ${c.path}`), `${path}: nothing asked on load`).toEqual([]);
    }
    await openPanel(page);
    await expect.poll(() => f.of('list').length, { message: 'opening Ask Batsi reads the list (the fake sees the calls)' }).toBeGreaterThan(0);
  });
});

// ================================================================ AC-13 Sign-out (rule 11)
test.describe('AC-13 Sign-out', () => {
  test('AC-13 After a Recruiter signs out from a Recruitment page with a Recruitment chat open, the next Recruiter gets a new chat with the Recruitment starters and a first question with no chat id', async ({ ask: fake, page, signIn, cognito, modules, hire }) => {
    const f = fake!;
    await signedIn(page, { page, signIn, cognito, modules, hire }, R1);
    await load(page, '/hire/candidates');
    const p = await openPanel(page);
    await ask(p, 'Mine only', /Recruitment answer to: Mine only/);
    await page.keyboard.press('Escape');
    await avatarButton(page).click();
    await page.getByRole('menuitem', { name: 'Sign out', exact: true }).click();
    await expect(page).toHaveURL(/\/sign-in/);
    // The second Recruiter signs in on the same page, in the same visit (no reload: a reload would forget everything anyway).
    if (cognito.subOf(R2.email) === undefined) cognito.addAccount(R2);
    modules.assign(R2.email, R2.company);
    hire.assign(R2);
    await signIn.signInAs(R2);
    await expect(page).toHaveURL(/\/hr$/);
    await goTo(page, '/hire/candidates');
    const p2 = await openPanel(page);
    await expect.poll(() => f.of('list').filter((c) => c.email === R2.email.toLowerCase()).length).toBeGreaterThan(0);
    await quiet(page);
    await expect(said(p2, 'Mine only')).toHaveCount(0);
    await expectNewChat(p2, W.starters);
    await ask(p2, 'Theirs', /Recruitment answer to: Theirs/);
    const last = f.of('recruitment').at(-1)!;
    expect(last.email).toBe(R2.email.toLowerCase());
    expect(last.body.chatId, 'no chat id').toBeUndefined();
  });
});

// ================================================================ AC-14 Phone (rule 15)
test.describe('AC-14 Phone', () => {
  test('AC-14 At 390 on /hire/candidates: the heading, New chat, the three starters and the question box are on screen and clear of the top bar; after a four-column table, no sideways scroll', async ({ ask: fake, page, signIn, cognito, modules, hire }) => {
    phoneOnly('the criterion is the 390 wide screen');
    const f = fake!;
    f.reply = () => ({ message: ANSWER, blocks: BLOCKS });
    await signedIn(page, { page, signIn, cognito, modules, hire }, R1);
    await load(page, '/hire/candidates');
    const p = await openPanel(page);
    await inView(p.getByRole('heading', { name: 'Ask Batsi', exact: true }).first(), 'the heading "Ask Batsi"'); // NH-387 moved the panel title to "Ask Batsi" (W-1)
    await inView(p.getByRole('button', { name: W.newChat, exact: true }), 'New chat');
    for (const s of W.starters) await inView(starter(p, s), `"${s}"`);
    await inView(composer(p), 'the question box');
    await ask(p, 'Who is waiting?', ANSWER);
    await expect(log(p).locator('table')).toHaveCount(1);
    const over = await page.evaluate(() => ({ page: document.documentElement.scrollWidth - document.documentElement.clientWidth }));
    expect(over.page, 'the page does not scroll sideways').toBeLessThanOrEqual(1);
    await inView(composer(p), 'the question box after the answer');
  });
});

// ================================================================ AC-15 Words and hosts (rules 13, 14)
test.describe('AC-15 Words and hosts', () => {
  test('AC-15 The three starters read character for character on a Recruitment page; "Which candidates are at risk?" shows nowhere in the panel or the full page', async ({ ask: fake, page, signIn, cognito, modules, hire }) => {
    await signedIn(page, { page, signIn, cognito, modules, hire }, R1);
    await load(page, '/hire/pipeline');
    const p = await openPanel(page);
    expect(await starterRows(p).evaluateAll((els) => els.map((e) => (e.textContent ?? '').trim()))).toEqual([...W.starters]);
    await expect(said(page, W.risk)).toHaveCount(0);
    for (const path of ['/hr', PERSON_PATH]) {
      await load(page, path);
      await openPanel(page);
      await expect(said(page, W.risk)).toHaveCount(0);
      expect(await page.locator('body').innerText(), `${path}: nowhere`).not.toContain(W.risk);
    }
    await load(page, FULL_PAGE);
    await expect(starterList(page)).toBeVisible();
    expect(await page.locator('body').innerText(), 'the full page: nowhere').not.toContain(W.risk);
    expect(fake!.asks()).toEqual([]);
  });
});
