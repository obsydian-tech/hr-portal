import { execFileSync } from 'node:child_process';

/**
 * Child lock nh-384.5 (NH-370, 13 Dec 2026): nh-384 AC-10 asks that the permission check's "functions read:" line equals develop's.
 * NH-370 adds two Lambdas, personGet (GET /v1/people/{id}) and revealPersonField (POST /v1/people/{id}/reveal). Measured on the
 * NH-370 build against develop 9fd254d: functions read +2, calls found +7, allowed +5, could not judge +2. The two "could not judge"
 * lines are personGet's Query on the core-people table (the key statement is not fully readable) and revealPersonField's
 * TransactWriteItems (the name is not readable). On the pull request that brings them in (develop has no lambda/personGet/index.mjs
 * and no lambda/revealPersonField/index.mjs, this tree has both) the line may move by exactly that and nothing else. Once both are
 * on develop the plain equality applies again.
 */
const exists = (root: string, commit: string, path: string): boolean => {
  try { execFileSync('git', ['cat-file', '-e', `${commit}:${path}`], { cwd: root, stdio: 'pipe' }); return true; } catch { return false; }
};
export function hasPersonRecord(root: string, commit: string): boolean {
  return exists(root, commit, 'lambda/personGet/index.mjs') && exists(root, commit, 'lambda/revealPersonField/index.mjs');
}
/** True on the pull request that brings NH-370's two Lambdas in. */
export function nh370Landing(root: string, base: string): boolean {
  return !hasPersonRecord(root, base) && hasPersonRecord(root, 'HEAD');
}

const COUNTS = /^functions read: (\d+), workflows read: (\d+), calls found: (\d+), allowed: (\d+), missing: (\d+), key missing: (\d+), could not judge: (\d+), warnings: (\d+), accepted: (\d+)$/;
const NAMES = ['functions read', 'workflows read', 'calls found', 'allowed', 'missing', 'key missing', 'could not judge', 'warnings', 'accepted'];
const MOVE: Record<string, number> = { 'functions read': 2, 'calls found': 7, allowed: 5, 'could not judge': 2 };
const NEW_CNJ = [
  /^could not judge personGet {2}dynamodb:Query {2}table\/[A-Za-z0-9_.${}-]*core-people {2}.*\(lambda\/personGet\/index\.mjs\)$/,
  /^could not judge revealPersonField {2}dynamodb:TransactWriteItems {2}.*\(lambda\/revealPersonField\/index\.mjs\)$/,
];
const detail = (out: string, re: RegExp) => out.split('\n').filter((l) => re.test(l)).map((l) => l.replace(/(\.m?[jt]s):\d+\)/, '$1)').trimEnd()).sort();

/** The reasons `mine` is not develop's `was` moved only by NH-370's two Lambdas; empty when it is. */
export function nh370MoveProblems(was: string, mine: string): string[] {
  const line = (s: string) => s.split('\n').find((x) => x.startsWith('functions read:')) ?? '';
  const a = COUNTS.exec(line(was));
  const b = COUNTS.exec(line(mine));
  if (!a || !b) return [`a "functions read:" line could not be read (develop: "${line(was)}", here: "${line(mine)}")`];
  const why: string[] = [];
  NAMES.forEach((n, i) => {
    const moved = Number(b[i + 1]) - Number(a[i + 1]);
    const want = MOVE[n] ?? 0;
    if (moved !== want) why.push(`${n}: moved by ${moved}, NH-370 moves it by ${want}`);
  });
  const added = detail(mine, /^could not judge /);
  for (const l of detail(was, /^could not judge /)) { const i = added.indexOf(l); if (i < 0) why.push(`a "could not judge" line went away: ${l}`); else added.splice(i, 1); }
  if (added.length !== 2) why.push(`${added.length} new "could not judge" lines, NH-370 adds 2`);
  for (const re of NEW_CNJ) {
    const hit = added.filter((l) => re.test(l));
    if (hit.length !== 1) why.push(`expected exactly one new line like ${re.source}, found ${hit.length}`);
  }
  const bad = added.filter((l) => !NEW_CNJ.some((re) => re.test(l)));
  if (bad.length) why.push(`new "could not judge" lines that are not personGet's Query or revealPersonField's TransactWriteItems: ${JSON.stringify(bad)}`);
  for (const re of [/^MISSING\b/, /^KEY MISSING\b/i, /^warning\b/]) {
    if (JSON.stringify(detail(was, re)) !== JSON.stringify(detail(mine, re))) why.push(`the ${re.source} lines differ from develop's`);
  }
  return why;
}
