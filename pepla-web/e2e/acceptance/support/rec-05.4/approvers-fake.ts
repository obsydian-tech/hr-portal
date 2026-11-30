import type { BrowserContext, Route } from '@playwright/test';

/**
 * REC-05.4 (NH-326): a stand-in, in the browser, for the calls the Users and roles screen makes in the no-backend run.
 *
 *   GET <api>/v1/company/modules                         200 { modules: [...] } for the caller's company (as support/chat-03/admin-fake.ts
 *                                                        answers it), 401 with no token
 *   GET <api>/v1/admin/company/offer-approvers           spec rule 3: 200 { people: [...] } for the caller's company, Admin only
 *   PUT <api>/v1/admin/company/offer-approvers/{id}      spec rule 4: body exactly { "approve_offers": boolean }; another company's or an
 *                                                        unknown person 404; a locked tick taken away 409 OLDER_ACCESS; the answer is
 *                                                        the person's line
 *
 * The company is the caller's sign-in (the fake tells people apart by the token's `sub`, assign(email, company)); a query on either route
 * is a 400 (the screen sends none). CORS allows `authorization` and `content-type` only, as the employees API does, so a header the API
 * does not allow is stopped by the browser's preflight. Every call is recorded with its raw body. Nothing here calls AWS or any AI.
 */
export type Company = 'A' | 'B';
export type Line = { id: string; name: string; email: string; roles: string[]; ticks: string[]; approve_offers: boolean; approve_offers_locked: boolean };
export type ApiCall = { method: string; url: URL; rawBody: string | null; sub: string | null; company: Company | null; headers: Record<string, string> };

export const MODULES_PATH = '/v1/company/modules';
export const LIST_PATH = '/v1/admin/company/offer-approvers';

/** How the list read answers. `failOnce` fails the next read with 500, then answers. */
export type ListMode = 'ok' | 'server-error' | 'forbidden' | 'offline' | 'not-json' | 'wrong-shape' | 'hold';
export type WriteMode = 'ok' | 'server-error' | 'conflict' | 'not-found' | 'forbidden' | 'offline' | 'hold';
export type ModulesMode = 'ok' | 'server-error';
/** Text failing answers carry. The page shows none of it. */
export const SERVER_WORDS = ['Internal Server Error', 'Something went wrong', 'OLDER_ACCESS', 'NO_SIGN_IN_ROLE', 'Not found', 'stack trace at adminOfferApprovers'];

const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'GET, PUT, OPTIONS' };
const JWT = /^Bearer eyJ[\w-]+\.eyJ[\w-]+\.[\w-]*$/;

export class ApproversFake {
  readonly calls: ApiCall[] = [];
  listMode: ListMode = 'ok';
  writeMode: WriteMode = 'ok';
  modulesMode: ModulesMode = 'ok';
  /** Fail this many list reads with 500 before answering (Try again). */
  failReads = 0;
  modules: Record<Company, string[]> = { A: ['onboarding', 'recruitment'], B: ['onboarding'] };
  people: Record<Company, Line[]> = { A: [], B: [] };
  private readonly companies = new Map<string, Company>();
  private held: Array<() => void> = [];

  constructor(private readonly appOrigin: string, private readonly subOf: (email: string) => string | undefined) {}

  assign(email: string, company: Company): void { this.companies.set(email.toLowerCase(), company); }
  /** Lets every held call answer. */
  release(): void {
    if (this.listMode === 'hold') this.listMode = 'ok';
    if (this.writeMode === 'hold') this.writeMode = 'ok';
    for (const go of this.held.splice(0)) go();
  }
  reads(): ApiCall[] { return this.calls.filter((c) => c.method === 'GET' && c.url.pathname.endsWith(LIST_PATH)); }
  writes(): ApiCall[] { return this.calls.filter((c) => c.method === 'PUT'); }
  /** Every call to the two new routes (any method, preflights apart). */
  approverCalls(): ApiCall[] { return this.calls.filter((c) => c.url.pathname.includes(LIST_PATH)); }

  async install(context: BrowserContext): Promise<void> {
    await context.route((u) => u.origin !== this.appOrigin && (u.pathname.endsWith(MODULES_PATH) || u.pathname.includes(LIST_PATH)), (r) => this.handle(r));
  }

  private companyOf(sub: string | null): Company | null {
    if (sub) for (const [email, c] of this.companies) if (this.subOf(email) === sub) return c;
    return null;
  }

  private async handle(route: Route): Promise<void> {
    const req = route.request();
    const url = new URL(req.url());
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const headers = req.headers();
    const auth = headers['authorization'] ?? null;
    const claims = auth ? claimsOf(auth) : null;
    const company = this.companyOf(claims?.sub ?? null);
    const call: ApiCall = { method: req.method(), url, rawBody: req.postData() ?? null, sub: claims?.sub ?? null, company, headers };
    if (url.pathname.includes(LIST_PATH)) this.calls.push(call);
    if (!auth || !JWT.test(auth)) return reply(route, 401, { message: 'Unauthorized' });
    if (url.pathname.endsWith(MODULES_PATH)) {
      if (this.modulesMode === 'server-error') return reply(route, 500, { error: 'Internal Server Error' });
      return reply(route, 200, { modules: [...(company ? this.modules[company] : [])].sort() });
    }
    const admin = (claims?.groups ?? []).includes('admin');
    if (!company || !admin || !this.modules[company].includes('recruitment')) return reply(route, 403, { error: 'Forbidden' });
    if (url.search !== '') return reply(route, 400, { error: 'Bad request' });
    const rest = url.pathname.slice(url.pathname.indexOf(LIST_PATH) + LIST_PATH.length);
    if (req.method() === 'GET' && rest === '') return this.list(route, company);
    if (req.method() === 'PUT' && /^\/[^/]+$/.test(rest)) return this.write(route, company, decodeURIComponent(rest.slice(1)), call.rawBody);
    return reply(route, 404, { message: 'Not Found' });
  }

  private async list(route: Route, company: Company): Promise<void> {
    if (this.listMode === 'hold') await new Promise<void>((go) => this.held.push(go));
    if (this.failReads > 0) { this.failReads--; return reply(route, 500, { error: 'Internal Server Error', detail: 'stack trace at adminOfferApprovers' }); }
    switch (this.listMode) {
      case 'offline': return route.abort('internetdisconnected');
      case 'server-error': return reply(route, 500, { error: 'Internal Server Error', detail: 'stack trace at adminOfferApprovers' });
      case 'forbidden': return reply(route, 403, { error: 'Forbidden' });
      case 'not-json': return route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'text/html' }, body: '<!doctype html><title>Naleko</title>' });
      case 'wrong-shape': return reply(route, 200, { people: 'everyone' });
      default: return reply(route, 200, { people: structuredClone(this.people[company]) });
    }
  }

  private async write(route: Route, company: Company, id: string, raw: string | null): Promise<void> {
    if (this.writeMode === 'hold') await new Promise<void>((go) => this.held.push(go));
    switch (this.writeMode) {
      case 'offline': return route.abort('internetdisconnected');
      case 'server-error': return reply(route, 500, { error: 'Something went wrong', detail: 'stack trace at adminOfferApprovers' });
      case 'conflict': return reply(route, 409, { error: 'OLDER_ACCESS' });
      case 'not-found': return reply(route, 404, { error: 'Not found' });
      case 'forbidden': return reply(route, 403, { error: 'Forbidden' });
      default: break;
    }
    let body: unknown;
    try { body = raw === null ? undefined : JSON.parse(raw); } catch { body = undefined; }
    const keys = body && typeof body === 'object' && !Array.isArray(body) ? Object.keys(body as object) : [];
    const want = (body as { approve_offers?: unknown } | undefined)?.approve_offers;
    if (keys.length !== 1 || keys[0] !== 'approve_offers' || typeof want !== 'boolean') return reply(route, 400, { error: 'Bad request' });
    const line = this.people[company].find((p) => p.id === id);
    if (!line) return reply(route, 404, { error: 'Not found' });
    if (!want && line.approve_offers_locked) return reply(route, 409, { error: 'OLDER_ACCESS' });
    if (!line.approve_offers_locked) {
      line.ticks = want ? [...new Set([...line.ticks, 'perm-approve-offers'])] : line.ticks.filter((t) => t !== 'perm-approve-offers');
      line.approve_offers = want;
    }
    return reply(route, 200, structuredClone(line));
  }
}

function reply(route: Route, status: number, body: unknown): Promise<void> {
  return route.fulfill({ status, headers: { ...CORS, 'cache-control': 'private, no-store', 'content-type': 'application/json' }, body: JSON.stringify(body) });
}

function claimsOf(authorization: string): { sub: string | null; groups: string[] } | null {
  try {
    const payload = JSON.parse(Buffer.from(authorization.split('.')[1] ?? '', 'base64url').toString('utf8'));
    return { sub: typeof payload.sub === 'string' ? payload.sub : null, groups: Array.isArray(payload['cognito:groups']) ? payload['cognito:groups'] : [] };
  } catch {
    return null;
  }
}
