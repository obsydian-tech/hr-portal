/**
 * NH-370 (ER-06): POST /v1/people/{id}/reveal. HR presses Show on one Hidden value of a person's record. The Show is recorded
 * (a SHOW item and an audit bus entry) before the value is decrypted; a value that cannot be recorded is never shown.
 */
import { randomUUID } from 'node:crypto';
import { DynamoDBClient, GetItemCommand, QueryCommand, TransactWriteItemsCommand } from '@aws-sdk/client-dynamodb';
import { unmarshall } from '@aws-sdk/util-dynamodb';
import { KMSClient, DecryptCommand } from '@aws-sdk/client-kms';
import { EventBridgeClient, PutEventsCommand } from '@aws-sdk/client-eventbridge';
import { groupsOf } from '../shared/document-check.mjs';
import { isIdToken } from '../shared/hr-group.mjs';
import { requireTenant } from '../shared/tenant.mjs';
import { personKey, showCommand, SHOW_FIELDS } from '../shared/people-items.mjs';

const ddb = new DynamoDBClient({});
const kms = new KMSClient({});
const bus = new EventBridgeClient({ region: 'af-south-1', maxAttempts: 3, requestHandler: { requestTimeout: 3000, connectionTimeout: 3000, throwOnRequestTimeout: true } });
const HEADERS = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' };
const json = (statusCode, body) => ({ statusCode, headers: HEADERS, body: JSON.stringify(body) });
const log = (message, extra = {}) => console.log(JSON.stringify({ level: 'INFO', message, ...extra }));
const sastToday = () => new Date(Date.now() + 2 * 3600 * 1000).toISOString().slice(0, 10);
const FAILED = { error: 'Something went wrong' };

async function open(ciphertext) {
  const out = await kms.send(new DecryptCommand({ KeyId: process.env.KMS_KEY_ARN, CiphertextBlob: Buffer.from(ciphertext, 'base64') }));
  return Buffer.from(out.Plaintext).toString('utf8');
}
const cents = (digits) => { const t = digits.replace(/^0+(?=\d)/, '').padStart(3, '0'); return `${t.slice(0, -2)}.${t.slice(-2)}`; };

export const handler = async (event) => {
  const claims = event?.requestContext?.authorizer?.jwt?.claims;
  if (!claims || !isIdToken(claims) || !groupsOf(claims).includes('hr_staff')) return json(403, { error: 'Only HR can show a number' });
  const { tenantId, refusal } = requireTenant(event);
  if (refusal) return refusal;
  const id = event.pathParameters?.id;
  if (typeof id !== 'string' || !/^[A-Za-z0-9-]{1,64}$/.test(id)) return json(400, { error: 'BAD_ID' });
  let input;
  try { input = JSON.parse(event.body ?? ''); } catch { return json(400, { error: 'Unknown field' }); }
  const field = input?.field;
  if (typeof field !== 'string' || !SHOW_FIELDS.includes(field)) return json(400, { error: 'Unknown field' });
  const table = process.env.CORE_PEOPLE_TABLE;
  const pk = personKey(tenantId, id);
  try {
    const got = await ddb.send(new GetItemCommand({ TableName: table, Key: { pk: { S: pk }, sk: { S: 'PROFILE' } }, ConsistentRead: true }));
    if (!got.Item || got.Item.tenant_id?.S !== tenantId) return json(404, { error: 'Not found' });
    const profile = unmarshall(got.Item);

    let held;
    let period; let currency; let from; let heldAlt;
    if (field === 'salary') {
      const q = await ddb.send(new QueryCommand({ TableName: table, KeyConditionExpression: 'pk = :pk AND begins_with(sk, :p)', ExpressionAttributeValues: { ':pk': { S: pk }, ':p': { S: 'PAY#' } }, ConsistentRead: true }));
      const today = sastToday();
      const line = (q.Items ?? []).map(unmarshall).filter((p) => p.tenant_id === tenantId && p.effective_from <= today).sort((a, b) => (a.effective_from < b.effective_from ? 1 : -1))[0];
      held = line?.salary?.ct; period = line?.period; currency = line?.currency; from = line?.effective_from; heldAlt = line?.salary_alt?.ct;
    } else {
      const sec = await ddb.send(new GetItemCommand({ TableName: table, Key: { pk: { S: pk }, sk: { S: 'SECURE' } }, ConsistentRead: true }));
      const row = sec.Item && sec.Item.tenant_id?.S === tenantId ? unmarshall(sec.Item) : null;
      held = row?.[field]?.ct;
    }
    if (typeof held !== 'string' || held === '') return json(404, { error: 'Not on the record' });

    const name = [claims.given_name, claims.family_name].filter(Boolean).join(' ').trim() || claims.email;
    const shownAt = new Date().toISOString();
    const showId = randomUUID();
    await ddb.send(new TransactWriteItemsCommand(showCommand(table, { tenant_id: tenantId, person_id: id, origin: 'app', changed_by: claims.sub, changed_at: shownAt }, { show_id: showId, field, shown_by_name: name })));
    if (!process.env.EVENT_BUS_NAME) throw new Error('EVENT_BUS_NAME is not set');
    const sent = await bus.send(new PutEventsCommand({
      Entries: [{
        EventBusName: process.env.EVENT_BUS_NAME, Source: 'naleko.people', DetailType: 'person.field_shown',
        Detail: JSON.stringify({ tenant_id: tenantId, person_id: id, ...(profile.employee_id ? { employee_id: profile.employee_id } : {}), field, shown_by_sub: claims.sub, shown_at: shownAt, show_id: showId, actor: 'HUMAN' }),
      }],
    }));
    if (sent.FailedEntryCount > 0 || sent.Entries?.[0]?.ErrorCode) throw new Error('The audit bus did not take the entry');

    const plain = await open(held);
    if (field === 'bank_account') {
      let b = {};
      try { b = JSON.parse(plain); } catch { throw new Error('bank value unreadable'); }
      return json(200, { field, bank: b.bank || null, branch: b.branch || null, type: b.type || null, account_number: b.account_number || null });
    }
    if (field === 'salary') {
      if (!/^\d{1,15}$/.test(plain)) { log('PAY_VALUE_BAD'); return json(500, FAILED); }
      if (period !== 'month' && period !== 'annum') log('PAY_PERIOD_UNKNOWN', { period });
      const amounts = [{ period, value: cents(plain) }];
      if (typeof heldAlt === 'string' && heldAlt !== '') {
        const alt = await open(heldAlt);
        if (!/^\d{1,15}$/.test(alt)) { log('PAY_VALUE_BAD'); return json(500, FAILED); }
        amounts.push({ period: 'annum', value: cents(alt) });
      }
      return json(200, { field, currency: currency ?? null, effective_from: from, amounts });
    }
    return json(200, { field, value: plain });
  } catch (err) {
    console.error(JSON.stringify({ level: 'ERROR', message: 'PERSON_SHOW_FAILED', name: err?.name }));
    return json(500, FAILED);
  }
};
