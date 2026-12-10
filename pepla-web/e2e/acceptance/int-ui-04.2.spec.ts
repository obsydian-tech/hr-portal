import type { Locator, Page } from '@playwright/test';
import { ON_DEV, test as base, expect } from './support/fixtures';
import { GuestFake, Watch, type GuestAnswer, type Scripted } from './support/rec-ui-03/guest-fake';

/**
 * INT-UI-04.2 · Guest page: a late answer to sent feedback never shows under a newer link (Jira NH-322, epic NH-223, parent
 * INT-UI-04 NH-273, sibling INT-UI-04.1 NH-318). Spec: specs/interview-journey/cards/INT-UI-04.2.md. Test notes: cards/int-ui-04.2.md.
 *
 * The gap: `send()` in `features/score/score.page.ts` never checks that the link it sent feedback for is still the current one,
 * and `takeToken()` does not reset `sending`. A guest who presses Submit on link A and then opens link B in the same tab sees A's
 * answer drawn on B ("Thank you", W-9b or the save-failed line), and B's Submit stays disabled until A's answer comes back.
 *
 * "A is sent": link A opens with a fresh page load, is filled, Submit is pressed, and A's POST is held. "Open link B" is the
 * locked `switchTo()` way: change the address part after `#` in the same tab, no page load, then wait for B's title and sliders.
 * Three kinds of hold:
 *  - the locked fake's own `hold()` (holds every POST at the network; the fake has recorded the POST and holds its answer);
 *  - `holdPost()` (holds only one link's first POST, in a page route in front of the fake, then hands it on to the fake);
 *  - `holdPostBody()` (the POST is answered at once, but the page's first reading of that answer's body is held in the page, so
 *    the headers are in and a check right after `fetch` has already passed).
 * "For the next 2 seconds" is `watchNever()`: a MutationObserver over the whole document that records every forbidden thing it
 * ever sees, started once B's title and sliders show, read at the end.
 *
 * It reuses the locked guest fake (`support/rec-ui-03/guest-fake.ts`) without changing it. Small helpers are copied from the
 * locked `int-ui-04.spec.ts` and `int-ui-04.1.spec.ts`, not imported from a spec file.
 *
 * Expected red before the build (develop a578721): AC-1, AC-2, AC-3, AC-4, AC-5, AC-7. Expected green before the build (guards):
 * AC-6. AC-8 is the run of the locked suites listed in the test notes. Nothing runs on pepla-dev (spec D-4).
 *
 * Every test runs at 1280 and 390 wide, except AC-7, which runs at 390 only (it is the phone criterion). No test calls Bedrock
 * or any paid AI.
 */

// ---------------------------------------------------------------- words (all approved and already on the page; none new)

const W = {
  title: (first: string, last: string) => `Interview feedback for ${first} ${last}`,
  submit: 'Submit feedback',
  // child lock int-ui-04.2.1 (NH-360): Iggie's guest line, 9 Dec 2026. A guest's feedback is saved without a name.
  thanks: 'Thank you. Your feedback is saved with the time.',
  /** W-9b. */
  notStarted: 'You can give feedback once the interview has started.',
  saveFailed: 'Your change could not be saved. Try again.',
};

// ---------------------------------------------------------------- the links

const tok = (tag: string) => `${tag}${'x'.repeat(Math.max(0, 32 - tag.length))}`.replace(/[^A-Za-z0-9_-]/g, '_');
const T = {
  a: tok('sentLinkAIntUi042Qw4'),
  b: tok('newerLinkBIntUi042Hn8'),
};

/** Link A: a form answer (no `open`). Johannesburg: 5 Nov 2026 14:00. */
const FORM: GuestAnswer = {
  candidate_first: 'Lerato',
  candidate_last: 'Mokoena',
  role_title: 'Warehouse supervisor',
  interview_type: 'CULTURE_FIT',
  interview_at: '2026-11-05T12:00:00.000Z',
  criteria: [{ key: 'teamwork', label: 'Teamwork' }, { key: 'reliability', label: 'Reliability' }],
  expires_at: '2026-11-12T12:00:00.000Z',
};
const FORM_LINE = 'Warehouse supervisor · Culture fit interview on 5 Nov 2026';
/** Everything of link A a guest could see. */
const A_BITS = ['Lerato', 'Mokoena', 'Warehouse supervisor', 'Culture fit', '5 Nov 2026', '12 Nov 2026', 'Teamwork', 'Reliability'];
/** A's words looked for in the markup too (so in no accessible name either). */
const A_MARKUP = ['Lerato', 'Mokoena', 'Warehouse supervisor', 'Teamwork', 'Reliability'];

/** Link B: another candidate, role and criteria (no `open`, the form). */
const FORM_B: GuestAnswer = {
  candidate_first: 'Thabo',
  candidate_last: 'Nkosi',
  role_title: 'Dispatch clerk',
  interview_type: 'PHONE_SCREEN',
  interview_at: '2026-11-06T07:00:00.000Z',
  criteria: [{ key: 'accuracy', label: 'Accuracy' }, { key: 'pace', label: 'Pace' }, { key: 'courtesy', label: 'Courtesy' }],
  expires_at: '2026-11-13T07:00:00.000Z',
};
const FORM_B_LINE = 'Dispatch clerk · Phone screen interview on 6 Nov 2026';
const B_TITLE = W.title('Thabo', 'Nkosi');

const NOT_STARTED: Scripted = { status: 409, body: { error: 'Conflict', code: 'NOT_STARTED' } };

// ---------------------------------------------------------------- fixtures

type Fixtures = { guest: GuestFake; watch: Watch; appOrigin: string };
const test = base.extend<Fixtures>({
  appOrigin: async ({ baseURL }, use) => { await use(new URL(baseURL!).origin); },
  guest: async ({ context, appOrigin }, use) => {
    const fake = new GuestFake(appOrigin);
    await fake.install(context);
    await use(fake);
    expect(fake.contractErrors, 'every checked answer the fake gave matches api/openapi.yaml').toEqual([]);
    expect(fake.strayHosts, 'no scoring call went to a host other than the TalentFlow API').toEqual([]);
  },
  watch: [async ({ page }, use) => {
    const w = new Watch();
    w.track(page);
    await use(w);
    expect(w.pageErrors, 'no uncaught error in the page').toEqual([]);
  }, { auto: true }],
});

const phone = () => test.info().project.name === 'phone-390';
test.beforeEach(() => test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the fake API (spec D-4).'));

const linkFor = (token: string) => `/score#token=${encodeURIComponent(token)}`;
const pathOf = (token: string) => `/v1/scoring-links/${encodeURIComponent(token)}`;
const heading = (page: Page) => page.getByRole('heading', { level: 1 });
const submit = (page: Page) => page.getByRole('button', { name: W.submit, exact: true });
const sliders = (page: Page) => page.getByRole('slider');
const radios = (page: Page) => page.getByRole('radio');
const notes = (page: Page) => page.getByRole('textbox', { name: /^Notes/ });
const thanks = (page: Page) => page.getByText(W.thanks, { exact: true });
const DECISIONS = ['Strong no', 'No', 'Yes', 'Strong yes'];

/** Opens a second link in the same tab without a page load, the way a guest pastes another emailed link (copied from int-ui-04). */
async function switchTo(page: Page, token: string): Promise<void> {
  await page.evaluate((t) => { location.hash = `token=${t}`; }, encodeURIComponent(token));
}

/** "Fill X": every slider set, a Decision picked, notes empty, so X's Submit is ready. */
async function fill(page: Page, answer: GuestAnswer, decision = 'Yes'): Promise<void> {
  for (const [i, c] of answer.criteria.entries()) await page.getByRole('slider', { name: c.label, exact: true }).fill(String((i % 5) + 2));
  await radios(page).nth(DECISIONS.indexOf(decision)).check({ force: true });
  await expect(submit(page), 'Submit feedback is ready').toBeEnabled();
}

/** Opens link A the way a guest does (a fresh page load), fills it and presses Submit. */
async function openFillAndSubmitA(page: Page): Promise<void> {
  await page.goto('about:blank');
  await page.goto(linkFor(T.a));
  await expect(heading(page)).toHaveText(W.title('Lerato', 'Mokoena'));
  await fill(page, FORM, 'No');
  await submit(page).click();
}

/** "Open link B": switch in the same tab and wait until B's title and sliders show. */
async function openB(page: Page): Promise<void> {
  await switchTo(page, T.b);
  await expect(heading(page), 'B\'s title').toHaveText(B_TITLE);
  await expect(sliders(page), 'B\'s sliders').toHaveCount(FORM_B.criteria.length);
}

type Hold = { arrived: Promise<void>; release: () => void; seen: () => number };

/**
 * Holds only the first POST of one link until `release()`. It sits on the page in front of the locked fake (Playwright runs the
 * page's route first) and then hands the call on to the fake (`fallback`), so the fake still answers and records it. Every
 * other call (its GET, any later POST, other links) goes straight to the fake.
 */
async function holdPost(page: Page, token: string): Promise<Hold> {
  let release!: () => void;
  const gate = new Promise<void>((go) => { release = go; });
  let arrive!: () => void;
  const arrived = new Promise<void>((go) => { arrive = go; });
  let held = 0;
  await page.route((url) => url.pathname === pathOf(token), async (route) => {
    if (route.request().method() !== 'POST' || held) return route.fallback();
    held++;
    arrive();
    await gate;
    await route.fallback();
  });
  return { arrived, release, seen: () => held };
}

type LateBody = { asked: () => Promise<number>; read: () => Promise<number>; release: () => Promise<void> };

/**
 * "A's answer is late" for a POST (spec AC-2 b). Before any page script runs, `window.fetch` is wrapped to mark the response of a
 * POST to one link's path, and every way a page can read a response body (`json`, `text`, `arrayBuffer`, `blob`, `formData`) is
 * wrapped too. The first body read of a marked response notes that it was asked for (so the headers are in and the page holds
 * the response) and waits until `release()`. The GET of the same path, every other read and every other call go through
 * untouched. The network call is not held, so the locked fake answers and records the POST as usual.
 */
async function holdPostBody(page: Page, token: string): Promise<LateBody> {
  await page.addInitScript((path) => {
    type State = { asked: number; read: number; go: () => void };
    const w = window as unknown as { __intUi042Hold: State };
    let go!: () => void;
    const gate = new Promise<void>((r) => { go = r; });
    w.__intUi042Hold = { asked: 0, read: 0, go: () => go() };
    const marked = new WeakSet<Response>();
    const pathOfUrl = (u: string) => { try { return new URL(u, location.href).pathname; } catch { return ''; } };
    const fetch0 = window.fetch;
    window.fetch = function (input: RequestInfo | URL, init?: RequestInit) {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
      const p = fetch0.call(window, input, init);
      if (method !== 'POST' || pathOfUrl(url) !== path) return p;
      return p.then((r) => { marked.add(r); return r; });
    } as typeof window.fetch;
    let held = false;
    const proto = Response.prototype as unknown as Record<string, (this: Response) => Promise<unknown>>;
    for (const name of ['json', 'text', 'arrayBuffer', 'blob', 'formData']) {
      const orig = proto[name]!;
      proto[name] = function (this: Response) {
        if (held || !marked.has(this)) return orig.call(this);
        held = true;
        w.__intUi042Hold.asked++;
        return gate.then(() => { w.__intUi042Hold.read++; return orig.call(this); });
      };
    }
  }, pathOf(token));
  const get = (k: 'asked' | 'read') => page.evaluate((key) => (window as unknown as { __intUi042Hold?: Record<string, number> }).__intUi042Hold?.[key] ?? -1, k);
  return {
    asked: () => get('asked'),
    read: () => get('read'),
    release: () => page.evaluate(() => { (window as unknown as { __intUi042Hold: { go: () => void } }).__intUi042Hold.go(); }),
  };
}

/** What the page watcher looks for, from the moment it starts until it is read. */
type Never = {
  texts?: string[];
  html?: string[];
  /** B's form must stay: note any moment without B's title, B's line, B's sliders or Submit feedback. */
  keepForm?: { title: string; line: string; sliders: number };
  /** Note any moment at which Submit feedback is enabled. */
  submitEnabled?: boolean;
};

/**
 * Watches the page the whole time (a MutationObserver on the whole document, plus one look when it starts), not one look at the
 * end, and records every forbidden thing it ever saw. Read the list with `seen()` (copied from int-ui-04.1, with two more looks).
 */
async function watchNever(page: Page, never: Never): Promise<{ seen: () => Promise<string[]> }> {
  await page.evaluate((n) => {
    const w = window as unknown as { __intUi042Seen: string[]; __intUi042Obs?: MutationObserver };
    w.__intUi042Seen = [];
    const note = (s: string) => { if (!w.__intUi042Seen.includes(s)) w.__intUi042Seen.push(s); };
    const look = () => {
      const body = document.body;
      if (!body) return;
      const text = body.innerText;
      const html = body.innerHTML;
      for (const t of n.texts ?? []) if (text.includes(t)) note(`text "${t}"`);
      for (const h of n.html ?? []) if (html.includes(h)) note(`markup "${h}"`);
      const buttons = [...body.querySelectorAll('button')].filter((b) => (b.textContent ?? '').trim() === 'Submit feedback');
      if (n.keepForm) {
        const h1 = body.querySelector('h1');
        if (!h1 || (h1.textContent ?? '').trim() !== n.keepForm.title) note('B\'s title gone');
        if (!text.includes(n.keepForm.line)) note('B\'s line gone');
        if (body.querySelectorAll('input[type="range"], [role="slider"]').length !== n.keepForm.sliders) note('B\'s sliders gone');
        if (buttons.length !== 1) note('B\'s Submit feedback gone');
      }
      if (n.submitEnabled && buttons.some((b) => !(b as HTMLButtonElement).disabled)) note('Submit feedback enabled');
    };
    w.__intUi042Obs?.disconnect();
    const obs = new MutationObserver(look);
    obs.observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true });
    w.__intUi042Obs = obs;
    look();
  }, never);
  return {
    seen: () => page.evaluate(() => {
      const w = window as unknown as { __intUi042Seen: string[]; __intUi042Obs?: MutationObserver };
      w.__intUi042Obs?.takeRecords();
      return [...w.__intUi042Seen];
    }),
  };
}

/** Nothing of an answer anywhere on the page: not in the visible text, not in the markup (accessible names included). */
async function expectNothingOf(page: Page, bits: string[], where: string): Promise<void> {
  const text = await page.locator('body').innerText();
  const html = await page.evaluate(() => document.body.innerHTML);
  for (const b of bits) {
    expect(text, `${where}: no "${b}" on the page`).not.toContain(b);
    expect(html, `${where}: no "${b}" in the markup`).not.toContain(b);
  }
}

/** B's form shows: B's title, line, sliders and one Submit feedback, and no W-9b, save-failed line or Thank you. */
async function expectBForm(page: Page, where: string): Promise<void> {
  await expect(heading(page), `${where}: B's title`).toHaveText(B_TITLE);
  await expect(page.getByText(FORM_B_LINE, { exact: true }), `${where}: B's line`).toBeVisible();
  await expect(sliders(page), `${where}: B's sliders`).toHaveCount(FORM_B.criteria.length);
  await expect(submit(page), `${where}: B's Submit feedback`).toHaveCount(1);
  await expect(page.getByText(W.notStarted, { exact: true }), `${where}: no W-9b`).toHaveCount(0);
  await expect(page.getByText(W.saveFailed, { exact: true }), `${where}: no save-failed line`).toHaveCount(0);
  await expect(thanks(page), `${where}: no Thank you`).toHaveCount(0);
  await expectNothingOf(page, A_BITS, where);
}

/** B's own "Thank you" under B's title, nothing of A. */
async function expectBThanks(page: Page, where: string): Promise<void> {
  await expect(thanks(page), `${where}: B's Thank you`).toBeVisible();
  await expect(heading(page), `${where}: under B's title`).toHaveText(B_TITLE);
  await expect(page.getByText(FORM_B_LINE, { exact: true }), `${where}: B's line`).toBeVisible();
  await expectNothingOf(page, A_BITS, where);
}

/** B's POST carries B's criteria keys, each 1 to 5, and a Decision. */
function expectBBody(body: any): void {
  expect(Object.keys(body?.scores ?? {}).sort(), 'B\'s POST carries B\'s criteria keys').toEqual(FORM_B.criteria.map((c) => c.key).sort());
  expect(typeof body?.rating, 'B\'s POST carries a Decision').toBe('string');
}

/** Visible, inside the screen, not covered, not cut off by its own box or a box around it (copied from int-ui-04's expectWhole). */
async function expectWhole(page: Page, el: Locator, what: string): Promise<void> {
  const width = page.viewportSize()!.width;
  await el.scrollIntoViewIfNeeded();
  await expect(el, `${what}: visible`).toBeVisible();
  await expect(el, `${what}: on the screen`).toBeInViewport({ ratio: 0.99 });
  const box = (await el.boundingBox())!;
  expect(box.x, `${what}: starts inside the screen`).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width, `${what}: ends inside the screen`).toBeLessThanOrEqual(width + 0.5);
  const check = await el.evaluate((node) => {
    const all = document.createElement('style');
    all.textContent = '* { pointer-events: auto !important; }';
    document.head.appendChild(all);
    try {
      const r = node.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + Math.min(r.height / 2, 8));
      const covered = !(hit && (node.contains(hit) || hit.contains(node)));
      const own = getComputedStyle(node);
      const clamp = (own as CSSStyleDeclaration & { webkitLineClamp?: string }).webkitLineClamp;
      const ownCut = (own.overflowX !== 'visible' && node.scrollWidth > node.clientWidth + 1) || (own.overflowY !== 'visible' && node.scrollHeight > node.clientHeight + 1)
        || (own.textOverflow === 'ellipsis' && node.scrollWidth > node.clientWidth + 1) || (!!clamp && clamp !== 'none' && clamp !== '0');
      const cutBy: string[] = [];
      for (let a = node.parentElement; a && a !== document.documentElement; a = a.parentElement) {
        const cs = getComputedStyle(a);
        if (cs.overflowX === 'visible' && cs.overflowY === 'visible' && cs.clipPath === 'none') continue;
        const ar = a.getBoundingClientRect();
        if (r.left < ar.left - 0.5 || r.right > ar.right + 0.5 || r.top < ar.top - 0.5 || r.bottom > ar.bottom + 0.5) cutBy.push(a.className || a.tagName);
      }
      return { covered, ownCut, cutBy, hidden: getComputedStyle(node).visibility !== 'visible' || Number(getComputedStyle(node).opacity) < 0.99 };
    } finally { all.remove(); }
  });
  expect(check.covered, `${what}: nothing covers it`).toBe(false);
  expect(check.ownCut, `${what}: its text is not cut off inside its own box`).toBe(false);
  expect(check.cutBy, `${what}: no box around it cuts it off`).toEqual([]);
  expect(check.hidden, `${what}: not hidden or faded out`).toBe(false);
}

async function expectNoSidewaysScroll(page: Page): Promise<void> {
  const width = page.viewportSize()!.width;
  const wide = await page.evaluate((w) => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth,
    ...[...document.querySelectorAll('body *')].filter((e) => /(auto|scroll)/.test(getComputedStyle(e).overflowX)).map((e) => e.scrollWidth - e.clientWidth + Math.min(e.clientWidth, w))), width);
  expect(wide, 'no sideways scroll').toBeLessThanOrEqual(width);
}

const ON_B_FORM = (): Never => ({
  texts: [W.thanks, W.notStarted, W.saveFailed, ...A_BITS],
  html: A_MARKUP,
  keepForm: { title: B_TITLE, line: FORM_B_LINE, sliders: FORM_B.criteria.length },
});

// ---------------------------------------------------------------- the scenarios (AC-1 to AC-4, run again at 390 by AC-7)

/**
 * A is sent with A's whole POST held by the locked fake, A answers `answerA`, B is opened, A's POST goes. For 2 seconds after A's
 * answer arrived, and at the end, B's form shows with nothing of A's answer and nothing of A.
 */
async function lateWholeAnswerOnB(page: Page, guest: GuestFake, answerA: Scripted | null): Promise<void> {
  guest.add(T.a, FORM);
  guest.add(T.b, FORM_B);
  if (answerA) guest.nextPost(answerA);
  guest.hold();
  await openFillAndSubmitA(page);
  await expect.poll(() => guest.posts().map((p) => p.token), 'A is sent: the fake recorded A\'s POST and holds it').toEqual([T.a]);
  expect(guest.posts()[0]!.status, 'A\'s POST is not answered yet').toBe(0);
  await openB(page);
  const watcher = await watchNever(page, ON_B_FORM());
  guest.release();
  await expect.poll(() => guest.posts()[0]!.status, 'A\'s POST was answered').not.toBe(0);
  await page.waitForTimeout(2_000);
  expect(await watcher.seen(), 'from B opened, for 2 seconds after A\'s answer came back: B\'s form all the time, nothing of A\'s answer and nothing of A, at any moment').toEqual([]);
  await expectBForm(page, 'at the end');
}

/** AC-1: A's late 200, then B sends its own feedback. Ends with B's Thank you. */
async function lateSavedThenBSends(page: Page, guest: GuestFake): Promise<void> {
  await lateWholeAnswerOnB(page, guest, null);
  expect(guest.posts()[0]!.status, 'A\'s POST was answered 200').toBe(200);
  await fill(page, FORM_B);
  await submit(page).click();
  await expect.poll(() => guest.posts().length, 'exactly one new POST').toBe(2);
  const bPost = guest.posts()[1]!;
  expect(bPost.token, 'the new POST goes with B\'s token').toBe(T.b);
  expectBBody(bPost.body);
  await expectBThanks(page, 'after B\'s own send');
  await page.waitForTimeout(500);
  expect(guest.posts().map((p) => p.token), 'in all exactly two POSTs, A\'s then B\'s, and no POST to any other token').toEqual([T.a, T.b]);
}

/** AC-2 (b): A's 409 NOT_STARTED is answered at once, but the page's reading of its body is held; B is opened; the body goes. */
async function lateNotStartedBodyOnB(page: Page, guest: GuestFake): Promise<void> {
  guest.add(T.a, FORM);
  guest.add(T.b, FORM_B);
  guest.nextPost(NOT_STARTED);
  const late = await holdPostBody(page, T.a);
  await openFillAndSubmitA(page);
  await expect.poll(() => guest.posts().map((p) => `${p.token} ${p.status}`), 'A\'s POST was answered 409').toEqual([`${T.a} 409`]);
  await expect.poll(late.asked, 'the page holds A\'s answer and asked for its body (the check after fetch has passed)').toBe(1);
  expect(await late.read(), 'A\'s body has not been read yet').toBe(0);
  await openB(page);
  const watcher = await watchNever(page, ON_B_FORM());
  await late.release();
  await expect.poll(late.read, 'A\'s body was read after the release').toBe(1);
  await page.waitForTimeout(2_000);
  expect(await watcher.seen(), 'from B opened, for 2 seconds after A\'s body was read: no W-9b, no save-failed line, B\'s form all the time, nothing of A, at any moment').toEqual([]);
  await expectBForm(page, 'at the end');
  expect(guest.posts().map((p) => p.token), 'only A\'s one POST').toEqual([T.a]);
}

/** AC-4: only A's POST is held; B is filled and sent while A is still held; then A's 200 comes back. Ends with B's Thank you. */
async function bSendsWhileAHeld(page: Page, guest: GuestFake): Promise<void> {
  guest.add(T.a, FORM);
  guest.add(T.b, FORM_B);
  const holdA = await holdPost(page, T.a);
  await openFillAndSubmitA(page);
  await holdA.arrived;
  await openB(page);
  const watcher = await watchNever(page, { texts: A_BITS, html: A_MARKUP });
  for (const [i, c] of FORM_B.criteria.entries()) await page.getByRole('slider', { name: c.label, exact: true }).fill(String((i % 5) + 2));
  await radios(page).nth(DECISIONS.indexOf('Yes')).check({ force: true });
  await expect(submit(page), 'while A\'s POST is still held, B\'s Submit feedback is enabled within 2 seconds').toBeEnabled({ timeout: 2_000 });
  await submit(page).click();
  await expect.poll(() => guest.posts().length, 'exactly one new POST reached the fake').toBe(1);
  expect(guest.posts()[0]!.token, 'with B\'s token').toBe(T.b);
  expectBBody(guest.posts()[0]!.body);
  await expectBThanks(page, 'while A\'s POST is still held');
  holdA.release();
  await expect.poll(() => guest.posts().map((p) => `${p.token} ${p.status}`), 'A\'s POST went and was answered 200').toEqual([`${T.b} 200`, `${T.a} 200`]);
  await page.waitForTimeout(2_000);
  expect(await watcher.seen(), 'from B opened until 2 seconds after A\'s answer: nothing of A at any moment').toEqual([]);
  await expectBThanks(page, 'after A\'s late answer');
  expect(guest.posts().length, 'no further POST').toBe(2);
  expect(holdA.seen(), 'A sent one POST').toBe(1);
}

const LATE_FAILURES: Array<[string, Scripted]> = [['(a) 500', { status: 500, body: { message: 'Internal Server Error' } }], ['(b) a dropped connection', 'abort']];

// ================================================================ AC-1
test.describe('AC-1 A late "saved" answer', () => {
  test('AC-1 Link A is sent and held, link B is opened, A\'s POST goes (200): for 2 seconds and at the end B\'s form shows, never "Thank you" and nothing of A; then B\'s own Submit sends exactly one POST with B\'s token and B\'s criteria, and B shows "Thank you"; two POSTs in all', async ({ page, guest }) => {
    await lateSavedThenBSends(page, guest);
  });
});

// ================================================================ AC-2
test.describe('AC-2 A late "not started" answer', () => {
  test('AC-2 (a) A\'s whole POST held, answered 409 NOT_STARTED after B is opened: for 2 seconds and at the end no W-9b, no save-failed line, B\'s form still shows and nothing of A', async ({ page, guest }) => {
    await lateWholeAnswerOnB(page, guest, NOT_STARTED);
    expect(guest.posts().map((p) => `${p.token} ${p.status}`), 'only A\'s one POST, answered 409').toEqual([`${T.a} 409`]);
  });

  test('AC-2 (b) A\'s 409 NOT_STARTED answered at once, the page\'s reading of its body held until after B is opened: for 2 seconds and at the end no W-9b, no save-failed line, B\'s form still shows and nothing of A', async ({ page, guest }) => {
    await lateNotStartedBodyOnB(page, guest);
  });
});

// ================================================================ AC-3
test.describe('AC-3 A late failure', () => {
  for (const [label, answer] of LATE_FAILURES) {
    test(`AC-3 ${label}: A's late failed send never shows the save-failed line or W-9b on link B; for 2 seconds and at the end B's form still shows and nothing of A`, async ({ page, guest }) => {
      await lateWholeAnswerOnB(page, guest, answer);
      expect(guest.posts().map((p) => p.token), 'only A\'s one POST').toEqual([T.a]);
      expect(guest.posts()[0]!.status, 'A\'s POST failed as scripted').toBe(answer === 'abort' ? -1 : 500);
    });
  }
});

// ================================================================ AC-4
test.describe('AC-4 B\'s Submit is not blocked by A\'s send', () => {
  test('AC-4 Only A\'s POST held: B, filled, has Submit feedback enabled within 2 seconds, sends exactly one POST with B\'s token and shows "Thank you"; when A\'s 200 comes back B still shows its own "Thank you", nothing of A, no further POST', async ({ page, guest }) => {
    await bSendsWhileAHeld(page, guest);
  });
});

// ================================================================ AC-5 (guard on the fix)
test.describe('AC-5 B\'s own send still blocks a double send', () => {
  test('AC-5 A\'s and B\'s POSTs held separately, B sent, then A\'s 200 comes back: for 2 seconds B\'s Submit feedback stays disabled, pressing it, Enter in Notes and the form\'s own submit send nothing more, no "Thank you" yet; when B\'s POST goes B shows "Thank you"; two POSTs in all', async ({ page, guest }) => {
    guest.add(T.a, FORM);
    guest.add(T.b, FORM_B);
    const holdA = await holdPost(page, T.a);
    const holdB = await holdPost(page, T.b);
    await openFillAndSubmitA(page);
    await holdA.arrived;
    await openB(page);
    await fill(page, FORM_B);
    await submit(page).click();
    await holdB.arrived;
    await expect(submit(page), 'B\'s send is on its way: Submit feedback disabled').toBeDisabled();
    const watcher = await watchNever(page, { texts: [W.thanks, W.notStarted, W.saveFailed, ...A_BITS], html: A_MARKUP, submitEnabled: true });
    holdA.release();
    await expect.poll(() => guest.posts().map((p) => `${p.token} ${p.status}`), 'A\'s POST went and was answered 200').toEqual([`${T.a} 200`]);
    const until = Date.now() + 2_000;
    await submit(page).click({ force: true, timeout: 1_000 }).catch(() => undefined);
    await notes(page).press('Enter');
    await page.evaluate(() => { document.querySelector('form')?.requestSubmit(); });
    await page.waitForTimeout(Math.max(0, until - Date.now()));
    expect(await watcher.seen(), 'for 2 seconds after A\'s answer, while B\'s POST is held: Submit feedback never enabled, no Thank you, no W-9b, no save-failed line, nothing of A').toEqual([]);
    await expect(submit(page), 'still disabled').toBeDisabled();
    expect(holdB.seen(), 'pressing again sent no further POST for B').toBe(1);
    expect(guest.posts().map((p) => p.token), 'no further POST reached the fake').toEqual([T.a]);
    holdB.release();
    await expect.poll(() => guest.posts().map((p) => `${p.token} ${p.status}`), 'B\'s POST went and was answered 200').toEqual([`${T.a} 200`, `${T.b} 200`]);
    expectBBody(guest.posts()[1]!.body);
    await expectBThanks(page, 'after B\'s own answer');
    await page.waitForTimeout(500);
    expect(guest.posts().length, 'in all exactly two POSTs').toBe(2);
  });
});

// ================================================================ AC-6 (guard, green before the build)
test.describe('AC-6 The current link\'s own late answer still draws', () => {
  async function ownLate(page: Page, guest: GuestFake, answer: Scripted | null): Promise<void> {
    guest.add(T.b, FORM_B);
    if (answer) guest.nextPost(answer);
    guest.hold();
    await page.goto('about:blank');
    await page.goto(linkFor(T.b));
    await expect(heading(page)).toHaveText(B_TITLE);
    await fill(page, FORM_B);
    await submit(page).click();
    await expect.poll(() => guest.posts().length, 'its POST reached the fake and is held').toBe(1);
    await page.waitForTimeout(1_000);
    await expect(submit(page), 'disabled while its POST is held').toBeDisabled();
    guest.release();
  }

  test('AC-6 One link, its POST held for 1 second then answered 200: it shows "Thank you" under its title; one POST', async ({ page, guest }) => {
    await ownLate(page, guest, null);
    await expectBThanks(page, 'its own answer');
    await page.waitForTimeout(300);
    expect(guest.posts().map((p) => `${p.token} ${p.status}`), 'one POST').toEqual([`${T.b} 200`]);
  });

  test('AC-6 One link, its POST held for 1 second then answered 409 NOT_STARTED: it shows W-9b, keeps the form and Submit feedback is enabled again; one POST', async ({ page, guest }) => {
    await ownLate(page, guest, NOT_STARTED);
    await expect(page.getByText(W.notStarted, { exact: true }), 'W-9b').toBeVisible();
    await expect(sliders(page), 'the form is kept').toHaveCount(FORM_B.criteria.length);
    await expect(heading(page)).toHaveText(B_TITLE);
    await expect(submit(page), 'Submit feedback enabled again').toBeEnabled();
    await expect(thanks(page)).toHaveCount(0);
    expect(guest.posts().map((p) => `${p.token} ${p.status}`), 'one POST').toEqual([`${T.b} 409`]);
  });

  test('AC-6 One link, its POST held for 1 second then answered 500: it shows the save-failed line, keeps the form and Submit feedback is enabled again; one POST', async ({ page, guest }) => {
    await ownLate(page, guest, { status: 500, body: { message: 'Internal Server Error' } });
    await expect(page.getByText(W.saveFailed, { exact: true }), 'the save-failed line').toBeVisible();
    await expect(sliders(page), 'the form is kept').toHaveCount(FORM_B.criteria.length);
    await expect(submit(page), 'Submit feedback enabled again').toBeEnabled();
    await expect(page.getByText(W.notStarted, { exact: true })).toHaveCount(0);
    expect(guest.posts().map((p) => `${p.token} ${p.status}`), 'one POST').toEqual([`${T.b} 500`]);
  });

  test('AC-6 One link, its 409 NOT_STARTED answered at once and the page\'s reading of the body held for 1 second: once it goes the page shows W-9b and Submit feedback is enabled again; one POST', async ({ page, guest }) => {
    guest.add(T.b, FORM_B);
    guest.nextPost(NOT_STARTED);
    const late = await holdPostBody(page, T.b);
    await page.goto('about:blank');
    await page.goto(linkFor(T.b));
    await expect(heading(page)).toHaveText(B_TITLE);
    await fill(page, FORM_B);
    await submit(page).click();
    await expect.poll(late.asked, 'the page asked for the body and it is held').toBe(1);
    await page.waitForTimeout(1_000);
    await expect(page.getByText(W.notStarted, { exact: true }), 'nothing drawn while the body is held').toHaveCount(0);
    await late.release();
    await expect.poll(late.read, 'its body was read after the release').toBe(1);
    await expect(page.getByText(W.notStarted, { exact: true }), 'W-9b').toBeVisible();
    await expect(submit(page), 'Submit feedback enabled again').toBeEnabled();
    expect(guest.posts().map((p) => `${p.token} ${p.status}`), 'one POST').toEqual([`${T.b} 409`]);
  });
});

// ================================================================ AC-7 Phone (390 only)
test.describe('AC-7 Phone', () => {
  test.beforeEach(() => test.skip(!phone(), 'At 390 wide (AC-7).'));

  async function phoneEnd(page: Page, last: 'thanks' | 'submit'): Promise<void> {
    await expectWhole(page, heading(page), 'B\'s title');
    if (last === 'thanks') await expectWhole(page, thanks(page), 'B\'s Thank you');
    else await expectWhole(page, submit(page), 'B\'s Submit feedback');
    await expectNoSidewaysScroll(page);
  }

  test('AC-7 At 390 wide, at the end of AC-1: B\'s title and B\'s "Thank you" are visible, not clipped and not under anything, and the page does not scroll sideways', async ({ page, guest }) => {
    await lateSavedThenBSends(page, guest);
    await phoneEnd(page, 'thanks');
  });

  test('AC-7 At 390 wide, at the end of AC-2 (a): B\'s title is whole, B\'s Submit feedback is reachable by scrolling and visible, no sideways scroll', async ({ page, guest }) => {
    await lateWholeAnswerOnB(page, guest, NOT_STARTED);
    await phoneEnd(page, 'submit');
  });

  test('AC-7 At 390 wide, at the end of AC-2 (b): B\'s title is whole, B\'s Submit feedback is reachable by scrolling and visible, no sideways scroll', async ({ page, guest }) => {
    await lateNotStartedBodyOnB(page, guest);
    await phoneEnd(page, 'submit');
  });

  for (const [label, answer] of LATE_FAILURES) {
    test(`AC-7 At 390 wide, at the end of AC-3 ${label}: B's title is whole, B's Submit feedback is reachable by scrolling and visible, no sideways scroll`, async ({ page, guest }) => {
      await lateWholeAnswerOnB(page, guest, answer);
      await phoneEnd(page, 'submit');
    });
  }

  test('AC-7 At 390 wide, at the end of AC-4: B\'s title and B\'s "Thank you" are visible, not clipped and not under anything, and the page does not scroll sideways', async ({ page, guest }) => {
    await bSendsWhileAHeld(page, guest);
    await phoneEnd(page, 'thanks');
  });
});
