# HELP-05

Card: HELP-05 Help pictures: the new employee gets ready (NH-178)

Test files: `help-05.spec.ts`, `support/help-05.ts`

Spec: [NH-178](https://obsydian.atlassian.net/browse/NH-178)

Locks: acceptance-lock/help-05

The tests run the journey `e2e/journeys/new-employee-gets-ready.e2e.ts` (test "A new
employee gets ready") through `support/journey-harness.ts`, like HELP-01 to HELP-04,
once (in `desktop-1280`), and check its desktop and phone runs. No-backend run only.
They need ffmpeg, ffprobe, ImageMagick `compare` and python3. Nothing in
`support/journey-harness.ts` changes.

`support/help-05.ts` adds a `watcher` to the recorder. Besides the scroll position it
records:

- `shot`: the scroll position when `help.shot` takes the caption down, and `facts` at
  that moment: the address, the h1, where every heading sits (top, bottom, covered or
  not) and where the top bar ends, any run of 9 or more digits or phone number in the
  page text, the word Hidden, and the password field's type and length;
- `click` for a click on a label, a checkbox or a file field (the recorder sees only
  buttons and links), so "Tap I have read and agree to the declaration above" and
  "Tap Take a photo or choose a file" are checked like any other caption;
- `typed`: the made-up password typed, once, so AC-5 can check it never shows on a page
  and is written in `help-company.ts`;
- `text`: every email and phone number, run of 9 or more digits, "Hidden" and the
  password whenever the page text shows one;
- `call`: every request the page makes (fetch and XHR): Bearer token or not, any
  Authorization header at all, body, and for an upload its size and type;
- `answer`: every answer of the employees API.

The reference (`getsReadyReference`) drives the app's own pages with the locked Cognito
fake and the employees API answered from the card's tables in `support/help-05.ts`
(`CARD`), not from the builder's fixture exports, at the help clock (2 Mar 2026 09:00).
The chip and date line come from the app's `deadlineOf` and the locked ONB-10 words; the
My onboarding words from the locked ONB-19 words; the notice from the locked ONB-05
`notice.ts`. On the phone a picture with its heading in the top third (AC-8) cannot hold
the whole step, so the consent record (03), the tick and button (02) and the four steps
(07) are judged on the desktop picture.

AC-4 allows the app shell's `GET /v1/company/modules` (MOD-02) besides the card's
routes. The invite calls and the three uploads must carry no Authorization header;
everything else a Bearer token. Probes: another host, Postmark, a real S3 address, a
`/v1/employees` route, a Batsi summary, Ask Batsi, an AI route, and a PUT to the upload
address that carries a token: each must fail the journey on both widths. A browser asks
before it sends an Authorization header across sites (a preflight), so the journey's
upload fake must refuse that ask too.

AC-7 renames each captioned control and heading (and, on the phone, the "Open menu"
button's name); the journey must fail. A "Scroll to" caption need not move the page: on
the desktop the checklist already fits.

`help-company.ts`: every export on develop 379cfc1 is held by a SHA-256 of its JSON
(AC-5). The typed password, the link token and the three file names must be written in
it; the journey writes none of them, no name, email, date, company, upload address,
notice word or run of digits. The file names are `thandi-...pdf` with no digit run, and
05 shows `thandi-id.pdf`.

`sign-in`, `who-is-starting`, `hr-checks-a-document`, `hr-adds-an-employee` and
`guest-before-interview` journeys are held by their hashes (AC-11).

The bank letter's upload page lists only its newest file (`stored()` keeps the first file
for every type but qualifications), so the last frame shows the new letter "With HR" and
not the one sent back below it. AC-6 judges the new letter's row only.

Child lock help-05.1 (6 Dec 2026): AC-10 refused any change to `site.routes.ts`, so the
public site cards that add a page (SITE-12, SITE-13) could not pass. It now judges that
file line by line (`support/help-05.1/routes.ts`): a PR may add a page line,
`{ path: '<name>', loadComponent: ..., canActivate: [siteStyles], title: '...' },`
(the whole line; not `''` or `'**'`), and nothing
else; a removed or changed line fails. The `features/public` and help pictures rules are
unchanged.

## help-05.5 (child lock, 2 Jan 2027)

The reference pictures use the same plain font files as the help journeys. Before this, AC-3 failed about one run
in ten with no app change: the reference picture drew some small bold words one pixel apart.

- `support/help-05.5/static-fonts.ts` (new) and two lines in `support/help-05.ts`. No assertion or limit changes.
- Locks: `acceptance-lock/help-05.5`.
