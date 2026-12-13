import { execFileSync } from 'node:child_process';

/**
 * Child lock of nh-390 (NH-390, MT-04 step A, 13 Dec 2026): nh-384 AC-10 asks that the permission check's "functions read:" line equals
 * develop's. NH-390 adds one Lambda, createCompany (invite-only, lambda/createCompany/index.mjs with its shared code in
 * lambda/shared/create-company.mjs), and one Query by redeemInvite on the company list. On the practice build against develop 050c26e the
 * line moved: functions read +1, calls found +24, allowed +21, could not judge +3. The new "could not judge" lines are createCompany's
 * transaction, Query and PutItem (names not readable); allow/nh-390.json declares them. On the pull request that brings createCompany in
 * (develop has no lambda/createCompany/index.mjs, this tree has it) the line may move only like this, and nothing else may move.
 * The call counts are a range, not a number: how many calls the shared code makes is the builder's, nh-390.spec.ts judges each one.
 * Once createCompany is on develop the plain equality applies again.
 */
const exists = (root: string, commit: string, path: string): boolean => {
  try { execFileSync('git', ['cat-file', '-e', `${commit}:${path}`], { cwd: root, stdio: 'pipe' }); return true; } catch { return false; }
};
/** True on the pull request that brings NH-390's createCompany Lambda in. */
export function nh390Landing(root: string, base: string): boolean {
  return !exists(root, base, 'lambda/createCompany/index.mjs') && exists(root, 'HEAD', 'lambda/createCompany/index.mjs');
}

const COUNTS = /^functions read: (\d+), workflows read: (\d+), calls found: (\d+), allowed: (\d+), missing: (\d+), key missing: (\d+), could not judge: (\d+), warnings: (\d+), accepted: (\d+)$/;
const NAMES = ['functions read', 'workflows read', 'calls found', 'allowed', 'missing', 'key missing', 'could not judge', 'warnings', 'accepted'];
const NEW_CNJ = /^could not judge createCompany {2}\S+ {2}.*\(lambda\/(createCompany\/index|shared\/[\w.-]+)\.mjs\)$/;
const detail = (out: string, re: RegExp) => out.split('\n').filter((l) => re.test(l)).map((l) => l.replace(/(\.m?[jt]s):\d+\)/, '$1)').trimEnd()).sort();

/** The reasons `mine` is not develop's `was` moved only by NH-390's createCompany; empty when it is. */
export function nh390MoveProblems(was: string, mine: string): string[] {
  const line = (s: string) => s.split('\n').find((x) => x.startsWith('functions read:')) ?? '';
  const a = COUNTS.exec(line(was));
  const b = COUNTS.exec(line(mine));
  if (!a || !b) return [`a "functions read:" line could not be read (develop: "${line(was)}", here: "${line(mine)}")`];
  const moved: Record<string, number> = {};
  NAMES.forEach((n, i) => { moved[n] = Number(b[i + 1]) - Number(a[i + 1]); });
  const why: string[] = [];
  if (moved['functions read'] !== 1) why.push(`functions read: moved by ${moved['functions read']}, NH-390 moves it by 1`);
  if (moved['calls found']! < 8 || moved['calls found']! > 60) why.push(`calls found: moved by ${moved['calls found']}, NH-390 moves it by 8 to 60 (createCompany's calls and redeemInvite's one Query)`);
  if (moved['could not judge']! < 0 || moved['could not judge']! > 8) why.push(`could not judge: moved by ${moved['could not judge']}, NH-390 moves it by 0 to 8 (createCompany's)`);
  if (moved['allowed']! + moved['could not judge']! !== moved['calls found']) why.push(`allowed moved by ${moved['allowed']} and could not judge by ${moved['could not judge']}, calls found by ${moved['calls found']}: every new call is allowed or is one of createCompany's unreadable names`);
  for (const n of ['workflows read', 'missing', 'key missing', 'warnings', 'accepted']) if (moved[n] !== 0) why.push(`${n}: moved by ${moved[n]}, NH-390 does not move it`);
  const added = detail(mine, /^could not judge /);
  for (const l of detail(was, /^could not judge /)) { const i = added.indexOf(l); if (i < 0) why.push(`a "could not judge" line went away: ${l}`); else added.splice(i, 1); }
  if (added.length !== moved['could not judge']) why.push(`${added.length} new "could not judge" lines but the count moved by ${moved['could not judge']}`);
  const bad = added.filter((l) => !NEW_CNJ.test(l));
  if (bad.length) why.push(`new "could not judge" lines that are not createCompany's: ${JSON.stringify(bad)}`);
  for (const re of [/^MISSING\b/, /^KEY MISSING\b/i, /^warning\b/]) {
    if (JSON.stringify(detail(was, re)) !== JSON.stringify(detail(mine, re))) why.push(`the ${re.source} lines differ from develop's`);
  }
  return why;
}
