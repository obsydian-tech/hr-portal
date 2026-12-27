/**
 * cognitoPostAuth — Cognito PostAuthentication trigger
 *
 * NH-80: Fires on every successful login. When the employee's current stage is
 * INVITED, bumps it to ACTIVE (conditional update — idempotent on repeat logins).
 *
 * Trigger type: PostAuthentication (USER_SRP_AUTH / USER_PASSWORD_AUTH / etc.)
 * The event.userName is the Cognito username (= email for this user pool).
 * We look up the employee by email via the email-index GSI, then do a
 * conditional UpdateItem so we never regress the stage.
 */

import { DynamoDBClient, QueryCommand, UpdateItemCommand, DeleteItemCommand, GetItemCommand } from '@aws-sdk/client-dynamodb';
import { Logger } from '@aws-lambda-powertools/logger';
import { tenantFilter } from '../shared/tenant.mjs';
import { companyOfSignIn, companiesOf, addMember } from '../shared/membership.mjs';
import { decideLink, linkCommand, profileReadCommand, bySigninCommand, decideEmailLink, personOfHit, linkByEmailCommand } from '../shared/people-link.mjs';
import { emailKey } from '../shared/people-items.mjs';

const dynamo = new DynamoDBClient({ region: process.env.AWS_REGION ?? 'af-south-1' });
const logger = new Logger({ serviceName: 'cognitoPostAuth' });
const COMPANY = /^ten_[0-9a-z]{26}$/;

/**
 * TEN-06: a person who just moved from TalentFlow has a pending row (MIGRATE#<email>). On their first sign-in it becomes
 * their Member row (with their old id), their groups are added, and the pending row goes. Each step can run again;
 * the pending row is deleted last, so a failed step is tried again at the next sign-in. Never blocks the sign-in.
 */
async function movePending(event, sub, email) {
  const table = process.env.TENANTS_TABLE;
  const lower = String(email ?? '').trim().toLowerCase();
  if (!table || !sub || !lower) return;
  const found = await dynamo.send(new QueryCommand({
    TableName: table,
    KeyConditionExpression: 'pk = :pk AND begins_with(sk, :t)',
    ExpressionAttributeValues: { ':pk': { S: `MIGRATE#${lower}` }, ':t': { S: 'TENANT#' } },
  }));
  if ((found.Items?.length ?? 0) !== 1) return;
  const row = found.Items[0];
  const tenantId = String(row.sk?.S ?? '').replace(/^TENANT#/, '');
  const legacyUserId = row.legacy_user_id?.S;
  if (!COMPANY.test(tenantId) || !legacyUserId || !(Number(row.expires_at?.N) > Date.now() / 1000)) return;
  if ((await companiesOf(sub)).length === 0) {
    try {
      await addMember(sub, tenantId, legacyUserId);
    } catch (err) {
      if (err?.name !== 'ConditionalCheckFailedException') throw err;
    }
  }
  // Loaded only when a moved person is being linked: every other sign-in never touches the Cognito client.
  const { CognitoIdentityProviderClient, AdminAddUserToGroupCommand } = await import('@aws-sdk/client-cognito-identity-provider');
  const idp = new CognitoIdentityProviderClient({ region: process.env.AWS_REGION ?? 'af-south-1' });
  for (const g of row.groups?.L ?? []) {
    if (!g.S) continue;
    await idp.send(new AdminAddUserToGroupCommand({ UserPoolId: event.userPoolId, Username: event.userName, GroupName: g.S }));
  }
  await dynamo.send(new DeleteItemCommand({ TableName: table, Key: { pk: row.pk, sk: row.sk } }));
  logger.info('Moved person linked', { tenantId });
}


const EMPLOYEES_TABLE = process.env.EMPLOYEES_TABLE ?? 'employees';
const S = (a) => (a && 'S' in a ? a.S : undefined);
const plainOf = (item) => (item ? Object.fromEntries(Object.entries(item).map(([k, v]) => [k, S(v)])) : undefined);

/**
 * NH-368: link this sign-in to its person (user_sub on the PROFILE in core-people). Best effort: one deadline of 1.5 s for the
 * whole step, never throws, never logs an address, sub or name. Skipped when fewer than 3.5 s remain.
 */
async function linkPerson({ context, sub, email, emailVerified, tenantId, employee }) {
  const table = process.env.CORE_PEOPLE_TABLE;
  const personId = S(employee.employee_id);
  if (!personId) { logger.info('PERSON_LINK_SKIPPED', { tenantId, reason: 'no_employee_id' }); return; }
  const remaining = context?.getRemainingTimeInMillis?.();
  if (typeof remaining === 'number' && remaining < 3500) { logger.info('PERSON_LINK_SKIPPED', { tenantId, personId, reason: 'time' }); return; }
  let step = 'setting';
  try {
    if (!table) throw Object.assign(new Error('no table'), { name: 'MissingSetting' });
    const signal = AbortSignal.timeout(1500);
    const base = { sub, email, emailVerified, tenantId, companies: 1, rowsWithAddress: 1, employeeRow: { employee_id: personId, user_sub: S(employee.user_sub) } };
    step = 'read';
    const got = await dynamo.send(new GetItemCommand(profileReadCommand(table, { tenant_id: tenantId, person_id: personId })), { abortSignal: signal });
    const profile = plainOf(got.Item);
    let d = decideLink({ ...base, profile, bySignin: [] });
    if (d.link) {
      step = 'query';
      const q = await dynamo.send(new QueryCommand(bySigninCommand(table, { tenant_id: tenantId, sub })), { abortSignal: signal });
      d = decideLink({ ...base, profile, bySignin: q.Items ?? [] });
    }
    if (!d.link) {
      if (d.reason === 'conflict') logger.warn('PERSON_LINK_CONFLICT', { tenantId, personId, reason: d.reason });
      else logger.info('PERSON_LINK_SKIPPED', { tenantId, personId, reason: d.reason === 'rows' ? 'no_employee_id' : d.reason });
      return;
    }
    step = 'write';
    try {
      await dynamo.send(new UpdateItemCommand(linkCommand(table, { tenant_id: tenantId, person_id: personId, sub, email_as_read: profile.work_email, employee_id: personId, now: new Date().toISOString() })), { abortSignal: signal });
      logger.info('PERSON_LINKED', { tenantId, personId });
    } catch (err) {
      if (err?.name !== 'ConditionalCheckFailedException') throw err;
      logger.info('PERSON_LINK_SKIPPED', { tenantId, personId, reason: 'changed' });
    }
  } catch (err) {
    logger.error('PERSON_LINK_FAILED', { tenantId, personId, step, reason: 'error', errorName: err?.name ?? 'Error' });
  }
}

/**
 * NH-449: link this sign-in to its person by work email, for a person with no usable `employees` row (Upload staff). Runs only when linkPerson
 * could not. Exactly one hit on by_work_email in the sign-in's own company, then the PROFILE itself decides (decideEmailLink). The same limits
 * as linkPerson: one deadline of 1.5 s, never throws, never logs an address, sub or name, skipped when fewer than 3.5 s remain.
 */
async function linkByEmail({ context, sub, email, emailVerified, tenantId }) {
  const table = process.env.CORE_PEOPLE_TABLE;
  const skip = (reason, extra = {}) => logger.info('PERSON_LINK_SKIPPED', { tenantId, ...extra, reason });
  const remaining = context?.getRemainingTimeInMillis?.();
  if (typeof remaining === 'number' && remaining < 3500) { skip('time'); return; }
  if (emailVerified !== true && emailVerified !== 'true') { skip('unverified'); return; }
  let step = 'setting';
  let personId;
  try {
    if (!table) throw Object.assign(new Error('no table'), { name: 'MissingSetting' });
    const signal = AbortSignal.timeout(1500);
    step = 'find';
    // Written here, not in people-link.mjs, so the permission check can read the table and the index of this call.
    const found = await dynamo.send(new QueryCommand({
      TableName: process.env.CORE_PEOPLE_TABLE,
      IndexName: 'by_work_email',
      KeyConditionExpression: 'email_key = :k',
      ExpressionAttributeValues: { ':k': { S: emailKey(tenantId, email) } },
      Limit: 2,
    }), { abortSignal: signal });
    const hits = found.Items ?? [];
    const own = hits.map((h) => personOfHit(h, tenantId)).filter(Boolean);
    const dropped = hits.length - own.length;
    if (own.length === 0) { skip('none_found', dropped ? { dropped } : {}); return; }
    // Two answers, whatever they are, may hide a third (Limit 2): never guess.
    if (hits.length > 1) { logger.warn('PERSON_LINK_AMBIGUOUS', { tenantId, reason: 'ambiguous', ...(dropped ? { dropped } : {}) }); return; }
    personId = own[0];
    const base = { sub, email, emailVerified, tenantId };
    step = 'read';
    const got = await dynamo.send(new GetItemCommand(profileReadCommand(table, { tenant_id: tenantId, person_id: personId })), { abortSignal: signal });
    const profile = plainOf(got.Item);
    let d = decideEmailLink({ ...base, profile, bySignin: [] });
    if (d.link) {
      step = 'query';
      const q = await dynamo.send(new QueryCommand(bySigninCommand(table, { tenant_id: tenantId, sub })), { abortSignal: signal });
      d = decideEmailLink({ ...base, profile, bySignin: q.Items ?? [] });
    }
    if (!d.link) {
      if (d.reason === 'conflict') logger.warn('PERSON_LINK_CONFLICT', { tenantId, personId, reason: d.reason });
      else skip(d.reason, { personId });
      return;
    }
    step = 'write';
    try {
      await dynamo.send(new UpdateItemCommand(linkByEmailCommand(table, { tenant_id: tenantId, person_id: personId, sub, email_as_read: profile.work_email, now: new Date().toISOString() })), { abortSignal: signal });
      logger.info('PERSON_LINKED', { tenantId, personId, route: 'email' });
    } catch (err) {
      if (err?.name !== 'ConditionalCheckFailedException') throw err;
      skip('changed', { personId });
    }
  } catch (err) {
    logger.error('PERSON_LINK_FAILED', { tenantId, ...(personId ? { personId } : {}), step, reason: 'error', errorName: err?.name ?? 'Error' });
  }
}
const TALENT_FLOW_USERS_TABLE = process.env.TALENT_FLOW_USERS_TABLE ?? 'talent-flow-users';

export const handler = async (event, context) => {
  logger.info('PostAuthentication trigger fired', {
    triggerSource: event.triggerSource,
  });

  try {
    // The Cognito username is the employee's email address for this user pool.
    const email = event.request?.userAttributes?.email ?? event.userName;

    if (!email) {
      logger.warn('No email found in trigger event — skipping stage update', { reason: 'no_email' });
      return event; // Always return event to Cognito
    }

    // TEN-02: the company is the signed-in person's (their Member row, else the legacy company while that rule is on).
    const sub = event.request?.userAttributes?.sub ?? '';
    try {
      await movePending(event, sub, email);
    } catch (err) {
      logger.error('Could not link a moved person - login will still succeed', { errorName: err?.name ?? 'Error' });
    }
    let tenantId = null;
    let reason = 'none';
    let errorName;
    if (sub) {
      try {
        tenantId = await companyOfSignIn(sub);
      } catch (err) {
        reason = 'error';
        errorName = err?.name ?? 'Error';
      }
    }
    if (!tenantId) {
      logger.warn('Post sign-in skipped', { reason: reason === 'error' ? 'member_error' : 'no_member', ...(errorName ? { errorName } : {}) });
      return event;
    }
    const t = tenantFilter(tenantId);

    // 1. Look up employee by email via the email-index GSI, in that company only
    const byEmail = (value) => dynamo.send(new QueryCommand({
      TableName: EMPLOYEES_TABLE,
      IndexName: 'email-index',
      KeyConditionExpression: 'email = :email',
      FilterExpression: t.FilterExpression,
      ExpressionAttributeNames: t.ExpressionAttributeNames,
      ExpressionAttributeValues: { ':email': { S: value }, ':tenant_id': { S: tenantId } },
      ProjectionExpression: 'employee_id, stage, user_sub',
    }));
    const lower = String(email).trim().toLowerCase();
    // BE-18: lower case first. An address with capitals is also looked up as typed, so a legacy row stored
    // that way is found, and two rows (one per form) are seen as two. Never more than two queries.
    const queryResult = await byEmail(lower);
    if (email !== lower) {
      const typed = await byEmail(email);
      const seen = new Set((queryResult.Items ?? []).map((i) => i.employee_id?.S));
      queryResult.Items = [...(queryResult.Items ?? []), ...(typed.Items ?? []).filter((i) => !seen.has(i.employee_id?.S))];
    }

    if ((queryResult.Items?.length ?? 0) > 1) {
      // BE-18: two rows share this address (legacy case differences). Change neither.
      logger.warn('More than one employee row has this address — no stage update', { tenantId, reason: 'two_rows' });
      return event;
    }

    if (!queryResult.Items || queryResult.Items.length === 0) {
      logger.info('No Naleko employee record found — checking if TalentFlow user', { tenantId, reason: 'no_employee_row' });

      // NH-449: no old row to go by, so look for the person by work email (it never throws and never blocks the sign-in).
      await linkByEmail({ context, sub, email, emailVerified: event.request?.userAttributes?.email_verified, tenantId });

      // User might be TalentFlow-only (no Naleko employee record)
      // Still track their login
      try {
        const tfQueryResult = await dynamo.send(new QueryCommand({
          TableName: TALENT_FLOW_USERS_TABLE,
          IndexName: 'EmailIndex',
          KeyConditionExpression: 'GSI1PK = :emailKey',
          ExpressionAttributeValues: {
            ':emailKey': { S: `EMAIL#${lower}` }
          },
          ProjectionExpression: 'userId, PK, SK',
          Limit: 1,
        }));

        if (tfQueryResult.Items && tfQueryResult.Items.length > 0) {
          const tfUser = tfQueryResult.Items[0];
          const userId = tfUser.userId?.S;
          const now = new Date().toISOString();

          await dynamo.send(new UpdateItemCommand({
            TableName: TALENT_FLOW_USERS_TABLE,
            Key: {
              PK: { S: `USER#${userId}` },
              SK: { S: 'PROFILE' }
            },
            UpdateExpression: 'SET lastLoginAt = :now, updatedAt = :now',
            ExpressionAttributeValues: {
              ':now': { S: now }
            },
          }));

          logger.info('Updated TalentFlow-only user lastLoginAt', { userId });
        } else {
          logger.warn('No user found in either employees or talent-flow-users');
        }
      } catch (tfErr) {
        logger.error('Failed to track TalentFlow-only user login', {
          errorName: tfErr.name,
        });
      }

      return event;
    }

    const employee = queryResult.Items[0];
    const employeeId = employee.employee_id?.S;
    const currentStage = employee.stage?.S;

    // NH-368: link the sign-in to its person before the stage check (it never throws and never blocks the sign-in).
    await linkPerson({ context, sub, email, emailVerified: event.request?.userAttributes?.email_verified, tenantId, employee });
    if (!employeeId) await linkByEmail({ context, sub, email, emailVerified: event.request?.userAttributes?.email_verified, tenantId });

    logger.info('Employee found', { employeeId, currentStage });

    // 2. Only bump INVITED → ACTIVE. All other stages are left untouched.
    if (currentStage !== 'INVITED') {
      logger.info('Stage already past INVITED — no update needed', { currentStage });
      return event;
    }

    // 3. Conditional UpdateItem: only write if stage is still INVITED.
    //    This prevents a race condition from downgrading a more advanced stage.
    await dynamo.send(new UpdateItemCommand({
      TableName: EMPLOYEES_TABLE,
      Key: { employee_id: { S: employeeId } },
      UpdateExpression: 'SET stage = :active, activated_at = :now, step = :documents',
      ConditionExpression: `stage = :invited AND ${t.FilterExpression}`,
      ExpressionAttributeNames: t.ExpressionAttributeNames,
      ExpressionAttributeValues: {
        ':active':  { S: 'ACTIVE' },
        ':invited': { S: 'INVITED' },
        ':now':     { S: new Date().toISOString() },
        ':documents': { S: 'DOCUMENTS' },
        ':tenant_id': { S: tenantId },
      },
    }));

    logger.info('Stage bumped INVITED → ACTIVE', { employeeId });

    // === NEW: TalentFlow User Login Tracking ===
    // Check if this email also belongs to a TalentFlow user and update lastLoginAt
    try {
      const tfQueryResult = await dynamo.send(new QueryCommand({
        TableName: TALENT_FLOW_USERS_TABLE,
        IndexName: 'EmailIndex',
        KeyConditionExpression: 'GSI1PK = :emailKey',
        ExpressionAttributeValues: {
          ':emailKey': { S: `EMAIL#${lower}` }
        },
        ProjectionExpression: 'userId, PK, SK',
        Limit: 1,
      }));

      if (tfQueryResult.Items && tfQueryResult.Items.length > 0) {
        const tfUser = tfQueryResult.Items[0];
        const userId = tfUser.userId?.S;
        const now = new Date().toISOString();

        // Update lastLoginAt for TalentFlow user
        await dynamo.send(new UpdateItemCommand({
          TableName: TALENT_FLOW_USERS_TABLE,
          Key: {
            PK: { S: `USER#${userId}` },
            SK: { S: 'PROFILE' }
          },
          UpdateExpression: 'SET lastLoginAt = :now, updatedAt = :now',
          ExpressionAttributeValues: {
            ':now': { S: now }
          },
        }));

        logger.info('Updated TalentFlow user lastLoginAt', { userId });
      } else {
        logger.debug('No TalentFlow user found for email — skipping login tracking');
      }
    } catch (tfErr) {
      // Log error but don't block login — tracking is nice-to-have, not critical
      logger.error('Failed to update TalentFlow lastLoginAt — login will still succeed', {
        errorName: tfErr.name,
      });
    }
    // === END: TalentFlow User Login Tracking ===

  } catch (err) {
    // ConditionalCheckFailedException is fine — means another invocation already
    // updated the stage. Any other error is logged but must not block login.
    if (err.name === 'ConditionalCheckFailedException') {
      logger.info('Conditional update skipped — stage already updated by concurrent call');
    } else {
      logger.error('Unexpected error bumping stage — login will still succeed', {
                errorName: err.name,
      });
    }
  }

  // Always return the event unmodified — Cognito requires this to complete login
  return event;
};
