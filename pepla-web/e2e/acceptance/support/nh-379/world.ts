import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { A, B, BANK, BUCKET, KEY_ARN, ME, NOW, OTHER, REPO, SUB, TABLE, av, plain, proofId, proofKeyOf, reqId, request, type Person, type Row, type Type } from '../nh-435/world';
import { ctFor, ctWith } from '../nh-435/world';
import { person, profile } from '../nh-373/world';

/**
 * NH-379 (ER-15) step A: Batsi reads the proof on a change request, server half. Runs the real lambda/readRequestProof/index.mjs for one
 * or more `request.created` events in ONE fresh Node process (fake-aws/run-many.mjs: one warm container), against ./fake-aws: nh-435's
 * stand-ins plus a Textract and a Bedrock that answer only what the test scripts and record every try that reaches the network, and a
 * whole-file GetObject. The people, requests and ciphertexts are nh-373's and nh-435's, under nh-373's table name, so the HR answer
 * after a run comes from the real personRequestsRead and personRequestDecide (support/nh-435/world.ts `call`). Nothing reaches AWS or any AI.
 * Spec: onboarding-cards/specs/NH-379.md.
 */
export { A, B, BANK, BUCKET, KEY_ARN, ME, NOW, OTHER, REPO, SUB, TABLE, av, plain, proofId, proofKeyOf, reqId, ctFor, ctWith };
export type { Person, Row, Type };
export const READER = join(REPO, 'lambda', 'readRequestProof', 'index.mjs');
export const TENANTS = 'nh379-tenants-under-test';
const FAKE_AWS = join(__dirname, 'fake-aws');

/** The record's name (D-379.7: the first and last name on the record), and what each type asks for (nh-373's NEW values). */
export const RECORD = { first: 'Thandi', last: 'Nkosi' };
export const ASKED: Record<Type, string> = { bank_account: '1520099035', id_number: '9407145012090', tax_number: '9876543210', legal_name: '', date_of_birth: '1994-07-15' };
export const ASKED_NAME = { first_name: 'Thandiwe', last_name: 'Dlamini' };
/** The numbers the record holds today (nh-373's secureOf), which must never reach the model. */
export const CURRENT: Partial<Record<Type, string>> = { bank_account: '62001234417', id_number: '9407145012088', tax_number: '1234567890' };
export const PHONE = '082 555 0147';
/** A marker inside the proof file's bytes: it must never reach the model (only Textract gets the file). */
export const FILE_MARK = 'NH379-FILE-BYTES-qvzjwkx';
export const FILE_NAME = 'Proof for Ms Nkosi, 10 Dec 2026.png';

/** A company row of the tenants table (pk TENANT#<id>, sk PROFILE), as modules.mjs reads it. */
export function company(o: { tenant?: string; status?: string; modules?: string[] | null; founding?: boolean } = {}): Row {
  const t = o.tenant ?? A;
  const item: Record<string, unknown> = { pk: `TENANT#${t}`, sk: 'PROFILE', tenant_id: t, name: 'Sunbird Bakery', status: o.status ?? 'ACTIVE', ...(o.founding ? { founding: true } : {}) };
  const row = Object.fromEntries(Object.entries(item).map(([k, v]) => [k, av(v)])) as Row;
  if (o.modules !== null) (row as any).modules = { SS: o.modules ?? ['onboarding', 'ask_batsi'] };
  return row;
}

/** The person's PROFILE: named RECORD, a real work email unless `robot` says otherwise. */
export function personProfile(p: Person = ME, o: { robot?: 'blackhole' | 'no-email' | false; first?: string; last?: string; extra?: Record<string, unknown>; markers?: Partial<Record<Type, string>> } = {}): Row {
  const mail = o.robot === 'blackhole' ? { work_email: 'thandi.nkosi.e2e@blackhole.postmarkapp.com' } : o.robot === 'no-email' ? { work_email: undefined } : {};
  return profile({ ...p, markers: o.markers, first: o.first ?? RECORD.first, last: o.last ?? RECORD.last, preferred: null, extra: { ...mail, ...(o.extra ?? {}) } });
}

/** What a request asks for, as myRequests stores it after NH-435 (secure types encrypted for the person). */
export function askedValue(type: Type, p: Person = ME, over?: string, bound = true): unknown {
  if (type === 'legal_name') return { ...ASKED_NAME };
  if (type === 'date_of_birth') return { date: over ?? ASKED.date_of_birth };
  const digits = over ?? ASKED[type];
  const text = type === 'bank_account' ? JSON.stringify({ bank: 'Capitec', branch: null, type: 'Savings', account_number: digits }) : digits;
  return { ct: bound ? ctFor(text, p) : ctWith(text, null), last4: digits.slice(-4) };
}
/** A waiting request n of a person, with its proof n. */
export function waiting(type: Type, o: { p?: Person; n?: number; asked?: string; bound?: boolean; status?: 'OPEN' | 'APPROVED' | 'DECLINED' | 'CANCELLED'; batsi?: Record<string, unknown>; extra?: Record<string, unknown> } = {}): Row {
  const p = o.p ?? ME;
  return request(p, { n: o.n ?? 1, type, status: o.status ?? 'OPEN', value: askedValue(type, p, o.asked, o.bound ?? true), file: FILE_NAME, proof: proofId(o.n ?? 1), extra: { ...(o.batsi ? { batsi_line: o.batsi } : {}), ...(o.extra ?? {}) } });
}
/** The proof file n of a person: a small PNG whose bytes hold FILE_MARK. */
export function proofFile(p: Person = ME, n = 1): Record<string, { size: number; contentType: string; body: string; tags: Record<string, string>; version: number }> {
  const bytes = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.from(`${FILE_MARK}-${p.id}-${n}`, 'utf8')]);
  return { [proofKeyOf(p, proofId(n))]: { size: bytes.length, contentType: 'image/png', body: bytes.toString('base64'), tags: { proof: 'on-request' }, version: 1 } };
}
/** A whole person (PROFILE, SECURE, employment, job, pay) with requests. */
export function personRows(p: Person = ME, o: Parameters<typeof personProfile>[1] = {}, extra: Row[] = []): Row[] {
  const rows = person(p, extra);
  // Each waiting request of the person holds its type's open marker on the PROFILE, as myRequests leaves it.
  const markers: Partial<Record<Type, string>> = { ...(o.markers ?? {}) };
  for (const x of extra) if (x['request_status']?.S === 'OPEN' && x['request_id']?.S && (x['pk']?.S ?? '').endsWith(`#PERSON#${p.id}`)) markers[x['request_type']!.S as Type] ??= x['request_id'].S;
  rows[0] = personProfile(p, { ...o, markers });
  return rows;
}

/** The `request.created` event the people stream puts on the onboarding bus (lambda/shared/people-events.mjs), as EventBridge delivers it. */
export function created(o: { tenant?: string; person?: string; request?: string; type?: Type | string; source?: string; detailType?: string; detail?: Record<string, unknown> } = {}): Record<string, unknown> {
  const detail = { tenant_id: o.tenant ?? A, person_id: o.person ?? ME.id, change_id: 'evt-nh379-0001', origin: 'self', actor: SUB.me, at: '2026-12-10T16:01:00.000Z', request_id: o.request ?? reqId(1), request_type: o.type ?? 'bank_account', ...(o.detail ?? {}) };
  return { version: '0', id: 'nh379-event-0001', 'detail-type': o.detailType ?? 'request.created', source: o.source ?? 'naleko.people', account: '111122223333', time: '2026-12-10T16:01:01Z', region: 'af-south-1', resources: [], detail };
}

// ---------------------------------------------------------------- the AI script

/** One page of text, as Textract reads it. */
export const page = (...lines: string[]) => ({ lines });
/** The model's answer text in the agreed form (section 3). */
export const answer = (names: string[], kind: string) => ({ text: JSON.stringify({ names, kind }) });
export type Script = { textract?: unknown[]; bedrock?: unknown[] };
/** The ordinary proof of each type, holding the record's name and the asked number. */
export function goodDoc(type: Type): string[] {
  switch (type) {
    case 'bank_account': return ['Capitec Bank', 'Confirmation of banking details', 'Account holder: Ms Thandi Nkosi', 'Account type: Savings', 'Account number: 1520 0990 35', 'Issued at the branch on request.'];
    case 'id_number': return ['REPUBLIC OF SOUTH AFRICA', 'IDENTITY CARD', 'Surname NKOSI', 'Names THANDI', 'Identity Number 9407145012090', 'Sex F'];
    case 'tax_number': return ['South African Revenue Service', 'Notice of registration', 'Taxpayer: Thandi Nkosi', 'Income tax reference number: 9876543210'];
    case 'date_of_birth': return ['REPUBLIC OF SOUTH AFRICA', 'IDENTITY CARD', 'Surname NKOSI', 'Names THANDI', 'Date of birth 1994-07-15'];
    case 'legal_name': return ['REPUBLIC OF SOUTH AFRICA', 'IDENTITY CARD', 'Surname DLAMINI', 'Names THANDIWE', 'Thandiwe Dlamini'];
  }
}
export const KIND: Record<Type, string> = { bank_account: 'bank_letter', id_number: 'id', tax_number: 'sars_letter', date_of_birth: 'id', legal_name: 'id' };
export const goodAnswer = (type: Type) => answer(type === 'legal_name' ? ['Thandiwe Dlamini'] : ['Thandi Nkosi'], KIND[type]);

// ---------------------------------------------------------------- one run

export type Call = { service: string; op?: string; n?: number; input?: any; table?: string; key?: string; bucket?: string; range?: string; whole?: boolean; message?: string; level?: string; attempt?: number; region?: string | null; maxAttempts?: number | null; requestTimeout?: number | null; abortSignal?: boolean; bytes?: number | null; sameAsFile?: boolean; s3Object?: string | null; modelId?: string | null; body?: any; unexpected?: boolean; context?: Record<string, string>; keyId?: string; queue?: string; detailType?: string };
export type Outcome = { response?: unknown; error?: { name?: string; message: string } };
export type ReaderRun = {
  built: boolean; loadError?: { name?: string; message: string }; outcomes: Outcome[]; calls: Call[]; logs: string[]; tables: Record<string, Row[]>; objects: Record<string, unknown>;
  textract: Call[]; bedrock: Call[]; s3: Call[]; kms: Call[]; dynamo: Call[]; writes: Call[]; events: Call[]; sqs: Call[]; other: Call[]; all: string;
};
export type ReaderWorld = {
  rows: Row[]; tenants?: Row[] | null; objects?: Record<string, unknown>; ai?: Script; env?: Record<string, string | undefined>; now?: string;
  fail?: unknown; failUpdate?: unknown[]; landBeforeOp?: { op: string; nth?: number; rows: Row[] }; landBeforeAi?: { service: 'textract' | 'bedrock'; rows: Row[] }; kmsFail?: boolean;
};
const WRITE = /^(PutItem|UpdateItem|DeleteItem|BatchWriteItem|TransactWriteItems)$/;
/** The reader's settings in the tests. AI_CALLS_ENABLED "true" is the switch on (step C); "false" is the default Terraform gives. */
export const ENV: Record<string, string> = { CORE_PEOPLE_TABLE: TABLE, TENANTS_TABLE: TENANTS, UPLOAD_BUCKET: BUCKET, KMS_KEY_ARN: KEY_ARN, AI_CALLS_ENABLED: 'true' };

/** Runs the reader for the events (default: one request.created for request 1 of ME, of that request's own type). */
export function read(w: ReaderWorld, events?: unknown[], together = false): ReaderRun {
  if (!events) {
    const own = w.rows.find((x) => x['request_id']?.S === reqId(1));
    events = [created({ type: own?.['request_type']?.S ?? 'bank_account' })];
  }
  const empty: ReaderRun = { built: false, outcomes: [], calls: [], logs: [], tables: { [TABLE]: w.rows }, objects: {}, textract: [], bedrock: [], s3: [], kms: [], dynamo: [], writes: [], events: [], sqs: [], other: [], all: '' };
  if (!existsSync(READER)) return { ...empty, loadError: { name: 'NotBuilt', message: `${READER} does not exist yet (NH-379 step A builds it)` } };
  const dir = mkdtempSync(join(tmpdir(), 'nh-379-'));
  const worldFile = join(dir, 'world.json');
  const eventsFile = join(dir, 'events.json');
  const tables: Record<string, Row[]> = { [TABLE]: structuredClone(w.rows) };
  if (w.tenants !== null) tables[TENANTS] = structuredClone(w.tenants ?? [company()]);
  const world = {
    tables, indexes: {}, secrets: {}, cognito: { users: [] }, tablesOut: true, s3: { bucket: BUCKET, objects: structuredClone(w.objects ?? proofFile()) },
    ai: structuredClone({ textract: w.ai?.textract ? { answers: w.ai.textract } : undefined, bedrock: w.ai?.bedrock ? { answers: w.ai.bedrock } : undefined }),
    kmsKey: KEY_ARN, now: w.now ?? '2026-12-10T16:01:05.000Z',
    ...(w.fail ? { fail: w.fail } : {}), ...(w.failUpdate ? { failUpdate: w.failUpdate } : {}), ...(w.kmsFail ? { kmsFail: true } : {}),
    ...(w.landBeforeOp ? { landBeforeOp: { op: w.landBeforeOp.op, nth: w.landBeforeOp.nth ?? 1, table: TABLE, tables: { [TABLE]: w.landBeforeOp.rows } } } : {}),
    ...(w.landBeforeAi ? { landBeforeAi: { service: w.landBeforeAi.service, tables: { [TABLE]: w.landBeforeAi.rows } } } : {}),
  };
  writeFileSync(worldFile, JSON.stringify(world));
  writeFileSync(eventsFile, JSON.stringify({ events, together }));
  const envVars: Record<string, string> = { ...ENV };
  for (const [k, v] of Object.entries(w.env ?? {})) { if (v === undefined) delete envVars[k]; else envVars[k] = v; }
  const r = spawnSync(process.execPath, ['--no-warnings', '--require', join(FAKE_AWS, 'cjs-hook.cjs'), '--import', join(FAKE_AWS, 'register.mjs'), join(FAKE_AWS, 'run-many.mjs'), READER, eventsFile], {
    cwd: dir, encoding: 'utf8', timeout: 120_000, maxBuffer: 256 * 1024 * 1024,
    env: { PATH: process.env['PATH'] ?? '', TEN03_WORLD: worldFile, AWS_REGION: 'af-south-1', AWS_ACCESS_KEY_ID: 'nh379-fake', AWS_SECRET_ACCESS_KEY: 'nh379-fake', POWERTOOLS_DEV: 'false', POWERTOOLS_TRACE_ENABLED: 'false', ...envVars },
  });
  const all = `${r.stdout ?? ''}\n${r.stderr ?? ''}`;
  const line = (r.stdout ?? '').split('\n').find((l) => l.startsWith('@@NH379@@'));
  if (!line) return { ...empty, built: true, loadError: { name: 'NoResult', message: all.slice(-3000) }, all };
  const out = JSON.parse(line.slice('@@NH379@@'.length));
  const calls = (out.calls ?? []) as Call[];
  const dynamo = calls.filter((c) => c.service === 'dynamodb');
  return {
    built: true, loadError: out.loadError, outcomes: out.outcomes ?? [], calls, tables: out.tables ?? {}, objects: out.objects ?? {},
    logs: calls.filter((c) => c.service === 'log').map((c) => String(c.message ?? '')),
    textract: calls.filter((c) => c.service === 'textract'), bedrock: calls.filter((c) => c.service === 'bedrock'), s3: calls.filter((c) => c.service === 's3'),
    kms: calls.filter((c) => c.service === 'kms'), dynamo, writes: dynamo.filter((c) => WRITE.test(c.op ?? '')),
    events: calls.filter((c) => c.service === 'events' || c.service === 'events-failed'), sqs: calls.filter((c) => c.service === 'sqs'),
    other: calls.filter((c) => !['dynamodb', 'log', 'textract', 'bedrock', 's3', 'kms', 'run', 'events', 'events-failed', 'sqs'].includes(c.service)), all,
  };
}

/** The request row n of a person after a run, in plain JSON. */
export const requestRow = (r: { tables: Record<string, Row[]> }, n = 1, p: Person = ME): any => plain((r.tables[TABLE] ?? []).find((i) => i['request_id']?.S === reqId(n) && i['pk']?.S === `TENANT#${p.tenant ?? A}#PERSON#${p.id}`));
/** batsi_line of request n after a run (undefined when none was written). */
export const lineOf = (r: { tables: Record<string, Row[]> }, n = 1, p: Person = ME): any => requestRow(r, n, p)?.batsi_line;
/** Each run's own calls (split at the { service: 'run' } marks). */
export function perRun(r: ReaderRun): Call[][] {
  const out: Call[][] = [];
  for (const c of r.calls) { if (c.service === 'run') out.push([]); else if (out.length) out[out.length - 1]!.push(c); }
  return out;
}
/** Every string inside a parsed JSON value (the model request body's texts, whatever its shape), joined by new lines. */
export function stringsOf(body: string): string {
  let v: unknown;
  try { v = JSON.parse(body); } catch { return body; }
  const out: string[] = [];
  const walk = (x: unknown) => { if (typeof x === 'string') out.push(x); else if (Array.isArray(x)) x.forEach(walk); else if (x && typeof x === 'object') Object.values(x).forEach(walk); };
  walk(v);
  return out.join('\n');
}
/** A pattern for a run of digits written with up to `gap` non-letter, non-digit characters between any two of them (spaces, dashes, line breaks). */
export const spread = (digits: string, gap = 12) => new RegExp(digits.split('').map((d) => d.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join(`[^\\p{L}\\p{Nd}]{0,${gap}}`), 'u');
/** A valid South African ID number (Luhn check digit) that starts with the six digits yymmdd. */
export function saId(yymmdd: string, rest = '501208'): string {
  const body = `${yymmdd}${rest}`;
  for (let d = 0; d <= 9; d++) {
    const s = `${body}${d}`;
    let sum = 0;
    for (let i = 0; i < 13; i++) { let n = Number(s[12 - i]); if (i % 2 === 1) { n *= 2; if (n > 9) n -= 9; } sum += n; }
    if (sum % 10 === 0) return s;
  }
  throw new Error('no check digit');
}
