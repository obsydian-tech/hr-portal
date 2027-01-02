import type { Locator, Page } from '@playwright/test';
import { expect } from '../fixtures';
import { bar, main, settled } from '../nh-573/bar';

/**
 * NH-574: reading the phone rows of the top bar as a person sees them. Spec: onboarding-cards/specs/NH-574.md.
 * Nothing here names a part of the old bar. Scrolling is done with the wheel (real input), never by setting a position.
 */
export const first = (page: Page): Locator => bar(page).locator('.pp-top-bar__row');
export const band = (page: Page): Locator => bar(page).locator('.pp-top-bar__band');
export const askBatsi = (page: Page): Locator => bar(page).getByRole('button', { name: /^Ask Batsi/ });
export const accountButton = (page: Page): Locator => bar(page).getByRole('button', { name: /^Your account/ });
export const chatsButton = (page: Page): Locator => band(page).getByRole('button', { name: 'Chats', exact: true });
export const chatList = (page: Page): Locator => page.getByRole('navigation', { name: 'Chats', exact: true });

export type Box = { x: number; y: number; width: number; height: number };
export const box = async (l: Locator): Promise<Box> => (await l.boundingBox())!;

/** A page that can be scrolled: the page itself is made long (the window scrolls on a phone), and a button stands at its end. */
export async function tall(page: Page): Promise<void> {
  await page.addStyleTag({ content: 'main { min-height: 6000px !important; }' });
  await page.evaluate(() => {
    document.getElementById('b574')?.remove();
    const b = document.createElement('button');
    b.id = 'b574'; b.type = 'button'; b.textContent = 'Far down'; b.setAttribute('style', 'display:block;margin-top:1800px');
    document.querySelector('main')!.append(b);
  });
}
export const scrollY = (page: Page): Promise<number> => page.evaluate(() => Math.round(window.scrollY));
/** Moves the page by the wheel (`dy` pixels down, negative up), in steps of at most 40. */
export async function wheel(page: Page, dy: number, step = 40): Promise<void> {
  await page.mouse.move(200, 400);
  for (let left = Math.abs(dy); left > 0; left -= step) { await page.mouse.wheel(0, Math.sign(dy) * Math.min(step, left)); await page.waitForTimeout(12); }
  let last = -1;
  for (let i = 0; i < 30; i++) { const y = await page.evaluate(() => Math.round(window.scrollY)); if (y === last) break; last = y; await page.waitForTimeout(60); }
}
/** Where the top row stands: how far it has moved up (0 = shown). */
export async function rowAt(page: Page): Promise<number> { return Math.round(-(await box(first(page))).y); }
export const shown = async (page: Page): Promise<boolean> => (await rowAt(page)) <= 1;
/** The top row is away and the band stands at the very top of the screen. */
export const away = async (page: Page): Promise<boolean> => {
  const [r, b] = [await box(first(page)), await box(band(page))];
  return -r.y >= r.height - 2 && b.y >= -1 && b.y <= 1;
};
/** The state is reached (waiting for the drawing), and then it holds for a while. */
export async function expectAway(page: Page, say: string): Promise<void> {
  await expect.poll(() => away(page), { message: say, timeout: 4_000 }).toBe(true);
  for (let i = 0; i < 5; i++) { await page.waitForTimeout(80); expect(await away(page), `${say} (holds)`).toBe(true); }
}
export async function expectShown(page: Page, say: string): Promise<void> {
  await expect.poll(() => shown(page), { message: say, timeout: 4_000 }).toBe(true);
  for (let i = 0; i < 5; i++) { await page.waitForTimeout(80); expect(await shown(page), `${say} (holds)`).toBe(true); }
}
/** The words of the row itself (not those in an open More list). */
export const rowWords = (page: Page): Promise<string[]> => main(page).locator('.pp-top-bar__list > li > a').evaluateAll((a) => a.filter((x) => (x as HTMLElement).getClientRects().length > 0).map((x) => (x as HTMLElement).innerText.replace(/\s+/g, ' ').trim()));

/** The boxes of the three things on the first line, and of the words' row and the band. */
export async function lines(page: Page): Promise<{ logo: Box; ask: Box | null; account: Box; words: Box; band: Box }> {
  return {
    logo: await box(first(page).locator('.pp-top-bar__brand')),
    ask: (await askBatsi(page).count()) ? await box(askBatsi(page)) : null,
    account: await box(accountButton(page)),
    words: await box(main(page).locator('.pp-top-bar__list')),
    band: await box(band(page)),
  };
}
export const overlap = (a: Box, b: Box): boolean => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** Every link and button of the bar with its box. */
export async function touchable(page: Page): Promise<Array<{ name: string; box: Box }>> {
  const out: Array<{ name: string; box: Box }> = [];
  for (const e of await bar(page).locator('a, button').all()) {
    if (!(await e.isVisible())) continue;
    out.push({ name: ((await e.getAttribute('aria-label')) ?? (await e.innerText()) ?? '').replace(/\s+/g, ' ').trim(), box: await box(e) });
  }
  return out;
}
/** Nothing in the page is wider than the screen. */
export const sideways = (page: Page): Promise<{ scroll: number; view: number }> => page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, view: document.documentElement.clientWidth }));
export async function tidy(page: Page, width: number, height = 780): Promise<void> { await page.setViewportSize({ width, height }); await settled(page); }

/** The row of words and the row of the band, as the person scrolls them sideways. */
export const rows = (page: Page): Locator => bar(page).locator('.pp-top-bar__list, .pp-top-bar__places');
export const wholeIn = async (word: Locator, row: Locator): Promise<boolean> => {
  const [w, r] = [await box(word), await box(row)];
  return w.x >= r.x - 0.5 && w.x + w.width <= r.x + r.width + 0.5;
};
/** The right edge of the screen cuts a word: at least 12px of one shows and at least 12px of it is out of view, or the whole row fits. */
export async function cutsAWord(row: Locator): Promise<boolean> {
  return row.evaluate((r) => {
    const edge = r.getBoundingClientRect().right, items = [...r.querySelectorAll('a, button')].map((i) => i.getBoundingClientRect());
    if (r.scrollWidth <= r.clientWidth + 1) return true;
    return items.some((b) => b.left + 12 <= edge && edge <= b.right - 12);
  });
}
export const lum = (c: string): number => {
  const [r, g, b] = (c.match(/[\d.]+/g) ?? ['0', '0', '0']).slice(0, 3).map(Number).map((v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
export const contrast = (a: string, b: string): number => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x! + 0.05) / (y! + 0.05); };
export async function colours(l: Locator): Promise<{ text: string; back: string }> {
  return l.evaluate((e) => {
    let back = 'rgba(0, 0, 0, 0)';
    for (let n: Element | null = e; n; n = n.parentElement) { const c = getComputedStyle(n).backgroundColor; if (!/rgba\(\d+, \d+, \d+, 0\)|transparent/.test(c)) { back = c; break; } }
    return { text: getComputedStyle(e).color, back };
  });
}
export { expect };

/** The chat list is on the screen (closed, it stands off to the side). */
export const listShown = (page: Page): Promise<boolean> => chatList(page).evaluate((e) => { const r = e.getBoundingClientRect(); return r.right > 1 && r.left < window.innerWidth - 1 && getComputedStyle(e).visibility !== 'hidden'; }).catch(() => false);
/** The area to tap of the logo link: its own box, or the taller area it draws around itself. */
export const logoTap = (page: Page): Promise<number> => bar(page).locator('.pp-top-bar__brand a').first().evaluate((a) => Math.max(a.getBoundingClientRect().height, parseFloat(getComputedStyle(a, '::after').height) || 0));
