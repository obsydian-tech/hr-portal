# REC-UI-02.14 · NH-333: AC-N11 and AC-R15 company B in the dev company walk

Child lock on REC-UI-02 (3 Dec 2026). Lock: `acceptance-lock/rec-ui-02.14`, one squashed test commit on develop fee10cc. Jira NH-333
(amber, small), leftover L-4 of NH-312. Tests only: the builder changes `.github/workflows/app-e2e-dev.yml`, which is not a locked
file (the lock check judges `pepla-web/e2e/acceptance/` and its own workflow only).

## What is wrong today

On dev the company walk step runs the company B halves of AC-H9, AC-RO11, AC-O11 and AC-P8 with the walk company's login (hr-c,
Recruitment on), so they see "This candidate could not be found.". The company B halves of AC-N11 (Notes) and AC-R15 (record) are
not in the walk's `--grep`. They only run in the main run, where company B has Recruitment off, so on dev they have only ever seen
the "sent to /hr" branch. Both tests accept either branch, so even once they run in the walk, a pass would not by itself show
which branch the page took: only the log line would.

## What the builder does (in `.github/workflows/app-e2e-dev.yml`, nothing else)

1. Company walk (TEN-04) step: add `AC-N11 @pepla-dev Company B` and `AC-R15 @pepla-dev Company B` to its `--grep`.
2. Same step: set `E2E_B_RECRUITMENT: "on"` (quoted) in its `env`.
3. Main run step ("Run new app acceptance tests"): no change. It keeps running both halves as company B (Recruitment off), and must
   not say `E2E_B_RECRUITMENT` "on".

## What the tests check

- **AC-N11 company walk** (`rec-ui-02-notes.spec.ts`) and **AC-R15 company walk** (`rec-ui-02-record.spec.ts`), no-backend run,
  once (desktop project): read the workflow file. The walk step's own `--grep` pattern must match the company B test's full title
  line at both widths, the main run's `--grep-invert` must not, the walk step must set `E2E_B_RECRUITMENT` to `"on"` and keep
  `E2E_B_HR_EMAIL` / `E2E_B_HR_PASSWORD` pointed at `E2E_HR_C_*`, and the main run step must not set it to "on". Red on develop
  fee10cc (grep and setting missing).
- **AC-N11 and AC-R15 company B on dev**: after `companyBLands`, a new local `expectBranch` reads `E2E_B_RECRUITMENT`. Not set:
  either branch, as before (the main run). `"on"`: the page must show "This candidate could not be found.". `"off"`: it must send
  B to `/hr`. Any other value fails. So in the walk a "sent to /hr" fails the test instead of passing quietly.
- The company B test titles do not change by one character: each is now a constant (`N11_B_TITLE`, `R15_B_TITLE`) so the walk check
  reads the same words the test runs under. The main run's `--grep-invert` and the walk's `--grep` match titles, so a changed word
  would move a test between steps.

## What does not change

`companyBLands`, the missing-login skips (a skip is not a pass), the company A halves, every other test in both files.

## Done on dev

A dev run's company walk lists AC-N11 and AC-R15 company B as passed at desktop and phone, each logging
`Recruitment on: "This candidate could not be found."`; the main run still logs `Recruitment off: sent to /hr` for both.
