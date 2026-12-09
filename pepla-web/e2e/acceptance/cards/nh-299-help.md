# NH-299-help

Card: NH-299 · Help pictures and video: HR opens a role and moves a candidate (Jira NH-299, split off from REC-UI-01.6).
Green, help pictures only, no app change, no backend, no AWS. Lane: short (spec, 9 Dec 2026).

Spec: `/mnt/project-files/onboarding-cards/specs/NH-299.md` (9 Dec 2026, spec check passed in round 1), decisions D-299.1 to D-299.8 and
W-299.1 (the Move reason). NH-298 is merged (PR 730, develop 19cf33a), so the list rows carry its three fields and Zanele's Interview card
reads "0 of 1 interviews".

Test files (all new): `nh-299-help.spec.ts`, `support/nh-299-help.ts` and this file, plus the timing line for `nh-299-help.spec.ts` in
`scripts/ci/acceptance-spec-seconds.json`. They reuse, unchanged, `support/nh-288-help.ts`, `support/nh-290-help.ts` and
`support/nh-295-help.ts` (their `CARD`s, to check those exports stay), `support/journey-harness.ts`, `support/help-02.ts`,
`support/int-ui-04.3.ts`, `support/int-ui/interviews.ts` (`sastDay`) and `support/rec-ui/harness.ts` (`contract`). No child lock: this lock
changes no locked file.

## Lock

`acceptance-lock/nh-299-help`, one commit on develop. The builder merges it on `help/nh-299-move-a-candidate`.

## What the builder makes

- `e2e/journeys/move-a-candidate.e2e.ts`, test "Move a candidate", `help.video('move-a-candidate/move-a-candidate')`. Pieter van Wyk signs in
  (the locked Cognito fake); the home page settles before the first step (as HELP-03), so the video starts there. Phone: "Tap Open menu".
  Then Roles in the Main navigation (01-roles), the role's title link (02-board), "Move Ayanda", "Choose Move to" Screening, "Enter Why?
  (required)" with W-299.1 (03-move-filled), Move; on the phone "Choose Stage" Screening (2) (04-moved); "More actions for Lindiwe", Not
  hired, the reason "Not the right experience" (05-not-hired-filled); Record not hired; the board reads the list again (06-not-hired-recorded).
- `e2e/fixtures/help-company.ts`, add-only: `HELP_SHOP_ROLE`, `HELP_SHOP_CANDIDATES`, `HELP_MOVE_FORM`, `HELP_MOVE`, `HELP_NOT_HIRED_FORM`,
  `HELP_NOT_HIRED`, exactly as `CARD` in `support/nh-299-help.ts`, built on the older exports (Zanele's record, her interviews read, the
  role options, HELP_PEOPLE's manager through the file's own `personId`), not copied.
- The journey answers every read in the browser and only the two writes, once each, with these bodies; anything else fails it.
- No app file, no other journey, `help.ts` unchanged. No picture or video in the PR: they come by the help retake PR after merge.

## Decisions where the spec is silent (T-M)

- **T-M1** The home page's candidates read (`GET /v1/candidates?limit=100`, the Today stats) is answered with the same four rows, not the
  empty list the panel-scores journey uses: the video starts on the home page, and "Active pipeline 0" there would contradict the board.
- **T-M2** The exports are pinned exactly in `CARD` (as NH-288/290/295 step B), and AC-6 checks they hold together (one story).
- **T-M3** `hiring_manager_name` is in the role export although `api/openapi.yaml` `Role` does not list it (additionalProperties false) and
  the server (`roles-read.mjs` `shapeRole`) never sends it. The pages show it (`HireRole` adds it, "follow-up F-3"), and AC-3 forbids
  "undefined". The contract check runs on the role without that one field. Finding F-A in the review note: on dev every board header reads
  "Hiring manager undefined" and the Roles column is empty.
- **T-M4** The Not hired answer is what `record-not-hired.mjs` `complete()` returns, `{ candidateId, stage: 'NOT_HIRED' }`, not the spec's
  `{ candidateId, pending: false }`: the board treats both as final (it checks `pending === true`), and the server's own shape wins.
- **T-M5** On desktop at 1440 the board does not fit five columns: Hired is cut at the right edge and long names and lines end in "…"
  (the app's layout, not this card's). AC-3 checks the five columns in order, the first four headings and every card wholly in the picture,
  not the Hired column. Zanele's card line is not pinned (D-299.8).
- **T-M6** Picture 04 on desktop shows Ayanda's card in Screening still reading "Referral": the board moves the card as it was and only
  rebuilds lines on the next read (picture 06 reads "Day 1"). The app's behaviour; not pinned either way. Finding F-B.
- **T-M7** The video check: under 60 s, over 10 s, picture only; its last frame is picture 06 (as HELP-03 compares); its first frame is not
  the Roles page. The captions are pinned in order from the card's data; each Click/Tap caption comes right before the click on it.
- **T-M8** Probes copy the page's sign-in (NH-295 step B lesson). Two probes fire after the page's own write, to send a true second copy.
