import type { Locator, Page } from '@playwright/test';
import { ON_DEV, test as base, expect } from './support/fixtures';
import { GuestFake, Watch, type GuestAnswer } from './support/rec-ui-03/guest-fake';

/**
 * INT-UI-04.1 · Guest page: a late answer never shows under a newer link (Jira NH-318, epic NH-223, parent INT-UI-04 NH-273).
 * Spec: specs/interview-journey/cards/INT-UI-04.1.md. Test notes: cards/int-ui-04.1.md.
 *
 * The gap: `load()` in `features/score/score.page.ts` checks "is this still the current link?" after the answer's headers arrive,
 * but not after its body has been read. If a second link opens in that gap, the first link's answer is drawn on the second link.
 *
 * "Link A is late" (spec D-2): link A opens with a fresh page load, its GET is answered by the locked fake (so `fetch` has
 * finished and the check after the headers has passed), and only the reading of its body is held inside the page until the test
 * lets it go. A hold on the whole GET (the locked `holdFirstGet()`) is not enough: today's code passes that.
 * "Open link B" is the locked `switchTo()` way: change the address part after `#` in the same tab, no page load.
 *
 * It reuses the locked guest fake (`support/rec-ui-03/guest-fake.ts`) without changing it. Small helpers are copied from the
 * locked `int-ui-04.spec.ts` rather than imported from a spec file.
 *
 * Expected red before the build (develop 7cd8851): AC-1, AC-2, AC-3, AC-5, AC-6. Expected green before the build (guards):
 * AC-4. AC-7 is the run of the locked suites listed in the test notes. Nothing runs on pepla-dev (D-3).
 *
 * Every test runs at 1280 and 390 wide, except AC-6, which runs at 390 only (it is the phone criterion). No test calls Bedrock
 * or any paid AI.
 */

// ---------------------------------------------------------------- words (all approved and already on the page; none new)

const W = {
  title: (first: string, last: string) => `Interview feedback for ${first} ${last}`,
  expires: (date: string) => `This link expires ${date}.`,
  // W-12, approved by Iggie 25 Nov 19:42 SAST.
  before: (time: string, date: string) => `You can give feedback from ${time} on ${date}, when the interview starts. Open this link again then.`,
  submit: 'Submit feedback',
  loadFailed: 'Interview feedback could not be loaded.',
  tryAgain: 'Try again',
};

// ---------------------------------------------------------------- the links

const tok = (tag: string) => `${tag}${'x'.repeat(Math.max(0, 32 - tag.length))}`.replace(/[^A-Za-z0-9_-]/g, '_');
const T = {
  a: tok('lateLinkAIntUi041Kp7'),
  b: tok('newerLinkBIntUi041Zr3'),
};

/** A before-start answer (open: false). Johannesburg: 17 Nov 2026 10:00. */
const BEFORE: GuestAnswer = {
  candidate_first: 'Bongani',
  candidate_last: 'Mthembu',
  role_title: 'Fleet controller',
  interview_type: 'TECHNICAL',
  interview_at: '2026-11-17T08:00:00.000Z',
  criteria: [
    { key: 'forklift_safety', label: 'Forklift safety' },
    { key: 'route_planning', label: 'Route planning' },
    { key: 'communication', label: 'Communication' },
  ],
  expires_at: '2026-11-24T08:00:00.000Z',
};
const BEFORE_LINE = 'Fleet controller · Technical interview on 17 Nov 2026';
const BEFORE_W12 = W.before('10:00', '17 Nov 2026');
/** Everything of the before-start answer a guest could see. */
const BEFORE_BITS = ['Bongani', 'Mthembu', 'Fleet controller', 'Technical interview', '17 Nov 2026', '24 Nov 2026', '10:00', 'Forklift safety', 'Route planning'];

/** A form answer (no `open`). Johannesburg: 5 Nov 2026 14:00. */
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
/** Everything of the form answer a guest could see. */
const FORM_BITS = ['Lerato', 'Mokoena', 'Warehouse supervisor', 'Culture fit', '5 Nov 2026', '12 Nov 2026', 'Teamwork', 'Reliability'];

/** A third candidate, the newer link B in AC-3 (no `open`, the form). */
const FORM_B: GuestAnswer = {
  candidate_first: 'Thabo',
  candidate_last: 'Nkosi',
  role_title: 'Dispatch clerk',
  interview_type: 'PHONE_SCREEN',
  interview_at: '2026-11-06T07:00:00.000Z',
  criteria: [{ key: 'accuracy', label: 'Accuracy' }],
  expires_at: '2026-11-13T07:00:00.000Z',
};
const FORM_B_LINE = 'Dispatch clerk · Phone screen interview on 6 Nov 2026';

type WithOpen = GuestAnswer & { open: boolean };
/** A boolean `open` goes through the fake's checked `add()` (api/openapi.yaml: `open` is an optional boolean). */
const withOpen = (a: GuestAnswer, open: boolean): WithOpen => ({ ...a, open }) as WithOpen;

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
test.beforeEach(() => test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the fake API (spec D-3).'));

const linkFor = (token: string) => `/score#token=${encodeURIComponent(token)}`;
const pathOf = (token: string) => `/v1/scoring-links/${encodeURIComponent(token)}`;
const heading = (page: Page) => page.getByRole('heading', { level: 1 });
const submit = (page: Page) => page.getByRole('button', { name: W.submit, exact: true });
const sliders = (page: Page) => page.getByRole('slider');
const radios = (page: Page) => page.getByRole('radio');
const anyW12 = (page: Page) => page.getByText(/You can give feedback from/);

/** Opens a second link in the same tab without a page load, the way a guest pastes another emailed link (copied from int-ui-04). */
async function switchTo(page: Page, token: string): Promise<void> {
  await page.evaluate((t) => { location.hash = `token=${t}`; }, encodeURIComponent(token));
}

/**
 * Holds the first GET of one link inside the browser until `release()`, so its answer arrives late. It sits on the page in front
 * of the locked fake and hands the call on to it (`fallback`), so the fake still answers and records it (copied from int-ui-04).
 */
async function holdFirstGet(page: Page, token: string): Promise<{ arrived: Promise<void>; release: () => void }> {
  let release!: () => void;
  const gate = new Promise<void>((go) => { release = go; });
  let arrive!: () => void;
  const arrived = new Promise<void>((go) => { arrive = go; });
  let held = false;
  await page.route((url) => url.pathname === pathOf(token), async (route) => {
    if (route.request().method() !== 'GET' || held) return route.fallback();
    held = true;
    arrive();
    await gate;
    await route.fallback();
  });
  return { arrived, release };
}

type LateBody = { asked: () => Promise<number>; read: () => Promise<number>; release: () => Promise<void> };

/**
 * "Link A is late" (spec D-2). Before any page script runs, every way a page can read a response body (`json`, `text`,
 * `arrayBuffer`, `blob`, `formData`) is wrapped. For the first read of the body of a response from `GET /v1/scoring-links/<token>`
 * the wrap notes that it was asked for (so the headers are in and the page holds the response) and waits until `release()`.
 * Every other read, and every other call, goes through untouched. The network call itself is not held, so the locked fake
 * answers and records it as usual.
 */
async function holdBody(page: Page, token: string): Promise<LateBody> {
  await page.addInitScript((path) => {
    type Hold = { asked: number; read: number; go: () => void };
    const w = window as unknown as { __intUi041Hold: Hold };
    let go!: () => void;
    const gate = new Promise<void>((r) => { go = r; });
    w.__intUi041Hold = { asked: 0, read: 0, go: () => go() };
    let held = false;
    const proto = Response.prototype as unknown as Record<string, (this: Response) => Promise<unknown>>;
    for (const name of ['json', 'text', 'arrayBuffer', 'blob', 'formData']) {
      const orig = proto[name]!;
      proto[name] = function (this: Response) {
        let p = '';
        try { p = new URL(this.url).pathname; } catch { /* a Response made in the page has no url */ }
        if (held || p !== path) return orig.call(this);
        held = true;
        w.__intUi041Hold.asked++;
        return gate.then(() => { w.__intUi041Hold.read++; return orig.call(this); });
      };
    }
  }, pathOf(token));
  const get = (k: 'asked' | 'read') => page.evaluate((key) => (window as unknown as { __intUi041Hold?: Record<string, number> }).__intUi041Hold?.[key] ?? -1, k);
  return {
    asked: () => get('asked'),
    read: () => get('read'),
    release: () => page.evaluate(() => { (window as unknown as { __intUi041Hold: { go: () => void } }).__intUi041Hold.go(); }),
  };
}

/** Opens link A the way a guest does (a fresh page load) and waits until its GET is answered and its body read is held. */
async function openLate(page: Page, guest: GuestFake, late: LateBody): Promise<void> {
  await page.goto('about:blank');
  await page.goto(linkFor(T.a));
  await expect.poll(() => guest.gets().filter((g) => g.token === T.a && g.status === 200).length, 'link A\'s GET was answered').toBe(1);
  await expect.poll(late.asked, 'the page holds link A\'s response and asked for its body (the hold is in place)').toBe(1);
  expect(await late.read(), 'link A\'s body has not been read yet').toBe(0);
}

/** What the page watcher looks for, from the moment it starts until it is read. */
type Never = { texts?: string[]; html?: string[]; w12?: boolean; form?: boolean; failed?: boolean };

/**
 * Watches the page the whole time (a MutationObserver on the whole document, plus one look when it starts), not one look at the
 * end, and records every forbidden thing it ever saw. Read the list with `seen()`.
 */
async function watchNever(page: Page, never: Never): Promise<{ seen: () => Promise<string[]> }> {
  await page.evaluate((n) => {
    const w = window as unknown as { __intUi041Seen: string[]; __intUi041Obs?: MutationObserver };
    w.__intUi041Seen = [];
    const note = (s: string) => { if (!w.__intUi041Seen.includes(s)) w.__intUi041Seen.push(s); };
    const look = () => {
      const body = document.body;
      if (!body) return;
      const text = body.innerText;
      const html = body.innerHTML;
      for (const t of n.texts ?? []) if (text.includes(t)) note(`text "${t}"`);
      for (const h of n.html ?? []) if (html.includes(h)) note(`markup "${h}"`);
      if (n.w12 && /You can give feedback from/.test(text)) note('W-12');
      if (n.form) {
        if (body.querySelector('input[type="range"], [role="slider"]')) note('a slider');
        if (body.querySelector('input[type="radio"], [role="radio"]')) note('a Decision choice');
        if (body.querySelector('textarea')) note('a Notes box');
        if (body.querySelector('form, select, button[type="submit"], [ppform]')) note('a form part');
        if ([...body.querySelectorAll('button')].some((b) => (b.textContent ?? '').trim() === 'Submit feedback')) note('Submit feedback');
      }
      if (n.failed) {
        if (text.includes('Interview feedback could not be loaded.')) note('"Interview feedback could not be loaded."');
        if ([...body.querySelectorAll('button')].some((b) => (b.textContent ?? '').trim() === 'Try again')) note('Try again');
      }
    };
    w.__intUi041Obs?.disconnect();
    const obs = new MutationObserver(look);
    obs.observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true });
    w.__intUi041Obs = obs;
    look();
  }, never);
  return {
    seen: () => page.evaluate(() => {
      const w = window as unknown as { __intUi041Seen: string[]; __intUi041Obs?: MutationObserver };
      w.__intUi041Obs?.takeRecords();
      return [...w.__intUi041Seen];
    }),
  };
}

/** Lets link A's body go and waits until the page has read it, then watches for the next 2 seconds. */
async function releaseAndWait(page: Page, late: LateBody): Promise<void> {
  await late.release();
  await expect.poll(late.read, 'link A\'s body was read after the release').toBe(1);
  await page.waitForTimeout(2_000);
}

/** Nothing of the form shows: no slider, Decision, Notes, form part or Submit (copied from int-ui-04's expectNoForm). */
async function expectNoForm(page: Page, where: string): Promise<void> {
  await expect(sliders(page), `${where}: no slider`).toHaveCount(0);
  await expect(radios(page), `${where}: no Decision`).toHaveCount(0);
  await expect(page.getByRole('textbox'), `${where}: no Notes box`).toHaveCount(0);
  await expect(submit(page), `${where}: no Submit feedback`).toHaveCount(0);
  expect(await page.locator('form, input, textarea, select, button[type="submit"], [ppform]').count(), `${where}: no form part at all`).toBe(0);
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

// ---------------------------------------------------------------- the scenarios (AC-1 to AC-3, run again at 390 by AC-6)

/** AC-1: A is a late before-start answer, B is the form. Ends with B's form on the page. */
async function lateBeforeUnderForm(page: Page, guest: GuestFake): Promise<void> {
  guest.add(T.a, withOpen(BEFORE, false));
  guest.add(T.b, FORM);
  const late = await holdBody(page, T.a);
  await openLate(page, guest, late);
  await switchTo(page, T.b);
  await expect(heading(page)).toHaveText(W.title('Lerato', 'Mokoena'));
  await expect(sliders(page)).toHaveCount(FORM.criteria.length);
  const watcher = await watchNever(page, { texts: BEFORE_BITS, html: ['Bongani', 'Mthembu', 'Fleet controller'], w12: true, failed: true });
  await releaseAndWait(page, late);
  expect(await watcher.seen(), 'in the 2 seconds after link A\'s body went: no W-12, no failed load and nothing of link A, at any moment').toEqual([]);
  await expect(heading(page), 'B\'s title still shows').toHaveText(W.title('Lerato', 'Mokoena'));
  await expect(page.getByText(FORM_LINE, { exact: true }), 'B\'s line still shows').toBeVisible();
  await expect(sliders(page), 'B\'s sliders still show').toHaveCount(FORM.criteria.length);
  await expect(submit(page), 'B\'s Submit feedback still shows').toHaveCount(1);
  await expect(anyW12(page), 'no W-12').toHaveCount(0);
  await expect(page.getByText(W.loadFailed, { exact: true }), 'no failed load').toHaveCount(0);
  await expectNothingOf(page, BEFORE_BITS, 'at the end');
  expect(guest.gets().map((g) => g.token), 'exactly one GET for each link').toEqual([T.a, T.b]);
  expect(guest.posts(), 'no POST').toEqual([]);
}

/** AC-2: A is a late form answer, B is before-start. Ends with B's W-12 on the page. */
async function lateFormUnderBefore(page: Page, guest: GuestFake): Promise<void> {
  guest.add(T.a, FORM);
  guest.add(T.b, withOpen(BEFORE, false));
  const late = await holdBody(page, T.a);
  await openLate(page, guest, late);
  await switchTo(page, T.b);
  await expect(page.getByText(BEFORE_W12, { exact: true }), 'B\'s W-12').toBeVisible();
  const watcher = await watchNever(page, { texts: FORM_BITS, html: ['Lerato', 'Mokoena', 'Warehouse supervisor'], form: true, failed: true });
  await releaseAndWait(page, late);
  expect(await watcher.seen(), 'in the 2 seconds after link A\'s body went: no form part, no failed load and nothing of link A, at any moment').toEqual([]);
  await expect(page.getByText(BEFORE_W12, { exact: true }), 'B\'s W-12 still shows').toBeVisible();
  await expect(heading(page), 'B\'s title still shows').toHaveText(W.title('Bongani', 'Mthembu'));
  await expect(page.getByText(BEFORE_LINE, { exact: true }), 'B\'s line still shows').toBeVisible();
  await expectNoForm(page, 'at the end');
  await expect(page.getByText(W.loadFailed, { exact: true }), 'no failed load').toHaveCount(0);
  await expectNothingOf(page, FORM_BITS, 'at the end');
  expect(guest.gets().map((g) => g.token), 'exactly one GET for each link').toEqual([T.a, T.b]);
  expect(guest.posts(), 'no POST').toEqual([]);
}

const BROKEN_A: Array<[string, GuestAnswer & Record<string, unknown>]> = [
  ['(a) open is the string "false"', { ...BEFORE, open: 'false' }],
  ['(b) open: false with an interview_at that is not a time', { ...BEFORE, open: false, interview_at: 'soon' }],
];

/** AC-3: A is a late answer the page treats as a failed load, B is the form. Ends with B's form on the page. */
async function lateBrokenUnderForm(page: Page, guest: GuestFake, broken: GuestAnswer & Record<string, unknown>): Promise<void> {
  guest.addLoose(T.a, broken);
  guest.add(T.b, FORM_B);
  const late = await holdBody(page, T.a);
  await openLate(page, guest, late);
  await switchTo(page, T.b);
  await expect(heading(page)).toHaveText(W.title('Thabo', 'Nkosi'));
  await expect(sliders(page)).toHaveCount(FORM_B.criteria.length);
  const watcher = await watchNever(page, { texts: BEFORE_BITS, w12: true, failed: true });
  await releaseAndWait(page, late);
  expect(await watcher.seen(), 'in the 2 seconds after link A\'s body went: no "could not be loaded", no Try again, at any moment').toEqual([]);
  await expect(heading(page), 'B\'s title still shows').toHaveText(W.title('Thabo', 'Nkosi'));
  await expect(page.getByText(FORM_B_LINE, { exact: true }), 'B\'s line still shows').toBeVisible();
  await expect(sliders(page), 'B\'s form still shows').toHaveCount(FORM_B.criteria.length);
  await expect(submit(page), 'B\'s Submit feedback still shows').toHaveCount(1);
  await expect(page.getByText(W.loadFailed, { exact: true }), 'no "Interview feedback could not be loaded."').toHaveCount(0);
  await expect(page.getByRole('button', { name: W.tryAgain, exact: true }), 'no Try again').toHaveCount(0);
  expect(guest.gets().map((g) => g.token), 'exactly one GET for each link').toEqual([T.a, T.b]);
  expect(guest.posts(), 'no POST').toEqual([]);
}

// ================================================================ AC-1
test.describe('AC-1 A late before-start answer', () => {
  test('AC-1 A late before-start answer for link A never shows under link B\'s form: for 2 seconds after its body goes, and at the end, B\'s title, line and sliders show, with no W-12, no failed load and nothing of A; one GET each, no POST', async ({ page, guest }) => {
    await lateBeforeUnderForm(page, guest);
  });
});

// ================================================================ AC-2
test.describe('AC-2 A late form answer', () => {
  test('AC-2 A late form answer for link A never shows under link B\'s before-start state: for 2 seconds after its body goes, and at the end, B\'s W-12 shows, with no slider, Decision, Notes, form part or Submit feedback and nothing of A; one GET each, no POST', async ({ page, guest }) => {
    await lateFormUnderBefore(page, guest);
  });
});

// ================================================================ AC-3
test.describe('AC-3 A late broken answer', () => {
  for (const [label, broken] of BROKEN_A) {
    test(`AC-3 ${label}: link A's late answer never turns link B's form into a failed load; for 2 seconds after its body goes, and at the end, no "could not be loaded" and no Try again`, async ({ page, guest }) => {
      await lateBrokenUnderForm(page, guest, broken);
    });
  }
});

// ================================================================ AC-4 (guard, green before the build)
test.describe('AC-4 The current link\'s own late answer still draws', () => {
  test('AC-4 One link, open: false, its body held for 1 second: once it goes the page shows its W-12; one GET, no POST', async ({ page, guest }) => {
    guest.add(T.a, withOpen(BEFORE, false));
    const late = await holdBody(page, T.a);
    await openLate(page, guest, late);
    await page.waitForTimeout(1_000);
    await expect(anyW12(page), 'nothing drawn while the body is held').toHaveCount(0);
    await late.release();
    await expect.poll(late.read, 'its body was read after the release').toBe(1);
    await expect(page.getByText(BEFORE_W12, { exact: true }), 'its W-12').toBeVisible();
    await expect(heading(page)).toHaveText(W.title('Bongani', 'Mthembu'));
    await expect(page.getByText(BEFORE_LINE, { exact: true })).toBeVisible();
    await expectNoForm(page, 'its before-start state');
    expect(guest.gets().map((g) => g.token), 'one GET').toEqual([T.a]);
    expect(guest.posts(), 'no POST').toEqual([]);
  });

  test('AC-4 One link, no open, its body held for 1 second: once it goes the page shows its form; one GET, no POST', async ({ page, guest }) => {
    guest.add(T.a, FORM);
    const late = await holdBody(page, T.a);
    await openLate(page, guest, late);
    await page.waitForTimeout(1_000);
    await expect(sliders(page), 'nothing drawn while the body is held').toHaveCount(0);
    await late.release();
    await expect.poll(late.read, 'its body was read after the release').toBe(1);
    await expect(heading(page)).toHaveText(W.title('Lerato', 'Mokoena'));
    await expect(page.getByText(FORM_LINE, { exact: true })).toBeVisible();
    await expect(sliders(page), 'its form').toHaveCount(FORM.criteria.length);
    await expect(submit(page)).toHaveCount(1);
    await expect(anyW12(page)).toHaveCount(0);
    expect(guest.gets().map((g) => g.token), 'one GET').toEqual([T.a]);
    expect(guest.posts(), 'no POST').toEqual([]);
  });
});

// ================================================================ AC-5
test.describe('AC-5 Nothing of A shows at any moment', () => {
  test('AC-5 A late before-start answer let go while link B\'s own GET is still held: from the moment B is opened until B\'s form has drawn, the page never shows A\'s W-12 or A\'s name, line or time', async ({ page, guest }) => {
    guest.add(T.a, withOpen(BEFORE, false));
    guest.add(T.b, FORM);
    const late = await holdBody(page, T.a);
    const slowB = await holdFirstGet(page, T.b);
    await openLate(page, guest, late);
    const watcher = await watchNever(page, { texts: [BEFORE_LINE, 'Bongani', 'Mthembu', 'Fleet controller', '10:00', '17 Nov 2026'], html: ['Bongani', 'Mthembu', 'Fleet controller'], w12: true });
    await switchTo(page, T.b);
    await slowB.arrived;
    await late.release();
    await expect.poll(late.read, 'link A\'s body was read while B\'s GET is held').toBe(1);
    await page.waitForTimeout(1_000);
    slowB.release();
    await expect(heading(page)).toHaveText(W.title('Lerato', 'Mokoena'));
    await expect(sliders(page)).toHaveCount(FORM.criteria.length);
    await page.waitForTimeout(300);
    expect(await watcher.seen(), 'from B opened until B drew: never A\'s W-12, name, line or time').toEqual([]);
    expect(guest.gets().map((g) => g.token), 'exactly one GET for each link').toEqual([T.a, T.b]);
    expect(guest.posts(), 'no POST').toEqual([]);
  });

  test('AC-5 A late form answer let go while link B\'s own GET is still held: from the moment B is opened until B\'s W-12 has drawn, the page never shows A\'s form (slider, Decision, Notes, Submit feedback) or A\'s name, line or time', async ({ page, guest }) => {
    guest.add(T.a, FORM);
    guest.add(T.b, withOpen(BEFORE, false));
    const late = await holdBody(page, T.a);
    const slowB = await holdFirstGet(page, T.b);
    await openLate(page, guest, late);
    const watcher = await watchNever(page, { texts: [FORM_LINE, 'Lerato', 'Mokoena', 'Warehouse supervisor', '5 Nov 2026', 'Teamwork', 'Reliability'], html: ['Lerato', 'Mokoena', 'Warehouse supervisor'], form: true });
    await switchTo(page, T.b);
    await slowB.arrived;
    await late.release();
    await expect.poll(late.read, 'link A\'s body was read while B\'s GET is held').toBe(1);
    await page.waitForTimeout(1_000);
    slowB.release();
    await expect(page.getByText(BEFORE_W12, { exact: true })).toBeVisible();
    await page.waitForTimeout(300);
    expect(await watcher.seen(), 'from B opened until B drew: never A\'s form, name, line or time').toEqual([]);
    expect(guest.gets().map((g) => g.token), 'exactly one GET for each link').toEqual([T.a, T.b]);
    expect(guest.posts(), 'no POST').toEqual([]);
  });
});

// ================================================================ AC-6 Phone (390 only)
test.describe('AC-6 Phone', () => {
  test.beforeEach(() => test.skip(!phone(), 'At 390 wide (AC-6).'));

  test('AC-6 At 390 wide, at the end of AC-1: B\'s title is visible, not clipped and not under anything, Submit feedback is reachable by scrolling and visible, and the page does not scroll sideways', async ({ page, guest }) => {
    await lateBeforeUnderForm(page, guest);
    await expectWhole(page, heading(page), 'B\'s title');
    await expectWhole(page, submit(page), 'B\'s Submit feedback');
    await expectNoSidewaysScroll(page);
  });

  test('AC-6 At 390 wide, at the end of AC-2: B\'s title and B\'s whole W-12 are visible, not clipped and not under anything, and the page does not scroll sideways', async ({ page, guest }) => {
    await lateFormUnderBefore(page, guest);
    await expectWhole(page, heading(page), 'B\'s title');
    await expectWhole(page, page.locator('.pp-section-message').filter({ hasText: BEFORE_W12 }), 'B\'s W-12 message');
    await expectWhole(page, page.getByText(BEFORE_W12, { exact: true }), 'B\'s W-12 words');
    await expectNoSidewaysScroll(page);
  });

  for (const [label, broken] of BROKEN_A) {
    test(`AC-6 At 390 wide, at the end of AC-3 ${label}: B's title is visible, not clipped and not under anything, Submit feedback is reachable by scrolling and visible, and the page does not scroll sideways`, async ({ page, guest }) => {
      await lateBrokenUnderForm(page, guest, broken);
      await expectWhole(page, heading(page), 'B\'s title');
      await expectWhole(page, submit(page), 'B\'s Submit feedback');
      await expectNoSidewaysScroll(page);
    });
  }
});
