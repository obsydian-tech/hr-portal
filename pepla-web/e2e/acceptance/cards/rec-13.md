# REC-13 step A · Change a role (NH-258): test notes

Spec: `/mnt/project-files/onboarding-cards/specs/REC-13.md` (rules 1 to 9, AC-1 to AC-8). Tests: `rec-13.spec.ts`, `support/rec-13/`.
Locks: `acceptance-lock/rec-13` (this file, the spec file, `support/rec-13/`), with child locks `acceptance-lock/rec-14.2.1`
(`rec-14.2.spec.ts` AC-5: four routes below `/v1/roles/`) and `acceptance-lock/ten-04.11` (`support/ten-04/rows.ts` `KINDS` and the `role`
kind, `support/ten-04/dev-ids.json` `role`, `ten-04.spec.ts` both id maps and a check that the dev walk has an id of every kind).

## Pinned by the test writer where the spec is silent

- **D-T-13.1** A body key outside the six is 400 `INVALID_FIELD` naming that key, also when the body holds no allowed key
  (`{ "status": "CLOSED" }` names `status`). Only a body that is not a JSON object, or an object with no key at all, is `INVALID_BODY`.
- **D-T-13.2** Each given field's refusal is exactly what `POST /v1/roles` answers for the same value in an otherwise good body, `null`
  and wrong types included (one check, rule 2). A field sent as `null` is checked and refused, never skipped. Criteria are stored exactly as
  `POST /v1/roles` stores the same list.
- **D-T-13.3** When two given fields are bad, which one the answer names is not pinned.
- **D-T-13.4** Rule 4's order, as tested: a blank title on a made-up id, a closed role or a role with candidates is 400; any change of a
  closed role is `ROLE_CLOSED` (a level change too, even with candidates); a level that is not on the list is 400 also when the role has
  candidates; a list level with candidates is `LEVEL_LOCKED`.
- **D-T-13.5** Another company's Recruiter sending the stored off-list level of company A's legacy role gets exactly what a made-up id
  gets (the role is read with the caller's own company key, so A's stored level never decides B's answer).
- **D-T-13.6** A candidate row of another company that carries the role's id is not the role's candidate: it does not lock the level.
- **D-T-13.7** `updated_at` is the time of the change (ISO), `updated_by` the caller's person id; these are the only fields a change may
  add. The same change sent twice answers 200 both times and leaves the same role (only `updated_at` moves).
- **D-T-13.8** A close that lands between the route's read and its write: 409 `ROLE_CLOSED`, and the row stays exactly as the close left
  it (no `updated_at`, the old title and panel size). No `PutItem` on the roles table.
- **D-T-13.9** The walk role is `role-ten04-a-0001` (`support/ten-04/dev-ids.json`). `seed-dev.py` writes it in company A (the literal
  id or `TEN04["role"]`), and nothing else changes or closes it. The walk's other-company caller is hr-c on dev (`app-e2e-dev.yml` maps
  `E2E_HR_B` to hr-c for the walk step) and the walk's own B in the no-backend run, which walks only `rows.ts` rows.
- **D-T-13.10** "The manageRoles policy is unchanged" is its policy lines as on develop `023485a`, pinned in
  `support/rec-13/manage-roles-policy.json` (support/rec-04/iam.ts `policyLines`). A later card that changes that policy moves this file.
- **D-T-13.11** The contract: `PATCH /v1/roles/{id}` has the close route's `x-tenant` and `x-roles` (`token`, `[perm-recruitment]`),
  `CognitoJWT`, a body schema of exactly the six properties, none required, `additionalProperties: false`, `minProperties: 1`; 200 is
  `Role`; 400, 403, 404, 409 and 500 each have a JSON schema (which one is not pinned). Real 200, 400, 403, 404 and 409 answers fit it.
- **D-T-13.12** AC-8's clean-up in `reset-dev-rec04.py` is read as code in the no-backend run (docstrings and comments left out): a
  function other than `main` holds the quoted title `REC-13 dev check`, `main()` calls it, it deletes from the roles table and, after
  `role_id`, from the state table; the file still does not name INT-03. The deletes themselves are proven only on dev (roles do not pile up).
- **D-T-13.13** AC-8 picks the role's level as `seed-dev.py` `seed_rec_ui_02_9` does, from company A's active `REJECTION_RULES` read with
  `GET /v1/config?configType=REJECTION_RULES&active=true` as the HR login; the level change it expects refused is another of A's levels.
  The dev candidate's address is `pepla-e2e-rec13-<run>@blackhole.postmarkapp.com`; the Not hired reason is `WITHDREW`.
- **D-T-13.14** A title is not pinned to be stored trimmed (open trims; the tests send titles with no outer spaces).
- **D-T-13.15** (lock check round 1) Company A's own Recruitment settings differ from the built-in defaults: levels MID, SENIOR, LEAD (no
  JUNIOR), its own default criteria (`safety`, `routePlanning`, `teamwork`), a LEAD panel size and Not hired rules. A change to LEAD is
  taken, JUNIOR is refused exactly as `POST /v1/roles` refuses it, a default key takes A's label, and `technical` (a built-in key A does
  not have) is a new criterion labelled as sent, as open stores it.
- **D-T-13.16** (lock check round 1) A failed save (not the condition) or a failed read before the save answers 500
  `{ "error": "Something went wrong" }`, never `ROLE_CLOSED`, 404, `LEVEL_LOCKED` or error text; nothing is written; the log names the
  error and holds neither the error's message nor the sent title. The reads failed are every DynamoDB read from the role's own read up to
  the save, in the build's order, plus the level lock read on a role with a candidate. The module read (MOD-01) and reads after the save
  are not pinned.
