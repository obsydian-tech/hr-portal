import { execFileSync } from 'node:child_process';

/**
 * Child lock nh-460.1 (29 Dec 2026, HD-03 step A): what the older permission-check tests (nh-384 AC-10, nh-436-a AC-A6, nh-448 AC-11) allow on the
 * pull request that brings the help desk settings in. helpDeskHr gains a read of the ACTIVE row, a read of the company card, one transaction of two
 * Puts and one Query. The check cannot read the conditions or the key on helpDeskHr's role, so each prints "could not judge" lines and nothing else.
 * The eight lines are written out here, the same as allow/nh-460.json. Any other new line, any line that goes away, or any other count that moves
 * still fails the older test.
 */

const exists = (root: string, commit: string, path: string): boolean => {
  try { execFileSync('git', ['cat-file', '-e', `${commit}:${path}`], { cwd: root, stdio: 'pipe' }); return true; } catch { return false; }
};
const SPEC = 'pepla-web/e2e/acceptance/nh-460.spec.ts';
/** True on the pull request that brings NH-460's tests in (the base does not have them yet, this tree does). */
export const nh460Landing = (root: string, base: string): boolean => !exists(root, base, SPEC) && exists(root, 'HEAD', SPEC);

const COUNTS = /^functions read: (\d+), workflows read: (\d+), calls found: (\d+), allowed: (\d+), missing: (\d+), key missing: (\d+), could not judge: (\d+), warnings: (\d+), accepted: (\d+)$/;
const NAMES = ['functions read', 'workflows read', 'calls found', 'allowed', 'missing', 'key missing', 'could not judge', 'warnings', 'accepted'];
const COND = 'a condition on the statement is not understood';
const KEY = 'key module.kms_pii.aws_kms_key.this: role statement on the key not fully readable';
/** The eight lines of allow/nh-460.json: (operation, table) times the two reasons. */
export const NH460_LINES: string[] = [
  ['PutItem', 'help-desk'], ['Query', 'help-desk'], ['GetItem', 'tenants'], ['GetItem', 'help-desk'],
].flatMap(([op, table]) => [COND, KEY].map((why) => `could not judge helpDeskHr dynamodb:${op} table/naleko-people-dev-${table} ${why}`));

/** A printed line with its spaces squeezed and its code location "(lambda/...)" taken off; the location must be helpDeskHr's or the help desk's shared code. */
const bare = (l: string): { text: string; where: string } => {
  const s = l.replace(/\s+/g, ' ').trim();
  const m = /^(.*) \((lambda\/[^)]*)\)$/.exec(s);
  return m ? { text: m[1]!, where: m[2]!.replace(/:\d+$/, '') } : { text: s, where: '' };
};
const OUR_CODE = /^lambda\/(helpDeskHr\/[\w./-]+|shared\/help-desk\/[\w./-]+)\.mjs$/;
const minus = (xs: string[], ys: string[]): string[] => {
  const rest = [...ys];
  return xs.filter((x) => { const i = rest.indexOf(x); if (i < 0) return true; rest.splice(i, 1); return false; });
};

/** Every reason the check's output `mine` is not develop's `was` moved by NH-460 alone; empty when it is. */
export function nh460MoveProblems(was: string, mine: string): string[] {
  const line = (s: string) => s.split('\n').find((x) => x.startsWith('functions read:')) ?? '';
  const [a, b] = [COUNTS.exec(line(was)), COUNTS.exec(line(mine))];
  if (!a || !b) return [`a "functions read:" line could not be read (develop: "${line(was)}", here: "${line(mine)}")`];
  const moved = Object.fromEntries(NAMES.map((n, i) => [n, Number(b[i + 1]) - Number(a[i + 1])])) as Record<string, number>;
  const why: string[] = [];
  for (const n of ['functions read', 'workflows read', 'allowed', 'missing', 'key missing', 'warnings', 'accepted']) if (moved[n] !== 0) why.push(`${n}: moved by ${moved[n]}, this card does not move it`);
  // Four kinds of call at least (the two reads, the Puts, the Query); no more than ten, so a stray loop of new calls still shows.
  if (moved['calls found']! < 4 || moved['calls found']! > 10) why.push(`calls found: moved by ${moved['calls found']}, this card adds between 4 and 10 calls`);
  if (moved['could not judge'] !== NH460_LINES.length) why.push(`could not judge: moved by ${moved['could not judge']}, this card adds exactly ${NH460_LINES.length} lines`);
  const moving = (l: string) => l.startsWith('functions read:') || /^## could not judge \(\d+\)$/.test(l.trim());
  const [w, m] = [was, mine].map((s) => s.split('\n').filter((l) => l.trim() && !moving(l)).map((l) => l.replace(/(\.m?[jt]s):\d+\)/g, '$1)').replace(/\s+/g, ' ').trim())) as [string[], string[]];
  const [added, gone] = [minus(m, w), minus(w, m)];
  if (gone.length) why.push(`lines that went away: ${JSON.stringify(gone)}`);
  const elsewhere = added.filter((l) => !OUR_CODE.test(bare(l).where));
  if (elsewhere.length) why.push(`new lines outside helpDeskHr and lambda/shared/help-desk: ${JSON.stringify(elsewhere)}`);
  const texts = added.map((l) => bare(l).text);
  const extra = minus(texts, NH460_LINES);
  const short = minus(NH460_LINES, texts);
  if (extra.length) why.push(`new lines that are not NH-460's eight: ${JSON.stringify(extra)}`);
  if (short.length) why.push(`NH-460's lines that are not printed: ${JSON.stringify(short)}`);
  return why;
}
