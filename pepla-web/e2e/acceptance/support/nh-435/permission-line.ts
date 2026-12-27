import { execFileSync } from 'node:child_process';

/**
 * Child lock nh-384.15 (NH-435, 22 Dec 2026): nh-384 AC-10 asks that the permission check's "functions read:" line equals develop's.
 * NH-435 changes calls in seven existing Lambdas (the proof file's tag, its close by copy, the one-byte look at the file in HR's proof link, the
 * proof's one look-up in myRequests, and the context on Decrypt in the three Show routes). On the pull request that brings the one lifecycle
 * configuration of the documents bucket in (no file in develop's infra/ has it, one in this tree's infra/ does) the line may move, but only like this: no function or
 * workflow is added or removed, no "missing", "key missing", warning or accepted line changes, calls found moves by exactly allowed plus
 * could not judge, nothing is lost from the calls found, and every new "could not judge" line names one of the seven Lambdas. The test pins
 * neither the number of calls nor which file holds them. The exact permission lines are held by allow/nh-435.json (LOCK-PINS). Once the
 * card is on develop the plain equality applies again.
 */
const text = (root: string, commit: string, path: string): string => {
  try { return execFileSync('git', ['show', `${commit}:${path}`], { cwd: root, encoding: 'utf8', stdio: 'pipe' }); } catch { return ''; }
};
const hasLifecycle = (root: string, commit: string): boolean => {
  let names = '';
  try { names = execFileSync('git', ['ls-tree', '--name-only', commit, 'infra/'], { cwd: root, encoding: 'utf8', stdio: 'pipe' }); } catch { return false; }
  return names.split('\n').filter((n) => /^infra\/[^/]+\.tf$/.test(n)).some((n) => /resource\s+"aws_s3_bucket_lifecycle_configuration"\s+"document_uploads"/.test(text(root, commit, n)));
};
/** True on the pull request that brings NH-435's lifecycle configuration in. */
export function nh435Landing(root: string, base: string): boolean {
  return !hasLifecycle(root, base) && hasLifecycle(root, 'HEAD');
}

const COUNTS = /^functions read: (\d+), workflows read: (\d+), calls found: (\d+), allowed: (\d+), missing: (\d+), key missing: (\d+), could not judge: (\d+), warnings: (\d+), accepted: (\d+)$/;
const NAMES = ['functions read', 'workflows read', 'calls found', 'allowed', 'missing', 'key missing', 'could not judge', 'warnings', 'accepted'];
const detail = (out: string, re: RegExp) => out.split('\n').filter((l) => re.test(l)).map((l) => l.replace(/(\.m?[jt]s):\d+\)/, '$1)').trimEnd()).sort();
const MINE = /^could not judge (myRequestProofLink|myRequests|personRequestDecide|personRequestsRead|revealMyField|revealPersonField|revealRequestValue) /;

/** The reasons `mine` is not develop's `was` moved only by NH-435's changes in its seven Lambdas; empty when it is. */
export function nh435MoveProblems(was: string, mine: string): string[] {
  const line = (s: string) => s.split('\n').find((x) => x.startsWith('functions read:')) ?? '';
  const a = COUNTS.exec(line(was));
  const b = COUNTS.exec(line(mine));
  if (!a || !b) return [`a "functions read:" line could not be read (develop: "${line(was)}", here: "${line(mine)}")`];
  const moved = (n: string) => Number(b[NAMES.indexOf(n) + 1]) - Number(a[NAMES.indexOf(n) + 1]);
  const why: string[] = [];
  for (const n of ['functions read', 'workflows read', 'missing', 'key missing', 'warnings', 'accepted']) if (moved(n) !== 0) why.push(`${n}: moved by ${moved(n)}, NH-435 moves it by 0`);
  if (moved('calls found') !== moved('allowed') + moved('could not judge')) why.push(`calls found moved by ${moved('calls found')}, but allowed moved by ${moved('allowed')} and could not judge by ${moved('could not judge')}`);
  if (moved('calls found') < 0) why.push('a call went away');
  const added = detail(mine, /^could not judge /);
  for (const l of detail(was, /^could not judge /)) { const i = added.indexOf(l); if (i >= 0) added.splice(i, 1); }
  const stray = added.filter((l) => !MINE.test(l));
  if (stray.length) why.push(`new "could not judge" lines outside NH-435's seven Lambdas: ${JSON.stringify(stray)}`);
  for (const re of [/^MISSING\b/, /^KEY MISSING\b/i, /^warning\b/]) {
    if (JSON.stringify(detail(was, re)) !== JSON.stringify(detail(mine, re))) why.push(`the ${re.source} lines differ from develop's`);
  }
  return why;
}
