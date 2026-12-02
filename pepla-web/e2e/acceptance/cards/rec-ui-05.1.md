# REC-UI-05.1 · Recruitment first on Today (NH-330)

Child lock of REC-UI-05, made by the REC-UI-05.1 test writer (1 Dec 2026). Lock: `acceptance-lock/rec-ui-05.1`, one commit on develop
8eec199. Card: NH-330, amber (screen only, but it moves a locked test line). Spec: `onboarding-cards/specs/REC-UI-05.1.md` R-1 to R-8,
AC-1 to AC-10, with the spec check's fixes F-1 to F-6 (two rounds, passed). Source: Iggie's decision card of 1 Dec 2026 10:53 SAST
("Yes, Recruitment first (small)"), which reversed D-RUI-05.1.

## What moves and why

`rec-ui-05.spec.ts`, the test at line 252 (the second "AC-2" test of that file): "AC-2 The section sits below Today's own content, ..."
asserted My actions today sat below the New employees card. This card puts the Recruitment section first, so the test is renamed
"AC-2 The section sits above Today's own content, ..." and now asserts that the bottom of the My actions today card is at or above the
top of the Onboarding stat row, and that the Onboarding stat row's top is at or below the bottom of the Pipeline card. It waits for
Pipeline and the Onboarding stat row before it measures. Everything else in that test stays (one `h1`, no second greeting,
"{n} things need you", "View all {n}", Pipeline visible). No other line of `rec-ui-05.spec.ts` or `support/rec-ui-05/` changes.

## The new tests

`rec-ui-05.1.spec.ts` holds AC-2 to AC-10, each test named by its AC. It reuses REC-UI-05's fakes and harness
(`support/rec-ui-05/flags-fake.ts`, `support/rec-ui/harness.ts`, `support/employees-fake.ts`) and changes none of them.

Where the spec is silent, these tests take the following (the builder builds exactly that):

- **D-T-05.1.1 Onboarding's parts.** "The Onboarding stat row" is the `pp-stat-row` that holds a stat labelled exactly "Invited";
  "the Recruitment stats" is the one that holds a stat labelled exactly "Overdue" (so the Documents stat's "N overdue" meta never
  matches). The section's host is the `app-recruitment-today` element, as the spec names it.
- **D-T-05.1.2 No CSS reorder (AC-2).** On the host and every parent up to `main`: no `style` attribute, and no reversed flex flow on
  its parent. On the host, the Onboarding stat row and the New employees card, and on every box between each of them and `main`:
  computed `order` is `0` and no grid placement (`grid-row` and `grid-area` are `auto`). The page's stack is a CSS grid
  (`.pp-stack`), so grid placement is checked as well as `order`.
- **D-T-05.1.3 Keyboard (AC-3).** "The top of main" is the page header's "Add new employee" link, the first control in main. Tab is
  pressed from there until it lands on either the section's first "Open candidate" or "View all {n}", or New employees' search box.
  The section must come first. New employees holds three made-up people so its search box is drawn.
- **D-T-05.1.4 No space (AC-4 (c)).** Measured from the bottom of the page header, so the greeting's name length does not count: the
  top of the Onboarding stat row, and the bottom of the page's stack (where Today ends). Both within 1 px of HR without the
  Recruitment tick (same company, same viewport, signed in first in the same test). An empty host left in the page's grid adds one
  gap, so a host that is empty but not hidden fails, at the top (where the stats start) or at the bottom (where the page ends).
  Three runs: flags fail with drafts empty, flags and drafts fail (each with the candidate list failing), and every Recruitment
  answer held. The held run checks that the flags and the list were asked for before it measures.
- **D-T-05.1.5 First screen (AC-5).** Desktop only (D-RUI-05.1.2). After the three Recruitment stats, the flag rows, Pipeline and the
  Onboarding stats have drawn and the page is quiet: `scrollY` 0, and the "My actions today" heading, the first row's title and its
  "Open candidate" are wholly between the bottom of the top bar and the bottom of the 800 px viewport. On the throwaway build the
  first row's Open candidate ends at 528 px of 800 (heading top 412 px, top bar 65 px).
- **D-T-05.1.6 Phone (AC-6).** `everythingReachable` copied from `rec-ui-04.spec.ts:1086` (F-6), run on `main` with three new
  employees, so the table, its links and the search box are in the check. The order of AC-2 is checked in the markup and by boxes.
- **D-T-05.1.7 Nobody else moves (AC-7).** The two stored baselines are pinned by their SHA-256 on develop 8eec199
  (`support/rec-ui-05/today-baseline.json`, `support/mod-02/baseline.ts`). The real proof is REC-UI-05 AC-1 and mod-02 AC-5 running
  green on the build; this test stops the build changing the baselines to pass.
- **D-T-05.1.8 Text checks (AC-8).** `hr-home.page.ts` has none of R-4's refused words anywhere (comment included), still holds
  "overdue", has no "below" anywhere (the old comment was its only "below"), holds `<app-recruitment-today` once, after
  `</pp-page-header>` and before the failure message, the first `<pp-stat-row` and the New employees card. That the build's diff on
  the file touches only the tag's place and its comment is for the build review (the spec says so).
- **D-T-05.1.9 Company walk (AC-9).** Company B keeps Recruitment off (the modules fake's default; the test asserts it). B's employees
  answer is held while the test looks twelve times, 100 ms apart, then released. At every look: no "My actions today", "Pipeline",
  "Overdue", "Batsi noticed", "Active pipeline" or "Open candidate" in main; none of A's candidate names, flag titles or draft names
  in the page's markup; no heading, stat or row inside the section's host. After release, B's main text equals B's REC-UI-05 AC-1
  baseline, and the flags fake saw no request as B.
- **D-T-05.1.10 pepla-dev (AC-10).** Read only. The dev HR login (company A) waits for the rows and the three stats (30 s), then the
  heading "My actions today" must sit above the heading "New employees"; at desktop the first-screen check of AC-5. Then
  `forgetSignIn`, company B's login (`E2E_HR_B_EMAIL`), and none of "Rec09 Seed-overdue" or the two seeded draft names in the page.

## Expected red before the build, green on develop already

Run on develop 8eec199 (1 Dec): red at both widths: AC-1 (the flipped rec-ui-05 test), AC-2 markup order, AC-3, AC-4 (a), (b), (c) x3,
(d), AC-6 (on its order part), AC-8 (on "below"); AC-5 red at desktop. Green: AC-2's no-CSS test (develop reorders nothing), AC-7,
AC-9. AC-10 runs on pepla-dev only and is judged after merge.

## Help pictures

No change expected: the Sunbird journeys set no `perm-recruitment`, so the section never draws in them. `help-01` and `help-02` were
run on the throwaway build (see the tests-for-review file).
