import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { type SignInPage } from './support/fixtures';
import type { CognitoFake } from './support/cognito-fake';
import type { ModulesFake } from './support/mod-02/modules-fake';
import { WHO, contract, drawsIcon, enter, quiet, type Cand, type HireFake, type Who } from './support/rec-ui/harness';
import { RW, detailsCard, main, norm, openRecord, personHeader, readHeader, type RecordFake } from './support/rec-ui-02/record';
import { openSeededCandidate } from './support/rec-ui-02/open-seeded';
import { BLOCK_WORDS, HW, employeePath, hiredBlock, hiredRecords } from './support/rec-ui-02/hired';
import { NEVER as OFFER_NEVER, SALARY, SALARY_TEXT, W, openOffer, stateCard, type OffersFake } from './support/rec-ui-04/offers-fake';
import {
  ACCEPTED_EMP, CAND, NAMES, O, ON_DEV, OW, P, STATES, carriesCompany, chooseOffer, expect, knowEveryone, offerCalls, offerPageText, offerPanel, offerWorld, olderOffer,
  phoneProblems, stateCardIn, tabOf, test, type StateKey,
} from './support/rec-ui-02/offer-tab';

/**
 * REC-UI-02 step 7 · The Offer tab: a Recruiter opens a candidate's Offer tab and sees that candidate's offer, exactly as the offer page
 * shows it, without leaving the record. Jira NH-280 (F-16, epic NH-223, red). Lock acceptance-lock/rec-ui-02.8, one squashed commit on
 * top of acceptance-lock/rec-ui-02.7 (step 6). Spec: onboarding-cards/specs/REC-UI-02-later-steps.md section 4 (rules 1 to 6, AC-O1 to
 * AC-O11), its checks -spec-check-r1.md (F-2, F-3, S-3, S-6) and -r2.md. Where the spec is silent, cards/rec-ui-02.8.md says what these
 * tests take (T-O1 to T-O9).
 *
 * The record fake (record.ts) and REC-UI-04's offers fake run in the same test (support/rec-ui-02/offer-tab.ts); neither moves. The
 * offers fake checks every offers request against api/openapi.yaml. Every test runs at 1280 and 390 unless it says why not. Page time
 * is 19 Nov 2026 10:00 in Johannesburg (the harness clock). Words: the offer page's own (W-04.1 to W-04.12) and the kit's tab names; no
 * new words. AC-O11 runs on pepla-dev only. No test calls Bedrock or any paid AI.
 *
 * Locked lines: AC-R8 of rec-ui-02-record.spec.ts and AC-N1 of rec-ui-02-notes.spec.ts say the tabs are Overview, Interviews and
 * Notes. Their candidates have no offer, so with the Offer tab built that stays true and the lines are left as they are (T-O1); the
 * "Offer after Interviews when there is an offer" half is here (AC-O1).
 */

type Fx = { page: Page; signIn: SignInPage; cognito: CognitoFake | null; modules: ModulesFake | null; hire: HireFake | null; record: RecordFake | null; offers: OffersFake | null };
const noBackendOnly = () => test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the fake API.');
const phone = () => test.info().project.name === 'phone-390';
const salaryIn = (s: string) => [String(SALARY), '650 000', '650,000', '650 000', SALARY_TEXT].some((x) => s.includes(x));
const LIST = /\/v1\/offers$/;

async function as(fx: Fx, who: Who = WHO.recruiterA): Promise<Record<StateKey | 'fresh' | 'interview', Cand>> {
  knowEveryone(fx.record!);
  const world = offerWorld(fx.hire!, fx.record!);
  await enter(fx.page, fx.signIn, fx.cognito, fx.modules, fx.hire, who);
  return world;
}
/** Opens the record and waits until the page is still (both offers reads, if any, answered). */
async function open(page: Page, id: string): Promise<void> {
  await openRecord(page, id);
  await expect(personHeader(page)).toBeVisible();
  await quiet(page);
}
/** The open drawer or dialog whose heading is this (the offer page's own Record answer drawer and Withdraw dialog). */
const dialogWith = (page: Page, heading: string): Locator =>
  page.locator('[role="dialog"], [role="alertdialog"]').filter({ visible: true }).filter({ has: page.getByRole('heading', { name: heading, exact: true }) }).first();
const tabNames = async (page: Page): Promise<string[]> => (await main(page).getByRole('tab').allInnerTexts()).map(norm);
/** The list rows the fake would answer, built the way offers.mjs `listRow` builds them. */
const rowOf = (offers: OffersFake, id: string) => {
  const o = offers.offer(id);
  return { offer_id: o.offer_id, candidate_id: o.candidate_id, candidate_name: o.candidate_name, role_title: o.role_title, state: o.state, expires_at: o.expiry_date, ...(o.approval ? { approver_name: o.approval.approver_name } : {}) };
};
/** The state word of the offer the panel shows (the lozenge on its state card). */
const stateWord = async (panel: Locator): Promise<string> => norm(await stateCardIn(panel).locator('.pp-lozenge').first().innerText());

/** Nothing of the offer is anywhere on the page: no Offer tab, no region, no state card, and none of its values. */
async function noOffer(page: Page, label: string, offerId?: string): Promise<void> {
  await quiet(page);
  expect(await tabNames(page), `${label}: no Offer tab`).toEqual([...OW.tabsNoOffer]);
  await expect(main(page).locator('[role="tabpanel"]').filter({ has: page.getByRole('heading', { name: W.card, exact: true }) }), `${label}: no offer region`).toHaveCount(0);
  await expect(main(page).getByRole('heading', { name: W.details, exact: true }), `${label}: no "Offer details"`).toHaveCount(0);
  const html = await page.content();
  expect(salaryIn(html), `${label}: no salary`).toBe(false);
  if (offerId) expect(html, `${label}: the offer id is nowhere`).not.toContain(offerId);
}
/** The rest of the record still works: header, Overview cards, and the Interviews tab opens. */
async function restWorks(page: Page, name: string, label: string): Promise<void> {
  expect((await readHeader(page)).name, `${label}: the header`).toBe(name);
  await expect(detailsCard(page), `${label}: Candidate details`).toBeVisible();
  await tabOf(page, 'Interviews').click();
  await expect(tabOf(page, 'Interviews'), `${label}: Interviews opens`).toHaveAttribute('aria-selected', 'true');
  await tabOf(page, RW.overview).click();
}

/**
 * Company B on A's candidate address, on dev (rec-ui-02.13, NH-312). The branch is decided by what the page does after the address is
 * opened, never by the sidebar read right after sign-in: in the company walk of PR 627 that read came before the sidebar had filled
 * in, took "Recruitment off" for a company with Recruitment on and then waited for /hr on a page that stayed on the record address.
 * Within 20 s the page must either send B to /hr or show "This candidate could not be found." on the record address; anything else
 * (A's record, a blank or loading page, another message) fails here and says what the page showed. The decision is read twice, with
 * the page left to settle in between, and the second read is the branch. Then: the branch is logged and kept as an annotation; on
 * "not found" the words show and the address is still the record's; on "sent away" the address is /hr; on both, no person header and
 * no link to A's candidate. The caller then checks nothing of A in its own terms.
 */
async function companyBLands(page: Page, tag: string, candidate: string): Promise<'not found' | 'sent away'> {
  const notFound = main(page).getByText(RW.notFound, { exact: true });
  const read = async (): Promise<string> => {
    const path = new URL(page.url()).pathname;
    if (path === '/hr') return 'sent away';
    if (await notFound.isVisible()) return 'not found';
    return `neither: at ${path}, ${(await personHeader(page).count()) ? 'a person header is drawn (A\'s record?)' : 'no person header'}, main reads "${norm(await main(page).innerText().catch(() => '')).slice(0, 120)}"`;
  };
  const settle = async (): Promise<'not found' | 'sent away'> => {
    let got = '';
    await expect.poll(async () => (got = await read()), { timeout: 20_000, message: `${tag} company B: the page must send B to /hr or show "${RW.notFound}" on the record address` }).toMatch(/^(not found|sent away)$/);
    return got as 'not found' | 'sent away';
  };
  await quiet(page);
  await settle();
  await quiet(page);
  const landed = await settle();
  const branch = landed === 'not found' ? 'Recruitment on: "This candidate could not be found."' : 'Recruitment off: sent to /hr';
  test.info().annotations.push({ type: 'company B', description: branch });
  console.log(`${tag} company B (${test.info().project.name}): ${branch}`);
  if (landed === 'not found') {
    await expect(notFound, `${tag} company B: the not-found words`).toBeVisible();
    expect(new URL(page.url()).pathname, `${tag} company B: still on the record address, not sent anywhere`).toBe(`/hire/candidates/${candidate}`);
  } else {
    await expect(page, `${tag} company B: sent to /hr`).toHaveURL('/hr');
  }
  await expect(personHeader(page), `${tag} company B: no person header (nothing of A's record)`).toHaveCount(0);
  await expect(page.locator(`a[href*="${candidate}"]`), `${tag} company B: no link to A's candidate`).toHaveCount(0);
  return landed;
}

// ================================================================ AC-O1 Tab shows (rule 3)
test.describe('AC-O1 Tab shows', () => {
  test.beforeEach(noBackendOnly);

  test('AC-O1 A candidate with one offer: the tabs are Overview, Interviews, Offer, Notes in that order, Overview chosen, no tab count; the Offer tab draws the Lucide file-text icon; for every offer state', async ({ page, signIn, cognito, modules, hire, record, offers }) => {
    await as({ page, signIn, cognito, modules, hire, record, offers });
    for (const k of STATES) {
      await open(page, CAND[k]);
      await expect.poll(() => tabNames(page), { message: `${k}: the tab strip` }).toEqual([...OW.tabs]);
      await expect(tabOf(page, RW.overview), `${k}: Overview chosen`).toHaveAttribute('aria-selected', 'true');
      await expect(main(page).locator('.pp-tabs__count'), `${k}: no tab count`).toHaveCount(0);
      expect.soft(await drawsIcon(tabOf(page, OW.offer), 'file-text'), `${k}: the file-text icon`).toBe(true);
    }
  });

  test('AC-O1 The address ?tab=offer opens the record on the Offer tab once the offer has answered; the offer\'s state card shows there', async ({ page, signIn, cognito, modules, hire, record, offers }) => {
    await as({ page, signIn, cognito, modules, hire, record, offers });
    await page.goto(`/hire/candidates/${CAND.sent}?tab=offer`);
    await expect.poll(() => tabNames(page)).toEqual([...OW.tabs]);
    await expect(tabOf(page, OW.offer)).toHaveAttribute('aria-selected', 'true');
    const panel = await offerPanel(page);
    await expect(stateCardIn(panel)).toBeVisible();
    expect(await stateWord(panel)).toBe(W.states.SENT);
  });
});

// ================================================================ AC-O2 Tab absent (rule 3)
test.describe('AC-O2 Tab absent', () => {
  test.beforeEach(noBackendOnly);

  test('AC-O2 No offer (in Offer and in Interview): no Offer tab and the rest of the record works; at most one offers list call, none for another candidate', async ({ page, signIn, cognito, modules, hire, record, offers }) => {
    await as({ page, signIn, cognito, modules, hire, record, offers });
    for (const [k, id] of [['fresh', CAND.fresh], ['interview', CAND.interview]] as const) {
      const before = offers!.requests.length;
      await open(page, id);
      await noOffer(page, k);
      await restWorks(page, k === 'fresh' ? 'Amahle Dlamini' : 'Tariro Moyo', k);
      const mine = offers!.requests.slice(before);
      expect(mine.filter((c) => c.method === 'GET' && LIST.test(c.path)).length, `${k}: at most one list call`).toBeLessThanOrEqual(1);
      expect(mine.filter((c) => !(c.method === 'GET' && LIST.test(c.path) && c.query['candidate_id'] === id)).map((c) => `${c.method} ${c.path}`), `${k}: no other offers call`).toEqual([]);
    }
  });

  for (const [label, refusal] of [
    ['answers 500', { status: 500, body: { error: 'Internal Server Error' } }],
    ['answers 403', { status: 403, body: { error: 'Forbidden' } }],
    ['answers 400', { status: 400, body: { error: 'Bad request', code: 'INVALID_FIELD', field: 'candidate_id' } }],
    ['never answers (network)', { abort: true }],
  ] as const) {
    test(`AC-O2 The offers list ${label}: no Offer tab, no line about it, the rest of the record works, and it is not asked again in a loop`, async ({ page, signIn, cognito, modules, hire, record, offers }) => {
      await as({ page, signIn, cognito, modules, hire, record, offers });
      offers!.refuse({ method: 'GET', path: LIST, once: false, ...refusal });
      await open(page, CAND.sent);
      await noOffer(page, label, O.sent);
      await expect(main(page).getByText(W.failed, { exact: true }), 'no offers error line on the record').toHaveCount(0);
      await expect(main(page).getByText(RW.failed, { exact: true }), 'the record itself loaded').toHaveCount(0);
      await restWorks(page, NAMES.sent, label);
      await page.waitForTimeout(3_000);
      expect(offers!.to('GET', LIST).length, 'asked at most once (no loop)').toBeLessThanOrEqual(1);
    });
  }

  test('AC-O2 While the offers list is still loading there is no Offer tab and the rest of the record is there; when it then answers, nothing breaks', async ({ page, signIn, cognito, modules, hire, record, offers }) => {
    await as({ page, signIn, cognito, modules, hire, record, offers });
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    offers!.refuse({ method: 'GET', path: LIST, hold: true });
    await openRecord(page, CAND.sent);
    await expect(personHeader(page)).toBeVisible();
    await page.waitForTimeout(1_500);
    expect(await tabNames(page), 'no Offer tab while loading').toEqual([...OW.tabsNoOffer]);
    await expect(detailsCard(page)).toBeVisible();
    await restWorks(page, NAMES.sent, 'while loading');
    // A held request with no status goes on to the fake's own answer once released (AC-O1 judges the tab that then shows).
    offers!.release();
    await quiet(page);
    expect((await readHeader(page)).name).toBe(NAMES.sent);
    expect(errors, 'no uncaught error').toEqual([]);
  });

  test('AC-O2 The one-offer read fails (500) after the list answered: no Offer tab and nothing of the offer drawn (T-O3)', async ({ page, signIn, cognito, modules, hire, record, offers }) => {
    await as({ page, signIn, cognito, modules, hire, record, offers });
    offers!.refuse({ method: 'GET', path: new RegExp(`/v1/offers/${O.sent}$`), status: 500, body: { error: 'Internal Server Error' }, once: false });
    await open(page, CAND.sent);
    await noOffer(page, 'detail 500', O.sent);
    await restWorks(page, NAMES.sent, 'detail 500');
  });
});

// ================================================================ AC-O3 Newest (rule 2)
test.describe('AC-O3 Newest', () => {
  test.beforeEach(noBackendOnly);

  test('AC-O3 Two offers for one candidate: the tab shows the first of the answer (newest first), reads only that one, and draws nothing of the older one', async ({ page, signIn, cognito, modules, hire, record, offers }) => {
    await as({ page, signIn, cognito, modules, hire, record, offers });
    const old = olderOffer(offers!, O.sent, 'WITHDRAWN', 30);
    await open(page, CAND.sent);
    const panel = await chooseOffer(page);
    expect(await stateWord(panel), 'the newest offer\'s state').toBe(W.states.SENT);
    await quiet(page);
    expect(offers!.reads(O.sent).length, 'the first offer is read once').toBe(1);
    expect(offers!.reads(old.offer_id), 'the older offer is never read').toEqual([]);
    expect(await page.content(), 'the older offer is not drawn').not.toContain(old.offer_id);
    await expect(panel.locator('.pp-card, article').filter({ has: page.getByRole('heading', { name: W.card, exact: true }) }), 'one offer').toHaveCount(1);
  });

  test('AC-O3 The screen takes the answer\'s order and does not sort it again: when the answer lists the older offer first, that one is shown', async ({ page, signIn, cognito, modules, hire, record, offers }) => {
    await as({ page, signIn, cognito, modules, hire, record, offers });
    const old = olderOffer(offers!, O.sent, 'WITHDRAWN', 30);
    offers!.refuse({ method: 'GET', path: LIST, status: 200, body: { offers: [rowOf(offers!, old.offer_id), rowOf(offers!, O.sent)] }, once: false });
    await open(page, CAND.sent);
    const panel = await chooseOffer(page);
    expect(await stateWord(panel)).toBe(W.states.WITHDRAWN);
    expect(offers!.reads(old.offer_id).length).toBe(1);
    expect(offers!.reads(O.sent), 'the second offer of the answer is never read').toEqual([]);
  });
});

// ================================================================ AC-O4 Same as the page (rule 4)
test.describe('AC-O4 Same as the page', () => {
  test.beforeEach(noBackendOnly);

  for (const k of STATES) {
    test(`AC-O4 ${k}: the Offer tab's text equals the offer page's text for the same offer, without the page's person header; the record keeps its one person header`, async ({ page, signIn, cognito, modules, hire, record, offers }) => {
      await as({ page, signIn, cognito, modules, hire, record, offers });
      await openOffer(page, O[k]);
      await quiet(page);
      const want = await offerPageText(page);
      const wantActions = await stateCard(page).getByRole('button').allInnerTexts();
      await open(page, CAND[k]);
      const panel = await chooseOffer(page);
      await expect(stateCardIn(panel)).toBeVisible();
      await quiet(page);
      let got = norm(await panel.innerText());
      if (k === 'accepted') {
        // Rule 4 and the kit "Candidate: offer, accepted": the step 5 block sits in the tab, after the state card and before Offer details.
        await expect(panel.locator('.pp-section-message').filter({ hasText: HW.title }), 'the Hired block in the Offer tab').toHaveCount(1);
        const order = await panel.evaluate((root, t) => {
          const card = [...root.querySelectorAll('h2, h3')].find((h) => h.textContent?.trim() === 'Offer');
          const blk = [...root.querySelectorAll('.pp-section-message')].find((b) => b.textContent?.includes(t));
          const det = [...root.querySelectorAll('summary, h2, h3, .pp-accordion__title')].find((h) => h.textContent?.trim().startsWith('Offer details'));
          if (!card || !blk || !det) return 'missing';
          const before = (a: Node, b: Node) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
          return before(card, blk) && before(blk, det) ? 'ok' : 'out of order';
        }, HW.title);
        expect(order, 'state card, then the Hired block, then Offer details (kit)').toBe('ok');
        await expect(panel.getByRole('link', { name: HW.open, exact: true })).toHaveAttribute('href', employeePath(ACCEPTED_EMP));
        const blockText = norm(await panel.locator('.pp-section-message').filter({ hasText: HW.title }).innerText());
        got = norm(got.replace(blockText, ''));
        await expect(hiredBlock(page).filter({ visible: true }), 'one Hired block in view').toHaveCount(1);
      }
      expect(got, `${k}: the tab's text`).toBe(want);
      expect((await stateCardIn(panel).getByRole('button').allInnerTexts()).sort(), `${k}: the same actions`).toEqual(wantActions.sort());
      await expect(main(page).locator('.pp-person-header'), `${k}: one person header on the record`).toHaveCount(1);
      await expect(panel.locator('.pp-person-header'), `${k}: none inside the tab`).toHaveCount(0);
      expect(norm(await main(page).innerText()), `${k}: no word an offer page may never use`).not.toMatch(OFFER_NEVER);
    });
  }
});

// ================================================================ AC-O5 Salary hidden (rule 4, F-3)
test.describe('AC-O5 Salary hidden', () => {
  test.beforeEach(noBackendOnly);

  test('AC-O5 The salary shows "Salary hidden" with Show; one Show sends exactly one GET /v1/offers/{offer_id}?reveal=salary and nothing to the general reveal route; "Masked" never shows; before Show the salary is nowhere in the page', async ({ page, signIn, cognito, modules, hire, record, offers }) => {
    const general: string[] = [];
    page.on('request', (r) => { const u = new URL(r.url()); if (/\/reveal(\/|$)|\/verifications\//.test(u.pathname)) general.push(`${r.method()} ${u.pathname}`); });
    await as({ page, signIn, cognito, modules, hire, record, offers });
    await open(page, CAND.sent);
    expect(salaryIn(await page.content()), 'no salary before the tab is chosen').toBe(false);
    const panel = await chooseOffer(page);
    await expect(panel.getByLabel(W.salaryHidden, { exact: true })).toBeVisible();
    await quiet(page);
    expect(salaryIn(await page.content()), 'no salary in the page (text or attribute) before Show').toBe(false);
    expect(offers!.reveals(), 'no reveal before Show').toEqual([]);
    await panel.getByRole('button', { name: W.show, exact: true }).click();
    await expect.poll(async () => norm(await panel.innerText())).toContain(SALARY_TEXT);
    await quiet(page);
    expect(offers!.reveals().map((c) => `${c.path}?reveal=${c.query['reveal']}`), 'exactly one reveal, of this offer').toEqual([`/v1/offers/${O.sent}?reveal=salary`]);
    expect(general, 'nothing to the general reveal route (ApiRevealLog)').toEqual([]);
    expect(norm(await main(page).innerText())).not.toMatch(/\bMasked\b/);
  });

  test('AC-O5 can_reveal_salary false: "Salary hidden" with no Show and no reveal request', async ({ page, signIn, cognito, modules, hire, record, offers }) => {
    await as({ page, signIn, cognito, modules, hire, record, offers });
    offers!.canReveal.set(O.sent, false);
    await open(page, CAND.sent);
    const panel = await chooseOffer(page);
    await expect(panel.getByLabel(W.salaryHidden, { exact: true })).toBeVisible();
    await expect(panel.getByRole('button', { name: W.show, exact: true })).toHaveCount(0);
    await quiet(page);
    expect(offers!.reveals()).toEqual([]);
  });
});

// ================================================================ AC-O6 Requests (rules 1, 2 and 6)
test.describe('AC-O6 Requests', () => {
  test('AC-O6 api/openapi.yaml: GET /v1/offers lists the candidate_id query (a string with the candidate id pattern) and its 400; state, limit and nextToken stay out (S-6)', async () => {
    test.skip(ON_DEV || test.info().project.name !== 'desktop-1280', 'Runs once, in the no-backend run: it reads a file.');
    const op = (contract().doc.paths?.['/v1/offers'] as any)?.get;
    expect(op, 'GET /v1/offers is in the contract').toBeTruthy();
    const params = ((op.parameters ?? []) as any[]).map((p) => (p.$ref ? (contract().doc.components as any)?.parameters?.[String(p.$ref).split('/').pop()!] : p));
    const q = params.filter((p) => p?.in === 'query');
    expect(q.map((p) => p.name).sort(), 'only candidate_id').toEqual(['candidate_id']);
    expect(q[0]?.required ?? false, 'not required').toBe(false);
    expect(q[0]?.schema?.type).toBe('string');
    const pattern = new RegExp(String(q[0]?.schema?.pattern ?? '^$'));
    for (const id of Object.values(CAND)) expect.soft(pattern.test(id), `${id} fits the pattern`).toBe(true);
    for (const bad of ['cand-tendai', 'CAND-short', 'CAND-01jdcq0000000000000000001', '']) expect.soft(pattern.test(bad), `"${bad}" does not fit`).toBe(false);
    expect(Object.keys(op.responses ?? {}), 'its 400 is listed').toContain('400');
  });

  test('AC-O6 Opening the record and the tab: exactly one GET /v1/offers?candidate_id={record id}, then exactly one GET /v1/offers/{first offer_id} with no reveal; no company id in the path, query, headers or body of either', async ({ page, signIn, cognito, modules, hire, record, offers }) => {
    noBackendOnly();
    await as({ page, signIn, cognito, modules, hire, record, offers });
    await open(page, CAND.sent);
    await chooseOffer(page);
    await quiet(page);
    expect(offerCalls(offers!), 'the two reads, in order').toEqual([`GET /v1/offers?candidate_id=${CAND.sent}`, `GET /v1/offers/${O.sent}`]);
    for (const c of offers!.requests) {
      expect(carriesCompany(c.raw), `${c.method} ${c.path}: no company id`).toBe(false);
      expect(c.email, `${c.method} ${c.path}: as the signed-in Recruiter`).toBe(WHO.recruiterA.email);
      expect(c.body, `${c.method} ${c.path}: no body`).toBeNull();
    }
    // Choosing the tab again, or Overview and back, asks nothing more.
    await tabOf(page, RW.overview).click();
    await chooseOffer(page);
    await quiet(page);
    expect(offerCalls(offers!).length, 'no new read on choosing the tab again').toBe(2);
  });
});

// ================================================================ AC-O7 Wrong candidate (rule 6)
test.describe('AC-O7 Wrong candidate', () => {
  test.beforeEach(noBackendOnly);

  test('AC-O7 The list answer\'s first offer is of another candidate: no Offer tab and nothing of that offer drawn', async ({ page, signIn, cognito, modules, hire, record, offers }) => {
    await as({ page, signIn, cognito, modules, hire, record, offers });
    offers!.refuse({ method: 'GET', path: LIST, status: 200, body: { offers: [rowOf(offers!, O.declined)] }, once: false });
    await open(page, CAND.sent);
    await noOffer(page, 'another candidate\'s row', O.declined);
    expect(offers!.reads(O.declined), 'another candidate\'s offer is never read (T-O4: the screen checks the row before it reads)').toEqual([]);
    expect(await page.content()).not.toContain(NAMES.declined);
    expect(offers!.reveals()).toEqual([]);
  });

  test('AC-O7 The one-offer answer is of another candidate (the list row was this one\'s): no Offer tab and nothing of that offer drawn (T-O4)', async ({ page, signIn, cognito, modules, hire, record, offers }) => {
    await as({ page, signIn, cognito, modules, hire, record, offers });
    const other = offers!.shape(offers!.offer(O.declined), P.recruiter);
    offers!.refuse({ method: 'GET', path: new RegExp(`/v1/offers/${O.sent}$`), status: 200, body: { ...other, offer_id: O.sent }, once: false });
    await open(page, CAND.sent);
    await noOffer(page, 'another candidate\'s offer');
    expect(await page.content()).not.toContain(NAMES.declined);
  });
});

// ================================================================ AC-O8 Company B (rule 6)
test.describe('AC-O8 Company B', () => {
  test.beforeEach(noBackendOnly);

  test('AC-O8 A Recruiter of company B (Recruitment on for this test) opening A\'s candidate with an offer gets "This candidate could not be found." and sends no offers call; nothing of A\'s offer is drawn', async ({ page, signIn, cognito, modules, hire, record, offers }) => {
    modules!.answers.B = ['onboarding', 'recruitment'];
    await as({ page, signIn, cognito, modules, hire, record, offers }, WHO.recruiterB);
    await openRecord(page, CAND.sent);
    await expect(main(page).getByText(RW.notFound, { exact: true })).toBeVisible();
    await quiet(page);
    expect(offerCalls(offers!), 'no offers call at all').toEqual([]);
    const html = await page.content();
    for (const v of [NAMES.sent, O.sent, W.details]) expect.soft(html, v).not.toContain(v);
    expect(await tabNames(page)).toEqual([]);
  });

  test('AC-O8 A Recruiter of company B opening their own candidate: any offers call carries B\'s sign-in and that candidate\'s id only; A\'s offers never show', async ({ page, signIn, cognito, modules, hire, record, offers }) => {
    modules!.answers.B = ['onboarding', 'recruitment'];
    await as({ page, signIn, cognito, modules, hire, record, offers }, WHO.recruiterB);
    await open(page, 'cand-b2');
    await noOffer(page, 'B\'s candidate with no offer of its own');
    for (const c of offers!.requests) {
      expect(c.email, 'B\'s sign-in').toBe(WHO.recruiterB.email);
      expect(`${c.method} ${c.path} ${c.query['candidate_id'] ?? ''}`, 'only the list of B\'s own candidate').toBe('GET /v1/offers cand-b2');
    }
    const html = await page.content();
    for (const k of STATES) expect.soft(html, `A's ${k} offer`).not.toContain(O[k]);
  });
});

// ================================================================ AC-O9 After an action (rule 5)
test.describe('AC-O9 After an action', () => {
  test.beforeEach(noBackendOnly);

  /** One action in the tab, then: its request once, the tab shows the new state, and the record is read once more. */
  async function act(fx: Fx, k: StateKey, press: (page: Page, panel: Locator) => Promise<void>, path: RegExp, after: string) {
    const { page, record, offers } = fx;
    await open(page, CAND[k]);
    const panel = await chooseOffer(page);
    await quiet(page);
    const reads = record!.reads(CAND[k]).length;
    const posts = offers!.to('POST', path).length;
    await press(page, panel);
    await expect.poll(() => offers!.to('POST', path).length, { message: 'the action is sent once' }).toBe(posts + 1);
    await expect.poll(async () => stateWord(await offerPanel(page)), { message: 'the tab shows the offer\'s new state' }).toBe(after);
    await expect.poll(() => record!.reads(CAND[k]).length, { message: 'the record reads the candidate again' }).toBe(reads + 1);
    await quiet(page);
    expect(record!.reads(CAND[k]).length, 'once, not in a loop').toBe(reads + 1);
    await expect(tabOf(page, OW.offer), 'the Offer tab stays chosen').toHaveAttribute('aria-selected', 'true');
  }

  test('AC-O9 Mark as sent (Approved): the tab shows Sent and the candidate is read again', async ({ page, signIn, cognito, modules, hire, record, offers }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, offers };
    await as(fx);
    await act(fx, 'approved', async (_p, panel) => { await panel.getByRole('button', { name: W.markSent, exact: true }).click(); }, /\/send$/, W.states.SENT);
  });

  test('AC-O9 Record answer, Declined (Sent): the tab shows Declined and the candidate is read again', async ({ page, signIn, cognito, modules, hire, record, offers }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, offers };
    await as(fx);
    await act(fx, 'sent', async (p, panel) => {
      await panel.getByRole('button', { name: W.recordAnswer, exact: true }).click();
      const drawer = dialogWith(p, W.recordAnswer);
      await drawer.getByRole('radio', { name: 'Declined', exact: true }).dispatchEvent('click');
      await drawer.getByRole('button', { name: W.recordAnswer, exact: true }).click();
    }, /\/answer$/, W.states.DECLINED);
  });

  test('AC-O9 Withdraw offer (Waiting for approval): the tab shows Withdrawn and the candidate is read again', async ({ page, signIn, cognito, modules, hire, record, offers }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, offers };
    await as(fx);
    await act(fx, 'waiting', async (p, panel) => {
      await panel.getByRole('button', { name: W.withdraw, exact: true }).click();
      await dialogWith(p, W.withdrawTitle).getByRole('button', { name: W.withdraw, exact: true }).click();
    }, /\/withdraw$/, W.states.WITHDRAWN);
  });

  test('AC-O9 Approve (a Recruiter who also holds the approver tick and did not draft it): the tab shows Approved and the candidate is read again', async ({ page, signIn, cognito, modules, hire, record, offers }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, offers };
    await as(fx, P.both);
    await act(fx, 'waiting', async (_p, panel) => { await panel.getByRole('button', { name: W.approve, exact: true }).click(); }, /\/approve$/, W.states.APPROVED);
  });

  test('AC-O9 When the candidate is Hired by the time the record is read again, the record shows Hired and the step 5 block in the Offer tab (T-O2: the offer view cannot record Accepted; the server\'s hire stands in)', async ({ page, signIn, cognito, modules, hire, record, offers }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, offers };
    const world = await as(fx);
    await open(page, CAND.sent);
    const panel = await chooseOffer(page);
    await quiet(page);
    expect((await readHeader(page)).lozenge?.words, 'not Hired yet').not.toBe(RW.hired);
    // What the server's hire would leave on the candidate (REC-05: an accepted answer makes the employee and moves the candidate).
    world.sent.stage = 'HIRED';
    hiredRecords(record!).set(CAND.sent, { employee_id: 'emp-3b9e5a10-kagiso' });
    await panel.getByRole('button', { name: W.recordAnswer, exact: true }).click();
    const drawer = dialogWith(page, W.recordAnswer);
    await drawer.getByRole('radio', { name: 'Declined', exact: true }).dispatchEvent('click');
    await drawer.getByRole('button', { name: W.recordAnswer, exact: true }).click();
    await expect.poll(async () => (await readHeader(page)).lozenge?.words, { message: 'the header shows Hired' }).toBe(RW.hired);
    const now = await offerPanel(page);
    await expect(now.locator('.pp-section-message').filter({ hasText: HW.title }), 'the Hired block in the Offer tab').toHaveCount(1);
    await expect(now.getByRole('link', { name: HW.open, exact: true })).toHaveAttribute('href', employeePath('emp-3b9e5a10-kagiso'));
  });

  test('AC-O9 An action refused 409 reads the offer again (the page\'s own rule) and the tab shows the latest state; nothing else of the record breaks', async ({ page, signIn, cognito, modules, hire, record, offers }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, offers };
    await as(fx);
    await open(page, CAND.approved);
    const panel = await chooseOffer(page);
    await quiet(page);
    offers!.offer(O.approved).state = 'SENT';
    offers!.refuse({ method: 'POST', path: /\/send$/, status: 409, body: { error: 'Conflict', code: 'NOT_APPROVED' } });
    await panel.getByRole('button', { name: W.markSent, exact: true }).click();
    await expect.poll(async () => stateWord(await offerPanel(page))).toBe(W.states.SENT);
    await expect((await offerPanel(page)).getByText(W.notApproved, { exact: true })).toBeVisible();
    expect((await readHeader(page)).name).toBe(NAMES.approved);
  });
});

// ================================================================ AC-O10 Phone
test.describe('AC-O10 Phone', () => {
  test.beforeEach(noBackendOnly);

  for (const k of ['sent', 'waiting', 'approved'] as const) {
    test(`AC-O10 At 390 (${k}): the tab strip, the Offer tab, the offer's state and every action button are visible, inside the screen and not under the top bar; nothing scrolls sideways`, async ({ page, signIn, cognito, modules, hire, record, offers }) => {
      test.skip(!phone(), 'Phone width only.');
      await as({ page, signIn, cognito, modules, hire, record, offers });
      await open(page, CAND[k]);
      const panel = await chooseOffer(page);
      await quiet(page);
      const buttons = await stateCardIn(panel).getByRole('button').all();
      expect(buttons.length, 'the state card has its actions').toBeGreaterThan(0);
      const parts: Array<[string, Locator]> = [
        ['the tab strip', main(page).getByRole('tablist')],
        ['the Offer tab', tabOf(page, OW.offer)],
        ['the offer\'s state', stateCardIn(panel).locator('.pp-lozenge').first()],
        ...buttons.map((b, i) => [`action ${i + 1}`, b] as [string, Locator]),
      ];
      expect(await phoneProblems(page, parts)).toEqual([]);
    });
  }
});

// ================================================================ AC-L1 Old-system hired rows, Offer tab half (NH-312, rec-ui-02.13)
// Spec: onboarding-cards/specs/NH-312.md, Group 2, AC-L1. The Overview half is in rec-ui-02-hired.spec.ts. The accepted candidate is
// Hired with ACCEPTED_EMP and draws the step 5 block inside the Offer tab (AC-O4); here its record also says legacy_hired: true.
test.describe('AC-L1 Old-system hired rows (Offer tab)', () => {
  test.beforeEach(noBackendOnly);

  test('AC-L1 Offer tab: the accepted candidate, Hired with an employee_id and Onboarding on, whose record says legacy_hired: true, shows the offer in the Offer tab but no Hired block, none of its words and no link to /hr/employees', async ({ page, signIn, cognito, modules, hire, record, offers }) => {
    await as({ page, signIn, cognito, modules, hire, record, offers });
    hiredRecords(record!).set(CAND.accepted, { legacy_hired: true });
    expect(modules!.answers.A, 'Onboarding is on for company A in this test').toContain('onboarding');
    await open(page, CAND.accepted);
    expect((await readHeader(page)).lozenge?.words, 'the accepted candidate is Hired').toBe(RW.hired);
    // The tab is open and the offer is drawn in it first, so the test cannot pass by never showing the tab.
    const panel = await chooseOffer(page);
    await expect(panel, 'the Offer tab\'s region is visible').toBeVisible();
    await expect(stateCardIn(panel), 'the offer\'s state card is visible in the tab').toBeVisible();
    await quiet(page);
    await expect(panel.locator('.pp-section-message').filter({ hasText: HW.title }), 'no Hired block in the Offer tab').toHaveCount(0);
    await expect(hiredBlock(page), 'no Hired block anywhere on the record').toHaveCount(0);
    await expect(main(page).getByRole('link', { name: HW.open, exact: true }), 'no "Open in Onboarding"').toHaveCount(0);
    await expect(main(page).getByRole('button', { name: HW.open, exact: true }), 'no "Open in Onboarding" button').toHaveCount(0);
    await expect(main(page).locator('a[href*="/hr/employees"]'), 'no link to an employee page').toHaveCount(0);
    await expect(page.locator(`a[href="${employeePath(ACCEPTED_EMP)}"]`), 'no link to the employee anywhere on the page').toHaveCount(0);
    expect(norm(await panel.innerText()), 'none of the block\'s words in the tab').not.toMatch(BLOCK_WORDS);
    expect(`${await main(page).innerText()} ${await page.title()}`, 'none of the block\'s words on the record').not.toMatch(BLOCK_WORDS);
  });
});

// ================================================================ AC-O11 pepla-dev (judged after merge)
test.describe('AC-O11 pepla-dev', () => {
  test.skip(!ON_DEV, 'AC-O11 runs on pepla-dev only.');
  // Seeded by scripts/ci/seed-dev.py seed_rec_ui_02_8: one candidate per width (the dev step runs every @pepla-dev test at both widths
  // and seeds once), each in Offer with one offer waiting for approval, drafted by a seed id that is no test login. Read only.
  type Seeded = { candidate: string; firstName: string; lastName: string; offer: string };
  const ALL = JSON.parse(readFileSync(join(__dirname, 'support', 'rec-ui-02', 'offer-tab-dev-ids.json'), 'utf8')) as Record<string, unknown>;
  const mine = (): Seeded => { const d = ALL[test.info().project.name] as Seeded | undefined; if (!d || typeof d !== 'object') throw new Error(`offer-tab-dev-ids.json has no entry for ${test.info().project.name}`); return d; };

  test('AC-O11 @pepla-dev The HR login opens its own seeded candidate and sees the Offer tab after Interviews, the offer "Waiting for approval" in it and the salary "Salary hidden"; it reads only that candidate\'s offers and reveals nothing', async ({ page, signIn, hr }) => {
    const s = mine();
    const offerReqs: string[] = [];
    page.on('request', (r) => { const u = new URL(r.url()); if (/\/v1\/offers(\/|$)/.test(u.pathname)) offerReqs.push(`${r.method()} ${u.pathname}${u.search}`); });
    await signIn.open();
    await signIn.signInAs(hr);
    await expect(page).toHaveURL('/hr');
    await openSeededCandidate(page, `/hire/candidates/${s.candidate}`);
    await expect.poll(async () => (await personHeader(page).count()) && (await readHeader(page)).name, { timeout: 20_000 }).toBe(`${s.firstName} ${s.lastName}`);
    await expect.poll(() => tabNames(page), { timeout: 20_000 }).toEqual([...OW.tabs]);
    const panel = await chooseOffer(page);
    await expect.poll(() => stateWord(panel), { timeout: 20_000 }).toBe(W.states.WAITING_APPROVAL);
    await expect(panel.getByLabel(W.salaryHidden, { exact: true })).toBeVisible();
    await quiet(page);
    expect(offerReqs.filter((r) => r.startsWith('GET')), 'the list of this candidate, then this offer').toEqual([`GET /v1/offers?candidate_id=${s.candidate}`, `GET /v1/offers/${s.offer}`]);
    expect(offerReqs.some((r) => r.includes('reveal')), 'nothing revealed').toBe(false);
  });

  test('AC-O11 @pepla-dev Company B\'s HR login opening the seeded candidate\'s address gets "This candidate could not be found." (or is sent away when B has Recruitment off) and sends no offers call. It fails when E2E_B_HR_* is not set (a skip is not a pass)', async ({ page, signIn }) => {
    const s = mine();
    const email = process.env['E2E_B_HR_EMAIL'], password = process.env['E2E_B_HR_PASSWORD'];
    expect(email && password, 'E2E_B_HR_EMAIL and E2E_B_HR_PASSWORD must be set on the dev run').toBeTruthy();
    const offerReqs: string[] = [];
    page.on('request', (r) => { const u = new URL(r.url()); if (/\/v1\/offers(\/|$)/.test(u.pathname)) offerReqs.push(`${r.method()} ${u.pathname}${u.search}`); });
    await signIn.open();
    await signIn.signInAs({ email: email!, password: password! });
    await expect(page).toHaveURL('/hr');
    await page.goto(`/hire/candidates/${s.candidate}`);
    // rec-ui-02.13 (NH-312): wait for what the page does, then branch on it and log the branch (see companyBLands).
    await companyBLands(page, 'AC-O11', s.candidate);
    await expect(main(page).getByRole('tab', { name: OW.offer, exact: true }), 'company B: no Offer tab').toHaveCount(0);
    expect(offerReqs, 'no offers call for A\'s candidate').toEqual([]);
    const html = await page.content();
    for (const v of [s.lastName, s.offer]) expect(html).not.toContain(v);
  });
});
