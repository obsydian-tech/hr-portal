# REC-10 acceptance notes (Proposals that run: an approved Batsi proposal does the work, as the person who approved it, NH-244)

Files: `rec-10.spec.ts` (27 tests, AC-1 to AC-12) and `support/rec-10/` (fake AWS copied from CHAT-05's with code added only,
`harness.ts`, develop baseline `baseline-52cd5b5.json`, dev seed contract `dev-ids.json`). Spec:
`/mnt/project-files/onboarding-cards/specs/REC-10.md` (spec check round 2 passed; R-1 to R-3 written in before these tests).
Tier red.

Locks: `acceptance-lock/rec-10` (commit 1: this card's files). Commit 2 on top (the older lines a correct build turns red) carries the
child lock names `rec-10.1`, `int-01.3`, `int-01f.3`, `mod-01.17`, `rec-02.6`, `rec-04.4`, `rec-07.3`, `rec-15.2`, `rec-15b.5`, `rec-15c.5`,
`rec-15d.3`, `ten-01.3`, `ten-02.13`, `ten-03.18`, `chat-05.4`, `chat-15.10`, `onb-22.10`, `rec-05-kms.1`, `rec-09.9`, `rec-16.8` (each
checked free with `git ls-remote` and the project bundles on 1 Dec; check again before pushing).

## Names the builder must use (pinned by the tests)
- `lambda/runApprovedAction/index.mjs` exports `handler`; it answers `{ run_status, error_code?, result_ref? }` and never throws (T1, T2).
- `lambda/shared/proposals.mjs` exports `proposeAction(ctx, { type, params })` (T1). It answers `{ status: 'PENDING_APPROVAL', action_id }` or `{ error_code }`.
- Both chat resolvers export `TOOL_KINDS` (tool name to `READ` | `DRAFT` | `PROPOSE` | `PARK`), next to `TOOL_MAP` (T1).
- `approveAgentAction` reads the run function's name from `RUN_FUNCTION_NAME` (T3) and stores `result_ref` on the row (T2).
- Terraform: `aws_lambda_function.run_approved_action` (function name `runApprovedAction`, role `aws_iam_role.run_approved_action`),
  `aws_iam_role_policy.approve_agent_action_rec10` (invoke only), `aws_iam_role_policy.naleko_ai_chat_rec10` (reads only) (T4).
- runApprovedAction's settings: `PENDING_ACTIONS_TABLE`, `STATE_TABLE_NAME`, `CONFIG_TABLE_NAME`, `ROLES_TABLE_NAME`,
  `IDEMPOTENCY_TABLE_NAME`, `TENANTS_TABLE`, `EVENTBRIDGE_BUS_NAME`.

## Choices taken by the test writer (spec left them open)
- T5 (spec check S-2): a Recruiter who did not ask may decline a Recruitment row (200 `REJECTED`); R1 declining their own is 403.
- T6 (S-3): runApprovedAction's Terraform `timeout` is below approveAgentAction's, so the approve never times out first.
- T7 (S-6): `show_records` counts as one of today's Ask Batsi tools.
- T8 (S-7): a `DRAFT_OFFER` whose candidate left Offer ends `REFUSED` with `STALE` or `NOT_IN_OFFER`; no offer is made.
- T9: a claims company that is not the row's company ends `REFUSED` `NOT_ALLOWED` (rule 3, requireTenant must equal the row's).
- S-4: the tests stay neutral on phone numbers in tool answers and never send one (leftover below).
- S-5: covered by running the older suites on the throwaway build (below).
- Extra hole tested: a propose or Recruitment read tool called for HR without the tick, or with Recruitment off, writes nothing.
- Lock check round 1: AC-3 and AC-7 add a person in the old TalentFlow HR group with the tick but no `hr_staff` (`tfHrA`); approve,
  decline, the list and the chat stay refused for them as today. AC-11: the chat role gets no Cognito action (`list_roles` and
  `list_candidates` read tables only).

## How the tests run
AC-1 to AC-11: Lambda and text tests, once at desktop-1280, never on pepla-dev. Each Lambda call is a fresh Node process over the
fake AWS; the fake Lambda client runs the real runApprovedAction in the same fake, and records `maxAttempts`. Bedrock answers only
from a script the test wrote and records each request body, so AC-7 reads the tool list the model was given. Nothing reaches AWS or
any AI service. AC-12 runs on pepla-dev only, at both widths, each width on its own seeded rows (`support/rec-10/dev-ids.json`;
`scripts/ci/seed-dev.py` `seed_rec10` writes them every run). Another company's login exists on pepla-dev (`E2E_HR_B`, the TEN-04
walk company), so the 404 line of AC-12 is judged on dev as well as in the Lambda tests.

## Not checked by any test here (needs a person after merge)
- Ask Batsi's new candidate reads (`list_candidates`, `list_roles`) against real pepla-dev data: the robots get "AI skipped", so no
  dev test reaches the tools. Iggie's click list after merge: ask Batsi, signed in as a Recruiter, to list candidates and to propose a
  move, then approve it as a second Recruiter.
- The talent-flow KMS grant for nalekoAiChat's reads (spec check S-1): text-checked in AC-11 only; the click above proves it.

## Leftovers (follow-up cards, not this one)
- S-4: whether a candidate's phone number may be shown to the model in `list_candidates`.
- Retiring `talentFlowApproveAction`, `talent-flow-pending-actions` and `ActionApproved` (rule 1).
- `SCHEDULE_INTERVIEW`, `FLAG_RISK`, `CHANGE_SETTING` proposals (no core yet).

## Locked specs that move (commit 2, found by running 56 older suites on the throwaway build)
All REC-10 IAM is judged once, in `support/rec-10/grants.ts` (a rule per policy: every line must pass it) and `rec-10.spec.ts` AC-11.
- IAM locks (`isRec10Policy` / `isRec10Grant` / `isRec10RoleExact`, one line each): int-01 AC-16, int-01f AC-8, mod-01 AC-8, rec-02 AC-11,
  rec-04 AC-8, rec-07 AC-9 (no new role, no new policy), rec-15 / 15b / 15c / 15d AC-17, ten-02 AC-13, ten-03 AC-10. onb-18 AC-7 stays green.
- PII key read list (`REC10_KMS_READER`, `withoutRec10KmsLine`): chat-15 AC-12 (read list and added resources), rec-05-kms AC-4,
  rec-09-kms AC-3 and AC-4, rec-16 AC-6 (c) and AC-10 (kms.tf hash), onb-22 AC-8 (read list).
- onb-22: AC-2 (`TOOL_MAP` may hold exactly the four `propose_*` names), AC-8 (the `approve_agent_action_rec10` statements are left to
  rec-10), AC-5 (its fake AWS gains a Cognito client: the resolver now imports the Recruitment reads, which import the Cognito client).
- chat-05 fake AWS: six files its `hooks.mjs` already named but that were missing (Cognito, Step Functions, SQS, STS, credentials,
  Postmark), copied from rec-10's; without them chat-05 and chat-09 cannot load the chat. No chat-05 or chat-09 test line changes.
- ten-01 AC-6: runApprovedAction (no route) is checked only for the request-shaped forms; its payload `tenant_id` is matched against the
  row and the claims' company (rec-10 AC-2, AC-4).
- ten-02 AC-3: Batsi's pending row may come from `proposeAction` (stamps `ctx.tenantId`, built from the chat context) instead of the
  removed prefix gate.
- Not moved: be-19, rec-12, chat-01, chat-02 (guard importers), chat-03, chat-09 lines, rec-03, ten-04, rec-ui-06.
Every other red in that run is red on develop 52cd5b5 too (screen tests with no app running, ten-02 AC-12's `npm test`).
