/**
 * NH-373 (ER-09): change requests. The rules every request route shares: which types exist, how each new value is checked, who may decide,
 * how a request is found inside a person's partition, and the answers. Pure functions apart from the one Query helper. Never a value in a log.
 */
import { QueryCommand } from '@aws-sdk/client-dynamodb';
import { unmarshall } from '@aws-sdk/util-dynamodb';
import { validSaId } from './employee-input.mjs';
import { rolesOf } from './roles.mjs';
import { isRealDate, sastToday } from './people-values.mjs';
import { REQUEST_TYPES, requestMarker } from './people-items.mjs';

export { REQUEST_TYPES, requestMarker };
export const SECURE_TYPES = ['bank_account', 'id_number', 'tax_number'];
export const ACCOUNT_TYPES = ['Cheque', 'Savings', 'Transmission'];
export const PROOF_PREFIX = 'person-requests';
export const PROOF_ID = /^prf_[a-z2-7]{26}$/;
export const REQUEST_ID = /^req_[0-9a-f-]{36}$/;
export const NOT_ALLOWED_KEYS = ['person_id', 'employee_id', 'tenant_id', 'tenantId', 'user_sub'];
/** The detail named in a change request email (NH-373 step B, D-373.23): "your {detail}". */
export const DETAIL_WORDS = { bank_account: 'bank account', legal_name: 'legal name', id_number: 'ID number', tax_number: 'tax number', date_of_birth: 'date of birth' };
export const STATUS_WORD = { OPEN: 'waiting', APPROVED: 'approved', DECLINED: 'declined', CANCELLED: 'cancelled' };
const CONTROL = /[\u0000-\u001f\u007f]/;

export const HEADERS = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' };
export const json = (statusCode, body) => ({ statusCode, headers: HEADERS, body: JSON.stringify(body) });
export const log = (message, extra = {}) => console.log(JSON.stringify({ level: 'INFO', message, ...extra }));
export const FAILED = { error: 'Something went wrong' };

/** The proof file's key: person-requests/<company>/<person>/<proof id>. No file name in it. */
export const proofKey = (tenantId, personId, proofId) => `${PROOF_PREFIX}/${tenantId}/${personId}/${proofId}`;

/** A body key that names a person or a company: the first one found, or null. Looks at the top level only. */
export function namesSomeone(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
  return NOT_ALLOWED_KEYS.find((k) => Object.prototype.hasOwnProperty.call(obj, k)) ?? null;
}

/** No sentence is given for the bank field problems yet (Iggie owes the words): the problem is a code the screen turns into his words. Checks one new value. Returns { ok: true, value, plain, last4 } or { ok: false, problems }. `plain` is what is encrypted (secure types). */
export function checkValue(type, raw, today = sastToday()) {
  const v = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  if (type === 'bank_account') {
    const problems = {};
    const bank = typeof v.bank === 'string' ? v.bank.trim() : '';
    if (bank === '') problems.bank = 'This is required';
    else if (bank.length > 60 || CONTROL.test(bank)) problems.bank = 'TOO_LONG';
    const acc = typeof v.account_number === 'string' ? v.account_number.replace(/\s+/g, '') : '';
    if (acc === '') problems.account_number = 'This is required';
    else if (!/^\d{6,16}$/.test(acc)) problems.account_number = 'NOT_VALID';
    if (typeof v.type !== 'string' || v.type === '') problems.type = 'This is required';
    else if (!ACCOUNT_TYPES.includes(v.type)) problems.type = 'NOT_VALID';
    let branch = null;
    if (v.branch !== undefined && v.branch !== null && v.branch !== '') {
      branch = typeof v.branch === 'string' ? v.branch.replace(/\s+/g, '') : '';
      if (!/^\d{6}$/.test(branch)) problems.branch = 'NOT_VALID';
    }
    if (Object.keys(problems).length) return { ok: false, problems };
    const value = { bank, branch, type: v.type, account_number: acc };
    return { ok: true, value, plain: JSON.stringify(value), last4: acc.slice(-4), digits: acc };
  }
  if (type === 'id_number') {
    const id = typeof v.id_number === 'string' ? v.id_number.replace(/\s+/g, '') : '';
    if (!validSaId(id)) return { ok: false, problems: { id_number: 'Check the ID number. It has 13 digits.' } };
    return { ok: true, value: id, plain: id, last4: id.slice(-4) };
  }
  if (type === 'tax_number') {
    const t = typeof v.tax_number === 'string' ? v.tax_number.replace(/\s+/g, '') : '';
    if (!/^\d{10}$/.test(t)) return { ok: false, problems: { tax_number: 'Check the tax number. It has 10 digits.' } };
    return { ok: true, value: t, plain: t, last4: t.slice(-4) };
  }
  if (type === 'legal_name') {
    const problems = {};
    const out = {};
    for (const f of ['first_name', 'last_name']) {
      const s = typeof v[f] === 'string' ? v[f].trim() : '';
      if (s === '') problems[f] = 'This is required';
      else if (s.length > 100 || CONTROL.test(s)) problems[f] = 'Use 100 characters or fewer';
      else out[f] = s;
    }
    if (Object.keys(problems).length) return { ok: false, problems };
    return { ok: true, value: out };
  }
  if (type === 'date_of_birth') {
    const d = v.date_of_birth;
    if (!isRealDate(d) || d < '1900-01-01' || d > today) return { ok: false, problems: { date_of_birth: 'Check the date' } };
    return { ok: true, value: { date: d } };
  }
  return { ok: false, problems: { request_type: 'NOT_VALID' } };
}

/** The same value as the record already holds (legal name and date of birth only; bank, ID and tax have no such check). */
export function sameAsNow(type, value, profile) {
  if (type === 'legal_name') return value.first_name === profile.first_name && value.last_name === profile.last_name;
  if (type === 'date_of_birth') return value.date === profile.date_of_birth;
  return false;
}

/** HR or the owner (admin, old admin groups included). */
export function hrOrOwner(event) {
  const roles = rolesOf(event).roles;
  return roles.includes('hr_staff') || roles.includes('admin');
}

/** The caller is the person: the PROFILE's user_sub is the caller's sub, or its work email is the caller's verified email (any case). */
export function isOwnRecord(profile, claims) {
  const sub = typeof claims?.sub === 'string' ? claims.sub : '';
  if (sub !== '' && typeof profile?.user_sub === 'string' && profile.user_sub === sub) return true;
  const verified = claims?.email_verified === true || String(claims?.email_verified ?? '').toLowerCase() === 'true';
  const mail = String(claims?.email ?? '').trim().toLowerCase();
  return verified && mail !== '' && String(profile?.work_email ?? '').trim().toLowerCase() === mail;
}

/** A person's name as the lists show it: the preferred name, else the first name, then the last name. */
export function displayName(profile) {
  const first = typeof profile?.preferred_name === 'string' && profile.preferred_name.trim() !== '' ? profile.preferred_name.trim() : profile?.first_name;
  return [first, profile?.last_name].filter(Boolean).join(' ');
}

export const nameOf = (claims) => [claims?.given_name, claims?.family_name].filter(Boolean).join(' ').trim() || String(claims?.email ?? '');

/** One page (50) of the company's waiting requests, oldest first, and where the next page starts. */
export async function openRequests(ddb, tenantId, start) {
  const out = await ddb.send(new QueryCommand({
    TableName: process.env.CORE_PEOPLE_TABLE, IndexName: 'open_requests', KeyConditionExpression: 'tenant_id = :t', ExpressionAttributeValues: { ':t': { S: tenantId } },
    ScanIndexForward: true, Limit: 50, ...(start ? { ExclusiveStartKey: start } : {}),
  }));
  const items = (out.Items ?? []).map((i) => unmarshall(i));
  const own = items.filter((i) => i.tenant_id === tenantId);
  if (own.length !== items.length) log('PERSON_ITEM_DROPPED', { count: items.length - own.length });
  return { requests: own.map((i) => ({ person_id: i.person_id, request_id: i.request_id, request_type: i.request_type, display_name: i.display_name ?? null, created_at: i.created_at })), last: out.LastEvaluatedKey };
}

/** One request of a person, found by its id: a Query of the partition's REQ items with a filter, no Limit (S-2). Another company's item is dropped. */
export async function findRequest(ddb, table, pk, tenantId, requestId, { projection, names } = {}) {
  let start;
  do {
    const out = await ddb.send(new QueryCommand({
      TableName: table,
      KeyConditionExpression: 'pk = :pk AND begins_with(sk, :p)',
      FilterExpression: 'request_id = :rid',
      ExpressionAttributeValues: { ':pk': { S: pk }, ':p': { S: 'REQ#' }, ':rid': { S: requestId } },
      ...(projection ? { ProjectionExpression: projection, ExpressionAttributeNames: names } : {}),
      ConsistentRead: true,
      ...(start ? { ExclusiveStartKey: start } : {}),
    }));
    const hit = (out.Items ?? []).map((i) => unmarshall(i)).find((r) => r.tenant_id === tenantId && r.kind === 'REQ' && r.request_id === requestId);
    if (hit) return hit;
    start = out.LastEvaluatedKey;
  } while (start);
  return null;
}

/**
 * NH-435 (N-3): the request of this person, any status, that already holds this proof file, or null. Same walk as findRequest: every page, no Limit,
 * own company only.
 */
export async function requestHoldingProof(ddb, table, pk, tenantId, proofId) {
  let start;
  do {
    const out = await ddb.send(new QueryCommand({
      TableName: table,
      KeyConditionExpression: 'pk = :pk AND begins_with(sk, :p)',
      FilterExpression: 'proof_document_id = :prf',
      ExpressionAttributeValues: { ':pk': { S: pk }, ':p': { S: 'REQ#' }, ':prf': { S: proofId } },
      ConsistentRead: true,
      ...(start ? { ExclusiveStartKey: start } : {}),
    }));
    const hit = (out.Items ?? []).map((i) => unmarshall(i)).find((r) => r.tenant_id === tenantId && r.kind === 'REQ' && r.proof_document_id === proofId);
    if (hit) return hit;
    start = out.LastEvaluatedKey;
  } while (start);
  return null;
}

/** The employee's view of one request (D-373.10): never a value, a ciphertext, who decided or a plain new name or date. */
export function mine(r) {
  const secure = SECURE_TYPES.includes(r.request_type);
  return {
    request_id: r.request_id, request_type: r.request_type, status: STATUS_WORD[r.request_status] ?? 'waiting', created_at: r.created_at ?? null,
    decided_at: r.decided_at ?? null, effective_from: r.effective_from ?? null, reason: r.request_status === 'DECLINED' ? (r.reason ?? null) : null,
    file_name: r.proof_file_name ?? null, ...(secure ? { asked_last4: r.new_value?.last4 ?? null } : {}),
  };
}

/**
 * NH-379 (D-379.10): what Batsi read, for HR and the owner only. null, or { state, name, number, read_at } with state reading, read,
 * could_not_read or skipped. A reading older than 5 minutes is could_not_read; a decided request still reading is null.
 */
export const READING_LIMIT_MS = 5 * 60_000;
const LOW = { MATCHES: 'matches', DIFFERENT: 'different', NOT_FOUND: 'not_found' };
export function batsiOf(r, now = Date.now()) {
  const l = r?.batsi_line;
  if (!l || typeof l !== 'object' || Array.isArray(l)) return null;
  const at = typeof l.at === 'string' ? l.at : null;
  if (l.state === 'READING') {
    if (r.request_status !== 'OPEN') return null;
    const old = at === null || !(now - Date.parse(at) <= READING_LIMIT_MS);
    return { state: old ? 'could_not_read' : 'reading', name: null, number: null, read_at: at };
  }
  if (l.state === 'COULD_NOT_READ') return { state: 'could_not_read', name: null, number: null, read_at: at };
  if (l.state === 'SKIPPED') return { state: 'skipped', name: null, number: null, read_at: at };
  if (l.state === 'READ') {
    const name = LOW[l.name];
    if (!name) return null;
    const number = l.number === null || l.number === undefined ? null : LOW[l.number];
    if (number === undefined) return null;
    return { state: 'read', name, number, read_at: at };
  }
  return null;
}

/** HR's view of one request (D-373.14). */
export function forHr(r, profile, secure, claims, checks = null) {
  const t = r.request_type;
  let now; let asked;
  if (SECURE_TYPES.includes(t)) {
    const held = secure?.[t];
    const l = typeof held?.last4 === 'string' && held.last4 !== '' ? held.last4 : null;
    now = { held: l !== null, last4: l };
    asked = { last4: r.new_value?.last4 ?? null };
  } else if (t === 'legal_name') {
    now = { first_name: profile.first_name ?? null, last_name: profile.last_name ?? null };
    asked = { first_name: r.new_value?.first_name ?? null, last_name: r.new_value?.last_name ?? null };
  } else {
    now = { date: profile.date_of_birth ?? null };
    asked = { date: r.new_value?.date ?? null };
  }
  return {
    request: {
      request_id: r.request_id, request_type: t, status: STATUS_WORD[r.request_status] ?? 'waiting', created_at: r.created_at ?? null,
      person_name: displayName(profile), now, asked, file_name: r.proof_file_name ?? null,
      decided_at: r.decided_at ?? null, decided_by_name: r.decided_by_name ?? null, reason: r.reason ?? null, effective_from: r.effective_from ?? null,
      own: isOwnRecord(profile, claims), checks, batsi: batsiOf(r),
    },
    person: { status: profile.status ?? null, version: profile.version ?? null },
  };
}
