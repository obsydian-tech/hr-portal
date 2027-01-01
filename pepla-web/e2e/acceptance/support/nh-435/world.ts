import { freshSignIn } from '../nh-558/fresh';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { httpEvent } from '../ten-02/lambda-harness';
import {
  A, B, BANK, BUCKET, BUS, EMPLOYEE_ROUTES, HANDLER as HANDLER373, KEY_ARN, MAIL, ME, NOW, OTHER, PNG, REPO, ROUTES as ROUTES373, SUB, TABLE, authorizer, goodBody, person, proofId, proofKeyOf, reqId, request,
  type Ask as Ask373, type Call, type Person, type Row, type Run as Run373, type RouteName as RouteName373, type Type, type Who, av, plain, itemsOf, logObjects,
} from '../nh-373/world';

/**
 * NH-435 (NH-373 leftovers N-1 to N-4): how long a proof file is kept, one proof per request, clean file names, and a value tied to its person.
 * Runs the real handlers once per call, in a fresh Node process, against ./fake-aws (nh-373's copy plus: PutObjectTagging and CopyObject on the
 * world's S3 objects, which keep a tag set, a type and a version count; a KMS that ties a ciphertext to the EncryptionContext it was made with;
 * a presigner that records the Tagging and the unhoistableHeaders it was given). The people, requests, callers and planted ciphertexts are
 * nh-373's (support/nh-373/world.ts); this file adds the two Show routes of the record (nh-370's revealPersonField, nh-372's revealMyField)
 * and the S3 state after a run. Nothing reaches AWS or any AI. Spec: onboarding-cards/specs/NH-435.md.
 */
export { A, B, BANK, BUCKET, BUS, KEY_ARN, MAIL, ME, NOW, OTHER, PNG, REPO, SUB, TABLE, authorizer, av, goodBody, itemsOf, logObjects, person, plain, proofId, proofKeyOf, reqId, request };
export type { Call, Person, Row, Type, Who };
const FAKE_AWS = join(__dirname, 'fake-aws');
export const HANDLER = {
  ...HANDLER373,
  revealPersonField: join(REPO, 'lambda', 'revealPersonField', 'index.mjs'),
  revealMyField: join(REPO, 'lambda', 'revealMyField', 'index.mjs'),
};
export const SHARED_KEY_FILE = join(REPO, 'lambda', 'shared', 'person-value-key.mjs');

export type RouteName = RouteName373 | 'revealPerson' | 'revealMe';
type RouteDef = { key: string; method: string; lambda: keyof typeof HANDLER; path: (p: Record<string, string>) => string };
export const ROUTES: Record<RouteName, RouteDef> = {
  ...(ROUTES373 as Record<RouteName373, RouteDef>),
  revealPerson: { key: 'POST /v1/people/{id}/reveal', method: 'POST', lambda: 'revealPersonField', path: (p) => `/v1/people/${p['id']}/reveal` },
  revealMe: { key: 'POST /v1/me/details/reveal', method: 'POST', lambda: 'revealMyField', path: () => '/v1/me/details/reveal' },
};

/** The ciphertext the fake KMS reads: base64 of kms:<key>[@<context as sorted JSON>]|<plain text>. */
export const ctxJson = (c: Record<string, string>) => JSON.stringify(Object.fromEntries(Object.entries(c).sort(([x], [y]) => (x < y ? -1 : 1))));
export const ctWith = (plainText: string, context: Record<string, string> | null, key = KEY_ARN) => Buffer.from(`kms:${key}${context ? `@${ctxJson(context)}` : ''}|${plainText}`, 'utf8').toString('base64');
/** A value as NH-435 stores it for a person: tied to the company and the person. */
export const ctFor = (plainText: string, p: Person) => ctWith(plainText, { tenant_id: p.tenant ?? A, person_id: p.id });
/** The context a person's value must be opened with. */
export const ctxOf = (p: Person) => ({ tenant_id: p.tenant ?? A, person_id: p.id });

export type S3Object = { size: number; contentType: string; tags?: Record<string, string>; version?: number };
export type Run = Omit<Run373, 'calls'> & { calls: Call[]; objects: Record<string, S3Object>; tagged: Call[]; copies: Call[]; presigned: Call[]; heads: Call[] };
export type WorldOpts = {
  rows?: Row[]; objects?: Record<string, S3Object>; pageRows?: number; fail?: unknown; now?: string; kmsKey?: string | null; kmsFail?: boolean; kmsEncryptFail?: boolean;
  failTransactItem?: { index: number; times?: number }; eventsPartial?: { failIndex: number; times?: number }; indexPlant?: { index: string; rows: Row[] };
};
export type Ask = Omit<Ask373, 'route'> & { route: RouteName };
const WRITE = /^(PutItem|UpdateItem|DeleteItem|BatchWriteItem|TransactWriteItems)$/;
const READ = /^(GetItem|BatchGetItem|Query|Scan|TransactGetItems)$/;

function defaultBody(route: RouteName): unknown {
  if (route === 'proofLink') return { request_type: 'bank_account', fileName: 'Bank letter.pdf', contentType: 'application/pdf', fileSize: 120_000 };
  if (route === 'myCreate') return goodBody('bank_account');
  if (route === 'decide') return { decision: 'approve', version: 4 };
  if (route === 'revealPerson' || route === 'revealMe') return { field: 'bank_account' };
  if (route === 'myCancel' || route === 'hrProof' || route === 'reveal') return {};
  return undefined;
}
const HR_PATHED: RouteName[] = ['hrOne', 'hrProof', 'reveal', 'decide', 'revealPerson'];

export function call(a: Ask, w: WorldOpts = {}, env: Record<string, string | undefined> = {}): Run {
  const r0 = ROUTES[a.route];
  const path = a.path ?? (a.route === 'myCancel' ? { request_id: reqId(1) } : a.route === 'revealPerson' ? { id: ME.id } : HR_PATHED.includes(a.route) ? { id: ME.id, request_id: reqId(1) } : undefined);
  const body = 'body' in a ? a.body : defaultBody(a.route);
  const employee = EMPLOYEE_ROUTES.includes(a.route as RouteName373) || a.route === 'revealMe';
  const event = httpEvent({ authorizer: a.authorizer ?? authorizer(a.who ?? (employee ? 'me' : 'hrA')), path, query: a.query, headers: a.headers, body });
  if (a.rawBody !== undefined) event.body = a.rawBody;
  const rawPath = r0.path(path ?? {});
  event.routeKey = r0.key; event.rawPath = rawPath; event.requestContext.routeKey = r0.key;
  event.requestContext.http.path = rawPath; event.requestContext.http.method = r0.method;
  const dir = mkdtempSync(join(tmpdir(), 'nh-435-'));
  const worldFile = join(dir, 'world.json');
  const eventFile = join(dir, 'event.json');
  const world = {
    tables: { [TABLE]: w.rows ?? [] }, indexes: {}, secrets: {}, cognito: { users: [] }, tablesOut: true,
    s3: { bucket: BUCKET, objects: JSON.parse(JSON.stringify(w.objects ?? {})) },
    ...(w.pageRows ? { queryPageSize: w.pageRows } : {}), ...(w.fail ? { fail: w.fail } : {}),
    ...(w.failTransactItem ? { failTransactItem: w.failTransactItem } : {}), ...(w.eventsPartial ? { eventsPartial: w.eventsPartial } : {}),
    ...(w.indexPlant ? { indexPlant: w.indexPlant } : {}),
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
    env: { PATH: process.env['PATH'] ?? '', TEN03_WORLD: worldFile, AWS_REGION: 'af-south-1', AWS_ACCESS_KEY_ID: 'nh435-fake', AWS_SECRET_ACCESS_KEY: 'nh435-fake', POWERTOOLS_DEV: 'false', POWERTOOLS_TRACE_ENABLED: 'false', ...envVars },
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

// ---------------------------------------------------------------- planted files and requests

/** A proof file as the bucket holds it after an upload through the link: the tag the link signs, and one version. */
export const upload = (n: number, p: Person = ME, tag: string | null = 'unused'): Record<string, S3Object> => ({ [proofKeyOf(p, proofId(n))]: { ...PNG, ...(tag ? { tags: { proof: tag } } : {}), version: 1 } });
/** The one tag a file carries after a run. */
export const tagOf = (r: Run, n: number, p: Person = ME): string | undefined => r.objects[proofKeyOf(p, proofId(n))]?.tags?.['proof'];
/** The tag calls and copies, as words: "tag <key> proof=x", "copy <key> proof=closed". */
export const s3Writes = (r: Run): string[] => r.s3.filter((c) => c.op === 'PutObjectTagging' || c.op === 'CopyObject').map((c) => `${c.op === 'CopyObject' ? 'copy' : 'tag'} ${c.key} ${c.op === 'CopyObject' ? (c as any).tagging : (c as any).tags?.join('&')}`);
/** A create body for proof n of a type. */
export const createBody = (type: Type, n: number, file: string | null = 'Proof, 12 Dec 2026.png'): Record<string, unknown> => {
  const b = goodBody(type, n);
  if (file === null) delete b['file_name']; else b['file_name'] = file;
  return b;
};
/** A waiting request of ME for proof n (the proof is already used). */
export const held = (n: number, o: { type?: Type; status?: 'OPEN' | 'APPROVED' | 'DECLINED' | 'CANCELLED'; at?: string; p?: Person; proofN?: number } = {}): Row =>
  request(o.p ?? ME, { n, type: o.type ?? 'bank_account', status: o.status ?? 'OPEN', at: o.at, proof: proofId(o.proofN ?? n) });

export const asJson = (r: Run) => `${r.status} ${r.raw.slice(0, 300)} ${r.error ? JSON.stringify(r.error).slice(0, 600) : ''}`;
export const FILE_OK = ['Bank letter, 10 Dec 2026 – Thandi Mokoena (final).pdf', 'Éowyn\'s ID.png', 'a.pdf', 'x'.repeat(200)];
/** Characters a file name may not hold: U+0000-U+001F, U+007F and the format characters (\p{Cf}). */
export const FILE_BAD: [string, string][] = [
  ['U+0000', 'a\u0000b.pdf'], ['U+000A', 'a\nb.pdf'], ['U+001B', 'a\u001bb.pdf'], ['U+007F', 'a\u007fb.pdf'], ['U+202E (right-to-left override)', 'invoice\u202Efdp.exe'],
  ['U+200B (zero-width space)', 'a\u200bb.pdf'], ['U+FEFF (byte order mark)', '\ufeffletter.pdf'], ['U+001F', 'a\u001fb.pdf'], ['U+0009 (tab)', 'a\tb.pdf'],
];
export type { S3Object as Obj };
