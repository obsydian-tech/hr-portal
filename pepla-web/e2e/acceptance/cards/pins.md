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

## NH-415: pins check speed-up (lock pins.1)

Spec: /mnt/project-files/specs/NH-415.md (spec checks NH-415-spec-check.md and -r2.md). Decisions D1-D6 taken as recommended:
a trusted permission-result cache (O3+O4+O5+O6), written by the nightly run and a `pins-cache` job on develop pushes,
`actions: read` for the Pins job and the shards, one spot check per run, no shard-shared result, lock `pins.1`.

Tests: `pins-speed.spec.ts` (AC-1 to AC-17, one test each, run once at 1280 in the Pins job) and `support/pins/speed.ts`.
They call the checker as a program, plus the names below. The builder keeps these names and shapes:
- `support/pins/pins.mjs` exports `moveScratch(root, dir, rev)` (throws unless the checkout is exactly `rev`, nothing left over).
  `PINS_PERM_CACHE=<file>` makes the ledger use cached results; `check` and `declare` always run their own two fresh.
  A spot-check mismatch is a problem holding "cached permission result does not match" and the merge's first 9 characters.
  The spot check re-runs the cached entry at index `GITHUB_RUN_ID` mod (the number of cached entries the walk used, in walk
  order), so different run ids re-run different entries.
  A shallow history that cannot be deepened stops `ledger` and `check` with "history is shallow" (non-zero exit).
- `support/pins/perm-cache.mjs`: `write --root R --head SHA --out FILE [--json]` (walks the ledger cold once, recomputes every
  entry and never copies one; `--json` also prints the ledger's answer exactly as `pins.mjs ledger --json --head SHA` does);
  `fetch --out FILE [--root R]` (reads `GITHUB_API_URL`, `GH_TOKEN` or `GITHUB_TOKEN`, and `GITHUB_REPOSITORY`; lists runs
  through `/repos/<repo>/actions/workflows/pepla-web.yml/runs`, then each run's `/actions/runs/<id>/artifacts`; takes the run
  `pickTrustedRun` picks, downloads its one `pins-perm-cache` zip from `archive_download_url` and writes the file in it; with no
  trusted run or a file that is not a cache it writes nothing and exits 0; `origin` of R must hold develop); exports `pickTrustedRun(runs, artifacts, developFirstParent, repo)` returning `{ run, reason }`
  (run null when refused), `readCache(path)` (entries, or null when missing, cut short, or the checksum is wrong) and
  `writeCache(path, entries)`, entries `{ tree, script, python, args, format, output }`; the file is text in which each
  output appears as a JSON string.
- Counting: Python (permission-check runs) and git processes are counted by a PATH stand-in, so the checker must run
  `git` and `python3` from PATH.

Until landed (the start does not hold `pins-speed.spec.ts`): AC-1, AC-4, AC-5, AC-14 and the old-versus-new halves of AC-2,
AC-9, AC-12, AC-15. Every PR: the rest. `PINS_SPEED_TIMEOUT_SCALE` only lengthens the tests' own time limits on a slow local
machine; CI never sets it.

## NH-420: pins cache fetch, time limits, paging and shard skip (lock pins.3)

Spec: /mnt/project-files/onboarding-cards/specs/NH-420.md (spec check rounds 1 and 2). Decisions D1 to D5 taken as recommended:
time limits on every request and on the whole fetch, up to 3 pages of runs read and said, fetch only on shards that run the
pins check (chosen in `perm-cache.mjs`), no install-script change (D4), tests in a new file run in the Pins job. Lock `pins.3`.

Tests: `pins-fetch.spec.ts` (AC-1 to AC-9, one test each, run once at 1280 in the Pins job, skipped in CI outside it) and
`support/pins/fetch-stand-in.ts` (a stand-in for GitHub's API on 127.0.0.1 that pages, hangs and stalls, and a git server that
never answers). They run `perm-cache.mjs fetch` as a program. The builder keeps this interface:
- `fetch --out FILE [--root R] [--specs "<files>"]`. With `--specs`, split on spaces, paths relative to the working folder: when
  the list is not empty, every file reads, and none holds `pins-check` or `pins.mjs`, it prints a line with "skipped" and exits 0
  before any git command or web request. Anything unsure fetches.
- `PINS_FETCH_REQUEST_MS` (default 30 s) limits each web request, body included; `PINS_FETCH_TOTAL_MS` (default 120 s) limits
  the whole fetch, `git fetch` included. A limit hit writes no file, prints a line naming the time limit and "stays cold", and
  exits 0. A `content-length` over 64 MB is refused as "too big" before the body is read. A deepen that does not finish says
  develop's history is not known, and no API request follows. The workflow never sets the two variables.
- The run list is read with `?page=N` (per_page 100, newest first), at most 3 pages. Reading stops at the first trusted run,
  after a page shorter than 100, or after a page holding a run older than 14 days by `created_at` (a missing or unreadable date
  is not old). Age never refuses a run and never cuts a page. The trust rules (`refuseRun`, `pickTrustedRun`) are the same on
  every page. With no trusted run, the line gives the number of runs and pages read and why reading stopped ("older runs not
  read" for the cap; the 14-day age for the age stop).
- `refuseRun`, `pickTrustedRun`, `readCache` and `writeCache` keep their names, arguments and answers.
- Workflow: the shard's fetch passes `--specs` fed from `matrix.specs`; the Pins job's fetch has none; ` pins-fetch.spec.ts` is
  appended to the Pins job's test command. Both fetches stay before `npm ci`.

AC-9 is judged only on a change that carries `pins-fetch.spec.ts`; after the merge it returns with a note.

## NH-379: pins.5, one exact Marketplace warning may be declared (lock pins.5)

Spec: /mnt/project-files/onboarding-cards/specs/NH-379.md, D-379.17 and section 10 (Q-379.9 option a, taken by recommendation
22 Dec; Iggie can change it). NH-379 step A's new role may call the model but lacks `aws-marketplace:ViewSubscriptions` and
`Subscribe`, so the permission check prints a warning line that no card could declare. This lock lets a card declare that one
line, character for character, as it already can a "could not judge" or "accepted" line. It gives no right to anyone.

Tests: `pins-warning.spec.ts` (AC-1 to AC-8, one test each, run once at 1280 in the Pins job, skipped in CI outside it). They run
`pins.mjs` as a program on the fixture repositories of `support/pins/fixture.ts` (unchanged). The lock carries its own build,
as every pins lock does (`support/pins/` changes only under a pins lock):
- `support/pins/pins.mjs`: `MARKETPLACE_TEXT` (the permission check's own words), `MARKETPLACE_WARNING` (the whole printed line:
  `warning <function> <bedrock:InvokeModel | bedrock:InvokeModelWithResponseStream> - <MARKETPLACE_TEXT>`, nothing more) and
  `declarable(kind, line)`, used by the allow-file check, the pull request check and `declare`. `DECLARABLE` is unchanged.
- `allow/README.md`: the rule now names the one warning that can be declared.
- `.github/workflows/pepla-web.yml`: the Pins job's test command also runs `pins-warning.spec.ts`.

Decisions taken while writing the tests (logged in process/PIPELINE-DECISIONS.md, 23 Dec, pins.5):
- T-PINS5.1 Only the two model actions the permission check knows (`MODEL_ACTIONS`) may carry the warning; the same text on any
  other action, with a resource, or with more words after it, is still refused.
- T-PINS5.2 The function name is one word with no spaces, as the permission check prints it.
- T-PINS5.3 No older test changes. `pins.spec.ts` AC-20 still holds (its fixture warning has another text).

Leftover: L-376A.1 (two new lines with the same text) is unchanged; NH-379's writer brings such a pair to the coordinator.

## NH-545: pins.7, a permission line printed more than once is declared as often (lock pins.7)

Closes leftover L-376A.1. NH-545 step A's `phoneHr` reuses the web's shared reads. The permission check prints one line for each place
in the code, and for one function several of those have the same words (ten `dynamodb:Query - name not readable`). Until now an allow
file could not list a line twice, and each printed copy counted as a hit, so such a card could never pass. Earlier cards kept one
place in the code per kind of call; that cannot be done with shared code that is not theirs to change.

- `support/pins/pins.mjs`: the "listed twice" refusal is gone for `permission_lines` only (files and iam keep it), and a declaration
  carries each line exactly as often as it lists it. One too many printed: "declared N times and printed more often". One too few:
  "carries x of the y declared lines", as before.
- No other rule moves: two cards may still not declare the same line, and MISSING, KEY MISSING and other warnings stay refused.
- Allow files that are there today list no line twice, so nothing already declared changes meaning.
- Tests: `pins-warning.spec.ts` AC-9 to AC-11, in the Pins job.
