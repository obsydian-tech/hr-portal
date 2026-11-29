#!/usr/bin/env node
/**
 * REC-09: brings a company that got the old, empty INTELLIGENCE_RULES (version N, no rules) up to the Standard pack's rules.
 * The Recruitment seed never changes a setting that exists, so a company seeded before REC-09 still has no rules and the rule
 * engine finds nothing to fire. This writes version N+1 holding the pack's rules and turns version N off. Version N stays in the
 * table: a candidate locked to it keeps reading it. A company whose active version already holds rules is left alone.
 *   node scripts/tenancy/upgrade-intelligence-rules.mjs --tenant <id> [--apply]
 * Without --apply it writes nothing and says what it would do. Output is counts only.
 */
import { DynamoDBClient, QueryCommand, TransactWriteItemsCommand } from '@aws-sdk/client-dynamodb';
import { marshall, unmarshall } from '@aws-sdk/util-dynamodb';
import { DEFAULTS } from '../../lambda/shared/recruitment-settings.mjs';
import { TENANT_ID } from './lib/set-modules.mjs';

const TABLE = process.env.CONFIG_TABLE_NAME ?? 'talent-flow-config';
const args = process.argv.slice(2);
const i = args.indexOf('--tenant');
const tenantId = i >= 0 ? args[i + 1] : undefined;
if (!TENANT_ID.test(tenantId ?? '')) {
  console.error('Refused: --tenant must be a company id (ten_ and 26 letters or digits)');
  process.exit(2);
}
try {
  const ddb = new DynamoDBClient({ region: process.env.AWS_REGION ?? 'af-south-1' });
  const r = await ddb.send(new QueryCommand({
    TableName: TABLE, IndexName: 'GSI1-active-configs', KeyConditionExpression: 'GSI1PK = :pk AND GSI1SK = :sk', Limit: 1,
    ExpressionAttributeValues: marshall({ ':pk': `TENANT#${tenantId}#ACTIVE`, ':sk': 'CONFIG#INTELLIGENCE_RULES' }),
  }));
  const active = r.Items?.[0] ? unmarshall(r.Items[0]) : null;
  if (!active) { console.log('No active rules setting: nothing to upgrade (the Standard pack seed writes it).'); process.exit(0); }
  if ((active.data?.rules ?? []).length > 0) { console.log('Active rules setting already holds rules: left alone.'); process.exit(0); }
  if (!args.includes('--apply')) { console.log(`Dry run: the active rules setting (version ${active.version}) is empty. With --apply it writes version ${Number(active.version) + 1} with ${DEFAULTS.INTELLIGENCE_RULES.rules.length} rules and an audit row.`); process.exit(0); }
  const next = Number(active.version) + 1;
  const now = new Date().toISOString();
  await ddb.send(new TransactWriteItemsCommand({ TransactItems: [
    { Put: { TableName: TABLE, ConditionExpression: 'attribute_not_exists(PK)', Item: marshall({
      PK: `TENANT#${tenantId}`, SK: `CONFIG#INTELLIGENCE_RULES#v${next}`, GSI1PK: `TENANT#${tenantId}#ACTIVE`, GSI1SK: 'CONFIG#INTELLIGENCE_RULES',
      tenant_id: tenantId, configType: 'INTELLIGENCE_RULES', version: next, isActive: true, data: DEFAULTS.INTELLIGENCE_RULES, createdAt: now,
    }) } },
    // The same audit row the settings screen writes on a save (lambda/manageTalentFlowConfig writeAudit), in the same write.
    { Put: { TableName: TABLE, ConditionExpression: 'attribute_not_exists(PK)', Item: marshall({
      PK: `TENANT#${tenantId}`, SK: `AUDIT#INTELLIGENCE_RULES#${now}#v${next}`, tenant_id: tenantId, type: 'INTELLIGENCE_RULES',
      from_version: Number(active.version), to_version: next, by: 'script:upgrade-intelligence-rules', at: now,
    }) } },
    { Update: { TableName: TABLE, Key: marshall({ PK: `TENANT#${tenantId}`, SK: `CONFIG#INTELLIGENCE_RULES#v${active.version}` }),
      ConditionExpression: 'isActive = :on', UpdateExpression: 'SET isActive = :off REMOVE GSI1PK, GSI1SK',
      ExpressionAttributeValues: marshall({ ':on': true, ':off': false }) } },
  ] }));
  console.log(`Rules setting upgraded: version ${active.version} off, version ${next} on with ${DEFAULTS.INTELLIGENCE_RULES.rules.length} rules.`);
} catch (err) {
  console.error(`Failed, nothing changed: ${err?.name ?? 'Error'}`);
  process.exit(1);
}
