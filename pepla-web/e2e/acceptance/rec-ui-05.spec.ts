import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { ON_DEV } from './support/fixtures';
import { FAILING_MODES, type ModulesMode } from './support/mod-02/modules-fake';
import { COMPANY_ID, companyIdIn, enter, quiet, signInAs, watchErrors, type Who } from './support/rec-ui/harness';
import { KIT } from './support/rec-ui-05/kit';
import {
  B_FLAG, D, FLAGS, HIDDEN, MARKUP_BODY, NEVER, P, SIGNAL_WORDS, W, ac2Rows, actionList, control, draftCards, expect, flag, linePairs, main, norm, rowParts,
  rows, ruleTile, seedDrafts, stat, summaryTile, test, tileId, whyDrawer, type Flag, type FlagsFake,
} from './support/rec-ui-05/flags-fake';

/**
 * REC-UI-05 step A · Batsi flags on Today, "Why Batsi flagged this", the Batsi note on the candidate Overview, and the reminder drafts
 * on "Waiting for you" (Jira NH-231, epic NH-223, amber). Lock acceptance-lock/rec-ui-05.
 * Spec: onboarding-cards/specs/REC-UI-05.md rules 1 to 12, AC-1 to AC-12, with the spec check's round 1 fixes F-1 to F-7.
 * Where the spec is silent, cards/rec-ui-05.md says what these tests take (D-T-05.1 to D-T-05.9); the builder builds exactly that.
 *
 * Not in this lock: step B (proposals, after REC-10), the More actions menu (U-14), sending a draft (U-12, U-18), the "What it saw" lines
 * of the other rules (U-13), and G-19 itself (a backend card: these tests only say what the page does once the answer carries `title`).
 * The record's locked "no Batsi note" lines (rec-ui-02-record AC-R8) are handled as cards/rec-ui-05.md says.
 *
 * Every test runs at 1280 and 390 wide unless it says why not. Page time is 19 Nov 2026 10:00 in Johannesburg (the harness).
 * AC-12's screen part runs on pepla-dev only. No test calls Bedrock or any paid AI (the fixture refuses and counts every model call).
 * Child lock rec-ui-05.6 (NH-346, onboarding-cards/specs/NH-346.md): AC-7's "no request of the flags routes" for a hiring manager now
 * lets the manager's own `GET /v1/intelligence/tiles` through (My tasks shows their flags); every other flags route stays refused.
 */

const REPO = join(__dirname, '..', '..', '..');
const read = (...p: string[]) => readFileSync(join(REPO, ...p), 'utf8');
const phone = () => test.info().project.name === 'phone-390';
const phoneOnly = (why: string) => test.skip(!phone(), `Phone only: ${why}`);
const noBackendOnly = () => test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the fake API.');

type Fx = { page: Page; signIn: Parameters<typeof enter>[1]; cognito: Parameters<typeof enter>[2]; modules: Parameters<typeof enter>[3]; hire: Parameters<typeof enter>[4]; flags: FlagsFake | null };
type Args = { page: Page; signIn: Fx['signIn']; cognito: Fx['cognito']; modules: Fx['modules']; hire: Fx['hire']; flags: FlagsFake | null };
const fxOf = (a: Args): Fx => ({ page: a.page, signIn: a.signIn, cognito: a.cognito, modules: a.modules, hire: a.hire, flags: a.flags });

const h1 = (page: Page): Locator => page.locator('main h1').first();
const btn = (scope: Page | Locator, name: string) => scope.getByRole('button', { name, exact: true });
/** The "My actions today" card (kit: article.pp-card with h2 "My actions today"). */
const actionsCard = (page: Page): Locator => main(page).locator('.pp-card').filter({ has: page.getByRole('heading', { name: W.actions, exact: true }) }).first();
const pipelineCard = (page: Page): Locator => main(page).locator('.pp-card').filter({ has: page.getByRole('heading', { name: W.pipeline, exact: true }) }).first();
const pipelineTable = (page: Page): Locator => main(page).getByRole('table', { name: W.pipelineTable, exact: true });
const notes = (page: Page): Locator => main(page).locator('.pp-section-message--agent');

async function as(fx: Fx, who: Who = P.recruiter): Promise<void> {
  await enter(fx.page, fx.signIn, fx.cognito, fx.modules, fx.hire, who);
}
/** Today, with the Recruitment section's first rows drawn (or the page quiet when there are none). */
async function openToday(page: Page, expectRows = true): Promise<void> {
  if (!/\/hr$/.test(new URL(page.url()).pathname)) await page.goto('/hr');
  await expect(h1(page)).toBeVisible();
  if (expectRows) await expect(rows(page).first()).toBeVisible();
  await quiet(page);
}
async function viewAll(page: Page, n: number): Promise<void> {
  await control(actionsCard(page), W.viewAll(n)).click();
  await expect(rows(page)).toHaveCount(n);
}
/** The row that holds this flag's title (titles are unique in the seeded world but for the two quiet ones, which differ). */
const rowOf = (page: Page, f: Flag): Locator => rows(page).filter({ has: page.locator('.pp-proposal__title', { hasText: new RegExp(`^\\s*${esc(f.title)}\\s*$`) }) }).first();
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** The Why drawer (desktop) or the Why page (phone), opened from a link in this scope. */
async function openWhy(page: Page, scope: Locator): Promise<Locator> {
  await control(scope, W.why).first().click();
  if (phone()) {
    await expect(page).toHaveURL(/\/hire\/why\/[^/]+$/);
    await expect(h1(page)).toHaveText(W.why);
    return main(page);
  }
  await expect(whyDrawer(page)).toBeVisible();
  return whyDrawer(page);
}
/** The Why content's parts: the sub-title, and the Rule / What it saw / Settings version pairs. */
async function whyParts(page: Page, where: Locator, asPage = phone()): Promise<{ sub: string; pairs: Array<[string, string]> }> {
  const sub = asPage
    ? norm(await main(page).locator('.pp-page-header__description').first().innerText())
    : norm(await where.locator('.pp-drawer__description').first().innerText());
  // Child lock rec-ui-05.2: each line of a dd on its own (the time flags' What it saw has two), joined by a new line.
  return { sub, pairs: await linePairs(where.locator('dl').first()) };
}
// Child lock rec-ui-05.2: a time flag with facts shows the rows of REC-UI-05.2 R-3 (f.rows); every other flag as before.
const expectedPairs = (f: Flag): Array<[string, string]> => f.rows ?? [[W.rule, f.title], ...(f.saw ? [[W.saw, f.saw] as [string, string]] : []), [W.settings, W.version(f.version)]];

/** Everything that may not move on a 390 wide screen (rule 12). */
async function reachable(page: Page, where: string, root = 'main'): Promise<void> {
  const problems = await page.evaluate(async (r) => {
    const out: string[] = [];
    const width = document.documentElement.clientWidth;
    const bar = document.querySelector('pp-top-navigation')?.getBoundingClientRect();
    const sel = ['h1', 'h2', 'h3', '[role="heading"]', 'button', 'a[href]', 'textarea', 'th', 'td', '.pp-proposal__title', '.pp-proposal__meta', '.pp-stat'].map((s) => `${r} ${s}`).join(',');
    const targets = [...document.querySelectorAll<HTMLElement>(sel)].filter((el) => {
      const b = el.getBoundingClientRect();
      return b.width > 0 && b.height > 0 && getComputedStyle(el).visibility !== 'hidden' && !el.closest('[inert],[hidden],[aria-hidden="true"],.pp-visually-hidden');
    });
    for (const el of targets) {
      el.scrollIntoView({ block: 'center', inline: 'nearest' });
      await new Promise((go) => requestAnimationFrame(() => requestAnimationFrame(go)));
      const b = el.getBoundingClientRect();
      const label = `${el.tagName.toLowerCase()} "${(el.getAttribute('aria-label') ?? el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 40)}"`;
      if (b.left < -1 || b.right > width + 1) out.push(`${label} is cut off sideways (${Math.round(b.left)} to ${Math.round(b.right)})`);
      if (bar && r === 'main' && b.top < bar.bottom - 1 && b.bottom > 0) out.push(`${label} is under the top bar`);
      if (['TD', 'TH'].includes(el.tagName) || !el.matches('button, a[href], textarea')) continue;
      const x = Math.min(Math.max(b.left + b.width / 2, 1), width - 1), y = Math.min(Math.max(b.top + b.height / 2, 1), innerHeight - 1);
      const hit = document.elementFromPoint(x, y);
      if (hit && !el.contains(hit) && !hit.contains(el)) out.push(`${label} is covered by ${hit.tagName.toLowerCase()}.${String(hit.className).slice(0, 40)}`);
    }
    window.scrollTo(0, 0);
    if (document.documentElement.scrollWidth > width + 1) out.push(`the page scrolls sideways (${document.documentElement.scrollWidth} wide)`);
    return out;
  }, root);
  expect(problems, where).toEqual([]);
}

/** Calls of this card (tiles, drafts, actions) and the candidate list, for the people who must make none. */
function cardCalls(fx: Fx): string[] {
  const list = (fx.hire?.calls ?? []).filter((c) => c.method !== 'OPTIONS' && /\/v1\/candidates$/.test(c.path)).map((c) => `${c.method} ${c.path}`);
  return [...(fx.flags?.requests ?? []).map((c) => `${c.method} ${c.path}`), ...list];
}

/** The Recruitment section's words, none of which may show where the section must not. */
const SECTION_WORDS = [W.actions, W.noticed, W.active, W.overdueMeta, W.dueSoonMeta, W.pipelineTable, W.waiting, W.why];

// ================================================================ AC-1 Today unchanged where it must be (rules 1 and 9)
test.describe('AC-1 Today unchanged where it must be', () => {
  test.beforeEach(noBackendOnly);

  const BASELINE = join(__dirname, 'support', 'rec-ui-05', 'today-baseline.json');
  const CAPTURE = process.env['REC_UI_05_CAPTURE'] === '1';
  type Snap = { path: string; h1: string; text: string; classes: string[]; height: number };
  /** What Today (or the person's first page) draws inside main: its text, its pp-* classes and its height. */
  async function snapOf(page: Page): Promise<Snap> {
    await quiet(page);
    return page.evaluate(() => {
      const m = document.querySelector('main')!;
      const classes = [...new Set([m, ...m.querySelectorAll('*')].flatMap((e) => [...e.classList]).filter((c) => c.startsWith('pp-')))].sort();
      return { path: location.pathname, h1: (m.querySelector('h1')?.textContent ?? '').replace(/\s+/g, ' ').trim(), text: (m as HTMLElement).innerText.replace(/[\s ]+/g, ' ').trim(), classes, height: Math.round(m.getBoundingClientRect().height) };
    });
  }
  function compare(key: string, got: Snap): void {
    const store: Record<string, Snap> = existsSync(BASELINE) ? JSON.parse(readFileSync(BASELINE, 'utf8')) : {};
    const name = `${test.info().project.name} ${key}`;
    if (CAPTURE) { store[name] = got; writeFileSync(BASELINE, JSON.stringify(store, null, 1) + '\n'); return; }
    const want = store[name];
    expect(want, `the develop baseline for "${name}" is stored (captured on develop e1d8579)`).toBeTruthy();
    expect(got.path, `${name}: the same first page`).toBe(want!.path);
    expect(got.h1, `${name}: the same heading`).toBe(want!.h1);
    expect(got.text, `${name}: the same text`).toBe(want!.text);
    expect(got.classes, `${name}: the same design system parts`).toEqual(want!.classes);
    expect(Math.abs(got.height - want!.height), `${name}: the same height (${got.height} against ${want!.height})`).toBeLessThanOrEqual(2);
  }

  const SAME: Array<[string, Who, ModulesMode | null]> = [
    ['HR without the Recruitment tick', P.hrNoTick, null],
    ['HR of a company with Recruitment off (company B)', P.recruiterB, null],
    ['an employee', P.employee, null],
    ['an admin-only person', P.admin, null],
    ['a Recruiter while the modules call is refused', P.recruiter, 'forbidden'],
    ['a Recruiter while the modules call cannot be reached', P.recruiter, 'offline'],
  ];
  for (const [label, who, mode] of SAME) {
    test(`AC-1 For ${label} the first page equals develop's (text, parts, height) and no flag, draft, action or candidate-list request is made`, async ({ page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl }) => {
    const a = { page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl };
      const fx = fxOf(a);
      const { page, modules } = fx;
      const errors = watchErrors(page);
      if (mode) modules!.mode = mode;
      await as(fx, who);
      compare(`${who.email}${mode ? ` modules:${mode}` : ''}`, await snapOf(page));
      const text = await main(page).innerText();
      for (const w of SECTION_WORDS) expect(text, `no "${w}"`).not.toContain(w);
      expect(cardCalls(fx), 'no request of this card').toEqual([]);
      expect(errors, 'no console error').toEqual([]);
    });
  }

  test('AC-1 For every failing modules answer a Recruiter gets no section and makes no request of this card', async ({ page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl }) => {
    const a = { page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl };
    const fx = fxOf(a);
    const { page, modules } = fx;
    for (const mode of FAILING_MODES) {
      modules!.mode = mode;
      await as(fx, P.recruiter);
      await quiet(page);
      const text = await main(page).innerText();
      for (const w of SECTION_WORDS) expect(text, `${mode}: no "${w}"`).not.toContain(w);
      await page.context().clearCookies();
      await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
    }
    expect(cardCalls(fx), 'no request of this card').toEqual([]);
  });

  test('AC-1 hr-home.page.ts still passes onb-10 AC-9 and only places the section: the section, its calls and its words live under features/recruitment', async () => {
    const home = read('pepla-web', 'src', 'app', 'features', 'hr', 'hr-home.page.ts');
    for (const w of ['SLA', 'breached', 'at risk', 'Overdue by', 'Due in', 'Due today']) expect(home, `hr-home.page.ts holds "${w}"`).not.toContain(w);
    for (const w of ['/v1/intelligence', '/v1/drafts', '/v1/candidates', W.noticed, W.actions, W.active, W.pipelineTable]) expect(home, `hr-home.page.ts holds "${w}"`).not.toContain(w);
    const dir = join(REPO, 'pepla-web', 'src', 'app', 'features', 'recruitment');
    const files = (d: string): string[] => readdirSync(d).flatMap((n) => { const f = join(d, n); return statSync(f).isDirectory() ? files(f) : [f]; });
    const owner = files(dir).filter((f) => f.endsWith('.ts') && readFileSync(f, 'utf8').includes('/v1/intelligence/tiles'));
    expect(owner.length, 'a file under features/recruitment reads the tiles').toBeGreaterThan(0);
  });
});

// ================================================================ AC-2 The section (rules 1 and 2)
test.describe('AC-2 The section', () => {
  test.beforeEach(noBackendOnly);

  async function statValue(page: Page, label: string): Promise<string> {
    return norm(await stat(page, label).locator('.pp-stat__value').innerText());
  }
  async function stageRows(page: Page): Promise<Array<[string, string, string]>> {
    await expect(pipelineTable(page)).toBeVisible();
    return pipelineTable(page).evaluate((t) => [...t.querySelectorAll('tbody tr')].map((tr) => [...tr.querySelectorAll('th, td')].map((c) => (c.textContent ?? '').replace(/[\s ]+/g, ' ').trim()) as [string, string, string]));
  }

  test('AC-2 Two pages of the candidate list: Overdue 2, Due soon 2, Active pipeline 7, the stage table by stage clock; one read per page, limit 100, no filter', async ({ page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl }) => {
    const a = { page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl };
    const fx = fxOf(a);
    const { page, flags, hire } = fx;
    flags!.pagerSize = 6;
    flags!.pagerRows = ac2Rows(Date.UTC(2026, 10, 19, 8));
    await as(fx);
    await openToday(page);
    await expect.poll(() => statValue(page, W.overdue)).toBe('2');
    expect(await statValue(page, W.dueSoon)).toBe('2');
    expect(await statValue(page, W.active)).toBe('7');
    await expect(stat(page, W.overdue).getByText(W.overdueMeta, { exact: true })).toBeVisible();
    await expect(stat(page, W.dueSoon).getByText(W.dueSoonMeta, { exact: true })).toBeVisible();
    expect(await pipelineTable(page).locator('thead th').allInnerTexts().then((x) => x.map(norm))).toEqual([...W.columns]);
    expect(await stageRows(page)).toEqual([
      ['Applied', '2 on track', '2'], ['Screening', '1 due soon', '1'], ['Interview', '1 on track, 1 due soon, 1 overdue', '3'], ['Offer', '1 overdue', '1'],
    ]);
    const reads = hire!.calls.filter((c) => c.method === 'GET' && /\/v1\/candidates$/.test(c.path));
    expect(reads.length, 'both pages, once each').toBe(2);
    expect(reads[0]!.query, 'the first page: limit 100 and no filter').toEqual({ limit: '100' });
    expect(Object.keys(reads[1]!.query).sort(), 'the second page: limit and the token').toEqual(['limit', 'nextToken']);
    expect(reads[1]!.query['limit']).toBe('100');
  });

  test('AC-2 Overdue and Due soon are the server\'s counts, not a count of rows; Active pipeline counts the open stages only', async ({ page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl }) => {
    const a = { page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl };
    const fx = fxOf(a);
    const { page, flags } = fx;
    flags!.pagerSize = 6;
    flags!.pagerRows = ac2Rows(Date.UTC(2026, 10, 19, 8));
    flags!.pagerCounts = { all: 9, mine: 0, overdue: 4, due_soon: 6, not_hired: 1 };
    await as(fx);
    await openToday(page);
    await expect.poll(() => statValue(page, W.overdue)).toBe('4');
    expect(await statValue(page, W.dueSoon)).toBe('6');
    expect(await statValue(page, W.active), 'not counts.all (it holds Hired)').toBe('7');
    expect((await stageRows(page)).map((r) => r[2])).toEqual(['2', '1', '3', '1']);
  });

  test('AC-2 The section sits above Today\'s own content, with one heading and no second greeting; My actions today says how many things need you', async ({ page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl }) => {
    const a = { page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl };
    const fx = fxOf(a);
    const { page } = fx;
    await as(fx);
    await openToday(page);
    await expect(main(page).locator('h1')).toHaveCount(1);
    const text = await main(page).innerText();
    expect(text).not.toMatch(/Good (morning|afternoon|evening)|Here is your pipeline today/);
    await expect(pipelineCard(page)).toBeVisible();
    const onboarding = main(page).locator('pp-stat-row').filter({ has: page.locator('.pp-stat__label', { hasText: /^\s*Invited\s*$/ }) }).first();
    await expect(onboarding).toBeVisible();
    const own = await onboarding.boundingBox();
    const mine = await actionsCard(page).boundingBox();
    const pipe = await pipelineCard(page).boundingBox();
    expect(own && mine && mine.y + mine.height <= own.y + 1, 'My actions today is above the Onboarding stats').toBe(true);
    expect(own && pipe && own.y >= pipe.y + pipe.height - 1, 'the Onboarding stats are below Pipeline').toBe(true);
    await expect(actionsCard(page).getByText(W.needYou(FLAGS.length), { exact: true })).toBeVisible();
    await expect(control(actionsCard(page), W.viewAll(FLAGS.length))).toBeVisible();
    await expect(pipelineCard(page)).toBeVisible();
  });

  test('AC-2 A failed candidate list: no stats and no stage table, and the flag rows are still there', async ({ page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl }) => {
    const a = { page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl };
    const fx = fxOf(a);
    const { page, hire } = fx;
    hire!.refuse({ method: 'GET', path: /\/v1\/candidates$/, status: 500, once: false });
    await as(fx);
    await openToday(page);
    await expect(rows(page)).toHaveCount(5);
    await expect(stat(page, W.overdue)).toHaveCount(0);
    await expect(stat(page, W.dueSoon)).toHaveCount(0);
    await expect(stat(page, W.active)).toHaveCount(0);
    await expect(pipelineTable(page)).toHaveCount(0);
    const text = await main(page).innerText();
    expect(text).not.toContain(W.overdueMeta);
  });
});

// ================================================================ AC-3 One row per flag (rule 3)
test.describe('AC-3 One row per flag', () => {
  test.beforeEach(noBackendOnly);

  test('AC-3 The 11 rules: 5 rows first, "View all 11" shows all, each one row with "Batsi noticed", the server\'s title, the rule 3 meta line and Open candidate, in the server\'s order', async ({ page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl }) => {
    const a = { page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl };
    const fx = fxOf(a);
    const { page } = fx;
    await as(fx);
    await openToday(page);
    await expect(rows(page)).toHaveCount(5);
    expect((await rowParts(page)).map((r) => r.title)).toEqual(FLAGS.slice(0, 5).map((f) => f.title));
    await viewAll(page, FLAGS.length);
    const got = await rowParts(page);
    expect(got.map((r) => r.title), 'the server\'s titles, in the server\'s order').toEqual(FLAGS.map((f) => f.title));
    for (const [i, f] of FLAGS.entries()) {
      expect(got[i]!.mark, `${f.rule}: the mark`).toBe(W.noticed);
      expect(got[i]!.meta, `${f.rule}: the meta line`).toBe(f.meta);
      // Child lock rec-ui-05.4 (NH-347 U-14): each row also has the kit's More actions button.
      expect([...got[i]!.controls].sort(), `${f.rule}: one button, the Why link and More actions`).toEqual([W.openCandidate, W.why, 'More actions'].sort());
    }
  });

  test('AC-3 Open candidate goes to /hire/candidates/{entityId}; no row links to the old app', async ({ page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl }) => {
    const a = { page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl };
    const fx = fxOf(a);
    const { page } = fx;
    await as(fx);
    await openToday(page);
    const hrefs = await actionList(page).locator('a[href]').evaluateAll((els) => els.map((e) => e.getAttribute('href') ?? ''));
    expect(hrefs.filter((h) => /platform|talentflow/i.test(h)), 'no /platform/talentflow link').toEqual([]);
    await control(rowOf(page, flag('overTime')), W.openCandidate).click();
    await expect(page).toHaveURL(/\/hire\/candidates\/cand-bongani$/);
  });

  test('AC-3 Never on screen: the summary tile, retired rules, a rule with no approved title, and the old signals, actions and description', async ({ page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl }) => {
    const a = { page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl };
    const fx = fxOf(a);
    const { page, flags } = fx;
    flags!.tiles.push(summaryTile('A', 'RULE-SLA-001', 3));
    await as(fx);
    await openToday(page);
    await viewAll(page, FLAGS.length);
    const text = await main(page).innerText();
    for (const h of Object.values(HIDDEN)) expect(text, `${h.rule}`).not.toContain(h.title);
    for (const w of ['items require attention', 'RULE-', 'Score 82%', 'BREACHED', 'View All', 'High risk', 'Could skip an optional round']) expect(text, `"${w}"`).not.toContain(w);
    expect(await rows(page).count()).toBe(FLAGS.length);
  });

  test('AC-3 Three over-time candidates give three rows with three names (and their summary tile gives none)', async ({ page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl }) => {
    const a = { page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl };
    const fx = fxOf(a);
    const { page, flags } = fx;
    const three: Array<[string, string, number]> = [['cand-bongani', 'Bongani Mthembu', 9], ['cand-tendai', 'Tendai Ncube', 7], ['cand-s3', 'Vusi Naidoo', 11]];
    flags!.tiles = [
      // Child lock rec-ui-05.2: the day count comes in why.facts (the server never sends it in signals_seen).
      ...three.map(([c, n, d]) => ruleTile('A', c, n, 'RULE-SLA-001', 'Over time in Interview', 'INTERVIEW', [{ signal: 'SLA_STATUS', value: 'BREACHED' }], 4, undefined,
        { stage: 'INTERVIEW', daysInStage: d, limitHours: 96, limitVersion: 3, dueAt: new Date(Date.UTC(2026, 10, 19, 8) - d * 86_400_000 + 96 * 3_600_000).toISOString() })),
      summaryTile('A', 'RULE-SLA-001', 3),
    ];
    await as(fx);
    await openToday(page);
    const got = await rowParts(page);
    expect(got.map((r) => r.meta)).toEqual(three.map(([, n, d]) => `${n} · ${W.daysInStage(d)}`));
    expect(got.map((r) => r.title)).toEqual(['Over time in Interview', 'Over time in Interview', 'Over time in Interview']);
    await expect(control(actionsCard(page), W.viewAll(3)), 'no View all when every row shows').toHaveCount(0);
  });

  test('AC-3 Seven rule tiles show 5 rows and "View all 7"; View all shows all 7 in place', async ({ page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl }) => {
    const a = { page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl };
    const fx = fxOf(a);
    const { page, flags } = fx;
    const keep = new Set(FLAGS.slice(0, 7).map((f) => tileId(f)));
    flags!.tiles = flags!.tiles.filter((t) => keep.has(t.id) || t.company !== 'A' || t.ruleId.startsWith('RULE-RISK'));
    await as(fx);
    await openToday(page);
    await expect(rows(page)).toHaveCount(5);
    await expect(actionsCard(page).getByText(W.needYou(7), { exact: true })).toBeVisible();
    await viewAll(page, 7);
    await expect(page).toHaveURL(/\/hr$/);
    expect((await rowParts(page)).map((r) => r.title)).toEqual(FLAGS.slice(0, 7).map((f) => f.title));
  });

  test('AC-3 The title is the server\'s, never composed; the stage is a label, never a code; an unknown stage and a missing number drop their part', async ({ page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl }) => {
    const a = { page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl };
    const fx = fxOf(a);
    const { page, flags } = fx;
    flags!.tiles = [
      // The server's title wins over anything the page could fill in from the rule.
      // Child lock rec-ui-05.2: the day count comes in why.facts; the meta line below stays "Bongani Mthembu · 9 days in stage".
      ruleTile('A', 'cand-bongani', 'Bongani Mthembu', 'RULE-SLA-001', 'Over time in Offer', 'INTERVIEW', [{ signal: 'SLA_STATUS', value: 'BREACHED' }], 4, undefined, flag('overTime').facts),
      ruleTile('A', 'cand-tendai', 'Tendai Ncube', 'RULE-FEEDBACK-001', 'Feedback overdue from Thabo Khumalo', 'EVALUATION', [{ signal: 'FEEDBACK_HOURS_OVERDUE', value: 30 }]),
      ruleTile('A', 'cand-ayanda', 'Ayanda Mkhize', 'RULE-SLA-002', 'Waiting too long in Screening', 'screening', [{ signal: 'SLA_STATUS', value: 'DUE_SOON' }]),
      ruleTile('A', 'cand-amahle', 'Amahle Dlamini', 'RULE-QUIET-001', 'Amahle Dlamini has gone quiet', 'APPLIED', [{ signal: 'LAST_HEARD_FROM_SOURCE', value: 'APPLIED' }]),
    ];
    await as(fx);
    await openToday(page);
    const got = await rowParts(page);
    expect(got.map((r) => r.title)).toEqual(['Over time in Offer', 'Feedback overdue from Thabo Khumalo', 'Waiting too long in Screening', 'Amahle Dlamini has gone quiet']);
    expect(got.map((r) => r.meta)).toEqual(['Bongani Mthembu · 9 days in stage', 'Tendai Ncube', 'Ayanda Mkhize · Screening', 'Amahle Dlamini · Applied']);
    const text = await actionList(page).innerText();
    for (const code of ['INTERVIEW', 'EVALUATION', 'Evaluation', 'APPLIED', 'screening']) expect(text, `"${code}" on screen`).not.toContain(code);
  });

  test('AC-3 No tiles: no Batsi row and no "things need you" line', async ({ page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl }) => {
    const a = { page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl };
    const fx = fxOf(a);
    const { page, flags } = fx;
    flags!.tiles = [];
    await as(fx);
    await openToday(page, false);
    await expect(main(page).locator('.pp-agent-mark').filter({ hasText: W.noticed })).toHaveCount(0);
    expect(await main(page).innerText()).not.toMatch(/things need you/);
  });
});

// ================================================================ AC-4 Why Batsi flagged this (rule 4)
test.describe('AC-4 Why Batsi flagged this', () => {
  test.beforeEach(noBackendOnly);

  test('AC-4 From each of the 11 rows: the sub-title and Rule are the flag title, "What it saw" only for the stage-time and quiet rules, the settings version; no signal name, code or raw value', async ({ page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl }) => {
    const a = { page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl };
    const fx = fxOf(a);
    const { page } = fx;
    await as(fx);
    for (const f of FLAGS) {
      await page.goto('/hr');
      await openToday(page);
      await viewAll(page, FLAGS.length);
      const where = await openWhy(page, rowOf(page, f));
      if (phone()) await expect(page).toHaveURL(new RegExp(`/hire/why/${esc(tileId(f))}$`));
      const got = await whyParts(page, where);
      expect(got.sub, `${f.rule}: the sub-title`).toBe(f.title);
      expect(got.pairs, `${f.rule}: Rule, What it saw, Settings version`).toEqual(expectedPairs(f));
      const text = await where.innerText();
      expect(text, `${f.rule}: no signal name, code or raw value`).not.toMatch(SIGNAL_WORDS);
      expect(text).not.toMatch(NEVER);
      if (!phone()) {
        await btn(where, W.close).filter({ hasText: W.close }).last().click();
        await expect(whyDrawer(page)).toHaveCount(0);
      }
    }
  });

  test('AC-4 Close and Escape close the drawer and give focus back to the link that opened it (desktop); at 390 wide the link opens /hire/why/{tileId} as a full page', async ({ page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl }) => {
    const a = { page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl };
    const fx = fxOf(a);
    const { page } = fx;
    await as(fx);
    await openToday(page);
    const row = rowOf(page, flag('overTime'));
    if (phone()) {
      await control(row, W.why).click();
      await expect(page).toHaveURL(`/hire/why/${tileId(flag('overTime'))}`);
      await expect(whyDrawer(page)).toHaveCount(0);
      await expect(h1(page)).toHaveText(W.why);
      return;
    }
    const isLink = () => page.evaluate(() => (document.activeElement?.textContent ?? '').replace(/\s+/g, ' ').trim());
    await openWhy(page, row);
    await btn(whyDrawer(page), W.close).last().click();
    await expect(whyDrawer(page)).toHaveCount(0);
    await page.waitForTimeout(300); // focus stays on the link, not only for a moment
    await expect.poll(isLink).toBe(W.why);
    expect(await row.evaluate((r) => r.contains(document.activeElement))).toBe(true);
    await openWhy(page, row);
    await page.keyboard.press('Escape');
    await expect(whyDrawer(page)).toHaveCount(0);
    await page.waitForTimeout(300);
    await expect.poll(isLink).toBe(W.why);
    expect(await row.evaluate((r) => r.contains(document.activeElement))).toBe(true);
    await expect(page).toHaveURL(/\/hr$/);
  });

  test('AC-4 Opening /hire/why/{tileId} directly shows the same content as a full page (both widths), read from the caller\'s own tiles answer', async ({ page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl }) => {
    const a = { page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl };
    const fx = fxOf(a);
    const { page, flags } = fx;
    await as(fx);
    for (const f of [flag('quiet'), flag('offer')]) {
      await page.goto(`/hire/why/${tileId(f)}`);
      await expect(h1(page)).toHaveText(W.why);
      const got = await whyParts(page, main(page), true);
      expect(got.sub).toBe(f.title);
      expect(got.pairs).toEqual(expectedPairs(f));
    }
    // Child lock rec-ui-05.3 (REC-UI-05 step B rule 8): Today, where the sign-in lands, also reads the proposals list (GET /agent/v1/actions).
    expect(flags!.requests.every((c) => c.method === 'GET' && /\/v1\/intelligence\/tiles$/.test(c.path) || /\/v1\/drafts$/.test(c.path) || c.method === 'GET' && /\/agent\/v1\/actions$/.test(c.path)), 'no tile-by-id request').toBe(true);
    expect(flags!.tileReads.every((c) => Object.keys(c.query).length === 0), 'the tiles are read with no query (no role, no ownerId)').toBe(true);
  });

  test('AC-4 An id not in the caller\'s tiles answer (made up, or a retired rule\'s tile) shows the not-found state and no flag', async ({ page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl }) => {
    const a = { page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl };
    const fx = fxOf(a);
    const { page } = fx;
    await as(fx);
    for (const id of ['tile-cand-nobody-RULE-SLA-001', `tile-${HIDDEN.risk.cand}-${HIDDEN.risk.rule}`]) {
      await page.goto(`/hire/why/${id}`);
      await expect(main(page).getByText(W.notFound, { exact: true })).toBeVisible();
      await expect(main(page).locator('dl')).toHaveCount(0);
      expect(await main(page).innerText()).not.toContain(HIDDEN.risk.title);
    }
  });

  test('AC-4 A missing number: the stage-time row has no "What it saw" line', async ({ page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl }) => {
    const a = { page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl };
    const fx = fxOf(a);
    const { page, flags } = fx;
    flags!.tiles = [ruleTile('A', 'cand-bongani', 'Bongani Mthembu', 'RULE-SLA-001', 'Over time in Interview', 'INTERVIEW', [{ signal: 'SLA_STATUS', value: 'BREACHED' }], 3)];
    await as(fx);
    await openToday(page);
    expect((await rowParts(page))[0]!.meta).toBe('Bongani Mthembu · Interview');
    const where = await openWhy(page, rows(page).first());
    expect((await whyParts(page, where)).pairs).toEqual([[W.rule, 'Over time in Interview'], [W.settings, W.version(3)]]);
  });

  test('AC-4 From the Batsi note on the candidate Overview: the same Why content', async ({ page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl }) => {
    const a = { page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl };
    const fx = fxOf(a);
    const { page } = fx;
    await as(fx);
    await page.goto('/hire/candidates/cand-bongani');
    await expect(notes(page)).toHaveCount(2);
    const where = await openWhy(page, notes(page).filter({ hasText: flag('overTime').title }));
    const got = await whyParts(page, where);
    expect(got.sub).toBe(flag('overTime').title);
    expect(got.pairs).toEqual(expectedPairs(flag('overTime')));
  });
});

// ================================================================ AC-5 The Batsi note (rule 5)
test.describe('AC-5 The Batsi note', () => {
  test.beforeEach(noBackendOnly);

  test('AC-5 A candidate with two rule tiles shows two notes (title, meta line, Why link); one with none, or only a retired rule\'s tile, shows none', async ({ page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl }) => {
    const a = { page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl };
    const fx = fxOf(a);
    const { page } = fx;
    await as(fx);
    await page.goto('/hire/candidates/cand-bongani');
    await expect(notes(page)).toHaveCount(2);
    const got = await notes(page).evaluateAll((els) => els.map((el) => ({
      title: (el.querySelector('.pp-section-message__title')?.textContent ?? '').replace(/[\s ]+/g, ' ').trim(),
      body: ((el.querySelector('.pp-section-message__body') as HTMLElement | null)?.innerText ?? '').replace(/[\s ]+/g, ' ').trim(),
    })));
    const want = [flag('overTime'), flag('strongNo')];
    expect(got.map((n) => n.title)).toEqual(want.map((f) => f.title));
    for (const [i, f] of want.entries()) {
      expect(got[i]!.body, `${f.rule}: the meta line`).toContain(f.meta);
      await expect(control(notes(page).nth(i), W.why)).toHaveCount(1);
    }
    for (const id of ['cand-nomvula', HIDDEN.risk.cand, HIDDEN.fastTrack.cand]) {
      await page.goto(`/hire/candidates/${id}`);
      await expect(main(page).getByRole('tab', { name: /Overview/ }).first()).toBeVisible();
      await quiet(page);
      await expect(notes(page), id).toHaveCount(0);
      expect(await main(page).innerText(), id).not.toMatch(/Batsi noticed|High risk|Could skip/);
    }
  });

  test('AC-5 The note comes from the tiles answer only: with the tiles answer failing there is no note and the record still opens', async ({ page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl }) => {
    const a = { page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl };
    const fx = fxOf(a);
    const { page, flags } = fx;
    flags!.refuse({ method: 'GET', path: /\/v1\/intelligence\/tiles$/, status: 500, once: false });
    await as(fx);
    await page.goto('/hire/candidates/cand-bongani');
    await expect(main(page).getByRole('heading', { name: 'Bongani Mthembu' }).first()).toBeVisible();
    await quiet(page);
    await expect(notes(page)).toHaveCount(0);
    expect(await main(page).innerText()).not.toContain(flag('overTime').title);
  });

  test('AC-5 A note seen before is not kept: once the tiles answer fails, the record opened again in the app (no reload) has no note', async ({ page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl }) => {
    const a = { page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl };
    const fx = fxOf(a);
    const { page, flags } = fx;
    await as(fx);
    await openToday(page);
    await control(rowOf(page, flag('overTime')), W.openCandidate).click();
    await expect(page).toHaveURL(`/hire/candidates/${flag('overTime').cand}`);
    await expect(notes(page).filter({ hasText: flag('overTime').title })).toHaveCount(1);
    flags!.refuse({ method: 'GET', path: /\/v1\/intelligence\/tiles$/, status: 500, once: false });
    await page.goBack();
    await expect(page).toHaveURL(/\/hr$/);
    await page.goForward();
    await expect(page).toHaveURL(`/hire/candidates/${flag('overTime').cand}`);
    await expect(main(page).getByRole('heading', { name: flag('overTime').name }).first()).toBeVisible();
    await quiet(page);
    await expect(notes(page)).toHaveCount(0);
    expect(await main(page).innerText()).not.toContain(flag('overTime').title);
  });
});

// ================================================================ AC-6 Waiting for you, drafts (rule 7)
test.describe('AC-6 Waiting for you, drafts', () => {
  test.beforeEach(noBackendOnly);

  const order = [D.lwazi, D.kagiso, D.amahle];
  const bodyOf = (id: string) => seedDrafts().find((d) => d.id === id)!.body;
  async function openWaiting(page: Page): Promise<void> {
    await page.goto('/hire/waiting');
    await expect(h1(page)).toHaveText(W.waiting);
    await expect(draftCards(page).first()).toBeVisible();
  }
  const card = (page: Page, id: string) => draftCards(page).filter({ hasText: bodyOf(id).slice(0, 24) }).first();
  async function cardButtons(c: Locator): Promise<string[]> {
    return (await c.locator('button, a').evaluateAll((els) => els.filter((e) => { const r = (e as HTMLElement).getBoundingClientRect(); return r.width > 0 && r.height > 0; })
      .map((e) => (e.getAttribute('aria-label') ?? e.textContent ?? '').replace(/\s+/g, ' ').trim()))).sort();
  }

  test('AC-6 Today has the "Waiting for you" link when a draft is open; the page lists the drafts newest first, "Suggested by Batsi", the body exactly as sent, the note once at the bottom', async ({ page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl }) => {
    const a = { page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl };
    const fx = fxOf(a);
    const { page, flags } = fx;
    await as(fx);
    await openToday(page);
    const link = actionsCard(page).getByRole('link', { name: W.waiting, exact: true }).or(main(page).getByRole('link', { name: W.waiting, exact: true })).first();
    await expect(link).toHaveAttribute('href', '/hire/waiting');
    await link.click();
    await expect(page).toHaveURL(/\/hire\/waiting$/);
    await expect(h1(page)).toHaveText(W.waiting);
    await expect(draftCards(page)).toHaveCount(3);
    const got = await draftCards(page).evaluateAll((els) => els.map((el) => ({
      mark: (el.querySelector('.pp-agent-mark')?.textContent ?? '').replace(/[\s ]+/g, ' ').trim(),
      body: (el.querySelector('.pp-proposal__quote') as HTMLElement | null)?.innerText ?? '',
      markup: el.querySelectorAll('.pp-proposal__quote b, .pp-proposal__quote a').length,
    })));
    expect(got.map((c) => c.body), 'newest first, the body exactly as the server holds it').toEqual(order.map(bodyOf));
    expect(got.every((c) => c.mark === W.suggested), 'Suggested by Batsi on each').toBe(true);
    expect(got.map((c) => c.markup), 'the <b> and the link show as text').toEqual([0, 0, 0]);
    await expect(main(page).getByText(W.note, { exact: true })).toHaveCount(1);
    const last = await draftCards(page).last().boundingBox();
    const note = await main(page).getByText(W.note, { exact: true }).boundingBox();
    expect(note!.y, 'the note is below the cards').toBeGreaterThanOrEqual(last!.y + last!.height - 1);
    expect(flags!.draftReads.length).toBeGreaterThan(0);
  });

  test('AC-6 Edit and Decline only: no Approve, no send request; the candidate\'s email, ids, kind and status are nowhere on the page; no title without G-19', async ({ page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl }) => {
    const a = { page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl };
    const fx = fxOf(a);
    const { page, flags } = fx;
    await as(fx);
    await openWaiting(page);
    for (const id of order) expect(await cardButtons(card(page, id)), id).toEqual([W.decline, W.edit]);
    const html = await page.content();
    const text = await main(page).innerText();
    for (const d of seedDrafts()) {
      expect(html, 'the candidate\'s email').not.toContain(d.toEmail);
      expect(text).not.toContain(d.candidateId);
      expect(text, 'no title until G-19').not.toContain(d.title!);
    }
    for (const w of ['candidate_check_in', 'offer-expiry', 'DRAFT', 'DISMISSED', W.approve]) expect(text, `"${w}"`).not.toContain(w);
    expect(flags!.sends, 'no send request').toEqual([]);
  });

  test('AC-6 With G-19 in the answer, each card shows the server\'s title', async ({ page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl }) => {
    const a = { page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl };
    const fx = fxOf(a);
    const { page, flags } = fx;
    flags!.g19 = true;
    await as(fx);
    await openWaiting(page);
    const titles = await draftCards(page).locator('.pp-proposal__title').allInnerTexts();
    expect(titles.map(norm)).toEqual(order.map((id) => seedDrafts().find((d) => d.id === id)!.title!));
  });

  test('AC-6 The app holds no code that sends a draft: no /send call for drafts anywhere in pepla-web/src', async () => {
    const root = join(REPO, 'pepla-web', 'src');
    const files = (d: string): string[] => readdirSync(d).flatMap((n) => { const f = join(d, n); return statSync(f).isDirectory() ? files(f) : [f]; });
    const bad = files(root).filter((f) => /\.(ts|html)$/.test(f) && !f.endsWith('openapi.d.ts')).filter((f) => {
      const s = readFileSync(f, 'utf8');
      return /\/v1\/drafts/.test(s) && /\/send\b|['"`]send['"`]/.test(s);
    });
    expect(bad.map((f) => f.slice(root.length + 1)), 'files that read drafts and hold a send call').toEqual([]);
  });

  test('AC-6 Edit sends one PATCH with the new body and the card shows it; Save is off for a blank body and over 5000 characters, and nothing is sent', async ({ page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl }) => {
    const a = { page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl };
    const fx = fxOf(a);
    const { page, flags } = fx;
    await as(fx);
    await openWaiting(page);
    await btn(card(page, D.amahle), W.edit).click();
    const c = draftCards(page).filter({ has: page.locator('textarea') });
    await expect(c).toHaveCount(1);
    const box = c.locator('textarea');
    await expect(box).toHaveValue(bodyOf(D.amahle));
    for (const bad of ['   ', 'x'.repeat(5001)]) {
      await box.fill(bad);
      const v = await box.inputValue();
      const disabled = await btn(c, W.save).isDisabled();
      expect(disabled || (v.trim() !== '' && v.length <= 5000), `"${bad.slice(0, 5)}…" (${bad.length}): Save is off, or the box cannot hold it`).toBe(true);
      if (!disabled) await box.fill('   ');
      await expect(btn(c, W.save)).toBeDisabled();
    }
    expect(flags!.to('PATCH', /\/v1\/drafts\//), 'nothing sent').toEqual([]);
    const words = 'Hi Amahle, just checking in. Is there anything you need from us?';
    await box.fill(words);
    await btn(c, W.save).click();
    await expect(draftCards(page).filter({ hasText: words })).toHaveCount(1);
    const sent = flags!.to('PATCH', /\/v1\/drafts\//);
    expect(sent.map((x) => x.path)).toEqual([`/v1/drafts/${D.amahle}`]);
    expect(sent[0]!.body, 'the new body and nothing else').toEqual({ body: words });
    expect(flags!.draft(D.amahle).body).toBe(words);
    await expect(draftCards(page).locator('textarea')).toHaveCount(0);
  });

  for (const [code, status] of [['INVALID_BODY', 400], ['NOT_OPEN', 409]] as const) {
    test(`AC-6 A ${status} ${code} on Save keeps the card and shows the generic save-failed line`, async ({ page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl }) => {
    const a = { page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl };
      const fx = fxOf(a);
      const { page, flags } = fx;
      await as(fx);
      await openWaiting(page);
      flags!.refuse({ method: 'PATCH', path: /\/v1\/drafts\//, status, body: { error: 'x', code } });
      await btn(card(page, D.kagiso), W.edit).click();
      const c = draftCards(page).filter({ has: page.locator('textarea') });
      await c.locator('textarea').fill('Hi Kagiso, a short reminder about your offer.');
      await btn(c, W.save).click();
      await expect(main(page).getByText(W.saveFail, { exact: true })).toBeVisible();
      await expect(draftCards(page)).toHaveCount(3);
      expect(flags!.to('PATCH', /\/v1\/drafts\//).length, 'sent once').toBe(1);
    });
  }

  test('AC-6 Decline sends one request; the card leaves on the answer, not the click; no dialog', async ({ page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl }) => {
    const a = { page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl };
    const fx = fxOf(a);
    const { page, flags } = fx;
    await as(fx);
    await openWaiting(page);
    flags!.refuse({ method: 'POST', path: /\/dismiss$/, hold: true });
    await btn(card(page, D.lwazi), W.decline).click();
    await page.waitForTimeout(500);
    await expect(page.locator('[role="dialog"], [role="alertdialog"]').filter({ visible: true })).toHaveCount(0);
    await expect(draftCards(page), 'still there while the answer is on its way').toHaveCount(3);
    flags!.release();
    await expect(draftCards(page)).toHaveCount(2);
    expect(flags!.to('POST', /\/v1\/drafts\/[^/]+\/dismiss$/).map((x) => x.path)).toEqual([`/v1/drafts/${D.lwazi}/dismiss`]);
    expect(await main(page).innerText()).not.toContain(bodyOf(D.lwazi));
    expect(flags!.sends).toEqual([]);
  });

  test('AC-6 No open draft: Today has no "Waiting for you" link', async ({ page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl }) => {
    const a = { page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl };
    const fx = fxOf(a);
    const { page, flags } = fx;
    flags!.drafts = flags!.drafts.filter((d) => d.company !== 'A');
    await as(fx);
    await openToday(page);
    await expect(main(page).getByRole('link', { name: W.waiting, exact: true })).toHaveCount(0);
  });
});

// ================================================================ AC-7 Who (rule 9)
test.describe('AC-7 Who', () => {
  test.beforeEach(noBackendOnly);

  const OUT: Array<[string, Who]> = [
    ['an approver', P.approver], ['an Employee', P.employee], ['IT-only', P.itOnly], ['HR without the tick', P.hrNoTick], ['the tick without HR', P.tickOnly],
    ['an admin-only person', P.admin], ['a Recruiter of company B (Recruitment off)', P.recruiterB], ['a Recruiter of company C (nothing on)', P.recruiterC],
  ];
  for (const [label, who] of OUT) {
    test(`AC-7 ${label}: no section, no note, sent away from /hire/waiting and /hire/why, and no request of this card`, async ({ page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl }) => {
    const a = { page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl };
      const fx = fxOf(a);
      const { page } = fx;
      const errors = watchErrors(page);
      await signInAs(fx.signIn, fx.cognito, fx.modules, fx.hire, who);
      await expect(page).toHaveURL(who.lands!);
      await quiet(page);
      const text = await main(page).innerText();
      for (const w of SECTION_WORDS) expect(text, `no "${w}"`).not.toContain(w);
      for (const path of ['/hire/waiting', `/hire/why/${tileId(flag('overTime'))}`, '/hire/candidates/cand-bongani']) {
        await page.goto(path);
        await quiet(page);
        await expect(page, `${path} sends them away`).toHaveURL(who.lands!);
        await expect(notes(page)).toHaveCount(0);
      }
      expect(cardCalls(fx), 'no request of this card').toEqual([]);
      expect(errors).toEqual([]);
    });
  }

  test('AC-7 A hiring manager signs in to /hire/mine (NH-301 step B) and never sees the HR Today page or a Why page; a guest (nobody signed in) is sent to sign in; neither makes a request of this card', async ({ page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl }) => {
    const a = { page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl };
    const fx = fxOf(a);
    const { page } = fx;
    for (const path of ['/hire/waiting', `/hire/why/${tileId(flag('overTime'))}`]) {
      await page.goto(path);
      await expect(page).toHaveURL(/\/sign-in/);
    }
    await signInAs(fx.signIn, fx.cognito, fx.modules, fx.hire, P.manager);
    await expect(page).toHaveURL(/\/hire\/mine(\?.*)?$/);
    for (const path of ['/hire/waiting', `/hire/why/${tileId(flag('overTime'))}`]) {
      await page.goto(path);
      await expect(page, `${path} sends the manager to their own page`).toHaveURL(/\/hire\/mine(\?.*)?$/);
    }
    await quiet(page);
    // The page's own two lists (mine=true) are theirs; nothing else of this card is asked (no flags read, no list without mine).
    const lists = (fx.hire?.calls ?? []).filter((c) => c.method !== 'OPTIONS' && /\/v1\/candidates$/.test(c.path));
    expect(lists.filter((c) => c.query['mine'] !== 'true').map((c) => `${c.method} ${c.path}`), 'no list of this card').toEqual([]);
    // Child lock rec-ui-05.6 (NH-346 rule 1): the manager's own page now reads the manager's own tiles (no query) for My tasks; nothing else.
    const asked = (fx.flags?.requests ?? []).map((c) => `${c.method} ${c.path}${Object.keys(c.query).length ? '?' + new URLSearchParams(c.query).toString() : ''}`);
    expect(asked.filter((c) => c !== 'GET /v1/intelligence/tiles'), 'no request of the flags routes but the manager\'s own tiles read').toEqual([]);
  });
});

// ================================================================ AC-8 Company walk (rule 10)
test.describe('AC-8 Company walk', () => {
  test.beforeEach(noBackendOnly);

  const aNames = [...new Set([...FLAGS.map((f) => f.name), ...seedDrafts().filter((d) => d.company === 'A').map((d) => d.candidateName)])];
  const aBodies = seedDrafts().filter((d) => d.company === 'A').map((d) => d.body.slice(0, 30));
  async function noA(page: Page, where: string): Promise<void> {
    const html = await page.content();
    for (const n of [...aNames, ...FLAGS.map((f) => f.title).filter((t) => !t.startsWith('Over time')), ...aBodies]) expect(html, `${where}: "${n}" of company A`).not.toContain(n);
  }

  test('AC-8 Company B\'s Recruiter (Recruitment on) sees only B\'s flag and draft; A\'s tile id on /hire/why shows the not-found state', async ({ page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl }) => {
    const a = { page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl };
    const fx = fxOf(a);
    const { page, modules } = fx;
    modules!.answers.B = ['onboarding', 'recruitment'];
    await as(fx, P.recruiterB);
    await openToday(page);
    expect((await rowParts(page)).map((r) => r.meta)).toEqual([`${B_FLAG.name} · ${W.daysInStage(12)}`]);
    await noA(page, 'Today');
    for (const f of [flag('overTime'), flag('quiet')]) {
      await page.goto(`/hire/why/${tileId(f)}`);
      await expect(main(page).getByText(W.notFound, { exact: true })).toBeVisible();
      await noA(page, `/hire/why/${tileId(f)}`);
    }
    await page.goto('/hire/waiting');
    await expect(draftCards(page)).toHaveCount(1);
    await noA(page, 'Waiting for you');
  });

  test('AC-8 A\'s draft id on B\'s Edit and Decline: the server says not found, A\'s draft is unchanged, the card shows the generic failure line and nothing of A', async ({ page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl }) => {
    const a = { page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl };
    const fx = fxOf(a);
    const { page, modules, flags } = fx;
    modules!.answers.B = ['onboarding', 'recruitment'];
    flags!.plantedForB.push(D.amahle);
    await as(fx, P.recruiterB);
    await page.goto('/hire/waiting');
    await expect(draftCards(page)).toHaveCount(2);
    await btn(draftCards(page).filter({ hasText: 'a second check-in' }), W.edit).click();
    const planted = draftCards(page).filter({ has: page.locator('textarea') });
    await planted.locator('textarea').fill('Changed by company B.');
    await btn(planted, W.save).click();
    await expect(main(page).getByText(W.saveFail, { exact: true })).toBeVisible();
    await btn(planted, W.cancel).click();
    await btn(draftCards(page).filter({ hasText: 'a second check-in' }), W.decline).click();
    await quiet(page);
    const hits = flags!.calls.filter((c) => c.path.includes(D.amahle) && c.method !== 'OPTIONS');
    expect(hits.map((c) => `${c.method} ${c.status}`).sort()).toEqual(['PATCH 404', 'POST 404']);
    expect(flags!.draft(D.amahle).body, 'A\'s draft is unchanged').toBe(seedDrafts()[0]!.body);
    expect(flags!.draft(D.amahle).status).toBe('DRAFT');
    await noA(page, 'after the refusals');
  });

  test('AC-8 No request of this card carries a company id anywhere', async ({ page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl }) => {
    const a = { page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl };
    const fx = fxOf(a);
    const { page, flags, hire } = fx;
    await as(fx);
    await openToday(page);
    await openWhy(page, rows(page).first());
    await page.goto('/hire/candidates/cand-bongani');
    await expect(notes(page).first()).toBeVisible();
    await page.goto('/hire/waiting');
    await expect(draftCards(page).first()).toBeVisible();
    await btn(draftCards(page).first(), W.edit).click();
    await draftCards(page).first().locator('textarea').fill('Hi, a new line.');
    await btn(draftCards(page).first(), W.save).click();
    await expect(draftCards(page).filter({ hasText: 'Hi, a new line.' })).toHaveCount(1);
    const all = [...flags!.requests, ...hire!.calls.filter((c) => c.method !== 'OPTIONS')];
    expect(all.length).toBeGreaterThan(3);
    for (const c of all) expect(companyIdIn(c), `${c.method} ${c.path}`).toEqual([]);
    for (const c of all) expect(c.raw).not.toContain(COMPANY_ID.A);
  });

  test('AC-8 A signed in, the app\'s Sign out, B signed in with no reload: none of A\'s rows, notes or draft cards, while B\'s answers are on their way or after', async ({ page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl }) => {
    const a = { page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl };
    const fx = fxOf(a);
    const { page, signIn, cognito, modules, hire, flags } = fx;
    await as(fx);
    await openToday(page);
    await page.goto('/hire/candidates/cand-bongani');
    await expect(notes(page).first()).toBeVisible();
    await page.goto('/hire/waiting');
    await expect(draftCards(page).first()).toBeVisible();
    await page.goto('/hr');
    await expect(rows(page).first()).toBeVisible();
    await page.getByRole('button', { name: /^Your account/ }).click();
    await page.getByRole('menuitem', { name: 'Sign out', exact: true }).click();
    await expect(page).toHaveURL(/\/sign-in/);
    modules!.answers.B = ['onboarding', 'recruitment'];
    const who = P.recruiterB;
    if (cognito!.subOf(who.email) === undefined) cognito!.addAccount(who);
    modules!.assign(who.email, who.company);
    hire!.assign(who);
    flags!.assign(who);
    flags!.refuse({ method: 'GET', path: /\/v1\/intelligence\/tiles$/, hold: true });
    flags!.refuse({ method: 'GET', path: /\/v1\/drafts$/, hold: true });
    await signIn.signInAs(who);
    await expect(page).toHaveURL(who.lands!);
    await page.waitForTimeout(600);
    await noA(page, 'Today while B\'s answers are on their way');
    flags!.release();
    await expect(rows(page)).toHaveCount(1);
    await noA(page, 'Today after B\'s answers');
    // Inside the app, as the browser's Back button would: no reload.
    for (const path of ['/hire/candidates/cand-bongani', '/hire/waiting', `/hire/why/${tileId(flag('overTime'))}`]) {
      await page.evaluate((p) => { history.pushState({}, '', p); dispatchEvent(new PopStateEvent('popstate', { state: {} })); }, path);
      await page.waitForTimeout(600);
      await quiet(page);
      await noA(page, path);
    }
  });
});

// ================================================================ AC-9 No model (rule 11)
test.describe('AC-9 No model', () => {
  test.beforeEach(noBackendOnly);

  test('AC-9 Today, Why, the note, Waiting for you with an edit and a decline: no call to a model host or Ask Batsi\'s chat route', async ({ page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl }) => {
    const a = { page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl };
    const fx = fxOf(a);
    const { page, flags } = fx;
    const seen: string[] = [];
    page.on('request', (r) => { const u = new URL(r.url()); if (/bedrock|anthropic|openai|generativelanguage/.test(u.hostname) || /ai-chat|\/chat(\/|$)/.test(u.pathname)) seen.push(r.url()); });
    await as(fx);
    await openToday(page);
    await openWhy(page, rows(page).first());
    await page.goto('/hire/candidates/cand-bongani');
    await expect(notes(page).first()).toBeVisible();
    await page.goto('/hire/waiting');
    await btn(draftCards(page).first(), W.edit).click();
    await draftCards(page).first().locator('textarea').fill('Hi, a new line.');
    await btn(draftCards(page).first(), W.save).click();
    await btn(draftCards(page).last(), W.decline).click();
    await expect(draftCards(page)).toHaveCount(2);
    expect(seen).toEqual([]);
    expect(flags!.modelCalls).toEqual([]);
  });
});

// ================================================================ AC-10 Phone (rule 12)
test.describe('AC-10 Phone', () => {
  test.beforeEach(noBackendOnly);
  test.beforeEach(() => phoneOnly('the criterion is the 390 wide screen'));

  test('AC-10 At 390: the section, every row and its button, the Why page, the Batsi note, the draft cards and their buttons (and the edit box) are visible, not under the top bar, no sideways scroll', async ({ page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl }) => {
    const a = { page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl };
    const fx = fxOf(a);
    const { page } = fx;
    await as(fx);
    await openToday(page);
    await viewAll(page, FLAGS.length);
    await reachable(page, 'Today with every row');
    await control(rowOf(page, flag('overTime')), W.why).click();
    await expect(h1(page)).toHaveText(W.why);
    await reachable(page, 'the Why page');
    await page.goto('/hire/candidates/cand-bongani');
    await expect(notes(page).first()).toBeVisible();
    await reachable(page, 'the Overview with two notes');
    await page.goto('/hire/waiting');
    await expect(draftCards(page).first()).toBeVisible();
    await reachable(page, 'Waiting for you');
    await btn(draftCards(page).first(), W.edit).click();
    await expect(draftCards(page).locator('textarea')).toHaveCount(1);
    await reachable(page, 'Waiting for you, editing');
  });
});

// ================================================================ AC-11 Kit match and words
test.describe('AC-11 Kit match and words', () => {
  test.beforeEach(noBackendOnly);

  const DS = join(__dirname, '..', '..', 'src', 'styles', 'design-system');
  const known = (): Set<string> => new Set(['components.css', 'tokens/base.css'].flatMap((f) => readFileSync(join(DS, f), 'utf8').match(/\.pp-[a-z0-9_-]+/g) ?? []).map((c: string) => c.slice(1)));
  const kit = (name: string) => (KIT.screens as Record<string, Record<string, readonly string[]>>)[phone() ? `${name} (phone)` : name]!;
  // Layout helpers; and parts this card does not build: due words (L-3), More actions (U-14), Approve (U-12), the stage links (D-T-05.7).
  const SKIP = [/^pp-gap-/, /^pp-inline/, /^pp-stack/, /^pp-columns/, /--inline$/, /^pp-blanket--end$/, /^pp-text(--|$)/, /^pp-app-shell/, /^pp-page-header/];
  async function classesOf(scope: Locator): Promise<Set<string>> {
    return new Set(await scope.evaluate((root) => [...new Set([root, ...root.querySelectorAll('*')].flatMap((el) => [...el.classList]).filter((c) => c.startsWith('pp-')))]));
  }
  const missing = (list: readonly string[] | undefined, have: Set<string>, extra: RegExp[] = []) => (list ?? []).filter((c) => !have.has(c) && ![...SKIP, ...extra].some((re) => re.test(c)));
  async function onlyPp(page: Page, where: string): Promise<void> {
    const have = known();
    const found = await main(page).evaluate((el) => ({
      classes: [...new Set([el, ...el.querySelectorAll('*')].flatMap((e) => [...e.classList]).filter((c) => c.startsWith('pp-')))],
      other: [...new Set([...el.querySelectorAll('*')].flatMap((e) => [...e.classList]).filter((c) => !/^(pp-|ng-|lucide)/.test(c)))],
      styled: [...el.querySelectorAll('[style]')].filter((e) => !/^(--[\w-]+:[^;]*;?\s*)+$/.test(e.getAttribute('style') ?? '')).map((e) => e.tagName.toLowerCase()),
    }));
    expect(found.classes.filter((c) => !have.has(c)), `${where}: every pp-* class exists in the design system`).toEqual([]);
    expect(found.other, `${where}: no class outside the design system`).toEqual([]);
    expect(found.styled, `${where}: no style attribute that sets a look`).toEqual([]);
  }
  async function noNever(page: Page, where: string): Promise<void> {
    const text = await main(page).innerText();
    expect(text, `${where}: a word that may never show`).not.toMatch(NEVER);
  }

  test('AC-11 The app stays synced at the design system ref the kit capture names', async () => {
    const sync = JSON.parse(readFileSync(join(DS, 'sync.json'), 'utf8')) as { ref: string };
    expect(sync.ref, 'a design system change needs these structures captured again (a child lock)').toBe(KIT.syncRef);
    expect(KIT.ref).toBe('6f590331e17787484c7a3ed96b6043f6ac92d55f');
  });

  test('AC-11 Today\'s section matches the kit Dashboard: the stats, My actions today, a Batsi row and Pipeline; their words; only design system parts', async ({ page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl }) => {
    const a = { page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl };
    const fx = fxOf(a);
    const { page } = fx;
    await as(fx);
    await openToday(page);
    const k = kit('Dashboard');
    const statRow = main(page).locator('.pp-stat-row').filter({ has: page.locator('.pp-stat__label', { hasText: new RegExp(`^\\s*${W.active}\\s*$`) }) }).first();
    expect(missing(k['stats'], await classesOf(statRow), [/^pp-stat$/]), 'stats').toEqual([]);
    const statWords = norm(await statRow.innerText());
    for (const w of [W.overdue, W.overdueMeta, W.dueSoon, W.dueSoonMeta, W.active]) expect(statWords).toContain(w);
    expect(missing(k['actions'], await classesOf(actionsCard(page)), [/^pp-lozenge/, /^pp-button--icon$/, /^pp-button--subtle$/]), 'My actions today').toEqual([]);
    expect(missing(k['row'], await classesOf(rows(page).first()), [/^pp-lozenge/, /^pp-button--icon$/, /^pp-button--subtle$/]), 'a Batsi row').toEqual([]);
    if (k['pipeline']) expect(missing(k['pipeline'], await classesOf(pipelineCard(page)), [/^pp-link$/]), 'Pipeline').toEqual([]);
    await expect(main(page).locator(`.pp-proposal-list[role="list"][aria-label="${W.actions}"]`)).toHaveCount(1);
    await onlyPp(page, 'Today');
    await noNever(page, 'Today');
  });

  test('AC-11 Why matches the kit "Why this flag" (the drawer on desktop, the page on the phone); the Batsi note matches the kit Candidate: overview note', async ({ page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl }) => {
    const a = { page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl };
    const fx = fxOf(a);
    const { page } = fx;
    await as(fx);
    await openToday(page);
    const where = await openWhy(page, rowOf(page, flag('overTime')));
    const k = kit('Why this flag');
    if (phone()) expect(missing(k['main'], await classesOf(main(page))), 'the Why page').toEqual([]);
    else expect(missing(k['overlay'], await classesOf(page.locator('.pp-drawer').filter({ has: where }).or(where).first()), [/^pp-blanket/]), 'the Why drawer').toEqual([]);
    await expect(where.locator('.pp-config-version')).toHaveCount(1);
    await noNever(page, 'Why');
    await page.goto('/hire/candidates/cand-bongani');
    await expect(notes(page).first()).toBeVisible();
    expect(missing(kit('Candidate: overview')['note'], await classesOf(notes(page).first())), 'the Batsi note').toEqual([]);
    await onlyPp(page, 'the Overview');
  });

  test('AC-11 Waiting for you matches the kit "Proposals waiting": the draft card and the note; only design system parts; no word that may never show', async ({ page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl }) => {
    const a = { page: _pg, signIn: _si, cognito: _co, modules: _mo, hire: _hi, flags: _fl };
    const fx = fxOf(a);
    const { page } = fx;
    await as(fx);
    await page.goto('/hire/waiting');
    await expect(draftCards(page).first()).toBeVisible();
    const k = kit('Proposals waiting');
    // The card's title waits for G-19 (rule 7, F-6): without it the card has no pp-proposal__title.
    expect(missing(k['card'], await classesOf(draftCards(page).first()), [/^pp-proposal__title$/]), 'a draft card').toEqual([]);
    expect(missing(k['note'], await classesOf(main(page).getByText(W.note, { exact: true }))), 'the note').toEqual([]);
    await onlyPp(page, 'Waiting for you');
    await noNever(page, 'Waiting for you');
  });
});

// ================================================================ AC-12 pepla-dev
test.describe('AC-12 pepla-dev', () => {
  const ids = JSON.parse(readFileSync(join(__dirname, 'support', 'rec-ui-05', 'dev-ids.json'), 'utf8')) as Record<string, string>;

  test('AC-12 The dev seed puts back one open check-in draft per width, tagged as seed, for the candidates dev-ids.json names (text check)', async () => {
    test.skip(ON_DEV, 'A text check of the repository: the no-backend run.');
    const seed = read('scripts', 'ci', 'seed-dev.py');
    expect(seed, 'the seed reads support/rec-ui-05/dev-ids.json').toMatch(/"rec-ui-05"\s*\/\s*"dev-ids\.json"/);
    const fn = /def seed_rec_ui05\([\s\S]*?(?=\ndef )/.exec(seed)?.[0] ?? '';
    expect(fn, 'a seed_rec_ui05 function').not.toBe('');
    for (const k of ['draftDesktop', 'draftPhone', 'draftBodyDesktop', 'draftBodyPhone']) expect(fn, `it writes ${k}`).toContain(`"${k}"`);
    expect(fn, 'an open draft row').toMatch(/"status":\s*\{"S":\s*"DRAFT"\}/);
    expect(fn, 'of kind candidate_check_in').toContain('candidate_check_in');
    expect(fn, 'tagged as seed').toContain('SEED_TAG');
    expect(seed, 'and the seed runs it').toMatch(/\n\s+seed_rec_ui05\(/);
  });

  test('AC-12 @pepla-dev The founding Recruiter sees the seeded overdue row and its Why; the seeded quiet candidate\'s row; edits the seeded draft once (read back); B\'s login sees none of A\'s', async ({ page, signIn, hr }, testInfo) => {
    test.skip(!ON_DEV, 'pepla-dev only: the no-backend run covers this in AC-1 to AC-11.');
    test.setTimeout(6 * 60_000);
    const desk = testInfo.project.name === 'desktop-1280';
    const env = (k: string) => process.env[k] ?? '';
    const b = { email: env('E2E_HR_B_EMAIL'), password: env('E2E_HR_B_PASSWORD') };
    expect(b.email && b.password, 'company B\'s HR test login is set').toBeTruthy();
    const draftName = `${ids['draftFirstName']} ${desk ? ids['draftLastNameDesktop'] : ids['draftLastNamePhone']}`;
    await signIn.open();
    await signIn.signInAs(hr);
    await expect(page).toHaveURL('/hr');
    await expect(rows(page).first()).toBeVisible({ timeout: 30_000 });
    const all = actionsCard(page).locator('a, button').filter({ hasText: /^\s*View all \d+\s*$/ });
    if (await all.count()) await all.first().click();
    const overdue = rows(page).filter({ hasText: ids['overdueTitle']! }).filter({ hasText: 'Rec09 Seed-overdue' }).first();
    await expect(overdue, 'the seeded overdue candidate\'s row with its approved title').toBeVisible();
    const where = await openWhy(page, overdue);
    const got = await whyParts(page, where);
    // Child lock rec-ui-05.2: the time flag now explains itself: the Rule is P-1 with the Applied limit, the last row the Time limits version.
    const rule = got.pairs.find(([k]) => k === W.rule);
    expect(rule, 'a Rule row').toBeTruthy();
    expect(rule![1]).toMatch(/^Applied time limit: \d+ (day|days|hour|hours)$/);
    expect(got.pairs.at(-1)).toEqual(['Time limits', expect.stringMatching(/^Version \d+$/)]);
    await page.goto('/hr');
    await expect(rows(page).first()).toBeVisible({ timeout: 30_000 });
    if (await all.count()) await all.first().click();
    const quietRow = rows(page).filter({ hasText: / has gone quiet$|has gone quiet/ }).filter({ hasText: /No contact for \d+ days/ });
    await expect(quietRow.first(), 'a seeded quiet candidate (REC-17 seed)').toBeVisible();
    await page.goto('/hire/waiting');
    const card = draftCards(page).filter({ hasText: ids[desk ? 'draftBodyDesktop' : 'draftBodyPhone']! }).first();
    await expect(card).toBeVisible();
    const words = `Hi there, a short check-in (${testInfo.project.name} ${Date.now()}).`;
    await btn(card, W.edit).click();
    await card.locator('textarea').fill(words);
    const saved = page.waitForResponse((r) => r.request().method() === 'PATCH' && /\/v1\/drafts\//.test(new URL(r.url()).pathname));
    await btn(card, W.save).click();
    expect((await saved).status(), 'the draft is saved').toBe(200);
    await page.reload();
    await expect(draftCards(page).filter({ hasText: words }), 'read back from the server').toHaveCount(1);
    expect(draftName.length).toBeGreaterThan(0);
    const { forgetSignIn } = await import('./support/sign-in-again');
    await forgetSignIn(page);
    await signIn.open();
    await signIn.signInAs(b);
    await expect(page).toHaveURL('/hr');
    await quiet(page);
    const html = await page.content();
    for (const n of ['Rec09 Seed-overdue', draftName, words]) expect(html, `B sees "${n}"`).not.toContain(n);
    await page.goto('/hire/waiting');
    await quiet(page);
    expect(await page.content()).not.toContain(words);
  });
});

// The seeded world is built from FLAGS and the drafts; MARKUP_BODY is Kagiso's (AC-6 shows it as text).
void MARKUP_BODY;
