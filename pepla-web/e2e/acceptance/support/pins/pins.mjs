#!/usr/bin/env node
/**
 * LOCK-PINS (specs/LOCK-PINS.md, Option 1): one shared checker for "this must not change unless the card said so exactly".
 *
 * It compares a pull request with its own starting point (the start), never with a fixed old day. A card that needs to change a
 * guarded thing writes the exact change in pepla-web/e2e/acceptance/allow/<card>.json (frozen with the card's lock). Nothing is
 * allowed by a rule, a pattern or a word list: a declaration is compared as text, character for character.
 *
 * Guarded things:
 *  1. Watched files (support/pins/watched.json, read from the START, plus every lambda/shared file they import at the start).
 *     Any change must equal one active declaration's `files` entry: the normalised diff from the start (see normalisedDiff).
 *  2. IAM, in every .tf file under the stacks in watched.json `iam_dirs`: every line this PR adds (policy statements, trust
 *     policies, attachments, resource policies, a function's or a job's role) must be declared under `iam`. A policy that cannot be
 *     read must be byte-equal (comments and spaces aside) to the start, or its file must carry a declared `files` diff.
 *  3. The permission check (scripts/ci/check-permissions.py, the START's copy): every new "could not judge" or "accepted" line must
 *     be declared under `permission_lines`, and so may one exact warning line, the Marketplace one (pins.5, NH-379 D-379.17:
 *     MARKETPLACE_WARNING); a new MISSING or KEY MISSING line, or any other warning line, can never be declared; the counts of those
 *     five kinds move exactly as their lines do.
 *     A line printed n times is declared n times, no more and no fewer (pins.7).
 *
 * A declaration is active until it is spent: the first first-parent commit on develop (after the cut-over) that carries ALL of it.
 * Landing a lock first does not spend it (F-8). Carrying part of an active declaration fails (no spare allowances).
 * The ledger walks develop's first-parent history from the cut-over (the commit that brought watched.json in) and holds every merge
 * to the same rule; allow/ledger-<sha>.json, added later under a pins.<n> lock, records an exact repair for one merge.
 *
 *   node pins.mjs check  [--root R] [--start SHA] [--json]     the pull request check (runs the ledger first)
 *   node pins.mjs ledger [--root R] [--head SHA]  [--json]     the ledger only, from the cut-over to HEAD (or --head)
 *   node pins.mjs declare --card <card> [--root R] [--start SHA]   prints allow/<card>.json for this tree's change
 *   node pins.mjs own-pr-only --card <card> --paths a,b [--root R] [--start SHA]   {"judge": true|false} (family C)
 *   node pins.mjs diff <before-file|-> <after-file|->          the normalised diff (for tests)
 *   node pins.mjs iam [--root R] [--at SHA]                    the IAM lines as JSON (for tests and reading)
 *
 * In GitHub Actions (pull_request) the start is HEAD^1 of the merge checkout; a release pull request into main whose head is on
 * develop's first-parent history runs the ledger only, to its head (PINS_BASE_REF=main, PINS_PR_HEAD=<sha>). Elsewhere the start
 * is the merge-base of HEAD with origin/develop (else develop). No start found: it fails (never passes).
 *
 * Node built-ins and git only. It never runs code from the repository except the start's own check-permissions.py.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readCache, keyOf, FORMAT, PERM_ARGS } from './perm-cache.mjs';

export const ACC = 'pepla-web/e2e/acceptance';
export const ALLOW = `${ACC}/allow`;
export const CONFIG = `${ACC}/support/pins/watched.json`;
export const PERM_SCRIPT = 'scripts/ci/check-permissions.py';
const MAX_CONTEXT = 60;
const DECL_KEYS = new Set(['card', 'files', 'iam', 'permission_lines', 'why']);
const LEDGER_KEYS = new Set(['card', 'merge', 'files', 'iam', 'why']);

// ---------------------------------------------------------------- git and trees

export class PinsError extends Error {}

/** What this run did (PINS_STATS=1 prints it on stderr; stdout and --json are never touched). */
export const stats = { git: 0, python: 0, cacheUsed: 0, cacheEntries: 0 };

function git(root, args, opts = {}) {
  stats.git++;
  const r = spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, ...opts });
  if (r.status !== 0 && !opts.allowFail) throw new PinsError(`git ${args.join(' ')}: ${(r.stderr || '').trim()}`);
  return r.status === 0 ? r.stdout : null;
}
const gitLine = (root, args) => (git(root, args) ?? '').trim();
const isShallow = (root) => gitLine(root, ['rev-parse', '--is-shallow-repository']) === 'true';
/** A list git printed with -z: names are never quoted, whatever they hold. */
const zsplit = (out) => (out ?? '').split('\0').filter(Boolean);

/** A tree to read files from: a commit ({rev}) or the working folder ({disk: true}). */
export const atRev = (rev) => ({ rev });
export const onDisk = { disk: true };

// A commit's files are listed once (ls-tree -r -z, names unquoted) and read by blob id through `git cat-file --batch`, many
// at a time. A path that is not in the tree reads as null, as before. A listed blob that git cannot give, or gives short,
// stops the run with exit 2: it is never read as empty and never as null.
const trees = new Map();
const blobs = new Map();
function treeOf(root, rev) {
  const k = `${root}\n${rev}`;
  let t = trees.get(k);
  if (t) return t;
  t = new Map();
  for (const rec of zsplit(git(root, ['ls-tree', '-r', '-z', '--full-tree', rev]))) {
    const tab = rec.indexOf('\t');
    const [mode, type, oid] = rec.slice(0, tab).split(' ');
    t.set(rec.slice(tab + 1), { type, oid, mode });
  }
  trees.set(k, t);
  return t;
}

function loadBlobs(root, oids) {
  const want = [...new Set(oids)].filter((o) => !blobs.has(o));
  if (!want.length) return;
  stats.git++;
  const r = spawnSync('git', ['cat-file', '--batch'], { cwd: root, input: `${want.join('\n')}\n`, maxBuffer: 1024 * 1024 * 1024 });
  if (r.status !== 0) throw new PinsError(`git cat-file --batch failed (exit ${r.status}): ${String(r.stderr ?? '').trim()}`);
  const buf = r.stdout;
  let at = 0;
  for (const oid of want) {
    const nl = buf.indexOf(10, at);
    if (nl < 0) throw new PinsError(`git cat-file --batch: the answer for ${oid} is cut short`);
    const [name, type, size] = buf.subarray(at, nl).toString('utf8').split(' ');
    if (name !== oid || type !== 'blob') throw new PinsError(`git cat-file --batch: object ${oid} is ${type ?? 'missing'}, not a blob`);
    const n = Number(size);
    if (!(n >= 0) || nl + 1 + n > buf.length) throw new PinsError(`git cat-file --batch: object ${oid} is cut short`);
    blobs.set(oid, buf.subarray(nl + 1, nl + 1 + n).toString('utf8'));
    at = nl + 1 + n + 1;
  }
}

/** The blob id of a file at a commit, or null when the path is not a file in that tree. */
function oidAt(root, rev, path) {
  const e = treeOf(root, rev).get(path);
  return e && e.type === 'blob' ? e.oid : null;
}
/** Reads many files of one commit with one process (a path that is not there is skipped; readAt then gives null). */
function prefetch(root, tree, paths) {
  if (!tree.disk) loadBlobs(root, paths.map((p) => oidAt(root, tree.rev, p)).filter(Boolean));
}

export function readAt(root, tree, path) {
  if (tree.disk) {
    const p = join(root, path);
    try { return statSync(p).isFile() ? readFileSync(p, 'utf8') : null; } catch { return null; }
  }
  const oid = oidAt(root, tree.rev, path);
  if (oid === null) return null;
  loadBlobs(root, [oid]);
  return blobs.get(oid);
}

/** Files under a folder (repository paths). On disk: tracked plus untracked files git does not ignore. */
export function listAt(root, tree, dir) {
  if (tree.disk) return zsplit(git(root, ['ls-files', '-co', '--exclude-standard', '-z', '--', dir])).filter((p) => existsSync(join(root, p)));
  const d = dir.replace(/\/+$/, '');
  return [...treeOf(root, tree.rev).keys()].filter((p) => p === d || p.startsWith(`${d}/`));
}

/** Repository paths that differ between a commit and a tree. --no-renames: a rename is a delete and an add. */
function changedPaths(root, fromRev, tree) {
  const out = tree.disk
    ? git(root, ['diff', '--name-only', '-z', '--no-renames', fromRev])
    : git(root, ['diff', '--name-only', '-z', '--no-renames', fromRev, tree.rev]);
  const untracked = tree.disk ? zsplit(git(root, ['ls-files', '-o', '--exclude-standard', '-z'])) : [];
  return [...new Set([...zsplit(out), ...untracked])];
}

function unshallow(root, strict = false) {
  if (isShallow(root)) git(root, ['fetch', '--quiet', '--unshallow', '--no-tags', 'origin'], { allowFail: true });
  // The ledger never walks from a shallow boundary: it would take the boundary for the cut-over and judge almost nothing.
  if (strict && isShallow(root)) throw new PinsError('history is shallow and could not be deepened (git fetch --unshallow failed): the ledger never walks from a shallow boundary');
}

/** The start of this pull request. Throws when none can be found (fail closed). */
export function findStart(root, env = process.env) {
  const head = gitLine(root, ['rev-parse', 'HEAD']);
  if (env.GITHUB_ACTIONS === 'true' && env.GITHUB_EVENT_NAME === 'pull_request') {
    const parents = gitLine(root, ['rev-list', '--parents', '-n', '1', 'HEAD']).split(' ').slice(1);
    if (parents.length !== 2) throw new PinsError(`pull_request run but HEAD ${head} is not the merge checkout (parents: ${parents.length})`);
    return parents[0];
  }
  for (const ref of ['origin/develop', 'develop']) {
    const b = git(root, ['merge-base', 'HEAD', ref], { allowFail: true });
    if (b && b.trim()) return b.trim();
  }
  throw new PinsError('no start: neither origin/develop nor develop is known (the pins check never passes without one)');
}

// ---------------------------------------------------------------- the normalised diff

/** CRLF to LF, trailing spaces and tabs off every line. The checker and declare use the same. */
export const normText = (t) => (t === null ? null : t.replace(/\r\n?/g, '\n').split('\n').map((l) => l.replace(/[ \t]+$/, '')).join('\n'));

function rawDiff(before, after, context) {
  const dir = mkdtempSync(join(tmpdir(), 'pins-diff-'));
  try {
    const a = join(dir, 'a');
    const b = join(dir, 'b');
    if (before !== null) writeFileSync(a, before);
    if (after !== null) writeFileSync(b, after);
    const r = spawnSync('git', ['diff', '--no-index', '--no-color', '--no-renames', '--no-ext-diff', `-U${context}`, before === null ? '/dev/null' : a, after === null ? '/dev/null' : b], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
    if (r.status !== 0 && r.status !== 1) throw new PinsError(`git diff --no-index failed: ${r.stderr}`);
    const lines = r.stdout.split('\n');
    const first = lines.findIndex((l) => l.startsWith('@@'));
    if (first < 0) return '';
    return lines.slice(first).map((l) => (l.startsWith('@@') ? '@@' : l)).join('\n').replace(/\n+$/, '\n');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Hunks of a normalised diff, each with its before-text (context and removed lines, in order). */
export function hunks(diff) {
  const out = [];
  let cur;
  for (const l of diff.split('\n')) {
    if (l === '@@') { cur = { before: [], lines: [] }; out.push(cur); continue; }
    if (!cur || l === '') continue;
    cur.lines.push(l);
    if (l[0] === ' ' || l[0] === '-') cur.before.push(l.slice(1));
  }
  return out;
}

function occurrences(hay, needle) {
  if (needle.length === 0) return 1;
  let n = 0;
  for (let i = 0; i + needle.length <= hay.length; i++) {
    let ok = true;
    for (let j = 0; j < needle.length; j++) if (hay[i + j] !== needle[j]) { ok = false; break; }
    if (ok) n++;
  }
  return n;
}

/**
 * The diff from `before` to `after` (texts; null = no file), normalised: CRLF and trailing spaces off, unified, no file names and
 * no hunk line numbers. Context starts at 2 lines and widens until every hunk's before-text occurs exactly once in `before`
 * (F-1: a hunk cannot be placed somewhere else with the same context). Returns '' when they are the same, and
 * { diff, unique: false } when no context up to 60 lines makes the hunks unique.
 */
export function normalisedDiff(before, after) {
  const b = normText(before);
  const a = normText(after);
  if (b === a) return { diff: '', unique: true };
  if (b === null || a === null) return { diff: rawDiff(b, a, 2), unique: true };
  const lines = b.split('\n');
  let last = '';
  for (let u = 2; u <= MAX_CONTEXT; u++) {
    const d = rawDiff(b, a, u);
    if (d === last) continue;
    last = d;
    if (hunks(d).every((h) => occurrences(lines, h.before) === 1)) return { diff: d, unique: true };
  }
  return { diff: last, unique: false };
}

// ---------------------------------------------------------------- Terraform text to IAM lines

/** Comments out, strings and heredocs kept. */
export function stripTf(src) {
  let out = '';
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === '"') {
      let j = i + 1;
      while (j < src.length && src[j] !== '"' && src[j] !== '\n') j += src[j] === '\\' ? 2 : 1;
      out += src.slice(i, j + 1);
      i = j + 1;
      continue;
    }
    const here = /^<<-?([A-Za-z_][A-Za-z0-9_]*)[ \t]*\n/.exec(src.slice(i, i + 80));
    if (here) {
      const end = new RegExp(`\\n[ \\t]*${here[1]}[ \\t]*(\\n|$)`).exec(src.slice(i + here[0].length - 1));
      const stop = end ? i + here[0].length - 1 + end.index + end[0].length : src.length;
      out += src.slice(i, stop);
      i = stop;
      continue;
    }
    if (c === '#' || (c === '/' && src[i + 1] === '/')) { while (i < src.length && src[i] !== '\n') i++; continue; }
    if (c === '/' && src[i + 1] === '*') { const e = src.indexOf('*/', i + 2); i = e < 0 ? src.length : e + 2; out += ' '; continue; }
    out += c;
    i++;
  }
  return out;
}

/** Index just after the bracket that closes the one at `open` (strings and heredocs skipped). -1 when unbalanced. */
function closeAt(src, open) {
  const pairs = { '{': '}', '[': ']', '(': ')' };
  const stack = [];
  for (let i = open; i < src.length; i++) {
    const c = src[i];
    if (c === '"') { i++; while (i < src.length && src[i] !== '"') i += src[i] === '\\' ? 2 : 1; continue; }
    const here = /^<<-?([A-Za-z_][A-Za-z0-9_]*)[ \t]*\n/.exec(src.slice(i, i + 80));
    if (here) {
      const end = new RegExp(`\\n[ \\t]*${here[1]}[ \\t]*(\\n|$)`).exec(src.slice(i + here[0].length - 1));
      if (!end) return -1;
      i = i + here[0].length - 1 + end.index + end[0].length - 1;
      continue;
    }
    if (pairs[c]) stack.push(pairs[c]);
    else if (c === '}' || c === ']' || c === ')') {
      if (stack.pop() !== c) return -1;
      if (stack.length === 0) return i + 1;
    }
  }
  return -1;
}

/** Top-level blocks of a file (comments already out): kind, labels and body. Throws on unbalanced text. */
export function tfBlocks(src) {
  const out = [];
  const re = /^[ \t]*([A-Za-z_][\w-]*)((?:[ \t]+"[^"\n]*")*)[ \t]*\{/gm;
  let i = 0;
  for (;;) {
    re.lastIndex = i;
    const m = re.exec(src);
    if (!m) break;
    const open = m.index + m[0].length - 1;
    const end = closeAt(src, open);
    if (end < 0) throw new PinsError(`unbalanced block at "${m[0].trim()}"`);
    out.push({ kind: m[1], labels: [...m[2].matchAll(/"([^"]*)"/g)].map((x) => x[1]), body: src.slice(open + 1, end - 1), raw: src.slice(m.index, end) });
    i = end;
  }
  return out;
}

/** The body's top-level items: attributes (name = value text) and nested blocks (name { body }), in order. */
export function items(body) {
  const out = [];
  let i = 0;
  while (i < body.length) {
    const rest = body.slice(i);
    const ws = /^\s+/.exec(rest);
    if (ws) { i += ws[0].length; continue; }
    const attr = /^([A-Za-z_][\w-]*)\s*=(?!=)\s*/.exec(rest);
    if (attr) {
      let j = i + attr[0].length;
      const start = j;
      // a value runs to the end of the line, plus any bracket or heredoc it opens
      for (;;) {
        if (j >= body.length || body[j] === '\n') break;
        const c = body[j];
        if (c === '"') { j++; while (j < body.length && body[j] !== '"') j += body[j] === '\\' ? 2 : 1; j++; continue; }
        if (c === '{' || c === '[' || c === '(') { const e = closeAt(body, j); if (e < 0) throw new PinsError(`unbalanced value of ${attr[1]}`); j = e; continue; }
        const here = /^<<-?([A-Za-z_][A-Za-z0-9_]*)[ \t]*\n/.exec(body.slice(j, j + 80));
        if (here) {
          const end = new RegExp(`\\n[ \\t]*${here[1]}[ \\t]*(\\n|$)`).exec(body.slice(j + here[0].length - 1));
          if (!end) throw new PinsError(`heredoc ${here[1]} not closed`);
          j = j + here[0].length - 1 + end.index + end[0].length - 1;
          continue;
        }
        j++;
      }
      out.push({ t: 'attr', name: attr[1], value: body.slice(start, j).trim() });
      i = j;
      continue;
    }
    const blk = /^([A-Za-z_][\w-]*)((?:[ \t]+"[^"\n]*")*)\s*\{/.exec(rest);
    if (blk) {
      const open = i + blk[0].length - 1;
      const end = closeAt(body, open);
      if (end < 0) throw new PinsError(`unbalanced nested block ${blk[1]}`);
      out.push({ t: 'block', name: blk[1], labels: [...blk[2].matchAll(/"([^"]*)"/g)].map((x) => x[1]), body: body.slice(open + 1, end - 1) });
      i = end;
      continue;
    }
    throw new PinsError(`cannot read "${rest.slice(0, 40).replace(/\n/g, ' ')}"`);
  }
  return out;
}

/** Text without whitespace outside strings (the "same text" test for an unreadable policy). */
export function squash(s) {
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '"') { let j = i + 1; while (j < s.length && s[j] !== '"') j += s[j] === '\\' ? 2 : 1; out += s.slice(i, j + 1); i = j; continue; }
    if (!/\s/.test(c)) out += c;
  }
  return out;
}

// jsonencode({...}) to a document. Strings keep their text; bare words (references) are kept as their text. Anything else throws.
function jsonTokens(src) {
  const out = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s|,/.test(c)) { i++; continue; }
    if (c === '"') {
      let j = i + 1;
      let v = '';
      while (j < src.length && src[j] !== '"') { if (src[j] === '\\') { v += src[j + 1]; j += 2; continue; } v += src[j]; j++; }
      if (j >= src.length) throw new PinsError('string not closed');
      out.push({ t: 'str', v });
      i = j + 1;
      continue;
    }
    if ('{}[]=:'.includes(c)) { out.push({ t: 'p', v: c }); i++; continue; }
    const m = /^[A-Za-z_][\w.\-*]*(\[[0-9]+\][\w.\-*]*)*/.exec(src.slice(i));
    if (!m) throw new PinsError(`policy text: cannot read "${src.slice(i, i + 30)}"`);
    if (src[i + m[0].length] === '(') throw new PinsError(`policy text: function call ${m[0]}(...)`);
    out.push({ t: 'w', v: m[0] });
    i += m[0].length;
  }
  return out;
}
function jsonParse(toks) {
  let i = 0;
  const value = () => {
    const t = toks[i++];
    if (!t) throw new PinsError('policy text ends early');
    if (t.t === 'str') return t.v;
    if (t.t === 'w') return t.v === 'true' ? true : t.v === 'false' ? false : t.v === 'null' ? null : /^-?\d+(\.\d+)?$/.test(t.v) ? Number(t.v) : t.v;
    if (t.v === '[') { const l = []; while (toks[i] && toks[i].v !== ']') l.push(value()); if (!toks[i]) throw new PinsError('] missing'); i++; return l; }
    if (t.v === '{') {
      const o = {};
      while (toks[i] && toks[i].v !== '}') {
        const k = toks[i++];
        if (k.t === 'p') throw new PinsError(`policy text: key expected, got ${k.v}`);
        const eq = toks[i++];
        if (!eq || (eq.v !== '=' && eq.v !== ':')) throw new PinsError(`policy text: = expected after ${k.v}`);
        o[k.v] = value();
      }
      if (!toks[i]) throw new PinsError('} missing');
      i++;
      return o;
    }
    throw new PinsError(`policy text: unexpected ${t.v}`);
  };
  const v = value();
  if (i !== toks.length) throw new PinsError('policy text: more after the document');
  return v;
}
/** `jsonencode(<doc>)` as a document; throws when the value is anything else. */
export function jsonencodeDoc(value) {
  const m = /^jsonencode\s*\(/.exec(value);
  if (!m) throw new PinsError('not jsonencode(...)');
  const end = closeAt(value, m[0].length - 1);
  if (end !== value.length) throw new PinsError('more after jsonencode(...)');
  return jsonParse(jsonTokens(value.slice(m[0].length, end - 1)));
}

const canon = (v) => JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : x));
const list = (v) => (v === undefined ? [] : Array.isArray(v) ? v : [v]);

/**
 * A policy document as lines, one per (effect, action, resource): "Allow <action> <resource> <condition>" as the older readers
 * write them (support/rec-04/iam.ts policyLines), NotAction/NotResource marked, "-" for no resource, and " principal=<json>"
 * added when the statement names one. Throws on a document that is not { Statement: ... }.
 */
export function docLines(doc) {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc) || !('Statement' in doc)) throw new PinsError('not a policy document');
  const extra = Object.keys(doc).filter((k) => k !== 'Statement' && k !== 'Version' && k !== 'Id');
  if (extra.length) throw new PinsError(`policy document has ${extra.join(',')}`);
  const out = [];
  for (const s of list(doc.Statement)) {
    if (!s || typeof s !== 'object' || Array.isArray(s)) throw new PinsError('statement is not an object');
    const known = ['Sid', 'Effect', 'Action', 'NotAction', 'Resource', 'NotResource', 'Principal', 'NotPrincipal', 'Condition'];
    const bad = Object.keys(s).filter((k) => !known.includes(k));
    if (bad.length) throw new PinsError(`statement has ${bad.join(',')}`);
    const actions = [...list(s.Action).map(String), ...list(s.NotAction).map((a) => `NotAction:${a}`)];
    const res = [...list(s.Resource).map(String), ...list(s.NotResource).map((r) => `NotResource:${r}`)];
    if (actions.length === 0) throw new PinsError('statement without Action');
    const who = s.Principal !== undefined ? ` principal=${canon(s.Principal)}` : s.NotPrincipal !== undefined ? ` notprincipal=${canon(s.NotPrincipal)}` : '';
    for (const a of actions) for (const r of res.length ? res : ['-']) out.push(`${s.Effect ?? ''} ${a} ${r} ${canon(s.Condition ?? null)}${who}`);
  }
  return out;
}

/** Types whose whole content is IAM: every attribute and nested block is a line, policy documents are read statement by statement. */
export const IAM_TYPES = new Set([
  'aws_iam_role_policy', 'aws_iam_role', 'aws_iam_policy', 'aws_iam_role_policy_attachment', 'aws_iam_policy_attachment', 'aws_iam_user',
  'aws_iam_user_policy', 'aws_iam_user_policy_attachment', 'aws_iam_group', 'aws_iam_group_policy', 'aws_iam_group_policy_attachment',
  'aws_iam_group_membership', 'aws_iam_user_group_membership', 'aws_iam_instance_profile', 'aws_iam_openid_connect_provider',
  'aws_iam_access_key', 'aws_iam_service_linked_role', 'aws_lambda_permission', 'aws_lambda_function_url', 'aws_lambda_layer_version_permission',
  'aws_s3_bucket_policy', 'aws_s3_bucket_public_access_block', 'aws_s3_bucket_acl', 'aws_s3_bucket_ownership_controls',
  'aws_sqs_queue_policy', 'aws_sqs_queue_redrive_allow_policy', 'aws_sns_topic_policy', 'aws_kms_key', 'aws_kms_grant', 'aws_kms_key_policy',
  'aws_secretsmanager_secret_policy', 'aws_ecr_repository_policy', 'aws_cloudwatch_event_bus_policy', 'aws_cloudwatch_event_permission', 'aws_cloudwatch_log_resource_policy',
  'aws_api_gateway_account', 'aws_api_gateway_rest_api_policy', 'aws_cognito_identity_pool_roles_attachment', 'aws_budgets_budget_action',
  'aws_cloudfront_origin_access_control', 'aws_cloudfront_origin_access_identity', 'aws_organizations_policy', 'aws_ssoadmin_permission_set',
  'data.aws_iam_policy_document',
]);
/** Not IAM although the name says policy, permission, role or grant: only their role attributes count (as for every other type). */
export const NOT_IAM = new Set(['aws_cloudfront_response_headers_policy', 'aws_cloudfront_cache_policy', 'aws_cloudfront_origin_request_policy', 'aws_appautoscaling_policy', 'aws_autoscaling_policy', 'aws_cognito_user_group', 'aws_cloudwatch_event_bus_policy_document']);
const IAM_LIKE = /iam|polic|permission|grant|trust|_acl\b|_access_|role/;
/** On any other type, an attribute with one of these names is a line (a job or a function pointed at another role). */
const ROLE_ATTR = /^(role|roles|role_arn|role_arns|role_name|execution_role_arn|task_role_arn|service_role|service_role_arn|credentials_arn|cloudwatch_role_arn|iam_role_arn|invocation_role|principal|principals|source_account|source_arn|authorization_type|authorizer_id|authorization_scopes|api_key_required)$/;
const MODULE_ATTR = /role|principal|polic|grant|permission|access/;
const LOCAL_ATTR = /assume|polic|role|principal|trust|permission|grant|statement|iam/;
const POLICY_ATTR = /^(policy|assume_role_policy|key_policy|access_policy)$/;

function attrLines(it) {
  if (/^\[/.test(it.value) && (it.name === 'managed_policy_arns' || /_arns$/.test(it.name))) {
    const inner = it.value.trim().slice(1, -1);
    if (!/[\[\]{}()]/.test(inner) || /^\s*$/.test(inner)) {
      return inner.split(',').map((x) => squash(x)).filter(Boolean).map((x) => `${it.name} += ${x}`);
    }
  }
  return [`${it.name} = ${squash(it.value)}`];
}

/**
 * IAM lines of one block. { lines: string[] } or { unreadable: squashed text } when a policy cannot be read as a document
 * (a heredoc, file(), templatefile(), a for loop, a function call).
 */
export function blockLines(type, body, isData = false) {
  const full = IAM_TYPES.has(isData ? `data.${type}` : type);
  const lines = [];
  for (const it of items(body)) {
    if (it.t === 'attr') {
      if (full) {
        if (POLICY_ATTR.test(it.name)) {
          const v = it.value.trim();
          if (/^jsonencode\s*\(/.test(v)) {
            try {
              const doc = jsonencodeDoc(v);
              const prefix = it.name === 'policy' ? '' : `${it.name}: `;
              for (const l of docLines(doc)) lines.push(`${prefix}${l}`);
              continue;
            } catch { return { unreadable: squash(body) }; }
          }
          if (/^(local|var)\.[\w-]+$/.test(v) || /^data\.aws_iam_policy_document\.[\w-]+\.json$/.test(v) || /^(aws_iam_policy|data\.aws_iam_policy)\.[\w-]+\.(arn|policy)$/.test(v)) { lines.push(`${it.name} = ${v}`); continue; }
          return { unreadable: squash(body) };
        }
        lines.push(...attrLines(it));
      } else if (ROLE_ATTR.test(it.name)) {
        lines.push(...attrLines(it));
      }
    } else if (full) {
      lines.push(`${it.name}${it.labels.map((l) => ` "${l}"`).join('')} { ${squash(it.body)} }`);
    } else if (it.name === 'dynamic' || /role|principal|polic|grant|permission/.test(it.name)) {
      // a nested block on another type that carries a role or a policy (for example a target's ecs or run_command role)
      const inner = blockLines(type, it.body, isData);
      if (inner.unreadable !== undefined) return inner;
      lines.push(...inner.lines.map((l) => `${it.name}.${l}`));
    } else {
      const inner = blockLines(type, it.body, isData);
      if (inner.unreadable !== undefined) return inner;
      lines.push(...inner.lines.map((l) => `${it.name}.${l}`));
    }
  }
  return { lines };
}

/**
 * Every IAM owner of a set of .tf files: key "<folder>/<type>.<label>" (data blocks "<folder>/data.<type>.<label>", modules
 * "<folder>/module.<label>"), with its lines (sorted, unique) or its unreadable text, and the file it is in.
 * Types that look like IAM but are not known are listed apart (`unknown`): new or changed, they fail.
 */
// What one file contributes depends on its text AND on its path (the owner key and the `file` field hold the folder and the
// name), so the memo is keyed by both: a copy of a file in a new folder is a new owner, as before.
const fileOps = new Map();
export function iamOwners(files) {
  const owners = {};
  const unknown = {};
  for (const f of files) {
    const memoKey = f.oid ? `${f.oid}\n${f.path}` : null;
    let ops = memoKey ? fileOps.get(memoKey) : undefined;
    if (!ops) { ops = opsOfFile(f.path, f.text); if (memoKey) fileOps.set(memoKey, ops); }
    for (const [op, key, v] of ops) {
      if (op === 'unknown') { unknown[key] = { ...v }; continue; }
      const prev = owners[key];
      if (op === 'add' && prev && prev.lines && v.lines) { prev.lines = [...new Set([...prev.lines, ...v.lines])].sort(); continue; }
      owners[key] = v.lines ? { ...v, lines: [...v.lines] } : { ...v };
    }
  }
  return { owners, unknown };
}

/** One file as a list of steps ['set' | 'add' | 'unknown', key, value], applied in order by iamOwners. */
function opsOfFile(path, text) {
  const ops = [];
  const dir = posix.dirname(path);
  let bl;
  try { bl = tfBlocks(stripTf(text)); } catch (e) { return [['set', `${path}#file`, { file: path, unreadable: squash(stripTf(text)), why: e.message }]]; }
  for (const b of bl) {
    let key;
    let type;
    const isData = b.kind === 'data';
    if (b.kind === 'resource' || isData) { type = b.labels[0]; key = `${dir}/${isData ? 'data.' : ''}${type}.${b.labels[1]}`; }
    else if (b.kind === 'module') { type = 'module'; key = `${dir}/module.${b.labels[0]}`; }
    else if (b.kind === 'locals') {
      // a local that holds a policy or a role (a shared trust policy, a list of role names) is an owner of its own
      let its;
      try { its = items(b.body); } catch (e) { ops.push(['set', `${path}#locals`, { file: path, unreadable: squash(b.body), why: e.message }]); continue; }
      for (const it of its) {
        if (it.t !== 'attr' || !(LOCAL_ATTR.test(it.name) || /^jsonencode\s*\(/.test(it.value))) continue;
        const k = `${dir}/locals.${it.name}`;
        if (/^jsonencode\s*\(/.test(it.value)) {
          try { ops.push(['set', k, { file: path, lines: [...new Set(docLines(jsonencodeDoc(it.value)))].sort() }]); } catch (e) { ops.push(['set', k, { file: path, unreadable: squash(it.value), why: e.message }]); }
        } else ops.push(['set', k, { file: path, lines: attrLines(it) }]);
      }
      continue;
    }
    else continue;
    let got;
    try {
      if (type === 'module') {
        const its = items(b.body).filter((x) => x.t === 'attr' && MODULE_ATTR.test(x.name));
        got = { lines: its.flatMap(attrLines) };
      } else {
        got = blockLines(type, b.body, isData);
      }
    } catch (e) { got = { unreadable: squash(b.body), why: e.message }; }
    const fullName = isData ? `data.${type}` : type;
    if (type !== 'module' && !IAM_TYPES.has(fullName) && !NOT_IAM.has(type) && IAM_LIKE.test(type)) ops.push(['unknown', key, { file: path, text: squash(b.body) }]);
    if (got.unreadable === undefined && got.lines.length === 0) continue;
    ops.push(['add', key, got.unreadable !== undefined ? { file: path, unreadable: got.unreadable, why: got.why ?? 'policy not readable' } : { file: path, lines: [...new Set(got.lines)].sort() }]);
  }
  return ops;
}

export function tfFilesAt(root, tree, dirs) {
  const paths = [];
  for (const d of dirs) for (const p of listAt(root, tree, d)) if (p.endsWith('.tf') && !p.includes('/.terraform/')) paths.push(p);
  prefetch(root, tree, paths);
  return paths.map((p) => ({ path: p, text: readAt(root, tree, p) ?? '', oid: tree.disk ? undefined : oidAt(root, tree.rev, p) }));
}

// ---------------------------------------------------------------- the permission check

const KINDS = [['key missing', /^KEY MISSING\s/], ['missing', /^MISSING\s/], ['could not judge', /^could not judge\s/], ['warning', /^warning\s/], ['accepted', /^accepted\s/]];
const COUNT_NAME = { missing: 'missing', 'key missing': 'key missing', 'could not judge': 'could not judge', warning: 'warnings', accepted: 'accepted' };
export const DECLARABLE = new Set(['could not judge', 'accepted']);
/** The permission check's text after a model call by a role without the two Marketplace rights (check-permissions.py). */
export const MARKETPLACE_TEXT = "could not judge: depends on the account's model subscription; the role lacks aws-marketplace:ViewSubscriptions and Subscribe";
/**
 * pins.5 (NH-379 D-379.17): the one warning a card may declare, in its printed form, character for character:
 * "warning <function> <bedrock:InvokeModel | bedrock:InvokeModelWithResponseStream> - <MARKETPLACE_TEXT>". Any other warning stays
 * undeclarable.
 */
export const MARKETPLACE_WARNING = new RegExp(`^warning \\S+ bedrock:(InvokeModel|InvokeModelWithResponseStream) - ${MARKETPLACE_TEXT.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`);
/** May a new permission line of this kind be declared? */
export const declarable = (kind, line) => DECLARABLE.has(kind) || (kind === 'warning' && MARKETPLACE_WARNING.test(line));

/** A finding line without its place in the code and without "[already on the base branch]"; runs of spaces made one. */
export const normPermLine = (l) => l.replace(/\s*\[already on the base branch\]\s*$/, '').replace(/\s+\([^()]*:\d+\)\s*$/, '').replace(/\s+/g, ' ').trim();

export function parsePerm(out) {
  const lines = [];
  for (const raw of out.split('\n')) {
    const k = KINDS.find(([, re]) => re.test(raw));
    if (k) lines.push({ kind: k[0], line: normPermLine(raw) });
  }
  const countsLine = out.split('\n').find((l) => l.startsWith('functions read:'));
  if (!countsLine) throw new PinsError('the permission check printed no "functions read:" line');
  const counts = {};
  for (const m of countsLine.matchAll(/([a-z ]+):\s*(\d+)/g)) counts[m[1].trim()] = Number(m[2]);
  return { lines, counts, countsLine };
}

function runPermRaw(script, dir) {
  stats.python++;
  const r = spawnSync('python3', [script, '--root', dir, ...PERM_ARGS], { cwd: dir, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, env: { ...process.env, GITHUB_STEP_SUMMARY: '' } });
  if (r.status !== 0) throw new PinsError(`the permission check did not run (exit ${r.status}): ${(r.stderr || r.stdout || '').slice(-500)}`);
  return r.stdout;
}

// ---- one scratch checkout for the whole run, moved from tree to tree (replaces one `git worktree add` per permission run)

let scratch = null;
/**
 * Moves the scratch checkout `dir` to `rev`: `checkout -f`, `clean -ffdx`, then proves the folder is exactly `rev`: clean
 * exited 0, nothing is left over (not even an ignored file) and HEAD is `rev`. Throws otherwise, so the permission check never
 * runs on a mixed tree. A leftover file from the tree before could change what the check prints.
 */
export function moveScratch(root, dir, rev) {
  const want = gitLine(root, ['rev-parse', '--verify', `${rev}^{commit}`]);
  git(dir, ['checkout', '-f', '--detach', '--quiet', want]);
  stats.git++;
  const c = spawnSync('git', ['clean', '-ffdxq'], { cwd: dir, encoding: 'utf8' });
  if (c.status !== 0) throw new PinsError(`the scratch checkout could not be cleaned (git clean exit ${c.status}): ${(c.stderr || '').trim().slice(0, 300)}`);
  const left = (git(dir, ['status', '--porcelain', '--ignored']) ?? '').trim();
  if (left) throw new PinsError(`the scratch checkout is not clean after the move: ${left.slice(0, 300)}`);
  const head = gitLine(dir, ['rev-parse', 'HEAD']);
  if (head !== want) throw new PinsError(`the scratch checkout is at ${head}, not ${want}`);
}
function scratchAt(root, rev) {
  if (!scratch || scratch.root !== root) {
    dropScratch();
    const dir = mkdtempSync(join(tmpdir(), 'pins-wt-'));
    scratch = { root, dir };
    git(root, ['worktree', 'add', '--detach', '--quiet', dir, rev]);
  }
  moveScratch(root, scratch.dir, rev);
  return scratch.dir;
}
function dropScratch() {
  if (!scratch) return;
  git(scratch.root, ['worktree', 'remove', '--force', scratch.dir], { allowFail: true });
  try { rmSync(scratch.dir, { recursive: true, force: true }); } catch { /* stays in the temp folder */ }
  git(scratch.root, ['worktree', 'prune'], { allowFail: true });
  scratch = null;
}
/** Removes the scratch checkout and the copied scripts. Every command ends with it, also when it fails. */
export function closeScratch() {
  dropScratch();
  if (scriptDir) { rmSync(scriptDir, { recursive: true, force: true }); scriptDir = null; scripts.clear(); }
}

// ---- permission results: one memo inside the run, and the trusted cache file. The pull request's own two runs use neither.

let scriptDir = null;
const scripts = new Map();
/** The start's copy of the permission check, written once to a temp folder (by blob id). */
function scriptFile(root, oid) {
  if (scripts.has(oid)) return scripts.get(oid);
  if (!scriptDir) scriptDir = mkdtempSync(join(tmpdir(), 'pins-perm-'));
  loadBlobs(root, [oid]);
  const f = join(scriptDir, `${oid}.py`);
  writeFileSync(f, blobs.get(oid));
  scripts.set(oid, f);
  return f;
}
let pyVersion = null;
function python() {
  if (pyVersion === null) { const r = spawnSync('python3', ['--version'], { encoding: 'utf8' }); pyVersion = `${r.stdout ?? ''}${r.stderr ?? ''}`.trim(); }
  return pyVersion;
}
const treeIds = new Map();
function treeId(root, rev) {
  const k = `${root}\n${rev}`;
  if (!treeIds.has(k)) treeIds.set(k, gitLine(root, ['rev-parse', `${rev}^{tree}`]));
  return treeIds.get(k);
}
const perm = { cache: undefined, record: null, used: [], memo: new Map() };
/** For perm-cache.mjs write: no cache in, and every result the ledger runs is recorded. */
export function permCacheSetup({ entries = null, record = null } = {}) {
  perm.cache = entries ? new Map(entries.map((e) => [keyOf(e), e])) : null;
  perm.record = record;
}
function cacheMap() {
  if (perm.cache !== undefined) return perm.cache;
  perm.cache = null;
  const f = process.env.PINS_PERM_CACHE;
  if (f) {
    const entries = readCache(f);
    if (entries === null) { if (existsSync(f)) process.stderr.write(`pins: the permission cache ${f} is damaged; every permission check runs\n`); }
    else { perm.cache = new Map(entries.map((e) => [keyOf(e), e])); stats.cacheEntries = entries.length; }
  }
  return perm.cache;
}
/**
 * The permission check's raw output at `rev` for the script blob `oid`. fresh: Python always runs, nothing is read from the memo
 * or the cache and nothing is kept (the pull request's own runs: a "was" taken from a cache or a memo could hide a new line).
 */
function permAt(root, rev, oid, o = {}) {
  const key = { tree: treeId(root, rev), script: oid, python: python(), args: PERM_ARGS, format: FORMAT };
  const k = keyOf(key);
  if (!o.fresh) {
    if (perm.memo.has(k)) return perm.memo.get(k);
    const hit = cacheMap()?.get(k);
    if (hit) {
      stats.cacheUsed++;
      perm.used.push({ key, rev, merge: o.merge, output: hit.output });
      perm.memo.set(k, hit.output);
      return hit.output;
    }
  }
  const out = runPermRaw(scriptFile(root, oid), scratchAt(root, rev));
  if (!o.fresh) {
    perm.memo.set(k, out);
    if (perm.record) perm.record.push({ ...key, output: out });
  }
  return out;
}

/** Both runs of the START's copy of the permission check: on the start and on `tree`. Null when the start has no such script. */
export function permissionRuns(root, start, tree, o = {}) {
  const oid = oidAt(root, start, PERM_SCRIPT);
  if (oid === null) return null;
  const was = parsePerm(permAt(root, start, oid, o));
  const now = tree.disk ? parsePerm(runPermRaw(scriptFile(root, oid), root)) : parsePerm(permAt(root, tree.rev, oid, o));
  return { was, now };
}

function multisetMinus(a, b) {
  const m = new Map();
  for (const x of b) m.set(x, (m.get(x) ?? 0) + 1);
  const out = [];
  for (const x of a) { const n = m.get(x) ?? 0; if (n > 0) m.set(x, n - 1); else out.push(x); }
  return out;
}

// ---------------------------------------------------------------- declarations

/** Reads and checks every allow/*.json of a tree. Problems name the file. */
export function readDeclarations(root, tree) {
  const decls = [];
  const problems = [];
  for (const p of listAt(root, tree, ALLOW)) {
    const name = posix.basename(p);
    if (posix.dirname(p) !== ALLOW) { problems.push(`${p}: declarations sit directly in ${ALLOW}/`); continue; }
    if (name === 'README.md') continue;
    if (!name.endsWith('.json')) { problems.push(`${p}: only <card>.json files and README.md belong in ${ALLOW}/`); continue; }
    const stem = name.slice(0, -5);
    const text = readAt(root, tree, p);
    let d;
    try { d = JSON.parse(text); } catch (e) { problems.push(`${p}: not valid JSON (${e.message})`); continue; }
    const why = validate(d, stem);
    if (why.length) { problems.push(...why.map((w) => `${p}: ${w}`)); continue; }
    decls.push({ path: p, card: d.card, ledger: stem.startsWith('ledger-') ? d.merge : undefined, files: d.files ?? [], iam: d.iam ?? [], permission_lines: d.permission_lines ?? [] });
  }
  return { decls, problems };
}

export function validate(d, stem) {
  const out = [];
  if (!d || typeof d !== 'object' || Array.isArray(d)) return ['the file is not an object'];
  const isLedger = stem.startsWith('ledger-');
  const keys = isLedger ? LEDGER_KEYS : DECL_KEYS;
  for (const k of Object.keys(d)) if (!keys.has(k)) out.push(`unknown key "${k}" (allowed: ${[...keys].join(', ')})`);
  if (typeof d.card !== 'string' || d.card !== stem) out.push(`"card" must be "${stem}", the file's own name`);
  if (!/^[a-z0-9][a-z0-9.-]*$/.test(stem)) out.push('the file name must be a lock name (lower case, digits, dots and dashes)');
  if (isLedger && (typeof d.merge !== 'string' || !/^[0-9a-f]{40}$/.test(d.merge) || `ledger-${d.merge}` !== stem)) out.push('"merge" must be the full sha in the file name');
  if (d.why !== undefined && typeof d.why !== 'string') out.push('"why" must be a string');
  const arr = (k) => d[k] === undefined || Array.isArray(d[k]);
  for (const k of ['files', 'iam', 'permission_lines']) if (!arr(k)) out.push(`"${k}" must be a list`);
  if (out.length) return out;
  const seen = new Set();
  for (const f of d.files ?? []) {
    if (!f || typeof f !== 'object' || Array.isArray(f)) { out.push('a files entry is not an object'); continue; }
    const fk = Object.keys(f).sort().join(',');
    if (fk !== 'diff,path') out.push(`a files entry has keys ${fk} (exactly path and diff)`);
    if (typeof f.path !== 'string' || typeof f.diff !== 'string') { out.push('files path and diff are strings'); continue; }
    if (f.path.startsWith('/') || f.path.split('/').includes('..') || f.path.startsWith(`${ACC}/`)) out.push(`files path ${f.path}: a repository path outside ${ACC}/`);
    if (f.diff === '' || !f.diff.startsWith('@@\n')) out.push(`files ${f.path}: the diff is the text "node pins.mjs declare" prints (starts with "@@")`);
    if (seen.has(`f:${f.path}`)) out.push(`files ${f.path} is listed twice`);
    seen.add(`f:${f.path}`);
  }
  for (const g of d.iam ?? []) {
    if (!g || typeof g !== 'object' || Array.isArray(g)) { out.push('an iam entry is not an object'); continue; }
    const gk = Object.keys(g).sort().join(',');
    if (gk !== 'line,role') out.push(`an iam entry has keys ${gk} (exactly role and line)`);
    if (typeof g.role !== 'string' || typeof g.line !== 'string' || !g.role || !g.line) { out.push('iam role and line are non-empty strings'); continue; }
    if (seen.has(`i:${g.role}\n${g.line}`)) out.push(`iam ${g.role} "${g.line}" is listed twice`);
    seen.add(`i:${g.role}\n${g.line}`);
  }
  if (isLedger && d.permission_lines !== undefined) out.push('a ledger repair records files and iam only');
  for (const l of d.permission_lines ?? []) {
    if (typeof l !== 'string' || !l) { out.push('permission_lines are non-empty strings'); continue; }
    if (normPermLine(l) !== l) out.push(`permission line "${l}" is not in the printed form (no place, single spaces)`);
    const k = KINDS.find(([, re]) => re.test(l));
    if (!k || !declarable(k[0], l)) out.push(`permission line "${l}": only new "could not judge" and "accepted" lines can be declared, and the one Marketplace warning line (pins.5)`);
  }
  if (!(d.files ?? []).length && !(d.iam ?? []).length && !(d.permission_lines ?? []).length) out.push('declares nothing');
  return out;
}

// ---------------------------------------------------------------- what a change does to the guarded things

export function readConfig(root, tree) {
  const t = readAt(root, tree, CONFIG);
  if (t === null) return null;
  let c;
  try { c = JSON.parse(t); } catch (e) { throw new PinsError(`${CONFIG}: not valid JSON (${e.message})`); }
  const ok = c && Array.isArray(c.watched) && c.watched.every((x) => typeof x === 'string') && Array.isArray(c.iam_dirs) && c.iam_dirs.every((x) => typeof x === 'string');
  if (!ok) throw new PinsError(`${CONFIG}: needs "watched" and "iam_dirs" lists of strings`);
  return c;
}

/** The watched files plus every lambda/shared file each one imports (relative imports, read at `tree`, which is the start). */
export function watchedSet(root, tree, config) {
  const set = new Set(config.watched);
  for (const w of config.watched) {
    const text = readAt(root, tree, w);
    if (text === null || !/\.(mjs|js|cjs|ts)$/.test(w)) continue;
    for (const m of text.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|^\s*import\s+)(['"])(\.{1,2}\/[^'"]+)\1/gm)) {
      const p = posix.normalize(posix.join(posix.dirname(w), m[2]));
      if (p.startsWith('lambda/shared/')) set.add(p);
    }
  }
  return [...set].sort();
}

/**
 * What a change from `from` (a commit) to `to` (a tree) does: watched-file diffs, IAM lines added, owners that became or stayed
 * unreadable with a different text, IAM-like types it does not know, and new permission lines with the count moves.
 */
export function effects(root, from, to, opts) {
  const { config, watched, wantPerm } = opts;
  const changed = changedPaths(root, from, to);
  const out = { changed, files: {}, iamAdded: [], unreadable: [], unknown: [], perm: null };
  const paths = new Set([...watched, ...(opts.extraPaths ?? [])]);
  for (const p of paths) {
    if (!changed.includes(p)) continue;
    const d = normalisedDiff(readAt(root, atRev(from), p), readAt(root, to, p));
    out.files[p] = d;
  }
  const tfTouched = changed.some((p) => p.endsWith('.tf') && config.iam_dirs.some((d) => p === d || p.startsWith(`${d}/`)));
  if (tfTouched) {
    const was = iamOwners(tfFilesAt(root, atRev(from), config.iam_dirs));
    const now = iamOwners(tfFilesAt(root, to, config.iam_dirs));
    for (const [k, o] of Object.entries(now.owners)) {
      const w = was.owners[k];
      if (o.unreadable !== undefined) {
        if (!w || w.unreadable !== o.unreadable) out.unreadable.push({ owner: k, file: o.file, why: o.why });
        continue;
      }
      const before = new Set(w && w.lines ? w.lines : []);
      for (const l of o.lines) if (!before.has(l)) out.iamAdded.push({ role: k, line: l });
    }
    for (const [k, u] of Object.entries(now.unknown)) {
      const w = was.unknown[k];
      if (!w || w.text !== u.text) out.unknown.push(k);
    }
  }
  if (wantPerm) {
    const runs = permissionRuns(root, from, to, { fresh: !!opts.fresh, merge: opts.merge });
    if (runs === null) out.perm = { error: `the start has no ${PERM_SCRIPT}` };
    else {
      const added = multisetMinus(runs.now.lines.map((x) => `${x.kind}\n${x.line}`), runs.was.lines.map((x) => `${x.kind}\n${x.line}`)).map((s) => { const [kind, line] = s.split('\n'); return { kind, line }; });
      const removed = multisetMinus(runs.was.lines.map((x) => `${x.kind}\n${x.line}`), runs.now.lines.map((x) => `${x.kind}\n${x.line}`)).map((s) => { const [kind, line] = s.split('\n'); return { kind, line }; });
      const countProblems = [];
      for (const [kind, name] of Object.entries(COUNT_NAME)) {
        const want = (runs.was.counts[name] ?? 0) + added.filter((x) => x.kind === kind).length - removed.filter((x) => x.kind === kind).length;
        if ((runs.now.counts[name] ?? 0) !== want) countProblems.push(`the "${name}" count moved from ${runs.was.counts[name]} to ${runs.now.counts[name]}, but its lines say ${want}`);
      }
      out.perm = { added, removed, countProblems, was: runs.was.countsLine, now: runs.now.countsLine };
    }
  }
  return out;
}

/**
 * Judges effects against the active declarations. Returns { problems, carried: {card: 'all'|'none'|'part'} }.
 * `repair` (a ledger file) covers exact files and iam of one merge.
 */
export function judge(eff, active, watched, repair) {
  const problems = [];
  // permission lines count only when the permission check ran (the ledger runs it only where a declaration needs it)
  const parts = new Map(active.map((d) => [d.card, { total: d.files.length + d.iam.length + (eff.perm ? d.permission_lines.length : 0), hit: 0 }]));
  const hit = (card) => { parts.get(card).hit++; };
  // two active declarations for one thing
  const byPath = new Map();
  const byGrant = new Map();
  const byPerm = new Map();
  for (const d of active) {
    for (const f of d.files) byPath.set(f.path, [...(byPath.get(f.path) ?? []), { d, f }]);
    for (const g of d.iam) byGrant.set(`${g.role}\n${g.line}`, [...(byGrant.get(`${g.role}\n${g.line}`) ?? []), d]);
    for (const l of new Set(d.permission_lines)) byPerm.set(l, [...(byPerm.get(l) ?? []), d]);
  }
  for (const [p, l] of byPath) if (l.length > 1) problems.push(`two active declarations change ${p}: ${l.map((x) => x.d.card).join(', ')}`);
  for (const [g, l] of byGrant) if (l.length > 1) problems.push(`two active declarations add ${g.replace('\n', ' ')}: ${l.map((x) => x.card).join(', ')}`);
  for (const [g, l] of byPerm) if (l.length > 1) problems.push(`two active declarations add permission line "${g}": ${l.map((x) => x.card).join(', ')}`);

  // files
  const repairFiles = new Map((repair?.files ?? []).map((f) => [f.path, f.diff]));
  for (const [p, d] of Object.entries(eff.files)) {
    const decl = (byPath.get(p) ?? []);
    const exact = decl.filter((x) => x.f.diff === d.diff);
    if (d.diff === '') continue;
    if (!d.unique) problems.push(`${p}: a hunk's surrounding lines occur more than once in the start file even with 60 lines of context; the change cannot be placed exactly`);
    if (exact.length === 1 && d.unique) { hit(exact[0].d.card); continue; }
    if (repairFiles.get(p) === d.diff) continue;
    if (watched.includes(p)) {
      problems.push(decl.length
        ? `${p} (watched) changed, but not exactly as ${decl.map((x) => x.d.card).join(', ')} declared. The change is:\n${d.diff}`
        : `${p} (watched) changed with no declaration. The change is:\n${d.diff}`);
    }
  }
  // iam
  const repairIam = new Set((repair?.iam ?? []).map((g) => `${g.role}\n${g.line}`));
  for (const g of eff.iamAdded) {
    const k = `${g.role}\n${g.line}`;
    const ds = byGrant.get(k) ?? [];
    if (ds.length === 1) { hit(ds[0].card); continue; }
    if (repairIam.has(k)) continue;
    if (ds.length === 0) problems.push(`new IAM line with no declaration: ${g.role}: ${g.line}`);
  }
  for (const u of eff.unreadable) {
    const fd = eff.files[u.file];
    const fileCarried = !!fd && fd.diff !== '' && (active.some((d) => d.files.some((f) => f.path === u.file && fd.diff === f.diff)) || repairFiles.get(u.file) === fd.diff);
    if (!fileCarried) problems.push(`${u.owner}: a policy that cannot be read (${u.why}) is new or changed; it must be the same text as at the start, or ${u.file} must carry a declared files diff`);
  }
  for (const k of eff.unknown) problems.push(`${k}: a resource type that looks like IAM but the checker does not know is new or changed (add the type to the checker under a pins lock first)`);
  // permission
  if (eff.perm) {
    if (eff.perm.error) problems.push(eff.perm.error);
    else {
      const used = new Map(); // pins.7: a line printed n times is declared n times
      for (const x of eff.perm.added) {
        if (!declarable(x.kind, x.line)) { problems.push(`new permission finding that can never be declared: ${x.line}`); continue; }
        const ds = byPerm.get(x.line) ?? [];
        if (ds.length === 1) {
          const n = (used.get(x.line) ?? 0) + 1;
          used.set(x.line, n);
          const listed = ds[0].permission_lines.filter((l) => l === x.line).length;
          if (n <= listed) hit(ds[0].card);
          else if (n === listed + 1) problems.push(`permission line declared ${listed === 1 ? 'once' : `${listed} times`} and printed more often: ${x.line}`);
        }
        else if (ds.length === 0) problems.push(`new permission line with no declaration: ${x.line}`);
      }
      problems.push(...eff.perm.countProblems);
    }
  }
  // all or nothing per declaration
  const carried = {};
  for (const d of active) {
    const p = parts.get(d.card);
    carried[d.card] = p.hit === 0 ? 'none' : p.hit === p.total ? 'all' : 'part';
    if (carried[d.card] === 'part') problems.push(`${d.card}: this change carries ${p.hit} of the ${p.total} declared lines; a declaration is used whole or not at all (a declared line the build does not make is a spare allowance)`);
  }
  return { problems, carried };
}

// ---------------------------------------------------------------- the ledger

/** The first first-parent commit on `head`'s history that has watched.json (the cut-over), or null. */
export function cutover(root, head) {
  unshallow(root, true);
  const out = gitLine(root, ['log', '--first-parent', '--reverse', '--format=%H', '--diff-filter=A', head, '--', CONFIG]);
  return out ? out.split('\n')[0] : null;
}

/**
 * Walks develop's first-parent history from the cut-over to `head`. Each commit after the cut-over must change watched files
 * only as one active declaration says (or as allow/ledger-<sha>.json at `head` says), and carries every active declaration whole
 * or not at all; a carried one is spent. Ends with the grants check: every IAM line at `head` is at the cut-over or declared.
 */
export function ledger(root, head, opts = {}) {
  const problems = [];
  const cut = cutover(root, head);
  const result = { cutover: cut, walked: 0, spent: {}, problems };
  if (!cut) return result; // pins are not on this history yet (the pull request that brings them in)
  // one git call for the whole walk: each merge, its tree, its first parent and its subject
  const walk = (git(root, ['log', '--first-parent', '--reverse', '--format=%H%x00%T%x00%P%x00%s%x00', `${cut}..${head}`]) ?? '').split('\0\n').filter(Boolean).map((rec) => {
    const [m, tree, parents, subject] = rec.replace(/^\n/, '').split('\0');
    const parent = (parents ?? '').split(' ')[0];
    if (!m || !tree || !parent) throw new PinsError(`git log: cannot read the walk record "${rec.slice(0, 80)}"`);
    treeIds.set(`${root}\n${m}`, tree);
    return { m, parent, subject: subject ?? '' };
  });
  perm.used = [];
  const atHead = readDeclarations(root, atRev(head));
  const repairs = new Map(atHead.decls.filter((d) => d.ledger).map((d) => [d.ledger, d]));
  for (const { m, parent, subject } of walk) {
    result.walked++;
    const config = readConfig(root, atRev(parent));
    if (!config) { problems.push(`${m.slice(0, 9)}: ${CONFIG} is missing at its parent`); continue; }
    const changed = changedPaths(root, parent, atRev(m));
    if (!changed.some((p) => !p.startsWith(`${ACC}/`))) continue; // only tests and declarations: nothing can be carried
    const { decls, problems: bad } = readDeclarations(root, atRev(m));
    if (bad.length) problems.push(...bad.map((b) => `${m.slice(0, 9)}: ${b}`));
    const active = decls.filter((d) => !d.ledger && !result.spent[d.path]);
    const watched = watchedSet(root, atRev(parent), config);
    const wantPerm = active.some((d) => d.permission_lines.length) && changed.some((p) => /^(lambda|infra|talent-flow-infra|scripts\/ci)\//.test(p));
    const eff = effects(root, parent, atRev(m), { config, watched, wantPerm, merge: m, extraPaths: active.flatMap((d) => d.files.map((f) => f.path)) });
    const j = judge(eff, active, watched, repairs.get(m));
    // In the ledger a permission run happens only when an active declaration has permission lines: other permission moves were
    // judged on their pull request. Grants at the end are judged as a whole (below).
    problems.push(...j.problems.filter((p) => !/^new IAM line with no declaration/.test(p)).map((p) => `${m.slice(0, 9)} ${subject.slice(0, 70)}: ${p}`));
    for (const [card, how] of Object.entries(j.carried)) if (how === 'all') result.spent[active.find((d) => d.card === card).path] = m;
  }
  // One result taken from the cache is run again. Which one: the entry at GITHUB_RUN_ID mod the number the walk used, in walk
  // order, so different runs test different entries. A cache that no longer matches a fresh run is red (it is not trusted).
  if (perm.used.length) {
    const n = Number(process.env.GITHUB_RUN_ID);
    const u = perm.used[Number.isSafeInteger(n) && n >= 0 ? n % perm.used.length : 0];
    const fresh = runPermRaw(scriptFile(root, u.key.script), scratchAt(root, u.rev));
    if (fresh !== u.output) {
      const subject = walk.find((w) => w.m === u.merge)?.subject ?? '';
      problems.push(`${u.merge.slice(0, 9)} ${subject.slice(0, 70)}: cached permission result does not match a fresh run of the permission check on ${u.rev.slice(0, 9)} (the cache is not trusted)`);
    }
  }
  // grants: today's lines are the cut-over's plus declared ones
  const config = readConfig(root, atRev(head));
  if (config) {
    const was = iamOwners(tfFilesAt(root, atRev(cut), config.iam_dirs));
    const now = iamOwners(tfFilesAt(root, atRev(head), config.iam_dirs));
    const declared = new Set(atHead.decls.flatMap((d) => d.iam.map((g) => `${g.role}\n${g.line}`)));
    const filesDeclared = new Set(atHead.decls.flatMap((d) => d.files.map((f) => f.path)));
    for (const [k, o] of Object.entries(now.owners)) {
      const w = was.owners[k];
      if (o.unreadable !== undefined) {
        if ((!w || w.unreadable !== o.unreadable) && !filesDeclared.has(o.file)) problems.push(`ledger: ${k} cannot be read and differs from the cut-over, and no declaration names ${o.file}`);
        continue;
      }
      const before = new Set(w && w.lines ? w.lines : []);
      for (const l of o.lines) if (!before.has(l) && !declared.has(`${k}\n${l}`)) problems.push(`ledger: ${k}: "${l}" is not at the cut-over and no declaration adds it`);
    }
  }
  return result;
}

// ---------------------------------------------------------------- the pull request check

function mode(root, env) {
  if (env.GITHUB_ACTIONS === 'true' && env.PINS_BASE_REF === 'main' && env.PINS_PR_HEAD) {
    unshallow(root);
    git(root, ['fetch', '--quiet', '--no-tags', 'origin', '+refs/heads/develop:refs/remotes/origin/develop'], { allowFail: true });
    const onDevelop = gitLine(root, ['rev-list', '--first-parent', 'origin/develop']).split('\n').includes(env.PINS_PR_HEAD);
    if (onDevelop) return { ledgerOnly: true, head: env.PINS_PR_HEAD };
  }
  return { ledgerOnly: false };
}

export function check(root, opts = {}) {
  const env = opts.env ?? process.env;
  const m = mode(root, env);
  if (m.ledgerOnly) {
    const l = ledger(root, m.head);
    return { ok: l.problems.length === 0, mode: 'release: ledger only', ...l };
  }
  const start = opts.start ?? findStart(root, env);
  const tree = opts.tree ?? onDisk;
  // A hotfix into main: main's history is not develop's, so which declarations are spent comes from develop's ledger, whose
  // own problems are develop's runs' business.
  const hotfix = env.GITHUB_ACTIONS === 'true' && env.PINS_BASE_REF === 'main';
  const l = hotfix ? ledger(root, gitLine(root, ['rev-parse', 'origin/develop'])) : ledger(root, start);
  const problems = hotfix ? [] : [...l.problems];
  const startConfig = readConfig(root, atRev(start));
  const config = startConfig ?? readConfig(root, tree); // the pull request that brings the pins in
  if (!config) return { ok: false, mode: 'pull request', start, problems: [...problems, `${CONFIG} is in neither the start nor this tree`] };
  if (!startConfig && l.cutover) problems.push(`${CONFIG} is missing at the start although the cut-over ${l.cutover} has it`);
  const { decls, problems: bad } = readDeclarations(root, tree);
  problems.push(...bad);
  const active = decls.filter((d) => !d.ledger && !l.spent[d.path]);
  // a declaration that was spent cannot be changed back to life
  for (const d of decls) if (l.spent[d.path] && readAt(root, atRev(start), d.path) !== readAt(root, tree, d.path)) problems.push(`${d.path} was spent by ${l.spent[d.path].slice(0, 9)} and is changed here; a new change needs a new card's declaration`);
  const watched = watchedSet(root, atRev(start), config);
  const eff = effects(root, start, tree, { config, watched, wantPerm: opts.perm !== false, fresh: true, extraPaths: active.flatMap((d) => d.files.map((f) => f.path)) });
  const j = judge(eff, active, watched, undefined);
  problems.push(...j.problems);
  return { ok: problems.length === 0, mode: 'pull request', start, cutover: l.cutover, walked: l.walked, spent: l.spent, watched, active: active.map((d) => d.card), carried: j.carried, permission: eff.perm && !eff.perm.error ? { was: eff.perm.was, now: eff.perm.now } : eff.perm, problems };
}

/** The declaration this tree's change needs (from the start), as JSON text. */
export function declare(root, card, opts = {}) {
  const env = opts.env ?? process.env;
  const start = opts.start ?? findStart(root, env);
  const tree = opts.tree ?? onDisk;
  const config = readConfig(root, atRev(start)) ?? readConfig(root, tree);
  if (!config) throw new PinsError(`${CONFIG} is in neither the start nor this tree`);
  const watched = watchedSet(root, atRev(start), config);
  const eff = effects(root, start, tree, { config, watched, wantPerm: opts.perm !== false, fresh: true });
  const d = { card, files: [], iam: [], permission_lines: [], why: opts.why ?? '' };
  const notes = [];
  for (const [p, x] of Object.entries(eff.files)) {
    if (!x.diff) continue;
    if (!x.unique) notes.push(`${p}: no context up to 60 lines makes a hunk unique; the check will refuse it`);
    d.files.push({ path: p, diff: x.diff });
  }
  d.iam = eff.iamAdded;
  if (eff.perm && !eff.perm.error) {
    for (const x of eff.perm.added) (declarable(x.kind, x.line) ? d.permission_lines.push(x.line) : notes.push(`cannot be declared: ${x.line}`));
  }
  for (const u of eff.unreadable) notes.push(`unreadable policy ${u.owner}: declare a files diff for ${u.file} (node pins.mjs declare does not add it on its own)`);
  for (const u of eff.unknown) notes.push(`unknown IAM-like type: ${u}`);
  for (const k of ['files', 'iam', 'permission_lines']) if (!d[k].length) delete d[k];
  if (!d.why) delete d.why;
  return { declaration: d, notes };
}

/**
 * Family C: should a "this pull request changes only these files" test still judge? True until the card's build has merged: a
 * first-parent commit on the start's history, at or after the one that brought <card>.spec.ts in, changed one of `paths` (its
 * own non-test files). False after. Fails closed: no history, or the spec file never came in, means judge.
 */
export function ownPrOnly(root, card, paths, opts = {}) {
  const env = opts.env ?? process.env;
  const start = opts.start ?? findStart(root, env);
  unshallow(root);
  const spec = `${ACC}/${card}.spec.ts`;
  const added = gitLine(root, ['log', '--first-parent', '--reverse', '--format=%H', '--diff-filter=A', start, '--', spec]).split('\n').filter(Boolean)[0];
  if (!added) return { judge: true, why: `${spec} is not on the start's history: this is the card's own pull request` };
  const own = paths.filter((p) => !p.startsWith(`${ACC}/`));
  if (!own.length) return { judge: true, why: 'no non-test path given: always judge' };
  const parent = git(root, ['rev-parse', '--verify', '-q', `${added}^1`], { allowFail: true });
  const range = parent ? [`${parent.trim()}..${start}`] : [start];
  const built = gitLine(root, ['log', '--first-parent', '--format=%H', ...range, '--', ...own]).split('\n').filter(Boolean);
  return built.length ? { judge: false, why: `the build merged in ${built[built.length - 1].slice(0, 9)}` } : { judge: true, why: 'the build has not merged yet' };
}

// ---------------------------------------------------------------- command line

function args(argv) {
  const o = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) { const k = a.slice(2); if (['json'].includes(k)) o[k] = true; else o[k] = argv[++i]; } else o._.push(a);
  }
  return o;
}

function main() {
  const o = args(process.argv.slice(2));
  const cmd = o._[0];
  const root = resolve(o.root ?? gitLine(process.cwd(), ['rev-parse', '--show-toplevel']));
  const print = (x) => process.stdout.write(`${typeof x === 'string' ? x : JSON.stringify(x, null, 2)}\n`);
  try {
    if (cmd === 'check') {
      const r = check(root, { start: o.start, perm: o.perm !== 'off' });
      if (o.json) print(r);
      else {
        print(`pins check (${r.mode}): start ${r.start ?? '-'}, cut-over ${r.cutover ?? 'not on this history yet'}, ${r.walked ?? 0} commits walked`);
        if (r.permission?.now) print(`permission check: ${r.permission.now}`);
        print(r.ok ? 'ok: every guarded change is declared exactly' : `FAIL:\n- ${r.problems.join('\n- ')}`);
      }
      { process.exitCode = r.ok ? 0 : 1; return; }
    }
    if (cmd === 'ledger') {
      const head = o.head ?? gitLine(root, ['rev-parse', 'HEAD']);
      const r = ledger(root, head);
      print(o.json ? r : r.problems.length ? `FAIL:\n- ${r.problems.join('\n- ')}` : `ok: ${r.walked} commits since ${r.cutover ?? '(no cut-over yet)'}`);
      { process.exitCode = r.problems.length ? 1 : 0; return; }
    }
    if (cmd === 'declare') {
      if (!o.card) throw new PinsError('--card <card> is needed');
      const r = declare(root, o.card, { start: o.start, why: o.why, perm: o.perm !== 'off' });
      print(JSON.stringify(r.declaration, null, 2));
      for (const n of r.notes) process.stderr.write(`note: ${n}\n`);
      { process.exitCode = 0; return; }
    }
    if (cmd === 'own-pr-only') {
      if (!o.card || !o.paths) throw new PinsError('--card and --paths are needed');
      print(ownPrOnly(root, o.card, o.paths.split(',').filter(Boolean), { start: o.start }));
      { process.exitCode = 0; return; }
    }
    if (cmd === 'diff') {
      const rd = (f) => (f === '-' ? null : readFileSync(f, 'utf8'));
      const r = normalisedDiff(rd(o._[1]), rd(o._[2]));
      print(o.json ? r : r.diff);
      { process.exitCode = 0; return; }
    }
    if (cmd === 'iam') {
      const config = readConfig(root, o.at ? atRev(o.at) : onDisk);
      const dirs = o.dirs ? o.dirs.split(',') : config?.iam_dirs ?? ['infra', 'talent-flow-infra', 'bootstrap'];
      print(iamOwners(tfFilesAt(root, o.at ? atRev(o.at) : onDisk, dirs)));
      { process.exitCode = 0; return; }
    }
    throw new PinsError(`unknown command "${cmd ?? ''}" (check, ledger, declare, own-pr-only, diff, iam)`);
  } catch (e) {
    process.stderr.write(`pins: ${e.message}\n`);
    if (o.json) print({ ok: false, problems: [`the checker could not run: ${e.message}`] });
    { process.exitCode = 2; return; }
  } finally {
    closeScratch();
    if (process.env.PINS_STATS === '1') process.stderr.write(`pins stats: git processes ${stats.git}, permission runs ${stats.python}, cache entries ${stats.cacheEntries}, cache results used ${stats.cacheUsed}
`);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
