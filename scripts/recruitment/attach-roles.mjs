#!/usr/bin/env node
/**
 * REC-13 step B: gives every old candidate of one company that has no role a role, so old candidates show under a role like new ones.
 *
 *   node scripts/recruitment/attach-roles.mjs --env dev|prod --tenant <ten_ id> [--profile x] [--apply|--check] [--prod-account 937137806477]
 *
 * Default is a dry run: it prints the counts and writes nothing. --apply writes; on prod it also needs --prod-account 937137806477.
 * --check exits 1 while any candidate of the company still has no role and could be given one (it has a hiring manager and a title).
 * Candidates are grouped by job title (case and spaces around it ignored), level, department text and hiring manager. Each group gets
 * one role whose id comes from those values, so a second run finds the same role. Candidates with no hiring manager or no title are
 * counted and left as they are. Before any read, the account the sign-in reaches is checked against --env. Output is counts only.
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { DynamoDBClient, GetItemCommand, PutItemCommand, ScanCommand, UpdateItemCommand } from '@aws-sdk/client-dynamodb';
import { marshall, unmarshall } from '@aws-sdk/util-dynamodb';
import { normaliseStage } from '../../lambda/shared/recruitment-stages.mjs';
import { DEFAULTS, activeSettings } from '../../lambda/shared/recruitment-settings.mjs';

const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const env = opt('--env');
const tenant = opt('--tenant');
const profile = opt('--profile');
const prodAccount = opt('--prod-account');
const mode = args.includes('--apply') ? 'apply' : args.includes('--check') ? 'check' : 'dry';
const PROD_ACCOUNT = '937137806477';
const STATE_TABLE = 'talent-flow-state';
const ROLES_TABLE = 'talent-flow-roles';
const BY = 'attach-roles';

function usage(why) {
  console.error(`${why}\nUsage: attach-roles.mjs --env dev|prod --tenant <ten_ id> [--profile x] [--apply|--check] [--prod-account ${PROD_ACCOUNT}]`);
  process.exit(2);
}
if (!['dev', 'prod'].includes(env)) usage('--env must be dev or prod.');
if (!/^ten_[0-9a-z]{26}$/.test(tenant ?? '')) usage('--tenant must be a company id (ten_ and 26 lowercase letters or digits).');
if (env === 'prod' && mode === 'apply' && prodAccount !== PROD_ACCOUNT) usage('Prod needs --prod-account with the prod account number, after the separate yes.');
if (profile) process.env.AWS_PROFILE = profile;
const region = process.env.AWS_REGION ?? 'af-south-1';
process.env.AWS_REGION ??= region; // the settings read (lambda/shared) builds its own client and follows this

let account = '';
try {
  account = execFileSync('aws', ['sts', 'get-caller-identity', '--query', 'Account', '--output', 'text', '--region', region], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
} catch {
  usage('Could not ask AWS which account this sign-in reaches. Nothing was read or written.');
}
if (!/^\d{12}$/.test(account)) usage('AWS did not name an account for this sign-in. Nothing was read or written.');
if (env === 'prod' && account !== PROD_ACCOUNT) usage('--env prod, but this sign-in is not the prod account. Nothing was read or written.');
if (env === 'dev' && account === PROD_ACCOUNT) usage('--env dev, but this sign-in is the prod account. Nothing was read or written.');

const ddb = new DynamoDBClient({ region });
const text = (v) => (typeof v === 'string' ? v.trim() : '');

// The company's candidate rows with no role.
const legacy = [];
let start;
do {
  const page = await ddb.send(new ScanCommand({
    TableName: STATE_TABLE,
    FilterExpression: 'SK = :saga AND begins_with(PK, :candidate) AND tenant_id = :t AND attribute_not_exists(role_id)',
    ExpressionAttributeValues: marshall({ ':saga': 'SAGA', ':candidate': 'CANDIDATE#', ':t': tenant }),
    ExclusiveStartKey: start,
  }));
  for (const raw of page.Items ?? []) {
    const row = unmarshall(raw);
    if (row.tenant_id === tenant && row.role_id === undefined) legacy.push(row);
  }
  start = page.LastEvaluatedKey;
} while (start);
legacy.sort((a, b) => String(a.candidateId ?? a.PK).localeCompare(String(b.candidateId ?? b.PK)));

let noHm = 0;
let noTitle = 0;
const groups = new Map();
for (const row of legacy) {
  if (!text(row.hiringManagerId)) { noHm += 1; continue; }
  if (!text(row.positionTitle)) { noTitle += 1; continue; }
  const title = text(row.positionTitle);
  const level = row.positionLevel ?? '';
  const department = typeof row.department === 'string' ? row.department : '';
  const hm = text(row.hiringManagerId);
  const key = [tenant, title.toLowerCase(), level, department, hm].join('\n');
  if (!groups.has(key)) groups.set(key, { id: `role-legacy-${createHash('sha256').update(key).digest('hex').slice(0, 26)}`, title, level, department, hm, rows: [] });
  groups.get(key).rows.push(row);
}

const attachable = [...groups.values()].reduce((n, g) => n + g.rows.length, 0);
if (mode === 'check') {
  console.log(`candidates to attach: ${attachable}`);
  process.exit(attachable > 0 ? 1 : 0);
}

const roleKey = (id) => ({ pk: `TENANT#${tenant}`, sk: `ROLE#${id}` });
const closedGroup = (g) => g.rows.every((r) => ['HIRED', 'NOT_HIRED'].includes(normaliseStage(r)));
for (const g of groups.values()) {
  const got = await ddb.send(new GetItemCommand({ TableName: ROLES_TABLE, Key: marshall(roleKey(g.id)), ConsistentRead: true }));
  g.exists = !!got.Item;
}
const fresh = [...groups.values()].filter((g) => !g.exists);
const counts = (open, close, attach) => [
  `roles to open: ${open}`, `roles to close: ${close}`, `candidates to attach: ${attach}`, `left without a role: ${noHm}`, `left without a title: ${noTitle}`,
].join('\n');

if (mode === 'dry') {
  console.log('Dry run. Nothing was written.');
  console.log(counts(fresh.filter((g) => !closedGroup(g)).length, fresh.filter(closedGroup).length, attachable));
  process.exit(0);
}

const settings = await activeSettings(tenant);
const criteria = (settings.SCORING_WEIGHTS?.defaultCriteria ?? DEFAULTS.SCORING_WEIGHTS.defaultCriteria).map((c) => ({ key: c.key, label: c.label }));
const panelOf = settings.PANEL_CONFIG?.panelSize ?? DEFAULTS.PANEL_CONFIG.panelSize;
const now = new Date().toISOString();
let opened = 0;
let closed = 0;
let attached = 0;
let failed = 0;
for (const g of groups.values()) {
  if (!g.exists) {
    const dates = g.rows.map((r) => r.appliedDate ?? r.createdAt).filter((d) => typeof d === 'string' && d).sort();
    const isClosed = closedGroup(g);
    const role = {
      ...roleKey(g.id), tenant_id: tenant, role_id: g.id, job_title: g.title, department: g.department, level: g.level, hiring_manager_id: g.hm, criteria,
      panel_size: panelOf[g.level] ?? DEFAULTS.PANEL_CONFIG.panelSize[g.level] ?? 3, status: isClosed ? 'CLOSED' : 'OPEN', legacy: true,
      opened_at: dates[0] ?? now, opened_by: BY, ...(isClosed ? { closed_at: now, closed_by: BY } : {}),
    };
    try {
      await ddb.send(new PutItemCommand({ TableName: ROLES_TABLE, Item: marshall(role), ConditionExpression: 'attribute_not_exists(pk)' }));
      if (isClosed) closed += 1; else opened += 1;
    } catch (err) {
      if (err.name !== 'ConditionalCheckFailedException') {
        failed += 1;
        console.error(`Could not write role ${g.id}: ${err.name}. Its candidates were left as they are.`);
        continue;
      }
    }
  }
  for (const row of g.rows) {
    try {
      await ddb.send(new UpdateItemCommand({
        TableName: STATE_TABLE, Key: marshall({ PK: row.PK, SK: 'SAGA' }), UpdateExpression: 'SET role_id = :r',
        ConditionExpression: 'attribute_not_exists(role_id) AND tenant_id = :t', ExpressionAttributeValues: marshall({ ':r': g.id, ':t': tenant }),
      }));
      attached += 1;
    } catch (err) {
      if (err.name !== 'ConditionalCheckFailedException') failed += 1;
      console.error(`Skipped one candidate of role ${g.id}: ${err.name}.`);
    }
  }
}
console.log(counts(opened, closed, attached));
process.exit(failed > 0 ? 1 : 0);
