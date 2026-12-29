# NH-380 step B (ER-16) · A manager opens My team and sees their own direct team: lock nh-380-page

Spec: `onboarding-cards/specs/NH-380.md`, D-380.12 to D-380.16, section 4 (words) and "Step B" (AC-10 to AC-16). Tier red.
Tests: `nh-380-page.spec.ts`, browser against a stand-in of step A's `GET /v1/me/team` (`support/nh-380-page/team.ts`, answers checked against
`api/openapi.yaml`), at 1280 and 390. One test of AC-16 reads the app's source and runs once. No dev test: AC-9 of step A proves the role on
pepla-dev. No Terraform, no role, no `allow/` file.

Locks, all in one squashed commit on develop: `acceptance-lock/nh-380-page` (the spec, its support file, this note, the timing line in
`scripts/ci/acceptance-spec-seconds.json`) and the child locks. A manager no longer needs Recruitment to sign in (D-380.14), so these lines move:
- `mod-02.16`: `mod-02.spec.ts` AC-5. A manager with Recruitment off lands on `/team` (was refused).
- `nh-301.5`: `nh-301-page.spec.ts` AC-1. Recruitment off, the modules call failing (each way) and a failed read at reload: `/team`, still signed in.
- `chat-03.6`: `chat-03.spec.ts` AC-12 (`['manager']` lands on `/team`) and AC-14 (a manager with Recruitment off lands on `/team`).
- `nh-416.1`: `nh-416.spec.ts` AC-4 and AC-5. Not in the spec's list; the older suites found it. AC-4 looked for a second modules call that the
  sign-in no longer makes. AC-5's refused person is now a guest, and the manager who used to be refused has a test of their own.
- `nh-388.3`: `nh-388.spec.ts` AC-A7. Not in the spec's list; the older suites found it. The home link on `/hire/mine` leads an employee who is
  also a manager to `/start`, their own first page (D-380.12), not to `/hire/mine`.
`mod-03` does not move, so `mod-03.5` is not used.

## Words

W-380.1 "My team", W-380.2 "Loading your team", W-380.3 "No one in your team yet" and W-380.4 "Your team could not be loaded." are **to confirm**.
The tests hold them as written. If one changes, a child lock moves it in `support/nh-380-page/team.ts` (`TW`).

## Choices these tests make where the spec is silent (T-380B.x)

- T-380B.1 The count line shows only once the team has been read: none while loading, on a failure or with no record. With no reports the page may
  say "0 people" or nothing.
- T-380B.2 The table may carry the caption "My team" or none.
- T-380B.3 A cut list (`capped: true`) shows the rows that came, and no words: the spec has none for it.
- T-380B.4 A manager who is also an Administrator keeps today's first page, has My team, and their Records tile opens `/team`.
- T-380B.5 The browser title is "My team", alone or followed by " · " and the product or company name, because the app writes the company's name into titles.
- T-380B.6 The home link is drawn only at phone width (design system). At 1280 its address is read; at 390 it is also pressed.
- T-380B.7 At 390 the table stacks the design system's way: the five cells take at least three lines, each with its label.
- T-380B.8 Try again is at least 44 px high at 390 (the button's large size). At 1280 its size is not tested.
- T-380B.9 Each opening of the page reads the team again. No team is kept in the browser's storage or shown to the next person who signs in.
- T-380B.10 The frame's own account menu, banner and sidebar are not the page: the word check and the "nothing opens" check leave them out.
- T-380B.11 Not tested: signing in from `/sign-in?returnUrl=/team` (the app's own return rule, held by older locks).

## For the builder

- The help journey `hiring-manager-page` gains "Records › My team" in its pictures: expect a retake PR after the merge.
- The mark that a name is not a link is a security line (a manager must not reach HR's record page from here): keep names and emails plain text.

## Child lock nh-380-page.1 (NH-453, 29 Dec)

The scheduled run (no retries) failed two kinds of line; the test read too early, the app was not at fault (probe run 52461466368: AC-13 "answer that is not JSON", 1 in 650 runs, the second `failed()` read "Loading your team").
- T-380B.12 The word check (`onlyTheseWords`) reads again until the page has settled (10 s). A word that stays still fails.
- T-380B.13 On a phone, `closeMenu` goes on only when Escape has shut the drawer: no blanket over the page and the sidebar not open. Escape is pressed once, and only after the drawer has finished opening (the sidebar says `data-open` true): Escape pressed while it was still opening was lost (lock check, 29 Dec: 6 of 90 phone runs failed without the wait).
