# NH-375 step B · Upload staff page (lock `nh-375-page`)

Spec: `onboarding-cards/specs/NH-375.md` step B (AC-B1 to AC-B7; D-375.3, D-375.4, D-375.5, D-375.16, D-375.19, D-375.20; words W-375.0 to
W-375.23 and W-375.T, rule 7a, to confirm by Iggie). Tests: `nh-375-page.spec.ts` (7 tests, each at 1280 and 390). Stand-in:
`support/nh-375-page/upload-fake.ts` (step A's three routes). Child lock **nh-369.10**: nh-369 AC-11's "no Upload staff anywhere" becomes
"Upload staff once"; AC-B1 here judges where it sits. No dev test (item 9: step A's AC-A14 proved the routes, queue and company B on dev).

## For the builder

- New route `people/upload` under `hr`, **before** `people/:id` in `app.routes.ts`, title `Upload staff · Naleko People`.
- Page built from existing parts only: `pp-page-header`, `pp-field` + `pp-file-upload` (label "Staff file", `accept=".csv,text/csv"`),
  `ppTable` (stacked on a phone) in `pp-table-wrap`, `ppButton`, `pp-progress-bar`, `pp-section-message` for the two failure lines.
  No `styles`, `styleUrls` or `style="..."` in the page file. `verify:design` must pass.
- People page: **Upload staff** as a default `ppButton` (link or button) straight after Export in Export's row, and as
  `pp-empty-state-actions` of "No one yet" (not of "No people match"). Both hidden while `paused()`.
- The file is read in the browser (D-375.3): BOM, comma or semicolon (from the header line), RFC 4180 quotes, CRLF or LF, blank lines skipped,
  header match ignoring case, end spaces and a trailing `*`, columns found by header name (any order). `row` = the file line the record
  starts on (header is line 1). One leading `'` taken off only before `=`, `+`, `-`, `@`. Only the 17 template keys are sent.
- On open: `GET current`; `SAVING` shows the progress; anything else (or none) the file step. While adding, read `GET current` every
  3 seconds until the status is not `SAVING`, then stop.
- 403 `{ error: 'Company paused' }` on check or add: set the company's paused flag (`pausedRefusal`), so the shell's paused notice shows.

## Choices the spec left open (T-375B)

- **T-375B.1** The Column cell shows the template word of the column (W-375.T), e.g. `manager_email` -> "Manager email".
- **T-375B.2** A blank value may be sent as `""` or left out; values are compared trimmed.
- **T-375B.3** A line of only separators (`,,,,`) is a blank line and is skipped, like an empty line.
- **T-375B.4** W-375.17 may use "..." as written or the one-character ellipsis.
- **T-375B.5** W-375.10's {k} is the number of different rows among the problems listed. "and {k} more": {k} = `problems_total` minus the
  lines shown; a full stop after it is allowed.
- **T-375B.6** "The file needs a {column} column." may say "a" or "an" (the spec's "a Email" reads badly; cosmetic, not raised with Iggie).
- **T-375B.7** The template is the BOM, the 17 headers joined by commas, then CRLF. Nothing else.
- **T-375B.8** W-375.8 names the unread columns in file order, joined by ", ", as their headers read (spaces at the ends trimmed).
- **T-375B.9** File limit: a file of about 1.2 MB is refused and a small one taken; the exact byte at 1 MB is not pinned. `.xlsx` and `.txt`
  are refused.
- **T-375B.10** Whole-file problems (NO_ROWS, TOO_MANY_PEOPLE, TOO_MANY_ROWS) show their words anywhere on the page, with no Add and no
  preview. A missing required column shows its line and no Add; whether a check call is still made is not pinned.
- **T-375B.11** On a phone Upload staff may wrap below Export (never above); on desktop it is on Export's line, to its right.
- **T-375B.12** Reading every 3 seconds: at most one read in 2.6 s of real time, a read within 1.5 s after the page clock moves 3.1 s, none in 12 s after
  the upload ends.
- **T-375B.13** The upload page itself while paused is not pinned (the spec only hides the two buttons).
- **T-375B.14** The preview table is found by its Email column; no caption is pinned.
- **T-375B.15** (child lock nh-375-page.1, NH-512) AC-B2's employee is turned away once the app has sent them to `/start` and that page is
  drawn. The test waits for both instead of judging the address 800 ms after the page load, which failed on a slow machine. The 800 ms
  stays after that, so a late upload call or a late return to the page still shows.

## Words (all from spec section 5, tested as written)

W-375.0 to W-375.23, W-375.T. "and {k} more" is from AC-B4's own text. Nothing new.

## Company walk (AC-B7)

A's HR adds an upload, signs out from the menu, and B's HR signs in **in the same page load** and reaches the page inside the app (no
reload). So an upload kept in memory (a root service), in session storage or anywhere else across sign-ins shows up as a red. The page
must read `GET current` with the signed-in person's own token each time it opens.
