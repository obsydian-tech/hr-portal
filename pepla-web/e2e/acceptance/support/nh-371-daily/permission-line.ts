import { execFileSync } from 'node:child_process';

/**
 * Child lock nh-384.9 (NH-371 step B, 14 Dec 2026): nh-384 AC-10 asks that the permission check's "functions read:" line equals develop's.
 * NH-371 step B adds one Lambda, peopleDaily (the nightly job), and two calls in peopleChangeStream (the manager-name refresh: one Query
 * on by_manager, one UpdateItem). Measured on the practice build against develop 61dc978e: functions read +1, calls found +9, allowed +6,
 * could not judge +3 (peopleDaily's one transaction call, whose items the checker cannot read, and the two stream calls, because the
 * checker cannot fully read the role statement on the people key). On the pull request that brings peopleDaily in (develop has no
 * lambda/peopleDaily/index.mjs, this tree has it) the line may move by exactly one function, every call added must be allowed or "could
 * not judge" (calls found = allowed + could not judge moved), no "missing", "key missing" or warning line may change, and every new
 * "could not judge" line must name lambda/peopleDaily/index.mjs or lambda/peopleChangeStream/index.mjs. Once peopleDaily is on develop
 * the plain equality applies again. The exact number of calls is not pinned.
 */
const exists = (root: string, commit: string, path: string): boolean => {
  try { execFileSync('git', ['cat-file', '-e', `${commit}:${path}`], { cwd: root, stdio: 'pipe' }); return true; } catch { return false; }
};
/** True on the pull request that brings NH-371 step B's peopleDaily in. */
export function nh371DailyLanding(root: string, base: string): boolean {
  return !exists(root, base, 'lambda/peopleDaily/index.mjs') && exists(root, 'HEAD', 'lambda/peopleDaily/index.mjs');
}

const COUNTS = /^functions read: (\d+), workflows read: (\d+), calls found: (\d+), allowed: (\d+), missing: (\d+), key missing: (\d+), could not judge: (\d+), warnings: (\d+), accepted: (\d+)$/;
const NAMES = ['functions read', 'workflows read', 'calls found', 'allowed', 'missing', 'key missing', 'could not judge', 'warnings', 'accepted'];
const detail = (out: string, re: RegExp) => out.split('\n').filter((l) => re.test(l)).map((l) => l.replace(/(\.m?[jt]s):\d+\)/, '$1)').trimEnd()).sort();

/** The reasons `mine` is not develop's `was` moved only by NH-371 step B; empty when it is. */
export function nh371DailyMoveProblems(was: string, mine: string): string[] {
  const line = (s: string) => s.split('\n').find((x) => x.startsWith('functions read:')) ?? '';
  const a = COUNTS.exec(line(was));
  const b = COUNTS.exec(line(mine));
  if (!a || !b) return [`a "functions read:" line could not be read (develop: "${line(was)}", here: "${line(mine)}")`];
  const moved = (n: string) => Number(b[NAMES.indexOf(n) + 1]) - Number(a[NAMES.indexOf(n) + 1]);
  const why: string[] = [];
  if (moved('functions read') !== 1) why.push(`functions read: moved by ${moved('functions read')}, NH-371 step B adds 1 Lambda`);
  for (const n of ['workflows read', 'missing', 'key missing', 'warnings', 'accepted']) if (moved(n) !== 0) why.push(`${n}: moved by ${moved(n)}, NH-371 step B moves it by 0`);
  if (moved('calls found') !== moved('allowed') + moved('could not judge')) why.push(`calls found moved by ${moved('calls found')}, but allowed moved by ${moved('allowed')} and could not judge by ${moved('could not judge')}`);
  if (moved('allowed') < 0 || moved('could not judge') < 0) why.push('a call that was allowed or could not be judged went away');
  const added = detail(mine, /^could not judge /);
  for (const l of detail(was, /^could not judge /)) { const i = added.indexOf(l); if (i < 0) why.push(`a "could not judge" line went away: ${l}`); else added.splice(i, 1); }
  const stray = added.filter((l) => !/\(lambda\/(peopleDaily|peopleChangeStream)\/index\.mjs\)$/.test(l));
  if (stray.length) why.push(`new "could not judge" lines outside peopleDaily and peopleChangeStream: ${JSON.stringify(stray)}`);
  for (const re of [/^MISSING\b/, /^KEY MISSING\b/i, /^warning\b/]) {
    if (JSON.stringify(detail(was, re)) !== JSON.stringify(detail(mine, re))) why.push(`the ${re.source} lines differ from develop's`);
  }
  return why;
}
