/**
 * Child lock nh-252.12 (NH-406): what NH-406 adds that nh-252.spec.ts AC-5 pinned.
 *
 * nh-252 AC-5 hashes every IAM block of talent-flow-infra/talent-flow-iam.tf and wants each one exactly as on develop fee10cc. NH-406 adds two
 * things to one of them, the adminCreateUser role policy (aws_iam_role_policy.admin_create_user), and to nothing else:
 *  - Allow cognito-idp:AdminDeleteUser on the Naleko pool (the function may delete the sign-in it has just made when the Member row fails),
 *    either as one more action in the block's existing statement on the pool, or as its own statement;
 *  - Allow dynamodb:PutItem on the tenants table itself (the new sign-in's Member row): one statement, any Sid, no index, no condition.
 * AC-5 leaves the block out only when, with exactly these two things taken out, its text is exactly as on develop. A wildcard, another action,
 * another resource, a condition, a second copy, anything removed, or any change to another role still fails there. nh-406.spec.ts AC-8 and
 * allow/nh-406.json judge the two lines themselves.
 */
import { createHash } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { blocks, stripComments } from '../infra-harness';
import { statementsOf } from '../nh-252/text';

/** The one IAM block NH-406 changes, as nh-252.spec.ts AC-5 names it. */
export const NH406_BLOCK = 'talent-flow-infra/aws_iam_role_policy.admin_create_user';
const DELETE = '"cognito-idp:AdminDeleteUser"';
const POOL_RES = /Resource="arn:aws:cognito-idp:af-south-1:\$\{var\.aws_account_id\}:userpool\/\$\{local\.tf_naleko_pool_id\}"/;
const TENANTS_RES = /Resource="arn:aws:dynamodb:af-south-1:\$\{var\.aws_account_id\}:table\/\$\{local\.tf_tenants_table\}"/;
const squash = (s: string) => stripComments(s).replace(/\s+/g, '');

/** What is left of a statement once each part is taken out (commas aside), or null when a part is missing. Sid is free. */
function rest(statement: string, parts: (string | RegExp)[]): string | null {
  let s = squash(statement).replace(/^\{|\}$/g, '').replace(/Sid="[^"]*"/, '');
  for (const p of parts) { const before = s; s = s.replace(p, ''); if (s === before) return null; }
  return s.replace(/,/g, '');
}
/** 'members' for a statement that is exactly Allow PutItem on the tenants table; 'delete' for exactly Allow AdminDeleteUser on the pool; else null. */
export function nh406StatementKind(statement: string): 'members' | 'delete' | null {
  if (rest(statement, ['Effect="Allow"', 'Action=["dynamodb:PutItem"]', TENANTS_RES]) === '') return 'members';
  if (rest(statement, ['Effect="Allow"', `Action=[${DELETE}]`, POOL_RES]) === '') return 'delete';
  return null;
}
/** True for a statement that is Allow, on the pool alone (one resource, no Not*, no condition) and lists AdminDeleteUser among its actions. */
function isPoolStatementWithDelete(statement: string): boolean {
  const s = squash(statement);
  const action = /Action=\[([^\]]*)\]/.exec(s)?.[1];
  if (action === undefined || !action.split(',').includes(DELETE)) return false;
  return /Effect="Allow"/.test(s) && POOL_RES.test(s) && !/NotAction|NotResource|Condition|Resource=\[/.test(s);
}

/**
 * The block's text the way nh-252's AC-5 hashes it ("HASH <sha1>"), with NH-406's two things taken out: null unless the block holds the
 * Member-row statement exactly once and AdminDeleteUser on the pool exactly once. AC-5 leaves the block out only when this equals its
 * develop baseline.
 */
export function nh406BlockWithout(root: string): string | null {
  const dir = join(root, 'talent-flow-infra');
  const files = readdirSync(dir).filter((f) => f.endsWith('.tf')).sort().map((f) => join(dir, f));
  const found = blocks(files, 'resource').filter((x) => x.labels[0] === 'aws_iam_role_policy' && x.labels[1] === 'admin_create_user');
  if (found.length !== 1) return null;
  const b = found[0]!;
  if (squash(b.raw).split(DELETE).length !== 2) return null; // AdminDeleteUser named exactly once in the whole block
  const all = statementsOf(b.raw);
  const members = all.filter((s) => nh406StatementKind(s) === 'members');
  const ownDelete = all.filter((s) => nh406StatementKind(s) === 'delete');
  const inPool = all.filter((s) => nh406StatementKind(s) === null && isPoolStatementWithDelete(s));
  if (members.length !== 1 || ownDelete.length + inPool.length !== 1) return null;
  let text = stripComments(b.raw);
  for (const s of [...members, ...ownDelete]) text = text.replace(s, '');
  let sq = text.replace(/\s+/g, '').replace(/,{2,}/g, ',').replace(/\[,/g, '['); // a statement taken out first in the list leaves no comma
  if (inPool.length === 1) {
    // Take the one action out of the pool statement's list, with the comma after it (or before it, when it is last with none after).
    const before = sq;
    sq = sq.includes(`${DELETE},`) ? sq.replace(`${DELETE},`, '') : sq.replace(`,${DELETE}`, '');
    if (sq === before) return null;
  }
  return `HASH ${createHash('sha1').update(sq).digest('hex')}`;
}
