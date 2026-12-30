import { execFileSync } from 'node:child_process';

/**
 * Child lock nh-463.1 (30 Dec 2026, HD-06): what the older permission-check tests (nh-384 AC-10, nh-436-a AC-A6, nh-448 AC-11) allow on the pull
 * request that brings HR's documents in. helpDeskReader reads an upload row, reads the incoming file and writes the checked file, its words and the
 * row; helpDeskHr makes the upload link, reads and saves help desk rows, marks the checked file kept and gives HR the file link; helpDeskMe reads one
 * row and gives staff the file link (and takes in no other call of the documents). The check cannot read the conditions or the key on these roles, nor a file's key, nor a bucket given as a
 * parameter. Only those lines may be new, and nothing may go away or move besides. The exact lines are held by allow/nh-463.json.
 */

const exists = (root: string, commit: string, path: string): boolean => {
  try { execFileSync('git', ['cat-file', '-e', `${commit}:${path}`], { cwd: root, stdio: 'pipe' }); return true; } catch { return false; }
};
const SPEC = 'pepla-web/e2e/acceptance/nh-463.spec.ts';
/** True on the pull request that brings NH-463's second tests in (the base does not have them yet, this tree does). */
export const nh463Landing = (root: string, base: string): boolean => !exists(root, base, SPEC) && exists(root, 'HEAD', SPEC);

const COUNTS = /^functions read: (\d+), workflows read: (\d+), calls found: (\d+), allowed: (\d+), missing: (\d+), key missing: (\d+), could not judge: (\d+), warnings: (\d+), accepted: (\d+)$/;
const NAMES = ['functions read', 'workflows read', 'calls found', 'allowed', 'missing', 'key missing', 'could not judge', 'warnings', 'accepted'];
const REASONS = ['a condition on the statement is not understood', 'key module.kms_pii.aws_kms_key.this: role statement on the key not fully readable'];
type Fn = 'helpDeskHr' | 'helpDeskMe' | 'helpDeskReader';
const pair = (fn: Fn, op: string) => REASONS.map((why) => `could not judge ${fn} dynamodb:${op} table/naleko-people-dev-help-desk ${why}`) as [string, string];
const file = (fn: Fn, op: string) => `could not judge ${fn} s3:${op} bucket/pepla-dev-document-uploads-424556617428 object key or resource not readable`;
const mark = (fn: Fn) => `could not judge ${fn} s3:PutObjectTagging - name not readable (bucket)`;
/** Must be there: the reader's read of the incoming file and its write of the checked file; HR's upload link and file link; the staff file link; the kept mark. */
const MUST = [file('helpDeskReader', 'GetObject'), file('helpDeskReader', 'PutObject'), file('helpDeskHr', 'PutObject'), file('helpDeskHr', 'GetObject'), file('helpDeskMe', 'GetObject'), mark('helpDeskHr')];
/** May be there, each as a pair: the help desk's own rows, read, listed or written by the three. */
const PAIRS: [string, string][] = (['helpDeskHr', 'helpDeskMe', 'helpDeskReader'] as Fn[]).flatMap((fn) => ['GetItem', 'PutItem', 'Query', 'UpdateItem'].map((op) => pair(fn, op)));

/** A printed line with its spaces squeezed and its code location "(lambda/...)" taken off. */
const bare = (l: string): { text: string; where: string } => {
  const m = /^(.*) \((lambda\/[^)]*)\)$/.exec(l);
  return m ? { text: m[1]!, where: m[2]! } : { text: l, where: '' };
};
const OUR_CODE = /^lambda\/(helpDeskHr\/[\w./-]+|helpDeskMe\/[\w./-]+|helpDeskReader\/[\w./-]+|shared\/help-desk\/[\w./-]+|shared\/proof-file)\.mjs$/;
const minus = (xs: string[], ys: string[]): string[] => {
  const rest = [...ys];
  return xs.filter((x) => { const i = rest.indexOf(x); if (i < 0) return true; rest.splice(i, 1); return false; });
};

/** Every reason the check's output `mine` is not develop's `was` moved by NH-463 alone; empty when it is. */
export function nh463MoveProblems(was: string, mine: string): string[] {
  const line = (s: string) => s.split('\n').find((x) => x.startsWith('functions read:')) ?? '';
  const [a, b] = [COUNTS.exec(line(was)), COUNTS.exec(line(mine))];
  if (!a || !b) return [`a "functions read:" line could not be read (develop: "${line(was)}", here: "${line(mine)}")`];
  const moved = Object.fromEntries(NAMES.map((n, i) => [n, Number(b[i + 1]) - Number(a[i + 1])])) as Record<string, number>;
  const why: string[] = [];
  for (const n of ['functions read', 'workflows read', 'allowed', 'missing', 'key missing', 'warnings', 'accepted']) if (moved[n] !== 0) why.push(`${n}: moved by ${moved[n]}, this card does not move it`);
  const moving = (l: string) => l.startsWith('functions read:') || /^## could not judge \(\d+\)$/.test(l.trim());
  const [w, m] = [was, mine].map((s) => s.split('\n').filter((l) => l.trim() && !moving(l)).map((l) => l.replace(/(\.m?[jt]s):\d+\)/g, '$1)').replace(/\s+/g, ' ').trim())) as [string[], string[]];
  const [added, gone] = [minus(m, w), minus(w, m)];
  if (gone.length) why.push(`lines that went away: ${JSON.stringify(gone)}`);
  if (moved['could not judge'] !== added.length) why.push(`could not judge: moved by ${moved['could not judge']}, but ${added.length} lines are new`);
  const elsewhere = added.filter((l) => !OUR_CODE.test(bare(l).where));
  if (elsewhere.length) why.push(`new lines outside the three help desk functions, lambda/shared/help-desk and proof-file.mjs: ${JSON.stringify(elsewhere)}`);
  const texts = added.map((l) => bare(l).text);
  const known = [...MUST, ...PAIRS.flat()];
  const other = texts.filter((t) => !known.includes(t));
  if (other.length) why.push(`new lines that are not the help desk's own rows, its files or the kept mark: ${JSON.stringify(other)}`);
  for (const l of MUST) if (!texts.includes(l)) why.push(`missing: "${l}"`);
  for (const two of PAIRS) {
    const [c, k] = two.map((l) => texts.filter((t) => t === l).length) as [number, number];
    if (c !== k) why.push(`${two[0].split(' table/')[0]}: ${c} condition lines and ${k} key lines, in pairs`);
  }
  return why;
}
