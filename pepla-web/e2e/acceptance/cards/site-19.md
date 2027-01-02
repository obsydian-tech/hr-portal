# SITE-19

Card: SITE-19 Finished site cards stop judging new site work (NH-597, epic NH-202). Tier amber, lane standard.

Test files: `site-19.spec.ts`, `support/site-19/file-rules.ts` (the rules), `support/site-19/lists.ts` (the planned pull requests, as lists of files).

Spec: [NH-597](https://obsydian.atlassian.net/browse/NH-597) (`onboarding-cards/specs/NH-597.md`, decisions D-597.1 to D-597.4)

Locks: acceptance-lock/site-19, with the child locks site-03.10, site-04.13, site-05.7, site-07.8, site-08.6, site-09.5, site-10.7, site-11.2, site-12.2, site-13.2, site-14.2, site-15.2 and site-16.1 in the same commit (below).

There is no builder step: the tests are the whole change. No page opens, no app is needed and nothing runs on pepla-dev.

## How the tests run

```
E2E_BASE_URL=http://localhost:1 npx playwright test -c e2e/acceptance/playwright.config.ts site-19
```

Once, in `desktop-1280`; skipped in `phone-390`.

## The rules

- **Ten finished checks** (site-07 AC-6, site-08 AC-11, site-09, 11 and 13 AC-12, site-10 AC-13, site-12 and 14 AC-11, site-15 AC-9, site-16 AC-8) judge a change only when it holds exactly their own `cards/site-NN.md`. What they accept once woken is as it was.
- **Three standing guards** (site-03 AC-12, site-04 AC-12, site-05 AC-9) wake on the same files as before. Of a woken change, everything under `e2e/acceptance/` and under `public/site/` is left out before judging; the rest is judged by the same list as before.
- The line that let any change with `nh-396-page.spec.ts` past the three guards is deleted. It was for NH-396's own pull request, merged on 28 December 2026. The second skip line for that file in site-08 to site-15 stays.

## For later cards

- Write notes only in your own `cards/site-NN.md`. A line in an older site card's notes file wakes that card's check, which can refuse you.
- Never write in `cards/nh-388.md` or `cards/nh-502.md`: that loosens the three guards. Leave `cards/nh-396-page.md` alone too.
- Deleting an old notes file counts as changing it. Take the old check out in the same change, and keep `support/site-19/`: site-03, site-04 and site-05 need it.

## Child locks in this commit

| Lock | File | Change |
|---|---|---|
| site-03.10, site-04.13, site-05.7 | site-03 and site-04 AC-12, site-05 AC-9 | the rule and its exceptions move to `support/site-19/file-rules.ts`; the NH-396 line is deleted; test files and `public/site/` are left out |
| site-07.8 | site-07 AC-6 | the skip line asks for the card's own notes file |
| site-08.6, site-09.5, site-10.7, site-11.2, site-12.2, site-13.2, site-14.2, site-15.2, site-16.1 | the file rule of each (above) | the same, and the import that is no longer used goes (site-14 AC-11 still uses it) |

That the thirteen specs really call these rules is not a test here: it would pin the text of older files. It was proven on throwaway commits.
