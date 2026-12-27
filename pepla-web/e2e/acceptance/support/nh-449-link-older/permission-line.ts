import { execFileSync } from 'node:child_process';

/**
 * Lock nh-449-link with child locks nh-384.20, nh-436-a.1 and nh-448.4 (NH-449 step B, 27 Dec 2026): nh-384 AC-10 and nh-436-a AC-A6 ask that the
 * permission check's "functions read:" line equals develop's, and nh-448 AC-11 that every line does. NH-449 step B gives cognitoPostAuth a second way to find a
 * person, four calls on the people table: the by_work_email Query, written in the handler so the check can read it (allowed), and the read, the
 * by_signin Query and the write, which use people-link.mjs's builders as NH-368's do (could not judge, "input not readable"). So on the pull
 * request that brings by_work_email in (develop's infra/core-people.tf has no such index, this tree's has it) the check may move in one way only:
 * calls found +4, allowed +1, could not judge +3, and the three new lines are the ones below. Measured on the throwaway build against develop
 * 04e59640 on 27 Dec: 987 -> 991, 561 -> 562, 419 -> 422. The lines are also held by allow/nh-449-link.json (LOCK-PINS). Once the card is on
 * develop the plain equality applies again.
 */
const text = (root: string, commit: string, path: string): string => {
  try { return execFileSync('git', ['show', `${commit}:${path}`], { cwd: root, encoding: 'utf8', stdio: 'pipe', maxBuffer: 16 * 1024 * 1024 }); } catch { return ''; }
};
const FILE = 'infra/core-people.tf';
const MARK = 'by_work_email';
/** True on the pull request that brings NH-449 step B's index in. */
export function nh449LinkLanding(root: string, base: string): boolean {
  return !text(root, base, FILE).includes(MARK) && text(root, 'HEAD', FILE).includes(MARK);
}

const COUNTS = /^functions read: (\d+), workflows read: (\d+), calls found: (\d+), allowed: (\d+), missing: (\d+), key missing: (\d+), could not judge: (\d+), warnings: (\d+), accepted: (\d+)$/;
const NAMES = ['functions read', 'workflows read', 'calls found', 'allowed', 'missing', 'key missing', 'could not judge', 'warnings', 'accepted'];
const MOVES: Record<string, number> = { 'calls found': 4, allowed: 1, 'could not judge': 3 };
const squeeze = (l: string) => l.replace(/(\.m?[jt]s):\d+\)/g, '$1)').replace(/\s+/g, ' ').trim();
const detail = (out: string, re: RegExp) => out.split('\n').filter((l) => re.test(l)).map(squeeze).sort();
/** The lines of `mine` that `was` does not have, as often as they are there. */
const more = (was: string[], mine: string[]) => { const left = [...was]; return mine.filter((l) => { const i = left.indexOf(l); if (i < 0) return true; left.splice(i, 1); return false; }).sort(); };
/** The three new lines, spaces squeezed to one and the line number left out (sorted). */
export const NH449_LINK_NEW_LINES = ['GetItem', 'Query', 'UpdateItem'].map((op) => `could not judge cognitoPostAuth dynamodb:${op} - input not readable (lambda/cognitoPostAuth/index.mjs)`);

/** The reasons `mine` is not develop's `was` moved only by NH-449 step B's four calls; empty when it is. */
export function nh449LinkMoveProblems(was: string, mine: string): string[] {
  const line = (s: string) => s.split('\n').find((x) => x.startsWith('functions read:')) ?? '';
  const a = COUNTS.exec(line(was));
  const b = COUNTS.exec(line(mine));
  if (!a || !b) return [`a "functions read:" line could not be read (develop: "${line(was)}", here: "${line(mine)}")`];
  const why: string[] = [];
  NAMES.forEach((n, i) => {
    const moved = Number(b[i + 1]) - Number(a[i + 1]);
    if (moved !== (MOVES[n] ?? 0)) why.push(`${n}: moved by ${moved}, NH-449 step B moves it by ${MOVES[n] ?? 0}`);
  });
  const [cWas, cMine] = [detail(was, /^could not judge /), detail(mine, /^could not judge /)];
  const added = more(cWas, cMine);
  if (JSON.stringify(added) !== JSON.stringify(NH449_LINK_NEW_LINES)) why.push(`the new "could not judge" lines are not exactly cognitoPostAuth's read, by_signin lookup and write: ${JSON.stringify(added)}`);
  const gone = more(cMine, cWas);
  if (gone.length) why.push(`"could not judge" lines went away: ${JSON.stringify(gone)}`);
  for (const re of [/^MISSING\b/, /^KEY MISSING\b/i, /^warning\b/]) {
    if (JSON.stringify(detail(was, re)) !== JSON.stringify(detail(mine, re))) why.push(`the ${re.source} lines differ from develop's`);
  }
  return why;
}

/**
 * Child lock nh-448.4: `was` and `mine` are the lines as nh-448 AC-11 strips them. They may differ in exactly three ways: the counts line (judged
 * by nh449LinkMoveProblems), the "## could not judge (n)" header (up by three), and the three new lines.
 */
export function nh449LinkLineProblems(was: string[], mine: string[]): string[] {
  const moving = (l: string) => l.startsWith('functions read:') || /^## could not judge \(\d+\)$/.test(l.trim());
  const flat = (ls: string[]) => ls.filter((l) => !moving(l)).map(squeeze);
  const why: string[] = [];
  const added = more(flat(was), flat(mine));
  const gone = more(flat(mine), flat(was));
  if (JSON.stringify(added) !== JSON.stringify(NH449_LINK_NEW_LINES)) why.push(`the new lines are not exactly cognitoPostAuth's read, by_signin lookup and write: ${JSON.stringify(added)}`);
  if (gone.length) why.push(`lines the base prints are gone: ${JSON.stringify(gone)}`);
  const header = (ls: string[]) => ls.filter((l) => /^## could not judge \(\d+\)$/.test(l.trim())).map((l) => Number(/\((\d+)\)/.exec(l)![1]));
  const [h0, h1] = [header(was), header(mine)];
  if (!(h0.length === 1 && h1.length === 1 && h1[0] === h0[0]! + 3)) why.push(`the "## could not judge (n)" header did not move by exactly three (base ${JSON.stringify(h0)}, here ${JSON.stringify(h1)})`);
  return why;
}
