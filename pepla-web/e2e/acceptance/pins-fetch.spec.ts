import { expect, test } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  CACHE_TOOL, REPO_NAME, RUNS_PATH, StandInRun, cloneOf, daysAgo, developRepo, fetchEnv, gitOut, isShallow, put, removeTmp, run,
  runFetch, silentGitServer, standIn, storedZip, tmpDir, untrustedRuns,
} from './support/pins/fetch-stand-in';

/**
 * NH-420 "Pins check, small leftovers from the speed-up" (spec specs/NH-420.md, spec check rounds 1 and 2; decisions D1 to D5 as
 * recommended: time limits, three pages read and said, fetch only on shards that run the pins check, no install-script change,
 * this new file run in the Pins job). Lock acceptance-lock/pins.3. Notes: cards/pins.md ("NH-420").
 *
 * Every test but AC-8 and AC-9 runs `perm-cache.mjs fetch` as a program against a stand-in for GitHub's API on 127.0.0.1
 * (support/pins/fetch-stand-in.ts), in a clone whose origin is a local repository holding develop. Interface used (spec D1 to D3):
 * `fetch --out FILE --root R [--specs "<files>"]`, GITHUB_API_URL, GH_TOKEN, GITHUB_REPOSITORY, PINS_FETCH_REQUEST_MS and
 * PINS_FETCH_TOTAL_MS; the run list is read page by page with `?page=N`. Time checks use limits of 1.5 to 4 s and a 20 s ceiling.
 *
 * What these tests must catch (one line per criterion, then the standing list):
 *  AC-1 a request with no time limit, or a timeout that throws, exits non-zero or leaves a file.
 *  AC-2 a body read with no limit; a size check only after the whole body is read.
 *  AC-3 per-request limits with no limit on the whole fetch.
 *  AC-4 a `git fetch` with no time limit, or a stuck deepen followed by API calls anyway.
 *  AC-5 paging that never reads page 2, or that relaxes a trust rule on later pages.
 *  AC-6 paging with no cap, a cap with no word in the log, a page 2 asked for after a short page; an age rule that refuses runs,
 *       cuts page 1, or treats a missing date as old.
 *  AC-7 a skip that still deepens or calls the API; a skip of a shard that has a caller; a rule that looks for `pins-check` only;
 *       a skip when unsure.
 *  AC-8 the shard step not passing its own spec list; the Pins job skipping its fetch; the new file not run in CI.
 *  AC-9 any change to the checker, the trust rules or a locked caller, made by this change.
 *  Standing list: 1 AC-1 to AC-8 fail on develop 84e3a44 (AC-9 is a guard on this change and passes there: see the kit);
 *  2 and 10 each passes on the writer's throw-away build and catches its planted fault; 3 no random input, limits of 1.5 to 4 s
 *  with a 20 s ceiling, the file skips in CI outside the Pins job, and the stand-in that never answers really never does;
 *  5 no fetch code here, perm-cache.mjs runs as a program; 13 one commit, lock pins.3 checked free; 14 no file text, hash or role
 *  list pinned: AC-8 reads shapes with comment lines dropped, AC-9 compares with the start and is judged only on this change.
 *  Lines 4, 6 to 9, 11 and 12 do not apply (no screen, no company data, no role, no request key, no personal numbers, no AWS, no
 *  table rows); the cache-trust part of line 6 is AC-5's control.
 */

const ON_DEV = process.env['ACCEPTANCE_TARGET'] === 'pepla-dev';
const IN_CI = !!process.env['CI'] || process.env['GITHUB_ACTIONS'] === 'true';
const SCALE = Math.max(1, Number(process.env['PINS_SPEED_TIMEOUT_SCALE'] ?? '1') || 1);
const once = (projectName: string) => {
  test.skip(ON_DEV, 'No-backend run only: it runs node and git.');
  test.skip(projectName !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
  test.skip(IN_CI && process.env['PINS_JOB'] !== '1', 'In CI these run in the Pins job, not in the acceptance shards.');
};
const limit = (ms: number) => test.setTimeout(ms * SCALE);

const ACC = 'pepla-web/e2e/acceptance';
const REPO = resolve(__dirname, '..', '..', '..');
const CEILING = 20_000;
const KILL = 25_000; // a fetch still running after this is stopped; every timed check below is at most CEILING
const SMALL = { PINS_FETCH_REQUEST_MS: '1500', PINS_FETCH_TOTAL_MS: '3000' };
const TIME_WORD = /time ?limit|timed? ?out/i;
const COLD = /stays cold/i;

test.afterAll(() => removeTmp());

// ---------------------------------------------------------------- shared set-up

async function cacheModule(): Promise<any | null> {
  if (!existsSync(CACHE_TOOL)) return null;
  return import(pathToFileURL(CACHE_TOOL).href);
}

/** develop, a clone of it, and an honest cache file served as develop's trusted run's one pins-perm-cache artifact. */
async function setUp(shallow = false) {
  const mod = await cacheModule();
  expect(mod, 'perm-cache.mjs exists').not.toBeNull();
  const dev = developRepo();
  const root = cloneOf(dev.dir, shallow);
  const entries = [1, 2].map((n) => ({ tree: `${n}`.repeat(40), script: 'a'.repeat(40), python: '3.12.0', args: ['--mode', 'report'], format: mod.FORMAT, output: `line ${n}\n` }));
  const path = join(mkdtempSync(join(tmpDir(), 'honest-')), 'perm-cache.txt');
  mod.writeCache(path, entries);
  const honest = mod.readCache(path);
  expect(honest, 'control: the honest cache reads back').toEqual(entries);
  const forgedPath = join(mkdtempSync(join(tmpDir(), 'forged-')), 'perm-cache.txt');
  mod.writeCache(forgedPath, entries.map((e) => ({ ...e, output: '' })));
  const zip = storedZip('perm-cache.txt', readFileSync(path));
  const forgedZip = storedZip('perm-cache.txt', readFileSync(forgedPath));
  const art = (z = zip) => ({ name: 'pins-perm-cache', zip: z });
  /** develop's own trusted run: a push or schedule run at a commit on develop's first parent, with one pins-perm-cache artifact. */
  const trusted = (over: Record<string, unknown> = {}): StandInRun => ({ run: run(dev.parent, { event: 'push', ...over }), artifacts: [art()] });
  return { mod, dev, root, honest, zip, forgedZip, art, trusted };
}
type SetUp = Awaited<ReturnType<typeof setUp>>;

const said = (r: { out: string; err: string }) => `${r.out}${r.err}`.trim().slice(0, 1500);
function cold(r: { status: number | null; file: boolean; out: string; err: string }, how: string) {
  expect.soft([r.status, r.file], `${how}: exit 0 and no file written\n${said(r)}`).toEqual([0, false]);
}
function honest(s: SetUp, r: { status: number | null; file: boolean; outPath: string; out: string; err: string }, how: string) {
  expect.soft(r.status, `${how}: exit 0\n${said(r)}`).toBe(0);
  expect.soft(r.file ? s.mod.readCache(r.outPath) : null, `${how}: the file written is the trusted run's honest cache\n${said(r)}`).toEqual(s.honest);
}
function inTime(r: { ms: number; killed: boolean }, ceiling: number, how: string) {
  expect.soft(!r.killed && r.ms <= ceiling, `${how}: the fetch ends within ${ceiling} ms (took ${r.ms} ms${r.killed ? ', and was stopped' : ''})`).toBe(true);
}

// ---------------------------------------------------------------- the workflow, read as steps (comment lines dropped)

function workflow() {
  const wf = readFileSync(join(REPO, '.github/workflows/pepla-web.yml'), 'utf8').split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
  const jobs = new Map<string, string>();
  const body = /\njobs:\n([\s\S]*)$/.exec(wf)?.[1] ?? '';
  const parts = body.split(/\n(?= {2}[A-Za-z0-9_-]+:\s*$)/m);
  for (const p of parts) {
    const m = /^\s*([A-Za-z0-9_-]+):\s*\n/.exec(`${p}\n`.replace(/^\n+/, ''));
    if (m) jobs.set(m[1], p);
  }
  const steps = (job: string): string[] => {
    const j = jobs.get(job) ?? '';
    const i = j.search(/\n {4}steps:\s*\n/);
    if (i < 0) return [];
    return j.slice(i).split(/\n(?= {6}- )/).slice(1);
  };
  const firstNpm = (job: string) => { const i = steps(job).findIndex((s) => /(^|\s|run:\s*)npm (ci|install)\b/.test(s)); return i < 0 ? Infinity : i; };
  return { jobs, steps, firstNpm };
}
/** The value given to --specs in a step, or null; a $VAR is resolved through the step's own env. */
function specsSource(step: string): string | null {
  const m = /--specs(?:=|\s+)("[^"]*"|'[^']*'|\$\{\{[^}]*\}\}|\S+)/.exec(step);
  if (!m) return null;
  const v = m[1].replace(/^["']|["']$/g, '').trim();
  const ref = /^\$\{?([A-Za-z_][A-Za-z0-9_]*)\}?$/.exec(v);
  if (!ref) return v;
  const env = new RegExp(`\\n\\s+${ref[1]}:\\s*(.+)`).exec(step);
  return env ? env[1].replace(/^["']|["']$/g, '').trim() : `$${ref[1]} (not set in the step)`;
}

// ---------------------------------------------------------------- AC-9 helpers: the start, and its perm-cache.mjs

function startOf(): string {
  if (process.env['GITHUB_ACTIONS'] === 'true' && process.env['GITHUB_EVENT_NAME'] === 'pull_request') return gitOut(REPO, 'rev-parse', 'HEAD^1');
  for (const ref of ['origin/develop', 'develop']) {
    const r = spawnSync('git', ['merge-base', 'HEAD', ref], { cwd: REPO, encoding: 'utf8' });
    if (r.status === 0 && r.stdout.trim()) return r.stdout.trim();
  }
  throw new Error('no start: neither origin/develop nor develop is known');
}

test.describe('NH-420 · the pins cache fetch has time limits, reads up to three pages, and skips shards that do not need it', () => {
  test('AC-1 Hung request: a run list that never answers ends the fetch within 20 s on its request limit, exit 0, no file, "stays cold"; the same stand-in answering at once gives the honest cache', async ({}, ti) => {
    once(ti.project.name);
    limit(90_000);
    const s = await setUp();
    const hung = await standIn([[s.trusted()]], { hangRuns: true });
    try {
      const r = await runFetch(s.root, fetchEnv(hung.url, SMALL), { killMs: KILL });
      console.log(`AC-1 hung: exit ${r.status} in ${r.ms} ms; ${said(r)}`);
      expect.soft(hung.seen.some((x) => x.startsWith(RUNS_PATH)), 'control: the fetch asked for the run list').toBe(true);
      inTime(r, CEILING, 'a run list that never answers');
      cold(r, 'a run list that never answers');
      expect.soft(r.out, 'the line names a time limit').toMatch(TIME_WORD);
      expect.soft(r.out, 'the line says the run stays cold').toMatch(COLD);
    } finally { await hung.close(); }
    const ok = await standIn([[s.trusted()]]);
    try {
      const r = await runFetch(s.root, fetchEnv(ok.url, SMALL), { killMs: KILL });
      honest(s, r, 'control: the same stand-in answering at once');
    } finally { await ok.close(); }
  });

  test('AC-2 Stalled download: a download that stops after its headers and part of the body ends on the time limit (exit 0, no file, "stays cold"); a content-length over 64 MB is refused as "too big" without waiting for any limit', async ({}, ti) => {
    once(ti.project.name);
    limit(120_000);
    const s = await setUp();
    const stalled = await standIn([[{ run: s.trusted().run, artifacts: [{ ...s.art(), stall: { send: Math.floor(s.zip.length / 2) } }] }]]);
    try {
      const r = await runFetch(s.root, fetchEnv(stalled.url, SMALL), { killMs: KILL });
      console.log(`AC-2 stalled: exit ${r.status} in ${r.ms} ms; ${said(r)}`);
      expect.soft(stalled.seen.some((x) => x.startsWith('/download/')), 'control: the fetch started the download').toBe(true);
      inTime(r, CEILING, 'a download that stalls');
      cold(r, 'a download that stalls');
      expect.soft(r.out, 'the line names a time limit').toMatch(TIME_WORD);
      expect.soft(r.out, 'the line says the run stays cold').toMatch(COLD);
    } finally { await stalled.close(); }
    // No PINS_FETCH_* limit here: the default request limit (30 s) is above the 20 s ceiling, so only a check of the announced
    // length, before the body is read, ends this run in time.
    const big = await standIn([[{ run: s.trusted().run, artifacts: [{ ...s.art(), stall: { length: 64 * 1024 * 1024 + 1, send: 1024 } }] }]]);
    try {
      const r = await runFetch(s.root, fetchEnv(big.url), { killMs: KILL });
      console.log(`AC-2 too big: exit ${r.status} in ${r.ms} ms; ${said(r)}`);
      expect.soft(big.seen.some((x) => x.startsWith('/download/')), 'control: the fetch started the download').toBe(true);
      inTime(r, CEILING, 'a download announcing more than 64 MB, then stalling, with the default limits');
      cold(r, 'a download announcing more than 64 MB');
      expect.soft(r.out, 'the line says the download is too big').toMatch(/too big/i);
    } finally { await big.close(); }
    const ok = await standIn([[s.trusted()]]);
    try {
      honest(s, await runFetch(s.root, fetchEnv(ok.url, SMALL), { killMs: KILL }), 'control: the same download sent whole');
    } finally { await ok.close(); }
  });

  test('AC-3 Whole-fetch limit: when every answer comes just under the request limit, PINS_FETCH_TOTAL_MS ends the fetch within that limit plus 5 s, exit 0, no file', async ({}, ti) => {
    once(ti.project.name);
    limit(90_000);
    const s = await setUp();
    // Ten develop runs that pass every rule but carry no pins-perm-cache artifact, then the trusted run: about 13 answers of 1 s each.
    const noCache = Array.from({ length: 10 }, (): StandInRun => ({ run: run(s.dev.parent, { event: 'push' }), artifacts: [{ name: 'acceptance-spec-seconds', zip: storedZip('s.json', Buffer.from('{}\n')) }] }));
    const total = 4000;
    const slow = await standIn([[...noCache, s.trusted()]], { delayMs: 1000 });
    try {
      const r = await runFetch(s.root, fetchEnv(slow.url, { PINS_FETCH_REQUEST_MS: '1500', PINS_FETCH_TOTAL_MS: String(total) }), { killMs: KILL });
      console.log(`AC-3: exit ${r.status} in ${r.ms} ms after ${slow.seen.length} requests; ${said(r)}`);
      expect.soft(slow.seen.length, 'control: more than one answer arrived before the end (no single request hit its own limit first)').toBeGreaterThan(1);
      inTime(r, total + 5000, `answers 1 s apart, a whole-fetch limit of ${total} ms`);
      cold(r, 'the whole-fetch limit hit');
    } finally { await slow.close(); }
    const ok = await standIn([[...noCache, s.trusted()]]);
    try {
      honest(s, await runFetch(s.root, fetchEnv(ok.url, { PINS_FETCH_REQUEST_MS: '1500', PINS_FETCH_TOTAL_MS: String(total) }), { killMs: KILL }), 'control: the same runs answered at once');
    } finally { await ok.close(); }
  });

  test('AC-4 Stuck deepen: a shallow clone whose origin never answers ends the fetch within 20 s, exit 0, no file, no request to the API, and the line says develop\'s history is not known', async ({}, ti) => {
    once(ti.project.name);
    limit(90_000);
    const s = await setUp(true);
    expect(isShallow(s.root), 'control: the clone is shallow').toBe(true);
    const silent = await silentGitServer();
    gitOut(s.root, 'remote', 'set-url', 'origin', silent.url);
    const api = await standIn([[s.trusted({ head_sha: s.dev.head })]]);
    try {
      const r = await runFetch(s.root, fetchEnv(api.url, SMALL), { killMs: KILL });
      console.log(`AC-4: exit ${r.status} in ${r.ms} ms; git server hit ${silent.hits()} times; API asked ${api.seen.length} times; ${said(r)}`);
      expect.soft(silent.hits(), 'control: git asked the origin that never answers').toBeGreaterThan(0);
      inTime(r, CEILING, 'a deepen that never ends');
      cold(r, 'a deepen that never ends');
      expect.soft(api.seen, 'no request reaches the API after a stuck deepen').toEqual([]);
      expect.soft(r.out, 'the line says develop\'s history is not known').toMatch(/history[^\n]*not known/i);
    } finally { await api.close(); await silent.close(); }
  });

  test('AC-5 Paging: 100 untrusted runs on page 1 and develop\'s push run on page 2 give that run\'s cache, past untrusted runs carrying a cache on page 2; a page 2 holding only a pull_request run with a pins-perm-cache artifact gives no file', async ({}, ti) => {
    once(ti.project.name);
    limit(90_000);
    const s = await setUp();
    const page1 = untrustedRuns(s.dev.parent, 100);
    // Newer than the trusted run on page 2, each refused by one rule, each serving a forged cache.
    const traps: StandInRun[] = [
      { run: run(s.dev.parent, { event: 'pull_request' }), artifacts: [s.art(s.forgedZip)] },
      { run: run(s.dev.parent, { event: 'workflow_dispatch' }), artifacts: [s.art(s.forgedZip)] },
      { run: run(s.dev.parent, { head_branch: 'feature/other', event: 'push' }), artifacts: [s.art(s.forgedZip)] },
      { run: run(s.dev.parent, { event: 'push', head_repository: { full_name: 'someone/hr-portal' } }), artifacts: [s.art(s.forgedZip)] },
      { run: run(s.dev.parent, { event: 'push' }), artifacts: [s.art(s.forgedZip), s.art(s.forgedZip)] },
      { run: run('f'.repeat(40), { event: 'push' }), artifacts: [s.art(s.forgedZip)] },
    ];
    const a = await standIn([page1, [...traps, s.trusted()]]);
    try {
      const r = await runFetch(s.root, fetchEnv(a.url), { killMs: KILL });
      console.log(`AC-5 page 2: exit ${r.status}; pages asked ${a.pagesAsked().join(',')}; ${said(r)}`);
      expect.soft(a.pagesAsked(), 'page 2 of the run list is asked for').toContain(2);
      honest(s, r, 'develop\'s push run on page 2, after a pull_request, dispatch, other-branch, fork, two-artifact and off-history run');
    } finally { await a.close(); }
    const b = await standIn([page1, [{ run: run(s.dev.parent, { event: 'pull_request' }), artifacts: [s.art(s.forgedZip)] }]]);
    try {
      const r = await runFetch(s.root, fetchEnv(b.url), { killMs: KILL });
      expect.soft(b.pagesAsked(), 'control: page 2 is asked for').toContain(2);
      cold(r, 'page 2 holds only a pull_request run with a pins-perm-cache artifact');
    } finally { await b.close(); }
  });

  test('AC-6 Bounded and said: at most 3 run-list pages, the line says 300 runs and that older runs were not read; no page 2 after a short page; the 14-day age stops paging but never refuses a run, never cuts page 1, and a missing date is not old', async ({}, ti) => {
    once(ti.project.name);
    limit(120_000);
    const s = await setUp();
    // (a) five full pages, none trusted
    const five = Array.from({ length: 5 }, () => untrustedRuns(s.dev.parent, 100));
    const a = await standIn(five);
    try {
      const r = await runFetch(s.root, fetchEnv(a.url), { killMs: KILL });
      console.log(`AC-6 five pages: exit ${r.status}; pages asked ${a.pagesAsked().join(',')}; ${said(r)}`);
      expect.soft([...a.pagesAsked()].sort(), 'pages 1, 2 and 3 are read, each once, and no more').toEqual([1, 2, 3]);
      cold(r, 'five full pages, none trusted');
      expect.soft(r.out, 'the line gives the number of runs read (300)').toMatch(/\b300\b/);
      expect.soft(r.out, 'the line says older runs were not read').toMatch(/older[^\n]*not read|not read[^\n]*older/i);
    } finally { await a.close(); }
    // (b) a short page 1: page 2 (which holds a trusted run) is never asked for
    const b = await standIn([untrustedRuns(s.dev.parent, 40), [s.trusted()]]);
    try {
      const r = await runFetch(s.root, fetchEnv(b.url), { killMs: KILL });
      expect.soft(b.pagesAsked(), 'control: page 1 is asked for').toContain(1);
      expect.soft(b.pagesAsked().filter((p) => p !== 1), 'no page 2 after a page of 40 runs').toEqual([]);
      cold(r, 'a short page 1 with no trusted run');
    } finally { await b.close(); }
    // (c) age stop: page 2's first run is 15 days old, so page 3 (which holds a trusted run) is never asked for
    const c = await standIn([untrustedRuns(s.dev.parent, 100), [...untrustedRuns(s.dev.parent, 1, { created_at: daysAgo(15) }), ...untrustedRuns(s.dev.parent, 99, { created_at: daysAgo(15.5) })], [s.trusted()]]);
    try {
      const r = await runFetch(s.root, fetchEnv(c.url), { killMs: KILL });
      console.log(`AC-6 age stop: exit ${r.status}; pages asked ${c.pagesAsked().join(',')}; ${said(r)}`);
      expect.soft(c.pagesAsked(), 'control: page 2 is read').toContain(2);
      expect.soft(c.pagesAsked(), 'page 3 is never asked for once a run is older than 14 days').not.toContain(3);
      cold(r, 'stopped by age');
      expect.soft(r.out, 'the line names the 14-day age as the reason').toMatch(/14.?day/i);
    } finally { await c.close(); }
    // (d) age never refuses and never cuts page 1: a run with no date and a run 15 days old come first; develop's push run sits at
    // position 50, 16 days old
    const d1 = untrustedRuns(s.dev.parent, 100);
    delete (d1[0].run as Record<string, unknown>)['created_at'];
    d1[1].run['created_at'] = daysAgo(15);
    d1[49] = s.trusted({ created_at: daysAgo(16) });
    const d = await standIn([d1, untrustedRuns(s.dev.parent, 100)]);
    try {
      const r = await runFetch(s.root, fetchEnv(d.url), { killMs: KILL });
      console.log(`AC-6 age never refuses: exit ${r.status}; ${said(r)}`);
      honest(s, r, 'develop\'s push run at position 50 of page 1, 16 days old, after a run with no date and a run 15 days old');
    } finally { await d.close(); }
    // (e) a missing date is not old: page 1 is 100 untrusted runs with no date, page 2 holds develop's push run
    const e1 = untrustedRuns(s.dev.parent, 100);
    for (const x of e1) delete (x.run as Record<string, unknown>)['created_at'];
    const e = await standIn([e1, [s.trusted()]]);
    try {
      const r = await runFetch(s.root, fetchEnv(e.url), { killMs: KILL });
      expect.soft(e.pagesAsked(), 'a page of runs with no date does not stop paging').toContain(2);
      honest(s, r, 'develop\'s push run on page 2 after 100 runs with no date');
    } finally { await e.close(); }
  });

  test('AC-7 Shard skip: --specs naming only files that use neither pins-check nor pins.mjs exits 0, writes no file, says "skipped", makes no request and leaves the clone shallow; a pins-check caller, a pins.mjs caller, an empty list and a missing file all fetch', async ({}, ti) => {
    once(ti.project.name);
    limit(120_000);
    const s = await setUp(true);
    expect(isShallow(s.root), 'control: the clone is shallow').toBe(true);
    // Paths as the shard gives them: relative to the working folder (pepla-web there, the clone's root here).
    put(s.root, 'e2e/acceptance/plain-a.spec.ts', "import { expect, test } from '@playwright/test';\ntest('a', async () => { expect(1).toBe(1); });\n");
    put(s.root, 'e2e/acceptance/plain-b.spec.ts', "import { test } from '@playwright/test';\nimport { AUTH } from './support/pins/fixture';\ntest('b', async () => { void AUTH; });\n");
    put(s.root, 'e2e/acceptance/caller-check.spec.ts', "import { test } from '@playwright/test';\nimport { runPinsCheck } from './support/nh-413/pins-check';\ntest('c', async () => { void runPinsCheck; });\n");
    put(s.root, 'e2e/acceptance/caller-direct.spec.ts', "import { spawnSync } from 'node:child_process';\nimport { test } from '@playwright/test';\ntest('d', async () => { spawnSync('node', ['e2e/acceptance/support/pins/pins.mjs', 'check', '--root', '..']); });\n");
    const plain = 'e2e/acceptance/plain-a.spec.ts e2e/acceptance/plain-b.spec.ts';
    const api = await standIn([[s.trusted({ head_sha: s.dev.head })]]);
    try {
      const r = await runFetch(s.root, fetchEnv(api.url), { extra: ['--specs', plain], killMs: KILL });
      console.log(`AC-7 skip: exit ${r.status} in ${r.ms} ms; API asked ${api.seen.length} times; ${said(r)}`);
      cold(r, 'two specs that use neither pins-check nor pins.mjs');
      expect.soft(r.out, 'the line says the fetch was skipped').toMatch(/skipped/i);
      expect.soft(api.seen, 'a skipped fetch makes no request').toEqual([]);
      expect.soft(isShallow(s.root), 'a skipped fetch leaves the clone shallow (no deepen)').toBe(true);
      const controls: [string, string][] = [
        ['a spec that imports ./support/nh-413/pins-check', 'e2e/acceptance/plain-a.spec.ts e2e/acceptance/caller-check.spec.ts'],
        ['a spec that runs support/pins/pins.mjs and never names pins-check', 'e2e/acceptance/plain-b.spec.ts e2e/acceptance/caller-direct.spec.ts'],
        ['an empty --specs ""', ''],
        ['a listed spec file that does not exist', 'e2e/acceptance/plain-a.spec.ts e2e/acceptance/no-such.spec.ts'],
      ];
      for (const [what, specs] of controls) {
        const before = api.seen.length;
        const c = await runFetch(s.root, fetchEnv(api.url), { extra: ['--specs', specs], killMs: KILL });
        expect.soft(api.seen.length, `${what}: the fetch asks the API`).toBeGreaterThan(before);
        honest(s, c, `${what}: fetches`);
      }
    } finally { await api.close(); }
  });

  test('AC-8 Wiring: the shard\'s fetch passes --specs fed from matrix.specs and still comes before npm; the Pins job\'s fetch has no --specs and comes before npm; the Pins job\'s test command names pins-fetch.spec.ts', async ({}, ti) => {
    once(ti.project.name);
    const { jobs, steps, firstNpm } = workflow();
    expect(jobs.has('acceptance-shard') && jobs.has('pins'), 'control: the workflow has the acceptance-shard and pins jobs').toBe(true);
    const shard = steps('acceptance-shard');
    const sf = shard.findIndex((x) => /perm-cache\.mjs fetch\b/.test(x));
    expect.soft(sf >= 0 && sf < firstNpm('acceptance-shard'), 'acceptance-shard: the cache fetch comes before any npm step').toBe(true);
    const src = sf >= 0 ? specsSource(shard[sf]) : null;
    expect.soft(src ?? '(no --specs)', 'acceptance-shard: the fetch passes --specs fed from the shard\'s own matrix.specs').toMatch(/^\$\{\{\s*matrix\.specs\s*\}\}$/);
    const pins = steps('pins');
    const pf = pins.findIndex((x) => /perm-cache\.mjs fetch\b/.test(x));
    expect.soft(pf >= 0 && pf < firstNpm('pins'), 'pins: the cache fetch is still there and comes before any npm step').toBe(true);
    expect.soft(pf >= 0 ? specsSource(pins[pf]) : 'no fetch', 'pins: the fetch has no --specs (it always fetches)').toBeNull();
    const t = pins.find((x) => /npm run e2e:acceptance\b/.test(x)) ?? '';
    const cmd = /npm run e2e:acceptance\b[^\n]*/.exec(t)?.[0] ?? '';
    expect.soft(cmd.split(/\s+/), `pins: the test command runs pins-fetch.spec.ts ("${cmd}")`).toContain('pins-fetch.spec.ts');
  });

  test('AC-9 Same answer: a change that carries pins-fetch.spec.ts leaves the checker, the locked callers and their support alone, and keeps refuseRun, pickTrustedRun, readCache and writeCache with their names, shapes and trust answers', async ({}, ti) => {
    once(ti.project.name);
    limit(60_000);
    const start = startOf();
    const changed = gitOut(REPO, 'diff', '--name-only', '-z', start, 'HEAD').split('\0').filter(Boolean);
    if (!changed.includes(`${ACC}/pins-fetch.spec.ts`)) {
      test.info().annotations.push({ type: 'note', description: `The change ${start.slice(0, 9)}..HEAD does not carry pins-fetch.spec.ts (NH-420 has merged): AC-9 was judged on its own pull request.` });
      return;
    }
    const keep = [
      'support/pins/pins.mjs', 'support/pins/watched.json', 'pins.spec.ts', 'pins-speed.spec.ts', 'support/pins/speed.ts', 'support/pins/fixture.ts', 'support/nh-413/pins-check.ts',
      'nh-370.spec.ts', 'nh-371.spec.ts', 'nh-371-daily.spec.ts', 'nh-372.spec.ts', 'nh-373.spec.ts', 'nh-374.spec.ts', 'nh-375.spec.ts', 'nh-376.spec.ts', 'nh-397.spec.ts',
      'nh-385.spec.ts', 'nh-390.spec.ts', 'nh-391.spec.ts', 'nh-393.spec.ts', 'nh-394.spec.ts', 'nh-406.spec.ts',
    ].map((f) => `${ACC}/${f}`);
    expect.soft(changed.filter((f) => keep.includes(f)), 'none of the checker, its support or the locked callers is in this change').toEqual([]);
    // The start's own perm-cache.mjs, beside this tree's.
    const oldDir = mkdtempSync(join(tmpDir(), 'old-'));
    const show = spawnSync('git', ['show', `${start}:${ACC}/support/pins/perm-cache.mjs`], { cwd: REPO, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    expect(show.status, 'control: the start has perm-cache.mjs').toBe(0);
    writeFileSync(join(oldDir, 'perm-cache.mjs'), show.stdout);
    const oldM = await import(pathToFileURL(join(oldDir, 'perm-cache.mjs')).href);
    const newM = await cacheModule();
    expect(newM, 'perm-cache.mjs exists').not.toBeNull();
    for (const f of ['refuseRun', 'pickTrustedRun', 'readCache', 'writeCache']) {
      expect.soft(typeof newM[f], `${f} is still exported as a function`).toBe('function');
      expect.soft(newM[f]?.length, `${f} takes the same arguments as at the start`).toBe(oldM[f].length);
    }
    // The cache file: each side reads what the other writes.
    const entries = [{ tree: 't'.repeat(40), script: 's'.repeat(40), python: '3.12.0', args: ['--mode', 'report'], format: oldM.FORMAT, output: 'x\n' }];
    const pOld = join(oldDir, 'old.txt');
    const pNew = join(oldDir, 'new.txt');
    const tryIt = (f: () => unknown) => { try { return f(); } catch (e) { return `threw: ${(e as Error).message}`; } };
    tryIt(() => oldM.writeCache(pOld, entries));
    tryIt(() => newM.writeCache(pNew, entries));
    expect.soft(tryIt(() => newM.readCache(pOld)), 'this tree reads a cache the start wrote').toEqual(entries);
    expect.soft(tryIt(() => oldM.readCache(pNew)), 'the start reads a cache this tree writes').toEqual(entries);
    // The trust rules: the same runs are refused or taken, run by run.
    const fp = new Set(['a'.repeat(40), 'b'.repeat(40)]);
    const base = { id: 1, event: 'schedule', head_branch: 'develop', head_sha: 'a'.repeat(40), path: '.github/workflows/pepla-web.yml', head_repository: { full_name: REPO_NAME } };
    const variants: Record<string, unknown>[] = [
      {}, { event: 'push' }, { event: 'pull_request' }, { event: 'workflow_dispatch' }, { event: 'release' }, { head_branch: 'main' }, { head_branch: 'v1.0' },
      { path: '.github/workflows/other.yml' }, { head_repository: { full_name: 'someone/hr-portal' } }, { head_repository: undefined }, { head_sha: 'c'.repeat(40) },
      { head_sha: 'b'.repeat(40), event: 'push' }, { created_at: daysAgo(30) },
    ];
    for (const v of variants) {
      const r = { ...base, ...v };
      expect.soft(newM.refuseRun(r, fp, REPO_NAME) === null, `refuseRun answers as at the start for ${JSON.stringify(v)}`).toBe(oldM.refuseRun(r, fp, REPO_NAME) === null);
    }
    const art = (id: number, over: Record<string, unknown> = {}) => ({ id: id * 10, name: 'pins-perm-cache', expired: false, workflow_run: { id }, ...over });
    const lists: [string, Record<string, unknown>[], Record<string, unknown[]>][] = [
      ['one artifact', [{ ...base, id: 1 }], { 1: [art(1)] }],
      ['no artifact', [{ ...base, id: 1 }], { 1: [] }],
      ['two artifacts', [{ ...base, id: 1 }], { 1: [art(1), art(1)] }],
      ['expired', [{ ...base, id: 1 }], { 1: [art(1, { expired: true })] }],
      ['another run\'s artifact', [{ ...base, id: 1 }], { 1: [art(2)] }],
      ['a pull request first', [{ ...base, id: 2, event: 'pull_request' }, { ...base, id: 1 }], { 2: [art(2)], 1: [art(1)] }],
      ['another artifact name beside', [{ ...base, id: 1 }], { 1: [art(1), { ...art(1), name: 'acceptance-spec-seconds' }] }],
    ];
    for (const [what, runs, arts] of lists) {
      const a = newM.pickTrustedRun(runs, arts, fp, REPO_NAME);
      const b = oldM.pickTrustedRun(runs, arts, fp, REPO_NAME);
      expect.soft([a.run?.id ?? null, a.artifact?.id ?? null], `pickTrustedRun takes the same run as at the start: ${what}`).toEqual([b.run?.id ?? null, b.artifact?.id ?? null]);
    }
  });
});
