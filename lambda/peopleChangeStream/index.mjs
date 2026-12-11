/**
 * NH-365 (ER-01): reads the core-people stream and puts one event per mapped change on the onboarding bus.
 * Each record makes at most one PutEvents entry, in order. The first record that fails is reported in
 * batchItemFailures and nothing after it is sent, so a retry resends only from there. Logs carry counts,
 * event ids and error names only.
 */
import { EventBridgeClient, PutEventsCommand } from '@aws-sdk/client-eventbridge';
import { SOURCE, companyOfKey, eventFor } from '../shared/people-events.mjs';

const events = new EventBridgeClient({});
const log = (msg, extra = {}) => console.log(JSON.stringify({ level: 'INFO', message: msg, ...extra }));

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
