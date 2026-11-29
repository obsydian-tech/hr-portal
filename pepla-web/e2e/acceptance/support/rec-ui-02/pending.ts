import type { Locator, Page } from '@playwright/test';
import { ON_DEV } from '../fixtures';
import { contract, drawsIcon, type Cand, type HireFake } from '../rec-ui/harness';
import type { RecordFake } from './record';
import { expect, test as base } from './record';

/**
 * REC-UI-02 step 6 · A waiting Not hired shows on the record (Jira NH-280 F-17, epic NH-223, amber). Lock acceptance-lock/rec-ui-02.7,
 * built on the child lock acceptance-lock/rec-15c.3. Spec: onboarding-cards/specs/REC-UI-02-later-steps.md section 3 (rules 1 to 5,
 * AC-P1 to AC-P8), its checks -spec-check-r1.md (F-4, F-5, S-1, S-2, S-4) and -r2.md (G-1, G-2); decision D-RUI-02.32.
 *
 * The record fake (record.ts, rec-ui-02.3) sends no `not_hired_pending`. This file adds it the way hired.ts adds `employee_id` and
 * reopen.ts adds `stage_before_not_hired`: a wrapper on `recordOf`. Every record answer of a test that uses this file gets the field,
 * built by the harness list's own mapping (`HireFake.candRow(c).not_hired_pending`, child lock rec-ui-01.6), so the record and the
 * board read the same waiting decision from the same place (`Cand.pending`), and a Not hired recorded on the record or the board shows
 * in both. record.ts does not move. The field is added only once api/openapi.yaml `CandidateRecord` lists it (rule 1): before that the
 * answer is checked against a file that does not have it, and the guard tests must still pass on develop.
 * Nothing here calls Bedrock or any paid AI.
 */

// ---------------------------------------------------------------- the words (Iggie's board lines, DECISIONS 24 Nov 2026 10:43 SAST)
export const PW = {
  /** U-3: the HR kind. */
  hr: 'An HR person must confirm before this is final.',
} as const;
/** U-3: the hiring manager kind, with the name from `GET /v1/roles/options` `hiring_managers`. */
export const must = (name: string) => `${name} must confirm before this is final.`;
/** Any waiting line, whatever the name. */
export const ANY_MUST = /must confirm before this is final/;

// ---------------------------------------------------------------- the record answer carries the waiting decision
/** True once api/openapi.yaml CandidateRecord has the field (the build adds it, rule 1). */
export const recordHasField = (): boolean => 'not_hired_pending' in ((contract().doc.components?.schemas?.['CandidateRecord']?.properties ?? {}) as Record<string, unknown>);

/** Puts `not_hired_pending` on every record answer, from the harness world, with the list's own mapping. */
export function pendingRecords(record: RecordFake, hire: HireFake): void {
  const inner = record.recordOf.bind(record);
  record.recordOf = (c: Cand) => {
    const out = inner(c);
    if (recordHasField()) out['not_hired_pending'] = hire.candRow(c).not_hired_pending;
    return out;
  };
}

/** A waiting decision on a candidate of the harness world, as the fake Not hired route stores it. */
export function waitOn(c: Cand, awaiting: { kind: 'HR' } | { kind: 'HIRING_MANAGER'; personId: string }): void {
  c.pending = { by: 'naledi.zungu@sunbird-bakery.co.za', reason: 'NOT_RIGHT_SKILLS', awaiting };
}

// ---------------------------------------------------------------- the fixture
type Fx = { pendingOn: boolean | null };
export const test = base.extend<Fx>({
  pendingOn: [
    async ({ record, hire }, use) => {
      if (ON_DEV) return use(null);
      pendingRecords(record!, hire!);
      await use(true);
    },
    { auto: true },
  ],
});
export { expect };

// ---------------------------------------------------------------- page helpers
const mainOf = (page: Page): Locator => page.locator('main');
/** The header's lozenge (the first one in the person header). */
export const headerLozenge = (page: Page): Locator => mainOf(page).locator('.pp-person-header .pp-lozenge').first();
/** True when the header's lozenge draws the Lucide clock (the same nodes the board's card uses). */
export const drawsClock = (page: Page): Promise<boolean> => drawsIcon(headerLozenge(page), 'clock');
/** "Not hired" anywhere on the page or in an open drawer: a button, a link, a menu item or a choice. */
export const anyNotHired = (page: Page): Locator =>
  page.getByRole('button', { name: 'Not hired', exact: true }).or(page.getByRole('link', { name: 'Not hired', exact: true }))
    .or(page.getByRole('menuitem', { name: 'Not hired', exact: true })).or(page.getByRole('radio', { name: 'Not hired', exact: true }));

/**
 * At a phone width: each element (found by a CSS selector in the page, the first visible match) has a size, is inside the screen sideways,
 * not under the top bar, not clipped and not covered; and the page does not scroll sideways. One line per problem.
 */
export async function onScreenProblems(page: Page, parts: Array<[string, string]>): Promise<string[]> {
  return page.evaluate(async (list) => {
    const out: string[] = [];
    const width = document.documentElement.clientWidth;
    const bar = document.querySelector('pp-top-navigation')?.getBoundingClientRect();
    for (const [label, css] of list) {
      const el = [...document.querySelectorAll(css)].find((e) => (e as HTMLElement).getClientRects().length > 0) as HTMLElement | undefined;
      if (!el) { out.push(`${label} missing (${css})`); continue; }
      el.scrollIntoView({ block: 'center', inline: 'nearest' });
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) out.push(`${label} has no size`);
      if (r.left < -1 || r.right > width + 1) out.push(`${label} is cut off sideways (${Math.round(r.left)} to ${Math.round(r.right)})`);
      if (bar && !el.closest('[role="dialog"]') && r.top < bar.bottom - 1 && r.bottom > 0) out.push(`${label} is under the top bar`);
      if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX !== 'visible') out.push(`${label} is clipped`);
      const x = Math.min(Math.max(r.left + r.width / 2, 1), width - 1), y = Math.min(Math.max(r.top + r.height / 2, 1), innerHeight - 1);
      const hit = document.elementFromPoint(x, y);
      if (hit && !el.contains(hit) && !hit.contains(el)) out.push(`${label} is covered by ${hit.tagName.toLowerCase()}.${String((hit as HTMLElement).className).slice(0, 40)}`);
    }
    window.scrollTo(0, 0);
    if (document.documentElement.scrollWidth > width + 1) out.push(`the page scrolls sideways (${document.documentElement.scrollWidth} wide)`);
    return out;
  }, parts);
}
