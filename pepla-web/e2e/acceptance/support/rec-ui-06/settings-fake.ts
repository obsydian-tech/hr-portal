import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { BrowserContext, Route } from '@playwright/test';
import type { Co, Who } from '../rec-ui/harness';

/**
 * REC-UI-06 step A (NH-232): a stand-in in the browser for the Recruitment settings routes the seven pages call.
 * Spec: onboarding-cards/specs/NH-232.md (rules 1 to 5, the API contract table). Built from that table and from
 * lambda/manageTalentFlowConfig/index.js on develop:
 *
 *   GET /v1/config?configType=X&active=true   a Recruiter or an Admin; the company from the sign-in; Recruitment must be on.
 *                                             Saved: the stored row { configType, version, isActive, data, createdAt } + `defaults`.
 *                                             Nothing saved: { configType, version: null, isActive: false, data: {}, createdAt: null, updatedAt: null, defaults }.
 *   PUT /v1/config/{configType}               an Admin only; body { configType, data, expected_version }; `data` replaces the setting.
 *                                             { configType, version, previousVersion }; the first save { configType, version: 1, data, updatedAt };
 *                                             409 { code: 'STALE_VERSION' } when expected_version is not the live one (0 when nothing is saved).
 *
 * `defaults` is DEFAULTS[X] of lambda/shared/recruitment-settings.mjs, read from the real file (G-14: the answer carries exactly that).
 * The fake keeps any data it is given (it does not check shapes: the Lambda's check is REC-12's, tested there), so a test can see
 * that a save sends back keys the page does not know. Every call is recorded with its raw text. Nothing here calls AWS or any AI.
 */

const REPO = join(__dirname, '..', '..', '..', '..', '..');
const SETTINGS_FILE = join(REPO, 'lambda', 'shared', 'recruitment-settings.mjs');

let defaultsCache: Record<string, unknown> | undefined;
/** DEFAULTS of the real settings file, read once in a separate Node process. */
export function realDefaults(): Record<string, any> {
  if (!defaultsCache) {
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', `const m = await import(${JSON.stringify(pathToFileURL(SETTINGS_FILE).href)}); process.stdout.write(JSON.stringify(m.DEFAULTS));`], { encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`could not read DEFAULTS from ${SETTINGS_FILE}: ${r.stderr}`);
    defaultsCache = JSON.parse(r.stdout) as Record<string, unknown>;
  }
  return structuredClone(defaultsCache) as Record<string, any>;
}

export const TYPES = ['STAGE_CONFIG', 'SENIORITY_PROFILES', 'INTERVIEW_TYPES', 'PANEL_CONFIG', 'SCORING_WEIGHTS', 'REJECTION_RULES', 'APPROVAL_RULES', 'SLA_THRESHOLDS', 'SENTIMENT_SCALE', 'EMAIL_TEMPLATES', 'INTELLIGENCE_RULES', 'RETENTION'] as const;
export type Stored = { version: number; data: any; createdAt: string };
export type SettingsCall = {
  seq: number; method: string; path: string; query: Record<string, string>; headers: Record<string, string>; body: any; rawBody: string | null;
  email: string | null; company: Co | null; status: number; raw: string;
  /** The fake's answer (null until answered, and for a network failure). */
  answer: any;
};
/** A failure a test sets up: the answer to the next matching call(s). `hold` waits for release(); `abort` is a network failure. */
export type Refusal = { method: string; type?: string; status?: number; body?: unknown; abort?: boolean; hold?: boolean; once?: boolean };

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, content-type, idempotency-key',
  'access-control-allow-methods': 'GET, POST, PUT, OPTIONS',
};
const JWT = /^Bearer eyJ[\w-]+\.eyJ[\w-]+\.[\w-]*$/;
export const isConfigCall = (url: URL): boolean => /\/v1\/config(\/|$)/.test(url.pathname);

export class SettingsFake {
  readonly calls: SettingsCall[] = [];
  /** Each company's live versions, by type. A test sets these before the page opens. */
  readonly store: Record<Co, Partial<Record<string, Stored>>> = { A: {}, B: {}, C: {} };
  /** Which companies have Recruitment on (the Lambda's requireModule). The modules fake answers the app; this answers the route. */
  readonly recruitmentOn: Record<Co, boolean> = { A: true, B: true, C: false };
  private readonly people = new Map<string, Who>();
  private readonly refusals: Refusal[] = [];
  private readonly held: Array<() => void> = [];
  private seq = 0;
  readonly defaults = realDefaults();

  constructor(private readonly subOf: (email: string) => string | undefined) {}

  assign(who: Who): void { this.people.set(who.email.toLowerCase(), who); }
  refuse(r: Refusal): void { this.refusals.push({ once: true, ...r }); }
  release(): void { for (const go of this.held.splice(0)) go(); }
  /** Drops every refusal still waiting. */
  lift(): void { this.refusals.length = 0; }
  /** Sets company `co`'s live `type` to `data` at `version`. */
  put(co: Co, type: string, version: number, data: unknown): void {
    this.store[co][type] = { version, data: structuredClone(data), createdAt: '2026-11-20T08:00:00.000Z' };
  }
  async install(context: BrowserContext): Promise<void> {
    await context.route((url) => isConfigCall(url), (route) => this.handle(route));
  }
  /** The calls that reached the route (not the browser's preflights). */
  get real(): SettingsCall[] { return this.calls.filter((c) => c.method !== 'OPTIONS'); }
  reads(type?: string): SettingsCall[] { return this.real.filter((c) => c.method === 'GET' && (!type || c.query['configType'] === type)); }
  saves(type?: string): SettingsCall[] { return this.real.filter((c) => c.method !== 'GET' && (!type || c.path.endsWith(`/v1/config/${type}`))); }

  private who(authorization: string | null): Who | null {
    if (!authorization || !JWT.test(authorization)) return null;
    let sub: string | null = null;
    try { sub = JSON.parse(Buffer.from(authorization.split('.')[1] ?? '', 'base64url').toString('utf8')).sub ?? null; } catch { sub = null; }
    if (!sub) return null;
    for (const [email, who] of this.people) if (this.subOf(email) === sub) return who;
    return null;
  }

  private async handle(route: Route): Promise<void> {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const headers = request.headers();
    const authorization = headers['authorization'] ?? null;
    const who = this.who(authorization);
    const rawBody = request.postData();
    let body: any = null;
    try { body = rawBody ? JSON.parse(rawBody) : null; } catch { body = rawBody; }
    const call: SettingsCall = {
      seq: ++this.seq, method: request.method(), path: url.pathname, query: Object.fromEntries(url.searchParams), headers, body, rawBody,
      email: who?.email ?? null, company: who?.company ?? null, status: 0, answer: null, raw: `${request.method()} ${url.pathname}${url.search}\n${JSON.stringify(headers)}\n${rawBody ?? ''}`,
    };
    this.calls.push(call);
    const typeOf = (c: SettingsCall) => (c.method === 'GET' ? c.query['configType'] : decodeURIComponent(c.path.split('/').pop() ?? ''));
    const refusal = this.refusals.find((r) => r.method === call.method && (!r.type || r.type === typeOf(call)));
    if (refusal) {
      if (refusal.once) this.refusals.splice(this.refusals.indexOf(refusal), 1);
      if (refusal.hold) await new Promise<void>((go) => this.held.push(go));
      if (refusal.abort) { call.status = -1; return route.abort('internetdisconnected'); }
      if (refusal.status) return this.send(route, call, refusal.status, refusal.body ?? { error: 'Internal Server Error' });
    }
    const [status, answer] = this.reply(call, who);
    return this.send(route, call, status, answer);
  }

  private send(route: Route, call: SettingsCall, status: number, body: unknown): Promise<void> {
    call.status = status;
    call.answer = structuredClone(body);
    return route.fulfill({ status, headers: { ...CORS, 'cache-control': 'private, no-store', 'content-type': 'application/json' }, body: JSON.stringify(body) });
  }

  private reply(call: SettingsCall, who: Who | null): [number, unknown] {
    if (!call.headers['authorization'] || !JWT.test(call.headers['authorization'])) return [401, { message: 'Unauthorized' }];
    if (!who) return [403, { error: 'Forbidden' }];
    const admin = who.groups.includes('admin');
    const recruiter = who.groups.includes('hr_staff') && who.groups.includes('perm-recruitment');
    const forbidden: [number, unknown] = [403, { error: 'Forbidden' }];
    if (call.method === 'GET' && /\/v1\/config$/.test(call.path)) {
      if (!admin && !recruiter) return forbidden;
      if (!this.recruitmentOn[who.company]) return [403, { error: 'Forbidden', code: 'MODULE_OFF' }];
      const type = call.query['configType'];
      if (!type) return [400, { error: 'configType query parameter is required' }];
      if (call.query['active'] !== 'true') return [200, { items: [], count: 0 }];
      const d = (TYPES as readonly string[]).includes(type) ? { defaults: structuredClone(this.defaults[type]) } : {};
      const row = this.store[who.company][type];
      if (!row) return [200, { configType: type, version: null, isActive: false, data: {}, createdAt: null, updatedAt: null, ...d }];
      return [200, { configType: type, version: row.version, isActive: true, data: structuredClone(row.data), createdAt: row.createdAt, ...d }];
    }
    const m = /\/v1\/config\/([^/]+)$/.exec(call.path);
    if (call.method === 'PUT' && m) {
      if (!admin) return forbidden;
      if (!this.recruitmentOn[who.company]) return [403, { error: 'Forbidden', code: 'MODULE_OFF' }];
      const b = call.body;
      if (!b || typeof b !== 'object' || typeof b.configType !== 'string' || b.data === undefined) return [400, { error: 'configType and data are required' }];
      const type = b.configType as string;
      const live = this.store[who.company][type];
      if (b.expected_version !== undefined && b.expected_version !== (live ? live.version : 0)) return [409, { error: 'Conflict', code: 'STALE_VERSION' }];
      const now = '2026-11-30T10:00:00.000Z';
      if (!live) {
        this.store[who.company][type] = { version: 1, data: structuredClone(b.data), createdAt: now };
        return [200, { configType: type, version: 1, data: b.data, updatedAt: now }];
      }
      this.store[who.company][type] = { version: live.version + 1, data: structuredClone(b.data), createdAt: now };
      return [200, { configType: type, version: live.version + 1, previousVersion: live.version }];
    }
    return [404, { message: 'Not Found' }];
  }
}
