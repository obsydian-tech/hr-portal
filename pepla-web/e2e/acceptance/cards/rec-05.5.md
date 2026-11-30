# REC-05.5

Card: REC-05.5 · Offer expiry reads each company's offers, not the whole table (Jira NH-328, amber). Leftover L-1 of REC-05 (NH-239).

Spec: `onboarding-cards/specs/NH-328.md` (rules 1 to 9, AC-1 to AC-9), checked in `NH-328-spec-check.md` and
`NH-328-spec-check-round-2.md`; decisions D-328.1 to D-328.5 in `onboarding-cards/DECISIONS.md`.

Locks: `acceptance-lock/rec-05.5` (this card's tests) and the child lock `acceptance-lock/rec-09.7` (two rec-09 support files).
Build branch: `fix/rec-05.5-expiry-per-company`. The builder merges both lock commits.

## Files

- `rec-05.5.spec.ts` (new): AC-1 to AC-9.
- `support/rec-05.5/world.ts` (new): offer rows in createOffer's shape (with GSI2PK and GSI2SK) and their live locks, a company row
  whose id is not a company id, and the job run with page sizes and a keyed failure. It reads `support/rec-05` and changes nothing there.
- `support/rec-05.5/hook.mjs` (new): a preload for one job run (through NODE_OPTIONS, next to REC-15's clock). It sets the fake's Scan
  and Query page sizes and refuses either one company's GSI2 Query (by `IndexName GSI2` and the GSI2PK value) or the companies-table
  Scan. This is the AC-6 failure hook the spec asks for; the `support/rec-05` fake's own `world.fail` counts calls by operation only.
- `cards/rec-05.5.md` (this file, force-added: `*.md` is in `.gitignore`).
- Child lock `rec-09.7`, a separate commit: `support/rec-09/policy-lines.json` key `monitor_slas` gains exactly
  `Allow dynamodb:Scan arn:aws:dynamodb:af-south-1:000000000000:table/${local.tf_tenants_table} null`; `support/rec-09/world.ts`
  `offerRowOf` gives its rows `GSI2PK = TENANT#<company>#OFFER` and `GSI2SK = <drafted_at>#<id>`. `rec-09.spec.ts` does not change.

## What runs where

All lines: no-backend run, once, at 1280 (nothing has a screen width). No pepla-dev line: the final check reads the job's own log after
the dev apply.

Expected on develop `655721e` before the build: AC-1, AC-2, AC-5 ((a) and (c)), AC-6, AC-8 and AC-9 ((b)) fail. AC-3, AC-4, AC-5 (b),
AC-7 and AC-9 (a) pass on develop and must keep passing. With the child lock alone on develop, rec-09 AC-10 fails on the one
policy line until the builder adds the grant.

## Choices the test writer made where the spec is silent

- D-T-5.5.1 OFFER_ROW_SKIPPED and OFFER_READ_FAILED are one JSON object per log line (JSON.stringify), as the job's other event lines,
  with exactly the fields rules 4 and 6 name: `{ event, tenantId, count }`, `{ event, tenantId, error }`, `{ event, error }`.
- D-T-5.5.2 A company row whose id fails TENANT_ID_PATTERN is never named in any call (other than the company list's own page keys) or
  any log line, the "Module off, skipped" line included.
- D-T-5.5.3 The finish line's `companies` and `offers` are not pinned by a test (counts only, rule 9); the final check reads them on dev.
- D-T-5.5.4 AC-4's values were recorded on develop `655721e` from the same world and the same run (the test passes there).
- D-T-5.5.5 AC-8 does not lock "no other .tf file changes" (a lasting test cannot pin every Terraform file); it locks the two
  policies exactly, the one Scan line on the job's role, and no moved or removed block naming the job. The rest goes to the build review,
  with AC-9's file list (spec R2-1).
- D-T-5.5.6 AC-6's "company list refused" run holds one missed interview of company A (REC-09 rule 2). Rule 6 is judged by its
  result: the same interviewMissedAt/Id/Slot write on that candidate as a normal run, not by the interview Scan (the Q-1 card will
  remove that Scan). Lock check round 1, F-1.
