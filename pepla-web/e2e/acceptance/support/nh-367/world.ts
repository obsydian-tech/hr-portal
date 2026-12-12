import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { httpEvent, type Row, type Run, type Tables } from '../rec-14/lambda-harness';
import { authorizerOf, av, fileOf, type Caller } from '../rec-02/world';
import {
  A, B, C, EMPLOYEES, K, KC, P, R, SUB, TABLE, UPLOAD_BUCKET, at, bodyOf, describe, employeeIdOf, env as env06, ok, plain, poolUsers, rowsOf,
} from '../rec-06/world';
import { KT, world as world061 } from '../rec-06.1/world';
import { REPO, runHandler, type Extra } from './lambda-harness';

/**
 * NH-367 (ER-03): an accepted offer creates the person record in the same save. Spec onboarding-cards/specs/NH-367.md (spec check passed in
 * two rounds, F-1 to F-7 in). The world is REC-06.1's (support/rec-06.1/world.ts: REC-06's candidates in Offer, companies A and B, the
 * employees table, the sign-in pool) plus an empty core-people table. Every call runs the real manageOffers in a fresh Node process against
 * ./fake-aws at a fixed time. CORE_PEOPLE_TABLE is set to a name no code could guess (CORE), so the build must read the setting.
 */
export { A, B, C, EMPLOYEES, K, KC, KT, P, R, REPO, SUB, TABLE, at, av, bodyOf, describe, employeeIdOf, ok, plain, rowsOf };
export type { Caller, Row, Run, Tables };
export const CORE = 'nh367-core-people-under-test';
export const ITEMS_FILE = join(REPO, 'lambda', 'shared', 'people-items.mjs');
export const EVENTS_FILE = join(REPO, 'lambda', 'shared', 'people-events.mjs');
export const HAND_OVER_FILE = join(REPO, 'lambda', 'shared', 'people-hand-over.mjs');
export const OFFERS_FILE = join(REPO, 'lambda', 'shared', 'recruitment-actions', 'offers.mjs');

let base: Tables | undefined;
/** REC-06.1's world plus an empty core-people table. Each call hands back its own copy. */
export function world(): Tables {
  if (!base) base = { ...world061(), [CORE]: [] };
  return structuredClone(base);
}

// ---------------------------------------------------------------- runs

export type Opts = { now?: string; headers?: Record<string, string>; query?: Record<string, string>; extra?: Extra; env?: Record<string, string | undefined>; body?: Record<string, unknown>; asBefore?: boolean };
/** The Lambda's settings: REC-06's, plus CORE_PEOPLE_TABLE (a `undefined` in o.env takes a setting away). */
export const settings = (o: Opts) => {
  const e: Record<string, string | undefined> = { ...env06(o.now, {}), CORE_PEOPLE_TABLE: CORE, ...(o.env ?? {}) };
  return e;
};
const extraOf = (o: Opts): Extra => ({ cognito: { users: poolUsers() }, ...(o.extra ?? {}) });

export function call(handler: string, routeKey: string, who: Caller, a: { id?: string; body?: unknown }, t: Tables, o: Opts = {}): Run {
  const [method, route] = routeKey.split(' ') as [string, string];
  const path = a.id === undefined ? undefined : { id: a.id };
  const event = httpEvent({ authorizer: authorizerOf(who), path, query: o.query, body: a.body, headers: o.headers });
  const raw = route.replace('{id}', encodeURIComponent(a.id ?? ''));
  event.routeKey = routeKey;
  event.rawPath = raw;
  event.requestContext.routeKey = routeKey;
  event.requestContext.http.method = method;
  event.requestContext.http.path = raw;
  return runHandler(fileOf(handler), event, t, settings(o), extraOf(o), o.asBefore ?? false);
}
export const OFFERS = 'manageOffers';
export const act = (route: string, who: Caller, id: string, body: unknown, t: Tables, o: Opts = {}) => call(OFFERS, route, who, { id, body }, t, o);

export const START = '2027-01-04';
export const CONFIRMED = '2027-01-11';
const PDF = { file_name: 'Signed offer.pdf', content_type: 'application/pdf', file_size: 245_760 };
export type Sent = { t: Tables; id: string; candidate: string; key: string; company: string; s3: { bucket: string; objects: Record<string, { size: number; contentType: string }> } };

/** Takes `candidate`'s offer to SENT through REC-05's routes (draft, submit, approve, send) and uploads a signed copy, from second n0. */
export function sentOffer(t0: Tables, candidate: string, n0: number, company: string = A): Sent {
  const drafter = company === B ? C.recB : C.recA;
  const approver = company === B ? C.apprB : C.apprA;
  const must = (what: string, r: Run) => {
    if (!ok(r)) throw new Error(`building ${candidate}'s offer: ${what} failed (${describe(r)})`);
    return r;
  };
  let r = must('draft', call(OFFERS, R.create, drafter, { body: { candidate_id: candidate, salary: 412000, start_date: START, expiry_date: '2026-12-10' } }, t0, { now: at(n0) }));
  const id = bodyOf(r).offer_id as string;
  r = must('submit', act(R.submit, drafter, id, {}, r.tables, { now: at(n0 + 1) }));
  r = must('approve', act(R.approve, approver, id, { version: bodyOf(r).version }, r.tables, { now: at(n0 + 2) }));
  r = must('send', act(R.send, drafter, id, {}, r.tables, { now: at(n0 + 3) }));
  const up = must('signed upload', act(R.upload, drafter, id, PDF, r.tables, { now: at(n0 + 4) }));
  const key = bodyOf(up).signed_key as string;
  return { t: up.tables, id, candidate, key, company, s3: { bucket: UPLOAD_BUCKET, objects: { [key]: { size: PDF.file_size, contentType: PDF.content_type } } } };
}
export const acceptBody = (s: Sent, extra: Record<string, unknown> = {}) => ({ answer: 'ACCEPTED', signed_key: s.key, confirmed_start_date: CONFIRMED, ...extra });
export function accept(who: Caller, s: Sent, t: Tables, n: number, o: Opts = {}): Run {
  return act(R.answer, who, s.id, acceptBody(s, o.body ?? {}), t, { now: at(n), ...o, extra: { s3: s.s3, ...(o.extra ?? {}) } });
}

// ---------------------------------------------------------------- reading a run

export const coreRows = (t: Tables) => (t[CORE] ?? []).map(plain) as Record<string, any>[];
export const coreRaw = (t: Tables) => t[CORE] ?? [];
/** Every DynamoDB call of a run (log lines and other services left out). */
export const dynamoCalls = (r: Run) => r.calls.filter((c: any) => c.service === 'dynamodb');
/** Each TransactWriteItems call's items, in order. */
export const transactions = (r: Run): any[][] => dynamoCalls(r).filter((c: any) => c.op === 'TransactWriteItems').map((c: any) => c.input.TransactItems);
/** The table an item of a transaction writes. */
export const tableOfItem = (i: any) => (Object.values(i)[0] as any).TableName as string;
/** Every call of a run that names the core-people table, and the TransactWriteItems calls that hold one of its items. */
export const coreCalls = (r: Run) => dynamoCalls(r).filter((c: any) => c.table === CORE || (c.op === 'TransactWriteItems' && c.input.TransactItems.some((i: any) => tableOfItem(i) === CORE)) || JSON.stringify(c.input ?? {}).includes(CORE));
export const eventsOf = (r: Run, type?: string) => r.calls.filter((c: any) => c.service === 'events' && (!type || c.detailType === type));
export const statusOf = (r: Run) => r.response?.statusCode as number | undefined;
/** The run's answer as [status, body]. */
export const answerOf = (r: Run) => [statusOf(r), bodyOf(r)];
/** Each table's rows as JSON text, for "nothing changed" checks. */
export const snapshot = (t: Tables) => Object.fromEntries(Object.entries(t).map(([k, rows]) => [k, rows.map((x) => JSON.stringify(x)).sort()]));

// ---------------------------------------------------------------- NH-365's builder and event mapping (the real modules)

type Mod = Record<string, any>;
const loaded: Record<string, Mod> = {};
async function mod(file: string): Promise<Mod> {
  if (!loaded[file]) {
    if (!existsSync(file)) throw new Error(`${file} does not exist`);
    loaded[file] = await import(pathToFileURL(file).href);
  }
  return loaded[file]!;
}
export const builder = () => mod(ITEMS_FILE);
export const events = () => mod(EVENTS_FILE);
