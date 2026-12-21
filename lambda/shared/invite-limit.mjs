/**
 * NH-396 step B (practice build, NOT FOR MERGE): the invitation limit of a company Naleko has not met yet.
 * takeInviteSlot(tenantId): one GetItem of the card; with invite_limit, ADD 1 to TENANT#<id> / INVITES#<SAST day> n only while below the limit.
 * Returns null (go on) or the 429 answer. A card read error throws (the caller answers its general failure).
 */
import { DynamoDBClient, GetItemCommand, UpdateItemCommand } from '@aws-sdk/client-dynamodb';
import { json } from './hr-group.mjs';

let client;
const dynamo = () => (client ??= new DynamoDBClient({}));
const DAY_MS = 24 * 60 * 60 * 1000;

/** The day in South Africa (UTC+2, no summer time) as YYYY-MM-DD. */
export const sastDay = (d = new Date()) => new Date(d.getTime() + 2 * 60 * 60 * 1000).toISOString().slice(0, 10);

export async function takeInviteSlot(tenantId) {
  const table = process.env.TENANTS_TABLE;
  let card;
  try {
    card = (await dynamo().send(new GetItemCommand({
      TableName: table,
      Key: { pk: { S: `TENANT#${tenantId}` }, sk: { S: 'PROFILE' } },
      ProjectionExpression: 'tenant_id, invite_limit',
    }))).Item;
  } catch (e) {
    console.error(JSON.stringify({ message: 'Invite limit not read', tenant_id: tenantId, error: e?.name ?? 'Error' }));
    throw e;
  }
  const limit = card?.invite_limit?.N;
  if (limit === undefined) return null;
  const now = new Date();
  try {
    await dynamo().send(new UpdateItemCommand({
      TableName: table,
      Key: { pk: { S: `TENANT#${tenantId}` }, sk: { S: `INVITES#${sastDay(now)}` } },
      UpdateExpression: 'ADD n :one SET expires_at = :exp, tenant_id = :t',
      ConditionExpression: 'attribute_not_exists(n) OR n < :limit',
      ExpressionAttributeValues: {
        ':one': { N: '1' }, ':limit': { N: String(limit) }, ':t': { S: tenantId },
        ':exp': { N: String(Math.floor((now.getTime() + 2 * DAY_MS) / 1000)) },
      },
    }));
  } catch (e) {
    if (e?.name === 'ConditionalCheckFailedException') return json(429, { error: 'INVITE_LIMIT' });
    console.error(JSON.stringify({ message: 'Invite limit not counted', tenant_id: tenantId, error: e?.name ?? 'Error' }));
    throw e;
  }
  return null;
}
