import { execFileSync } from 'node:child_process';

/**
 * Child lock nh-461.1 (29 Dec 2026, HD-04): what the older permission-check tests (nh-384 AC-10, nh-436-a AC-A6, nh-448 AC-11) allow on the pull
 * request that brings HR's articles, questions and links in. helpDeskHr reads, lists and saves rows of its own help desk table in new places, and the
 * check cannot read the conditions or the key on helpDeskHr's role, so each place prints the same two "could not judge" lines as NH-460's did. Only
 * those lines may be new, each once, only from helpDeskHr's code and the help desk's shared code, and nothing may go away or move besides.
 * They are the six lines of allow/nh-461.json.
 */

const exists = (root: string, commit: string, path: string): boolean => {
  try { execFileSync('git', ['cat-file', '-e', `${commit}:${path}`], { cwd: root, stdio: 'pipe' }); return true; } catch { return false; }
};
const SPEC = 'pepla-web/e2e/acceptance/nh-461.spec.ts';
/** True on the pull request that brings NH-461's tests in (the base does not have them yet, this tree does). */
export const nh461Landing = (root: string, base: string): boolean => !exists(root, base, SPEC) && exists(root, 'HEAD', SPEC);

const COUNTS = /^functions read: (\d+), workflows read: (\d+), calls found: (\d+), allowed: (\d+), missing: (\d+), key missing: (\d+), could not judge: (\d+), warnings: (\d+), accepted: (\d+)$/;
const NAMES = ['functions read', 'workflows read', 'calls found', 'allowed', 'missing', 'key missing', 'could not judge', 'warnings', 'accepted'];
const REASONS = ['a condition on the statement is not understood', 'key module.kms_pii.aws_kms_key.this: role statement on the key not fully readable'];
const text = (op: string, why: string) => `could not judge helpDeskHr dynamodb:${op} table/naleko-people-dev-help-desk ${why}`;
const OPS = ['GetItem', 'Query', 'PutItem'];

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

/** Every reason the check's output `mine` is not develop's `was` moved by NH-461 alone; empty when it is. */
export function nh461MoveProblems(was: string, mine: string): string[] {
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
  const known = OPS.flatMap((op) => REASONS.map((r) => text(op, r)));
  const other = texts.filter((t) => !known.includes(t));
  if (other.length) why.push(`new lines that are not a read, a list or a save of the help desk's own rows: ${JSON.stringify(other)}`);
  for (const op of OPS) {
    const [c, k] = REASONS.map((r) => texts.filter((t) => t === text(op, r)).length) as [number, number];
    if (c !== 1 || k !== 1) why.push(`${op}: ${c} condition lines and ${k} key lines, this card adds one of each`);
  }
  return why;
}
