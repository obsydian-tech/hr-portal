import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * NH-255 (REC-02 before prod: keep the Not hired note away from the AI assistant and from panel members). Red.
 * Spec: /mnt/project-files/onboarding-cards/specs/NH-255.md (spec check round 2 passed, 2 Dec 2026).
 *
 * The world, the people and the runner of nh-255.spec.ts. Every call runs the real code in its own fresh Node process (a cold
 * Lambda) against a fake AWS (./fake-aws, copied from ../chat-02/fake-aws with code added only): DynamoDB over rows as DynamoDB
 * stores them, a Cognito pool for people's names, and a model that answers only from a script the test wrote (every request
 * body is recorded). A model call with no script is refused. Nothing reaches AWS, Bedrock or any AI service.
 *
 * Companies A and B. All names and addresses are made up. Everything here is data and plumbing; the rules live in nh-255.spec.ts.
 */

export const REPO = join(__dirname, '..', '..', '..', '..', '..');
export const LAMBDA = join(REPO, 'lambda');
const FAKE_AWS = join(__dirname, 'fake-aws');

export const TOOLS_FILE = join(LAMBDA, 'talentFlowAiChat', 'tool-resolver.mjs');
export const CHAT_HANDLER = join(LAMBDA, 'talentFlowAiChat', 'index.mjs');
export const fileOf = (name: string) => {
  for (const f of ['index.js', 'index.mjs']) if (existsSync(join(LAMBDA, name, f))) return join(LAMBDA, name, f);
  throw new Error(`no handler file for ${name}`);
};

// ------------------------------------------------------------------ rows

export type Row = Record<string, Record<string, unknown>>;
export type Tables = Record<string, Row[]>;
type Plain = string | number | boolean | null | undefined | Plain[] | { [k: string]: Plain };

/** A row as DynamoDB stores it, from plain values (maps and lists too). A Set of strings becomes a string set. */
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
/** A stored row as plain values (a string set comes back as a sorted list). */
export function plain(r: Row | undefined): Record<string, any> {
  const un = (v: any): any => ('S' in v ? v.S : 'N' in v ? Number(v.N) : 'BOOL' in v ? v.BOOL : 'NULL' in v ? null : 'SS' in v ? [...v.SS].sort() : 'L' in v ? v.L.map(un) : 'M' in v ? Object.fromEntries(Object.entries(v.M).map(([k, x]) => [k, un(x)])) : v);
  return Object.fromEntries(Object.entries(r ?? {}).map(([k, v]) => [k, un(v)]));
}
export const rowsOf = (t: Tables, table: string) => (t[table] ?? []).map(plain);

// ------------------------------------------------------------------ companies and tables

export const A = 'ten_aaaaaaaaaaaaaaaaaaaaaaaaaa';
export const B = 'ten_bbbbbbbbbbbbbbbbbbbbbbbbbb';
export const TENANTS = 'naleko-people-dev-tenants';
export const STATE = 'talent-flow-state';
export const CONFIG = 'talent-flow-config';
export const EVENTS = 'talent-flow-events';
export const ROLES = 'talent-flow-roles';
export const CHATS = 'ask-batsi-chats';
export const TF_AUDIT = 'talent-flow-agent-audit';
export const RATE = 'talent-flow-ai-rate-limit';
export const CACHE = 'talent-flow-prompt-cache';
export const PENDING = 'talent-flow-pending-actions';
export const POOL = 'af-south-1_Nh255Fake';

/** The free-text notes. None may reach the assistant, the browser through it, its audit row, or a panel member. */
export const MARK = { a: 'NH255-NOTE-MARKER-A', pending: 'NH255-PENDING-MARKER-A', b: 'NH255-NOTE-MARKER-B' } as const;
export const MARKS = [MARK.a, MARK.pending, MARK.b];

/** People. Ids are in sign-in form (a UUID), so the history can look their names up, as it does for real people. */
const P = (c: string, sub: string, staff: string, groups: string[], first: string, last: string) => ({ c, sub, staff, groups, first, last, name: `${first} ${last}` });
export const WHO = {
  /** Company A's Recruiter: decided N's Not hired. */
  recA: P(A, '5a1e0001-0000-4a55-8255-00000000a001', 'STAFF-A-REC', ['hr_staff', 'perm-recruitment'], 'Thandi', 'Mokoena'),
  /** The hiring manager of N, P and O: confirmed N's Not hired, and moved N from Screening to Interview. */
  hmA: P(A, '5a1e0002-0000-4a55-8255-00000000a002', 'STAFF-A-HM', ['manager', 'perm-recruitment'], 'Sizwe', 'Ndlovu'),
  /** On the interview panel of N and of P. */
  panelA: P(A, '5a1e0003-0000-4a55-8255-00000000a003', 'STAFF-A-PANEL', ['employee'], 'Kagiso', 'Molefe'),
  /** An employee of A on no panel. */
  empA: P(A, '5a1e0004-0000-4a55-8255-00000000a004', 'STAFF-A-EMP', ['employee'], 'Lindiwe', 'Zulu'),
  /** Company B's Recruiter. */
  recB: P(B, '5b1e0001-0000-4b55-8255-00000000b001', 'STAFF-B-REC', ['hr_staff', 'perm-recruitment'], 'Bongani', 'Sithole'),
} as const;
export type Who = keyof typeof WHO;

export const CAND = {
  n: 'CAND-01NH255NOTHIREDAAAAAA01',
  p: 'CAND-01NH255PENDINGAAAAAAA02',
  o: 'CAND-01NH255OPENAAAAAAAAAA03',
  nb: 'CAND-01NH255NOTHIREDBBBBBB01',
  unknown: 'CAND-01NH255DOESNOTEXIST0099',
} as const;
export const IV = { n: 'iv-nh255-n-0001', p: 'iv-nh255-p-0001', nb: 'iv-nh255-nb-0001' } as const;
export const REASON_CODE = 'NOT_RIGHT_SKILLS';
/** An ordinary move's free-text reason (REC-03 hides it from a panel member already; here it only proves the move row is read). */
export const MOVE_REASON = 'NH255 ordinary move: strong phone screen';

const T0 = '2026-11-20T08:00:00.000Z';
const company = (c: string) => ({ tenant_id: c, tenantId: c });

export function saga(id: string, c: string, first: string, last: string, stage: string, extra: Record<string, Plain> = {}): Row {
  return av({
    PK: `CANDIDATE#${id}`, SK: 'SAGA', GSI1PK: `TENANT#${c}`, GSI1SK: `SAGA#${T0}#${id}`, candidateId: id, ...company(c),
    firstName: first, lastName: last, email: `${first}.${last}`.toLowerCase() + '@mail.example', positionTitle: 'Baker', positionLevel: 'MID',
    department: 'Operations', currentStage: stage, stageEnteredAt: T0, status: 'ACTIVE', slaStatus: 'ON_TRACK', configVersion: '1',
    hiringManagerId: c === A ? WHO.hmA.sub : WHO.recB.sub, appliedDate: '2026-11-10T08:00:00.000Z', createdAt: '2026-11-10T08:00:00.000Z', ...extra,
  });
}
/** A Not hired candidate, as REC-02's complete() leaves the row. */
function notHired(id: string, c: string, first: string, last: string, note: string, by: string, confirmedBy: string): Row {
  return saga(id, c, first, last, 'NOT_HIRED', {
    stage_before_not_hired: 'INTERVIEW', not_hired_at: '2026-11-25T09:00:00.000Z', reason_code: REASON_CODE, reason_note: note,
    decided_by: by, decided_by_kind: 'PERSON', confirmed_by: confirmedBy, stageEnteredAt: '2026-11-25T09:00:00.000Z',
  });
}
function interview(cand: string, iv: string, c: string, panel: string[], status = 'COMPLETED'): Row {
  return av({
    PK: `CANDIDATE#${cand}`, SK: `INTERVIEW#${iv}`, interviewId: iv, candidateId: cand, ...company(c), interviewType: 'TECHNICAL', status,
    scheduledAt: '2026-11-22T09:00:00.000Z', votesRequired: 1, panelMemberIds: panel, createdAt: '2026-11-21T08:00:00.000Z',
  });
}
/** An ordinary move as REC-03's moveCandidate writes it (new field names). */
function move(cand: string, c: string, at: string, from: string, to: string, by: string): Row {
  return av({ PK: `CANDIDATE#${cand}`, SK: `STAGE#${at}#${to}`, candidateId: cand, ...company(c), from, to, reason: MOVE_REASON, by, by_kind: 'PERSON', at, recordType: 'STAGE_HISTORY' });
}
/** The move to Not hired as REC-02's writeHistory writes it (old field names, reason_code, no free text). */
function notHiredMove(cand: string, c: string, at: string, by: string): Row {
  return av({
    PK: `CANDIDATE#${cand}`, SK: `STAGE#${at}#nh255a`, candidateId: cand, ...company(c), fromStage: 'INTERVIEW', toStage: 'NOT_HIRED', actor: by,
    timestamp: at, recordType: 'STAGE_HISTORY', createdAt: at, reason_code: REASON_CODE,
  });
}
/** An events-table row of type CandidateNotHired, carrying the decider as actor and detail.by (as the event is published). */
function notHiredEvent(cand: string, c: string, at: string, by: string): Row {
  return av({
    PK: `CANDIDATE#${cand}`, SK: `EVENT#${at}#ev-${cand}-nh`, eventId: `ev-${cand}-nh`, eventType: 'CandidateNotHired', source: 'talent-flow.workflow',
    candidateId: cand, ...company(c), actor: by, timestamp: at, detail: JSON.stringify({ tenant_id: c, candidate_id: cand, role_id: null, by, at }),
  });
}
function createdEvent(cand: string, c: string): Row {
  return av({
    PK: `CANDIDATE#${cand}`, SK: `EVENT#2026-11-10T08:00:00.000Z#ev-${cand}-created`, eventId: `ev-${cand}-created`, eventType: 'CandidateCreated',
    source: 'talentflow', candidateId: cand, ...company(c), actor: 'SYSTEM', timestamp: '2026-11-10T08:00:00.000Z', detail: JSON.stringify({ stage: 'APPLIED' }),
  });
}

export const AT = { screenToInterview: '2026-11-21T08:00:00.000Z', notHired: '2026-11-25T09:00:00.000Z' } as const;

/** The seeded candidate rows (the SAGA rows), as stored. */
export function sagaRows(): Record<'n' | 'p' | 'o' | 'nb', Row> {
  return {
    n: notHired(CAND.n, A, 'Ayanda', 'Khumalo', MARK.a, WHO.recA.sub, WHO.hmA.sub),
    p: saga(CAND.p, A, 'Nomsa', 'Mahlangu', 'INTERVIEW', {
      not_hired_pending: { by: WHO.recA.sub, reason_code: REASON_CODE, at: '2026-11-26T09:00:00.000Z', awaiting: { kind: 'HIRING_MANAGER', personId: WHO.hmA.sub }, note: MARK.pending },
    }),
    o: saga(CAND.o, A, 'Sipho', 'Dlamini', 'APPLIED'),
    nb: notHired(CAND.nb, B, 'Bongi', 'Mokoena', MARK.b, WHO.recB.sub, WHO.recB.sub),
  };
}

const LEVELS = ['JUNIOR', 'MID', 'SENIOR'];
function setting(c: string, type: string, data: Record<string, Plain>): Row {
  return av({ PK: `TENANT#${c}`, SK: `CONFIG#${type}#v1`, GSI1PK: `TENANT#${c}#ACTIVE`, GSI1SK: `CONFIG#${type}`, ...company(c), configType: type, version: 1, isActive: true, data, createdAt: T0 });
}
function settingsOf(c: string): Row[] {
  return [
    setting(c, 'STAGE_CONFIG', { screening: true }),
    setting(c, 'REJECTION_RULES', {
      decider: Object.fromEntries(LEVELS.map((l) => [l, 'HR_ONLY'])), reasons: [REASON_CODE, 'OTHER'], secondConfirmation: Object.fromEntries(LEVELS.map((l) => [l, true])),
      reviewVoteLevel: null, reviewBelowScore: null,
    }),
  ];
}

/** The seeded world. */
export function tables(): Tables {
  const s = sagaRows();
  const profile = (c: string, name: string) => av({ pk: `TENANT#${c}`, sk: 'PROFILE', tenant_id: c, name, status: 'ACTIVE', created_at: T0, modules: new Set(['onboarding', 'recruitment', 'ask_batsi']) });
  return {
    [TENANTS]: [profile(A, 'Mokoena Bakeries'), profile(B, 'Bontle Logistics'), ...(Object.keys(WHO) as Who[]).map((w) => av({ pk: `USER#${WHO[w].sub}`, sk: `TENANT#${WHO[w].c}`, tenant_id: WHO[w].c }))],
    [STATE]: [
      s.n, s.p, s.o, s.nb,
      interview(CAND.n, IV.n, A, [WHO.panelA.sub]),
      interview(CAND.p, IV.p, A, [WHO.panelA.sub], 'SCHEDULED'),
      interview(CAND.nb, IV.nb, B, [WHO.recB.sub]),
      move(CAND.n, A, AT.screenToInterview, 'SCREENING', 'INTERVIEW', WHO.hmA.sub),
      notHiredMove(CAND.n, A, AT.notHired, WHO.recA.sub),
      move(CAND.p, A, AT.screenToInterview, 'SCREENING', 'INTERVIEW', WHO.hmA.sub),
      notHiredMove(CAND.nb, B, AT.notHired, WHO.recB.sub),
    ],
    [EVENTS]: [createdEvent(CAND.n, A), notHiredEvent(CAND.n, A, AT.notHired, WHO.recA.sub), createdEvent(CAND.nb, B), notHiredEvent(CAND.nb, B, AT.notHired, WHO.recB.sub)],
    [CONFIG]: [...settingsOf(A), ...settingsOf(B)],
    [ROLES]: [], [CHATS]: [], [TF_AUDIT]: [], [RATE]: [], [CACHE]: [], [PENDING]: [],
    'talent-flow-idempotency-keys': [], 'talent-flow-notifications': [], 'talent-flow-users': [],
  };
}

/** The sign-in pool: every person, with a name, so the history can name the mover. */
export function pool() {
  return { users: (Object.keys(WHO) as Who[]).map((w) => ({ username: WHO[w].sub, sub: WHO[w].sub, attributes: { email: `${WHO[w].first}.${WHO[w].last}@example.test`.toLowerCase(), given_name: WHO[w].first, family_name: WHO[w].last }, groups: [...WHO[w].groups] })) };
}

// ------------------------------------------------------------------ settings and runs

/** The settings Terraform gives the three Lambdas today, with test values. */
export function settings(extra: Record<string, string | undefined> = {}): Record<string, string> {
  const all: Record<string, string | undefined> = {
    STATE_TABLE_NAME: STATE, CONFIG_TABLE_NAME: CONFIG, EVENTS_TABLE_NAME: EVENTS, ROLES_TABLE_NAME: ROLES, TENANTS_TABLE: TENANTS, CHATS_TABLE: CHATS,
    AGENT_AUDIT_TABLE_NAME: TF_AUDIT, RATE_LIMIT_TABLE_NAME: RATE, PROMPT_CACHE_TABLE_NAME: CACHE, PENDING_ACTIONS_TABLE_NAME: PENDING,
    IDEMPOTENCY_TABLE_NAME: 'talent-flow-idempotency-keys', NOTIFICATIONS_TABLE_NAME: 'talent-flow-notifications', USERS_TABLE_NAME: 'talent-flow-users',
    BEDROCK_MODEL_FAST: 'nh255-model-fast', BEDROCK_MODEL_SMART: 'nh255-model-smart', AGENT_API_KEY_SECRET_NAME: 'naleko/agent/api-key',
    EVENTBRIDGE_BUS_NAME: 'talent-flow-bus-nh255', AWS_ACCOUNT_ID: '000000000000', ENVIRONMENT: 'dev', RATE_LIMIT_RPH: '50', LEGACY_TENANT_ID: '',
    COGNITO_POOL_ID: POOL, HM_COGNITO_POOL_ID: POOL,
    ...extra,
  };
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(all)) if (v !== undefined) out[k] = v;
  return out;
}

function terraformIndexes(): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const dir of [join(REPO, 'infra'), join(REPO, 'talent-flow-infra')]) {
    for (const f of readdirSync(dir).filter((n) => n.endsWith('.tf'))) {
      for (const m of readFileSync(join(dir, f), 'utf8').matchAll(/global_secondary_index\s*\{([^}]*)\}/g)) {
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

export type Call = { service: string; op?: string; table?: string; input?: any; kind?: string; body?: any; level?: string; message?: string; [k: string]: any };
export type Run = { response?: any; error?: { name: string; message: string; stack: string }; calls: Call[]; tables: Tables; results?: { ok: boolean; value?: any; error?: { name: string; message: string } }[]; importError?: { name: string; message: string } };
/** The model's answers for one run: { tool } asks for a tool, { text } ends the turn. */
export type ModelScript = { answers: ({ text: string } | { tool: { name: string; input?: Record<string, unknown> } })[]; intent?: 'SIMPLE' | 'TOOL_REQUIRED' };

function node(script: string, args: string[], world: unknown, files: Record<string, unknown>, env: Record<string, string>): any {
  const dir = mkdtempSync(join(tmpdir(), 'nh-255-'));
  const worldFile = join(dir, 'world.json');
  writeFileSync(worldFile, JSON.stringify(world));
  const paths: string[] = [];
  for (const [name, value] of Object.entries(files)) {
    const p = join(dir, name);
    writeFileSync(p, JSON.stringify(value));
    paths.push(p);
  }
  const out = execFileSync(process.execPath, ['--no-warnings', '--require', join(FAKE_AWS, 'cjs-hook.cjs'), '--import', join(FAKE_AWS, 'register.mjs'), script, ...args, ...paths], {
    cwd: dir, encoding: 'utf8', timeout: 45_000, maxBuffer: 32 * 1024 * 1024,
    env: { PATH: process.env['PATH'] ?? '', TEN03_WORLD: worldFile, AWS_REGION: 'af-south-1', AWS_ACCESS_KEY_ID: 'nh255-fake', AWS_SECRET_ACCESS_KEY: 'nh255-fake', POWERTOOLS_DEV: 'false', POWERTOOLS_TRACE_ENABLED: 'false', ...env },
  });
  const line = out.split('\n').find((l) => l.startsWith('@@TEN03@@'));
  if (!line) throw new Error(`the run printed no result:\n${out.slice(-2000)}`);
  return JSON.parse(line.slice('@@TEN03@@'.length));
}
const worldOf = (t: Tables, bedrock?: ModelScript) => ({ indexes: INDEXES, tables: structuredClone(t), secrets: {}, pageSize: 50, cognito: pool(), ...(bedrock ? { bedrock: structuredClone(bedrock) } : {}) });

/** The claims of a signed-in person. `extra` adds or replaces claims. */
export function claimsOf(who: Who, extra: Record<string, unknown> = {}): Record<string, unknown> {
  const p = WHO[who];
  return {
    sub: p.sub, 'custom:staff_id': p.staff, email: `${p.first}.${p.last}@example.test`.toLowerCase(), email_verified: 'true', given_name: p.first, family_name: p.last,
    token_use: 'id', 'cognito:groups': `[${p.groups.join(' ')}]`, tenant_id: p.c, iss: `https://cognito-idp.af-south-1.amazonaws.com/${POOL}`, ...extra,
  };
}
export type Ask = { route: string; path?: Record<string, string>; query?: Record<string, string>; headers?: Record<string, string>; body?: unknown; claims?: Record<string, unknown> };
/** An HTTP API (payload 2.0) event of a signed-in person, as API Gateway hands it over. */
export function eventOf(who: Who, a: Ask): any {
  const method = a.route.split(' ')[0]!;
  const rawPath = a.route.split(' ')[1]!.replace(/\{(\w+)\}/g, (_m, k) => String(a.path?.[k] ?? k));
  const query = a.query ?? {};
  return {
    version: '2.0', routeKey: a.route, rawPath, rawQueryString: new URLSearchParams(query).toString(), headers: { 'content-type': 'application/json', ...(a.headers ?? {}) },
    ...(Object.keys(query).length ? { queryStringParameters: query } : {}), ...(a.path ? { pathParameters: a.path } : {}),
    requestContext: {
      http: { method, path: rawPath, protocol: 'HTTP/1.1', sourceIp: '198.51.100.55', userAgent: 'nh-255-acceptance' }, routeKey: a.route, stage: '$default',
      authorizer: { jwt: { claims: claimsOf(who, a.claims ?? {}), scopes: null } },
    },
    ...(a.body === undefined ? {} : { body: typeof a.body === 'string' ? a.body : JSON.stringify(a.body) }),
    isBase64Encoded: false,
  };
}

/** Runs one route of a Lambda as `who`, against the seeded world (or the one given). */
export function ask(lambda: string, who: Who, a: Ask, o: { tables?: Tables; bedrock?: ModelScript } = {}): Run {
  const r = node(join(FAKE_AWS, 'run.mjs'), [lambda.includes('/') ? lambda : fileOf(lambda)], worldOf(o.tables ?? tables(), o.bedrock), { 'event.json': eventOf(who, a) }, settings());
  return { response: r.response, error: r.error, calls: r.calls, tables: r.tables };
}
export const candidateOf = (who: Who, id: string, a: Partial<Ask> = {}, t?: Tables) => ask('getCandidate', who, { route: 'GET /v1/candidates/{id}', ...a, path: { id, ...(a.path ?? {}) } }, { tables: t });
export const historyOf = (who: Who, id: string, a: Partial<Ask> = {}, t?: Tables) => ask('getCandidateEvents', who, { route: 'GET /v1/candidates/{id}/events', ...a, path: { id, ...(a.path ?? {}) } }, { tables: t });
/** Ask Batsi's Recruitment chat (talentFlowAiChat) as `who`, with the model's answers scripted. */
export const chat = (who: Who, script: ModelScript, t?: Tables) =>
  ask(CHAT_HANDLER, who, { route: 'POST /agent/v1/talentflow/chat', body: { message: 'Tell me about this candidate and the pipeline', templateId: 'freeform' } }, { tables: t, bedrock: { intent: 'TOOL_REQUIRED', ...script } });

/** The assistant's tools, called through resolveToolCall in one fresh process (the context is the sign-in's: tenantId and staffId). */
export function tools(steps: { tool: string; args?: Record<string, unknown>; as?: Who }[], t?: Tables): Run {
  const s = steps.map((x) => {
    const who = WHO[x.as ?? 'recA'];
    return { fn: 'resolveToolCall', args: [x.tool, x.args ?? {}, { tenantId: who.c, staffId: who.staff }] };
  });
  const r = node(join(FAKE_AWS, 'helper-run.mjs'), [TOOLS_FILE], worldOf(t ?? tables()), { 'steps.json': s }, settings());
  return { results: r.results, calls: r.calls, tables: r.tables ?? t ?? tables(), importError: r.importError };
}

// ------------------------------------------------------------------ reading a run

export const statusOf = (r: Run) => Number(r.response?.statusCode);
export function bodyOf(r: Run): any {
  try { return JSON.parse(r.response?.body ?? 'null'); } catch { return r.response?.body; }
}
export const describe = (r: Run) => (r.error ? `the Lambda threw ${r.error.name}: ${r.error.message.slice(0, 200)}` : `${statusOf(r)} ${String(r.response?.body ?? '').slice(0, 300)}`);
export const WRITE_OPS = /^(PutItem|UpdateItem|DeleteItem|BatchWriteItem|TransactWriteItems)$/;
export const writesOf = (r: Run) => r.calls.filter((c) => c.service === 'dynamodb' && WRITE_OPS.test(String(c.op)));
export const modelCalls = (r: Run) => r.calls.filter((c) => c.service === 'bedrock');
export const logText = (r: Run) => r.calls.filter((c) => c.service === 'log').map((c) => `${c.message ?? ''}${c['extra'] === undefined ? '' : ' ' + JSON.stringify(c['extra'])}`).join('\n');
/** The content of every tool_result block the Lambda sent back to the model, as text: the last request holds the whole conversation. */
export function toolResultsSent(r: Run): string[] {
  const out: string[] = [];
  const asks = modelCalls(r).filter((c) => c.kind === 'answer');
  const last = asks[asks.length - 1]?.body?.messages ?? [];
  for (const m of Array.isArray(last) ? last : []) {
    for (const b of Array.isArray(m?.content) ? m.content : []) {
      if (b?.type !== 'tool_result') continue;
      out.push(typeof b.content === 'string' ? b.content : JSON.stringify(b.content));
    }
  }
  return out;
}
/** The history events in an answer of getCandidateEvents. */
export const eventsIn = (body: any): any[] => (Array.isArray(body?.events) ? body.events : Array.isArray(body) ? body : []);
/** A history event's from and to stage, wherever it carries them (top level or detail; new or old names). */
export function stagesOf(e: any): { from?: string; to?: string } {
  const d = e?.detail && typeof e.detail === 'object' ? e.detail : {};
  return { from: e?.from ?? e?.fromStage ?? d.from ?? d.fromStage, to: e?.to ?? e?.toStage ?? d.to ?? d.toStage };
}
