import { execFileSync } from 'node:child_process';

/**
 * Child lock nh-373-mail.1 (NH-373 step B, 20 Dec 2026): nh-384 AC-10 asks that the permission check's "functions read:" line equals
 * develop's. Step B adds one Lambda, sendPersonRequestEmail. On the pull request that brings it in (develop has no
 * lambda/sendPersonRequestEmail/index.mjs, this tree has it) the line may move only by that function and its calls (allow/nh-373-mail.json
 * declares its "could not judge" findings), and nothing else may move. The call counts are a range: how many calls the code makes is the
 * builder's, nh-373-mail.spec.ts judges each one. Once sendPersonRequestEmail is on develop the plain equality applies again.
 */
const exists = (root: string, commit: string, path: string): boolean => {
  try { execFileSync('git', ['cat-file', '-e', `${commit}:${path}`], { cwd: root, stdio: 'pipe' }); return true; } catch { return false; }
};
const FILE = 'lambda/sendPersonRequestEmail/index.mjs';
/** True on the pull request that brings NH-373 step B's sendPersonRequestEmail Lambda in. */
export function nh373MailLanding(root: string, base: string): boolean {
  return !exists(root, base, FILE) && exists(root, 'HEAD', FILE);
}

const COUNTS = /^functions read: (\d+), workflows read: (\d+), calls found: (\d+), allowed: (\d+), missing: (\d+), key missing: (\d+), could not judge: (\d+), warnings: (\d+), accepted: (\d+)$/;
const NAMES = ['functions read', 'workflows read', 'calls found', 'allowed', 'missing', 'key missing', 'could not judge', 'warnings', 'accepted'];
/** A new finding of the new Lambda, in its own file or in lambda/shared. */
const NEW_CNJ = /^could not judge sendPersonRequestEmail {2}\S+ {2}.*\(lambda\/(sendPersonRequestEmail\/index|shared\/[\w.-]+)\.mjs\)$/;
const detail = (out: string, re: RegExp) => out.split('\n').filter((l) => re.test(l)).map((l) => l.replace(/(\.m?[jt]s):\d+\)/, '$1)').trimEnd()).sort();

/** The reasons `mine` is not develop's `was` moved only by sendPersonRequestEmail; empty when it is. */
export function nh373MailMoveProblems(was: string, mine: string): string[] {
  const line = (s: string) => s.split('\n').find((x) => x.startsWith('functions read:')) ?? '';
  const a = COUNTS.exec(line(was));
  const b = COUNTS.exec(line(mine));
  if (!a || !b) return [`a "functions read:" line could not be read (develop: "${line(was)}", here: "${line(mine)}")`];
  const moved: Record<string, number> = {};
  NAMES.forEach((n, i) => { moved[n] = Number(b[i + 1]) - Number(a[i + 1]); });
  const why: string[] = [];
  if (moved['functions read'] !== 1) why.push(`functions read: moved by ${moved['functions read']}, NH-373 step B moves it by 1`);
  if (moved['calls found']! < 1 || moved['calls found']! > 12) why.push(`calls found: moved by ${moved['calls found']}, NH-373 step B moves it by 1 to 12 (sendPersonRequestEmail's calls)`);
  if (moved['could not judge']! < 0 || moved['could not judge']! > 6) why.push(`could not judge: moved by ${moved['could not judge']}, NH-373 step B moves it by 0 to 6 (sendPersonRequestEmail's)`);
  // A call can be "could not judge" for two reasons (two lines): count the new Lambda's unjudged calls, not their lines.
  const cnjCalls = new Set(mine.split('\n').filter((l) => /^could not judge sendPersonRequestEmail {2}/.test(l)).map((l) => l.replace(/^(could not judge \S+ {2}\S+ {2}\S+) {2}.*(\([^()]*\))\s*$/, '$1 $2'))).size;
  // Two calls with the same action on the same table from one file make one line, so the unjudged calls may exceed the unjudged lines by at
  // most 3; every other new call must be allowed.
  const extra = moved['calls found']! - moved['allowed']! - cnjCalls;
  if (moved['allowed']! < 0 || extra < 0 || extra > 3) why.push(`allowed moved by ${moved['allowed']}, sendPersonRequestEmail's unjudged call lines are ${cnjCalls}, calls found moved by ${moved['calls found']}: every new call is allowed or is one of its unjudged calls (same action and line counted apart, at most 3)`);
  for (const n of ['workflows read', 'missing', 'key missing', 'warnings', 'accepted']) if (moved[n] !== 0) why.push(`${n}: moved by ${moved[n]}, NH-373 step B does not move it`);
  const added = detail(mine, /^could not judge /);
  for (const l of detail(was, /^could not judge /)) { const i = added.indexOf(l); if (i < 0) why.push(`a "could not judge" line went away: ${l}`); else added.splice(i, 1); }
  if (added.length !== moved['could not judge']) why.push(`${added.length} new "could not judge" lines but the count moved by ${moved['could not judge']}`);
  const bad = added.filter((l) => !NEW_CNJ.test(l));
  if (bad.length) why.push(`new "could not judge" lines that are not sendPersonRequestEmail's: ${JSON.stringify(bad)}`);
  for (const re of [/^MISSING\b/, /^KEY MISSING\b/i, /^warning\b/]) {
    if (JSON.stringify(detail(was, re)) !== JSON.stringify(detail(mine, re))) why.push(`the ${re.source} lines differ from develop's`);
  }
  return why;
}
