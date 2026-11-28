/**
 * Child lock rec-09.2 (REC-09 key line, NH-243): the one role that may join the PII key's read list.
 * REC-09's drafts Lambda (manageDrafts) asks lambda/shared/modules.mjs whether Recruitment is on: one GetItem on the tenants table, which the PII key
 * encrypts, so its role must be on module kms_pii's dynamodb_read_role_arns (decrypt only, through DynamoDB). The role is made in talent-flow-infra by the
 * REC-09 merge, so the key names it one merge later. Written exactly as infra/kms.tf names roles of that stack: a quoted ARN, the account variable, the
 * /talent-flow/ role path. rec-09-kms.spec.ts pins where it goes and that it is there once; the older tests only make room, at most once.
 */
export const MANAGE_DRAFTS_ARN = '"arn:aws:iam::${var.aws_account_id}:role/talent-flow/talent-flow-role-manageDrafts"';

/** Removes the first copy of `entry` from a list of entries; a second copy stays, so the caller's equality check still fails. */
export const withoutOnce = (entries: readonly string[], entry: string): string[] => {
  const i = entries.indexOf(entry);
  return i < 0 ? [...entries] : [...entries.slice(0, i), ...entries.slice(i + 1)];
};

/**
 * infra/kms.tf with the manageDrafts line taken out once, and the comment line straight above it if there is one. A second copy of the line, a
 * different role, or any other change leaves a difference, so a byte-for-byte check of the result still fails.
 */
export const withoutManageDraftsLine = (text: string): string => {
  const lines = text.split('\n');
  const i = lines.findIndex((l) => l.trim().replace(/,$/, '') === MANAGE_DRAFTS_ARN);
  if (i < 0) return text;
  const from = i > 0 && /^\s*#/.test(lines[i - 1]!) ? i - 1 : i;
  return [...lines.slice(0, from), ...lines.slice(i + 1)].join('\n');
};
