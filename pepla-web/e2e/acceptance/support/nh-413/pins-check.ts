import { spawnSync } from 'node:child_process';
import { mkdirSync, rmSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { test } from '@playwright/test';

/**
 * NH-413 (child lock nh-413): the pins check, run from inside a locked test, with time for a busy shard.
 *
 * Older locked tests run `pins.mjs check` with 180 or 240 seconds: nh-370 AC-10, nh-371 AC-14, nh-372 AC-11 and nh-373 AC-13 use
 * this helper (lock nh-413). nh-371-daily AC-21 does the same with 180 seconds; it is left to a later child lock because NH-408's
 * lock (nh-371-daily.2) changes that file and is not in develop yet (rule 3: one lock per locked file at a time).
 *
 * The check walks every develop merge since the pins cut-over, so it takes longer with every merge (38 merges took about 2 min
 * 20 s on a quiet machine on 17 Dec), and on a shard with 4 workers it went past the limit: spawnSync stopped it, the status
 * was null and the test failed on time alone (PR 812, shard 4 twice, shard 6 once).
 *
 * This helper deepens a one-commit checkout one worker at a time (deepen), gives the check PINS_LIMIT_MS and adds that time (and
 * the time to deepen) to the running test, so the test's own limit is never the shorter one. What is judged does not change: the
 * status must be 0, as before. A run that is stopped for time is still a failure, and its message now says that it ran out of time.
 */
export const PINS_LIMIT_MS = 20 * 60_000;
/** A shard checks out one commit deep; the check reads the pull request's start from the history. */
export const UNSHALLOW_LIMIT_MS = 5 * 60_000;

export interface PinsRun {
  /** The exit status: 0 only when every guarded change is declared exactly. null when the run was stopped. */
  status: number | null;
  /** stdout then stderr. */
  output: string;
  /** True when the run was stopped because it went past PINS_LIMIT_MS. */
  timedOut: boolean;
  ms: number;
}

export function runPinsCheck(repo: string, limitMs = PINS_LIMIT_MS): PinsRun {
  const info = test.info();
  if (info.timeout > 0) info.setTimeout(info.timeout + UNSHALLOW_LIMIT_MS + limitMs);
  deepen(repo);
  const started = Date.now();
  const r = spawnSync(process.execPath, [join(repo, 'pepla-web', 'e2e', 'acceptance', 'support', 'pins', 'pins.mjs'), 'check', '--root', repo], {
    cwd: repo, encoding: 'utf8', timeout: limitMs, maxBuffer: 64 * 1024 * 1024,
  });
  const ms = Date.now() - started;
  const timedOut = r.status === null && ((r.error as { code?: string } | undefined)?.code === 'ETIMEDOUT' || r.signal === 'SIGTERM');
  return { status: r.status, output: `${r.stdout ?? ''}${r.stderr ?? ''}`, timedOut, ms };
}

const isShallow = (repo: string) => spawnSync('git', ['rev-parse', '--is-shallow-repository'], { cwd: repo, encoding: 'utf8' }).stdout?.trim() === 'true';
const pause = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/**
 * Deepens a one-commit checkout once, one worker at a time. Two tests that fetch --unshallow together trip over git's shallow
 * file: one fetch fails and that test's check ran on a shallow history (seen 17 Dec on a one-commit clone: "no start").
 * The first worker takes a lock folder in the git folder and fetches; the others wait until the history is whole. A lock left
 * by a stopped worker is taken over after UNSHALLOW_LIMIT_MS. If the history is still shallow at the end, the pins check fails
 * as before (it never passes without a start), so nothing here can turn a red into a green.
 */
export function deepen(repo: string): void {
  if (!isShallow(repo)) return;
  const gitDir = resolve(repo, spawnSync('git', ['rev-parse', '--git-common-dir'], { cwd: repo, encoding: 'utf8' }).stdout.trim());
  const lock = join(gitDir, 'nh-413-unshallow.lock');
  const until = Date.now() + UNSHALLOW_LIMIT_MS;
  while (isShallow(repo) && Date.now() < until) {
    let mine = false;
    try { mkdirSync(lock); mine = true; } catch {
      try { if (Date.now() - statSync(lock).mtimeMs > UNSHALLOW_LIMIT_MS) rmSync(lock, { recursive: true, force: true }); } catch { /* gone */ }
    }
    if (!mine) { pause(1000); continue; }
    try {
      if (isShallow(repo)) spawnSync('git', ['fetch', '--quiet', '--unshallow', '--no-tags', 'origin'], { cwd: repo, encoding: 'utf8', timeout: Math.max(1000, until - Date.now()) });
    } finally { rmSync(lock, { recursive: true, force: true }); }
  }
}

/** The message the tests show: the end of the output, and the time when the run was stopped for time. */
export function pinsMessage(run: PinsRun, tail = 600): string {
  return `pins.mjs check passes (${run.output.slice(-tail)}${run.timedOut ? ` [stopped after ${Math.round(run.ms / 1000)} s: past the ${Math.round(PINS_LIMIT_MS / 1000)} s limit]` : ''})`;
}
