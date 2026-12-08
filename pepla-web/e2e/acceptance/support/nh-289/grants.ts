/**
 * Child lock nh-289.1 (NH-289, REC-06.2 leftovers): what NH-289 adds that older locked tests pinned.
 *
 * NH-289 gives the existing resendInvite role (infra/resend_invite) one more statement, so "send the invite again" can write the new sign-in as the
 * owner of an employees row that has none: Allow dynamodb:UpdateItem on the employees table itself, no condition, no index, no wildcard. The IAM checks
 * that refuse any new grant on that role leave out exactly this one line on exactly this one role, by its exact text (the address as the IAM readers
 * resolve it, or the table's own reference), and nothing else. nh-289.spec.ts AC-8 judges the statement itself (one action, one resource, no condition,
 * StartExecution kept, nothing else in infra/ changes, kms.tf byte for byte).
 */
export const NH289_LINES = [
  'Allow dynamodb:UpdateItem arn:aws:dynamodb:af-south-1:000000000000:table/employees null',
  'Allow dynamodb:UpdateItem aws_dynamodb_table.employees.arn null',
];
const NH289_RESOURCES = ['arn:aws:dynamodb:af-south-1:000000000000:table/employees', 'aws_dynamodb_table.employees.arn'];
/** True only for NH-289's one line on resendInvite's role, by its exact text. `key` is "<stack>/<label>" as the IAM readers write it. */
export const isNh289Grant = (line: string, key: string) => /(^|\/)resend_invite$/.test(key) && NH289_LINES.includes(line);
/** The same, for onb-18's reader, which holds action and resource apart. */
export const isNh289Row = (fn: string, action: string, resource: string) =>
  fn === 'resendInvite' && action === 'dynamodb:UpdateItem' && NH289_RESOURCES.includes(resource);
