import { freshSignIn } from '../nh-558/fresh';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { httpEvent } from '../ten-02/lambda-harness';
import { EMPLOYEE_ROUTES, order } from '../nh-373/world';
import {
  A, B, BUCKET, BUS, HANDLER, KEY_ARN, ME, NOW, OTHER, REPO, ROUTES, TABLE, authorizer, logObjects, proofId, proofKeyOf, reqId, request, person, upload, tagOf, s3Writes, createBody, itemsOf, plain, asJson, goodBody, held,
  type Ask as Ask435, type Call, type Row, type Run as Run435, type RouteName, type Type, type WorldOpts as WorldOpts435,
} from '../nh-435/world';

/**
 * NH-448 (the NH-435 leftovers, red): the proof file's tag when a send fails or is sent twice. This is nh-435's `call()` (support/nh-435/world.ts)
 * copied, code added only, because nh-435's `call()` does not pass four hooks of the stand-in DynamoDB on to the fake world: `landBeforeTransact`,
 * `cancelTransactItem`, `cancelUnreadable` and `landBeforeOp` (they are in support/nh-435/fake-aws/client-dynamodb.mjs, which is imported
 * unchanged, never edited). Each added line is marked "NH-448". Everything else here is nh-435's, and nothing in a locked support file is edited.
 */
export { A, B, BUCKET, KEY_ARN, ME, OTHER, REPO, TABLE, asJson, createBody, goodBody, held, itemsOf, logObjects, order, person, plain, proofId, proofKeyOf, reqId, request, s3Writes, tagOf, upload };
export type { Call, Row, Type };
const FAKE_AWS = join(__dirname, '..', 'nh-435', 'fake-aws');
export type Run = Run435;
export type Ask = Ask435;
// NH-448: the four hooks nh-435's call() leaves out, and the Secrets Manager world.
export type WorldOpts = WorldOpts435 & {
  landBeforeTransact?: { tables: Record<string, Row[]> };
  landBeforeOp?: { op: string; table?: string; nth?: number; tables: Record<string, Row[]> };
  cancelTransactItem?: { index: number; code: string; times?: number };
  cancelUnreadable?: { reasons?: string[]; times?: number };
};

const WRITE = /^(PutItem|UpdateItem|DeleteItem|BatchWriteItem|TransactWriteItems)$/;
const READ = /^(GetItem|BatchGetItem|Query|Scan|TransactGetItems)$/;

export function call(a: Ask, w: WorldOpts = {}, env: Record<string, string | undefined> = {}): Run {
  const r0 = ROUTES[a.route as RouteName];
  const path = a.path ?? (a.route === 'myCancel' ? { request_id: reqId(1) } : a.route === 'decide' ? { id: ME.id, request_id: reqId(1) } : undefined);
  const body = 'body' in a ? a.body : undefined;
  const employee = EMPLOYEE_ROUTES.includes(a.route as never);
  const event = httpEvent({ authorizer: a.authorizer ?? authorizer(a.who ?? (employee ? 'me' : 'hrA')), path, query: a.query, headers: a.headers, body });
  if (a.rawBody !== undefined) event.body = a.rawBody;
  const rawPath = r0.path(path ?? {});
  event.routeKey = r0.key; event.rawPath = rawPath; event.requestContext.routeKey = r0.key;
  event.requestContext.http.path = rawPath; event.requestContext.http.method = r0.method;
  const dir = mkdtempSync(join(tmpdir(), 'nh-448-'));
  const worldFile = join(dir, 'world.json');
  const eventFile = join(dir, 'event.json');
  const world = {
    tables: { [TABLE]: w.rows ?? [] }, indexes: {}, secrets: {}, cognito: { users: [] }, tablesOut: true,
    s3: { bucket: BUCKET, objects: JSON.parse(JSON.stringify(w.objects ?? {})) },
    ...(w.pageRows ? { queryPageSize: w.pageRows } : {}), ...(w.fail ? { fail: w.fail } : {}),
    ...(w.failTransactItem ? { failTransactItem: w.failTransactItem } : {}), ...(w.eventsPartial ? { eventsPartial: w.eventsPartial } : {}),
    ...(w.indexPlant ? { indexPlant: w.indexPlant } : {}),
    // NH-448: the four hooks.
    ...(w.landBeforeTransact ? { landBeforeTransact: w.landBeforeTransact } : {}), ...(w.landBeforeOp ? { landBeforeOp: w.landBeforeOp } : {}),
    ...(w.cancelTransactItem ? { cancelTransactItem: w.cancelTransactItem } : {}), ...(w.cancelUnreadable ? { cancelUnreadable: w.cancelUnreadable } : {}),
    kmsKey: w.kmsKey === null ? undefined : (w.kmsKey ?? KEY_ARN), ...(w.kmsFail ? { kmsFail: true } : {}), ...(w.kmsEncryptFail ? { kmsEncryptFail: true } : {}), now: w.now ?? NOW,
  };
  writeFileSync(worldFile, JSON.stringify(world));
  writeFileSync(eventFile, JSON.stringify(freshSignIn(event, w.now ?? NOW))); // NH-558: the password was just typed, unless the test says otherwise
  const none = (name: string, message: string): Run => ({ status: NaN, body: null, raw: '', headers: {}, response: undefined, error: { name, message }, calls: [], logs: [], dynamo: [], reads: [], queries: [], writes: [], kms: [], events: [], s3: [], tables: {}, all: '', objects: {}, tagged: [], copies: [], presigned: [], heads: [] });
  const handler = HANDLER[r0.lambda];
  if (!existsSync(handler)) return none('NotBuilt', `${handler} does not exist`);
  const envVars: Record<string, string> = { CORE_PEOPLE_TABLE: TABLE, KMS_KEY_ARN: KEY_ARN, EVENT_BUS_NAME: BUS, UPLOAD_BUCKET: BUCKET };
  for (const [k, v] of Object.entries(env)) { if (v === undefined) delete envVars[k]; else envVars[k] = v; }
  const r = spawnSync(process.execPath, ['--no-warnings', '--require', join(FAKE_AWS, 'cjs-hook.cjs'), '--import', join(FAKE_AWS, 'register.mjs'), join(FAKE_AWS, 'run.mjs'), handler, eventFile], {
    cwd: dir, encoding: 'utf8', timeout: 120_000, maxBuffer: 256 * 1024 * 1024,
    env: { PATH: process.env['PATH'] ?? '', TEN03_WORLD: worldFile, AWS_REGION: 'af-south-1', AWS_ACCESS_KEY_ID: 'nh448-fake', AWS_SECRET_ACCESS_KEY: 'nh448-fake', POWERTOOLS_DEV: 'false', POWERTOOLS_TRACE_ENABLED: 'false', ...envVars },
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
  const s3 = calls.filter((c) => c.service === 's3');
  return {
    status: Number(response?.statusCode), body: parsed, raw, headers, response, error: out.error, calls, logs, dynamo,
    reads: dynamo.filter((c) => READ.test(c.op ?? '')), queries: dynamo.filter((c) => c.op === 'Query'), writes: dynamo.filter((c) => WRITE.test(c.op ?? '')),
    kms: calls.filter((c) => c.service === 'kms'), events: calls.filter((c) => c.service === 'events' || c.service === 'events-failed'), s3,
    tables: out.tables ?? {}, all: [...logs, all.replace(line, '')].join('\n'),
    objects: out.objects ?? {}, tagged: s3.filter((c) => c.op === 'PutObjectTagging'), copies: s3.filter((c) => c.op === 'CopyObject'),
    presigned: s3.filter((c) => String(c.op).startsWith('presign')), heads: s3.filter((c) => c.op === 'GetObject'),
  };
}

/**
 * Runs the shared helper closeProof once for any key (support/nh-448/close-run.mjs) and answers the CopyObject call the fake S3 recorded:
 * { bucket, key, copySource }. The key need not be one a route would accept.
 */
export function closeCall(key: string): { bucket?: string; key?: string; copySource?: string } | undefined {
  const dir = mkdtempSync(join(tmpdir(), 'nh-448-close-'));
  const worldFile = join(dir, 'world.json');
  writeFileSync(worldFile, JSON.stringify({ tables: {}, indexes: {}, secrets: {}, cognito: { users: [] }, s3: { bucket: BUCKET, objects: { [key]: { size: 2048, contentType: 'image/png', tags: { proof: 'on-request' }, version: 1 } } } }));
  const r = spawnSync(process.execPath, ['--no-warnings', '--require', join(FAKE_AWS, 'cjs-hook.cjs'), '--import', join(FAKE_AWS, 'register.mjs'), join(__dirname, 'close-run.mjs'), join(REPO, 'lambda', 'shared', 'proof-file.mjs'), key], {
    cwd: dir, encoding: 'utf8', timeout: 60_000, env: { PATH: process.env['PATH'] ?? '', TEN03_WORLD: worldFile, AWS_REGION: 'af-south-1', AWS_ACCESS_KEY_ID: 'nh448-fake', AWS_SECRET_ACCESS_KEY: 'nh448-fake' },
  });
  const line = (r.stdout ?? '').split('\n').find((l) => l.startsWith('@@TEN03@@'));
  if (!line) throw new Error(`close-run.mjs gave no result: ${(r.stdout ?? '').slice(-500)} ${(r.stderr ?? '').slice(-1500)}`);
  const out = JSON.parse(line.slice('@@TEN03@@'.length)) as { calls: Call[] };
  return out.calls.find((c) => c.service === 's3' && c.op === 'CopyObject') as { bucket?: string; key?: string; copySource?: string } | undefined;
}
