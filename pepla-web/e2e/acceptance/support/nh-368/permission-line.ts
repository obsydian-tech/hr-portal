import { execFileSync } from 'node:child_process';

/**
 * Child lock nh-384.2 (NH-368, 11 Dec 2026): nh-384 AC-10 asks that the permission check's "functions read:" line equals develop's.
 * NH-368 gives the sign-in code (lambda/cognitoPostAuth/index.mjs) three new calls on the core-people table: GetItem, Query (by_signin)
 * and UpdateItem (D-368.11). On the pull request that brings them in (develop has no lambda/shared/people-link.mjs, this tree has it)
 * the line may move by exactly those three calls and nothing else: calls found +3, each new call either allowed or "could not judge"
 * (the table name comes from a setting, so the checker may not read it), no other count moves, every new "could not judge" line is
 * cognitoPostAuth's GetItem, Query or UpdateItem (each at most once), and the missing, key-missing and warning lines stay develop's.
 */
export function hasPeopleLink(root: string, commit: string): boolean {
  try { execFileSync('git', ['cat-file', '-e', `${commit}:lambda/shared/people-link.mjs`], { cwd: root, stdio: 'pipe' }); return true; } catch { return false; }
}

const COUNTS = /^functions read: (\d+), workflows read: (\d+), calls found: (\d+), allowed: (\d+), missing: (\d+), key missing: (\d+), could not judge: (\d+), warnings: (\d+), accepted: (\d+)$/;
const NAMES = ['functions read', 'workflows read', 'calls found', 'allowed', 'missing', 'key missing', 'could not judge', 'warnings', 'accepted'];
const NEW_CNJ = /^could not judge cognitoPostAuth {2}dynamodb:(GetItem|Query|UpdateItem) {2}.*\(lambda\/cognitoPostAuth\/index\.mjs\)$/;
const detail = (out: string, re: RegExp) => out.split('\n').filter((l) => re.test(l)).map((l) => l.replace(/(\.m?[jt]s):\d+\)/, '$1)').trimEnd()).sort();

/** The reasons `mine` is not develop's `was` moved only by NH-368's three calls; empty when it is. */
export function nh368MoveProblems(was: string, mine: string): string[] {
  const line = (s: string) => s.split('\n').find((x) => x.startsWith('functions read:')) ?? '';
  const a = COUNTS.exec(line(was));
  const b = COUNTS.exec(line(mine));
  if (!a || !b) return [`a "functions read:" line could not be read (develop: "${line(was)}", here: "${line(mine)}")`];
  const moved: Record<string, number> = {};
  NAMES.forEach((n, i) => { moved[n] = Number(b[i + 1]) - Number(a[i + 1]); });
  const why: string[] = [];
  if (moved['calls found'] !== 3) why.push(`calls found: moved by ${moved['calls found']}, NH-368 moves it by 3`);
  if (moved['allowed']! < 0 || moved['could not judge']! < 0 || moved['allowed']! + moved['could not judge']! !== 3) {
    why.push(`allowed (${moved['allowed']}) and could not judge (${moved['could not judge']}) must together move by 3, neither down`);
  }
  for (const n of NAMES.filter((x) => !['calls found', 'allowed', 'could not judge'].includes(x))) {
    if (moved[n] !== 0) why.push(`${n}: moved by ${moved[n]}, NH-368 does not move it`);
  }
  const added = detail(mine, /^could not judge /);
  for (const l of detail(was, /^could not judge /)) { const i = added.indexOf(l); if (i < 0) why.push(`a "could not judge" line went away: ${l}`); else added.splice(i, 1); }
  if (added.length !== moved['could not judge']) why.push(`${added.length} new "could not judge" lines for a move of ${moved['could not judge']}`);
  const bad = added.filter((l) => !NEW_CNJ.test(l));
  if (bad.length) why.push(`new "could not judge" lines that are not cognitoPostAuth's GetItem, Query or UpdateItem: ${JSON.stringify(bad)}`);
  const actions = added.map((l) => NEW_CNJ.exec(l)?.[1]).filter(Boolean);
  if (new Set(actions).size !== actions.length) why.push(`a new call is not judged more than once: ${JSON.stringify(actions)}`);
  for (const re of [/^MISSING\b/, /^KEY MISSING\b/i, /^warning\b/]) {
    if (JSON.stringify(detail(was, re)) !== JSON.stringify(detail(mine, re))) why.push(`the ${re.source} lines differ from develop's`);
  }
  return why;
}
