import { execFileSync } from 'node:child_process';

/**
 * Child lock of nh-406 (NH-406, 14 Dec 2026): nh-384 AC-10 asks that the permission check's "functions read:" line equals develop's.
 * NH-406 makes adminCreateUser load lambda/shared/membership.mjs (to write the new sign-in's Member row) and call AdminDeleteUser on a
 * failed write. On the practice build against develop 61dc978 the line moved: calls found +3, allowed +1, could not judge +2. The two new
 * "could not judge" lines are adminCreateUser's Query and PutItem inside membership.mjs (the table name is read from a setting);
 * allow/nh-406.json declares them. On the pull request that brings this in (develop's adminCreateUser does not load membership.mjs, this
 * tree's does) the line may move only like this, and nothing else may move. Once it is on develop the plain equality applies again.
 */
const show = (root: string, commit: string, path: string): string => {
  try { return execFileSync('git', ['show', `${commit}:${path}`], { cwd: root, encoding: 'utf8', stdio: 'pipe', maxBuffer: 16 * 1024 * 1024 }); } catch { return ''; }
};
const FILE = 'lambda/adminCreateUser/index.js';
/** True on the pull request that makes adminCreateUser load membership.mjs. */
export function nh406Landing(root: string, base: string): boolean {
  return !/membership\.mjs/.test(show(root, base, FILE)) && /membership\.mjs/.test(show(root, 'HEAD', FILE));
}

const COUNTS = /^functions read: (\d+), workflows read: (\d+), calls found: (\d+), allowed: (\d+), missing: (\d+), key missing: (\d+), could not judge: (\d+), warnings: (\d+), accepted: (\d+)$/;
const NAMES = ['functions read', 'workflows read', 'calls found', 'allowed', 'missing', 'key missing', 'could not judge', 'warnings', 'accepted'];
const NEW_CNJ = /^could not judge adminCreateUser {2}dynamodb:(Query|PutItem) {2}- {2}name not readable {2}\(lambda\/shared\/membership\.mjs\)$/;
const detail = (out: string, re: RegExp) => out.split('\n').filter((l) => re.test(l)).map((l) => l.replace(/(\.m?[jt]s):\d+\)/, '$1)').trimEnd()).sort();

/** The reasons `mine` is not develop's `was` moved only by NH-406's adminCreateUser change; empty when it is. */
export function nh406MoveProblems(was: string, mine: string): string[] {
  const line = (s: string) => s.split('\n').find((x) => x.startsWith('functions read:')) ?? '';
  const a = COUNTS.exec(line(was));
  const b = COUNTS.exec(line(mine));
  if (!a || !b) return [`a "functions read:" line could not be read (develop: "${line(was)}", here: "${line(mine)}")`];
  const moved: Record<string, number> = {};
  NAMES.forEach((n, i) => { moved[n] = Number(b[i + 1]) - Number(a[i + 1]); });
  const why: string[] = [];
  if (moved['calls found']! < 1 || moved['calls found']! > 6) why.push(`calls found: moved by ${moved['calls found']}, NH-406 moves it by 1 to 6 (adminCreateUser's Member write, the reads membership.mjs brings, AdminDeleteUser)`);
  if (moved['could not judge']! < 0 || moved['could not judge']! > 2) why.push(`could not judge: moved by ${moved['could not judge']}, NH-406 moves it by 0 to 2 (adminCreateUser's calls in membership.mjs)`);
  if (moved['allowed']! + moved['could not judge']! !== moved['calls found']) why.push(`allowed moved by ${moved['allowed']} and could not judge by ${moved['could not judge']}, calls found by ${moved['calls found']}: every new call is allowed or is one of the two unreadable names`);
  for (const n of ['functions read', 'workflows read', 'missing', 'key missing', 'warnings', 'accepted']) if (moved[n] !== 0) why.push(`${n}: moved by ${moved[n]}, NH-406 does not move it`);
  const added = detail(mine, /^could not judge /);
  for (const l of detail(was, /^could not judge /)) { const i = added.indexOf(l); if (i < 0) why.push(`a "could not judge" line went away: ${l}`); else added.splice(i, 1); }
  if (added.length !== moved['could not judge']) why.push(`${added.length} new "could not judge" lines but the count moved by ${moved['could not judge']}`);
  const bad = added.filter((l) => !NEW_CNJ.test(l));
  if (bad.length) why.push(`new "could not judge" lines that are not adminCreateUser's in membership.mjs: ${JSON.stringify(bad)}`);
  for (const re of [/^MISSING\b/, /^KEY MISSING\b/i, /^warning\b/]) {
    if (JSON.stringify(detail(was, re)) !== JSON.stringify(detail(mine, re))) why.push(`the ${re.source} lines differ from develop's`);
  }
  return why;
}
