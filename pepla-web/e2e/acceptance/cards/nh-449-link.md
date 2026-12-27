# NH-449 step B (an uploaded manager is tied to their own record at sign-in, by work email) · what the tests take where the spec is silent

Lock `acceptance-lock/nh-449-link` with its child locks in the same commit (list at the end). Spec: /mnt/project-files/onboarding-cards/specs/NH-449.md, AC-5 to AC-13, with the 27 Dec changes (D-449.12, D-449.13).
Test writer: Opus, 27 Dec 2026, on develop 04e59640. Red card: the extra Opus security review runs before merge, and `red-approved` is needed.

## How the tests run
- No screen. AC-5 to AC-11 and AC-13 run once, at 1280, before merge; the phone copy skips. AC-12 is the one dev test.
- AC-5 to AC-10 run the real `cognitoPostAuth` in a fresh Node process on `support/nh-449-link/fake-aws` (nh-449's copy; added: `by_work_email` and `by_signin` answer keys only, a consistent read of an index is
  refused, a planted fault can name one index). AC-11 runs the real writers, the real seed and the real back-fill script. AC-13 reads Terraform and runs `check-permissions.py` and the pins check (about 4 minutes).

## What the builder must provide
- **T-449L.1 The exact change to the watched files is `allow/nh-449-link.json`**, judged character for character by the pins check: `lambda/cognitoPostAuth/index.mjs` and
  `lambda/shared/people-link.mjs`, nothing else. Copy the two diffs; do not paraphrase them. `lambda/shared/people-items.mjs` changes too, but has no declared diff: it is judged by what it does (AC-11 (a), T-449L.2). `support/nh-449-link-older/sign-in-by-email.ts` (child lock onb-22.16) holds the hash of the resulting sign-in file, whitespace aside.
- **T-449L.2 The key**: `emailKey(tenantId, email)` in `people-items.mjs` = `TENANT#<company>#EMAIL#<address, trimmed, lower case>`; an empty or blank address has no key. `buildItem('PROFILE')` sets `email_key`;
  `profileUpdateCommand` sets it, or removes it, in the same UpdateItem that moves `work_email`.
- **T-449L.3 No event of its own**: `email_key` joins the quiet PROFILE fields in `lambda/shared/people-events.mjs`. Without it the back-fill would send one `person.updated` per person of every company.
- **T-449L.4 The lines the route writes** (each run of the route writes exactly one; never an address, sign-in id, name, phone, key, or anything of another company):
  | case | line | reason | other fields |
  |---|---|---|---|
  | tied | PERSON_LINKED | none | `tenantId`, `personId`, `route: 'email'` |
  | under 3.5 s left; address not verified | PERSON_LINK_SKIPPED | `time`, `unverified` | `tenantId`; core-people is not asked |
  | no usable hit | PERSON_LINK_SKIPPED | `none_found` | `tenantId`, and `dropped` (how many hits were not this company's PROFILE) when there were any |
  | two hits | PERSON_LINK_AMBIGUOUS (warn) | `ambiguous` | `tenantId` |
  | the PROFILE says no | PERSON_LINK_SKIPPED, or PERSON_LINK_CONFLICT (warn) for `conflict` | `mismatch`, `already`, `status`, `signin_taken`, `conflict` | `tenantId`, `personId` |
  | a lost race | PERSON_LINK_SKIPPED | `changed` | `tenantId`, `personId` |
  | a failed step | PERSON_LINK_FAILED (error) | `error` | `tenantId`, `step`, `errorName`, `personId` once known |
- **T-449L.5 Two hits never tie anyone, even when one is dropped.** The lookup has `Limit 2`, so one own hit beside a foreign one may hide a second own person. No filter on the Query, for the same reason.
- **T-449L.6 Order**: the lookup, the PROFILE read, the `by_signin` lookup, the write; a step stops at its first failure. The four are named as four different `step` words. One deadline (about 1.5 s) for the whole step.
- **T-449L.7 The old rule's no is final**: with one `employees` row that has an `employee_id`, `by_work_email` is never asked, whatever the old rule answered. Two rows: neither route.
- **T-449L.8 The Query is written in the handler** with its table (`process.env.CORE_PEOPLE_TABLE`) and index in plain sight (D-449.13). The test takes the Terraform line away in a copy and the permission check must name the missing Query.
- **T-449L.9 `scripts/people/add-email-keys.mjs`** `--env dev|prod [--apply | --check] [--prod-account <id>]`: dry run by default; anything else refused before a table is touched; the login must be in the account `--env`
  names. Prints only `<label>: <number>` lines: `people`, `no_work_email`, `already`, `would_write` or `written` or `missing`, `changed`, `error`. A wrong key is put right and a key without an address removed.
  Each write touches `email_key` only and is conditional on the work email it read. Exit 1 when `missing` or `error` is above 0; not 0 either when the companies or a company's people cannot be read. Every page of companies and of people is read. A removal is conditional on there still being no address. Never scans core-people.
- **T-449L.10 The dev seed**: `email_key` on every person it gives a work email, and `seed_nh449` writes the three people of `support/nh-449-link/dev-ids.json` in company A: an uploaded manager whose work email is the
  hm-it login's address (untied again on every run), their one report, and another manager whose address is nobody's login.
- **T-449L.11 The dev workflow** (`app-e2e-dev.yml`): `add-email-keys.mjs --env dev --apply`, then `--check`, after the seed and before the tests. Dev only.
- **T-449L.12 Terraform**: the attribute and the index in `infra/core-people.tf`, one statement (Sid starts `CorePeopleLink`) on `aws_iam_role_policy.cognito_post_auth` in `infra/iam_per_lambda.tf`. No other Terraform file.
- **T-449L.13 The report script's help** (step A's leftover) holds the words "causes will not add up"; `explain-unlinked.mjs` prints it with its usage text. Nothing else about the report moves (nh-449 AC-3 and AC-4).

## AC-12 on dev
`E2E_HM_IT` (Manager, company A, no `employees` row) must be found with exactly the seeded report; `E2E_TF` (Admin and Manager, company A) must stay not found. A few sign-ins are allowed in 90 s, because the step is
best effort (skipped on a slow start). It writes nothing but the tie, and the next seed takes that away.

## Child locks (same commit)
Each edit is marked in the test file with its child-lock name.
| name | file | what it now takes |
|---|---|---|
| `nh-365.16` | `nh-365.spec.ts` AC-1, 2, 6 | a seventh index `by_work_email` (KEYS_ONLY, no range key), the attribute `email_key`, and that key on the PROFILE |
| `nh-367.3` | `nh-367.spec.ts` AC-1 | `email_key` in the hire's transaction, on the PROFILE only and with this company and address |
| `nh-368.2` | `nh-368.spec.ts` AC-2, 9; `support/nh-368/grants.ts`, `support/nh-368/world.ts` | no usable `employees` row: one `by_work_email` lookup; the role's one new line. The readers of `grants.ts` (nh-365 AC-4, ten-02 AC-13 and others) take the same line |
| `nh-384.20` | `nh-384.spec.ts` AC-10 | on the pull request that lands this card, the permission check's counts move by these four calls only |
| `nh-436-a.1` | `nh-436-a.spec.ts` AC-A6 | the same |
| `nh-448.4` | `nh-448.spec.ts` | the same, with cognitoPostAuth's three new "could not judge" lines |
| `nh-449.1` | `nh-449.spec.ts` AC-1, 2 | where the old route finds no usable row: a second line, `PERSON_LINK_SKIPPED none_found`, and one lookup more |
| `onb-22.16` | `onb-22.spec.ts` AC-10 | the sign-in file may be exactly this card's version (hash in `support/nh-449-link-older/sign-in-by-email.ts`) |

Joined with NH-403 (27 Dec, locks `nh-449-link.1`, `nh-384.21`, `nh-436-a.2`, `nh-448.5`, `onb-22.17`, one commit): NH-403 landed on develop first and changed four of
these files too. That commit puts this card's lines above back, word for word, beside NH-403's in `nh-384`, `nh-436-a`, `nh-448` and `onb-22`. No check is added, loosened or taken away.

AC-8 is green on develop by design: it says the old route does not change. The other new tests are red there.
