import { execFileSync } from 'node:child_process';

/**
 * Child lock nh-374.1 (NH-374, ER-10 step A, 19 Dec 2026): nh-384 AC-10 asks that the permission check's "functions read:" line equals develop's.
 * NH-374 adds no Lambda, but four existing ones gain calls the check cannot name: myRequests and reviewDocumentVerification read the key
 * (GetSecretValue, "name not readable (id)") and personRequestsRead and personRequestDecide send the guard's one Query and one GetItem (allow/nh-374.json
 * declares the six lines). On the practice build against develop 3d23c1d5 the line moved: functions read +0, calls found +6, could not judge +6.
 * On the pull request that brings the bank hash module in (develop has no lambda/shared/bank-hash.mjs, this tree has it) the line may move only like
 * this, and nothing else may move. The call counts are a range: how many calls the code makes is the builder's, nh-374.spec.ts AC-A10 and the
 * declaration judge each one. Once the module is on develop the plain equality applies again.
 */
const exists = (root: string, commit: string, path: string): boolean => {
  try { execFileSync('git', ['cat-file', '-e', `${commit}:${path}`], { cwd: root, stdio: 'pipe' }); return true; } catch { return false; }
};
/** True on the pull request that brings NH-374's bank hash module in. */
export function nh374Landing(root: string, base: string): boolean {
  return !exists(root, base, 'lambda/shared/bank-hash.mjs') && exists(root, 'HEAD', 'lambda/shared/bank-hash.mjs');
}

const COUNTS = /^functions read: (\d+), workflows read: (\d+), calls found: (\d+), allowed: (\d+), missing: (\d+), key missing: (\d+), could not judge: (\d+), warnings: (\d+), accepted: (\d+)$/;
const NAMES = ['functions read', 'workflows read', 'calls found', 'allowed', 'missing', 'key missing', 'could not judge', 'warnings', 'accepted'];
/** A new finding of one of the four Lambdas, in its own file or in lambda/shared. */
const NEW_CNJ = /^could not judge (myRequests|personRequestsRead|personRequestDecide|reviewDocumentVerification) {2}\S+ {2}.*\(lambda\/((myRequests|personRequestsRead|personRequestDecide|reviewDocumentVerification)\/index|shared\/[\w.-]+)\.mjs\)$/;
const detail = (out: string, re: RegExp) => out.split('\n').filter((l) => re.test(l)).map((l) => l.replace(/(\.m?[jt]s):\d+\)/, '$1)').trimEnd()).sort();

/** The reasons `mine` is not develop's `was` moved only by NH-374's four Lambdas; empty when it is. */
export function nh374MoveProblems(was: string, mine: string): string[] {
  const line = (s: string) => s.split('\n').find((x) => x.startsWith('functions read:')) ?? '';
  const a = COUNTS.exec(line(was));
  const b = COUNTS.exec(line(mine));
  if (!a || !b) return [`a "functions read:" line could not be read (develop: "${line(was)}", here: "${line(mine)}")`];
  const moved: Record<string, number> = {};
  NAMES.forEach((n, i) => { moved[n] = Number(b[i + 1]) - Number(a[i + 1]); });
  const why: string[] = [];
  if (moved['functions read'] !== 0) why.push(`functions read: moved by ${moved['functions read']}, NH-374 adds no Lambda`);
  if (moved['calls found']! < 0 || moved['calls found']! > 16) why.push(`calls found: moved by ${moved['calls found']}, NH-374 moves it by 0 to 16 (the four Lambdas' calls)`);
  if (moved['could not judge']! < 0 || moved['could not judge']! > 16) why.push(`could not judge: moved by ${moved['could not judge']}, NH-374 moves it by 0 to 16 (the four Lambdas')`);
  if (moved['allowed']! + moved['could not judge']! !== moved['calls found']) why.push(`allowed moved by ${moved['allowed']} and could not judge by ${moved['could not judge']}, calls found by ${moved['calls found']}: every new call is allowed or could not be judged`);
  for (const n of ['workflows read', 'missing', 'key missing', 'warnings', 'accepted']) if (moved[n] !== 0) why.push(`${n}: moved by ${moved[n]}, NH-374 does not move it`);
  const added = detail(mine, /^could not judge /);
  for (const l of detail(was, /^could not judge /)) { const i = added.indexOf(l); if (i < 0) why.push(`a "could not judge" line went away: ${l}`); else added.splice(i, 1); }
  if (added.length !== moved['could not judge']) why.push(`${added.length} new "could not judge" lines but the count moved by ${moved['could not judge']}`);
  const bad = added.filter((l) => !NEW_CNJ.test(l));
  if (bad.length) why.push(`new "could not judge" lines that are not the four Lambdas': ${JSON.stringify(bad)}`);
  for (const re of [/^MISSING\b/, /^KEY MISSING\b/i, /^warning\b/]) {
    if (JSON.stringify(detail(was, re)) !== JSON.stringify(detail(mine, re))) why.push(`the ${re.source} lines differ from develop's`);
  }
  return why;
}
