/**
 * NH-369 (ER-05): HR's People list. GET /v1/people (one page of 50, filters, counts) and GET /v1/people/export (CSV of the
 * same filters, directory fields only). Reads the company's by_company partition of core-people to the end (cap 5,000),
 * then filters, sorts and pages here. HR only; the company comes from the token only. Nothing is written.
 */
import { hrOnly, json } from '../shared/hr-group.mjs';
import { requireTenant } from '../shared/tenant.mjs';
import { STATUSES, matches, order, readCompany } from '../shared/people-list.mjs';

const PAGE_SIZE = 50;
const WORDS = { NEW: 'New employee', ACTIVE: 'Active', ON_NOTICE: 'On notice', LEFT: 'Left', WITHDRAWN: 'Withdrawn' };
const REFUSED = 'Only HR can see the people list';
const log = (message, extra = {}) => console.log(JSON.stringify({ level: 'INFO', message, ...extra }));

class BadQuery extends Error {}

function filtersOf(event, withPage) {
  const q = event?.queryStringParameters ?? {};
  const out = { status: 'not_left', q: null, department: null, page: 1, given: [] };
  if (q.status !== undefined) {
    if (!['not_left', 'all', ...STATUSES].includes(q.status)) throw new BadQuery();
    out.status = q.status; out.given.push('status');
  }
  if (q.department !== undefined) {
    const d = String(q.department).trim();
    if (d.length > 100) throw new BadQuery();
    if (d.length) { out.department = d.toLocaleLowerCase('en'); out.given.push('department'); }
  }
  if (q.q !== undefined) {
    const t = String(q.q).trim().replace(/\s+/g, ' ');
    if (t.length > 100) throw new BadQuery();
    if (t.length) { out.q = t.toLocaleLowerCase('en'); out.given.push('q'); }
  }
  if (withPage && q.page !== undefined) {
    if (!/^[0-9]+$/.test(String(q.page)) || Number(q.page) < 1) throw new BadQuery();
    out.page = Number(q.page); out.given.push('page');
  }
  return out;
}

const str = (v) => (v === undefined || v === null ? null : String(v));

function sastToday(now = Date.now()) { return new Date(now + 2 * 3600 * 1000).toISOString().slice(0, 10); }
function addDays(day, n) { const d = new Date(`${day}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }

function listPerson(r) {
  return {
    person_id: str(r.person_id), first_name: str(r.first_name), last_name: str(r.last_name), preferred_name: str(r.preferred_name) || null,
    job_title: str(r.job_title), department: str(r.department), manager_name: str(r.manager_name), status: str(r.status), start_date: str(r.start_date),
  };
}

function cell(v) {
  let s = v === undefined || v === null ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
const HEAD = ['First name', 'Last name', 'Preferred name', 'Job title', 'Department', 'Manager', 'Status', 'Start date', 'Email', 'Location', 'Work type', 'Staff number'];
function csv(rows) {
  const lines = [HEAD.map(cell).join(',')];
  for (const r of rows) lines.push([r.first_name, r.last_name, r.preferred_name, r.job_title, r.department, r.manager_name, WORDS[r.status] ?? r.status, r.start_date, r.work_email, r.location, r.work_type, r.staff_number].map(cell).join(','));
  return '﻿' + lines.join('\r\n') + '\r\n';
}

export async function handler(event) {
  const refused = hrOnly(event, REFUSED);
  if (refused) return refused;
  const t = requireTenant(event);
  if (t.refusal) return t.refusal;
  const tenantId = t.tenantId;
  const path = String(event?.rawPath ?? event?.requestContext?.http?.path ?? '');
  const isExport = path.endsWith('/export');
  let f;
  try { f = filtersOf(event, !isExport); } catch { return json(400, { error: 'BAD_QUERY' }); }
  try {
    const { rows, capped } = await readCompany(tenantId);
    const hits = rows.filter((r) => matches(r, f)).sort(order);
    if (isExport) {
      const claims = event?.requestContext?.authorizer?.jwt?.claims ?? {};
      log('PEOPLE_EXPORTED', { tenant_id: tenantId, sub: String(claims.sub ?? ''), count: hits.length, filters: f.given });
      return {
        statusCode: 200,
        headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="people-${sastToday()}.csv"`, 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' },
        body: csv(hits),
      };
    }
    const today = sastToday();
    const soonEnd = addDays(today, 30);
    const departments = [...new Set(rows.map((r) => String(r.department ?? '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'en'));
    const counts = {
      people: rows.filter((r) => ['NEW', 'ACTIVE', 'ON_NOTICE'].includes(r.status)).length,
      starting_soon: rows.filter((r) => r.status === 'NEW' && /^\d{4}-\d{2}-\d{2}$/.test(String(r.start_date ?? '')) && r.start_date >= today && r.start_date <= soonEnd).length,
    };
    const from = (f.page - 1) * PAGE_SIZE;
    return json(200, { people: hits.slice(from, from + PAGE_SIZE).map(listPerson), total: hits.length, page: f.page, page_size: PAGE_SIZE, departments, counts, capped });
  } catch {
    return json(500, { error: 'Something went wrong' });
  }
}
