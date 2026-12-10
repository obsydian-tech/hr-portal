import { httpEvent, type Row, type Run, type Tables } from '../rec-03/lambda-harness';
import { AGENT_SECRET, TABLE, authorizerOf, av, fileOf, plain, rowsOf, settings, type Caller } from '../rec-03/world';
import { anyWrite, eventsOf, historyOf, logsOf, sagaOf, setSetting } from '../rec-03/move';
import { A, B, FIRST, LAST, lock, lockPk, newOffer, person as person355, world as world355, withSecond } from '../nh-355/world';
import { WHO, claimsOf, handlerOf, proposal, settings as settings10, tables as tables10, type Who } from '../rec-10/harness';
import { key, runHandler356, type Appear, type CancelTx, type Key } from './run';

/**
 * NH-356: the card's own world and helpers. Nothing here is application code.
 *
 * The world is NH-355's (REC-03's companies A and B with the real Standard pack, candidates in REC-03's saga shape, new-shape offers and
 * locks written the way createOffer writes them) plus an empty roles table. Every run goes through ./run.ts, over this card's own copy of
 * the fake AWS (./fake-aws, D-356.9), so a test can make an offer appear between a check and its write (offerAppears) or cancel a
 * transaction with one exact reasons shape (cancelTx). The move runs the real advanceCandidateStage; Not hired, confirm and cancel the
 * real recordNotHired; create offer the real manageOffers; Batsi's proposals the real runApprovedAction over REC-10's world.
 */

export { A, B, FIRST, LAST, TABLE, plain, rowsOf, sagaOf, historyOf, eventsOf, logsOf, anyWrite, setSetting, withSecond, lock, lockPk, newOffer, key, av };
export type { Appear, CancelTx, Caller, Key, Row, Run, Tables, Who };

export const ROLES_TABLE = 'talent-flow-roles';
export const REASON = 'Panel asked for one more conversation';
export const NOT_HIRED_REASON = 'ROLE_CLOSED';

/** A candidate id of the card (CAND- and 26 of [0-9A-Z]). */
export const cand = (tag: string) => `CAND-${('356' + tag.toUpperCase().replace(/[^0-9A-Z]/g, '')).padEnd(26, 'X').slice(0, 26)}`;
let n = 0;
/** An offer id in createOffer's form (offer-<uuid>). */
export const offerId = () => `offer-35600000-0000-4000-8000-${String(++n).padStart(12, '0')}`;

export const sagaKey = (id: string) => key(`CANDIDATE#${id}`, 'SAGA');
export const lockKey = (id: string, company = A) => key(lockPk(company, id), 'LOCK');
/** The last read of today's open-offer check (live-offer.mjs): the candidate's old-shape offer row. */
export const oldRowKey = (id: string) => key(`CANDIDATE#${id}`, 'OFFER');

/** A candidate of `company` in `stage`; `seq` stores offer_seq (undefined: the row has none, as every row before this card). */
export function person(id: string, stage: string, opts: { company?: string; seq?: number; extra?: Record<string, any> } = {}): Row {
  const extra = { ...(opts.seq === undefined ? {} : { offer_seq: opts.seq }), ...(opts.extra ?? {}) };
  return person355(id, stage, opts.company ?? A, extra);
}
/** A pending Not hired decision as recordNotHired stores it (recorded by the Recruiter, waiting for the hiring manager). */
export const PENDING_BY = 'sub-rec-a';
export function pending(by = PENDING_BY): Row {
  return av({ not_hired_pending: { by, reason_code: NOT_HIRED_REASON, at: '2026-12-01T08:00:00.000Z', awaiting: { kind: 'HIRING_MANAGER', personId: 'sub-hm-a' } } });
}

/** NH-355's world plus `rows` and an empty roles table. Each call hands back its own copy. */
export function world(rows: Row[] = []): Tables {
  const t = world355(rows);
  t[ROLES_TABLE] = [];
  return t;
}

/**
 * "An offer appears": what createOffer writes after this card, all at once (D-356.2): the offer row (DRAFT), its lock naming it, and
 * offer_seq one more on the candidate row (`seqBefore` undefined: the row had none, so it becomes 1).
 */
export function offerAppears(id: string, when: { before?: Key; after?: Key }, seqBefore?: number, company = A): { appear: Appear; offer: string } {
  const o = offerId();
  return {
    offer: o,
    appear: { ...when, put: [newOffer(o, id, 'DRAFT', { company }), lock(id, o, { keyCompany: company })], set: [{ key: sagaKey(id), fields: av({ offer_seq: (seqBefore ?? 0) + 1 }) }] },
  };
}
/** The candidate's row changes between createOffer's read and its write (order 2). */
export function sagaChanges(id: string, fields: Record<string, any>, remove: string[] = []): Appear {
  return { before: sagaKey(id), set: [{ key: sagaKey(id), fields: av(fields), remove }] };
}

// ---------------------------------------------------------------- calls

export const ROUTE = {
  move: 'PUT /v1/candidates/{id}/stage',
  notHired: 'POST /v1/candidates/{id}/not-hired',
  confirm: 'POST /v1/candidates/{id}/not-hired/confirm',
  cancel: 'POST /v1/candidates/{id}/not-hired/cancel',
  create: 'POST /v1/offers',
  withdraw: 'POST /v1/offers/{id}/withdraw',
} as const;
const HANDLER: Record<string, string> = {
  [ROUTE.move]: 'advanceCandidateStage', [ROUTE.notHired]: 'recordNotHired', [ROUTE.confirm]: 'recordNotHired', [ROUTE.cancel]: 'recordNotHired',
  [ROUTE.create]: 'manageOffers', [ROUTE.withdraw]: 'manageOffers',
};

export type Extra = { offerAppears?: Appear[]; cancelTx?: CancelTx; headers?: Record<string, string>; query?: Record<string, string> };
/** Runs one route as `caller`, as API Gateway (HTTP API, payload 2.0) hands it over. */
export function call(route: string, caller: Caller, id: string | undefined, body: unknown, t: Tables, x: Extra = {}): Run {
  const [method, template] = route.split(' ') as [string, string];
  const path = template.replace('{id}', id ?? '');
  const event = httpEvent({ authorizer: authorizerOf(caller), path: id === undefined ? undefined : { id }, body, headers: x.headers, query: x.query });
  event.routeKey = route;
  event.rawPath = path;
  event.requestContext.routeKey = route;
  event.requestContext.http.method = method;
  event.requestContext.http.path = path;
  return runHandler356(fileOf(HANDLER[route]!), event, {
    tables: t, secrets: { [AGENT_SECRET]: { AWSCURRENT: 'nh356-agent-key' } }, env: settings({ ROLES_TABLE_NAME: ROLES_TABLE }),
    ...(x.offerAppears ? { offerAppears: x.offerAppears } : {}), ...(x.cancelTx ? { cancelTx: x.cancelTx } : {}),
  });
}
export const move = (caller: Caller, id: string, to: string, t: Tables, x: Extra = {}) => call(ROUTE.move, caller, id, { to, reason: REASON }, t, x);
export const notHired = (caller: Caller, id: string, t: Tables, x: Extra = {}) => call(ROUTE.notHired, caller, id, { reason: NOT_HIRED_REASON }, t, x);
export const confirm = (caller: Caller, id: string, t: Tables, x: Extra = {}) => call(ROUTE.confirm, caller, id, {}, t, x);
export const cancel = (caller: Caller, id: string, t: Tables, x: Extra = {}) => call(ROUTE.cancel, caller, id, {}, t, x);
/** A valid create-offer body for `id` (dates far enough ahead of any run). */
export const offerBody = (id: string) => ({ candidate_id: id, salary: 356000, currency: 'ZAR', start_date: '2027-06-01', expiry_date: '2027-05-15' });
export const create = (caller: Caller, id: string, t: Tables, x: Extra = {}) => call(ROUTE.create, caller, undefined, offerBody(id), t, x);
export const withdraw = (caller: Caller, offer: string, version: number, t: Tables) => call(ROUTE.withdraw, caller, offer, { version }, t);

/** runApprovedAction called directly, as approveAgentAction's invoke does, over REC-10's world (this card's fake). */
export function runApproved(payload: unknown, t: Tables, x: Extra = {}): Run {
  return runHandler356(handlerOf('runApprovedAction'), payload, {
    tables: t, env: settings10(), ...(x.offerAppears ? { offerAppears: x.offerAppears } : {}), ...(x.cancelTx ? { cancelTx: x.cancelTx } : {}),
  });
}
export { WHO, claimsOf, proposal, tables10 };

export const statusOf = (r: Run) => Number(r.response?.statusCode);
export const bodyOf = (r: Run) => { try { return JSON.parse(r.response?.body ?? 'null'); } catch { return r.response?.body; } };
export const describe = (r: Run) => `${statusOf(r)} ${JSON.stringify(bodyOf(r)).slice(0, 200)}${r.error ? ` (threw ${r.error.name}: ${r.error.message.slice(0, 160)})` : ''}`;
export const conflict = (code: string) => ({ error: 'Conflict', code });

// ---------------------------------------------------------------- readers

/** A state-table row by key, as plain values. */
export const rowAt = (t: Tables, pk: string, sk: string) => rowsOf(t, TABLE.state).find((r) => r['PK'] === pk && r['SK'] === sk);
/** The offer rows (OFFER#...) of a candidate. */
export const offersOf = (t: Tables, id: string) => rowsOf(t, TABLE.state).filter((r) => String(r['PK']).startsWith('OFFER#') && r['candidate_id'] === id);

/** The state-table rows that changed or appeared between two worlds (settingVersions left out). */
export function changed(before: Tables, after: Tables) {
  const k = (r: Record<string, any>) => `${r['PK']}|${r['SK']}`;
  const strip = (r: Record<string, any>) => JSON.stringify({ ...r, settingVersions: undefined });
  const old = new Map(rowsOf(before, TABLE.state).map((r) => [k(r), strip(r)]));
  const now = rowsOf(after, TABLE.state);
  const gone = [...old.keys()].filter((x) => !now.some((r) => k(r) === x)).map((x) => `${x} (gone)`);
  return [...now.filter((r) => old.get(k(r)) !== strip(r)).map(k), ...gone];
}

/** Every DynamoDB write call of the run, in order (the settings lock of REC-12 included: callers filter). */
export const dbWrites = (r: Run) => r.calls.filter((c: any) => c.service === 'dynamodb' && /PutItem|UpdateItem|DeleteItem|BatchWriteItem|TransactWriteItems/.test(c.op)) as any[];
/** The write call that touches the candidate's row (the stage move, the Not hired write, create offer's transaction). */
export function writeTouching(r: Run, id: string): any | undefined {
  const pk = `CANDIDATE#${id}`;
  return dbWrites(r).find((c) => JSON.stringify(c.input).includes(`"PK":{"S":"${pk}"},"SK":{"S":"SAGA"}`) && !/^\s*SET\s+settingVersions/.test(String(c.input?.UpdateExpression ?? '')));
}
/** The Update of the candidate row inside a write (a TransactWriteItems item, or the UpdateItem itself). */
export function sagaUpdateOf(c: any, id: string): any | undefined {
  const isSaga = (i: any) => i?.Key?.PK?.S === `CANDIDATE#${id}` && i?.Key?.SK?.S === 'SAGA';
  if (!c) return undefined;
  if (c.op === 'TransactWriteItems') return c.input.TransactItems.map((t: any) => t.Update).find(isSaga);
  return isSaga(c.input) ? c.input : undefined;
}
