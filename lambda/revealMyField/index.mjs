/**
 * NH-372 (ER-08): POST /v1/me/details/reveal. An employee presses Show on one of their own Hidden values. The Show goes to the audit
 * bus (marked own) before the value is decrypted; a value that cannot be recorded is never shown. No SHOW item, no table write.
 */
import { randomUUID } from 'node:crypto';
import { DynamoDBClient, GetItemCommand, QueryCommand } from '@aws-sdk/client-dynamodb';
import { unmarshall } from '@aws-sdk/util-dynamodb';
import { KMSClient, DecryptCommand } from '@aws-sdk/client-kms';
import { EventBridgeClient, PutEventsCommand } from '@aws-sdk/client-eventbridge';
import { SHOW_FIELDS, personKey } from '../shared/people-items.mjs';
import { sastToday } from '../shared/people-values.mjs';
import { shapeReveal } from '../shared/people-reveal.mjs';
import { openValue } from '../shared/person-value-key.mjs';
import { noStore, FAILED, NOT_FOUND, findMe, json, log, employeeOnly } from '../shared/my-details.mjs';
import { requireTenant } from '../shared/tenant.mjs';

const ddb = new DynamoDBClient({});
const kms = new KMSClient({});
const bus = new EventBridgeClient({ region: 'af-south-1', maxAttempts: 3, requestHandler: { requestTimeout: 3000, connectionTimeout: 3000, throwOnRequestTimeout: true } });

const opener = (tenantId, personId, field) => (ciphertext) => openValue({ decrypt: (input) => kms.send(new DecryptCommand(input)), keyId: process.env.KMS_KEY_ARN, ciphertext, tenantId, personId, field, bound: field !== 'salary', log });

export const handler = async (event) => {
  const who = employeeOnly(event);
  if (who.refusal) return who.refusal;
  const { tenantId, refusal } = requireTenant(event);
  if (refusal) return noStore(refusal);
  const { claims } = who;
  let input;
  try { input = JSON.parse(event.body ?? ''); } catch { return json(400, { error: 'Unknown field' }); }
  const field = input?.field;
  if (!input || typeof input !== 'object' || Object.keys(input).some((k) => k !== 'field') || typeof field !== 'string' || !SHOW_FIELDS.includes(field)) return json(400, { error: 'Unknown field' });
  const table = process.env.CORE_PEOPLE_TABLE;
  try {
    const me = await findMe(ddb, tenantId, claims.sub);
    if (me.refusal) return me.refusal;
    const pk = personKey(tenantId, me.personId);
    const got = await ddb.send(new GetItemCommand({ TableName: table, Key: { pk: { S: pk }, sk: { S: 'PROFILE' } }, ConsistentRead: true }));
    if (!got.Item || got.Item.tenant_id?.S !== tenantId) return json(404, NOT_FOUND);
    const profile = unmarshall(got.Item);

    let held; let heldAlt; let line = {};
    if (field === 'salary') {
      const q = await ddb.send(new QueryCommand({ TableName: table, KeyConditionExpression: 'pk = :pk AND begins_with(sk, :p)', ExpressionAttributeValues: { ':pk': { S: pk }, ':p': { S: 'PAY#' } }, ConsistentRead: true }));
      const today = sastToday();
      const pay = (q.Items ?? []).map(unmarshall).filter((p) => p.tenant_id === tenantId && p.effective_from <= today).sort((a, b) => (a.effective_from < b.effective_from ? 1 : -1))[0];
      held = pay?.salary?.ct; heldAlt = pay?.salary_alt?.ct; line = { period: pay?.period, currency: pay?.currency, from: pay?.effective_from };
    } else {
      const sec = await ddb.send(new GetItemCommand({ TableName: table, Key: { pk: { S: pk }, sk: { S: 'SECURE' } }, ConsistentRead: true }));
      const row = sec.Item && sec.Item.tenant_id?.S === tenantId ? unmarshall(sec.Item) : null;
      held = row?.[field]?.ct;
    }
    if (typeof held !== 'string' || held === '') return json(404, { error: 'Not on the record' });

    const shownAt = new Date().toISOString();
    if (!process.env.EVENT_BUS_NAME) throw new Error('EVENT_BUS_NAME is not set');
    const sent = await bus.send(new PutEventsCommand({
      Entries: [{
        EventBusName: process.env.EVENT_BUS_NAME, Source: 'naleko.people', DetailType: 'person.field_shown',
        Detail: JSON.stringify({ tenant_id: tenantId, person_id: me.personId, ...(profile.employee_id ? { employee_id: profile.employee_id } : {}), field, shown_by_sub: claims.sub, shown_at: shownAt, show_id: randomUUID(), actor: 'HUMAN', own: true }),
      }],
    }));
    if (sent.FailedEntryCount > 0 || sent.Entries?.[0]?.ErrorCode) throw new Error('The audit bus did not take the entry');

    const out = await shapeReveal({ field, held, heldAlt, line, open: opener(tenantId, me.personId, field), log });
    log('MY_FIELD_SHOWN', { tenant_id: tenantId, person_id: me.personId, field });
    return json(out.status, out.body);
  } catch (err) {
    console.error(JSON.stringify({ level: 'ERROR', message: 'MY_FIELD_SHOW_FAILED', name: err?.name }));
    return json(500, FAILED);
  }
};
