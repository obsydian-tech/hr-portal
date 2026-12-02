# REC-08 acceptance notes (Keep and remove data: candidate notice, scheduled removal, and a log of who looked, NH-242)

Files: `rec-08.spec.ts` (AC-1 to AC-10) and `support/rec-08/` (fake AWS copied from REC-10's with code added only, `harness.ts`,
`world.ts` (the removal fixture), `grants.ts` (what REC-08 adds to IAM and Terraform, for this card and for older locks), develop
baseline `baseline-b48d946.json`, dev seed contract `dev-ids.json`). Spec: `/mnt/project-files/onboarding-cards/specs/REC-08.md`
(spec check round 2 passed, E-1 to E-4 written in before these tests). Tier red.

Locks: `acceptance-lock/rec-08` (commit 1: this card's files). Commit 2 on top, `acceptance-lock/rec-08.1`, changes the older locked
lines a correct build turns red, each only to leave out exactly REC-08's additions (listed below). Both names checked free with
`git ls-remote` and the project bundles on 2 Dec; check again before pushing.

## Names the builder must use (pinned by the tests)
- `lambda/recruitmentPrivacy/index.mjs` (or `index.js`) exports `handler`; Terraform function name `recruitmentPrivacy`, its own role (T1).
  It takes the CandidateCreated event, the schedule event (`source: aws.events`, `detail-type: Scheduled Event`) and the four routes.
- Routes (T2): `POST /v1/candidates/{id}/notice/resend`, `POST /v1/candidates/{id}/remove-now`, `GET /v1/recruitment/removals`,
  `GET /v1/candidates/{id}/views`. An error answer carries its code as `code` (or `error`, or `error.code`).
- Settings (T4): the new Lambda reads `CANDIDATE_NOTICE_ENABLED` (only `"true"` is on), `TALENT_FLOW_EVENTS_TABLE`, `REMOVALS_TABLE_NAME`,
  and the usual `STATE_TABLE_NAME`, `CONFIG_TABLE_NAME`, `ROLES_TABLE_NAME`, `TENANTS_TABLE`, `IDEMPOTENCY_TABLE_NAME`,
  `NOTIFICATION_QUEUE_URL`, `UPLOAD_BUCKET`, `COGNITO_POOL_ID`. The sender reads `CANDIDATE_NOTICE_MODE` and `CANDIDATE_NOTICE_TEST_EMAIL`.
- The old-system script is `scripts/recruitment/set-remove-on.mjs`, `--env dev|prod`, `--apply` (T6). It prints the count of rows
  "no company, left alone".
- Terraform labels of every new resource start `recruitment_privacy`, `remove_expired_candidates`, `recruitment_removals` or `rec08` (T5).
- View rows: `PK TENANT#<t>#VIEWS#<candidate>`, `SK <kind>#<person>#<slot>`, through `lambda/shared/recruitment-audit.mjs`.
- Exactly these REC-08-labelled Terraform resources (AC-8, `REC08_RESOURCE_BOUNDS` in `support/rec-08/grants.ts`, min to max per type):
  one `aws_dynamodb_table` (named `recruitment-removals`), one Lambda, one role, 1 to 2 role policies, 0 to 1 log group, two event
  rules and two targets, 2 to 3 Lambda permissions, one API integration, four routes, 0 to 6 metric filters, 1 to 6 alarms. No other type.
- "Due" means `remove_on` on or before today's date (UTC). A candidate whose `remove_on` is tomorrow stays (AC-3).

## Choices taken by the test writer (spec left them open)
- T3: a Postmark refusal (4xx) stores `FAILED` on the candidate's notice or on the claim row (the sender has no state-table grant).
- T7: `remove_on` may be stored as a day or a full ISO time; the tests compare its first 10 characters.
- T8: "B's due candidate" (AC-3) is removed only in B's own pass, with B's tombstone and B's log row. AC-9's "never touches B's rows
  when running A" is tested with a stray row in A's index that points at a B candidate, and with a run where B has Recruitment off.
  On pepla-dev the B candidate is that stray-row kind and must remain (AC-10).
- T9: "counted for an alarm" is a CloudWatch metric (PutMetricData, or an embedded-metric log line) or a log line matched by a
  Terraform metric filter on that Lambda's own log group; either way on a metric a Terraform alarm watches. View-log failures log
  "View log not written" (rule 6); the removal-failure log text is the builder's (the spec names none).
- T10: a tombstone's `stage_at_removal` is `NOT_HIRED` for the job; for remove-now it may be `NOT_HIRED` or the stage it was in.
- T11: signed-letter delete markers (they hold no data) may stay; every object version under the candidate's offer prefixes goes.
- T12: the salary reveal fails closed when its view row cannot be written (see the section below the moved lines).
- Scoring links removed are the ones the candidate points at (interview `guest_link_hash` and `removed_guest_link_hash`, old token
  pointers). A link with no pointer is left (spec L-1).
- Allowed, not required, on the new role: `cognito-idp:AdminGetUser` on the pool and a `Query` on the companies table (the Reply-To
  lookup in `people-contacts.mjs`), `Query` on the config table's `GSI1-active-configs` (settings), `kms:GenerateDataKey`/`Decrypt` on
  the notification queue's key, `cloudwatch:PutMetricData`. KMS actions must be written out (a `local.tf_kms_actions` list cannot be read).
- The role may be named once on the PII key's read list in `infra/kms.tf` (the tenants table it reads is encrypted with that key), as
  `"arn:aws:iam::${var.aws_account_id}:role/talent-flow/talent-flow-role-recruitmentPrivacy"`; `grants.ts` `withoutRec08KmsLine` takes it out.
- A removal log row on a run that removed nothing is not pinned. `counts.files` may count objects or versions.
- AC-3's literal text says nothing else changes, rule 3 says each company is processed: B's due candidate goes in B's pass (T8).
- Extra holes tested from the standing list: a stranger re-sending the Recruiter's Idempotency-Key (another A Recruiter, and B's) gets
  404, not the saved answer (line 8); a Recruiter whose recruitment tick was just taken away is refused (line 7); no log line holds
  the candidate's phone, with or without spaces (line 9).

## How the tests run
AC-1 to AC-9: Lambda, script and text tests, once at desktop-1280, never on pepla-dev. Each Lambda call is a fresh Node process over
the fake AWS; the clock is set per call (`world.now`). S3 is versioned. Bedrock and every AI client are refused. AC-10 runs on
pepla-dev only, at both widths, each width on its own seeded rows (`support/rec-08/dev-ids.json`, `seed_rec08` in
`scripts/ci/seed-dev.py`, surname `Seed-Removal`). The dev test invokes `recruitmentPrivacy` with the aws command line (the CI deploy
role may: `bootstrap/dev/main.tf` denies only the six AI Lambdas) and reads rows and object versions with it.

## Older locked lines moved by rec-08.1
Found by running the 87 older suites that name IAM, Terraform, the state table, offers.mjs, the seed or the route checks, on develop
b48d946 and on the throwaway build (2 Dec). Every line below was green on develop and red on the throwaway, and each now leaves out
exactly REC-08's addition, through one helper in `support/rec-08/grants.ts`; anything more than REC-08's addition still fails.
- recruitmentPrivacy's own role and policy (`isRec08Policy`, `isRec08RoleKey`, every line within rule 8): `int-01` AC-16, `int-01f` AC-8,
  `mod-01` AC-8, `rec-02` AC-11, `rec-04` AC-8, `rec-07` AC-9, `rec-15` AC-17, `rec-15b` AC-17, `rec-15c` AC-17, `rec-15d` AC-17, `ten-03` AC-10.
- getCandidate's one new line, PutItem on the state table (`isRec08GetCandidateGrant`): `int-01` AC-16, `int-01f` AC-8, `mod-01` AC-8,
  `rec-01` AC-8, `rec-02` AC-11, `rec-04` AC-8, `rec-07` AC-9, `rec-15` AC-17, `rec-15b` AC-17, `rec-15c` AC-17, `rec-15d` AC-17, `ten-03` AC-10.
- The PII key's read-list line (`REC08_KMS_READER`, `withoutRec08KmsLine`): `chat-15` AC-12, `onb-22` AC-8, `rec-05-kms` AC-4, `rec-06.1` AC-9,
  `rec-09-kms` AC-3 and AC-4, `rec-16` AC-6 (c) and AC-10, `ten-02` AC-13 (recruitmentPrivacy added to the named TalentFlow roles).
- REC-08's Terraform resources and alarm-list name (`isRec08Resource`, `REC08_FN`): `chat-15` AC-12 (add-only list, the Lambda error alarm list).
- REC-08's table (`isRec08Table`: a REC-08 label AND named `recruitment-removals`, nothing else): `chat-02` AC-31 and `ops-05` AC-7 count
  31 tables without it (ops-05 still checks its deletion protection). Any other new table, REC-08 label or not, still fails them.
- The state table's remove-on-index and view_expires_at TTL (`stateBlockWithoutRec08`): `rec-06.1` AC-9, `rec-ui-03-tasks` AC-11.
- The view row a candidate read writes (`isRec08ViewCall`, `withoutRec08ViewRows`): `rec-15c` "writes nothing" (D-T-C7) and "only granted
  calls" (D-T-C8) in every AC that reads the record, its "changes no row" lines, and `rec-ui-02-pending` AC-P1.
- offers.mjs's one recordView line (`offersWithoutRec08`, `rec08OffersLineAsDevelop`): `rec-05.5` AC-9, `rec-16` AC-6 (c). The builder writes
  exactly `await recordView({ tenantId: ctx.tenantId, personId: ctx.personId, kind: 'OFFER_SALARY_VIEWED', candidateId: row.candidate_id,
  offerId: row.offer_id, at, required: true });` (", required: true" may be left out only if the helper fails closed by itself); any other
  change to offers.mjs still fails both pins.
Named in the spec but not turned red by the throwaway (left as they are): `ten-01`, `onb-18`, `rec-03`, `rec-12`, `rec-17`, `int-04`, `rec-05`.

## What the older suites also need from a correct build (not moved; the builder must do these)
- `api/openapi.yaml` describes the four routes (with `x-tenant: token` and `x-roles`), `pepla-web/src/app/core/api/openapi.d.ts` is
  regenerated (`npm run api:types`), and `scripts/tenancy/ten-04-rows.json` has a walk row for each (ten-04 AC-1/4/7, onb-22 AC-4, nh-261 AC-8,
  rec-ui-03-read AC-3.6b, rec-ui-03-tasks AC-11b).
- The new table has `lifecycle { prevent_destroy = true }` and deletion protection (ops-05 AC-7, `scripts/ci/check-prevent-destroy.py`).
- The seed still runs under be-16's fake, which has no S3 client (be-16 AC-4): create the S3 client so a missing one is a warning, not a crash.
- T12: the salary reveal keeps REC-05's rule (rec-05 AC-8): no salary when its view row cannot be written (500). D-REC-8.1 ("a failed write
  never blocks the read") applies to the record and the scores. The spec puts the reveal under D-REC-8.1 too, but rec-05 AC-8 is a locked
  security line the spec did not list for moving, so the test writer kept the stricter rule (decisions log, 2 Dec).

## Leftovers for the security review
- L-1 to L-5 of the spec stand as written there.
- A row with no `tenant_id` never gets `remove_on` (AC-2). Lock check round 1 asked for Not hired to answer 200 on such a row; it cannot:
  REC-02's locked `complete()` writes with `ConditionExpression: 'tenant_id = :t AND currentStage = :cur'`, so Not hired on a row with no
  company always answers 409 `NOT_OPEN` and writes nothing. Making it answer 200 would move a locked REC-02 line, which the spec does
  not ask for. The test instead requires exactly 409 `NOT_OPEN`, no `remove_on` and the state table unchanged, so any build that dates
  such a row by any write fails (planted fault F66). The log line `No company on row, removal not scheduled` is therefore not reached
  through Not hired; the old-system script's "no company, left alone" count (AC-2) still is.
