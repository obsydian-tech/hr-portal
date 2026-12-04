import type { Browser, BrowserContext, Page } from '@playwright/test';
import { FREEZE_VIEW, comparePage, measure, openKit, settle, type Device } from '../site-04/landing2';

/**
 * SITE-05 AC-1 and the dev test: the whole landing route against the design system's landing kit page (the oracle SITE-03 and SITE-04 read, at
 * LANDING_KIT_REF, with its preview scripts), motion frozen and every demo on its first step.
 *
 * Widths: 1440, 1024 and 768 read the kit's desktop stage, 390 its phone stage. The desktop stage keeps a 1280px minimum (`--layout-site-breakpoint-nav`)
 * so a narrow screen can draw it smaller; here it is given the window's width instead (`min-width: 0` on the stage, nothing else), so the kit's own
 * container rules lay it out as a 1024 or 768 window would. Nothing of the kit's markup, scripts or design system CSS is changed.
 *
 * The kit page opens its Ask Batsi peek by itself when the peek's frame scrolls into view (a "Kit only" row of DEVIATIONS chunk 14a). The site does not
 * (AC-6). With views frozen it does not open, and `closeKitPeek` closes it should it be open, so a self-opened kit peek is never counted as a miss.
 */

export const WIDTHS = [1440, 1024, 768, 390] as const;
export type Width = (typeof WIDTHS)[number];
export const deviceAt = (w: number): Device => (w < 600 ? 'phone' : 'desktop');

/** A context for one width: a phone at 390 (touch, mobile viewport), a desktop window otherwise. One device pixel per CSS pixel, so a 20000px tall page fits a shot. */
export async function contextAt(browser: Browser, w: number, extra: object = {}): Promise<BrowserContext> {
  const phone = deviceAt(w) === 'phone';
  return browser.newContext({ viewport: { width: w, height: phone ? 844 : 900 }, isMobile: phone, hasTouch: phone, deviceScaleFactor: 1, ...extra });
}

/** The site route in `p`, views frozen (no demo starts), fonts loaded, motion stopped. */
export async function openRoute(ctx: BrowserContext, url: string): Promise<{ page: Page; status: number }> {
  await ctx.addInitScript(FREEZE_VIEW);
  const page = await ctx.newPage();
  const res = await page.goto(url);
  await page.waitForLoadState('networkidle');
  await settle(page);
  return { page, status: res?.status() ?? 0 };
}

/** Closes the kit's peek if its own script opened it (it never opens with views frozen; this keeps the oracle honest if a later kit ref changes that). */
export async function closeKitPeek(kp: Page): Promise<boolean> {
  return kp.evaluate(() => {
    let was = false;
    document.querySelectorAll('.pp-site-peek').forEach((el) => { if (el.classList.contains('pp-site-peek--open')) was = true; el.classList.remove('pp-site-peek--open'); el.setAttribute('aria-hidden', 'true'); el.querySelectorAll('.pp-site-chat__body').forEach((b) => (b.innerHTML = '')); });
    return was;
  });
}

/** The kit landing page at width `w`, views frozen, motion stopped, peek closed. */
export async function openKitAt(ctx: BrowserContext, origin: string, w: number): Promise<Page> {
  const kp = await ctx.newPage();
  await openKit(kp, origin, deviceAt(w), true, w);
  await kp.addStyleTag({ content: '.pp-site-stage--desktop{min-width:0!important}' });
  await settle(kp);
  await closeKitPeek(kp);
  await kp.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  return kp;
}

/** The page's height and the kit stage's height, in CSS px. */
export async function heights(p: Page, kp: Page): Promise<{ page: number; kit: number }> {
  const page = await p.evaluate(() => document.documentElement.scrollHeight);
  const kit = await kp.evaluate(() => (document.querySelector('.pp-site-stage') as HTMLElement).getBoundingClientRect().height);
  return { page, kit };
}

/** The share of pixels that differ between two PNGs of the same size (a moved or missing thing counts; text rasterised a half pixel apart does not). The SITE-04 rule. */
async function diff(p: Page, a: Buffer, b: Buffer): Promise<{ bad: number; total: number }> {
  return p.evaluate(async ([a, b]) => {
    const load = (src: string) => new Promise<HTMLImageElement>((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = src; });
    const [A, B] = await Promise.all([load(a!), load(b!)]);
    const w = Math.max(A.width, B.width), h = Math.max(A.height, B.height);
    const data = (img: HTMLImageElement) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d')!; x.fillStyle = '#f0f'; x.fillRect(0, 0, w, h); x.drawImage(img, 0, 0); return x.getImageData(0, 0, w, h).data; };
    const da = data(A), db = data(B);
    const far = (i: number, j: number) => Math.abs(da[i]! - db[j]!) > 24 || Math.abs(da[i + 1]! - db[j + 1]!) > 24 || Math.abs(da[i + 2]! - db[j + 2]!) > 24;
    const far2 = (i: number, j: number) => Math.abs(db[i]! - da[j]!) > 24 || Math.abs(db[i + 1]! - da[j + 1]!) > 24 || Math.abs(db[i + 2]! - da[j + 2]!) > 24;
    let bad = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4, up = y > 0 ? i - w * 4 : i, down = y < h - 1 ? i + w * 4 : i;
      if (far(i, i) && far(i, up) && far(i, down) && far2(i, up) && far2(i, down)) bad++;
    }
    return { bad, total: w * h };
  }, [`data:image/png;base64,${a.toString('base64')}`, `data:image/png;base64,${b.toString('base64')}`]);
}

const CHUNK = 2000;

/**
 * The whole page against the whole kit stage, picture by picture: both are cut into 2000px bands from the top (the kit stage's top on the kit page,
 * the page's top on the site) and each band pair is compared. Returns the share of differing pixels over the taller of the two, and the bands that
 * differ most (for the failure message). A band one side does not have counts as all different.
 */
export async function comparePixels(p: Page, kp: Page): Promise<{ ratio: number; worst: string[] }> {
  await p.evaluate(() => window.scrollTo(0, 0));
  await kp.evaluate(() => window.scrollTo(0, 0));
  const pb = await p.evaluate(() => ({ w: document.documentElement.clientWidth, h: document.documentElement.scrollHeight }));
  const kb = await kp.evaluate(() => { const r = (document.querySelector('.pp-site-stage') as HTMLElement).getBoundingClientRect(); return { x: Math.round(r.x + scrollX), y: Math.round(r.y + scrollY), w: Math.round(r.width), h: Math.floor(r.height) }; });
  const w = Math.min(pb.w, kb.w);
  const H = Math.max(pb.h, kb.h);
  let bad = 0, total = 0;
  const bands: { at: number; share: number }[] = [];
  for (let y = 0; y < H; y += CHUNK) {
    const hp = Math.max(0, Math.min(CHUNK, pb.h - y)), hk = Math.max(0, Math.min(CHUNK, kb.h - y));
    const hh = Math.max(hp, hk);
    if (!hp || !hk) { bad += w * hh; total += w * hh; bands.push({ at: y, share: 1 }); continue; }
    const sa = await p.screenshot({ clip: { x: 0, y, width: w, height: hp }, fullPage: true, animations: 'disabled', caret: 'hide' });
    const sk = await kp.screenshot({ clip: { x: kb.x, y: kb.y + y, width: w, height: hk }, fullPage: true, animations: 'disabled', caret: 'hide' });
    const d = await diff(kp, sa, sk);
    bad += d.bad; total += d.total;
    bands.push({ at: y, share: d.bad / d.total });
  }
  const worst = [...bands].sort((a, b) => b.share - a.share).slice(0, 3).filter((b) => b.share > 0).map((b) => `${b.at}-${b.at + CHUNK}px: ${(b.share * 100).toFixed(2)}%`);
  return { ratio: total ? bad / total : 1, worst };
}

/** Boxes of every kit element on the page, within 1px, in order (the SITE-04 page compare, which leaves the sheet, the peek and the closed menu panels out). */
export async function compareBoxes(p: Page, kp: Page, w: number): Promise<{ unmatched: string[]; moved: string[] }> {
  return comparePage(p, kp, deviceAt(w));
}

export { measure };
