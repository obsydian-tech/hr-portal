import { httpEvent, runHandler, type Failure, type PoolUser, type Row, type Run, type Tables } from '../rec-14/lambda-harness';
import { A, B, SUB, TABLE, authorizerOf, av, fileOf, plain, rowsOf, saga, settings, type Caller } from '../rec-04/world';
import { R, ROLES_TABLE, roleRow } from '../rec-04/roles';
import { DEP } from '../rec-14/world';
import { X, baseWorld, pool, settingOf, withSettings } from '../rec-14.2/world';

/**
 * REC-13 step A: the world of PATCH /v1/roles/{id} (change a role). Nothing here is application code.
 *
 * It is REC-14 step B's world (support/rec-14.2/world.ts: REC-04's companies A and B with the real Standard pack, roles and candidates;
 * D with Recruitment off; REC-14's department lists; the hiring manager pool and Member rows) with three more roles of company A:
 *   empty   "Route planner": MID, a department id (Operations), hiring manager hmA, no candidate. Every field may change.
 *   legacy  "Old depot driver": a role the attach script (step B) would make: level GRADUATE, which is not in A's level list, the old
 *           department text and no department id, legacy true, opened by the script. No candidate.
 *   lock    "Yard marshal": MID, no candidate. A test plants one candidate (one stage at a time) to see the level lock.
 * REC-04's own roles stay: Fleet controller (candidates in every stage), Warehouse supervisor (two open candidates of hm2A), Senior
 * accountant, Old till role (closed, one Hired) and company B's Dispatch lead.
 */
export { A, B, SUB, TABLE, DEP, R, X, ROLES_TABLE, av, plain, rowsOf, pool, settingOf };
export type { Caller, Failure, PoolUser, Row, Run, Tables };

export const ROUTE = {
  patch: 'PATCH /v1/roles/{id}',
  one: 'GET /v1/roles/{id}',
  list: 'GET /v1/roles',
  open: 'POST /v1/roles',
  close: 'POST /v1/roles/{id}/close',
  add: 'POST /v1/candidates',
  candidates: 'GET /v1/candidates',
} as const;
const HANDLER: Record<string, string> = {
  [ROUTE.patch]: 'manageRoles', [ROUTE.one]: 'manageRoles', [ROUTE.list]: 'manageRoles', [ROUTE.open]: 'manageRoles', [ROUTE.close]: 'manageRoles',
  [ROUTE.add]: 'createCandidate', [ROUTE.candidates]: 'getCandidates',
};

export const R13 = {
  empty: 'role-13REC13EMPTYAAAAAAAAAAA1',
  legacy: 'role-13REC13LEGACYAAAAAAAAAA1',
  lock: 'role-13REC13LOCKAAAAAAAAAAAA1',
  /** A role id no row has. */
  none: 'role-13REC13NONEAAAAAAAAAAAA1',
};
/** The legacy role's level: not one of company A's levels (the Standard pack's or the REC-12 defaults). */
export const OFF_LIST_LEVEL = 'GRADUATE';

/**
 * Lock check round 1 (1): company A's own Recruitment settings differ from the built-in defaults, so a change that reads the defaults
 * instead of the company's settings fails. A's levels are MID, SENIOR and LEAD (no JUNIOR); its default criteria are its own.
 */
export const A_LEVELS = [{ key: 'MID', label: 'Mid', order: 1 }, { key: 'SENIOR', label: 'Senior', order: 2 }, { key: 'LEAD', label: 'Lead', order: 3 }];
export const A_CRITERIA = [{ key: 'safety', label: 'Safety on site' }, { key: 'routePlanning', label: 'Route planning' }, { key: 'teamwork', label: 'Working with the team' }];
/** A level of the built-in defaults that company A does not have. */
export const DROPPED_LEVEL = 'JUNIOR';
/** A built-in default criterion key that company A does not have (its built-in label is Technical). */
export const DROPPED_CRITERION = 'technical';
export function ownSettings(t: Tables): Tables {
  const keep = (type: string) => settingOf(t, A, type) as Record<string, any>;
  const perLevel = <T>(v: T) => Object.fromEntries(A_LEVELS.map((l) => [l.key, v]));
  return withSettings(t, A, {
    SENIORITY_PROFILES: { ...keep('SENIORITY_PROFILES'), levels: A_LEVELS },
    SCORING_WEIGHTS: { ...keep('SCORING_WEIGHTS'), defaultCriteria: A_CRITERIA },
    PANEL_CONFIG: { ...keep('PANEL_CONFIG'), panelSize: { MID: 3, SENIOR: 4, LEAD: 5 } },
    REJECTION_RULES: { ...keep('REJECTION_RULES'), decider: perLevel('HR_OR_HM'), secondConfirmation: perLevel(false) },
  });
}

/** The world: REC-14 step B's, with company A's own settings and the three roles above. */
export function world(): Tables {
  const t = ownSettings(baseWorld());
  t[ROLES_TABLE] = [
    ...(t[ROLES_TABLE] ?? []),
    roleRow(A, R13.empty, SUB.hmA, { job_title: 'Route planner', department_id: DEP.opsA.id, department: 'Operations', level: 'MID', opened_at: '2026-11-02T08:00:00.000Z' }),
    roleRow(A, R13.legacy, SUB.hm2A, { job_title: 'Old depot driver', department: 'Old depot', level: OFF_LIST_LEVEL, legacy: true, opened_at: '2025-03-01T08:00:00.000Z', opened_by: 'attach-roles' }),
    roleRow(A, R13.lock, SUB.hmA, { job_title: 'Yard marshal', department_id: DEP.fleetA.id, department: 'Fleet', level: 'MID', opened_at: '2026-11-03T08:00:00.000Z' }),
  ];
  return t;
}

/** The stages a candidate can be stored in, as REC-04's rows show them: the six codes, an old stage name and an old rejection. */
export const STAGES: { label: string; extra: Record<string, any> }[] = [
  { label: 'Applied', extra: { currentStage: 'APPLIED' } },
  { label: 'Screening', extra: { currentStage: 'SCREENING' } },
  { label: 'Interview', extra: { currentStage: 'INTERVIEW' } },
  { label: 'Interview, old name INTERVIEWING', extra: { currentStage: 'INTERVIEWING' } },
  { label: 'Offer', extra: { currentStage: 'OFFER' } },
  { label: 'Hired', extra: { currentStage: 'HIRED' } },
  { label: 'Not hired', extra: { currentStage: 'NOT_HIRED', not_hired_reason: 'WITHDREW' } },
  { label: 'Old rejection (status REJECTED)', extra: { currentStage: 'EVALUATION', status: 'REJECTED' } },
];

let n = 0;
/** A candidate row of `company` on `roleId` (a SAGA row as stored today), with the role's copied fields. */
export function candidate(company: string, roleId: string, extra: Record<string, any> = {}, id = `CAND-13REC13PLANT${String(++n).padStart(11, '0')}`): Row {
  return saga(id, 'Ola', `Thirteen${n}`, company, company === A ? SUB.hmA : SUB.hmB, { role_id: roleId, positionTitle: 'Yard marshal', positionLevel: 'MID', ...extra });
}
/** The same world with one more row in the state table. */
export function withCandidate(t: Tables, row: Row): Tables {
  const out = structuredClone(t);
  out[TABLE.state] = [...(out[TABLE.state] ?? []), row];
  return out;
}

export type Ask = { id?: string; body?: unknown; headers?: Record<string, string>; query?: Record<string, string>; claims?: Record<string, unknown> };
export type Opts = { pool?: PoolUser[]; fail?: Failure; flipOnUpdate?: { table: string; set: Row } };

/** Runs one route as `caller`, as API Gateway (HTTP API, payload 2.0) hands it over. A string body is sent as it is. */
export function call(route: string, caller: Caller, a: Ask, t: Tables, o: Opts = {}): Run {
  const [method, template] = route.split(' ') as [string, string];
  const path = a.id === undefined ? template : template.replace('{id}', a.id);
  const event = httpEvent({ authorizer: authorizerOf(caller, a.claims ?? {}), path: a.id === undefined ? undefined : { id: a.id }, query: a.query, body: a.body, headers: a.headers });
  event.routeKey = route;
  event.rawPath = path;
  event.requestContext.routeKey = route;
  event.requestContext.http.method = method;
  event.requestContext.http.path = path;
  return runHandler(fileOf(HANDLER[route]!), event, {
    tables: t, secrets: {}, env: settings({ ROLES_TABLE_NAME: ROLES_TABLE }), cognito: { users: o.pool ?? pool() },
    ...(o.fail ? { fail: o.fail } : {}), ...(o.flipOnUpdate ? { flipOnUpdate: o.flipOnUpdate } : {}),
  });
}

let keyN = 0;
export const newKey = () => `rec13-key-${process.pid}-${++keyN}-${Date.now()}`;
/** PATCH /v1/roles/{id}. `body` undefined sends no body; a string is sent as it is. */
export const patch = (who: Caller, id: string, body: unknown, t: Tables, o: Opts & { headers?: Record<string, string>; query?: Record<string, string>; claims?: Record<string, unknown> } = {}) =>
  call(ROUTE.patch, who, { id, body, headers: o.headers, query: o.query, claims: o.claims }, t, o);
export const one = (who: Caller, id: string, t: Tables) => call(ROUTE.one, who, { id }, t);
export const close = (who: Caller, id: string, t: Tables) => call(ROUTE.close, who, { id, body: {} }, t);
export const open = (who: Caller, body: unknown, t: Tables) => call(ROUTE.open, who, { body, headers: { 'idempotency-key': newKey() } }, t);
/** POST /v1/candidates (REC-15 step B): a candidate on a role. The address is a made-up one; nothing is sent anywhere (the fake records). */
export const add = (who: Caller, roleId: string, t: Tables, last = 'Added') =>
  call(ROUTE.add, who, { body: { first_name: 'Rec', last_name: last, email: `rec13.${last.toLowerCase()}.${++keyN}@example.test`, role_id: roleId }, headers: { 'idempotency-key': newKey() } }, t);
export const candidatesOf = (who: Caller, roleId: string, t: Tables) => call(ROUTE.candidates, who, { query: { role_id: roleId, limit: '100' } }, t);

// ---------------------------------------------------------------- readers

/** A role row as stored (DynamoDB form), for a byte-for-byte comparison. */
export const rawRole = (t: Tables, id: string) => (t[ROLES_TABLE] ?? []).find((r) => (r['role_id'] as any)?.S === id);
export const roleOf = (t: Tables, id: string) => plain(rawRole(t, id));
export const sagaOf = (t: Tables, id: string) => rowsOf(t, TABLE.state).find((r) => r['PK'] === `CANDIDATE#${id}` && r['SK'] === 'SAGA');
export const sagaRaw = (t: Tables, id: string) => (t[TABLE.state] ?? []).find((r) => (r['PK'] as any)?.S === `CANDIDATE#${id}` && (r['SK'] as any)?.S === 'SAGA');
/** Every call to an outside service (log lines left out). */
export const awsOf = (r: Run) => r.calls.filter((c: any) => c.service !== 'log' && c.service !== 'step') as any[];
/** Calls that change something. */
export const writesOf = (r: Run) => awsOf(r).filter((c: any) => (c.service === 'dynamodb' && /PutItem|UpdateItem|DeleteItem|BatchWriteItem|TransactWriteItems/.test(c.op)) || (c.service !== 'dynamodb' && !/^(Get|List|Describe|Head|Query|Scan|Admin(Get|List))/.test(c.op ?? '')));
/** Rows (any table) that differ between two worlds, once each by key: "<table> <pk> <sk>" (changed or added) or "removed: ...". */
export function changedRows(before: Tables, after: Tables): string[] {
  const out: string[] = [];
  const keyOf = (tb: string, x: Row) => { const p = plain(x); return `${tb} ${p['pk'] ?? p['PK'] ?? p['idempotencyKey']} ${p['sk'] ?? p['SK'] ?? ''}`.trim(); };
  for (const tb of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const was = new Set((before[tb] ?? []).map((x) => JSON.stringify(x)));
    const now = new Set((after[tb] ?? []).map((x) => JSON.stringify(x)));
    const keysNow = new Set((after[tb] ?? []).map((x) => keyOf(tb, x)));
    for (const x of after[tb] ?? []) if (!was.has(JSON.stringify(x))) out.push(keyOf(tb, x));
    for (const x of before[tb] ?? []) if (!now.has(JSON.stringify(x)) && !keysNow.has(keyOf(tb, x))) out.push(`removed: ${keyOf(tb, x)}`);
  }
  return [...new Set(out)];
}
/** The company's levels, from its active SENIORITY_PROFILES (the REC-12 defaults when it has none). */
export const levelsOf = (t: Tables, c: string): string[] => ((settingOf(t, c, 'SENIORITY_PROFILES')?.levels ?? [{ key: 'JUNIOR' }, { key: 'MID' }, { key: 'SENIOR' }]) as { key: string }[]).map((l) => l.key);
/** The company's default criteria, from its active SCORING_WEIGHTS (the REC-12 defaults when it has none). */
export const defaultCriteriaOf = (t: Tables, c: string): { key: string; label: string }[] =>
  ((settingOf(t, c, 'SCORING_WEIGHTS')?.defaultCriteria ?? [{ key: 'technical', label: 'Technical' }]) as { key: string; label: string }[]).map((x) => ({ key: x.key, label: x.label }));
