import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPO } from '../infra-harness';

/**
 * NH-394 (MT-08) step A: the reply address server. Runs the real handlers (lambda/companyReplyAddress, lambda/confirmReplyAddress and, for
 * AC-A5, lambda/getCompanyModules) once per call, in a fresh Node process (a cold Lambda), against ./fake-aws: a copy of nh-374's fake,
 * unchanged (the company list with its keys, transactions that honour their conditions, Postmark that records each message, a set clock).
 * Every company, person and address here is invented test data. Nothing reaches AWS, Postmark or any AI.
 * Spec: onboarding-cards/specs/NH-394.md step A. Card notes (the contract the tests pin beyond the spec's words): ../../cards/nh-394.md.
 */
export { REPO };
export const FAKE_AWS = join(__dirname, 'fake-aws');
export const LAMBDA = join(REPO, 'lambda');
export const ADMIN_FN = join(LAMBDA, 'companyReplyAddress', 'index.mjs');
export const LINK_FN = join(LAMBDA, 'confirmReplyAddress', 'index.mjs');
export const MODULES_FN = join(LAMBDA, 'getCompanyModules', 'index.mjs');
export const TENANTS = 'naleko-people-dev-tenants';

/** Companies (invented ids). A and B are active; A's card carries a logo, a colour and details that a reply address must leave alone. */
export const A = 'ten_aaaa0394aaaaaaaaaaaaaaaaaa';
export const B = 'ten_bbbb0394bbbbbbbbbbbbbbbbbb';
export const NAME = { A: 'Kestrel Freight (Pty) Ltd', B: 'Umoya Water Co' };
/** The clock of every run unless a test moves it: Monday 21 Dec 2026, 08:00 UTC (10:00 in South Africa). */
export const NOW = '2026-12-21T08:00:00.000Z';
export const APP = 'https://app.naleko.example';
export const SENDER = 'noreply@naleko.example';
export const LOGO_BASE = 'https://d394logos.cloudfront.example';
export const LOGO_ID = 'a0a0a0a0b1b1b1b1c2c2c2c2d3d3d3d3';
/** Addresses. The blackhole ones get an email in TEST_ADDRESS mode; OUTSIDE never does until the mode is REAL. */
export const MAIL = {
  one: 'kestrel-replies@blackhole.postmarkapp.com',
  two: 'kestrel-replies-two@blackhole.postmarkapp.com',
  old: 'kestrel-old@blackhole.postmarkapp.com',
  fresh: 'kestrel-new@blackhole.postmarkapp.com',
  b: 'umoya-replies@blackhole.postmarkapp.com',
  outside: 'replies@kestrel-freight.example',
};
export const ROUTE = {
  get: 'GET /v1/admin/company/reply-address',
  put: 'PUT /v1/admin/company/reply-address',
  del: 'DELETE /v1/admin/company/reply-address',
  check: 'POST /v1/reply-address/check',
  confirm: 'POST /v1/reply-address/confirm',
};
export const REPLY_FIELDS = ['reply_address', 'reply_address_confirmed_at', 'reply_address_waiting', 'reply_address_sent_at', 'reply_address_link', 'reply_address_sends'];
export const PAUSED = { error: 'Company paused' };

type AV = Record<string, any>;
export type Row = Record<string, AV>;
export type Tables = Record<string, Row[]>;
export type Call = { service: string; op?: string; table?: string; input?: any; level?: string; message?: any; [k: string]: any };
export type Run = {
  status: number | undefined; body: any; raw: string; response: any; responses: any[]; error?: { name: string; message: string; stack: string };
  calls: Call[]; tables: Tables; logs: string[]; mails: any[];
};
/** land: another request's whole write that lands just before this run's transaction (the fake's landBeforeTransact). */
export type World = { tables: Tables; now?: string; postmarkFail?: boolean; fail?: unknown; land?: Tables };

const s = (v: string) => ({ S: v });
/** A company card (TENANT#<id> / PROFILE). Company A's carries everything a reply address change must leave alone. */
export function card(id: string, over: Row = {}): Row {
  const base: Row = {
    pk: s(`TENANT#${id}`), sk: s('PROFILE'), tenant_id: s(id), name: s(id === A ? NAME.A : id === B ? NAME.B : `Company ${id.slice(4, 8)}`), status: s('ACTIVE'),
    country: s('ZA'), created_at: s('2026-11-16T08:00:00.000Z'), modules: { SS: ['onboarding', 'recruitment'] },
  };
  if (id === A) {
    Object.assign(base, {
      registration_number: s('2019/123456/07'), address: s('12 Harbour Road, Durban'), size: s('SMALL'), details_version: { N: '2' },
      colour: s('00668D'), colour_use: s('everywhere'), logo_id: s(LOGO_ID),
      colour_shades: { M: {
        light: { M: { header: s('00668D'), header_text: s('FFFFFF'), bold: s('00668D'), hovered: s('005575'), pressed: s('00435C') } },
        dark: { M: { header: s('3B8DB6'), header_text: s('0B1B24'), bold: s('3B8DB6'), hovered: s('5AA2C6'), pressed: s('7AB6D4') } },
      } },
    });
  }
  return { ...base, ...over };
}
/** A Member row (USER#<sub> / TENANT#<id>), so a reader that looks people up finds the callers. */
const member = (sub: string, tenant: string): Row => ({ pk: s(`USER#${sub}`), sk: s(`TENANT#${tenant}`), tenant_id: s(tenant), created_at: s('2026-11-16T08:00:00.000Z') });

/** Every table name a handler may be given (empty but A's and B's rows unless a test fills more). The fake knows each one's keys. */
export function world(o: { cardA?: Row; cardB?: Row; now?: string } = {}): World {
  return {
    now: o.now ?? NOW,
    tables: {
      [TENANTS]: [o.cardA ?? card(A), o.cardB ?? card(B), member(SUB.adminA, A), member(SUB.adminB, B), member(SUB.hrA, A)],
      'naleko-people-prod-tenants': [],
      employees: [], employee_invites: [], 'talent-flow-state': [], 'talent-flow-config': [],
    },
  };
}

/** One set of settings for both handlers (each reads the ones it needs). `null` for a key: the setting is left out. */
export const ENV: Record<string, string> = {
  TENANTS_TABLE: TENANTS, APP_URL: APP, POSTMARK_API_TOKEN: 'nh394-fake-token', POSTMARK_SENDER_EMAIL: SENDER, REPLY_CONFIRM_EMAIL_MODE: 'TEST_ADDRESS',
  LOGO_BASE_URL: LOGO_BASE, ENVIRONMENT: 'dev', AI_CALLS_ENABLED: 'false', LEGACY_TENANT_ID: 'ten_ffff0394ffffffffffffffffff',
};

// ------------------------------------------------------------------------------------------------------------ callers and events
export const SUB = {
  adminA: '0394a000-0000-4000-8000-00000000a001', adminB: '0394b000-0000-4000-8000-00000000b001', hrA: '0394a000-0000-4000-8000-00000000a002',
  managerA: '0394a000-0000-4000-8000-00000000a003', employeeA: '0394a000-0000-4000-8000-00000000a004', guestA: '0394a000-0000-4000-8000-00000000a005',
};
export type Who = 'adminA' | 'adminB' | 'hrA' | 'managerA' | 'employeeA' | 'guestA' | 'adminAPaused' | 'adminAccessToken' | 'adminNoCompany' | 'hrAdminTick';
const GROUPS: Record<Who, string[]> = {
  adminA: ['admin'], adminB: ['admin'], hrA: ['hr_staff'], managerA: ['manager'], employeeA: ['employee'], guestA: ['guest'], adminAPaused: ['admin'],
  adminAccessToken: ['admin'], adminNoCompany: ['admin'], hrAdminTick: ['hr_staff', 'perm-recruitment'],
};
/** The JWT authorizer's claims of an ID token (groups as "[a b]"). */
export function claims(who: Who): Record<string, unknown> {
  const sub = who === 'adminB' ? SUB.adminB : who === 'hrA' || who === 'hrAdminTick' ? SUB.hrA : who === 'managerA' ? SUB.managerA : who === 'employeeA' ? SUB.employeeA : who === 'guestA' ? SUB.guestA : SUB.adminA;
  return {
    sub, email: who === 'adminB' ? 'admin-b@umoya.example' : 'thandi.mokoena@kestrel.example', email_verified: 'true', given_name: who === 'adminB' ? 'Sipho' : 'Thandi',
    family_name: who === 'adminB' ? 'Dube' : 'Mokoena', token_use: who === 'adminAccessToken' ? 'access' : 'id', 'cognito:username': sub, 'cognito:groups': `[${GROUPS[who].join(' ')}]`,
    iss: 'https://cognito-idp.af-south-1.amazonaws.com/af-south-1_Nh394Pool', aud: 'nh394client',
    ...(who === 'adminNoCompany' ? {} : { tenant_id: who === 'adminB' ? B : A }),
    ...(who === 'adminAPaused' ? { company_paused: 'true' } : {}),
  };
}
export type Ask = { body?: unknown; rawBody?: string; query?: Record<string, string>; headers?: Record<string, string>; who?: Who | null; claims?: Record<string, unknown>; at?: string };
/** An HTTP API (payload 2.0) event. Admin routes default to company A's Administrator; the public routes to no sign-in. */
export function eventOf(route: string, a: Ask = {}): any {
  const [method, path] = route.split(' ') as [string, string];
  const isPublic = path.startsWith('/v1/reply-address/');
  const who = a.who === undefined ? (isPublic ? null : 'adminA') : a.who;
  const c = a.claims ?? (who ? claims(who) : null);
  const query = a.query ?? {};
  const e: any = {
    version: '2.0', routeKey: route, rawPath: path, rawQueryString: new URLSearchParams(query).toString(),
    headers: { 'content-type': 'application/json', ...(a.headers ?? {}) },
    ...(Object.keys(query).length ? { queryStringParameters: query } : {}),
    requestContext: {
      http: { method, path, protocol: 'HTTP/1.1', sourceIp: '198.51.100.94', userAgent: 'nh-394-acceptance' }, routeKey: route, stage: '$default', requestId: 'nh394-req',
      ...(c ? { authorizer: { jwt: { claims: c, scopes: null } } } : {}),
    },
    isBase64Encoded: false,
  };
  if (a.rawBody !== undefined) e.body = a.rawBody;
  else if (a.body !== undefined) e.body = typeof a.body === 'string' ? a.body : JSON.stringify(a.body);
  if (a.at) e['@at'] = a.at;
  return e;
}

// ------------------------------------------------------------------------------------------------------------ running
function fnOf(route: string): string { return route.includes('/v1/reply-address/') ? LINK_FN : route === 'GET /v1/company' ? MODULES_FN : ADMIN_FN; }
const said = (c: Call): string => `${typeof c.message === 'string' ? c.message : JSON.stringify(c.message)}${c.extra === undefined ? '' : ' ' + JSON.stringify(c.extra)}`;

/** Runs `route`'s handler once (or a batch of events in one warm process) against `w`. `env` replaces ENV keys (undefined drops one). */
export function call(route: string, ask: Ask | Ask[] = {}, w: World = world(), env: Record<string, string | undefined> = {}): Run {
  const dir = mkdtempSync(join(tmpdir(), 'nh-394-'));
  const evs = Array.isArray(ask) ? ask.map((a) => eventOf(route, a)) : eventOf(route, ask);
  writeFileSync(join(dir, 'event.json'), JSON.stringify(Array.isArray(evs) ? { '@batch': evs } : evs));
  writeFileSync(join(dir, 'world.json'), JSON.stringify({ tables: structuredClone(w.tables), now: w.now ?? NOW, pageSize: 25, secrets: {}, cognito: { users: [] },
    ...(w.postmarkFail ? { postmarkFail: true } : {}), ...(w.fail ? { fail: w.fail } : {}), ...(w.land ? { landBeforeTransact: { tables: structuredClone(w.land) } } : {}) }));
  const merged: Record<string, string> = {};
  for (const [k, v] of Object.entries({ ...ENV, ...env })) if (v !== undefined) merged[k] = v;
  const r = spawnSync(process.execPath, ['--no-warnings', '--require', join(FAKE_AWS, 'cjs-hook.cjs'), '--import', join(FAKE_AWS, 'register.mjs'), join(FAKE_AWS, 'run.mjs'), fnOf(route), join(dir, 'event.json')], {
    cwd: dir, encoding: 'utf8', timeout: 60_000, maxBuffer: 64 * 1024 * 1024,
    env: { PATH: `${join(FAKE_AWS, 'bin')}:${process.env['PATH'] ?? ''}`, TEN03_WORLD: join(dir, 'world.json'), AWS_REGION: 'af-south-1', AWS_ACCESS_KEY_ID: 'nh394-fake', AWS_SECRET_ACCESS_KEY: 'nh394-fake', POWERTOOLS_DEV: 'false', POWERTOOLS_TRACE_ENABLED: 'false', ...merged },
  });
  const line = (r.stdout ?? '').split('\n').find((l) => l.startsWith('@@TEN03@@'));
  if (!line) throw new Error(`the run of ${fnOf(route).replace(REPO + '/', '')} printed no result:\n${((r.stdout ?? '') + (r.stderr ?? '')).slice(-3000)}`);
  const out = JSON.parse(line.slice('@@TEN03@@'.length));
  const response = out.response;
  let body: any = response?.body;
  try { body = typeof body === 'string' && body ? JSON.parse(body) : body; } catch { /* not JSON */ }
  const calls: Call[] = out.calls ?? [];
  return {
    status: response?.statusCode, body, raw: typeof response?.body === 'string' ? response.body : JSON.stringify(response?.body ?? null), response, responses: out.responses ?? [response],
    error: out.error, calls, tables: out.tables ?? {}, logs: calls.filter((c) => c.service === 'log').map(said),
    mails: calls.filter((c) => c.service === 'postmark' && !c.failed).map((c) => c.message),
  };
}
/** The world after a run (its tables), with the same clock unless `now` is given. */
export const after = (r: Run, now?: string, w?: World): World => ({ tables: r.tables, now: now ?? w?.now ?? NOW });

// ------------------------------------------------------------------------------------------------------------ reading a run
export const awsCalls = (r: Run): Call[] => r.calls.filter((c) => c.service !== 'log');
const WRITE = /^(PutItem|UpdateItem|DeleteItem|BatchWriteItem|TransactWriteItems)$/;
export const writes = (r: Run): Call[] => awsCalls(r).filter((c) => c.service === 'dynamodb' && WRITE.test(String(c.op)) && !c.failed);
export const rowsOf = (w: { tables: Tables }): Row[] => w.tables[TENANTS] ?? [];
export const cardOf = (w: { tables: Tables }, id: string): Row | undefined => rowsOf(w).find((x) => x.pk?.S === `TENANT#${id}` && x.sk?.S === 'PROFILE');
export const linkRows = (w: { tables: Tables }): Row[] => rowsOf(w).filter((x) => String(x.pk?.S ?? '').startsWith('REPLYLINK#'));
export const historyOf = (w: { tables: Tables }, id: string): Row[] => rowsOf(w).filter((x) => x.pk?.S === `TENANT#${id}` && String(x.sk?.S ?? '').startsWith('REPLYHISTORY#'));
/** Every row that is not A's card, B's card, a link row or a reply history row, as text (so nothing else is written). */
export const otherRows = (w: { tables: Tables }): string => JSON.stringify(Object.fromEntries(Object.entries(w.tables).map(([t, rows]) => [t, rows.filter((x) => !(
  (x.sk?.S === 'PROFILE') || String(x.pk?.S ?? '').startsWith('REPLYLINK#') || String(x.sk?.S ?? '').startsWith('REPLYHISTORY#')))])));
/** A card without the reply address fields, as sorted text (everything a reply address change must leave alone). */
export const cardRest = (w: { tables: Tables }, id: string): string => JSON.stringify(Object.entries(cardOf(w, id) ?? {}).filter(([k]) => !REPLY_FIELDS.includes(k)).sort(([x], [y]) => x.localeCompare(y)));
export const sha = (token: string): string => createHash('sha256').update(token, 'utf8').digest('hex');
const LINK_RE = new RegExp(`${APP.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/reply-address#token=([A-Za-z0-9_-]+)`);
/** The secret in the one email a run sent (from its text and its HTML, which must agree), or ''. */
export function tokenOf(r: Run): string {
  const m = r.mails[0];
  if (!m) return '';
  const t = LINK_RE.exec(String(m.TextBody ?? ''))?.[1] ?? '';
  const h = LINK_RE.exec(String(m.HtmlBody ?? ''))?.[1] ?? '';
  return t && t === h ? t : '';
}
/** A made-up secret of the right shape (43 base64url characters) that no link has. */
export const madeUp = (n = 1): string => Buffer.alloc(32, 0x40 + n).toString('base64url');

/** Company A's Administrator puts `address`; then `n` more steps can follow from its world. */
export function put(address: unknown, w: World = world(), ask: Ask = {}, env: Record<string, string | undefined> = {}): Run {
  return call(ROUTE.put, { body: { address }, ...ask }, w, env);
}
/** A world where A has `address` waiting, and its secret. */
export function waitingWith(address: string, w: World = world()): { run: Run; w: World; token: string } {
  const run = put(address, w);
  return { run, w: after(run, undefined, w), token: tokenOf(run) };
}
/** A world where A has `address` confirmed (put, then confirm). */
export function confirmedWith(address: string, w: World = world()): { w: World; token: string; at: string } {
  const p = waitingWith(address, w);
  const c = call(ROUTE.confirm, { body: { token: p.token } }, p.w);
  return { w: after(c, undefined, p.w), token: p.token, at: p.w.now ?? NOW };
}
/** The same world with A's card status set (PAUSED for a paused company). */
export function withStatus(w: World, id: string, status: string): World {
  const t = structuredClone(w.tables);
  const c = t[TENANTS]!.find((x) => x.pk?.S === `TENANT#${id}` && x.sk?.S === 'PROFILE');
  if (c) c['status'] = s(status);
  return { tables: t, now: w.now };
}
/** An ISO time `seconds` after NOW. */
export const later = (seconds: number, from = NOW): string => new Date(Date.parse(from) + seconds * 1000).toISOString();
