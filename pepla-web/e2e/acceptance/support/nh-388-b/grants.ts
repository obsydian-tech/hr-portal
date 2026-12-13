/**
 * Child lock of nh-388-b (NH-388 step B): what step B adds that older locked tests pinned.
 *
 * Step B gives five existing roles (createEmployee, lookupInvite, getMyStart, recordConsent, resendInvite) one more line each, so they can
 * read the company's name from its company card: Allow dynamodb:GetItem on the tenants table itself, no condition, no index, no wildcard.
 * The IAM checks that refuse any new grant on those roles leave out exactly this one line on exactly these five roles, by its exact text
 * (the table's own reference, or its address as an IAM reader resolves it), and nothing else. nh-388-b.spec.ts AC-B9 judges the lines
 * themselves (five, declared in allow/nh-388-b.json, kms.tf unchanged).
 */
const ROLES = /(^|\/)(create_employee|lookup_invite|get_my_start|record_consent|resend_invite)$/;
const FNS = ['createEmployee', 'lookupInvite', 'getMyStart', 'recordConsent', 'resendInvite'];
const RESOURCE = /^(aws_dynamodb_table\.tenants\.arn|arn:aws:dynamodb:[^ :]+:[^ :]+:table\/[\w${}.-]*tenants)$/;
/** True only for step B's one line on one of the five roles. `key` is "<stack>/<label>" (or the label) as the IAM readers write it. */
export const isNh388bGrant = (line: string, key: string): boolean => {
  const m = /^Allow dynamodb:GetItem (\S+)(?: null)?$/.exec(line.trim());
  return ROLES.test(key) && !!m && RESOURCE.test(m[1]!);
};
/** The same, for readers that hold the function, action and resource apart. */
export const isNh388bRow = (fn: string, action: string, resource: string): boolean =>
  (FNS.includes(fn) || ROLES.test(fn)) && action === 'dynamodb:GetItem' && RESOURCE.test(resource);
/** The same, for readers that list a function's lines as "Allow <action> <resource>[ null]". */
export const isNh388bLine = (fn: string, line: string): boolean => {
  const m = /^Allow (\S+) (\S+)(?: null)?$/.exec(line.trim());
  return !!m && isNh388bRow(fn, m[1]!, m[2]!);
};
/** The same, for readers that name the role by its Terraform label only (create_employee, ...). */
export const isNh388bLabel = (label: string): boolean => ROLES.test(label);
