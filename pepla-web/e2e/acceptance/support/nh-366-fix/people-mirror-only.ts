// Child locks onb-22.12, onb-10.4, onb-20.2 and nh-384.1 (NH-366, 11 Dec 2026).
// NH-366 adds one thing to lambda/reviewDocumentVerification/index.mjs: an import of ../shared/people-mirror.mjs and one
// best-effort block that copies a passed ID or bank document into the person's record. Three older locks pin that file's
// hash; nh-384 AC-10 pins the permission check's "functions read:" line. These helpers let exactly that change through.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';

const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');

/** The AWS commands the mirror block may build: one read of the verification row, the transaction, the bank-number encrypt. */
const BLOCK_COMMANDS = ['GetItemCommand', 'TransactWriteItemsCommand', 'EncryptCommand'];
const BLOCK_IMPORTS = ['@aws-sdk/client-dynamodb', '@aws-sdk/client-kms'];
const IMPORT_LINE = /^import\s*\{[^}\n]*\}\s*from\s*'\.\.\/shared\/people-mirror\.mjs';[ \t]*\r?\n/gm;

const noComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"\\])\/\/[^\n]*/g, '$1');

/**
 * Is `src` the pinned file (sha256 `pinned`) plus only the NH-366 mirror: one people-mirror import line and one
 * `if (... decision === 'PASSED' ...) { try { ... } catch (...) { ... } }` block (with its comment lines) that calls
 * mirrorApprovedDocument, builds no AWS command but the three above, and never returns or throws? Everything outside the
 * import and the block must hash to `pinned`. Returns the reasons it is not, empty when it is.
 */
export function mirrorOnlyProblems(src: string, pinned: string): string[] {
  if (sha(src) === pinned) return [];
  const why: string[] = [];
  const imports = src.match(IMPORT_LINE) ?? [];
  if (imports.length !== 1) why.push(`expected exactly one import from ../shared/people-mirror.mjs, found ${imports.length}`);
  const lines = src.replace(IMPORT_LINE, '').split('\n');
  const calls = lines.map((l, i) => (/\bmirrorApprovedDocument\s*\(/.test(noComments(l)) ? i : -1)).filter((i) => i >= 0);
  if (calls.length !== 1) return [...why, `expected exactly one call of mirrorApprovedDocument, found ${calls.length}`];
  // The block starts at the nearest `if (` above the call whose condition holds decision === 'PASSED'.
  let start = -1;
  for (let i = calls[0]!; i >= 0; i--) if (/^\s*if\s*\(.*\bdecision\s*===\s*'PASSED'/.test(lines[i]!)) { start = i; break; }
  if (start < 0) return [...why, "the mirror call is not inside an if (... decision === 'PASSED' ...) block"];
  let depth = 0;
  let end = -1;
  let opened = false;
  for (let i = start; i < lines.length && end < 0; i++) {
    for (const ch of noComments(lines[i]!)) {
      if (ch === '{') { depth++; opened = true; }
      if (ch === '}' && --depth === 0 && opened) { end = i; break; }
    }
  }
  if (end < 0 || end < calls[0]!) return [...why, 'the mirror block has no closing brace after the call'];
  let from = start;
  while (from > 0 && /^\s*\/\//.test(lines[from - 1]!)) from--; // its comment lines
  const block = lines.slice(from, end + 1).join('\n');
  // nh-366-fix lock check round 1, FIX-1: judge the block on text where comments are gone and every quoted string is blanked,
  // read with quote marks understood, so a comment marker inside quotes cannot hide code.
  const masked = maskBlock(block);
  if (masked.problem) return [...why, masked.problem];
  const code = masked.code;
  const mirrorCalls = code.match(/\bmirrorApprovedDocument\s*\(/g)?.length ?? 0;
  if (mirrorCalls !== 1) why.push(`the block calls mirrorApprovedDocument ${mirrorCalls} times, not once`);
  if (!tryCatchOnly(code)) why.push('the block is not one if (...) { try { ... } catch (e) { ... } } (best effort: an error never reaches HR\'s answer)');
  // return and throw are judged outside nested functions (the encrypt helper returns its text; that is its own function).
  if (/\breturn\b|\bthrow\b|process\.exit|statusCode/.test(withoutFunctionBodies(code))) why.push('the block returns, throws or builds an answer of its own');
  const built = [...code.matchAll(/new\s+(\w+Command)\s*\(/g)].map((m) => m[1]!);
  const extra = built.filter((c) => !BLOCK_COMMANDS.includes(c));
  if (extra.length) why.push(`the block builds AWS commands beyond ${BLOCK_COMMANDS.join(', ')}: ${extra.join(', ')}`);
  // The module names sit in blanked strings: read each from the raw block at the same place.
  const loaded = [...code.matchAll(/import\s*\(\s*(['"])\s*\1\s*\)|import\s*\(/g)].map((m) => (m[1] ? /['"]([^'"]*)['"]/.exec(block.slice(m.index!, m.index! + m[0].length))![1]! : '(not a plain string)')).filter((m) => !BLOCK_IMPORTS.includes(m));
  if (loaded.length) why.push(`the block loads more than ${BLOCK_IMPORTS.join(' and ')}: ${loaded.join(', ')}`);
  // Outside the import and the block, nothing moved: the remainder hashes to the pinned file, give or take one blank line
  // that came in with the block.
  const before = lines.slice(0, from);
  const after = lines.slice(end + 1);
  const tries = [[...before, ...after], [...before, ...after.slice(after[0]?.trim() === '' ? 1 : 0)], [...before.slice(0, before.length - (before[before.length - 1]?.trim() === '' ? 1 : 0)), ...after]];
  if (!tries.some((t) => sha(t.join('\n')) === pinned)) why.push('outside the people-mirror import and the mirror block, the file is not the pinned version');
  return why;
}

/**
 * The block with comments taken out and the inside of every '...' and "..." blanked (same length, newlines kept), read with
 * quote marks understood. A problem when the text cannot be read that way: a string left open, a template literal, or a "/"
 * outside comments and strings (the block needs no division or regular expression, and a regular expression could hide a quote).
 */
function maskBlock(src: string): { code: string; problem?: string } {
  let out = '';
  for (let i = 0; i < src.length; ) {
    const c = src[i]!;
    const two = src.slice(i, i + 2);
    if (two === '//') { const j = src.indexOf('\n', i); const stop = j < 0 ? src.length : j; out += ' '.repeat(stop - i); i = stop; continue; }
    if (two === '/*') {
      const j = src.indexOf('*/', i + 2);
      if (j < 0) return { code: out, problem: 'the block has a /* comment that is never closed' };
      out += src.slice(i, j + 2).replace(/[^\n]/g, ' '); i = j + 2; continue;
    }
    if (c === '`') return { code: out, problem: 'the block holds a template literal (the check reads only plain quotes)' };
    if (c === '/') return { code: out, problem: 'the block holds a "/" outside comments and strings (division or a regular expression)' };
    if (c === "'" || c === '"') {
      let j = i + 1;
      while (j < src.length && src[j] !== c && src[j] !== '\n') j += src[j] === '\\' ? 2 : 1;
      if (j >= src.length || src[j] !== c) return { code: out, problem: 'the block has a string that is never closed on its line' };
      out += c + ' '.repeat(j - i - 1) + c; i = j + 1; continue;
    }
    out += c; i++;
  }
  return { code: out };
}

/** The index of the brace that closes the one at `open`, or -1. */
function closing(code: string, open: number): number {
  let depth = 0;
  for (let i = open; i < code.length; i++) {
    if (code[i] === '{') depth++;
    if (code[i] === '}' && --depth === 0) return i;
  }
  return -1;
}

/** Is `code` exactly `if (...) { try { ... } catch (e) { ... } }`, nothing before the try or after the catch? */
function tryCatchOnly(code: string): boolean {
  const head = /^\s*if\s*\([^\n]*\)\s*\{\s*try\s*\{/.exec(code);
  if (!head) return false;
  const ifOpen = code.indexOf('{', code.search(/\)\s*\{\s*try\b/));
  const tryOpen = head[0].length - 1;
  const tryClose = closing(code, tryOpen);
  if (tryClose < 0) return false;
  const c = /^\s*catch\s*\(\s*\w+\s*\)\s*\{/.exec(code.slice(tryClose + 1));
  if (!c) return false;
  const catchClose = closing(code, tryClose + c[0].length);
  if (catchClose < 0) return false;
  const ifClose = closing(code, ifOpen);
  return ifClose > catchClose && code.slice(catchClose + 1, ifClose).trim() === '' && code.slice(ifClose + 1).trim() === '';
}

/** `code` with the bodies of nested arrow functions and function expressions taken out. */
function withoutFunctionBodies(code: string): string {
  let out = code;
  for (;;) {
    const m = /=>\s*\{|\bfunction\b[^{]*\{/.exec(out);
    if (!m) return out;
    const open = m.index + m[0].length - 1;
    const close = closing(out, open);
    if (close < 0) return out;
    out = out.slice(0, m.index) + '=> FN' + out.slice(close + 1);
  }
}

/** Does the tree at `commit` hold lambda/shared/people-mirror.mjs (that is, has NH-366 landed there)? */
export function hasPeopleMirror(root: string, commit: string): boolean {
  try { execFileSync('git', ['cat-file', '-e', `${commit}:lambda/shared/people-mirror.mjs`], { cwd: root, stdio: 'pipe' }); return true; } catch { return false; }
}

const COUNTS = /^functions read: (\d+), workflows read: (\d+), calls found: (\d+), allowed: (\d+), missing: (\d+), key missing: (\d+), could not judge: (\d+), warnings: (\d+), accepted: (\d+)$/;
/** What the NH-366 change adds to the permission check: four calls (two transactions, the verification read, the encrypt). */
export const NH366_MOVE = { 'calls found': 4, allowed: 2, 'could not judge': 2 } as Record<string, number>;
const NAMES = ['functions read', 'workflows read', 'calls found', 'allowed', 'missing', 'key missing', 'could not judge', 'warnings', 'accepted'];
/** The two new "could not judge" lines (file line numbers left out). */
export const NH366_NEW_CNJ = [
  'could not judge createEmployee  dynamodb:TransactWriteItems  -  name not readable (input not readable)  (lambda/createEmployee/index.mjs)',
  'could not judge reviewDocumentVerification  dynamodb:TransactWriteItems  -  name not readable (input not readable)  (lambda/reviewDocumentVerification/index.mjs)',
];

/** The detail lines of one kind ("could not judge", MISSING, ...), with the file's line number taken out, sorted. */
const detail = (out: string, re: RegExp) => out.split('\n').filter((l) => re.test(l)).map((l) => l.replace(/(\.m?[jt]s):\d+\)/, '$1)').trimEnd()).sort();

/**
 * Is `mine` (this tree's permission check output) exactly develop's `was` moved by NH-366: the counts by NH366_MOVE and
 * nothing else, the "could not judge" lines by exactly NH366_NEW_CNJ, the missing, key-missing and warning lines unchanged?
 * Returns the reasons it is not, empty when it is.
 */
export function nh366MoveProblems(was: string, mine: string): string[] {
  const line = (s: string) => s.split('\n').find((x) => x.startsWith('functions read:')) ?? '';
  const a = COUNTS.exec(line(was));
  const b = COUNTS.exec(line(mine));
  if (!a || !b) return [`a "functions read:" line could not be read (develop: "${line(was)}", here: "${line(mine)}")`];
  const why: string[] = [];
  NAMES.forEach((n, i) => {
    const moved = Number(b[i + 1]) - Number(a[i + 1]);
    if (moved !== (NH366_MOVE[n] ?? 0)) why.push(`${n}: moved by ${moved}, NH-366 moves it by ${NH366_MOVE[n] ?? 0}`);
  });
  const cnjWas = detail(was, /^could not judge /);
  const cnjMine = detail(mine, /^could not judge /);
  const added = [...cnjMine];
  for (const l of cnjWas) { const i = added.indexOf(l); if (i < 0) why.push(`a "could not judge" line went away: ${l}`); else added.splice(i, 1); }
  if (JSON.stringify(added.sort()) !== JSON.stringify([...NH366_NEW_CNJ].sort())) why.push(`new "could not judge" lines are not exactly NH-366's two: ${JSON.stringify(added)}`);
  for (const re of [/^MISSING\b/, /^KEY MISSING\b/i, /^warning\b/]) {
    if (JSON.stringify(detail(was, re)) !== JSON.stringify(detail(mine, re))) why.push(`the ${re.source} lines differ from develop's`);
  }
  return why;
}
