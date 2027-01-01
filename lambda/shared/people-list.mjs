/** NH-369 / NH-545: the company's people (by_company, cap 5,000), who matches what was typed, and their order. Moved out of peopleList; the phone's search uses it too. */
import { DynamoDBClient, QueryCommand } from '@aws-sdk/client-dynamodb';
import { unmarshall } from '@aws-sdk/util-dynamodb';

const ddb = new DynamoDBClient({});
const CAP = 5000;
const FIELDS = ['kind', 'tenant_id', 'person_id', 'first_name', 'last_name', 'preferred_name', 'status', 'job_title', 'department', 'manager_name', 'start_date', 'location', 'work_type', 'staff_number', 'work_email'];
export const STATUSES = ['NEW', 'ACTIVE', 'ON_NOTICE', 'LEFT', 'WITHDRAWN'];
const log = (message, extra = {}) => console.log(JSON.stringify({ level: 'INFO', message, ...extra }));
const low = (v) => String(v ?? '').toLocaleLowerCase('en');

export async function readCompany(tenantId) {
  const rows = [];
  let start;
  let capped = false;
  do {
    const page = await ddb.send(new QueryCommand({
      TableName: process.env.CORE_PEOPLE_TABLE,
      IndexName: 'by_company',
      KeyConditionExpression: '#t = :t',
      ProjectionExpression: FIELDS.map((_f, i) => `#f${i}`).join(', '),
      ExpressionAttributeNames: { '#t': 'tenant_id', ...Object.fromEntries(FIELDS.map((f, i) => [`#f${i}`, f])) },
      ExpressionAttributeValues: { ':t': { S: tenantId } },
      ...(start ? { ExclusiveStartKey: start } : {}),
    }));
    rows.push(...(page.Items ?? []).map((i) => unmarshall(i)));
    start = page.LastEvaluatedKey;
    if (rows.length > CAP) { capped = true; break; }
  } while (start);
  if (rows.length > CAP) rows.length = CAP;
  if (capped) log('PEOPLE_LIST_CAPPED', { tenant_id: tenantId, count: CAP });
  let dropped = 0;
  const own = rows.filter((r) => { const ok = r.tenant_id === tenantId && r.kind === 'PROFILE'; if (!ok) dropped++; return ok; });
  if (dropped) log('PEOPLE_LIST_DROPPED', { count: dropped });
  return { rows: own, capped };
}

export function matches(r, f) {
  if (f.status === 'not_left' && r.status === 'LEFT') return false;
  if (STATUSES.includes(f.status) && r.status !== f.status) return false;
  if (f.department !== null && low(r.department).trim() !== f.department) return false;
  if (f.q !== null) {
    const first = low(r.first_name); const last = low(r.last_name); const pref = low(r.preferred_name);
    const hay = [first, last, pref, `${first} ${last}`, pref ? `${pref} ${last}` : ''];
    if (!hay.some((h) => h && h.includes(f.q))) return false;
  }
  return true;
}
export const order = (a, b) => low(a.last_name).localeCompare(low(b.last_name), 'en') || low(a.first_name).localeCompare(low(b.first_name), 'en') || String(a.person_id).localeCompare(String(b.person_id), 'en');

