# NH-393 (MT-07) step B · The Logo card and the logo in the frames: lock nh-393-page

Spec: `onboarding-cards/specs/NH-393.md` step B (spec check round 2 passed; AC-B1 to AC-B12, decisions D-393.x, words W-393.1 to W-393.9).
Tests: `nh-393-page.spec.ts`, all at 1280 and 390, against one stand-in (`support/nh-393-page/logo-fake.ts`) that sits in front of NH-392's
(`support/nh-392/colour-fake.ts`, which keeps answering the Company page's details). No dev test here (step A's AC-A13 proves the real chain).
Written on top of `acceptance-lock/nh-392` (426b7240). Step A (`nh-393`, the server) is a separate lock.

## What the builder makes (from the spec)

- `CompanyName.logo` (`null` or `{ header, large }`), set by `CompanyService` from the one "my company" read and cleared wherever the name is
  cleared; no second read. The four frames pass `[logo]="logo()?.header"` to `pp-side-navigation` and `pp-top-navigation`, only for an address
  that is `https:` with a path `/logos/<id>/<32 lower-case hex>/header.png` (or `large.png`); anything else shows the name as text.
- The Logo card, first on `/admin/logo-and-colour`, above Colour. States: no logo, "Check your logo" (the picked file four times: header and large
  size, light and dark surface, from a local address that is let go afterwards), saved (large logo, Replace logo, Remove logo, the note).
- Save: link POST `{ contentType, fileSize }`, PUT to the link's `url` with the link's `headers` and no sign-in token, save POST `{ uploadId }`.
  On 200 the header changes at once (`CompanyName.logo`, only when the same sign-in is still current) with no GET of "my company".
- The Company page's Changes list reads a `logo` line as "added the logo", "replaced the logo", "removed the logo".

## Choices these tests make where the spec is silent (T-393.x; the lock check may question them)

- T-393.1 The Logo card is found as the first `pp-card` of the page (spec: "above NH-392's Colour card"), whatever its heading says; the Colour card by its heading.
- T-393.2 The four preview pictures: two inside an element with `data-theme="dark"` (not the logo box, which is `data-theme="light"`), two not; two boxes 36 high, two 48 high.
- T-393.3 Replace logo and Choose another file open the file picker (a `filechooser` event); how the input is made is the builder's.
- T-393.4 "busy" is a disabled button, `aria-busy`, `aria-disabled` or a class naming busy or loading.
- T-393.5 A file whose declared kind is not PNG or JPG is refused by the page with W-393.6b (SVG with W-393.6, by declared kind or `.svg` name).
- T-393.6 The spec's example "3,355,444 bytes shows 3.2 MB" does not agree with "rounded up": 3,355,444 / 1,048,576 is 3.2000008, which rounds up to 3.3. The test uses 3,355,443 bytes (3.19999924, rounds up to 3.2) and 1,048,577 (1.1).
- T-393.7 After a 409 the card shows the latest logo; whether the Administrator's own header follows is not pinned.
- T-393.8 AC-B9 is green today (NH-392's `adminGuard` already keeps everyone else off the page); the spec's "expected red" list is wrong for it. It stays as a guard.
- T-393.9 The late-answer tests (AC-B2): A's "my company" read held back, A signs out, B signs in, then A's answer arrives; and A's save answer held back, A signs out, B signs in, then it arrives. Neither paints B's frame or shows "Logo saved".
