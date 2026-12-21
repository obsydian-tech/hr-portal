/**
 * NH-375 (ER-11): the rules for uploading current staff. Pure functions and item shapes, no AWS: a row's checks, the file's checks, the
 * ids a retry must work out the same way, and the two kinds of UPLOAD item. Used by peopleUpload (check, add) and peopleUploadSave.
 */
import { createHash } from 'node:crypto';
import { newPersonId } from './people-items.mjs';
import { tenantKey } from './tenant.mjs';
import { displayName, isRealDate, sastToday } from './people-values.mjs';

export const COLUMNS = ['first_name', 'last_name', 'preferred_name', 'email', 'job_title', 'department', 'manager_email', 'location', 'work_type', 'start_date', 'phone', 'personal_email', 'address', 'emergency_name', 'emergency_relationship', 'emergency_phone', 'staff_number'];
export const MAX_ROWS = 1000;
export const MAX_PEOPLE = 5000;
export const BATCH_SIZE = 25;
export const STUCK_MS = 30 * 60 * 1000;
const LIMITS = { first_name: 100, last_name: 100, preferred_name: 100, job_title: 120, department: 120, location: 120, work_type: 60, address: 200, emergency_name: 100, emergency_relationship: 50 };
const CONTROL = /[\u0000-\u001f\u007f]/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const clean = (v) => (typeof v === 'string' ? v.trim() : '');
export const lower = (v) => clean(v).toLocaleLowerCase('en');
const phoneOk = (v) => /^\+?[\d ]+$/.test(v) && v.replace(/\D/g, '').length >= 9 && v.replace(/\D/g, '').length <= 15;

/** The date forms HR may use; the answer is YYYY-MM-DD or null. */
export function readDate(v) {
  const s = clean(v);
  let m = /^(\d{4})[-/](\d{2})[-/](\d{2})$/.exec(s);
  if (m && !(m[0].includes('-') && m[0].includes('/'))) { const d = `${m[1]}-${m[2]}-${m[3]}`; return isRealDate(d) ? d : null; }
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
  if (m) { const d = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`; return isRealDate(d) ? d : null; }
  return null;
}

/** A row's own checks. Returns { problems: [{ column, code }], values } (values only meaningful when there are no problems). */
export function checkRow(raw, today) {
  const problems = [];
  const add = (column, code) => problems.push({ column, code });
  const v = {};
  for (const c of COLUMNS) v[c] = clean(raw?.[c]);
  for (const c of ['first_name', 'last_name', 'email', 'start_date']) if (v[c] === '') add(c, 'REQUIRED');
  for (const [c, max] of Object.entries(LIMITS)) if (v[c].length > max || CONTROL.test(v[c])) add(c, 'TOO_LONG');
  v.email = v.email.toLocaleLowerCase('en');
  for (const c of ['email', 'personal_email']) if (v[c] !== '' && (v[c].length > 254 || !EMAIL.test(v[c]))) add(c, 'EMAIL_FORMAT');
  for (const c of ['phone', 'emergency_phone']) if (v[c] !== '' && !phoneOk(v[c])) add(c, 'PHONE_FORMAT');
  if (v.staff_number !== '' && !/^[A-Za-z0-9 ./-]{1,30}$/.test(v.staff_number)) add('staff_number', 'STAFF_NUMBER_FORMAT');
  if (v.start_date !== '') {
    const d = readDate(v.start_date);
    if (d === null) add('start_date', 'DATE_FORMAT');
    else if (d > today) add('start_date', 'START_FUTURE');
    else if (d < '1950-01-01') add('start_date', 'START_TOO_OLD');
    else v.start_date = d;
  }
  if (v.emergency_name !== '' && v.emergency_phone === '') add('emergency_phone', 'EMERGENCY_INCOMPLETE');
  if (v.emergency_phone !== '' && v.emergency_name === '') add('emergency_name', 'EMERGENCY_INCOMPLETE');
  return { problems, values: v };
}

/** The saved shape of a row's values (the checked, normalised keys the queue carries). */
export function messageValues(values) {
  const out = {};
  for (const c of COLUMNS) if (c !== 'manager_email' && values[c] !== '') out[c] = values[c];
  return out;
}

/**
 * The whole file against the company. `people`: the company's PROFILE rows; `onboarding`: the emails of its onboarding cases.
 * Returns { problems, file_problems, rows: [{ row, values, manager }] } with problems as { row, column, code }.
 */
export function checkFile(rows, { people, onboarding, today }) {
  const problems = [];
  const fileProblems = [];
  if (rows.length === 0) fileProblems.push('NO_ROWS');
  const checked = rows.map((r) => ({ row: r.row, ...checkRow(r, today) }));
  for (const c of checked) for (const p of c.problems) problems.push({ row: c.row, ...p });
  const add = (row, column, code) => problems.push({ row, column, code });
  const byEmail = new Map(people.filter((p) => p.work_email).map((p) => [lower(p.work_email), p]));
  const emailCount = new Map();
  const staffCount = new Map();
  for (const c of checked) {
    const e = c.values.email; if (e !== '') emailCount.set(e, (emailCount.get(e) ?? 0) + 1);
    const s = c.values.staff_number.toLocaleLowerCase('en'); if (s !== '') staffCount.set(s, (staffCount.get(s) ?? 0) + 1);
  }
  const taken = new Set(people.map((p) => lower(p.staff_number)).filter(Boolean));
  for (const c of checked) {
    const e = c.values.email;
    if (e !== '') {
      const hit = byEmail.get(e);
      if (hit) add(c.row, 'email', hit.status === 'LEFT' ? 'EMAIL_LEFT' : 'EMAIL_IN_PEOPLE');
      if (onboarding.has(e)) add(c.row, 'email', 'EMAIL_IN_ONBOARDING');
      if (emailCount.get(e) > 1) add(c.row, 'email', 'EMAIL_TWICE');
    }
    const s = c.values.staff_number.toLocaleLowerCase('en');
    if (s !== '') {
      if (taken.has(s)) add(c.row, 'staff_number', 'STAFF_NUMBER_TAKEN');
      if (staffCount.get(s) > 1) add(c.row, 'staff_number', 'STAFF_NUMBER_TWICE');
    }
  }
  // Managers: another row of the file, or a person of the company who is New, Active or On notice.
  const fileByEmail = new Map(checked.filter((c) => c.values.email !== '').map((c) => [c.values.email, c]));
  const managerOf = new Map();
  for (const c of checked) {
    const m = lower(c.values.manager_email);
    if (m === '') continue;
    if (m === c.values.email) { add(c.row, 'manager_email', 'MANAGER_SELF'); continue; }
    const inFile = fileByEmail.get(m);
    if (inFile) { managerOf.set(c.row, { row: inFile.row, name: displayName({ first_name: inFile.values.first_name, last_name: inFile.values.last_name, preferred_name: inFile.values.preferred_name }) }); continue; }
    const person = byEmail.get(m);
    if (!person) { add(c.row, 'manager_email', 'MANAGER_UNKNOWN'); continue; }
    if (person.status === 'LEFT' || person.status === 'WITHDRAWN') { add(c.row, 'manager_email', 'MANAGER_LEFT'); continue; }
    managerOf.set(c.row, { person_id: person.person_id, name: displayName(person) });
  }
  for (const c of checked) {
    let at = managerOf.get(c.row); let steps = 0;
    while (at?.row !== undefined && steps++ < 50) {
      if (at.row === c.row) { add(c.row, 'manager_email', 'MANAGER_LOOP'); break; }
      at = managerOf.get(at.row);
    }
  }
  if (people.length + rows.length > MAX_PEOPLE) fileProblems.push('TOO_MANY_PEOPLE');
  const order = (p) => COLUMNS.indexOf(p.column);
  problems.sort((a, b) => a.row - b.row || order(a) - order(b));
  return { problems, file_problems: fileProblems, rows: checked.map((c) => ({ row: c.row, values: c.values, manager: managerOf.get(c.row) })) };
}

/** The person id of a row, worked out from the upload so a retried batch writes the same keys. */
export function personIdFor(uploadId, row, createdAt) {
  const random = createHash('sha256').update(`${uploadId}#${row}`).digest().subarray(0, 10);
  return newPersonId({ now: Date.parse(createdAt), random });
}

export const uploadKey = (tenantId, uploadId) => tenantKey(tenantId, 'UPLOAD', uploadId);
export const currentKey = (tenantId) => tenantKey(tenantId, 'UPLOAD', 'CURRENT');
export const todayOf = (createdAt) => sastToday(Date.parse(createdAt));
export { displayName };
