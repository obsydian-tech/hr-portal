#!/usr/bin/env node
/**
 * NH-396 step B (practice build, NOT FOR MERGE): Naleko lifts a company's invitation limit after the call.
 *   node scripts/tenancy/lift-invite-limit.mjs --env dev|prod --tenant <id> [--apply]
 */
import { createInterface } from 'node:readline';
import { randomBytes } from 'node:crypto';
import { DynamoDBClient, GetItemCommand, TransactWriteItemsCommand } from '@aws-sdk/client-dynamodb';
import { STSClient, GetCallerIdentityCommand } from '@aws-sdk/client-sts';
import { Refused, TENANT_ID, tenantsTable } from './lib/set-modules.mjs';

const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const env = opt('--env');
const apply = args.includes('--apply');
const region = process.env.AWS_REGION ?? 'af-south-1';
const ACCOUNTS = { dev: '424556617428', prod: '937137806477' };
const day = (d) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Johannesburg', day: 'numeric', month: 'short', year: 'numeric' }).format(d).replace('Sept', 'Sep');

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
function ulid(now = Date.now()) {
  let time = '';
  let t = now;
  for (let i = 0; i < 10; i++) { time = CROCKFORD[t % 32] + time; t = Math.floor(t / 32); }
  const bytes = randomBytes(16);
  let rand = '';
  for (let i = 0; i < 16; i++) rand += CROCKFORD[bytes[i] % 32];
  return time + rand;
}

const lines = createInterface({ input: process.stdin })[Symbol.asyncIterator]();
async function ask(question) {
  process.stdout.write(`${question} `);
  const { value, done } = await lines.next();
  if (done) throw new Refused('No answer was given. Nothing was written.');
  process.stdout.write('\n');
  return String(value).trim();
}

async function checkAccount() {
  let who;
  try { who = await new STSClient({ region }).send(new GetCallerIdentityCommand({})); } catch { throw new Refused('The AWS account could not be read. Nothing was written.'); }
  if (!who?.Account || !who.Arn) throw new Refused('The AWS account could not be read. Nothing was written.');
  if (who.Account !== ACCOUNTS[env]) throw new Refused(`--env ${env} does not match this AWS sign-in. Nothing was written.`);
  return who.Arn;
}
const identityName = (arn) => String(arn).replace(/\/[^/]*@[^/]*$/, '');

async function main() {
  if (!['dev', 'prod'].includes(env)) throw new Refused('--env must be dev or prod. Nothing was written.');
  const tenantId = opt('--tenant');
  if (!TENANT_ID.test(tenantId ?? '')) throw new Refused('--tenant must be a company id. Nothing was written.');
  const by = identityName(await checkAccount());
  const ddb = new DynamoDBClient({ region });
  const TableName = tenantsTable(env);
  const key = { pk: { S: `TENANT#${tenantId}` }, sk: { S: 'PROFILE' } };
  const card = (await ddb.send(new GetItemCommand({ TableName, Key: key, ConsistentRead: true }))).Item;
  if (!card || card.tenant_id?.S !== tenantId) throw new Refused(`No company ${tenantId} in ${env}. Nothing was written.`);
  if (card.invite_limit === undefined) throw new Refused(`${tenantId} has no daily limit. Nothing was written.`);
  const name = String(card.name?.S ?? '').replace(/\s+/g, ' ').trim();
  const at = new Date();
  console.log(`\nCompany: ${name}\nMet on: ${day(at)}\n`);
  if (!apply) { console.log('Dry run: nothing written. Add --apply to write.'); return; }
  if ((await ask('Go ahead? (yes/no)')).toLowerCase() !== 'yes') { console.log('Stopped. Nothing was written.'); return; }
  if (env === 'prod' && (await ask('Type prod to confirm:')) !== 'prod') { console.log('Stopped. Nothing was written.'); return; }
  const iso = at.toISOString();
  try {
    await ddb.send(new TransactWriteItemsCommand({ TransactItems: [
      { Update: { TableName, Key: key, UpdateExpression: 'REMOVE invite_limit SET met_at = :at', ConditionExpression: 'tenant_id = :t AND attribute_exists(invite_limit)', ExpressionAttributeValues: { ':at': { S: iso }, ':t': { S: tenantId } } } },
      { Put: { TableName, Item: { pk: { S: `TENANT#${tenantId}` }, sk: { S: `HISTORY#${iso}#${ulid(at.getTime())}` }, tenant_id: { S: tenantId }, kind: { S: 'LIMIT_LIFTED' }, by: { S: by }, at: { S: iso } }, ConditionExpression: 'attribute_not_exists(pk)' } },
    ] }));
  } catch (e) {
    if (e?.name === 'TransactionCanceledException') throw new Refused(`${tenantId} changed while this ran. Nothing was written.`);
    throw e;
  }
  console.log(`Done. No daily limit for ${name}.`);
}

main().catch((err) => {
  if (err instanceof Refused) { console.error(`Refused: ${err.message}`); process.exitCode = err.code ?? 2; }
  else { console.error(`Failed: ${err?.name ?? 'Error'}`); process.exitCode = 1; }
});
