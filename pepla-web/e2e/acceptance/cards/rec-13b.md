# REC-13 step B · Attach old candidates to roles (NH-258): test notes

Spec: `/mnt/project-files/onboarding-cards/specs/REC-13.md` (rules 10 to 17, AC-9 to AC-13). Tests: `rec-13b.spec.ts`, `support/rec-13b/`
(`world.ts`, `dev-ids.json`). Lock: `acceptance-lock/rec-13b` (this file, the spec file, `support/rec-13b/`). No child lock: no older locked
file moves.

The script runs for real in a fresh Node process against REC-14's fake AWS (`support/rec-14/fake-aws`, read, not copied or changed), as
REC-03's stage move does. The fake's own `flipOnUpdate` makes the concurrent writer of AC-12. Scan pages are 3 rows and Query pages 2.

## Pinned by the test writer where the spec is silent

- **D-T-13B.1** A legacy row is a candidate `SAGA` row whose `tenant_id` is the `--tenant` company and that has no `role_id` attribute.
  The company is decided by `tenant_id` only: a row of company B whose index key (`GSI1PK`) points at company A is B's (A's run never
  touches it; B's dry run counts it).
- **D-T-13B.2** A `hiringManagerId` that is missing, empty or only spaces is "no hiring manager"; a `positionTitle` that is missing, empty or
  only spaces is "no title". A row with neither counts as no hiring manager.
- **D-T-13B.3** The dry run prints each count on its own line as `<label>: <number>`, with these labels: `roles to open`,
  `roles to close`, `candidates to attach`, `left without a role`, `left without a title` (case and spaces around the colon free; other
  lines free). "Roles to open" counts new roles that will be stored `OPEN`, "roles to close" new roles stored `CLOSED`; a role row already
  there counts in neither. An `--apply` prints the same five lines for what it did; a second `--apply` prints `0` for the first three (the
  two "left" counts may stay above zero: those rows are still there).
- **D-T-13B.4** `--check` exits 1 while a candidate of the company has no role and could be given one (it has a hiring manager and a
  title); rows left by rule 12 (no hiring manager, no title) do not hold it at 1. This reads rule 10's "(rule 12)" as covering both kinds
  of left rows. `--check` writes nothing.
- **D-T-13B.5** The role's `job_title` is the first spelling in candidate id order, trimmed (" Driver " gives "Driver"). `department` is
  the stored text, or `""` when the rows have none; there is no `department_id`. `level` is as stored on the candidates.
- **D-T-13B.6** The role row holds exactly: `pk`, `sk`, `tenant_id`, `role_id`, `job_title`, `department`, `level`, `hiring_manager_id`,
  `criteria`, `panel_size`, `status`, `legacy`, `opened_at`, `opened_by`, plus `closed_at` and `closed_by` when `CLOSED`. `criteria` is the
  company's active `SCORING_WEIGHTS.defaultCriteria` as `{ key, label }`; an older inactive version is never read. `panel_size` is the
  active `PANEL_CONFIG.panelSize[level]`, else the built-in size of that level (JUNIOR 2, MID 3, SENIOR 4), else 3.
- **D-T-13B.7** `opened_at` is the oldest of each candidate's `appliedDate` (or its `createdAt` when it has no `appliedDate`); with no date
  on any candidate it is the run time. `closed_at` is the run time.
- **D-T-13B.8** "A second `--apply` writes nothing": no row of any table changes and no `UpdateItem` is sent. A conditional role
  `PutItem` that finds the row already there is allowed (it changes nothing).
- **D-T-13B.9** A role `PutItem` that fails for a reason other than its condition (throughput, for example): none of that group's
  candidates gets the role id (they would point at a role that is never made, and a later run would not see them as legacy), and the run
  does not exit 0. A candidate update that fails its condition (another writer got there first) is skipped; the exit code is not pinned for
  that case.
- **D-T-13B.10** The account must be a 12-digit account number. An empty answer or any other word from STS is "cannot be found out":
  refused before any table read, for `--env dev` too.
- **D-T-13B.11** "Nothing read" on a refusal means no DynamoDB call at all (STS may be asked first). Every refusal exits non-zero.
- **D-T-13B.12** The output never holds a person's name, email, phone or ID number (spaced or not), a title, a department, a hiring
  manager id, a candidate id, or another company's id. Role ids and the `--tenant` company id may be printed.
- **D-T-13B.13** The script calls only DynamoDB (and STS, through the SDK or the `aws` command). Its only Scan is of `talent-flow-state`;
  it reads only the candidate, settings, roles and company tables and writes only the candidate and roles tables. The candidate update's
  condition holds only while the row has no `role_id` and is the company's (checked by running the condition on three rows).
- **D-T-13B.14** Dev (rule 16): the attach step comes after the seed and the stage move, before `npm run e2e:acceptance`; every line passes
  `--env dev`; the dry run's company is `founding_tenant_id` of `infra/env/dev.tfvars`; exactly one `--apply` and then a `--check`, both on
  `ten_c3w4lkc0mpanyc0000000000ab` (literally, or a variable set to it in the step). `seed-dev.py` reads `support/rec-13b/dev-ids.json`.
- **D-T-13B.15** The four dev rows in company C use a made-up hiring manager id (`sub-rec13b-walk-hm`): company C has no hiring manager
  login, and the script does not check the person. The seed writes them whole each run with no `role_id`, so the apply attaches them again
  each run and the role rows stay as first made.
- **D-T-13B.16** The dev line proves "company A untouched" with INT-UI-05's seeded candidate (`support/int-ui/dev-ids-05.json`), a company A
  row with a hiring manager, a title and no role: it must still have `role_id` null. It runs the script's two read-only modes itself
  (`--check` on C, a dry run on A) with the run's own dev sign-in; it never runs `--apply`.
