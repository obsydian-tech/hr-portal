/**
 * Child lock nh-396-cap.1 (NH-396, MT-10 step B, 20 Dec 2026): what step B adds that older locked tests pinned.
 *
 * Step B gives TWO existing roles one line each (D-396.18, allow/nh-396-cap.json): createEmployee (policy and role label create_employee)
 * and resendInvite (resend_invite) in infra/, `Allow dynamodb:UpdateItem` on the company list, only on keys TENANT#* (the day's invitation
 * count, TENANT#<id> / INVITES#<day>). Nothing else: no other action, table, role, condition or key, no wildcard. The older checks that
 * refuse any new grant leave out exactly this line on exactly these two policies, and nothing else. nh-396-cap.spec.ts AC-B8 judges the
 * lines themselves (exactly one each, declared, nothing else changed).
 *
 * A line is "Allow <action> <resource> <condition>" as the older readers write it (condition as JSON, or null); a key is
 * "<stack>/<policy label>", "<file>:<label>", the label, or the function's name.
 */
export const NH396CAP_LABELS = ['create_employee', 'resend_invite'] as const;
const FN_LABEL: Record<string, string> = { createEmployee: 'create_employee', resendInvite: 'resend_invite' };
const RES = /^(aws_dynamodb_table\.tenants\.arn|\$\{aws_dynamodb_table\.tenants\.arn\})$/;
const COND = { 'ForAllValues:StringLike': { 'dynamodb:LeadingKeys': ['TENANT#*'] } };
const labelOf = (key: string) => { const l = key.split('/').pop()!.split(':').pop()!; return FN_LABEL[l] ?? l; };
const stackOf = (key: string) => (key.includes('talent-flow-infra') ? 'talent-flow-infra' : key.includes('/') || key.includes(':') ? 'infra' : '');
const sorted = (v: unknown): unknown => Array.isArray(v) ? v.map(sorted).sort() : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)).map(([k, x]) => [k, sorted(x)])) : v;

/** True only for step B's one UpdateItem line, with its exact TENANT#* condition, on createEmployee's or resendInvite's own policy. */
export function isNh396CapGrant(line: string, key: string): boolean {
  const m = /^Allow dynamodb:UpdateItem (\S+) (\{.*\})$/.exec(line.trim());
  if (!m || !RES.test(m[1]!)) return false;
  if (!(NH396CAP_LABELS as readonly string[]).includes(labelOf(key)) || stackOf(key) === 'talent-flow-infra') return false;
  try { return JSON.stringify(sorted(JSON.parse(m[2]!))) === JSON.stringify(sorted(COND)); } catch { return false; }
}
/** The same, for readers that hold the role (or the function's name), the action and the resource apart and judge no condition. */
export function isNh396CapRow(role: string, action: string, resource: string): boolean {
  return isNh396CapGrant(`Allow ${action} ${resource} ${JSON.stringify(COND)}`, role);
}
