/**
 * Child lock nh-302.1 (NH-302 step A, the decider line): what NH-302 adds that older locked tests pinned.
 *
 * NH-302 gives the existing submitVote role (talent-flow-infra/talent-flow-iam.tf, aws_iam_role_policy.submit_vote) exactly the two lines
 * scheduleInterview's role already holds for people's names (REC-15 step D, support/rec-15d.1/grants.ts): Allow cognito-idp:AdminGetUser on
 * the Naleko pool, and Allow dynamodb:Query on the tenants table itself (Member rows). No index, no wildcard, no condition, nothing on any other
 * role. The IAM checks that refuse any new grant on that role leave out exactly these two lines on exactly this one role, and nothing else.
 * nh-302.spec.ts AC-8 judges the statements themselves (today's files and the change's own diff).
 *
 * A line is "Allow <action> <resource> <condition>" as policyLines() in support/rec-04 writes it; a key is "<stack>/<policy label>" or the
 * policy label alone, as the IAM readers write it.
 */
const TF_POOL = String.raw`arn:aws:cognito-idp:af-south-1:[^:\s]+:userpool\/\$\{(local\.tf_naleko_pool_id|var\.naleko_pool_id)\}`;
const TF_TENANTS = String.raw`arn:aws:dynamodb:af-south-1:[^:\s]+:table\/(\$\{local\.tf_tenants_table\}|naleko-people-\$\{var\.environment\}-tenants)`;
export const NH302_LINES = [
  new RegExp(String.raw`^Allow cognito-idp:AdminGetUser ${TF_POOL} null$`),
  new RegExp(String.raw`^Allow dynamodb:Query ${TF_TENANTS} null$`),
];
/** True only for NH-302's two lines on submitVote's role policy. */
export const isNh302Grant = (line: string, key: string): boolean => /(^|\/)submit_vote$/.test(key) && NH302_LINES.some((re) => re.test(line));
/** The same, for readers that hold the function, action and resource apart. */
export const isNh302Row = (fn: string, action: string, resource: string): boolean =>
  fn === 'submitVote' && NH302_LINES.some((re) => re.test(`Allow ${action} ${resource} null`));
/** The two settings NH-302 adds to the submitVote function, with scheduleInterview's values. */
export const NH302_SETTINGS: Record<string, string> = { COGNITO_POOL_ID: 'local.tf_naleko_pool_id', LEGACY_TENANT_ID: 'var.roles_legacy_tenant_id' };

// ---------------------------------------------------------------- NH-252 AC-5 (child lock nh-302.1)

import { createHash } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { blocks, stripComments } from '../infra-harness';
import { statementsOf } from '../nh-252/text';

/** The one IAM block NH-302 changes, as nh-252.spec.ts AC-5 names it. */
export const NH302_BLOCK = 'talent-flow-infra/aws_iam_role_policy.submit_vote';
const POOL_RES = /Resource="arn:aws:cognito-idp:af-south-1:\$\{var\.aws_account_id\}:userpool\/\$\{local\.tf_naleko_pool_id\}"/;
const TENANTS_RES = /Resource="arn:aws:dynamodb:af-south-1:\$\{var\.aws_account_id\}:table\/\$\{local\.tf_tenants_table\}"/;
/** 'pool' or 'members' for a statement that is exactly Allow AdminGetUser on the pool, or Allow Query on the tenants table (any Sid, any comment, any order); else null. */
export function nh302StatementKind(statement: string): 'pool' | 'members' | null {
  const t = stripComments(statement).replace(/\s+/g, '').replace(/^\{|\}$/g, '').replace(/Sid="[^"]*"/, '');
  const rest = (parts: (string | RegExp)[]) => {
    let s = t;
    for (const p of parts) { const before = s; s = s.replace(p, ''); if (s === before) return null; }
    return s.replace(/,/g, '');
  };
  if (rest(['Effect="Allow"', 'Action=["cognito-idp:AdminGetUser"]', POOL_RES]) === '') return 'pool';
  if (rest(['Effect="Allow"', 'Action=["dynamodb:Query"]', TENANTS_RES]) === '') return 'members';
  return null;
}
/**
 * The block's text the way nh-252's AC-5 hashes it ("HASH <sha1>"), with NH-302's two statements taken out: null unless the block holds
 * exactly one of each. AC-5 leaves the block out only when this equals its develop baseline, so any other change to the block still fails there.
 */
export function nh302BlockWithout(root: string): string | null {
  const dir = join(root, 'talent-flow-infra');
  const files = readdirSync(dir).filter((f) => f.endsWith('.tf')).sort().map((f) => join(dir, f));
  const b = blocks(files, 'resource').find((x) => x.labels[0] === 'aws_iam_role_policy' && x.labels[1] === 'submit_vote');
  if (!b) return null;
  const all = statementsOf(b.raw);
  const pool = all.filter((s) => nh302StatementKind(s) === 'pool');
  const members = all.filter((s) => nh302StatementKind(s) === 'members');
  if (pool.length !== 1 || members.length !== 1) return null;
  let text = stripComments(b.raw);
  for (const s of [...pool, ...members]) text = text.replace(s, '');
  const sq = text.replace(/\s+/g, '').replace(/,{2,}/g, ',');
  return `HASH ${createHash('sha1').update(sq).digest('hex')}`;
}
