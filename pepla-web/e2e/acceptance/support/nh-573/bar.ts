import type { BrowserContext, Locator, Page } from '@playwright/test';
import { expect } from '../fixtures';
import { PERM_APPROVE, PERM_RECRUITMENT, type Group } from './people';
import { addPerson, type Person, type World } from '../nh-459/world';

/**
 * NH-573: the top bar on the HR pages, as a person sees it. Spec: onboarding-cards/specs/NH-571.md. The bar is found by its role (`banner`)
 * and its places by links inside the navigation named "Main"; nothing here names a part of the bar it replaces.
 */

// ---------------------------------------------------------------- the switch
/** Serves the app's own scripts with the setting `newTopBar` as `on` says. `found` counts the scripts that hold the setting. */
export class Switch {
  on = true;
  found = 0;
  constructor(private readonly origin: string) {}
  async install(context: BrowserContext): Promise<void> {
    await context.route((u) => u.origin === this.origin && /\.js$/.test(u.pathname) && !u.pathname.startsWith('/@'), async (route) => {
      // nh-573.1: the server closes a connection after 6 s without use. A fetch that lands at that moment is reset, and the page stays empty: ask again.
      const res = await route.fetch({ maxRetries: 3 }).catch(() => null);
      if (!res) return route.abort().catch(() => undefined);
      const text = await res.text();
      const body = text.replace(/(\bnewTopBar\s*:\s*)(false|!1)\b/g, (all, k: string) => { this.found++; return this.on ? `${k}true` : all; });
      return route.fulfill({ response: res, body }).catch(() => undefined);
    });
  }
}
export const KEPT = 'naleko-nav';
export const kept = (page: Page): Promise<string | null> => page.evaluate((k) => sessionStorage.getItem(k), KEPT);

// ---------------------------------------------------------------- which bar
export const bar = (page: Page): Locator => page.getByRole('banner');
export const main = (page: Page): Locator => bar(page).getByRole('navigation', { name: 'Main', exact: true });
/** The new bar holds the places itself; with the old one the navigation "Main" stands outside the banner. */
export async function expectBar(page: Page, want: 'new' | 'old', say: string): Promise<void> {
  await expect(bar(page), `${say}: one bar at the top`).toHaveCount(1);
  await expect(bar(page).getByRole('navigation', { name: 'Main', exact: true, includeHidden: true }), `${say}: the ${want} bar`).toHaveCount(want === 'new' ? 1 : 0);
}
export const pageReady = async (page: Page): Promise<void> => { await expect(page.locator('main').getByRole('heading').or(page.locator('main').getByRole('textbox')).first()).toBeVisible({ timeout: 20_000 }); };
/** Opens an address with a fresh load and waits until the page is there (the Ask Batsi page has no heading of its own). */
export async function open(page: Page, path: string): Promise<void> { await page.goto(path); await pageReady(page); }

// ---------------------------------------------------------------- reading the bar
export type Link = { word: string; name: string; to: string; marked: string | null };
export type Read = { words: Link[]; more: boolean; settings: Link | null; band: { name: string | null; text: string; links: Link[] } };
const clean = (s: string | null | undefined): string => (s ?? '').replace(/\s+/g, ' ').trim();

async function linksIn(where: Locator): Promise<Link[]> {
  const out: Link[] = [];
  for (const a of await where.getByRole('link').all()) {
    const [word, label, to, marked] = await a.evaluate((n) => [(n as HTMLElement).innerText, n.getAttribute('aria-label'), n.getAttribute('href') ?? '', n.getAttribute('aria-current')] as const);
    out.push({ word: clean(word), name: clean(label ?? word), to, marked: marked === 'false' ? null : marked });
  }
  return out;
}
export async function read(page: Page): Promise<Read> {
  const all = await linksIn(main(page));
  const settings = all.find((l) => l.word === 'Settings') ?? null;
  const others = bar(page).getByRole('navigation').filter({ has: page.getByRole('link') });
  const band = { name: null as string | null, text: '', links: [] as Link[] };
  for (const n of await others.all()) {
    const name = await n.getAttribute('aria-label');
    if (name === 'Main') continue;
    expect(band.name, 'at most one navigation under the words').toBeNull();
    band.name = name;
    band.links = await linksIn(n);
  }
  band.text = clean(await bar(page).evaluate((b) => (b.querySelector('.pp-top-bar__band') as HTMLElement | null)?.innerText));
  return { words: all.filter((l) => l !== settings), more: (await main(page).getByRole('button', { name: /^More\b/ }).count()) === 1, settings, band };
}
export const moreButton = (page: Page): Locator => main(page).getByRole('button', { name: /^More\b/ });
/** Opens More and reads the links it shows (those not in the row before). */
export async function readMore(page: Page): Promise<Link[]> {
  const before = (await linksIn(main(page))).map((l) => l.to);
  await moreButton(page).click();
  await expect(moreButton(page), 'More says it is open').toHaveAttribute('aria-expanded', 'true');
  await expect.poll(async () => (await linksIn(bar(page))).filter((l) => !before.includes(l.to)).length, { message: 'More shows its places' }).toBeGreaterThan(0);
  return (await linksIn(main(page))).filter((l) => !before.includes(l.to));
}
/** What is marked as open, in the row, the band and Settings: "word (page)" or "word (true)". */
export async function marks(page: Page): Promise<string[]> {
  const r = await read(page);
  return [...r.words, ...(r.settings ? [r.settings] : []), ...r.band.links].filter((l) => l.marked).map((l) => `${l.word} (${l.marked})`);
}

// ---------------------------------------------------------------- the account
export const account = (page: Page): Locator => bar(page).getByRole('button', { name: /^Your account/ });
export const accountMenu = (page: Page): Locator => page.getByRole('menu', { name: 'Your account' });
export async function openAccount(page: Page): Promise<void> { await account(page).click(); await expect(accountMenu(page)).toBeVisible(); }
export const menuWords = (page: Page): Promise<string[]> => accountMenu(page).evaluate((m) => (m as HTMLElement).innerText.split('\n').map((s) => s.trim()).filter(Boolean));
export const TRY = 'Try the new look';
export const BACK = 'Go back to the old look';
export const look = (page: Page, words: string): Locator => accountMenu(page).getByRole('menuitem', { name: words, exact: true });

// ---------------------------------------------------------------- the people
const who = (label: string, givenName: string, familyName: string, groups: Group[], lands = '/hr'): Person =>
  ({ label, givenName, familyName, groups: groups as Person['groups'], lands, email: `${givenName}.${familyName}.573@sunbird-bakery.co.za`.toLowerCase(), password: 'winter-protea-2026' });
export const WHO = {
  hr: who('HR', 'Nandi', 'Buthelezi', ['hr_staff']),
  recruiter: who('Recruiter', 'Lerato', 'Mokoena', ['hr_staff', PERM_RECRUITMENT]),
  recruiterAdmin: who('Recruiter and Administrator', 'Johan', 'Visser', ['hr_staff', 'admin', PERM_RECRUITMENT]),
  hrApprover: who('HR who approves offers', 'Sipho', 'Dlamini', ['hr_staff', PERM_APPROVE]),
  recruiterEmployee: who('Recruiter who is also an employee', 'Palesa', 'Radebe', ['hr_staff', 'employee', PERM_RECRUITMENT]),
  hrManager: who('HR who is also a manager', 'Busi', 'Gumede', ['hr_staff', 'manager']),
  employeeApprover: who('employee who approves offers', 'Zodwa', 'Ngcobo', ['employee', PERM_APPROVE], '/start'),
  employee: who('employee', 'Ayesha', 'Jacobs', ['employee'], '/start'),
  manager: who('manager', 'Kagiso', 'Moloi', ['manager'], '/hire/mine'),
  admin: who('Administrator', 'Hennie', 'Steyn', ['admin'], '/admin/ask-batsi'),
};
/** Signs in and opens `path` with the new bar chosen in the address. */
export async function onNewBar(w: World, p: Person, path = '/hr'): Promise<void> {
  await signIn(w, p);
  await open(w.page, `${path}?nav=top`);
  await expectBar(w.page, 'new', `${p.label} at ${path}`);
  await settled(w.page);
}
export async function signIn(w: World, p: Person): Promise<void> {
  await addPerson(w, p);
  await w.signIn.open();
  await w.signIn.signInAs(p);
  await expect(w.page, `${p.label} lands on their first page`).toHaveURL(p.lands);
  await pageReady(w.page);
}
/** The modules, the company and the help desk have answered and the bar has drawn them. */
export async function settled(page: Page): Promise<void> {
  await page.waitForLoadState('networkidle', { timeout: 4_000 }).catch(() => undefined);
  await page.waitForTimeout(200);
}
/** The account menu as it is built: every line with its role, words and tick, and the group each choice stands in. */
export const menuShape = (page: Page): Promise<string[]> => accountMenu(page).evaluate((m) => {
  const words = (e: Element | null) => ((e as HTMLElement | null)?.innerText ?? '').replace(/\s+/g, ' ').trim();
  return [`all the words: ${words(m)}`, ...[...m.querySelectorAll('[role="group"], [role^="menuitem"]')].map((e) => `${e.getAttribute('role')} ${e.getAttribute('aria-label') ?? ''} ${words(e)} ${e.getAttribute('aria-checked') ?? ''}`.trimEnd())];
});

/** Leaves a mark on the open document, to tell later that the app was never loaded again. */
export const mark = (page: Page): Promise<void> => page.evaluate(() => { (window as unknown as { __573?: boolean }).__573 = true; });
export async function notLoadedAgain(page: Page, say: string): Promise<void> {
  expect(await page.evaluate(() => (window as unknown as { __573?: boolean }).__573), `${say}: the app was not loaded again`).toBe(true);
}
