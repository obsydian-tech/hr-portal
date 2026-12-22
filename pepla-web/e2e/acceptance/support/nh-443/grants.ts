/**
 * Child locks of nh-443 (NH-443, NH-433 follow-up F-2): the card adds one line, and the comment line above it, to the PII key's read list
 * (infra/kms.tf dynamodb_read_role_arns), right after the adminCreateUser line: the adminUpdateUser role, by ARN, so its NH-433 Query on the
 * Member rows of the encrypted tenants table can decrypt through DynamoDB. Nothing else changes. nh-443.spec.ts judges the line itself and
 * allow/nh-443.json declares it; the older checks below leave out exactly this one entry, by exact text, and nothing else, so a renamed,
 * widened or extra entry still counts against the older check.
 */
/** The adminUpdateUser role's ARN as kms.tf names it in dynamodb_read_role_arns. */
export const NH443_KMS_READER = '"arn:aws:iam::${var.aws_account_id}:role/talent-flow/talent-flow-role-adminUpdateUser"';
/** The role's function name, for older checks that name the TalentFlow readers one by one. */
export const NH443_FUNCTION = 'adminUpdateUser';
/** True for that one entry, however a reader squashes it (quotes and spaces aside). */
export const isNh443KmsEntry = (entry: string): boolean => entry.replace(/["\s]/g, '') === NH443_KMS_READER.replace(/["\s]/g, '');
/** infra/kms.tf with the adminUpdateUser read-list line (and the comment lines directly above it) taken out once, for older checks that hash the file. */
export const withoutNh443KmsLine = (text: string): string =>
  text.replace(/(?:^[ \t]*#[^\n]*\n)*^[ \t]*"arn:aws:iam::\$\{var\.aws_account_id\}:role\/talent-flow\/talent-flow-role-adminUpdateUser",[ \t]*\n/m, '');
