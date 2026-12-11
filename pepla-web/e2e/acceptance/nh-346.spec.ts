import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { ON_DEV, avatarButton, ON_SIGN_IN } from './support/fixtures';
import { navItems, openNav } from './support/mod-02/shell-snapshot';
import { forgetSignIn } from './support/sign-in-again';
import { enter, quiet, watchErrors, WHO, type Who } from './support/rec-ui/harness';
import { P as REC, flag as recFlag, test as recTest, tileId as recTileId } from './support/rec-ui-05/flags-fake';
import { KIT } from './support/nh-301-b/kit';
import { MGR, MW, enterAs, isPhone, mainText, noBackendOnly, seedTasks, seedWorld } from './support/nh-301-b/world';
import { ROW } from './support/nh-346/kit-row';
import {
  A, ALL11, B_TILE, CODES, FW, HIDDEN, NEVER, OFFER_TILE_ID, OTHER, VOTES, companyIn, drawer, expect, flagRows, main, norm, pairs, readRows, taskRows, test,
  watchRequests, type Shown, type TilesFake,
} from './support/nh-346/tiles';

/**
 * NH-346 · Batsi's flags and "Why" on the hiring manager's own pages (Jira NH-346, amber, standard lane; lock acceptance-lock/nh-346).
 * Spec: /mnt/project-files/onboarding-cards/specs/NH-346.md (rules 1 to 10 with 1a, AC-1 to AC-11 with AC-1a, D-346.1 to .11), checked in
 * NH-346-spec-check.md (round 1 PASS ON CONDITION, F-1 to F-5 fixed; round 2 PASS). Notes and the choices these tests take where the spec is
 * silent: cards/nh-346.md (T-346.1 up).
 *
 * The world is NH-301 step B's, imported and not edited (support/nh-301-b/world.ts: Sipho Ndlovu, MGR.a, hires for Fleet controller and
 * Warehouse supervisor and owes four feedback items). support/nh-346/tiles.ts answers the tiles route on top of it with the list each test sets.
 * The kit row (AC-11) is support/nh-346/kit-row.ts, generated from the design system kit at the ref support/nh-301-b/kit.ts names (`KIT.ref`);
 * no ref is typed in these files. Every test runs at 1280 and 390 wide unless it says why not. No dev test (D-346.10).
 * Nothing here calls Bedrock or any paid AI: the tiles fixture refuses and notes every model host and Ask Batsi's chat route (AC-9).
 */

const HIRE_MINE = /\/hire\/mine(\?.*)?$/;
const path = (page: Page): string => new URL(page.url()).pathname;
type Fx = { page: Page; signIn: Parameters<typeof enterAs>[1] };

/** Signs a manager in, lands on /hire/mine and waits for its reads to settle. */
async function land(fx: Fx, who: Who = MGR.a): Promise<void> {
  await enterAs(fx.page, fx.signIn, who, HIRE_MINE);
  await expect(main(fx.page).getByRole('heading', { level: 1 })).toHaveText(MW.title);
  await quiet(fx.page);
}
/** The My tasks tab's count and the card's count line ('' when the card has none). */
async function counts(page: Page): Promise<{ tab: number | null; line: string }> {
  const t = main(page).getByRole('tab', { name: /^My tasks/ });
  const c = t.locator('.pp-tabs__count');
  const tab = (await c.count()) && norm(await c.innerText()) !== '' ? Number(norm(await c.innerText())) : null;
  const card = main(page).locator('.pp-card').filter({ has: page.getByRole('heading', { name: MW.tasksHeading, exact: true, level: 2 }) });
  const s = card.locator('.pp-card__subtitle');
  return { tab, line: (await s.count()) ? norm(await s.innerText()) : '' };
}
const titlesOf = async (page: Page): Promise<string[]> => (await taskRows(page).locator('.pp-proposal__title').allInnerTexts()).map(norm);
const rowOf = (page: Page, title: string): Locator => flagRows(page).filter({ has: page.locator('.pp-proposal__title', { hasText: new RegExp(`^\\s*${esc(title)}\\s*$`) }) });
const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const noteOf = (page: Page, title: string): Locator => main(page).locator('.pp-section-message--agent').filter({ has: page.getByRole('heading', { name: title, exact: true }) });
const notes = (page: Page): Locator => main(page).locator('.pp-section-message--agent');
const set = (tiles: TilesFake, who: Who, keys: readonly string[], extra: Shown['tile'][] = []) => tiles.set(who, [...keys.map((k) => A[k]!.tile), ...extra]);
async function openRecord(page: Page, id: string): Promise<void> {
  await page.goto(`/hire/mine/candidates/${id}`);
  await expect(main(page).locator('.pp-person-header').first()).toBeVisible();
  await quiet(page);
}
async function whyPage(page: Page, base: string, id: string): Promise<void> {
  await page.goto(`${base}/${encodeURIComponent(id)}`);
  await quiet(page);
}
/** The Why page's own content: heading, sub-title, rows ([] when there is no list). */
async function readWhyPage(page: Page): Promise<{ heading: string; sub: string; rows: Array<[string, string]> }> {
  const h = main(page).getByRole('heading', { level: 1 });
  const heading = (await h.count()) ? norm(await h.first().innerText()) : '';
  const s = main(page).locator('.pp-page-header__description');
  const sub = (await s.count()) ? norm(await s.first().innerText()) : '';
  const dl = main(page).locator('dl').first();
  return { heading, sub, rows: (await dl.count()) ? await pairs(dl) : [] };
}

// ---------------------------------------------------------------- AC-1 Rows
test.describe('NH-346 · AC-1 Flag rows in My tasks', () => {
  test('AC-1 After the 4 feedback rows, exactly 3 flag rows in the answer\'s order: mark, server title, meta, due lozenge, one Why link and one Open candidate link to /hire/mine/candidates/{id}; no offer, menu, HR or /hire/why link; tab count and line 7', async ({ page, signIn, mgr, tiles }) => {
    noBackendOnly();
    seedWorld(mgr!);
    set(tiles!, MGR.a, ['overTime', 'offer', 'feedback'], HIDDEN);
    await land({ page, signIn });
    const titles = await titlesOf(page);
    expect(titles.slice(0, 4), 'the feedback rows come first, as before').toEqual([MW.taskTitle('Tendai', 'Ncube'), MW.taskTitle('Vusi', 'Naidoo'), MW.taskTitle('Palesa', 'Mofokeng'), MW.taskTitle('Ayanda', 'Mkhize')]);
    expect(titles.slice(4), 'then the flags, in the server\'s order; the summary tile and the unapproved rule never show').toEqual([A.overTime!.tile.title, A.offer!.tile.title, A.feedback!.tile.title]);
    const got = await readRows(flagRows(page));
    expect(got.map((r) => [r.mark, r.title, r.meta, r.lozenge])).toEqual(['overTime', 'offer', 'feedback'].map((k) => [FW.noticed, A[k]!.tile.title, A[k]!.meta, A[k]!.lozenge]));
    for (const [i, k] of ['overTime', 'offer', 'feedback'].entries()) {
      const r = got[i]!;
      const t = A[k]!.tile;
      expect(r.links.filter((l) => l.name === FW.why), `${t.title}: one "Why Batsi flagged this" link`).toHaveLength(1);
      expect(r.links.filter((l) => l.name === FW.openCandidate), `${t.title}: one "Open candidate" link`).toEqual([{ name: FW.openCandidate, href: `/hire/mine/candidates/${t.entityId}`, button: true }]);
      expect(r.links.map((l) => l.name).sort(), `${t.title}: no other link`).toEqual([FW.openCandidate, FW.why].sort());
      expect(r.buttons, `${t.title}: no menu button, no other button`).toEqual([]);
      expect(r.links.filter((l) => /^\/(hire\/offers|hire\/candidates|hire\/why|hr)(\/|$)/.test(l.href ?? '')), `${t.title}: no link to an HR page, an offer or /hire/why`).toEqual([]);
    }
    await expect(main(page).getByText('Open offer', { exact: true })).toHaveCount(0);
    expect(await counts(page), 'tab count and line count feedback plus flags').toEqual({ tab: 7, line: MW.things(7) });
    expect(await main(page).locator(`[href*="${OFFER_TILE_ID}"]`).count(), 'the offer id is never linked').toBe(0);
    expect(await mainText(page), 'the offer id is never on screen').not.toContain(OFFER_TILE_ID);
  });
});

// ---------------------------------------------------------------- AC-1a No vote flags
test.describe('NH-346 · AC-1a No vote flags on a manager\'s pages', () => {
  test('AC-1a With all 11 rules: 9 flag rows, never Strong no or Panel split, never the voter\'s name; the count leaves them out; their Why pages show the not-found state; the record drops those two notes and keeps the others; decider or not', async ({ page, signIn, mgr, tiles }) => {
    noBackendOnly();
    seedWorld(mgr!); // Bongani (Strong no) has can_decide true; Pule (Panel split) has can_decide false
    set(tiles!, MGR.a, ALL11);
    await land({ page, signIn });
    const shown = ALL11.filter((k) => !(VOTES as readonly string[]).includes(k));
    expect((await titlesOf(page)).slice(4), 'the 9 other flags, in the server\'s order').toEqual(shown.map((k) => A[k]!.tile.title));
    expect(await counts(page)).toEqual({ tab: 13, line: MW.things(13) });
    const text = await mainText(page);
    for (const k of VOTES) expect(text, `no "${A[k]!.tile.title}"`).not.toContain(A[k]!.tile.title);
    expect(await page.locator('body').innerText(), 'the voter\'s name is nowhere on the page').not.toContain('Lerato Dube');
    expect(text).not.toMatch(/Strong no|Panel split/);
    for (const k of VOTES) {
      await whyPage(page, '/hire/mine/why', A[k]!.tile.id);
      await expect(main(page).getByText(FW.notFound, { exact: true }), `${k}: the Why page is the not-found state`).toBeVisible();
      const body = await page.locator('body').innerText();
      expect(body, `${k}: not the title`).not.toContain(A[k]!.tile.title);
      expect(body, `${k}: not the voter`).not.toContain('Lerato Dube');
      expect(body, `${k}: not the id`).not.toContain(A[k]!.tile.id);
    }
    // The record of each candidate: the vote note is gone, the candidate's other notes stay.
    await openRecord(page, 'cand-m-bongani');
    await expect(noteOf(page, A.overTime!.tile.title), 'Bongani keeps his Over time note').toHaveCount(1);
    await expect(noteOf(page, A.strongNo!.tile.title), 'no Strong no note (the manager may decide Bongani)').toHaveCount(0);
    await openRecord(page, 'cand-m-pule');
    await expect(noteOf(page, A.missed!.tile.title), 'Pule keeps his Missed interview note').toHaveCount(1);
    await expect(noteOf(page, A.panel!.tile.title), 'no Panel split note (the manager may not decide Pule)').toHaveCount(0);
    expect(await page.locator('body').innerText()).not.toContain('Lerato Dube');
    await expect(notes(page)).toHaveCount(1);
  });

  test('AC-1a The cut is the manager\'s only: the same flags the manager does not see stay on a Recruiter\'s Today, with links to /hire/why', async ({ page, signIn, mgr, tiles }) => {
    noBackendOnly();
    seedWorld(mgr!);
    // The same flags for the manager (cut) and for a Recruiter who is also a manager (not cut).
    set(tiles!, MGR.a, ['strongNo', 'panel', 'missed']);
    set(tiles!, MGR.recruiter, ['strongNo', 'panel', 'missed']);
    await land({ page, signIn });
    expect((await titlesOf(page)).slice(4), 'the manager sees only Missed interview').toEqual([A.missed!.tile.title]);
    await forgetSignIn(page);
    await enterAs(page, signIn, MGR.recruiter, '/hr');
    await quiet(page);
    for (const k of ['strongNo', 'panel', 'missed']) {
      const row = main(page).getByRole('listitem').filter({ has: page.locator('.pp-proposal__title', { hasText: A[k]!.tile.title }) });
      await expect(row, `Today shows "${A[k]!.tile.title}" to the Recruiter`).toHaveCount(1);
      await expect(row.getByRole('link', { name: FW.why })).toHaveAttribute('href', `/hire/why/${A[k]!.tile.id}`);
    }
  });
});

// The Recruiter's record is answered by REC-UI-05's world (support/rec-ui-05/flags-fake.ts, used as it is), whose record fixture the
// NH-301 step B world does not carry. A guard: green before the build too (T-346.3).
recTest.describe('NH-346 · AC-1a The Recruiter\'s record is unchanged', () => {
  recTest('AC-1a A Recruiter\'s record still shows the Strong no and Panel split notes, each with its Why link to /hire/why/{id}', async ({ page, signIn, cognito, modules, hire, flags }) => {
    recTest.skip(ON_DEV, 'Runs in the no-backend run only: it needs the fake API.');
    flags!.assign(REC.recruiter);
    await enter(page, signIn, cognito, modules, hire, REC.recruiter);
    for (const key of ['strongNo', 'panel'] as const) {
      const f = recFlag(key);
      await page.goto(`/hire/candidates/${f.cand}`);
      await expect(main(page).locator('.pp-person-header').first()).toBeVisible();
      await quiet(page);
      const note = noteOf(page, f.title);
      await expect(note, `${key}: the Recruiter's record keeps the note`).toHaveCount(1);
      await expect(note.getByRole('link', { name: FW.why })).toHaveAttribute('href', `/hire/why/${recTileId(f)}`);
    }
  });
});

// ---------------------------------------------------------------- AC-2 The Approve offers tick
const TICKED: Who = {
  email: 'buhle.khoza@sunbird-bakery.co.za', givenName: 'Buhle', familyName: 'Khoza', full: 'Buhle Khoza', groups: ['manager', 'perm-approve-offers'],
  password: MGR.a.password, company: 'A', lands: '/hire/mine',
};
test.describe('NH-346 · AC-2 Approve offers tick', () => {
  test('AC-2 A manager who also holds the Approve offers tick: the approval flag\'s meta never starts "Approve offer:" and its button is "Open candidate"', async ({ page, signIn, cognito, modules, hire, mgr, tiles }) => {
    noBackendOnly();
    seedWorld(mgr!);
    if (cognito!.subOf(TICKED.email) === undefined) cognito!.addAccount(TICKED);
    modules!.assign(TICKED.email, 'A');
    hire!.assign(TICKED);
    mgr!.assign(TICKED);
    tiles!.assign(TICKED);
    set(tiles!, TICKED, ['approval']);
    await land({ page, signIn }, TICKED);
    const [r] = await readRows(flagRows(page));
    expect(r, 'one flag row').toBeTruthy();
    expect(r!.title).toBe(A.approval!.tile.title);
    expect(r!.meta, 'the meta line of a person without the tick').toBe(A.approval!.meta);
    expect(r!.meta.startsWith('Approve offer:')).toBe(false);
    expect(r!.links.filter((l) => l.button).map((l) => [l.name, l.href])).toEqual([[FW.openCandidate, `/hire/mine/candidates/${A.approval!.tile.entityId}`]]);
    expect(await mainText(page)).not.toMatch(NEVER);
  });
});

// ---------------------------------------------------------------- AC-3 Empty and failures
test.describe('NH-346 · AC-3 Empty and failures', () => {
  test('AC-3 Both empty: "No one yet" and no count line; feedback empty and one flag: that row and "1 thing needs you"', async ({ page, signIn, mgr, tiles }) => {
    noBackendOnly();
    seedWorld(mgr!);
    mgr!.tasks.set(MGR.a.email, []);
    tiles!.set(MGR.a, []);
    await land({ page, signIn });
    await expect(main(page).getByText(MW.empty, { exact: true })).toBeVisible();
    expect(await counts(page)).toEqual({ tab: null, line: '' });
    expect(tiles!.reads(MGR.a.email), 'the tiles were read').toHaveLength(1);
    set(tiles!, MGR.a, ['missed']);
    await page.reload();
    await expect(main(page).getByRole('heading', { level: 1 })).toHaveText(MW.title);
    await quiet(page);
    expect(await titlesOf(page)).toEqual([A.missed!.tile.title]);
    expect(await counts(page)).toEqual({ tab: 1, line: MW.things(1) });
    await expect(main(page).getByText(MW.empty, { exact: true })).toHaveCount(0);
  });

  test('AC-3 Tiles 500, 403, {} or a dropped connection: the feedback rows and count show as with no flags, no new words, no new console error', async ({ page, signIn, mgr, tiles }) => {
    noBackendOnly();
    seedWorld(mgr!);
    const errors = watchErrors(page);
    tiles!.set(MGR.a, []);
    await land({ page, signIn });
    const base = { text: await mainText(page), counts: await counts(page), errors: [...errors] };
    expect(base.counts).toEqual({ tab: 4, line: MW.things(4) });
    expect(tiles!.reads(MGR.a.email), 'the empty tiles answer was read').toHaveLength(1);
    set(tiles!, MGR.a, ['overTime', 'missed']);
    for (const [label, status, body] of [['500', 500, undefined], ['403', 403, { error: 'Forbidden' }], ['{}', 200, {}], ['a dropped connection', 0, undefined]] as const) {
      errors.length = 0;
      const before = tiles!.reads(MGR.a.email).length;
      tiles!.fail(status, body);
      // The failing answer comes after the feedback rows have drawn (T-346.7), so a build that turns a late tiles failure into a
      // failure line or an error is caught whatever order the two answers would arrive in.
      tiles!.hold();
      await page.reload();
      await expect(taskRows(page)).toHaveCount(4);
      await expect.poll(() => tiles!.heldCount, { message: `${label}: the tiles read is waiting` }).toBe(1);
      tiles!.release();
      await expect(main(page).getByRole('heading', { level: 1 })).toHaveText(MW.title);
      await quiet(page);
      expect(tiles!.reads(MGR.a.email).length, `${label}: the tiles were read`).toBe(before + 1);
      expect(await mainText(page), `${label}: the page reads exactly as with an empty tiles answer`).toBe(base.text);
      expect(await counts(page), `${label}: the count`).toEqual(base.counts);
      await expect(flagRows(page), `${label}: no flag row`).toHaveCount(0);
      expect(errors, `${label}: no console error beyond the empty answer's`).toEqual(base.errors);
      tiles!.lift();
    }
  });

  test('AC-3 Feedback 500: the failure line with Try again and no flag row; Try again reads both again and then shows both', async ({ page, signIn, mgr, tiles }) => {
    noBackendOnly();
    seedWorld(mgr!);
    set(tiles!, MGR.a, ['overTime']);
    mgr!.refuse('GET', /\/v1\/feedback-due$/, 500);
    await land({ page, signIn });
    await expect(main(page).getByText(MW.tasksFailed, { exact: true })).toBeVisible();
    await expect(main(page).locator('.pp-agent-mark'), 'no flag row while the feedback list failed').toHaveCount(0);
    expect(await mainText(page)).not.toContain(A.overTime!.tile.title);
    const fb = mgr!.to('GET', /\/v1\/feedback-due$/).length;
    const tl = tiles!.reads(MGR.a.email).length;
    expect(tl, 'the tiles were read on opening').toBe(1);
    mgr!.lift();
    await main(page).getByRole('button', { name: MW.tryAgain, exact: true }).click();
    await quiet(page);
    expect(mgr!.to('GET', /\/v1\/feedback-due$/).length, 'Try again reads the feedback list again').toBe(fb + 1);
    expect(tiles!.reads(MGR.a.email).length, 'and the tiles again').toBe(tl + 1);
    expect((await titlesOf(page)).at(-1)).toBe(A.overTime!.tile.title);
    expect(await counts(page)).toEqual({ tab: 5, line: MW.things(5) });
  });

  test('AC-3 A slow tiles answer never holds the feedback rows: they show first, then the flag row joins and the count moves from 4 to 5', async ({ page, signIn, mgr, tiles }) => {
    noBackendOnly();
    seedWorld(mgr!);
    set(tiles!, MGR.a, ['decision']);
    tiles!.hold();
    await enterAs(page, signIn, MGR.a, HIRE_MINE);
    await expect(taskRows(page)).toHaveCount(4);
    await expect.poll(() => tiles!.heldCount, { message: 'the tiles read is waiting' }).toBe(1);
    expect(await counts(page), 'before the tiles answer').toEqual({ tab: 4, line: MW.things(4) });
    await expect(flagRows(page)).toHaveCount(0);
    tiles!.release();
    await expect(flagRows(page)).toHaveCount(1);
    expect(await titlesOf(page)).toEqual([MW.taskTitle('Tendai', 'Ncube'), MW.taskTitle('Vusi', 'Naidoo'), MW.taskTitle('Palesa', 'Mofokeng'), MW.taskTitle('Ayanda', 'Mkhize'), A.decision!.tile.title]);
    await expect.poll(() => counts(page)).toEqual({ tab: 5, line: MW.things(5) });
  });
});

// ---------------------------------------------------------------- AC-4 Reads
test.describe('NH-346 · AC-4 Reads', () => {
  test('AC-4 Opening /hire/mine reads the tiles exactly once with no query, plus the three lists; nothing else, no write; no tile action at any time', async ({ page, signIn, mgr, tiles }) => {
    noBackendOnly();
    seedWorld(mgr!);
    set(tiles!, MGR.a, ['overTime', 'missed']);
    await land({ page, signIn });
    await expect(flagRows(page)).toHaveCount(2);
    const calls = mgr!.requests.map((c) => `${c.method} ${c.path}`);
    expect(calls.filter((c) => c === 'GET /v1/intelligence/tiles'), 'one tiles read').toHaveLength(1);
    expect(tiles!.queries, 'the tiles read carries no query').toEqual([]);
    expect(calls.filter((c) => c === 'GET /v1/feedback-due'), 'one read of the feedback owed').toHaveLength(1);
    expect(calls.filter((c) => !/^GET \/v1\/(feedback-due|candidates|intelligence\/tiles)$/.test(c)), 'nothing else is read on opening').toEqual([]);
    expect(mgr!.requests.filter((c) => c.method !== 'GET'), 'no write').toEqual([]);
    const lists = mgr!.requests.filter((c) => c.path.endsWith('/v1/candidates'));
    expect(lists.every((c) => c.query['mine'] === 'true'), 'the three lists are the manager\'s own').toBe(true);
    // Use the rows: the Why, its close, Open candidate. No tile action is ever sent.
    const row = rowOf(page, A.missed!.tile.title);
    if (isPhone()) {
      await row.getByRole('link', { name: FW.why }).click();
      await expect(page).toHaveURL(new RegExp(`/hire/mine/why/${A.missed!.tile.id}$`));
      await page.goBack();
    } else {
      await row.getByRole('link', { name: FW.why }).click();
      await expect(drawer(page)).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(drawer(page)).toHaveCount(0);
    }
    await quiet(page);
    await rowOf(page, A.missed!.tile.title).getByRole('link', { name: FW.openCandidate }).click();
    await expect(page).toHaveURL(new RegExp(`/hire/mine/candidates/${A.missed!.tile.entityId}`));
    await quiet(page);
    expect(tiles!.actions, 'no acknowledge, dismiss or snooze request').toEqual([]);
    expect(mgr!.requests.filter((c) => c.method !== 'GET'), 'still no write').toEqual([]);
  });
});

// ---------------------------------------------------------------- AC-5 Why on a wide screen
async function expectDrawer(page: Page, s: Shown, link: Locator, how: 'Close' | 'Escape'): Promise<void> {
  const at = page.url();
  await link.click();
  const d = drawer(page);
  await expect(d, `${s.tile.title}: the drawer opens`).toBeVisible();
  await expect(d.getByRole('heading', { name: FW.why, exact: true })).toBeVisible();
  await expect(d).toContainText(s.tile.title);
  expect(await pairs(d.locator('dl').first()), `${s.tile.title}: the Why rows`).toEqual(s.rows);
  expect(page.url(), 'the address does not change').toBe(at);
  if (how === 'Close') await d.locator('button:not([aria-label])').filter({ hasText: new RegExp(`^\\s*${FW.close}\\s*$`) }).click();
  else await page.keyboard.press('Escape');
  await expect(drawer(page)).toHaveCount(0);
  await expect(link, `${how} gives focus back to the link`).toBeFocused();
  expect(page.url()).toBe(at);
}
test.describe('NH-346 · AC-5 Why on a wide screen', () => {
  test('AC-5 From My tasks rows and from the record\'s Batsi note under /hire/mine: the existing drawer with the title and the rows of a time rule, a quiet rule, an offer rule and a rule with no "What it saw"; Close and Escape give focus back; the address stays', async ({ page, signIn, mgr, tiles }) => {
    noBackendOnly();
    test.skip(isPhone(), 'Wide screen only: at 390 wide the link goes to a page (AC-6).');
    seedWorld(mgr!);
    const keys = ['overTime', 'quiet', 'offer', 'missed'] as const;
    set(tiles!, MGR.a, keys);
    await land({ page, signIn });
    for (const [i, k] of keys.entries()) await expectDrawer(page, A[k]!, rowOf(page, A[k]!.tile.title).getByRole('link', { name: FW.why }), i % 2 ? 'Escape' : 'Close');
    for (const k of keys) {
      await openRecord(page, A[k]!.tile.entityId!);
      const link = noteOf(page, A[k]!.tile.title).getByRole('link', { name: FW.why });
      await expect(link).toHaveAttribute('href', `/hire/mine/why/${A[k]!.tile.id}`);
      await expectDrawer(page, A[k]!, link, k === 'quiet' ? 'Escape' : 'Close');
    }
  });
});

// ---------------------------------------------------------------- AC-6 Why on a phone, and the Why page
async function expectWhyPage(page: Page, s: Shown, where: string): Promise<void> {
  await expect(page, `${where}: the address`).toHaveURL(new RegExp(`/hire/mine/why/${esc(s.tile.id)}$`));
  await expect(main(page).getByRole('heading', { level: 1 })).toHaveText(FW.why);
  expect(await readWhyPage(page), `${where}: heading, sub-title and rows`).toEqual({ heading: FW.why, sub: s.tile.title, rows: s.rows });
  await expect(page).toHaveTitle(FW.title);
  // The manager frame: the "My candidates" entry, no HR text, no Ask Batsi.
  await openNav(page);
  await expect(navItems(page).filter({ hasText: new RegExp(`^${MW.entry}$`) }), `${where}: the sidebar entry My candidates`).toBeVisible();
  const all = await page.locator('body').innerText();
  expect(all, `${where}: no HR text`).not.toMatch(/\bHR\b/);
  expect(all, `${where}: no Ask Batsi`).not.toContain('Ask Batsi');
  await page.keyboard.press('Escape');
}
test.describe('NH-346 · AC-6 Why on a phone and the manager\'s Why page', () => {
  test('AC-6 At 390 wide the My tasks rows\' and the record note\'s Why links go to /hire/mine/why/{id} (href too) inside the manager frame, with the same rows', async ({ page, signIn, mgr, tiles }) => {
    noBackendOnly();
    test.skip(!isPhone(), 'Phone width only: on a wide screen the links open the drawer (AC-5).');
    seedWorld(mgr!);
    const keys = ['overTime', 'approval', 'missed'] as const;
    set(tiles!, MGR.a, keys);
    await land({ page, signIn });
    for (const k of keys) {
      const link = rowOf(page, A[k]!.tile.title).getByRole('link', { name: FW.why });
      await expect(link, `${k}: href`).toHaveAttribute('href', `/hire/mine/why/${A[k]!.tile.id}`);
      await link.click();
      await quiet(page);
      await expectWhyPage(page, A[k]!, `My tasks row ${k}`);
      await page.goto('/hire/mine');
      await quiet(page);
    }
    await openRecord(page, A.overTime!.tile.entityId!);
    const link = noteOf(page, A.overTime!.tile.title).getByRole('link', { name: FW.why });
    await expect(link).toHaveAttribute('href', `/hire/mine/why/${A.overTime!.tile.id}`);
    await link.click();
    await quiet(page);
    await expectWhyPage(page, A.overTime!, 'record note');
  });

  test('AC-6 /hire/mine/why/{id} opened directly shows the same page at 1280 and 390; an unknown id, another manager\'s and company B\'s tile id show the not-found state without the id', async ({ page, signIn, mgr, tiles }) => {
    noBackendOnly();
    seedWorld(mgr!);
    set(tiles!, MGR.a, ['quiet', 'feedback']);
    tiles!.set(MGR.other, [OTHER]);
    tiles!.set(MGR.b, [B_TILE]);
    await land({ page, signIn });
    for (const k of ['quiet', 'feedback'] as const) {
      await whyPage(page, '/hire/mine/why', A[k]!.tile.id);
      await expectWhyPage(page, A[k]!, `direct ${k}`);
    }
    for (const [label, id, words] of [['an unknown id', 'nh346-made-up-9f2c', 'nh346-made-up-9f2c'], ['another manager\'s tile', OTHER.id, OTHER.title], ['company B\'s tile', B_TILE.id, B_TILE.title]] as const) {
      await whyPage(page, '/hire/mine/why', id);
      await expect(main(page).getByText(FW.notFound, { exact: true }), `${label}: the not-found state`).toBeVisible();
      const body = await page.locator('body').innerText();
      expect(body, `${label}: the id is not on screen`).not.toContain(id);
      expect(body, `${label}: none of its words`).not.toContain(words);
      expect(path(page), `${label}: the address stays`).toBe(`/hire/mine/why/${id}`);
    }
  });

  test('AC-6 A manager opening /hire/why/{own tile id} does not see the Why page and ends on /hire/mine; a Recruiter\'s Today and record links stay /hire/why/{id}', async ({ page, signIn, mgr, tiles }) => {
    noBackendOnly();
    seedWorld(mgr!);
    set(tiles!, MGR.a, ['decision']);
    set(tiles!, MGR.recruiter, ['decision']);
    await land({ page, signIn });
    await expect(flagRows(page), 'the manager has the flag on My tasks').toHaveCount(1);
    await page.goto(`/hire/why/${A.decision!.tile.id}`);
    await quiet(page);
    await expect(page, 'the HR Why page turns the manager away to /hire/mine').toHaveURL(HIRE_MINE);
    expect(path(page)).toBe('/hire/mine');
    expect(await readWhyPage(page)).not.toEqual(expect.objectContaining({ heading: FW.why }));
    await forgetSignIn(page);
    await enterAs(page, signIn, MGR.recruiter, '/hr');
    await quiet(page);
    const row = main(page).getByRole('listitem').filter({ has: page.locator('.pp-proposal__title', { hasText: A.decision!.tile.title }) });
    await expect(row.getByRole('link', { name: FW.why }), 'the Recruiter\'s Today link').toHaveAttribute('href', `/hire/why/${A.decision!.tile.id}`);
    if (isPhone()) {
      await row.getByRole('link', { name: FW.why }).click();
      await expect(page, 'a Recruiter on a phone goes to /hire/why').toHaveURL(new RegExp(`/hire/why/${A.decision!.tile.id}$`));
    }
  });
});

// ---------------------------------------------------------------- AC-7 Who
test.describe('NH-346 · AC-7 Who', () => {
  test('AC-7 A Recruiter who also holds manager ends on /hr from /hire/mine and from /hire/mine/why/{id}; a signed-out visitor ends on the sign-in page', async ({ page, signIn, mgr, tiles }) => {
    noBackendOnly();
    seedWorld(mgr!);
    set(tiles!, MGR.recruiter, ['decision']);
    await page.goto(`/hire/mine/why/${A.decision!.tile.id}`);
    await expect(page, 'signed out: the sign-in page').toHaveURL(ON_SIGN_IN);
    await expect(page.locator('body')).not.toContainText(A.decision!.tile.title);
    await enterAs(page, signIn, MGR.recruiter, '/hr');
    await quiet(page);
    await page.goto(`/hire/mine/why/${A.decision!.tile.id}`);
    await quiet(page);
    await expect(page).toHaveURL('/hr');
    expect(path(page), 'the final address').toBe('/hr');
    await page.goto('/hire/mine');
    await quiet(page);
    expect(path(page), 'as today for /hire/mine').toBe('/hr');
  });

  for (const [label, who] of [['a plain employee', WHO.employeeA], ['HR without the Recruitment tick', WHO.hrNoTickA]] as const) {
    test(`AC-7 ${label} opening /hire/mine/why/{id} does not end on the manager Why page and reads no tiles`, async ({ page, signIn, mgr, tiles }) => {
      noBackendOnly();
      seedWorld(mgr!);
      set(tiles!, MGR.a, ['decision']);
      await enterAs(page, signIn, who, who.lands!);
      await quiet(page);
      await page.goto(`/hire/mine/why/${A.decision!.tile.id}`);
      await quiet(page);
      expect(path(page), 'the final address is not under /hire/mine').not.toMatch(/^\/hire\/mine/);
      expect(await page.locator('body').innerText()).not.toContain(A.decision!.tile.title);
      expect(tiles!.reads(), 'no tiles read').toEqual([]);
    });
  }

  test('AC-7 Recruitment off: the manager is refused as today and no tiles request is made, on /hire/mine or /hire/mine/why/{id}', async ({ page, signIn, modules, mgr, tiles }) => {
    noBackendOnly();
    seedWorld(mgr!);
    set(tiles!, MGR.a, ['decision']);
    modules!.answers.A = ['onboarding'];
    await signIn.open();
    await signIn.signInAs(MGR.a);
    await quiet(page);
    expect(path(page), 'not on /hire/mine').not.toMatch(/^\/hire\/mine/);
    await page.goto(`/hire/mine/why/${A.decision!.tile.id}`);
    await quiet(page);
    expect(path(page), 'not on the manager\'s Why page').not.toMatch(/^\/hire\/mine/);
    expect(await page.locator('body').innerText()).not.toContain(A.decision!.tile.title);
    expect(tiles!.reads(), 'no tiles request').toEqual([]);
    // Recruitment back on: the same manager reaches the page and its tiles (so the refusal above was the module, not the test).
    modules!.answers.A = ['onboarding', 'recruitment'];
    await forgetSignIn(page);
    await land({ page, signIn });
    await expect(flagRows(page)).toHaveCount(1);
  });
});

// ---------------------------------------------------------------- AC-8 Company walk
test.describe('NH-346 · AC-8 Company walk', () => {
  test('AC-8 B\'s manager cannot see A\'s flag on /hire/mine/why/{A id}; no request carries a company id or key; sign-out and B\'s sign-in without a reload shows none of A\'s rows, notes or Why text', async ({ page, signIn, modules, mgr, tiles }) => {
    noBackendOnly();
    seedWorld(mgr!);
    modules!.answers.B = ['onboarding', 'recruitment'];
    set(tiles!, MGR.a, ['overTime', 'missed']);
    tiles!.set(MGR.b, [B_TILE]);
    const raw = watchRequests(page);
    await land({ page, signIn });
    await expect(flagRows(page)).toHaveCount(2);
    await openRecord(page, A.overTime!.tile.entityId!);
    await expect(notes(page)).toHaveCount(1);
    await whyPage(page, '/hire/mine/why', A.missed!.tile.id);
    await expect(main(page).getByRole('heading', { level: 1 })).toHaveText(FW.why);
    await page.goto('/hire/mine');
    await quiet(page);
    // Sign out in the app and sign B in, with no reload in between.
    await avatarButton(page).click();
    await page.getByRole('menuitem', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(ON_SIGN_IN);
    const A_WORDS = [A.overTime!.tile.title, A.missed!.tile.title, A.overTime!.meta, A.missed!.meta, 'Bongani Mthembu', 'Pule Maseko'];
    // B's tiles read is held while B's page draws, so a copy of A's flags kept until B's answer comes is caught (lock check F-1).
    tiles!.hold();
    await signIn.signInAs(MGR.b);
    await expect(page).toHaveURL(HIRE_MINE);
    await expect(main(page).getByRole('heading', { level: 1 })).toHaveText(MW.title);
    await expect.poll(() => tiles!.heldCount, 'B\'s tiles read is held').toBe(1);
    await expect(main(page).getByRole('heading', { name: MW.tasksHeading, level: 2 }).or(main(page).getByText(MW.tasksFailed))).toBeVisible();
    const held = await page.locator('body').innerText();
    tiles!.release();
    for (const w of A_WORDS) expect(held, `while B's tiles are on the way, B sees none of A's words: "${w}"`).not.toContain(w);
    await quiet(page);
    const seen = await page.locator('body').innerText();
    for (const w of A_WORDS) expect(seen, `B sees none of A's words: "${w}"`).not.toContain(w);
    expect((await titlesOf(page)).at(-1), 'B sees B\'s own flag').toBe(B_TILE.title);
    for (const id of [A.missed!.tile.id, A.overTime!.tile.id]) {
      await whyPage(page, '/hire/mine/why', id);
      await expect(main(page).getByText(FW.notFound, { exact: true }), `B on A's Why ${id}: not found`).toBeVisible();
      const body = await page.locator('body').innerText();
      for (const w of [...A_WORDS, id]) expect(body).not.toContain(w);
    }
    expect(tiles!.reads(MGR.b.email).length, 'B\'s own tiles read').toBeGreaterThan(0);
    const carrying = raw.map((r) => [r.split('\n')[0], companyIn(r)] as const).filter(([, f]) => f.length);
    expect(carrying, 'no request carries a company id or company key').toEqual([]);
    expect(raw.filter((r) => /intelligence\/tiles/.test(r.split('\n')[0]!)).length, 'the walk saw the tiles requests').toBeGreaterThan(1);
  });
});

// ---------------------------------------------------------------- AC-9 No model
test.describe('NH-346 · AC-9 No model', () => {
  test('AC-9 My tasks with flags, the Why (drawer or page), the manager\'s Why page and the record call no model host and not Ask Batsi\'s chat route', async ({ page, signIn, mgr, tiles }) => {
    noBackendOnly();
    seedWorld(mgr!);
    set(tiles!, MGR.a, ['overTime', 'quietStrong']);
    await land({ page, signIn });
    await expect(flagRows(page)).toHaveCount(2);
    await rowOf(page, A.quietStrong!.tile.title).getByRole('link', { name: FW.why }).click();
    await quiet(page);
    if (isPhone()) await expect(page).toHaveURL(new RegExp(`/hire/mine/why/${A.quietStrong!.tile.id}$`));
    else await expect(drawer(page)).toBeVisible();
    await whyPage(page, '/hire/mine/why', A.overTime!.tile.id);
    await expect(main(page).getByRole('heading', { level: 1 })).toHaveText(FW.why);
    await openRecord(page, A.overTime!.tile.entityId!);
    await expect(notes(page)).toHaveCount(1);
    expect(tiles!.modelCalls, 'no model host and no Ask Batsi chat request').toEqual([]);
  });
});

// ---------------------------------------------------------------- AC-10 Phone
test.describe('NH-346 · AC-10 Phone', () => {
  test('AC-10 At 390 wide every flag row\'s title, link and button is visible and clear of the top bar; the Why page shows heading, sub-title and rows; no sideways scroll', async ({ page, signIn, mgr, tiles }) => {
    noBackendOnly();
    test.skip(!isPhone(), 'Phone width only (rule 9).');
    seedWorld(mgr!);
    set(tiles!, MGR.a, ['overTime', 'approval', 'feedback', 'quietStrong']);
    await land({ page, signIn });
    const bar = (await page.locator('pp-top-navigation').boundingBox())!;
    const sideways = async (): Promise<number> => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    await expect(flagRows(page)).toHaveCount(4);
    for (const row of await flagRows(page).all()) {
      for (const part of [row.locator('.pp-proposal__title'), row.getByRole('link', { name: FW.why }), row.getByRole('link', { name: FW.openCandidate })]) {
        await part.scrollIntoViewIfNeeded();
        await expect(part).toBeVisible();
        const b = (await part.boundingBox())!;
        expect(b.y, 'clear of the top bar').toBeGreaterThanOrEqual(bar.y + bar.height - 1);
        expect(b.x, 'not cut off on the left').toBeGreaterThanOrEqual(0);
        expect(b.x + b.width, 'not cut off on the right').toBeLessThanOrEqual(391);
        const top = await part.evaluate((el) => { const r = el.getBoundingClientRect(); const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!at && (el === at || el.contains(at)); });
        expect(top, 'nothing covers it').toBe(true);
      }
    }
    expect(await sideways(), 'My tasks: no sideways scroll').toBeLessThanOrEqual(0);
    await whyPage(page, '/hire/mine/why', A.overTime!.tile.id);
    await expect(main(page).getByRole('heading', { level: 1 })).toBeVisible();
    await expect(main(page).locator('.pp-page-header__description')).toBeVisible();
    for (const dt of await main(page).locator('dl dt').all()) await expect(dt).toBeVisible();
    const h = (await main(page).getByRole('heading', { level: 1 }).boundingBox())!;
    expect(h.y, 'the Why heading is clear of the top bar').toBeGreaterThanOrEqual(bar.y + bar.height - 1);
    expect(await readWhyPage(page)).toEqual({ heading: FW.why, sub: A.overTime!.tile.title, rows: A.overTime!.rows });
    expect(await sideways(), 'the Why page: no sideways scroll').toBeLessThanOrEqual(0);
  });
});

// ---------------------------------------------------------------- AC-11 Kit and words
const WEB = join(__dirname, '..', '..');
const APP = join(WEB, 'src', 'app', 'features', 'recruitment');
async function classesOf(loc: Locator): Promise<string[]> {
  return loc.evaluate((m) => {
    const s = new Set<string>();
    for (const el of [m, ...m.querySelectorAll('*')]) for (const c of el.classList) if (c.startsWith('pp-')) s.add(c);
    return [...s].sort();
  });
}
test.describe('NH-346 · AC-11 Kit and words', () => {
  test('AC-11 Each flag row is the kit\'s "Batsi noticed" row of My tasks (agent mark, title, meta, due lozenge, one small button) plus the Why link first in its actions, without the More actions button; the page uses only the kit\'s parts', async ({ page, signIn, mgr, tiles }) => {
    noBackendOnly();
    test.info().annotations.push({ type: 'design system ref', description: `read from support/nh-301-b/kit.ts: ${KIT.ref}` });
    seedWorld(mgr!);
    set(tiles!, MGR.a, ['overTime', 'missed']);
    await land({ page, signIn });
    const screen = KIT.screens[isPhone() ? 'My tasks on a phone' : 'My tasks'];
    for (const k of ['overTime', 'missed'] as const) {
      const row = rowOf(page, A[k]!.tile.title);
      const got = await classesOf(row);
      const allowed = new Set([...ROW.classes, ...ROW.whyLink]);
      expect(got.filter((c) => !allowed.has(c) && !/^pp-lozenge--|^pp-icon/.test(c)), `${k}: no part the kit row does not draw (but the Why link)`).toEqual([]);
      const need = ROW.classes.filter((c) => !(ROW.leftOut as readonly string[]).includes(c) && (k === 'overTime' || !/^pp-lozenge/.test(c)));
      expect(need.filter((c) => !got.includes(c)), `${k}: every kit part of the row is there`).toEqual([]);
      for (const c of ROW.leftOut) expect(got, `${k}: no ${c} (More actions, D-346.5)`).not.toContain(c);
      const [r] = await readRows(row);
      const order = r!.actions.map((a) => a.replace(/:.*$/, ''));
      expect(order, `${k}: the Why link first (as on HR's Today row), then the lozenge when due, then one small button`).toEqual(k === 'overTime' ? ['link', 'lozenge', 'button'] : ['link', 'button']);
      await expect(row.locator('.pp-proposal__titles > .pp-agent-mark, .pp-proposal__titles > pp-agent-mark .pp-agent-mark').first(), `${k}: the mark is in the titles`).toHaveText(FW.noticed);
      await expect(row.getByRole('link', { name: FW.openCandidate })).toHaveClass(/pp-button--small/);
    }
    // The page as a whole: My tasks' kit parts plus the kit row's (the Why link is a pp-link).
    const all = await classesOf(main(page));
    const kitParts = new Set([...screen.main, ...ROW.classes, ...ROW.whyLink]);
    expect(all.filter((c) => !kitParts.has(c) && !/^pp-deadline|^pp-lozenge--|^pp-icon/.test(c)), 'My tasks with flag rows: no part the kit does not draw').toEqual([]);
  });

  test('AC-11 Only the words of rule 10: none of the "Never" words, no score number, no signal code, on My tasks, the Why and the record notes; no style attribute in the screen files this card changes', async ({ page, signIn, mgr, tiles }) => {
    noBackendOnly();
    seedWorld(mgr!);
    set(tiles!, MGR.a, ALL11, HIDDEN);
    await land({ page, signIn });
    await expect(flagRows(page)).toHaveCount(9);
    const texts: Array<[string, string]> = [['My tasks', await page.locator('body').innerText()]];
    const labels = await main(page).locator('[aria-label]').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') ?? ''));
    texts.push(['My tasks labels', labels.join(' | ')]);
    for (const k of ['overTime', 'approval', 'quietStrong'] as const) {
      await whyPage(page, '/hire/mine/why', A[k]!.tile.id);
      await expect(main(page).getByRole('heading', { level: 1 })).toHaveText(FW.why);
      texts.push([`Why ${k}`, await page.locator('body').innerText()]);
    }
    await openRecord(page, 'cand-m-kagiso');
    texts.push(['record notes', (await notes(page).allInnerTexts()).join('\n')]);
    for (const [where, t] of texts) {
      expect(t, `${where}: no "Never" word`).not.toMatch(NEVER);
      expect(t, `${where}: no signal code or rule id`).not.toMatch(CODES);
      expect(t, `${where}: no score (82%, 2.1, 4.5)`).not.toMatch(/\b82%|\b2\.1\b|\b4\.5\b|\bScore\b/);
    }
    for (const f of ['mine.page.ts', 'why.ts', 'candidate-record.page.ts']) {
      const src = readFileSync(join(APP, f), 'utf8');
      expect(src, `${f}: no style attribute`).not.toMatch(/\sstyle="|\[style\]|\[style\.|ngStyle/);
    }
  });
});

// ---------------------------------------------------------------- the world is unchanged
test.describe('NH-346 · The NH-301 step B page with no flags', () => {
  test('AC-3 With an empty tiles answer My tasks is exactly NH-301 step B\'s: the four feedback rows, "4 things need you", no Batsi mark; the tiles are read', async ({ page, signIn, mgr, tiles }) => {
    noBackendOnly();
    seedWorld(mgr!);
    seedTasks(mgr!);
    tiles!.set(MGR.a, []);
    await land({ page, signIn });
    await expect(taskRows(page)).toHaveCount(4);
    await expect(main(page).locator('.pp-agent-mark')).toHaveCount(0);
    expect(await counts(page)).toEqual({ tab: 4, line: MW.things(4) });
    expect(tiles!.reads(MGR.a.email), 'one tiles read').toHaveLength(1);
  });
});
