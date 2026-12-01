# REC-UI-05.2 · Why Batsi flagged this: the time flags explain themselves, screen part (NH-331)

Child lock of REC-UI-05, made by the REC-UI-05.2 test writer (1 Dec 2026). Lock: `acceptance-lock/rec-ui-05.2`, one commit on top of
a merge of `acceptance-lock/rec-09.8` (6b7be94, the server part) and develop 994620c (which holds NH-330's `acceptance-lock/rec-ui-05.1`).
Card: NH-331, amber. Spec: `onboarding-cards/specs/REC-UI-05.2.md` R-2 to R-7, screen AC-1 to AC-13, pepla-dev AC-14 to AC-16, with
the spec check's fixes F-1 to F-3 (two rounds, passed). Words: P-1 and P-4 (Iggie, 1 Dec 2026 13:57 SAST); every other word is a kit
word or an existing screen word, as the spec's "Words" table says.

## What changes in REC-UI-05's files and why

`support/rec-ui-05/flags-fake.ts`

- `Facts` type, and `Tile.why.facts`: what rec-09.8's server sends for the two time rules.
- `ruleTile(...)` takes an optional tenth argument `facts`.
- `FLAGS.overTime` and `FLAGS.waiting` keep their `meta` and `saw` and gain `facts` and `rows` (the Why panel's exact pairs, R-3).
  overTime: Interview since 10 Nov 08:00 UTC, 96 hours, due 14 Nov 08:00 UTC (5 SAST days before the page's 19 Nov), version 3.
  waiting: Screening since 13 Nov 08:00 UTC, 192 hours (6 of 8 days, 75 %), due 21 Nov 08:00 UTC, version 5.
- `SEEN.overTime` is `[SLA_STATUS: BREACHED]` and `SEEN.waiting` `[SLA_STATUS: AT_RISK]`: what `judge()` gives. The day count is
  no longer in `signals_seen` (the server never sent it there; spec check note (a)).
- `B_FLAG` gains B's own `facts` (72 hours, version 7) and `rows`; B's tile sends `[SLA_STATUS: BREACHED]` and those facts.
- `linePairs(dl)`: like `pairs`, but each line of a `dd` stays its own line (joined by a new line). A `dd` of one plain line reads as
  `pairs` reads it. `pairs` itself is unchanged.

`rec-ui-05.spec.ts`

- `whyParts` reads with `linePairs`; `expectedPairs(f)` is `f.rows` when the flag has them, else as before. This moves AC-4 (the 11
  rows, line 412), the Batsi note test (line 507) and nothing else: the direct-page test (line 466) opens quiet and offer only.
- AC-3 "Three over-time candidates" (line 342): the three tiles carry their day count in `facts`, not in `signals_seen`. **The spec's
  list of changed lines does not name this test**, but it sends `DAYS_IN_CURRENT_STAGE` in `signals_seen` and expects "n days in
  stage", which R-2.2 forbids. Left as it was it fails on a correct build (D-T-05.2.1).
- AC-3 "The title is the server's" (line 374): the Over time tile carries `flag('overTime').facts`; its expected meta stays
  "Bongani Mthembu · 9 days in stage".
- AC-12 (dev): finds the Rule pair by its label and expects "Applied time limit: {n day(s) or hour(s)}", and the last pair
  "Time limits" / "Version {n}" (spec check note (c)).
- The "missing number" test (line 490) is unchanged: it now proves R-4.

## The new tests

`rec-ui-05.2.spec.ts`, each test named by its AC. `support/rec-ui-05.2/dev-ids.json` names Rec Seed-Vote (the REC-02 seed candidate)
and Rec09 Seed-overdue.

Where the spec is silent, these tests take the following (the builder builds exactly that):

- **D-T-05.2.1 AC-3 of rec-ui-05 moves too.** See above. It is the same kind of line as the one the spec names (line 377).
- **D-T-05.2.2 Row order with facts.** What it saw, Rule, Time limits (AC-2's order). Without facts: Rule, What it saw, Settings
  version, as today.
- **D-T-05.2.3 Lines of What it saw.** Each line is its own element (or text piece) directly inside the `dd`, or inside one `div` or
  `p` wrapper that holds them all. The second line's top is at or below the first line's bottom, at both widths. A `<div>` per line
  is the plain way.
- **D-T-05.2.4 The Time limits value.** `pp-config-version` with its own default prefix ("Version"), so the text reads "Version 3".
  One `.pp-config-version` in the panel.
- **D-T-05.2.5 Facts with no limitVersion.** No Time limits row and no "Settings version" row either (R-3.3 replaces the row, R-3.4
  drops it when the value is missing). The rule list's version does not come back.
- **D-T-05.2.6 Facts with every field missing** (`facts: {}`): today's panel (R-4), Rule = title, Settings version {rule_version}.
- **D-T-05.2.7 An unknown stage code** in `facts.stage` (the test uses `PANEL_ROOM`) is the same as no stage: no Rule row, and the
  code never shows.
- **D-T-05.2.8 Overdue.** Due later than now: no line, whatever the day. Due at or before now: SAST calendar days between the due day
  and today, "Overdue" for 0, "Overdue by 1 day", "Overdue by n days". AC-3 has a 22:30 UTC due time (00:30 SAST next day) and a
  23:30 UTC one, so a UTC day count fails both ways, and a 21:59 UTC one for two days.
- **D-T-05.2.9 Waiting too long and Overdue.** Never an Overdue line for RULE-SLA-002, even with a past due time (R-3.1, "RULE-SLA-002
  has no second line").
- **D-T-05.2.10 AC-1's no-facts tile** with `DAYS_IN_CURRENT_STAGE` in `signals_seen`: the row reads "{name} · {stage}" and its Why
  has no What it saw (the old field is not read anywhere).
- **D-T-05.2.11 AC-9 and AC-10 first check the facts are on screen**, so neither can pass on a screen that ignores facts. AC-9's raw
  hours check is the facts' own number as a whole word ("96", "192").
- **D-T-05.2.12 AC-11 phone.** `everythingReachable` copied from `rec-ui-05.1.spec.ts` AC-6, with `dt`, `dd` and `dd > *` added, and
  a check that no checked element is clipped inside its own box. Every `dd` ends inside the 390 px screen.
- **D-T-05.2.13 AC-12 text check.** `why.ts` and `flags.ts` hold no `style` attribute or binding and only `pp-*` classes in
  `class="..."`.
- **D-T-05.2.14 Dev AC-14 and AC-15.** The tiles answer is the one the app reads after sign-in. AC-15's active-version read uses the
  same API base and the app's own Authorization from that request. AC-16 accepts that B (Recruitment off on dev) may make no tiles
  request; when it does, none of A's seeded candidates is in it. A no-backend text check pins the two seed candidates (id, name,
  stage and entry time) to `dev-ids.json`.

## Expected before the build

On develop 994620c plus rec-09.8's tests (no build): AC-1 to AC-6, AC-8, AC-9, AC-10 (B), AC-11 fail; AC-7, AC-10 (A never sees
B), AC-12, AC-13 and the AC-14 text check pass and must stay green. In `rec-ui-05.spec.ts` the moved lines fail for the overTime and
waiting flags (AC-3 three tests, AC-4 the 11 rows and the Batsi note, AC-5 the Batsi note's meta line, AC-8 B's meta), at both widths. AC-14 to AC-16 on dev run after merge and deploy.
