import type { Locator, Page } from '@playwright/test';
import type { Region } from './map';

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export type Device = 'desktop' | 'phone';
export const deviceOf = (page: Page): Device => ((page.viewportSize()?.width ?? 1280) < 768 ? 'phone' : 'desktop');

/** Words of an entry: its own text (or the text of `name` inside it) with the "Coming soon" pill taken out, spaces folded. */
const WORDS = `(el, name) => { const n = name ? el.querySelector(name) : el; const c = (n || el).cloneNode(true); c.querySelectorAll('[class*="soon"]').forEach((s) => s.remove()); return (c.textContent || '').replace(/\\s+/g, ' ').trim(); }`;

export interface Entry { name: string; tag: string; href: string | null; role: string | null; disabled: string | null; tabindex: string | null; cls: string; soon: string; look: string }

/**
 * AC-4 (D-221.1 "same element and classes"): an entry's classes and attribute names, as develop has them. Left out: the motion classes (`pp-site-reveal*`,
 * which come and go as a part arrives), the attributes this card changes (`href`, `role`, `aria-disabled`, `tabindex`), `style`, Angular's own (`_ng*`,
 * `ng-*`) and the site's link directives (`ppsite*`: which directive makes a link is the card's to choose; develop's Learn pages mark placeholders `ppsitelearnlink`). Pinned per entry in `look.ts`, read from develop's build.
 */
const LOOK = `(el) => { const c = (el.getAttribute('class') || '').split(/\\s+/).filter((x) => x && !/^pp-site-reveal/.test(x)).sort().join(' '); const a = Array.from(el.attributes).map((x) => x.name).filter((n) => !['href', 'role', 'aria-disabled', 'tabindex', 'style', 'class'].includes(n) && !/^(_ng|ng-|ppsite)/.test(n) && !/^data-s16/.test(n)).sort().join(' '); return el.tagName.toLowerCase() + '.' + c + ' [' + a + ']'; }`;

/** The region's root (the first match on the page). */
export const scopeOf = (page: Page, r: Region): Locator => page.locator(r.scope).first();

/** Every entry of a region, in page order, with what the tests judge. */
export async function entriesOf(page: Page, r: Region): Promise<Entry[]> {
  const scope = scopeOf(page, r);
  if (!(await scope.count())) return [];
  return scope.locator(r.entry).evaluateAll((els, [name, words, looks]) => {
    const w = new Function(`return (${words})`)() as (el: Element, n?: string) => string;
    const l = new Function(`return (${looks})`)() as (el: Element) => string;
    return els.map((el) => ({
      name: w(el, name), tag: el.tagName, href: el.getAttribute('href'), role: el.getAttribute('role'), disabled: el.getAttribute('aria-disabled'),
      tabindex: el.getAttribute('tabindex'), cls: el.getAttribute('class') ?? '', soon: Array.from(el.querySelectorAll('[class*="soon"]')).map((s) => (s.textContent ?? '').trim()).join('|'), look: l(el),
    }));
  }, [r.name ?? '', WORDS, LOOK] as const);
}

/** The entry of a region with these words (the first, and it must exist). */
export async function entryNamed(page: Page, r: Region, name: string): Promise<Locator> {
  const i = (await entriesOf(page, r)).findIndex((e) => e.name === name);
  if (i < 0) throw new Error(`${r.key}: no entry "${name}"`);
  return scopeOf(page, r).locator(r.entry).nth(i);
}

/** Opens a site page fresh and waits for its one h1 and its fonts. */
export async function openSite(page: Page, path: string): Promise<void> {
  await page.goto(path, { waitUntil: 'load' });
  await page.locator('h1').first().waitFor({ state: 'attached' });
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.waitForLoadState('networkidle').catch(() => undefined);
  await sleep(300);
}

/** The text of the page's h1 when its address is opened directly (in a separate page of the same context). */
export async function h1Of(page: Page, path: string): Promise<string> {
  const p = await page.context().newPage();
  try { await openSite(p, path); return ((await p.locator('h1').first().textContent()) ?? '').replace(/\s+/g, ' ').trim(); } finally { await p.close(); }
}

/** Watches the main frame for a new document (a full page load) and for console errors and page errors. */
export function watch(page: Page): { docs: string[]; errors: string[]; navs: string[]; stop: () => void } {
  const docs: string[] = [], errors: string[] = [], navs: string[] = [];
  const onReq = (r: import('@playwright/test').Request) => { if (r.isNavigationRequest() && r.frame() === page.mainFrame()) docs.push(r.url()); };
  const onCon = (m: import('@playwright/test').ConsoleMessage) => { if (m.type() === 'error') errors.push(m.text()); };
  const onErr = (e: Error) => errors.push(e.message);
  const onNav = (f: import('@playwright/test').Frame) => { if (f === page.mainFrame()) navs.push(f.url()); };
  page.on('request', onReq); page.on('console', onCon); page.on('pageerror', onErr); page.on('framenavigated', onNav);
  return { docs, errors, navs, stop: () => { page.off('request', onReq); page.off('console', onCon); page.off('pageerror', onErr); page.off('framenavigated', onNav); } };
}

export const pathOf = (page: Page): string => new URL(page.url()).pathname;

/** Opens the phone sheet with the header's menu button and waits for it. */
export async function openSheet(page: Page): Promise<void> {
  await page.locator('header.pp-site-header').first().getByRole('button', { name: 'Open menu', exact: true }).tap();
  await page.locator('.pp-site-sheet.pp-site-sheet--open').first().waitFor();
  await sleep(500);
}

/** Opens one list of the desktop menu (Product, Integrations, Resources, Company) with a click on its trigger. */
export async function openMenu(page: Page, label: string): Promise<Locator> {
  const trigger = page.locator('nav.pp-site-menu button.pp-site-menu__trigger', { hasText: label }).first();
  await page.evaluate(() => window.scrollTo(0, 0));
  await trigger.click();
  const panel = page.locator(`#${await trigger.getAttribute('aria-controls')}`);
  await panel.and(page.locator('.pp-site-menu__panel--open')).waitFor();
  await sleep(600);
  return panel;
}

/** The menu list each menu entry sits in. */
export const MENU_LIST: Record<string, string> = {
  'Employee Records': 'Product', 'Recruitment': 'Product', 'Onboarding and Offboarding': 'Product', 'Leave Management': 'Product', 'Compliance Management': 'Product',
  'HR Help Desk': 'Product', 'Performance Management': 'Product', 'Platform': 'Product', 'See it on a call': 'Product',
  'API': 'Integrations', 'MCP server': 'Integrations', 'Events and webhooks': 'Integrations', 'Payroll providers': 'Integrations', 'Verification providers': 'Integrations',
  'Help centre': 'Resources', 'Security and POPIA': 'Resources', 'Developer documentation': 'Resources',
  'About Naleko Digital Solutions': 'Company', 'Contact': 'Company',
};

/** What a click must not change: the address, the scroll, which menu list is open, whether the sheet is open. */
export const stateOf = (page: Page) => page.evaluate(() => ({
  url: location.href,
  y: Math.round(scrollY),
  menu: Array.from(document.querySelectorAll('.pp-site-menu__panel--open')).map((p) => p.id).join(','),
  sheet: !!document.querySelector('.pp-site-sheet--open'),
}));

/**
 * Presses Tab `max` times from `from` (a selector; the top of the document when absent) and returns every element focus landed on, recorded by a focusin
 * listener: its words, whether it is inactive (aria-disabled="true" on it or around it), and whether it has an href.
 */
export async function tabWalk(page: Page, max: number, from?: string): Promise<{ name: string; off: boolean; href: boolean }[]> {
  await page.evaluate(() => {
    const w = window as unknown as { __s16seen: { name: string; off: boolean; href: boolean }[]; __s16on?: (e: FocusEvent) => void };
    w.__s16seen = [];
    if (w.__s16on) document.removeEventListener('focusin', w.__s16on, true);
    w.__s16on = (e: FocusEvent) => { const a = e.target as HTMLElement; w.__s16seen.push({ name: (a.textContent ?? a.getAttribute('aria-label') ?? '').replace(/\s+/g, ' ').trim(), off: a.getAttribute('aria-disabled') === 'true' || !!a.closest('[aria-disabled="true"]'), href: a.hasAttribute('href') }); };
    document.addEventListener('focusin', w.__s16on, true);
    (document.activeElement as HTMLElement | null)?.blur?.();
  });
  if (from) await page.locator(from).first().focus();
  else await page.locator('body').evaluate((b) => { b.setAttribute('tabindex', '-1'); (b as HTMLElement).focus(); b.removeAttribute('tabindex'); });
  for (let i = 0; i < max; i++) await page.keyboard.press('Tab', { delay: 0 });
  return page.evaluate(() => { const w = window as unknown as { __s16seen: { name: string; off: boolean; href: boolean }[]; __s16on?: (e: FocusEvent) => void }; if (w.__s16on) document.removeEventListener('focusin', w.__s16on, true); return w.__s16seen; });
}

/**
 * Share of differing pixels between two PNG pictures of the same size, decoded and compared in a browser page (a pixel differs when any channel moves
 * by more than 24 of 255). Pictures of different sizes count as all different.
 */
export async function pixelShare(page: Page, a: Buffer, b: Buffer): Promise<number> {
  return page.evaluate(async ([x, y]) => {
    const load = async (s: string) => { const bm = await createImageBitmap(await (await fetch(`data:image/png;base64,${s}`)).blob()); const c = new OffscreenCanvas(bm.width, bm.height); const g = c.getContext('2d')!; g.drawImage(bm, 0, 0); return g.getImageData(0, 0, bm.width, bm.height); };
    const [p, q] = await Promise.all([load(x), load(y)]);
    if (p.width !== q.width || p.height !== q.height) return 1;
    let bad = 0;
    for (let i = 0; i < p.data.length; i += 4) if (Math.max(Math.abs(p.data[i]! - q.data[i]!), Math.abs(p.data[i + 1]! - q.data[i + 1]!), Math.abs(p.data[i + 2]! - q.data[i + 2]!), Math.abs(p.data[i + 3]! - q.data[i + 3]!)) > 24) bad++;
    return bad / (p.width * p.height || 1);
  }, [a.toString('base64'), b.toString('base64')] as const);
}

/** Waits until an element's box stops moving (two reads 120ms apart within 0.5px, at most 4s): reveal motion, a smooth scroll or a panel sliding in. */
export async function stableBox(e: Locator): Promise<{ x: number; y: number; width: number; height: number } | null> {
  await sleep(120);
  let last = await e.boundingBox({ timeout: 2_000 }).catch(() => null);
  for (let i = 0; i < 33; i++) {
    await sleep(120);
    const b = await e.boundingBox({ timeout: 2_000 }).catch(() => null);
    if (!b) return null;
    if (b && last && Math.abs(b.x - last.x) < 0.5 && Math.abs(b.y - last.y) < 0.5 && Math.abs(b.width - last.width) < 0.5 && Math.abs(b.height - last.height) < 0.5) return b;
    last = b;
  }
  return last;
}

/** Whether the middle of the element is the element itself (or inside it), not something drawn over it. */
export const onTop = (e: Locator): Promise<boolean> => e.evaluate((el) => { const r = el.getBoundingClientRect(); const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!hit && (hit === el || el.contains(hit)); });
