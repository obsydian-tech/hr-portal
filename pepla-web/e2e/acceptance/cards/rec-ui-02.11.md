# REC-UI-02.11 · Candidates counts only its own page reads (for REC-UI-05, NH-231)

Child lock on REC-UI-02, made by the REC-UI-05 step A test writer (29 Nov). Lock: `acceptance-lock/rec-ui-02.11`, one commit on
develop (after PR 578, which carried rec-ui-02.7 and .8).

## What moves and why

`rec-ui-02.spec.ts` AC-1 "The next page loads at the end of the list with the answer's nextToken ...": `listCalls(hire!)` counted
every candidate read of the session. With REC-UI-05 built, Today's Recruitment section on `/hr` reads every page of the candidate
list for its stats (spec rule 2) before the test opens Candidates, so "one read per further page" saw Today's reads too
(expected 5, got 4). Proven on the throwaway build (29 Nov, develop 7cd8851): red at both widths before this change, green after;
green on develop before and after.

The change: wait for the network to go quiet after sign-in, note the last call, and count only the candidate reads after it, in
both places the test counts. What the test checks does not change.

Lock check round 1 (29 Nov) added three more lines, the same cause another way: the AC-1 failing-read loop ("{label} shows ...
with Try again"), AC-1 "A failing read ... on the Pipeline list too" and AC-13 "The empty and failed states at 390". Each sets a
one-shot refusal of the candidate read right after sign-in; Today's read, still in flight, could use it up, so the page then
loaded fine (red now and then on the throwaway). Each now waits for the network to go quiet before it sets the refusal. The two
other refusals in the file come after a list has opened and do not move.

The record lines the REC-UI-05 spec expected to move (`rec-ui-02-record.spec.ts` AC-R8: no Batsi note, no `pp-drawer` in main, no
"Batsi" in the Overview) do not move: the record fake answers no tiles, so no note shows, and the built Why drawer is on the page
only while it is open. The throwaway run shows AC-R8 green at both widths.
