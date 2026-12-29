import { execFileSync } from 'node:child_process';

/**
 * Child lock nh-466.1 (29 Dec 2026, HD-09): what the older permission-check tests (nh-384 AC-10, nh-436-a AC-A6, nh-448 AC-11) allow on the pull
 * request that lets HR answer questions. helpDeskHr lists the questions through the hr_list index and saves a reply, a handover or a note in one
 * transaction. It may also list messages and notes, write down an opening, and read a person's open requests in places of its own; and it may carry
 * lines of the employee's side (by_person, the count of an answer), when it shares one file with it (questions.mjs). The check cannot read the
 * conditions or the key on its role, nor the rows of a transaction. Only those lines may be new, and nothing may go away or move besides. The exact
 * lines are held by allow/nh-466.json.
 */

const exists = (root: string, commit: string, path: string): boolean => {
  try { execFileSync('git', ['cat-file', '-e', `${commit}:${path}`], { cwd: root, stdio: 'pipe' }); return true; } catch { return false; }
};
const SPEC = 'pepla-web/e2e/acceptance/nh-466.spec.ts';
/** True on the pull request that brings NH-466's tests in (the base does not have them yet, this tree does). */
export const nh466Landing = (root: string, base: string): boolean => !exists(root, base, SPEC) && exists(root, 'HEAD', SPEC);

const COUNTS = /^functions read: (\d+), workflows read: (\d+), calls found: (\d+), allowed: (\d+), missing: (\d+), key missing: (\d+), could not judge: (\d+), warnings: (\d+), accepted: (\d+)$/;
const NAMES = ['functions read', 'workflows read', 'calls found', 'allowed', 'missing', 'key missing', 'could not judge', 'warnings', 'accepted'];
const REASONS = ['a condition on the statement is not understood', 'key module.kms_pii.aws_kms_key.this: role statement on the key not fully readable'];
const pair = (op: string, table: string) => REASONS.map((why) => `could not judge helpDeskHr dynamodb:${op} table/naleko-people-dev-${table} ${why}`) as [string, string];
/** Must be there: the list of questions. */
const LISTS: Record<string, [string, string]> = { 'the list of questions': pair('Query', 'help-desk/index/hr_list') };
/** May be there. */
const MAYBE: Record<string, [string, string]> = {
  'messages and notes': pair('Query', 'help-desk'), 'one row': pair('GetItem', 'help-desk'), 'an opening': pair('PutItem', 'help-desk'), "a person's record and open requests": pair('Query', 'core-people'),
  "the asker's own questions (shared file)": pair('Query', 'help-desk/index/by_person'), 'the count of an answer (shared file)': pair('UpdateItem', 'help-desk'),
};
const SAVE = 'could not judge helpDeskHr dynamodb:TransactWriteItems - name not readable (transaction items)';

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

/** Every reason the check's output `mine` is not develop's `was` moved by NH-466 alone; empty when it is. */
export function nh466MoveProblems(was: string, mine: string): string[] {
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
  if (elsewhere.length) why.push(`new lines outside helpDeskHr and lambda/shared/help-desk: ${JSON.stringify(elsewhere)}`);
  const texts = added.map((l) => bare(l).text);
  const known = [...Object.values(LISTS), ...Object.values(MAYBE)].flat().concat(SAVE);
  const other = texts.filter((t) => !known.includes(t));
  if (other.length) why.push(`new lines that are not HR's lists, reads and saves of questions: ${JSON.stringify(other)}`);
  for (const [what, two] of [...Object.entries(LISTS), ...Object.entries(MAYBE)]) {
    const [c, k] = two.map((l) => texts.filter((t) => t === l).length) as [number, number];
    if (c !== k || (what in LISTS && !c)) why.push(`${what}: ${c} condition lines and ${k} key lines${what in LISTS ? ', this card adds at least one of each' : ''}, in pairs`);
  }
  if (!texts.includes(SAVE)) why.push('no transaction: a reply, a handover and a note are each saved in one');
  return why;
}
