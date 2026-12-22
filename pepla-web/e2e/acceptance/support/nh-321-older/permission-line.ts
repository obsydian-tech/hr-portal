import { execFileSync } from 'node:child_process';

/**
 * Child lock nh-321.1 (NH-321 step A, 20 Dec 2026): nh-384 AC-10 asks that the permission check's "functions read:" line equals develop's.
 * NH-321 adds one Lambda, candidateCv, and one call to recruitmentPrivacy (the UpdateItem that sets removing_at on the candidate row,
 * D-321.16 (0); its other new S3 calls share the offer delete's one list and one delete call site). On the pull request that brings
 * candidateCv in (develop has no lambda/candidateCv/index.mjs, this tree has it) the line may move only by candidateCv and its calls plus that
 * one UpdateItem (allow/nh-321.json declares the "could not judge" findings), and nothing else may move. The call counts are a range: how
 * many calls the code makes is the builder's, nh-321.spec.ts judges each one. On the practice build against the NH-396 step B lock d155f910
 * the line moved: functions read +1, calls found +12, allowed +2, could not judge +10. Once candidateCv is on develop the plain equality
 * applies again.
 */
const exists = (root: string, commit: string, path: string): boolean => {
  try { execFileSync('git', ['cat-file', '-e', `${commit}:${path}`], { cwd: root, stdio: 'pipe' }); return true; } catch { return false; }
};
/** True on the pull request that brings NH-321's candidateCv Lambda in. */
export function nh321Landing(root: string, base: string): boolean {
  return !exists(root, base, 'lambda/candidateCv/index.mjs') && exists(root, 'HEAD', 'lambda/candidateCv/index.mjs');
}

const COUNTS = /^functions read: (\d+), workflows read: (\d+), calls found: (\d+), allowed: (\d+), missing: (\d+), key missing: (\d+), could not judge: (\d+), warnings: (\d+), accepted: (\d+)$/;
const NAMES = ['functions read', 'workflows read', 'calls found', 'allowed', 'missing', 'key missing', 'could not judge', 'warnings', 'accepted'];
/** A new finding of candidateCv (its own file or lambda/shared), or recruitmentPrivacy's one removing_at UpdateItem. */
const NEW_CNJ = [
  /^could not judge candidateCv {2}\S+ {2}.*\(lambda\/(candidateCv\/index|shared\/[\w.-]+)\.mjs\)$/,
  /^could not judge recruitmentPrivacy {2}dynamodb:UpdateItem {2}.*\(lambda\/recruitmentPrivacy\/index\.mjs\)$/,
];
const detail = (out: string, re: RegExp) => out.split('\n').filter((l) => re.test(l)).map((l) => l.replace(/(\.m?[jt]s):\d+\)/, '$1)').trimEnd()).sort();

/** The reasons `mine` is not develop's `was` moved only by NH-321 step A; empty when it is. */
export function nh321MoveProblems(was: string, mine: string): string[] {
  const line = (s: string) => s.split('\n').find((x) => x.startsWith('functions read:')) ?? '';
  const a = COUNTS.exec(line(was));
  const b = COUNTS.exec(line(mine));
  if (!a || !b) return [`a "functions read:" line could not be read (develop: "${line(was)}", here: "${line(mine)}")`];
  const moved: Record<string, number> = {};
  NAMES.forEach((n, i) => { moved[n] = Number(b[i + 1]) - Number(a[i + 1]); });
  const why: string[] = [];
  if (moved['functions read'] !== 1) why.push(`functions read: moved by ${moved['functions read']}, NH-321 moves it by 1 (candidateCv)`);
  if (moved['calls found']! < 6 || moved['calls found']! > 30) why.push(`calls found: moved by ${moved['calls found']}, NH-321 moves it by 6 to 30 (candidateCv's calls and one UpdateItem)`);
  if (moved['could not judge']! < 0 || moved['could not judge']! > 16) why.push(`could not judge: moved by ${moved['could not judge']}, NH-321 moves it by 0 to 16`);
  // A call can be "could not judge" for two reasons (two lines): count the unjudged calls, not their lines.
  const cnjCalls = new Set(mine.split('\n').filter((l) => NEW_CNJ.some((re) => re.test(l.replace(/(\.m?[jt]s):\d+\)/, '$1)').trimEnd()))).map((l) => l.replace(/^(could not judge \S+ {2}\S+ {2}\S+) {2}.*(\([^()]*\))\s*$/, '$1 $2'))).size;
  const wasCnj = new Set(was.split('\n').filter((l) => NEW_CNJ.some((re) => re.test(l.replace(/(\.m?[jt]s):\d+\)/, '$1)').trimEnd()))).map((l) => l.replace(/^(could not judge \S+ {2}\S+ {2}\S+) {2}.*(\([^()]*\))\s*$/, '$1 $2'))).size;
  if (moved['allowed']! + cnjCalls - wasCnj !== moved['calls found']) why.push(`allowed moved by ${moved['allowed']} and the new unjudged calls are ${cnjCalls - wasCnj}, calls found moved by ${moved['calls found']}: every new call is allowed or is one of NH-321's unjudged calls`);
  for (const n of ['workflows read', 'missing', 'key missing', 'warnings', 'accepted']) if (moved[n] !== 0) why.push(`${n}: moved by ${moved[n]}, NH-321 does not move it`);
  const added = detail(mine, /^could not judge /);
  for (const l of detail(was, /^could not judge /)) { const i = added.indexOf(l); if (i < 0) why.push(`a "could not judge" line went away: ${l}`); else added.splice(i, 1); }
  if (added.length !== moved['could not judge']) why.push(`${added.length} new "could not judge" lines but the count moved by ${moved['could not judge']}`);
  const bad = added.filter((l) => !NEW_CNJ.some((re) => re.test(l)));
  if (bad.length) why.push(`new "could not judge" lines that are not candidateCv's or recruitmentPrivacy's removing_at UpdateItem: ${JSON.stringify(bad)}`);
  if (added.filter((l) => NEW_CNJ[1]!.test(l)).length > 1) why.push('more than one new recruitmentPrivacy UpdateItem line');
  for (const re of [/^MISSING\b/, /^KEY MISSING\b/i, /^warning\b/]) {
    if (JSON.stringify(detail(was, re)) !== JSON.stringify(detail(mine, re))) why.push(`the ${re.source} lines differ from develop's`);
  }
  return why;
}
