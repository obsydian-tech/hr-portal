import { createHash, randomBytes } from 'node:crypto';
import type { BrowserContext, Locator, Page, Route } from '@playwright/test';
import { ON_DEV } from '../fixtures';
import { COMPANY_ID, WHO, requestProblems, type Call, type Cand, type Co, type HireFake, type Who } from '../rec-ui/harness';
import { hiredRecords, employeePath } from '../rec-ui-02/hired';
import { AW, NOT_BUILT } from './words';
import type { RecordFake } from '../rec-ui-02/record';
import { CAND, NAMES, O, P, offerWorld, knowEveryone, test as tabTest, expect, type StateKey } from '../rec-ui-02/offer-tab';
import { W, isRecruiter, main, stateCard, type Offer, type OffersFake } from '../rec-ui-04/offers-fake';

/**
 * REC-UI-04 step B · Record Accepted, and the candidate moves to Hired (Jira NH-230, epic NH-223, red). Lock acceptance-lock/rec-ui-04.1,
 * with child lock acceptance-lock/rec-ui-04.5 (rec-ui-04.spec.ts AC-8), one commit. Spec: onboarding-cards/specs/REC-UI-04.md (step B,
 * rules 1 to 12, AC-1 to AC-13), its checks NH-230B-spec-check.md and -r2.md. Notes and the test writer's choices: ../../cards/rec-ui-04.1.md.
 *
 * The record fake (support/rec-ui-02/record.ts) and REC-UI-04's offers fake (support/rec-ui-04/offers-fake.ts) run together, as
 * support/rec-ui-02/offer-tab.ts puts them; neither file moves. The locked offers fake refuses every Accepted answer (400 signed_key)
 * and hands out an upload link to a host that does not exist. This file answers, for its own tests only:
 *  - `POST /v1/offers/{id}/signed-upload` and `POST /v1/offers/{id}/answer` with `answer: 'ACCEPTED'`, as
 *    lambda/shared/recruitment-actions/offers.mjs does (456-465, 413-438, 551-627 at 2aa22a5): Recruiter only, Recruitment on, the
 *    caller's company only (404 otherwise), Sent only (409 NOT_SENT), the PDF/JPEG/PNG and 1 byte to 10 MB rules, a key under
 *    `recruitment/{company}/offers/{offer}/` that this file issued and whose upload finished (400 INVALID_SIGNED_KEY otherwise), the
 *    rehire stop (409 EMAIL_IS_EMPLOYEE), a repeat on an accepted offer answers the stored offer, an Idempotency-Key answers the
 *    same again. Declined and Withdrawn answers, and every preflight, still go to the locked fake.
 *  - the presigned PUT, on its own upload host: it succeeds only for the exact issued address, with the signed content type and
 *    length, and without an Authorization header (S3 refuses a request that carries both a signature in the address and one in a
 *    header).
 *  - the one-offer answer gains `employee_id` on an Accepted offer that has one (the `shape` of offers.mjs at 97-114), by wrapping
 *    the fake's `shape` the way support/rec-ui-02/hired.ts wraps the record's `recordOf`.
 * After an accept the candidate is Hired in the harness world and the record answers the new `employee_id`, as the server's one
 * transaction leaves it. Every request of this file's routes is checked against api/openapi.yaml.
 * Nothing here calls Bedrock or any paid AI.
 */

export { expect, CAND, O, P, NAMES };

export { AW, NOT_BUILT };

// ---------------------------------------------------------------- the offer the tests accept
/** Kagiso Molefe's Sent offer (Senior accountant, Finance, start 1 Dec 2026, page time 19 Nov 2026). */
export const SENT = { offer: O.sent, candidate: CAND.sent, name: NAMES.sent, role: 'Senior accountant', start: '2026-12-01', email: 'kagiso.molefe@example.org' } as const;
export const MAX_FILE = 10 * 1024 * 1024;
export const UPLOAD_HOST = 'offer-uploads-test.s3.af-south-1.amazonaws.com';
const ALLOWED = ['application/pdf', 'image/jpeg', 'image/png'];
const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const ulid = () => [...randomBytes(26)].map((b) => CROCKFORD[b % 32]).join('');

// ---------------------------------------------------------------- files
export type FileIn = { name: string; mimeType: string; buffer: Buffer };
/** A small real-looking PDF of `size` bytes. */
export function pdf(name = 'Signed offer - Kagiso Molefe.pdf', size = 4096, mimeType = 'application/pdf'): FileIn {
  const head = Buffer.from('%PDF-1.4\n% signed offer\n');
  const tail = Buffer.from('\n%%EOF\n');
  return { name, mimeType, buffer: Buffer.concat([head, Buffer.alloc(Math.max(0, size - head.length - tail.length), 32), tail]) };
}
export const jpeg = (name = 'signed-offer.jpg', size = 3000): FileIn => ({ name, mimeType: 'image/jpeg', buffer: Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(size - 6, 7), Buffer.from([0xff, 0xd9])]) });
export const docx = (): FileIn => ({ name: 'Signed offer.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer: Buffer.concat([Buffer.from('PK\u0003\u0004'), Buffer.alloc(2000, 1)]) });

// ---------------------------------------------------------------- the fake of the accept
type Issued = { key: string; url: string; offer: string; type: string; size: number; company: Co; done: boolean };
export type PutCall = { seq: number; method: string; url: string; headers: Record<string, string>; size: number; status: number };
export type AcceptRefusal = { what: 'upload' | 'put' | 'answer' | 'oneRead'; status?: number; body?: unknown; abort?: boolean; hold?: boolean; once?: boolean };

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, content-type, idempotency-key',
  'access-control-allow-methods': 'GET, POST, PATCH, OPTIONS',
};
const S3_CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'PUT, GET, HEAD' };
const JWT = /^Bearer eyJ[\w-]+\.eyJ[\w-]+\.[\w-]*$/;
const ACTION = /\/v1\/offers\/([^/]+)\/(signed-upload|answer)$/;
const subOfToken = (authorization: string): string | null => {
  try {
    const payload = JSON.parse(Buffer.from(authorization.split('.')[1] ?? '', 'base64url').toString('utf8'));
    return typeof payload.sub === 'string' ? payload.sub : null;
  } catch {
    return null;
  }
};

export class AcceptFake {
  /** Every signed-upload and Accepted answer this file answered (no preflights). */
  readonly calls: Call[] = [];
  /** Every request to the upload host but preflights. */
  readonly puts: PutCall[] = [];
  readonly contractErrors: string[] = [];
  /** offer_id to the employee its accept made. */
  readonly employees = new Map<string, string>();
  /** Offers whose candidate's address already belongs to an employee of the company (409 EMAIL_IS_EMPLOYEE). */
  readonly rehire = new Set<string>();
  private readonly issued: Issued[] = [];
  private readonly refusals: AcceptRefusal[] = [];
  private readonly held: Array<() => void> = [];
  private readonly keyed = new Map<string, [number, unknown]>();
  private readonly hired: { set: (id: string, x: { employee_id?: string | null }) => void };
  private seq = 0;
  private made = 0;

  constructor(
    private readonly offers: OffersFake, private readonly hire: HireFake, record: RecordFake,
    private readonly subOf: (email: string) => string | undefined, private readonly modulesOf: (co: Co) => string[], private readonly people: Who[],
  ) {
    this.hired = hiredRecords(record);
    const shape = offers.shape.bind(offers);
    offers.shape = (o: Offer, who: Who, reveal = false) => {
      const out = shape(o, who, reveal);
      const eid = this.employees.get(o.offer_id);
      if (o.state === 'ACCEPTED' && eid) out['employee_id'] = eid;
      return out;
    };
  }

  /** The accepted offer `id` carries this employee id in every later read (AC-5 reload, AC-7). */
  giveEmployee(offerId: string, employeeId: string): void { this.employees.set(offerId, employeeId); }
  refuse(r: AcceptRefusal): void { this.refusals.push({ once: true, ...r }); }
  release(): void { for (const go of this.held.splice(0)) go(); }
  get heldCount(): number { return this.held.length; }
  uploads(): Call[] { return this.calls.filter((c) => c.path.endsWith('/signed-upload')); }
  answers(): Call[] { return this.calls.filter((c) => c.path.endsWith('/answer')); }
  /** The key and address of the last link this file handed out. */
  lastIssued(): Issued | undefined { return this.issued.at(-1); }

  async install(context: BrowserContext): Promise<void> {
    await context.route((url) => ACTION.test(url.pathname), (route) => this.handle(route));
    await context.route((url) => url.host === UPLOAD_HOST, (route) => this.handlePut(route));
  }

  private who(authorization: string | null): Who | null {
    if (!authorization || !JWT.test(authorization)) return null;
    const sub = subOfToken(authorization);
    return this.people.find((p) => sub && this.subOf(p.email) === sub) ?? null;
  }

  private async refusal(what: AcceptRefusal['what'], route: Route, call: { status: number }, send: (s: number, b: unknown) => Promise<void>): Promise<boolean> {
    const r = this.refusals.find((x) => x.what === what);
    if (!r) return false;
    if (r.once) this.refusals.splice(this.refusals.indexOf(r), 1);
    if (r.hold) await new Promise<void>((go) => this.held.push(go));
    if (r.abort) { call.status = -1; await route.abort('internetdisconnected'); return true; }
    if (r.hold && !r.status) return false;
    await send(r.status ?? 500, r.body ?? { error: 'Internal Server Error' });
    return true;
  }

  private async handle(route: Route): Promise<void> {
    const request = route.request();
    if (request.method() !== 'POST') return route.fallback();
    const url = new URL(request.url());
    const m = ACTION.exec(url.pathname)!;
    const action = m[2]!;
    let body: unknown = null;
    try { body = request.postData() ? JSON.parse(request.postData()!) : null; } catch { body = request.postData(); }
    const b = (body && typeof body === 'object' && !Array.isArray(body) ? body : {}) as Record<string, unknown>;
    if (action === 'answer' && b['answer'] !== 'ACCEPTED') return route.fallback();
    const authorization = request.headers()['authorization'] ?? null;
    const who = this.who(authorization);
    const call: Call = {
      seq: ++this.seq, method: 'POST', path: url.pathname, query: Object.fromEntries(url.searchParams), idempotencyKey: request.headers()['idempotency-key'] ?? null,
      body, authorization, email: who?.email ?? null, company: who?.company ?? null,
      raw: `POST ${url.pathname}${url.search}\n${JSON.stringify(request.headers())}\n${request.postData() ?? ''}`, status: 0,
    };
    this.calls.push(call);
    const send = (status: number, answer: unknown) => { call.status = status; return route.fulfill({ status, headers: { ...CORS, 'cache-control': 'private, no-store', 'content-type': 'application/json' }, body: JSON.stringify(answer) }); };
    if (await this.refusal(action === 'answer' ? 'answer' : 'upload', route, call, send)) return;
    if (!authorization || !JWT.test(authorization)) return send(401, { message: 'Unauthorized' });
    if (!who) return send(403, { error: 'Forbidden' });
    const wrong = requestProblems('POST', url.pathname, call.query);
    if (wrong.length) { this.contractErrors.push(...wrong); return send(404, { message: 'Not Found' }); }
    const [status, answer] = action === 'answer' ? this.accept(call, who, b) : this.link(who, decodeURIComponent(m[1]!), b);
    return send(status, answer);
  }

  private offerOf(id: string, who: Who): Offer | undefined { return this.offers.offers.find((o) => o.offer_id === id && o.company === who.company); }

  /** POST /v1/offers/{id}/signed-upload (offers.mjs 456-465). */
  private link(who: Who, id: string, b: Record<string, unknown>): [number, unknown] {
    if (!isRecruiter(who) || !this.modulesOf(who.company).includes('recruitment')) return [403, { error: 'Forbidden' }];
    const o = this.offerOf(id, who);
    if (!o) return [404, { error: 'Not found', code: 'NOT_FOUND' }];
    if (o.state !== 'SENT') return [409, { error: 'Conflict', code: 'NOT_SENT' }];
    const bad = (field: string): [number, unknown] => [400, { error: 'Bad request', code: 'INVALID_FIELD', field }];
    const name = b['file_name'], type = b['content_type'], size = b['file_size'];
    if (typeof name !== 'string' || name === '' || name.length > 255) return bad('file_name');
    if (typeof type !== 'string' || !ALLOWED.includes(type)) return bad('content_type');
    if (!Number.isInteger(size) || (size as number) < 1 || (size as number) > MAX_FILE) return bad('file_size');
    const key = `recruitment/${COMPANY_ID[who.company]}/offers/${o.offer_id}/${ulid()}`;
    const sig = createHash('sha256').update(`${key}|${type}|${size}`).digest('hex');
    const url = `https://${UPLOAD_HOST}/${key}?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=ASIAEXAMPLE%2F20261119%2Faf-south-1%2Fs3%2Faws4_request&X-Amz-Date=20261119T080000Z&X-Amz-Expires=900&X-Amz-SignedHeaders=content-length%3Bcontent-type%3Bhost&X-Amz-Signature=${sig}`;
    this.issued.push({ key, url, offer: o.offer_id, type, size: size as number, company: who.company, done: false });
    return [200, { upload_url: url, signed_key: key }];
  }

  /** POST /v1/offers/{id}/answer with ACCEPTED (offers.mjs 413-438, 551-627). */
  private accept(call: Call, who: Who, b: Record<string, unknown>): [number, unknown] {
    if (!isRecruiter(who) || !this.modulesOf(who.company).includes('recruitment')) return [403, { error: 'Forbidden' }];
    const id = decodeURIComponent(ACTION.exec(call.path)![1]!);
    const o = this.offerOf(id, who);
    if (!o) return [404, { error: 'Not found', code: 'NOT_FOUND' }];
    const memo = call.idempotencyKey ? `${who.company}|${who.email}|${o.offer_id}|${call.idempotencyKey}` : null;
    const seen = memo ? this.keyed.get(memo) : undefined;
    if (seen) return seen;
    const remember = (r: [number, unknown]): [number, unknown] => { if (memo) this.keyed.set(memo, r); return r; };
    if (o.state === 'ACCEPTED' && this.employees.get(o.offer_id)) return [200, this.offers.shape(o, who)];
    if (o.state !== 'SENT') return remember([409, { error: 'Conflict', code: 'NOT_SENT' }]);
    if (typeof b['signed_key'] !== 'string') return remember([400, { error: 'Bad request', code: 'INVALID_FIELD', field: 'signed_key' }]);
    if (typeof b['confirmed_start_date'] !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(b['confirmed_start_date']) || Number.isNaN(Date.parse(b['confirmed_start_date']))) {
      return remember([400, { error: 'Bad request', code: 'INVALID_FIELD', field: 'confirmed_start_date' }]);
    }
    const key = b['signed_key'];
    const prefix = `recruitment/${COMPANY_ID[who.company]}/offers/${o.offer_id}/`;
    const stored = this.issued.find((x) => x.key === key && x.done);
    if (!key.startsWith(prefix) || !ULID.test(key.slice(prefix.length)) || !stored) return remember([400, { error: 'Bad request', code: 'INVALID_SIGNED_KEY' }]);
    if (this.rehire.has(o.offer_id)) return remember([409, { error: 'Conflict', code: 'EMAIL_IS_EMPLOYEE' }]);
    const at = new Date(this.hire.world.now).toISOString();
    const eid = `5f0c2a1e-7b3d-5e4f-9a8b-${String(++this.made).padStart(12, '0')}`;
    o.history.push({ from: 'SENT', to: 'ACCEPTED', by_kind: 'person', by_name: who.full, at });
    Object.assign(o, { state: 'ACCEPTED', version: o.version + 1, answered_at: at });
    this.employees.set(o.offer_id, eid);
    const c = this.hire.world.cands.find((x: Cand) => x.id === o.candidate_id);
    if (c) c.stage = 'HIRED';
    this.hired.set(o.candidate_id, { employee_id: eid });
    return remember([200, this.offers.shape(o, who)]);
  }

  /** The presigned PUT (and its preflight) on the upload host. */
  private async handlePut(route: Route): Promise<void> {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 200, headers: S3_CORS });
    const headers = request.headers();
    const data = request.postDataBuffer();
    const put: PutCall = { seq: ++this.seq, method: request.method(), url: request.url(), headers, size: data?.length ?? 0, status: 0 };
    this.puts.push(put);
    const send = (status: number, text = '') => { put.status = status; return route.fulfill({ status, headers: S3_CORS, body: text }); };
    if (await this.refusal('put', route, put, (s) => send(s, '<Error><Code>InternalError</Code></Error>'))) return;
    const it = this.issued.find((x) => x.url === request.url());
    const denied = '<Error><Code>SignatureDoesNotMatch</Code></Error>';
    if (request.method() !== 'PUT' || !it) return send(403, denied);
    if (headers['authorization']) return send(400, '<Error><Code>InvalidArgument</Code><Message>Only one auth mechanism allowed</Message></Error>');
    if ((headers['content-type'] ?? '') !== it.type || put.size !== it.size) return send(403, denied);
    it.done = true;
    return send(200);
  }
}

// ---------------------------------------------------------------- the fixture
type Fx = { accept: AcceptFake | null };
export const test = tabTest.extend<Fx>({
  accept: [
    async ({ context, cognito, modules, hire, record, offers }, use) => {
      if (ON_DEV) return use(null);
      const people = [...Object.values(P), ...Object.values(WHO)];
      const fake = new AcceptFake(offers!, hire!, record!, (email) => cognito!.subOf(email), (co) => (modules as { answers: Record<Co, string[]> }).answers[co], people);
      await fake.install(context);
      await use(fake);
      expect(fake.contractErrors, 'every signed-upload and answer request matches api/openapi.yaml (REC-14 rule 17)').toEqual([]);
    },
    { auto: true },
  ],
});

/**
 * The world every no-backend test starts in: the offers fake's candidates on the record fake (offerWorld), every person known to the
 * record fake, and Kagiso Molefe's record carrying a real-looking address (the rehire line names it).
 */
export function acceptWorld(hire: HireFake, record: RecordFake): Record<StateKey | 'fresh' | 'interview', Cand> {
  knowEveryone(record);
  const w = offerWorld(hire, record);
  record.set(SENT.candidate, { email: SENT.email });
  return w;
}

// ---------------------------------------------------------------- page helpers
/** The open drawer or dialog over the page (the design system draws a drawer as role="dialog"). */
export const drawer = (page: Page): Locator =>
  page.locator('[role="dialog"], [role="alertdialog"]').filter({ visible: true }).filter({ has: page.getByRole('heading', { name: AW.recordAnswer, exact: true }) }).first();
export const btn = (scope: Page | Locator, name: string): Locator => scope.getByRole('button', { name, exact: true });
/** The choices of the drawer, by their labels, in order. */
export async function choices(d: Locator): Promise<string[]> {
  return d.getByRole('radio').evaluateAll((rs) => rs.map((r) => ((r as HTMLInputElement).labels?.[0]?.textContent ?? r.getAttribute('aria-label') ?? '').replace(/\s+/g, ' ').trim()));
}
export async function pick(d: Locator, label: string): Promise<void> {
  await d.getByRole('radio', { name: label, exact: true }).dispatchEvent('click');
}
export const dateField = (d: Locator): Locator => d.getByLabel(AW.startDate, { exact: false }).first();
export const fileInput = (d: Locator): Locator => d.locator('input[type="file"]').first();
export const confirmBtn = (d: Locator): Locator => btn(d, AW.confirm);
/**
 * Puts a file whose browser type is really empty into the drawer's file input (Playwright's setInputFiles fills the
 * type in from the name, so an empty mimeType does not stay empty). Returns the type the browser saw.
 */
export async function setUntypedFile(d: Locator, file: FileIn): Promise<string> {
  return fileInput(d).evaluate((el, f) => {
    const input = el as HTMLInputElement;
    const bytes = Uint8Array.from(atob(f.b64), (ch) => ch.charCodeAt(0));
    const made = new File([bytes], f.name, { type: '' });
    const dt = new DataTransfer();
    dt.items.add(made);
    input.files = dt.files;
    const seen = input.files?.[0]?.type ?? 'no file';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return seen;
  }, { name: file.name, b64: file.buffer.toString('base64') });
}
/** The offer's start date as the field holds it: 2026-12-01 in a date input, "1 Dec 2026" in a text field. */
export async function dateValue(d: Locator): Promise<string> { return dateField(d).inputValue(); }
export const isDay = (v: string, isoDay: string, word: string) => v === isoDay || v === word;
/** The drawer's text, one space between words. */
export async function textOf(scope: Locator): Promise<string> { return (await scope.innerText()).replace(/[\s  ]+/g, ' ').trim(); }
/** Opens Record answer from the state card and returns the drawer. */
export async function openDrawer(page: Page, scope: Locator = stateCard(page)): Promise<Locator> {
  await btn(scope, W.recordAnswer).click();
  const d = drawer(page);
  await expect(d).toBeVisible();
  return d;
}
/** Picks Accepted and uploads `file`, then waits until the upload has finished (Confirm acceptance on). */
export async function readyToConfirm(page: Page, accept: AcceptFake, d: Locator, file: FileIn = pdf()): Promise<void> {
  await pick(d, AW.accepted);
  await fileInput(d).setInputFiles(file);
  await expect.poll(() => accept.puts.filter((p) => p.status === 200).length, { message: 'the signed copy is uploaded' }).toBeGreaterThan(0);
  await expect(confirmBtn(d)).toBeEnabled();
}
/** The Hired blocks in a scope: success section messages titled "Employee record created". */
export const blocks = (scope: Locator): Locator =>
  scope.locator('.pp-section-message').filter({ has: scope.page().locator('.pp-section-message__title').getByText(AW.blockTitle, { exact: true }) });
export const block = (page: Page): Locator => blocks(main(page));
export { employeePath, main, stateCard, W };
/** True when a request (path, query, headers or body) holds a company id, A's or B's. */
export const holdsCompany = (raw: string): boolean => Object.values(COMPANY_ID).some((id) => raw.includes(id));
