# OPS-02

Card: OPS-02 Dev test run starts after app-only merges (NH-152): checks the workflow files

Test files: `ops-02.spec.ts`

Spec: [OPS-02 card](https://claude.ai/artifact/RcgsQNdSreMKuSwNJp76BZ)

Locks: acceptance-lock/ops-02, acceptance-lock/ops-02.2, acceptance-lock/ops-02.3, acceptance-lock/ops-02.4, acceptance-lock/ops-02.5, acceptance-lock/ops-02.6

`ops-02.spec.ts` checks `.github/workflows/` rather than a page.
`support/ops-02-workflows.ts` reads the workflows with python3 and PyYAML,
applies GitHub's path filter rules to sample file lists, and runs the real
"post results" step of `app-e2e-dev.yml` on the sample results in
`support/ops-02/` with a fake GitHub API. These tests run once (in
`desktop-1280`), open no page and call nothing outside the machine.

OPS-02.4 (card OPS-10): AC-3 now checks the push trigger only for "App tests on dev". Its
pull_request lines moved to `ops-10.spec.ts` AC-1: that workflow no longer starts on a PR.

OPS-02.5 (NH-335, after PR 637): AC-2 now expects the new app line to end "desktop width after a merge, both widths
nightly." New AC-6 works out the new app's width setting for each event (a merge: desktop only; nightly, Monday and
by-hand runs: both widths) for the main run and the split-off steps that follow it, and checks that the only timers are the Monday run and one nightly run.
Steps that name one fixed width in their own command (the REC-UI-01 AC-13 hire board) keep it.

OPS-02.6 (NH-474): AC-6 lets the width setting read one more thing, the by-hand form's `short`. A by-hand run with it is desktop
width; without it both widths, as before. Every other start is unchanged.
