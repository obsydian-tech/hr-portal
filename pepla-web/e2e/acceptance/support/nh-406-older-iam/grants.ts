/**
 * Child locks int-01f.4, rec-15.5 and rec-02.7 (NH-406): the two lines NH-406 adds that three older IAM checks pinned.
 *
 * NH-406 gives the existing adminCreateUser role policy (talent-flow-infra/talent-flow-iam.tf, aws_iam_role_policy.admin_create_user)
 * exactly two new lines, and nothing on any other role:
 *  - Allow cognito-idp:AdminDeleteUser on the Naleko pool (the function deletes the sign-in it has just made when the Member row fails);
 *  - Allow dynamodb:PutItem on the tenants table itself (the new sign-in's Member row): no index, no wildcard, no condition.
 * int-01f.spec.ts AC-8 ("no new grant"), rec-15.spec.ts AC-17 ("no new grant") and rec-02.spec.ts AC-11 ("no new write grant") leave out
 * exactly these two lines on exactly this one role, and only while the role holds each of them exactly once and both together.
 * Any other new line (another action, a wildcard, another table or pool, a condition) and any change to another role still fail there.
 * nh-406.spec.ts AC-8, allow/nh-406.json and nh-252.spec.ts AC-5 (child lock nh-252.12) judge the block itself.
 *
 * A line is "Allow <action> <resource> <condition>" as policyLines() in support/rec-04 and support/rec-02 writes it (the account id reads as
 * 000000000000); a key is "<stack>/<policy label>" (int-01f, rec-02) or "<stack>/<role resource>" (rec-15).
 */
type Policy = { role: string; stack: string; pairs?: string[]; squash?: string };

/** The one IAM policy NH-406 changes. */
export const NH406_POLICY = 'talent-flow-infra/admin_create_user';
export const NH406_LINES = [
  'Allow cognito-idp:AdminDeleteUser arn:aws:cognito-idp:af-south-1:000000000000:userpool/${local.tf_naleko_pool_id} null',
  'Allow dynamodb:PutItem arn:aws:dynamodb:af-south-1:000000000000:table/${local.tf_tenants_table} null',
];

/**
 * True only for one of NH-406's two lines, judged on adminCreateUser's own policy (by policy key or by its role), and only while every policy
 * of that role together holds each of the two lines exactly once and adminCreateUser's own policy holds both. `all` is policyLines().
 */
export function isNh406Grant(line: string, key: string, all: Record<string, Policy>): boolean {
  if (!NH406_LINES.includes(line)) return false;
  const own = all[NH406_POLICY];
  if (!own?.pairs) return false;
  if (key !== NH406_POLICY && key !== `${own.stack}/${own.role}`) return false;
  const sameRole = Object.values(all).filter((p) => p.stack === own.stack && p.role === own.role);
  if (sameRole.some((p) => !p.pairs)) return false;
  const lines = sameRole.flatMap((p) => p.pairs!);
  return NH406_LINES.every((l) => own.pairs!.includes(l) && lines.filter((x) => x === l).length === 1);
}
