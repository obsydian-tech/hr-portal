import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, test } from './support/fixtures';
import { ANCHORS_ALLOWED, CHROME, HOME, LEARN, PAGES, SOON, regionsOf, type Region, type Want } from './support/site-16/map';
import { MENU_LIST, deviceOf, entriesOf, entryNamed, h1Of, onTop, openMenu, openSheet, openSite, pathOf, pixelShare, sleep, stableBox, stateOf, tabWalk, watch } from './support/site-16/links';
import { allowed, changedFiles, outside, refused } from './support/site-16/files';
import { LOOK } from './support/site-16/look';
import { carriesNotes } from './support/site-19/file-rules';

/**
 * SITE-16 · Point the site's links at the Learn more pages (Jira NH-221, epic NH-202). One test per acceptance criterion, written from the card before the code.
 * Spec: /mnt/project-files/onboarding-cards/specs/NH-221.md (decisions D-221.1 to D-221.10). Notes: ./cards/site-16.md. No backend, no dev test (D-221.7).
 *
 * The link map (every entry, its region and what it must become) is support/site-16/map.ts, copied from the spec's "Link map". Each test runs at 1280 and 390
 * wide: the desktop menu is judged at 1280, the phone sheet at 390, the footer, the home page and the six pages at both. Run with `E2E_BASE_URL` pointing at a
 * running `ng serve`.
 */

const once = (why: string) => test.skip(test.info().project.name === 'phone-390', `Runs once, in desktop-1280: ${why}`);
const isTo = (w: Want): w is { to: string } => 'to' in w;
const isOff = (w: Want): w is { off: true } => 'off' in w;
const isSame = (w: Want): w is { same: string } => 'same' in w;
const rowsOf = (r: Region, pick: (w: Want) => boolean) => Object.entries(r.rows).filter(([, w]) => pick(w));

/** The region's entries keyed by words; a region with two entries of the same words keeps both (the test reports it). */
async function byName(page: Page, r: Region) {
  const all = await entriesOf(page, r);
  const m = new Map<string, typeof all>();
  for (const e of all) m.set(e.name, [...(m.get(e.name) ?? []), e]);
  return { all, m };
}

/** The entry's box measured from its parent's box, so a part of the page above that grows or shrinks does not count as the entry moving. */
const placeIn = (e: import('@playwright/test').Locator) => e.evaluate((el) => {
  const r = el.getBoundingClientRect(); const s = (el.parentElement ?? document.body).getBoundingClientRect();
  return { x: r.left - s.left, y: r.top - s.top, width: r.width, height: r.height };
});

/** Puts the pointer where it touches no entry: the open panel's corner for a menu entry (so the list stays open), else the window's corner. */
async function rest(page: Page, r: Region): Promise<void> {
  const panel = /^menu/.test(r.key) ? await page.locator('.pp-site-menu__panel--open').first().boundingBox({ timeout: 2_000 }).catch(() => null) : null;
  await page.mouse.move(panel ? panel.x + 3 : 1, panel ? panel.y + 3 : 1);
  await sleep(150);
}

/** A picture of the entry where it is on screen (a page picture clipped to its box: an element picture would scroll the page itself). */
const shotOf = async (page: Page, e: import('@playwright/test').Locator) => {
  const b = await e.boundingBox({ timeout: 2_000 }).catch(() => null);
  const v = page.viewportSize()!;
  if (!b || b.width < 1 || b.height < 1 || b.y + b.height <= 0 || b.y >= v.height) return null;
  return page.screenshot({ clip: { x: b.x, y: b.y, width: Math.max(1, b.width), height: Math.max(1, b.height) }, animations: 'disabled', caret: 'hide' });
};

/** A picture taken once the entry holds still: retaken until two shots 300ms apart agree (at most 3 tries). */
const stillShot = async (page: Page, e: import('@playwright/test').Locator) => {
  let shot = await shotOf(page, e);
  for (let i = 0; i < 3 && shot; i++) {
    await sleep(300);
    await stableBox(e);
    const again = await shotOf(page, e);
    if (!again) return null;
    const still = (await pixelShare(page, shot, again)) <= 0.002;
    shot = again;
    if (still) break;
  }
  return shot;
};

/** Puts an inactive entry where it can be pressed: its menu list open (1280), the sheet open (390), or (menu and sheet closed) scrolled into view. */
async function reveal(page: Page, r: Region, name: string): Promise<void> {
  if (r.key === 'menu' || r.key === 'menu foot') {
    const open = await page.locator('.pp-site-menu__panel--open').count();
    const want = MENU_LIST[name]!;
    const cur = open ? await page.locator('.pp-site-menu__panel--open').first().getAttribute('id') : null;
    const trig = page.locator('nav.pp-site-menu button.pp-site-menu__trigger', { hasText: want }).first();
    if (cur !== (await trig.getAttribute('aria-controls'))) await openMenu(page, want);
    return;
  }
  if (r.key === 'sheet' || r.key === 'sheet buttons') {
    if (!(await page.locator('.pp-site-sheet--open').count())) await openSheet(page);
    const e = await entryNamed(page, r, name);
    await e.scrollIntoViewIfNeeded();
    return;
  }
  if (await page.locator('.pp-site-menu__panel--open').count()) { await page.keyboard.press('Escape'); await sleep(300); }
  if (await page.locator('.pp-site-sheet--open').count()) { await page.keyboard.press('Escape'); await sleep(500); }
  const e = await entryNamed(page, r, name);
  await e.scrollIntoViewIfNeeded();
  await sleep(700); // reveal motion (one stagger) finishes
}

/** AC-4 on one page: (a) attributes and pills, (b) the Tab order, (c) a press changes nothing, (d) the look at rest and the place, (e) axe. */
async function judgeInactive(page: Page, path: string): Promise<{ bad: string[]; judged: number; pressed: number; pictured: number; twinned: number; pinned: number }> {
    const d = deviceOf(page);
    const bad: string[] = [];
    let judged = 0, pressed = 0, pictured = 0, twinned = 0, pinned = 0;
    // Reduced motion: the menu panel does not tilt under the pointer and things arrive without sliding, so boxes and pictures are read at rest.
    // Still mode (the site's own switch for frozen views, read when a part starts): nothing types, loops or grows, so the page does not move under the test.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.addInitScript(() => document.documentElement.setAttribute('data-site-still', ''));
    await openSite(page, path);
    const regions = regionsOf(path, d);
    // (a) the attributes and the pills
    for (const r of regions) {
      const { m } = await byName(page, r);
      for (const [name] of rowsOf(r, isOff)) {
        const got = m.get(name) ?? [];
        if (got.length !== 1) { bad.push(`${path} ${r.key} "${name}": ${got.length} entries with these words (wants one, same words in the same place)`); continue; }
        const e = got[0]!;
        judged++;
        if (e.tag !== 'A') bad.push(`${path} ${r.key} "${name}": is a <${e.tag.toLowerCase()}>, D-221.1 keeps the same element (<a>)`);
        if (e.href !== null) bad.push(`${path} ${r.key} "${name}": still has href="${e.href}"`);
        if (e.disabled !== 'true') bad.push(`${path} ${r.key} "${name}": aria-disabled is ${JSON.stringify(e.disabled)}, wants "true"`);
        if (e.role !== 'link') bad.push(`${path} ${r.key} "${name}": role is ${JSON.stringify(e.role)}, wants "link" (D-221.1)`);
        if (e.tabindex !== null && Number(e.tabindex) >= 0) bad.push(`${path} ${r.key} "${name}": tabindex="${e.tabindex}" puts it in the Tab order`);
        if (/^(menu|sheet|footer)/.test(r.key) && SOON.includes(name) && e.soon !== 'Coming soon') bad.push(`${path} ${r.key} "${name}": the "Coming soon" pill is gone ("${e.soon}")`);
        // D-221.1 "same element and classes": its classes and attribute names are develop's (support/site-16/look.ts), so a class or attribute added to
        // dim or restyle it (which both pictures in (d) would carry) is seen here.
        const pin = LOOK[`${r.key}|${name}`];
        if (pin === undefined) bad.push(`${path} ${r.key} "${name}": control: no develop classes pinned for this entry`);
        else { pinned++; if (e.look !== pin) bad.push(`${path} ${r.key} "${name}": its classes and attributes are ${e.look}, develop has ${pin} (D-221.1 keeps the same element and classes)`); }
        // (d) part one, the look set on the element itself: the picture in (d) below gives the same element an href, so a style bound onto the inactive element
        // (dimmed, recoloured, struck through) would be in both pictures. So it is also read against a twin on the page: a link with exactly the same classes,
        // its own computed look and that of each part inside it (the "Coming soon" pill left out), part by part. Entries with no twin are judged by (d) alone.
        const twin = await (await entryNamed(page, r, name)).evaluate((el) => {
          const props = ['opacity', 'color', 'filter', 'visibility', 'text-decoration-line', 'font-weight', 'font-style', 'background-color', 'mix-blend-mode'];
          const look = (x: Element) => { const cs = getComputedStyle(x); return props.map((p) => `${p}:${cs.getPropertyValue(p)}`).join(';'); };
          const parts = (x: Element) => [x, ...Array.from(x.querySelectorAll('*')).filter((c) => !/^coming soon$/i.test((c.textContent ?? '').trim()) && !c.closest('[class*="soon"]'))];
          const mine = parts(el);
          const t = Array.from(document.querySelectorAll(`${el.tagName.toLowerCase()}[href]:not([aria-disabled]):not([aria-current])`)).find((o) => o.className === el.className && parts(o).map((c) => c.tagName).join() === mine.map((c) => c.tagName).join());
          if (!t) return null;
          const theirs = parts(t);
          // A part that differs from the twin's by design (an icon in its own tone, another picture) is left out with all inside it: parts are paired only
          // where their attributes match, apart from style and the link's own attributes, so a style bound onto a part is still compared.
          const sig = (x: Element) => x.tagName + Array.from(x.attributes).filter((a) => !['style', 'href', 'role', 'aria-disabled', 'tabindex'].includes(a.name)).map((a) => `${a.name}=${a.value}`).sort().join('|');
          const own = mine.filter((c, i) => i > 0 && sig(c) !== sig(theirs[i]!));
          const keep = (c: Element) => c === el || !own.some((o) => o.contains(c));
          return mine.map((c, i) => [c, look(c), look(theirs[i]!)] as const).filter(([c]) => keep(c)).map(([c, a, b]) => [c.tagName, a, b] as const).filter(([, a, b]) => a !== b).map(([tag, a, b]) => `${tag} ${a.split(';').filter((x, i) => x !== b.split(';')[i]).join(';')} (the link: ${b.split(';').filter((x, i) => x !== a.split(';')[i]).join(';')})`);
        }).catch(() => null);
        if (twin) { twinned++; for (const diff of twin) bad.push(`${path} ${r.key} "${name}": looks different from a link with the same classes: ${diff}`); }
      }
    }
    // (c) a press changes nothing, (d) the look at rest is today's (the same entry as a plain `<a href>`, pictured at rest), the words stay in place.
    for (const r of regions) {
      for (const [name] of rowsOf(r, isOff)) {
        if (!(await entriesOf(page, r)).some((e) => e.name === name)) continue;
        await reveal(page, r, name);
        const e = await entryNamed(page, r, name);
        // The page and the entry come to rest first (a smooth scroll, a sheet closing), then the state is read and the entry pressed.
        await rest(page, r);
        const atBefore = (await stableBox(e))?.y ?? Number.NaN;
        const placeBefore = await placeIn(e);
        const before = await stateOf(page);
        const w = watch(page);
        try {
          // Playwright treats aria-disabled="true" as not enabled and would wait: the entry must be shown, then it is pressed where it is (force skips only that wait).
          if (!(await e.isVisible())) throw new Error('not shown');
          if (!(await onTop(e))) throw new Error('something is drawn over it');
          if (d === 'desktop') await e.click({ timeout: 5_000, force: true }); else await e.tap({ timeout: 5_000, force: true });
          pressed++;
        } catch (err) { bad.push(`${path} ${r.key} "${name}": could not be pressed where it shows (${(err as Error).message.split('\n')[0]})`); w.stop(); continue; }
        await sleep(350);
        w.stop();
        const after = await stateOf(page);
        if (after.url !== before.url) bad.push(`${path} ${r.key} "${name}": a press moved the address to ${after.url}`);
        // The entry stays where it is in the window (the browser keeps what is on screen in place when a part above changes height, so scrollY alone can move).
        // Read at rest, as before the press: the pointer leaves the entry (a card lifts under the pointer by design), to its panel's corner in a menu.
        await rest(page, r);
        const at = (await stableBox(e))?.y ?? Number.NaN;
        const placeAfter = await placeIn(e);
        // Moved: the page scrolled (scrollY and the entry's place in the window both changed: a part above that grows while the browser keeps what is on
        // screen in place changes only one of them), or the entry moved inside its parent.
        const scrolled = Math.abs(after.y - before.y) > 2 && !(Math.abs(at - atBefore) <= 2);
        const shifted = Math.abs(placeAfter.x - placeBefore.x) > 2 || Math.abs(placeAfter.y - placeBefore.y) > 2;
        if (scrolled || shifted) bad.push(`${path} ${r.key} "${name}": a press moved the page (scrollY ${before.y} to ${after.y}, the entry ${Math.round(atBefore)} to ${Math.round(at)}px in the window, ${Math.round(placeBefore.y)} to ${Math.round(placeAfter.y)}px in its parent)`);
        if (after.menu !== before.menu) bad.push(`${path} ${r.key} "${name}": a press changed the open menu list ("${before.menu}" to "${after.menu}")`);
        if (after.sheet !== before.sheet) bad.push(`${path} ${r.key} "${name}": a press ${before.sheet ? 'closed' : 'opened'} the sheet`);
        if (w.navs.length || w.docs.length) bad.push(`${path} ${r.key} "${name}": a press navigated (${[...w.navs, ...w.docs].join(', ')})`);
        if (w.errors.length) bad.push(`${path} ${r.key} "${name}": a press logged ${w.errors.join(' | ')}`);
        // A press that left the page (today's "#" goes to the home page) is reported above; the page is opened again so the next entries are judged.
        if (after.url !== before.url || w.navs.length || w.docs.length) { await openSite(page, path); continue; }
        // The look at rest: pointer away, nothing focused, then the same element with an ordinary href and without the two attributes, as develop has it.
        // (a menu entry: the pointer rests on its panel's corner, so the panel stays open; elsewhere it leaves for the window's corner)
        await rest(page, r);
        await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
        await sleep(250);
        await stableBox(e);
        // At rest means the picture holds still: retake it until two shots 300ms apart agree (at most 3 tries), so a part above that is still settling
        // does not count as a different look.
        const shot1 = await stillShot(page, e);
        const box1 = await placeIn(e);
        await e.evaluate((el) => { el.setAttribute('data-s16-was', JSON.stringify([el.getAttribute('role'), el.getAttribute('aria-disabled')])); el.setAttribute('href', '#site-16-rest'); el.removeAttribute('role'); el.removeAttribute('aria-disabled'); });
        await stableBox(e);
        const box2 = await placeIn(e);
        const shot2 = await stillShot(page, e);
        await e.evaluate((el) => { const [role, dis] = JSON.parse(el.getAttribute('data-s16-was')!) as [string | null, string | null]; el.removeAttribute('href'); if (role !== null) el.setAttribute('role', role); if (dis !== null) el.setAttribute('aria-disabled', dis); el.removeAttribute('data-s16-was'); });
        if (!shot1 || !shot2) { bad.push(`${path} ${r.key} "${name}": not on screen to be pictured`); continue; }
        const share = await pixelShare(page, shot1, shot2);
        pictured++;
        if (share > 0.01) bad.push(`${path} ${r.key} "${name}": looks different at rest from the same entry as a link (${(share * 100).toFixed(2)}% of pixels)`);
        if (box1 && box2 && (Math.abs(box1.x - box2.x) > 1 || Math.abs(box1.y - box2.y) > 1 || Math.abs(box1.width - box2.width) > 1 || Math.abs(box1.height - box2.height) > 1)) bad.push(`${path} ${r.key} "${name}": is not where the link would be (${JSON.stringify(box1)} vs ${JSON.stringify(box2)})`);
      }
    }
    // (e) axe (WCAG A and AA) on the page, with a menu list open at 1280 and the sheet open at 390: nothing on an inactive entry.
    const axeOn = async (label: string) => {
      const res = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
      for (const v of res.violations) for (const n of v.nodes) if (/aria-disabled="true"/.test(n.html)) bad.push(`${path} ${label}: axe ${v.id} on ${n.html.slice(0, 120)}`);
    };
    await page.evaluate(() => window.scrollTo(0, 0));
    if (await page.locator('.pp-site-menu__panel--open').count()) { await page.keyboard.press('Escape'); await sleep(300); }
    if (await page.locator('.pp-site-sheet--open').count()) { await page.keyboard.press('Escape'); await sleep(500); }
    await axeOn('page');
    if (d === 'desktop') { await openMenu(page, 'Product'); await axeOn('menu Product open'); await page.keyboard.press('Escape'); }
    else { await openSheet(page); await axeOn('sheet open'); await page.keyboard.press('Escape'); }
    // (b) out of the Tab order, judged last: pressing Tab into the demos starts them, and a running demo changes the page's height under the other checks.
    // Walk the whole page with Tab; walk the whole page with Tab, and at 1280 each menu list open too (the sheet traps focus, so it is walked open at 390).
    const walk = async (label: string, from?: string, presses?: number) => {
      const max = presses ?? (await page.evaluate(() => document.querySelectorAll('a, button, input, select, textarea, [tabindex]').length)) + 10;
      const seen = await tabWalk(page, Math.min(max, 400), from);
      if (seen.filter((s) => s.href).length < 3) bad.push(`${path} ${label}: control: the Tab walk reached fewer than 3 links`);
      for (const s of seen.filter((x) => x.off)) bad.push(`${path} ${label}: Tab reached the inactive entry "${s.name}"`);
    };
    await walk('page');
    // At 1280 each menu list is opened and walked from its trigger through its entries (the open panel follows its trigger in the Tab order).
    if (d === 'desktop') for (const list of ['Product', 'Integrations', 'Resources', 'Company']) {
      const panel = await openMenu(page, list);
      const n = await panel.locator('a').count();
      await walk(`menu ${list} open`, `nav.pp-site-menu button.pp-site-menu__trigger:has-text("${list}")`, n + 2);
      await page.keyboard.press('Escape'); await sleep(300);
    }
    else { await openSheet(page); await walk('sheet open'); await page.keyboard.press('Escape'); await sleep(500); }
    return { bad, judged, pressed, pictured, twinned, pinned };
}

test.use({ launchOptions: { args: ['--disable-lcd-text', '--font-render-hinting=none'] } });

test.describe('SITE-16 the site links to the Learn more pages', () => {
  // ---------------------------------------------------------------- AC-1
  test('AC-1 every link with a page has that address as its href: menu (1280), sheet (390), footer, home page and the six pages', async ({ page }) => {
    test.setTimeout(5 * 60_000);
    const d = deviceOf(page);
    const wrong: string[] = [];
    let judged = 0;
    for (const path of PAGES) {
      await openSite(page, path);
      for (const r of regionsOf(path, d)) {
        const { m } = await byName(page, r);
        for (const [name, w] of rowsOf(r, isTo)) {
          const got = m.get(name) ?? [];
          if (got.length !== 1) { wrong.push(`${path} ${r.key} "${name}": ${got.length} entries with these words`); continue; }
          judged++;
          const e = got[0]!;
          if (e.tag !== 'A' || e.href !== (w as { to: string }).to) wrong.push(`${path} ${r.key} "${name}": <${e.tag.toLowerCase()} href=${JSON.stringify(e.href)}>, wants href="${(w as { to: string }).to}"`);
          if (e.disabled !== null) wrong.push(`${path} ${r.key} "${name}": a link with a page carries aria-disabled="${e.disabled}"`);
        }
      }
    }
    expect(wrong, 'each link with a page has exactly its address (no #, no trailing slash, no other page)').toEqual([]);
    expect(judged, 'control: the map has links with a page on every page').toBeGreaterThan(PAGES.length * 8);
  });

  // ---------------------------------------------------------------- AC-2
  test('AC-2 a click (1280) or tap (390) goes there through the router: no new document, a marker on window survives, the page shows its own h1', async ({ page }) => {
    test.setTimeout(6 * 60_000);
    const d = deviceOf(page);
    const R = (key: string) => [...CHROME, ...regionsOf(HOME, d), ...regionsOf('/product/leave', d)].find((r) => r.key === key)!;
    const learn = (path: string, key: string) => regionsOf(path, d).find((r) => r.key === key)!;
    type Move = { kind: string; from: string; region: Region; name: string; to: string };
    const moves: Move[] = [
      d === 'desktop'
        ? { kind: 'menu', from: HOME, region: R('menu'), name: 'Recruitment', to: '/product/recruitment' }
        : { kind: 'sheet', from: HOME, region: R('sheet'), name: 'Onboarding and Offboarding', to: '/product/onboarding' },
      { kind: 'home page Learn more', from: HOME, region: R('home Learn more'), name: 'Learn more about Leave Management', to: '/product/leave' },
      { kind: 'home page Learn more (security)', from: HOME, region: R('home Learn more'), name: 'Learn more about security and POPIA', to: '/trust' },
      { kind: 'module card', from: HOME, region: R('home module cards'), name: 'Compliance Management', to: '/product/compliance' },
      { kind: 'footer', from: '/product/recruitment', region: R('footer Product'), name: 'Platform', to: '/platform' },
      { kind: 'breadcrumb Home', from: '/product/leave', region: learn('/product/leave', 'breadcrumb'), name: 'Home', to: '/' },
      { kind: 'trust strip', from: '/product/compliance', region: learn('/product/compliance', 'trust strip'), name: 'Security and POPIA', to: '/trust' },
      { kind: 'Works together with', from: '/platform', region: learn('/platform', 'Works together with'), name: 'Leave Management', to: '/product/leave' },
    ];
    const h1 = new Map<string, string>();
    const bad: string[] = [];
    for (const mv of moves) {
      if (!h1.has(mv.to)) h1.set(mv.to, await h1Of(page, mv.to));
      await openSite(page, mv.from);
      if (mv.kind === 'menu') await openMenu(page, MENU_LIST[mv.name]!);
      else if (mv.kind === 'sheet') await openSheet(page);
      const link = await entryNamed(page, mv.region, mv.name);
      if (mv.kind !== 'menu') { await link.scrollIntoViewIfNeeded(); await sleep(700); }
      await page.evaluate(() => { (window as unknown as { __site16: string }).__site16 = 'still here'; });
      const w = watch(page);
      try {
        if (d === 'desktop') await link.click(); else await link.tap();
        await page.waitForURL((u) => u.pathname === mv.to, { timeout: 10_000 }).catch(() => undefined);
        await page.locator('h1').first().waitFor({ state: 'attached' }).catch(() => undefined);
        await sleep(500);
        const got = { path: pathOf(page), marker: await page.evaluate(() => (window as unknown as { __site16?: string }).__site16 ?? null), h1: ((await page.locator('h1').first().textContent().catch(() => '')) ?? '').replace(/\s+/g, ' ').trim(), h1s: await page.locator('h1').count() };
        if (got.path !== mv.to) bad.push(`${mv.kind} "${mv.name}" on ${mv.from}: landed on ${got.path}, wants ${mv.to}`);
        if (got.marker !== 'still here') bad.push(`${mv.kind} "${mv.name}": the page was reloaded (the marker on window is gone)`);
        if (w.docs.length) bad.push(`${mv.kind} "${mv.name}": a new document was requested (${w.docs.join(', ')})`);
        if (got.h1s !== 1 || got.h1 !== h1.get(mv.to)) bad.push(`${mv.kind} "${mv.name}": ${got.h1s} h1, "${got.h1}", wants one h1 "${h1.get(mv.to)}" (as when ${mv.to} is opened directly)`);
        if (w.errors.length) bad.push(`${mv.kind} "${mv.name}": console errors ${w.errors.join(' | ')}`);
      } finally { w.stop(); }
    }
    expect(bad, 'every kind of link moves through the router to its page').toEqual([]);
  });

  // ---------------------------------------------------------------- AC-3
  test('AC-3 the new page opens at its top with the menu or sheet closed, the page can still scroll, and Back returns to the page left', async ({ page }) => {
    test.setTimeout(5 * 60_000);
    const d = deviceOf(page);
    const bad: string[] = [];
    const settleTop = async (label: string) => {
      await page.locator('h1').first().waitFor({ state: 'attached' }).catch(() => undefined);
      // The new page stays at its top: read three times over a second (a late scroll restore would show here).
      for (let i = 0; i < 3; i++) { await sleep(400); const y = await page.evaluate(() => Math.round(scrollY)); if (y !== 0) { bad.push(`${label}: scrollY is ${y} on the new page, wants 0`); break; } }
      const st = await stateOf(page);
      if (st.menu) bad.push(`${label}: a menu list is still open (${st.menu})`);
      if (st.sheet) bad.push(`${label}: the sheet is still open`);
      await page.evaluate(() => window.scrollTo(0, 400));
      await sleep(200);
      if ((await page.evaluate(() => Math.round(scrollY))) < 100) bad.push(`${label}: the new page cannot be scrolled (something still holds it)`);
      await page.evaluate(() => window.scrollTo(0, 0));
    };
    const back = async (label: string, to: string, h1: string) => {
      await page.goBack();
      await page.waitForURL((u) => u.pathname === to, { timeout: 10_000 }).catch(() => undefined);
      await sleep(500);
      const got = ((await page.locator('h1').first().textContent().catch(() => '')) ?? '').replace(/\s+/g, ' ').trim();
      if (pathOf(page) !== to || got !== h1) bad.push(`${label}: Back shows ${pathOf(page)} "${got}", wants ${to} "${h1}"`);
    };

    // 1. A footer link from the very bottom of the home page.
    const homeH1 = await h1Of(page, HOME);
    await openSite(page, HOME);
    const footerLink = await entryNamed(page, CHROME.find((r) => r.key === 'footer Product')!, 'Compliance Management');
    await footerLink.scrollIntoViewIfNeeded();
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await sleep(700);
    expect(await page.evaluate(() => scrollY), 'control: the footer link is pressed from far down the page').toBeGreaterThan(1500);
    if (d === 'desktop') await footerLink.click(); else await footerLink.tap();
    await page.waitForURL((u) => u.pathname === '/product/compliance', { timeout: 10_000 }).catch(() => undefined);
    await settleTop('footer "Compliance Management" from the bottom of /');
    await back('footer move', HOME, homeH1);

    // 2. The menu (1280) or the sheet (390) from half way down a Learn page.
    const fromH1 = await h1Of(page, '/product/recruitment');
    await openSite(page, '/product/recruitment');
    await page.evaluate(() => window.scrollTo(0, 1800));
    await sleep(500);
    expect(await page.evaluate(() => scrollY), 'control: the page is scrolled before the menu is used').toBeGreaterThan(1000);
    if (d === 'desktop') {
      const trig = page.locator('nav.pp-site-menu button.pp-site-menu__trigger', { hasText: 'Product' }).first();
      await trig.click();
      await page.locator('.pp-site-menu__panel--open').first().waitFor();
      await sleep(600);
      await (await entryNamed(page, CHROME.find((r) => r.key === 'menu')!, 'Leave Management')).click();
    } else {
      await openSheet(page);
      await (await entryNamed(page, CHROME.find((r) => r.key === 'sheet')!, 'Leave Management')).tap();
    }
    await page.waitForURL((u) => u.pathname === '/product/leave', { timeout: 10_000 }).catch(() => undefined);
    await settleTop(`${d === 'desktop' ? 'menu' : 'sheet'} "Leave Management" from half way down /product/recruitment`);
    await back(`${d === 'desktop' ? 'menu' : 'sheet'} move`, '/product/recruitment', fromH1);
    expect(bad, 'each move opens the new page at its top, closed and scrollable, and Back returns').toEqual([]);
  });

  // ---------------------------------------------------------------- AC-4
  // One test per page, so a run can spread them: each judges every inactive entry of the map on that page, at its width.
  for (const path of PAGES) {
    test(`AC-4 every link with no page is inactive on ${path}: the same element and look, no href, role="link" aria-disabled="true", out of the Tab order, a press changes nothing, no axe violation`, async ({ page }) => {
      test.setTimeout(10 * 60_000);
      const r = await judgeInactive(page, path);
      expect(r.bad, 'every entry with no page is inactive and looks as it did').toEqual([]);
      expect(r.judged, `control: inactive entries were found on ${path}`).toBeGreaterThan(10);
      expect(r.pressed, 'control: every inactive entry was pressed').toBe(r.judged);
      expect(r.pictured, 'control: every inactive entry was pictured').toBe(r.judged);
      expect(r.pinned, 'control: every inactive entry was read against develop\'s classes').toBe(r.judged);
      expect(r.twinned, 'control: some inactive entries were read against a link with the same classes').toBeGreaterThan(0);
    });
  }

  // ---------------------------------------------------------------- AC-5
  test('AC-5 nothing else moves: each "same" entry keeps its target, and every region holds exactly the entries of the map, in words', async ({ page }) => {
    test.setTimeout(5 * 60_000);
    const d = deviceOf(page);
    const bad: string[] = [];
    let same = 0;
    for (const path of PAGES) {
      await openSite(page, path);
      for (const r of regionsOf(path, d)) {
        const { all, m } = await byName(page, r);
        const want = Object.keys(r.rows).sort();
        const got = all.map((e) => e.name).sort();
        if (JSON.stringify(got) !== JSON.stringify(want)) bad.push(`${path} ${r.key}: entries ${JSON.stringify(got)}, the map has ${JSON.stringify(want)}`);
        for (const [name, w] of rowsOf(r, isSame)) {
          const e = (m.get(name) ?? [])[0];
          if (!e) continue;
          same++;
          if (e.href !== (w as { same: string }).same) bad.push(`${path} ${r.key} "${name}": href ${JSON.stringify(e.href)}, wants "${(w as { same: string }).same}" as today`);
          if (e.disabled !== null) bad.push(`${path} ${r.key} "${name}": an unchanged link was made inactive`);
        }
      }
      // The pilot bar's Book a demo (every page) keeps #demo.
      const pilot = await page.locator('.pp-site-pilot__link').first().getAttribute('href').catch(() => null);
      if (pilot !== '#demo') bad.push(`${path} pilot bar Book a demo: href ${JSON.stringify(pilot)}, wants "#demo"`);
    }
    expect(bad, 'only the entries of the map changed, and each "same" entry kept its target').toEqual([]);
    expect(same, 'control: unchanged entries were judged on every page').toBeGreaterThan(PAGES.length * 4);
  });

  // ---------------------------------------------------------------- AC-6
  test('AC-6 no dead # left: no href="#", every #anchor is on its page (or listed), and on each Learn page every Book a demo scrolls to its own demo band', async ({ page }) => {
    test.setTimeout(10 * 60_000);
    const d = deviceOf(page);
    const bad: string[] = [];
    let clicked = 0;
    // Reduced motion: the page jumps to the band at once. In normal motion a demo above that starts and grows during the smooth scroll can leave the band a few
    // hundred pixels short at 390 (seen on /product/compliance, the same before this card; a leftover in cards/site-16.md), which is not what this test judges.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    for (const path of PAGES) {
      await openSite(page, path);
      const dead = await page.evaluate((allowedAnchors) => Array.from(document.querySelectorAll('a[href^="#"]')).map((a) => a.getAttribute('href')!).filter((h) => h === '#' || (!document.getElementById(decodeURIComponent(h.slice(1))) && !allowedAnchors.includes(h))), ANCHORS_ALLOWED);
      if (dead.length) bad.push(`${path}: links to nowhere ${JSON.stringify([...new Set(dead)])}`);
      if (path === HOME) continue;
      expect(await page.locator('[id="demo"]').count(), `${path}: control: the page has its own demo band`).toBe(1);
      // Every Book a demo on the page: page top, questions, header (1280), pilot bar, footer and the band itself. The sheet's Book a demo is left out: the spec's
      // AC-6 names the page's own links, and today the sheet puts the scroll back where it was when it closes (a leftover for SITE-06, see cards/site-16.md).
      const targets = [
        { label: 'page top', sel: '.pp-site-form-page--learn .pp-site-hero__actions a[href="#demo"]' },
        { label: 'questions', sel: 'section.pp-site-faq a[href="#demo"]' },
        { label: 'header', sel: 'header.pp-site-header a.pp-site-header__primary' },
        { label: 'pilot bar', sel: '.pp-site-pilot__link' },
        { label: 'footer', sel: 'footer.pp-site-footer a.pp-site-footer__link[href="#demo"]' },
        { label: 'closing band', sel: 'section#demo a[href="#demo"]' },
      ];
      for (const t of targets) {
        await page.evaluate(() => window.scrollTo(0, 0));
        await sleep(200);
        const a = page.locator(t.sel).first();
        if (!(await a.count())) { bad.push(`${path} ${t.label}: no Book a demo link to #demo`); continue; }
        if (!(await a.isVisible())) { if (t.label === 'header' && d === 'phone') continue; bad.push(`${path} ${t.label}: Book a demo is not shown`); continue; }
        await a.scrollIntoViewIfNeeded();
        await sleep(t.label === 'page top' ? 300 : 700);
        await page.evaluate(() => { (window as unknown as { __site16: string }).__site16 = 'still here'; });
        const w = watch(page);
        if (d === 'desktop') await a.click(); else await a.tap();
        clicked++;
        let top = Number.NaN;
        // At the band: its top within -120 to 200px of the window's top, or (the band is near the page's end) the page scrolled to its end with the band's top on screen.
        const band = () => page.evaluate(() => { const t = Math.round(document.getElementById('demo')!.getBoundingClientRect().top); const end = scrollY >= document.documentElement.scrollHeight - innerHeight - 2; return { t, ok: (t >= -120 && t <= 200) || (end && t >= -120 && t < innerHeight / 2) }; }).catch(() => ({ t: Number.NaN, ok: false })); // a page that is being left has no context: read as not there
        let at = await band();
        for (let i = 0; i < 25 && !at.ok; i++) { await sleep(200); at = await band(); }
        await sleep(300);
        at = await band();
        top = at.t;
        w.stop();
        await page.waitForLoadState('domcontentloaded').catch(() => {});
        const marker = await page.evaluate(() => (window as unknown as { __site16?: string }).__site16 ?? null).catch(() => null);
        if (pathOf(page) !== path || marker !== 'still here' || w.docs.length) bad.push(`${path} ${t.label}: Book a demo left the page (now ${page.url()}${w.docs.length ? ', new document' : ''})`);
        else if (!at.ok) bad.push(`${path} ${t.label}: Book a demo did not bring the page's own demo band to the top (its top is at ${top}px)`);
        if (pathOf(page) !== path) await openSite(page, path);
      }
    }
    expect(bad, 'no dead links, and #demo stays on its page').toEqual([]);
    expect(clicked, 'control: Book a demo links were pressed on the six pages').toBeGreaterThanOrEqual(LEARN.length * 5);
  });

  // ---------------------------------------------------------------- AC-7
  test('AC-7 the older site locks are all still there and run in full (each is judged by its own run in the same check)', async () => {
    once('reads the test files');
    const dir = __dirname;
    const want = ['site-01', 'site-02', 'site-03', 'site-04', 'site-05', 'site-07', 'site-08', 'site-09', 'site-10', 'site-11', 'site-12', 'site-13', 'site-14', 'site-15', 'help-05'];
    const files = readdirSync(dir).filter((f) => f.endsWith('.spec.ts'));
    const bad: string[] = [];
    for (const k of want) {
      const f = `${k}.spec.ts`;
      if (!files.includes(f)) { bad.push(`${f} is missing`); continue; }
      const text = readFileSync(join(dir, f), 'utf8');
      if (/\b(test|describe)\.(only|fixme)\s*\(|test\.describe\.skip\s*\(/.test(text)) bad.push(`${f} has a .only, .fixme or describe.skip`);
    }
    expect(bad, 'every older site lock is present and none is cut short').toEqual([]);
  });

  // ---------------------------------------------------------------- AC-8
  test('AC-8 the file rule: only the site folder, the public pages, this card\'s tests and its child-lock files; never a route file, app.config.ts, the design system or ds/all.ts', async () => {
    once('reads the repository once');
    const files = changedFiles();
    test.skip(!carriesNotes('site-16', files), 'this change touches none of SITE-16\'s files (another card\'s PR)');
    expect(files.filter((f) => refused(f)), 'files this card may never change').toEqual([]);
    expect(outside(files), 'every changed file is on SITE-16\'s list').toEqual([]);
    // Controls: the rule itself.
    expect(allowed('src/app/ds/site/link.ts') && allowed('src/app/features/public/public-page.ts') && allowed('e2e/acceptance/site-16.spec.ts'), 'control: the card\'s own paths are allowed').toBe(true);
    expect(['src/app/site.routes.ts', 'src/app/app.routes.ts', 'src/app/app.config.ts', 'src/styles/design-system/site.css', 'src/app/ds/all.ts'].filter((f) => !refused(f)), 'control: the forbidden paths are refused').toEqual([]);
  });
});
