import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { C } from '../rec-04/callers';
import { authorizerOf, fileOf, settings as settings04 } from '../rec-04/world';
import { httpEvent, type PoolUser } from '../rec-14/lambda-harness';
import { CLOCK } from '../rec-15/world';
import {
  A, B, H, K, NOW, OFFER, P, REC_U, SUB, TABLE, TENANTS, X, av, interviewRow, offerRowOf, plain, pool as pool09, rowsOf, seedRow, voteRow, withNewVersion, withRows,
  world as world09, type Caller, type Row, type Tables,
} from '../rec-09/world';

/**
 * ASK-REC-02 step A (NH-303, spec onboarding-cards/specs/ASK-REC-02.md): runs the real Lambdas, each call in its own fresh Node process (a cold
 * Lambda), against a fake AWS (./fake-aws, copied from ../rec-14/fake-aws with code added only): DynamoDB over rows as DynamoDB stores them,
 * the sign-in pool, a Lambda client that runs the real getIntelligenceTiles handler in the same process (lambda-run.mjs) and a model that
 * answers only from a script the test wrote (bedrock-scripted.mjs) and records every request body. Nothing reaches AWS, an outside host or
 * any AI service. Every run happens at REC-15's fixed clock NOW (Monday 23 Nov 2026, 14:00 in South Africa) unless a test gives another time.
 *
 * The world is REC-09's (companies A and B with the real Standard pack, REC-04's roles and callers, INT-01's panel members p1, p2, p3 with
 * names in the sign-in pool) with this card's rows added below. Everything here is data and plumbing; the rules live in ask-rec-02.spec.ts.
 */
export { A, B, H, K, NOW, OFFER, P, REC_U, SUB, TABLE, TENANTS, X, av, plain, rowsOf, withRows };
export type { Row, Tables };

export const REPO = join(__dirname, '..', '..', '..', '..', '..');
export const LAMBDA = join(REPO, 'lambda');
const FAKE_AWS = join(__dirname, 'fake-aws');

// ---------------------------------------------------------------- planted text no model input may hold

/** Marker text planted in places the chat model must never see. Each is unique, so a hit names its source. */
export const MARK = {
  comment: 'zz-askrec02-vote-comment',
  comment2: 'zz-askrec02-second-comment',
  comment3: 'zz-askrec02-third-comment',
  commentP: 'zz-askrec02-phone-comment',
  reasonNote: 'zz-askrec02-reason-note',
  pendingNote: 'zz-askrec02-pending-note',
  ivNote: 'zz-askrec02-interview-note',
  benefits: 'zz-askrec02-benefits-text',
  approver: 'Zzapprover Askrecname',
  /** The panel member who voted Strong no, and the one who owes feedback (their names in the sign-in pool). */
  voterFirst: 'Zzvoter', voterLast: 'Strongnoname',
  owerFirst: 'Zzower', owerLast: 'Feedbackname',
};
export const VOTER_NAME = `${MARK.voterFirst} ${MARK.voterLast}`;
export const OWER_NAME = `${MARK.owerFirst} ${MARK.owerLast}`;
/** A salary no model input may hold (written without separators, as stored). */
export const SALARY = 987654;

// ---------------------------------------------------------------- callers

const staffOf: Record<string, string> = {};
/** A caller with the staff id claim the chat routes need (`custom:staff_id`), and an optional robot group. */
function who(base: Caller, staff: string, extra: Partial<Caller> = {}): Caller {
  staffOf[base.name + (extra.name ?? '')] = staff;
  const groups = Array.isArray(base.groups) ? [...base.groups, ...(Array.isArray(extra.groups) ? extra.groups : [])] : base.groups;
  return { ...base, ...extra, groups, claims: { ...(base.claims ?? {}), 'custom:staff_id': staff, ...(extra.claims ?? {}) } };
}
/** The callers of the acceptance criteria. R1 and R2 are Recruiters of A; RB is B's Recruiter. */
export const WHO = {
  r1: who(C.recruiter, 'STAFF-ASKREC-R1'),
  r2: who(C.recruiter2, 'STAFF-ASKREC-R2'),
  hrNoTick: who(C.hrNoTick, 'STAFF-ASKREC-HR'),
  hm: who({ name: 'Hiring manager with the tick (manager + perm-recruitment, no hr_staff)', groups: ['manager', 'perm-recruitment'], sub: SUB.hmA }, 'STAFF-ASKREC-HM'),
  admin: who(C.adminOnly, 'STAFF-ASKREC-ADM'),
  robot: who(C.recruiter, 'STAFF-ASKREC-ROBOT', { name: ' (robot, e2e-robots)', groups: ['e2e-robots'], sub: 'sub-robot-rec-a' }),
  robotHrNoTick: who(C.hrNoTick, 'STAFF-ASKREC-ROBOT-HR', { name: ' (robot)', groups: ['e2e-robots'], sub: 'sub-robot-hr-a' }),
  rB: who(C.recruiterB, 'STAFF-ASKREC-RB'),
} satisfies Record<string, Caller>;
export type Who = keyof typeof WHO;
/** The person id the shared cores use for a caller: the user_id claim when there is one, else sub (recruitment-access.mjs callerId). */
export const personOf = (w: Who) => String(WHO[w].claims?.['user_id'] ?? WHO[w].sub);
export const staffIdOf = (w: Who) => String(WHO[w].claims?.['custom:staff_id']);

// ---------------------------------------------------------------- this card's rows

/** The candidates of this card (company A unless it says otherwise). */
export const Q = {
  scored: 'CAND-02ASKR02SCOREDAAAAAAA1', // Interview: a Technical with three votes, a Phone screen with one vote
  waitHr: 'CAND-02ASKR02WAITHRAAAAAAA1', // Screening: a Not hired decision waits on HR (its note planted)
  decided: 'CAND-02ASKR02DECIDEDAAAAAA1', // Not hired (its reason note planted)
  overdue: 'CAND-02ASKR02OVERDUEAAAAAA1', // Applied 30 days, R1 is its hiring manager: OVERDUE and mine
  soon: 'CAND-02ASKR02SOONAAAAAAAAA1', // Applied 19 days, R1 is its hiring manager: DUE_SOON and mine
  other: 'CAND-02ASKR02OTHERAAAAAAAA1', // Applied 30 days, hmA's: overdue, not R1's
  draftC: 'CAND-02ASKR02DRAFTAAAAAAAA1', // Offer: R1's own draft offer
  sentC: 'CAND-02ASKR02SENTAAAAAAAAA1', // Offer: a sent offer that expires this week
  laterC: 'CAND-02ASKR02LATERAAAAAAAA1', // Offer: a sent offer that expires next week
  flagged: 'CAND-02ASKR02FLAGGEDAAAAAA1', // Interview: the flags candidate (Strong no from the voter, feedback owed by the ower)
  bScored: 'CAND-02ASKR02BSCOREDBBBBBB1', // B, Interview, with an interview and votes
};
export const QO = { draft: 'offer-02askr02draft001', sent: 'offer-02askr02sent0001', later: 'offer-02askr02later001', b: 'offer-02askr02bbbbb001' };
export const IV = { tech: 'iv-askr02-tech', phone: 'iv-askr02-phone', flagged: 'iv-askr02-flag', b: 'iv-askr02-b' };
/** The two panel members of the flags candidate (made-up people of A, named in the pool with planted names). */
export const PANEL = { voter: '02a90001-0000-4000-8000-000000000001', ower: '02a90002-0000-4000-8000-000000000002' };

/** A SA ID number, a phone number and a bank account number planted for AC-14 (made up; the ID number has a valid shape only). */
export const NUM = { id: '8001015009087', phone: '082 555 0199', bank: '62012345678' };

const vote = (cand: string, iv: string, voter: string, scores: Record<string, number>, rating: string, comment: string, company = A): Row =>
  av({ ...plain(voteRow(cand, iv, voter, { scores, rating, company })), comment });

function seeded(): Row[] {
  const mine = { hm: SUB.recA };
  return [
    seedRow(Q.scored, 'Scored', 'Candidate', 'INTERVIEW', 6),
    interviewRow({ id: IV.tech, cand: Q.scored, at: H(-50), type: 'TECHNICAL', status: 'COMPLETED', panel: [P.p1, P.p2, P.p3] }),
    interviewRow({ id: IV.phone, cand: Q.scored, at: H(-100), type: 'PHONE_SCREEN', status: 'COMPLETED', panel: [P.p1, P.p2] }),
    vote(Q.scored, IV.tech, P.p1, { technical: 5, communication: 4 }, 'STRONG_YES', MARK.comment),
    vote(Q.scored, IV.tech, P.p2, { technical: 2, communication: 3 }, 'NO', MARK.comment2),
    vote(Q.scored, IV.tech, P.p3, { technical: 4, communication: 4 }, 'YES', MARK.comment3),
    vote(Q.scored, IV.phone, P.p1, { technical: 3, communication: 5 }, 'YES', MARK.commentP),
    seedRow(Q.waitHr, 'Waiting', 'Onhr', 'SCREENING', 3, { extra: { not_hired_pending: { by: SUB.hmA, reason_code: 'NOT_RIGHT_SKILLS', note: MARK.pendingNote, at: H(-20), awaiting: { kind: 'HR' } } } }),
    seedRow(Q.decided, 'Decided', 'Nothired', 'NOT_HIRED', 30, { extra: { reason_code: 'OTHER', reason_note: MARK.reasonNote, not_hired_at: H(-30), stage_before_not_hired: 'SCREENING' } }),
    seedRow(Q.overdue, 'Overdue', 'Mine', 'APPLIED', 30, { ...mine, sla: 'BREACHED' }),
    seedRow(Q.soon, 'Soon', 'Mine', 'APPLIED', 19, { ...mine, sla: 'AT_RISK' }),
    seedRow(Q.other, 'Overdue', 'Notmine', 'APPLIED', 30, { sla: 'BREACHED' }),
    seedRow(Q.draftC, 'Draft', 'Offerperson', 'OFFER', 4),
    seedRow(Q.sentC, 'Sent', 'Thisweek', 'OFFER', 4),
    seedRow(Q.laterC, 'Sent', 'Nextweek', 'OFFER', 4),
    offerWith(QO.draft, Q.draftC, { state: 'DRAFT', expiry: '2026-11-26', drafter: SUB.recA, extra: { approval_history: [{ kind: 'SENT_BACK', by_name: MARK.approver, at: H(-5) }] } }),
    offerWith(QO.sent, Q.sentC, { state: 'SENT', expiry: '2026-11-27', drafter: X.ap1, submittedAt: H(-60), extra: { approval: { approver_name: MARK.approver, at: H(-50), mode: 'SINGLE' } } }),
    offerWith(QO.later, Q.laterC, { state: 'SENT', expiry: '2026-12-02', drafter: X.ap1, submittedAt: H(-60), extra: { approval: { approver_name: MARK.approver, at: H(-50), mode: 'SINGLE' } } }),
    seedRow(Q.flagged, 'Flagged', 'Candidate', 'INTERVIEW', 6),
    interviewRow({ id: IV.flagged, cand: Q.flagged, at: H(-60), type: 'TECHNICAL', status: 'COMPLETED', panel: [PANEL.ower, PANEL.voter] }),
    vote(Q.flagged, IV.flagged, PANEL.voter, { technical: 1, communication: 1 }, 'STRONG_NO', MARK.comment),
    seedRow(Q.bScored, 'Bee', 'Scored', 'INTERVIEW', 6, { company: B, role: 'role-b-0001', hm: SUB.hmB }),
    interviewRow({ id: IV.b, cand: Q.bScored, at: H(-50), type: 'TECHNICAL', status: 'COMPLETED', panel: [P.pB, P.p1], company: B }),
    vote(Q.bScored, IV.b, P.pB, { technical: 4, communication: 4 }, 'YES', MARK.comment, B),
    vote(Q.bScored, IV.b, P.p1, { technical: 2, communication: 2 }, 'NO', MARK.comment2, B),
    offerWith(QO.b, Q.bScored, { company: B, state: 'SENT', expiry: '2026-11-26', drafter: SUB.recB, submittedAt: H(-60) }),
  ];
}
function offerWith(id: string, cand: string, o: { company?: string; state?: string; expiry?: string; drafter?: string; submittedAt?: string; extra?: Record<string, unknown> }): Row {
  const p = plain(offerRowOf(id, cand, o));
  return av({ ...p, salary: SALARY, benefits: MARK.benefits, candidate_name: undefined, role_title: 'Fleet controller', ...(o.extra ?? {}) });
}

/** The sign-in pool: REC-09's people and this card's two panel members, with the planted names. */
export function pool(): PoolUser[] {
  const person = (sub: string, first: string, last: string): PoolUser => ({ username: sub, sub, enabled: true, status: 'CONFIRMED', groups: ['employee'], attributes: { sub, email: `${sub.slice(0, 8)}@mokoena.test`, given_name: first, family_name: last } });
  return [...pool09(), person(PANEL.voter, MARK.voterFirst, MARK.voterLast), person(PANEL.ower, MARK.owerFirst, MARK.owerLast)];
}

let base: Tables | undefined;
/** REC-09's world with this card's rows and the chat tables. Each call hands back its own copy. */
export function world(): Tables {
  if (!base) {
    const t = withRows(world09(), seeded());
    // The two panel members are members of A (names are read only for members).
    t[TENANTS] = [...(t[TENANTS] ?? []), ...Object.values(PANEL).map((s) => av({ pk: `USER#${s}`, sk: `TENANT#${A}`, tenant_id: A, created_at: '2026-11-01T08:00:00.000Z' }))];
    // Each offer carries its candidate's name as REC-05 stores it.
    t[TABLE.state] = (t[TABLE.state] ?? []).map((r) => {
      const p = plain(r);
      if (p['SK'] !== 'OFFER' || p['candidate_name']) return r;
      const saga = rowsOf(t, TABLE.state).find((x) => x['PK'] === `CANDIDATE#${p['candidate_id']}` && x['SK'] === 'SAGA');
      return av({ ...p, candidate_name: saga ? `${saga['firstName']} ${saga['lastName']}` : 'Someone' });
    });
    for (const name of [CHATS, AUDIT_TF, RATE_TF, CACHE_TF, 'naleko-agent-audit', 'NalekoAiRateLimit', 'naleko-prompt-cache', TABLE.dismissals, TABLE.pending, 'naleko-pending-actions', 'onboarding-events']) t[name] ??= [];
    // Both companies have Recruitment and Ask Batsi on (A is the founding company with no modules attribute in REC-04's world).
    base = withModules(withModules(t, A, ['onboarding', 'recruitment', 'ask_batsi']), B, ['onboarding', 'recruitment', 'ask_batsi']);
  }
  return structuredClone(base);
}
export const CHATS = 'ask-batsi-chats';
export const AUDIT_TF = 'talent-flow-agent-audit';
export const RATE_TF = 'talent-flow-ai-rate-limit';
export const CACHE_TF = 'talent-flow-prompt-cache';
export const CACHE_NALEKO = 'naleko-prompt-cache';

/** Company `c`'s modules set to `modules` (the PROFILE row of the company list). */
export function withModules(t: Tables, c: string, modules: string[]): Tables {
  const out = structuredClone(t);
  out[TENANTS] = (out[TENANTS] ?? []).map((r) => (r['pk']?.['S'] === `TENANT#${c}` && r['sk']?.['S'] === 'PROFILE' ? { ...r, modules: { SS: modules } } : r));
  return out;
}
/** The modules company `c` has on, as stored. */
export const modulesOf = (t: Tables, c: string): string[] => {
  const r = (t[TENANTS] ?? []).find((x) => x['pk']?.['S'] === `TENANT#${c}` && x['sk']?.['S'] === 'PROFILE');
  return [...((r?.['modules'] as any)?.SS ?? [])];
};
/** Every flag rule of the Standard pack fires for a candidate in Interview (as REC-09 AC-1 does), so the flags candidate has a tile for each. */
export function withEveryRule(t: Tables): Tables {
  const interviewing = [{ signal: 'CANDIDATE_STAGE', operator: 'equals', value: 'INTERVIEW' }];
  const ids = ['RULE-SLA-002', 'RULE-SLA-001', 'RULE-FEEDBACK-001', 'RULE-MISSED-001', 'RULE-PANEL-001', 'RULE-STRONGNO-001', 'RULE-DECISION-001', 'RULE-APPROVAL-001', 'RULE-OFFER-001', 'RULE-QUIET-001'];
  const rule = (id: string) => ({ id, name: id, enabled: true, severity: 'MEDIUM', targetRoles: ['HR_RECRUITMENT'], conditions: interviewing, action: { type: 'NOTIFY', cooldown: 24 } });
  return withNewVersion(t, A, 'INTELLIGENCE_RULES', () => ({ rules: ids.map(rule) })).t;
}
/** R1 dismissed the flag `ruleId` of candidate `cand` (the dismissals table, as the dismiss route stores it). */
export function withDismissed(t: Tables, w: Who, cand: string, ruleId: string): Tables {
  const out = structuredClone(t);
  const key = `${cand}#${ruleId}`;
  out[TABLE.dismissals] = [...(out[TABLE.dismissals] ?? []), av({ PK: `USER#${personOf(w)}`, SK: `TILEDISMISS#${key}`, action: 'DISMISS', snapshotSignature: key, tenant_id: WHO[w].company === 'B' ? B : A, createdAt: H(-1) })];
  return out;
}

// ---------------------------------------------------------------- runs

function terraformIndexes(): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const dir of [join(REPO, 'infra'), join(REPO, 'talent-flow-infra')]) {
    for (const f of readdirSync(dir).filter((n) => n.endsWith('.tf'))) {
      const text = readFileSync(join(dir, f), 'utf8');
      for (const m of text.matchAll(/global_secondary_index\s*\{([^}]*)\}/g)) {
        const name = /name\s*=\s*"([^"]+)"/.exec(m[1]!)?.[1];
        const hash = /hash_key\s*=\s*"([^"]+)"/.exec(m[1]!)?.[1];
        const range = /range_key\s*=\s*"([^"]+)"/.exec(m[1]!)?.[1];
        if (name && hash) out[name] = range ? [hash, range] : [hash];
      }
    }
  }
  return out;
}
const INDEXES = terraformIndexes();

/** The tiles Lambda's real function name (talent-flow-get-intelligence-tiles.tf). */
export const TILES_FUNCTION = 'getIntelligenceTiles';
/**
 * The settings the Recruitment assistant gets in Terraform that name the tiles Lambda (any variable of aws_lambda_function.ai_chat whose
 * value refers to aws_lambda_function.get_intelligence_tiles), each set to the function's real name, as Terraform would.
 */
export function tilesSettings(): Record<string, string> {
  const text = readdirSync(join(REPO, 'talent-flow-infra')).filter((f) => f.endsWith('.tf')).map((f) => readFileSync(join(REPO, 'talent-flow-infra', f), 'utf8')).join('\n');
  const at = text.search(/resource\s+"aws_lambda_function"\s+"ai_chat"\s*\{/);
  if (at < 0) return {};
  const block = text.slice(at, at + 6000);
  const vars = /variables\s*=\s*\{([\s\S]*?)\n\s*\}/.exec(block)?.[1] ?? '';
  const out: Record<string, string> = {};
  for (const m of vars.matchAll(/^\s*([A-Z0-9_]+)\s*=\s*(.+)$/gm)) if (/aws_lambda_function\.get_intelligence_tiles\b/.test(m[2]!)) out[m[1]!] = TILES_FUNCTION;
  return out;
}

/** The settings every run gets: REC-04's, the chat Lambdas' own (Terraform's names) and the tiles Lambda's name. */
export function settings(extra: Record<string, string | undefined> = {}): Record<string, string | undefined> {
  return {
    ...settings04({ ROLES_TABLE_NAME: 'talent-flow-roles' }),
    // talentFlowAiChat (talent-flow-lambdas.tf)
    CHATS_TABLE: CHATS, AGENT_AUDIT_TABLE_NAME: AUDIT_TF, RATE_LIMIT_TABLE_NAME: RATE_TF, PROMPT_CACHE_TABLE_NAME: CACHE_TF, RATE_LIMIT_RPH: '50',
    BEDROCK_MODEL_FAST: 'test-model-fast', BEDROCK_MODEL_SMART: 'test-model-smart',
    // nalekoAiChat (infra/)
    MODEL_FAST: 'test-model-fast', MODEL_SMART: 'test-model-smart', RATE_LIMIT_TABLE: 'NalekoAiRateLimit', AGENT_AUDIT_TABLE: 'naleko-agent-audit', PROMPT_CACHE_TABLE: CACHE_NALEKO,
    AUDIT_TABLE: 'onboarding-events', AGENT_API_BASE_URL: 'https://agent.askrec02.example', UPLOAD_BUCKET: 'askrec02-uploads',
    ...tilesSettings(),
    ASKREC02_FUNCTIONS: JSON.stringify({ [TILES_FUNCTION]: fileOf('getIntelligenceTiles') }),
    ...extra,
  };
}

export type Call = { service: string; op?: string; [k: string]: any };
export type Run = { response?: any; error?: { name: string; message: string; stack: string }; calls: Call[]; tables: Tables };
export type ModelScript = { answers?: ({ text: string } | { tool: { name: string; input?: Record<string, unknown> } } | { tools: { name: string; input?: Record<string, unknown> }[] })[]; intent?: 'SIMPLE' | 'TOOL_REQUIRED' };
export type Opts = { tables?: Tables; now?: string; env?: Record<string, string | undefined>; bedrock?: ModelScript; pool?: PoolUser[]; fail?: unknown; invokeFail?: string; /** Child lock nh-570: a Query with no Limit answers this many key matches a page (fake-aws world.queryPageSize). */ queryPageSize?: number };

export function runHandler(handler: string, event: unknown, o: Opts = {}): Run {
  const dir = mkdtempSync(join(tmpdir(), 'ask-rec-02-'));
  const worldFile = join(dir, 'world.json');
  const eventFile = join(dir, 'event.json');
  writeFileSync(worldFile, JSON.stringify({
    indexes: INDEXES, pageSize: 50, tables: structuredClone(o.tables ?? world()), secrets: { 'talent-flow/agent/api-key': { AWSCURRENT: 'askrec02-agent-key' } }, cognito: { users: o.pool ?? pool() },
    ...(o.bedrock ? { bedrock: structuredClone(o.bedrock) } : {}), ...(o.fail ? { fail: o.fail } : {}), ...(o.invokeFail ? { invokeFail: o.invokeFail } : {}), ...(o.queryPageSize ? { queryPageSize: o.queryPageSize } : {}),
  }));
  writeFileSync(eventFile, JSON.stringify(event));
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries({ ...settings(o.env) })) if (v !== undefined) env[k] = v;
  const out = execFileSync(process.execPath, ['--no-warnings', '--require', join(FAKE_AWS, 'cjs-hook.cjs'), '--import', join(FAKE_AWS, 'register.mjs'), `--import=${pathToFileURL(CLOCK).href}`, join(FAKE_AWS, 'run.mjs'), handler, eventFile], {
    cwd: dir, encoding: 'utf8', timeout: 90_000, maxBuffer: 64 * 1024 * 1024,
    env: { PATH: process.env['PATH'] ?? '', TEN03_WORLD: worldFile, AWS_REGION: 'af-south-1', AWS_ACCESS_KEY_ID: 'askrec02-fake', AWS_SECRET_ACCESS_KEY: 'askrec02-fake', POWERTOOLS_DEV: 'false', POWERTOOLS_TRACE_ENABLED: 'false', REC15_NOW: o.now ?? NOW, ...env },
  });
  const line = out.split('\n').find((l) => l.startsWith('@@TEN03@@'));
  if (!line) throw new Error(`the run printed no result:\n${out.slice(-2000)}`);
  return JSON.parse(line.slice('@@TEN03@@'.length));
}

export const CHAT_ROUTE = 'POST /agent/v1/talentflow/chat';
export const ONBOARDING_ROUTE = 'POST /agent/v1/ai-chat';
/** An HTTP API event of `w` for `route` (the routeKey and path as API Gateway hands them over). */
export function eventOf(w: Who | Caller, route: string, a: { body?: unknown; path?: Record<string, string>; query?: Record<string, string>; claims?: Record<string, unknown> } = {}): any {
  const caller = typeof w === 'string' ? WHO[w] : w;
  const e = httpEvent({ authorizer: authorizerOf(caller, a.claims ?? {}), path: a.path, query: a.query, body: a.body });
  const [method, rawPath] = route.split(' ');
  e.routeKey = route;
  e.rawPath = rawPath;
  e.requestContext.http.method = method;
  e.requestContext.http.path = rawPath;
  e.requestContext.routeKey = route;
  return e;
}
export const QUESTION = 'Which candidates need my attention today?';
/** Ask Batsi on a Recruitment page (talentFlowAiChat) as `w`, with the model's answers scripted. */
export function ask(w: Who | Caller, script: ModelScript | undefined, o: Opts & { message?: string; chatId?: string } = {}): Run {
  const body = { message: o.message ?? QUESTION, templateId: 'freeform', ...(o.chatId ? { chatId: o.chatId } : {}) };
  return runHandler(fileOf('talentFlowAiChat'), eventOf(w, CHAT_ROUTE, { body }), { ...o, ...(script ? { bedrock: { intent: 'TOOL_REQUIRED', ...script } } : {}) });
}
/** Ask Batsi on any other HR page (nalekoAiChat) as `w`. */
export function askOnboarding(w: Who | Caller, script: ModelScript | undefined, o: Opts & { message?: string; chatId?: string } = {}): Run {
  const body = { message: o.message ?? 'Who still has documents due?', templateId: 'freeform', ...(o.chatId ? { chatId: o.chatId } : {}) };
  return runHandler(fileOf('nalekoAiChat'), eventOf(w, ONBOARDING_ROUTE, { body }), { ...o, ...(script ? { bedrock: { intent: 'TOOL_REQUIRED', ...script } } : {}) });
}
/** GET /v1/chats as `w` (askBatsiChats). */
export const chatList = (w: Who, t: Tables) => runHandler(fileOf('askBatsiChats'), eventOf(w, 'GET /v1/chats'), { tables: t });
/** GET /v1/chats/{id} as `w`. */
export const chatRead = (w: Who, id: string, t: Tables) => runHandler(fileOf('askBatsiChats'), eventOf(w, 'GET /v1/chats/{id}', { path: { id } }), { tables: t });
/** GET /v1/intelligence/tiles as `w` (the Flags screen's own read). */
export const tilesOf = (w: Who, t: Tables, o: Opts = {}) => runHandler(fileOf('getIntelligenceTiles'), eventOf(w, 'GET /v1/intelligence/tiles'), { ...o, tables: t });
/** GET /v1/candidates as `w` (the candidate list screen's read). */
export const candidatesOf = (w: Who, t: Tables, query: Record<string, string> = {}) => runHandler(fileOf('getCandidates'), eventOf(w, 'GET /v1/candidates', { query }), { tables: t });
/** GET /v1/roles as `w` (the Roles screen's read). */
export const rolesOf = (w: Who, t: Tables, query: Record<string, string> = {}) => runHandler(fileOf('manageRoles'), eventOf(w, 'GET /v1/roles', { query }), { tables: t });
/** GET /v1/candidates/{id}/scores as `w` (the scores the screen shows, submitVote/rec07.mjs sheet). */
export const scoresOf = (w: Who, cand: string, t: Tables) => runHandler(fileOf('submitVote'), eventOf(w, 'GET /v1/candidates/{id}/scores', { path: { id: cand } }), { tables: t });
/** GET /v1/offers as `w`. */
export const offersOf = (w: Who, t: Tables) => runHandler(fileOf('manageOffers'), eventOf(w, 'GET /v1/offers'), { tables: t });

/** Runs REC-09's rule engine once on these candidates (a stream event with each candidate's row), so the snapshots and flags exist. */
export function evaluate(t: Tables, ids: string[], o: Opts = {}): Run {
  const rows = ids.map((id) => (t[TABLE.state] ?? []).find((r) => r['PK']?.['S'] === `CANDIDATE#${id}` && r['SK']?.['S'] === 'SAGA')).filter(Boolean) as Row[];
  return runHandler(fileOf('evaluateIntelligenceRules'), { Records: rows.map((r, i) => ({ eventID: `askrec02-${i}`, eventName: 'MODIFY', dynamodb: { NewImage: r } })) }, { ...o, tables: t });
}

// ---------------------------------------------------------------- reading a run

export const statusOf = (r: Run) => Number(r.response?.statusCode);
export function bodyOf(r: Run): any {
  try { return JSON.parse(r.response?.body ?? 'null'); } catch { return r.response?.body; }
}
export const say = (r: Run) => (r.error ? `the Lambda threw ${r.error.name}: ${r.error.message.slice(0, 300)}` : `${statusOf(r)} ${String(r.response?.body ?? '').slice(0, 400)}`);
export const WRITE_OPS = ['PutItem', 'UpdateItem', 'DeleteItem', 'BatchWriteItem', 'TransactWriteItems'];
export function tablesOf(c: Call): string[] {
  if (c.op === 'TransactWriteItems') return (c.input?.TransactItems ?? []).map((i: any) => (i.Put ?? i.Update ?? i.Delete ?? i.ConditionCheck)?.TableName).filter(Boolean);
  if (c.op === 'BatchWriteItem') return Object.keys(c.input?.RequestItems ?? {});
  if (c.op === 'BatchGetItem') return Object.keys(c.input?.RequestItems ?? {});
  return [c.table ?? c.input?.TableName].filter(Boolean);
}
export const dynamoOf = (r: Run) => r.calls.filter((c) => c.service === 'dynamodb');
export const writesOf = (r: Run) => dynamoOf(r).filter((c) => WRITE_OPS.includes(c.op!));
export const writesTo = (r: Run, table: string) => writesOf(r).filter((c) => tablesOf(c).includes(table));
export const readsOf = (r: Run, table: string) => dynamoOf(r).filter((c) => !WRITE_OPS.includes(c.op!) && tablesOf(c).includes(table));
export const bedrockOf = (r: Run) => r.calls.filter((c) => c.service === 'bedrock');
/** The model's answer calls (the ones given tools). */
export const answersOf = (r: Run) => bedrockOf(r).filter((c) => c.kind === 'answer');
/** Everything every model call was sent (instructions, tools, history, question and tool results), as one text. */
export const modelInput = (r: Run) => JSON.stringify(bedrockOf(r).map((c) => c.body ?? null));
/** The tool names the model was offered on its first answer call. */
export const toolsGiven = (r: Run): string[] | undefined => (answersOf(r)[0]?.body?.tools as any[] | undefined)?.map((t) => t.name);
/** The tool definitions the model was offered on its first answer call. */
export const toolDefs = (r: Run): any[] => (answersOf(r)[0]?.body?.tools as any[] | undefined) ?? [];
/** The instructions (system) text of the first answer call. */
export function systemOf(r: Run): string {
  const s = answersOf(r)[0]?.body?.system;
  return typeof s === 'string' ? s : Array.isArray(s) ? s.map((b: any) => b?.text ?? '').join('\n') : '';
}
/** The user part of each answer call's last person turn that is text (the question turn). */
export function questionTurns(r: Run): string[] {
  return answersOf(r).map((c) => {
    const msgs = (c.body?.messages ?? []) as any[];
    const q = [...msgs].reverse().find((m) => m.role === 'user' && (typeof m.content === 'string' || (Array.isArray(m.content) && m.content.some((b: any) => b?.type === 'text'))));
    return typeof q?.content === 'string' ? q.content : (q?.content ?? []).filter((b: any) => b?.type === 'text').map((b: any) => b.text).join('');
  });
}
/** Every tool result the model was sent, by tool name, in order (parsed when JSON). From the last answer call's messages. */
export function toolResults(r: Run): { name: string; result: any; text: string; isError: boolean }[] {
  const answers = answersOf(r);
  const msgs = (answers[answers.length - 1]?.body?.messages ?? []) as any[];
  const names = new Map<string, string>();
  for (const m of msgs) for (const b of Array.isArray(m.content) ? m.content : []) if (b?.type === 'tool_use') names.set(b.id, b.name);
  const out: { name: string; result: any; text: string; isError: boolean }[] = [];
  for (const m of msgs) for (const b of Array.isArray(m.content) ? m.content : []) {
    if (b?.type !== 'tool_result') continue;
    const text = typeof b.content === 'string' ? b.content : Array.isArray(b.content) ? b.content.map((x: any) => x.text ?? '').join('') : JSON.stringify(b.content);
    let result: any;
    try { result = JSON.parse(text); } catch { result = text; }
    out.push({ name: names.get(b.tool_use_id) ?? '?', result, text, isError: b.is_error === true });
  }
  return out;
}
export const resultOf = (r: Run, name: string) => toolResults(r).filter((x) => x.name === name).map((x) => x.result);
/** Every key anywhere in a value (nested), for "never this field" checks. */
export function keysIn(v: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(v)) v.forEach((x) => keysIn(x, out));
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { out.add(k); keysIn(x, out); }
  return out;
}
/** The stored chats after a run (every row of ask-batsi-chats, plain). */
export const chatRows = (t: Tables) => rowsOf(t, CHATS);
export const auditRows = (t: Tables) => rowsOf(t, AUDIT_TF);
/** The headers of the stored chats. */
export const headers = (t: Tables) => chatRows(t).filter((x) => String(x['sk']).startsWith('CHAT#'));
