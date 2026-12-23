/**
 * NH-368 (ER-04): when a sign-in may be linked to its person (user_sub on the PROFILE item of core-people), as a pure rule.
 * Used by cognitoPostAuth (at sign-in) and scripts/people/link-signins-to-record.mjs (the back-fill), so the rule is written once.
 * Node's own modules and ./people-items.mjs only.
 */
import { personKey } from './people-items.mjs';

export const LINK_STATUSES = ['NEW', 'ACTIVE', 'ON_NOTICE'];
export const LINK_REASONS = ['companies', 'rows', 'no_email', 'no_member', 'member_error', 'two_rows', 'no_employee_row', 'no_employee_id', 'unverified', 'conflict', 'no_person', 'already', 'mismatch', 'status', 'signin_taken', 'time', 'none_found', 'ambiguous', 'changed', 'error'];

const verified = (v) => v === true || v === 'true';
const lower = (s) => String(s ?? '').trim().toLowerCase();

/** { link: true } or { link: false, reason } (reason is one of LINK_REASONS). */
export function decideLink({ sub, email, emailVerified, tenantId, companies, rowsWithAddress, employeeRow, profile, bySignin } = {}) {
  const no = (reason) => ({ link: false, reason });
  if (!sub || companies !== 1) return no('companies');
  if (!verified(emailVerified)) return no('unverified');
  if (rowsWithAddress !== 1 || !employeeRow?.employee_id) return no('rows');
  if (employeeRow.user_sub && employeeRow.user_sub !== sub) return no('conflict');
  if (!profile) return no('no_person');
  if (profile.user_sub === sub) return no('already');
  if (profile.user_sub) return no('conflict');
  if (profile.kind !== 'PROFILE' || profile.tenant_id !== tenantId || profile.employee_id !== employeeRow.employee_id) return no('mismatch');
  if (!lower(email) || lower(profile.work_email) !== lower(email)) return no('mismatch');
  if (!LINK_STATUSES.includes(profile.status)) return no('status');
  if ((bySignin ?? []).length > 0) return no('signin_taken');
  return { link: true };
}

export const PROFILE_PROJECTION = 'tenant_id, kind, work_email, employee_id, #status, user_sub';

/** The GetItem params for the PROFILE (only the fields the rule reads). */
export function profileReadCommand(table, { tenant_id, person_id }) {
  return { TableName: table, Key: { pk: { S: personKey(tenant_id, person_id) }, sk: { S: 'PROFILE' } }, ProjectionExpression: PROFILE_PROJECTION, ExpressionAttributeNames: { '#status': 'status' } };
}

/** The by_signin Query params for (sub, company). */
export function bySigninCommand(table, { tenant_id, sub }) {
  return { TableName: table, IndexName: 'by_signin', KeyConditionExpression: 'user_sub = :sub AND tenant_id = :t', ExpressionAttributeValues: { ':sub': { S: sub }, ':t': { S: tenant_id } }, Limit: 2 };
}

/** The one UpdateItem that links. version is never bumped; nothing else is touched. */
export function linkCommand(table, { tenant_id, person_id, sub, email_as_read, employee_id, now }) {
  return {
    TableName: table,
    Key: { pk: { S: personKey(tenant_id, person_id) }, sk: { S: 'PROFILE' } },
    UpdateExpression: 'SET user_sub = :sub, changed_by = :sub, changed_at = :now, origin = :app',
    ConditionExpression: 'tenant_id = :t AND kind = :profile AND attribute_not_exists(user_sub) AND work_email = :email_as_read AND employee_id = :eid AND #status IN (:new, :active, :notice)',
    ExpressionAttributeNames: { '#status': 'status' },
    ExpressionAttributeValues: {
      ':sub': { S: sub }, ':now': { S: now }, ':app': { S: 'app' }, ':t': { S: tenant_id }, ':profile': { S: 'PROFILE' },
      ':email_as_read': { S: email_as_read }, ':eid': { S: employee_id }, ':new': { S: 'NEW' }, ':active': { S: 'ACTIVE' }, ':notice': { S: 'ON_NOTICE' },
    },
  };
}
