# NH-288-help

Card: NH-288 step B · Help pictures: Schedule an interview (Jira NH-288, INT-UI-02 leftovers, item 1; epic NH-223).
Step B is green on its own: help pictures only, no app change, no backend, no AWS. Lane: short (coordinator, 6 Dec).

Spec: `/mnt/project-files/onboarding-cards/specs/NH-288.md`, "Step B" (6 Dec 2026, spec check passed in 2 rounds),
decisions D-288.6 to D-288.9. Step A (PR 701) is merged; this step builds after it.

Test files (all new): `nh-288-help.spec.ts`, `support/nh-288-help.ts` and this file, plus the timing line for
`nh-288-help.spec.ts` in `scripts/ci/acceptance-spec-seconds.json`. They reuse the locked `support/journey-harness.ts`,
`support/help-02.ts` (`codeOnly`, `peopleNames`), `support/help-05.ts` (`LOCKED_JOURNEYS`), `support/int-ui-04.3.ts`
(`CARD`, `LOCKED_EXPORTS`), `support/int-ui/interviews.ts` and `support/int-ui/schedule.ts` (the approved words),
`support/rec-ui/harness.ts` (`contract`) and `support/rec-ui-02/record.ts` (`titleOf`), unchanged. This lock changes no
locked file.

## Lock

`acceptance-lock/nh-288-help`, one commit on develop `37ed8e9`. The builder merges it on `help/nh-288-schedule-an-interview`.

## What the builder makes

- `e2e/journeys/schedule-an-interview.e2e.ts`, test "Schedule an interview": Pieter van Wyk signs in (the locked Cognito
  fake, HR with the Recruiter tick), opens Zanele Khumalo's record, chooses the Interviews tab, takes
  `schedule-an-interview/01-interviews-tab`, opens "Schedule an interview", fills Behavioral, 3 Mar 2026, 10:00, 1 hour,
  In person, the place and Ayesha Patel, takes `02-drawer-filled`, books, and takes `03-interview-booked`. `help.noVideo()`.
- `e2e/fixtures/help-company.ts`: the new exports, exactly as `CARD` in `support/nh-288-help.ts` (`HELP_RECRUITER`,
  `HELP_ZANELE_RECORD`, `HELP_ROLE_OPTIONS`, `HELP_PANEL_MEMBERS`, `HELP_SCHEDULE_FORM`, `HELP_SCHEDULE_BOOKING`,
  `HELP_ZANELE_INTERVIEWS`, `HELP_RECRUITER_EMPTY`) and the function `helpDefaultConfig(configType)`. Older exports unchanged.
  NH-290 (Cancel an interview) reuses these; it does not copy them.
- `e2e/support/help.ts`, add-only, if a helper is missing: for example a tab, a radio button, or a list that opens from a
  field (the panel). Captions follow the existing helpers: "Click/Tap <exact name>", "Choose <label>", "Enter <label>".

## How the tests run

Like HELP-01 to HELP-05 and INT-UI-04.3: once, in `desktop-1280`, through `support/journey-harness.ts`; each test checks
the journey's own desktop (1440x900) and phone (390x844) runs. Nothing runs on pepla-dev (no dev test: lighter plan item
9, the stand-ins prove all of it). Needs ImageMagick `compare` and python3 (the retake script).

- **Normal run** (AC-B1, and the base of the AC-B4 probes): `npm run e2e` for the one journey; `help/media` listed before and after.
- **Help run** (AC-B2 to AC-B5): `npm run e2e:help` through the recorder with `watcher([name, "No interviews yet."])`,
  twice (AC-B2 "the same every time").
- **Watcher**: every request the page makes (fetch and XHR, with the kind of Authorization header), every answer of the
  talent-flow API, and at each picture (when `help.shot` takes the caption down) facts about the page: address, title,
  the open drawer and its text, the main area's text, the tabs, every heading, field, button, tab and interview row in the
  drawer (or the main area) with its value and whether it is wholly inside the window and uncovered, any visible skeleton
  or busy part, field errors, and whether the page is wider than the window.
- **Escape probes** (AC-B4): the normal run with one extra request from every page: another host, Cognito beyond the
  sign-in fake, Postmark, an AI route, a Batsi notes summary, Ask Batsi chats, a people read with `candidateId`, another
  candidate, a `/v1/employees` route. The journey must fail on both widths for each.

Expected on develop `37ed8e9` (before the build): AC-B1 to AC-B5 red (the journey and the exports do not exist), AC-B6 red
on its "the journey exists" line only.

## Decisions where the spec is silent (test writer, 6 Dec 2026; the builder follows these)

- **T-H1 Pictures are judged at the moment of the picture.** The watcher records the page when `help.shot` takes the
  caption down, so each picture must follow a caption step (a help.ts helper), as every journey does. The facts, not a
  reference picture, judge the state; two help runs and the retake filter judge that the pictures are steady.
- **T-H2 The fixture holds the card's data exactly** (`CARD`). Values were checked against the server: the settings reads are
  `manageTalentFlowConfig`'s answer when nothing is saved; levels, criteria and panel sizes are
  `recruitment-settings.mjs` defaults; a junior's required interviews are its default (one, Phone screen), so the booked
  behavioral interview leaves "0 of 1"; the people are HELP_PEOPLE's admin, HR and manager; Zanele, the role, the type and
  the time are HELP_GUEST_LINK's. Made up: the password, Zanele's email, the ids, the applied and stage dates, the place
  (D-288.6). The record's level is Junior (made up; the guest picture says nothing about it).
- **T-H3 The Recruiter's home is part of the journey.** HR always lands on `/hr` after sign-in (`landingFor`), and with
  Recruitment on that page reads Batsi's flags, the drafts, the open proposals and the candidate list, and the record page
  reads the role choices and the candidate's offers. The journey answers them from `HELP_RECRUITER_EMPTY`,
  `HELP_ROLE_OPTIONS` and `HELP_NEW_EMPLOYEES` (empty: no flags, drafts, proposals or offers), so no Batsi words show.
  The journey then opens the record by its address (no candidate list to pick from).
- **T-H4 AC-B4 judges the requests made, not a list of routes.** A read a later card adds to the record page must not break
  this lock (standing line 14). What is judged: only the three APIs and the Cognito fake's sign-in are reached; every API
  request carries a Bearer token; no AI or Batsi summary or chat route and no other candidate; the people read never with
  `candidateId`; exactly one write, the booking, with the card's body; the five reads of step 0 are made. The probes prove
  the journey refuses everything else. "Cognito" in AC-B4 is a Cognito address the sign-in fake does not serve
  (`cognito-identity`), since the fake answers every `cognito-idp` call in the browser.
- **T-H5 The phone picture of the drawer scrolls.** At 390x844 the filled drawer is taller than the window. The phone
  picture is judged on the Panel field and the main button being inside and uncovered, and on the values of every field;
  the desktop picture must hold the heading, every field and the main button.
- **T-H6 The answers are checked against `api/openapi.yaml`** for fields the file does not have and wrong types; a required
  field a later card adds does not fail this lock (standing line 14). At develop `37ed8e9` they carry every required field.
- **T-H7 "Nothing typed".** The journey and `help.ts` hold no name, email, id, password, group, module, type word or code,
  date, time, length, "In person" or place of the card; the journey waits only for the app's own words ("Interviews",
  "Schedule an interview", field labels, "No interviews yet."). The journey never calls `help.step` (a caption of its own).
- **T-H8 Older exports unchanged** is judged with INT-UI-04.3's own record (`LOCKED_EXPORTS`, `HELP_GUEST_LINK` equal to
  its `CARD`); HELP-05's exports are judged by help-05's own test, and the five older journeys by HELP-05's `LOCKED_JOURNEYS`.
  No new hash is written here (standing line 14).

## Locked suites run on the throwaway build

`help-01` to `help-05`, `int-ui-04.3`, `int-ui-02`, `nh-288`.

## What these tests must catch (the bar, from the spec)

| Line | Fault | Caught by |
|---|---|---|
| B-1 | A picture of the loading or failed state | AC-B3 (busy, failed line, errors, the named state) |
| B-2 | A missing or extra picture, or a video | AC-B2 (files, nothing elsewhere, retake lists six and no video), AC-B5 (`help.noVideo`) |
| B-3 | A picture under `help/media` in the PR | AC-B2 (`prChanges`) |
| B-4 | An outside or AI request let through | AC-B4 (watcher and escape probes) |
| B-5 | A people read with `candidateId` | AC-B4 (watcher, answers and the probe) |
| B-6 | Sample data typed in the journey, or a caption of its own | AC-B5 |
| B-7 | A changed app file or older export, or another journey changed | AC-B6, AC-B5 |
| B-8 | Phone layout off: the button or a field under the top bar, cut off, or the page scrolling sideways | AC-B3 |
| B-9 | Not the card's story: another candidate, type, time, panel, a guest field or email line (D-288.7) | AC-B3, AC-B4, AC-B5 |
