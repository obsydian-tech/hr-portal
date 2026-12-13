import { execFileSync } from 'node:child_process';

/**
 * Child lock nh-384.6 (NH-371, 13 Dec 2026): nh-384 AC-10 asks that the permission check's "functions read:" line equals develop's.
 * NH-371 step A adds two Lambdas, personUpdate (PATCH /v1/people/{id}) and personChangeJob (POST /v1/people/{id}/job-changes).
 * Measured on the throwaway build against develop 050c26e3: functions read +2, calls found +7, allowed +4, could not judge +3.
 * The three "could not judge" lines are personChangeJob's GetItem and TransactWriteItems and personUpdate's TransactWriteItems (the
 * table or command name is not readable to the checker). On the pull request that brings the two Lambdas in (develop has neither
 * folder, this tree has both) the line may move by exactly two functions, and every call they add must be allowed or "could not judge"
 * (calls found = allowed + could not judge moved), no "missing" or "key missing" line may change, and every new "could not judge" line
 * must name one of the two files. Once both are on develop the plain equality applies again. The test does not pin the exact count of
 * calls, so a builder who writes one more or one fewer read in the two files is not refused for it.
 */
const exists = (root: string, commit: string, path: string): boolean => {
  try { execFileSync('git', ['cat-file', '-e', `${commit}:${path}`], { cwd: root, stdio: 'pipe' }); return true; } catch { return false; }
};
export function hasPersonEdits(root: string, commit: string): boolean {
  return exists(root, commit, 'lambda/personUpdate/index.mjs') && exists(root, commit, 'lambda/personChangeJob/index.mjs');
}
/** True on the pull request that brings NH-371's two edit Lambdas in. */
export function nh371Landing(root: string, base: string): boolean {
  return !hasPersonEdits(root, base) && hasPersonEdits(root, 'HEAD');
}

const COUNTS = /^functions read: (\d+), workflows read: (\d+), calls found: (\d+), allowed: (\d+), missing: (\d+), key missing: (\d+), could not judge: (\d+), warnings: (\d+), accepted: (\d+)$/;
const NAMES = ['functions read', 'workflows read', 'calls found', 'allowed', 'missing', 'key missing', 'could not judge', 'warnings', 'accepted'];
const detail = (out: string, re: RegExp) => out.split('\n').filter((l) => re.test(l)).map((l) => l.replace(/(\.m?[jt]s):\d+\)/, '$1)').trimEnd()).sort();

/** The reasons `mine` is not develop's `was` moved only by NH-371's two Lambdas; empty when it is. */
export function nh371MoveProblems(was: string, mine: string): string[] {
  const line = (s: string) => s.split('\n').find((x) => x.startsWith('functions read:')) ?? '';
  const a = COUNTS.exec(line(was));
  const b = COUNTS.exec(line(mine));
  if (!a || !b) return [`a "functions read:" line could not be read (develop: "${line(was)}", here: "${line(mine)}")`];
  const moved = (n: string) => Number(b[NAMES.indexOf(n) + 1]) - Number(a[NAMES.indexOf(n) + 1]);
  const why: string[] = [];
  if (moved('functions read') !== 2) why.push(`functions read: moved by ${moved('functions read')}, NH-371 adds 2 Lambdas`);
  for (const n of ['workflows read', 'missing', 'key missing', 'warnings', 'accepted']) if (moved(n) !== 0) why.push(`${n}: moved by ${moved(n)}, NH-371 moves it by 0`);
  if (moved('calls found') !== moved('allowed') + moved('could not judge')) why.push(`calls found moved by ${moved('calls found')}, but allowed moved by ${moved('allowed')} and could not judge by ${moved('could not judge')}`);
  if (moved('allowed') < 0 || moved('could not judge') < 0) why.push('a call that was allowed or could not be judged went away');
  const added = detail(mine, /^could not judge /);
  for (const l of detail(was, /^could not judge /)) { const i = added.indexOf(l); if (i < 0) why.push(`a "could not judge" line went away: ${l}`); else added.splice(i, 1); }
  const stray = added.filter((l) => !/\(lambda\/(personUpdate|personChangeJob)\/index\.mjs\)$/.test(l));
  if (stray.length) why.push(`new "could not judge" lines outside personUpdate and personChangeJob: ${JSON.stringify(stray)}`);
  for (const re of [/^MISSING\b/, /^KEY MISSING\b/i, /^warning\b/]) {
    if (JSON.stringify(detail(was, re)) !== JSON.stringify(detail(mine, re))) why.push(`the ${re.source} lines differ from develop's`);
  }
  return why;
}
