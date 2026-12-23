/**
 * NH-380 (ER-16): GET /v1/me/team. A manager reads their own direct team: found by their sign-in and the company in their token, never by
 * an id from the request. Two index Queries (by_signin, then by_manager), no read of the table itself.
 */
import { DynamoDBClient, QueryCommand } from '@aws-sdk/client-dynamodb';
import { unmarshall } from '@aws-sdk/util-dynamodb';
import { holds } from '../shared/roles.mjs';
import { isIdToken } from '../shared/hr-group.mjs';
import { managerKey } from '../shared/people-items.mjs';
import { requireTenant } from '../shared/tenant.mjs';

const ddb = new DynamoDBClient({});
const HEADERS = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' };
const json = (statusCode, body) => ({ statusCode, headers: HEADERS, body: JSON.stringify(body) });
const log = (message, extra = {}) => console.log(JSON.stringify({ level: 'INFO', message, ...extra }));
const NO_RECORD = { found: false, people: [], capped: false };
const MAX_PAGES = 10;
const MAX_PEOPLE = 500;
const PERSON_KEY = /^TENANT#([^#]+)#PERSON#([A-Za-z0-9-]{1,64})$/;
const LISTED = new Set(['NEW', 'ACTIVE', 'ON_NOTICE']);
const val = (v) => (v === undefined || v === null || v === '' ? null : v);

async function findMe(tenantId, sub) {
  const out = await ddb.send(new QueryCommand({
    TableName: process.env.CORE_PEOPLE_TABLE,
    IndexName: 'by_signin',
    KeyConditionExpression: '#s = :s AND #t = :t',
    ExpressionAttributeNames: { '#s': 'user_sub', '#t': 'tenant_id' },
    ExpressionAttributeValues: { ':s': { S: String(sub) }, ':t': { S: tenantId } },
    Limit: 2,
  }));
  const found = out.Items ?? [];
  if (found.length === 0) return null;
  if (found.length > 1) { log('PERSON_SIGNIN_TWICE', { tenant_id: tenantId, count: found.length }); return null; }
  const pk = found[0].pk?.S;
  const m = PERSON_KEY.exec(typeof pk === 'string' ? pk : '');
  if (!m || m[1] !== tenantId || found[0].sk?.S !== 'PROFILE') { log('PERSON_SIGNIN_BAD_KEY', { tenant_id: tenantId }); return null; }
  return m[2];
}

export const handler = async (event) => {
  const claims = event?.requestContext?.authorizer?.jwt?.claims;
  if (!claims || !isIdToken(claims) || !holds(event, { roles: ['manager'] })) return json(403, { error: 'Forbidden' });
  const { tenantId, refusal } = requireTenant(event);
  if (refusal) return { ...refusal, headers: { ...(refusal.headers ?? {}), 'Cache-Control': 'no-store' } };
  try {
    const personId = await findMe(tenantId, claims.sub);
    if (!personId) return json(200, NO_RECORD);
    const prefix = `TENANT#${tenantId}#PERSON#`;
    const people = [];
    let start;
    let pages = 0;
    let capped = false;
    let dropped = 0;
    do {
      const page = await ddb.send(new QueryCommand({
        TableName: process.env.CORE_PEOPLE_TABLE,
        IndexName: 'by_manager',
        KeyConditionExpression: '#m = :m',
        ProjectionExpression: '#pk, #sk, #kind, #first, #last, #pref, #title, #mail, #start, #status',
        ExpressionAttributeNames: { '#m': 'mgr_key', '#pk': 'pk', '#sk': 'sk', '#kind': 'kind', '#first': 'first_name', '#last': 'last_name', '#pref': 'preferred_name', '#title': 'job_title', '#mail': 'work_email', '#start': 'start_date', '#status': 'status' },
        ExpressionAttributeValues: { ':m': { S: managerKey(tenantId, personId) } },
        ...(start ? { ExclusiveStartKey: start } : {}),
      }));
      pages++;
      for (const item of page.Items ?? []) {
        const row = unmarshall(item);
        if (typeof row.pk !== 'string' || !row.pk.startsWith(prefix) || row.kind !== 'PROFILE' || row.sk !== 'PROFILE' || row.pk === `${prefix}${personId}`) { dropped++; continue; }
        if (!LISTED.has(row.status)) continue;
        people.push({
          id: row.pk.slice(prefix.length), first_name: val(row.first_name), last_name: val(row.last_name), preferred_name: val(row.preferred_name), job_title: val(row.job_title),
          email: val(row.work_email), status: val(row.status), start_date: val(row.start_date),
        });
      }
      start = page.LastEvaluatedKey;
      if (start && (pages >= MAX_PAGES || people.length >= MAX_PEOPLE)) { capped = true; break; }
    } while (start);
    if (dropped) log('MY_TEAM_DROPPED', { tenant_id: tenantId, count: dropped });
    if (capped) log('MY_TEAM_CAPPED', { tenant_id: tenantId, person_id: personId });
    const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
    people.sort((a, b) => cmp(a.last_name ?? '', b.last_name ?? '') || cmp(a.first_name ?? '', b.first_name ?? '') || cmp(a.id, b.id));
    const shown = people.slice(0, MAX_PEOPLE).map(({ id, ...rest }) => rest);
    log('MY_TEAM_READ', { tenant_id: tenantId, person_id: personId, count: shown.length });
    return json(200, { found: true, people: shown, capped });
  } catch (err) {
    console.error(JSON.stringify({ level: 'ERROR', message: 'MY_TEAM_READ_FAILED', name: err?.name }));
    return json(500, { error: 'Something went wrong' });
  }
};
