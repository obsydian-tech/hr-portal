/**
 * NH-370 (ER-06): GET /v1/people/{id}. One person's record for HR: one Query of the person's own partition, with a projection
 * that never names a ciphertext, a salary or a value of a Hidden field. HR only; the company comes from the token only.
 */
import { DynamoDBClient, QueryCommand } from '@aws-sdk/client-dynamodb';
import { unmarshall } from '@aws-sdk/util-dynamodb';
import { groupsOf } from '../shared/document-check.mjs';
import { isIdToken } from '../shared/hr-group.mjs';
import { requireTenant } from '../shared/tenant.mjs';

const ddb = new DynamoDBClient({});
const HEADERS = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' };
const json = (statusCode, body) => ({ statusCode, headers: HEADERS, body: JSON.stringify(body) });
const MAX_PAGES = 10;
const PATHS = [
  'pk', 'sk', 'kind', 'tenant_id',
  'first_name', 'last_name', 'preferred_name', 'status', 'start_date', 'job_title', 'department', 'manager_name', 'location', 'work_type',
  'staff_number', 'work_email', 'phone', 'personal_email', 'address', 'emergency_contact', 'date_of_birth', 'employee_id', 'version',
  'end_date', 'leave_reason', 'source', 'open_employment',
  'effective_from', 'effective_to', 'reason',
  'currency', 'period',
  'request_id', 'request_type', 'created_at', 'request_status',
  'field', 'changed_at', 'changed_by_name', 'shown_by_name',
  'id_number.last4', 'tax_number.last4', 'bank_account.last4',
];
const log = (message, extra = {}) => console.log(JSON.stringify({ level: 'INFO', message, ...extra }));
const sastToday = () => new Date(Date.now() + 2 * 3600 * 1000).toISOString().slice(0, 10);
const dayBefore = (day) => { const d = new Date(`${day}T00:00:00Z`); d.setUTCDate(d.getUTCDate() - 1); return d.toISOString().slice(0, 10); };
const val = (v) => (v === undefined ? null : v);
const text = (v) => (v === undefined || v === null || v === '' ? null : v);
const contactsOf = (list) => (Array.isArray(list) ? list.map((c) => ({ name: text(c?.name), relationship: text(c?.relationship), phone: text(c?.phone) })) : []);
const last4Of = (secure) => (secure && typeof secure.last4 === 'string' && secure.last4 !== '' ? secure.last4 : null);

export const handler = async (event) => {
  const claims = event?.requestContext?.authorizer?.jwt?.claims;
  if (!claims || !isIdToken(claims) || !groupsOf(claims).includes('hr_staff')) return json(403, { error: 'Only HR can see a record' });
  const { tenantId, refusal } = requireTenant(event);
  if (refusal) return refusal;
  const id = event.pathParameters?.id;
  if (typeof id !== 'string' || !/^[A-Za-z0-9-]{1,64}$/.test(id)) return json(400, { error: 'BAD_ID' });
  try {
    const names = {};
    const projection = PATHS.map((p) => p.split('.').map((seg) => { const k = `#${seg}`; names[k] = seg; return k; }).join('.')).join(', ');
    const items = [];
    let start;
    let capped = false;
    let pages = 0;
    do {
      const page = await ddb.send(new QueryCommand({
        TableName: process.env.CORE_PEOPLE_TABLE,
        KeyConditionExpression: '#pk = :pk',
        ProjectionExpression: projection,
        ExpressionAttributeNames: { ...names, '#pk': 'pk' },
        ExpressionAttributeValues: { ':pk': { S: `TENANT#${tenantId}#PERSON#${id}` } },
        ConsistentRead: true,
        ...(start ? { ExclusiveStartKey: start } : {}),
      }));
      pages++;
      items.push(...(page.Items ?? []).map((i) => unmarshall(i)));
      start = page.LastEvaluatedKey;
      if (start && pages >= MAX_PAGES) { capped = true; break; }
    } while (start);
    if (capped) log('PERSON_READ_CAPPED', { tenant_id: tenantId, person_id: id });
    const own = items.filter((i) => i.tenant_id === tenantId);
    if (own.length !== items.length) log('PERSON_ITEM_DROPPED', { count: items.length - own.length });
    const profile = own.find((i) => i.sk === 'PROFILE' && i.kind === 'PROFILE');
    if (!profile) return json(404, { error: 'Not found' });
    const of = (kind) => own.filter((i) => i.kind === kind).sort((a, b) => (a.sk < b.sk ? 1 : -1));
    const today = sastToday();

    // NH-376 (D-376.17): the employment shown is the one the PROFILE names as open, else (as before) the one with no end, else the newest.
    // Job and pay lines dated before its start belong to an earlier employment: always past, never current or held.
    const emps = of('EMP');
    const emp = emps.find((e) => e.sk === profile.open_employment) ?? emps.find((e) => !e.end_date) ?? emps[0];
    const employment = emp ? { start_date: val(emp.start_date), end_date: val(emp.end_date), source: String(emp.source ?? '').startsWith('offer:') ? 'offer' : emp.source === 'upload' ? 'upload' : 'hr', leave_reason: val(emp.leave_reason) } : null;
    const since = emp?.start_date ?? '';

    const lines = of('JOB');
    const current = lines.find((l) => l.effective_from <= today && l.effective_from >= since);
    const jobs = lines.map((l, i) => {
      const when = l.effective_from > today ? 'upcoming' : l === current ? 'current' : 'past';
      const newer = lines[i - 1];
      return {
        effective_from: l.effective_from, effective_to: l.effective_to ?? (when === 'past' && newer ? dayBefore(newer.effective_from) : null),
        job_title: val(l.job_title), department: val(l.department), manager_name: val(l.manager_name), location: val(l.location), work_type: val(l.work_type), reason: val(l.reason), when,
      };
    });

    const pay = of('PAY').find((p) => p.effective_from <= today && p.effective_from >= since);
    const sec = own.find((i) => i.sk === 'SECURE' && i.kind === 'SECURE') ?? {};
    const hid = (f) => { const l = last4Of(sec[f]); return { held: l !== null, last4: l }; };

    const body = {
      person: {
        person_id: id, employee_id: val(profile.employee_id), first_name: val(profile.first_name), last_name: val(profile.last_name), preferred_name: val(profile.preferred_name),
        status: val(profile.status), start_date: val(profile.start_date), job_title: val(profile.job_title), department: val(profile.department), manager_name: val(profile.manager_name),
        location: val(profile.location), work_type: val(profile.work_type), staff_number: val(profile.staff_number), work_email: val(profile.work_email), phone: val(profile.phone),
        personal_email: val(profile.personal_email), address: val(profile.address), date_of_birth: val(profile.date_of_birth), version: val(profile.version),
      },
      emergency_contacts: contactsOf(profile.emergency_contact),
      employment,
      employments: emps.length,
      jobs,
      hidden: { id_number: hid('id_number'), tax_number: hid('tax_number'), bank_account: hid('bank_account'), salary: { held: !!pay, currency: pay ? val(pay.currency) : null } },
      open_requests: of('REQ').filter((r) => r.request_status === 'OPEN').map((r) => ({ request_id: r.request_id, request_type: r.request_type, created_at: r.created_at })),
      recent_changes: of('HIST').slice(0, 10).map((h) => ({ field: h.field, at: h.changed_at, by: val(h.changed_by_name) })),
      shows: of('SHOW').slice(0, 20).map((s) => ({ field: s.field, by: s.shown_by_name, at: s.changed_at })),
      capped,
    };
    log('PERSON_READ', { tenant_id: tenantId, person_id: id, sub: claims.sub, counts: Object.fromEntries(['PROFILE', 'SECURE', 'EMP', 'JOB', 'PAY', 'REQ', 'HIST', 'SHOW'].map((k) => [k, own.filter((i) => i.kind === k).length])) });
    return json(200, body);
  } catch (err) {
    console.error(JSON.stringify({ level: 'ERROR', message: 'PERSON_READ_FAILED', name: err?.name }));
    return json(500, { error: 'Something went wrong' });
  }
};
