# REC-05.4 · A screen to give someone the Approve offers tick (child lock rec-05.4)

Card: NH-326 (Jira title says "REC-05.1"; that lock name is REC-05's own). Tier red. Spec: `onboarding-cards/specs/NH-326.md`
(spec check round 1 failed, round 2 passed). Lock: `acceptance-lock/rec-05.4`. Build branch: `feat/rec-05.4-approve-offers-tick`.

## Files in this lock

- `rec-05.4.spec.ts`: AC-1 to AC-8 (the Lambda on a fake AWS, and Terraform as text, once at 1280), AC-9 to AC-15 (the screen, no-backend
  run, 1280 and 390; AC-14 at 390 only), AC-16 (`@pepla-dev`, once at 1280).
- `support/rec-05.4/`: `world.ts` (people, companies, runs), `fake-aws/` (copied from `support/rec-05/fake-aws` with code added only:
  `AdminRemoveUserFromGroup`, the pool's own group list so a missing group is `ResourceNotFoundException`, one group's read failing),
  `forged.ts` (headers and query naming company A, for AC-6), `approvers-fake.ts` (the screen's stand-in for the two routes and the
  modules read), `grants.ts` (what the older IAM locks now leave out, see below). `support/rec-05` is read, not changed.
- `chat-03.spec.ts` line 213 only: the admin shell's labels gain "Users and roles", and its message text says the shell holds the kit's
  three links.
- The older locked lines listed under "Older locks that move", each one line, each importing `support/rec-05.4/grants.ts`.

## What the builder must match (names the tests read)

- Handler `lambda/adminOfferApprovers/index.mjs` (or `index.js`), `export const handler`. One Lambda serves both routes; the route is told
  apart by `requestContext.http.method` and `pathParameters.personId`.
- Settings it reads: `TENANTS_TABLE`, `COGNITO_POOL_ID` (the sign-in pool), `LEGACY_TENANT_ID` (may be set; must never make a person with
  no Member row a member). AC-8 checks `TENANTS_TABLE = aws_dynamodb_table.tenants.name` and
  `COGNITO_POOL_ID = aws_cognito_user_pool.naleko_dev.id` in Terraform.
- A person is found by `AdminGetUser` with `Username = personId` (the pool's user name is the `sub`), or by `ListUsers` with
  `sub = "..."`; the fake answers both. The answer's `sub` attribute must equal `personId`.
- Terraform in `infra/` (any file name): `aws_lambda_function` with `function_name = "adminOfferApprovers"`, its own `aws_iam_role`,
  one `aws_iam_role_policy`, one `aws_apigatewayv2_integration`, two `aws_apigatewayv2_route`, one `aws_lambda_permission` whose
  `source_arn` names `/v1/admin/company/offer-approvers`. The role on the PII key's `dynamodb_read_role_arns` once (see D-T-5.4.1).
  `"adminOfferApprovers"` in `infra/alarms.tf`, and its log group `/aws/lambda/adminOfferApprovers` in `infra/cloudwatch.tf`'s list.
- Labels the older locks leave out by exact name (`support/rec-05.4/grants.ts`): role, policy, function, integration and permission are all
  `admin_offer_approvers`; the routes are `admin_offer_approvers_list` and `admin_offer_approvers_set`; the key list entry is written
  `aws_iam_role.admin_offer_approvers.arn`. The policy's lines are exactly `REC054_LINES` there (five Cognito actions on
  `aws_cognito_user_pool.naleko_dev.arn`; GetItem, Query, PutItem on `aws_dynamodb_table.tenants.arn`; the three log actions on the
  function's own log group written as `arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/adminOfferApprovers:*`;
  the two X-Ray actions on `*`). Another label or one more line, and int-01 AC-16, int-01f AC-8 and chat-15 AC-12 go red.
- The screen: route `/admin/users`, nav entry label "Users and roles" under Settings, `pp-drawer` (the tests wait for `.pp-drawer` to stop
  sliding on the phone), a `pp-search` (role `searchbox`, label "Search users"), a table in `main` with a `caption`, one icon button per row
  with the accessible name "Edit {name}'s roles", a checkbox inside a fieldset named "Extra access" whose accessible name starts with
  "Approve offers".

- Older locks the builder must also keep green: mod-02 AC-7 (no quoted group name such as `'hr_staff'` or `'perm-approve-offers'` in any
  file under `features/`: use `ROLE` and `PERM` from `core/roles.ts`), and rec-04 AC-8 (routes-match-openapi: both routes in
  `api/openapi.yaml`).

## Choices the test writer made (the spec is silent; the checker judges them)

- **D-T-5.4.1 The role goes on the PII key's read list.** The spec says "no key policy line (the company list table has no customer
  key)". That is not so on develop 9e1e243: `infra/tenancy.tf:42-45` encrypts `aws_dynamodb_table.tenants` with `module.kms_pii.key_arn`,
  and `adminSetAskBatsi`'s role is on `dynamodb_read_role_arns` (`infra/kms.tf`, the CHAT-02 line). Without it every Member row read
  (`companiesOf`) fails on dev and the list is a 500 while the fakes stay green (team lesson from ONB-03). AC-8 requires the role on the
  read list once and not on `allowed_role_arns`. This is a dev-only add of a key permission for a named role (rule 7b).
- **D-T-5.4.2 The audit row's `from` and `to` are booleans** (`false` → `true` for a give). `at` equals the time inside the `sk`.
- **D-T-5.4.3 Giving to a person with no sign-in role is checked before "already as asked"**: a tick-only person asked to get the tick
  answers 409 `NO_SIGN_IN_ROLE`, not 200. Not pinned for the tick-only person (AC-5 pins manager-only and guest-only).
- **D-T-5.4.4 Bodies refused with 400** beyond the spec's list: `null`, a number, a list, JSON `null`, `{ approve: true }`,
  `{ approve_offers: true, group: "admin" }`.
- **D-T-5.4.5 A missing new group** is tested for `employee`, `perm-approve-offers`, `admin` and `perm-recruitment`; another failed read for
  `manager` (new), `naleko-talentflow-hr` and `FinanceLead` (old groups that exist but fail with a server error: not skipped).
- **D-T-5.4.6 `custom:roles` `["ADMIN"]`** counts as a locked tick (roles.mjs maps ADMIN to TalentFlowAdmin), as `custom:isAdmin` does.
- **D-T-5.4.7 The list answer is `{ people }` only** and no word of `CONFIRMED`, `Enabled`, `phone`, `custom:`, `email_verified`,
  `tenant` or the company id appears in it.
- **D-T-5.4.8 Screen failures** tested: list read 500, 403, offline, not JSON, wrong shape; save 500, 409, 403, offline, 404. No retry by
  itself. A failed save leaves Save roles off (the tick is back to the saved state).
- **D-T-5.4.9 Cancel, Close and Escape** each close the drawer and send nothing, also after the tick was changed.
- **D-T-5.4.10 The dev seed login** is `offer-tick` in `seed-dev.py` (groups `employee` only, Member row for A, every seed run removes
  `perm-approve-offers`), secret `pepla-dev/e2e/offer-tick`, handed over by `load-e2e-logins.py` as `E2E_OFFER_TICK`
  (`E2E_OFFER_TICK_EMAIL`, `E2E_OFFER_TICK_PASSWORD`). The dev workflow must pass those two to the acceptance run.

## Older locks that move (one line each, all the new role's own resources or grants)

Listed in `REC-05.4-tests-for-review.md` with file, line and why, after the run on the throwaway build.

## Not tested here (for the build review)

- That the code names no group but `perm-approve-offers` in an add or a remove (the tests catch it by behaviour; the security review reads
  the code).
- The OpenAPI entries for the two routes (the routes-match-openapi CI check covers it).
- Telling a signed-in person: nothing on screen (Q-326.4).
