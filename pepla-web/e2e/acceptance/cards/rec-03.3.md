# REC-03.3

Card: REC-03.3 (NH-257) Stored time limits and alert rules use the six stages (follow-up of REC-03 NH-237, amber)

Test files: `rec-03.3.spec.ts` and `support/rec-03.3/` (`world.ts`, `aws-cli.cjs`, `dev-ids.json`).

Spec: `onboarding-cards/specs/REC-03.3.md` (spec check `REC-03.3-spec-check.md`, round 2 passed). Review page:
`onboarding-cards/specs/REC-03.3-tests-for-review.md`.

Locks: rec-03.3 (the first tests). No older locked test file changes.

## How the tests run

AC-1 to AC-6 and the AC-7 wiring check run once (`desktop-1280`) in the no-backend run. AC-1 and AC-5 (judge table) run the real shared
files in a fresh Node process (REC-03's `lambda-harness`). AC-2 and AC-3 run the real fold script against REC-03's fake AWS, used as it is,
with a stand-in `aws` command (`support/rec-03.3/aws-cli.cjs`) that answers `sts get-caller-identity` and logs every call. AC-3 and AC-4 use
REC-15's world (hourly job, candidate list, settings Lambda) and REC-04's callers. AC-5 (engine and tiles) uses REC-09's world. AC-6 reads
files as text. AC-7 runs on pepla-dev only (`@pepla-dev`). Nothing calls AWS or any AI.

## Decisions the tests make where the card is silent (for the BA to confirm)

- D-T-3.3.1 `foldStageLimits(data, mode)` takes the mode as its second argument, `'same-as-read'` or `'save'`, and gives a new object.
- D-T-3.3.2 In the fold, a stage value that is not a number counts for nothing (as the hourly job reads it); its old key is still removed.
- D-T-3.3.3 The script's write is one TransactWriteItems: the new version, the old version turned off and the audit row. The guard on the
  new version is judged by what it does (a second writer of N+1 is refused), not by its words.
- D-T-3.3.4 "No account answer" is any answer that is not a 12-digit account: the aws command failing, an empty line, or "None".
- D-T-3.3.5 A `CANDIDATE_STAGE` signal the stage file does not know (an old snapshot holding HM_REVIEW or ACCEPTED) matches no stage
  condition, as a missing signal does today.
- D-T-3.3.6 The save validates first, then folds: what today's validator refuses is still refused (400, no write); both save routes fold
  (PUT, including its first-version path, and POST).
- D-T-3.3.7 AC-7's dev data is all in the walk company C (`support/rec-03.3/dev-ids.json`): no other dev check reads C's time limits, and
  A's limits, tiles and Interview candidates are read by other dev checks. C's Admin login is tf-b (`E2E_TF_B`), its Recruiter login hr-c
  (`E2E_HR_C`).

## What the builder must know

- `scripts/ci/seed-dev.py` writes, every run, a new active `SLA_THRESHOLDS` version of C with the eight old names of the removed seed (C's
  other keys kept, no open-stage code key), and C's Interview candidate with a STRONG_YES and a STRONG_NO vote (written before the candidate
  row), locked to a rules version of C holding `RULE-PANEL-001` as `dev-ids.json` `rule`. It reads `support/rec-03.3/dev-ids.json`.
- The workflow step "Fold old stage names in company C's time limits" runs right after "Move the first company's candidates to the six
  stages": `--env dev --tenant <C> --apply`, then `--check`.
- The tiles give one aggregate tile (entityId null) when three or more candidates match a rule; the tests count per-candidate tiles only.
