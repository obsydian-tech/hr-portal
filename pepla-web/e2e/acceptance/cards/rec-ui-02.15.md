# REC-UI-02.15 · STAGE-PATH-1: the hiring stages in one row on desktop

Child lock on REC-UI-02 (3 Dec 2026). Lock: `acceptance-lock/rec-ui-02.15`, one squashed test commit on develop. Spec:
`onboarding-cards/stage-path-1/STAGE-PATH-1.md` (green, small). Step 1 of 2; step 2 (the phone's short line) is a later card.

## What changes

- The design system kit draws the 13 desktop candidate record frames without `pp-progress-tracker--vertical`; the phone frames stay
  vertical. `support/rec-ui-02/record-kit.ts` is captured again at that kit ref with
  `onboarding-cards/stage-path-1/gen-record-kit-15.py`: the desktop `main` and `path` lists lose the vertical class, the `ref` and the
  header comment move, nothing else. AC-R14's first test reads the new ref in its title and its `ref` check.
- New `stage-path-1.spec.ts` (AC-1 to AC-6): one row at 1280 (and at 768), states and the days line in their column, nothing cut off,
  nothing above the path moved, the phone exactly as today, the same list and words at both widths.

## What the builder does

`candidate-record.page.ts` line 139: `[vertical]="true"` becomes `[vertical]="phone()"`. Nothing else.

## What does not change

Every other REC-UI-02 test, the words of the path, `PpProgressTracker`, `record.ts`, `sync.json`. No dev test.
