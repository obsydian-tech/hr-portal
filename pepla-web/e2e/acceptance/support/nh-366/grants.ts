import type { Block } from '../infra-harness';
import { statementsOf } from '../nh-365/terraform';

/**
 * Child locks nh-365.2, onb-14.4 and the IAM children of NH-366 (cards/nh-366.md): what NH-366 adds that older locked tests pinned.
 *
 * NH-366 gives two EXISTING roles one statement each on the core-people table (D-366.15): createEmployee's role may PutItem, and
 * reviewDocumentVerification's role may PutItem, UpdateItem and ConditionCheckItem. Nothing else: no read, no delete, no wildcard, no index, no other
 * role. The older checks that refuse any new grant leave out exactly these statements (or the lines they make), on exactly these two policies, and
 * nothing else. nh-366.spec.ts AC-11 judges the statements themselves (today's files and the change's own diff).
 *
 * A line is "Allow <action> <resource> <condition>" as policyLines() in support/rec-04 writes it; a key is "<stack>/<policy label>" or the policy
 * label alone, as the IAM readers write it.
 */
export const NH366_POLICIES: Record<string, string[]> = {
  create_employee: ['dynamodb:PutItem'],
  review_document_verification: ['dynamodb:PutItem', 'dynamodb:UpdateItem', 'dynamodb:ConditionCheckItem'],
};
const TABLE_REF = 'aws_dynamodb_table.core_people.arn';
const list = (v: unknown): string[] => (v === undefined ? [] : Array.isArray(v) ? (v as unknown[]).map(String) : [String(v)]);

/** True only for a statement that is exactly D-366.15's for this policy label (any comment, any position; the Sid must be CorePeopleWrite). */
export function isNh366Statement(label: string, s: Record<string, unknown>): boolean {
  const want = NH366_POLICIES[label];
  if (!want) return false;
  const keys = Object.keys(s).sort().join(',');
  return keys === 'Action,Effect,Resource,Sid' && s['Sid'] === 'CorePeopleWrite' && s['Effect'] === 'Allow'
    && JSON.stringify(list(s['Action']).sort()) === JSON.stringify([...want].sort())
    && JSON.stringify(list(s['Resource'])) === JSON.stringify([TABLE_REF]);
}

/** A block `aws_iam_role_policy.<label>` whose ONLY statement naming core_people is D-366.15's (so it may be left out of "who names the table" lists). */
export function isNh366Policy(b: Block): boolean {
  if (b.labels[0] !== 'aws_iam_role_policy' || !NH366_POLICIES[b.labels[1]!]) return false;
  const naming = statementsOf(b).filter((s) => JSON.stringify(s).includes('core_people') || JSON.stringify(s).includes('core-people'));
  return naming.length === 1 && isNh366Statement(b.labels[1]!, naming[0]!);
}

/** True only for the lines D-366.15's statement makes on its own policy (key "<stack>/<label>" or the label alone). */
export function isNh366Grant(line: string, key: string): boolean {
  const label = Object.keys(NH366_POLICIES).find((l) => new RegExp(`(^|/)${l}$`).test(key));
  if (!label) return false;
  return NH366_POLICIES[label]!.some((a) => line === `Allow ${a} ${TABLE_REF} null`);
}
/** The same, for readers that hold the function, action and resource apart. */
export function isNh366Row(role: string, action: string, resource: string): boolean {
  return isNh366Grant(`Allow ${action} ${resource} null`, role);
}
