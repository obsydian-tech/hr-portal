/**
 * Child locks of NH-403 (MT-02 step C, 27 Dec 2026): what NH-403 adds that older locked tests pinned. It gives two roles one more right each
 * on the company list and puts both on the PII key's read list (spec section 6): cognito_email_sender may Query a sign-in's own rows (USER#)
 * and GetItem a company card (TENANT#); send_person_request_email may GetItem a company card. nh-403.spec.ts AC-9 judges every line and
 * allow/nh-403.json declares them; the older checks leave out exactly these lines on exactly these roles, so a widened, renamed or extra
 * line still counts.
 */
const keys = (k: string): string => `{"ForAllValues:StringLike":{"dynamodb:LeadingKeys":["${k}"]}}`;
const LIST = 'aws_dynamodb_table.tenants.arn';
/** The new lines by role label, as `pins.mjs iam` and rec-04/iam's policyLines print them. */
export const NH403_LINES: Record<string, string[]> = {
  cognito_email_sender: [`Allow dynamodb:GetItem ${LIST} ${keys('TENANT#*')}`, `Allow dynamodb:Query ${LIST} ${keys('USER#*')}`],
  send_person_request_email: [`Allow dynamodb:GetItem ${LIST} ${keys('TENANT#*')}`],
};
/** True only for one of NH-403's lines on that line's own role. `key` is the label, or "<stack>/<label>", or an owner that ends in ".<label>". */
export const isNh403Grant = (line: string, key: string): boolean => (NH403_LINES[/([\w-]+)$/.exec(key)?.[1] ?? ''] ?? []).includes(line.trim());
/** The same for a reader that holds a statement as data (Action, Resource, Condition). */
export function isNh403Statement(label: string, action: string, resources: string[], condition: unknown): boolean {
  return resources.length === 1 && isNh403Grant(`Allow ${action} ${resources[0]} ${JSON.stringify(condition ?? null)}`, label);
}
/** The two entries NH-403 adds to the PII key's read list. */
export const NH403_KMS_READERS = ['aws_iam_role.cognito_email_sender.arn', 'aws_iam_role.send_person_request_email.arn'];
export const isNh403KmsEntry = (entry: string): boolean => NH403_KMS_READERS.includes(entry.replace(/["\s]/g, ''));
/** infra/kms.tf with those two read-list lines (and the comment lines directly above each) taken out once each. */
export const withoutNh403KmsLines = (text: string): string =>
  text
    .replace(/(?:^[ \t]*#[^\n]*\n)*^[ \t]*aws_iam_role\.cognito_email_sender\.arn,[ \t]*\n/m, '')
    .replace(/(?:^[ \t]*#[^\n]*\n)*^[ \t]*aws_iam_role\.send_person_request_email\.arn,[ \t]*\n/m, '');
/** One new setting on the change request function. */
export const NH403_SETTING = 'TENANTS_TABLE';
/**
 * Terraform text with the one "USER#*" in the password code role's own policy block (its Query's LeadingKeys, so it can find the sign-in's
 * company) taken out once, for ten-01 AC-1, which asks that no Terraform writes a Member row by looking for USER#. Any other USER# still counts.
 */
export const withoutNh403MemberKey = (text: string): string => {
  const start = text.search(/resource\s+"aws_iam_role_policy"\s+"cognito_email_sender"\s*\{/);
  if (start < 0) return text;
  const next = text.slice(start + 1).search(/^resource\s+"/m);
  const end = next < 0 ? text.length : start + 1 + next;
  return text.slice(0, start) + text.slice(start, end).replace(/(\{\s*"dynamodb:LeadingKeys"\s*=\s*\[)"USER#\*"\]/, '$1]') + text.slice(end);
};
