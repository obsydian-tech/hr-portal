import { freshSignIn } from '../nh-558/fresh';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPO } from '../infra-harness';
import { A, B } from '../ten-02/world';
import { httpEvent, jwtAuthorizer } from '../ten-02/lambda-harness';
import { BANK, KEY_ARN, OTHER_KEY_ARN, av, ct, emp, job, pay, pid, secure, type Person, type Row } from '../nh-370/world';
import { profile as profile372, MAIL as MAIL372, SUB as SUB372 } from '../nh-372/world';

/**
 * NH-373 (ER-09) step A: change requests, server half. Runs the real handlers (lambda/myRequestProofLink, lambda/myRequests,
 * lambda/personRequestsRead, lambda/revealRequestValue and lambda/personRequestDecide, index.mjs each) once per call, in a fresh Node
 * process, against ./fake-aws (nh-372's copy plus: this card's table name, the open_requests index answering only what Terraform
 * projects into it, a ranged GetObject that looks at a proof file, and an Encrypt that records its key and plain text). The item
 * builders and the planted ciphertexts are nh-370's (support/nh-370/world.ts), so the same stand-in KMS key opens them. The person is
 * NH-372's (support/nh-372/world.ts: linked to the sign-in, sign-in email on the PROFILE). Nothing reaches AWS or any AI.
 * Spec: onboarding-cards/specs/NH-373.md.
 */
export { REPO, A, B, BANK, KEY_ARN, OTHER_KEY_ARN, av, ct, pid };
export type { Person, Row };
export const LAMBDAS = ['myRequestProofLink', 'myRequests', 'personRequestsRead', 'revealRequestValue', 'personRequestDecide'] as const;
export type Lambda = (typeof LAMBDAS)[number];
export const HANDLER = Object.fromEntries(LAMBDAS.map((l) => [l, join(REPO, 'lambda', l, 'index.mjs')])) as Record<Lambda, string>;
export const SHARED = join(REPO, 'lambda', 'shared', 'person-requests.mjs');
export const TABLE = 'nh373-core-people-under-test';
export const BUS = 'nh373-bus-under-test';
export const BUCKET = 'nh373-uploads-under-test';
export const NOW = '2026-12-12T08:00:00.000Z';
const FAKE_AWS = join(__dirname, 'fake-aws');

export const FORBIDDEN = { error: 'Forbidden' };
export const NOT_FOUND_ME = { error: "We can't find your record. Ask your HR team." };
export const NOT_FOUND = { error: 'Not found' };
export const FAILED = { error: 'Something went wrong' };
export const READ_REFUSED = { error: 'Only HR can see a request' };
export const DECIDE_REFUSED = { error: 'Only HR can decide a request' };
export const DECLINE_WORDS = { problems: { reason: 'Write a reason to decline.' } };
export const TYPES = ['bank_account', 'id_number', 'tax_number', 'legal_name', 'date_of_birth'] as const;
export type Type = (typeof TYPES)[number];
export const SECURE_TYPES: Type[] = ['bank_account', 'id_number', 'tax_number'];
export const MARKER: Record<Type, string> = {
  bank_account: 'open_bank_request', id_number: 'open_id_number_request', tax_number: 'open_tax_number_request', legal_name: 'open_legal_name_request', date_of_birth: 'open_date_of_birth_request',
};
/** D-373.10: the list's projection, exactly; and the keys of one listed request. */
export const LIST_PATHS = ['request_id', 'request_type', 'request_status', 'created_at', 'decided_at', 'reason', 'proof_file_name', 'new_value.last4', 'effective_from', 'tenant_id'].sort();
export const MINE_KEYS = ['request_id', 'request_type', 'status', 'created_at', 'decided_at', 'effective_from', 'reason', 'file_name'].sort();
/** D-373.14: the keys of HR's answer at every level. */
export const HR_TOP = ['request', 'person'].sort();
export const HR_REQUEST_KEYS = ['request_id', 'request_type', 'status', 'created_at', 'person_name', 'now', 'asked', 'file_name', 'decided_at', 'decided_by_name', 'reason', 'effective_from', 'own'].sort();
export const HR_PERSON_KEYS = ['status', 'version'].sort();
export const HR_LIST_ITEM_KEYS = ['person_id', 'request_id', 'request_type', 'display_name', 'created_at'].sort();

/** The signed-in employee (NH-372's person) and the other people of the stand-in. */
export const SUB = { me: SUB372.me, other: SUB372.other, hr: SUB372.hr, hr2: 'sub-nh373-hr2-0004', owner: 'sub-nh373-owner-0005', hrB: 'sub-nh373-hrb-0006' };
export const MAIL = { me: MAIL372.me, hr: MAIL372.hr, hr2: 'lerato.nkosi@sunbirdbakery.example', owner: 'owner@sunbirdbakery.example' };
export const ME: Person = { id: pid(1, 'me') };
export const OTHER: Person = { id: pid(2, 'oth') };
export const ME_B: Person = { id: pid(1, 'me'), tenant: B };

/** The PROFILE (NH-372's), with optional open markers and status. */
export function profile(p: Person & { sub?: string | null; status?: string; version?: number; preferred?: string | null; first?: string; last?: string; markers?: Partial<Record<Type, string>>; extra?: Record<string, unknown> } = ME): Row {
  const m = Object.fromEntries(Object.entries(p.markers ?? {}).map(([t, r]) => [MARKER[t as Type], r]));
  return profile372({ ...p, extra: { ...m, ...(p.extra ?? {}) } });
}
/** The SECURE item as NH-370 plants it: ID, tax and bank under the stand-in key, a bank_hash and an item-level proof_document_id. */
export const secureOf = (p: Person = ME, o?: Parameters<typeof secure>[1]) => secure(p, o ?? { id_number: { plain: '9407145012088' }, tax_number: { plain: '1234567890', last4: '7890' }, bank_account: { plain: BANK, last4: '4417' } });
/** A whole person: PROFILE (linked), SECURE, one employment, one job line, one pay line, plus any requests. */
export function person(p: Person & Parameters<typeof profile>[0] = ME, extra: Row[] = []): Row[] {
  return [profile(p), secureOf(p), emp(p, '2025-03-01', { source: 'offer:offer-0001' }), job(p, '2025-03-01', { title: 'Senior Sales Consultant', reason: 'Hire' }), pay(p, '2025-03-01'), ...extra];
}

export const reqId = (n: number) => `req_0193b3c1-0000-7000-8000-${String(n).padStart(12, '0')}`;
export const proofId = (n: number) => `prf_${'abcdefghijklmnopqrstuvwxy'}${'abcdefghijklmnopqrstuvwxyz234567'[n % 32]}`;
export const proofKeyOf = (p: Person, id: string) => `person-requests/${p.tenant ?? A}/${p.id}/${id}`;
export const PNG = { size: 2048, contentType: 'image/png' };

/** A request item as the store holds it (D-373.9, D-373.17). */
export function request(p: Person, o: {
  n: number; type?: Type; status?: 'OPEN' | 'APPROVED' | 'DECLINED' | 'CANCELLED'; at?: string; value?: unknown; proof?: string; file?: string | null;
  reason?: string; decidedAt?: string; decidedBy?: string; decidedByName?: string; effective?: string; previous?: unknown; origin?: string; extra?: Record<string, unknown>;
}): Row {
  const t = p.tenant ?? A;
  const type = o.type ?? 'bank_account';
  const at = o.at ?? `2026-12-10T16:${String(o.n % 60).padStart(2, '0')}:00.000Z`;
  const status = o.status ?? 'OPEN';
  const value = o.value ?? defaultValue(type);
  const item: Record<string, unknown> = {
    pk: `TENANT#${t}#PERSON#${p.id}`, sk: `REQ#${at}#${reqId(o.n)}`, kind: 'REQ', tenant_id: t, person_id: p.id, origin: o.origin ?? 'self', changed_by: SUB.me, changed_at: at,
    request_id: reqId(o.n), request_type: type, created_at: at, request_status: status, new_value: value, display_name: 'Thandi Mokoena',
    proof_document_id: o.proof ?? proofId(o.n), ...(o.file === null ? {} : { proof_file_name: o.file ?? 'Bank letter, 10 Dec 2026.pdf' }),
    ...(status === 'OPEN' ? { req_open: at } : {}),
    ...(o.reason ? { reason: o.reason } : {}), ...(o.decidedAt ? { decided_at: o.decidedAt } : {}), ...(o.decidedBy ? { decided_by: o.decidedBy } : {}),
    ...(o.decidedByName ? { decided_by_name: o.decidedByName } : {}), ...(o.effective ? { effective_from: o.effective } : {}), ...(o.previous ? { previous_value: o.previous } : {}),
    ...(o.extra ?? {}),
  };
  return Object.fromEntries(Object.entries(item).map(([k, v]) => [k, av(v)]));
}
/**
 * Lock check round 1, M-2 (D-373.6, S-2: no Limit on the request look-up): an older decided request and a newer cancelled one of the same
 * type around request n, each asking for another value, so a look-up that stops at the first item (in either order) finds the wrong one.
 */
export const NEIGHBOUR_PLAIN: Record<string, string> = {
  bank_account: JSON.stringify({ bank: 'Nedbank', branch: null, type: 'Cheque', account_number: '1100000001' }), id_number: '8001015009087', tax_number: '0123456789',
};
export function neighbours(p: Person, n: number, type: Type = 'bank_account'): Row[] {
  const plainValue = NEIGHBOUR_PLAIN[type]!;
  const value = { ct: ct(plainValue), last4: type === 'bank_account' ? '0001' : plainValue.slice(-4) };
  return [
    request(p, { n: n + 200, type, status: 'DECLINED', at: '2026-11-01T08:00:00.000Z', value, reason: 'Older request', decidedAt: '2026-11-02T08:00:00.000Z', decidedBy: 'sub-hr-old', decidedByName: 'Old Decider' }),
    request(p, { n: n + 300, type, status: 'CANCELLED', at: '2026-12-12T08:00:00.000Z', value, decidedAt: '2026-12-12T09:00:00.000Z', decidedBy: SUB.me }),
  ];
}
/** The new values the planted requests ask for (plain text known to the tests so a leak can be searched for). */
export const NEW_BANK = { bank: 'Capitec', branch: null, type: 'Savings', account_number: '1520099035' };
export const NEW = {
  bank_account: { plain: JSON.stringify(NEW_BANK), last4: '9035' },
  id_number: { plain: '9407145012090', last4: '2090' },
  tax_number: { plain: '9876543210', last4: '3210' },
} as const;
export function defaultValue(type: Type): unknown {
  if (type === 'legal_name') return { first_name: 'Thandiwe', last_name: 'Dlamini' };
  if (type === 'date_of_birth') return { date: '1994-07-15' };
  const v = NEW[type as 'bank_account'];
  return { ct: ct(v.plain), last4: v.last4 };
}
/** A good create body per type. */
export function goodBody(type: Type, n = 7): Record<string, unknown> {
  const value = type === 'bank_account' ? { bank: 'Capitec', account_number: '1520 0990 35', type: 'Savings' }
    : type === 'id_number' ? { id_number: '9407145012090' } : type === 'tax_number' ? { tax_number: '9876543210' }
      : type === 'legal_name' ? { first_name: 'Thandiwe', last_name: 'Dlamini' } : { date_of_birth: '1994-07-15' };
  return { request_type: type, value, proof_id: proofId(n), file_name: 'Proof, 12 Dec 2026.png' };
}

// ---------------------------------------------------------------- callers

export type Who =
  | 'me' | 'meB' | 'other' | 'accessMe' | 'noGroupsA' | 'guestA' | 'managerA' | 'agentA' | 'noTenant'
  | 'hrA' | 'hr2A' | 'hrNoName' | 'adminA' | 'oldAdminA' | 'hrB' | 'accessHrA' | 'hrIsMe' | 'hrMailMe' | 'hrMailMeUnverified' | 'meAndHr' | 'meAndAdmin';
const claims = (o: Record<string, unknown>) => jwtAuthorizer({ sub: SUB.me, email: MAIL.me, email_verified: 'true', tenant_id: A, 'cognito:groups': '[employee]', given_name: 'Thandiwe', family_name: 'Mokoena', ...o });
const hr = (o: Record<string, unknown>) => claims({ sub: SUB.hr, email: MAIL.hr, 'cognito:groups': '[hr_staff]', given_name: 'Naledi', family_name: 'Sithole', ...o });
export function authorizer(who: Who): unknown {
  switch (who) {
    case 'me': return claims({});
    case 'meB': return claims({ tenant_id: B });
    case 'other': return claims({ sub: SUB.other, email: 'sipho.dube@sunbirdbakery.example', given_name: 'Sipho', family_name: 'Dube' });
    case 'accessMe': return claims({ token_use: 'access' });
    case 'noGroupsA': return claims({ 'cognito:groups': undefined });
    case 'guestA': return claims({ 'cognito:groups': '[guest]' });
    case 'managerA': return claims({ 'cognito:groups': '[manager perm-recruitment]' });
    case 'agentA': return { lambda: { actor: 'AGENT', tenant_id: A } };
    case 'noTenant': return claims({ tenant_id: undefined });
    case 'hrA': return hr({});
    case 'hr2A': return hr({ sub: SUB.hr2, email: MAIL.hr2, given_name: 'Lerato', family_name: 'Nkosi' });
    case 'hrNoName': return hr({ given_name: undefined, family_name: undefined });
    case 'adminA': return hr({ sub: SUB.owner, email: MAIL.owner, 'cognito:groups': '[admin]', given_name: 'Bongani', family_name: 'Zulu' });
    case 'oldAdminA': return hr({ sub: SUB.owner, email: MAIL.owner, 'cognito:groups': '[TalentFlowAdmin]', 'custom:isAdmin': 'true', given_name: 'Bongani', family_name: 'Zulu' });
    case 'hrB': return hr({ sub: SUB.hrB, email: 'hr@company-b.example', tenant_id: B });
    case 'accessHrA': return hr({ token_use: 'access' });
    case 'hrIsMe': return claims({ 'cognito:groups': '[employee hr_staff]' });
    case 'hrMailMe': return hr({ sub: 'sub-nh373-second-login-0007', email: MAIL.me.toUpperCase() });
    case 'hrMailMeUnverified': return hr({ sub: 'sub-nh373-second-login-0007', email: MAIL.me.toUpperCase(), email_verified: 'false' });
    case 'meAndHr': return claims({ 'cognito:groups': '[employee hr_staff]' });
    case 'meAndAdmin': return claims({ 'cognito:groups': '[admin employee]' });
    default: throw new Error(who);
  }
}
/** Callers that are not an employee's ID token on the four employee routes (AC-1). */
export const NOT_EMPLOYEE: Who[] = ['accessMe', 'noGroupsA', 'hrA', 'adminA', 'guestA', 'agentA'];
/** Callers that are neither HR nor the owner on the HR routes (AC-8). */
export const NOT_HR: Who[] = ['me', 'managerA', 'guestA', 'accessHrA', 'agentA', 'noGroupsA'];

// ---------------------------------------------------------------- one call

export type RouteName = 'proofLink' | 'myList' | 'myCreate' | 'myCancel' | 'hrList' | 'hrOne' | 'hrProof' | 'reveal' | 'decide';
export const ROUTES: Record<RouteName, { key: string; method: string; lambda: Lambda; path: (p: Record<string, string>) => string }> = {
  proofLink: { key: 'POST /v1/me/requests/proof-link', method: 'POST', lambda: 'myRequestProofLink', path: () => '/v1/me/requests/proof-link' },
  myList: { key: 'GET /v1/me/requests', method: 'GET', lambda: 'myRequests', path: () => '/v1/me/requests' },
  myCreate: { key: 'POST /v1/me/requests', method: 'POST', lambda: 'myRequests', path: () => '/v1/me/requests' },
  myCancel: { key: 'POST /v1/me/requests/{request_id}/cancel', method: 'POST', lambda: 'myRequests', path: (p) => `/v1/me/requests/${p['request_id']}/cancel` },
  hrList: { key: 'GET /v1/people/requests', method: 'GET', lambda: 'personRequestsRead', path: () => '/v1/people/requests' },
  hrOne: { key: 'GET /v1/people/{id}/requests/{request_id}', method: 'GET', lambda: 'personRequestsRead', path: (p) => `/v1/people/${p['id']}/requests/${p['request_id']}` },
  hrProof: { key: 'POST /v1/people/{id}/requests/{request_id}/proof-link', method: 'POST', lambda: 'personRequestsRead', path: (p) => `/v1/people/${p['id']}/requests/${p['request_id']}/proof-link` },
  reveal: { key: 'POST /v1/people/{id}/requests/{request_id}/reveal', method: 'POST', lambda: 'revealRequestValue', path: (p) => `/v1/people/${p['id']}/requests/${p['request_id']}/reveal` },
  decide: { key: 'POST /v1/people/{id}/requests/{request_id}/decide', method: 'POST', lambda: 'personRequestDecide', path: (p) => `/v1/people/${p['id']}/requests/${p['request_id']}/decide` },
};
export const EMPLOYEE_ROUTES: RouteName[] = ['proofLink', 'myList', 'myCreate', 'myCancel'];
export const HR_ROUTES: RouteName[] = ['hrList', 'hrOne', 'hrProof', 'reveal', 'decide'];

export type Call = { service: string; op?: string; table?: string; input?: any; level?: string; message?: string; keyId?: string; plain?: string; context?: unknown; bus?: string; source?: string; detailType?: string; detail?: any; key?: string; bucket?: string; range?: string; expiresIn?: number; putContentType?: string; putContentLength?: number; disposition?: string; signableHeaders?: string[] };
export type Run = { status: number; body: any; raw: string; headers: Record<string, string>; response: any; error?: { name?: string; message: string }; calls: Call[]; logs: string[]; dynamo: Call[]; reads: Call[]; queries: Call[]; writes: Call[]; kms: Call[]; events: Call[]; s3: Call[]; tables: Record<string, Row[]>; all: string };
export type WorldOpts = {
  rows?: Row[]; objects?: Record<string, { size: number; contentType: string }>; pageRows?: number; ignoreProjection?: boolean; fail?: unknown; now?: string;
  kmsFail?: boolean; kmsEncryptFail?: boolean; kmsKey?: string | null; failTransactItem?: { index: number; times?: number }; eventsPartial?: { failIndex: number; times?: number };
  indexPlant?: { index: string; rows: Row[] };
};
export type Ask = { route: RouteName; who?: Who; authorizer?: unknown; body?: unknown; rawBody?: string; query?: Record<string, string>; headers?: Record<string, string>; path?: Record<string, string> };
const WRITE = /^(PutItem|UpdateItem|DeleteItem|BatchWriteItem|TransactWriteItems)$/;
const READ = /^(GetItem|BatchGetItem|Query|Scan|TransactGetItems)$/;

/** The default body of each route. */
function defaultBody(route: RouteName): unknown {
  if (route === 'proofLink') return { request_type: 'bank_account', fileName: 'Bank letter.pdf', contentType: 'application/pdf', fileSize: 120_000 };
  if (route === 'myCreate') return goodBody('bank_account');
  if (route === 'decide') return { decision: 'approve', version: 4 };
  if (route === 'myCancel' || route === 'hrProof' || route === 'reveal') return {};
  return undefined;
}

export function call(a: Ask, w: WorldOpts = {}, env: Record<string, string | undefined> = {}): Run {
  const r0 = ROUTES[a.route];
  const path = a.path ?? (a.route === 'myCancel' ? { request_id: reqId(1) } : ['hrOne', 'hrProof', 'reveal', 'decide'].includes(a.route) ? { id: ME.id, request_id: reqId(1) } : undefined);
  const body = 'body' in a ? a.body : defaultBody(a.route);
  const event = httpEvent({ authorizer: a.authorizer ?? authorizer(a.who ?? (EMPLOYEE_ROUTES.includes(a.route) ? 'me' : 'hrA')), path, query: a.query, headers: a.headers, body });
  if (a.rawBody !== undefined) event.body = a.rawBody;
  const rawPath = r0.path(path ?? {});
  event.routeKey = r0.key; event.rawPath = rawPath; event.requestContext.routeKey = r0.key;
  event.requestContext.http.path = rawPath; event.requestContext.http.method = r0.method;
  const dir = mkdtempSync(join(tmpdir(), 'nh-373-'));
  const worldFile = join(dir, 'world.json');
  const eventFile = join(dir, 'event.json');
  const world = {
    tables: { [TABLE]: w.rows ?? [] }, indexes: {}, secrets: {}, cognito: { users: [] }, tablesOut: true,
    s3: { bucket: BUCKET, objects: w.objects ?? {}, ...(a.route === 'hrProof' && !w.objects ? { anyObject: true } : {}) }, // child lock nh-373.4: HR's proof link now looks at the file first, so a call that holds no file list gets one small file for any key
    ...(w.pageRows ? { queryPageSize: w.pageRows } : {}),
    ...(w.ignoreProjection ? { ignoreProjection: true } : {}), ...(w.fail ? { fail: w.fail } : {}),
    ...(w.failTransactItem ? { failTransactItem: w.failTransactItem } : {}), ...(w.eventsPartial ? { eventsPartial: w.eventsPartial } : {}),
    ...(w.indexPlant ? { indexPlant: w.indexPlant } : {}),
    kmsKey: w.kmsKey === null ? undefined : (w.kmsKey ?? KEY_ARN), ...(w.kmsFail ? { kmsFail: true } : {}), ...(w.kmsEncryptFail ? { kmsEncryptFail: true } : {}), now: w.now ?? NOW,
  };
  writeFileSync(worldFile, JSON.stringify(world));
  writeFileSync(eventFile, JSON.stringify(freshSignIn(event, w.now ?? NOW))); // NH-558: the password was just typed, unless the test says otherwise
  const none = (name: string, message: string): Run => ({ status: NaN, body: null, raw: '', headers: {}, response: undefined, error: { name, message }, calls: [], logs: [], dynamo: [], reads: [], queries: [], writes: [], kms: [], events: [], s3: [], tables: {}, all: '' });
  const handler = HANDLER[r0.lambda];
  if (!existsSync(handler)) return none('NotBuilt', `${handler} does not exist yet (NH-373 builds it)`);
  const envVars: Record<string, string> = { CORE_PEOPLE_TABLE: TABLE, KMS_KEY_ARN: KEY_ARN, EVENT_BUS_NAME: BUS, UPLOAD_BUCKET: BUCKET };
  for (const [k, v] of Object.entries(env)) { if (v === undefined) delete envVars[k]; else envVars[k] = v; }
  const r = spawnSync(process.execPath, ['--no-warnings', '--require', join(FAKE_AWS, 'cjs-hook.cjs'), '--import', join(FAKE_AWS, 'register.mjs'), join(FAKE_AWS, 'run.mjs'), handler, eventFile], {
    cwd: dir, encoding: 'utf8', timeout: 120_000, maxBuffer: 256 * 1024 * 1024,
    env: { PATH: process.env['PATH'] ?? '', TEN03_WORLD: worldFile, AWS_REGION: 'af-south-1', AWS_ACCESS_KEY_ID: 'nh373-fake', AWS_SECRET_ACCESS_KEY: 'nh373-fake', POWERTOOLS_DEV: 'false', POWERTOOLS_TRACE_ENABLED: 'false', ...envVars },
  });
  const all = `${r.stdout ?? ''}\n${r.stderr ?? ''}`;
  const line = (r.stdout ?? '').split('\n').find((l) => l.startsWith('@@TEN03@@'));
  if (!line) return { ...none('NoResult', all.slice(-3000)), all };
  const out = JSON.parse(line.slice('@@TEN03@@'.length));
  const response = out.response;
  const raw = typeof response?.body === 'string' ? response.body : JSON.stringify(response?.body ?? null);
  let parsed: unknown = raw;
  try { parsed = JSON.parse(raw); } catch { /* not JSON */ }
  const calls = (out.calls ?? []) as Call[];
  const logs = calls.filter((c) => c.service === 'log').map((c) => String(c.message ?? JSON.stringify(c)));
  const headers = Object.fromEntries(Object.entries((response?.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), String(v)]));
  const dynamo = calls.filter((c) => c.service === 'dynamodb');
  return {
    status: Number(response?.statusCode), body: parsed, raw, headers, response, error: out.error, calls, logs, dynamo,
    reads: dynamo.filter((c) => READ.test(c.op ?? '')), queries: dynamo.filter((c) => c.op === 'Query'), writes: dynamo.filter((c) => WRITE.test(c.op ?? '')),
    kms: calls.filter((c) => c.service === 'kms'), events: calls.filter((c) => c.service === 'events' || c.service === 'events-failed'), s3: calls.filter((c) => c.service === 's3'),
    tables: out.tables ?? {}, all: [...logs, all.replace(line, '')].join('\n'),
  };
}
export const logObjects = (r: Run): Record<string, any>[] => r.logs.map((l) => { try { return JSON.parse(l); } catch { return { message: l }; } });
/** The stored items of a kind after a run. */
export const itemsOf = (r: Run, kind: string): Row[] => (r.tables[TABLE] ?? []).filter((i) => i['kind']?.S === kind);
export const itemOf = (r: Run, sk: string): Row | undefined => (r.tables[TABLE] ?? []).find((i) => i['sk']?.S === sk);
/** A row in plain JSON (AttributeValue form undone). */
export function plain(row: Row | undefined): any {
  if (!row) return undefined;
  const un = (v: any): any => (v === undefined ? undefined : 'S' in v ? v.S : 'N' in v ? Number(v.N) : 'BOOL' in v ? v.BOOL : 'NULL' in v ? null : 'M' in v ? Object.fromEntries(Object.entries(v.M).map(([k, x]) => [k, un(x)])) : 'L' in v ? v.L.map(un) : v);
  return Object.fromEntries(Object.entries(row).map(([k, v]) => [k, un(v)]));
}
/** The order of the calls that matter: a short word for each. */
export function order(r: Run): string[] {
  return r.calls.flatMap((c) => {
    if (c.service === 'dynamodb') return [c.op === 'Query' ? (c.input?.IndexName ? `Query:${c.input.IndexName}` : 'Query') : c.op === 'GetItem' ? `GetItem:${String(c.input?.Key?.sk?.S ?? '?').split('#')[0]}` : String(c.op)];
    if (c.service === 'events' || c.service === 'events-failed') return ['PutEvents'];
    if (c.service === 'kms') return [String(c.op)];
    if (c.service === 's3') return [String(c.op)];
    return [];
  });
}
/** Every string any recorded DynamoDB call used that starts TENANT# (keys and key conditions). */
export const keyStrings = (r: Run): string[] => r.dynamo.flatMap((c) => {
  const out: string[] = [];
  const walk = (x: any) => { if (x && typeof x === 'object') for (const v of Object.values(x)) { if (typeof v === 'string' && /^TENANT#/.test(v)) out.push(v); else if (v && typeof v === 'object') walk(v); } };
  walk(c.input);
  return out;
});
/** An expression with its #names put back. */
export const resolved = (expr: string | undefined, names: Record<string, string> | undefined) => String(expr ?? '').replace(/#\w+/g, (m) => names?.[m] ?? m);
/** The items of every TransactWriteItems call, flattened: { op, item }. */
export function transactItems(r: Run): { op: string; input: any }[] {
  return r.writes.filter((c) => c.op === 'TransactWriteItems').flatMap((c) => (c.input?.TransactItems ?? []).map((t: any) => { const op = Object.keys(t)[0]!; return { op, input: t[op] }; }));
}
/** Every S3 call that names a key (signed links and direct calls). */
export const s3Keys = (r: Run): string[] => r.s3.map((c) => String(c.key ?? ''));
