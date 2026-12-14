/**
 * NH-365 (ER-01): reads the core-people stream and puts one event per mapped change on the onboarding bus.
 * Each record makes at most one PutEvents entry, in order. The first record that fails is reported in
 * batchItemFailures and nothing after it is sent, so a retry resends only from there. Logs carry counts,
 * event ids and error names only.
 *
 * NH-371 (ER-07) step B: when a person's first, last or preferred name changes, the copy of their name on their reports' records
 * (manager_name) is refreshed: one Query on by_manager (the company from the record's own pk), one conditional update per report,
 * manager_name only (no version, no stamp), at most 200 per change. A failed refresh is logged and never fails the batch.
 */
import { EventBridgeClient, PutEventsCommand } from '@aws-sdk/client-eventbridge';
import { DynamoDBClient, QueryCommand, UpdateItemCommand } from '@aws-sdk/client-dynamodb';
import { SOURCE, companyOfKey, eventFor } from '../shared/people-events.mjs';
import { managerKey } from '../shared/people-items.mjs';
import { displayName } from '../shared/people-values.mjs';

const events = new EventBridgeClient({});
const ddb = new DynamoDBClient({});
const log = (msg, extra = {}) => console.log(JSON.stringify({ level: 'INFO', message: msg, ...extra }));
const NAME_FIELDS = ['first_name', 'last_name', 'preferred_name'];
const MAX_REPORTS = 200;
const str = (img, k) => { const v = img?.[k]; return v && 'S' in v ? v.S : undefined; };

async function refreshManagerName(r) {
  const n = r.dynamodb?.NewImage;
  const o = r.dynamodb?.OldImage;
  if (r.eventName !== 'MODIFY' || !n || !o || str(n, 'kind') !== 'PROFILE' || str(n, 'origin') === 'migration') return;
  if (!NAME_FIELDS.some((f) => str(n, f) !== str(o, f))) return;
  const t = companyOfKey(str(n, 'pk'));
  const personId = str(n, 'person_id');
  if (!t || !personId) return;
  const name = displayName({ first_name: str(n, 'first_name'), last_name: str(n, 'last_name'), preferred_name: str(n, 'preferred_name') });
  if (!name) return;
  const mk = managerKey(t, personId);
  const table = process.env.CORE_PEOPLE_TABLE;
  let written = 0;
  let start;
  do {
    const page = await ddb.send(new QueryCommand({ TableName: table, IndexName: 'by_manager', KeyConditionExpression: 'mgr_key = :mk', ExpressionAttributeValues: { ':mk': { S: mk } }, ExclusiveStartKey: start }));
    for (const item of page.Items ?? []) {
      if (str(item, 'manager_name') === name) continue;
      if (written >= MAX_REPORTS) { log('MANAGER_NAME_CAPPED', { count: written }); return; }
      try {
        await ddb.send(new UpdateItemCommand({
          TableName: table, Key: { pk: item.pk, sk: item.sk }, UpdateExpression: 'SET manager_name = :new',
          ConditionExpression: 'tenant_id = :t AND mgr_key = :mk AND manager_name <> :new',
          ExpressionAttributeValues: { ':t': { S: t }, ':mk': { S: mk }, ':new': { S: name } },
        }));
        written++;
      } catch (e) { if (e?.name !== 'ConditionalCheckFailedException') throw e; }
    }
    start = page.LastEvaluatedKey;
  } while (start);
}

export const handler = async (event) => {
  const records = event?.Records ?? [];
  let sent = 0;
  for (const r of records) {
    const img = r.eventName === 'REMOVE' ? r.dynamodb?.OldImage : r.dynamodb?.NewImage;
    const t = img?.tenant_id?.S;
    if (img && t !== companyOfKey(img.pk?.S)) {
      log('PEOPLE_STREAM_MISMATCH', { eventID: r.eventID });
      continue;
    }
    try { await refreshManagerName(r); } catch (err) { log('MANAGER_NAME_FAILED', { error: err?.name ?? 'Error' }); }
    const e = eventFor(r);
    if (!e) continue;
    try {
      const out = await events.send(new PutEventsCommand({ Entries: [{ EventBusName: process.env.EVENT_BUS_NAME, Source: SOURCE, DetailType: e.detailType, Detail: JSON.stringify(e.detail) }] }));
      if ((out?.FailedEntryCount ?? 0) > 0) throw Object.assign(new Error('entry failed'), { name: 'PutEventsEntryFailed' });
      sent++;
    } catch (err) {
      log('PEOPLE_STREAM_PUT_FAILED', { eventID: r.eventID, error: err?.name ?? 'Error', sent });
      return { batchItemFailures: [{ itemIdentifier: r.dynamodb?.SequenceNumber }] };
    }
  }
  log('PEOPLE_STREAM_DONE', { records: records.length, sent });
  return { batchItemFailures: [] };
};
