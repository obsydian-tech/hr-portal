# REC-UI-04.1 acceptance notes (NH-230 step B: record Accepted, the candidate moves to Hired)

Files: `rec-ui-04.1.spec.ts` (AC-1 to AC-13), `support/rec-ui-04.1/accept.ts` (the accept fake and page helpers),
`support/rec-ui-04.1/words.ts` (approved words), `support/rec-ui-04.1/dev-ids.json` (AC-13 seed ids). Spec:
`/mnt/project-files/onboarding-cards/specs/REC-UI-04.md` (step B, rules 1 to 12), checks `NH-230B-spec-check.md` and `-r2.md`.
Tier red. Full lane. One dev test (AC-13).

Locks, one commit: `acceptance-lock/rec-ui-04.1` (this step) and child lock `acceptance-lock/rec-ui-04.5` (rec-ui-04.spec.ts AC-8 "only
Declined and Withdrawn" becomes "Accepted, Declined and Withdrawn; the Accepted parts show only once Accepted is picked; opening the drawer
makes no answer or signed-upload request"). `.3` is not used: a file `rec-ui-04.3.spec.ts` exists (lock rec-05.3).

## How the tests run
- The record fake and REC-UI-04's offers fake together (support/rec-ui-02/offer-tab.ts); neither moves. accept.ts adds its own routes
  for `signed-upload`, the Accepted answer and the upload host, registered after the locked ones so they answer first; Declined and
  Withdrawn answers and every preflight still go to the locked fake. It wraps the fake's `shape` so an Accepted offer carries
  `employee_id` (offers.mjs `shape`), as support/rec-ui-02/hired.ts wraps `recordOf`.
- The offer the tests accept is Kagiso Molefe's Sent offer (Senior accountant, start 1 Dec 2026). Page time 19 Nov 2026.
- Words: approved only. No new sentence.

## Pinned by the test writer (where the spec is silent)
- T-230B.1 "Full screen" at 390 is the step A meaning (D-T-04.10): edge to edge, read after the slide-in settles.
- T-230B.2 "Visible, not under the top bar" is read with the element at the part's centre: it must be the part itself, so a part under
  the bar or under another layer fails. The drawer is a bottom sheet over the top bar's layer.
- T-230B.3 "Upload finished" means the PUT answered 200. Confirm acceptance is judged off by `toBeDisabled` (native or aria-disabled), and a
  forced press while off must send nothing.
- T-230B.4 The PUT goes to exactly the returned address, with the content type sent to signed-upload, the whole file, and no
  Authorization header (S3 refuses a request with two ways of signing; the app's own API header must not go to storage).
- T-230B.5 10 MB is the server's 10 x 1024 x 1024 bytes: a file of exactly that size is not refused; one byte more is.
- T-230B.6 Spec check N-1: a PDF the browser gives no type for ("Signed offer scan.PDF", empty type) is sent as `application/pdf` (the
  type from the file ending).
- T-230B.7 Where a line shows is not pinned (drawer or card), only that it shows once, except the rehire line, which the spec puts
  inside the drawer in a section message.
- T-230B.8 On a 409 the offer is read once more; on 400, 403, 404 and 500 it is not. A 404 shows "This offer could not be found." once.
- T-230B.9 On a 500 the drawer stays open with Accepted, the date and the file kept, no new upload, and a second press saves with the
  same key and date. No answer is ever retried by the page on its own.
- T-230B.10 The rehire stop reads `GET /v1/candidates/{candidate_id}` exactly once and no other candidate; whether the offer is read
  again is not pinned (rule 8 says "nothing else changes").
- T-230B.11 The block's place on the offer page: after the state card (not inside it), before "Offer details".
- T-230B.12 "No company id" in the answer: the request holds no company id outside the `signed_key` the server itself gave (the key
  carries the company by design, offers.mjs 421).
- T-230B.13 AC-13 company B: in the main dev run company B has Recruitment off, so B's offer read answers 403 before the company check;
  in a run where B has Recruitment on it must be 404. The test reads B's modules and expects the matching one, and always: B's employee
  read 404, B's employee list without the person, nothing of the person in B's answer.
- T-230B.14 The seeded names (dev-ids.json) are real-looking: Refilwe Mahlangu, Payroll administrator, Finance; drafted by Naledi Zungu,
  approved by Sipho Ndlovu (spec check r2 N-1). The test asserts no test-marker word; it checks the seeded offer does not read "Waiting
  for approval".

## Not in this lock
- The seed function itself (the builder writes it next to `seed_rec06`, reading `support/rec-ui-04.1/dev-ids.json`; spec AC-13 "Seed").
  No text check pins it (lighter plan item 8): AC-13 on dev is its proof.
- A README row: recent locks add none.
