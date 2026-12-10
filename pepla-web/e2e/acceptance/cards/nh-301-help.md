# NH-301-HELP (Jira NH-301, step C)

Card: REC-UI-03 step 5 help pictures · The hiring manager's page (My tasks, My candidates, Decisions). Step C of the NH-301 spec. Green: help pictures only, no app change, no backend, no AWS, no new words.

Spec: `/mnt/project-files/onboarding-cards/specs/NH-301.md`, "Step C" (9 Dec 2026; spec check passed in 2 rounds), and step B's words (`support/nh-301-b/world.ts` `MW`, lock `nh-301.1`). The lock keeps the spec's name, `nh-301-help`.

Test files (all new): `nh-301-help.spec.ts`, `support/nh-301-help.ts` and this file, plus the timing line for `nh-301-help.spec.ts` in `scripts/ci/acceptance-spec-seconds.json`. They reuse the locked `support/journey-harness.ts`, `support/help-02.ts`, `support/nh-288-help.ts` (the watcher, the schedule card, the API addresses), `support/nh-295-help.ts` (`VOTES`), `support/nh-299-help.ts` (the board card), `support/nh-301-b/world.ts` (`MW`) and `support/rec-ui/harness.ts` (`contract`), unchanged. This lock changes no locked file.

## Lock

`acceptance-lock/nh-301-help`, one commit on develop `747abf5` (NH-301 step B merged, PR 741).

## What the builder makes

- `e2e/journeys/hiring-manager-page.e2e.ts`, test "The hiring manager's page". No video (`help.noVideo()`), no caption of its own (`help.step`). Pictures `hiring-manager-page/01-my-tasks`, `02-my-candidates`, `03-decisions` at 1440x900 and 390x844. The journey signs in with the locked Cognito fake, sets the page clock to `HELP_MANAGER_TODAY`, answers only her four reads from the fixture, refuses every other outside request and every write.
- `e2e/fixtures/help-company.ts`: the five new exports `HELP_MANAGER`, `HELP_MANAGER_TODAY`, `HELP_MANAGER_TASKS`, `HELP_MANAGER_CANDIDATES`, `HELP_MANAGER_DECISIONS`, exactly `CARD` in `support/nh-301-help.ts`, built from the older exports (no name, id, email or time written a second time; the clock and the due time worked out from the booked interview). The file is only added to.
- No change to `e2e/support/help.ts` or any app file.

## How the tests run

As NH-295 step B: once, in `desktop-1280`, through `support/journey-harness.ts`; each test checks the journey's desktop and phone runs. Nothing runs on pepla-dev. Needs ImageMagick `compare` and python3.

- AC-C1 normal run; AC-C2 the files, sizes, no video, same every time, the retake PR's list; AC-C3 what each picture shows (watcher facts and the page clock at each picture); AC-C4 the requests (exactly four signed-in reads), the answers, 9 unsigned escape probes and 10 signed probes (seven reads or list filters a manager page must not make, three writes) that must each fail the journey; AC-C5 the data and the story (checked with the server's own `feedbackDueAt`, `requiredInterviews`, `decisionDeciderOf` and `DEFAULTS`), the contract, older exports by hash, nothing typed in the journey or `help.ts`, captions; AC-C6 nothing else moves.

Expected on develop `747abf5` (before the build): AC-C1 to AC-C5 red (no journey, no export); AC-C6 red only on "the journey exists".

## Decisions where the spec is silent (test writer, 10 Dec; the builder follows these)

- **T-C1 The manager is Ayesha Patel**, `HELP_PEOPLE`'s manager (Head baker): already the Shop assistant role's hiring manager (NH-299) and the one panel person of Zanele's Behavioral interview (NH-288). Groups `['manager']` only (the spec's "manager-only login"), Sunbird Bakery's modules (Recruitment on), a made-up password of her own.
- **T-C2 The new exports are exactly `CARD`**, each built on older exports.
- **T-C3 The page clock is the end of the booked interview** (3 Mar 2026, 11:00 in Johannesburg): after it started (so feedback is owed, `voteRefusalOf`) and before her vote of the panel scores pictures (11:30), so the three cards' stories agree.
- **T-C4 Decisions shows "No one yet".** By rule A1 (`candidate-list.mjs`, the server's own `requiredInterviews`), Zanele does not wait for a decision: a junior needs a Phone screen and only the Behavioral is booked. Any row would need a new made-up candidate; the tests take the true story. Finding F-1 asks whether Iggie wants a row there.
- **T-C5 Her reads are exactly four**, in the page's own query order: the modules read, `GET /v1/feedback-due`, `GET /v1/candidates?mine=true&limit=100`, and the same with `awaiting_decision=true`. A later card that adds a read to the page needs a child lock (as any help lock).
- **T-C6 The tab steps.** The page's tab names carry their count ("My candidates 3"; "Decisions" has none at 0), and `help.tab` matches a name exactly, so the caption may read "Click My candidates 3". The tests ask only that the captions start "Click My candidates" and "Click Decisions" (phone: "Tap"), so a later helper that drops the count is not a fault. The count is never typed in the journey.
- **T-C7 Where each picture stands.** Every picture is the top of the page: the heading, the hello line and the chosen tab in the picture at both widths. 01: the task row, its line, its due words and Capture feedback. 02: the three rows on desktop; on the phone the first row (the others are below the fold). 03: the heading and "No one yet". The desktop sidebar is open, the phone's closed.
- **T-C8 Older fixture exports are locked by hash** (`LOCKED_EXPORTS`, develop `747abf5`, 46 exports). New exports from later cards are allowed.
- **T-C9 AC-C6 checks the PR only when the PR adds this journey** (as NH-295 AC-B6).
