# INT-UI-07 step A

Card: INT-UI-07 · Summarise the interview notes with Batsi, step A (server). Jira NH-276 (red). New route
`POST /agent/v1/talentflow/interviews/{id}/notes-summary` on the existing `talentFlowAiChat` Lambda: a Recruiter of a company with
Recruitment and Ask Batsi on gets a short summary of one Done interview's notes. Spec:
`/mnt/project-files/onboarding-cards/specs/INT-UI-07.md` (rules 1 to 7, AC-1 to AC-11, the changes after spec check rounds 1 and 2).

Test files: new `int-ui-07.spec.ts`, `support/int-ui-07/harness.ts` (the callers, rows, run and readers), `support/int-ui-07/infra.ts`
(the Terraform and openapi facts), `support/int-ui-07/baseline-9e1e243/infra.json` (what AC-1 compares with), and
`support/int-ui-07/fake-aws/` (a module hook that sends `@aws-sdk/client-bedrock-runtime` to a scripted fake model). It reuses CHAT-02's
Lambda harness and fake AWS (`support/chat-02/`) unchanged.

## Locks

- `acceptance-lock/int-ui-07`, one commit on develop `9e1e243`. Step B's lock `acceptance-lock/int-ui-07-screen` is one commit on top.

## How the tests run

One width (desktop-1280), no backend; skipped on pepla-dev. Each case runs the real `lambda/talentFlowAiChat/index.mjs` handler in a fresh
Node process against CHAT-02's fake AWS (DynamoDB pages a Query at 4 rows; the `interview-id-index` query does not page). The fake model
answers from a script per run (`{ text, stop_reason }`, `{ content }` or `{ error }`), records every send, and refuses a send it has no
answer for, so an unplanned model call fails the run. Nothing calls Bedrock or any paid AI; no AWS, IAM or Terraform state is touched.

## Decisions where the spec is silent (test writer, 30 Nov; the builder follows these)

- **D-T-7.1** AC-1 pins no whole-repo role or table count, so later cards do not trip it. It pins: the policies of the `ai_chat` role,
  the role block, the Lambda block, the KMS entries naming AI chat roles and the $20 brake parts naming `talentflow_ai_chat`, all equal to
  the 9e1e243 baseline; the route file gains exactly one route (JWT authorizer, the chat integration) and one Lambda permission; no
  resource of a risky type (role, policy, key, table, Lambda, bucket, secret) names `notes-summary`.
- **D-T-7.2** The interview id must match `[A-Za-z0-9_-]{1,128}`. The dev seed id is `iv-intui05-dev-done` and the screen fakes use
  `iv-d1`, so a UUID-only check would break AC-21. Tests check UUIDs pass and that `../SAGA`, 300 x's, `a b`, `iv#1` and the empty id are
  404 with no state read.
- **D-T-7.3** The order of the `custom:staff_id` check and `requireTenant` is not pinned (round 2 leftover 3). The 401 case uses a
  person who has a company.
- **D-T-7.4** "Never sent to the model": names, emails, voter and guest ids, ratings, scores, the candidate's name, the role, company
  ids, and any run of six or more digits. The user part is the numbered notes and nothing else (planted fault d2).
- **D-T-7.5** The "no model name in code or tests" check strips the request's version field name before it looks (built from parts in
  the test), because the Bedrock request body needs that field.
- **D-T-7.6** D5 tested both ways: a robot with Ask Batsi off gets 403 (the switch is checked before the robot answer); a robot on a
  SCHEDULED interview gets 409 `NOT_DONE`.
- **D-T-7.7** The instruction text (Q-1, Iggie's) is never pinned. Tests read only that the system part holds no note and no marker.
- **D-T-7.8** Child lock int-ui-07.1 (1 Dec 2026, NH-276 decision D11, approved by Iggie 1 Dec): AC-1 lets exactly two things differ
  from develop 9e1e243. (1) One new inline policy on the ai_chat role named `nh276-bedrock-global-haiku-ai-chat` with three
  `bedrock:InvokeModel` lines only: the af-south-1 profile `global.anthropic.claude-haiku-4-5-20251001-v1:0`; the af-south-1 Haiku model
  with `bedrock:InferenceProfileArn` = that profile; the global Haiku model (`arn:aws:bedrock:::`) with `aws:RequestedRegion` =
  `unspecified` and the same profile condition (AWS's three-part rule for a global profile). (2) The Lambda's `BEDROCK_MODEL_FAST`
  resolves to that global id. Every older policy line, the rest of the Lambda block, and the values of `tf_model_fast` and
  `tf_model_smart` stay as on develop. The resource holds name, role and policy only (no count, for_each, provider, lifecycle).

## Older suites

Run on the throwaway build of both steps: see the review file (`INT-UI-07-tests-for-review.md`, "Older suites").
