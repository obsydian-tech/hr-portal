/**
 * NH-372 (ER-08): an employee's own record. Who the caller is (an employee ID token, found by sign-in only), the one read behind
 * GET /v1/me/details, and the checks for what an employee may change. Nothing here takes a person or a company from a request.
 */
import { QueryCommand } from '@aws-sdk/client-dynamodb';
import { unmarshall } from '@aws-sdk/util-dynamodb';
import { groupsOf } from './document-check.mjs';
import { isIdToken } from './hr-group.mjs';
import { sastToday } from './people-values.mjs';

export const HEADERS = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' };
export const json = (statusCode, body) => ({ statusCode, headers: HEADERS, body: JSON.stringify(body) });
export const log = (message, extra = {}) => console.log(JSON.stringify({ level: 'INFO', message, ...extra }));
/** A refusal from requireTenant (no company in the token), with no-store on it like every other answer. */
export const noStore = (r) => ({ ...r, headers: { ...(r.headers ?? {}), 'Cache-Control': 'no-store' } });
export const FAILED = { error: 'Something went wrong' };
export const NOT_FOUND = { error: "We can't find your record. Ask your HR team." };

const MAX_PAGES = 10;
const PERSON_KEY = /^TENANT#([^#]+)#PERSON#([A-Za-z0-9-]{1,64})$/;

/** An employee's ID token. Anything else (an access token, HR, a guest, the Agent API, no groups) is 403 Forbidden, before any read. */
export function employeeOnly(event) {
  const claims = event?.requestContext?.authorizer?.jwt?.claims;
  if (!claims || !isIdToken(claims) || !groupsOf(claims).includes('employee')) return { refusal: json(403, { error: 'Forbidden' }) };
  return { claims };
}

/** The person whose PROFILE holds this sign-in, in this company: one Query on by_signin. None, two or an odd key is 404. */
export async function findMe(ddb, tenantId, sub) {
  const out = await ddb.send(new QueryCommand({
    TableName: process.env.CORE_PEOPLE_TABLE,
    IndexName: 'by_signin',
    KeyConditionExpression: '#s = :s AND #t = :t',
    ExpressionAttributeNames: { '#s': 'user_sub', '#t': 'tenant_id' },
    ExpressionAttributeValues: { ':s': { S: String(sub) }, ':t': { S: tenantId } },
    Limit: 2,
  }));
  const found = out.Items ?? [];
  if (found.length === 0) return { refusal: json(404, NOT_FOUND) };
  if (found.length > 1) { log('PERSON_SIGNIN_TWICE', { tenant_id: tenantId, count: found.length }); return { refusal: json(404, NOT_FOUND) }; }
  const pk = found[0].pk?.S;
  const m = PERSON_KEY.exec(typeof pk === 'string' ? pk : '');
  if (!m || m[1] !== tenantId || found[0].sk?.S !== 'PROFILE') { log('PERSON_SIGNIN_BAD_KEY', { tenant_id: tenantId }); return { refusal: json(404, NOT_FOUND) }; }
  return { personId: m[2] };
}

const PATHS = [
  'pk', 'sk', 'kind', 'tenant_id',
  'first_name', 'last_name', 'preferred_name', 'status', 'start_date', 'job_title', 'department', 'manager_name',
  'work_email', 'phone', 'personal_email', 'address', 'emergency_contact', 'date_of_birth', 'version',
  'effective_from', 'currency',
  'id_number.last4', 'tax_number.last4', 'bank_account.last4',
];

/** Every item of the person's partition that the page needs (the Hidden values never named), read to the end or to the page cap. */
export async function readPartition(ddb, tenantId, personId) {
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
      ExpressionAttributeValues: { ':pk': { S: `TENANT#${tenantId}#PERSON#${personId}` } },
      ConsistentRead: true,
      ...(start ? { ExclusiveStartKey: start } : {}),
    }));
    pages++;
    items.push(...(page.Items ?? []).map((i) => unmarshall(i)));
    start = page.LastEvaluatedKey;
    if (start && pages >= MAX_PAGES) { capped = true; break; }
  } while (start);
  if (capped) log('MY_DETAILS_CAPPED', { tenant_id: tenantId, person_id: personId });
  const own = items.filter((i) => i.tenant_id === tenantId);
  if (own.length !== items.length) log('PERSON_ITEM_DROPPED', { count: items.length - own.length });
  const profile = own.find((i) => i.sk === 'PROFILE' && i.kind === 'PROFILE');
  return { own, profile, capped };
}

const val = (v) => (v === undefined || v === null || v === '' ? null : v);
const last4Of = (secure) => (secure && typeof secure.last4 === 'string' && secure.last4 !== '' ? secure.last4 : null);

/** One emergency contact as the page and the answer hold it. */
export const contactOf = (c) => ({ name: val(c?.name), relationship: val(c?.relationship), phone: val(c?.phone) });
export const contactsOf = (list) => (Array.isArray(list) ? list.map(contactOf) : []);

/** The D-372.7 answer, built field by field from the person's own items. */
export function answerOf({ own, profile, capped }) {
  const today = sastToday();
  const latest = (kind) => own.filter((i) => i.kind === kind && typeof i.effective_from === 'string' && i.effective_from <= today).sort((a, b) => (a.effective_from < b.effective_from ? 1 : -1))[0];
  const jobLine = latest('JOB');
  const pay = latest('PAY');
  const sec = own.find((i) => i.sk === 'SECURE' && i.kind === 'SECURE') ?? {};
  const hid = (f) => { const l = last4Of(sec[f]); return { held: l !== null, last4: l }; };
  return {
    me: {
      first_name: val(profile.first_name), last_name: val(profile.last_name), preferred_name: val(profile.preferred_name), status: val(profile.status),
      start_date: val(profile.start_date), job_title: val(profile.job_title), department: val(profile.department), manager_name: val(profile.manager_name),
      signin_email: val(profile.work_email), phone: val(profile.phone), personal_email: val(profile.personal_email), address: val(profile.address),
      date_of_birth: val(profile.date_of_birth), version: val(profile.version),
    },
    emergency_contacts: contactsOf(profile.emergency_contact),
    job: { job_title: val(profile.job_title), since: jobLine ? jobLine.effective_from : null },
    hidden: { id_number: hid('id_number'), tax_number: hid('tax_number'), bank_account: hid('bank_account'), salary: { held: !!pay, currency: pay ? val(pay.currency) : null } },
    capped,
  };
}

// ---------------------------------------------------------------- what an employee may change

export const CHANGEABLE = ['phone', 'personal_email', 'address', 'emergency_contacts'];
const NUMBERS = 'Use numbers and spaces only, like 081 234 5678.';
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function phoneProblem(v) {
  if (typeof v !== 'string') return NUMBERS;
  const t = v.trim();
  if (t === '') return 'This is required';
  const digits = t.replace(/\D/g, '').length;
  return /^\+?[\d ]+$/.test(t) && digits >= 9 && digits <= 15 ? null : NUMBERS;
}

/**
 * Checks the fields of a save. Returns { problems } (every problem at once, keyed by field) or { values } holding the cleaned
 * value of each field sent: trimmed text, a lower-cased personal email ('' clears it) and the contacts as stored.
 */
export function checkChanges(body) {
  const problems = {};
  const values = {};
  if ('phone' in body) {
    const p = phoneProblem(body.phone);
    if (p) problems.phone = p; else values.phone = body.phone.trim();
  }
  if ('personal_email' in body) {
    const v = body.personal_email;
    if (v === null || (typeof v === 'string' && v.trim() === '')) values.personal_email = '';
    else if (typeof v !== 'string' || !EMAIL.test(v.trim()) || v.trim().length > 254) problems.personal_email = 'Check the email address';
    else values.personal_email = v.trim().toLowerCase();
  }
  if ('address' in body) {
    const v = typeof body.address === 'string' ? body.address.trim() : '';
    if (v === '') problems.address = 'This is required';
    else if (v.length > 200) problems.address = 'Use 200 characters or fewer';
    else values.address = v;
  }
  if ('emergency_contacts' in body) {
    const list = body.emergency_contacts;
    if (!Array.isArray(list)) problems.emergency_contacts = 'This is required';
    else if (list.length > 2) problems.emergency_contacts = 'You can add up to 2.';
    else {
      const clean = [];
      let bad = false;
      list.forEach((c, i) => {
        const at = `emergency_contacts.${i}`;
        const name = typeof c?.name === 'string' ? c.name.trim() : '';
        const relationship = typeof c?.relationship === 'string' ? c.relationship.trim() : '';
        if (name === '') { problems[`${at}.name`] = 'This is required'; bad = true; } else if (name.length > 100) { problems[`${at}.name`] = 'Use 100 characters or fewer'; bad = true; }
        if (relationship.length > 50) { problems[`${at}.relationship`] = 'Use 50 characters or fewer'; bad = true; }
        const p = phoneProblem(c?.phone);
        if (p) { problems[`${at}.phone`] = p; bad = true; }
        if (!bad) clean.push({ name, ...(relationship ? { relationship } : {}), phone: c.phone.trim() });
      });
      if (!bad) values.emergency_contact = clean;
    }
  }
  return Object.keys(problems).length ? { problems } : { values };
}
