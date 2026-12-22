import { execFileSync } from 'node:child_process';

/**
 * Child lock nh-384.16 (NH-423, 22 Dec 2026): nh-384 AC-10 asks that the permission check's "functions read:" line equals develop's. NH-423 puts a
 * key limit (LeadingKeys, TENANT#*#PERSON#* and TENANT#*#UPLOAD#*) on the three dynamodb lines of peopleUploadSave's role. The permission check
 * does not understand a condition on a statement, so on the pull request that brings the limit in (develop's infra/people-upload.tf has no
 * "TENANT#*#PERSON#*", this tree's has it) the line may move in one way only: "could not judge" goes up by exactly one, and the one new line is
 * peopleUploadSave's GetItem on the people table ("a condition on the statement is not understood"). Measured on the throwaway build on 22 Dec:
 * 405 -> 406, every other count and every other line unchanged. The exact line is held by allow/nh-423.json (LOCK-PINS). Once the card is on
 * develop the plain equality applies again.
 */
const text = (root: string, commit: string, path: string): string => {
  try { return execFileSync('git', ['show', `${commit}:${path}`], { cwd: root, encoding: 'utf8', stdio: 'pipe' }); } catch { return ''; }
};
const LIMIT = 'TENANT#*#PERSON#*';
/** True on the pull request that brings NH-423's key limit on peopleUploadSave's role in. */
export function nh423Landing(root: string, base: string): boolean {
  return !text(root, base, 'infra/people-upload.tf').includes(LIMIT) && text(root, 'HEAD', 'infra/people-upload.tf').includes(LIMIT);
}

const COUNTS = /^functions read: (\d+), workflows read: (\d+), calls found: (\d+), allowed: (\d+), missing: (\d+), key missing: (\d+), could not judge: (\d+), warnings: (\d+), accepted: (\d+)$/;
const NAMES = ['functions read', 'workflows read', 'calls found', 'allowed', 'missing', 'key missing', 'could not judge', 'warnings', 'accepted'];
const detail = (out: string, re: RegExp) => out.split('\n').filter((l) => re.test(l)).map((l) => l.replace(/(\.m?[jt]s):\d+\)/, '$1)').replace(/\s+/g, ' ').trim()).sort();
/** The one new line, spaces squeezed to one (the form pins.mjs declares). */
export const NH423_NEW_LINE = 'could not judge peopleUploadSave dynamodb:GetItem table/naleko-people-dev-core-people a condition on the statement is not understood (lambda/shared/people-upload-db.mjs)';

/** The reasons `mine` is not develop's `was` moved only by NH-423's key limit; empty when it is. */
export function nh423MoveProblems(was: string, mine: string): string[] {
  const line = (s: string) => s.split('\n').find((x) => x.startsWith('functions read:')) ?? '';
  const a = COUNTS.exec(line(was));
  const b = COUNTS.exec(line(mine));
  if (!a || !b) return [`a "functions read:" line could not be read (develop: "${line(was)}", here: "${line(mine)}")`];
  const why: string[] = [];
  NAMES.forEach((n, i) => {
    const moved = Number(b[i + 1]) - Number(a[i + 1]);
    const want = n === 'could not judge' ? 1 : 0;
    if (moved !== want) why.push(`${n}: moved by ${moved}, NH-423 moves it by ${want}`);
  });
  const added = detail(mine, /^could not judge /);
  for (const l of detail(was, /^could not judge /)) { const i = added.indexOf(l); if (i < 0) why.push(`a "could not judge" line went away: ${l}`); else added.splice(i, 1); }
  if (JSON.stringify(added) !== JSON.stringify([NH423_NEW_LINE])) why.push(`the new "could not judge" lines are not exactly peopleUploadSave's GetItem: ${JSON.stringify(added)}`);
  for (const re of [/^MISSING\b/, /^KEY MISSING\b/i, /^warning\b/]) {
    if (JSON.stringify(detail(was, re)) !== JSON.stringify(detail(mine, re))) why.push(`the ${re.source} lines differ from develop's`);
  }
  return why;
}
