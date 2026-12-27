import { execFileSync } from 'node:child_process';

/**
 * Child locks of NH-403 (27 Dec 2026) for nh-384 AC-10 and nh-448 AC-11, which ask that the permission check prints what develop's does.
 * NH-403 lets two roles read the company list, each under a LeadingKeys condition the check does not understand, and puts both on the PII
 * key's read list. On the pull request that brings NH-403 in (develop's infra/variables.tf has no variable "sender_email", this tree's has
 * it) the check may move in one way only, measured on the practice build against develop 04e5964:
 *  - three new "could not judge" lines, the ones allow/nh-403.json declares (cognitoEmailSender's GetItem and Query, sendPersonRequestEmail's
 *    GetItem on the company list);
 *  - two "could not judge" lines go away: sendPersonRequestEmail's key lines on the people table (the read list answers them);
 *  - every other new call is allowed (how many calls the senders make is the builder's), and nothing else moves.
 * Once the card is on develop the plain equality applies again.
 */
const text = (root: string, commit: string, path: string): string => {
  try { return execFileSync('git', ['show', `${commit}:${path}`], { cwd: root, encoding: 'utf8', stdio: 'pipe' }); } catch { return ''; }
};
const MARK = /^variable\s+"sender_email"/m;
/** True on the pull request that brings NH-403 in. */
export const nh403Landing = (root: string, base: string): boolean => !MARK.test(text(root, base, 'infra/variables.tf')) && MARK.test(text(root, 'HEAD', 'infra/variables.tf'));

const COUNTS = /^functions read: (\d+), workflows read: (\d+), calls found: (\d+), allowed: (\d+), missing: (\d+), key missing: (\d+), could not judge: (\d+), warnings: (\d+), accepted: (\d+)$/;
const NAMES = ['functions read', 'workflows read', 'calls found', 'allowed', 'missing', 'key missing', 'could not judge', 'warnings', 'accepted'];
/** A printed line with its spaces squeezed and the file it was found in left out (which file reads the name is the builder's). */
const squeeze = (l: string) => l.replace(/\s+/g, ' ').replace(/ \([\w./-]+\.m?[jt]s(:\d+)?\)$/, '').trim();
const detail = (out: string, re: RegExp) => out.split('\n').filter((l) => re.test(l)).map(squeeze).sort();
export const NH403_NEW_LINES = [
  'could not judge cognitoEmailSender dynamodb:GetItem table/naleko-people-dev-tenants a condition on the statement is not understood',
  'could not judge cognitoEmailSender dynamodb:Query - name not readable',
  'could not judge sendPersonRequestEmail dynamodb:GetItem table/naleko-people-dev-tenants a condition on the statement is not understood',
];
export const NH403_GONE_LINES = ['GetItem', 'UpdateItem'].map((a) => `could not judge sendPersonRequestEmail dynamodb:${a} table/naleko-people-dev-core-people key module.kms_pii.aws_kms_key.this: role statement on the key not fully readable`);
/** The lines of `xs` that `ys` does not hold, counting repeats. */
const minus = (xs: string[], ys: string[]): string[] => {
  const rest = [...ys];
  return xs.filter((x) => { const i = rest.indexOf(x); if (i < 0) return true; rest.splice(i, 1); return false; });
};

/** The reasons `mine` is not develop's `was` moved only by NH-403; empty when it is. */
export function nh403MoveProblems(was: string, mine: string): string[] {
  const line = (s: string) => s.split('\n').find((x) => x.startsWith('functions read:')) ?? '';
  const a = COUNTS.exec(line(was));
  const b = COUNTS.exec(line(mine));
  if (!a || !b) return [`a "functions read:" line could not be read (develop: "${line(was)}", here: "${line(mine)}")`];
  const moved: Record<string, number> = {};
  NAMES.forEach((n, i) => { moved[n] = Number(b[i + 1]) - Number(a[i + 1]); });
  const why: string[] = [];
  if (moved['could not judge'] !== NH403_NEW_LINES.length - NH403_GONE_LINES.length) why.push(`could not judge: moved by ${moved['could not judge']}, NH-403 moves it by ${NH403_NEW_LINES.length - NH403_GONE_LINES.length}`);
  if (moved['allowed'] !== moved['calls found']! - NH403_NEW_LINES.length) why.push(`allowed moved by ${moved['allowed']}, calls found by ${moved['calls found']}: every new call but the three unjudged ones must be allowed`);
  for (const n of ['functions read', 'workflows read', 'missing', 'key missing', 'warnings', 'accepted']) if (moved[n] !== 0) why.push(`${n}: moved by ${moved[n]}, NH-403 does not move it`);
  const [w, m] = [detail(was, /^could not judge /), detail(mine, /^could not judge /)];
  const [added, gone] = [minus(m, w), minus(w, m)];
  if (JSON.stringify(added) !== JSON.stringify(NH403_NEW_LINES)) why.push(`the new "could not judge" lines are not exactly the three declared ones: ${JSON.stringify(added)}`);
  if (JSON.stringify(gone) !== JSON.stringify(NH403_GONE_LINES)) why.push(`the "could not judge" lines that went away are not exactly sendPersonRequestEmail's two key lines: ${JSON.stringify(gone)}`);
  for (const re of [/^MISSING\b/, /^KEY MISSING\b/i, /^warning\b/]) {
    if (JSON.stringify(detail(was, re)) !== JSON.stringify(detail(mine, re))) why.push(`the ${re.source} lines differ from develop's`);
  }
  return why;
}

/** nh-448 AC-11 compares every printed line: on NH-403's pull request the lines differ only by the counts line, the section header and the five lines above. */
export function nh403LineProblems(was: string[], mine: string[]): string[] {
  const moving = (l: string) => l.startsWith('functions read:') || /^## could not judge \(\d+\)$/.test(l.trim());
  const [w, m] = [was, mine].map((ls) => ls.filter((l) => !moving(l)).map(squeeze).sort());
  const [added, gone] = [minus(m!, w!), minus(w!, m!)];
  const why: string[] = [];
  if (JSON.stringify(added) !== JSON.stringify(NH403_NEW_LINES)) why.push(`the new lines are not exactly the three declared ones: ${JSON.stringify(added)}`);
  if (JSON.stringify(gone) !== JSON.stringify(NH403_GONE_LINES)) why.push(`the lines that went away are not exactly sendPersonRequestEmail's two key lines: ${JSON.stringify(gone)}`);
  return why;
}
