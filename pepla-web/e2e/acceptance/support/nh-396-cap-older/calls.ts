/**
 * Child lock nh-396-cap.1 (NH-396, MT-10 step B, 20 Dec 2026): createEmployee and resendInvite read the caller's company card once
 * (takeInviteSlot, lambda/shared/invite-limit.mjs, D-396.18) before they register or resend. A company with no invite_limit gets nothing
 * else from it. Older checks that list a call's DynamoDB operations leave out exactly ONE GetItem of a company card (TENANT#<id> / PROFILE,
 * on the company list or with no table set in the older harness), and nothing else: a second read, a read of another row, or a count
 * write still fails them. nh-396-cap.spec.ts AC-B9 judges the read.
 */
type Call = { op?: string; input?: { TableName?: unknown; Key?: { pk?: { S?: unknown }; sk?: { S?: unknown } } } };
export const isNh396CapCardRead = (c: Call): boolean =>
  c.op === 'GetItem' && /^TENANT#/.test(String(c.input?.Key?.pk?.S ?? '')) && c.input?.Key?.sk?.S === 'PROFILE'
  && (c.input?.TableName === undefined || /tenants/.test(String(c.input?.TableName)));
/** The calls with the first company card read taken out (only one). */
export function withoutNh396CapCardRead<T extends Call>(calls: T[]): T[] {
  const i = calls.findIndex(isNh396CapCardRead);
  return i < 0 ? calls : [...calls.slice(0, i), ...calls.slice(i + 1)];
}
