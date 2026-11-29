# INT-UI-04.2

Card: INT-UI-04.2 · Guest page: a late answer to sent feedback never shows under a newer link. Jira NH-322 (epic NH-223, parent INT-UI-04 NH-273, sibling INT-UI-04.1 NH-318; amber by the BA's D-1, the coordinator may label it red). A guest who presses Submit on link A and then opens link B in the same tab sees only link B: never A's "Thank you", W-9b or save-failed line, and B's own Submit works while A's send is still on its way.

Spec: `specs/interview-journey/cards/INT-UI-04.2.md`. The page is `features/score/score.page.ts`: `takeToken()` and `send()`. The fix (spec "The fix"): `takeToken()` also resets `sending`; `send()` keeps the link it sent for (`const token = this.token`), sends to it, and returns early when it is no longer the current link: straight after `fetch`, again after the 409 body is read, and in `catch`. The early returns skip the last `this.sending.set(false)` on purpose. No `load()`, `lambda/`, `infra/`, OpenAPI, CORS, route or design system change.

Test files (all new): `int-ui-04.2.spec.ts` and this file. They reuse `support/rec-ui-03/guest-fake.ts` (and through it `support/rec-14/schema.ts`), locked and unchanged. Small helpers (`switchTo`, `watchNever`, `expectNothingOf`, `expectWhole`, `expectNoSidewaysScroll`, the W strings, `FORM`, `FORM_B`) are copied from the locked `int-ui-04.spec.ts` and `int-ui-04.1.spec.ts`, not imported from them. This lock changes no locked file.

## Lock

`acceptance-lock/int-ui-04.2`, one commit on develop `a578721`, a child lock of `acceptance-lock/int-ui-04`. The builder merges it, and adds the timing line for `int-ui-04.2.spec.ts` to `scripts/ci/acceptance-spec-seconds.json` in the build (not in the lock).

## How the tests run

Every test runs at 1280 and 390 wide, except AC-7, which runs at 390 only (it is the phone criterion). Nothing runs on pepla-dev (spec D-4): every test skips when `ACCEPTANCE_TARGET=pepla-dev`. Page time zone is Africa/Johannesburg.

Links: A is `FORM` (Lerato Mokoena, Warehouse supervisor, two criteria), B is `FORM_B` (Thabo Nkosi, Dispatch clerk, three criteria). Both are form links (no `open`).

**"A is sent"**: link A opens with a fresh page load, is filled (every slider, Decision "No", notes empty) and Submit is pressed. Then one of three holds is in place:

- **Whole POST held** (AC-1, AC-2 a, AC-3, AC-6): the locked fake's own `hold()`. The test waits until the fake has recorded A's POST and has not answered it, opens B, then `release()`, waits until the fake has answered, then watches 2 seconds.
- **Only one link's POST held** (AC-4, AC-5): `holdPost()`, a `page.route()` on that link's path in front of the fake's context route (Playwright runs the page route first). The first POST waits on a promise, then `route.fallback()` hands it on, so the locked fake still answers and records it. Every other call goes straight to the fake. AC-5 holds A and B with two of these.
- **Only the body read held** (AC-2 b, one AC-6 run): `holdPostBody()`, an init script that wraps `window.fetch` to mark the `Response` of a POST to that link's path, and wraps every body reader (`json`, `text`, `arrayBuffer`, `blob`, `formData`) to hold only the first read of a marked response. The GET of the same path is never held. Before B opens, the test checks the fake answered A's POST with 409, the body was asked for (so a check right after `fetch` has passed) and not yet read.

**"Open link B"** is the locked `switchTo()` way (`location.hash = 'token=<B>'`, no page load), then the test waits for B's title and B's three sliders.

**"For the next 2 seconds"** is `watchNever()`: a `MutationObserver` on the whole document, started once B's title and sliders show, that looks at the page on every change and keeps a list of every forbidden thing it ever saw. The list must be empty at the end. In AC-1 to AC-3 it looks for "Thank you…", W-9b, the save-failed line, any of A's words in the text or markup, and notes any moment at which B's title, B's line, B's sliders or B's Submit feedback are gone. In AC-5 it also notes any moment at which Submit feedback is enabled. Then the test looks once more at the end with ordinary locators.

Expected on develop `a578721` (before the build): AC-1 to AC-5 and AC-7 red; AC-6 green (it guards that the current link's own late answer still draws). AC-8 is the run of the locked suites below, green before and after.

## Decisions where the spec is silent (test writer, 29 Nov; the builder follows these)

- **T-1** AC-1 to AC-3 start the 2 seconds when the fake has answered A's POST (whole hold) or the page has read A's body (body hold), not when the hold is let go, so a slow answer cannot end the watch early. The watcher itself runs from B's title and sliders showing.
- **T-2** "Nothing of A" means none of A's first name, last name, role, interview type, interview date, expiry date or criteria labels in the visible text, and none of A's names, role or criteria labels in the markup (so in no accessible name either).
- **T-3** AC-1 and AC-4 check B's POST body carries exactly B's three criteria keys and a Decision. The fake also checks the scores against B's criteria, so a POST with A's keys would be answered 400.
- **T-4** AC-4 counts POSTs at the fake: while A is held at the page route only B's POST has reached the fake, so "exactly one new POST" is the fake's list being `[B]`; after A goes the list is `[B, A]` and stays two.
- **T-5** AC-5 presses again three ways while B's POST is held: a forced click on Submit feedback, Enter in Notes (the spec's words; in a text area it adds a line and never submits) and the form's own `requestSubmit()`, which runs `send()` even when the button is disabled. That last one is what catches a build where A's late answer turned `sending` off (B-4) even if the button stayed disabled.
- **T-6** AC-6 uses link B's data for its one link, holds the POST 1 second, and in the 409 and 500 runs checks Submit feedback is enabled again. Its fourth run holds the 409 body read for 1 second.
- **T-7** AC-7 reruns the AC-1, AC-2 (a and b), AC-3 (a and b) and AC-4 scenarios at 390 and then checks B's title and B's "Thank you" (AC-1, AC-4) or B's Submit feedback (AC-2, AC-3) with the same `expectWhole()` as the locked INT-UI-04 AC-8, and no sideways scroll.

## AC-8: specs that open the guest page, and the locked suites run on the build

`grep -l "/score" e2e/acceptance/*.spec.ts` on develop `a578721` gives `int-04`, `int-ui-04`, `int-ui-04.1`, `int-ui-05`, `rec-07`, `rec-ui-03` (plus this file). `rec-ui-03.2-capture` and `rec-ui-03.4-feedback-page` do not contain `/score`. `int-02` only names `score#token` inside a list of strings that must not leak.

Run on the build, unchanged and green: `int-ui-04.spec.ts`, `int-ui-04.1.spec.ts`, `rec-ui-03.spec.ts`, `int-04.spec.ts`, `int-ui-05.spec.ts`, `rec-07.spec.ts`, `mod-01.spec.ts` (no-backend parts), plus `rec-ui-03.2-capture.spec.ts`, `rec-ui-03.4-feedback-page.spec.ts` and `int-01.spec.ts` as a precaution.

## What these tests must catch (the bar, from the spec)

| Line | Fault | Caught by |
|---|---|---|
| B-1 | Today's code: no link check in `send()`, `sending` not reset | AC-1 to AC-5 and AC-7 red on develop |
| B-2 | The check only after `fetch`, not after the 409 body read | AC-2 (b) red, AC-2 (a) green |
| B-3 | The checks in place, `takeToken()` does not reset `sending` | AC-4 red |
| B-4 | The early returns still run `this.sending.set(false)` (a `finally`) | AC-5 red |
| B-5 | The fix keeps `this.token = null` for a late A | AC-1 red |
| B-6 | The check only asks "is there a token at all" | AC-1 red |
| B-7 | A fix that drops every answer after `fetch` | AC-6 red |
| B-8 | The `catch` branch left without the check | AC-3 (b) red |
| Standing | Phone | AC-7 |
| Standing | No new words, no ⟦ | Only approved strings are read (title, line, "Submit feedback", "Thank you…", W-9b, the save-failed line) |
| Standing | A re-sent request | AC-1, AC-4 and AC-5 count POSTs, so a second send for A or a double send for B is caught |

B-5's other half ("the request still goes to `this.token` read after the `await`") cannot be planted as written: the request's address is built before the `await`. The planted B-5 is the half that can happen. Company B, roles, ID, phone or bank numbers do not apply: the card sends no new request and draws no new data.

## Builder traps

- Keep the link before the request and send to it; compare against it after `fetch`, after the 409 body read and in `catch` (B-2, B-8).
- Do not move `this.sending.set(false)` into a `finally` (B-4), and do reset `sending` in `takeToken()` (B-3).
- Do not change `load()`: NH-318's lock covers it.
