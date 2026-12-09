# NH-302-HELP (Jira NH-358)

Card: REC-UI-03 help pictures · A guest gives feedback (form and thank-you). Jira NH-358, step B of the NH-302 spec, split off as its own green card (D-302.15). Green: help pictures only, no app change, no backend, no AWS, no new words.

Spec: `/mnt/project-files/onboarding-cards/specs/NH-302.md`, "Step B" (9 Dec 2026; spec check round 1). The lock keeps the spec's name, `nh-302-help`, so spec and lock match.

Test files (all new): `nh-302-help.spec.ts`, `support/nh-302-help.ts` and this file, plus the timing line for `nh-302-help.spec.ts` in `scripts/ci/acceptance-spec-seconds.json`. They reuse the locked `support/journey-harness.ts`, `support/fonts.ts`, `support/help-02.ts`, `support/int-ui-04.3.ts` (the watcher, `CARD` of the guest link, the API addresses), `support/nh-295-help.ts` (`VOTES`) and `support/rec-ui/harness.ts` (`contract`), unchanged. This lock changes no locked file.

## Lock

`acceptance-lock/nh-302-help`, one commit on develop `0be28c3`.

## What the builder makes

- `e2e/journeys/guest-gives-feedback.e2e.ts`, test "A guest gives feedback". No video (`help.noVideo()`), no caption, no `help.step` or other captioned helper. Pictures `guest-gives-feedback/01-the-form` and `guest-gives-feedback/02-thank-you`.
- `e2e/fixtures/help-company.ts`: the new export `HELP_GUEST_FEEDBACK` only, exactly `CARD` in `support/nh-302-help.ts`, built from the older exports (it writes no token, name, date, time or rating a second time). Every older export stays the same in value; the file is only added to.
- No change to `e2e/support/help.ts`, `score.page.ts` or any other app file.

## How the tests run

Like INT-UI-04.3: once, in `desktop-1280`, through `support/journey-harness.ts`; each test checks the journey's desktop (1440x900) and phone (390x844) runs. Nothing runs on pepla-dev (D-302.7, item 9: the stand-ins prove all of it). Needs ImageMagick `compare` and python3.

- **Normal run** (AC-1, the base of the AC-4 probes) and **help run** (AC-2 to AC-8) as INT-UI-04.3, the help run through the recorder with `watcher()`.
- **Watcher**: INT-UI-04.3's (requests with whether they carry an Authorization header, talent-flow answers, window and frame scroll, too wide, headings), plus the page clock at its first script, any line of `NEVER`, each time the thank-you shows, and any text in Notes.
- **References** (`feedbackReference`): a page opened here at the journeys' size, scale, locale and time zone with the card's clock, answered from `CARD` (not the fixture under test), filled from `CARD.form`, checked word for word (heading, line, expiry, each score's words, the Decision chosen, Notes empty, Submit feedback on, no `NEVER` line), scrolled as T-5, pictured; then Submit feedback, the thank-you checked (line, no form, the one vote sent) and pictured.
- **Probes** (AC-4): the normal run with one extra request from the page: seven reads (another host, Cognito, the employees API, Postmark, an AI route, a Batsi route, another link) and six writes (a second copy of the vote, a vote with notes, with another Decision, with other scores, on another link, a PUT to the link). The journey must fail on both widths for each.

Expected on develop `0be28c3` (before the build): AC-1 to AC-8 red (no journey, no export); AC-9 red only on "the journey exists".

## Decisions where the spec is silent (test writer, 9 Dec; the builder follows these)

- **T-1 The scores and Decision are the guest's vote of the panel scores pictures** (NH-295 `VOTES`, the `GUEST#` vote: 5, 4, 5, 4 and Strong yes, no comment), so the two picture sets tell one story and nothing is invented. Notes stays empty (D-302.5).
- **T-2 The link is the same link as the before-the-interview pictures** (`HELP_GUEST_LINK.token`), its read the same answer with `open: true`, as `rec07.mjs` `read()` gives it once the interview has started.
- **T-3 The page clock is the time that vote was saved** (3 Mar 2026, 12:15 in Johannesburg), set by the journey. Help mode's own clock (2 Mar) is before the interview, when the real server would refuse the vote. The page shows no time, so the pictures do not change with it.
- **T-4 The server's answer to the vote is `{ saved: true }`** (`rec07.mjs` `vote()`); `api/openapi.yaml` says only "object".
- **T-5 Where each picture stands.** The form is taller than the window at both widths, and the page scrolls inside its frame (`pp-sign-in-page`), not the window. Desktop: the frame at its top, so the heading, line, expiry line, the four scores and the Decision are wholly in the picture (Notes and Submit feedback are below it). Phone: the frame at its end, so the last score, the Decision, the empty Notes and Submit feedback are wholly in the picture (the heading is above it). The thank-you fits at both widths with no scroll.
- **T-6 "At the moment of the picture"** is judged by the pixel checks against the references and by the watcher's last scroll before the vote (the journey sends the vote right after the picture). The whole run must never show a `NEVER` line, another heading, a caption, or text in Notes.
- **T-7 Older fixture exports are locked by hash** (`LOCKED_EXPORTS`, develop `0be28c3`, as INT-UI-04.3 T-5). New exports from later cards are allowed.
- **T-8 "Nothing retyped" lists**: the journey and `help.ts` hold no token, clock, name, role, date, time, criterion label or key, score words, Decision label, rating or type code, thank-you line or expiry line. The words the journey may use are the page's controls: "Interview feedback for", "Submit feedback", "Decision", "Notes".
- **T-9 AC-9 checks the PR only when the PR adds this journey** (as NH-299 AC-7).
