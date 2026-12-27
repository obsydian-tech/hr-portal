# NH-321 step B · The CV card on the candidate record: lock nh-321-page

Spec: `onboarding-cards/specs/NH-321.md`, D-321.18 to D-321.20, "Screen words" (W-321.1 to W-321.10) and "Step B" (AC-B1 to AC-B12).
Kit: `recruitment.html` "Candidate: overview, with a CV" (and phone) and "Remove the CV" (and phone), design system PR 82, main `40cfe2b`.
Tests: `nh-321-page.spec.ts`, browser against a stand-in of step A's five routes (`support/nh-321-page/cv.ts`), at 1280 and 390. AC-B11 is a
guard and passes before and after; every other test fails until the card is built. No dev test: AC-A15 of step A is this card's one.

Locks: one squashed commit on develop, pushed as `acceptance-lock/nh-321-page` (the spec, its support file, this note, the timing line in
`scripts/ci/acceptance-spec-seconds.json`) and `acceptance-lock/nh-301.4` (child lock, `support/nh-301-b/world.ts`: the hiring manager
stand-in answers the record's new `GET /v1/candidates/{id}/cv` with 404; before, it counted that read as a call nobody knows).

## Moved by NH-477 (child lock nh-321-page.1)

W-321.4 now reads "{file name} couldn't be accepted. Save it as a new PDF and upload it again." (D-446.15, plain apostrophe). It stands in both
places that showed the old sentence: on the file's row when the server refuses, and on the field (or under the CV on a Replace) when the page
refuses before any call (D-477.1). Every other message is unchanged (D-477.2). Moved: AC-B3, AC-B4 (`NOT_A_CV_FILE`) and AC-B12. AC-B10 also
looks at a refused file's row, on a first upload and on a Replace. Spec: `onboarding-cards/specs/NH-477.md`.

## Design system: no sync in this card

PR 82 changed only the kit page `ui_kits/recruitment.html` and its notes. No component, token or style moved, so the app stays on the ref in
`sync.json` (`3cab6e2`, which rec-ui-07 AC-9 pins) and the builder runs no sync. `npm run verify:design` must stay at 0 problems: use the design
system's file upload, not a bare file input.

## Choices these tests make where the spec is silent (T-321B.x)

- T-321B.1 A file is taken when its name and its browser type agree: `.pdf` with the PDF type; `.docx` with the Word type or no type. The name
  is read in any letter case. Anything else, `.docm` included, says W-321.4 (the words of NH-477, above). Any `.doc` name says W-321.5.
- T-321B.2 The link call sends the type the page decided (a `.docx` with no browser type goes as Word), the file's own name and its size.
- T-321B.3 An empty file is refused with no call and exactly one of the card's messages. The spec has no words of its own for it, so any one passes.
- T-321B.4 `NOT_A_CV_FILE` shows W-321.4 (the words of NH-477, above) inside a file row (a list item). "Your change could not be saved. Try again." may stand anywhere in
  the page's main area, once.
- T-321B.5 Cancel upload stops the upload and saves nothing, even when the file arrives anyway. Pressed while the link is still being asked
  for, the file is not sent. Pressed during a Replace, the earlier CV stays on screen.
- T-321B.6 Replace may open the file chooser at once or show the upload control first. The earlier CV stays on screen after a refusal or a failure.
- T-321B.7 The new tab must have no opener. How that is done is the builder's choice. A failed Open leaves no extra tab.
- T-321B.8 The kit's dialog title does not break a long word with no hyphen or space, so at 390 the Remove dialog runs off the screen for a name
  like `Curriculum_Vitae_..._signed.pdf`. That is a design system gap and is not tested. The card's own row is tested with such a name.
- T-321B.9 No card is drawn while the CV read is out.
- T-321B.10 At 390 Open, Replace, Choose file and Try again are the large size. The row's own remove button keeps the component's size.
- T-321B.11 The kit's own control words "Choose file" and "Close" are allowed beside the spec's words.
- T-321B.12 The style rule (AC-B12) covers `candidate-record.page.ts` and any file directly in `features/recruitment` that names `/cv`.
- T-321B.13 An open record that moves to another candidate drops everything of the first: a late read, or an upload on its way, never shows
  or saves on the second.

## The builder also changes four help journeys (not locked files)

`e2e/journeys/schedule-an-interview.e2e.ts`, `cancel-an-interview.e2e.ts`, `read-the-panel-scores.e2e.ts` and `decide-on-a-candidate.e2e.ts` open
the record and stop on any call they do not answer. Each needs one more line that answers `GET /v1/candidates/{id}/cv` with `{ cv: null }`. Without it
nh-288-help, nh-290-help, nh-295-help and nh-311-help fail. No locked line moves for this.
