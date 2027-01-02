import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { ON_DEV, expect, test } from './support/fixtures';
import { COGNITO, SIGNED_IN_MARKERS, apiPatterns, logIn, pathOf } from './support/site-01/public-site';
import { deviceOf, sleep } from './support/site-08/kit';
import { checkEnding, checkMotion, checkPageParity, checkPageWords, checkSections, checkSubmenu, checkTop, type Env } from './support/site-08/learn-page';
import { BANNED, DEMOS, KIT_REF, ROUTE, TABS, TAB_IDS, animationParity, axeStates, bannedIn, checkDemo, checkHeroCard, compareRegion, headingTexts, kitHeadings, openPair, openPlatform, orderFacts, platformSpec, reducedDemos, restoreKitRef, sectionFacts, sidewaysScroll, stillDemos, tapInNormalMotion, useKitRef, using, visibleUnderBars, wholePageWords, OMIT, type Demo } from './support/site-14/page';
import { builtSite, htmlText, prerenderedFile, readText, serveStatic, stop } from './support/site-14/build';
import { allowed, changedFiles, isThisCard, outside, refused, stripComments } from './support/site-14/files';
import { carriesNotes } from './support/site-19/file-rules';

/**
 * SITE-14 · Learn more page: Platform (Jira NH-219, epic NH-202). One test per acceptance criterion, written from the card before the code.
 * Spec: /mnt/project-files/onboarding-cards/specs/SITE-14.md. Notes: ./cards/site-14.md. No backend.
 *
 * The page is `/platform`. It is judged against the design system kit screen "Platform page" (markup and preview scripts at KIT_REF,
 * see support/site-14/page.ts), through the SITE-08 page helper (support/site-08/learn-page.ts, imported and never edited) and the checks that are this page's own.
 * Each test runs at 1280 and 390 wide (AC-3 at 1440 and 390); the build is read once per run. Run with `E2E_BASE_URL` pointing at a running `ng serve`.
 */

const once = (why: string) => test.skip(test.info().project.name === 'phone-390', `Runs once, in desktop-1280: ${why}`);
/** Iggie, 18 Nov: the tab title is the page name from the kit's breadcrumb ("Platform"), then a middle dot, then the brand. */
const TITLE = 'Platform · Naleko People';

// Both pages are drawn the same way on every machine: no sub-pixel (LCD) text and no font hinting (SITE-02 AC-2).
test.use({ launchOptions: { args: ['--disable-lcd-text', '--font-render-hinting=none'] } });
test.beforeAll(() => { useKitRef(); });
test.afterAll(() => { restoreKitRef(); });

const envOf = (page: Page, browser: Env['browser'], baseURL: string | undefined): Env => ({ browser, baseURL: baseURL!, page });

test.describe('SITE-14 Learn more page: Platform', () => {
  test.beforeEach(async ({ page }) => { if (deviceOf(page) === 'desktop') await page.setViewportSize({ width: 1280, height: 900 }); });

  // ---------------------------------------------------------------- AC-1
  test('AC-1 the page is public and prerendered: 200 with no redirect, the title, no Cognito or API, site.css once, the build holds the page for JavaScript off; the other routes behave as before', async ({ page, browser, request, baseURL, signIn }) => {
    test.setTimeout(25 * 60_000);
    const env = envOf(page, browser, baseURL);
    const spec = platformSpec(deviceOf(page));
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
    await openPlatform(page);
    await page.waitForLoadState('networkidle');
    // openPlatform leaves a 4s default on the page (the SITE-08 helper's stage-width probe must fail fast). Here the same page goes on to load `/` and `/nothing-here`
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
      expect(await page.locator('.pp-site-form-page--learn').count(), `${path} is not the Platform page`).toBe(0);
    }
    await signIn.open();
    await expect(signIn.heading, '/sign-in opens').toBeVisible();

    // The production build holds the page: header, one main, the h1 words and every section heading, readable with JavaScript off.
    const out = builtSite();
    const file = prerenderedFile(out.dir);
    expect(file, 'the build output holds platform/index.html (or platform.html)').toBeTruthy();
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
    const spec = platformSpec(deviceOf(page));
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
      const crumb = (await p.kit.locator('.pp-site-crumb__item [aria-current="page"]').first().textContent())?.trim();
      expect(`${crumb} · Naleko People`, 'control: the tab title\'s page name is the kit\'s breadcrumb current item').toBe(TITLE);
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
  test('AC-3 parity with the kit page: the whole page, its parts and the footer, motion frozen, demos on their first step: every box within 1px, at most 1% of pixels differ', async ({ page, browser, baseURL }) => {
    test.setTimeout(10 * 60_000);
    const d = deviceOf(page);
    if (d === 'desktop') await page.setViewportSize({ width: 1440, height: 900 });
    const env = envOf(page, browser, baseURL);
    const spec = platformSpec(d);
    await checkPageParity(env, spec);
    await using(openPair(env, spec, 'frozen'), (p) => compareRegion(p, `${spec.name}, whole page`, '[data-s14-root]', '[data-s14-root]', { skip: OMIT, hide: OMIT, skipRoot: true }));
    await using(openPair(env, spec, 'frozen', { keepOmit: true }), (p) => compareRegion(p, `${spec.name}, footer`, 'footer.pp-site-footer', 'footer.pp-site-footer'));
    // The same 1% rule on each part of the page apart (SITE-09 lock check: a tinted lead is 0.5% of a whole page and passed): the page top, the sub-menu and the ending.
    // Each demo has its own pictures (first and last step) in AC-6 to AC-9.
    await using(openPair(env, spec, 'frozen'), async (p) => {
      for (const [label, sel] of [['page top', 'section.pp-site-form-page--learn'], ['sub-menu', 'nav.pp-site-subnav'], ['Ask Batsi', 'section.pp-site-batsi'], ['trust strip', 'section.pp-site-strip'], ['Works together with', 'section.pp-site-related'], ['questions', 'section.pp-site-faq'], ['closing band', 'section.pp-site-band']] as const) {
        await compareRegion(p, `${spec.name}, ${label}`, sel, sel);
      }
    });
  });

  // ---------------------------------------------------------------- AC-4
  test('AC-4 page top and hero card: breadcrumb, h1 with its shine line, lead, buttons and pills as the kit; the hero card switches on three more modules one by one ("1 module on" to "4 modules on") and loops as the kit does, every step within 250ms, without a jump, and stays on its first step under data-site-still', async ({ page, browser, baseURL }) => {
    test.setTimeout(8 * 60_000);
    const env = envOf(page, browser, baseURL);
    const spec = platformSpec(deviceOf(page));
    await checkTop(env, spec);
    await checkHeroCard(env, spec);
  });

  // ---------------------------------------------------------------- AC-5
  test('AC-5 sub-menu and sections: five tabs in order, each scrolls to its section, scrolling sets the current tab; the ids are as listed; the ending, closing band and footer follow in the kit\'s order', async ({ page, browser, baseURL }) => {
    test.setTimeout(10 * 60_000);
    const env = envOf(page, browser, baseURL);
    const spec = platformSpec(deviceOf(page));
    // Demos stay on their first step (a view that never reports), and the page is opened under prefers-reduced-motion so the sub-menu's scroll is instant (the kit's own rule):
    // with smooth scrolling on a busy machine the scroll starts late, the kit's 180ms settle re-aims it in the middle of the animation and the page ends somewhere else
    // (SITE-09 and SITE-10, AC-5). The smooth path is judged right after, in normal motion (SITE-10 lock check T2).
    const instant = platformSpec(deviceOf(page), async (pg) => { await pg.emulateMedia({ reducedMotion: 'reduce' }); await openPlatform(pg); await pg.evaluate(async () => { await document.fonts.ready; window.dispatchEvent(new Event('resize')); }); await sleep(150); });
    await checkSubmenu(env, instant, { deaf: true });
    await tapInNormalMotion(env, spec);
    await checkSections(env, spec);
    await checkEnding(env, spec); // the questions (open one, the others close, keyboard) and the chips on a live page (SITE-13 lock check T6: a dead question list passed everything else)
    await using(openPair(env, spec, 'frozen', { keepOmit: true }), async ({ app, kit }) => {
      const tabs = await app.evaluate(() => Array.from(document.querySelectorAll('nav[aria-label="On this page"] .pp-site-subnav__link')).map((a) => `${(a.textContent ?? '').trim()}>${a.getAttribute('href')}`));
      expect(tabs, 'the tabs, in order, each pointing at its section').toEqual(TABS.map((t, i) => `${t}>#${TAB_IDS[i]}`));
      const facts = await app.evaluate(sectionFacts, [...TAB_IDS, 'demo']);
      expect(facts.filter((f) => f.count !== 1), 'each section id is on the page once, exactly as listed').toEqual([]);
      expect(facts.filter((f) => !f.named || !f.name), 'each section is named by a heading inside it').toEqual([]);
      expect(facts.map((f) => f.id), 'the section ids').toEqual([...TAB_IDS, 'demo']);
      expect(facts.at(-1)!.tag, 'the closing band #demo is a section').toBe('section');
      const appOrder = await app.evaluate(orderFacts), kitOrder = await kit.evaluate(orderFacts);
      expect(kitOrder.filter((o) => /pp-site-demo/.test(o)).length, 'control: the kit page has four demos').toBe(4);
      expect(appOrder.map((o) => o.replace(/#.*$/, '')), 'page top, sub-menu, four demos, Ask Batsi, strip, related, questions, closing band, footer follow in the kit\'s order').toEqual(kitOrder.map((o) => o.replace(/#.*$/, '')));
      expect(appOrder.filter((o) => /#/.test(o) && o.split('#')[1]).map((o) => o.split('#')[1]), 'the ids of the sections in that order').toEqual(kitOrder.filter((o) => o.split('#')[1]).map((o) => o.split('#')[1]));
    });
  });

  // ---------------------------------------------------------------- AC-6 to AC-9
  const sec = (id: string) => `[id="${id}"]`;
  const onTexts = (p: Page, id: string) => p.evaluate((s) => Array.from(document.querySelectorAll(`${s} .pp-site-state__item--on`)).map((e) => (e.textContent ?? '').replace(/\s+/g, ' ').trim()), sec(id));
  const count = (p: Page, css: string) => p.evaluate((c) => document.querySelectorAll(c).length, css);
  // The words of each element, its text nodes joined by a space (a row is "16 Dec Day of Reconciliation Public holiday", not "16 DecDay of ...").
  const texts = (p: Page, css: string) => p.evaluate((c) => Array.from(document.querySelectorAll(c)).map((e) => { const w = document.createTreeWalker(e, NodeFilter.SHOW_TEXT); const out: string[] = []; for (let n = w.nextNode(); n; n = w.nextNode()) out.push(n.textContent ?? ''); return out.join(' ').replace(/\s+/g, ' ').trim(); }), css);
  const role = async (p: Page, name: string, text: string, items: string) => {
    expect(await texts(p, '[id="roles"] .pp-site-slot[aria-pressed="true"] .pp-site-slot__label:not(.pp-site-slot__label--on)'), `the ${name} button is the one pressed`).toEqual([name]);
    expect(await count(p, '[id="roles"] .pp-site-slot'), 'five role buttons').toBe(5);
    expect(await texts(p, '[id="roles"] .pp-site-roles__name'), 'the box names the role').toEqual([name]);
    expect(await texts(p, '[id="roles"] .pp-site-roles__text'), 'the box says what the role does').toEqual([text]);
    expect((await texts(p, '[id="roles"] .pp-site-roles__item')).join(' | '), 'the box shows what the role can see').toBe(items);
  };

  // What each demo says at the end of its run (the kit's last step): read after the run on a live page (AC-6 to AC-9).
  const demoTest: Record<Demo['key'], (p: Page) => Promise<void>> = {
    mod: async (p) => {
      expect(await count(p, '[id="modules"] .pp-site-modules__row .pp-toggle__input:checked'), 'Employee Records and the four modules are switched on').toBe(5);
      expect(await count(p, '[id="modules"] .pp-site-modules__row--soon'), 'two modules are coming soon').toBe(2);
      expect((await onTexts(p, 'modules')).join(' | '), 'each of the four says On').toBe('On | On | On | On');
      expect(await texts(p, '[id="modules"] .pp-site-sidebar__item--module.pp-site-sidebar__item--in'), 'the sidebar chips have followed, in order').toEqual(['Recruitment', 'Onboarding', 'Leave', 'Compliance']);
      expect(await texts(p, '[id="modules"] .pp-site-log.pp-site-step--in'), 'the change is logged').toEqual(['Logged: 4 modules switched on by Naleko']);
    },
    tpl: async (p) => {
      expect(await count(p, '[id="templates"] .pp-site-list__row'), 'five rows').toBe(5);
      expect(await count(p, '[id="templates"] .pp-site-list__row:not(.pp-site-step--in)'), 'every row has arrived').toBe(0);
      expect((await texts(p, '[id="templates"] .pp-site-list__row')).at(-1), 'Jane Smith\'s added row is the last').toBe('Safety induction sign-off Added by Jane Smith');
      expect(await count(p, '[id="templates"] .pp-site-list__row--company'), 'it is the company\'s own row').toBe(1);
      expect(await texts(p, '[id="templates"] .pp-site-log.pp-site-step--in'), 'the date it applies from is shown').toEqual(['Applies to new hires from 1 Dec, including John Doe']);
    },
    hol: async (p) => {
      expect(await count(p, '[id="holidays"] .pp-site-list__row'), 'four rows').toBe(4);
      expect(await count(p, '[id="holidays"] .pp-site-list__row:not(.pp-site-step--in)'), 'every row has arrived').toBe(0);
      expect((await texts(p, '[id="holidays"] .pp-site-list__row')).join(' | '), 'December\'s public holidays, then the company\'s own day').toBe('16 Dec Day of Reconciliation Public holiday | 25 Dec Christmas Day Public holiday | 26 Dec Day of Goodwill Public holiday | 31 Dec Office closed Company day');
      expect(await texts(p, '[id="holidays"] .pp-site-log.pp-site-step--in'), 'the company day is logged').toEqual(['Logged: company day added by Jane Smith']);
    },
    roles: (p) => role(p, 'Guest', 'Sees only what they are given.', 'Items shared with them View | Employee records Not shown | Settings Not shown'),
  };
  // Under data-site-still (AC-10): the three runs show their end; the roles demo, which has no end, rests on its first role as the kit's markup does.
  const stillTest: Record<Demo['key'], (p: Page) => Promise<void>> = { ...demoTest, roles: (p) => role(p, 'Administrator', 'Sets up the company, users and roles.', 'Settings and users Full | All modules switched on Full | Audit log View') };
  // A click on the demo's own control, part way through: Manager pressed 4s into the roles cycle (the kit shows HR at 2.6s and would show Manager at 5.8s) stops the cycle.
  const hand = { roles: { at: 4_000, sel: '.pp-site-slots__row > .pp-site-slot:nth-child(3)', ms: 12_000, label: 'Manager pressed by hand at 4s, the cycle stops' } } as const;

  for (const d of DEMOS) {
    test(`AC-${d.ac} ${d.id}: words and list, the visible states in the kit script's sequence each within 250ms, starts once in view, ${d.again ? 'Play again replays from the first step' : 'it cycles on its own until a role is pressed (it has no Play again)'}, first and last step match the kit's markup`, async ({ page, browser, baseURL }) => {
      test.setTimeout(10 * 60_000);
      const env = envOf(page, browser, baseURL);
      const spec = platformSpec(deviceOf(page));
      const byHand = (hand as Record<string, { at: number; sel: string; ms: number; label: string } | undefined>)[d.key];
      await checkDemo(env, spec, d, { byHand, after: (app) => demoTest[d.key](app) });
    });
  }

  // ---------------------------------------------------------------- AC-10
  test('AC-10 motion, phone, accessibility: the SITE-08 motion rules hold on the page; every transition and animation is the kit\'s; under reduced motion every demo, the hero card and Ask Batsi keep the kit\'s timings and nothing slides; under data-site-still every demo shows its end (roles its resting role) and nothing loops; at 390 nothing is under the header or sub-menu and nothing scrolls sideways; axe finds nothing with each demo on its first and last step and one question open; one h1', async ({ page, browser, baseURL }) => {
    test.setTimeout(20 * 60_000);
    const d = deviceOf(page);
    const env = envOf(page, browser, baseURL);
    const spec = platformSpec(d);
    // The phone header's menu button (the shared site header, not this page) changes its colour with a transition when the header changes state, from the first paint;
    // SITE-08's colour allowance names `pp-button` first and the burger's first class is its own, so the helper counts it. It is switched off in this one check, in the
    // page's open step: this card does not own the header (the same note as SITE-09 and SITE-10).
    const noBurgerFade = platformSpec(d, async (pg) => {
      await pg.addInitScript(() => { const add = () => { const st = document.createElement('style'); st.textContent = '.pp-site-header__burger{transition:none!important}'; (document.head ?? document.documentElement).appendChild(st); }; if (document.documentElement) add(); else document.addEventListener('readystatechange', add, { once: true }); });
      await openPlatform(pg);
    });
    await checkMotion(env, noBurgerFade);
    // Reduced motion: every demo keeps playing at the kit's timings (the Iggie rule, design system #49), the hero card and Ask Batsi too, and no script slides anything.
    await reducedDemos(env, spec);
    // Every fade, switch, light and drift starts as the kit's does, with the kit's duration, in normal motion and under reduced motion (SITE-10 lock check T1).
    await animationParity(env, spec, false);
    await animationParity(env, spec, true);
    // data-site-still: every demo shows what the kit gives (the end of its run; the roles demo its first role) and nothing loops (the hero card is judged in AC-4).
    await stillDemos(env, spec, (app, demo) => stillTest[demo.key](app));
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
    const builder = ['src/app/ds/site/learn/platform/platform.page.ts', 'src/app/ds/site/learn/platform/platform.card.ts', 'src/app/ds/site/learn/platform/site-modules.ts', 'src/app/ds/site/learn/platform/site-roles.ts', 'src/app/ds/site/learn/content/platform.ts', 'src/app/ds/site/learn/platform/platform.page.spec.ts', 'src/app/features/public/platform-page.ts', 'src/app/site.routes.ts', 'src/app/app.routes.server.ts', 'e2e/acceptance/site-14.spec.ts', 'e2e/acceptance/support/site-14/page.ts', 'e2e/acceptance/cards/site-14.md', 'e2e/acceptance/site-11.spec.ts'];
    expect(outside(builder), 'the rule accepts a plausible builder file set').toEqual([]);
    const never = ['src/app/ds/all.ts', 'src/app/features/hr/hr-shell.ts', 'src/app/features/sign-in/sign-in.ts', 'src/app/core/auth.ts', 'src/app/app.routes.ts', 'src/app/ds/README.md', 'src/app/ds/site/../../core/auth.ts', 'src/app/site.routes.tsx', 'package.json', 'angular.json', 'src/styles.css', 'src/styles/design-system/site.css', 'scripts/verify-public-names.mjs', 'e2e/acceptance/onb-09.spec.ts', 'e2e/acceptance/.output/.last-run.json', 'e2e/acceptance/support/site-14', 'e2e/acceptance/site-1.spec.ts', 'e2e/acceptance/site-014.spec.ts', 'e2e/acceptance/cards/site-14.md.bak', 'src/app/features/publicity/x.ts'];
    expect(outside(never).length, 'the rule refuses every path of the must-reject table').toBe(never.length);
    expect(never.filter((f) => allowed(f) && !refused(f) && !/\.\./.test(f)), 'none of them is in the allow-list unless a refusal catches it').toEqual([]);
    expect(['src/app/ds/site/learn/platform/x.ts', 'src/app/ds/site/learn/content/platform.ts', 'e2e/acceptance/site-14.spec.ts'].every(isThisCard) && !['src/app/ds/site/learn/content/leave.ts', 'src/app/ds/site/learn/onboarding/x.ts', 'e2e/acceptance/site-13.spec.ts'].some(isThisCard), 'the card\'s own files are told apart from other cards\'').toBe(true);
    // The state of the repository, whatever the diff: the page is built (no skip here, so develop fails this).
    const web = join(__dirname, '..', '..');
    const dir = join(web, 'src', 'app', 'ds', 'site', 'learn', 'platform');
    const built = existsSync(dir) ? readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter((f) => /\.ts$/.test(f) && !/\.spec\.ts$/.test(f)) : [];
    expect(built.length, 'src/app/ds/site/learn/platform/ holds at least one .ts file that is not a spec (the page is built there)').toBeGreaterThan(0);
    const routes = stripComments(readFileSync(join(web, 'src', 'app', 'site.routes.ts'), 'utf8'));
    expect(routes, 'site.routes.ts holds a lazy platform route that loads the site stylesheet').toMatch(/path:\s*'platform'[^}]*loadComponent[^}]*canActivate:\s*\[\s*siteStyles\s*\]|path:\s*'platform'[^}]*canActivate:\s*\[\s*siteStyles\s*\][^}]*loadComponent/);
    const server = stripComments(readFileSync(join(web, 'src', 'app', 'app.routes.server.ts'), 'utf8'));
    expect(server, 'app.routes.server.ts prerenders platform').toMatch(/path:\s*'platform'\s*,\s*renderMode:\s*RenderMode\.Prerender/);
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
    expect(prerenderedFile(out.dir), 'and the build it checked holds the Platform page').toBeTruthy();
    // The file rule: only when this pull request changes a file of this card (another card's pull request has nothing to judge here).
    const changed = changedFiles();
    test.skip(!carriesNotes('site-14', changed), 'this pull request changes none of the Platform page\'s files');
    test.skip(changed.includes('e2e/acceptance/nh-396-page.spec.ts'), 'NH-396 step C\'s pull request, which leads this page\'s "Get started" to the sign-up page');
    expect(outside(changed), 'this card changes only the site, the public pages, the two route files and the site tests').toEqual([]);
    expect(changed.filter(refused), 'ds/all.ts and the signed-in features are untouched').toEqual([]);
  });

  // ---------------------------------------------------------------- NH-387 AC-18 (lock nh-387.1, D-387.7 and D-387.13)
  // NH-387 moved KIT_REF to the NH-387 design system ref, so AC-2 already holds the page to the kit's FAQ words. This test says it plainly: the Platform
  // question about the logo and colour answers W-8 and nothing more, and no public page promises "Powered by Naleko People" any more (Iggie's answer 1).
  test('AC-18 (NH-387) the FAQ "Can a company add its own logo and colour?" answers exactly "Yes. The Administrator adds the company logo and colour in Settings."; "Powered by Naleko People" is on no public page', async ({ page }) => {
    test.skip(ON_DEV, 'no-backend run only');
    const QUESTION = 'Can a company add its own logo and colour?';
    const ANSWER = 'Yes. The Administrator adds the company logo and colour in Settings.';
    await openPlatform(page);
    const texts = await page.evaluate(() => Array.from(document.querySelectorAll('body *')).filter((e) => e.children.length === 0 || Array.from(e.childNodes).some((n) => n.nodeType === 3 && (n.textContent ?? '').trim()))
      .map((e) => (e.textContent ?? '').replace(/\s+/g, ' ').trim()).filter(Boolean));
    expect(texts, 'the question is on the page').toContain(QUESTION);
    const qAt = texts.indexOf(QUESTION);
    const after = texts.slice(qAt + 1).find((t) => t !== QUESTION && !/^(Show|Hide)/.test(t));
    expect(after, 'the answer under the question is W-8, with no sentence added or left in').toBe(ANSWER);
    for (const path of ['/', '/product/recruitment', '/product/onboarding', '/product/compliance', '/product/leave', '/trust', ROUTE]) {
      const res = await page.goto(path);
      expect(res?.status(), `${path} answers`).toBeLessThan(400);
      await page.waitForLoadState('networkidle');
      const all = await page.evaluate(() => `${document.body.textContent ?? ''} ${Array.from(document.querySelectorAll('[aria-label],[title],[alt]')).map((e) => `${e.getAttribute('aria-label') ?? ''} ${e.getAttribute('title') ?? ''} ${e.getAttribute('alt') ?? ''}`).join(' ')}`);
      expect(all.replace(/\s+/g, ' '), `${path}: no "Powered by Naleko People"`).not.toMatch(/powered\s+by\s+["“”']?\s*naleko\s+people/i);
    }
  });

  // ---------------------------------------------------------------- dev test (spec decision 7: one, after the merge)
  // Cloud threads get 403 from the dev site, so this replaces a person opening the dev address. What the stand-ins cannot prove: the real host serves the prerendered
  // page at this address, with no redirect, and it runs there without a console error. Skipped off pepla-dev (and on a local server in a pepla-dev run).
  test('DEV after the merge, on the pepla-dev web address: /platform answers 200 with no redirect, the tab title, one h1 with the kit\'s words, every section heading, no console errors @pepla-dev', async ({ page, browser, request, baseURL }) => {
    const host = new URL(baseURL!).hostname;
    test.skip(!ON_DEV || /^(localhost|127\.0\.0\.1)$/.test(host), 'judged only after the merge, on the pepla-dev web address (not ng serve)');
    test.setTimeout(6 * 60_000);
    const env = envOf(page, browser, baseURL);
    const spec = platformSpec(deviceOf(page));
    const res = await request.get(ROUTE, { maxRedirects: 0 });
    expect(res.status(), `GET ${ROUTE} on pepla-dev answers 200`).toBe(200);
    expect(new URL(res.url()).pathname, `GET ${ROUTE} on pepla-dev is not redirected`).toBe(ROUTE);
    const errors: string[] = [];
    page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text().slice(0, 200)}`); });
    page.on('pageerror', (e) => errors.push(`page: ${String(e).slice(0, 200)}`));
    await openPlatform(page);
    page.setDefaultTimeout(30_000);
    expect(pathOf(page), `${ROUTE} on pepla-dev stays where it is`).toBe(ROUTE);
    await expect(page, 'the tab title on pepla-dev').toHaveTitle(TITLE);
    await expect(page.locator('h1'), 'one h1 on pepla-dev').toHaveCount(1);
    const heads = await kitHeadings(env, spec);
    expect(heads.length, 'the kit page has headings').toBeGreaterThan(8);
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
