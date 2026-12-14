#!/usr/bin/env node
/**
 * NH-371 (ER-07) step B: arm the due key of New people who were written before every New person carried one (D-371.25, D-371.28).
 * Dev only: refuses any account but the dev one. Dry run by default (counts per company, no write); --apply writes.
 *   node scripts/people/arm-due.mjs [--apply]
 * Companies come from the tenants table (their PROFILE rows); people from one Query on by_company per company. The core-people
 * table is never scanned. Each write is conditional (attribute_not_exists(due)), origin "daily", with no version change. Counts only.
 */
import { DynamoDBClient, GetItemCommand, QueryCommand, ScanCommand, UpdateItemCommand } from '@aws-sdk/client-dynamodb';
import { STSClient, GetCallerIdentityCommand } from '@aws-sdk/client-sts';

const DEV_ACCOUNT = '424556617428';
const args = process.argv.slice(2);
if (args.some((a) => a !== '--apply')) { console.error('usage: node scripts/people/arm-due.mjs [--apply]'); process.exit(2); }
const apply = args.includes('--apply');

let account;
try { account = (await new STSClient({}).send(new GetCallerIdentityCommand({}))).Account; } catch { account = undefined; }
if (account !== DEV_ACCOUNT) { console.error('refused: this script runs on the dev account only; nothing was read or written'); process.exit(2); }

const core = process.env.CORE_PEOPLE_TABLE ?? 'naleko-people-dev-core-people';
const tenants = process.env.TENANTS_TABLE ?? 'naleko-people-dev-tenants';
const db = new DynamoDBClient({});
const companies = [];
let start;
do {
  const page = await db.send(new ScanCommand({ TableName: tenants, FilterExpression: 'sk = :p', ExpressionAttributeValues: { ':p': { S: 'PROFILE' } }, ProjectionExpression: 'pk, tenant_id', ExclusiveStartKey: start }));
  for (const i of page.Items ?? []) { const t = i.tenant_id?.S; if (t && i.pk?.S === `TENANT#${t}`) companies.push(t); }
  start = page.LastEvaluatedKey;
} while (start);

const today = new Date(Date.now() + 2 * 3600 * 1000).toISOString().slice(0, 10);
let total = 0;
let written = 0;
let n = 0;
for (const t of companies) {
  n++;
  let found = 0;
  let s;
  do {
    const page = await db.send(new QueryCommand({ TableName: core, IndexName: 'by_company', KeyConditionExpression: 'tenant_id = :t AND begins_with(list_key, :n)', ExpressionAttributeValues: { ':t': { S: t }, ':n': { S: 'NEW#' } }, ExclusiveStartKey: s }));
    for (const i of page.Items ?? []) {
      if (i.kind?.S !== 'PROFILE' || !i.person_id?.S) continue;
      const pk = `TENANT#${t}#PERSON#${i.person_id.S}`;
      const got = await db.send(new GetItemCommand({ TableName: core, Key: { pk: { S: pk }, sk: { S: 'PROFILE' } }, ProjectionExpression: '#d, #s, tenant_id', ExpressionAttributeNames: { '#d': 'due', '#s': 'status' }, ConsistentRead: true }));
      if (!got.Item || got.Item.due || got.Item.status?.S !== 'NEW' || got.Item.tenant_id?.S !== t) continue;
      found++;
      if (!apply) continue;
      const startDate = i.start_date?.S ?? today;
      try {
        await db.send(new UpdateItemCommand({
          TableName: core, Key: { pk: { S: pk }, sk: { S: 'PROFILE' } },
          UpdateExpression: 'SET #d = :due, #da = :at, origin = :o', ConditionExpression: 'attribute_not_exists(#d) AND tenant_id = :t AND #s = :new',
          ExpressionAttributeNames: { '#d': 'due', '#da': 'due_at', '#s': 'status' },
          ExpressionAttributeValues: { ':due': { S: 'DUE' }, ':at': { S: `${startDate > today ? startDate : today}#${pk}#PROFILE` }, ':t': { S: t }, ':new': { S: 'NEW' }, ':o': { S: 'daily' } },
        }));
        written++;
      } catch (e) { if (e?.name !== 'ConditionalCheckFailedException') throw e; }
    }
    s = page.LastEvaluatedKey;
  } while (s);
  total += found;
  console.log(`company ${n}: ${found} New without a due key`);
}
console.log(`${apply ? 'armed' : 'would arm'}: ${apply ? written : total}`);
