/**
 * Child locks of NH-395 step A (cards/nh-395.md): what NH-395 adds that older locked tests pinned.
 *
 * NH-395 gives FIVE existing roles one line each, `Allow dynamodb:GetItem` on the company list (D-395.1, D-395.3, D-395.9, T-395.5):
 * tenantPreToken (policy label tenant_pre_token), redeemInvite (redeem_invite), sendNotificationEmail (send_notification_email) and
 * notifyHiringManagerOnHire (notify_hiring_manager_on_hire) in infra/, and the TalentFlow pre-token trigger (pre_token_tenants) in talent-flow-infra/.
 * Nothing else: no other action, table, role or condition, no wildcard. The older checks that refuse any new grant leave out exactly these
 * lines on exactly these policies, and nothing else. nh-395.spec.ts AC-11 judges the lines themselves (exactly five, nothing lost).
 * sendNotificationEmail's role also joins the PII key's read list (dynamodb_read_role_arns in infra/kms.tf), once.
 *
 * A line is "Allow <action> <resource> <condition>" as the older readers write it; a key is "<stack>/<policy label>" or the label alone.
 * The TalentFlow resource may be read raw (`${var.aws_account_id}`, `${local.tf_tenants_table}`) or with the account filled in.
 */
export const NH395_INFRA_LABELS = ['tenant_pre_token', 'redeem_invite', 'send_notification_email', 'notify_hiring_manager_on_hire'] as const;
export const NH395_TF_LABEL = 'pre_token_tenants';
/** Older readers key the TalentFlow line by its policy (pre_token_tenants) or by the role it sits on (pre_token_trigger). */
const NH395_TF_KEYS = [NH395_TF_LABEL, 'pre_token_trigger'];
const INFRA_RES = /^aws_dynamodb_table\.tenants\.arn$/;
const TF_RES = /^arn:aws:dynamodb:af-south-1:(\$\{var\.aws_account_id\}|\$<var\.aws_account_id>|\d{12}):table\/(\$\{local\.tf_tenants_table\}|\$<local\.tf_tenants_table>)$/;
const FN_LABEL: Record<string, string> = { tenantPreToken: 'tenant_pre_token', redeemInvite: 'redeem_invite', sendNotificationEmail: 'send_notification_email', notifyHiringManagerOnHire: 'notify_hiring_manager_on_hire', talentFlowPreTokenTrigger: 'pre_token_tenants' };
/** The policy label of a key: "<stack>/<label>", "<file>:<label>", the label, or the function's name. */
const labelOf = (key: string) => { const l = key.split('/').pop()!.split(':').pop()!; return FN_LABEL[l] ?? l; };
const stackOf = (key: string) => (key.includes('talent-flow-infra') ? 'talent-flow-infra' : key.includes('/') || key.includes(':') ? 'infra' : '');

/** True only for one of NH-395's five GetItem lines, on its own policy. */
export function isNh395Grant(line: string, key: string): boolean {
  const m = /^Allow dynamodb:GetItem (\S+) null$/.exec(line.trim());
  if (!m) return false;
  const label = labelOf(key);
  const stack = stackOf(key);
  if ((NH395_INFRA_LABELS as readonly string[]).includes(label) && stack !== 'talent-flow-infra') return INFRA_RES.test(m[1]!);
  if (NH395_TF_KEYS.includes(label) && stack !== 'infra') return TF_RES.test(m[1]!);
  return false;
}
/** The same, for readers that hold the role (or the function's name), the action and the resource apart. */
export function isNh395Row(role: string, action: string, resource: string): boolean {
  return isNh395Grant(`Allow ${action} ${resource} null`, role);
}

/** sendNotificationEmail's role on the PII key's read list (whitespace and quotes aside). */
export const NH395_KMS_READER = 'aws_iam_role.send_notification_email.arn';
export const isNh395KmsEntry = (entry: string): boolean => entry.replace(/["\s]/g, '') === NH395_KMS_READER;

/** infra/kms.tf with sendNotificationEmail's read-list line (and the comment lines right above it) taken out once. */
export const withoutNh395KmsLine = (text: string): string =>
  text.replace(/(?:^[ \t]*#[^\n]*\n)*^[ \t]*aws_iam_role\.send_notification_email\.arn,[ \t]*\n/m, '');
