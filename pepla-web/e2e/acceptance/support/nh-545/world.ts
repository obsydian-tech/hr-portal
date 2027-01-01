import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { REPO } from '../infra-harness';
import { FOUNDING, phoneFunction } from './role';

/**
 * NH-545: the made-up companies. Sunbird (A) and Protea (B) have the same people by name and, wherever a key holds the company, the same ids, so a row of the wrong
 * company shows as a row too many. F is the founding company, which still has a document that carries no company. Every person, number and word is invented.
 */
export const A = 'ten_a5450c0mpanya000000000000a';
export const B = 'ten_b5450c0mpanyb000000000000b';
export const F = FOUNDING;
/** Monday 11 January 2027, 09:14 in South Africa. */
export const NOW = '2027-01-11T07:14:00.000Z';
export type Row = Record<string, any>;
export type Rows = Record<string, Row[]>;
export const end = (t: string) => (t === A ? 'a' : t === B ? 'b' : 'f');
const K = (t: string, ...rest: string[]) => ['TENANT', t, ...rest].join('#');

/** Planted in every stored row beside what may be shown. None of it may be in an answer or a log line (2.2), not even a piece. */
export const SECRET = {
  email: 'planted.person@home545.example', phone: '+27825554507', salary: 48215, salaryText: 'R 48 215,60', id_number: '8203145083081', bank: '62471938507', link: 'uploads/planted545/id-front.jpg',
  second: 'PLANTED second line of the message', note: 'PLANTED545 note', check: 'DOESNT_MATCH',
};
const PRIVATE = { email: SECRET.email, phone: SECRET.phone, id_number: SECRET.id_number, bank_account: SECRET.bank, salary: SECRET.salary, address: '17 Kingfisher Lane PLANTED545', notes: SECRET.note };

// ---------------------------------------------------------------- who calls
export type Caller = { sub: string; tenant: string | null; groups: string[]; claims?: Record<string, unknown> };
const caller = (sub: string, groups: string[], tenant: string | null = A, claims: Record<string, unknown> = {}): Caller => ({ sub, tenant, groups, claims });
const ALL = ['hr_staff', 'perm-recruitment', 'perm-approve-offers'];
export const WHO = {
  /** HR with both ticks; has a record (person "naledi") in A. */
  full: caller('sub-naledi-a', ALL),
  hr: caller('sub-hr-a', ['hr_staff']),
  recruiter: caller('sub-rec-a', ['hr_staff', 'perm-recruitment']),
  approver: caller('sub-app-a', ['hr_staff', 'perm-approve-offers']),
  manager: caller('sub-man-a', ['manager', 'perm-recruitment']),
  admin: caller('sub-adm-a', ['admin']),
  employee: caller('sub-emp-a', ['employee']),
  lookalike: caller('sub-look-a', ['hr_staff_old', 'not_hr_staff']),
  access: caller('sub-naledi-a', ALL, A, { token_use: 'access' }),
  nowhere: caller('sub-naledi-a', ALL, null),
  fullB: caller('sub-naledi-b', ALL, B),
  fullF: caller('sub-naledi-f', ALL, F),
};
export const withClaims = (c: Caller, claims: Record<string, unknown>): Caller => ({ ...c, claims: { ...c.claims, ...claims } });

// ---------------------------------------------------------------- rows
export const company = (t: string, more: Row = {}): Row => ({ pk: K(t), sk: 'PROFILE', tenant_id: t, name: `Company ${end(t)}`, status: 'ACTIVE', modules: ['onboarding', 'recruitment', 'help_desk', 'ask_batsi'], ...more });
export const departments = (t: string): Row => ({ pk: K(t), sk: 'DEPARTMENTS', tenant_id: t, version: 1, departments: [{ id: 'dep_00000000000000000000000001', name: t === B ? 'Protea Stores' : 'Stores', status: 'ACTIVE' }] });
export const employee = (t: string, id: string, first: string, last: string, start?: string, more: Row = {}): Row => ({ employee_id: id, tenant_id: t, first_name: first, last_name: last, stage: 'DOCUMENTS', ...(start ? { planned_start_date: start } : {}), ...PRIVATE, ...more });
export const paper = (t: string | null, id: string, person: string, at: string | null, more: Row = {}): Row => ({
  employee_id: person, document_id: id, ...(t ? { tenant_id: t } : {}), document_type: 'SA_ID', ocr_status: 'COMPLETED', verification_id: `ver-${id}`, ...(at ? { upload_timestamp: at } : {}), s3_key: SECRET.link, extracted: { id_number: SECRET.id_number }, ...more,
});
export const checkOf = (t: string, id: string): Row => ({ verificationId: `ver-${id}`, tenant_id: t, documentId: id, decision: 'REJECT', confidence: 11, extractedIdNumber: SECRET.id_number });
export const human = (t: string, id: string, first: string, last: string, more: Row = {}): Row => {
  const status = more['status'] ?? 'ACTIVE';
  return { pk: K(t, 'PERSON', id), sk: 'PROFILE', kind: 'PROFILE', tenant_id: t, person_id: id, first_name: first, last_name: last, status, list_key: `${status}#${last}#${first}#${id}`, job_title: 'Packer', department: t === B ? 'Protea Stores' : 'Stores', work_email: `${id}.${end(t)}@planted545.example`, date_of_birth: '1982-03-14', personal_email: SECRET.email, ...PRIVATE, ...more };
};
export const secure = (t: string, id: string): Row => ({ pk: K(t, 'PERSON', id), sk: 'SECURE', tenant_id: t, id_number: SECRET.id_number, bank_account: SECRET.bank });
export const request = (t: string, id: string, person: string, name: string, at: string, type = 'bank_account', more: Row = {}): Row => ({
  pk: K(t, 'PERSON', person), sk: `REQ#${at}#${id}`, kind: 'REQ', tenant_id: t, person_id: person, request_id: id, request_type: type, request_status: 'OPEN', display_name: name, created_at: at, req_open: at, new_value: { account_number: SECRET.bank, last4: '8507' }, reason: SECRET.note, ...more,
});
export const TOPIC = { pay: { id: 'pay', name: 'Pay' }, leave: { id: 'leave', name: 'Leave' } };
export type Q = { at?: string; by?: string; state?: 'WAITING' | 'EMPLOYEE' | 'CLOSED'; asker?: string; limit?: string[] | null; topic?: 'pay' | 'leave' | null; more?: Row };
export const question = (t: string, id: string, words: string, q: Q = {}): Row[] => {
  const at = q.at ?? '2027-01-08T08:00:00.000Z';
  const state = q.state ?? 'WAITING';
  const topic = q.topic === null ? null : TOPIC[q.topic ?? 'pay'];
  return [
    { pk: K(t, 'Q', id), sk: 'HEAD', tenant_id: t, question_id: id, asker_id: q.asker ?? 'sipho', topic_id: topic?.id ?? '', topic_since: at, topic: topic && t === B ? { ...topic, name: `Protea ${topic.name}` } : topic, asked_at: at, changed_at: at, state, waiting_since: at, reply_by: q.by ?? '2027-01-20', hr_last: state === 'WAITING' ? null : 'reply', handed_to: null, limit: q.limit ?? null, version: 1, hr_pk: K(t, 'STATE', state), hr_sk: `${at}#${id}`, person_pk: K(t, 'ASKER', 'sipho'), person_sk: `${at}#${id}`, ...q.more },
    { pk: K(t, 'Q', id), sk: `MSG#${at}#m1`, tenant_id: t, message_id: 'm1', by: 'sipho', side: 'asker', at, words: `${words}\n${SECRET.second}`, files: [{ name: SECRET.link }] },
    { pk: K(t, 'QHR', id), sk: `NOTE#${at}#n1`, tenant_id: t, words: SECRET.note },
  ];
};
const TOPICS = (t: string): Row => ({ pk: K(t, 'SETTINGS'), sk: 'TOPICS#ACTIVE', tenant_id: t, version: 1, value: { topics: Object.values(TOPIC).map((x) => ({ ...x, shown: true, reply_days: null, answerers: [], extra_questions: [] })) } });
export const offer = (t: string, id: string, name: string, state: string, by: string, at: string, more: Row = {}): Row => ({
  PK: `OFFER#${id}`, SK: 'OFFER', offer_id: id, tenant_id: t, candidate_id: `cand-${id}`, candidate_name: name, role_title: 'Packer', state, version: 3, salary: SECRET.salary, currency: 'ZAR', benefits: SECRET.note, drafted_by: by,
  created_at: at, updated_at: at, GSI2PK: K(t, 'OFFER'), GSI2SK: `${at}#${id}`, approval_history: [], ...(['DRAFT'].includes(state) ? {} : { submitted_at: at }), ...more,
});
const inDays = (n: number) => Math.floor(Date.parse(NOW) / 1000) + n * 86_400;
export const proposal = (t: string, id: string, type: string, name: string, params: Row, at: string, more: Row = {}): Row => ({
  actionId: id, tenant_id: t, type, status: 'PENDING_APPROVAL', createdAt: at, expiresAt: inDays(5), candidate_id: `cand-${id}`, candidate_name: name, params, proposed_by_kind: 'BATSI', proposed_by_id: 'batsi', proposed_by_person: 'sub-other', ...more,
});
export const saga = (t: string, id: string, first: string, last: string, more: Row = {}): Row => ({
  PK: `CANDIDATE#${id}`, SK: 'SAGA', tenant_id: t, candidateId: id, firstName: first, lastName: last, currentStage: 'APPLIED', positionTitle: 'Packer', createdAt: '2027-01-04T08:00:00.000Z', GSI1PK: K(t), GSI1SK: `SAGA#${id}`, salaryExpectation: SECRET.salary, cvKey: SECRET.link, ...PRIVATE, ...more,
});
/** An interview of this person's that has happened, its candidate, and the row that says feedback is owed. */
export const owed = (t: string, id: string, by: string, first: string, last: string, at: string, more: { iv?: Row; saga?: Row; due?: Row } = {}): Row[] => [
  { PK: `CANDIDATE#cand-${id}`, SK: `INTERVIEW#${id}`, tenant_id: t, interviewId: id, interviewType: 'PHONE_SCREEN', status: 'SCHEDULED', scheduledAt: at, panelMemberIds: [by], meetingLink: 'https://meet.planted545.example/x', ...more.iv },
  saga(t, `cand-${id}`, first, last, { currentStage: 'INTERVIEW', ...more.saga }),
  { PK: `FEEDBACK_DUE#${t}#${by}`, SK: `CANDIDATE#cand-${id}#INTERVIEW#${id}`, tenant_id: t, person_id: by, interview_id: id, candidate_id: `cand-${id}`, state: 'OPEN', updated_at: at, ...more.due },
];
export const role = (t: string, id: string, title: string, status = 'OPEN', more: Row = {}): Row => ({ pk: K(t), sk: `ROLE#${id}`, tenant_id: t, role_id: id, job_title: title, department: 'Old name', department_id: 'dep_00000000000000000000000001', status, opened_at: '2027-01-02T08:00:00.000Z', hiring_manager_id: 'sub-man-a', level: 'MID', criteria: [], panel_size: 1, salary_max: SECRET.salary, ...more });

/** Everything of one company. `by` is the sign-in of its "full" caller. */
export function everything(t: string): Rows {
  const e = end(t);
  const by = `sub-naledi-${e}`;
  const g = (id: string) => `${id}-${e}`;
  return {
    tenants: [company(t), departments(t)],
    employees: [employee(t, g('emp-anele'), 'Anele', 'Khumalo', '2027-02-01'), employee(t, g('emp-musa'), 'Musa', 'Dube')],
    documents: [
      paper(t, g('doc-start'), g('emp-anele'), '2027-01-08T06:00:00.000Z'), paper(t, g('doc-nostart'), g('emp-musa'), '2027-01-07T06:00:00.000Z', { document_type: 'BANK_LETTER' }),
      paper(t, g('doc-done'), g('emp-musa'), '2027-01-06T06:00:00.000Z', { hr_reviewed_at: '2027-01-09T06:00:00.000Z' }), paper(t, g('doc-nofile'), g('emp-musa'), null, { ocr_status: 'PENDING', verification_id: undefined }),
    ],
    verification: ['doc-start', 'doc-nostart', 'doc-done'].map((d) => checkOf(t, g(d))),
    core_people: [
      human(t, 'naledi', 'Naledi', 'Mokoena', { user_sub: by }), human(t, 'sipho', 'Sipho', 'Nkosi', { user_sub: `sub-sipho-${e}` }), secure(t, 'sipho'),
      human(t, 'lerato', 'Lerato', 'Anders', { status: 'NEW', preferred_name: 'Lee', start_date: '2027-02-01' }),
      request(t, 'req-bank', 'sipho', 'Sipho Nkosi', '2027-01-09T08:00:00.000Z'), request(t, 'req-name', 'lerato', 'Lee Anders', '2027-01-10T08:00:00.000Z', 'legal_name'),
      request(t, 'req-mine', 'naledi', 'Naledi Mokoena', '2027-01-05T08:00:00.000Z', 'legal_name'),
    ],
    help_desk: [
      TOPICS(t), ...question(t, 'q-pay', t === B ? 'Protea: when is payday?' : 'When is payday in January?', { by: '2027-01-12' }), ...question(t, 'q-mine', 'My own question', { asker: 'naledi' }),
      ...question(t, 'q-closed', 'Payday in December?', { state: 'CLOSED' }), ...question(t, 'q-back', t === B ? 'Protea: payday and my leave' : 'Payday and my leave', { state: 'EMPLOYEE', topic: 'leave', at: '2027-01-06T08:00:00.000Z' }),
    ],
    state: [
      offer(t, g('offer-sent'), 'Ayanda Cele', 'SENT', 'sub-other', '2027-01-02T08:00:00.000Z', { sent_at: '2027-01-05T10:00:00.000Z' }), offer(t, g('offer-wait'), 'Bheki Zulu', 'WAITING_APPROVAL', 'sub-other', '2027-01-03T08:00:00.000Z', { submitted_at: '2027-01-04T10:00:00.000Z' }),
      offer(t, g('offer-draft'), 'Draft Person', 'DRAFT', 'sub-other', '2027-01-03T09:00:00.000Z'), offer(t, g('offer-done'), 'Done Person', 'ACCEPTED', 'sub-other', '2027-01-03T10:00:00.000Z'),
      ...owed(t, g('iv-owed'), by, 'Cebisa', 'Ngcobo', '2027-01-08T09:00:00.000Z'),
      saga(t, g('cand-anele'), 'Anele', 'Sithole', { currentStage: 'INTERVIEW', role_id: 'role-packer' }),
    ],
    actions: [
      proposal(t, g('act-move'), 'MOVE_STAGE', 'Dumisa Radebe', { to: 'INTERVIEW', reason: SECRET.note }, '2027-01-06T10:00:00.000Z'), proposal(t, g('act-offer'), 'DRAFT_OFFER', 'Esihle Baloyi', { salary: SECRET.salary, currency: 'ZAR', benefits: SECRET.note, start_date: '2027-03-01' }, '2027-01-06T11:00:00.000Z'),
      proposal(t, g('act-not'), 'NOT_HIRED', 'Fikile Moloi', { reason: 'OTHER', note: SECRET.note }, '2027-01-06T12:00:00.000Z'),
      proposal(t, g('act-add'), 'ADD_CANDIDATE', '', { first_name: 'Gugu', last_name: 'Maseko', email: SECRET.email, phone: SECRET.phone, role_id: 'role-packer' }, '2027-01-06T13:00:00.000Z', { candidate_name: undefined }),
    ],
    roles: [role(t, 'role-packer', 'Anchor packer'), role(t, 'role-old', 'Anchor driver', 'CLOSED')],
    config: [],
  };
}
export const join2 = (...all: Rows[]): Rows => all.reduce((out, r) => { for (const [k, v] of Object.entries(r)) out[k] = [...(out[k] ?? []), ...v]; return out; }, {} as Rows);
export const BOTH = (): Rows => join2(everything(A), everything(B));

// ---------------------------------------------------------------- the calls
export type Rule = { table?: string; op?: string; index?: string | null; has?: string; name?: string; after?: number };
export type Step = { fn: string; event: Row; put?: Rows; drop?: Rows; stale?: Rows; fail?: Rule[]; slow?: (Rule & { ms: number | null })[]; pageSize?: number };
export type More = Partial<Omit<Step, 'fn' | 'event'>> & { event?: Row };
export type Call = { service: string; op: string; input: any; error?: string; message?: string };
export type Result = { value?: { statusCode: number; headers?: Record<string, string>; body?: string }; threw?: { name: string; message: string }; ms: number; calls: Call[]; lines: string[]; loose?: string[] };
export function eventOf(routeKey: string, by: Caller | null, query: Record<string, string> | undefined, more: Row = {}): Row {
  const [method, path] = routeKey.split(' ') as [string, string];
  const claims = by && { sub: by.sub, token_use: 'id', email: `${by.sub}@nh545.example`, email_verified: 'true', given_name: 'Given', family_name: 'Family', 'cognito:groups': `[${by.groups.join(' ')}]`, 'cognito:username': by.sub, ...(by.tenant ? { tenant_id: by.tenant } : {}), ...by.claims };
  return {
    version: '2.0', routeKey, rawPath: path, rawQueryString: new URLSearchParams(query ?? {}).toString(), headers: { 'content-type': 'application/json' }, isBase64Encoded: false, ...(query ? { queryStringParameters: query } : {}),
    requestContext: { http: { method, path, sourceIp: '203.0.113.9' }, routeKey, stage: '$default', ...(claims ? { authorizer: { jwt: { claims, scopes: null } } } : {}) }, ...more,
  };
}
const made = (fn: string, route: string, by: Caller | null, query: Record<string, string> | undefined, { event, ...more }: More): Step => ({ fn, event: eventOf(route, by, query, event), ...more });
export const needs = (by: Caller | null, more: More = {}): Step => made('phoneHr', 'GET /v1/phone/needs-you', by, undefined, more);
export const search = (by: Caller | null, q: string | undefined, more: More = {}): Step => made('phoneHr', 'GET /v1/phone/search', by, q === undefined ? undefined : { q }, more);
/** The web's own route of each kind, asked as the same person. */
export const web = (fn: string, by: Caller, query?: Record<string, string>, more: More = {}): Step => made(fn, WEB[fn]!, by, query, more);
const WEB: Record<string, string> = {
  documents: 'GET /v1/verifications', questions: 'GET /v1/help-desk/hr/questions', offers: 'GET /v1/offers', actions: 'GET /agent/v1/actions', feedback: 'GET /v1/feedback-due', requests: 'GET /v1/people/requests', people: 'GET /v1/people', candidates: 'GET /v1/candidates', roles: 'GET /v1/roles',
};
const WEB_ENV = {
  TENANTS_TABLE: 'naleko-people-test-tenants', CORE_PEOPLE_TABLE: 'naleko-people-test-core-people', HELP_DESK_TABLE: 'naleko-people-test-help-desk', PENDING_ACTIONS_TABLE: 'naleko-pending-actions', STATE_TABLE_NAME: 'talent-flow-state', ROLES_TABLE_NAME: 'talent-flow-roles',
  CONFIG_TABLE_NAME: 'talent-flow-config', LEGACY_TENANT_ID: F,
};
/** Runs the steps in one process, every step from the same rows. phoneHr gets its own settings and is judged by its own role, both from the Terraform. */
export async function play(steps: Step[], rows: Rows = BOTH(), env: Record<string, string | undefined> = {}): Promise<Result[]> {
  const phone = steps.some((s) => s.fn === 'phoneHr');
  if (phone && steps.some((s) => s.fn !== 'phoneHr')) throw new Error('the phone and the web are played apart: they have other settings');
  const own = phone ? phoneFunction() : null;
  const child = spawn(process.execPath, ['--no-warnings', '--import', join(__dirname, '..', 'nh-458', 'stand-in', 'register.mjs'), join(__dirname, 'play.mjs')], { cwd: REPO });
  let out = '';
  let err = '';
  child.stdout.setEncoding('utf8').on('data', (d: string) => { out += d; });
  child.stderr.setEncoding('utf8').on('data', (d: string) => { err += d; });
  child.stdin.on('error', () => {}).end(JSON.stringify({ repo: REPO, env: { ...(own ? own.env : WEB_ENV), ...env }, role: own?.statements ?? null, now: NOW, rows, steps }));
  const timer = setTimeout(() => child.kill('SIGKILL'), 100_000);
  const code = await new Promise<number | null>((r) => { child.on('close', r); });
  clearTimeout(timer);
  const last = out.trim().split('\n').at(-1) ?? '';
  let got: Result[];
  try { got = JSON.parse(last).results; } catch { throw new Error(`the player gave no answer (${code}): ${err.slice(0, 1500)}`); }
  for (const r of got) if ((r.threw as any)?.loading) throw new Error(`the function does not load: ${r.threw!.name}: ${r.threw!.message}`);
  return got;
}
export const statusOf = (r: Result) => (r.threw ? `threw ${r.threw.name}` : r.value?.statusCode);
export const bodyOf = (r: Result): any => { try { return JSON.parse(r.value?.body ?? ''); } catch { return r.value?.body; } };
/** Why an answer is not what it should be: what failed on the way. */
export const why = (r: Result) => `${statusOf(r)} ${(r.value?.body ?? r.threw?.message ?? '').slice(0, 300)} | ${[...new Set(r.calls.filter((c) => c.error).map((c) => `${c.error}: ${c.message}`))].join(' / ').slice(0, 900)} | ${r.lines.join(' / ').slice(0, 400)}`;
