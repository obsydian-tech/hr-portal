import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPO } from '../infra-harness';
import * as invites from '../nh-388-b/world';
import * as requests from '../nh-373-mail/world';
import * as due from '../onb-21/world';
import * as reminders from '../onb-21/runner';
import * as copies from '../onb-20/email';
import { busEvent } from '../onb-07/lambda-harness';
import * as hire from '../rec-16/world';
import * as made from '../nh-390/world';
import * as replies from '../nh-394/world';
import { settings as talentFlowSettings } from '../rec-04/world';
import { httpEvent } from '../ten-02/lambda-harness';

/**
 * NH-403 (MT-02 step C): every company email from the company's name. One table of cases (CASES), one per kind of company email, each with
 * the real handler, a world holding companies A and B, the event that makes the email for either company, and the words the email must have.
 * The worlds are the older cards' own (nh-388-b, nh-373-mail, onb-20, onb-21, rec-16, nh-390, nh-394), so an employee, an offer or a request
 * is stored the way the app stores it. Each run is a fresh Node process (a cold Lambda) against ./fake-aws; a batch of events is one warm
 * process. Nothing reaches AWS, Postmark or any AI. Every person, company and address is invented.
 * Spec: onboarding-cards/specs/NH-403.md. Card notes (the contract the tests pin beyond the spec's words): ../../cards/nh-403.md.
 */
export { REPO };
const FAKE_AWS = join(__dirname, 'fake-aws');
export const TENANTS = 'naleko-people-dev-tenants';
export const SINK = 'naleko-people-dev-reset-test-sink';
export const fileOf = (fn: string): string => join(REPO, 'lambda', fn, fn === 'sendTalentFlowNotification' || fn === 'scheduleInterview' ? 'index.js' : 'index.mjs');

/** The address every run is given as POSTMARK_SENDER_EMAIL. It is the tests' own: the real one is a setting and will change. */
export const ADDRESS = 'no-reply@sender.nh403.example';
export const NAME = { A: 'Kestrel Freight (Pty) Ltd', B: 'Umoya Water Co' };
export type Co = 'A' | 'B';

type AV = Record<string, any>;
export type Row = Record<string, AV>;
export type Tables = Record<string, Row[]>;
export type Call = { service: string; op?: string; table?: string; input?: any; level?: string; message?: any; extra?: unknown; phase?: string; t?: number; failed?: boolean; [k: string]: any };
export type Run = {
  response: any; responses: any[]; error?: { name?: string; message: string }; errors: ({ name?: string; message: string } | null)[];
  calls: Call[]; tables: Tables; cognito: any; logs: string[]; mails: any[]; t0: number;
};
export type RunOpts = {
  tables: Tables; cognito?: any; env: Record<string, string | undefined>; now?: string;
  /** Fails a call: { service, ops?, message } (fake-aws world.fail). */
  fail?: unknown;
  /** The company card can be read this many times, then every read of it fails: { id, after }. */
  cardFails?: { id: string; after: number };
  /** Every read of the company list answers after this many milliseconds. */
  slowMs?: number;
};

const s = (v: string): AV => ({ S: v });
const said = (c: Call): string => `${typeof c.message === 'string' ? c.message : JSON.stringify(c.message)}${c.extra === undefined ? '' : ' ' + JSON.stringify(c.extra)}`;

/** Runs `fn` once with `event`, or with each event of a list in turn in one warm process. */
export function run(fn: string, event: unknown, o: RunOpts): Run {
  const dir = mkdtempSync(join(tmpdir(), 'nh-403-'));
  writeFileSync(join(dir, 'event.json'), JSON.stringify(Array.isArray(event) ? { '@batch': event } : event));
  writeFileSync(join(dir, 'world.json'), JSON.stringify({
    tables: o.tables, cognito: o.cognito ?? { users: [] }, secrets: {}, pageSize: 25, ...(o.now ? { now: o.now } : {}), ...(o.fail ? { fail: o.fail } : {}),
    ...(o.cardFails ? { failCardRead: { pk: `TENANT#${o.cardFails.id}`, from: o.cardFails.after + 1 } } : {}),
    ...(o.slowMs ? { slowReads: { table: TENANTS, ms: o.slowMs } } : {}),
  }));
  const env = Object.fromEntries(Object.entries(o.env).filter(([, v]) => v !== undefined)) as Record<string, string>;
  const r = spawnSync(process.execPath, ['--no-warnings', '--require', join(FAKE_AWS, 'cjs-hook.cjs'), '--import', join(FAKE_AWS, 'register.mjs'), join(FAKE_AWS, 'run.mjs'), fileOf(fn), join(dir, 'event.json')], {
    cwd: dir, encoding: 'utf8', timeout: 60_000, maxBuffer: 64 * 1024 * 1024,
    env: {
      PATH: process.env['PATH'] ?? '', TEN03_WORLD: join(dir, 'world.json'), AWS_REGION: 'af-south-1', AWS_ACCESS_KEY_ID: 'nh403-fake', AWS_SECRET_ACCESS_KEY: 'nh403-fake',
      POWERTOOLS_DEV: 'false', POWERTOOLS_TRACE_ENABLED: 'false', POWERTOOLS_METRICS_NAMESPACE: 'Naleko', ...env,
    },
  });
  const line = (r.stdout ?? '').split('\n').find((l) => l.startsWith('@@TEN03@@'));
  if (!line) throw new Error(`the run of ${fn} printed no result:\n${((r.stdout ?? '') + (r.stderr ?? '')).slice(-3000)}`);
  const out = JSON.parse(line.slice('@@TEN03@@'.length));
  const calls: Call[] = out.calls ?? [];
  return {
    response: out.response, responses: out.responses ?? [out.response], error: out.error, errors: out.errors ?? [out.error ?? null], calls, tables: out.tables ?? {}, cognito: out.cognito,
    logs: calls.filter((c) => c.service === 'log').map(said), mails: calls.filter((c) => c.service === 'postmark' && !c.failed).map((c) => c.message), t0: out.t0 ?? 0,
  };
}

// ---------------------------------------------------------------- the company cards

/** The same tables with a company's name set, or taken off the card (undefined). */
export function named(t: Tables, id: string, name: string | undefined): Tables {
  const out = structuredClone(t);
  const c = (out[TENANTS] ?? []).find((r) => r['pk']?.S === `TENANT#${id}` && r['sk']?.S === 'PROFILE');
  if (!c) throw new Error(`no company card for ${id}`);
  if (name === undefined) delete c['name']; else c['name'] = s(name);
  return out;
}
/** The company card of `id` as an active company with both modules, whatever the older world gave it. */
function active(t: Tables, id: string): void {
  const list = (t[TENANTS] ??= []);
  let c = list.find((r) => r['pk']?.S === `TENANT#${id}` && r['sk']?.S === 'PROFILE');
  if (!c) list.push((c = { pk: s(`TENANT#${id}`), sk: s('PROFILE'), tenant_id: s(id) }));
  c['status'] = s('ACTIVE');
  c['modules'] = { SS: ['onboarding', 'recruitment'] };
}

// ---------------------------------------------------------------- the cases

export type Words = { subject?: string; text?: string; html?: string };
export type Case = {
  /** What the email is, as the test names it. */
  title: string; fn: string; ids: Record<Co, string>; env: Record<string, string | undefined>; now?: string;
  tables: () => Tables; cognito?: () => any;
  /** The event that makes this email for the company. `planted` adds the other company's id and name wherever a caller could put them. */
  event: (co: Co, planted?: boolean) => any;
  /** The exact words of an email of section 4 of the spec, for the company's name as it is typed (html: as a reader sees it, one line). */
  words?: (name: string, co: Co) => Words;
  /** What a missing name does: the run throws (retried), the run goes on, or the answer says it failed. */
  noName: 'throws' | 'skips' | 'answers';
  /** How often a run may read the card before the read that asks for the name (the modules read; for invitations the invite limit). */
  readsBefore: number;
  /** Only the template path uses Postmark's own text; every other email's words are in the repo. */
  template?: true;
};

const both = (t: Tables, ids: Record<Co, string>): Tables => {
  const out = structuredClone(t);
  for (const co of ['A', 'B'] as const) active(out, ids[co]);
  return named(named(out, ids.A, NAME.A), ids.B, NAME.B);
};
const other = (co: Co): Co => (co === 'A' ? 'B' : 'A');
/** Fields a caller might send to pick a company. */
const lies = (ids: Record<Co, string>, co: Co): Record<string, string> => ({
  tenant_id: ids[other(co)], tenantId: ids[other(co)], company: NAME[other(co)], company_name: NAME[other(co)], companyName: NAME[other(co)],
});
const lyingHeaders = (ids: Record<Co, string>, co: Co) => ({ 'x-tenant-id': ids[other(co)], 'x-company': NAME[other(co)], 'x-company-name': NAME[other(co)] });

// ---- invitations (nh-388-b)
const INVITE_IDS = { A: invites.A, B: invites.B };
const inviteEnv = { ...invites.settings(), COMPANY_NAME: undefined, POSTMARK_SENDER_EMAIL: ADDRESS };
/** The pool of nh-388-b: HR of A and B (not test logins) and the employees, who have not set a password. */
function invitePool() {
  const person = (sub: string, email: string, group: string, staff?: string) => ({
    username: email, sub, status: group === 'employee' ? 'FORCE_CHANGE_PASSWORD' : 'CONFIRMED', groups: [group],
    attributes: { email, email_verified: 'true', ...(staff ? { 'custom:staff_id': staff } : {}) },
  });
  const { MAIL, SUB, STAFF } = invites;
  return { users: [person(SUB.hrA, MAIL.hrA, 'hr_staff', STAFF.hrA), person(SUB.hrB, MAIL.hrB, 'hr_staff', STAFF.hrB), person(SUB.a1, MAIL.a1, 'employee'), person(SUB.b1, MAIL.b1, 'employee')] };
}
const inviteWords = (first: string) => (name: string): Words => ({
  subject: `${name}: set your password`,
  text: `Get ready for your first day Hi ${first}. Set your password, then upload your ID and bank letter. Set your password: {link} {footer ${name}}`,
  html: `Get ready for your first day Hi ${first}. Set your password, then upload your ID and bank letter. Set your password {footer ${name}}`,
});

// ---- document emails (onb-20)
const DOC_IDS = { A: due.A, B: due.B };
const docEnv = {
  ...copies.ENV, KMS_KEY_ARN: 'arn:aws:kms:af-south-1:000000000000:key/nh-403', EMPLOYEES_TABLE: 'employees', DOCUMENTS_TABLE: 'documents', VERIFICATION_TABLE: 'document-verification',
  VERIFICATIONS_TABLE: 'document-verification', POSTMARK_API_TOKEN: 'nh403-fake-token', ENVIRONMENT: 'dev', TENANTS_TABLE: TENANTS, POSTMARK_SENDER_EMAIL: ADDRESS,
};
const DOC_PERSON: Record<Co, { id: string; first: string; last: string; email: string; doc: string }> = {
  A: { id: 'EMP-4031', first: 'Naledi', last: 'Dlamini', email: 'naledi.dlamini@people-a.example', doc: 'doc_1763800000403' },
  B: { id: 'EMP-4032', first: 'Bongani', last: 'Ndlovu', email: 'bongani.ndlovu@people-b.example', doc: 'doc_1763800000404' },
};
const HR_OF: Record<Co, string> = { A: 'jane.smith@people-a.example', B: 'zanele.khumalo@people-b.example' };
function docTables(): Tables {
  const out: Tables = { employees: [], documents: [], 'document-verification': [], [TENANTS]: [] };
  for (const co of ['A', 'B'] as const) {
    const p = DOC_PERSON[co];
    const own = { employee_id: p.id, tenant_id: DOC_IDS[co] };
    const t = copies.tablesFor({ documentId: p.doc, employee: { ...own, first_name: p.first, last_name: p.last, email: p.email, stage: 'VERIFIED', hr_staff_email: HR_OF[co] }, document: own }) as unknown as Tables;
    for (const k of ['employees', 'documents'] as const) out[k]!.push(...t[k]!);
    out['document-verification']!.push(...t['document-verification']!.map((r) => ({ ...r, employeeId: s(p.id), tenant_id: s(DOC_IDS[co]) })));
  }
  return both(out, DOC_IDS);
}
const LOGIN = copies.LOGIN_URL;
const docEvent = (type: string, detail: (co: Co) => Record<string, unknown>) => (co: Co, planted = false) =>
  busEvent(type, { ...(planted ? { ...lies(DOC_IDS, co) } : {}), employee_id: DOC_PERSON[co].id, ...detail(co), tenant_id: DOC_IDS[co] });
const reviewed = (co: Co, decision: string) => ({ document_id: DOC_PERSON[co].doc, decision, decided_by: HR_OF[co], decided_by_name: 'Jane Smith', decided_at: '2026-11-10T08:00:00.000Z', actor: 'HUMAN' });
const docCase = (title: string, event: Case['event'], words: Case['words']): Case => ({ title, fn: 'sendNotificationEmail', ids: DOC_IDS, env: docEnv, tables: docTables, event, words, noName: 'throws', readsBefore: 1 });

// ---- the reminder (onb-21)
const reminderEnv = { ...reminders.SETTINGS, POSTMARK_SENDER_EMAIL: ADDRESS };
/** The reminder run looks at every company, so its world holds a person of the asked company only (its "event" is the same schedule). */
const REMINDED = { A: due.P.naledi, B: due.P.bongani };
export const reminderTables = (cos: Co[]): Tables =>
  both(due.world({ people: cos.map((co) => due.person(REMINDED[co], DOC_IDS[co])) as any }) as unknown as Tables, DOC_IDS);

// ---- change requests (nh-373-mail)
const REQUEST_IDS = { A: requests.A, B: requests.B };
const requestEnv = { ...requests.EMPLOYEE_ENV, TENANTS_TABLE: TENANTS, POSTMARK_SENDER_EMAIL: ADDRESS };
const PEOPLE = 'nh373-core-people-under-test';
function requestTables(): Tables {
  const b = { ...requests.ME, tenant: requests.B };
  return both({
    [PEOPLE]: [...requests.person(requests.ME, [requests.req(requests.ME, 1, 'bank_account', 'OPEN')]), ...requests.person(b, [requests.req(b, 1, 'bank_account', 'OPEN')])] as unknown as Row[],
    [TENANTS]: [],
  }, REQUEST_IDS);
}

// ---- the IT set-up email (rec-16)
const HIRE_IDS = { A: hire.A, B: hire.B };
const hireEnv = { ...hire.settings('HIRING_MANAGER'), POSTMARK_SENDER_EMAIL: ADDRESS };

// ---- the talent flow queue
const QUEUE_IDS = { A: due.A, B: due.B };
export const queueEnv = {
  ...talentFlowSettings({}), POSTMARK_SENDER_EMAIL: ADDRESS, CANDIDATE_NOTICE_MODE: 'TEST_ADDRESS', CANDIDATE_NOTICE_TEST_EMAIL: 'candidate-notice@blackhole.postmarkapp.com',
  INTERVIEW_EMAIL_MODE: 'TEST_ADDRESS', INTERVIEW_TEST_EMAIL: 'interviews@blackhole.postmarkapp.com', MVP1_RECIPIENT_OVERRIDE: 'override@blackhole.postmarkapp.com',
};
const queueTables = (): Tables => both({ [TENANTS]: [], 'talent-flow-config': [], 'talent-flow-notifications': [], 'talent-flow-state': [], 'talent-flow-users': [] }, QUEUE_IDS);
/** One SQS batch, one message each. */
export const queueEvent = (...bodies: unknown[]) => ({ Records: bodies.map((b, i) => ({ messageId: `nh403-m-${i + 1}`, body: JSON.stringify(b), attributes: { MessageGroupId: 'g' } })) });
const CAND = 'CAND-04NH403AAAAAAAAAAAAAAAAAA1';
const queueCase = (title: string, body: (co: Co) => Record<string, unknown>, more: Partial<Case> = {}): Case => ({
  title, fn: 'sendTalentFlowNotification', ids: QUEUE_IDS, env: queueEnv, tables: queueTables, noName: 'throws', readsBefore: 1,
  // `tenantId` is the old name the queue stopped reading (TEN-03); the message's own company is tenant_id. A planted message also names the
  // other company in every way, except the Postmark template one: that hands the message's own fields to the template.
  event: (co, planted) => queueEvent({
    ...body(co),
    ...(planted ? (more.template ? { tenantId: QUEUE_IDS[other(co)] } : lies(QUEUE_IDS, co)) : {}),
    tenant_id: QUEUE_IDS[co],
  }),
  ...more,
});
export const interviewMessage = (over: Record<string, unknown> = {}) => ({
  type: 'INTERVIEW_EMAIL', email_id: 'iv-nh403#1#E1#person-1', template: 'E1', interview_id: 'iv-nh403', candidate_id: CAND, recipientEmail: 'panel.member@people.example',
  subject: 'Interview: Amahle Zulu, Fleet controller, 3 Dec 2026', text: 'Hi Sam.', html: '<p>Hi Sam.</p>',
  attachment: { name: 'interview.ics', content_type: 'text/calendar; method=REQUEST', content_base64: 'QkVHSU46VkNBTEVOREFS' }, ...over,
});

// ---- the first Administrator (nh-390)
const ADMIN_IDS = { A: made.A, B: made.B };
let adminWorld: { tables: Tables; cognito: any } | undefined;
/** Companies A and B, each with a first Administrator who has a sign-in and has not used a link (what createCompany's create leaves). */
function adminBase() {
  if (!adminWorld) {
    const first = made.create({ name: NAME.A, email: 'first.admin@people-a.example', firstName: 'John' });
    const second = made.create({ name: NAME.B, email: 'first.admin@people-b.example', firstName: 'Mary' }, { world: made.after(first) });
    const idA = String(first.response?.tenantId);
    const idB = String(second.response?.tenantId);
    if (!/^ten_/.test(idA) || !/^ten_/.test(idB)) throw new Error(`building the two companies failed: ${JSON.stringify([first.response, second.response, first.error, second.error])}`);
    // The new ids are random; the world is written with A's and B's fixed ids so every run is the same.
    const text = JSON.stringify(made.after(second)).replaceAll(made.A, 'ten_' + 'x'.repeat(26)).replaceAll(made.B, 'ten_' + 'y'.repeat(26)).replaceAll(idA, made.A).replaceAll(idB, made.B);
    adminWorld = JSON.parse(text) as { tables: Tables; cognito: any };
  }
  return structuredClone(adminWorld);
}

// ---- the reply address (nh-394)
const REPLY_IDS = { A: replies.A, B: replies.B };

export const CASES = {
  invitation: {
    title: 'invitation (createEmployee)', fn: 'createEmployee', ids: INVITE_IDS, env: inviteEnv, tables: () => both(invites.world() as unknown as Tables, INVITE_IDS), cognito: invitePool,
    event: (co, planted) => httpEvent({
      authorizer: invites.authorizer(co === 'A' ? 'hrA' : 'hrB'),
      body: { ...(planted ? lies(INVITE_IDS, co) : {}), ...invites.NEW_PERSON({ hr_staff_id: co === 'A' ? invites.STAFF.hrA : invites.STAFF.hrB }) },
      ...(planted ? { query: lies(INVITE_IDS, co), headers: lyingHeaders(INVITE_IDS, co) } : {}),
    }),
    words: inviteWords('Naledi'), noName: 'answers', readsBefore: 1,
  },
  invitationAgain: {
    title: 'invitation sent again (resendInvite)', fn: 'resendInvite', ids: INVITE_IDS, env: inviteEnv, tables: () => both(invites.world() as unknown as Tables, INVITE_IDS), cognito: invitePool,
    event: (co, planted) => httpEvent({
      authorizer: invites.authorizer(co === 'A' ? 'hrA' : 'hrB'), path: { id: co === 'A' ? invites.EMP.a1 : invites.EMP.b1 },
      ...(planted ? { body: lies(INVITE_IDS, co), query: lies(INVITE_IDS, co), headers: lyingHeaders(INVITE_IDS, co) } : {}),
    }),
    words: (name, co) => inviteWords(co === 'A' ? 'John' : 'Bea')(name), noName: 'answers', readsBefore: 1,
  },
  documentApproved: docCase('document approved', docEvent('document.reviewed', (co) => reviewed(co, 'PASSED')), (name, co) => {
    const first = DOC_PERSON[co].first;
    const what = 'BANK CONFIRMATION';
    const middle = 'If you have any remaining documents to upload, please log in to continue your onboarding.';
    return {
      subject: `✓ Your ${what} has been approved`,
      text: `Hi ${first}, Great news — your ${what} has been reviewed and approved. ${middle} Login: ${LOGIN} ${name} HR`,
      // Q-403.5: "Log in to HR Portal" stays until Iggie gives other words.
      html: `Hi ${first}, Great news — your ${what} has been reviewed and approved ✓. ${middle} Log in to HR Portal ${name} HR`,
    };
  }),
  newCopy: docCase('new copy needed', docEvent('document.reviewed', (co) => ({ ...reviewed(co, 'FAILED'), notes: copies.REASON })), (name, co) => {
    const all = `Hi ${DOC_PERSON[co].first}. HR asked for a new copy of your ${copies.TYPE_NAME.BANK_CONFIRMATION}. Sign in to see why and upload a new one. ${LOGIN} ${name}`;
    return { subject: `Your ${copies.TYPE_NAME.BANK_CONFIRMATION} needs a new copy`, text: all, html: all };
  }),
  documentToCheck: docCase('document to check (HR)', docEvent('document.waiting', (co) => ({ document_id: DOC_PERSON[co].doc, document_type: 'BANK_CONFIRMATION', check: 'MATCHES' })), undefined),
  onboardingComplete: docCase('onboarding complete', docEvent('onboarding.completed', () => ({})), (name, co) => ({
    subject: '🎉 Onboarding complete — welcome to the team!',
    // Q-403.5: the two "HR portal" lines stay until Iggie gives other words.
    text: `Hi ${DOC_PERSON[co].first}, Congratulations — your onboarding is complete! All your documents have been verified and you are good to go. You can log in to the HR portal at any time here: ${LOGIN} Welcome aboard, ${name} HR`,
    html: `Hi ${DOC_PERSON[co].first}, 🎉 Congratulations — your onboarding is complete! All your documents have been verified and you are good to go. Log in to HR Portal Welcome aboard, ${name} HR`,
  })),
  reminder: {
    title: 'documents due (reminder)', fn: 'sendDocumentReminders', ids: DOC_IDS, env: reminderEnv, now: due.at('2026-11-22'), tables: () => reminderTables(['A', 'B']),
    event: () => reminders.scheduledEvent(), noName: 'skips', readsBefore: 1,
    words: (name, co) => {
      const top = `Your documents are due on 24 Nov 2026 Hi ${REMINDED[co].first}. Still to upload, due 24 Nov 2026: National ID, Bank account confirmation letter.`;
      return { subject: 'Your documents are due on 24 Nov 2026', text: `${top} Sign in to upload your documents: ${reminders.LOGIN_URL} ${name}`, html: `${top} Upload your documents ${name}` };
    },
  },
  changeRequest: {
    title: 'change request', fn: 'sendPersonRequestEmail', ids: REQUEST_IDS, env: requestEnv, now: '2026-12-12T08:00:05.000Z', tables: requestTables, noName: 'throws', readsBefore: 0,
    event: (co, planted) => requests.event('request.created', { tenant: REQUEST_IDS[co], ...(planted ? { detail: { tenantId: REQUEST_IDS[other(co)], company: NAME[other(co)], company_name: NAME[other(co)] } } : {}) }),
  },
  itSetUp: {
    title: 'IT set-up (hiring manager)', fn: 'notifyHiringManagerOnHire', ids: HIRE_IDS, env: hireEnv, now: '2026-11-25T08:00:11.000Z', tables: () => both(hire.accepted().t as unknown as Tables, HIRE_IDS), cognito: () => ({ users: hire.pool() }),
    event: (co, planted) => hire.hiredEvent({ ...(planted ? { tenantId: HIRE_IDS[other(co)], company: NAME[other(co)], company_name: NAME[other(co)] } : {}), ...(co === 'A' ? hire.accepted().a : hire.accepted().b).detail }),
    noName: 'throws', readsBefore: 1,
  },
  candidateNotice: queueCase('candidate notice', () => ({ type: 'CANDIDATE_NOTICE', candidate_id: CAND, n: 1, recipientEmail: 'amahle.zulu@candidate.example', subject: 'About your application', text: 'Hi Amahle. We have your application.' })),
  interview: queueCase('interview email', () => interviewMessage()),
  interviewerReminder: queueCase('interviewer reminder', () => ({ type: 'INTERVIEWER_REMINDER', candidateId: CAND, recipientEmail: 'panel.member@people.example', subject: 'Feedback is due', body: 'Hi Sam.\nYour feedback is due today.' })),
  approvedDraft: queueCase('approved draft', () => ({ type: 'DRAFT_EMAIL', candidateId: CAND, recipientEmail: 'amahle.zulu@candidate.example', subject: 'Your interview', body: 'Hi Amahle.\nThank you for coming in.' })),
  template: queueCase('Postmark template email', () => ({ type: 'SLA_BREACH', recipientId: 'sub-recruiter-1', recipientEmail: 'recruiter@people.example', candidateId: CAND, stage: 'INTERVIEW' }), { template: true }),
  firstAdministrator: {
    title: 'first Administrator', fn: 'createCompany', ids: ADMIN_IDS, env: made.fnEnv({ POSTMARK_SENDER_EMAIL: ADDRESS }), now: made.NOW, tables: () => both(adminBase().tables, ADMIN_IDS), cognito: () => adminBase().cognito,
    event: (co, planted) => ({ action: 'send', tenantId: ADMIN_IDS[co], ...(planted ? { tenant_id: ADMIN_IDS[other(co)], company: NAME[other(co)], company_name: NAME[other(co)] } : {}) }),
    noName: 'answers', readsBefore: 0,
  },
  replyAddress: {
    title: 'confirm reply address', fn: 'companyReplyAddress', ids: REPLY_IDS, env: { ...replies.ENV, POSTMARK_SENDER_EMAIL: ADDRESS }, now: replies.NOW, tables: () => both(replies.world().tables, REPLY_IDS),
    event: (co, planted) => replies.eventOf(replies.ROUTE.put, {
      who: co === 'A' ? 'adminA' : 'adminB', body: { address: co === 'A' ? replies.MAIL.one : replies.MAIL.b }, ...(planted ? { query: lies(REPLY_IDS, co), headers: lyingHeaders(REPLY_IDS, co) } : {}),
    }),
    noName: 'answers', readsBefore: 0,
  },
} satisfies Record<string, Case>;
export type CaseKey = keyof typeof CASES;
export const KEYS = Object.keys(CASES) as CaseKey[];
export const caseOf = (k: CaseKey): Case => CASES[k];

/** Runs a case for one company (or an event list) over its own world, or the given tables. */
export function send(k: CaseKey, co: Co, o: Partial<RunOpts> & { planted?: boolean; events?: any[] } = {}): Run {
  const c = caseOf(k);
  const { planted, events, ...rest } = o;
  // The reminder run mails every company, so a run "for" one company holds only that company's person.
  const tables = o.tables ?? (k === 'reminder' ? reminderTables([co]) : c.tables());
  return run(c.fn, events ?? c.event(co, planted), { env: c.env, now: c.now, cognito: c.cognito?.(), ...rest, tables });
}

// ---------------------------------------------------------------- the password code

export const CODE = '583920';
export const CODE_ADDRESS = 'zanele.reset@people-b.example';
export const CODE_SUB = 'sub-nh403-reset-0001';
const KEY_ARN = 'arn:aws:kms:af-south-1:000000000000:key/nh-403';
export const codeEnv = {
  KMS_KEY_ARN: KEY_ARN, ONB24_PII_KEY_ARN: KEY_ARN, POSTMARK_API_TOKEN: 'nh403-fake-token', POSTMARK_SENDER_EMAIL: ADDRESS, TENANTS_TABLE: TENANTS, ENVIRONMENT: 'dev',
};
/** The event Cognito gives its custom email sender. The code arrives encrypted (fake-aws/aws-crypto.mjs). */
export const codeEvent = (o: { sub?: string; email?: string; code?: string; more?: Record<string, unknown> } = {}) => {
  const sub = o.sub ?? CODE_SUB;
  return {
    version: '1', triggerSource: 'CustomEmailSender_ForgotPassword', region: 'af-south-1', userPoolId: 'af-south-1_Nh403Fake', userName: sub, callerContext: { awsSdkVersion: 'x', clientId: 'nh403client' },
    request: {
      type: 'customEmailSenderRequestV1', code: Buffer.from('ONB24-ESDK:' + JSON.stringify({ context: { 'userpool-id': 'af-south-1_Nh403Fake' }, plain: o.code ?? CODE })).toString('base64'),
      userAttributes: { sub, email: o.email ?? CODE_ADDRESS, email_verified: 'true' }, ...(o.more ?? {}),
    },
    response: {},
  };
};
const member = (sub: string, id: string): Row => ({ pk: s(`USER#${sub}`), sk: s(`TENANT#${id}`), tenant_id: s(id), created_at: s('2026-11-16T08:00:00.000Z') });
export const CODE_IDS = { A: due.A, B: due.B };
/** The company list with A and B and the sign-in a member of the given ones. */
export const codeTables = (memberOf: Co[], sub = CODE_SUB): Tables =>
  both({ [TENANTS]: memberOf.map((co) => member(sub, CODE_IDS[co])), [SINK]: [] }, CODE_IDS);
export const sendCode = (o: Partial<RunOpts> & { event?: any } = {}): Run => run('cognitoEmailSender', o.event ?? codeEvent(), { env: codeEnv, tables: codeTables(['B']), ...o });
/** W-388.5 and W-388.6, or W-388.10 with no company. */
export const codeWords = (company: string | null, code = CODE): Required<Words> => {
  const text = `Your code to reset your ${company ? `${company} ` : ''}password is ${code}. It works for 1 hour. If you did not ask for this, ignore this email. Your password has not changed.`;
  return { subject: company ? `Your ${company} code` : 'Your password reset code', text, html: text };
};

// ---------------------------------------------------------------- reading a run

const WRITE = /^(PutItem|UpdateItem|DeleteItem|BatchWriteItem|TransactWriteItems)$/;
export const writes = (r: Run): Call[] => r.calls.filter((c) => c.service === 'dynamodb' && WRITE.test(String(c.op)));
export const noNameLines = (r: Run): string[] => r.logs.filter((l) => l.includes('NO_COMPANY_NAME'));
export const say = (r: Run): string => `${r.errors.filter(Boolean).map((e) => `threw ${e!.name}: ${e!.message.slice(0, 300)}`).join('; ')} answered ${JSON.stringify(r.response ?? null).slice(0, 300)} mails ${r.mails.length} logs ${r.logs.join(' | ').slice(0, 700)}`;

/** The sender name and address of a From value `"name" <address>`; null when it is anything else. */
export function fromParts(from: unknown): { name: string; address: string } | null {
  const m = /^"([^"\\<>\p{Cc}\p{Cf}]+)" <([^<>@\s",]+@[^<>@\s",]+)>$/u.exec(String(from ?? ''));
  return m ? { name: m[1]!, address: m[2]! } : null;
}
/** The words a reader sees in an HTML body (the head left out), on one line. */
export const shown = (html: unknown): string => requests.textOfHtml(String(html ?? '').replace(/<head[\s\S]*?<\/head>/i, ''));
export const oneLine = (text: unknown): string => requests.squeeze(String(text ?? ''));
