import { execFileSync } from 'node:child_process';

/**
 * Child lock nh-376.1 (NH-376, ER-12 step A, 19 Dec 2026): nh-384 AC-10 asks that the permission check's "functions read:" line equals
 * develop's. NH-376 adds two Lambdas, personLeaving and personLeftSignIn, and moves personChangeJob's manager check into
 * lambda/shared/people-manager.mjs (S-5). On the practice build against develop cf8f127d the line moved: functions read +2, calls found +16,
 * allowed +14, could not judge +2. The two new "could not judge" lines are personLeaving's one TransactWriteItems call site and its manager
 * check's GetItem in lambda/shared/people-manager.mjs (allow/nh-376.json declares both); personChangeJob's own manager-check GetItem line
 * moves from lambda/personChangeJob/index.mjs to lambda/shared/people-manager.mjs, the same finding in its new file. On the pull request
 * that brings personLeaving in (develop has no lambda/personLeaving/index.mjs, this tree has it) the line may move only like this, and
 * nothing else may move. The call counts are a range: how many calls the code makes is the builder's, nh-376.spec.ts judges each one. Once
 * personLeaving is on develop the plain equality applies again.
 */
const exists = (root: string, commit: string, path: string): boolean => {
  try { execFileSync('git', ['cat-file', '-e', `${commit}:${path}`], { cwd: root, stdio: 'pipe' }); return true; } catch { return false; }
};
/** True on the pull request that brings NH-376's personLeaving Lambda in. */
export function nh376Landing(root: string, base: string): boolean {
  return !exists(root, base, 'lambda/personLeaving/index.mjs') && exists(root, 'HEAD', 'lambda/personLeaving/index.mjs');
}

const COUNTS = /^functions read: (\d+), workflows read: (\d+), calls found: (\d+), allowed: (\d+), missing: (\d+), key missing: (\d+), could not judge: (\d+), warnings: (\d+), accepted: (\d+)$/;
const NAMES = ['functions read', 'workflows read', 'calls found', 'allowed', 'missing', 'key missing', 'could not judge', 'warnings', 'accepted'];
/** A new finding of one of the two new Lambdas, in its own file or in lambda/shared. */
const NEW_CNJ = /^could not judge (personLeaving|personLeftSignIn) {2}\S+ {2}.*\(lambda\/((personLeaving|personLeftSignIn)\/index|shared\/[\w.-]+)\.mjs\)$/;
/** personChangeJob's manager-check read, the one line that may move file (from its own index.mjs to lambda/shared/people-manager.mjs). */
const MOVED_FROM = 'could not judge personChangeJob  dynamodb:GetItem  -  name not readable  (lambda/personChangeJob/index.mjs)';
const MOVED_TO = 'could not judge personChangeJob  dynamodb:GetItem  -  name not readable  (lambda/shared/people-manager.mjs)';
const detail = (out: string, re: RegExp) => out.split('\n').filter((l) => re.test(l)).map((l) => l.replace(/(\.m?[jt]s):\d+\)/, '$1)').trimEnd()).sort();

/** The reasons `mine` is not develop's `was` moved only by NH-376's two Lambdas and the manager check's move; empty when it is. */
export function nh376MoveProblems(was: string, mine: string): string[] {
  const line = (s: string) => s.split('\n').find((x) => x.startsWith('functions read:')) ?? '';
  const a = COUNTS.exec(line(was));
  const b = COUNTS.exec(line(mine));
  if (!a || !b) return [`a "functions read:" line could not be read (develop: "${line(was)}", here: "${line(mine)}")`];
  const moved: Record<string, number> = {};
  NAMES.forEach((n, i) => { moved[n] = Number(b[i + 1]) - Number(a[i + 1]); });
  const why: string[] = [];
  if (moved['functions read'] !== 2) why.push(`functions read: moved by ${moved['functions read']}, NH-376 moves it by 2`);
  if (moved['calls found']! < 6 || moved['calls found']! > 40) why.push(`calls found: moved by ${moved['calls found']}, NH-376 moves it by 6 to 40 (the two Lambdas' calls)`);
  if (moved['could not judge']! < 0 || moved['could not judge']! > 8) why.push(`could not judge: moved by ${moved['could not judge']}, NH-376 moves it by 0 to 8 (the two Lambdas')`);
  if (moved['allowed']! + moved['could not judge']! !== moved['calls found']) why.push(`allowed moved by ${moved['allowed']} and could not judge by ${moved['could not judge']}, calls found by ${moved['calls found']}: every new call is allowed or is one of the two Lambdas' unjudged calls`);
  for (const n of ['workflows read', 'missing', 'key missing', 'warnings', 'accepted']) if (moved[n] !== 0) why.push(`${n}: moved by ${moved[n]}, NH-376 does not move it`);
  const added = detail(mine, /^could not judge /);
  const gone: string[] = [];
  for (const l of detail(was, /^could not judge /)) { const i = added.indexOf(l); if (i < 0) gone.push(l); else added.splice(i, 1); }
  // The manager check's move: one personChangeJob line may leave its own file for lambda/shared/people-manager.mjs, nothing else may go.
  for (const l of gone) {
    const j = added.indexOf(MOVED_TO);
    if (l === MOVED_FROM && j >= 0) added.splice(j, 1);
    else why.push(`a "could not judge" line went away: ${l}`);
  }
  if (added.length !== moved['could not judge']) why.push(`${added.length} new "could not judge" lines but the count moved by ${moved['could not judge']}`);
  const bad = added.filter((l) => !NEW_CNJ.test(l));
  if (bad.length) why.push(`new "could not judge" lines that are not personLeaving's or personLeftSignIn's: ${JSON.stringify(bad)}`);
  for (const re of [/^MISSING\b/, /^KEY MISSING\b/i, /^warning\b/]) {
    if (JSON.stringify(detail(was, re)) !== JSON.stringify(detail(mine, re))) why.push(`the ${re.source} lines differ from develop's`);
  }
  return why;
}
