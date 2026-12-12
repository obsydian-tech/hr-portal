# LOCK-PINS: older tests stop needing small corrections for every new card

Spec: /mnt/project-files/specs/LOCK-PINS.md (spec check rounds 1 and 2, round 3 passed on F-8). Process card, no Jira id.
Steps 0 and 1 of the spec's migration (section 6): the lock workflow change and the shared checker. No older test changes here.
Steps 2, 3 and 4 (moving the older "nothing else changes", IAM-list and hash pins onto this checker) are later one-commit locks
`pins.1`, `pins.2`, ..., each in a quiet hour (rule 3).

Locks: lock-check-pins (.github/workflows/acceptance-lock.yml and README.md), then pins (everything else). One commit each.

## Files
- `pins.spec.ts`: AC-1 to AC-3 judge this repository; AC-4 to AC-24 are the spec's planted faults 1 to 21; AC-25 to AC-28 the
  spec check's F-2 to F-6 and `declare`; AC-29 to AC-32 run the lock workflow's own script on small repositories.
- `support/pins/pins.mjs`: the checker (node built-ins and git only). Commands: check, ledger, declare, own-pr-only, diff, iam.
- `support/pins/fixture.ts`: small git repositories with hr-portal's paths, and a fake permission check.
- `support/pins/watched.json`: the watched files (decision 2) and the IAM folders.
- `allow/README.md`: how a card writes its declaration.
- `.github/workflows/pepla-web.yml`: job "Pins (changes declared exactly)", whole history, runs this file with PINS_JOB=1;
  "Acceptance tests (no backend)" fails unless it passed.

## How it runs
In CI only in the Pins job (`PINS_JOB=1`): the shards skip this file. Locally: `npm run e2e:acceptance -- pins.spec.ts
--project=desktop-1280` from pepla-web/ with `E2E_BASE_URL=http://localhost:1` (no app is served). About 30 seconds, plus
about 10 seconds for AC-1 (two runs of the permission check).

## Decisions taken while writing the tests (logged in process/PIPELINE-DECISIONS.md, 12 Dec, LOCK-PINS)
- T-PINS.1 The cut-over is not a fixed sha: it is the first first-parent commit on develop that has `support/pins/watched.json`
  (the merge that brings this lock in). The "one IAM snapshot at the cut-over" is read from git at that commit, so it cannot
  drift and needs no file.
- T-PINS.2 The whole `support/pins/` folder (not only watched.json), `allow/README.md` and `allow/ledger-*.json` change only
  under `pins` / `pins.<n>`.
- T-PINS.3 Whole or nothing: a pull request carries all of an active declaration or none of it. A declaration that came in an
  earlier merge (its lock landed first) may be carried by a later pull request or not at all; one that the build never carries
  stays active (leftover L-1).
- T-PINS.4 Permission lines: only new "could not judge" and "accepted" lines are declared; removed lines of any kind need
  nothing; the five line-backed counts must move exactly as their lines; "functions read", "calls found" and "allowed" may move
  (an allowed call is backed by a role line, which is declared under `iam`).
- T-PINS.5 An IAM owner is "<folder>/<type>.<label>" (data "data.<type>.<label>", locals "locals.<name>", modules
  "module.<label>"); the declaration's `role` field holds that key.
- T-PINS.6 The watched set is the ten files plus their direct relative imports under lambda/shared/ at the start: 26 files on
  b871a4d (16 shared files, not the six the spec named as examples), among them recruitment-stages, departments, last-heard,
  modules, roles and people-mirror. A card that edits one of them writes a declaration.

- T-PINS.7 `.github/workflows/acceptance-lock.yml` itself now changes only under a `lock-check*` lock (before, any accepted
  card lock could change it). Same reason as the spec check's F-5: a pull request must not be able to switch the checks off.

## Builder
There is nothing to build: the lock is the change. The pull request merges `acceptance-lock/lock-check-pins` first (its own
PR, so develop's lock check knows the new rules), then `acceptance-lock/pins`.
