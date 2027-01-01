import { HELP_COMPANY, HELP_JOHAN_DETAIL, HELP_MADE_UP_ID_NUMBERS, HELP_NEW_EMPLOYEES, HELP_PEOPLE, HELP_UPLOAD_HOST, helpThandiDocuments } from '../../fixtures/help-company';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { WEB } from './journey-harness';
import { AGENT_API, EMPLOYEES_API, watcher as scheduleWatcher } from './nh-288-help';
import { EMP, askAs, bodyOf, employeeClaims, withRow } from './onb-19/world';
import { jwtAuthorizer } from './ten-02/lambda-harness';
import { A } from './ten-02/world';
import { av, ct } from './nh-370/world';
import { call as listCall, TABLE as LIST_TABLE } from './nh-369/world';
import { call as getCall, TABLE as GET_TABLE } from './nh-370/world';
import { call as jobCall, TABLE as JOB_TABLE } from './nh-371/world';
import { call as meCall, TABLE as ME_TABLE } from './nh-372/world';
import { TABLE as REQ_TABLE, hashOf, run as requestRun } from './nh-374/world';

/**
 * NH-377 · Help pictures for the employee record (lock acceptance-lock/nh-377-help).
 * Spec: /mnt/project-files/onboarding-cards/specs/NH-377.md (21 Dec 2026, spec check passed in 2 rounds; round 2's N-1 and N-2 taken:
 * the bank form has four fields, and Lerato's request is opened from her record's Overview "Waiting for you" > Open, as Sipho's is).
 * Where the spec is silent, cards/nh-377-help.md says what these tests take (T-377.x).
 *
 * The story (made-up sample data, D-377.2, Q-377.1): one morning at Sunbird Bakery, 2 March 2026, 09:00 (HELP_TODAY). Pieter van Wyk (HR)
 * finds Johan Botha on People and reads his record (J1), promotes him with Change job (J2), approves Sipho Mokoena's bank account request
 * and declines Lerato Nkosi's legal name request (J3). Sipho reads My details (J4) and sends the bank account request J3 approves (J5).
 *
 * This file holds: the five journeys and their pictures; the new exports of e2e/fixtures/help-company.ts, exactly (CARD); the store rows the
 * story stands on (`storyRows`), so the tests can run the real Lambdas on them (`serverAnswers`, through the fake AWS of nh-369 to nh-374)
 * and check that every answer the journeys give is one the server would send (R3); the recorder's extra script (`watcher`); and the
 * signed-in probes (`signedProbe`, `SIGNED`). Nothing here calls an AI service or any AWS service.
 */

// ---------------------------------------------------------------- the journeys and pictures

export type JourneyKey = 'J1' | 'J2' | 'J3' | 'J4' | 'J5';
export const JOURNEYS: Record<JourneyKey, { file: string; title: string; folder: string; pictures: readonly string[]; who: 'hr' | 'employee' }> = {
  J1: { file: 'hr-finds-a-person.e2e.ts', title: 'HR finds a person', folder: 'hr-finds-a-person', pictures: ['01-people', '02-overview', '03-personal', '04-job-and-pay', '05-documents'], who: 'hr' },
  J2: { file: 'hr-changes-a-job.e2e.ts', title: 'HR changes a job', folder: 'hr-changes-a-job', pictures: ['01-change-job', '02-filled-in', '03-job-history'], who: 'hr' },
  J3: { file: 'hr-decides-a-request.e2e.ts', title: 'HR decides a change request', folder: 'hr-decides-a-request', pictures: ['01-bank-request', '02-approved', '03-decline', '04-declined'], who: 'hr' },
  J4: { file: 'see-my-details.e2e.ts', title: 'See my details', folder: 'see-my-details', pictures: ['01-my-details', '02-edit-contact'], who: 'employee' },
  J5: { file: 'change-my-bank-account.e2e.ts', title: 'Change my bank account', folder: 'change-my-bank-account', pictures: ['01-change-bank-account', '02-filled-in', '03-waiting'], who: 'employee' },
};
/** The folders of the fourteen older journeys: nothing of this card goes there. */
export const OTHER_FOLDERS = ['sign-in', 'who-is-starting', 'checks-a-document', 'adds-an-employee', 'guest-before-interview', 'gets-ready', 'schedule-an-interview', 'cancel-an-interview', 'read-the-panel-scores', 'move-a-candidate', 'hiring-manager-page', 'guest-gives-feedback', 'decide-on-a-candidate'];
export const OLDER_JOURNEYS = [
  'cancel-an-interview.e2e.ts', 'decide-on-a-candidate.e2e.ts', 'guest-before-interview.e2e.ts', 'guest-gives-feedback.e2e.ts', 'help-mode.e2e.ts', 'hiring-manager-page.e2e.ts', 'hr-adds-an-employee.e2e.ts',
  'hr-checks-a-document.e2e.ts', 'move-a-candidate.e2e.ts', 'new-employee-gets-ready.e2e.ts', 'read-the-panel-scores.e2e.ts', 'schedule-an-interview.e2e.ts', 'sign-in.e2e.ts', 'who-is-starting.e2e.ts',
];

// ---------------------------------------------------------------- the people of the story (HELP_PEOPLE, add-only data around them)

const personOf = (key: string) => HELP_PEOPLE.find((p) => p.key === key)!;
const idOf = (name: string) => `sunbird-${name.toLowerCase().replace(/ /g, '-')}`;
const split = (name: string) => { const [first = '', ...rest] = name.split(' '); return { first, last: rest.join(' ') }; };
const HR = personOf('hr');
const JOHAN = personOf('employee3');
const SIPHO = personOf('employee');
const LERATO = personOf('employee2');
export const IDS = { johan: idOf(JOHAN.name), sipho: idOf(SIPHO.name), lerato: idOf(LERATO.name), hr: idOf(HR.name) } as const;
/** What a department and a start date come from (HELP_NEW_EMPLOYEES, where the person is one). */
const onboarding = (email: string) => HELP_NEW_EMPLOYEES.find((e) => e.email === email);

/** T-377.2: the request ids, as the server makes them (req_ + a v7 UUID whose first 48 bits are the time it was sent). Made up. */
export const SIPHO_REQUEST_ID = 'req_019cad3d-4640-7377-8a00-5c1b0e3f9a01';
export const LERATO_REQUEST_ID = 'req_019ca9c5-3680-7377-8a00-5c1b0e3f9a02';
/** T-377.3: the proof of Sipho's bank request, as myRequestProofLink makes one (prf_ + 26 base32 letters). Made up. */
export const SIPHO_PROOF_ID = 'prf_sunbirdsiphobankletteraaaa';

// ---------------------------------------------------------------- the store the story stands on (T-377.4)

/** The sign-ins of the story, as the API's authorizer passes them (an ID token of the help company). */
const SUBS = { hr: 'sub-help-pieter-van-wyk', sipho: 'sub-help-sipho-mokoena', lerato: 'sub-help-lerato-nkosi' } as const;
export const authorizerOf = (who: 'hr' | 'sipho' | 'lerato') => {
  if (who === 'hr') return jwtAuthorizer({ sub: SUBS.hr, email: HR.email, email_verified: 'true', tenant_id: A, 'cognito:groups': '[hr_staff]', given_name: split(HR.name).first, family_name: split(HR.name).last });
  const p = who === 'sipho' ? SIPHO : LERATO;
  return jwtAuthorizer({ sub: SUBS[who], email: p.email, email_verified: 'true', tenant_id: A, 'cognito:groups': '[employee]', given_name: split(p.name).first, family_name: split(p.name).last });
};

type Row = Record<string, Record<string, unknown>>;
const row = (o: Record<string, unknown>): Row => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null).map(([k, v]) => [k, av(v) as Record<string, unknown>]));
const pk = (id: string) => `TENANT#${A}#PERSON#${id}`;
const stamp = (id: string) => ({ tenant_id: A, person_id: id, origin: 'app', changed_by: SUBS.hr, changed_at: '2026-02-16T08:00:00.000Z' });

/**
 * T-377.4: every person of the story's company, as the store keeps them. Names, titles and emails from HELP_PEOPLE; departments and Thandi's start
 * date from HELP_NEW_EMPLOYEES; everything else (start dates, managers, mobile numbers, the bank digits, the ID digits) made up and flagged as
 * sample data (Q-377.1). The digits never belong to a real person: Johan's ID is HELP_MADE_UP_ID_NUMBERS.johan (birth month 00).
 */
const STAFF: Array<{ key: string; status: string; start: string; manager: string | null; dept: string | null }> = [
  { key: 'admin', status: 'ACTIVE', start: '2019-03-01', manager: null, dept: null },
  { key: 'hr', status: 'ACTIVE', start: '2021-05-03', manager: 'admin', dept: null },
  { key: 'manager', status: 'ACTIVE', start: '2020-08-03', manager: 'admin', dept: 'Bakery' },
  { key: 'employee', status: 'ACTIVE', start: onboarding(SIPHO.email)!.planned_start_date, manager: 'manager', dept: onboarding(SIPHO.email)!.department },
  { key: 'employee2', status: 'ACTIVE', start: '2025-09-01', manager: 'admin', dept: onboarding(LERATO.email)!.department },
  { key: 'employee3', status: 'ACTIVE', start: '2024-06-03', manager: 'admin', dept: onboarding(JOHAN.email)!.department },
  { key: 'new', status: 'NEW', start: onboarding(personOf('new').email)!.planned_start_date, manager: 'manager', dept: onboarding(personOf('new').email)!.department },
];
/** Made-up bank accounts (Q-377.1): Johan's and Sipho's current ones. Sipho's new one is HELP_BANK_FORM in CARD. */
const BANKS = {
  johan: { bank: 'Capitec', branch: null, type: 'Savings', account_number: '1400377001' },
  sipho: { bank: 'FNB', branch: null, type: 'Cheque', account_number: '62000377731' },
} as const;
/** The key the fake vault holds for the bank hashes (nh-374's stand-in key). */
const HASH = (digits: string) => hashOf(A, digits);

function personRows(key: string): Row[] {
  const s = STAFF.find((x) => x.key === key)!;
  const p = personOf(key);
  const id = idOf(p.name);
  const { first, last } = split(p.name);
  const title = p.title === 'Junior baker (starting soon)' ? 'Junior baker' : p.title;
  const manager = s.manager ? personOf(s.manager) : null;
  const rows: Row[] = [
    row({
      pk: pk(id), sk: 'PROFILE', kind: 'PROFILE', ...stamp(id), first_name: first, last_name: last, status: s.status, start_date: s.start,
      job_title: title, department: s.dept, manager_name: manager?.name ?? null, manager_id: manager ? idOf(manager.name) : null, location: 'Gqeberha', work_type: 'Full time',
      work_email: p.email, phone: null, list_key: `${s.status}#${last.toLowerCase()}#${first.toLowerCase()}`, version: 3, open_employment: `EMP#${s.start}`,
      employee_id: key === 'employee3' ? HELP_JOHAN_DETAIL.employee.employee_id : null,
      user_sub: key === 'employee' ? SUBS.sipho : key === 'employee2' ? SUBS.lerato : key === 'hr' ? SUBS.hr : null,
    }),
    row({ pk: pk(id), sk: `EMP#${s.start}`, kind: 'EMP', ...stamp(id), start_date: s.start, source: 'hr' }),
    row({ pk: pk(id), sk: `JOB#${s.start}#1`, kind: 'JOB', ...stamp(id), effective_from: s.start, job_title: title, department: s.dept, manager_name: manager?.name ?? null, manager_id: manager ? idOf(manager.name) : null, location: 'Gqeberha', work_type: 'Full time', reason: 'Hire' }),
  ];
  if (key === 'employee3') {
    rows.push(row({ pk: pk(id), sk: 'SECURE', kind: 'SECURE', ...stamp(id), id_number: { ct: ct(HELP_MADE_UP_ID_NUMBERS.johan), last4: HELP_MADE_UP_ID_NUMBERS.johan.slice(-4) }, bank_account: { ct: ct(JSON.stringify(BANKS.johan)), last4: BANKS.johan.account_number.slice(-4) }, bank_hash: HASH(BANKS.johan.account_number) }));
    rows.push(row({ pk: pk(id), sk: `PAY#${s.start}`, kind: 'PAY', ...stamp(id), effective_from: s.start, salary: { ct: ct('1850000') }, currency: 'ZAR', period: 'month', approved_by: SUBS.hr }));
  }
  if (key === 'employee') {
    rows.push(row({ pk: pk(id), sk: 'SECURE', kind: 'SECURE', ...stamp(id), bank_account: { ct: ct(JSON.stringify(BANKS.sipho)), last4: BANKS.sipho.account_number.slice(-4) }, bank_hash: HASH(BANKS.sipho.account_number) }));
  }
  return rows;
}
export const BANKS_MADE_UP = BANKS;

/** Lerato's legal name request, waiting since the afternoon before (T-377.5). Made up: the name she asks for and the file name. */
const LERATO_ASKED = { first_name: 'Lerato', last_name: 'Khoza' };
const LERATO_AT = '2026-03-01T14:20:00.000Z';
const LERATO_FILE = 'marriage-certificate.pdf';
const LERATO_PROOF_ID = 'prf_sunbirdleratocertificateaa';
export const LERATO_STORY = { asked: LERATO_ASKED, at: LERATO_AT, file: LERATO_FILE };

/** The company's rows before anything in the pictures happens: everyone. Lerato's waiting request is sent through the server (serverAnswers). */
export function storyRows(): Row[] {
  return STAFF.flatMap((s) => personRows(s.key));
}

// ---------------------------------------------------------------- what is typed and chosen (made up, Q-377.1)

/** T-377.6: what Pieter types and chooses in Change job: Johan's new title; "Takes effect" stays on today, the drawer's own default. */
export const JOB_FORM = { job_title: 'Senior delivery driver', reason: 'Promotion' } as const;
/** T-377.7: Sipho's new bank account, typed in the form, and the file he chooses. Made up (Q-377.1); the digits are no real account. */
export const BANK_FORM = { bank: 'Standard Bank', account_number: '137 246', type: 'Savings', file: 'sipho-bank-letter.pdf' } as const;
/** T-377.8: the reason Pieter types to decline Lerato's request. Made up (Q-377.1). */
export const DECLINE_REASON = 'The name on the certificate cannot be read. Please send a clearer copy.';
/** When Sipho sends his request (T-377.5): that morning, before Pieter decides it at 09:00 (HELP_TODAY). */
export const SIPHO_AT = '2026-03-02T06:30:00.000Z';
export const TODAY_ISO = '2026-03-02T07:00:00.000Z';

// ---------------------------------------------------------------- the real Lambdas on the story (R3)

type Answer = { status: number; body: any };
const swap = <T>(v: T, from: string, to: string): T => JSON.parse(JSON.stringify(v).split(from).join(to));
const rowsOf = (tables: Record<string, Row[]>, table: string): Row[] => tables[table] ?? [];

/**
 * Runs the real handlers (peopleList, personGet, personChangeJob, getMyDetails, myRequestProofLink, myRequests, personRequestsRead,
 * personRequestDecide) on the story's store, in story order, each in a fresh Node process through the fake AWS of nh-369 to nh-374:
 * the store a write leaves is the store the next read sees. The request id and proof id the server makes up are put back to the story's own
 * (SIPHO_REQUEST_ID, SIPHO_PROOF_ID) so the answers can be compared whole. Every answer is the server's own, nothing is edited but those two ids.
 */
export function serverAnswers() {
  const hr = authorizerOf('hr');
  const me = authorizerOf('sipho');
  const ok = (what: string, r: { status: number; body: any; error?: { message: string }; all?: string }, want: number): Answer => {
    if (r.status !== want) throw new Error(`${what}: the handler answered ${r.status} ${JSON.stringify(r.body)} ${r.error?.message ?? ''}\n${(r.all ?? '').slice(-1500)}`);
    return { status: r.status, body: r.body };
  };
  // Before the pictures: Lerato sends her legal name request the afternoon before, through the server (myRequests).
  const lerato0 = authorizerOf('lerato');
  const leratoKey = `person-requests/${A}/${IDS.lerato}/${LERATO_PROOF_ID}`;
  const leratoRun = requestRun({ route: 'myCreate', authorizer: lerato0, body: { request_type: 'legal_name', value: LERATO_ASKED, proof_id: LERATO_PROOF_ID, file_name: LERATO_FILE } }, { rows: storyRows() as any, objects: { [leratoKey]: { size: 90_000, contentType: 'application/pdf' } }, now: LERATO_AT });
  const leratoSent = ok('POST /v1/me/requests (Lerato)', leratoRun, 201);
  const start = swap(rowsOf(leratoRun.tables as any, REQ_TABLE), String(leratoSent.body.request_id), LERATO_REQUEST_ID);
  // J1: the People list and Johan's record.
  const people = ok('GET /v1/people', listCall({ authorizer: hr }, { rows: start as any, now: TODAY_ISO }), 200);
  const johan = ok('GET /v1/people/{johan}', getCall({ route: 'get', id: IDS.johan, authorizer: hr }, { rows: start as any, now: TODAY_ISO }), 200);
  // J2: the job change and the record after it.
  const jobBody = { expected_version: johan.body.person.version, effective_from: TODAY_ISO.slice(0, 10), reason: JOB_FORM.reason, job: { job_title: JOB_FORM.job_title } };
  const jobRun = jobCall({ route: 'job', id: IDS.johan, authorizer: hr, body: jobBody }, { rows: start as any, now: TODAY_ISO });
  const job = ok('POST /v1/people/{johan}/job-changes', jobRun, 200);
  const afterJob = rowsOf(jobRun.tables as any, JOB_TABLE);
  const johanAfter = ok('GET /v1/people/{johan} after the change', getCall({ route: 'get', id: IDS.johan, authorizer: hr }, { rows: afterJob as any, now: TODAY_ISO }), 200);
  // J4: Sipho's own record and his requests before he sends one.
  const details = ok('GET /v1/me/details', meCall({ route: 'get', authorizer: me }, { rows: start as any, now: SIPHO_AT }), 200);
  const before = ok('GET /v1/me/requests (before)', requestRun({ route: 'myList', authorizer: me }, { rows: start as any, now: SIPHO_AT }), 200);
  // J5: the proof link, the request, the list after.
  const fileSize = 120_000;
  const linkBody = { request_type: 'bank_account', fileName: BANK_FORM.file, contentType: 'application/pdf', fileSize };
  const link = ok('POST /v1/me/requests/proof-link', requestRun({ route: 'proofLink', authorizer: me, body: linkBody }, { rows: start as any, now: SIPHO_AT }), 200);
  const createBody = { request_type: 'bank_account', value: { bank: BANK_FORM.bank, account_number: BANK_FORM.account_number, type: BANK_FORM.type }, proof_id: SIPHO_PROOF_ID, file_name: BANK_FORM.file };
  const proofKey = `person-requests/${A}/${IDS.sipho}/${SIPHO_PROOF_ID}`;
  const createRun = requestRun({ route: 'myCreate', authorizer: me, body: createBody }, { rows: start as any, objects: { [proofKey]: { size: fileSize, contentType: 'application/pdf' } }, now: SIPHO_AT });
  const created = ok('POST /v1/me/requests', createRun, 201);
  const madeId = String(created.body.request_id);
  const sent = swap(rowsOf(createRun.tables as any, REQ_TABLE), madeId, SIPHO_REQUEST_ID);
  const waitingList = ok('GET /v1/people/requests', requestRun({ route: 'hrList', authorizer: hr }, { rows: sent as any, now: TODAY_ISO }), 200);
  const after = ok('GET /v1/me/requests (after)', requestRun({ route: 'myList', authorizer: me }, { rows: sent as any, now: SIPHO_AT }), 200);
  // J3: Sipho's record with the waiting request, the request, Approve; Lerato's record, her request, Decline.
  const sipho = ok('GET /v1/people/{sipho}', getCall({ route: 'get', id: IDS.sipho, authorizer: hr }, { rows: sent as any, now: TODAY_ISO }), 200);
  const path = (id: string, request_id: string) => ({ id, request_id });
  const bankWaiting = ok('GET Sipho\'s request', requestRun({ route: 'hrOne', authorizer: hr, path: path(IDS.sipho, SIPHO_REQUEST_ID) }, { rows: sent as any, now: TODAY_ISO }), 200);
  const approveBody = { decision: 'approve', version: bankWaiting.body.person.version };
  const approveRun = requestRun({ route: 'decide', authorizer: hr, path: path(IDS.sipho, SIPHO_REQUEST_ID), body: approveBody }, { rows: sent as any, now: TODAY_ISO });
  const approved = ok('POST decide (approve)', approveRun, 200);
  const decided = rowsOf(approveRun.tables as any, REQ_TABLE);
  const lerato = ok('GET /v1/people/{lerato}', getCall({ route: 'get', id: IDS.lerato, authorizer: hr }, { rows: decided as any, now: TODAY_ISO }), 200);
  const nameWaiting = ok('GET Lerato\'s request', requestRun({ route: 'hrOne', authorizer: hr, path: path(IDS.lerato, LERATO_REQUEST_ID) }, { rows: decided as any, now: TODAY_ISO }), 200);
  const declineBody = { decision: 'decline', reason: DECLINE_REASON, version: nameWaiting.body.person.version };
  const declined = ok('POST decide (decline)', requestRun({ route: 'decide', authorizer: hr, path: path(IDS.lerato, LERATO_REQUEST_ID), body: declineBody }, { rows: decided as any, now: TODAY_ISO }), 200);
  return {
    people, johan, jobBody, job, johanAfter, details, before, linkBody, link, createBody, created: swap(created, madeId, SIPHO_REQUEST_ID), madeId, after, waitingList,
    sipho, bankWaiting, approveBody, approved, lerato, nameWaiting, declineBody, declined,
  };
}

// ---------------------------------------------------------------- the new exports of e2e/fixtures/help-company.ts, exactly (R2, T-377.9)

/**
 * Every new export, exactly. Each answer is what the real Lambda answers on the story's store (AC-5 runs them again: `serverAnswers`), with
 * only the server's made-up request and proof ids put back to the story's own. The proof link points at the help company's upload host
 * (HELP_UPLOAD_HOST, HELP-05's) instead of the S3 bucket, with the same path shape and the same expiry.
 * - HELP_RECORD_HR: Pieter's sign-in for these pictures (HR, onboarding only, no Recruiter tick); HELP_RECORD_EMPLOYEE: Sipho's (made-up password).
 * - HELP_PEOPLE_LIST: GET /v1/people (the list as it opens). HELP_WAITING_REQUESTS: GET /v1/people/requests (HR's frame reads it once).
 * - HELP_JOHAN_RECORD: GET /v1/people/{johan} before and after the change; HELP_JOHAN_JOB_CHANGE: what Pieter types, the body, the answer.
 *   Johan's Documents tab reads HELP_JOHAN_DETAIL (HELP-02's verifications answer), unchanged.
 * - HELP_SIPHO_RECORD and HELP_LERATO_RECORD: GET /v1/people/{id} with the waiting request on Overview.
 * - HELP_SIPHO_BANK_REQUEST and HELP_LERATO_NAME_REQUEST: GET /v1/people/{id}/requests/{request_id} while waiting, the decide body, the decide answer.
 * - HELP_SIPHO_ME: GET /v1/me/details, GET /v1/me/documents (no file uploaded: HELP-05's start state), GET /v1/me (the employee frame's own
 *   read: getMyStart for his VERIFIED onboarding row; the journey adds the current notice, as new-employee-gets-ready does; no consent to the
 *   current notice version, which is newer than his start) and GET /v1/me/requests before and after.
 * - HELP_BANK_FORM: what Sipho types and the file he chooses; HELP_BANK_SEND: the proof link (body and answer) and the request (body and answer).
 */
export const CARD = {
  HELP_RECORD_HR: { email: HR.email, givenName: split(HR.name).first, familyName: split(HR.name).last, groups: ['hr_staff'], password: 'Rye-Loaf-Morning-4' },
  HELP_RECORD_EMPLOYEE: { email: SIPHO.email, givenName: split(SIPHO.name).first, familyName: split(SIPHO.name).last, groups: ['employee'], password: 'Warm-Rye-Crumb-8' },
  HELP_PEOPLE_LIST: {people:  [{person_id:  'sunbird-johan-botha', first_name:  'Johan', last_name:  'Botha', preferred_name:  null, job_title:  'Delivery driver', department:  'Delivery', manager_name:  'Nomsa Dlamini', status:  'ACTIVE', start_date:  '2024-06-03'}, {person_id:  'sunbird-nomsa-dlamini', first_name:  'Nomsa', last_name:  'Dlamini', preferred_name:  null, job_title:  'Owner', department:  null, manager_name:  null, status:  'ACTIVE', start_date:  '2019-03-01'}, {person_id:  'sunbird-thandi-mahlangu', first_name:  'Thandi', last_name:  'Mahlangu', preferred_name:  null, job_title:  'Junior baker', department:  'Bakery', manager_name:  'Ayesha Patel', status:  'NEW', start_date:  '2026-03-16'}, {person_id:  'sunbird-sipho-mokoena', first_name:  'Sipho', last_name:  'Mokoena', preferred_name:  null, job_title:  'Baker', department:  'Bakery', manager_name:  'Ayesha Patel', status:  'ACTIVE', start_date:  '2026-02-16'}, {person_id:  'sunbird-lerato-nkosi', first_name:  'Lerato', last_name:  'Nkosi', preferred_name:  null, job_title:  'Shop assistant', department:  'Shop', manager_name:  'Nomsa Dlamini', status:  'ACTIVE', start_date:  '2025-09-01'}, {person_id:  'sunbird-ayesha-patel', first_name:  'Ayesha', last_name:  'Patel', preferred_name:  null, job_title:  'Head baker', department:  'Bakery', manager_name:  'Nomsa Dlamini', status:  'ACTIVE', start_date:  '2020-08-03'}, {person_id:  'sunbird-pieter-van-wyk', first_name:  'Pieter', last_name:  'van Wyk', preferred_name:  null, job_title:  'People and payroll', department:  null, manager_name:  'Nomsa Dlamini', status:  'ACTIVE', start_date:  '2021-05-03'}], total:  7, page:  1, page_size:  50, departments:  ['Bakery', 'Delivery', 'Shop'], counts:  {people:  7, starting_soon:  1}, capped:  false},
  HELP_WAITING_REQUESTS: {requests:  [{person_id:  'sunbird-lerato-nkosi', request_id:  'req_019ca9c5-3680-7377-8a00-5c1b0e3f9a02', request_type:  'legal_name', display_name:  'Lerato Nkosi', created_at:  '2026-03-01T14:20:00.000Z'}, {person_id:  'sunbird-sipho-mokoena', request_id:  'req_019cad3d-4640-7377-8a00-5c1b0e3f9a01', request_type:  'bank_account', display_name:  'Sipho Mokoena', created_at:  '2026-03-02T06:30:00.000Z'}], next:  null},
  HELP_JOHAN_RECORD: {
    before: {person:  {person_id:  'sunbird-johan-botha', employee_id:  'sunbird-johan-botha', first_name:  'Johan', last_name:  'Botha', preferred_name:  null, status:  'ACTIVE', start_date:  '2024-06-03', job_title:  'Delivery driver', department:  'Delivery', manager_name:  'Nomsa Dlamini', location:  'Gqeberha', work_type:  'Full time', staff_number:  null, work_email:  'johan@example.com', phone:  null, personal_email:  null, address:  null, date_of_birth:  null, version:  3}, emergency_contacts:  [], employment:  {start_date:  '2024-06-03', end_date:  null, source:  'hr', leave_reason:  null}, employments:  1, jobs:  [{effective_from:  '2024-06-03', effective_to:  null, job_title:  'Delivery driver', department:  'Delivery', manager_name:  'Nomsa Dlamini', location:  'Gqeberha', work_type:  'Full time', reason:  'Hire', when:  'current'}], hidden:  {id_number:  {held:  true, last4:  '9087'}, tax_number:  {held:  false, last4:  null}, bank_account:  {held:  true, last4:  '7001'}, salary:  {held:  true, currency:  'ZAR'}}, open_requests:  [], recent_changes:  [], shows:  [], capped:  false},
    after: {person:  {person_id:  'sunbird-johan-botha', employee_id:  'sunbird-johan-botha', first_name:  'Johan', last_name:  'Botha', preferred_name:  null, status:  'ACTIVE', start_date:  '2024-06-03', job_title:  'Senior delivery driver', department:  'Delivery', manager_name:  'Nomsa Dlamini', location:  'Gqeberha', work_type:  'Full time', staff_number:  null, work_email:  'johan@example.com', phone:  null, personal_email:  null, address:  null, date_of_birth:  null, version:  4}, emergency_contacts:  [], employment:  {start_date:  '2024-06-03', end_date:  null, source:  'hr', leave_reason:  null}, employments:  1, jobs:  [{effective_from:  '2026-03-02', effective_to:  null, job_title:  'Senior delivery driver', department:  'Delivery', manager_name:  'Nomsa Dlamini', location:  'Gqeberha', work_type:  'Full time', reason:  'Promotion', when:  'current'}, {effective_from:  '2024-06-03', effective_to:  '2026-03-01', job_title:  'Delivery driver', department:  'Delivery', manager_name:  'Nomsa Dlamini', location:  'Gqeberha', work_type:  'Full time', reason:  'Hire', when:  'past'}], hidden:  {id_number:  {held:  true, last4:  '9087'}, tax_number:  {held:  false, last4:  null}, bank_account:  {held:  true, last4:  '7001'}, salary:  {held:  true, currency:  'ZAR'}}, open_requests:  [], recent_changes:  [{field:  'job_title', at:  '2026-03-02T07:00:00.000Z', by:  'Pieter van Wyk'}], shows:  [], capped:  false},
  },
  HELP_JOHAN_JOB_CHANGE: { form: { job_title: JOB_FORM.job_title, reason: JOB_FORM.reason }, body: {expected_version:  3, effective_from:  '2026-03-02', reason:  'Promotion', job:  {job_title:  'Senior delivery driver'}}, answer: {version:  4, effective_from:  '2026-03-02', current:  true} },
  HELP_SIPHO_RECORD: {person:  {person_id:  'sunbird-sipho-mokoena', employee_id:  null, first_name:  'Sipho', last_name:  'Mokoena', preferred_name:  null, status:  'ACTIVE', start_date:  '2026-02-16', job_title:  'Baker', department:  'Bakery', manager_name:  'Ayesha Patel', location:  'Gqeberha', work_type:  'Full time', staff_number:  null, work_email:  'sipho@example.com', phone:  null, personal_email:  null, address:  null, date_of_birth:  null, version:  3}, emergency_contacts:  [], employment:  {start_date:  '2026-02-16', end_date:  null, source:  'hr', leave_reason:  null}, employments:  1, jobs:  [{effective_from:  '2026-02-16', effective_to:  null, job_title:  'Baker', department:  'Bakery', manager_name:  'Ayesha Patel', location:  'Gqeberha', work_type:  'Full time', reason:  'Hire', when:  'current'}], hidden:  {id_number:  {held:  false, last4:  null}, tax_number:  {held:  false, last4:  null}, bank_account:  {held:  true, last4:  '7731'}, salary:  {held:  false, currency:  null}}, open_requests:  [{request_id:  'req_019cad3d-4640-7377-8a00-5c1b0e3f9a01', request_type:  'bank_account', created_at:  '2026-03-02T06:30:00.000Z'}], recent_changes:  [], shows:  [], capped:  false},
  HELP_SIPHO_BANK_REQUEST: {
    waiting: {request:  {request_id:  'req_019cad3d-4640-7377-8a00-5c1b0e3f9a01', request_type:  'bank_account', status:  'waiting', created_at:  '2026-03-02T06:30:00.000Z', person_name:  'Sipho Mokoena', now:  {held:  true, last4:  '7731'}, asked:  {last4:  '7246'}, file_name:  'sipho-bank-letter.pdf', decided_at:  null, decided_by_name:  null, reason:  null, effective_from:  null, own:  false, checks:  {same_account:  {result:  'none', people:  [], more:  0}, status:  {result:  'none', status:  null}, recent:  {result:  'none', requests:  []}, year:  {result:  'none', request_id:  null, at:  null}, kept_at:  null}}, person:  {status:  'ACTIVE', version:  3}},
    body: {decision:  'approve', version:  3},
    approved: {request:  {request_id:  'req_019cad3d-4640-7377-8a00-5c1b0e3f9a01', request_type:  'bank_account', status:  'approved', created_at:  '2026-03-02T06:30:00.000Z', person_name:  'Sipho Mokoena', now:  {held:  true, last4:  '7246'}, asked:  {last4:  '7246'}, file_name:  'sipho-bank-letter.pdf', decided_at:  '2026-03-02T07:00:00.000Z', decided_by_name:  'Pieter van Wyk', reason:  null, effective_from:  '2026-03-02', own:  false, checks:  {same_account:  {result:  'none', people:  [], more:  0}, status:  {result:  'none', status:  null}, recent:  {result:  'none', requests:  []}, year:  {result:  'none', request_id:  null, at:  null}, kept_at:  '2026-03-02T07:00:00.000Z'}}, person:  {status:  'ACTIVE', version:  4}},
  },
  HELP_LERATO_RECORD: {person:  {person_id:  'sunbird-lerato-nkosi', employee_id:  null, first_name:  'Lerato', last_name:  'Nkosi', preferred_name:  null, status:  'ACTIVE', start_date:  '2025-09-01', job_title:  'Shop assistant', department:  'Shop', manager_name:  'Nomsa Dlamini', location:  'Gqeberha', work_type:  'Full time', staff_number:  null, work_email:  'lerato@example.com', phone:  null, personal_email:  null, address:  null, date_of_birth:  null, version:  3}, emergency_contacts:  [], employment:  {start_date:  '2025-09-01', end_date:  null, source:  'hr', leave_reason:  null}, employments:  1, jobs:  [{effective_from:  '2025-09-01', effective_to:  null, job_title:  'Shop assistant', department:  'Shop', manager_name:  'Nomsa Dlamini', location:  'Gqeberha', work_type:  'Full time', reason:  'Hire', when:  'current'}], hidden:  {id_number:  {held:  false, last4:  null}, tax_number:  {held:  false, last4:  null}, bank_account:  {held:  false, last4:  null}, salary:  {held:  false, currency:  null}}, open_requests:  [{request_id:  'req_019ca9c5-3680-7377-8a00-5c1b0e3f9a02', request_type:  'legal_name', created_at:  '2026-03-01T14:20:00.000Z'}], recent_changes:  [], shows:  [], capped:  false},
  HELP_LERATO_NAME_REQUEST: {
    waiting: {request:  {request_id:  'req_019ca9c5-3680-7377-8a00-5c1b0e3f9a02', request_type:  'legal_name', status:  'waiting', created_at:  '2026-03-01T14:20:00.000Z', person_name:  'Lerato Nkosi', now:  {first_name:  'Lerato', last_name:  'Nkosi'}, asked:  {first_name:  'Lerato', last_name:  'Khoza'}, file_name:  'marriage-certificate.pdf', decided_at:  null, decided_by_name:  null, reason:  null, effective_from:  null, own:  false, checks:  null}, person:  {status:  'ACTIVE', version:  3}},
    reason: DECLINE_REASON,
    body: {decision:  'decline', reason:  'The name on the certificate cannot be read. Please send a clearer copy.', version:  3},
    declined: {request:  {request_id:  'req_019ca9c5-3680-7377-8a00-5c1b0e3f9a02', request_type:  'legal_name', status:  'declined', created_at:  '2026-03-01T14:20:00.000Z', person_name:  'Lerato Nkosi', now:  {first_name:  'Lerato', last_name:  'Nkosi'}, asked:  {first_name:  'Lerato', last_name:  'Khoza'}, file_name:  'marriage-certificate.pdf', decided_at:  '2026-03-02T07:00:00.000Z', decided_by_name:  'Pieter van Wyk', reason:  'The name on the certificate cannot be read. Please send a clearer copy.', effective_from:  null, own:  false, checks:  null}, person:  {status:  'ACTIVE', version:  3}},
  },
  HELP_SIPHO_ME: {
    details: {me:  {first_name:  'Sipho', last_name:  'Mokoena', preferred_name:  null, status:  'ACTIVE', start_date:  '2026-02-16', job_title:  'Baker', department:  'Bakery', manager_name:  'Ayesha Patel', signin_email:  'sipho@example.com', phone:  null, personal_email:  null, address:  null, date_of_birth:  null, version:  3}, emergency_contacts:  [], job:  {job_title:  'Baker', since:  '2026-02-16'}, hidden:  {id_number:  {held:  false, last4:  null}, tax_number:  {held:  false, last4:  null}, bank_account:  {held:  true, last4:  '7731'}, salary:  {held:  false, currency:  null}}, capped:  false},
    documents: helpThandiDocuments('start'),
    start: { firstName: 'Sipho', company: HELP_COMPANY.name, department: 'Bakery', startDate: '2026-02-16', documentsDue: '2026-02-09', step: 'VERIFIED', consent: null },
    requests: { before: {requests:  []}, after: {requests:  [{request_id:  'req_019cad3d-4640-7377-8a00-5c1b0e3f9a01', request_type:  'bank_account', status:  'waiting', created_at:  '2026-03-02T06:30:00.000Z', decided_at:  null, effective_from:  null, reason:  null, file_name:  'sipho-bank-letter.pdf', asked_last4:  '7246'}]} },
  },
  HELP_BANK_FORM: { bank: BANK_FORM.bank, account_number: BANK_FORM.account_number, type: BANK_FORM.type, file: { name: BANK_FORM.file, mimeType: 'application/pdf' } },
  HELP_BANK_SEND: {
    proofLink: {
      body: { request_type: 'bank_account', fileName: BANK_FORM.file, contentType: 'application/pdf' },
      answer: { url: `https://${HELP_UPLOAD_HOST}/person-requests/sunbird-bakery/${IDS.sipho}/${SIPHO_PROOF_ID}?X-Amz-Expires=900&X-Amz-Signature=help-pictures-made-up`, proof_id: SIPHO_PROOF_ID, expiresIn: 900, headers: {'Content-Type': 'application/pdf', 'x-amz-tagging': 'proof=unused'} }, // child lock nh-377-help.1: the link also names the tag header the file must carry (NH-435 D-435.2); AC-5 still compares exactly
    },
    create: { body: {request_type:  'bank_account', value:  {bank:  'Standard Bank', account_number:  '137 246', type:  'Savings'}, proof_id:  'prf_sunbirdsiphobankletteraaaa', file_name:  'sipho-bank-letter.pdf'}, answer: {request_id:  'req_019cad3d-4640-7377-8a00-5c1b0e3f9a01', request_type:  'bank_account', status:  'waiting', created_at:  '2026-03-02T06:30:00.000Z', decided_at:  null, effective_from:  null, reason:  null, file_name:  'sipho-bank-letter.pdf', asked_last4:  '7246'} },
  },
};

/**
 * GET /v1/me for Sipho (the employee frame's own read): the real getMyStart on ONB-19's world (TEN-02's company A), with the employee's row
 * given Sipho's onboarding row (HELP_NEW_EMPLOYEES: first name, department, start date, stage VERIFIED). The company name is company A's
 * there, so AC-5 compares everything else.
 */
export function startAnswer(): { status: number; body: any } {
  const row = onboarding(SIPHO.email)!;
  const t = withRow(EMP.a1, { first_name: row.first_name, department: row.department, planned_start_date: row.planned_start_date, stage: row.stage, step: undefined });
  const r = askAs('getMyStart', employeeClaims(), {}, t);
  return { status: r.response?.statusCode ?? 0, body: bodyOf(r) };
}

// ---------------------------------------------------------------- the recorder: what each picture shows (AC-3) and what the APIs answered

/** The document API of the no-backend build (Johan's Documents tab and HR's waiting count read it). */
export const DOCUMENTS_API = /documentUploadApiUrl:\s*'([^']+)'/.exec(readFileSync(join(WEB, 'src', 'environments', 'environment.ts'), 'utf8'))?.[1] ?? 'https://document-api.invalid';

/**
 * A second recorder script, next to nh-288-help's watcher. At each picture (the moment help.shot takes the caption down) it sends `state`:
 * the page clock, every visible link (its words and place) and every visible element whose own words are one of the `texts` (its place).
 * It also sends `eanswer` {m, u, status, body} for every answer of the employees API and the document API (nh-288-help's watcher sends
 * answers of the talent-flow API only).
 */
const STATE = (texts: readonly string[]) => `
(() => {
  const texts = ${JSON.stringify(texts)};
  const hosts = ${JSON.stringify([new URL(EMPLOYEES_API).origin, new URL(DOCUMENTS_API).origin])};
  const flat = (s) => String(s || '').replace(/[\\s\\u00a0]+/g, ' ').trim();
  const visible = (el) => { if (!el) return false; const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none'; };
  const place = (el) => {
    const r = el.getBoundingClientRect();
    const inside = r.left >= -0.5 && r.top >= -0.5 && r.right <= window.innerWidth + 0.5 && r.bottom <= window.innerHeight + 0.5;
    const points = [[r.left + r.width / 2, r.top + Math.min(r.height / 2, 8)], [r.left + r.width / 2, r.bottom - Math.min(r.height / 2, 8)], [r.left + Math.min(8, r.width / 2), r.top + r.height / 2], [r.right - Math.min(8, r.width / 2), r.top + r.height / 2]];
    const uncovered = inside && points.every(([x, y]) => { const hit = document.elementFromPoint(x, y); return !!hit && (hit === el || el.contains(hit) || hit.contains(el)); });
    return { top: Math.round(r.top), bottom: Math.round(r.bottom), inside, uncovered };
  };
  const tell = (m, u, status, body) => { try { if (hosts.includes(new URL(u, location.href).origin)) send('eanswer', JSON.stringify({ m, u: new URL(u, location.href).href, status, body })); } catch (e) {} };
  const f = window.fetch;
  window.fetch = function (input, init) {
    const u = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const m = ((init && init.method) || (input instanceof Request ? input.method : 'GET')).toUpperCase();
    const p = f.apply(window, arguments);
    p.then((r) => r.clone().text().then((b) => tell(m, u, r.status, b))).catch(() => {});
    return p;
  };
  const open = XMLHttpRequest.prototype.open;
  const xsend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (m, u) { this.__sm = String(m).toUpperCase(); this.__su = String(u); return open.apply(this, arguments); };
  XMLHttpRequest.prototype.send = function () { const x = this; x.addEventListener('loadend', () => tell(x.__sm, x.__su, x.status, typeof x.responseText === 'string' ? x.responseText : '')); return xsend.apply(this, arguments); };
  let up = false;
  let said = '';
  setInterval(() => {
    if (!document.body) return;
    const c = document.getElementById('__help_caption');
    const now = !!c && c.style.display !== 'none';
    const caption = now ? flat(c.textContent) : '';
    if (caption && caption !== said) {
      // A step starts: where the thing it presses sits, before Playwright scrolls it in (AC-7).
      const target = caption.replace(/^(Tap|Click) /, '');
      const hits = /^(Tap|Click) /.test(caption) ? [...document.querySelectorAll('a[href], button, [role=tab], label, [role=button]')].filter((e) => visible(e) && (flat(e.innerText || e.textContent) === target || flat(e.getAttribute('aria-label')) === target)) : [];
      send('press', JSON.stringify({ caption, places: hits.map((e) => { const r = e.getBoundingClientRect(); return { left: Math.round(r.left), right: Math.round(r.right), ...place(e) }; }), width: window.innerWidth, scrollX: window.scrollX }));
    }
    said = caption;
    if (up && !now) {
      const all = [...document.querySelectorAll('body *')].filter(visible);
      const at = {};
      for (const t of texts) {
        const els = all.filter((e) => flat(e.innerText || e.textContent) === t && ![...e.children].some((k) => flat(k.innerText || k.textContent) === t));
        if (els.length) at[t] = els.map(place);
      }
      const links = [...document.querySelectorAll('a[href]')].filter(visible).map((a) => ({ name: flat(a.innerText || a.getAttribute('aria-label')), href: a.getAttribute('href'), ...place(a) }));
      const fields = [...document.querySelectorAll('input:not([type=hidden]), select, textarea')].filter(visible).map((el) => {
        const l = (el.id && document.querySelector('label[for="' + el.id + '"]')) || el.closest('label');
        return { label: flat(l ? l.textContent : el.getAttribute('aria-label')), value: el instanceof HTMLSelectElement ? flat(el.selectedOptions[0] && el.selectedOptions[0].textContent) : el.value, ...place(el) };
      });
      const buttons = [...document.querySelectorAll('button')].filter(visible).map((b) => ({ name: flat(b.innerText) || flat(b.getAttribute('aria-label')), disabled: b.disabled || b.getAttribute('aria-disabled') === 'true', ...place(b) }));
      send('state', JSON.stringify({ now: Date.now(), at, links, fields, buttons, scrollX: window.scrollX }));
    }
    up = now;
  }, 40);
})();`;

/** The recorder script of the help run: nh-288-help's watcher (requests, facts at each picture) and this card's state script. */
export const watcher = (texts: readonly string[] = []): string => `${scheduleWatcher(texts)}\n${STATE(texts)}`;

export type Place = { top: number; bottom: number; inside: boolean; uncovered: boolean };
export type Press = { caption: string; places: Array<Place & { left: number; right: number }>; width: number; scrollX: number };
export type State = {
  now: number;
  at: Record<string, Place[]>;
  links: Array<Place & { name: string; href: string }>;
  fields: Array<Place & { label: string; value: string }>;
  buttons: Array<Place & { name: string; disabled: boolean }>;
  scrollX: number;
};

// ---------------------------------------------------------------- the signed-in probes (AC-4)

/**
 * A recorder script for one probe: the first time the page itself sends a signed-in request to the employees API, the script sends one more,
 * `method` to `path` (on the employees API, or a full address), with the page's own headers (so its sign-in) and `body`. As NH-311's
 * signedProbe, keyed on the employees API, which is the one these pages use. Fetch and XHR both.
 */
export const signedProbe = (method: string, path: string, body?: unknown): string => `
(() => {
  const api = ${JSON.stringify(new URL(EMPLOYEES_API).origin)};
  let sent = false;
  const again = (headers) => {
    if (sent) return; sent = true;
    const init = { method: ${JSON.stringify(method)}, headers };
    ${body === undefined ? '' : `init.body = ${JSON.stringify(JSON.stringify(body))}; headers.set('content-type', 'application/json');`}
    setTimeout(() => window.__probeFetch(${JSON.stringify(path.startsWith('https://') ? path : new URL(EMPLOYEES_API).origin + path)}, init).catch(() => {}), 0);
  };
  window.__probeFetch = window.fetch.bind(window);
  const f = window.fetch;
  window.fetch = function (input, init) {
    try {
      const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href);
      const h = new Headers((init && init.headers) || (input instanceof Request ? input.headers : undefined));
      if (u.origin === api && h.get('authorization')) again(h);
    } catch (e) {}
    return f.apply(window, arguments);
  };
  const open = XMLHttpRequest.prototype.open;
  const setHeader = XMLHttpRequest.prototype.setRequestHeader;
  const xsend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (m, u) { this.__pu = new URL(u, location.href); this.__ph = new Headers(); return open.apply(this, arguments); };
  XMLHttpRequest.prototype.setRequestHeader = function (k, v) { try { this.__ph.set(k, v); } catch (e) {} return setHeader.apply(this, arguments); };
  XMLHttpRequest.prototype.send = function () { if (this.__pu && this.__pu.origin === api && this.__ph.get('authorization')) again(this.__ph); return xsend.apply(this, arguments); };
})();`;

/**
 * The probes of each journey (AC-4): another person's record, a reveal, an AI route or Ask Batsi, and a write the journey does not name.
 * Ayesha Patel's record is read by no journey. Each probe goes once, signed in; `ESCAPE_URL` (another host) goes once, not signed in.
 */
const AYESHA = idOf(personOf('manager').name);
export const SIGNED: Record<JourneyKey, ReadonlyArray<readonly [string, string, string, unknown?]>> = {
  J1: [
    ['another person\'s record', 'GET', `/v1/people/${AYESHA}`],
    ['a reveal of Johan\'s bank account', 'POST', `/v1/people/${IDS.johan}/reveal`, { field: 'bank_account' }],
    ['an AI route', 'GET', '/v1/ai/summary'],
    ['a change to Johan\'s record (PATCH)', 'PATCH', `/v1/people/${IDS.johan}`, { expected_version: 3, set: { phone: '000' } }],
  ],
  J2: [
    ['another person\'s record', 'GET', `/v1/people/${AYESHA}`],
    ['a reveal of Johan\'s salary', 'POST', `/v1/people/${IDS.johan}/reveal`, { field: 'salary' }],
    ['Ask Batsi', 'GET', `${AGENT_API}/v1/chats`],
    ['a job change for someone else', 'POST', `/v1/people/${AYESHA}/job-changes`, { expected_version: 3, effective_from: TODAY_ISO.slice(0, 10), reason: 'Promotion', job: { job_title: 'probe' } }],
  ],
  J3: [
    ['another person\'s record', 'GET', `/v1/people/${AYESHA}`],
    ['a reveal of the asked-for account', 'POST', `/v1/people/${IDS.sipho}/requests/${SIPHO_REQUEST_ID}/reveal`, { side: 'asked' }],
    ['an AI route', 'GET', '/v1/ai/summary'],
    ['the proof link of the letter', 'POST', `/v1/people/${IDS.sipho}/requests/${SIPHO_REQUEST_ID}/proof-link`, {}],
  ],
  J4: [
    ['an HR record read', 'GET', `/v1/people/${IDS.sipho}`],
    ['a reveal of his bank account', 'POST', '/v1/me/details/reveal', { field: 'bank_account' }],
    ['Ask Batsi', 'GET', `${AGENT_API}/v1/chats`],
    ['a save of the Contact card (PATCH)', 'PATCH', '/v1/me/details', { expected_version: 3, set: { phone: '000' } }],
  ],
  J5: [
    ['an HR record read', 'GET', `/v1/people/${IDS.sipho}`],
    ['a reveal of his bank account', 'POST', '/v1/me/details/reveal', { field: 'bank_account' }],
    ['an AI route', 'GET', '/v1/ai/summary'],
    ['a cancel of the request', 'POST', `/v1/me/requests/${SIPHO_REQUEST_ID}/cancel`, {}],
  ],
};

/**
 * A recorder script for one more run per kind of probe (AC-4, T-377.13): once the page has sent its first signed-in request to the employees
 * API (so the journey's answers are in place), it sends every request of `list`, with the page's own sign-in or without any, and tells the
 * recorder how each was answered (`probe` {m, u, status}; status 0 is refused before an answer, as a blocked ask before a write is). Several
 * requests can share a run because each one's own answer is looked at, not only that the journey failed.
 */
export type ProbeAnswer = { m: string; u: string; status: number };
export const answeredProbe = (list: ReadonlyArray<readonly [string, string]>, signedIn: boolean): string => `
(() => {
  const api = ${JSON.stringify(new URL(EMPLOYEES_API).origin)};
  const list = ${JSON.stringify(list)};
  const plain = window.fetch.bind(window);
  let sent = false;
  const go = (auth) => {
    if (sent || !auth) return; sent = true;
    setTimeout(() => list.forEach(([m, u]) => {
      const init = { method: m, headers: ${signedIn ? '{ authorization: auth }' : '{}'} };
      if (m === 'PUT') { init.body = '{}'; init.headers['content-type'] = 'application/json'; }
      plain(u, init).then((r) => r.status, () => 0).then((status) => send('probe', JSON.stringify({ m, u, status })));
    }), 0);
  };
  const f = window.fetch;
  window.fetch = function (input, init) {
    try {
      const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href);
      const h = new Headers((init && init.headers) || (input instanceof Request ? input.headers : undefined));
      if (u.origin === api) go(h.get('authorization'));
    } catch (e) {}
    return f.apply(window, arguments);
  };
  const open = XMLHttpRequest.prototype.open;
  const setHeader = XMLHttpRequest.prototype.setRequestHeader;
  const xsend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (m, u) { this.__ou = new URL(u, location.href); this.__oa = ''; return open.apply(this, arguments); };
  XMLHttpRequest.prototype.setRequestHeader = function (k, v) { if (String(k).toLowerCase() === 'authorization') this.__oa = v; return setHeader.apply(this, arguments); };
  XMLHttpRequest.prototype.send = function () { if (this.__ou && this.__ou.origin === api) go(this.__oa); return xsend.apply(this, arguments); };
})();`;
const EMP_AT = (path: string) => new URL(EMPLOYEES_API).origin + path;
const DOC_AT = (path: string) => new URL(DOCUMENTS_API).origin + path;
const JOHAN_DOCUMENTS = `/v1/employees/${HELP_JOHAN_DETAIL.employee.employee_id}/verifications`;
/** Each journey's own reads, sent once without the sign-in: none may be answered, and the journey fails. */
export const UNSIGNED: Record<JourneyKey, ReadonlyArray<readonly [string, string]>> = {
  J1: [['GET', EMP_AT('/v1/people')], ['GET', EMP_AT(`/v1/people/${IDS.johan}`)], ['GET', EMP_AT('/v1/people/requests')], ['GET', DOC_AT(JOHAN_DOCUMENTS)]],
  J2: [['GET', EMP_AT('/v1/people')], ['GET', EMP_AT(`/v1/people/${IDS.johan}`)], ['GET', EMP_AT('/v1/people/requests')]],
  J3: [
    ['GET', EMP_AT('/v1/people')], ['GET', EMP_AT(`/v1/people/${IDS.sipho}`)], ['GET', EMP_AT(`/v1/people/${IDS.sipho}/requests/${SIPHO_REQUEST_ID}`)],
    ['GET', EMP_AT(`/v1/people/${IDS.lerato}`)], ['GET', EMP_AT(`/v1/people/${IDS.lerato}/requests/${LERATO_REQUEST_ID}`)], ['GET', EMP_AT('/v1/people/requests')],
  ],
  J4: [['GET', EMP_AT('/v1/me')], ['GET', EMP_AT('/v1/me/details')], ['GET', EMP_AT('/v1/me/documents')], ['GET', EMP_AT('/v1/me/requests')]],
  J5: [['GET', EMP_AT('/v1/me')], ['GET', EMP_AT('/v1/me/details')], ['GET', EMP_AT('/v1/me/documents')], ['GET', EMP_AT('/v1/me/requests')]],
};
/** The two kinds of write no journey names (PUT and DELETE), signed in, to an address the journey does read: neither may be answered. */
const putAndDelete = (path: string) => [['PUT', EMP_AT(path)], ['DELETE', EMP_AT(path)]] as const;
export const OTHER_WRITES: Record<JourneyKey, ReadonlyArray<readonly [string, string]>> = {
  J1: putAndDelete(`/v1/people/${IDS.johan}`),
  J2: putAndDelete(`/v1/people/${IDS.johan}`),
  J3: putAndDelete(`/v1/people/${IDS.sipho}`),
  J4: putAndDelete('/v1/me/details'),
  J5: putAndDelete('/v1/me/details'),
};

/** Words no picture shows (the bar): not the app's words, a failed or busy state, or a full number that must stay hidden. */
export const NEVER_WORDS = ['2 March 2026', 'Something went wrong', 'could not be loaded', 'could not be saved', 'Try again', 'Loading'];
export const NEVER_NUMBERS = [BANKS.johan.account_number, BANKS.sipho.account_number, BANK_FORM.account_number.replace(/\D/g, ''), HELP_MADE_UP_ID_NUMBERS.johan];
/** "Waiting" only as the app says it: "Waiting for HR" (a request) and "Waiting for you" (the Overview card). */
export const BARE_WAITING = /\bWaiting\b(?! for (HR|you)\b)/;
