#!/usr/bin/env node
/**
 * NH-250: removes the expiry date (expiresAt) still sitting on old, inactive setting versions, so DynamoDB stops purging them.
 *   node scripts/recruitment/remove-config-expiry.mjs --env dev|prod [--apply]
 * Without --apply nothing is written. Output is counts only. Exit 0 done; 1 a row stopped or failed; 2 bad arguments.
 */
import { DynamoDBClient, ScanCommand, UpdateItemCommand } from '@aws-sdk/client-dynamodb';
import { marshall, unmarshall } from '@aws-sdk/util-dynamodb';

const args = process.argv.slice(2);
const known = ['--env', 'dev', 'prod', '--apply'];
const envAt = args.indexOf('--env');
const env = envAt >= 0 ? args[envAt + 1] : undefined;
if (!['dev', 'prod'].includes(env) || args.some((a) => !known.includes(a)) || args.filter((a) => a === '--env').length !== 1) {
  console.error('Usage: remove-config-expiry.mjs --env dev|prod [--apply]');
  process.exit(2);
}
const apply = args.includes('--apply');
const TABLE = process.env.CONFIG_TABLE_NAME ?? 'talent-flow-config';
const ddb = new DynamoDBClient({ region: process.env.AWS_REGION ?? 'af-south-1' });
const n = { scanned: 0, withExpiry: 0, change: 0, past: 0, stopped: 0, failed: 0, leftAlone: 0 };
const now = Math.floor(Date.now() / 1000);
let key;
do {
  const page = await ddb.send(new ScanCommand({ TableName: TABLE, ExclusiveStartKey: key }));
  for (const item of page.Items ?? []) {
    n.scanned++;
    const r = unmarshall(item);
    if (r.expiresAt === undefined) continue;
    n.withExpiry++;
    if (!/^TENANT#/.test(String(r.PK)) || !/^CONFIG#[A-Z_]+#v\d+$/.test(String(r.SK))) continue;
    if (r.GSI1PK !== undefined || r.isActive === true) { n.stopped++; continue; }
    if (Number(r.expiresAt) <= now) n.past++;
    if (!apply) { n.change++; continue; }
    try {
      await ddb.send(new UpdateItemCommand({
        TableName: TABLE, Key: marshall({ PK: r.PK, SK: r.SK }), UpdateExpression: 'REMOVE expiresAt',
        ConditionExpression: 'attribute_exists(expiresAt) AND attribute_not_exists(GSI1PK) AND (attribute_not_exists(isActive) OR isActive = :false)',
        ExpressionAttributeValues: marshall({ ':false': false }),
      }));
      n.change++;
    } catch (e) {
      if (e?.name === 'ConditionalCheckFailedException') n.leftAlone++;
      else n.failed++;
    }
  }
  key = page.LastEvaluatedKey;
} while (key);
console.log(`env=${env} mode=${apply ? 'apply' : 'dry run'}`);
console.log(`rows scanned: ${n.scanned}`);
console.log(`rows with an expiry: ${n.withExpiry}`);
console.log(`${apply ? 'rows changed' : 'rows would change'}: ${n.change}`);
console.log(`rows already past their expiry: ${n.past}`);
console.log(`rows left alone: ${n.leftAlone}`);
console.log(`rows stopped: ${n.stopped}`);
console.log(`rows failed: ${n.failed}`);
process.exit(n.stopped || n.failed ? 1 : 0);
