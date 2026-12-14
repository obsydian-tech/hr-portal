import { execFileSync } from 'node:child_process';

/**
 * Child lock nh-384.10 (NH-373 step A, 14 Dec 2026): nh-384 AC-10 asks that the permission check's "functions read:" line equals develop's.
 * NH-373 step A adds five Lambdas (myRequestProofLink, myRequests, personRequestsRead, revealRequestValue, personRequestDecide). Measured on
 * the practice build against develop 61dc978e: functions read +5, calls found +22, allowed +5, could not judge +17 (the checker cannot read
 * the role statement on the people key, the S3 object keys or the transaction items). On the pull request that brings them in (develop has
 * no lambda/personRequestDecide/index.mjs, this tree has it) the line may move by exactly five functions, every call added must be allowed
 * or "could not judge" (calls found = allowed + could not judge moved), no "missing", "key missing" or warning line may change, and every
 * new "could not judge" line must belong to one of the five functions. Once they are on develop the plain equality applies again. The exact
 * number of calls is not pinned.
 */
export const NH373_FUNCTIONS = ['myRequestProofLink', 'myRequests', 'personRequestsRead', 'revealRequestValue', 'personRequestDecide'];
const exists = (root: string, commit: string, path: string): boolean => {
  try { execFileSync('git', ['cat-file', '-e', `${commit}:${path}`], { cwd: root, stdio: 'pipe' }); return true; } catch { return false; }
};
/** True on the pull request that brings NH-373 step A's Lambdas in. */
export function nh373Landing(root: string, base: string): boolean {
  return !exists(root, base, 'lambda/personRequestDecide/index.mjs') && exists(root, 'HEAD', 'lambda/personRequestDecide/index.mjs');
}

const COUNTS = /^functions read: (\d+), workflows read: (\d+), calls found: (\d+), allowed: (\d+), missing: (\d+), key missing: (\d+), could not judge: (\d+), warnings: (\d+), accepted: (\d+)$/;
const NAMES = ['functions read', 'workflows read', 'calls found', 'allowed', 'missing', 'key missing', 'could not judge', 'warnings', 'accepted'];
const detail = (out: string, re: RegExp) => out.split('\n').filter((l) => re.test(l)).map((l) => l.replace(/(\.m?[jt]s):\d+\)/, '$1)').trimEnd()).sort();

/** The reasons `mine` is not develop's `was` moved only by NH-373 step A; empty when it is. */
export function nh373MoveProblems(was: string, mine: string): string[] {
  const line = (s: string) => s.split('\n').find((x) => x.startsWith('functions read:')) ?? '';
  const a = COUNTS.exec(line(was));
  const b = COUNTS.exec(line(mine));
  if (!a || !b) return [`a "functions read:" line could not be read (develop: "${line(was)}", here: "${line(mine)}")`];
  const moved = (n: string) => Number(b[NAMES.indexOf(n) + 1]) - Number(a[NAMES.indexOf(n) + 1]);
  const why: string[] = [];
  if (moved('functions read') !== 5) why.push(`functions read: moved by ${moved('functions read')}, NH-373 step A adds 5 Lambdas`);
  for (const n of ['workflows read', 'missing', 'key missing', 'warnings', 'accepted']) if (moved(n) !== 0) why.push(`${n}: moved by ${moved(n)}, NH-373 step A moves it by 0`);
  if (moved('calls found') !== moved('allowed') + moved('could not judge')) why.push(`calls found moved by ${moved('calls found')}, but allowed moved by ${moved('allowed')} and could not judge by ${moved('could not judge')}`);
  if (moved('allowed') < 0 || moved('could not judge') < 0) why.push('a call that was allowed or could not be judged went away');
  const added = detail(mine, /^could not judge /);
  for (const l of detail(was, /^could not judge /)) { const i = added.indexOf(l); if (i < 0) why.push(`a "could not judge" line went away: ${l}`); else added.splice(i, 1); }
  const stray = added.filter((l) => !NH373_FUNCTIONS.includes(l.replace(/^could not judge\s+/, '').split(/\s+/)[0] ?? ''));
  if (stray.length) why.push(`new "could not judge" lines outside NH-373's five functions: ${JSON.stringify(stray)}`);
  for (const re of [/^MISSING\b/, /^KEY MISSING\b/i, /^warning\b/]) {
    if (JSON.stringify(detail(was, re)) !== JSON.stringify(detail(mine, re))) why.push(`the ${re.source} lines differ from develop's`);
  }
  return why;
}
