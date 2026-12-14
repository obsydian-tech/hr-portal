import type { BrowserContext, Route } from '@playwright/test';

/**
 * NH-372 (D-372.7, D-372.9, D-372.11): a stand-in for GET and PATCH <employeesApiUrl>/v1/me/details and POST <employeesApiUrl>/v1/me/details/reveal
 * in the browser. A test gives it the answer (`details`, null for nobody linked: 404 with the server's words) and the full values a Show hands back
 * (`secrets`). Every call needs `Authorization: Bearer <JWT>` or gets 401, and every call is recorded (method, path, query, body). A PATCH whose
 * `version` matches is applied as the server applies it (the four fields only, version + 1, the whole answer back); a stale one is 409 CHANGED with
 * the answer as it stands. A test can queue canned answers (`nextGets`, `nextPatches`, `nextReveals`: a status and body, or 'offline'), or hold
 * every call until `release()`. It never calls AWS.
 */
export type Details = Record<string, any>;
export type Canned = { status: number; body?: unknown } | 'offline';
export type MeCall = { method: string; path: string; query: string; body: any; auth: string; at: number };
export type Secrets = { id_number?: string; tax_number?: string; bank_account?: { bank: string | null; branch: string | null; type: string | null; account_number: string | null }; salary?: { currency: string; effective_from: string; amounts: { period: string; value: string }[] } };

export const NOT_FOUND = "We can't find your record. Ask your HR team.";
const API = /^https:\/\/employees-api\.invalid\/v1\/me\/details(\/reveal)?(\?.*)?$/;
const JWT = /^Bearer eyJ[\w-]+\.eyJ[\w-]+\.[\w-]*$/;
const cors = () => ({ 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'GET, PATCH, POST, OPTIONS' });
const FIELDS = ['phone', 'personal_email', 'address', 'emergency_contacts'];

export class MyDetailsFake {
  details: Details | null = details();
  secrets: Secrets = {};
  calls: MeCall[] = [];
  nextGets: Canned[] = [];
  nextPatches: Canned[] = [];
  nextReveals: Canned[] = [];
  hold = false;
  private held: (() => void)[] = [];

  release(): void { const h = this.held; this.held = []; h.forEach((f) => f()); }
  gets(): MeCall[] { return this.calls.filter((c) => c.method === 'GET'); }
  patches(): MeCall[] { return this.calls.filter((c) => c.method === 'PATCH'); }
  reveals(field?: string): MeCall[] { return this.calls.filter((c) => c.method === 'POST' && (!field || c.body?.field === field)); }
  async install(context: BrowserContext): Promise<void> { await context.route(API, (route) => this.answer(route)); }

  private async answer(route: Route): Promise<void> {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors() });
    const url = new URL(req.url());
    const isReveal = url.pathname.endsWith('/reveal');
    const auth = (await req.allHeaders())['authorization'] ?? '';
    const body = safe(req.postData());
    this.calls.push({ method: req.method(), path: url.pathname, query: url.search, body, auth, at: Date.now() });
    const send = (status: number, b: unknown) => route.fulfill({ status, headers: { ...cors(), 'cache-control': 'no-store' }, contentType: 'application/json', body: JSON.stringify(b) });
    if (!JWT.test(auth)) return send(401, { message: 'Unauthorized' });
    if (this.hold) await new Promise<void>((r) => this.held.push(r));
    const queue = isReveal ? this.nextReveals : req.method() === 'PATCH' ? this.nextPatches : this.nextGets;
    const canned = queue.shift();
    if (canned === 'offline') return route.abort('connectionrefused');
    if (canned) return send(canned.status, canned.body ?? {});
    if (!this.details) return send(404, { error: NOT_FOUND });
    if (isReveal) {
      if (req.method() !== 'POST') return send(404, { message: 'Not Found' });
      const field = String(body?.field ?? '');
      const s = this.secrets;
      if (field === 'id_number' || field === 'tax_number') return s[field] ? send(200, { field, value: s[field] }) : send(404, { error: 'Not on the record' });
      if (field === 'bank_account') return s.bank_account ? send(200, { field, ...s.bank_account }) : send(404, { error: 'Not on the record' });
      if (field === 'salary') return s.salary ? send(200, { field, ...s.salary }) : send(404, { error: 'Not on the record' });
      return send(400, { error: 'Unknown field' });
    }
    if (req.method() === 'GET') return send(200, this.details);
    if (req.method() !== 'PATCH') return send(404, { message: 'Not Found' });
    const other = Object.keys(body ?? {}).filter((k) => k !== 'version' && !FIELDS.includes(k));
    if (other.length) return send(400, { error: 'NOT_ALLOWED', fields: other });
    if (body?.version !== this.details['me'].version) return send(409, { error: 'CHANGED', latest: this.details });
    const me = { ...this.details['me'] };
    for (const k of ['phone', 'personal_email', 'address']) if (k in body) me[k] = body[k] === '' ? null : body[k];
    me.version += 1;
    this.details = { ...this.details, me, ...('emergency_contacts' in body ? { emergency_contacts: body.emergency_contacts } : {}) };
    return send(200, this.details);
  }
}
const safe = (s: string | null) => { try { return s ? JSON.parse(s) : null; } catch { return null; } };

/** A whole D-372.7 answer, with every part a test can override. */
export function details(over: { me?: Partial<Details>; emergency_contacts?: Details[]; job?: Partial<Details>; hidden?: Details; capped?: boolean } = {}): Details {
  return {
    me: {
      first_name: 'Thandiwe', last_name: 'Mokoena', preferred_name: 'Thandi', status: 'ACTIVE', start_date: '2025-03-01', job_title: 'Senior Sales Consultant', department: 'Sales',
      manager_name: 'Pieter van Wyk', signin_email: 'john.doe@mokoena-logistics.co.za', phone: '082 555 0147', personal_email: 'thandi.m@example.com',
      address: '14 Bree Street, Cape Town, 8001', date_of_birth: '1994-07-14', version: 4, ...over.me,
    },
    emergency_contacts: over.emergency_contacts ?? [{ name: 'Sizwe Mokoena', relationship: 'Brother', phone: '083 555 0192' }],
    job: { job_title: 'Senior Sales Consultant', since: '2026-09-01', ...over.job },
    hidden: over.hidden ?? { id_number: { held: true, last4: '0861' }, tax_number: { held: true, last4: '2210' }, bank_account: { held: true, last4: '4417' }, salary: { held: true, currency: 'ZAR' } },
    capped: over.capped ?? false,
  };
}
