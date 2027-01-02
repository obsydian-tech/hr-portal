import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { ON_DEV, expect, test } from './support/fixtures';
import { COGNITO, SIGNED_IN_MARKERS, apiPatterns, logIn, pathOf } from './support/site-01/public-site';
import { deviceOf, sleep } from './support/site-08/kit';
import { checkEnding, checkMotion, checkPageParity, checkPageWords, checkSections, checkSubmenu, checkTop, type Env } from './support/site-08/learn-page';
import { BANNED, DEMOS, KIT_REF, ROUTE, TABS, TAB_IDS, animationParity, axeStates, bannedIn, checkDemo, checkHeroCard, compareRegion, headingTexts, kitHeadings, openPair, openSecurity, orderFacts, securitySpec, reducedDemos, restoreKitRef, sectionFacts, sidewaysScroll, stillDemos, tapInNormalMotion, useKitRef, using, visibleUnderBars, wholePageWords, OMIT } from './support/site-13/page';
import { builtSite, htmlText, prerenderedFile, readText, serveStatic, stop } from './support/site-13/build';
import { allowed, changedFiles, outside, refused, stripComments } from './support/site-13/files';
import { carriesNotes } from './support/site-19/file-rules';

/**
 * SITE-13 · Learn more page: Security and POPIA (Jira NH-218, epic NH-202). One test per acceptance criterion, written from the card before the code.
 * Spec: /mnt/project-files/onboarding-cards/specs/SITE-13.md (rechecked 5 Dec). Notes: ./cards/site-13.md. No backend, except the one dev test at the end.
 *
 * The page is `/trust` (spec decision 1). It is judged against the design system kit screen "Security page" (markup and preview scripts at KIT_REF,
 * see support/site-13/page.ts), through the SITE-08 page helper (support/site-08/learn-page.ts, imported and never edited) and the checks that are this page's own.
 * Each test runs at 1280 and 390 wide (AC-3 at 1440 and 390); the build is read once per run. Run with `E2E_BASE_URL` pointing at a running `ng serve`.
 * The page's claims (all data in South Africa, CSV export, API and MCP writes in the queue, and the rest in the spec's "Claims to check before go-live") are the kit's
 * approved words and are tested as words only, never as true: they are NH-207 items for Iggie.
 */

const once = (why: string) => test.skip(test.info().project.name === 'phone-390', `Runs once, in desktop-1280: ${why}`);
/** Iggie, 18 Nov: the tab title is the page name from the kit's breadcrumb, then a middle dot, then the brand (spec decision 2: the approved page's own title). */
const TITLE = 'Security and POPIA · Naleko People';

// Both pages are drawn the same way on every machine: no sub-pixel (LCD) text and no font hinting (SITE-02 AC-2).
test.use({ launchOptions: { args: ['--disable-lcd-text', '--font-render-hinting=none'] } });
test.beforeAll(() => { useKitRef(); });
test.afterAll(() => { restoreKitRef(); });

const envOf = (page: Page, browser: Env['browser'], baseURL: string | undefined): Env => ({ browser, baseURL: baseURL!, page });

test.describe('SITE-13 Learn more page: Security and POPIA', () => {
  test.beforeEach(async ({ page }) => { if (deviceOf(page) === 'desktop') await page.setViewportSize({ width: 1280, height: 900 }); });

  // ---------------------------------------------------------------- AC-1
  test('AC-1 the page is public and prerendered: 200 with no redirect, the title, no Cognito or API, site.css once, the build holds the page for JavaScript off; the other routes behave as before', async ({ page, browser, request, baseURL, signIn }) => {
    test.setTimeout(25 * 60_000);
    const env = envOf(page, browser, baseURL);
    const spec = securitySpec(deviceOf(page));
    const res = await request.get(ROUTE, { maxRedirects: 0 });
    expect(res.status(), `GET ${ROUTE} answers 200`).toBe(200);
    expect(new URL(res.url()).pathname, `GET ${ROUTE} is not redirected`).toBe(ROUTE);

    // The first load after a (re)start of a dev server can end in a reload (the server re-optimises its dependencies and tells the page to reload), and the second load asks for site.css again:
    // the page is loaded once in a throwaway context first, so the count below is of one load (SITE-11 lock check T4: a correct page failed "site.css is requested once" on its first run after a rebuild).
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
    await openSecurity(page);
    await page.waitForLoadState('networkidle');
    // openSecurity leaves a 4s default on the page (the SITE-08 helper's stage-width probe must fail fast). Here the same page goes on to load `/` and `/nothing-here`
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
      expect(await page.locator('.pp-site-form-page--learn').count(), `${path} is not the Security page`).toBe(0);
    }
    await signIn.open();
    await expect(signIn.heading, '/sign-in opens').toBeVisible();

    // The production build holds the page: header, one main, the h1 words and every section heading, readable with JavaScript off.
    const out = builtSite();
    const file = prerenderedFile(out.dir);
    expect(file, 'the build output holds trust/index.html (or trust.html)').toBeTruthy();
    const html = readText(file!);
    expect(html, 'the prerendered page has the tab title').toMatch(new RegExp('<title>\\s*' + TITLE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*</title>'));
    expect(html, 'the prerendered page holds the header').toMatch(/<header[\s>]/);
    expect((html.match(/<main[\s>]/g) ?? []).length, 'the prerendered page holds one main').toBe(1);
    const words = htmlText(html);
    const heads = await kitHeadings(env, spec);
    expect(heads.length, 'the kit page has headings').toBeGreaterThan(7);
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
    const spec = securitySpec(deviceOf(page));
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
    const spec = securitySpec(d);
    await checkPageParity(env, spec);
    await using(openPair(env, spec, 'frozen'), (p) => compareRegion(p, `${spec.name}, whole page`, '[data-s13-root]', '[data-s13-root]', { skip: OMIT, hide: OMIT, skipRoot: true }));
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
  test('AC-4 page top and hero card: breadcrumb, h1 with its shine line, lead, buttons and pills as the kit; the hero card (the audit log fills one entry at a time) loops as the kit does, every step within 250ms, without a jump, last step under data-site-still', async ({ page, browser, baseURL }) => {
    test.setTimeout(8 * 60_000);
    const env = envOf(page, browser, baseURL);
    const spec = securitySpec(deviceOf(page));
    await checkTop(env, spec);
    await checkHeroCard(env, spec);
  });

  // ---------------------------------------------------------------- AC-5
  test('AC-5 sub-menu and sections: six tabs in order, each scrolls to its section, scrolling sets the current tab; the ids are as listed; the ending, closing band and footer follow in the kit\'s order', async ({ page, browser, baseURL }) => {
    test.setTimeout(10 * 60_000);
    const env = envOf(page, browser, baseURL);
    const spec = securitySpec(deviceOf(page));
    // Demos stay on their first step (a view that never reports), and the page is opened under prefers-reduced-motion so the sub-menu's scroll is instant (the kit's own rule):
    // the helper's tap check otherwise scrolls smoothly past all five demos, and on a busy machine the smooth scroll starts late, the kit's 180ms settle re-aims it in the middle
    // of the animation and the page ends somewhere else (seen on the kit's own script, 4 runs in 5 at load 5; SITE-09 lock check, AC-5). Smooth scrolling of the shared
    // sub-menu is SITE-08 AC-4's.
    const instant = securitySpec(deviceOf(page), async (pg) => { await pg.emulateMedia({ reducedMotion: 'reduce' }); await openSecurity(pg); await pg.evaluate(async () => { await document.fonts.ready; window.dispatchEvent(new Event('resize')); }); await sleep(150); });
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
      expect(appOrder.map((o) => o.replace(/#.*$/, '')), 'page top, sub-menu, five demos, Ask Batsi, strip, related, questions, closing band, footer follow in the kit\'s order').toEqual(kitOrder.map((o) => o.replace(/#.*$/, '')));
      expect(appOrder.filter((o) => /#/.test(o) && o.split('#')[1]).map((o) => o.split('#')[1]), 'the ids of the sections in that order').toEqual(kitOrder.filter((o) => o.split('#')[1]).map((o) => o.split('#')[1]));
    });
  });

  // ---------------------------------------------------------------- AC-6 to AC-10
  const sec = (id: string) => `[id="${id}"]`;
  const onTexts = (p: Page, id: string) => p.evaluate((s) => Array.from(document.querySelectorAll(`${s} .pp-site-state__item--on`)).map((e) => (e.textContent ?? '').replace(/\s+/g, ' ').trim()), sec(id));
  const count = (p: Page, css: string) => p.evaluate((c) => document.querySelectorAll(c).length, css);
  const texts = (p: Page, css: string) => p.evaluate((c) => Array.from(document.querySelectorAll(c)).map((e) => (e.textContent ?? '').replace(/\s+/g, ' ').trim()), css);

  // What each demo says at the end of its run (the kit's last step): read after the run on a live page (AC-6 to AC-10) and with data-site-still (AC-11, lock check SITE-09 T3).
  const demoTest: Record<string, (p: Page) => Promise<void>> = {
    appr: async (p) => {
      expect(await count(p, '[id="approvals"] .pp-site-queue__item.pp-site-step--in'), 'both waiting items are in the queue (Batsi\'s reminder and the API write)').toBe(2);
      expect(await count(p, '[id="approvals"] .pp-site-queue__item--agent .pp-site-who--agent'), 'the reminder is marked as Batsi\'s').toBe(1);
      expect(await count(p, '[id="approvals"] .pp-site-approval__decide--done.pp-site-step--in'), 'Jane Smith has approved').toBe(1);
      expect(await count(p, '[id="approvals"] .pp-site-approval__log.pp-site-step--in'), 'the approval is logged').toBe(1);
      expect((await onTexts(p, 'approvals')).join(' | '), 'the reminder shows Approved').toBe('Approved');
    },
    audit: async (p) => {
      const rows = '[id="audit"] .pp-site-audit__list .pp-site-audit__row';
      expect(await count(p, rows), 'six entries have arrived').toBe(6);
      expect((await texts(p, `${rows} .pp-site-audit__time`)).every((t) => /^\d\d:\d\d$/.test(t)), 'each entry has a time').toBe(true);
      expect(await count(p, `${rows} .pp-site-who`), 'each entry says who did it').toBe(6);
      expect(await count(p, `${rows} .pp-site-who--agent`), 'two entries are Batsi\'s, the rest a person\'s').toBe(2);
      expect((await texts(p, `${rows} .pp-site-audit__what`)).filter(Boolean).length, 'each entry says what happened').toBe(6);
      expect((await texts(p, '[id="audit"] .pp-site-audit__export')).join(), 'Export to CSV is shown').toBe('Export to CSV');
      // The spec's public claim: Export to CSV is a demo control and downloads nothing on the public page (a real file would be invented data).
      const before = p.url(), pages = p.context().pages().length;
      let files = 0;
      const seen = () => { files++; };
      p.on('download', seen);
      await p.locator('[id="audit"] .pp-site-audit__export').evaluate((el) => (el as HTMLElement).click());
      await p.waitForTimeout(600);
      p.off('download', seen);
      expect(files, 'Export to CSV downloads nothing').toBe(0);
      expect(p.url(), 'Export to CSV does not leave the page').toBe(before);
      expect(p.context().pages().length, 'Export to CSV opens no window').toBe(pages);
    },
    mask: async (p) => {
      expect(await count(p, '[id="hidden-data"] .pp-site-hidden__row'), 'ID number, bank account and salary').toBe(3);
      expect(await count(p, '[id="hidden-data"] .pp-site-hidden__value--shown'), 'the ID number is hidden again').toBe(0);
      expect((await texts(p, '[id="hidden-data"] .pp-site-hidden .pp-button')).join(), 'the button offers Show again').toBe('Show');
      expect(await count(p, '[id="hidden-data"] .pp-site-hidden__log.pp-site-step--in'), 'the view is logged').toBe(1);
      expect((await texts(p, '[id="hidden-data"] .pp-site-hidden__note')).join(), 'the note says it is hidden again').toBe('Hidden again. Each Show is logged. Values hide again after 2 minutes.');
    },
    consent: async (p) => {
      expect(await count(p, '[id="consent"] .pp-site-consent--agreed'), 'John Doe has agreed to the privacy notice').toBe(1);
      expect(await count(p, '[id="consent"] .pp-site-consent__upload--locked'), 'the upload is unlocked').toBe(0);
      expect(await count(p, '[id="consent"] .pp-site-consent__log.pp-site-step--in'), 'the consent is logged').toBe(1);
      expect((await onTexts(p, 'consent')).join(' | '), 'the document is uploaded').toBe('ID document uploaded | Uploaded');
    },
    res: async (p) => {
      expect(await count(p, '[id="residency"] .pp-site-residency__dot'), 'the place has its live dot').toBe(1);
      expect((await texts(p, '[id="residency"] .pp-site-residency__pin')).join(), 'the place').toBe('South Africa');
      expect(await count(p, '[id="residency"] .pp-site-residency__row.pp-site-step--in'), 'what is stored there, three rows, all in').toBe(3);
      expect((await texts(p, '[id="residency"] .pp-site-residency__row .pp-site-status')).join(' | '), 'each stored in South Africa').toBe('South Africa | South Africa | South Africa');
    },
  };
  // A click on the demo's own control, part way through: Jane Smith approves by hand at 3.2s (the kit approves itself at 4.8s); Show is pressed by hand at 0.8s (the kit presses it at 1.6s).
  const hand = {
    appr: { at: 3_200, sel: '.pp-site-approval__decide .pp-button--primary', ms: 5_000, label: 'Approve by hand' },
    mask: { at: 800, sel: '.pp-site-hidden .pp-button', ms: 5_000, label: 'Show by hand' },
  } as const;

  for (const d of DEMOS) {
    test(`AC-${d.ac} ${d.id}: words and list, the visible states in the kit script's sequence each within 250ms, starts once in view, Play again replays from the first step, first and last step match the kit's markup`, async ({ page, browser, baseURL }) => {
      test.setTimeout(10 * 60_000);
      const env = envOf(page, browser, baseURL);
      const spec = securitySpec(deviceOf(page));
      const byHand = (hand as Record<string, { at: number; sel: string; ms: number; label: string } | undefined>)[d.key];
      await checkDemo(env, spec, d, { byHand, after: (app) => demoTest[d.key]!(app) });
    });
  }

  // ---------------------------------------------------------------- AC-11
  test('AC-11 motion, phone, accessibility: the SITE-08 motion rules hold on the page; under reduced motion every demo, the hero card and Ask Batsi keep the kit\'s timings and nothing slides; under data-site-still every demo shows its end state and nothing loops; at 390 nothing is under the header or sub-menu and nothing scrolls sideways; axe finds nothing with each demo on its first and last step and one question open; one h1', async ({ page, browser, baseURL }) => {
    test.setTimeout(20 * 60_000);
    const d = deviceOf(page);
    const env = envOf(page, browser, baseURL);
    const spec = securitySpec(d);
    // The phone header's menu button (the shared site header, not this page) changes its colour with a transition when the header changes state, from the first paint;
    // SITE-08's colour allowance names `pp-button` first and the burger's first class is its own, so the helper counts it. It is switched off in this one check, in the
    // page's open step: this card does not own the header. (Raised in the notes: the helper's allowance should take the burger.)
    const noBurgerFade = securitySpec(d, async (pg) => {
      await pg.addInitScript(() => { const add = () => { const st = document.createElement('style'); st.textContent = '.pp-site-header__burger{transition:none!important}'; (document.head ?? document.documentElement).appendChild(st); }; if (document.documentElement) add(); else document.addEventListener('readystatechange', add, { once: true }); });
      await openSecurity(pg);
    });
    await checkMotion(env, noBurgerFade);
    // Reduced motion: every demo keeps playing at the kit's timings (the Iggie rule, design system #49), the hero card and Ask Batsi too, and no script slides anything.
    await reducedDemos(env, spec);
    // Every fade, bar, light and drift starts as the kit's does, with the kit's duration, in normal motion and under reduced motion (lock check T6).
    await animationParity(env, spec, false);
    await animationParity(env, spec, true);
    // data-site-still: every demo shows the end state of its run (the facts AC-6 to AC-10 read, and the kit's own end state), and nothing loops (the hero card is judged in AC-4).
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

  // ---------------------------------------------------------------- AC-12
  test('AC-12 nothing else changes: only the site, the public pages, the two route files and the site tests; /sign-in and /hr load no site code; verify-public-names passes on the build', async ({ page, signIn, hr }) => {
    once('reads the repository, the build and the pages once');
    test.setTimeout(20 * 60_000);
    // The rule itself, on tables: what a builder's pull request may change, and what is always refused.
    const builder = ['src/app/ds/site/learn/security/security.page.ts', 'src/app/ds/site/learn/security/security.card.ts', 'src/app/ds/site/learn/security/site-queue.ts', 'src/app/ds/site/learn/security/site-audit.ts', 'src/app/ds/site/learn/security/security.page.spec.ts', 'src/app/ds/site/learn/content/security.ts', 'src/app/ds/site/learn/content/index.ts', 'src/app/features/public/security-page.ts', 'src/app/site.routes.ts', 'src/app/app.routes.server.ts', 'e2e/acceptance/site-13.spec.ts', 'e2e/acceptance/support/site-13/page.ts', 'e2e/acceptance/cards/site-13.md', 'e2e/acceptance/site-14.spec.ts'];
    expect(outside(builder), 'the rule accepts a plausible builder file set').toEqual([]);
    const never = ['src/app/ds/all.ts', 'src/app/features/hr/hr-shell.ts', 'src/app/features/sign-in/sign-in.ts', 'src/app/core/auth.ts', 'src/app/app.routes.ts', 'src/app/ds/README.md', 'src/app/ds/site/../../core/auth.ts', 'src/app/site.routes.tsx', 'package.json', 'angular.json', 'src/styles.css', 'src/styles/design-system/site.css', 'scripts/verify-public-names.mjs', 'e2e/acceptance/onb-09.spec.ts', 'e2e/acceptance/.output/.last-run.json', 'e2e/acceptance/support/site-13', 'e2e/acceptance/site-1.spec.ts', 'e2e/acceptance/site-013.spec.ts', 'e2e/acceptance/cards/site-13.md.bak', 'src/app/features/publicity/x.ts', 'src/app/app.routes.ts.orig', 'src/app/ds/site.css'];
    expect(outside(never).length, 'the rule refuses every path of the must-reject table').toBe(never.length);
    expect(never.filter((f) => allowed(f) && !refused(f) && !/\.\./.test(f)), 'none of them is in the allow-list unless a refusal catches it').toEqual([]);
    // The state of the repository, whatever the diff: the page is built (no skip here, so develop fails this).
    const web = join(__dirname, '..', '..');
    const dir = join(web, 'src', 'app', 'ds', 'site', 'learn', 'security');
    const built = existsSync(dir) ? readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter((f) => /\.ts$/.test(f) && !/\.spec\.ts$/.test(f)) : [];
    expect(built.length, 'src/app/ds/site/learn/security/ holds at least one .ts file that is not a spec (the page is built there)').toBeGreaterThan(0);
    const routes = stripComments(readFileSync(join(web, 'src', 'app', 'site.routes.ts'), 'utf8'));
    expect(routes, 'site.routes.ts holds a lazy trust route that loads the site stylesheet').toMatch(/path:\s*'trust'[^}]*loadComponent[^}]*canActivate:\s*\[\s*siteStyles\s*\]|path:\s*'trust'[^}]*canActivate:\s*\[\s*siteStyles\s*\][^}]*loadComponent/);
    const server = stripComments(readFileSync(join(web, 'src', 'app', 'app.routes.server.ts'), 'utf8'));
    expect(server, 'app.routes.server.ts prerenders trust').toMatch(/path:\s*'trust'\s*,\s*renderMode:\s*RenderMode\.Prerender/);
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
    expect(prerenderedFile(out.dir), 'and the build it checked holds the Security page').toBeTruthy();
    // The file rule: only when this pull request changes a file of this card (another card's pull request has nothing to judge here).
    const changed = changedFiles();
    test.skip(!carriesNotes('site-13', changed), 'this pull request changes none of the Security page\'s files');
    test.skip(changed.includes('e2e/acceptance/nh-396-page.spec.ts'), 'NH-396 step C\'s pull request, which leads this page\'s "Get started" to the sign-up page');
    expect(outside(changed), 'this card changes only the site, the public pages, the two route files and the site tests').toEqual([]);
    expect(changed.filter(refused), 'ds/all.ts and the signed-in features are untouched').toEqual([]);
  });

  // ---------------------------------------------------------------- dev test (spec decision 6: one, after the merge)
  // Cloud threads get 403 from the dev site, so this replaces a person opening the dev address. What the stand-ins cannot prove: the real host serves the prerendered
  // page at this address, with no redirect, and it runs there without a console error. Skipped off pepla-dev (and on a local server in a pepla-dev run).
  test('DEV after the merge, on the pepla-dev web address: /trust answers 200 with no redirect, the tab title, one h1 with the kit\'s words, every section heading, no console errors @pepla-dev', async ({ page, browser, request, baseURL }) => {
    const host = new URL(baseURL!).hostname;
    test.skip(!ON_DEV || /^(localhost|127\.0\.0\.1)$/.test(host), 'judged only after the merge, on the pepla-dev web address (not ng serve)');
    test.setTimeout(6 * 60_000);
    const env = envOf(page, browser, baseURL);
    const spec = securitySpec(deviceOf(page));
    const res = await request.get(ROUTE, { maxRedirects: 0 });
    expect(res.status(), `GET ${ROUTE} on pepla-dev answers 200`).toBe(200);
    expect(new URL(res.url()).pathname, `GET ${ROUTE} on pepla-dev is not redirected`).toBe(ROUTE);
    const errors: string[] = [];
    page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text().slice(0, 200)}`); });
    page.on('pageerror', (e) => errors.push(`page: ${String(e).slice(0, 200)}`));
    await openSecurity(page);
    page.setDefaultTimeout(30_000);
    expect(pathOf(page), `${ROUTE} on pepla-dev stays where it is`).toBe(ROUTE);
    await expect(page, 'the tab title on pepla-dev').toHaveTitle(TITLE);
    await expect(page.locator('h1'), 'one h1 on pepla-dev').toHaveCount(1);
    const heads = await kitHeadings(env, spec);
    expect(heads.length, 'the kit page has headings').toBeGreaterThan(7);
    // The h1's visible words, read as `headingTexts` reads them (its shine copy and other aria-hidden parts left out); the kit's h1 is the first heading of its page.
    const h1 = await page.evaluate(() => { let t = ''; const w = (n: Node) => { if (n.nodeType === 3) t += n.textContent; else if (n.nodeType === 1 && (n as Element).getAttribute('aria-hidden') !== 'true') n.childNodes.forEach(w); }; w(document.querySelector('h1')!); return t.replace(/\s+/g, ' ').trim(); });
    // At 390 the kit page starts with the menu sheet's two group headings ("Product", "More"), which the real page also holds but after the main content, so the kit's h1 is the first heading that is not one of them.
    const kitH1 = heads.find((h) => h !== 'Product' && h !== 'More')!;
    expect(h1, 'the h1 on pepla-dev has the kit\'s words').toBe(kitH1);
    const seen = await page.evaluate(headingTexts, 'body');
    expect(heads.filter((h) => !seen.includes(h)), 'every section heading of the kit page is on the page on pepla-dev').toEqual([]);
    await sleep(2_000);
    expect(errors, 'no console errors on pepla-dev').toEqual([]);
  });
});
void sleep; void KIT_REF; void TITLE;
