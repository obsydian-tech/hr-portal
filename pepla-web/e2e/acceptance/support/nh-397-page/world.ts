import type { BrowserContext, Route } from '@playwright/test';

/**
 * NH-397 (MT-11) step B, lock nh-397-page: the two routes step A built, as stand-ins in the browser for the no-backend run.
 *
 *   GET <api>/v1/admin/company/set-up                   200 { details, logo, colour, people, hr } (five booleans) for the caller's company.
 *                                                       Administrator token only (403 otherwise). A query is a 400 (the page sends none).
 *   GET <api>/v1/admin/company/offer-approvers          200 { people: [...] } for the caller's company, Administrator only, NO module needed.
 *   PUT <api>/v1/admin/company/offer-approvers/{id}     body exactly one key: { "hr": boolean } or { "approve_offers": boolean }.
 *                                                       approve_offers without Recruitment: 403 (as today). hr:false on the only HR person: 409
 *                                                       LAST_HR. hr:true on a person with no sign-in role: 409 NO_SIGN_IN_ROLE. Another
 *                                                       company's or an unknown person: 404. The answer is the person's line.
 *
 * The company is the caller's sign-in (the stand-in tells people apart by the token's `sub`; assign(email, company)). CORS allows
 * `authorization` and `content-type` only, as the employees API does. Every call is recorded with its raw body. Nothing here calls
 * AWS or any AI. All people and companies are invented (never Sunbird Bakery, NH-411).
 */
export type Company = 'A' | 'B';
export type Facts = { details: boolean; logo: boolean; colour: boolean; people: boolean; hr: boolean };
export type Line = { id: string; name: string; email: string; roles: string[]; ticks: string[]; approve_offers: boolean; approve_offers_locked: boolean };
export type Call = { method: string; path: string; search: string; rawBody: string | null; sub: string | null; company: Company | null };

export const SETUP_PATH = '/v1/admin/company/set-up';
export const USERS_PATH = '/v1/admin/company/offer-approvers';
export const NONE: Facts = { details: false, logo: false, colour: false, people: false, hr: false };
export const ALL: Facts = { details: true, logo: true, colour: true, people: true, hr: true };

export type Mode = 'ok' | 'server-error' | 'offline' | 'not-json' | 'wrong-shape' | 'hold';

const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'GET, PUT, OPTIONS' };
const JWT = /^Bearer eyJ[\w-]+\.eyJ[\w-]+\.[\w-]*$/;

function reply(route: Route, status: number, body: unknown): Promise<void> {
  return route.fulfill({ status, headers: { ...CORS, 'cache-control': 'private, no-store', 'content-type': 'application/json' }, body: JSON.stringify(body) }).catch(() => undefined);
}
function claimsOf(authorization: string): { sub: string | null; groups: string[] } | null {
  try {
    const payload = JSON.parse(Buffer.from(authorization.split('.')[1] ?? '', 'base64url').toString('utf8'));
    return { sub: typeof payload.sub === 'string' ? payload.sub : null, groups: Array.isArray(payload['cognito:groups']) ? payload['cognito:groups'] : [] };
  } catch {
    return null;
  }
}

abstract class Base {
  readonly calls: Call[] = [];
  mode: Mode = 'ok';
  /** Fail this many reads with 500 before answering. */
  failReads = 0;
  protected readonly companies = new Map<string, Company>();
  private held: Array<() => void> = [];
  constructor(protected readonly appOrigin: string, protected readonly subOf: (email: string) => string | undefined) {}
  assign(email: string, company: Company): void { this.companies.set(email.toLowerCase(), company); }
  release(): void { if (this.mode === 'hold') this.mode = 'ok'; for (const go of this.held.splice(0)) go(); }
  protected companyOf(sub: string | null): Company | null {
    if (sub) for (const [email, c] of this.companies) if (this.subOf(email) === sub) return c;
    return null;
  }
  protected async hold(): Promise<void> { if (this.mode === 'hold') await new Promise<void>((go) => this.held.push(go)); }
  protected async failing(route: Route): Promise<boolean> {
    if (this.failReads > 0) { this.failReads--; await reply(route, 500, { error: 'Internal Server Error', detail: 'stack trace at companySetUp' }); return true; }
    if (this.mode === 'offline') { await route.abort('internetdisconnected'); return true; }
    if (this.mode === 'server-error') { await reply(route, 500, { error: 'Internal Server Error', detail: 'stack trace at companySetUp' }); return true; }
    if (this.mode === 'not-json') { await route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'text/html' }, body: '<!doctype html><title>Naleko</title>' }); return true; }
    return false;
  }
}

/** The set-up read. `facts` is each company's answer; a test changes it to show a step done. */
export class SetUpFake extends Base {
  facts: Record<Company, Facts> = { A: { ...NONE }, B: { ...NONE } };
  reads(): Call[] { return this.calls.filter((c) => c.method === 'GET'); }
  async install(context: BrowserContext): Promise<void> {
    await context.route((u) => u.origin !== this.appOrigin && u.pathname.endsWith(SETUP_PATH), (r) => this.handle(r));
  }
  private async handle(route: Route): Promise<void> {
    const req = route.request();
    const url = new URL(req.url());
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const auth = req.headers()['authorization'] ?? null;
    const claims = auth ? claimsOf(auth) : null;
    const company = this.companyOf(claims?.sub ?? null);
    this.calls.push({ method: req.method(), path: url.pathname, search: url.search, rawBody: req.postData() ?? null, sub: claims?.sub ?? null, company });
    if (!auth || !JWT.test(auth)) return reply(route, 401, { message: 'Unauthorized' });
    if (!company || !(claims?.groups ?? []).includes('admin')) return reply(route, 403, { error: 'Forbidden' });
    if (url.search !== '' || req.method() !== 'GET') return reply(route, 400, { error: 'Bad request' });
    await this.hold();
    if (await this.failing(route)) return;
    if (this.mode === 'wrong-shape') return reply(route, 200, { details: 'yes', logo: 1 });
    return reply(route, 200, { ...this.facts[company] });
  }
}

/** Users and roles. `people` is each company's list; `modules` says which company has Recruitment (for the tick). */
export class UsersFake extends Base {
  people: Record<Company, Line[]> = { A: [], B: [] };
  /** Which modules each company has (only Recruitment matters here). Set it from the modules stand-in's answers. */
  hasRecruitment: (company: Company) => boolean = () => false;
  /** Answers the next write with this status and body (once). */
  nextWrite: { status: number; body: unknown } | null = null;
  reads(): Call[] { return this.calls.filter((c) => c.method === 'GET'); }
  writes(): Call[] { return this.calls.filter((c) => c.method === 'PUT'); }
  async install(context: BrowserContext): Promise<void> {
    await context.route((u) => u.origin !== this.appOrigin && u.pathname.includes(USERS_PATH), (r) => this.handle(r));
  }
  private async handle(route: Route): Promise<void> {
    const req = route.request();
    const url = new URL(req.url());
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const auth = req.headers()['authorization'] ?? null;
    const claims = auth ? claimsOf(auth) : null;
    const company = this.companyOf(claims?.sub ?? null);
    const raw = req.postData() ?? null;
    this.calls.push({ method: req.method(), path: url.pathname, search: url.search, rawBody: raw, sub: claims?.sub ?? null, company });
    if (!auth || !JWT.test(auth)) return reply(route, 401, { message: 'Unauthorized' });
    if (!company || !(claims?.groups ?? []).includes('admin')) return reply(route, 403, { error: 'Forbidden' });
    if (url.search !== '') return reply(route, 400, { error: 'Bad request' });
    const rest = url.pathname.slice(url.pathname.indexOf(USERS_PATH) + USERS_PATH.length);
    await this.hold();
    if (req.method() === 'GET' && rest === '') {
      if (await this.failing(route)) return;
      return reply(route, 200, { people: structuredClone(this.people[company]) });
    }
    if (req.method() === 'PUT' && /^\/[^/]+$/.test(rest)) {
      if (this.nextWrite) { const w = this.nextWrite; this.nextWrite = null; return reply(route, w.status, w.body); }
      return this.write(route, company, decodeURIComponent(rest.slice(1)), raw, claims?.sub ?? null);
    }
    return reply(route, 404, { message: 'Not Found' });
  }
  private write(route: Route, company: Company, id: string, raw: string | null, _sub: string | null): Promise<void> {
    let body: unknown;
    try { body = raw === null ? undefined : JSON.parse(raw); } catch { body = undefined; }
    const keys = body && typeof body === 'object' && !Array.isArray(body) ? Object.keys(body as object) : [];
    if (keys.length !== 1 || !['hr', 'approve_offers'].includes(keys[0]!) || typeof (body as Record<string, unknown>)[keys[0]!] !== 'boolean') return reply(route, 400, { error: 'Bad request' });
    const key = keys[0] as 'hr' | 'approve_offers';
    const want = (body as Record<string, boolean>)[key]!;
    const line = this.people[company].find((p) => p.id === id);
    if (!line) return reply(route, 404, { error: 'Not found' });
    if (key === 'approve_offers') {
      if (!this.hasRecruitment(company)) return reply(route, 403, { error: 'Module not enabled' });
      line.ticks = want ? [...new Set([...line.ticks, 'perm-approve-offers'])] : line.ticks.filter((t) => t !== 'perm-approve-offers');
      line.approve_offers = want;
      return reply(route, 200, structuredClone(line));
    }
    const isHr = line.roles.includes('hr_staff');
    if (want && !line.roles.length) return reply(route, 409, { error: 'NO_SIGN_IN_ROLE' });
    if (!want && isHr && this.people[company].filter((p) => p.roles.includes('hr_staff')).length === 1) return reply(route, 409, { error: 'LAST_HR' });
    if (want && !isHr) line.roles = [...line.roles, 'hr_staff'];
    if (!want && isHr) line.roles = line.roles.filter((r) => r !== 'hr_staff');
    return reply(route, 200, structuredClone(line));
  }
}

/** The words (spec NH-397 section 7; rule 7a for screen text: the recommended option taken and logged). */
export const W = {
  heading: (company: string) => `Set up ${company}`, // W-397.1
  hrLine: 'You can open People now: you also have HR access.', // W-397.2
  list: 'Company set-up', // W-397.3
  count: (done: number, total: number) => (done === total ? `All ${total} ready` : `${done} of ${total} ready`), // W-397.4
  rows: ['Set your password', 'Company details', 'Logo and colour', 'Invite your team', 'Give someone HR access'], // W-397.5, W-397.6
  start: 'Start', // W-397.7
  invite: 'Invite', // W-397.7
  done: 'Done', // W-397.8
  modules: 'Modules', // W-397.9
  contact: 'We switch modules on after a call with you. To ask for more, contact us.', // W-397.9
  onlyHeading: 'You have Employee Records', // W-397.10
  onlyLine: 'We will call you to talk about switching on more.', // W-397.11
  hide: 'Hide this list', // W-397.12 (wording owed, recommended taken)
  lastHr: 'Give someone else HR access first.', // W-397.13 (wording owed, recommended taken)
  loadFail: 'We could not load your set-up list. Try again.', // W-397.14 (wording owed, recommended taken)
  none: 'No one yet', // W-397.15 (wording owed, recommended taken)
  menuSetUp: 'Set-up', // W-397.16
  menuRequests: 'Change requests', // W-397.16
  extra: 'Extra access', // W-397.17
  hrBox: 'HR', // W-397.17
  saved: 'Saved.',
  saveFail: 'We could not save your change. Try again.',
};
export const ROW_GO = ['', '/admin/company', '/admin/logo-and-colour', '/hr/people', '/admin/users'];
