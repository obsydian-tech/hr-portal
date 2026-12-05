# ASK-REC-02 step A acceptance notes (NH-303: Batsi answers Recruitment questions from the Recruitment assistant)

Files: `ask-rec-02.spec.ts` (AC-1 to AC-16 and AC-20) and `support/ask-rec-02/` (fake AWS copied from REC-14's with code added only:
a scripted model that records every request, and a Lambda client that runs the real tiles handler in the same process; `harness.ts`).
Spec: `/mnt/project-files/onboarding-cards/specs/ASK-REC-02.md` (spec check rounds 1 and 2 passed, 5 Dec 2026). Tier red.
Step B (AC-17 to AC-19, notes summary in a chat and proposals) is lock `acceptance-lock/ask-rec-02.1`, written after step A merges.

Lock: `acceptance-lock/ask-rec-02` (one commit), plus the child locks listed in the tests-for-review file. Nothing here calls AWS,
Bedrock or any AI service. AC-16 is the one pepla-dev test.

## Names the builder must use (pinned by the tests)
- The tools the Recruitment assistant offers: exactly `list_candidates`, `list_roles`, `candidate_interviews`, `list_offers`,
  `list_flags`, `show_records`. Inputs the tests send: `list_candidates` `{ stage, role_id, search, limit }` (REC-10's names),
  `candidate_interviews` `{ candidate_id }`, the others `{}`.
- Field names the tests read: `list_candidates` rows use the candidate list's own names (`id`, `name`, `stage`, `role_title`, `level`,
  `sla_status`, `due_at`, `stage_entered_at`, `applied_at`, `mine`, `not_hired_pending`; `role_id` is allowed) and `counts`.
  `list_roles` rows: `role_id` (or `id`), `job_title`. `candidate_interviews`: `{ interviews: [...] }`, each with its interview id as a
  value, `vote_count`, `pending_count`, and `overall` only from two votes. `list_offers`: `{ offers: [...] }` with `offer_id`,
  `candidate_name`, `role_title`, `state`, `expires_at` (YYYY-MM-DD as stored), `drafted_by_me`. `list_flags`: `{ flags: [...] }` with
  `rule_id` and `candidate_id` (camelCase also read), and no `title` key on `RULE-STRONGNO-001` and `RULE-FEEDBACK-001`.
- A refusal to the model for another company's candidate holds `NOT_FOUND` or "not found". A tool not offered answers `UNKNOWN_TOOL`.
- show_records views: `candidates`, `roles`, `offers`, `interviews`, `flags` (no `candidates_by_stage`: W-1 owed, see T-12).
- The chat header field is `assistant: 'recruitment'`; the chat list item carries `assistant` only on marked chats.

## Choices taken by the test writer (spec left them open)
- T-1 (AC-1, order): "no table read after the sign-in" is judged as no DynamoDB call at all for a caller who is not a Recruiter
  (`requireTenant` reads none today). A robot that is HR without the tick gets the 403 line, and a robot Recruiter of a company with
  Recruitment off gets the module answer: both prove steps 4 and 5 run before step 6.
- T-2 (AC-1, module answer): "its own answer, unchanged words" is judged as equal to what `GET /v1/candidates` answers the same
  caller on the same tables (the shared `requireModule` answer), so no words are pinned here.
- T-3 (AC-1, company B): B's tool answers hold no id of A's candidates, offers or interviews and not A's company id. The model's
  own question and tool inputs name A's ids on purpose and are not judged. Headers and body fields naming A change nothing.
- T-4 (AC-3): "nothing written" means nothing on the state, settings, pending-actions (both tables), events or notifications tables.
  The chat's own rows (hourly count, stored chat, audit row) are written as for any question. "No state row read" covers the whole run.
- T-5 (AC-4): the lists are compared at 20 rows. Each candidate row is about 330 characters, so 25 rows pass the 8000-character cut
  (rule 3) and reach the model cut short. The tests do not judge that; see "For the builder" below.
- T-6 (AC-5): the scores screen (`GET /v1/candidates/{id}/scores`, `submitVote/rec07.mjs` sheet) is the reference for `vote_count`,
  `pending_count` and `overall`. The settings are read with `settingsForRead` (the versions sheet uses, never a write): the state table
  gets no write in the run. `getRecruitmentSettings` would pin versions with an `UpdateItem` this role does not have (spec check
  tidy-up 3 read as "the same versions, read only"). Per-person scores are judged by field names (`votes`, `scores`, `rating`,
  `criteria`, `comment`, `final_score`, `name`, `panel...`) and by the one-vote interview carrying no score at all; the final score's
  value is judged by its number. The date and time are judged as 21 Nov 2026 12:00 (SAST) in either written form.
- T-7 (AC-5, audit): the `candidate_interviews` audit rows are the agent-audit rows that do not hold the question; there is exactly one
  per call, holding the tool name, the candidate id, the person id (`user_id` or `sub`) and the time, and no value.
- T-8 (AC-7): "the same set the tiles answer gives R1" is judged on CANDIDATE tiles that are not grouped. `why.facts` values are
  judged as each fact's JSON value inside the flag. The tiles' `description` is not sent (spec check tidy-up 1), nor `signals`,
  `actions`, `priority` or `score`.
- T-9 (AC-9): every answer call of the turn is judged (`<today>Tuesday 24 Nov 2026</today>` at 23:30 UTC on Monday). The intent
  classifier's call is not judged: rule 6 speaks of the turn's user part, and the classifier is unchanged (rule 8).
- T-10 (AC-10): the expected words are read from the screen files at run time (headers from `<th scope="col">`, `STAGE`,
  `OFFER_WORD`, `INTERVIEW_WORDS.types`, `.status`, `.summary.outOf`); dates as `shortDate` (candidates, roles) and `dayOf` (offers)
  write them, "21 Nov 2026" in South African time. The interviews view writes the average with one decimal ("3.7 out of 5").
- T-11 (AC-12): "the next SAST day" is 22:05 UTC on Monday (00:05 Tuesday in South Africa) with the saved row made live on purpose,
  so only the day in the key can make the answer fresh. A row past its `expiresAt` is tested one minute after it. A positive control
  (R1 again within the hour gets the saved answer) keeps the cache itself working.
- T-12 (rule 7, W-1): the chart title is owed by Iggie, so the `candidates_by_stage` view is left out of step A (the spec's own
  fallback) and goes on a follow-up.
- T-13 (AC-13): the OpenAPI `GET /v1/chats` 200 response has no schema today, so there is no field to add and no test of it.
- T-14 (AC-14): rule 14 says the answer is masked with `redactNumbers`. Today the answer only goes through `sanitisePii`, which leaves
  a spaced phone number ("082 555 0199"). The answer returned, its text block and the stored copy all go through `redactNumbers`.
- T-15 (AC-15): read as text from `talent-flow-infra/*.tf`. Existing policies on the role are compared with develop's text
  (whitespace and comments ignored), judged only on a change that carries these tests. The DynamoDB resource may be written as
  `aws_dynamodb_table.talent_flow_roles.arn` or the `local.tf_table_roles` ARN string; the Lambda resource only as
  `aws_lambda_function.get_intelligence_tiles.arn`. A new environment variable on the function is allowed.
- T-16 (AC-20): the meanings of rule 17 are applied to the tool answers by the test. "Waiting on HR" is the set the candidate list
  shows with `not_hired_pending.awaiting.kind` HR (the seeded one is in it). The candidate lists are asked one stage at a time
  (Applied, Screening, Interview, Offer, 20 rows each) so each stays under the cut, within one tool round.

## For the builder (not tested)
- With 25 rows (the list's default) a `list_candidates` answer passes 8000 characters and the model gets it cut off mid-row. A smaller
  default (20) or fewer characters per row avoids that. AC-4 and AC-20 use 20 rows.
- The throwaway build used in writing these tests is in the kit (`throwaway-build.patch`): not for merge.
