import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  A, B, C_OFF, BUCKET, STATE, ROLES, TENANTS, REPO, POOL, ROLE, av, plain, rowsOf, baseTables, candidate, settings, cognitoUsers, handlerOf, scheduleEvent,
  type Call, type Row, type Tables, type S3World,
} from '../rec-08/harness';

/**
 * NH-321 step A: the world of the CV tests. Everything here is data and plumbing; the rules live in nh-321.spec.ts.
 *
 * It is REC-08's world (support/rec-08/harness.ts: companies A and B with Recruitment on, C with Recruitment off, their roles, settings and
 * member rows; REC-08's people), with the people and candidates below, run over ./fake-aws (a copy of REC-08's fake AWS, with code added
 * only: a versioned bucket that answers HeadObject and ranged GetObject from the bytes the test put there, the candidateCv role's S3 lines,
 * the real bucket's 403 for a missing key, and a hook that adds a file in the middle of a run). Each call runs the real handler once in a
 * fresh Node process. Nothing reaches AWS or any AI. Every company, person, file and address is invented test data.
 */
export { A, B, C_OFF, BUCKET, STATE, ROLES, TENANTS, REPO, ROLE, av, plain, rowsOf, scheduleEvent, type Call, type Row, type Tables, type S3World };
export const FAKE = join(__dirname, 'fake-aws');
export const CV_FN = 'candidateCv';
export const PRIVACY = 'recruitmentPrivacy';
export const RULES = 'evaluateIntelligenceRules';

// ---------------------------------------------------------------- people

type Person = { sub: string; userId: string; c: string; groups: string[]; first: string; last: string; email: string };
/** The callers. r1, hmA and adminA, empA, recB, adminB are REC-08's people; the rest are new. */
export const P = {
  r1: { sub: 'sub-r1-0001', userId: 'person-a-r1', c: A, groups: ['hr_staff', 'perm-recruitment'], first: 'Thandi', last: 'Mokoena', email: 'thandi.mokoena@bakery-a.example' },
  hmA: { sub: 'sub-hm-a-0004', userId: 'person-a-hm', c: A, groups: ['manager', 'perm-recruitment'], first: 'Sizwe', last: 'Ndlovu', email: 'sizwe.ndlovu@bakery-a.example' },
  /** A manager the candidate still names, while the role names hmA (F-2). */
  staleHm: { sub: 'sub-hm-a-0321', userId: 'person-a-hm-old', c: A, groups: ['manager', 'perm-recruitment'], first: 'Musa', last: 'Old', email: 'musa.old@bakery-a.example' },
  /** A manager who sits on the candidate's interview panel. */
  panel: { sub: 'sub-panel-a-0321', userId: 'person-a-panel', c: A, groups: ['manager', 'perm-recruitment'], first: 'Lindi', last: 'Panel', email: 'lindi.panel@bakery-a.example' },
  /** A manager with nothing to do with the candidate. */
  otherMgr: { sub: 'sub-mgr-a-0321', userId: 'person-a-mgr', c: A, groups: ['manager', 'perm-recruitment'], first: 'Peter', last: 'Other', email: 'peter.other@bakery-a.example' },
  empA: { sub: 'sub-emp-a-0006', userId: 'person-a-emp', c: A, groups: ['employee'], first: 'Kagiso', last: 'Molefe', email: 'kagiso.molefe@bakery-a.example' },
  adminA: { sub: 'sub-admin-a-0005', userId: 'person-a-admin', c: A, groups: ['admin'], first: 'Zodwa', last: 'Mthembu', email: 'zodwa.mthembu@bakery-a.example' },
  /** An admin who is also HR but has no Recruitment tick. */
  adminHrA: { sub: 'sub-admin-a-0321', userId: 'person-a-admin2', c: A, groups: ['admin', 'hr_staff'], first: 'Ruth', last: 'Admin', email: 'ruth.admin@bakery-a.example' },
  recB: { sub: 'sub-rec-b-0007', userId: 'person-b-rec', c: B, groups: ['hr_staff', 'perm-recruitment'], first: 'Bongani', last: 'Sithole', email: 'bongani.sithole@logistics-b.example' },
  hmB: { sub: 'sub-hm-b-0321', userId: 'person-b-hm', c: B, groups: ['manager', 'perm-recruitment'], first: 'Ntombi', last: 'Bee', email: 'ntombi.bee@logistics-b.example' },
  recOff: { sub: 'sub-rec-c-0321', userId: 'person-c-rec', c: C_OFF, groups: ['hr_staff', 'perm-recruitment'], first: 'Carl', last: 'Clerk', email: 'carl.clerk@clerks-c.example' },
} satisfies Record<string, Person>;
export type Who = keyof typeof P;
/** Everyone who is not a Recruiter of company A. */
export const NOT_RECRUITERS: Who[] = ['hmA', 'staleHm', 'panel', 'otherMgr', 'empA', 'adminA', 'adminHrA'];

export function claimsOf(who: Who, extra: Record<string, unknown> = {}): Record<string, unknown> {
  const p = P[who];
  return {
    sub: p.sub, user_id: p.userId, email: p.email, email_verified: 'true', given_name: p.first, family_name: p.last, token_use: 'id',
    'cognito:groups': `[${p.groups.join(' ')}]`, 'custom:isAdmin': 'false', 'custom:roles': '[]', tenant_id: p.c, iss: `https://cognito-idp.af-south-1.amazonaws.com/${POOL}`, ...extra,
  };
}

// ---------------------------------------------------------------- candidates and files

/** A candidate id in the stored format (CAND- and 26 upper-case letters or digits). */
export const cand = (n: string) => `CAND-${('01NH321' + n).toUpperCase().replace(/[^0-9A-Z]/g, '').padEnd(26, 'X').slice(0, 26)}`;
export const K = {
  main: cand('MAIN'), // A, role A (names hmA), hiringManagerId hmA, panel interview with `panel`
  stale: cand('STALE'), // A, role A (names hmA), but the candidate still names staleHm
  noRole: cand('NOROLE'), // A, no role_id, hiringManagerId hmA
  noTenant: cand('NOTENANT'), // no tenant_id (an old row)
  removing: cand('REMOVING'), // A, carries removing_at
  b: cand('BCAND'), // B
  off: cand('OFFCAND'), // C, Recruitment off
};
export const NAMES: Record<string, string> = {
  [K.main]: 'Ayanda Zulu', [K.stale]: 'Sipho Khumalo', [K.noRole]: 'Lerato Dlamini', [K.noTenant]: 'Thabo Nkosi', [K.removing]: 'Nomsa Mahlangu', [K.b]: 'Bongi Mokoena', [K.off]: 'Karabo Molefe',
};
/** The candidate's own folder. */
export const folderOf = (t: string, id: string) => `recruitment/${t}/candidates/${id}/`;
export const cvPrefixOf = (t: string, id: string) => `${folderOf(t, id)}cv/`;
/** A ULID (Crockford base 32, 26 characters), made from a number so tests can name many. */
export const ulidOf = (n: number) => `01JF${String(n).padStart(22, '0')}`;
export const keyOf = (t: string, id: string, n: number) => `${cvPrefixOf(t, id)}${ulidOf(n)}`;
export const PDF = 'application/pdf';
export const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

/** The world: REC-08's companies and roles, this card's people as members, and the candidates above. */
export function cvTables(): Tables {
  const t = baseTables(6, 12);
  for (const w of ['staleHm', 'panel', 'otherMgr', 'adminHrA', 'hmB', 'recOff'] as Who[]) t[TENANTS]!.push(av({ pk: `USER#${P[w].sub}`, sk: `TENANT#${P[w].c}`, tenant_id: P[w].c }));
  const add = (id: string, c: string | null, extra: Record<string, any> = {}) => t[STATE]!.push(candidate(id, NAMES[id]!, c, 'SCREENING', extra));
  add(K.main, A);
  add(K.stale, A, { hiringManagerId: P.staleHm.userId });
  add(K.noRole, A, { role_id: undefined });
  add(K.noTenant, null);
  add(K.removing, A, { removing_at: '2026-11-15T00:59:00.000Z' });
  add(K.b, B, { hiringManagerId: P.hmB.userId });
  add(K.off, C_OFF);
  // The role of company B names B's hiring manager.
  const roleB = t[ROLES]!.find((r) => r['sk']?.['S'] === `ROLE#${ROLE.b}`)!;
  roleB['hiring_manager_id'] = { S: P.hmB.userId };
  // `panel` sits on K.main's interview panel.
  t[STATE]!.push(av({ PK: `CANDIDATE#${K.main}`, SK: 'INTERVIEW#iv-nh321-0001', interviewId: 'iv-nh321-0001', candidateId: K.main, interviewType: 'TECHNICAL', status: 'SCHEDULED', panelMemberIds: [P.panel.userId], scheduledAt: '2026-11-20T09:00:00.000Z', tenant_id: A }));
  return t;
}
/** A CV row as the save writes it (for worlds that start with a CV). */
export function cvRow(t: string, id: string, key: string, versionId: string, o: { name?: string; type?: string; size?: number } = {}): Row {
  return av({ PK: `CANDIDATE#${id}`, SK: 'CV', tenant_id: t, candidate_id: id, key, version_id: versionId, file_name: o.name ?? 'Ayanda Zulu CV.pdf', content_type: o.type ?? PDF, size: o.size ?? 1200, added_at: '2026-11-10T08:00:00.000Z', added_by: P.r1.userId, added_by_name: 'Thandi Mokoena' });
}
export type Obj = { Key: string; VersionId: string; DeleteMarker?: boolean; ContentType?: string; Body?: string; Size?: number };
export const obj = (Key: string, VersionId: string, bytes: Buffer, ContentType = PDF): Obj => ({ Key, VersionId, ContentType, Body: bytes.toString('base64') });

// ---------------------------------------------------------------- runs

export type Run = { response?: any; responses?: any[]; error?: { name: string; message: string; stack: string }; calls: Call[]; tables: Tables; s3?: Record<string, Obj[]> };
export type World = { tables?: Tables; s3?: Record<string, Obj[]>; now?: string; fail?: unknown; s3Iam?: 'cv'; s3MissingAs?: '403'; onCall?: unknown[]; s3FailDelete?: { has: string; times?: number }; s3PageSize?: number };
export const NOW = '2026-11-15T01:00:00.000Z';

function tfIndexes(): { indexes: Record<string, string[]>; keysOnly: Record<string, string[]> } {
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
        indexes[name] = name === 'remove-on-index' && range ? [hash, range] : [hash];
        if (projection === 'KEYS_ONLY') keysOnly[name] = range ? [hash, range] : [hash];
      }
    }
  }
  return { indexes, keysOnly };
}
let TF: ReturnType<typeof tfIndexes> | undefined;

/** One run of a handler with one event (or { parallel: [...] }), in a fresh process, over the fake AWS. */
export function runEvent(handler: string, event: unknown, world: World = {}, env: Record<string, string | undefined> = {}): Run {
  TF ??= tfIndexes();
  const dir = mkdtempSync(join(tmpdir(), 'nh-321-'));
  const worldFile = join(dir, 'world.json');
  writeFileSync(worldFile, JSON.stringify({
    indexes: TF.indexes, keysOnly: TF.keysOnly, pageSize: 50, cognito: { users: cognitoUsers() }, secrets: {}, now: NOW,
    ...world, tables: structuredClone(world.tables ?? cvTables()), s3: structuredClone(world.s3 ?? { [BUCKET]: [] }),
  }));
  const eventFile = join(dir, 'event.json');
  writeFileSync(eventFile, JSON.stringify(event));
  const clean: Record<string, string> = {};
  for (const [k, v] of Object.entries(settings(env))) if (v !== undefined) clean[k] = v;
  const out = execFileSync(process.execPath, ['--no-warnings', '--require', join(FAKE, 'cjs-hook.cjs'), '--import', join(FAKE, 'register.mjs'), join(FAKE, 'run.mjs'), handlerOf(handler), eventFile], {
    cwd: dir, encoding: 'utf8', timeout: 90_000, maxBuffer: 64 * 1024 * 1024,
    env: { PATH: process.env['PATH'] ?? '', REC08_WORLD: worldFile, AWS_REGION: 'af-south-1', AWS_ACCESS_KEY_ID: 'nh321-fake', AWS_SECRET_ACCESS_KEY: 'nh321-fake', POWERTOOLS_DEV: 'false', POWERTOOLS_TRACE_ENABLED: 'false', ...clean },
  });
  const line = out.split('\n').find((l) => l.startsWith('@@REC08@@'));
  if (!line) throw new Error(`the run printed no result:\n${out.slice(-2000)}`);
  return JSON.parse(line.slice('@@REC08@@'.length));
}

export type Ask = { method: string; route: string; id: string; body?: unknown; query?: Record<string, string>; headers?: Record<string, string>; claims?: Record<string, unknown> };
/** An HTTP API (payload 2.0) event of a signed-in person. */
export function eventFor(who: Who, a: Ask): any {
  const path = a.route.replace('{id}', a.id);
  const routeKey = `${a.method} ${a.route}`;
  return {
    version: '2.0', routeKey, rawPath: path, rawQueryString: a.query ? new URLSearchParams(a.query).toString() : '',
    headers: { 'content-type': 'application/json', ...(a.headers ?? {}) }, ...(a.query ? { queryStringParameters: a.query } : {}), pathParameters: { id: a.id },
    requestContext: { http: { method: a.method, path, protocol: 'HTTP/1.1', sourceIp: '198.51.100.21', userAgent: 'nh-321-acceptance' }, routeKey, stage: '$default', authorizer: { jwt: { claims: claimsOf(who, a.claims ?? {}), scopes: null } } },
    ...(a.body === undefined ? {} : { body: typeof a.body === 'string' ? a.body : JSON.stringify(a.body) }), isBase64Encoded: false,
  };
}
export const R = {
  link: { method: 'POST', route: '/v1/candidates/{id}/cv/upload-link' },
  save: { method: 'PUT', route: '/v1/candidates/{id}/cv' },
  read: { method: 'GET', route: '/v1/candidates/{id}/cv' },
  open: { method: 'POST', route: '/v1/candidates/{id}/cv/open' },
  remove: { method: 'DELETE', route: '/v1/candidates/{id}/cv' },
} as const;
export type RouteName = keyof typeof R;
export const WRITES: RouteName[] = ['link', 'save', 'remove'];
export const READS: RouteName[] = ['read', 'open'];
/** One call of candidateCv, with the candidateCv role's S3 lines in the fake. */
export const cv = (who: Who, route: RouteName, id: string, o: { body?: unknown; query?: Record<string, string>; headers?: Record<string, string>; claims?: Record<string, unknown> } = {}, world: World = {}, env: Record<string, string | undefined> = {}): Run =>
  runEvent(CV_FN, eventFor(who, { ...R[route], id, ...o }), { s3Iam: 'cv', ...world }, env);
/** Several candidateCv calls at once, in one warm process. */
export const cvParallel = (events: any[], world: World = {}): Run => runEvent(CV_FN, { parallel: events }, { s3Iam: 'cv', ...world });

// ---------------------------------------------------------------- reading a run

export const statusOf = (r: { response?: any } | any) => Number((r?.response ?? r)?.statusCode);
export function bodyOf(r: { response?: any } | any): any {
  const res = r?.response ?? r;
  try { return JSON.parse(res?.body ?? 'null'); } catch { return res?.body; }
}
export const say = (r: Run) => (r.error ? `threw ${r.error.name}: ${r.error.message.slice(0, 300)}` : `${statusOf(r)} ${String(r.response?.body ?? '').slice(0, 300)}`);
export const WRITE_OPS = ['PutItem', 'UpdateItem', 'DeleteItem', 'BatchWriteItem', 'TransactWriteItems'];
export const dynamoOf = (r: { calls: Call[] }) => r.calls.filter((c) => c.service === 'dynamodb');
export const writesOf = (r: { calls: Call[] }) => dynamoOf(r).filter((c) => WRITE_OPS.includes(c.op!));
export const s3Of = (r: { calls: Call[] }) => r.calls.filter((c) => c.service === 's3' && !String(c.op).startsWith('presign:'));
export const signsOf = (r: { calls: Call[] }) => r.calls.filter((c) => c.service === 's3' && String(c.op).startsWith('presign:'));
/** Every call to an AWS fake (not a log line). */
export const awsOf = (r: { calls: Call[] }) => r.calls.filter((c) => c.service !== 'log' && c.service !== 'http');
export const logLines = (r: { calls: Call[] }) => r.calls.filter((c) => c.service === 'log').map((c) => `${c.message ?? ''}${c.extra === undefined ? '' : ' ' + JSON.stringify(c.extra)}`);
export const stateRows = (t: Tables) => rowsOf(t, STATE);
export const stateRow = (t: Tables, pk: string, sk: string) => stateRows(t).find((r) => r['PK'] === pk && r['SK'] === sk);
export const cvOf = (t: Tables, id: string) => stateRow(t, `CANDIDATE#${id}`, 'CV');
export const viewsOf = (t: Tables, tenant: string, id: string) => stateRows(t).filter((r) => r['PK'] === `TENANT#${tenant}#VIEWS#${id}`);
export const versions = (r: { s3?: Record<string, Obj[]> }, prefix = '') => (r.s3?.[BUCKET] ?? []).filter((o) => !o.DeleteMarker && o.Key.startsWith(prefix));
export const everything = (r: { s3?: Record<string, Obj[]> }, prefix = '') => (r.s3?.[BUCKET] ?? []).filter((o) => o.Key.startsWith(prefix));
/** The keys a run's S3 calls named (list prefixes, deletes, heads and reads). */
export function s3Names(r: { calls: Call[] }): string[] {
  return s3Of(r).flatMap((c) => [c.prefix, c.key, ...(c.keys ?? []).map((k: any) => k.key)].filter((x): x is string => typeof x === 'string'));
}
export const deletedOf = (r: { calls: Call[] }) => s3Of(r).flatMap((c) => (c.op === 'DeleteObjects' ? (c.keys ?? []).map((k: any) => `${k.key}@${k.versionId}`) : c.op === 'DeleteObject' ? [`${c.key}@${c.versionId}`] : []));
