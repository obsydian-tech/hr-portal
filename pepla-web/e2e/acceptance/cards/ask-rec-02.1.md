# ASK-REC-02 step B acceptance notes (NH-303: Batsi summarises interview notes and proposes changes in the Recruitment chat)

Files: `ask-rec-02.1.spec.ts` (AC-17 to AC-19) and `support/ask-rec-02.1/world.ts` (step A's world plus four interviews; data and
helpers only). Step A's fake AWS (`support/ask-rec-02/`) is used unchanged. Spec: `/mnt/project-files/onboarding-cards/specs/ASK-REC-02.md`
(spec check passed 5 Dec 2026). Tier red. Nothing here calls AWS, Bedrock or any AI service; no pepla-dev test (robots never reach
the model; the owed dev click is Iggie's).

Lock: `acceptance-lock/ask-rec-02.1` (one commit) and child locks `ask-rec-02.3` (on top of `ask-rec-02.2`, which merges first),
`ask-rec-02-grants.1` and `nh-252.2`. See the tests-for-review file in the kit for what each child lock changes and why.

## Names the builder must use (pinned by the tests)
- Offered tools, every answer call: step A's six, `summarise_interview_notes` (input `{ interview_id }`), and the four REC-10 tools
  `propose_move_stage`, `propose_not_hired`, `propose_draft_offer`, `propose_add_candidate`. Nothing else.
- The four propose definitions live in exactly one Lambda file under `lambda/shared/`, and both assistants offer the same text.
- The summary reaches the chat model as exactly `{ "shown": true }` (or `{ "error_code": "<code>" }` with the button's code). The summary
  is its own `text` block in the answer, equal to the button's summary for the same interview, and it is stored with the chat.
- A proposal answers the model `{ status, action_id }` and the turn answers status `COMPLETE` with no `pendingAction` (the same shape
  nalekoAiChat gives today).
- Policy: one more statement in `aws_iam_role_policy.ai_chat_ask_rec_02`: Allow `dynamodb:PutItem` on
  `"arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/naleko-pending-actions"`. No new policy, no KMS change (the role is already
  on the PII key's read list), no new Lambda setting (proposals use the default table name).

## Choices taken by the test writer (spec left them open)
- T-1 (AC-17): the summary goes through the button's own function, with its checks in the same order. Company B's interview, an
  interview id with a tenant in it and an unknown id all give `NOT_FOUND`, as the button does.
- T-2 (AC-17): no summary text and no note text in any audit row (the chat's or the summary's). The summary audit row is the
  button's (`notes_summary`), one per summary.
- T-3 (AC-17): each summary counts once more on the shared hourly limit, as the button does; a turn that used the limit up gets a
  code for the summary and no summary call (the tool is still offered, never `UNKNOWN_TOOL`).
- T-4 (AC-18): only the four propose definitions are shared. `list_candidates` and `list_roles` keep their own texts in each
  assistant (step A build review N-1, lock check L-3).
- T-5 (AC-18): a proposal row equals nalekoAiChat's for the same input (ids and times aside), with `proposed_by_person` from the token
  and 14 days to expire. A `tenant_id` from the model is refused with `INVALID_PROPOSAL`.
- T-6 (AC-19): "nothing else changes" (other policies, the role, the Lambda's settings, the key files, resource counts) judges only
  this card's own change: the change that adds the PutItem line, or one that touches this lock's files.
- T-7: audit rows are read from the writes, not the table: under the fixed test clock the chat's row and the summary's row have the
  same key, so the table keeps only the last. On a real clock this needs the same millisecond; the build review should say whether
  the two rows can ever share a key in production.

## For the builder
- Wire the tool through `talentFlowAiChat/index.mjs` and `notes-summary.mjs` only: int-ui-07 AC-11 allows the string "notes-summary"
  only in its listed files, so no new file may name it.
- No new file may import ai-guard (rec-10 AC-8 pins the importers).
- `answerBlocks` may take the summaries as an extra argument; the summary block goes before the record blocks.
- A throwaway build that passes every test is in the kit (`throwaway-build.patch`, NOT FOR MERGE). It is one way, not the way.
