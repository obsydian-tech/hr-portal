/**
 * NH-366 (ER-02): the one place that turns an `employees` row (and its approved ID and bank
 * documents) into core-people items. The copy script, createEmployee and reviewDocumentVerification all use these functions,
 * so the copy and the dual write cannot drift apart. Node's own modules and local files only; the caller gives the encrypt
 * function and the transaction sender, so nothing here calls AWS.
 */
import { buildItem, marshall, newPersonCommand, personKey } from './people-items.mjs';
import { TENANT_ID_PATTERN } from './tenant.mjs';

export const COPY_ACTOR = 'migration:copy-employees';
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

/** The date part of an instant in SAST (UTC+2), as YYYY-MM-DD. */
export const sastDate = (instant) => new Date(new Date(instant).getTime() + 2 * 3600 * 1000).toISOString().slice(0, 10);

/** A stored text value that says something (trimmed; not empty, not NOT_FOUND, not KMS_UNAVAILABLE). */
export const usable = (v) => typeof v === 'string' && !['', 'NOT_FOUND', 'KMS_UNAVAILABLE'].includes(v.trim());
const usableCt = (v) => usable(v) && BASE64.test(v.trim());
const clean = (v) => (typeof v === 'string' && v.trim() === 'NOT_FOUND' ? '' : (v ?? ''));
const asDigits4 = (v) => (typeof v === 'string' && /^\d{4}$/.test(v) ? v : undefined);

/** The company-table name of this Lambda's account, from the settings it already has (no new setting). */
export function coreTableName(env = process.env) {
  if (env.ENVIRONMENT) return `naleko-people-${env.ENVIRONMENT}-core-people`;
  const m = /^(naleko-people-[a-z]+)-tenants$/.exec(env.TENANTS_TABLE ?? '');
  if (m) return `${m[1]}-core-people`;
  throw new Error('people-mirror: no setting names the core-people table');
}

/** The inputs of NH-365's newPersonCommand for one `employees` row (plain values), or null when it has no company or no id. */
export function recordFromEmployee(row, today) {
  if (!row || !TENANT_ID_PATTERN.test(row.tenant_id ?? '') || typeof row.employee_id !== 'string' || row.employee_id === '') return null;
  const planned = typeof row.planned_start_date === 'string' ? row.planned_start_date.trim() : '';
  const startFromCreation = !DATE.test(planned);
  const start = startFromCreation ? String(row.created_at ?? '').slice(0, 10) : planned;
  const status = row.stage === 'VERIFIED' && start <= today ? 'ACTIVE' : 'NEW';
  const job = { effective_from: start, seq: '1' };
  if (usable(row.job_title)) job.job_title = row.job_title;
  if (usable(row.department)) job.department = row.department;
  const profile = { first_name: row.first_name, last_name: row.last_name, status, start_date: start, employee_id: row.employee_id };
  if (usable(row.email)) profile.work_email = row.email.toLowerCase();
  if (usable(row.phone)) profile.phone = row.phone;
  const offer = row.from_recruitment?.offer_id;
  return {
    tenant_id: row.tenant_id,
    person_id: row.employee_id,
    profile,
    employment: { start_date: start, source: usable(offer) ? `offer:${offer}` : 'hr' },
    job,
    startFromCreation,
  };
}

const approved = (d) => !!d && typeof d.hr_reviewed_at === 'string' && d.hr_reviewed_at !== '' && d.ocr_status === 'PASSED';

/** The latest approved document of a type (by hr_reviewed_at) of this company, and the verification it names (this company's only). */
function latestApproved(type, tenantId, documents, verifications, counts) {
  const docs = documents.filter((d) => d.document_type === type && approved(d) && d.tenant_id === tenantId).sort((a, b) => (a.hr_reviewed_at < b.hr_reviewed_at ? 1 : a.hr_reviewed_at > b.hr_reviewed_at ? -1 : 0));
  const doc = docs[0];
  if (!doc) return {};
  const ver = typeof doc.verification_id === 'string' ? verifications.find((v) => v.verificationId === doc.verification_id) : undefined;
  if (!ver) { counts.noVerification = (counts.noVerification ?? 0) + 1; return { doc }; }
  if (ver.tenant_id !== tenantId) { counts.ignored = (counts.ignored ?? 0) + 1; return { doc }; }
  return { doc, ver };
}

/** { ct, last4? } of the ID number from a verification row or the employees row, else undefined. */
function idValue(ct, last4) {
  if (!usableCt(ct)) return undefined;
  const l = asDigits4(last4);
  return { ct: ct.trim(), ...(l ? { last4: l } : {}) };
}

/** The bank value (one ciphertext for the whole bank value) from one verification row, or undefined. */
export async function bankValue(ver, encrypt) {
  if (!usable(ver?.accountNumber)) return undefined;
  const account = ver.accountNumber.trim();
  const text = JSON.stringify({ bank: clean(ver.bankName), branch: clean(ver.branchCode), type: clean(ver.accountType), account_number: account });
  const ct = await encrypt(text);
  const l = asDigits4(account.slice(-4));
  return { ct, ...(l ? { last4: l } : {}) };
}

/** The SECURE fields the copy would write for one person. */
export async function secureFor({ row, tenantId, documents, verifications, encrypt, counts = {}, held = {} }) {
  const out = {};
  let proof;
  const id = latestApproved('NATIONAL_ID', tenantId, documents, verifications, counts);
  let idv = id.ver ? idValue(id.ver.idNumber_encrypted, id.ver.idNumber_last4) : undefined;
  if (idv && id.doc) proof = id.doc.document_id;
  if (!idv) idv = idValue(row.id_number_encrypted, row.id_number_last4);
  if (idv) out.id_number = idv;
  else if (id.ver || row.id_number_encrypted !== undefined) counts.unusable = (counts.unusable ?? 0) + 1;
  const bank = latestApproved('BANK_CONFIRMATION', tenantId, documents, verifications, counts);
  if (bank.ver && held.bank_account !== undefined) { /* already filled: nothing to encrypt */ }
  else if (bank.ver) {
    const bv = await bankValue(bank.ver, encrypt);
    if (bv) { out.bank_account = bv; proof = bank.doc.document_id; } else counts.unusable = (counts.unusable ?? 0) + 1;
  }
  return { fields: out, proof_document_id: proof };
}

/** createEmployee: one transaction for the new person (PROFILE, EMP, JOB) plus the SECURE item when an ID ciphertext is held. */
export async function mirrorNewEmployee({ transact, table, row, staffId, now = new Date() }) {
  const rec = recordFromEmployee(row, sastDate(now));
  if (!rec) throw new Error('people-mirror: the new employee has no company');
  const who = { tenant_id: rec.tenant_id, person_id: rec.person_id, origin: 'app', changed_by: staffId, changed_at: now.toISOString() };
  const cmd = newPersonCommand(table, who, { profile: rec.profile, employment: rec.employment, job: rec.job });
  const id = idValue(row.id_number_encrypted, row.id_number_last4);
  if (id) {
    cmd.TransactItems.push({ Put: { TableName: table, Item: marshall(buildItem('SECURE', { ...who, id_number: id })), ConditionExpression: 'attribute_not_exists(pk)' } });
  }
  await transact(cmd);
  return cmd;
}

/** One transaction that fills a person's SECURE field only while it is empty, and only while the PROFILE is this company's. */
export function fillSecureCommand({ table, tenantId, personId, field, value, proof, origin, changedBy, at, bankHash }) {
  const withHash = field === 'bank_account' && typeof bankHash === 'string' && bankHash !== '';
  const pk = personKey(tenantId, personId);
  return {
    TransactItems: [
      { ConditionCheck: { TableName: table, Key: { pk: { S: pk }, sk: { S: 'PROFILE' } }, ConditionExpression: 'tenant_id = :t', ExpressionAttributeValues: { ':t': { S: tenantId } } } },
      { Update: { TableName: table, Key: { pk: { S: pk }, sk: { S: 'SECURE' } },
        UpdateExpression: `SET #f = :v, tenant_id = :t, #k = :kind, person_id = :p, origin = :o, changed_by = :cb, changed_at = :ca${proof ? ', proof_document_id = :d' : ''}${withHash ? ', bank_hash = :bh' : ''}`,
        ConditionExpression: 'attribute_not_exists(#f)',
        ExpressionAttributeNames: { '#f': field, '#k': 'kind' },
        ExpressionAttributeValues: { ':t': { S: tenantId }, ':o': { S: origin }, ':cb': { S: changedBy }, ':ca': { S: at }, ':kind': { S: 'SECURE' }, ':p': { S: personId }, ...(proof ? { ':d': { S: String(proof) } } : {}), ...(withHash ? { ':bh': { S: bankHash } } : {}), ':v': marshall({ v: value }).v } } },
    ],
  };
}

/** What a failed fill meant: 'missing' (no PROFILE of this company) or 'kept' (the field was already filled); anything else is thrown. */
export function whyNotFilled(e) {
  const codes = (e?.CancellationReasons ?? []).map((r) => r?.Code);
  if (e?.name === 'TransactionCanceledException' && codes.length === 2) {
    if (codes[0] === 'ConditionalCheckFailed') return 'missing';
    if (codes[0] === 'None' && codes[1] === 'ConditionalCheckFailed') return 'kept';
  }
  throw e;
}

/** reviewDocumentVerification: after HR passed an ID or bank document, fill the person's SECURE field only if it is empty. */
export async function mirrorApprovedDocument({ transact, table, tenantId, employeeId, staffId, document, verification, encrypt, hash, now = new Date() }) {
  const type = document?.document_type;
  let field;
  let value;
  if (type === 'NATIONAL_ID') { field = 'id_number'; value = idValue(verification?.idNumber_encrypted, verification?.idNumber_last4); }
  else if (type === 'BANK_CONFIRMATION') { field = 'bank_account'; value = await bankValue(verification, encrypt); }
  else return 'skipped';
  if (!value) return 'unusable';
  const bankHash = field === 'bank_account' && typeof hash === 'function' ? await hash(verification?.accountNumber) : undefined;
  try {
    await transact(fillSecureCommand({ table, tenantId, personId: employeeId, field, value, proof: document.document_id, origin: 'app', changedBy: staffId, at: now.toISOString(), bankHash }));
    return 'written';
  } catch (e) {
    return whyNotFilled(e);
  }
}
