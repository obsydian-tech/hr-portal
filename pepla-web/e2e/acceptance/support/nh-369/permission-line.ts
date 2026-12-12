import { execFileSync } from 'node:child_process';

/**
 * Child lock nh-384.3 (NH-369, 12 Dec 2026): nh-384 AC-10 asks that the permission check's "functions read:" line equals develop's.
 * NH-369 adds one Lambda, peopleList (lambda/peopleList/index.mjs), with one call: a DynamoDB Query on the core-people table's
 * by_company index (D-369.4, D-369.12). On the pull request that brings it in (develop has no lambda/peopleList/index.mjs, this tree
 * has it) the line may move by exactly that and nothing else: functions read +1, calls found +1, the new call either allowed or
 * "could not judge" (the key statement is not fully readable), no other count moves, the one new "could not judge" line (if any) is
 * peopleList's Query on by_company, no older "could not judge" line goes away, and the missing, key-missing and warning lines stay
 * develop's. Once peopleList is on develop the plain equality applies again.
 */
export function hasPeopleList(root: string, commit: string): boolean {
  try { execFileSync('git', ['cat-file', '-e', `${commit}:lambda/peopleList/index.mjs`], { cwd: root, stdio: 'pipe' }); return true; } catch { return false; }
}

const COUNTS = /^functions read: (\d+), workflows read: (\d+), calls found: (\d+), allowed: (\d+), missing: (\d+), key missing: (\d+), could not judge: (\d+), warnings: (\d+), accepted: (\d+)$/;
const NAMES = ['functions read', 'workflows read', 'calls found', 'allowed', 'missing', 'key missing', 'could not judge', 'warnings', 'accepted'];
const NEW_CNJ = /^could not judge peopleList {2}dynamodb:Query {2}table\/[A-Za-z0-9_.${}-]*core-people\/index\/by_company {2}.*\(lambda\/peopleList\/index\.mjs\)$/;
const detail = (out: string, re: RegExp) => out.split('\n').filter((l) => re.test(l)).map((l) => l.replace(/(\.m?[jt]s):\d+\)/, '$1)').trimEnd()).sort();

/** The reasons `mine` is not develop's `was` moved only by NH-369's peopleList; empty when it is. */
export function nh369MoveProblems(was: string, mine: string): string[] {
  const line = (s: string) => s.split('\n').find((x) => x.startsWith('functions read:')) ?? '';
  const a = COUNTS.exec(line(was));
  const b = COUNTS.exec(line(mine));
  if (!a || !b) return [`a "functions read:" line could not be read (develop: "${line(was)}", here: "${line(mine)}")`];
  const moved: Record<string, number> = {};
  NAMES.forEach((n, i) => { moved[n] = Number(b[i + 1]) - Number(a[i + 1]); });
  const why: string[] = [];
  if (moved['functions read'] !== 1) why.push(`functions read: moved by ${moved['functions read']}, NH-369 moves it by 1 (peopleList)`);
  if (moved['calls found'] !== 1) why.push(`calls found: moved by ${moved['calls found']}, NH-369 moves it by 1`);
  if (moved['allowed']! < 0 || moved['could not judge']! < 0 || moved['allowed']! + moved['could not judge']! !== 1) {
    why.push(`allowed (${moved['allowed']}) and could not judge (${moved['could not judge']}) must together move by 1, neither down`);
  }
  for (const n of NAMES.filter((x) => !['functions read', 'calls found', 'allowed', 'could not judge'].includes(x))) {
    if (moved[n] !== 0) why.push(`${n}: moved by ${moved[n]}, NH-369 does not move it`);
  }
  const added = detail(mine, /^could not judge /);
  for (const l of detail(was, /^could not judge /)) { const i = added.indexOf(l); if (i < 0) why.push(`a "could not judge" line went away: ${l}`); else added.splice(i, 1); }
  if (added.length !== moved['could not judge']) why.push(`${added.length} new "could not judge" lines for a move of ${moved['could not judge']}`);
  const bad = added.filter((l) => !NEW_CNJ.test(l));
  if (bad.length) why.push(`new "could not judge" lines that are not peopleList's Query on by_company: ${JSON.stringify(bad)}`);
  for (const re of [/^MISSING\b/, /^KEY MISSING\b/i, /^warning\b/]) {
    if (JSON.stringify(detail(was, re)) !== JSON.stringify(detail(mine, re))) why.push(`the ${re.source} lines differ from develop's`);
  }
  return why;
}
