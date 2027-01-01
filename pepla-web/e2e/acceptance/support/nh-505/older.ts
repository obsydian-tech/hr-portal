import { execFileSync } from 'node:child_process';

/**
 * Child lock nh-505.1 (1 Jan 2027): what the older permission-check tests (nh-384 AC-10, nh-436-a AC-A6, nh-448 AC-11) allow on the pull request that brings the daily
 * limit on help desk files in. helpDeskReader adds one to the day's count. The check cannot read the conditions or the key on its role, so each place prints the same two
 * "could not judge" lines as the cards before it did. Only those may be new, in pairs; nothing may go away or move besides. The exact lines are held by allow/nh-505.json.
 */
const exists = (root: string, commit: string, path: string): boolean => {
  try { execFileSync('git', ['cat-file', '-e', `${commit}:${path}`], { cwd: root, stdio: 'pipe' }); return true; } catch { return false; }
};
const SPEC = 'pepla-web/e2e/acceptance/nh-505.spec.ts';
/** True on the pull request that brings NH-505's tests in (the base does not have them yet, this tree does). */
export const nh505Landing = (root: string, base: string): boolean => !exists(root, base, SPEC) && exists(root, 'HEAD', SPEC);

const REASONS = ['a condition on the statement is not understood', 'key module.kms_pii.aws_kms_key.this: role statement on the key not fully readable'];
const OURS = REASONS.map((why) => `could not judge helpDeskReader dynamodb:UpdateItem table/naleko-people-dev-help-desk ${why}`);
const PLACE = / \(lambda\/(helpDeskReader|shared\/help-desk)\/[\w./-]+\.mjs\)$/;
const counts = (out: string): Record<string, number> => Object.fromEntries((out.split('\n').find((x) => x.startsWith('functions read:')) ?? '').split(', ').map((p) => p.split(': ')).map(([k, n]) => [k!, Number(n)]));
const minus = (xs: string[], ys: string[]): string[] => { const rest = [...ys]; return xs.filter((x) => { const i = rest.indexOf(x); if (i < 0) return true; rest.splice(i, 1); return false; }); };

/** Every reason the check's output `mine` is not develop's `was` moved by NH-505 alone; empty when it is. */
export function nh505MoveProblems(was: string, mine: string): string[] {
  const [a, b] = [counts(was), counts(mine)];
  if (Object.keys(a).length !== 9 || Object.keys(b).join() !== Object.keys(a).join() || [...Object.values(a), ...Object.values(b)].some(Number.isNaN)) return ['a "functions read:" line could not be read'];
  const why: string[] = [];
  const lines = (s: string) => s.split('\n').filter((l) => l.trim() && !l.startsWith('functions read:') && !/^## could not judge \(\d+\)$/.test(l.trim())).map((l) => l.replace(/(\.m?[jt]s):\d+\)/g, '$1)').replace(/\s+/g, ' ').trim());
  const [w, m] = [lines(was), lines(mine)];
  const [added, gone] = [minus(m, w), minus(w, m)];
  if (gone.length) why.push(`lines that went away: ${JSON.stringify(gone)}`);
  const texts = added.map((l) => l.replace(PLACE, ''));
  const other = added.filter((l, i) => !PLACE.test(l) || !OURS.includes(texts[i]!));
  if (other.length) why.push(`new lines that are not the day's count of files: ${JSON.stringify(other)}`);
  const [c, k] = OURS.map((l) => texts.filter((t) => t === l).length);
  if (!c || c !== k) why.push(`${c} condition lines and ${k} key lines, this card adds at least one of each, in pairs`);
  for (const [name, n] of Object.entries(a)) {
    const moved = b[name]! - n; const may = name === 'could not judge' ? added.length : name === 'calls found' ? c : 0;
    if (moved !== may) why.push(`${name}: moved by ${moved}, expected ${may}`);
  }
  return why;
}
