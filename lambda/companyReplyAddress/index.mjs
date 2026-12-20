/**
 * NH-394 (MT-08) step A: the company's reply address (Administrators only).
 *  GET    /v1/admin/company/reply-address               -> { confirmed: { address, at } | null, waiting: { address, sent_at } | null }
 *  PUT    /v1/admin/company/reply-address  { address }  -> stores it as waiting and emails a one-time link to it (test addresses only
 *                                                          while REPLY_CONFIRM_EMAIL_MODE is TEST_ADDRESS)
 *  DELETE /v1/admin/company/reply-address               -> removes the confirmed and the waiting address
 * Order: the admin role on an ID token (403, no AWS call), requireTenant, refuseWhilePaused (PUT, DELETE), then the work.
 * The company only from the sign-in. Logs hold the company id, the route and a result word, never an address or a link.
 */
import { createHash, randomBytes } from 'node:crypto';
import { DynamoDBClient, GetItemCommand, TransactWriteItemsCommand } from '@aws-sdk/client-dynamodb';
import postmark from 'postmark';
import { holds } from '../shared/roles.mjs';
import { requireTenant } from '../shared/tenant.mjs';
import { refuseWhilePaused } from '../shared/paused.mjs';
import { ulid } from '../shared/departments.mjs';
import { EMAIL_PATTERN } from '../shared/interview-emails.mjs';
import { replyAddressEmail } from '../shared/reply-address-email.mjs';

function setting(name) {
  const v = process.env[name];
  if (!v) throw new Error(`Missing setting ${name}`);
  return v;
}
const MODE = process.env.REPLY_CONFIRM_EMAIL_MODE;
if (MODE !== 'TEST_ADDRESS' && MODE !== 'REAL') throw new Error('Missing setting REPLY_CONFIRM_EMAIL_MODE (TEST_ADDRESS or REAL)');
const TABLE = setting('TENANTS_TABLE');
const APP_URL = setting('APP_URL').replace(/\/+$/, '');
const TOKEN = setting('POSTMARK_API_TOKEN');
const SENDER = setting('POSTMARK_SENDER_EMAIL');

const dynamo = new DynamoDBClient({});
let mail;
const HEADERS = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'private, no-store' };
const answer = (statusCode, body) => ({ statusCode, headers: HEADERS, body: JSON.stringify(body) });
const log = (tenantId, route, result) => console.log(JSON.stringify({ event: 'reply_address', tenant_id: tenantId, route, result }));
const cardKey = (tenantId) => ({ pk: { S: `TENANT#${tenantId}` }, sk: { S: 'PROFILE' } });
const LINK_SECONDS = 7 * 24 * 60 * 60;
const PER_DAY = 5;
const MAX_LENGTH = 254;
// eslint-disable-next-line no-control-regex
const BAD = /[\s,<>"'\u0000-\u001f\u007f]/;
// A test address ends in this domain (the same check as isRobotEmail in shared/ai-guard.mjs). It is kept here, not imported, because
// rec-10 AC-8 pins the files that import the AI guard && this function makes no AI call.
const TEST_DOMAIN = '@blackhole.postmarkapp.com';
const isTestAddress = (a) => typeof a === 'string' && a.trim().toLowerCase().endsWith(TEST_DOMAIN);
const saDay = (ms) => new Date(ms + 2 * 3600000).toISOString().slice(0, 10);

function bodyOf(event) {
  let raw = event?.body;
  if (raw === undefined || raw === null || raw === '') return { ok: true, value: undefined };
  if (event?.isBase64Encoded) raw = Buffer.from(raw, 'base64').toString('utf8');
  try { return { ok: true, value: JSON.parse(raw) }; } catch { return { ok: false }; }
}

async function readCard(tenantId) {
  const r = await dynamo.send(new GetItemCommand({ TableName: TABLE, Key: cardKey(tenantId), ConsistentRead: true }));
  const c = r.Item;
  if (!c || c.tenant_id?.S !== tenantId) return null;
  return c;
}
const shapeOf = (c) => ({
  confirmed: c?.reply_address?.S ? { address: c.reply_address.S, at: c.reply_address_confirmed_at?.S ?? null } : null,
  waiting: c?.reply_address_waiting?.S ? { address: c.reply_address_waiting.S, sent_at: c.reply_address_sent_at?.S ?? null } : null,
});
const historyRow = (tenantId, change, by, at) => ({
  Put: {
    TableName: TABLE,
    Item: {
      pk: { S: `TENANT#${tenantId}` }, sk: { S: `REPLYHISTORY#${at.toISOString()}#${ulid(at.getTime())}` }, tenant_id: { S: tenantId },
      kind: { S: 'REPLY_ADDRESS' }, change: { S: change }, by: { S: by }, at: { S: at.toISOString() },
    },
    ConditionExpression: 'attribute_not_exists(pk)',
  },
});
async function write(items) { await dynamo.send(new TransactWriteItemsCommand({ TransactItems: items })); }

function addressOf(body) {
  if (body === undefined || body === null || typeof body !== 'object' || Array.isArray(body)) return { error: answer(400, { error: 'BAD_VALUE', field: 'address' }) };
  const extra = Object.keys(body).filter((k) => k !== 'address').sort();
  if (extra.length) return { error: answer(400, { error: 'NOT_ALLOWED', fields: extra }) };
  if (typeof body.address !== 'string') return { error: answer(400, { error: 'BAD_VALUE', field: 'address' }) };
  const a = body.address.trim().toLowerCase();
  if (!a || a.length > MAX_LENGTH || BAD.test(a) || !EMAIL_PATTERN.test(a)) return { error: answer(400, { error: 'BAD_VALUE', field: 'address' }) };
  return { address: a };
}

const nameOf = (claims) => [claims?.given_name, claims?.family_name].filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim()).join(' ') || String(claims?.email ?? '');

async function put(tenantId, claims, route, body) {
  const got = addressOf(body);
  if (got.error) { log(tenantId, route, 'BAD_VALUE'); return got.error; }
  const card = await readCard(tenantId);
  if (!card) { log(tenantId, route, 'NOT_FOUND'); return answer(404, { error: 'Not found' }); }
  const now = new Date();
  const day = saDay(now.getTime());
  const sends = card.reply_address_sends?.M;
  const count = sends?.day?.S === day ? Number(sends?.count?.N ?? 0) : 0;
  if (count >= PER_DAY) { log(tenantId, route, 'TOO_MANY'); return answer(429, { error: 'TOO_MANY' }); }
  const token = randomBytes(32).toString('base64url');
  const hash = createHash('sha256').update(token, 'utf8').digest('hex');
  const iso = now.toISOString();
  const expires = Math.floor(now.getTime() / 1000) + LINK_SECONDS;
  await write([
    {
      Put: {
        TableName: TABLE,
        Item: { pk: { S: `REPLYLINK#${hash}` }, sk: { S: 'LINK' }, tenant_id: { S: tenantId }, address: { S: got.address }, expires_at: { N: String(expires) }, created_at: { S: iso } },
        ConditionExpression: 'attribute_not_exists(pk)',
      },
    },
    {
      Update: {
        TableName: TABLE, Key: cardKey(tenantId),
        UpdateExpression: 'SET reply_address_waiting = :a, reply_address_sent_at = :now, reply_address_link = :h, reply_address_sends = :s',
        ConditionExpression: 'attribute_exists(pk) AND tenant_id = :t',
        ExpressionAttributeValues: { ':a': { S: got.address }, ':now': { S: iso }, ':h': { S: hash }, ':s': { M: { day: { S: day }, count: { N: String(count + 1) } } }, ':t': { S: tenantId } },
      },
    },
    historyRow(tenantId, 'sent', String(claims.sub), now),
  ]);
  if (MODE === 'REAL' || isTestAddress(got.address)) {
    const company = card.name?.S ?? '';
    const m = replyAddressEmail({ name: nameOf(claims), company, link: `${APP_URL}/reply-address#token=${token}` });
    mail ??= new postmark.ServerClient(TOKEN, { timeout: 20 });
    await mail.sendEmail({ From: SENDER, To: got.address, Subject: m.subject, HtmlBody: m.html, TextBody: m.text, MessageStream: 'outbound' });
    log(tenantId, route, 'SENT');
  } else log(tenantId, route, 'HELD_TEST_ADDRESS');
  return answer(200, shapeOf({ ...card, reply_address_waiting: { S: got.address }, reply_address_sent_at: { S: iso } }));
}

async function remove(tenantId, claims, route, body) {
  if (body !== undefined && body !== null && !(typeof body === 'object' && !Array.isArray(body) && Object.keys(body).length === 0)) {
    return answer(400, { error: 'NOT_ALLOWED', fields: typeof body === 'object' && body ? Object.keys(body).sort() : ['body'] });
  }
  const card = await readCard(tenantId);
  if (!card) { log(tenantId, route, 'NOT_FOUND'); return answer(404, { error: 'Not found' }); }
  if (!card.reply_address && !card.reply_address_waiting && !card.reply_address_link) return answer(200, { confirmed: null, waiting: null });
  await write([
    {
      Update: {
        TableName: TABLE, Key: cardKey(tenantId),
        UpdateExpression: 'REMOVE reply_address, reply_address_confirmed_at, reply_address_waiting, reply_address_sent_at, reply_address_link',
        ConditionExpression: 'attribute_exists(pk) AND tenant_id = :t',
        ExpressionAttributeValues: { ':t': { S: tenantId } },
      },
    },
    historyRow(tenantId, 'removed', String(claims.sub), new Date()),
  ]);
  log(tenantId, route, 'REMOVED');
  return answer(200, { confirmed: null, waiting: null });
}

export const handler = async (event) => {
  const route = event?.routeKey ?? event?.requestContext?.routeKey ?? '';
  if (!holds(event, { roles: ['admin'] })) return answer(403, { error: 'Forbidden' });
  const { tenantId, refusal } = requireTenant(event);
  if (refusal) return { ...refusal, headers: { ...(refusal.headers ?? {}), 'Cache-Control': 'private, no-store' } };
  const claims = event.requestContext.authorizer.jwt.claims;
  try {
    if (route === 'GET /v1/admin/company/reply-address') {
      const card = await readCard(tenantId);
      if (!card) return answer(404, { error: 'Not found' });
      return answer(200, shapeOf(card));
    }
    const paused = refuseWhilePaused(event);
    if (paused) return { ...paused, headers: { ...(paused.headers ?? {}), 'Cache-Control': 'private, no-store' } };
    const parsed = bodyOf(event);
    if (!parsed.ok) return answer(400, { error: 'BAD_VALUE', field: 'body' });
    if (route === 'PUT /v1/admin/company/reply-address') return await put(tenantId, claims, route, parsed.value);
    if (route === 'DELETE /v1/admin/company/reply-address') return await remove(tenantId, claims, route, parsed.value);
    return answer(404, { error: 'Not found' });
  } catch (e) {
    console.error(JSON.stringify({ event: 'reply_address', tenant_id: tenantId, route, result: 'ERROR', error: e?.name ?? 'Error' }));
    return answer(500, { error: 'Something went wrong' });
  }
};
