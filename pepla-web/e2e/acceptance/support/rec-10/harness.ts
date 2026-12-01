import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * REC-10: runs the real Lambdas, each call in its own fresh Node process (a cold Lambda), against a fake AWS (./fake-aws, copied
 * from CHAT-05's with code added only): DynamoDB over rows as DynamoDB stores them, a Lambda client that runs the real
 * runApprovedAction against the same tables (REC10_FUNCTIONS), EventBridge, Cognito, Secrets Manager and a fake fetch that refuses
 * every call. Bedrock answers only from a script the test wrote (bedrock-scripted.mjs) and records every request body, so a test can
 * read the tool list the model was given. Nothing reaches AWS, an outside host or any AI service.
 *
 * Two companies, A and B, both with Recruitment and Ask Batsi on. All names and addresses are made up. Everything here is data and
 * plumbing; the rules live in rec-10.spec.ts.
 */

export const REPO = join(__dirname, '..', '..', '..', '..', '..');
export const LAMBDA = join(REPO, 'lambda');
export const FAKE_AWS = join(__dirname, 'fake-aws');
export const handlerOf = (name: string) => {
  for (const f of ['index.mjs', 'index.js']) if (existsSync(join(LAMBDA, name, f))) return join(LAMBDA, name, f);
  return join(LAMBDA, name, 'index.mjs');
};

// ------------------------------------------------------------------ stored rows

export type Row = Record<string, Record<string, unknown>>;
export type Tables = Record<string, Row[]>;
type Plain = string | number | boolean | null | undefined | Plain[] | { [k: string]: Plain };

/** A row as DynamoDB stores it, from plain values (maps and lists too). */
export function av(values: Record<string, Plain | Set<string>>): Row {
  const one = (v: Plain | Set<string>): Record<string, unknown> =>
    v instanceof Set ? { SS: [...v] }
      : v === null ? { NULL: true }
        : typeof v === 'string' ? { S: v }
          : typeof v === 'number' ? { N: String(v) }
            : typeof v === 'boolean' ? { BOOL: v }
              : Array.isArray(v) ? { L: v.map(one) }
                : { M: Object.fromEntries(Object.entries(v as Record<string, Plain>).filter(([, x]) => x !== undefined).map(([k, x]) => [k, one(x)])) };
  const out: Row = {};
  for (const [k, v] of Object.entries(values)) if (v !== undefined) out[k] = one(v);
  return out;
}
/** A stored row as plain values. */
export function plain(r: Row | undefined): Record<string, any> {
  const one = (a: any): any => (a === undefined || a === null ? a : 'S' in a ? a.S : 'N' in a ? Number(a.N) : 'BOOL' in a ? a.BOOL : 'NULL' in a ? null : 'SS' in a ? [...a.SS] : 'L' in a ? a.L.map(one) : 'M' in a ? Object.fromEntries(Object.entries(a.M).map(([k, v]) => [k, one(v)])) : a);
  return Object.fromEntries(Object.entries(r ?? {}).map(([k, v]) => [k, one(v)]));
}
export const rowsOf = (t: Tables, name: string) => (t[name] ?? []).map((r) => plain(r));
export function find(t: Tables, name: string, where: Record<string, unknown>): Record<string, any> | undefined {
  return rowsOf(t, name).find((r) => Object.entries(where).every(([k, v]) => r[k] === v));
}

// ------------------------------------------------------------------ the two companies, their people and candidates

export const A = 'ten_aaaaaaaaaaaaaaaaaaaaaaaaaa';
export const B = 'ten_bbbbbbbbbbbbbbbbbbbbbbbbbb';
export const TENANTS = 'naleko-people-dev-tenants';
export const PENDING = 'naleko-pending-actions';
export const STATE = 'talent-flow-state';
export const CONFIG = 'talent-flow-config';
export const ROLES = 'talent-flow-roles';
export const IDEM = 'talent-flow-idempotency-keys';
/** The run Lambda is named by a setting; this name is not the folder name, so a constant in the code fails. */
export const RUN_NAME = 'naleko-run-approved-action-rec10';

/** Made-up people. Each has a sub, a different user_id (the person id the cores use) and a different staff id. */
export const WHO = {
  r1: { sub: 'sub-r1-0001', userId: 'person-a-r1', staff: 'STAFF-A-R1', email: 'thandi.mokoena@bakery-a.example', first: 'Thandi', last: 'Mokoena', c: A, groups: ['hr_staff', 'perm-recruitment'] },
  r2: { sub: 'sub-r2-0002', userId: 'person-a-r2', staff: 'STAFF-A-R2', email: 'pieter.vanwyk@bakery-a.example', first: 'Pieter', last: 'Van Wyk', c: A, groups: ['hr_staff', 'perm-recruitment'] },
  hrA: { sub: 'sub-hr-a-0003', userId: 'person-a-hr', staff: 'STAFF-A-HR', email: 'naledi.khumalo@bakery-a.example', first: 'Naledi', last: 'Khumalo', c: A, groups: ['hr_staff'] },
  hmA: { sub: 'sub-hm-a-0004', userId: 'person-a-hm', staff: 'STAFF-A-HM', email: 'sizwe.ndlovu@bakery-a.example', first: 'Sizwe', last: 'Ndlovu', c: A, groups: ['manager', 'perm-recruitment'] },
  adminA: { sub: 'sub-admin-a-0005', userId: 'person-a-admin', staff: 'STAFF-A-ADM', email: 'zodwa.mthembu@bakery-a.example', first: 'Zodwa', last: 'Mthembu', c: A, groups: ['admin'] },
  empA: { sub: 'sub-emp-a-0006', userId: 'person-a-emp', staff: 'STAFF-A-EMP', email: 'kagiso.molefe@bakery-a.example', first: 'Kagiso', last: 'Molefe', c: A, groups: ['employee'] },
  tfHrA: { sub: 'sub-tfhr-a-0008', userId: 'person-a-tfhr', staff: 'STAFF-A-TFHR', email: 'lerato.tf@bakery-a.example', first: 'Lerato', last: 'Dube', c: A, groups: ['naleko-talentflow-hr'] },
  recB: { sub: 'sub-rec-b-0007', userId: 'person-b-rec', staff: 'STAFF-B-REC', email: 'bongani.sithole@logistics-b.example', first: 'Bongani', last: 'Sithole', c: B, groups: ['hr_staff', 'perm-recruitment'] },
} as const;
export type Who = keyof typeof WHO;

/** The claims of a signed-in person, every claim the helpers read (rule 3 (a)). `extra` adds or overrides claims. */
export function claimsOf(who: Who, extra: Record<string, unknown> = {}): Record<string, unknown> {
  const p = WHO[who];
  return {
    sub: p.sub, user_id: p.userId, 'custom:staff_id': p.staff, email: p.email, email_verified: 'true', given_name: p.first, family_name: p.last,
    token_use: 'id', 'cognito:groups': `[${p.groups.join(' ')}]`, 'custom:isAdmin': 'false', 'custom:roles': '[]', tenant_id: p.c,
    iss: 'https://cognito-idp.af-south-1.amazonaws.com/af-south-1_Rec10Fake', ...extra,
  };
}

const cand = (n: string) => `CAND-${('01REC10' + n).padEnd(26, 'X')}`;
export const C = {
  screen: cand('SCREEN'), // A, Screening (MID): moves to Interview
  interview: cand('INTERVIEW'), // A, Interview (MID), no interview done: Interview to Offer is refused INTERVIEWS_INCOMPLETE
  decide: cand('DECIDE'), // A, Screening (MID): Not hired
  offer: cand('OFFER'), // A, Offer (MID): a draft offer
  b: cand('BCOMPANY'), // B, Screening
};
export const ROLE = { a: 'role-a-baker-0001', b: 'role-b-driver-0001' };
export const NAME = { screen: 'Lerato Dlamini', interview: 'Sipho Khumalo', decide: 'Ayanda Zulu', offer: 'Nomsa Mahlangu', b: 'Bongi Mokoena' };
const ISO = (day: number) => `2026-11-${String(day).padStart(2, '0')}T08:00:00.000Z`;

export function candidate(id: string, name: string, c: string, stage: string, extra: Record<string, Plain> = {}): Row {
  const [first, last] = name.split(' ');
  return av({
    PK: `CANDIDATE#${id}`, SK: 'SAGA', GSI1PK: `TENANT#${c}`, GSI1SK: `SAGA#${ISO(10)}`, candidateId: id, tenant_id: c, firstName: first!, lastName: last!,
    email: `${first}.${last}`.toLowerCase() + '@mail.example', positionTitle: 'Baker', positionLevel: 'MID', role_id: c === A ? ROLE.a : ROLE.b,
    currentStage: stage, stageEnteredAt: ISO(12), status: 'ACTIVE', slaStatus: 'ON_TRACK', hiringManagerId: WHO.hmA.userId, appliedDate: ISO(10), createdAt: ISO(10), ...extra,
  });
}
function role(id: string, c: string, title: string): Row {
  return av({ pk: `TENANT#${c}`, sk: `ROLE#${id}`, role_id: id, tenant_id: c, job_title: title, level: 'MID', status: 'OPEN', hiring_manager_id: WHO.hmA.userId, criteria: [], opened_at: ISO(1), opened_by: WHO.r1.userId });
}
function setting(c: string, type: string, data: Record<string, Plain>): Row {
  return av({ PK: `TENANT#${c}`, SK: `CONFIG#${type}#v1`, GSI1PK: `TENANT#${c}#ACTIVE`, GSI1SK: `CONFIG#${type}`, tenant_id: c, tenantId: c, configType: type, version: 1, isActive: true, data, createdAt: ISO(1) });
}
const LEVELS = ['JUNIOR', 'MID', 'SENIOR'];
const byLevel = (v: Plain) => Object.fromEntries(LEVELS.map((l) => [l, v]));
/** Company A's settings: screening on, interviews required per level, Not hired needs a second person (so a recorded Not hired waits). */
function settingsOf(c: string): Row[] {
  return [
    setting(c, 'STAGE_CONFIG', { screening: true }),
    setting(c, 'INTERVIEW_TYPES', {
      types: [['PHONE_SCREEN', 'Phone Screen'], ['TECHNICAL', 'Technical'], ['BEHAVIORAL', 'Behavioral']].map(([key, label]) => ({ key: key!, label: label!, optional: false })),
      requiredByLevel: { JUNIOR: ['PHONE_SCREEN'], MID: ['PHONE_SCREEN', 'TECHNICAL'], SENIOR: ['PHONE_SCREEN', 'TECHNICAL', 'BEHAVIORAL'] },
    }),
    setting(c, 'REJECTION_RULES', {
      decider: byLevel('HR_ONLY'), reasons: ['NOT_RIGHT_SKILLS', 'NOT_RIGHT_EXPERIENCE', 'CHOSE_ANOTHER', 'WITHDREW', 'SALARY_MISMATCH', 'DID_NOT_ATTEND', 'ROLE_CLOSED', 'OTHER'],
      secondConfirmation: byLevel(true), reviewVoteLevel: null, reviewBelowScore: null,
    }),
  ];
}

/** The seeded world. `modulesA` is company A's module list. */
export function tables(modulesA: string[] = ['onboarding', 'recruitment', 'ask_batsi']): Tables {
  const company = (c: string, name: string, modules: string[]) => av({ pk: `TENANT#${c}`, sk: 'PROFILE', tenant_id: c, name, status: 'ACTIVE', modules: new Set(modules), created_at: ISO(1) });
  const member = (who: Who) => av({ pk: `USER#${WHO[who].sub}`, sk: `TENANT#${WHO[who].c}`, tenant_id: WHO[who].c });
  return {
    [TENANTS]: [company(A, 'Mokoena Bakeries', modulesA), company(B, 'Bontle Logistics', ['onboarding', 'recruitment', 'ask_batsi']), ...(Object.keys(WHO) as Who[]).map(member)],
    [STATE]: [
      candidate(C.screen, NAME.screen, A, 'SCREENING'),
      candidate(C.interview, NAME.interview, A, 'INTERVIEW'),
      candidate(C.decide, NAME.decide, A, 'SCREENING'),
      candidate(C.offer, NAME.offer, A, 'OFFER'),
      candidate(C.b, NAME.b, B, 'SCREENING'),
    ],
    [CONFIG]: [...settingsOf(A), ...settingsOf(B)],
    [ROLES]: [role(ROLE.a, A, 'Baker'), role(ROLE.b, B, 'Driver')],
    [IDEM]: [],
    [PENDING]: [],
    'talent-flow-pending-actions': [],
    'naleko-idempotency-keys': [],
    'ask-batsi-chats': [],
    'naleko-agent-audit': [],
    NalekoAiRateLimit: [],
    'naleko-prompt-cache': [],
    'onboarding-events': [],
    employees: [],
    documents: [],
    'document-verification': [],
  };
}

// ------------------------------------------------------------------ proposal rows

export const inDays = (d: number) => Math.floor(Date.now() / 1000) + Math.round(d * 86400);
export type Proposal = {
  id: string; type: string; params: Record<string, Plain>; candidateId?: string; candidateName?: string; expected?: string; tenant?: string;
  by?: Who | string; status?: string; expires?: number; created?: string; run?: string; approvedBy?: string;
};
/** A Recruitment proposal row as rule 6 names its fields (the ones proposeAction writes). */
export function proposal(p: Proposal): Row {
  const by = p.by === undefined ? WHO.r1.userId : (p.by in WHO ? WHO[p.by as Who].userId : p.by);
  return av({
    actionId: p.id, type: p.type, params: p.params, ...(p.candidateId ? { candidate_id: p.candidateId } : {}), ...(p.candidateName ? { candidate_name: p.candidateName } : {}),
    ...(p.expected ? { expected: p.expected } : {}), tenant_id: p.tenant ?? A, proposed_by_kind: 'BATSI', proposed_by_id: 'ask-batsi', proposed_by_person: by,
    status: p.status ?? 'PENDING_APPROVAL', createdAt: p.created ?? ISO(20), expiresAt: p.expires ?? inDays(14),
    ...(p.run ? { run_status: p.run } : {}), ...(p.approvedBy ? { approved_by: p.approvedBy } : {}),
  });
}
/** An Accept document row as ONB-22 stores it (unchanged by this card). */
export function acceptDocument(id: string, c = A): Row {
  return av({
    actionId: id, type: 'ACCEPT_DOCUMENT', document_id: 'dd000000-0002-4d7e-9a11-aaaaaaaa0002', employee_id: '3f1a7c52-0001-4d7e-9a11-aaaaaaaa0001',
    employee_name: 'Nomsa Dlamini', document_type: 'BANK_CONFIRMATION', check: 'MATCHES', proposed_by_kind: 'AGENT', proposed_by_id: 'default',
    status: 'PENDING_APPROVAL', createdAt: ISO(19), expiresAt: inDays(7), tenant_id: c,
  });
}
export const withRows = (rows: Row[], base: Tables = tables()): Tables => ({ ...base, [PENDING]: [...(base[PENDING] ?? []), ...rows] });

// ------------------------------------------------------------------ settings and runs

export function settings(extra: Record<string, string | undefined> = {}): Record<string, string | undefined> {
  return {
    ENVIRONMENT: 'dev', LEGACY_TENANT_ID: '', AGENT_TENANT_ID: A, EVENT_BUS_NAME: 'naleko-onboarding-rec10', EVENTBRIDGE_BUS_NAME: 'talent-flow-bus-rec10',
    PENDING_ACTIONS_TABLE: PENDING, STATE_TABLE_NAME: STATE, CONFIG_TABLE_NAME: CONFIG, ROLES_TABLE_NAME: ROLES, IDEMPOTENCY_TABLE_NAME: IDEM, TENANTS_TABLE: TENANTS,
    RUN_FUNCTION_NAME: RUN_NAME, REC10_FUNCTIONS: JSON.stringify({ [RUN_NAME]: handlerOf('runApprovedAction') }),
    // nalekoAiChat's own settings (Terraform's names today).
    MODEL_FAST: 'test-model-fast', MODEL_SMART: 'test-model-smart', RATE_LIMIT_TABLE: 'NalekoAiRateLimit', RATE_LIMIT_RPH: '50', AGENT_AUDIT_TABLE: 'naleko-agent-audit',
    PROMPT_CACHE_TABLE: 'naleko-prompt-cache', CHATS_TABLE: 'ask-batsi-chats', AUDIT_TABLE: 'onboarding-events', AGENT_API_BASE_URL: 'https://agent.rec10.example',
    AGENT_API_KEY_SECRET_NAME: 'naleko/agent/api-key', COGNITO_POOL_ID: 'af-south-1_Rec10Fake', UPLOAD_BUCKET: 'rec10-uploads',
    // talentFlowAiChat's table for the three parked tools.
    PENDING_ACTIONS_TABLE_NAME: 'talent-flow-pending-actions',
    ...extra,
  };
}

export type Call = { service: string; op?: string; [k: string]: any };
export type Run = { response?: any; responses?: any[]; error?: { name: string; message: string; stack: string }; calls: Call[]; tables: Tables; answers?: any[]; exports?: string[]; toolMap?: string[]; kinds?: Record<string, string> | null };
export type World = { tables?: Tables; invokeFail?: string; bedrock?: ModelScript; fail?: unknown };
export type ModelScript = { answers?: ({ text: string } | { tool: { name: string; input?: Record<string, unknown> } })[]; intent?: 'SIMPLE' | 'TOOL_REQUIRED' };

/** The global secondary indexes Terraform declares (any table), so a handler that Queries one still runs. */
function terraformIndexes(): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const dir of [join(REPO, 'infra'), join(REPO, 'talent-flow-infra')]) {
    for (const f of readdirSync(dir).filter((n) => n.endsWith('.tf'))) {
      const text = readFileSync(join(dir, f), 'utf8');
      for (const m of text.matchAll(/global_secondary_index\s*\{([^}]*)\}/g)) {
        const name = /name\s*=\s*"([^"]+)"/.exec(m[1]!)?.[1];
        const hash = /hash_key\s*=\s*"([^"]+)"/.exec(m[1]!)?.[1];
        if (name && hash && !out[name]) out[name] = [hash];
      }
    }
  }
  return out;
}
const INDEXES = terraformIndexes();

export function runNode(script: string, args: string[], world: World, files: Record<string, unknown>, env: Record<string, string | undefined>): any {
  const dir = mkdtempSync(join(tmpdir(), 'rec-10-'));
  const worldFile = join(dir, 'world.json');
  writeFileSync(worldFile, JSON.stringify({ indexes: INDEXES, pageSize: 50, cognito: { users: [] }, secrets: {}, ...world, tables: structuredClone(world.tables ?? tables()) }));
  const paths: string[] = [];
  for (const [name, value] of Object.entries(files)) {
    const p = join(dir, name);
    writeFileSync(p, JSON.stringify(value));
    paths.push(p);
  }
  const clean: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) if (v !== undefined) clean[k] = v;
  const out = execFileSync(process.execPath, ['--no-warnings', '--require', join(FAKE_AWS, 'cjs-hook.cjs'), '--import', join(FAKE_AWS, 'register.mjs'), script, ...args, ...paths], {
    cwd: dir, encoding: 'utf8', timeout: 90_000, maxBuffer: 64 * 1024 * 1024,
    env: { PATH: process.env['PATH'] ?? '', REC10_WORLD: worldFile, AWS_REGION: 'af-south-1', AWS_ACCESS_KEY_ID: 'rec10-fake', AWS_SECRET_ACCESS_KEY: 'rec10-fake', POWERTOOLS_DEV: 'false', POWERTOOLS_TRACE_ENABLED: 'false', ...clean },
  });
  const line = out.split('\n').find((l) => l.startsWith('@@REC10@@'));
  if (!line) throw new Error(`the run printed no result:\n${out.slice(-2000)}`);
  return JSON.parse(line.slice('@@REC10@@'.length));
}

export type Ask = { method?: string; route?: string; path: string; pathParameters?: Record<string, string>; body?: unknown; claims?: Record<string, unknown> };
/** An HTTP API (payload 2.0) event of a signed-in person, as API Gateway hands it over. */
export function eventFor(who: Who, a: Ask): any {
  const method = a.method ?? 'GET';
  return {
    version: '2.0', routeKey: `${method} ${a.route ?? a.path}`, rawPath: a.path, rawQueryString: '', headers: { 'content-type': 'application/json' },
    ...(a.pathParameters ? { pathParameters: a.pathParameters } : {}),
    requestContext: {
      http: { method, path: a.path, protocol: 'HTTP/1.1', sourceIp: '198.51.100.44', userAgent: 'rec-10-acceptance' }, routeKey: `${method} ${a.route ?? a.path}`, stage: '$default',
      authorizer: { jwt: { claims: claimsOf(who, a.claims ?? {}), scopes: null } },
    },
    ...(a.body === undefined ? {} : { body: typeof a.body === 'string' ? a.body : JSON.stringify(a.body) }),
    isBase64Encoded: false,
  };
}

export type Opts = World & { env?: Record<string, string | undefined> };
export function callEvent(handler: string, event: unknown, opts: Opts = {}): Run {
  return runNode(join(FAKE_AWS, 'run.mjs'), [handlerOf(handler)], opts, { 'event.json': event }, settings(opts.env));
}
export const call = (handler: string, who: Who, a: Ask, opts: Opts = {}): Run => callEvent(handler, eventFor(who, a), opts);
export function callTogether(handler: string, events: unknown[], opts: Opts = {}): Run {
  return runNode(join(FAKE_AWS, 'run.mjs'), [handlerOf(handler)], opts, { 'event.json': { parallel: events } }, settings(opts.env));
}

// The approve routes, as callers use them.
export const decideEvent = (verb: 'approve' | 'reject', who: Who, id: string, claims: Record<string, unknown> = {}) =>
  eventFor(who, { method: 'POST', path: `/agent/v1/actions/${id}/${verb}`, route: `/agent/v1/actions/{actionId}/${verb}`, pathParameters: { actionId: id }, claims });
export const decide = (verb: 'approve' | 'reject', who: Who, id: string, t: Tables, opts: Opts = {}) => callEvent('approveAgentAction', decideEvent(verb, who, id), { tables: t, ...opts });
export const list = (who: Who, t: Tables) => call('approveAgentAction', who, { path: '/agent/v1/actions', route: '/agent/v1/actions' }, { tables: t });
/** runApprovedAction called directly, as approveAgentAction's invoke does. */
export const runDirect = (payload: unknown, t: Tables, opts: Opts = {}) => callEvent('runApprovedAction', payload, { tables: t, ...opts });
/** Ask Batsi (nalekoAiChat) as `who`, with the model's answers scripted. */
export const chat = (who: Who, script: ModelScript, t: Tables = tables(), claims: Record<string, unknown> = {}) =>
  call('nalekoAiChat', who, { method: 'POST', path: '/agent/v1/ai-chat', route: '/agent/v1/ai-chat', body: { message: 'Help me with the candidates', templateId: 'freeform' }, claims }, { tables: t, bedrock: { intent: 'TOOL_REQUIRED', ...script } });
/** A chat tool resolver in a fresh process (see fake-aws/resolver-run.mjs). */
export function resolve(chatLambda: 'nalekoAiChat' | 'talentFlowAiChat', steps: { inject?: Record<string, 'read' | 'write'>; calls: { tool: string; args?: unknown; context?: unknown }[] }, t: Tables = tables()): Run {
  return runNode(join(FAKE_AWS, 'resolver-run.mjs'), [join(LAMBDA, chatLambda, 'tool-resolver.mjs')], { tables: t }, { 'steps.json': steps }, settings());
}

export const statusOf = (r: Run, i?: number) => Number((i === undefined ? r.response : r.responses?.[i])?.statusCode);
export function bodyOf(r: Run, i?: number): any {
  const res = i === undefined ? r.response : r.responses?.[i];
  try { return JSON.parse(res?.body ?? 'null'); } catch { return res?.body; }
}
export const describe = (r: Run) => (r.error ? `the Lambda threw ${r.error.name}: ${r.error.message.slice(0, 200)}` : `${statusOf(r)} ${String(r.response?.body ?? JSON.stringify(r.response ?? null)).slice(0, 300)}`);

export const WRITE_OPS = ['PutItem', 'UpdateItem', 'DeleteItem', 'BatchWriteItem', 'TransactWriteItems'];
/** The tables a DynamoDB call touched (a transaction names each of its items' tables). */
export function tablesOf(c: Call): string[] {
  if (c.op === 'TransactWriteItems') return (c.input?.TransactItems ?? []).map((i: any) => (i.Put ?? i.Update ?? i.Delete ?? i.ConditionCheck)?.TableName).filter(Boolean);
  if (c.op === 'BatchWriteItem') return Object.keys(c.input?.RequestItems ?? {});
  return [c.table ?? c.input?.TableName].filter(Boolean);
}
export const writesOf = (r: Run) => r.calls.filter((c) => c.service === 'dynamodb' && WRITE_OPS.includes(c.op!));
export const writesTo = (r: Run, table: string) => writesOf(r).filter((c) => tablesOf(c).includes(table));
export const invokesOf = (r: Run) => r.calls.filter((c) => c.service === 'lambda');
export const publishedOf = (r: Run, detailType?: string) => r.calls.filter((c) => c.service === 'events' && (!detailType || c.detailType === detailType));
export const bedrockOf = (r: Run) => r.calls.filter((c) => c.service === 'bedrock');
/** The tool names the model was given on its first answer call. */
export const toolsGiven = (r: Run): string[] | undefined => (bedrockOf(r).find((c) => c.kind === 'answer')?.body?.tools ?? undefined)?.map((t: any) => t.name);
/** The tool results the Lambda sent back to the model (the content of every tool_result block, parsed when JSON). */
export function toolResults(r: Run): any[] {
  const answers = bedrockOf(r).filter((c) => c.kind === 'answer');
  const last = answers[answers.length - 1]?.body?.messages ?? [];
  const out: any[] = [];
  for (const m of last) for (const b of Array.isArray(m.content) ? m.content : []) {
    if (b?.type !== 'tool_result') continue;
    const text = typeof b.content === 'string' ? b.content : Array.isArray(b.content) ? b.content.map((x: any) => x.text ?? '').join('') : JSON.stringify(b.content);
    try { out.push(JSON.parse(text)); } catch { out.push(text); }
  }
  return out;
}
export const pendingOf = (t: Tables) => rowsOf(t, PENDING);
export const stateRow = (t: Tables, pk: string, sk: string) => rowsOf(t, STATE).find((r) => r['PK'] === pk && r['SK'] === sk);
export const sagaOf = (t: Tables, id: string) => stateRow(t, `CANDIDATE#${id}`, 'SAGA');

/** One exported function of a lambda/ module, called in a fresh process (see fake-aws/fn-run.mjs). `rel` is under lambda/. */
export function callFn(rel: string, fn: string, argLists: unknown[][], t: Tables = tables()): Run {
  return runNode(join(FAKE_AWS, 'fn-run.mjs'), [join(LAMBDA, rel)], { tables: t }, { 'steps.json': { fn, calls: argLists } }, settings());
}
/** The ctx a core or proposeAction gets from a signed-in person: { tenantId, personId, event } (rule 3). */
export const ctxOf = (who: Who) => ({ tenantId: WHO[who].c, personId: WHO[who].userId, event: { requestContext: { authorizer: { jwt: { claims: claimsOf(who) } } } } });
