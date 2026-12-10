import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { ON_DEV, test as base, expect, HR_HOME } from './support/fixtures';
import { EXPIRED_BODY, GuestFake, Watch, talentFlowOrigin, type GuestAnswer, type Rating } from './support/rec-ui-03/guest-fake';
import { KIT_BEFORE } from './support/int-ui-04/kit';

/**
 * INT-UI-04 · The guest page before the interview starts (Jira NH-273, epic NH-223, red: a public page reached by a link).
 * Spec: specs/interview-journey/cards/INT-UI-04.md, with its section "Changes after spec check round 1" (M-1, M-2, S-1 to S-5),
 * which wins over the text above it. Test notes: cards/int-ui-04.md.
 *
 * The server (REC-07, `lambda/submitVoteByToken/rec07.mjs`) already sends `open: false` on the link read before the interview's
 * start time and refuses an early vote with 409 `NOT_STARTED`. This card builds the page side only (`features/score/score.page.ts`):
 * the before-start state with W-12 and no form, and W-9b on an early Submit the server refuses.
 *
 * It reuses the locked guest fake (`support/rec-ui-03/guest-fake.ts`) without changing it (spec F-5, S-2): a boolean `open` goes
 * through `add()` (the fake checks it against api/openapi.yaml, where `open` is an optional boolean); an answer the real server
 * could not send (`open` not a boolean, an `interview_at` that is not a time) goes through `addLoose()`; a 410 with a rich body
 * goes through `nextGet()`.
 *
 * Expected red before the build: AC-1, AC-3, AC-4, AC-6, AC-7, AC-8. Expected green before the build (guards of what is already
 * true): AC-2, AC-5. AC-9 runs on pepla-dev after merge only, once at 1280.
 *
 * Every test runs at 1280 and 390 wide unless it says why not. No test calls Bedrock or any paid AI.
 */

// ---------------------------------------------------------------- words (spec "Words": all approved, no new sentence)

const W = {
  title: (first: string, last: string) => `Interview feedback for ${first} ${last}`,
  expires: (date: string) => `This link expires ${date}.`,
  // W-12, approved by Iggie 25 Nov 19:42 SAST (WORDING-PROPOSED card 1).
  before: (time: string, date: string) => `You can give feedback from ${time} on ${date}, when the interview starts. Open this link again then.`,
  // W-9b, approved 25 Nov 19:42 SAST; on the guest page under rule 7a (W-N1, D7).
  notStarted: 'You can give feedback once the interview has started.',
  submit: 'Submit feedback',
  // child lock int-ui-04.4 (NH-360): Iggie's guest line, 9 Dec 2026. A guest's feedback is saved without a name.
  done: 'Thank you. Your feedback is saved with the time.',
  notFound: 'This link could not be found.',
  loadFailed: 'Interview feedback could not be loaded.',
  tryAgain: 'Try again',
  saveFailed: 'Your change could not be saved. Try again.',
};
/** Any form of W-12, for "never shows" checks. */
const ANY_BEFORE = /You can give feedback from/;
const SCALE = ['1 out of 5, poor', '2 out of 5, fair', '3 out of 5, good', '4 out of 5, strong', '5 out of 5, excellent'];
const DECISIONS: Array<{ label: string; code: Rating }> = [
  { label: 'Strong no', code: 'STRONG_NO' },
  { label: 'No', code: 'NO' },
  { label: 'Yes', code: 'YES' },
  { label: 'Strong yes', code: 'STRONG_YES' },
];
/** The locked REC-UI-03 AC-12 list of words that never show on the guest page, copied as it is. */
const NEVER = [/Masked/i, /Provisioning/i, /Evaluation/i, /out of 10/i, /average/i, /Ask .* for a new one/i, /\{HR name\}/, /expired/i, /Batsi/i, /Claude/i];
/** No broken value anywhere (AC-3). */
const BROKEN = /Invalid Date|NaN|\bnull\b|\bundefined\b|24:\d\d/;

// ---------------------------------------------------------------- the links

const tok = (tag: string) => `${tag}${'x'.repeat(Math.max(0, 32 - tag.length))}`.replace(/[^A-Za-z0-9_-]/g, '_');
const T = {
  before: tok('beforeStartBongani3Qe'),
  open: tok('openNowLerato8Rt2'),
  noOpen: tok('noOpenFieldLerato5Yh'),
  form: tok('formLinkThabo4Wd9'),
  unknown: tok('neverIssuedLinkIntUi04'),
};
const CRITERIA = [
  { key: 'forklift_safety', label: 'Forklift safety' },
  { key: 'route_planning', label: 'Route planning' },
  { key: 'communication', label: 'Communication' },
];
/** The answer the server sends before the start (open: false). Johannesburg: 17 Nov 2026 10:00. */
const ANSWER: GuestAnswer = {
  candidate_first: 'Bongani',
  candidate_last: 'Mthembu',
  role_title: 'Fleet controller',
  interview_type: 'TECHNICAL',
  interview_at: '2026-11-17T08:00:00.000Z',
  criteria: CRITERIA,
  expires_at: '2026-11-24T08:00:00.000Z',
};
const LINE = 'Fleet controller · Technical interview on 17 Nov 2026';
const EXPIRES = W.expires('24 Nov 2026');
const W12 = W.before('10:00', '17 Nov 2026');
/** A second candidate, whose link opens the form. */
const SECOND: GuestAnswer = {
  candidate_first: 'Lerato',
  candidate_last: 'Mokoena',
  role_title: 'Warehouse supervisor',
  interview_type: 'CULTURE_FIT',
  interview_at: '2026-11-05T12:00:00.000Z',
  criteria: [{ key: 'teamwork', label: 'Teamwork' }, { key: 'reliability', label: 'Reliability' }],
  expires_at: '2026-11-12T12:00:00.000Z',
};
const SECOND_LINE = 'Warehouse supervisor · Culture fit interview on 5 Nov 2026';
/** A third candidate (form, open: true), for the form-then-form second-link case. */
const THIRD: GuestAnswer = {
  candidate_first: 'Thabo',
  candidate_last: 'Nkosi',
  role_title: 'Dispatch clerk',
  interview_type: 'PHONE_SCREEN',
  interview_at: '2026-11-06T07:00:00.000Z',
  criteria: [{ key: 'accuracy', label: 'Accuracy' }],
  expires_at: '2026-11-13T07:00:00.000Z',
};

type WithOpen = GuestAnswer & { open: boolean };
/** Spec S-2: a boolean `open` goes through the fake's checked `add()`. */
const withOpen = (a: GuestAnswer, open: boolean): WithOpen => ({ ...a, open }) as WithOpen;

// ---------------------------------------------------------------- fixtures and helpers

type Fixtures = { guest: GuestFake | null; watch: Watch; appOrigin: string };
const test = base.extend<Fixtures>({
  appOrigin: async ({ baseURL }, use) => { await use(new URL(baseURL!).origin); },
  guest: async ({ context, appOrigin }, use) => {
    if (ON_DEV) return use(null);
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
const noBackendOnly = () => test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the fake API.');

const linkFor = (token: string) => `/score#token=${encodeURIComponent(token)}`;
const heading = (page: Page) => page.getByRole('heading', { level: 1 });
const submit = (page: Page) => page.getByRole('button', { name: W.submit, exact: true });
const sliders = (page: Page) => page.getByRole('slider');
const radios = (page: Page) => page.getByRole('radio');
const notes = (page: Page) => page.getByRole('textbox', { name: /^Notes/ });
const beforeLine = (page: Page) => page.getByText(ANY_BEFORE);

/** Opens a link the way a guest does from the email (a fresh page load) and waits until the page has settled. */
async function open(page: Page, token: string): Promise<void> {
  await page.goto('about:blank');
  await page.goto(linkFor(token));
  await expect(heading(page).or(page.getByText(W.notFound, { exact: true })).or(page.getByText(W.loadFailed, { exact: true })).first()).toBeVisible();
}

/** Opens a link whose answer has open: false and waits for the before-start state's W-12 line. */
async function openBefore(page: Page, token: string, w12 = W12): Promise<void> {
  await open(page, token);
  await expect(page.getByText(w12, { exact: true }), 'the before-start state shows W-12').toBeVisible();
}

async function openForm(page: Page, token: string, answer: GuestAnswer): Promise<void> {
  await open(page, token);
  await expect(heading(page)).toHaveText(W.title(answer.candidate_first, answer.candidate_last));
  await expect(sliders(page)).toHaveCount(answer.criteria.length);
}

/** Opens a second link in the same tab without a page load, the way a guest pastes another emailed link. */
async function switchTo(page: Page, token: string): Promise<void> {
  await page.evaluate((t) => { location.hash = `token=${t}`; }, encodeURIComponent(token));
}

/** Nothing of the form shows: no slider, Decision, Notes, form or Submit (B-1). */
async function expectNoForm(page: Page, where: string): Promise<void> {
  await expect(sliders(page), `${where}: no slider`).toHaveCount(0);
  await expect(radios(page), `${where}: no Decision`).toHaveCount(0);
  await expect(page.getByRole('textbox'), `${where}: no Notes box`).toHaveCount(0);
  await expect(submit(page), `${where}: no Submit feedback`).toHaveCount(0);
  expect(await page.locator('form, input, textarea, select, button[type="submit"], [ppform]').count(), `${where}: no form part at all`).toBe(0);
}

async function sliderShown(page: Page): Promise<string[]> {
  return sliders(page).evaluateAll((els) => els.map((el) => ((el as HTMLInputElement).closest('.pp-slider') ?? el.parentElement!).querySelector('output')?.textContent?.trim() ?? ''));
}
async function radioChecked(page: Page): Promise<boolean[]> {
  return radios(page).evaluateAll((els) => els.map((el) => (el as HTMLInputElement).checked));
}
async function setScore(page: Page, label: string, value: number): Promise<void> {
  await page.getByRole('slider', { name: label, exact: true }).fill(String(value));
}
async function decide(page: Page, label: string): Promise<void> {
  await radios(page).nth(DECISIONS.findIndex((d) => d.label === label)).check({ force: true });
}
async function fillAll(page: Page, scores: number[], decision: string, criteria = CRITERIA): Promise<void> {
  for (const [i, c] of criteria.entries()) await setScore(page, c.label, scores[i]!);
  await decide(page, decision);
}

/**
 * Holds the first GET of one link inside the browser until `release()`, so its answer arrives late (B-9). It sits on the page in
 * front of the locked fake and hands the call on to it (`fallback`), so the fake still answers and records it.
 */
async function holdFirstGet(page: Page, token: string): Promise<{ arrived: Promise<void>; release: () => void }> {
  let release!: () => void;
  const gate = new Promise<void>((go) => { release = go; });
  let arrive!: () => void;
  const arrived = new Promise<void>((go) => { arrive = go; });
  let held = false;
  await page.route((url) => url.pathname === `/v1/scoring-links/${encodeURIComponent(token)}`, async (route) => {
    if (route.request().method() !== 'GET' || held) return route.fallback();
    held = true;
    arrive();
    await gate;
    await route.fallback();
  });
  return { arrived, release };
}

async function everythingStored(page: Page): Promise<string> {
  const inPage = await page.evaluate(async () => {
    const values: string[] = [];
    for (const store of [window.localStorage, window.sessionStorage]) {
      for (let i = 0; i < store.length; i++) { const k = store.key(i) ?? ''; values.push(k, store.getItem(k) ?? ''); }
    }
    values.push(document.cookie, JSON.stringify(history.state ?? null));
    try { values.push(...((await indexedDB.databases()).map((d) => d.name ?? ''))); } catch { /* none */ }
    try { values.push(...(await caches.keys())); } catch { /* none */ }
    return values.join('\n');
  });
  const cookies = (await page.context().cookies()).map((c) => `${c.name}=${c.value}`).join('\n');
  return `${inPage}\n${cookies}`;
}

/** The address is /score, and the token is in no console line, storage, cookie, history state, markup, or other request (B-10). */
async function expectNoTokenAnywhere(page: Page, watch: Watch, token: string, where: string): Promise<void> {
  const u = new URL(page.url());
  expect([u.pathname, u.search, u.hash], `${where}: the address is /score, no query, no fragment`).toEqual(['/score', '', '']);
  await watch.settled();
  const stored = await everythingStored(page);
  const html = await page.content();
  for (const f of [...new Set([token, encodeURIComponent(token)])]) {
    expect(watch.console.filter((l) => l.includes(f)), `${where}: no console line or page error has the token`).toEqual([]);
    expect(stored, `${where}: no storage, cookie, cache name or history state has the token`).not.toContain(f);
    expect(html, `${where}: the markup holds no token`).not.toContain(f);
    for (const r of watch.requests) {
      const url = new URL(r.url);
      const own = /^\/v1\/scoring-links\/[^/]+$/.test(url.pathname) && r.method === 'GET';
      if (!own) expect(r.url, `${where}: only the GET carries the token (${r.method} ${r.url})`).not.toContain(f);
      expect(url.search, `${where}: no token in the query of ${r.method} ${r.url}`).not.toContain(f);
      for (const [name, value] of Object.entries(r.headers)) expect(value, `${where}: no token in header ${name} of ${r.method} ${r.url}`).not.toContain(f);
      expect(r.postData ?? '', `${where}: no token in the body of ${r.method} ${r.url}`).not.toContain(f);
    }
  }
}

async function snapshot(page: Page): Promise<string> {
  return page.evaluate(() => document.body.innerHTML.replace(/\s+/g, ' '));
}

/** The visible lines of the page. */
async function lines(page: Page): Promise<string[]> {
  return (await page.locator('body').innerText()).split('\n').map((l) => l.trim()).filter(Boolean);
}

/** Visible, inside the screen, not covered, not cut off by its own box or a box around it (AC-8). */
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
      // Its own box cuts text off only when it hides what overflows (overflow, an ellipsis or a line clamp).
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

// ================================================================ AC-1 Before the start (rules 1, 4, 8)
test.describe('AC-1 Before the start', () => {
  test.beforeEach(noBackendOnly);

  test('AC-1 An answer with open: false shows the title, the line, the expiry line and W-12 with the time and date of interview_at, and no slider, Decision, Notes, form or Submit feedback', async ({ page, guest }) => {
    guest!.add(T.before, withOpen(ANSWER, false));
    await openBefore(page, T.before);
    await expect(heading(page)).toHaveText(W.title('Bongani', 'Mthembu'));
    await expect(page.getByText(LINE, { exact: true })).toBeVisible();
    await expect(page.getByText(EXPIRES, { exact: true })).toBeVisible();
    await expect(page.getByText(W12, { exact: true })).toBeVisible();
    await expectNoForm(page, 'before the start');
    await expect(page.getByText(W.notStarted, { exact: true }), 'not W-9b: nothing was sent').toHaveCount(0);
    await expect(page.getByText(W.saveFailed, { exact: true })).toHaveCount(0);
    for (const c of CRITERIA) await expect(page.getByText(c.label, { exact: true }), `no criterion label (${c.label})`).toHaveCount(0);
    await expect(page.getByText('Decision', { exact: true })).toHaveCount(0);
  });

  test('AC-1 Nothing can send from the before-start state: tabbing through it reaches no Submit, and Enter and Space on every stop send no POST', async ({ page, guest }) => {
    guest!.add(T.before, withOpen(ANSWER, false));
    await openBefore(page, T.before);
    const stops: string[] = [];
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press('Tab');
      stops.push(await page.evaluate(() => { const a = document.activeElement; return a ? `${a.tagName.toLowerCase()}|${a.getAttribute('type') ?? ''}|${(a.textContent ?? '').trim()}` : ''; }));
      await page.keyboard.press('Enter');
      await page.keyboard.press('Space');
    }
    expect(stops.filter((s) => /^(button|input|textarea|select)\|/.test(s) || s.includes(W.submit)), 'no form control or Submit to tab to').toEqual([]);
    await page.waitForTimeout(300);
    expect(guest!.posts(), 'no POST').toEqual([]);
    await expect(page.getByText(W12, { exact: true })).toBeVisible();
  });

  test('AC-1 No polling: exactly one GET for the opening and no POST, also with the clock moved on 2 hours, after a focus change and after a visibility change', async ({ page, guest }) => {
    await page.clock.install({ time: new Date('2026-11-17T06:00:00.000Z') });
    guest!.add(T.before, withOpen(ANSWER, false));
    await openBefore(page, T.before);
    expect(guest!.gets().map((g) => g.token), 'one GET for the opening').toEqual([T.before]);
    for (const step of ['00:30', '01:00', '05:00', '15:00', '01:00:00', '02:00:00']) {
      await page.clock.fastForward(step);
    }
    // Focus leaves the window and comes back.
    await page.evaluate(() => { window.dispatchEvent(new Event('blur')); document.dispatchEvent(new Event('blur')); window.dispatchEvent(new Event('focus')); document.dispatchEvent(new Event('focus')); });
    await page.bringToFront();
    // The tab is hidden and shown again.
    await page.evaluate(() => {
      const set = (v: 'hidden' | 'visible') => {
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => v });
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => v === 'hidden' });
        document.dispatchEvent(new Event('visibilitychange'));
        window.dispatchEvent(new Event(v === 'hidden' ? 'pagehide' : 'pageshow'));
      };
      set('hidden');
      set('visible');
    });
    await page.clock.fastForward('01:00');
    await page.waitForTimeout(500);
    expect(guest!.gets().map((g) => g.token), 'still one GET: the page never reads the link again by itself').toEqual([T.before]);
    expect(guest!.posts(), 'no POST').toEqual([]);
    await expect(page.getByText(W12, { exact: true }), 'still the before-start state').toBeVisible();
    await expectNoForm(page, 'two hours later');
  });

  test('AC-1 A second link in the same tab without a page load: before-start then form, and form then before-start, never shows the first link\'s name, line, time, scores or message', async ({ page, guest }) => {
    guest!.add(T.before, withOpen(ANSWER, false));
    guest!.add(T.open, withOpen(SECOND, true));
    await openBefore(page, T.before);
    await switchTo(page, T.open);
    await expect(heading(page)).toHaveText(W.title('Lerato', 'Mokoena'));
    await expect(sliders(page)).toHaveCount(2);
    const text1 = await page.locator('body').innerText();
    for (const v of ['Bongani', 'Mthembu', 'Fleet controller', '17 Nov 2026', '24 Nov 2026', '10:00', 'You can give feedback']) expect(text1, `before-start then form: nothing of the first link (${v})`).not.toContain(v);
    await expect(page.getByText(SECOND_LINE, { exact: true })).toBeVisible();
    await setScore(page, 'Teamwork', 4);
    await decide(page, 'Yes');
    await switchTo(page, T.before);
    await expect(page.getByText(W12, { exact: true }), 'form then before-start: the second link\'s W-12').toBeVisible();
    await expectNoForm(page, 'form then before-start');
    const text2 = await page.locator('body').innerText();
    for (const v of ['Lerato', 'Mokoena', 'Warehouse supervisor', 'Teamwork', '4 out of 5', '5 Nov 2026', '12 Nov 2026']) expect(text2, `form then before-start: nothing of the first link (${v})`).not.toContain(v);
    await expect(heading(page)).toHaveText(W.title('Bongani', 'Mthembu'));
    expect(guest!.gets().map((g) => g.token), 'each link asked for once').toEqual([T.before, T.open, T.before]);
    expect(guest!.posts()).toEqual([]);
  });

  test('AC-1 A second link in the same tab while the first read is still on its way: a late before-start answer never replaces the form, and a late form answer never replaces the before-start state', async ({ page, guest }) => {
    guest!.add(T.before, withOpen(ANSWER, false));
    guest!.add(T.open, withOpen(SECOND, true));
    // Before-start first, answering late; then the form link.
    const late1 = await holdFirstGet(page, T.before);
    await page.goto('about:blank');
    await page.goto(linkFor(T.before));
    await late1.arrived;
    await switchTo(page, T.open);
    await expect(heading(page)).toHaveText(W.title('Lerato', 'Mokoena'));
    late1.release();
    await expect.poll(() => guest!.gets().filter((g) => g.token === T.before && g.status === 200).length, 'the late answer arrived').toBe(1);
    await page.waitForTimeout(400);
    await expect(heading(page)).toHaveText(W.title('Lerato', 'Mokoena'));
    await expect(beforeLine(page), 'the late before-start answer shows no W-12').toHaveCount(0);
    await expect(sliders(page)).toHaveCount(2);
    expect(await page.locator('body').innerText(), 'nothing of the late link').not.toMatch(/Bongani|Fleet controller|17 Nov 2026/);

    // The form first, answering late; then the before-start link.
    const late2 = await holdFirstGet(page, T.form);
    guest!.add(T.form, withOpen(SECOND, true));
    await page.goto('about:blank');
    await page.goto(linkFor(T.form));
    await late2.arrived;
    await switchTo(page, T.before);
    await expect(page.getByText(W12, { exact: true })).toBeVisible();
    late2.release();
    await expect.poll(() => guest!.gets().filter((g) => g.token === T.form && g.status === 200).length, 'the late answer arrived').toBe(1);
    await page.waitForTimeout(400);
    await expect(page.getByText(W12, { exact: true }), 'still the before-start state').toBeVisible();
    await expectNoForm(page, 'after the late form answer');
    expect(await page.locator('body').innerText(), 'nothing of the late link').not.toMatch(/Lerato|Warehouse supervisor|Teamwork/);
  });

  test('AC-1 While a second link\'s read is still on its way, the first link\'s before-start state or form is already gone: no name, line, time, W-12 or scores of the first link', async ({ page, guest }) => {
    guest!.add(T.before, withOpen(ANSWER, false));
    guest!.add(T.open, withOpen(SECOND, true));
    // Before-start shown, then a form link whose read is slow.
    await openBefore(page, T.before);
    const slow1 = await holdFirstGet(page, T.open);
    await switchTo(page, T.open);
    await slow1.arrived;
    await page.waitForTimeout(300);
    let text = await page.locator('body').innerText();
    expect(text, 'the first link\'s before-start state is gone while the second loads').not.toMatch(/Bongani|Mthembu|Fleet controller|17 Nov 2026|24 Nov 2026|You can give feedback/);
    slow1.release();
    await expect(heading(page)).toHaveText(W.title('Lerato', 'Mokoena'));
    // The form shown (with a score set), then a before-start link whose read is slow.
    await setScore(page, 'Teamwork', 4);
    guest!.add(T.form, withOpen(ANSWER, false));
    const slow2 = await holdFirstGet(page, T.form);
    await switchTo(page, T.form);
    await slow2.arrived;
    await page.waitForTimeout(300);
    text = await page.locator('body').innerText();
    expect(text, 'the first link\'s form is gone while the second loads').not.toMatch(/Lerato|Mokoena|Warehouse supervisor|Teamwork|4 out of 5|Submit feedback/);
    await expect(sliders(page)).toHaveCount(0);
    slow2.release();
    await expect(page.getByText(W12, { exact: true })).toBeVisible();
  });
});

// ================================================================ AC-2 The form is unchanged (rule 3; guard, green before the build)
test.describe('AC-2 The form is unchanged', () => {
  test.beforeEach(noBackendOnly);

  for (const [label, token, answer] of [['open: true', T.open, withOpen(SECOND, true)], ['no open', T.noOpen, SECOND]] as const) {
    test(`AC-2 An answer with ${label} shows today's form, with no W-12, and a vote then sends as today`, async ({ page, guest }) => {
      guest!.add(token, answer);
      await openForm(page, token, SECOND);
      await expect(page.getByText(SECOND_LINE, { exact: true })).toBeVisible();
      await expect(page.getByText(W.expires('12 Nov 2026'), { exact: true })).toBeVisible();
      await expect(beforeLine(page), 'no W-12 on the form').toHaveCount(0);
      await expect(page.getByText(W.notStarted, { exact: true })).toHaveCount(0);
      await expect(radios(page)).toHaveCount(4);
      await expect(notes(page)).toBeVisible();
      await expect(submit(page)).toBeDisabled();
      await setScore(page, 'Teamwork', 5);
      await setScore(page, 'Reliability', 3);
      await decide(page, 'Strong yes');
      await notes(page).fill('Ready for the night shift.');
      await submit(page).click();
      await expect(page.getByText(W.done, { exact: true })).toBeVisible();
      expect(guest!.posts().map((p) => ({ path: p.path, body: p.body })), 'one POST with the contract body').toEqual([
        { path: `/v1/scoring-links/${token}`, body: { scores: { teamwork: 5, reliability: 3 }, rating: 'STRONG_YES', comment: 'Ready for the night shift.' } },
      ]);
    });
  }

  test('AC-2 A second link in the same tab where both answers show the form (open: true, then no open) never shows the first link\'s name, line or scores, also when the first read answers late', async ({ page, guest }) => {
    guest!.add(T.open, withOpen(SECOND, true));
    guest!.add(T.noOpen, THIRD);
    await openForm(page, T.open, SECOND);
    await setScore(page, 'Teamwork', 4);
    await switchTo(page, T.noOpen);
    await expect(heading(page)).toHaveText(W.title('Thabo', 'Nkosi'));
    await expect(sliders(page)).toHaveCount(1);
    expect(await sliderShown(page), 'no score carried over').not.toContain(SCALE[3]);
    expect(await page.locator('body').innerText()).not.toMatch(/Lerato|Warehouse supervisor|Teamwork|5 Nov 2026/);
    // Late: the open: true link answers after the no-open link was opened.
    const late = await holdFirstGet(page, T.form);
    guest!.add(T.form, withOpen(SECOND, true));
    await page.goto('about:blank');
    await page.goto(linkFor(T.form));
    await late.arrived;
    await switchTo(page, T.noOpen);
    await expect(heading(page)).toHaveText(W.title('Thabo', 'Nkosi'));
    late.release();
    await expect.poll(() => guest!.gets().filter((g) => g.token === T.form && g.status === 200).length).toBe(1);
    await page.waitForTimeout(400);
    await expect(heading(page)).toHaveText(W.title('Thabo', 'Nkosi'));
    await expect(sliders(page)).toHaveCount(1);
    expect(await page.locator('body').innerText()).not.toMatch(/Lerato|Warehouse supervisor|Teamwork/);
  });
});

// ================================================================ AC-3 Time and date (rules 2 and 3, M-2, S-3)
test.describe('AC-3 Time and date', () => {
  test.beforeEach(noBackendOnly);
  test.use({ timezoneId: 'America/New_York' });

  const CASES: Array<[string, string, string, string]> = [
    // interview_at, {time}, {date}, the line's date
    ['2026-11-17T08:00:00.000Z', '10:00', '17 Nov 2026', '17 Nov 2026'],
    ['2026-11-02T23:30:00.000Z', '01:30', '3 Nov 2026', '3 Nov 2026'],
    ['2026-11-17T12:30:00.000Z', '14:30', '17 Nov 2026', '17 Nov 2026'],
    ['2026-11-17T22:15:00.000Z', '00:15', '18 Nov 2026', '18 Nov 2026'],
  ];
  for (const [at, time, date, lineDate] of CASES) {
    test(`AC-3 For a guest whose clock is in New York, interview_at ${at} reads "from ${time} on ${date}", in Johannesburg time, 24-hour, the same day as the line`, async ({ page, guest }) => {
      const t = tok(`timeCase${at.replace(/\D/g, '').slice(4, 12)}`);
      guest!.add(t, withOpen({ ...ANSWER, interview_at: at }, false));
      await openBefore(page, t, W.before(time, date));
      await expect(page.getByText(`Fleet controller · Technical interview on ${lineDate}`, { exact: true }), 'the line above shows the same Johannesburg day').toBeVisible();
      const text = await page.locator('body').innerText();
      expect(text, 'no broken value, no hour of 24').not.toMatch(BROKEN);
      expect(text, 'no 12-hour time').not.toMatch(/\b(am|pm|AM|PM|a\.m\.|p\.m\.)\b/);
    });
  }

  const BAD_OPEN: Array<[string, unknown]> = [['the string "false"', 'false'], ['0', 0], ['null', null]];
  for (const [label, value] of BAD_OPEN) {
    test(`AC-3 open as ${label} is a failed load with Try again, which reads again; never the form or W-12`, async ({ page, guest }) => {
      const t = tok(`badOpen${label.replace(/\W/g, '')}`);
      guest!.addLoose(t, { ...ANSWER, open: value });
      await open(page, t);
      await expect(page.getByText(W.loadFailed, { exact: true })).toBeVisible();
      await expectNoForm(page, label);
      await expect(beforeLine(page)).toHaveCount(0);
      await expect(heading(page)).toHaveText(W.loadFailed);
      expect(await page.locator('body').innerText()).not.toMatch(BROKEN);
      await page.getByRole('button', { name: W.tryAgain, exact: true }).click();
      await expect.poll(() => guest!.gets().filter((g) => g.token === t).length, 'Try again reads the link again').toBe(2);
      await expect(page.getByText(W.loadFailed, { exact: true }), 'the same answer fails the same way').toBeVisible();
      await expectNoForm(page, `${label}, after Try again`);
    });
  }

  for (const bad of ['', 'soon', '2026-13-45T99:99:00Z']) {
    test(`AC-3 open: false with interview_at "${bad}" is a failed load with Try again, never "Invalid Date", "NaN" or an empty time`, async ({ page, guest }) => {
      const t = tok(`badTime${bad.replace(/\W/g, '') || 'empty'}`);
      guest!.addLoose(t, { ...ANSWER, interview_at: bad, open: false });
      await open(page, t);
      await expect(page.getByText(W.loadFailed, { exact: true })).toBeVisible();
      await expect(page.getByRole('button', { name: W.tryAgain, exact: true })).toBeVisible();
      await expectNoForm(page, `interview_at "${bad}"`);
      await expect(beforeLine(page)).toHaveCount(0);
      const text = await page.locator('body').innerText();
      expect(text).not.toMatch(BROKEN);
      expect(text, 'no empty time or date').not.toMatch(/from\s+on|on\s*,/);
      await page.getByRole('button', { name: W.tryAgain, exact: true }).click();
      await expect.poll(() => guest!.gets().filter((g) => g.token === t).length, 'Try again reads the link again').toBe(2);
      await expect(page.getByText(W.loadFailed, { exact: true })).toBeVisible();
    });
  }
});

// ================================================================ AC-4 Early Submit (rule 5)
test.describe('AC-4 Early Submit', () => {
  test.beforeEach(noBackendOnly);

  test('AC-4 A POST answered 409 NOT_STARTED shows W-9b in a danger message, keeps every score, the Decision and the notes, shows no code, and a second press sends a second POST with the same body', async ({ page, guest }) => {
    guest!.add(T.open, withOpen({ ...ANSWER }, true));
    await openForm(page, T.open, ANSWER);
    await fillAll(page, [2, 5, 3], 'No');
    await notes(page).fill('Arrived before the panel was ready.');
    guest!.nextPost({ status: 409, body: { error: 'Conflict', code: 'NOT_STARTED' } });
    await submit(page).click();
    const msg = page.locator('.pp-section-message--danger').filter({ hasText: W.notStarted });
    await expect(msg, 'W-9b in a danger section message').toBeVisible();
    await expect(page.getByText(W.notStarted, { exact: true })).toBeVisible();
    await expect(page.getByText(W.saveFailed, { exact: true }), 'not the save failure line').toHaveCount(0);
    await expect(page.getByText(W.done, { exact: true })).toHaveCount(0);
    await expect(beforeLine(page), 'not W-12').toHaveCount(0);
    expect(await sliderShown(page), 'the scores are kept').toEqual([SCALE[1], SCALE[4], SCALE[2]]);
    expect(await radioChecked(page), 'the Decision is kept').toEqual([false, true, false, false]);
    await expect(notes(page)).toHaveValue('Arrived before the panel was ready.');
    const text = await page.locator('body').innerText();
    expect(text, 'no code or server word shows').not.toMatch(/NOT_STARTED|Conflict|409/);
    await expect(submit(page)).toBeEnabled();
    await submit(page).click();
    await expect(page.getByText(W.done, { exact: true })).toBeVisible();
    const posts = guest!.posts();
    expect(posts, 'two POSTs: the refused one and the second press').toHaveLength(2);
    expect(posts[1]!.body, 'the same body').toEqual(posts[0]!.body);
    expect(posts[0]!.body).toEqual({ scores: { forklift_safety: 2, route_planning: 5, communication: 3 }, rating: 'NO', comment: 'Arrived before the panel was ready.' });
  });

  test('AC-4 Only NOT_STARTED gives W-9b: a 500 and a 409 with no code still show the save failure line, and the line changes back and forth with the answer', async ({ page, guest }) => {
    guest!.add(T.open, withOpen({ ...ANSWER }, true));
    await openForm(page, T.open, ANSWER);
    await fillAll(page, [4, 4, 4], 'Yes');
    guest!.nextPost({ status: 500, body: { message: 'Internal Server Error' } });
    await submit(page).click();
    await expect(page.getByText(W.saveFailed, { exact: true }), '500').toBeVisible();
    await expect(page.getByText(W.notStarted, { exact: true }), '500 is not W-9b').toHaveCount(0);
    guest!.nextPost({ status: 409, body: { error: 'Conflict', code: 'NOT_STARTED' } });
    await submit(page).click();
    await expect(page.getByText(W.notStarted, { exact: true }), 'then NOT_STARTED').toBeVisible();
    await expect(page.getByText(W.saveFailed, { exact: true }), 'one line at a time').toHaveCount(0);
    guest!.nextPost({ status: 409, body: { error: 'Conflict' } });
    await submit(page).click();
    await expect(page.getByText(W.saveFailed, { exact: true }), 'a 409 with no code').toBeVisible();
    await expect(page.getByText(W.notStarted, { exact: true }), 'a 409 with no code is not W-9b').toHaveCount(0);
    expect(await sliderShown(page), 'the scores are kept throughout').toEqual([SCALE[3], SCALE[3], SCALE[3]]);
    expect(guest!.posts()).toHaveLength(3);
  });
});

// ================================================================ AC-5 Closed and refused links (rule 6; guard, green before the build)
test.describe('AC-5 Closed and refused links', () => {
  test.beforeEach(noBackendOnly);

  test('AC-5 A 410 with the real body, and a 410 whose body also carries open: false, an interview_at and a candidate name, each show exactly the unknown-token state, with no name, time, W-12 or reason', async ({ page, guest, appOrigin }) => {
    void appOrigin;
    const rich = { error: 'Scoring link has expired', open: false, interview_at: ANSWER.interview_at, candidate_first: 'Bongani', candidate_last: 'Mthembu', role_title: 'Fleet controller', expires_at: ANSWER.expires_at };
    const cases: Array<[string, string, Parameters<GuestFake['nextGet']>[0] | null]> = [
      ['an unknown token', T.unknown, null],
      ['the real 410 body', tok('realBodyIntUi04'), { status: 410, body: EXPIRED_BODY }],
      ['a closed interview (rich body)', tok('closedInterviewIntUi04'), { status: 410, body: rich }],
      ['company B\'s link to company A\'s interview (rich body)', tok('companyBLinkIntUi04'), { status: 410, body: rich }],
      ['an expired link (rich body)', tok('expiredLinkIntUi04'), { status: 410, body: rich }],
      ['a used link (rich body)', tok('usedLinkIntUi04'), { status: 410, body: rich }],
    ];
    const seen: Array<{ label: string; text: string; html: string }> = [];
    for (const [label, t, scripted] of cases) {
      if (scripted) guest!.nextGet(scripted);
      await open(page, t);
      await expect(page.getByText(W.notFound, { exact: true }), label).toBeVisible();
      await expectNoForm(page, label);
      const text = await page.locator('body').innerText();
      expect(text, `${label}: no W-12`).not.toMatch(ANY_BEFORE);
      expect(text, `${label}: no reason word`).not.toMatch(/cancel|start|happen|done|expire/i);
      for (const v of ['Bongani', 'Mthembu', 'Fleet controller', '17 Nov 2026', '24 Nov 2026', '10:00']) expect(text, `${label}: nothing of the body (${v})`).not.toContain(v);
      for (const re of NEVER) expect(text, `${label}: no ${re}`).not.toMatch(re);
      seen.push({ label, text, html: (await snapshot(page)).split(encodeURIComponent(t)).join('<T>').split(t).join('<T>') });
    }
    for (const s of seen.slice(1)) {
      expect(s.text, `${s.label} reads exactly as an unknown token`).toBe(seen[0]!.text);
      expect(s.html, `${s.label} has the same markup as an unknown token`).toBe(seen[0]!.html);
    }
    expect(guest!.gets().map((g) => g.status)).toEqual([410, 410, 410, 410, 410, 410]);
  });
});

// ================================================================ AC-6 Guards in the before-start state (rules 7 and 8)
test.describe('AC-6 Guards in the before-start state', () => {
  test.beforeEach(noBackendOnly);

  test('AC-6 The address is /score before the GET is sent, the token is in the GET path and nowhere else, robots noindex and no-referrer are set, and no service worker', async ({ page, guest, watch }) => {
    guest!.add(T.before, withOpen(ANSWER, false));
    await openBefore(page, T.before);
    for (const c of guest!.calls) expect(c.pageUrl, `${c.method}: the page's address when the call reached the server`).not.toContain(T.before);
    const sent = await guest!.sentFrom(page);
    expect(sent.length, 'the page sent its GET').toBe(1);
    for (const s of sent) {
      expect(s.href, 'the page\'s own address when it sent the GET').not.toContain(T.before);
      expect(new URL(s.href).pathname).toBe('/score');
      expect(['default', 'no-store', 'no-cache', 'reload', 'xhr'], 'it never asks to reuse a kept answer').toContain(s.cache);
    }
    await expectNoTokenAnywhere(page, watch, T.before, 'before the start');
    const carrying = watch.requests.filter((r) => r.url.includes(T.before)).map((r) => `${r.method} ${new URL(r.url).pathname}`);
    expect(carrying, 'only the GET carries the token, in its path').toEqual([`GET /v1/scoring-links/${T.before}`]);
    const robots = await page.locator('head meta[name="robots"]').evaluateAll((m) => m.map((x) => x.getAttribute('content') ?? ''));
    expect(robots.some((c) => /\bnoindex\b/i.test(c)), '<meta name="robots" content="noindex">').toBe(true);
    const referrer = await page.locator('head meta[name="referrer"]').evaluateAll((m) => m.map((x) => x.getAttribute('content') ?? ''));
    expect(referrer, '<meta name="referrer" content="no-referrer">').toContain('no-referrer');
    expect(await page.evaluate(async () => ('serviceWorker' in navigator ? (await navigator.serviceWorker.getRegistrations()).length : 0)), 'no service worker').toBe(0);
    expect(await page.evaluate(() => history.length), 'no extra history entry').toBeLessThanOrEqual(2);
  });

  test('AC-6 With an HR person of company B signed in in the same browser and a cookie for the API\'s host, the GET carries no Authorization, no cookie and no header naming a company or tenant, and the only outside hosts are Google Fonts and the TalentFlow API', async ({ page, guest, watch, appOrigin, signIn, cognito }) => {
    // Company B's HR person (not the fake's company A): their sign-in leaves tokens in the browser that the guest page must not use.
    cognito!.addAccount({ email: 'ayanda.zulu@sunbird-bakery.co.za', givenName: 'Ayanda', familyName: 'Zulu', groups: ['hr_staff'] });
    await signIn.open();
    await signIn.signInAs({ email: 'ayanda.zulu@sunbird-bakery.co.za', password: 'winter-protea-2026' });
    await expect(page).toHaveURL(HR_HOME);
    await page.context().addCookies([{ name: 'session', value: 'company-b-session', domain: new URL(talentFlowOrigin()).hostname, path: '/', secure: true, sameSite: 'None' }]);
    await page.evaluate(() => { localStorage.setItem('tenant_id', 'ten_b2e2ec0mpanyb00000000000da'); localStorage.setItem('company', 'Sunbird Bakery'); });
    guest!.add(T.before, withOpen(ANSWER, false));
    await page.goto('about:blank');
    await watch.settled();
    const from = watch.requests.length;
    await openBefore(page, T.before);
    await page.waitForTimeout(500);
    expect(guest!.calls.map((c) => c.method), 'one GET, nothing else').toEqual(['GET']);
    const c = guest!.calls[0]!;
    expect(c.headers['authorization'], 'no Authorization header').toBeUndefined();
    expect(c.headers['cookie'], 'no cookie').toBeUndefined();
    expect(Object.keys(c.headers).filter((h) => /^x-|idempotency|tenant|company/i.test(h)), 'no header of its own').toEqual([]);
    expect(c.path, 'no company in the path').toBe(`/v1/scoring-links/${T.before}`);
    expect(new URL(c.url).search, 'no query').toBe('');
    expect(Object.values(c.headers).join('\n'), 'no company id or name in any header').not.toMatch(/ten_b2e2|Sunbird/i);
    for (const p of guest!.preflights) expect(p.headers.toLowerCase(), 'no preflight asks for an authorization header').not.toContain('authorization');
    await watch.settled();
    const mine = watch.requests.slice(from).filter((r) => /^https?:/.test(r.url));
    const hosts = [...new Set(mine.map((r) => new URL(r.url).origin))].filter((o) => o !== appOrigin);
    const allowed = [talentFlowOrigin(), 'https://fonts.googleapis.com', 'https://fonts.gstatic.com'];
    expect(hosts.filter((h) => !allowed.includes(h)), 'no outside host but Google Fonts and the TalentFlow API').toEqual([]);
    expect(mine.filter((r) => r.resourceType === 'script' && new URL(r.url).origin !== appOrigin).map((r) => r.url), 'no outside script').toEqual([]);
    const api = mine.filter((r) => new URL(r.url).origin === talentFlowOrigin() && r.method !== 'OPTIONS').map((r) => `${r.method} ${new URL(r.url).pathname}`);
    expect(api, 'exactly the one read').toEqual([`GET /v1/scoring-links/${T.before}`]);
    // The signed-in person's page parts never show on the guest page.
    await expect(page.getByRole('button', { name: /^Your account/ })).toHaveCount(0);
    await expect(page.getByText('Ayanda')).toHaveCount(0);
  });
});

// ================================================================ AC-7 Words and kit (rule 9, D6)
test.describe('AC-7 Words and kit', () => {
  test.beforeEach(noBackendOnly);

  const DS = join(__dirname, '..', '..', 'src', 'styles', 'design-system');
  const known = (): Set<string> => new Set(['components.css', 'tokens/base.css'].flatMap((f) => readFileSync(join(DS, f), 'utf8').match(/\.pp-[a-z0-9_-]+/g) ?? []).map((c: string) => c.slice(1)));

  test('AC-7 Every visible string and accessible name in the before-start state is the title, the line, the expiry line or W-12; none is on the NEVER list or a ⟦ marker', async ({ page, guest }) => {
    guest!.add(T.before, withOpen(ANSWER, false));
    await openBefore(page, T.before);
    const brand = ['Naleko', 'People', 'Naleko People'];
    const logo = /^(Naleko People ?)?by Naleko$/i;
    const allowed = [...brand, W.title('Bongani', 'Mthembu'), LINE, EXPIRES, W12];
    const shown = await lines(page);
    expect(shown.filter((l) => !allowed.includes(l) && !logo.test(l)), 'no words beyond the four lines').toEqual([]);
    for (const m of [W.title('Bongani', 'Mthembu'), LINE, EXPIRES, W12]) expect(shown, `shows "${m}"`).toContain(m);
    const names = await page.locator('body').evaluate((root) => {
      const out: string[] = [];
      for (const el of [root, ...root.querySelectorAll('*')]) {
        for (const a of ['aria-label', 'title', 'alt', 'placeholder', 'aria-description', 'aria-valuetext']) { const v = el.getAttribute(a); if (v && v.trim()) out.push(v.trim()); }
        for (const id of (el.getAttribute('aria-labelledby') ?? '').split(/\s+/).filter(Boolean)) { const t = document.getElementById(id)?.textContent?.trim(); if (t) out.push(t); }
        for (const id of (el.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean)) { const t = document.getElementById(id)?.textContent?.trim(); if (t) out.push(t); }
      }
      return out;
    });
    expect(names.filter((n) => !allowed.includes(n) && !logo.test(n)), 'no accessible name beyond the four lines').toEqual([]);
    const all = [...shown, ...names, await page.title()].join('\n');
    for (const re of NEVER) expect(all, `no ${re}`).not.toMatch(re);
    expect(all + (await page.locator('body').innerHTML()), 'no ⟦ marker').not.toMatch(/[⟦⟧]/);
  });

  test('AC-7 The before-start page has every pp-* class of the kit screen "Guest scoring page, before the interview" (its phone screen at 390), and uses only design system parts', async ({ page, guest }) => {
    guest!.add(T.before, withOpen(ANSWER, false));
    await openBefore(page, T.before);
    const name = phone() ? 'Guest scoring page, before the interview (phone)' : 'Guest scoring page, before the interview';
    const kit = (KIT_BEFORE.screens as Record<string, { page: readonly string[] }>)[name]!.page;
    expect(kit.length, `${name}: the kit screen was captured`).toBeGreaterThan(10);
    const have = new Set(await page.locator('body').evaluate((root) => [...new Set([...root.querySelectorAll('*')].flatMap((el) => [...el.classList]).filter((c) => c.startsWith('pp-')))]));
    // Layout helpers may differ, and --phone is the kit's preview switch (pp-sign-in-page applies the phone spacing by width).
    const layoutOnly = [/^pp-gap-/, /^pp-inline/, /^pp-stack/, /^pp-grid/, /^pp-sign-in--phone$/];
    expect(kit.filter((c) => !have.has(c) && !layoutOnly.some((re) => re.test(c))), `${name}: classes the kit has and the page lacks`).toEqual([]);
    // Where each line sits, as the kit draws it.
    await expect(page.locator('.pp-sign-in__title')).toHaveText(W.title('Bongani', 'Mthembu'));
    await expect(page.locator('.pp-sign-in__company')).toHaveText(LINE);
    const exp = page.getByText(EXPIRES, { exact: true });
    await expect(exp).toHaveClass(/\bpp-text\b/);
    await expect(exp).toHaveClass(/\bpp-text--small\b/);
    await expect(exp).toHaveClass(/\bpp-text--subtle\b/);
    const msg = page.locator('.pp-section-message');
    await expect(msg, 'one section message').toHaveCount(1);
    await expect(msg.locator('.pp-section-message__content .pp-section-message__body'), 'W-12 is the message body').toHaveText(W12);
    expect(await msg.evaluate((el) => [...el.classList].filter((c) => /^pp-section-message--/.test(c))), 'the information tone (no tone class)').toEqual([]);
    await expect(page.locator('.pp-sign-in__card').getByText(W12, { exact: true }), 'W-12 sits in the sign-in card').toBeVisible();
    // Only design system parts.
    const kn = known();
    const found = await page.locator('body').evaluate((el) => ({
      classes: [...new Set([...el.querySelectorAll('*')].flatMap((e) => [...e.classList]).filter((c) => c.startsWith('pp-')))],
      // The design system's own icon draws Lucide's classes; any other class is not the design system's.
      other: [...new Set([...el.querySelectorAll('*')].flatMap((e) => [...e.classList]).filter((c) => !c.startsWith('pp-') && !c.startsWith('ng-') && !/^lucide(-|$)/.test(c)))],
      styled: [...el.querySelectorAll('[style]')].filter((e) => !/^(--[\w-]+:[^;]*;?\s*)+$/.test(e.getAttribute('style') ?? '')).map((e) => e.tagName.toLowerCase()),
      styles: el.querySelectorAll('style').length,
      tags: [...new Set([...el.querySelectorAll('*')].map((e) => e.tagName.toLowerCase()).filter((t) => t.includes('-') && !t.startsWith('pp-') && !t.startsWith('app-') && t !== 'router-outlet'))],
    }));
    expect(found.classes.filter((c) => !kn.has(c)), 'every pp-* class exists in the synced design system').toEqual([]);
    expect(found.other, 'no class that is not the design system\'s').toEqual([]);
    expect(found.styled, 'no style attribute that sets a look').toEqual([]);
    expect(found.styles, 'no style element in the page body').toBe(0);
    expect(found.tags, 'no custom element but pp-* and app-*').toEqual([]);
    expect(await page.locator('.pp-app-shell, .pp-side-navigation, .pp-top-navigation, .pp-avatar, pp-app-shell, pp-side-navigation, pp-top-navigation').count(), 'no shell part').toBe(0);
  });
});

// ================================================================ AC-8 Phone
test.describe('AC-8 Phone', () => {
  test.beforeEach(noBackendOnly);
  test.beforeEach(() => test.skip(!phone(), 'At 390 wide (AC-8).'));

  test('AC-8 At 390 wide the title, the line, the expiry line and the whole W-12 message are visible, not under anything, not clipped, and the page does not scroll sideways', async ({ page, guest }) => {
    guest!.add(T.before, withOpen(ANSWER, false));
    await openBefore(page, T.before);
    await expectWhole(page, heading(page), 'the title');
    await expectWhole(page, page.getByText(LINE, { exact: true }), 'the line');
    await expectWhole(page, page.getByText(EXPIRES, { exact: true }), 'the expiry line');
    await expectWhole(page, page.locator('.pp-section-message').filter({ hasText: W12 }), 'the W-12 message');
    await expectWhole(page, page.getByText(W12, { exact: true }), 'the W-12 words');
    await expectNoSidewaysScroll(page);
  });

  test('AC-8 At 390 wide the form with the W-9b message: the message and Submit feedback are visible, not under anything, not clipped, and the page does not scroll sideways', async ({ page, guest }) => {
    guest!.add(T.open, withOpen({ ...ANSWER }, true));
    await openForm(page, T.open, ANSWER);
    await fillAll(page, [3, 3, 3], 'Yes');
    guest!.nextPost({ status: 409, body: { error: 'Conflict', code: 'NOT_STARTED' } });
    await submit(page).click();
    await expect(page.getByText(W.notStarted, { exact: true })).toBeVisible();
    await expectWhole(page, page.locator('.pp-section-message--danger').filter({ hasText: W.notStarted }), 'the W-9b message');
    await expectWhole(page, page.getByText(W.notStarted, { exact: true }), 'the W-9b words');
    await expectWhole(page, submit(page), 'Submit feedback');
    await expectWhole(page, heading(page), 'the title');
    await expectNoSidewaysScroll(page);
  });
});

// ================================================================ AC-9 pepla-dev, judged after merge (desktop only, S-4)
test.describe('AC-9 pepla-dev', () => {
  test('AC-9 Against pepla-dev: the future link reads open: false with no cache and shows W-12 at the seeded time in Johannesburg time, the past link shows the form, the cancelled interview\'s link and company B\'s link show the unknown-token state, and the page sends no Authorization @pepla-dev', async ({ page, appOrigin, watch }, testInfo) => {
    test.skip(!ON_DEV, 'pepla-dev only: the no-backend run covers this in AC-1 to AC-6.');
    test.skip(testInfo.project.name !== 'desktop-1280', 'pepla-dev: once, at 1280 (S-4).');
    test.setTimeout(3 * 60_000);
    const ids = JSON.parse(readFileSync(join(__dirname, 'support', 'int-ui-04', 'dev-ids.json'), 'utf8')) as Record<string, string>;
    const api = talentFlowOrigin();
    expect(api, 'pepla-web\'s talentFlowApiUrl points at pepla-dev\'s TalentFlow API').toMatch(/^https:\/\/[^/]+\.execute-api\./);
    const appEnv = readFileSync(join(__dirname, '..', '..', 'src', 'environments', 'environment.ts'), 'utf8');
    const base = (/talentFlowApiUrl\s*:\s*['"`]([^'"`]+)['"`]/.exec(appEnv)?.[1] ?? '').replace(/\/+$/, '').replace(/\/v1$/, '');

    // The real read of the future link.
    const read = await page.request.get(`${base}/v1/scoring-links/${encodeURIComponent(ids['futureToken']!)}`);
    expect(read.status(), 'the future link reads').toBe(200);
    const h = read.headers();
    expect(h['cache-control'] ?? '', 'no Cache-Control that lets the browser keep it').not.toMatch(/\b(public|max-age=[1-9]|immutable|s-maxage)/i);
    expect([h['expires'], h['last-modified'], h['etag']], 'no Expires, Last-Modified or ETag').toEqual([undefined, undefined, undefined]);
    const a = (await read.json()) as { open: unknown; interview_at: string };
    expect(a.open, 'the server says it has not started').toBe(false);
    const at = Date.parse(a.interview_at);
    expect(Number.isFinite(at), 'interview_at is a time').toBe(true);
    // Johannesburg is UTC+2 all year (no summer time).
    const jhb = new Date(at + 2 * 3600_000);
    const time = `${String(jhb.getUTCHours()).padStart(2, '0')}:${String(jhb.getUTCMinutes()).padStart(2, '0')}`;

    await page.goto(linkFor(ids['futureToken']!));
    await expect(heading(page)).toHaveText(/^Interview feedback for /);
    expect(new URL(page.url()).pathname).toBe('/score');
    const line = (await page.locator('.pp-sign-in__company').innerText()).trim();
    const date = /interview on (\d{1,2} [A-Z][a-z]{2,3} \d{4})$/.exec(line)?.[1] ?? '';
    expect(date, `the line names the interview day (${line})`).not.toBe('');
    await expect(page.getByText(W.before(time, date), { exact: true }), 'W-12 at the seeded time, in Johannesburg time').toBeVisible();
    await expect(sliders(page)).toHaveCount(0);
    await expect(submit(page)).toHaveCount(0);

    // The past link shows the form. The test does not submit, so the link stays unused for the next run.
    const past = await page.request.get(`${base}/v1/scoring-links/${encodeURIComponent(ids['pastToken']!)}`);
    expect(past.status(), 'the past link reads').toBe(200);
    expect(((await past.json()) as { open: unknown }).open, 'the past interview has started').toBe(true);
    await page.goto('about:blank');
    await page.goto(linkFor(ids['pastToken']!));
    await expect(submit(page), 'the past link shows the form').toBeVisible();
    expect(await sliders(page).count(), 'the seeded criteria').toBeGreaterThan(0);
    await expect(beforeLine(page)).toHaveCount(0);

    // The unknown token's state, then the cancelled interview's link and company B's link to the future interview.
    await page.goto('about:blank');
    await page.goto(linkFor(tok(`intUi04DevNeverIssued${Date.now()}`)));
    await expect(page.getByText(W.notFound, { exact: true }), 'an unknown token').toBeVisible();
    const unknownText = await page.locator('body').innerText();
    for (const [label, key] of [['the cancelled interview\'s link', 'cancelledToken'], ['company B\'s link to company A\'s interview', 'crossCompanyFutureToken']] as const) {
      await page.goto('about:blank');
      await page.goto(linkFor(ids[key]!));
      await expect(page.getByText(W.notFound, { exact: true }), label).toBeVisible();
      expect(await page.locator('body').innerText(), `${label}: the same text as an unknown token`).toBe(unknownText);
      await expect(beforeLine(page), `${label}: no W-12`).toHaveCount(0);
    }

    await watch.settled();
    const hosts = [...new Set(watch.requests.filter((x) => /^https?:/.test(x.url)).map((x) => new URL(x.url).origin))].filter((o) => o !== appOrigin);
    expect(hosts.filter((o) => ![api, 'https://fonts.googleapis.com', 'https://fonts.gstatic.com'].includes(o)), 'no outside host but Google Fonts and the API').toEqual([]);
    for (const x of watch.requests.filter((q) => q.url.startsWith(api))) expect(x.headers['authorization'], `${x.method} ${x.url}: no Authorization`).toBeUndefined();
  });
});
