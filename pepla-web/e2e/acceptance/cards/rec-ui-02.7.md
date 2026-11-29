# REC-UI-02.7

Card: REC-UI-02 Candidates, step 6: a waiting Not hired shows on the record (F-17). Jira NH-280 (epic NH-223, amber). Adds one read-only field, `not_hired_pending`, to `GET /v1/candidates/{id}` (the shape the list already answers under NH-291) and shows it in the record header. No IAM, no new route.

Test files: new `rec-ui-02-pending.spec.ts`, `support/rec-ui-02/pending.ts` and `support/rec-ui-02/pending-dev-ids.json`. It reuses `support/rec-ui/harness.ts` (REC-UI-01, child lock rec-ui-01.6), `support/rec-ui-02/record.ts` (rec-ui-02.3), `support/rec-15c/world.ts` and `support/rec-15/world.ts` unchanged.

Spec: `onboarding-cards/specs/REC-UI-02-later-steps.md` section 3 (rules 1 to 5, AC-P1 to AC-P8), its checks `REC-UI-02-later-steps-spec-check-r1.md` (F-4, F-5, S-1, S-2, S-4) and `-r2.md` (G-1, G-2), decision D-RUI-02.32.

Locks: acceptance-lock/rec-15c.3 (child lock, one commit on develop `c88abee`: `not_hired_pending` joins rec-15c's exact key lists for the Recruiter and the hiring manager, never the panel member; see `cards/rec-15c.md`), then acceptance-lock/rec-ui-02.7 (one squashed commit on top of it). Push and merge rec-15c.3 first. **No other locked line moves** (T-P1).

## How the tests run

The answer tests (AC-P1, AC-P2, the server half of AC-P7) run the real `lambda/getCandidate` and `lambda/getCandidates` in a fresh Node process against REC-14's fake AWS over REC-15 step C's world, once, at 1280. The screen tests run the app against the record fake at 1280 and 390. `pending.ts` puts `not_hired_pending` on every record answer of a test that uses it, built by the harness list's own mapping (`HireFake.candRow(c).not_hired_pending`), so the record and the board read the same waiting decision from `Cand.pending`. It adds the field only once `api/openapi.yaml` `CandidateRecord` lists it (rule 1), so the guard tests pass on develop.

AC-P8 runs on pepla-dev only (`@pepla-dev`), at both widths, each on its own seeded candidate (`pending-dev-ids.json`, keyed by Playwright project).

Expected on develop (checked 28 Nov): AC-P1 (two of its three tests; the third, "the same AWS calls and nothing written", is a guard and passes), AC-P2, AC-P3, AC-P4 and AC-P5 red; AC-P6 and AC-P7 green; AC-P8 skipped (dev only, with a company B half that fails when `E2E_B_HR_*` is not set).

## For the builder

1. `api/openapi.yaml`: `CandidateRecord.properties.not_hired_pending` is the same schema as `CandidateRow.not_hired_pending` (copy it; descriptions may differ). Do not add it to `required`. Regenerate `src/app/core/api/openapi.d.ts`.
2. `lambda/getCandidate/index.js`: build the field with the list's own function. Export `pendingOf` from `lambda/shared/candidate-list.mjs` (or move it to a shared file both import); one mapping, not two. Put it on the recruiter and the hiring manager answers, `null` when nothing waits; never on the panel member's early return. No new AWS call: the SAGA row the handler already reads holds it.
3. `candidate-record.page.ts`: while `not_hired_pending` is not null and the stage is Applied, Screening, Interview or Offer, the header lozenge is `pp-lozenge--warning` with the Lucide `clock` icon and the board's words: "An HR person must confirm before this is final." for kind `HR`; "{name} must confirm before this is final." for kind `HIRING_MANAGER` when `personId` is in `GET /v1/roles/options` `hiring_managers` (the list the page already reads). Unknown `personId` or a failed options read: the plain stage-time lozenge, no waiting words. Keep the lookup in the record page; do not touch `board.page.ts`.
4. While a decision waits (any kind, name known or not), hide the header's "Not hired" button and the Decide drawer's "Not hired" choice. Move stays.
5. Rule 5: the existing re-read after a 200 Not hired is enough; add no new read.
6. Add `seed_rec_ui_02_7` to `scripts/ci/seed-dev.py` and call it after `seed_rec_ui_02_9`: the role in `pending-dev-ids.json` (not a REC-04 role, so `reset-dev-rec04.py` leaves it alone) and one candidate per width on it, company A, in Interview, with `not_hired_pending` `{ by: recorder, reason_code, at, awaiting: { kind: HR }, note: seedNote }`, written whole every run; every other row under the candidate is deleted first. The test writer's version is in `onboarding-cards/rec-ui-02-later/step6-7/THROWAWAY-NOT-FOR-MERGE.patch`.

## Decisions where the spec is silent (test writer, 28 Nov; the builder follows these)

- T-P1: the spec lists AC-R5 of `rec-ui-02-record.spec.ts` as a line that moves. It is left as it is and the waiting case lives in the new file (AC-P3, AC-P4, AC-P6), so no locked line moves here and step 6 does not overlap step 7, which moves AC-R8 of the same file. The record fake of `record.ts` sends no `not_hired_pending`, so its tests keep passing.
- T-P2: rule 4 hides "Not hired" while a decision waits. The Decide drawer's "Not hired" choice is the same action (a second Not hired would be refused), so it is hidden too. Any button, link, menu item or choice named "Not hired" on the page fails.
- T-P3: "Not hired" stays hidden when the waiting decision's `personId` is unknown or the options read failed: the decision still waits even when no name can be shown.
- T-P4: a decision waiting for HR shows the HR line even when the options read failed (the HR line needs no name).
- T-P5: a Hired or Not hired record whose row still carries a waiting decision shows "Hired" or "Not hired" as today (rule 3: open stages only).
- T-P6: AC-P5 counts record reads: exactly one more after the 200 (rule 5, no new re-read), and a reload shows the same.
- T-P7: AC-P8 does not have the HR login record the waiting decision. That needs company A's second confirmation switched on for a level, and dev tests do not change company settings; D-RUI-01.6e (the pattern the spec names) seeds the decision instead. One candidate per width, because the dev step runs every test at both widths and seeds once. The test lets its own decision go from the board's More actions, Cancel (REC-UI-01.4), and sees the stage time back.
- T-P8: AC-P2 runs over the spec's three cases and nine odd stored shapes that REC-UI-01.6 rule 1 reads as kind HR (no `awaiting`, an empty map, an unknown or lower-case kind, a hiring manager kind without a usable `personId`, extra keys stored next to it). The list's mapping is the judge for each; the record must give the same.
