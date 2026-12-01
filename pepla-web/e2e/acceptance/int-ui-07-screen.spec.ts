import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { ON_DEV, avatarButton, type SignInPage } from './support/fixtures';
import type { CognitoFake } from './support/cognito-fake';
import type { ModulesFake } from './support/mod-02/modules-fake';
import { COMPANY_ID, WHO, enter, iso, quiet, type HireFake, type Who } from './support/rec-ui/harness';
import { personHeader, type RecordFake } from './support/rec-ui-02/record';
import { tab } from './support/rec-ui-02/notes';
import type { EventsFake } from './support/rec-ui-02/notes';
import { IW, canOf, chooseInterviews, chosenOf, inApp, interviewsDrawn, iv, person, readRows, rowsOf, voted, type InterviewsFake, type Iv } from './support/int-ui/interviews';
import { bookedIv, type ScheduleFake } from './support/int-ui/schedule';
import { REASONS, mainButtonOf, openAction, reasonOf, type CloseFake } from './support/int-ui/close';
import type { VoteFake } from './support/rec-ui-03/capture';
import { blockOf, entry, newVote, wordsIn, type Entry, type ScoresFake } from './support/int-ui/summary';
import { decideLink } from './support/int-ui/decide';
import {
  AI_OFF_LABEL, AI_SKIPPED_LABEL, ALL_MODULES, NW, SUMMARY, answerOf, answerText, anyButton, buttonOf, expect, failureOf, main, noAnswer, nothingOfCard, test,
  type CommentsFake, type NotesAnswer, type NotesFake,
} from './support/int-ui/notes-summary';

/**
 * INT-UI-07 step B · "Summarise the notes with Batsi": on a candidate's Interviews tab, under "Panel scores" of a chosen Done
 * interview whose votes hold a note, a Recruiter of a company with Ask Batsi on presses one button and sees Batsi's summary of the
 * notes as plain text, the guard's label for a test login or the AI switch off, or one failure line. Jira NH-276 (red). Lock
 * acceptance-lock/int-ui-07-screen (one squashed commit on top of acceptance-lock/int-ui-07, step A's server tests).
 * Spec: /mnt/project-files/onboarding-cards/specs/INT-UI-07.md (rules 8 to 15, "Words", "States", AC-12 to AC-21, the changes after
 * spec check rounds 1 and 2). Where the spec is silent, cards/int-ui-07-screen.md says what these tests take (D-T-7.S1 up).
 *
 * Every test runs at 1280 and 390 wide unless it says why not. Page time is fixed by the harness (19 Nov 2026 10:00 SAST). The fakes
 * are support/int-ui/notes-summary.ts on top of INT-UI-05's (support/int-ui/summary.ts). AC-21 runs on pepla-dev only, in the dev
 * workflow's company walk step (its title holds "company B walk on pepla-dev"): that step runs after Ask Batsi is switched on for
 * company A and the walk company, and its E2E_HR_B login is the walk company's, which has Recruitment and Ask Batsi on.
 * No test calls Bedrock or any paid AI: the fakes answer in the browser, and on pepla-dev the test login is a robot, so the real
 * server answers "AI skipped" without calling a model.
 *
 * Planned green before the build (they guard against a page that calls too much, so they pass on develop where nothing calls):
 * AC-13 "no summary request on load, choosing, a re-read or 60 s" and AC-18 "company B sends no summary request". Every other test
 * fails on develop.
 */

const noBackendOnly = () => test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the fake API.');
const desktopOnly = (why: string) => test.skip(test.info().project.name !== 'desktop-1280', `Desktop only: ${why}`);
const isPhone = () => test.info().project.name === 'phone-390';

type Fx = {
  page: Page; signIn: SignInPage; cognito: CognitoFake | null; modules: ModulesFake | null; hire: HireFake | null; record: RecordFake | null;
  events: EventsFake | null; interviews: InterviewsFake | null; sched: ScheduleFake | null; closer: CloseFake | null; voter: VoteFake | null;
  scores: ScoresFake | null; notes: NotesFake | null; comments: CommentsFake | null;
};

const BONGANI = 'cand-bongani';
const B_CAND = 'cand-b2';
const TENDAI = 'cand-tendai';
const AGENT = 'https://agent-api.invalid';
const routeOf = (id: string) => `/agent/v1/talentflow/interviews/${id}/notes-summary`;
/** A time on a November 2026 day, given in Johannesburg hours. */
const sast = (day: number, hh: number, mm = 0) => iso(Date.UTC(2026, 10, day, hh - 2, mm));
const BAD = /⟦|⟧|\b(null|undefined|NaN)\b|Invalid Date|\[object Object\]|\b(DONE|AI_SKIPPED|AI_OFF|NOT_DONE|NO_NOTES|NO_SUMMARY|AI_FAILED)\b|\b(401|403|404|409|429|500|502|503)\b|MARK/;
/** Words of an error body that must never show (rule 12). */
const ERROR_WORDS = ['Forbidden', 'Not found', 'Conflict', 'NOT_DONE', 'NO_NOTES', 'Rate limit', 'retryAfter', 'Internal error', 'Bad gateway', 'NO_SUMMARY', 'Service unavailable', 'AI_FAILED', 'ERRMARK'];

const SIPHO_V = () => voted('Sipho Ndlovu', 'YES', 4, null, { person_id: 'sub-a-sipho' });
const LERATO_V = () => voted('Lerato Mokoena', 'NO', 2.5, 'Thandi Dube', { person_id: 'sub-a-lerato' });
const doneIv = (id: string, day: number, extra: Partial<Iv> = {}): Iv => iv(id, sast(day, 10), 'COMPLETED', { type: 'TECHNICAL', panel: [SIPHO_V(), LERATO_V()], ...extra });
/** Started yesterday 09:00 with Sipho waiting: Mark as done is open. */
const startedIv = (id = 'iv-s', extra: Partial<Iv> = {}): Iv => iv(id, sast(18, 9), 'SCHEDULED', {
  type: 'PHONE_SCREEN', can: canOf({ did_not_happen: true, mark_done: true }), panel: [person('Sipho Ndlovu', 'WAITING', { person_id: 'sub-a-sipho' })], ...extra,
});
const small = (id: string, overall = 3.5, votes = [newVote('YES'), newVote('NO')]): Entry => entry(id, [['teamwork', 'Teamwork', overall]], overall, false, votes);
const NOTE = 'Careful with the forklift; asked good questions.';

async function asRecruiter(fx: Fx, who: Who = WHO.recruiterA): Promise<void> {
  await enter(fx.page, fx.signIn, fx.cognito, fx.modules, fx.hire, who);
}
async function openAt(page: Page, id: string, query = ''): Promise<void> {
  await page.goto(`/hire/candidates/${id}${query}`);
  await expect(personHeader(page).or(main(page).getByText(IW.notFound, { exact: true })).first()).toBeVisible();
}
type Tab = { list: Iv[]; entries: Entry[]; comments: Record<string, Array<string | null>>; chosen: string; cand?: string; mods?: string[]; who?: Who };
/** Sets A's modules (Ask Batsi on unless told), the candidate's interviews, scores and comments; signs in and opens the tab. */
async function onTab(fx: Fx, t: Tab): Promise<void> {
  const cand = t.cand ?? BONGANI;
  fx.modules!.answers.A = [...(t.mods ?? ALL_MODULES)];
  fx.scores!.set(cand, t.entries);
  fx.comments!.set(cand, t.entries, t.comments);
  fx.sched!.set(cand, t.list, { done: 1, total: 3 });
  await asRecruiter(fx, t.who);
  await openAt(fx.page, cand, `?tab=interviews&interview=${t.chosen}`);
  await interviewsDrawn(fx.page);
  await expect.poll(async () => (await readRows(fx.page)).findIndex((r) => r.selected)).toBe(t.list.findIndex((x) => x.id === t.chosen));
}
async function chooseId(page: Page, list: Iv[], id: string): Promise<void> {
  const n = list.findIndex((x) => x.id === id);
  await rowsOf(page).nth(n).click();
  await expect.poll(async () => (await readRows(page)).findIndex((r) => r.selected), { message: `${id} is chosen` }).toBe(n);
}
/** The chosen Done interview's block is drawn and its button shows. */
async function ready(page: Page, where: string): Promise<void> {
  await expect(blockOf(page), `${where}: "Panel scores" shows`).toBeVisible();
  await expect(buttonOf(page), `${where}: the button shows`).toBeVisible();
}
/** Presses once and waits until the request has been answered (or held). */
async function press(page: Page, notes: NotesFake): Promise<void> {
  const n = notes.posts().length;
  await buttonOf(page).click();
  await expect.poll(() => notes.posts().length, { message: 'the press sends one request' }).toBe(n + 1);
}
async function answerReads(page: Page, text: string, where: string): Promise<void> {
  await expect(answerOf(page), `${where}: the region "${NW.heading}" shows`).toBeVisible();
  await expect.poll(() => answerText(page), { message: `${where}: the answer reads exactly` }).toBe(text);
}
const ONE: Tab = { list: [doneIv('iv-d', 12), doneIv('iv-d2', 14), startedIv('iv-s')], entries: [small('iv-d'), small('iv-d2', 4)], comments: { 'iv-d': [NOTE, null], 'iv-d2': ['', 'Second interview note.'] }, chosen: 'iv-d' };
const one = (): Tab => ({ ...ONE, list: ONE.list.map((x) => ({ ...x })), comments: { ...ONE.comments } });

// ================================================================ AC-12 When the button shows
test.describe('AC-12 When the button shows', () => {
  test.beforeEach(noBackendOnly);

  test('AC-12 The button shows on the chosen Done interview with a note (a default ppButton with the sparkles icon, named exactly W-16, inside the chosen card), and on no other: not on a Done interview whose comments are all empty, blank or missing, not on a not-Done interview even with comments in the answer, not on a Booked one; only one in main; no gap is left where it would be', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, notes, comments }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, notes, comments };
    const list = [doneIv('iv-d', 12), doneIv('iv-e', 13), doneIv('iv-n', 14), startedIv('iv-s'), bookedIv('iv-b', sast(24, 10))];
    const entries = [small('iv-d'), small('iv-e'), small('iv-n'), small('iv-s'), small('iv-b')];
    await onTab(fx, { list, entries, comments: { 'iv-d': [null, `  ${NOTE}  `], 'iv-e': ['', '   \n\t '], 'iv-n': [null, null], 'iv-s': [NOTE, NOTE], 'iv-b': [NOTE, NOTE] }, chosen: 'iv-d' });
    await ready(page, 'iv-d');
    await expect(anyButton(page), 'one button in main').toHaveCount(1);
    const b = await buttonOf(page).evaluate((el) => ({ tag: el.tagName, cls: el.className, icon: !!el.querySelector('svg'), text: (el.textContent ?? '').replace(/\s+/g, ' ').trim() }));
    expect(b.tag).toBe('BUTTON');
    expect(b.cls, 'a design system button').toMatch(/\bpp-button\b/);
    expect(b.cls, 'the default appearance (not primary, link or subtle)').not.toMatch(/pp-button--(primary|link|subtle|danger|warning)/);
    expect(b.icon, 'with its icon').toBe(true);
    expect(b.text).toBe(NW.button);
    await quiet(page);
    // Without a note: the block shows, the button does not, and the row under the block holds nothing in its place.
    for (const id of ['iv-e', 'iv-n']) {
      await chooseId(page, list, id);
      await expect(blockOf(page), `${id}: "Panel scores" shows`).toBeVisible();
      await quiet(page);
      await nothingOfCard(page, `${id} (no note)`);
      const gap = await chosenOf(page).evaluate((card) => [...card.querySelectorAll('button')].filter((x) => x.getBoundingClientRect().width > 0 && !(x.textContent ?? '').trim() && !x.getAttribute('aria-label')).length);
      expect(gap, `${id}: no empty button left in the card`).toBe(0);
    }
    for (const id of ['iv-s', 'iv-b']) {
      await chooseId(page, list, id);
      await quiet(page);
      await nothingOfCard(page, `${id} (not Done)`);
    }
    await chooseId(page, list, 'iv-d');
    await ready(page, 'iv-d again');
    expect(notes!.posts(), 'nothing pressed, nothing sent').toEqual([]);
  });

  test('AC-12 No button when the company\'s modules lack Ask Batsi (Recruitment on, the block shows, a note is there); with Ask Batsi on the same page shows it', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, notes, comments }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, notes, comments };
    await onTab(fx, { ...one(), mods: ['onboarding', 'recruitment'] });
    await expect(blockOf(page)).toBeVisible();
    await quiet(page);
    await nothingOfCard(page, 'Ask Batsi off');
    modules!.answers.A = [...ALL_MODULES];
    await openAt(page, BONGANI, '?tab=interviews&interview=iv-d');
    await interviewsDrawn(page);
    await ready(page, 'control: Ask Batsi on');
    expect(notes!.posts()).toEqual([]);
  });

  test('AC-12 No button while the scores read is in flight, nor when it failed; once the held read is answered the button shows', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, notes, comments }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, notes, comments };
    comments!.hold();
    await onTab(fx, one());
    await expect.poll(() => comments!.heldCount, { message: 'the scores read is held' }).toBe(1);
    await quiet(page);
    await nothingOfCard(page, 'scores loading');
    comments!.release();
    await ready(page, 'after the scores answer');
    // A failed scores read: the candidate is not given to the comments fake, so INT-UI-05's fake answers (500).
    scores!.set(TENDAI, [small('iv-d')]);
    sched!.set(TENDAI, [doneIv('iv-d', 12)], { done: 1, total: 2 });
    scores!.refuse({ status: 500 });
    await inApp(page, `/hire/candidates/${TENDAI}?tab=interviews&interview=iv-d`);
    await expect.poll(async () => (await personHeader(page).count()) && (await personHeader(page).innerText()).includes('Tendai')).toBe(true);
    await interviewsDrawn(page);
    await expect(chosenOf(page).locator('.pp-section-message--danger').filter({ hasText: 'Panel scores could not be loaded.' })).toBeVisible();
    await quiet(page);
    await nothingOfCard(page, 'scores failed');
  });

  test('AC-12 The button sits under "Panel scores" in the chosen card and before the Decide link (both widths: after the block and before Decide in the page order; at 1280 below the block and on Decide\'s row or above it)', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, notes, comments }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, notes, comments };
    record!.set(BONGANI, { can_decide: true });
    await onTab(fx, one());
    await ready(page, 'iv-d');
    await expect(decideLink(page), 'control: the Decide link under the summary shows').toHaveCount(1);
    const at = await page.evaluate(([label]) => {
      const button = [...document.querySelectorAll('main button')].find((b) => (b.textContent ?? '').replace(/\s+/g, ' ').trim() === label)!;
      const block = [...document.querySelectorAll('main [role="group"]')].find((g) => (g.textContent ?? '').includes('Panel scores'))!;
      const decide = [...document.querySelectorAll('main :is(button, a)')].find((b) => (b.textContent ?? '').trim() === 'Decide' && !b.closest('.pp-person-header'))!;
      const r = (e: Element) => e.getBoundingClientRect();
      return {
        afterBlock: !!(block.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING) && !block.contains(button),
        beforeDecide: !!(button.compareDocumentPosition(decide) & Node.DOCUMENT_POSITION_FOLLOWING),
        top: r(button).top, blockBottom: r(block).bottom, decideTop: r(decide).top,
        sameCard: !!button.closest('.pp-card:not(.pp-card--sunken)') && button.closest('.pp-card:not(.pp-card--sunken)') === block.parentElement!.closest('.pp-card:not(.pp-card--sunken)'),
      };
    }, [NW.button] as const);
    expect(at.sameCard, 'in the same card as the block').toBe(true);
    expect(at.afterBlock, 'after the block in the page order').toBe(true);
    expect(at.beforeDecide, 'before Decide in the page order').toBe(true);
    expect(at.top, 'below the block').toBeGreaterThanOrEqual(at.blockBottom - 1);
    if (!isPhone()) expect(at.top, 'at 1280 not below Decide').toBeLessThanOrEqual(at.decideTop + 1);
  });
});

// ================================================================ AC-13 Requests
test.describe('AC-13 Requests', () => {
  test.beforeEach(noBackendOnly);

  test('AC-13 (green before the build by design) Opening the page, choosing every interview, switching tab and back, a re-read (after Mark as done) and waiting 61 s send no summary request', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, notes, comments }) => {
    desktopOnly('a timer does not depend on the width, and the 61 s wait would double the run');
    test.setTimeout(240_000);
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, notes, comments };
    const t = one();
    t.comments['iv-s'] = [NOTE];
    t.entries = [...t.entries, small('iv-s', 2, [newVote('NO')])];
    await onTab(fx, t);
    await quiet(page);
    for (const id of ['iv-d2', 'iv-d']) await chooseId(page, t.list, id);
    await tab(page, 'Overview').click();
    await chooseInterviews(page);
    await interviewsDrawn(page);
    await chooseId(page, t.list, 'iv-s');
    const before = interviews!.reads(BONGANI).length;
    const d = await openAction(page, 'complete', 'PHONE_SCREEN');
    await reasonOf(d, REASONS.complete[0]![1]).check();
    await mainButtonOf(d, 'complete').click();
    await expect(d).toBeHidden();
    await expect.poll(() => interviews!.reads(BONGANI).length, { message: 'the interviews are read again' }).toBe(before + 1);
    await page.waitForTimeout(61_000);
    await quiet(page);
    expect(notes!.calls, 'no summary request of any method').toEqual([]);
  });

  test('AC-13 One press sends exactly one POST to the agent API route for the chosen interview with the bearer token, no body, no query, no Idempotency-Key and no company id; while it runs the button is aria-busy and a second and third press send nothing', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, notes, comments }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, notes, comments };
    notes!.answer({ hold: true });
    await onTab(fx, one());
    await ready(page, 'iv-d');
    await press(page, notes!);
    await expect.poll(() => notes!.heldCount).toBe(1);
    await expect(buttonOf(page), 'busy while it runs').toHaveAttribute('aria-busy', 'true');
    await buttonOf(page).click({ force: true });
    await buttonOf(page).click({ force: true });
    await quiet(page);
    expect(notes!.posts(), 'a second and third press send nothing').toHaveLength(1);
    const c = notes!.posts()[0]!;
    expect(c.method).toBe('POST');
    expect(c.url, 'the agent API address and the route of rule 10').toBe(`${AGENT}${routeOf('iv-d')}`);
    expect(c.query, 'no query').toEqual({});
    expect(c.body ?? '', 'no body').toBe('');
    expect(c.idempotencyKey, 'no Idempotency-Key').toBeNull();
    expect(c.authorization, 'the person\'s bearer token').toMatch(/^Bearer eyJ/);
    const raw = JSON.stringify({ url: c.url, headers: { ...c.headers, authorization: '<token>' } });
    for (const id of Object.values(COMPANY_ID)) expect(raw, `no company id (${id})`).not.toContain(id);
    expect(Object.keys(c.headers).filter((h) => /company|tenant/i.test(h)), 'no company header').toEqual([]);
    notes!.release();
    await answerReads(page, SUMMARY, 'after the held answer');
    await expect(buttonOf(page), 'not busy after the answer').not.toHaveAttribute('aria-busy', 'true');
    expect(notes!.posts()).toHaveLength(1);
  });

  test('AC-13 The press names the chosen interview: on the second Done interview it sends that interview\'s id; nothing else sends', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, notes, comments }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, notes, comments };
    const t = one();
    await onTab(fx, t);
    await ready(page, 'iv-d');
    await chooseId(page, t.list, 'iv-d2');
    await ready(page, 'iv-d2');
    await press(page, notes!);
    await answerReads(page, SUMMARY, 'iv-d2');
    expect(notes!.posts().map((c) => [c.path, c.interviewId])).toEqual([[routeOf('iv-d2'), 'iv-d2']]);
  });
});

// ================================================================ AC-14 Answer
test.describe('AC-14 Answer', () => {
  test.beforeEach(noBackendOnly);

  test('AC-14 200 DONE shows the region "Batsi\'s summary of the notes" (agent tone, heading level 3, inside the chosen card) with the summary text exactly; the button stays and one more press sends one more request', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, notes, comments }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, notes, comments };
    await onTab(fx, one());
    await ready(page, 'iv-d');
    await press(page, notes!);
    await answerReads(page, SUMMARY, 'DONE');
    await expect(answerOf(page), 'the agent tone').toHaveClass(/pp-section-message--agent/);
    await expect(answerOf(page).getByRole('heading', { level: 3, name: NW.heading, exact: true })).toHaveCount(1);
    await expect(chosenOf(page).locator('.pp-card__title').first(), 'the card title is level 2').toHaveJSProperty('tagName', 'H2');
    await expect(main(page).getByRole('region', { name: NW.heading }), 'one answer in main').toHaveCount(1);
    await expect(main(page).getByText(NW.failed, { exact: true })).toHaveCount(0);
    await expect(buttonOf(page), 'the button stays').toBeVisible();
    notes!.answer({ status: 200, body: { status: 'DONE', summary: 'SUMMARY-MARK second answer.' } });
    await press(page, notes!);
    await answerReads(page, 'SUMMARY-MARK second answer.', 'the second press');
    expect(notes!.posts()).toHaveLength(2);
  });

  test('AC-14 The summary is drawn as plain text: markup and a script in it show as characters, no b, script or img element appears in the block and nothing runs; line breaks show as line breaks', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, notes, comments }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, notes, comments };
    const XSS = '<b>bold</b><script>window.__x=1</script><img src=x onerror="window.__y=1">';
    notes!.answer({ status: 200, body: { status: 'DONE', summary: XSS } }, { status: 200, body: { status: 'DONE', summary: 'First line of the summary.\nSecond line of the summary.' } });
    await onTab(fx, one());
    await ready(page, 'iv-d');
    await press(page, notes!);
    await answerReads(page, XSS, 'markup as text');
    expect(await answerOf(page).locator('b, script, img, a').count(), 'no element made from the text').toBe(0);
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => [typeof (window as never as { __x?: unknown }).__x, typeof (window as never as { __y?: unknown }).__y])).toEqual(['undefined', 'undefined']);
    await press(page, notes!);
    await answerReads(page, 'First line of the summary.\nSecond line of the summary.', 'two lines');
    const lines = await answerOf(page).locator('.pp-section-message__body').evaluate((el) => {
      const r = document.createRange();
      r.selectNodeContents(el);
      return new Set([...r.getClientRects()].map((x) => Math.round(x.top))).size;
    });
    expect(lines, 'the two lines are drawn on two lines').toBeGreaterThanOrEqual(2);
  });
});

// ================================================================ AC-15 AI skipped and off
test.describe('AC-15 AI skipped and off', () => {
  test.beforeEach(noBackendOnly);

  for (const [status, label] of [['AI_SKIPPED', AI_SKIPPED_LABEL], ['AI_OFF', AI_OFF_LABEL]] as const) {
    test(`AC-15 200 ${status} shows the heading "${NW.heading}" and exactly the guard's label as the body; the button stays`, async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, notes, comments }) => {
      const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, notes, comments };
      notes!.answer({ status: 200, body: { status, summary: label } });
      await onTab(fx, one());
      await ready(page, 'iv-d');
      await press(page, notes!);
      await answerReads(page, label, status);
      await expect(answerOf(page)).toHaveClass(/pp-section-message--agent/);
      await expect(main(page).getByText(NW.failed, { exact: true })).toHaveCount(0);
      await expect(buttonOf(page)).toBeVisible();
      expect(await main(page).innerText(), 'the status code never shows').not.toContain(status);
    });
  }
});

// ================================================================ AC-16 Failure
test.describe('AC-16 Failure', () => {
  test.beforeEach(noBackendOnly);

  const FAILURES: Array<[string, NotesAnswer]> = [
    ['403', { status: 403, body: { error: 'Forbidden ERRMARK' } }],
    ['404', { status: 404, body: { error: 'Not found ERRMARK' } }],
    ['409 NOT_DONE', { status: 409, body: { error: 'Conflict ERRMARK', code: 'NOT_DONE' } }],
    ['409 NO_NOTES', { status: 409, body: { error: 'Conflict ERRMARK', code: 'NO_NOTES' } }],
    ['429', { status: 429, body: { error: 'Rate limit exceeded. Please try again later. ERRMARK', retryAfter: 1200 } }],
    ['500', { status: 500, body: { error: 'Internal error ERRMARK' } }],
    ['502 NO_SUMMARY', { status: 502, body: { error: 'Bad gateway ERRMARK', code: 'NO_SUMMARY' } }],
    ['503 AI_FAILED', { status: 503, body: { error: 'Service unavailable ERRMARK', code: 'AI_FAILED' } }],
    ['a network failure', { abort: true }],
  ];

  test('AC-16 Each of 403, 404, 409 NOT_DONE, 409 NO_NOTES, 429, 500, 502, 503 and a network failure shows the danger block (role alert) with exactly the W-18 failure line and nothing of the error body; the button stays; each next press sends exactly one more request, and a 200 after a failure replaces it with the answer', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, notes, comments }) => {
    test.setTimeout(180_000);
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, notes, comments };
    for (const [, a] of FAILURES) notes!.answer(a, { status: 200, body: { status: 'DONE', summary: SUMMARY } });
    await onTab(fx, one());
    await ready(page, 'iv-d');
    let n = 0;
    for (const [what] of FAILURES) {
      await press(page, notes!);
      n++;
      await expect(failureOf(page), `${what}: the failure line shows`).toBeVisible();
      await expect(failureOf(page), `${what}: announced`).toHaveAttribute('role', 'alert');
      expect((await failureOf(page).innerText()).replace(/\s+/g, ' ').trim(), `${what}: exactly the failure line`).toBe(NW.failed);
      await expect(answerOf(page), `${what}: no answer region`).toHaveCount(0);
      const text = await main(page).innerText();
      for (const w of ERROR_WORDS) expect(text, `${what}: "${w}" of the error body never shows`).not.toContain(w);
      expect(await page.content(), `${what}: nothing of the error body in the page`).not.toContain('ERRMARK');
      await expect(buttonOf(page), `${what}: the button stays`).toBeVisible();
      await press(page, notes!);
      n++;
      await answerReads(page, SUMMARY, `${what}: the next press`);
      await expect(main(page).getByText(NW.failed, { exact: true }), `${what}: the failure is gone after the answer`).toHaveCount(0);
      expect(notes!.posts(), `${what}: one request per press`).toHaveLength(n);
    }
  });

  test('AC-16 A failure on the first press: pressing again sends exactly one more request, and its own failure shows again', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, notes, comments }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, notes, comments };
    notes!.answer({ status: 503, body: { error: 'Service unavailable', code: 'AI_FAILED' } }, { hold: true, then: { status: 502, body: { error: 'Bad gateway', code: 'NO_SUMMARY' } } });
    await onTab(fx, one());
    await ready(page, 'iv-d');
    await press(page, notes!);
    await expect(failureOf(page)).toBeVisible();
    await press(page, notes!);
    await expect.poll(() => notes!.heldCount).toBe(1);
    await expect(buttonOf(page)).toHaveAttribute('aria-busy', 'true');
    notes!.release();
    await expect(buttonOf(page)).not.toHaveAttribute('aria-busy', 'true');
    await expect(failureOf(page)).toBeVisible();
    await expect(main(page).getByText(NW.failed, { exact: true }), 'one failure line').toHaveCount(1);
    expect(notes!.posts()).toHaveLength(2);
  });
});

// ================================================================ AC-17 Not kept
test.describe('AC-17 Not kept', () => {
  test.beforeEach(noBackendOnly);

  test('AC-17 After an answer, choosing another Done interview removes it (that one shows its own button and no answer), and choosing back shows no answer either; the same for a failure', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, notes, comments }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, notes, comments };
    const t = one();
    notes!.answer({ status: 200, body: { status: 'DONE', summary: SUMMARY } }, { status: 503, body: { error: 'Service unavailable', code: 'AI_FAILED' } });
    await onTab(fx, t);
    await ready(page, 'iv-d');
    await press(page, notes!);
    await answerReads(page, SUMMARY, 'iv-d');
    await chooseId(page, t.list, 'iv-d2');
    await ready(page, 'iv-d2');
    await noAnswer(page, 'iv-d2 after iv-d\'s answer');
    await chooseId(page, t.list, 'iv-s');
    await noAnswer(page, 'iv-s');
    await chooseId(page, t.list, 'iv-d');
    await ready(page, 'iv-d back');
    await noAnswer(page, 'iv-d back');
    await press(page, notes!);
    await expect(failureOf(page)).toBeVisible();
    await chooseId(page, t.list, 'iv-d2');
    await ready(page, 'iv-d2 after the failure');
    await noAnswer(page, 'iv-d2 after iv-d\'s failure');
    await chooseId(page, t.list, 'iv-d');
    await noAnswer(page, 'iv-d back after the failure');
  });

  test('AC-17 After an answer, a close action (Mark as done, INT-UI-03) makes the tab read the interviews again: no answer shows on the newly Done interview nor on the one that had it', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, notes, comments }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, notes, comments };
    const t = one();
    t.comments['iv-s'] = [NOTE];
    t.entries = [...t.entries, small('iv-s', 2, [newVote('NO')])];
    await onTab(fx, t);
    await ready(page, 'iv-d');
    await press(page, notes!);
    await answerReads(page, SUMMARY, 'iv-d');
    await chooseId(page, t.list, 'iv-s');
    const before = interviews!.reads(BONGANI).length;
    const d = await openAction(page, 'complete', 'PHONE_SCREEN');
    await reasonOf(d, REASONS.complete[0]![1]).check();
    await mainButtonOf(d, 'complete').click();
    await expect(d).toBeHidden();
    await expect.poll(() => interviews!.reads(BONGANI).length, { message: 'the interviews are read again' }).toBe(before + 1);
    await ready(page, 'iv-s now Done');
    await noAnswer(page, 'iv-s after the re-read');
    await chooseId(page, t.list, 'iv-d');
    await ready(page, 'iv-d after the re-read');
    await noAnswer(page, 'iv-d after the re-read');
    expect(notes!.posts()).toHaveLength(1);
  });

  test('AC-17 After an answer, switching to Overview and back removes it, and so does a reload; nothing of it is kept in the browser\'s storage', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, notes, comments }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, notes, comments };
    await onTab(fx, one());
    await ready(page, 'iv-d');
    await press(page, notes!);
    await answerReads(page, SUMMARY, 'iv-d');
    const stored = () => page.evaluate(() => JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage)]));
    expect(await stored(), 'not in localStorage or sessionStorage').not.toContain('SUMMARY-MARK');
    await tab(page, 'Overview').click();
    await expect(main(page).getByText(SUMMARY.slice(0, 30))).toHaveCount(0);
    await chooseInterviews(page);
    await interviewsDrawn(page);
    await ready(page, 'back on Interviews');
    await noAnswer(page, 'back on Interviews');
    await press(page, notes!);
    await answerReads(page, SUMMARY, 'pressed again');
    await page.reload();
    await interviewsDrawn(page);
    await ready(page, 'after a reload');
    await noAnswer(page, 'after a reload');
    expect(await stored()).not.toContain('SUMMARY-MARK');
    expect(notes!.posts(), 'nothing sent by the reload').toHaveLength(2);
  });

  test('AC-17 A held answer released after another interview was chosen draws nothing, there or back on the first; a held answer released after the candidate changed in the same tab draws nothing either', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, notes, comments }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, notes, comments };
    const t = one();
    notes!.answer({ hold: true }, { hold: true });
    await onTab(fx, t);
    await ready(page, 'iv-d');
    await press(page, notes!);
    await expect.poll(() => notes!.heldCount).toBe(1);
    await chooseId(page, t.list, 'iv-d2');
    await ready(page, 'iv-d2');
    notes!.release();
    await quiet(page);
    await page.waitForTimeout(500);
    await noAnswer(page, 'iv-d2 after the late answer');
    await expect(buttonOf(page), 'iv-d2: not busy').not.toHaveAttribute('aria-busy', 'true');
    await chooseId(page, t.list, 'iv-d');
    await noAnswer(page, 'iv-d after the late answer');
    // The candidate changes in the same tab (no reload), where the second candidate's Done interview has the same id.
    scores!.set(TENDAI, [small('iv-d')]);
    comments!.set(TENDAI, [small('iv-d')], { 'iv-d': ['Tendai note.'] });
    sched!.set(TENDAI, [doneIv('iv-d', 15)], { done: 1, total: 2 });
    await press(page, notes!);
    await expect.poll(() => notes!.heldCount).toBe(1);
    await inApp(page, `/hire/candidates/${TENDAI}?tab=interviews&interview=iv-d`);
    await expect.poll(async () => (await personHeader(page).count()) && (await personHeader(page).innerText()).includes('Tendai')).toBe(true);
    await interviewsDrawn(page);
    await ready(page, 'Tendai');
    notes!.release();
    await quiet(page);
    await page.waitForTimeout(500);
    await noAnswer(page, 'Tendai after the first candidate\'s late answer');
    await expect(buttonOf(page)).not.toHaveAttribute('aria-busy', 'true');
  });
});

// ================================================================ AC-18 Company B and sign-out
test.describe('AC-18 Company B and sign-out', () => {
  test.beforeEach(noBackendOnly);

  const bList = () => [iv('iv-bd', sast(13, 10), 'COMPLETED', { type: 'FINAL', panel: [voted('Lindiwe Peters', 'NO', 2.2, null, { person_id: 'sub-b-lindiwe' })] })];

  test('AC-18 (green before the build by design) Company B\'s Recruiter (Ask Batsi on for B) on A\'s candidate, with and without A\'s Done interview named, sees "This candidate could not be found.", no button, and sends no summary request', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, notes, comments }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, notes, comments };
    scores!.set(BONGANI, [small('iv-d')]);
    comments!.set(BONGANI, [small('iv-d')], { 'iv-d': [NOTE] });
    sched!.set(BONGANI, [doneIv('iv-d', 12)]);
    modules!.answers.A = [...ALL_MODULES];
    modules!.answers.B = [...ALL_MODULES];
    await asRecruiter(fx, WHO.recruiterB);
    for (const q of ['?tab=interviews', '?tab=interviews&interview=iv-d']) {
      await openAt(page, BONGANI, q);
      await expect(main(page).getByText(IW.notFound, { exact: true })).toBeVisible();
      await quiet(page);
      await nothingOfCard(page, q);
      expect(await page.content(), 'nothing of A').not.toContain('Bongani');
    }
    expect(notes!.calls, 'no summary request').toEqual([]);
  });

  test('AC-18 A\'s answer held, A signs out and B\'s Recruiter signs in on the same page with no reload and opens B\'s candidate: nothing of A\'s answer shows at any moment, also after it is released late; B\'s own press shows B\'s own answer', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, notes, comments }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, notes, comments };
    const A_SUMMARY = 'A-ONLY-MARK Bongani was careful with the forklift.';
    const B_SUMMARY = 'B-ONLY-MARK Lindiwe planned the loads well.';
    scores!.set(B_CAND, [small('iv-bd', 2.2, [newVote('NO')])]);
    sched!.set(B_CAND, bList());
    notes!.answer({ hold: true, then: { status: 200, body: { status: 'DONE', summary: A_SUMMARY } } }, { status: 200, body: { status: 'DONE', summary: B_SUMMARY } });
    modules!.answers.B = [...ALL_MODULES];
    await onTab(fx, one());
    await ready(page, 'A');
    await press(page, notes!);
    await expect.poll(() => notes!.heldCount).toBe(1);
    await avatarButton(page).dispatchEvent('click');
    await page.getByRole('menuitem', { name: 'Sign out', exact: true }).dispatchEvent('click');
    await expect(page).toHaveURL(/\/sign-in/);
    await page.evaluate((w) => {
      const seen: string[] = [];
      (window as unknown as { __seenA: string[] }).__seenA = seen;
      const check = () => { if ((document.documentElement.outerHTML ?? '').includes(w)) seen.push(`${location.pathname}${location.search}`); };
      new MutationObserver(check).observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
      check();
    }, 'A-ONLY-MARK');
    const seenA = () => page.evaluate(() => (window as unknown as { __seenA?: string[] }).__seenA ?? ['the watcher is gone: the page was loaded again']);
    const who = WHO.recruiterB;
    if (cognito!.subOf(who.email) === undefined) cognito!.addAccount(who);
    modules!.assign(who.email, who.company);
    hire!.assign(who);
    // B's scores come from INT-UI-05's fake (each vote carries a comment), so B's button shows.
    await signIn.signInAs(who);
    await expect(page).toHaveURL(who.lands!);
    await inApp(page, `/hire/candidates/${B_CAND}?tab=interviews&interview=iv-bd`);
    await interviewsDrawn(page);
    await ready(page, 'B');
    notes!.release();
    await quiet(page);
    await page.waitForTimeout(500);
    await noAnswer(page, 'B after A\'s late answer', A_SUMMARY);
    await press(page, notes!);
    await answerReads(page, B_SUMMARY, 'B\'s own answer');
    expect(notes!.posts().at(-1)!.path).toBe(routeOf('iv-bd'));
    expect(await seenA(), 'nothing of A\'s answer at any moment').toEqual([]);
  });
});

// ================================================================ AC-19 Words
test.describe('AC-19 Words', () => {
  test.beforeEach(noBackendOnly);

  test('AC-19 Every visible string and accessible name this card adds, in every state (button, busy, DONE, AI_SKIPPED, AI_OFF, failure), is W-16, a W-18 line, a guard label or the summary text; no ⟦, "null", "undefined", "NaN", status codes or error codes', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, notes, comments }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, notes, comments };
    const allowed = [NW.button, NW.heading, NW.failed, AI_SKIPPED_LABEL, AI_OFF_LABEL, SUMMARY];
    const judge = (where: string, words: string[]) => {
      expect(words.length, `${where}: has words`).toBeGreaterThan(0);
      expect(words.filter((w) => !allowed.includes(w)), `${where}: only allowed words`).toEqual([]);
      expect(words.filter((w) => BAD.test(w.replace('SUMMARY-MARK', ''))), `${where}: no code or broken value`).toEqual([]);
    };
    notes!.answer({ hold: true }, { status: 200, body: { status: 'AI_SKIPPED', summary: AI_SKIPPED_LABEL } }, { status: 200, body: { status: 'AI_OFF', summary: AI_OFF_LABEL } }, { status: 500 });
    await onTab(fx, one());
    await ready(page, 'iv-d');
    judge('button', await wordsIn(buttonOf(page)));
    await press(page, notes!);
    await expect(buttonOf(page)).toHaveAttribute('aria-busy', 'true');
    judge('busy', await wordsIn(buttonOf(page)));
    notes!.release();
    await answerReads(page, SUMMARY, 'DONE');
    judge('DONE', await wordsIn(answerOf(page)));
    await press(page, notes!);
    await answerReads(page, AI_SKIPPED_LABEL, 'AI_SKIPPED');
    judge('AI_SKIPPED', await wordsIn(answerOf(page)));
    await press(page, notes!);
    await answerReads(page, AI_OFF_LABEL, 'AI_OFF');
    judge('AI_OFF', await wordsIn(answerOf(page)));
    await press(page, notes!);
    await expect(failureOf(page)).toBeVisible();
    judge('failure', await wordsIn(failureOf(page)));
  });

  test('AC-19 The words table: the three batsi lines are plain strings in interview-words.ts; the INT-UI-01 words check passes on it and fails on a planted null row', async () => {
    desktopOnly('it checks files, not the page');
    const repo = join(__dirname, '..', '..', '..');
    const script = join(repo, 'scripts', 'ci', 'check-interview-words.mjs');
    const words = join(repo, 'pepla-web', 'src', 'app', 'features', 'recruitment', 'interviews', 'interview-words.ts');
    const text = readFileSync(words, 'utf8');
    const body = text.slice(text.indexOf('INTERVIEW_WORDS'));
    const lit = (w: string) => new RegExp(`(['"\`])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\1`);
    expect(body, 'INTERVIEW_WORDS has a batsi group').toMatch(/\bbatsi\s*:/);
    const group = body.slice(body.search(/\bbatsi\s*:/), body.indexOf('}', body.search(/\bbatsi\s*:/)));
    for (const [k, w] of [['button', NW.button], ['heading', NW.heading], ['failed', NW.failed]] as const) {
      expect(group, `batsi.${k} is "${w}" as a plain string`).toMatch(new RegExp(`\\b${k}\\s*:\\s*${lit(w).source}`));
    }
    const run = (args: string[]): number => {
      try { execFileSync('node', [script, ...args], { cwd: repo, stdio: 'pipe' }); return 0; } catch (e) { return (e as { status?: number }).status ?? 1; }
    };
    expect(run([]), 'the check passes on the real table').toBe(0);
    const failed = lit(NW.failed).exec(text);
    expect(failed, 'the failure row is a string literal').toBeTruthy();
    const dir = mkdtempSync(join(tmpdir(), 'int-ui-07-'));
    try {
      const copy = join(dir, 'interview-words.ts');
      writeFileSync(copy, text);
      expect(run([copy]), 'the check passes on an exact copy').toBe(0);
      writeFileSync(copy, text.replace(failed![0], 'null'));
      expect(run([copy]), 'a planted null row fails the check').not.toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// ================================================================ AC-20 Phone
test.describe('AC-20 Phone', () => {
  test.beforeEach(noBackendOnly);

  test('AC-20 At 390 the button, the busy button, the answer and the failure are visible, not under the top bar and not cut off; nothing scrolls sideways; a 2000-character answer wraps inside the card', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, notes, comments }) => {
    test.skip(!isPhone(), 'Phone width only (AC-20).');
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, notes, comments };
    const LONG = ('Careful-with-the-forklift-and-asked-good-questions ' + 'word '.repeat(400)).slice(0, 2000);
    notes!.answer({ hold: true, then: { status: 200, body: { status: 'DONE', summary: LONG } } }, { status: 503, body: { error: 'Service unavailable', code: 'AI_FAILED' } });
    await onTab(fx, one());
    await ready(page, 'iv-d');
    const check = async (sel: 'button' | 'answer' | 'failure', where: string) => {
      const l = sel === 'button' ? buttonOf(page) : sel === 'answer' ? answerOf(page) : failureOf(page);
      await l.scrollIntoViewIfNeeded();
      await expect(l, `${where}: visible`).toBeVisible();
      const p = await l.evaluate((el) => {
        const out: string[] = [];
        // A block taller than the screen is read from its top: scroll its top to just under the top bar first.
        const bar0 = document.querySelector('pp-top-navigation')?.getBoundingClientRect();
        if (bar0 && el.getBoundingClientRect().height > innerHeight - bar0.bottom) window.scrollBy(0, el.getBoundingClientRect().top - bar0.bottom - 8);
        const r = el.getBoundingClientRect();
        const bar = document.querySelector('pp-top-navigation')?.getBoundingClientRect();
        const card = el.closest('.pp-card')?.getBoundingClientRect();
        const width = document.documentElement.clientWidth;
        if (bar && r.top < bar.bottom - 1 && r.bottom > bar.top) out.push(`under the top bar (${Math.round(r.top)} < ${Math.round(bar.bottom)})`);
        if (r.left < -1 || r.right > width + 1) out.push(`outside the screen (${Math.round(r.left)}..${Math.round(r.right)} of ${width})`);
        if (card && (r.left < card.left - 1 || r.right > card.right + 1)) out.push('outside the card');
        if ((el as HTMLElement).scrollWidth > (el as HTMLElement).clientWidth + 1) out.push('its text is cut off sideways');
        if (document.documentElement.scrollWidth > width + 1) out.push(`the page scrolls sideways (${document.documentElement.scrollWidth} > ${width})`);
        return out;
      });
      expect(p, where).toEqual([]);
    };
    await check('button', 'the button');
    await press(page, notes!);
    await expect(buttonOf(page)).toHaveAttribute('aria-busy', 'true');
    await check('button', 'the busy button');
    notes!.release();
    await answerReads(page, LONG, 'the long answer');
    await check('answer', 'the 2000-character answer');
    const lines = await answerOf(page).locator('.pp-section-message__body').evaluate((el) => {
      const r = document.createRange();
      r.selectNodeContents(el);
      return new Set([...r.getClientRects()].map((x) => Math.round(x.top))).size;
    });
    expect(lines, 'the long answer wraps over many lines').toBeGreaterThan(10);
    await press(page, notes!);
    await expect(failureOf(page)).toBeVisible();
    await check('failure', 'the failure');
  });
});

// ================================================================ AC-21 pepla-dev (the company walk step)
test.describe('AC-21 company B walk on pepla-dev', () => {
  test.skip(!ON_DEV, 'AC-21 runs on pepla-dev only.');
  // One seed serves both widths: the press changes no row (spec "Pepla-dev seed"). Ids are INT-UI-05's seed (dev-ids-05.json).
  type DevIds = { candidate: string; lastName: string; done: { id: string; type: string } };
  const DEV = JSON.parse(readFileSync(join(__dirname, 'support', 'int-ui', 'dev-ids-05.json'), 'utf8')) as DevIds;
  /** Lets the summary request through the suite's AI block (a robot login, so the real server answers "AI skipped"). */
  const letSummaryThrough = (page: Page) => page.context().route((url) => /\/agent\/v1\/talentflow\/interviews\/[^/]+\/notes-summary$/.test(url.pathname), (route) => route.continue());

  test('AC-21 @pepla-dev (company B walk on pepla-dev) The company A HR test login opens the seeded candidate at ?tab=interviews, chooses the Done interview with votes, sees the button, presses it once and sees the heading and exactly the guard\'s "AI skipped" label from the real server. It fails, with a message, when company A\'s Ask Batsi is off on dev', async ({ page, signIn, hr }) => {
    await letSummaryThrough(page);
    const posts: Array<{ url: string; status: number }> = [];
    page.on('response', (r) => { if (/\/notes-summary$/.test(new URL(r.url()).pathname) && r.request().method() === 'POST') posts.push({ url: r.url(), status: r.status() }); });
    const mods = page.waitForResponse((r) => new URL(r.url()).pathname.endsWith('/v1/company/modules') && r.request().method() === 'GET', { timeout: 30_000 });
    await signIn.open();
    await signIn.signInAs(hr);
    await expect(page).toHaveURL('/hr');
    const m = await (await mods).json().catch(() => null) as { modules?: string[] } | null;
    expect(m?.modules ?? [], 'company A\'s Ask Batsi switch is OFF on pepla-dev: AC-21 needs it on (the dev workflow switches it on before the company walk; this test does not turn it on)').toContain('ask_batsi');
    await page.goto(`/hire/candidates/${DEV.candidate}?tab=interviews&interview=${DEV.done.id}`);
    await expect(personHeader(page)).toBeVisible();
    await interviewsDrawn(page);
    await expect(blockOf(page)).toBeVisible({ timeout: 20_000 });
    await expect(buttonOf(page), 'the button shows (the seed gives one vote a comment)').toBeVisible({ timeout: 15_000 });
    await buttonOf(page).click();
    await expect(answerOf(page)).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => answerText(page), { timeout: 15_000 }).toBe(AI_SKIPPED_LABEL);
    await quiet(page);
    expect(posts.map((p) => p.status), 'exactly one request, answered 200').toEqual([200]);
    expect(new URL(posts[0]!.url).pathname).toBe(routeOf(DEV.done.id));
    test.info().annotations.push({ type: 'record', description: page.url() });
  });

  test('AC-21 @pepla-dev (company B walk on pepla-dev) Company B\'s HR login opening that candidate sees "This candidate could not be found." and no button. It fails when E2E_HR_B_* is not set (a skip is not a pass)', async ({ page, signIn }) => {
    const email = process.env['E2E_HR_B_EMAIL'], password = process.env['E2E_HR_B_PASSWORD'];
    expect(email && password, 'E2E_HR_B_EMAIL and E2E_HR_B_PASSWORD must be set in the company walk step: the company B half cannot be skipped').toBeTruthy();
    const posts: string[] = [];
    page.on('request', (r) => { if (/\/notes-summary$/.test(new URL(r.url()).pathname)) posts.push(r.url()); });
    await signIn.open();
    await signIn.signInAs({ email: email!, password: password! });
    await expect(page).toHaveURL('/hr');
    for (const q of ['?tab=interviews', `?tab=interviews&interview=${DEV.done.id}`]) {
      await page.goto(`/hire/candidates/${DEV.candidate}${q}`);
      await expect(main(page).getByText(IW.notFound, { exact: true })).toBeVisible({ timeout: 20_000 });
      await quiet(page);
      await nothingOfCard(page, q);
      expect(await page.content()).not.toContain(DEV.lastName);
    }
    expect(posts, 'no summary request').toEqual([]);
  });
});
