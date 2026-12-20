import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { av, bodyOf, eventsIn, plain, settings, statusOf, type Row, type Tables } from '../nh-255/harness';

/**
 * NH-332 (spec onboarding-cards/specs/NH-332.md, spec check passed 20 Dec 2026): the history route (GET /v1/candidates/{id}/events, lambda
 * getCandidateEvents) gives a panel member the reopen row (a stage-history move from Not hired back to a stage) with no person on it.
 * Test support only, no application code.
 *
 * Every call runs the real handler once in a fresh Node process (a cold Lambda) against the fake AWS of ../nh-255/fake-aws (used as it is,
 * read-only). Row helpers and the Lambda settings come from ../nh-255/harness.ts (imported, not edited). Nothing reaches AWS, Bedrock or
 * any AI service.
 *
 * World (spec "Acceptance criteria", World): company A with the Recruiter R1 (who decides Not hired), a second Recruiter R2 (who reopens,
 * so the reopener is never the decider), the hiring manager M (manager only) and the panel member P (an employee), and X, a Recruiter
 * named only on one events-table row. Company B has the same shape (RB decides, R2B reopens, MB, PB).
 *  - C1 (A, SENIOR: A's decider HR_OR_HM, so M may decide): Screening to Interview by M; Not hired by R1; reopened by R2 in the field form
 *    reopenCandidate writes today (fromStage/toStage/actor, through writeHistory). R2 is on no other row of C1.
 *  - C2 (A, JUNIOR: HR_ONLY, so M may not decide): the same, but the reopen row uses from/to/by, and R2 later moves C2 from Interview to
 *    Offer (an ordinary move, which keeps its person: spec rule 4, L-332.1).
 *  - CB (B, JUNIOR): Screening to Interview by MB; Not hired by RB; reopened by R2B (fromStage/toStage/actor).
 * Events table, every candidate: CandidateCreated and CandidateNotHired (detail.by the decider). C1 and C2 also hold an events-table
 * CandidateMoved row (source talent-flow.workflow, actor X) whose detail says from NOT_HIRED: the cut is for stage-history rows only
 * (spec rule 1, check F-2), so this row must come back exactly as before.
 * Every name and planted text is unique, so a hit in a body names its source.
 */
export { av, bodyOf, eventsIn, plain, statusOf };
export type { Row, Tables };

export const REPO = join(__dirname, '..', '..', '..', '..', '..');
export const LAMBDA = join(REPO, 'lambda');
const FAKE_AWS = join(__dirname, '..', 'nh-255', 'fake-aws');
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
/** The pool the nh-255 settings name (COGNITO_POOL_ID and HM_COGNITO_POOL_ID). */
const POOL = settings()['COGNITO_POOL_ID']!;

const person = (c: string, sub: string, staff: string, groups: string[], first: string, last: string) => ({ c, sub, staff, groups, first, last, name: `${first} ${last}` });
/** People. Ids are in sign-in form (a UUID), so the history looks their names up, as it does for real people. Every name is unique. */
export const WHO = {
  R1: person(A, '33200001-0000-4332-8332-00000000a001', 'STAFF-332-R1', ['hr_staff', 'perm-recruitment'], 'Refentse', 'Zzdecider'),
  R2: person(A, '33200002-0000-4332-8332-00000000a002', 'STAFF-332-R2', ['hr_staff', 'perm-recruitment'], 'Reabetswe', 'Zzreopener'),
  M: person(A, '33200003-0000-4332-8332-00000000a003', 'STAFF-332-M', ['manager', 'perm-recruitment'], 'Mosa', 'Zzhiringmanager'),
  P: person(A, '33200004-0000-4332-8332-00000000a004', 'STAFF-332-P', ['employee'], 'Puleng', 'Zzpanelmember'),
  X: person(A, '33200005-0000-4332-8332-00000000a005', 'STAFF-332-X', ['hr_staff', 'perm-recruitment'], 'Xolani', 'Zzeventsrow'),
  RB: person(B, '33200011-0000-4332-8332-00000000b001', 'STAFF-332-RB', ['hr_staff', 'perm-recruitment'], 'Rudzani', 'Zzbdecider'),
  R2B: person(B, '33200012-0000-4332-8332-00000000b002', 'STAFF-332-R2B', ['hr_staff', 'perm-recruitment'], 'Rendani', 'Zzbreopener'),
  MB: person(B, '33200013-0000-4332-8332-00000000b003', 'STAFF-332-MB', ['manager', 'perm-recruitment'], 'Mbali', 'Zzbhiringmanager'),
  PB: person(B, '33200014-0000-4332-8332-00000000b004', 'STAFF-332-PB', ['employee'], 'Phindile', 'Zzbpanelmember'),
} as const;
export type Who = keyof typeof WHO;

export const CAND = {
  c1: 'CAND-32NH332CONESENIORAAAAA1',
  c2: 'CAND-32NH332CTWOJUNIORAAAAA2',
  cb: 'CAND-32NH332CBEEJUNIORBBBBB1',
} as const;
export const LEVEL: Record<string, string> = { [CAND.c1]: 'SENIOR', [CAND.c2]: 'JUNIOR', [CAND.cb]: 'JUNIOR' };

/** Planted values. Each is unique to its place, so a hit in a body names where it came from. */
export const PLANT = {
  moveReason: 'ZZ-NH332 ordinary move reason',
  reasonCode: 'ZZ_NH332_NOT_HIRED_CODE',
  notHiredReason: 'ZZ-NH332 Not hired reason text',
  reopenReason: 'ZZ-NH332 reopen reason',
  laterReason: 'ZZ-NH332 later move to Offer reason',
  probeNote: 'ZZ-NH332 events-table move note',
} as const;

export const AT = {
  created: '2026-11-10T08:00:00.000Z', move: '2026-11-12T08:00:00.000Z', notHired: '2026-11-20T08:00:00.000Z', reopen: '2026-11-22T08:00:00.000Z',
  probe: '2026-11-23T08:00:00.000Z', later: '2026-11-25T08:00:00.000Z',
} as const;

// ---------------------------------------------------------------- rows

const company = (c: string) => ({ tenant_id: c, tenantId: c });
type Cast = { decider: string; reopener: string; manager: string; panel: string };
const CAST: Record<string, Cast> = {
  [A]: { decider: WHO.R1.sub, reopener: WHO.R2.sub, manager: WHO.M.sub, panel: WHO.P.sub },
  [B]: { decider: WHO.RB.sub, reopener: WHO.R2B.sub, manager: WHO.MB.sub, panel: WHO.PB.sub },
};

/** The SAGA row after the reopen (C2 later moved on to Offer). reopenCandidate also stores reopened_by and reopened_at here. */
export function sagaRow(id: string, c: string, first: string, last: string, stage: string): Row {
  return av({
    PK: `CANDIDATE#${id}`, SK: 'SAGA', GSI1PK: `TENANT#${c}`, GSI1SK: `SAGA#${AT.created}#${id}`, candidateId: id, ...company(c),
    firstName: first, lastName: last, email: `${first}.${last}`.toLowerCase() + '@mail.example', positionTitle: 'Baker', positionLevel: LEVEL[id] ?? 'JUNIOR',
    department: 'Operations', currentStage: stage, stageEnteredAt: stage === 'OFFER' ? AT.later : AT.reopen, status: 'ACTIVE', slaStatus: 'ON_TRACK', configVersion: '1',
    hiringManagerId: CAST[c]!.manager, appliedDate: AT.created, createdAt: AT.created, reopened_by: CAST[c]!.reopener, reopened_at: AT.reopen,
  });
}

/** A stage-history row as REC-02's writeHistory writes it (fromStage, toStage, actor, timestamp). */
const written = (id: string, c: string, at: string, nonce: string, from: string, to: string, actor: string, extra: Record<string, string>) => av({
  PK: `CANDIDATE#${id}`, SK: `STAGE#${at}#${nonce}`, candidateId: id, ...company(c), fromStage: from, toStage: to, actor, timestamp: at,
  recordType: 'STAGE_HISTORY', createdAt: at, ...extra,
});
/** A stage-history row as REC-03's moveCandidate writes it (from, to, by, by_kind, at). */
const moved = (id: string, c: string, at: string, tail: string, from: string, to: string, by: string, reason: string) => av({
  PK: `CANDIDATE#${id}`, SK: `STAGE#${at}#${tail}`, candidateId: id, ...company(c), from, to, reason, by, by_kind: 'PERSON', at, recordType: 'STAGE_HISTORY',
});

/** The candidate's state rows other than the SAGA row: one interview with the panel member on it, and its stage-history rows. */
export function stateRows(id: string, c: string): Row[] {
  const p = CAST[c]!;
  const iv = `iv-332-${id.slice(-6).toLowerCase()}`;
  const rows: Row[] = [
    av({ PK: `CANDIDATE#${id}`, SK: `INTERVIEW#${iv}`, interviewId: iv, candidateId: id, ...company(c), interviewType: 'TECHNICAL', status: 'COMPLETED', scheduledAt: '2026-11-15T09:00:00.000Z', votesRequired: 1, panelMemberIds: [p.panel], createdAt: '2026-11-11T08:00:00.000Z' }),
    moved(id, c, AT.move, 'INTERVIEW', 'SCREENING', 'INTERVIEW', p.manager, PLANT.moveReason),
    written(id, c, AT.notHired, 'nh332', 'INTERVIEW', 'NOT_HIRED', p.decider, { reason_code: PLANT.reasonCode, reason: PLANT.notHiredReason }),
  ];
  if (id === CAND.c2) {
    rows.push(moved(id, c, AT.reopen, 'INTERVIEW#reopen', 'NOT_HIRED', 'INTERVIEW', p.reopener, PLANT.reopenReason));
    rows.push(moved(id, c, AT.later, 'OFFER', 'INTERVIEW', 'OFFER', p.reopener, PLANT.laterReason));
  } else {
    rows.push(written(id, c, AT.reopen, 'ro332', 'NOT_HIRED', 'INTERVIEW', p.reopener, { reason: PLANT.reopenReason }));
  }
  return rows;
}

const ev = (id: string, c: string, at: string, key: string, eventType: string, actor: string, detail: unknown, source = 'talent-flow.workflow'): Row => av({
  PK: `CANDIDATE#${id}`, SK: `EVENT#${at}#ev-${key}-${id}`, eventId: `ev-${key}-${id}`, eventType, source, candidateId: id, ...company(c), actor, timestamp: at,
  detail: typeof detail === 'string' ? detail : JSON.stringify(detail),
});
/** The candidate's events-table rows (as talentFlowAuditStream stores them: detail as JSON text). */
export function eventRows(id: string, c: string): Row[] {
  const p = CAST[c]!;
  const rows = [
    ev(id, c, AT.created, 'created', 'CandidateCreated', 'SYSTEM', { candidateId: id, tenant_id: c, stage: 'APPLIED' }, 'talentflow'),
    ev(id, c, AT.notHired, 'nothired', 'CandidateNotHired', 'SYSTEM', { tenant_id: c, candidate_id: id, role_id: null, by: p.decider, at: AT.notHired }),
  ];
  if (c === A) {
    rows.push(ev(id, c, AT.probe, 'evmove', 'CandidateMoved', WHO.X.sub, { candidateId: id, tenant_id: c, from: 'NOT_HIRED', to: 'INTERVIEW', fromStage: 'NOT_HIRED', by: WHO.X.sub, note: PLANT.probeNote }));
  }
  return rows;
}

// ---------------------------------------------------------------- settings rows

const LEVELS = ['JUNIOR', 'MID', 'SENIOR'];
type Decider = 'HR_ONLY' | 'HR_OR_HM';
function settingRow(c: string, type: string, version: number, data: Record<string, unknown>): Row {
  return av({ PK: `TENANT#${c}`, SK: `CONFIG#${type}#v${version}`, GSI1PK: `TENANT#${c}#ACTIVE`, GSI1SK: `CONFIG#${type}`, ...company(c), configType: type, version, isActive: true, data: data as any, createdAt: AT.created });
}
const rejection = (decider: Record<string, Decider>) => ({
  decider: { ...Object.fromEntries(LEVELS.map((l) => [l, 'HR_ONLY'])), ...decider }, reasons: [PLANT.reasonCode, 'OTHER'],
  secondConfirmation: Object.fromEntries(LEVELS.map((l) => [l, false])), reviewVoteLevel: null, reviewBelowScore: null,
});
/** A: SENIOR HR_OR_HM (M decides C1), JUNIOR HR_ONLY (M may not decide C2). B: HR_ONLY everywhere. */
const DECIDERS: Record<string, Record<string, Decider>> = { [A]: { JUNIOR: 'HR_ONLY', MID: 'HR_OR_HM', SENIOR: 'HR_OR_HM' }, [B]: {} };

// ---------------------------------------------------------------- the world

export function tables(): Tables {
  const profile = (c: string, name: string) => av({ pk: `TENANT#${c}`, sk: 'PROFILE', tenant_id: c, name, status: 'ACTIVE', created_at: AT.created, modules: new Set(['onboarding', 'recruitment']) });
  const cands: [string, string, string, string, string][] = [[CAND.c1, A, 'Cone', 'Seniorzz', 'INTERVIEW'], [CAND.c2, A, 'Ctwo', 'Juniorzz', 'OFFER'], [CAND.cb, B, 'Cbee', 'Bjuniorzz', 'INTERVIEW']];
  return {
    [TABLE.tenants]: [profile(A, 'Mokoena Bakeries'), profile(B, 'Bontle Logistics'), ...(Object.keys(WHO) as Who[]).map((w) => av({ pk: `USER#${WHO[w].sub}`, sk: `TENANT#${WHO[w].c}`, tenant_id: WHO[w].c }))],
    [TABLE.state]: cands.flatMap(([id, c, f, l, s]) => [sagaRow(id, c, f, l, s), ...stateRows(id, c)]),
    [TABLE.events]: cands.flatMap(([id, c]) => eventRows(id, c)),
    [TABLE.config]: [A, B].flatMap((c) => [settingRow(c, 'STAGE_CONFIG', 1, { screening: true }), settingRow(c, 'REJECTION_RULES', 1, rejection(DECIDERS[c] ?? {}))]),
    [TABLE.roles]: [],
    'talent-flow-notifications': [], 'talent-flow-users': [], 'talent-flow-idempotency-keys': [],
  };
}

/** The sign-in pool: every person, with a name, so the history can name the mover. */
export function pool() {
  return { users: (Object.keys(WHO) as Who[]).map((w) => ({ username: WHO[w].sub, sub: WHO[w].sub, attributes: { email: `${WHO[w].first}.${WHO[w].last}@example.test`.toLowerCase(), given_name: WHO[w].first, family_name: WHO[w].last }, groups: [...WHO[w].groups] })) };
}

// ---------------------------------------------------------------- runs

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
export type Run = { response?: any; error?: { name: string; message: string; stack: string }; calls: Call[] };

/** The claims of a signed-in person. */
export function claimsOf(who: Who): Record<string, unknown> {
  const p = WHO[who];
  return {
    sub: p.sub, 'custom:staff_id': p.staff, email: `${p.first}.${p.last}@example.test`.toLowerCase(), email_verified: 'true', given_name: p.first, family_name: p.last,
    token_use: 'id', 'cognito:groups': `[${p.groups.join(' ')}]`, tenant_id: p.c, iss: `https://cognito-idp.af-south-1.amazonaws.com/${POOL}`,
  };
}
export type Ask = { query?: Record<string, string>; headers?: Record<string, string> };
/** An HTTP API (payload 2.0) event of a signed-in person for GET /v1/candidates/{id}/events, as API Gateway hands it over. */
export function eventOf(who: Who, id: string, a: Ask = {}): any {
  const route = 'GET /v1/candidates/{id}/events';
  const rawPath = `/v1/candidates/${id}/events`;
  const query = a.query ?? {};
  return {
    version: '2.0', routeKey: route, rawPath, rawQueryString: new URLSearchParams(query).toString(), headers: { 'content-type': 'application/json', ...(a.headers ?? {}) },
    ...(Object.keys(query).length ? { queryStringParameters: query } : {}), pathParameters: { id },
    requestContext: {
      http: { method: 'GET', path: rawPath, protocol: 'HTTP/1.1', sourceIp: '198.51.100.32', userAgent: 'nh-332-acceptance' }, routeKey: route, stage: '$default',
      authorizer: { jwt: { claims: claimsOf(who), scopes: null } },
    },
    isBase64Encoded: false,
  };
}
/** GET /v1/candidates/{id}/events as `who`, in a fresh Node process. */
export function historyAs(who: Who, id: string, a: Ask = {}): Run {
  const dir = mkdtempSync(join(tmpdir(), 'nh-332-'));
  const worldFile = join(dir, 'world.json');
  writeFileSync(worldFile, JSON.stringify({ indexes: INDEXES, tables: tables(), secrets: {}, pageSize: 50, cognito: pool() }));
  const eventFile = join(dir, 'event.json');
  writeFileSync(eventFile, JSON.stringify(eventOf(who, id, a)));
  const out = execFileSync(process.execPath, ['--no-warnings', '--require', join(FAKE_AWS, 'cjs-hook.cjs'), '--import', join(FAKE_AWS, 'register.mjs'), join(FAKE_AWS, 'run.mjs'), fileOf('getCandidateEvents'), eventFile], {
    cwd: dir, encoding: 'utf8', timeout: 45_000, maxBuffer: 32 * 1024 * 1024,
    env: { PATH: process.env['PATH'] ?? '', TEN03_WORLD: worldFile, AWS_REGION: 'af-south-1', AWS_ACCESS_KEY_ID: 'nh332-fake', AWS_SECRET_ACCESS_KEY: 'nh332-fake', POWERTOOLS_DEV: 'false', POWERTOOLS_TRACE_ENABLED: 'false', ...settings() },
  });
  const line = out.split('\n').find((l) => l.startsWith('@@TEN03@@'));
  if (!line) throw new Error(`the run printed no result:\n${out.slice(-2000)}`);
  const r = JSON.parse(line.slice('@@TEN03@@'.length));
  return { response: r.response, error: r.error, calls: r.calls };
}

// ---------------------------------------------------------------- reading a run

export const describe = (r: Run) => (r.error ? `the Lambda threw ${r.error.name}: ${r.error.message.slice(0, 200)}` : `${statusOf(r as any)} ${String(r.response?.body ?? '').slice(0, 300)}`);
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
/**
 * A run's AWS calls as sorted lines: service, operation, table, index, key names, and the sign-in ids the request names (so a name lookup
 * says whose name it asked for). Log lines are not AWS calls.
 */
export function awsCalls(r: Run): string[] {
  return r.calls.filter((c) => c.service !== 'log' && c.service !== 'console').map((c) => {
    const ids = [...new Set(JSON.stringify(c.input ?? {}).match(UUID) ?? [])].sort().join(',');
    const keys = Object.keys(c.input?.ExpressionAttributeValues ?? c.input?.Key ?? {}).sort().join(',');
    return [c.service, c.op ?? '', c.table ?? c.input?.TableName ?? '', c.input?.IndexName ?? '', keys ? `keys:${keys}` : '', ids ? `ids:${ids}` : ''].join(' ').replace(/\s+/g, ' ').trim();
  }).sort();
}

// ---------------------------------------------------------------- what the base answers (recorded, AC-1 to AC-5)

/**
 * The answers and AWS call lists of the base's getCandidateEvents on this world: develop with NH-385's build (feat/nh-385 dbf8178,
 * PR 834, not yet merged when this was written), recorded once by running that code (kit: onboarding-cards/nh-332/record-base.spec.ts.txt),
 * never the NH-332 build. Keys: `${caller}:${candidate}` and `${caller}:${candidate}:forged`.
 */
export const EXPECTED: { recorded_on: string; bodies: Record<string, any>; statuses: Record<string, number>; calls: Record<string, string[]> } =
  JSON.parse(readFileSync(join(__dirname, 'expected-base.json'), 'utf8'));
