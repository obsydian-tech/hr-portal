/**
 * NH-365 (ER-01): builds every item of the core-people table and the write commands that change them.
 *
 * Plain values in, plain items and DynamoDB low-level (marshalled) command params out. Node's own modules and
 * local files only: the Lambdas using this ship no packages. No KMS call: secure values arrive already encrypted
 * as { ct, last4? } objects, and the bank hash arrives precomputed.
 *
 * Every item carries tenant_id, kind, person_id, origin, changed_by and changed_at. Index key attributes are
 * written only on the item kinds that belong in each index (sparse by design). No command deletes an item.
 */
import { randomBytes } from 'node:crypto';
import { tenantKey, TENANT_ID_PATTERN } from './tenant.mjs';

export const ORIGINS = ['app', 'offer', 'migration', 'upload', 'daily', 'e2e', 'hr', 'self'];
export const STATUSES = ['NEW', 'ACTIVE', 'ON_NOTICE', 'LEFT', 'WITHDRAWN'];
/** Allowed status moves, from -> to. */
export const STATUS_MOVES = { NEW: ['ACTIVE', 'WITHDRAWN'], ACTIVE: ['ON_NOTICE'], ON_NOTICE: ['ACTIVE', 'LEFT'], LEFT: ['NEW'], WITHDRAWN: ['NEW'] };
export const SECURE_FIELDS = ['id_number', 'tax_number', 'bank_account'];
export const RESTRICTED_REQUEST_TYPES = ['bank_account', 'id_number', 'tax_number', 'salary'];
export const REQUEST_STATUSES = ['OPEN', 'APPROVED', 'DECLINED', 'CANCELLED'];
/** NH-373: the five details an employee may ask HR to change. salary stays restricted but is never a new OPEN request. */
export const REQUEST_TYPES = ['bank_account', 'id_number', 'tax_number', 'legal_name', 'date_of_birth'];
const SECURE_REQUEST_TYPES = ['bank_account', 'id_number', 'tax_number'];
/** NH-373: the PROFILE marker of an open request of each type (bank keeps NH-365's name). */
export const requestMarker = (type) => (type === 'bank_account' ? 'open_bank_request' : `open_${type}_request`);
/** Fields whose history line says only "changed". */
export const HIDDEN_FIELDS = [...new Set([...SECURE_FIELDS, 'salary', ...RESTRICTED_REQUEST_TYPES])];
export const JOB_COPY_FIELDS = ['job_title', 'department', 'manager_id', 'manager_name', 'location', 'work_type'];
/** NH-376 (ER-12): the five reasons a person leaves (codes; the page shows the words). */
export const LEAVE_REASONS = ['RESIGNATION', 'DISMISSAL', 'CONTRACT_END', 'RETIREMENT', 'DEATH'];

const FIELDS = {
  PROFILE: { required: ['first_name', 'last_name', 'status', 'start_date'], optional: ['preferred_name', 'work_email', 'phone', 'personal_email', 'address', 'emergency_contact', 'date_of_birth', 'staff_number', ...JOB_COPY_FIELDS, 'employee_id', 'user_sub', 'upload_id', 'retain_until'] },
  SECURE: { required: [], optional: [...SECURE_FIELDS, 'bank_hash', 'proof_document_id', 'effective_from'] },
  EMP: { required: ['start_date', 'source'], optional: ['end_date', 'leave_reason'] },
  JOB: { required: ['effective_from', 'seq'], optional: ['effective_to', ...JOB_COPY_FIELDS, 'reason'] },
  PAY: { required: ['effective_from', 'salary', 'currency', 'period'], optional: ['reason', 'approved_by', 'salary_alt', 'period_alt'] },
  REQ: { required: ['request_id', 'request_type', 'created_at', 'request_status'], optional: ['new_value', 'display_name', 'proof_document_id', 'guard_results', 'new_bank_hash', 'batsi_line', 'decided_by', 'reason', 'proof_file_name', 'decided_by_name', 'decided_at', 'effective_from', 'previous_value', 'msg_created', 'msg_created_at', 'msg_created_id', 'msg_decided', 'msg_decided_at', 'msg_decided_id'] },
  HIST: { required: ['hist_id', 'field'], optional: ['old', 'new', 'changed_by_name'] },
  OFFER_LINK: { required: ['offer_id'], optional: [] },
  SHOW: { required: ['show_id', 'field', 'shown_by_name'], optional: ['request_id'] },
};
export const SHOW_FIELDS = ['id_number', 'tax_number', 'bank_account', 'salary'];
const COMMON = ['tenant_id', 'person_id', 'origin', 'changed_by', 'changed_at'];

const fail = (msg) => { throw new Error(`people-items: ${msg}`); };
const isDate = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const isSecure = (v) => v !== null && typeof v === 'object' && !Array.isArray(v) && 'ct' in v;

function secure(v, name, allowLast4) {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) fail(`${name} must be an encrypted value`);
  const keys = Object.keys(v);
  if (!keys.every((k) => k === 'ct' || (allowLast4 && k === 'last4'))) fail(`${name} has a key it may not have`);
  if (typeof v.ct !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(v.ct)) fail(`${name}.ct must be base64 ciphertext`);
  if ('last4' in v && !(typeof v.last4 === 'string' && /^\d{4}$/.test(v.last4))) fail(`${name}.last4 must be four digits`);
  return allowLast4 && 'last4' in v ? { ct: v.ct, last4: v.last4 } : { ct: v.ct };
}

function checkCommon(input) {
  if (!input || typeof input !== 'object') fail('no input');
  if (!TENANT_ID_PATTERN.test(input.tenant_id ?? '')) fail('not a company id');
  if (typeof input.person_id !== 'string' || input.person_id.trim() === '' || input.person_id.includes('#')) fail('no person id');
  if (!ORIGINS.includes(input.origin)) fail('unknown origin');
  if (typeof input.changed_by !== 'string' || input.changed_by === '') fail('no changed_by');
  if (typeof input.changed_at !== 'string' || Number.isNaN(Date.parse(input.changed_at))) fail('changed_at must be a UTC time');
}

/** A new person id: UUID version 7 (48-bit milliseconds, then random). `now` in ms and 10 random bytes may be given. */
export function newPersonId({ now = Date.now(), random = randomBytes(10) } = {}) {
  if (!Number.isInteger(now) || now < 0) fail('now must be milliseconds');
  if (!(random instanceof Uint8Array) || random.length < 10) fail('random must be 10 bytes');
  const b = new Uint8Array(16);
  let t = BigInt(now);
  for (let i = 5; i >= 0; i--) { b[i] = Number(t & 0xffn); t >>= 8n; }
  b.set(random.subarray(0, 10), 6);
  b[6] = 0x70 | (b[6] & 0x0f);
  b[8] = 0x80 | (b[8] & 0x3f);
  const h = Buffer.from(b).toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export const personKey = (tenantId, personId) => tenantKey(tenantId, 'PERSON', personId);
export const offerKey = (tenantId, offerId) => tenantKey(tenantId, 'OFFER', offerId);
export const managerKey = (tenantId, managerId) => tenantKey(tenantId, 'MGR', managerId);
/** NH-449: the by_work_email key of a work email (trimmed, lower case), or null when there is none. Only a PROFILE carries it. */
export const emailKey = (tenantId, email) => {
  const address = typeof email === 'string' ? email.trim().toLowerCase() : '';
  return address === '' ? null : tenantKey(tenantId, 'EMAIL', address);
};
export const listKey = (status, last, first) => `${status}#${String(last).toLowerCase()}#${String(first).toLowerCase()}`;
const pad = (s) => String(s);

/** Builds one item of `kind` from `input` (the common fields plus the kind's own). Throws on anything not allowed. */
export function buildItem(kind, input) {
  const spec = FIELDS[kind] ?? fail(`unknown kind ${kind}`);
  checkCommon(input);
  for (const k of Object.keys(input)) {
    if (input[k] === undefined) continue;
    if (!COMMON.includes(k) && !spec.required.includes(k) && !spec.optional.includes(k)) fail(`${kind} may not hold ${k}`);
  }
  for (const k of spec.required) if (input[k] === undefined || input[k] === null || input[k] === '') fail(`${kind} needs ${k}`);
  const t = input.tenant_id;
  const today = input.changed_at.slice(0, 10);
  const item = { pk: personKey(t, input.person_id), sk: '', tenant_id: t, kind, person_id: input.person_id, origin: input.origin, changed_by: input.changed_by, changed_at: input.changed_at };
  const copy = (names) => { for (const n of names) if (input[n] !== undefined && input[n] !== null) {
    if (isSecure(input[n])) fail(`${kind}.${n} may not be an encrypted value`);
    item[n] = input[n];
  } };
  if (kind === 'PROFILE') {
    if (!STATUSES.includes(input.status)) fail('unknown status');
    if (!isDate(input.start_date)) fail('start_date must be a date');
    if (input.upload_id !== undefined && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(String(input.upload_id))) fail('upload_id must be a UUID');
    item.sk = 'PROFILE';
    copy([...spec.required, ...spec.optional]);
    item.version = 1;
    item.list_key = listKey(input.status, input.last_name, input.first_name);
    if (input.manager_id) item.mgr_key = managerKey(t, input.manager_id);
    const byEmail = emailKey(t, input.work_email);
    if (byEmail) item.email_key = byEmail;
    if (input.status === 'NEW') { item.due = 'DUE'; item.due_at = `${input.start_date > today ? input.start_date : today}#${item.pk}#PROFILE`; }
  } else if (kind === 'SECURE') {
    item.sk = 'SECURE';
    const any = SECURE_FIELDS.filter((f) => input[f] !== undefined);
    if (!any.length) fail('SECURE needs a secure field');
    for (const f of any) item[f] = secure(input[f], f, true);
    if (input.bank_hash !== undefined) {
      if (!item.bank_account) fail('bank_hash needs bank_account');
      if (typeof input.bank_hash !== 'string' || input.bank_hash === '') fail('bank_hash must be a string');
      item.bank_hash = input.bank_hash;
    }
    copy(['proof_document_id', 'effective_from']);
  } else if (kind === 'EMP') {
    if (!isDate(input.start_date)) fail('start_date must be a date');
    item.sk = `EMP#${input.start_date}`;
    if (input.leave_reason !== undefined && input.leave_reason !== null && !LEAVE_REASONS.includes(input.leave_reason)) fail('unknown leave reason');
    copy([...spec.required, ...spec.optional]);
    if (isDate(input.end_date) && input.end_date > today) { item.due = 'DUE'; item.due_at = `${input.end_date}#${item.pk}#${item.sk}`; }
  } else if (kind === 'JOB') {
    if (!isDate(input.effective_from)) fail('effective_from must be a date');
    item.sk = `JOB#${input.effective_from}#${pad(input.seq)}`;
    copy(spec.optional);
    item.effective_from = input.effective_from;
    if (input.effective_from > today) { item.due = 'DUE'; item.due_at = `${input.effective_from}#${item.pk}#${item.sk}`; }
  } else if (kind === 'PAY') {
    if (!isDate(input.effective_from)) fail('effective_from must be a date');
    if (!/^[A-Z]{3}$/.test(input.currency)) fail('currency must be ISO 4217');
    if (typeof input.period !== 'string') fail('period must be a word');
    item.sk = `PAY#${input.effective_from}`;
    item.effective_from = input.effective_from;
    item.salary = secure(input.salary, 'salary', false);
    if (input.salary_alt !== undefined || input.period_alt !== undefined) {
      if (input.salary_alt === undefined || input.period_alt !== 'annum') fail('salary_alt needs period_alt annum');
      item.salary_alt = secure(input.salary_alt, 'salary_alt', false);
    }
    copy(['currency', 'period', 'reason', 'approved_by', 'period_alt']);
  } else if (kind === 'REQ') {
    if (!REQUEST_STATUSES.includes(input.request_status)) fail('unknown request status');
    if (!REQUEST_TYPES.includes(input.request_type) && input.request_type !== 'salary') fail('unknown request type');
    if (input.request_type === 'salary' && input.request_status === 'OPEN') fail('salary is not an open request');
    item.sk = `REQ#${input.created_at}#${input.request_id}`;
    const restricted = RESTRICTED_REQUEST_TYPES.includes(input.request_type);
    if (input.new_value !== undefined) item.new_value = restricted ? secure(input.new_value, 'new_value', ['bank_account', 'id_number', 'tax_number'].includes(input.request_type)) : (isSecure(input.new_value) ? input.new_value : input.new_value);
    if (input.previous_value !== undefined) {
      if (!SECURE_REQUEST_TYPES.includes(input.request_type)) fail('previous_value is only for a secure request');
      item.previous_value = secure(input.previous_value, 'previous_value', true);
    }
    copy(['request_id', 'request_type', 'created_at', 'request_status', 'display_name', 'proof_document_id', 'guard_results', 'new_bank_hash', 'batsi_line', 'decided_by', 'reason', 'proof_file_name', 'decided_by_name', 'decided_at', 'effective_from']);
    if (input.request_status === 'OPEN') item.req_open = input.created_at;
  } else if (kind === 'HIST') {
    item.sk = `HIST#${input.changed_at}#${input.hist_id}`;
    item.hist_id = input.hist_id;
    item.field = input.field;
    if (input.changed_by_name !== undefined && (typeof input.changed_by_name !== 'string' || input.changed_by_name.length > 200)) fail('HIST changed_by_name must be a short text');
    if (typeof input.changed_by_name === 'string' && input.changed_by_name !== '') item.changed_by_name = input.changed_by_name;
    if (HIDDEN_FIELDS.includes(input.field)) item.changed = true;
    else {
      for (const n of ['old', 'new']) if (input[n] !== undefined) {
        if (isSecure(input[n]) || JSON.stringify(input[n]).includes('"last4"')) fail(`HIST.${n} may not hold an encrypted value`);
        item[n] = input[n];
      }
    }
  } else if (kind === 'SHOW') {
    if (!SHOW_FIELDS.includes(input.field)) fail('SHOW field must be one of the four');
    if (typeof input.show_id !== 'string' || input.show_id === '' || input.show_id.includes('#')) fail('SHOW needs a show_id');
    if (typeof input.shown_by_name !== 'string' || input.shown_by_name.trim() === '') fail('SHOW needs shown_by_name');
    item.sk = `SHOW#${input.changed_at}#${input.show_id}`;
    item.show_id = input.show_id;
    item.field = input.field;
    item.shown_by_name = input.shown_by_name;
    if (input.request_id !== undefined) {
      if (typeof input.request_id !== 'string' || input.request_id === '' || input.request_id.includes('#')) fail('SHOW request_id must be an id');
      item.request_id = input.request_id;
    }
  } else if (kind === 'OFFER_LINK') {
    item.pk = offerKey(t, input.offer_id);
    item.sk = 'PERSON';
  }
  return item;
}

// ---------------------------------------------------------------- marshalling (no SDK)

export function toAttr(v) {
  if (v === null) return { NULL: true };
  if (typeof v === 'string') return { S: v };
  if (typeof v === 'number') return { N: String(v) };
  if (typeof v === 'boolean') return { BOOL: v };
  if (Array.isArray(v)) return { L: v.map(toAttr) };
  if (typeof v === 'object') return { M: marshall(v) };
  fail(`cannot store ${typeof v}`);
}
export const marshall = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined).map(([k, v]) => [k, toAttr(v)]));
const keyOf = (item) => ({ pk: { S: item.pk }, sk: { S: item.sk } });
const put = (table, item, condition) => ({ Put: { TableName: table, Item: marshall(item), ...(condition ? { ConditionExpression: condition } : {}) } });

function who(input) {
  checkCommon(input);
  return { tenant_id: input.tenant_id, person_id: input.person_id, origin: input.origin, changed_by: input.changed_by, changed_at: input.changed_at };
}
function stamp(w) { return { ':t': { S: w.tenant_id }, ':o': { S: w.origin }, ':cb': { S: w.changed_by }, ':ca': { S: w.changed_at } }; }
const STAMP_SET = 'origin = :o, changed_by = :cb, changed_at = :ca';
const histPuts = (table, w, list = []) => list.map((h) => put(table, buildItem('HIST', { ...w, ...h }), 'attribute_not_exists(pk)'));
const tx = (items) => {
  if (items.length > 25) fail('a transaction holds at most 25 items');
  return { TransactItems: items };
};

/** 1. A new person: PROFILE (with the job copy and the open employment), EMP, the first JOB, HIST; plus the offer link. */
export function newPersonCommand(table, input, { profile, employment, job, history = [], offer_id } = {}) {
  const w = who(input);
  const jobItem = buildItem('JOB', { ...w, ...job });
  const empItem = buildItem('EMP', { ...w, ...employment });
  const copy = Object.fromEntries(JOB_COPY_FIELDS.filter((f) => jobItem[f] !== undefined).map((f) => [f, jobItem[f]]));
  const prof = buildItem('PROFILE', { ...w, ...profile, ...copy });
  prof.open_employment = empItem.sk;
  const items = [put(table, prof, 'attribute_not_exists(pk)'), put(table, empItem), put(table, jobItem), ...histPuts(table, w, history)];
  if (offer_id !== undefined) items.push(put(table, buildItem('OFFER_LINK', { ...w, offer_id }), 'attribute_not_exists(pk)'));
  return tx(items);
}

const PROFILE_EDITABLE = FIELDS.PROFILE.optional.filter((f) => !JOB_COPY_FIELDS.includes(f) && f !== 'user_sub' && f !== 'employee_id' && f !== 'upload_id').concat(['first_name', 'last_name']);

/** 2. A profile change, guarded by version; history lines in the same transaction. */
export function profileUpdateCommand(table, input, { expected_version, set = {}, history = [], list } = {}) {
  const w = who(input);
  if (!Number.isInteger(expected_version)) fail('expected_version is needed');
  const names = { '#v': 'version' };
  const values = { ...stamp(w), ':expected': { N: String(expected_version) }, ':next': { N: String(expected_version + 1) } };
  const parts = ['#v = :next', STAMP_SET];
  Object.entries(set).forEach(([k, v], i) => {
    if (!PROFILE_EDITABLE.includes(k)) fail(`a profile update may not set ${k}`);
    if (isSecure(v)) fail(`${k} may not be an encrypted value`);
    names[`#f${i}`] = k; values[`:f${i}`] = toAttr(v); parts.push(`#f${i} = :f${i}`);
  });
  if (('first_name' in set || 'last_name' in set) && !list) fail('a name change needs the list key');
  if (list) {
    if (!STATUSES.includes(list.status) || !list.first_name || !list.last_name) fail('list needs status and names');
    values[':lk'] = { S: listKey(list.status, list.last_name, list.first_name) };
    parts.push('list_key = :lk');
  }
  // NH-449: email_key moves, or goes, in the same write as work_email.
  let remove = '';
  if ('work_email' in set) {
    const byEmail = emailKey(w.tenant_id, set.work_email);
    if (byEmail) { values[':ek'] = { S: byEmail }; parts.push('email_key = :ek'); } else remove = ' REMOVE email_key';
  }
  return tx([
    { Update: { TableName: table, Key: keyOf({ pk: personKey(w.tenant_id, w.person_id), sk: 'PROFILE' }), ConditionExpression: 'tenant_id = :t AND #v = :expected', UpdateExpression: `SET ${parts.join(', ')}${remove}`, ExpressionAttributeNames: names, ExpressionAttributeValues: values } },
    ...histPuts(table, w, history),
  ]);
}

/** 3. Open an employment (at most one open), and close it. */
export function openEmploymentCommand(table, input, { employment, history = [] } = {}) {
  const w = who(input);
  const emp = buildItem('EMP', { ...w, ...employment });
  return tx([
    put(table, emp, 'attribute_not_exists(pk)'),
    { Update: { TableName: table, Key: keyOf({ pk: emp.pk, sk: 'PROFILE' }), ConditionExpression: 'tenant_id = :t AND attribute_not_exists(open_employment)', UpdateExpression: `SET open_employment = :e, ${STAMP_SET}`, ExpressionAttributeValues: { ...stamp(w), ':e': { S: emp.sk } } } },
    ...histPuts(table, w, history),
  ]);
}
export function closeEmploymentCommand(table, input, { start_date, end_date, leave_reason, history = [] } = {}) {
  const w = who(input);
  if (!isDate(start_date) || !isDate(end_date)) fail('dates needed');
  const pk = personKey(w.tenant_id, w.person_id);
  const sk = `EMP#${start_date}`;
  const values = { ...stamp(w), ':e': { S: sk }, ':end': { S: end_date } };
  let set = `SET end_date = :end, ${STAMP_SET}`;
  if (leave_reason !== undefined) { if (!LEAVE_REASONS.includes(leave_reason)) fail('unknown leave reason'); values[':lr'] = toAttr(leave_reason); set += ', leave_reason = :lr'; }
  return tx([
    { Update: { TableName: table, Key: keyOf({ pk, sk }), ConditionExpression: 'tenant_id = :t AND attribute_exists(pk)', UpdateExpression: set, ExpressionAttributeValues: { ...values, ':e': undefined } } },
    { Update: { TableName: table, Key: keyOf({ pk, sk: 'PROFILE' }), ConditionExpression: 'tenant_id = :t AND open_employment = :e', UpdateExpression: `SET ${STAMP_SET} REMOVE open_employment`, ExpressionAttributeValues: { ...stamp(w), ':e': { S: sk } } } },
    ...histPuts(table, w, history),
  ].map((x) => { if (x.Update) x.Update.ExpressionAttributeValues = Object.fromEntries(Object.entries(x.Update.ExpressionAttributeValues).filter(([, v]) => v !== undefined)); return x; }));
}

/** 4. A job line: Put JOB, update the PROFILE's job copy (version guarded), and shorten the line before. */
export function jobLineCommand(table, input, { expected_version, job, shorten, history = [] } = {}) {
  const w = who(input);
  if (!Number.isInteger(expected_version)) fail('expected_version is needed');
  const line = buildItem('JOB', { ...w, ...job });
  const names = { '#v': 'version' };
  const values = { ...stamp(w), ':expected': { N: String(expected_version) }, ':next': { N: String(expected_version + 1) } };
  const set = ['#v = :next', STAMP_SET];
  const remove = [];
  JOB_COPY_FIELDS.forEach((f, i) => {
    if (line[f] !== undefined) { names[`#j${i}`] = f; values[`:j${i}`] = toAttr(line[f]); set.push(`#j${i} = :j${i}`); }
    else { names[`#j${i}`] = f; remove.push(`#j${i}`); }
  });
  if (line.manager_id) { values[':mk'] = { S: managerKey(w.tenant_id, line.manager_id) }; set.push('mgr_key = :mk'); } else remove.push('mgr_key');
  const items = [
    put(table, line),
    { Update: { TableName: table, Key: keyOf({ pk: line.pk, sk: 'PROFILE' }), ConditionExpression: 'tenant_id = :t AND #v = :expected', UpdateExpression: `SET ${set.join(', ')}${remove.length ? ` REMOVE ${remove.join(', ')}` : ''}`, ExpressionAttributeNames: names, ExpressionAttributeValues: values } },
  ];
  if (shorten) {
    if (!isDate(shorten.effective_from) || !isDate(shorten.effective_to)) fail('shorten needs dates');
    items.push({ Update: { TableName: table, Key: keyOf({ pk: line.pk, sk: `JOB#${shorten.effective_from}#${pad(shorten.seq)}` }), ConditionExpression: 'tenant_id = :t AND attribute_exists(pk)', UpdateExpression: `SET effective_to = :to, ${STAMP_SET}`, ExpressionAttributeValues: { ...stamp(w), ':to': { S: shorten.effective_to } } } });
  }
  items.push(...histPuts(table, w, history));
  return tx(items);
}

/**
 * NH-371 (ER-07): a job change with its date. Writes the JOB line (and a PAY line when `pay` is given), shortens the line before when `shorten`
 * is given, and always moves the PROFILE's version; the job copy and mgr_key move only when `makeCurrent`. `replaces` ({ job, pay }) lets the
 * new line be put over the line of the same key (a same-date replace); otherwise each Put refuses an existing item. Never a Delete.
 */
export function changeJobCommand(table, input, { expected_version, job, pay, shorten, replaces = {}, makeCurrent = false, history = [] } = {}) {
  const w = who(input);
  if (!Number.isInteger(expected_version)) fail('expected_version is needed');
  const line = buildItem('JOB', { ...w, ...job });
  const items = [put(table, line, replaces.job ? undefined : 'attribute_not_exists(pk)')];
  if (pay) items.push(put(table, buildItem('PAY', { ...w, ...pay }), replaces.pay ? undefined : 'attribute_not_exists(pk)'));
  const names = { '#v': 'version' };
  const values = { ...stamp(w), ':expected': { N: String(expected_version) }, ':next': { N: String(expected_version + 1) } };
  const set = ['#v = :next', STAMP_SET];
  const remove = [];
  if (makeCurrent) {
    JOB_COPY_FIELDS.forEach((f, i) => {
      names[`#j${i}`] = f;
      if (line[f] !== undefined) { values[`:j${i}`] = toAttr(line[f]); set.push(`#j${i} = :j${i}`); } else remove.push(`#j${i}`);
    });
    if (line.manager_id) { values[':mk'] = { S: managerKey(w.tenant_id, line.manager_id) }; set.push('mgr_key = :mk'); } else remove.push('mgr_key');
  }
  items.push({ Update: { TableName: table, Key: keyOf({ pk: line.pk, sk: 'PROFILE' }), ConditionExpression: 'tenant_id = :t AND #v = :expected', UpdateExpression: `SET ${set.join(', ')}${remove.length ? ` REMOVE ${remove.join(', ')}` : ''}`, ExpressionAttributeNames: names, ExpressionAttributeValues: values } });
  if (shorten) {
    if (!isDate(shorten.effective_from) || !isDate(shorten.effective_to)) fail('shorten needs dates');
    items.push({ Update: { TableName: table, Key: keyOf({ pk: line.pk, sk: `JOB#${shorten.effective_from}#${pad(shorten.seq)}` }), ConditionExpression: 'tenant_id = :t AND attribute_exists(pk)', UpdateExpression: `SET effective_to = :to, ${STAMP_SET}`, ExpressionAttributeValues: { ...stamp(w), ':to': { S: shorten.effective_to } } } });
  }
  items.push(...histPuts(table, w, history));
  return tx(items);
}

/** 5. A bank request: at most one open per person. */
export function openBankRequestCommand(table, input, { request } = {}) {
  const w = who(input);
  const req = buildItem('REQ', { ...w, ...request });
  if (req.request_type !== 'bank_account' || req.request_status !== 'OPEN') fail('an open bank_account request is needed');
  return tx([
    put(table, req, 'attribute_not_exists(pk)'),
    { Update: { TableName: table, Key: keyOf({ pk: req.pk, sk: 'PROFILE' }), ConditionExpression: 'tenant_id = :t AND attribute_not_exists(open_bank_request)', UpdateExpression: `SET open_bank_request = :r, ${STAMP_SET}`, ExpressionAttributeValues: { ...stamp(w), ':r': { S: req.request_id } } } },
  ]);
}
export function decideBankRequestCommand(table, input, { request_id, created_at, decision, decided_by, reason } = {}) {
  const w = who(input);
  if (!['APPROVED', 'DECLINED', 'CANCELLED'].includes(decision)) fail('unknown decision');
  if (typeof decided_by !== 'string' || decided_by === '') fail('decided_by is needed');
  const pk = personKey(w.tenant_id, w.person_id);
  const values = { ...stamp(w), ':open': { S: 'OPEN' }, ':d': { S: decision }, ':by': { S: decided_by } };
  let set = `SET request_status = :d, decided_by = :by, ${STAMP_SET}`;
  if (reason !== undefined) { values[':why'] = toAttr(reason); set += ', reason = :why'; }
  return tx([
    { Update: { TableName: table, Key: keyOf({ pk, sk: `REQ#${created_at}#${request_id}` }), ConditionExpression: 'tenant_id = :t AND request_status = :open', UpdateExpression: `${set} REMOVE req_open`, ExpressionAttributeValues: values } },
    { Update: { TableName: table, Key: keyOf({ pk, sk: 'PROFILE' }), ConditionExpression: 'tenant_id = :t AND open_bank_request = :r', UpdateExpression: `SET ${STAMP_SET} REMOVE open_bank_request`, ExpressionAttributeValues: { ...stamp(w), ':r': { S: request_id } } } },
  ]);
}

/** 6. A status move, only along STATUS_MOVES. Needs the names (the list key holds the status) and the version. */
export function statusMoveCommand(table, input, { to, from, expected_version, first_name, last_name, history = [] } = {}) {
  const w = who(input);
  if (!STATUSES.includes(to)) fail('unknown status');
  const froms = Object.keys(STATUS_MOVES).filter((f) => STATUS_MOVES[f].includes(to));
  if (from !== undefined && !froms.includes(from)) fail(`${from} to ${to} is not allowed`);
  if (!Number.isInteger(expected_version)) fail('expected_version is needed');
  if (!first_name || !last_name) fail('names are needed for the list key');
  const allowed = from !== undefined ? [from] : froms;
  const values = { ...stamp(w), ':to': { S: to }, ':lk': { S: listKey(to, last_name, first_name) }, ':expected': { N: String(expected_version) }, ':next': { N: String(expected_version + 1) } };
  allowed.forEach((f, i) => { values[`:f${i}`] = { S: f }; });
  const removeDue = allowed.includes('NEW') ? ' REMOVE due, due_at' : '';
  return tx([
    { Update: { TableName: table, Key: keyOf({ pk: personKey(w.tenant_id, w.person_id), sk: 'PROFILE' }), ConditionExpression: `tenant_id = :t AND #v = :expected AND #s IN (${allowed.map((_f, i) => `:f${i}`).join(', ')})`, UpdateExpression: `SET #s = :to, list_key = :lk, #v = :next, ${STAMP_SET}${removeDue}`, ExpressionAttributeNames: { '#s': 'status', '#v': 'version' }, ExpressionAttributeValues: values } },
    ...histPuts(table, w, history),
  ]);
}

/** NH-370: one Show recorded: a check that the person is the company's, and the new SHOW item. Never a value. */
export function showCommand(table, input, { show_id, field, shown_by_name, request_id } = {}) {
  const w = who(input);
  const item = buildItem('SHOW', { ...w, show_id, field, shown_by_name, ...(request_id !== undefined ? { request_id } : {}) });
  return tx([
    { ConditionCheck: { TableName: table, Key: keyOf({ pk: item.pk, sk: 'PROFILE' }), ConditionExpression: 'tenant_id = :t', ExpressionAttributeValues: { ':t': { S: w.tenant_id } } } },
    put(table, item, 'attribute_not_exists(pk)'),
  ]);
}

/**
 * NH-373 (ER-09): an open change request of any of the five types: the REQ item and the PROFILE marker for its type (at most one open per
 * type per person). No version change: a request is not a profile edit.
 */
export function openRequestCommand(table, input, { request } = {}) {
  const w = who(input);
  const req = buildItem('REQ', { ...w, ...request });
  if (!REQUEST_TYPES.includes(req.request_type) || req.request_status !== 'OPEN') fail('an open request of one of the five types is needed');
  const marker = requestMarker(req.request_type);
  return tx([
    put(table, req, 'attribute_not_exists(pk)'),
    { Update: { TableName: table, Key: keyOf({ pk: req.pk, sk: 'PROFILE' }), ConditionExpression: `tenant_id = :t AND attribute_not_exists(${marker})`, UpdateExpression: `SET ${marker} = :r, ${STAMP_SET}`, ExpressionAttributeValues: { ...stamp(w), ':r': { S: req.request_id } } } },
  ]);
}

/** NH-374: what a REQ's guard_results may hold: the checks' own keys, short names, never a key that holds a hash. */
const GUARD_KEYS = ['v', 'checked_at', 'same_account', 'status', 'recent', 'year'];
function checkGuard(g) {
  if (g === null || typeof g !== 'object' || Array.isArray(g)) fail('guard_results must be an object');
  if (!Object.keys(g).every((k) => GUARD_KEYS.includes(k))) fail('guard_results has a key it may not have');
  const walk = (x) => {
    if (typeof x === 'string' && x.length > 200) fail('guard_results holds a text over 200 characters');
    if (x && typeof x === 'object') for (const [k, v] of Object.entries(x)) { if (/hash/i.test(k)) fail('guard_results may not hold a hash'); walk(v); }
  };
  walk(g);
}

/**
 * NH-373 (ER-09): a decision on an open request: APPROVED, DECLINED or CANCELLED. The REQ leaves OPEN and its marker goes, in one transaction.
 * An approval also moves the PROFILE's version (guarded), sets the plain fields (`profile_set`, with `list` for a name), copies the asked value
 * onto SECURE as it is stored (`secure`: { field, value }, never decrypted) and writes the history lines. Never a Delete.
 */
export function decideRequestCommand(table, input, { request_id, created_at, request_type, decision, decided_by, decided_by_name, reason, effective_from, previous_value, expected_version, profile_set = {}, list, secure: secureSet, history = [], guard_results } = {}) {
  const w = who(input);
  if (!['APPROVED', 'DECLINED', 'CANCELLED'].includes(decision)) fail('unknown decision');
  if (!REQUEST_TYPES.includes(request_type)) fail('unknown request type');
  if (typeof decided_by !== 'string' || decided_by === '') fail('decided_by is needed');
  if (typeof request_id !== 'string' || request_id === '' || typeof created_at !== 'string') fail('the request is needed');
  const approve = decision === 'APPROVED';
  const pk = personKey(w.tenant_id, w.person_id);
  const marker = requestMarker(request_type);
  const values = { ...stamp(w), ':open': { S: 'OPEN' }, ':d': { S: decision }, ':by': { S: decided_by }, ':at': { S: w.changed_at } };
  const set = ['request_status = :d', 'decided_by = :by', 'decided_at = :at', STAMP_SET];
  if (decided_by_name !== undefined) { values[':byn'] = toAttr(String(decided_by_name).slice(0, 200)); set.push('decided_by_name = :byn'); }
  if (reason !== undefined) { values[':why'] = toAttr(reason); set.push('reason = :why'); }
  if (approve) {
    if (!isDate(effective_from)) fail('an approval needs effective_from');
    values[':ef'] = { S: effective_from }; set.push('effective_from = :ef');
    if (previous_value !== undefined && previous_value !== null) {
      if (!SECURE_REQUEST_TYPES.includes(request_type)) fail('previous_value is only for a secure request');
      values[':pv'] = toAttr(secure(previous_value, 'previous_value', true)); set.push('previous_value = :pv');
    }
  }
  if (guard_results !== undefined) {
    if (request_type !== 'bank_account' || decision === 'CANCELLED') fail('guard_results is only for a decided bank request');
    checkGuard(guard_results);
    values[':gr'] = toAttr(guard_results); set.push('guard_results = :gr');
  }
  const items = [
    { Update: { TableName: table, Key: keyOf({ pk, sk: `REQ#${created_at}#${request_id}` }), ConditionExpression: 'tenant_id = :t AND request_status = :open', UpdateExpression: `SET ${set.join(', ')} REMOVE req_open`, ExpressionAttributeValues: values } },
  ];
  const pv = { ...stamp(w), ':r': { S: request_id } };
  const pset = [STAMP_SET];
  const names = {};
  let cond = `tenant_id = :t AND ${marker} = :r`;
  if (approve) {
    if (!Number.isInteger(expected_version)) fail('expected_version is needed');
    names['#v'] = 'version';
    pv[':expected'] = { N: String(expected_version) }; pv[':next'] = { N: String(expected_version + 1) };
    pset.unshift('#v = :next');
    cond += ' AND #v = :expected';
    Object.entries(profile_set).forEach(([k, v], i) => {
      if (!['first_name', 'last_name', 'date_of_birth'].includes(k)) fail(`a request may not set ${k}`);
      names[`#f${i}`] = k; pv[`:f${i}`] = toAttr(v); pset.push(`#f${i} = :f${i}`);
    });
    if (('first_name' in profile_set || 'last_name' in profile_set) && !list) fail('a name change needs the list key');
    if (list) { pv[':lk'] = { S: listKey(list.status, list.last_name, list.first_name) }; pset.push('list_key = :lk'); }
  }
  items.push({ Update: { TableName: table, Key: keyOf({ pk, sk: 'PROFILE' }), ConditionExpression: cond, UpdateExpression: `SET ${pset.join(', ')} REMOVE ${marker}`, ...(Object.keys(names).length ? { ExpressionAttributeNames: names } : {}), ExpressionAttributeValues: pv } });
  if (approve && secureSet) {
    if (!SECURE_FIELDS.includes(secureSet.field)) fail('secure needs a secure field');
    const value = secure(secureSet.value, secureSet.field, true);
    const bank = secureSet.field === 'bank_account';
    if (bank && secureSet.bank_hash === undefined) fail('a bank change must say its bank_hash (a text, or null to remove the old one)');
    if (!bank && secureSet.bank_hash !== undefined) fail('bank_hash is only for a bank change');
    if (bank && secureSet.bank_hash !== null && (typeof secureSet.bank_hash !== 'string' || !/^v1:[0-9a-f]{64}$/.test(secureSet.bank_hash))) fail('bank_hash is v1: and 64 hex');
    const sv = { ...stamp(w), ':sv': toAttr(value), ':kind': { S: 'SECURE' }, ':pid': { S: w.person_id } };
    if (bank && secureSet.bank_hash !== null) sv[':bh'] = { S: secureSet.bank_hash };
    items.push({ Update: { TableName: table, Key: keyOf({ pk, sk: 'SECURE' }), ConditionExpression: 'attribute_not_exists(pk) OR tenant_id = :t', UpdateExpression: `SET #sf = :sv, #k = :kind, person_id = :pid, tenant_id = :t, ${STAMP_SET}${bank && secureSet.bank_hash !== null ? ', bank_hash = :bh' : ''}${bank && secureSet.bank_hash === null ? ' REMOVE bank_hash' : ''}`, ExpressionAttributeNames: { '#sf': secureSet.field, '#k': 'kind' }, ExpressionAttributeValues: sv } });
  }
  if (approve) items.push(...histPuts(table, w, history));
  if (items.length > 6) fail('a decision holds at most 6 items');
  return tx(items);
}

// ---------------------------------------------------------------- NH-376 (ER-12): notice, withdraw, rehire

const dayAfterOf = (day) => { const d = new Date(`${day}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); };
const empSkOk = (sk) => typeof sk === 'string' && /^EMP#\d{4}-\d{2}-\d{2}$/.test(sk);

/**
 * NH-376: record notice (ACTIVE -> ON_NOTICE) or change it (ON_NOTICE stays, `change` given). The open EMP gets end_date, leave_reason
 * and a due key for the day AFTER the last day (peopleDaily moves the person to Left then). One transaction, never a Delete.
 */
export function noticeCommand(table, input, { expected_version, emp_sk, start_date, last_day, reason, change, first_name, last_name, history = [] } = {}) {
  const w = who(input);
  if (!Number.isInteger(expected_version)) fail('expected_version is needed');
  if (!empSkOk(emp_sk)) fail('emp_sk is needed');
  if (!isDate(last_day)) fail('last_day must be a date');
  if (isDate(start_date) && last_day < start_date) fail('last_day is before the start');
  if (!LEAVE_REASONS.includes(reason)) fail('unknown leave reason');
  if (!first_name || !last_name) fail('names are needed for the list key');
  const pk = personKey(w.tenant_id, w.person_id);
  const dueAt = `${dayAfterOf(last_day)}#${pk}#${emp_sk}`;
  const empValues = { ...stamp(w), ':end': { S: last_day }, ':lr': { S: reason }, ':due': { S: 'DUE' }, ':da': { S: dueAt } };
  let empCond = 'tenant_id = :t AND attribute_not_exists(end_date)';
  if (change) {
    if (!isDate(change.old_last_day) || typeof change.old_due_at !== 'string') fail('change needs the old last day and due key');
    empValues[':oldEnd'] = { S: change.old_last_day }; empValues[':oldDue'] = { S: change.old_due_at };
    empCond = 'tenant_id = :t AND end_date = :oldEnd AND due_at = :oldDue';
  }
  const profValues = { ...stamp(w), ':expected': { N: String(expected_version) }, ':next': { N: String(expected_version + 1) }, ':emp': { S: emp_sk } };
  let profSet = `SET #v = :next, ${STAMP_SET}`;
  if (change) profValues[':from'] = { S: 'ON_NOTICE' };
  else { profValues[':from'] = { S: 'ACTIVE' }; profValues[':to'] = { S: 'ON_NOTICE' }; profValues[':lk'] = { S: listKey('ON_NOTICE', last_name, first_name) }; profSet = `SET #s = :to, list_key = :lk, #v = :next, ${STAMP_SET}`; }
  return tx([
    { Update: { TableName: table, Key: keyOf({ pk, sk: 'PROFILE' }), ConditionExpression: 'tenant_id = :t AND #v = :expected AND #s = :from AND open_employment = :emp', UpdateExpression: profSet, ExpressionAttributeNames: { '#s': 'status', '#v': 'version' }, ExpressionAttributeValues: profValues } },
    { Update: { TableName: table, Key: keyOf({ pk, sk: emp_sk }), ConditionExpression: empCond, UpdateExpression: `SET end_date = :end, leave_reason = :lr, #d = :due, #da = :da, ${STAMP_SET}`, ExpressionAttributeNames: { '#d': 'due', '#da': 'due_at' }, ExpressionAttributeValues: empValues } },
    ...histPuts(table, w, history),
  ]);
}

/** NH-376: withdraw notice (ON_NOTICE -> ACTIVE). The open EMP loses end_date, leave_reason and its due key in the same transaction. */
export function withdrawNoticeCommand(table, input, { expected_version, emp_sk, old_last_day, first_name, last_name, history = [] } = {}) {
  const w = who(input);
  if (!Number.isInteger(expected_version)) fail('expected_version is needed');
  if (!empSkOk(emp_sk)) fail('emp_sk is needed');
  if (!isDate(old_last_day)) fail('old_last_day must be a date');
  if (!first_name || !last_name) fail('names are needed for the list key');
  const pk = personKey(w.tenant_id, w.person_id);
  return tx([
    { Update: { TableName: table, Key: keyOf({ pk, sk: 'PROFILE' }), ConditionExpression: 'tenant_id = :t AND #v = :expected AND #s = :from AND open_employment = :emp', UpdateExpression: `SET #s = :to, list_key = :lk, #v = :next, ${STAMP_SET}`, ExpressionAttributeNames: { '#s': 'status', '#v': 'version' }, ExpressionAttributeValues: { ...stamp(w), ':expected': { N: String(expected_version) }, ':next': { N: String(expected_version + 1) }, ':from': { S: 'ON_NOTICE' }, ':to': { S: 'ACTIVE' }, ':lk': { S: listKey('ACTIVE', last_name, first_name) }, ':emp': { S: emp_sk } } } },
    { Update: { TableName: table, Key: keyOf({ pk, sk: emp_sk }), ConditionExpression: 'tenant_id = :t AND end_date = :old', UpdateExpression: `SET ${STAMP_SET} REMOVE end_date, leave_reason, #d, #da`, ExpressionAttributeNames: { '#d': 'due', '#da': 'due_at' }, ExpressionAttributeValues: { ...stamp(w), ':old': { S: old_last_day } } } },
    ...histPuts(table, w, history),
  ]);
}

/**
 * NH-376: rehire a Left person: a new EMP and its first JOB line, the PROFILE back to NEW (job copy, start date, open employment, due key),
 * and the old employment's last job line closed on its end date (`shorten`). One transaction, never a Delete.
 */
export function rehireCommand(table, input, { expected_version, old_emp_sk, start_date, job, shorten, first_name, last_name, history = [] } = {}) {
  const w = who(input);
  if (!Number.isInteger(expected_version)) fail('expected_version is needed');
  if (old_emp_sk !== undefined && old_emp_sk !== null && !empSkOk(old_emp_sk)) fail('old_emp_sk must be an employment key');
  if (!isDate(start_date)) fail('start_date must be a date');
  if (!first_name || !last_name) fail('names are needed for the list key');
  const empItem = buildItem('EMP', { ...w, start_date, source: 'hr' });
  const line = buildItem('JOB', { ...w, ...job, effective_from: start_date, seq: 1, reason: 'Rehire' });
  if (!line.job_title) fail('the first line needs a job title');
  const today = w.changed_at.slice(0, 10);
  const names = { '#s': 'status', '#v': 'version', '#d': 'due', '#da': 'due_at' };
  const values = {
    ...stamp(w), ':expected': { N: String(expected_version) }, ':next': { N: String(expected_version + 1) }, ':left': { S: 'LEFT' }, ':new': { S: 'NEW' },
    ':lk': { S: listKey('NEW', last_name, first_name) }, ':sd': { S: start_date }, ':emp': { S: empItem.sk }, ':due': { S: 'DUE' },
    ':da': { S: `${start_date > today ? start_date : today}#${empItem.pk}#PROFILE` },
  };
  const set = ['#s = :new', 'list_key = :lk', 'start_date = :sd', 'open_employment = :emp', '#d = :due', '#da = :da', '#v = :next', STAMP_SET];
  const remove = [];
  JOB_COPY_FIELDS.forEach((f, i) => { names[`#j${i}`] = f; if (line[f] !== undefined) { values[`:j${i}`] = toAttr(line[f]); set.push(`#j${i} = :j${i}`); } else remove.push(`#j${i}`); });
  if (line.manager_id) { values[':mk'] = { S: managerKey(w.tenant_id, line.manager_id) }; set.push('mgr_key = :mk'); } else remove.push('mgr_key');
  let cond = 'tenant_id = :t AND #v = :expected AND #s = :left AND attribute_not_exists(open_employment)';
  if (old_emp_sk) { values[':old'] = { S: old_emp_sk }; cond = 'tenant_id = :t AND #v = :expected AND #s = :left AND (open_employment = :old OR attribute_not_exists(open_employment))'; }
  const items = [
    { Update: { TableName: table, Key: keyOf({ pk: empItem.pk, sk: 'PROFILE' }), ConditionExpression: cond, UpdateExpression: `SET ${set.join(', ')}${remove.length ? ` REMOVE ${remove.join(', ')}` : ''}`, ExpressionAttributeNames: names, ExpressionAttributeValues: values } },
    put(table, empItem, 'attribute_not_exists(pk)'),
    put(table, line, 'attribute_not_exists(pk)'),
  ];
  if (shorten) {
    if (!isDate(shorten.effective_from) || !isDate(shorten.effective_to)) fail('shorten needs dates');
    items.push({ Update: { TableName: table, Key: keyOf({ pk: empItem.pk, sk: `JOB#${shorten.effective_from}#${pad(shorten.seq)}` }), ConditionExpression: 'tenant_id = :t AND attribute_exists(pk) AND attribute_not_exists(effective_to)', UpdateExpression: `SET effective_to = :to, ${STAMP_SET}`, ExpressionAttributeValues: { ...stamp(w), ':to': { S: shorten.effective_to } } } });
  }
  items.push(...histPuts(table, w, history));
  return tx(items);
}
