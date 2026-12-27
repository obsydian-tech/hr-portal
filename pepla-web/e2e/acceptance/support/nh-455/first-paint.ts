import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type Browser, type Page } from '@playwright/test';
import { PROFILE } from '../site-05/speed';

/**
 * NH-455: the landing page on a phone when the app's stylesheet arrives after the page has painted, which is what happens on the test
 * system. Locally the order is a race, so here it is fixed: every stylesheet of the build is held until the first paint is on screen, then let go.
 * Font files from Google never arrive, so the only font change that can move anything is the stand-in font's.
 */
export type Shift = { t: number; v: number; what: string };
export type Line = { text: string; y: number; h: number };
export type Face = Record<'src' | 'weight' | 'style' | 'stretch' | 'sizeAdjust' | 'ascent' | 'descent' | 'lineGap', string>;

type Watch = { paint: number; shifts: Shift[] };
const OBSERVE = () => {
  const w = window as unknown as { __n455: Watch };
  w.__n455 = { paint: 0, shifts: [] };
  const name = (n?: Node | null) => (n instanceof Element ? `${n.tagName.toLowerCase()}.${String(n.className).split(' ')[0]}` : `text "${(n?.textContent ?? '').trim().slice(0, 24)}"`);
  new PerformanceObserver((l) => { for (const e of l.getEntries()) if (e.name === 'first-contentful-paint') w.__n455.paint = e.startTime; }).observe({ type: 'paint', buffered: true });
  new PerformanceObserver((l) => {
    for (const e of l.getEntries() as Array<PerformanceEntry & { value: number; hadRecentInput: boolean; sources?: Array<{ node?: Node | null }> }>) {
      if (!e.hadRecentInput) w.__n455.shifts.push({ t: Math.round(e.startTime), v: e.value, what: (e.sources ?? []).map((s) => name(s.node)).join(', ') });
    }
  }).observe({ type: 'layout-shift', buffered: true });
};

/** The hero headline's lines: where each drawn line of text sits and how tall it is. */
const headlineLines = (p: Page): Promise<Line[]> => p.evaluate(() => {
  const h1 = document.querySelector('h1');
  if (!h1) return [];
  const out: Array<{ text: string; y: number; h: number }> = [];
  const walk = document.createTreeWalker(h1, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    if (!n.textContent?.trim()) continue;
    const r = document.createRange();
    r.selectNodeContents(n);
    for (const b of r.getClientRects()) out.push({ text: n.textContent.trim(), y: Math.round(b.y * 10) / 10, h: Math.round(b.height * 10) / 10 });
  }
  return out;
});

/**
 * The headline once it is on the page and at rest. The app takes the ready-drawn page away and draws it again when it starts, so for a moment
 * there is no headline, or half of one: read until two looks 200ms apart see the same lines.
 */
async function headlineAtRest(p: Page, when: string): Promise<Line[]> {
  let seen: Line[] = [];
  await expect.poll(async () => {
    const a = await headlineLines(p);
    await p.waitForTimeout(200);
    seen = await headlineLines(p);
    return seen.length > 0 && JSON.stringify(a) === JSON.stringify(seen);
  }, { message: `the headline is on the page and at rest ${when}`, timeout: 60_000 }).toBe(true);
  return seen;
}

/** Whether the machine can draw the stand-in at all (it is a sized Arial Bold or Liberation Sans Bold). */
const standInDrawn = (p: Page): Promise<boolean> => p.evaluate(() => [...document.fonts].some((f) => /^"?Manrope Fallback"?$/.test(f.family) && f.status === 'loaded'));

export type LateStyles = { held: string[]; before: Line[]; after: Line[]; standIn: boolean; cls: number; shifts: Shift[] };

/** One fresh load of `url` at 390 wide with the stylesheets held until after the first paint. `still` asks for reduced motion (to compare boxes). */
export async function lateStyles(browser: Browser, url: string, o: { still: boolean; slow: boolean }): Promise<LateStyles> {
  const ctx = await browser.newContext({ viewport: { width: PROFILE.width, height: PROFILE.height }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, reducedMotion: o.still ? 'reduce' : 'no-preference' });
  try {
    await ctx.addInitScript(OBSERVE);
    const p = await ctx.newPage();
    let letGo = () => {};
    const gate = new Promise<void>((ok) => { letGo = ok; });
    const held: string[] = [];
    const origin = new URL(url).origin;
    await p.route((u) => u.origin === origin && u.pathname.endsWith('.css'), async (r) => { held.push(new URL(r.request().url()).pathname); await gate; await r.continue(); });
    await p.route((u) => u.hostname === 'fonts.gstatic.com', (r) => r.abort());
    if (o.slow) {
      const cdp = await ctx.newCDPSession(p);
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: PROFILE.cpu });
    }
    await p.goto(url, { waitUntil: 'commit', timeout: 60_000 });
    // First paint is on screen and the whole page has been read, with the stylesheets still held.
    await p.waitForFunction(() => (window as unknown as { __n455: Watch }).__n455.paint > 0 && document.readyState !== 'loading' && !!document.querySelector('h1'), undefined, { timeout: 60_000 });
    await p.waitForTimeout(1000);
    const before = await headlineAtRest(p, 'before the stylesheets arrive');
    letGo();
    await p.waitForLoadState('load', { timeout: 60_000 });
    // The build's stylesheets are linked as print sheets that switch on when they arrive.
    await p.waitForFunction(() => [...document.querySelectorAll<HTMLLinkElement>('head link[rel="stylesheet"]')].filter((l) => l.href.startsWith(location.origin)).every((l) => l.sheet && l.media !== 'print'), undefined, { timeout: 60_000 });
    await p.waitForTimeout(2000);
    const after = await headlineAtRest(p, 'after the stylesheets arrive');
    const { shifts } = await p.evaluate(() => (window as unknown as { __n455: Watch }).__n455);
    // The largest session window, as browsers report it (the rule of SITE-05 AC-5).
    let cls = 0, win = 0, first = 0, prev = -Infinity;
    for (const s of shifts) {
      if (s.t - prev > 1000 || s.t - first > 5000) { win = 0; first = s.t; }
      win += s.v; prev = s.t; cls = Math.max(cls, win);
    }
    return { held, before, after, standIn: await standInDrawn(p), cls: Math.round(cls * 1000) / 1000, shifts };
  } finally { await ctx.close(); }
}

/** The "Manrope Fallback" faces a piece of CSS declares, as the browser reads them (spacing, quotes and order of the text do not matter). */
export async function standInFaces(p: Page, css: string): Promise<Face[]> {
  return p.evaluate((text) => {
    const doc = document.implementation.createHTMLDocument('');
    const el = doc.createElement('style');
    el.textContent = text;
    doc.head.append(el);
    return [...el.sheet!.cssRules].filter((r): r is CSSFontFaceRule => r instanceof CSSFontFaceRule).map((r) => r.style).filter((s) => /^["']?Manrope Fallback["']?$/.test(s.getPropertyValue('font-family'))).map((s) => {
      const get = (n: string) => s.getPropertyValue(n).replace(/'/g, '"').replace(/\s+/g, ' ').trim();
      return { src: get('src'), weight: get('font-weight'), style: get('font-style') || 'normal', stretch: get('font-stretch') || 'normal', sizeAdjust: get('size-adjust'), ascent: get('ascent-override'), descent: get('descent-override'), lineGap: get('line-gap-override') };
    });
  }, css);
}

/** What a built page can use for its first paint: the text of the <style> elements in its <head>. */
export async function headStyles(p: Page, html: string): Promise<string[]> {
  return p.evaluate((text) => [...new DOMParser().parseFromString(text, 'text/html').head.querySelectorAll('style')].map((s) => s.textContent ?? ''), html);
}

/** The stylesheets of the build that a page links from its own folder, as text. */
export async function linkedStyles(p: Page, dir: string, html: string): Promise<string[]> {
  const hrefs = await p.evaluate((text) => [...new DOMParser().parseFromString(text, 'text/html').querySelectorAll('link[rel="stylesheet"]')].map((l) => l.getAttribute('href') ?? ''), html);
  return [...new Set(hrefs)].filter((h) => h && !/^(https?:)?\/\//.test(h)).map((h) => join(dir, h.replace(/^\//, '').split(/[?#]/)[0]!)).filter((f) => existsSync(f)).map((f) => readFileSync(f, 'utf8'));
}
