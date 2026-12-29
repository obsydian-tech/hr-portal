import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import type { Browser, BrowserContext, Page } from '@playwright/test';
import { ON_DEV, expect, test } from './support/fixtures';
import { FREEZE_VIEW, settle } from './support/site-04/landing2';
import { watchFlights } from './support/site-04/reduced-motion';
import { PEPLA_WEB, builtSite, prerenderedFile, serveStatic, stop } from './support/site-05/build';
import { KEYS_SCRIPT, boxesOf, focused, tabbable, unreachable, walk } from './support/site-05/keyboard';
import { BLINK, TRACK, framesIn, pageNow, running, sameRun, scrollThrough, startRecording, stopRecording, waiting } from './support/site-05/motion';
import { compareBoxes, comparePixels, contextAt, heights, openKitAt, openRoute } from './support/site-05/parity';
import { vitals } from './support/site-05/speed';

/**
 * SITE-05 · Landing page checks: the whole page at four widths, keyboard, accessibility, reduced motion, speed (NH-206).
 * See cards/site-05.md. Every test except AC-9 and the dev test runs on the production build served as static files (support/site-05/build.ts),
 * on the real routes `/` and `/Home`; nothing here re-runs a SITE-03/04 check. The kit oracle is SITE-04's (`LANDING_KIT_REF`), not pinned again.
 * The dev test (@pepla-dev) runs only after the merge, on the pepla-dev web address.
 */

// Both pages are drawn the same way on every machine: no sub-pixel (LCD) text and no font hinting (the lesson of SITE-02 AC-2).
test.use({ launchOptions: { args: ['--disable-lcd-text', '--font-render-hinting=none'] } });

const ROUTES = ['/', '/Home'] as const;
const isPhone = (page: Page) => (page.viewportSize()?.width ?? 1280) < 600;
const once = (why: string) => test.skip(test.info().project.name === 'phone-390', why);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** The sections of the landing in the approved order (the ids on the route). */
const SECTIONS = ['modules', 'batsi', 'recruitment', 'onboarding', 'compliance', 'leave', 'trust', 'api', 'platform', 'about', 'demo'];

let site: Awaited<ReturnType<typeof serveStatic>> | undefined;
/** The production build (built once per run) served as static hosting serves it. */
async function built(): Promise<string> {
  if (!site) site = await serveStatic(builtSite().dir);
  return site.origin;
}
test.afterAll(async () => { if (site) await stop(site.server); site = undefined; });

async function ctxFor(browser: Browser, page: Page, extra: object = {}): Promise<BrowserContext> {
  const phone = isPhone(page);
  return browser.newContext({ viewport: page.viewportSize()!, isMobile: phone, hasTouch: phone, ...extra });
}
async function open(ctx: BrowserContext, url: string): Promise<{ p: Page; status: number }> {
  const p = await ctx.newPage();
  const res = await p.goto(url);
  await p.waitForLoadState('networkidle');
  return { p, status: res?.status() ?? 0 };
}

/** AC-1 and the dev test: one route at one width against the kit. `boxes` adds the 1px box compare of every kit element. */
async function parity(browser: Browser, origin: string, url: string, w: number, boxes: boolean): Promise<string[]> {
  const out: string[] = [];
  const at = `${new URL(url).pathname} at ${w}`;
  const ctx = await contextAt(browser, w);
  try {
    const { page: p, status } = await openRoute(ctx, url);
    if (status !== 200) return [`${at}: answered ${status}; static hosting finds no file for it`];
    const kp = await openKitAt(ctx, origin, w);
    const h = await heights(p, kp);
    if (Math.abs(h.page - h.kit) > 1) out.push(`${at}: page height ${h.page}px, kit ${h.kit.toFixed(1)}px`);
    const px = await comparePixels(p, kp);
    if (px.ratio > 0.01) out.push(`${at}: ${(px.ratio * 100).toFixed(2)}% of pixels differ (at most 1%); worst bands ${px.worst.join(', ')}`);
    if (boxes) {
      const b = await compareBoxes(p, kp, w);
      if (b.unmatched.length) out.push(`${at}: kit elements not on the page: ${b.unmatched.slice(0, 6).join(' | ')}`);
      if (b.moved.length) out.push(`${at}: boxes more than 1px off: ${b.moved.slice(0, 6).join(' | ')}`);
    }
  } finally { await ctx.close(); }
  return out;
}

test.describe('SITE-05 Landing page checks: whole page, keyboard, accessibility, reduced motion, speed', () => {
  // ---------------------------------------------------------------- AC-1
  test('AC-1 the whole page matches the kit at 1440, 1024, 768 and 390: every kit element within 1px at 1024 and 768, at most 1% of pixels differ and the page height within 1px at all four; /Home gives the same result as /', async ({ page, browser }) => {
    test.setTimeout(12 * 60_000);
    const origin = await built();
    const widths = isPhone(page) ? [390] : [1440, 1024, 768];
    const fails: string[] = [];
    for (const w of widths) for (const route of ROUTES) {
      // SITE-04 AC-2 already holds the boxes of `/` at 1440 and 390; this card adds them at 1024 and 768, and for /Home at every width.
      fails.push(...(await parity(browser, origin, origin + route, w, w === 1024 || w === 768 || route === '/Home')));
    }
    expect(fails, 'every route matches the kit at every width').toEqual([]);
  });

  // ---------------------------------------------------------------- AC-2
  test('AC-2 keyboard only, whole page: Tab reaches every control once, in document order, pilot link then skip link first, each with a visible focus ring; nothing Tab can never reach; the menu by Enter, Space, arrows and Escape; at 390 the sheet traps focus, Escape returns it, tab order follows the page; closed sheet and peek hold no tab stop', async ({ page, browser }) => {
    test.setTimeout(6 * 60_000);
    const origin = await built();
    const phone = isPhone(page);
    const ctx = await ctxFor(browser, page);
    try {
      await ctx.addInitScript(FREEZE_VIEW);
      await ctx.addInitScript(KEYS_SCRIPT);
      const { p } = await open(ctx, origin + '/');
      await settle(p);
      const want = await tabbable(p);
      expect(want.filter((x) => x.positive).map((x) => x.label), 'no positive tabindex (it would pull a control out of document order)').toEqual([]);
      const stops = await walk(p);
      const real = stops.filter((s) => !s.placeholder);
      expect(real.length, 'Tab stops on the page (not vacuous)').toBeGreaterThan(30);
      const twice = real.filter((s, i) => real.findIndex((x) => x.key === s.key) !== i).map((s) => s.label);
      expect(twice, 'nothing is reached twice').toEqual([]);
      const got = real.map((s) => s.key);
      const exp = want.filter((x) => !x.placeholder).map((x) => x.key);
      const at = exp.findIndex((k, i) => got[i] !== k);
      const label = (k: string | undefined) => want.find((x) => x.key === k)?.label ?? stops.find((x) => x.key === k)?.label ?? 'nothing';
      expect(got, `Tab reaches every control in document order, none skipped${at < 0 && got.length === exp.length ? '' : ` (first difference at stop ${at < 0 ? exp.length : at}: expected ${label(exp[at < 0 ? exp.length : at])}, Tab went to ${label(got[at < 0 ? exp.length : at])})`}`).toEqual(exp);
      expect(real[0]?.label, 'the first stop is the pilot bar link').toMatch(/^a\.pp-site-pilot__link /);
      expect(real[1]?.label, 'the second stop is the skip link').toMatch(/^a\.pp-site-header__skip "Skip to content"/);
      expect(stops.filter((s) => s.ring !== 'ok').map((s) => `${s.label}: ${s.ring}`), 'every focused element shows a ring of 2px or more at 3:1 or more').toEqual([]);
      expect(await unreachable(p), 'no visible, enabled link or button that Tab never reaches').toEqual([]);
      const hidden = await p.evaluate(() => Array.from(document.querySelectorAll<HTMLElement>('.pp-site-sheet a[href], .pp-site-sheet button, .pp-site-peek a[href], .pp-site-peek button, .pp-site-sheet [tabindex], .pp-site-peek [tabindex]')).filter((el) => !el.closest('[inert]')).map((el) => el.outerHTML.slice(0, 80)));
      expect(hidden, 'the closed sheet and the closed peek hold no focusable element (inert)').toEqual([]);

      if (phone) {
        // At 390, tab order follows the page: each stop is below the one before, or on its row to the right, or at the top of the next column.
        // The skip link shows only while focused (the spec puts it second, after the pilot link), so it is left out of the on-screen order.
        const boxes = await boxesOf(p, got.filter((k) => !/pp-site-header__skip/.test(label(k))));
        const back = boxes.slice(1).map((b, i) => {
          const a = boxes[i]!;
          const sameRow = b.y < a.y + a.h && a.y < b.y + b.h;
          if (sameRow) return b.x + 1 >= a.x ? '' : `${label(b.key)} is left of ${label(a.key)} on its row`;
          if (b.y + 1 >= a.y) return '';
          return b.x + 1 >= a.x + a.w ? '' : `${label(b.key)} (y ${Math.round(b.y)}) comes after ${label(a.key)} (y ${Math.round(a.y)}) but sits above it`;
        }).filter(Boolean);
        expect(back, 'at 390, tab order matches the order on screen').toEqual([]);
        // The sheet: Enter and Space open it with focus inside, Tab and Shift+Tab stay inside, Escape closes it and gives focus back to the menu button.
        for (const key of ['Enter', 'Space']) {
          const burger = p.locator('.pp-site-header__burger');
          await burger.focus();
          const opener = (await focused(p)).key;
          await p.keyboard.press(key);
          await expect(p.locator('.pp-site-sheet'), `${key} opens the sheet`).toHaveClass(/pp-site-sheet--open/);
          await expect.poll(async () => (await focused(p)).inSheet, `${key}: focus moves into the sheet`).toBe(true);
          const out: string[] = [];
          for (const k of [...Array(25).fill('Tab'), ...Array(25).fill('Shift+Tab')] as string[]) { await p.keyboard.press(k); const f = await focused(p); if (!f.inSheet) out.push(`${k} went to ${f.label}`); }
          expect(out, `${key}: Tab and Shift+Tab stay in the open sheet; the page behind cannot be reached`).toEqual([]);
          await p.keyboard.press('Escape');
          await expect(p.locator('.pp-site-sheet'), 'Escape closes the sheet').not.toHaveClass(/pp-site-sheet--open/);
          await expect.poll(async () => (await focused(p)).key, 'and focus goes back to the menu button').toBe(opener);
        }
      } else {
        // The menu: Enter and Space open a list with focus on its first entry, arrows move inside it, Escape closes it and focus goes back to its trigger.
        const triggers = p.locator('button.pp-site-menu__trigger');
        expect(await triggers.count(), 'the menu has its lists').toBeGreaterThan(0);
        for (const key of ['Enter', 'Space']) {
          await triggers.first().focus();
          const opener = (await focused(p)).key;
          await p.keyboard.press(key);
          await expect(triggers.first(), `${key} opens the list`).toHaveAttribute('aria-expanded', 'true');
          await expect.poll(async () => (await focused(p)).inPanel, `${key}: focus moves into the list`).toBe(true);
          const first = (await focused(p)).key;
          await p.keyboard.press('ArrowDown');
          const second = await focused(p);
          expect(second.inPanel && second.key !== first, 'ArrowDown moves to the next entry').toBe(true);
          await p.keyboard.press('ArrowUp');
          expect((await focused(p)).key, 'ArrowUp moves back').toBe(first);
          await p.keyboard.press('Escape');
          await expect(triggers.first(), 'Escape closes the list').toHaveAttribute('aria-expanded', 'false');
          expect((await focused(p)).key, 'and focus goes back to its trigger').toBe(opener);
        }
      }
    } finally { await ctx.close(); }
  });

  // ---------------------------------------------------------------- AC-3
  test('AC-3 axe (wcag2a, wcag2aa) finds nothing serious or critical on / and /Home as loaded and with the menu (1440) or sheet (390) open; one h1, no skipped heading level, every image and icon named or hidden, every landmark named once, lang set', async ({ page, browser }) => {
    test.setTimeout(6 * 60_000);
    const origin = await built();
    const phone = isPhone(page);
    const fails: string[] = [];
    for (const route of ROUTES) {
      const ctx = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 }, isMobile: phone, hasTouch: phone });
      try {
        await ctx.addInitScript(FREEZE_VIEW);
        const { p, status } = await open(ctx, origin + route);
        if (status !== 200) { fails.push(`${route}: answered ${status}`); continue; }
        await settle(p);
        const axe = async (state: string) => {
          const r = await new AxeBuilder({ page: p }).withTags(['wcag2a', 'wcag2aa']).analyze();
          for (const v of r.violations.filter((x) => x.impact === 'serious' || x.impact === 'critical')) fails.push(`${route} ${state}: ${v.id} at ${v.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(' | ')}`);
        };
        await axe('as loaded');
        const s = await p.evaluate(() => {
          const out: string[] = [];
          const shown = (el: Element) => !el.closest('[inert], [aria-hidden="true"]') && !!(el as HTMLElement).getClientRects().length && getComputedStyle(el).visibility !== 'hidden';
          const heads = Array.from(document.querySelectorAll('h1, h2, h3, h4, h5, h6')).filter(shown);
          if (heads.filter((h) => h.tagName === 'H1').length !== 1) out.push(`${heads.filter((h) => h.tagName === 'H1').length} h1 on the page`);
          let prev = 0;
          for (const h of heads) { const n = Number(h.tagName[1]); if (n > prev + 1) out.push(`heading level skips from h${prev} to h${n}: "${(h.textContent ?? '').trim().slice(0, 40)}"`); prev = n; }
          const name = (el: Element) => (el.getAttribute('aria-label') ?? '').trim() || (el.getAttribute('aria-labelledby') ?? '').split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? '').join(' ').trim() || (el.getAttribute('title') ?? '').trim() || (el.querySelector(':scope > title')?.textContent ?? '').trim();
          for (const img of Array.from(document.querySelectorAll('img'))) if (!img.hasAttribute('alt') && !img.closest('[aria-hidden="true"]')) out.push(`img without alt: ${img.outerHTML.slice(0, 60)}`);
          for (const svg of Array.from(document.querySelectorAll('svg'))) if (!svg.closest('[aria-hidden="true"]') && !svg.parentElement?.closest('svg') && !name(svg)) out.push(`icon neither named nor hidden: ${svg.outerHTML.slice(0, 70)} in ${svg.parentElement?.className}`);
          for (const el of Array.from(document.querySelectorAll('[role="img"]'))) if (!el.closest('[aria-hidden="true"]') && !name(el)) out.push(`role=img without a name: ${el.outerHTML.slice(0, 60)}`);
          // Landmarks: one banner, one main, one contentinfo at the top level; every nav, aside and named section has a name, and no two of one kind share it.
          const top = (el: Element) => !el.parentElement?.closest('article, aside, main, nav, section');
          const role = (el: Element): string => el.getAttribute('role') ?? ({ HEADER: top(el) ? 'banner' : '', FOOTER: top(el) ? 'contentinfo' : '', MAIN: 'main', NAV: 'navigation', ASIDE: 'complementary', SECTION: name(el) ? 'region' : '', FORM: name(el) ? 'form' : '' } as Record<string, string>)[el.tagName] ?? '';
          const marks = Array.from(document.querySelectorAll('header, footer, main, nav, aside, section, form, [role]')).filter((el) => !el.closest('[inert], [aria-hidden="true"]')).map((el) => ({ el, r: role(el) })).filter((x) => ['banner', 'main', 'contentinfo', 'navigation', 'complementary', 'region', 'search', 'form'].includes(x.r));
          for (const r of ['banner', 'main', 'contentinfo']) { const n = marks.filter((x) => x.r === r).length; if (n !== 1) out.push(`${n} ${r} landmarks (one expected)`); }
          const seen = new Map<string, number>();
          for (const { el, r } of marks.filter((x) => ['navigation', 'complementary', 'region', 'search', 'form'].includes(x.r))) {
            const nm = name(el);
            if (!nm) out.push(`${r} without a name: ${el.outerHTML.slice(0, 60)}`);
            const k = `${r} "${nm}"`; seen.set(k, (seen.get(k) ?? 0) + 1);
          }
          for (const [k, n] of seen) if (n > 1) out.push(`${n} landmarks share the name ${k}`);
          if (!(document.documentElement.getAttribute('lang') ?? '').trim()) out.push('html has no lang');
          return out;
        });
        fails.push(...s.map((x) => `${route}: ${x}`));
        if (phone) {
          await p.locator('.pp-site-header__burger').click();
          await expect(p.locator('.pp-site-sheet')).toHaveClass(/pp-site-sheet--open/);
          await sleep(400);
          await axe('with the sheet open');
        } else {
          await p.locator('button.pp-site-menu__trigger').first().click();
          await expect(p.locator('button.pp-site-menu__trigger').first()).toHaveAttribute('aria-expanded', 'true');
          await sleep(400);
          await axe('with the menu open');
        }
      } finally { await ctx.close(); }
    }
    expect(fails, 'accessibility of the whole page').toEqual([]);
  });

  // ---------------------------------------------------------------- AC-4
  test('AC-4 reduced motion, whole page: scrolling / top to bottom starts every demo that starts in normal motion, with the same states at the same times; grain still, the board card does not travel, no tilt; data-site-still: nothing animates and no timer waits; leaving the route leaves no timer or observer', async ({ page, browser }) => {
    test.setTimeout(10 * 60_000);
    const origin = await built();
    const phone = isPhone(page);
    const make = async (reducedMotion: 'reduce' | 'no-preference', still = false) => {
      const ctx = await ctxFor(browser, page, { reducedMotion });
      await ctx.addInitScript(TRACK);
      if (still) await ctx.addInitScript(() => { const set = () => document.documentElement?.setAttribute('data-site-still', ''); set(); new MutationObserver(set).observe(document, { childList: true }); });
      const { p } = await open(ctx, origin + '/');
      return { ctx, p };
    };
    const normal = await make('no-preference');
    const reduced = await make('reduce');
    try {
      // Grain: it moves in normal motion and not under reduced motion.
      const grain = (p: Page) => p.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running' && ((a.effect as KeyframeEffect | null)?.target as Element | null)?.closest('.pp-site-hero__grain')).length);
      expect(await grain(normal.p), 'the hero grain moves in normal motion (the check is not vacuous)').toBeGreaterThan(0);
      expect(await grain(reduced.p), 'the hero grain does not move under reduced motion').toBe(0);

      // One scroll from top to bottom on both pages at once, every section watched, the board cards watched on the reduced page.
      await Promise.all([startRecording(normal.p, SECTIONS), startRecording(reduced.p, SECTIONS)]);
      const flightsR = watchFlights(reduced.p, '#recruitment', phone ? 52_000 : 42_000).catch((e: Error) => ({ animated: [`watch failed: ${e.message}`], offRest: -1, columns: {} as Record<string, number[]> }));
      const flightsN = watchFlights(normal.p, '#recruitment', phone ? 52_000 : 42_000).catch((e: Error) => ({ animated: [`watch failed: ${e.message}`], offRest: -1, columns: {} as Record<string, number[]> }));
      await Promise.all([scrollThrough(normal.p), scrollThrough(reduced.p)]);
      await sleep(16_000);
      const [a, b] = await Promise.all([stopRecording(normal.p), stopRecording(reduced.p)]);
      const started = SECTIONS.filter((id) => (a.steps[id]?.length ?? 0) > 1);
      expect(started.length, `demos start in normal motion while the page is scrolled (not vacuous): ${started.join(', ')}`).toBeGreaterThanOrEqual(8);
      const diffs: string[] = [];
      for (const id of started) {
        const sa = a.steps[id]!, sb = b.steps[id] ?? [];
        if (sb.length < 2) { diffs.push(`${id}: starts in normal motion, never starts under reduced motion`); continue; }
        const cut = Math.min(a.end - sa[1]!.t, b.end - sb[1]!.t) - 2 * BLINK;
        const d = sameRun(sa, sb, 250, cut);
        if (d.length) diffs.push(`${id}: ${d.join('; ')}`);
      }
      expect(diffs, 'under reduced motion every demo plays the states of normal motion, in the same order, each within 250ms (states under 250ms may come or go)').toEqual([]);
      const [fr, fn] = await Promise.all([flightsR, flightsN]);
      expect(fn.animated.length, 'the board card travels in normal motion (not vacuous)').toBeGreaterThan(0);
      expect(fr.animated, 'under reduced motion the board card does not travel').toEqual([]);
      expect(fr.offRest, 'and is never seen between its old place and its new one').toBe(0);
      expect(Object.values(fr.columns).some((c) => c.length > 1), 'and it lands in its new column').toBe(true);
      if (!phone) {
        // Pointer tilt: the open menu leans after the mouse in normal motion, never under reduced motion.
        const tilt = async (p: Page) => {
          await p.evaluate(() => window.scrollTo(0, 0));
          await p.locator('button.pp-site-menu__trigger').first().hover();
          await sleep(300);
          const box = (await p.locator('.pp-site-menu__panel--open').boundingBox())!;
          for (const [fx, fy] of [[0.1, 0.2], [0.9, 0.8], [0.2, 0.9], [0.8, 0.3]]) { await p.mouse.move(box.x + box.width * fx!, box.y + box.height * fy!, { steps: 4 }); await sleep(60); }
          return p.locator('.pp-site-menu').evaluate((m) => `${(m as HTMLElement).style.getPropertyValue('--_rx') || '0deg'} ${(m as HTMLElement).style.getPropertyValue('--_ry') || '0deg'}`);
        };
        expect(await tilt(normal.p), 'the menu tilts after the pointer in normal motion (not vacuous)').not.toBe('0deg 0deg');
        expect(await tilt(reduced.p), 'no pointer tilt under reduced motion').toBe('0deg 0deg');
      }
      // Leaving the route: every timer and observer the landing set is gone once another page shows.
      const before = await pageNow(normal.p);
      await normal.p.evaluate(() => window.scrollTo(0, 0));
      if (phone) {
        await normal.p.locator('.pp-site-header__burger').click();
        await expect(normal.p.locator('.pp-site-sheet')).toHaveClass(/pp-site-sheet--open/);
        await normal.p.locator('.pp-site-sheet a[href="/sign-in"]').first().click();
      } else await normal.p.locator('a.pp-site-header__login[href="/sign-in"]').click();
      await normal.p.waitForURL(/\/sign-in/);
      await sleep(800);
      const left = await waiting(normal.p, before);
      expect(left.timers, 'leaving / leaves no timer of the landing waiting').toEqual([]);
      expect(left.observers, 'and no observer watching').toBe(0);
      // Leaving early, before the lower demos were ever seen: their view watchers go too.
      const { p: early } = await open(normal.ctx, origin + '/');
      await sleep(1500);
      const before2 = await pageNow(early);
      if (phone) {
        await early.locator('.pp-site-header__burger').click();
        await expect(early.locator('.pp-site-sheet')).toHaveClass(/pp-site-sheet--open/);
        await early.locator('.pp-site-sheet a[href="/sign-in"]').first().click();
      } else await early.locator('a.pp-site-header__login[href="/sign-in"]').click();
      await early.waitForURL(/\/sign-in/);
      await sleep(800);
      const left2 = await waiting(early, before2);
      expect(left2.timers, 'leaving / at once leaves no timer of the landing waiting').toEqual([]);
      expect(left2.observers, 'and no observer watching a demo that was never seen').toBe(0);
    } finally { await normal.ctx.close(); await reduced.ctx.close(); }

    // data-site-still: scrolled top to bottom, nothing animates, no timer waits, no animation frame loop.
    const still = await make('no-preference', true);
    try {
      await scrollThrough(still.p, 300);
      await sleep(3000);
      // The typing caret (pp-site-blink) is left out, as in SITE-03/04: the design system has no still rule for it.
      expect((await running(still.p)).filter((x) => !/^pp-site-blink /.test(x)), 'with data-site-still no animation runs').toEqual([]);
      expect((await waiting(still.p)).timers, 'and no timer waits').toEqual([]);
      expect(await framesIn(still.p, 1000), 'and nothing asks for animation frames').toBe(0);
    } finally { await still.ctx.close(); }
  });

  // ---------------------------------------------------------------- AC-5
  test('AC-5 speed and downloads: at 390 in the spec profile LCP at most 2.5s and CLS at most 0.1 (median of five); with JavaScript off the prerendered / paints its header, headline and Log in; the first load asks only the own host and Google Fonts, nothing under /dev/; images below the first screen lazy, every image sized', async ({ page, browser }) => {
    test.setTimeout(8 * 60_000);
    const origin = await built();
    const phone = isPhone(page);
    if (phone) {
      const v = await vitals(browser, origin + '/');
      const runs = v.all.map((x) => `LCP ${x.lcp}ms (${x.lcpElement}) CLS ${x.cls}`).join('; ');
      expect(v.lcp, `largest contentful paint, median of five: ${runs}`).toBeGreaterThan(0);
      expect(v.lcp, `largest contentful paint at most 2.5s, median of five: ${runs}`).toBeLessThanOrEqual(2500);
      // SITE-05.3 (NH-341): the 0.1 limit at 390 is back (SITE-05.1 had split it out). Every load's CLS is written on the test.
      test.info().annotations.push({ type: 'info', description: `SITE-05.3 (NH-341): median CLS at 390 ${v.cls}: ${runs}` });
      expect(v.all.map((x) => Number.isFinite(x.cls) && x.cls >= 0), `cumulative layout shift measured on each of the five loads: ${runs}`).toEqual([true, true, true, true, true]);
      expect(v.cls, `cumulative layout shift at most 0.1, median of five: ${runs}`).toBeLessThanOrEqual(0.1);
    }
    // JavaScript off: the prerendered page itself.
    const off = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 }, isMobile: phone, hasTouch: phone, javaScriptEnabled: false });
    try {
      const { p, status } = await open(off, origin + '/');
      expect(status, 'JavaScript off: / is a file of the build').toBe(200);
      await expect(p.locator('header.pp-site-header'), 'the header paints').toBeVisible();
      await expect(p.locator('h1').first(), 'the hero headline paints').toBeVisible();
      await expect(p.locator('h1').first()).toContainText('Every employee');
      const login = p.locator('a', { hasText: /^\s*Log in\s*$/ }).first();
      await expect(login, '"Log in" is in the page').toHaveAttribute('href', /\/sign-in$/);
      if (!phone) await expect(login, 'and shows at desktop width').toBeVisible();
    } finally { await off.close(); }
    // The first load, scrolled to the bottom: hosts, /dev/, images.
    const ctx = await ctxFor(browser, page);
    try {
      const asked: string[] = [];
      ctx.on('request', (r) => asked.push(r.url()));
      const { p } = await open(ctx, origin + '/');
      const imgs = await p.evaluate(() => Array.from(document.querySelectorAll('img')).map((i) => ({ src: i.getAttribute('src') ?? '', w: i.getAttribute('width'), h: i.getAttribute('height'), lazy: i.loading === 'lazy', below: i.getBoundingClientRect().top + scrollY >= innerHeight })));
      await scrollThrough(p, 150);
      await p.waitForLoadState('networkidle');
      const own = new URL(origin).host;
      expect(asked.filter((u) => !/^(data|blob):/.test(u) && ![own, 'fonts.googleapis.com', 'fonts.gstatic.com'].includes(new URL(u).host)), 'only the own host and Google Fonts are asked').toEqual([]);
      expect(asked.filter((u) => /^\/dev(\/|$)/.test(new URL(u).pathname) || /parity-page|design-system-page/.test(u)), 'nothing under /dev/ is asked').toEqual([]);
      expect(imgs.filter((i) => !i.w || !i.h).map((i) => i.src), 'every image has width and height').toEqual([]);
      expect(imgs.filter((i) => i.below && !i.lazy).map((i) => i.src), 'images below the first screen are lazy loaded').toEqual([]);
    } finally { await ctx.close(); }
  });

  // ---------------------------------------------------------------- AC-6
  test('AC-6 no kit-only leftovers on / and /Home: no -d/-p or l?d-h ids, no stage, no data-site-module, no kit script; the header shrinks from the window and the sheet covers the window; scrolling does not open the Ask Batsi peek, its button does; every aria-labelledby resolves', async ({ page, browser }) => {
    test.setTimeout(5 * 60_000);
    const origin = await built();
    const phone = isPhone(page);
    const fails: string[] = [];
    for (const route of ROUTES) {
      const ctx = await ctxFor(browser, page);
      try {
        const { p, status } = await open(ctx, origin + route);
        if (status !== 200) { fails.push(`${route}: answered ${status}`); continue; }
        const left = await p.evaluate(() => {
          const out: string[] = [];
          for (const el of Array.from(document.querySelectorAll('[id]'))) {
            if (/^l[a-z][dp]-h$/.test(el.id)) out.push(`kit heading id "${el.id}"`);
            else if (el.matches('section, h1, h2, h3, h4, h5, h6') && /-(d|p)$/.test(el.id)) out.push(`kit id "${el.id}" on ${el.tagName.toLowerCase()}`);
          }
          if (document.querySelector('.pp-site-stage, [data-site-page], [data-site-main], [data-screen]')) out.push('a kit stage wrapper is on the page');
          if (document.querySelector('[data-site-module]')) out.push('a data-site-module attribute is on the page');
          for (const s of Array.from(document.querySelectorAll('script[src], link[href]'))) { const u = s.getAttribute('src') ?? s.getAttribute('href') ?? ''; if (/ui_kits|scripts\/preview|site-landing(-[a-z]+)?\.js/.test(u)) out.push(`kit file loaded: ${u}`); }
          if (/ui_kits|scripts\/preview\//.test(document.documentElement.outerHTML)) out.push('a kit path is in the page');
          for (const el of Array.from(document.querySelectorAll('[aria-labelledby]'))) for (const id of (el.getAttribute('aria-labelledby') ?? '').split(/\s+/).filter(Boolean)) { const t = document.getElementById(id); if (!t || !(t.textContent ?? '').trim()) out.push(`aria-labelledby "${id}" on ${el.tagName.toLowerCase()}#${el.id} points at ${t ? 'an empty element' : 'nothing'}`); }
          return out;
        });
        fails.push(...left.map((x) => `${route}: ${x}`));
        // The header shrinks after 24px of window scroll and stays at the top of the window.
        const scrolledAt = async (y: number) => { await p.evaluate((y) => window.scrollTo(0, y), y); await sleep(250); return p.locator('header.pp-site-header').evaluate((h) => h.classList.contains('pp-site-header--scrolled')); };
        if (await scrolledAt(0)) fails.push(`${route}: the header is shrunk at the top of the page`);
        if (!(await scrolledAt(24 + 16))) fails.push(`${route}: the header does not shrink after 24px of window scroll`);
        await scrolledAt(1600);
        const top = await p.locator('header.pp-site-header').evaluate((h) => Math.round(h.getBoundingClientRect().top));
        if (Math.abs(top) > 1) fails.push(`${route}: after a scroll the header sits ${top}px from the top of the window`);
        if (phone) {
          // The sheet covers the window, wherever the page is scrolled.
          await p.locator('.pp-site-header__burger').click();
          await expect(p.locator('.pp-site-sheet')).toHaveClass(/pp-site-sheet--open/);
          await sleep(500);
          const r = await p.evaluate(() => { const s = document.querySelector('.pp-site-sheet')!.getBoundingClientRect(); const b = document.querySelector('.pp-site-sheet__panel')!.getBoundingClientRect(); return { s: [s.left, s.top, s.right, s.bottom].map(Math.round), b: [b.top, b.bottom, b.right].map(Math.round), vw: innerWidth, vh: innerHeight }; });
          if (r.s.join() !== [0, 0, r.vw, r.vh].join()) fails.push(`${route}: the open sheet covers ${r.s.join(',')}, not the window 0,0,${r.vw},${r.vh}`);
          if (Math.abs(r.b[0]!) > 1 || Math.abs(r.b[1]! - r.vh) > 1 || Math.abs(r.b[2]! - r.vw) > 1) fails.push(`${route}: the sheet panel is not the window's full height at its right edge (${r.b.join(',')})`);
          await p.keyboard.press('Escape');
        }
        if (route === '/') {
          // Scrolling the whole page never opens the Ask Batsi peek; the hero's Ask Batsi button does.
          await p.evaluate(() => window.scrollTo(0, 0));
          await scrollThrough(p, 300);
          await sleep(1500);
          await p.evaluate(() => window.scrollTo(0, 0));
          await sleep(800);
          const opened = await p.locator('.pp-site-peek.pp-site-peek--open, .pp-site-peek:not([inert])').count();
          if (opened) fails.push('/: scrolling the page opened the Ask Batsi peek');
          await p.locator('.pp-site-hero button[aria-controls]', { hasText: 'Ask Batsi' }).click();
          await expect(p.locator('.pp-site-peek'), 'the hero Ask Batsi button opens the peek (not vacuous)').toHaveClass(/pp-site-peek--open/);
        }
      } finally { await ctx.close(); }
    }
    expect(fails, 'no kit-only leftovers').toEqual([]);
  });

  // ---------------------------------------------------------------- AC-7
  test('AC-7 no "pepla" on / or /Home: visible text, every href, src, srcset, title, meta, favicon and Open Graph value, and the name of every file the first load of / asks for; verify-public-names runs after the build and passes', async ({ page, browser }) => {
    test.setTimeout(5 * 60_000);
    const origin = await built();
    const fails: string[] = [];
    for (const route of ROUTES) {
      const ctx = await ctxFor(browser, page);
      try {
        const asked: string[] = [];
        ctx.on('request', (r) => asked.push(r.url()));
        const { p, status } = await open(ctx, origin + route);
        if (status !== 200) { fails.push(`${route}: answered ${status}`); continue; }
        await scrollThrough(p, 150);
        const vals = await p.evaluate(() => {
          const out: string[] = [document.title, document.body.innerText];
          for (const el of Array.from(document.querySelectorAll('[href], [src], [srcset]'))) for (const a of ['href', 'src', 'srcset']) { const v = el.getAttribute(a); if (v) out.push(`${a}=${v}`); }
          for (const m of Array.from(document.querySelectorAll('meta'))) out.push(Array.from(m.attributes).map((x) => `${x.name}=${x.value}`).join(' '));
          for (const l of Array.from(document.querySelectorAll('link'))) out.push(Array.from(l.attributes).map((x) => `${x.name}=${x.value}`).join(' '));
          return out;
        });
        fails.push(...vals.filter((v) => /pepla/i.test(v)).map((v) => `${route}: ${v.match(/.{0,40}pepla.{0,40}/i)![0]}`));
        if (route === '/') fails.push(...asked.filter((u) => /pepla/i.test(new URL(u).pathname)).map((u) => `/ asks for ${new URL(u).pathname}`));
        if (route === '/') expect(asked.length, 'the first load asks for files (not vacuous)').toBeGreaterThan(3);
      } finally { await ctx.close(); }
    }
    expect(fails, 'no "pepla" anywhere a visitor can see or that / downloads').toEqual([]);
    const pkg = JSON.parse(readFileSync(join(PEPLA_WEB, 'package.json'), 'utf8')) as { scripts: Record<string, string> };
    expect(pkg.scripts['postbuild'] ?? '', 'npm run build runs verify-public-names after the build').toMatch(/verify-public-names/);
    const r = spawnSync('node', ['scripts/verify-public-names.mjs', builtSite().dir], { cwd: PEPLA_WEB, encoding: 'utf8' });
    expect(r.status, `verify-public-names passes on the build: ${(r.stdout + r.stderr).slice(-600)}`).toBe(0);
  });

  // ---------------------------------------------------------------- AC-8
  test('AC-8 /Home is prerendered: the build holds a file for /Home whose head and body equal those of /', async () => {
    once('reads the build once');
    test.setTimeout(15 * 60_000);
    const dir = builtSite().dir;
    const home = prerenderedFile(dir, 'Home');
    expect(home, 'the build holds Home/index.html or Home.html').toBeTruthy();
    const root = prerenderedFile(dir, '')!;
    const part = (html: string, tag: string) => html.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*)</${tag}>`))?.[1] ?? `NO ${tag}`;
    const a = readFileSync(root, 'utf8'), b = readFileSync(home!, 'utf8');
    expect(part(a, 'body'), '/ is a prerendered landing (not vacuous)').toContain('Every employee');
    expect(part(b, 'head'), 'the head of /Home is the head of /').toBe(part(a, 'head'));
    expect(part(b, 'body'), 'the body of /Home is the body of /').toBe(part(a, 'body'));
  });

  // ---------------------------------------------------------------- AC-9
  test('AC-9 nothing else changes: only the site, the public pages, the route files, the site tests, parity, angular.json, styles.css, README, the design system sync output and its scripts', async () => {
    once('reads the repository once');
    const git = (...a: string[]) => execFileSync('git', a, { cwd: PEPLA_WEB, encoding: 'utf8' }).trim();
    let base = '';
    for (const ref of ['origin/develop', 'develop']) { try { base = git('merge-base', 'HEAD', ref); break; } catch { /* next */ } }
    // CI checks out the pull request's merge commit with no develop branch: its first parent is develop's tip (never the commit itself).
    if (!base && process.env['GITHUB_ACTIONS'] === 'true') {
      try { git('rev-parse', '--verify', '-q', 'HEAD^1'); } catch { git('fetch', '--no-tags', '--quiet', '--depth=2', 'origin', process.env['GITHUB_SHA'] ?? git('rev-parse', 'HEAD')); }
      try { base = git('rev-parse', 'HEAD^1'); } catch { /* stays empty */ }
      if (base && base === git('rev-parse', 'HEAD')) base = '';
    }
    expect(base, 'develop is known (git merge-base HEAD origin/develop)').not.toBe('');
    const changed = git('diff', '--name-only', '--no-renames', base, 'HEAD', '--', '.').split('\n').filter(Boolean).map((f) => f.replace(/^pepla-web\//, ''));
    // A pull request that changes no site file (another card) has nothing to judge here.
    // Child lock site-05.4 (NH-388): in the pull request that adds NH-388's card, its moves of site-01 (home link names the company) and of these site-03/04/05 file rules are not a site change.
    if (changed.includes('e2e/acceptance/cards/nh-388.md')) changed.splice(0, changed.length, ...changed.filter((f) => !/^e2e\/acceptance\/site-0[1345]\.spec\.ts$/.test(f)));
    // NH-396 step C (lock nh-396-page): its own pull request leads the site's "Get started" links to the sign-up page; not a site card, so this file rule has nothing to judge there.
    if (changed.includes('e2e/acceptance/nh-396-page.spec.ts')) changed.splice(0, changed.length);
    // Child lock site-05.5 (NH-501): its own pull request adds its tests beside a change to the site; those test files are not a site change. The rest of the pull request is still judged.
    changed.splice(0, changed.length, ...changed.filter((f) => !/^e2e\/acceptance\/(nh-501\.spec\.ts|cards\/nh-501\.md|support\/nh-501\/[\w-]+\.ts)$/.test(f)));
    // Child lock site-05.6 (NH-502): the pull request that adds NH-502's card moves the light mark out of the site's folder and puts the Light or Dark choice in the app. Exactly its own app files and tests are left out here; the rest of it is still judged.
    if (changed.includes('e2e/acceptance/cards/nh-502.md')) changed.splice(0, changed.length, ...changed.filter((f) => !/^(e2e\/acceptance\/(nh-502\.spec\.ts|nh-485\.spec\.ts|cards\/nh-502\.md|support\/nh-502\/[\w-]+\.ts)|src\/index\.html|src\/app\/(app|core\/theme(\.spec)?|features\/(hr\/hr|admin\/admin|recruitment\/manager|start\/employee)-shell)\.ts)$/.test(f)));
    test.skip(!changed.some((f) => /^src\/app\/ds\/site\//.test(f) || /^src\/app\/features\/public\//.test(f) || /^e2e\/acceptance\/(site-\d{2}\.spec\.ts|support\/site-\d{2}\/|cards\/site-\d{2}\.md)/.test(f)), 'this pull request changes no site file');
    const allowed = (f: string) => /^src\/app\/ds\/site\//.test(f) || /^src\/app\/features\/public\//.test(f) || /^src\/app\/(app\.routes|app\.routes\.server|site\.routes)\.ts$/.test(f)
      || /^e2e\/acceptance\/(site-\d{2}\.spec\.ts|onb-09\.spec\.ts|cards\/site-\d{2}\.md)$/.test(f) || /^e2e\/acceptance\/support\/site-\d{2}\//.test(f) || /^e2e\/parity\//.test(f)
      || f === 'angular.json' || f === 'src/styles.css' || f === 'README.md' || /^src\/styles\/design-system\//.test(f) || f === 'src/app/ds/core/icon.registry.ts'
      || /^scripts\/(design-system-sync\.mjs|verify-design\.mjs|verify-design\.test\.mjs)$/.test(f);
    expect(changed.filter((f) => !allowed(f) || /\.\./.test(f)), 'this card changes only the site, the public pages, the route files, the site tests and the design system sync').toEqual([]);
    expect(changed.filter((f) => f === 'src/app/ds/all.ts' || (f.startsWith('src/app/features/') && !f.startsWith('src/app/features/public/'))), 'ds/all.ts and the signed-in features are untouched').toEqual([]);
    // SITE-05.2 (NH-339 decision 3): the budgets in angular.json are pinned by SITE-07 AC-2 on every pull request, not here.
  });

  // ---------------------------------------------------------------- dev test
  test('DEV after the merge, on the pepla-dev web address: / matches the kit at 1440 and 390 (AC-1 rule) and LCP at most 2.5s, CLS at most 0.1 at 390 (median of five) @pepla-dev', async ({ page, browser, baseURL }) => {
    const host = new URL(baseURL!).hostname;
    test.skip(!ON_DEV || /^(localhost|127\.0\.0\.1)$/.test(host), 'judged only after the merge, on the pepla-dev web address (not ng serve)');
    test.setTimeout(10 * 60_000);
    const origin = new URL(baseURL!).origin;
    const w = isPhone(page) ? 390 : 1440;
    expect(await parity(browser, origin, origin + '/', w, true), `/ on pepla-dev matches the kit at ${w}`).toEqual([]);
    if (isPhone(page)) {
      const v = await vitals(browser, origin + '/');
      const runs = v.all.map((x) => `LCP ${x.lcp}ms (${x.lcpElement}) CLS ${x.cls}`).join('; ');
      expect(v.lcp, `largest contentful paint on pepla-dev at most 2.5s, median of five: ${runs}`).toBeLessThanOrEqual(2500);
      expect(v.lcp, 'measured (not vacuous)').toBeGreaterThan(0);
      // SITE-05.3 (NH-341): the 0.1 limit at 390 on pepla-dev is back, here as in AC-5. Every load's CLS is written on the test.
      test.info().annotations.push({ type: 'info', description: `SITE-05.3 (NH-341): median CLS at 390 on pepla-dev ${v.cls}: ${runs}` });
      expect(v.all.map((x) => Number.isFinite(x.cls) && x.cls >= 0), `cumulative layout shift on pepla-dev measured on each of the five loads: ${runs}`).toEqual([true, true, true, true, true]);
      expect(v.cls, `cumulative layout shift on pepla-dev at most 0.1, median of five: ${runs}`).toBeLessThanOrEqual(0.1);
    }
  });
});
