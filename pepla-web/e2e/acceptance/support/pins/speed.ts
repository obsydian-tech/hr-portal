import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ACC, ALLOW, PINS, Repo, baseRepo, cleanEnv } from './fixture';

/**
 * NH-415 (lock pins.1) test support for pins-speed.spec.ts: runs of pins.mjs (today's at the start, "old", and this tree's,
 * "new"), with a PATH stand-in that counts git and permission-check processes, small repositories with permission merges, and
 * the "equal" rule of the spec (section 5). Nothing here calls GitHub, AWS or any AI.
 */
export const CACHE_TOOL = join(__dirname, 'perm-cache.mjs');
export const SPEED_SPEC = 'pins-speed.spec.ts';
export const TMP = mkdtempSync(join(tmpdir(), 'pins-speed-'));

/** Slow local machines only (the GitHub runner never sets it): multiplies every test's own time limit. */
export const SCALE = Math.max(1, Number(process.env['PINS_SPEED_TIMEOUT_SCALE'] ?? '1') || 1);

export function git(cwd: string, ...args: string[]): { status: number | null; out: string; err: string } {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, env: cleanEnv() });
  return { status: r.status, out: (r.stdout ?? '').trim(), err: r.stderr ?? '' };
}
export function gitOk(cwd: string, ...args: string[]): string {
  const r = git(cwd, ...args);
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.err}`);
  return r.out;
}

/** The pull request's start, found the way pins.mjs finds it (merge checkout's first parent on GitHub, else the merge-base). */
export function startOf(root: string): string {
  if (process.env['GITHUB_ACTIONS'] === 'true' && process.env['GITHUB_EVENT_NAME'] === 'pull_request') return gitOk(root, 'rev-parse', 'HEAD^1');
  for (const ref of ['origin/develop', 'develop']) {
    const b = git(root, 'merge-base', 'HEAD', ref);
    if (b.status === 0 && b.out) return b.out;
  }
  throw new Error('no start: neither origin/develop nor develop is known');
}
/** True once the start holds pins-speed.spec.ts (NH-415 has merged). */
export const landed = (root: string): boolean => git(root, 'cat-file', '-e', `${startOf(root)}:${ACC}/${SPEED_SPEC}`).status === 0;

let oldFile: string | undefined;
/** "Old": the start's own pins.mjs, copied out of git into a temp folder. */
export function oldPins(root: string): string {
  if (oldFile) return oldFile;
  const dir = mkdtempSync(join(TMP, 'old-'));
  const r = spawnSync('git', ['show', `${startOf(root)}:${ACC}/support/pins/pins.mjs`], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`the start has no pins.mjs: ${r.stderr}`);
  writeFileSync(join(dir, 'pins.mjs'), r.stdout);
  oldFile = join(dir, 'pins.mjs');
  return oldFile;
}

// ---------------------------------------------------------------- counting processes (a PATH stand-in, not the checker's own stats)

const which = (cmd: string): string => {
  const r = spawnSync('sh', ['-c', `command -v ${cmd}`], { encoding: 'utf8' });
  if (r.status !== 0 || !r.stdout.trim()) throw new Error(`${cmd} not found`);
  return r.stdout.trim();
};
let shim: string | undefined;
/**
 * A folder with `git` and `python3` that log each call and run the real program. A permission-check run (its arguments name
 * check-permissions or hold "--mode report") logs the tree of its --root folder.
 */
export function shimDir(): string {
  if (shim) return shim;
  const realGit = which('git');
  const realPy = which('python3');
  shim = mkdtempSync(join(TMP, 'shim-'));
  writeFileSync(join(shim, 'git'), `#!/bin/sh\nprintf '%s\\n' "$*" >> "$PINS_SHIM_LOG.git"\nexec "${realGit}" "$@"\n`);
  writeFileSync(join(shim, 'python3'), [
    '#!/bin/sh',
    'case "$*" in',
    '  *check-permissions*|*"--mode report"*)',
    '    r=""; p=""; for a in "$@"; do if [ "$p" = "--root" ]; then r="$a"; fi; p="$a"; done',
    `    t=$(cd "$r" 2>/dev/null && "${realGit}" rev-parse 'HEAD^{tree}' 2>/dev/null)`,
    '    printf \'%s\\t%s\\n\' "$t" "$r" >> "$PINS_SHIM_LOG.py" ;;',
    'esac',
    `exec "${realPy}" "$@"`,
    '',
  ].join('\n'));
  chmodSync(join(shim, 'git'), 0o755);
  chmodSync(join(shim, 'python3'), 0o755);
  return shim;
}

export interface Run {
  status: number | null;
  out: string;
  err: string;
  json?: any;
  ms: number;
  /** Trees the permission check ran on (one per run), when counted. */
  py: string[];
  /** git command lines, when counted. */
  git: string[];
}

let runN = 0;
/** Runs a pins.mjs (or perm-cache.mjs) as a program. `count`: through the PATH stand-in. */
export function runNode(file: string, args: string[], o: { cwd: string; env?: NodeJS.ProcessEnv; count?: boolean; timeoutMs?: number }): Run {
  const env: NodeJS.ProcessEnv = { ...(o.env ?? cleanEnv()) };
  let log = '';
  if (o.count) {
    log = join(TMP, `log-${process.pid}-${++runN}`);
    env['PATH'] = `${shimDir()}:${env['PATH'] ?? ''}`;
    env['PINS_SHIM_LOG'] = log;
  }
  const t0 = Date.now();
  const r = spawnSync(process.execPath, [file, ...args], { cwd: o.cwd, encoding: 'utf8', env, maxBuffer: 256 * 1024 * 1024, timeout: o.timeoutMs });
  const ms = Date.now() - t0;
  let json: any;
  if (args.includes('--json')) { try { json = JSON.parse(r.stdout); } catch { json = undefined; } }
  const lines = (f: string) => (existsSync(f) ? readFileSync(f, 'utf8').split('\n').filter(Boolean) : []);
  return { status: r.status, out: r.stdout ?? '', err: r.stderr ?? '', json, ms, py: o.count ? lines(`${log}.py`).map((l) => l.split('\t')[0]) : [], git: o.count ? lines(`${log}.git`) : [] };
}

/** The environment for runs on this repository: no cache, no release or hotfix mode, no stats, nothing from the outer run. */
export function realEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(process.env)) if (!/^(PINS_|GITHUB_RUN_ID$)/.test(k)) env[k] = v;
  return { ...env, ...extra };
}

// ---------------------------------------------------------------- "equal" (spec section 5)

const TMP_RE = new RegExp(`${tmpdir().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/[^\\s'"(),:]*`, 'g');
/** A run's verdict as compared: --json output with problems as a sorted set, temp paths replaced; else stdout. Plus the status. */
export function verdict(r: Run): unknown {
  if (r.json !== undefined && r.json !== null && typeof r.json === 'object' && !Array.isArray(r.json)) {
    const j = { ...r.json };
    if (Array.isArray(j.problems)) j.problems = [...new Set(j.problems.map((p: string) => String(p).replace(TMP_RE, '<tmp>')))].sort();
    return { status: r.status, json: j };
  }
  return { status: r.status, stdout: r.out.replace(TMP_RE, '<tmp>') };
}
export const short = (r: Run) => `exit ${r.status}; ${(r.json?.problems ?? [r.err || r.out]).join('\n').slice(0, 2500)}`;

// ---------------------------------------------------------------- the cache tool, as the test calls it

/** perm-cache.mjs as a module (null today: the file does not exist yet). */
export async function cacheModule(): Promise<any | null> {
  if (!existsSync(CACHE_TOOL)) return null;
  return import(pathToFileURL(CACHE_TOOL).href);
}
/**
 * Writes a cache for `head` with `perm-cache.mjs write --json`, which walks the ledger cold once and prints the ledger's answer
 * (so one cold walk serves the comparison, the counts and the warm cache). Without the tool it returns a path that does not
 * exist (a "warm" run is then a cold run).
 */
export function writeCache(root: string, head: string, env: NodeJS.ProcessEnv = cleanEnv(), count = false): { path: string; run?: Run } {
  const path = join(mkdtempSync(join(TMP, 'cache-')), 'perm-cache.txt');
  if (!existsSync(CACHE_TOOL)) return { path };
  const run = runNode(CACHE_TOOL, ['write', '--root', root, '--head', head, '--out', path, '--json'], { cwd: root, env, count });
  return { path, run };
}

// ---------------------------------------------------------------- small repositories with permission merges

/** The fixture's own fake permission check prints perm.txt; a merge that adds a line there and touches lambda/ runs it. */
export function permMerge(repo: Repo, card: string, declared: string, undeclared?: string): string {
  repo.checkout('develop');
  repo.branch(`b-${card}`);
  repo.write('perm.txt', `${repo.read('perm.txt')}${declared} (lambda/auth/index.mjs:9)\n${undeclared ? `${undeclared} (lambda/auth/index.mjs:12)\n` : ''}`);
  repo.write('lambda/plain.mjs', `${repo.read('lambda/plain.mjs')}// ${card}\n`);
  repo.allow(card, { card, permission_lines: [declared] });
  repo.commit(card);
  return repo.mergeIntoDevelop(`b-${card}`);
}
/** A develop merge with no declaration and no permission run. */
export function plainMerge(repo: Repo, name: string): string {
  repo.checkout('develop');
  repo.branch(`b-${name}`);
  repo.write('lambda/shared/other.mjs', `${repo.read('lambda/shared/other.mjs')}// ${name}\n`);
  repo.commit(name);
  return repo.mergeIntoDevelop(`b-${name}`);
}
export const cnj = (what: string) => `could not judge auth dynamodb:${what} - name not readable`;
export const treeOf = (repo: Repo, rev: string) => repo.git('rev-parse', `${rev}^{tree}`);

/** pins.mjs on a fixture: old (start's), new cold, new warm (cache written by perm-cache.mjs write at `cacheHead`). */
export function fixtureRuns(repo: Repo, args: string[], o: { env?: Record<string, string>; cacheHead?: string; old: boolean; count?: boolean }) {
  const env = cleanEnv(o.env ?? {});
  const full = [...args, '--root', repo.dir];
  const head = o.cacheHead ?? (args[0] === 'ledger' ? repo.git('rev-parse', 'HEAD') : mergeBaseOrHead(repo));
  const cold = runNode(PINS, full, { cwd: repo.dir, env, count: o.count });
  // only check, ledger and declare read the cache; the other commands run twice the same way
  const cache = ['check', 'ledger', 'declare'].includes(args[0]) ? writeCache(repo.dir, head) : { path: join(TMP, 'no-cache-here.txt') };
  const warm = runNode(PINS, full, { cwd: repo.dir, env: { ...env, PINS_PERM_CACHE: cache.path }, count: o.count });
  const old = o.old ? runNode(oldPins(REPO), full, { cwd: repo.dir, env, count: o.count }) : undefined;
  return { cold, warm, old, cache };
}
function mergeBaseOrHead(repo: Repo): string {
  for (const ref of ['origin/develop', 'develop']) {
    const r = spawnSync('git', ['merge-base', 'HEAD', ref], { cwd: repo.dir, encoding: 'utf8' });
    if (r.status === 0 && r.stdout.trim()) return r.stdout.trim();
  }
  return repo.git('rev-parse', 'HEAD');
}
// ---------------------------------------------------------------- a stand-in for GitHub's Actions API on 127.0.0.1 (AC-8, fetch)

const CRC = Array.from({ length: 256 }, (_v, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
/** A zip file that holds one file, stored (method 0), the shape GitHub serves an artifact in. */
export function storedZip(name: string, data: Buffer): Buffer {
  const n = Buffer.from(name, 'utf8');
  const crc = crc32(data);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6); local.writeUInt16LE(0, 8);
  local.writeUInt32LE(crc, 14); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(n.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(0x0800, 8); central.writeUInt16LE(0, 10);
  central.writeUInt32LE(crc, 16); central.writeUInt32LE(data.length, 20); central.writeUInt32LE(data.length, 24); central.writeUInt16LE(n.length, 28);
  central.writeUInt32LE(0, 42);
  const cdOffset = local.length + n.length + data.length;
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length + n.length, 12); end.writeUInt32LE(cdOffset, 16);
  return Buffer.concat([local, n, data, central, n, end]);
}

export interface FakeRun { run: Record<string, unknown> & { id: number }; artifacts: { name: string; zip: Buffer }[] }
/**
 * A node:http server on 127.0.0.1 that answers the three calls `perm-cache.mjs fetch` makes, whatever the query string:
 * GET /repos/<repo>/actions/workflows/pepla-web.yml/runs (the runs, in the order given: newest first, as GitHub lists them),
 * GET /repos/<repo>/actions/runs/<id>/artifacts, and the artifacts' own download addresses on this server. `seen` lists every
 * path asked for. Nothing here reaches GitHub.
 */
export async function fakeGitHub(repo: string, runs: FakeRun[]): Promise<{ url: string; seen: string[]; close: () => Promise<void> }> {
  const seen: string[] = [];
  let url = '';
  const server = createServer((req, res) => {
    const path = (req.url ?? '').split('?')[0];
    seen.push(path);
    const json = (body: unknown) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
    if (path === `/repos/${repo}/actions/workflows/pepla-web.yml/runs`) return json({ total_count: runs.length, workflow_runs: runs.map((r) => r.run) });
    const a = /^\/repos\/(.+)\/actions\/runs\/(\d+)\/artifacts$/.exec(path);
    const r = a && a[1] === repo ? runs.find((x) => String(x.run.id) === a[2]) : undefined;
    if (r) {
      return json({
        total_count: r.artifacts.length,
        artifacts: r.artifacts.map((x, i) => ({ id: r.run.id * 100 + i, name: x.name, expired: false, size_in_bytes: x.zip.length, archive_download_url: `${url}/download/${r.run.id}/${i}`, workflow_run: { id: r.run.id, head_sha: r.run['head_sha'] } })),
      });
    }
    const d = /^\/download\/(\d+)\/(\d+)$/.exec(path);
    const z = d ? runs.find((x) => String(x.run.id) === d[1])?.artifacts[Number(d[2])] : undefined;
    if (z) { res.writeHead(200, { 'content-type': 'application/zip', 'content-length': z.zip.length }); return res.end(z.zip); }
    res.writeHead(404, { 'content-type': 'application/json' });
    res.end('{"message":"Not Found"}');
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', () => ok()));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { url, seen, close: () => new Promise<void>((ok) => { server.closeAllConnections?.(); server.close(() => ok()); }) };
}

/** Runs a node program without blocking this process (the stand-in server above answers on this process's event loop). */
export function runNodeAsync(file: string, args: string[], o: { cwd: string; env: NodeJS.ProcessEnv; timeoutMs: number }): Promise<{ status: number | null; out: string; err: string }> {
  return new Promise((done) => {
    const p = spawn(process.execPath, [file, ...args], { cwd: o.cwd, env: o.env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    p.stdout.on('data', (b) => { out += b; });
    p.stderr.on('data', (b) => { err += b; });
    const t = setTimeout(() => p.kill('SIGKILL'), o.timeoutMs);
    p.on('close', (status) => { clearTimeout(t); done({ status, out, err }); });
  });
}
/** The environment for `fetch` against the stand-in: no proxy, no outer GitHub variables, only the three the fetch reads. */
export function fetchEnv(api: string, repo: string): NodeJS.ProcessEnv {
  const env = cleanEnv({ GITHUB_API_URL: api, GH_TOKEN: 'x', GITHUB_REPOSITORY: repo, NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost' });
  for (const k of ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'all_proxy', 'NODE_USE_ENV_PROXY', 'GITHUB_TOKEN']) delete env[k];
  return env;
}

/** This repository (the one the tests are in). */
export const REPO = resolve(__dirname, '..', '..', '..', '..', '..');

export { ACC, ALLOW, Repo, baseRepo, cleanEnv, PINS };

/** Deletes a folder even when a test made parts of it read-only. */
export function removeAll(dir: string): void {
  const walk = (d: string) => {
    try { chmodSync(d, 0o755); } catch { /* gone */ }
    let names: string[] = [];
    try { names = readdirSync(d); } catch { return; }
    for (const n of names) { const p = join(d, n); try { if (statSync(p).isDirectory()) walk(p); } catch { /* gone */ } }
  };
  walk(dir);
  rmSync(dir, { recursive: true, force: true });
}
