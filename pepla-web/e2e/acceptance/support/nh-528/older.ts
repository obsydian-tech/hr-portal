import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO } from '../infra-harness';
import { policyLines } from '../rec-04/iam';
import { RULES, normal, secretArn } from './rules.mjs';

/**
 * Child lock nh-528.1 (31 Dec 2026, PH-08): what the older permission-check tests (nh-384 AC-10, nh-436-a AC-A6, nh-448 AC-11) allow on the pull
 * request that brings the iPhone alerts in. One new function, sendPhoneAlert: its look at a sign-in can be judged and is allowed; its reads and
 * writes of tables cannot (the check does not read the conditions or the key on its role), nor can its read of the secret, which Terraform does not
 * make. Only such lines may be new, and nothing may go away or move besides. The exact lines are held by allow/nh-528.json.
 * Second part (below): what the older tests that list every role, policy or AWS part leave out.
 */
const exists = (root: string, commit: string, path: string): boolean => {
  try { execFileSync('git', ['cat-file', '-e', `${commit}:${path}`], { cwd: root, stdio: 'pipe' }); return true; } catch { return false; }
};
const SPEC = 'pepla-web/e2e/acceptance/nh-528.spec.ts';
/** True on the pull request that brings NH-528's tests in (the base does not have them yet, this tree does). */
export const nh528Landing = (root: string, base: string): boolean => !exists(root, base, SPEC) && exists(root, 'HEAD', SPEC);

const COUNTS = /^functions read: (\d+), workflows read: (\d+), calls found: (\d+), allowed: (\d+), missing: (\d+), key missing: (\d+), could not judge: (\d+), warnings: (\d+), accepted: (\d+)$/;
const NAMES = ['functions read', 'workflows read', 'calls found', 'allowed', 'missing', 'key missing', 'could not judge', 'warnings', 'accepted'];
const REASONS = ['a condition on the statement is not understood', 'key module.kms_pii.aws_kms_key.this: role statement on the key not fully readable'];
const PHONES = 'table/naleko-people-dev-phones';
const TABLE_CALLS = ['GetItem table/employees', 'GetItem table/documents', 'GetItem table/naleko-people-dev-tenants', `Query ${PHONES}/index/by_person`, `GetItem ${PHONES}`, `PutItem ${PHONES}`, `DeleteItem ${PHONES}`];
const KNOWN = [
  ...TABLE_CALLS.flatMap((c) => REASONS.map((why) => `could not judge sendPhoneAlert dynamodb:${c} ${why}`)),
  'could not judge sendPhoneAlert dynamodb:Query - name not readable', // lambda/shared/membership.mjs
  'could not judge sendPhoneAlert secretsmanager:GetSecretValue secret/naleko/phones/apple-push-key no such secret in the setup files',
].sort();
const minus = (xs: string[], ys: string[]): string[] => {
  const rest = [...ys];
  return xs.filter((x) => { const i = rest.indexOf(x); if (i < 0) return true; rest.splice(i, 1); return false; });
};

/** Every reason the check's output `mine` is not the start's `was` moved by NH-528 alone; empty when it is. */
export function nh528MoveProblems(was: string, mine: string): string[] {
  const line = (s: string) => s.split('\n').find((x) => x.startsWith('functions read:')) ?? '';
  const [a, b] = [COUNTS.exec(line(was)), COUNTS.exec(line(mine))];
  if (!a || !b) return [`a "functions read:" line could not be read (start: "${line(was)}", here: "${line(mine)}")`];
  const why: string[] = [];
  const want: Record<string, number> = { 'functions read': 1, 'calls found': 10, allowed: 1, 'could not judge': KNOWN.length };
  NAMES.forEach((n, i) => { const by = Number(b[i + 1]) - Number(a[i + 1]); if (by !== (want[n] ?? 0)) why.push(`${n}: moved by ${by}, this card moves it by ${want[n] ?? 0}`); });
  const moving = (l: string) => l.startsWith('functions read:') || /^## could not judge \(\d+\)$/.test(l.trim());
  const [w, m] = [was, mine].map((s) => s.split('\n').filter((l) => l.trim() && !moving(l)).map((l) => l.replace(/(\.m?[jt]s):\d+\)/g, '$1)').replace(/\s+/g, ' ').trim())) as [string[], string[]];
  const gone = minus(w, m);
  if (gone.length) why.push(`lines that went away: ${JSON.stringify(gone)}`);
  const added = minus(m, w).map((l) => l.replace(/ \(lambda\/[^)]*\)$/, '')).sort();
  if (JSON.stringify(added) !== JSON.stringify(KNOWN)) why.push(`new lines: too many ${JSON.stringify(minus(added, KNOWN))}, missing ${JSON.stringify(minus(KNOWN, added))}`);
  return why;
}

// ---------------------------------------------------------------- what the older tests that list every role, policy or AWS part leave out

/** The policy as this card's own test (AC-18) compares it: the statements may be written another way, the rights may not differ. */
const WHOLE = JSON.stringify(normal(RULES as any));
/** True only for sendPhoneAlert's own policy while it holds exactly the rights of support/nh-528/rules.mjs: none missing, none extra. */
export const isNh528Policy = (key: string, pairs: string[] | undefined): boolean => {
  if (key.replace(/^infra\//, '') !== 'send_phone_alert' || !pairs?.length) return false;
  try {
    const have = pairs.map((p) => {
      const m = /^Allow (\S+) (\S+) (.*)$/.exec(p.replaceAll('arn:aws:logs:af-south-1:000000000000:', 'arn:aws:logs:${var.aws_region}:${var.aws_account_id}:').replaceAll('arn:aws:secretsmanager:af-south-1:000000000000:', secretArn('').replace(/secret:$/, '')).replaceAll('dynamodb.af-south-1.', 'dynamodb.${var.aws_region}.'))!;
      return { action: m[1], resource: m[2], cond: JSON.parse(m[3]!) };
    });
    return JSON.stringify(normal(have as any)) === WHOLE;
  } catch { return false; } // a line that is not a plain "Allow action resource locks" is not this card's
};
/** The same for the role, read from the Terraform. */
export const isNh528RoleExact = (key: string): boolean => { const p = policyLines()['infra/send_phone_alert']; return /^(infra\/)?send_phone_alert$/.test(key) && p?.role === 'send_phone_alert' && isNh528Policy('send_phone_alert', p.pairs); };
/** The address of the role or its own policy, only while the policy is exact (nh-252 AC-5). */
export const isNh528Iam = (address: string): boolean => /^(infra\/)?aws_iam_role(_policy)?\.send_phone_alert$/.test(address) && isNh528RoleExact('send_phone_alert');
/** This card's nine Terraform parts, by exact type and label (chat-15 AC-12, an add-only check); AC-18 judges them. */
const PARTS = ['aws_cloudwatch_log_group.send_phone_alert', 'aws_iam_role.send_phone_alert', 'aws_iam_role_policy.send_phone_alert', 'aws_lambda_function.send_phone_alert', 'aws_cloudwatch_event_rule.phone_alert',
  'aws_cloudwatch_event_target.phone_alert', 'aws_lambda_permission.phone_alert', 'aws_lambda_function_event_invoke_config.send_phone_alert', 'aws_cloudwatch_metric_alarm.send_phone_alert_errors'];
export const isNh528Resource = (address: string): boolean => address.startsWith('infra/') && PARTS.includes(address.slice('infra/'.length));
/** Terraform text with the one "USER#*" of sendPhoneAlert's own policy (its Query on Member rows) taken out once, for ten-01 AC-1; any other USER# still counts. */
export const withoutNh528MemberKey = (text: string): string => {
  const start = text.search(/resource\s+"aws_iam_role_policy"\s+"send_phone_alert"\s*\{/);
  if (start < 0) return text;
  const next = text.slice(start + 1).search(/^resource\s+"/m);
  const end = next < 0 ? text.length : start + 1 + next;
  return text.slice(0, start) + text.slice(start, end).replace(/("dynamodb:LeadingKeys"\s*=\s*\[?\s*)"USER#\*"/, '$1') + text.slice(end);
};
/** The file of this card that may import the AI guard, and only its test-address check (isRobotEmail), as createEmployee does; rec-10 AC-8. */
export const isNh528RobotCheck = (file: string): boolean => {
  if (file !== 'lambda/sendPhoneAlert/index.mjs') return false;
  const taken = [...readFileSync(join(REPO, file), 'utf8').matchAll(/import\s+([^;]*?)\s+from\s+['"][^'"]*ai-guard(?:\.mjs)?['"]/g)].map((m) => m[1]!.replace(/\s+/g, ''));
  return taken.length === 1 && /^\{isRobotEmail,?\}$/.test(taken[0]!);
};
