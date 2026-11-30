# REC-05.6 · The admin frame may also hold the Recruitment settings group (child lock rec-05.6)

Card: NH-232 (REC-UI-06 step A, rule 2). Tier red. Child lock of `acceptance-lock/rec-05.4` (NH-326).

- `rec-05.4.spec.ts` AC-9, one check: the Admin shell's labels are still exactly Back to Today, Ask Batsi and Users and roles, apart from the
  entries that link under `/hire/settings/` (the seven Recruitment settings pages, checked by rec-ui-06 AC-1).
- Why: company A has Recruitment on, so an Admin of A sees the new group in the Admin shell. Found by running rec-05.4 on the NH-232
  throwaway build; the spec's moved-locks list named only chat-03.1 and rec-12.3.
- Green without the NH-232 build (develop + rec-05.4) and with it; the old line is red with it.
