# REC-UI-01.7 · The board's first read is the board's own (for REC-UI-05, NH-231)

Child lock on REC-UI-01, made by the REC-UI-05 step A test writer (29 Nov). Lock: `acceptance-lock/rec-ui-01.7`, one commit on develop.

## What moves and why

`rec-ui-01.spec.ts` AC-4 "The page shows the breadcrumb ... the numbers come from the answer", the line
`const first = hire!.to('GET', /\/v1\/candidates$/)[0]!; expect(first.query['role_id']).toBe('role-fleet')`. With REC-UI-05
built, the Recruiter lands on `/hr`, where Today's Recruitment section reads the candidate list for its stats (spec rule 2, no
role filter) before the test opens the board, so the first candidate read is Today's, not the board's. Proven on the throwaway
build (29 Nov, develop 7cd8851): red at both widths before this change, green after; green on develop before and after.

The change: wait for the network to go quiet after sign-in, note the last call, and look only at candidate reads after it. What
the line checks (the board reads one role's candidates, at most 100 a page) does not change.

Lock check round 1 (29 Nov) added a second line: AC-4 "A failing read shows the generic could-not-be-loaded state". Its one-shot
refusal of the candidate read could be used up by Today's read, still in flight after sign-in, so the board then loaded fine
(red now and then on the throwaway). The test now waits for the network to go quiet before it sets the refusal.
