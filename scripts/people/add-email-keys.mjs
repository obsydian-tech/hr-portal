#!/usr/bin/env node
/**
 * NH-449 step B: give people written before email_key their lookup key (the by_work_email index), and put a wrong or left-over key right.
 * Dry run by default; --apply writes email_key and nothing else; --check exits 1 when a key is missing or wrong. A production run needs
 * --prod-account. Counts only: no name, address, sign-in id, company or person id is printed, also when a call fails.
 *   node scripts/people/add-email-keys.mjs --env dev|prod [--apply | --check] [--prod-account <id>]
 * Companies come from the tenants table; people from one by_company Query per company (which does not project email_key, so each person's
 * PROFILE is read once). core-people is never scanned.
 */
import { DynamoDBClient, ScanCommand, GetItemCommand, QueryCommand, UpdateItemCommand } from '@aws-sdk/client-dynamodb';
import { STSClient, GetCallerIdentityCommand } from '@aws-sdk/client-sts';
import { emailKey, personKey } from '../../lambda/shared/people-items.mjs';

const ACCOUNTS = { dev: '424556617428', prod: '937137806477' };
const args = process.argv.slice(2);
const usage = (msg) => { console.error(`usage: --env dev|prod [--apply | --check] [--prod-account <id>]${msg ? ` (${msg})` : ''}`); process.exit(2); };
const envAt = args.indexOf('--env');
const env = envAt >= 0 ? args[envAt + 1] : undefined;
if (!ACCOUNTS[env]) usage('no --env');
const apply = args.includes('--apply');
const check = args.includes('--check');
if (apply && check) usage('one mode');
const pa = args.indexOf('--prod-account');
const prodAccount = pa >= 0 ? args[pa + 1] : undefined;
const known = new Set(['--env', env, '--apply', '--check', '--prod-account', prodAccount]);
if (args.some((a) => !known.has(a))) usage('unknown argument');
if (env === 'prod' && prodAccount !== ACCOUNTS.prod) usage('a prod run needs --prod-account with the prod account id');

let account;
try { account = (await new STSClient({}).send(new GetCallerIdentityCommand({}))).Account; } catch { account = undefined; }
if (!account) { console.error('refused: the account could not be checked'); process.exit(2); }
if (account !== ACCOUNTS[env]) { console.error('refused: this login is not in the account --env names'); process.exit(2); }

const T = { tenants: `naleko-people-${env}-tenants`, core: `naleko-people-${env}-core-people` };
const db = new DynamoDBClient({});
const S = (a) => (a && 'S' in a ? a.S : undefined);
const all = async (make) => { const out = []; let start; do { const page = await db.send(make(start)); out.push(...(page.Items ?? [])); start = page.LastEvaluatedKey; } while (start); return out; };

const done = apply ? 'written' : check ? 'missing' : 'would_write';
const counts = { people: 0, no_work_email: 0, already: 0, [done]: 0, changed: 0, error: 0 };
// The error's name only: a message can hold a key, and these run logs are public.
const failed = (what, err) => { counts.error++; console.error(`failed: ${what} (${err?.name ?? 'Error'})`); };

let companies = [];
try {
  companies = (await all((ExclusiveStartKey) => new ScanCommand({ TableName: T.tenants, FilterExpression: 'sk = :p', ExpressionAttributeValues: { ':p': { S: 'PROFILE' } }, ProjectionExpression: 'pk, tenant_id', ExclusiveStartKey })))
    .filter((i) => S(i.tenant_id) && S(i.pk) === `TENANT#${S(i.tenant_id)}`).map((i) => S(i.tenant_id));
} catch (err) { failed('reading the companies', err); }

/** The one write: email_key only, and only while the work email is still the one that was read. */
function keyWrite(key, want, address) {
  const values = {};
  let condition = 'attribute_exists(pk) AND attribute_not_exists(work_email)';
  if (address !== undefined) { condition = 'work_email = :w'; values[':w'] = address; }
  if (want) values[':k'] = { S: want };
  return new UpdateItemCommand({
    TableName: T.core,
    Key: key,
    UpdateExpression: want ? 'SET email_key = :k' : 'REMOVE email_key',
    ConditionExpression: condition,
    ...(Object.keys(values).length ? { ExpressionAttributeValues: values } : {}),
  });
}

async function onePerson(tenantId, personId) {
  const key = { pk: { S: personKey(tenantId, personId) }, sk: { S: 'PROFILE' } };
  const { Item } = await db.send(new GetItemCommand({ TableName: T.core, Key: key, ProjectionExpression: 'work_email, email_key', ConsistentRead: true }));
  if (!Item) return;
  counts.people++;
  const want = emailKey(tenantId, S(Item.work_email));
  const have = S(Item.email_key);
  if (!want && have === undefined) { counts.no_work_email++; return; }
  if (want && have === want) { counts.already++; return; }
  if (!apply) { counts[done]++; return; }
  try {
    await db.send(keyWrite(key, want, Item.work_email));
    counts.written++;
  } catch (err) {
    if (err?.name !== 'ConditionalCheckFailedException') throw err;
    counts.changed++;
  }
}

for (const tenantId of companies) {
  let people = [];
  try {
    people = (await all((ExclusiveStartKey) => new QueryCommand({ TableName: T.core, IndexName: 'by_company', KeyConditionExpression: 'tenant_id = :t', ExpressionAttributeValues: { ':t': { S: tenantId } }, ExclusiveStartKey })))
      .filter((i) => S(i.kind) === 'PROFILE' && S(i.person_id)).map((i) => S(i.person_id));
  } catch (err) { failed("reading a company's people", err); }
  for (const personId of people) {
    try { await onePerson(tenantId, personId); } catch (err) { failed('a person', err); }
  }
}

for (const [label, n] of Object.entries(counts)) console.log(`${label}: ${n}`);
if (counts.error > 0 || (check && counts[done] > 0)) process.exit(1);
