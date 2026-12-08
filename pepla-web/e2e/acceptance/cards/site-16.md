# SITE-16

Card: SITE-16 Point the site's links at the Learn more pages (NH-221, epic NH-202). Tier green, lane standard.

Test files: `site-16.spec.ts`, `support/site-16/map.ts` (the link map, copied from the spec), `support/site-16/links.ts` (reading entries, pressing them, the Tab walk, the picture compare), `support/site-16/files.ts` (the AC-8 file rule).

Spec: [NH-221](https://obsydian.atlassian.net/browse/NH-221) (`onboarding-cards/specs/NH-221.md`, decisions D-221.1 to D-221.10)

Locks: acceptance-lock/site-16, with the child locks site-02.3 and site-08.5 in the same commit (below).

No backend and no dev test (D-221.7). It imports nothing from other cards' support folders.

## How the tests run

```
E2E_BASE_URL=http://localhost:4310 npx playwright test -c e2e/acceptance/playwright.config.ts site-16
```

Every test runs at 1280 and 390 wide, except AC-7 and AC-8 (they read files, once, in `desktop-1280`). The desktop menu is judged at 1280, the phone sheet at 390, the footer, the home page and the six pages at both. AC-4 is one test per page (seven), so a run can spread them over workers; each takes 3 to 6 minutes.

## Contract (what the builder makes)

1. Every entry of the spec's link map, by its words, in its region (`support/site-16/map.ts` lists the regions and the selectors). A "page" entry is an `<a>` whose `href` is exactly the address (`/product/recruitment`, `/product/onboarding`, `/product/compliance`, `/product/leave`, `/trust`, `/platform`, `/`) and that moves through the router.
2. An inactive entry (D-221.1) keeps its element (`<a>`), its classes, its words and its "Coming soon" pill, has no `href`, has `role="link"` and `aria-disabled="true"`, no `tabindex` of 0 or more, and a click or tap on it changes nothing: no address change, no scroll, the open menu list stays open, the sheet stays open, no console error.
3. A "same" entry keeps today's `href` (`#demo`, `#get-started`, `#batsi`, `#mcp`, `#events`, `/sign-in`). The Learn page tops' Book a demo is `#demo` and Get started `#get-started` (D-221.10); the questions block's Book a demo is `#demo` (D-221.6).
4. After a router move the new page is at `scrollY` 0, no menu list is open, the sheet is closed and the page can scroll; Back shows the page left.
5. On the home page and the six pages no `a[href="#"]` is left, and every `a[href^="#"]` names an id on its page or one of `#demo`, `#get-started`, `#batsi`, `#mcp`, `#events`. On each Learn page every Book a demo (page top, questions, header at 1280, pilot bar, footer, closing band) brings that page's `id="demo"` band to the top of the window without leaving the page.
6. Files: only `src/app/ds/site/**`, `src/app/features/public/**`, `e2e/acceptance/site-16.spec.ts`, `e2e/acceptance/support/site-16/**`, `e2e/acceptance/cards/site-16.md`, and the child-lock files `e2e/acceptance/site-02.spec.ts` and `site-08.spec.ts`. Never a route file, `app.config.ts`, `src/styles/design-system/**`, `ds/all.ts` or signed-in features.

## What each test judges

- AC-1 on `/` and the six pages, every "page" row of the map: exactly one entry with those words in its region, an `<a>` with exactly that `href`, and no `aria-disabled`. Control: more than 8 per page.
- AC-2 one press per kind of link (menu at 1280 or sheet at 390, home "Learn more", "Learn more about security and POPIA", module card, footer, breadcrumb Home, trust strip, "Works together with"): it lands on the address, a marker set on `window` before the press is still there, no new document is requested for the main frame, no console error, and the page shows one `h1` with the words it has when the address is opened directly.
- AC-3 a footer link pressed from the bottom of `/` (scrolled past 1500px) and the menu (1280) or sheet (390) used half way down `/product/recruitment`: the new page reads `scrollY` 0 three times over a second, no menu list is open, the sheet is closed, the page scrolls to 400px when asked; Back shows the page left (address and `h1`).
- AC-4 per page, under reduced motion and the site's still mode (`data-site-still`, so nothing types or grows under the test): (a) for every inactive row the element is an `<a>`, no `href`, `aria-disabled="true"`, `role="link"`, no `tabindex` of 0 or more, the "Coming soon" pill where the menu, sheet and footer have one; its element, classes and attribute names are develop's, pinned per entry in `support/site-16/look.ts` (read from develop's build `050c759` at both widths; motion classes `pp-site-reveal*`, the attributes this card changes, `style`, Angular's own and the site's link directives `ppsite*` left out), so a class or attribute added to restyle it fails; (c) shown with its menu list open (1280) or the sheet open (390) or scrolled into view, at rest, not covered, it is clicked (1280) or tapped (390) where it is: address, the page's place (moved means `scrollY` and the entry's place in the window both changed by more than 2px, or the entry moved more than 2px inside its parent; read with the pointer away from it, so a part above that grows while the browser keeps the screen in place does not count), open menu list and sheet unchanged, no navigation, no console error; (d) a picture of it at rest (retaken until two shots 300ms apart agree, at most 3 tries) against a picture, taken the same way, of the same element given an ordinary `href` and without the two attributes (today's link): at most 1% of pixels differ, and its box within 1px of the link's, measured from its parent; and, because that picture keeps any style bound onto the element itself, its computed look (opacity, colour, filter, visibility, underline, weight, style, background, blend) and that of each part inside it, the "Coming soon" pill left out, equals a link on the page with exactly the same classes, part by part, leaving out parts that differ from the twin's by design (another attribute, such as an icon in its own tone) (control: at least one such twin per page); (e) axe (WCAG 2.0, 2.1 A and AA, 2.2 AA) on the page and with a menu list or the sheet open: no violation on an inactive entry; (b) last, because Tab starts the demos: a Tab walk of the whole page, of each menu list from its trigger (1280) and of the open sheet (390) never lands on an inactive entry (control: the walk reaches at least 3 links).
- AC-5 on `/` and the six pages, every region holds exactly the entries of the map (by words, "Coming soon" taken out): none dropped, renamed or added; every "same" row keeps its `href` and is not inactive; the pilot bar's Book a demo keeps `#demo`; on `/` the hero's Book a demo (`#demo`) and the closing band's Book a demo (`#demo`) and Get started (`#get-started`) are regions of their own.
- AC-6 no `a[href="#"]`, no `#anchor` without its id except the five listed; on each Learn page, under reduced motion, each Book a demo is pressed from the top of the page and the `#demo` band's top ends between -120 and 200px of the window's top (or, when the band is near the page's end, the page is at its end with the band's top on screen), the path unchanged, the marker on `window` still there and no new document.
- AC-7 the older site locks (site-01 to 05, 07 to 15, help-05) are present and carry no `.only`, `.fixme` or `describe.skip`. Each one is judged by its own run in the same check.
- AC-8 when a change carries this card's test files: nothing refused, nothing outside the list (controls on the rule itself).

## Child locks in this commit

| Lock | File | Old | New |
|---|---|---|---|
| site-02.3 | site-02.spec.ts AC-4 (keyboard) | Enter and Space put focus on the first entry, "Employee Records" and "API"; ArrowDown "Recruitment" | Enter, Space and the arrows move among the entries that take focus (not `aria-disabled="true"`), read from the panel: the first and second of the Product list, the first of Integrations |
| site-02.3 | site-02.spec.ts AC-6 (sheet) | the sheet has more than 10 `a[href], button`; "a tap on a link" taps the first `.pp-site-sheet__link` (Employee Records) with a capture listener that stops the browser leaving | more than 10 `a, button` (inactive rows are still rows; Tab skips them); the followed link is the sheet's Book a demo (`.pp-site-sheet__actions a`), with the same capture listener on it: Employee Records is inactive now, and the other links go through the router and would leave the gallery |
| site-08.5 | site-08.spec.ts AC-3 (page tops) | clicks every link in each of the six page tops and expects none to leave the page | clicks only the links with no target (`aria-disabled="true"` or still `#`); breadcrumb Home, Book a demo and Get started have real targets now and are judged by SITE-16 AC-1, AC-2 and AC-6 |

## Leftovers seen while writing (not in this card)

- On a Learn page at 390, the sheet's Book a demo does not end on the page's demo band: the sheet puts the scroll back where it was when it closes. The same on develop. The spec's AC-6 names the page's own links, so the sheet's is left out of AC-6; it is for SITE-06 (Book a demo targets) or a small card of its own.
- In normal motion at 390, a Book a demo press on `/product/compliance` once left the demo band about 290px short: a demo above started and grew during the smooth scroll. Seen in a run, not on its own; AC-6 runs under reduced motion so it judges the target, not this.
