# REC-UI-02.13 · NH-312 Group 2: legacy hired rows, one name, AC-RO5 line, company B branch on dev

Child lock on REC-UI-02 (2 Dec 2026). Lock: `acceptance-lock/rec-ui-02.13`, one squashed test commit on develop b3131e3 (after
PR 627, NH-312 Group 1). Spec: `onboarding-cards/specs/NH-312.md`, Group 2 (AC-L1 to AC-L4), plus the company B item added after the
dev run of PR 627. Tests only: no app, workflow, support or dev-ids file moves.

## What moves and why

- **AC-L1** (N-1). A `HIRED` record with `legacy_hired: true`, an `employee_id` and Onboarding on shows no Hired block, none of its
  words and no link to `/hr/employees/...`. Overview half in `rec-ui-02-hired.spec.ts` (Kagiso, the file's own fakes). Offer tab half
  in `rec-ui-02-offer-tab.spec.ts` (the accepted candidate of `offerWorld`, with `hiredRecords(record).set(CAND.accepted,
  { legacy_hired: true })`); it first proves the tab is selected and the offer's state card is visible, then that the block is absent.
  Red on develop b3131e3: `hired()` in `candidate-record.page.ts` never reads `legacy_hired`.
- **AC-L2**. The same record with `legacy_hired: false` still shows the block, title, line and link (`rec-ui-02-hired.spec.ts`).
- **AC-L3**. One name only: `'  Kagiso '` with last name `null`, then `''`, reads exactly `Onboarding opened for Kagiso.`; `'Molefe'`
  with first name `null` reads exactly `Onboarding opened for Molefe.`. Read from the body's raw text (outer spaces trimmed only), so
  a double space or a space before the full stop fails.
- **AC-L4** (L-3). `AC-RO5` line 257 becomes `expect(reopen!.posts()[0]!.status, 'the reopen was answered 200').toBe(200)`; the unused
  `lastRead` line goes. The re-read stays proved by the read-count line above it.

## Company B halves on dev (added after the dev run of PR 627)

`AC-H9` company B failed in the company walk at both widths: it read the sidebar right after sign-in (`openNav`, then
`navLabels(...).includes('Candidates')`), took "Recruitment off" for the walk company (hr-c, Recruitment on) and then waited for `/hr` on
a page that stayed on the record address. Most likely the sidebar had not filled in yet. `AC-N11` (notes) and `AC-R15` (record) used
the same read. `AC-O11`, `AC-P8` and `AC-RO11` branched on a single `count()` of the not-found words right after `quiet(page)`, and did
not log their branch.

All six now share one local helper, `companyBLands(page, tag, candidate)`, copied the same into each file (no support file moves):

1. After opening A's candidate address: `quiet(page)`, then poll up to 20 s until the address is `/hr` or main shows "This candidate
   could not be found.". Anything else fails with what the page showed (the path, whether a person header is drawn, the start of the
   main text). The page is left to settle (`quiet`) and the decision is read again; the second read is the branch.
2. The branch is logged as `<AC> company B (<project>): Recruitment on: "This candidate could not be found."` or `... Recruitment off:
   sent to /hr`, and pushed as a `company B` annotation.
3. Not found: the words are visible and the address is still `/hire/candidates/<id>`. Sent away: the address is `/hr`.
4. On both branches: no person header, no link to A's candidate. Then each test's own checks run on both branches, as before: no
   block, no link to A's employee and none of A's last name or employee id in the page (`AC-H9`), no Notes tab, no timeline, no seeded
   words (`AC-N11`), none of A's names (`AC-R15`), no offers call, no Offer tab, no last name or offer id (`AC-O11`), no 200 answer,
   no "must confirm", no last name (`AC-P8`), no Reopen, no last name (`AC-RO11`).

The missing-login rule does not change: `AC-H9`, `AC-N11` and `AC-R15` still `test.skip` when `E2E_B_HR_*` is not set (their titles
say a skip is not a pass); `AC-O11`, `AC-P8` and `AC-RO11` still fail on it.

What dev should show after this lock and Group 1: the main run logs `Recruitment off: sent to /hr` for the four halves it runs, the
company walk logs `Recruitment on: "This candidate could not be found."` for `AC-H9`, `AC-RO11`, `AC-O11` and `AC-P8` at both widths.
