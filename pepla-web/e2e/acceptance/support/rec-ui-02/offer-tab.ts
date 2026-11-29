import { mergeTests, type Locator, type Page } from '@playwright/test';
import { ON_DEV } from '../fixtures';
import { COMPANY_ID, iso, type Cand, type HireFake } from '../rec-ui/harness';
import { CAND, NAMES, O, OffersFake, P, test as offersTest, type Offer } from '../rec-ui-04/offers-fake';
import { hiredRecords } from './hired';
import { addCand, expect, main, norm, personHeader, type RecordFake, test as recordTest } from './record';

/**
 * REC-UI-02 step 7 · The Offer tab on the candidate record (Jira NH-280 F-16, epic NH-223, red). Lock acceptance-lock/rec-ui-02.8,
 * on top of acceptance-lock/rec-ui-02.7. Spec: onboarding-cards/specs/REC-UI-02-later-steps.md section 4 (rules 1 to 6, AC-O1 to
 * AC-O11), its checks -spec-check-r1.md (F-2, F-3, S-3, S-6) and -r2.md. Notes: ../../cards/rec-ui-02.8.md (T-O1 to T-O9).
 *
 * The record fake (record.ts, rec-ui-02.3) and REC-UI-04's offers fake (support/rec-ui-04/offers-fake.ts, lock rec-ui-04) run in the
 * same test: `mergeTests` puts both on one browser context, each answering its own paths. Neither file moves. The offers fake's own
 * candidates (CAND.*, ids of the `^CAND-[0-9A-Z]{26}$` shape `listOffers` checks) are added to the harness world here, so the record
 * opens them, and each one's offer is the fake's seeded offer in that state (O.*). The accepted one is Hired with an employee id, as the
 * kit "Candidate: offer, accepted" draws it. The offers fake checks every request against api/openapi.yaml, so an offers call the
 * contract does not list fails the test (rule 1).
 * Nothing here calls Bedrock or any paid AI.
 */

export const test = mergeTests(recordTest, offersTest);
export { expect };

// ---------------------------------------------------------------- the words (the offer page's own, W-04, and the kit's tab names)
export const OW = {
  tabs: ['Overview', 'Interviews', 'Offer', 'Notes'] as const,
  tabsNoOffer: ['Overview', 'Interviews', 'Notes'] as const,
  offer: 'Offer',
  show: 'Show',
  salaryHidden: 'Salary hidden',
} as const;

/** The employee id the accepted candidate's record carries (the step 5 block links to it). */
export const ACCEPTED_EMP = 'emp-7d21c0e4-pule';
/** The offers fake's company A candidates by key, in the kit's state order. */
export const STATES = ['waiting', 'draft', 'sentBack', 'approved', 'sent', 'accepted', 'declined', 'expired', 'withdrawn'] as const;
export type StateKey = (typeof STATES)[number];

/**
 * Adds the offers fake's company A candidates to the harness world: stage Offer, on the Fleet controller role, entered two days ago;
 * the accepted one Hired with ACCEPTED_EMP. `CAND.fresh` (Amahle Dlamini, in Offer, no offer) is added too, and `CAND.interview`
 * (Tariro Moyo, in Interview, no offer). Returns the harness candidate of each key.
 */
export function offerWorld(hire: HireFake, record: RecordFake): Record<StateKey | 'fresh' | 'interview', Cand> {
  const now = hire.world.now;
  const out = {} as Record<StateKey | 'fresh' | 'interview', Cand>;
  const hired = hiredRecords(record);
  for (const k of STATES) {
    const stage = k === 'accepted' ? 'HIRED' : 'OFFER';
    out[k] = addCand(hire, { id: CAND[k], name: NAMES[k], stage, stage_entered_at: iso(now - 2 * 86_400_000) });
    if (k === 'accepted') hired.set(CAND[k], { employee_id: ACCEPTED_EMP });
  }
  out.fresh = addCand(hire, { id: CAND.fresh, name: 'Amahle Dlamini', stage: 'OFFER' });
  out.interview = addCand(hire, { id: CAND.interview, name: 'Tariro Moyo', stage: 'INTERVIEW' });
  return out;
}

/** A second, older offer for one candidate (AC-O3): a copy of `from` with its own id, state and an earlier created_at. */
export function olderOffer(offers: OffersFake, from: string, state: Offer['state'], daysEarlier: number): Offer {
  const base = offers.offer(from);
  const created = iso(Date.parse(base.created_at) - daysEarlier * 86_400_000);
  const o: Offer = JSON.parse(JSON.stringify(base));
  o.offer_id = `offer-5e1d0c4a-0000-4000-8000-${String(900 + offers.offers.length).padStart(12, '0')}`;
  o.state = state;
  o.created_at = created;
  o.history = [{ from: null, to: 'DRAFT', by_kind: 'person', by_name: base.drafted_by_name, at: created }, { from: 'DRAFT', to: state, by_kind: 'person', by_name: base.drafted_by_name, at: created }];
  delete o.approval;
  o.approval_history = [];
  offers.offers.push(o);
  return o;
}

// ---------------------------------------------------------------- the requests
/** The offers calls the page sent (no preflights), as `METHOD path?query`, in order. */
export const offerCalls = (offers: OffersFake): string[] =>
  offers.requests.map((c) => `${c.method} ${c.path}${Object.keys(c.query).length ? `?${new URLSearchParams(c.query as Record<string, string>).toString()}` : ''}`);
/** True when a request's path, query, headers or body holds a company id (A's or B's). */
export const carriesCompany = (raw: string): boolean => Object.values(COMPANY_ID).some((id) => raw.includes(id));

// ---------------------------------------------------------------- page helpers
export const tabOf = (page: Page, name: string): Locator => main(page).getByRole('tab', { name, exact: true });
/** The region the Offer tab labels (the same pattern as the Notes and Interviews regions). */
export async function offerPanel(page: Page): Promise<Locator> {
  const id = await tabOf(page, OW.offer).getAttribute('id');
  if (!id) throw new Error('the Offer tab has no id a region can point at');
  return main(page).locator(`[role="tabpanel"][aria-labelledby~="${id}"]`);
}
export async function chooseOffer(page: Page): Promise<Locator> {
  await tabOf(page, OW.offer).click();
  await expect(tabOf(page, OW.offer)).toHaveAttribute('aria-selected', 'true');
  const panel = await offerPanel(page);
  await expect(panel).toHaveCount(1);
  return panel;
}
/** The state card inside a region: the card whose title is "Offer" (the offer page's state card). */
export const stateCardIn = (scope: Locator): Locator => scope.locator('article, .pp-card').filter({ has: scope.page().getByRole('heading', { name: 'Offer', exact: true }) }).first();

/** The offer page's main text without its person header, one space between words. */
export async function offerPageText(page: Page): Promise<string> {
  const all = norm(await main(page).innerText());
  const header = (await personHeader(page).count()) ? norm(await personHeader(page).innerText()) : '';
  expect(all.startsWith(header), 'the offer page starts with its person header').toBe(true);
  return norm(all.slice(header.length));
}


/**
 * At a phone width, every listed element is visible, inside the screen sideways and not under the top bar, and the page does not
 * scroll sideways. One line per problem (a smaller copy of step 6's check, for locators).
 */
export async function phoneProblems(page: Page, parts: Array<[string, Locator]>): Promise<string[]> {
  const out: string[] = [];
  const width = await page.evaluate(() => document.documentElement.clientWidth);
  const bar = await page.locator('pp-top-navigation').first().boundingBox();
  for (const [label, l] of parts) {
    if (!(await l.count())) { out.push(`${label} missing`); continue; }
    await l.first().scrollIntoViewIfNeeded();
    const r = await l.first().boundingBox();
    if (!r || r.width <= 0 || r.height <= 0) { out.push(`${label} has no size`); continue; }
    if (r.x < -1 || r.x + r.width > width + 1) out.push(`${label} is cut off sideways (${Math.round(r.x)} to ${Math.round(r.x + r.width)})`);
    if (bar && r.y < bar.y + bar.height - 1 && r.y + r.height > 0) out.push(`${label} is under the top bar`);
  }
  await page.evaluate(() => window.scrollTo(0, 0));
  const sw = await page.evaluate(() => document.documentElement.scrollWidth);
  if (sw > width + 1) out.push(`the page scrolls sideways (${sw} wide)`);
  return out;
}

/** Everyone the tests sign in as must be known to the record fake too (the offers fake knows P). */
export function knowEveryone(record: RecordFake): void {
  for (const who of Object.values(P)) record.assign(who);
}
export { CAND, O, NAMES, P, ON_DEV };
