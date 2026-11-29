# REC-UI-02.8

Card: REC-UI-02 Candidates, step 7: the Offer tab on the candidate record (F-16). Jira NH-280 (epic NH-223, **red**: the tab shows an offer, whose salary is hidden and revealed through the reveal log). Extra Opus security review before merge (LESSONS 28 Nov). Contract change only on the backend side: `GET /v1/offers` lists its `candidate_id` query and its 400. No Lambda, IAM or route change.

Test files: new `rec-ui-02-offer-tab.spec.ts`, `support/rec-ui-02/offer-tab.ts` and `support/rec-ui-02/offer-tab-dev-ids.json`. It reuses `support/rec-ui-02/record.ts` (rec-ui-02.3), `support/rec-ui-02/hired.ts` (rec-ui-02.6) and REC-UI-04's `support/rec-ui-04/offers-fake.ts` (lock rec-ui-04) unchanged; `mergeTests` runs the record fake and the offers fake on one browser context.

Spec: `onboarding-cards/specs/REC-UI-02-later-steps.md` section 4 (rules 1 to 6, AC-O1 to AC-O11), its checks `REC-UI-02-later-steps-spec-check-r1.md` (F-2, F-3, S-3, S-6) and `-r2.md`, decision D-RUI-02.33. Words: the offer page's own (W-04.1 to W-04.12) and the kit's tab names. No new words.

Lock: acceptance-lock/rec-ui-02.8, one squashed commit on top of acceptance-lock/rec-ui-02.7. **No other locked line moves** (T-O1). The REC-UI-04 offer page tests must stay green untouched after the refactor (`rec-ui-04.spec.ts`, `rec-ui-04.2.spec.ts`).

## How the tests run

Every test runs at 1280 and 390 unless it says why not. The offers fake's own candidates (`CAND.*`, ids of the `^CAND-[0-9A-Z]{26}$` shape) are added to the harness world in Offer (the accepted one Hired, with an employee id), and each one's offer is the fake's seeded offer in that state (`O.*`). The offers fake checks each request against `api/openapi.yaml`. AC-O11 runs on pepla-dev only, at both widths, each on its own seeded candidate (`offer-tab-dev-ids.json`, keyed by Playwright project), and has a company B half that reads `E2E_B_HR_EMAIL` and `E2E_B_HR_PASSWORD` and fails when they are not set.

Expected before the build: AC-O1, AC-O3, AC-O4, AC-O5, the contract half of AC-O6 and the requests half, AC-O9 and AC-O10 red. AC-O2, AC-O7 and AC-O8 pass (they say what must never show; with no tab nothing shows). AC-O11 skipped (dev only).

## For the builder

1. `api/openapi.yaml` `GET /v1/offers`: add one `candidate_id` query parameter (`in: query`, not required, `type: string`, `pattern: ^CAND-[0-9A-Z]{26}$`, the pattern `listOffers` already checks) and the `400` answer (`badField('candidate_id')`: `{ error, code, field }`). Do not add `state`, `limit` or `nextToken` (S-6). Regenerate `src/app/core/api/openapi.d.ts`.
2. Move the offer page's body into one component used by both `/hire/offers/{offerId}` and the record's Offer tab. The component carries `providers: [{ provide: PpRevealLog, useClass: OfferRevealLog }]` itself (F-3): the `hire` routes provide the general `ApiRevealLog`, and Show inside the record must still go to `GET /v1/offers/{id}?reveal=salary`. The page's own person header stays on the page and is not drawn inside the tab (the record has one). The page's text and behaviour do not change; the REC-UI-04 tests are the judge.
3. `OFFER_TAB_READY` turns on. When the record has answered, the record calls `GET /v1/offers?candidate_id={record id}` once. If the answer has at least one offer and the first one's `candidate_id` equals the record's id, call `GET /v1/offers/{first offer_id}` once, with no `reveal`. Show the "Offer" tab (icon `file-text`, after Interviews, before Notes) only when that one-offer answer is a 200 whose `candidate_id` is the record's id too. While either call runs, after either fails, or when the list is empty: no tab, no line, the rest of the record unchanged, and no new try in a loop. No company id in either request.
4. The tab region is `role="tabpanel"` labelled by the Offer tab (as Interviews and Notes are). `?tab=offer` opens on it once the offer has answered. Choosing the tab again reads nothing.
5. On Hired, the step 5 block ("Employee record created") shows inside the Offer tab too, between the state card and Offer details, as the kit `Candidate: offer, accepted` draws it.
6. After an action in the tab (Mark as sent, Record answer, Withdraw offer, Approve, Send back, Save draft, Submit for approval) answers 200, the tab shows the offer from that answer (the page's own rule) and the record reads the candidate once more. A 409 keeps the page's own rule (read the offer again, show the line).
7. Add `seed_rec_ui_02_8` to `scripts/ci/seed-dev.py`, called after `seed_rec_ui_02_7`: one candidate per width from `offer-tab-dev-ids.json`, company A, in Offer, each with one offer waiting for approval (drafted by the file's `drafter`, which is no test login), its live-offer lock row, all written whole every run. The test writer's version is in `onboarding-cards/rec-ui-02-later/step6-7/THROWAWAY-NOT-FOR-MERGE.patch`.

## Decisions where the spec is silent (test writer, 28 Nov; the builder follows these)

- T-O1: the spec lists AC-R8 (`rec-ui-02-record.spec.ts`) and AC-N1 (`rec-ui-02-notes.spec.ts`) as lines that move. Their candidates have no offer, so "the tabs are Overview, Interviews and Notes" stays true with the tab built, and the lines are left as they are; the "Offer after Interviews when there is an offer" half is AC-O1 here. The throwaway run (28 Nov) showed both still green with the tab built.
- T-O2: **spec gap.** AC-O9 says "Recording Accepted in the tab". The offer view cannot record Accepted today (REC-UI-04 step A offers Declined and Withdrawn only; Accepted needs the signed copy, which no screen uploads yet). AC-O9 tests rule 5 with the actions the view has (Mark as sent, Record answer Declined, Withdraw offer, Approve), and one test where the record's re-read answers Hired with an employee id (what the server's hire would leave): the header then shows Hired and the Offer tab the step 5 block. When the Accepted answer is built, AC-O9 gains its own line in that card.
- T-O3: the tab needs both answers. A failed one-offer read gives no tab, as a failed list does.
- T-O4: rule 6's "the screen checks it" applies to both answers: a list row or a one-offer answer whose `candidate_id` is not the record's gives no tab and draws nothing of it.
- T-O5: AC-O4 compares the whole visible text of the tab region with the offer page's text without its person header, for nine states (waiting, draft, sent back, approved, sent, accepted, declined, expired, withdrawn), and the state card's buttons. For the accepted (Hired) one, the step 5 block is taken out before comparing and checked on its own (place, link).
- T-O6: AC-O5's "general reveal route" is any request whose path has `/reveal` or `/verifications/` other than the offers reveal; one Show gives exactly one `?reveal=salary` request, to this offer.
- T-O7: AC-O6 checks the two reads in order and that choosing the tab again, or Overview and back, reads nothing more; the reads may happen when the record opens or when the tab is first chosen.
- T-O8: AC-O8 adds a guard: a company B Recruiter on B's own candidate sends only the list of that candidate, signed in as B.
- T-O9: AC-O11 seeds one offer per width (Waiting for approval) instead of reusing REC-UI-04.2's dev candidate: that one has no offer at seed time (its dev walk drafts one during the run), so a test reading it would depend on the order the tests run in.
