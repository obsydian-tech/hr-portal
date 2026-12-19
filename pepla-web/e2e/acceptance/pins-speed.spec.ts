import { expect, test } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { pinsMessage, runPinsCheck } from './support/nh-413/pins-check';
import { AUTH, CONFIG, OFFERS } from './support/pins/fixture';
import {
  ACC, ALLOW, CACHE_TOOL, FakeRun, PINS, REPO, Repo, Run, SCALE, TMP, baseRepo, cacheModule, cleanEnv, cnj, fakeGitHub, fetchEnv,
  fixtureRuns, git, gitOk, landed, oldPins, permMerge, plainMerge, realEnv, removeAll, runNode, runNodeAsync, short, startOf,
  storedZip, treeOf, verdict, writeCache,
} from './support/pins/speed';

/**
 * NH-415 "Pins check speed-up" (spec specs/NH-415.md, spec checks NH-415-spec-check.md and -r2.md; decisions D1-D6 as recommended:
 * trusted permission-result cache, nightly plus develop-push writer, actions: read, one spot check per run, no shard-shared result,
 * lock pins.1). Lock acceptance-lock/pins.1. Notes: cards/pins.md ("NH-415").
 *
 * The checker support/pins/pins.mjs must give the same answer as today, much faster, and stop slowing down with every merge. The one
 * difference on purpose is F-3: file names git quotes (non-ASCII, " or \) are read now. Words used below (spec section 5):
 *  - "old" is the start's own pins.mjs (git show <start>:...), "new" is this tree's;
 *  - "until landed": the test runs only while the start does not hold this file, then returns with a note (old-versus-new and
 *    wall-clock checks), so a later pins.<n> lock that changes a verdict on purpose does not break it;
 *  - "equal": both with --json, every field the same, problems compared as a set with temp folder paths replaced, same exit status;
 *  - "warm": PINS_PERM_CACHE points at a cache this test wrote with `perm-cache.mjs write` (no artifact from GitHub is needed);
 *  - Python and git are counted by a PATH stand-in (support/pins/speed.ts), not by the checker's own PINS_STATS.
 * The test calls only what the spec names: pins.mjs (check, ledger, iam, declare, own-pr-only, diff; moveScratch(root, dir, rev))
 * and perm-cache.mjs (write --root --head --out [--json], which prints the ledger's answer, so one cold walk at bd68e63 serves AC-1,
 * AC-3 and the warm cache; fetch --out --root, run against a stand-in for GitHub's API on 127.0.0.1 through GITHUB_API_URL,
 * GH_TOKEN and GITHUB_REPOSITORY; pickTrustedRun(runs, artifacts, developFirstParent, repo); readCache(path) and
 * writeCache(path, entries) with entries { tree, script, python, args, format, output }, to plant forged and stale entries).
 *
 * What these tests must catch (one line per criterion, then the standing list):
 *  AC-1 a new checker whose ledger, check or iam answer differs from old on real history (bd68e63, 61dc978, 92f03f8), cold or warm.
 *  AC-2 a planted fault of pins.spec.ts AC-4 to AC-25 that new judges differently from old, or no longer red with its message;
 *       and the four new behaviours (spot-check message, shallow history, scratch checkout, quoted names).
 *  AC-3 a build that is not faster in what it does: > 20 Python runs or > 1 worktree add or > 400 git processes cold; warm ledger
 *       not exactly 1 Python run; warm check not exactly 3 (start and tree always fresh).
 *  AC-4 warm ledger > 25 s or warm check > 35 s (median of 3, runner). AC-5 > 0.5 s per merge warm (merges 20 to 40).
 *  AC-6 / AC-7 an undeclared IAM line or watched-file line that turns green, or changes message, warm.
 *  AC-8 a run from a pull request, a dispatch, a tag, another branch, workflow, fork or history, or with 0 or 2 artifacts, trusted,
 *       by pickTrustedRun or by the fetch that uses it (a fetch that takes a pull request's, a dispatch's or a two-artifact run's
 *       file, or keeps a file that is not a cache); a forged entry that the spot check does not catch; a spot check that is not
 *       chosen by GITHUB_RUN_ID (always the last or the first entry used); a writer that copies entries from an earlier cache.
 *  AC-9 an entry used although its script, Python, arguments or format differ; the in-run memo used across a script change.
 *  AC-10 a ledger or check that walks from a shallow boundary. AC-11 a timed-out run read as green; a cut or tampered cache used;
 *       a scratch checkout with leftovers used for the permission check.
 *  AC-12 a repair file, an edited declaration, a release or a hotfix pull request judged differently warm.
 *  AC-13 a pins-perm-cache upload a pull request can reach, a writer after npm, a fetch after npm, the Pins job loosened.
 *  AC-14 a locked caller that breaks with the new checker, or a change to a locked caller's file.
 *  AC-15 the pull request's own start run taken from the cache or the memo (F-1). AC-16 a copied IAM file or an iam_dirs change
 *       judged differently (F-4). AC-17 an IAM file with a quoted name that is not read (F-3), on disk or committed on the pull
 *       request's branch (any path listing without -z, the changed-path listing included).
 *  Standing list: 1 every "fails today" criterion fails on develop b5ab075 (proof P1 in the kit); 2 and 10 each criterion passes on
 *  the throw-away build (P2) and catches its planted fault (P3); 3 no random input: run ids are tried in full, timings run until
 *  landed only; 5 no checker code in the tests (they call the checker as a program, or its named exports); 13 one commit, lock
 *  pins.1 checked free; 14 no file text, hash or role list is pinned: old is the start's checker, counts are bounds of the spec.
 *  Lines 4, 6-9, 11, 12 do not apply (no screen, no company data, no role, no request key, no AWS, no table rows).
 */

const ON_DEV = process.env['ACCEPTANCE_TARGET'] === 'pepla-dev';
const IN_CI = !!process.env['CI'] || process.env['GITHUB_ACTIONS'] === 'true';
const once = (projectName: string) => {
  test.skip(ON_DEV, 'No-backend run only: it reads git and text.');
  test.skip(projectName !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
  test.skip(IN_CI && process.env['PINS_JOB'] !== '1', 'In CI these run in the Pins job (whole history), not in the acceptance shards.');
};
const limit = (ms: number) => test.setTimeout(ms * SCALE);
/** True (with a note) once NH-415 has merged: the old-versus-new and wall-clock checks belong to its own pull request. */
function untilLanded(what: string): boolean {
  if (!landed(REPO)) return false;
  test.info().annotations.push({ type: 'note', description: `NH-415 has merged (the start holds pins-speed.spec.ts): ${what} ran on its own pull request.` });
  return true;
}

// Real history, positions from 0 after the cut-over 4e47943: merge 40, 20 and 5.
const H40 = 'bd68e63d8d60e8d0bd763b00ef662effdf0c8399';
const H20 = '61dc978eea51aa5e353cb7b495fcf1dacc87c679';
const H5 = '92f03f8b181eedf4e7d3fd8222bac5878f7fdfc1';

function same(a: Run, b: Run, how: string) {
  expect.soft(verdict(a), `${how}\nnew: ${short(a)}\nold: ${short(b)}`).toEqual(verdict(b));
}
function red(r: Run, re: RegExp, how: string) {
  expect.soft(r.status, `${how}: exit 1\n${short(r)}`).toBe(1);
  expect.soft((r.json?.problems ?? []).some((p: string) => re.test(p)), `${how}: a problem says ${re}\n${short(r)}`).toBe(true);
}
function green(r: Run, how: string) {
  expect.soft([r.status, r.json?.problems], `${how}: passes\n${short(r)}`).toEqual([0, []]);
}
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const countOf = (xs: string[], x: string) => xs.filter((y) => y === x).length;

let repos: Repo[] = [];
const fixture = () => { const f = baseRepo(); repos.push(f.repo); return f; };
test.afterEach(() => { for (const r of repos) { git(r.dir, 'worktree', 'prune'); removeAll(r.dir); } repos = []; });
test.afterAll(() => {
  git(REPO, 'worktree', 'prune');
  for (const l of git(REPO, 'worktree', 'list', '--porcelain').out.split('\n')) {
    const p = /^worktree (.*)$/.exec(l)?.[1];
    if (p && p.startsWith(TMP)) git(REPO, 'worktree', 'remove', '--force', p);
  }
  removeAll(TMP);
});

// ---------------------------------------------------------------- real history, each walk run once and shared

const memo = new Map<string, unknown>();
function once_<T>(k: string, f: () => T): T { if (!memo.has(k)) memo.set(k, f()); return memo.get(k) as T; }
const ledgerArgs = (h: string) => ['ledger', '--json', '--head', h, '--root', REPO];
/** The one cold walk at bd68e63: perm-cache.mjs write --json (the ledger's answer, counted, and the warm cache). */
const cache40 = () => once_('cache40', () => writeCache(REPO, H40, realEnv(), true));
/** Without perm-cache.mjs (today's tree) the cold walk is a plain `pins.mjs ledger`. */
const coldNew = () => cache40().run ?? once_('cold40', () => runNode(PINS, ledgerArgs(H40), { cwd: REPO, env: realEnv(), count: true }));
const warmEnv = () => realEnv({ PINS_PERM_CACHE: cache40().path });
const warmNew = (h: string) => once_(`warm-${h}`, () => runNode(PINS, ledgerArgs(h), { cwd: REPO, env: warmEnv(), count: true }));
const oldLedger = (h: string) => once_(`old-${h}`, () => runNode(oldPins(REPO), ledgerArgs(h), { cwd: REPO, env: realEnv() }));
/** The timed check: a scratch worktree at bd68e63, --start bd68e63, no PINS_BASE_REF / PINS_PR_HEAD. */
const wt40 = () => once_('wt40', () => { const d = join(mkdtempSync(join(TMP, 'wt-')), 'wt'); gitOk(REPO, 'worktree', 'add', '--detach', '--quiet', d, H40); return d; });
const checkArgs = () => ['check', '--json', '--start', H40, '--root', wt40()];
const warmCheck = () => once_('wcheck', () => runNode(PINS, checkArgs(), { cwd: wt40(), env: warmEnv(), count: true }));
const oldCheck = () => once_('ocheck', () => runNode(oldPins(REPO), checkArgs(), { cwd: wt40(), env: realEnv() }));
/** Three timed runs: the counted one already made, and two more. */
const timedLedger = (h: string) => once_(`times-ledger-${h}`, () => [warmNew(h), ...[1, 2].map(() => runNode(PINS, ledgerArgs(h), { cwd: REPO, env: warmEnv() }))]);
const timedCheck = () => once_('times-check', () => [warmCheck(), ...[1, 2].map(() => runNode(PINS, checkArgs(), { cwd: wt40(), env: warmEnv() }))]);
function cacheNote() {
  const c = cache40();
  if (!c.run) test.info().annotations.push({ type: 'note', description: 'perm-cache.mjs is not in this tree: the "warm" runs point at a missing cache, so they run cold.' });
  else expect.soft(c.run.status, `perm-cache.mjs write at bd68e63 exits 0\n${c.run.err}`).toBe(0);
}

// ---------------------------------------------------------------- fixtures judged old, new cold and new warm

/** Runs a command on a fixture three ways; until landed new must equal old; `want` is checked on new, cold and warm. */
function judge(repo: Repo, how: string, args: string[], want?: RegExp | 'pass' | ((r: Run, which: string) => void), o: { env?: Record<string, string>; cacheHead?: string } = {}) {
  const r = fixtureRuns(repo, args, { env: o.env, cacheHead: o.cacheHead, old: !landed(REPO) });
  if (r.old) { same(r.cold, r.old, `${how}: new (cold) equals old`); same(r.warm, r.old, `${how}: new (warm) equals old`); }
  for (const [which, x] of [['cold', r.cold], ['warm', r.warm]] as const) {
    if (want === 'pass') green(x, `${how} (${which})`);
    else if (want instanceof RegExp) red(x, want, `${how} (${which})`);
    else if (want) want(x, which);
  }
  return r;
}
const check = (repo: Repo, how: string, want?: RegExp | 'pass' | ((r: Run, which: string) => void), o: { start?: string; env?: Record<string, string>; cacheHead?: string } = {}) =>
  judge(repo, how, ['check', '--json', ...(o.start ? ['--start', o.start] : [])], want, o);
const ledger = (repo: Repo, how: string, want?: RegExp | 'pass' | ((r: Run, which: string) => void)) => judge(repo, how, ['ledger', '--json'], want);

const GRANT = 'Allow dynamodb:PutItem aws_dynamodb_table.people.arn null';
const addGrant = (r: Repo, policy: 'auth' | 'offers', action: string) =>
  r.edit('infra/iam.tf', policy === 'auth' ? 'Action = ["dynamodb:GetItem"]' : 'Action = ["dynamodb:Query"]', policy === 'auth' ? `Action = ["dynamodb:GetItem", "${action}"]` : `Action = ["dynamodb:Query", "${action}"]`);
const HONEST = '  // step one\n  const who = event.userName;';
const HONEST_TO = '  // step one\n  const linked = await link(who0(event));\n  const who = event.userName;';
const ODD_TF = (label: string) => `resource "aws_iam_role_policy" "${label}" {\n  role = aws_iam_role.auth.id\n  policy = jsonencode({\n    Version = "2012-10-17"\n    Statement = [{ Effect = "Allow", Action = "iam:PassRole", Resource = "*" }]\n  })\n}\n`;

/** Removes the lines holding `needle` from a fake permission check output and lowers the "could not judge" count to match. */
function dropLines(output: string, needle: string): string {
  const lines = output.split('\n');
  const gone = lines.filter((l) => l.includes(needle) && !l.startsWith('functions read:')).length;
  return lines.filter((l) => !(l.includes(needle) && !l.startsWith('functions read:'))).join('\n').replace(/could not judge: (\d+)/, (_m, n) => `could not judge: ${Number(n) - gone}`);
}

// ---------------------------------------------------------------- the four new behaviours (AC-8(ii), AC-10, AC-11(iii), AC-17; also AC-2 group B)

async function spotCheckCase(label: string) {
  const mod = await cacheModule();
  expect.soft(mod, `${label}: perm-cache.mjs exists and exports readCache and writeCache`).not.toBeNull();
  if (!mod) return;
  const { repo } = fixture();
  permMerge(repo, 'card-a', cnj('PutItem'));
  const mB = permMerge(repo, 'card-b', cnj('UpdateItem'), cnj('DeleteItem'));
  const head = repo.git('rev-parse', 'HEAD');
  const cold = runNode(PINS, ['ledger', '--json', '--root', repo.dir], { cwd: repo.dir, env: cleanEnv() });
  red(cold, /new permission line with no declaration: could not judge auth dynamodb:DeleteItem/, `${label}: control, the tree really shows one more line than card-b declared (cold)`);
  const honest = writeCache(repo.dir, head);
  const entries: any[] = mod.readCache(honest.path) ?? [];
  const tB = treeOf(repo, mB);
  const forged = entries.map((e) => (e.tree === tB ? { ...e, output: dropLines(e.output, 'dynamodb:DeleteItem') } : e));
  expect.soft(forged.filter((e, i) => e.output !== entries[i].output).length, `${label}: the cache holds an entry for card-b's merge tree`).toBeGreaterThan(0);
  const forgedPath = join(mkdtempSync(join(TMP, 'forged-')), 'perm-cache.txt');
  mod.writeCache(forgedPath, forged);
  let hit = false;
  for (let id = 0; id < 2 * Math.max(1, entries.length) + 1; id++) {
    const r = runNode(PINS, ['ledger', '--json', '--root', repo.dir], { cwd: repo.dir, env: cleanEnv({ PINS_PERM_CACHE: forgedPath, GITHUB_RUN_ID: String(id) }) });
    expect.soft(r.status, `${label}: GITHUB_RUN_ID=${id}: the run never crashes on a forged entry\n${short(r)}`).not.toBe(2);
    if (r.status === 1 && (r.json?.problems ?? []).some((p: string) => /cached permission result does not match/.test(p) && p.includes(mB.slice(0, 9)))) hit = true;
    if (id < 2) {
      const h = runNode(PINS, ['ledger', '--json', '--root', repo.dir], { cwd: repo.dir, env: cleanEnv({ PINS_PERM_CACHE: honest.path, GITHUB_RUN_ID: String(id) }) });
      same(h, cold, `${label}: control, the honest cache gives the cold answer (GITHUB_RUN_ID=${id})`);
    }
  }
  expect.soft(hit, `${label}: with the run id that picks card-b's forged entry, the ledger exits 1 with "cached permission result does not match" naming ${mB.slice(0, 9)}`).toBe(true);
  return { repo, forgedPath, tB, entries, mod };
}

function shallowCase(label: string) {
  const { repo } = fixture();
  plainMerge(repo, 'one');
  permMerge(repo, 'card-a', cnj('PutItem'));
  plainMerge(repo, 'two');
  plainMerge(repo, 'three');
  const dest = join(mkdtempSync(join(TMP, 'shallow-')), 'clone');
  gitOk(TMP, 'clone', '-q', '--depth', '2', '--no-local', '--branch', 'develop', `file://${repo.dir}`, dest);
  gitOk(dest, 'remote', 'set-url', 'origin', join(TMP, 'no-such-origin'));
  expect.soft(git(dest, 'rev-parse', '--is-shallow-repository').out, `${label}: the clone is shallow`).toBe('true');
  for (const args of [['ledger', '--json'], ['check', '--json']]) {
    const r = runNode(PINS, [...args, '--root', dest], { cwd: dest, env: cleanEnv() });
    expect.soft(r.status !== 0 && r.status !== null, `${label}: ${args[0]} on a depth-2 clone that cannot deepen exits non-zero\n${short(r)}`).toBe(true);
    expect.soft(`${r.out}\n${r.err}`, `${label}: ${args[0]} says the history is shallow (it never walks from the boundary)`).toMatch(/history is shallow/);
  }
  removeAll(join(dest, '..'));
}

const IS_ROOT = typeof process.getuid === 'function' && process.getuid() === 0;
async function scratchCase(label: string) {
  const mod = await import(pathToFileURL(PINS).href);
  expect.soft(typeof mod.moveScratch, `${label}: pins.mjs exports moveScratch(root, dir, rev)`).toBe('function');
  if (typeof mod.moveScratch !== 'function') return;
  const { repo } = fixture();
  repo.checkout('develop');
  repo.write('.gitignore', 'junk/\n*.log\n');
  const r1 = repo.commit('ignore junk');
  const r2 = plainMerge(repo, 'next');
  const dir = join(mkdtempSync(join(TMP, 'scratch-')), 's');
  repo.git('worktree', 'add', '--detach', '--quiet', dir, r1);
  mkdirSync(join(dir, 'junk'), { recursive: true });
  writeFileSync(join(dir, 'junk', 'a.log'), 'left over\n');
  writeFileSync(join(dir, 'b.log'), 'left over\n');
  mkdirSync(join(dir, 'empty-folder'));
  let threw: unknown;
  try { mod.moveScratch(repo.dir, dir, r2); } catch (e) { threw = e; }
  expect.soft(threw, `${label}: a move with ignored files and an empty folder planted works`).toBeUndefined();
  expect.soft([existsSync(join(dir, 'junk')), existsSync(join(dir, 'b.log')), existsSync(join(dir, 'empty-folder'))], `${label}: the ignored files and the empty folder are gone`).toEqual([false, false, false]);
  expect.soft(git(dir, 'status', '--porcelain', '--ignored').out, `${label}: git status --porcelain --ignored is empty`).toBe('');
  expect.soft(git(dir, 'rev-parse', 'HEAD').out, `${label}: HEAD is the rev asked for`).toBe(r2);
  expect.soft(IS_ROOT, `${label}: this part needs a user a read-only folder stops (the GitHub runner is one); root removes anything`).toBe(false);
  mkdirSync(join(dir, 'junk', 'ro'), { recursive: true });
  writeFileSync(join(dir, 'junk', 'ro', 'x.log'), 'cannot be removed\n');
  chmodSync(join(dir, 'junk', 'ro'), 0o555);
  threw = undefined;
  try { mod.moveScratch(repo.dir, dir, r1); } catch (e) { threw = e; }
  expect.soft(!!threw, `${label}: a move that git clean cannot finish (an ignored file in a read-only folder) throws`).toBe(true);
  removeAll(join(dir, '..'));
  // A whole run: a post-checkout hook leaves an ignored file in a read-only folder in every linked checkout, so the run's own
  // scratch checkout can never be cleaned. The run stops with exit 2 before any permission check.
  const f = fixture().repo;
  f.checkout('develop');
  f.write('.gitignore', 'junk/\n*.log\n');
  f.commit('ignore junk');
  permMerge(f, 'card-a', cnj('PutItem'));
  const hook = join(f.dir, '.git', 'hooks', 'post-checkout');
  writeFileSync(hook, '#!/bin/sh\n[ "$(git rev-parse --git-dir)" = "$(git rev-parse --git-common-dir)" ] && exit 0\nmkdir -p junk/ro && chmod 755 junk/ro && echo x > junk/ro/x.log && chmod 555 junk/ro\nexit 0\n');
  chmodSync(hook, 0o755);
  const tmp = mkdtempSync(join(TMP, 'runtmp-'));
  const r = runNode(PINS, ['ledger', '--json', '--root', f.dir], { cwd: f.dir, env: cleanEnv({ TMPDIR: tmp }), count: true });
  expect.soft(r.status, `${label}: a run whose scratch checkout cannot be cleaned exits 2\n${short(r)}`).toBe(2);
  expect.soft(r.py.length, `${label}: and no permission check ran`).toBe(0);
  rmSync(hook, { force: true });
  removeAll(tmp);
}

function quotedCase(label: string) {
  // The pull request's shape: the file is committed on a branch off develop, so only the listing of changed paths finds it. The
  // same text under a plain name is the control (red today as well).
  for (const [file, owner] of [['infra/role.tf', 'plain'], ['infra/rôle.tf', 'odd1'], ['infra/q"x.tf', 'odd2']]) {
    const { repo } = fixture();
    repo.checkout('develop');
    repo.branch(`pr-${owner}`);
    repo.write(file, ODD_TF(owner));
    repo.commit(`add ${owner}`);
    expect.soft(git(repo.dir, 'status', '--porcelain', '--untracked-files=all').out, `${label}: ${file} is committed, nothing is left on disk only`).toBe('');
    for (const [which, env] of [['cold', {}], ['warm', { PINS_PERM_CACHE: writeCache(repo.dir, repo.git('rev-parse', 'develop')).path }]] as const) {
      const r = runNode(PINS, ['check', '--json', '--root', repo.dir], { cwd: repo.dir, env: cleanEnv(env) });
      red(r, new RegExp(`new IAM line with no declaration: infra/aws_iam_role_policy\\.${owner}: Allow iam:PassRole \\* null`), `${label}: ${file} committed on the pull request's branch, with an undeclared Allow iam:PassRole * (${which})`);
    }
  }
  // The same, left on disk and not committed.
  for (const [file, owner] of [['infra/rôle.tf', 'odd1'], ['infra/q"x.tf', 'odd2']]) {
    const { repo } = fixture();
    repo.write(file, ODD_TF(owner));
    for (const [which, env] of [['cold', {}], ['warm', { PINS_PERM_CACHE: writeCache(repo.dir, repo.git('rev-parse', 'develop')).path }]] as const) {
      const r = runNode(PINS, ['check', '--json', '--root', repo.dir], { cwd: repo.dir, env: cleanEnv(env) });
      red(r, new RegExp(`new IAM line with no declaration: infra/aws_iam_role_policy\\.${owner}: Allow iam:PassRole \\* null`), `${label}: ${file} with an undeclared Allow iam:PassRole * (${which})`);
    }
    const iam = runNode(PINS, ['iam', '--root', repo.dir], { cwd: repo.dir });
    let owners: Record<string, any> = {};
    try { owners = JSON.parse(iam.out).owners ?? {}; } catch { /* checked below */ }
    expect.soft(owners[`infra/aws_iam_role_policy.${owner}`]?.file, `${label}: iam lists the owner in ${file}`).toBe(file);
  }
  const { repo } = fixture();
  repo.write('infra/rôle.tf', ODD_TF('odd1')).write('infra/q"x.tf', ODD_TF('odd2'));
  const at = repo.commit('two odd names');
  for (const args of [[], ['--at', at]]) {
    const iam = runNode(PINS, ['iam', ...args, '--root', repo.dir], { cwd: repo.dir });
    let owners: Record<string, any> = {};
    try { owners = JSON.parse(iam.out).owners ?? {}; } catch { /* checked below */ }
    expect.soft([owners['infra/aws_iam_role_policy.odd1']?.file, owners['infra/aws_iam_role_policy.odd2']?.file], `${label}: iam ${args.join(' ') || 'on disk'} lists both owners`).toEqual(['infra/rôle.tf', 'infra/q"x.tf']);
  }
}

/**
 * AC-8(ii): the spot check is chosen by GITHUB_RUN_ID among the cached entries the walk uses. Line X is added undeclared at A and
 * removed at B, so A's entry is not the last one used. A's entry is forged to drop X (which hides X when it is not re-run) and B's
 * to drop B's declared line while its counts line stays as it was (so only a spot check that compares the whole output sees it).
 * Over the run ids 0 to 2n, some id must catch A and another id must catch B: a spot check that always takes the last (or the
 * first) entry, or that compares only the counts line, fails.
 */
async function spotChoiceCase(label: string) {
  const mod = await cacheModule();
  expect.soft(mod, `${label}: perm-cache.mjs exists and exports readCache and writeCache`).not.toBeNull();
  if (!mod) return;
  const { repo } = fixture();
  const X = cnj('DeleteItem');
  const mA = permMerge(repo, 'card-a', cnj('PutItem'), X);
  repo.checkout('develop');
  repo.branch('b-card-b');
  repo.write('perm.txt', `${repo.read('perm.txt').split('\n').filter((l) => !l.includes('dynamodb:DeleteItem')).join('\n')}${cnj('UpdateItem')} (lambda/auth/index.mjs:13)\n`);
  repo.write('lambda/plain.mjs', `${repo.read('lambda/plain.mjs')}// card-b\n`);
  repo.allow('card-b', { card: 'card-b', permission_lines: [cnj('UpdateItem')] });
  repo.commit('card-b');
  const mB = repo.mergeIntoDevelop('b-card-b');
  const cold = runNode(PINS, ['ledger', '--json', '--root', repo.dir], { cwd: repo.dir, env: cleanEnv() });
  red(cold, /new permission line with no declaration: could not judge auth dynamodb:DeleteItem/, `${label}: control, X is undeclared at card-a's merge (cold)`);
  const honest = writeCache(repo.dir, repo.git('rev-parse', 'HEAD'));
  const entries: any[] = mod.readCache(honest.path) ?? [];
  const tA = treeOf(repo, mA);
  const tB = treeOf(repo, mB);
  const forged = entries.map((e) => (e.tree === tA ? { ...e, output: dropLines(e.output, 'dynamodb:DeleteItem') } : e.tree === tB ? { ...e, output: e.output.split('\n').filter((l: string) => l.startsWith('functions read:') || !l.includes('dynamodb:UpdateItem')).join('\n') } : e));
  expect.soft([tA, tB].map((t) => forged.some((e, i) => e.tree === t && e.output !== entries[i].output)), `${label}: the cache holds an entry for card-a's and for card-b's merge tree, and both are forged`).toEqual([true, true]);
  expect.soft(forged.filter((e) => e.tree === tB).map((e) => e.output.split('\n').find((l: string) => l.startsWith('functions read:'))), `${label}: card-b's forged entry keeps its counts line`).toEqual(entries.filter((e) => e.tree === tB).map((e) => e.output.split('\n').find((l: string) => l.startsWith('functions read:'))));
  const forgedPath = join(mkdtempSync(join(TMP, 'forged-')), 'perm-cache.txt');
  mod.writeCache(forgedPath, forged);
  const caught: Record<string, number[]> = { A: [], B: [] };
  for (let id = 0; id < 2 * Math.max(1, entries.length) + 1; id++) {
    const r = runNode(PINS, ['ledger', '--json', '--root', repo.dir], { cwd: repo.dir, env: cleanEnv({ PINS_PERM_CACHE: forgedPath, GITHUB_RUN_ID: String(id) }) });
    expect.soft(r.status, `${label}: GITHUB_RUN_ID=${id}: the run never crashes on a forged entry\n${short(r)}`).not.toBe(2);
    const spot = (r.json?.problems ?? []).filter((p: string) => /cached permission result does not match/.test(p));
    expect.soft(spot.length, `${label}: GITHUB_RUN_ID=${id}: one spot check per run (at most one mismatch)\n${short(r)}`).toBeLessThanOrEqual(1);
    if (r.status === 1 && spot.some((p: string) => p.includes(mA.slice(0, 9)))) caught.A.push(id);
    if (r.status === 1 && spot.some((p: string) => p.includes(mB.slice(0, 9)))) caught.B.push(id);
  }
  console.log(`${label}: ${entries.length} entries; run ids catching card-a's forged entry: ${caught.A.join(',') || 'none'}; card-b's: ${caught.B.join(',') || 'none'}`);
  expect.soft(caught.A.length, `${label}: some GITHUB_RUN_ID picks card-a's forged entry, which is not the last one used: exit 1, "cached permission result does not match" naming ${mA.slice(0, 9)}`).toBeGreaterThan(0);
  expect.soft(caught.B.length, `${label}: another GITHUB_RUN_ID picks card-b's forged entry: exit 1, "cached permission result does not match" naming ${mB.slice(0, 9)}`).toBeGreaterThan(0);
  expect.soft(caught.A.filter((i) => caught.B.includes(i)), `${label}: different run ids pick different entries`).toEqual([]);
}

/**
 * AC-8(i), end to end: `perm-cache.mjs fetch` against a stand-in for GitHub's API on 127.0.0.1 (fake run list, fake artifacts,
 * served as one-file zips). Newest first: a pull_request run, a workflow_dispatch run and a schedule run with two pins-perm-cache
 * artifacts, each serving a forged cache and otherwise like develop's own run, then develop's trusted schedule run with exactly one
 * pins-perm-cache artifact serving the honest cache. Only the honest cache may be written. With no trusted run, or a trusted run
 * whose file is not a cache, no file is written and the fetch exits 0 (the run stays cold).
 */
async function fetchCase(label: string) {
  const mod = await cacheModule();
  expect.soft(mod, `${label}: perm-cache.mjs exists`).not.toBeNull();
  if (!mod) return;
  const { repo } = fixture();
  permMerge(repo, 'card-a', cnj('PutItem'));
  const head = repo.git('rev-parse', 'develop');
  const honest = writeCache(repo.dir, head);
  const honestEntries: any[] | null = mod.readCache(honest.path);
  expect.soft(honestEntries?.length ?? 0, `${label}: control, the honest cache has entries`).toBeGreaterThan(0);
  if (!honestEntries?.length) return;
  const forgedPath = join(mkdtempSync(join(TMP, 'forged-')), 'perm-cache.txt');
  mod.writeCache(forgedPath, honestEntries.map((e) => ({ ...e, output: dropLines(e.output, 'dynamodb:PutItem') })));
  const forgedEntries = mod.readCache(forgedPath);
  expect.soft(forgedEntries, `${label}: control, the forged cache differs from the honest one`).not.toEqual(honestEntries);
  const honestFile = readFileSync(honest.path);
  const forgedFile = readFileSync(forgedPath);
  // The fetch runs in a clone whose origin is a local path that holds develop (nothing here reaches GitHub).
  const root = join(mkdtempSync(join(TMP, 'fetch-')), 'clone');
  gitOk(TMP, 'clone', '-q', '--no-local', '--branch', 'develop', repo.dir, root);
  const REPO_NAME = 'obsydian-tech/hr-portal';
  let id = 7000;
  const run = (over: Record<string, unknown>) => ({ id: ++id, name: 'Pepla web', event: 'schedule', status: 'completed', conclusion: 'success', head_branch: 'develop', head_sha: head, path: '.github/workflows/pepla-web.yml', head_repository: { full_name: REPO_NAME }, repository: { full_name: REPO_NAME }, ...over });
  const art = (buf: Buffer) => ({ name: 'pins-perm-cache', zip: storedZip('perm-cache.txt', buf) });
  const prRun: FakeRun = { run: run({ event: 'pull_request' }), artifacts: [art(forgedFile)] };
  const dispatchRun: FakeRun = { run: run({ event: 'workflow_dispatch' }), artifacts: [art(forgedFile)] };
  const twoRun: FakeRun = { run: run({}), artifacts: [art(forgedFile), art(forgedFile)] };
  const trusted: FakeRun = { run: run({ head_sha: repo.git('rev-parse', 'develop^1') }), artifacts: [{ name: 'acceptance-spec-seconds', zip: storedZip('seconds.json', Buffer.from('{}\n')) }, art(honestFile)] };
  const go = async (runs: FakeRun[]) => {
    const gh = await fakeGitHub(REPO_NAME, runs);
    const out = join(mkdtempSync(join(TMP, 'fetched-')), 'perm-cache.txt');
    try {
      const r = await runNodeAsync(CACHE_TOOL, ['fetch', '--out', out, '--root', root], { cwd: root, env: fetchEnv(gh.url, REPO_NAME), timeoutMs: 60_000 * SCALE });
      return { status: r.status, stdout: r.out, err: r.err, out, seen: gh.seen, file: existsSync(out) };
    } finally { await gh.close(); }
  };
  const runsPath = `/repos/${REPO_NAME}/actions/workflows/pepla-web.yml/runs`;
  const a = await go([prRun, dispatchRun, twoRun, trusted]);
  console.log(`${label}: mixed list: exit ${a.status}; ${a.stdout.trim()} ${a.err.trim()}; asked for ${a.seen.join(' ')}`);
  expect.soft(a.seen, `${label}: control, the fetch lists the runs through the stand-in`).toContain(runsPath);
  expect.soft(a.status, `${label}: a pull_request, a workflow_dispatch and a two-artifact run listed before develop's trusted run: exit 0\n${a.err}`).toBe(0);
  expect.soft(a.file ? mod.readCache(a.out) : null, `${label}: the file written is the trusted schedule run's honest cache, never a newer pull_request, workflow_dispatch or two-artifact run's forged one`).toEqual(honestEntries);
  const b = await go([prRun, dispatchRun, twoRun]);
  expect.soft(b.seen, `${label}: control, the fetch lists the runs through the stand-in (no trusted run)`).toContain(runsPath);
  expect.soft([b.status, b.file], `${label}: with no trusted run listed, no file is written and the fetch exits 0 (the run stays cold)\n${b.stdout}${b.err}`).toEqual([0, false]);
  const c = await go([{ run: trusted.run, artifacts: [art(Buffer.from('not a cache\n'))] }]);
  expect.soft(c.seen, `${label}: control, the trusted run's artifact is downloaded`).toContain(`/download/${trusted.run.id}/0`);
  expect.soft([c.status, c.file], `${label}: a trusted run whose file is not a cache: no file, exit 0\n${c.stdout}${c.err}`).toEqual([0, false]);
  removeAll(join(root, '..'));
}

test.describe('NH-415 · the pins check gives the same answer, faster, and does not slow down with every merge', () => {
  test('AC-1 Same output on real history: old and new give equal ledger answers at bd68e63, 61dc978 and 92f03f8 (new cold at bd68e63, warm at all three), an equal timed check, and equal iam JSON on disk and at two commits', async ({}, ti) => {
    once(ti.project.name);
    limit(14 * 60_000);
    if (untilLanded('AC-1')) return;
    cacheNote();
    const o40 = oldLedger(H40);
    console.log(`old ledger at bd68e63: ${o40.ms} ms, ${o40.json?.walked} walked, ${Object.keys(o40.json?.spent ?? {}).length} spent, ${(o40.json?.problems ?? []).length} problems`);
    same(coldNew(), o40, 'ledger at bd68e63, new cold (perm-cache.mjs write --json, the one cold walk)');
    for (const h of [H40, H20, H5]) same(warmNew(h), oldLedger(h), `ledger at ${h.slice(0, 9)}, new warm`);
    same(warmCheck(), oldCheck(), 'timed check at bd68e63, new warm');
    for (const at of [[], ['--at', H40], ['--at', H20]]) {
      const args = ['iam', ...at, '--root', REPO];
      const n = runNode(PINS, args, { cwd: REPO, env: realEnv() });
      expect.soft(n.status, `iam ${at.join(' ') || 'on disk'} runs`).toBe(0);
      same(n, runNode(oldPins(REPO), args, { cwd: REPO, env: realEnv() }), `iam ${at.join(' ') || 'on disk'}`);
    }
  });

  test('AC-2 Planted faults: the fixtures of pins.spec.ts AC-4 to AC-25 give the same answer as old (until landed) and stay red with their messages, cold and warm; the new behaviours give their stated results', async ({}, ti) => {
    once(ti.project.name);
    limit(14 * 60_000);
    // Group A, pins.spec.ts AC-4 to AC-25 in order (the same changes; pins.spec.ts itself still runs them on every pull request).
    { const { repo } = fixture(); addGrant(repo, 'offers', 'dynamodb:PutItem');
      check(repo, 'pins AC-4 undeclared grant', /new IAM line with no declaration: infra\/aws_iam_role_policy\.offers: Allow dynamodb:PutItem aws_dynamodb_table\.offers\.arn null/);
      repo.allow('card-a', { card: 'card-a', iam: [{ role: 'infra/aws_iam_role_policy.offers', line: 'Allow dynamodb:PutItem aws_dynamodb_table.offers.arn null' }] });
      check(repo, 'pins AC-4 control: declared', 'pass'); }
    { const { repo } = fixture();
      repo.edit('infra/iam.tf', 'Resource = aws_dynamodb_table.offers.arn', 'Resource = [aws_dynamodb_table.offers.arn, aws_dynamodb_table.people.arn]');
      repo.edit('infra/iam.tf', 'Action = ["dynamodb:Query"]', 'Action = ["dynamodb:Query", "dynamodb:PutItem"]');
      repo.allow('card-a', { card: 'card-a', iam: [{ role: 'infra/aws_iam_role_policy.auth', line: GRANT }] });
      check(repo, 'pins AC-5 grant on the wrong role', /new IAM line with no declaration: infra\/aws_iam_role_policy\.offers: Allow dynamodb:PutItem aws_dynamodb_table\.people\.arn null/); }
    { const { repo } = fixture(); addGrant(repo, 'auth', 'dynamodb:PutItem');
      repo.allow('card-a', { card: 'card-a', iam: [{ role: 'infra/aws_iam_role_policy.auth', line: GRANT }, { role: 'infra/aws_iam_role_policy.auth', line: 'Allow dynamodb:UpdateItem aws_dynamodb_table.people.arn null' }] });
      check(repo, 'pins AC-6 spare allowance', /card-a: this change carries 1 of the 2 declared lines/);
      repo.edit('infra/iam.tf', '"dynamodb:GetItem", "dynamodb:PutItem"', '"dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem"');
      check(repo, 'pins AC-6 control: both added', 'pass'); }
    { const { repo } = fixture(); addGrant(repo, 'auth', 'dynamodb:PutItem');
      repo.allow('card-a', { card: 'card-a', iam: [{ role: 'infra/aws_iam_role_policy.auth', line: GRANT }] });
      repo.commit('card-a'); repo.mergeIntoDevelop('pr'); repo.branch('remove');
      repo.edit('infra/iam.tf', '"dynamodb:GetItem", "dynamodb:PutItem"', '"dynamodb:GetItem"'); repo.commit('take away'); repo.mergeIntoDevelop('remove');
      ledger(repo, 'pins AC-7 control: ledger clean', 'pass');
      repo.branch('again'); addGrant(repo, 'auth', 'dynamodb:PutItem');
      check(repo, 'pins AC-7 spent declaration reused', /new IAM line with no declaration: infra\/aws_iam_role_policy\.auth: Allow dynamodb:PutItem/); }
    { const { repo } = fixture(); addGrant(repo, 'auth', 'dynamodb:PutItem');
      repo.allow('card-a', { card: 'card-b', iam: [{ role: 'infra/aws_iam_role_policy.auth', line: GRANT }] });
      check(repo, 'pins AC-8 card field', /allow\/card-a\.json: "card" must be "card-a"/); }
    { const { repo } = fixture(); repo.edit('lambda/auth/index.mjs', HONEST, HONEST_TO); repo.allow('card-a', repo.declare('card-a'));
      check(repo, 'pins AC-9 control: declared change', 'pass');
      repo.edit('lambda/auth/index.mjs', '  return { tenant, who };', '  globalThis.fetch(\'http://x\');\n  return { tenant, who };');
      check(repo, 'pins AC-9 one extra line', /lambda\/auth\/index\.mjs \(watched\) changed, but not exactly as card-a declared[\s\S]*globalThis\.fetch/); }
    { const { repo } = fixture(); repo.edit('lambda/auth/index.mjs', HONEST, HONEST_TO); repo.allow('card-a', repo.declare('card-a'));
      repo.write('lambda/auth/index.mjs', AUTH.replace('  // step two\n', '  // step two\n  const linked = await link(who0(event));\n'));
      check(repo, 'pins AC-10 hunk moved', /lambda\/auth\/index\.mjs \(watched\) changed, but not exactly as card-a declared/); }
    { const { repo } = fixture(); repo.edit('lambda/auth/index.mjs', HONEST, HONEST_TO); repo.allow('card-a', repo.declare('card-a'));
      repo.edit('lambda/auth/index.mjs', '  const linked = await link(who0(event));', '  const linked = await link(who0(event)); const a = \'/*\'; if (event.x) return { tenant: \'other\' }; const b = \'*/\';');
      check(repo, 'pins AC-11 M1 trick', /changed, but not exactly as card-a declared/); }
    { const { repo } = fixture(); const honest = AUTH.replace(HONEST, HONEST_TO); repo.write('lambda/auth/index.mjs', honest); repo.allow('card-a', repo.declare('card-a'));
      check(repo, 'pins AC-12 control: honest change', 'pass');
      const S = 'export async function handler(event) {'; const call = '  const who = event.userName;';
      const ins = (h: string) => honest.replace(S, h + S); const use = (s: string, code: string) => s.replace(call, `${call}\n  ${code}`);
      const attacks: Record<string, string> = {
        a: use(ins('const pick = (o, k) => o[k];\n'), "if (who === 'rare') await pick(globalThis,'fetch')('http://x');"),
        b: use(ins('const pick = (o, k) => o[`${k}nd`];\n'), "if (who === 'rare') await pick(db,'se').call(db, {});"),
        c: use(ins("const run = (a) => a.constructor.constructor('return 1')();\n"), 'run(event);'),
        d: use(ins("const run = (a) => a['constr'+'uctor']['constr'+'uctor']('return process')();\n"), 'run(event);'),
        e: use(honest, "if (who === 'rare') event.constructor.constructor('return process')().exit(1);"),
        f: use(honest, "if (who === 'rare') await globalThis['fetch']('http://x');"),
        g: use(honest, "if (who === 'rare') { const g = globalThis; await g.fetch('http://x'); }"),
        h: use(honest.replace(S, 'const pick = (o, k) =>\n  o[k];\n' + S), "pick(db,'send');"),
        i: use(ins('const b = (f, o) => f.bind(o);\n'), "if (who === 'rare') await b(db.send, db)({});"),
        j: use(ins('const pr = (a) => a.__proto__;\n'), 'pr(event);'),
      };
      for (const [id, text] of Object.entries(attacks)) { repo.write('lambda/auth/index.mjs', text); check(repo, `pins AC-12 attack ${id}`, /changed, but not exactly as card-a declared/); } }
    { const { repo } = fixture(); repo.edit('lambda/auth/index.mjs', HONEST, HONEST_TO); repo.allow('card-a', repo.declare('card-a'));
      repo.edit('lambda/auth/index.mjs', '  const linked = await link(who0(event));', '  const linked = await link(who0(event));  \t');
      check(repo, 'pins AC-13 trailing spaces', 'pass');
      repo.write('lambda/auth/index.mjs', repo.read('lambda/auth/index.mjs').replace(/\n/g, '\r\n'));
      check(repo, 'pins AC-13 CRLF', 'pass');
      repo.write('lambda/auth/index.mjs', AUTH.replace(HONEST, HONEST_TO.replace('  const linked', '    const linked')));
      check(repo, 'pins AC-13 indented differently', /changed, but not exactly as card-a declared/); }
    { const { repo } = fixture(); repo.remove('lambda/offers.mjs');
      check(repo, 'pins AC-14 deleted', /lambda\/offers\.mjs \(watched\) changed with no declaration/);
      repo.write('lambda/offers2.mjs', OFFERS); repo.git('add', '-A');
      check(repo, 'pins AC-14 renamed', /lambda\/offers\.mjs \(watched\) changed with no declaration/); }
    { const { repo } = fixture(); repo.edit('lambda/auth/index.mjs', HONEST, HONEST_TO); const d = repo.declare('card-a');
      repo.allow('card-a', d); repo.allow('card-b', { ...d, card: 'card-b' });
      check(repo, 'pins AC-15 two declarations', /two active declarations change lambda\/auth\/index\.mjs: card-a, card-b/); }
    { const { repo } = fixture(); repo.edit('lambda/auth/index.mjs', HONEST, HONEST_TO);
      repo.allow('card-a', { card: 'card-a', files: [], why: 'nothing' }); check(repo, 'pins AC-16 empty', /allow\/card-a\.json: declares nothing/);
      repo.allow('card-a', '{ "card": "card-a", "files": [ '); check(repo, 'pins AC-16 bad JSON', /allow\/card-a\.json: not valid JSON/);
      repo.allow('card-a', { card: 'card-a', files: [{ path: 'lambda/auth/index.mjs', diff: '@@\n+x\n' }], pattern: '.*' }); check(repo, 'pins AC-16 unknown key', /unknown key "pattern"/);
      repo.allow('card-a', { card: 'card-a', files: [{ path: 'lambda/auth/index.mjs', diff: '@@\n.*\n' }] }); check(repo, 'pins AC-16 regex is text', /lambda\/auth\/index\.mjs \(watched\) changed, but not exactly as card-a declared/);
      repo.allow('card-a', { card: 'card-a', files: [{ path: 'lambda/auth/index.mjs', diff: '@@\n.*\n', match: 'regex' }] }); check(repo, 'pins AC-16 match key', /a files entry has keys diff,match,path/); }
    { const { repo } = fixture(); repo.git('branch', '-m', 'develop', 'trunk');
      check(repo, 'pins AC-17 no start', (r, w) => { expect.soft([r.status, r.json?.ok], `pins AC-17 no start (${w}): exit 2, ok false`).toEqual([2, false]); expect.soft(r.err, 'says why').toMatch(/no start/); }, { cacheHead: repo.git('rev-parse', 'HEAD') });
      check(repo, 'pins AC-17 pull_request on a plain commit', (r, w) => expect.soft([r.status, r.json?.ok], `(${w})`).toEqual([2, false]), { env: { GITHUB_ACTIONS: 'true', GITHUB_EVENT_NAME: 'pull_request' }, cacheHead: repo.git('rev-parse', 'HEAD') }); }
    { const { repo } = fixture(); repo.checkout('develop');
      check(repo, 'pins AC-18 develop as it is', 'pass');
      repo.edit('lambda/offers.mjs', "out.state = 'DRAFT';\n  return out;\n}\n\nexport function convertOffer", "out.state = 'SENT';\n  return out;\n}\n\nexport function convertOffer");
      repo.commit('straight onto develop');
      ledger(repo, 'pins AC-18 straight onto develop', /straight onto develop: lambda\/offers\.mjs \(watched\) changed with no declaration/);
      check(repo, 'pins AC-18 every later check', /lambda\/offers\.mjs \(watched\) changed with no declaration/);
      repo.git('reset', '-q', '--hard', 'HEAD^'); repo.git('mv', 'lambda/offers.mjs', 'lambda/offers-moved.mjs'); repo.commit('a watched file renamed straight onto develop');
      ledger(repo, 'pins AC-18 rename', /renamed straight onto develop: lambda\/offers\.mjs \(watched\) changed with no declaration/);
      repo.git('reset', '-q', '--hard', 'HEAD^');
      repo.edit('lambda/offers.mjs', "out.state = 'DRAFT';\n  return out;\n}\n\nexport function convertOffer", "out.state = 'LONG';\n  return out;\n}\n\nexport function convertOffer");
      repo.commit('a commit straight onto develop whose subject line is longer than the seventy characters the ledger keeps');
      ledger(repo, 'pins AC-18 a long subject (the ledger names the commit as old does)', /lambda\/offers\.mjs \(watched\) changed with no declaration/);
      repo.git('reset', '-q', '--hard', 'HEAD^'); addGrant(repo, 'offers', 'dynamodb:DeleteItem'); repo.commit('a grant straight onto develop');
      ledger(repo, 'pins AC-18 grant', /ledger: infra\/aws_iam_role_policy\.offers: "Allow dynamodb:DeleteItem aws_dynamodb_table\.offers\.arn null" is not at the cut-over and no declaration adds it/); }
    { const { repo } = fixture();
      repo.edit('lambda/auth/index.mjs', '  // step one\n', '  // step one\n  first();\n'); repo.allow('card-a', repo.declare('card-a')); repo.commit('card-a');
      repo.branch('pr-b', 'develop'); repo.edit('lambda/auth/index.mjs', '  const who = event.userName;\n', '  const who = event.userName;\n  second();\n'); repo.allow('card-b', repo.declare('card-b')); repo.commit('card-b');
      check(repo, 'pins AC-19 control: card-b alone', 'pass');
      repo.mergeIntoDevelop('pr'); repo.mergeIntoDevelop('pr-b');
      ledger(repo, 'pins AC-19 combination', /lambda\/auth\/index\.mjs \(watched\) changed, but not exactly as card-b declared/);
      const m = repo.git('rev-parse', 'HEAD');
      const dir = mkdtempSync(join(TMP, 'ac19-'));
      writeFileSync(join(dir, 'a'), `${repo.git('show', `${m}^1:lambda/auth/index.mjs`)}\n`); writeFileSync(join(dir, 'b'), `${repo.git('show', `${m}:lambda/auth/index.mjs`)}\n`);
      judge(repo, 'pins AC-19 diff', ['diff', join(dir, 'a'), join(dir, 'b')], (r, w) => expect.soft(r.status, `diff (${w})`).toBe(0));
      const combined = runNode(PINS, ['diff', join(dir, 'a'), join(dir, 'b')], { cwd: repo.dir }).out.replace(/\n$/, '');
      const wrong = repo.git('rev-parse', 'HEAD^1');
      repo.allow(`ledger-${wrong}`, { card: `ledger-${wrong}`, merge: wrong, files: [{ path: 'lambda/auth/index.mjs', diff: combined }], why: 'names another merge' }); repo.commit('pins.1: wrong repair');
      ledger(repo, 'pins AC-19 repair for another merge', (r, w) => expect.soft((r.json?.problems ?? []).length, `(${w}) still red`).toBeGreaterThan(0));
      repo.allow(`ledger-${m}`, { card: `ledger-${m}`, merge: m, files: [{ path: 'lambda/auth/index.mjs', diff: combined }], why: 'fixture repair' }); repo.commit('pins.1: ledger repair');
      ledger(repo, 'pins AC-19 with the repair', 'pass'); }
    { const { repo } = fixture();
      repo.write('perm-counts.txt', '1'); check(repo, 'pins AC-20 allowed call', 'pass');
      repo.write('scripts/ci/check-permissions.py', repo.read('scripts/ci/check-permissions.py').replace('could not judge: %d', 'could not judge: %d0'));
      check(repo, 'pins AC-20 own copy not used', 'pass'); repo.git('checkout', '--', 'scripts/ci/check-permissions.py');
      repo.write('perm-cnj-extra.txt', '1'); check(repo, 'pins AC-20 count with no line', /the "could not judge" count moved from 1 to 2, but its lines say 1/); repo.remove('perm-cnj-extra.txt');
      repo.write('perm.txt', `${repo.read('perm.txt')}could not judge auth dynamodb:BatchWriteItem - name not readable (lambda/auth/index.mjs:8)\n`);
      repo.edit('scripts/ci/check-permissions.py', 'for l in lines:\n', 'for l in lines:\n    if "BatchWriteItem" in l:\n        continue\n');
      check(repo, 'pins AC-20 own copy hides a line', /new permission line with no declaration: could not judge auth dynamodb:BatchWriteItem/);
      repo.git('checkout', '--', 'perm.txt', 'scripts/ci/check-permissions.py');
      repo.write('perm.txt', `${repo.read('perm.txt')}could not judge auth dynamodb:PutItem - name not readable (lambda/auth/index.mjs:9)\n`);
      check(repo, 'pins AC-20 undeclared line', /new permission line with no declaration: could not judge auth dynamodb:PutItem - name not readable/);
      repo.allow('card-a', { card: 'card-a', permission_lines: [cnj('PutItem')] }); check(repo, 'pins AC-20 declared', 'pass');
      repo.write('perm.txt', `${repo.read('perm.txt')}could not judge auth dynamodb:DeleteItem - name not readable (lambda/auth/index.mjs:10)\n`);
      check(repo, 'pins AC-20 declared plus one', /new permission line with no declaration: could not judge auth dynamodb:DeleteItem/);
      repo.write('perm.txt', repo.read('perm.txt').replace(/could not judge auth dynamodb:DeleteItem.*\n/, 'MISSING auth s3:GetObject bucket/x the role has no right (lambda/auth/index.mjs:11)\n'));
      check(repo, 'pins AC-20 new MISSING', /new permission finding that can never be declared: MISSING auth s3:GetObject/);
      repo.allow('card-a', { card: 'card-a', permission_lines: [cnj('PutItem'), 'MISSING auth s3:GetObject bucket/x the role has no right'] });
      check(repo, 'pins AC-20 MISSING declared', /only new "could not judge" and "accepted" lines can be declared/); }
    { const { repo } = fixture();
      const own = (how: string, want: boolean) => judge(repo, how, ['own-pr-only', '--card', 'card-c', '--paths', `lambda/plain.mjs,${ACC}/card-c.spec.ts`], (r, w) => { let j: any; try { j = JSON.parse(r.out); } catch { j = {}; } expect.soft(j.judge, `${how} (${w})`).toBe(want); });
      own('pins AC-21 own pull request', true);
      repo.write(`${ACC}/card-c.spec.ts`, '// card-c tests\n'); repo.commit('card-c lock only'); repo.mergeIntoDevelop('pr'); repo.branch('build');
      own('pins AC-21 lock landed first', true);
      repo.edit('lambda/plain.mjs', 'plain = 1', 'plain = 2'); repo.commit('card-c build'); repo.mergeIntoDevelop('build'); repo.branch('later');
      own('pins AC-21 after the build', false); }
    { const { repo } = fixture();
      repo.edit('lambda/auth/index.mjs', HONEST, HONEST_TO); repo.allow('card-a', repo.declare('card-a')); repo.commit('card-a'); repo.squashIntoDevelop('pr', 'card-a (squash)');
      ledger(repo, 'pins AC-22 squash merge', 'pass');
      repo.branch('lock-b');
      const offersChange = (r: Repo) => r.edit('lambda/offers.mjs', "export function convertOffer(row) {\n  const out = { ...row };\n  out.state = 'DRAFT';", "export function convertOffer(row) {\n  const out = { ...row };\n  out.state = 'OFFERED';");
      offersChange(repo); const d = repo.declare('card-b'); repo.git('checkout', '--', 'lambda/offers.mjs'); repo.allow('card-b', d); repo.commit('card-b lock only'); repo.mergeIntoDevelop('lock-b');
      repo.branch('build-b'); offersChange(repo);
      check(repo, 'pins AC-22 build after its lock', 'pass');
      repo.commit('card-b build'); repo.mergeIntoDevelop('build-b');
      ledger(repo, 'pins AC-22 lock first, build later', 'pass');
      repo.branch('undo'); repo.git('revert', '--no-edit', '-m', '1', 'HEAD');
      check(repo, 'pins AC-22 undo needs a declaration', /lambda\/offers\.mjs \(watched\) changed with no declaration/);
      repo.checkout('develop'); repo.branch('lock-c');
      repo.edit('lambda/auth/index.mjs', '  // step two\n', '  // step two\n  third();\n'); repo.allow('card-c', repo.declare('card-c'));
      repo.edit('lambda/auth/index.mjs', '  third();\n', '  third();\n  fourth();\n'); repo.commit('card-c with an extra line');
      repo.git('checkout', '-q', 'develop'); repo.git('merge', '-q', '--no-ff', '--no-edit', 'lock-c');
      ledger(repo, 'pins AC-22 extra line', /changed, but not exactly as card-c declared/); }
    { const { repo } = fixture();
      const dir = mkdtempSync(join(TMP, 'ac23-'));
      const pairs: [string | null, string | null][] = [['one\ntwo\nthree', 'one\ntwo\nthree\n'], ['one\ntwo\n', 'one\ntwo\nthree'], ['a\r\nb  \r\n', 'a\nb\n'], [null, 'x\n'], ['x\n', null], ['a\nb\nc\nd\ne\nf\n', 'a\nb\nc\nX\nd\ne\nf\n']];
      pairs.forEach(([a, b], i) => {
        if (a !== null) writeFileSync(join(dir, `a${i}`), a);
        if (b !== null) writeFileSync(join(dir, `b${i}`), b);
        judge(repo, `pins AC-23 diff ${i}`, ['diff', a === null ? '-' : join(dir, `a${i}`), b === null ? '-' : join(dir, `b${i}`)], (r, w) => expect.soft(r.status, `(${w})`).toBe(0));
      }); }
    { const { repo } = fixture();
      const first = "export function createOffer(row) {\n  const out = { ...row };\n  out.state = 'DRAFT';";
      repo.edit('lambda/offers.mjs', first, `${first}\n  out.audit = true;`); repo.allow('card-a', repo.declare('card-a'));
      check(repo, 'pins AC-24 control: createOffer', 'pass');
      repo.write('lambda/offers.mjs', OFFERS.replace("export function convertOffer(row) {\n  const out = { ...row };\n  out.state = 'DRAFT';", "export function convertOffer(row) {\n  const out = { ...row };\n  out.state = 'DRAFT';\n  out.audit = true;"));
      check(repo, 'pins AC-24 same line in convertOffer', /lambda\/offers\.mjs \(watched\) changed, but not exactly as card-a declared/);
      const rows = Array.from({ length: 300 }, () => 'tick();'); repo.write('lambda/offers.mjs', `${rows.join('\n')}\n`); repo.commit('repetitive'); repo.mergeIntoDevelop('pr'); repo.branch('rep');
      rows[150] = 'tock();'; repo.write('lambda/offers.mjs', `${rows.join('\n')}\n`); repo.allow('card-z', repo.declare('card-z'));
      check(repo, 'pins AC-24 no unique place', /lambda\/offers\.mjs: a hunk's surrounding lines occur more than once in the start file even with 60 lines of context/); }
    { const { repo } = fixture(); const tf = repo.read('infra/iam.tf');
      const cases: [string, string, RegExp][] = [
        ['role re-pointed', tf.replace('role          = aws_iam_role.auth.arn', 'role          = aws_iam_role.offers.arn'), /infra\/aws_lambda_function\.auth: role = aws_iam_role\.offers\.arn/],
        ['attachment', `${tf}\nresource "aws_iam_role_policy_attachment" "admin" {\n  role       = aws_iam_role.auth.name\n  policy_arn = "arn:aws:iam::aws:policy/AdministratorAccess"\n}\n`, /infra\/aws_iam_role_policy_attachment\.admin: policy_arn = "arn:aws:iam::aws:policy\/AdministratorAccess"/],
        ['trust through a local', tf.replace('Principal = { Service = "lambda.amazonaws.com" }', 'Principal = { AWS = "*" }'), /infra\/locals\.lambda_trust: Allow sts:AssumeRole - null principal=\{"AWS":"\*"\}/],
        ['lambda permission', tf.replace('principal     = "apigateway.amazonaws.com"', 'principal     = "*"'), /infra\/aws_lambda_permission\.auth_api: principal = "\*"/],
        ['a role on another type', `${tf}\nresource "aws_cloudwatch_event_target" "job" {\n  rule     = "r"\n  arn      = "x"\n  role_arn = aws_iam_role.auth.arn\n}\n`, /infra\/aws_cloudwatch_event_target\.job: role_arn = aws_iam_role\.auth\.arn/],
      ];
      for (const [name, text, re] of cases) { repo.write('infra/iam.tf', text); check(repo, `pins AC-25 ${name}`, new RegExp(`new IAM line with no declaration: ${re.source}`)); }
      repo.write('infra/iam.tf', `${tf}\nresource "aws_iam_user_login_profile" "x" {\n  user = "u"\n}\n`);
      check(repo, 'pins AC-25 unknown type', /infra\/aws_iam_user_login_profile\.x: a resource type that looks like IAM but the checker does not know/);
      repo.write('infra/iam.tf', tf.replace('Action = ["s3:GetObject"], Resource = [for b', 'Action = ["s3:*"], Resource = [for b'));
      check(repo, 'pins AC-25 unreadable policy changed', /infra\/aws_iam_role_policy\.looped: a policy that cannot be read/);
      repo.write('infra/iam.tf', tf.replace('Resource = [for b in local.buckets', 'Resource = [ for b in local.buckets'));
      check(repo, 'pins AC-25 control: re-spaced only', 'pass'); }
    // Group B: new on purpose (old differs), so only the stated result is checked.
    await spotCheckCase('AC-2 group B (AC-8(ii) spot check)');
    await spotChoiceCase('AC-2 group B (AC-8(ii) spot check chosen by GITHUB_RUN_ID)');
    shallowCase('AC-2 group B (AC-10 shallow)');
    await scratchCase('AC-2 group B (AC-11(iii) scratch checkout)');
    quotedCase('AC-2 group B (AC-17 quoted names)');
  });

  test('AC-3 Speed, counted: at bd68e63 a cold ledger runs the permission check at most 20 times with at most 1 worktree add and 400 git processes; warm, the ledger runs it once (the spot check) and the timed check three times (start, tree, spot check)', async ({}, ti) => {
    once(ti.project.name);
    limit(8 * 60_000);
    const cold = coldNew();
    green(cold, 'cold ledger at bd68e63 (perm-cache.mjs write --json)');
    console.log(`cold ledger at bd68e63: ${cold.ms} ms, permission runs ${cold.py.length}, git ${cold.git.length}, worktree add ${cold.git.filter((l) => /^worktree add\b/.test(l)).length}`);
    expect.soft(cold.py.length, 'cold: permission check runs (20 distinct trees)').toBeLessThanOrEqual(20);
    expect.soft(cold.py.length, 'cold: the permission check does run (the stand-in sees it)').toBeGreaterThan(0);
    expect.soft(cold.git.filter((l) => /^worktree add\b/.test(l)).length, 'cold: git worktree add').toBeLessThanOrEqual(1);
    expect.soft(cold.git.length, 'cold: git processes').toBeLessThanOrEqual(400);
    const c = cache40();
    expect.soft(c.run?.status, `perm-cache.mjs write at bd68e63 exits 0\n${c.run?.err ?? 'perm-cache.mjs is missing'}`).toBe(0);
    const warm = warmNew(H40);
    green(warm, 'warm ledger at bd68e63');
    console.log(`warm ledger at bd68e63: ${warm.ms} ms, permission runs ${warm.py.length}, git ${warm.git.length}`);
    expect.soft(warm.py.length, 'warm ledger: one permission run, the spot check').toBe(1);
    const wc = warmCheck();
    green(wc, 'warm timed check at bd68e63');
    console.log(`warm timed check at bd68e63: ${wc.ms} ms, permission runs ${wc.py.length}`);
    expect.soft(wc.py.length, 'warm check: start and tree always run fresh, plus the spot check (F-1)').toBe(3);
  });

  test('AC-4 Speed, wall clock: on the runner, head bd68e63, median of 3: warm ledger at most 25 s, warm timed check at most 35 s', async ({}, ti) => {
    once(ti.project.name);
    limit(8 * 60_000);
    if (untilLanded('AC-4')) return;
    cacheNote();
    const l = timedLedger(H40).map((r) => r.ms);
    const c = timedCheck().map((r) => r.ms);
    console.log(`warm ledger at bd68e63: ${l.join(', ')} ms (median ${median(l)}); warm timed check: ${c.join(', ')} ms (median ${median(c)})`);
    for (const r of [...timedLedger(H40), ...timedCheck()]) expect.soft(r.status, `a timed run passes\n${short(r)}`).toBe(0);
    expect.soft(median(l), 'warm ledger, median of 3 (ms)').toBeLessThanOrEqual(25_000);
    expect.soft(median(c), 'warm timed check, median of 3 (ms)').toBeLessThanOrEqual(35_000);
  });

  test('AC-5 Growth: warm, median of 3, (time at bd68e63 - time at 61dc978) / 20 merges is at most 0.5 s per merge', async ({}, ti) => {
    once(ti.project.name);
    limit(8 * 60_000);
    if (untilLanded('AC-5')) return;
    cacheNote();
    const t40 = median(timedLedger(H40).map((r) => r.ms));
    const t20 = median(timedLedger(H20).map((r) => r.ms));
    console.log(`warm ledger: ${t40} ms at bd68e63, ${t20} ms at 61dc978: ${((t40 - t20) / 20).toFixed(0)} ms per merge`);
    expect.soft((t40 - t20) / 20, 'ms per merge, warm').toBeLessThanOrEqual(500);
  });

  test('AC-6 Undeclared IAM line: a grant with no declaration, on a history with permission merges, is red with old\'s message in the pull request check and in the ledger, cold and warm', async ({}, ti) => {
    once(ti.project.name);
    limit(4 * 60_000);
    const { repo } = fixture();
    permMerge(repo, 'card-a', cnj('PutItem'));
    permMerge(repo, 'card-b', cnj('UpdateItem'));
    repo.branch('grant', 'develop');
    addGrant(repo, 'offers', 'dynamodb:PutItem');
    check(repo, 'pull request with an undeclared grant', /^new IAM line with no declaration: infra\/aws_iam_role_policy\.offers: Allow dynamodb:PutItem aws_dynamodb_table\.offers\.arn null$/);
    repo.commit('undeclared grant');
    repo.mergeIntoDevelop('grant');
    permMerge(repo, 'card-c', cnj('Scan'));
    ledger(repo, 'the grant merged into develop', /^ledger: infra\/aws_iam_role_policy\.offers: "Allow dynamodb:PutItem aws_dynamodb_table\.offers\.arn null" is not at the cut-over and no declaration adds it$/);
  });

  test('AC-7 Undeclared watched-file change: one extra line in lambda/cognitoPostAuth/index.mjs is red with old\'s message, cold and warm', async ({}, ti) => {
    once(ti.project.name);
    limit(4 * 60_000);
    const { repo } = fixture();
    repo.checkout('develop');
    repo.branch('watch');
    repo.write('lambda/cognitoPostAuth/index.mjs', 'export async function handler(event) {\n  return event;\n}\n');
    repo.write(CONFIG, `${JSON.stringify({ note: 'fixture', watched: ['lambda/auth/index.mjs', 'lambda/offers.mjs', 'lambda/cognitoPostAuth/index.mjs'], iam_dirs: ['infra'] }, null, 2)}\n`);
    repo.commit('watch cognitoPostAuth');
    repo.mergeIntoDevelop('watch');
    permMerge(repo, 'card-a', cnj('PutItem'));
    repo.branch('extra', 'develop');
    repo.edit('lambda/cognitoPostAuth/index.mjs', '  return event;\n', '  event.response = { claimsOverrideDetails: {} };\n  return event;\n');
    check(repo, 'one extra line in a watched file', /^lambda\/cognitoPostAuth\/index\.mjs \(watched\) changed with no declaration\. The change is:\n[\s\S]*\+ {2}event\.response/);
  });

  test('AC-8 Forged cache: pickTrustedRun, and the fetch that uses it, take only develop\'s own nightly or push run with exactly one pins-perm-cache artifact; a forged entry is caught by the spot check, which GITHUB_RUN_ID chooses; the writer recomputes every entry', async ({}, ti) => {
    once(ti.project.name);
    limit(6 * 60_000);
    const mod = await cacheModule();
    expect(mod, 'perm-cache.mjs exists').not.toBeNull();
    expect(typeof mod.pickTrustedRun, 'perm-cache.mjs exports pickTrustedRun').toBe('function');
    // (i) the source filter, fed fake lists (nothing here calls GitHub)
    const REPO_NAME = 'obsydian-tech/hr-portal';
    const fp = ['a'.repeat(40), 'b'.repeat(40), 'c'.repeat(40)];
    let id = 1000;
    const run = (over: Record<string, unknown>) => ({ id: ++id, name: 'Pepla web', event: 'schedule', status: 'completed', conclusion: 'success', head_branch: 'develop', head_sha: fp[0], path: '.github/workflows/pepla-web.yml', head_repository: { full_name: REPO_NAME }, repository: { full_name: REPO_NAME }, ...over });
    const art = (runId: number, name = 'pins-perm-cache') => ({ id: runId * 10, name, expired: false, size_in_bytes: 10, archive_download_url: `https://example.invalid/${runId}`, workflow_run: { id: runId } });
    const pick = (runs: any[], artifacts: Record<number, any[]>) => mod.pickTrustedRun({ total_count: runs.length, workflow_runs: runs }, artifacts, fp, REPO_NAME);
    const control = run({});
    const ok = pick([control], { [control.id]: [art(control.id), art(control.id, 'acceptance-spec-seconds')] });
    expect.soft(ok?.run?.id, 'control: develop\'s nightly run with one pins-perm-cache artifact is picked').toBe(control.id);
    const push = run({ event: 'push' });
    expect.soft(pick([push], { [push.id]: [art(push.id)] })?.run?.id, 'D2 = yes: a push run on develop is trusted too').toBe(push.id);
    const refused: [string, any, any[] | null][] = [
      ['event pull_request', run({ event: 'pull_request' }), null],
      ['event workflow_dispatch', run({ event: 'workflow_dispatch' }), null],
      ['a push to a tag', run({ event: 'push', head_branch: 'v1.0.0' }), null],
      ['a push to another branch', run({ event: 'push', head_branch: 'main' }), null],
      ['another workflow path', run({ path: '.github/workflows/other.yml' }), null],
      ['a fork\'s head_repository', run({ head_repository: { full_name: 'someone/hr-portal' } }), null],
      ['a head_sha not on develop\'s first parent', run({ head_sha: 'd'.repeat(40) }), null],
      ['no pins-perm-cache artifact', run({}), []],
      ['two pins-perm-cache artifacts', run({}), ['two']],
    ];
    for (const [how, r, arts] of refused) {
      const list = arts === null ? [art(r.id)] : arts.length ? [art(r.id), { ...art(r.id), id: r.id * 10 + 1 }] : [art(r.id, 'something-else')];
      const res = pick([r], { [r.id]: list });
      expect.soft(res?.run ?? null, `refused: ${how}`).toBeNull();
      expect.soft(typeof res?.reason === 'string' && res.reason.length > 0, `refused: ${how} gives a reason`).toBe(true);
      const mixed = pick([r, control], { [r.id]: list, [control.id]: [art(control.id)] });
      expect.soft(mixed?.run?.id, `a newer refused run (${how}) does not hide the trusted one`).toBe(control.id);
    }
    // (i) end to end: perm-cache.mjs fetch against a stand-in for GitHub's API
    await fetchCase('AC-8(i) fetch');
    // (ii) the spot check, and the writer never copies an entry from an earlier cache (R-6)
    const s = await spotCheckCase('AC-8(ii)');
    if (s) {
      const again = writeCache(s.repo.dir, s.repo.git('rev-parse', 'HEAD'), cleanEnv({ PINS_PERM_CACHE: s.forgedPath }));
      const rewritten: any[] = s.mod.readCache(again.path) ?? [];
      const want = s.entries.find((e: any) => e.tree === s.tB)?.output;
      expect.soft(rewritten.find((e: any) => e.tree === s.tB)?.output, 'perm-cache.mjs write with a forged PINS_PERM_CACHE recomputes the entry (R-6)').toBe(want);
    }
    await spotChoiceCase('AC-8(ii) chosen by GITHUB_RUN_ID');
  });

  test('AC-9 Stale cache: an entry is used only when tree, script blob, Python version, arguments and format all match (the spot check still runs once); a script change between two merges runs Python twice on the same tree', async ({}, ti) => {
    once(ti.project.name);
    limit(4 * 60_000);
    const mod = await cacheModule();
    expect(mod, 'perm-cache.mjs exists and exports readCache and writeCache').not.toBeNull();
    const old = !landed(REPO);
    const { repo } = fixture();
    const mA = permMerge(repo, 'card-a', cnj('PutItem'));
    const gap = plainMerge(repo, 'gap');
    const mB = permMerge(repo, 'card-b', cnj('UpdateItem'));
    const [tCut, tA, tGap, tB] = [treeOf(repo, `${mA}^1`), treeOf(repo, mA), treeOf(repo, gap), treeOf(repo, mB)];
    const cold = runNode(PINS, ['ledger', '--json', '--root', repo.dir], { cwd: repo.dir, env: cleanEnv(), count: true });
    green(cold, 'control: cold ledger');
    const entries: any[] = mod.readCache(writeCache(repo.dir, repo.git('rev-parse', 'HEAD')).path) ?? [];
    expect.soft(entries.map((e) => e.tree).sort(), 'the writer recorded A\'s two trees and B\'s two trees').toEqual([tCut, tA, tGap, tB].sort());
    const stale = entries.flatMap((e) => ([tGap, tB].includes(e.tree)
      ? [{ ...e, script: '0'.repeat(40) }, { ...e, python: `${e.python} (another)` }, { ...e, args: [...(Array.isArray(e.args) ? e.args : [e.args]), '--strict'] }, { ...e, format: Number(e.format) + 1 }]
      : [e]));
    const path = join(mkdtempSync(join(TMP, 'stale-')), 'perm-cache.txt');
    mod.writeCache(path, stale);
    const warm = runNode(PINS, ['ledger', '--json', '--root', repo.dir], { cwd: repo.dir, env: cleanEnv({ PINS_PERM_CACHE: path }), count: true });
    same(warm, cold, 'stale entries for B: the answer equals cold');
    expect.soft([countOf(warm.py, tGap), countOf(warm.py, tB)], 'each B tree runs Python for its walk step (every B entry refused)').toEqual([1, 1]);
    expect.soft(countOf(warm.py, tCut) + countOf(warm.py, tA), 'A\'s trees run Python exactly once together: the spot check (A\'s entries are used)').toBe(1);
    if (old) same(warm, runNode(oldPins(REPO), ['ledger', '--json', '--root', repo.dir], { cwd: repo.dir, env: cleanEnv() }), 'stale entries: equal to old');
    // the script changes at merge k: k's "now" and k+1's "was" are the same tree with two scripts, so two runs
    const f = fixture().repo;
    permMerge(f, 'card-a', cnj('PutItem'));
    f.checkout('develop');
    f.branch('b-k');
    f.write('scripts/ci/check-permissions.py', `${f.read('scripts/ci/check-permissions.py')}# a new copy of the permission check\n`);
    f.write('perm.txt', `${f.read('perm.txt')}${cnj('Scan')} (lambda/auth/index.mjs:20)\n`);
    f.write('lambda/plain.mjs', `${f.read('lambda/plain.mjs')}// k\n`);
    f.allow('card-k', { card: 'card-k', permission_lines: [cnj('Scan')] });
    f.commit('card-k changes the permission check');
    const k = f.mergeIntoDevelop('b-k');
    permMerge(f, 'card-k1', cnj('BatchGetItem'));
    const r = judge(f, 'script changed at merge k', ['ledger', '--json'], 'pass');
    const cnt = runNode(PINS, ['ledger', '--json', '--root', f.dir], { cwd: f.dir, env: cleanEnv(), count: true });
    expect.soft(countOf(cnt.py, treeOf(f, k)), 'tree k runs twice: once with the old script (k\'s now), once with the new one (k+1\'s was)').toBe(2);
    void r;
  });

  test('AC-10 Shallow clone: on a depth-2 clone whose origin cannot be reached, ledger and check exit non-zero with "history is shallow"', async ({}, ti) => {
    once(ti.project.name);
    limit(3 * 60_000);
    shallowCase('AC-10');
  });

  test('AC-11 Killed run: a timed-out check is null and red; a cache cut short or with a wrong checksum is ignored (control: the whole file is used); the scratch checkout is clean after every move or the run stops before any permission check', async ({}, ti) => {
    once(ti.project.name);
    limit(5 * 60_000);
    // (i) a run stopped for time
    const killed = runPinsCheck(REPO, 2_000);
    expect.soft(killed.status, `a check stopped after 2 s has no exit status (${killed.ms} ms)`).toBeNull();
    expect.soft(killed.status === 0, 'and the locked callers read it as red').toBe(false);
    expect.soft(pinsMessage(killed), 'and the message says it was stopped').toMatch(/stopped after \d+ s/);
    // (ii) damaged cache files
    const { repo } = fixture();
    permMerge(repo, 'card-a', cnj('PutItem'));
    plainMerge(repo, 'gap');
    permMerge(repo, 'card-b', cnj('UpdateItem'));
    const cold = runNode(PINS, ['ledger', '--json', '--root', repo.dir], { cwd: repo.dir, env: cleanEnv(), count: true });
    green(cold, 'control: cold');
    const whole = writeCache(repo.dir, repo.git('rev-parse', 'HEAD')).path;
    const used = runNode(PINS, ['ledger', '--json', '--root', repo.dir], { cwd: repo.dir, env: cleanEnv({ PINS_PERM_CACHE: whole }), count: true });
    same(used, cold, 'control: the whole file gives the cold answer');
    expect.soft(used.py.length, `control: the whole file is used (fewer permission runs than cold's ${cold.py.length})`).toBeLessThan(cold.py.length);
    const text = existsSync(whole) ? readFileSync(whole) : Buffer.from('');
    const cut = join(mkdtempSync(join(TMP, 'cut-')), 'perm-cache.txt');
    copyFileSync(existsSync(whole) ? whole : join(repo.dir, 'perm.txt'), cut);
    truncateSync(cut, Math.floor(text.length / 2));
    const sum = join(mkdtempSync(join(TMP, 'sum-')), 'perm-cache.txt');
    const s = text.toString('utf8');
    writeFileSync(sum, s.includes('allowed: 10') ? s.replace('allowed: 10', 'allowed: 19') : Buffer.from(text.map((b, i) => (i === Math.floor(text.length / 2) ? b ^ 1 : b))));
    for (const [how, f] of [['cut short', cut], ['wrong checksum (one character of an entry changed)', sum]]) {
      const r = runNode(PINS, ['ledger', '--json', '--root', repo.dir], { cwd: repo.dir, env: cleanEnv({ PINS_PERM_CACHE: f }), count: true });
      same(r, cold, `a cache ${how}: the answer equals cold`);
      expect.soft(r.py.length, `a cache ${how} is ignored: Python runs for every permission tree`).toBe(cold.py.length);
    }
    // (iii) the scratch checkout
    await scratchCase('AC-11(iii)');
  });

  test('AC-12 Repairs, declarations, release and hotfix: a repair file added after the cache was written, a declaration edited in a later merge, a release pull request and a hotfix give the same answer as old, cold and warm', async ({}, ti) => {
    once(ti.project.name);
    limit(5 * 60_000);
    { // a repair file added after the cache was written
      const { repo } = fixture();
      permMerge(repo, 'card-a', cnj('PutItem'));
      repo.checkout('develop'); repo.branch('p1');
      repo.edit('lambda/auth/index.mjs', '  // step one\n', '  // step one\n  first();\n'); repo.allow('card-c1', repo.declare('card-c1')); repo.commit('card-c1');
      repo.branch('p2', 'develop');
      repo.edit('lambda/auth/index.mjs', '  const who = event.userName;\n', '  const who = event.userName;\n  second();\n'); repo.allow('card-c2', repo.declare('card-c2')); repo.commit('card-c2');
      repo.mergeIntoDevelop('p1');
      const m = repo.mergeIntoDevelop('p2');
      permMerge(repo, 'card-d', cnj('UpdateItem'));
      const before = repo.git('rev-parse', 'HEAD');
      ledger(repo, 'two declared merges whose sum differs', /changed, but not exactly as card-c2 declared/);
      const dir = mkdtempSync(join(TMP, 'rep-'));
      writeFileSync(join(dir, 'a'), `${repo.git('show', `${m}^1:lambda/auth/index.mjs`)}\n`); writeFileSync(join(dir, 'b'), `${repo.git('show', `${m}:lambda/auth/index.mjs`)}\n`);
      const combined = runNode(PINS, ['diff', join(dir, 'a'), join(dir, 'b')], { cwd: repo.dir }).out.replace(/\n$/, '');
      repo.allow(`ledger-${m}`, { card: `ledger-${m}`, merge: m, files: [{ path: 'lambda/auth/index.mjs', diff: combined }], why: 'repair' });
      repo.commit('pins.1: ledger repair');
      judge(repo, 'the repair added after the cache was written', ['ledger', '--json'], 'pass', { cacheHead: before });
    }
    { // a declaration edited in a later merge (lock first, then the build changes its declaration and carries it)
      const { repo } = fixture();
      permMerge(repo, 'card-a', cnj('PutItem'));
      repo.checkout('develop'); repo.branch('lock-x');
      repo.allow('card-x', { card: 'card-x', permission_lines: [cnj('Query2')] }); repo.commit('card-x lock'); repo.mergeIntoDevelop('lock-x');
      repo.branch('build-x');
      repo.allow('card-x', { card: 'card-x', permission_lines: [cnj('Scan')] });
      repo.write('perm.txt', `${repo.read('perm.txt')}${cnj('Scan')} (lambda/auth/index.mjs:30)\n`);
      repo.write('lambda/plain.mjs', `${repo.read('lambda/plain.mjs')}// x\n`);
      repo.commit('card-x build edits its declaration');
      repo.mergeIntoDevelop('build-x');
      ledger(repo, 'a declaration edited in a later merge', 'pass');
      repo.branch('edit-spent');
      repo.allow('card-a', { card: 'card-a', permission_lines: [cnj('PutItem')], why: 'edited after it was spent' });
      check(repo, 'a spent declaration edited by a pull request', /allow\/card-a\.json was spent by [0-9a-f]{9} and is changed here/);
    }
    { // release and hotfix pull requests into main
      const { repo } = fixture();
      repo.checkout('develop');
      repo.git('branch', 'main');
      permMerge(repo, 'card-a', cnj('PutItem'));
      permMerge(repo, 'card-b', cnj('UpdateItem'));
      const head = repo.git('rev-parse', 'develop');
      repo.git('update-ref', 'refs/remotes/origin/develop', 'develop');
      repo.checkout('main');
      repo.git('merge', '-q', '--no-ff', '--no-edit', 'develop');
      const gh = { GITHUB_ACTIONS: 'true', GITHUB_EVENT_NAME: 'pull_request', PINS_BASE_REF: 'main' };
      check(repo, 'release pull request (ledger only, to its head)', (r, w) => { expect.soft(r.json?.mode, `(${w})`).toBe('release: ledger only'); green(r, `release (${w})`); }, { env: { ...gh, PINS_PR_HEAD: head }, cacheHead: head });
      repo.git('reset', '-q', '--hard', 'HEAD^1');
      repo.branch('hotfix', 'main');
      repo.edit('lambda/offers.mjs', "out.state = 'DRAFT';\n  return out;\n}\n\nexport function convertOffer", "out.state = 'HOT';\n  return out;\n}\n\nexport function convertOffer");
      repo.commit('hotfix');
      repo.checkout('main');
      repo.git('merge', '-q', '--no-ff', '--no-edit', 'hotfix');
      check(repo, 'hotfix pull request (judged against main)', /lambda\/offers\.mjs \(watched\) changed with no declaration/, { env: { ...gh, PINS_PR_HEAD: repo.git('rev-parse', 'hotfix') }, cacheHead: head });
    }
  });

  test('AC-13 Only trusted runs write: every pins-perm-cache upload is limited to the nightly run or the pins-cache job on a push to develop; writer and upload come before any npm step; the fetch comes before npm ci in the Pins job and the shards; the Pins job keeps its guard', async ({}, ti) => {
    once(ti.project.name);
    const wf = readFileSync(join(REPO, '.github', 'workflows', 'pepla-web.yml'), 'utf8');
    const jobsAt = wf.indexOf('\njobs:\n');
    const heads = [...wf.slice(jobsAt).matchAll(/\n {2}([A-Za-z0-9_-]+):\n/g)].map((m) => ({ name: m[1], at: jobsAt + (m.index ?? 0) }));
    const jobs = new Map(heads.map((h, i) => [h.name, wf.slice(h.at, i + 1 < heads.length ? heads[i + 1].at : wf.length)]));
    const steps = (job: string) => { const t = jobs.get(job) ?? ''; const at = t.indexOf('\n    steps:\n'); return at < 0 ? [] : t.slice(at).split(/\n {6}- /).slice(1); };
    const jobIf = (job: string) => /\n {4}if: (.*)\n/.exec(jobs.get(job) ?? '')?.[1]?.trim() ?? '';
    const stepIf = (s: string) => /(?:^|\n) {8}if: (.*)/.exec(s)?.[1]?.trim() ?? '';
    const unwrap = (c: string) => c.replace(/^\$\{\{\s*/, '').replace(/\s*\}\}$/, '').trim();
    const isNpm = (s: string) => /(?:^|\n)\s*run:[\s\S]*\b(npm|npx)\b/.test(s);
    const firstNpm = (job: string) => { const i = steps(job).findIndex(isNpm); return i < 0 ? Infinity : i; };
    const SCHEDULE = "github.event_name == 'schedule'";
    const PUSH_DEVELOP = "github.event_name == 'push' && github.ref == 'refs/heads/develop'";
    let uploads = 0;
    for (const [name] of jobs) {
      const st = steps(name);
      st.forEach((s, i) => {
        if (!(/actions\/upload-artifact/.test(s) && /\bname:\s*pins-perm-cache\b/.test(s))) return;
        uploads++;
        const ok = (name === 'pins-cache' && unwrap(jobIf(name)) === PUSH_DEVELOP) || unwrap(stepIf(s)) === SCHEDULE || unwrap(jobIf(name)) === SCHEDULE;
        expect.soft(ok, `job ${name}: the pins-perm-cache upload runs only on the nightly run or in pins-cache on a push to develop (job if "${jobIf(name)}", step if "${stepIf(s)}")`).toBe(true);
        const w = st.findIndex((x) => /perm-cache\.mjs write\b/.test(x));
        expect.soft(w >= 0 && w < i, `job ${name}: the perm-cache.mjs write step comes before the upload`).toBe(true);
        if (w >= 0) {
          expect.soft(st[w], `job ${name}: the writer runs node on perm-cache.mjs directly`).toMatch(/\bnode\s+\S*perm-cache\.mjs write\b/);
          if (name !== 'pins-cache') expect.soft(unwrap(stepIf(st[w])) === SCHEDULE || unwrap(jobIf(name)) === SCHEDULE, `job ${name}: the writer runs on the nightly run only`).toBe(true);
        }
        expect.soft(w < firstNpm(name) && i < firstNpm(name), `job ${name}: writer and upload come before any npm step`).toBe(true);
      });
    }
    expect.soft(uploads, 'the workflow uploads pins-perm-cache (the nightly run, and pins-cache on a push to develop)').toBeGreaterThanOrEqual(2);
    expect.soft(jobs.has('pins-cache'), 'a pins-cache job (D2)').toBe(true);
    expect.soft(unwrap(jobIf('pins-cache')), 'pins-cache runs only on a push to develop').toBe(PUSH_DEVELOP);
    expect.soft(firstNpm('pins-cache'), 'pins-cache has no npm step at all').toBe(Infinity);
    const between = /\n {2}pins:\n([\s\S]*?)\n {2}acceptance:\n/.exec(wf)?.[1] ?? '';
    expect.soft(between.includes('\n  pins-cache:'), 'pins-cache is not inside the text pins.spec.ts AC-3 reads').toBe(false);
    for (const job of ['pins', 'acceptance-shard']) {
      const st = steps(job);
      const f = st.findIndex((x) => /perm-cache\.mjs fetch\b/.test(x));
      expect.soft(f >= 0 && f < firstNpm(job), `job ${job}: the cache is fetched before npm ci`).toBe(true);
      const t = st.find((x) => /npm run e2e:acceptance/.test(x)) ?? '';
      expect.soft(t, `job ${job}: the test step gets PINS_PERM_CACHE`).toMatch(/\n\s+PINS_PERM_CACHE: /);
    }
    const pins = jobs.get('pins') ?? '';
    expect.soft(pins, 'the Pins job still skips pushes').toMatch(/\n {4}if: github\.event_name != 'push'\n/);
    expect.soft(pins, 'the Pins job has no continue-on-error').not.toMatch(/continue-on-error/);
    expect.soft(pins, 'the Pins job runs pins.spec.ts and pins-speed.spec.ts').toMatch(/npm run e2e:acceptance -- --retries=0 --workers=1 --project=desktop-1280 pins\.spec\.ts pins-speed\.spec\.ts/);
  });

  test('AC-14 Locked callers still pass: none of their files changes, the six iam callers pass, and the check call the five check callers make passes with the new pins.mjs on this tree', async ({}, ti) => {
    once(ti.project.name);
    limit(12 * 60_000);
    if (untilLanded('AC-14')) return;
    const files = ['nh-370.spec.ts', 'nh-371.spec.ts', 'nh-371-daily.spec.ts', 'nh-372.spec.ts', 'nh-373.spec.ts', 'nh-388.spec.ts', 'nh-388-b.spec.ts', 'nh-390.spec.ts', 'nh-391.spec.ts', 'nh-393.spec.ts', 'nh-406.spec.ts', 'pins.spec.ts', 'support/nh-413/pins-check.ts'].map((f) => `${ACC}/${f}`);
    const start = startOf(REPO);
    const changed = new Set([...gitOk(REPO, 'diff', '--name-only', start).split('\n'), ...gitOk(REPO, 'ls-files', '-o', '--exclude-standard').split('\n')]);
    expect.soft(files.filter((f) => changed.has(f)), 'no locked caller file is in this change').toEqual([]);
    // The five check callers make this exact call (text mode, start found by the checker); one run stands for the five.
    const c = runNode(PINS, ['check', '--root', REPO], { cwd: REPO, env: { ...process.env, PINS_PERM_CACHE: process.env['PINS_PERM_CACHE'] ?? cache40().path } });
    expect.soft(c.status, `pins.mjs check --root REPO passes\n${c.out.slice(-600)}${c.err.slice(-600)}`).toBe(0);
    expect.soft(c.out, 'with the line nh-390, nh-391 and nh-393 read').toContain('ok: every guarded change is declared exactly');
    // The iam callers, run as they are (each by its own title).
    const iamCallers: [string, string][] = [['nh-388.spec.ts', 'AC-A5 No new IAM role'], ['nh-388-b.spec.ts', 'AC-B9 Exactly five new IAM lines'], ['nh-390.spec.ts', 'AC-A8 No web address'], ['nh-391.spec.ts', 'AC-A12 Permissions exact'], ['nh-393.spec.ts', 'AC-A11 Permissions exact'], ['nh-406.spec.ts', 'AC-8 Permissions, exactly']];
    for (const [file, title] of iamCallers) {
      const out = mkdtempSync(join(TMP, 'pw-'));
      const r = spawnSync('npx', ['playwright', 'test', '-c', 'e2e/acceptance/playwright.config.ts', '--project=desktop-1280', '--workers=1', '--retries=0', '--reporter=line', '--output', out, '--grep', title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), `e2e/acceptance/${file}`], {
        cwd: join(REPO, 'pepla-web'), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, env: { ...process.env, E2E_BASE_URL: process.env['E2E_BASE_URL'] ?? 'http://localhost:1', PINS_PERM_CACHE: process.env['PINS_PERM_CACHE'] ?? cache40().path },
      });
      const text = `${r.stdout}${r.stderr}`;
      expect.soft(r.status === 0 && /\b1 passed\b/.test(text), `${file} "${title}" passes with the new pins.mjs\n${text.slice(-1500)}`).toBe(true);
    }
  });

  test('AC-15 The pull request\'s own runs are fresh (F-1): a forged cache entry for the start\'s tree that already lists the new line X does not hide X; the check is red with old\'s "new permission line" problem, cold and warm', async ({}, ti) => {
    once(ti.project.name);
    limit(3 * 60_000);
    const { repo } = fixture();
    permMerge(repo, 'card-a', cnj('PutItem'));
    const start = plainMerge(repo, 'quiet'); // R-1: the start is a merge with no permission run
    repo.branch('pr-x', 'develop');
    const X = cnj('BatchGetItem');
    repo.write('perm.txt', `${repo.read('perm.txt')}${X} (lambda/auth/index.mjs:40)\n`);
    repo.write('lambda/plain.mjs', `${repo.read('lambda/plain.mjs')}// x\n`);
    const want = /^new permission line with no declaration: could not judge auth dynamodb:BatchGetItem - name not readable$/;
    const cold = runNode(PINS, ['check', '--json', '--root', repo.dir], { cwd: repo.dir, env: cleanEnv() });
    red(cold, want, 'cold');
    const mod = await cacheModule();
    let forgedPath = join(TMP, 'no-cache-here.txt');
    if (mod) {
      const entries: any[] = mod.readCache(writeCache(repo.dir, start).path) ?? [];
      expect.soft(entries.length, 'the writer recorded the ledger\'s permission results').toBeGreaterThan(0);
      const listsX = spawnSync('python3', [join(repo.dir, 'scripts', 'ci', 'check-permissions.py'), '--root', repo.dir, '--mode', 'report', '--summary', ''], { encoding: 'utf8' }).stdout;
      expect.soft(listsX, 'the forged output lists X').toContain('BatchGetItem');
      forgedPath = join(mkdtempSync(join(TMP, 'f1-')), 'perm-cache.txt');
      mod.writeCache(forgedPath, [...entries, { ...entries[0], tree: treeOf(repo, start), output: listsX }]);
    } else test.info().annotations.push({ type: 'note', description: 'perm-cache.mjs is not in this tree: the warm run has no cache to forge.' });
    const warm = runNode(PINS, ['check', '--json', '--root', repo.dir], { cwd: repo.dir, env: cleanEnv({ PINS_PERM_CACHE: forgedPath }) });
    red(warm, want, 'warm, with a forged entry for the start\'s tree');
    same(warm, cold, 'the forged start entry changes nothing');
    if (!landed(REPO)) same(cold, runNode(oldPins(REPO), ['check', '--json', '--root', repo.dir], { cwd: repo.dir, env: cleanEnv() }), 'equal to old');
  });

  test('AC-16 Copies and folder lists (F-4): an IAM file copied into a new folder is a new owner, red as old; an iam_dirs change followed by an IAM change gives old\'s answer, cold and warm', async ({}, ti) => {
    once(ti.project.name);
    limit(3 * 60_000);
    { const { repo } = fixture();
      permMerge(repo, 'card-a', cnj('PutItem'));
      repo.branch('copy', 'develop');
      repo.write('infra/mod2/iam.tf', repo.read('infra/iam.tf'));
      check(repo, 'an IAM file copied into infra/mod2 (same blob)', /^new IAM line with no declaration: infra\/mod2\/aws_iam_role_policy\.auth: Allow dynamodb:GetItem aws_dynamodb_table\.people\.arn null$/);
      const iam = JSON.parse(runNode(PINS, ['iam', '--root', repo.dir], { cwd: repo.dir }).out || '{}');
      expect.soft([iam.owners?.['infra/aws_iam_role_policy.auth']?.file, iam.owners?.['infra/mod2/aws_iam_role_policy.auth']?.file], 'iam keeps both owners, each with its own file').toEqual(['infra/iam.tf', 'infra/mod2/iam.tf']);
      repo.commit('copy'); const m = repo.mergeIntoDevelop('copy');
      permMerge(repo, 'card-b', cnj('UpdateItem'));
      ledger(repo, 'the copy merged into develop', /^ledger: infra\/mod2\/aws_iam_role_policy\.auth: "Allow dynamodb:GetItem aws_dynamodb_table\.people\.arn null" is not at the cut-over and no declaration adds it$/);
      const at = JSON.parse(runNode(PINS, ['iam', '--at', m, '--root', repo.dir], { cwd: repo.dir }).out || '{}');
      expect.soft([at.owners?.['infra/aws_iam_role_policy.auth']?.file, at.owners?.['infra/mod2/aws_iam_role_policy.auth']?.file], 'iam --at the merge keeps both owners').toEqual(['infra/iam.tf', 'infra/mod2/iam.tf']); }
    { const { repo } = fixture();
      permMerge(repo, 'card-a', cnj('PutItem'));
      repo.checkout('develop'); repo.branch('dirs');
      repo.write(CONFIG, `${JSON.stringify({ note: 'fixture', watched: ['lambda/auth/index.mjs', 'lambda/offers.mjs'], iam_dirs: ['infra', 'infra2'] }, null, 2)}\n`);
      repo.write('lambda/plain.mjs', `${repo.read('lambda/plain.mjs')}// dirs\n`);
      repo.commit('iam_dirs gains infra2'); repo.mergeIntoDevelop('dirs');
      repo.branch('grant2');
      repo.write('infra2/extra.tf', ODD_TF('extra'));
      repo.commit('a grant in the new folder'); repo.mergeIntoDevelop('grant2');
      permMerge(repo, 'card-b', cnj('UpdateItem'));
      ledger(repo, 'iam_dirs changed at merge k, an IAM change at k+1', /^ledger: infra2\/aws_iam_role_policy\.extra: "Allow iam:PassRole \* null" is not at the cut-over and no declaration adds it$/);
      repo.branch('shrink', 'develop');
      repo.write(CONFIG, `${JSON.stringify({ note: 'fixture', watched: ['lambda/auth/index.mjs', 'lambda/offers.mjs'], iam_dirs: ['infra'] }, null, 2)}\n`);
      repo.write('infra2/extra.tf', ODD_TF('extra').replace('iam:PassRole', 'iam:*'));
      check(repo, 'a pull request that drops infra2 from iam_dirs and widens a grant there (iam_dirs come from the start)', /^new IAM line with no declaration: infra2\/aws_iam_role_policy\.extra: Allow iam:\* \* null$/); }
  });

  test('AC-17 Quoted file names (F-3): infra/rôle.tf and infra/q"x.tf, each with an undeclared Allow iam:PassRole *, are red with "new IAM line with no declaration" when committed on the pull request\'s branch (as the same text under a plain name is) and when left on disk, and iam lists both owners', async ({}, ti) => {
    once(ti.project.name);
    limit(4 * 60_000);
    quotedCase('AC-17');
  });
});
