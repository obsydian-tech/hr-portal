import type { BrowserContext, Route } from '@playwright/test';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { REPO } from '../infra-harness';

/**
 * NH-391 step B (lock nh-391-page): a stand-in for the company details routes, for the no-backend run.
 *
 *   GET   <employees API>/v1/admin/company/details   200 { details, version, history }
 *   PATCH <employees API>/v1/admin/company/details   200 the same shape | 400 | 409 { error: 'CHANGED', latest } | 500
 *
 * It answers to step A's contract (specs/NH-391.md A1 to A6, locked by nh-391.spec.ts): an `admin` only (the old admin groups count),
 * else 403 { error: 'Forbidden' }; the company is the caller's sign-in (assign(email, company)), never anything in the request. The
 * save is judged by step A's own rules: the body goes through `checkBody` of lambda/shared/company-details.mjs (the server's file), so
 * the 400 answers carry the server's own words. A save that changes nothing answers 200 and writes nothing; a stale version 409 with
 * the latest; each change adds one DETAILS history line, newest first, whose `who` is the saver's name.
 * CORS is the employees API's (infra/apigateway.tf): authorization, content-type, idempotency-key; GET, OPTIONS, PATCH, POST, PUT.
 * Every call is recorded with its raw body and headers. Nothing here calls AWS or any AI service.
 */

export type Company = 'A' | 'B';
export type Field = 'name' | 'country' | 'registration_number' | 'address' | 'size';
export const FIELDS: Field[] = ['name', 'country', 'registration_number', 'address', 'size'];
export type Details = Record<Field, string | null>;
export type HistoryLine =
  | { kind: 'DETAILS'; at: string; who: string | null; changes: { field: Field; from: string | null; to: string | null }[] }
  | { kind: 'CREATED'; at: string; how: string | null };
export type Card = { details: Details; version: number; history: HistoryLine[] };

export const DETAILS_PATH = '/v1/admin/company/details';
export const isDetailsCall = (url: URL): boolean => url.pathname.endsWith(DETAILS_PATH) && url.hostname.endsWith('.invalid');

/** ok; fail (500 { error: 'Something went wrong' }); forbidden (403); offline; hold (waits for release(), then answers as ok). */
export type Mode = 'ok' | 'fail' | 'forbidden' | 'offline' | 'hold';

export type Call = { method: string; url: URL; headers: Record<string, string>; rawBody: string | null; sub: string | null; groups: string[]; company: Company | null; status?: number };

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, content-type, idempotency-key',
  'access-control-allow-methods': 'GET, OPTIONS, PATCH, POST, PUT',
};
const JWT = /^Bearer eyJ[\w-]+\.eyJ[\w-]+\.[\w-]*$/;
const ADMIN = ['admin', 'naleko-talentflow-admin', 'TalentFlowAdmin'];

type CheckBody = (body: unknown) => { refusal?: { status: number; body: unknown }; version?: number; changes?: Record<string, string | null> };
let checkBody: CheckBody | null = null;
async function rules(): Promise<CheckBody> {
  if (!checkBody) checkBody = ((await import(pathToFileURL(join(REPO, 'lambda', 'shared', 'company-details.mjs')).href)) as { checkBody: CheckBody }).checkBody;
  return checkBody;
}

export class DetailsFake {
  readonly calls: Call[] = [];
  readMode: Mode = 'ok';
  writeMode: Mode = 'ok';
  cards: Record<Company, Card>;
  /** The time the next save is stamped with (ISO); each save moves it on one minute. */
  clock = Date.parse('2026-12-15T07:30:00.000Z');
  private readonly companies = new Map<string, Company>();
  private readonly names = new Map<string, string>();
  private heldReads: Array<() => void> = [];
  private heldWrites: Array<() => void> = [];

  constructor(private readonly subOf: (email: string) => string | undefined, cards: Record<Company, Card>) {
    this.cards = structuredClone(cards);
  }

  assign(email: string, company: Company, name?: string): void {
    this.companies.set(email.toLowerCase(), company);
    if (name) this.names.set(email.toLowerCase(), name);
  }

  gets(): Call[] { return this.calls.filter((c) => c.method === 'GET'); }
  patches(): Call[] { return this.calls.filter((c) => c.method === 'PATCH'); }
  heldCount(): number { return this.heldReads.length + this.heldWrites.length; }

  /** Lets held reads (or saves, or both) answer, oldest first. */
  release(which: 'reads' | 'writes' | 'all' = 'all'): void {
    if (which !== 'writes') { if (this.readMode === 'hold') this.readMode = 'ok'; for (const go of this.heldReads.splice(0)) go(); }
    if (which !== 'reads') { if (this.writeMode === 'hold') this.writeMode = 'ok'; for (const go of this.heldWrites.splice(0)) go(); }
  }

  /** Someone else saves: the card moves on (version + 1, one history line), as a second Administrator's save would. */
  changeElsewhere(company: Company, changes: Partial<Details>, who = 'Mpho Ndaba'): void {
    this.apply(company, changes as Record<string, string | null>, who);
  }

  async install(context: BrowserContext): Promise<void> {
    await rules();
    await context.route((url) => isDetailsCall(url), (route) => this.handle(route));
  }

  private emailOfSub(sub: string | null): string | null {
    if (sub) for (const email of this.companies.keys()) if (this.subOf(email) === sub) return email;
    return null;
  }

  private answer(company: Company): Card { return structuredClone(this.cards[company]); }

  private apply(company: Company, changes: Record<string, string | null>, who: string | null): void {
    const card = this.cards[company];
    const lines = FIELDS.filter((f) => f in changes && changes[f] !== card.details[f]).map((f) => ({ field: f, from: card.details[f], to: changes[f] ?? null }));
    if (!lines.length) return;
    for (const l of lines) card.details[l.field] = l.to;
    card.version += 1;
    this.clock += 60_000;
    card.history.unshift({ kind: 'DETAILS', at: new Date(this.clock).toISOString(), who, changes: lines });
  }

  private async handle(route: Route): Promise<void> {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const headers = request.headers();
    const authorization = headers['authorization'] ?? null;
    const claims = authorization ? claimsOf(authorization) : null;
    const email = this.emailOfSub(claims?.sub ?? null);
    const company = claims?.sub ? (email ? this.companies.get(email)! : 'A') : null;
    const call: Call = { method: request.method(), url, headers, rawBody: request.postData() ?? null, sub: claims?.sub ?? null, groups: claims?.groups ?? [], company };
    this.calls.push(call);
    const reply = (status: number, body: unknown): Promise<void> => { call.status = status; return route.fulfill({ status, headers: { ...CORS, 'cache-control': 'private, no-store', 'content-type': 'application/json' }, body: JSON.stringify(body) }).catch(() => undefined); };
    const isGet = request.method() === 'GET';
    if (!isGet && request.method() !== 'PATCH') return reply(404, { message: 'Not Found' });
    const mode = isGet ? this.readMode : this.writeMode;
    if (mode === 'hold') await new Promise<void>((go) => (isGet ? this.heldReads : this.heldWrites).push(go));
    const now = isGet ? this.readMode : this.writeMode;
    if (now === 'offline' || mode === 'offline') { call.status = 0; return route.abort('internetdisconnected').catch(() => undefined); }
    if (!authorization || !JWT.test(authorization)) return reply(401, { message: 'Unauthorized' });
    if (claims?.tokenUse !== 'id' || !claims.groups.some((g) => ADMIN.includes(g))) return reply(403, { error: 'Forbidden' });
    if (now === 'forbidden' || mode === 'forbidden') return reply(403, { error: 'Forbidden' });
    if (now === 'fail' || mode === 'fail') return reply(500, { error: 'Something went wrong' });
    const own = company ?? 'A';
    if (isGet) return reply(200, this.answer(own));
    let body: unknown;
    try { body = JSON.parse(call.rawBody ?? ''); } catch { body = undefined; }
    const checked = (await rules())(body);
    if (checked.refusal) return reply(checked.refusal.status, checked.refusal.body);
    const card = this.cards[own];
    const changes = checked.changes ?? {};
    const changed = FIELDS.filter((f) => f in changes && changes[f] !== card.details[f]);
    if (!changed.length) return reply(200, this.answer(own));
    if (checked.version !== card.version) return reply(409, { error: 'CHANGED', latest: this.answer(own) });
    this.apply(own, changes, email ? this.names.get(email) ?? null : null);
    return reply(200, this.answer(own));
  }
}

function claimsOf(authorization: string): { sub: string | null; groups: string[]; tokenUse: string | null } | null {
  try {
    const p = JSON.parse(Buffer.from(authorization.split('.')[1] ?? '', 'base64url').toString('utf8'));
    return { sub: typeof p.sub === 'string' ? p.sub : null, groups: Array.isArray(p['cognito:groups']) ? p['cognito:groups'] : [], tokenUse: typeof p.token_use === 'string' ? p.token_use : null };
  } catch { return null; }
}
