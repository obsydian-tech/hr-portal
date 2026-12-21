import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { av, bodyOf, eventsIn, plain, rowsOf, statusOf, type Row, type Tables } from '../nh-255/harness';

/**
 * NH-385 (spec onboarding-cards/specs/NH-385.md, spec check passed in two rounds, 19 Dec 2026): the history route
 * (GET /v1/candidates/{id}/events, lambda getCandidateEvents) stops giving a hiring manager who may not decide who decided Not hired,
 * why, and the panel's result and score; a panel member loses the result and score on the history and on the record (getCandidate).
 * Test support only, no application code.
 *
 * Every call runs the real handler once in a fresh Node process (a cold Lambda) against a fake AWS (./fake-aws, copied from
 * ../nh-255/fake-aws with code added only: world.failTable makes every call on one table throw one AWS error, as a missing IAM grant
 * does). Row helpers (av, plain) come from ../nh-255/harness.ts (imported, not edited). Nothing reaches AWS, Bedrock or any AI service.
 *
 * World (spec "Acceptance criteria", World): company A with Recruiter R, hiring manager M (manager only, the hiring manager of K1 and
 * K2), panel member P (on an interview of each), first decider D1 and confirmer D2 of a two-person Not hired, planted voter V; company B
 * with the same shape (KB, its manager MB). K1 is JUNIOR (decider HR_ONLY: M may not decide), K2 is SENIOR (HR_OR_HM: M may decide).
 * Every candidate's history holds (rows below, `historyRows`): an ordinary move by R with a reason; a STAGE_LIST_CHANGE system move; an
 * interview cancel event with a reason_code; a today-shape VotingCompleted (result COMPLETED, averageScore, votesSubmitted, voterId);
 * an old VotingCompleted (STRONG_NO_VETO, voterId V); an old EvaluationCompleted (with a nested ERROR result, r1 M-1) (outcome FAILED, finalScore, and the same keys one and
 * two levels down: a depth probe); an event whose detail is plain text with a marker (not JSON); the move to Not hired (old field names,
 * actor D2, reason_code and an older-row reason); the CandidateNotHired event (detail.by D1); a reopen move by R with a reason. The SAGA
 * rows carry evaluationResult and finalScore. Every value the cut covers is planted and unique, so a hit names its source.
 */
export { av, bodyOf, eventsIn, plain, rowsOf, statusOf };
export type { Row, Tables };

export const REPO = join(__dirname, '..', '..', '..', '..', '..');
export const LAMBDA = join(REPO, 'lambda');
const FAKE_AWS = join(__dirname, 'fake-aws');
export const fileOf = (name: string) => {
  for (const f of ['index.js', 'index.mjs']) if (existsSync(join(LAMBDA, name, f))) return join(LAMBDA, name, f);
  throw new Error(`no handler file for ${name}`);
};

// ---------------------------------------------------------------- companies, tables, people

export const A = 'ten_aaaaaaaaaaaaaaaaaaaaaaaaaa';
export const B = 'ten_bbbbbbbbbbbbbbbbbbbbbbbbbb';
export const TABLE = {
  tenants: 'naleko-people-dev-tenants', state: 'talent-flow-state', config: 'talent-flow-config', events: 'talent-flow-events', roles: 'talent-flow-roles',
} as const;
export const POOL = 'af-south-1_Nh385Fake';

const person = (c: string, sub: string, staff: string, groups: string[], first: string, last: string) => ({ c, sub, staff, groups, first, last, name: `${first} ${last}` });
/** People. Ids are in sign-in form (a UUID), so the history looks their names up, as it does for real people. Every name is unique. */
export const WHO = {
  R: person(A, '85a10001-0000-4a85-8385-00000000a001', 'STAFF-385-R', ['hr_staff', 'perm-recruitment'], 'Rethabile', 'Zzrecruiter'),
  M: person(A, '85a10002-0000-4a85-8385-00000000a002', 'STAFF-385-M', ['manager', 'perm-recruitment'], 'Mpho', 'Zzmanager'),
  P: person(A, '85a10003-0000-4a85-8385-00000000a003', 'STAFF-385-P', ['employee'], 'Palesa', 'Zzpanel'),
  D1: person(A, '85a10004-0000-4a85-8385-00000000a004', 'STAFF-385-D1', ['hr_staff', 'perm-recruitment'], 'Dumisani', 'Zzfirstdecider'),
  D2: person(A, '85a10005-0000-4a85-8385-00000000a005', 'STAFF-385-D2', ['hr_staff', 'perm-recruitment'], 'Dineo', 'Zzconfirmer'),
  V: person(A, '85a10006-0000-4a85-8385-00000000a006', 'STAFF-385-V', ['employee'], 'Vusi', 'Zzvoter'),
  RB: person(B, '85b10001-0000-4b85-8385-00000000b001', 'STAFF-385-RB', ['hr_staff', 'perm-recruitment'], 'Refilwe', 'Zzbrecruiter'),
  MB: person(B, '85b10002-0000-4b85-8385-00000000b002', 'STAFF-385-MB', ['manager', 'perm-recruitment'], 'Mandla', 'Zzbmanager'),
  PB: person(B, '85b10003-0000-4b85-8385-00000000b003', 'STAFF-385-PB', ['employee'], 'Pule', 'Zzbpanel'),
  D1B: person(B, '85b10004-0000-4b85-8385-00000000b004', 'STAFF-385-D1B', ['hr_staff', 'perm-recruitment'], 'Dintle', 'Zzbfirstdecider'),
  D2B: person(B, '85b10005-0000-4b85-8385-00000000b005', 'STAFF-385-D2B', ['hr_staff', 'perm-recruitment'], 'Duduzile', 'Zzbconfirmer'),
  VB: person(B, '85b10006-0000-4b85-8385-00000000b006', 'STAFF-385-VB', ['employee'], 'Vuyo', 'Zzbvoter'),
} as const;
export type Who = keyof typeof WHO;

export const CAND = {
  k1: 'CAND-85NH385KONEJUNIORAAAAA1',
  k2: 'CAND-85NH385KTWOSENIORAAAAA2',
  kb: 'CAND-85NH385KBEEJUNIORBBBBB1',
} as const;
export const LEVEL: Record<string, string> = { [CAND.k1]: 'JUNIOR', [CAND.k2]: 'SENIOR', [CAND.kb]: 'JUNIOR' };

/** Planted values. Each is unique to its place, so a hit in a body names where it came from. */
export const PLANT = {
  reasonCode: 'ZZ_NH385_NOT_HIRED_CODE',
  notHiredReason: 'ZZ-NH385 older-row Not hired reason text',
  moveReason: 'ZZ-NH385 ordinary move reason',
  reopenReason: 'ZZ-NH385 reopen reason',
  cancelCode: 'ZZ_NH385_CANCEL_CODE',
  averageScore: 3.8172,
  oldFinalScore: 2.9461,
  vetoResult: 'STRONG_NO_VETO',
  /** A third result value real code writes (lock check r1 M-1): the cut is "result unless exactly COMPLETED", not a list of bad values. */
  errorResult: 'ERROR',
  outcome: 'FAILED',
  textMarker: 'ZZ-NH385-PLAIN-TEXT-MARKER',
  recordResult: 'ZZ_NH385_RECORD_RESULT',
  recordScore: 4.6183,
  votesSubmitted: 3,
} as const;
/** The keys the vote cut (spec rule 2b) takes out of every detail at every depth; `result` goes too unless it is exactly COMPLETED. */
export const VOTE_KEYS = ['averageScore', 'finalScore', 'evaluationResult', 'outcome', 'voterId'] as const;

// ---------------------------------------------------------------- rows

const company = (c: string) => ({ tenant_id: c, tenantId: c });
const T0 = '2026-11-10T08:00:00.000Z';
export const AT = {
  created: '2026-11-10T08:00:00.000Z', move: '2026-11-12T08:00:00.000Z', stageList: '2026-11-13T08:00:00.000Z', cancel: '2026-11-14T08:00:00.000Z',
  vote: '2026-11-16T08:00:00.000Z', oldVote: '2026-11-17T08:00:00.000Z', oldEval: '2026-11-18T08:00:00.000Z', text: '2026-11-19T08:00:00.000Z',
  notHired: '2026-11-20T08:00:00.000Z', reopen: '2026-11-22T08:00:00.000Z',
} as const;

type People = { r: string; m: string; p: string; d1: string; d2: string; v: string };
const PEOPLE: Record<string, People> = {
  [A]: { r: WHO.R.sub, m: WHO.M.sub, p: WHO.P.sub, d1: WHO.D1.sub, d2: WHO.D2.sub, v: WHO.V.sub },
  [B]: { r: WHO.RB.sub, m: WHO.MB.sub, p: WHO.PB.sub, d1: WHO.D1B.sub, d2: WHO.D2B.sub, v: WHO.VB.sub },
};

/** The SAGA row: Interview again after the reopen, the hiring manager M (or MB), the record's result and score planted. */
export function sagaRow(id: string, c: string, first: string, last: string, extra: Record<string, unknown> = {}): Row {
  return av({
    PK: `CANDIDATE#${id}`, SK: 'SAGA', GSI1PK: `TENANT#${c}`, GSI1SK: `SAGA#${T0}#${id}`, candidateId: id, ...company(c),
    firstName: first, lastName: last, email: `${first}.${last}`.toLowerCase() + '@mail.example', positionTitle: 'Baker', positionLevel: LEVEL[id] ?? 'JUNIOR',
    department: 'Operations', currentStage: 'INTERVIEW', stageEnteredAt: AT.reopen, status: 'ACTIVE', slaStatus: 'ON_TRACK', configVersion: '1',
    hiringManagerId: PEOPLE[c]!.m, appliedDate: T0, createdAt: T0, evaluationResult: PLANT.recordResult, finalScore: PLANT.recordScore, ...(extra as any),
  });
}
const ev = (id: string, c: string, at: string, key: string, eventType: string, actor: string, detail: unknown, source = 'talent-flow.workflow'): Row => av({
  PK: `CANDIDATE#${id}`, SK: `EVENT#${at}#ev-${key}-${id}`, eventId: `ev-${key}-${id}`, eventType, source, candidateId: id, ...company(c), actor, timestamp: at,
  detail: typeof detail === 'string' ? detail : JSON.stringify(detail),
});

/** The candidate's state rows other than the SAGA row: one interview with P on the panel, and four stage-history rows. */
export function stateRows(id: string, c: string): Row[] {
  const p = PEOPLE[c]!;
  return [
    av({ PK: `CANDIDATE#${id}`, SK: `INTERVIEW#iv-385-${id.slice(-6).toLowerCase()}`, interviewId: `iv-385-${id.slice(-6).toLowerCase()}`, candidateId: id, ...company(c), interviewType: 'TECHNICAL', status: 'COMPLETED', scheduledAt: '2026-11-15T09:00:00.000Z', votesRequired: 1, panelMemberIds: [p.p, p.v], createdAt: '2026-11-11T08:00:00.000Z' }),
    // An ordinary move as REC-03's moveCandidate writes it (new field names, a reason).
    av({ PK: `CANDIDATE#${id}`, SK: `STAGE#${AT.move}#INTERVIEW`, candidateId: id, ...company(c), from: 'SCREENING', to: 'INTERVIEW', reason: PLANT.moveReason, by: p.r, by_kind: 'PERSON', at: AT.move, recordType: 'STAGE_HISTORY' }),
    // A system move as scripts/recruitment/migrate-stages.mjs writes it (reason code STAGE_LIST_CHANGE, no sentence).
    av({ PK: `CANDIDATE#${id}`, SK: `STAGE#${AT.stageList}#INTERVIEW#sys`, candidateId: id, ...company(c), from: 'PANEL_INTERVIEW', to: 'INTERVIEW', reason_code: 'STAGE_LIST_CHANGE', by: 'migrate-stages', by_kind: 'SYSTEM', at: AT.stageList, recordType: 'STAGE_HISTORY' }),
    // The move to Not hired of a two-person decision, as REC-02's writeHistory writes it: the confirmer D2 is the actor (old field names),
    // with the reason code and (an older row) a reason sentence.
    av({ PK: `CANDIDATE#${id}`, SK: `STAGE#${AT.notHired}#nh385`, candidateId: id, ...company(c), fromStage: 'INTERVIEW', toStage: 'NOT_HIRED', actor: p.d2, timestamp: AT.notHired, recordType: 'STAGE_HISTORY', createdAt: AT.notHired, reason_code: PLANT.reasonCode, reason: PLANT.notHiredReason }),
    // The reopen by R, with its reason (NH-332 deals with this row for a panel member; a manager keeps it).
    av({ PK: `CANDIDATE#${id}`, SK: `STAGE#${AT.reopen}#INTERVIEW#reopen`, candidateId: id, ...company(c), from: 'NOT_HIRED', to: 'INTERVIEW', reason: PLANT.reopenReason, by: p.r, by_kind: 'PERSON', at: AT.reopen, recordType: 'STAGE_HISTORY' }),
  ];
}

/** The candidate's events-table rows (as talentFlowAuditStream stores them: actor = detail.actor or SYSTEM, detail as JSON text). */
export function eventRows(id: string, c: string): Row[] {
  const p = PEOPLE[c]!;
  return [
    ev(id, c, AT.created, 'created', 'CandidateCreated', 'SYSTEM', { candidateId: id, tenant_id: c, stage: 'APPLIED' }, 'talentflow'),
    ev(id, c, AT.cancel, 'cancel', 'INTERVIEW_CANCELLED', p.r, { candidateId: id, tenant_id: c, interviewId: 'iv-385-cancelled', interviewType: 'TECHNICAL', sequence: 1, actor: p.r, reason_code: PLANT.cancelCode }),
    ev(id, c, AT.vote, 'vote', 'VotingCompleted', 'SYSTEM', { candidateId: id, tenant_id: c, interviewId: 'iv-385-vote', result: 'COMPLETED', averageScore: PLANT.averageScore, votesSubmitted: PLANT.votesSubmitted, voterId: p.v }),
    ev(id, c, AT.oldVote, 'oldvote', 'VotingCompleted', 'SYSTEM', { candidateId: id, interviewId: 'iv-385-oldvote', result: PLANT.vetoResult, voterId: p.v, votesSubmitted: 1 }),
    ev(id, c, AT.oldEval, 'oldeval', 'EvaluationCompleted', 'SYSTEM', {
      candidateId: id, outcome: PLANT.outcome, finalScore: PLANT.oldFinalScore,
      // Depth probe (spec rule 2b "at every depth"): the same keys one and two levels down, in an object and in a list.
      evaluation: { outcome: PLANT.outcome, finalScore: PLANT.oldFinalScore, evaluationResult: PLANT.outcome, votes: [{ voterId: p.v, result: PLANT.vetoResult, averageScore: PLANT.averageScore, note: 'kept' }, { result: PLANT.errorResult, note: 'kept-error' }] },
    }),
    ev(id, c, AT.text, 'text', 'SentimentCaptured', 'SYSTEM', `${PLANT.textMarker} plain text note, not JSON`),
    ev(id, c, AT.notHired, 'nothired', 'CandidateNotHired', 'SYSTEM', { tenant_id: c, candidate_id: id, role_id: null, by: p.d1, at: AT.notHired }),
  ];
}

// ---------------------------------------------------------------- settings

const LEVELS = ['JUNIOR', 'MID', 'SENIOR'];
type Decider = 'HR_ONLY' | 'HR_OR_HM';
/** One stored setting version (active or not), as manageTalentFlowConfig writes it. */
export function settingRow(c: string, type: string, version: number, data: Record<string, unknown>, active: boolean): Row {
  return av({
    PK: `TENANT#${c}`, SK: `CONFIG#${type}#v${version}`, ...(active ? { GSI1PK: `TENANT#${c}#ACTIVE`, GSI1SK: `CONFIG#${type}` } : {}), ...company(c),
    configType: type, version, isActive: active, data: data as any, createdAt: T0,
  });
}
export const rejection = (decider: Record<string, Decider>) => ({
  decider: { ...Object.fromEntries(LEVELS.map((l) => [l, 'HR_ONLY'])), ...decider }, reasons: [PLANT.reasonCode, 'OTHER'],
  secondConfirmation: Object.fromEntries(LEVELS.map((l) => [l, true])), reviewVoteLevel: null, reviewBelowScore: null,
});
/** A's deciders in the main world: JUNIOR HR_ONLY (K1), SENIOR HR_OR_HM (K2); B's JUNIOR HR_ONLY (KB). */
export const MAIN = { [A]: { JUNIOR: 'HR_ONLY', MID: 'HR_OR_HM', SENIOR: 'HR_OR_HM' }, [B]: { JUNIOR: 'HR_ONLY', MID: 'HR_ONLY', SENIOR: 'HR_ONLY' } } as Record<string, Record<string, Decider>>;

// ---------------------------------------------------------------- the world

export function tables(deciders: Record<string, Record<string, Decider>> = MAIN): Tables {
  const profile = (c: string, name: string) => av({ pk: `TENANT#${c}`, sk: 'PROFILE', tenant_id: c, name, status: 'ACTIVE', created_at: T0, modules: new Set(['onboarding', 'recruitment']) });
  const cands: [string, string, string, string][] = [[CAND.k1, A, 'Kone', 'Juniorzz'], [CAND.k2, A, 'Ktwo', 'Seniorzz'], [CAND.kb, B, 'Kbee', 'Bjuniorzz']];
  return {
    [TABLE.tenants]: [profile(A, 'Mokoena Bakeries'), profile(B, 'Bontle Logistics'), ...(Object.keys(WHO) as Who[]).map((w) => av({ pk: `USER#${WHO[w].sub}`, sk: `TENANT#${WHO[w].c}`, tenant_id: WHO[w].c }))],
    [TABLE.state]: cands.flatMap(([id, c, f, l]) => [sagaRow(id, c, f, l), ...stateRows(id, c)]),
    [TABLE.events]: cands.flatMap(([id, c]) => eventRows(id, c)),
    [TABLE.config]: [A, B].flatMap((c) => [
      settingRow(c, 'STAGE_CONFIG', 1, { screening: true }, true),
      settingRow(c, 'REJECTION_RULES', 1, rejection(deciders[c] ?? {}), true),
    ]),
    [TABLE.roles]: [],
    'talent-flow-notifications': [], 'talent-flow-users': [], 'talent-flow-idempotency-keys': [],
  };
}

/** Candidate `id`'s SAGA row changed (a key set to undefined is removed). */
export function withSaga(t: Tables, id: string, change: Record<string, unknown>): Tables {
  const out = structuredClone(t);
  out[TABLE.state] = (out[TABLE.state] ?? []).map((r) => {
    if (r['PK']?.['S'] !== `CANDIDATE#${id}` || r['SK']?.['S'] !== 'SAGA') return r;
    const m: Record<string, any> = { ...plain(r), ...change };
    for (const [k, v] of Object.entries(change)) if (v === undefined) delete m[k];
    return av(m);
  });
  return out;
}
/** Company `c`'s REJECTION_RULES: version 1 kept (no longer active), version 2 active with these deciders. */
export function withNewDeciderVersion(t: Tables, c: string, deciders: Record<string, Decider>): Tables {
  const out = structuredClone(t);
  out[TABLE.config] = (out[TABLE.config] ?? []).map((r) => {
    const x = plain(r);
    if (x['PK'] !== `TENANT#${c}` || !String(x['SK']).startsWith('CONFIG#REJECTION_RULES#')) return r;
    return settingRow(c, 'REJECTION_RULES', Number(x['version']), x['data'], false);
  });
  out[TABLE.config]!.push(settingRow(c, 'REJECTION_RULES', 2, rejection(deciders), true));
  return out;
}

/** The sign-in pool: every person, with a name, so the history can name the mover. */
export function pool() {
  return { users: (Object.keys(WHO) as Who[]).map((w) => ({ username: WHO[w].sub, sub: WHO[w].sub, attributes: { email: `${WHO[w].first}.${WHO[w].last}@example.test`.toLowerCase(), given_name: WHO[w].first, family_name: WHO[w].last }, groups: [...WHO[w].groups] })) };
}

// ---------------------------------------------------------------- runs

/** The settings Terraform gives getCandidateEvents and getCandidate today, with test values (CONFIG_TABLE_NAME left out: the helper's default). */
export function settings(): Record<string, string> {
  return {
    STATE_TABLE_NAME: TABLE.state, EVENTS_TABLE_NAME: TABLE.events, ROLES_TABLE_NAME: TABLE.roles, TENANTS_TABLE: TABLE.tenants,
    COGNITO_POOL_ID: POOL, HM_COGNITO_POOL_ID: POOL, AWS_ACCOUNT_ID: '000000000000', ENVIRONMENT: 'dev', LEGACY_TENANT_ID: '',
    EVENTBRIDGE_BUS_NAME: 'talent-flow-bus-nh385', NOTIFICATIONS_TABLE_NAME: 'talent-flow-notifications', USERS_TABLE_NAME: 'talent-flow-users',
  };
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

export type Call = { service: string; op?: string; table?: string; input?: any; level?: string; message?: string; [k: string]: any };
export type Run = { response?: any; error?: { name: string; message: string; stack: string }; calls: Call[]; tables: Tables };
/** A failure of every call on one table (as IAM refuses a role with no grant on it). */
export type FailTable = { table: string; name: string; message: string };

/** The claims of a signed-in person. */
export function claimsOf(who: Who): Record<string, unknown> {
  const p = WHO[who];
  return {
    sub: p.sub, 'custom:staff_id': p.staff, email: `${p.first}.${p.last}@example.test`.toLowerCase(), email_verified: 'true', given_name: p.first, family_name: p.last,
    token_use: 'id', 'cognito:groups': `[${p.groups.join(' ')}]`, tenant_id: p.c, iss: `https://cognito-idp.af-south-1.amazonaws.com/${POOL}`,
  };
}
export type Ask = { query?: Record<string, string>; headers?: Record<string, string> };
/** An HTTP API (payload 2.0) event of a signed-in person, as API Gateway hands it over. */
export function eventOf(who: Who, route: string, id: string, a: Ask = {}): any {
  const method = route.split(' ')[0]!;
  const rawPath = route.split(' ')[1]!.replace('{id}', id);
  const query = a.query ?? {};
  return {
    version: '2.0', routeKey: route, rawPath, rawQueryString: new URLSearchParams(query).toString(), headers: { 'content-type': 'application/json', ...(a.headers ?? {}) },
    ...(Object.keys(query).length ? { queryStringParameters: query } : {}), pathParameters: { id },
    requestContext: {
      http: { method, path: rawPath, protocol: 'HTTP/1.1', sourceIp: '198.51.100.85', userAgent: 'nh-385-acceptance' }, routeKey: route, stage: '$default',
      authorizer: { jwt: { claims: claimsOf(who), scopes: null } },
    },
    isBase64Encoded: false,
  };
}
function run(handler: string, event: unknown, t: Tables, failTable?: FailTable): Run {
  const dir = mkdtempSync(join(tmpdir(), 'nh-385-'));
  const worldFile = join(dir, 'world.json');
  writeFileSync(worldFile, JSON.stringify({ indexes: INDEXES, tables: structuredClone(t), secrets: {}, pageSize: 50, cognito: pool(), ...(failTable ? { failTable } : {}) }));
  const eventFile = join(dir, 'event.json');
  writeFileSync(eventFile, JSON.stringify(event));
  const out = execFileSync(process.execPath, ['--no-warnings', '--require', join(FAKE_AWS, 'cjs-hook.cjs'), '--import', join(FAKE_AWS, 'register.mjs'), join(FAKE_AWS, 'run.mjs'), handler, eventFile], {
    cwd: dir, encoding: 'utf8', timeout: 45_000, maxBuffer: 32 * 1024 * 1024,
    env: { PATH: process.env['PATH'] ?? '', TEN03_WORLD: worldFile, AWS_REGION: 'af-south-1', AWS_ACCESS_KEY_ID: 'nh385-fake', AWS_SECRET_ACCESS_KEY: 'nh385-fake', POWERTOOLS_DEV: 'false', POWERTOOLS_TRACE_ENABLED: 'false', ...settings() },
  });
  const line = out.split('\n').find((l) => l.startsWith('@@TEN03@@'));
  if (!line) throw new Error(`the run printed no result:\n${out.slice(-2000)}`);
  const r = JSON.parse(line.slice('@@TEN03@@'.length));
  return { response: r.response, error: r.error, calls: r.calls, tables: r.tables };
}
/** GET /v1/candidates/{id}/events as `who`. */
export const historyAs = (who: Who, id: string, t: Tables = tables(), a: Ask = {}, failTable?: FailTable): Run =>
  run(fileOf('getCandidateEvents'), eventOf(who, 'GET /v1/candidates/{id}/events', id, a), t, failTable);
/** GET /v1/candidates/{id} (the record) as `who`. */
export const recordAs = (who: Who, id: string, t: Tables = tables(), a: Ask = {}, failTable?: FailTable): Run =>
  run(fileOf('getCandidate'), eventOf(who, 'GET /v1/candidates/{id}', id, a), t, failTable);

// ---------------------------------------------------------------- reading a run

export const describe = (r: Run) => (r.error ? `the Lambda threw ${r.error.name}: ${r.error.message.slice(0, 200)}` : `${statusOf(r as any)} ${String(r.response?.body ?? '').slice(0, 300)}`);
export const logLines = (r: Run) => r.calls.filter((c) => c.service === 'log').map((c) => String(c.message ?? ''));
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
/**
 * A run's AWS calls as sorted lines: service, operation, table, index, and the sign-in ids the request names (so a name lookup says
 * whose name it asked for). Log lines are not AWS calls.
 */
export function awsCalls(r: Run): string[] {
  return r.calls.filter((c) => c.service !== 'log' && c.service !== 'console').map((c) => {
    const ids = [...new Set(JSON.stringify(c.input ?? {}).match(UUID) ?? [])].sort().join(',');
    return [c.service, c.op ?? '', c.table ?? c.input?.TableName ?? '', c.input?.IndexName ?? '', ids ? `ids:${ids}` : ''].join(' ').replace(/\s+/g, ' ').trim();
  }).sort();
}
/** The config-table calls of a run. */
export const configCalls = (r: Run) => r.calls.filter((c) => c.service === 'dynamodb' && (c.table ?? c.input?.TableName) === TABLE.config);
/** The setting types the settings helper reads (lambda/shared/recruitment-settings.mjs TYPES), read from the file, not imported. */
export function settingTypes(): string[] {
  const src = readFileSync(join(LAMBDA, 'shared', 'recruitment-settings.mjs'), 'utf8');
  const m = /export const TYPES\s*=\s*\[([^\]]*)\]/.exec(src);
  if (!m) throw new Error('recruitment-settings.mjs has no TYPES list');
  return [...m[1]!.matchAll(/'([A-Z_]+)'/g)].map((x) => x[1]!);
}

// ---------------------------------------------------------------- what develop answers (recorded, AC-3, AC-4, AC-5, AC-10)

/**
 * The answers and AWS call lists of develop e999ede's handlers on these worlds, recorded once by running develop's code (kit:
 * onboarding-cards/nh-385/record-develop.spec.ts.txt), never the build. Keys: `${world}:${route}:${caller}:${candidate}`.
 */
export const EXPECTED: { recorded_on: string; bodies: Record<string, any>; calls: Record<string, string[]> } =
  JSON.parse(readFileSync(join(__dirname, 'expected-develop.json'), 'utf8'));
