import { execFileSync } from 'node:child_process';

/**
 * Child lock nh-472.1 (29 Dec 2026, HD-15 step A): what the older permission-check tests (nh-384 AC-10, nh-436-a AC-A6, nh-448 AC-11) allow on the pull
 * request that takes back what a leaver had. helpDeskHr finds the companies through the by_day index and notes on a company's own row how far it came
 * (one UpdateItem). It may read people, questions and settings in places of its own, and the writer of settings may save several in one transaction, so
 * a line about a Put or a check in it may go away. The check cannot read the conditions or the key on its role, nor the rows of a transaction. Nothing
 * outside the help desk's own code may move, and no count but "could not judge" and the calls. The exact new lines are held by allow/nh-472.json.
 */

const exists = (root: string, commit: string, path: string): boolean => {
  try { execFileSync('git', ['cat-file', '-e', `${commit}:${path}`], { cwd: root, stdio: 'pipe' }); return true; } catch { return false; }
};
const SPEC = 'pepla-web/e2e/acceptance/nh-472.spec.ts';
/** True on the pull request that brings NH-472's step A tests in (the base does not have them yet, this tree does). */
export const nh472Landing = (root: string, base: string): boolean => !exists(root, base, SPEC) && exists(root, 'HEAD', SPEC);

const COUNTS = /^functions read: (\d+), workflows read: (\d+), calls found: (\d+), allowed: (\d+), missing: (\d+), key missing: (\d+), could not judge: (\d+), warnings: (\d+), accepted: (\d+)$/;
const NAMES = ['functions read', 'workflows read', 'calls found', 'allowed', 'missing', 'key missing', 'could not judge', 'warnings', 'accepted'];
const REASONS = ['a condition on the statement is not understood', 'key module.kms_pii.aws_kms_key.this: role statement on the key not fully readable'];
const pair = (op: string, table: string) => REASONS.map((why) => `could not judge helpDeskHr dynamodb:${op} table/naleko-people-dev-${table} ${why}`) as [string, string];
/** Must be new: how the daily run finds the companies. */
const FINDS = pair('Query', 'help-desk/index/by_day');
/** May come, stand elsewhere in the help desk's code, or (the writer of settings) go away. */
const OURS = [
  ...FINDS, ...['Query', 'GetItem', 'PutItem', 'UpdateItem', 'ConditionCheckItem'].flatMap((op) => pair(op, 'help-desk')), ...pair('Query', 'help-desk/index/hr_list'), ...pair('Query', 'core-people'),
  'could not judge helpDeskHr dynamodb:TransactWriteItems - name not readable (transaction items)',
];

/** A printed line with its spaces squeezed and its code location "(lambda/...)" taken off. */
const bare = (l: string): { text: string; where: string } => {
  const m = /^(.*) \((lambda\/[^)]*)\)$/.exec(l);
  return m ? { text: m[1]!, where: m[2]! } : { text: l, where: '' };
};
const OUR_CODE = /^lambda\/(helpDeskHr\/[\w./-]+|shared\/help-desk\/[\w./-]+)\.mjs$/;
const minus = (xs: string[], ys: string[]): string[] => {
  const rest = [...ys];
  return xs.filter((x) => { const i = rest.indexOf(x); if (i < 0) return true; rest.splice(i, 1); return false; });
};

/** Every reason the check's output `mine` is not develop's `was` moved by NH-472 alone; empty when it is. */
export function nh472MoveProblems(was: string, mine: string): string[] {
  const line = (s: string) => s.split('\n').find((x) => x.startsWith('functions read:')) ?? '';
  const [a, b] = [COUNTS.exec(line(was)), COUNTS.exec(line(mine))];
  if (!a || !b) return [`a "functions read:" line could not be read (develop: "${line(was)}", here: "${line(mine)}")`];
  const moved = Object.fromEntries(NAMES.map((n, i) => [n, Number(b[i + 1]) - Number(a[i + 1])])) as Record<string, number>;
  const why: string[] = [];
  for (const n of ['functions read', 'workflows read', 'allowed', 'missing', 'key missing', 'warnings', 'accepted']) if (moved[n] !== 0) why.push(`${n}: moved by ${moved[n]}, this card does not move it`);
  const moving = (l: string) => l.startsWith('functions read:') || /^## could not judge \(\d+\)$/.test(l.trim());
  const [w, m] = [was, mine].map((s) => s.split('\n').filter((l) => l.trim() && !moving(l)).map((l) => l.replace(/(\.m?[jt]s):\d+\)/g, '$1)').replace(/\s+/g, ' ').trim())) as [string[], string[]];
  const [added, gone] = [minus(m, w), minus(w, m)];
  if (moved['could not judge'] !== added.length - gone.length) why.push(`could not judge: moved by ${moved['could not judge']}, but ${added.length} lines are new and ${gone.length} went away`);
  const foreign = [...added, ...gone].filter((l) => !OUR_CODE.test(bare(l).where) || !OURS.includes(bare(l).text));
  if (foreign.length) why.push(`lines that are not the help desk's own: ${JSON.stringify(foreign)}`);
  const texts = added.map((l) => bare(l).text);
  const finds = FINDS.map((l) => texts.filter((t) => t === l).length);
  if (!finds[0] || finds[0] !== finds[1]) why.push(`finding the companies: ${finds[0]} condition lines and ${finds[1]} key lines, at least one of each, in pairs`);
  const update = pair('UpdateItem', 'help-desk')[0];
  if (!m.some((l) => bare(l).text === update)) why.push('no UpdateItem on the help desk table: how far the daily run came is noted without touching the rest of the row');
  return why;
}
