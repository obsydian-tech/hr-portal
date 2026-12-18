import { DynamoDBClient, GetItemCommand } from '@aws-sdk/client-dynamodb';
/**
 * NH-395 (D-395.3): whether a stored row's company is ACTIVE, read from its company card. Outsider routes (invite links,
 * guest feedback links) have no sign-in, so they read the card themselves. A missing card, a card of another company,
 * or a read error counts as not active (fail closed). Never throws. Kept apart from paused.mjs so that a route that only
 * checks the sign-in's mark does not import a DynamoDB read (the permission check reads shared imports).
 */
let client;
export async function companyActive(tenantId) {
  if (typeof tenantId !== 'string' || !tenantId) return false;
  try {
    const res = await (client ??= new DynamoDBClient({})).send(new GetItemCommand({
      TableName: process.env.TENANTS_TABLE,
      Key: { pk: { S: `TENANT#${tenantId}` }, sk: { S: 'PROFILE' } },
      ProjectionExpression: 'tenant_id, #s',
      ExpressionAttributeNames: { '#s': 'status' },
    }));
    const item = res.Item;
    return !!item && item.tenant_id?.S === tenantId && item.status?.S === 'ACTIVE';
  } catch (err) {
    console.error(JSON.stringify({ message: 'Company card not read', tenant_id: tenantId }));
    return false;
  }
}
