# INT-UI-04.3

Card: INT-UI-04.3 · Help pictures: the guest page before the interview. Jira NH-319 (INT-UI-04 leftover; relates to NH-273, NH-302). Green: help pictures only, no app change, no backend, no AWS.

Spec: `/mnt/project-files/onboarding-cards/specs/INT-UI-04.3.md` (29 Nov 2026, spec check round 1 passed).

Test files (all new): `int-ui-04.3.spec.ts`, `support/int-ui-04.3.ts` and this file. They reuse the locked `support/journey-harness.ts`, `support/fonts.ts` and `support/help-02.ts` (`codeOnly`, `peopleNames`), unchanged. This lock changes no locked file.

## Lock

`acceptance-lock/int-ui-04.3`, one commit on develop `be70665`. The builder merges it and adds the timing line for `int-ui-04.3.spec.ts` to `scripts/ci/acceptance-spec-seconds.json` in the build (not in the lock).

## What the builder makes (spec "Built by the builder")

- `e2e/journeys/guest-before-interview.e2e.ts`, test "A guest opens the link before the interview".
- `e2e/fixtures/help-company.ts`: the new export `HELP_GUEST_LINK = { token, answer }` only, exactly the spec's Data table (AC-5 compares it with `CARD` in `support/int-ui-04.3.ts`). Every older export stays byte for byte the same in value.
- `e2e/support/help.ts`: an optional switch so one journey keeps no video (for example `help.noVideo()`); the default is unchanged.

## How the tests run

Like HELP-01 to HELP-04: once, in `desktop-1280`, through `support/journey-harness.ts`; each test checks the journey's own desktop (1440x900) and phone (390x844) runs. Nothing runs on pepla-dev. Needs ImageMagick `compare` and python3 (the retake script).

- **Normal run** (AC-1, and the base of the AC-4 probes): `npm run e2e` for the one journey through a plain proxy; `help/media` is listed before and after.
- **Help run** (AC-2 to AC-8): `npm run e2e:help` through the recorder with `watcher(TALENT_API)`. The harness copies `help/media/<width>/guest-before-interview/` and puts it back. `help/media` is listed before and after the help run, so any file the journey leaves anywhere else (a video at the width root, a picture in another folder) shows up.
- **Watcher**: every request the page makes (fetch and XHR, with whether it carried an `Authorization` header), every answer of the talent-flow API, any scroll of the window or of the sign-in frame (`pp-sign-in-page`, which scrolls itself), the page ever being wider than the window, any form part ever on the page, and each heading. It runs from the page's first script, every 40 ms.
- **Reference** (`guestReference`): a page opened here at the journeys' size, scale, clock, locale and time zone, answered from `CARD` (the card's Data table, not the fixture under test), checked word for word (heading, line, expiry line, W-12) and for no form part, fonts settled as in HELP-02.3. Its layout gives AC-6's facts.
- **Escape probes** (AC-4): the normal run with one extra request from the page: another host, Cognito, the employees API, Postmark, an AI route and another link on the talent-flow API, and a Batsi route on the employees API. The journey must fail on both widths for each.

Expected on develop `be70665` (before the build): AC-1 to AC-8 red (the journey and `HELP_GUEST_LINK` do not exist); AC-9 green (guard).

## Decisions where the spec is silent (test writer, 29 Nov; the builder follows these)

- **T-1 "At the moment of the picture" is checked over the whole run.** The journey has no caption, so the page gives no sign of when the picture is taken. AC-3 checks that no form part, other heading or caption ever shows, and AC-6 that the page and frame never scroll and never get wider than the window. The pixel checks against the reference judge the picture itself.
- **T-2 Phone picture size.** The spec says "390x844". That is the CSS size; the file is 780x1688 because the phone project has device scale 2, as HELP-01 to HELP-04 check.
- **T-3 AC-6 facts come from the reference page.** It is the same app at the same size with the same data. The journey's picture must match the reference in the heading and W-12 regions, which ties the facts to the picture.
- **T-4 AC-9 checks the PR only when the PR adds this journey.** "No app file and no other journey changed" is judged on the build PR (the one that adds `guest-before-interview.e2e.ts`), so a later card that changes `score.page.ts` or another journey does not fail this lock. `support/journey-harness.ts` is covered by the "Acceptance tests locked" check.
- **T-5 Older fixture exports are locked by hash.** `LOCKED_EXPORTS` holds the sha256 of each export's JSON at develop `be70665` (a function's JSON is what it returns). New exports from later cards are allowed.
- **T-6 "Nothing retyped" lists.** The journey and `help.ts` hold no token, candidate name, role, date, time, criterion label, interview type (word or code), Sunbird person's name, part of W-12 or "This link expires". The words the journey waits for or checks are absent from that list: "Interview feedback for", "Submit feedback", "Decision" and "Notes".
- **T-7 Criteria.** `CARD.answer.criteria` is the server's default list, and AC-5 compares it with `DEFAULTS.SCORING_WEIGHTS.defaultCriteria` from `lambda/shared/recruitment-settings.mjs`.
- **T-8 An Authorization header of any kind counts** (not only Bearer).

## Locked suites run on the throwaway build

`help-01` to `help-04`, `int-ui-04`, `int-ui-04.1`, `int-ui-04.2`, `rec-ui-03`.

## What these tests must catch (the bar, from the spec)

| Line | Fault | Caught by |
|---|---|---|
| B-1 | The form state (`open: true` or missing) instead of the before state | AC-3, AC-4 (and AC-5 when the fixture holds it) |
| B-2 | A second GET, a POST, or a GET with an `Authorization` header | AC-4 (AC-9 when the page itself is changed) |
| B-3 | A call to any other host | AC-4 (escape probes and the watcher) |
| B-4 | A name, role, date, token or W-12 text typed in the journey, or an older export changed | AC-5 |
| B-5 | A picture taken before the page settles (loading or failed state) | AC-3, AC-6 |
| B-6 | A video, a second picture, or a picture in another folder | AC-2 (AC-8 for files in the card's folder) |
| B-7 | At 390, W-12 cut off or the page scrolling sideways | AC-6 (and AC-3) |
| B-8 | A file under `help/media` in the PR | AC-8 |
| B-9 | `score.page.ts` or another journey changed | AC-9 |
