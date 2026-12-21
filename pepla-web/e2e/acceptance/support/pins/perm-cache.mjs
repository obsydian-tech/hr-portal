#!/usr/bin/env node
/**
 * NH-415 (lock pins.1): the trusted permission-result cache of the pins checker (pins.mjs).
 *
 * The slow part of the ledger walk is the permission check (scripts/ci/check-permissions.py), run on one tree after another. Its
 * raw output for one tree is kept here, keyed by everything that can change it: the tree id, the script's blob id (the start's
 * own copy), the Python version, the argument list and FORMAT. An entry that differs in any part of the key is never used.
 *
 * All of the trust is in this file, which only a pins / pins.<n> lock may change:
 *   - `write` walks the ledger cold (a PINS_PERM_CACHE in the environment is ignored, so no entry is ever copied from an earlier
 *     file) and writes every permission result it had to run. The workflow runs it only for develop's nightly run and for a push
 *     to develop, before `npm ci`, with node and git alone.
 *   - `fetch` lists the runs of the workflow, keeps the newest one pickTrustedRun accepts and downloads its one artifact. When
 *     there is no such run, or anything about it is doubtful, it writes nothing, says why and exits 0: the run stays cold. It
 *     exits non-zero only when it cannot do its own job (no output path).
 *
 *   node perm-cache.mjs write --root R --head SHA --out FILE [--json]    (--json: also prints the ledger's own answer)
 *   node perm-cache.mjs fetch --out FILE [--root R] [--repo owner/name] [--specs "<spec files>"]
 *
 * NH-420 (lock pins.3): every web request has a time limit (PINS_FETCH_REQUEST_MS, default 30 s, the body included) and the
 * whole fetch has one (PINS_FETCH_TOTAL_MS, default 120 s, the deepen of develop's history included). A limit that is hit
 * writes no file, says which one, and exits 0. The run list is read up to 3 pages of 100, newest first. With --specs, a shard
 * whose spec files all never name pins-check or pins.mjs skips the fetch; an empty list or an unreadable file means fetch.
 *
 * Node built-ins and git only.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { inflateRawSync } from 'node:zlib';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** Raised whenever the file layout or the meaning of an entry changes: every older entry then stops matching. */
export const FORMAT = 1;
export const ARTIFACT = 'pins-perm-cache';
export const WORKFLOW = '.github/workflows/pepla-web.yml';
/** The permission check's arguments after the script and `--root <folder>` (part of the key). */
export const PERM_ARGS = ['--mode', 'report', '--summary', ''];
const MAGIC = 'pins-perm-cache';
const MAX_BYTES = 64 * 1024 * 1024;
const MAX_PAGES = 3;
const PER_PAGE = 100;
/** The artifacts live 14 days (retention-days in the workflow): a run older than this has no artifact left. */
const ARTIFACT_LIFE_MS = 14 * 24 * 60 * 60 * 1000;
const USES_PINS_CHECK = /pins-check|pins\.mjs/;
const limitFrom = (name, fallback) => (Number(process.env[name]) > 0 ? Number(process.env[name]) : fallback);

export const keyOf = (e) => JSON.stringify([e.tree, e.script, e.python, e.args, e.format]);

/** Writes entries ({ tree, script, python, args, format, output }): a header with the format and a checksum, then the body. */
export function writeCache(path, entries) {
  const body = JSON.stringify({ entries });
  const sum = createHash('sha256').update(body).digest('hex');
  mkdirSync(dirname(resolve(path)), { recursive: true });
  writeFileSync(path, `${MAGIC} ${FORMAT} sha256=${sum}\n${body}`);
}

/** The entries of a cache file; null when it is missing, cut short, has the wrong checksum, format or shape. */
export function readCache(path) {
  let text;
  try { text = readFileSync(path, 'utf8'); } catch { return null; }
  const nl = text.indexOf('\n');
  if (nl < 0) return null;
  const head = /^pins-perm-cache (\d+) sha256=([0-9a-f]{64})$/.exec(text.slice(0, nl));
  if (!head || Number(head[1]) !== FORMAT) return null;
  const body = text.slice(nl + 1);
  if (createHash('sha256').update(body).digest('hex') !== head[2]) return null;
  let d;
  try { d = JSON.parse(body); } catch { return null; }
  if (!d || !Array.isArray(d.entries)) return null;
  const good = (e) => e && typeof e.tree === 'string' && typeof e.script === 'string' && typeof e.python === 'string'
    && Array.isArray(e.args) && typeof e.format === 'number' && typeof e.output === 'string';
  return d.entries.every(good) ? d.entries : null;
}

// ---------------------------------------------------------------- which run may be trusted

const artifactsOf = (artifacts, id) => {
  const a = artifacts instanceof Map ? (artifacts.get(id) ?? artifacts.get(String(id))) : artifacts?.[id] ?? artifacts?.[String(id)];
  const list = Array.isArray(a) ? a : Array.isArray(a?.artifacts) ? a.artifacts : [];
  return list.filter((x) => x && x.name === ARTIFACT);
};

/**
 * Why a run is not trusted, from the run alone (null when it passes). Only develop's own scheduled or push run of this
 * workflow in this repository, at a commit on develop's first-parent history, counts. A pull request's run never does, and
 * neither does a dispatch, a tag, another branch, another workflow or a fork.
 */
export function refuseRun(r, developFirstParent, repo) {
  if (!r || typeof r !== 'object') return 'not a run';
  if (r.event !== 'schedule' && r.event !== 'push') return `event ${r.event} is not schedule or push`;
  if (r.head_branch !== 'develop') return `head_branch ${r.head_branch} is not develop`;
  if (r.path !== WORKFLOW) return `workflow ${r.path} is not ${WORKFLOW}`;
  if (r.head_repository?.full_name !== repo) return `head repository ${r.head_repository?.full_name} is not ${repo}`;
  if (!developFirstParent.has(r.head_sha)) return `head ${r.head_sha} is not on develop's first-parent history`;
  return null;
}

/**
 * The newest trusted run. `runs`: the answer of GET /repos/{owner}/{repo}/actions/workflows/pepla-web.yml/runs (or its
 * workflow_runs list), newest first; `artifacts`: run id -> that run's artifact list; `developFirstParent`: the shas on develop's
 * first-parent history; `repo`: "owner/name". Returns { run, artifact, reason }; run is null (with the reasons) when none is
 * trusted. A run needs exactly one artifact named pins-perm-cache, not expired.
 */
export function pickTrustedRun(runs, artifacts, developFirstParent, repo) {
  const list = Array.isArray(runs) ? runs : (runs?.workflow_runs ?? []);
  const fp = developFirstParent instanceof Set ? developFirstParent : new Set(developFirstParent ?? []);
  const why = [];
  for (const r of list) {
    let no = refuseRun(r, fp, repo);
    if (!no) {
      const arts = artifactsOf(artifacts, r.id);
      if (arts.length !== 1) no = `${arts.length} artifacts named ${ARTIFACT} (exactly one is trusted)`;
      else if (arts[0].expired) no = 'the artifact has expired';
      else if (arts[0].workflow_run?.id !== undefined && arts[0].workflow_run.id !== r.id) no = 'the artifact belongs to another run';
      else return { run: r, artifact: arts[0], reason: `run ${r.id} (${r.event}, ${String(r.head_sha).slice(0, 9)})` };
    }
    why.push(`run ${r?.id}: ${no}`);
  }
  return { run: null, artifact: null, reason: why.length ? why.join('; ') : 'no runs' };
}

// ---------------------------------------------------------------- command line

function args(argv) {
  const o = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') o.json = true;
    else if (a.startsWith('--')) o[a.slice(2)] = argv[++i];
    else o._.push(a);
  }
  return o;
}

async function write(o) {
  if (!o.out || !o.head) throw new Error('write needs --head and --out');
  const root = resolve(o.root ?? '.');
  delete process.env.PINS_PERM_CACHE; // every entry is recomputed, none is ever copied
  const pins = await import(pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), 'pins.mjs')).href);
  const recorded = [];
  pins.permCacheSetup({ entries: null, record: recorded });
  let result;
  try { result = pins.ledger(root, o.head); } finally { pins.closeScratch(); }
  const seen = new Set();
  const entries = recorded.filter((e) => { const k = keyOf(e); if (seen.has(k)) return false; seen.add(k); return true; });
  writeCache(o.out, entries);
  // --json: the ledger's answer exactly as `pins.mjs ledger --json --head <head>` prints it, so one cold walk serves both
  if (o.json) process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  else process.stdout.write(`pins-perm-cache: ${entries.length} entries for ${o.head} written to ${o.out}\n`);
  if (process.env.PINS_STATS === '1') process.stderr.write(`pins stats: git processes ${pins.stats.git}, permission runs ${pins.stats.python}\n`);
}

/** The one file of a zip (GitHub artifacts are zip files). Stored or deflated; anything else, or a bigger file, throws. */
export function unzipOne(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('not a zip file');
  if (buf.readUInt16LE(eocd + 10) !== 1) throw new Error('the zip does not hold exactly one file');
  const dir = buf.readUInt32LE(eocd + 16);
  if (buf.readUInt32LE(dir) !== 0x02014b50) throw new Error('bad zip directory');
  const method = buf.readUInt16LE(dir + 10);
  const csize = buf.readUInt32LE(dir + 20);
  const usize = buf.readUInt32LE(dir + 24);
  const local = buf.readUInt32LE(dir + 42);
  if (usize > MAX_BYTES || csize > MAX_BYTES) throw new Error('the file in the zip is too big');
  if (buf.readUInt32LE(local) !== 0x04034b50) throw new Error('bad zip entry');
  const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
  const data = buf.subarray(start, start + csize);
  if (data.length !== csize) throw new Error('the zip is cut short');
  if (method === 0) return data;
  if (method === 8) return inflateRawSync(data, { maxOutputLength: MAX_BYTES });
  throw new Error(`zip method ${method} is not supported`);
}

async function fetchCache(o) {
  if (!o.out) throw new Error('fetch needs --out');
  const out = resolve(o.out);
  mkdirSync(dirname(out), { recursive: true });
  rmSync(out, { force: true });
  const say = (m) => process.stdout.write(`pins-perm-cache: ${m}\n`);
  // A shard whose specs never run the pins check has no use for the file. Unsure (no list, a file that cannot be read) fetches.
  // This is decided before any git command or web request.
  if (o.specs !== undefined) {
    const files = String(o.specs).split(/\s+/).filter(Boolean);
    const callsPins = (f) => { try { return USES_PINS_CHECK.test(readFileSync(resolve(f), 'utf8')); } catch { return true; } };
    if (files.length > 0 && !files.some(callsPins)) { say('skipped: no spec on this shard runs the pins check'); return; }
  }
  const requestMs = limitFrom('PINS_FETCH_REQUEST_MS', 30_000);
  const totalMs = limitFrom('PINS_FETCH_TOTAL_MS', 120_000);
  const deadline = Date.now() + totalMs;
  let hit = '';
  /** A signal for one request: the shorter of the request limit and the time left. It also covers reading the body. */
  const limit = () => {
    const left = deadline - Date.now();
    hit = left <= requestMs ? `the whole-fetch time limit (${totalMs} ms)` : `the request time limit (${requestMs} ms)`;
    if (left <= 0) throw Object.assign(new Error('out of time'), { name: 'TimeoutError' });
    return AbortSignal.timeout(Math.min(requestMs, left));
  };
  try {
    const repo = o.repo ?? process.env.GITHUB_REPOSITORY;
    const token = process.env.GH_TOKEN ?? process.env.GITHUB_TOKEN;
    const api = (process.env.GITHUB_API_URL ?? 'https://api.github.com').replace(/\/+$/, '');
    if (!repo || !token) { say('no repository or token: the run stays cold'); return; }
    // develop's first-parent history decides which run commits count (origin of --root holds develop)
    const root = resolve(o.root ?? '.');
    const g = (a) => spawnSync('git', a, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    const shallow = g(['rev-parse', '--is-shallow-repository']).stdout.trim() === 'true';
    const deepen = spawnSync('git', ['fetch', '--quiet', '--no-tags', ...(shallow ? ['--unshallow'] : []), 'origin', '+refs/heads/develop:refs/remotes/origin/develop'], {
      cwd: root, stdio: 'ignore', timeout: Math.max(1, deadline - Date.now()), killSignal: 'SIGKILL', env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    });
    if (deepen.error || deepen.signal) { say(`the whole-fetch time limit (${totalMs} ms) was hit while getting develop, so develop's history is not known: the run stays cold`); return; }
    const history = g(['rev-list', '--first-parent', 'origin/develop']);
    if (history.status !== 0) { say("develop's history is not known: the run stays cold"); return; }
    const fp = new Set(history.stdout.split('\n').filter(Boolean));
    const headers = { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' };
    const getJson = async (u) => {
      const r = await fetch(u, { headers, signal: limit() });
      if (!r.ok) throw new Error(`${u.replace(api, '')}: HTTP ${r.status}`);
      return r.json();
    };
    // Up to MAX_PAGES pages of runs, newest first. Reading stops at the first trusted run, at a short page, or after a page that
    // holds a run older than the artifacts' life. Age only stops further pages: it never refuses a run or cuts a page, and a run
    // with no readable date is not old. The trust rules are the same on every page.
    // artifacts are listed only for the runs that pass the checks that need no list, newest first, until one is trusted
    const artifacts = {};
    let pick = { run: null };
    const asked = [];
    const seen = [];
    let pages = 0;
    let why = 'older runs not read';
    while (pages < MAX_PAGES && !pick.run) {
      pages += 1;
      const list = (await getJson(`${api}/repos/${repo}/actions/workflows/pepla-web.yml/runs?branch=develop&status=completed&per_page=${PER_PAGE}&page=${pages}`)).workflow_runs ?? [];
      seen.push(...list);
      for (const r of list) {
        if (refuseRun(r, fp, repo)) continue;
        artifacts[r.id] = (await getJson(`${api}/repos/${repo}/actions/runs/${r.id}/artifacts?per_page=100`)).artifacts ?? [];
        asked.push(r);
        pick = pickTrustedRun(asked, artifacts, fp, repo);
        if (pick.run) break;
      }
      if (pick.run) break;
      if (list.length < PER_PAGE) { why = 'that was the last page, so every run listed was read'; break; }
      if (list.some((r) => { const t = Date.parse(r?.created_at ?? ''); return Number.isFinite(t) && Date.now() - t > ARTIFACT_LIFE_MS; })) {
        why = 'a run on this page is over 14 days old and its artifact has expired, so older runs not read';
        break;
      }
    }
    if (!pick.run) {
      pick = pickTrustedRun({ workflow_runs: seen }, artifacts, fp, repo);
      say(`no trusted run in the newest ${seen.length} completed develop runs (${pages} page${pages === 1 ? '' : 's'}); ${why}: the run stays cold (${pick.reason.slice(0, 1500)})`);
      return;
    }
    // the download goes to the API's own address with the token; a redirect (GitHub sends one to its storage) is followed
    // without the token, over https only
    const url = pick.artifact.archive_download_url;
    if (typeof url !== 'string' || !url.startsWith(`${api}/`)) { say('the artifact link is not on the API address: the run stays cold'); return; }
    let r = await fetch(url, { headers, redirect: 'manual', signal: limit() });
    if (r.status >= 300 && r.status < 400) {
      const to = new URL(r.headers.get('location') ?? '', url);
      if (to.protocol !== 'https:' && !(to.origin === new URL(api).origin)) { say('the artifact redirect is not https: the run stays cold'); return; }
      r = await fetch(to, { redirect: 'follow', signal: limit() });
    }
    if (!r.ok) throw new Error(`download: HTTP ${r.status}`);
    // refuse a download that announces too much before reading any of the body; the check below still covers an answer with no length
    if (Number(r.headers.get('content-length')) > MAX_BYTES) { await r.body?.cancel().catch(() => {}); throw new Error('the download is too big'); }
    const zip = Buffer.from(await r.arrayBuffer());
    if (zip.length > MAX_BYTES) throw new Error('the download is too big');
    writeFileSync(out, unzipOne(zip));
    const entries = readCache(out);
    if (!entries) { rmSync(out, { force: true }); say('the artifact is not a readable cache: the run stays cold'); return; }
    say(`${entries.length} entries from ${pick.reason}`);
  } catch (e) {
    rmSync(out, { force: true });
    if (e?.name === 'TimeoutError' || e?.name === 'AbortError') say(`${hit || 'a time limit'} was hit: the run stays cold`);
    else say(`could not fetch (${e.message}): the run stays cold`);
  }
}

async function main() {
  const o = args(process.argv.slice(2));
  try {
    if (o._[0] === 'write') return await write(o);
    // a stalled socket must not keep the process alive after fetch has finished
    if (o._[0] === 'fetch') { await fetchCache(o); process.exit(process.exitCode ?? 0); }
    throw new Error(`unknown command "${o._[0] ?? ''}" (write, fetch)`);
  } catch (e) {
    process.stderr.write(`perm-cache: ${e.message}\n`);
    process.exitCode = 2;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
