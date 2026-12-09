import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { ON_DEV, type SignInPage } from './support/fixtures';
import type { CognitoFake } from './support/cognito-fake';
import type { ModulesFake } from './support/mod-02/modules-fake';
import { WHO, enter, iso, quiet, watchErrors, type HireFake } from './support/rec-ui/harness';
import { personHeader, type RecordFake } from './support/rec-ui-02/record';
import type { EventsFake } from './support/rec-ui-02/notes';
import { IW, canOf, interviewsDrawn, iv, person, readChosen, readRows, rowsOf, voted, type InterviewsFake, type Iv } from './support/int-ui/interviews';
import { REASONS, mainButtonOf, openAction, reasonOf, type CloseFake } from './support/int-ui/close';
import type { ScheduleFake } from './support/int-ui/schedule';
import { FW, captureButton, fillSheet, sheetOf, submitOf, type Snapshot, type VoteFake } from './support/rec-ui-03/capture';
import { pressDecide } from './support/int-ui/decide';
import {
  SW, blockOf, blockText, entry, entryOut, expect, failureOf, loadingOf, main, newVote, noSummary, readBlock, rowText, test, type Entry, type ScoresFake,
} from './support/int-ui/summary';
import {
  DTS_FILE, OPENAPI_FILE, baseCommit, changedFiles, differences, docAt, docNow, entrySchema, generatedTypes, ratings, ruleA1Problems, sentKeys, withoutEntry,
} from './support/nh-295/files';
import { REPO } from './support/rec-14/lambda-harness';

/**
 * NH-295 step A · INT-UI-05 leftovers (Jira NH-295, green, standard lane; lock acceptance-lock/nh-295, new files only, no child lock).
 * Spec: onboarding-cards/specs/NH-295.md, step A (rules A1, A2; AC-A1 to AC-A5), checked in NH-295-spec-check-1.md and -2.md.
 *
 *   AC-A1 A late scores answer after a new interviews read (G3) never draws: three ways a new interviews read happens.
 *   AC-A2 Wrong-typed 200 fields (G5, G6, G9): no block, no failure message, no loading left, no second request, the card still shows.
 *   AC-A3 A null, missing or string mean among numbered criteria: that row is left out, the others show in order.
 *   AC-A4 G-1: the scores 200 item schema in api/openapi.yaml holds exactly rule A1, nothing else in the file changes, openapi.d.ts is
 *         what `npm run api:types` writes, the routes script and Redocly lint pass.
 *   AC-A5 Nothing else moves: no app file but openapi.d.ts, no Lambda, Terraform or design system file.
 *
 * Expected red before the build: AC-A4 only (the item schemas are bare arrays on develop b2ba314). AC-A1 to AC-A3 pass on develop
 * (spec finding R-2: the page already behaves so; they are proved by planted faults) and AC-A5 passes on a pull request that changes no
 * such file. The page tests reuse the INT-UI fakes unchanged (support/int-ui/summary.ts `ScoresFake`); the file tests run once (desktop).
 * Where the spec is silent, cards/nh-295.md says what these tests take (T-295.1 up). No test calls Bedrock or any paid AI, and nothing
 * runs on pepla-dev (spec: no new dev test).
 */

const noBackendOnly = () => test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the fake API.');
const once = () => {
  test.skip(ON_DEV, 'No-backend run only: it reads files.');
  test.skip(test.info().project.name !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
};
const isPhone = () => test.info().project.name === 'phone-390';

type Fx = {
  page: Page; signIn: SignInPage; cognito: CognitoFake | null; modules: ModulesFake | null; hire: HireFake | null; record: RecordFake | null;
  events: EventsFake | null; interviews: InterviewsFake | null; sched: ScheduleFake | null; closer: CloseFake | null; voter: VoteFake | null; scores: ScoresFake | null;
};

const BONGANI = 'cand-bongani';
const NAME = 'Bongani Mthembu';
/** A time on a November 2026 day, given in Johannesburg hours. */
const sast = (day: number, hh: number, mm = 0) => iso(Date.UTC(2026, 10, day, hh - 2, mm));
const SIPHO_V = () => voted('Sipho Ndlovu', 'YES', 4, null, { person_id: 'sub-a-sipho' });
const LERATO_V = () => voted('Lerato Mokoena', 'NO', 2.5, 'Thandi Dube', { person_id: 'sub-a-lerato' });
const doneIv = (id: string, day: number, extra: Partial<Iv> = {}): Iv => iv(id, sast(day, 10), 'COMPLETED', { type: 'TECHNICAL', panel: [SIPHO_V(), LERATO_V()], ...extra });
/** Started yesterday 09:00 with Sipho waiting: Mark as done is open. */
const startedIv = (id = 'iv-s'): Iv => iv(id, sast(18, 9), 'SCHEDULED', {
  type: 'PHONE_SCREEN', can: canOf({ did_not_happen: true, mark_done: true }), panel: [person('Sipho Ndlovu', 'WAITING', { person_id: 'sub-a-sipho' })],
});

/** The answer as the server sends it to a Recruiter (`sheet()`), for a scripted 200. */
const answer = (entries: Array<Record<string, unknown>>) => ({ candidate_id: BONGANI, final_score: 1.7, interviews: entries });

// ---------------------------------------------------------------- AC-A1 entries (T-295.1)
/** X: the first answer, held. Overall 2.0, labels L1, one No. */
const L1: Array<[string, string, number]> = [['earlier_one', 'Earlier yard check', 2], ['earlier_two', 'Earlier load plan', 2]];
/** Y: every later answer. Overall 4.0, labels L2, one Strong yes and one Yes; no number of Y is 2.0. */
const L2: Array<[string, string, number]> = [['forklift_safety', 'Forklift safety', 4.5], ['route_planning', 'Route planning', 3.5]];
const xEntry = (id: string): Entry => entry(id, L1, 2, false, [newVote('NO')]);
const yEntry = (id: string): Entry => entry(id, L2, 4, false, [newVote('STRONG_YES'), newVote('YES')]);
const Y_TEXT = blockText({ split: false, overall: '4.0', decisions: '1 Strong yes · 1 Yes', rows: [['Forklift safety', '4.5'], ['Route planning', '3.5']] });

// ---------------------------------------------------------------- AC-A2/AC-A3 entries
const CRIT: Array<[string, string, number]> = [['forklift_safety', 'Forklift safety', 3.7], ['route_planning', 'Route planning', 3], ['customer_care', 'Talks to customers', 4.3], ['problem_solving', 'Problem solving', 2.5]];
const fullEntry = (id: string): Entry => entry(id, CRIT, 3.4, false, [newVote('YES'), newVote('NO'), newVote('YES')]);
const FULL_TEXT = blockText({ split: false, overall: '3.4', decisions: '2 Yes · 1 No', rows: [['Forklift safety', '3.7'], ['Route planning', '3.0'], ['Talks to customers', '4.3'], ['Problem solving', '2.5']] });

async function openAt(page: Page, id: string, query = ''): Promise<void> {
  await page.goto(`/hire/candidates/${id}${query}`);
  await expect(personHeader(page)).toBeVisible();
}
/** Gives Bongani the interviews and the scores entries, signs in as A's Recruiter and opens the tab with one interview chosen. */
async function onTab(fx: Fx, list: Iv[], entries: Entry[], chosen: string): Promise<void> {
  fx.scores!.set(BONGANI, entries);
  fx.sched!.set(BONGANI, list, { done: 1, total: 3 });
  await enter(fx.page, fx.signIn, fx.cognito, fx.modules, fx.hire, WHO.recruiterA);
  await openAt(fx.page, BONGANI, `?tab=interviews&interview=${chosen}`);
  await interviewsDrawn(fx.page);
  await expect.poll(async () => (await readRows(fx.page)).findIndex((r) => r.selected)).toBe(list.findIndex((x) => x.id === chosen));
}
async function chooseId(page: Page, list: Iv[], id: string): Promise<void> {
  const n = list.findIndex((x) => x.id === id);
  await rowsOf(page).nth(n).click();
  await expect.poll(async () => (await readRows(page)).findIndex((r) => r.selected), { message: `${id} is chosen` }).toBe(n);
}
async function blockReads(page: Page, text: string, where: string): Promise<void> {
  await expect(blockOf(page), `${where}: the block shows`).toBeVisible();
  await expect.poll(async () => (await readBlock(page)).text, { message: `${where}: the block reads exactly` }).toBe(text);
}
/**
 * The answers of AC-A2/AC-A3 are wrong on purpose, so the fake's own check against api/openapi.yaml (which runs on every 200) reports
 * them. Only the reports about the planted entry (always the first, index 0) or the whole answer are taken out; any other stays and
 * fails the fixture as usual (T-295.4).
 */
function dropPlannedContractErrors(scores: ScoresFake): void {
  const keep = scores.contractErrors.filter((e) => !/ 200: (\/interviews\/0(\/| )|\/interviews |\(answer\) )/.test(e));
  scores.contractErrors.splice(0, scores.contractErrors.length, ...keep);
}

// ================================================================ AC-A1 Late answer after a new interviews read (G3)
test.describe('AC-A1 Late answer after a new interviews read', () => {
  test.beforeEach(noBackendOnly);

  /**
   * After the new interviews read: exactly one new scores request, its answer (Y) draws; then the held first answer (X) is released and
   * nothing of X shows, checked after the release settles; the block shows Y's numbers only, also for the other Done interview chosen
   * next with no further request, and Decide (opened next, same summary) shows Y.
   */
  async function afterNewRead(fx: Fx, list: Iv[], chosen: string, where: string): Promise<void> {
    const { page, scores } = fx;
    await expect.poll(() => scores!.reads(BONGANI).length, { message: `${where}: exactly one new scores request goes` }).toBe(2);
    await blockReads(page, Y_TEXT, `${where}: the new answer draws`);
    expect(scores!.heldCount, `${where}: the first answer is still held at this point`).toBe(1);
    scores!.release();
    await expect.poll(() => scores!.heldCount).toBe(0);
    await expect.poll(() => scores!.reads(BONGANI).filter((c) => c.status === 200).length, { message: `${where}: the held answer has been sent` }).toBe(2);
    await quiet(page);
    await page.waitForTimeout(600);
    const noX = async (at: string) => {
      await expect(blockOf(page), `${at}: one block`).toHaveCount(1);
      await expect(page.getByRole('group', { name: SW.heading, exact: true }), `${at}: no second block anywhere`).toHaveCount(1);
      const text = await main(page).innerText();
      for (const [, label] of L1) expect(text, `${at}: X's label "${label}" never shows`).not.toContain(label);
      expect((await readBlock(page)).text, `${at}: the block reads Y only`).toBe(Y_TEXT);
      expect((await readBlock(page)).text, `${at}: no "2.0" or "1 No" of X in the block`).not.toMatch(/\b2\.0\b|1 No\b/);
      await expect(failureOf(page), `${at}: no failure state`).toHaveCount(0);
      await expect(main(page).getByText(SW.failed, { exact: true }), `${at}: no failure message`).toHaveCount(0);
      await expect(loadingOf(page), `${at}: no loading state left`).toHaveCount(0);
    };
    await noX(`${where}, after the release (${chosen} chosen)`);
    const other = list.find((x) => x.id !== chosen && x.status === 'COMPLETED');
    if (other) {
      await chooseId(page, list, other.id!);
      await blockReads(page, Y_TEXT, `${where}: ${other.id} chosen next`);
      await noX(`${where}, ${other.id} chosen next`);
    }
    expect(scores!.reads(BONGANI).length, `${where}: no further scores request`).toBe(2);
    const d = await pressDecide(page, NAME);
    await quiet(page);
    if (isPhone()) {
      const overall = d.locator('.pp-scorecard__overall').first();
      await expect(overall, `${where}: Decide shows the overall`).toBeVisible();
      expect((await overall.innerText()).replace(/\s+/g, ' ').trim(), `${where}: Decide shows Y's overall and decisions`).toBe('4.0 out of 5 1 Strong yes · 1 Yes');
    } else {
      const g = d.getByRole('group', { name: SW.heading, exact: true });
      await expect(g, `${where}: one block in Decide`).toHaveCount(1);
      expect(await textOf(g), `${where}: Decide's block reads Y`).toBe(Y_TEXT);
    }
    const dt = await d.innerText();
    for (const [, label] of L1) expect(dt, `${where}: Decide never shows X's label "${label}"`).not.toContain(label);
    expect(dt, `${where}: Decide shows no "2.0" of X`).not.toMatch(/\b2\.0\b/);
    expect(scores!.reads(BONGANI).length, `${where}: Decide sends no scores request`).toBe(2);
  }

  /** Opens the tab with the Done interview chosen and its first scores answer (X) held. */
  async function heldFirst(fx: Fx, list: Iv[], chosen: string): Promise<void> {
    fx.scores!.refuse({ hold: true, status: 200, body: answer(list.map((x) => entryOut(xEntry(x.id!)))) });
    await onTab(fx, list, list.map((x) => yEntry(x.id!)), chosen);
    await expect.poll(() => fx.scores!.heldCount, { message: 'the first scores answer is held' }).toBe(1);
    expect(fx.scores!.reads(BONGANI).length, 'one scores request so far').toBe(1);
  }

  test('AC-A1 (i) Mark as done on another interview while the first scores answer is held: one new request, Y draws; X released late never shows, on the tab or in Decide', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores };
    const errors = watchErrors(page);
    const list = [doneIv('iv-d', 12), startedIv('iv-s')];
    await heldFirst(fx, list, 'iv-d');
    await chooseId(page, list, 'iv-s');
    const before = interviews!.reads(BONGANI).length;
    const d = await openAction(page, 'complete', 'PHONE_SCREEN');
    await reasonOf(d, REASONS.complete[0]![1]).check();
    await mainButtonOf(d, 'complete').click();
    await expect(d).toBeHidden();
    await expect.poll(() => interviews!.reads(BONGANI).length, { message: 'a new interviews read' }).toBe(before + 1);
    await interviewsDrawn(page);
    await expect.poll(async () => (await readRows(page)).findIndex((r) => r.selected), { message: 'the now Done interview stays chosen' }).toBe(1);
    await afterNewRead(fx, sched!.listOf(BONGANI), 'iv-s', '(i) Mark as done');
    expect(errors).toEqual([]);
  });

  test('AC-A1 (ii) A feedback capture on another interview of the same candidate while the first scores answer is held: one new request, Y draws; X released late never shows, on the tab or in Decide', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores };
    const errors = watchErrors(page);
    const SNAP: Snapshot = [{ key: 'teamwork', label: 'Teamwork' }];
    const cap = iv('iv-cap', sast(18, 9), 'SCHEDULED', {
      type: 'TECHNICAL', can: canOf({ capture_feedback: true, mark_done: true }), panel: [person('Thabo Khumalo', 'WAITING', { person_id: 'sub-a-thabo' })],
    });
    const list = [doneIv('iv-d', 12), cap];
    voter!.snapshot('iv-cap', SNAP);
    voter!.snapshot('iv-d', SNAP);
    await heldFirst(fx, list, 'iv-d');
    await chooseId(page, list, 'iv-cap');
    await captureButton(page).click();
    const s = sheetOf(page, FW.title('Bongani', 'Mthembu'));
    await expect(s).toBeVisible();
    await fillSheet(s, { person: 'Thabo Khumalo', scores: [4], decision: 'Yes', criteria: SNAP });
    interviews!.refuse({ hold: true, id: BONGANI });
    await submitOf(s).click();
    await expect.poll(() => voter!.posts.at(-1)?.status, { message: 'the capture is saved (201)' }).toBe(201);
    await expect.poll(() => interviews!.heldCount, { message: 'the next interviews read is held' }).toBe(1);
    // The server makes the interview Done once the last waiting person has given feedback; the capture fake does not (as int-ui-05 AC-5).
    const x = sched!.listOf(BONGANI).find((i) => i.id === 'iv-cap')!;
    x.status = 'COMPLETED';
    x.can = canOf('none');
    interviews!.release();
    await expect.poll(() => interviews!.heldCount).toBe(0);
    await interviewsDrawn(page);
    await expect.poll(async () => (await readRows(page)).findIndex((r) => r.selected), { message: 'the captured interview stays chosen' }).toBe(1);
    await afterNewRead(fx, sched!.listOf(BONGANI), 'iv-cap', '(ii) capture');
    expect(errors).toEqual([]);
  });

  test('AC-A1 (iii) The re-read after Mark as done fails (the tab shows its failure), then "Try again" reads the interviews again and leaves the same Done interview chosen: one new request, Y draws; X released late never shows, on the tab or in Decide', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores };
    const list = [doneIv('iv-d', 12), startedIv('iv-s')];
    await heldFirst(fx, list, 'iv-d');
    await chooseId(page, list, 'iv-s');
    const before = interviews!.reads(BONGANI).length;
    const d = await openAction(page, 'complete', 'PHONE_SCREEN');
    await reasonOf(d, REASONS.complete[0]![1]).check();
    interviews!.refuse({ status: 500, id: BONGANI });
    await mainButtonOf(d, 'complete').click();
    await expect.poll(() => interviews!.reads(BONGANI).length, { message: 'the re-read after Mark as done' }).toBe(before + 1);
    await expect(main(page).getByText(IW.failed, { exact: true }), 'the tab shows its failure state').toBeVisible();
    await expect(d).toBeHidden();
    expect(scores!.reads(BONGANI).length, 'no scores request while the tab failed').toBe(1);
    await main(page).getByRole('button', { name: IW.tryAgain, exact: true }).click();
    await expect.poll(() => interviews!.reads(BONGANI).length, { message: '"Try again" reads the interviews again' }).toBe(before + 2);
    await interviewsDrawn(page);
    await expect(main(page).getByText(IW.failed, { exact: true })).toHaveCount(0);
    await expect.poll(async () => (await readRows(page)).findIndex((r) => r.selected), { message: 'the same Done interview (iv-s) stays chosen' }).toBe(1);
    expect(sched!.listOf(BONGANI).find((i) => i.id === 'iv-s')!.status, 'iv-s is Done after Mark as done').toBe('COMPLETED');
    await afterNewRead(fx, sched!.listOf(BONGANI), 'iv-s', '(iii) failure then Try again');
  });
});

async function textOf(l: Locator): Promise<string> {
  return l.evaluate((el) => {
    const c = el.cloneNode(true) as HTMLElement;
    c.querySelectorAll('[aria-hidden="true"], svg, .pp-visually-hidden').forEach((x) => x.remove());
    const w = document.createTreeWalker(c, NodeFilter.SHOW_TEXT);
    const parts: string[] = [];
    while (w.nextNode()) parts.push(w.currentNode.nodeValue ?? '');
    return parts.join(' ').replace(/[\s  ]+/g, ' ').trim();
  });
}

// ================================================================ AC-A2 Wrong-typed 200 fields (G5, G6, G9)
type Mutate = (e: Record<string, any>) => void;
const FIELD_CASES: Array<[string, Mutate]> = [
  ['split "true" (a string)', (e) => { e['split'] = 'true'; }],
  ['split null', (e) => { e['split'] = null; }],
  ['split missing', (e) => { delete e['split']; }],
  ['criteria [] (empty)', (e) => { e['criteria'] = []; }],
  ['criteria not an array', (e) => { e['criteria'] = 'Forklift safety 3.7'; }],
  ['a criterion with no label', (e) => { delete e['criteria'][1]['label']; }],
  ['a criterion with label 42', (e) => { e['criteria'][1]['label'] = 42; }],
  ['overall "3.0" (a string)', (e) => { e['overall'] = '3.0'; }],
  ['vote_count "2" (a string)', (e) => { e['vote_count'] = '2'; }],
];

test.describe('AC-A2 Wrong-typed 200 fields', () => {
  test.beforeEach(noBackendOnly);

  /** No block, no failure message, no loading left, no second scores request; the rest of the chosen card shows. */
  async function nothingDrawn(fx: Fx, where: string): Promise<void> {
    const { page, scores } = fx;
    await expect.poll(() => scores!.reads(BONGANI).filter((c) => c.status === 200).length, { message: `${where}: the answer came` }).toBe(1);
    await quiet(page);
    await noSummary(page, where);
    await expect(failureOf(page), `${where}: no failure state`).toHaveCount(0);
    await expect(loadingOf(page), `${where}: no loading state left`).toHaveCount(0);
    const c = await readChosen(page);
    expect(c.title, `${where}: the chosen card still shows its title`).not.toBe('');
    expect(c.people.length, `${where}: the person lines still show`).toBe(2);
    expect(scores!.reads(BONGANI).length, `${where}: no second scores request`).toBe(1);
  }

  for (const [what, mutate] of FIELD_CASES) {
    test(`AC-A2 ${what}: no block, no failure message, no loading left, no second request, the card still shows; another Done interview's full entry in the same answer draws when chosen (the one read reused)`, async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores }) => {
      const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores };
      const errors = watchErrors(page);
      const list = [doneIv('iv-d1', 12), doneIv('iv-d2', 14)];
      const bad = entryOut(fullEntry('iv-d1')) as Record<string, any>;
      mutate(bad);
      scores!.refuse({ status: 200, body: answer([bad, entryOut(fullEntry('iv-d2'))]) });
      await onTab(fx, list, [], 'iv-d1');
      await nothingDrawn(fx, `iv-d1, ${what}`);
      await chooseId(page, list, 'iv-d2');
      await blockReads(page, FULL_TEXT, 'iv-d2, the control entry');
      await quiet(page);
      expect(scores!.reads(BONGANI).length, 'still one scores request').toBe(1);
      expect(errors, 'no page error').toEqual([]);
      dropPlannedContractErrors(scores!);
    });
  }

  for (const [what, body] of [
    ['interviews not an array', { candidate_id: BONGANI, final_score: 1.7, interviews: { 'iv-d1': entryOut(fullEntry('iv-d1')) } }],
    ['the body null', null],
  ] as const) {
    test(`AC-A2 ${what}: no block, no failure message, no loading left, no second request, the card still shows`, async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores }) => {
      const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores };
      const errors = watchErrors(page);
      const list = [doneIv('iv-d1', 12), doneIv('iv-d2', 14)];
      scores!.refuse({ status: 200, body });
      await onTab(fx, list, [fullEntry('iv-d1'), fullEntry('iv-d2')], 'iv-d1');
      await nothingDrawn(fx, `iv-d1, ${what}`);
      expect(errors, 'no page error').toEqual([]);
      dropPlannedContractErrors(scores!);
    });
  }
});

// ================================================================ AC-A3 A null mean among numbered criteria
test.describe('AC-A3 A null mean among numbered criteria', () => {
  test.beforeEach(noBackendOnly);

  for (const [what, mutate] of [
    ['mean null', (c: Record<string, any>) => { c['mean'] = null; }],
    ['mean missing', (c: Record<string, any>) => { delete c['mean']; }],
    ['mean "3" (a string)', (c: Record<string, any>) => { c['mean'] = '3'; }],
  ] as const) {
    test(`AC-A3 Four criteria, the second with ${what}: three rows in the answer's order, the second label nowhere in the block; overall and decisions as sent`, async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores }) => {
      const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores };
      const errors = watchErrors(page);
      const list = [doneIv('iv-d', 12)];
      const e = entryOut(fullEntry('iv-d')) as Record<string, any>;
      mutate(e['criteria'][1]);
      scores!.refuse({ status: 200, body: answer([e]) });
      await onTab(fx, list, [], 'iv-d');
      const text = blockText({ split: false, overall: '3.4', decisions: '2 Yes · 1 No', rows: [['Forklift safety', '3.7'], ['Talks to customers', '4.3'], ['Problem solving', '2.5']] });
      await blockReads(page, text, what);
      const b = await readBlock(page);
      expect(b.rows, 'three rows, in the answer\'s order').toEqual([rowText('Forklift safety', '3.7'), rowText('Talks to customers', '4.3'), rowText('Problem solving', '2.5')]);
      expect(b.text, 'the second label is nowhere in the block').not.toContain('Route planning');
      expect(b.text, 'no "NaN", "null", "undefined" or "0.0" in the block').not.toMatch(/\bNaN\b|\bnull\b|\bundefined\b|\b0\.0\b|\b3\.0\b/);
      expect(b.fills.every((w) => w > 0), 'every row drawn has a bar').toBe(true);
      await quiet(page);
      expect(scores!.reads(BONGANI).length, 'one scores request').toBe(1);
      expect(errors, 'no page error').toEqual([]);
      dropPlannedContractErrors(scores!);
    });
  }
});

// ================================================================ AC-A4 G-1 the API file
test.describe('AC-A4 G-1 the API file', () => {
  test('AC-A4 The scores 200 item schema holds exactly the keys of rule A1, with those types, nullability and required lists; rating has no enum and its description names the four RATINGS of scoring.mjs; every key sheet() and voteOut send is described and no other', async () => {
    once();
    const sent = sentKeys();
    // The reading of rec07.mjs itself: a guard so an empty read cannot pass (T-295.5).
    expect(sent.entry.length, `sheet() entry keys read from rec07.mjs: ${sent.entry.join(', ')}`).toBeGreaterThanOrEqual(8);
    expect(sent.criterion.length, `criterion keys read from rec07.mjs: ${sent.criterion.join(', ')}`).toBeGreaterThanOrEqual(2);
    expect(sent.vote.length, `voteOut keys read from rec07.mjs: ${sent.vote.join(', ')}`).toBeGreaterThanOrEqual(6);
    expect(ratings().length, 'RATINGS read from scoring.mjs').toBe(4);
    expect(ruleA1Problems(docNow(), sent), 'api/openapi.yaml, GET /v1/candidates/{id}/scores 200, interviews items').toEqual([]);
  });

  test('AC-A4 Nothing else in api/openapi.yaml changes: every other path and component equals the base\'s (parsed YAML), on a pull request that changes the scores entry schema', async () => {
    once();
    const base = baseCommit();
    const then = docAt(base);
    const now = docNow();
    const changesEntry = JSON.stringify(entrySchema(then)) !== JSON.stringify(entrySchema(now));
    // Another card's pull request (the entry schema as at its base) is not judged here: the file is theirs to change (T-295.6).
    test.skip(!changesEntry, 'This pull request does not change the scores entry schema: nothing of NH-295 to judge.');
    expect(differences(withoutEntry(then), withoutEntry(now)), 'only the scores 200 entry schema differs from the base').toEqual([]);
    // The entry keeps what the base already said (add-only, rule A1: nothing existing removed or reworded).
    const kept: string[] = [];
    const contains = (b: any, n: any, at: string) => {
      if (b && typeof b === 'object' && !Array.isArray(b)) {
        if (!n || typeof n !== 'object') { kept.push(at); return; }
        for (const [k, v] of Object.entries(b)) contains(v, n[k], `${at}.${k}`);
      } else if (JSON.stringify(b) !== JSON.stringify(n)) kept.push(at);
    };
    contains(entrySchema(then), entrySchema(now), 'entry');
    expect(kept, 'every line the base had in the entry schema is still there, unchanged').toEqual([]);
  });

  test('AC-A4 openapi.d.ts is what `npm run api:types` writes from api/openapi.yaml', async () => {
    once();
    test.setTimeout(180_000);
    expect(readFileSync(DTS_FILE, 'utf8') === generatedTypes(), 'openapi.d.ts equals a fresh `npm run api:types` (regenerated in the same pull request)').toBe(true);
  });

  test('AC-A4 scripts/ci/routes-match-openapi.mjs and `npx @redocly/cli lint` pass on the file', async () => {
    once();
    test.setTimeout(240_000);
    const run = (cmd: string, args: string[], timeout: number) => {
      try { return { code: 0, out: execFileSync(cmd, args, { cwd: REPO, encoding: 'utf8', timeout, stdio: ['ignore', 'pipe', 'pipe'] }) }; }
      catch (e: any) { return { code: e.status ?? 1, out: `${e.stdout ?? ''}${e.stderr ?? ''}` }; }
    };
    const routes = run('node', [join(REPO, 'scripts', 'ci', 'routes-match-openapi.mjs')], 60_000);
    expect.soft(routes.code, `node scripts/ci/routes-match-openapi.mjs exits 0:\n${routes.out.slice(-600)}`).toBe(0);
    const lint = run('npx', ['--yes', '@redocly/cli', 'lint', OPENAPI_FILE], 200_000);
    expect.soft(lint.code, `npx @redocly/cli lint api/openapi.yaml exits 0:\n${lint.out.slice(-600)}`).toBe(0);
  });
});

// ================================================================ AC-A5 Nothing else moves
test.describe('AC-A5 Nothing else moves', () => {
  test('AC-A5 No file under pepla-web/src/app other than core/api/openapi.d.ts changes, and no Lambda, Terraform or design system file', async () => {
    once();
    const base = baseCommit();
    // Judged on NH-295's pull request only (the one that changes the scores entry schema); another card's files are not this card's (T-295.6).
    test.skip(JSON.stringify(entrySchema(docAt(base))) === JSON.stringify(entrySchema(docNow())), 'This pull request does not change the scores entry schema: nothing of NH-295 to judge.');
    const files = changedFiles(base);
    const refused = files.filter((f) =>
      (f.startsWith('pepla-web/src/app/') && f !== 'pepla-web/src/app/core/api/openapi.d.ts')
      || f.startsWith('lambda/')
      || /(^|\/)(infra|talent-flow-infra)\//.test(f) || /\.(tf|tfvars)$/.test(f) || f.endsWith('.terraform.lock.hcl')
      || f.startsWith('pepla-web/src/styles/design-system/'));
    expect(refused, `files changed since the base ${files.length ? `(${files.length} in all)` : ''}`).toEqual([]);
  });
});
