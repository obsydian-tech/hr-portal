import { execFileSync } from 'node:child_process';

/**
 * Child lock nh-393.1 (NH-393, MT-07 step A, 15 Dec 2026): nh-384 AC-10 asks that the permission check's "functions read:" line equals
 * develop's. NH-393 adds one Lambda, companyLogo (lambda/companyLogo/index.mjs with its shared code in lambda/shared/logo-picture.mjs,
 * which makes no AWS call). On the practice build against nh-392's lock base the line moved: functions read +1, calls found +8, allowed +0,
 * could not judge +8. The new "could not judge" lines are companyLogo's GetItem, PutItem and UpdateItem on the tenants table (the
 * LeadingKeys condition is not understood) and its S3 calls on the two new buckets (the object key is not readable); allow/nh-393.json
 * declares them. On the pull request that brings companyLogo in (develop has no lambda/companyLogo/index.mjs, this tree has it) the line
 * may move only like this, and nothing else may move. The call counts are a range, not a number: how many calls the code makes is the
 * builder's, nh-393.spec.ts judges each one. Once companyLogo is on develop the plain equality applies again.
 */
const exists = (root: string, commit: string, path: string): boolean => {
  try { execFileSync('git', ['cat-file', '-e', `${commit}:${path}`], { cwd: root, stdio: 'pipe' }); return true; } catch { return false; }
};
/** True on the pull request that brings NH-393's companyLogo Lambda in. */
export function nh393Landing(root: string, base: string): boolean {
  return !exists(root, base, 'lambda/companyLogo/index.mjs') && exists(root, 'HEAD', 'lambda/companyLogo/index.mjs');
}

const COUNTS = /^functions read: (\d+), workflows read: (\d+), calls found: (\d+), allowed: (\d+), missing: (\d+), key missing: (\d+), could not judge: (\d+), warnings: (\d+), accepted: (\d+)$/;
const NAMES = ['functions read', 'workflows read', 'calls found', 'allowed', 'missing', 'key missing', 'could not judge', 'warnings', 'accepted'];
const NEW_CNJ = /^could not judge companyLogo {2}\S+ {2}.*\(lambda\/(companyLogo\/index|shared\/[\w.-]+)\.mjs\)$/;
const detail = (out: string, re: RegExp) => out.split('\n').filter((l) => re.test(l)).map((l) => l.replace(/(\.m?[jt]s):\d+\)/, '$1)').trimEnd()).sort();

/** The reasons `mine` is not develop's `was` moved only by NH-393's companyLogo; empty when it is. */
export function nh393MoveProblems(was: string, mine: string): string[] {
  const line = (s: string) => s.split('\n').find((x) => x.startsWith('functions read:')) ?? '';
  const a = COUNTS.exec(line(was));
  const b = COUNTS.exec(line(mine));
  if (!a || !b) return [`a "functions read:" line could not be read (develop: "${line(was)}", here: "${line(mine)}")`];
  const moved: Record<string, number> = {};
  NAMES.forEach((n, i) => { moved[n] = Number(b[i + 1]) - Number(a[i + 1]); });
  const why: string[] = [];
  if (moved['functions read'] !== 1) why.push(`functions read: moved by ${moved['functions read']}, NH-393 moves it by 1`);
  if (moved['calls found']! < 3 || moved['calls found']! > 30) why.push(`calls found: moved by ${moved['calls found']}, NH-393 moves it by 3 to 30 (companyLogo's calls)`);
  if (moved['could not judge']! < 0 || moved['could not judge']! > 15) why.push(`could not judge: moved by ${moved['could not judge']}, NH-393 moves it by 0 to 15 (companyLogo's)`);
  if (moved['allowed']! + moved['could not judge']! !== moved['calls found']) why.push(`allowed moved by ${moved['allowed']} and could not judge by ${moved['could not judge']}, calls found by ${moved['calls found']}: every new call is allowed or is one of companyLogo's unjudged calls`);
  for (const n of ['workflows read', 'missing', 'key missing', 'warnings', 'accepted']) if (moved[n] !== 0) why.push(`${n}: moved by ${moved[n]}, NH-393 does not move it`);
  const added = detail(mine, /^could not judge /);
  for (const l of detail(was, /^could not judge /)) { const i = added.indexOf(l); if (i < 0) why.push(`a "could not judge" line went away: ${l}`); else added.splice(i, 1); }
  if (added.length !== moved['could not judge']) why.push(`${added.length} new "could not judge" lines but the count moved by ${moved['could not judge']}`);
  const bad = added.filter((l) => !NEW_CNJ.test(l));
  if (bad.length) why.push(`new "could not judge" lines that are not companyLogo's: ${JSON.stringify(bad)}`);
  for (const re of [/^MISSING\b/, /^KEY MISSING\b/i, /^warning\b/]) {
    if (JSON.stringify(detail(was, re)) !== JSON.stringify(detail(mine, re))) why.push(`the ${re.source} lines differ from develop's`);
  }
  return why;
}
