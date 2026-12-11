import type { Locator, Page } from '@playwright/test';
import type { CognitoFake } from './support/cognito-fake';
import { ON_DEV, avatarButton, type SignInPage } from './support/fixtures';
import type { ModulesFake } from './support/mod-02/modules-fake';
import { WHO, enter, quiet, watchErrors, type HireFake, type Who } from './support/rec-ui/harness';
import { boardNow, createButton, expect, fill, meet, openDrawer, test, type AddFake } from './support/rec-ui-02/add';

/**
 * NH-357 · The board header reads "Hiring manager undefined" (green, page only). Lock `acceptance-lock/nh-357`, no child lock.
 * Spec: onboarding-cards/specs/NH-357.md (AC-1 to AC-7, D-357.1 and D-357.2); spec check: specs/NH-357-spec-check.md (F-2, F-3).
 * Notes: cards/nh-357.md.
 *
 * The header of a role's board says "{n} candidates · Hiring manager {name}". The real role answer (lambda roles-read.mjs shapeRole)
 * carries `hiring_manager_id` and no `hiring_manager_name`, so the page must take the name from the role's own non-blank name, else
 * from the company's hiring managers it already reads (`GET /v1/roles/options`, `hiring_managers`), else show "{n} candidates" alone.
 *
 * The shared harness (support/rec-ui/harness.ts) always gives a role its name and always answers the options with 200. These tests
 * change that inside this file only, per test: they delete or blank the role's name in the fake world, refuse the options with the
 * harness's own `refuse()`, or change the fake company's hiring managers list. No shared support file is edited.
 *
 * Words: none new. "{n} candidates · Hiring manager {name}" is today's line; "{n} candidates" alone is D-357.1 (the Candidates list's
 * own words). Every test runs at 1280 and 390 wide, signed in as Recruiter A (Thandi Dube), role Fleet controller (6 candidates,
 * hiring manager Sipho Ndlovu, id hm-sipho). No dev test (spec: nothing here needs a real role, permission, table or sign-in).
 * Nothing here calls Bedrock or any paid AI.
 *
 * Pinned where the spec is silent (also in cards/nh-357.md):
 *  - T-357.1 The header line is found by its words: the one element next to the page's heading (inside the heading's own
 *    block) whose text starts "{n} candidates"; the columns' "2 candidates" badges are not it. Exactly one such element, and its whole text is compared (so "6 candidates · Hiring manager" with nothing after it, or a trailing "·",
 *    fails). No class name or file text is pinned.
 *  - T-357.2 "Nowhere in the page's main text" means `main`'s visible text (innerText), at both widths.
 *  - T-357.3 AC-7 holds the options answer for 1.5 seconds: while it is held, neither the header line nor the board is shown, and
 *    when it is let go the header comes with the list's name. A load is counted from the moment the board's address is opened;
 *    the shell's own reads before that are not the board's.
 *  - T-357.4 AC-7's "no extra call for the name" also means no `GET /v1/hiring-managers` and no other `GET /v1/roles...` read while
 *    the board loads.
 *  - T-357.5 Standing line 6 (added after lock check round 1, F-1): the company's hiring managers the page holds are company data.
 *    Recruiter A opens Fleet controller, signs out from the avatar menu, and Recruiter B signs in on the same page load (no reload, a
 *    marker on window proves it), then moves inside the app to a company B role whose hiring manager (hm-b-lindiwe) has no name on
 *    the role: the header reads exactly "0 candidates · Hiring manager Lindiwe Peters" and no company A hiring manager is named.
 */

const noBackendOnly = () => test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the fake API.');

type Fx = { page: Page; signIn: SignInPage; cognito: CognitoFake | null; modules: ModulesFake | null; hire: HireFake | null; add: AddFake | null };

const ROLE = 'role-fleet';
const TITLE = 'Fleet controller';
const SIPHO = 'Sipho Ndlovu';
const BOARD_URL = `/hire/pipeline?role=${ROLE}&view=board`;
const STAGE_NAMES = ['Applied', 'Screening', 'Interview', 'Offer', 'Hired'];

const main = (page: Page): Locator => page.locator('main');
const h1 = (page: Page): Locator => page.locator('main h1').first();
/** T-357.1: the header's description, found by its words next to the page's heading (the columns' "2 candidates" badges are not it). */
const headerLine = (page: Page): Locator => h1(page).locator('xpath=..').getByText(/^\s*\d+ candidates\b/);

/** The fake role as the server stores it. */
const fleet = (hire: HireFake) => hire.world.roles.find((r) => r.role_id === ROLE) as { hiring_manager_name?: string; hiring_manager_id: string };
/** As dev sends it: the role answer has the hiring manager's id and no name at all (the key is gone, not empty). */
function noNameOnRole(hire: HireFake): void {
  delete fleet(hire).hiring_manager_name;
}
function nameOnRole(hire: HireFake, name: string): void {
  fleet(hire).hiring_manager_name = name;
}
/** The options answer fails: 500, every time (the add drawer and a reload read it again). */
function optionsFail(hire: HireFake): void {
  hire.refuse({ method: 'GET', path: /\/v1\/roles\/options$/, status: 500, body: { error: 'Internal Server Error' }, once: false });
}

const roleReads = (hire: HireFake, from: number) => hire.calls.filter((c) => c.seq > from && c.method === 'GET' && new RegExp(`/v1/roles/${ROLE}$`).test(c.path));
const optionReads = (hire: HireFake, from: number) => hire.calls.filter((c) => c.seq > from && c.method === 'GET' && /\/v1\/roles\/options$/.test(c.path));
/** Every read the name could come from: roles, the role, the options, the old hiring managers route. */
const nameReads = (hire: HireFake, from: number) => hire.calls.filter((c) => c.seq > from && c.method === 'GET' && /\/v1\/(roles(\/[^/]+)?|hiring-managers)$/.test(c.path)).map((c) => c.path.replace(/^.*\/v1\//, '/v1/'));
const lastSeq = (hire: HireFake) => hire.calls.at(-1)?.seq ?? 0;

async function enterAs(fx: Fx, who: Who = WHO.recruiterA): Promise<void> {
  meet(fx.hire, who);
  await enter(fx.page, fx.signIn, fx.cognito, fx.modules, fx.hire, who);
  await quiet(fx.page);
}

/** Opens the board of Fleet controller and waits for the heading and the columns. */
async function openBoard(page: Page): Promise<void> {
  await page.goto(BOARD_URL);
  await expect(h1(page)).toHaveText(TITLE);
  await expect(main(page).locator('.pp-pipeline').first()).toBeVisible();
  await quiet(page);
}

/** The header line reads exactly `line`, is the only such line, is visible, and the page says no "undefined" or "null". */
async function headerIs(page: Page, line: string): Promise<void> {
  await expect(headerLine(page), 'one header line').toHaveCount(1);
  await expect(headerLine(page)).toBeVisible();
  await expect(headerLine(page)).toHaveText(line);
  const text = await main(page).innerText();
  expect(text, '"undefined" nowhere in the page').not.toMatch(/undefined/i);
  expect(text, '"null" nowhere in the page').not.toMatch(/\bnull\b/i);
}

/** No name could be found: the line is "{n} candidates" alone, no "Hiring manager", no "·", no error line; the board is there. */
async function headerWithoutName(page: Page, n: number): Promise<void> {
  await headerIs(page, `${n} candidates`);
  const line = (await headerLine(page).textContent()) ?? '';
  expect(line, 'no "·" left in').not.toContain('·');
  const text = await main(page).innerText();
  expect(text, 'no "Hiring manager" with nothing after it').not.toMatch(/Hiring manager/);
  expect(text, 'no hiring manager is guessed').not.toMatch(/Sipho|Ndlovu|Farai|Precious/);
  await expect(main(page).getByText(/could not be (loaded|found)|Try again|went wrong/i), 'no error line').toHaveCount(0);
  await expect(main(page).locator('.pp-section-message--danger'), 'no danger message').toHaveCount(0);
  expect(Object.keys(await boardNow(page)), 'all five columns').toEqual(STAGE_NAMES);
}

/** Adds Nandi Khumalo to Fleet controller from the board's own Add candidate and waits for the drawer to close. */
async function addOne(fx: Fx): Promise<void> {
  const d = await openDrawer(fx.page);
  await fill(d, { first: 'Nandi', last: 'Khumalo', email: 'nandi.khumalo@example.org', role: TITLE });
  await createButton(d).click();
  await expect(d).toHaveCount(0);
  await expect.poll(() => fx.add!.posts.map((p) => p.status), 'one add, answered 201').toEqual([201]);
}

// ================================================================ AC-1 to AC-3: where the name comes from
test.describe('NH-357 AC-1 to AC-3 Where the hiring manager\'s name comes from', () => {
  test.beforeEach(noBackendOnly);

  test('AC-1 The role answer has the hiring manager\'s id and no name (as dev sends it): the header reads "6 candidates · Hiring manager Sipho Ndlovu" and "undefined" appears nowhere', async ({ page, signIn, cognito, modules, hire, add }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, add };
    const errors = watchErrors(page);
    noNameOnRole(hire!);
    await enterAs(fx);
    const from = lastSeq(hire!);
    await openBoard(page);
    const answer = roleReads(hire!, from)[0]!;
    expect(answer.status, 'the role was read').toBe(200);
    expect(fleet(hire!).hiring_manager_id, 'the role points at Sipho by id').toBe('hm-sipho');
    await headerIs(page, `6 candidates · Hiring manager ${SIPHO}`);
    expect(errors, 'no console error').toEqual([]);
  });

  for (const blank of ['', '   ']) {
    test(`AC-2 The role answer's name is ${blank ? 'only spaces' : 'empty'} ("${blank}"): it is no name, and the header takes Sipho Ndlovu from the company's hiring managers`, async ({ page, signIn, cognito, modules, hire, add }) => {
      const fx: Fx = { page, signIn, cognito, modules, hire, add };
      const errors = watchErrors(page);
      nameOnRole(hire!, blank);
      await enterAs(fx);
      await openBoard(page);
      await headerIs(page, `6 candidates · Hiring manager ${SIPHO}`);
      expect((await headerLine(page).textContent()) ?? '', 'no doubled or trailing spaces').not.toMatch(/\s{2}|\s$/);
      expect(errors, 'no console error').toEqual([]);
    });
  }

  test('AC-3 The role answer carries its own name "Sipho Ndlovu" and the company\'s list names that id "S. Ndlovu": the header shows the role\'s own name', async ({ page, signIn, cognito, modules, hire, add }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, add };
    const errors = watchErrors(page);
    nameOnRole(hire!, SIPHO);
    hire!.world.options.A.hiring_managers = hire!.world.options.A.hiring_managers.map((m) => (m.id === 'hm-sipho' ? { ...m, name: 'S. Ndlovu' } : m));
    await enterAs(fx);
    await openBoard(page);
    await headerIs(page, `6 candidates · Hiring manager ${SIPHO}`);
    expect(await main(page).innerText(), 'the list\'s other spelling is not shown').not.toContain('S. Ndlovu');
    expect(errors, 'no console error').toEqual([]);
  });
});

// ================================================================ AC-4 and AC-5: no name to be found
test.describe('NH-357 AC-4 and AC-5 No name to be found', () => {
  test.beforeEach(noBackendOnly);

  test('AC-4 No name on the role and the options read answers 500: the header reads exactly "6 candidates", with no "Hiring manager", no "·", no "undefined" and no error line; the board keeps its five columns', async ({ page, signIn, cognito, modules, hire, add }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, add };
    const errors = watchErrors(page);
    noNameOnRole(hire!);
    await enterAs(fx);
    optionsFail(hire!);
    const from = lastSeq(hire!);
    await openBoard(page);
    expect(optionReads(hire!, from).map((c) => c.status), 'the options read was made and failed').toEqual([500]);
    await headerWithoutName(page, 6);
    expect(errors, 'no console error').toEqual([]);
  });

  test('AC-5 No name on the role and the company\'s hiring managers do not include the role\'s hiring manager (the person left): the header reads exactly "6 candidates", with the same checks as AC-4', async ({ page, signIn, cognito, modules, hire, add }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, add };
    const errors = watchErrors(page);
    noNameOnRole(hire!);
    hire!.world.options.A.hiring_managers = hire!.world.options.A.hiring_managers.filter((m) => m.id !== 'hm-sipho');
    await enterAs(fx);
    const from = lastSeq(hire!);
    await openBoard(page);
    expect(optionReads(hire!, from).map((c) => c.status), 'the options read answered 200').toEqual([200]);
    await headerWithoutName(page, 6);
    expect(errors, 'no console error').toEqual([]);
  });
});

// ================================================================ AC-6: the count stays live
test.describe('NH-357 AC-6 The count stays live', () => {
  test.beforeEach(noBackendOnly);

  test('AC-6 With the name from the company\'s list, adding a candidate turns the header into "7 candidates · Hiring manager Sipho Ndlovu"', async ({ page, signIn, cognito, modules, hire, add }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, add };
    const errors = watchErrors(page);
    noNameOnRole(hire!);
    await enterAs(fx);
    await openBoard(page);
    await headerIs(page, `6 candidates · Hiring manager ${SIPHO}`);
    await addOne(fx);
    await expect(headerLine(page)).toHaveText(`7 candidates · Hiring manager ${SIPHO}`);
    await headerIs(page, `7 candidates · Hiring manager ${SIPHO}`);
    expect(errors, 'no console error').toEqual([]);
  });

  test('AC-6 With no name to be found (options 500), adding a candidate turns the header into "7 candidates"', async ({ page, signIn, cognito, modules, hire, add }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, add };
    const errors = watchErrors(page);
    noNameOnRole(hire!);
    await enterAs(fx);
    optionsFail(hire!);
    await openBoard(page);
    await headerWithoutName(page, 6);
    await addOne(fx);
    await expect(headerLine(page)).toHaveText('7 candidates');
    await headerWithoutName(page, 7);
    expect(errors, 'no console error').toEqual([]);
  });
});

// ================================================================ AC-7: the same reads, no flash
test.describe('NH-357 AC-7 The same reads', () => {
  test.beforeEach(noBackendOnly);

  test('AC-7 Each load of the board reads the role once and the options once, and nothing else for the name; on a reload too', async ({ page, signIn, cognito, modules, hire, add }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, add };
    const errors = watchErrors(page);
    noNameOnRole(hire!);
    await enterAs(fx);
    for (const load of ['first load', 'reload']) {
      const from = lastSeq(hire!);
      if (load === 'first load') await openBoard(page);
      else {
        await page.reload();
        await expect(h1(page)).toHaveText(TITLE);
        await quiet(page);
      }
      await headerIs(page, `6 candidates · Hiring manager ${SIPHO}`);
      expect(roleReads(hire!, from).length, `${load}: one GET /v1/roles/${ROLE}`).toBe(1);
      expect(optionReads(hire!, from).length, `${load}: one GET /v1/roles/options`).toBe(1);
      expect(nameReads(hire!, from).sort(), `${load}: no other read for the name`).toEqual([`/v1/roles/${ROLE}`, '/v1/roles/options'].sort());
    }
    expect(errors, 'no console error').toEqual([]);
  });

  test('AC-7 While the options answer is held, neither the header nor the board shows; when it comes, the header comes with the name from the list (no flash of a line without it)', async ({ page, signIn, cognito, modules, hire, add }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, add };
    const errors = watchErrors(page);
    noNameOnRole(hire!);
    await enterAs(fx);
    hire!.refuse({ method: 'GET', path: /\/v1\/roles\/options$/, hold: true });
    const from = lastSeq(hire!);
    // Everything the header line ever said, from the first moment it exists.
    await page.addInitScript(() => {
      const seen: string[] = [];
      (window as unknown as { __nh357: string[] }).__nh357 = seen;
      new MutationObserver(() => {
        const box = document.querySelector('main h1')?.parentElement;
        if (!box) return;
        for (const el of Array.from(box.querySelectorAll('*'))) {
          if (el.children.length) continue;
          const t = (el.textContent ?? '').trim();
          if (/^\d+ candidates\b/.test(t) && seen.at(-1) !== t) seen.push(t);
        }
      }).observe(document, { subtree: true, childList: true, characterData: true });
    });
    await page.goto(BOARD_URL);
    await expect.poll(() => optionReads(hire!, from).length, 'the options read is waiting').toBe(1);
    await expect.poll(() => roleReads(hire!, from).filter((c) => c.status === 200).length, 'the role has answered').toBe(1);
    await page.waitForTimeout(1_500);
    await expect(headerLine(page), 'no header while the options are held').toHaveCount(0);
    await expect(main(page).locator('.pp-pipeline'), 'no board while the options are held').toHaveCount(0);
    hire!.release();
    await expect(h1(page)).toHaveText(TITLE);
    await quiet(page);
    await headerIs(page, `6 candidates · Hiring manager ${SIPHO}`);
    const seen = await page.evaluate(() => (window as unknown as { __nh357: string[] }).__nh357);
    expect(seen, 'the header only ever said the full line').toEqual([`6 candidates · Hiring manager ${SIPHO}`]);
    expect(roleReads(hire!, from).length, 'one role read').toBe(1);
    expect(optionReads(hire!, from).length, 'one options read').toBe(1);
    expect(errors, 'no console error').toEqual([]);
  });
});

// ================================================================ Standing line 6: another company never sees these names
test.describe('NH-357 Standing line 6 Company B never sees company A\'s hiring managers', () => {
  test.beforeEach(noBackendOnly);

  test('Line 6 After Recruiter A signs out, Recruiter B signs in on the same page load and opens a company B role: the header reads "0 candidates · Hiring manager Lindiwe Peters" and no company A hiring manager is named', async ({ page, signIn, cognito, modules, hire, add }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, add };
    const errors = watchErrors(page);
    noNameOnRole(hire!);
    // A company B role with no candidates, whose hiring manager is company B's own (hm-b-lindiwe), with no name on the role.
    const roleB = { ...fleet(hire!), role_id: 'role-b-nh357', job_title: 'Bakery supervisor', company: 'B', hiring_manager_id: 'hm-b-lindiwe' } as { hiring_manager_name?: string };
    delete roleB.hiring_manager_name;
    hire!.world.roles.push(roleB as never);
    modules!.answers.B = ['onboarding', 'recruitment'];
    await enterAs(fx);
    await openBoard(page);
    await headerIs(page, `6 candidates · Hiring manager ${SIPHO}`);
    await page.evaluate(() => { (window as unknown as { __nh357same: number }).__nh357same = 357; });
    await avatarButton(page).click();
    await page.getByRole('menuitem', { name: 'Sign out', exact: true }).click();
    await expect(page).toHaveURL(/\/sign-in/);
    const B = WHO.recruiterB;
    meet(hire!, B);
    if (cognito!.subOf(B.email) === undefined) cognito!.addAccount(B);
    modules!.assign(B.email, B.company);
    hire!.assign(B);
    await signIn.signInAs(B); // the same page load: no signIn.open(), no reload
    await expect(page).toHaveURL(/\/hr$/);
    // A move inside the app (no page load), so anything kept in memory from A's session is still there.
    await page.evaluate((u) => { history.pushState({}, '', u); dispatchEvent(new PopStateEvent('popstate', { state: {} })); }, '/hire/pipeline?role=role-b-nh357&view=board');
    await expect(h1(page)).toHaveText('Bakery supervisor');
    expect(await page.evaluate(() => (window as unknown as { __nh357same?: number }).__nh357same), 'the same page load').toBe(357);
    await quiet(page);
    await headerIs(page, '0 candidates · Hiring manager Lindiwe Peters');
    expect(await main(page).innerText(), 'no hiring manager of company A').not.toMatch(/Sipho|Ndlovu|Farai|Precious/);
    expect(errors, 'no console error').toEqual([]);
  });
});
