# INT-UI-04

Card: INT-UI-04 · The guest page before the interview starts. Jira NH-273 (epic NH-223, red: a public page reached by a link, no sign-in). A guest who opens their link before the interview's start time sees who and when, the expiry line and W-12, with no form. An early Submit the server refuses (409 `NOT_STARTED`) keeps what they typed and shows W-9b.

Spec: `specs/interview-journey/cards/INT-UI-04.md`, with its section "Changes after spec check round 1" (M-1, M-2, S-1 to S-5), which wins over the text above it. Server: develop `3487ee7` (`lambda/submitVoteByToken/rec07.mjs`: `open` on the read, 409 `NOT_STARTED` on an early vote). The page is `features/score/score.page.ts`. No `lambda/`, `infra/`, OpenAPI, CORS, route or design system change.

Test files (all new): `int-ui-04.spec.ts`, `support/int-ui-04/kit.ts` (the two "before the interview" kit screens, generated from design system main 6f59033, spec D6), `support/int-ui-04/dev-ids.json` (dev seed ids and dev-only seed tokens). They reuse `support/rec-ui-03/guest-fake.ts` and, through it, `support/rec-14/schema.ts`, both locked and unchanged. This lock changes no locked file, so no child lock.

## Lock

`acceptance-lock/int-ui-04`, one commit on develop `3487ee7`. The builder merges it.

## How the tests run

Every test runs at 1280 and 390 wide unless it says why not: AC-8 runs at 390 only (it is the phone criterion), AC-9 on pepla-dev only, once at 1280 (S-4). Page time zone is Africa/Johannesburg, except AC-3, which runs with a New York clock.

The locked guest fake answers the two routes as `rec07.mjs` does. Its answers never carry `open`, so these tests add it (S-2): a boolean `open` through `add()`, which checks the answer against `api/openapi.yaml` (`open` is an optional boolean there); an answer the real server could not send (`open` as `"false"`, `0` or `null`; an `interview_at` that is not a time) through `addLoose()`; a 410 with a rich body through `nextGet()`. A "late answer" is a page-level route in front of the fake that holds one GET and then hands it on (`route.fallback()`), so the fake still answers and records it.

Expected before the build: AC-1, AC-3, AC-4, AC-6, AC-7, AC-8 red; AC-2 and AC-5 green (they guard what is already true).

## Decisions where the spec is silent (test writer, 29 Nov; the builder follows these)

- **T-1** "No form" means no `form`, `input`, `textarea`, `select` or submit button anywhere in the page, and no control to tab to: the before-start state has no button at all (the kit screen has none).
- **T-2** W-12 is the body of one information-tone `pp-section-message` (no tone class) inside the sign-in card, under the expiry line, as the kit draws it. Role is not judged (F-6).
- **T-3** W-9b on a 409 `NOT_STARTED` sits in the danger `pp-section-message` where the save failure line shows today, one line at a time. A 409 without that code is a save failure.
- **T-4** "No polling" is judged with Playwright's clock moved on in steps (30 s, 1 min, 5 min, 15 min, 1 h, 2 h), a blur and focus of the window, and a hidden-then-visible tab (`visibilitychange`, `pagehide`, `pageshow`).
- **T-5** In AC-9 the expected `{time}` is `interview_at` plus two hours (Johannesburg has no summer time), and the expected `{date}` is the date the page's own line shows, so W-12 and the line must agree.

## The dev seed the builder writes (AC-9)

New `seed_int_ui04(ddb, tenant_id, b_tenant_id)` in `scripts/ci/seed-dev.py`, called every run next to `seed_rec07` with company A's id and `SECOND_TENANT_ID`, idempotent, every row tagged `seed`:

- Every row under `CANDIDATE#<candidate>` removed first. A company A `SAGA` row for "Int Seed-Guest" with **no GSI1 keys** (the link read gets it by key; no board, list or count sees it).
- Three interviews, each with `criteria_snapshot` (`REC04_CRITERIA`) and a panel of one made-up person id (not a test login): `futureInterview` `SCHEDULED` at now + 3 days rounded to the minute; `pastInterview` `SCHEDULED` at now − 1 hour; `cancelledInterview` `CANCELLED` at now + 3 days.
- One unused link per interview in the INT-01 format (`SCORING_LINK#<sha256>` / `META`, `token_hash`, `tenant_id` company A, `expires_at` = start + 7 days, `used_at` NULL, `guest_email` `pepla-demo-guest@{MAIL_DOMAIN}`), and company B's link `crossCompanyFutureToken`: a link row stamped with **company B** that points at company A's candidate and future interview (the mirror of `seed_rec07`'s `crossCompanyToken`, S-1).
- The seed sends no email. AC-9 never submits, so the past link stays unused.

## Builder traps

- Keep the locked REC-UI-03 guest tests green: an answer with no `open` is the form (D4), and the failure list for other POST errors is unchanged.
- Check `open` before the answer is copied (today's copy drops it), and judge `interview_at` with `Date.parse` before any date is drawn: `Intl` throws on an invalid date, and an uncaught error fails every test here.
- `{time}`: use `hourCycle: 'h23'`, not `hour12: false` (some engines then write midnight as "24:15").
- Add a timing line for `int-ui-04.spec.ts` to `scripts/ci/acceptance-spec-seconds.json` in the build, not in the lock.
