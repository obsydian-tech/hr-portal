# NH-377-help

Card: NH-377 · ER-13 Help pictures for the employee record (HR and My details). Last build card of the employee record epic.
Green: journeys, fixtures and pictures only. No app file, route, role, table, setting, email, AI text or AWS change. Lane: short.

Spec: `/mnt/project-files/onboarding-cards/specs/NH-377.md` (21 Dec 2026), spec check r2 (N-1: J5's form has four fields; N-2: Lerato's
request is reached the same way as Sipho's). Decisions D-377.1 to D-377.11. Questions Q-377.1 to Q-377.4 are not answered, so the sample
data are taken as written here.

Test files (all new): `nh-377-help-hr.spec.ts` (J1 to J3), `nh-377-help-me.spec.ts` (J4, J5), `support/nh-377-help.ts` (the card's data,
the real-server runs, the recorder script, the probes), `support/nh-377-help-suite.ts` (the tests, shared by both spec files) and this
file, plus the two timing lines in `scripts/ci/acceptance-spec-seconds.json`. They reuse, unchanged, `support/journey-harness.ts`,
`support/nh-288-help.ts` (`watcher`, `FORBIDDEN`, `COGNITO`, `apiOf`, the API addresses), `support/nh-290-help.ts` to `nh-311-help.ts`
(their `CARD` and `LOCKED_EXPORTS`, to check the older exports stay), `support/help-02.ts`, `support/int-ui-04.3.ts`, `support/rec-ui/harness.ts`
(`contract`), `support/onb-19/world.ts` (getMyStart), and the fake AWS worlds of `support/nh-369` to `nh-374` (the real Lambdas). This
lock changes no locked file.

## Lock

`acceptance-lock/nh-377-help`, one commit on develop. The builder merges it on its build branch (for example
`help/nh-377-employee-record`).

## What the builder makes

Five journeys in `e2e/journeys/`, each `help.noVideo()` and `page.clock.setFixedTime(HELP_TODAY)` first, the locked Cognito fake, a
Bearer token on every API call, every read answered in the browser from `help-company.ts`, and any other host, route or write failing
the journey (the browser's ask before a write too):

| # | File, test name | Who | Pictures (per width) | Writes it answers |
|---|---|---|---|---|
| J1 | `hr-finds-a-person.e2e.ts`, "HR finds a person" | Pieter | `01-people`, `02-overview`, `03-personal`, `04-job-and-pay`, `05-documents` | none |
| J2 | `hr-changes-a-job.e2e.ts`, "HR changes a job" | Pieter | `01-change-job`, `02-filled-in`, `03-job-history` | `POST /v1/people/{johan}/job-changes` |
| J3 | `hr-decides-a-request.e2e.ts`, "HR decides a change request" | Pieter | `01-bank-request`, `02-approved`, `03-decline`, `04-declined` | the two `POST …/decide` |
| J4 | `see-my-details.e2e.ts`, "See my details" | Sipho | `01-my-details`, `02-edit-contact` | none |
| J5 | `change-my-bank-account.e2e.ts`, "Change my bank account" | Sipho | `01-change-bank-account`, `02-filled-in`, `03-waiting` | proof link, the file `PUT`, `POST /v1/me/requests`, in that order |

`e2e/fixtures/help-company.ts`, add-only after the NH-311 exports: the thirteen exports in `CARD` (`support/nh-377-help.ts`), exactly,
built on the older exports (people from `HELP_PEOPLE` and `HELP_NEW_EMPLOYEES`, Johan's documents `HELP_JOHAN_DETAIL`, Pieter's sign-in
from `HELP_RECRUITER`). No change to `e2e/support/help.ts` is needed.

The steps the tests expect, in order (captions "Click" on desktop, "Tap" on phone; the phone opens the menu first):

- J1: People, Johan Botha, Personal, Job and pay, Documents.
- J2: People, Johan Botha, Job and pay, Change job (picture 01), clear Job title and "Enter Job title", "Choose Reason" (02), Save,
  "Scroll to Job history" (03; at desktop the app's main area scrolls, so `{ inner: true }`). "Takes effect" stays on today. Picture 02 must hold
  "Takes effect" and "Reason" with their values: on the phone, scroll the drawer to its end before it (T-377.18).
- J3: People, Sipho Mokoena, Open in "Waiting for you" (01), Approve (02), People, Lerato Nkosi, Open, "Enter Reason, if you decline"
  (03), Decline (04).
- J4: My details (01), Edit contact (02). Nothing saved.
- J5: My details, "Scroll to Bank account", Change bank account, "Scroll to Change your bank account" (01), "Enter Bank", "Enter Account
  number", "Choose Account type", the file button "Take a photo or choose a file" (02), "Scroll to Change your bank account", Send to HR,
  "Scroll to Sipho Mokoena" (03).

## How the tests run

As `nh-311-help`: each journey runs as its own process (`support/journey-harness.ts`), in the desktop-1280 project only, and the tests
check the journey's desktop and phone runs themselves. Per journey: one normal run, two help runs watched by the recorder, one escape run
(another host, not signed in), four signed-in probes, one run that asks its own reads without the sign-in, and one that sends a signed-in
PUT and DELETE. No-backend run only. Needs ImageMagick (`compare`) and python3. The real Lambdas
run in fresh Node processes on the fake AWS of nh-369 to nh-374 and onb-19: nothing reaches AWS, Jira, GitHub or an AI service.

## What these tests take where the spec is silent (T-377.x)

- **T-377.1** Two spec files share one test file, `support/nh-377-help-suite.ts`: each file has the nine tests (AC-1 to AC-9) over its own
  journeys. AC-5's data checks and AC-8's story checks run in both (seconds, no journey).
- **T-377.2** Made-up sample data (Q-377.1, D-377.7): the job title "Senior delivery driver"; the bank "Standard Bank", account number
  "137 246", type Savings, file "sipho-bank-letter.pdf"; Sipho's old account FNB ending 7731; Johan's account ending 7001; Lerato's
  asked-for last name "Khoza" with "marriage-certificate.pdf"; the decline reason "The name on the certificate cannot be read. Please send
  a clearer copy."; Sipho's made-up password "Warm-Rye-Crumb-8". Nothing is real. Iggie can change any of them.
- **T-377.3** Ids: Sipho's request `req_019cad3d-4640-7377-8a00-5c1b0e3f9a01`, Lerato's `req_019ca9c5-3680-7377-8a00-5c1b0e3f9a02`, the
  proof `prf_sunbirdsiphobankletteraaaa`: the server's own forms, made up.
- **T-377.4** Times: Lerato sent her request on 1 Mar 2026 at 16:20; Sipho sends his at 08:30 on 2 Mar; Pieter decides at 09:00
  (`HELP_TODAY`). The pictures of J5 show the 2 Mar request; J3 decides that same request.
- **T-377.5** Every answer is the real Lambda's on the story's store (`serverAnswers`), run in story order, with only the server's
  made-up request and proof ids put back to T-377.3. The proof link points at the help company's upload host (`HELP_UPLOAD_HOST`), with
  the server's path shape and expiry. AC-5 runs the Lambdas again and compares.
- **T-377.6** Sipho's `GET /v1/me` (the employee frame's own read, which the spec does not list) is getMyStart's answer for his VERIFIED
  onboarding row (run on onb-19's world): no consent to the current notice, which is newer than his start. The journey adds the notice as
  `new-employee-gets-ready` does.
- **T-377.7** Sipho's `GET /v1/me/documents` is HELP-05's start state (`helpThandiDocuments('start')`, no file): "No documents yet".
  Not run through getMyDocuments (named under "Not checked").
- **T-377.8** J4 does not press "Change bank account"; J5 starts on My details and presses it. AC-7's "link on the screen when pressed"
  is checked on J5's press at 390 wide; J4's picture 01 must carry the link on the page.
- **T-377.9** HR's frame reads `GET /v1/people/requests`; the HR journeys answer it with the server's waiting list (`HELP_WAITING_REQUESTS`),
  without the requests J3 has decided.
- **T-377.10** "In the picture" means wholly inside the window and not covered (the top bar, a drawer, anything). Where a phone picture
  cannot hold a whole card (J1 Overview's "Recent changes", Personal's "Bank account", Job and pay's "Pay" and "Job history"; J4's other
  cards), the tests ask for the first card in the picture and the others on the page.
- **T-377.11** Words never in a picture: "2 March 2026", "Something went wrong", "could not be loaded", "could not be saved", "Try again",
  "Loading"; "Waiting" other than "Waiting for HR" or "Waiting for you"; a heading "My details"; and the full made-up numbers (both bank
  accounts, the typed account number, Johan's ID number). The typed account number shows only inside J5's own field (R5).
- **T-377.12** `api/openapi.yaml` marks the bank check's `status.status` nullable but lists no null in its enum, so the contract checker
  refuses the null the real server sends. AC-5 leaves out that one message (Q-377.5 below); every other answer must match the contract.
- **T-377.13** Probes (AC-4), per journey: another host (not signed in), and signed in: another person's record (Ayesha Patel's, which no
  journey reads), a reveal, an AI route or Ask Batsi, and one write the journey does not name (J1 a record edit, J2 a job change for
  someone else, J3 the letter's proof link, J4 a save of My details, J5 a cancel of the request). Then two runs whose probes' own answers
  are read (`answeredProbe`): every read of the journey sent without the sign-in (J1's documents on the document API too), and a signed-in
  PUT and DELETE to an address the journey reads. Each must be sent, none may be answered (no 2xx or 3xx), and the journey must fail. They go once
  the page has sent its first signed-in request, so the journey's own answers are in place.

- **T-377.14** "Nothing under the top bar": at 390 wide (R6) no heading, button, tab or field in any picture may be half behind the
  fixed top bar or half scrolled off the top. At desktop the named items of each picture are checked one by one (as nh-311-help does),
  because the Job and pay tab is only a little taller than 1440x900: with Job history in the picture, "Change job" sits half behind the
  top bar whatever the scroll (Q-377.6).
- **T-377.15** Nobody in the made-up company has a mobile number on record (`phone` is null everywhere, so J4's Mobile field
  is empty). The locked HELP-02 AC-4 and HELP-03 AC-5 say `help-company.ts` holds no phone number, and these tests keep that true.
- **T-377.16** No string the fixture exports holds a run of 7 or more digits but Johan's ID number (locked HELP-03 AC-5 and HELP-04
  AC-11). So the typed account number is the 6-digit "137 246" (the server takes 6 to 16 digits), and the two request ids end in
  letters and digits mixed, not in a run of zeros.
- **T-377.17** CI's picker (`scripts/ci/pick-acceptance-specs.py`) reads only the text of the `*.spec.ts` files. So each spec file itself hands
  `helpRun`, `runJourney` and the picture tool `compare` to `cardSuite`. AC-2 asks the picker's own patterns that both files run one test at a
  time, count as journeys and get ImageMagick.
- **T-377.18** J2's picture 02 holds "Takes effect" (2 Mar 2026) and "Reason" (Promotion) at both widths, and the new job title at desktop. The
  phone's drawer cannot hold all three, so there the title's value is checked on the page, and a field wholly behind the drawer's own header
  does not count as cut. The app opens Reason on "Promotion", so the picture cannot tell whether it was chosen: AC-3 also checks that "Enter
  Job title" and "Choose Reason" came before the picture.
- **T-377.19** AC-4 also compares with the card's data: Johan's documents (`HELP_JOHAN_DETAIL`, J1), Sipho's `GET /v1/me/documents` and `GET /v1/me`
  (with the current notice, T-377.6), and `GET /v1/people/requests` (J1 to J3; J3's may drop the requests it has decided, in order).
- **T-377.20** Empty means empty: J5's picture 01 has Account type on "Choose", no file name and Send to HR waiting; J3's picture 01 has an
  empty reason box.
- **T-377.21** (child lock `nh-377-help.1`, 22 Dec 2026) From NH-435 on, `POST /v1/me/requests/proof-link` answers two headers: `Content-Type`
  and `x-amz-tagging: proof=unused` (NH-435 D-435.2). J5's proof link answer carries both, and AC-5 still compares the server's answer
  with it exactly, so `HELP_BANK_SEND` in `fixtures/help-company.ts` carries both too. These tests do not judge the headers the upload sends.
- **T-377.22** (child lock `nh-377-help.3`, 27 Dec 2026) Once a journey's pictures are committed, `helpRun` moves them out and copies them back.
  The copies had new change times, so AC-2 read them as written (PR 334, shard 4). `support/journey-harness.ts` now puts the change times
  back too, and `mediaSnapshot` compares size, change time and content. No test changed. A picture written again with the same content still
  counts as written. The same check in `int-ui-04.3` and `nh-288/290/295/299/301/302/311-help` uses the same two functions.

## Questions

- **Q-377.5 (coordinator):** `api/openapi.yaml`'s bank check `status.status` needs `null` in its enum (or `oneOf`), to match what
  `personRequestsRead` sends. A contract fix, not this card's.

- **Q-377.6 (coordinator, app layout):** at 1440x900, J2's picture 03 shows "Change job" half behind the top bar (the page is scrolled to
  the bottom so both Job history lines show). Cosmetic; an app card if Iggie minds.

## Not checked

- Sipho's `me/documents` answer was not run through getMyDocuments (T-377.7).
- The pictures are judged by the recorder's facts (what is where on the page), not by eye; the preview pictures in the kit were looked at
  by eye once.
