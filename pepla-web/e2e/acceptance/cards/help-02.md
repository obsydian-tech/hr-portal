# HELP-02

Card: HELP-02 Help pictures: HR sees who is starting (NH-159)

Test files: `help-02.spec.ts`, `support/help-02.ts`

Spec: [NH-159](https://obsydian.atlassian.net/browse/NH-159)

Locks: acceptance-lock/help-02, acceptance-lock/help-02.2, acceptance-lock/help-02.3, acceptance-lock/help-02.5

`help-02.spec.ts` adds a `watcher` to the recorder (`support/help-02.ts`): it
sees the scroll position, a shown masked value, the full made-up ID number in
the page text, and every email and phone number the page shows.

## HELP-02.3 (15 Nov 2026, with ONB-09 / NH-166)

- `journeys/sign-in.e2e.ts` sends each person's `step` from `HELP_NEW_EMPLOYEE_STEPS`, so the
  HELP-01 HR home picture shows the four steps instead of "Not set". AC-11 holds the new hash.
- Both help references (`support/journey-harness.ts` signInReference, `support/help-02.ts`
  whoIsStartingReference) answer the step too, and wait for every web font the page uses
  (`support/fonts.ts` settleFonts) before each picture. `e2e/support/help.ts` does the same
  before each help picture. Before this, a picture taken before a Google font had swapped in
  missed its reference by 0.011 (desktop) to 0.017 (phone) on CI, about one run in three.

## HELP-02.5 (15 Nov 2026, with ONB-03 / NH-169)

- ONB-03 adds an "Add new employee" button to the HR home page header. On the phone picture of HR
  home this moved the bottom 110px by 0.0045 against a limit of 0.002 (hr-portal #329).
- Only the AC-3 "no caption bar" limit changes, 0.002 to 0.01. The password and ID checks keep their
  limits. A caption bar left on screen measures 0.043 on the desktop employee page, so it still fails.

## HELP-02.8 (10 Dec 2026, nightly 10 Dec red on AC-8)

- The 10 Dec nightly failed AC-8 in both attempts: phone 01-hr-home 1466 px (0.1113%) and phone
  03-documents 1446 px (0.1098%) differed between help run 1 and help run 2, just over the 0.1% line.
  The cause was not found (onboarding-cards/specs/HELP-02-AC-8-PHONE-DIFF.md): the pictures could not
  be seen.
- AC-8 now explains a red. For every picture whose bytes differ between the two runs it measures the
  pixels exactly as help-retake.py does (compare -fuzz 2% -metric AE), finds the box around them and the
  separate areas inside it, names them in the failure message, and attaches run 1, run 2, the
  difference picture and a close-up (`support/help-02.8/explain.ts`).
- The rule does not change: help-retake.py still decides, the 0.1% line and the 2% fuzz stay, and a
  green run attaches nothing. Nothing outside AC-8 moves.
