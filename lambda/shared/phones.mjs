/**
 * NH-527 (PH-07): the phones that signed-in people have told us to send alerts to. One row per phone. This file holds the key, the
 * checks on what the phone sends, the 30 days, and the only two writes (one PutItem, one DeleteItem). NH-528 sends alerts and uses
 * the same key. This card never contacts Apple.
 *
 * D-527.2: the row is keyed by the PHONE (PHONE# and the SHA-256 of the token), not by the company. This is a deliberate exception to rule 6
 * in tenant.mjs ("a new table keys its rows with tenantKey"). A phone used by A in company 1 and then by B in company 2 must leave A's
 * list in the same write. With company keys there would be two rows, and a moment (or a failed second write) in which A's alerts reach
 * B's phone. The wall between companies is kept by the index key (person_key starts with the company) and by the condition on every
 * write. Do not "correct" the key.
 *
 * D-527.3: the newer sign-in wins. A request with an older sign-in time than the row's is refused (409), whoever sends it, the same
 * person included, so a late request cannot take a phone back or set the time back.
 * D-527.4: a row ends 30 days after the sign-in (expires_at), which is when the phone is signed out anyway. Every reader checks expires_at.
 */
import { createHash } from 'node:crypto';
import { DeleteItemCommand, DynamoDBClient, PutItemCommand } from '@aws-sdk/client-dynamodb';
import { stampTenant, tenantKey } from './tenant.mjs';

export const SIGN_IN_DAYS = 30;
export const SERVICES = ['test', 'live'];
const TOKEN = /^[0-9a-fA-F]{64,200}$/;
const PLATFORMS = ['ios', 'android'];
// NH-553: a Firebase Installation ID. Google says to treat it as opaque, and its capitals matter.
const ANDROID_ID = /^[A-Za-z0-9_\-:.]{8,400}$/;

let shared;
const clientOf = () => (shared ??= new DynamoDBClient({}));

/** The table's name, from the one setting. A function without it stops at the start; nothing guesses a name. */
export function phonesTable() {
  const name = process.env.PHONES_TABLE;
  if (typeof name !== 'string' || name === '') throw new Error('PHONES_TABLE is not set');
  return name;
}

/**
 * The row's key: PHONE# and a SHA-256 as 64 hex characters. An iPhone's is of the lower-case token. An Android phone's (NH-553) is of
 * `android:` and the ID exactly as sent, so that the same text from the two kinds of phone makes two rows.
 */
export const phoneKey = (token, platform = 'ios') => `PHONE#${createHash('sha256').update(platform === 'android' ? `android:${token}` : token.toLowerCase(), 'utf8').digest('hex')}`;

/** The sign-in time in seconds from the token's auth_time: a whole number above 0, or text of digits only that reads as one. null otherwise. */
export function signedInAt(value) {
  let n = null;
  if (typeof value === 'number') n = value;
  else if (typeof value === 'string' && /^[0-9]+$/.test(value)) n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

/**
 * The body as text of a plain JSON object, checked field by field. Returns { value } or { field }, the first wrong field in this order:
 * body (not an object, or over 2,000 characters), an unknown field's own name cut at 40 characters, platform, token, service. The value is never repeated.
 * No `platform` means ios (NH-553, D-553.6). An Android phone has no service.
 */
export function readBody(event, { withService }) {
  let text = typeof event?.body === 'string' ? event.body : '';
  if (event?.isBase64Encoded && text) text = Buffer.from(text, 'base64').toString('utf8');
  if (text === '' || text.length > 2000) return { field: 'body' };
  let body;
  try { body = JSON.parse(text); } catch { return { field: 'body' }; }
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return { field: 'body' };
  const known = withService ? ['platform', 'token', 'service'] : ['platform', 'token'];
  const unknown = Object.keys(body).find((k) => !known.includes(k));
  if (unknown !== undefined) return { field: unknown.slice(0, 40) };
  const platform = Object.hasOwn(body, 'platform') ? body.platform : 'ios';
  if (!PLATFORMS.includes(platform)) return { field: 'platform' };
  if (platform === 'android') {
    if (typeof body.token !== 'string' || !ANDROID_ID.test(body.token)) return { field: 'token' };
    if (Object.hasOwn(body, 'service')) return { field: 'service' };
    return { value: { platform, token: body.token } };
  }
  if (typeof body.token !== 'string' || !TOKEN.test(body.token) || body.token.length % 2 !== 0) return { field: 'token' };
  if (withService && !SERVICES.includes(body.service)) return { field: 'service' };
  return { value: { platform, token: body.token.toLowerCase(), service: body.service } };
}

const ABOUT = (error) => ({ error: error?.name ?? 'Error' });

/** One write that replaces the whole row if there is none or the sign-in on it is not newer than mine. */
export async function putPhone({ tenantId, sub, token, platform = 'ios', service, signedIn, now }) {
  const expires = signedIn + SIGN_IN_DAYS * 24 * 3600;
  const row = stampTenant({ pk: phoneKey(token, platform), user_id: sub, person_key: tenantKey(tenantId, 'SIGNIN', sub), device_token: token, platform, registered_at: now.toISOString() }, tenantId);
  const Item = {
    pk: { S: row.pk }, tenant_id: { S: row.tenant_id }, user_id: { S: row.user_id }, person_key: { S: row.person_key }, device_token: { S: row.device_token },
    platform: { S: row.platform }, ...(platform === 'ios' ? { service: { S: service } } : {}), registered_at: { S: row.registered_at }, signed_in_at: { N: String(signedIn) }, expires_at: { N: String(expires) },
  };
  try {
    await clientOf().send(new PutItemCommand({
      TableName: process.env.PHONES_TABLE, Item, ConditionExpression: 'attribute_not_exists(pk) OR signed_in_at <= :mine', ExpressionAttributeValues: { ':mine': { N: String(signedIn) } },
    }));
    return { result: 'REGISTERED', until: new Date(expires * 1000).toISOString() };
  } catch (error) {
    if (error?.name === 'ConditionalCheckFailedException') return { result: 'NEWER_SIGN_IN' };
    return { result: 'ERROR', ...ABOUT(error) };
  }
}

/** One delete of the caller's own row. Not there, someone else's, another company's: all the same answer. */
export async function deletePhone({ tenantId, sub, token, platform = 'ios' }) {
  try {
    await clientOf().send(new DeleteItemCommand({
      TableName: process.env.PHONES_TABLE, Key: { pk: { S: phoneKey(token, platform) } }, ConditionExpression: 'tenant_id = :t AND user_id = :u', ExpressionAttributeValues: { ':t': { S: tenantId }, ':u': { S: sub } },
    }));
    return { result: 'REMOVED' };
  } catch (error) {
    if (error?.name === 'ConditionalCheckFailedException') return { result: 'NOT_THERE' };
    return { result: 'ERROR', ...ABOUT(error) };
  }
}
