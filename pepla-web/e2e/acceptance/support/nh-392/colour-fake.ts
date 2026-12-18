import type { BrowserContext, Route } from '@playwright/test';
import { FIELDS, type Card as BaseCard, type Company, type Details, type HistoryLine } from '../nh-391-page/details-fake';
import { NAMES } from '../nh-388/company-fake';
import { SHADES, type Shades } from './shades';

/**
 * NH-392 (MT-06): one stand-in for the three routes the company colour touches, for the no-backend run.
 *
 *   GET   <employees API>/v1/company                  200 { name, paused, colour?: { use, light, dark } }   ("my company")
 *   GET   <employees API>/v1/admin/company/details    200 { details, version, colour?: { hex, use, light, dark }, history }
 *   PATCH <employees API>/v1/admin/company/details    200 the same | 400 | 403 | 409 { error: 'CHANGED', latest } | 500
 *
 * The company is the caller's sign-in (assign), never anything in the request. A save takes exactly { version, colour } with `colour`
 * null, '' or six hex characters; any other key is refused 400 NOT_ALLOWED (so the app can never send a verdict or shades); the verdict
 * and shades are the server's, from SHADES. A colour change bumps the version and adds one DETAILS history line `{ field: 'colour' }`.
 * Reads and saves are counted and can be held back. Nothing here calls AWS or any AI service.
 */
export type { Company };
export type Card = BaseCard & { colour: string | null };
export type Mode = 'ok' | 'fail' | 'hold' | 'offline';
export type Call = { method: string; path: string; sub: string | null; company: Company | null; rawBody: string | null; groups: string[]; status?: number };

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, content-type, idempotency-key',
  'access-control-allow-methods': 'GET, OPTIONS, PATCH, POST, PUT',
};
const JWT = /^Bearer eyJ[\w-]+\.eyJ[\w-]+\.[\w-]*$/;
const ADMIN = ['admin', 'naleko-talentflow-admin', 'TalentFlowAdmin'];
export const DETAILS = '/v1/admin/company/details';
const isDetails = (url: URL) => url.pathname.endsWith(DETAILS) && url.hostname.endsWith('.invalid');
const isCompany = (url: URL) => /\/v1\/company\/?$/.test(url.pathname) && url.hostname.endsWith('.invalid');

export class ColourFake {
  readonly calls: Call[] = [];
  cards: Record<Company, Card>;
  /** The "my company" read: ok, fail (500), hold (waits for release('company')), offline. */
  companyMode: Mode = 'ok';
  /** The details read and the details save, each on its own. */
  readMode: Mode = 'ok';
  writeMode: Mode = 'ok';
  /** A company's "my company" colour, exactly as the stand-in should answer it (to show a bad value). `undefined` = from the card. */
  rawColour: Partial<Record<Company, unknown>> = {};
  clock = Date.parse('2026-12-15T07:30:00.000Z');
  private readonly companies = new Map<string, Company>();
  private readonly names = new Map<string, string>();
  private held: { company: Array<() => void>; read: Array<() => void>; write: Array<() => void> } = { company: [], read: [], write: [] };

  constructor(private readonly subOf: (email: string) => string | undefined, cards: Record<Company, Card>) {
    this.cards = structuredClone(cards);
  }

  assign(email: string, company: Company, name?: string): void {
    this.companies.set(email.toLowerCase(), company);
    if (name) this.names.set(email.toLowerCase(), name);
  }
  companyReads(): Call[] { return this.calls.filter((c) => c.method === 'GET' && c.path.endsWith('/v1/company')); }
  gets(): Call[] { return this.calls.filter((c) => c.method === 'GET' && c.path.endsWith(DETAILS)); }
  patches(): Call[] { return this.calls.filter((c) => c.method === 'PATCH'); }
  heldCount(which: 'company' | 'read' | 'write'): number { return this.held[which].length; }
  release(which: 'company' | 'read' | 'write' | 'all' = 'all'): void {
    const keys = which === 'all' ? (['company', 'read', 'write'] as const) : [which];
    for (const k of keys) {
      if (k === 'company' && this.companyMode === 'hold') this.companyMode = 'ok';
      if (k === 'read' && this.readMode === 'hold') this.readMode = 'ok';
      if (k === 'write' && this.writeMode === 'hold') this.writeMode = 'ok';
      for (const go of this.held[k].splice(0)) go();
    }
  }
  /** The colour as the details answer carries it. */
  answerColour(hex: string | null): (Shades & { hex: string }) | null {
    if (!hex) return null;
    const s = SHADES[hex];
    if (!s) throw new Error(`the stand-in has no shades for ${hex}`);
    return { hex, ...structuredClone(s) };
  }

  async install(context: BrowserContext): Promise<void> {
    await context.route((url) => isDetails(url) || isCompany(url), (route) => this.handle(route));
  }

  private companyOf(sub: string | null): Company {
    if (sub) for (const [email, c] of this.companies) if (this.subOf(email) === sub) return c;
    return 'A';
  }
  private nameOf(sub: string | null): string | null {
    if (sub) for (const [email, n] of this.names) if (this.subOf(email) === sub) return n;
    return null;
  }
  private whole(company: Company) {
    const c = this.cards[company];
    const colour = this.answerColour(c.colour);
    return { details: structuredClone(c.details), version: c.version, ...(colour ? { colour } : {}), history: structuredClone(c.history) };
  }
  private async wait(kind: 'company' | 'read' | 'write', mode: Mode): Promise<void> {
    if (mode === 'hold') await new Promise<void>((go) => this.held[kind].push(go));
  }

  private async handle(route: Route): Promise<void> {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const authorization = request.headers()['authorization'] ?? null;
    const claims = authorization ? claimsOf(authorization) : null;
    const company = claims?.sub ? this.companyOf(claims.sub) : null;
    const call: Call = { method: request.method(), path: url.pathname, sub: claims?.sub ?? null, company, rawBody: request.postData() ?? null, groups: claims?.groups ?? [] };
    this.calls.push(call);
    const reply = (status: number, body: unknown): Promise<void> => { call.status = status; return route.fulfill({ status, headers: { ...CORS, 'cache-control': 'private, no-store', 'content-type': 'application/json' }, body: JSON.stringify(body) }).catch(() => undefined); };
    const kind = isCompany(url) ? 'company' : request.method() === 'GET' ? 'read' : 'write';
    const mode = kind === 'company' ? this.companyMode : kind === 'read' ? this.readMode : this.writeMode;
    await this.wait(kind, mode);
    const now = kind === 'company' ? this.companyMode : kind === 'read' ? this.readMode : this.writeMode;
    if (now === 'offline') { call.status = 0; return route.abort('internetdisconnected').catch(() => undefined); }
    if (!authorization || !JWT.test(authorization)) return reply(401, { message: 'Unauthorized' });
    const own = company ?? 'A';
    if (kind === 'company') {
      if (now === 'fail') return reply(500, { error: 'Something went wrong' });
      const raw = this.rawColour[own];
      const stored = this.cards[own].colour;
      const s = stored ? SHADES[stored] : null;
      const colour = raw !== undefined ? raw : s ? { use: s.use, light: s.light, dark: s.dark } : undefined;
      return reply(200, { name: NAMES[own], paused: false, ...(colour !== undefined && colour !== null ? { colour } : {}) });
    }
    if (claims?.tokenUse !== 'id' || !claims.groups.some((g) => ADMIN.includes(g))) return reply(403, { error: 'Forbidden' });
    if (now === 'fail') return reply(500, { error: 'Something went wrong' });
    if (request.method() === 'GET') return reply(200, this.whole(own));
    if (request.method() !== 'PATCH') return reply(404, { message: 'Not Found' });
    let body: Record<string, unknown> | undefined;
    try { body = JSON.parse(call.rawBody ?? ''); } catch { body = undefined; }
    if (!body || typeof body !== 'object' || Array.isArray(body)) return reply(400, { error: 'BAD_VALUE', field: null });
    const other = Object.keys(body).filter((k) => k !== 'version' && k !== 'colour').sort();
    if (other.length) return reply(400, { error: 'NOT_ALLOWED', fields: other });
    const card = this.cards[own];
    if (typeof body['version'] !== 'number' || !('colour' in body)) return reply(400, { error: 'BAD_VALUE', field: 'version' });
    const raw = body['colour'];
    let want: string | null;
    if (raw === null || (typeof raw === 'string' && raw.trim() === '')) want = null;
    else if (typeof raw === 'string' && /^#?[0-9a-fA-F]{6}$/.test(raw.trim())) want = raw.trim().replace(/^#/, '').toUpperCase();
    else return reply(400, { problems: { colour: 'Enter 6 characters, like 00668D' } });
    if (want === card.colour) return reply(200, this.whole(own));
    if (body['version'] !== card.version) return reply(409, { error: 'CHANGED', latest: this.whole(own) });
    this.setColour(own, want, this.nameOf(claims?.sub ?? null));
    return reply(200, this.whole(own));
  }

  private setColour(company: Company, to: string | null, who: string | null): void {
    const card = this.cards[company];
    const line: HistoryLine = { kind: 'DETAILS', at: '', who, changes: [{ field: 'colour' as never, from: card.colour, to }] };
    card.colour = to;
    card.version += 1;
    this.clock += 60_000;
    (line as { at: string }).at = new Date(this.clock).toISOString();
    card.history.unshift(line);
  }
  /** Someone else saves a colour: version + 1, one history line. */
  changeElsewhere(company: Company, to: string | null, who = 'Mpho Ndaba'): void { this.setColour(company, to, who); }
}

export { FIELDS };
export type { Details };

function claimsOf(authorization: string): { sub: string | null; groups: string[]; tokenUse: string | null } | null {
  try {
    const p = JSON.parse(Buffer.from(authorization.split('.')[1] ?? '', 'base64url').toString('utf8'));
    return { sub: typeof p.sub === 'string' ? p.sub : null, groups: Array.isArray(p['cognito:groups']) ? p['cognito:groups'] : [], tokenUse: typeof p.token_use === 'string' ? p.token_use : null };
  } catch { return null; }
}
