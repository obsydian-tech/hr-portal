# REC-UI-05.3 · Batsi's Recruitment proposals on "Waiting for you" (REC-UI-05 step B, NH-324)

Made by the REC-UI-05 step B test writer (6 Dec 2026). Lock: `acceptance-lock/rec-ui-05.3`, one commit on top of
`acceptance-lock/mod-02.10` (one commit on develop 169fdc4). Card: NH-324, amber. Spec: `onboarding-cards/specs/REC-UI-05-stepB.md`
rules 1 to 9, AC-1 to AC-14, spec check passed in round 2 (F-1 to F-6). Words: spec section 4; U-20 to U-23 taken under rule 7(a) and
logged in `ask-batsi-chat/DECISIONS.md` (6 Dec rows, coordinator-chosen, Iggie may change them).

## Files

- `rec-ui-05.3.spec.ts`: the tests, one describe per AC.
- `support/rec-ui-05.3/actions-fake.ts`: the agent API's `GET /agent/v1/actions` and `POST /agent/v1/actions/{id}/approve|reject`,
  answered as `approveAgentAction` does on develop 169fdc4 (spec section 1). Registered after the locked flags fake, so it is asked
  first for those paths. The preflight allows only `authorization, x-api-key, content-type` (as `agent_api.tf:56`).
- `support/rec-ui-05.3/dev-ids.json`: AC-14's seed ids (one set per width), apart from REC-10's.
- `rec-ui-05.spec.ts` line 478 (one line changed, see below).
- `acceptance-lock/mod-02.10` (its own commit, `cards/mod-02.10.md`): `mod-02.spec.ts` `watchErrors`.

## What moves in older locks, and why

- `rec-ui-05.spec.ts` AC-4 "Opening /hire/why/{tileId} directly ..." (line 478): it expected every request of the flags fake to be a
  tiles or drafts read. Today, where the sign-in lands, now also reads `GET /agent/v1/actions` (rule 8). The line now also allows
  that read (GET only). Red on the throwaway build before the change, green after; green on develop before and after.
- `mod-02.spec.ts` AC-4 and AC-10: see `cards/mod-02.10.md`.
- Checked and not moving on the throwaway build: all of `rec-ui-05.spec.ts` (AC-6 no "Approve" in main, AC-1 `cardCalls`),
  `rec-ui-05.1.spec.ts`, `rec-ui-05.2.spec.ts`, the rest of `mod-02.spec.ts`. The locked flags fake answers 404 for the actions list,
  so step A's tests see no proposal (rule 1: a failed read shows nothing).

## The test writer's decisions (D-T-053.n; the builder builds exactly these)

1. **Labels with no form of their own (W-T1, flagged to the coordinator).** U-21 gives the offer and add-candidate forms' labels.
   A move's stage and reason and a Not hired reason and note have no such form, so the tests take existing app labels: "Stage"
   (the candidate list's column), "Reason" (`reopen-dialog.ts:13`, interview words), "Note" (`offer-view.ts:110`). No new word.
   If the coordinator or Iggie picks other words, this is a child lock of one line (`V.label` in the fake).
2. **Formats.** Salary: the currency and the amount in one `dd` ("ZAR 650 000.00", "R 650 000", "650000 ZAR" all pass). Dates:
   "11 Jan 2027" (the app's `dayOf`), the full month also passes. Phone exactly as sent.
3. **Details are a `dl`** inside the kit card (`dt` the label, `dd` the value; `pp-proposal__facts` exists in the design system).
   Order inside the `dl` is not tested.
4. **"On screen"** (rule 2, AC-2) is the text plus `aria-label`, `title`, `alt` and `placeholder`; ids in `id` or
   `aria-labelledby` are allowed.
5. **The U-22 name** is the candidate's name; for an add proposal, the first and last name it would add.
6. **The outcome words.** "Approved" with "Approved by {full name}."; "Did not go through" with the refusal line (REFUSED, 403, 404,
   409 other than EXPIRED); "Did not go through" with U-22 (FAILED, 5xx, no answer); "Expired" alone (409 EXPIRED). After any answer
   the card has no button or link. A Decline that does not get a 200 shows the refusal state (409 is tested).
7. **Today's link** shows when a listed proposal is open (own ones included, as they are listed), and not when the only rows are
   ones that never show, or when the actions read fails.
8. **Gates.** Tests that pass by doing nothing (AC-11's people, AC-10's "no link") also check that the card's change is built:
   a file under `features/recruitment` reads `/agent/v1/actions`, or Today read the list.

## pepla-dev (AC-14)

Seed (the builder writes it in `scripts/ci/seed-dev.py`, function `seed_rec_ui053(ddb, tid, user_sub(cognito, naleko, "hr"))`):
per width one company A candidate in Screening and two open Batsi `MOVE_STAGE` rows in `naleko-pending-actions`, one by a seed
person (`colleagueReason`) and one by the Recruiter robot (`ownReason`), 14 days to expire, put back every run, seed-tagged. The
text check (no-backend run) pins the function name, its keys and the call line. The dev test lets only `GET /agent/v1/actions`
through the suite's AI block and never approves or declines.
