# INT-UI-04.1

Card: INT-UI-04.1 · Guest page: a late answer never shows under a newer link. Jira NH-318 (epic NH-223, parent INT-UI-04 NH-273, amber by the BA's D-1; the coordinator may label it red). A guest who opens a second emailed link in the same tab, while the first link's answer is still being read, sees only the second link: never the first link's name, line, time, before-start message, form or a failed load.

Spec: `specs/interview-journey/cards/INT-UI-04.1.md`. The page is `features/score/score.page.ts`, `load()`. The fix is one line: `if (token !== this.token) return;` straight after `const a = (await res.json()) as Answer;`, before the `open` / `interview_at` checks. No `lambda/`, `infra/`, OpenAPI, CORS, route or design system change.

Test files (all new): `int-ui-04.1.spec.ts` and this file. They reuse `support/rec-ui-03/guest-fake.ts` (and through it `support/rec-14/schema.ts`), locked and unchanged. Small helpers (`switchTo`, `holdFirstGet`, `expectNoForm`, `expectWhole`, `expectNoSidewaysScroll`, the W strings) are copied from the locked `int-ui-04.spec.ts`, not imported from it. This lock changes no locked file.

## Lock

`acceptance-lock/int-ui-04.1`, one commit on develop `7cd8851`, a child lock of `acceptance-lock/int-ui-04`. The builder merges it, and adds the timing line for `int-ui-04.1.spec.ts` to `scripts/ci/acceptance-spec-seconds.json` in the build (not in the lock).

## How the tests run

Every test runs at 1280 and 390 wide, except AC-6, which runs at 390 only (it is the phone criterion). Nothing runs on pepla-dev (spec D-3): every test skips when `ACCEPTANCE_TARGET=pepla-dev`. Page time zone is Africa/Johannesburg.

**"Link A is late"** (spec D-2) is `holdBody()`: an init script, run before any page script, wraps every body reader of `Response` (`json`, `text`, `arrayBuffer`, `blob`, `formData`). The first body read of a response whose path is `/v1/scoring-links/<A's token>` notes that it was asked for and waits for the test to let it go; every other read and call goes through untouched. The network call is not held, so the locked fake answers and records A's GET (status 200) before the hold starts. Each test checks, before opening link B, that A's GET was answered, the body was asked for (the page has passed the check after the headers) and not yet read. Wrapping all five readers means a build that reads the body some other way than `json()` is still held.

**"Open link B"** is the locked `switchTo()` way: `location.hash = 'token=<B>'`, no page load.

**"At any moment"** is `watchNever()`: a `MutationObserver` on the whole document, started before A's body goes (AC-1 to AC-3) or before B is opened (AC-5), that looks at the page on every change and keeps a list of every forbidden thing it ever saw (A's visible words, A's name or role in the markup, any W-12, any slider, Decision, Notes box, form part or Submit feedback, "Interview feedback could not be loaded." or Try again). The test reads the list at the end and it must be empty. Then the test also looks once at the end with ordinary locators.

Expected on develop `7cd8851` (before the build): AC-1, AC-2, AC-3, AC-5, AC-6 red; AC-4 green (it guards that the current link's own late answer still draws). AC-7 is the run of the locked suites below, green before and after.

## Decisions where the spec is silent (test writer, 29 Nov; the builder follows these)

- **T-1** AC-1 to AC-3 watch for 2 seconds after A's body has been read (not only after it was let go), then look once more.
- **T-2** AC-3 uses a third candidate (Thabo Nkosi, form) as link B, so its words cannot be mistaken for A's.
- **T-3** AC-5 lets A's body go while B's GET is held, waits until A's body has been read and 1 more second, then lets B's GET go. The watcher runs from just before B is opened until 300 ms after B has drawn.
- **T-4** "Nothing of A" in AC-1 and AC-2 means none of A's name, role, line, interview type, interview date, expiry date, time (AC-1) or criteria in the visible text, and none of A's first name, last name or role in the markup (so in no accessible name either).
- **T-5** AC-6 reruns the AC-1, AC-2 and both AC-3 scenarios at 390 and then checks B's title, B's Submit feedback (AC-1, AC-3) or B's whole W-12 message and words (AC-2) with the same `expectWhole()` as the locked INT-UI-04 AC-8, and no sideways scroll.

## AC-7: specs that open the guest page, and the locked suites run on the build

`grep -l "/score" e2e/acceptance/*.spec.ts` on develop `7cd8851` gives `int-04.spec.ts`, `int-ui-04.spec.ts`, `int-ui-05.spec.ts`, `rec-07.spec.ts`, `rec-ui-03.spec.ts`. Of these, only `int-ui-04.spec.ts` and `rec-ui-03.spec.ts` open the guest page in the browser (`page.goto('/score#token=...')`); `int-04` only reads `/score` inside email text, `int-ui-05` only matches inside the `/v1/candidates/{id}/scores` API path, and `rec-07` calls the API. `rec-ui-03.4-feedback-page.spec.ts` and `rec-ui-03.2-capture.spec.ts` do not open the guest page (no `/score`).

Run on the build, unchanged and green: `int-ui-04.spec.ts`, `rec-ui-03.spec.ts`, `int-04.spec.ts`, `rec-07.spec.ts`, `int-01.spec.ts`, `mod-01.spec.ts` (no-backend parts), plus `rec-ui-03.4-feedback-page.spec.ts` and `rec-ui-03.2-capture.spec.ts` as a precaution.

## What these tests must catch (the bar, from the spec)

| Line | Fault | Caught by |
|---|---|---|
| B-1 | Today's code: the link check only after the headers | AC-1, AC-2, AC-3, AC-5, AC-6 red on develop |
| B-2 | The check after the `open` / `interview_at` checks, before the answer copy | AC-3 red |
| B-3 | The check after the answer copy, before the state is set | AC-1 red |
| B-4 | A check that only asks "is there a token at all" | AC-1 red |
| B-5 | A fix that drops every answer after the body is read | AC-4 red |
| B-6 | A test that holds the whole GET passes on today's code | The locked int-ui-04 test "AC-1 A second link in the same tab while the first read is still on its way" holds the whole GET and is green on develop `7cd8851` |
| Standing | Phone | AC-6 |
| Standing | No new words, no ⟦ | Only approved strings are read (title, line, expiry line, W-12, "Interview feedback could not be loaded.", "Try again", "Submit feedback") |

Company B, roles, request keys and ID, phone or bank numbers do not apply: the card sends no new request and draws no new data.

## Builder traps

- The fix goes straight after the body is read and before the `open` check (B-2, B-3). Do not change `catch`, `takeToken()` or `send()`.
- `send()` has the same kind of gap (spec D-4). It is not in this card; leave it.
