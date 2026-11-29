# MOD-02.9 · Today's Recruitment reads are not the guard's console errors (for REC-UI-05, NH-231)

Child lock on MOD-02, made by the REC-UI-05 step A test writer (29 Nov). Lock: `acceptance-lock/mod-02.9`, one commit on develop.

## What moves and why

`mod-02.spec.ts` `watchErrors` (used by AC-4 and AC-10). With REC-UI-05 built, a Recruiter of a company with Recruitment on who
lands on `/hr` gets Today's Recruitment section, which reads `GET /v1/intelligence/tiles`, `GET /v1/drafts` and
`GET /v1/candidates` (spec REC-UI-05 rules 1 and 2). This file has no fake for those reads, so the browser logs
"Failed to load resource" for each, and AC-4 and AC-10 ("no console error anywhere") turn red. Proven on the throwaway build
(29 Nov, develop 7cd8851): 2 tests at both widths red before this change, green after; green on develop before and after.

The change: `watchErrors` skips a console error whose source is one of those three reads, the same way it already skips the
modules call and the font hosts (and as `support/rec-ui/harness.ts` skips the Recruitment routes). Nothing else in the file changes.
