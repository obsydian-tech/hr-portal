# REC-UI-06 step B · the Flags page (child lock rec-ui-06.1)

Card: NH-232 (epic NH-223). Tier red. Spec: `onboarding-cards/specs/NH-232.md` rule 8 and B-1 to B-7, with the checked flags map
`onboarding-cards/specs/NH-232-flags-map.md` (round 2 PASS; its amber points A-1 to A-3 were written into the map before these tests).
Decisions D-232.1 to D-232.17 in `onboarding-cards/DECISIONS.md` (D-232.16: how the gone-quiet numbers are written; D-232.17: the save button
reads "Save changes"; both rule 7a).
Lock order: `acceptance-lock/rec-ui-06` (step A, merged in PR 607), then `acceptance-lock/rec-ui-06.1` (this one, one commit on develop).

## Files in this lock

- `rec-ui-06.1.spec.ts`: B-1 to B-6 and rule 10 (no-backend run, 1280 and 390; the phone test at 390 only), B-7 (`@pepla-dev`, once at 1280).
- `rec-ui-06.spec.ts` AC-1 (moved): the Recruitment settings group holds the built pages in the kit's order, now eight with Flags.
- `support/rec-ui-06.1/world.ts`: the companies' saved rules and the rows each must draw, written out in full from the flags map.
- `support/rec-ui-06.1/engine.ts`: runs the real `withAddedRules`, `FLAG_TITLES`, `ADDED_RULES` and the real save check
  (`validate('INTELLIGENCE_RULES', …)`) in a separate Node process. The save check judges every save; the rest is used on pepla-dev only.
- `support/rec-ui-06.1/kit.ts`: generated from the kit screen "Intelligence rules" at the synced ref by
  `onboarding-cards/rec-ui-06.1/gen-kit.py`. Never typed by hand.
- Step A's fakes (`support/rec-ui-06/settings-fake.ts`, `world.ts`) are read, not changed.

## What the builder must match (names the tests read)

- Route `/hire/settings/flags` (Admin only, as step A); entry "Flags", icon `zap`, between Time limits and Mood scale.
- `main`: breadcrumb "Recruitment settings" > "Flags", `h1` "Flags", no description line, the boxed version badge with "Live", the line
  "{n} flags, {m} on", one card titled "Flags" with one table: hidden caption "Flags", columns Flag · Threshold · Shown to · On, no Actions.
- Per row: cell 1 the kit title; cell 2 the Threshold text or nothing; cell 3 a `ul.pp-role-group` named "{title} is shown to" holding
  `.pp-role` items with `.pp-role__text` "HR" (icon user-cog) then "Hiring manager" (icon user-plus), or nothing at all; cell 4 one
  `role="switch"` named by the title, its visible word "On" or "Off" and the name hidden (`.pp-visually-hidden`), as the kit draws it.
- Reads `GET /v1/config?configType=INTELLIGENCE_RULES&active=true` and `…SLA_THRESHOLDS…`; either failing shows the load failure line.
- Button "Save changes" (busy while the answer is out), the three CHAT-03 lines.
- Design system: the app's `pp-role` has no "HR" role and its `pp-toggle` shows its name as the visible label. Both are app `ds/` changes
  (as step A's `fit` input), no design system repo PR: the kit already draws both.

## Choices the test writer made (the spec is silent; the checker judges them)

- **D-T-232B.1 Save.** The kit's Flags screen draws no Save button. The spec's B-5 needs one, so the page uses the kit's "Save changes" (the
  button of every other settings screen) and the CHAT-03 lines. No new words. Logged as D-232.17 (rule 7a).
- **D-T-232B.2 Row order** is the engine's list, `withAddedRules(stored)`: stored order, then the missing gone-quiet rules in `ADDED_RULES`
  order. Not the kit's sample order (rule 8 and map rule 1 name that list).
- **D-T-232B.3 The On cell** shows "On" or "Off" with the flag's name hidden, as the kit draws it (step A's switches show their name; those
  are form rows, not table cells).
- **D-T-232B.4 An empty cell** has no text and no role item: no dash, no "None" (map: "every other cell is empty rather than wrong").
- **D-T-232B.5 A failed Time limits read** shows the load failure line: without it the gone-quiet numbers could be wrong.
- **D-T-232B.6 A stored gone-quiet value that is not a number** reads as the engine's default (5, 4), as `settingValue` does.
- **D-T-232B.7 The count line** after a save counts the saved switches. Between a switch and Save the tests do not pin it.
- **D-T-232B.8 Rule 10 tests** sit with B-4 (Company B is in the B-4 sentence of the map and rule 10 of the spec); they include the
  sign-out with no reload, as step A's AC-11, ending with a save by B that must hold only B's rules and leave A's row as it was.

## Added after lock check round 1

- F-1: the sign-out test ends with a switch and a save by B (B's rules only, B's version, A's row unchanged, no company in the save).
- F-2: in the changed company, "Missed interview" is saved for HIRING_MANAGER alone and shows "Hiring manager" only.
- F-3: a company holding RULE-QUIET-001 (saved off) but not RULE-QUIETSTRONG-001: both listed, "11 flags, 10 on"; a save appends only the
  missing RULE-QUIETSTRONG-001 copy after the stored rules.

## Moved locked line (proved: the old line red on the throwaway build, the new one green there)

- `rec-ui-06.spec.ts` AC-1: seven entries became the built pages in the kit's order (eight, with Flags), each with its own route.
