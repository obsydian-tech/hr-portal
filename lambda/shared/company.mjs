/**
 * NH-388 step B: the company's name, read from its company card (pk TENANT#<id>, sk PROFILE).
 *
 * companyName(tenantId) answers the card's name as one trimmed line, or '' for a bad id, no card, a card of
 * another company, no name, or a read error. It never throws. The company id is always one the caller already
 * trusts (the sign-in's, or the stored record's), never anything from the body, query, path or headers.
 */
import { DynamoDBClient, GetItemCommand } from '@aws-sdk/client-dynamodb';
import { TENANT_ID_PATTERN } from './tenant.mjs';

const CACHE_MS = 60_000;
const cache = new Map();
let client;
const dynamo = () => (client ??= new DynamoDBClient({}));

export async function companyName(tenantId) {
  if (typeof tenantId !== 'string' || !TENANT_ID_PATTERN.test(tenantId)) return '';
  const hit = cache.get(tenantId);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.name;
  let item;
  try {
    const res = await dynamo().send(new GetItemCommand({
      TableName: process.env.TENANTS_TABLE,
      Key: { pk: { S: `TENANT#${tenantId}` }, sk: { S: 'PROFILE' } },
      ProjectionExpression: 'tenant_id, #name',
      ExpressionAttributeNames: { '#name': 'name' },
    }));
    item = res.Item;
  } catch (err) {
    console.error('Company read failed', { tenantId, error: err?.name ?? 'Error' });
    return '';
  }
  const name = item && item.tenant_id?.S === tenantId ? String(item.name?.S ?? '').replace(/\s+/g, ' ').trim() : '';
  if (name) cache.set(tenantId, { at: Date.now(), name });
  return name;
}
