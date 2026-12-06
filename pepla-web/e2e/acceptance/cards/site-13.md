# SITE-13

Card: SITE-13 Learn more page: Security and POPIA (NH-218, epic NH-202)

Test files: `site-13.spec.ts`, `support/site-13/page.ts` (the Security page's own checks), `support/site-13/build.ts` (the production build and a static server for it), `support/site-13/files.ts` (the AC-12 file rule).

Spec: [NH-218](https://obsydian.atlassian.net/browse/NH-218)

Locks: acceptance-lock/site-13

It imports, and never edits, `support/site-08/learn-page.ts` and `support/site-08/kit.ts` (SITE-08: the page helper and the kit oracle) and `support/site-01/public-site.ts` (the Cognito and API patterns of SITE-01). It shares no file with SITE-09, SITE-10, SITE-11, SITE-12 or SITE-15.

`support/site-13/page.ts` is the SITE-11 helper (`support/site-11/page.ts`, with its lock check's fixes) set to this page. The spec asks for `checkDemo` and `animationParity` to be imported from SITE-11; they cannot be: SITE-11's helper binds its kit document to `site-compliance.js` and to its own demos, hero card and register as constants, so imported as they are the kit side would not play the Security demos. The rules are SITE-11's word for word; only the route, kit script, demos, hero card and timings change. SITE-11's file is not edited.

## How the tests run

```
E2E_BASE_URL=http://localhost:4200 npx playwright test -c e2e/acceptance/playwright.config.ts site-13
```

Every test runs at 1280 and 390 wide, except AC-3 (1440 and 390: the kit's desktop screen is 1440) and AC-12 (reads the repository and the build once, in `desktop-1280`). The browser starts with `--disable-lcd-text --font-render-hinting=none`. The build (`npm run build`, which runs `verify:design` first and `verify-public-names` last) runs once per test run, in AC-1, and AC-2 and AC-12 read the same output. `SITE_13_BUILD_DIR` points the tests at an existing build output instead (by hand only; CI does not set it).

The dev test (`@pepla-dev`) runs only after the merge, on the pepla-dev web address; everywhere else it is skipped.

### The kit ref

The kit is the oracle: its markup (`project/ui_kits/site-pages.html`, screen "Security page") and its preview scripts (`site-pages.js`, `site-demos.js`, `site-security.js`, `site-page-heroes.js`) are fetched from the design system at the ref in `SITE_13_KIT_REF`, else `0e3510f094595863a845f3d37917e8167dec9e2d` (the ref in develop's `sync.json` on 5 Dec 2026), and cached in the temp folder. Those Security files are byte for byte the same as at dee75b0, the ref of the 18 Nov tests. The spec sets `SITE_KIT_REF` to it for its own tests only and puts the old value back afterwards. A later kit change needs a new pin.

## Contract (what the builder makes)

1. Route `/trust` (spec decision 1: the site map's address), lazy, in `site.routes.ts` (`canActivate: [siteStyles]`, title "Security and POPIA · Naleko People", spec decision 2), and `{ path: 'trust', renderMode: RenderMode.Prerender }` in `app.routes.server.ts`. The page lives in `src/app/ds/site/learn/security/` (at least one `.ts` file that is not a spec).
2. One `h1`, one `main`, the header and the footer. A `.pp-site-form-page--learn` page top is a child of the one element that also holds the sub-menu, the demos, the ending and the closing band.
3. Section ids exactly: `approvals`, `audit`, `hidden-data`, `consent`, `residency`, `questions` and the closing band `demo`, each once, each named by a heading inside it through `aria-labelledby`. Tabs in that order: "Approvals", "Audit trail", "Hidden data", "POPIA consent", "Data in South Africa", "Questions".
4. The hero card is `.pp-site-hcard[data-demo="hcard-security"]` (four entries come back at 0.7s, 2.0s, 3.3s, 4.6s; it starts again at 9.1s; its height never changes). The demos are `section.pp-site-demo` with the kit's classes, `data-site-live` once started, each with one `button.pp-site-demo__again`, none looping on its own.
5. A demo starts when it is in view (the kit: 35%; the tests judge "not at 12%, started at 60%"), plays once and replays from its first step with Play again, which keeps focus. The hero card starts at 30% (the kit's).
6. `data-site-still` on `html`: every demo shows the end of its run at once (the state the kit's own run ends in), the hero card its four rows, nothing loops. Under `prefers-reduced-motion: reduce` every demo, the hero card and Ask Batsi keep the kit's timings; no script slides anything.
7. "Export to CSV" downloads nothing, does not leave the page and opens no window (spec decision 7).

## What each test judges

- AC-1 `GET /trust` 200 with no redirect, the address stays, the tab title, one `h1`, no Cognito or API request, `site.css` requested once (after one warm-up load in another context) and linked once, no signed-in marker in a loaded script; `/`, `/nothing-here`, `/sign-in` as before. The build holds `trust/index.html` (or `trust.html`) with the title, a `header`, one `main` and every `h1`/`h2` of the kit screen; served as static files with JavaScript off, the header, one `main`, one `h1` and every heading are visible.
- AC-2 words and accessible names equal the kit screen's, both ways (page box, then the whole page); no `lorem`, `placeholder`, `masked`, `claude` or `pepla` in text, attributes, classes, `href`s or title, nor in the prerendered file.
- AC-3 at 1440 and 390, motion and views frozen: `checkPageParity`, then at most 1% of pixels differ over the whole page, the footer, and each part apart (page top, sub-menu, Ask Batsi, strip, Works together with, questions, closing band).
- AC-4 `checkTop`, and the hero card for 16s against the kit: every state within 250ms, the first change within 250ms of the kit's after the views fire, the same heights as the kit's and no change of height (control: the kit's does not change), the loop returns to its first state; under `data-site-still` the state the kit holds from 5.1s to 9s, and the same 10.5s later.
- AC-5 `checkSubmenu` (reduced motion, demos idle), `tapInNormalMotion` on "POPIA consent" and "Data in South Africa", `checkSections`, `checkEnding`, the tabs and ids literally, the kit's order of top, sub-menu, five demos, Ask Batsi, strip, related, questions, closing band, footer. The kit's ids lose only their `-secd`/`-secp` suffix (a general `-xxxx` rule would cut `hidden-data` to `hidden`).
- AC-6 to AC-10 per demo through `checkDemo`: the run (states, order, 250ms, the first change against the fire), the last step (boxes 1px, pixels 1%), what the demo says at the end spelled out, Play again by Enter (same run, focus kept, a `button`), by hand (Approve 3.2s into approvals, Show 0.8s into hidden data), the first step after Play again by click (boxes and pixels), and the start (not at 12%, started at 60%).
- AC-11 `checkMotion`; `reducedDemos` (five demos, hero card, Ask Batsi at the kit's timings, no script slide, with a control); `animationParity` in normal and reduced motion (the same set of CSS transitions and animations as the kit, both ways); `stillDemos`; no sideways scroll; at 390 nothing under the header or sub-menu; one `h1`; axe on the first and the last steps with a question open.
- AC-12 the file rule on tables; the repository state (the page's folder, the lazy `trust` route with `siteStyles`, the prerender entry; no skip, so develop fails); `/sign-in` and `/hr` load no site code; `verify-public-names` on the build; then the file rule on the change, skipped only when a pull request changes none of this card's files.
- DEV (after the merge, `@pepla-dev`): on the pepla-dev web address, `/trust` at 1280 and 390 answers 200 with no redirect, the tab title, one `h1` with the kit's words, every kit heading on the page, no console error.

### The allow-list

`src/app/ds/site/**`, `src/app/features/public/**`, `src/app/site.routes.ts`, `src/app/app.routes.server.ts`, `e2e/acceptance/site-NN.spec.ts`, `e2e/acceptance/cards/site-NN.md`, `e2e/acceptance/support/site-NN/**`. Refused: `src/app/ds/all.ts` and `src/app/features/` outside `features/public/`. `app.routes.ts`, `src/app/ds/README.md`, `package.json`, `angular.json` and the stylesheets are not in the list.

Tolerances: boxes 1px; pixels 1% (a channel off by more than 24); timing 250ms; states under 45ms not compared; sampled every 20ms.

## Where the card and the tests differ

- The helper is a copy of SITE-11's, not an import (above).
- The page's claims (all data in South Africa, the CSV export, API and MCP writes in the queue, and the other lines of the spec's "Claims to check before go-live") are judged as the kit's words only, never as true. They are NH-207 items.
- AC-5 opens the page under reduced motion for `checkSubmenu` (instant scroll); the smooth path is `tapInNormalMotion`.
- AC-11 switches off the phone header's menu button transition for `checkMotion` (the shared header; the same note as SITE-09 to SITE-11).
- The end state under `data-site-still` is the end of the kit's own run (the kit's scripts do not read the attribute); it differs from the kit's static markup by a pressed button and audit rows marked new.
- Link targets are not judged (SITE-16).
