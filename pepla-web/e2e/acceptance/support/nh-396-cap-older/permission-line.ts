import { execFileSync } from 'node:child_process';

/**
 * Child lock nh-396-cap.1 (NH-396, MT-10 step B, 20 Dec 2026): nh-384 AC-10 asks that the permission check's "functions read:" line equals
 * develop's. Step B adds no function. It adds lambda/shared/invite-limit.mjs, called by createEmployee and resendInvite: one GetItem of the
 * company card (allowed: both roles already read the company list) and one UpdateItem of the day's count, which the check cannot judge
 * ("a condition on the statement is not understood": the TENANT#* key condition; allow/nh-396-cap.json declares both findings). On the
 * practice build against develop 6563df8 the line moved: calls found +4, allowed +2, could not judge +2, nothing else. On the pull request
 * that brings step B in (develop has no lambda/shared/invite-limit.mjs, this tree has it) the line may move only like this: functions read 0,
 * calls found by 2 to 8 (how many calls the code makes is the builder's; nh-396-cap.spec.ts judges them), could not judge by exactly 2, those
 * two being the UpdateItem lines of createEmployee and resendInvite on the company list, every other new call allowed, and nothing else.
 * Once invite-limit.mjs is on develop the plain equality applies again.
 */
const exists = (root: string, commit: string, path: string): boolean => {
  try { execFileSync('git', ['cat-file', '-e', `${commit}:${path}`], { cwd: root, stdio: 'pipe' }); return true; } catch { return false; }
};
/** True on the pull request that brings NH-396 step B in. */
export function nh396CapLanding(root: string, base: string): boolean {
  return !exists(root, base, 'lambda/shared/invite-limit.mjs') && exists(root, 'HEAD', 'lambda/shared/invite-limit.mjs');
}

const COUNTS = /^functions read: (\d+), workflows read: (\d+), calls found: (\d+), allowed: (\d+), missing: (\d+), key missing: (\d+), could not judge: (\d+), warnings: (\d+), accepted: (\d+)$/;
const NAMES = ['functions read', 'workflows read', 'calls found', 'allowed', 'missing', 'key missing', 'could not judge', 'warnings', 'accepted'];
/** The two new findings: the count's UpdateItem on the company list, in createEmployee and in resendInvite (from the shared helper or the function's own file). */
const NEW_CNJ = [
  /^could not judge createEmployee {2}dynamodb:UpdateItem {2}table\/naleko-people-dev-tenants {2}a condition on the statement is not understood {2}\(lambda\/(shared\/invite-limit|createEmployee\/index)\.mjs\)$/,
  /^could not judge resendInvite {2}dynamodb:UpdateItem {2}table\/naleko-people-dev-tenants {2}a condition on the statement is not understood {2}\(lambda\/(shared\/invite-limit|resendInvite\/index)\.mjs\)$/,
];
const detail = (out: string, re: RegExp) => out.split('\n').filter((l) => re.test(l)).map((l) => l.replace(/(\.m?[jt]s):\d+\)/, '$1)').trimEnd()).sort();

/** The reasons `mine` is not develop's `was` moved only by step B's invitation count; empty when it is. */
export function nh396CapMoveProblems(was: string, mine: string): string[] {
  const line = (s: string) => s.split('\n').find((x) => x.startsWith('functions read:')) ?? '';
  const a = COUNTS.exec(line(was));
  const b = COUNTS.exec(line(mine));
  if (!a || !b) return [`a "functions read:" line could not be read (develop: "${line(was)}", here: "${line(mine)}")`];
  const moved: Record<string, number> = {};
  NAMES.forEach((n, i) => { moved[n] = Number(b[i + 1]) - Number(a[i + 1]); });
  const why: string[] = [];
  if (moved['calls found']! < 2 || moved['calls found']! > 8) why.push(`calls found: moved by ${moved['calls found']}, NH-396 step B moves it by 2 to 8 (the card read and the count in two functions)`);
  if (moved['could not judge'] !== 2) why.push(`could not judge: moved by ${moved['could not judge']}, NH-396 step B moves it by exactly 2 (the count's UpdateItem in createEmployee and resendInvite)`);
  if (moved['allowed'] !== moved['calls found']! - 2) why.push(`allowed moved by ${moved['allowed']}, calls found by ${moved['calls found']}: every new call but the two unjudged counts must be allowed`);
  for (const n of ['functions read', 'workflows read', 'missing', 'key missing', 'warnings', 'accepted']) if (moved[n] !== 0) why.push(`${n}: moved by ${moved[n]}, NH-396 step B does not move it`);
  const added = detail(mine, /^could not judge /);
  for (const l of detail(was, /^could not judge /)) { const i = added.indexOf(l); if (i < 0) why.push(`a "could not judge" line went away: ${l}`); else added.splice(i, 1); }
  if (!(added.length === 2 && NEW_CNJ.every((re) => added.filter((l) => re.test(l)).length === 1))) why.push(`the new "could not judge" lines are not exactly createEmployee's and resendInvite's count UpdateItem: ${JSON.stringify(added)}`);
  for (const re of [/^MISSING\b/, /^KEY MISSING\b/i, /^warning\b/]) {
    if (JSON.stringify(detail(was, re)) !== JSON.stringify(detail(mine, re))) why.push(`the ${re.source} lines differ from develop's`);
  }
  return why;
}
