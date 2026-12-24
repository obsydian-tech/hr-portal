import { execFileSync } from 'node:child_process';

/**
 * Child lock nh-384.19 (NH-379 step A, 23 Dec 2026): nh-384 AC-10 asks that the permission check's "functions read:" line equals develop's.
 * NH-379 step A brings one new Lambda, readRequestProof. On the pull request that brings lambda/readRequestProof/index.mjs in (develop's tree
 * has no such file, this tree has it) the line may move, but only like this: functions read moves by exactly 1, workflows read, missing and
 * key missing do not move, warnings moves by exactly the one Marketplace warning on readRequestProof's InvokeModel, accepted moves by exactly
 * the two dated exception lines on readRequestProof ("off until NH-379 step C"), calls found moves by exactly allowed plus could not judge
 * plus those three, nothing is lost from the calls found, and every new "could not judge" line names readRequestProof. The test pins
 * neither the number of calls nor which file holds them. The exact permission lines are held by allow/nh-379.json (LOCK-PINS). Once the
 * card is on develop the plain equality applies again.
 */
const has = (root: string, commit: string): boolean => {
  try { execFileSync('git', ['cat-file', '-e', `${commit}:lambda/readRequestProof/index.mjs`], { cwd: root, stdio: 'pipe' }); return true; } catch { return false; }
};
/** True on the pull request that brings NH-379's reader in. */
export function nh379Landing(root: string, base: string): boolean {
  return !has(root, base) && has(root, 'HEAD');
}

const COUNTS = /^functions read: (\d+), workflows read: (\d+), calls found: (\d+), allowed: (\d+), missing: (\d+), key missing: (\d+), could not judge: (\d+), warnings: (\d+), accepted: (\d+)$/;
const NAMES = ['functions read', 'workflows read', 'calls found', 'allowed', 'missing', 'key missing', 'could not judge', 'warnings', 'accepted'];
const detail = (out: string, re: RegExp) => out.split('\n').filter((l) => re.test(l)).map((l) => l.replace(/(\.m?[jt]s):\d+\)/, '$1)').replace(/\s+/g, ' ').trim()).sort();
const MARKETPLACE = 'warning readRequestProof bedrock:InvokeModel';
const ACCEPTED = ['accepted readRequestProof bedrock:InvokeModel', 'accepted readRequestProof textract:DetectDocumentText'];

/** The reasons `mine` is not develop's `was` moved only by NH-379 step A's reader; empty when it is. */
export function nh379MoveProblems(was: string, mine: string): string[] {
  const line = (s: string) => s.split('\n').find((x) => x.startsWith('functions read:')) ?? '';
  const a = COUNTS.exec(line(was));
  const b = COUNTS.exec(line(mine));
  if (!a || !b) return [`a "functions read:" line could not be read (develop: "${line(was)}", here: "${line(mine)}")`];
  const moved = (n: string) => Number(b[NAMES.indexOf(n) + 1]) - Number(a[NAMES.indexOf(n) + 1]);
  const why: string[] = [];
  const want: Record<string, number> = { 'functions read': 1, 'workflows read': 0, missing: 0, 'key missing': 0, warnings: 1, accepted: 2 };
  for (const [n, v] of Object.entries(want)) if (moved(n) !== v) why.push(`${n}: moved by ${moved(n)}, NH-379 step A moves it by ${v}`);
  // The reader's two AI calls show only as the warning and the two accepted lines; the check does not count them under calls found.
  const judged = moved('allowed') + moved('could not judge');
  if (moved('calls found') !== judged) why.push(`calls found moved by ${moved('calls found')}, but allowed and could not judge moved by ${judged} together`);
  if (moved('calls found') < 0) why.push('a call went away');
  const newOf = (re: RegExp) => { const now = detail(mine, re); for (const l of detail(was, re)) { const i = now.indexOf(l); if (i >= 0) now.splice(i, 1); } return now; };
  const stray = newOf(/^could not judge /).filter((l) => !/^could not judge readRequestProof /.test(l));
  if (stray.length) why.push(`new "could not judge" lines outside readRequestProof: ${JSON.stringify(stray)}`);
  const warn = newOf(/^warning\b/);
  if (warn.length !== 1 || !warn[0]!.startsWith(MARKETPLACE) || !/the role lacks aws-marketplace:ViewSubscriptions and Subscribe/.test(warn[0]!)) why.push(`the new warning lines are not exactly the Marketplace warning on readRequestProof: ${JSON.stringify(warn)}`);
  const acc = newOf(/^accepted\b/);
  if (acc.length !== 2 || !ACCEPTED.every((x) => acc.some((l) => l.startsWith(x) && /off until NH-379 step C/.test(l)))) why.push(`the new accepted lines are not exactly readRequestProof's two dated exceptions: ${JSON.stringify(acc)}`);
  for (const re of [/^MISSING\b/, /^KEY MISSING\b/i]) {
    if (JSON.stringify(detail(was, re)) !== JSON.stringify(detail(mine, re))) why.push(`the ${re.source} lines differ from develop's`);
  }
  return why;
}

const HEADS = /^(## (accepted|could not judge|warning|allowed|missing|key missing) \(\d+\)|functions read: .*)$/i;
/**
 * Child lock nh-448.2 (NH-379 step A, 23 Dec 2026): for a test that compares every printed line with develop's (nh-448 AC-11). On the pull
 * request that brings readRequestProof in, the new lines are readRequestProof's own lines and the changed section counts, and no line is gone
 * but a section count or NH-379's own two stale exception lines. `was` and `mine` are the sorted lines with file line numbers left out. Empty when that holds.
 */
export function nh379LineProblems(was: string[], mine: string[]): string[] {
  const why: string[] = [];
  const added = mine.filter((l) => !was.includes(l)).filter((l) => !HEADS.test(l) && !/\breadRequestProof\b/.test(l));
  // develop prints NH-379's two dated exceptions as stale while the reader is missing; they go when it lands.
  const gone = was.filter((l) => !mine.includes(l)).filter((l) => !HEADS.test(l) && !/^stale exception \(no such finding any more\): readRequestProof \| (bedrock:InvokeModel|textract:DetectDocumentText) \|/.test(l));
  if (added.length) why.push(`new lines that are not readRequestProof's: ${JSON.stringify(added)}`);
  if (gone.length) why.push(`lines gone: ${JSON.stringify(gone)}`);
  return why;
}
