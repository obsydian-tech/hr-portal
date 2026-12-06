import { OLD_ROUTE } from '../rec-05.1/grants';

/**
 * Child lock int-04.2 (NH-350, spec onboarding-cards/specs/NH-350.md, decisions D-350.1 to D-350.5): what NH-350 changes that older
 * locked tests pinned. Test support only, no application code.
 *
 * 1. POST /v1/candidates/{id}/scoring-links with a panelMemberId in the body (generateScoringLink's old panel-member path) answers
 *    410 { error: 'OLD_ROUTE' } once the role, company, module and candidate (SAGA) checks pass, and makes no link (D-350.1). The
 *    REC-07 path of the same route (no panelMemberId) is unchanged. rec-01 (routes.ts, Control, AC-2), mod-01 AC-2 and ten-03 Control
 *    expected 2xx from the panel-member body for the company's own Recruiter; int-03 ran that path as six cases (G1 to G6).
 * 2. GET /v1/panel-members?candidateId= no longer carries scoringLinkToken on any member (D-350.3). ten-04.2 AC-4 expected A's own
 *    pool person with a link to carry it.
 * 3. An old-format link (SCORING_LINK#<raw token>) on an interview booked or rescheduled the new way gets the one expired answer
 *    (D-350.2). No older locked test votes such a link on a new-way interview (int-04.2's tests-for-review file lists the grep).
 */

/** The old route the panel-member body retires (the route name the rec-01, mod-01 and ten-03 route lists use). */
export const OLD_LINK_MINT = 'POST /v1/candidates/{id}/scoring-links';
/** The answer it gives now: REC-05's existing code, no new words. */
export { OLD_ROUTE };
/** True for a request to the old panel-member path: the scoring-links route with a panelMemberId in its body. */
export const isOldLinkMint = (routeName: string, body: unknown): boolean =>
  routeName === OLD_LINK_MINT && typeof body === 'object' && body !== null && 'panelMemberId' in body;

// ---------------------------------------------------------------- int-03 (support/int-03/cases.ts and int-03.spec.ts AC-3)

/** int-03 runs whose failure point no longer exists (each planted a failure on a Query or PutItem the old path no longer makes). */
export const INT03_RETIRED = ['G3', 'G4', 'G6'];
/** int-03 runs on the old path that now answer 410 OLD_ROUTE: no row written, no event, nothing thrown. */
export const INT03_OLD_ROUTE = ['G1', 'G2', 'F1'];
/** develop 7048cb9's recorded values for int-03 AC-3, with the runs above moved to what NH-350 gives. */
export function int042Expected(id: string, expected: unknown): unknown {
  if (!INT03_OLD_ROUTE.includes(id)) return expected;
  return { status: 410, body: { ...OLD_ROUTE }, threw: null, rows: [], events: [] };
}
/** The recorded run ids int-03 AC-3 still expects to find among its runs. */
export const int042Recorded = (ids: string[]): string[] => ids.filter((id) => !INT03_RETIRED.includes(id));
