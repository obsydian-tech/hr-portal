#!/usr/bin/env node
/**
 * NH-374 (ER-10).
 * Gives every stored bank account its keyed hash (bank_hash), so the bank change guard can see the same account on another person. Safe to repeat.
 *
 *   node scripts/people/hash-bank-accounts.mjs --env dev|prod [--profile x] [--tenant <ten_id>] [--apply] [--prod-account 937137806477]
 *
 * Default is a dry run (counts only, no write). --apply writes. It reads the key from the secret named in --secret (default naleko/people/bank-hash-key) and
 * stops with no write when the key cannot be read. Only items with a bank account and no bank_hash are touched, with a condition that the account is still
 * the one it read. Output is counts only: never a number, a hash or the key.
 */
import { execFileSync } from 'node:child_process';
import { DynamoDBClient, ScanCommand, UpdateItemCommand } from '@aws-sdk/client-dynamodb';
import { KMSClient, DecryptCommand } from '@aws-sdk/client-kms';
import { SecretsManagerClient, GetSecretValueCommand } from '@aws-sdk/client-secrets-manager';
import { bankDigits, bankHash, bankKey } from '../../lambda/shared/bank-hash.mjs';
import { companyOfKey } from '../../lambda/shared/people-events.mjs';
import { TENANT_ID_PATTERN } from '../../lambda/shared/tenant.mjs';

const PROD_ACCOUNT = '937137806477';
const ACTOR = 'migration:hash-bank-accounts';
const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const env = opt('--env');
const only = opt('--tenant');
const profile = opt('--profile');
const prodAccount = opt('--prod-account');
const apply = args.includes('--apply');
const secretId = opt('--secret') ?? 'naleko/people/bank-hash-key';

const usage = (why) => { console.error(`${why}\nUsage: hash-bank-accounts.mjs --env dev|prod [--profile x] [--tenant <ten_id>] [--apply] [--prod-account ${PROD_ACCOUNT}]`); process.exit(2); };
if (!['dev', 'prod'].includes(env)) usage('--env must be dev or prod.');
if (only !== undefined && !TENANT_ID_PATTERN.test(only)) usage('--tenant must be a company id.');
if (env === 'prod' && apply && prodAccount !== PROD_ACCOUNT) usage('Prod needs --prod-account with the prod account number, after the separate yes.');
if (profile) process.env.AWS_PROFILE = profile;
const region = process.env.AWS_REGION ?? 'af-south-1';

let account;
try {
  account = execFileSync('aws', ['sts', 'get-caller-identity', '--query', 'Account', '--output', 'text', '--region', region], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
} catch { account = undefined; }
if (!account) usage('Could not ask AWS which account this sign-in reaches, so nothing was read or written.');
if (env === 'prod' && account !== PROD_ACCOUNT) usage('--env prod, but this sign-in is not the prod account. Nothing was read or written.');
if (env === 'dev' && account === PROD_ACCOUNT) usage('--env dev, but this sign-in is the prod account. Nothing was read or written.');

const vault = new SecretsManagerClient({ region });
const got = await bankKey(async (id) => (await vault.send(new GetSecretValueCommand({ SecretId: id }))).SecretString, Date.now(), secretId);
if (!got.key) { console.error(`The hash key could not be read (${got.reason}), so nothing was written.`); process.exit(1); }

const ddb = new DynamoDBClient({ region });
const kms = new KMSClient({ region });
const TABLE = `naleko-people-${env}-core-people`;
const counts = {};
const add = (k) => { counts[k] = (counts[k] ?? 0) + 1; };
let failed = false;
let start;
do {
  const page = await ddb.send(new ScanCommand({
    TableName: TABLE, FilterExpression: 'sk = :s AND attribute_exists(bank_account)', ExpressionAttributeValues: { ':s': { S: 'SECURE' } }, ...(start ? { ExclusiveStartKey: start } : {}),
  }));
  start = page.LastEvaluatedKey;
  for (const item of page.Items ?? []) {
    const pk = item.pk?.S;
    const company = companyOfKey(pk);
    if (only !== undefined && company !== only) continue;
    add('bank accounts read');
    if (item.bank_hash?.S) { add('already hashed'); continue; }
    if (!company || item.tenant_id?.S !== company) { add('skipped, company differs'); failed = true; continue; }
    try {
      const out = await kms.send(new DecryptCommand({ CiphertextBlob: Buffer.from(item.bank_account.M.ct.S, 'base64') }));
      const digits = bankDigits(JSON.parse(Buffer.from(out.Plaintext).toString('utf8')).account_number);
      if (!digits) { add('no usable number'); continue; }
      if (!apply) { add('to hash'); continue; }
      await ddb.send(new UpdateItemCommand({
        TableName: TABLE, Key: { pk: { S: pk }, sk: { S: 'SECURE' } },
        ConditionExpression: 'bank_account.ct = :ct AND attribute_not_exists(bank_hash)',
        UpdateExpression: 'SET bank_hash = :h, origin = :o, changed_by = :cb, changed_at = :ca',
        ExpressionAttributeValues: { ':ct': { S: item.bank_account.M.ct.S }, ':h': { S: bankHash(got.key, company, digits) }, ':o': { S: 'migration' }, ':cb': { S: ACTOR }, ':ca': { S: new Date().toISOString() } },
      }));
      add('hashed');
    } catch (e) {
      if (e?.name === 'ConditionalCheckFailedException') add('changed meanwhile'); else { add('unreadable'); failed = true; }
    }
  }
} while (start);
for (const [k, v] of Object.entries(counts)) console.log(`${k}: ${v}`);
process.exit(failed ? 1 : 0);
