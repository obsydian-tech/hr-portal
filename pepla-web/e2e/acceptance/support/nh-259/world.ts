import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { eventOf, type Person } from '../chat-02/world';
import { A, B, LEGACY_ENV, ROUTE, dynamo, route, routeEvent, writes, type Out, type Row, type Run, type Tables, type Who2 } from '../chat-05/world';
import { LAMBDA, REPO, runHandler } from '../chat-05/harness';

/**
 * NH-259: the stored rows of the card's acceptance criteria. Written from /mnt/project-files/onboarding-cards/specs/NH-259.md
 * (7 Dec 2026, spec check passed in round 2). Everything is made up.
 *
 * The real lambda/getDocumentVerifications runs in a fresh Node process each call against CHAT-05's fake AWS (used as it is): the
 * tenant-index Query and the legacy Scan both page (four rows a page unless a test says otherwise), a Query honours its
 * ProjectionExpression (so a field the list does not ask for is never seen), every call is recorded and the tables come back after
 * the run. Company A is the founding company. Its rows are read through the tenant-index, or, in the legacy world, unstamped and read
 * with the company Scan (LEGACY_TENANT_ID = A). Company B's rows are always stamped B.
 */
export { A, B, LEGACY_ENV, REPO, ROUTE, dynamo, route, writes, type Out, type Row, type Run, type Tables, type Who2 };

export const ID = 'NATIONAL_ID';
export const BANK = 'BANK_CONFIRMATION';
export const MATRIC = 'MATRIC_CERTIFICATE';
export const TERTIARY = 'TERTIARY_QUALIFICATION';

export const LINDIWE = { id: 'EMP-259-A0001', first: 'Lindiwe', last: 'Khumalo' };
export const THABO = { id: 'EMP-259-A0002', first: 'Thabo', last: 'Mokoena' };
export const ZANELE = { id: 'EMP-259-B0001', first: 'Zanele', last: 'Mthembu' };

/** A stored row (AttributeValue form). null is stored as NULL, undefined is left out. */
export function rowOf(values: Record<string, string | number | boolean | null | undefined>): Row {
  const out: Row = {};
  for (const [k, v] of Object.entries(values)) {
    if (v === undefined) continue;
    out[k] = v === null ? ({ NULL: true } as any) : typeof v === 'number' ? { N: String(v) } : typeof v === 'boolean' ? { BOOL: v } : { S: v };
  }
  return out;
}

export type Stored = {
  employee: string;
  id: string;
  type: string;
  status: 'PENDING' | 'PROCESSING' | 'MANUAL_REVIEW' | 'PASSED' | 'FAILED';
  /** 'old' = the row lambda/generateDocumentUploadUrl writes; 'link' = the row lambda/createMyUploadLink writes. */
  shape?: 'old' | 'link';
  upload_timestamp?: string;
  uploaded_at?: string;
  ocr_started_at?: string;
  ocr_completed_at?: string;
  hr_reviewed_at?: string;
  verification?: { confidence: number; check?: string };
  /** The company that owns the row; 'A' rows are unstamped in the legacy world. */
  company: 'A' | 'B';
};

/** A document row the way the routes store it (file key, file name, both null and set verification ids). */
export function documentOf(d: Stored, legacy: boolean): Row {
  const c = d.company === 'A' ? (legacy ? undefined : A) : B;
  const file = `${d.id}-scan.pdf`;
  const key = d.shape === 'link' ? `uploads/${d.employee}/${d.type}/${d.id}/${file}` : `uploads/${d.employee}/${d.type}/${d.id}_${file}`;
  return rowOf({
    employee_id: d.employee,
    document_id: d.id,
    document_type: d.type,
    s3_key: key,
    file_name: file,
    upload_timestamp: d.upload_timestamp,
    uploaded_at: d.uploaded_at,
    ocr_status: d.status,
    verification_id: d.verification ? `ver_${d.id}` : null,
    ocr_started_at: d.ocr_started_at,
    ocr_completed_at: d.ocr_completed_at,
    hr_reviewed_at: d.hr_reviewed_at,
    hr_reviewed_by: d.hr_reviewed_at ? 'STAFF-A1' : undefined,
    tenant_id: c,
  });
}

function verificationOf(d: Stored, legacy: boolean): Row | null {
  if (!d.verification) return null;
  const c = d.company === 'A' ? (legacy ? undefined : A) : B;
  return rowOf({
    verificationId: `ver_${d.id}`, employeeId: d.employee, documentId: d.id, documentType: d.type, confidence: d.verification.confidence,
    decision: 'MANUAL_REVIEW', check: d.verification.check, createdAt: d.upload_timestamp ?? d.uploaded_at ?? '2026-11-01T08:00:00.000Z', tenant_id: c,
  });
}

function employeeOf(p: { id: string; first: string; last: string }, company: 'A' | 'B', legacy: boolean, email?: string): Row {
  const c = company === 'A' ? (legacy ? undefined : A) : B;
  return rowOf({ employee_id: p.id, first_name: p.first, last_name: p.last, email, created_by: 'STAFF-A1', tenant_id: c });
}

/**
 * Company A's rows and company B's, in table order: unfinished uploads sit on every page among the finished ones.
 *
 *   unfinished (hidden)   doc_259_a_old_route, doc_259_a_link, doc_259_a_nodate_unfinished (PENDING, no start, no end)
 *   arrived (listed)      doc_259_a_started (PENDING + ocr_started_at), doc_259_a_completed_only (PENDING + ocr_completed_at),
 *                         PROCESSING, MANUAL_REVIEW (verification 95), PASSED (no verification), FAILED (stored check DOESNT_MATCH),
 *                         FAILED with only uploaded_at, MANUAL_REVIEW with no date
 *   decided (not listed)  a PENDING row (with a verification, so ?status=PENDING answers a row) and a PASSED row with hr_reviewed_at
 *   company B             an unfinished row, a finished row, and a finished row that names company A's Lindiwe (B's own row)
 */
export const STORED: Stored[] = [
  { company: 'A', employee: LINDIWE.id, id: 'doc_259_a_old_route', type: ID, status: 'PENDING', shape: 'old', upload_timestamp: '2026-11-20T08:00:00.000Z' },
  { company: 'A', employee: LINDIWE.id, id: 'doc_259_a_passed', type: BANK, status: 'PASSED', upload_timestamp: '2026-11-14T08:00:00.000Z' },
  { company: 'B', employee: ZANELE.id, id: 'doc_259_b_unfinished', type: ID, status: 'PENDING', shape: 'link', upload_timestamp: '2026-11-10T08:00:00.000Z' },
  { company: 'A', employee: THABO.id, id: 'doc_259_a_started', type: ID, status: 'PENDING', shape: 'link', upload_timestamp: '2026-11-18T08:00:00.000Z', ocr_started_at: '2026-11-18T08:00:04.000Z' },
  { company: 'A', employee: THABO.id, id: 'doc_259_a_link', type: BANK, status: 'PENDING', shape: 'link', upload_timestamp: '2026-11-21T08:00:00.000Z' },
  { company: 'A', employee: LINDIWE.id, id: 'doc_259_a_manual', type: MATRIC, status: 'MANUAL_REVIEW', upload_timestamp: '2026-11-15T08:00:00.000Z', ocr_started_at: '2026-11-15T08:00:03.000Z', ocr_completed_at: '2026-11-15T08:00:40.000Z', verification: { confidence: 95 } },
  { company: 'B', employee: ZANELE.id, id: 'doc_259_b_finished', type: BANK, status: 'MANUAL_REVIEW', upload_timestamp: '2026-11-11T08:00:00.000Z', verification: { confidence: 70 } },
  { company: 'A', employee: THABO.id, id: 'doc_259_a_completed_only', type: MATRIC, status: 'PENDING', upload_timestamp: '2026-11-17T08:00:00.000Z', ocr_completed_at: '2026-11-17T08:01:00.000Z' },
  { company: 'A', employee: LINDIWE.id, id: 'doc_259_a_pending_decided', type: TERTIARY, status: 'PENDING', upload_timestamp: '2026-11-09T08:00:00.000Z', hr_reviewed_at: '2026-11-09T10:00:00.000Z', verification: { confidence: 88 } },
  { company: 'A', employee: THABO.id, id: 'doc_259_a_processing', type: TERTIARY, status: 'PROCESSING', upload_timestamp: '2026-11-16T08:00:00.000Z', ocr_started_at: '2026-11-16T08:00:02.000Z' },
  { company: 'A', employee: LINDIWE.id, id: 'doc_259_a_nodate_unfinished', type: TERTIARY, status: 'PENDING' },
  { company: 'B', employee: LINDIWE.id, id: 'doc_259_b_twin', type: ID, status: 'PASSED', upload_timestamp: '2026-11-12T08:00:00.000Z', verification: { confidence: 99 } },
  { company: 'A', employee: THABO.id, id: 'doc_259_a_failed', type: BANK, status: 'FAILED', upload_timestamp: '2026-11-13T08:00:00.000Z', ocr_started_at: '2026-11-13T08:00:01.000Z', ocr_completed_at: '2026-11-13T08:00:30.000Z', verification: { confidence: 96, check: 'DOESNT_MATCH' } },
  { company: 'A', employee: LINDIWE.id, id: 'doc_259_a_passed_decided', type: ID, status: 'PASSED', upload_timestamp: '2026-11-08T08:00:00.000Z', hr_reviewed_at: '2026-11-08T12:00:00.000Z' },
  { company: 'A', employee: THABO.id, id: 'doc_259_a_uploaded_at', type: ID, status: 'FAILED', uploaded_at: '2026-11-12T08:00:00.000Z' },
  { company: 'A', employee: LINDIWE.id, id: 'doc_259_a_nodate', type: MATRIC, status: 'MANUAL_REVIEW' },
];

/** The unfinished uploads (a row with no file): PENDING, no ocr_started_at, no ocr_completed_at, no HR decision. */
export const UNFINISHED_A = ['doc_259_a_old_route', 'doc_259_a_link', 'doc_259_a_nodate_unfinished'];
export const UNFINISHED_B = ['doc_259_b_unfinished'];

export type Item = { document_id: string; employee_id: string; employee_name: string; document_type: string; check: string; arrived_at: string | null };
const item = (document_id: string, p: { id: string; first: string; last: string }, document_type: string, check: string, arrived_at: string | null): Item =>
  ({ document_id, employee_id: p.id, employee_name: `${p.first} ${p.last}`, document_type, check, arrived_at });

/** What company A's HR sees, in order (oldest first, no date last, then document_id): the files that arrived and wait for HR. */
export const WAITING_A: Item[] = [
  item('doc_259_a_uploaded_at', THABO, ID, 'NEEDS_A_LOOK', '2026-11-12T08:00:00.000Z'),
  item('doc_259_a_failed', THABO, BANK, 'DOESNT_MATCH', '2026-11-13T08:00:00.000Z'),
  item('doc_259_a_passed', LINDIWE, BANK, 'NEEDS_A_LOOK', '2026-11-14T08:00:00.000Z'),
  item('doc_259_a_manual', LINDIWE, MATRIC, 'MATCHES', '2026-11-15T08:00:00.000Z'),
  item('doc_259_a_processing', THABO, TERTIARY, 'READING', '2026-11-16T08:00:00.000Z'),
  item('doc_259_a_completed_only', THABO, MATRIC, 'READING', '2026-11-17T08:00:00.000Z'),
  item('doc_259_a_started', THABO, ID, 'READING', '2026-11-18T08:00:00.000Z'),
  item('doc_259_a_nodate', LINDIWE, MATRIC, 'NEEDS_A_LOOK', null),
];
export const COUNTS_A = { READING: 3, MATCHES: 1, NEEDS_A_LOOK: 3, DOESNT_MATCH: 1 };

/** What company B's HR sees: its own two rows that arrived. Lindiwe's name is company A's, so B's row about that id says Unknown. */
export const WAITING_B: Item[] = [
  { document_id: 'doc_259_b_finished', employee_id: ZANELE.id, employee_name: `${ZANELE.first} ${ZANELE.last}`, document_type: BANK, check: 'NEEDS_A_LOOK', arrived_at: '2026-11-11T08:00:00.000Z' },
  { document_id: 'doc_259_b_twin', employee_id: LINDIWE.id, employee_name: 'Unknown', document_type: ID, check: 'MATCHES', arrived_at: '2026-11-12T08:00:00.000Z' },
];
export const COUNTS_B = { READING: 0, MATCHES: 1, NEEDS_A_LOOK: 1, DOESNT_MATCH: 0 };

/** The tables of STORED (or of `docs`), with the employees of both companies. */
export function tables(o: { legacy?: boolean; docs?: Stored[] } = {}): Tables {
  const legacy = !!o.legacy;
  const docs = o.docs ?? STORED;
  return {
    employees: [employeeOf(LINDIWE, 'A', legacy), employeeOf(THABO, 'A', legacy), employeeOf(ZANELE, 'B', legacy)],
    documents: docs.map((d) => documentOf(d, legacy)),
    'document-verification': docs.map((d) => verificationOf(d, legacy)).filter((r): r is Row => r !== null),
  };
}

export const WORLDS = [
  { name: 'tenant-index', legacy: false, env: undefined as Record<string, string> | undefined },
  { name: 'legacy Scan', legacy: true, env: LEGACY_ENV as Record<string, string> | undefined },
] as const;

/** The waiting list as `who` asks for it. */
export function waiting(who: Who2, t: Tables, o: { env?: Record<string, string>; pageSize?: number; forged?: { query?: Record<string, string>; headers?: Record<string, string>; path?: Record<string, string>; body?: unknown } } = {}): Out {
  if (o.pageSize === undefined) return route(who, t, { waiting: 'true' }, { env: o.env, forged: o.forged });
  // route() pages four rows at a time; another page size goes through the same harness directly.
  const run = runHandler(ROUTE, routeEvent(who, { waiting: 'true', ...(o.forged?.query ?? {}) }, { headers: o.forged?.headers }), { tables: t, env: o.env, pageSize: o.pageSize });
  const text = typeof run.response?.body === 'string' ? run.response.body : '';
  let json: any;
  try { json = text ? JSON.parse(text) : undefined; } catch { json = undefined; }
  return { run, status: run.response?.statusCode, json, text };
}

/** Every page of `n` made-up documents for company A: every second one an unfinished upload, the rest arrived (in four states). */
export function manyDocs(n: number): Stored[] {
  const states: Array<Pick<Stored, 'status' | 'ocr_started_at' | 'ocr_completed_at' | 'verification'>> = [
    { status: 'PENDING', ocr_started_at: '2026-11-01T08:00:01.000Z' },
    { status: 'PROCESSING', ocr_started_at: '2026-11-01T08:00:01.000Z' },
    { status: 'MANUAL_REVIEW', ocr_completed_at: '2026-11-01T08:01:00.000Z', verification: { confidence: 91 } },
    { status: 'FAILED', ocr_completed_at: '2026-11-01T08:01:00.000Z', verification: { confidence: 50, check: 'DOESNT_MATCH' } },
  ];
  const out: Stored[] = [];
  for (let i = 0; i < n; i++) {
    const id = `doc_259_m_${String(i).padStart(3, '0')}`;
    const at = `2026-10-${String(1 + (i % 28)).padStart(2, '0')}T${String(6 + (i % 12)).padStart(2, '0')}:00:00.000Z`;
    const who = i % 3 === 0 ? THABO.id : LINDIWE.id;
    if (i % 2 === 0) out.push({ company: 'A', employee: who, id, type: i % 4 === 0 ? ID : BANK, status: 'PENDING', shape: i % 4 === 0 ? 'old' : 'link', upload_timestamp: at });
    else out.push({ company: 'A', employee: who, id, type: MATRIC, upload_timestamp: at, ...states[Math.floor(i / 2) % 4]! });
  }
  return out;
}

// ---------------------------------------------------------------- the two upload routes, run for real

/** A new employee of company A who signs in (CHAT-02's people, with the employee group and a verified email). */
export const NEW_EMPLOYEE: Person = { c: A, sub: 'sub-nh259-new', groups: ['employee'] };
const NEW_EMPLOYEE_EMAIL = `${NEW_EMPLOYEE.sub}@example.test`;
export const NEW_EMPLOYEE_ROW = { id: 'EMP-259-A0003', first: 'Ayanda', last: 'Zulu' };

/** The privacy notice version the upload link asks for, read from lambda/shared/privacy-notice.mjs as it is at run time. */
function noticeVersion(): string {
  const text = readFileSync(join(LAMBDA, 'shared', 'privacy-notice.mjs'), 'utf8');
  const m = /CURRENT_NOTICE_VERSION\s*=\s*['"]([^'"]+)['"]/.exec(text);
  if (!m) throw new Error('lambda/shared/privacy-notice.mjs: no CURRENT_NOTICE_VERSION');
  return m[1]!;
}

/**
 * Runs the two real upload routes once each in company A and gives back the tables after them: lambda/generateDocumentUploadUrl
 * (company A's HR asks a link for Thabo) and lambda/createMyUploadLink (the new employee asks a link for themself). Each writes the
 * PENDING row before any file is sent; nobody sends a file here.
 */
export function afterUploadRoutes(start: Tables): { t: Tables; made: string[]; runs: Run[] } {
  const t0: Tables = structuredClone(start);
  t0['employees'] = [...(t0['employees'] ?? []), employeeOf(NEW_EMPLOYEE_ROW, 'A', false, NEW_EMPLOYEE_EMAIL)];
  t0['employee_consents'] = [rowOf({ employee_id: NEW_EMPLOYEE_ROW.id, notice_version: noticeVersion(), accepted_at: '2026-11-19T08:00:00.000Z', cognito_sub: NEW_EMPLOYEE.sub, source: 'web', tenant_id: A })];
  const before = new Set((t0['documents'] ?? []).map((r: any) => r.document_id?.S));
  const old = runHandler(join(LAMBDA, 'generateDocumentUploadUrl', 'index.mjs'),
    eventOf('a1', 'POST /v1/employees/{employee_id}/documents/upload-url', { path: { employee_id: THABO.id }, body: { documentType: TERTIARY, fileName: 'degree.pdf', contentType: 'application/pdf' } }),
    { tables: t0 });
  const link = runHandler(join(LAMBDA, 'createMyUploadLink', 'index.mjs'),
    eventOf(NEW_EMPLOYEE, 'POST /v1/me/documents/upload-url', { body: { documentType: ID, fileName: 'id.pdf', contentType: 'application/pdf', fileSize: 120000 }, claims: { email_verified: 'true' } }),
    { tables: old.tables });
  const made = (link.tables['documents'] ?? []).map((r: any) => r.document_id?.S as string).filter((id) => !before.has(id));
  return { t: link.tables, made, runs: [old, link] };
}

/** The file of the list Lambda, as it is at run time. */
export const listSource = () => readFileSync(join(LAMBDA, 'getDocumentVerifications', 'index.mjs'), 'utf8');

// ---------------------------------------------------------------- the route's other answers (AC-8)

/** The answers of the same route that this card must not change, by name, on the tables of STORED (both worlds). */
export const OTHER_ASKS: Array<{ name: string; who: Who2; query: Record<string, string>; legacy: boolean }> = [];
for (const w of [false, true]) {
  const sfx = w ? '-legacy' : '';
  OTHER_ASKS.push(
    { name: `hr-plain${sfx}`, who: 'hrA', query: {}, legacy: w },
    { name: `agent-plain${sfx}`, who: 'agentA', query: {}, legacy: w },
    { name: `hr-status-pending${sfx}`, who: 'hrA', query: { status: 'PENDING' }, legacy: w },
    { name: `hr-status-processing${sfx}`, who: 'hrA', query: { status: 'PROCESSING' }, legacy: w },
    { name: `hr-decision-manual${sfx}`, who: 'hrA', query: { decision: 'MANUAL_REVIEW' }, legacy: w },
    { name: `hr-limit-2${sfx}`, who: 'hrA', query: { limit: '2' }, legacy: w },
    { name: `hr-waiting-false${sfx}`, who: 'hrA', query: { waiting: 'false' }, legacy: w },
    { name: `hr-person-lindiwe${sfx}`, who: 'hrA', query: { employee_id: LINDIWE.id }, legacy: w },
    { name: `agent-person-thabo${sfx}`, who: 'agentA', query: { employee_id: THABO.id }, legacy: w },
    { name: `hr-b-person-lindiwe${sfx}`, who: 'hrB', query: { employee_id: LINDIWE.id }, legacy: w },
  );
}

/** One of OTHER_ASKS, run now. */
export function otherAnswer(a: (typeof OTHER_ASKS)[number]): Out {
  return route(a.who, tables({ legacy: a.legacy }), a.query, { env: a.legacy ? LEGACY_ENV : undefined });
}

/** The answers recorded from develop 050c759 (before this card) on the same tables: name -> { status, body text }. */
export const DEVELOP_050C759 = (): Record<string, { status: number; text: string }> =>
  JSON.parse(readFileSync(join(__dirname, 'develop-050c759.json'), 'utf8'));
