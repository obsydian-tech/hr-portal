import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  ENV_COMPANY, ENV_CONFIRM, ENV_START, FILE, NOW, REPO, ROUTE, eventOf, type Ask, type Call, type Cognito, type Env, type Tables, type World as World396,
} from '../nh-396/world';

/**
 * NH-441 (NH-396 step A leftovers), lock nh-441. The same handlers and the same fake world as NH-396 step A (../nh-396/world.ts, read
 * only: its world, form, addresses and readers are used as they are), run through this folder's own copy of the fake (./fake-aws), which
 * adds only what this card needs, each piece marked "NH-441":
 * - the person check provider's address answers as the test says (world.turnstile); every other address is still refused;
 * - requests in flight together ("@parallel") and a read barrier (world.readBarrier), so every read can come before any write;
 * - Postmark records the options its client is made with (the timeout);
 * - each request's real time taken (elapsedMs), for the provider's wait.
 * The secrets the fake Secrets Manager holds, and the ways it fails, are NH-374's (world.secrets, secretFail, secretFailTimes).
 * Every company, person, address and secret here is invented test data. Nothing reaches AWS, Cloudflare, Postmark or any AI.
 * Spec: onboarding-cards/specs/NH-441.md. Card notes: ../../cards/nh-441.md.
 */
export const FAKE_AWS = join(__dirname, 'fake-aws');
/** The secret's address the tests give TURNSTILE_SECRET_ARN (invented), and the key stored there (with spaces round it: it is trimmed). */
export const SECRET_ARN = 'arn:aws:secretsmanager:af-south-1:424556617428:secret:naleko-turnstile-nh441-AbCdEf';
export const SECRET_KEY = '0x4AAAAAAAnh441FakeSecretKeyNotReal';
export const SECRET_STORED = `  ${SECRET_KEY}\n`;
export const VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
/** signUpStart in the real person check mode (ENVIRONMENT prod, as only prod may run it with no TEST). */
export const ENV_TURNSTILE: Env = { PERSON_CHECK_MODE: 'TURNSTILE', ENVIRONMENT: 'prod', TURNSTILE_SECRET_ARN: SECRET_ARN };

export type Answer = { status?: number; body?: unknown; delayMs?: number; never?: boolean; network?: boolean };
export type World = World396 & {
  secrets?: Record<string, Record<string, string | null>>; secretFail?: 'denied' | 'timeout' | 'throttled'; secretFailTimes?: number;
  turnstile?: Answer | Answer[]; readBarrier?: { count: number; op?: string; table?: string };
  failUpdate?: { sets?: string; removes?: string; name?: string; times?: number }[];
};
export type Run = {
  status: number | undefined; body: any; raw: string; response: any; responses: any[]; bodies: any[]; error?: { name: string; message: string; stack: string };
  calls: Call[]; tables: Tables; cognito: Cognito; logs: string[]; mails: any[]; all: string; headers: Record<string, string>; elapsedMs: number[]; json: string;
};
/** The secret stored under SECRET_ARN, as the fake holds it. */
export const withSecret = (w: World, value: string | null = SECRET_STORED): World => ({ ...w, secrets: { [SECRET_ARN]: { AWSCURRENT: value } } });

const merged = (base: Record<string, string>, over: Env = {}): Record<string, string> => {
  const m: Record<string, string> = { ...base };
  for (const [k, v] of Object.entries(over)) { if (v === undefined) delete m[k]; else m[k] = v; }
  return m;
};
const said = (c: Call): string => `${typeof c.message === 'string' ? c.message : JSON.stringify(c.message)}${c.extra === undefined ? '' : ' ' + JSON.stringify(c.extra)}`;
const parse = (b: unknown): any => { try { return typeof b === 'string' && b ? JSON.parse(b) : b; } catch { return b; } };

/** Runs a handler file once, a batch one after the other in one warm process (an array), or all at once (`parallel`). */
export function runFile(file: string, event: unknown, w: World, envBase: Record<string, string>, o: { env?: Env; envCompany?: Env; parallel?: boolean } = {}): Run {
  const dir = mkdtempSync(join(tmpdir(), 'nh-441-'));
  writeFileSync(join(dir, 'event.json'), JSON.stringify(Array.isArray(event) ? { [o.parallel ? '@parallel' : '@batch']: event } : event));
  const env = merged(envBase, o.env);
  const pick = (k: keyof World) => (w[k] !== undefined ? { [k]: w[k] } : {});
  writeFileSync(join(dir, 'world.json'), JSON.stringify({
    tables: structuredClone(w.tables), cognito: structuredClone(w.cognito), now: w.now ?? NOW, pageSize: 25, secrets: w.secrets ?? {},
    ...pick('postmarkFail'), ...pick('cognitoFail'), ...pick('fail'), ...pick('lambdaFail'), ...pick('lambdaStub'), ...pick('raceBeforeWrite'), ...pick('existsOnCreate'),
    ...pick('landBeforeOp'), ...pick('secretFail'), ...pick('secretFailTimes'), ...pick('turnstile'), ...pick('readBarrier'), ...pick('failUpdate'),
    lambdaFiles: { selfSignUpCompany: FILE.company }, lambdaEnv: { selfSignUpCompany: merged(ENV_COMPANY, o.envCompany) },
  }));
  const r = spawnSync(process.execPath, ['--no-warnings', '--require', join(FAKE_AWS, 'cjs-hook.cjs'), '--import', join(FAKE_AWS, 'register.mjs'), join(FAKE_AWS, 'run.mjs'), file, join(dir, 'event.json')], {
    cwd: dir, encoding: 'utf8', timeout: 120_000, maxBuffer: 64 * 1024 * 1024,
    env: { PATH: `${join(FAKE_AWS, 'bin')}:${process.env['PATH'] ?? ''}`, TEN03_WORLD: join(dir, 'world.json'), AWS_REGION: 'af-south-1', AWS_ACCESS_KEY_ID: 'nh441-fake', AWS_SECRET_ACCESS_KEY: 'nh441-fake', POWERTOOLS_DEV: 'false', POWERTOOLS_TRACE_ENABLED: 'false', ...env },
  });
  const all = `${r.stdout ?? ''}\n${r.stderr ?? ''}`;
  const line = (r.stdout ?? '').split('\n').find((l) => l.startsWith('@@TEN03@@'));
  if (!line) throw new Error(`the run of ${file.replace(REPO + '/', '')} printed no result:\n${all.slice(-3000)}`);
  const json = line.slice('@@TEN03@@'.length);
  const out = JSON.parse(json);
  const response = out.response;
  const calls: Call[] = out.calls ?? [];
  const responses: any[] = out.responses ?? [response];
  return {
    status: response?.statusCode, body: parse(response?.body), raw: typeof response?.body === 'string' ? response.body : JSON.stringify(response ?? null), response, responses,
    bodies: responses.map((x) => ({ status: x?.statusCode, body: parse(x?.body) })), error: out.error, calls, tables: out.tables ?? {}, cognito: out.cognito ?? { users: [] },
    logs: calls.filter((c) => c.service === 'log').map(said), mails: calls.filter((c) => c.service === 'postmark' && !c.failed).map((c) => c.message),
    all: all.split('\n').filter((l) => !l.startsWith('@@TEN03@@')).join('\n'), headers: response?.headers ?? {}, elapsedMs: out.elapsedMs ?? [], json,
  };
}
/** The public route `route` once, a batch one after the other (an array), or all at once (`parallel`). */
export function call(route: string, ask: Ask | Ask[], w: World, env: Env = {}, parallel = false): Run {
  const file = route === ROUTE.start ? FILE.start : FILE.confirm;
  const base = route === ROUTE.start ? ENV_START : ENV_CONFIRM;
  const evs = Array.isArray(ask) ? ask.map((a) => eventOf(route, a)) : eventOf(route, ask);
  return runFile(file, evs, w, base, { env, parallel });
}
export const start = (body: unknown, w: World, env: Env = {}, ask: Ask = {}): Run => call(ROUTE.start, { body, ...ask }, w, env);
export const confirm = (body: unknown, w: World, env: Env = {}, ask: Ask = {}): Run => call(ROUTE.confirm, { body, ...ask }, w, env);
/** Several confirms in flight at once, each read held until all have read (every read before any write). */
export const confirmsAtOnce = (bodies: unknown[], w: World, env: Env = {}): Run =>
  call(ROUTE.confirm, bodies.map((body) => ({ body })), { ...w, readBarrier: { count: bodies.length, op: 'GetItem' } }, env, true);
/** The world after a run, at `now` (default: the same clock). */
export const after = (r: Run, now: string, w?: World): World => ({ tables: r.tables, cognito: r.cognito, now, ...(w?.secrets ? { secrets: w.secrets } : {}) });
export const http = (r: Run): Call[] => r.calls.filter((c) => c.service === 'http');
export const secretReads = (r: Run): Call[] => r.calls.filter((c) => c.service === 'secretsmanager');
export { ROUTE, REPO };
