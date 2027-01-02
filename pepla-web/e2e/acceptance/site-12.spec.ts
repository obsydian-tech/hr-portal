import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test } from './support/fixtures';
import { COGNITO, SIGNED_IN_MARKERS, apiPatterns, logIn, pathOf } from './support/site-01/public-site';
import { deviceOf, sleep } from './support/site-08/kit';
import { checkEnding, checkMotion, checkPageParity, checkPageWords, checkSections, checkSubmenu, checkTop, type Env } from './support/site-08/learn-page';
import { BANNED, DEMOS, type ByHand, KIT_REF, ROUTE, TABS, TAB_IDS, animationParity, axeStates, bannedIn, checkDemo, checkHeroCard, compareRegion, headingTexts, kitHeadings, openPair, openLeave, orderFacts, leaveSpec, reducedDemos, restoreKitRef, sectionFacts, sidewaysScroll, stillDemos, tapInNormalMotion, useKitRef, using, visibleUnderBars, wholePageWords, OMIT } from './support/site-12/page';
import { builtSite, htmlText, prerenderedFile, readText, serveStatic, stop } from './support/site-12/build';
import { allowed, changedFiles, outside, refused, stripComments } from './support/site-12/files';
import { carriesNotes } from './support/site-19/file-rules';

/**
 * SITE-12 · Learn more page: Leave Management (Jira NH-217, epic NH-202). One test per acceptance criterion, written from the card before the code.
 * Spec: /mnt/project-files/onboarding-cards/specs/SITE-12.md. Notes: ./cards/site-12.md. No backend, except the one dev test at the end (pepla-dev, after the merge).
 *
 * The page is `/product/leave`. It is judged against the design system kit screen "Leave page" (markup and preview scripts at KIT_REF,
 * see support/site-12/page.ts), through the SITE-08 page helper (support/site-08/learn-page.ts, imported and never edited) and the checks that are this page's own.
 * Each test runs at 1280 and 390 wide (AC-3 at 1440 and 390); the build is read once per run. Run with `E2E_BASE_URL` pointing at a running `ng serve`.
 */

const once = (why: string) => test.skip(test.info().project.name === 'phone-390', `Runs once, in desktop-1280: ${why}`);
/** Iggie, 18 Nov: the tab title is the page name from the kit's breadcrumb, then a middle dot, then the brand. */
const TITLE = 'Leave Management · Naleko People';
/** The dev test runs only in the pepla-dev run (playwright.config.ts picks the @pepla-dev tests there). */
const ON_DEV = process.env['ACCEPTANCE_TARGET'] === 'pepla-dev';

// Both pages are drawn the same way on every machine: no sub-pixel (LCD) text and no font hinting (SITE-02 AC-2).
test.use({ launchOptions: { args: ['--disable-lcd-text', '--font-render-hinting=none'] } });
test.beforeAll(() => { useKitRef(); });
test.afterAll(() => { restoreKitRef(); });

const envOf = (page: Page, browser: Env['browser'], baseURL: string | undefined): Env => ({ browser, baseURL: baseURL!, page });

test.describe('SITE-12 Learn more page: Leave Management', () => {
  test.beforeEach(async ({ page }) => { if (deviceOf(page) === 'desktop') await page.setViewportSize({ width: 1280, height: 900 }); });

  // ---------------------------------------------------------------- AC-1
  test('AC-1 the page is public and prerendered: 200 with no redirect, the title, no Cognito or API, site.css once, the build holds the page for JavaScript off; the other routes behave as before', async ({ page, browser, request, baseURL, signIn }) => {
    test.setTimeout(25 * 60_000);
    const env = envOf(page, browser, baseURL);
    const spec = leaveSpec(deviceOf(page));
    const res = await request.get(ROUTE, { maxRedirects: 0 });
    expect(res.status(), `GET ${ROUTE} answers 200`).toBe(200);
    expect(new URL(res.url()).pathname, `GET ${ROUTE} is not redirected`).toBe(ROUTE);

    // The first load after a (re)start of a dev server can end in a reload (the server re-optimises its dependencies and tells the page to reload), and the second load asks for site.css again:
    // the page is loaded once in a throwaway context first, so the count below is of one load (lock check SITE-11 T4: a correct page failed "site.css is requested once" on its first run after a rebuild).
    const warm = await browser.newContext({ viewport: page.viewportSize() });
    try { const w = await warm.newPage(); await w.goto(ROUTE).catch(() => undefined); await w.waitForLoadState('networkidle').catch(() => undefined); await sleep(1_500); } finally { await warm.close(); }

    // A signed-out browser opens the page. Cognito and our APIs are refused so nothing leaves the machine; the request is still seen.
    const apis = apiPatterns();
    const requests: string[] = [];
    const scripts: Array<Promise<{ url: string; text: string }>> = [];
    await page.context().route((u) => COGNITO.test(u.href) || apis.some((r) => r.test(u.href)), (route) => route.abort('blockedbyclient'));
    page.context().on('request', (r) => requests.push(r.url()));
    page.context().on('response', (r) => {
      const js = /javascript|ecmascript/.test(r.headers()['content-type'] ?? '') || /\.m?js(\?|$)/.test(new URL(r.url()).pathname);
      if (r.request().resourceType() === 'script' || js) scripts.push(r.text().then((text) => ({ url: r.url(), text }), () => ({ url: r.url(), text: '' })));
    });
    await openLeave(page);
    await page.waitForLoadState('networkidle');
    // openLeave leaves a 4s default on the page (the SITE-08 helper's stage-width probe must fail fast). Here the same page goes on to load `/` and `/nothing-here`
    // and the sign-in page, whose lazy chunks can take longer than 4s on a busy machine (lock check T1: `page.goto` timed out at 4000ms on a correct build).
    page.setDefaultTimeout(30_000);
    page.setDefaultNavigationTimeout(30_000);
    expect(pathOf(page), `${ROUTE} stays where it is, no redirect`).toBe(ROUTE);
    await expect(page, 'the tab title').toHaveTitle(TITLE);
    expect(await page.title(), 'document.title').toBe(TITLE);
    expect(await page.locator('h1').count(), 'one h1').toBe(1);
    expect(requests.filter((u) => COGNITO.test(u)), 'no request to a Cognito host').toEqual([]);
    expect(requests.filter((u) => apis.some((r) => r.test(u))), 'no request to the employees or document APIs').toEqual([]);
    expect(requests.filter((u) => /(^|\/)site\.css(\?|#|$)/.test(new URL(u).pathname)), 'site.css is requested once').toHaveLength(1);
    expect(await page.evaluate(() => Array.from(document.querySelectorAll('link[rel="stylesheet"]')).filter((l) => /(^|\/)site\.css(\?|#|$)/.test(new URL((l as HTMLLinkElement).href).pathname)).length), 'one link to site.css').toBe(1);
    const loaded = await Promise.all(scripts);
    expect(loaded.length, 'the page loaded its scripts').toBeGreaterThan(0);
    const carriers = loaded.flatMap((s) => SIGNED_IN_MARKERS.filter((m) => m !== 'Privacy notice' /* the footer's legal links use these words */).filter((m) => s.text.includes(m)).map((m) => `${new URL(s.url).pathname} holds "${m}"`));
    expect(carriers, 'no script that the page loads holds a signed-in feature marker').toEqual([]);

    // The other public routes behave as before.
    for (const path of ['/', '/nothing-here']) {
      await page.goto(path);
      await expect(logIn(page), `${path} shows the link "Log in"`).toBeVisible({ timeout: 20_000 });
      expect(pathOf(page), `${path} stays where it is`).toBe(path);
      expect(await page.locator('.pp-site-form-page--learn').count(), `${path} is not the Leave page`).toBe(0);
    }
    await signIn.open();
    await expect(signIn.heading, '/sign-in opens').toBeVisible();

    // The production build holds the page: header, one main, the h1 words and every section heading, readable with JavaScript off.
    const out = builtSite();
    const file = prerenderedFile(out.dir);
    expect(file, 'the build output holds product/leave/index.html (or product/leave.html)').toBeTruthy();
    const html = readText(file!);
    expect(html, 'the prerendered page has the tab title').toMatch(new RegExp('<title>\\s*' + TITLE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*</title>'));
    expect(html, 'the prerendered page holds the header').toMatch(/<header[\s>]/);
    expect((html.match(/<main[\s>]/g) ?? []).length, 'the prerendered page holds one main').toBe(1);
    const words = htmlText(html);
    const heads = await kitHeadings(env, spec);
    expect(heads.length, 'the kit page has headings').toBeGreaterThan(8);
    expect(heads.filter((h) => !words.includes(h)), 'the prerendered HTML holds the h1 words and every section heading of the kit page').toEqual([]);
    const { server, origin } = await serveStatic(out.dir);
    const noJs = await browser.newContext({ javaScriptEnabled: false, viewport: page.viewportSize() });
    try {
      const p = await noJs.newPage();
      const r = await p.goto(`${origin}${ROUTE}`);
      expect(r?.status(), `JavaScript off: ${ROUTE} is served as a file of the build (200)`).toBe(200);
      await expect(p.locator('header').first(), 'JavaScript off: the header is there').toBeVisible();
      await expect(p.locator('main'), 'JavaScript off: one main').toHaveCount(1);
      await expect(p.locator('h1'), 'JavaScript off: one h1').toHaveCount(1);
      const seen = await p.evaluate(headingTexts, 'body');
      expect(heads.filter((h) => !seen.includes(h)), 'JavaScript off: the h1 words and every section heading are there').toEqual([]);
    } finally { await noJs.close(); await stop(server); }
    void env;
  });

  // ---------------------------------------------------------------- AC-2
  test('AC-2 every word is the kit\'s, both ways: the page and the kit screen have the same text nodes and accessible names; no lorem, placeholder, Masked, Claude or pepla anywhere', async ({ page, browser, baseURL }) => {
    test.setTimeout(8 * 60_000);
    const env = envOf(page, browser, baseURL);
    const spec = leaveSpec(deviceOf(page));
    await checkPageWords(env, spec);
    await using(openPair(env, spec, 'frozen', { keepOmit: true }), async (p) => {
      const w = await wholePageWords(p);
      expect(w.app.texts.length, 'the page has text').toBeGreaterThan(80);
      expect(w.app.texts.filter((t) => !w.kit.texts.includes(t)), 'text on the page that is not on the kit screen').toEqual([]);
      expect(w.kit.texts.filter((t) => !w.app.texts.includes(t)), 'text on the kit screen that is not on the page').toEqual([]);
      expect(w.app.names.filter((t) => !w.kit.names.includes(t)), 'accessible names on the page that are not on the kit screen').toEqual([]);
      expect(w.kit.names.filter((t) => !w.app.names.includes(t)), 'accessible names on the kit screen that are not on the page').toEqual([]);
      expect(await bannedIn(p.app), 'no lorem, placeholder, "Masked", "Claude" or "pepla" in text, attribute, class, href or the title').toEqual([]);
      expect(await p.app.title(), 'the tab title').toBe(TITLE);
    });
    // The prerendered file too: title, attributes and text.
    if (deviceOf(page) === 'desktop') {
      const file = prerenderedFile(builtSite().dir);
      expect(file, 'the build holds the prerendered page').toBeTruthy();
      const html = readText(file!).replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<noscript[\s\S]*?<\/noscript>/gi, '');
      expect(html.match(BANNED) ?? [], 'no lorem, placeholder, "Masked", "Claude" or "pepla" in the prerendered page').toEqual([]);
    }
  });

  // ---------------------------------------------------------------- AC-3
  test('AC-3 parity with the kit page: the whole page and the footer, motion frozen, demos on their first step: every box within 1px, at most 1% of pixels differ', async ({ page, browser, baseURL }) => {
    test.setTimeout(10 * 60_000);
    const d = deviceOf(page);
    if (d === 'desktop') await page.setViewportSize({ width: 1440, height: 900 });
    const env = envOf(page, browser, baseURL);
    const spec = leaveSpec(d);
    await checkPageParity(env, spec);
    await using(openPair(env, spec, 'frozen'), (p) => compareRegion(p, `${spec.name}, whole page`, '[data-s12-root]', '[data-s12-root]', { skip: OMIT, hide: OMIT, skipRoot: true }));
    await using(openPair(env, spec, 'frozen', { keepOmit: true }), (p) => compareRegion(p, `${spec.name}, footer`, 'footer.pp-site-footer', 'footer.pp-site-footer'));
    // The same 1% rule on each part of the page apart (lock check SITE-09: a tinted lead is 0.5% of a whole page and passed): the page top, the sub-menu and the ending.
    // Each demo has its own picture in AC-6 to AC-10.
    await using(openPair(env, spec, 'frozen'), async (p) => {
      for (const [label, sel] of [['page top', 'section.pp-site-form-page--learn'], ['sub-menu', 'nav.pp-site-subnav'], ['Ask Batsi', 'section.pp-site-batsi'], ['trust strip', 'section.pp-site-strip'], ['Works together with', 'section.pp-site-related'], ['questions', 'section.pp-site-faq'], ['closing band', 'section.pp-site-band']] as const) {
        await compareRegion(p, `${spec.name}, ${label}`, sel, sel);
      }
    });
  });

  // ---------------------------------------------------------------- AC-4
  test('AC-4 page top and hero card: breadcrumb, h1 with its shine line, lead, buttons and pills as the kit (no rings on this page); the hero card loops as the kit does, every step within 250ms, without a jump, last step under data-site-still', async ({ page, browser, baseURL }) => {
    test.setTimeout(8 * 60_000);
    const env = envOf(page, browser, baseURL);
    const spec = leaveSpec(deviceOf(page));
    await checkTop(env, spec);
    await checkHeroCard(env, spec);
  });

  // ---------------------------------------------------------------- AC-5
  test('AC-5 sub-menu and sections: five tabs in order, each scrolls to its section, scrolling sets the current tab; the ids are as listed; the ending, closing band and footer follow in the kit\'s order', async ({ page, browser, baseURL }) => {
    test.setTimeout(10 * 60_000);
    const env = envOf(page, browser, baseURL);
    const spec = leaveSpec(deviceOf(page));
    // Demos stay on their first step (a view that never reports), and the page is opened under prefers-reduced-motion so the sub-menu's scroll is instant (the kit's own rule):
    // the helper's tap check otherwise scrolls smoothly past all four demos, and on a busy machine the smooth scroll starts late, the kit's 180ms settle re-aims it in the middle
    // of the animation and the page ends somewhere else (seen on the kit's own script, 4 runs in 5 at load 5; SITE-09 lock check, AC-5). Smooth scrolling of the shared
    // sub-menu is SITE-08 AC-4's.
    const instant = leaveSpec(deviceOf(page), async (pg) => { await pg.emulateMedia({ reducedMotion: 'reduce' }); await openLeave(pg); await pg.evaluate(async () => { await document.fonts.ready; window.dispatchEvent(new Event('resize')); }); await sleep(150); });
    // The ids and tabs first, by name (SITE-12 writer: a section id left with the kit's suffix, `types-lead`, failed the helper below with a TypeError and no name).
    await using(openPair(env, spec, 'frozen'), async ({ app }) => {
      const facts = await app.evaluate(sectionFacts, [...TAB_IDS, 'demo']);
      expect(facts.filter((f) => f.count !== 1).map((f) => `#${f.id} found ${f.count} times`), 'each section id is on the page once, exactly as listed (no kit suffix such as -lead)').toEqual([]);
    });
    await checkSubmenu(env, instant, { deaf: true });
    // The smooth path, in normal motion (lock check T7).
    await tapInNormalMotion(env, spec);
    await checkSections(env, spec);
    await checkEnding(env, spec); // the questions (open one, the others close, keyboard) and the chips on a live page: lock check T6, a dead question list passed everything else
    await using(openPair(env, spec, 'frozen', { keepOmit: true }), async ({ app, kit }) => {
      const tabs = await app.evaluate(() => Array.from(document.querySelectorAll('nav[aria-label="On this page"] .pp-site-subnav__link')).map((a) => `${(a.textContent ?? '').trim()}>${a.getAttribute('href')}`));
      expect(tabs, 'the tabs, in order, each pointing at its section').toEqual(TABS.map((t, i) => `${t}>#${TAB_IDS[i]}`));
      const facts = await app.evaluate(sectionFacts, [...TAB_IDS, 'demo']);
      expect(facts.filter((f) => f.count !== 1), 'each section id is on the page once, exactly as listed').toEqual([]);
      expect(facts.filter((f) => !f.named || !f.name), 'each section is named by a heading inside it').toEqual([]);
      expect(facts.map((f) => f.id), 'the section ids').toEqual([...TAB_IDS, 'demo']);
      expect(facts.at(-1)!.tag, 'the closing band #demo is a section').toBe('section');
      const appOrder = await app.evaluate(orderFacts), kitOrder = await kit.evaluate(orderFacts);
      expect(appOrder.map((o) => o.replace(/#.*$/, '')), 'page top, sub-menu, four demos, Ask Batsi, strip, related, questions, closing band, footer follow in the kit\'s order').toEqual(kitOrder.map((o) => o.replace(/#.*$/, '')));
      expect(appOrder.filter((o) => /#/.test(o) && o.split('#')[1]).map((o) => o.split('#')[1]), 'the ids of the sections in that order').toEqual(kitOrder.filter((o) => o.split('#')[1]).map((o) => o.split('#')[1]));
    });
  });

  // ---------------------------------------------------------------- AC-6 to AC-9
  const sec = (id: string) => `[id="${id}"]`;
  const onTexts = (p: Page, id: string) => p.evaluate((s) => Array.from(document.querySelectorAll(`${s} .pp-site-state__item--on`)).map((e) => (e.textContent ?? '').replace(/\s+/g, ' ').trim()), sec(id));
  const count = (p: Page, css: string) => p.evaluate((c) => document.querySelectorAll(c).length, css);

  const txt = (p: Page, css: string) => p.evaluate((c) => Array.from(document.querySelectorAll(c)).map((e) => (e.textContent ?? '').replace(/\s+/g, ' ').trim()), css);

  // What each demo says at the end of its run (the kit's last step): read after the run on a live page (AC-6 to AC-9) and with data-site-still (AC-10, lock check SITE-09 T3).
  const demoTest: Record<string, ((p: Page) => Promise<void>) | undefined> = {
    types: async (p) => {
      expect(await txt(p, '[id="types"] .pp-site-demo__row-name'), 'the four BCEA leave types, then the company type').toEqual(['Annual leave', 'Sick leave', 'Family responsibility leave', 'Maternity leave', 'Study leave']);
      expect(await count(p, '[id="types"] .pp-site-demo__row:not(.pp-site-step--in)'), 'every row has arrived').toBe(0);
      expect(await txt(p, '[id="types"] .pp-site-demo__row--brand .pp-site-demo__row-note'), 'the company type was added by Jane Smith').toEqual(['Added by Jane Smith · 5 days a year']);
      expect(await count(p, '[id="types"] .pp-site-demo__again.pp-site-demo__again--in'), 'Play again is offered').toBe(1);
    },
    req: async (p) => {
      expect(await count(p, '[id="requests"] .pp-site-request__field.pp-site-request__field--set'), 'Leave type, From and To are filled').toBe(3);
      expect(await count(p, '[id="requests"] .pp-site-request__field--on'), 'no field is still being filled').toBe(0);
      expect(await txt(p, '[id="requests"] .pp-site-request__count.pp-site-request__count--on'), 'the working days are counted').toEqual(['4 working days. 16 Dec is a public holiday and is not counted.']);
      expect(await p.evaluate(() => (document.querySelector('[id="requests"] .pp-site-request__submit') as HTMLButtonElement).disabled), 'Submit request has been pressed (it cannot be pressed again)').toBe(true);
      expect(await txt(p, '[id="requests"] .pp-site-request__toast.pp-site-request__toast--on'), 'the request is sent').toEqual(['Request sent to the line manager.']);
      expect(await count(p, '[id="requests"] .pp-site-demo__again.pp-site-demo__again--in'), 'Play again is offered').toBe(1);
    },
    appr: async (p) => {
      expect((await onTexts(p, 'approvals')).join(' | '), 'the request says Approved').toBe('Approved');
      expect(await txt(p, '[id="approvals"] .pp-site-suggest.pp-site-step--in .pp-site-suggest__text'), 'Batsi sent the reminder').toEqual(['Batsi. Waiting 1 day. Reminder sent to the line manager.']);
      expect(await count(p, '[id="approvals"] .pp-site-approval__decide--done'), 'the line manager has approved').toBe(1);
      expect(await txt(p, '[id="approvals"] .pp-site-approval__accepted'), 'who approved, and when').toEqual(['Approved by the line manager, 10:05']);
      expect(await txt(p, '[id="approvals"] .pp-site-approval__log.pp-site-step--in'), 'the approval is logged').toEqual(['Logged: annual leave approved, 4 days deducted']);
      expect(await count(p, '[id="approvals"] .pp-site-demo__again.pp-site-demo__again--in'), 'Play again is offered').toBe(1);
    },
    bal: async (p) => {
      expect(await p.evaluate(() => Array.from(document.querySelectorAll('[id="balances"] .pp-site-calendar__day--approved')).map((e) => e.getAttribute('data-d'))), 'the four working days are approved on the calendar: 14, 15, 17 and 18 Dec').toEqual(['14', '15', '17', '18']);
      expect(await count(p, '[id="balances"] .pp-site-calendar__day--requested'), 'no day is still only requested').toBe(0);
      const lines = await p.evaluate(() => Array.from(document.querySelectorAll('[id="balances"] .pp-site-balance__line')).map((l) => `${(l.firstElementChild?.textContent ?? '').trim()}: ${(l.querySelector('.pp-site-balance__num > span:first-child')?.textContent ?? '').trim()}`));
      expect(lines, 'annual leave has counted down to 11 days; sick leave stays 28 days and family responsibility 3 days').toEqual(['John Doe · Annual leave: 11 days', 'Sick leave: 28 days', 'Family responsibility: 3 days']);
      expect(await count(p, '[id="balances"] .pp-site-balance__num--flash'), 'the annual leave number has flashed').toBe(1);
      expect(Number(await p.evaluate(() => (document.querySelector('[id="balances"] .pp-site-balance__fill') as HTMLElement).style.getPropertyValue('--_fill'))), 'the bar shows 11 of 15 days').toBeCloseTo(11 / 15, 3);
      expect(await count(p, '[id="balances"] .pp-site-demo__again.pp-site-demo__again--in'), 'Play again is offered').toBe(1);
    },
  };
  // A click on the demo's own control part way through a replay, on both pages (AC-7, AC-8): what the kit does is the rule, and what it leaves is spelled out.
  const ends = (state: string, extra: (p: Page, sc: string) => Promise<void>) => async (p: Page, sc: string) => {
    expect((await p.evaluate((x) => Array.from(document.querySelectorAll(`${x} .pp-site-demo__top .pp-site-state__item--on`)).map((e) => (e.textContent ?? '').trim()), sc)).join(' | '), `after the click the request says ${state}`).toBe(state);
    await extra(p, sc);
  };
  const hand: Record<string, readonly ByHand[] | undefined> = {
    req: [{ at: 1_500, sel: '.pp-site-request__submit', ms: 4_500, label: 'Submit request pressed by hand 1.5s in: sent at once, the run stops', after: async (p, sc) => {
      expect(await p.evaluate((x) => (document.querySelector(`${x} .pp-site-request__submit`) as HTMLButtonElement).disabled, sc), 'Submit request pressed by hand: the request is sent').toBe(true);
      expect(await p.evaluate((x) => document.querySelectorAll(`${x} .pp-site-request__toast--on`).length, sc), 'Submit request pressed by hand: "Request sent to the line manager." shows').toBe(1);
    } }],
    appr: [
      { at: 3_000, sel: '.pp-site-approval__decide .pp-button--primary', ms: 6_500, label: 'Approve pressed by hand 3s in: approved 0.3s later, the run stops', after: ends('Approved', async (p, sc) => {
        expect(await p.evaluate((x) => document.querySelectorAll(`${x} .pp-site-approval__decide--done`).length, sc), 'Approve by hand: approved').toBe(1);
      }) },
      { at: 3_000, sel: '.pp-site-approval__decide .pp-button--default', ms: 6_500, label: 'Decline pressed by hand 3s in: declined with a reason, both buttons off, the run stops', after: ends('Declined with a reason', async (p, sc) => {
        expect(await p.evaluate((x) => Array.from(document.querySelectorAll(`${x} .pp-site-approval__decide button`)).map((b) => (b as HTMLButtonElement).disabled), sc), 'Decline by hand: Approve and Decline are both off').toEqual([true, true]);
        expect(await p.evaluate((x) => document.querySelectorAll(`${x} .pp-site-approval__decide--done`).length, sc), 'Decline by hand: nothing is approved').toBe(0);
      }) },
    ],
  };

  for (const d of DEMOS) {
    test(`AC-${d.ac} ${d.id}: the visible states in the kit script's sequence each within 250ms, starts once in view, Play again replays from the first step and keeps focus, first and last step match the kit's markup${hand[d.key] ? ', the demo\'s own buttons answer a click as the kit\'s do' : ''}`, async ({ page, browser, baseURL }) => {
      test.setTimeout(12 * 60_000);
      const env = envOf(page, browser, baseURL);
      const spec = leaveSpec(deviceOf(page));
      await checkDemo(env, spec, d, { byHand: hand[d.key], after: (app) => demoTest[d.key]!(app) });
    });
  }

  // ---------------------------------------------------------------- AC-10
  test('AC-10 motion, phone, accessibility: the SITE-08 motion rules hold on the page; under reduced motion every demo, the hero card and Ask Batsi keep the kit\'s timings and nothing slides; under data-site-still every demo shows its end state and nothing loops; at 390 nothing is under the header or sub-menu and nothing scrolls sideways; axe finds nothing with each demo on its first and last step and one question open; one h1', async ({ page, browser, baseURL }) => {
    test.setTimeout(20 * 60_000);
    const d = deviceOf(page);
    const env = envOf(page, browser, baseURL);
    const spec = leaveSpec(d);
    // The phone header's menu button (the shared site header, not this page) changes its colour with a transition when the header changes state, from the first paint;
    // SITE-08's colour allowance names `pp-button` first and the burger's first class is its own, so the helper counts it. It is switched off in this one check, in the
    // page's open step: this card does not own the header. (Raised in the notes: the helper's allowance should take the burger.)
    const noBurgerFade = leaveSpec(d, async (pg) => {
      await pg.addInitScript(() => { const add = () => { const st = document.createElement('style'); st.textContent = '.pp-site-header__burger{transition:none!important}'; (document.head ?? document.documentElement).appendChild(st); }; if (document.documentElement) add(); else document.addEventListener('readystatechange', add, { once: true }); });
      await openLeave(pg);
    });
    await checkMotion(env, noBurgerFade);
    // Reduced motion: every demo keeps playing at the kit's timings (the Iggie rule, design system #49), the hero card and Ask Batsi too, and no script slides anything.
    await reducedDemos(env, spec);
    // Every fade, bar, light and drift starts as the kit's does, with the kit's duration, in normal motion and under reduced motion (lock check T6).
    await animationParity(env, spec, false);
    await animationParity(env, spec, true);
    // data-site-still: every demo shows the end state of its run (the facts AC-6 to AC-9 read, and the kit's own end state), and nothing loops (the hero card is judged in AC-4).
    await stillDemos(env, spec, (app, demo) => demoTest[demo.key]!(app));
    // No sideways scroll at either width; at 390 every heading and button is visible and not under the header or the sub-menu.
    await using(openPair(env, spec, 'frozen'), async ({ app }) => {
      const s = await sidewaysScroll(app, env.page.viewportSize()!.width);
      expect(s.doc, 'the page has no sideways scroll').toBeLessThanOrEqual(0);
      expect(s.body, 'the body has no sideways scroll').toBeLessThanOrEqual(0);
      expect(await app.locator('h1').count(), 'one h1').toBe(1);
      if (d === 'phone') expect(await visibleUnderBars(app), 'every heading and button is visible and not under the header or the sub-menu').toEqual([]);
    });
    const ax = await axeStates(env, spec);
    expect(ax.first, 'axe (wcag2a, wcag2aa) finds no violation with every demo on its first step and one question open').toEqual([]);
    expect(ax.open, 'one question is open').toBe(1);
    expect(ax.last, 'axe (wcag2a, wcag2aa) finds no violation with every demo on its last step and one question open').toEqual([]);
  });

  // ---------------------------------------------------------------- AC-11
  test('AC-11 nothing else changes: only the site, the public pages, the two route files and the site tests; /sign-in and /hr load no site code; verify-public-names passes on the build', async ({ page, signIn, hr }) => {
    once('reads the repository, the build and the pages once');
    test.setTimeout(20 * 60_000);
    // The rule itself, on tables: what a builder's pull request may change, and what is always refused.
    const builder = ['src/app/ds/site/learn/leave/leave.page.ts', 'src/app/ds/site/learn/leave/leave.card.ts', 'src/app/ds/site/learn/leave/site-request.ts', 'src/app/ds/site/learn/leave/site-calendar.ts', 'src/app/ds/site/learn/leave/site-balance.ts', 'src/app/ds/site/learn/content/leave.ts', 'src/app/ds/site/learn/leave/leave.page.spec.ts', 'src/app/features/public/leave-page.ts', 'src/app/site.routes.ts', 'src/app/app.routes.server.ts', 'e2e/acceptance/site-12.spec.ts', 'e2e/acceptance/support/site-12/page.ts', 'e2e/acceptance/cards/site-12.md', 'e2e/acceptance/site-13.spec.ts'];
    expect(outside(builder), 'the rule accepts a plausible builder file set').toEqual([]);
    const never = ['src/app/ds/all.ts', 'src/app/features/hr/hr-shell.ts', 'src/app/features/sign-in/sign-in.ts', 'src/app/core/auth.ts', 'src/app/app.routes.ts', 'src/app/ds/README.md', 'src/app/ds/site/../../core/auth.ts', 'src/app/site.routes.tsx', 'package.json', 'angular.json', 'src/styles.css', 'src/styles/design-system/site.css', 'scripts/verify-public-names.mjs', 'e2e/acceptance/onb-09.spec.ts', 'e2e/acceptance/.output/.last-run.json', 'e2e/acceptance/support/site-12', 'e2e/acceptance/site-1.spec.ts', 'e2e/acceptance/site-012.spec.ts', 'e2e/acceptance/cards/site-12.md.bak', 'src/app/features/publicity/x.ts'];
    expect(outside(never).length, 'the rule refuses every path of the must-reject table').toBe(never.length);
    expect(never.filter((f) => allowed(f) && !refused(f) && !/\.\./.test(f)), 'none of them is in the allow-list unless a refusal catches it').toEqual([]);
    // The state of the repository, whatever the diff: the page is built (no skip here, so develop fails this).
    const web = join(__dirname, '..', '..');
    const dir = join(web, 'src', 'app', 'ds', 'site', 'learn', 'leave');
    const built = existsSync(dir) ? readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter((f) => /\.ts$/.test(f) && !/\.spec\.ts$/.test(f)) : [];
    expect(built.length, 'src/app/ds/site/learn/leave/ holds at least one .ts file that is not a spec (the page is built there)').toBeGreaterThan(0);
    const routes = stripComments(readFileSync(join(web, 'src', 'app', 'site.routes.ts'), 'utf8'));
    expect(routes, 'site.routes.ts holds a lazy product/leave route that loads the site stylesheet').toMatch(/path:\s*'product\/leave'[^}]*loadComponent[^}]*canActivate:\s*\[\s*siteStyles\s*\]|path:\s*'product\/leave'[^}]*canActivate:\s*\[\s*siteStyles\s*\][^}]*loadComponent/);
    const server = stripComments(readFileSync(join(web, 'src', 'app', 'app.routes.server.ts'), 'utf8'));
    expect(server, 'app.routes.server.ts prerenders product/leave').toMatch(/path:\s*'product\/leave'\s*,\s*renderMode:\s*RenderMode\.Prerender/);
    // Signed-in pages load no site code.
    const loaded: Array<Promise<{ url: string; text: string }>> = [];
    page.context().on('response', (r) => {
      const js = /javascript|ecmascript/.test(r.headers()['content-type'] ?? '') || /\.m?js(\?|$)/.test(new URL(r.url()).pathname);
      if (r.request().resourceType() === 'script' || js) loaded.push(r.text().then((text) => ({ url: r.url(), text }), () => ({ url: r.url(), text: '' })));
    });
    const carriers = async (where: string) => (await Promise.all(loaded.splice(0))).filter((x) => /pp-site-|ppSite|PpSite|DemoClock/.test(x.text)).map((x) => `${where}: ${new URL(x.url).pathname}`);
    await signIn.open();
    await page.waitForLoadState('networkidle');
    expect(await carriers('/sign-in'), 'no script that /sign-in loads holds site code').toEqual([]);
    await signIn.signInAs(hr);
    await expect(page).toHaveURL(/\/hr$/, { timeout: 20_000 });
    await page.waitForLoadState('networkidle');
    expect(await carriers('/hr'), 'no script that /hr loads holds site code').toEqual([]);
    // verify-public-names on the build (it also ran as the postbuild step).
    const out = builtSite();
    const v = spawnSync('node', ['scripts/verify-public-names.mjs', out.dir], { cwd: web, encoding: 'utf8' });
    expect(v.status, `verify-public-names passes on the build: ${v.stdout}${v.stderr}`).toBe(0);
    expect(prerenderedFile(out.dir), 'and the build it checked holds the Leave page').toBeTruthy();
    // The file rule: only when this pull request changes a file of this card (another card's pull request has nothing to judge here).
    const changed = changedFiles();
    test.skip(!carriesNotes('site-12', changed), 'this pull request changes none of the Leave page\'s files');
    test.skip(changed.includes('e2e/acceptance/nh-396-page.spec.ts'), 'NH-396 step C\'s pull request, which leads this page\'s "Get started" to the sign-up page');
    expect(outside(changed), 'this card changes only the site, the public pages, the two route files and the site tests').toEqual([]);
    expect(changed.filter(refused), 'ds/all.ts and the signed-in features are untouched').toEqual([]);
  });

  // ---------------------------------------------------------------- dev test (spec decision 6: one, after the merge)
  test('DEV after the merge, on the pepla-dev web address: /product/leave answers 200 with no redirect, has the tab title, one h1 with the kit\'s words and every section heading, and no console errors, at 1280 and 390 @pepla-dev', async ({ page, browser, request, baseURL }) => {
    const host = new URL(baseURL!).hostname;
    test.skip(!ON_DEV || /^(localhost|127\.0\.0\.1)$/.test(host), 'judged only after the merge, on the pepla-dev web address (not ng serve)');
    test.setTimeout(5 * 60_000);
    // What the stand-ins before the merge cannot show: that the dev site's hosting serves the prerendered page at its own address (not the app shell, not a redirect, not the not-found page).
    const res = await request.get(ROUTE, { maxRedirects: 0 });
    expect(res.status(), `GET ${ROUTE} on pepla-dev answers 200`).toBe(200);
    expect(new URL(res.url()).pathname, `GET ${ROUTE} on pepla-dev is not redirected`).toBe(ROUTE);
    expect(await res.text(), `the HTML pepla-dev serves for ${ROUTE} is the prerendered page (it holds the tab title)`).toContain(`<title>${TITLE}</title>`);
    const errors: string[] = [];
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push(e.message));
    const r = await page.goto(ROUTE);
    expect(r?.status(), `${ROUTE} opens on pepla-dev`).toBe(200);
    await page.waitForLoadState('networkidle');
    expect(pathOf(page), `${ROUTE} stays where it is on pepla-dev`).toBe(ROUTE);
    await expect(page, 'the tab title on pepla-dev').toHaveTitle(TITLE);
    await expect(page.locator('h1'), 'one h1 on pepla-dev').toHaveCount(1);
    const heads = await kitHeadings(envOf(page, browser, baseURL), leaveSpec(deviceOf(page)));
    expect(heads.length, 'the kit page has headings').toBeGreaterThan(8);
    const seen = await page.evaluate(headingTexts, 'body');
    // At 390 the kit page starts with the menu sheet's two group headings ("Product", "More"), which the real page also holds but after the main content, so the kit's h1 is the first heading that is not one of them.
    const kitH1 = heads.find((h) => h !== 'Product' && h !== 'More')!;
    expect(seen[0], 'on pepla-dev the h1 has the kit\'s words').toBe(kitH1);
    expect(heads.filter((h) => !seen.includes(h)), 'on pepla-dev the h1 has the kit\'s words and every section heading of the kit page is there').toEqual([]);
    expect(errors, 'no console errors on pepla-dev').toEqual([]);
  });
});
void sleep; void KIT_REF; void TITLE;
