import type { Browser, Locator, Page } from '@playwright/test';
import { ON_DEV, expect } from '../fixtures';
import { PAGES, hop, type Person } from '../nh-459/world';
import { expectDevice, tone, type Device } from '../nh-501/look';

/**
 * NH-502: the account menu with its Light, Dark and Same as device choice, and what the page looks like. Everything is read from the browser:
 * words, roles, focus and colours. Nothing here knows which file sets the colours.
 */
export const APPEARANCE = 'Appearance';
export const CHOICES = ['Light', 'Dark', 'Same as device'] as const;
export type Choice = (typeof CHOICES)[number];
/** Where the browser keeps the choice (D-502.4). */
export const SAVED = 'naleko-theme';

export const round = (page: Page): Locator => page.getByRole('button', { name: /^Your account/ });
export const menu = (page: Page): Locator => page.getByRole('menu', { name: 'Your account' });
export const group = (page: Page): Locator => menu(page).getByRole('group', { name: APPEARANCE, exact: true });
export const item = (page: Page, choice: Choice): Locator => group(page).getByRole('menuitemradio', { name: choice, exact: true });
export const signOutItem = (page: Page): Locator => menu(page).getByRole('menuitem', { name: 'Sign out', exact: true });

export async function openMenu(page: Page): Promise<void> {
  await round(page).click();
  await expect(menu(page), 'the account menu opens').toBeVisible();
}
/** The choices with a tick on them, for the eye (a drawn tick) and for a screen reader. */
export async function ticked(page: Page): Promise<{ drawn: string[]; said: string[] }> {
  return menu(page).evaluate((m, names) => {
    const out = { drawn: [] as string[], said: [] as string[] };
    for (const el of m.querySelectorAll<HTMLElement>('[role^="menuitem"]')) {
      const name = el.innerText.trim();
      if (!names.includes(name)) continue;
      if ([...el.querySelectorAll('svg')].some((s) => { const r = s.getBoundingClientRect(); return r.width > 0 && r.height > 0 && s.childElementCount > 0; })) out.drawn.push(name);
      if (el.getAttribute('aria-checked') === 'true') out.said.push(name);
    }
    return out;
  }, CHOICES as readonly string[]);
}
/** Opens the menu, looks at the tick, and closes it again. */
export async function expectTicked(page: Page, choice: Choice, say: string): Promise<void> {
  await openMenu(page);
  await expect(async () => expect(await ticked(page), `${say}: the ticked choice`).toEqual({ drawn: [choice], said: [choice] })).toPass({ timeout: 5_000 });
  await page.keyboard.press('Escape');
  await expect(menu(page)).toHaveCount(0);
}
/** Picks with a click (a tap on the phone). The menu closes and the round button has the focus. */
export async function pick(page: Page, choice: Choice): Promise<void> {
  await openMenu(page);
  await item(page, choice).click({ timeout: 15_000 });
  await expect(menu(page), `after picking ${choice} the menu closes`).toHaveCount(0);
  await expect(round(page), `after picking ${choice} the round button has the focus`).toBeFocused();
}

/**
 * The page is light or dark as a whole: the colour scheme and the words (`tone`), and the first heading, which is lighter than what is behind it
 * on a dark page and darker on a light one.
 */
export async function expectLooks(page: Page, want: Device, say: string): Promise<void> {
  await expect(page.locator('h1').first(), `${say}: the page has drawn its heading`).toBeVisible();
  await expect(async () => {
    expect(await tone(page), `${say}: the page is ${want}`).toBe(want);
    const [words, behind] = await page.locator('h1').first().evaluate(lightness);
    expect(words! > behind! ? 'dark' : 'light', `${say}: the heading against what is behind it`).toBe(want);
  }).toPass({ timeout: 5_000 });
}
/** The same, after proving that the browser reports the device it was told to be (standing line 2). */
export async function expectDeviceAndLooks(page: Page, device: Device, want: Device, say: string): Promise<void> {
  await expectDevice(page, device);
  await expectLooks(page, want, say);
}
function lightness(el: Element): number[] {
  const parts = (c: string) => (c.match(/[\d.]+/g) ?? []).map(Number);
  const lum = ([r = 0, g = 0, b = 0]: number[]) => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  let behind: Element | null = el;
  while (behind && (parts(getComputedStyle(behind).backgroundColor)[3] ?? 1) === 0) behind = behind.parentElement;
  return [lum(parts(getComputedStyle(el).color)), behind ? lum(parts(getComputedStyle(behind).backgroundColor)) : lum([255, 255, 255])];
}

/** Leaves a mark on the open document, to tell later that the page was never loaded again. */
export const mark = (page: Page): Promise<void> => page.evaluate(() => { (window as unknown as { __nh502?: boolean }).__nh502 = true; });
export const sameDocument = (page: Page): Promise<boolean> => page.evaluate(() => (window as unknown as { __nh502?: boolean }).__nh502 === true);

/** One more page of each person's own frame, reached without a page load. */
const SECOND: Record<string, string> = { HR: '/hr/employees/new', Administrator: '/admin/company', employee: '/start/onboarding', manager: PAGES[0]!.path };
export async function goElsewhere(page: Page, p: Person): Promise<void> {
  const to = SECOND[p.label]!;
  await hop(page, to);
  await expect(page, `${p.label} is on another page`).toHaveURL(to);
  await expect(page.locator('main h1:not([data-before])').first()).toBeVisible();
}

export const saved = (page: Page): Promise<string | null> => page.evaluate((k) => localStorage.getItem(k), SAVED);
/** Every name in the browser's storage that is not the sign-in's own. */
export const storedNames = (page: Page): Promise<string[]> => page.evaluate(() => [...Object.keys(localStorage), ...Object.keys(sessionStorage)].filter((k) => !k.startsWith('CognitoIdentityServiceProvider')).sort());

/** Errors that reached the page: uncaught ones, and those the app's framework caught and printed. */
export function errors(page: Page): string[] {
  const list: string[] = [];
  page.on('pageerror', (e) => list.push(`uncaught: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) list.push(`printed: ${m.text().slice(0, 300)}`); });
  return list;
}

// ---------------------------------------------------------------- the painted page
/**
 * The colour most of the window (or of the thin strip at its right edge) is painted with, from a picture of it, as "r,g,b". Read this way because
 * the attribute was right while the page was still white. The strip is for the page without its stylesheet: the logo is huge and black there, and
 * only the browser's own margin shows the page colour.
 */
export async function painted(browser: Browser, page: Page, where: 'window' | 'right edge' = 'window'): Promise<string> {
  const png = (await page.screenshot({ animations: 'disabled' })).toString('base64');
  const reader = await browser.newPage();
  try {
    return await reader.evaluate(async ({ data, strip }) => {
      const img = new Image();
      img.src = `data:image/png;base64,${data}`;
      await img.decode();
      const c = document.createElement('canvas');
      c.width = img.width; c.height = img.height;
      const x = c.getContext('2d')!;
      x.drawImage(img, 0, 0);
      const from = strip ? c.width - 4 : 0;
      const px = x.getImageData(from, 0, c.width - from, c.height).data;
      const count = new Map<string, number>();
      for (let i = 0; i < px.length; i += 4 * 97) { const k = `${px[i]},${px[i + 1]},${px[i + 2]}`; count.set(k, (count.get(k) ?? 0) + 1); }
      return [...count].sort((a, b) => b[1] - a[1])[0]![0];
    }, { data: png, strip: where === 'right edge' });
  } finally { await reader.close(); }
}
/**
 * The design system's own page colour, light or dark. Read from a box of its own inside the page, never from the root element: an early style on the
 * root beats the design system's rule there, so a wrong early colour would be compared with itself (spec check, point 1).
 */
export const systemColour = (page: Page, theme: Device): Promise<string> => page.evaluate((t) => {
  const box = document.createElement('div');
  box.setAttribute('data-theme', t);
  box.style.background = 'var(--elevation-surface)';
  document.body.append(box);
  const c = (getComputedStyle(box).backgroundColor.match(/[\d.]+/g) ?? []).slice(0, 3).join(',');
  box.remove();
  return c;
}, theme);

export const notOnDev = ON_DEV;
