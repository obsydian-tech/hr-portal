import { execFileSync, spawnSync } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPO } from '../infra-harness';
import { freshSignIn } from '../nh-558/fresh';
import { httpEvent } from '../ten-02/lambda-harness';
import { A, B, EMP as EMP02, authorizerOf, type Caller } from '../ten-02/world';
import { av as av366, lambdaWorld, SECRET as S366, TABLE as DEV_TABLE, itemOf, unmarshall, type Tables, type World as World366 } from '../nh-366/world';
import {
  BUCKET, BUS, EMPLOYEE_ROUTES, HANDLER, KEY_ARN, MAIL, MINE_KEYS, NEW, NEW_BANK, NOW, PNG, ROUTES, SUB, authorizer, goodBody, person, plain, profile, proofKeyOf, reqId, request, secureOf, proofId,
  FORBIDDEN, HR_REQUEST_KEYS, HR_TOP, NOT_FOUND, ME_B,
  type Ask, type Call, type Row, type Run, type WorldOpts, type Who,
} from '../nh-373/world';
import { av, ct, pid, secure, type Person } from '../nh-370/world';

/**
 * NH-374 (ER-10) step A: the bank change guard, server half. Runs the real handlers (lambda/myRequests, personRequestsRead, personRequestDecide,
 * reviewDocumentVerification) and the back-fill script (scripts/people/hash-bank-accounts.mjs) once per call, in a fresh Node process (a cold
 * Lambda; a "batch" runs several events in one process, a warm Lambda), against ./fake-aws: nh-376's copy plus, marked "NH-374", this card's table
 * name, the bank_account index (KEYS_ONLY), a Secrets Manager that answers the key and fails in named ways, an index or table that stops answering,
 * and a batch of events in one process. The key and every person here are invented test data. Nothing reaches AWS or any AI.
 * Spec: onboarding-cards/specs/NH-374.md. Card notes (the contract the tests pin beyond the spec's words): ../../cards/nh-374.md (T-374A.x).
 */
export { REPO, A, B, BUCKET, BUS, KEY_ARN, MAIL, MINE_KEYS, NEW, NEW_BANK, NOW, PNG, SUB, EMP02, DEV_TABLE, S366, av, ct, pid, person, plain, profile, request, reqId, secureOf, proofId, goodBody, itemOf, FORBIDDEN, HR_REQUEST_KEYS, HR_TOP, NOT_FOUND, ME_B };
export type { Ask, Call, Row, Run, Who, Person };
export const FAKE_AWS = join(__dirname, 'fake-aws');
export const TABLE = 'nh374-core-people-under-test';
export const SECRET_ID = 'naleko/people/bank-hash-key';
export const HASH_SCRIPT = join(REPO, 'scripts', 'people', 'hash-bank-accounts.mjs');
export const REVIEW_FILE = join(REPO, 'lambda', 'reviewDocumentVerification', 'index.mjs');
export const BANK_HASH_FILE = join(REPO, 'lambda', 'shared', 'bank-hash.mjs');
export const ITEMS = join(REPO, 'lambda', 'shared', 'people-items.mjs');
export const EVENTS = join(REPO, 'lambda', 'shared', 'people-events.mjs');

/** The key: 32 bytes (planted, invented), base64. KEY_B: another one. */
export const KEY_B64 = Buffer.alloc(32, 0x5a).toString('base64');
export const KEY_RAW_HEX = Buffer.alloc(32, 0x5a).toString('hex');
export const KEY_B_B64 = Buffer.alloc(32, 0x3c).toString('base64');
/** D-374.2, worked out here on its own: "v1:" + hex(HMAC-SHA256(key, "v1|" + company + "|" + digits)). */
export const hashOf = (tenant: string, digits: string, key = KEY_B64): string => `v1:${createHmac('sha256', Buffer.from(key, 'base64')).update(`v1|${tenant}|${digits}`).digest('hex')}`;
export const HASH_SHAPE = /^v1:[0-9a-f]{64}$/;
/** The account the default good body asks for ("1520 0990 35"): its cleaned digits. */
export const DIGITS = '1520099035';
export const LOG_MISSING = 'BANK_HASH_KEY_MISSING';

export type Opts = WorldOpts & {
  /** secret id -> { AWSCURRENT }; default: the key under SECRET_ID. `{}` holds no secret at all. */
  secrets?: Record<string, { AWSCURRENT: string | null }>;
  secretFail?: 'denied' | 'timeout' | 'throttled'; secretFailTimes?: number; failIndex?: string; failTableQueriesAfter?: number;
};
export type Out = Run & { responses: any[]; secretCalls: Call[] };

const defaultBody = (route: Ask['route']): unknown => {
  if (route === 'proofLink') return { request_type: 'bank_account', fileName: 'Bank letter.pdf', contentType: 'application/pdf', fileSize: 120_000 };
  if (route === 'myCreate') return goodBody('bank_account');
  if (route === 'decide') return { decision: 'approve', version: 4 };
  if (route === 'myCancel' || route === 'hrProof' || route === 'reveal') return {};
  return undefined;
};
export const ME: Person = { id: pid(1, 'me') };
/** The proof file of request n that the send looks at (a tiny PNG). */
export const proofObjects = (p: Person = ME, n = 7) => ({ [proofKeyOf(p, proofId(n))]: PNG });
function eventOf(a: Ask): any {
  const r0 = ROUTES[a.route];
  const path = a.path ?? (a.route === 'myCancel' ? { request_id: reqId(1) } : ['hrOne', 'hrProof', 'reveal', 'decide'].includes(a.route) ? { id: ME.id, request_id: reqId(1) } : undefined);
  const body = 'body' in a ? a.body : defaultBody(a.route);
  const event = httpEvent({ authorizer: a.authorizer ?? authorizer(a.who ?? (EMPLOYEE_ROUTES.includes(a.route) ? 'me' : 'hrA')), path, query: a.query, headers: a.headers, body });
  if (a.rawBody !== undefined) event.body = a.rawBody;
  const rawPath = r0.path(path ?? {});
  event.routeKey = r0.key; event.rawPath = rawPath; event.requestContext.routeKey = r0.key;
  event.requestContext.http.path = rawPath; event.requestContext.http.method = r0.method;
  if ((a as { at?: string }).at) event['@at'] = (a as { at?: string }).at; // NH-374: this event runs at this time (a later call of one warm Lambda)
  return event;
}
const WRITE = /^(PutItem|UpdateItem|DeleteItem|BatchWriteItem|TransactWriteItems)$/;
const READ = /^(GetItem|BatchGetItem|Query|Scan|TransactGetItems)$/;
const none = (name: string, message: string): Out => ({ status: NaN, body: null, raw: '', headers: {}, response: undefined, error: { name, message }, calls: [], logs: [], dynamo: [], reads: [], queries: [], writes: [], kms: [], events: [], s3: [], tables: {}, all: '', responses: [], secretCalls: [] });
function digest(out: any, all: string, spawnLog: string): Out {
  const response = out.response;
  const raw = typeof response?.body === 'string' ? response.body : JSON.stringify(response?.body ?? null);
  let parsed: unknown = raw;
  try { parsed = JSON.parse(raw); } catch { /* not JSON */ }
  const calls = (out.calls ?? []) as Call[];
  const logs = calls.filter((c) => c.service === 'log').map((c) => String(c.message ?? JSON.stringify(c)));
  const headers = Object.fromEntries(Object.entries((response?.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), String(v)]));
  const dynamo = calls.filter((c) => c.service === 'dynamodb');
  const bodyOf = (r: any) => { try { return JSON.parse(typeof r?.body === 'string' ? r.body : 'null'); } catch { return null; } };
  return {
    status: Number(response?.statusCode), body: parsed, raw, headers, response, error: out.error, calls, logs, dynamo,
    reads: dynamo.filter((c) => READ.test(c.op ?? '')), queries: dynamo.filter((c) => c.op === 'Query'), writes: dynamo.filter((c) => WRITE.test(c.op ?? '')),
    kms: calls.filter((c) => c.service === 'kms'), events: calls.filter((c) => c.service === 'events' || c.service === 'events-failed'), s3: calls.filter((c) => c.service === 's3'),
    tables: out.tables ?? {}, all: [...logs, spawnLog].join('\n'),
    responses: ((out.responses ?? [response]) as any[]).map((r) => ({ status: Number(r?.statusCode), body: bodyOf(r), raw: String(r?.body ?? '') })),
    secretCalls: calls.filter((c) => c.service === 'secretsmanager'),
  };
}

/** One or several events (a batch: one warm Lambda) of the four-route family. Settings: the table, the bus, the key setting; `env` overrides (undefined removes). */
export function run(asks: Ask | Ask[], w: Opts = {}, env: Record<string, string | undefined> = {}, custom?: { file: string; events: any[] }): Out {
  const list = Array.isArray(asks) ? asks : [asks];
  const lambda = custom ? undefined : ROUTES[list[0]!.route].lambda;
  const dir = mkdtempSync(join(tmpdir(), 'nh-374-'));
  const worldFile = join(dir, 'world.json');
  const eventFile = join(dir, 'event.json');
  const world = {
    tables: { [TABLE]: w.rows ?? [] }, indexes: {}, secrets: w.secrets ?? { [SECRET_ID]: { AWSCURRENT: KEY_B64 } }, cognito: { users: [] }, tablesOut: true,
    s3: { bucket: BUCKET, objects: w.objects ?? {} },
    ...(w.pageRows ? { queryPageSize: w.pageRows } : {}), ...(w.ignoreProjection ? { ignoreProjection: true } : {}), ...(w.fail ? { fail: w.fail } : {}),
    ...(w.failTransactItem ? { failTransactItem: w.failTransactItem } : {}), ...(w.eventsPartial ? { eventsPartial: w.eventsPartial } : {}), ...(w.indexPlant ? { indexPlant: w.indexPlant } : {}),
    ...(w.secretFail ? { secretFail: w.secretFail } : {}), ...(w.secretFailTimes !== undefined ? { secretFailTimes: w.secretFailTimes } : {}),
    ...(w.failIndex ? { failIndex: w.failIndex } : {}), ...(w.failTableQueriesAfter !== undefined ? { failTableQueriesAfter: w.failTableQueriesAfter } : {}),
    kmsKey: w.kmsKey === null ? undefined : (w.kmsKey ?? KEY_ARN), ...(w.kmsFail ? { kmsFail: true } : {}), ...(w.kmsEncryptFail ? { kmsEncryptFail: true } : {}), now: w.now ?? NOW,
  };
  writeFileSync(worldFile, JSON.stringify(world));
  const fresh = (a: Ask) => freshSignIn(eventOf(a), (a as { at?: string }).at ?? w.now ?? NOW); // NH-558: the password was just typed, unless the test says otherwise
  writeFileSync(eventFile, JSON.stringify(custom ? (custom.events.length === 1 ? custom.events[0] : { '@batch': custom.events }) : list.length === 1 && !Array.isArray(asks) ? fresh(list[0]!) : { '@batch': list.map(fresh) }));
  const handler = custom ? custom.file : HANDLER[lambda!];
  if (!existsSync(handler)) return none('NotBuilt', `${handler} does not exist`);
  const envVars: Record<string, string> = { CORE_PEOPLE_TABLE: TABLE, KMS_KEY_ARN: KEY_ARN, EVENT_BUS_NAME: BUS, UPLOAD_BUCKET: BUCKET, BANK_HASH_SECRET_ID: SECRET_ID };
  for (const [k, v] of Object.entries(env)) { if (v === undefined) delete envVars[k]; else envVars[k] = v; }
  const r = spawnSync(process.execPath, ['--no-warnings', '--require', join(FAKE_AWS, 'cjs-hook.cjs'), '--import', join(FAKE_AWS, 'register.mjs'), join(FAKE_AWS, 'run.mjs'), handler, eventFile], {
    cwd: dir, encoding: 'utf8', timeout: 120_000, maxBuffer: 256 * 1024 * 1024,
    env: { PATH: process.env['PATH'] ?? '', TEN03_WORLD: worldFile, AWS_REGION: 'af-south-1', AWS_ACCESS_KEY_ID: 'nh374-fake', AWS_SECRET_ACCESS_KEY: 'nh374-fake', POWERTOOLS_DEV: 'false', POWERTOOLS_TRACE_ENABLED: 'false', ...envVars },
  });
  const all = `${r.stdout ?? ''}\n${r.stderr ?? ''}`;
  const line = (r.stdout ?? '').split('\n').find((l) => l.startsWith('@@TEN03@@'));
  if (!line) return { ...none('NoResult', all.slice(-3000)), all };
  return digest(JSON.parse(line.slice('@@TEN03@@'.length)), all, all.replace(line, ''));
}

// ---------------------------------------------------------------------------------------------------------------- people and requests

/** A bank account as the store keeps it before encryption. */
export const bankJson = (digits: string, bank = 'Capitec') => JSON.stringify({ bank, branch: null, type: 'Savings', account_number: digits });
/** A SECURE item holding a bank account (and the given hash, or none). */
export function secureWith(p: Person, o: { digits?: string; hash?: string | null; plainJson?: string } = {}): Row {
  const r = secure(p, { bank_account: { plain: o.plainJson ?? bankJson(o.digits ?? '1100000001'), last4: (o.digits ?? '1100000001').slice(-4) } });
  delete r['bank_hash'];
  if (o.hash) r['bank_hash'] = { S: o.hash };
  return r;
}
/** Another person of a company: a PROFILE (name, status) and a SECURE with a bank account and the hash given. */
export function someone(n: number, o: { tenant?: string; first?: string; last?: string; status?: string; hash?: string | null; digits?: string } = {}): { person: Person; rows: Row[] } {
  const person: Person = { id: pid(n, 'oth'), ...(o.tenant ? { tenant: o.tenant } : {}) };
  return { person, rows: [profile({ ...person, first: o.first ?? `Name${n}`, last: o.last ?? `Surname${n}`, preferred: null, status: o.status ?? 'ACTIVE' }), secureWith(person, { hash: o.hash, digits: o.digits })] };
}
/** A bank request of a person: n (its id), the hash it carries, its status and times. */
export function bankReq(p: Person, n: number, o: { hash?: string | null; status?: 'OPEN' | 'APPROVED' | 'DECLINED' | 'CANCELLED'; at?: string; decidedAt?: string; type?: string; extra?: Record<string, unknown> } = {}): Row {
  const extra = { ...(o.hash ? { new_bank_hash: o.hash } : {}), ...(o.extra ?? {}) };
  return request(p, { n, type: (o.type ?? 'bank_account') as any, status: o.status ?? 'OPEN', ...(o.at ? { at: o.at } : {}), ...(o.decidedAt ? { decidedAt: o.decidedAt, decidedBy: SUB.hr, decidedByName: 'Naledi Sithole' } : {}), extra });
}
/** The requester of this card's tests: a linked employee holding a bank account; `rows` adds requests, others, notes. */
export function me(rows: Row[] = [], o: { status?: string; hash?: string | null; digits?: string } = {}): Row[] {
  return [profile({ ...ME, ...(o.status ? { status: o.status } : {}), markers: { bank_account: reqId(1) } }), secureWith(ME, { hash: o.hash, digits: o.digits ?? '1100000009' }), ...rows];
}
export const itemsOf = (r: { tables: Record<string, Row[]> }, kind: string, table = TABLE): Row[] => (r.tables[table] ?? []).filter((i) => i['kind']?.S === kind);
export const secureAfter = (r: { tables: Record<string, Row[]> }, p: Person = ME, table = TABLE): Record<string, any> | undefined => plain((r.tables[table] ?? []).find((i) => i['pk']?.S === `TENANT#${p.tenant ?? A}#PERSON#${p.id}` && i['sk']?.S === 'SECURE'));
export const reqAfter = (r: { tables: Record<string, Row[]> }, n = 1): Record<string, any> | undefined => plain((r.tables[TABLE] ?? []).find((i) => i['kind']?.S === 'REQ' && i['request_id']?.S === reqId(n)));
export const tx = (r: Run) => r.writes.filter((c) => c.op === 'TransactWriteItems');
export const txItems = (r: Run): { op: string; input: any }[] => tx(r).flatMap((c) => (c.input?.TransactItems ?? []).map((t: any) => { const op = Object.keys(t)[0]!; return { op, input: t[op] }; }));
/** An expression with its #names put back. */
export const resolved = (expr: string | undefined, names: Record<string, string> | undefined) => String(expr ?? '').replace(/#\w+/g, (m) => names?.[m] ?? m);
export const indexQueries = (r: Run, index = 'bank_account') => r.queries.filter((q) => q.input?.IndexName === index);
export const PEOPLE_DAY = 24 * 3600 * 1000;
/** An ISO time `ms` before another. */
export const before = (iso: string, ms: number) => new Date(Date.parse(iso) - ms).toISOString();

// ---------------------------------------------------------------------------------------------------------------- the onboarding fill

export type Review = Out & { world: World366 };
export const REVIEW_ENV: Record<string, string> = {
  ENVIRONMENT: 'dev', LEGACY_TENANT_ID: '', KMS_KEY_ARN: 'arn:aws:kms:af-south-1:000000000000:key/nh374', EVENT_BUS_NAME: 'nh374-bus', IDEMPOTENCY_TABLE: 'naleko-idempotency-keys', BANK_HASH_SECRET_ID: SECRET_ID,
};
export const REVIEW_DOC = 'doc-a-0001';
/** The ten-02 world with a record for John Doe of company A (PROFILE, and a SECURE when given), a bank letter and the verification it names. */
export function reviewWorld(o: { type?: string; ver?: Record<string, any>; secure?: Record<string, any>; noProfile?: boolean } = {}): World366 {
  const w = lambdaWorld();
  const type = o.type ?? 'BANK_CONFIRMATION';
  const docRow = w.tables['documents']!.find((r) => r['document_id']?.S === REVIEW_DOC)!;
  docRow['document_type'] = { S: type };
  const ver = w.tables['document-verification']!.find((r) => r['verificationId']?.S === 'ver-a-0001')!;
  ver['documentType'] = { S: type };
  Object.assign(ver, av366(o.ver ?? (type === 'NATIONAL_ID'
    ? { idNumber_encrypted: S366.docIdCt, idNumber_last4: S366.docIdLast4 }
    : { accountNumber: S366.account, bankName: S366.bank, branchCode: S366.branch, accountType: S366.acctType })));
  const pk = `TENANT#${A}#PERSON#${EMP02.a1}`;
  if (!o.noProfile) w.tables[DEV_TABLE]!.push(av366({ pk, sk: 'PROFILE', kind: 'PROFILE', tenant_id: A, person_id: EMP02.a1, employee_id: EMP02.a1, first_name: 'John', last_name: 'Doe', status: 'NEW', version: 1, origin: 'migration', changed_by: 'migration:copy-employees', changed_at: '2026-12-01T08:00:00.000Z' }));
  if (o.secure) w.tables[DEV_TABLE]!.push(av366({ pk, sk: 'SECURE', kind: 'SECURE', tenant_id: A, person_id: EMP02.a1, origin: 'migration', changed_by: 'migration:copy-employees', changed_at: '2026-12-01T08:00:00.000Z', ...o.secure }));
  return w;
}
/** HR (company A) passes the document. Key: the default key, unless `w` says otherwise. */
export function review(w: World366, o: { decision?: string; secrets?: Opts['secrets']; secretFail?: Opts['secretFail']; secretFailTimes?: number; env?: Record<string, string | undefined>; caller?: Caller; now?: string } = {}): Review {
  const caller: Caller = o.caller ?? 'hrA';
  const event = httpEvent({ authorizer: authorizerOf(caller), path: { id: REVIEW_DOC }, body: { decision: o.decision ?? 'PASSED', employee_id: EMP02.a1, notes: 'Looks right.' } });
  event.requestContext.http.method = 'PATCH';
  const dir = mkdtempSync(join(tmpdir(), 'nh-374-review-'));
  const worldFile = join(dir, 'world.json');
  const eventFile = join(dir, 'event.json');
  writeFileSync(worldFile, JSON.stringify({
    indexes: {}, secrets: o.secrets ?? { [SECRET_ID]: { AWSCURRENT: KEY_B64 } }, pageSize: 4, postmark: { modes: [] }, ...(o.secretFail ? { secretFail: o.secretFail } : {}),
    ...(o.secretFailTimes !== undefined ? { secretFailTimes: o.secretFailTimes } : {}), now: o.now ?? '2026-12-19T08:00:00.000Z', ...structuredClone(w),
  }));
  writeFileSync(eventFile, JSON.stringify(event));
  const envVars: Record<string, string> = { ...REVIEW_ENV };
  for (const [k, v] of Object.entries(o.env ?? {})) { if (v === undefined) delete envVars[k]; else envVars[k] = v; }
  const r = spawnSync(process.execPath, ['--no-warnings', '--require', join(FAKE_AWS, 'cjs-hook.cjs'), '--import', join(FAKE_AWS, 'register.mjs'), join(FAKE_AWS, 'run.mjs'), REVIEW_FILE, eventFile], {
    cwd: dir, encoding: 'utf8', timeout: 60_000, maxBuffer: 64 * 1024 * 1024,
    env: { PATH: process.env['PATH'] ?? '', TEN03_WORLD: worldFile, AWS_REGION: 'af-south-1', AWS_ACCESS_KEY_ID: 'nh374-fake', AWS_SECRET_ACCESS_KEY: 'nh374-fake', POWERTOOLS_DEV: 'false', POWERTOOLS_TRACE_ENABLED: 'false', ...envVars },
  });
  const all = `${r.stdout ?? ''}\n${r.stderr ?? ''}`;
  const line = (r.stdout ?? '').split('\n').find((l) => l.startsWith('@@TEN03@@'));
  if (!line) return { ...none('NoResult', all.slice(-3000)), all, world: w } as Review;
  const out = digest(JSON.parse(line.slice('@@TEN03@@'.length)), all, all.replace(line, ''));
  return { ...out, world: { ...w, tables: out.tables as Tables } };
}
/** The SECURE item of John Doe after a review. */
export const johnSecure = (r: { tables: Record<string, any[]> }, table = DEV_TABLE): Record<string, any> | undefined => {
  const row = (r.tables[table] ?? []).find((i: any) => i['pk']?.S === `TENANT#${A}#PERSON#${EMP02.a1}` && i['sk']?.S === 'SECURE');
  return row ? unmarshall(row) : undefined;
};

// ---------------------------------------------------------------------------------------------------------------- the back-fill script

export type ScriptOut = { code: number; stdout: string; stderr: string; tables: Tables; calls: Call[]; writes: Call[]; all: string };
export const SCRIPT_TABLE = DEV_TABLE;
/** Runs scripts/people/hash-bank-accounts.mjs once under the fake AWS (no outbound call; the aws command answers `sts get-caller-identity` only). */
export function runHash(args: string[], world: { tables: Tables; secrets?: Opts['secrets']; secretFail?: Opts['secretFail']; sts?: { Account: string; Arn: string }; stsFails?: boolean; failIndex?: string; fail?: unknown }, env: Record<string, string> = {}): ScriptOut {
  const dir = mkdtempSync(join(tmpdir(), 'nh-374-script-'));
  const worldFile = join(dir, 'world.json');
  writeFileSync(worldFile, JSON.stringify({ indexes: {}, secrets: { [SECRET_ID]: { AWSCURRENT: KEY_B64 } }, pageSize: 3, cognito: { users: [] }, ...structuredClone(world) }));
  let code = 0; let stdout = ''; let stderr = '';
  try {
    stdout = execFileSync(process.execPath, ['--no-warnings', '--require', join(FAKE_AWS, 'cjs-hook.cjs'), '--import', join(FAKE_AWS, 'register.mjs'), join(FAKE_AWS, 'script-run.mjs'), HASH_SCRIPT, ...args], {
      cwd: dir, encoding: 'utf8', timeout: 120_000, maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'],
      env: { PATH: `${join(FAKE_AWS, 'bin')}:${process.env['PATH'] ?? ''}`, TEN03_WORLD: worldFile, TEN03_WORLD_OUT: join(dir, 'after.json'), AWS_REGION: 'af-south-1', AWS_ACCESS_KEY_ID: 'nh374-fake', AWS_SECRET_ACCESS_KEY: 'nh374-fake', ...env },
    });
  } catch (e: any) { code = e.status ?? 1; stdout = String(e.stdout ?? ''); stderr = String(e.stderr ?? ''); }
  const after = existsSync(join(dir, 'after.json')) ? JSON.parse(readFileSync(join(dir, 'after.json'), 'utf8')) : { tables: world.tables, calls: [] };
  const calls = (after.calls ?? []) as Call[];
  return { code, stdout, stderr, tables: after.tables as Tables, calls, writes: calls.filter((c) => c.service === 'dynamodb' && WRITE.test(c.op ?? '')), all: [stdout, stderr, ...calls.filter((c) => c.service === 'log').map((c) => String(c.message))].join('\n') };
}

/** The record page (GET /v1/people/{id}) as HR of company A reads it: the one answer that lists a person's waiting requests. */
export function getRecord(w: Opts = {}): Out {
  const event = httpEvent({ authorizer: authorizer('hrA'), path: { id: ME.id } });
  event.routeKey = 'GET /v1/people/{id}'; event.rawPath = `/v1/people/${ME.id}`; event.requestContext.routeKey = event.routeKey;
  event.requestContext.http.path = event.rawPath; event.requestContext.http.method = 'GET';
  return run({ route: 'hrOne' }, w, {}, { file: join(REPO, 'lambda', 'personGet', 'index.mjs'), events: [event] });
}
