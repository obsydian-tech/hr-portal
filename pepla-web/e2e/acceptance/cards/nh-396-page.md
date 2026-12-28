# NH-396 step C: the self sign-up screens

Card: NH-396 (MT-10), step C. Test file: `nh-396-page.spec.ts`; stand-ins: `support/nh-396-page/world.ts`. Spec: `onboarding-cards/specs/NH-396.md`, step C, AC-C1 to AC-C9. Words: spec section 7, approved 28 Dec 2026.
Locks: `acceptance-lock/nh-396-page` (this file, the spec, the older site tests and the design system pins below). One name covers the commit.

No dev test: step A's AC-A17 proves the real routes, and a company made on dev could not be removed (D-396.22).

## What the builder must know (the tests rely on these)
- T-396C.1 `src/environments/environment.ts` has `selfSignUp: false`. `scripts/ci/dev-frontend-env.sh` writes `selfSignUp: true` for `pepla-web`, and writes every other key the committed file has. The tests open the door by serving the app's scripts with `selfSignUp: true`, so read it as `environment.selfSignUp`, and do not copy it into a constant with another spelling.
- T-396C.2 `environment.ts` has `turnstileSiteKey: ''`. Empty: no widget is drawn and `check` is `test-pass` (production's server refuses that, so it stays shut). Set: the page loads Cloudflare's `https://challenges.cloudflare.com/turnstile/v0/api.js` on `/get-started` only, into the group named "Person check". The tests give it a made-up key and a stand-in widget, and one test leaves the key empty, as on pepla-dev. Whatever the page hands the widget goes to Cloudflare: never the name, company or email.
- T-396C.3 Each answer of the widget works once. Every `start` carries a new one, "Send a new code" and a press after any refusal included. Where the widget sits on the code screen is free (not drawn in the kit; recommended: when "Send a new code" is pressed, with no words).
- T-396C.4 `/get-started` is not prerendered. With the door shut it falls through to the not-found page (for example `canMatch`).
- T-396C.5 `signUpConfirm` answers `409 { error: 'ADDRESS_IN_USE' }` when `selfSignUpCompany` refuses with that code. Today it is a plain 500, so W-396.21 could never show. It needs a right code, so it tells nobody but the mailbox's owner. Add the 409 to `api/openapi.yaml` and run `npm run api:types`.
- T-396C.6 `AuthService.signInNewEmployee` refuses anyone outside the `employee` group. The new Administrator is in exactly `admin` and `hr_staff`, so on develop they read "Your password is set, but signing in did not work." (spec fact 4 and F-6 missed this). Let that person in (admin and hr_staff together); everyone else stays as today, and a test holds that for no role, hr_staff alone and admin alone.
- T-396C.7 "terms" and "privacy notice" have no pages yet (Q-396.6): links with `role="link"` and `aria-disabled="true"` and no address (D-221), which must not tick the box.
- T-396C.8 The Set-up page already says W-396.13 whenever no module is on (NH-397 AC-B3) and says it once; Today says it only when `GET /v1/company` has `limited: true`. A limited company with a module on is not tested.
- T-396C.9 Only 429 with `INVITE_LIMIT` is the limit; the gateway's own 429 keeps today's words. "This visit" ends with a page load.
- T-396C.10 A one-word name may be refused by the page or by the server. No connection may use W-396.20 or today's "We can't reach Naleko People. ..." words.
- T-396C.11 There are no approved words for an empty or short code; the tests only say that nothing is sent.

## Pins moved (the design system ref, 0a9a8d9 to 24f59ef, PR 84)
`nh-349` (AC-14), `nh-359` (AC-7), `rec-ui-01-card-link` (AC-B5), `rec-ui-02-record` (AC-R14), `rec-ui-07` (AC-9), `nh-387` (AC-19 accepts it too) and the kits `support/nh-301-b`, `rec-ui-01.8`, `rec-ui-02` (kit, add-kit, record-kit), `rec-ui-03` (kit, kit-capture), `rec-ui-04`, `rec-ui-05`, `rec-ui-06`, `rec-ui-06.1`, `rec-ui`. Not moved: `support/site-08/kit.ts`, `support/site-14/page.ts` and `support/nh-387/kit.ts` (they name where the kit was read). No captured screen changed.
Sync in the same pull request: `npm run design-system:sync -- 24f59ef499c3ae98e81873db04690d205e654ed7`.

## Older tests changed
- `site-15` AC-7: a route file may name `get-started` now. It still shows not-found with the door shut, still has no prerendered page, and `book-a-demo` still has no route.
- `site-03`, `site-04`, `site-05` and `site-08` to `site-15`: their "only this card's files change" rule is left out on this card's own pull request, which leads each page's "Get started" to the new page and so touches their files. The rule is as before on every other pull request (as NH-388 did). Whatever else those tests check still runs, or runs in `site-03`.
