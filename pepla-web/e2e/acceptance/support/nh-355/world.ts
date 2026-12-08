import { httpEvent, runHandler, type Failure, type Row, type Run, type Tables } from '../rec-03/lambda-harness';
import { candidate as rec03Candidate, offerRow as rec03OldOffer, setSetting, world as rec03World, anyWrite, eventsOf, historyOf, sagaOf, logsOf } from '../rec-03/move';
import { A, AGENT_SECRET, B, TABLE, authorizerOf, av, fileOf, plain, rowsOf, settings, type Caller } from '../rec-03/world';

/**
 * NH-355: the card's own world and helpers. Nothing here is application code.
 *
 * The world is REC-03's (companies A and B with the real Standard pack, written by the real pack script) plus the rows each test adds:
 * a candidate (REC-03's builder: today's saga shape, locked to version 1 of every setting), a new-shape offer written the way createOffer
 * writes it (offers.mjs:304-321: OFFER#<offer_id> / OFFER, and the lock TENANT#<company>#OFFER_LIVE#<candidate> / LOCK holding
 * live_offer_id), and an old-shape offer row (CANDIDATE#<id> / OFFER, REC-03's builder, with moved_to when the migration moved it).
 *
 * The move back runs the real advanceCandidateStage handler; Not hired, confirm and cancel run the real recordNotHired handler. Each call
 * is a fresh Node process against REC-03's fake AWS (copied harness, used as it is). Nothing calls AWS or any AI.
 */

export { A, B, TABLE, plain, rowsOf, sagaOf, historyOf, eventsOf, logsOf, anyWrite, setSetting };
export type { Caller, Row, Run, Tables };

/** The open states (D-355.1) and the ended ones. */
export const OPEN = ['DRAFT', 'WAITING_APPROVAL', 'APPROVED', 'SENT'];
export const ENDED = ['ACCEPTED', 'DECLINED', 'EXPIRED', 'WITHDRAWN'];
/** The ended states a person ends an offer in, after which the lock is released (offers.mjs REMOVE live_offer_id). */
export const RELEASED = ['DECLINED', 'EXPIRED', 'WITHDRAWN'];
/** The old row's live list (D-355.2 step 3): today's LIVE_OFFER_STATES of both files. */
export const OLD_LIVE = ['IN_APPROVAL', 'OFFER_SENT', 'WAITING_APPROVAL', 'APPROVED', 'SENT'];

/** A salary, a candidate name and an email no id, count or time could hold: if one shows in a log line, the line holds the offer's data. */
export const SALARY = 734219;
export const FIRST = 'Nokuthula';
export const LAST = 'Mabaso-Three55';
export const REASON = 'Panel asked for one more conversation';
export const NOT_HIRED_REASON = 'ROLE_CLOSED';

/** A candidate id of the card (CAND- and 26 of [0-9A-Z]). */
export const cand = (tag: string) => `CAND-${('355' + tag.toUpperCase().replace(/[^0-9A-Z]/g, '')).padEnd(26, 'X').slice(0, 26)}`;
let n = 0;
/** An offer id in createOffer's form (offer-<uuid>). */
export const offerId = () => `offer-35500000-0000-4000-8000-${String(++n).padStart(12, '0')}`;

export const lockPk = (company: string, candidateId: string) => `TENANT#${company}#OFFER_LIVE#${candidateId}`;

/** A candidate of `company` in `stage`, with the card's name. */
export function person(id: string, stage: string, company = A, extra: Record<string, any> = {}): Row {
  const r = rec03Candidate(id, { stage, company, extra });
  return { ...r, firstName: { S: FIRST }, lastName: { S: LAST }, email: { S: 'nokuthula.mabaso@example.test' } };
}

/** The offer row createOffer writes, in `state` (history and version as a later step leaves them). */
export function newOffer(id: string, candidateId: string, state: string, opts: { company?: string; noCandidate?: boolean } = {}): Row {
  const c = opts.company ?? A;
  const at = '2026-12-01T08:00:00.000Z';
  return av({
    PK: `OFFER#${id}`, SK: 'OFFER', offer_id: id, candidate_id: opts.noCandidate ? undefined : candidateId, role_id: 'role-a-junior-baker', candidate_name: `${FIRST} ${LAST}`,
    role_title: 'Junior baker', department: 'Bakery', state, version: 3, salary: SALARY, currency: 'ZAR', start_date: '2027-01-04', expiry_date: '2026-12-20',
    drafted_by: 'sub-rec-a', drafted_by_name: 'Rea Cruiter', created_at: at, updated_at: at, approval_history: [],
    history: [{ at, by: 'sub-rec-a', from: null, to: 'DRAFT' }, ...(state === 'DRAFT' ? [] : [{ at, by: 'sub-rec-a', from: 'DRAFT', to: state }])],
    GSI2PK: `TENANT#${c}#OFFER`, GSI2SK: `${at}#${id}`, tenant_id: c,
  });
}
/** The lock row under `keyCompany`'s key, stamped with `rowCompany` (createOffer stamps the same company). No offer id: a released lock. */
export function lock(candidateId: string, liveOfferId: string | null, opts: { keyCompany?: string; rowCompany?: string } = {}): Row {
  const k = opts.keyCompany ?? A;
  return av({ PK: lockPk(k, candidateId), SK: 'LOCK', ...(liveOfferId ? { live_offer_id: liveOfferId } : {}), tenant_id: opts.rowCompany ?? k });
}
/** An old-shape offer row (REC-03's builder) in `state`; `movedTo` marks it as moved by the offer migration (migrate-offers.mjs:98-103). */
export function oldOffer(candidateId: string, state: string, opts: { company?: string; movedTo?: string; legacyState?: string } = {}): Row {
  const r = rec03OldOffer(candidateId, state, opts.company ?? A);
  return { ...r, ...(opts.movedTo ? { moved_to: { S: opts.movedTo } } : {}), ...(opts.legacyState ? { legacy_state: { S: opts.legacyState } } : {}) };
}
/** A candidate with an open-or-ended new-shape offer and its lock: what createOffer and a later step leave behind. */
export function withOffer(id: string, stage: string, state: string, opts: { company?: string; released?: boolean } = {}): { rows: Row[]; offer: string } {
  const o = offerId();
  const c = opts.company ?? A;
  return { offer: o, rows: [person(id, stage, c), newOffer(o, id, state, { company: c }), lock(id, opts.released ? null : o, { keyCompany: c })] };
}

/** REC-03's world plus `rows`. Each call hands back its own copy. */
export function world(rows: Row[] = []): Tables {
  const t = rec03World();
  t[TABLE.state] = [...(t[TABLE.state] ?? []), ...rows];
  return t;
}
const LEVELS = ['JUNIOR', 'MID', 'SENIOR'];
/** Company `company`'s REJECTION_RULES: a second person confirms Not hired (or not), and who may decide. */
export const withSecond = (t: Tables, on: boolean, company = A) =>
  setSetting(t, 'REJECTION_RULES', (d) => { d.secondConfirmation = Object.fromEntries(LEVELS.map((l) => [l, on])); d.decider = Object.fromEntries(LEVELS.map((l) => [l, 'HR_OR_HM'])); }, company);

// ---------------------------------------------------------------- calls

export const ROUTE = {
  move: 'PUT /v1/candidates/{id}/stage',
  notHired: 'POST /v1/candidates/{id}/not-hired',
  confirm: 'POST /v1/candidates/{id}/not-hired/confirm',
  cancel: 'POST /v1/candidates/{id}/not-hired/cancel',
} as const;
const HANDLER: Record<string, string> = { [ROUTE.move]: 'advanceCandidateStage', [ROUTE.notHired]: 'recordNotHired', [ROUTE.confirm]: 'recordNotHired', [ROUTE.cancel]: 'recordNotHired' };

export type Extra = { headers?: Record<string, string>; query?: Record<string, string>; fail?: Failure };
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
  return runHandler(fileOf(HANDLER[route]!), event, {
    tables: t, secrets: { [AGENT_SECRET]: { AWSCURRENT: 'nh355-agent-key' } }, env: settings(), cognito: { users: [] }, ...(x.fail ? { fail: x.fail } : {}),
  });
}
export const move = (caller: Caller, id: string, to: string, t: Tables, x: Extra = {}) => call(ROUTE.move, caller, id, { to, reason: REASON }, t, x);
export const notHired = (caller: Caller, id: string, t: Tables, x: Extra = {}) => call(ROUTE.notHired, caller, id, { reason: NOT_HIRED_REASON }, t, x);
export const confirm = (caller: Caller, id: string, t: Tables, x: Extra = {}) => call(ROUTE.confirm, caller, id, {}, t, x);

export const statusOf = (r: Run) => Number(r.response?.statusCode);
export const bodyOf = (r: Run) => { try { return JSON.parse(r.response?.body ?? 'null'); } catch { return r.response?.body; } };
export const describe = (r: Run) => `${statusOf(r)} ${JSON.stringify(bodyOf(r)).slice(0, 200)}${r.error ? ` (threw ${r.error.name}: ${r.error.message.slice(0, 160)})` : ''}`;
export const OFFER_LIVE = { error: 'Conflict', code: 'OFFER_LIVE' };

// ---------------------------------------------------------------- readers

/** A state-table row by key, as plain values. */
export const rowAt = (t: Tables, pk: string, sk: string) => rowsOf(t, TABLE.state).find((r) => r['PK'] === pk && r['SK'] === sk);

const S = (v: any) => (v && typeof v === 'object' && 'S' in v ? v.S : v);
export type Read = { op: string; table: string; pk?: string; sk?: string; consistent: boolean; raw: string };
/** Every DynamoDB call of the run that is not a write, in order, with its key (GetItem) and whether it asked for a consistent read. */
export function readsOf(r: Run): Read[] {
  return r.calls
    .filter((c: any) => c.service === 'dynamodb' && !/PutItem|UpdateItem|DeleteItem|BatchWriteItem|TransactWriteItems/.test(c.op))
    .map((c: any) => ({ op: c.op, table: String(c.table ?? ''), pk: S(c.input?.Key?.PK), sk: S(c.input?.Key?.SK), consistent: c.input?.ConsistentRead === true, raw: JSON.stringify(c.input ?? {}) }));
}
/** True for a read that touches an offer: a lock key, an OFFER# row, or an old CANDIDATE#.../OFFER row, by key or anywhere in its input. */
export const isOfferRead = (x: Read) =>
  (x.pk !== undefined && (/#OFFER_LIVE#/.test(x.pk) || x.pk.startsWith('OFFER#'))) || x.sk === 'OFFER' || x.sk === 'LOCK' || /OFFER_LIVE|OFFER#|"SK":\{"S":"OFFER"\}|"OFFER"\}/.test(x.raw);
export const offerReads = (r: Run) => readsOf(r).filter(isOfferRead);

/** The fault for the nth GetItem of the run whose key is (pk, sk): found on a clean run of the same request. */
export function failGetOf(clean: Run, pk: string, sk: string): Failure | undefined {
  const gets = readsOf(clean).filter((x) => x.op === 'GetItem');
  const i = gets.findIndex((x) => x.pk === pk && x.sk === sk);
  return i < 0 ? undefined : { service: 'dynamodb', ops: ['GetItem'], nth: i + 1, name: 'ProvisionedThroughputExceededException', message: 'nh355 planted read failure' };
}

/** The state-table rows that changed or appeared between two worlds (settingVersions left out). */
export function changed(before: Tables, after: Tables) {
  const key = (r: Record<string, any>) => `${r['PK']}|${r['SK']}`;
  const strip = (r: Record<string, any>) => JSON.stringify({ ...r, settingVersions: undefined });
  const old = new Map(rowsOf(before, TABLE.state).map((r) => [key(r), strip(r)]));
  return rowsOf(after, TABLE.state).filter((r) => old.get(key(r)) !== strip(r)).map(key);
}

/** The {...} part of each log line that names `offer`, and the keys inside it (JSON or util.inspect form). */
export function logLinesNaming(r: Run, offer: string) {
  return logsOf(r).filter((l: string) => l.includes(offer));
}
export function keysIn(line: string): string[] {
  const body = line.slice(line.indexOf('{'), line.lastIndexOf('}') + 1);
  return [...body.matchAll(/["']?([A-Za-z_][A-Za-z0-9_]*)["']?\s*:\s*(?=["'{\[\w-])/g)].map((m) => m[1]!).filter((k, i, a) => a.indexOf(k) === i);
}
