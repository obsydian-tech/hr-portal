import { execFileSync } from 'node:child_process';

/**
 * Lock nh-436-a with child locks nh-384.14 and nh-448.3 (NH-436 step A, 25 Dec 2026): nh-384 AC-10 asks that the permission check's
 * "functions read:" line equals develop's, and nh-448 AC-11 that every line does. NH-436 step A splits sendPersonRequestEmail's one table
 * statement in two and puts conditions on both (D-436.1: LeadingKeys on the reads; Attributes, LeadingKeys, ReturnValues and Null on the
 * UpdateItem). The permission check does not understand a condition on a statement, so on the pull request that brings the conditions in
 * (develop's infra/person-request-email.tf has no "dynamodb:Attributes", this tree's has it) the check may move in one way only: "could not
 * judge" goes up by exactly two, and the two new lines are sendPersonRequestEmail's GetItem and UpdateItem on the people table, each with the
 * reason "a condition on the statement is not understood" (next to the key line each already has). Measured on the throwaway build against
 * develop 4a4c552 on 25 Dec: could not judge 417 -> 419, every other count and every other line unchanged (spec AC-A6: 383 -> 385 on
 * 32393a9). The exact lines are also held by allow/nh-436-a.json (LOCK-PINS). Once the card is on develop the plain equality applies again.
 */
const text = (root: string, commit: string, path: string): string => {
  try { return execFileSync('git', ['show', `${commit}:${path}`], { cwd: root, encoding: 'utf8', stdio: 'pipe' }); } catch { return ''; }
};
const FILE = 'infra/person-request-email.tf';
const MARK = 'dynamodb:Attributes';
/** True on the pull request that brings NH-436 step A's conditions on sendPersonRequestEmail's role in. */
export function nh436aLanding(root: string, base: string): boolean {
  return !text(root, base, FILE).includes(MARK) && text(root, 'HEAD', FILE).includes(MARK);
}

const COUNTS = /^functions read: (\d+), workflows read: (\d+), calls found: (\d+), allowed: (\d+), missing: (\d+), key missing: (\d+), could not judge: (\d+), warnings: (\d+), accepted: (\d+)$/;
const NAMES = ['functions read', 'workflows read', 'calls found', 'allowed', 'missing', 'key missing', 'could not judge', 'warnings', 'accepted'];
const squeeze = (l: string) => l.replace(/(\.m?[jt]s):\d+\)/g, '$1)').replace(/\s+/g, ' ').trim();
const detail = (out: string, re: RegExp) => out.split('\n').filter((l) => re.test(l)).map(squeeze).sort();
/** The two new lines, spaces squeezed to one and the line number left out (sorted). */
export const NH436A_NEW_LINES = [
  'could not judge sendPersonRequestEmail dynamodb:GetItem table/naleko-people-dev-core-people a condition on the statement is not understood (lambda/sendPersonRequestEmail/index.mjs)',
  'could not judge sendPersonRequestEmail dynamodb:UpdateItem table/naleko-people-dev-core-people a condition on the statement is not understood (lambda/sendPersonRequestEmail/index.mjs)',
];

/** The reasons `mine` is not develop's `was` moved only by NH-436 step A's conditions; empty when it is. */
export function nh436aMoveProblems(was: string, mine: string): string[] {
  const line = (s: string) => s.split('\n').find((x) => x.startsWith('functions read:')) ?? '';
  const a = COUNTS.exec(line(was));
  const b = COUNTS.exec(line(mine));
  if (!a || !b) return [`a "functions read:" line could not be read (develop: "${line(was)}", here: "${line(mine)}")`];
  const why: string[] = [];
  NAMES.forEach((n, i) => {
    const moved = Number(b[i + 1]) - Number(a[i + 1]);
    const want = n === 'could not judge' ? 2 : 0;
    if (moved !== want) why.push(`${n}: moved by ${moved}, NH-436 step A moves it by ${want}`);
  });
  const added = detail(mine, /^could not judge /);
  for (const l of detail(was, /^could not judge /)) { const i = added.indexOf(l); if (i < 0) why.push(`a "could not judge" line went away: ${l}`); else added.splice(i, 1); }
  if (JSON.stringify(added) !== JSON.stringify(NH436A_NEW_LINES)) why.push(`the new "could not judge" lines are not exactly sendPersonRequestEmail's GetItem and UpdateItem with a condition: ${JSON.stringify(added)}`);
  for (const re of [/^MISSING\b/, /^KEY MISSING\b/i, /^warning\b/]) {
    if (JSON.stringify(detail(was, re)) !== JSON.stringify(detail(mine, re))) why.push(`the ${re.source} lines differ from develop's`);
  }
  return why;
}

/**
 * Child lock nh-448.3: nh-448 AC-11 compares every line the permission check prints with the base's. On the pull request that brings NH-436
 * step A's conditions in, the lines may differ in exactly three ways: the counts line (judged by nh436aMoveProblems), the "## could not judge (n)"
 * section header (up by two), and the two new lines. `was` and `mine` are the lines as nh-448 AC-11 strips them (line numbers left out).
 */
export function nh436aLineProblems(was: string[], mine: string[]): string[] {
  const moving = (l: string) => l.startsWith('functions read:') || /^## could not judge \(\d+\)$/.test(l.trim());
  const sq = (l: string) => l.replace(/\s+/g, ' ').trim();
  const added = mine.filter((l) => !was.includes(l) && !moving(l)).map(sq).sort();
  const gone = was.filter((l) => !mine.includes(l) && !moving(l));
  const why: string[] = [];
  if (JSON.stringify(added) !== JSON.stringify(NH436A_NEW_LINES)) why.push(`the new lines are not exactly sendPersonRequestEmail's GetItem and UpdateItem with a condition: ${JSON.stringify(added)}`);
  if (gone.length) why.push(`lines the base prints are gone: ${JSON.stringify(gone)}`);
  const header = (ls: string[]) => ls.filter((l) => /^## could not judge \(\d+\)$/.test(l.trim())).map((l) => Number(/\((\d+)\)/.exec(l)![1]));
  const [h0, h1] = [header(was), header(mine)];
  if (!(h0.length === 1 && h1.length === 1 && h1[0] === h0[0]! + 2)) why.push(`the "## could not judge (n)" header did not move by exactly two (base ${JSON.stringify(h0)}, here ${JSON.stringify(h1)})`);
  return why;
}
