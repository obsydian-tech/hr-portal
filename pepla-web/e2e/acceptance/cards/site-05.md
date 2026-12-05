# SITE-05

Card: SITE-05 Landing page checks: whole page at four widths, keyboard, accessibility, reduced motion, speed (NH-206, epic NH-202)

Test files: `site-05.spec.ts`, `support/site-05/build.ts`, `support/site-05/parity.ts`, `support/site-05/keyboard.ts`, `support/site-05/motion.ts`, `support/site-05/speed.ts`. No other test file is edited.

Spec: `onboarding-cards/specs/SITE-05.md` (rechecked 4 Dec 2026), [NH-206](https://obsydian.atlassian.net/browse/NH-206)

Lock: acceptance-lock/site-05

It reads SITE-04's kit oracle (`support/site-04/landing2.ts`: `LANDING_KIT_REF`, `openKit`, `comparePage`, `FREEZE_VIEW`, `settle`) and SITE-04's `watchFlights` (`support/site-04/reduced-motion.ts`) and changes neither (rule 3).

## How the tests run

Every test except AC-9 and the dev test runs against the production build served as static files: `npm run build` runs once per run (it runs `verify:design` before and `verify-public-names` after), and a small server answers as static hosting does (a path, `path/index.html` or `path.html`, else 404, no fallback to the app shell). `SITE_05_BUILD_DIR` points at an existing output instead (for trying a changed output by hand; CI does not set it). The routes are the real `/` and `/Home`, not the gallery. Both pages are drawn without LCD text smoothing and hinting.

- AC-1 runs 1440, 1024 and 768 in `desktop-1280` and 390 in `phone-390`, one device pixel per CSS pixel (so a 22000px page fits one shot).
- AC-2, AC-4, AC-6 and AC-7 run at the project width (1280 and 390). AC-3 runs at 1440 and 390. AC-5's speed runs at 390 only (the spec's profile); its other checks at both.
- AC-8 and AC-9 run once, in `desktop-1280`.
- The dev test (tagged `@pepla-dev`) runs only with `ACCEPTANCE_TARGET=pepla-dev` and an `E2E_BASE_URL` that is not `localhost` or `127.0.0.1`: after the merge, on the pepla-dev web address. Everywhere else it skips.

## Contract

- The kit's landing page at `LANDING_KIT_REF`, its preview scripts running, views frozen (no demo starts on either side). 1440, 1024 and 768 read the kit's desktop stage, 390 its phone stage. The desktop stage keeps a 1280px minimum so a narrow screen can draw it smaller; the test gives it the window's width instead (`min-width: 0` on the stage and nothing else), so the kit's own container rules lay it out as a 1024 or 768 window would.
- The kit page opens its Ask Batsi peek by itself when its frame scrolls into view (a "Kit only" row). With views frozen it never opens, and the test closes it before any picture if it ever is open, so it is never a parity miss. The box compare leaves the peek, the sheet and the closed menu panels out (SITE-04's `comparePage`).
- `/Home` is a file of the build (`Home/index.html` or `Home.html`); a route that is not prerendered answers 404 here.
- Placeholders (`href="#"` today, `aria-disabled="true"` entries after SITE-16) are neither required nor forbidden as tab stops (spec decision 8).
- AC-4 keeps its own list of timers, intervals, animation frames and IntersectionObservers (an init script, `TRACK` in `support/site-05/motion.ts`). The dev gallery's `__ppSiteClock` hook is not on the public route; this counts the same things from outside the app, so no test hook is needed on `/`.
- `data-site-still` is set on `<html>` (as SITE-04 AC-10 sets it).

## What each test judges

- AC-1 `/` and `/Home` against the kit at 1440, 1024, 768 and 390, motion frozen, demos on their first step: at most 1% of pixels differ (SITE-04's pixel rule: a channel over 24 apart and not explained by the pixel above or below) and the page height equals the kit stage's within 1px, at all four; every kit element (tag, `pp-` classes, own text) within 1px of its box at 1024 and 768 for `/`, and at all four for `/Home` (SITE-04 AC-2 holds `/` at 1440 and 390). The pictures are compared in 2000px bands.
- AC-2 Tab from the top: the stops (placeholders left out) equal every visible, enabled, non-inert control with tabIndex 0 or more, in document order, each once; no positive tabindex; the first stop is the pilot bar link, the second the skip link; every stop shows an outline or box-shadow ring of at least 2px at 3:1 or more against what is behind it (placeholders too, when focused); no visible, enabled link or button has tabIndex below 0 (a tab that is not the selected tab of its tablist is allowed: one stop per tablist); the closed sheet and closed peek hold no focusable element outside `inert`. At 1280: the first menu list opens with Enter and with Space, focus goes into it, ArrowDown and ArrowUp move between its entries, Escape closes it and focus returns to its trigger. At 390: Enter and Space open the sheet with focus inside, 25 Tabs and 25 Shift+Tabs never leave it, Escape closes it and focus returns to the menu button; and each stop is below the one before, on its row to its right, or at the top of the next column (the skip link, shown only on focus, is left out of this one check).
- AC-3 axe `wcag2a` and `wcag2aa` on `/` and `/Home`, as loaded and with the first menu list open (1440) or the sheet open (390): nothing serious or critical (axe's `color-contrast` is the 4.5:1 and 3:1 text rule). Also: one h1; no heading skips a level; every `img` has `alt`, every `svg` and `role=img` is named or inside `aria-hidden`; one banner, one main, one contentinfo; every nav, aside, named section and form has a name and no two of one kind share it; `html` has `lang`.
- AC-4 Two pages of `/` side by side, one in normal motion, one under `prefers-reduced-motion: reduce`, scrolled top to bottom together (60% of the window every 600ms, then 16s at the bottom), every section sampled every 20ms. Every section whose state changes in normal motion (at least 8 must) also changes under reduced motion, through the same states in the same order; a state under 250ms on its own run may come or go; each paired state shows within 250ms of its partner counted from the pair before it (a loop drifts a little on a busy machine, so times are judged step by step); the last second of the shorter recording is not judged. The grain runs in normal motion and not under reduced motion. The board card travels in normal motion; under reduced motion it never has a moving animation, is never seen between places, and lands in another column. At 1280 the open menu tilts after the pointer in normal motion, never under reduced motion. Leaving `/` for `/sign-in` by its link leaves no timer the landing set waiting and no observer watching, both after the whole scroll and straight after load (when the lower demos' view watchers have not fired yet). A timer set while another timer runs counts from the first one of its chain, so a demo that keeps queuing its next step is caught. With `data-site-still`, after a scroll to the bottom and 3s: no animation runs (the typing caret `pp-site-blink` left out, as in SITE-03/04: the design system has no still rule for it), no timer waits, and no animation frame is asked for in 1s.
- AC-5 At 390 (`phone-390` only): five fresh loads, CPU 4x slower, 1.6 Mbit/s down, 750 kbit/s up, 150ms round trip, cache off; LCP and CLS from the page's own PerformanceObserver 3s after the load settles (CLS as the largest session window); median LCP at most 2500ms and median CLS at most 0.1. Both widths: with JavaScript off, `/` answers 200, the header and the h1 ("Every employee ...") show and a "Log in" link to `/sign-in` is in the page (shown at 1440); the first load, scrolled to the bottom, asks no host but its own, `fonts.googleapis.com` and `fonts.gstatic.com`, and nothing under `/dev/`; every `img` has width and height; every `img` below the first screen is `loading="lazy"`.
- AC-6 On `/` and `/Home`: no id of the form `l?d-h` / `l?p-h`, no section or heading id ending `-d` or `-p`, no `.pp-site-stage`, `[data-site-page]`, `[data-site-main]` or `[data-screen]`, no `data-site-module`, no kit script or `ui_kits` / `scripts/preview/` path; every `aria-labelledby` id names an element with text; the header is not shrunk at the top, is shrunk after 40px of window scroll, and sits at the top of the window after a long scroll; at 390 the open sheet covers the window (0,0,390,844) and its panel is the window's full height at its right edge. On `/`: a scroll top to bottom and back opens no peek; the hero's Ask Batsi button does.
- AC-7 On `/` and `/Home`: no "pepla" (any case) in the visible text, the title, any `href`, `src` or `srcset`, any `meta` or `link` attribute; no file the first load of `/` asks for has it in its path; `postbuild` runs `verify-public-names` and it passes on the build.
- AC-8 The build holds `Home/index.html` (or `Home.html`) and its `<head>` and `<body>` equal those of `index.html`.
- AC-9 The SITE-04 AC-12 file rule and base rules with the spec's list (the same paths as `site-04.spec.ts:860`); skipped when the pull request changes no site file. (Until SITE-05.2 it also compared the `budgets` block of `angular.json` with the base when the file was touched; see SITE-05.2 below.)
- Dev test (`@pepla-dev`) `/` on the pepla-dev web address against the kit at 1440 (desktop project) and 390 (phone project), the AC-1 rule including boxes; at 390 also the AC-5 speed limits, median of five, same profile.

## Expected before the build (develop `de63024`)

| Test | Today | Why |
|---|---|---|
| AC-1 | red | `/Home` answers 404 (not prerendered); `/` matches at all four widths |
| AC-2 | green | |
| AC-3 | red | `/Home` answers 404; `/` passes |
| AC-4 | red | with `data-site-still` every landing demo still plays (its `DemoClock` steps wait); reduced motion itself passes |
| AC-5 | green | the image checks are planted-only (the landing has no `img` today) |
| AC-6 | red | the kit heading ids `lmd-h`, `lsd-h`, `lcd-h`, `lld-h`, `lad-h`; `/Home` answers 404 |
| AC-7 | red | `/Home` answers 404; `/` passes |
| AC-8 | red | no `/Home` file in the build |
| AC-9 | skips | develop changes no site file against itself |
| Dev test | skips | judged after the merge only |

## What the builder changes (found while writing; the throwaway version did exactly this)

- `app.routes.server.ts`: prerender `Home`.
- The five kit heading ids in `ds/site/sections/{modules,onboarding,compliance,leave,about}.ts` (and their `aria-labelledby`).
- Still mode on the landing: a demo does not start under `data-site-still` (the throwaway adds one line to `DemoClock.onView` in `ds/site/demo-clock.ts`). The builder checks SITE-03 AC-8 and SITE-04 AC-10 still pass (they set `data-site-still` on the gallery).

## SITE-05.1 (NH-341): the AC-5 CLS limit at 390 is split out

Lock: acceptance-lock/site-05.1, on top of acceptance-lock/site-05. Test-only.

In CI, `/` at 390 shifts by 0.153 (median of five) because the hero headline wraps to four lines in the runner's fallback font and
moves up when Manrope arrives (onboarding-cards/site-05/AC-5-CLS-cause.md). The cure is outside this card, so the limit "median CLS at
most 0.1 at 390" moves to its own card, NH-341. In AC-5 the CLS is still measured on all five loads and must be a number of 0 or more
on each; the median and every run are written on the test as a `fixme` note. Nothing else changes: AC-5's LCP limit (more than 0 and
at most 2500ms), the JavaScript-off checks, the hosts, /dev/ and image checks at both widths and every other AC are as locked in acceptance-lock/site-05.
The dev test does the same at 390 on pepla-dev: CLS measured on all five loads, a `fixme` note, no 0.1 limit; its kit match at 1440
and 390 and its LCP limit (at most 2500ms, more than 0) stay. When NH-341 closes, its lock puts the limit back.
NH-341 must restore the 0.1 limit at 390 in AC-5 and in the dev test; it does not close on "AC-5 green" alone, since AC-5 is green without it.

## SITE-05.2 (NH-339): AC-9 stops comparing the budgets

Lock: acceptance-lock/site-05.2, on top of acceptance-lock/site-05.1. Test-only, AC-9 only.

AC-9 compared the `budgets` block of `angular.json` with the pull request's base whenever a site pull request touched `angular.json` (decision 6). NH-339 moves the `initial` budget warning from 500 kB to 600 kB in a pull request that changes site tests and `angular.json`, so that line would fail it. The budgets block is already pinned on every pull request by SITE-07 AC-2 (child lock SITE-07.7 holds the new block), so AC-9's budgets comparison is removed and a one-line comment names SITE-07 AC-2 as the pin (NH-339 decision 3). Nothing else in AC-9 changes: the skip rule, the allowed paths, the `..` rule and the signed-in features rule stay word for word.

Spec: /mnt/project-files/onboarding-cards/nh-339/NH-339-spec.md.

## SITE-05.3 (NH-341): the AC-5 CLS limit at 390 is back

Lock: acceptance-lock/site-05.3, on top of acceptance-lock/site-05.2. Test-only: AC-5 at 390 and the dev test at 390.

NH-341 fixed the shift SITE-05.1 split out: design system PR 73 (`0e3510f`) names Arial, Liberation Sans and Helvetica after "Manrope
Fallback" in the display font stack, so the hero headline keeps its two lines before Manrope arrives (onboarding-cards/nh-341/NH-341-spec.md).
In AC-5 at 390 the limit "median CLS of five loads at most 0.1" is judged again and the `fixme` note is gone; the check that every load
gives a number of 0 or more stays, and the median and every load's CLS are written on the test as an `info` note, pass or fail. The dev
test does the same at 390 on pepla-dev. Nothing else changes: LCP, the JavaScript-off checks, hosts, /dev/, images, the kit match and
every other AC are as before.

This lock merges in its own pull request after NH-341's build is in develop (NH-341 decision 2): a site test change in the build's
pull request would turn SITE-03 AC-12, SITE-04 AC-12 and SITE-05 AC-9 red on the rec-ui files the sync moves.

Left for a later card (NH-341 decision 4): a second, smaller shift of about 0.034 at 390, when the full site stylesheet arrives and the
header's menu-button rule applies (the header `::after`). It is its own window, about a third of the limit, and is not judged apart.
