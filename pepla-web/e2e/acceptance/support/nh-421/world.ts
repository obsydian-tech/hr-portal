import { httpEvent, type Row, type Run, type Tables } from '../rec-03/lambda-harness';
import { AGENT_SECRET, TABLE, authorizerOf, av, fileOf, plain, rowsOf, settings, type Caller } from '../rec-03/world';
import { anyWrite, eventsOf, historyOf, sagaOf } from '../rec-03/move';
import { A, B, lock, lockPk, newOffer, person as person355, world as world355, withSecond } from '../nh-355/world';
import { key, runHandler421, type Appear, type Key } from './run';

/**
 * NH-421: the card's own world and helpers. Nothing here is application code.
 *
 * The world is NH-355's (REC-03's companies A and B with the real Standard pack, candidates in REC-03's saga shape, locked to version 1 of
 * every setting, new-shape offers and locks written the way createOffer writes them). Every run goes through ./run.ts, over this card's own
 * copy of NH-356's fake AWS (./fake-aws), so a test can make a change appear between a check and a write (a waiting decision cancelled or
 * replaced, an offer made, a stage moved, a row gone). Confirm, record and cancel Not hired run the real recordNotHired handler.
 */

export { A, B, TABLE, plain, rowsOf, sagaOf, historyOf, eventsOf, anyWrite, lock, lockPk, newOffer, withSecond, key, av };
export type { Appear, Caller, Key, Row, Run, Tables };

export const NOT_HIRED_REASON = 'ROLE_CLOSED';
export const OTHER_REASON = 'NOT_RIGHT_EXPERIENCE';
/** The time of the decision the confirmer reads, and a later one (the decision recorded again). */
export const T0 = '2026-12-01T08:00:00.000Z';
export const T1 = '2026-12-01T09:30:00.000Z';
export const REC = 'sub-rec-a';
export const REC2 = 'sub-rec2-a';
export const REC3 = 'sub-rec3-a';
export const HM = 'sub-hm-a';
export const HM2 = 'sub-hm2-a';

/** A candidate id of the card (CAND- and 26 of [0-9A-Z]). */
export const cand = (tag: string) => `CAND-${('421' + tag.toUpperCase().replace(/[^0-9A-Z]/g, '')).padEnd(26, 'X').slice(0, 26)}`;
let n = 0;
/** An offer id in createOffer's form (offer-<uuid>). */
export const offerId = () => `offer-42100000-0000-4000-8000-${String(++n).padStart(12, '0')}`;

export const sagaKey = (id: string) => key(`CANDIDATE#${id}`, 'SAGA');
/** The last read of the open-offer check (live-offer.mjs): the candidate's old-shape offer row. */
export const oldRowKey = (id: string) => key(`CANDIDATE#${id}`, 'OFFER');

/** A waiting Not hired decision as recordNotHired stores it. `over` replaces keys; `omit` leaves keys out (an older row). */
export type Waiting = Record<string, any>;
export const HM_AWAITS = { kind: 'HIRING_MANAGER', personId: HM };
export const HR_AWAITS = { kind: 'HR' };
export function waiting(over: Waiting = {}, omit: string[] = []): Waiting {
  const w: Waiting = { by: REC, reason_code: NOT_HIRED_REASON, at: T0, awaiting: HM_AWAITS, ...over };
  for (const k of omit) delete w[k];
  return w;
}

/** A candidate of `company` in `stage`, with `waiting` stored on it (undefined: no waiting decision); `seq` stores offer_seq. */
export function person(id: string, stage: string, opts: { company?: string; seq?: number; waiting?: Waiting } = {}): Row {
  const extra = { ...(opts.seq === undefined ? {} : { offer_seq: opts.seq }), ...(opts.waiting ? { not_hired_pending: opts.waiting } : {}) };
  return person355(id, stage, opts.company ?? A, extra);
}
/** NH-355's world plus `rows`. Each call hands back its own copy. */
export const world = (rows: Row[] = []): Tables => world355(rows);

// ---------------------------------------------------------------- the changes a race makes

/** One change applied once, at `when` (just after a read, or just before the first write touching a key). */
export type When = { before?: Key; after?: Key };
export type Change = { fields?: Record<string, any>; remove?: string[]; put?: Row[]; drop?: boolean };
/** A change on the candidate's saga row (and what it puts or drops). */
export function change(id: string, when: When, c: Change): Appear {
  return {
    ...when,
    ...(c.put ? { put: c.put } : {}),
    ...(c.drop ? { drop: [sagaKey(id)] } : { set: [{ key: sagaKey(id), fields: av(c.fields ?? {}), remove: c.remove ?? [] }] }),
  };
}
/** The waiting decision is cancelled. */
export const decisionGone = (id: string, when: When, extra: Change = {}) => change(id, when, { ...extra, remove: ['not_hired_pending', ...(extra.remove ?? [])] });
/** The waiting decision is cancelled and another one recorded. */
export const decisionReplaced = (id: string, when: When, w: Waiting, extra: Change = {}) =>
  change(id, when, { ...extra, fields: { ...(extra.fields ?? {}), not_hired_pending: w } });
/** The candidate's stage moves. */
export const stageMoves = (id: string, when: When, to: string, extra: Change = {}) => change(id, when, { ...extra, fields: { ...(extra.fields ?? {}), currentStage: to } });
/** The offer counter moves with no offer left (an offer made and ended, or never made). */
export const counterMoves = (id: string, when: When, to: number, extra: Change = {}) => change(id, when, { ...extra, fields: { ...(extra.fields ?? {}), offer_seq: to } });
/** An offer appears: its row (DRAFT), its lock naming it and the counter one more, all at once, as createOffer writes them. */
export function offerAppears(id: string, when: When, seqBefore?: number, extra: Change = {}): Appear {
  const o = offerId();
  return change(id, when, { ...extra, put: [newOffer(o, id, 'DRAFT'), lock(id, o)], fields: { ...(extra.fields ?? {}), offer_seq: (seqBefore ?? 0) + 1 } });
}
/** An offer made and withdrawn: the row ended, the lock empty, the counter one more. */
export function offerEnded(id: string, when: When, seqBefore?: number, extra: Change = {}): Appear {
  const o = offerId();
  return change(id, when, { ...extra, put: [newOffer(o, id, 'WITHDRAWN'), lock(id, null)], fields: { ...(extra.fields ?? {}), offer_seq: (seqBefore ?? 0) + 1 } });
}
/** The row is gone. */
export const rowGone = (id: string, when: When) => change(id, when, { drop: true });

// ---------------------------------------------------------------- calls

export const ROUTE = {
  notHired: 'POST /v1/candidates/{id}/not-hired',
  confirm: 'POST /v1/candidates/{id}/not-hired/confirm',
  cancel: 'POST /v1/candidates/{id}/not-hired/cancel',
} as const;

export type Extra = { offerAppears?: Appear[]; headers?: Record<string, string>; query?: Record<string, string> };
/** Runs one route as `caller`, as API Gateway (HTTP API, payload 2.0) hands it over. */
export function call(route: string, caller: Caller, id: string, body: unknown, t: Tables, x: Extra = {}): Run {
  const [method, template] = route.split(' ') as [string, string];
  const path = template.replace('{id}', id);
  const event = httpEvent({ authorizer: authorizerOf(caller), path: { id }, body, headers: x.headers, query: x.query });
  event.routeKey = route;
  event.rawPath = path;
  event.requestContext.routeKey = route;
  event.requestContext.http.method = method;
  event.requestContext.http.path = path;
  return runHandler421(fileOf('recordNotHired'), event, {
    tables: t, secrets: { [AGENT_SECRET]: { AWSCURRENT: 'nh421-agent-key' } }, env: settings(), ...(x.offerAppears ? { offerAppears: x.offerAppears } : {}),
  });
}
export const notHired = (caller: Caller, id: string, t: Tables, x: Extra = {}, reason = NOT_HIRED_REASON) => call(ROUTE.notHired, caller, id, { reason }, t, x);
export const confirm = (caller: Caller, id: string, t: Tables, x: Extra = {}) => call(ROUTE.confirm, caller, id, {}, t, x);
export const cancel = (caller: Caller, id: string, t: Tables, x: Extra = {}) => call(ROUTE.cancel, caller, id, {}, t, x);

export const statusOf = (r: Run) => Number(r.response?.statusCode);
export const bodyOf = (r: Run) => { try { return JSON.parse(r.response?.body ?? 'null'); } catch { return r.response?.body; } };
export const describe = (r: Run) => `${statusOf(r)} ${JSON.stringify(bodyOf(r)).slice(0, 200)}${r.error ? ` (threw ${r.error.name}: ${r.error.message.slice(0, 160)})` : ''}`;
export const conflict = (code: string) => ({ error: 'Conflict', code });

// ---------------------------------------------------------------- readers

/** The waiting decision stored on a candidate's row (plain values), or undefined. */
export const waitingOf = (t: Tables, id: string): Waiting | undefined => sagaOf(t, id)?.['not_hired_pending'];
/** The saga row of a candidate as the world holds it (AttributeValue form). */
export const sagaRow = (t: Tables, id: string): Row | undefined => (t[TABLE.state] ?? []).find((r) => plain(r)['PK'] === `CANDIDATE#${id}` && plain(r)['SK'] === 'SAGA');

/** The state-table rows that changed or appeared between two worlds (settingVersions left out). */
export function changed(before: Tables, after: Tables) {
  const k = (r: Record<string, any>) => `${r['PK']}|${r['SK']}`;
  const strip = (r: Record<string, any>) => JSON.stringify({ ...r, settingVersions: undefined });
  const old = new Map(rowsOf(before, TABLE.state).map((r) => [k(r), strip(r)]));
  const now = rowsOf(after, TABLE.state);
  const gone = [...old.keys()].filter((x) => !now.some((r) => k(r) === x)).map((x) => `${x} (gone)`);
  return [...now.filter((r) => old.get(k(r)) !== strip(r)).map(k), ...gone];
}

const WRITE_OPS = /PutItem|UpdateItem|DeleteItem|BatchWriteItem|TransactWriteItems/;
/** Every DynamoDB write call of the run, in order. */
export const dbWrites = (r: Run) => r.calls.filter((c: any) => c.service === 'dynamodb' && WRITE_OPS.test(c.op)) as any[];
const touchesSaga = (c: any, id: string) => JSON.stringify(c.input).includes(`"PK":{"S":"CANDIDATE#${id}"},"SK":{"S":"SAGA"}`);
/** The write calls that touch the candidate's saga row (the Not hired write; a settings lock write is not counted). */
export const sagaWrites = (r: Run, id: string) => dbWrites(r).filter((c) => touchesSaga(c, id) && !/^\s*SET\s+settingVersions/.test(String(c.input?.UpdateExpression ?? '')));
/** The GetItem calls of the candidate's saga row, in order. */
export const sagaReads = (r: Run, id: string) => r.calls.filter((c: any) => c.service === 'dynamodb' && c.op === 'GetItem' && touchesSaga(c, id)) as any[];
/** The condition a write sent, as a case conditionsHold can evaluate on any row. */
export const condOf = (u: any) => ({ expr: String(u?.ConditionExpression ?? ''), names: u?.ExpressionAttributeNames ?? {}, values: u?.ExpressionAttributeValues ?? {} });
