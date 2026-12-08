import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LAMBDA, conditionsHold, httpEvent, jwtAuthorizer, row, type Call, type PoolUser, type Row, type Tables } from '../ten-02/lambda-harness';

/**
 * NH-289 (REC-06.2 leftovers, Q-1 a): runs the real Lambdas, each call in its own fresh Node process (a cold Lambda), against the TEN-02 fake AWS
 * (../ten-02/fake-aws, used as it is) with one file of this card's own in front of it (./fake-aws/client-dynamodb.mjs): the owner write on the employees
 * table can be made to fail (access denied, throttled, a server error, or never answering) or to race a delete of the row. The clock is real, so the
 * 3-second limit of AC-4 really takes 3 seconds. Nothing reaches AWS, Postmark or any AI service.
 *
 * The world: two companies. A is also the founding client (the legacy rule, LEGACY_TENANT_ID = A) only when a test says so; by default the rule is off.
 * All names and addresses are made up.
 */
export { conditionsHold, row, type Call, type PoolUser, type Row, type Tables };

const FAKE_AWS = join(__dirname, 'fake-aws');
export const A = 'ten_aaaaaaaaaaaaaaaaaaaaaaaaaa';
export const B = 'ten_bbbbbbbbbbbbbbbbbbbbbbbbbb';
export const TENANTS = 'naleko-people-dev-tenants';
export const POOL = 'af-south-1_Nh289Fake';

export const ID = {
  hireA: '7c1e2a90-4b3d-4f6e-9a12-0d5e8b7c3a01', // A's recruitment hire, INVITED, no owner, no sign-in yet
  hireB: '7c1e2a90-4b3d-4f6e-9a12-0d5e8b7c3b01', // B's recruitment hire, the same
  legacy: '7c1e2a90-4b3d-4f6e-9a12-0d5e8b7c3c01', // a founding-client recruitment hire: no tenant_id, no owner
  handOwned: '7c1e2a90-4b3d-4f6e-9a12-0d5e8b7c3d01', // hand-added, INVITED, its owner already written (its sign-in is unused)
  handNoOwner: '7c1e2a90-4b3d-4f6e-9a12-0d5e8b7c3e01', // hand-added, INVITED, no owner (its first invite failed)
  otherA: '7c1e2a90-4b3d-4f6e-9a12-0d5e8b7c3f01', // another employee of A, ACTIVE, with their own sign-in and owner
};
export const MAIL = {
  hrA: 'thandi.hr@nh289-company-a.example',
  hrB: 'bongani.hr@nh289-company-b.example',
  hireA: 'naledi.dlamini@nh289-private-mail.example',
  hireB: 'bea.ndlovu@nh289-private-mail.example',
  legacy: 'lee.mokoena@nh289-private-mail.example',
  handOwned: 'sipho.khumalo@nh289-private-mail.example',
  handNoOwner: 'ayanda.zulu@nh289-private-mail.example',
  otherA: 'john.doe@nh289-company-a.example',
};
export const SUB = {
  hrA: 'nh289-sub-hr-a',
  hrB: 'nh289-sub-hr-b',
  handOwned: 'nh289-sub-hand-owned',
  otherA: 'nh289-sub-other-a',
  someoneElse: 'nh289-sub-someone-else',
};
export const STAFF = { hrA: 'HRA289', hrB: 'HRB289' };
export const DOC = { hireA: 'doc-nh289-hire-a-0001', hireB: 'doc-nh289-hire-b-0001', otherA: 'doc-nh289-other-a-0001' };

type Person = keyof typeof MAIL;
const FIRST: Record<string, [string, string]> = {
  hireA: ['Naledi', 'Dlamini'], hireB: ['Bea', 'Ndlovu'], legacy: ['Lee', 'Mokoena'], handOwned: ['Sipho', 'Khumalo'], handNoOwner: ['Ayanda', 'Zulu'], otherA: ['John', 'Doe'],
};

/** An employees row as DynamoDB stores it. `tenant` undefined: a founding-client row with no company field. */
export function employee(who: Exclude<Person, 'hrA' | 'hrB'>, opts: { tenant?: string | undefined; owner?: string; stage?: string; recruitment?: boolean } = {}): Row {
  const [first, last] = FIRST[who]!;
  const tenant = 'tenant' in opts ? opts.tenant : who === 'hireB' ? B : who === 'legacy' ? undefined : A;
  const r = row({
    employee_id: ID[who as keyof typeof ID], first_name: first, last_name: last, email: MAIL[who], phone: '082 555 0199', department: 'Operations', job_title: 'Junior baker',
    stage: opts.stage ?? 'INVITED', planned_start_date: '2026-12-01', created_at: '2026-11-20T08:00:00.000Z', created_by: tenant === B ? STAFF.hrB : STAFF.hrA,
    hr_staff_id: tenant === B ? STAFF.hrB : STAFF.hrA, ...(tenant ? { tenant_id: tenant } : {}), ...(opts.owner ? { user_sub: opts.owner } : {}),
  });
  if (opts.recruitment ?? /^hire|^legacy/.test(who)) r['from_recruitment'] = { M: { candidate_id: { S: `CAND-NH289-${who}` }, offer_id: { S: `offer-nh289-${who}` } } };
  return r;
}

function document(emp: string, doc: string, tenant: string): Row {
  return row({
    employee_id: emp, document_id: doc, document_type: 'BANK_CONFIRMATION', s3_key: `uploads/${emp}/${doc}.pdf`, s3_bucket: 'nh289-uploads',
    ocr_status: 'MANUAL_REVIEW', upload_timestamp: '2026-11-21T08:00:00.000Z', file_name: 'bank.pdf', tenant_id: tenant,
  });
}

/** The seeded world: the six people, one document each for A's hire, B's hire and the other employee of A, the companies and the members. */
export function tables(): Tables {
  return {
    employees: [
      employee('hireA'),
      employee('hireB'),
      employee('legacy'),
      employee('handOwned', { owner: SUB.handOwned, recruitment: false }),
      employee('handNoOwner', { recruitment: false }),
      employee('otherA', { owner: SUB.otherA, stage: 'ACTIVE', recruitment: false }),
    ],
    documents: [document(ID.hireA, DOC.hireA, A), document(ID.hireB, DOC.hireB, B), document(ID.otherA, DOC.otherA, A)],
    'document-verification': [],
    employee_invites: [],
    employee_consents: [],
    'onboarding-events': [],
    'external-verification-requests': [],
    'naleko-idempotency-keys': [],
    'talent-flow-users': [],
    [TENANTS]: [
      row({ pk: `TENANT#${A}`, sk: 'PROFILE', tenant_id: A, name: 'Company A', status: 'ACTIVE' }),
      row({ pk: `TENANT#${B}`, sk: 'PROFILE', tenant_id: B, name: 'Company B', status: 'ACTIVE' }),
      row({ pk: `USER#${SUB.hrA}`, sk: `TENANT#${A}`, tenant_id: A }),
      row({ pk: `USER#${SUB.hrB}`, sk: `TENANT#${B}`, tenant_id: B }),
      row({ pk: `USER#${SUB.handOwned}`, sk: `TENANT#${A}`, tenant_id: A }),
      row({ pk: `USER#${SUB.otherA}`, sk: `TENANT#${A}`, tenant_id: A }),
    ],
  };
}

/** The pool: both HR people, the other employee of A (in use), and the hand-added person's unused sign-in. The hires have none yet. */
export function pool(): { users: PoolUser[] } {
  const u = (name: string, sub: string, groups: string[], status = 'CONFIRMED', extra: Record<string, string> = {}): PoolUser => ({
    username: name, sub, status, enabled: true, attributes: { email: name, email_verified: 'true', ...extra }, groups,
  });
  return {
    users: [
      u(MAIL.hrA, SUB.hrA, ['hr_staff'], 'CONFIRMED', { 'custom:staff_id': STAFF.hrA }),
      u(MAIL.hrB, SUB.hrB, ['hr_staff'], 'CONFIRMED', { 'custom:staff_id': STAFF.hrB }),
      u(MAIL.otherA, SUB.otherA, ['employee']),
      u(MAIL.handOwned, SUB.handOwned, ['employee'], 'FORCE_CHANGE_PASSWORD'),
    ],
  };
}

/** An unused sign-in (made by an earlier invite, nobody has set a password yet), in the employee group. */
export const unusedSignIn = (email: string, sub: string, groups = ['employee']): PoolUser => ({
  username: email, sub, status: 'FORCE_CHANGE_PASSWORD', enabled: true, attributes: { email, email_verified: 'true' }, groups,
});

export type World = { tables: Tables; cognito: { users: PoolUser[] }; nh289?: { ownerWrite?: 'denied' | 'throttle' | 'server' | 'hang'; vanish?: boolean }; flipOnUpdate?: { table: string; set: Row }; cognitoFail?: string[]; postmarkFail?: boolean };
export const world = (over: Partial<World> = {}): World => ({ tables: tables(), cognito: pool(), ...over });

/** Who calls: the claims of an ID token as API Gateway's JWT authorizer passes them. */
export type Who = Record<string, unknown>;
export const HR_A: Who = { sub: SUB.hrA, email: MAIL.hrA, email_verified: 'true', 'cognito:groups': '[hr_staff]', 'custom:staff_id': STAFF.hrA, given_name: 'Thandi', family_name: 'Hr', tenant_id: A, token_use: 'id' };
export const HR_B: Who = { sub: SUB.hrB, email: MAIL.hrB, email_verified: 'true', 'cognito:groups': '[hr_staff]', 'custom:staff_id': STAFF.hrB, given_name: 'Bongani', family_name: 'Hr', tenant_id: B, token_use: 'id' };
export const OTHER_A: Who = { sub: SUB.otherA, email: MAIL.otherA, email_verified: 'true', 'cognito:groups': '[employee]', tenant_id: A, token_use: 'id' };
/** A new employee's own token: the sign-in the invite made (its sub), their address, the employee group, their company. */
export const employeeToken = (sub: string, email: string, tenant: string): Who => ({ sub, email, email_verified: 'true', 'cognito:groups': '[employee]', tenant_id: tenant, token_use: 'id' });

/** Settings every run gets. `legacy` true: the legacy rule is on and A is the founding client. */
export function settings(opts: { legacy?: boolean; extra?: Record<string, string | undefined> } = {}): Record<string, string | undefined> {
  return {
    LEGACY_TENANT_ID: opts.legacy ? A : '',
    COGNITO_POOL_ID: POOL,
    TENANTS_TABLE: TENANTS,
    APP_URL: 'https://app.nh289.example',
    APP_BASE_URL: 'https://app.nh289.example',
    POSTMARK_API_TOKEN: 'nh289-fake-token',
    POSTMARK_SERVER_TOKEN: 'nh289-fake-token',
    POSTMARK_SENDER_EMAIL: 'no-reply@nh289.example',
    COMPANY_NAME: 'Company A',
    SFN_STATE_MACHINE_ARN: 'arn:aws:states:af-south-1:000000000000:stateMachine:naleko-onboarding-flow-nh289',
    INVITES_TABLE: 'employee_invites',
    EMPLOYEES_TABLE: 'employees',
    DOCUMENTS_TABLE: 'documents',
    VERIFICATIONS_TABLE: 'document-verification',
    VERIFICATION_TABLE: 'document-verification',
    UPLOAD_BUCKET: 'nh289-uploads',
    DOCUMENTS_BUCKET: 'nh289-uploads',
    S3_BUCKET: 'nh289-uploads',
    BUCKET_NAME: 'nh289-uploads',
    KMS_KEY_ID: 'alias/nh289',
    KMS_KEY_ARN: 'arn:aws:kms:af-south-1:000000000000:key/nh289',
    CONSENTS_TABLE: 'employee_consents',
    ENVIRONMENT: 'dev',
    ...(opts.extra ?? {}),
  };
}

export type Run = {
  status: number;
  body: any;
  raw: string;
  response: any;
  error?: { name: string; message: string; stack: string };
  calls: Call[];
  tables: Tables;
  cognito: { users: PoolUser[] };
  /** Real time the process took, in milliseconds. */
  ms: number;
  /** The process ended without printing a result (it was killed, or it never ended). */
  hung?: string;
};

export type Ask = { method?: string; path?: Record<string, string>; body?: unknown; legacy?: boolean; env?: Record<string, string | undefined>; timeoutMs?: number };

/** Calls one Lambda (lambda/<name>/index.mjs) once as `who`, against `w`. */
export function call(name: string, who: Who | null, w: World, a: Ask = {}): Run {
  const event = httpEvent({ authorizer: who ? jwtAuthorizer(who) : undefined, path: a.path, body: a.body });
  event.requestContext.http.method = a.method ?? 'GET';
  const dir = mkdtempSync(join(tmpdir(), 'nh-289-'));
  const worldFile = join(dir, 'world.json');
  const eventFile = join(dir, 'event.json');
  writeFileSync(worldFile, JSON.stringify({ pageSize: 4, secrets: {}, ...structuredClone(w) }));
  writeFileSync(eventFile, JSON.stringify(event));
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries({
    PATH: process.env['PATH'] ?? '', TEN02_WORLD: worldFile, TZ: 'UTC', AWS_REGION: 'af-south-1', AWS_ACCESS_KEY_ID: 'nh289-fake', AWS_SECRET_ACCESS_KEY: 'nh289-fake',
    POWERTOOLS_DEV: 'false', POWERTOOLS_TRACE_ENABLED: 'false', ...settings({ legacy: a.legacy, extra: a.env }),
  })) if (v !== undefined) env[k] = v;
  const started = Date.now();
  let out = '';
  let hung: string | undefined;
  try {
    out = execFileSync(process.execPath, ['--no-warnings', '--import', join(FAKE_AWS, 'register.mjs'), join(FAKE_AWS, 'run.mjs'), join(LAMBDA, name, 'index.mjs'), eventFile], {
      cwd: dir, encoding: 'utf8', timeout: a.timeoutMs ?? 30_000, maxBuffer: 32 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'], env,
    });
  } catch (e) {
    const err = e as { stdout?: string; stderr?: string; message?: string };
    out = String(err.stdout ?? '');
    hung = `the process ended without an answer: ${String(err.message ?? e).slice(0, 300)} ${String(err.stderr ?? '').slice(-300)}`;
  }
  const ms = Date.now() - started;
  const line = out.split('\n').find((l) => l.startsWith('@@TEN02@@'));
  if (!line) return { status: NaN, body: null, raw: '', response: undefined, calls: [], tables: w.tables, cognito: w.cognito, ms, hung: hung ?? 'the handler printed no result' };
  const r = JSON.parse(line.slice('@@TEN02@@'.length)) as { response: any; error?: Run['error']; calls: Call[]; tables: Tables; cognito: { users: PoolUser[] } };
  const raw = typeof r.response?.body === 'string' ? r.response.body : JSON.stringify(r.response?.body ?? null);
  let body: any = null;
  try { body = JSON.parse(raw); } catch { body = raw; }
  return { status: Number(r.response?.statusCode), body, raw, response: r.response, ...(r.error ? { error: r.error } : {}), calls: r.calls, tables: r.tables, cognito: r.cognito, ms };
}

/** POST /v1/employees/{id}/invite ("send the invite again"), as `who`. */
export const resend = (who: Who, id: string, w: World, a: Omit<Ask, 'path' | 'method'> = {}): Run => call('resendInvite', who, w, { ...a, method: 'POST', path: { id } });

/** The world after a run: its tables and pool, carried into the next call. */
export const after = (r: Run, over: Partial<World> = {}): World => ({ tables: r.tables, cognito: r.cognito, ...over });

/** The three owner routes (TEN-02: HR, or the sign-in whose sub is the row's user_sub). */
export const ownerRoutes = {
  uploadUrl: (who: Who, id: string, w: World, legacy = false) =>
    call('generateDocumentUploadUrl', who, w, { method: 'POST', path: { employee_id: id }, body: { documentType: 'NATIONAL_ID', fileName: 'id.pdf', contentType: 'application/pdf' }, legacy }),
  verifications: (who: Who, id: string, w: World, legacy = false) => call('getEmployeeDocumentVerifications', who, w, { path: { id }, legacy }),
  documentUrl: (who: Who, doc: string, w: World, legacy = false) => call('getDocumentPresignedUrl', who, w, { path: { id: doc }, legacy }),
};

/** The four /v1/me routes the app's own screens use (ONB-05, ONB-06): the person is found by the token's verified email. */
export const meRoutes = {
  start: (who: Who, w: World) => call('getMyStart', who, w),
  consent: (who: Who, w: World, version: string) => call('recordConsent', who, w, { method: 'POST', body: { version } }),
  documents: (who: Who, w: World) => call('getMyDocuments', who, w),
  uploadLink: (who: Who, w: World) => call('createMyUploadLink', who, w, { method: 'POST', body: { documentType: 'NATIONAL_ID', fileName: 'id.pdf', contentType: 'application/pdf', fileSize: 2048 } }),
};

// ---------------------------------------------------------------- reading a run

export const WRITE_OPS = ['PutItem', 'UpdateItem', 'DeleteItem', 'BatchWriteItem', 'TransactWriteItems'];
type DynCall = { service: 'dynamodb'; op: string; table?: string; input: any };
export const dyn = (r: Run) => r.calls.filter((c) => c.service === 'dynamodb') as DynCall[];
/** Every write call that names the employees table (also inside a batch or a transaction). */
export const employeeWrites = (r: Run) =>
  dyn(r).filter((c) => WRITE_OPS.includes(c.op) && (c.table === 'employees' || JSON.stringify(c.input ?? {}).includes('"TableName":"employees"') || /(^|,)employees(,|$)/.test(String(c.table ?? ''))));
export const starts = (r: Run) => r.calls.filter((c) => c.service === 'sfn' && (c as any).op === 'StartExecution');
export const mails = (r: Run) => r.calls.filter((c) => c.service === 'postmark');
export const cognitoCalls = (r: Run) => r.calls.filter((c) => c.service === 'cognito');
export const rowOf = (t: Tables, id: string) => (t['employees'] ?? []).find((x) => (x['employee_id'] as any)?.S === id);
export const subOf = (r: { cognito: { users: PoolUser[] } }, email: string) => r.cognito.users.find((u) => u.username.toLowerCase() === email.toLowerCase())?.sub;

export type Line = { service: 'log'; level: string; message: string; extra?: unknown };
export const logs = (r: Run): Line[] => r.calls.filter((c) => c.service === 'log') as Line[];
const lineKey = (l: Line) => JSON.stringify([l.level, l.message, l.extra ?? null]);
/** The log lines `run` wrote that `base` (the same call where the owner write went through) did not. */
export function newLines(run: Run, base: Run): Line[] {
  const seen = new Map<string, number>();
  for (const l of logs(base)) seen.set(lineKey(l), (seen.get(lineKey(l)) ?? 0) + 1);
  return logs(run).filter((l) => {
    const k = lineKey(l);
    const n = seen.get(k) ?? 0;
    if (n > 0) { seen.set(k, n - 1); return false; }
    return true;
  });
}
/** Every string and number a log line carries beyond its message. */
export function leaves(v: unknown): string[] {
  if (v === null || v === undefined) return [];
  if (Array.isArray(v)) return v.flatMap(leaves);
  if (typeof v === 'object') return Object.values(v as object).flatMap(leaves);
  return [String(v)];
}

const TOKEN43 = /(?<![A-Za-z0-9_-])[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])/g;
const ISO = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z/g;
/** Text with the random parts (a link token, a time, a document id, a signed address's query) replaced, so two runs of the same call compare. */
export const norm = (v: unknown) =>
  JSON.stringify(v ?? null).replace(TOKEN43, '<token>').replace(ISO, '<time>').replace(/doc_\d+/g, 'doc_<n>').replace(/\?[^"\\]*/g, '?<query>').replace(/sub-\d+-new/g, '<sub>');

/** Whether a recorded write's condition holds for each of these rows, read as the fake DynamoDB reads it. */
export function holds(write: { input: any }, rows: Row[]): Array<boolean | string> {
  const i = write.input ?? {};
  if (!i.ConditionExpression) return rows.map(() => true);
  return conditionsHold(rows.map((r) => ({ expr: i.ConditionExpression, names: i.ExpressionAttributeNames, values: i.ExpressionAttributeValues, row: r })));
}
