import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { Browser, Locator, Page } from '@playwright/test';
import { ON_DEV } from './support/fixtures';
import { quiet } from './support/rec-ui/harness';
import { CAND as MCAND, MGR, enterAs, expect, isPhone, seedWorld, test as mgrTest, type ManagerFake, type Task } from './support/nh-301-b/world';
import { CAND as OCAND, as, openRecord, test as recTest, type Fx } from './support/nh-354/world';

/**
 * NH-361 · Phone tab strip: up to four tabs share the row on a phone (Jira NH-361, amber, design system change plus an app sync).
 * Lock acceptance-lock/nh-361: one commit with this file, cards/nh-361.md and the move of the 17 design system pins from e36a2f5 to
 * 87d660e (design system PR 77), as NH-359 did. Spec: onboarding-cards/specs/NH-361.md (round 2 PASS): AC-1 to AC-9, D-361.1 to .7.
 * Where the spec is silent, cards/nh-361.md says what these tests take (T-361.1 up).
 *
 * Measures only what a person sees: boxes, text ranges and computed styles. No ref, hash, file text, tab height (other than the 44 px
 * floor and "the same before and after the counts") or role list is pinned here (standing line 14, spec check F-2).
 * Every screen test runs at 1280 and 390 wide unless it says why not; the phone tests also run at 360. AC-7 runs once, in the
 * desktop run, in its own windows. No dev test (item 9). No backend: the NH-301 step B manager world and the NH-354 recruiter world.
 * Nothing here calls Bedrock or any paid AI.
 *
 * Planned green before the build (guards against a fix that breaks something else): AC-3, AC-6, AC-8 and AC-9.
 */

const main = (page: Page): Locator => page.locator('main');
const strip = (page: Page): Locator => main(page).locator('.pp-tabs__list').first();
const noBackendOnly = (): void => mgrTest.skip(ON_DEV, 'Runs in the no-backend run only: it needs the fake API.');
const phoneOnly = (): void => mgrTest.skip(!isPhone(), 'A phone criterion: runs in the 390 wide run (and sets 360 itself).');
const desktopOnly = (): void => mgrTest.skip(isPhone(), 'A desktop criterion: runs in the 1280 wide run only.');
const PHONE_WIDTHS = [390, 360] as const;
const EPS = 0.5;

type Box = { l: number; r: number; t: number; b: number };
type Word = { word: string; rects: Box[] };
type TabRead = { label: string; selected: boolean; box: Box; words: Word[]; count: Box | null; style: string | null };
type StripRead = { scrollWidth: number; clientWidth: number; box: Box; mask: string; style: string | null; page: number; tabs: TabRead[] };

/** Reads the tab list: its scroll, its box, its fade, and for each tab its box, each label word's line boxes and the count's box. */
async function readStrip(list: Locator): Promise<StripRead> {
  return list.evaluate((el) => {
    const box = (r: DOMRect) => ({ l: r.left, r: r.right, t: r.top, b: r.bottom });
    const cs = getComputedStyle(el);
    const tabs = [...el.querySelectorAll(':scope > [role="tab"]')].map((t) => {
      const words: Array<{ word: string; rects: Array<{ l: number; r: number; t: number; b: number }> }> = [];
      for (const node of t.childNodes) {
        if (node.nodeType !== Node.TEXT_NODE) continue;
        const text = node.textContent ?? '';
        const re = /\S+/g;
        let m: RegExpExecArray | null;
        while ((m = re.exec(text))) {
          const range = document.createRange();
          range.setStart(node, m.index);
          range.setEnd(node, m.index + m[0].length);
          words.push({ word: m[0], rects: [...range.getClientRects()].filter((r) => r.width > 0).map(box) });
        }
      }
      const c = t.querySelector('.pp-tabs__count');
      return {
        label: words.map((w) => w.word).join(' '),
        selected: t.getAttribute('aria-selected') === 'true',
        box: box(t.getBoundingClientRect()),
        words,
        count: c ? box(c.getBoundingClientRect()) : null,
        style: t.getAttribute('style'),
      };
    });
    return {
      scrollWidth: el.scrollWidth, clientWidth: el.clientWidth, box: box(el.getBoundingClientRect()),
      mask: cs.getPropertyValue('mask-image') || cs.getPropertyValue('-webkit-mask-image'),
      style: el.getAttribute('style'), page: document.documentElement.clientWidth, tabs,
    };
  });
}

const inside = (a: Box, b: Box): boolean => a.l >= b.l - EPS && a.r <= b.r + EPS && a.t >= b.t - EPS && a.b <= b.b + EPS;
const show = (b: Box): string => `${Math.round(b.l)}-${Math.round(b.r)}`;

/** AC-1's three checks: no sideways scroll, every tab inside the list (and the list inside the page), every word inside its tab. */
function cutProblems(s: StripRead, where: string): string[] {
  const out: string[] = [];
  if (s.scrollWidth > s.clientWidth) out.push(`${where}: the tab list scrolls sideways (${s.scrollWidth} for ${s.clientWidth})`);
  if (s.box.l < -EPS || s.box.r > s.page + EPS) out.push(`${where}: the tab list runs past the page (${show(s.box)} of ${s.page})`);
  for (const t of s.tabs) {
    if (!inside(t.box, s.box)) out.push(`${where}: tab "${t.label}" is outside the list (${show(t.box)} in ${show(s.box)})`);
    if (t.count && !inside(t.count, t.box)) out.push(`${where}: the count of "${t.label}" is outside its tab`);
    for (const w of t.words) {
      if (!w.rects.length) out.push(`${where}: "${w.word}" of "${t.label}" is not drawn`);
      for (const r of w.rects) if (!inside(r, t.box)) out.push(`${where}: "${w.word}" of "${t.label}" is cut (${show(r)} in tab ${show(t.box)})`);
    }
  }
  return out;
}

/** AC-2: no word split inside itself (one line box per word) and no fade. */
function splitProblems(s: StripRead, where: string): string[] {
  const out: string[] = [];
  for (const t of s.tabs) for (const w of t.words) if (w.rects.length !== 1) out.push(`${where}: "${w.word}" of "${t.label}" is split over ${w.rects.length} lines`);
  if (s.mask !== 'none') out.push(`${where}: the list still fades (mask-image ${s.mask})`);
  return out;
}

/** No inline style on the list or its tabs: the look comes from the design system only (AC-9). */
function inlineProblems(s: StripRead, where: string): string[] {
  const out: string[] = [];
  if (s.style) out.push(`${where}: the tab list has an inline style (${s.style})`);
  for (const t of s.tabs) if (t.style) out.push(`${where}: tab "${t.label}" has an inline style (${t.style})`);
  return out;
}

async function width(page: Page, w: number): Promise<void> {
  await page.setViewportSize({ width: w, height: 844 });
  await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
}

const tabOf = (page: Page, label: string): Locator => strip(page).getByRole('tab', { name: new RegExp(`^${label}`) });
async function choose(page: Page, label: string): Promise<void> {
  await tabOf(page, label).click();
  await expect(tabOf(page, label)).toHaveAttribute('aria-selected', 'true');
}

// ================================================================ the hiring manager's page
const HIRE_MINE = /\/hire\/mine(\?.*)?$/;
const MINE_TABS = ['My tasks', 'My candidates', 'Decisions'];

/** T-361.1: Sipho gets 120 tasks, so "My tasks" carries a three-digit count; his candidates count is two digits, Decisions one. */
function manyTasks(fake: ManagerFake): void {
  const list: Task[] = [];
  for (let i = 0; i < 120; i++) list.push({ interview_id: `iv-nh361-${i}`, candidate_first: 'Tendai', candidate_last: `Ncube ${i}`, role_title: 'Warehouse supervisor', type: 'TECHNICAL', at: '2026-11-10T08:00:00.000Z', due_at: null });
  fake.tasks.set(MGR.a.email, list);
}

/** Signs Sipho in on /hire/mine and waits for all three counts. */
async function mine(page: Page, signIn: Parameters<typeof enterAs>[1]): Promise<void> {
  await enterAs(page, signIn, MGR.a, HIRE_MINE);
  await expect(strip(page).locator('.pp-tabs__count'), 'the three counts arrived').toHaveCount(3);
  await quiet(page);
}

mgrTest.describe('NH-361 · AC-1 and AC-2 The hiring manager\'s tabs on a phone', () => {
  mgrTest('AC-1 At 390 and 360, with any of the three tabs chosen (counts 120, two digits, one digit): no sideways scroll, every tab inside the list, every word inside its tab', async ({ page, signIn, mgr }) => {
    noBackendOnly();
    phoneOnly();
    seedWorld(mgr!);
    manyTasks(mgr!);
    await mine(page, signIn);
    const counts = (await strip(page).locator('.pp-tabs__count').allInnerTexts()).map((c) => c.trim());
    expect(counts[0], 'My tasks shows a three-digit count').toBe('120');
    const problems: string[] = [];
    for (const w of PHONE_WIDTHS) {
      await width(page, w);
      for (const label of MINE_TABS) {
        await choose(page, label);
        problems.push(...cutProblems(await readStrip(strip(page)), `${w} wide, ${label} chosen`));
      }
    }
    expect(problems).toEqual([]);
  });

  mgrTest('AC-2 At 390 (and 360): no tab word is split inside itself and the list has no fade', async ({ page, signIn, mgr }) => {
    noBackendOnly();
    phoneOnly();
    seedWorld(mgr!);
    manyTasks(mgr!);
    await mine(page, signIn);
    const problems: string[] = [];
    for (const w of PHONE_WIDTHS) {
      await width(page, w);
      for (const label of MINE_TABS) {
        await choose(page, label);
        problems.push(...splitProblems(await readStrip(strip(page)), `${w} wide, ${label} chosen`));
      }
    }
    expect(problems).toEqual([]);
  });
});

mgrTest.describe('NH-361 · AC-3 No jump when the counts arrive', () => {
  mgrTest('AC-3 (green before the build by design) At 390 the tabs are the same height before the three reads answer and after, and at least 44 px tall', async ({ page, signIn, mgr }) => {
    noBackendOnly();
    phoneOnly();
    seedWorld(mgr!);
    manyTasks(mgr!);
    // Hold the three list reads (tasks, candidates, decisions) until the first measure is taken. Page routes answer before the fake's.
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    let held = 0;
    await page.route((u) => /\/v1\/(feedback-due|candidates)$/.test(u.pathname), async (route) => { held++; await gate; await route.fallback(); });
    await enterAs(page, signIn, MGR.a, HIRE_MINE);
    await expect.poll(() => held, { message: 'the three reads are held' }).toBeGreaterThanOrEqual(3);
    await expect(strip(page).getByRole('tab')).toHaveCount(3);
    await expect(strip(page).locator('.pp-tabs__count'), 'no count before the reads answer').toHaveCount(0);
    const before = (await readStrip(strip(page))).tabs.map((t) => t.box.b - t.box.t);
    release();
    await expect(strip(page).locator('.pp-tabs__count'), 'the counts arrived').toHaveCount(3);
    await quiet(page);
    const after = (await readStrip(strip(page))).tabs.map((t) => t.box.b - t.box.t);
    for (const h of [...before, ...after]) expect(h, 'each tab at least 44 px tall').toBeGreaterThanOrEqual(44 - EPS);
    expect(after.map((h, i) => Math.abs(h - before[i]!) <= EPS), `the same height before (${before.join(', ')}) and after (${after.join(', ')})`).toEqual([true, true, true]);
  });
});

mgrTest.describe('NH-361 · AC-4 The manager\'s own record', () => {
  mgrTest('AC-4 Tendai\'s record under /hire/mine at 390 and 360 (Overview, Interviews, Notes), each tab chosen in turn: AC-1\'s checks, no split word, no fade', async ({ page, signIn, mgr }) => {
    noBackendOnly();
    phoneOnly();
    seedWorld(mgr!);
    await enterAs(page, signIn, MGR.a, HIRE_MINE);
    await page.goto(`/hire/mine/candidates/${MCAND.tendai}`);
    await expect(main(page).locator('.pp-person-header').first()).toBeVisible();
    await quiet(page);
    const labels = (await strip(page).getByRole('tab').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim());
    expect(labels, 'the manager\'s record has three tabs').toEqual(['Overview', 'Interviews', 'Notes']);
    const problems: string[] = [];
    for (const w of PHONE_WIDTHS) {
      await width(page, w);
      for (const label of labels) {
        await choose(page, label);
        const s = await readStrip(strip(page));
        problems.push(...cutProblems(s, `${w} wide, ${label} chosen`), ...splitProblems(s, `${w} wide, ${label} chosen`));
      }
    }
    expect(problems).toEqual([]);
  });
});

mgrTest.describe('NH-361 · AC-6 Desktop unchanged', () => {
  mgrTest('AC-6 (green before the build by design) At 1280 each tab is one line with its count beside the word, and the list has no fade', async ({ page, signIn, mgr }) => {
    noBackendOnly();
    desktopOnly();
    seedWorld(mgr!);
    manyTasks(mgr!);
    await mine(page, signIn);
    const problems: string[] = [];
    for (const label of MINE_TABS) {
      await choose(page, label);
      const s = await readStrip(strip(page));
      if (s.mask !== 'none') problems.push(`${label} chosen: the list fades at 1280 (${s.mask})`);
      for (const t of s.tabs) {
        const lines = t.words.flatMap((w) => w.rects);
        const top = Math.min(...lines.map((r) => r.t)), bottom = Math.max(...lines.map((r) => r.b));
        if (lines.some((r) => Math.abs(r.t - lines[0]!.t) > 1) || t.words.some((w) => w.rects.length !== 1)) problems.push(`${label} chosen: "${t.label}" is on more than one line`);
        if (!t.count) { problems.push(`${label} chosen: "${t.label}" has no count`); continue; }
        const right = Math.max(...lines.map((r) => r.r));
        if (t.count.l < right - EPS) problems.push(`${label} chosen: the count of "${t.label}" is not beside the word (count at ${Math.round(t.count.l)}, word ends ${Math.round(right)})`);
        const mid = (t.count.t + t.count.b) / 2;
        if (mid < top - EPS || mid > bottom + EPS) problems.push(`${label} chosen: the count of "${t.label}" is not on the word's line`);
      }
    }
    expect(problems).toEqual([]);
  });
});

mgrTest.describe('NH-361 · AC-8 The words', () => {
  mgrTest('AC-8 (green before the build by design) The tab words are exactly My tasks, My candidates, Decisions, in that order, with the counts beside or under them and nothing else', async ({ page, signIn, mgr }) => {
    noBackendOnly();
    seedWorld(mgr!);
    manyTasks(mgr!);
    await mine(page, signIn);
    const tabs = await strip(page).getByRole('tab').evaluateAll((els) => els.map((e) => {
      const c = e.querySelector('.pp-tabs__count');
      const count = (c?.textContent ?? '').trim();
      const all = (e.textContent ?? '').replace(/[\s  ]+/g, ' ').trim();
      return { label: c ? all.slice(0, all.length - count.length).trim() : all, count, ends: all.endsWith(count) };
    }));
    expect(tabs.map((t) => t.label)).toEqual(MINE_TABS);
    expect(tabs.every((t) => /^\d+$/.test(t.count) && t.ends), 'each tab is its word followed by its count, nothing else').toBe(true);
  });
});

mgrTest.describe('NH-361 · AC-9 The look comes from the design system', () => {
  mgrTest('AC-9 (green before the build by design) No screen styles the tab strip: no inline style on the list or a tab, and no file of the app outside the synced design system holds a pp-tabs style rule or a mask-image', async ({ page, signIn, mgr }) => {
    noBackendOnly();
    seedWorld(mgr!);
    manyTasks(mgr!);
    await mine(page, signIn);
    const problems = inlineProblems(await readStrip(strip(page)), '/hire/mine');
    const SRC = join(__dirname, '..', '..', 'src');
    const DS = join(SRC, 'styles', 'design-system');
    const walk = (dir: string): string[] => readdirSync(dir).flatMap((n) => { const p = join(dir, n); return statSync(p).isDirectory() ? (p === DS ? [] : walk(p)) : [p]; });
    for (const file of walk(SRC).filter((f) => /\.(ts|html|css|scss)$/.test(f) && !/\.spec\.ts$/.test(f))) {
      const text = readFileSync(file, 'utf8');
      const rel = relative(SRC, file).split('\\').join('/');
      if (/\.pp-tabs[\w-]*[^{};\n]*\{/.test(text)) problems.push(`${rel} holds a pp-tabs style rule`);
      if (/mask-image/.test(text)) problems.push(`${rel} sets a mask-image`);
    }
    expect(problems).toEqual([]);
  });
});

// ================================================================ the recruiter's four-tab strips
const FOUR: Array<[string, string, (page: Page) => Promise<void>]> = [
  ['the board\'s views', '/hire/pipeline?role=role-fleet&view=board', async (page) => { await expect(strip(page).getByRole('tab')).toHaveCount(4); }],
  ['the pipeline list\'s views', '/hire/pipeline?role=role-fleet&view=list', async (page) => { await expect(strip(page).getByRole('tab')).toHaveCount(4); }],
  ['the Candidates views', '/hire/candidates', async (page) => { await expect(strip(page).getByRole('tab')).toHaveCount(4); }],
];

recTest.describe('NH-361 · AC-5 Four-tab strips', () => {
  for (const [what, address, ready] of FOUR) {
    recTest(`AC-5 ${what} at 390 and 360, first tab chosen: AC-1's checks, no split word, no fade`, async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, offers }) => {
      recTest.skip(ON_DEV, 'Runs in the no-backend run only: it needs the fake API.');
      recTest.skip(recTest.info().project.name !== 'phone-390', 'A phone criterion: runs in the 390 wide run (and sets 360 itself).');
      const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, offers };
      await as(fx, undefined, false);
      await page.goto(address);
      await ready(page);
      await quiet(page);
      const first = strip(page).getByRole('tab').first();
      await first.click();
      await expect(first).toHaveAttribute('aria-selected', 'true');
      const problems: string[] = [];
      for (const w of PHONE_WIDTHS) {
        await width(page, w);
        const s = await readStrip(strip(page));
        problems.push(...cutProblems(s, `${w} wide`), ...splitProblems(s, `${w} wide`), ...inlineProblems(s, `${w} wide`));
      }
      expect(problems).toEqual([]);
    });
  }

  recTest('AC-5 The recruiter\'s record with an offer (Overview, Interviews, Offer, Notes) at 390 and 360, first tab chosen: AC-1\'s checks, no split word, no fade', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, offers }) => {
    recTest.skip(ON_DEV, 'Runs in the no-backend run only: it needs the fake API.');
    recTest.skip(recTest.info().project.name !== 'phone-390', 'A phone criterion: runs in the 390 wide run (and sets 360 itself).');
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, offers };
    await as(fx);
    await openRecord(page, OCAND.waiting);
    await expect(main(page).getByRole('tab', { name: 'Offer', exact: true }), 'the offers read finished (Offer tab)').toBeVisible();
    await quiet(page);
    expect((await strip(page).getByRole('tab').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim())).toEqual(['Overview', 'Interviews', 'Offer', 'Notes']);
    const first = strip(page).getByRole('tab').first();
    await first.click();
    await expect(first).toHaveAttribute('aria-selected', 'true');
    const problems: string[] = [];
    for (const w of PHONE_WIDTHS) {
      await width(page, w);
      const s = await readStrip(strip(page));
      problems.push(...cutProblems(s, `${w} wide`), ...splitProblems(s, `${w} wide`));
    }
    expect(problems).toEqual([]);
  });
});

// ================================================================ AC-7 the synced CSS alone
const DS_DIR = join(__dirname, '..', '..', 'src', 'styles', 'design-system');
const ORDER = ['tokens/palette.css', 'tokens/colors.css', 'tokens/typography.css', 'tokens/spacing.css', 'tokens/shape.css', 'tokens/motion.css', 'tokens/layers.css', 'tokens/base.css', 'components.css'];
const STRIPS: Record<string, Array<[string, string]>> = {
  three: [['My tasks', '120'], ['My candidates', '10'], ['Decisions', '2']],
  four: [['All', '100'], ['My candidates', '34'], ['Overdue', '9'], ['Due soon', '12']],
  five: [['Overview', '3'], ['Interviews', '12'], ['Offer', '1'], ['Notes', '45'], ['Documents', '7']],
};

async function staticStrip(browser: Browser, w: number, kind: keyof typeof STRIPS) {
  const css = ORDER.map((f) => readFileSync(join(DS_DIR, f), 'utf8')).join('\n').replace(/url\((['"]?)\.\.?\/?assets\/[^)]*\)/g, 'none');
  const tabs = STRIPS[kind]!.map(([word, n], i) => `<button class="pp-tabs__tab" role="tab" type="button" aria-selected="${i === 0}">${word}<span class="pp-tabs__count">${n}</span></button>`).join('');
  const ctx = await browser.newContext({ viewport: { width: w, height: 800 } });
  try {
    const p = await ctx.newPage();
    await p.setContent(`<!doctype html><html><head><style>${css}</style></head><body style="margin:0;padding:0 16px"><div class="pp-tabs"><div class="pp-tabs__list" role="tablist">${tabs}</div></div></body></html>`);
    const list = p.locator('.pp-tabs__list');
    const s = await readStrip(list);
    const looks = await list.evaluate((el) => ({
      overflowX: getComputedStyle(el).overflowX,
      tabs: [...el.children].map((t) => { const c = getComputedStyle(t); return { grow: c.flexGrow, shrink: c.flexShrink }; }),
    }));
    return { s, looks };
  } finally {
    await ctx.close();
  }
}

mgrTest.describe('NH-361 · AC-7 The synced design system CSS alone', () => {
  mgrTest('AC-7 At 390, five tabs keep the sideways scroll, flex: none tabs and the fade; three and four tabs share the row with the count under the word and no fade', async ({ browser }) => {
    mgrTest.skip(mgrTest.info().project.name !== 'desktop-1280' || ON_DEV, 'Runs once, in the no-backend desktop run: it opens its own 390 and 360 windows.');
    const problems: string[] = [];
    for (const w of [390, 360]) {
      const five = await staticStrip(browser, w, 'five');
      if (five.looks.overflowX !== 'auto') problems.push(`${w}, five tabs: overflow-x is ${five.looks.overflowX}, not auto`);
      if (five.looks.tabs.some((t) => t.grow !== '0' || t.shrink !== '0')) problems.push(`${w}, five tabs: the tabs are not flex: none`);
      if (five.s.mask === 'none') problems.push(`${w}, five tabs: the fade is gone`);
      if (five.s.scrollWidth <= five.s.clientWidth) problems.push(`${w}, five tabs: the strip no longer scrolls (${five.s.scrollWidth} for ${five.s.clientWidth})`);
      for (const kind of ['three', 'four'] as const) {
        const { s } = await staticStrip(browser, w, kind);
        problems.push(...cutProblems(s, `${w}, ${kind} tabs`), ...splitProblems(s, `${w}, ${kind} tabs`));
        for (const t of s.tabs) {
          const bottom = Math.max(...t.words.flatMap((x) => x.rects.map((r) => r.b)));
          if (!t.count || t.count.t < bottom - EPS) problems.push(`${w}, ${kind} tabs: the count of "${t.label}" is not under the word`);
        }
      }
    }
    expect(problems).toEqual([]);
  });
});
