import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Locator, Page, Request } from '@playwright/test';
import { ON_DEV } from './support/fixtures';
import { enter, quiet, type Who } from './support/rec-ui/harness';
import { KIT } from './support/rec-ui-05/kit';
import {
  B_FLAG, FLAGS, NEVER, P, SIGNAL_WORDS, W, control, expect, flag, linePairs, main, norm, rowParts, rows, ruleTile, test, tileId, whyDrawer,
  type Facts, type Flag, type FlagsFake,
} from './support/rec-ui-05/flags-fake';

/**
 * REC-UI-05.2 · Why Batsi flagged this: the time flags explain themselves, screen part (Jira NH-331, amber). Lock
 * acceptance-lock/rec-ui-05.2, a child lock of rec-ui-05 built on rec-09.8 (the server part) and rec-ui-05.1 (NH-330).
 * Spec: onboarding-cards/specs/REC-UI-05.2.md rules R-2 to R-7, screen AC-1 to AC-13 and pepla-dev AC-14 to AC-16, with the spec
 * check's fixes F-1 to F-3. Words: P-1 and P-4 (Iggie, 1 Dec 2026 13:57 SAST), kit and existing screen words; nothing else.
 *
 * The changed lines of rec-ui-05.spec.ts and support/rec-ui-05/flags-fake.ts are listed in cards/rec-ui-05.2.md. Where the spec is
 * silent, that file says what these tests take (D-T-05.2.n); the builder builds exactly that.
 *
 * Every test runs at 1280 and 390 wide unless it says why not, on REC-UI-05's fakes (page time 19 Nov 2026 10:00 in Johannesburg).
 * AC-14 to AC-16 run on pepla-dev only and are judged after merge and deploy. Nothing here calls Bedrock or any paid AI.
 */

const REPO = join(__dirname, '..', '..', '..');
const read = (...p: string[]) => readFileSync(join(REPO, ...p), 'utf8');
const phone = () => test.info().project.name === 'phone-390';
const noBackendOnly = () => test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the fake API.');
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const NOW = Date.UTC(2026, 10, 19, 8, 0, 0); // the harness's page time: Thu 19 Nov 2026 10:00 in Johannesburg
const DAY = 86_400_000;
const HOUR = 3_600_000;
const iso = (ms: number) => new Date(ms).toISOString();

// ---------------------------------------------------------------- the approved words (spec "Words"; nothing else is written here)
const STAGE_WORD: Record<string, string> = { APPLIED: 'Applied', SCREENING: 'Screening', INTERVIEW: 'Interview', OFFER: 'Offer' };
/** The Time limits page's own rule (settings-base.ts asTime, D-RUI-05.2.3), written out again here, never imported from the app. */
const limitWords = (h: number) => (h % 24 === 0 ? `${h / 24} ${h === 24 ? 'day' : 'days'}` : `${h} ${h === 1 ? 'hour' : 'hours'}`);
/** P-1, Over time. */
const p1 = (stage: string, h: number) => `${stage} time limit: ${limitWords(h)}`;
/** P-4, Waiting too long. */
const p4 = (stage: string, h: number) => `Flagged at three quarters of the ${stage} time limit (${limitWords(h)})`;
const LIMITS = 'Time limits';
const version = (n: number) => `Version ${n}`;
/** The day rule D-RUI-02.14. */
const inStage = (n: number) => `${n} ${n === 1 ? 'day' : 'days'} in stage`;
const overdueBy = (n: number) => `Overdue by ${n} ${n === 1 ? 'day' : 'days'}`;
const TITLE = { 'RULE-SLA-001': (s: string) => `Over time in ${s}`, 'RULE-SLA-002': (s: string) => `Waiting too long in ${s}` } as const;
type TimeRule = keyof typeof TITLE;
/** What judge() puts in signals_seen for each time rule: only the condition's signal. */
const STATUS: Record<TimeRule, string> = { 'RULE-SLA-001': 'BREACHED', 'RULE-SLA-002': 'AT_RISK' };
/** Words that may never be on a Why panel or a row of a time flag (AC-9, R-5). */
const KEY_NAMES = /\b(daysInStage|limitHours|limitVersion|dueAt|enteredStageOn|facts|rule_version|signals_seen)\b/;
const STAGE_CODES = /\b(APPLIED|SCREENING|INTERVIEW|OFFER|HIRED|NOT_HIRED)\b/;
const ADVICE = /\b(risk|reject|recommend|consider|score)/i;
const BAD_FILL = /\b(Unknown|undefined|null|NaN)\b|\b0 hours\b|\b0 days\)|: 0 days\b/;

// ---------------------------------------------------------------- page helpers
const h1 = (page: Page): Locator => page.locator('main h1').first();
const notes = (page: Page): Locator => main(page).locator('.pp-section-message--agent');
const actionsCard = (page: Page): Locator => main(page).locator('.pp-card').filter({ has: page.getByRole('heading', { name: W.actions, exact: true }) }).first();
const rowOf = (page: Page, title: string, name?: string): Locator => {
  let r = rows(page).filter({ has: page.locator('.pp-proposal__title', { hasText: new RegExp(`^\\s*${esc(title)}\\s*$`) }) });
  if (name) r = r.filter({ hasText: name });
  return r.first();
};

type Fakes = { signIn: Parameters<typeof enter>[1]; cognito: Parameters<typeof enter>[2]; modules: Parameters<typeof enter>[3]; hire: Parameters<typeof enter>[4] };
async function as(page: Page, f: Fakes, who: Who = P.recruiter): Promise<void> {
  await enter(page, f.signIn, f.cognito, f.modules, f.hire, who);
}
async function openToday(page: Page): Promise<void> {
  if (!/\/hr$/.test(new URL(page.url()).pathname)) await page.goto('/hr');
  await expect(h1(page)).toBeVisible();
  await expect(rows(page).first()).toBeVisible();
  await quiet(page);
}
async function viewAllIfThere(page: Page): Promise<void> {
  const all = actionsCard(page).locator('a, button').filter({ hasText: /^\s*View all \d+\s*$/ });
  if (await all.count()) {
    const n = Number(/\d+/.exec(await all.first().innerText())![0]);
    await all.first().click();
    await expect(rows(page)).toHaveCount(n);
  }
}
/** The Why drawer (desktop) or the Why page (phone), opened from the Why link in this scope. */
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
/** /hire/why/{id} opened directly: the full page at both widths. */
async function whyPage(page: Page, id: string): Promise<Locator> {
  await page.goto(`/hire/why/${id}`);
  await expect(h1(page)).toHaveText(W.why);
  await expect(main(page).locator('dl').first()).toBeVisible();
  return main(page);
}
/** The sub-title and the pairs, each dd's lines joined by a new line (linePairs). */
async function whyParts(page: Page, where: Locator, asPage: boolean): Promise<{ sub: string; pairs: Array<[string, string]> }> {
  const sub = asPage
    ? norm(await main(page).locator('.pp-page-header__description').first().innerText())
    : norm(await where.locator('.pp-drawer__description').first().innerText());
  return { sub, pairs: await linePairs(where.locator('dl').first()) };
}
/** The boxes of the lines of the "What it saw" dd (same reading of lines as linePairs), and whether any dd is empty. */
async function sawLineBoxes(where: Locator): Promise<Array<{ text: string; top: number; bottom: number; left: number; right: number }>> {
  return where.locator('dl').first().evaluate((el, saw) => {
    const n = (s: string | null) => (s ?? '').replace(/[\s ]+/g, ' ').trim();
    const dts = [...el.children].filter((c) => c.tagName === 'DT');
    const dt = dts.find((d) => n(d.textContent) === saw);
    let dd = dt?.nextElementSibling ?? null;
    while (dd && dd.tagName !== 'DD') dd = dd.nextElementSibling;
    if (!dd) return [];
    let at: Element = dd;
    for (;;) {
      const kids = [...at.childNodes].filter((c) => c.nodeType === Node.ELEMENT_NODE || (c.nodeType === Node.TEXT_NODE && n(c.textContent) !== ''));
      if (kids.length === 1 && kids[0]!.nodeType === Node.ELEMENT_NODE && ['DIV', 'P'].includes((kids[0] as Element).tagName) && (kids[0] as Element).children.length > 1) { at = kids[0] as Element; continue; }
      return kids.filter((c) => n(c.textContent) !== '').map((c) => {
        const r = c.nodeType === Node.ELEMENT_NODE ? (c as Element).getBoundingClientRect() : (() => { const g = document.createRange(); g.selectNodeContents(c); return g.getBoundingClientRect(); })();
        return { text: n(c.textContent), top: r.top, bottom: r.bottom, left: r.left, right: r.right };
      });
    }
  }, W.saw);
}
/** No dd is empty and no dd holds a filler word. */
async function noEmptyRow(where: Locator, what: string): Promise<void> {
  const dds = await where.locator('dl').first().locator('dd').evaluateAll((els) => els.map((e) => (e.textContent ?? '').replace(/[\s ]+/g, ' ').trim()));
  expect(dds.filter((t) => t === ''), `${what}: no empty dd`).toEqual([]);
  const text = await where.locator('dl').first().innerText();
  expect(text, `${what}: no filler for a missing part`).not.toMatch(BAD_FILL);
}

/** A time tile as rec-09.8's server sends it: the rule's own status in signals_seen and, when given, `facts`. */
function timeTile(cand: string, name: string, rule: TimeRule, stage: string, facts?: Facts, seen?: Array<{ signal: string; value: unknown }>, ruleVersion = 4) {
  return ruleTile('A', cand, name, rule, TITLE[rule](STAGE_WORD[stage] ?? stage), stage, seen ?? [{ signal: 'SLA_STATUS', value: STATUS[rule] }], ruleVersion, undefined, facts);
}
/** Facts for a candidate who entered `stage` `days` days before the page time, with a limit of `hours`. */
function factsFor(stage: string, days: number, hours: number, v: number): Facts {
  const entered = NOW - days * DAY;
  return { stage, daysInStage: days, enteredStageOn: iso(entered + 2 * HOUR).slice(0, 10), limitHours: hours, dueAt: iso(entered + hours * HOUR), limitVersion: v };
}

// ================================================================ AC-1 Today row meta from facts (R-2)
test.describe('AC-1 Today row meta from facts', () => {
  test.beforeEach(noBackendOnly);

  test('AC-1 The day count of a time row comes from facts.daysInStage (9 days, 1 day, 0 days); a time tile with the number only in signals_seen shows name and stage; quiet rows unchanged', async ({ page, signIn, cognito, modules, hire, flags }) => {
    const f = flags as FlagsFake;
    const quietFlag = flag('quiet');
    const quietTile = f.tiles.find((t) => t.id === tileId(quietFlag))!;
    f.tiles = [
      timeTile('cand-bongani', 'Bongani Mthembu', 'RULE-SLA-001', 'INTERVIEW', factsFor('INTERVIEW', 9, 96, 3)),
      timeTile('cand-tendai', 'Tendai Ncube', 'RULE-SLA-002', 'INTERVIEW', factsFor('INTERVIEW', 1, 32, 3)),
      timeTile('cand-s3', 'Vusi Naidoo', 'RULE-SLA-001', 'INTERVIEW', { ...factsFor('INTERVIEW', 0, 12, 3) }),
      // The old field only: the server never sends it, and the screen no longer reads it (R-2.2, D-RUI-05.2.7).
      timeTile('cand-ayanda', 'Ayanda Mkhize', 'RULE-SLA-002', 'SCREENING', undefined, [{ signal: 'SLA_STATUS', value: 'AT_RISK' }, { signal: 'DAYS_IN_CURRENT_STAGE', value: 9 }]),
      quietTile,
    ];
    await as(page, { signIn, cognito, modules, hire });
    await openToday(page);
    await expect(rows(page)).toHaveCount(5);
    expect((await rowParts(page)).map((r) => r.meta)).toEqual([
      'Bongani Mthembu · 9 days in stage',
      'Tendai Ncube · 1 day in stage',
      'Vusi Naidoo · 0 days in stage',
      'Ayanda Mkhize · Screening',
      quietFlag.meta,
    ]);
    // The same tile's Why: no "What it saw" from the old field (R-4: a time tile with no facts shows what it shows today without a number).
    const where = await openWhy(page, rowOf(page, 'Waiting too long in Screening'));
    const got = await whyParts(page, where, phone());
    expect(got.pairs).toEqual([[W.rule, 'Waiting too long in Screening'], [W.settings, W.version(4)]]);
  });
});

// ================================================================ AC-2 Over time Why (R-3)
test.describe('AC-2 Over time Why', () => {
  test.beforeEach(noBackendOnly);

  test('AC-2 Over time with facts: What it saw (two lines, the second under the first), Rule = P-1 with the limit, Time limits / Version 3; the flag title only as the sub-title', async ({ page, signIn, cognito, modules, hire }) => {
    const f = flag('overTime');
    await as(page, { signIn, cognito, modules, hire });
    await openToday(page);
    const where = await openWhy(page, rowOf(page, f.title));
    const got = await whyParts(page, where, phone());
    expect(got.sub, 'the sub-title is the flag title').toBe(f.title);
    expect(got.pairs).toEqual([
      [W.saw, `Bongani Mthembu · Interview · ${inStage(9)}\n${overdueBy(5)}`],
      [W.rule, p1('Interview', 96)],
      [LIMITS, version(3)],
    ]);
    expect(got.pairs).toEqual(f.rows);
    const lines = await sawLineBoxes(where);
    expect(lines.map((l) => l.text)).toEqual([`Bongani Mthembu · Interview · ${inStage(9)}`, overdueBy(5)]);
    expect(lines[1]!.top, 'the Overdue line sits under the first line').toBeGreaterThanOrEqual(lines[0]!.bottom - 1);
    // The title shows once in the panel: as its sub-title, never in a row.
    const text = norm(await where.innerText());
    expect(text.split(f.title).length - 1, 'the flag title shows once (the sub-title)').toBe(1);
    await expect(where.locator('dl').first().getByText(f.title)).toHaveCount(0);
    await expect(where.locator('dl').first().getByText(W.settings)).toHaveCount(0);
    await noEmptyRow(where, 'Over time');
  });
});

// ================================================================ AC-3 The Overdue line (R-3.1, F-1)
test.describe('AC-3 The Overdue line', () => {
  test.beforeEach(noBackendOnly);

  // [what, dueAt, the second line or null]. Page time 19 Nov 2026 08:00 UTC = 10:00 SAST.
  const CASES: Array<[string, string, string | null]> = [
    ['due 1 SAST day ago', '2026-11-18T08:00:00.000Z', overdueBy(1)],
    ['due earlier today (SAST)', '2026-11-19T05:00:00.000Z', 'Overdue'],
    ['due 23:30 UTC on 17 Nov = 18 Nov 01:30 SAST', '2026-11-17T23:30:00.000Z', overdueBy(1)],
    ['due 22:30 UTC on 18 Nov = 19 Nov 00:30 SAST', '2026-11-18T22:30:00.000Z', 'Overdue'],
    ['due 21:59 UTC on 17 Nov = 17 Nov 23:59 SAST', '2026-11-17T21:59:00.000Z', overdueBy(2)],
    ['due later today (a fake that breaks the server\'s guard)', '2026-11-19T09:00:00.000Z', null],
    ['due in six days (a fake that breaks the server\'s guard)', '2026-11-25T08:00:00.000Z', null],
  ];

  test('AC-3 Overdue by n days counts SAST calendar days to the due day; "Overdue" under a day; never "Overdue by 0 days"; a due time later than now has no Overdue line', async ({ page, signIn, cognito, modules, hire, flags }) => {
    await as(page, { signIn, cognito, modules, hire });
    for (const [what, dueAt, line] of CASES) {
      const facts: Facts = { ...flag('overTime').facts!, dueAt };
      flags!.tiles = [timeTile('cand-bongani', 'Bongani Mthembu', 'RULE-SLA-001', 'INTERVIEW', facts)];
      const where = await whyPage(page, `tile-cand-bongani-RULE-SLA-001`);
      const got = await whyParts(page, where, true);
      const first = `Bongani Mthembu · Interview · ${inStage(9)}`;
      expect(got.pairs, what).toEqual([[W.saw, line ? `${first}\n${line}` : first], [W.rule, p1('Interview', 96)], [LIMITS, version(3)]]);
      expect(await where.innerText(), `${what}: never "Overdue by 0"`).not.toMatch(/Overdue by 0\b/);
      if (!line) expect(await where.innerText(), `${what}: no Overdue word`).not.toMatch(/Overdue/);
    }
  });
});

// ================================================================ AC-4 Waiting too long Why (R-3)
test.describe('AC-4 Waiting too long Why', () => {
  test.beforeEach(noBackendOnly);

  test('AC-4 Waiting too long with facts: What it saw one line, Rule = P-4 with the limit, Time limits / Version 5; no Overdue anywhere in the panel', async ({ page, signIn, cognito, modules, hire }) => {
    const f = flag('waiting');
    await as(page, { signIn, cognito, modules, hire });
    await openToday(page);
    await viewAllIfThere(page);
    const where = await openWhy(page, rowOf(page, f.title));
    const got = await whyParts(page, where, phone());
    expect(got.sub).toBe(f.title);
    expect(got.pairs).toEqual([
      [W.saw, `Ayanda Mkhize · Screening · ${inStage(6)}`],
      [W.rule, p4('Screening', 192)],
      [LIMITS, version(5)],
    ]);
    expect(got.pairs).toEqual(f.rows);
    expect(await where.innerText()).not.toMatch(/Overdue/);
    await noEmptyRow(where, 'Waiting too long');
  });

  test('AC-4 Waiting too long with a due time already passed still has no Overdue line (the second line is for Over time only)', async ({ page, signIn, cognito, modules, hire, flags }) => {
    flags!.tiles = [timeTile('cand-ayanda', 'Ayanda Mkhize', 'RULE-SLA-002', 'SCREENING', { ...flag('waiting').facts!, dueAt: '2026-11-16T08:00:00.000Z' })];
    await as(page, { signIn, cognito, modules, hire });
    const where = await whyPage(page, 'tile-cand-ayanda-RULE-SLA-002');
    expect((await whyParts(page, where, true)).pairs).toEqual(flag('waiting').rows);
    expect(await where.innerText()).not.toMatch(/Overdue/);
  });
});

// ================================================================ AC-5 Limit words (R-3.2, D-RUI-05.2.3)
test.describe('AC-5 Limit words', () => {
  test.beforeEach(noBackendOnly);

  test('AC-5 The limit reads as the Time limits page shows it: 24 = "1 day", 36 = "36 hours", 1 = "1 hour", 48 = "2 days", in P-1 and in P-4', async ({ page, signIn, cognito, modules, hire, flags }) => {
    await as(page, { signIn, cognito, modules, hire });
    const want: Array<[number, string]> = [[24, '1 day'], [36, '36 hours'], [1, '1 hour'], [48, '2 days']];
    for (const [hours, words] of want) {
      for (const rule of ['RULE-SLA-001', 'RULE-SLA-002'] as TimeRule[]) {
        const facts: Facts = { stage: 'INTERVIEW', daysInStage: 3, limitHours: hours, limitVersion: 2, ...(rule === 'RULE-SLA-001' ? { dueAt: '2026-11-17T08:00:00.000Z' } : {}) };
        flags!.tiles = [timeTile('cand-tendai', 'Tendai Ncube', rule, 'INTERVIEW', facts)];
        const where = await whyPage(page, `tile-cand-tendai-${rule}`);
        const got = await whyParts(page, where, true);
        const ruleRow = got.pairs.find(([k]) => k === W.rule);
        const expected = rule === 'RULE-SLA-001' ? `Interview time limit: ${words}` : `Flagged at three quarters of the Interview time limit (${words})`;
        expect(ruleRow, `${rule}, ${hours} hours`).toEqual([W.rule, expected]);
      }
    }
  });
});

// ================================================================ AC-6 Missing parts drop out (R-3.4)
test.describe('AC-6 Missing parts drop out', () => {
  test.beforeEach(noBackendOnly);

  test('AC-6 Each of stage (or an unknown stage code), limitHours, limitVersion and dueAt missing removes only its row or line; with every field missing the panel is as today', async ({ page, signIn, cognito, modules, hire, flags }) => {
    const full = flag('overTime').facts!;
    const saw1 = `Bongani Mthembu · Interview · ${inStage(9)}`;
    const drop = (k: keyof Facts): Facts => { const c = { ...full }; delete c[k]; return c; };
    const CASES: Array<[string, Facts, Array<[string, string]>]> = [
      ['no stage', drop('stage'), [[W.saw, `${saw1}\n${overdueBy(5)}`], [LIMITS, version(3)]]],
      ['an unknown stage code', { ...full, stage: 'PANEL_ROOM' }, [[W.saw, `${saw1}\n${overdueBy(5)}`], [LIMITS, version(3)]]],
      ['no limitHours', drop('limitHours'), [[W.saw, `${saw1}\n${overdueBy(5)}`], [LIMITS, version(3)]]],
      ['no limitVersion', drop('limitVersion'), [[W.saw, `${saw1}\n${overdueBy(5)}`], [W.rule, p1('Interview', 96)]]],
      ['no dueAt', drop('dueAt'), [[W.saw, saw1], [W.rule, p1('Interview', 96)], [LIMITS, version(3)]]],
      // Every field missing: R-4, today's panel (Rule = the title, no What it saw, Settings version {rule_version}).
      ['every field missing', {}, [[W.rule, 'Over time in Interview'], [W.settings, W.version(4)]]],
    ];
    await as(page, { signIn, cognito, modules, hire });
    for (const [what, facts, want] of CASES) {
      flags!.tiles = [timeTile('cand-bongani', 'Bongani Mthembu', 'RULE-SLA-001', 'INTERVIEW', facts)];
      const where = await whyPage(page, 'tile-cand-bongani-RULE-SLA-001');
      expect((await whyParts(page, where, true)).pairs, what).toEqual(want);
      await noEmptyRow(where, what);
      expect(await where.innerText(), `${what}: no code`).not.toMatch(/PANEL_ROOM|INTERVIEW/);
    }
  });

  test('AC-6 Waiting too long with the stage or the limit missing has no Rule row; with the version missing no Time limits row', async ({ page, signIn, cognito, modules, hire, flags }) => {
    const full = flag('waiting').facts!;
    const saw = `Ayanda Mkhize · Screening · ${inStage(6)}`;
    const drop = (k: keyof Facts): Facts => { const c = { ...full }; delete c[k]; return c; };
    const CASES: Array<[string, Facts, Array<[string, string]>]> = [
      ['no stage', drop('stage'), [[W.saw, saw], [LIMITS, version(5)]]],
      ['no limitHours', drop('limitHours'), [[W.saw, saw], [LIMITS, version(5)]]],
      ['no limitVersion', drop('limitVersion'), [[W.saw, saw], [W.rule, p4('Screening', 192)]]],
    ];
    await as(page, { signIn, cognito, modules, hire });
    for (const [what, facts, want] of CASES) {
      flags!.tiles = [timeTile('cand-ayanda', 'Ayanda Mkhize', 'RULE-SLA-002', 'SCREENING', facts)];
      const where = await whyPage(page, 'tile-cand-ayanda-RULE-SLA-002');
      expect((await whyParts(page, where, true)).pairs, what).toEqual(want);
      await noEmptyRow(where, what);
    }
  });
});

// ================================================================ AC-7 Without facts, as today (R-4)
test.describe('AC-7 Without facts, as today', () => {
  test.beforeEach(noBackendOnly);

  test('AC-7 A time tile with no facts: Rule = the title, no What it saw, Settings version; every non-time flag of the 11 as REC-UI-05 AC-4 expects', async ({ page, signIn, cognito, modules, hire, flags }) => {
    const nonTime = FLAGS.filter((f) => !f.facts);
    flags!.tiles = [
      ...flags!.tiles.filter((t) => t.company === 'A' && nonTime.some((f) => tileId(f) === t.id)),
      timeTile('cand-bongani', 'Bongani Mthembu', 'RULE-SLA-001', 'INTERVIEW', undefined, undefined, 6),
      timeTile('cand-ayanda', 'Ayanda Mkhize', 'RULE-SLA-002', 'SCREENING', undefined, undefined, 5),
    ];
    await as(page, { signIn, cognito, modules, hire });
    for (const [id, title, v] of [['tile-cand-bongani-RULE-SLA-001', 'Over time in Interview', 6], ['tile-cand-ayanda-RULE-SLA-002', 'Waiting too long in Screening', 5]] as const) {
      const where = await whyPage(page, id);
      expect((await whyParts(page, where, true)).pairs, title).toEqual([[W.rule, title], [W.settings, W.version(v)]]);
    }
    const before = (f: Flag): Array<[string, string]> => [[W.rule, f.title], ...(f.saw ? [[W.saw, f.saw] as [string, string]] : []), [W.settings, W.version(f.version)]];
    for (const f of nonTime) {
      const where = await whyPage(page, tileId(f));
      expect((await whyParts(page, where, true)).pairs, f.rule).toEqual(before(f));
    }
  });
});

// ================================================================ AC-8 Same content everywhere (R-3)
test.describe('AC-8 Same content everywhere', () => {
  test.beforeEach(noBackendOnly);

  test('AC-8 The Why from a Today row, from the Batsi note on the candidate Overview and /hire/why/{tileId} opened directly show the same pairs (on the phone the links open the page)', async ({ page, signIn, cognito, modules, hire }) => {
    const f = flag('overTime');
    await as(page, { signIn, cognito, modules, hire });
    await openToday(page);
    const fromRow = await openWhy(page, rowOf(page, f.title));
    expect((await whyParts(page, fromRow, phone())).pairs, 'from the Today row').toEqual(f.rows);
    await page.goto(`/hire/candidates/${f.cand}`);
    await expect(notes(page).filter({ hasText: f.title })).toHaveCount(1);
    const fromNote = await openWhy(page, notes(page).filter({ hasText: f.title }));
    const noted = await whyParts(page, fromNote, phone());
    expect(noted.sub).toBe(f.title);
    expect(noted.pairs, 'from the Batsi note').toEqual(f.rows);
    const direct = await whyPage(page, tileId(f));
    const got = await whyParts(page, direct, true);
    expect(got.sub).toBe(f.title);
    expect(got.pairs, '/hire/why opened directly').toEqual(f.rows);
  });
});

// ================================================================ AC-9 Never on screen (R-5)
test.describe('AC-9 Never on screen', () => {
  test.beforeEach(noBackendOnly);

  test('AC-9 With facts, the rows and the Why of both time flags hold no signal name, code, facts key, stage code, raw due time, entered day, raw hours, or advice word', async ({ page, signIn, cognito, modules, hire }) => {
    await as(page, { signIn, cognito, modules, hire });
    for (const f of [flag('overTime'), flag('waiting')]) {
      await page.goto('/hr');
      await openToday(page);
      await viewAllIfThere(page);
      const row = rowOf(page, f.title);
      const texts = [norm(await row.innerText())];
      const where = await openWhy(page, row);
      // With facts present: the panel shows them (so this test cannot pass on a screen that ignores facts).
      expect((await whyParts(page, where, phone())).pairs, `${f.rule}: the facts are on screen`).toEqual(f.rows);
      texts.push(norm(await where.innerText()));
      const facts = f.facts!;
      for (const text of texts) {
        expect(text, `${f.rule}: no signal name or code`).not.toMatch(SIGNAL_WORDS);
        expect(text, `${f.rule}: no word that may never show`).not.toMatch(NEVER);
        expect(text, `${f.rule}: no facts key name`).not.toMatch(KEY_NAMES);
        expect(text, `${f.rule}: no stage code`).not.toMatch(STAGE_CODES);
        expect(text, `${f.rule}: no raw due time`).not.toContain(facts.dueAt!);
        expect(text, `${f.rule}: no raw due time`).not.toMatch(/\d{4}-\d{2}-\d{2}T/);
        expect(text, `${f.rule}: no entered day`).not.toContain(facts.enteredStageOn!);
        expect(text, `${f.rule}: no raw hours number`).not.toMatch(new RegExp(`\\b${facts.limitHours}\\b`));
        expect(text, `${f.rule}: no advice`).not.toMatch(ADVICE);
      }
    }
  });
});

// ================================================================ AC-10 Company B (R-6)
test.describe('AC-10 Company B', () => {
  test.beforeEach(noBackendOnly);

  test('AC-10 B\'s Recruiter sees B\'s one Over time flag with B\'s limit and version and nothing of A\'s; A\'s tile id on /hire/why is the not-found state; A sees none of B\'s', async ({ page, signIn, cognito, modules, hire }) => {
    modules!.answers.B = ['onboarding', 'recruitment'];
    await as(page, { signIn, cognito, modules, hire }, P.recruiterB);
    await openToday(page);
    expect((await rowParts(page)).map((r) => r.meta)).toEqual([`${B_FLAG.name} · ${inStage(12)}`]);
    const where = await openWhy(page, rowOf(page, B_FLAG.title, B_FLAG.name));
    const got = await whyParts(page, where, phone());
    expect(got.pairs).toEqual(B_FLAG.rows);
    const aWords = [p1('Interview', 96), p4('Screening', 192), version(3), version(5), ...FLAGS.map((f) => f.name)];
    const html = await page.content();
    for (const w of aWords) expect(html, `B sees "${w}" of company A`).not.toContain(w);
    for (const f of [flag('overTime'), flag('waiting')]) {
      await page.goto(`/hire/why/${tileId(f)}`);
      await expect(main(page).getByText(W.notFound, { exact: true })).toBeVisible();
      await expect(main(page).locator('dl')).toHaveCount(0);
      const t = await page.content();
      for (const w of aWords) expect(t, `/hire/why/${tileId(f)}: "${w}" of company A`).not.toContain(w);
    }
  });

  test('AC-10 A\'s Recruiter never sees B\'s limit or version', async ({ page, signIn, cognito, modules, hire }) => {
    modules!.answers.B = ['onboarding', 'recruitment'];
    await as(page, { signIn, cognito, modules, hire });
    const where = await whyPage(page, tileId(flag('overTime')));
    expect((await whyParts(page, where, true)).pairs, 'A\'s own facts are on screen').toEqual(flag('overTime').rows);
    const text = await where.innerText();
    for (const w of [p1('Interview', 72), version(7), B_FLAG.name]) expect(text, `A sees "${w}" of company B`).not.toContain(w);
    await page.goto(`/hire/why/tile-${B_FLAG.cand}-${B_FLAG.rule}`);
    await expect(main(page).getByText(W.notFound, { exact: true })).toBeVisible();
  });
});

// ================================================================ AC-11 Phone (R-7)
test.describe('AC-11 Phone', () => {
  test.beforeEach(noBackendOnly);
  test.beforeEach(() => test.skip(!phone(), 'Phone only: the criterion is the 390 wide screen.'));

  /** Copied from rec-ui-05.1.spec.ts (AC-6), with the Why panel's dt, dd and the lines inside a dd added to what is checked. */
  async function everythingReachable(page: Page, where: string, scope = 'main'): Promise<void> {
    const problems = await page.evaluate(async (root) => {
      const out: string[] = [];
      const width = document.documentElement.clientWidth;
      const bar = root === 'main' ? document.querySelector('pp-top-navigation')?.getBoundingClientRect() : undefined;
      const sel = ['h1', 'h2', '[role="heading"]', 'button', 'a[href]', 'input', 'textarea', 'select', 'summary', 'th', 'td', 'label', 'dt', 'dd', 'dd > *'].map((s) => `${root} ${s}`).join(',');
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
        if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX !== 'visible') out.push(`${label} is clipped inside its box (${el.scrollWidth} in ${el.clientWidth})`);
        if (['TD', 'TH', 'LABEL', 'DT', 'DD'].includes(el.tagName) || el.parentElement?.tagName === 'DD') continue;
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

  test('AC-11 At 390 the Why page of both time flags: every row label and value (P-4 the longest) and the Overdue line reachable, wrapped, not under the top bar; no sideways scroll; the Overdue line under the first', async ({ page, signIn, cognito, modules, hire }) => {
    await as(page, { signIn, cognito, modules, hire });
    for (const f of [flag('waiting'), flag('overTime')]) {
      const where = await whyPage(page, tileId(f));
      expect((await whyParts(page, where, true)).pairs).toEqual(f.rows);
      await everythingReachable(page, `the Why page of ${f.title}`);
      // Every value is wholly inside the screen width: P-4 wraps rather than running off.
      const values = await where.locator('dl').first().locator('dd').evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { t: (e.textContent ?? '').trim().slice(0, 30), l: r.left, r: r.right }; }));
      for (const v of values) expect(v.r, `"${v.t}" ends inside the screen`).toBeLessThanOrEqual(391);
      if (f.key === 'overTime') {
        const lines = await sawLineBoxes(where);
        expect(lines).toHaveLength(2);
        expect(lines[1]!.top, 'the Overdue line sits under the first').toBeGreaterThanOrEqual(lines[0]!.bottom - 1);
      }
    }
  });
});

// ================================================================ AC-12 Kit and parts
test.describe('AC-12 Kit and parts', () => {
  test.beforeEach(noBackendOnly);

  const DS = join(__dirname, '..', '..', 'src', 'styles', 'design-system');
  const known = (): Set<string> => new Set(['components.css', 'tokens/base.css'].flatMap((f) => readFileSync(join(DS, f), 'utf8').match(/\.pp-[a-z0-9_-]+/g) ?? []).map((c: string) => c.slice(1)));
  const kit = (name: string) => (KIT.screens as Record<string, Record<string, readonly string[]>>)[phone() ? `${name} (phone)` : name]!;
  const SKIP = [/^pp-gap-/, /^pp-inline/, /^pp-stack/, /^pp-columns/, /--inline$/, /^pp-blanket--end$/, /^pp-text(--|$)/, /^pp-app-shell/, /^pp-page-header/];
  const missing = (list: readonly string[] | undefined, have: Set<string>, extra: RegExp[] = []) => (list ?? []).filter((c) => !have.has(c) && ![...SKIP, ...extra].some((re) => re.test(c)));

  test('AC-12 The Over time Why with facts still matches the kit "Why this flag"; one .pp-config-version; pp-* classes only, each in the design system; no style attribute; sync.json at the kit\'s ref', async ({ page, signIn, cognito, modules, hire }) => {
    const sync = JSON.parse(readFileSync(join(DS, 'sync.json'), 'utf8')) as { ref: string };
    expect(sync.ref, 'sync.json unchanged').toBe(KIT.syncRef);
    await as(page, { signIn, cognito, modules, hire });
    await openToday(page);
    const where = await openWhy(page, rowOf(page, flag('overTime').title));
    const root = phone() ? main(page) : page.locator('.pp-drawer').filter({ has: where }).or(where).first();
    const have = new Set(await root.evaluate((r) => [...new Set([r, ...r.querySelectorAll('*')].flatMap((el) => [...el.classList]).filter((c) => c.startsWith('pp-')))]));
    const k = kit('Why this flag');
    if (phone()) expect(missing(k['main'], have), 'the Why page').toEqual([]);
    else expect(missing(k['overlay'], have, [/^pp-blanket/]), 'the Why drawer').toEqual([]);
    await expect(where.locator('.pp-config-version')).toHaveCount(1);
    const ds = known();
    const found = await where.evaluate((el) => ({
      classes: [...new Set([el, ...el.querySelectorAll('*')].flatMap((e) => [...e.classList]).filter((c) => c.startsWith('pp-')))],
      other: [...new Set([...el.querySelectorAll('*')].flatMap((e) => [...e.classList]).filter((c) => !/^(pp-|ng-|lucide)/.test(c)))],
      styled: [...el.querySelectorAll('dl, dl *')].filter((e) => e.hasAttribute('style')).map((e) => e.tagName.toLowerCase()),
    }));
    expect(found.classes.filter((c) => !ds.has(c)), 'every pp-* class exists in the design system').toEqual([]);
    expect(found.other, 'no class outside the design system').toEqual([]);
    expect(found.styled, 'no style attribute in the panel\'s rows').toEqual([]);
  });

  test('AC-12 The screen code of this card adds no style attribute and no class outside pp-* (text check of the Why and flags files)', async () => {
    test.skip(ON_DEV, 'A text check of the repository: the no-backend run.');
    for (const f of ['why.ts', 'flags.ts']) {
      const src = read('pepla-web', 'src', 'app', 'features', 'recruitment', f);
      expect(src, `${f}: no style attribute`).not.toMatch(/\sstyle=|\[style\]|\[style\./);
      const classes = [...src.matchAll(/class="([^"]*)"/g)].flatMap((m) => m[1]!.split(/\s+/)).filter(Boolean);
      expect(classes.filter((c) => !c.startsWith('pp-')), `${f}: only pp-* classes`).toEqual([]);
    }
  });
});

// ================================================================ AC-13 No model
test.describe('AC-13 No model', () => {
  test.beforeEach(noBackendOnly);

  test('AC-13 Today, a time flag\'s Why and the Batsi note make no call to a model host or Ask Batsi\'s chat route', async ({ page, signIn, cognito, modules, hire, flags }) => {
    const seen: string[] = [];
    page.on('request', (r: Request) => { const u = new URL(r.url()); if (/bedrock|anthropic|openai|generativelanguage/.test(u.hostname) || /ai-chat|\/chat(\/|$)/.test(u.pathname)) seen.push(r.url()); });
    await as(page, { signIn, cognito, modules, hire });
    await openToday(page);
    await openWhy(page, rowOf(page, flag('overTime').title));
    await page.goto(`/hire/candidates/${flag('overTime').cand}`);
    await expect(notes(page).first()).toBeVisible();
    await openWhy(page, notes(page).filter({ hasText: flag('overTime').title }));
    await quiet(page);
    expect(seen, 'no model or chat request').toEqual([]);
    expect(flags!.modelCalls).toEqual([]);
  });
});

// ================================================================ AC-14 to AC-16 pepla-dev (read only)
test.describe('AC-14 to AC-16 pepla-dev', () => {
  const ids = JSON.parse(readFileSync(join(__dirname, 'support', 'rec-ui-05.2', 'dev-ids.json'), 'utf8')) as Record<string, string>;
  type DevTile = { id: string; ruleId: string; entityId: string | null; entityName: string | null; title: string; why?: { facts?: Facts; rule_version?: number } };

  test('AC-14 The seed still writes Rec Seed-Vote in Interview from 10 Nov 08:00 UTC and Rec09 Seed-overdue in Applied 30 days back, as dev-ids.json says (text check)', async () => {
    test.skip(ON_DEV, 'A text check of the repository: the no-backend run.');
    const seed = read('scripts', 'ci', 'seed-dev.py');
    expect(seed, 'the REC-02 candidate id').toContain(`REC02_CANDIDATE = "${ids['seedVote']}"`);
    const fn = /def seed_rec02\([\s\S]*?(?=\ndef )/.exec(seed)?.[0] ?? '';
    expect(fn).toContain(`now = "${ids['seedVoteEnteredAt']}"`);
    expect(fn).toMatch(/"firstName": \{"S": "Rec"\}, "lastName": \{"S": "Seed-Vote"\}/);
    expect(fn).toMatch(/"currentStage": \{"S": "INTERVIEW"\}, "stageEnteredAt": \{"S": now\}/);
    const rec09 = /def seed_rec09\([\s\S]*?(?=\ndef )/.exec(seed)?.[0] ?? '';
    const rec09Ids = JSON.parse(read('pepla-web', 'e2e', 'acceptance', 'support', 'rec-09', 'dev-ids.json')) as Record<string, string>;
    expect(rec09Ids['overdue'], 'the overdue candidate is the one rec-09\'s dev-ids.json names').toBe(ids['overdue']);
    expect(rec09, 'it enters Applied').toContain('{"overdue": "APPLIED"');
    expect(rec09, '30 days before the run').toContain('entered = iso(now_s - (30 * 86400 if name == "overdue"');
    expect(rec09, 'named Rec09 Seed-{name}').toMatch(/"firstName": \{"S": "Rec09"\}, "lastName": \{"S": f"Seed-\{name\}"\}/);
  });

  /** Signs in on dev, reads Today, and returns the tiles answer of the sign-in with its request time window and its Authorization. */
  async function devToday(page: Page, signIn: { open: () => Promise<void>; signInAs: (l: { email: string; password: string }) => Promise<void> }, login: { email: string; password: string }) {
    const t0 = Date.now();
    const answer = page.waitForResponse((r) => r.request().method() === 'GET' && /\/v1\/intelligence\/tiles$/.test(new URL(r.url()).pathname), { timeout: 60_000 });
    await signIn.open();
    await signIn.signInAs(login);
    await expect(page).toHaveURL('/hr');
    const r = await answer;
    const t1 = Date.now();
    expect(r.status(), 'the tiles answer').toBe(200);
    const body = (await r.json()) as { tiles: DevTile[] };
    return { tiles: body.tiles, t0, t1, url: r.url(), authorization: r.request().headers()['authorization'] ?? '' };
  }
  const daysAt = (t: number, entered: number) => Math.floor((t - entered) / DAY);

  test('AC-14 @pepla-dev Rec Seed-Vote shows its days: the tile carries fresh facts and Today and its Why show them in the approved words', async ({ page, signIn, hr }) => {
    test.skip(!ON_DEV, 'pepla-dev only.');
    test.setTimeout(4 * 60_000);
    const got = await devToday(page, signIn, hr);
    const mine = got.tiles.filter((t) => t.entityId === ids['seedVote']);
    const tile = mine.find((t) => t.ruleId === 'RULE-SLA-001');
    expect(tile, `Rec Seed-Vote has an Over time tile on dev today (its tiles: ${JSON.stringify(mine.map((t) => t.ruleId))}). If it is not over its Interview limit on dev, this test fails for that reason, not silently`).toBeTruthy();
    const f = tile!.why?.facts;
    expect(f, 'the tile carries why.facts').toBeTruthy();
    const entered = Date.parse(ids['seedVoteEnteredAt']!);
    expect([daysAt(got.t0, entered), daysAt(got.t1, entered)], 'daysInStage is fresh').toContain(f!.daysInStage);
    expect(f!.stage).toBe('INTERVIEW');
    expect(typeof f!.limitHours === 'number' && f!.limitHours > 0, 'a number limitHours over 0').toBe(true);
    expect(f!.dueAt).toBe(iso(entered + f!.limitHours! * HOUR));
    expect(typeof f!.limitVersion, 'a limitVersion').toBe('number');
    const n = f!.daysInStage!;
    await viewAllIfThere(page);
    const row = rows(page).filter({ hasText: `${ids['seedVoteName']} · ${inStage(n)}` }).first();
    await expect(row, 'the Today row reads "Rec Seed-Vote · n days in stage"').toBeVisible({ timeout: 30_000 });
    const where = await openWhy(page, row);
    const parts = await whyParts(page, where, phone());
    expect(parts.pairs[0]![0]).toBe(W.saw);
    const lines = parts.pairs[0]![1].split('\n');
    expect(lines[0]).toBe(`${ids['seedVoteName']} · Interview · ${inStage(n)}`);
    expect(lines[1], 'an Overdue line').toMatch(/^Overdue( by \d+ days?)?$/);
    expect(parts.pairs.slice(1)).toEqual([[W.rule, p1('Interview', f!.limitHours!)], [LIMITS, version(f!.limitVersion!)]]);
  });

  test('AC-15 @pepla-dev Rec09 Seed-overdue: 30 days in Applied; Rule "Applied time limit: …"; when the version is the active one, the limit is the active data\'s', async ({ page, signIn, hr }) => {
    test.skip(!ON_DEV, 'pepla-dev only.');
    test.setTimeout(4 * 60_000);
    const got = await devToday(page, signIn, hr);
    const tile = got.tiles.find((t) => t.entityId === ids['overdue'] && t.ruleId === 'RULE-SLA-001');
    expect(tile, 'Rec09 Seed-overdue has an Over time tile').toBeTruthy();
    const f = tile!.why?.facts;
    expect(f, 'the tile carries why.facts').toBeTruthy();
    expect(f!.stage).toBe('APPLIED');
    expect(f!.daysInStage, 'the seed writes it 30 days before the run').toBe(30);
    expect(typeof f!.limitHours === 'number' && f!.limitHours > 0).toBe(true);
    expect(typeof f!.limitVersion).toBe('number');
    // The active time limits, read as the app's own login (hr_staff may read them, api/openapi.yaml).
    const base = got.url.replace(/\/v1\/intelligence\/tiles.*$/, '');
    const cfg = await page.request.get(`${base}/v1/config?configType=SLA_THRESHOLDS&active=true`, { headers: { Authorization: got.authorization } });
    expect(cfg.status(), 'dev has SLA_THRESHOLDS (the seed writes the Standard pack before the dev tests)').toBe(200);
    const active = (await cfg.json()) as { version: number | null; data: Record<string, unknown> };
    if (active.version === f!.limitVersion) {
      // Applied and its one old name (lambda/shared/recruitment-stages.mjs), top-level numbers only, the largest wins.
      const hours = Object.entries(active.data ?? {}).filter(([k, v]) => ['APPLIED', 'APPLICATION_REVIEW'].includes(k) && typeof v === 'number').map(([, v]) => v as number);
      expect(f!.limitHours, 'the limit is the active data\'s').toBe(Math.max(...hours));
    }
    await viewAllIfThere(page);
    const row = rows(page).filter({ hasText: `${ids['overdueName']} · ${inStage(30)}` }).first();
    await expect(row).toBeVisible({ timeout: 30_000 });
    const where = await openWhy(page, row);
    const parts = await whyParts(page, where, phone());
    expect(parts.pairs.find(([k]) => k === W.rule)).toEqual([W.rule, p1('Applied', f!.limitHours!)]);
    expect(parts.pairs.at(-1)).toEqual([LIMITS, version(f!.limitVersion!)]);
  });

  test('AC-16 @pepla-dev B\'s HR login sees no tile, row or Why text naming Rec Seed-Vote or Rec09 Seed-overdue', async ({ page, signIn }) => {
    test.skip(!ON_DEV, 'pepla-dev only.');
    test.setTimeout(3 * 60_000);
    const b = { email: process.env['E2E_HR_B_EMAIL'] ?? '', password: process.env['E2E_HR_B_PASSWORD'] ?? '' };
    expect(b.email && b.password, 'company B\'s HR test login is set').toBeTruthy();
    const { forgetSignIn } = await import('./support/sign-in-again');
    await forgetSignIn(page);
    // B has Recruitment off on dev today, so B may make no tiles request at all; when it does, none of A's candidates is in it.
    const answer = page.waitForResponse((r) => r.request().method() === 'GET' && /\/v1\/intelligence\/tiles$/.test(new URL(r.url()).pathname), { timeout: 30_000 }).catch(() => null);
    await signIn.open();
    await signIn.signInAs(b);
    await expect(page).toHaveURL('/hr');
    const r = await answer;
    if (r && r.status() === 200) {
      const body = (await r.json()) as { tiles: DevTile[] };
      expect(body.tiles.filter((t) => [ids['seedVote'], ids['overdue']].includes(t.entityId ?? '')), 'none of A\'s seeded candidates in B\'s tiles').toEqual([]);
    }
    await quiet(page);
    const html = await page.content();
    for (const n of [ids['seedVoteName']!, ids['overdueName']!]) expect(html, `B sees "${n}"`).not.toContain(n);
  });
});
