# REC-17 · Last heard from, and the two gone-quiet flags (NH-307, amber)

Spec: `/mnt/project-files/onboarding-cards/specs/NH-307.md` (spec check rounds 1 and 2 passed 28 Nov).
Tests: `rec-17.spec.ts`, support in `support/rec-17/` (`world.ts`, `dev-ids.json`; nothing in any other support folder is changed). The seed
is `seed_rec17` in `scripts/ci/seed-dev.py`, its ids `support/rec-17/dev-ids.json`.
Lock: `acceptance-lock/rec-17`. Child locks for the older suites this card moves: named in "Child locks" below. **Every lock name is checked
free with `git ls-remote --heads origin 'acceptance-lock/rec-17*'` (and for `rec-15c.<n>`) on the day it is pushed, never taken from this
file.** Nothing is pushed before the lock check passes.

Run (no backend, about 1 minute): from `pepla-web`,
`npx playwright test -c e2e/acceptance/playwright.config.ts rec-17 --project desktop-1280`

## Pinned by the test writer where the spec is silent

Written out at the top of `rec-17.spec.ts` as D-T-17.1 to D-T-17.8 (stored field names and the record answer for an old row; what a "pass"
of flags is; the rule limits as `{ setting: ... }` conditions and the draft marker row; the replied answer and the save error; one
`UpdateItem` for the date; the contents of `signals_seen`; no note route; the go-live variable on `getCandidate` too). One more, found while
proving the tests:

- **Tiles (answer from the lock check, was D-T-17.9).** Since REC-09's PR 583 every candidate keeps their own tile and the "N items require
  attention" summary is an extra row, so each quiet candidate has a tile with days and source and these two rules need no special case in the tiles file.

## Open points for the business analyst (not tested, nothing pinned)

- **Spec gap (D-T-17.8).** Rule 1 names the Lambdas that read the go-live day as "the ones that read flags and the hourly job"; the record
  answer (`GET /v1/candidates/{id}`, rule 5) reads it too for a row with no date. The tests need `LAST_HEARD_COUNTS_FROM` on four
  Lambdas: `evaluateIntelligenceRules`, `getIntelligenceTiles`, `monitorTalentFlowSLAs`, `getCandidate` (AC-15).
- The hourly job "touches" a quiet row (`quiet_checked_at`, at most once a day) so the stream job judges it; the tests do not pin that
  way (D-T-17.2: any mechanism that makes the flag after the clock moves passes).
- The 401 for an unsigned caller is answered by the Lambda too (the gateway's own 401 comes first on AWS); the test judges the Lambda.
- Replied route: the spec lets the builder choose the Lambda. The tests find it through Terraform's route key. The throwaway build puts it
  in `updateCandidate` (no new role, so none of the 11 older IAM locks move for it).
- Nothing tested: the REC-UI-07 words ("Candidate replied", "Last heard from {date}") and the labels of the two settings.

## What these tests must catch

One line per criterion, then the standing holes of earlier cards that apply. A plant per line is in `planted-faults.py` (run log:
`planted-faults-run1.log`).

1. AC-1 a new candidate starts at its application time with source APPLIED; an old row reads as the later of createdAt and go-live; no
   read, tile or flag writes the field; no go-live day means createdAt.
2. AC-2 only ACCEPTED or DECLINED moves it (not WITHDRAWN, not EXPIRED by the clock, not a repeat answer); only a person marking an
   interview done or the last vote moves it, and then to the scheduled time when past; nothing else moves it (did not happen, cancel,
   reschedule, stage move, a score, a draft sent); never back in time, never into the future; a failed write leaves the real action done and
   logs one line with a source and a company id and nothing else.
3. AC-3 replied: Recruiter and the candidate's own hiring manager only; 403 before any AWS call; 401 unsigned; 404 for another company and
   another manager's candidate; 409 for Hired and Not hired; a company in body, query, path or header changes nothing; no Idempotency-Key.
4. AC-4 the record carries `{ at, source }` for the Recruiter and the hiring manager and never for a panel member; the list is closed
   (OpenAPI too); the list answer is unchanged.
5. AC-5 days are worked out from the clock when flags are read (tiles and hourly job), never from a snapshot.
6. AC-6 the approved title at the company's own days, only in open stages, not with an interview still to come (a past or cancelled one does
   not stop it), to the right people only, ids and numbers only in the event row and tile, one "No recipient" line.
7. AC-7 the strong flag from the line (4.0, 3.9 is plain, no score and old votes are plain), one flag, one tile, one event row, one draft;
   a later score swaps the tile and sends no second draft; the plain notification already sent stays.
8. AC-8 defaults 5 and 4.0 in a new company's pack (run by the real seed); out-of-range saves refused naming the field; per company and per
   locked version; an existing company gets both rules from the built-in copies with no new version and no candidate locked.
9. AC-9 a recorded reply or an interview done clears the tile and the next flag; the cooldown stops a repeat before the days pass again.
10. AC-10 one check-in draft per candidate by either rule (an open offer draft does not block it); one marker; nothing queued or mailed by a
    rule; after a send or dismiss, another only after the days from that time and only while still quiet; B's draft is B's.
11. AC-11 the pack holds the two rules and nothing that reads a mood; the six retired ids fire for nobody; mood changes no flag; the old
    calculator is gone from the three Lambdas and the shared rule files.
12. AC-12 company walk (B's caller everywhere; a guest vote writes the interview's own company); the writers sit after the real action; the
    helper reads nothing from a request.
13. AC-13 no model client in the card's files; no name, address or phone in any log line.
14. AC-14 seed ids and script by text; the dev check (login, flag with days and source, replied clears it, B sees none of A's) runs on pepla-dev.
15. AC-15 no wildcard action, one Terraform variable, four Lambdas, no data row in Terraform, the go-live day read only for rows without the
    field.

Standing holes that apply: a new Lambda role trips 11 older IAM locks (this build adds no role); company never from body, query, path or
header (AC-3, AC-12); the dev seed is one set per width (AC-14: `quietDesktop` and `quietPhone`); no "Masked" in wording (none used).

## For the builder

- The replied route goes in `updateCandidate` (route key in `talent-flow-apigateway.tf`); no new role. Its role already has GetItem, UpdateItem
  and Query on the state table.
- The draft marker is cleared by an `UpdateItem` that sets `cleared_at` (no delete), so no existing role gets a new grant and no older IAM lock
  moves for it. The next marker write is allowed over a cleared one (`attribute_not_exists(PK) OR attribute_exists(cleared_at)`).
- The seed reads the go-live day from `talent-flow-infra/env/dev.tfvars`. The real day goes in the pull request.

## Older lines this card moves (child locks, one commit each)

Found by running every older suite on the throwaway build and again on clean develop (`older-suites.log`). 17 older tests went red; 8 were the
throwaway's own gaps (route labels and the closed schema in `api/openapi.yaml`, fixed in the build and listed under "For the builder"). **9 lines
really move.** Each has its child lock, with the name checked free with `git ls-remote --heads origin '<lock>*'` on the day it is pushed:

| Older suite | Moved lines | Child lock (free on 28 Nov) | The change |
|---|---|---|---|
| `chat-15.spec.ts` | AC-12 | `chat-15.8` | the added route `candidate_replied` is allowed (the one added resource) |
| `rec-06.spec.ts` | AC-1, AC-2 | `rec-06.3` | the two date fields may change on the candidate row, and one update that sets only those two fields (no other field, no remove) is not a write outside the transaction |
| `rec-09.spec.ts` | AC-1 | `rec-09.3` | the Standard pack holds the nine rules and the two gone-quiet rules |
| `rec-15c.spec.ts` | AC-10 (three lines), AC-16 | `rec-15c.4` (built on `rec-15c.3`; push only after PR 578 merges) | `last_heard_from` is a field of the record for the Recruiter and the hiring manager, and of `CandidateRecord` |
| `rec-16.spec.ts` | AC-6 (c) | `rec-16.6` | `offers.mjs` is as on develop apart from lines that mention `markHeardFrom`, `last-heard` or `REC-17`, and exactly these three lines: `return convertOffer(ctx, row, after, at);` (develop's), `const done = await convertOffer(ctx, row, after, at);` and `return done;` |

The rec-16 line is the only one that pins the builder's shape: write the answer as `const done = await convertOffer(ctx, row, after, at);`, the date
write on its own `markHeardFrom` line, then `return done;`. Any other new line in `offers.mjs` goes red.

## For the builder (additions)

- `api/openapi.yaml`: the replied operation carries `security: CognitoJWT`, `servers`, `x-tenant: token` and `x-roles`; `last_heard_from` is a closed
  object with `at` and `source` required. Add the walk row `POST /v1/candidates/{id}/replied` to `scripts/tenancy/ten-04-rows.json` and regenerate
  `openapi.d.ts` (`npm run api:types`).
- The tiles file must not name the two rule ids in code (rec-09 AC-1). No roll-up special case is needed (REC-09 PR 583 keeps a tile per candidate).
- An interview that is still ahead cannot be marked done (the real route answers 409), so the "never in the future" line is judged on the helper's
  text (`Math.min(asked, now)`); keep that form or a test will go red.
