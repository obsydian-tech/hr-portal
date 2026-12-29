import AxeBuilder from '@axe-core/playwright';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { ON_SIGN_IN, avatarButton, expectNoSession } from './support/fixtures';
import { FAILING_MODES } from './support/mod-02/modules-fake';
import { openNav } from './support/mod-02/shell-snapshot';
import { REPO, stripComments } from './support/infra-harness';
import { WHO, drawsIcon, quiet, watchErrors, type Who } from './support/rec-ui/harness';
import { MGR, enterAs, isPhone, noBackendOnly, seedWorld } from './support/nh-301-b/world';
import { forgetSignIn } from './support/sign-in-again';
import {
  LONG_EMAIL, ROWS_A, ROWS_B, TEAM, TEAM_A, TW, cutText, everyWord, expect, homeLink, inSight, isTeamPath, main, nothingOpens, onlyTheseWords, readTable, recordsEntries,
  said, sidebar, sideways, tableRows, test, tryAgain, type Refusal,
} from './support/nh-380-page/team';

/**
 * NH-380 step B (ER-16) · A manager opens My team and sees their own direct team (Jira NH-380, red; lock acceptance-lock/nh-380-page).
 * Spec: onboarding-cards/specs/NH-380.md, D-380.12 to D-380.16, section 4, AC-10 to AC-16. Notes: cards/nh-380-page.md (T-380B.1 up).
 * Every test opens the app at 1280 and 390 against the stand-in of step A's route (support/nh-380-page/team.ts). The words marked "to
 * confirm" (W-380.1 to W-380.4) are tested as written; if Iggie changes one, a child lock moves that line. No dev test: AC-9 of step A
 * (nh-380.spec.ts) proves the role on pepla-dev. The older tests whose lines move are child locks in the same commit (see the notes).
 * Nothing here calls Bedrock or any paid AI.
 */

const HIRE_MINE = /\/hire\/mine$/;
const ON_TEAM = /\/team$/;
const path = (page: Page): string => new URL(page.url()).pathname;
const heading = (page: Page) => main(page).getByRole('heading', { level: 1 });
const tileOf = (page: Page) => page.getByRole('dialog', { name: 'Modules', exact: true }).locator('[data-module="records"]');
const openModules = (page: Page) => page.locator('pp-top-navigation').getByRole('button', { name: 'Modules', exact: true }).click();
/** On a phone: Escape shuts the drawer, and the test goes on only once it is shut (no blanket over the page, the sidebar not open). NH-453: a click that came before the drawer had gone was stopped by the blanket for the whole minute. */
const closeMenu = async (page: Page): Promise<void> => {
  if (!isPhone()) return;
  await expect(sidebar(page), 'the menu has finished opening').toHaveAttribute('data-open', 'true'); // Escape pressed while it is still opening is lost
  await page.keyboard.press('Escape');
  await expect(page.locator('.pp-app-shell__blanket'), 'Escape shuts the menu').toHaveCount(0);
  await expect(sidebar(page), 'the menu is shut').not.toHaveAttribute('data-open', 'true');
};
const values = (rows: string[][]): string[] => rows.flat().filter(Boolean);

/** Every page the browser stops at, by path. */
function visits(page: Page): string[] {
  const seen: string[] = [];
  page.on('framenavigated', (f) => { if (f === page.mainFrame()) seen.push(new URL(f.url()).pathname); });
  return seen;
}
/** Every call to a Recruitment route, whoever answers it. */
function recruitmentCalls(page: Page): string[] {
  const seen: string[] = [];
  page.on('request', (r) => { const u = new URL(r.url()); if (/\/v1\/(feedback-due|candidates|roles|offers|intelligence|interviews)(\/|$)/.test(u.pathname)) seen.push(`${r.method()} ${u.pathname}`); });
  return seen;
}
/** The page has its heading and the team's rows. */
async function rowsShown(page: Page, rows: string[][]): Promise<void> {
  await expect(page).toHaveURL(ON_TEAM);
  await expect(heading(page)).toHaveText(TW.title);
  await expect(tableRows(page)).toHaveCount(rows.length);
  expect(await readTable(page)).toEqual({ head: [...TW.columns], rows });
}
/** Sipho, a manager and nothing else, in a company with Recruitment: signs in, then opens the address. */
async function openTeam(page: Page, signIn: Parameters<typeof enterAs>[1]): Promise<void> {
  await enterAs(page, signIn, MGR.a, HIRE_MINE);
  await page.goto(TEAM);
  await expect(page).toHaveURL(ON_TEAM);
}

test.beforeEach(({ mgr }) => { noBackendOnly(); seedWorld(mgr!); });

// ================================================================ AC-10
test.describe('NH-380 step B · AC-10 Getting there', () => {
  test('AC-10 With Recruitment on a manager still lands on /hire/mine, has Records, My team in the sidebar (marked only on /team), and the Records tile reads "Employee Records" and opens /team; the home link goes to /hire/mine', async ({ page, signIn }) => {
    await enterAs(page, signIn, MGR.a, HIRE_MINE);
    await openNav(page);
    await expect(recordsEntries(page), 'one entry under Records').toHaveText([TW.title]);
    const entry = recordsEntries(page).first();
    await expect(entry).toHaveAttribute('href', TEAM);
    await expect(entry, 'not marked on another page').not.toHaveAttribute('aria-current', 'page');
    expect(await drawsIcon(entry, 'users'), 'the users icon').toBe(true);
    await expect(sidebar(page).getByRole('link', { name: 'My candidates', exact: true }), 'My candidates stays').toHaveCount(1);
    await entry.click();
    await rowsShown(page, ROWS_A);
    await expect(page, 'the browser title').toHaveTitle(/^My team(?: · [^·]+)?$/);
    await openNav(page);
    await expect(recordsEntries(page).first(), 'marked on /team').toHaveAttribute('aria-current', 'page');
    await expect(sidebar(page).locator('[aria-current="page"]'), 'and nothing else is').toHaveCount(1);
    await closeMenu(page);
    await expect(homeLink(page)).toHaveAttribute('href', '/hire/mine');
    if (isPhone()) await homeLink(page).click(); // drawn on a phone only
    else await page.goto('/hire/mine');
    await expect(page, 'the home link opens their first page').toHaveURL(HIRE_MINE);
    await expect(heading(page)).toBeVisible();
    await openModules(page);
    await expect(tileOf(page)).toContainText(TW.tile);
    await expect(tileOf(page)).not.toContainText(TW.myDetails);
    await expect(tileOf(page)).toHaveAttribute('data-state', 'open');
    await tileOf(page).click();
    await rowsShown(page, ROWS_A);
  });

  test('AC-10 A manager who is also an employee keeps "My details" and /me on the tile, has both sidebar entries (My details first), and the home link on /team goes to their own first page', async ({ page, signIn, team }) => {
    team!.teams.set(MGR.employee.email, TEAM_A.slice(1, 3));
    await enterAs(page, signIn, MGR.employee, '/start');
    await openNav(page);
    await expect(recordsEntries(page)).toHaveText([TW.myDetails, TW.title]);
    await closeMenu(page);
    await openModules(page);
    await expect(tileOf(page)).toContainText(TW.myDetails);
    await expect(tileOf(page)).not.toContainText(TW.tile);
    await expect(tileOf(page)).toHaveAttribute('href', '/me');
    await page.goto(TEAM);
    await rowsShown(page, ROWS_A.slice(1, 3));
    await openNav(page);
    await expect(recordsEntries(page), 'both entries in this frame too').toHaveText([TW.myDetails, TW.title]);
    await closeMenu(page);
    await expect(homeLink(page)).toHaveAttribute('href', '/start');
  });

  test('AC-10 A manager who is also an Administrator lands where they did, has My team, and their tile reads "Employee Records" and opens /team', async ({ page, signIn, team }) => {
    team!.teams.set(MGR.admin.email, TEAM_A.slice(0, 1));
    await enterAs(page, signIn, MGR.admin, '/admin/ask-batsi');
    await openNav(page);
    await expect(recordsEntries(page).filter({ hasText: TW.title })).toHaveCount(1);
    await closeMenu(page);
    await openModules(page);
    await expect(tileOf(page)).toContainText(TW.tile);
    await tileOf(page).click();
    await rowsShown(page, ROWS_A.slice(0, 1));
  });

  const OTHERS: Array<[string, Who, string, string[], string, string]> = [
    ['HR', WHO.hrNoTickA, '/hr', ['People'], TW.tile, '/hr/people'],
    ['a Recruiter', WHO.recruiterA, '/hr', ['People'], TW.tile, '/hr/people'],
    ['HR who is also a manager', MGR.hr, '/hr', ['People'], TW.tile, '/hr/people'],
    ['an Administrator', WHO.adminA, '/admin/ask-batsi', ['Change requests'], TW.tile, '/admin/requests'],
    ['an employee', WHO.employeeA, '/start', [TW.myDetails], TW.myDetails, '/me'],
  ];
  for (const [label, who, lands, entries, tile, opens] of OTHERS) {
    test(`AC-10 ${label} has no My team, the same Records entry and tile as before, and /team sends them to ${lands} with no team call`, async ({ page, signIn, team }) => {
      team!.teams.set(who.email, TEAM_A);
      await enterAs(page, signIn, who, lands);
      await quiet(page);
      await openNav(page);
      await expect(sidebar(page).locator(`a[href="${TEAM}"]`), 'no link to /team').toHaveCount(0);
      await expect(sidebar(page).getByText(TW.title, { exact: true })).toHaveCount(0);
      for (const e of entries) await expect(recordsEntries(page).filter({ hasText: e }), `${e} stays under Records`).toHaveCount(1);
      await closeMenu(page);
      await openModules(page);
      await expect(tileOf(page)).toContainText(tile);
      await expect(tileOf(page)).toHaveAttribute('href', opens);
      const seen = visits(page);
      await page.goto(TEAM);
      await expect(page).toHaveURL(lands);
      await expect(heading(page)).toBeVisible();
      await quiet(page);
      await expect(said(page, TW.title)).toHaveCount(0);
      expect(seen, 'straight there, not by way of the sign-in page').not.toContain('/sign-in');
      expect(team!.calls, 'no team call').toEqual([]);
    });
  }

  test('AC-10 A signed-out person and a guest who open /team end on the sign-in page, with no team call', async ({ page, signIn, team }) => {
    await page.goto(TEAM);
    await expect(page, 'signed out').toHaveURL(ON_SIGN_IN);
    await expect(signIn.email).toBeVisible();
    await signIn.signInAs(MGR.guestOnly);
    await expect(signIn.message(TW.refused), 'a guest is refused at sign-in, as today').toBeVisible();
    await page.goto(TEAM);
    await expect(page, 'a guest').toHaveURL(ON_SIGN_IN);
    await expectNoSession(page);
    expect(team!.calls, 'no team call').toEqual([]);
  });
});

// ================================================================ AC-11
test.describe('NH-380 step B · AC-11 A company without Recruitment', () => {
  test('AC-11 With Recruitment off a manager signs in, lands on /team, stays signed in after a reload, /hire/mine sends them to /team, the home link opens /team, and no Recruitment request is made; a guest and a near-name group are still refused', async ({ page, signIn, cognito, modules, mgr, team }) => {
    modules!.answers.A = ['onboarding'];
    const asked = recruitmentCalls(page);
    await enterAs(page, signIn, MGR.a, ON_TEAM);
    await rowsShown(page, ROWS_A);
    await expect(signIn.message(TW.refused)).toHaveCount(0);
    const seen = visits(page);
    await page.reload();
    await rowsShown(page, ROWS_A);
    await openNav(page);
    await expect(recordsEntries(page)).toHaveText([TW.title]);
    await expect(sidebar(page).getByRole('link', { name: 'My candidates', exact: true }), 'no Hire entry').toHaveCount(0);
    await closeMenu(page);
    for (const to of ['/hire/mine', '/hire/roles', '/hr', '/start', '/admin/users', '/sign-in']) {
      await page.goto(to);
      await rowsShown(page, ROWS_A);
    }
    expect(seen.slice(0, -1).filter((p) => p === '/sign-in').length, 'never sent by way of the sign-in page (its own address was opened last)').toBeLessThanOrEqual(1);
    await expect(homeLink(page)).toHaveAttribute('href', TEAM);
    if (isPhone()) { await homeLink(page).click(); await rowsShown(page, ROWS_A); }
    await openModules(page);
    await expect(tileOf(page)).toContainText(TW.tile);
    await expect(tileOf(page)).toHaveAttribute('href', TEAM);
    expect(asked, 'no Recruitment request').toEqual([]);
    expect(mgr!.requests).toEqual([]);
    // A guest and a group whose name is only near: refused with today's line, no session, no team call.
    const calls = team!.calls.length;
    const near: Who = { ...MGR.guestOnly, email: 'palesa.near@sunbird-bakery.co.za', groups: ['managers', 'xmanager', 'HiringManager'] };
    cognito!.addAccount(near);
    modules!.assign(near.email, 'A');
    for (const who of [MGR.guestOnly, near]) {
      await forgetSignIn(page);
      await signIn.open();
      await signIn.signInAs(who);
      await expect(signIn.message(TW.refused), `${who.groups.join(', ')}: refused`).toBeVisible();
      await expect(page).toHaveURL(ON_SIGN_IN);
      await expectNoSession(page);
    }
    expect(team!.calls.length, 'no team call for them').toBe(calls);
  });

  for (const mode of FAILING_MODES) {
    test(`AC-11 With the modules call failing (${mode}) a manager lands on /team, stays signed in after a reload, and /hire/mine and the home link lead to /team, with no Recruitment request`, async ({ page, signIn, modules }) => {
      modules!.mode = mode;
      const asked = recruitmentCalls(page);
      await enterAs(page, signIn, MGR.a, ON_TEAM);
      await rowsShown(page, ROWS_A);
      const seen = visits(page);
      await page.reload();
      await rowsShown(page, ROWS_A);
      await page.goto('/hire/mine');
      await rowsShown(page, ROWS_A);
      await expect(homeLink(page)).toHaveAttribute('href', TEAM);
      expect(seen, 'never by way of the sign-in page').not.toContain('/sign-in');
      expect(asked, 'no Recruitment request').toEqual([]);
    });
  }
});

// ================================================================ AC-12
test.describe('NH-380 step B · AC-12 What it shows', () => {
  test('AC-12 The heading, "5 people" and the five columns with the server\'s rows in the server\'s order; missing values are blank; nothing on the page opens, and it says no word but the spec\'s', async ({ page, signIn, team }) => {
    const errors = watchErrors(page);
    await openTeam(page, signIn);
    await rowsShown(page, ROWS_A);
    await expect(main(page).locator('.pp-page-header__description')).toHaveText(TW.count(5));
    await onlyTheseWords(page, [TW.title, TW.count(5), ...TW.columns, ...values(ROWS_A)], 'five people');
    for (const w of await everyWord(page)) expect(w).not.toMatch(/\bnull\b|\bundefined\b|Invalid Date|NaN/);
    await nothingOpens(page);
    // Pressing a row or a name does nothing.
    const calls = team!.calls.length;
    await tableRows(page).nth(2).getByText('Thandi Mokoena', { exact: true }).click();
    await tableRows(page).nth(2).getByText('Senior Sales Consultant', { exact: true }).click();
    await quiet(page);
    expect(path(page)).toBe(TEAM);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(team!.calls.length).toBe(calls);
    expect(errors, 'no console error').toEqual([]);
  });

  test('AC-12 One person reads "1 person"; a cut list (capped) shows what came, with no word nobody approved', async ({ page, signIn, team }) => {
    team!.teams.set(MGR.a.email, TEAM_A.slice(2, 3));
    await openTeam(page, signIn);
    await rowsShown(page, ROWS_A.slice(2, 3));
    await expect(main(page).locator('.pp-page-header__description')).toHaveText(TW.count(1));
    await onlyTheseWords(page, [TW.title, TW.count(1), ...TW.columns, ...values(ROWS_A)], 'one person');
    team!.teams.set(MGR.a.email, TEAM_A);
    team!.capped = true;
    await page.reload();
    await rowsShown(page, ROWS_A);
    await onlyTheseWords(page, [TW.title, TW.count(5), ...TW.columns, ...values(ROWS_A)], 'a cut list');
  });

  test('AC-12 Another manager, on the same browser without a page load, sees only their own team: a late answer for the first manager never shows, and no team is kept in the browser', async ({ page, signIn, team }) => {
    await openTeam(page, signIn);
    await rowsShown(page, ROWS_A);
    // Sipho opens the page again; the answer is still on its way when he signs out.
    team!.hold(MGR.a.email);
    await openNav(page);
    await sidebar(page).getByRole('link', { name: 'My candidates', exact: true }).click();
    await expect(page).toHaveURL(HIRE_MINE);
    await openNav(page);
    await recordsEntries(page).first().click();
    await expect.poll(() => team!.heldFor(MGR.a.email), { message: 'a fresh read each time the page opens' }).toBe(1);
    await expect(main(page).locator('table'), 'and no earlier team while it is out').toHaveCount(0);
    await avatarButton(page).click();
    await page.getByRole('menuitem', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(ON_SIGN_IN);
    // Lindiwe, company B.
    team!.hold(MGR.b.email);
    await signIn.signInAs(MGR.b);
    await expect(page).toHaveURL(ON_TEAM);
    await expect.poll(() => team!.heldFor(MGR.b.email)).toBe(1);
    const names = values(ROWS_A).filter((v) => /@|Mokoena|Abrahams|Zulu|de Beer/.test(v));
    const noneOfSipho = async (when: string) => { const all = (await everyWord(page)).join(' | '); for (const n of names) expect(all, when).not.toContain(n); };
    await noneOfSipho('before her own team has come');
    team!.release(MGR.a.email);
    await page.waitForTimeout(500);
    await noneOfSipho('after his late answer');
    team!.release(MGR.b.email);
    await rowsShown(page, ROWS_B);
    await quiet(page);
    await noneOfSipho('with her own team');
    const kept = await page.evaluate(() => [localStorage, sessionStorage].flatMap((s) => Object.keys(s).map((k) => `${k}=${s.getItem(k)}`)).join('\n'));
    for (const n of [...names, 'Sibiya', 'hlengiwe.sibiya']) expect(kept, 'no team in the browser\'s storage').not.toContain(n);
  });
});

// ================================================================ AC-13
test.describe('NH-380 step B · AC-13 States', () => {
  test('AC-13 While the team is on its way: skeletons read out as "Loading your team", and no count, row, empty line or failure line', async ({ page, signIn, team }) => {
    await enterAs(page, signIn, MGR.a, HIRE_MINE);
    team!.hold(MGR.a.email);
    await page.goto(TEAM);
    await expect(heading(page)).toHaveText(TW.title);
    const loading = main(page).locator('pp-skeleton-group');
    await expect(loading).toBeVisible();
    await expect(loading).toContainText(TW.loading);
    await expect(loading.locator('pp-skeleton').first()).toBeVisible();
    await onlyTheseWords(page, [TW.title, TW.loading], 'loading');
    team!.release(MGR.a.email);
    await rowsShown(page, ROWS_A);
    await expect(loading).toHaveCount(0);
  });

  test('AC-13 No record linked to the sign-in: "We can\'t find your record. Ask your HR team." and nothing else, never the empty line or a count', async ({ page, signIn, team }) => {
    team!.teams.delete(MGR.a.email);
    await openTeam(page, signIn);
    await expect(said(page, TW.noRecord)).toBeVisible();
    await onlyTheseWords(page, [TW.title, TW.noRecord], 'no record');
    await nothingOpens(page);
    await expect(main(page).locator('table')).toHaveCount(0);
  });

  test('AC-13 A manager with no reports: "No one in your team yet", never the no record line', async ({ page, signIn, team }) => {
    team!.teams.set(MGR.a.email, []);
    await openTeam(page, signIn);
    await expect(said(page, TW.empty)).toBeVisible();
    await onlyTheseWords(page, [TW.title, TW.empty, TW.count(0)], 'no reports');
    await nothingOpens(page);
    await expect(main(page).locator('table')).toHaveCount(0);
  });

  const FAILURES: Array<[string, Refusal]> = [['500', { status: 500 }], ['403', { status: 403, body: { error: 'Forbidden' } }], ['404', { status: 404, body: { message: 'Not Found' } }], ['no connection', 'offline'], ['an answer that is not JSON', 'not-json']];
  for (const [label, refusal] of FAILURES) {
    test(`AC-13 A failed read (${label}) says "Your team could not be loaded." with Try again, never an empty team; Try again repeats the call once and shows the rows`, async ({ page, signIn, team }) => {
      team!.refusals.push(refusal, refusal);
      await openTeam(page, signIn);
      const failed = async () => {
        await expect(said(page, TW.failed)).toBeVisible();
        await expect(tryAgain(page)).toBeVisible();
        await onlyTheseWords(page, [TW.title, TW.failed, TW.tryAgain], `failed (${label})`);
        await expect(main(page).locator('table')).toHaveCount(0);
      };
      await failed();
      await quiet(page);
      expect(team!.calls.length, 'the page does not try again by itself').toBe(1);
      await tryAgain(page).click();
      await expect.poll(() => team!.calls.length).toBe(2);
      await failed();
      team!.hold(MGR.a.email);
      await tryAgain(page).click();
      await expect.poll(() => team!.heldFor(MGR.a.email)).toBe(1);
      await expect(main(page).locator('pp-skeleton-group'), 'loading again').toBeVisible();
      await expect(said(page, TW.failed)).toHaveCount(0);
      team!.release(MGR.a.email);
      await rowsShown(page, ROWS_A);
      await expect(said(page, TW.failed)).toHaveCount(0);
      expect(team!.calls.length, 'one call for each press').toBe(3);
      expect(path(page), 'still on the page').toBe(TEAM);
    });
  }

  test('AC-13 A paused company: the frame\'s banner shows on /team and the team can still be read', async ({ page, context, signIn, modules }) => {
    modules!.answers.A = []; // a paused company's modules read as none (NH-395)
    await context.route((u) => /\/v1\/company\/?$/.test(u.pathname) && u.hostname.endsWith('.invalid'), (r) => (r.request().method() === 'OPTIONS' ? r.fallback()
      : r.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Sunbird Bakery', paused: true }) })));
    await enterAs(page, signIn, MGR.a, ON_TEAM);
    await expect(page.locator('pp-banner').getByText(TW.paused, { exact: true })).toBeVisible();
    await rowsShown(page, ROWS_A);
  });
});

// ================================================================ AC-14
test('NH-380 step B · AC-14 One GET /v1/me/team each time the page opens, naming no person and no company, and no People, employees or Show call', async ({ page, signIn, team }) => {
  const seen: string[] = [];
  await enterAs(page, signIn, MGR.a, HIRE_MINE);
  await quiet(page);
  page.on('request', (r) => { const u = new URL(r.url()); if (r.method() !== 'OPTIONS' && /\/v1\//.test(u.pathname)) seen.push(`${r.method()} ${u.pathname}${u.search}`); });
  const once = async (when: string) => {
    await rowsShown(page, ROWS_A);
    await quiet(page);
    expect(seen.filter((c) => isTeamPath(c.split(' ')[1]!.split('?')[0]!)), when).toEqual(['GET /v1/me/team']);
    expect(seen.filter((c) => /\/v1\/(people|employees|verifications)(\/|\?|$)|reveal|\/v1\/me\/details/.test(c)), `${when}: no other record is read`).toEqual([]);
    seen.length = 0;
  };
  await openNav(page);
  await recordsEntries(page).first().click();
  await once('opened from the sidebar');
  await page.reload();
  await once('reloaded');
  expect(team!.calls.every((c) => c.search === '' && !c.body), 'nothing in the query or a body').toBe(true);
  expect(team!.calls.map((c) => [c.email, c.status]), 'as the signed-in manager, with their ID token').toEqual([[MGR.a.email, 200], [MGR.a.email, 200]]);
});

// ================================================================ AC-15 (and the same page at 1280)
test.describe('NH-380 step B · AC-15 Phone, and nothing cut at either width', () => {
  test('AC-15 The heading, count, menu button and every row are in sight, not under the top bar; at 390 rows stack with their labels; a 60-character email wraps and nothing is cut or scrolls sideways', async ({ page, signIn, team }) => {
    const people = structuredClone(TEAM_A);
    people[3]!.email = LONG_EMAIL;
    team!.teams.set(MGR.a.email, people);
    const rows = ROWS_A.map((r, i) => (i === 3 ? [r[0]!, r[1]!, LONG_EMAIL, r[3]!, r[4]!] : r));
    await openTeam(page, signIn);
    await rowsShown(page, rows);
    if (isPhone()) await expect(page.getByRole('button', { name: 'Open menu' })).toBeInViewport();
    await inSight(page, heading(page), 'the heading');
    await inSight(page, main(page).getByText(TW.count(5), { exact: true }), 'the count');
    for (const row of rows) for (const v of row.filter(Boolean)) await inSight(page, tableRows(page).nth(rows.indexOf(row)).getByText(v, { exact: true }), `${row[0]}: ${v}`);
    expect(await cutText(page), 'nothing in the table is cut').toEqual([]);
    expect(await sideways(page), 'nothing scrolls sideways').toBeLessThanOrEqual(0);
    if (!isPhone()) return;
    const stacked = await tableRows(page).nth(2).locator('td').evaluateAll((cs) => cs.map((c) => ({ y: Math.round(c.getBoundingClientRect().y), label: getComputedStyle(c, '::before').content.replace(/^"|"$/g, '') })));
    expect(new Set(stacked.map((c) => c.y)).size, 'the row stacks: the kit draws its five values on at least three lines, not one').toBeGreaterThanOrEqual(3);
    expect(stacked.slice(1).map((c) => c.label), 'with the column\'s label').toEqual(TW.columns.slice(1));
    const lines = await tableRows(page).nth(3).getByText(LONG_EMAIL, { exact: true }).evaluate((e) => { const r = document.createRange(); r.selectNodeContents(e); return new Set([...r.getClientRects()].map((x) => Math.round(x.y))).size; });
    expect(lines, 'the long email wraps').toBeGreaterThan(1);
    await openNav(page);
    await expect(recordsEntries(page).first()).toBeInViewport();
  });

  test('AC-15 The no record, empty and failure lines are in sight at both widths, nothing scrolls sideways, and Try again is at least 44 px high at 390', async ({ page, signIn, team }) => {
    team!.teams.delete(MGR.a.email);
    await openTeam(page, signIn);
    await inSight(page, heading(page), 'the heading');
    await inSight(page, said(page, TW.noRecord), 'the no record line');
    expect(await sideways(page)).toBeLessThanOrEqual(0);
    team!.teams.set(MGR.a.email, []);
    await page.reload();
    await inSight(page, said(page, TW.empty), 'the empty line');
    expect(await sideways(page)).toBeLessThanOrEqual(0);
    team!.refusals.push({ status: 500 });
    await page.reload();
    await inSight(page, said(page, TW.failed), 'the failure line');
    await inSight(page, tryAgain(page), 'Try again');
    expect(await sideways(page)).toBeLessThanOrEqual(0);
    if (isPhone()) expect((await tryAgain(page).boundingBox())!.height, 'Try again is at least 44 px').toBeGreaterThanOrEqual(43.5);
  });
});

// ================================================================ AC-16
test.describe('NH-380 step B · AC-16 Design system and access', () => {
  test('AC-16 Each state is made of the parts the spec names and no others, with one level-one heading, and axe finds nothing serious or critical', async ({ page, signIn, team }) => {
    // The parts of D-380.15 and AC-16, with the pieces those parts are drawn from.
    const PARTS = ['pp-page-header', 'pp-table-wrap', 'pp-avatar', 'pp-person-status', 'pp-lozenge', 'pp-empty-state', 'pp-section-message', 'pp-section-message-actions', 'pp-skeleton-group', 'pp-skeleton'];
    const check = async (state: string, needs: string[]) => {
      // The frame keeps its own account menu in the same area; it is not the page's.
      const used = await main(page).evaluate((m) => [...new Set([...m.querySelectorAll('*')].filter((e) => !e.closest('pp-dropdown-menu')).map((e) => e.localName).filter((n) => n.startsWith('pp-')))]);
      expect(used.filter((n) => !PARTS.includes(n)), `${state}: no other design system part`).toEqual([]);
      for (const n of needs) expect(used, `${state}: uses ${n}`).toContain(n);
      await expect(page.getByRole('heading', { level: 1 }), `${state}: one level-one heading`).toHaveCount(1);
      const styled = await main(page).evaluate((m) => [...m.querySelectorAll('*')].flatMap((e) => [...e.classList]).filter((c) => !/^(pp-|ng-|lucide)/.test(c)));
      expect([...new Set(styled)], `${state}: only the design system's classes`).toEqual([]);
      const bad = (await new AxeBuilder({ page }).analyze()).violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
      expect(bad.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`), `${state}: axe`).toEqual([]);
    };
    await openTeam(page, signIn);
    await rowsShown(page, ROWS_A);
    await check('the team', ['pp-page-header', 'pp-table-wrap', 'pp-avatar', 'pp-person-status']);
    await expect(main(page).locator('table'), 'the kit\'s table').toHaveClass(/(^| )pp-table( |$)/);
    await expect(tableRows(page).locator('pp-avatar'), 'an avatar for each person').toHaveCount(5);
    await expect(tableRows(page).locator('pp-person-status'), 'a status for each person').toHaveCount(5);
    team!.teams.set(MGR.a.email, []);
    await page.reload();
    await expect(said(page, TW.empty)).toBeVisible();
    await check('no reports', ['pp-page-header', 'pp-empty-state']);
    team!.teams.delete(MGR.a.email);
    await page.reload();
    await expect(said(page, TW.noRecord)).toBeVisible();
    await check('no record', ['pp-page-header']);
    team!.refusals.push({ status: 500 });
    await page.reload();
    await expect(said(page, TW.failed)).toBeVisible();
    await check('failed', ['pp-page-header', 'pp-section-message']);
    await expect(tryAgain(page)).toHaveClass(/(^| )pp-button( |$)/);
    team!.hold(MGR.a.email);
    await page.reload();
    await expect(main(page).locator('pp-skeleton-group')).toBeVisible();
    await check('loading', ['pp-page-header', 'pp-skeleton-group']);
    team!.release(MGR.a.email);
  });

  test('AC-16 The /team route is in the manager frame behind the guard, the page carries no styles of its own, and verify:design passes', async ({}, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop-1280', 'Reads files: once is enough.');
    const app = join(REPO, 'pepla-web', 'src', 'app');
    const routes = stripComments(readFileSync(join(app, 'app.routes.ts'), 'utf8'));
    const from = routes.search(/path:\s*'team'/);
    expect(from, 'app.routes.ts has the route team').toBeGreaterThan(-1);
    const upTo = routes.slice(from, from + 900);
    expect(upTo, 'with accessGuard').toMatch(/canActivate:\s*\[\s*accessGuard\(/);
    expect(upTo, 'in ManagerShell').toMatch(/ManagerShell\b/);
    const file = /import\('\.\/([^']+)'\)(?:(?!import\()[\s\S])*?title:\s*'My team · Naleko People'/.exec(upTo)?.[1];
    expect(file, 'the page, titled "My team · Naleko People"').toBeTruthy();
    const at = join(app, `${file}.ts`);
    expect(existsSync(at)).toBe(true);
    const src = stripComments(readFileSync(at, 'utf8'));
    expect(src, 'no styles of its own').not.toMatch(/\bstyles\s*:|\bstyleUrls?\s*:|<style|\sstyle\s*=|\[style[.\]]|\[attr\.style\]|\[ngStyle\]/);
    expect(src, 'stacks on a phone').toMatch(/\bppTable\b/);
    const v = spawnSync(process.execPath, [join(REPO, 'pepla-web', 'scripts', 'verify-design.mjs')], { cwd: join(REPO, 'pepla-web'), encoding: 'utf8', timeout: 120_000 });
    expect(v.status, `verify:design passes (${(v.stdout + v.stderr).slice(-500)})`).toBe(0);
  });
});
