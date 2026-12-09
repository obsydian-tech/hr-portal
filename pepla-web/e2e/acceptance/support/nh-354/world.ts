import { mergeTests, type Locator, type Page } from '@playwright/test';
import { ON_DEV, type SignInPage } from '../fixtures';
import type { CognitoFake } from '../cognito-fake';
import type { ModulesFake } from '../mod-02/modules-fake';
import { PASSWORD, enter, quiet, signInAs, type Cand, type HireFake, type Who } from '../rec-ui/harness';
import { main, personHeader, type RecordFake } from '../rec-ui-02/record';
import type { EventsFake } from '../rec-ui-02/notes';
import type { InterviewsFake } from '../int-ui/interviews';
import type { ScheduleFake } from '../int-ui/schedule';
import type { CloseFake } from '../int-ui/close';
import type { VoteFake } from '../rec-ui-03/capture';
import { test as summaryTest, type ScoresFake } from '../int-ui/summary';
import { CAND, O, NAMES, P, W, field, stateCard, test as offersTest, type OffersFake } from '../rec-ui-04/offers-fake';
import { knowEveryone, offerWorld, type StateKey } from '../rec-ui-02/offer-tab';
import { expect } from '../rec-ui-02/record';

/**
 * NH-354 · "Make an offer" on the candidate record and on the board card (amber, screens only). Lock acceptance-lock/nh-354.
 * Spec: onboarding-cards/specs/NH-354.md (D-354.1 to D-354.10, AC-1 to AC-11, section 9), checks NH-354-spec-check-1.md and -2.md.
 * Notes: ../../cards/nh-354.md (T-354.1 up).
 *
 * The fakes: the interview cards' set (support/int-ui/summary.ts, which carries the harness, the record fake and the interview fakes)
 * and REC-UI-04's offers fake (support/rec-ui-04/offers-fake.ts), put on one browser context with `mergeTests`, the way
 * support/rec-ui-02/offer-tab.ts does it. None of those files moves. The offers fake checks every offers request against
 * api/openapi.yaml, so a key the file does not list fails the test.
 *
 * Words: "Make an offer" is Iggie's own phrase (D-354.2). Every other word is an existing line of the offer page (W-04) or the board.
 * Nothing here calls Bedrock or any paid AI.
 */
export const test = mergeTests(summaryTest, offersTest);
export { expect, CAND, O, NAMES, P, W, field, stateCard, main, personHeader, quiet };

export type Fx = {
  page: Page; signIn: SignInPage; cognito: CognitoFake | null; modules: ModulesFake | null; hire: HireFake | null; record: RecordFake | null;
  events: EventsFake | null; interviews: InterviewsFake | null; sched: ScheduleFake | null; closer: CloseFake | null; voter: VoteFake | null;
  scores: ScoresFake | null; offers: OffersFake | null;
};

/** D-354.2: the one new phrase, Iggie's own words (8 Dec 2026 20:37 SAST). */
export const MAKE = 'Make an offer';
/** D-354.3: an open offer. */
export const OPEN: StateKey[] = ['draft', 'sentBack', 'waiting', 'approved', 'sent'];
/** D-354.3: an ended offer (the newest is one of these, so a new one may be made). */
export const ENDED: StateKey[] = ['withdrawn', 'declined', 'expired'];
export const noBackendOnly = (): void => test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the fake API.');
export const isPhone = (): boolean => test.info().project.name === 'phone-390';

/**
 * AC-3.1: a Recruiter who is also the hiring manager of the Warehouse supervisor role (harness: hm-farai, Farai Chikwanha). She holds
 * the manager group as well as hr_staff and the Recruitment tick, as a real Recruiter who manages a role does.
 */
export const RECRUITER_HM: Who = {
  email: 'farai.chikwanha@sunbird-bakery.co.za', givenName: 'Farai', familyName: 'Chikwanha', groups: ['hr_staff', 'perm-recruitment', 'manager'],
  password: PASSWORD, company: 'A', lands: '/hr', full: 'Farai Chikwanha',
};
/** The Warehouse supervisor candidate at Offer with no offer in the offers fake (harness cand-w4, Dineo Kruger). */
export const W4 = 'cand-w4';

/** Adds the offers fake's candidates to the harness world (unless `withOffers` is false), tells the record fake about every offers person, signs in. */
export async function as(fx: Fx, who: Who = P.recruiter, withOffers = true): Promise<Record<StateKey | 'fresh' | 'interview', Cand> | null> {
  knowEveryone(fx.record!);
  fx.record!.assign(who);
  fx.offers!.assign(who);
  // The board tests leave the offers fake's candidates out: two of them share names with the harness's (Kagiso Molefe, Dineo Kruger).
  const world = withOffers ? offerWorld(fx.hire!, fx.record!) : null;
  await enter(fx.page, fx.signIn, fx.cognito, fx.modules, fx.hire, who);
  return world;
}
/** Signs in a person who may not reach Recruitment, without waiting for a page that needs it. */
export async function signInOnly(fx: Fx, who: Who): Promise<void> {
  knowEveryone(fx.record!);
  offerWorld(fx.hire!, fx.record!);
  await signInAs(fx.signIn, fx.cognito, fx.modules, fx.hire, who);
  if (who.lands) await expect(fx.page).toHaveURL(who.lands);
  await quiet(fx.page);
}

/** Opens a record and waits for its header. Does not wait for the offers read (a test that needs it waits itself). */
export async function openRecord(page: Page, id: string): Promise<void> {
  await page.goto(`/hire/candidates/${encodeURIComponent(id)}`);
  await expect(personHeader(page)).toBeVisible();
}

/** The person header's buttons and links, in order, with whether each is the primary look. */
export async function headerButtons(page: Page): Promise<Array<{ name: string; primary: boolean; tag: string; href: string | null }>> {
  return personHeader(page).locator('.pp-person-header-actions, pp-person-header-actions').first().evaluate((el) =>
    [...el.querySelectorAll('button, a[href]')].map((b) => ({
      name: (b.getAttribute('aria-label') ?? b.textContent ?? '').replace(/\s+/g, ' ').trim(),
      primary: b.classList.contains('pp-button--primary'),
      tag: b.tagName,
      href: b.getAttribute('href'),
    })));
}
/** "Make an offer" anywhere a person can press it in main: a button or a link. */
export const makeAnywhere = (page: Page): Locator => main(page).getByRole('button', { name: MAKE, exact: true }).or(main(page).getByRole('link', { name: MAKE, exact: true }));
export const makeButton = (page: Page): Locator => personHeader(page).getByRole('button', { name: MAKE, exact: true });

/** Every request that changes something, on any fake (hire lists and moves, record, offers). */
export function writes(fx: Fx): string[] {
  const all = [...fx.hire!.calls, ...fx.offers!.calls, ...(fx.record?.requests ?? [])];
  return all.filter((c) => c.method !== 'GET' && c.method !== 'OPTIONS').map((c) => `${c.method} ${c.path}`);
}
/** The offers calls (no preflights) as `METHOD path?query`. */
export const offerCalls = (offers: OffersFake): string[] =>
  offers.requests.map((c) => `${c.method} ${c.path}${Object.keys(c.query).length ? `?${new URLSearchParams(c.query as Record<string, string>).toString()}` : ''}`);
export const listPath = /\/v1\/offers$/;
export const onePath = (id: string): RegExp => new RegExp(`/v1/offers/${id}$`);
export const tabNames = async (page: Page): Promise<string[]> => (await main(page).getByRole('tab').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim());

/** The empty new-offer form, as today: Salary, Start date, Offer expires and Benefits, all empty; state card shows no state word of an offer. */
export async function emptyForm(page: Page, label: string): Promise<void> {
  await expect(stateCard(page), `${label}: the form's card`).toBeVisible();
  for (const f of [W.salary, W.start, W.expires, W.benefits]) {
    await expect(field(page, f), `${label}: ${f}`).toBeVisible();
    await expect(field(page, f), `${label}: ${f} is empty`).toHaveValue('');
  }
}
