import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { apiPerson } from './support/employees-fake';
import { ON_DEV } from './support/fixtures';
import { enter, quiet, type Who } from './support/rec-ui/harness';
import { FLAGS, P, W, control, expect, main, rows, seedDrafts, stat, test, type FlagsFake } from './support/rec-ui-05/flags-fake';
import { forgetSignIn } from './support/sign-in-again';

/**
 * REC-UI-05.1 · Recruitment first on Today (Jira NH-330, follows NH-231, amber). Lock acceptance-lock/rec-ui-05.1, a child lock of
 * rec-ui-05. Spec: onboarding-cards/specs/REC-UI-05.1.md rules R-1 to R-8, AC-1 to AC-10, with the spec check's fixes F-1 to F-6.
 *
 * AC-1 is the flipped rec-ui-05.spec.ts test "AC-2 The section sits above Today's own content, ..." (the only line of that file this
 * card moves). AC-2 to AC-10 are here. Where the spec is silent, cards/rec-ui-05.1.md says what these tests take.
 *
 * Every test runs at 1280 and 390 wide unless it says why not, on REC-UI-05's fakes and harness (page time 19 Nov 2026 10:00 in
 * Johannesburg). AC-10 runs on pepla-dev only and is judged after merge. Nothing here calls Bedrock or any paid AI.
 */

const REPO = join(__dirname, '..', '..', '..');
const read = (...p: string[]) => readFileSync(join(REPO, ...p), 'utf8');
const phone = () => test.info().project.name === 'phone-390';
const noBackendOnly = () => test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the fake API.');
const norm = (s: string) => s.replace(/[\s ]+/g, ' ').trim();
const exactly = (s: string) => new RegExp(`^\\s*${s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`);

// ---------------------------------------------------------------- the parts of Today
const heading = (page: Page, name: string): Locator => main(page).getByRole('heading', { name, exact: true });
const cardOf = (page: Page, name: string): Locator => main(page).locator('.pp-card').filter({ has: page.getByRole('heading', { name, exact: true }) }).first();
/** The "My actions today" card, the Pipeline card and Onboarding's New employees card. */
const actionsCard = (page: Page): Locator => cardOf(page, W.actions);
const pipelineCard = (page: Page): Locator => cardOf(page, W.pipeline);
const employeesCard = (page: Page): Locator => cardOf(page, 'New employees');
/** A stat row by one of its labels, matched exactly: Onboarding's holds "Invited", the Recruitment section's holds "Overdue". */
const statRowWith = (page: Page, label: string): Locator => main(page).locator('pp-stat-row').filter({ has: page.locator('.pp-stat__label', { hasText: exactly(label) }) }).first();
const onboardingStats = (page: Page): Locator => statRowWith(page, 'Invited');
const recruitmentStats = (page: Page): Locator => statRowWith(page, W.overdue);
const header = (page: Page): Locator => main(page).locator('pp-page-header').first();
const host = (page: Page): Locator => main(page).locator('app-recruitment-today');
const LOAD_FAILED = 'New employees could not be loaded.';

type Box = { x: number; y: number; width: number; height: number };
async function box(l: Locator, what: string): Promise<Box> {
  await expect(l, `${what} is on the page`).toBeVisible();
  const b = await l.boundingBox();
  expect(b, `${what} has a box`).not.toBeNull();
  return b!;
}
/** a sits wholly above b on the page (a's bottom at or above b's top). */
async function above(a: Locator, aName: string, b: Locator, bName: string): Promise<void> {
  const [x, y] = [await box(a, aName), await box(b, bName)];
  expect(x.y + x.height, `${aName} (bottom ${Math.round(x.y + x.height)}) sits above ${bName} (top ${Math.round(y.y)})`).toBeLessThanOrEqual(y.y + 1);
}

/** Three new employees, so New employees draws its search box, its table and its links (AC-3, AC-6). */
function threePeople(list: { people: unknown[] } | null): void {
  list!.people = [
    apiPerson({ first_name: 'Lebo', last_name: 'Mokoena', stage: 'INVITED' }),
    apiPerson({ first_name: 'Ruan', last_name: 'Botha', stage: 'DOCUMENTS' }),
    apiPerson({ first_name: 'Nomsa', last_name: 'Sithole', stage: 'IN_REVIEW' }),
  ];
}

type Fake = { signIn: Parameters<typeof enter>[1]; cognito: Parameters<typeof enter>[2]; modules: Parameters<typeof enter>[3]; hire: Parameters<typeof enter>[4] };
async function as(page: Page, f: Fake, who: Who = P.recruiter): Promise<void> {
  await enter(page, f.signIn, f.cognito, f.modules, f.hire, who);
}
/** Today for a Recruiter with flags and a loaded candidate list: the three Recruitment stats, the flag rows and Pipeline drawn. */
async function todayDrawn(page: Page): Promise<void> {
  await expect(page).toHaveURL(/\/hr$/);
  for (const label of [W.overdue, W.dueSoon, W.active]) await expect(stat(page, label), `the "${label}" stat`).toBeVisible();
  await expect(rows(page).first()).toBeVisible();
  await expect(pipelineCard(page)).toBeVisible();
  await expect(onboardingStats(page)).toBeVisible();
  await quiet(page);
}

/** Where Onboarding starts, measured from the bottom of the page header (so the greeting's name length does not count). */
async function onboardingPlace(page: Page): Promise<{ stats: number; end: number }> {
  await expect(onboardingStats(page)).toBeVisible();
  await quiet(page);
  return header(page).evaluate((h) => {
    const top = h.getBoundingClientRect().bottom;
    const stack = h.parentElement!.getBoundingClientRect();
    const row = [...document.querySelectorAll('main pp-stat-row')].find((r) => [...r.querySelectorAll('.pp-stat__label')].some((l) => (l.textContent ?? '').trim() === 'Invited'))!;
    return { stats: Math.round((row.getBoundingClientRect().top - top) * 10) / 10, end: Math.round((stack.bottom - top) * 10) / 10 };
  });
}

/** The DOM order of these parts inside main (compareDocumentPosition, not boxes). */
async function domOrder(page: Page, parts: Array<[string, Locator]>): Promise<void> {
  const handles = [];
  for (const [name, l] of parts) {
    await expect(l, `${name} is on the page`).toHaveCount(1);
    handles.push(await l.elementHandle());
  }
  const order = await page.evaluate((els) => els.map((_, i) => i).sort((a, b) => (els[a]!.compareDocumentPosition(els[b]!) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1)), handles);
  expect(order.map((i) => parts[i]![0]), 'the markup order').toEqual(parts.map(([n]) => n));
}
const AC2_PARTS = (page: Page): Array<[string, Locator]> => [
  ['h1', main(page).locator('h1')],
  ['the Recruitment "Overdue" stat', stat(page, W.overdue)],
  ['the "My actions today" heading', heading(page, W.actions)],
  ['the "Pipeline" heading', heading(page, W.pipeline)],
  ['the Onboarding "Invited" stat', stat(page, 'Invited')],
  ['the "New employees" heading', heading(page, 'New employees')],
];

// ================================================================ AC-2 Markup order (R-1)
test.describe('AC-2 Markup order', () => {
  test.beforeEach(noBackendOnly);

  test('AC-2 For a Recruiter with flags and a loaded list, main holds the h1, the Recruitment Overdue stat, My actions today, Pipeline, the Onboarding Invited stat and New employees, in that markup order', async ({ page, signIn, cognito, modules, hire }) => {
    await as(page, { signIn, cognito, modules, hire });
    await todayDrawn(page);
    await domOrder(page, AC2_PARTS(page));
  });

  test('AC-2 No CSS does the reordering: no style attribute on the section or its parents up to main, order 0, no grid placement, no reversed flow', async ({ page, signIn, cognito, modules, hire }) => {
    await as(page, { signIn, cognito, modules, hire });
    await todayDrawn(page);
    await expect(host(page)).toHaveCount(1);
    const got = await host(page).evaluate((h) => {
      const out: string[] = [];
      const name = (e: Element) => `${e.tagName.toLowerCase()}${e.className && typeof e.className === 'string' ? '.' + e.className.trim().split(/\s+/).join('.') : ''}`;
      for (let e: Element | null = h; e && e.tagName !== 'MAIN'; e = e.parentElement) {
        if (e.hasAttribute('style')) out.push(`${name(e)} has a style attribute "${e.getAttribute('style')}"`);
        const p = e.parentElement;
        if (p) {
          const ps = getComputedStyle(p);
          if (/reverse/.test(ps.flexDirection) && /flex/.test(ps.display)) out.push(`${name(p)} lays out in reverse (${ps.flexDirection})`);
          if (/reverse/.test(ps.flexWrap)) out.push(`${name(p)} wraps in reverse`);
        }
      }
      const row = [...document.querySelectorAll('main pp-stat-row')].find((r) => [...r.querySelectorAll('.pp-stat__label')].some((l) => (l.textContent ?? '').trim() === 'Invited'));
      const card = [...document.querySelectorAll('main .pp-card')].find((c) => [...c.querySelectorAll('h2')].some((x) => (x.textContent ?? '').trim() === 'New employees'));
      const parts: Array<[string, Element | undefined]> = [['the section', h], ['the Onboarding stat row', row], ['the New employees card', card]];
      for (const [n, el] of parts) {
        if (!el) { out.push(`${n} is missing`); continue; }
        // Measured on the part itself and on the box that is the item of the page's stack (its parent may be the item).
        for (let e: Element | null = el; e && e.tagName !== 'MAIN'; e = e.parentElement) {
          const s = getComputedStyle(e);
          if (s.order !== '0') out.push(`${n}: ${name(e)} has order ${s.order}`);
          if (s.gridRowStart !== 'auto' || s.gridRowEnd !== 'auto' || s.gridArea.split('/').some((x) => x.trim() !== 'auto')) out.push(`${n}: ${name(e)} is placed on the grid (${s.gridArea})`);
        }
      }
      return out;
    });
    expect(got).toEqual([]);
  });
});

// ================================================================ AC-3 Keyboard order (R-1.1)
test.describe('AC-3 Keyboard order', () => {
  test.beforeEach(noBackendOnly);

  test('AC-3 From the top of main, Tab reaches the first "Open candidate" (or "View all") before New employees\' "Search by name or email" box', async ({ page, signIn, cognito, modules, hire, list }) => {
    threePeople(list);
    await as(page, { signIn, cognito, modules, hire });
    await todayDrawn(page);
    const search = employeesCard(page).getByRole('searchbox', { name: 'Search by name or email' }).or(employeesCard(page).getByLabel('Search by name or email', { exact: true })).first();
    await expect(search, 'New employees draws its search box').toBeVisible();
    // The top of main: the page header's own control, the first focusable thing in main.
    await main(page).getByRole('link', { name: 'Add new employee', exact: true }).focus();
    const seen: string[] = [];
    let first: 'section' | 'search' | null = null;
    for (let i = 0; i < 80 && !first; i++) {
      await page.keyboard.press('Tab');
      const now = await page.evaluate(() => {
        const a = document.activeElement as HTMLElement | null;
        if (!a || !a.closest('main')) return { words: '', where: 'outside' };
        const words = (a.getAttribute('aria-label') ?? a.textContent ?? '').replace(/\s+/g, ' ').trim();
        const isSearch = a.matches('input') && (a.closest('pp-search') !== null || /Search by name or email/.test(a.getAttribute('aria-label') ?? '') || [...(a as HTMLInputElement).labels ?? []].some((l) => /Search by name or email/.test(l.textContent ?? '')));
        return { words, where: isSearch ? 'search' : a.closest('app-recruitment-today') ? 'section' : 'other' };
      });
      seen.push(`${now.where}:${now.words.slice(0, 30)}`);
      if (now.where === 'search') first = 'search';
      else if (now.where === 'section' && (now.words === W.openCandidate || /^View all \d+$/.test(now.words))) first = 'section';
    }
    expect(first, `Tab reached first: ${seen.join(' | ')}`).toBe('section');
  });
});

// ================================================================ AC-4 Partial states (R-3)
test.describe('AC-4 Partial states', () => {
  test.beforeEach(noBackendOnly);

  test('AC-4 (a) The candidate list fails: no Recruitment stats and no Pipeline; My actions today sits above the Onboarding stats', async ({ page, signIn, cognito, modules, hire }) => {
    hire!.refuse({ method: 'GET', path: /\/v1\/candidates$/, status: 500, once: false });
    await as(page, { signIn, cognito, modules, hire });
    await expect(rows(page)).toHaveCount(5);
    await expect(onboardingStats(page)).toBeVisible();
    await quiet(page);
    for (const label of [W.overdue, W.dueSoon, W.active]) await expect(stat(page, label), `no "${label}" stat`).toHaveCount(0);
    await expect(heading(page, W.pipeline)).toHaveCount(0);
    await above(actionsCard(page), 'My actions today', onboardingStats(page), 'the Onboarding stats');
    await above(header(page), 'the page header', actionsCard(page), 'My actions today');
  });

  test('AC-4 (b) No flags and no drafts: no My actions today; the Recruitment stats and Pipeline sit above the Onboarding stats', async ({ page, signIn, cognito, modules, hire, flags }) => {
    flags!.tiles = [];
    flags!.drafts = [];
    await as(page, { signIn, cognito, modules, hire });
    await expect(pipelineCard(page)).toBeVisible();
    await expect(onboardingStats(page)).toBeVisible();
    await quiet(page);
    await expect(heading(page, W.actions)).toHaveCount(0);
    await above(header(page), 'the page header', recruitmentStats(page), 'the Recruitment stats');
    await above(recruitmentStats(page), 'the Recruitment stats', onboardingStats(page), 'the Onboarding stats');
    await above(pipelineCard(page), 'Pipeline', onboardingStats(page), 'the Onboarding stats');
  });

  /** HR without the Recruitment tick, same company, same viewport: where Onboarding starts and where the page ends. */
  async function noTickPlace(page: Page, f: Fake): Promise<{ stats: number; end: number }> {
    await as(page, f, P.hrNoTick);
    const place = await onboardingPlace(page);
    await forgetSignIn(page);
    return place;
  }
  async function samePlace(page: Page, want: { stats: number; end: number }, when: string): Promise<void> {
    await expect(heading(page, W.actions), `${when}: no My actions today`).toHaveCount(0);
    await expect(stat(page, W.overdue), `${when}: no Recruitment stats`).toHaveCount(0);
    const got = await onboardingPlace(page);
    expect(Math.abs(got.stats - want.stats), `${when}: the Onboarding stats start ${got.stats} px under the header, for HR without the tick ${want.stats} px`).toBeLessThanOrEqual(1);
    expect(Math.abs(got.end - want.end), `${when}: Today ends ${got.end} px under the header, for HR without the tick ${want.end} px (the section takes no space)`).toBeLessThanOrEqual(1);
  }

  const NOTHING: Array<[string, (f: FlagsFake) => void]> = [
    ['flags fail, drafts are empty and the candidate list fails', (f) => { f.refuse({ method: 'GET', path: /\/v1\/intelligence\/tiles$/, status: 500, once: false }); f.drafts = []; }],
    ['flags fail, drafts fail and the candidate list fails', (f) => {
      f.refuse({ method: 'GET', path: /\/v1\/intelligence\/tiles$/, status: 500, once: false });
      f.refuse({ method: 'GET', path: /\/v1\/drafts$/, status: 500, once: false });
    }],
  ];
  for (const [label, set] of NOTHING) {
    test(`AC-4 (c) Nothing to show (${label}): the section takes no space; Onboarding starts and ends where it does for HR without the tick, within 1 px`, async ({ page, signIn, cognito, modules, hire, flags }) => {
      const f = { signIn, cognito, modules, hire };
      const want = await noTickPlace(page, f);
      set(flags!);
      hire!.refuse({ method: 'GET', path: /\/v1\/candidates$/, status: 500, once: false });
      await as(page, f);
      await quiet(page);
      expect(flags!.tileReads.length, 'the section did ask for its flags').toBeGreaterThan(0);
      await samePlace(page, want, label);
    });
  }

  test('AC-4 (c) While every Recruitment answer is held: the section takes no space; Onboarding starts and ends where it does for HR without the tick, within 1 px', async ({ page, signIn, cognito, modules, hire, flags }) => {
    const f = { signIn, cognito, modules, hire };
    const want = await noTickPlace(page, f);
    flags!.refuse({ method: 'GET', path: /\/v1\/intelligence\/tiles$/, hold: true, once: false });
    flags!.refuse({ method: 'GET', path: /\/v1\/drafts$/, hold: true, once: false });
    hire!.refuse({ method: 'GET', path: /\/v1\/candidates$/, hold: true, once: false });
    await as(page, f);
    await expect(onboardingStats(page)).toBeVisible();
    await expect.poll(() => flags!.tileReads.length, 'the flags are asked for and held').toBeGreaterThan(0);
    await expect.poll(() => hire!.to('GET', /\/v1\/candidates$/).length, 'the candidate list is asked for and held').toBeGreaterThan(0);
    await samePlace(page, want, 'while held');
    flags!.release();
    hire!.release();
  });

  test('AC-4 (d) Onboarding fails: "New employees could not be loaded." and Try again sit below the Recruitment section, and Try again loads New employees', async ({ page, signIn, cognito, modules, hire, list }) => {
    list!.mode = 'error';
    await as(page, { signIn, cognito, modules, hire });
    const failed = main(page).locator('pp-section-message').filter({ hasText: LOAD_FAILED }).first();
    await expect(failed).toBeVisible();
    await expect(rows(page).first()).toBeVisible();
    await expect(pipelineCard(page)).toBeVisible();
    await quiet(page);
    await above(actionsCard(page), 'My actions today', failed, 'the danger message');
    await above(pipelineCard(page), 'Pipeline', failed, 'the danger message');
    list!.mode = 'ok';
    threePeople(list);
    await failed.getByRole('button', { name: 'Try again', exact: true }).click();
    await expect(main(page).getByText(LOAD_FAILED, { exact: true })).toHaveCount(0);
    await expect(employeesCard(page).getByText('Lebo Mokoena', { exact: true })).toBeVisible();
    await above(actionsCard(page), 'My actions today', onboardingStats(page), 'the Onboarding stats');
  });
});

// ================================================================ AC-5 First screen (R-6, F-1)
test.describe('AC-5 First screen', () => {
  test.beforeEach(noBackendOnly);
  test.beforeEach(() => test.skip(phone(), 'Desktop only: no first-screen promise at 390 wide (D-RUI-05.1.2).'));

  test('AC-5 At 1280 x 800, after the stats and rows draw, with no scrolling: the "My actions today" heading and the first flag row\'s title and Open candidate are wholly on the first screen', async ({ page, signIn, cognito, modules, hire }) => {
    expect(page.viewportSize(), 'the acceptance desktop size').toEqual({ width: 1280, height: 800 });
    await as(page, { signIn, cognito, modules, hire });
    await todayDrawn(page);
    const first = rows(page).first();
    await expect(first.locator('.pp-proposal__title')).toHaveText(exactly(FLAGS[0]!.title));
    const parts: Array<[string, Locator]> = [
      ['the "My actions today" heading', heading(page, W.actions)],
      ['the first flag row\'s title', first.locator('.pp-proposal__title')],
      ['the first flag row\'s Open candidate', control(first, W.openCandidate)],
    ];
    const problems: string[] = [];
    expect(await page.evaluate(() => window.scrollY), 'the page is not scrolled').toBe(0);
    for (const [name, l] of parts) {
      await expect(l).toHaveCount(1);
      const r = await l.evaluate((e) => {
        const b = e.getBoundingClientRect();
        const bar = document.querySelector('pp-top-navigation')?.getBoundingClientRect();
        return { top: b.top, bottom: b.bottom, left: b.left, right: b.right, w: innerWidth, h: innerHeight, bar: bar ? bar.bottom : 0, scrollY };
      });
      if (r.scrollY !== 0) problems.push(`the page scrolled to ${r.scrollY}`);
      if (r.top < Math.max(0, r.bar) - 1) problems.push(`${name} starts at ${Math.round(r.top)}, under the top bar (ends ${Math.round(r.bar)})`);
      if (r.bottom > r.h + 0.5) problems.push(`${name} ends at ${Math.round(r.bottom)}, below the first screen (${r.h})`);
      if (r.left < -0.5 || r.right > r.w + 0.5) problems.push(`${name} is cut off sideways`);
    }
    expect(problems).toEqual([]);
  });
});

// ================================================================ AC-6 Phone (R-5)
test.describe('AC-6 Phone', () => {
  test.beforeEach(noBackendOnly);
  test.beforeEach(() => test.skip(!phone(), 'Phone only: the criterion is the 390 wide screen.'));

  /** Copied from rec-ui-04.spec.ts:1086 (AC-12), as F-6 says: no shared helper exists. */
  async function everythingReachable(page: Page, where: string, scope = 'main'): Promise<void> {
    const problems = await page.evaluate(async (root) => {
      const out: string[] = [];
      const width = document.documentElement.clientWidth;
      const bar = root === 'main' ? document.querySelector('pp-top-navigation')?.getBoundingClientRect() : undefined;
      const sel = ['h1', 'h2', '[role="heading"]', 'button', 'a[href]', 'input', 'textarea', 'select', 'summary', 'th', 'td', 'label'].map((s) => `${root} ${s}`).join(',');
      const targets = [...document.querySelectorAll<HTMLElement>(sel)].filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden' && !el.closest('[inert],[hidden],[aria-hidden="true"]') && !el.closest('.pp-visually-hidden') && !(el.tagName === 'INPUT' && (el as HTMLInputElement).type === 'radio');
      });
      for (const el of targets) {
        el.scrollIntoView({ block: 'center', inline: 'nearest' });
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        const r = el.getBoundingClientRect();
        const label = `${el.tagName.toLowerCase()} "${(el.getAttribute('aria-label') ?? el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 40)}"`;
        if (r.left < -1 || r.right > width + 1) out.push(`${label} is cut off sideways (${Math.round(r.left)} to ${Math.round(r.right)})`);
        if (bar && r.top < bar.bottom - 1 && r.bottom > 0) out.push(`${label} is under the top bar`);
        if (['TD', 'TH', 'LABEL'].includes(el.tagName)) continue;
        const x = Math.min(Math.max(r.left + r.width / 2, 1), width - 1), y = Math.min(Math.max(r.top + r.height / 2, 1), innerHeight - 1);
        const hit = document.elementFromPoint(x, y);
        if (hit && !el.contains(hit) && !hit.contains(el) && !(['INPUT', 'TEXTAREA'].includes(el.tagName) && hit.closest('label,.pp-field,.pp-text-field')?.contains(el))) out.push(`${label} is covered by ${hit.tagName.toLowerCase()}.${String(hit.className).slice(0, 40)}`);
      }
      window.scrollTo(0, 0);
      if (document.documentElement.scrollWidth > width + 1) out.push(`the page scrolls sideways (${document.documentElement.scrollWidth} wide)`);
      return out;
    }, scope);
    expect(problems, where).toEqual([]);
  }

  test('AC-6 At 390: the order of AC-2 in the markup and on screen; every heading and button of the section and of Onboarding is reachable, not under the top bar; no sideways scroll', async ({ page, signIn, cognito, modules, hire, list }) => {
    threePeople(list);
    await as(page, { signIn, cognito, modules, hire });
    await todayDrawn(page);
    await expect(employeesCard(page).getByText('Lebo Mokoena', { exact: true })).toBeVisible();
    await domOrder(page, AC2_PARTS(page));
    await above(header(page), 'the page header', recruitmentStats(page), 'the Recruitment stats');
    await above(recruitmentStats(page), 'the Recruitment stats', actionsCard(page), 'My actions today');
    await above(actionsCard(page), 'My actions today', pipelineCard(page), 'Pipeline');
    await above(pipelineCard(page), 'Pipeline', onboardingStats(page), 'the Onboarding stats');
    await above(onboardingStats(page), 'the Onboarding stats', employeesCard(page), 'New employees');
    await everythingReachable(page, 'Today with the section first');
    // Every heading and button of the section and of Onboarding was in that check.
    const counted = await main(page).locator('app-recruitment-today').locator('h2, button, a[href]').count();
    expect(counted, 'the section draws headings and controls').toBeGreaterThan(5);
  });
});

// ================================================================ AC-7 Nobody else moves (R-2)
test.describe('AC-7 Nobody else moves', () => {
  test('AC-7 The stored baselines REC-UI-05 AC-1 and mod-02 compare Today against are unchanged; this card adds none and edits none', async () => {
    test.skip(ON_DEV, 'A text check of the repository: the no-backend run.');
    const sha = (...p: string[]) => createHash('sha256').update(readFileSync(join(__dirname, ...p))).digest('hex');
    expect(sha('support', 'rec-ui-05', 'today-baseline.json'), 'REC-UI-05 AC-1\'s Today baselines (one height moved by acceptance-lock/rec-ui-05.8, NH-485)').toBe('01ca84bed3bdfacdf6ae7b4e12f137303b7e869b6bee2695254d01dcdf821583');
    expect(sha('support', 'mod-02', 'baseline.ts'), 'mod-02\'s Today baseline (develop 8eec199)').toBe('1cb727dfe7335145c3f69a3c4d6437b053ec5d947e901f1078ffcc2b054e4fc5');
  });
});

// ================================================================ AC-8 Text checks (R-4)
test.describe('AC-8 Text checks', () => {
  test('AC-8 hr-home.page.ts: none of the refused words, comment included; "overdue" stays; no "below"; the section\'s tag comes before Onboarding', async () => {
    test.skip(ON_DEV, 'A text check of the repository: the no-backend run.');
    const home = read('pepla-web', 'src', 'app', 'features', 'hr', 'hr-home.page.ts');
    const refused = ['SLA', 'breached', 'at risk', 'Overdue by', 'Due in', 'Due today', 'Batsi noticed', 'My actions today', 'Active pipeline', 'Pipeline by stage', '/v1/intelligence', '/v1/drafts', '/v1/candidates'];
    for (const w of refused) expect(home, `hr-home.page.ts holds "${w}"`).not.toContain(w);
    expect(home, 'onb-10 AC-9: "overdue" stays').toContain('overdue');
    expect(home, 'the comment no longer says the section is below').not.toMatch(/below/i);
    const tag = home.indexOf('<app-recruitment-today');
    expect(home.split('<app-recruitment-today').length - 1, 'the section is placed once').toBe(1);
    for (const [name, at] of [['the failure message', home.indexOf('New employees could not be loaded.')], ['the first pp-stat-row', home.indexOf('<pp-stat-row')], ['New employees', home.indexOf('heading="New employees"')]] as Array<[string, number]>) {
      expect(at, `${name} is in the file`).toBeGreaterThan(0);
      expect(tag, `<app-recruitment-today /> comes before ${name}`).toBeLessThan(at);
    }
    expect(tag, '<app-recruitment-today /> comes after the page header').toBeGreaterThan(home.indexOf('</pp-page-header>'));
  });
});

// ================================================================ AC-9 Company walk (R-7)
test.describe('AC-9 Company walk', () => {
  test.beforeEach(noBackendOnly);

  test('AC-9 A\'s Recruiter signs out in the same tab; B\'s HR (Recruitment off) signs in, no goto, no reload: at no moment any part of the section or of A\'s flags; then B\'s Today equals B\'s AC-1 baseline', async ({ page, signIn, cognito, modules, hire, flags, list }) => {
    await as(page, { signIn, cognito, modules, hire });
    await todayDrawn(page);
    await page.getByRole('button', { name: /^Your account/ }).click();
    await page.getByRole('menuitem', { name: 'Sign out', exact: true }).click();
    await expect(page).toHaveURL(/\/sign-in/);
    const who = P.recruiterB;
    expect(modules!.answers.B, 'company B has Recruitment off').not.toContain('recruitment');
    if (cognito!.subOf(who.email) === undefined) cognito!.addAccount(who);
    modules!.assign(who.email, who.company);
    hire!.assign(who);
    flags!.assign(who);
    list!.mode = 'hold';
    const aWords = [...new Set([...FLAGS.map((f) => f.name), ...FLAGS.map((f) => f.title), ...seedDrafts().filter((d) => d.company === 'A').map((d) => d.candidateName)])];
    const refused = [W.actions, W.pipeline, W.overdue, W.noticed, W.active, W.openCandidate];
    // Lock check round 1, Fix 1: "at any moment". From the sign-in page on (same page, no reload), every change to the page is looked at,
    // so a flash between two looks is caught too. Words are matched as the looks match them (case-sensitive).
    await page.evaluate(({ words, names }) => {
      const seen: string[] = [];
      (window as unknown as { __rec0551Seen: string[] }).__rec0551Seen = seen;
      const check = () => {
        const m = document.querySelector('main') as HTMLElement | null;
        const text = m ? m.innerText : '';
        for (const w of words) if (text.includes(w) && !seen.includes(`main says "${w}"`)) seen.push(`main says "${w}"`);
        const html = document.documentElement.outerHTML;
        for (const n of names) if (html.includes(n) && !seen.includes(`A's "${n}"`)) seen.push(`A's "${n}"`);
        const parts = document.querySelectorAll('app-recruitment-today h2, app-recruitment-today .pp-stat, app-recruitment-today .pp-proposal').length;
        if (parts && !seen.includes('a part of the section')) seen.push('a part of the section');
      };
      check();
      new MutationObserver(check).observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true });
    }, { words: refused, names: aWords });
    await signIn.signInAs(who);
    await expect(page).toHaveURL(who.lands!);

    const look = async (when: string) => {
      const text = await main(page).innerText();
      for (const w of refused) expect(text, `${when}: "${w}" on B's Today`).not.toContain(w);
      const html = await page.content();
      for (const w of aWords) expect(html, `${when}: A's "${w}"`).not.toContain(w);
      expect(await host(page).locator('h2, .pp-stat, .pp-proposal').count(), `${when}: no part of the section`).toBe(0);
    };
    for (let i = 0; i < 12; i++) { await look(`while B's employees are held (${i})`); await page.waitForTimeout(100); }
    list!.release();
    await expect(onboardingStats(page)).toBeVisible();
    await quiet(page);
    await look('after B\'s employees answer');
    const store = JSON.parse(readFileSync(join(__dirname, 'support', 'rec-ui-05', 'today-baseline.json'), 'utf8')) as Record<string, { text: string; path: string }>;
    const want = store[`${test.info().project.name} ${who.email}`];
    expect(want, 'B\'s AC-1 baseline is stored').toBeTruthy();
    expect(new URL(page.url()).pathname).toBe(want!.path);
    expect(norm(await main(page).innerText()), 'B\'s Today: header, then Onboarding, as AC-1\'s baseline').toBe(want!.text);
    expect(flags!.requests.filter((c) => c.email === who.email || c.company === 'B'), 'no request of the section as B').toEqual([]);
    expect(await page.evaluate(() => (window as unknown as { __rec0551Seen?: string[] }).__rec0551Seen), 'at no moment, from sign-out to B\'s Today drawn').toEqual([]);
  });
});

// ================================================================ AC-10 pepla-dev (judged after merge)
test.describe('AC-10 pepla-dev', () => {
  test('AC-10 @pepla-dev The dev Recruiter\'s Today draws My actions today above New employees, and at desktop its heading and first flag row are on the first screen; B\'s login sees none of A\'s seeded names', async ({ page, signIn, hr }, testInfo) => {
    test.skip(!ON_DEV, 'pepla-dev only: the no-backend run covers this in AC-1 to AC-9.');
    test.setTimeout(4 * 60_000);
    const desk = testInfo.project.name === 'desktop-1280';
    const ids = JSON.parse(readFileSync(join(__dirname, 'support', 'rec-ui-05', 'dev-ids.json'), 'utf8')) as Record<string, string>;
    const env = (k: string) => process.env[k] ?? '';
    const b = { email: env('E2E_HR_B_EMAIL'), password: env('E2E_HR_B_PASSWORD') };
    expect(b.email && b.password, 'company B\'s HR test login is set').toBeTruthy();

    await signIn.open();
    await signIn.signInAs(hr);
    await expect(page).toHaveURL('/hr');
    await expect(rows(page).first(), 'the seeded flags draw').toBeVisible({ timeout: 30_000 });
    for (const label of [W.overdue, W.dueSoon, W.active]) await expect(stat(page, label), `the "${label}" stat`).toBeVisible({ timeout: 30_000 });
    await expect(heading(page, 'New employees')).toBeVisible({ timeout: 30_000 });
    await quiet(page);
    await above(heading(page, W.actions), 'the "My actions today" heading', heading(page, 'New employees'), 'the "New employees" heading');
    if (desk) {
      const first = rows(page).first();
      const problems: string[] = [];
      for (const [name, l] of [['the heading', heading(page, W.actions)], ['the first row\'s title', first.locator('.pp-proposal__title')], ['the first row\'s Open candidate', control(first, W.openCandidate)]] as Array<[string, Locator]>) {
        const r = await l.evaluate((e) => { const x = e.getBoundingClientRect(); return { top: x.top, bottom: x.bottom, h: innerHeight, scrollY }; });
        if (r.scrollY !== 0) problems.push(`the page scrolled to ${r.scrollY}`);
        if (r.top < 0 || r.bottom > r.h + 0.5) problems.push(`${name} is at ${Math.round(r.top)} to ${Math.round(r.bottom)}, outside the first screen (${r.h})`);
      }
      expect(problems).toEqual([]);
    }

    await forgetSignIn(page);
    await signIn.open();
    await signIn.signInAs(b);
    await expect(page).toHaveURL('/hr');
    await quiet(page);
    const html = await page.content();
    for (const n of ['Rec09 Seed-overdue', `${ids['draftFirstName']} ${ids['draftLastNameDesktop']}`, `${ids['draftFirstName']} ${ids['draftLastNamePhone']}`]) expect(html, `B sees "${n}"`).not.toContain(n);
  });
});
