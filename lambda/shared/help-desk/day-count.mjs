/** NH-505: the daily count of files checked for one person, in one company. NH-535 adds a kind here. */
import { DynamoDBClient, UpdateItemCommand } from '@aws-sdk/client-dynamodb';
import { marshall } from '@aws-sdk/util-dynamodb';
import { sastDay } from './access.mjs';
import * as keys from './keys.mjs';

const db = new DynamoDBClient({});
export const LIMITS = { 'files-own': 20, 'files-hr': 100 };

/** Adds one, only while below the limit. True: go on. */
export async function takeOne(tenantId, person, kind) {
  const now = Date.now();
  try {
    await db.send(new UpdateItemCommand({
      TableName: process.env.HELP_DESK_TABLE, Key: marshall(keys.dayCount(tenantId, sastDay(now), person, kind)),
      UpdateExpression: 'ADD n :one SET expires_at = :exp, tenant_id = :t', ConditionExpression: 'attribute_not_exists(n) OR n < :limit',
      ExpressionAttributeValues: marshall({ ':one': 1, ':limit': LIMITS[kind], ':t': tenantId, ':exp': Math.floor(now / 1000) + 172_800 }),
    }));
    return true;
  } catch (e) { if (e?.name === 'ConditionalCheckFailedException') return false; throw e; }
}
