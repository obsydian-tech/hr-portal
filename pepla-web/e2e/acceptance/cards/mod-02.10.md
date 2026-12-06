# MOD-02.10 · Today's proposals read is not the guard's console error (for REC-UI-05 step B, NH-324)

Child lock on MOD-02, made by the REC-UI-05 step B test writer (6 Dec 2026). Lock: `acceptance-lock/mod-02.10`, one commit on develop
169fdc4. The REC-UI-05 step B lock (`acceptance-lock/rec-ui-05.3`) sits on top of it.

## What moves and why

`mod-02.spec.ts` `watchErrors` (used by AC-4 and AC-10). With REC-UI-05 step B built, Today's Recruitment section also reads
`GET /agent/v1/actions` for a Recruiter of a company with Recruitment on (spec REC-UI-05-stepB rule 8, D-RUI-05B.7). The suite's
`blockAi` fixture aborts every `/agent/v1/` request in this file, so the browser logs "Failed to load resource:
net::ERR_BLOCKED_BY_CLIENT" and AC-4 and AC-10 ("no console error anywhere") turn red. Proven on the throwaway build (6 Dec, develop
169fdc4): AC-4 and AC-10 red at both widths before this change, green after; green on develop before and after. The spec named this
as possible (section 5, F-2).

The change: `watchErrors` skips a console error whose source is that one read (the pathname ends `/agent/v1/actions`), as mod-02.9
skips the step A reads. Approve and reject are never made on Today, so they are not skipped. Nothing else in the file changes.
