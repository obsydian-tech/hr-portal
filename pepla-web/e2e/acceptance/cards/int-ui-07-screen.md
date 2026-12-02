# INT-UI-07 step B

Card: INT-UI-07 · Summarise the interview notes with Batsi, step B (screen). Jira NH-276 (red). Under "Panel scores" of a chosen Done
interview whose votes hold a note, a Recruiter of a company with Ask Batsi on presses "Summarise the notes with Batsi" and sees "Batsi's
summary of the notes" as plain text, the guard's label for a test login or the AI switch off, or one failure line. Spec:
`/mnt/project-files/onboarding-cards/specs/INT-UI-07.md` (rules 8 to 15, "Words", "States", AC-12 to AC-21).

Test files: new `int-ui-07-screen.spec.ts` and `support/int-ui/notes-summary.ts` (the words, the summary fake, a scores fake with chosen
comments, the page helpers). It reuses `support/int-ui/summary.ts`, `interviews.ts`, `schedule.ts`, `close.ts`, `decide.ts`,
`dev-ids-05.json` and the REC-UI harness unchanged.

## Locks

- `acceptance-lock/int-ui-07-screen`, one commit on `acceptance-lock/int-ui-07` (step A). The builder of step B merges it after step A
  is merged.

## How the tests run

Every test runs at 1280 and 390 wide unless it says why not. Two routes are added on the browser context after every older fake:

- `NotesFake` answers `POST <agent API>/agent/v1/talentflow/interviews/{id}/notes-summary` as told per test (200 DONE, AI_SKIPPED,
  AI_OFF, any refusal, a network failure, or a hold). It keeps every request and checks each answer against `api/openapi.yaml` (step A
  adds the path). The suite's `blockAi` route aborts any other `/agent/v1/` request.
- `CommentsFake` answers the scores read for a candidate whose comments the test set, for company A's Recruiter only. INT-UI-05's
  `ScoresFake` gives every vote a comment, so it cannot show "no note"; every other scores read falls back to it unchanged.

AC-21 runs on pepla-dev only, in the dev workflow's company walk step: its titles hold "company B walk on pepla-dev", which the main run
leaves out and the walk step takes in. That step runs after "Switch Ask Batsi on for the walk companies", and its `E2E_HR_B` login is the
walk company's (Recruitment and Ask Batsi on). The test lets only the summary request through `blockAi`; the test login is a robot, so
the real server answers "AI skipped" and no model is called.

### The dev seed the builder writes

No new seed. In `seed_int_ui05` (`scripts/ci/seed-dev.py`), vote 1 of the Done interview gains `comment` "Seed note for the summary
check." INT-UI-05 AC-10 does not read comments. The throwaway build's version is in the kit (`THROWAWAY-B-NOT-FOR-MERGE.patch`).

## Decisions where the spec is silent (test writer, 30 Nov; the builder follows these)

- **D-T-7.S1** The button is a `button[ppButton]` named exactly W-16, default appearance, with an icon, inside the chosen interview's card,
  after the "Panel scores" group and before the Decide link in page order; at 1280 it is not below Decide.
- **D-T-7.S2** The answer is the `pp-section-message` tone `agent` inside the chosen card: a region named by its `h3` heading W-18; its
  body (`.pp-section-message__body`) reads exactly the `summary` text.
- **D-T-7.S3** The failure is `pp-section-message` tone `danger` (role `alert`) inside the chosen card whose whole text is the W-18
  failure line.
- **D-T-7.S4** "A note" is a vote `comment` that is a string, non-empty after trimming, in the chosen interview's scores entry.
- **D-T-7.S5** "A re-read" in AC-13 and AC-17 is the interviews read after Mark as done (INT-UI-03). Switching tab and back does not read
  the interviews again on develop, so it is tested on its own: it must still remove the answer (rule 13).
- **D-T-7.S6** The 60 s wait of AC-13 is a real 61 s wait at 1280 only (the harness fixes the date, not the timers; a timer does not
  depend on the width).
- **D-T-7.S7** "Not kept in the browser": no part of the answer in `localStorage` or `sessionStorage` after an answer and after a reload.
- **D-T-7.S8** A 2000-character answer taller than the screen is checked from its top, scrolled to just under the top bar.
- **D-T-7.S9** AC-21 fails, with a message saying so, when the modules answer for company A's test login has no `ask_batsi`. It reads
  that answer in the browser; it never turns the switch on.

## Older suites

Run on the throwaway build of both steps: see the review file (`INT-UI-07-tests-for-review.md`, "Older suites").
