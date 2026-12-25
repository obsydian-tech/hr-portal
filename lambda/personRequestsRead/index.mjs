/**
 * NH-373 (ER-09): HR's reads of change requests. GET /v1/people/requests (every waiting request of the company, oldest first),
 * GET /v1/people/{id}/requests/{request_id} (one request, values Hidden) and POST /v1/people/{id}/requests/{request_id}/proof-link
 * (a 5-minute link to the proof file, recorded in the audit log first). HR or the owner only; the company comes from the token.
 */
import { DynamoDBClient, GetItemCommand, QueryCommand } from '@aws-sdk/client-dynamodb';
import { unmarshall } from '@aws-sdk/util-dynamodb';
import { EventBridgeClient, PutEventsCommand } from '@aws-sdk/client-eventbridge';
import { S3Client, GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { requireTenant } from '../shared/tenant.mjs';
import { personKey } from '../shared/people-items.mjs';
import { bankChecks, keptChecks, nameReader } from '../shared/bank-guard.mjs';
import { FAILED, findRequest, forHr, hrOrOwner, isOwnRecord, json, log, proofKey } from '../shared/person-requests.mjs';

const ddb = new DynamoDBClient({});
const s3 = new S3Client({ region: 'af-south-1' });
const bus = new EventBridgeClient({ region: 'af-south-1', maxAttempts: 3, requestHandler: { requestTimeout: 3000, connectionTimeout: 3000, throwOnRequestTimeout: true } });
const REFUSED = { error: 'Only HR can see a request' };
const NOT_FOUND = { error: 'Not found' };
const HR_PROJECTION = ['pk', 'sk', 'kind', 'tenant_id', 'request_id', 'request_type', 'request_status', 'created_at', 'new_value.last4', 'new_value.first_name', 'new_value.last_name', 'new_value.date', 'proof_document_id', 'proof_file_name', 'decided_at', 'decided_by_name', 'reason', 'effective_from', 'new_bank_hash', 'guard_results', 'batsi_line'];

async function getItem(table, pk, sk, projection) {
  const names = {};
  const p = projection ? projection.map((x) => x.split('.').map((s) => { names[`#${s}`] = s; return `#${s}`; }).join('.')).join(', ') : undefined;
  const got = await ddb.send(new GetItemCommand({ TableName: table, Key: { pk: { S: pk }, sk: { S: sk } }, ConsistentRead: true, ...(p ? { ProjectionExpression: p, ExpressionAttributeNames: names } : {}) }));
  return got.Item ? unmarshall(got.Item) : null;
}

async function readOne(event, tenantId, table) {
  const id = event.pathParameters?.id;
  if (typeof id !== 'string' || !/^[A-Za-z0-9-]{1,64}$/.test(id)) return { answer: json(400, { error: 'BAD_ID' }) };
  const requestId = event.pathParameters?.request_id;
  if (typeof requestId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(requestId)) return { answer: json(404, NOT_FOUND) };
  const pk = personKey(tenantId, id);
  const profile = await getItem(table, pk, 'PROFILE', ['pk', 'sk', 'kind', 'tenant_id', 'first_name', 'last_name', 'preferred_name', 'date_of_birth', 'status', 'version', 'user_sub', 'work_email']);
  if (!profile || profile.tenant_id !== tenantId) return { answer: json(404, NOT_FOUND) };
  const secRow = await getItem(table, pk, 'SECURE', ['tenant_id', 'id_number.last4', 'tax_number.last4', 'bank_account.last4']);
  const secure = secRow && secRow.tenant_id === tenantId ? secRow : null;
  const names = {};
  const projection = HR_PROJECTION.map((x) => x.split('.').map((s) => { names[`#${s}`] = s; return `#${s}`; }).join('.')).join(', ');
  const r = await findRequest(ddb, table, pk, tenantId, requestId, { projection, names });
  if (!r) return { answer: json(404, NOT_FOUND) };
  return { id, pk, profile, secure, r };
}

export const handler = async (event) => {
  const claims = event?.requestContext?.authorizer?.jwt?.claims;
  if (!claims || !hrOrOwner(event)) return json(403, REFUSED);
  const { tenantId, refusal } = requireTenant(event);
  if (refusal) return { ...refusal, headers: { ...(refusal.headers ?? {}), 'Cache-Control': 'no-store' } };
  const table = process.env.CORE_PEOPLE_TABLE;
  const route = event?.routeKey ?? '';
  try {
    if (route === 'GET /v1/people/requests') {
      let start;
      const next = event.queryStringParameters?.next;
      if (typeof next === 'string' && next !== '') {
        try { start = JSON.parse(Buffer.from(next, 'base64').toString('utf8')); } catch { return json(400, { error: 'BAD_NEXT' }); }
        if (!start || typeof start !== 'object' || start.tenant_id?.S !== tenantId || !String(start.pk?.S ?? '').startsWith(`TENANT#${tenantId}#`)) return json(400, { error: 'BAD_NEXT' });
      }
      const out = await ddb.send(new QueryCommand({
        TableName: table, IndexName: 'open_requests', KeyConditionExpression: 'tenant_id = :t', ExpressionAttributeValues: { ':t': { S: tenantId } },
        ScanIndexForward: true, Limit: 50, ...(start ? { ExclusiveStartKey: start } : {}),
      }));
      const items = (out.Items ?? []).map((i) => unmarshall(i));
      const own = items.filter((i) => i.tenant_id === tenantId);
      if (own.length !== items.length) log('PERSON_ITEM_DROPPED', { count: items.length - own.length });
      const requests = own.map((i) => ({ person_id: i.person_id, request_id: i.request_id, request_type: i.request_type, display_name: i.display_name ?? null, created_at: i.created_at }));
      log('REQUESTS_READ', { tenant_id: tenantId, count: requests.length });
      return json(200, { requests, next: out.LastEvaluatedKey ? Buffer.from(JSON.stringify(out.LastEvaluatedKey)).toString('base64') : null });
    }
    const one = await readOne(event, tenantId, table);
    if (one.answer) return one.answer;
    if (/\/proof-link$/.test(route)) {
      if (typeof one.r.proof_document_id !== 'string' || one.r.proof_document_id === '') return json(404, NOT_FOUND);
      const at = new Date().toISOString();
      if (!process.env.EVENT_BUS_NAME) throw new Error('EVENT_BUS_NAME is not set');
      const sent = await bus.send(new PutEventsCommand({ Entries: [{
        EventBusName: process.env.EVENT_BUS_NAME, Source: 'naleko.people', DetailType: 'person.proof_opened',
        Detail: JSON.stringify({ tenant_id: tenantId, person_id: one.id, request_id: one.r.request_id, request_type: one.r.request_type, opened_by_sub: claims.sub, opened_at: at, actor: 'HUMAN' }),
      }] }));
      if (sent.FailedEntryCount > 0 || sent.Entries?.[0]?.ErrorCode) throw new Error('The audit bus did not take the entry');
      // NH-435 (D-435.6): a file that is gone gives 404, not a link to an error page. The first byte only, as myRequests looks at a proof.
      try {
        const head = await s3.send(new GetObjectCommand({ Bucket: process.env.UPLOAD_BUCKET, Key: proofKey(tenantId, one.id, one.r.proof_document_id), Range: 'bytes=0-0' }));
        head.Body?.destroy?.();
      } catch (e) {
        if (e?.name === 'NoSuchKey' || e?.name === 'NotFound' || e?.name === 'InvalidRange' || e?.$metadata?.httpStatusCode === 404 || e?.$metadata?.httpStatusCode === 416) return json(404, NOT_FOUND);
        throw e;
      }
      const clean = String(one.r.proof_file_name ?? 'proof').replace(/[^A-Za-z0-9._\- ]/g, '') || 'proof';
      const url = await getSignedUrl(s3, new GetObjectCommand({ Bucket: process.env.UPLOAD_BUCKET, Key: proofKey(tenantId, one.id, one.r.proof_document_id), ResponseContentDisposition: `inline; filename="${clean}"` }), { expiresIn: 300 });
      log('PROOF_OPENED', { tenant_id: tenantId, person_id: one.id, request_id: one.r.request_id, request_type: one.r.request_type });
      return json(200, { url, expiresIn: 300 });
    }
    log('REQUEST_READ', { tenant_id: tenantId, person_id: one.id, request_id: one.r.request_id, request_type: one.r.request_type });
    let checks = null;
    if (one.r.request_type === 'bank_account' && !isOwnRecord(one.profile, claims)) {
      checks = one.r.request_status === 'OPEN' ? await bankChecks({ ddb, table, tenantId, personId: one.id, profile: one.profile, request: one.r }) : await keptChecks(one.r, nameReader(ddb, table, tenantId));
    }
    return json(200, forHr(one.r, one.profile, one.secure, claims, checks));
  } catch (err) {
    console.error(JSON.stringify({ level: 'ERROR', message: 'PERSON_REQUESTS_FAILED', name: err?.name }));
    return json(500, FAILED);
  }
};
