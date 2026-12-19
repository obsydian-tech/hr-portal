# NH-395 step B (MT-09) · The screens of a paused company: lock nh-395-page

Spec: `onboarding-cards/specs/NH-395.md` (step B, AC-B1 to AC-B9; decisions D-395.1, D-395.3, D-395.6, D-395.10; words W-395.1 to
W-395.4, section 7, rule 7a). Step A (server, lock `nh-395`, child locks `nh-395.2`, `nh-395.3`) is in develop (PRs 810, 811).
Tests: `nh-395-page.spec.ts` (AC-B1 to AC-B9, 15 tests, each at 1280 and 390; the two AC-B8 tests at 390 only). No-backend run only;
no dev test (step A's AC-A13 proves the real server).
Stand-ins: `support/nh-395-page/world.ts` (new: "my company" paused or not, the paused mark in the Cognito stand-in's tokens, a refresh
counter, a traffic log of every `.invalid` call, and the `off` and `inReach` checks). Every other page uses the earlier cards' stand-ins
unchanged (People NH-369, record NH-370/NH-371, requests NH-373, My details NH-372, start ONB-05/06, Company NH-391, Logo and colour
NH-392, Ask Batsi switch CHAT-03, chats CHAT-14, set password ONB-17, guest feedback REC-UI-03).

## What the builder makes (from the spec, step B)

- `CompanyService.paused` (already read from `GET /v1/company` by step A's contract `{ name, paused }`) drives everything below.
- Staff notice: a `pp-banner` with exactly W-395.1 at the top of the HR, Administrator and manager frames, and of the employee frame
  for a person who holds any group besides `employee`. Never the employee words. Nothing when not paused.
- Employee notice: a warning `pp-inline-message` in `main` with exactly W-395.2 on `/start` and `/me`. No staff banner for them.
- Write controls off while paused (disabled, or not shown where the page already hides an unusable action): Today "Add new employee";
  People "Add a person"; record page every Edit and "Change job" (Job and pay tab); change request Approve and Decline; start page
  "Accept and continue" and the file chooser on a document page; My details every Edit (and "Ask for a change" if it exists then);
  Company page Edit; Logo and colour save and "Use the standard colour"; the Ask Batsi switch and its "Save changes".
  Export (People) and Show (record and My details) stay on and work.
- Token catches up (AC-B4): when "my company" and the token's `company_paused` mark disagree, refresh the sign-in once on that page
  load (Cognito `REFRESH_TOKEN_AUTH`) and use the new token. At most once per page load, also when the new token still disagrees.
- A write that answers 403 `{"error":"Company paused"}` shows W-395.1 as that page's message (record card, Company page, Ask Batsi
  switch), not the "could not be saved" line. Any other 403 keeps the old message.
- Outsider pages: set password with look-up `{status:"unavailable"}` or redeem 410 `{status:"unavailable"}`, and guest feedback with
  410 `{"error":"Not available"}` on read or send: heading W-395.3, line W-395.4, no form. "Expired" answers keep their old page.
- Ask Batsi: the top-bar button is not shown while paused; no chat is deleted; after the lift (next page load) it is back and the past
  chats are listed again.

A practice build that passes all of this is in the kit (`nh-395-page-throwaway`, NOT FOR MERGE). It is one way, not the way.

## Choices these tests make where the spec is silent (T-395B.x; the lock check may question them)

- T-395B.1 People: HR (Jane Smith), a recruiter (HR plus `perm-recruitment`), an Administrator who is also HR, an Administrator, an
  employee, and an HR person of company B (not paused). Company names are test data ("Kestrel Freight (Pty) Ltd", "Umoya Water Co"),
  never "Sunbird Bakery" (NH-411).
- T-395B.2 Manager frame: a manager-only person signs in only when the Recruitment module is on (`auth.service.ts`, NH-301), and a
  paused company has no modules (step A), so no manager-only page can open while paused. The manager frame is not visited.
- T-395B.3 Users and roles, Departments, offer approvers: closed by the empty module list while paused (Users and roles is checked as
  not offered); Departments has no screen yet. Not otherwise tested.
- T-395B.4 Today's "Add new employee" counts as a write button (it opens the add form).
- T-395B.5 "Off" means: if the control is on the page and visible it is disabled (`disabled`, `aria-disabled`, or a disabled
  fieldset), and a forced click sends no write, does not navigate and opens no dialog. A control not drawn at all also passes.
- T-395B.6 "Once per page load" is counted from a baseline taken after sign-in: one reload adds exactly one refresh, waiting 4 s or
  moving inside the app adds none, another reload adds at most one more.
- T-395B.7 Reads that are not writes: GET, HEAD, `/reveal` and a request's `/proof-link` (both are look actions).
- T-395B.8 AC-B8 "not under the top bar" means the element's top is not above the bottom of `pp-top-navigation` when there is one,
  and nothing else covers its middle; outsider pages have no top bar.

## Words (all from the spec's section 7; tested exactly as written)

W-395.1 "Your company is paused. You can look at and export your records. To change anything, contact us."
W-395.2 "Changes are switched off for now."
W-395.3 "This page is not available"
W-395.4 "Ask the person who sent you the link."
Q-395.1 (which phone or email is behind "contact us") is open; built as plain words with no link.

## What these tests must catch

- AC-B1: a banner missing in any frame (HR, Admin, Admin who is also HR, recruiter); a banner shown to an active company or to company
  B; the employee words shown to staff; words not exact; the banner not at the top of the frame.
- AC-B2: the employee notice missing on `/start` or `/me`; the staff banner shown to an employee-only person; a notice when not paused.
- AC-B3: any listed write control left on; a control that looks off (`aria-disabled`) but still navigates or sends a write; Export or
  Show switched off or not working.
- AC-B4: no refresh; refresh only one way (paused but not lift); a refresh loop; more than one refresh per page load.
- AC-B5: a generic "could not be saved" instead of W-395.1; every 403 shown as W-395.1.
- AC-B6: the form still shown; "expired" shown for unavailable; unavailable shown for expired; the send answer not handled.
- AC-B7: anything changed for an active company (every control still present and on).
- AC-B8: a heading, notice or look button cut off, under the top bar or covered at 390.
- AC-B9: Ask Batsi shown while paused; a chat deleted; the button or past chats not back after the lift.
- Standing lines (LOCK-CHECK-STOPPING-RULE.md 1-14) that apply: each AC red on today's develop for the right reason (AC-B7 green by
  design); green twice on the practice build; planted faults each caught (kit `planted-faults.py`); no pin on file text, hashes or full
  role lists; no wording invented; no AWS or paid AI call; no child lock needed (no older lock moved).

## Child locks

None. The practice build ran the older screen suites it touches (see the tests-for-review file); no older lock line moved.
