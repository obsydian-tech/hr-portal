import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { ON_DEV, type SignInPage } from './support/fixtures';
import type { CognitoFake } from './support/cognito-fake';
import type { ModulesFake } from './support/mod-02/modules-fake';
import { WHO, enter, iso, quiet, watchErrors, type HireFake } from './support/rec-ui/harness';
import { RW, personHeader, readPath, type RecordFake } from './support/rec-ui-02/record';
import type { EventsFake } from './support/rec-ui-02/notes';
import { IW, iv, voted, type InterviewsFake, type Iv } from './support/int-ui/interviews';
import { bookedIv, type ScheduleFake } from './support/int-ui/schedule';
import type { CloseFake } from './support/int-ui/close';
import type { VoteFake } from './support/rec-ui-03/capture';
import { entry, expect, legacyVote, main, newVote, test, type Entry, type ScoresFake } from './support/int-ui/summary';
import { dialog as moveDialog, chosenStage } from './support/ang-01/gallery';
import { moveButton, reason } from './support/ang-01/gallery';
import { DW, addressOf, anyDecide, cancelOf, choice, confirmOf, decideButton, historyLength, phoneTitle, pressDecide, readChoices, requiredLine } from './support/int-ui/decide';

/**
 * NH-311 step A · INT-UI-06 leftovers: the Recruiter's Decide (NH-275) tidy-ups and its untested lines (Jira NH-311, green, standard lane).
 * Lock acceptance-lock/nh-311 (this file and cards/nh-311.md, one commit). No child lock: no locked line moves.
 * Spec: onboarding-cards/specs/NH-311.md, step A (rules A1 to A4, AC-1 to AC-6; spec check rounds 1 and 2). Where the spec is silent,
 * cards/nh-311.md says what these tests take (T-311.1 up).
 *
 * The world is INT-UI-06's (the Recruitment harness, the record, interviews, schedule and scores fakes, the Decide helpers), imported and
 * not changed. Every screen test runs at 1280 and 390 wide; the two file tests (AC-4 words table, AC-5 workflow) run once (desktop).
 * Page time is the harness's. No dev test (spec: nothing here needs real AWS). No test calls Bedrock or any paid AI.
 *
 * Planned before the build (spec "Expected before merge"): AC-1 to AC-3 pass on today's develop (the code is right; they lock it, and
 * planted faults prove each can fail); AC-4's file test and AC-5 fail on develop and pass on the build. AC-4's screen test passes on both
 * (the words on screen do not change by one character). AC-6 is the older suites, run unedited on the build.
 */

const noBackendOnly = () => test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the fake API.');
const desktopOnly = (why: string) => test.skip(test.info().project.name !== 'desktop-1280', `Desktop only: ${why}`);
const isPhone = () => test.info().project.name === 'phone-390';

type Fx = {
  page: Page; signIn: SignInPage; cognito: CognitoFake | null; modules: ModulesFake | null; hire: HireFake | null; record: RecordFake | null;
  events: EventsFake | null; interviews: InterviewsFake | null; sched: ScheduleFake | null; closer: CloseFake | null; voter: VoteFake | null; scores: ScoresFake | null;
};

// INT-UI-06's own candidate and data (int-ui-06.spec.ts), repeated here as data: Bongani Mthembu at Interview, one Done interview and one
// booked, 2 of 3 required done unless a test says otherwise.
const SAVE_FAIL = RW.saveFail;
const BONGANI = 'cand-bongani';
const NAME = 'Bongani Mthembu';
const sast = (day: number, hh: number, mm = 0) => iso(Date.UTC(2026, 10, day, hh - 2, mm));
const SIPHO_V = () => voted('Sipho Ndlovu', 'YES', 4, null, { person_id: 'sub-a-sipho' });
const LERATO_V = () => voted('Lerato Mokoena', 'NO', 2.5, 'Thandi Dube', { person_id: 'sub-a-lerato' });
const doneIv = (id: string, day: number, extra: Partial<Iv> = {}): Iv => iv(id, sast(day, 10), 'COMPLETED', { type: 'TECHNICAL', panel: [SIPHO_V(), LERATO_V()], ...extra });
const CRIT: Array<[string, string, number]> = [['forklift_safety', 'Forklift safety', 3.7], ['route_planning', 'Route planning', 3], ['customer_care', 'Talks to customers', 4.3]];
const fullEntry = (id: string): Entry => entry(id, CRIT, 3.4, false, [newVote('YES'), newVote('NO'), newVote('YES'), legacyVote('STRONG_NO')]);
const LIST = () => [doneIv('iv-d', 12), bookedIv('iv-b', sast(24, 10))];
/** W-9d, the message of a move from Decide refused with 409 INTERVIEWS_INCOMPLETE. */
const W9D = DW.blocked;

const candOf = (hire: HireFake, id = BONGANI) => hire.world.cands.find((c) => c.id === id)!;
/** Every required interview done: the record sends no blocker and the move's gate is open. */
const allDone = (hire: HireFake, id = BONGANI) => { const c = candOf(hire, id); c.interviews_done = c.interviews_required ?? 0; };

async function asRecruiter(fx: Fx): Promise<void> {
  await enter(fx.page, fx.signIn, fx.cognito, fx.modules, fx.hire, WHO.recruiterA);
}
async function openAt(page: Page, id: string, query = ''): Promise<void> {
  await page.goto(`/hire/candidates/${id}${query}`);
  await expect(personHeader(page).or(main(page).getByText(IW.notFound, { exact: true })).or(anyDecide(page)).first()).toBeVisible();
}
async function onRecord(fx: Fx, query = '', required: { done: number; total: number } = { done: 2, total: 3 }): Promise<void> {
  fx.scores!.set(BONGANI, [fullEntry('iv-d')]);
  fx.sched!.set(BONGANI, LIST(), required);
  await asRecruiter(fx);
  await openAt(fx.page, BONGANI, query);
}
async function openReady(fx: Fx, required?: { done: number; total: number }): Promise<Locator> {
  await onRecord(fx, '', required);
  await quiet(fx.page);
  const d = await pressDecide(fx.page, NAME);
  await quiet(fx.page);
  return d;
}
/** Decide is closed at either width. */
async function closed(page: Page, where: string): Promise<void> {
  await expect(anyDecide(page), `${where}: Decide is closed`).toHaveCount(0);
  await expect(page.locator('.pp-drawer[role="dialog"]').filter({ hasText: /^Decide on / }), `${where}: no Decide drawer anywhere`).toHaveCount(0);
}
const danger = (page: Page): Locator => page.locator('.pp-section-message--danger');
const w9d = (page: Page): Locator => danger(page).filter({ hasText: W9D });
const shownPut = (hire: HireFake) => hire.to('PUT', /\/stage$/);
const stageNow = async (page: Page) => (await readPath(page)).find((s) => s.state === 'current')?.label;

/** Phone rule: at 390 the item is visible, below the top bar, inside the screen and not covered; nothing scrolls sideways. */
async function clearOfTopBar(page: Page, l: Locator, what: string): Promise<void> {
  if (!isPhone()) return;
  await l.scrollIntoViewIfNeeded();
  await expect(l, what).toBeVisible();
  const r = await l.evaluate((el) => {
    const bar = document.querySelector('.pp-top-navigation, header[role="banner"], .pp-app-shell__top');
    const top = bar ? bar.getBoundingClientRect().bottom : 0;
    const b = el.getBoundingClientRect();
    const hit = document.elementFromPoint(b.left + Math.min(b.width / 2, 20), b.top + Math.min(b.height / 2, 10));
    return { below: b.top >= top - 0.5, inside: b.right <= innerWidth + 0.5 && b.left >= -0.5, mine: !!hit && (hit === el || el.contains(hit) || hit.contains(el)) };
  });
  expect(r, `${what}: below the top bar, on screen, not covered`).toEqual({ below: true, inside: true, mine: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${what}: no sideways scroll`).toBe(true);
}

// ================================================================ AC-1 (L-1)
test.describe('AC-1 Decide does not open when the interviews read failed', () => {
  test.beforeEach(noBackendOnly);

  test('AC-1 ?tab=interviews&decide=1 with the record read 200 and the interviews read 500: no Decide opens, decide leaves the address with no new history entry, the Interviews tab shows its failure; the header\'s Decide then opens Decide with no "Book another interview"', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores };
    const errors = watchErrors(page);
    scores!.set(BONGANI, [fullEntry('iv-d')]);
    sched!.set(BONGANI, LIST(), { done: 2, total: 3 });
    await asRecruiter(fx);
    interviews!.refuse({ status: 500, once: false });
    const before = await historyLength(page);
    const readsBefore = record!.reads(BONGANI).length;
    await page.goto(`/hire/candidates/${BONGANI}?tab=interviews&decide=1`);
    await expect(personHeader(page), 'the record drew').toBeVisible();
    await expect(main(page).getByText(IW.failed, { exact: true }).first(), 'the Interviews tab shows its failure state').toBeVisible();
    expect(interviews!.calls.filter((c) => c.method === 'GET').length, 'the interviews read was made').toBeGreaterThanOrEqual(1);
    expect(record!.reads(BONGANI).length - readsBefore, 'the record read answered').toBeGreaterThanOrEqual(1);
    await quiet(page);
    await page.waitForTimeout(400);
    await closed(page, 'after the failed interviews read');
    await expect.poll(async () => (await addressOf(page)).has('decide'), { message: 'decide is gone from the address' }).toBe(false);
    expect((await addressOf(page)).get('tab'), 'still on the Interviews tab').toBe('interviews');
    expect(await historyLength(page), 'one entry for the visit itself, none pushed by the page').toBe(before + 1);
    await clearOfTopBar(page, decideButton(page), 'the header\'s Decide');
    const d = await pressDecide(page, NAME);
    await quiet(page);
    expect((await readChoices(d, NAME)).map((c) => c.label), 'Decide opens, with no "Book another interview" after a failed read').toEqual([DW.move, DW.notHired]);
    expect(errors).toEqual([]);
  });
});

// ================================================================ AC-2 (L-2)
test.describe('AC-2 The W-9d message goes on the next Move or Not hired', () => {
  test.beforeEach(noBackendOnly);

  /** A move from Decide refused with 409 INTERVIEWS_INCOMPLETE (the record said no blocker, the server's own gate said no). */
  async function refusedFromDecide(fx: Fx): Promise<void> {
    fx.record!.set(BONGANI, { next_step: { from: 'INTERVIEW', to: 'OFFER', blocker: null } });
    const d = await openReady(fx);
    await choice(d, DW.move).check();
    await confirmOf(d).click();
    const m = moveDialog(fx.page, NAME);
    await reason(m).fill('Panel agreed');
    fx.record!.extra.delete(BONGANI);
    await moveButton(m).click();
    await expect.poll(() => shownPut(fx.hire!).length).toBe(1);
    expect(shownPut(fx.hire!)[0]!.status, 'the server said 409').toBe(409);
    await expect(w9d(fx.page), 'W-9d shows at the top').toBeVisible();
    await expect(fx.page.getByText(SAVE_FAIL, { exact: true }), 'no save-failure line').toHaveCount(0);
    await clearOfTopBar(fx.page, w9d(fx.page), 'the W-9d message');
    await quiet(fx.page);
  }

  test('AC-2 (a) After the refusal, pressing the header\'s Move removes W-9d before the Move dialog answers anything; no other danger message shows', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores };
    await refusedFromDecide(fx);
    await clearOfTopBar(page, personHeader(page).getByRole('button', { name: 'Move', exact: true }), 'the header\'s Move');
    await personHeader(page).getByRole('button', { name: 'Move', exact: true }).click();
    const m = moveDialog(page, NAME);
    await expect(m, 'the Move dialog is open').toBeVisible();
    await expect(w9d(page), 'W-9d is gone').toHaveCount(0);
    await expect(danger(page), 'no other danger message').toHaveCount(0);
    expect(shownPut(hire!).length, 'the Move dialog has sent nothing yet').toBe(1);
  });

  test('AC-2 (b) After the refusal, pressing Not hired removes W-9d; no other danger message shows', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores };
    await refusedFromDecide(fx);
    const nhButton = personHeader(page).getByRole('button', { name: DW.notHired, exact: true });
    await clearOfTopBar(page, nhButton, 'the header\'s Not hired');
    await nhButton.click();
    await expect(page.getByRole('dialog', { name: 'Bongani not hired', exact: true }), 'the Not hired dialog is open').toBeVisible();
    await expect(w9d(page), 'W-9d is gone').toHaveCount(0);
    await expect(danger(page), 'no other danger message').toHaveCount(0);
    expect(hire!.to('POST', /\/not-hired/), 'nothing recorded').toHaveLength(0);
  });
});

// ================================================================ AC-3 (L-3)
test.describe('AC-3 A move from Decide with no answer', () => {
  test.beforeEach(noBackendOnly);

  test('AC-3 Decide, Move to Offer, the Move dialog\'s Move, and the stage request gets no answer: the save failure shows once, not W-9d; the record is not read again; the stage still reads Interview; Decide opens again', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores };
    const errors = watchErrors(page);
    allDone(hire!);
    hire!.refuse({ method: 'PUT', path: /\/stage$/, abort: true });
    const d = await openReady(fx);
    const reads = record!.reads(BONGANI).length;
    await choice(d, DW.move).check();
    await confirmOf(d).click();
    const m = moveDialog(page, NAME);
    await expect(m).toBeVisible();
    expect(await chosenStage(m), 'Offer is chosen').toBe('Offer');
    await reason(m).fill('Panel agreed');
    await moveButton(m).click();
    await expect.poll(() => shownPut(hire!).length, { message: 'one stage request, aborted' }).toBe(1);
    expect(shownPut(hire!)[0]!.status, 'no answer reached the page').toBe(-1);
    const fail = page.getByText(SAVE_FAIL, { exact: true }).filter({ visible: true });
    await expect(fail.first(), 'the save failure shows').toBeVisible();
    await quiet(page);
    await expect(fail, 'the save failure shows once').toHaveCount(1);
    await expect(w9d(page), 'not W-9d').toHaveCount(0);
    expect(record!.reads(BONGANI).length - reads, 'the record is not read again').toBe(0);
    expect(await stageNow(page), 'the stage still reads Interview').toBe('Interview');
    await clearOfTopBar(page, fail.first(), 'the save failure message');
    await clearOfTopBar(page, decideButton(page), 'the header\'s Decide');
    const again = await pressDecide(page, NAME);
    expect((await readChoices(again, NAME)).map((c) => c.label), 'Decide opens again').toEqual([DW.move, DW.book, DW.notHired]);
    await cancelOf(again).click();
    await closed(page, 'after Cancel');
    expect(errors).toEqual([]);
  });
});

// ================================================================ AC-4 (O-1)
const REPO = join(__dirname, '..', '..', '..');
const IV_DIR = join(REPO, 'pepla-web', 'src', 'app', 'features', 'recruitment', 'interviews');
const WORDS_FILE = join(IV_DIR, 'interview-words.ts');
const ROW = '{done} of {total} required interviews done';
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** The INTERVIEW_WORDS object's text, as the words check reads it (up to the table's own closing line). */
const tableOf = (text: string): string => text.slice(text.indexOf('INTERVIEW_WORDS'), text.indexOf('\n};', text.indexOf('INTERVIEW_WORDS')));
/** The text of one group of the table (`name: { … }`), or null: braces are counted outside strings and comments, so a row such as
 *  "{done} of …" or a comment holding braces does not end the group early. */
const groupText = (table: string, name: string): string | null => {
  const m = new RegExp(`(^|[\\s,{])${name}\\s*:\\s*\\{`, 'm').exec(table);
  if (!m) return null;
  const from = m.index + m[0].length;
  let depth = 1;
  for (let i = from; i < table.length; i++) {
    const ch = table[i]!;
    if (ch === "'" || ch === '"' || ch === '`') { let j = i + 1; while (j < table.length && table[j] !== ch) j += table[j] === '\\' ? 2 : 1; if (j >= table.length) return null; i = j; continue; }
    if (ch === '/' && table[i + 1] === '*') { const end = table.indexOf('*/', i + 2); if (end < 0) return null; i = end + 1; continue; }
    if (ch === '/' && table[i + 1] === '/') { const end = table.indexOf('\n', i); i = end < 0 ? table.length : end; continue; }
    if (ch === '{') depth++;
    else if (ch === '}' && --depth === 0) return table.slice(from, i);
  }
  return null;
};

test.describe('AC-4 The required line lives in the words table', () => {
  test('AC-4 interview-words.ts holds "{done} of {total} required interviews done" once, as a plain string in the decide or lines group; neither template holds "required interviews done"; the words check passes, and fails when that row is null', async () => {
    desktopOnly('it checks files, not the page');
    const text = readFileSync(WORDS_FILE, 'utf8');
    const table = tableOf(text);
    const lit = new RegExp(`(['"\`])${esc(ROW)}\\1`, 'g');
    const found = [...table.matchAll(lit)];
    expect(found.length, `INTERVIEW_WORDS holds "${ROW}" exactly once, as a plain string`).toBe(1);
    const groups = (['decide', 'lines'] as const).filter((g) => { const t = groupText(table, g); return !!t && new RegExp(`(['"\`])${esc(ROW)}\\1`).test(t); });
    expect(groups.length, 'the row is in the decide or the lines group (never types or status)').toBe(1);
    for (const g of ['types', 'status'] as const) expect(groupText(table, g) ?? '', `not in ${g}`).not.toContain('required interviews done');
    const PHRASE = /required\s+interviews\s+done/;
    for (const f of ['decide.drawer.ts', 'interviews-tab.ts']) {
      expect(readFileSync(join(IV_DIR, f), 'utf8'), `${f} no longer holds the words`).not.toMatch(PHRASE);
    }
    const t0 = text.indexOf(table);
    const outside = (text.slice(0, t0) + text.slice(t0 + table.length)).replace(/\/\*[\s\S]*?\*\/|(^|[^:])\/\/[^\n]*/g, '$1');
    expect(outside, 'interview-words.ts holds the words only in the table (no second copy outside it)').not.toMatch(PHRASE);
    const script = join(REPO, 'scripts', 'ci', 'check-interview-words.mjs');
    const run = (args: string[]): number => {
      try { execFileSync('node', [script, ...args], { cwd: REPO, stdio: 'pipe' }); return 0; } catch (e) { return (e as { status?: number }).status ?? 1; }
    };
    expect(run([]), 'the words check passes on the real table').toBe(0);
    const dir = mkdtempSync(join(tmpdir(), 'nh-311-'));
    try {
      const copy = join(dir, 'interview-words.ts');
      writeFileSync(copy, text);
      expect(run([copy]), 'the check passes on an exact copy').toBe(0);
      writeFileSync(copy, text.replace(found[0]![0], 'null'));
      expect(run([copy]), 'the check fails when the row is null').not.toBe(0);
      writeFileSync(copy, text.replace(found[0]![0], "''"));
      expect(run([copy]), 'the check fails when the row is empty').not.toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('AC-4 On screen the line reads exactly "1 of 2 required interviews done" for required 1 of 2: on the Interviews tab (desktop) and on the Decide page (phone), and no other "required interviews done" text shows', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores }) => {
    noBackendOnly();
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores };
    const line = requiredLine(1, 2);
    const anyLine = (scope: Locator) => scope.getByText(/required interviews done/).filter({ visible: true });
    const texts = async (scope: Locator) => (await anyLine(scope).allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim());
    if (!isPhone()) {
      await onRecord(fx, '?tab=interviews', { done: 1, total: 2 });
      await expect(main(page).getByText(line, { exact: true }).first(), 'the Interviews tab').toBeVisible();
      expect(await texts(main(page)), 'the Interviews tab: only the exact line').toEqual([line]);
    } else {
      const d = await openReady(fx, { done: 1, total: 2 });
      await expect(phoneTitle(page, NAME)).toBeVisible();
      await expect(d.getByText(line, { exact: true }).first(), 'the Decide page').toBeVisible();
      expect(await texts(main(page)), 'the Decide page: only the exact line').toEqual([line]);
    }
  });
});

// ================================================================ AC-5 (O-4)
type Step = { name?: string; run?: string; uses?: string };
const WORKFLOW = join(REPO, '.github', 'workflows', 'app-e2e-dev.yml');
const PACK = /\bseed-recruitment-pack\.mjs\b/g;
const SEED = /\bseed-dev\.py\b/g;
const INSTALL = /npm ci --prefix scripts\b/;
const count = (s: string | undefined, re: RegExp) => (s ?? '').match(re)?.length ?? 0;

test.describe('AC-5 The pack before the seed', () => {
  test('AC-5 In the job that seeds dev, the step that runs seed-recruitment-pack.mjs comes before the step that runs seed-dev.py and after the packages it needs are installed; each runs exactly once in that job (steps found by the script they run, not by name)', async () => {
    desktopOnly('it checks a file, not the page');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const yaml = require('js-yaml');
    const doc = yaml.load(readFileSync(WORKFLOW, 'utf8')) as { jobs?: Record<string, { steps?: Step[] }> };
    const jobs = Object.entries(doc.jobs ?? {}).filter(([, j]) => (j.steps ?? []).some((s) => count(s.run, SEED) > 0));
    expect(jobs.map(([n]) => n), 'exactly one job runs seed-dev.py').toHaveLength(1);
    const steps = jobs[0]![1].steps ?? [];
    const runs = (re: RegExp) => steps.map((s, i) => [i, count(s.run, re)] as const).filter(([, n]) => n > 0);
    const pack = runs(PACK);
    const seed = runs(SEED);
    expect(pack.map(([, n]) => n), 'seed-recruitment-pack.mjs runs in exactly one step, once').toEqual([1]);
    expect(seed.map(([, n]) => n), 'seed-dev.py runs in exactly one step, once').toEqual([1]);
    const install = steps.findIndex((s) => INSTALL.test(s.run ?? ''));
    expect(install, 'a step installs the packages the pack script needs').toBeGreaterThanOrEqual(0);
    expect(pack[0]![0], 'the pack runs after its packages are installed').toBeGreaterThan(install);
    expect(pack[0]![0], 'the pack runs before the seed').toBeLessThan(seed[0]![0]);
    const all = Object.values(doc.jobs ?? {}).flatMap((j) => j.steps ?? []);
    expect(all.reduce((n, s) => n + count(s.run, PACK), 0), 'no other job of the workflow runs the pack').toBe(1);
  });
});
