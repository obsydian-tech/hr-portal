/**
 * NH-376 (ER-12) step A: when a person becomes Left (event person.left from the people stream), switch their sign-in off and sign them
 * out everywhere: AdminDisableUser, then AdminUserGlobalSignOut, on the Naleko pool. Only when the sign-in belongs to that company alone:
 * one Member row for this company, or no Member row, no pending move row and the sign-in fallback company is this one. A sign-in shared
 * with another company, or belonging to another, is left on and logged. Each step is safe to repeat. It writes nothing to any table and
 * never removes a group. Logs hold ids and words only (never a name, email or sub).
 */
import { DynamoDBClient, GetItemCommand, QueryCommand } from '@aws-sdk/client-dynamodb';
import { unmarshall } from '@aws-sdk/util-dynamodb';
import { CognitoIdentityProviderClient, AdminDisableUserCommand, AdminGetUserCommand, AdminUserGlobalSignOutCommand } from '@aws-sdk/client-cognito-identity-provider';
import { TENANT_ID_PATTERN } from '../shared/tenant.mjs';
import { personKey } from '../shared/people-items.mjs';

const ddb = new DynamoDBClient({});
const cognito = new CognitoIdentityProviderClient({});
const log = (message, extra = {}) => console.log(JSON.stringify({ level: 'INFO', message, ...extra }));
const ID = /^[A-Za-z0-9-]{1,64}$/;


export const handler = async (event) => {
  const d = event?.detail ?? {};
  const tenantId = d.tenant_id;
  const personId = d.person_id;
  if (event?.['detail-type'] !== 'person.left' || !TENANT_ID_PATTERN.test(String(tenantId ?? '')) || !ID.test(String(personId ?? ''))) {
    log('LEFT_SIGNIN_BAD_EVENT');
    return { done: false };
  }
  const ids = { tenant_id: tenantId, person_id: personId };
  const pool = process.env.COGNITO_POOL_ID;
  const pk = personKey(tenantId, personId);

  const got = await ddb.send(new GetItemCommand({ TableName: process.env.CORE_PEOPLE_TABLE, Key: { pk: { S: pk }, sk: { S: 'PROFILE' } }, ConsistentRead: true }));
  const profile = got.Item ? unmarshall(got.Item) : undefined;
  if (!profile) { log('LEFT_SIGNIN_SKIPPED', { ...ids, reason: 'missing' }); return { done: false }; }
  if (profile.tenant_id !== tenantId) { log('LEFT_SIGNIN_SKIPPED', { ...ids, reason: 'company' }); return { done: false }; }
  if (profile.status !== 'LEFT') { log('LEFT_SIGNIN_SKIPPED', { ...ids, reason: 'status' }); return { done: false }; }

  let sub = typeof profile.user_sub === 'string' && profile.user_sub !== '' ? profile.user_sub : undefined;
  let byEmail = false;
  if (!sub) {
    const mail = String(profile.work_email ?? '').trim();
    if (!mail) { log('LEFT_SIGNIN_NONE', ids); return { done: false }; }
    try {
      const u = await cognito.send(new AdminGetUserCommand({ UserPoolId: pool, Username: mail }));
      sub = (u.UserAttributes ?? []).find((a) => a.Name === 'sub')?.Value;
    } catch (e) {
      if (e?.name === 'UserNotFoundException') { log('LEFT_SIGNIN_NONE', ids); return { done: false }; }
      throw e;
    }
    if (!sub) { log('LEFT_SIGNIN_NONE', ids); return { done: false }; }
    byEmail = true;
  }

  // Found by email only: the sign-in must not be linked to another person of this company.
  if (byEmail) {
    const linked = [];
    let start;
    do {
      const page = await ddb.send(new QueryCommand({ TableName: process.env.CORE_PEOPLE_TABLE, IndexName: 'by_signin', KeyConditionExpression: 'user_sub = :s AND tenant_id = :t', ExpressionAttributeValues: { ':s': { S: sub }, ':t': { S: tenantId } }, ...(start ? { ExclusiveStartKey: start } : {}) }));
      linked.push(...(page.Items ?? []));
      start = page.LastEvaluatedKey;
    } while (start);
    if (linked.some((i) => i.pk?.S !== pk)) { log('LEFT_SIGNIN_CONFLICT', ids); return { done: false }; }
  }

  // The company check: whose sign-in is this?
  const members = [];
  let next;
  do {
    const page = await ddb.send(new QueryCommand({ TableName: process.env.TENANTS_TABLE, KeyConditionExpression: 'pk = :pk AND begins_with(sk, :t)', ExpressionAttributeValues: { ':pk': { S: `USER#${sub}` }, ':t': { S: 'TENANT#' } }, ...(next ? { ExclusiveStartKey: next } : {}) }));
    members.push(...(page.Items ?? []));
    next = page.LastEvaluatedKey;
  } while (next);
  const companies = members.map((m) => String(m.sk?.S ?? '').replace(/^TENANT#/, ''));
  if (companies.length === 0) {
    const u = await cognito.send(new AdminGetUserCommand({ UserPoolId: pool, Username: sub }));
    const mail = String((u.UserAttributes ?? []).find((a) => a.Name === 'email')?.Value ?? '').trim().toLowerCase();
    const pending = mail ? ((await ddb.send(new QueryCommand({ TableName: process.env.TENANTS_TABLE, KeyConditionExpression: 'pk = :pk AND begins_with(sk, :t)', ExpressionAttributeValues: { ':pk': { S: `MIGRATE#${mail}` }, ':t': { S: 'TENANT#' } }, Limit: 1 }))).Items ?? []) : [];
    const fallback = process.env.SIGN_IN_FALLBACK_TENANT_ID;
    if (pending.length || !(TENANT_ID_PATTERN.test(String(fallback ?? '')) && fallback === tenantId)) { log('LEFT_SIGNIN_NO_MEMBER', ids); return { done: false }; }
  } else if (!companies.includes(tenantId)) { log('LEFT_SIGNIN_OTHER_COMPANY', ids); return { done: false }; }
  else if (companies.some((c) => c !== tenantId)) { log('LEFT_SIGNIN_SHARED', ids); return { done: false }; }

  await cognito.send(new AdminDisableUserCommand({ UserPoolId: pool, Username: sub }));
  await cognito.send(new AdminUserGlobalSignOutCommand({ UserPoolId: pool, Username: sub }));
  log('LEFT_SIGNIN_OFF', ids);
  return { done: true };
};
