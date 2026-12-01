# REC-09.8 · The time flags' tiles carry the facts they judged (NH-331, REC-UI-05.2 server part, amber)

Spec: `/mnt/project-files/onboarding-cards/specs/REC-UI-05.2.md` (R-1, AC-14.1 to AC-14.9). Child lock of REC-09 (`acceptance-lock/rec-09`).
Tests: `rec-09.spec.ts`, the one changed line in AC-4 (the tile's `why` now holds `facts`) and the new tests `AC-14.1` to `AC-14.9`.
Support: `support/rec-09.8/facts.ts` (the expected facts, worked out from the candidate row and the clock; the settings reader run).
Nothing in any other support folder is changed. Lock: `acceptance-lock/rec-09.8`. The screen part is a later lock, `rec-ui-05.2`, built on
this one. NH-316's `rec-09.6` is rebuilt on this lock and keeps the AC-4 line word for word.

Run (no backend, about 15 seconds): from `pepla-web`,
`E2E_BASE_URL=http://localhost:1 npx playwright test -c e2e/acceptance/playwright.config.ts rec-09 --project desktop-1280 -g "AC-4 |AC-14"`

## Pinned by the test writer where the spec is silent

- D-T-9.8.1 A test's time limits are set by a new active SLA_THRESHOLDS version, so the test knows the version that holds them. The shared
  world's A has Applied 24 and Interview 100 hours at version 1; B has 10 hours for each stage at version 1.
- D-T-9.8.2 "The same AWS calls as before this card" (AC-14.9) is the list of calls develop 8eec199 makes for AC-14.1's tiles request,
  counted by service, operation and table, pinned in the test.
- D-T-9.8.3 `enteredStageOn` is the South African day (UTC+2) of `stageEnteredAt`; `dueAt` is `stageEnteredAt` plus `limitHours`, as an ISO
  time in UTC with milliseconds (`toISOString`).
- D-T-9.8.4 A row stage stored under an old name (`APPLICATION_REVIEW`) is read through the stage list: `facts.stage` is the stage code.
  Where the time limits hold a number for the new and an old name of one stage, the largest is the limit (as the flag already judges).
- D-T-9.8.5 `settingsForRead`'s answer has exactly `settings`, `active` and `used`; `used` names a version for every type in `settings`.
  Its reads are the active reads `lockedVersions` makes, plus one GetItem of the locked version when the candidate is locked to an older
  one (readable or not).

## For the builder

- Only `lambda/getIntelligenceTiles/index.js` and `lambda/shared/recruitment-settings.mjs` should need to change. No Terraform, no IAM.
- The tiles request must make the same AWS calls as today (AC-14.9): work the facts out from the candidate row and the settings already
  read; take `limitVersion` from `settingsForRead`'s `used.SLA_THRESHOLDS`, not from `lockedVersions`.
- Event rows and flag rows do not change (AC-14.7).
- REC-09 AC-1 still holds: `getIntelligenceTiles/index.js` may name no rule id in code. Keep the two time rule ids (and the status each
  is about) in a shared file, for example `lambda/shared/intelligence-rules.mjs`.
