/**
 * NH-365 (ER-01): which event a core-people stream record makes (D-365.11), as a pure function.
 * Source naleko.people. The detail holds ids and field names only: never a value, name, last-4 or ciphertext.
 * A record whose image has origin = migration makes no event (D-365.12).
 */
export const SOURCE = 'naleko.people';
const QUIET_PROFILE_FIELDS = new Set(['version', 'changed_by', 'changed_at', 'origin', 'due', 'due_at', 'list_key', 'mgr_key', 'job_title', 'department', 'manager_id', 'manager_name', 'location', 'work_type', 'start_date',
  // NH-449: the lookup key follows work_email, which names the change itself.
  'email_key',
  // NH-373: the open-request markers; the REQ item's own event tells the story.
  'open_bank_request', 'open_legal_name_request', 'open_id_number_request', 'open_tax_number_request', 'open_date_of_birth_request']);
const JOB_FIELDS = ['job_title', 'department', 'manager_id', 'manager_name', 'location', 'work_type', 'effective_from'];
const DECISIONS = { APPROVED: 'request.approved', DECLINED: 'request.declined', CANCELLED: 'request.cancelled' };
const SECURE_SKIP = new Set(['pk', 'sk', 'tenant_id', 'kind', 'person_id', 'origin', 'changed_by', 'changed_at']);

/** Plain value of one attribute (S, N, BOOL, NULL), or a JSON text for anything else (only for comparing). */
const plain = (a) => (a == null ? undefined : 'S' in a ? a.S : 'N' in a ? a.N : 'BOOL' in a ? a.BOOL : 'NULL' in a ? null : JSON.stringify(a));
const str = (img, k) => { const v = img?.[k]; return v && 'S' in v ? v.S : undefined; };
const differs = (a, b, k) => JSON.stringify(a?.[k] ?? null) !== JSON.stringify(b?.[k] ?? null);
const changedNames = (oldI, newI) => [...new Set([...Object.keys(oldI ?? {}), ...Object.keys(newI ?? {})])].filter((k) => differs(oldI, newI, k)).sort();

/** The company part of a key TENANT#<t>#..., or null. */
export const companyOfKey = (pk) => (/^TENANT#(ten_[0-9a-z]{26})#/.exec(pk ?? '') ?? [])[1] ?? null;

/** { detailType, detail } for one stream record, or null when it makes no event. */
export function eventFor(record) {
  const name = record?.eventName;
  const d = record?.dynamodb ?? {};
  const img = name === 'REMOVE' ? d.OldImage : d.NewImage;
  if (!img || name === 'REMOVE') return null;
  if (str(img, 'origin') === 'migration') return null;
  const kind = str(img, 'kind');
  const oldI = d.OldImage;
  const common = () => ({
    tenant_id: str(img, 'tenant_id'),
    person_id: str(img, 'person_id'),
    change_id: record.eventID,
    origin: str(img, 'origin'),
    actor: str(img, 'changed_by'),
    at: str(img, 'changed_at'),
    ...(kind === 'PROFILE' && str(img, 'employee_id') ? { employee_id: str(img, 'employee_id') } : {}),
  });
  const ev = (detailType, extra = {}) => ({ detailType, detail: { ...common(), ...extra } });
  if (kind === 'PROFILE') {
    if (name === 'INSERT') return ev('person.created', { status: str(img, 'status') });
    const from = str(oldI, 'status');
    const to = str(img, 'status');
    if (from !== to && to === 'LEFT') return ev('person.left', { status_from: from });
    // NH-368: the first link of a sign-in (user_sub absent before) is quiet; a change of user_sub is not.
    const fields = changedNames(oldI, img).filter((k) => !QUIET_PROFILE_FIELDS.has(k) && !(k === 'user_sub' && oldI?.user_sub === undefined));
    if (!fields.length) return null;
    return ev('person.updated', { fields, ...(from !== to ? { status_from: from, status_to: to } : {}) });
  }
  if (kind === 'SECURE') {
    const fields = (name === 'INSERT' ? Object.keys(img) : changedNames(oldI, img)).filter((k) => !SECURE_SKIP.has(k)).sort();
    if (!fields.length) return null;
    return ev('person.updated', { fields });
  }
  if (kind === 'JOB') {
    if (name === 'MODIFY' && !JOB_FIELDS.some((k) => differs(oldI, img, k))) return null;
    return ev('job.changed', { effective_from: str(img, 'effective_from'), line: 'job' });
  }
  if (kind === 'PAY') return ev('job.changed', { effective_from: str(img, 'effective_from'), line: 'pay' });
  if (kind === 'REQ') {
    const ids = { request_id: str(img, 'request_id'), request_type: str(img, 'request_type') };
    if (name === 'INSERT') return ev('request.created', ids);
    const s = str(img, 'request_status');
    if (s !== str(oldI, 'request_status') && DECISIONS[s]) return ev(DECISIONS[s], ids);
    return null;
  }
  return null;
}
export { plain };
