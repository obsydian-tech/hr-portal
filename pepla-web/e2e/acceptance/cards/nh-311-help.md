# NH-311-help

Card: NH-311 step B · Help pictures: Decide on a candidate (Jira NH-311, INT-UI-06 leftovers; epic NH-223).
Step B is green on its own: help pictures only, no app change, no backend, no AWS. Lane: short (spec, 10 Dec).

Spec: `/mnt/project-files/onboarding-cards/specs/NH-311.md`, "Step B" (10 Dec 2026, spec check passed in 2 rounds; freshness note 19 Dec),
decisions D-311.6 (stop at the open Move dialog, nothing saved) and D-311.10 (Zanele gets a Done Phone screen so Move to Offer is honestly
pickable). Question Q-311.1 (a fourth picture with a sample reason) is not answered, so there is no fourth picture and no typed reason.

Test files (all new): `nh-311-help.spec.ts`, `support/nh-311-help.ts` and this file, plus the timing line for `nh-311-help.spec.ts` in
`scripts/ci/acceptance-spec-seconds.json`. They reuse, unchanged, `support/nh-288-help.ts` (the recorder's `watcher`, `FORBIDDEN`,
`COGNITO`, `apiOf`, the API addresses, the schedule card's data), `support/nh-295-help.ts` (the Done Behavioral interview and its scores),
`support/nh-290-help.ts`, `support/nh-299-help.ts`, `support/nh-301-help.ts` and `support/nh-302-help.ts` (their cards' data and
`LOCKED_EXPORTS`, to check the older exports stay), `support/journey-harness.ts`, `support/help-02.ts`, `support/int-ui-04.3.ts`,
`support/int-ui/decide.ts` (`DW`, `titleOf`: the approved Decide words), `support/int-ui/summary.ts`, `support/int-ui/interviews.ts`,
`support/rec-ui/harness.ts` (`contract`), `support/rec-ui-02/record.ts` (`titleOf`) and, read only, `lambda/shared/scoring.mjs`,
`lambda/shared/recruitment-settings.mjs` and `lambda/shared/recruitment-actions/candidate-progress.mjs`. This lock changes no locked file.

## Lock

`acceptance-lock/nh-311-help`, one commit on develop. The builder merges it on its build branch (for example
`help/nh-311-decide-on-a-candidate`).

## What the builder makes

- `e2e/journeys/decide-on-a-candidate.e2e.ts`, test "Decide on a candidate": `help.noVideo()`, then the page clock set to
  `HELP_SCORES_TODAY` (after help mode's own `HELP_TODAY`). Pieter van Wyk signs in (the locked Cognito fake), opens Zanele Khumalo's
  record by its address, chooses the Interviews tab ("Click Interviews" / "Tap Interviews"): two interviews, both Done, the Behavioral one
  chosen (the last in the list). Then "Click Decide" / "Tap Decide" on the header's Decide (the Interviews tab also has a Decide link, so
  the journey names the header): picture `decide-on-a-candidate/01-decide`. "Click Move to Offer" on the radio: picture `02-move-to-offer`.
  "Click Move to Offer" on the confirm button: the Move dialog opens; picture `03-move-dialog`. Nothing is typed or sent.
- `e2e/fixtures/help-company.ts`, add-only: `HELP_ZANELE_RECORD_DECIDE`, `HELP_ZANELE_INTERVIEWS_DECIDE`, `HELP_ZANELE_SCORES_DECIDE`,
  exactly as `CARD` in `support/nh-311-help.ts`, built on the older exports (spread, never copied).
- No change to `e2e/support/help.ts` is needed (`tab`, `tap`, `radio`, `shot` exist).
- The journey answers only reads (GET): the record, the interviews read, the scores read for Zanele only, the company read
  (`GET /v1/company`, NH-388) and the change requests read (`GET /v1/people/requests`, NH-373), and the reads the HR frame and the
  Recruiter's home make (as the panel scores journey). The company name in the company read comes from `HELP_COMPANY`, not typed. Any
  write, and the browser's ask before a write (an OPTIONS asking for another method), fails the journey.

## How the tests run

As `nh-295-help`: once, in `desktop-1280`, through `support/journey-harness.ts`; each test checks the journey's own desktop (1440x900)
and phone (390x844) runs. Nothing runs on pepla-dev (lighter plan item 9: the stand-ins prove all of it). Needs ImageMagick `compare`
and python3 (the retake script).

- **Normal run** (AC-B1 and the base of the probes), **help run** twice (AC-B2 to AC-B5) through the recorder with `watcher`: requests,
  answers, facts at each picture, and the second script's state (the page clock, Decide's title, choices, confirm and scores, the Move
  dialog's fields and buttons, every required line, each with its place).
- **Escape probes** (AC-B4): nine without a sign-in, and six with the page's own sign-in (`signedProbe`): another candidate's record, a
  people read with `candidateId`, an AI route, the move to Offer (PUT), a Not hired (POST) and a change to the interview (PATCH). The
  journey must fail on both widths for each.

Expected on develop (before the build): all six red (no journey, no exports).

## Decisions where the spec is silent (test writer, 19 Dec 2026; the builder follows these)

- **T-D1 The clock and the story.** The spec's rules set the clock to `HELP_SCORES_TODAY` (4 Mar 2026 09:00); its story says "the morning
  after the panel scores pictures". The rule wins: these pictures are taken the same morning as the panel scores pictures, the morning
  after the Behavioral interview. No new clock export.
- **T-D2 The Phone screen and its vote (made up, D-311.10).** 2 Mar 2026 13:00 in Johannesburg, after the schedule pictures (2 Mar 09:00,
  which show no interview yet) and before the Behavioral interview. Panel: Ayesha Patel only (the panel person the schedule chose), no
  guest. Her vote: Yes, 4 on every criterion, no comment, saved 2 Mar 14:00. So the Phone screen reads 4.0, and the final score over both
  interviews stays 4.0. Iggie can change any of these in `help-company.ts` through a child lock.
- **T-D3 The shape of the Phone screen** is the Behavioral entry's (the same keys and the same place, length and where), with only its id,
  type, time, panel line and vote changed: the interviews read sends one shape for every interview, and copying the Behavioral entry's
  keys keeps nothing invented. It is `COMPLETED` by itself (every panel person voted, R-19), so it has no close reason, closer or close
  time, and every `can` is false.
- **T-D4 The record** is `HELP_ZANELE_RECORD` with only `next_step` changed, to the server's form (`getCandidate/index.js`): from
  Interview to Offer, `blocker` null. The older record export carries no `interviews_done`, `due_at` or `sla_status`; this card does not
  add them (no picture shows them, and adding them would change the record shape the earlier pictures read).
- **T-D5 Which interview Decide reads.** Nothing is open, so the Interviews tab chooses the last interview in the answer (INT-UI-01 M-6),
  the Behavioral one; Decide shows its panel scores (4.0, "1 Strong yes · 1 Yes").
- **T-D6 The required line.** At desktop the drawer has no required line of its own; the Interviews tab behind it shows "1 of 1 required
  interviews done" (dimmed, so only its words are judged). At phone the Decide page shows it, inside the picture. Every required line on
  the page, in every picture, reads "1 of 1".
- **T-D7 The pictures are judged at the moment of each picture**, as T-S1 of `nh-295-help`: each follows a caption step.
- **T-D8 AC-B4 judges the requests made**, as T-S6 of `nh-295-help`: only the three APIs, the waiting documents count and the Cognito
  fake's sign-in; every API request carries a Bearer token; no AI, summary or chat route; no other candidate; no people read with
  `candidateId`; **no write at all**; the record, interviews and scores reads are made and answered with the card's data.
- **T-D9 "Nothing typed"** as T-S7 of `nh-295-help`, plus the company name (the NH-388 company read), the Phone screen id, the stage
  codes `'OFFER'` and `'INTERVIEW'`, and any "n of m" count. Screen words the journey must find ("Decide", "Move to Offer", the dialog
  name) are words, not sample data.
- **T-D10 The captions** are the helpers': "Click Interviews", "Click Decide", "Click Move to Offer" (the radio) and "Click Move to Offer"
  (the confirm), in that order ("Tap …" on the phone). No "Enter" or "Choose" caption: nothing is typed or chosen in the Move dialog.
- **T-D11 Ask Batsi.** NH-304 is merged: the phone top bar shows the Ask Batsi button. It is expected in the pictures; help mode sends no
  chat request (AC-B4 fails the journey on any chat route).
- **T-D12 AC-B6's PR rules** apply only to the pull request that adds this journey, as in `nh-295-help`.

## Not built here

- No fourth picture (Q-311.1 open). No sample reason sentence.
- No video (as D-295.10).
