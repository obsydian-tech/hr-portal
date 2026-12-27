/**
 * NH-373 (ER-09): POST /v1/people/{id}/requests/{request_id}/reveal. HR presses Show on the asked-for value of a waiting bank, ID or tax
 * request. As NH-370's Show: recorded first (a SHOW item naming the request, and an audit bus entry), then decrypted. A value that cannot
 * be recorded is never shown.
 */
import { randomUUID } from 'node:crypto';
import { DynamoDBClient, GetItemCommand, TransactWriteItemsCommand } from '@aws-sdk/client-dynamodb';
import { unmarshall } from '@aws-sdk/util-dynamodb';
import { KMSClient, DecryptCommand } from '@aws-sdk/client-kms';
import { EventBridgeClient, PutEventsCommand } from '@aws-sdk/client-eventbridge';
import { requireTenant } from '../shared/tenant.mjs';
import { personKey, showCommand } from '../shared/people-items.mjs';
import { shapeReveal } from '../shared/people-reveal.mjs';
import { openValue } from '../shared/person-value-key.mjs';
import { FAILED, SECURE_TYPES, findRequest, hrOrOwner, json, log, nameOf } from '../shared/person-requests.mjs';

const ddb = new DynamoDBClient({});
const kms = new KMSClient({});
const bus = new EventBridgeClient({ region: 'af-south-1', maxAttempts: 3, requestHandler: { requestTimeout: 3000, connectionTimeout: 3000, throwOnRequestTimeout: true } });

const opener = (tenantId, personId, field) => (ciphertext) => openValue({ decrypt: (input) => kms.send(new DecryptCommand(input)), keyId: process.env.KMS_KEY_ARN, ciphertext, tenantId, personId, field, bound: true, log });

export const handler = async (event) => {
  const claims = event?.requestContext?.authorizer?.jwt?.claims;
  if (!claims || !hrOrOwner(event)) return json(403, { error: 'Only HR can see a request' });
  const { tenantId, refusal } = requireTenant(event);
  if (refusal) return { ...refusal, headers: { ...(refusal.headers ?? {}), 'Cache-Control': 'no-store' } };
  const id = event.pathParameters?.id;
  if (typeof id !== 'string' || !/^[A-Za-z0-9-]{1,64}$/.test(id)) return json(400, { error: 'BAD_ID' });
  const requestId = event.pathParameters?.request_id;
  if (typeof requestId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(requestId)) return json(404, { error: 'Not found' });
  const table = process.env.CORE_PEOPLE_TABLE;
  const pk = personKey(tenantId, id);
  try {
    const got = await ddb.send(new GetItemCommand({ TableName: table, Key: { pk: { S: pk }, sk: { S: 'PROFILE' } }, ConsistentRead: true }));
    if (!got.Item || got.Item.tenant_id?.S !== tenantId) return json(404, { error: 'Not found' });
    const profile = unmarshall(got.Item);
    const r = await findRequest(ddb, table, pk, tenantId, requestId);
    if (!r) return json(404, { error: 'Not found' });
    if (!SECURE_TYPES.includes(r.request_type)) return json(400, { error: 'Unknown field' });
    if (r.request_status !== 'OPEN') return json(409, { error: 'NOT_WAITING' });
    const held = r.new_value?.ct;
    if (typeof held !== 'string' || held === '') return json(404, { error: 'Not on the record' });
    const shownAt = new Date().toISOString();
    const showId = randomUUID();
    await ddb.send(new TransactWriteItemsCommand(showCommand(table, { tenant_id: tenantId, person_id: id, origin: 'app', changed_by: claims.sub, changed_at: shownAt }, { show_id: showId, field: r.request_type, shown_by_name: nameOf(claims), request_id: r.request_id })));
    if (!process.env.EVENT_BUS_NAME) throw new Error('EVENT_BUS_NAME is not set');
    const sent = await bus.send(new PutEventsCommand({ Entries: [{
      EventBusName: process.env.EVENT_BUS_NAME, Source: 'naleko.people', DetailType: 'person.field_shown',
      Detail: JSON.stringify({ tenant_id: tenantId, person_id: id, ...(profile.employee_id ? { employee_id: profile.employee_id } : {}), field: r.request_type, request_id: r.request_id, shown_by_sub: claims.sub, shown_at: shownAt, show_id: showId, actor: 'HUMAN' }),
    }] }));
    if (sent.FailedEntryCount > 0 || sent.Entries?.[0]?.ErrorCode) throw new Error('The audit bus did not take the entry');
    const out = await shapeReveal({ field: r.request_type, held, open: opener(tenantId, id, r.request_type), log });
    log('REQUEST_VALUE_SHOWN', { tenant_id: tenantId, person_id: id, request_id: r.request_id, request_type: r.request_type });
    return json(out.status, out.body);
  } catch (err) {
    console.error(JSON.stringify({ level: 'ERROR', message: 'REQUEST_SHOW_FAILED', name: err?.name }));
    return json(500, FAILED);
  }
};
