# NH-373 (ER-09) step B · The change-request emails: lock nh-373-mail

Spec: `onboarding-cards/specs/NH-373.md` step B (D-373.22 to D-373.25, AC-B1 to AC-B6), read with `NH-373-HR-side.md` D-373B.14 to
D-373B.18 and its section 4 additions. Steps A (PR 796), C (805) and D (800) are merged.
Tests: `nh-373-mail.spec.ts`. AC-B1 to AC-B4 run the real `sendPersonRequestEmail` handler once per call in a fresh Node process against
step A's stand-ins with REC-16's Postmark (`support/nh-373-mail/world.ts`, over `support/nh-373-mail/fake-aws/`, a copy of step A's harness
with REC-16's `postmark.mjs` and `load.mjs`, one first line added to each changed file). AC-B5 reads Terraform, the package, the code and
`allow/nh-373-mail.json`, and runs `pins.mjs` and `check-permissions.py`. All run once, at 1280, before merge. AC-B6 is the one dev test
(`@pepla-dev`): a tax request on company A's employee (`E2E_EMP`), made and then declined by HR, as step A's AC-12.
Written on develop 6563df8 (PR 841, NH-394 step A); after lock check round 1, fixed (F-1 to F-5) and rebased onto develop e8236b95 (PR 849).

## What the builder makes (from the spec)

- `lambda/sendPersonRequestEmail/index.mjs` (new, with `package.json` and `package-lock.json` for `postmark`): on the onboarding bus,
  source `naleko.people`, detail types `request.created`, `request.approved`, `request.declined`. Finds the request (Query
  `begins_with(sk, "REQ#")` on `TENANT#<t>#PERSON#<p>`, filtered on `request_id`), checks type and status, reads the PROFILE's
  `work_email`, claims `msg_created` or `msg_decided` (D-373.22 condition), sends through Postmark, marks `SENT` with the message id,
  `FAILED` and throws on a 4xx, logs `SEND_UNKNOWN` and stops on anything else. Settings: exactly `CORE_PEOPLE_TABLE`,
  `PERSON_REQUEST_EMAIL_MODE` (`TEST_ADDRESS` or `EMPLOYEE`), `PERSON_REQUEST_TEST_EMAIL` (a `@blackhole.postmarkapp.com` address),
  `POSTMARK_API_TOKEN`, `POSTMARK_SENDER_EMAIL`. No tenants read (D-373B.14), no `id_number` or `account_number` key in its own files
  (D-373B.15), no import of `shared/ai-guard.mjs` (rec-10 AC-8 pins its importers; keep the test-address check in the file, as
  `companyReplyAddress` does).
- `lambda/shared/person-requests.mjs`: the {detail} words; `lambda/shared/people-items.mjs`: the six REQ marker fields (D-373B.16).
- `infra/person-request-email.tf` (D-373B.17), with these exact labels (the child lock leaves out exactly these, so another label turns
  older tests red): `aws_iam_role.send_person_request_email`, `aws_iam_role_policy.send_person_request_email`,
  `aws_lambda_function.send_person_request_email`, `aws_lambda_function_event_invoke_config.send_person_request_email`,
  `aws_cloudwatch_event_rule.send_person_request_email`, `aws_cloudwatch_event_target.send_person_request_email`,
  `aws_lambda_permission.send_person_request_email`, `aws_sqs_queue.person_request_email_failed`,
  `aws_cloudwatch_log_metric_filter.person_request_email_trouble`, `aws_cloudwatch_metric_alarm.person_request_email_trouble`,
  `aws_cloudwatch_metric_alarm.person_request_email_failed`; the setting `person_request_email_mode` (default and only value in this
  repo `TEST_ADDRESS`). The log group `/aws/lambda/sendPersonRequestEmail` made once (T-373M.10). Nothing in `infra/modules`,
  nothing in `infra/kms.tf`. Keep one `UpdateItem` call site in the handler (see "pins" below).
- The pins tool: `pins.mjs declare` writes one permission line per call site, and `pins.mjs check` counts repeats, so two call sites
  that give the same "could not judge" line cannot both be declared. The throwaway build sends all three `UpdateItem`s through one
  helper for that reason.
- `allow/nh-373-mail.json`: made with `pins.mjs declare --card nh-373-mail` on the build; the lock holds the throwaway build's copy, and
  the builder regenerates it if the lines differ (the lock check reads it).

## Guard checks

None: every test is red on develop (the function does not exist). AC-B6 is skipped before merge.

## Choices these tests make where the spec is silent (T-373M.x; the lock check may question them)

- T-373M.1 Each outcome is one JSON log line whose `message` is the outcome word (`REQUEST_EMAIL_SENT`, `STATE_MISMATCH`,
  `ALREADY_SENT`, `NO_EMAIL`, `SEND_FAILED`, `SEND_UNKNOWN`) with ids only (`tenant_id`, `person_id`, `request_id`, `request_type`); no
  address, reason, value or name in any log line. No log line holds an `@` at all: Postmark's own error text can name an address, so
  it never goes into a log line.
- T-373M.2 `request.created` for a request that is no longer `OPEN` when the event is handled: D-373.22 and AC-B1 make it
  `STATE_MISMATCH` (nothing written or sent); sending message 1 once anyway (marker `SENT`, only the `msg_created` fields changed) also
  passes. Nothing else does. `request.approved` and `request.declined` need the matching status, else `STATE_MISMATCH`. A type that
  differs from the event's is `STATE_MISMATCH` too.
- T-373M.3 A missing or broken PROFILE `work_email` is `NO_EMAIL` (no claim, no send) in both modes, `TEST_ADDRESS` included.
- T-373M.4 The reason: control characters (line breaks and tabs included) removed, cut to 500 characters, as is in `TextBody`;
  `HtmlBody` is the same text HTML-escaped (its text equals `TextBody`, read as a browser reads it: any decimal or hex entity, `&lt;`,
  `&gt;`, `&quot;`, `&apos;`, `&amp;`). HR's `&`, `<`, `>`, `"` and `'` are all escaped, and an entity HR typed (`&amp;`) shows as
  typed, so its `&` is escaped too.
- T-373M.5 Postmark 4xx (401, 400, 404, 429 and the "answered" refusals) is `FAILED` plus a thrown error; a timeout, a dropped
  connection, a 5xx or an answer with no `MessageID` is `SEND_UNKNOWN`, marker left `SENDING`, never sent again (the HM pattern).
- T-373M.6 The mode and the test address are checked when the Lambda loads, in both modes: an unknown or missing mode, or a test
  address that is not a robot one, throws before any read.
- T-373M.7 The run changes only `msg_<kind>`, `msg_<kind>_at` and `msg_<kind>_id` on the request item; the claim condition also holds
  `tenant_id = :t`. A claim refused by anything other than the condition (throttled) sends nothing and throws.
- T-373M.8 The role: exactly D-373.25's lines, with `kms:ViaService` alone or with the table-name context; `logs:CreateLogGroup` on its
  own group allowed, not required; `sqs:SendMessage` on its own failure queue only.
- T-373M.9 AC-B6 reads the request item on dev (`aws dynamodb query` on `naleko-people-dev-core-people`) and the function's log; it never
  reads an email.
- T-373M.10 The log group is made exactly once: on the list in `infra/cloudwatch.tf` (as every Lambda's is), or as
  `aws_cloudwatch_log_group.send_person_request_email` in `infra/person-request-email.tf` (D-373B.17's list), never both. Either way the
  role's log lines name the group by its literal ARN (`arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/
  sendPersonRequestEmail:*`), as every role in the repo does.
- T-373M.11 Every address a message carries other than `From` (`To`, `Cc`, `Bcc`, `ReplyTo`, `Headers`, any other field holding an `@`)
  is exactly the test address in `TEST_ADDRESS` mode, and exactly the PROFILE's `work_email` in `EMPLOYEE` mode.
- T-373M.12 The alarm on the filter's metric is made (no `count = 0`, no empty `for_each`), its actions are on, and its
  `alarm_actions` is not empty (the HM email's alarm names `module.alarms[*].sns_topic_arn`).
- T-373M.13 The request look-up reads on page by page with no `Limit` (D-373.6, "the same for every request look-up in this card"):
  the request is found between an older and a newer request of the same type, also one item a page.

## Child lock nh-373-mail.1 (same commit; older files that go red on the throwaway build)

Moved by the smallest change, beside each nh-394.1 edit (beside nh-373's own edit in nh-365, a new filter in nh-294), through
`support/nh-373-mail-older/grants.ts` and `support/nh-373-mail-older/permission-line.ts`. Each leaves out exactly step B's role and
policy (the policy only while it holds exactly its lines), its resources by exact type and label, its filter and two alarms (only at the
infra root), or (nh-384 AC-10) the permission line moved by one function and only its "could not judge" lines, only on the pull request
that brings `lambda/sendPersonRequestEmail/index.mjs` in. The red tests on the throwaway build (develop 6563df8), each green with the
child lock: chat-15 AC-12, int-01 AC-16, int-01f AC-8, mod-01 AC-8, nh-252 AC-5, nh-294 AC-2, AC-3, AC-4 and AC-6, nh-365 AC-4,
nh-384 AC-10, rec-02 AC-11, rec-04 AC-8, rec-07 AC-9, rec-15/15b/15c/15d AC-17, ten-03 AC-10.
Not moved: rec-10 AC-8 (the build keeps the test-address check in its file), onb-14 (D-373B.15 kept), rec-16 and int-04 (green), the
kms read-list files (no `kms.tf` line).
nh-294 moved although the HR-side spec expected it to stay: its AC-2 to AC-6 read any filter or alarm that says SEND_UNKNOWN as the
hiring manager's, and D-373B.17 puts step B's alarm on SEND_UNKNOWN at the infra root.

## What these tests must catch (the bar, before round one)

Spec step B, each with a planted fault in the kit's `planted-faults.py`: an email before the save or for a request that is not stored
(AC-B1); a cancelled request emailed; a decision email for a request not in that status; a second email for the same event, for a
SENDING or SENT marker, or after an unknown result (AC-B2); a send before the claim; a marker write that makes a stream event or changes
anything else on the item; the wrong words, a changed bank line, a reason not cleaned or not escaped (AC-B3); a value, last-4, name,
address or reason in an email or a log line; an email to a real address in TEST_ADDRESS, to the personal address in EMPLOYEE, or with
a bad mode or test address (AC-B4); another company's request or PROFILE; IAM beyond D-373.25, a wildcard, a missing queue, alarm or
lock file, the mode not TEST_ADDRESS, an undeclared line (AC-B5).
