# NH-396 (MT-10) step B · The invitation limit of a company Naleko has not met: lock nh-396-cap

Spec: `onboarding-cards/specs/NH-396.md`, section 6 "Step B (lock `nh-396-cap`)", AC-B1 to AC-B10 (spec check round 2 passed, with its two
text fixes), decisions D-396.18 (the limit) and D-396.19 (the lift script), words W-396.16.
Tests: `nh-396-cap.spec.ts`. AC-B1 to AC-B7 and AC-B9 run the real `createEmployee`, `resendInvite` and `getCompanyModules` handlers and the
real `scripts/tenancy/lift-invite-limit.mjs` once per call in a fresh Node process against a fake AWS (`support/nh-396-cap/world.ts`, over
`support/nh-396-cap/fake-aws/`, a copy of NH-394's harness with one first line added to each file; `world.mjs` and `client-dynamodb.mjs` also
let a failure be aimed at one table and key). AC-B8 reads `infra/iam_per_lambda.tf` and `allow/nh-396-cap.json`, and on the pull request that
brings `lambda/shared/invite-limit.mjs` in runs `pins.mjs` and `check-permissions.py`. AC-B10's seed check runs `scripts/ci/seed-dev.py`
and `scripts/ci/load-e2e-logins.py` against NH-389's fake boto3 (`support/nh-389/`), once more at 23:00 UTC through
`support/nh-396-cap/seed-at.py`. All run once, at 1280, before merge. AC-B10 @pepla-dev is the one dev test of step B.
Written on develop 6563df8 (PR 816, NH-397 step A, and PR 841, NH-394 step A, merged). Cut again after lock check round 1 onto develop e8236b9 (PR 848 and PR 849,
no file in common with this lock).

## What the builder makes (from the spec)

- `lambda/shared/invite-limit.mjs` (new): `takeInviteSlot(tenantId)` as D-396.18.
- `lambda/createEmployee/index.mjs`, `lambda/resendInvite/index.mjs`: one call each, where D-396.18 says.
- `lambda/getCompanyModules/index.mjs`: `GET /v1/company` adds `limited: true` when the card has `invite_limit`.
- `scripts/tenancy/lift-invite-limit.mjs` (new), as D-396.19, words W-396.16.
- `infra/iam_per_lambda.tf`: one statement on each of the `create_employee` and `resend_invite` policies (the line in
  `allow/nh-396-cap.json`); nothing else in `infra/`.
- `scripts/ci/seed-dev.py`: company E (limited) and the `hr-limited` and `employee-limited` logins; `scripts/ci/load-e2e-logins.py`: the
  two logins.

## Guard checks

None needed to start red: every test but the dev test is red on develop 6563df8 (`lambda/shared/invite-limit.mjs` and the lift script do not
exist; a limited card is never refused; no seed card has a limit). AC-B2 carries a control in the same world (company L at its limit must be
refused), so it cannot pass on code that has no limit at all. AC-B9 starts with "the helper exists" so it is red before the build.

## Choices these tests make where the spec is silent (T-396B.x; the lock check may question them)

- T-396B.1 The count row is `{ pk: TENANT#<id>, sk: INVITES#<YYYY-MM-DD, South Africa day>, n (Number), expires_at (Number, epoch
  seconds, between one and three days after the request), tenant_id (the company) }`. The day is UTC+2. The count is one conditional
  write: a request that reads the card while another takes the last slot is refused (AC-B1 race).
- T-396B.2 The limit is the card's own `invite_limit` number, not a fixed 20 (a card with 2 is tested).
- T-396B.3 A register refused because the card could not be read answers `createEmployee`'s general failure, 500; a resend answers
  `resendInvite`'s, `502 { "status": "failed" }`. Exactly one log line names the company; no log line holds an email or a person's name.
- T-396B.4 The order around the slot that the spec does not name is not pinned: the duplicate-email query, the HR partner lookup and the
  stage check of a resend may come before or after the slot. The 21st request in AC-B1 has no `hr_staff_id` and a fresh address for that
  reason. The slot must come after `hrOnly`, `requireTenant`, `refuseWhilePaused`, the body checks and (resend) the owner check, and before
  any other write, Cognito call, event, Step Functions start, KMS call or email.
- T-396B.5 The lift script: `met_at` is an ISO date-time string; the history row's `sk` starts `HISTORY#`, `kind` is `LIMIT_LIFTED`, `by`
  holds the caller's identity with no email; the script writes with one `TransactWriteItems` of two items. A refusal exits non-zero; the
  refusal words are not pinned (the spec gives none). W-396.16's four lines are checked as written.
- T-396B.6 AC-B7 compares `GET /v1/company` with the same handler taken from the base commit (`git archive`) on the same card: byte for byte
  when the card has no `invite_limit`, the same plus `limited: true` when it has. The modules route (`GET /v1/company/modules`) never changes.
- T-396B.7 AC-B9 compares register and resend for a company with no limit with the base commit's handlers: answers, written rows, AWS calls
  (reads of the company card aside) and emails the same.
- T-396B.8 The dev logins are loaded as `E2E_HR_LIMITED_*` and `E2E_EMP_LIMITED_*`; company E's invited employee's address is the
  `employee-limited` login's blackhole address. Company E has its own fixed id; on every run the seed puts back `invite_limit: 20`,
  `ACTIVE`, and today's and tomorrow's counts at 20.
- T-396B.9 AC-B8's pins and permission checks run only on the pull request that brings `lambda/shared/invite-limit.mjs` in. "The builder
  quotes the functions read: line" is for the PR body; no test reads it.
- T-396B.10 No line is added to `scripts/ci/acceptance-spec-seconds.json` and no README row (as nh-394).

## Child locks

Child lock nh-396-cap.1 (same commit). The older suites that touch these files (59 files, 835 tests: the permission locks, the invite,
onboarding, "my company" and seed locks) were run on the throwaway build on develop 6563df8. 20 server tests went red; each is green on
develop 6563df8 alone, and each is moved by the smallest change through `support/nh-396-cap-older/`, beside the nh-395.1 or nh-394.1 edit:

- `grants.ts` `isNh396CapGrant` / `isNh396CapRow`: exactly `Allow dynamodb:UpdateItem` on `aws_dynamodb_table.tenants.arn` with
  `ForAllValues:StringLike dynamodb:LeadingKeys ["TENANT#*"]`, only on the `create_employee` and `resend_invite` policies (readers that
  drop the condition get the action and table only; AC-B8 judges the condition). Used by int-01 AC-16, int-01f AC-8, mod-01 AC-8,
  onb-03 AC-12, onb-04 AC-11, onb-04.2 AC-5, onb-18 AC-11, rec-02 AC-11, rec-04 AC-8, rec-07 AC-9, rec-15/15b/15c/15d AC-17, ten-02 AC-13
  (both parts), ten-03 AC-10.
- `permission-line.ts`: nh-384 AC-10, only on the pull request that brings `lambda/shared/invite-limit.mjs` in: functions read 0, calls
  found +2 to +8, could not judge exactly +2 (createEmployee's and resendInvite's count UpdateItem), every other new call allowed.
- `calls.ts` `withoutNh396CapCardRead`: onb-03 AC-10 (a 409 duplicate now reads the company card first): one card read left out, no more.
- `seed.ts` `isNh396CapLimitedCompany` (company E's id read from `LIMITED_TENANT_ID` in `seed-dev.py`): nh-388 AC-A17 and nh-389 AC-5.

Not moved: everything else in those files stayed green on the throwaway build (screen tests there need the app and were red on both
sides with `ERR_UNSAFE_PORT`); pins-speed AC-2 and AC-11 are red on develop too (they need a user that is not root); ten-02 AC-12 needs
`npm ci` in `lambda/shared` and is then green on both.

## What these tests must catch (the bar, before round one)

Spec section 10, step B, each with the planted fault that proves it (kit `planted-faults.py`): the 21st invitation sent (F01-F03, F05,
F10); a refused invitation that still wrote, called Cognito or emailed (AC-B1, F18, F19, F22); a slot taken before the pause check or the
input checks (F15, F16, F21) or before the HR or owner check (F14, F20); a replay taking two slots (F17); the count under another
company's key (F30-F32, F34); a company with no limit refused or counted (F11-F13); a read error that lets the email go (F23-F25); the lift
script writing without "yes" (F35, F36, F38), without "prod" (F37), touching another card field (F45) or deleting (F49), with no account
check (F39), or holding an email (F40); `limited` shown for a company with no limit (F50, F52); IAM beyond the two lines (F54-F57).
Also: the UTC day (F04, F63), the wrong refusal (F06, F07), a count row the table's time-to-live cannot remove (F08, F09), the failure log
(F26-F29), the lift transaction and its condition (F41-F44, F46-F48), a no-limit company's answers changed (F58, F59), the seed (F60-F68).

## Round 1 fixes (lock check round 1)

- M1 AC-B1: a race at 19. Another request takes the 20th slot between this one's card read and its count write (`raceBeforeWrite` on
  the `INVITES#<day>` row); a registration and a resend are each refused 429 `INVITE_LIMIT`, the count stays 20, no other write, no
  Cognito call, no email. Catches a read-then-write count (checker fault G1).
- S1 AC-B6: the card is read on every call. Two registrations, then two resends, in one warm process at 19, with the lift landing on the
  first slot write: the second of each goes out. Catches a card kept for the life of a warm Lambda (G2).
- S2 AC-B1 and AC-B6: the count row and the `LIMIT_LIFTED` history row carry `tenant_id` of the company (the tenancy rule; G3, G4).
