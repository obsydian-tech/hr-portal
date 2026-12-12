/**
 * NH-367 (ER-03): the core-people items an accepted offer writes in the same transaction as the employee row, the offer,
 * the candidate, the stage history row and the email lock. Built only through NH-365's newPersonCommand, only from the
 * employee row buildEmployeeRow already made (so the two stores cannot differ), never from the request.
 * Node's own modules and local files only: the Lambda ships no packages.
 */
import { newPersonCommand } from './people-items.mjs';

const has = (v) => typeof v === 'string' && v.trim() !== '';

/** The four TransactItems (PROFILE, EMP, the first JOB line, the OFFER link) for one accepted offer. */
export function handOverItems({ tenantId, employee, offer, at, table }) {
  if (!has(table)) throw new Error('people-hand-over: no core-people table');
  const start = employee.planned_start_date;
  const job = { effective_from: start, seq: 1 };
  if (has(employee.job_title)) job.job_title = employee.job_title;
  if (has(employee.department)) job.department = employee.department;
  const profile = { first_name: employee.first_name, last_name: employee.last_name, status: 'NEW', start_date: start, employee_id: employee.employee_id };
  if (has(employee.email)) profile.work_email = employee.email;
  if (has(employee.phone)) profile.phone = employee.phone;
  const who = { tenant_id: tenantId, person_id: employee.employee_id, origin: 'offer', changed_by: employee.created_by, changed_at: at };
  return newPersonCommand(table, who, { profile, employment: { start_date: start, source: `offer:${offer.offer_id}` }, job, offer_id: offer.offer_id }).TransactItems;
}
