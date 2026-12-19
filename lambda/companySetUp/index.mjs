/**
 * NH-397 (MT-11) step A: GET /v1/admin/company/set-up.
 * An Administrator's ID token reads five yes or no facts about their own company: details, logo, colour, people, hr.
 * The company comes only from the sign-in. Read only. No module needed; answers while paused.
 */
import { DynamoDBClient, GetItemCommand, QueryCommand } from '@aws-sdk/client-dynamodb';
import { CognitoIdentityProviderClient, ListUsersInGroupCommand } from '@aws-sdk/client-cognito-identity-provider';
import { json } from '../shared/hr-group.mjs';
import { requireTenant } from '../shared/tenant.mjs';
import { holds } from '../shared/roles.mjs';
import { companiesOf } from '../shared/membership.mjs';

const dynamo = new DynamoDBClient({});
const cognito = new CognitoIdentityProviderClient({});
const noStore = (res) => ({ ...res, headers: { ...res.headers, 'Cache-Control': 'private, no-store' } });
const SIGN_IN = ['admin', 'hr_staff', 'employee'];
const attrOf = (list, name) => (list ?? []).find((a) => a.Name === name)?.Value;
const filled = (v) => typeof v?.S === 'string' && v.S.trim() !== '';

async function card(tenantId) {
  const res = await dynamo.send(new GetItemCommand({
    TableName: process.env.TENANTS_TABLE,
    Key: { pk: { S: `TENANT#${tenantId}` }, sk: { S: 'PROFILE' } },
    ProjectionExpression: '#t, #r, #a, #s, #c, #l',
    ExpressionAttributeNames: { '#t': 'tenant_id', '#r': 'registration_number', '#a': 'address', '#s': 'size', '#c': 'colour', '#l': 'logo_id' },
    ConsistentRead: true,
  }));
  return res.Item;
}

async function hasPeople(tenantId) {
  let start;
  do {
    const page = await dynamo.send(new QueryCommand({
      TableName: process.env.CORE_PEOPLE_TABLE,
      IndexName: 'by_company',
      KeyConditionExpression: '#t = :t',
      ProjectionExpression: '#k, #t',
      ExpressionAttributeNames: { '#t': 'tenant_id', '#k': 'kind' },
      ExpressionAttributeValues: { ':t': { S: tenantId } },
      ...(start ? { ExclusiveStartKey: start } : {}),
    }));
    if ((page.Items ?? []).some((i) => i.tenant_id?.S === tenantId && i.kind?.S === 'PROFILE')) return true;
    start = page.LastEvaluatedKey;
  } while (start);
  return false;
}

async function twoHr(tenantId) {
  let found = 0;
  let next;
  do {
    const page = await cognito.send(new ListUsersInGroupCommand({ UserPoolId: process.env.COGNITO_POOL_ID, GroupName: 'hr_staff', NextToken: next }));
    for (const u of page.Users ?? []) {
      const sub = attrOf(u.Attributes, 'sub');
      if (!sub || u.UserStatus !== 'CONFIRMED' || u.Enabled === false) continue;
      const mine = await companiesOf(sub);
      if (mine.length === 1 && mine[0] === tenantId) found++;
      if (found >= 2) return true;
    }
    next = page.NextToken;
  } while (next);
  return false;
}

export const handler = async (event) => {
  const claims = event?.requestContext?.authorizer?.jwt?.claims ?? {};
  if (!(claims.token_use === undefined || claims.token_use === 'id')) return noStore(json(403, { error: 'Forbidden' }));
  if (!holds(event, { roles: ['admin'] })) return noStore(json(403, { error: 'Forbidden' }));
  const { tenantId, refusal } = requireTenant(event);
  if (refusal) return noStore(refusal);
  try {
    const item = await card(tenantId);
    if (!item || item.tenant_id?.S !== tenantId) return noStore(json(404, { error: 'Not found' }));
    const details = filled(item.registration_number) && filled(item.address) && filled(item.size);
    const logo = typeof item.logo_id?.S === 'string' && /^[0-9a-f]{32}$/.test(item.logo_id.S);
    const colour = typeof item.colour?.S === 'string' && /^[0-9A-F]{6}$/.test(item.colour.S);
    const people = await hasPeople(tenantId);
    const hr = await twoHr(tenantId);
    return noStore(json(200, { details, logo, colour, people, hr }));
  } catch (err) {
    console.error(JSON.stringify({ message: 'Set-up read failed', tenant_id: tenantId, error: err?.name ?? 'Error' }));
    return noStore(json(500, { error: 'Something went wrong' }));
  }
};
