#!/usr/bin/env node
/**
 * REC-08 rule 2 (NH-242), old-system rows (Q-4, D-REC-8.2).
 * Sets remove_on on old Not hired rows: max(rejection date + company months, first run + 30 days). Dry run by default.
 *   node scripts/recruitment/set-remove-on.mjs --env dev|prod [--profile x] [--apply] [--prod-account 937137806477]
 */
import { execFileSync } from 'node:child_process';
import { DynamoDBClient, ScanCommand, UpdateItemCommand } from '@aws-sdk/client-dynamodb';
import { marshall, unmarshall } from '@aws-sdk/util-dynamodb';
import { activeSettings } from '../../lambda/shared/recruitment-settings.mjs';

const args = process.argv.slice(2);
const opt = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const env = opt('--env');
const apply = args.includes('--apply');
const PROD = '937137806477';
const usage = (why) => { console.error(why); process.exit(2); };
if (!['dev', 'prod'].includes(env)) usage('--env must be dev or prod.');
if (opt('--profile')) process.env.AWS_PROFILE = opt('--profile');
if (env === 'prod' && apply && opt('--prod-account') !== PROD) usage('Prod needs --prod-account.');
const region = process.env.AWS_REGION ?? 'af-south-1';
let account;
try { account = execFileSync('aws', ['sts', 'get-caller-identity', '--query', 'Account', '--output', 'text', '--region', region], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim(); } catch { usage('Could not ask AWS which account this is.'); }
if ((env === 'prod') !== (account === PROD)) usage('The sign-in does not match --env.');

const ddb = new DynamoDBClient({ region });
const TABLE = 'talent-flow-state';
const now = new Date();
const floor = new Date(now.getTime() + 30 * 86400_000).toISOString().slice(0, 10);
const plusMonths = (iso, m) => { const d = new Date(iso); d.setUTCMonth(d.getUTCMonth() + m); return d.toISOString().slice(0, 10); };
const months = new Map();
const monthsOf = async (t) => { if (!months.has(t)) months.set(t, Number((await activeSettings(t))?.RETENTION?.notHiredMonths ?? 6)); return months.get(t); };

let set = 0; let noCompany = 0; let start;
do {
  const r = await ddb.send(new ScanCommand({ TableName: TABLE, FilterExpression: 'SK = :s AND currentStage = :nh AND attribute_not_exists(remove_on)', ExpressionAttributeValues: marshall({ ':s': 'SAGA', ':nh': 'NOT_HIRED' }), ...(start ? { ExclusiveStartKey: start } : {}) }));
  for (const raw of r.Items ?? []) {
    const row = unmarshall(raw);
    if (!row.tenant_id) { noCompany++; continue; }
    const rejected = row.not_hired_at ?? row.evaluationCompletedAt ?? now.toISOString();
    const by = plusMonths(rejected, await monthsOf(row.tenant_id));
    const date = by > floor ? by : floor;
    set++;
    if (apply) {
      try {
        await ddb.send(new UpdateItemCommand({ TableName: TABLE, Key: marshall({ PK: row.PK, SK: 'SAGA' }), UpdateExpression: 'SET remove_on = :d', ConditionExpression: 'attribute_not_exists(remove_on) AND tenant_id = :t AND currentStage = :nh', ExpressionAttributeValues: marshall({ ':d': date, ':t': row.tenant_id, ':nh': 'NOT_HIRED' }) }));
      } catch (e) { if (e?.name !== 'ConditionalCheckFailedException') throw e; }
    }
  }
  start = r.LastEvaluatedKey;
} while (start);
console.log(`${apply ? 'set' : 'would set'} remove_on: ${set}; no company, left alone: ${noCompany}`);
