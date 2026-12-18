# NH-373 · ER-09 step C · Change requests on the employee's own screens

Jira NH-373 (red, full lane; step C adds no role, route or permission). Spec: `onboarding-cards/specs/NH-373.md` D-373.26 to D-373.29a,
AC-C1 to AC-C6 (spec check round 2 PASS). Lock `acceptance-lock/nh-373-me` (this file, `nh-373-me.spec.ts`, `support/nh-373-me/*`, one
default answer in `support/fixtures.ts`) and child lock `acceptance-lock/nh-372-page.1` (`nh-372-page.spec.ts` AC-14: the two buttons now
belong on My details). No dev test (D-373.33). Kit: `onboarding-cards/nh-373/me/`.

## What the builder must know

- My details (NH-372's page) reads `GET /v1/me/requests` once and draws a compact `pp-request-card` per waiting request, and per request
  approved or declined in the last 14 days, above the sections. Title "Your {detail} change"; the lines and actions as D-373.26.
  Cancel asks "Cancel this request?" with Cancel request and Keep it, then sends `POST /v1/me/requests/{request_id}/cancel` once.
- Change bank account (Bank account section) goes to `/me/bank`; Request a change (Identity section) to `/me/requests/new`. A link or a
  button. Change bank account is hidden while a bank request waits; both are hidden for LEFT and WITHDRAWN.
- `/me/bank`, `/me/requests/new` and `/me/requests/:id` are children of `me` (employeeGuard). The file uploads when chosen: proof link, then a
  PUT of the file to the address given, with the `headers` the link answer gives and no Authorization header. Send to HR is off until every
  field is filled and the file is up, and sends one create: `{ request_type, value, proof_id, file_name }`, with `value` in step A's shape
  (bank: `bank`, `account_number`, `type`, never a branch; `id_number`; `tax_number`; `first_name` and `last_name`; `date_of_birth` as
  YYYY-MM-DD). After 201 go to `/me`.
- Field problems are shown with `pp-field`'s error (the tests read each box's accessible description); "Upload the proof first." is the
  proof box's error. The other lines are visible text in the page.
- Dates are the day in Johannesburg. "Sent 9 Dec" and "Sent 9 Dec 2026" both pass.
- The request page `/me/requests/:id` uses the list read only (no call of its own).

## Test decisions (rule 6; Iggie may change them)

- T-373C.1 "Decided in the last 14 days" is judged away from the edge only: decided 13 days and 8 hours before is shown, 15 days before is
  not. Days counted in hours or in Johannesburg days both pass.
- T-373C.2 "Approved {date}." on My details is the day of approval in Johannesburg (`decided_at`, or `effective_from`, which step A sets to
  that same day). On the request page, "From {date}" is `effective_from`.
- T-373C.3 "the type's title" on the request page is judged loosely: a heading naming the detail (for example "bank account").
- T-373C.4 The choice on Request a change may be radios or a list box; a waiting type must be disabled and "Waiting for HR" shown once.
- T-373C.5 The date of birth box is filled with "1994-07-15", which an `<input type="date">` and the design system's date picker both take.
- T-373C.6 Standing line 9 is read as: after a send, the new account, ID or tax number, the new last name and the new date are not in the
  page, the browser's storage or the console (D-373.10: the page shows the type, not the value).
- T-373C.7 Standing line 7: HR, an Admin and a signed-out visitor at the three new addresses are sent away with no request call.
- T-373C.8 At 390 wide, the choices of Request a change are held to visible, not under the top bar and not covered, but not to 44 px
  (the design system's radio); every box, file box and button is held to 44 px.

## Not tested (no words or rule in the spec; for Iggie or a later card)

The bank field problems step A answers as codes (`NOT_VALID`, `TOO_LONG`); a `REQUEST_OPEN` for the other four types; a failed or refused
cancel; a failed `GET /v1/me/requests` on My details; the browser titles of the three new pages; client-side checks of the values or the file.
On Request a change, the date of birth is not checked to hold Send off on its own once the file is up (the date picker has no plain way
to empty it); the three text-box types are.
