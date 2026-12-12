import type { Block } from '../infra-harness';
import { statementsOf } from '../nh-365/terraform';
import { NH367_GRANT } from './offers-tf';

/**
 * Child lock nh-367.1 (cards/nh-367.md T-367.4): the one grant NH-367 adds. manageOffers' policy (label manage_offers) gains exactly one line:
 * PutItem on the person record table, named by local.tf_core_people_table, with no condition. The older checks that refuse any new grant
 * leave out exactly this line, on exactly this policy, and nothing else; nh-367.spec.ts AC-8 judges the statement itself.
 *
 * A line is "Allow <action> <resource> <condition>" as policyLines() in support/rec-04 and support/rec-02 write it (the account read as
 * 000000000000); readers that keep the account variable as written see the same resource with ${var.aws_account_id}. Those two spellings of
 * the one resource are the only ones taken.
 */
export const NH367_LABEL = 'manage_offers';
export const NH367_LINES = [
  NH367_GRANT,
  'Allow dynamodb:PutItem arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_core_people_table} null',
];
const isKey = (key: string) => new RegExp(`(^|/)${NH367_LABEL}$`).test(key);

/** True only for NH-367's one line on manageOffers' policy. */
export function isNh367Grant(line: string, key: string): boolean {
  return isKey(key) && NH367_LINES.includes(line);
}
/** The same, for readers that hold the role, the action and the resource apart. */
export function isNh367Row(role: string, action: string, resource: string): boolean {
  return isNh367Grant(`Allow ${action} ${resource} null`, role);
}

/**
 * Child lock nh-365.5: nh-365.spec.ts AC-4 refuses any other policy that names the core-people table. manageOffers' policy names it in NH-367's one
 * statement; it is left out only when its statements naming the table are exactly that one statement (Sid CorePeopleWrite, Allow, PutItem only,
 * the one resource, no condition, no other key) and nothing else in the policy names it. nh-367.spec.ts AC-8 judges the statement too.
 */
export const NH367_STATEMENT = {
  Sid: 'CorePeopleWrite', Effect: 'Allow', Action: ['dynamodb:PutItem'],
  // As the shared reader gives it back: ${var.aws_account_id} read as 000000000000.
  Resource: ['arn:aws:dynamodb:af-south-1:000000000000:table/${local.tf_core_people_table}'],
};
export function isNh367Policy(b: Block): boolean {
  if (b.labels[0] !== 'aws_iam_role_policy' || b.labels[1] !== NH367_LABEL) return false;
  const naming = statementsOf(b).filter((s) => /core_people|core-people/.test(JSON.stringify(s)));
  return naming.length === 1 && JSON.stringify(naming[0]) === JSON.stringify(NH367_STATEMENT);
}
