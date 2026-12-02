#!/usr/bin/env node
/**
 * REC-03.3: folds the old stage names in one company's stored time limits (SLA_THRESHOLDS) into the six stage codes.
 *
 *   node scripts/recruitment/fold-stage-limits.mjs --env dev|prod --tenant <ten_ id> [--profile x] [--apply|--check]
 *                                                  [--prod-account 937137806477]
 *
 * Default is a dry run: it says whether the active version would be folded and writes nothing.
 * --apply, when the active version holds an old name, writes in one transaction version N+1 holding foldStageLimits(data,
 *   'same-as-read') (the longest of a code and its old names, as the hourly check reads them, so no limit changes), turns version N
 *   off and writes the audit row the settings screen writes. Version N stays, with no expiry: candidates locked to it keep reading it.
 *   A second apply changes nothing. On prod, --apply needs --prod-account 937137806477 as well (Iggie's separate yes).
 * --check exits 1 while the active version holds an old name, 0 otherwise.
 * Only rows of --tenant are read or written. Before any read, the account the sign-in reaches is checked against --env; if it
 * cannot be found out, nothing is read or written. Output is counts only: no hours and no stage names.
 */
import { execFileSync } from 'node:child_process';
import { DynamoDBClient, QueryCommand, TransactWriteItemsCommand } from '@aws-sdk/client-dynamodb';
import { marshall, unmarshall } from '@aws-sdk/util-dynamodb';
import { foldStageLimits, holdsOldStage } from '../../lambda/shared/recruitment-settings.mjs';
import { TENANT_ID } from '../tenancy/lib/set-modules.mjs';

const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const env = opt('--env');
const tenant = opt('--tenant');
const profile = opt('--profile');
const prodAccount = opt('--prod-account');
const mode = args.includes('--apply') ? 'apply' : args.includes('--check') ? 'check' : 'dry';
const PROD_ACCOUNT = '937137806477';
const TABLE = process.env.CONFIG_TABLE_NAME ?? 'talent-flow-config';
const TYPE = 'SLA_THRESHOLDS';

function usage(why) {
  console.error(`${why}\nUsage: fold-stage-limits.mjs --env dev|prod --tenant <ten_ id> [--profile x] [--apply|--check] [--prod-account ${PROD_ACCOUNT}]`);
  process.exit(2);
}
if (!['dev', 'prod'].includes(env)) usage('--env must be dev or prod.');
if (!TENANT_ID.test(tenant ?? '')) usage('--tenant must be a company id (ten_ and 26 lowercase letters or digits).');
if (env === 'prod' && mode === 'apply' && prodAccount !== PROD_ACCOUNT) usage('Prod needs --prod-account with the prod account number, after the separate yes.');
if (profile) process.env.AWS_PROFILE = profile;

const region = process.env.AWS_REGION ?? 'af-south-1';

// The account the sign-in really reaches must match --env, before anything is read or written. No answer is no go.
let account;
try {
  account = execFileSync('aws', ['sts', 'get-caller-identity', '--query', 'Account', '--output', 'text', '--region', region], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
} catch {
  usage('Could not ask AWS which account this sign-in reaches. Nothing was read or written.');
}
if (!/^\d{12}$/.test(account ?? '')) usage('AWS gave no account for this sign-in. Nothing was read or written.');
if (env === 'prod' && account !== PROD_ACCOUNT) usage('--env prod, but this sign-in is not the prod account. Nothing was read or written.');
if (env === 'dev' && account === PROD_ACCOUNT) usage('--env dev, but this sign-in is the prod account. Nothing was read or written.');

try {
  const ddb = new DynamoDBClient({ region });
  const r = await ddb.send(new QueryCommand({
    TableName: TABLE, IndexName: 'GSI1-active-configs', KeyConditionExpression: 'GSI1PK = :pk AND GSI1SK = :sk', Limit: 1,
    ExpressionAttributeValues: marshall({ ':pk': `TENANT#${tenant}#ACTIVE`, ':sk': `CONFIG#${TYPE}` }),
  }));
  const active = r.Items?.[0] ? unmarshall(r.Items[0]) : null;
  const needs = !!active && active.tenant_id === tenant && holdsOldStage(active.data);
  if (mode === 'check') {
    console.log(needs ? 'Active time limits still hold 1 version to fold.' : 'Active time limits hold 0 versions to fold.');
    process.exit(needs ? 1 : 0);
  }
  if (!needs) { console.log('0 versions to fold: left alone.'); process.exit(0); }
  if (mode === 'dry') { console.log('Dry run: 1 version to fold. With --apply it writes 1 new version, turns 1 off and writes 1 audit row.'); process.exit(0); }
  const n = Number(active.version);
  const next = n + 1;
  const now = new Date().toISOString();
  await ddb.send(new TransactWriteItemsCommand({ TransactItems: [
    { Put: { TableName: TABLE, ConditionExpression: 'attribute_not_exists(SK)', Item: marshall({
      PK: `TENANT#${tenant}`, SK: `CONFIG#${TYPE}#v${next}`, GSI1PK: `TENANT#${tenant}#ACTIVE`, GSI1SK: `CONFIG#${TYPE}`,
      tenant_id: tenant, configType: TYPE, version: next, isActive: true, data: foldStageLimits(active.data, 'same-as-read'), createdAt: now,
    }) } },
    // The same audit row the settings screen writes on a save (lambda/manageTalentFlowConfig writeAudit), in the same write.
    { Put: { TableName: TABLE, ConditionExpression: 'attribute_not_exists(SK)', Item: marshall({
      PK: `TENANT#${tenant}`, SK: `AUDIT#${TYPE}#${now}#v${next}`, tenant_id: tenant, type: TYPE,
      from_version: n, to_version: next, by: 'script:fold-stage-limits', at: now,
    }) } },
    { Update: { TableName: TABLE, Key: marshall({ PK: `TENANT#${tenant}`, SK: `CONFIG#${TYPE}#v${n}` }),
      ConditionExpression: 'isActive = :on', UpdateExpression: 'SET isActive = :off REMOVE GSI1PK, GSI1SK',
      ExpressionAttributeValues: marshall({ ':on': true, ':off': false }) } },
  ] }));
  console.log('Folded: 1 new version written, 1 turned off, 1 audit row.');
} catch (err) {
  console.error(`Failed, nothing changed: ${err?.name ?? 'Error'}`);
  process.exit(1);
}
