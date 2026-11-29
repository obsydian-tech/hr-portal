# REC-UI-02.12 · AC-15 on pepla-dev waits for every page of Candidates

Child lock on REC-UI-02 (29 Nov). Lock: `acceptance-lock/rec-ui-02.12`, one commit on top of `acceptance-lock/rec-ui-02.11`
(e76542e), so it lands after PR 589 (NH-231), which carries rec-ui-02.11. Test only, no app change.

## What moves and why

`rec-ui-02.spec.ts` AC-15 "@pepla-dev The Recruiter opens Candidates ...". Dev run 46258098219 (develop a578721), phone: "All 102"
while the list held 100 rows. The same test passed at desktop 7 minutes earlier, when company A had 100 or fewer candidates.

Candidates reads at most 100 rows per call (`limit=100`) and loads the next page when the end of the list is scrolled into view
(AC-1). `scrollToEnd` stops as soon as one round adds no rows, and each round waits only about 400 ms, because
`waitForLoadState('networkidle')` returns at once on a page that was already idle. A dev read of the second page takes longer, so the
helper stopped at 100 rows and the test compared All with the first page only. Reproduced on the fakes with the second page answered
1.5 s late: the old lines fail with "All 113" against 100 rows, the same way as dev.

The change: read the All number first, check the first read holds `min(All, 100)` rows, then keep scrolling (up to 30 s) until the
list holds as many rows as All names. The last two checks (All equals the rows, the Pipeline list says "N candidates") do not change.
Under 100 candidates nothing new is asked. At 100 or more, the test still proves every candidate is listed, now with time for the
dev pages to arrive. `support/rec-ui-02/lists.ts` (`scrollToEnd`) does not move, so no other test changes.
