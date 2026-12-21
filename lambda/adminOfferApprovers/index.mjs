/**
 * NH-326 (REC-05.4): GET /v1/admin/company/offer-approvers and PUT /v1/admin/company/offer-approvers/{personId}.
 * An Admin sees the company's signed-in people and gives or takes away ONE tick: perm-approve-offers.
 *
 * NH-397: the list and the HR change need no module; the tick still needs Recruitment. The PUT body is exactly one of
 * { approve_offers: boolean } or { hr: boolean }. Nobody takes away the company's last HR person (409 LAST_HR).
 *
 * Who: an ID token in the admin role, then the company from the sign-in (requireTenant), then (tick only) the Recruitment module.
 * The company never comes from the body, query, path or headers. The target's company comes from its Member rows
 * (companiesOf): none, two or another company's all answer 404.
 *
 * Safety: only TICK and HR (two constants) are ever added or removed. Nothing in the request picks the group,
 * and admin never moves. The audit row holds ids and booleans only (no name, no email).
 */
import {
  CognitoIdentityProviderClient, ListUsersInGroupCommand, AdminGetUserCommand, AdminListGroupsForUserCommand,
  AdminAddUserToGroupCommand, AdminRemoveUserFromGroupCommand,
} from '@aws-sdk/client-cognito-identity-provider';
import { DynamoDBClient, PutItemCommand } from '@aws-sdk/client-dynamodb';
import { randomBytes } from 'node:crypto';
import { json } from '../shared/hr-group.mjs';
import { requireTenant } from '../shared/tenant.mjs';
import { refuseWhilePaused } from '../shared/paused.mjs';
import { requireModule } from '../shared/modules.mjs';
import { requireAdmin } from '../shared/recruitment-access.mjs';
import { ROLES, PERMS, OLD_GROUPS, OLD_ROLE_GROUP, grantOfNames } from '../shared/roles.mjs';
import { companiesOf } from '../shared/membership.mjs';

const TICK = 'perm-approve-offers';
const HR = 'hr_staff';
const SIGN_IN = ['admin', 'hr_staff', 'employee'];
const cognito = new CognitoIdentityProviderClient({});
const dynamo = new DynamoDBClient({});
const pool = () => process.env.COGNITO_POOL_ID;

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
function ulid(now = Date.now()) {
  let time = '';
  let t = now;
  for (let i = 0; i < 10; i++) { time = CROCKFORD[t % 32] + time; t = Math.floor(t / 32); }
  const bytes = randomBytes(16);
  let rand = '';
  for (let i = 0; i < 16; i++) rand += CROCKFORD[bytes[i] % 32];
  return time + rand;
}

const attrOf = (list, name) => (list ?? []).find((a) => a.Name === name)?.Value;

/** The names that count for the tick: the groups, plus the old attributes (custom:isAdmin, custom:roles). */
function attrNames(attrs) {
  const names = [];
  if (attrOf(attrs, 'custom:isAdmin') === 'true') names.push('TalentFlowAdmin');
  try {
    const l = JSON.parse(String(attrOf(attrs, 'custom:roles') ?? '[]'));
    if (Array.isArray(l)) for (const r of l) if (OLD_ROLE_GROUP[r]) names.push(OLD_ROLE_GROUP[r]);
  } catch { /* nothing */ }
  return names;
}

function lineOf(sub, attrs, groups) {
  const given = attrOf(attrs, 'given_name') ?? '';
  const family = attrOf(attrs, 'family_name') ?? '';
  const email = attrOf(attrs, 'email') ?? '';
  const roles = ROLES.filter((r) => groups.includes(r));
  const ticks = PERMS.filter((p) => groups.includes(p));
  const all = grantOfNames([...groups, ...attrNames(attrs)]);
  const approve = all.perms.includes(TICK);
  const other = grantOfNames([...groups.filter((g) => g !== TICK), ...attrNames(attrs)]);
  return {
    id: sub, name: [given, family].filter(Boolean).join(' ') || email, email, roles, ticks,
    approve_offers: approve, approve_offers_locked: other.perms.includes(TICK),
  };
}

async function list(tenantId) {
  const seen = new Map();
  const groupsToRead = [...ROLES, ...PERMS, ...Object.keys(OLD_GROUPS)];
  for (const group of groupsToRead) {
    let next;
    try {
      do {
        const page = await cognito.send(new ListUsersInGroupCommand({ UserPoolId: pool(), GroupName: group, NextToken: next }));
        for (const u of page.Users ?? []) {
          const sub = attrOf(u.Attributes, 'sub');
          if (!sub) continue;
          const e = seen.get(sub) ?? { u, groups: [] };
          e.groups.push(group);
          seen.set(sub, e);
        }
        next = page.NextToken;
      } while (next);
    } catch (e) {
      if (e?.name === 'ResourceNotFoundException' && Object.prototype.hasOwnProperty.call(OLD_GROUPS, group)) continue;
      throw e;
    }
  }
  const people = [];
  for (const [sub, { u, groups }] of seen) {
    if (u.UserStatus !== 'CONFIRMED' || u.Enabled === false) continue;
    if (!groups.some((g) => SIGN_IN.includes(g))) continue;
    const mine = await companiesOf(sub);
    if (mine.length !== 1 || mine[0] !== tenantId) continue;
    people.push(lineOf(sub, u.Attributes, groups));
  }
  return people.sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
}

/** The person by id, or null (unknown, disabled, not confirmed, not exactly this company). */
async function person(personId, tenantId) {
  let u;
  try {
    u = await cognito.send(new AdminGetUserCommand({ UserPoolId: pool(), Username: personId }));
  } catch (e) {
    if (e?.name === 'UserNotFoundException') return null;
    throw e;
  }
  if (attrOf(u.UserAttributes, 'sub') !== personId) return null;
  if (u.UserStatus !== 'CONFIRMED' || u.Enabled === false) return null;
  const mine = await companiesOf(personId);
  if (mine.length !== 1 || mine[0] !== tenantId) return null;
  const g = await cognito.send(new AdminListGroupsForUserCommand({ UserPoolId: pool(), Username: personId }));
  const groups = (g.Groups ?? []).map((x) => x.GroupName);
  return { u, groups };
}

/** True when someone other than `exceptId` in this company holds HR (same rule as the list; every page of the hr_staff group is read until one is found). */
async function otherHrHolder(tenantId, exceptId) {
  let next;
  do {
    const page = await cognito.send(new ListUsersInGroupCommand({ UserPoolId: pool(), GroupName: HR, NextToken: next }));
    for (const u of page.Users ?? []) {
      const sub = attrOf(u.Attributes, 'sub');
      if (!sub || u.UserStatus !== 'CONFIRMED' || u.Enabled === false) continue;
      const mine = await companiesOf(sub);
      if (sub !== exceptId && mine.length === 1 && mine[0] === tenantId) return true;
    }
    next = page.NextToken;
  } while (next);
  return false;
}

async function changeHr(event, claims, tenantId, personId, want) {
  const p = await person(personId, tenantId);
  if (!p) return json(404, { error: 'Not found' });
  const before = lineOf(personId, p.u.UserAttributes, p.groups);
  if (want && !p.groups.some((g) => SIGN_IN.includes(g))) return json(409, { error: 'NO_SIGN_IN_ROLE' });
  const has = p.groups.includes(HR);
  if (has === want) return json(200, before);
  if (!want) {
    if (!(await otherHrHolder(tenantId, personId))) return json(409, { error: 'LAST_HR' });
  }
  const Add = AdminAddUserToGroupCommand;
  const Remove = AdminRemoveUserFromGroupCommand;
  await cognito.send(new (want ? Add : Remove)({ UserPoolId: pool(), Username: personId, GroupName: HR }));
  const at = new Date();
  try {
    await dynamo.send(new PutItemCommand({
      TableName: process.env.TENANTS_TABLE,
      Item: {
        pk: { S: `TENANT#${tenantId}` }, sk: { S: `ACCESS#${at.toISOString()}#${ulid(at.getTime())}` },
        tenant_id: { S: tenantId }, person_id: { S: personId }, role: { S: HR },
        from: { BOOL: has }, to: { BOOL: want }, by: { S: String(claims.sub ?? '') }, at: { S: at.toISOString() },
      },
      ConditionExpression: 'attribute_not_exists(pk)',
    }));
  } catch (rowErr) {
    try {
      await cognito.send(new (want ? Remove : Add)({ UserPoolId: pool(), Username: personId, GroupName: HR }));
    } catch (backErr) {
      console.error('HR change could not be put back', { tenantId, personId, role: HR, rowError: rowErr?.name ?? 'Error', putBackError: backErr?.name ?? 'Error' });
    }
    return json(500, { error: 'Something went wrong' });
  }
  const after = await person(personId, tenantId);
  if (!after) return json(500, { error: 'Something went wrong' });
  return json(200, lineOf(personId, after.u.UserAttributes, after.groups));
}

export const handler = async (event) => {
  try {
    const claims = event?.requestContext?.authorizer?.jwt?.claims ?? {};
    if (!(claims.token_use === undefined || claims.token_use === 'id')) return json(403, { error: 'Forbidden' });
    const notAdmin = requireAdmin(event);
    if (notAdmin) return notAdmin;
    const { tenantId, refusal } = requireTenant(event);
    if (refusal) return refusal;
    if ((event?.requestContext?.http?.method ?? 'GET') !== 'GET') {
      const paused = refuseWhilePaused(event);
      if (paused) return paused;
    }
    const method = event?.requestContext?.http?.method ?? 'GET';
    const personId = event?.pathParameters?.personId;
    if (method === 'GET' && personId === undefined) return json(200, { people: await list(tenantId) });
    if (method !== 'PUT' || typeof personId !== 'string' || personId === '') return json(404, { error: 'Not found' });

    let body;
    try { body = JSON.parse(event?.body ?? ''); } catch { return json(400, { error: 'Bad request' }); }
    if (body === null || typeof body !== 'object' || Array.isArray(body)) return json(400, { error: 'Bad request' });
    const keys = Object.keys(body);
    if (keys.length !== 1 || !['approve_offers', 'hr'].includes(keys[0]) || typeof body[keys[0]] !== 'boolean') return json(400, { error: 'Bad request' });
    if (keys[0] === 'hr') return await changeHr(event, claims, tenantId, personId, body.hr);
    const off = await requireModule(event, 'recruitment');
    if (off) return off;
    const want = body.approve_offers;

    const p = await person(personId, tenantId);
    if (!p) return json(404, { error: 'Not found' });
    const before = lineOf(personId, p.u.UserAttributes, p.groups);
    if (want && !p.groups.some((g) => SIGN_IN.includes(g))) return json(409, { error: 'NO_SIGN_IN_ROLE' });
    if (!want && before.approve_offers_locked) return json(409, { error: 'OLDER_ACCESS' });
    const has = p.groups.includes(TICK);
    if (has === want) return json(200, before);

    const Add = AdminAddUserToGroupCommand;
    const Remove = AdminRemoveUserFromGroupCommand;
    await cognito.send(new (want ? Add : Remove)({ UserPoolId: pool(), Username: personId, GroupName: TICK }));
    const at = new Date();
    try {
      await dynamo.send(new PutItemCommand({
        TableName: process.env.TENANTS_TABLE,
        Item: {
          pk: { S: `TENANT#${tenantId}` }, sk: { S: `ACCESS#${at.toISOString()}#${ulid(at.getTime())}` },
          tenant_id: { S: tenantId }, person_id: { S: personId }, tick: { S: TICK },
          from: { BOOL: has }, to: { BOOL: want }, by: { S: String(claims.sub ?? '') }, at: { S: at.toISOString() },
        },
        ConditionExpression: 'attribute_not_exists(pk)',
      }));
    } catch (rowErr) {
      try {
        await cognito.send(new (want ? Remove : Add)({ UserPoolId: pool(), Username: personId, GroupName: TICK }));
      } catch (backErr) {
        console.error('Approve offers change could not be put back', { tenantId, personId, tick: TICK, rowError: rowErr?.name ?? 'Error', putBackError: backErr?.name ?? 'Error' });
      }
      return json(500, { error: 'Something went wrong' });
    }
    const after = await person(personId, tenantId);
    if (!after) return json(500, { error: 'Something went wrong' });
    return json(200, lineOf(personId, after.u.UserAttributes, after.groups));
  } catch (err) {
    console.error('Offer approvers failed', { error: err?.name ?? 'Error' });
    return json(500, { error: 'Something went wrong' });
  }
};
