import AxeBuilder from '@axe-core/playwright';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { DocumentsFake } from './support/documents-fake';
import { EmployeesFake } from './support/employees-fake';
import { ChatFake } from './support/chat-01/chat-fake';
import { ON_DEV, expect, test as base, type Login, type SignInPage } from './support/fixtures';
import { NEW_REF, OLD_REF, definedClasses, files, fold, layoutClasses, read, screens, usedClasses, words } from './support/nh-387/kit';

/**
 * NH-387 · MT-01 · Design system: company logo box, header in the company colour, no "Powered by Naleko People" (Jira NH-387, green).
 * Spec: onboarding-cards/specs/NH-387.md (spec check round 2 PASS). Lock acceptance-lock/nh-387: this file, support/nh-387/kit.ts,
 * cards/nh-387.md, the panel title in nine chat locks and the 17 design system pins moved to NEW_REF. The Platform FAQ (AC-18) is not
 * here: it lives in the site-14 files of lock nh-387.1 (D-387.13), so this file never runs red on App PR A.
 *
 * AC-1 to AC-6 read the design system itself at NEW_REF (support/nh-387/kit.ts), once. AC-7 to AC-14, AC-16 and AC-17 read the gallery
 * /dev/design-system, in the fixture sections `section[data-nh387="<name>"]` that cards/nh-387.md lists with their sample data (T-387.1).
 * AC-13 and AC-15 read the real signed-in page with the fake API. AC-19 to AC-21 read the app's files. Every screen test runs at 1280 and
 * 390 wide, except where it says desktop or phone. No dev test (item 9). Nothing here calls Bedrock or any paid AI.
 *
 * The tests read roles, accessible names, words, boxes, computed colours and the class names the spec gives the new parts
 * (`pp-company-logo`, `pp-top-navigation--company`, `pp-side-navigation__company`) and the existing Naleko mark (`pp-logo__mark`).
 * No file hash or whole file text is pinned (standing line 14), except the existing sync.json hash check (AC-19).
 */

type Fixtures = { chat: ChatFake | null; docs: DocumentsFake | null; list: EmployeesFake | null };
const test = base.extend<Fixtures>({
  chat: [async ({ context, baseURL }, use) => {
    if (ON_DEV) return use(null);
    const fake = new ChatFake(new URL(baseURL!).origin);
    await fake.install(context);
    await use(fake);
  }, { auto: true }],
  docs: [async ({ context, baseURL }, use) => {
    if (ON_DEV) return use(null);
    const fake = new DocumentsFake(new URL(baseURL!).origin);
    await fake.install(context);
    await use(fake);
  }, { auto: true }],
  list: [async ({ context, baseURL }, use) => {
    if (ON_DEV) return use(null);
    const fake = new EmployeesFake(new URL(baseURL!).origin);
    await fake.install(context);
    await use(fake);
  }, { auto: true }],
});

const PEPLA_WEB = join(__dirname, '..', '..');
const DS_DIR = join(PEPLA_WEB, 'src', 'styles', 'design-system');
const ACCEPTANCE = __dirname;
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

const noBackendOnly = (): void => test.skip(ON_DEV, 'Runs in the no-backend run only.');
const isPhone = (): boolean => test.info().project.name === 'phone-390';
const once = (): void => test.skip(isPhone(), 'Reads files: runs once, in the 1280 run.');
const phoneOnly = (): void => test.skip(!isPhone(), 'A phone criterion: runs in the 390 run.');

// ------------------------------------------------------------------------------------------------ words (spec "Words")

/** W-1 Iggie's answer 3. */
const PANEL_TITLE = 'Ask Batsi';
/** W-2 */
const RESET = 'Use the standard colour';
const HELP_NOT_SET = 'Standard colour';
/** W-3 (up to the reason, which the part fills in). */
const HEADER_ONLY = 'Saved for your logo area and header. Buttons and links keep the standard colour, because';
/** W-4 */
const DARK_NOTE = 'In dark theme we use';
const RED_REASON = 'the red used for errors';
/** W-6 */
const LOGO_RULE = 'PNG or JPG, up to 1 MB';
/** W-9 */
const SUBTITLE = 'Shown on the header and every email.';
/** The chat's own name on a new full page (the kit `ask-batsi-full-page.html` "New chat" screen). */
const NEW_CHAT = 'New chat';

// ------------------------------------------------------------------------------------------------ sample data (cards/nh-387.md)

const MOKOENA = 'Mokoena Logistics';
const SUNBIRD = 'Sunbird Bakery';
/** 60 characters. */
const LONG = 'Sunbird Bakery and Confectionery Wholesale Distributors Ltd.';
const LOGO_HOME = '/dev/parity';
const FRAME_HOME = '/hr';
const logoName = (c: string): string => `${c} logo`;
const homeName = (c: string): string => `${c} home`;

const GALLERY = '/dev/design-system';
const fixture = (page: Page, name: string): Locator => page.locator(`section[data-nh387="${name}"]`);
const banner = (sec: Locator): Locator => sec.getByRole('banner');
const sideMenu = (sec: Locator): Locator => sec.getByRole('navigation', { name: 'Main' });
const boxOf = (el: Locator): Locator => el.locator('xpath=ancestor-or-self::*[contains(concat(" ", normalize-space(@class), " "), " pp-company-logo ")][1]');

async function openGallery(page: Page): Promise<void> {
  await page.goto(GALLERY);
  await expect(fixture(page, 'logo'), 'the NH-387 fixtures are on /dev/design-system (cards/nh-387.md)').toBeAttached({ timeout: 20_000 });
}

async function rect(el: Locator): Promise<{ x: number; y: number; width: number; height: number }> {
  await el.scrollIntoViewIfNeeded();
  const b = await el.boundingBox();
  if (!b) throw new Error('no box: the element is not drawn');
  return b;
}

/** A custom property of `el` resolved to an rgb() colour, by drawing it on a probe inside `el`. */
async function resolved(el: Locator, prop: string, as: 'background-color' | 'color' = 'background-color'): Promise<string> {
  return el.evaluate((n, [p, a]) => {
    const probe = document.createElement('div');
    probe.style.setProperty(a, `var(${p})`);
    n.appendChild(probe);
    const v = getComputedStyle(probe).getPropertyValue(a);
    probe.remove();
    return v;
  }, [prop, as] as const);
}

const style = (el: Locator, p: string): Promise<string> => el.evaluate((n, q) => getComputedStyle(n).getPropertyValue(q), p);

function rgb(s: string): [number, number, number, number] {
  const m = s.match(/rgba?\(([^)]+)\)/);
  if (!m) throw new Error(`not an rgb colour: ${s}`);
  const v = m[1].split(/[ ,/]+/).filter(Boolean).map(Number);
  return [v[0], v[1], v[2], v.length > 3 ? v[3] : 1];
}
function contrast(a: string, b: string): number {
  const lum = (c: string): number => {
    const [r, g, bl] = rgb(c).slice(0, 3).map((x) => { const s = x / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [l1, l2] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (l1 + 0.05) / (l2 + 0.05);
}

/** Whitespace folded text a person sees in `el`. */
const seen = async (el: Locator): Promise<string> => (await el.innerText()).replace(/\s+/g, ' ').trim();

// ================================================================================================ design system (AC-1 to AC-6)

test.describe('Design system at the new ref', () => {
  test.beforeEach(() => once());

  test('AC-1 No "Powered by Naleko People" (any quotes, any case) in any md, html or css under components or ui_kits, or in the readme', () => {
    const scan = (ref: string): string[] => {
      const list = [...files(ref, 'project/components', ['.md', '.html', '.css']), ...files(ref, 'project/ui_kits', ['.md', '.html', '.css']), 'project/readme.md'];
      return list.filter((f) => /powered\s+by\s+["']?\s*naleko\s+people/i.test(fold(words(read(ref, f) ?? '')) + ' ' + fold(read(ref, f) ?? '')));
    };
    expect(scan(OLD_REF).length, 'the reader finds the phrase at 08f4186 (logo.md, admin-set-up, site kits)').toBeGreaterThanOrEqual(4);
    expect(scan(NEW_REF), 'files that still say "Powered by Naleko People"').toEqual([]);
  });

  test('AC-2 No "PNG or SVG" or "up to 2 MB" in any kit screen; every logo upload in admin set-up and Tenant settings says "PNG or JPG, up to 1 MB"', () => {
    const bad: string[] = [];
    for (const f of files(NEW_REF, 'project/ui_kits', ['.html'])) {
      const w = words(read(NEW_REF, f) ?? '');
      if (/PNG or SVG/i.test(w)) bad.push(`${f}: PNG or SVG`);
      if (/up to 2 MB/i.test(w)) bad.push(`${f}: up to 2 MB`);
    }
    expect(bad).toEqual([]);
    const uploads: string[] = [];
    for (const f of ['project/ui_kits/admin-set-up.html', 'project/ui_kits/admin-settings.html']) {
      for (const [name, block] of screens(read(NEW_REF, f) ?? '')) {
        const w = words(block);
        if (!/Upload logo/.test(w)) continue;
        uploads.push(name);
        expect(w, `${f} "${name}" names the logo rule`).toContain(LOGO_RULE);
      }
    }
    for (const s of ['Company and branding (desktop)', 'Company and branding (phone)', 'Tenant settings', 'Tenant settings (phone)']) {
      expect(uploads, `"${s}" still has its logo upload`).toContain(s);
    }
  });

  test('AC-3 No "Naleko People\'s violet", "Naleko People violet" or "In dark theme Naleko People" anywhere; the branding card subtitle is W-9; no set-up or Tenant settings screen says "sign-in page"', () => {
    const list = [
      ...files(NEW_REF, 'project/components', ['.md', '.html', '.css']), ...files(NEW_REF, 'project/ui_kits', ['.md', '.html', '.css']),
      'project/readme.md', 'project/components.css',
    ];
    const hits: string[] = [];
    for (const f of list) {
      const raw = read(NEW_REF, f) ?? '';
      const t = fold(`${raw}\n${words(raw)}`);
      for (const p of [/Naleko People's violet/i, /Naleko People violet/i, /In dark theme Naleko People/i]) if (p.test(t)) hits.push(`${f}: ${p.source}`);
    }
    expect(hits).toEqual([]);
    const setUp = screens(read(NEW_REF, 'project/ui_kits/admin-set-up.html') ?? '');
    const branding = [...setUp.keys()].filter((n) => /^(Company and branding|Company colour kept for the header) \((desktop|phone)\)$/.test(n));
    expect(branding.length, 'the four branding screens').toBe(4);
    for (const n of branding) {
      const w = words(setUp.get(n)!);
      expect(w, `"${n}" subtitle`).toContain(SUBTITLE);
    }
    const settings = screens(read(NEW_REF, 'project/ui_kits/admin-settings.html') ?? '');
    const said: string[] = [];
    for (const [n, b] of setUp) if (/sign-in page/i.test(words(b))) said.push(`admin-set-up "${n}"`);
    for (const n of ['Tenant settings', 'Tenant settings (phone)', 'Edit an approval chain', 'Edit an approval chain (phone)']) {
      expect(settings.has(n), `admin-settings "${n}"`).toBe(true);
      if (/sign-in page/i.test(words(settings.get(n)!))) said.push(`admin-settings "${n}"`);
    }
    expect(said, 'screens that still say the colour shows on the sign-in page').toEqual([]);
  });

  test('AC-4 The panel title rule is "Ask Batsi"; the 22 side panel titles of ask-batsi-chat and the 5 in the agent panel examples read "Ask Batsi"; full page, recruitment and onboarding-hr unchanged', () => {
    const md = fold(read(NEW_REF, 'project/components/agent/agent-panel.md') ?? '');
    expect(md, 'agent-panel.md names the title').toMatch(/Title:\s*"Ask Batsi"/);
    expect(md, 'no rule titles the panel "Naleko People"').not.toMatch(/Title:\s*"Naleko People"/);
    const titles = (f: string, ref: string): string[] =>
      [...(read(ref, f) ?? '').matchAll(/<[^>]*class="[^"]*\bpp-agent-panel__title\b[^"]*"[^>]*>([\s\S]*?)<\/[a-z0-9]+>/g)].map((m) => words(m[1]));
    const chat = titles('project/ui_kits/ask-batsi-chat.html', NEW_REF);
    expect(chat.length, 'ask-batsi-chat panel titles').toBe(22);
    expect(chat.filter((t) => t !== PANEL_TITLE), 'titles that are not "Ask Batsi"').toEqual([]);
    const ex = titles('project/components/agent/agent-panel.examples.html', NEW_REF);
    expect(ex.length, 'agent panel example titles').toBe(5);
    expect(ex.filter((t) => t !== PANEL_TITLE)).toEqual([]);
    for (const f of ['project/ui_kits/ask-batsi-full-page.html', 'project/ui_kits/recruitment.html', 'project/ui_kits/onboarding-hr.html']) {
      expect(titles(f, NEW_REF), `${f} keeps its titles (full page: the chat's name; the other two wait for MT-02)`).toEqual(titles(f, OLD_REF));
    }
  });

  test('AC-5 company-frame.html has the seven screens, uses only pp-* classes the design system defines, and puts no raw hex colour on a pp-* element', () => {
    const html = read(NEW_REF, 'project/ui_kits/company-frame.html');
    expect(html, 'project/ui_kits/company-frame.html exists').not.toBeNull();
    expect(read(NEW_REF, 'project/ui_kits/company-frame.md'), 'and its .md').not.toBeNull();
    const names = [...screens(html!).keys()];
    for (const n of [
      'Company frame, HR, logo, colour passes (desktop)', 'Company frame, HR, colour kept for the header (desktop)', 'Company frame, Manager, no logo (phone)',
      'Company frame, Employee, logo (phone)', 'Company frame, Ask Batsi panel (phone)', 'Company paused, HR (desktop)', 'Company paused, Employee (phone)',
    ]) expect(names, 'screen names').toContain(n);
    const known = new Set([...definedClasses(NEW_REF), ...layoutClasses(NEW_REF)]);
    const unknown = [...usedClasses(html!)].filter(([c]) => !known.has(c)).map(([c, at]) => `${c} (${at})`);
    expect(unknown, 'pp-* classes no design system stylesheet defines').toEqual([]);
    for (const c of ['pp-company-logo', 'pp-top-navigation--company', 'pp-side-navigation__company']) expect(usedClasses(html!).has(c), `the kit draws ${c}`).toBe(true);
    const hex = [...html!.matchAll(/<[^>]*class="[^"]*\bpp-[^"]*"[^>]*>/g)].map((m) => m[0]).filter((t) => /(?:style|fill|stroke|color)="[^"]*#[0-9a-f]{3,8}\b/i.test(t) || /\bfill="#|\bstroke="#/i.test(t));
    expect(hex.map((t) => t.slice(0, 160)), 'raw hex on a pp-* element (sample colours are accent tokens)').toEqual([]);
  });

  test('AC-6 The kit screens the 17 pins read are unchanged: recruitment, hiring-manager and employee-record byte for byte, and the Recruitment settings and Intelligence rules screens', () => {
    for (const f of ['project/ui_kits/recruitment.html', 'project/ui_kits/hiring-manager.html', 'project/ui_kits/employee-record.html']) {
      expect(read(NEW_REF, f) === read(OLD_REF, f), `${f} is the same at both refs`).toBe(true);
    }
    const before = screens(read(OLD_REF, 'project/ui_kits/admin-settings.html') ?? '');
    const after = screens(read(NEW_REF, 'project/ui_kits/admin-settings.html') ?? '');
    for (const s of ['Stage setup', 'Seniority levels', 'Interviews per level', 'Scoring weights', 'Not hired', 'SLA thresholds', 'Mood scale', 'Intelligence rules']) {
      for (const n of [s, `${s} (phone)`]) {
        expect(before.has(n), `08f4186 has "${n}"`).toBe(true);
        expect(after.get(n) === before.get(n), `admin-settings "${n}" is the same at both refs`).toBe(true);
      }
    }
  });
});

// ================================================================================================ the logo box (AC-7 to AC-9)

test.describe('Company logo box', () => {
  test.beforeEach(async ({ page }) => { noBackendOnly(); await openGallery(page); });

  for (const [name, h, w] of [['logo', 36, 180], ['logo-large', 48, 240]] as const) {
    test(`AC-7 ${name}: the image is named "${MOKOENA} logo", the box is ${h} px high and at most ${w} px wide, the 600 by 100 picture is neither stretched nor cropped`, async ({ page }) => {
      const sec = fixture(page, name);
      const img = sec.getByRole('img', { name: logoName(MOKOENA), exact: true });
      await expect(img).toHaveCount(1);
      await expect(img).toBeVisible();
      const natural = await img.evaluate((n: HTMLImageElement) => ({ w: n.naturalWidth, h: n.naturalHeight, done: n.complete }));
      expect(natural, 'the sample picture is 600 by 100 (cards/nh-387.md)').toEqual({ w: 600, h: 100, done: true });
      const box = boxOf(img);
      await expect(box, 'the image sits in the logo box').toHaveCount(1);
      await box.scrollIntoViewIfNeeded();
      // Both boxes read in one go, at one scroll position.
      const [b, i] = await img.evaluate((n) => {
        const r = (e: Element): { x: number; y: number; width: number; height: number } => { const q = e.getBoundingClientRect(); return { x: q.x, y: q.y, width: q.width, height: q.height }; };
        return [r(n.closest('.pp-company-logo')!), r(n)];
      });
      expect(Math.abs(b.height - h), `box height ${b.height}`).toBeLessThanOrEqual(1);
      expect(b.width, 'box width').toBeLessThanOrEqual(w + 0.5);
      const fit = await img.evaluate((n) => getComputedStyle(n).objectFit);
      // What is drawn: with object-fit contain or scale-down the drawn picture is the largest 6:1 rectangle inside the element.
      const drawn = fit === 'contain' || fit === 'scale-down'
        ? (i.width / i.height > 6 ? { w: i.height * 6, h: i.height } : { w: i.width, h: i.width / 6 })
        : { w: i.width, h: i.height };
      expect(Math.abs(drawn.w / drawn.h - 6) / 6, `drawn width to height ${drawn.w}x${drawn.h} (object-fit ${fit})`).toBeLessThanOrEqual(0.02);
      if (fit === 'cover') throw new Error('object-fit: cover crops the picture');
      expect(i.x, 'inside the box, left').toBeGreaterThanOrEqual(b.x - 0.5);
      expect(i.y, 'inside the box, top').toBeGreaterThanOrEqual(b.y - 0.5);
      expect(i.x + i.width, 'inside the box, right').toBeLessThanOrEqual(b.x + b.width + 0.5);
      expect(i.y + i.height, 'inside the box, bottom').toBeLessThanOrEqual(b.y + b.height + 0.5);
      expect(drawn.w, 'the picture is not shrunk to nothing').toBeGreaterThan(w / 3);
    });
  }

  test(`AC-8 No logo: the company name as text on one line; a 60 character name ends in an ellipsis inside the box with the full name in its title`, async ({ page }) => {
    expect(LONG.length).toBe(60);
    for (const [name, company] of [['logo-text', SUNBIRD], ['logo-text-long', LONG]] as const) {
      const sec = fixture(page, name);
      await expect(sec.getByRole('img'), `${name}: no image when there is no logo`).toHaveCount(0);
      const box = sec.locator('.pp-company-logo');
      await expect(box).toHaveCount(1);
      await expect(box).toBeVisible();
      const b = await rect(box);
      expect(Math.abs(b.height - 36), `${name}: box height ${b.height}`).toBeLessThanOrEqual(1);
      expect(b.width, `${name}: box width`).toBeLessThanOrEqual(180.5);
      const r = await box.evaluate((n) => {
        const walker = document.createTreeWalker(n, NodeFilter.SHOW_TEXT);
        const tops = new Set<number>();
        let text = '';
        let clipped = false;
        let ellipsis = false;
        let inside = true;
        const outer = n.getBoundingClientRect();
        for (let t = walker.nextNode(); t; t = walker.nextNode()) {
          if (!(t.textContent ?? '').trim()) continue;
          text += t.textContent;
          const range = document.createRange();
          range.selectNodeContents(t);
          for (const rr of Array.from(range.getClientRects())) if (rr.width > 0) tops.add(Math.round(rr.top));
          const holder = t.parentElement!;
          const cs = getComputedStyle(holder);
          if (holder.scrollWidth > holder.clientWidth + 1) clipped = true;
          if (cs.textOverflow === 'ellipsis' && cs.whiteSpace.startsWith('nowrap') && cs.overflow !== 'visible') ellipsis = true;
          const hr = holder.getBoundingClientRect();
          if (hr.right > outer.right + 0.5 || hr.left < outer.left - 0.5) inside = false;
        }
        const titled = n.getAttribute('title') ?? n.querySelector('[title]')?.getAttribute('title') ?? '';
        return { lines: tops.size, text: text.replace(/\s+/g, ' ').trim(), clipped, ellipsis, inside, titled };
      });
      expect(r.text, `${name}: the name as text`).toBe(company);
      expect(r.lines, `${name}: one line`).toBe(1);
      expect(r.inside, `${name}: the text stays inside the box`).toBe(true);
      if (company === LONG) {
        expect(r.clipped, 'the long name is cut').toBe(true);
        expect(r.ellipsis, 'with an ellipsis').toBe(true);
        expect(r.titled, 'the full name in the title').toBe(LONG);
      }
    }
  });

  test(`AC-9 The logo box as a link is named "${MOKOENA} home", points at its home and Enter goes there`, async ({ page }) => {
    const link = fixture(page, 'logo-link').getByRole('link', { name: homeName(MOKOENA), exact: true });
    await expect(link).toHaveCount(1);
    await expect(link).toBeVisible();
    await expect(boxOf(link), 'the link is the logo box (or inside it)').toHaveCount(1);
    expect(new URL((await link.getAttribute('href'))!, 'http://x').pathname).toBe(LOGO_HOME);
    const colour = await style(link, 'color');
    await link.hover();
    expect(await style(link, 'color'), 'hover does not change its colour').toBe(colour);
    await link.focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(new RegExp(`${LOGO_HOME}$`));
  });
});

// ================================================================================================ the company frame (AC-10 to AC-12)

test.describe('Company frame', () => {
  test.beforeEach(async ({ page }, info) => {
    noBackendOnly();
    test.skip(info.title.startsWith('AC-10') && isPhone(), 'A desktop criterion: runs in the 1280 run.');
    test.skip(info.title.startsWith('AC-11') && !isPhone(), 'A phone criterion: runs in the 390 run.');
    await openGallery(page);
  });

  async function noNaleko(sec: Locator, what: string): Promise<void> {
    expect(await seen(sec), `${what}: no "Naleko People" text`).not.toMatch(/Naleko People/i);
    await expect(sec.locator('.pp-logo__mark'), `${what}: no Naleko mark`).toHaveCount(0);
    await expect(sec.getByRole('link', { name: /Naleko People/i, includeHidden: true }), `${what}: no "Naleko People home"`).toHaveCount(0);
    await expect(sec.locator('[aria-label*="Naleko People" i], [title*="Naleko People" i], [alt*="Naleko People" i]'), `${what}: no name that says Naleko People`).toHaveCount(0);
  }

  test(`AC-10 Desktop: the side menu header shows the logo box and the company name, one logo only, and nothing of Naleko People in the frame`, async ({ page }) => {
    const sky = fixture(page, 'frame-sky');
    const nav = sideMenu(sky);
    await expect(nav).toBeVisible();
    const img = nav.getByRole('img', { name: logoName(MOKOENA), exact: true });
    await expect(img).toBeVisible();
    await expect(boxOf(img)).toHaveCount(1);
    await expect(nav.getByText(MOKOENA, { exact: true }).locator('visible=true'), 'the company name under the logo').toHaveCount(1);
    await nav.scrollIntoViewIfNeeded();
    const logo = (await boxOf(img).boundingBox())!;
    const name = (await nav.getByText(MOKOENA, { exact: true }).locator('visible=true').boundingBox())!;
    expect(name.y, 'the name is under the logo box').toBeGreaterThanOrEqual(logo.y + logo.height - 1);
    await expect(sky.getByRole('img', { name: /logo$/ }).locator('visible=true'), 'one logo in the frame on a desktop').toHaveCount(1);
    await noNaleko(sky, 'frame with a logo');

    const amber = fixture(page, 'frame-amber');
    const nav2 = sideMenu(amber);
    await expect(nav2.getByRole('img'), 'no logo: no image').toHaveCount(0);
    await expect(nav2.locator('.pp-company-logo').locator('visible=true'), 'no logo: the name in the logo box').toHaveCount(1);
    await expect(amber.getByText(SUNBIRD, { exact: true }).locator('visible=true'), 'no logo: the name once (no second name line)').toHaveCount(1);
    await noNaleko(amber, 'frame with no logo');
  });

  test(`AC-11 Phone: the top bar shows the logo box where the mark was, linking home, and nothing of Naleko People in the frame`, async ({ page }) => {
    for (const [name, company, hasLogo] of [['frame-sky', MOKOENA, true], ['frame-amber', SUNBIRD, false]] as const) {
      const sec = fixture(page, name);
      const bar = banner(sec);
      await expect(bar).toBeVisible();
      const link = bar.getByRole('link', { name: homeName(company), exact: true });
      await expect(link, `${name}: the logo box links home, named "${homeName(company)}"`).toBeVisible();
      await expect(boxOf(link)).toHaveCount(1);
      if (hasLogo) await expect(link.getByRole('img', { name: logoName(company), exact: true }).or(bar.getByRole('img', { name: logoName(company), exact: true }))).toBeVisible();
      expect(new URL((await link.getAttribute('href'))!, 'http://x').pathname, `${name}: home`).toBe(FRAME_HOME);
      const menu = bar.getByRole('button', { name: 'Open menu', exact: true });
      // Every box read in one go (the gallery above can still grow while the test scrolls, so boxes read one by one can disagree).
      await bar.scrollIntoViewIfNeeded();
      await expect(menu).toBeVisible();
      const [l, m, actions, bb] = await bar.evaluate((n, home) => {
        const r = (e: Element | null): { x: number; y: number; width: number; height: number } => {
          if (!e) throw new Error('missing');
          const b = e.getBoundingClientRect();
          return { x: b.x, y: b.y, width: b.width, height: b.height };
        };
        const link = Array.from(n.querySelectorAll('a')).find((a) => a.getAttribute('aria-label') === home || (a.textContent ?? '').trim() === home) ?? null;
        const menuButton = Array.from(n.querySelectorAll('button')).find((b) => b.getAttribute('aria-label') === 'Open menu') ?? null;
        const bell = Array.from(n.querySelectorAll('button')).find((b) => /^Notifications/.test(b.getAttribute('aria-label') ?? '')) ?? null;
        return [r(link), r(menuButton), r(bell), r(n)];
      }, homeName(company));
      expect(l.x, `${name}: after the menu button, where the mark was`).toBeGreaterThanOrEqual(m.x + m.width - 1);
      expect(l.x + l.width, `${name}: before the bar's buttons`).toBeLessThanOrEqual(actions.x + 1);
      expect(l.y >= bb.y - 0.5 && l.y + l.height <= bb.y + bb.height + 0.5, `${name}: inside the bar`).toBe(true);
      await noNaleko(sec, name);
    }
  });

  test('AC-12 Header colour: the whole top bar takes the company colour with the header text colour; with the colour that fails, buttons keep the standard colour', async ({ page }) => {
    for (const name of ['frame-sky', 'frame-amber']) {
      const sec = fixture(page, name);
      const bar = banner(sec);
      await expect(bar).toBeVisible();
      const header = await resolved(bar, '--_company-header');
      const text = await resolved(bar, '--_company-header-text', 'color');
      const surface = await resolved(bar, '--elevation-surface');
      expect(rgb(header)[3], `${name}: the fixture sets --_company-header`).toBeGreaterThan(0);
      expect(header, `${name}: the stand-in is not the plain surface`).not.toBe(surface);
      expect(await style(bar, 'background-color'), `${name}: the top bar's background`).toBe(header);
      expect(await style(bar, 'color'), `${name}: the top bar's text`).toBe(text);
      for (const b of [bar.getByRole('button', { name: /^Notifications/ }), ...(isPhone() ? [bar.getByRole('button', { name: 'Open menu', exact: true })] : [])]) {
        expect(await style(b, 'color'), `${name}: subtle icon button colour`).toBe(text);
      }
    }
    const amber = fixture(page, 'frame-amber');
    const primary = amber.getByRole('button', { name: 'Add employee', exact: true });
    await expect(primary).toBeVisible();
    const standard = await page.evaluate(() => {
      const probe = document.createElement('div');
      probe.setAttribute('data-theme', 'light');
      probe.style.backgroundColor = 'var(--color-background-brand-bold)';
      document.body.appendChild(probe);
      const v = getComputedStyle(probe).backgroundColor;
      probe.remove();
      return v;
    });
    expect(await style(primary, 'background-color'), 'a primary button in the amber frame keeps the standard colour').toBe(standard);
    expect(await style(primary, 'background-color')).not.toBe(await resolved(banner(amber), '--_company-header'));
  });
});

// ================================================================================================ default frame unchanged (AC-13), live

async function enter(page: Page, signIn: SignInPage, hr: Login): Promise<void> {
  await signIn.open();
  await signIn.signInAs(hr);
  await expect(page).toHaveURL(/\/hr$/);
  await expect(page.locator('main h1').first()).toBeVisible();
}

// Child lock nh-387.2 (NH-388, MT-02): the live signed-in frames now pass brand="company" (NH-388 step A), so AC-13 checks the other
// half of "default unchanged": company mode on a live page never brings the company colour unless the frame asks for it
// (companyColour, D-388.19; MT-06 sets it), and the Naleko mark is gone from the live frame. The frame's words are nh-388's tests.
test('AC-13 Default unchanged: the live signed-in frame is in company mode (NH-388) but without the company colour on the bar, and with no Naleko mark', async ({ page, signIn, hr }) => {
  noBackendOnly();
  await enter(page, signIn, hr);
  if (isPhone()) {
    await expect(page.getByRole('banner').locator('.pp-company-logo'), 'the company logo box in the bar').toHaveCount(1);
    await expect(page.getByRole('banner').locator('.pp-logo__mark'), 'no Naleko mark in the bar').toHaveCount(0);
  } else {
    const nav = page.getByRole('navigation', { name: 'Main' });
    await expect(nav.locator('.pp-company-logo').first(), 'the company logo box in the side menu').toBeVisible();
    await expect(nav.locator('.pp-logo__mark'), 'no Naleko mark in the side menu').toHaveCount(0);
  }
  await expect(page.locator('.pp-top-navigation--company'), 'no company colour on a live bar').toHaveCount(0);
});

// ================================================================================================ the colour part (AC-14)

test('AC-14 Colour part: no "Naleko People" in any state; the reset reads "Use the standard colour"; not set reads "Standard colour"; the header-only result reads W-3', async ({ page }) => {
  noBackendOnly();
  await openGallery(page);
  const part = fixture(page, 'colour-part');
  await expect(part).toBeVisible();
  const field = part.getByRole('textbox', { name: 'Accent colour', exact: true });
  const check = async (state: string): Promise<string> => {
    const t = await seen(part);
    expect(t, `${state}: no "Naleko People"`).not.toMatch(/Naleko People/i);
    expect(t, `${state}: no "violet"`).not.toMatch(/violet/i);
    const labels = await part.evaluate((n) => Array.from(n.querySelectorAll('[aria-label], [title]')).map((e) => `${e.getAttribute('aria-label') ?? ''} ${e.getAttribute('title') ?? ''}`).join(' '));
    expect(labels, `${state}: no "Naleko People" in names`).not.toMatch(/Naleko People/i);
    await expect(part.getByRole('button', { name: RESET, exact: true }), `${state}: the reset button`).toBeVisible();
    return t;
  };
  await field.fill('');
  expect(await check('not set'), 'help text when not set').toContain(HELP_NOT_SET);
  await field.fill('00668D');
  expect(await check('passes'), 'the dark theme note (W-4)').toContain(DARK_NOTE);
  await field.fill('F8B769');
  expect(await check('header only'), 'the header-only result (W-3)').toContain(HEADER_ONLY);
  await field.fill('2BB3A3');
  const mint = await check('close to mint');
  expect(mint).toContain(HEADER_ONLY);
  await field.fill('AD093E');
  const red = await check('close to red');
  expect(red, 'the red reason (W-4)').toContain(RED_REASON);
});

// ================================================================================================ panel title (AC-15), live

test('AC-15 The panel opened from the top bar\'s "Ask Batsi" button is a dialog named "Ask Batsi" with the heading "Ask Batsi"; the full page keeps the chat\'s own name', async ({ page, signIn, hr }) => {
  noBackendOnly();
  await enter(page, signIn, hr);
  await page.getByRole('banner').getByRole('button', { name: /^Ask Batsi/ }).click();
  const panel = page.getByRole('dialog', { name: PANEL_TITLE, exact: true });
  await expect(panel).toBeVisible();
  await expect(panel.getByRole('heading', { name: PANEL_TITLE, exact: true })).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Batsi', exact: true }), 'no panel named "Batsi"').toHaveCount(0);
  await expect(page.getByRole('dialog', { name: 'Naleko People', exact: true })).toHaveCount(0);
  await page.goto('/hr/ask-batsi');
  await expect(page.getByRole('heading', { level: 1, name: NEW_CHAT, exact: true }), 'the full page heading is the chat\'s own name').toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: PANEL_TITLE, exact: true })).toHaveCount(0);
});

// ================================================================================================ phone and access (AC-16, AC-17)

test('AC-16 At 390 wide every heading and button in the company frames and the paused examples is visible and not covered; no sideways scroll', async ({ page }) => {
  noBackendOnly();
  phoneOnly();
  await openGallery(page);
  const problems: string[] = [];
  for (const name of ['frame-sky', 'frame-amber', 'paused-hr', 'paused-employee']) {
    const sec = fixture(page, name);
    await expect(sec, name).toBeAttached();
    await sec.scrollIntoViewIfNeeded();
    // The screen is 390 wide. With phone emulation the browser widens its layout to the widest thing on the gallery page, so the limit is the
    // screen's width, not window.innerWidth, and the page is put back at its left edge before each reading.
    const limit = page.viewportSize()!.width;
    const found = await sec.evaluate((n, [nm, limit]) => {
      const out: string[] = [];
      const all = Array.from(n.querySelectorAll('h1, h2, h3, h4, h5, h6, [role="heading"], button, a[href], [role="button"]')) as HTMLElement[];
      let shown = 0;
      for (const e of all) {
        if (e.closest('[hidden], [aria-hidden="true"], [inert]')) continue;
        const cs = getComputedStyle(e);
        if (cs.display === 'none' || cs.visibility === 'hidden') continue;
        // An element inside a closed drawer (the side menu on a phone) is not on the screen by design.
        if (e.closest('#pp-side-navigation:not([data-open]), .pp-side-navigation:not([data-open]):not(.pp-side-navigation--inline)')) continue;
        if (e.getClientRects().length === 0) continue;
        // The skip link is drawn only when it has focus (app-shell.md).
        if (e.matches('a[href]') && /^Skip to main content$/.test((e.textContent ?? '').trim())) continue;
        e.scrollIntoView({ block: 'center', inline: 'nearest' });
        window.scrollTo(0, window.scrollY);
        const r = e.getBoundingClientRect();
        const label = `${nm}: ${e.tagName.toLowerCase()} "${(e.getAttribute('aria-label') ?? e.textContent ?? '').trim().slice(0, 40)}"`;
        if (r.width < 1 || r.height < 1) { out.push(`${label} has no size`); continue; }
        shown++;
        if (r.left < -0.5 || r.right > limit + 0.5) { out.push(`${label} is off the screen sideways`); continue; }
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        if (!hit || (hit !== e && !e.contains(hit) && !hit.contains(e))) out.push(`${label} is covered by ${hit?.tagName.toLowerCase()}.${(hit as HTMLElement | null)?.className ?? ''}`);
      }
      if (!shown) out.push(`${nm}: nothing to check`);
      // Nothing in the example is wider than the screen (a part that runs off the side is cut off or scrolls sideways).
      for (const e of [n as HTMLElement, ...(Array.from(n.querySelectorAll('*')) as HTMLElement[])]) {
        if (e.closest('#pp-side-navigation:not([data-open]), .pp-side-navigation:not([data-open]):not(.pp-side-navigation--inline)')) continue;
        if (e.matches('.pp-app-shell__skip') || e.closest('[hidden], [aria-hidden="true"]')) continue;
        const r = e.getBoundingClientRect();
        if (r.width > 0 && (r.right > limit + 0.5 || r.left < -0.5)) { out.push(`${nm}: ${e.tagName.toLowerCase()}.${e.className} runs off the screen sideways`); break; }
      }
      return out;
    }, [name, limit] as const);
    problems.push(...found);
  }
  expect(problems, 'every heading and button on the 390 screen, not covered, and nothing wider than the screen').toEqual([]);
});

test('AC-17 axe finds nothing serious or critical in the company frames (logo and no logo, both colours, light and dark); the header text has 4.5 to 1 on the header colour', async ({ page }) => {
  noBackendOnly();
  await openGallery(page);
  for (const name of ['frame-sky', 'frame-amber', 'frame-sky-dark', 'frame-amber-dark']) {
    const sec = fixture(page, name);
    await expect(sec, name).toBeAttached();
    const bar = banner(sec);
    await expect(bar, `${name}: top bar`).toBeVisible();
    const bg = await style(bar, 'background-color');
    const fg = await style(bar, 'color');
    expect(contrast(fg, bg), `${name}: header text ${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
    const r = await new AxeBuilder({ page }).include(`section[data-nh387="${name}"]`).withTags(AXE_TAGS).analyze();
    const bad = r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes.map((x) => x.target.join(' ')).join(', ')}`);
    expect(bad, `${name}: axe`).toEqual([]);
  }
  const dark = fixture(page, 'frame-sky-dark');
  expect(await dark.evaluate((n) => !!n.closest('[data-theme="dark"]') || n.querySelector('[data-theme="dark"]') !== null), 'the dark fixtures are in the dark theme').toBe(true);
});

// ================================================================================================ the sync (AC-19 to AC-21)

test.describe('Sync', () => {
  test.beforeEach(() => once());

  test('AC-19 sync.json names the design system ref of NH-387 (40 hex) and every synced file matches its hash', () => {
    const sync = JSON.parse(readFileSync(join(DS_DIR, 'sync.json'), 'utf8')) as { ref: string; files: Record<string, string> };
    expect(sync.ref).toMatch(/^[0-9a-f]{40}$/);
    expect([NEW_REF, '0a9a8d93dde7468b5842788fda593a61c9650584', '24f59ef499c3ae98e81873db04690d205e654ed7', '258019009d3a8cb287472a15a8a747f84689f9be', '523564439a0f8b6383616c4bd6b8f5cec9f07635', '5308a3d7e0fbcaaf1b37d6334d7bd61cc67770b7'], 'the ref of the NH-387 design system PR (cards/nh-387.md), or the later ones NH-484 (PR 83), NH-396 (PR 84), NH-507 (PR 85), NH-573 (PR 89) and NH-574 (PR 90) sync to').toContain(sync.ref);
    for (const [f, hash] of Object.entries(sync.files)) expect(createHash('sha256').update(readFileSync(join(DS_DIR, f))).digest('hex'), f).toBe(hash);
  });

  test('AC-20 No acceptance file still holds 08f4186 in full as its design system ref (every one of the 17 pins moved)', () => {
    const left: string[] = [];
    const walk = (d: string): void => {
      for (const n of readdirSync(d)) {
        const p = join(d, n);
        const rel = relative(ACCEPTANCE, p);
        if (rel === '.output' || rel.startsWith('cards') || rel.startsWith(join('support', 'nh-387')) || rel === 'nh-387.spec.ts') continue;
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(ts|json)$/.test(n) && readFileSync(p, 'utf8').includes(OLD_REF)) left.push(rel);
      }
    };
    walk(ACCEPTANCE);
    expect(left).toEqual([]);
  });

  test('AC-21 npm run verify:design passes', () => {
    let out = '';
    try {
      out = execFileSync('npm', ['run', 'verify:design'], { cwd: PEPLA_WEB, encoding: 'utf8', stdio: 'pipe', env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1' } });
    } catch (e) {
      const err = e as { stdout?: string; stderr?: string };
      throw new Error(`verify:design failed:\n${err.stdout ?? ''}\n${err.stderr ?? ''}`);
    }
    expect(out).not.toMatch(/violation|problem[s]? found/i);
  });
});
