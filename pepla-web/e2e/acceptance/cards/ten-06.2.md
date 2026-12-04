# TEN-06.2

Card: TEN-06.2 Seed the TalentFlow-only test login on pepla-dev (NH-338, follow-up to NH-198 TEN-06, epic NH-192 Tenancy)

Test files: `ten-06.2.spec.ts` and `support/ten-06.2/fake-aws` (a fake boto3)

Spec: [NH-338](https://obsydian.atlassian.net/browse/NH-338)

Lock: acceptance-lock/ten-06.2 (AC-1 to AC-7, all no-backend). No dev test of its own: TEN-06's locked AC-8
(`ten-06.spec.ts`) is the dev proof, read in the first dev run after merge in which it actually ran.

Nothing here opens the app. AC-1 to AC-4 and AC-7 run the whole real `scripts/ci/seed-dev.py` against
`support/ten-06.2/fake-aws` (STS says pepla-dev; two Cognito pools that sign people in by email as the real ones do,
so a person's username is a generated id and the email is an alias; Secrets Manager; DynamoDB). AC-6 runs the real
`scripts/ci/load-e2e-logins.py` against the same fake. AC-5 runs the real `lambda/getCandidates` handler as the moved
person with REC-14's Lambda harness (read only). These run once, in `desktop-1280`.

Read by the verifier where the card is silent (also in the test file header):

- T1 "Names it": a Cognito call whose parameters hold the login's email (any case) or, after the move, the person's
  generated Naleko username, or that the pool resolved to that person. A call with no pool id counts as a Naleko-pool call.
- T2 A read is any Get, List or Describe call. Everything else is a write. Before the move, do not try to add the login
  to e2e-robots in the Naleko pool and catch the error: that is a write naming it. Look first (AdminGetUser).
- T3 AC-7 "any sub" is every sub of every user in either pool. The loader's `::add-mask::` line is the one place the
  password may appear.
- T4 "The sub cannot be read": the pools never show it. The run exits 0 and writes exactly two candidate rows fewer.

For the builder: run `ten-06.2.spec.ts` and the older suites that run the seed (`be-16`, `mod-01`, `nh-255`, `rec-04`,
`rec-14`, `ten-06`, `ops-02`, `ops-05`, `ops-06`) before pushing. Keep the new Cognito reads inside try/except (older
fakes answer differently). Print role names and counts only.
