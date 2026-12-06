# SITE-12

Card: SITE-12 Learn more page: Leave Management (NH-217, epic NH-202)

Test files: `site-12.spec.ts`, `support/site-12/page.ts` (the Leave page's own checks), `support/site-12/build.ts` (the production build and a static server for it), `support/site-12/files.ts` (the AC-11 file rule).

Spec: [NH-217](https://obsydian.atlassian.net/browse/NH-217)

Locks: acceptance-lock/site-12

It imports, and never edits, `support/site-08/learn-page.ts` and `support/site-08/kit.ts` (SITE-08, NH-213: the page helper and the kit oracle) and `support/site-01/public-site.ts` (the Cognito and API patterns of SITE-01). It shares no file with SITE-09, SITE-10, SITE-11 or any other card: `support/site-12/` is SITE-11's method in its own copy (see "Where the card and the tests differ").

## How the tests run

```
E2E_BASE_URL=http://localhost:4200 npx playwright test -c e2e/acceptance/playwright.config.ts site-12
```

Every test runs at 1280 and 390 wide, except AC-3 (1440 and 390: the kit's desktop screen is 1440) and AC-11 (reads the repository and the build once, in `desktop-1280`). The browser starts with `--disable-lcd-text --font-render-hinting=none`. The build (`npm run build`, which runs `verify:design` first and `verify-public-names` last) runs once per test run, in AC-1, and AC-2 and AC-11 read the same output. `SITE_12_BUILD_DIR` points the tests at an existing build output instead (for trying a changed output by hand; CI does not set it).

The dev test (`DEV ... @pepla-dev`) runs only in the pepla-dev run after the merge (`ACCEPTANCE_TARGET=pepla-dev`); in the run before the merge it is skipped.

### The kit ref

The kit is the oracle: its markup (`project/ui_kits/site-pages.html`, screen "Leave page") and its preview scripts (`site-pages.js`, `site-demos.js`, `site-leave.js`, `site-page-heroes.js`) are fetched from the design system at the ref in `SITE_12_KIT_REF`, else `0e3510f094595863a845f3d37917e8167dec9e2d` (the ref in develop's `sync.json` on 5 Dec 2026), and cached in the temp folder. The spec sets `SITE_KIT_REF` to it for its own tests only (and puts the old value back afterwards, so no other spec in the run is changed). Between `dc593c4` and `0e3510f` the Leave screens and scripts did not change. A later kit change needs a new pin.

## Contract (what the builder makes)

1. Route `/product/leave`, lazy, in `site.routes.ts` (`canActivate: [siteStyles]`, title "Leave Management · Naleko People"), and `{ path: 'product/leave', renderMode: RenderMode.Prerender }` in `app.routes.server.ts`. The page lives in `src/app/ds/site/learn/leave/` (at least one `.ts` file that is not a spec).
2. The page is one `h1`, one `main`, the header and the footer. A `.pp-site-form-page--learn` hero (the Learn more page top) is a child of the one element that also holds the sub-menu, the demos, the ending and the closing band (the SITE-08 helper takes its root from it: `.pp-site-form-page--learn`'s parent). The footer may sit in that element or outside it.
3. Section ids exactly: `types`, `requests`, `approvals`, `balances`, `questions` and the closing band `demo`, each once, each element named by a heading inside it through `aria-labelledby`. Sub-menu tabs in that order, named "Leave types", "Requests", "Approvals", "Balances and calendar", "Questions", with `#` targets.
4. The hero card is `.pp-site-hcard[data-demo="hcard-leave"]`. The demos are `section.pp-site-demo` with the kit's classes (`pp-site-demo__row`, `pp-site-request__*`, `pp-site-approval__*`, `pp-site-calendar__*`, `pp-site-balance__*`, `pp-site-suggest`, `pp-site-state__item--on`, `pp-site-step--in`, `pp-site-demo__again`), `data-site-live` once started, and exactly one `button.pp-site-demo__again` each.
5. A demo starts when 15% to 60% of it is in view (the kit starts at 35%; the tests judge "not at 12%, started at 60%"). Once started it plays once, keeps its place and replays from its first step with Play again, which keeps focus.
6. By hand, as the kit: in Requests, a click on "Submit request" during the run sends at once (the request is sent, the toast shows) and stops the run; in Approvals, a click on Approve approves 0.3s later and stops the run, and a click on Decline shows "Declined with a reason", turns both buttons off and stops the run.
7. `data-site-still` on the `html` element: every demo and the hero card show their last step at once and nothing loops (the hero card's restart included). Under `prefers-reduced-motion: reduce` every demo, the hero card and Ask Batsi keep the kit's timings; no script slides anything (`element.animate` of a transform).
8. Links with `href="#"` do not matter to these tests (link targets are SITE-16's).

## What each test judges

- AC-1 `GET /product/leave` is 200 with no redirect and the address stays; `document.title` is "Leave Management · Naleko People" (Iggie, 18 Nov rule; the prerendered file holds the same `<title>`; a brand-only title fails); one `h1`; no request to Cognito or the employees and document APIs; `site.css` requested once and linked once; no signed-in marker in any loaded script; `/`, `/nothing-here` and `/sign-in` still show what they showed. The production build holds `product/leave/index.html` (or `.html`) with the tab title, a `header`, exactly one `main` and every `h1` and `h2` of the kit page; served as static files (no fallback to the app shell, 404 for an unknown path) with JavaScript off, the header, one `main`, one `h1` and every heading of the kit screen are visible.
- AC-2 the page's words and accessible names equal the kit screen's, both ways: the SITE-08 helper's `checkPageWords`, and the same set check on the whole page and the whole kit screen (the phone sheet left out on both sides). No `lorem`, `placeholder`, `masked`, `claude` or `pepla` in the rendered page's text, attributes, classes, `href`s or title, nor in the prerendered file.
- AC-3 at 1440 and 390 with motion and views frozen: the helper's `checkPageParity`, then at most 1% of pixels differ over the whole page, over the footer, and over each part on its own (page top, sub-menu, Ask Batsi, trust strip, Works together with, questions, closing band). The demos have their own pictures in AC-6 to AC-9.
- AC-4 the helper's `checkTop`, and the hero card: with both views fired, the card's states (classes, text, `--_fill`, every 20ms) run through the same sequence as the kit's `leave` hero script (1.5s waiting for approval, 3.8s Batsi's reminder, 5.8s approved and the count 15 to 11 days, one day every 220ms, the restart at 10.8s), each within 250ms, for 16s; the box takes the kit's heights; the loop returns to its first state; under `data-site-still` it shows the state the kit holds between the end of the count and the restart and, 12.5s later, is still there.
- AC-5 the helper's `checkSubmenu` (deaf demos, reduced motion so the scroll is instant) and `checkSections`, a tap on Approvals and on Balances and calendar in normal motion lands the section under the shrunk header and the sub-menu (4px, up to 3 tries), the shared ending check (`checkEnding`), the tabs literally as listed, the ids once each with a heading naming each section, the kit's order of top, sub-menu, four demos, Ask Batsi, strip, related, questions, closing band and footer.
- AC-6 to AC-9 per demo (leave types, requests, approvals, balances and calendar), through `checkDemo`: exactly one Play again (counted on the kit too); the run, both views fired together, the states in the same order each within 250ms of the kit's and the first change within 250ms of the kit's after the fire; the last step (every box within 1px, at most 1% of pixels); what the demo says at the end, spelled out (`demoTest` in the spec: the five rows ending with "Study leave" added by Jane Smith; the three fields set, "4 working days. 16 Dec is a public holiday and is not counted.", Submit off, "Request sent to the line manager."; "Approved", Batsi's reminder, "Approved by the line manager, 10:05", "Logged: annual leave approved, 4 days deducted"; 14, 15, 17 and 18 Dec approved, annual leave 11 days with the flash and the bar at 11 of 15, sick leave 28 days, family responsibility 3 days); Play again by Enter (the run again, focus kept, a `button`); by hand (AC-7: Submit request 1.5s into a replay; AC-8: Approve 3s in, and Decline 3s in), each compared with the kit's run after the same click and with what it leaves spelled out on both pages; Play again by click (the first step, 80ms in, as the kit draws it); the start with the real view observer (not at 12% in view, started at 60%).
- AC-10 `animationParity` (normal and reduced motion: the same set of CSS transitions and animations as the kit, both ways), the helper's `checkMotion`, reduced motion for every demo, the hero card and Ask Batsi (13.5s on both pages, each within 250ms of the kit, and no script slide; the control: a slide put on by hand is seen), `data-site-still` for every demo (the facts AC-6 to AC-9 read, each demo's fingerprint equal to the kit's end state, and the same 18s later), no sideways scroll at both widths, at 390 every heading and button visible and not under the header or the sub-menu, one `h1`, axe (wcag2a, wcag2aa) with every demo on its first step and one question open, and with every demo on its last step and one question open.
- AC-11 the file rule on tables, the state of the repository (the page's folder holds a `.ts` that is not a spec; the two route files hold the route and the prerender entry, read without comments), `/sign-in` and `/hr` load no script with `pp-site-`, `ppSite`, `PpSite` or `DemoClock`, `verify-public-names` passes on the build and the build holds the page, then the file rule on the change (merge-base with `origin/develop`, `--no-renames`). The file rule alone is skipped on a pull request that changes none of this card's files (`ds/site/learn/leave/`, the SITE-12 test files); the repository-state checks have no skip, so develop fails them.
- DEV (after the merge, `@pepla-dev`, spec decision 6): on the pepla-dev web address at 1280 and 390, `GET /product/leave` is 200 with no redirect and its HTML holds the tab title (the prerendered file, not the app shell); the page opens there with the tab title, one `h1` with the kit's words, every section heading of the kit page, and no console error. Skipped off pepla-dev.

### The allow-list

- `src/app/ds/site/**`, `src/app/features/public/**`
- `src/app/site.routes.ts`, `src/app/app.routes.server.ts`
- `e2e/acceptance/site-NN.spec.ts`, `e2e/acceptance/cards/site-NN.md`, `e2e/acceptance/support/site-NN/**` (NN two digits)

Refused outright: `src/app/ds/all.ts` and `src/app/features/` outside `features/public/`. `src/app/ds/README.md` is not allowed.

Tolerances: boxes 1px; pixels 1% (channel difference over 24); timing 250ms; states shorter than 45ms are not compared; the sampler runs every 20ms.

## Where the card and the tests differ

- The spec says `checkDemo` is imported from `support/site-11/page.ts`, never edited. It cannot be used for this page: SITE-11's `openPair` builds its kit page with the Compliance demo script (`site-compliance.js`, a constant of that file) at the SITE-11 ref, so on that kit page no Leave demo moves. `support/site-12/page.ts` is SITE-11's file copied and cut to the Leave page (as SITE-11 copied SITE-10's): same sampler, same tolerances, same pictures, the certificate register parts taken out, `byHand` made a list (Requests has one click, Approvals two). `support/site-11/` is not touched. `animationParity` lives in `support/site-11/page.ts` (not in the SITE-08 helper); it is in the copy too.
- AC-6 says the four rows appear "at 0.5s, 1.0s, 1.5s and 2.0s" and the company type "at 3.2s": the kit script adds 700ms to the fifth row (`500 + 4*500 + 700`), which is 3.2s. The tests compare with the kit's run.
- AC-5 runs SITE-08's `checkSubmenu` with `deaf: true` on a page opened under reduced motion (the kit's rule makes the scroll instant); the smooth path is judged by `tapInNormalMotion` (as SITE-10 and SITE-11).
- AC-10 runs `checkMotion` on a page whose open step switches off the transition of the phone header's menu button (`.pp-site-header__burger`, the shared header): the same open question for the SITE-08 owner as SITE-09 to SITE-11.
- Each picture of a region counts only when the region sat still before and after it; pixel checks photograph both pages scrolled to the top.
- AC-3 desktop is read in a 1440 window; the other desktop checks use 1280.
- The footer sits outside the helper's page box on a build that uses `PpSitePage`, so the helper's whole-page checks leave it out on both sides and the footer has its own checks.
- The hero card's last step under `data-site-still` is read from the kit's own run (the kit's script does nothing under the attribute).
- Under `data-site-still` the kit's demo scripts do nothing; the end state is the end of the kit's own run on a live page. That run leaves marks the kit's resting markup does not have (Submit request pressed, Approve pressed, the balance bar at 11/15 written as a number), and the page must show them too.
- The kit's static markup shows each demo's last step and the hero card's first; AC-3 compares the page in that state.
- Link targets are not judged (SITE-16).

## Where this copy differs from SITE-11's method (writer, before the lock check)

- `animationParity` starts its record 1.5s after both pages have loaded, not from the first paint. While the pages load, the arrow of each dark button and the sub-menu highlight start a 0.3s fade when the site stylesheet reaches an element drawn before it, on one page or the other by the order the files arrive (seen at 1280 under reduced motion: the kit 137ms after load, the page 666ms, each on other buttons). It failed a correct page 3 of 3 tries in one run. What the demos, the questions and the sub-menu do afterwards is judged as before.
- `visibleUnderBars` takes an ancestor found over an item only when the item lets the pointer through (`pointer-events: none`). SITE-11's form took any ancestor, so an overlay drawn by the item's own panel (a `::after` over Play again) passed.
- AC-5 checks the section ids by name before the shared sub-menu check, so an id left with the kit's suffix (`types-lead`) fails as "each section id is on the page once, exactly as listed" and not as a TypeError inside the helper.
