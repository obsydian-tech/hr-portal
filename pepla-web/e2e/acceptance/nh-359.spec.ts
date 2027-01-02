import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { ChatFake } from './support/chat-01/chat-fake';
import { DocumentsFake } from './support/documents-fake';
import { EmployeesFake } from './support/employees-fake';
import { HR_HOME, ON_DEV, SIGN_IN, expect, test as base } from './support/fixtures';

/**
 * NH-359 · White page background across the platform (Jira NH-359, amber).
 * Lock acceptance-lock/nh-359: one commit with this file, cards/nh-359.md and the move of the 15 design system pins from 8985af1 to
 * e36a2f5 (design system PR 76). Spec: onboarding-cards/specs/NH-white-background.md (spec checks 1 and 2 passed): AC-1 to AC-8,
 * D-WB.1-11. Where the spec is silent, cards/nh-359.md says what these tests take (T-WB.1 up).
 *
 * The tests read computed colours only: no file text, hash or picture is pinned here (standing line 14). Every screen test runs at
 * 1280 and 390 wide; the file tests run once, in desktop-1280. AC-4 on /sign-in also runs on pepla-dev (public page, no login).
 * No backend: Today uses the CHAT-01, documents and employees stand-ins. Nothing here calls an AI service.
 */

type Fixtures = { chat: ChatFake | null; docs: DocumentsFake | null; list: EmployeesFake | null };

const test = base.extend<Fixtures>({
  chat: [
    async ({ context, baseURL }, use) => {
      if (ON_DEV) return use(null);
      const fake = new ChatFake(new URL(baseURL!).origin);
      await fake.install(context);
      await use(fake);
    },
    { auto: true },
  ],
  docs: [
    async ({ context, baseURL }, use) => {
      if (ON_DEV) return use(null);
      const fake = new DocumentsFake(new URL(baseURL!).origin);
      await fake.install(context);
      await use(fake);
    },
    { auto: true },
  ],
  list: [
    async ({ context, baseURL }, use) => {
      if (ON_DEV) return use(null);
      const fake = new EmployeesFake(new URL(baseURL!).origin);
      await fake.install(context);
      await use(fake);
    },
    { auto: true },
  ],
});

const WHITE = 'rgb(255, 255, 255)';
/** elevation.surface.sunken, unchanged (D-WB.3). */
const SUNKEN = 'rgb(243, 238, 229)';
/** color.site.canvas, the public site's cream sections, unchanged (D-WB.6). */
const SITE_CREAM = 'rgb(247, 243, 236)';
/** color.border (ink 200), the card edge (D-WB.2). */
const EDGE = 'rgb(231, 225, 242)';
// NH-361 moved it to 87d660e: design system PR 77, phone tab strip; NH-364 moved it to 08f4186: design system PR 78, employee record parts; NH-387 moved it to 0a95cdc: design system PR 79, company logo box, company frame and word fixes; the captured screens are the same; NH-402 moved it to 3cab6e2: design system, white Board columns only (project/components/records/pipeline-board.*, built components.css); the captured screens are the same (the white page background is unchanged); NH-484 moved it to 0a9a8d9: design system PRs 82 and 83, new kit screens (CV card, employee record; NH-396 moved it to 24f59ef: design system PR 84, sign-up screens; NH-507 moved it to 2580190: design system PR 85, the sign-in box on small phones; NH-573 moved it to 5235644: design system PR 89, top bar; NH-574 moved it to 5308a3d: design system PR 90, top bar on phones and measured More) and one added rule for the review document list; the captured screens are the same.
const NEW_REF = '5308a3d7e0fbcaaf1b37d6334d7bd61cc67770b7';
const DS_DIR = join(__dirname, '..', '..', 'src', 'styles', 'design-system');

const noBackendOnly = () => test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the stand-ins.');
const once = (why: string) => test.skip(test.info().project.name !== 'desktop-1280' || ON_DEV, `Runs once, in the no-backend desktop run: ${why}`);
const phoneOnly = () => test.skip(test.info().project.name !== 'phone-390', 'A phone criterion: runs at 390 wide only.');

type Look = { background: string; borderWidth: string; borderStyle: string; borderColor: string; shadow: string };

/** The computed fill, top edge and shadow of an element. */
async function look(el: Locator): Promise<Look> {
  return el.evaluate((e) => {
    const s = getComputedStyle(e);
    return { background: s.backgroundColor, borderWidth: s.borderTopWidth, borderStyle: s.borderTopStyle, borderColor: s.borderTopColor, shadow: s.boxShadow };
  });
}

/** Signs HR in and waits for Today with at least one card drawn. */
async function today(page: Page, signIn: { signInAs(l: { email: string; password: string }): Promise<void>; open(): Promise<void> }, hr: { email: string; password: string }): Promise<void> {
  await signIn.open();
  await signIn.signInAs(hr);
  await expect(page).toHaveURL(HR_HOME);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.locator('.pp-app-shell')).toBeVisible();
  await expect(page.locator('.pp-skeleton')).toHaveCount(0);
}

/** A sign-in layout page has drawn its card. */
async function signInLayout(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await expect(page.locator('.pp-sign-in')).toBeVisible();
  await expect(page.locator('.pp-sign-in__card').first()).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
}

/** Every visible heading and button in the window that is not in the top bar: name, top, bottom, and the top bar's bottom. */
async function underTopBar(page: Page): Promise<{ bar: number; hidden: string[]; under: string[] }> {
  return page.evaluate(() => {
    const bar = (document.querySelector('.pp-app-shell > .pp-top-navigation') ?? document.querySelector('header[role="banner"], .pp-top-navigation')) as HTMLElement | null;
    const barBottom = bar && getComputedStyle(bar).display !== 'none' ? bar.getBoundingClientRect().bottom : 0;
    const hidden: string[] = [];
    const under: string[] = [];
    const parts = [...document.querySelectorAll('h1, h2, h3, button, a.pp-button')] as HTMLElement[];
    for (const el of parts) {
      if (bar && bar.contains(el)) continue;
      if (el.closest('[hidden], [aria-hidden="true"], dialog:not([open]), .pp-drawer:not(.pp-drawer--open)')) continue;
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      const name = `${el.tagName.toLowerCase()} "${(el.textContent ?? el.getAttribute('aria-label') ?? '').trim().slice(0, 40)}"`;
      if (s.display === 'none' || s.visibility === 'hidden') continue;
      if (r.width === 0 || r.height === 0) { if (el.matches('h1, h2, h3')) hidden.push(name); continue; }
      if (r.top >= window.innerHeight || r.bottom <= 0) continue; // below or above the window: scrolling reaches it
      if (r.top < barBottom - 0.5) { under.push(`${name} top ${Math.round(r.top)} < top bar bottom ${Math.round(barBottom)}`); continue; }
      const x = Math.min(Math.max(r.left + r.width / 2, 0), window.innerWidth - 1);
      const y = Math.min(Math.max(r.top + Math.min(r.height / 2, 10), 0), window.innerHeight - 1);
      const hit = document.elementFromPoint(x, y);
      if (!hit || !el.contains(hit)) under.push(`${name} covered by ${hit ? `${hit.tagName.toLowerCase()}.${String(hit.className).slice(0, 60)}` : 'nothing'}`);
    }
    return { bar: barBottom, hidden, under };
  });
}

// ================================================================ AC-1 Tokens, as the app receives them
test.describe('AC-1 Tokens', () => {
  test('AC-1 In the app\'s synced CSS the light page surface is white and the sunken surface is still cream', async ({ page }) => {
    noBackendOnly();
    await page.goto(SIGN_IN);
    const v = await page.evaluate(() => {
      const probe = (val: string) => { const d = document.createElement('div'); d.style.background = val; document.body.appendChild(d); const c = getComputedStyle(d).backgroundColor; d.remove(); return c; };
      return { surface: probe('var(--elevation-surface)'), sunken: probe('var(--elevation-surface-sunken)'), raised: probe('var(--elevation-surface-raised)') };
    });
    expect(v.surface, '--elevation-surface (the page) is white').toBe(WHITE);
    expect(v.raised, '--elevation-surface-raised (cards) stays white').toBe(WHITE);
    expect(v.sunken, '--elevation-surface-sunken stays #f3eee5 (D-WB.3)').toBe(SUNKEN);
  });
});

// ================================================================ AC-2 and AC-3 Today
test.describe('AC-2 and AC-3 Today', () => {
  test('AC-2 Signed in as HR on Today: body, app shell and side navigation are white', async ({ page, signIn, hr }) => {
    noBackendOnly();
    await today(page, signIn, hr);
    for (const sel of ['body', '.pp-app-shell', '.pp-side-navigation']) {
      await expect(page.locator(sel).first(), `${sel} is on the page`).toBeAttached();
      expect((await look(page.locator(sel).first())).background, `${sel} background`).toBe(WHITE);
    }
    const main = page.locator('.pp-app-shell main, .pp-app-shell [role="main"]').first();
    await expect(main, 'the main area is on the page').toBeAttached();
    const fill = await main.evaluate((e) => {
      let n: Element | null = e;
      while (n) { const c = getComputedStyle(n).backgroundColor; if (c !== 'rgba(0, 0, 0, 0)' && c !== 'transparent') return c; n = n.parentElement; }
      return 'none';
    });
    expect(fill, 'the first fill behind the main area is white').toBe(WHITE);
  });

  test('AC-3 Same page: a card is white with a 1px solid #e7e1f2 edge and no shadow (D-WB.2)', async ({ page, signIn, hr }) => {
    noBackendOnly();
    await today(page, signIn, hr);
    const cards = page.locator('.pp-app-shell .pp-card:not(.pp-card--sunken)');
    await expect(cards.first(), 'Today draws at least one card').toBeVisible();
    const n = Math.min(await cards.count(), 6);
    for (let i = 0; i < n; i++) {
      const c = cards.nth(i);
      if (!(await c.isVisible())) continue;
      const l = await look(c);
      expect(l.background, `card ${i + 1} background`).toBe(WHITE);
      expect(l.borderWidth, `card ${i + 1} edge width`).toBe('1px');
      expect(l.borderStyle, `card ${i + 1} edge style`).toBe('solid');
      expect(l.borderColor, `card ${i + 1} edge colour`).toBe(EDGE);
      expect(l.shadow, `card ${i + 1} has no shadow`).toBe('none');
    }
  });
});

// ================================================================ AC-4 Sign-in layout
test.describe('AC-4 Sign-in layout', () => {
  for (const path of [SIGN_IN, '/forgot-password', '/set-password', '/score']) {
    const dev = path === SIGN_IN ? ' @pepla-dev' : '';
    test(`AC-4 ${path}: the page and its card are white, the card keeps a 1px solid #e7e1f2 edge${dev}`, async ({ page }) => {
      if (path !== SIGN_IN) noBackendOnly();
      await signInLayout(page, path);
      expect((await look(page.locator('body'))).background, 'body').toBe(WHITE);
      expect((await look(page.locator('.pp-sign-in'))).background, '.pp-sign-in (the page ground)').toBe(WHITE);
      const card = await look(page.locator('.pp-sign-in__card').first());
      expect(card.background, '.pp-sign-in__card').toBe(WHITE);
      expect(card.borderWidth, 'card edge width').toBe('1px');
      expect(card.borderStyle, 'card edge style').toBe('solid');
      expect(card.borderColor, 'card edge colour').toBe(EDGE);
    });
  }
});

// ================================================================ AC-5 Read-only field stays cream
test.describe('AC-5 Sunken', () => {
  test('AC-5 A read-only text field stays #f3eee5 (D-WB.3)', async ({ page }) => {
    noBackendOnly();
    await page.goto('/dev/parity');
    const field = page.locator('.pp-text-field:has(> .pp-text-field__input[readonly])').first();
    await expect(field, 'a read-only text field is on the page').toBeVisible();
    expect((await look(field)).background, 'read-only field fill').toBe(SUNKEN);
  });
});

// ================================================================ AC-6 Public site
test.describe('AC-6 Public site', () => {
  test('AC-6 On / a cream section stays #f7f3ec and a plain section stays white', async ({ page }) => {
    noBackendOnly();
    await page.goto('/');
    const cream = page.locator('.pp-site-section--cream').first();
    const plain = page.locator('.pp-site-section:not(.pp-site-section--cream)').first();
    await expect(cream, 'a cream section is on /').toBeAttached();
    await expect(plain, 'a plain section is on /').toBeAttached();
    expect((await look(cream)).background, 'cream section (D-WB.6)').toBe(SITE_CREAM);
    expect((await look(plain)).background, 'plain section').toBe(WHITE);
  });
});

// ================================================================ AC-7 Sync
test.describe('AC-7 Sync', () => {
  test('AC-7 sync.json names design system ref 5308a3d (40 hex) and every synced file matches its hash', async () => {
    once('reads files.');
    const sync = JSON.parse(readFileSync(join(DS_DIR, 'sync.json'), 'utf8')) as { ref: string; files: Record<string, string> };
    expect(sync.ref).toMatch(/^[0-9a-f]{40}$/);
    expect(sync.ref, 'the ref of design system PR 83 (NH-484, one calm employee record)').toBe(NEW_REF);
    for (const [f, hash] of Object.entries(sync.files)) expect(createHash('sha256').update(readFileSync(join(DS_DIR, f))).digest('hex'), f).toBe(hash);
  });
});

// ================================================================ AC-8 Phone
test.describe('AC-8 Phone', () => {
  test('AC-8 At 390 wide on Today every heading and button in the window is visible and not under the top bar', async ({ page, signIn, hr }) => {
    noBackendOnly();
    phoneOnly();
    await today(page, signIn, hr);
    const r = await underTopBar(page);
    expect(r.hidden, 'no heading drawn with no size').toEqual([]);
    expect(r.under, 'nothing under the top bar or covered').toEqual([]);
  });

  test('AC-8 At 390 wide on /sign-in every heading and button is visible and not covered', async ({ page }) => {
    noBackendOnly();
    phoneOnly();
    await signInLayout(page, SIGN_IN);
    const r = await underTopBar(page);
    expect(r.hidden, 'no heading drawn with no size').toEqual([]);
    expect(r.under, 'nothing under the top bar or covered').toEqual([]);
    await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeInViewport();
  });
});
