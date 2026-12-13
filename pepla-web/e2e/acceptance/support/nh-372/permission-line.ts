import { execFileSync } from 'node:child_process';

/**
 * Child lock nh-384.8 (NH-372, 13 Dec 2026): nh-384 AC-10 asks that the permission check's "functions read:" line equals develop's.
 * NH-372 adds three Lambdas, getMyDetails (GET /v1/me/details), updateMyDetails (PATCH /v1/me/details) and revealMyField
 * (POST /v1/me/details/reveal). On the pull request that brings the three in (develop has none of their index.mjs files, this tree
 * has all three) the line follows NH-371's rule (support/nh-371/permission-line.ts): it may move by exactly three functions, every
 * call they add must be allowed or "could not judge" (calls found = allowed + could not judge moved), no "missing", "key missing",
 * warning or accepted line may change, and every new "could not judge" line must name one of NH-372's files (the three handlers or
 * lambda/shared/my-details.mjs). The test pins neither the number of calls nor which file holds them, so a builder who writes one
 * more or one fewer call, or finds the person inside a handler, is not refused for it. The exact permission lines are held by
 * allow/nh-372.json (LOCK-PINS). Once all three are on develop the plain equality applies again.
 */
const exists = (root: string, commit: string, path: string): boolean => {
  try { execFileSync('git', ['cat-file', '-e', `${commit}:${path}`], { cwd: root, stdio: 'pipe' }); return true; } catch { return false; }
};
const MINE = ['lambda/getMyDetails/index.mjs', 'lambda/updateMyDetails/index.mjs', 'lambda/revealMyField/index.mjs'];
export function hasMyDetails(root: string, commit: string): boolean {
  return MINE.every((p) => exists(root, commit, p));
}
/** True on the pull request that brings NH-372's three Lambdas in. */
export function nh372Landing(root: string, base: string): boolean {
  return !MINE.some((p) => exists(root, base, p)) && hasMyDetails(root, 'HEAD');
}

const COUNTS = /^functions read: (\d+), workflows read: (\d+), calls found: (\d+), allowed: (\d+), missing: (\d+), key missing: (\d+), could not judge: (\d+), warnings: (\d+), accepted: (\d+)$/;
const NAMES = ['functions read', 'workflows read', 'calls found', 'allowed', 'missing', 'key missing', 'could not judge', 'warnings', 'accepted'];
const detail = (out: string, re: RegExp) => out.split('\n').filter((l) => re.test(l)).map((l) => l.replace(/(\.m?[jt]s):\d+\)/, '$1)').trimEnd()).sort();

/** The reasons `mine` is not develop's `was` moved only by NH-372's three Lambdas; empty when it is. */
export function nh372MoveProblems(was: string, mine: string): string[] {
  const line = (s: string) => s.split('\n').find((x) => x.startsWith('functions read:')) ?? '';
  const a = COUNTS.exec(line(was));
  const b = COUNTS.exec(line(mine));
  if (!a || !b) return [`a "functions read:" line could not be read (develop: "${line(was)}", here: "${line(mine)}")`];
  const moved = (n: string) => Number(b[NAMES.indexOf(n) + 1]) - Number(a[NAMES.indexOf(n) + 1]);
  const why: string[] = [];
  if (moved('functions read') !== 3) why.push(`functions read: moved by ${moved('functions read')}, NH-372 adds 3 Lambdas`);
  for (const n of ['workflows read', 'missing', 'key missing', 'warnings', 'accepted']) if (moved(n) !== 0) why.push(`${n}: moved by ${moved(n)}, NH-372 moves it by 0`);
  if (moved('calls found') !== moved('allowed') + moved('could not judge')) why.push(`calls found moved by ${moved('calls found')}, but allowed moved by ${moved('allowed')} and could not judge by ${moved('could not judge')}`);
  if (moved('allowed') < 0 || moved('could not judge') < 0) why.push('a call that was allowed or could not be judged went away');
  const added = detail(mine, /^could not judge /);
  for (const l of detail(was, /^could not judge /)) { const i = added.indexOf(l); if (i < 0) why.push(`a "could not judge" line went away: ${l}`); else added.splice(i, 1); }
  const stray = added.filter((l) => !/\(lambda\/(shared\/my-details|getMyDetails\/index|updateMyDetails\/index|revealMyField\/index)\.mjs\)$/.test(l));
  if (stray.length) why.push(`new "could not judge" lines outside NH-372's files: ${JSON.stringify(stray)}`);
  for (const re of [/^MISSING\b/, /^KEY MISSING\b/i, /^warning\b/]) {
    if (JSON.stringify(detail(was, re)) !== JSON.stringify(detail(mine, re))) why.push(`the ${re.source} lines differ from develop's`);
  }
  return why;
}
