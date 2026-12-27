import type { Block } from '../infra-harness';
import { statementsOf } from '../nh-365/terraform';

/**
 * Child locks of NH-368 (cards/nh-368.md): what NH-368 adds that older locked tests pinned.
 *
 * NH-368 gives ONE existing role, cognitoPostAuth's (policy label cognito_post_auth), exactly three lines on the core-people table (D-368.11):
 * GetItem and UpdateItem on the table, and Query on its by_signin index only. Nothing else: no Put, Delete, Scan, Batch, Transact, no other index,
 * no Query on the table itself, no wildcard, no condition, no other role. They may sit in one or two statements whose Sid starts CorePeopleLink
 * (one statement cannot give Query to the index alone and GetItem/UpdateItem to the table alone; T-368.4). The older checks that refuse any new
 * grant leave out exactly these lines, on exactly this policy, and nothing else. nh-368.spec.ts AC-9 judges the statements themselves.
 *
 * A line is "Allow <action> <resource> <condition>" as policyLines() in support/rec-04 writes it; a key is "<stack>/<policy label>" or the label.
 */
export const NH368_LABEL = 'cognito_post_auth';
const TABLE_REF = 'aws_dynamodb_table.core_people.arn';
const INDEX_REF = '${aws_dynamodb_table.core_people.arn}/index/by_signin';
export const NH368_LINES = [
  `Allow dynamodb:GetItem ${TABLE_REF} null`,
  `Allow dynamodb:UpdateItem ${TABLE_REF} null`,
  `Allow dynamodb:Query ${INDEX_REF} null`,
];
/**
 * Child lock nh-368.2 (NH-449 step B, 27 Dec 2026, D-449.10): the same role may also Query by_work_email, and nothing else. Every reader below
 * allows it beside D-368.11's three; nh-449-link.spec.ts AC-13 judges that it is there, once, and on this role only.
 */
export const NH449_LINK_LINE = 'Allow dynamodb:Query ${aws_dynamodb_table.core_people.arn}/index/by_work_email null';
const LINK_LINES = [...NH368_LINES, NH449_LINK_LINE];
const list = (v: unknown): string[] => (v === undefined ? [] : Array.isArray(v) ? (v as unknown[]).map(String) : [String(v)]);
const isKey = (key: string) => new RegExp(`(^|/)${NH368_LABEL}$`).test(key);

/** True only for one of D-368.11's three lines, or NH-449's one, on cognitoPostAuth's policy. */
export function isNh368Grant(line: string, key: string): boolean {
  return isKey(key) && LINK_LINES.includes(line);
}
/** The same, for readers that hold the function or role, the action and the resource apart. */
export function isNh368Row(role: string, action: string, resource: string): boolean {
  return isNh368Grant(`Allow ${action} ${resource} null`, role);
}
/** The lines one statement makes. */
export function linesOf(s: Record<string, unknown>): string[] {
  return list(s['Action']).flatMap((a) => list(s['Resource']).map((r) => `${s['Effect'] ?? ''} ${a} ${r} ${JSON.stringify(s['Condition'] ?? null)}`));
}
/** True only for a statement that is one of D-368.11's: Allow, Sid starting CorePeopleLink, only Sid/Effect/Action/Resource, every line it makes one of the three. */
export function isNh368Statement(s: Record<string, unknown>): boolean {
  const keys = Object.keys(s).sort().join(',');
  const lines = linesOf(s);
  return keys === 'Action,Effect,Resource,Sid' && /^CorePeopleLink\w*$/.test(String(s['Sid'])) && s['Effect'] === 'Allow' && lines.length > 0 && lines.every((l) => LINK_LINES.includes(l));
}
/** A block aws_iam_role_policy.cognito_post_auth whose statements naming core_people are D-368.11's and together make exactly the three lines, once each. */
export function isNh368Policy(b: Block): boolean {
  if (b.labels[0] !== 'aws_iam_role_policy' || b.labels[1] !== NH368_LABEL) return false;
  const naming = statementsOf(b).filter((s) => /core_people|core-people/.test(JSON.stringify(s)));
  const lines = naming.flatMap(linesOf).sort();
  return naming.length > 0 && naming.every(isNh368Statement) && [NH368_LINES, LINK_LINES].some((want) => JSON.stringify(lines) === JSON.stringify([...want].sort()));
}
