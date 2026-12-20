import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { type IncomingMessage, type ServerResponse, createServer } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { cleanEnv } from './fixture';

/**
 * NH-420 (lock pins.3) test support for pins-fetch.spec.ts: a stand-in for GitHub's API on 127.0.0.1 that pages, hangs and stalls,
 * a git server that never answers, small develop repositories and their clones, and a runner that times `perm-cache.mjs fetch`.
 * The locked fakeGitHub in speed.ts ignores `?page=` and cannot hang, so it is not used here. Nothing here reaches GitHub.
 */
export const CACHE_TOOL = join(__dirname, 'perm-cache.mjs');
export const REPO_NAME = 'obsydian-tech/hr-portal';
export const RUNS_PATH = `/repos/${REPO_NAME}/actions/workflows/pepla-web.yml/runs`;
export const DAY = 24 * 60 * 60 * 1000;

let tmp: string | undefined;
/** This file's own temp folder (made on first use, removed by removeTmp). */
export function tmpDir(): string {
  if (!tmp) tmp = mkdtempSync(join(tmpdir(), 'pins-fetch-'));
  return tmp;
}
export function removeTmp(): void {
  if (tmp) rmSync(tmp, { recursive: true, force: true });
  tmp = undefined;
}

// ---------------------------------------------------------------- git

function git(cwd: string, ...args: string[]): string {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', env: cleanEnv(), maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return (r.stdout ?? '').trim();
}
export const gitOut = git;

/** A small repository on branch develop with a few first-parent commits. Returns its folder and develop's head and its parent. */
export function developRepo(): { dir: string; head: string; parent: string } {
  const dir = mkdtempSync(join(tmpDir(), 'develop-'));
  git(dir, 'init', '-q', '-b', 'develop');
  git(dir, 'config', 'commit.gpgsign', 'false');
  for (const n of [1, 2, 3]) {
    writeFileSync(join(dir, `f${n}.txt`), `${n}\n`);
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', `commit ${n}`);
  }
  return { dir, head: git(dir, 'rev-parse', 'develop'), parent: git(dir, 'rev-parse', 'develop^1') };
}

/** A clone of `src` on develop, whose origin holds develop. `shallow`: depth 1, as the shard's checkout is. */
export function cloneOf(src: string, shallow: boolean): string {
  const root = join(mkdtempSync(join(tmpDir(), 'clone-')), 'clone');
  if (shallow) git(tmpDir(), 'clone', '-q', '--depth', '1', '--branch', 'develop', `file://${src}`, root);
  else git(tmpDir(), 'clone', '-q', '--no-local', '--branch', 'develop', src, root);
  return root;
}
export const isShallow = (root: string): boolean => git(root, 'rev-parse', '--is-shallow-repository') === 'true';

/** Writes a file under `root` (folders made as needed). */
export function put(root: string, rel: string, text: string): void {
  mkdirSync(dirname(join(root, rel)), { recursive: true });
  writeFileSync(join(root, rel), text);
}

// ---------------------------------------------------------------- zip (the shape GitHub serves an artifact in)

const CRC = Array.from({ length: 256 }, (_v, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
/** A zip file that holds one file, stored (method 0). */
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
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length + n.length, 12); end.writeUInt32LE(local.length + n.length + data.length, 16);
  return Buffer.concat([local, n, data, central, n, end]);
}

// ---------------------------------------------------------------- the stand-in for GitHub's API

export interface StandInArtifact {
  name: string;
  zip: Buffer;
  /** The download sends its headers (with this content-length, default the zip's) and the first `send` bytes, then stops. */
  stall?: { length?: number; send: number };
}
export interface StandInRun { run: Record<string, unknown> & { id: number }; artifacts: StandInArtifact[] }
export interface StandInOptions {
  /** The run list never answers (no headers, no body). */
  hangRuns?: boolean;
  /** Every answer waits this long first (ms). */
  delayMs?: number;
}
export interface StandIn {
  url: string;
  /** Every request, path with query string, in order. */
  seen: string[];
  /** The run-list pages asked for, in order (`page` missing means 1). */
  pagesAsked: () => number[];
  close: () => Promise<void>;
}

/**
 * GitHub's API as `perm-cache.mjs fetch` uses it: GET <runs path>?...&page=N serves pages[N-1] (an empty list past the last page),
 * GET /repos/<repo>/actions/runs/<id>/artifacts, and each artifact's download on this server's own address.
 */
export async function standIn(pages: StandInRun[][], o: StandInOptions = {}): Promise<StandIn> {
  const seen: string[] = [];
  const sockets = new Set<Socket>();
  let url = '';
  const all = pages.flat();
  const handle = (req: IncomingMessage, res: ServerResponse) => {
    const full = req.url ?? '';
    const u = new URL(full, 'http://x');
    const json = (body: unknown) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
    if (u.pathname === RUNS_PATH) {
      if (o.hangRuns) return; // never answers
      const n = Number(u.searchParams.get('page') ?? '1') || 1;
      const page = pages[n - 1] ?? [];
      return json({ total_count: all.length, workflow_runs: page.map((r) => r.run) });
    }
    const a = /^\/repos\/(.+)\/actions\/runs\/(\d+)\/artifacts$/.exec(u.pathname);
    const r = a && a[1] === REPO_NAME ? all.find((x) => String(x.run.id) === a[2]) : undefined;
    if (r) {
      return json({
        total_count: r.artifacts.length,
        artifacts: r.artifacts.map((x, i) => ({ id: r.run.id * 100 + i, name: x.name, expired: false, size_in_bytes: x.zip.length, archive_download_url: `${url}/download/${r.run.id}/${i}`, workflow_run: { id: r.run.id, head_sha: r.run['head_sha'] } })),
      });
    }
    const d = /^\/download\/(\d+)\/(\d+)$/.exec(u.pathname);
    const z = d ? all.find((x) => String(x.run.id) === d[1])?.artifacts[Number(d[2])] : undefined;
    if (z) {
      if (z.stall) {
        res.writeHead(200, { 'content-type': 'application/zip', 'content-length': String(z.stall.length ?? z.zip.length) });
        res.write(z.zip.subarray(0, z.stall.send)); // and then nothing more, ever
        return;
      }
      res.writeHead(200, { 'content-type': 'application/zip', 'content-length': z.zip.length });
      return res.end(z.zip);
    }
    res.writeHead(404, { 'content-type': 'application/json' });
    res.end('{"message":"Not Found"}');
  };
  const server = createServer((req, res) => {
    seen.push(req.url ?? ''); // on arrival, before any delay
    if (o.delayMs) setTimeout(() => handle(req, res), o.delayMs);
    else handle(req, res);
  });
  server.requestTimeout = 0;
  server.headersTimeout = 0;
  server.keepAliveTimeout = 0;
  server.on('connection', (s) => { sockets.add(s); s.on('close', () => sockets.delete(s)); });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', () => ok()));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const pagesAsked = () => seen.filter((s) => new URL(s, 'http://x').pathname === RUNS_PATH).map((s) => Number(new URL(s, 'http://x').searchParams.get('page') ?? '1') || 1);
  return { url, seen, pagesAsked, close: () => closeServer(server, sockets) };
}

/** A git (http) server that accepts every connection and never answers. */
export async function silentGitServer(): Promise<{ url: string; hits: () => number; close: () => Promise<void> }> {
  const sockets = new Set<Socket>();
  let n = 0;
  const server = createServer(() => { n++; /* never answers */ });
  server.requestTimeout = 0;
  server.headersTimeout = 0;
  server.on('connection', (s) => { sockets.add(s); s.on('close', () => sockets.delete(s)); });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', () => ok()));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/hr-portal.git`;
  return { url, hits: () => n, close: () => closeServer(server, sockets) };
}

function closeServer(server: ReturnType<typeof createServer>, sockets: Set<Socket>): Promise<void> {
  for (const s of sockets) s.destroy();
  server.closeAllConnections?.();
  return new Promise<void>((ok) => server.close(() => ok()));
}

// ---------------------------------------------------------------- runs

let nextId = 9000;
/** A run of pepla-web.yml as GitHub lists it; by default develop's own schedule run at `head`, created now. */
export function run(head: string, over: Record<string, unknown> = {}): Record<string, unknown> & { id: number } {
  return {
    id: ++nextId, name: 'Pepla web', event: 'schedule', status: 'completed', conclusion: 'success', head_branch: 'develop', head_sha: head,
    path: '.github/workflows/pepla-web.yml', head_repository: { full_name: REPO_NAME }, repository: { full_name: REPO_NAME },
    created_at: new Date(Date.now() - 60_000).toISOString(), ...over,
  };
}
export const daysAgo = (n: number) => new Date(Date.now() - n * DAY).toISOString();

/** `n` runs that no trust rule accepts, in turn a pull_request, a workflow_dispatch and another branch's push run. */
export function untrustedRuns(head: string, n: number, over: Record<string, unknown> = {}): StandInRun[] {
  const kinds: Record<string, unknown>[] = [{ event: 'pull_request' }, { event: 'workflow_dispatch' }, { event: 'push', head_branch: 'feature/other' }];
  return Array.from({ length: n }, (_v, i) => ({ run: run(head, { ...kinds[i % 3], ...over }), artifacts: [] }));
}

// ---------------------------------------------------------------- running the fetch

export interface FetchResult { status: number | null; out: string; err: string; ms: number; killed: boolean; file: boolean }

/** The environment for the fetch against the stand-in: no proxy, no outer GitHub or PINS variables, then `extra`. */
export function fetchEnv(api: string, extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env = cleanEnv({ GITHUB_API_URL: api, GH_TOKEN: 'x', GITHUB_REPOSITORY: REPO_NAME, NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost', GIT_TERMINAL_PROMPT: '0', ...extra });
  for (const k of ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'all_proxy', 'NODE_USE_ENV_PROXY', 'GITHUB_TOKEN']) delete env[k];
  return env;
}

/**
 * Runs `node perm-cache.mjs fetch --out <new file> --root <root> [...extra]` in `cwd` (default root) without blocking this process
 * (the stand-in answers on this process's event loop). It is killed after `killMs`: `killed` is then true and `status` null.
 */
export function runFetch(root: string, env: NodeJS.ProcessEnv, o: { extra?: string[]; cwd?: string; killMs: number }): Promise<FetchResult & { outPath: string }> {
  const outPath = join(mkdtempSync(join(tmpDir(), 'fetched-')), 'perm-cache.txt');
  const started = Date.now();
  return new Promise((done) => {
    const p = spawn(process.execPath, [CACHE_TOOL, 'fetch', '--out', outPath, '--root', root, ...(o.extra ?? [])], { cwd: o.cwd ?? root, env, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
    let out = '';
    let err = '';
    let killed = false;
    p.stdout.on('data', (b) => { out += b; });
    p.stderr.on('data', (b) => { err += b; });
    // the whole process group, so a git child left behind cannot keep the pipes open
    const t = setTimeout(() => { killed = true; try { process.kill(-p.pid!, 'SIGKILL'); } catch { p.kill('SIGKILL'); } }, o.killMs);
    let status: number | null = null;
    let ms = 0;
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      clearTimeout(t);
      try { process.kill(-p.pid!, 'SIGKILL'); } catch { /* group gone */ }
      done({ status, out, err, ms, killed, file: existsSync(outPath), outPath });
    };
    // the time is taken when the fetch itself exits; its output is read until the pipes close (at most 1 s more)
    p.on('exit', (s) => { status = s; ms = Date.now() - started; setTimeout(finish, 1000); });
    p.on('close', finish);
  });
}
