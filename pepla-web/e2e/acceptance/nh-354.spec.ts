import type { Locator, Page } from '@playwright/test';
import { WHO, iso, quiet, type Who } from './support/rec-ui/harness';
import { readPath } from './support/rec-ui-02/record';
import { iv, voted, type Iv } from './support/int-ui/interviews';
import { bookedIv } from './support/int-ui/schedule';
import { entry, legacyVote, newVote, type Entry } from './support/int-ui/summary';
import { card, firstName, showStage, chooseStage, chosenStage, dialog as moveDialog, moveButton, reason } from './support/ang-01/gallery';
import { DW, choice, confirmOf, historyLength, pressDecide } from './support/int-ui/decide';
import { phoneProblems } from './support/rec-ui-02/offer-tab';
import {
  CAND, ENDED, MAKE, NAMES, O, OPEN, P, RECRUITER_HM, W, W4, as, emptyForm, expect, field, headerButtons, isPhone, listPath, main, makeAnywhere, makeButton,
  noBackendOnly, offerCalls, onePath, openRecord, personHeader, signInOnly, stateCard, tabNames, test, writes, type Fx,
} from './support/nh-354/world';

/**
 * NH-354 · "Make an offer" on the candidate record and on the board card's More actions (Jira NH-354, amber, screens only).
 * Lock acceptance-lock/nh-354, with child locks acceptance-lock/int-ui-06.1 (int-ui-06.spec.ts AC-1, the Offer-stage case) and
 * acceptance-lock/rec-ui-04.4 (rec-ui-04.spec.ts AC-4, the "already has an open offer" line), all one commit.
 * Spec: onboarding-cards/specs/NH-354.md (option B; D-354.1 to D-354.10; AC-1 to AC-11; section 9 after spec check round 1).
 * Where the spec is silent, cards/nh-354.md says what these tests take (T-354.1 up).
 *
 * Every test runs at 1280 and 390 wide unless it says why not. Page time is the harness's (19 Nov 2026 10:00 in Johannesburg).
 * No dev test (D-354.9). No test calls Bedrock or any paid AI.
 *
 * Planned green before the build (guards against a page that does too much, so they pass on develop where nothing is drawn): the two
 * AC-3 (a) tests, AC-3 (b), AC-3 (c) and AC-7. Every other test fails on develop, AC-9 too (develop never reads the list there).
 */

const fxOf = (a: Fx): Fx => a;
const LIST_500 = { method: 'GET', path: /\/v1\/offers$/, status: 500, body: { error: 'Internal Server Error' } };

/** The header as it is when there is no "Make an offer": Not hired (where shown), Move primary. */
async function headerAsToday(page: Page, where: string): Promise<void> {
  const head = await headerButtons(page);
  expect(head.map((b) => b.name), `${where}: no "Make an offer" in the header`).not.toContain(MAKE);
  await expect(makeAnywhere(page), `${where}: no "Make an offer" anywhere`).toHaveCount(0);
  const move = head.find((b) => b.name === 'Move');
  const decide = head.find((b) => b.name === DW.decide);
  if (move && !decide) expect(move.primary, `${where}: Move stays primary`).toBe(true);
  expect(head.filter((b) => b.primary).length, `${where}: at most one primary`).toBeLessThanOrEqual(1);
}
/** "Make an offer" is the header's one primary button, a real button (no href), after Move, and Move is default. */
async function headerWithMake(page: Page, where: string): Promise<void> {
  await expect(makeButton(page), `${where}: "Make an offer" shows`).toBeVisible();
  const head = await headerButtons(page);
  const names = head.map((b) => b.name);
  expect(names.filter((n) => n === MAKE), `${where}: one "Make an offer"`).toHaveLength(1);
  expect(names.indexOf(MAKE), `${where}: after Move`).toBeGreaterThan(names.indexOf('Move'));
  expect(names.indexOf('Move'), `${where}: Move is there`).toBeGreaterThanOrEqual(0);
  expect(names.at(-1), `${where}: last in the header (Not hired, Reopen if shown, Move, Make an offer)`).toBe(MAKE);
  expect(head.filter((b) => b.primary).map((b) => b.name), `${where}: the header's one primary is "Make an offer"`).toEqual([MAKE]);
  const make = head.find((b) => b.name === MAKE)!;
  expect(make.tag, `${where}: a button, not a link`).toBe('BUTTON');
  expect(make.href, `${where}: no href`).toBeNull();
  await expect(makeAnywhere(page), `${where}: nowhere else in main`).toHaveCount(1);
}
/** Waits until both offers reads (if any) answered and the page is still. */
async function settled(page: Page): Promise<void> {
  await quiet(page);
}
/** The first record test case: the candidate's record with the offers read finished (Offer tab drawn when there is an offer). */
async function onRecord(fx: Fx, id: string, withTab: boolean): Promise<void> {
  await openRecord(fx.page, id);
  if (withTab) await expect(main(fx.page).getByRole('tab', { name: 'Offer', exact: true }), `${id}: the offers read finished (Offer tab)`).toBeVisible();
  await settled(fx.page);
}

// ================================================================ AC-1 The record button
test.describe('AC-1 The record button', () => {
  test.beforeEach(noBackendOnly);

  test('AC-1 A Recruiter on a candidate at Offer whose offers read answers an empty list: the header shows "Make an offer" as its one primary button, a button after Move, and Move is default', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, offers }) => {
    const fx = fxOf({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, offers });
    await as(fx);
    await onRecord(fx, CAND.fresh, false);
    await expect.poll(() => offers!.to('GET', listPath).length, { message: 'the page read the offers list' }).toBeGreaterThan(0);
    expect(offers!.to('GET', listPath)[0]!.query, 'the list read, by candidate only').toEqual({ candidate_id: CAND.fresh });
    await headerWithMake(page, 'fresh');
    const head = await headerButtons(page);
    expect(head.map((b) => b.name), 'header order').toEqual(['Not hired', 'Move', MAKE]);
    expect(head.find((b) => b.name === 'Move')!.primary, 'Move is default').toBe(false);
    expect(await tabNames(page), 'no Offer tab: there is no offer').not.toContain('Offer');
    expect(writes(fx), 'nothing sent').toEqual([]);
  });
});

// ================================================================ AC-2 Pressing it
test.describe('AC-2 Pressing "Make an offer"', () => {
  test.beforeEach(noBackendOnly);

  test('AC-2 Pressing "Make an offer" opens /hire/offers/new?candidate=<id> with the empty form (Salary, Start date, Offer expires, Benefits) in one new history entry and sends no POST, PATCH or PUT; Back returns to the record', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, offers }) => {
    const fx = fxOf({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, offers });
    await as(fx);
    await onRecord(fx, CAND.fresh, false);
    await expect(makeButton(page)).toBeVisible();
    const before = await historyLength(page);
    await makeButton(page).click();
    await expect.poll(() => { const u = new URL(page.url()); return `${u.pathname}${u.search}`; }, { message: 'the new-offer page for this candidate' })
      .toBe(`/hire/offers/new?candidate=${CAND.fresh}`);
    await emptyForm(page, 'after the press');
    await quiet(page);
    expect(await historyLength(page), 'one new history entry').toBe(before + 1);
    expect(writes(fx), 'no POST, PATCH or PUT').toEqual([]);
    expect(offers!.to('POST', listPath), 'no offer made').toHaveLength(0);
    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`/hire/candidates/${CAND.fresh}(\\?.*)?$`));
    await expect(personHeader(page), 'back on the record').toContainText('Amahle Dlamini');
    expect(writes(fx), 'still nothing sent').toEqual([]);
  });
});

// ================================================================ AC-3 No button
test.describe('AC-3 No "Make an offer"', () => {
  test.beforeEach(noBackendOnly);

  test('AC-3 (a) The newest offer is open (Draft, Draft sent back, Waiting for approval, Approved, Sent): no "Make an offer"; the header is as today with Move primary; the Offer tab shows', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, offers }) => {
    const fx = fxOf({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, offers });
    await as(fx);
    for (const k of OPEN) {
      await onRecord(fx, CAND[k], true);
      await headerAsToday(page, `${k} (${offers!.offer(O[k]).state})`);
    }
    expect(writes(fx)).toEqual([]);
  });

  test('AC-3 (a) An older ended offer under a newer open one: no "Make an offer" (the newest decides)', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, offers }) => {
    const fx = fxOf({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, offers });
    await as(fx);
    const { olderOffer } = await import('./support/rec-ui-02/offer-tab');
    olderOffer(offers!, O.waiting, 'WITHDRAWN', 5);
    await onRecord(fx, CAND.waiting, true);
    await headerAsToday(page, 'waiting over an older withdrawn');
  });

  test('AC-3 (b) (green before the build by design) Applied, Screening, Interview, Hired and Not hired, with the offers read answering an empty list: no "Make an offer"; the header is as today', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, offers }) => {
    const fx = fxOf({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, offers });
    await as(fx);
    for (const [id, stage] of [['cand-amahle', 'Applied'], ['cand-tariro', 'Screening'], ['cand-bongani', 'Interview'], [CAND.accepted, 'Hired'], ['cand-nomvula', 'Not hired']] as const) {
      await onRecord(fx, id, id === CAND.accepted);
      const listed = offers!.to('GET', listPath).filter((c) => c.query['candidate_id'] === id).length;
      expect(listed, `${stage}: the offers read ran, so its answer cannot be what hides the button`).toBeGreaterThan(0);
      await headerAsToday(page, stage);
    }
    expect(writes(fx)).toEqual([]);
  });

  const away: Array<[string, Who]> = [
    ['a hiring manager only', WHO.managerA], ['the Approve offers tick only (employee)', P.approver], ['HR with the Approve offers tick, no Recruitment tick', P.approverHr],
    ['HR without the Recruitment tick', WHO.hrNoTickA], ['the Recruitment tick without HR', WHO.tickOnlyA],
  ];
  for (const [label, who] of away) {
    test(`AC-3 (c) (green before the build by design) ${label} is sent away from a candidate record at Offer by the route guard: no record, no "Make an offer", no offers read`, async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, offers }) => {
      const fx = fxOf({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, offers });
      await signInOnly(fx, who);
      await page.goto(`/hire/candidates/${CAND.fresh}`);
      await expect.poll(() => new URL(page.url()).pathname, { message: 'sent away from the record' }).not.toBe(`/hire/candidates/${CAND.fresh}`);
      await quiet(page);
      await expect(page.getByRole('button', { name: MAKE, exact: true }).or(page.getByRole('link', { name: MAKE, exact: true })), 'no "Make an offer" anywhere').toHaveCount(0);
      expect(record!.reads(CAND.fresh), 'the record was not read').toHaveLength(0);
      expect(offers!.requests.filter((c) => 'candidate_id' in c.query || c.path !== '/v1/offers'), 'no offers read of a candidate (their own landing page may count waiting offers)').toHaveLength(0);
    });
  }

  test('AC-3 (d) While the offers list read has not answered, no "Make an offer" and Move is primary; once it answers an empty list, "Make an offer" shows', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, offers }) => {
    const fx = fxOf({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, offers });
    await as(fx);
    offers!.refuse({ method: 'GET', path: listPath, hold: true });
    await openRecord(page, CAND.fresh);
    await expect.poll(() => offers!.to('GET', listPath).length, { message: 'the list read is on its way' }).toBe(1);
    await page.waitForTimeout(1500);
    await headerAsToday(page, 'list held open');
    offers!.release();
    await headerWithMake(page, 'after the list answered');
  });
  test('AC-3 (d) Going from one record to another inside the app (no page load): while the second record\'s offers list read has not answered, no "Make an offer" (nothing of the first record\'s read carries over); once it answers with an open offer, still none', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, offers }) => {
    const fx = fxOf({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, offers });
    await as(fx);
    await onRecord(fx, CAND.fresh, false);
    await headerWithMake(page, 'the first record');
    offers!.refuse({ method: 'GET', path: listPath, hold: true });
    const loads = await page.evaluate(() => performance.getEntriesByType('navigation').length);
    // An in-app address change, as the app's own links and Back make it: the router opens the second record in the same page.
    await page.evaluate((id) => { history.pushState(null, '', `/hire/candidates/${id}`); dispatchEvent(new PopStateEvent('popstate', { state: null })); }, CAND.waiting);
    await expect(personHeader(page), 'the second record').toContainText(NAMES.waiting);
    await expect.poll(() => offers!.to('GET', listPath).filter((c) => c.query['candidate_id'] === CAND.waiting).length, { message: 'its list read is on its way' }).toBe(1);
    expect(await page.evaluate(() => performance.getEntriesByType('navigation').length), 'no page load').toBe(loads);
    await page.waitForTimeout(1500);
    await headerAsToday(page, 'second record, list held open');
    offers!.release();
    await expect(main(page).getByRole('tab', { name: 'Offer', exact: true }), 'its offer read finished').toBeVisible();
    await quiet(page);
    await headerAsToday(page, 'second record, open offer');
  });
});

// ================================================================ AC-3.1 Recruiter who is also the hiring manager
test.describe('AC-3.1 Recruiter and hiring manager', () => {
  test.beforeEach(noBackendOnly);

  test('AC-3.1 A Recruiter who is also the role\'s hiring manager (manager group too) sees "Make an offer" at Offer with no open offer', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, offers }) => {
    const fx = fxOf({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, offers });
    const role = hire!.world.roles.find((r) => r.role_id === 'role-warehouse')!;
    expect(role.hiring_manager_name, 'the Warehouse supervisor role is Farai Chikwanha\'s').toBe(RECRUITER_HM.full);
    await as(fx, RECRUITER_HM);
    // The role's hiring manager is now her own login, as on the server.
    role.hiring_manager_id = cognito!.subOf(RECRUITER_HM.email)!;
    await onRecord(fx, W4, false);
    await headerWithMake(page, 'Recruiter and hiring manager');
    await makeButton(page).click();
    await expect.poll(() => { const u = new URL(page.url()); return `${u.pathname}${u.search}`; }).toBe(`/hire/offers/new?candidate=${W4}`);
    await emptyForm(page, 'her new offer');
  });
});

// ================================================================ AC-4 Button shows
test.describe('AC-4 "Make an offer" shows', () => {
  test.beforeEach(noBackendOnly);

  test('AC-4 The newest offer is Withdrawn, Declined or Expired (each): "Make an offer" shows; the Offer tab shows that ended offer as today', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, offers }) => {
    const fx = fxOf({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, offers });
    await as(fx);
    for (const k of ENDED) {
      await onRecord(fx, CAND[k], true);
      await headerWithMake(page, k);
    }
    expect(writes(fx)).toEqual([]);
  });

  test('AC-4 An older open offer under a newer ended one: "Make an offer" shows (the newest decides; the server and the new-offer page check again)', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, offers }) => {
    const fx = fxOf({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, offers });
    await as(fx);
    const { olderOffer } = await import('./support/rec-ui-02/offer-tab');
    olderOffer(offers!, O.declined, 'APPROVED', 5);
    await onRecord(fx, CAND.declined, true);
    await headerWithMake(page, 'declined over an older approved');
  });

  test('AC-4 The offers list read answers 500: "Make an offer" shows; no Offer tab', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, offers }) => {
    const fx = fxOf({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, offers });
    await as(fx);
    offers!.refuse(LIST_500);
    await openRecord(page, CAND.waiting);
    await expect.poll(() => offers!.to('GET', listPath).map((c) => c.status)).toEqual([500]);
    await settled(page);
    await headerWithMake(page, 'list 500');
    expect(await tabNames(page), 'no Offer tab').not.toContain('Offer');
  });

  for (const status of [404, 500]) {
    test(`AC-4 The list answers 200 with a row for this candidate but the one-offer read answers ${status}: "Make an offer" shows; no Offer tab`, async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, offers }) => {
      const fx = fxOf({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, offers });
      await as(fx);
      offers!.refuse({ method: 'GET', path: onePath(O.waiting), status, body: status === 404 ? { error: 'Not found', code: 'NOT_FOUND' } : { error: 'Internal Server Error' } });
      await openRecord(page, CAND.waiting);
      await expect.poll(() => offers!.reads(O.waiting).map((c) => c.status)).toEqual([status]);
      await settled(page);
      await headerWithMake(page, `one read ${status}`);
      expect(await tabNames(page), 'no Offer tab').not.toContain('Offer');
    });
  }

  test('AC-4 (D-354.3) The list\'s first row names another candidate: the read counts as failed, so "Make an offer" shows; nothing of the other candidate shows', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, offers }) => {
    const fx = fxOf({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, offers });
    await as(fx);
    const other = offers!.offer(O.sent);
    offers!.refuse({ method: 'GET', path: listPath, status: 200, body: { offers: [{ offer_id: other.offer_id, candidate_id: other.candidate_id, candidate_name: other.candidate_name, role_title: other.role_title, state: other.state, expires_at: other.expiry_date }] } });
    await openRecord(page, CAND.fresh);
    await settled(page);
    await headerWithMake(page, 'another candidate\'s row');
    expect(await tabNames(page), 'no Offer tab').not.toContain('Offer');
    expect(await page.content(), 'the other offer is nowhere').not.toContain(other.offer_id);
  });
});

// ================================================================ AC-5 After a move to Offer
const BONGANI = 'cand-bongani';
const B_NAME = 'Bongani Mthembu';
const sast = (day: number, hh: number, mm = 0) => iso(Date.UTC(2026, 10, day, hh - 2, mm));
const doneIv = (id: string, day: number): Iv => iv(id, sast(day, 10), 'COMPLETED', {
  type: 'TECHNICAL', panel: [voted('Sipho Ndlovu', 'YES', 4, null, { person_id: 'sub-a-sipho' }), voted('Lerato Mokoena', 'NO', 2.5, 'Thandi Dube', { person_id: 'sub-a-lerato' })],
});
const fullEntry = (id: string): Entry => entry(id, [['forklift_safety', 'Forklift safety', 3.7], ['route_planning', 'Route planning', 3], ['customer_care', 'Talks to customers', 4.3]], 3.4, false,
  [newVote('YES'), newVote('NO'), newVote('YES'), legacyVote('STRONG_NO')]);

test.describe('AC-5 After a move to Offer', () => {
  test.beforeEach(noBackendOnly);

  async function ready(fx: Fx): Promise<void> {
    const c = fx.hire!.world.cands.find((x) => x.id === BONGANI)!;
    c.interviews_done = c.interviews_required ?? 0;
    fx.scores!.set(BONGANI, [fullEntry('iv-d')]);
    fx.sched!.set(BONGANI, [doneIv('iv-d', 12), bookedIv('iv-b', sast(24, 10))], { done: 3, total: 3 });
    await as(fx);
    await openRecord(fx.page, BONGANI);
    await quiet(fx.page);
    await expect(makeAnywhere(fx.page), 'no "Make an offer" at Interview').toHaveCount(0);
  }
  async function afterMove(fx: Fx, where: string, url: string): Promise<void> {
    const { page } = fx;
    await expect.poll(async () => (await readPath(page)).find((s) => s.state === 'current')?.label, { message: `${where}: the stage is Offer` }).toBe('Offer');
    await quiet(page);
    expect(page.url(), `${where}: still on the record`).toBe(url);
    await headerWithMake(page, where);
    expect(offers(fx).to('POST', listPath), `${where}: no POST /v1/offers`).toHaveLength(0);
    expect(offers(fx).requests.filter((c) => c.method !== 'GET'), `${where}: no offers write`).toHaveLength(0);
    expect(writes(fx), `${where}: the move's PUT only`).toEqual([`PUT /v1/candidates/${BONGANI}/stage`]);
  }
  const offers = (fx: Fx) => fx.offers!;

  test('AC-5 The Move dialog: after a move from Interview to Offer the page stays on the record, "Make an offer" shows, and no POST /v1/offers is sent', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, offers: o }) => {
    const fx = fxOf({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, offers: o });
    await ready(fx);
    const url = page.url();
    await personHeader(page).getByRole('button', { name: 'Move', exact: true }).click();
    const m = moveDialog(page, B_NAME);
    await expect(m).toBeVisible();
    await chooseStage(m, 'Offer');
    await reason(m).fill('Panel agreed');
    await moveButton(m).click();
    await afterMove(fx, 'Move dialog', url);
  });

  test('AC-5 Decide, then Move to Offer: after the move the page stays on the record, "Make an offer" shows, and no POST /v1/offers is sent', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, offers: o }) => {
    const fx = fxOf({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, offers: o });
    await ready(fx);
    const d = await pressDecide(page, B_NAME);
    await quiet(page);
    await choice(d, DW.move).check();
    await confirmOf(d).click();
    const m = moveDialog(page, B_NAME);
    await expect(m).toBeVisible();
    expect(await chosenStage(m)).toBe('Offer');
    const url = page.url();
    await reason(m).fill('Panel agreed');
    await moveButton(m).click();
    await afterMove(fx, 'Decide then Move', url);
  });
});

// ================================================================ AC-6 The board
async function openBoard(page: Page, role = 'role-fleet', title = 'Fleet controller'): Promise<Locator> {
  await page.goto(`/hire/pipeline?role=${role}&view=board`);
  await expect(page.locator('main h1').first()).toHaveText(title);
  await expect(main(page).locator('.pp-pipeline').first()).toBeVisible();
  return main(page);
}
const cardMore = (scope: Locator, name: string) => scope.getByRole('button', { name: `More actions for ${firstName(name)}`, exact: true });
async function moreItems(page: Page, scope: Locator, name: string, stage: string): Promise<string[]> {
  await showStage(scope, stage);
  await cardMore(card(scope, name), name).click();
  const items = page.getByRole('menuitem');
  await expect(items.first()).toBeVisible();
  const words = (await items.allTextContents()).map((t) => t.trim());
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menuitem')).toHaveCount(0);
  return words;
}

test.describe('AC-6 The board card', () => {
  test.beforeEach(noBackendOnly);

  test('AC-6 An Offer-stage card\'s More actions are exactly "Make an offer", "Not hired"; other stages list what they list today; the board reads no offers', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, offers }) => {
    const fx = fxOf({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, offers });
    await as(fx, P.recruiter, false);
    const scope = await openBoard(page);
    await quiet(page);
    expect(await moreItems(page, scope, 'Kagiso Molefe', 'Offer'), 'Offer card').toEqual([MAKE, 'Not hired']);
    for (const [name, stage] of [['Amahle Dlamini', 'Applied'], ['Tariro Moyo', 'Screening'], ['Bongani Mthembu', 'Interview'], ['Tendai Ncube', 'Interview']] as const) {
      expect(await moreItems(page, scope, name, stage), `${stage} card (${name})`).toEqual(['Not hired']);
    }
    const w = await openBoard(page, 'role-warehouse', 'Warehouse supervisor');
    await quiet(page);
    expect(await moreItems(page, w, 'Dineo Kruger', 'Offer'), 'Offer card on another role').toEqual([MAKE, 'Not hired']);
    expect(await moreItems(page, w, 'Pule Maseko', 'Interview'), 'Interview card on another role').toEqual(['Not hired']);
    expect(offers!.requests, 'the board reads no offers (no per-card read)').toHaveLength(0);
    expect(writes(fx), 'nothing sent').toEqual([]);
  });

  test('AC-6 An Offer-stage card with a second confirmation waiting lists "Make an offer", "Not hired", "Cancel"; an Interview card waiting lists "Not hired", "Cancel" as today', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, offers }) => {
    const fx = fxOf({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, offers });
    for (const id of ['cand-kagiso', BONGANI]) {
      hire!.world.cands.find((x) => x.id === id)!.pending = { by: WHO.recruiter2A.email, reason: 'NOT_RIGHT_SKILLS', awaiting: { kind: 'HR' } };
    }
    await as(fx, P.recruiter, false);
    const scope = await openBoard(page);
    await quiet(page);
    expect(await moreItems(page, scope, 'Kagiso Molefe', 'Offer')).toEqual([MAKE, 'Not hired', 'Cancel']);
    expect(await moreItems(page, scope, B_NAME, 'Interview')).toEqual(['Not hired', 'Cancel']);
    expect(offers!.requests).toHaveLength(0);
  });

  test('AC-6 Choosing "Make an offer" opens /hire/offers/new?candidate=<id> with the empty form in one new history entry and sends nothing; Back returns to the board', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, offers }) => {
    const fx = fxOf({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, offers });
    await as(fx, P.recruiter, false);
    const scope = await openBoard(page);
    await quiet(page);
    await showStage(scope, 'Offer');
    const before = await historyLength(page);
    await cardMore(card(scope, 'Kagiso Molefe'), 'Kagiso Molefe').click();
    await page.getByRole('menuitem', { name: MAKE, exact: true }).click();
    await expect.poll(() => { const u = new URL(page.url()); return `${u.pathname}${u.search}`; }).toBe('/hire/offers/new?candidate=cand-kagiso');
    await emptyForm(page, 'from the board');
    await quiet(page);
    expect(await historyLength(page), 'one new history entry').toBe(before + 1);
    expect(writes(fx), 'nothing sent').toEqual([]);
    expect(offerCalls(offers!), 'only the new-offer page\'s own check').toEqual(['GET /v1/offers?candidate_id=cand-kagiso']);
    await page.goBack();
    await expect(page).toHaveURL(/\/hire\/pipeline\?/);
    await expect(main(page).locator('.pp-pipeline').first(), 'back on the board').toBeVisible();
  });
});

// ================================================================ AC-7 People without Recruitment: no board
test.describe('AC-7 No board without Recruitment', () => {
  test.beforeEach(noBackendOnly);
  const away: Array<[string, Who]> = [
    ['a hiring manager only', WHO.managerA], ['the Approve offers tick only (employee)', P.approver], ['HR with the Approve offers tick, no Recruitment tick', P.approverHr],
  ];
  for (const [label, who] of away) {
    test(`AC-7 (green before the build by design) ${label} is sent away from the board by the route guard: no board, no "Make an offer"`, async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, offers }) => {
      const fx = fxOf({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, offers });
      await signInOnly(fx, who);
      await page.goto('/hire/pipeline?role=role-fleet&view=board');
      await expect.poll(() => new URL(page.url()).pathname, { message: 'sent away from the board' }).not.toBe('/hire/pipeline');
      await quiet(page);
      await expect(page.locator('.pp-pipeline'), 'no board').toHaveCount(0);
      await expect(page.getByRole('menuitem', { name: MAKE, exact: true }).or(page.getByRole('button', { name: MAKE, exact: true })), 'no "Make an offer"').toHaveCount(0);
      expect(offers!.requests.filter((c) => 'candidate_id' in c.query || c.path !== '/v1/offers'), 'no offers read of a candidate (their own landing page may count waiting offers)').toHaveLength(0);
    });
  }
});

// ================================================================ AC-8 New-offer page opens an open offer
test.describe('AC-8 The new-offer page opens an open offer', () => {
  test.beforeEach(noBackendOnly);

  for (const k of OPEN) {
    test(`AC-8 Newest offer ${k}: one list read by candidate_id only, then one read of that offer; it shows with its state word; the address becomes /hire/offers/<id> without a new history entry; no POST`, async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, offers }) => {
      const fx = fxOf({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, offers });
      await as(fx);
      const start = new URL(page.url()).pathname;
      const before = await historyLength(page);
      await page.goto(`/hire/offers/new?candidate=${CAND[k]}`);
      await expect.poll(() => new URL(page.url()).pathname, { message: 'the address names the open offer' }).toBe(`/hire/offers/${O[k]}`);
      expect(new URL(page.url()).search, 'no ?candidate left').toBe('');
      const word = W.states[offers!.offer(O[k]).state];
      await expect(stateCard(page).locator('.pp-lozenge').first(), 'its state word').toHaveText(word);
      await quiet(page);
      expect(offerCalls(offers!), 'exactly the two reads').toEqual([`GET /v1/offers?candidate_id=${CAND[k]}`, `GET /v1/offers/${O[k]}`]);
      expect(await historyLength(page), 'the redirect adds no history entry').toBe(before + 1);
      expect(writes(fx), 'no POST, PATCH or PUT').toEqual([]);
      await page.goBack();
      await expect.poll(() => new URL(page.url()).pathname, { message: 'Back goes to the page before, not to the empty form' }).toBe(start);
    });
  }
});

// ================================================================ AC-9 New-offer page shows the empty form
test.describe('AC-9 The new-offer page shows the empty form', () => {
  test.beforeEach(noBackendOnly);

  async function stays(fx: Fx, cand: string, label: string, hide: string[] = []): Promise<void> {
    const { page } = fx;
    await page.goto(`/hire/offers/new?candidate=${cand}`);
    await emptyForm(page, label);
    await quiet(page);
    await emptyForm(page, `${label} (after the page is still)`);
    expect(`${new URL(page.url()).pathname}${new URL(page.url()).search}`, `${label}: the address stays`).toBe(`/hire/offers/new?candidate=${cand}`);
    const lists = fx.offers!.to('GET', listPath);
    expect(lists.length, `${label}: the page checked once`).toBe(1);
    expect(lists[0]!.query, `${label}: by candidate_id only`).toEqual({ candidate_id: cand });
    expect(writes(fx), `${label}: nothing sent`).toEqual([]);
    const html = await page.content();
    for (const h of hide) expect(html, `${label}: ${h} is nowhere`).not.toContain(h);
  }

  test('AC-9 No offer at all (empty list): the empty form, as today', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, offers }) => {
    const fx = fxOf({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, offers });
    await as(fx);
    await stays(fx, CAND.fresh, 'empty list');
    expect(offerCalls(offers!)).toEqual([`GET /v1/offers?candidate_id=${CAND.fresh}`]);
  });

  for (const k of ENDED) {
    test(`AC-9 The newest offer is ended (${k}): the empty form; the ended offer is not opened`, async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, offers }) => {
      const fx = fxOf({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, offers });
      await as(fx);
      await stays(fx, CAND[k], k);
      expect(offers!.reads(O[k]), 'the ended offer is not read (D-354.5 reads only an open one)').toHaveLength(0);
      await expect(stateCard(page).locator('.pp-lozenge').filter({ hasText: W.states[offers!.offer(O[k]).state] }), 'its state word is not shown').toHaveCount(0);
    });
  }

  test('AC-9 The newest offer is ended (declined) with an older open one (approved) under it: the empty form; the older offer is not read (the newest decides, D-354.5)', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, offers }) => {
    const fx = fxOf({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, offers });
    await as(fx);
    const { olderOffer } = await import('./support/rec-ui-02/offer-tab');
    const older = olderOffer(offers!, O.declined, 'APPROVED', 5);
    await stays(fx, CAND.declined, 'declined over an older approved', [older.offer_id]);
    expect(offers!.reads(older.offer_id), 'the older open offer is not read').toHaveLength(0);
    expect(offers!.reads(O.declined), 'the newest (ended) offer is not read either').toHaveLength(0);
    expect(offers!.to('POST', listPath), 'no POST').toHaveLength(0);
  });

  test('AC-9 The list read answers 500 for a candidate who has an open offer: the empty form, as today', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, offers }) => {
    const fx = fxOf({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, offers });
    await as(fx);
    offers!.refuse(LIST_500);
    await stays(fx, CAND.waiting, 'list 500');
  });

  for (const status of [404, 500]) {
    test(`AC-9 The one-offer read answers ${status}: the empty form, as today`, async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, offers }) => {
      const fx = fxOf({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, offers });
      await as(fx);
      offers!.refuse({ method: 'GET', path: onePath(O.waiting), status, body: status === 404 ? { error: 'Not found', code: 'NOT_FOUND' } : { error: 'Internal Server Error' } });
      await stays(fx, CAND.waiting, `one read ${status}`);
      await expect(page.getByText(W.notFound, { exact: true }), 'no "could not be found" line').toHaveCount(0);
    });
  }

  test('AC-9 The list\'s only row belongs to another candidate (company walk stand-in): the empty form; nothing of that offer is read or shown', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, offers }) => {
    const fx = fxOf({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, offers });
    await as(fx);
    const other = offers!.offer(O.b);
    offers!.refuse({ method: 'GET', path: listPath, status: 200, body: { offers: [{ offer_id: other.offer_id, candidate_id: other.candidate_id, candidate_name: other.candidate_name, role_title: other.role_title, state: other.state, expires_at: other.expiry_date }] } });
    await stays(fx, CAND.fresh, 'another candidate\'s row', [other.offer_id, other.candidate_name]);
    expect(offers!.reads(other.offer_id), 'the other offer is never read').toHaveLength(0);
  });

  test('AC-9 Accepted edge: a candidate whose only offer is an old-shape row (not in the list) gets the empty form; Save draft then shows "This candidate already has an open offer."', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, offers }) => {
    const fx = fxOf({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, offers });
    await as(fx);
    offers!.refuse({ method: 'POST', path: listPath, status: 409, body: { error: 'Conflict', code: 'OFFER_EXISTS' } });
    await stays(fx, CAND.fresh, 'old-shape row');
    await field(page, W.salary).fill('650000');
    await field(page, W.start).fill('2026-12-01');
    await field(page, W.expires).fill('2026-11-26');
    await stateCard(page).getByRole('button', { name: W.save, exact: true }).click();
    await expect(page.getByText(W.offerExists, { exact: true }), 'the existing line').toHaveCount(1);
    expect(offers!.to('POST', listPath), 'the one save').toHaveLength(1);
  });
});

// ================================================================ AC-10 After the redirect, buttons act on that offer
test.describe('AC-10 After the redirect', () => {
  test.beforeEach(noBackendOnly);

  test('AC-10 Save draft after the redirect sends one PATCH on that offer\'s id, never a POST /v1/offers', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, offers }) => {
    const fx = fxOf({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, offers });
    await as(fx);
    await page.goto(`/hire/offers/new?candidate=${CAND.draft}`);
    await expect.poll(() => new URL(page.url()).pathname).toBe(`/hire/offers/${O.draft}`);
    await expect(field(page, W.benefits)).toBeVisible();
    await field(page, W.benefits).fill('Medical aid and 21 days\' leave');
    await stateCard(page).getByRole('button', { name: W.save, exact: true }).click();
    await expect.poll(() => offers!.to('PATCH', onePath(O.draft)).length, { message: 'one PATCH on that offer' }).toBe(1);
    await quiet(page);
    expect(offers!.to('POST', listPath), 'no new offer').toHaveLength(0);
    expect(offers!.requests.filter((c) => c.method !== 'GET').map((c) => `${c.method} ${c.path}`)).toEqual([`PATCH /v1/offers/${O.draft}`]);
  });

  test('AC-10 Submit for approval after the redirect sends the submit on that offer\'s id, never a POST /v1/offers', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, offers }) => {
    const fx = fxOf({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, offers });
    await as(fx);
    await page.goto(`/hire/offers/new?candidate=${CAND.sentBack}`);
    await expect.poll(() => new URL(page.url()).pathname).toBe(`/hire/offers/${O.sentBack}`);
    await stateCard(page).getByRole('button', { name: W.submit, exact: true }).click();
    await expect.poll(() => offers!.to('POST', new RegExp(`/v1/offers/${O.sentBack}/submit$`)).length, { message: 'the submit on that offer' }).toBe(1);
    await expect(stateCard(page).locator('.pp-lozenge').first()).toHaveText(W.states.WAITING_APPROVAL);
    await quiet(page);
    expect(offers!.to('POST', listPath), 'no new offer').toHaveLength(0);
  });
});

// ================================================================ AC-11 Phone
test.describe('AC-11 Phone', () => {
  test.beforeEach(noBackendOnly);

  test('AC-11 At 390 the header\'s "Make an offer" is visible, inside the screen and not under the top bar, the record does not scroll sideways, and the button works; the board item works too (AC-6 runs at 390 as well)', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, offers }) => {
    test.skip(!isPhone(), 'Phone only: AC-11 is the phone check; AC-1, AC-2 and AC-6 run at 1280 too.');
    const fx = fxOf({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, offers });
    await as(fx);
    await onRecord(fx, CAND.fresh, false);
    await expect(makeButton(page)).toBeVisible();
    expect(await phoneProblems(page, [['"Make an offer"', makeButton(page)], ['Move', personHeader(page).getByRole('button', { name: 'Move', exact: true })]]), 'phone problems').toEqual([]);
    const sideways = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(sideways, 'no sideways scroll on the record').toBeLessThanOrEqual(0);
    await makeButton(page).tap();
    await expect.poll(() => { const u = new URL(page.url()); return `${u.pathname}${u.search}`; }).toBe(`/hire/offers/new?candidate=${CAND.fresh}`);
    await emptyForm(page, 'phone');
    expect(writes(fx)).toEqual([]);
  });
});
