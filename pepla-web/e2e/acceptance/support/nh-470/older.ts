import { execFileSync } from 'node:child_process';

/**
 * Child lock nh-470.1 (29 Dec 2026, HD-13): what the older permission-check tests (nh-384 AC-10, nh-436-a AC-A6, nh-448 AC-11) allow on the pull
 * request that brings the private people, opening and stand-ins. helpDeskHr gains one transaction of two Puts and a ConditionCheck on the help desk
 * table, a look for one published answer (Query) and for one question in any state (Query on hr_list). The check cannot read the conditions or the
 * key on helpDeskHr's role, so each prints two "could not judge" lines and nothing else. The eight lines are written out here, the same as
 * allow/nh-470.json. Any other new line, any line that goes away, or any other count that moves still fails the older test.
 */
const exists = (root: string, commit: string, path: string): boolean => {
  try { execFileSync('git', ['cat-file', '-e', `${commit}:${path}`], { cwd: root, stdio: 'pipe' }); return true; } catch { return false; }
};
const SPEC = 'pepla-web/e2e/acceptance/nh-470.spec.ts';
/** True on the pull request that brings NH-470's tests in (the base does not have them yet, this tree does). */
export const nh470Landing = (root: string, base: string): boolean => !exists(root, base, SPEC) && exists(root, 'HEAD', SPEC);

const COUNTS = /^functions read: (\d+), workflows read: (\d+), calls found: (\d+), allowed: (\d+), missing: (\d+), key missing: (\d+), could not judge: (\d+), warnings: (\d+), accepted: (\d+)$/;
const NAMES = ['functions read', 'workflows read', 'calls found', 'allowed', 'missing', 'key missing', 'could not judge', 'warnings', 'accepted'];
const WHY = ['a condition on the statement is not understood', 'key module.kms_pii.aws_kms_key.this: role statement on the key not fully readable'];
export const NH470_LINES: string[] = [['PutItem', 'help-desk'], ['ConditionCheckItem', 'help-desk'], ['Query', 'help-desk'], ['Query', 'help-desk/index/hr_list']]
  .flatMap(([op, table]) => WHY.map((why) => `could not judge helpDeskHr dynamodb:${op} table/naleko-people-dev-${table} ${why}`));

/** A printed line with its spaces squeezed and its code location "(lambda/...)" taken off. */
const bare = (l: string): { text: string; where: string } => {
  const m = /^(.*) \((lambda\/[^)]*)\)$/.exec(l);
  return m ? { text: m[1]!, where: m[2]!.replace(/:\d+$/, '') } : { text: l, where: '' };
};
const OUR_CODE = /^lambda\/(helpDeskHr\/[\w./-]+|shared\/help-desk\/[\w./-]+)\.mjs$/;
/** The help desk's own lines may stand at another place in its code (a file split in two), so there the place does not count. */
const settle = (l: string): string => { const b = bare(l); return OUR_CODE.test(b.where) ? `${b.text} (help desk)` : l; };
const minus = (xs: string[], ys: string[]): string[] => {
  const rest = [...ys];
  return xs.filter((x) => { const i = rest.indexOf(x); if (i < 0) return true; rest.splice(i, 1); return false; });
};

/** Every reason the check's output `mine` is not the start's `was` moved by NH-470 alone; empty when it is. */
export function nh470MoveProblems(was: string, mine: string): string[] {
  const line = (s: string) => s.split('\n').find((x) => x.startsWith('functions read:')) ?? '';
  const [a, b] = [COUNTS.exec(line(was)), COUNTS.exec(line(mine))];
  if (!a || !b) return [`a "functions read:" line could not be read (start: "${line(was)}", here: "${line(mine)}")`];
  const moved = Object.fromEntries(NAMES.map((n, i) => [n, Number(b[i + 1]) - Number(a[i + 1])])) as Record<string, number>;
  const why: string[] = [];
  for (const n of ['functions read', 'workflows read', 'allowed', 'missing', 'key missing', 'warnings', 'accepted']) if (moved[n] !== 0) why.push(`${n}: moved by ${moved[n]}, this card does not move it`);
  // The five calls; no more than twelve, so a stray loop of new calls still shows.
  if (moved['calls found']! < 5 || moved['calls found']! > 12) why.push(`calls found: moved by ${moved['calls found']}, this card adds between 5 and 12 calls`);
  if (moved['could not judge'] !== NH470_LINES.length) why.push(`could not judge: moved by ${moved['could not judge']}, this card adds exactly ${NH470_LINES.length} lines`);
  const counting = (l: string) => l.startsWith('functions read:') || /^## could not judge \(\d+\)$/.test(l.trim());
  const [w, m] = [was, mine].map((s) => s.split('\n').filter((l) => l.trim() && !counting(l)).map((l) => settle(l.replace(/(\.m?[jt]s):\d+\)/g, '$1)').replace(/\s+/g, ' ').trim()))) as [string[], string[]];
  const [added, gone] = [minus(m, w), minus(w, m)];
  const want = NH470_LINES.map((l) => `${l} (help desk)`);
  if (gone.length) why.push(`lines that went away: ${JSON.stringify(gone)}`);
  if (minus(added, want).length) why.push(`new lines that are not NH-470's eight: ${JSON.stringify(minus(added, want))}`);
  if (minus(want, added).length) why.push(`NH-470's lines that are not printed: ${JSON.stringify(minus(want, added))}`);
  return why;
}
