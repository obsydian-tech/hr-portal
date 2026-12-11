import { fileOf } from '../rec-04/world';
import { R } from '../rec-04/roles';
import { K as K09, SUB, interviewRow as interviewRowOf, seedRow, voteRow as voteRowOf, withSetting } from '../rec-09/world';
import {
  A, B, CHAT_ROUTE, H, IV, P, Q, TABLE, WHO, av, eventOf, rowsOf, runHandler, world as worldAskRec02,
  type Opts, type Row, type Run, type Tables,
} from '../ask-rec-02/harness';

/**
 * NH-305 (ASK-REC-03, spec onboarding-cards/specs/NH-305.md): hiring managers ask Batsi about their own candidates. Test support only, no
 * application code. The runs, the fake AWS and the scripted model are ASK-REC-02's (support/ask-rec-02/harness.ts and fake-aws, unchanged,
 * re-exported here). The world is ASK-REC-02's (REC-09's companies A and B, REC-04's roles and people) with the rows below.
 *
 * Who is whose in that world (REC-04, REC-09, ASK-REC-02):
 *   - hmA (sub-hm-a) is the hiring manager of the Fleet controller role and of most candidates (seedRow's default hiring manager):
 *     Q.scored (Interview, a Technical with three votes and a Phone screen with one), Q.waitHr, Q.decided (Not hired), Q.flagged, Q.other ...
 *   - R1 (sub-rec-a) is the hiring manager of Q.overdue and Q.soon, also on the Fleet controller role: another manager's candidates of
 *     hmA's own role and company.
 *   - hm2A (sub-hm2-a) is the hiring manager of the Warehouse supervisor role and K.lateHm2.
 *   - hmB (sub-hm-b) is company B's hiring manager of Q.bScored.
 * Everything here is data and plumbing; the rules live in nh-305.spec.ts.
 */
export * from '../ask-rec-02/harness';
export { SUB };

// ---------------------------------------------------------------- callers

type Caller = { name: string; groups?: string[] | string; sub?: string; company?: 'A' | 'B' | 'D' | null; claims?: Record<string, unknown> };
const c = (name: string, groups: string[] | undefined, sub: string, extra: Partial<Caller> = {}): Caller => ({ name, groups, sub, ...extra });
const staff = (id: string) => ({ claims: { 'custom:staff_id': id } });

/** The person ids of this card's callers. */
export const PERSON = { hm: SUB.hmA, hm2: SUB.hm2A, hmB: SUB.hmB, both: 'sub-nh305-both-a', robotHm: 'sub-nh305-robot-hm-a' };
/** The staff ids this card gives (a hiring manager's person key is the staff id when there is one, else sub: rule 2). */
export const STAFF = { hmTick: 'STAFF-NH305-HMTICK', hrHm: 'STAFF-NH305-HRHM', both: 'STAFF-NH305-BOTH' };

/** The callers of the acceptance criteria. Company A unless it says otherwise. */
export const M = {
  // Hiring managers (rule 1 step 4): a manager who is not a Recruiter.
  hm: c('Hiring manager (manager only, no staff id)', ['manager'], PERSON.hm),
  hmEmp: c('Hiring manager (manager + employee, no staff id)', ['manager', 'employee'], PERSON.hm),
  hmTick: c('Hiring manager (manager + perm-recruitment, staff id)', ['manager', 'perm-recruitment'], PERSON.hm, staff(STAFF.hmTick)),
  hmApprove: c('Hiring manager (manager + perm-approve-offers, no staff id)', ['manager', 'perm-approve-offers'], PERSON.hm),
  hrHm: c('hr_staff + manager, no tick, staff id', ['hr_staff', 'manager'], PERSON.hm, staff(STAFF.hrHm)),
  hrHmNoStaff: c('hr_staff + manager, no tick, no staff id', ['hr_staff', 'manager'], PERSON.hm),
  hm2: c('Another hiring manager of A (manager only)', ['manager'], PERSON.hm2),
  hmB: c('Hiring manager of B (manager only)', ['manager'], PERSON.hmB, { company: 'B' }),
  robotHm: c('Robot hiring manager (manager + e2e-robots)', ['manager', 'e2e-robots'], PERSON.robotHm),
  hmNoCompany: c('Hiring manager with no company on the sign-in', ['manager'], PERSON.hm, { company: null }),
  // Refused today and after (rule 1 step 2).
  employee: c('Employee', ['employee'], 'sub-employee-a', staff('STAFF-NH305-EMP')),
  guest: c('Guest', ['guest'], 'sub-guest-a'),
  adminOnly: c('Admin only', ['admin'], 'sub-admin-a', staff('STAFF-NH305-ADM')),
  itOnly: c('IT only (perm-it)', ['perm-it'], 'sub-it-a'),
  noGroups: c('No groups claim', undefined, 'sub-nogroups-a', staff('STAFF-NH305-NOG')),
  accessToken: c('A manager\'s access token (not an ID token)', ['manager'], PERSON.hm, { claims: { token_use: 'access' } }),
  accessTokenHr: c('An HR Recruiter\'s access token', ['hr_staff', 'perm-recruitment', 'manager'], 'sub-access-hr-a', { claims: { token_use: 'access', 'custom:staff_id': 'STAFF-NH305-ACC' } }),
  // Recruiters and HR (rule 1 step 3, unchanged).
  r1: WHO.r1,
  recruiterManager: c('Recruiter who also holds the manager role', ['hr_staff', 'perm-recruitment', 'manager'], 'sub-recmgr-a', staff('STAFF-NH305-RECMGR')),
  hrNoStaff: c('HR without a staff id, no tick, not a manager', ['hr_staff'], 'sub-hrnostaff-a'),
  recruiterNoStaff: c('Recruiter without a staff id, not a manager', ['hr_staff', 'perm-recruitment'], 'sub-recnostaff-a'),
  hrNoTick: WHO.hrNoTick,
  // One person, two kinds (the same sub and staff id): a Recruiter, and later a hiring manager without HR or the tick.
  bothAsRecruiter: c('One person as a Recruiter', ['hr_staff', 'perm-recruitment'], PERSON.both, staff(STAFF.both)),
  bothAsHm: c('The same person as a hiring manager (manager only)', ['manager'], PERSON.both, staff(STAFF.both)),
} satisfies Record<string, Caller>;
export type MWho = keyof typeof M;

// ---------------------------------------------------------------- this card's rows

/** Interviews of this card (company A unless it says otherwise). */
export const IVX = {
  /** hmA on the panel of R1's candidate Q.overdue, scheduled two hours ago: open, not voted. hmA owes feedback. Panel-only for hmA. */
  owe1: 'iv-nh305-owe1',
  /** hmA and P.p1 on the panel of hm2A's candidate K.lateHm2, scheduled 30 hours ago: open, not voted. Both owe feedback. */
  owe2: 'iv-nh305-owe2',
  /** hmA on the panel of Q.soon (R1's), open, and hmA has voted: owed by nobody. */
  voted: 'iv-nh305-voted',
  /** hmA on the panel of K.fine, already Done (window closed). */
  closed: 'iv-nh305-closed',
  /** Company B: hmB on the panel of Q.bScored, open. hmB owes feedback. */
  bOwe: 'iv-nh305-b-owe',
  /** hm2A (not hmA) on the panel of Q.waitHr (hmA's candidate), open: hm2A owes it, hmA does not. */
  hm2Owe: 'iv-nh305-hm2-owe',
};
/** hm2A's candidate in Interview on hm2A's Warehouse supervisor role, with an interview hmA is not on: neither hmA's nor on hmA's panel. */
export const HM2_ONLY = 'CAND-05NH305HMTWOONLYAAAAA1';
export const IV_HM2_ONLY = 'iv-nh305-hm2-only';
export const K = { lateHm2: K09.lateHm2, fine: K09.fine };
/** A candidate id no row has. */
export const MADE_UP = 'CAND-05NH305MADEUPAAAAAAAA1';
/** The roles of the world: hmA's two (R.fleet, R.accountant), hm2A's two (R.warehouse, R.closed), B's one. */
export { R };

const dueRow = (company: string, person: string, cand: string, iv: string, state: 'OPEN' | 'DONE' = 'OPEN'): Row =>
  av({ PK: `FEEDBACK_DUE#${company}#${person}`, SK: `CANDIDATE#${cand}#INTERVIEW#${iv}`, tenant_id: company, person_id: person, interview_id: iv, candidate_id: cand, state, updated_at: '2026-11-20T08:00:00.000Z', ...(state === 'DONE' ? { done_reason: 'VOTED' } : {}) });

function seeded(): Row[] {
  return [
    seedRow(HM2_ONLY, 'Hmtwo', 'Onlycandidate', 'INTERVIEW', 6, { role: R.warehouse, hm: SUB.hm2A }),
    interviewRowOf({ id: IV_HM2_ONLY, cand: HM2_ONLY, at: H(-20), type: 'TECHNICAL', status: 'COMPLETED', panel: [P.p1, P.p2] }),
    voteRowOf(HM2_ONLY, IV_HM2_ONLY, P.p1), voteRowOf(HM2_ONLY, IV_HM2_ONLY, P.p2),
    interviewRowOf({ id: IVX.hm2Owe, cand: Q.waitHr, at: H(-5), type: 'TECHNICAL', panel: [PERSON.hm2] }),
    dueRow(A, PERSON.hm2, Q.waitHr, IVX.hm2Owe),
    interviewRowOf({ id: IVX.owe1, cand: Q.overdue, at: H(-2), type: 'PHONE_SCREEN', panel: [PERSON.hm] }),
    dueRow(A, PERSON.hm, Q.overdue, IVX.owe1),
    interviewRowOf({ id: IVX.owe2, cand: K.lateHm2, at: H(-30), type: 'TECHNICAL', panel: [PERSON.hm, P.p1] }),
    dueRow(A, PERSON.hm, K.lateHm2, IVX.owe2),
    dueRow(A, P.p1, K.lateHm2, IVX.owe2),
    interviewRowOf({ id: IVX.voted, cand: Q.soon, at: H(-3), type: 'TECHNICAL', panel: [PERSON.hm] }),
    voteRowOf(Q.soon, IVX.voted, PERSON.hm),
    dueRow(A, PERSON.hm, Q.soon, IVX.voted),
    interviewRowOf({ id: IVX.closed, cand: K.fine, at: H(-40), type: 'TECHNICAL', status: 'COMPLETED', panel: [PERSON.hm] }),
    dueRow(A, PERSON.hm, K.fine, IVX.closed),
    // A row of hmA's that is already DONE (never listed), and one hmA row that names company A from company B's key (never listed).
    dueRow(A, PERSON.hm, Q.scored, IV.tech, 'DONE'),
    interviewRowOf({ id: IVX.bOwe, cand: Q.bScored, at: H(-4), type: 'TECHNICAL', panel: [PERSON.hmB], company: B }),
    dueRow(B, PERSON.hmB, Q.bScored, IVX.bOwe),
    // Company B's hiring manager's key holding a row that points at company A's interview (a forged row): the interview is A's, so never listed.
    dueRow(B, PERSON.hmB, Q.overdue, IVX.owe1),
  ];
}

let base: Tables | undefined;
/** ASK-REC-02's world with this card's rows. Each call hands back its own copy. */
export function world(): Tables {
  if (!base) {
    const t = worldAskRec02();
    t[TABLE.state] = [...(t[TABLE.state] ?? []), ...seeded()];
    base = t;
  }
  return structuredClone(base);
}

/** Company A's level deciders (REJECTION_RULES.decider) all set to `decider`. */
export const withDecider = (t: Tables, decider: 'HR_ONLY' | 'HR_OR_HM') =>
  withSetting(t, A, 'REJECTION_RULES', (d: any) => { for (const l of Object.keys(d.decider)) d.decider[l] = decider; return d; });

/** The position level of candidate `id` (its SAGA row's positionLevel): the level whose decider counts for it. */
export const levelOf = (t: Tables, id: string): string =>
  String(rowsOf(t, TABLE.state).find((x) => x['PK'] === `CANDIDATE#${id}` && x['SK'] === 'SAGA')?.['positionLevel'] ?? '');
/** Company A's level deciders set per level: `own` on `level`, `rest` on every other level (lock check round 1, F-3). */
export const withDeciderOn = (t: Tables, level: string, own: 'HR_ONLY' | 'HR_OR_HM', rest: 'HR_ONLY' | 'HR_OR_HM') =>
  withSetting(t, A, 'REJECTION_RULES', (d: any) => { for (const l of Object.keys(d.decider)) d.decider[l] = l === level ? own : rest; d.decider[level] = own; return d; });

/** Every SAGA row of the state table that belongs to company `company`, as { id, hm }. */
export function candidatesIn(t: Tables, company: string): { id: string; hm: string }[] {
  return rowsOf(t, TABLE.state).filter((x) => x['SK'] === 'SAGA' && x['tenant_id'] === company).map((x) => ({ id: String(x['candidateId'] ?? String(x['PK']).replace('CANDIDATE#', '')), hm: String(x['hiringManagerId'] ?? '') }));
}

// ---------------------------------------------------------------- runs as any caller

type Who = MWho | Caller;
const callerOf = (w: Who): Caller => (typeof w === 'string' ? M[w] : w);
export type { Caller };
/** Ask Batsi on a Recruitment page (talentFlowAiChat) as `w`, with the model's answers scripted. */
export function askAs(w: Who, script: { answers?: any[]; intent?: 'SIMPLE' | 'TOOL_REQUIRED' } | undefined, o: Opts & { message?: string; chatId?: string; body?: Record<string, unknown>; headers?: Record<string, string> } = {}): Run {
  const body = o.body ?? { message: o.message ?? 'Which candidates are waiting on me?', templateId: 'freeform', ...(o.chatId ? { chatId: o.chatId } : {}) };
  const event = eventOf(callerOf(w) as any, CHAT_ROUTE, { body });
  if (o.headers) event.headers = { ...(event.headers ?? {}), ...o.headers };
  return runHandler(fileOf('talentFlowAiChat'), event, { ...o, tables: o.tables ?? world(), ...(script ? { bedrock: { intent: 'TOOL_REQUIRED', ...script } } : {}) });
}
/** Ask Batsi on any other HR page (nalekoAiChat) as `w`. */
export function askOnboardingAs(w: Who, o: Opts = {}): Run {
  const body = { message: 'Who still has documents due?', templateId: 'freeform' };
  return runHandler(fileOf('nalekoAiChat'), eventOf(callerOf(w) as any, 'POST /agent/v1/ai-chat', { body }), { ...o, tables: o.tables ?? world(), bedrock: { intent: 'TOOL_REQUIRED', answers: [{ text: 'should never be asked' }] } });
}
/** The chat routes (askBatsiChats) as `w`. */
export const chatsAs = {
  list: (w: Who, t: Tables) => runHandler(fileOf('askBatsiChats'), eventOf(callerOf(w) as any, 'GET /v1/chats'), { tables: t }),
  open: (w: Who, id: string, t: Tables) => runHandler(fileOf('askBatsiChats'), eventOf(callerOf(w) as any, 'GET /v1/chats/{id}', { path: { id } }), { tables: t }),
  delete: (w: Who, id: string, t: Tables) => runHandler(fileOf('askBatsiChats'), eventOf(callerOf(w) as any, 'DELETE /v1/chats/{id}', { path: { id } }), { tables: t }),
  deleteAll: (w: Who, t: Tables) => runHandler(fileOf('askBatsiChats'), eventOf(callerOf(w) as any, 'DELETE /v1/chats'), { tables: t }),
  /** Any chat route as `w`, with a query, headers and path the caller chose (lock check round 1, F-1). */
  forged: (w: Who, route: string, t: Tables, o: { query?: Record<string, string>; headers?: Record<string, string>; path?: Record<string, string> } = {}) => {
    const event = eventOf(callerOf(w) as any, route, { ...(o.query ? { query: o.query } : {}), ...(o.path ? { path: o.path } : {}) });
    if (o.headers) event.headers = { ...(event.headers ?? {}), ...o.headers };
    return runHandler(fileOf('askBatsiChats'), event, { tables: t });
  },
};
/** The screens' own reads as `w`: the candidate list, the roles list, the Flags screen and My tasks' feedback list. */
export const screenAs = {
  candidates: (w: Who, t: Tables, query: Record<string, string> = {}) => runHandler(fileOf('getCandidates'), eventOf(callerOf(w) as any, 'GET /v1/candidates', { query }), { tables: t }),
  roles: (w: Who, t: Tables, query: Record<string, string> = {}) => runHandler(fileOf('manageRoles'), eventOf(callerOf(w) as any, 'GET /v1/roles', { query }), { tables: t }),
  tiles: (w: Who, t: Tables) => runHandler(fileOf('getIntelligenceTiles'), eventOf(callerOf(w) as any, 'GET /v1/intelligence/tiles'), { tables: t }),
  feedbackDue: (w: Who, t: Tables) => runHandler(fileOf('submitVote'), eventOf(callerOf(w) as any, 'GET /v1/feedback-due'), { tables: t }),
};
/** The claims a run's sign-in carries for `w` (as API Gateway hands them over). */
export const claimsOf = (w: Who): Record<string, unknown> => eventOf(callerOf(w) as any, CHAT_ROUTE).requestContext.authorizer.jwt.claims;

/** A chat header row of the chats table, as CHAT-02 stores one (for chats laid down before a run). */
export function chatHeader(company: string, personKey: string, chatId: string, o: { asker?: string; assistant?: string; title?: string; updated?: string } = {}): Row[] {
  const at = o.updated ?? '2026-11-20T08:00:00.000Z';
  const pk = `T#${company}#S#${personKey}`;
  return [
    av({ pk, sk: `CHAT#${chatId}`, chat_id: chatId, title: o.title ?? `Chat ${chatId.slice(-4)}`, created: at, updated: at, message_count: 2, tenant_id: company, staff_id: personKey, ...(o.assistant ? { assistant: o.assistant } : {}), ...(o.asker ? { asker: o.asker } : {}) }),
    av({ pk, sk: `MSG#${chatId}#0001`, chat_id: chatId, role: 'person', text: `Question of ${chatId.slice(-4)}`, at, tenant_id: company }),
    av({ pk, sk: `MSG#${chatId}#0002`, chat_id: chatId, role: 'batsi', text: `Answer of ${chatId.slice(-4)}`, at, tenant_id: company }),
  ];
}
