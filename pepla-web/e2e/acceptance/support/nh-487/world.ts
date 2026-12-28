import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { PoolUser } from '../rec-14/lambda-harness';
import { httpEvent, type Run } from '../rec-14/lambda-harness';
import { TENANTS, authorizerOf, fileOf } from '../rec-02/world';
import * as r06 from '../rec-06/world';
import type { Caller, Row, Tables } from '../rec-06/world';

/**
 * NH-487: the world of "Try again" (spec onboarding-cards/specs/NH-487.md). REC-06's rows, people and stand-ins for AWS (not changed), run through
 * ./run.mjs so that a try can be cut off part way, a call can fail or be sent twice, and two tries can run at the same time. Every call is the real
 * handler in a fresh Node process at a fixed time. Every person, address and salary is invented test data.
 */
export { TENANTS };
const REC06 = join(__dirname, '..', 'rec-06', 'fake-aws');
const HERE = __dirname;
/** The table that keeps the request keys of Register, as Terraform names it (the offers have their own, in REC-05's settings). */
export const KEYS_TABLE = 'naleko-idempotency-keys';
export const INVITES = 'employee_invites';
export const CORE = 'naleko-people-dev-core-people';
export const BUS = 'naleko-onboarding';

/** `maybe` (child lock nh-487.2, NH-490): the trouble may also not happen, for a call the code before a card does not make. Left out, it must happen. */
export type Trouble = { what: 'fails' | 'finds nothing' | 'answer lost' | 'sent twice' | 'cut before' | 'cut after'; op?: string[]; table: string; nth?: number; maybe?: boolean };
/** Everything that is kept between two tries: the tables and the sign-in pool. */
export type State = { t: Tables; users: PoolUser[] };
export type Tried = Run & { state: State; cut: boolean };
export type Ask = { who: Caller; route: string; id?: string; body: unknown; key?: string | null; headers?: Record<string, string> };
/** `sfn` (child lock nh-487.2, NH-490): how Step Functions answers a start (./client-sfn.mjs). */
export type How = { now: string; trouble?: Trouble[]; s3?: unknown; env?: Record<string, string>; sfn?: { mode: 'taken' | 'denied' | 'busy' } };

export function fresh(): State {
  const t = r06.world();
  for (const name of [KEYS_TABLE, INVITES, CORE]) t[name] = [];
  return { t, users: r06.poolUsers() };
}

function eventOf(a: Ask) {
  const [method, route] = a.route.split(' ') as [string, string];
  const headers = { ...(a.key === null || a.key === undefined ? {} : { 'idempotency-key': a.key }), ...(a.headers ?? {}) };
  const event = httpEvent({ authorizer: authorizerOf(a.who), path: a.id === undefined ? undefined : { id: a.id }, body: a.body, headers });
  const raw = route.replace('{id}', encodeURIComponent(a.id ?? ''));
  event.routeKey = a.route;
  event.rawPath = raw;
  Object.assign(event.requestContext, { routeKey: a.route });
  Object.assign(event.requestContext.http, { method, path: raw });
  return event;
}

/** Runs the asks at the same time in one process (one ask: a plain call). Gives one result per ask; they share the calls and the state after. */
export function together(handler: string, asks: Ask[], s: State, how: How): Tried[] {
  const dir = mkdtempSync(join(tmpdir(), 'nh-487-'));
  const [world, events, result] = ['world.json', 'events.json', 'result.json'].map((f) => join(dir, f)) as [string, string, string];
  writeFileSync(world, JSON.stringify({ tables: s.t, secrets: {}, pageSize: 4, cognito: { users: s.users }, trouble: how.trouble ?? [], s3: how.s3 ?? { bucket: r06.UPLOAD_BUCKET, objects: {} }, ...(how.sfn ? { sfn: how.sfn } : {}) }));
  writeFileSync(events, JSON.stringify(asks.map(eventOf)));
  const register = handler === 'createEmployee' ? {
    IDEMPOTENCY_TABLE: KEYS_TABLE, INVITES_TABLE: INVITES, EVENT_BUS_NAME: BUS, LOGIN_URL: 'https://nh487.example/sign-in', APP_URL: 'https://nh487.example',
    KMS_KEY_ARN: 'arn:aws:kms:af-south-1:000000000000:key/nh487-fake', SFN_STATE_MACHINE_ARN: 'arn:aws:states:af-south-1:000000000000:stateMachine:nh487-fake',
  } : {};
  const run = ['--no-warnings', '--require', join(REC06, 'cjs-hook.cjs'), '--import', join(REC06, 'register.mjs'), '--import', join(HERE, 'register.mjs'), join(HERE, 'run.mjs')];
  execFileSync(process.execPath, [...run, fileOf(handler), events, result], {
    cwd: dir, encoding: 'utf8', timeout: 30_000,
    env: {
      PATH: process.env['PATH'] ?? '', TEN03_WORLD: world, AWS_REGION: 'af-south-1', AWS_ACCESS_KEY_ID: 'nh487-fake', AWS_SECRET_ACCESS_KEY: 'nh487-fake',
      POWERTOOLS_DEV: 'false', POWERTOOLS_TRACE_ENABLED: 'false', ...r06.env(how.now, { ...register, ...(how.env ?? {}) }),
    },
  });
  const out = JSON.parse(readFileSync(result, 'utf8'));
  rmSync(dir, { recursive: true, force: true });
  for (const x of out.trouble) if (!x.done && !x.maybe) throw new Error(`the trouble never happened: ${JSON.stringify(x)}`);
  const state: State = { t: out.tables, users: out.cognito.users };
  return asks.map((_a, i) => ({ response: out.answers[i]?.response, error: out.answers[i]?.error, calls: out.calls, tables: out.tables, state, cut: out.cut }));
}
export const once = (handler: string, ask: Ask, s: State, how: How): Tried => together(handler, [ask], s, how)[0]!;

/** The state with one table's rows changed by `edit` (a copy). */
export function edited(s: State, table: string, edit: (rows: Row[]) => Row[]): State {
  const c = structuredClone(s);
  c.t[table] = edit(c.t[table] ?? []);
  return c;
}
