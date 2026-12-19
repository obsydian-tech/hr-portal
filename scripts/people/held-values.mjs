/**
 * NH-386: for the two-stores check (`copy-employees-to-record.mjs --check`), says which of the held SECURE values
 * (`id_number`, `bank_account`) do not match any value the case has had.
 *
 * The record's SECURE fields are never refreshed once filled, so the held value is right when it equals ANY value
 * the case has had: the `employees` row's ID number, or the value of any HR-approved document of the company. Pure:
 * no AWS, Node's own modules and local files only. Nothing is decrypted, written or printed.
 * Candidates are shaped the way `idValue` and `bankValue` in lambda/shared/people-mirror.mjs shape them.
 */
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
const usable = (v) => typeof v === 'string' && !['', 'NOT_FOUND', 'KMS_UNAVAILABLE'].includes(v.trim());
const usableCt = (v) => usable(v) && BASE64.test(v.trim());
const asDigits4 = (v) => (typeof v === 'string' && /^\d{4}$/.test(v) ? v : undefined);
const approved = (d) => !!d && typeof d.hr_reviewed_at === 'string' && d.hr_reviewed_at !== '' && d.ocr_status === 'PASSED';

/** The verifications named (by verification_id) by every approved document of this type of this company, this company's only. */
function approvedVerifications(type, tenantId, documents, verifications) {
  const out = [];
  for (const d of documents) {
    if (d.document_type !== type || !approved(d) || d.tenant_id !== tenantId || typeof d.verification_id !== 'string') continue;
    const ver = verifications.find((v) => v.verificationId === d.verification_id);
    if (ver && ver.tenant_id === tenantId) out.push(ver);
  }
  return out;
}

function idCandidate(ct, last4) {
  if (!usableCt(ct)) return undefined;
  return { ct: ct.trim(), last4: asDigits4(last4) ?? '' };
}

/**
 * @param {{ row: object, tenantId: string, documents: object[], verifications: object[], held: object|undefined, chosen: object }} a
 *   held = the person's SECURE item (or undefined); chosen = `secureFor(...).fields` (what the copy would hold).
 * @returns {string[]} field names to report: a subset of ['id_number', 'bank_account'].
 */
export function heldMismatches({ row, tenantId, documents, verifications, held, chosen }) {
  const out = [];

  const ids = approvedVerifications('NATIONAL_ID', tenantId, documents, verifications).map((v) => idCandidate(v.idNumber_encrypted, v.idNumber_last4));
  ids.push(idCandidate(row?.id_number_encrypted, row?.id_number_last4));
  const idCandidates = ids.filter(Boolean);
  const heldId = held?.id_number;
  if (heldId === undefined) {
    if (chosen?.id_number) out.push('id_number');
  } else if (idCandidates.length && !idCandidates.some((c) => c.ct === heldId.ct && c.last4 === (heldId.last4 ?? ''))) {
    out.push('id_number');
  }

  const accounts = approvedVerifications('BANK_CONFIRMATION', tenantId, documents, verifications).map((v) => v.accountNumber).filter(usable);
  const bankCandidates = accounts.map((a) => asDigits4(a.trim().slice(-4)) ?? '');
  const heldBank = held?.bank_account;
  if (heldBank === undefined) {
    if (chosen?.bank_account) out.push('bank_account');
  } else if (bankCandidates.length && !bankCandidates.includes(heldBank.last4 ?? '')) {
    out.push('bank_account');
  }

  return out;
}
