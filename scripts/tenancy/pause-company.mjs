#!/usr/bin/env node
/**
 * NH-395 (MT-09): Naleko's guided "pause a company" and "lift the pause". Naleko only; no web address does this.
 *   node scripts/tenancy/pause-company.mjs --env dev|prod --tenant <id> --pause --reason "<text>" [--apply]
 *   node scripts/tenancy/pause-company.mjs --env dev|prod --tenant <id> --lift [--apply]
 * It checks the AWS account against --env first, shows what it will do and writes nothing without --apply. With --apply it asks
 * "Go ahead? (yes/no)" (prod: and the word prod). Pause sets the company card's status to PAUSED only if it is ACTIVE; lift sets it back
 * to ACTIVE only if it is PAUSED. Each writes one history row (kind PAUSED or LIFTED) in the same transaction. The card's modules are
 * never touched and nothing is ever deleted. The founding company is refused (D-395.5). Output is ids and plain words, never an email address.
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
const stamp = (d) => `${new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Johannesburg', day: 'numeric', month: 'short', year: 'numeric' }).format(d).replace('Sept', 'Sep')} ${new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Johannesburg', hour: '2-digit', minute: '2-digit', hour12: false }).format(d)}`;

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

// NH-405: ask AWS who this sign-in is before anything else, and refuse unless it is the account --env names.
async function checkAccount() {
  const unknown = 'AWS did not say which account this sign-in is in, so --env could not be checked. Nothing was asked or written.';
  let who;
  try { who = await new STSClient({ region }).send(new GetCallerIdentityCommand({})); } catch { throw new Refused(unknown); }
  if (!who?.Account || !who.Arn) throw new Refused(unknown);
  if (who.Account === ACCOUNTS[env]) return who.Arn;
  if (who.Account === ACCOUNTS.prod) throw new Refused(`--env ${env}, but this AWS sign-in is the prod account. Nothing was asked or written.`);
  if (who.Account === ACCOUNTS.dev) throw new Refused(`--env ${env}, but this AWS sign-in is the dev account. Nothing was asked or written.`);
  throw new Refused(`--env ${env}, but this AWS sign-in is neither the dev nor the prod account. Nothing was asked or written.`);
}

/** The caller's AWS identity name for the history row. A session name that is an email address is left out. */
const identityName = (arn) => String(arn).replace(/\/[^/]*@[^/]*$/, '');

async function main() {
  if (!['dev', 'prod'].includes(env)) throw new Refused('--env must be dev or prod. Nothing was written.');
  const tenantId = opt('--tenant');
  if (!TENANT_ID.test(tenantId ?? '')) throw new Refused('--tenant must be a company id (ten_ and 26 letters or digits). Nothing was written.');
  const pause = args.includes('--pause');
  const lift = args.includes('--lift');
  if (pause === lift) throw new Refused('Give exactly one of --pause or --lift. Nothing was written.');
  const reason = pause ? String(opt('--reason') ?? '').trim() : '';
  if (pause && (!reason || reason.startsWith('--'))) throw new Refused('--pause needs --reason "<text>". Nothing was written.');
  const by = identityName(await checkAccount());

  const ddb = new DynamoDBClient({ region });
  const TableName = tenantsTable(env);
  const key = { pk: { S: `TENANT#${tenantId}` }, sk: { S: 'PROFILE' } };
  const card = (await ddb.send(new GetItemCommand({ TableName, Key: key, ConsistentRead: true }))).Item;
  if (!card || card.tenant_id?.S !== tenantId) throw new Refused(`No company ${tenantId} in ${env}. Nothing was written.`);
  if (card.founding?.BOOL === true) throw new Refused(`${tenantId} is the founding company, which this script does not pause or lift. Nothing was written.`);
  const from = pause ? 'ACTIVE' : 'PAUSED';
  const to = pause ? 'PAUSED' : 'ACTIVE';
  const status = card.status?.S ?? 'none';
  if (status !== from) {
    throw new Refused(pause
      ? `${tenantId} is ${status === 'PAUSED' ? 'already paused' : `not active (status ${status})`}. Nothing was written.`
      : `${tenantId} is not paused (status ${status}). Nothing was written.`);
  }

  if (pause) console.log(`\nCompany ${tenantId}\nThis will: close every module, keep Employee Records open to look at and export only, stop reminder emails, close links sent to outsiders. Nothing is deleted.\n`);
  else console.log(`\nCompany ${tenantId}\nThis will lift the pause. Every module stays as it was. Nothing is deleted.\n`);
  if (!apply) { console.log('Dry run: nothing written. Add --apply to write.'); return; }
  if ((await ask('Go ahead? (yes/no)')).toLowerCase() !== 'yes') { console.log('Stopped. Nothing was written.'); return; }
  if (env === 'prod' && (await ask('Type prod to confirm:')) !== 'prod') { console.log('Stopped. Nothing was written.'); return; }

  const at = new Date();
  const iso = at.toISOString();
  const history = {
    pk: { S: `TENANT#${tenantId}` }, sk: { S: `HISTORY#${iso}#${ulid(at.getTime())}` }, tenant_id: { S: tenantId },
    kind: { S: pause ? 'PAUSED' : 'LIFTED' }, by: { S: by }, at: { S: iso }, ...(pause ? { reason: { S: reason } } : {}),
  };
  try {
    await ddb.send(new TransactWriteItemsCommand({ TransactItems: [
      { Update: {
        TableName, Key: key, UpdateExpression: 'SET #s = :to',
        ConditionExpression: 'tenant_id = :t AND #s = :from AND (attribute_not_exists(founding) OR founding <> :yes)',
        ExpressionAttributeNames: { '#s': 'status' },
        ExpressionAttributeValues: { ':to': { S: to }, ':from': { S: from }, ':t': { S: tenantId }, ':yes': { BOOL: true } },
      } },
      { Put: { TableName, Item: history, ConditionExpression: 'attribute_not_exists(pk)' } },
    ] }));
  } catch (e) {
    if (e?.name === 'TransactionCanceledException') throw new Refused(`${tenantId} changed while this ran. Nothing was written.`);
    throw e;
  }
  console.log(`Done. ${pause ? 'Paused' : 'Lifted'} ${stamp(at)}.`);
}

main().catch((err) => {
  if (err instanceof Refused) {
    console.error(`Refused: ${err.message}`);
    process.exitCode = err.code ?? 2;
  } else {
    console.error(`Failed: ${err?.name ?? 'Error'}`);
    process.exitCode = 1;
  }
});
