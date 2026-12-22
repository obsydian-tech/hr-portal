import { execFileSync } from 'node:child_process';

/**
 * Child lock nh-396.1 (NH-396, MT-10 step A, 21 Dec 2026): nh-384 AC-10 asks that the permission check's "functions read:" line equals
 * develop's. Step A adds three Lambdas (signUpStart, signUpConfirm, selfSignUpCompany). On the practice build against b4b4d46 the line moved:
 * functions read +3, calls found +16, allowed +7, could not judge +9, nothing else. The nine "could not judge" findings are the ones
 * allow/nh-396.json declares: each function's one UpdateItem helper ("input not readable"), signUpConfirm's and signUpStart's GetItem and
 * signUpStart's PutItem ("name not readable"), and selfSignUpCompany's company writes (TransactWriteItems, Query, PutItem, "name not readable").
 * On the pull request that brings step A in (develop has no lambda/signUpStart/index.mjs, this tree has it) the line may move only like
 * this: functions read +3, could not judge exactly those nine findings (file and line are the builder's), every other new call allowed
 * (calls found = allowed + 9), and nothing else. Once the Lambdas are on develop the plain equality applies again.
 */
const exists = (root: string, commit: string, path: string): boolean => {
  try { execFileSync('git', ['cat-file', '-e', `${commit}:${path}`], { cwd: root, stdio: 'pipe' }); return true; } catch { return false; }
};
/** True on the pull request that brings NH-396 step A in. */
export function nh396Landing(root: string, base: string): boolean {
  return !exists(root, base, 'lambda/signUpStart/index.mjs') && exists(root, 'HEAD', 'lambda/signUpStart/index.mjs');
}

const COUNTS = /^functions read: (\d+), workflows read: (\d+), calls found: (\d+), allowed: (\d+), missing: (\d+), key missing: (\d+), could not judge: (\d+), warnings: (\d+), accepted: (\d+)$/;
const NAMES = ['functions read', 'workflows read', 'calls found', 'allowed', 'missing', 'key missing', 'could not judge', 'warnings', 'accepted'];
const CNJ = (fn: string, action: string, why: string): RegExp => new RegExp(`^could not judge ${fn} {2}dynamodb:${action} {2}- {2}${why} {2}\\(lambda/[\\w./-]+\\.mjs\\)$`);
const NEW_CNJ = [
  CNJ('selfSignUpCompany', 'UpdateItem', 'input not readable'),
  CNJ('selfSignUpCompany', 'TransactWriteItems', 'name not readable \\(transaction items\\)'),
  CNJ('selfSignUpCompany', 'Query', 'name not readable'),
  CNJ('selfSignUpCompany', 'PutItem', 'name not readable'),
  CNJ('signUpConfirm', 'UpdateItem', 'input not readable'),
  CNJ('signUpConfirm', 'GetItem', 'name not readable'),
  CNJ('signUpStart', 'UpdateItem', 'input not readable'),
  CNJ('signUpStart', 'GetItem', 'name not readable'),
  CNJ('signUpStart', 'PutItem', 'name not readable'),
];
const detail = (out: string, re: RegExp) => out.split('\n').filter((l) => re.test(l)).map((l) => l.replace(/(\.m?[jt]s):\d+\)/, '$1)').trimEnd()).sort();

/** The reasons `mine` is not develop's `was` moved only by step A's three Lambdas; empty when it is. */
export function nh396MoveProblems(was: string, mine: string): string[] {
  const line = (s: string) => s.split('\n').find((x) => x.startsWith('functions read:')) ?? '';
  const a = COUNTS.exec(line(was));
  const b = COUNTS.exec(line(mine));
  if (!a || !b) return [`a "functions read:" line could not be read (develop: "${line(was)}", here: "${line(mine)}")`];
  const moved: Record<string, number> = {};
  NAMES.forEach((n, i) => { moved[n] = Number(b[i + 1]) - Number(a[i + 1]); });
  const why: string[] = [];
  if (moved['functions read'] !== 3) why.push(`functions read: moved by ${moved['functions read']}, NH-396 step A adds exactly three Lambdas`);
  if (moved['could not judge'] !== 9) why.push(`could not judge: moved by ${moved['could not judge']}, NH-396 step A moves it by exactly 9 (the nine declared findings)`);
  if (moved['allowed'] !== moved['calls found']! - 9) why.push(`allowed moved by ${moved['allowed']}, calls found by ${moved['calls found']}: every new call but the nine unjudged ones must be allowed`);
  for (const n of ['workflows read', 'missing', 'key missing', 'warnings', 'accepted']) if (moved[n] !== 0) why.push(`${n}: moved by ${moved[n]}, NH-396 step A does not move it`);
  const added = detail(mine, /^could not judge /);
  for (const l of detail(was, /^could not judge /)) { const i = added.indexOf(l); if (i < 0) why.push(`a "could not judge" line went away: ${l}`); else added.splice(i, 1); }
  if (!(added.length === 9 && NEW_CNJ.every((re) => added.filter((l) => re.test(l)).length === 1))) why.push(`the new "could not judge" lines are not exactly the nine declared ones: ${JSON.stringify(added)}`);
  for (const re of [/^MISSING\b/, /^KEY MISSING\b/i, /^warning\b/]) {
    if (JSON.stringify(detail(was, re)) !== JSON.stringify(detail(mine, re))) why.push(`the ${re.source} lines differ from develop's`);
  }
  return why;
}
