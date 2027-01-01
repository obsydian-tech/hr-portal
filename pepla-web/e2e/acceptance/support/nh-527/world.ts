import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { REPO } from '../infra-harness';

/** NH-527: the made-up people and phones, and the helpers that send a request to the real myPhones on the stand-in AWS. Everything is invented. */
export const A = 'ten_a5270c0mpanya000000000000a';
export const B = 'ten_b5270c0mpanyb000000000000b';
export const NOW = '2027-01-11T07:14:05.123Z';
/** Moments in seconds, all before NOW. */
export const SIGNED_IN = Math.floor(Date.parse('2027-01-09T06:30:07.000Z') / 1000);
export const LATER = SIGNED_IN + 3600;
export const LATEST = SIGNED_IN + 7200;
export const DAYS_30 = 30 * 24 * 3600;
export const iso = (seconds: number) => new Date(seconds * 1000).toISOString();

const hex = (seed: string, length: number): string => {
  let out = '';
  for (let i = 0; out.length < length; i++) out += createHash('sha256').update(`nh527 ${seed} ${i}`).digest('hex');
  return out.slice(0, length);
};
/** A made-up phone address. Lower case, with letters in it, so upper case is another text. */
export const phone = (seed = 'one', length = 64) => hex(seed, length);
export const hashOf = (token: string) => createHash('sha256').update(token.toLowerCase(), 'utf8').digest('hex');

export type Claims = Record<string, unknown>;
export type Person = { claims: Claims };
/** The claims as this kind of API hands them over: everything as text, the groups as "[a b]", auth_time as digits. */
export const person = (name: string, tenant: string | null = A, more: Claims = {}): Person => ({
  claims: {
    sub: `sub-${name}-5270-4c1e`, token_use: 'id', email: `${name}@nh527.example`, email_verified: 'true', given_name: `Given${name}`, 'cognito:groups': '[employee]', 'cognito:username': `user-${name}`,
    auth_time: String(SIGNED_IN), iat: String(SIGNED_IN), ...(tenant ? { tenant_id: tenant } : {}), ...more,
  },
});
export const withClaims = (p: Person, more: Claims): Person => { const claims = { ...p.claims, ...more }; for (const k of Object.keys(claims)) if (claims[k] === undefined) delete claims[k]; return { claims }; };
export const at = (p: Person, seconds: number): Person => withClaims(p, { auth_time: String(seconds) });
export const subOf = (p: Person) => String(p.claims['sub']);
export const sipho = person('sipho');
export const zodwa = person('zodwa');
export const bongani = person('bongani', B);

export const REGISTER = 'PUT /v1/me/phones';
export const REMOVE = 'POST /v1/me/phones/remove';
export type Step = { event: Record<string, any>; now: string; fail?: { name: string; message: string } };
export type More = { now?: string; fail?: Step['fail']; event?: Record<string, unknown> };
/** `body` is sent as it is when it is text, else as JSON; undefined sends none. */
export function ask(route: string, by: Person | null, body: unknown, more: More = {}): Step {
  const [method, path] = route.split(' ') as [string, string];
  return {
    now: more.now ?? NOW, ...(more.fail ? { fail: more.fail } : {}),
    event: {
      version: '2.0', routeKey: route, rawPath: path, rawQueryString: '', headers: { 'content-type': 'application/json' }, isBase64Encoded: false,
      requestContext: { http: { method, path, sourceIp: '203.0.113.9' }, routeKey: route, stage: '$default', ...(by ? { authorizer: { jwt: { claims: by.claims, scopes: null } } } : {}) },
      ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }), ...more.event,
    },
  };
}
export const register = (by: Person | null, token: unknown = phone(), service: unknown = 'live', more: More = {}): Step => ask(REGISTER, by, { token, service }, more);
export const remove = (by: Person | null, token: unknown = phone(), more: More = {}): Step => ask(REMOVE, by, { token }, more);

export type Av = Record<string, unknown>;
export type StoredRow = Record<string, Av>;
export type Call = { service: string; op: string; input: any; error?: string };
export type Result = { value?: { statusCode: number; headers?: Record<string, string>; body?: string }; threw?: { name: string; message: string }; calls: Call[]; lines: string[]; rows: StoredRow[] };
export function start(steps: Step[], env?: Record<string, string>): { load: { name: string; message: string } | null; results: Result[] } {
  const r = spawnSync(process.execPath, ['--import', join(__dirname, '..', 'nh-458', 'stand-in', 'register.mjs'), join(__dirname, 'play.mjs')], {
    input: JSON.stringify({ repo: REPO, env, steps }), encoding: 'utf8', timeout: 60_000, maxBuffer: 64 * 1024 * 1024,
  });
  const last = r.stdout.trim().split('\n').at(-1) ?? '';
  try { return JSON.parse(last); } catch { throw new Error(`the player gave no answer (${r.status}): ${r.stderr.slice(0, 1500)}`); }
}
export const statusOf = (r: Result) => (r.threw ? `threw ${r.threw.name}` : r.value?.statusCode);
export const bodyOf = (r: Result): any => { try { return JSON.parse(r.value?.body ?? ''); } catch { return r.value?.body; } };
export const answerOf = (r: Result) => [statusOf(r), bodyOf(r)];
