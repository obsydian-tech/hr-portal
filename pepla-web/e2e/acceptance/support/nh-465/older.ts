import { execFileSync } from 'node:child_process';

/**
 * Child lock nh-465.1 (29 Dec 2026, HD-08): what the older permission-check tests (nh-384 AC-10, nh-436-a AC-A6, nh-448 AC-11) allow on the pull
 * request that lets an employee ask HR. helpDeskMe lists a question's messages, lists the asker's own questions through the by_person index, and saves a
 * question with its message in one transaction; it may read one more row in a place of its own. The check cannot read the conditions or the key on its
 * role, nor the rows of a transaction. Only those lines may be new, and nothing may go away or move besides. The exact lines are held by allow/nh-465.json.
 */

const exists = (root: string, commit: string, path: string): boolean => {
  try { execFileSync('git', ['cat-file', '-e', `${commit}:${path}`], { cwd: root, stdio: 'pipe' }); return true; } catch { return false; }
};
const SPEC = 'pepla-web/e2e/acceptance/nh-465.spec.ts';
/** True on the pull request that brings NH-465's tests in (the base does not have them yet, this tree does). */
export const nh465Landing = (root: string, base: string): boolean => !exists(root, base, SPEC) && exists(root, 'HEAD', SPEC);

const COUNTS = /^functions read: (\d+), workflows read: (\d+), calls found: (\d+), allowed: (\d+), missing: (\d+), key missing: (\d+), could not judge: (\d+), warnings: (\d+), accepted: (\d+)$/;
const NAMES = ['functions read', 'workflows read', 'calls found', 'allowed', 'missing', 'key missing', 'could not judge', 'warnings', 'accepted'];
const REASONS = ['a condition on the statement is not understood', 'key module.kms_pii.aws_kms_key.this: role statement on the key not fully readable'];
const pair = (op: string, table: string) => REASONS.map((why) => `could not judge helpDeskMe dynamodb:${op} table/naleko-people-dev-${table} ${why}`) as [string, string];
/** Must be there: the messages of a question, and the asker's own questions. */
const LISTS: Record<string, [string, string]> = { 'the list of messages': pair('Query', 'help-desk'), "the asker's own questions": pair('Query', 'help-desk/index/by_person') };
/** May be there: one row of the help desk, the count of an answer that led to a question, and the company card (for its country). */
const MAYBE: Record<string, [string, string]> = { 'one row': pair('GetItem', 'help-desk'), 'the count': pair('UpdateItem', 'help-desk'), 'the company card': pair('GetItem', 'tenants') };
const SAVE = 'could not judge helpDeskMe dynamodb:TransactWriteItems - name not readable (transaction items)';

/** A printed line with its spaces squeezed and its code location "(lambda/...)" taken off. */
const bare = (l: string): { text: string; where: string } => {
  const m = /^(.*) \((lambda\/[^)]*)\)$/.exec(l);
  return m ? { text: m[1]!, where: m[2]! } : { text: l, where: '' };
};
const OUR_CODE = /^lambda\/(helpDeskMe\/[\w./-]+|shared\/help-desk\/[\w./-]+)\.mjs$/;
const minus = (xs: string[], ys: string[]): string[] => {
  const rest = [...ys];
  return xs.filter((x) => { const i = rest.indexOf(x); if (i < 0) return true; rest.splice(i, 1); return false; });
};

/** Every reason the check's output `mine` is not develop's `was` moved by NH-465 alone; empty when it is. */
export function nh465MoveProblems(was: string, mine: string): string[] {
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
  if (elsewhere.length) why.push(`new lines outside helpDeskMe and lambda/shared/help-desk: ${JSON.stringify(elsewhere)}`);
  const texts = added.map((l) => bare(l).text);
  const known = [...Object.values(LISTS), ...Object.values(MAYBE)].flat().concat(SAVE);
  const other = texts.filter((t) => !known.includes(t));
  if (other.length) why.push(`new lines that are not a read, a list, a save or the count of the help desk's own rows, or the read of the company card: ${JSON.stringify(other)}`);
  for (const [what, two] of [...Object.entries(LISTS), ...Object.entries(MAYBE)]) {
    const [c, k] = two.map((l) => texts.filter((t) => t === l).length) as [number, number];
    if (c !== k || (what in LISTS && !c)) why.push(`${what}: ${c} condition lines and ${k} key lines${what in LISTS ? ', this card adds at least one of each' : ''}, in pairs`);
  }
  if (!texts.includes(SAVE)) why.push('no transaction: a question and its message are saved in one');
  return why;
}
