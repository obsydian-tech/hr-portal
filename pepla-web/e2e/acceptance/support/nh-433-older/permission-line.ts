import { execFileSync } from 'node:child_process';

/**
 * Child lock nh-384.13 (NH-433, 22 Dec 2026): nh-384 AC-10 asks that the permission check's "functions read:" line equals develop's.
 * NH-433 makes adminUpdateUser load lambda/shared/last-hr.mjs, which reads every page of hr_staff (ListUsersInGroup through hr-group.mjs)
 * and each holder's Member rows (Query through membership.mjs). On the practice build against develop 32393a9 the line moved: calls found
 * +2, allowed +1, could not judge +1. The new "could not judge" line is adminUpdateUser's Query inside membership.mjs (the table name is read
 * from a setting); allow/nh-433.json declares it. On the pull request that brings this in (develop's adminUpdateUser does not load
 * last-hr.mjs, this tree's does) the line may move only like this, and nothing else may move. Once it is on develop the plain equality applies.
 */
const show = (root: string, commit: string, path: string): string => {
  try { return execFileSync('git', ['show', `${commit}:${path}`], { cwd: root, encoding: 'utf8', stdio: 'pipe', maxBuffer: 16 * 1024 * 1024 }); } catch { return ''; }
};
const FILE = 'lambda/adminUpdateUser/index.js';
/** True on the pull request that makes adminUpdateUser load last-hr.mjs. */
export function nh433Landing(root: string, base: string): boolean {
  return !/last-hr\.mjs/.test(show(root, base, FILE)) && /last-hr\.mjs/.test(show(root, 'HEAD', FILE));
}

const COUNTS = /^functions read: (\d+), workflows read: (\d+), calls found: (\d+), allowed: (\d+), missing: (\d+), key missing: (\d+), could not judge: (\d+), warnings: (\d+), accepted: (\d+)$/;
const NAMES = ['functions read', 'workflows read', 'calls found', 'allowed', 'missing', 'key missing', 'could not judge', 'warnings', 'accepted'];
const NEW_CNJ = /^could not judge adminUpdateUser {2}dynamodb:Query {2}- {2}name not readable {2}\(lambda\/shared\/membership\.mjs\)$/;
const detail = (out: string, re: RegExp) => out.split('\n').filter((l) => re.test(l)).map((l) => l.replace(/(\.m?[jt]s):\d+\)/, '$1)').trimEnd()).sort();

/** The reasons `mine` is not develop's `was` moved only by NH-433's adminUpdateUser change; empty when it is. */
export function nh433MoveProblems(was: string, mine: string): string[] {
  const line = (s: string) => s.split('\n').find((x) => x.startsWith('functions read:')) ?? '';
  const a = COUNTS.exec(line(was));
  const b = COUNTS.exec(line(mine));
  if (!a || !b) return [`a "functions read:" line could not be read (develop: "${line(was)}", here: "${line(mine)}")`];
  const moved: Record<string, number> = {};
  NAMES.forEach((n, i) => { moved[n] = Number(b[i + 1]) - Number(a[i + 1]); });
  const why: string[] = [];
  if (moved['calls found'] !== 2) why.push(`calls found: moved by ${moved['calls found']}, NH-433 moves it by 2 (the hr_staff list and the Member-row read)`);
  if (moved['allowed'] !== 1) why.push(`allowed: moved by ${moved['allowed']}, NH-433 moves it by 1 (ListUsersInGroup on the pool)`);
  if (moved['could not judge'] !== 1) why.push(`could not judge: moved by ${moved['could not judge']}, NH-433 moves it by 1 (the Query in membership.mjs)`);
  for (const n of ['functions read', 'workflows read', 'missing', 'key missing', 'warnings', 'accepted']) if (moved[n] !== 0) why.push(`${n}: moved by ${moved[n]}, NH-433 does not move it`);
  const added = detail(mine, /^could not judge /);
  for (const l of detail(was, /^could not judge /)) { const i = added.indexOf(l); if (i < 0) why.push(`a "could not judge" line went away: ${l}`); else added.splice(i, 1); }
  const bad = added.filter((l) => !NEW_CNJ.test(l));
  if (bad.length || added.length !== 1) why.push(`new "could not judge" lines must be exactly adminUpdateUser's Query in membership.mjs: ${JSON.stringify(added)}`);
  for (const re of [/^MISSING\b/, /^KEY MISSING\b/i, /^warning\b/]) {
    if (JSON.stringify(detail(was, re)) !== JSON.stringify(detail(mine, re))) why.push(`the ${re.source} lines differ from develop's`);
  }
  return why;
}
