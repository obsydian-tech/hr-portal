import type { BrowserContext, Route } from '@playwright/test';

/**
 * NH-370 (D-370.6, D-370.9): a stand-in for GET <employeesApiUrl>/v1/people/{id} and POST <employeesApiUrl>/v1/people/{id}/reveal in the
 * browser. A test gives it the answers to hand out (`records`, by person id) and the full values a Show hands back (`secrets`). A person it does
 * not hold answers 404. Every call needs `Authorization: Bearer <JWT>` or gets 401. Every call is recorded. A test can make the next reads or
 * reveals fail, wait, or answer a given status. A successful reveal adds a line to that person's `shows` (as the server does). It never calls AWS.
 */
export type RecordAnswer = Record<string, any>;
export type RecordCall = { kind: 'read' | 'reveal'; id: string; field?: string; auth: string; at: number };
export type Secrets = { id_number?: string; tax_number?: string; bank_account?: { bank: string | null; branch: string | null; type: string | null; account_number: string | null }; salary?: { currency: string; effective_from: string; amounts: { period: string; value: string }[] } };

const API = /^https:\/\/employees-api\.invalid\/v1\/people\/([^/?]+)(\/reveal)?(\?.*)?$/;
const JWT = /^Bearer eyJ[\w-]+\.eyJ[\w-]+\.[\w-]*$/;
const cors = () => ({ 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization,content-type', 'access-control-allow-methods': 'GET,POST,OPTIONS' });

export class RecordFake {
  records = new Map<string, RecordAnswer>();
  secrets = new Map<string, Secrets>();
  calls: RecordCall[] = [];
  /** The next n reads answer 500. */
  failRead = 0;
  /** The next reveal of a field answers this status (once). */
  failReveal = new Map<string, number>();
  hold = false;
  private held: (() => void)[] = [];
  /** Who presses Show, for the line the server adds. */
  by = 'Naledi Sithole';

  release(): void { const h = this.held; this.held = []; h.forEach((f) => f()); }
  reads(id?: string): RecordCall[] { return this.calls.filter((c) => c.kind === 'read' && (!id || c.id === id)); }
  reveals(field?: string): RecordCall[] { return this.calls.filter((c) => c.kind === 'reveal' && (!field || c.field === field)); }
  async install(context: BrowserContext): Promise<void> { await context.route(API, (route) => this.answer(route)); }

  private async answer(route: Route): Promise<void> {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors() });
    const m = API.exec(req.url())!;
    const id = decodeURIComponent(m[1]!);
    const auth = (await req.allHeaders())['authorization'] ?? '';
    const isReveal = !!m[2];
    const body = isReveal ? safe(req.postData()) : null;
    this.calls.push({ kind: isReveal ? 'reveal' : 'read', id, field: body?.field, auth, at: Date.now() });
    const send = (status: number, b: unknown) => route.fulfill({ status, headers: { ...cors(), 'cache-control': 'no-store' }, contentType: 'application/json', body: JSON.stringify(b) });
    if (!JWT.test(auth)) return send(401, { message: 'Unauthorized' });
    if (this.hold) await new Promise<void>((r) => this.held.push(r));
    const rec = this.records.get(id);
    if (!isReveal) {
      if (this.failRead > 0) { this.failRead--; return send(500, { error: 'Something went wrong' }); }
      return rec ? send(200, rec) : send(404, { error: 'Not found' });
    }
    const field = String(body?.field ?? '');
    const forced = this.failReveal.get(field);
    if (forced) { this.failReveal.delete(field); return send(forced, { error: forced === 404 ? 'Not on the record' : 'Something went wrong' }); }
    if (!rec) return send(404, { error: 'Not found' });
    const s = this.secrets.get(id) ?? {};
    let out: RecordAnswer;
    if (field === 'id_number' || field === 'tax_number') { const v = s[field]; if (!v) return send(404, { error: 'Not on the record' }); out = { field, value: v }; }
    else if (field === 'bank_account') { if (!s.bank_account) return send(404, { error: 'Not on the record' }); out = { field, ...s.bank_account }; }
    else if (field === 'salary') { if (!s.salary) return send(404, { error: 'Not on the record' }); out = { field, ...s.salary }; }
    else return send(400, { error: 'Unknown field' });
    (rec['shows'] ??= []).unshift({ field, by: this.by, at: new Date().toISOString() });
    return send(200, out);
  }
}
const safe = (s: string | null) => { try { return s ? JSON.parse(s) : null; } catch { return null; } };

/** A whole answer for one person (D-370.6), with every part a test can override. */
export function answer(over: Partial<RecordAnswer> & { person?: Partial<RecordAnswer> } = {}): RecordAnswer {
  const { person, ...rest } = over;
  return {
    person: {
      person_id: 'p-thandi', employee_id: null, first_name: 'Thandiwe', last_name: 'Mokoena', preferred_name: 'Thandi', status: 'ACTIVE', start_date: '2025-03-01',
      job_title: 'Senior Sales Consultant', department: 'Sales', manager_name: 'Pieter van Wyk', location: 'Cape Town', work_type: null, staff_number: null,
      work_email: 'thandi.mokoena@sunbirdbakery.co.za', phone: '082 555 0147', personal_email: null, date_of_birth: null, version: 4, ...person,
    },
    employment: { start_date: '2025-03-01', end_date: null, source: 'offer' },
    jobs: [],
    hidden: { id_number: { held: false, last4: null }, tax_number: { held: false, last4: null }, bank_account: { held: false, last4: null }, salary: { held: false, currency: null } },
    open_requests: [], recent_changes: [], shows: [], capped: false,
    ...rest,
  };
}
