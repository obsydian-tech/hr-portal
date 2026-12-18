import { execFileSync } from 'node:child_process';

/**
 * Child lock nh-384.11 (NH-306, ASK-REC-04 step A, 16 Dec 2026): nh-384 AC-10 asks that the permission check's "functions read:" line
 * equals develop's. NH-306 adds no function; it moves nalekoAiChat's onboarding code to lambda/shared/batsi-onboarding/ (both
 * nalekoAiChat and talentFlowAiChat import it) and passes each program's own model call in. On the practice build against develop
 * 5a4bfb7 the line moved: calls found -1, could not judge -1, warnings -1 (talentFlowAiChat has one model call site fewer; the moved
 * Agent API key read is now counted for both programs, "name not readable (secretName)", declared in allow/nh-306.json; three
 * nalekoAiChat "could not judge" lines the checker reached through the old tool-resolver's imports are no longer reached).
 * On the pull request that brings the moved folder in (develop has no lambda/shared/batsi-onboarding/chat.mjs, this tree has it) the
 * line may move only like this, and nothing else may move. The counts are ranges, not numbers: how the builder splits the code is
 * theirs; nh-306.spec.ts judges the behaviour. Once the folder is on develop the plain equality applies again.
 */
const exists = (root: string, commit: string, path: string): boolean => {
  try { execFileSync('git', ['cat-file', '-e', `${commit}:${path}`], { cwd: root, stdio: 'pipe' }); return true; } catch { return false; }
};
/** True on the pull request that brings NH-306's shared onboarding folder in. */
export function nh306Landing(root: string, base: string): boolean {
  const f = 'lambda/shared/batsi-onboarding/chat.mjs';
  return !exists(root, base, f) && exists(root, 'HEAD', f);
}

const COUNTS = /^functions read: (\d+), workflows read: (\d+), calls found: (\d+), allowed: (\d+), missing: (\d+), key missing: (\d+), could not judge: (\d+), warnings: (\d+), accepted: (\d+)$/;
const NAMES = ['functions read', 'workflows read', 'calls found', 'allowed', 'missing', 'key missing', 'could not judge', 'warnings', 'accepted'];
const TWO = /^(could not judge|warning) +(nalekoAiChat|talentFlowAiChat) {2}/;
const NEW_CNJ = /^could not judge (nalekoAiChat|talentFlowAiChat) {2}secretsmanager:GetSecretValue {2}- {2}name not readable \([\w.]+\) {2}\(lambda\/shared\/batsi-onboarding\/[\w.-]+\.mjs\)$/;
const detail = (out: string, re: RegExp, keepLine = false) => out.split('\n').filter((l) => re.test(l)).map((l) => (keepLine ? l : l.replace(/(\.m?[jt]s):\d+\)/, '$1)')).trimEnd()).sort();

/** The reasons `mine` is not develop's `was` moved only by NH-306's move; empty when it is. */
export function nh306MoveProblems(was: string, mine: string): string[] {
  const line = (s: string) => s.split('\n').find((x) => x.startsWith('functions read:')) ?? '';
  const a = COUNTS.exec(line(was));
  const b = COUNTS.exec(line(mine));
  if (!a || !b) return [`a "functions read:" line could not be read (develop: "${line(was)}", here: "${line(mine)}")`];
  const moved: Record<string, number> = {};
  NAMES.forEach((n, i) => { moved[n] = Number(b[i + 1]) - Number(a[i + 1]); });
  const why: string[] = [];
  for (const n of ['functions read', 'workflows read', 'missing', 'key missing', 'accepted']) if (moved[n] !== 0) why.push(`${n}: moved by ${moved[n]}, NH-306 does not move it`);
  if (moved['calls found']! < -6 || moved['calls found']! > 4) why.push(`calls found: moved by ${moved['calls found']}, NH-306 moves it by -6 to 4 (the two chat programs' calls only)`);
  if (moved['allowed']! < -4 || moved['allowed']! > 4) why.push(`allowed: moved by ${moved['allowed']}, NH-306 moves it by -4 to 4`);
  if (moved['warnings']! > 0) why.push(`warnings: moved by ${moved['warnings']}, NH-306 adds no warning (no new model call site)`);
  // Every "could not judge" and warning line that comes or goes is one of the two chat programs'; a new one is only the moved key read.
  for (const re of [/^could not judge /, /^warning\b/]) {
    const before = detail(was, re);
    const after = detail(mine, re);
    const gone = [...before];
    const added: string[] = [];
    for (const l of after) { const i = gone.indexOf(l); if (i >= 0) gone.splice(i, 1); else added.push(l); }
    const badGone = gone.filter((l) => !TWO.test(l));
    if (badGone.length) why.push(`${re.source} lines of another function went away: ${JSON.stringify(badGone)}`);
    const badNew = added.filter((l) => !NEW_CNJ.test(l));
    if (badNew.length) why.push(`new ${re.source} lines that are not the moved Agent API key read: ${JSON.stringify(badNew)}`);
  }
  for (const re of [/^MISSING\b/, /^KEY MISSING\b/i]) {
    if (JSON.stringify(detail(was, re)) !== JSON.stringify(detail(mine, re))) why.push(`the ${re.source} lines differ from develop's`);
  }
  return why;
}
