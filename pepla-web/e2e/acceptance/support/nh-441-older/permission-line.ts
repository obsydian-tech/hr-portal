import { execFileSync } from 'node:child_process';

/**
 * Child lock nh-384.18 (NH-441, 23 Dec 2026): nh-384 AC-10 asks that the permission check's "functions read:" line equals develop's. NH-441
 * makes signUpStart read the person check's secret (one GetSecretValue call site in lambda/shared/person-check.mjs, D-441.3). The role's
 * grant is on the variable turnstile_secret_arn, whose default names no secret in the setup files, so the permission check cannot judge it.
 * Measured on the practice build against develop 1e24722 on 23 Dec: calls found 978 -> 979, could not judge 408 -> 409, every other count and
 * every other line unchanged. On the pull request that brings the secret read in (develop's lambda/shared/person-check.mjs has no
 * GetSecretValueCommand, this tree's has it) the line may move only like that, and the one new line is signUpStart's GetSecretValue on the
 * not-set secret. The exact line is also held by allow/nh-441.json (LOCK-PINS). Once the card is on develop the plain equality applies again.
 * Child lock nh-448.1 uses the same landing test for nh-448 AC-11 (every line compared with the base): nh441LineProblems below.
 */
const text = (root: string, commit: string, path: string): string => {
  try { return execFileSync('git', ['show', `${commit}:${path}`], { cwd: root, encoding: 'utf8', stdio: 'pipe' }); } catch { return ''; }
};
const FILE = 'lambda/shared/person-check.mjs';
const MARK = 'GetSecretValueCommand';
/** True on the pull request that brings NH-441's secret read in. */
export function nh441Landing(root: string, base: string): boolean {
  return !text(root, base, FILE).includes(MARK) && text(root, 'HEAD', FILE).includes(MARK);
}

const COUNTS = /^functions read: (\d+), workflows read: (\d+), calls found: (\d+), allowed: (\d+), missing: (\d+), key missing: (\d+), could not judge: (\d+), warnings: (\d+), accepted: (\d+)$/;
const NAMES = ['functions read', 'workflows read', 'calls found', 'allowed', 'missing', 'key missing', 'could not judge', 'warnings', 'accepted'];
const detail = (out: string, re: RegExp) => out.split('\n').filter((l) => re.test(l)).map((l) => l.replace(/(\.m?[jt]s):\d+\)/, '$1)').replace(/\s+/g, ' ').trim()).sort();
/** The one new line, spaces squeezed to one and the line number left out. */
export const NH441_NEW_LINE = 'could not judge signUpStart secretsmanager:GetSecretValue secret/naleko-turnstile-not-set no such secret in the setup files (lambda/shared/person-check.mjs)';

/** The reasons `mine` is not develop's `was` moved only by NH-441's secret read; empty when it is. */
export function nh441MoveProblems(was: string, mine: string): string[] {
  const line = (s: string) => s.split('\n').find((x) => x.startsWith('functions read:')) ?? '';
  const a = COUNTS.exec(line(was));
  const b = COUNTS.exec(line(mine));
  if (!a || !b) return [`a "functions read:" line could not be read (develop: "${line(was)}", here: "${line(mine)}")`];
  const why: string[] = [];
  NAMES.forEach((n, i) => {
    const moved = Number(b[i + 1]) - Number(a[i + 1]);
    const want = n === 'calls found' || n === 'could not judge' ? 1 : 0;
    if (moved !== want) why.push(`${n}: moved by ${moved}, NH-441 moves it by ${want}`);
  });
  const added = detail(mine, /^could not judge /);
  for (const l of detail(was, /^could not judge /)) { const i = added.indexOf(l); if (i < 0) why.push(`a "could not judge" line went away: ${l}`); else added.splice(i, 1); }
  if (JSON.stringify(added) !== JSON.stringify([NH441_NEW_LINE])) why.push(`the new "could not judge" lines are not exactly signUpStart's GetSecretValue: ${JSON.stringify(added)}`);
  for (const re of [/^MISSING\b/, /^KEY MISSING\b/i, /^warning\b/]) {
    if (JSON.stringify(detail(was, re)) !== JSON.stringify(detail(mine, re))) why.push(`the ${re.source} lines differ from develop's`);
  }
  return why;
}

/**
 * Child lock nh-448.1 (NH-441, 24 Dec 2026): nh-448 AC-11 compares every line the permission check prints with the base's. On the pull request
 * that brings NH-441's secret read in, the lines may differ in exactly three ways: the counts line (judged by nh441MoveProblems), the
 * "## could not judge (n)" section header, and the one new line. `was` and `mine` are the lines as nh-448 AC-11 strips them (line numbers left out).
 */
export function nh441LineProblems(was: string[], mine: string[]): string[] {
  const moving = (l: string) => l.startsWith('functions read:') || /^## could not judge \(\d+\)$/.test(l.trim());
  const squeeze = (l: string) => l.replace(/\s+/g, ' ').trim();
  const added = mine.filter((l) => !was.includes(l) && !moving(l));
  const gone = was.filter((l) => !mine.includes(l) && !moving(l));
  const why: string[] = [];
  if (JSON.stringify(added.map(squeeze)) !== JSON.stringify([NH441_NEW_LINE])) why.push(`the new lines are not exactly signUpStart's GetSecretValue: ${JSON.stringify(added)}`);
  if (gone.length) why.push(`lines the base prints are gone: ${JSON.stringify(gone)}`);
  const header = (ls: string[]) => ls.filter((l) => /^## could not judge \(\d+\)$/.test(l.trim())).map((l) => Number(/\((\d+)\)/.exec(l)![1]));
  const [h0, h1] = [header(was), header(mine)];
  if (!(h0.length === 1 && h1.length === 1 && h1[0] === h0[0]! + 1)) why.push(`the "## could not judge (n)" header did not move by exactly one (base ${JSON.stringify(h0)}, here ${JSON.stringify(h1)})`);
  return why;
}
