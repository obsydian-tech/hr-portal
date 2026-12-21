# NH-391 step B (MT-05) · The Company page: lock nh-391-page

Spec: `onboarding-cards/specs/NH-391.md` (step B, AC-B1 to AC-B10, decisions D-391.3, .10, .12, .13, words W-391.1 to W-391.10).
Tests: `nh-391-page.spec.ts` (AC-B1 to AC-B11, each at 1280 and 390, no-backend run only; no dev test, spec item 9).
Stand-in: `support/nh-391-page/details-fake.ts` (GET and PATCH `/v1/admin/company/details` to step A's contract; the save is judged
by step A's own `checkBody` in `lambda/shared/company-details.mjs`, so a 400 carries the server's words). The frame's name comes
from NH-388's stand-in (`support/nh-388/company-fake.ts`, which counts the `GET /v1/company` reads).

## What the builder makes (from the spec, step B)

- Route `/admin/company` under the admin frame (`adminGuard`), title `'Company · Naleko People'` in the source.
- Nav entry `{ id: 'admin-company', group: 'Settings', label: 'Company', icon: 'building-2', route: '/admin/company', roles: [ROLE.admin] }`,
  **first** in Settings, no module. It shows in the Admin frame and in the HR frame of an Administrator who is also HR.
- A details service: one GET when the page opens; PATCH on save with `version` and the five fields; clears on sign-out; drops an answer
  that comes back for an older sign-in (AC-B7, AC-B11).
- The page: `pp-page-header` "Company"; `pp-section-card` "Company details" with its note (Edit, Save, Cancel and its two messages);
  `pp-card` "Changes" with its note and `ul[ppAuditLog]` / `li[ppAuditEvent]` (where "Company"); side by side at 1280 (`pp-columns`),
  Changes below at 390; skeleton while loading; W-391.9 with Try again on a failed read.
- "Company details saved" as a flag (`pp-flag-group`; the admin frame has none today, so the builder adds one).
- After a 200 that renames, set `CompanyName.name` from the answer (D-391.10): header, phone home link and tab change at once, **no second
  `GET /v1/company`**.

## Late save answer guard (NH-392 spec, note (d) / F-12; AC-B11)

Apply a save answer only for a 200 and only if the same sign-in (`auth.user()` set and its `sub` equal to the one noted when the save was
sent) is still current; otherwise drop it (no flag, no held name changed, nothing drawn). The same for a read (AC-B7, second test).

## Choices these tests make where the spec is silent (T-391B.x; the lock check may question them)

- T-391B.1 Field names are judged by their accessible name ("Company name" ...), so a required mark that the field hides from screen
  readers (`pp-field [required]`'s `*`) is allowed, and not needed.
- T-391B.2 A 400 `problems` answer: each message under its own field, the typing kept, `aria-invalid` on the field. Whether the card
  also shows its "could not be saved" line then is left free (My details shows it).
- T-391B.3 The five values are sent "as typed": a field left empty may go as `''` or `null` (both mean "clear" to step A).
- T-391B.4 Lines of one save share a time; their order between them is free. Saves are newest first.
- T-391B.5 The time on a Changes line is the audit row's own format in SAST ("10 Dec 2026, 10:15").
- T-391B.6 "Not added yet" for each empty value in the view (W-391.7); the design system's own "Not set" is not used.
- T-391B.7 AC-B8 checks the page source uses `pp-page-header`, `pp-section-card`, `ppAuditLog`, `ppAuditEvent`, and that
  `verify:design` passes. It does not forbid a page's own styles.
- T-391B.8 AC-B10 only checks Users and roles and Ask Batsi still open and make no details call; their own suites (chat-03, rec-05.4)
  judge the rest, with the child lines below.

## Words (all from the spec's Words table; to confirm ones under rule 7a are tested as written)

"Company", "Company · {company}", "Company details", "Your people see this name in the header and in every email.", "Changes",
"Every change, who made it and when. Only Administrators see this.", "Company details saved", "Not added yet", "No changes yet",
"Company details could not be loaded.", "Try again", the five labels, the countries, the four size bands, "Choose a range.",
the W-391.5 sentences ("changed the {field} from \"{old}\" to \"{new}\"", "set the {field} to \"{new}\"", "removed the {field}",
"created {company} after the onboarding call"), actors "Naleko" and "An Administrator". Server words come from step A's file.

## Child locks in this commit

- `chat-03.spec.ts` (AC-1 admin shell list) and `rec-05.4.spec.ts` (AC-9 Admin shell list): the exact Admin menu now holds "Company".
  (See the tests-for-review file for the exact lines and any others found.)
