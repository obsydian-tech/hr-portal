/**
 * NH-417: for the two-stores check (`copy-employees-to-record.mjs --check`), says which compared fields of a person were changed
 * by a person after the copy, so the check leaves exactly those fields out. Pure: no AWS, Node's own modules and local files only.
 * A field is changed when the person's items include a history line (kind HIST, the person's company) whose `field` is exactly its name.
 */
const COMPARED = ['first_name', 'last_name', 'work_email', 'phone', 'department', 'job_title', 'start_date', 'employee_id', 'id_number', 'bank_account'];

/** @returns {Set<string>} the compared field names that have a history line of this company. */
export function changedFields({ items, tenantId }) {
  const out = new Set();
  for (const i of items ?? []) {
    if (i?.kind === 'HIST' && i.tenant_id === tenantId && COMPARED.includes(i.field)) out.add(i.field);
  }
  return out;
}
