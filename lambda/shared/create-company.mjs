/**
 * NH-390 (MT-04): the one shared piece that makes a company. lambda/createCompany calls it for Naleko's guided script; MT-10
 * (self sign-up) calls it too with how = 'self-sign-up'.
 *
 * Order (D-390.1): check the input, make the Administrator's sign-in (no password, no email), give it exactly admin and hr_staff,
 * write the company card, the Member row, one history line and the starting departments in ONE transaction, and only then the link
 * and the email (a separate step, so the modules can be switched on first). The only thing ever deleted is the sign-in this same
 * call just made (the undo); no company row is ever deleted.
 */
import { randomBytes, randomInt } from 'node:crypto';
import { DynamoDBClient, GetItemCommand, QueryCommand, TransactWriteItemsCommand, PutItemCommand, UpdateItemCommand } from '@aws-sdk/client-dynamodb';
import {
  CognitoIdentityProviderClient, AdminCreateUserCommand, AdminAddUserToGroupCommand, AdminDeleteUserCommand, AdminGetUserCommand, AdminListGroupsForUserCommand,
} from '@aws-sdk/client-cognito-identity-provider';
import postmark from 'postmark';
import { TENANT_ID_PATTERN } from './tenant.mjs';
import { hashToken, INVITES_TABLE, LINK_SECONDS } from './invite.mjs';
import { listItem, newDepartmentId, ulid, listKey } from './departments.mjs';
import { companyAdminEmail } from './company-admin-email.mjs';
import { isRobotEmail } from './ai-guard.mjs';
import { CompanyNameMissing, senderLine } from './sender.mjs';
import { COUNTRIES, CompanyRefused, checkInput } from './company-input.mjs';

// The rules for the input moved to company-input.mjs (no AWS call there), so the public sign-up functions can use them.
export { COUNTRIES, CompanyRefused, checkInput };

export const STARTING_DEPARTMENTS = ['Engineering', 'Finance', 'Operations', 'People'];
export const CLEANUP_AFTER_MS = 15 * 60 * 1000;
const TTL_AFTER = 30 * 24 * 60 * 60;
const ID_CHARS = '0123456789abcdefghijklmnopqrstuvwxyz';

const db = new DynamoDBClient({});
const cognito = new CognitoIdentityProviderClient({ region: 'af-south-1' });
let mail;

const setting = (name) => {
  const v = process.env[name];
  if (!v) throw new Error(`Missing setting ${name}`);
  return v;
};
const table = () => setting('TENANTS_TABLE');
const pool = () => setting('COGNITO_POOL_ID');

export const newCompanyId = () => `ten_${Array.from({ length: 26 }, () => ID_CHARS[randomInt(ID_CHARS.length)]).join('')}`;

const attr = (user, n) => (user?.UserAttributes ?? user?.Attributes ?? []).find((a) => a.Name === n)?.Value ?? '';

/** Steps 1 to 4. Returns { tenantId, adminSub }. `how` is fixed by the caller (the function passes 'naleko-script'). */
export async function createCompany(input, how, extras = {}) {
  const v = checkInput(input);
  const poolId = pool();
  try {
    await cognito.send(new AdminGetUserCommand({ UserPoolId: poolId, Username: v.email }));
    throw new CompanyRefused('ADDRESS_IN_USE', 'This address already has a sign-in');
  } catch (e) {
    if (e instanceof CompanyRefused) throw e;
    if (e?.name !== 'UserNotFoundException') throw e;
  }
  let created;
  try {
    created = await cognito.send(new AdminCreateUserCommand({
      UserPoolId: poolId, Username: v.email, MessageAction: 'SUPPRESS',
      UserAttributes: [
        { Name: 'email', Value: v.email }, { Name: 'email_verified', Value: 'true' },
        { Name: 'given_name', Value: v.firstName }, { Name: 'family_name', Value: v.lastName }, { Name: 'custom:role', Value: 'admin' },
      ],
    }));
  } catch (e) {
    // A race with the check above: it is somebody else's sign-in. Refuse and delete nothing.
    if (e?.name === 'UsernameExistsException') throw new CompanyRefused('ADDRESS_IN_USE', 'This address already has a sign-in');
    throw e;
  }
  const adminSub = attr(created?.User, 'sub');
  // From here on, the sign-in is ours, and any failure deletes exactly this one (found by the sub it just got back, never by address).
  const undo = async (why) => {
    if (!adminSub) return; // nothing identifies it; a sign-in with no id is never deleted by address
    try {
      await cognito.send(new AdminDeleteUserCommand({ UserPoolId: poolId, Username: adminSub }));
    } catch (e) {
      console.error('Undo failed: the new sign-in was not deleted', { adminSub, why, error: e?.name ?? 'Error' });
    }
  };
  try {
    if (!adminSub) throw new Error('The new sign-in has no sub');
    for (const g of ['admin', 'hr_staff']) await cognito.send(new AdminAddUserToGroupCommand({ UserPoolId: poolId, Username: v.email, GroupName: g }));
  } catch (e) {
    await undo('groups');
    throw e;
  }
  const at = new Date();
  const iso = at.toISOString();
  for (let attempt = 0; attempt < 3; attempt++) {
    const tenantId = newCompanyId();
    const key = (pk, sk) => ({ pk: { S: pk }, sk: { S: sk } });
    const put = (Item) => ({ Put: { TableName: process.env.TENANTS_TABLE, Item, ConditionExpression: 'attribute_not_exists(pk)' } });
    const departments = STARTING_DEPARTMENTS.map((n) => ({ id: newDepartmentId(), name: n, status: 'ACTIVE' }));
    try {
      await db.send(new TransactWriteItemsCommand({
        TransactItems: [
          put({ ...key(`TENANT#${tenantId}`, 'PROFILE'), tenant_id: { S: tenantId }, name: { S: v.name }, country: { S: v.country }, status: { S: 'ACTIVE' }, created_at: { S: iso }, created_by: { S: v.createdBy }, how: { S: how }, ...(extras.card ?? {}) }),
          put({ ...key(`USER#${adminSub}`, `TENANT#${tenantId}`), tenant_id: { S: tenantId }, created_at: { S: iso } }),
          put({ ...key(`TENANT#${tenantId}`, `HISTORY#${iso}#${ulid(at.getTime())}`), tenant_id: { S: tenantId }, kind: { S: 'CREATED' }, by: { S: v.createdBy }, how: { S: how }, at: { S: iso }, admin_sub: { S: adminSub }, ...(extras.history ?? {}) }),
          put(listItem(tenantId, 1, departments, iso, 'create-company')),
        ],
      }));
      return { tenantId, adminSub };
    } catch (e) {
      // An id clash (the card's own conditional Put refused) gets a new id, up to three tries; any other failure stops here.
      if (e?.name === 'TransactionCanceledException' && e.CancellationReasons?.[0]?.Code === 'ConditionalCheckFailed' && attempt < 2) continue;
      await undo('write');
      throw e;
    }
  }
  throw new Error('unreachable');
}

async function groupsOf(poolId, email) {
  const out = [];
  let next;
  do {
    const page = await cognito.send(new AdminListGroupsForUserCommand({ UserPoolId: poolId, Username: email, NextToken: next }));
    for (const g of page?.Groups ?? []) out.push(g.GroupName);
    next = page?.NextToken;
  } while (next);
  return out.sort();
}

/** The first Administrator of a company, as its card, Member row and invite rows tell it: { sub, email, firstName } or null. */
async function adminOf(tenantId) {
  const hist = await db.send(new QueryCommand({
    TableName: process.env.TENANTS_TABLE, KeyConditionExpression: 'pk = :p AND begins_with(sk, :h)',
    ExpressionAttributeValues: { ':p': { S: `TENANT#${tenantId}` }, ':h': { S: 'HISTORY#' } },
  }));
  const sub = (hist.Items ?? []).find((i) => i.kind?.S === 'CREATED')?.admin_sub?.S;
  return sub ?? null;
}

/** Step 5 (also --resend): a new one-time link for the first Administrator, then the email. Never from a confirmed sign-in. */
export async function sendFirstLink({ tenantId }) {
  if (!TENANT_ID_PATTERN.test(tenantId ?? '')) throw new CompanyRefused('BAD_INPUT', 'Not a company id');
  const poolId = pool();
  const card = (await db.send(new GetItemCommand({ TableName: process.env.TENANTS_TABLE, Key: { pk: { S: `TENANT#${tenantId}` }, sk: { S: 'PROFILE' } }, ConsistentRead: true }))).Item;
  if (!card || card.tenant_id?.S !== tenantId) throw new CompanyRefused('NOT_FOUND', 'No such company');
  // NH-403: the email is from the company, by name. No name: a failed answer, before any link row is written or replaced.
  const from = senderLine(card.name?.S, setting('POSTMARK_SENDER_EMAIL'));
  if (!from) {
    console.error(JSON.stringify({ message: 'NO_COMPANY_NAME', tenantId }));
    throw new CompanyNameMissing();
  }
  const sub = await adminOf(tenantId);
  if (!sub) throw new CompanyRefused('NOT_FOUND', 'No first Administrator on record');
  // The Administrator's address: found by the sub on the history line (never typed again).
  const email = await emailOfSub(poolId, sub);
  if (!email) throw new CompanyRefused('NOT_FOUND', 'The first Administrator has no sign-in');
  const user = await cognito.send(new AdminGetUserCommand({ UserPoolId: poolId, Username: email }));
  if (user?.UserStatus !== 'FORCE_CHANGE_PASSWORD' || user?.Enabled === false) throw new CompanyRefused('CONFIRMED', 'This person has already set a password');
  const firstName = attr(user, 'given_name');
  const now = new Date();
  const createdAt = now.toISOString();
  const employeeId = `company-admin#${tenantId}`;
  const earlier = await db.send(new QueryCommand({
    TableName: process.env.INVITES_TABLE, IndexName: 'employee-index', KeyConditionExpression: 'employee_id = :e', ExpressionAttributeValues: { ':e': { S: employeeId } },
  }));
  for (const item of earlier.Items ?? []) {
    try {
      await db.send(new UpdateItemCommand({
        TableName: process.env.INVITES_TABLE, Key: { token_hash: item.token_hash }, UpdateExpression: 'SET replaced_at = :now',
        ConditionExpression: 'attribute_not_exists(used_at) AND attribute_not_exists(replaced_at)', ExpressionAttributeValues: { ':now': { S: createdAt } },
      }));
    } catch (e) {
      if (e?.name !== 'ConditionalCheckFailedException') throw e;
    }
  }
  const { token, expires } = await putFirstLinkRow({ tenantId, sub, email, firstName, employeeId, createdAt, sentBy: 'create-company', now });
  const link = `${setting('APP_URL').replace(/\/+$/, '')}/set-password#token=${token}`;
  const m = companyAdminEmail({ company: card.name.S, firstName, link, expiresAt: expires.toISOString() });
  const mode = setting('COMPANY_ADMIN_EMAIL_MODE');
  const to = mode === 'ADMIN' ? email : setting('COMPANY_ADMIN_TEST_EMAIL');
  mail ??= new postmark.ServerClient(setting('POSTMARK_API_TOKEN'), { timeout: 20 });
  await mail.sendEmail({ From: from, To: to, Subject: m.subject, HtmlBody: m.html, TextBody: m.text, MessageStream: 'outbound' });
  return { mode, sentTo: mode === 'ADMIN' ? 'administrator' : 'test-address', expiresAt: expires.toISOString(), ...(process.env.COMPANY_ADMIN_TEST_LINK === 'true' ? { link } : {}) };
}

async function emailOfSub(poolId, sub) {
  // Cognito takes a sign-in's id as its username, so the address is read from the sign-in itself (never typed again).
  try {
    return attr(await cognito.send(new AdminGetUserCommand({ UserPoolId: poolId, Username: sub })), 'email');
  } catch (e) {
    if (e?.name === 'UserNotFoundException') return '';
    throw e;
  }
}

/** --check: what is there, read only. */
export async function checkCompany({ tenantId }) {
  if (!TENANT_ID_PATTERN.test(tenantId ?? '')) throw new CompanyRefused('BAD_INPUT', 'Not a company id');
  const poolId = pool();
  const card = (await db.send(new GetItemCommand({ TableName: process.env.TENANTS_TABLE, Key: { pk: { S: `TENANT#${tenantId}` }, sk: { S: 'PROFILE' } }, ConsistentRead: true }))).Item;
  const hist = await db.send(new QueryCommand({
    TableName: process.env.TENANTS_TABLE, KeyConditionExpression: 'pk = :p AND begins_with(sk, :h)', ExpressionAttributeValues: { ':p': { S: `TENANT#${tenantId}` }, ':h': { S: 'HISTORY#' } },
  }));
  const history = (hist.Items ?? []).find((i) => i.kind?.S === 'CREATED');
  const sub = history?.admin_sub?.S ?? '';
  const member = sub ? (await db.send(new GetItemCommand({ TableName: process.env.TENANTS_TABLE, Key: { pk: { S: `USER#${sub}` }, sk: { S: `TENANT#${tenantId}` } }, ConsistentRead: true }))).Item : undefined;
  const deps = (await db.send(new GetItemCommand({ TableName: process.env.TENANTS_TABLE, Key: listKey(tenantId), ConsistentRead: true }))).Item;
  let signIn = 'missing';
  if (sub) {
    try {
      const u = await cognito.send(new AdminGetUserCommand({ UserPoolId: poolId, Username: sub }));
      signIn = u?.UserStatus === 'FORCE_CHANGE_PASSWORD' ? 'waiting-for-password' : 'confirmed';
    } catch (e) {
      if (e?.name !== 'UserNotFoundException') throw e;
    }
  }
  const modules = card?.modules?.SS ?? card?.modules?.L?.map((x) => x.S) ?? [];
  const parts = { card: !!card, member: !!member, history: !!history, departments: !!deps, signIn, modules };
  return { parts, complete: parts.card && parts.member && parts.history && parts.departments && signIn !== 'missing' };
}

/** --cleanup: deletes a stuck sign-in (see D-390.16), or refuses untouched. At most that one sign-in. */
export async function cleanupSignIn({ email }, now = Date.now()) {
  const address = typeof email === 'string' ? email.trim().toLowerCase() : '';
  if (!address) throw new CompanyRefused('BAD_INPUT', 'No address');
  const poolId = pool();
  let user;
  try {
    user = await cognito.send(new AdminGetUserCommand({ UserPoolId: poolId, Username: address }));
  } catch (e) {
    if (e?.name === 'UserNotFoundException') throw new CompanyRefused('NOT_FOUND', 'No such sign-in');
    throw e;
  }
  if (user?.UserStatus !== 'FORCE_CHANGE_PASSWORD' || user?.Enabled === false) throw new CompanyRefused('REFUSED', 'This sign-in is in use');
  const groups = await groupsOf(poolId, address);
  if (groups.some((g) => g !== 'admin' && g !== 'hr_staff')) throw new CompanyRefused('REFUSED', 'This sign-in is in another group');
  const created = Date.parse(user?.UserCreateDate ?? '');
  if (!(now - created > CLEANUP_AFTER_MS)) throw new CompanyRefused('REFUSED', 'This sign-in is too new to be stuck');
  const sub = attr(user, 'sub');
  const rows = await db.send(new QueryCommand({ TableName: process.env.TENANTS_TABLE, KeyConditionExpression: 'pk = :p AND begins_with(sk, :t)', ExpressionAttributeValues: { ':p': { S: `USER#${sub}` }, ':t': { S: 'TENANT#' } } }));
  if ((rows.Items ?? []).length) throw new CompanyRefused('REFUSED', 'This sign-in belongs to a company');
  await cognito.send(new AdminDeleteUserCommand({ UserPoolId: poolId, Username: sub }));
  return { deleted: true };
}

/** NH-396 A: a self sign-up company, made only from a stored, confirmed waiting note (never from a request). */
export async function createSelfSignUpCompany(note) {
  const extras = {
    card: { invite_limit: { N: '20' }, terms_version: { S: note.terms_version }, terms_accepted_at: { S: note.terms_accepted_at } },
    history: { terms_version: { S: note.terms_version } },
  };
  const input = { action: 'create', name: note.company_name, country: note.country, firstName: note.first_name, lastName: note.last_name, email: note.email, createdBy: 'self-sign-up' };
  return createCompany(input, 'self-sign-up', extras);
}

/** The first Administrator's link row: only the token's hash is kept, 7 days. One place writes it, for the Naleko path and for self sign-up. */
async function putFirstLinkRow({ tenantId, sub, email, firstName, employeeId, createdAt, sentBy, now }) {
  const token = randomBytes(32).toString('base64url');
  const expires = new Date(now.getTime() + LINK_SECONDS * 1000);
  await db.send(new PutItemCommand({
    TableName: process.env.INVITES_TABLE,
    Item: {
      token_hash: { S: hashToken(token) }, kind: { S: 'company-admin' }, employee_id: { S: employeeId }, tenant_id: { S: tenantId }, sub: { S: sub },
      email: { S: email }, first_name: { S: firstName }, created_at: { S: createdAt }, expires_at: { S: expires.toISOString() }, sent_by: { S: sentBy },
      ttl: { N: String(Math.floor(expires.getTime() / 1000) + TTL_AFTER) },
    },
    ConditionExpression: 'attribute_not_exists(token_hash)',
  }));
  return { token, expires };
}

/** NH-396 A: the first Administrator's link row for a self sign-up company, with no email. Returns the token. */
export async function issueFirstLink({ tenantId, sub, email, firstName }) {
  const now = new Date();
  const { token } = await putFirstLinkRow({ tenantId, sub, email, firstName, employeeId: `company-admin#${tenantId}`, createdAt: now.toISOString(), sentBy: 'self-sign-up', now });
  return token;
}
