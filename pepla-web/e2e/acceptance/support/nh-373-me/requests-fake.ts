import type { BrowserContext, Page, Route } from '@playwright/test';

/**
 * NH-373 step C (D-373.7, D-373.9 to D-373.11): a stand-in, in the browser, for the employee's own change request routes step A built
 * (lambda/myRequests, lambda/myRequestProofLink, rules from lambda/shared/person-requests.mjs):
 *   GET  <employeesApiUrl>/v1/me/requests                        { requests: [...] }, the newest 10, in the employee's view (never a value)
 *   POST <employeesApiUrl>/v1/me/requests/proof-link             { url, proof_id, expiresIn: 900, headers }, the body checked as step A does
 *   PUT  <the url it handed out>                                 the file store; binds the type and size; its CORS allows only content-type
 *   POST <employeesApiUrl>/v1/me/requests                        201 with the new request, or step A's 400 / 409 answers
 *   POST <employeesApiUrl>/v1/me/requests/{request_id}/cancel    { requests: [...] }, or 404 / 409 NOT_WAITING
 * The person is never named in a call: the stand-in has one person, the signed-in employee. A body that names a person or a company is
 * 400 NOT_ALLOWED, as on the server. Installed on the PAGE so it answers before any context-level stand-in (ONB-06's catches every S3 host).
 * Every call is recorded with the time it arrived. Canned answers (`next.<kind>`: a status and body, or 'offline') come before the rules.
 * It never calls AWS.
 */
export type Kind = 'list' | 'link' | 'put' | 'create' | 'cancel';
export type Canned = { status: number; body?: unknown } | 'offline';
export type Call = { kind: Kind; method: string; path: string; query: string; body: any; auth: string; headers: Record<string, string>; size: number; at: number; seq: number };
export type Mine = {
  request_id: string; request_type: string; status: 'waiting' | 'approved' | 'declined' | 'cancelled'; created_at: string | null;
  decided_at: string | null; effective_from: string | null; reason: string | null; file_name: string | null; asked_last4?: string | null;
};
export type Profile = { first_name: string; last_name: string; date_of_birth: string | null; status: string };

export const API = 'https://employees-api.invalid';
export const FILE_HOST = 'https://nh373-person-requests.s3.af-south-1.amazonaws.com';
const ME = /^\/v1\/me\/requests(\/proof-link|\/([^/]+)\/cancel)?\/?$/;
const JWT = /^Bearer eyJ[\w-]+\.eyJ[\w-]+\.[\w-]*$/;
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization,content-type', 'access-control-allow-methods': 'GET,POST,OPTIONS' };
const S3_CORS = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'PUT', 'access-control-allow-headers': 'content-type', 'access-control-expose-headers': 'ETag' };
const TYPES = ['bank_account', 'id_number', 'tax_number', 'legal_name', 'date_of_birth'];
const SECURE = ['bank_account', 'id_number', 'tax_number'];
const CONTENT = ['application/pdf', 'image/jpeg', 'image/png'];
const NAMES = ['person_id', 'employee_id', 'tenant_id', 'tenantId', 'user_sub'];
export const NOT_FOUND = "We can't find your record. Ask your HR team.";
const B32 = 'abcdefghijklmnopqrstuvwxyz234567';
let counter = 0;

/** A request id as step A makes them: "req_" and a UUID. */
export const rid = (n: number) => `req_0193c2a4-7b1e-7c3d-8f2a-${String(n).padStart(12, '0')}`;
/** One request in the employee's view, with every part a test can override. */
export function mineOf(over: Partial<Mine> & { request_type?: string } = {}): Mine {
  const t = over.request_type ?? 'bank_account';
  return {
    request_id: rid(1), request_type: t, status: 'waiting', created_at: '2026-12-08T22:30:00.000Z', decided_at: null, effective_from: null, reason: null,
    file_name: 'Bank letter, 8 Dec 2026.pdf', ...(SECURE.includes(t) ? { asked_last4: '9035' } : {}), ...over,
  } as Mine;
}

/** The server's own checks of a new value (person-requests.mjs checkValue): the problem words or codes it answers. */
function problemsOf(type: string, v: any, today: string): Record<string, string> {
  const p: Record<string, string> = {};
  const s = (x: unknown) => (typeof x === 'string' ? x : '');
  if (type === 'bank_account') {
    const bank = s(v?.bank).trim();
    if (!bank) p['bank'] = 'This is required'; else if (bank.length > 60) p['bank'] = 'TOO_LONG';
    const acc = s(v?.account_number).replace(/\s+/g, '');
    if (!acc) p['account_number'] = 'This is required'; else if (!/^\d{6,16}$/.test(acc)) p['account_number'] = 'NOT_VALID';
    if (!s(v?.type)) p['type'] = 'This is required'; else if (!['Cheque', 'Savings', 'Transmission'].includes(v.type)) p['type'] = 'NOT_VALID';
  } else if (type === 'id_number') {
    if (!/^\d{13}$/.test(s(v?.id_number).replace(/\s+/g, ''))) p['id_number'] = 'Check the ID number. It has 13 digits.';
  } else if (type === 'tax_number') {
    if (!/^\d{10}$/.test(s(v?.tax_number).replace(/\s+/g, ''))) p['tax_number'] = 'Check the tax number. It has 10 digits.';
  } else if (type === 'legal_name') {
    for (const f of ['first_name', 'last_name']) { const x = s(v?.[f]).trim(); if (!x) p[f] = 'This is required'; else if (x.length > 100) p[f] = 'Use 100 characters or fewer'; }
  } else if (type === 'date_of_birth') {
    const d = s(v?.date_of_birth);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || d < '1900-01-01' || d > today) p['date_of_birth'] = 'Check the date';
  }
  return p;
}

export class MyRequestsFake {
  /** The employee's requests, newest first, as the list answers them. */
  requests: Mine[] = [];
  /** What the record holds (for SAME_AS_NOW and RECORD_CLOSED); null: nobody linked (404 with NH-372's words). */
  profile: Profile | null = { first_name: 'Thandiwe', last_name: 'Mokoena', date_of_birth: '1994-07-14', status: 'ACTIVE' };
  next: Record<Kind, Canned[]> = { list: [], link: [], put: [], create: [], cancel: [] };
  /** Hold every call of these kinds until `release()`. */
  holding = new Set<Kind>();
  calls: Call[] = [];
  /** Every link handed out: the proof id, the bound type and size. */
  issued: { url: string; proof_id: string; request_type: string; contentType: string; fileSize: number; fileName: string }[] = [];
  /** Proof ids whose file reached the store (the PUT matched its link). */
  uploaded = new Set<string>();
  /** The day the server calls today (SAST), for the date of birth check. */
  today = '2026-12-12';
  /** The time a new request is made at (the server's clock); null: now. */
  clock: string | null = null;
  private held: (() => void)[] = [];
  private seq = 0;

  of(kind: Kind): Call[] { return this.calls.filter((c) => c.kind === kind && c.method !== 'OPTIONS'); }
  release(): void { const h = this.held; this.held = []; h.forEach((f) => f()); }
  async install(page: Page | BrowserContext): Promise<void> {
    await page.route((url) => url.origin === API && ME.test(url.pathname), (route) => this.api(route));
    await page.route((url) => url.origin === FILE_HOST, (route) => this.store(route));
  }

  private record(kind: Kind, route: Route, body: any, size = 0): Call {
    const req = route.request();
    const url = new URL(req.url());
    const headers = req.headers();
    const c: Call = { kind, method: req.method(), path: url.pathname, query: url.search, body, auth: headers['authorization'] ?? '', headers, size, at: Date.now(), seq: ++this.seq };
    this.calls.push(c);
    return c;
  }
  private async wait(kind: Kind): Promise<Canned | undefined> {
    if (this.holding.has(kind)) await new Promise<void>((r) => this.held.push(r));
    return this.next[kind].shift();
  }

  private async api(route: Route): Promise<void> {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const url = new URL(req.url());
    const m = ME.exec(url.pathname)!;
    const kind: Kind = m[1] === '/proof-link' ? 'link' : m[2] ? 'cancel' : req.method() === 'GET' ? 'list' : 'create';
    const body = safe(req.postData());
    const call = this.record(kind, route, body);
    const send = (status: number, b: unknown) => route.fulfill({ status, headers: { ...cors, 'cache-control': 'no-store' }, contentType: 'application/json', body: JSON.stringify(b) });
    if (!JWT.test(call.auth)) return send(401, { message: 'Unauthorized' });
    const canned = await this.wait(kind);
    if (canned === 'offline') return route.abort('connectionrefused');
    if (canned) return send(canned.status, canned.body ?? {});
    const named = [body, Object.fromEntries(url.searchParams)].map((o) => (o && typeof o === 'object' && !Array.isArray(o) ? NAMES.find((k) => k in o) : undefined)).find(Boolean);
    if (named) return send(400, { error: 'NOT_ALLOWED', fields: [named] });
    if (!this.profile) return send(404, { error: NOT_FOUND });
    const closed = this.profile.status === 'LEFT' || this.profile.status === 'WITHDRAWN';
    const list = () => this.requests.slice(0, 10);

    if (kind === 'list') return req.method() === 'GET' ? send(200, { requests: list() }) : send(404, { message: 'Not Found' });
    if (req.method() !== 'POST') return send(404, { message: 'Not Found' });

    if (kind === 'link') {
      const fields = ['request_type', 'fileName', 'contentType', 'fileSize'];
      if (!body || typeof body !== 'object') return send(400, { error: `Missing required fields: ${fields.join(', ')}` });
      const absent = fields.filter((k) => body[k] === undefined || body[k] === null || body[k] === '');
      if (absent.length) return send(400, { error: `Missing required fields: ${absent.join(', ')}` });
      if (!TYPES.includes(body.request_type)) return send(400, { error: `request_type must be one of: ${TYPES.join(', ')}` });
      if (typeof body.fileName !== 'string' || body.fileName.length > 200) return send(400, { error: 'fileName must be text of 1 to 200 characters' });
      if (!CONTENT.includes(body.contentType)) return send(400, { error: 'Unsupported contentType. Allowed: PDF, JPG or PNG up to 10 MB.' });
      if (!Number.isInteger(body.fileSize) || body.fileSize < 1 || body.fileSize > 10 * 1024 * 1024) return send(400, { error: 'fileSize must be a whole number of bytes from 1 to 10485760 (10 MB)' });
      const proof_id = `prf_${Array.from({ length: 26 }, (_, i) => B32[(++counter * 7 + i * 13) % 32]).join('')}`;
      const link = `${FILE_HOST}/person-requests/t-a/p-thandi/${proof_id}?X-Amz-Expires=900&X-Amz-Signature=fake${++counter}`;
      this.issued.push({ url: link, proof_id, request_type: body.request_type, contentType: body.contentType, fileSize: body.fileSize, fileName: body.fileName });
      return send(200, { url: link, proof_id, expiresIn: 900, headers: { 'Content-Type': body.contentType } });
    }

    if (kind === 'cancel') {
      const id = decodeURIComponent(m[2]!);
      const r = this.requests.find((x) => x.request_id === id);
      if (!/^req_[0-9a-f-]{36}$/.test(id) || !r) return send(404, { error: 'Not found' });
      if (closed) return send(409, { error: 'RECORD_CLOSED' });
      if (r.status !== 'waiting') return send(409, { error: 'NOT_WAITING' });
      r.status = 'cancelled';
      r.decided_at = new Date().toISOString();
      return send(200, { requests: list() });
    }

    // Create, in step A's order.
    if (!body || typeof body !== 'object' || Array.isArray(body)) return send(400, { error: 'BAD_REQUEST' });
    const extra = Object.keys(body).filter((k) => !['request_type', 'value', 'proof_id', 'file_name'].includes(k));
    if (extra.length) return send(400, { error: 'NOT_ALLOWED', fields: extra });
    const type = body.request_type;
    if (!TYPES.includes(type)) return send(400, { problems: { request_type: 'NOT_VALID' } });
    const problems = problemsOf(type, body.value, this.today);
    if (Object.keys(problems).length) return send(400, { problems });
    if (typeof body.proof_id !== 'string' || !/^prf_[a-z2-7]{26}$/.test(body.proof_id) || !this.uploaded.has(body.proof_id)) return send(400, { error: 'PROOF_MISSING' });
    if (closed) return send(409, { error: 'RECORD_CLOSED' });
    const v = body.value ?? {};
    if (type === 'legal_name' && v.first_name?.trim() === this.profile.first_name && v.last_name?.trim() === this.profile.last_name) return send(400, { error: 'SAME_AS_NOW' });
    if (type === 'date_of_birth' && v.date_of_birth === this.profile.date_of_birth) return send(400, { error: 'SAME_AS_NOW' });
    if (this.requests.some((r) => r.request_type === type && r.status === 'waiting')) return send(409, { error: 'REQUEST_OPEN' });
    const digits = (x: unknown) => String(x ?? '').replace(/\s+/g, '');
    const last4 = type === 'bank_account' ? digits(v.account_number).slice(-4) : type === 'id_number' ? digits(v.id_number).slice(-4) : type === 'tax_number' ? digits(v.tax_number).slice(-4) : undefined;
    const made: Mine = {
      request_id: rid(900 + this.of('create').length), request_type: type, status: 'waiting', created_at: this.clock ?? new Date().toISOString(), decided_at: null, effective_from: null,
      reason: null, file_name: typeof body.file_name === 'string' ? body.file_name.slice(0, 200) : null, ...(last4 !== undefined ? { asked_last4: last4 } : {}),
    };
    this.requests.unshift(made);
    return send(201, made);
  }

  /** The file store: a PUT to a link this stand-in handed out, with the type and size the link binds and no sign-in token (S3's CORS rule). */
  private async store(route: Route): Promise<void> {
    const req = route.request();
    const url = new URL(req.url());
    if (req.method() === 'OPTIONS') {
      const asked = (req.headers()['access-control-request-headers'] ?? '').toLowerCase().split(',').map((h) => h.trim()).filter(Boolean);
      if (asked.some((h) => h !== 'content-type')) { this.record('put', route, { preflightRefused: asked }); return route.fulfill({ status: 403, body: '' }); }
      return route.fulfill({ status: 200, headers: S3_CORS, body: '' });
    }
    const buf = req.postDataBuffer() ?? Buffer.alloc(0);
    const call = this.record('put', route, null, buf.length);
    const s3 = (status: number, body = '') => route.fulfill({ status, headers: S3_CORS, body });
    if (req.method() !== 'PUT') return s3(405, '<Error><Code>MethodNotAllowed</Code></Error>');
    const canned = await this.wait('put');
    if (canned === 'offline') return route.abort('connectionrefused');
    if (canned) return s3(canned.status, '<Error><Code>AccessDenied</Code></Error>');
    const link = this.issued.find((l) => l.url === req.url());
    if (!link || url.searchParams.get('X-Amz-Signature') === null) return s3(403, '<Error><Code>SignatureDoesNotMatch</Code></Error>');
    if ((call.headers['content-type'] ?? '') !== link.contentType || buf.length !== link.fileSize) return s3(403, '<Error><Code>SignatureDoesNotMatch</Code></Error>');
    this.uploaded.add(link.proof_id);
    return s3(200);
  }
}
const safe = (s: string | null) => { try { return s ? JSON.parse(s) : null; } catch { return null; } };

/** For pages whose tests do not answer it themselves: GET /v1/me/requests with no requests (My details reads it, NH-373 step C). */
export async function answerNoMyRequests(page: Page | BrowserContext): Promise<void> {
  await page.route((url) => url.origin === API && /^\/v1\/me\/requests\/?$/.test(url.pathname), (route) => route.request().method() === 'OPTIONS'
    ? route.fulfill({ status: 204, headers: cors })
    : route.request().method() === 'GET'
      ? route.fulfill({ status: 200, headers: { ...cors, 'cache-control': 'no-store' }, contentType: 'application/json', body: JSON.stringify({ requests: [] }) })
      : route.fallback());
}
