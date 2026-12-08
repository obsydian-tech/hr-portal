# NH-290-help

Card: NH-290 step B · Help pictures: Cancel an interview (Jira NH-290, INT-UI-03 leftovers, item 1; epic NH-223).
Step B is green on its own: help pictures only, no app change, no backend, no AWS. Lane: short (coordinator, 8 Dec).

Spec: `/mnt/project-files/onboarding-cards/specs/NH-290.md`, "Step B" (8 Dec 2026, spec check passed in 2 rounds),
decisions D-290.12 (the story) and D-290.13 (pictures only, no video). Step A (PR 721, 89bef9f) is merged; NH-348 is merged.

Test files (all new): `nh-290-help.spec.ts`, `support/nh-290-help.ts` and this file, plus the timing line for
`nh-290-help.spec.ts` in `scripts/ci/acceptance-spec-seconds.json`. They reuse, unchanged, `support/nh-288-help.ts` (the schedule
card's data `CARD`, `watcher`, `FORBIDDEN`, `COGNITO`, `apiOf`, the API addresses), `support/journey-harness.ts`, `support/help-02.ts`,
`support/int-ui-04.3.ts`, `support/int-ui/close.ts` (`CW`, `REASONS`, `titleOf`, `menuName`: the approved words), `support/int-ui/interviews.ts`,
`support/rec-ui/harness.ts` (`contract`) and `support/rec-ui-02/record.ts` (`titleOf`). This lock changes no locked file.

## Lock

`acceptance-lock/nh-290-help`, one commit on develop. The builder merges it on `help/nh-290-cancel-an-interview`.

## What the builder makes

- `e2e/journeys/cancel-an-interview.e2e.ts`, test "Cancel an interview": Pieter van Wyk signs in (the locked Cognito fake), opens
  Zanele Khumalo's record by its address, chooses the Interviews tab, where the interview the schedule pictures booked is chosen.
  Desktop: "Click More actions for the behavioral interview" (the menu opens), picture `cancel-an-interview/01-close-actions`, then
  "Click Cancel interview" (the menu item). Phone: scroll the plain "Cancel interview" button into the window, picture 01, "Tap
  Cancel interview". Then the reason "Candidate asked", picture `02-dialog-filled`, the dialog's main button "Cancel interview",
  picture `03-interview-cancelled`. `help.noVideo()`.
- `e2e/fixtures/help-company.ts`, add-only: `HELP_CANCEL_FORM`, `HELP_CANCEL_ACTION`, `HELP_ZANELE_INTERVIEWS_CANCELLED`, exactly as
  `CARD` in `support/nh-290-help.ts`. The schedule exports stay as they are and are not copied (the place, the ids and the booked
  interview each stay written once; the cancelled interview is the booked one with six keys changed).
- `e2e/support/help.ts`, add-only: one helper that chooses an item of an open menu by its exact name (role `menuitem`). Caption "Click
  <name>" / "Tap <name>", the same form as `tap`.
- The journey answers `PATCH /v1/candidates/{id}/interviews/{interviewId}` only for exactly `HELP_CANCEL_ACTION.body` (anything else is
  a refusal), then answers the interviews read with `HELP_ZANELE_INTERVIEWS_CANCELLED`. It needs no people read and no settings read.

## How the tests run

As `nh-288-help`: once, in `desktop-1280`, through `support/journey-harness.ts`; each test checks the journey's own desktop (1440x900)
and phone (390x844) runs. Nothing runs on pepla-dev. Needs ImageMagick `compare` and python3 (the retake script).

- **Normal run** (AC-B1 and the base of the probes), **help run** twice (AC-B2 to AC-B5) through the recorder with `watcher([name, "No
  interviews yet.", reason])`: requests, answers, facts at each picture, and the second script's state (which buttons are off, which menu
  is open, the radio buttons).
- **Escape probes** (AC-B4): the same nine as `nh-288-help`, plus a tenth: the recorder script repeats the page's own interview PATCH
  with the page's own sign-in and another reason (`PANEL_NOT_AVAILABLE`). The journey must fail on both widths for each.

Expected on develop (before the build): all six red except AC-B6's lines that are true on develop; it fails on "the journey exists".

## Decisions where the spec is silent (test writer, 8 Dec 2026; the builder follows these)

- **T-C1 Pictures are judged at the moment of the picture**, as T-H1 of `nh-288-help`: each picture follows a caption step.
- **T-C2 The fixture holds the card's data exactly** (`CARD`). The answer is the server's: `{ interview_id, status, sequence }` with the
  sequence raised by one. After the cancel the interview read carries `closed_reason`, `closed_by_name` (Pieter's name), `closed_at` (the
  page clock, 2 Mar 2026 09:00 SAST) and every `can` false. The reason word is checked against the dialog's own table (`REASONS`).
- **T-C3 Picture 01.** Desktop: the More actions menu is open (the opener says `aria-expanded` true), it holds only "Cancel interview"
  (this interview can be rescheduled and cancelled, nothing else), and the menu and item are inside the picture. Phone: "Cancel interview"
  is a plain button, inside the picture and under "Reschedule"; the phone scrolls down to it, so her name is above the picture there (the
  desktop picture shows it). The interview is chosen and not yet cancelled.
- **T-C4 Picture 02.** The dialog's heading, all four reasons (in the dialog's order) and both buttons are inside the picture at both
  widths; only "Candidate asked" is chosen; the main button "Cancel interview" is on; no "Describe the reason" field. The interview has
  no guest and Iggie's answer of 6 Dec (INT-UI-03 Q-1) is that the dialog says nothing about emails yet, so the dialog holds no guest
  sentence and no word "email". This is true of the app today; a later card that adds the email sentence changes this picture and its lock.
- **T-C5 Picture 03.** The dialog has closed; the interview is still the chosen one; its row and its card show "Cancelled"; "Candidate
  asked" shows inside the picture; no "Cancel interview", "Reschedule" or More actions button is left on it.
- **T-C6 AC-B4 judges the requests made**, as T-H4: only the three APIs and the Cognito fake's sign-in; every API request carries a Bearer
  token; no AI, summary or chat route; no other candidate; no people read with `candidateId`; exactly one write, `PATCH` to the booked
  interview with exactly `{ action: 'cancel', reason: 'CANDIDATE_ASKED' }`; the reads of step 0 are the record and the interviews (the
  page reads no settings or people when the tab only shows an interview and a menu). The page's `Idempotency-Key` header is not judged
  here: the recorder does not see headers; the journey's own answer for the PATCH is what must refuse a request with another body (the
  tenth probe).
- **T-C7 Contract.** The PATCH body is checked against the request body that NH-290 step A put in `api/openapi.yaml`; the 200 answer and the
  interviews read against their schemas, ignoring "required property" misses (standing line 14).
- **T-C8 "Nothing typed"** as T-H7, plus the reason words and codes, and the closed-by name; the journey reads `HELP_ZANELE_INTERVIEWS`
  (the read before the cancel) and `HELP_SCHEDULE_FORM` only for the lower-case type word in the menu's and the dialog's names.
- **T-C9 AC-B6's PR rules** (no other journey, no app file, `help.ts` and the fixture add-only) apply only to the pull request that adds
  this journey, as in `nh-288-help`; once it is in develop a later card may change any of them. `HELP-05`'s older journey pins stay with HELP-05.

## Locked suites run on the throwaway build

`help-01` to `help-05`, `int-ui-04.3`, `nh-288-help`, `int-ui-03`, `nh-290`.

## What these tests must catch (the bar, from the spec)

| Line | Fault | Caught by |
|---|---|---|
| C-1 | A picture of the loading, failed or menu-closed state | AC-B3 (busy, failed line, menu open on desktop, dialog open at 02) |
| C-2 | A missing or extra picture, or a video | AC-B2 (files, nothing elsewhere, retake lists six and no video), AC-B5 (`help.noVideo`) |
| C-3 | A picture under `help/media` in the PR | AC-B2 (`prChanges`) |
| C-4 | An outside or AI request let through; any PATCH other than the one body | AC-B4 (watcher, answers, ten probes) |
| C-5 | Sample data typed in the journey, or a caption of its own | AC-B5 |
| C-6 | A changed app file, older export or other journey | AC-B6, AC-B5 |
| C-7 | Phone layout off: a button or the reason group under the top bar, cut off, or the page scrolling sideways | AC-B3 |
| C-8 | Not the card's story: another reason, interview or candidate, an email line, the main button off, a second interview | AC-B3, AC-B4, AC-B5 |
