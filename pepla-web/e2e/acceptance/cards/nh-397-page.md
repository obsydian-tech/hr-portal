# NH-397 step B (MT-11) · Set-up page and card, Users and roles for every company, the owner's Change requests: lock nh-397-page

Spec: `onboarding-cards/specs/NH-397.md` (step B, AC-B1 to AC-B10; decisions D-397.1, D-397.7, D-397.9 to D-397.20; words W-397.1 to
W-397.17, section 7, rule 7a for the lines marked "wording owed"). Step A (server, lock `nh-397`, `nh-397.1`) is in develop (PR 816).
Tests: `nh-397-page.spec.ts` (20 tests, each at 1280 and 390; the AC-B9 test at 390 only; 39 runs). No-backend run only; no dev test (step A's
AC-A13 proves the real server).
Stand-ins: `support/nh-397-page/world.ts` (new: step A's two routes, the set-up read and Users and roles, with the words W). Every other
screen uses the earlier cards' stand-ins unchanged: "my company" and the tokens (NH-395 `PauseFake`, `markTokens`), modules (MOD-02), change
requests (NH-373), People and record (NH-369, NH-370), Today's employees (ONB). No design system change (D-397.12).

## What the builder makes (from the spec, step B)

- `GET /v1/admin/company/set-up` is read by the Set-up page and by Today's card (Administrator who is also HR); five booleans.
- **Set-up page** `/admin/set-up`, "Set-up" first in Settings (no module, always reachable, also while paused). Heading "Set up {company}",
  the HR line only for an HR holder, the `pp-checklist` "Company set-up" (five rows, "Done" lozenge or a button), the Modules card.
- **Today card**: the same list first on HR Today, for a person who is both Administrator and HR, while a row is open; "Hide this list" keeps
  the hiding in the browser for this person (no server write). Not shown when done, paused, hidden, or the read fails (silent).
- **Users and roles** for every company: menu entry and page need no module, not offered while paused. The drawer's field "Extra access"
  holds "HR" (always) and "Approve offers" (only with Recruitment). Each change is one write with one key. LAST_HR shows W-397.13.
- **Owner's screens**: "Change requests" (Records, Administrator without HR) opens `/admin/requests` (list from `GET /v1/people/requests`) and
  `/admin/requests/:person/:request` (the HR request page in the Administrator's frame: crumbs and links under /admin, current value last
  four only, no Show on it, no call to the record's reveal route).

A practice build that passes all of this is in the kit (`step-B-practice-NOT-FOR-MERGE.patch`). It is one way, not the way.

## Choices these tests make where the spec is silent (T-397B.x; the lock check may question them)

- T-397B.1 People (test data): an Administrator (Nomsa Dlamini), an Administrator who is also HR (Thandi Dube, Palesa Nkosi), HR (Jane Smith), a
  recruiter, an employee; company B: an Administrator (Sibusiso Mahlangu) and an Administrator who is also HR (Lindiwe Zulu). Company names
  "Kestrel Freight (Pty) Ltd" and "Umoya Water Co", never "Sunbird Bakery" (NH-411).
- T-397B.2 "Set-up first in Settings" is read from the sidebar's order (first item under the heading "Settings"); "Change requests" is in the
  "Records" group.
- T-397B.3 The checklist is the app's own `pp-checklist` with `li.pp-checklist-row` rows, the count in its own words (D-397.12), the "Done"
  lozenge as the text "Done" in the row, the buttons as links or buttons named "Start" or "Invite" (D-397.17: Invite only for an HR holder).
- T-397B.4 Hiding is judged by behaviour: gone at once, gone after a reload, shown for another person and another company in the same
  browser (a real sign-out between them), no write to any server, and nothing in the browser's storage that names the person.
- T-397B.5 The three "wording owed" lines take the recommended words: "Hide this list", "Give someone else HR access first.", "We could not
  load your set-up list. Try again.", "No one yet". If Iggie changes one, this card moves by a child lock.
- T-397B.6 Users and roles "not offered while paused" is checked in the menu only (nh-395-page AC-B3 checks the same and stays green).
- T-397B.7 The owner's page: one "Show" (the asked-for value); the current value is "•••• last4"; crumbs all start with /admin/; the not-found
  state has a link to /admin/requests and none into /hr.
- T-397B.8 AC-B9 uses the same reach check as nh-395-page (visible, not cut off, not under the top bar, not covered).

## What these tests must catch

AC-B1/B2: Set-up not first, missing without a module, shown to HR or an employee, a set-up read for them; wrong row order or words; a tick
that does not follow the answer; Logo and colour done only when both; Invite shown to a non-HR person; a "Done" row with a button; a wrong
count. AC-B3: a link, phone or email in the Modules card; module On/Off not following the read; the Employee Records message always shown or
never. AC-B4: the card below other blocks, shown to HR without Administrator, when done, paused or after a failed read (or a message
there); hiding shared across people or companies, lost on reload, sent to a server. AC-B5: Users and roles refused without Recruitment;
Approve offers without Recruitment; both keys in one body; LAST_HR shown as the old line; offered while paused. AC-B6/B7/B8: the entry for
an Administrator who is also HR; crumbs or links into /hr; Show on the current value; a call to the record's reveal route; B seeing A's
request or facts. AC-B9: clipped or covered headings and buttons at 390. AC-B10: landing or the older admin pages changed; the new addresses
open for HR, a recruiter or an employee.
Standing lines (LOCK-CHECK-STOPPING-RULE.md 1-14) that apply: each AC red on today's develop for the right reason; green on the practice
build; planted faults each caught (kit `planted-faults.py`); no pin on file text, hashes or full role lists; no wording invented; no AWS or
paid AI call.

## Older locks the builder must keep green (no child lock for these)

- `chat-03` AC-15: no file under `features/admin` uses `localStorage`, `sessionStorage`, `indexedDB` or `document.cookie`. "Hide this list" keeps
  its mark through a service in `core/` (the practice build has `core/admin/set-up-hidden.ts`).
- `mod-02` AC-7: no file under `features/` names `hr_staff`, `employee`, `manager` or a `perm-` tick as a quoted string. Use `ROLE`, `PERM` and
  `rolesOf` from `core/roles.ts`.

## Child locks (one commit with the lock; moved because the practice build turned them red; each judged by nh-397-page)

- `chat-03` AC-1 (admin shell labels: now also "Change requests" and "Set-up"; headings now also "Records").
- `rec-05.4` AC-9 test 1 (same labels), AC-9 test 2 (an Admin of a company without Recruitment, and an Admin while the modules read fails, now
  have the Users and roles entry, so those two cases leave the "no entry" list; HR, a tick holder and a Recruiter stay), AC-11 (the drawer
  holds two boxes: HR and the tick).
- `nh-391-page` AC-B1 (both tests): "Set-up" is first in Settings, "Company" second.
- `nh-392` AC-11: Settings is Set-up, Company, Logo and colour.
