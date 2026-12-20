/**
 * NH-394 (MT-08) step A: the public reply address link (no sign-in).
 *  POST /v1/reply-address/check    { token } -> { status: 'ok', company, logo?, colour? } | { status: 'expired' | 'used' | 'unavailable' }
 *  POST /v1/reply-address/confirm  { token } -> { status: 'confirmed' } | { status: 'expired' | 'used' | 'unavailable' }
 * Check only reads; confirm (the page's button) writes. The company comes from the stored link row only. Only the SHA-256 of the
 * secret is stored. No answer and no log line holds the address, the link or the secret.
 */
import { createHash } from 'node:crypto';
import { DynamoDBClient, GetItemCommand, TransactWriteItemsCommand } from '@aws-sdk/client-dynamodb';
import { ulid } from '../shared/departments.mjs';

const dynamo = new DynamoDBClient({});
const HEADERS = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'private, no-store' };
const answer = (statusCode, body) => ({ statusCode, headers: HEADERS, body: JSON.stringify(body) });
const log = (tenantId, route, result) => console.log(JSON.stringify({ event: 'reply_address_link', tenant_id: tenantId, route, result }));
const SHAPE = /^[A-Za-z0-9_-]{43}$/;
const HEX = /^[0-9A-F]{6}$/;
const SHADES = { everywhere: ['header', 'header_text', 'bold', 'hovered', 'pressed'], header: ['header', 'header_text'] };
const cardKey = (tenantId) => ({ pk: { S: `TENANT#${tenantId}` }, sk: { S: 'PROFILE' } });

function bodyOf(event) {
  let raw = event?.body;
  if (!raw) return null;
  try {
    if (event?.isBase64Encoded) raw = Buffer.from(raw, 'base64').toString('utf8');
    const b = JSON.parse(raw);
    return b && typeof b === 'object' && !Array.isArray(b) ? b : null;
  } catch { return null; }
}
function colourOf(item) {
  if (!item.colour) return null;
  const use = item.colour_use?.S;
  const need = SHADES[use];
  const side = (m) => (m?.M ? Object.fromEntries(Object.entries(m.M).map(([k, v]) => [k, v?.S])) : null);
  const light = side(item.colour_shades?.M?.light);
  const dark = side(item.colour_shades?.M?.dark);
  const ok = !!need && [light, dark].every((o) => o && need.every((k) => typeof o[k] === 'string' && HEX.test(o[k])));
  if (!ok) return null;
  const pick = (o) => Object.fromEntries(need.map((k) => [k, o[k]]));
  return { use, light: pick(light), dark: pick(dark) };
}
function logoOf(item, tenantId) {
  const id = item.logo_id?.S;
  if (typeof id !== 'string' || !/^[0-9a-f]{32}$/.test(id)) return null;
  const base = `${process.env.LOGO_BASE_URL}/logos/${tenantId}/${id}`;
  return { header: `${base}/header.png`, large: `${base}/large.png` };
}

async function get(key) {
  return (await dynamo.send(new GetItemCommand({ TableName: process.env.TENANTS_TABLE, Key: key, ConsistentRead: true }))).Item;
}

/** The link's state: { status, row?, card?, hash? }. */
async function stateOf(token) {
  if (typeof token !== 'string' || !SHAPE.test(token)) return { status: 'expired' };
  const hash = createHash('sha256').update(token, 'utf8').digest('hex');
  const row = await get({ pk: { S: `REPLYLINK#${hash}` }, sk: { S: 'LINK' } });
  const tenantId = row?.tenant_id?.S;
  if (!row || !tenantId) return { status: 'expired' };
  if (Number(row.expires_at?.N ?? 0) * 1000 <= Date.now()) return { status: 'expired', tenantId };
  const card = await get(cardKey(tenantId));
  if (!card || card.tenant_id?.S !== tenantId || card.status?.S !== 'ACTIVE') return { status: 'unavailable', tenantId };
  if (row.used_at?.S || card.reply_address_link?.S !== hash || card.reply_address_waiting?.S !== row.address?.S) return { status: 'used', tenantId };
  return { status: 'ok', tenantId, row, card, hash };
}

export const handler = async (event) => {
  const route = event?.routeKey ?? event?.requestContext?.routeKey ?? '';
  const body = bodyOf(event);
  if (!body) return answer(400, { error: 'The request body is missing or not valid' });
  let tenantId = '';
  try {
    const s = await stateOf(body.token);
    tenantId = s.tenantId ?? '';
    if (s.status !== 'ok') { log(tenantId, route, s.status.toUpperCase()); return answer(200, { status: s.status }); }
    if (route === 'POST /v1/reply-address/check') {
      const name = String(s.card.name?.S ?? '').replace(/\s+/g, ' ').trim();
      const logo = logoOf(s.card, tenantId);
      const colour = colourOf(s.card);
      log(tenantId, route, 'OK');
      return answer(200, { status: 'ok', company: name, ...(logo ? { logo } : {}), ...(colour ? { colour } : {}) });
    }
    if (route !== 'POST /v1/reply-address/confirm') return answer(404, { error: 'Not found' });
    const at = new Date();
    const iso = at.toISOString();
    try {
      await dynamo.send(new TransactWriteItemsCommand({
        TransactItems: [
          {
            Update: {
              TableName: process.env.TENANTS_TABLE, Key: cardKey(tenantId),
              UpdateExpression: 'SET reply_address = :a, reply_address_confirmed_at = :now REMOVE reply_address_waiting, reply_address_sent_at, reply_address_link',
              ConditionExpression: 'tenant_id = :t AND reply_address_link = :h AND reply_address_waiting = :a AND #s = :active',
              ExpressionAttributeNames: { '#s': 'status' },
              ExpressionAttributeValues: { ':a': s.row.address, ':now': { S: iso }, ':t': { S: tenantId }, ':h': { S: s.hash }, ':active': { S: 'ACTIVE' } },
            },
          },
          {
            Update: {
              TableName: process.env.TENANTS_TABLE, Key: { pk: { S: `REPLYLINK#${s.hash}` }, sk: { S: 'LINK' } },
              UpdateExpression: 'SET used_at = :now', ConditionExpression: 'attribute_exists(pk) AND attribute_not_exists(used_at)',
              ExpressionAttributeValues: { ':now': { S: iso } },
            },
          },
          {
            Put: {
              TableName: process.env.TENANTS_TABLE,
              Item: {
                pk: { S: `TENANT#${tenantId}` }, sk: { S: `REPLYHISTORY#${iso}#${ulid(at.getTime())}` }, tenant_id: { S: tenantId },
                kind: { S: 'REPLY_ADDRESS' }, change: { S: 'confirmed' }, by: { S: 'link' }, at: { S: iso },
              },
              ConditionExpression: 'attribute_not_exists(pk)',
            },
          },
        ],
      }));
    } catch (e) {
      if (e?.name === 'TransactionCanceledException' || e?.name === 'ConditionalCheckFailedException') { log(tenantId, route, 'USED'); return answer(200, { status: 'used' }); }
      throw e;
    }
    log(tenantId, route, 'CONFIRMED');
    return answer(200, { status: 'confirmed' });
  } catch (e) {
    console.error(JSON.stringify({ event: 'reply_address_link', tenant_id: tenantId, route, result: 'ERROR', error: e?.name ?? 'Error' }));
    return answer(500, { error: 'Something went wrong' });
  }
};
