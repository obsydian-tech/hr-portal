# REC-UI-06 step A · Recruitment settings, seven Admin-only pages (lock rec-ui-06)

Card: NH-232 (epic NH-223). Tier red. Spec: `onboarding-cards/specs/NH-232.md` (final after two spec checks), decisions D-232.1 to
D-232.15 in `onboarding-cards/DECISIONS.md`. Step A only (not B Flags, not C Agent keys).
Lock order on develop: `acceptance-lock/rec-05.4` (NH-326), `acceptance-lock/chat-03.1`, `acceptance-lock/rec-12.3`, then
`acceptance-lock/rec-ui-06`.

## Files in this lock

- `rec-ui-06.spec.ts`: AC-1 to AC-9, AC-11 to AC-13 (the pages, no-backend run, 1280 and 390; AC-12 at 390 only), AC-10 (the real
  `manageTalentFlowConfig` on REC-12's fake AWS, once at 1280), AC-14 (`@pepla-dev`, once at 1280).
- `support/rec-ui-06/settings-fake.ts`: the browser's stand-in for `GET /v1/config?configType=X&active=true` and `PUT /v1/config/{type}`,
  built from the spec's API table; `defaults` is read from the real `lambda/shared/recruitment-settings.mjs`.
- `support/rec-ui-06/world.ts`: the people (all made up), the seven pages, company A's and B's live settings (with an unknown nested key).
- `support/rec-ui-06/kit.ts`: generated from the kit `project/ui_kits/admin-settings.html` at the synced ref by
  `onboarding-cards/rec-ui-06/gen-kit.py`. Never typed by hand; a design system bump is a child lock.
- Child locks (own commits): `chat-03.1` (chat-03.spec.ts, the admin frame may also hold the Recruitment settings group) and `rec-12.3`
  (rec-12.spec.ts AC-6, company B's empty read may carry the Standard pack as `defaults`).

## What the builder must match (names the tests read)

- Routes `/hire/settings/{stages, seniority-levels, interviews-per-level, what-the-panel-scores, not-hired, time-limits, mood-scale}`,
  `/hire/settings` opens Stages. Anyone not allowed is sent to their own first page with no `/v1/config` request; a visitor to `/sign-in`.
- Nav group "Recruitment settings" right after Hire, seven entries in the kit's order with the kit's icons.
- `main` holds: `.pp-breadcrumbs__item` × 2, `h1`, `.pp-page-header__description` only on Stages and Not hired, one
  `.pp-config-version--boxed` with `.pp-config-version__version` "Version n" and a `.pp-lozenge` "Live" (none when nothing is saved).
- Buttons by name: "Save changes" ("Save levels" on Seniority levels), "Reset to defaults" (Stages, Not hired, Time limits, Mood scale).
  Save has `aria-busy="true"` while the answer is out. The lines "Saved.", "We could not save your change. Try again.",
  "We could not load this setting. Try again." (CHAT-03).
- Field names: switch "Use the Screening stage"; textbox "{level label} label"; Panel size and Interviews inputs in the 3rd and 2nd cell
  of the level's row, each with a name holding the level label and the column word; textboxes "First contact" and "Interview" in a
  `.pp-field--row` with `.pp-text-field__suffix` "hours" and `.pp-field__help` the time; textbox "Mood n" in `.pp-card ol > li` with a
  `.pp-badge` n; switches named by criterion, reason and level label; the card titled "Second confirmation" holds the level switches.
- A refused value has `aria-invalid="true"` (at the latest after a Save press) and nothing is sent.
- Lambda: the change is inside `handleGet` only (AC-10 pins the rest of the file by hash).

## Choices the test writer made (the spec is silent; the checker judges them)

- **D-T-232.1 Levels come from SENIORITY_PROFILES** on Interviews per level and Not hired (one more read each, rule 7), in `order`.
- **D-T-232.2 The Level column shows the read label**, and the hidden input label is "{read label} label" (it does not follow typing).
- **D-T-232.3 Interviews and Panel size fields** have an accessible name holding the level label and the column word (the kit gives
  them none).
- **D-T-232.4 Times** show as days when they divide by 24 ("1 day", "7 days"), else hours ("1 hour", "50 hours"), in the Stages table
  and in the Time limits hint.
- **D-T-232.5 Mood scale Reset** fills each stored mood's label from the pack mood with the same key (a mood with no pack key keeps its
  label).
- **D-T-232.6 Labels** are 1 to 40 characters after trimming and are saved trimmed.
- **D-T-232.7 The refusal** is the design system's invalid state (`aria-invalid="true"`), checked after a forced Save press; no new words.
- **D-T-232.8 Only the fields the Admin changed are written** into the read data; a field typed back to its read value sends the read
  value; key order is kept (AC-4 compares the JSON text too).
- **D-T-232.9 AC-14 saves twice** (change, then put back), because Save is off until a field changes: the version moves by 2.
- **D-T-232.10 A failed save** keeps what was typed, keeps the version and leaves Save on.
- **D-T-232.11 The Lambda hash pin**: AC-10 pins `manageTalentFlowConfig/index.js` outside `handleGet` (spaces aside).
  `recruitment-settings.mjs` is not pinned (the tests read DEFAULTS from it).
- **D-T-232.12 Stages table**: Applied, Screening ("Off" while the switch is off), Interview, Offer, and Hired only when a Hired limit
  is stored; keys are the stage codes (`APPLIED`, `SCREENING`, `INTERVIEW`, `OFFER`, `HIRED`).
- **D-T-232.13 Switch rows**: the kit draws a field label beside a switch with visible "On"/"Off" and a hidden name; the app's
  `pp-toggle` draws its name as its label and step A adds no design system part but `fit`. AC-13 therefore does not require the row's
  `pp-field` classes or `pp-visually-hidden` on What the panel scores and Not hired. Logged as a leftover for the build review.

## Added after lock check round 1

- F-1: AC-11 "A's Admin signs out and B's Admin signs in on the same tab with no reload". A signs out from the account menu, B signs in
  on the sign-in page the app left (no `goto`, no reload), B's read is held, and the page opened from B's sidebar shows no word of A's
  before or after B's answer (Mood scale, Seniority levels, Time limits). Catches a page that keeps the last read across people.
- F-2: AC-2 "Every page" also checks the sidebar has the Admin frame's "Back to Today" (rule 1). Catches the pages drawn in the HR frame.

## Not tested here (for the build review)

- Who gets the over-the-limit email after a Time limits save (F-8, P-31): no email is sent by any test step.
- The look at sizes other than 1280 and 390.
- The order of the seven pages' reads (they may run together).
