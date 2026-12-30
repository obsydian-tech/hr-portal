import AxeBuilder from '@axe-core/playwright';
import type { Locator, Page } from '@playwright/test';
import { expect, test } from '@playwright/test';
import { calm, tone } from '../nh-501/look';

/**
 * NH-503: the dark check of one screen. Everything is read from the browser. Nothing here knows how the app sets its colours.
 *
 * "In dark" (spec): at 1280 the device is dark and nothing is picked; at 390 the device is light and Dark is saved, so both roads to
 * dark are walked. These rules are for AC-1 to AC-5; AC-6 sets its own device and pick.
 */
const SAVED = 'naleko-theme';
export const isPhone = (): boolean => test.info().project.name === 'phone-390';

export async function dark(page: Page): Promise<void> {
  await calm(page);
  await page.emulateMedia({ colorScheme: isPhone() ? 'light' : 'dark', reducedMotion: 'reduce' });
  if (isPhone()) await page.addInitScript((k) => localStorage.setItem(k, 'dark'), SAVED);
}

/** The browser and the saved pick are what `dark` asked for. Without this a width could walk the other width's road unnoticed. */
async function expectRoad(page: Page): Promise<void> {
  const road = await page.evaluate((k) => ({ deviceDark: matchMedia('(prefers-color-scheme: dark)').matches, saved: localStorage.getItem(k) }), SAVED);
  expect(road, 'the road to dark').toEqual(isPhone() ? { deviceDark: false, saved: 'dark' } : { deviceDark: true, saved: null });
}

export type Look = {
  /** The words proved against what is behind them. Default: the level 1 heading, by role. */
  heading?: Locator;
  /** Judge only the words inside this (something open on top of the page). The patch rule still reads the whole page. */
  within?: string;
  /** The screen shows spinners and skeletons on purpose (the design system gallery). */
  showsLoading?: boolean;
};

/** Lightness of an element's words and of what is behind them. */
function lightness(el: Element): number[] {
  const parts = (c: string) => (c.match(/[\d.]+/g) ?? []).map(Number);
  const lum = ([r = 0, g = 0, b = 0]: number[]) => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  let behind: Element | null = el;
  while (behind && (parts(getComputedStyle(behind).backgroundColor)[3] ?? 1) === 0) behind = behind.parentElement;
  return [lum(parts(getComputedStyle(el).color)), behind ? lum(parts(getComputedStyle(behind).backgroundColor)) : 1];
}

/** Nothing still loading, and nothing still moving. */
async function settled(page: Page, { showsLoading, within }: Look): Promise<void> {
  // Something open on top is judged by itself: the button behind it that opened it may stay busy while it is up.
  const scope = within ? page.locator(within) : page.locator('body');
  if (!showsLoading) await expect(scope.locator('.pp-skeleton:visible, .pp-spinner:visible, [aria-busy="true"]:visible'), 'nothing is still loading').toHaveCount(0, { timeout: 15_000 });
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running' || a.effect?.getComputedTiming().iterations === Infinity), undefined, { timeout: 10_000 });
}

/** D-503.4: a visible box of 30 x 30 or more, solid, with a relative luminance above 0.7, outside anything marked light on purpose. */
function patches(): string[] {
  const lum = (rgb: number[]) => {
    const f = (v: number) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    return 0.2126 * f(rgb[0]!) + 0.7152 * f(rgb[1]!) + 0.0722 * f(rgb[2]!);
  };
  const paint = document.createElement('canvas');
  paint.width = paint.height = 1;
  const cx = paint.getContext('2d', { willReadFrequently: true })!;
  const rgba = (c: string): number[] => {
    cx.clearRect(0, 0, 1, 1);
    cx.fillStyle = c;
    cx.fillRect(0, 0, 1, 1);
    const d = cx.getImageData(0, 0, 1, 1).data;
    return [d[0]!, d[1]!, d[2]!, d[3]! / 255];
  };
  const out: string[] = [];
  for (const el of [document.documentElement, document.body, ...document.body.querySelectorAll<HTMLElement>('*')]) {
    if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) || el.closest('[data-theme="light"]')) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 30 || r.height < 30) continue;
    for (const part of [null, '::before', '::after']) {
      const s = getComputedStyle(el, part);
      if (part && (s.content === 'none' || s.content === 'normal' || parseFloat(s.width) < 30 || parseFloat(s.height) < 30 || !s.width.endsWith('px'))) continue;
      const c = rgba(s.backgroundColor);
      if (c[3]! >= 0.99 && lum(c) > 0.7) out.push(`${el.tagName.toLowerCase()}.${(el.getAttribute('class') ?? '').trim().split(/\s+/).join('.')}${part ?? ''} rgb(${c.slice(0, 3).join(',')}) ${Math.round(r.width)}x${Math.round(r.height)} "${(el.textContent ?? '').trim().slice(0, 40)}"`);
    }
  }
  return [...new Set(out)];
}

/**
 * For words axe answers "cannot tell" about although they sit on a plain colour (the Ask Batsi chart): each element's words against
 * the first solid colour behind it, by the same 4.5 rule. Gives the ones that fail, and fails itself when it finds nothing to read.
 */
export async function faint(words: Locator): Promise<string[]> {
  expect(await words.count(), 'there are words to read').toBeGreaterThan(0);
  return words.evaluateAll((els) => {
    const rgba = (c: string) => { const [r = 0, g = 0, b = 0, a = 1] = (c.match(/[\d.]+/g) ?? []).map(Number); return [r, g, b, a]; };
    const lum = (rgb: number[]) => { const f = (v: number) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * f(rgb[0]!) + 0.7152 * f(rgb[1]!) + 0.0722 * f(rgb[2]!); };
    return els.flatMap((el) => {
      let behind: Element | null = el;
      while (behind && rgba(getComputedStyle(behind).backgroundColor)[3]! < 0.99) behind = behind.parentElement;
      const fore = lum(rgba(getComputedStyle(el).color));
      const back = behind ? lum(rgba(getComputedStyle(behind).backgroundColor)) : 1;
      const ratio = (Math.max(fore, back) + 0.05) / (Math.min(fore, back) + 0.05);
      return ratio >= 4.5 ? [] : [`"${(el.textContent ?? '').trim().slice(0, 40)}" = ${ratio.toFixed(2)}`];
    });
  });
}

/** Words that cannot be read, by axe's color-contrast rule, as "element words: front on back = ratio". */
async function unreadable(page: Page, within?: string): Promise<string[]> {
  const axe = new AxeBuilder({ page }).withRules(['color-contrast']);
  const found = await (within ? axe.include(within) : axe).analyze();
  const cannot = found.incomplete.flatMap((v) => v.nodes);
  if (cannot.length) console.log(`axe could not tell (${test.info().title}): ${cannot.slice(0, 6).map((n) => n.target.join(' ')).join(' | ')}${cannot.length > 6 ? ` and ${cannot.length - 6} more` : ''}`);
  // A rule that looked at nothing proves nothing.
  expect(found.passes.length + found.violations.length + found.incomplete.length, 'the contrast rule found words to judge').toBeGreaterThan(0);
  return found.violations.flatMap((v) => v.nodes.map((n) => {
    const d = (n.any[0]?.data ?? {}) as { fgColor?: string; bgColor?: string; contrastRatio?: number };
    return `${n.target.join(' ')} "${n.html.replace(/<[^>]*>/g, '').trim().slice(0, 40)}": ${d.fgColor} on ${d.bgColor} = ${d.contrastRatio}`;
  }));
}

/** Judges what is on the screen now. Failures are soft, so one bad screen does not hide the next, and each names the screen. */
export async function judge(page: Page, screen: string, look: Look = {}): Promise<void> {
  await test.step(screen, async () => {
    await expectRoad(page);
    await page.mouse.move(0, 0); // no tooltip and no hovered button (spec check, note 3)
    await settled(page, look);
    // A screen that could not load its data is not the screen: it must not be judged as dark in its place.
    if (!look.showsLoading) await expect.soft(page.getByText(/could not (load|open)|something went wrong|page not found/i).filter({ visible: true }), `${screen}: no failure message on it`).toHaveCount(0);
    const heading = look.heading ?? page.getByRole('heading', { level: 1 }).first();
    await expect.soft(heading, `${screen}: the screen has drawn its heading`).toBeVisible();
    if (!(await heading.isVisible())) return;
    await expect.soft(async () => {
      expect(await tone(page), `${screen}: the page is dark`).toBe('dark');
      const [words, behind] = await heading.evaluate(lightness);
      expect(words!, `${screen}: the heading is lighter than what is behind it`).toBeGreaterThan(behind!);
    }).toPass({ timeout: 5_000 });
    expect.soft(await unreadable(page, look.within), `${screen}: words nobody can read in dark`).toEqual([]);
    expect.soft(await page.evaluate(patches), `${screen}: pale patches on the dark page`).toEqual([]);
    if (process.env['NH503_PICTURES']) await page.screenshot({ path: `${process.env['NH503_PICTURES']}/${isPhone() ? 390 : 1280}__${screen.replace(/[^\w]+/g, '_')}.png`, fullPage: !look.within });
  });
}

/**
 * The screen is where it should be and shows its own content (never a blank, loading, error, "not found" or redirected page), then it
 * is judged. `mine` is something only the loaded screen has.
 */
export async function see(page: Page, path: string, mine: Locator, look: Look = {}): Promise<void> {
  await expect.soft(mine.first(), `${path}: shows its own content`).toBeVisible({ timeout: 20_000 });
  const here = new URL(page.url());
  const want = new URL(path, here);
  expect.soft(here.pathname, `${path}: the address it was asked for`).toBe(want.pathname);
  if (!(await mine.first().isVisible()) || here.pathname !== want.pathname) return;
  await judge(page, path, look);
}

/** Opens the address and judges it. */
export async function visit(page: Page, path: string, mine: Locator, look: Look = {}): Promise<void> {
  await page.goto(path);
  await see(page, path, mine, look);
}
