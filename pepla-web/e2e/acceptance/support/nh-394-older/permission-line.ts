import { execFileSync } from 'node:child_process';

/**
 * Child lock nh-394.1 (NH-394, MT-08 step A, 20 Dec 2026): nh-384 AC-10 asks that the permission check's "functions read:" line equals
 * develop's. NH-394 adds two Lambdas, companyReplyAddress and confirmReplyAddress. On the pull request that brings companyReplyAddress in
 * (develop has no lambda/companyReplyAddress/index.mjs, this tree has it) the line may move only by those two functions and their calls
 * (allow/nh-394.json declares their "could not judge" findings), and nothing else may move. The call counts are a range: how many calls the
 * code makes is the builder's, nh-394.spec.ts judges each one. Once companyReplyAddress is on develop the plain equality applies again.
 */
const exists = (root: string, commit: string, path: string): boolean => {
  try { execFileSync('git', ['cat-file', '-e', `${commit}:${path}`], { cwd: root, stdio: 'pipe' }); return true; } catch { return false; }
};
/** True on the pull request that brings NH-394's companyReplyAddress Lambda in. */
export function nh394Landing(root: string, base: string): boolean {
  return !exists(root, base, 'lambda/companyReplyAddress/index.mjs') && exists(root, 'HEAD', 'lambda/companyReplyAddress/index.mjs');
}

const COUNTS = /^functions read: (\d+), workflows read: (\d+), calls found: (\d+), allowed: (\d+), missing: (\d+), key missing: (\d+), could not judge: (\d+), warnings: (\d+), accepted: (\d+)$/;
const NAMES = ['functions read', 'workflows read', 'calls found', 'allowed', 'missing', 'key missing', 'could not judge', 'warnings', 'accepted'];
/** A new finding of one of the two new Lambdas, in its own file or in lambda/shared. */
const NEW_CNJ = /^could not judge (companyReplyAddress|confirmReplyAddress) {2}\S+ {2}.*\(lambda\/((companyReplyAddress|confirmReplyAddress)\/index|shared\/[\w.-]+)\.mjs\)$/;
const detail = (out: string, re: RegExp) => out.split('\n').filter((l) => re.test(l)).map((l) => l.replace(/(\.m?[jt]s):\d+\)/, '$1)').trimEnd()).sort();

/** The reasons `mine` is not develop's `was` moved only by NH-394's two Lambdas; empty when it is. */
export function nh394MoveProblems(was: string, mine: string): string[] {
  const line = (s: string) => s.split('\n').find((x) => x.startsWith('functions read:')) ?? '';
  const a = COUNTS.exec(line(was));
  const b = COUNTS.exec(line(mine));
  if (!a || !b) return [`a "functions read:" line could not be read (develop: "${line(was)}", here: "${line(mine)}")`];
  const moved: Record<string, number> = {};
  NAMES.forEach((n, i) => { moved[n] = Number(b[i + 1]) - Number(a[i + 1]); });
  const why: string[] = [];
  if (moved['functions read'] !== 2) why.push(`functions read: moved by ${moved['functions read']}, NH-394 moves it by 2`);
  if (moved['calls found']! < 2 || moved['calls found']! > 30) why.push(`calls found: moved by ${moved['calls found']}, NH-394 moves it by 2 to 30 (the two Lambdas' calls)`);
  if (moved['could not judge']! < 0 || moved['could not judge']! > 14) why.push(`could not judge: moved by ${moved['could not judge']}, NH-394 moves it by 0 to 14 (the two Lambdas')`);
  // A call can be "could not judge" for two reasons (two lines): count the new Lambdas' unjudged calls, not their lines.
  const cnjCalls = new Set(mine.split('\n').filter((l) => /^could not judge (companyReplyAddress|confirmReplyAddress) {2}/.test(l)).map((l) => l.replace(/^(could not judge \S+ {2}\S+ {2}\S+) {2}.*(\([^()]*\))\s*$/, '$1 $2'))).size;
  // One transaction with two items of the same action on the same line is one line but two calls (confirm's card and link updates), so the
  // unjudged calls may exceed the unjudged lines by at most 6; every other new call must be allowed.
  const extra = moved['calls found']! - moved['allowed']! - cnjCalls;
  if (moved['allowed']! < 0 || extra < 0 || extra > 6) why.push(`allowed moved by ${moved['allowed']}, the two Lambdas' unjudged call lines are ${cnjCalls}, calls found moved by ${moved['calls found']}: every new call is allowed or is one of the two Lambdas' unjudged calls (a transaction's items with the same action and line counted apart, at most 6)`);
  for (const n of ['workflows read', 'missing', 'key missing', 'warnings', 'accepted']) if (moved[n] !== 0) why.push(`${n}: moved by ${moved[n]}, NH-394 does not move it`);
  const added = detail(mine, /^could not judge /);
  for (const l of detail(was, /^could not judge /)) { const i = added.indexOf(l); if (i < 0) why.push(`a "could not judge" line went away: ${l}`); else added.splice(i, 1); }
  if (added.length !== moved['could not judge']) why.push(`${added.length} new "could not judge" lines but the count moved by ${moved['could not judge']}`);
  const bad = added.filter((l) => !NEW_CNJ.test(l));
  if (bad.length) why.push(`new "could not judge" lines that are not companyReplyAddress's or confirmReplyAddress's: ${JSON.stringify(bad)}`);
  for (const re of [/^MISSING\b/, /^KEY MISSING\b/i, /^warning\b/]) {
    if (JSON.stringify(detail(was, re)) !== JSON.stringify(detail(mine, re))) why.push(`the ${re.source} lines differ from develop's`);
  }
  return why;
}
