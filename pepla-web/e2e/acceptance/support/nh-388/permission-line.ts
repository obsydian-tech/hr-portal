import { execFileSync } from 'node:child_process';

/**
 * Child lock nh-384.4 (NH-388, MT-02, 12 Dec 2026): nh-384 AC-10 asks that the permission check's "functions read:" line equals
 * develop's. NH-388 adds reads of the company card (TENANT#<id> / PROFILE, one GetItem on the company list):
 *   step A: GET /v1/company on getCompanyModules (develop has no `route_key = "GET /v1/company"` in infra/apigateway.tf, this tree has);
 *   step B: lambda/shared/company.mjs read by five Lambdas (develop has no lambda/shared/company.mjs, this tree has it).
 * On the pull request that brings either in, the line may move only by those reads, each allowed by the role's own lines: calls found
 * and allowed move up together by 1 to 6, nothing else moves, and the could-not-judge, MISSING, KEY MISSING and warning lines stay
 * develop's. Once both are on develop the plain equality applies again.
 */
const git = (root: string, ...a: string[]) => execFileSync('git', a, { cwd: root, encoding: 'utf8', stdio: 'pipe' });
function hasCompanyRoute(root: string, commit: string): boolean {
  try { return /route_key\s*=\s*"GET \/v1\/company"/.test(git(root, 'show', `${commit}:infra/apigateway.tf`)); } catch { return false; }
}
function hasCompanyReader(root: string, commit: string): boolean {
  try { git(root, 'cat-file', '-e', `${commit}:lambda/shared/company.mjs`); return true; } catch { return false; }
}
/** True on the pull request that brings NH-388 step A or step B in. */
export function nh388Landing(root: string, base: string): boolean {
  return (!hasCompanyRoute(root, base) && hasCompanyRoute(root, 'HEAD')) || (!hasCompanyReader(root, base) && hasCompanyReader(root, 'HEAD'));
}

const COUNTS = /^functions read: (\d+), workflows read: (\d+), calls found: (\d+), allowed: (\d+), missing: (\d+), key missing: (\d+), could not judge: (\d+), warnings: (\d+), accepted: (\d+)$/;
const NAMES = ['functions read', 'workflows read', 'calls found', 'allowed', 'missing', 'key missing', 'could not judge', 'warnings', 'accepted'];
const detail = (out: string, re: RegExp) => out.split('\n').filter((l) => re.test(l)).map((l) => l.replace(/(\.m?[jt]s):\d+\)/, '$1)').trimEnd()).sort();

/** The reasons `mine` is not develop's `was` moved only by NH-388's company card reads; empty when it is. */
export function nh388MoveProblems(was: string, mine: string): string[] {
  const line = (s: string) => s.split('\n').find((x) => x.startsWith('functions read:')) ?? '';
  const a = COUNTS.exec(line(was));
  const b = COUNTS.exec(line(mine));
  if (!a || !b) return [`a "functions read:" line could not be read (develop: "${line(was)}", here: "${line(mine)}")`];
  const moved: Record<string, number> = {};
  NAMES.forEach((n, i) => { moved[n] = Number(b[i + 1]) - Number(a[i + 1]); });
  const why: string[] = [];
  if (moved['calls found']! < 1 || moved['calls found']! > 6) why.push(`calls found: moved by ${moved['calls found']}, NH-388 moves it by 1 to 6 (card reads)`);
  if (moved['allowed'] !== moved['calls found']) why.push(`allowed moved by ${moved['allowed']} and calls found by ${moved['calls found']}: every new card read must be allowed`);
  for (const n of NAMES.filter((x) => !['calls found', 'allowed'].includes(x))) if (moved[n] !== 0) why.push(`${n}: moved by ${moved[n]}, NH-388 does not move it`);
  for (const re of [/^could not judge /, /^MISSING\b/, /^KEY MISSING\b/i, /^warning\b/]) {
    if (JSON.stringify(detail(was, re)) !== JSON.stringify(detail(mine, re))) why.push(`the ${re.source} lines differ from develop's`);
  }
  return why;
}
