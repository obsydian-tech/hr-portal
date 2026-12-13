import type { BrowserContext, Route } from '@playwright/test';

/**
 * NH-388 (MT-02) step A: a stand-in for GET <employees API>/v1/company, the "my company" read, for the no-backend run.
 *
 * It answers in the browser the way the spec fixes the route (specs/NH-388.md step A items 1 to 3):
 *
 *   200 { "name": "...", "paused": false }   the caller's company card; nothing else in the body
 *   403 { "error": "Forbidden" }             a token with no company (not used by the app tests)
 *   401 { "message": "Unauthorized" }        no valid sign-in (the API authorizer)
 *   headers: CORS as the other fakes, and Cache-Control: private, no-store
 *
 * Who is in which company is told with `assign(email, company)`; the call tells people apart by the `sub` in its token (a person
 * nobody assigned is in company A), exactly as support/mod-02/modules-fake.ts does. Only the path /v1/company is answered (never
 * /v1/company/modules, which ModulesFake answers). Every call is recorded with the company it was for and when it came.
 * Nothing here calls AWS or any AI service.
 */

export type Company = 'A' | 'B';

/** The sample names (cards/nh-388.md T-388.1). Neither is the name the start page answer carries (ME_COMPANY "Mokoena Logistics"). */
export const NAMES: Record<Company, string> = {
  A: 'Kestrel Freight (Pty) Ltd',
  B: 'Umoya Water Co',
};
/** 60 characters (AC-A14). */
export const LONG_NAME = 'Kestrel Freight and Cold Chain Logistics of the Western Cape';

/**
 * ok        the caller's company
 * hold      waits for release(), then answers as `ok`
 * fail      500 { "error": "Something went wrong" }
 * not-found 404 { "error": "Not found" }
 * offline   the network is down
 */
export type CompanyMode = 'ok' | 'hold' | 'fail' | 'not-found' | 'offline';

export type CompanyCall = { method: string; url: URL; sub: string | null; company: Company | null; at: number; pageUrl: string };

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, content-type, idempotency-key',
  'access-control-allow-methods': 'GET, OPTIONS',
};
const JWT = /^Bearer eyJ[\w-]+\.eyJ[\w-]+\.[\w-]*$/;

/** The "my company" read, and nothing under it. */
export const isCompanyCall = (url: URL): boolean => /\/v1\/company\/?$/.test(url.pathname);

export class CompanyFake {
  readonly calls: CompanyCall[] = [];
  mode: CompanyMode = 'ok';
  /** Each company's answer; a test changes one to show a long name or a paused company. */
  answers: Record<Company, { name: string; paused: boolean }> = { A: { name: NAMES.A, paused: false }, B: { name: NAMES.B, paused: false } };
  private readonly companies = new Map<string, Company>();
  private held: Array<() => void> = [];

  constructor(private readonly subOf: (email: string) => string | undefined) {}

  assign(email: string, company: Company): void {
    this.companies.set(email.toLowerCase(), company);
  }

  /** The GET calls that carried a sign-in token. */
  gets(): CompanyCall[] {
    return this.calls.filter((c) => c.method === 'GET');
  }

  /** Lets every held call answer. */
  release(): void {
    if (this.mode === 'hold') this.mode = 'ok';
    for (const go of this.held.splice(0)) go();
  }

  async install(context: BrowserContext): Promise<void> {
    await context.route((url) => isCompanyCall(url), (route) => this.answer(route));
  }

  private companyOfSub(sub: string | null): Company {
    if (sub) for (const [email, company] of this.companies) if (this.subOf(email) === sub) return company;
    return 'A';
  }

  private async answer(route: Route): Promise<void> {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const authorization = request.headers()['authorization'] ?? null;
    const sub = authorization ? subOfBearer(authorization) : null;
    const company = sub ? this.companyOfSub(sub) : null;
    let pageUrl = '';
    try { pageUrl = request.frame().url(); } catch { /* no frame */ }
    this.calls.push({ method: request.method(), url, sub, company, at: Date.now(), pageUrl });
    if (this.mode === 'hold') await new Promise<void>((go) => this.held.push(go));
    if (this.mode === 'offline') return route.abort('internetdisconnected');
    if (!authorization || !JWT.test(authorization)) return reply(route, 401, { message: 'Unauthorized' });
    if (request.method() !== 'GET') return reply(route, 404, { message: 'Not Found' });
    if (this.mode === 'fail') return reply(route, 500, { error: 'Something went wrong' });
    if (this.mode === 'not-found') return reply(route, 404, { error: 'Not found' });
    return reply(route, 200, { ...this.answers[company ?? 'A'] });
  }
}

function reply(route: Route, status: number, body: unknown): Promise<void> {
  return route.fulfill({ status, headers: { ...CORS, 'cache-control': 'private, no-store', 'content-type': 'application/json' }, body: JSON.stringify(body) }).catch(() => undefined);
}

function subOfBearer(authorization: string): string | null {
  try {
    const payload = JSON.parse(Buffer.from(authorization.split('.')[1] ?? '', 'base64url').toString('utf8'));
    return typeof payload.sub === 'string' ? payload.sub : null;
  } catch {
    return null;
  }
}
