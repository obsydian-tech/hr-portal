# NH-376 (ER-12) step B · Leaving and rehire, the page: lock nh-376-page

Spec: `onboarding-cards/specs/NH-376.md` step B (AC-B1 to AC-B9, D-376.20 to D-376.22, words W-376.1 to W-376.17 in section 5).
Tests: `nh-376-page.spec.ts`, with one new stand-in `support/nh-376-page/leaving-fake.ts` for the three step A routes. It reuses,
unchanged, the NH-370 record stand-in, the NH-369 people stand-in, the NH-371 edit stand-in and the NH-395 "my company" stand-in.
Every test runs at 1280 and 390 in the no-backend run (AC-B8 at 390 only). No dev test: the stand-ins prove the page and AC-A16
proved the three routes on pepla-dev (item 9). Written on develop 2d51f85 (step A merged as 3cc861d, NH-395 step B as 43eaa05).
Every test is red on develop.

## What the builder makes (from the spec)

- `pepla-web/src/app/features/hr/person-record.page.ts` (or a component it uses under `features/hr/`): the four buttons in the record
  header's action area (`pp-person-header-actions`), the three drawers (Record or Change notice, Withdraw notice, Rehire), the header
  facts `Last day {date} · {reason}` and `Left {date}`, the four Recent changes labels, the error lines.
- `pepla-web/src/app/core/people/record.service.ts`: the three POST calls (`/notice`, `/notice/withdraw`, `/rehire`) with the ID token,
  as `update` and `changeJob` do; `employment.leave_reason` and `employments` on `PersonRecord` (step A already answers them).
- Nothing in the design system: only synced parts.

## Choices these tests make where the spec is silent (T-376B.x; the lock check may question them)

- T-376B.1 The buttons sit inside `pp-person-header` and are the only such buttons on the page, on every tab (D-376.20 "never on a tab").
- T-376B.2 Paused company: the buttons are not shown at all (D-376.20 "None shows"), not shown-but-disabled.
- T-376B.3 The withdraw drawer has no heading in the spec. The tests find it by W-376.7 and do not pin a heading. Its buttons are
  "Withdraw notice" (W-376.6) and "Keep notice". D-376.20 says "Withdraw"; section 5 is taken as the words list (logged rule 7a).
- T-376B.4 Rehire's job fields start empty: it is a new job (D-376.13: a missing key does not carry over).
- T-376B.5 Rehire sends job fields trimmed and leaves blank ones out of `job` (not null), as NH-371's Change job trims.
- T-376B.6 `CHANGED`: the words show somewhere on the page, the record is read again once, and the next save carries the version read
  again. Whether the drawer stays open is not pinned.
- T-376B.7 `WRONG_STATUS`: the record is read again, the drawer closes and the header shows the record as it now is.
- T-376B.8 Field errors sit in that field's `pp-field`: `TOO_FAR`, `BEFORE_START`, `NEEDS_OWNER` under Last working day (notice) or
  Start date (rehire, with `START_BEFORE_LEFT`); `MANAGER_*` under Manager with NH-371's words. `OWN_RECORD` (W-376.10),
  `LINE_AFTER_START` (W-376.17) and the failure line anywhere in the drawer. Every error keeps the drawer open with what was typed.
  A 403 "Only HR can change a record" gets the failure line.
- T-376B.9 W-376.16 shows on the page after the drawer closes. The BEFORE_START date is the shown employment's `start_date`; the
  START_BEFORE_LEFT date is its `end_date` (the last working day).
- T-376B.10 axe runs after the drawer's opening motion ends (mid-fade colours are not the page's colours).

## Words (section 5; rule 7a, "to confirm" by Iggie, tested as written)

W-376.1 to W-376.17 exactly, plus NH-371's `CHANGED`, failure and manager lines (D-376.22). No other words are pinned.
**Words logged under rule 7(a), 20 Dec (not Iggie's own words, not pinned by these tests; the build review checks them):** the withdraw
drawer heading is "Withdraw notice for {name}"; "Reason for leaving" shows the placeholder "Choose a reason" (a disabled option) until one
is chosen; `NOTHING_CHANGED` gets no new words: Save notice stays off until the reason or the last day differs from what is stored.

## What these tests must catch (the bar)

- AC-B1 a button on the wrong status, on NEW or WITHDRAWN, on your own record, while paused, or outside the record header.
- AC-B2 reasons missing or out of order; a wrong day after (month and year ends); the reason word sent instead of the code; an extra or
  missing key; two calls on a double press; no ID token; the wrong pill or header fact after 200; the wrong drawer heading.
- AC-B3 Change notice not opening with the stored values; W-376.7 without the name or day; Keep notice sending; a stale version on
  withdraw; no re-read after 200.
- AC-B4 Rehire enabled without the tick; W-376.11 to W-376.14 missing; fields not empty at the start; a wrong body (blank fields as
  "", untrimmed, `same_person` missing, manager id missing); the drawer not closing after 200; W-376.16 and W-376.17 missing.
- AC-B5 each error's words in the wrong place or missing; what was typed lost; CHANGED not reading again or not using the new version;
  WRONG_STATUS keeping the old screen; a withdraw failure closing the drawer or showing no failure line; a withdraw CHANGED not saying so,
  not reading again once, or not sending the version read again.
- AC-B6 no Left fact; Edit or Change job on a Left record; no Rehire.
- AC-B7 a label missing.
- AC-B8 a button, heading, field or line off the phone screen, covered, under the top bar, or the page scrolling sideways.
- AC-B9 a part not from the design system; inline styles; verify:design red; serious axe findings; an employee getting in.
- Standing list: 1 (red on develop), 2 (each test checked against planted faults), 3 (two green runs, no retries), 4 (AC-B8 and
  AC-B1 visibility), 5 (no app code in the frozen files), 10 (the practice build passes), 13 (one commit on develop, name free),
  14 (no file text, hash or role list pinned; the source check looks only for style use). Lines 6 to 9, 11 and 12 belong to the
  server (step A's lock): the page adds no role, route, table, header or data path, and shows no hidden number.
