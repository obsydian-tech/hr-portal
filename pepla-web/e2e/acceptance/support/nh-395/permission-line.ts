import { execFileSync } from 'node:child_process';

/**
 * Child lock nh-395.1 (NH-395 step A, 16 Dec 2026): nh-384 AC-10 asks that the permission check's "functions read:" line equals develop's.
 * NH-395 adds no function. It adds company-card reads (GetItem on the company list) to the two sign-in triggers, lambda/shared/company-active.mjs
 * (used by lookupInvite, redeemInvite, submitVoteByToken and askBatsiChats) and modules.mjs reads in sendNotificationEmail and
 * notifyHiringManagerOnHire. On the practice build against develop 303a9e9 the line moved: calls found +8, allowed +8, nothing else.
 * Every new call is allowed (the five roles that lacked GetItem on the company list gain it: allow/nh-395.json). On the pull request that
 * brings NH-395 in (develop has no lambda/shared/paused.mjs, this tree has it) the line may move only like this: functions read 0, calls found
 * and allowed by the same number, 4 to 16 (how many reads the code makes is the builder's; nh-395.spec.ts judges each), and nothing else,
 * with no new detail line. Once paused.mjs is on develop the plain equality applies again.
 */
const exists = (root: string, commit: string, path: string): boolean => {
  try { execFileSync('git', ['cat-file', '-e', `${commit}:${path}`], { cwd: root, stdio: 'pipe' }); return true; } catch { return false; }
};
/** True on the pull request that brings NH-395 step A in. */
export function nh395Landing(root: string, base: string): boolean {
  return !exists(root, base, 'lambda/shared/paused.mjs') && exists(root, 'HEAD', 'lambda/shared/paused.mjs');
}

const COUNTS = /^functions read: (\d+), workflows read: (\d+), calls found: (\d+), allowed: (\d+), missing: (\d+), key missing: (\d+), could not judge: (\d+), warnings: (\d+), accepted: (\d+)$/;
const NAMES = ['functions read', 'workflows read', 'calls found', 'allowed', 'missing', 'key missing', 'could not judge', 'warnings', 'accepted'];
const detail = (out: string, re: RegExp) => out.split('\n').filter((l) => re.test(l)).map((l) => l.replace(/(\.m?[jt]s):\d+\)/, '$1)').trimEnd()).sort();

/** The reasons `mine` is not develop's `was` moved only by NH-395's card reads; empty when it is. */
export function nh395MoveProblems(was: string, mine: string): string[] {
  const line = (s: string) => s.split('\n').find((x) => x.startsWith('functions read:')) ?? '';
  const a = COUNTS.exec(line(was));
  const b = COUNTS.exec(line(mine));
  if (!a || !b) return [`a "functions read:" line could not be read (develop: "${line(was)}", here: "${line(mine)}")`];
  const moved: Record<string, number> = {};
  NAMES.forEach((n, i) => { moved[n] = Number(b[i + 1]) - Number(a[i + 1]); });
  const why: string[] = [];
  if (moved['calls found']! < 4 || moved['calls found']! > 16) why.push(`calls found: moved by ${moved['calls found']}, NH-395 moves it by 4 to 16 (its card reads)`);
  if (moved['allowed'] !== moved['calls found']) why.push(`allowed moved by ${moved['allowed']}, calls found by ${moved['calls found']}: every new call must be allowed`);
  for (const n of ['functions read', 'workflows read', 'missing', 'key missing', 'could not judge', 'warnings', 'accepted']) if (moved[n] !== 0) why.push(`${n}: moved by ${moved[n]}, NH-395 does not move it`);
  for (const re of [/^could not judge /, /^MISSING\b/, /^KEY MISSING\b/i, /^warning\b/]) {
    if (JSON.stringify(detail(was, re)) !== JSON.stringify(detail(mine, re))) why.push(`the ${re.source} lines differ from develop's`);
  }
  return why;
}
