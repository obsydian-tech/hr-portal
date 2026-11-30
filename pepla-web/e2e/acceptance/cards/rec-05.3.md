# REC-05.3

Card: REC-05.3 · Approvers see that an offer is waiting for them (Jira NH-327, amber). Child lock of REC-05 and REC-UI-04.

Spec: `onboarding-cards/specs/NH-327.md` (rules 1 to 7, AC-1 to AC-12), checked in `NH-327-spec-check-r1.md` and `-r2.md`;
decisions D-327.1 to D-327.6 in `onboarding-cards/DECISIONS.md`.

Lock: `acceptance-lock/rec-05.3`. Build branch: `feat/rec-05.3-approver-waiting`.

## Files

- `rec-05.3.spec.ts` (new): AC-1 to AC-3, the Lambda lines, on the existing `support/rec-05` harness (read, not changed).
- `rec-ui-04.3.spec.ts` (new): AC-4 to AC-12, the screen lines and the pepla-dev line. It answers `GET /v1/offers` itself (rows of
  the locked offers fake plus `drafted_by_me`, 100 a page with `nextToken`) through a route registered after the locked fixture; every
  other offers route still goes to `support/rec-ui-04/offers-fake.ts`, which does not change.
- `rec-05.spec.ts` (locked): one line, AC-12's allowed extra keys gain `drafted_by_me` (about line 938). Nothing else moves.
- `rec-ui-04.2.spec.ts` (locked): one line, AC-14.1 (pepla-dev) clicks the Offers entry by its label instead of the whole item's
  text. With the number on the entry the item's text is "Offers1", so `filter({ hasText: /^Offers$/ })` finds nothing and the dev
  test would stop at the click (shown on the throwaway build). Spec Rule 3: a line the number breaks moves in this lock.

## What runs where

- AC-1 to AC-3: no-backend run, once, at 1280 (no screen width).
- AC-4 to AC-11: no-backend run at 1280 and 390 (AC-10 at 390 only).
- AC-12: pepla-dev only (`@pepla-dev`), once, at 1280, in the main acceptance run (the walk company's login `tf-b` has Recruitment
  on, so it needs no walk step). Judged after merge.

Expected on develop 9e1e243 before the build: AC-1, AC-2 (its `drafted_by_me` lines), AC-3 (the boolean line), AC-4, AC-5, AC-6's
"nothing waits" and "failed read" lines (no read is made today), AC-7's approver line, AC-8, AC-9, AC-10, AC-11 fail. AC-6's
no-tick, module-off, modules-failing and company-B lines, and AC-7's Recruiter line, pass today on purpose (they guard planted faults).

## Choices the test writer made where the spec is silent

- D-T-5.3.1 `drafted_by_me` is the JSON boolean true or false on every row.
- D-T-5.3.2 The other row keys are exactly REC-05 AC-12's.
- D-T-5.3.3 A waiting read is `GET /v1/offers` with `state=WAITING_APPROVAL` and no `nextToken`; the Offers list's own load has no `state`.
- D-T-5.3.4 The number is the design system's badge in the Offers entry: text the bare number, spoken name "{n} waiting"; no number is no badge.
- D-T-5.3.5 Moving between pages is in-app (sidebar and row clicks); a full page load starts the app again.
- D-T-5.3.6 After a failed waiting read the next read comes only at the next of rule 3's moments (no retry by itself).
