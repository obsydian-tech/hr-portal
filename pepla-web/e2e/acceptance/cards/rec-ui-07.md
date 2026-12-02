# REC-UI-07 · "Candidate replied" button and "Last heard from" line on the candidate record (lock rec-ui-07)

Card: NH-308 (epic NH-223). Tier green (screen only: no new route, field, role, header or Terraform change; the backend is REC-17, NH-307,
PR 585). Spec: `onboarding-cards/specs/REC-UI-07.md` (spec check round 1 NOT READY, fixes F-1 to F-6 and S-1 to S-11 applied, round 2
PASS). Words: only Iggie's rule 7 picks in the spec: "Last heard from {date}" and "Candidate replied", plus the reused "Your change
could not be saved. Try again." and "This candidate could not be found.". Decisions D-RUI-07.1 to .10 in `onboarding-cards/DECISIONS.md`.

Lock: `acceptance-lock/rec-ui-07`, one squashed test commit (name checked free with `git ls-remote --heads origin 'acceptance-lock/rec-ui-07*'`
on the day it is pushed, never taken from this file). It stands alone: no older locked line moves (see "Older suites" below). Build branch:
`feat/rec-ui-07-candidate-replied` into `develop`, one builder.

Run (no backend, about 4 minutes both widths): from `pepla-web`,
`npx playwright test -c e2e/acceptance/playwright.config.ts rec-ui-07`

## Files in this lock

- `rec-ui-07.spec.ts`: AC-1 to AC-9 in the no-backend run at 1280 and 390 (AC-7, the seed check and the sync check run once at 1280; the
  phone and one-line-high checks of AC-8 run at their own width), AC-10 `@pepla-dev` (once per width).
- `support/rec-ui-07/replied.ts`: the fake of `POST /v1/candidates/{id}/replied` (installed after the harness, so it answers first), the
  wrapper that puts `last_heard_from` on the record answers of the candidates a test dated (as `pending.ts` and `hired.ts` wrap
  `record.recordOf`), the page helpers. `record.ts` and the harness do not move.
- `support/rec-ui-07/dev-ids.json`: one Interview candidate per width for AC-10, read by the tests and by `seed_rec_ui_07`.
- The planted-faults script is NOT in the lock (it holds the throwaway page's code): it is at `/mnt/project-files/onboarding-cards/rec-ui-07/planted-faults.py`, with the throwaway page beside it.
- `scripts/ci/seed-dev.py`: `seed_rec_ui_07` (company A, last heard from 3 days before, put back every run) and its call. The builder does
  not touch it.

## What the builder must match (names the tests read)

- The row sits at the top of the Overview's left stack (the first child of the stack that holds the Next step card): one block, a `div`
  with `pp-inline` (any `pp-*` modifier), holding the line and then the button, no `style` attribute, no class outside `pp-*`.
- The line is a `[role="status"]` element whose text is exactly `Last heard from {shortDate}`. It is the same DOM node before and after a
  press (change its text, do not re-create it: no `@for`/`track`, no `@if` that flips).
- The button is a `<button>` named exactly "Candidate replied", `ppButton` with the default appearance, no icon, `[size]` large when the
  page's own `phone()` is true and medium otherwise; `[busy]` while the request is out plus `aria-disabled="true"` (never `disabled`).
- Shown when the record answer carries `last_heard_from` with a date that parses (the line) and the stage is Applied, Screening,
  Interview or Offer (the button). Not drawn on the other tabs.
- The press: `this.api.call('POST', '/v1/candidates/{id}/replied')` with no body and no key; the answer is applied only if `run` is the
  same as when it was pressed; a 404 or 409 reads the record once more; every other failure keeps everything and shows `SAVE_FAIL`.
- The row's code names no role. The source file is read as text (AC-7): an `@if` block in the template holds "Candidate replied", and the
  words "Last heard from" are in that block or in a class member (a `computed` is fine); a class member sends to `/replied`; a part reads
  `last_heard_from`. None of `hr_staff`, `manager`, `panel`, `perm-`, `isRecruiter`, `groups`, `roles` in those parts (comments are not read).
- No design system change (`sync.json` and every synced file as they are, no new file in `src/styles/design-system`).

## What these tests must catch (the bar, from the spec; one planted fault per line in `planted-faults.py`)

1. The line reads the SAST day, once, on Overview only, no source code (utc-day, shows-source, line-on-notes-tab).
2. No field or an unparsable date draws neither line nor button, never "null" or "Invalid Date", and nothing of the last candidate stays when
   the address moves inside the app (no-date-check, stale-line-after-moving).
3. The button shows on four open stages and on a pending Not hired, never on Hired and Not hired; default look, no icon (button-on-hired,
   button-not-on-pending, button-primary, button-icon).
4. One press, one bodiless request with no key and no company id; a second press in flight sends nothing (Enter, Space, click, forced
   click); busy and aria-disabled, never `disabled`; the line takes the answer's date; no second record read; same DOM node; no new text
   (idempotency-key, sends-a-body, company-in-query, no-in-flight-guard, disabled-attribute, no-busy-state, browser-clock,
   rereads-after-200, new-message-after-200, region-recreated).
5. Every failure keeps the line, re-enables the button, shows the message once and clears it on the next good press; only 404 and 409
   re-read; 404 shows only not-found (no-message-on-failure, stays-busy-after-failure, no-reread-on-409, no-reread-on-404, reread-on-500,
   message-not-cleared, trusts-any-200).
6. Safety: no company id in any request; A's held press answer arriving after B's sign-in, or after the address moved to another candidate,
   changes nothing there; B with A's id sees only not-found (late-answer-applies, late-answer-clears-busy; the same-tab sign-out walk of
   AC-6 (b) is the company-B counterpart).
7. No role name in the row's code (role-in-the-code).
8. Phone: line and button on screen, not under the top bar, 48 px button, no sideways scroll; one line high at 1280 (medium-button-on-phone).
9. Kit and words: `pp-*` only, no style attribute, placed first in the left stack, sync pinned, only the two phrases (style-attribute,
   own-class, row-at-the-bottom, new-words, old-word, design-system-bump).
10. Dev: the seed is three days (not eight) and clears old rows; AC-10 judges the real route after merge (seed-eight-days,
    seed-keeps-old-rows; AC-10 itself runs only on pepla-dev).

Standing holes that apply (LESSONS): same-tab sign-in with no reload (AC-6 b); another company's id is not-found, not a refusal message
(AC-6 d, AC-10); a new request header must also be in CORS `allow_headers` (AC-4 asserts there is none); one squashed test commit; seed one
set per width; grep pending lock branches for any file this card touches (done: none of these files is touched by rec-13b, int-ui-07.1/.2).

## Choices the test writer made (the spec is silent; the checker judges them)

- **D-T-07.1 The line is found by its role.** `main [role="status"]` whose text starts "Last heard from"; the spec asks for `role="status"`
  (R-4.3) and no other hook is named. The row is the lowest ancestor holding both the line and the button.
- **D-T-07.2 Pending Not hired.** The record fake carries `not_hired_pending` for AC-3 through `pendingRecords` (the REC-UI-02.7 wrapper), and
  the test also asserts the waiting line shows, so the case is the real one.
- **D-T-07.3 An answer with an unusable date (AC-2, AC-5).** `null`, no `at`, `""`, `"nope"` and a number all draw nothing. After a
  press, a 200 whose `last_heard_from` is missing or whose date does not parse is a failure (R-4.5 "no usable `last_heard_from`").
- **D-T-07.4 The forced click.** A working button may let a mouse click fall through to what lies under it (the kit sets
  `pointer-events: none` on a busy button), which moves focus to `main`. The test sends a forced click and one straight to the handler
  (`dispatchEvent('click')`), checks focus before the forced click and again after the test puts focus back, and never asks that a
  forced mouse click leaves focus alone.
- **D-T-07.5 Tab title after a 404 re-read is not pinned.** The page keeps the candidate's name in the tab title after a 404 re-read (today's
  `show()` does not reset it). AC-5 looks at the page's `main`, not the title; the build review may note it. A same-tab sign-out never shows
  it to B (AC-6 b reads B's title).
- **D-T-07.6 The row's classes.** The spec's row classes are `pp-inline pp-inline--between pp-inline--center`; in the design system
  `--center` comes after `--between` and wins, so the two do not make "line left, button right". The tests pin `pp-inline` and `pp-*`
  only, and at 1280 that the line is left of the button on one line. See the leftovers.
- **D-T-07.7 Dates.** A date that is "today" can never come from the page: every answer is a day the page clock (19 Nov 2026) is not on.
- **D-T-07.8 AC-10 on dev.** The line is judged to read the 3rd or 4th day before today in Johannesburg, then today (before or after the
  press) and again after a reload. The test fails, not skips, when `E2E_B_HR_*` is not set (as REC-UI-02 AC-P8 does).
- **D-T-07.9 Seed checked as text** (AC-10 seed test, no-backend run) because the seed is the only thing the dev run depends on that the
  fakes cannot see.

## Older suites run on the throwaway build

Throwaway build (the correct page, never committed), both widths: rec-ui-02 (record, notes, hired, offer-tab, pending, reopen, spec), int-ui-01, int-ui-02, rec-ui-05: 674 passed, 63 skipped, 1 failed (int-ui-02 AC-3 desktop, passed alone on re-run). On today's develop the new tests are red (43 failed, 8 passed: the planned guard tests).

Planted faults: 39 of 40 caught. `late-answer-clears-busy` is an equivalent change, not a hole: `open()` already sets `replying` to false on every address move, so clearing it early is not visible. The seed fault `seed-keeps-old-rows` was first missed and the seed text check was tightened; it is caught now.

## Leftovers (for the lock check and the build review)

1. **Spec: `pp-inline--between` and `pp-inline--center` together.** In `components.css` `.pp-inline--center { justify-content: center }` comes
   after `.pp-inline--between` and wins, so the row would centre both items. The tests do not pin the two modifiers; the build should use
   `--between` only (line left, button right), and the build review checks the picture.
2. **Tab title after a 404 re-read** keeps the old candidate's name (today's `show()`); not pinned (D-T-07.5).
3. The `/replied` answer is typed loosely in `openapi.yaml` (spec leftover 2); the fake sends the record's stricter object.
4. `markHeardFrom` is best effort (spec leftover 3): backend, not tested here.
5. NH-301's spec must reuse this row for the hiring manager's page (spec R-7).

## For the lock checker and the build review

1. Build with `pp-inline--between` only (not `--center` as well): the spec's two modifiers together centre both items (D-T-07.6).
2. The tab title after a 404 re-read keeps the old candidate's name; not pinned (D-T-07.5).
3. AC-7 reads the source as text: "Candidate replied" must sit inside an `@if` block in the template, and "Last heard from" in that block or a class member.
4. Round 1 fixes: AC-6 (c2) now pins `late-answer-clears-busy` (A pressed, moved to C, C pressed, A's late answer must not clear C's busy state); AC-7 drops API path strings such as '/v1/roles/options' before matching role words (a read of the field inside `open()` is now fine); the fault script moved out of the lock.
