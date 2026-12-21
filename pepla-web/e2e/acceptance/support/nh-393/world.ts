import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPO } from '../infra-harness';
import { httpEvent, jwtAuthorizer } from '../ten-02/lambda-harness';
import { A, B, NAME, SUB, TENANTS, card, claims as claims391, world as world391, type Who } from '../nh-391/world';
import type { Call, Cognito, Row, Tables } from '../nh-390/world';

/**
 * NH-393 (MT-07) step A: the company logo server. Each call runs the real companyLogo handler once, in a fresh Node process (a cold
 * Lambda), against ./fake-aws (nh-391's, with S3 holding bytes and recording spies on the handler's zlib, pngjs and jpeg-js). The
 * handler runs out of the package CI builds (python3 scripts/ci/build-lambdas.py companyLogo, unzipped), so its packages are the
 * ones its package-lock.json installs and the shared files sit where Lambda finds them. Nothing reaches AWS or any AI.
 * Companies A ("Kestrel Freight (Pty) Ltd") and B ("Umoya Water Co") and their sign-ins are nh-391's (support/nh-391/world.ts).
 * Spec: onboarding-cards/specs/NH-393.md step A. Card: cards/nh-393.md.
 */
export { A, B, NAME, SUB, TENANTS, card };
export type { Call, Row, Tables, Who };
export const FAKE_AWS = join(__dirname, 'fake-aws');
export const PICTURES = join(__dirname, 'pictures');
export const FOLDER = join(REPO, 'lambda', 'companyLogo');
export const COMPANY_READ = join(REPO, 'lambda', 'getCompanyModules', 'index.mjs');
export const WAITING = 'nh393-logo-waiting-under-test';
export const LOGOS = 'nh393-company-logos-under-test';
export const DOCUMENTS = 'nh393-documents-store-under-test';
export const BASE = 'https://d393logos.cloudfront.example';
export const NOW = '2026-12-15T08:00:00.000Z';
export const MB = 1048576;

export type S3 = { buckets: Record<string, Record<string, { b64: string; contentType?: string; cacheControl?: string }>> };
export type World = { tables: Tables; cognito: Cognito; s3: S3 };
export type Run = {
  response: any; error?: { name?: string; message: string; stack?: string }; calls: Call[]; logs: string[]; tables: Tables; cognito: Cognito; s3: S3;
  status?: number; body?: any; raw: string; all: string; ms?: number; growthMB?: number;
};

/** nh-391's two companies (A founding, B), with an empty waiting place, pictures store and a documents store holding one file. */
export function world(o: { cardA?: Row; cardB?: Row; rows?: Row[]; s3?: S3 } = {}): World {
  const w = world391({ cardA: o.cardA, cardB: o.cardB, rows: o.rows });
  return {
    tables: w.tables, cognito: w.cognito,
    s3: o.s3 ?? { buckets: { [WAITING]: {}, [LOGOS]: {}, [DOCUMENTS]: { 'uploads/emp-1/NATIONAL_ID/doc_1_id.pdf': { b64: Buffer.from('%PDF id').toString('base64'), contentType: 'application/pdf' } } } },
  };
}
/** The settings Terraform gives companyLogo (plus the documents store's name, which it must never use). */
export function env(extra: Record<string, string> = {}): Record<string, string> {
  return { TENANTS_TABLE: TENANTS, LOGO_WAITING_BUCKET: WAITING, LOGO_BUCKET: LOGOS, LOGO_BASE_URL: BASE, UPLOAD_BUCKET: DOCUMENTS, LEGACY_TENANT_ID: A, ...extra };
}

export const picture = (name: string): Buffer => readFileSync(join(PICTURES, name));
/** A world with `bytes` waiting at waiting/<company>/<uploadId>, as the browser's PUT leaves it. */
export function waiting(w: World, company: string, uploadId: string, bytes: Buffer, contentType = 'image/png'): World {
  const s3 = structuredClone(w.s3);
  (s3.buckets[WAITING] ??= {})[`waiting/${company}/${uploadId}`] = { b64: bytes.toString('base64'), contentType };
  return { ...w, s3 };
}
export const objects = (w: { s3: S3 }, bucket: string) => Object.keys(w.s3.buckets?.[bucket] ?? {}).sort();
export const bytesAt = (w: { s3: S3 }, bucket: string, key: string): Buffer | undefined => {
  const o = w.s3.buckets?.[bucket]?.[key];
  return o ? Buffer.from(o.b64, 'base64') : undefined;
};

// ---- the package, built as CI builds it ------------------------------------------------------------------------------------------
type Built = { built: boolean; log: string; dir: string; handler: string; entries: string[] };
let built: Built | undefined;
const skipModules = (src: string) => !/[\\/]node_modules([\\/]|$)/.test(src);
/** python3 scripts/ci/build-lambdas.py companyLogo in a copy of lambda/ (companyLogo and shared only), unzipped. Once per worker. */
export function bundle(): Built {
  if (built) return built;
  const root = mkdtempSync(join(tmpdir(), 'nh-393-build-'));
  for (const rel of ['scripts/ci/build-lambdas.py', 'lambda/companyLogo', 'lambda/shared']) {
    const from = join(REPO, rel);
    if (existsSync(from)) cpSync(from, join(root, rel), { recursive: true, filter: skipModules });
  }
  const run = spawnSync('python3', ['scripts/ci/build-lambdas.py', 'companyLogo'], { cwd: root, encoding: 'utf8', timeout: 300_000 });
  const zip = join(root, 'dist', 'lambdas', 'companyLogo.zip');
  const dir = join(root, 'unzipped');
  let entries: string[] = [];
  if (existsSync(zip)) {
    const ls = spawnSync('python3', ['-I', '-c', 'import sys,zipfile;z=zipfile.ZipFile(sys.argv[1]);z.extractall(sys.argv[2]);print("\\n".join(z.namelist()))', zip, dir], { encoding: 'utf8' });
    entries = ls.stdout.split('\n').filter(Boolean);
  }
  built = { built: existsSync(zip), log: `${run.stdout ?? ''}${run.stderr ?? ''}`.slice(-1500), dir, handler: join(dir, 'index.mjs'), entries };
  return built;
}

// ---- events ----------------------------------------------------------------------------------------------------------------------
export const ROUTES = {
  link: ['POST', '/v1/admin/company/logo/upload-link'],
  save: ['POST', '/v1/admin/company/logo'],
  remove: ['DELETE', '/v1/admin/company/logo'],
} as const;
export type Route = keyof typeof ROUTES;
/** The JWT claims of an ID token (nh-391's people); `over` replaces any claim, e.g. groups or token_use. */
export const claims = (who: Who, over: Record<string, unknown> = {}) => claims391(who, over);
export type Ask = { who?: Who; claims?: Record<string, unknown>; body?: unknown; rawBody?: string; query?: Record<string, string>; headers?: Record<string, string> };
export function event(route: Route, a: Ask = {}): any {
  const [method, path] = ROUTES[route];
  const e = httpEvent({ authorizer: jwtAuthorizer(a.claims ?? claims(a.who ?? 'adminA')), body: a.rawBody ?? a.body, query: a.query, headers: a.headers });
  e.requestContext.http.method = method;
  e.requestContext.http.path = path;
  e.requestContext.routeKey = `${method} ${path}`;
  e.routeKey = `${method} ${path}`;
  e.rawPath = path;
  if (a.rawBody !== undefined) e.body = a.rawBody;
  return e;
}
export type Opts = { world?: World; fail?: unknown; extra?: Record<string, unknown>; env?: Record<string, string>; now?: string };
const logsOf = (calls: Call[]) => calls.filter((c) => c.service === 'log').map((c) => `${c.level} ${typeof c.message === 'string' ? c.message : JSON.stringify(c.message)}`);

/** Any handler file, once, in a fresh process, against ./fake-aws. */
export function runFile(file: string, ev: unknown, o: Opts = {}, settings: Record<string, string> = env()): Run {
  const w = o.world ?? world();
  const dir = mkdtempSync(join(tmpdir(), 'nh-393-'));
  const worldFile = join(dir, 'world.json');
  const eventFile = join(dir, 'event.json');
  writeFileSync(worldFile, JSON.stringify({ tables: w.tables, secrets: {}, cognito: w.cognito, s3: w.s3, now: o.now ?? NOW, ...(o.fail ? { fail: o.fail } : {}), ...(o.extra ?? {}) }));
  writeFileSync(eventFile, JSON.stringify(ev));
  const r = spawnSync(process.execPath, ['--no-warnings', '--expose-gc', '--require', join(FAKE_AWS, 'cjs-hook.cjs'), '--import', join(FAKE_AWS, 'register.mjs'), join(FAKE_AWS, 'run.mjs'), file, eventFile], {
    cwd: dir, encoding: 'utf8', timeout: 120_000, maxBuffer: 256 * 1024 * 1024,
    env: { PATH: process.env['PATH'] ?? '', TEN03_WORLD: worldFile, AWS_REGION: 'af-south-1', AWS_ACCESS_KEY_ID: 'nh393-fake', AWS_SECRET_ACCESS_KEY: 'nh393-fake', POWERTOOLS_DEV: 'false', POWERTOOLS_TRACE_ENABLED: 'false', ...settings, ...(o.env ?? {}) },
  });
  const all = `${r.stdout ?? ''}\n${r.stderr ?? ''}`;
  const line = (r.stdout ?? '').split('\n').find((l) => l.startsWith('@@TEN03@@'));
  if (!line) return { response: undefined, error: { name: 'NoResult', message: all.slice(-3000) }, calls: [], logs: [], tables: w.tables, cognito: w.cognito, s3: w.s3, all, raw: '' };
  const out = JSON.parse(line.slice('@@TEN03@@'.length));
  const calls = (out.calls ?? []) as Call[];
  const logs = logsOf(calls);
  const response = out.response;
  const raw = typeof response?.body === 'string' ? response.body : JSON.stringify(response ?? null);
  let body: any = raw;
  try { body = JSON.parse(raw); } catch { /* not JSON */ }
  return { response, error: out.error, calls, logs, tables: out.tables ?? w.tables, cognito: out.cognito ?? w.cognito, s3: out.s3 ?? w.s3, all: [raw, ...logs].join('\n'), status: Number(response?.statusCode), body, raw, ms: out.ms, growthMB: out.growthMB };
}
/** One real call of companyLogo (the built package), once, in a fresh process. */
export function call(route: Route, a: Ask = {}, o: Opts = {}): Run {
  const b = bundle();
  if (!b.built) return { response: undefined, error: { name: 'NotBuilt', message: `build-lambdas.py companyLogo did not build: ${b.log}` }, calls: [], logs: [], tables: (o.world ?? world()).tables, cognito: (o.world ?? world()).cognito, s3: (o.world ?? world()).s3, all: '', raw: '' };
  return runFile(b.handler, event(route, a), o);
}
export const link = (body: unknown, a: Ask = {}, o: Opts = {}) => call('link', { ...a, body }, o);
export const save = (body: unknown, a: Ask = {}, o: Opts = {}) => call('save', { ...a, body }, o);
export const remove = (a: Ask = {}, o: Opts = {}) => call('remove', a, o);
/** The "my company" read (GET /v1/company on getCompanyModules), from the repo, with the logos address set. */
export function myCompany(a: { who?: Who; claims?: Record<string, unknown> } = {}, o: Opts = {}): Run {
  const e = httpEvent({ authorizer: jwtAuthorizer(a.claims ?? claims(a.who ?? 'adminA')) });
  e.requestContext.http.method = 'GET';
  e.requestContext.http.path = '/v1/company';
  e.requestContext.routeKey = 'GET /v1/company';
  e.routeKey = 'GET /v1/company';
  e.rawPath = '/v1/company';
  return runFile(COMPANY_READ, e, o, { TENANTS_TABLE: TENANTS, LOGO_BASE_URL: BASE, LEGACY_TENANT_ID: A });
}
export const after = (r: Run): World => ({ tables: r.tables, cognito: r.cognito, s3: r.s3 });

// ---- reading a run ---------------------------------------------------------------------------------------------------------------
export const plain = (r: Row): Record<string, any> => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v?.S ?? v?.N ?? v?.BOOL ?? v?.SS ?? v?.L ?? v?.M ?? (v?.NULL ? null : v)]));
export const cardRow = (w: { tables: Tables }, id: string) => (w.tables[TENANTS] ?? []).find((r) => r['pk']?.S === `TENANT#${id}` && r['sk']?.S === 'PROFILE');
export const cardOf = (w: { tables: Tables }, id: string) => { const r = cardRow(w, id); return r ? plain(r) : undefined; };
export const historyOf = (w: { tables: Tables }, id: string) => (w.tables[TENANTS] ?? []).map(plain).filter((r) => r['pk'] === `TENANT#${id}` && String(r['sk']).startsWith('HISTORY#'));
export const changesOf = (line: Record<string, any>) => ((line['changes'] ?? []) as any[]).map((c) => ({ field: c.M.field.S, from: c.M.from.NULL ? null : c.M.from.S, to: c.M.to.NULL ? null : c.M.to.S }));
export const awsCalls = (r: Run) => r.calls.filter((c) => !['log', 'http', 'spy'].includes(c.service as string) && c.op !== 'GetObject:body');
export const s3Calls = (r: Run) => r.calls.filter((c) => c.service === 's3');
export const spies = (r: Run) => r.calls.filter((c) => c.service === 'spy');
export const writes = (r: Run) => r.calls.filter((c) => c.service === 'dynamodb' && /^(PutItem|UpdateItem|DeleteItem|BatchWriteItem|TransactWriteItems)$/.test(c.op ?? ''));
export const header = (r: Run, name: string) => Object.entries(r.response?.headers ?? {}).find(([k]) => k.toLowerCase() === name.toLowerCase())?.[1];
