import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * REC-08: runs the real Lambdas and the real script, each call in its own fresh Node process (a cold Lambda), against a fake AWS
 * (./fake-aws, copied from REC-10's with code added only): DynamoDB over rows as DynamoDB stores them (an index Terraform declares
 * KEYS_ONLY answers keys only), a versioned S3 bucket, SQS, EventBridge, Cognito, Postmark that records instead of sending, and a
 * clock the test sets (world.now). Bedrock, Textract and every other AI client are refused; nothing reaches AWS or an outside host.
 *
 * Two companies, A and B, both with Recruitment on, and a third company C with Recruitment off. All names and addresses are made up.
 * Everything here is data and plumbing; the rules live in rec-08.spec.ts.
 */

export const REPO = join(__dirname, '..', '..', '..', '..', '..');
export const LAMBDA = join(REPO, 'lambda');
export const FAKE_AWS = join(__dirname, 'fake-aws');
export const handlerOf = (name: string) => {
  for (const f of ['index.mjs', 'index.js']) if (existsSync(join(LAMBDA, name, f))) return join(LAMBDA, name, f);
  return join(LAMBDA, name, 'index.mjs');
};
/** T1: the new Lambda's folder (one Lambda for the event, the schedule and the four routes, D-REC-8.7). */
export const PRIVACY = 'recruitmentPrivacy';
/** T6: the old-system script (rule 2). */
export const SET_REMOVE_ON = join(REPO, 'scripts', 'recruitment', 'set-remove-on.mjs');

// ------------------------------------------------------------------ stored rows

export type Row = Record<string, Record<string, unknown>>;
export type Tables = Record<string, Row[]>;
export type Plain = string | number | boolean | null | undefined | Plain[] | { [k: string]: Plain };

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

// ------------------------------------------------------------------ the companies, people and tables

export const A = 'ten_aaaaaaaaaaaaaaaaaaaaaaaaaa';
export const B = 'ten_bbbbbbbbbbbbbbbbbbbbbbbbbb';
/** A company with Recruitment off. */
export const C_OFF = 'ten_cccccccccccccccccccccccccc';
export const TENANTS = 'naleko-people-dev-tenants';
export const STATE = 'talent-flow-state';
export const CONFIG = 'talent-flow-config';
export const ROLES = 'talent-flow-roles';
export const IDEM = 'talent-flow-idempotency-keys';
export const EVENTS = 'talent-flow-events';
export const NOTIFS = 'talent-flow-notifications';
export const REMOVALS = 'recruitment-removals';
export const BUCKET = 'rec08-uploads';
export const QUEUE = 'https://sqs.af-south-1.amazonaws.com/000000000000/talent-flow-notification-queue.fifo';
export const POOL = 'af-south-1_Rec08Fake';
/** The notice sender's test address (a blackhole robot address, as INT-04's). */
export const NOTICE_TEST_TO = 'candidate-notices@blackhole.postmarkapp.com';
/** The fixed MVP 1 override address the old template path uses. The notice must never go there (rule 1). */
export const MVP1_OVERRIDE = 'mvp1-override@obsydian.example';

/** Made-up people. Each has a sub and a different user_id (the person id the cores use), except `adder`, a Naleko person never moved. */
export const WHO = {
  r1: { sub: 'sub-r1-0001', userId: 'person-a-r1', email: 'thandi.mokoena@bakery-a.example', first: 'Thandi', last: 'Mokoena', c: A, groups: ['hr_staff', 'perm-recruitment'] },
  adder: { sub: 'sub-adder-a-0009', userId: 'sub-adder-a-0009', email: 'pieter.vanwyk@bakery-a.example', first: 'Pieter', last: 'Van Wyk', c: A, groups: ['hr_staff', 'perm-recruitment'] },
  hmA: { sub: 'sub-hm-a-0004', userId: 'person-a-hm', email: 'sizwe.ndlovu@bakery-a.example', first: 'Sizwe', last: 'Ndlovu', c: A, groups: ['manager', 'perm-recruitment'] },
  adminA: { sub: 'sub-admin-a-0005', userId: 'person-a-admin', email: 'zodwa.mthembu@bakery-a.example', first: 'Zodwa', last: 'Mthembu', c: A, groups: ['admin'] },
  empA: { sub: 'sub-emp-a-0006', userId: 'person-a-emp', email: 'kagiso.molefe@bakery-a.example', first: 'Kagiso', last: 'Molefe', c: A, groups: ['employee'] },
  recB: { sub: 'sub-rec-b-0007', userId: 'person-b-rec', email: 'bongani.sithole@logistics-b.example', first: 'Bongani', last: 'Sithole', c: B, groups: ['hr_staff', 'perm-recruitment'] },
  adminB: { sub: 'sub-admin-b-0008', userId: 'person-b-admin', email: 'lerato.dube@logistics-b.example', first: 'Lerato', last: 'Dube', c: B, groups: ['admin'] },
} as const;
export type Who = keyof typeof WHO;

/** The claims of a signed-in person, every claim the helpers read. `extra` adds or overrides claims. */
export function claimsOf(who: Who, extra: Record<string, unknown> = {}): Record<string, unknown> {
  const p = WHO[who];
  return {
    sub: p.sub, user_id: p.userId, email: p.email, email_verified: 'true', given_name: p.first, family_name: p.last, token_use: 'id',
    'cognito:groups': `[${p.groups.join(' ')}]`, 'custom:isAdmin': 'false', 'custom:roles': '[]', tenant_id: p.c, iss: `https://cognito-idp.af-south-1.amazonaws.com/${POOL}`, ...extra,
  };
}

export const ROLE = { a: 'role-a-baker-0001', b: 'role-b-driver-0001', off: 'role-c-clerk-0001' };
export const COMPANY_NAME = { [A]: 'Mokoena Bakeries', [B]: 'Bontle Logistics', [C_OFF]: 'Clerks Ltd' } as Record<string, string>;
export const ROLE_TITLE = { a: 'Baker', b: 'Driver', off: 'Clerk' };

/** A candidate id in the stored format (CAND- and 26 upper-case letters or digits). */
export const cand = (n: string) => `CAND-${('01REC08' + n).toUpperCase().replace(/[^0-9A-Z]/g, '').padEnd(26, 'X').slice(0, 26)}`;
export const offerIdOf = (n: string) => `offer-${n}`;
export const ISO = (d: Date | number | string) => new Date(d).toISOString();
export const dayOf = (iso: string) => iso.slice(0, 10);
/** `days` after `fromIso`, as ISO. */
export const plusDays = (fromIso: string, days: number) => ISO(Date.parse(fromIso) + days * 86400_000);

/** A candidate row (SAGA) as the state table holds it. `c` null leaves tenant_id out (a legacy row). */
export function candidate(id: string, name: string, c: string | null, stage: string, extra: Record<string, Plain> = {}): Row {
  const [first, last] = name.split(' ');
  const role = c === B ? ROLE.b : c === C_OFF ? ROLE.off : ROLE.a;
  return av({
    PK: `CANDIDATE#${id}`, SK: 'SAGA', ...(c ? { GSI1PK: `TENANT#${c}`, tenant_id: c } : { GSI1PK: 'TENANT#legacy' }), GSI1SK: `SAGA#2026-01-10T08:00:00.000Z`,
    candidateId: id, firstName: first!, lastName: last!, email: `${first}.${last}`.toLowerCase() + '@mail.example', phone: '+27 82 555 0101',
    positionTitle: c === B ? ROLE_TITLE.b : c === C_OFF ? ROLE_TITLE.off : ROLE_TITLE.a, positionLevel: 'MID', role_id: role,
    currentStage: stage, stageEnteredAt: '2026-01-12T08:00:00.000Z', status: 'ACTIVE', slaStatus: 'ON_TRACK', hiringManagerId: WHO.hmA.userId,
    appliedDate: '2026-01-10T08:00:00.000Z', createdAt: '2026-01-10T08:00:00.000Z', added_by: WHO.adder.userId, ...extra,
  });
}
export function roleRow(id: string, c: string, title: string): Row {
  return av({ pk: `TENANT#${c}`, sk: `ROLE#${id}`, role_id: id, tenant_id: c, job_title: title, level: 'MID', status: 'OPEN', hiring_manager_id: WHO.hmA.userId, criteria: [], opened_at: '2026-01-01T08:00:00.000Z', opened_by: WHO.r1.userId });
}
export function setting(c: string, type: string, data: Record<string, Plain>, version = 1, active = true): Row {
  return av({
    PK: `TENANT#${c}`, SK: `CONFIG#${type}#v${version}`, ...(active ? { GSI1PK: `TENANT#${c}#ACTIVE`, GSI1SK: `CONFIG#${type}` } : {}),
    tenant_id: c, tenantId: c, configType: type, version, isActive: active, data, createdAt: '2026-01-01T08:00:00.000Z',
  });
}
/** Settings that let one person record Not hired at once (no second person), for company c, with the company's months. */
export function settingsOf(c: string, months?: number): Row[] {
  const LEVELS = ['JUNIOR', 'MID', 'SENIOR'];
  const byLevel = (v: Plain) => Object.fromEntries(LEVELS.map((l) => [l, v]));
  return [
    setting(c, 'STAGE_CONFIG', { screening: true }),
    setting(c, 'REJECTION_RULES', {
      decider: byLevel('HR_ONLY'), reasons: ['NOT_RIGHT_SKILLS', 'NOT_RIGHT_EXPERIENCE', 'CHOSE_ANOTHER', 'WITHDREW', 'SALARY_MISMATCH', 'DID_NOT_ATTEND', 'ROLE_CLOSED', 'OTHER'],
      secondConfirmation: byLevel(false), reviewVoteLevel: null, reviewBelowScore: null,
    }),
    ...(months === undefined ? [] : [setting(c, 'RETENTION', { notHiredMonths: months })]),
  ];
}

/** The base world: three companies (C has Recruitment off), every person's member row, roles, settings. No candidates. */
export function baseTables(monthsA = 6, monthsB = 12): Tables {
  const company = (c: string, modules: string[]) => av({ pk: `TENANT#${c}`, sk: 'PROFILE', tenant_id: c, name: COMPANY_NAME[c]!, status: 'ACTIVE', modules: new Set(modules), created_at: '2026-01-01T08:00:00.000Z' });
  const member = (who: Who) => av({ pk: `USER#${WHO[who].sub}`, sk: `TENANT#${WHO[who].c}`, tenant_id: WHO[who].c });
  return {
    [TENANTS]: [company(A, ['onboarding', 'recruitment']), company(B, ['onboarding', 'recruitment']), company(C_OFF, ['onboarding']), ...(Object.keys(WHO) as Who[]).map(member)],
    [STATE]: [],
    [CONFIG]: [...settingsOf(A, monthsA), ...settingsOf(B, monthsB), ...settingsOf(C_OFF, 6)],
    [ROLES]: [roleRow(ROLE.a, A, ROLE_TITLE.a), roleRow(ROLE.b, B, ROLE_TITLE.b), roleRow(ROLE.off, C_OFF, ROLE_TITLE.off)],
    [IDEM]: [],
    [EVENTS]: [],
    [NOTIFS]: [],
    [REMOVALS]: [],
    'naleko-idempotency-keys': [],
    employees: [],
  };
}
/** Cognito users: every person, username = sub, with their email and names (the Reply-To lookup reads these). */
export const cognitoUsers = () => (Object.keys(WHO) as Who[]).map((w) => ({
  username: WHO[w].sub, sub: WHO[w].sub, enabled: true, status: 'CONFIRMED', groups: [...WHO[w].groups],
  attributes: { email: WHO[w].email, given_name: WHO[w].first, family_name: WHO[w].last, email_verified: 'true' },
}));

// ------------------------------------------------------------------ settings and runs

export function settings(extra: Record<string, string | undefined> = {}): Record<string, string | undefined> {
  return {
    ENVIRONMENT: 'dev', LEGACY_TENANT_ID: '', STATE_TABLE_NAME: STATE, CONFIG_TABLE_NAME: CONFIG, ROLES_TABLE_NAME: ROLES, TENANTS_TABLE: TENANTS,
    IDEMPOTENCY_TABLE_NAME: IDEM, NOTIFICATIONS_TABLE_NAME: NOTIFS, NOTIFICATION_QUEUE_URL: QUEUE, UPLOAD_BUCKET: BUCKET,
    // T4: the new Lambda's table settings (the real names, so a default name works too).
    TALENT_FLOW_EVENTS_TABLE: EVENTS, REMOVALS_TABLE_NAME: REMOVALS,
    EVENTBRIDGE_BUS_NAME: 'talent-flow-bus-rec08', EVENT_BUS_NAME: 'talent-flow-bus-rec08', COGNITO_POOL_ID: POOL, HM_COGNITO_POOL_ID: POOL,
    POSTMARK_SENDER_EMAIL: 'no-reply@naleko.example', POSTMARK_API_TOKEN: 'rec08-fake-token', MVP1_RECIPIENT_OVERRIDE: MVP1_OVERRIDE,
    INTERVIEW_EMAIL_MODE: 'TEST_ADDRESS', INTERVIEW_TEST_EMAIL: 'interviews@blackhole.postmarkapp.com',
    // T4: the notice settings. CANDIDATE_NOTICE_ENABLED is left unset (Terraform default false) unless a test sets it.
    CANDIDATE_NOTICE_MODE: 'TEST_ADDRESS', CANDIDATE_NOTICE_TEST_EMAIL: NOTICE_TEST_TO,
    ...extra,
  };
}

export type Call = { service: string; op?: string; [k: string]: any };
export type S3World = Record<string, { Key: string; VersionId: string; DeleteMarker?: boolean }[]>;
export type Run = { response?: any; error?: { name: string; message: string; stack: string }; calls: Call[]; tables: Tables; s3?: S3World; exports?: string[] };
export type World = { tables?: Tables; s3?: S3World; s3PageSize?: number; now?: string; fail?: unknown; postmarkFail?: unknown; cognito?: unknown; pageSize?: number; sts?: unknown };

/** The global secondary indexes Terraform declares (both stacks): hash key, plus the range key of the REC-08 index; and the KEYS_ONLY ones. */
function terraformIndexes(): { indexes: Record<string, string[]>; keysOnly: Record<string, string[]> } {
  const indexes: Record<string, string[]> = {};
  const keysOnly: Record<string, string[]> = {};
  for (const dir of [join(REPO, 'infra'), join(REPO, 'talent-flow-infra')]) {
    for (const f of readdirSync(dir).filter((n) => n.endsWith('.tf'))) {
      const text = readFileSync(join(dir, f), 'utf8');
      for (const m of text.matchAll(/global_secondary_index\s*\{([^}]*)\}/g)) {
        const name = /name\s*=\s*"([^"]+)"/.exec(m[1]!)?.[1];
        const hash = /hash_key\s*=\s*"([^"]+)"/.exec(m[1]!)?.[1];
        const range = /range_key\s*=\s*"([^"]+)"/.exec(m[1]!)?.[1];
        const projection = /projection_type\s*=\s*"([^"]+)"/.exec(m[1]!)?.[1];
        if (!name || !hash || indexes[name]) continue;
        // The REC-08 index is sparse on both keys: a row is in it only when it has tenant_id AND remove_on.
        indexes[name] = name === 'remove-on-index' && range ? [hash, range] : [hash];
        if (projection === 'KEYS_ONLY') keysOnly[name] = range ? [hash, range] : [hash];
      }
    }
  }
  return { indexes, keysOnly };
}
const TF_INDEXES = terraformIndexes();

/** Runs a script under the fake AWS: `runner` is a fake-aws runner file, `args` its arguments. Answers the parsed result line. */
export function runNode(runner: string, args: string[], world: World, files: Record<string, unknown>, env: Record<string, string | undefined>): any {
  const dir = mkdtempSync(join(tmpdir(), 'rec-08-'));
  const worldFile = join(dir, 'world.json');
  writeFileSync(worldFile, JSON.stringify({
    indexes: TF_INDEXES.indexes, keysOnly: TF_INDEXES.keysOnly, pageSize: 50, cognito: { users: cognitoUsers() }, secrets: {},
    ...world, tables: structuredClone(world.tables ?? baseTables()), s3: structuredClone(world.s3 ?? { [BUCKET]: [] }),
  }));
  const paths: string[] = [];
  for (const [name, value] of Object.entries(files)) {
    const p = join(dir, name);
    writeFileSync(p, JSON.stringify(value));
    paths.push(p);
  }
  const clean: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) if (v !== undefined) clean[k] = v;
  const out = execFileSync(process.execPath, ['--no-warnings', '--require', join(FAKE_AWS, 'cjs-hook.cjs'), '--import', join(FAKE_AWS, 'register.mjs'), runner, ...args, ...paths], {
    cwd: dir, encoding: 'utf8', timeout: 90_000, maxBuffer: 64 * 1024 * 1024,
    env: { PATH: process.env['PATH'] ?? '', REC08_WORLD: worldFile, AWS_REGION: 'af-south-1', AWS_ACCESS_KEY_ID: 'rec08-fake', AWS_SECRET_ACCESS_KEY: 'rec08-fake', POWERTOOLS_DEV: 'false', POWERTOOLS_TRACE_ENABLED: 'false', ...clean },
  });
  const line = out.split('\n').find((l) => l.startsWith('@@REC08@@'));
  if (!line) throw new Error(`the run printed no result:\n${out.slice(-2000)}`);
  return JSON.parse(line.slice('@@REC08@@'.length));
}

export type Opts = World & { env?: Record<string, string | undefined> };
/** One call of a Lambda handler with one event, in a fresh process. */
export function callEvent(handler: string, event: unknown, opts: Opts = {}): Run {
  return runNode(join(FAKE_AWS, 'run.mjs'), [handlerOf(handler)], opts, { 'event.json': event }, settings(opts.env));
}

export type Ask = { method?: string; route?: string; path: string; pathParameters?: Record<string, string>; query?: Record<string, string>; body?: unknown; headers?: Record<string, string>; claims?: Record<string, unknown> };
/** An HTTP API (payload 2.0) event of a signed-in person, as API Gateway hands it over. */
export function eventFor(who: Who, a: Ask): any {
  const method = a.method ?? 'GET';
  const routeKey = `${method} ${a.route ?? a.path}`;
  return {
    version: '2.0', routeKey, rawPath: a.path, rawQueryString: a.query ? new URLSearchParams(a.query).toString() : '',
    headers: { 'content-type': 'application/json', ...(a.headers ?? {}) },
    ...(a.query ? { queryStringParameters: a.query } : {}),
    ...(a.pathParameters ? { pathParameters: a.pathParameters } : {}),
    requestContext: {
      http: { method, path: a.path, protocol: 'HTTP/1.1', sourceIp: '198.51.100.48', userAgent: 'rec-08-acceptance' }, routeKey, stage: '$default',
      authorizer: { jwt: { claims: claimsOf(who, a.claims ?? {}), scopes: null } },
    },
    ...(a.body === undefined ? {} : { body: typeof a.body === 'string' ? a.body : JSON.stringify(a.body) }),
    isBase64Encoded: false,
  };
}
export const call = (handler: string, who: Who, a: Ask, opts: Opts = {}): Run => callEvent(handler, eventFor(who, a), opts);

// The four new routes (T2), the readers that log a view, and the event shapes the new Lambda receives.
// `extra` and `body` (lock check round 2): another company's id sent in the query, the headers and the body.
export const resendNotice = (who: Who, id: string, opts: Opts = {}, extra: Extra = {}, body: Record<string, unknown> = {}) =>
  call(PRIVACY, who, { method: 'POST', path: `/v1/candidates/${id}/notice/resend`, route: '/v1/candidates/{id}/notice/resend', pathParameters: { id }, body, ...extra }, opts);
// `extra` adds a query string and headers to the request (lock check round 1, line 1: another company's id sent every way).
type Extra = { query?: Record<string, string>; headers?: Record<string, string> };
export const removeNow = (who: Who, id: string, body: unknown, opts: Opts & { key?: string } = {}, extra: Extra = {}) =>
  call(PRIVACY, who, { method: 'POST', path: `/v1/candidates/${id}/remove-now`, route: '/v1/candidates/{id}/remove-now', pathParameters: { id }, body, ...(extra.query ? { query: extra.query } : {}), headers: { ...(extra.headers ?? {}), ...(opts.key ? { 'Idempotency-Key': opts.key } : {}) } }, opts);
export const removals = (who: Who, opts: Opts = {}, extra: Extra = {}) => call(PRIVACY, who, { path: '/v1/recruitment/removals', ...extra }, opts);
export const views = (who: Who, id: string, opts: Opts = {}, extra: Extra = {}) => call(PRIVACY, who, { path: `/v1/candidates/${id}/views`, route: '/v1/candidates/{id}/views', pathParameters: { id }, ...extra }, opts);
/** Company A's id, sent by a company B caller in every place a careless handler might read it from. */
export const aIdEverywhere = (a: string): Extra => ({ query: { tenant: a, tenant_id: a, tenantId: a, company: a }, headers: { 'x-tenant-id': a, 'x-tenant': a, 'x-company-id': a } });
export const getCandidate = (who: Who, id: string, opts: Opts = {}) => call('getCandidate', who, { path: `/v1/candidates/${id}`, route: '/v1/candidates/{id}', pathParameters: { id } }, opts);
export const getScores = (who: Who, id: string, opts: Opts = {}) => call('submitVote', who, { path: `/v1/candidates/${id}/scores`, route: '/v1/candidates/{id}/scores', pathParameters: { id } }, opts);
export const revealSalary = (who: Who, offerId: string, opts: Opts = {}) =>
  call('manageOffers', who, { path: `/v1/offers/${offerId}`, route: '/v1/offers/{id}', pathParameters: { id: offerId }, query: { reveal: 'salary' } }, opts);
export const listCandidates = (who: Who, opts: Opts = {}) => call('getCandidates', who, { path: '/v1/candidates' }, opts);
export const notHired = (who: Who, id: string, opts: Opts = {}) =>
  call('recordNotHired', who, { method: 'POST', path: `/v1/candidates/${id}/not-hired`, route: '/v1/candidates/{id}/not-hired', pathParameters: { id }, body: { reason: 'NOT_RIGHT_SKILLS' } }, opts);
export const reopen = (who: Who, id: string, opts: Opts = {}) =>
  call('recordNotHired', who, { method: 'POST', path: `/v1/candidates/${id}/reopen`, route: '/v1/candidates/{id}/reopen', pathParameters: { id }, body: { reason: 'Asked to come back' } }, opts);

/** The daily rule's event, as EventBridge Scheduler hands a schedule rule's target. */
export const scheduleEvent = (nowIso: string) => ({
  version: '0', id: 'rec08-schedule-0001', 'detail-type': 'Scheduled Event', source: 'aws.events', account: '000000000000', time: nowIso.replace(/\.\d{3}Z$/, 'Z'),
  region: 'af-south-1', resources: ['arn:aws:events:af-south-1:000000000000:rule/remove-expired-candidates'], detail: {},
});
export const runJob = (opts: Opts & { now: string }) => callEvent(PRIVACY, scheduleEvent(opts.now), opts);
/** The CandidateCreated event createCandidate puts on the bus today (add-candidate.mjs), as the rule hands it to the target. */
export const createdEvent = (id: string, tenant: string, email: string, nowIso: string) => ({
  version: '0', id: `rec08-created-${id.slice(-6)}`, 'detail-type': 'CandidateCreated', source: 'talent-flow.candidates', account: '000000000000', time: nowIso.replace(/\.\d{3}Z$/, 'Z'),
  region: 'af-south-1', resources: [], detail: { candidateId: id, tenant_id: tenant, positionLevel: 'MID', positionTitle: 'Baker', email },
});
/** One SQS batch for the notification sender, from message bodies (each as the new Lambda sent it). */
export const sqsBatch = (bodies: unknown[]) => ({
  Records: bodies.map((b, i) => ({
    messageId: `rec08-msg-${i}`, receiptHandle: `rec08-rh-${i}`, body: typeof b === 'string' ? b : JSON.stringify(b),
    attributes: { ApproximateReceiveCount: '1', MessageGroupId: 'rec08' }, messageAttributes: {}, eventSource: 'aws:sqs', awsRegion: 'af-south-1',
    eventSourceARN: 'arn:aws:sqs:af-south-1:000000000000:talent-flow-notification-queue.fifo',
  })),
});

/** The script (T6), run once under the fake AWS with the fake aws command on its PATH. */
export function runScript(args: string[], world: World): { code: number; stdout: string; stderr: string; tables: Tables; calls: Call[] } {
  const dir = mkdtempSync(join(tmpdir(), 'rec-08-script-'));
  const worldFile = join(dir, 'world.json');
  writeFileSync(worldFile, JSON.stringify({ indexes: TF_INDEXES.indexes, keysOnly: TF_INDEXES.keysOnly, pageSize: 3, cognito: { users: [] }, secrets: {}, ...world, tables: structuredClone(world.tables ?? baseTables()) }));
  let code = 0;
  let stdout = '';
  let stderr = '';
  try {
    stdout = execFileSync(process.execPath, ['--no-warnings', '--require', join(FAKE_AWS, 'cjs-hook.cjs'), '--import', join(FAKE_AWS, 'register.mjs'), join(FAKE_AWS, 'script-run.mjs'), SET_REMOVE_ON, ...args], {
      cwd: dir, encoding: 'utf8', timeout: 60_000, maxBuffer: 32 * 1024 * 1024,
      env: { PATH: `${join(FAKE_AWS, 'bin')}:${process.env['PATH'] ?? ''}`, REC08_WORLD: worldFile, REC08_WORLD_OUT: join(dir, 'after.json'), AWS_REGION: 'af-south-1', AWS_ACCESS_KEY_ID: 'rec08-fake', AWS_SECRET_ACCESS_KEY: 'rec08-fake' },
    });
  } catch (e: any) {
    code = e.status ?? 1;
    stdout = String(e.stdout ?? '');
    stderr = String(e.stderr ?? '');
  }
  const after = existsSync(join(dir, 'after.json')) ? JSON.parse(readFileSync(join(dir, 'after.json'), 'utf8')) : { tables: world.tables, calls: [] };
  return { code, stdout, stderr, tables: after.tables as Tables, calls: (after.calls ?? []) as Call[] };
}

// ------------------------------------------------------------------ reading a run

export const statusOf = (r: Run) => Number(r.response?.statusCode);
export function bodyOf(r: Run): any {
  try { return JSON.parse(r.response?.body ?? 'null'); } catch { return r.response?.body; }
}
export const describe = (r: Run) => (r.error ? `the Lambda threw ${r.error.name}: ${r.error.message.slice(0, 300)}` : `${statusOf(r)} ${String(r.response?.body ?? JSON.stringify(r.response ?? null)).slice(0, 300)}`);
export const WRITE_OPS = ['PutItem', 'UpdateItem', 'DeleteItem', 'BatchWriteItem', 'TransactWriteItems'];
/** The tables a DynamoDB call touched (a transaction or batch names each of its items' tables). */
export function tablesOf(c: Call): string[] {
  if (c.op === 'TransactWriteItems') return (c.input?.TransactItems ?? []).map((i: any) => (i.Put ?? i.Update ?? i.Delete ?? i.ConditionCheck)?.TableName).filter(Boolean);
  if (c.op === 'BatchWriteItem' || c.op === 'BatchGetItem') return Object.keys(c.input?.RequestItems ?? {});
  return [c.table ?? c.input?.TableName].filter(Boolean);
}
export const writesOf = (r: { calls: Call[] }) => r.calls.filter((c) => c.service === 'dynamodb' && WRITE_OPS.includes(c.op!));
export const writesTo = (r: { calls: Call[] }, table: string) => writesOf(r).filter((c) => tablesOf(c).includes(table));
export const s3Of = (r: { calls: Call[] }) => r.calls.filter((c) => c.service === 's3');
export const sqsOf = (r: { calls: Call[] }) => r.calls.filter((c) => c.service === 'sqs');
export const mailOf = (r: { calls: Call[] }) => r.calls.filter((c) => c.service === 'postmark' && !c.failed);
export const aiOf = (r: { calls: Call[] }) => r.calls.filter((c) => c.service === 'bedrock' || c.service === 'textract' || (c.service === 'http' && /bedrock|anthropic|openai/i.test(String(c.url ?? ''))));
export const logsOf = (r: { calls: Call[] }) => r.calls.filter((c) => c.service === 'log');
/** Every log line as one text (message, first argument and any extra fields). */
export const logText = (r: { calls: Call[] }) => logsOf(r).map((c) => `${c.message ?? ''} ${JSON.stringify(c.extra ?? '')}`).join('\n');
export const stateRow = (t: Tables, pk: string, sk: string) => rowsOf(t, STATE).find((r) => r['PK'] === pk && r['SK'] === sk);
export const sagaOf = (t: Tables, id: string) => stateRow(t, `CANDIDATE#${id}`, 'SAGA');
export const objectsOf = (s3: S3World | undefined) => (s3?.[BUCKET] ?? []).filter((o) => !o.DeleteMarker);
