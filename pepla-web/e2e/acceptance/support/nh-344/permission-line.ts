import { execFileSync } from 'node:child_process';

/**
 * Child locks nh-384.22, nh-448.6 and nh-436-a.3 (NH-344, 27 Dec 2026): nh-384 AC-10 and nh-436-a AC-A6 ask that the permission check's "functions read:" line equals
 * develop's, and nh-448 AC-11 that every line does. NH-344 rule 6 gives manageDrafts one new read, a Query of the settings table's active
 * index, so on the pull request that brings it in (develop's lambda/manageDrafts/index.mjs does not name GSI1-active-configs, this tree's
 * does) the check may move in one way only: one more call found, one more "could not judge" (the table's name comes from a setting, as for
 * the function's other tables), and one new line, manageDrafts' Query. The exact line is also held by allow/nh-344.json (LOCK-PINS). Once
 * the card is on develop the plain equality applies again. Totals are never written here: only the difference counts.
 */
const text = (root: string, commit: string, path: string): string => {
  try { return execFileSync('git', ['show', `${commit}:${path}`], { cwd: root, encoding: 'utf8', stdio: 'pipe' }); } catch { return ''; }
};
const FILE = 'lambda/manageDrafts/index.mjs';
const MARK = 'GSI1-active-configs';
/** True on the pull request that brings NH-344's switch read into manageDrafts. */
export function nh344Landing(root: string, base: string): boolean {
  return !text(root, base, FILE).includes(MARK) && text(root, 'HEAD', FILE).includes(MARK);
}

const COUNTS = /^functions read: (\d+), workflows read: (\d+), calls found: (\d+), allowed: (\d+), missing: (\d+), key missing: (\d+), could not judge: (\d+), warnings: (\d+), accepted: (\d+)$/;
const NAMES = ['functions read', 'workflows read', 'calls found', 'allowed', 'missing', 'key missing', 'could not judge', 'warnings', 'accepted'];
const HEADER = /^## could not judge \((\d+)\)$/;
const squeeze = (l: string) => l.replace(/(\.m?[jt]s):\d+\)/g, '$1)').replace(/\s+/g, ' ').trim();
/** The one new line, spaces squeezed to one and the line number left out. */
export const NH344_NEW_LINE = 'could not judge manageDrafts dynamodb:Query - name not readable (lambda/manageDrafts/index.mjs)';
/** What `mine` has more than `was`, and what it lost, counting repeats (manageDrafts has other "name not readable" lines). */
function moved(was: string[], mine: string[]): { added: string[]; gone: string[] } {
  const added = mine.map(squeeze);
  const gone: string[] = [];
  for (const l of was.map(squeeze)) { const i = added.indexOf(l); if (i < 0) gone.push(l); else added.splice(i, 1); }
  return { added, gone };
}
const lineProblems = (was: string[], mine: string[]): string[] => {
  const { added, gone } = moved(was, mine);
  return [
    ...(JSON.stringify(added) === JSON.stringify([NH344_NEW_LINE]) ? [] : [`the new lines are not exactly manageDrafts' one Query: ${JSON.stringify(added)}`]),
    ...(gone.length ? [`lines the base prints are gone: ${JSON.stringify(gone)}`] : []),
  ];
};

/** The reasons `mine` is not develop's `was` moved only by NH-344's one read; empty when it is. */
export function nh344MoveProblems(was: string, mine: string): string[] {
  const line = (s: string) => s.split('\n').find((x) => x.startsWith('functions read:')) ?? '';
  const a = COUNTS.exec(line(was));
  const b = COUNTS.exec(line(mine));
  if (!a || !b) return [`a "functions read:" line could not be read (develop: "${line(was)}", here: "${line(mine)}")`];
  const why: string[] = [];
  NAMES.forEach((n, i) => {
    const by = Number(b[i + 1]) - Number(a[i + 1]);
    const want = n === 'calls found' || n === 'could not judge' ? 1 : 0;
    if (by !== want) why.push(`${n}: moved by ${by}, NH-344 moves it by ${want}`);
  });
  const findings = (s: string) => s.split('\n').filter((l) => /^(could not judge |MISSING\b|KEY MISSING\b|warning\b)/i.test(l));
  return [...why, ...lineProblems(findings(was), findings(mine))];
}

/**
 * Child lock nh-448.6: nh-448 AC-11 compares every line the check prints. They may differ by the counts line (judged by nh344MoveProblems),
 * the "## could not judge (n)" header (up by one) and the one new line. `was` and `mine` are the lines as nh-448 AC-11 strips them.
 */
export function nh344LineProblems(was: string[], mine: string[]): string[] {
  const moving = (l: string) => l.startsWith('functions read:') || HEADER.test(l.trim());
  const count = (ls: string[]) => ls.map((l) => HEADER.exec(l.trim())).filter((m): m is RegExpExecArray => !!m).map((m) => Number(m[1]));
  const [h0, h1] = [count(was), count(mine)];
  return [
    ...lineProblems(was.filter((l) => !moving(l)), mine.filter((l) => !moving(l))),
    ...(h0.length === 1 && h1.length === 1 && h1[0] === h0[0]! + 1 ? [] : [`the "## could not judge (n)" header did not move by exactly one (base ${JSON.stringify(h0)}, here ${JSON.stringify(h1)})`]),
  ];
}
