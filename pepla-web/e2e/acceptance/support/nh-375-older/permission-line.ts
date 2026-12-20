import { execFileSync } from 'node:child_process';

/**
 * Child lock nh-375.1 (NH-375, ER-11 step A, 19 Dec 2026): nh-384 AC-10 asks that the permission check's "functions read:" line equals
 * develop's. NH-375 adds two Lambdas, peopleUpload and peopleUploadSave. On the pull request that brings peopleUpload in (develop has no
 * lambda/peopleUpload/index.mjs, this tree has it) the line may move only by those two functions and their calls (allow/nh-375.json
 * declares the ten "could not judge" findings), and nothing else may move. The call counts are a range: how many calls the code makes is the
 * builder's, nh-375.spec.ts judges each one. Once peopleUpload is on develop the plain equality applies again.
 */
const exists = (root: string, commit: string, path: string): boolean => {
  try { execFileSync('git', ['cat-file', '-e', `${commit}:${path}`], { cwd: root, stdio: 'pipe' }); return true; } catch { return false; }
};
/** True on the pull request that brings NH-375's peopleUpload Lambda in. */
export function nh375Landing(root: string, base: string): boolean {
  return !exists(root, base, 'lambda/peopleUpload/index.mjs') && exists(root, 'HEAD', 'lambda/peopleUpload/index.mjs');
}

const COUNTS = /^functions read: (\d+), workflows read: (\d+), calls found: (\d+), allowed: (\d+), missing: (\d+), key missing: (\d+), could not judge: (\d+), warnings: (\d+), accepted: (\d+)$/;
const NAMES = ['functions read', 'workflows read', 'calls found', 'allowed', 'missing', 'key missing', 'could not judge', 'warnings', 'accepted'];
/** A new finding of one of the two new Lambdas, in its own file or in lambda/shared. */
const NEW_CNJ = /^could not judge (peopleUpload|peopleUploadSave) {2}\S+ {2}.*\(lambda\/((peopleUpload|peopleUploadSave)\/index|shared\/[\w.-]+)\.mjs\)$/;
const detail = (out: string, re: RegExp) => out.split('\n').filter((l) => re.test(l)).map((l) => l.replace(/(\.m?[jt]s):\d+\)/, '$1)').trimEnd()).sort();

/** The reasons `mine` is not develop's `was` moved only by NH-375's two Lambdas; empty when it is. */
export function nh375MoveProblems(was: string, mine: string): string[] {
  const line = (s: string) => s.split('\n').find((x) => x.startsWith('functions read:')) ?? '';
  const a = COUNTS.exec(line(was));
  const b = COUNTS.exec(line(mine));
  if (!a || !b) return [`a "functions read:" line could not be read (develop: "${line(was)}", here: "${line(mine)}")`];
  const moved: Record<string, number> = {};
  NAMES.forEach((n, i) => { moved[n] = Number(b[i + 1]) - Number(a[i + 1]); });
  const why: string[] = [];
  if (moved['functions read'] !== 2) why.push(`functions read: moved by ${moved['functions read']}, NH-375 moves it by 2`);
  if (moved['calls found']! < 6 || moved['calls found']! > 40) why.push(`calls found: moved by ${moved['calls found']}, NH-375 moves it by 6 to 40 (the two Lambdas' calls)`);
  if (moved['could not judge']! < 0 || moved['could not judge']! > 14) why.push(`could not judge: moved by ${moved['could not judge']}, NH-375 moves it by 0 to 14 (the two Lambdas')`);
  // A call can be "could not judge" for two reasons (two lines): count the new Lambdas' unjudged calls, not their lines.
  const cnjCalls = new Set(mine.split('\n').filter((l) => /^could not judge (peopleUpload|peopleUploadSave) {2}/.test(l)).map((l) => l.replace(/^(could not judge \S+ {2}\S+ {2}\S+) {2}.*(\([^()]*\))\s*$/, '$1 $2'))).size;
  if (moved['allowed']! + cnjCalls !== moved['calls found']) why.push(`allowed moved by ${moved['allowed']} and the two Lambdas' unjudged calls are ${cnjCalls}, calls found moved by ${moved['calls found']}: every new call is allowed or is one of the two Lambdas' unjudged calls`);
  for (const n of ['workflows read', 'missing', 'key missing', 'warnings', 'accepted']) if (moved[n] !== 0) why.push(`${n}: moved by ${moved[n]}, NH-375 does not move it`);
  const added = detail(mine, /^could not judge /);
  for (const l of detail(was, /^could not judge /)) { const i = added.indexOf(l); if (i < 0) why.push(`a "could not judge" line went away: ${l}`); else added.splice(i, 1); }
  if (added.length !== moved['could not judge']) why.push(`${added.length} new "could not judge" lines but the count moved by ${moved['could not judge']}`);
  const bad = added.filter((l) => !NEW_CNJ.test(l));
  if (bad.length) why.push(`new "could not judge" lines that are not peopleUpload's or peopleUploadSave's: ${JSON.stringify(bad)}`);
  for (const re of [/^MISSING\b/, /^KEY MISSING\b/i, /^warning\b/]) {
    if (JSON.stringify(detail(was, re)) !== JSON.stringify(detail(mine, re))) why.push(`the ${re.source} lines differ from develop's`);
  }
  return why;
}
