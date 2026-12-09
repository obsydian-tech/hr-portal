# NH-295-help

Card: NH-295 step B · Help pictures: Read the panel scores (Jira NH-295, INT-UI-05 leftovers, item 1; epic NH-223).
Step B is green on its own: help pictures only, no app change, no backend, no AWS. Lane: short (spec, 9 Dec).

Spec: `/mnt/project-files/onboarding-cards/specs/NH-295.md`, "Step B" (9 Dec 2026, spec check passed in 2 rounds),
decisions D-295.7 (the story), D-295.8 (the numbers) and D-295.10 (one picture per width, no video). NH-354 is merged (927f565), so
the record page's "Make an offer" work is already in the picture's page.

Test files (all new): `nh-295-help.spec.ts`, `support/nh-295-help.ts` and this file, plus the timing line for
`nh-295-help.spec.ts` in `scripts/ci/acceptance-spec-seconds.json`. They reuse, unchanged, `support/nh-288-help.ts` (the schedule
card's data `CARD`, `watcher`, `FORBIDDEN`, `COGNITO`, `apiOf`, the API addresses), `support/nh-290-help.ts` (`CARD`, to check the cancel
exports stay), `support/journey-harness.ts`, `support/help-02.ts`, `support/int-ui-04.3.ts`, `support/int-ui/summary.ts` (`SW`: the
approved block words), `support/int-ui/interviews.ts`, `support/rec-ui/harness.ts` (`contract`), `support/rec-ui-02/record.ts`
(`titleOf`) and `lambda/shared/scoring.mjs` (read only). This lock changes no locked file.

## Lock

`acceptance-lock/nh-295-help`, one commit on develop. The builder merges it on `help/nh-295-read-the-panel-scores`.

## What the builder makes

- `e2e/journeys/read-the-panel-scores.e2e.ts`, test "Read the panel scores": `help.noVideo()`, then the page clock set to
  `HELP_SCORES_TODAY` (after help mode's own `HELP_TODAY`). Pieter van Wyk signs in (the locked Cognito fake), opens Zanele Khumalo's
  record by its address, chooses the Interviews tab ("Click Interviews" / "Tap Interviews"), where the one interview, the Done Behavioral
  of 3 Mar 2026 10:00, is chosen and its card shows "Panel scores". Phone: "Scroll to Panel scores" so the block is in the window. Picture
  `read-the-panel-scores/01-panel-scores`.
- `e2e/fixtures/help-company.ts`, add-only: `HELP_SCORES_TODAY`, `HELP_ZANELE_INTERVIEWS_DONE`, `HELP_ZANELE_SCORES`, exactly as `CARD`
  in `support/nh-295-help.ts`. The schedule exports stay as they are and are not copied (the ids, the place and the criteria each stay
  written once; the Done interview is the booked one with status, can, panel and votes changed).
- No change to `e2e/support/help.ts` is needed (`tab`, `scrollTo` and `shot` exist).
- The journey answers only reads (GET): the record, the interviews read (`HELP_ZANELE_INTERVIEWS_DONE`), the scores read for Zanele only
  (`HELP_ZANELE_SCORES`), and the reads the HR frame and the Recruiter's home make (as the cancel journey). Any write, and the browser's
  ask before a write (an OPTIONS asking for another method), fails the journey.

## How the tests run

As `nh-290-help`: once, in `desktop-1280`, through `support/journey-harness.ts`; each test checks the journey's own desktop (1440x900)
and phone (390x844) runs. Nothing runs on pepla-dev. Needs ImageMagick `compare` and python3 (the retake script).

- **Normal run** (AC-B1 and the base of the probes), **help run** twice (AC-B2 to AC-B5) through the recorder with `watcher([name,
  "Done"])`: requests, answers, facts at the picture, and the second script's state (the page clock, the "Panel scores" group, its
  heading, overall, "out of 5", decisions line and rows, each with its place, and the text of the card it sits in).
- **Escape probes** (AC-B4): nine without a sign-in (as `nh-290-help`, with "another candidate" made a scores read), and six with the
  page's own sign-in (`signedProbe`): another candidate's scores, a people read with `candidateId`, an AI route, a POST, a PATCH and a PUT.
  The journey must fail on both widths for each.

Expected on develop (before the build): all six red; AC-B6 fails on "the journey exists".

## Decisions where the spec is silent (test writer, 9 Dec 2026; the builder follows these)

- **T-S1 The picture is judged at the moment of the picture**, as T-H1 of `nh-288-help`: it follows a caption step.
- **T-S2 The fixture holds the card's data exactly** (`CARD`). The two votes (`VOTES`): Ayesha Patel (the panel person the schedule
  chose) Yes 4, 3, 4, 3 at 11:30 on 3 Mar; the guest Strong yes 5, 4, 5, 4 at 12:15. No comments. The guest's voter id is made up in the
  server's form (`GUEST#` and 16 characters) and never shown. AC-B5 works the scores answer out with `lambda/shared/scoring.mjs`
  (`interviewNumbers`, `oneDecimal`, `finalScore`) exactly as `sheet()` does: means 4.5, 3.5, 4.5, 3.5, overall 4.0, 2 votes, 0 pending,
  not split, consensus 0.5.
- **T-S3 The interviews read is the server's for a Recruiter** (`lambda/scheduleInterview/index.js`, `interview-view.mjs`): the interview
  is `COMPLETED` by itself when the last vote came in (`interview-scoring.mjs` R-19), so `closed_reason`, `closed_by_name` and `closed_at`
  stay null and the sequence stays 1; every `can` is false; the panel person's line and the guest's line say `GIVEN` with their vote's
  rating and overall (3.5 and 4.5); the guest line's `email` is null (the schedule pictures typed no guest address); the raw `votes` are as
  the read sends them (`weightedScore` and `submittedByTA` null for a new vote). **`required` stays "0 of 1"**, not the spec's "done 1 of
  1": a junior's required interview is a Phone screen (`recruitment-settings.mjs` `requiredByLevel`), so a Done Behavioral does not count.
  The picture therefore shows "0 of 1 required interviews done" beside the Done interview; that is what the server says.
- **T-S4 The page clock** is set by the journey to `HELP_SCORES_TODAY` after help mode set `HELP_TODAY`; the state script reads
  `Date.now()` at the picture and AC-B3 requires 4 Mar 2026 09:00 SAST.
- **T-S5 The picture.** Desktop: her name, the Interviews tab, the interview's row and the whole block are inside the picture. Phone:
  scrolled so the block is in view; her name and the tab are then above it (as the cancel pictures' phone 01). Both: one "Panel scores"
  group, inside the chosen interview's card (the card shows the type, "3 Mar 2026, 10:00" and "Done"), the group, its heading, "4.0",
  "out of 5", "1 Strong yes · 1 Yes" and the four rows ("Technical 4.5 out of 5", ...) each wholly inside the picture and not covered;
  never busy, "Loading the panel scores", "Panel scores could not be loaded.", "Try again" or "Split panel"; no dialog; no sideways scroll.
- **T-S6 AC-B4 judges the requests made**, as T-H4 and T-C6: only the three APIs and the Cognito fake's sign-in; every API request
  carries a Bearer token; no AI, summary or chat route; no other candidate; no people read with `candidateId`; **no write at all**; the
  record, interviews and scores reads are made and answered with the card's data. The signed probes exist because a probe without the
  page's sign-in is refused for its missing sign-in alone, whatever its route.
- **T-S7 "Nothing typed"** as T-H7 and T-C8, plus the criteria, the decisions line, the voter ids, the type, status and rating codes and
  any "n.n" score. The one caption the card names is the tab's; the phone's "Scroll to Panel scores" has a helper's form.
- **T-S8 AC-B6's PR rules** apply only to the pull request that adds this journey, as in `nh-288-help` and `nh-290-help`.

## Locked suites run on the throwaway build

`help-01` to `help-05`, `int-ui-04.3`, `nh-288-help`, `nh-290-help` (with this one, one worker). No app file changes, so the
recruitment suites (`int-ui-05` and others) were not re-run.

## What these tests must catch (the bar, from the spec)

| Line | Fault | Caught by |
|---|---|---|
| S-1 | A picture of the loading, failed, "Split panel" or not-Done state | AC-B3 (busy, loading and failed words, split, row and card say Done) |
| S-2 | Part of the block outside the picture or under the top bar | AC-B3 (group, heading, overall, out of, decisions, each row: inside and uncovered) |
| S-3 | A missing or extra picture, or a video | AC-B2 (files, nothing elsewhere, retake lists two and no video), AC-B5 (`help.noVideo`) |
| S-4 | A picture under `help/media` in the PR | AC-B2 (`prChanges`) |
| S-5 | An outside, AI or write request let through | AC-B4 (watcher, answers, 15 probes) |
| S-6 | Typed sample data, or numbers that `sheet()` would not give | AC-B5 (exports equal `CARD`; `scoring.mjs` on the votes; nothing typed) |
| S-7 | A changed app file, older export or other journey | AC-B6, AC-B5 |
| S-8 | Phone layout off (block cut, under the bar, sideways scroll) | AC-B3 (on the phone a too-wide page widens the layout instead of scrolling, so its picture is counted as a desktop one and the count lines catch it; on desktop the "no wider" lines do) |
| S-9 | The wrong clock (2 Mar) | AC-B3 (page clock), AC-B5 (the journey sets `HELP_SCORES_TODAY`) |
| S-10 | Standing line 14: no test pins a file's text, a hash or a full role list | Only `LOCKED_EXPORTS` (INT-UI-04.3's own) is reused; no new hash or file pin |
