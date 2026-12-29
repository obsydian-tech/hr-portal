import { expect, type BrowserContext, type Page } from '@playwright/test';

/**
 * NH-501: what a page looks like, read from the browser: the colours of everything on it, whether the page as a whole is light or dark, and a
 * recording of that, frame by frame, while the app moves from one page to another. Nothing here knows how the page is kept light.
 */
export type Device = 'light' | 'dark';

/** A page of the public site is on screen when its header is; the sign-in page and the signed-in pages have none. */
const SITE_HEADER = '.pp-site-header';

/** Motion off (the site's demos change colour as they play), and no font files from outside. The served page is remembered, see `drawn`. */
export async function calm(target: Page | BrowserContext): Promise<void> {
  await target.route(/^https:\/\/fonts\.(googleapis|gstatic)\.com\//, (r) => r.abort());
  await target.addInitScript(() => {
    const still = () => document.documentElement?.setAttribute('data-site-still', '');
    still();
    new MutationObserver(still).observe(document, { childList: true });
    document.addEventListener('readystatechange', () => {
      if (document.readyState === 'interactive') (window as unknown as { __served?: Element | null }).__served = document.querySelector('app-root > router-outlet + *');
    });
  });
}

export async function device(page: Page, scheme: Device): Promise<void> {
  await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
}
/** Standing line 2: without this a "nothing changed" check could never fail. */
export async function expectDevice(page: Page, scheme: Device): Promise<void> {
  expect(await page.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches), `the browser reports a ${scheme} device`).toBe(scheme === 'dark');
}

/** The app itself has drawn the page (a page drawn ahead of time is taken away and drawn again when the app starts). */
export async function drawn(page: Page): Promise<void> {
  await page.waitForFunction(() => {
    const now = document.querySelector('app-root > router-outlet + *');
    return !!now && now !== (window as unknown as { __served?: Element | null }).__served;
  });
  await expect(page.locator('h1').first()).toBeVisible();
}

const PROPS = ['color', 'backgroundColor', 'backgroundImage', 'borderTopColor', 'borderRightColor', 'borderBottomColor', 'borderLeftColor', 'outlineColor', 'boxShadow', 'textShadow', 'fill', 'stroke', 'colorScheme'];
/** Every element of the page (and its ::before and ::after) with its colours, in page order. */
const read = (page: Page): Promise<string[]> => page.evaluate((props) => [...document.querySelectorAll('html, body, body *:not(script, style, link)')].flatMap((el) => [null, '::before', '::after'].flatMap((part) => {
  const s = getComputedStyle(el, part);
  if (part && (s.content === 'none' || s.content === 'normal')) return [];
  return [`${el.tagName.toLowerCase()}.${(el.getAttribute('class') ?? '').trim().split(/\s+/).join('.')}${part ?? ''} | ${props.map((p) => `${p}: ${s[p as keyof CSSStyleDeclaration] as string}`).join('; ')}`];
})), PROPS);
/** The same, once two looks 300 ms apart agree. */
export async function colours(page: Page): Promise<string[]> {
  let last = await read(page);
  for (let i = 0; i < 40; i++) {
    await page.waitForTimeout(300);
    const now = await read(page);
    if (now.length === last.length && now.every((l, n) => l === last[n])) return now;
    last = now;
  }
  throw new Error('the page never came to rest: its colours were still changing after 12 seconds');
}
/** The lines that differ, shortened to the element and the colours that changed. */
export function differences(a: string[], b: string[]): string[] {
  const out: string[] = a.length === b.length ? [] : [`${a.length} things on the light page, ${b.length} on the dark one`];
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    if (a[i] === b[i]) continue;
    const [nameA, valuesA = ''] = a[i]!.split(' | ');
    const [nameB, valuesB = ''] = b[i]!.split(' | ');
    const was = valuesA.split('; ');
    out.push(nameA === nameB ? `${nameA!.slice(0, 80)}: ${valuesB.split('; ').filter((v, n) => v !== was[n]).join('; ').slice(0, 160)}` : `${nameA!.slice(0, 80)} is ${nameB!.slice(0, 80)}`);
  }
  return out;
}
/** For a message: how many, and the first few. */
export const few = (d: string[]) => ({ count: d.length, first: d.slice(0, 4) });

/**
 * The page as a whole: `light` (light colour scheme, dark words) or `dark` (the other way round). Anything else is `mixed`. The colour scheme of the
 * root element is what the browser paints scroll bars, form controls and the empty page with.
 */
const TONE = `(() => {
  const lum = (c) => { const [r, g, b] = (c.match(/[\\d.]+/g) || []).map(Number); return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255; };
  const root = getComputedStyle(document.documentElement).colorScheme;
  const words = lum(getComputedStyle(document.body).color) > 0.5 ? 'dark' : 'light';
  return root === words ? root : 'mixed (colour scheme ' + root + ', words of a ' + words + ' page)';
})`;
export const tone = (page: Page): Promise<string> => page.evaluate(`${TONE}()`);

export type Frame = { shows: 'site' | 'app' | 'nothing'; tone: string; frames: number };
/** Starts writing down, for every frame the browser draws, which kind of page is on screen and whether it is light or dark. */
export async function record(page: Page): Promise<void> {
  await page.evaluate(`(() => {
    const tone = ${TONE};
    const list = (window.__frames = []);
    const look = () => {
      const site = !!document.querySelector('${SITE_HEADER}');
      const app = !!document.querySelector('app-sign-in, main h1') && !site;
      const f = { shows: site ? 'site' : app ? 'app' : 'nothing', tone: tone() };
      const last = list[list.length - 1];
      if (last && last.shows === f.shows && last.tone === f.tone) last.frames++; else list.push({ ...f, frames: 1 });
      requestAnimationFrame(look);
    };
    look();
  })()`);
}
export const recorded = (page: Page): Promise<Frame[]> => page.evaluate(() => (window as unknown as { __frames: Frame[] }).__frames);
/** On a dark device: every frame with a site page is light, every frame with an app page is dark. */
export function expectNoFlash(frames: Frame[], order: Array<'site' | 'app'>): void {
  const words = frames.map((f) => `${f.shows} ${f.tone} x${f.frames}`);
  expect(frames.filter((f) => f.shows === 'site' && f.tone !== 'light'), `a site page is light in every frame: ${words.join(', ')}`).toEqual([]);
  expect(frames.filter((f) => f.shows === 'app' && f.tone !== 'dark'), `an app page is dark in every frame: ${words.join(', ')}`).toEqual([]);
  const seen = frames.map((f) => f.shows).filter((s) => s !== 'nothing').filter((s, i, all) => s !== all[i - 1]);
  expect(seen, 'the recording saw the pages in this order').toEqual(order);
}

/** Moves inside the app, with no page load, to an address no link on the page leads to. */
export const moveTo = (page: Page, to: string) => page.evaluate((x) => { history.pushState({}, '', x); dispatchEvent(new PopStateEvent('popstate', { state: {} })); }, to);

/** Holds every request whose address matches until `release`. `asked` counts them. */
export async function hold(page: Page, match: RegExp): Promise<{ asked: () => number; release: () => void }> {
  let release = () => undefined as void;
  let asked = 0;
  const gate = new Promise<void>((ok) => { release = ok; });
  await page.route((url) => match.test(url.pathname), async (route) => { asked++; await gate; await route.fallback().catch(() => undefined); });
  return { asked: () => asked, release };
}

/** Contrast (WCAG) of an element's words against the first solid colour behind them. */
export const contrast = (el: Element): number => {
  const rgba = (c: string) => { const [r, g, b, a = 1] = (c.match(/[\d.]+/g) ?? []).map(Number); return { r: r!, g: g!, b: b!, a }; };
  const lum = ({ r, g, b }: { r: number; g: number; b: number }) => { const f = (v: number) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4); return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  let behind: Element | null = el;
  while (behind && rgba(getComputedStyle(behind).backgroundColor).a === 0) behind = behind.parentElement;
  if (!behind) throw new Error('nothing solid behind the words');
  const back = rgba(getComputedStyle(behind).backgroundColor);
  const words = rgba(getComputedStyle(el).color);
  if (back.a !== 1 || words.a !== 1) throw new Error(`see-through colours: ${getComputedStyle(el).color} on ${getComputedStyle(behind).backgroundColor}`);
  const [hi, lo] = [lum(back), lum(words)].sort((a, b) => b - a);
  return (hi! + 0.05) / (lo! + 0.05);
};
