import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { REPO } from '../infra-harness';
import { lambdaNamed, settingsOf } from '../rec-04/iam';
import { plain, unmarshall } from '../nh-365/store';
import { A, B, EMP as TEN02_EMP, SUB, STAFF, MAIL, authorizerOf, pool, tables as ten02Tables, type Caller } from '../ten-02/world';
import { httpEvent, type PoolUser } from '../ten-02/lambda-harness';

/**
 * NH-366 (ER-02): the copy module (lambda/shared/people-mirror.mjs), the copy script (scripts/people/copy-employees-to-record.mjs), and
 * the two Lambdas (createEmployee, reviewDocumentVerification) as the tests use them. Fixed companies, people and planted values.
 * Everything runs in a fresh Node process against ./fake-aws (nh-365's copy with a core-people table that refuses what DynamoDB refuses,
 * a KMS that records what it was asked to encrypt, an STS that can give no answer). Nothing reaches AWS, Postmark or any AI.
 */
export { REPO, A, B, SUB, STAFF, MAIL, plain, unmarshall };
export const MIRROR_FILE = join(REPO, 'lambda', 'shared', 'people-mirror.mjs');
export const SCRIPT_FILE = join(REPO, 'scripts', 'people', 'copy-employees-to-record.mjs');
export const CREATE_FILE = join(REPO, 'lambda', 'createEmployee', 'index.mjs');
export const REVIEW_FILE = join(REPO, 'lambda', 'reviewDocumentVerification', 'index.mjs');
export const TABLE = 'naleko-people-dev-core-people';
export const TABLE_PROD = 'naleko-people-prod-core-people';
export const DEV_ACCOUNT = '424556617428';
export const PROD_ACCOUNT = '937137806477';
const FAKE_AWS = join(__dirname, 'fake-aws');

export type AV = Record<string, any>;
export type Row = Record<string, AV>;
export type Tables = Record<string, Row[]>;
type Plain = string | number | boolean | null | undefined | Plain[] | { [k: string]: Plain };

/** A row as DynamoDB stores it, from plain values (maps and lists too). */
export function av(values: Record<string, Plain>): Row {
  const one = (v: Plain): AV => v === null ? { NULL: true } : typeof v === 'string' ? { S: v } : typeof v === 'number' ? { N: String(v) } : typeof v === 'boolean' ? { BOOL: v }
    : Array.isArray(v) ? { L: v.map(one) } : { M: Object.fromEntries(Object.entries(v as Record<string, Plain>).filter(([, x]) => x !== undefined).map(([k, x]) => [k, one(x)])) };
  const out: Row = {};
  for (const [k, x] of Object.entries(values)) if (x !== undefined) out[k] = one(x);
  return out;
}

// ---------------------------------------------------------------- planted values

/** Values that may never reach a log line, an output, an event, a history line or an error (AC-3, AC-7, AC-8). */
export const SECRET = {
  first: 'Thandiwe', last: 'Mkhize-Plantedsurname', middle: 'Nonhlanhla-Plantedmiddle', email: 'Thandi.Mkhize@Sunbird-Planted.example', phone: '082 555 0142',
  hrName: 'Hrplanted Staffname', hrEmail: 'hr.planted@sunbird-planted.example',
  rowIdCt: 'Uk9XSURDSVBIRVJURVhUMDAx', rowIdLast4: '0871', docIdCt: 'RE9DSURDSVBIRVJURVhUMDAy', docIdLast4: '5544',
  idNumber: '8601015009087', account: '62123456789', accountLast4: '6789', account2: '62987654321', bank: 'Plantedbank', branch: '250655', acctType: 'Cheque',
};
/** The plain numbers: never in any core-people item (the ciphertext holds them), never in any output, log line, event or error. */
export const PLAIN_NUMBERS = [SECRET.account, SECRET.account2, SECRET.idNumber, '62 123 456 789'];
/** Names, addresses and numbers of the planted person (the people's own PROFILE fields hold the first four on purpose). */
export const PERSONAL = [SECRET.first, SECRET.last, SECRET.email, SECRET.email.toLowerCase(), SECRET.phone, SECRET.middle, SECRET.hrName, SECRET.hrEmail];
/** Where the cipher texts and the last four may be: never in an output, a log line or an event. */
export const CIPHERS = [SECRET.rowIdCt, SECRET.docIdCt];

export const NOW_ISO = '2026-12-11T08:00:00.000Z';
export const today = () => new Date(Date.now() + 2 * 3600 * 1000).toISOString().slice(0, 10);

// ---------------------------------------------------------------- rows of the old stores

const id = (n: string) => `0190f0e0-1111-4000-8000-${n.padStart(12, '0')}`;
export const E = {
  manual: id('a1'), offer: id('a2'), blank: id('a3'), sentinel: id('a4'), badLast4: id('a5'), unapproved: id('a6'), noVerif: id('a7'), notBase64: id('a8'), noCompany: id('a9'),
  newest: id('aa'), failedOnly: id('ab'), otherCo: id('ac'), b1: id('b1'), rowOnly: id('ad'),
};
export const DOC = { id: 'doc-id-1', bank1: 'doc-bank-1', bank2: 'doc-bank-2' };

export function employee(eid: string, over: Record<string, Plain> = {}): Row {
  return av({
    employee_id: eid, first_name: 'Sipho', middle_name: SECRET.middle, last_name: 'Dube', email: `sipho.${eid.slice(-2)}@sunbird.example`, phone: '081 000 0000', department: 'Kitchen', job_title: 'Baker',
    stage: 'INVITED', step: 'DOCUMENTS', offer_accept_date: '2026-10-01', planned_start_date: '2099-01-05', created_at: '2026-11-20T08:00:00.000Z', created_by: 'HRA001',
    hr_staff_id: 'HRA001', hr_staff_name: SECRET.hrName, hr_staff_email: SECRET.hrEmail, tenant_id: A, user_sub: `sub-${eid.slice(-2)}`, ...over,
  });
}
export function document(eid: string, did: string, type: string, over: Record<string, Plain> = {}): Row {
  return av({ employee_id: eid, document_id: did, document_type: type, ocr_status: 'PASSED', verification_id: `ver-${did}`, upload_timestamp: '2026-11-21T08:00:00.000Z', hr_reviewed_at: '2026-11-22T08:00:00.000Z', hr_reviewed_by: 'hr@x.example', tenant_id: A, ...over });
}
export function verification(eid: string, did: string, type: string, over: Record<string, Plain> = {}): Row {
  return av({ verificationId: `ver-${did}`, employeeId: eid, documentId: did, documentType: type, decision: 'PASSED', createdAt: '2026-11-21T08:05:00.000Z', tenant_id: A, ...over });
}
export const idVerification = (eid: string, did: string, ct = SECRET.docIdCt, last4 = SECRET.docIdLast4, over: Record<string, Plain> = {}) => verification(eid, did, 'NATIONAL_ID', { idNumber_encrypted: ct, idNumber_last4: last4, name: 'Planted', ...over });
export const bankVerification = (eid: string, did: string, account = SECRET.account, over: Record<string, Plain> = {}) => verification(eid, did, 'BANK_CONFIRMATION', { accountNumber: account, bankName: SECRET.bank, branchCode: SECRET.branch, accountType: SECRET.acctType, accountHolder: 'Planted Holder', ...over });

/** The world every script test starts from: people in company A, one in company B, nothing in core-people yet. */
export function oldStores(): Tables {
  const rows: Tables = { employees: [], documents: [], 'document-verification': [], [TABLE]: [], [TABLE_PROD]: [] };
  const add = (e: Row, docs: Row[] = [], vers: Row[] = []) => { rows['employees']!.push(e); rows['documents']!.push(...docs); rows['document-verification']!.push(...vers); };
  // manual: HR-added, documents verified, start date long ago, capitals in the address, a row ID cipher AND an approved ID document (the document wins), an approved bank letter.
  add(employee(E.manual, { first_name: SECRET.first, last_name: SECRET.last, email: SECRET.email, phone: SECRET.phone, stage: 'VERIFIED', planned_start_date: '2024-02-01', id_number_encrypted: SECRET.rowIdCt, id_number_last4: SECRET.rowIdLast4 }),
    [document(E.manual, DOC.id, 'NATIONAL_ID'), document(E.manual, DOC.bank1, 'BANK_CONFIRMATION', { hr_reviewed_at: '2026-11-22T08:00:00.000Z' }), document(E.manual, DOC.bank2, 'BANK_CONFIRMATION', { hr_reviewed_at: '2026-11-25T08:00:00.000Z' })],
    [idVerification(E.manual, DOC.id), bankVerification(E.manual, DOC.bank1, SECRET.account2), bankVerification(E.manual, DOC.bank2, '62 123 456 789'.replace(/ /g, ''))]);
  // offer: made by an accepted offer, still INVITED, start date far ahead, no documents.
  add(employee(E.offer, { from_recruitment: { candidate_id: 'cand-1', role_id: 'role-1', offer_id: 'offer-7' }, planned_start_date: '2099-03-02' }));
  // blank start date, no job title, INVITED.
  add(employee(E.blank, { planned_start_date: '', job_title: '', created_at: '2026-11-20T23:30:00.000Z' }));
  // KMS_UNAVAILABLE on the row, NOT_FOUND on an approved bank letter.
  add(employee(E.sentinel, { stage: 'VERIFIED', planned_start_date: '2024-05-01', id_number_encrypted: 'KMS_UNAVAILABLE', id_number_last4: SECRET.rowIdLast4 }),
    [document(E.sentinel, 'doc-s-bank', 'BANK_CONFIRMATION')], [bankVerification(E.sentinel, 'doc-s-bank', 'NOT_FOUND')]);
  // a bad last four on a good cipher: the value is written without its last four, the person is still recorded.
  add(employee(E.badLast4, { stage: 'VERIFIED', planned_start_date: '2024-06-01', id_number_encrypted: SECRET.rowIdCt, id_number_last4: 'AB12' }));
  // decided only by the model (decision PASSED on the verification, no hr_reviewed_at on the documents row), a FAILED one and a MANUAL_REVIEW one.
  add(employee(E.unapproved, { stage: 'VERIFIED', planned_start_date: '2024-07-01' }),
    [document(E.unapproved, 'doc-u-id', 'NATIONAL_ID', { ocr_status: 'MANUAL_REVIEW', hr_reviewed_at: undefined }), document(E.unapproved, 'doc-u-bank', 'BANK_CONFIRMATION', { ocr_status: 'FAILED' }), document(E.unapproved, 'doc-u-bank2', 'BANK_CONFIRMATION', { ocr_status: 'MANUAL_REVIEW', hr_reviewed_at: undefined })],
    [idVerification(E.unapproved, 'doc-u-id'), bankVerification(E.unapproved, 'doc-u-bank'), bankVerification(E.unapproved, 'doc-u-bank2')]);
  // an approved bank letter that names no verification.
  add(employee(E.noVerif, { stage: 'VERIFIED', planned_start_date: '2024-08-01' }), [document(E.noVerif, 'doc-n-bank', 'BANK_CONFIRMATION', { verification_id: undefined })]);
  // a cipher that is not base64.
  add(employee(E.notBase64, { stage: 'VERIFIED', planned_start_date: '2024-09-01', id_number_encrypted: 'not base64 !!', id_number_last4: '1234' }));
  // a row with no company.
  add(employee(E.noCompany, { tenant_id: undefined }));
  // approved bank letter whose verification belongs to company B.
  add(employee(E.otherCo, { stage: 'VERIFIED', planned_start_date: '2024-10-01' }), [document(E.otherCo, 'doc-o-bank', 'BANK_CONFIRMATION')], [bankVerification(E.otherCo, 'doc-o-bank', SECRET.account, { tenant_id: B })]);
  // a row with only a row cipher (no documents).
  add(employee(E.rowOnly, { stage: 'VERIFIED', planned_start_date: '2024-11-01', id_number_encrypted: SECRET.rowIdCt, id_number_last4: SECRET.rowIdLast4 }));
  // company B's own person, with a document of its own.
  add(employee(E.b1, { tenant_id: B, first_name: 'Bea', last_name: 'Ndlovu', email: 'bea@b.example', stage: 'VERIFIED', planned_start_date: '2024-02-02' }),
    [document(E.b1, 'doc-b-id', 'NATIONAL_ID', { tenant_id: B })], [idVerification(E.b1, 'doc-b-id', 'Qk9ORVNJREVOQ0lQSEVS', '4321', { tenant_id: B })]);
  return rows;
}

// ---------------------------------------------------------------- the module

export type Mirror = Record<string, any>;
let mirror: Mirror | undefined;
/** The module, or a stand-in whose every export throws "not built" when the file does not exist yet. */
export async function mirrorModule(): Promise<Mirror> {
  if (!mirror) mirror = existsSync(MIRROR_FILE) ? await import(pathToFileURL(MIRROR_FILE).href) : new Proxy({}, { get: (_t, k) => (typeof k === 'string' && k !== 'then' ? () => { throw new Error('lambda/shared/people-mirror.mjs does not exist yet (NH-366 builds it)'); } : undefined) });
  return mirror!;
}

// ---------------------------------------------------------------- running things in a fresh process

export type Call = { service: string; op?: string; table?: string; input?: any; level?: string; message?: string; extra?: any; plaintext?: string; keyId?: string };
export type Sts = { Account: string; Arn: string; UserId?: string };
export type Out = { code: number; stdout: string; stderr: string; tables: Tables; calls: Call[]; writes: Call[]; logs: string[]; all: string };

const WRITE = /^(PutItem|UpdateItem|DeleteItem|BatchWriteItem|TransactWriteItems)$/;
const indexes = () => ({}) as Record<string, string[]>;

/** Runs the copy script once. `world` may carry sts, stsFails and fail. */
export function runScript(args: string[], world: { tables: Tables; sts?: Sts; stsFails?: boolean; fail?: unknown; pageSize?: number }, env: Record<string, string> = {}): Out {
  const dir = mkdtempSync(join(tmpdir(), 'nh-366-script-'));
  const worldFile = join(dir, 'world.json');
  writeFileSync(worldFile, JSON.stringify({ indexes: indexes(), secrets: {}, pageSize: 3, cognito: { users: [] }, ...structuredClone(world) }));
  let code = 0; let stdout = ''; let stderr = '';
  try {
    stdout = execFileSync(process.execPath, ['--no-warnings', '--require', join(FAKE_AWS, 'cjs-hook.cjs'), '--import', join(FAKE_AWS, 'register.mjs'), join(FAKE_AWS, 'script-run.mjs'), SCRIPT_FILE, ...args], {
      cwd: dir, encoding: 'utf8', timeout: 120_000, maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'],
      env: { PATH: `${join(FAKE_AWS, 'bin')}:${process.env['PATH'] ?? ''}`, TEN03_WORLD: worldFile, TEN03_WORLD_OUT: join(dir, 'after.json'), AWS_REGION: 'af-south-1', AWS_ACCESS_KEY_ID: 'nh366-fake', AWS_SECRET_ACCESS_KEY: 'nh366-fake', ...env },
    });
  } catch (e: any) { code = e.status ?? 1; stdout = String(e.stdout ?? ''); stderr = String(e.stderr ?? ''); }
  const after = existsSync(join(dir, 'after.json')) ? JSON.parse(readFileSync(join(dir, 'after.json'), 'utf8')) : { tables: world.tables, calls: [] };
  const calls = (after.calls ?? []) as Call[];
  const logs = calls.filter((c) => c.service === 'log').map((c) => JSON.stringify(c));
  return { code, stdout, stderr, tables: after.tables as Tables, calls, writes: calls.filter((c) => c.service === 'dynamodb' && WRITE.test(c.op ?? '')), logs, all: [stdout, stderr, ...logs].join('\n') };
}

/** The settings a Lambda has in infra/lambdas.tf today, with test values. A setting that is not in the map is a test-setup error. */
const SETTING_VALUES: Record<string, string> = {
  LEGACY_TENANT_ID: '', TENANTS_TABLE: 'naleko-people-dev-tenants', POSTMARK_API_TOKEN: 'nh366-fake-token', POSTMARK_SENDER_EMAIL: 'sender@nh366.example', LOGIN_URL: 'https://app.nh366.example/sign-in',
  COGNITO_POOL_ID: 'af-south-1_Ten02Fake', KMS_KEY_ARN: 'arn:aws:kms:af-south-1:000000000000:key/nh366', EVENT_BUS_NAME: 'nh366-bus', IDEMPOTENCY_TABLE: 'naleko-idempotency-keys',
  SFN_STATE_MACHINE_ARN: 'arn:aws:states:af-south-1:000000000000:stateMachine:nh366', COMPANY_NAME: 'Company A', APP_URL: 'https://app.nh366.example', INVITES_TABLE: 'employee_invites',
  INVITE_TEST_LINK: 'true', ENVIRONMENT: 'dev',
  BANK_HASH_SECRET_ID: 'naleko/people/bank-hash-key', // NH-374 adds this setting to myRequests and reviewDocumentVerification
};
/** The settings a function really has in infra/lambdas.tf (this card adds none). */
export function lambdaSettings(fn: string): Record<string, string> {
  const found = lambdaNamed(fn)[0];
  if (!found) throw new Error(`no ${fn} in infra/`);
  const out: Record<string, string> = {};
  for (const name of settingsOf(found.block).keys()) {
    if (!(name in SETTING_VALUES)) throw new Error(`test setup: ${fn} has a setting ${name} that this test has no value for`);
    out[name] = SETTING_VALUES[name]!;
  }
  return out;
}
export const settingNames = (fn: string): string[] => [...settingsOf(lambdaNamed(fn)[0]!.block).keys()].sort();

export type World = { tables: Tables; cognito: { users: PoolUser[] }; fail?: any; eventsFailAt?: number[] };
export type Run = { status: number; body: any; raw: string; response: any; error?: { name?: string; message: string }; calls: Call[]; tables: Tables; logs: string[]; all: string; world: World };

export function runLambda(file: string, event: unknown, w: World, env: Record<string, string>): Run {
  const dir = mkdtempSync(join(tmpdir(), 'nh-366-lambda-'));
  const worldFile = join(dir, 'world.json');
  const eventFile = join(dir, 'event.json');
  writeFileSync(worldFile, JSON.stringify({ indexes: indexes(), secrets: {}, pageSize: 4, postmark: { modes: [] }, ...structuredClone(w) }));
  writeFileSync(eventFile, JSON.stringify(event));
  const r = spawnSync(process.execPath, ['--no-warnings', '--require', join(FAKE_AWS, 'cjs-hook.cjs'), '--import', join(FAKE_AWS, 'register.mjs'), join(FAKE_AWS, 'run.mjs'), file, eventFile], {
    cwd: dir, encoding: 'utf8', timeout: 60_000, maxBuffer: 64 * 1024 * 1024,
    env: { PATH: process.env['PATH'] ?? '', TEN03_WORLD: worldFile, AWS_REGION: 'af-south-1', AWS_ACCESS_KEY_ID: 'nh366-fake', AWS_SECRET_ACCESS_KEY: 'nh366-fake', POWERTOOLS_DEV: 'false', POWERTOOLS_TRACE_ENABLED: 'false', ...env },
  });
  const all = `${r.stdout ?? ''}\n${r.stderr ?? ''}`;
  const line = (r.stdout ?? '').split('\n').find((l) => l.startsWith('@@TEN03@@'));
  if (!line) return { status: NaN, body: null, raw: '', response: undefined, error: { name: 'NoResult', message: all.slice(-2000) }, calls: [], tables: w.tables, logs: [], all, world: w };
  const out = JSON.parse(line.slice('@@TEN03@@'.length));
  const response = out.response;
  const raw = typeof response?.body === 'string' ? response.body : JSON.stringify(response?.body ?? null);
  let body: unknown = null;
  try { body = JSON.parse(raw); } catch { body = raw; }
  const calls = (out.calls ?? []) as Call[];
  const logs = calls.filter((c) => c.service === 'log').map((c) => JSON.stringify(c));
  return { status: Number(response?.statusCode), body, raw, response, error: out.error, calls, tables: out.tables, logs, all: [...logs, all.replace(line, '')].join('\n'), world: { ...w, tables: out.tables, cognito: out.cognito ?? w.cognito } };
}

// ---------------------------------------------------------------- the two Lambdas as a caller of company A or B

/** The world of ten-02 (two companies, an HR person each, documents and verifications), plus an empty core-people table. */
export function lambdaWorld(extra: Tables = {}): World {
  const t = ten02Tables({ legacyRows: false });
  return { tables: { ...structuredClone(t), [TABLE]: [], ...structuredClone(extra) }, cognito: structuredClone(pool()) };
}
export type Ask = { method?: string; path?: Record<string, string>; body?: unknown; headers?: Record<string, string> };
export function ask(fn: 'createEmployee' | 'reviewDocumentVerification', caller: Caller, a: Ask, w: World = lambdaWorld(), env: Record<string, string> = {}): Run {
  const event = httpEvent({ authorizer: authorizerOf(caller), path: a.path, body: a.body, headers: a.headers });
  if (a.method) event.requestContext.http.method = a.method;
  return runLambda(fn === 'createEmployee' ? CREATE_FILE : REVIEW_FILE, event, w, { ...lambdaSettings(fn), ...env });
}
export const NEW_BODY = (over: Record<string, unknown> = {}) => ({ first_name: SECRET.first, middle_name: SECRET.middle, last_name: SECRET.last, email: 'thandi.new@company-a.example', phone: '000 000 0000', department: 'Operations', job_title: 'Junior baker', hr_staff_id: STAFF.hrA, planned_start_date: '2099-02-01', ...over });
export const EMP = TEN02_EMP;

// ---------------------------------------------------------------- reading what was written

export const coreRows = (t: Tables, table = TABLE): Record<string, any>[] => (t[table] ?? []).map((r) => unmarshall(r));
export const itemsOf = (t: Tables, eid: string, tenant = A, table = TABLE) => coreRows(t, table).filter((i) => i['pk'] === `TENANT#${tenant}#PERSON#${eid}`);
export const itemOf = (t: Tables, eid: string, sk: string, tenant = A, table = TABLE) => itemsOf(t, eid, tenant, table).find((i) => i['sk'] === sk || String(i['sk']).startsWith(`${sk}#`) && sk.endsWith('#'));
export const itemsWithPrefix = (t: Tables, eid: string, prefix: string, tenant = A) => itemsOf(t, eid, tenant).filter((i) => String(i['sk']).startsWith(prefix));
export const writesToCore = (calls: Call[]) => calls.filter((c) => c.service === 'dynamodb' && WRITE.test(c.op ?? '') && (c.table ?? '').endsWith('-core-people') || (c.service === 'dynamodb' && c.op === 'TransactWriteItems' && JSON.stringify(c.input ?? {}).includes('-core-people')));
export const dynamoOps = (calls: Call[]) => calls.filter((c) => c.service === 'dynamodb');
export const kmsEncrypts = (calls: Call[]) => calls.filter((c) => c.service === 'kms' && c.op === 'Encrypt');
export const kmsDecrypts = (calls: Call[]) => calls.filter((c) => c.service === 'kms' && c.op === 'Decrypt');
/** A transaction call's items, as { action, item } on a given table. */
export function transactionItems(c: Call): { action: string; p: any }[] {
  return ((c.input?.TransactItems ?? []) as any[]).map((t) => { const k = Object.keys(t)[0]!; return { action: k, p: t[k] }; });
}
/** Every core-people transaction (or single write) call of a run. */
export function coreTransactions(calls: Call[]): Call[] {
  return calls.filter((c) => c.service === 'dynamodb' && c.op === 'TransactWriteItems' && transactionItems(c).some((i) => String(i.p?.TableName).endsWith('-core-people')));
}
/** Count lines of the script's output: "<words>: <number>", lower-cased label -> number (lines add up if a label repeats). */
export function countsOf(out: string): Record<string, number> {
  const m: Record<string, number> = {};
  for (const line of out.split('\n')) {
    const x = /^\s*([A-Za-z][A-Za-z0-9 ,'()/-]*?)\s*:\s*(\d+)\s*$/.exec(line);
    if (x) m[x[1]!.toLowerCase()] = (m[x[1]!.toLowerCase()] ?? 0) + Number(x[2]);
  }
  return m;
}
/** The count of the first label that contains `phrase`, or undefined. */
export const countOf = (counts: Record<string, number>, phrase: string): number | undefined => Object.entries(counts).find(([k]) => k.includes(phrase.toLowerCase()))?.[1];

export { readdirSync };
