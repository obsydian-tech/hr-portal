import type { BrowserContext, Page, Route } from '@playwright/test';

/**
 * NH-373 step D (D-373B.3 to D-373B.19): a stand-in, in the browser, for the HR change request routes step A built:
 *   GET  <employeesApiUrl>/v1/people/requests[?next=]                       every waiting request of the caller's company, `pageSize` a page
 *   GET  <employeesApiUrl>/v1/people/{id}/requests/{request_id}             one request, as personRequestsRead's forHr answers it
 *   POST <employeesApiUrl>/v1/people/{id}/requests/{request_id}/proof-link  a fresh file address per call
 *   POST <employeesApiUrl>/v1/people/{id}/requests/{request_id}/reveal      the asked value (waiting only, else 409 NOT_WAITING)
 *   POST <employeesApiUrl>/v1/people/{id}/requests/{request_id}/decide      approve or decline, with step A's answers and errors
 * Installed on the PAGE, so it answers before any context-level stand-in (NH-370's record stand-in would otherwise take
 * "/v1/people/requests" for a person called "requests"). The company of a call comes from the token's email (`companyOf`), never from
 * the address: another company's request answers 404, as step A's server does. Every call is recorded. It never calls AWS.
 */
export type Company = 'A' | 'B';
export type ListItem = { person_id: string; request_id: string; request_type: string; display_name: string | null; created_at: string };
export type OneAnswer = {
  request: {
    request_id: string; request_type: string; status: 'waiting' | 'approved' | 'declined' | 'cancelled'; created_at: string | null; person_name: string;
    now: Record<string, unknown>; asked: Record<string, unknown>; file_name: string | null; decided_at: string | null; decided_by_name: string | null;
    reason: string | null; effective_from: string | null; own: boolean;
  };
  person: { status: string | null; version: number | null };
};
export type Call = { kind: 'list' | 'one' | 'proof' | 'reveal' | 'decide'; method: string; path: string; next: string | null; body: any; company: Company | null; auth: string };
type Forced = { status: number; body?: unknown } | 'abort';

const HOST = 'https://employees-api.invalid';
const LIST = /^\/v1\/people\/requests\/?$/;
const ONE = /^\/v1\/people\/([^/]+)\/requests\/([^/]+)(\/proof-link|\/reveal|\/decide)?$/;
const JWT = /^Bearer (eyJ[\w-]+)\.(eyJ[\w-]+)\.[\w-]*$/;
export const FILE_HOST = 'https://files.invalid';
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization,content-type', 'access-control-allow-methods': 'GET,POST,OPTIONS' };

export class RequestsFake {
  /** Every waiting request, by company, in the order the server keeps them (oldest first). */
  lists: Record<Company, ListItem[]> = { A: [], B: [] };
  /** One request's answer, by company, keyed "<person id>/<request id>". */
  ones: Record<Company, Map<string, OneAnswer>> = { A: new Map(), B: new Map() };
  /** The full asked value a Show on "Asked for" hands back, keyed "<person id>/<request id>". */
  asked = new Map<string, Record<string, unknown>>();
  /** Which company each sign-in email belongs to (any other email: A). */
  emails = new Map<string, Company>();
  pageSize = 50;
  /** Every list read answers this (status, or 'abort' for no answer) while set. */
  listAnswer: Forced | null = null;
  /** The list read of this page (0 = first) answers this, once each time that page is read. */
  pageAnswer = new Map<number, Forced>();
  /** The last page answers its own `next` again (a server that repeats). */
  repeatNext = false;
  /** Every one-request read answers this while set. */
  oneAnswer: Forced | null = null;
  /** The next decide calls answer these, in order, before the stand-in's own rules. */
  decideAnswers: Forced[] = [];
  /** Who decides, for the answer (the server takes it from the token). */
  decider = 'Jane Smith';
  calls: Call[] = [];
  private files = 0;

  of(kind: Call['kind']): Call[] { return this.calls.filter((c) => c.kind === kind && c.method !== 'OPTIONS'); }
  put(company: Company, a: OneAnswer, personId: string, list = true): void {
    this.ones[company].set(`${personId}/${a.request.request_id}`, a);
    if (list && a.request.status === 'waiting') {
      this.lists[company].push({ person_id: personId, request_id: a.request.request_id, request_type: a.request.request_type, display_name: a.request.person_name, created_at: a.request.created_at ?? '' });
    }
  }
  one(personId: string, requestId: string, company: Company = 'A'): OneAnswer | undefined { return this.ones[company].get(`${personId}/${requestId}`); }

  async install(page: Page, context: BrowserContext): Promise<void> {
    await page.route((url) => url.href.startsWith(`${HOST}/`) && (LIST.test(url.pathname) || ONE.test(url.pathname)), (route) => this.answer(route));
    // The proof file itself (a new tab opens it).
    await context.route((url) => url.href.startsWith(`${FILE_HOST}/`), (route) => route.fulfill({ status: 200, contentType: 'text/plain', body: 'proof file' }));
  }

  private companyOf(auth: string): Company | null {
    const m = JWT.exec(auth);
    if (!m) return null;
    try {
      const claims = JSON.parse(Buffer.from(m[2]!, 'base64url').toString('utf8')) as { email?: string };
      return this.emails.get(String(claims.email ?? '').toLowerCase()) ?? 'A';
    } catch { return null; }
  }

  private async answer(route: Route): Promise<void> {
    const req = route.request();
    const url = new URL(req.url());
    const method = req.method();
    const send = (status: number, b: unknown) => route.fulfill({ status, headers: { ...cors, 'cache-control': 'no-store' }, contentType: 'application/json', body: JSON.stringify(b) });
    const auth = (await req.allHeaders())['authorization'] ?? '';
    const company = this.companyOf(auth);
    const m = ONE.exec(url.pathname);
    const kind: Call['kind'] = !m ? 'list' : m[3] === '/proof-link' ? 'proof' : m[3] === '/reveal' ? 'reveal' : m[3] === '/decide' ? 'decide' : 'one';
    let body: any = null;
    try { body = req.postData() ? JSON.parse(req.postData()!) : null; } catch { body = req.postData(); }
    this.calls.push({ kind, method, path: url.pathname, next: url.searchParams.get('next'), body, company, auth });
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const forced = async (f: Forced) => (f === 'abort' ? route.abort('connectionrefused') : send(f.status, f.body ?? { error: f.status === 404 ? 'Not found' : f.status === 403 ? 'Only HR can see a request' : 'Something went wrong' }));
    if (!company) return send(401, { message: 'Unauthorized' });

    if (kind === 'list') {
      if (method !== 'GET') return send(404, { message: 'Not Found' });
      if (this.listAnswer) return forced(this.listAnswer);
      const all = this.lists[company];
      const next = url.searchParams.get('next');
      const start = next ? Number(Buffer.from(next, 'base64url').toString('utf8').replace('page-', '')) : 0;
      if (Number.isNaN(start)) return send(400, { error: 'BAD_NEXT' });
      const pageNo = Math.floor(start / this.pageSize);
      const f = this.pageAnswer.get(pageNo);
      if (f) { this.pageAnswer.delete(pageNo); return forced(f); }
      const end = start + this.pageSize;
      const more = end < all.length;
      const nextToken = more ? Buffer.from(`page-${end}`).toString('base64url') : this.repeatNext && next ? next : null;
      return send(200, { requests: all.slice(start, end), next: nextToken });
    }

    const id = decodeURIComponent(m![1]!);
    const rid = decodeURIComponent(m![2]!);
    if (kind === 'one' && method !== 'GET') return send(404, { message: 'Not Found' });
    if (kind !== 'one' && method !== 'POST') return send(404, { message: 'Not Found' });
    if (!/^[A-Za-z0-9-]{1,64}$/.test(id)) return send(400, { error: 'BAD_ID' });
    if (kind === 'one' && this.oneAnswer) return forced(this.oneAnswer);
    const a = this.ones[company].get(`${id}/${rid}`);
    if (!a) return send(404, { error: 'Not found' });

    if (kind === 'one') return send(200, a);
    if (kind === 'proof') {
      if (!a.request.file_name) return send(404, { error: 'Not found' });
      this.files += 1;
      return send(200, { url: `${FILE_HOST}/proof/${this.files}/${encodeURIComponent(a.request.file_name)}?X-Amz-Expires=300`, expiresIn: 300 });
    }
    if (kind === 'reveal') {
      if (!['bank_account', 'id_number', 'tax_number'].includes(a.request.request_type)) return send(400, { error: 'Unknown field' });
      if (a.request.status !== 'waiting') return send(409, { error: 'NOT_WAITING' });
      const v = this.asked.get(`${id}/${rid}`);
      return v ? send(200, { field: a.request.request_type, ...v }) : send(404, { error: 'Not on the record' });
    }
    // decide
    const f = this.decideAnswers.shift();
    if (f) return forced(f);
    if (!body || typeof body !== 'object' || !['approve', 'decline'].includes(body.decision)) return send(400, { error: 'NOT_ALLOWED', fields: ['decision'] });
    if (a.request.status !== 'waiting') return send(409, { error: 'NOT_WAITING' });
    if (a.request.own) return send(403, { error: 'OWN_REQUEST' });
    const approve = body.decision === 'approve';
    if (approve && (a.person.status === 'LEFT' || a.person.status === 'WITHDRAWN')) return send(409, { error: 'RECORD_CLOSED' });
    const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
    if (!approve && (reason.length < 1 || reason.length > 500)) return send(400, { problems: { reason: 'Write a reason to decline.' } });
    if (approve && body.version !== a.person.version) return send(409, { error: 'CHANGED' });
    a.request.status = approve ? 'approved' : 'declined';
    a.request.decided_at = new Date().toISOString();
    a.request.decided_by_name = this.decider;
    a.request.reason = approve ? null : reason;
    if (approve) a.person.version = (a.person.version ?? 0) + 1;
    this.lists[company] = this.lists[company].filter((l) => l.request_id !== rid);
    return send(200, a);
  }
}

/** The words for each type (D-373B.6). */
export const DETAIL: Record<string, string> = { bank_account: 'bank account', legal_name: 'legal name', id_number: 'ID number', tax_number: 'tax number', date_of_birth: 'date of birth' };

/** One request as step A's forHr answers it, with every part a test can override. */
export function request(over: { request?: Partial<OneAnswer['request']>; person?: Partial<OneAnswer['person']> } = {}): OneAnswer {
  const type = over.request?.request_type ?? 'bank_account';
  const values: Record<string, { now: Record<string, unknown>; asked: Record<string, unknown>; file: string }> = {
    bank_account: { now: { held: true, last4: '4417' }, asked: { last4: '9035' }, file: 'capitec-letter.pdf' },
    id_number: { now: { held: true, last4: '2088' }, asked: { last4: '5086' }, file: 'id-document.pdf' },
    tax_number: { now: { held: true, last4: '7890' }, asked: { last4: '4321' }, file: 'sars-letter.pdf' },
    legal_name: { now: { first_name: 'Thandiwe', last_name: 'Mokoena' }, asked: { first_name: 'Thandiwe', last_name: 'Dlamini' }, file: 'marriage-certificate.pdf' },
    date_of_birth: { now: { date: '1994-07-14' }, asked: { date: '1994-07-15' }, file: 'id-document.jpg' },
  };
  const v = values[type]!;
  return {
    request: {
      request_id: 'req_0b9a4f3e-6c1d-4e2a-9f7b-2d5c8e1a7b40', request_type: type, status: 'waiting', created_at: '2026-12-10T16:40:00.000Z', person_name: 'Thandi Mokoena',
      now: v.now, asked: v.asked, file_name: v.file, decided_at: null, decided_by_name: null, reason: null, effective_from: null, own: false, ...over.request,
    },
    person: { status: 'ACTIVE', version: 4, ...over.person },
  };
}

/** A request id: "req_" and a UUID, as step A makes them. */
export const rid = (n: number) => `req_${String(n).padStart(8, '0')}-6c1d-4e2a-9f7b-2d5c8e1a7b40`;

/**
 * What the shared test setup (support/fixtures.ts) answers GET /v1/people/requests with when a test does not answer it itself: no waiting
 * request, so HR Today looks as it did before NH-373 step D. On the page, so it comes before any context-level stand-in.
 */
export async function answerNoRequests(page: Page | BrowserContext): Promise<void> {
  await page.route((url) => url.hostname.endsWith('.invalid') && LIST.test(url.pathname), (route) => route.request().method() === 'OPTIONS'
    ? route.fulfill({ status: 204, headers: cors })
    : route.fulfill({ status: 200, headers: { ...cors, 'cache-control': 'no-store' }, contentType: 'application/json', body: JSON.stringify({ requests: [], next: null }) }));
}
