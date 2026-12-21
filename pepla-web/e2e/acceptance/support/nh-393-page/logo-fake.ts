import { createHash, randomBytes } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import type { BrowserContext, Route } from '@playwright/test';
import { NAMES } from '../nh-388/company-fake';
import { SHADES } from '../nh-392/shades';
import type { Company, ColourFake } from '../nh-392/colour-fake';

/**
 * NH-393 (MT-07) step B: one stand-in for what the logo touches, for the no-backend run. It sits in front of the NH-392 stand-in
 * (support/nh-392/colour-fake.ts), which keeps answering the Company page's details read and save; this one answers:
 *
 *   GET    <employees API>/v1/company                     200 { name, paused, colour?, logo?: { header, large } }   ("my company")
 *   POST   <employees API>/v1/admin/company/logo/upload-link   { contentType, fileSize } -> 200 { url, uploadId, expiresIn: 900, headers }
 *   PUT    <the waiting place's address the link names>     the file's bytes, with the headers the link named -> 200
 *   POST   <employees API>/v1/admin/company/logo         { uploadId } -> 200 { logo } | 400 { problems: { logo } } | 404 | 409 { error: 'CHANGED', logo } | 500
 *   DELETE <employees API>/v1/admin/company/logo         -> 200 { logo: null }
 *   GET    <the logos address>/logos/<company>/<32 hex>/(header|large).png   a small picture
 *
 * The company is the caller's sign-in (assign), never anything in the request. The three logo routes are for an Administrator's ID
 * token only (403 for anyone else). A save changes the card's logo and adds one DETAILS line { field: 'logo' } to the NH-392 stand-in's
 * history, and never moves its version (D-393.5). Every call is recorded, and each of the "my company" read, the link and the save
 * can be held back for one company and released later. Nothing here calls AWS or any AI service.
 */
export type { Company };
export type Logo = { header: string; large: string } | null;
export type Call = { method: string; path: string; host: string; sub: string | null; company: Company | null; rawBody: string | null; headers: Record<string, string>; bytes: number; status?: number };
export type Mode = 'ok' | 'fail' | 'offline';

export const LOGO_HOST = 'logos.invalid';
export const WAITING_HOST = 'logo-waiting.invalid';
export const TENANT: Record<Company, string> = { A: 'ten_kestrel0000000000000000000', B: 'ten_umoya000000000000000000000' };
export const hexId = (n: number): string => createHash('md5').update(`logo-${n}`).digest('hex');
export const addressOf = (company: Company, id: string, size: 'header' | 'large' = 'header'): string => `https://${LOGO_HOST}/logos/${TENANT[company]}/${id}/${size}.png`;
export const logoOf = (company: Company, id: string): Logo => ({ header: addressOf(company, id, 'header'), large: addressOf(company, id, 'large') });

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, content-type, idempotency-key',
  'access-control-allow-methods': 'GET, OPTIONS, PATCH, POST, PUT, DELETE',
};
const JWT = /^Bearer eyJ[\w-]+\.eyJ[\w-]+\.[\w-]*$/;
const ADMIN = ['admin', 'naleko-talentflow-admin', 'TalentFlowAdmin'];
const LINK = '/v1/admin/company/logo/upload-link';
const SAVE = '/v1/admin/company/logo';
const isLogoApi = (u: URL) => u.hostname.endsWith('.invalid') && (u.pathname.endsWith(LINK) || u.pathname.endsWith(SAVE));
const isCompany = (u: URL) => /\/v1\/company\/?$/.test(u.pathname) && u.hostname.endsWith('.invalid');

export class LogoFake {
  readonly calls: Call[] = [];
  /** The stored logo_id of each company (null: no logo). */
  ids: Record<Company, string | null> = { A: null, B: null };
  linkMode: Mode = 'ok';
  putMode: Mode = 'ok';
  saveMode: Mode = 'ok';
  removeMode: Mode = 'ok';
  companyMode: Mode = 'ok';
  /** When set, the next save answers 400 { problems: { logo } } with these words. */
  saveProblem: string | null = null;
  /** When set, the next save answers 409 CHANGED with the latest logo: a logo id somebody else saved. */
  saveConflict: string | null = null;
  /** A company's "my company" logo exactly as the stand-in should answer it (to show a bad address). `undefined`: from the card. */
  rawLogo: Partial<Record<Company, unknown>> = {};
  private readonly companies = new Map<string, Company>();
  private readonly names = new Map<string, string>();
  private readonly waiting = new Map<string, { company: Company; bytes: number }>();
  private held: Array<{ kind: string; company: Company | null; go: () => void }> = [];
  private holds = new Set<string>();
  private counter = 100;

  constructor(private readonly subOf: (email: string) => string | undefined, private readonly colours: ColourFake) {}

  assign(email: string, company: Company, name?: string): void {
    this.companies.set(email.toLowerCase(), company);
    if (name) this.names.set(email.toLowerCase(), name);
  }
  /** Holds the answers of one kind ('company', 'link', 'save', 'remove', 'put') for calls signed in as `company` (any when omitted), until release(). */
  hold(kind: 'company' | 'link' | 'save' | 'remove' | 'put', company?: Company): void { this.holds.add(`${kind}:${company ?? '*'}`); }
  release(kind?: string): void {
    for (const k of [...this.holds]) if (!kind || k.startsWith(`${kind}:`)) this.holds.delete(k);
    const go = this.held.filter((h) => !kind || h.kind === kind);
    this.held = this.held.filter((h) => !go.includes(h));
    for (const h of go) h.go();
  }
  heldCount(kind?: string): number { return this.held.filter((h) => !kind || h.kind === kind).length; }
  reads(): Call[] { return this.calls.filter((c) => c.method === 'GET' && c.path.endsWith('/v1/company')); }
  links(): Call[] { return this.calls.filter((c) => c.path.endsWith(LINK)); }
  puts(): Call[] { return this.calls.filter((c) => c.method === 'PUT'); }
  saves(): Call[] { return this.calls.filter((c) => c.method === 'POST' && c.path.endsWith(SAVE)); }
  deletes(): Call[] { return this.calls.filter((c) => c.method === 'DELETE'); }
  logoCalls(): Call[] { return this.calls.filter((c) => c.path.endsWith(LINK) || c.path.endsWith(SAVE) || c.method === 'PUT'); }
  /** The logo of a company as "my company" answers it. */
  logoNow(company: Company): Logo { const id = this.ids[company]; return id ? logoOf(company, id) : null; }
  /** Someone else saves or removes a logo: a new id (or none), one history line, no version change. */
  changeElsewhere(company: Company, id: string | null, who = 'Mpho Ndaba'): void { this.set(company, id, who); }

  async install(context: BrowserContext): Promise<void> {
    await context.route((u) => isCompany(u) || isLogoApi(u) || u.hostname === WAITING_HOST || u.hostname === LOGO_HOST, (route) => this.handle(route));
  }

  private companyOf(sub: string | null): Company {
    if (sub) for (const [email, c] of this.companies) if (this.subOf(email) === sub) return c;
    return 'A';
  }
  private nameOf(sub: string | null): string | null {
    if (sub) for (const [email, n] of this.names) if (this.subOf(email) === sub) return n;
    return null;
  }
  private set(company: Company, id: string | null, who: string | null): void {
    const card = this.colours.cards[company];
    const from = this.ids[company];
    this.ids[company] = id;
    this.colours.clock += 60_000;
    card.history.unshift({ kind: 'DETAILS', at: new Date(this.colours.clock).toISOString(), who, changes: [{ field: 'logo' as never, from, to: id }] } as never);
  }
  private async gate(kind: string, company: Company | null): Promise<void> {
    if (!this.holds.has(`${kind}:*`) && !(company && this.holds.has(`${kind}:${company}`))) return;
    await new Promise<void>((go) => this.held.push({ kind, company, go }));
  }

  private async handle(route: Route): Promise<void> {
    const request = route.request();
    const url = new URL(request.url());
    if (url.hostname === LOGO_HOST) return route.fulfill({ status: 200, headers: { 'content-type': 'image/png', 'x-content-type-options': 'nosniff', 'access-control-allow-origin': '*' }, body: PICTURE });
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { ...CORS, 'access-control-max-age': '0' } });
    const authorization = request.headers()['authorization'] ?? null;
    const claims = authorization ? claimsOf(authorization) : null;
    const company = claims?.sub ? this.companyOf(claims.sub) : null;
    const call: Call = {
      method: request.method(), path: url.pathname, host: url.hostname, sub: claims?.sub ?? null, company, rawBody: request.postData() ?? null,
      headers: request.headers(), bytes: request.postDataBuffer()?.length ?? 0,
    };
    this.calls.push(call);
    const reply = (status: number, body: unknown, extra: Record<string, string> = {}): Promise<void> => {
      call.status = status;
      return route.fulfill({ status, headers: { ...CORS, 'cache-control': 'private, no-store', 'content-type': 'application/json', ...extra }, body: JSON.stringify(body) }).catch(() => undefined);
    };
    const offline = (): Promise<void> => { call.status = 0; return route.abort('internetdisconnected').catch(() => undefined); };

    // The waiting place: a signed PUT, no sign-in token of its own.
    if (url.hostname === WAITING_HOST) {
      await this.gate('put', null);
      if (this.putMode === 'offline') return offline();
      const id = url.pathname.split('/').pop() ?? '';
      const slot = this.waiting.get(id);
      if (this.putMode === 'fail' || !slot) return route.fulfill({ status: 403, headers: { 'access-control-allow-origin': '*' }, body: '<Error>AccessDenied</Error>' }).catch(() => undefined);
      slot.bytes = call.bytes;
      call.status = 200;
      return route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', etag: '"x"' }, body: '' }).catch(() => undefined);
    }

    if (isCompany(url)) {
      await this.gate('company', company);
      if (this.companyMode === 'offline') return offline();
      if (!authorization || !JWT.test(authorization)) return reply(401, { message: 'Unauthorized' });
      if (this.companyMode === 'fail') return reply(500, { error: 'Something went wrong' });
      const own = company ?? 'A';
      const stored = this.colours.cards[own].colour;
      const s = stored ? SHADES[stored] : null;
      const raw = this.rawLogo[own];
      const logo = raw !== undefined ? raw : this.logoNow(own);
      return reply(200, { name: NAMES[own], paused: false, ...(s ? { colour: { use: s.use, light: s.light, dark: s.dark } } : {}), ...(logo ? { logo } : {}) });
    }

    // The three Administrator routes.
    const kind = url.pathname.endsWith(LINK) ? 'link' : request.method() === 'DELETE' ? 'remove' : 'save';
    await this.gate(kind, company);
    if ((kind === 'link' ? this.linkMode : kind === 'save' ? this.saveMode : this.removeMode) === 'offline') return offline();
    if (!authorization || !JWT.test(authorization)) return reply(401, { message: 'Unauthorized' });
    if (claims?.tokenUse !== 'id' || !claims.groups.some((g) => ADMIN.includes(g))) return reply(403, { error: 'Forbidden' });
    const own = company ?? 'A';
    let body: Record<string, unknown> | undefined;
    try { body = call.rawBody ? JSON.parse(call.rawBody) : undefined; } catch { body = undefined; }
    if (kind === 'link') {
      if (this.linkMode === 'fail') return reply(500, { error: 'Something went wrong' });
      if (!body || typeof body !== 'object' || Array.isArray(body)) return reply(400, { error: 'BAD_VALUE', field: null });
      const other = Object.keys(body).filter((k) => k !== 'contentType' && k !== 'fileSize').sort();
      if (other.length) return reply(400, { error: 'NOT_ALLOWED', fields: other });
      if (body['contentType'] !== 'image/png' && body['contentType'] !== 'image/jpeg') return reply(400, { problems: { logo: 'This is not a PNG or JPG file. Choose a PNG or JPG.' } });
      if (typeof body['fileSize'] !== 'number' || body['fileSize'] < 1) return reply(400, { error: 'BAD_VALUE', field: 'fileSize' });
      if (body['fileSize'] > 1_048_576) return reply(400, { problems: { logo: 'This file is too big. Choose a file up to 1 MB.' } });
      const uploadId = `00000000-0000-4000-8000-${String(++this.counter).padStart(12, '0')}`;
      this.waiting.set(uploadId, { company: own, bytes: 0 });
      return reply(200, { url: `https://${WAITING_HOST}/waiting/${TENANT[own]}/${uploadId}?X-Amz-Signature=${randomBytes(8).toString('hex')}`, uploadId, expiresIn: 900, headers: { 'Content-Type': body['contentType'] } });
    }
    if (kind === 'save') {
      if (this.saveMode === 'fail') return reply(500, { error: 'Something went wrong' });
      if (!body || typeof body !== 'object' || Array.isArray(body)) return reply(400, { error: 'BAD_VALUE', field: null });
      const other = Object.keys(body).filter((k) => k !== 'uploadId').sort();
      if (other.length) return reply(400, { error: 'NOT_ALLOWED', fields: other });
      const slot = typeof body['uploadId'] === 'string' ? this.waiting.get(body['uploadId']) : undefined;
      if (!slot || slot.company !== own || slot.bytes === 0) return reply(404, { error: 'Not found' });
      if (this.saveProblem) { const words = this.saveProblem; this.saveProblem = null; this.waiting.delete(body['uploadId'] as string); return reply(400, { problems: { logo: words } }); }
      if (this.saveConflict) { const id = this.saveConflict; this.saveConflict = null; this.set(own, id, 'Mpho Ndaba'); return reply(409, { error: 'CHANGED', logo: this.logoNow(own) }); }
      this.waiting.delete(body['uploadId'] as string);
      this.set(own, hexId(++this.counter), this.nameOf(claims?.sub ?? null));
      return reply(200, { logo: this.logoNow(own) });
    }
    if (this.removeMode === 'fail') return reply(500, { error: 'Something went wrong' });
    if (body && Object.keys(body).length) return reply(400, { error: 'NOT_ALLOWED', fields: Object.keys(body).sort() });
    if (!this.ids[own]) return reply(200, { logo: null });
    this.set(own, null, this.nameOf(claims?.sub ?? null));
    return reply(200, { logo: null });
  }
}

function claimsOf(authorization: string): { sub: string | null; groups: string[]; tokenUse: string | null } | null {
  try {
    const p = JSON.parse(Buffer.from(authorization.split('.')[1] ?? '', 'base64url').toString('utf8'));
    return { sub: typeof p.sub === 'string' ? p.sub : null, groups: Array.isArray(p['cognito:groups']) ? p['cognito:groups'] : [], tokenUse: typeof p.token_use === 'string' ? p.token_use : null };
  } catch { return null; }
}

// ---- pictures the tests pick (built here, so no binary file is committed) ----
const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (b: Buffer): number => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 0xff]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type: string, data: Buffer): Buffer => {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
};
/** A real PNG of one colour; `padTo` adds a text chunk so the file is exactly that many bytes (a picture the page only measures). */
export function png(width: number, height: number, rgba: [number, number, number, number] = [0, 102, 141, 255], padTo = 0): Buffer {
  const row = Buffer.concat([Buffer.from([0]), Buffer.concat(Array.from({ length: width }, () => Buffer.from(rgba)))]);
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 6;
  const parts = [Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw))];
  const sofar = Buffer.concat(parts).length + 12;
  if (padTo > sofar) parts.push(chunk('tEXt', Buffer.concat([Buffer.from('pad\0'), Buffer.alloc(padTo - sofar - 16)])));
  parts.push(chunk('IEND', Buffer.alloc(0)));
  return Buffer.concat(parts);
}
export const PICTURE = png(8, 4);
export const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="10"><rect width="40" height="10" fill="#00668d"/></svg>');
export const GIF = Buffer.concat([Buffer.from('GIF89a', 'ascii'), Buffer.alloc(30)]);
