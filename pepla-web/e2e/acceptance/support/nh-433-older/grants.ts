/**
 * Child locks of nh-433 (NH-433, 22 Dec 2026): the two lines NH-433 adds that older locked IAM checks pinned.
 *
 * NH-433 gives the existing adminUpdateUser role policy (talent-flow-infra/talent-flow-iam.tf, aws_iam_role_policy.admin_update_user)
 * exactly two new lines, and nothing on any other role:
 *  - Allow cognito-idp:ListUsersInGroup on the Naleko pool (the count reads every page of hr_staff);
 *  - Allow dynamodb:Query on the tenants table itself (the count reads each holder's Member rows): no index, no wildcard, no condition.
 * The older checks that refuse any new grant (int-01 AC-16, int-01f AC-8, rec-04 AC-8, rec-07 AC-9, rec-15/15b/15c/15d AC-17, mod-01 AC-8,
 * ten-03 AC-10) leave out exactly these two lines on exactly this one policy, and nothing else. nh-252 AC-5 leaves the block out only when,
 * with exactly these two things taken out, its text is as on develop. nh-433.spec.ts AC-9 and allow/nh-433.json judge the lines themselves.
 *
 * A line is "Allow <action> <resource> <condition>" as the older readers write it (the account id may read as 000000000000 or as
 * ${var.aws_account_id}); a key is "<stack>/<policy label>", "<stack>/aws_iam_role_policy.<label>" or "<file>:<label>".
 */
import { createHash } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { blocks, stripComments } from '../infra-harness';
import { statementsOf } from '../nh-252/text';

const ACCT = '(?:000000000000|\\$\\{var\\.aws_account_id\\})';
const LINES = [
  new RegExp(`^Allow cognito-idp:ListUsersInGroup arn:aws:cognito-idp:af-south-1:${ACCT}:userpool/\\$\\{local\\.tf_naleko_pool_id\\} null$`),
  new RegExp(`^Allow dynamodb:Query arn:aws:dynamodb:af-south-1:${ACCT}:table/\\$\\{local\\.tf_tenants_table\\} null$`),
];
const labelOf = (key: string) => key.split('/').pop()!.split(':').pop()!.replace(/^aws_iam_role_policy\./, '');
const isTalentFlow = (key: string) => key.includes('talent-flow-infra') || key.includes('talent-flow-iam.tf');

/** True only for one of NH-433's two lines, on adminUpdateUser's own policy in talent-flow-infra. */
export function isNh433Grant(line: string, key: string): boolean {
  return LINES.some((re) => re.test(line.trim())) && labelOf(key) === 'admin_update_user' && isTalentFlow(key);
}

/** The one IAM block NH-433 changes, as nh-252.spec.ts AC-5 names it. */
export const NH433_BLOCK = 'talent-flow-infra/aws_iam_role_policy.admin_update_user';
const LIST = '"cognito-idp:ListUsersInGroup"';
const POOL_RES = /Resource="arn:aws:cognito-idp:af-south-1:\$\{var\.aws_account_id\}:userpool\/\$\{local\.tf_naleko_pool_id\}"/;
const TENANTS_RES = /Resource="arn:aws:dynamodb:af-south-1:\$\{var\.aws_account_id\}:table\/\$\{local\.tf_tenants_table\}"/;
const squash = (s: string) => stripComments(s).replace(/\s+/g, '');
function rest(statement: string, parts: (string | RegExp)[]): string | null {
  let s = squash(statement).replace(/^\{|\}$/g, '').replace(/Sid="[^"]*"/, '');
  for (const p of parts) { const before = s; s = s.replace(p, ''); if (s === before) return null; }
  return s.replace(/,/g, '');
}
/** 'members' for a statement that is exactly Allow Query on the tenants table; 'list' for exactly Allow ListUsersInGroup on the pool; else null. */
export function nh433StatementKind(statement: string): 'members' | 'list' | null {
  if (rest(statement, ['Effect="Allow"', 'Action=["dynamodb:Query"]', TENANTS_RES]) === '') return 'members';
  if (rest(statement, ['Effect="Allow"', `Action=[${LIST}]`, POOL_RES]) === '') return 'list';
  return null;
}
function isPoolStatementWithList(statement: string): boolean {
  const s = squash(statement);
  const action = /Action=\[([^\]]*)\]/.exec(s)?.[1];
  if (action === undefined || !action.split(',').includes(LIST)) return false;
  return /Effect="Allow"/.test(s) && POOL_RES.test(s) && !/NotAction|NotResource|Condition|Resource=\[/.test(s);
}
/**
 * The block's text the way nh-252's AC-5 hashes it ("HASH <sha1>"), with NH-433's two things taken out: null unless the block holds the
 * Query-only statement on the tenants table exactly once and ListUsersInGroup on the pool exactly once.
 */
export function nh433BlockWithout(root: string): string | null {
  const dir = join(root, 'talent-flow-infra');
  const files = readdirSync(dir).filter((f) => f.endsWith('.tf')).sort().map((f) => join(dir, f));
  const found = blocks(files, 'resource').filter((x) => x.labels[0] === 'aws_iam_role_policy' && x.labels[1] === 'admin_update_user');
  if (found.length !== 1) return null;
  const b = found[0]!;
  if (squash(b.raw).split(LIST).length !== 2) return null;
  const all = statementsOf(b.raw);
  const members = all.filter((s) => nh433StatementKind(s) === 'members');
  const ownList = all.filter((s) => nh433StatementKind(s) === 'list');
  const inPool = all.filter((s) => nh433StatementKind(s) === null && isPoolStatementWithList(s));
  if (members.length !== 1 || ownList.length + inPool.length !== 1) return null;
  let text = stripComments(b.raw);
  for (const s of [...members, ...ownList]) text = text.replace(s, '');
  let sq = text.replace(/\s+/g, '').replace(/,{2,}/g, ',').replace(/\[,/g, '[');
  if (inPool.length === 1) {
    const before = sq;
    sq = sq.includes(`${LIST},`) ? sq.replace(`${LIST},`, '') : sq.replace(`,${LIST}`, '');
    if (sq === before) return null;
  }
  return `HASH ${createHash('sha1').update(sq).digest('hex')}`;
}
