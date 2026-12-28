import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { REPO } from '../infra-harness';
import type { Call, Fn } from './calls';

/**
 * NH-458: the made-up companies the functions run against, and the helpers that send them a request. Every person and word is invented.
 * Company A has one of everything a later card needs (a published version with its file, a message, a file and a note on the question, an
 * upload with its stored file), so "allowed" stays true when the calls are filled in (D-458.9). Company B has rows with the same ids.
 */
export const A = 'ten_a4580c0mpanya000000000000a';
export const B = 'ten_b4580c0mpanyb000000000000b';
/** The company the old-rows rule belongs to; nobody here is in it, so the rule can never hide a missing check. */
const LEGACY = 'ten_l4580c0mpany1000000000000l';
export const NOW = '2027-01-08T09:00:00.000Z';
export const DAY = { mon: '2027-01-04', tue: '2027-01-05', wed: '2027-01-06', thu: '2027-01-07', fri: '2027-01-08' };
export const at = (day: keyof typeof DAY, time = '08:00') => `${DAY[day]}T${time}:00.000Z`;

export type Row = Record<string, unknown> & { pk: string; sk: string };
export type Table = 'help_desk' | 'core_people' | 'tenants';
export type Rows = Partial<Record<Table, Row[]>>;
type User = { sub: string; email: string; groups: string[]; enabled?: boolean };

const T = (tenant: string, ...rest: string[]) => ['TENANT', tenant, ...rest].join('#');
/** Words that are only in company A's rows, or only in B's: they may never turn up in the other's answer or in any log line. */
export const mark = (tenant: string) => (tenant === A ? 'MARK-OF-A' : 'MARK-OF-B');
const PRIVATE = (tenant: string) => ({ bank_account: `${mark(tenant)}-bank`, id_number: `${mark(tenant)}-id` });

// ---------------------------------------------------------------- people

export type Person = { id: string; sub: string; department?: string | null; status?: string; key?: string; sk?: string };
export const person = (tenant: string, p: Person): Row => ({
  pk: p.key ?? T(tenant, 'PERSON', p.id), sk: p.sk ?? 'PROFILE', kind: 'PROFILE', tenant_id: tenant, person_id: p.id, first_name: `First-${p.id}`, last_name: `${mark(tenant)}-${p.id}`,
  status: p.status ?? 'ACTIVE', ...(p.department === null ? {} : { department: p.department ?? 'Kitchen' }), job_title: 'Baker', work_email: `${p.id}@nh458.example`, list_key: `ACTIVE#${p.id}`,
  ...(p.sub ? { user_sub: p.sub } : {}), version: 1, ...PRIVATE(tenant),
});
const member = (sub: string, tenant: string): Row => ({ pk: `USER#${sub}`, sk: `TENANT#${tenant}`, tenant_id: tenant, created_at: at('mon') });
export const company = (tenant: string, more: Record<string, unknown> = {}): Row => ({
  pk: T(tenant), sk: 'PROFILE', tenant_id: tenant, name: `Company ${mark(tenant)}`, status: 'ACTIVE', modules: ['help_desk', 'onboarding'], created_at: at('mon'), ...more,
});

/** Everyone who calls. `groups` and the company are in the token; the records are in the employee store. */
export type Caller = { name: string; sub: string; tenant: string | null; groups: string[]; claims?: Record<string, unknown>; person?: string };
const who = (name: string, groups: string[], more: Partial<Caller> = {}): Caller => ({ name, sub: `sub-${name}-a`, tenant: A, groups, person: `${name}-a`, ...more });
export const CALLERS = {
  noCompany: who('emp', ['employee'], { tenant: null }),
  accessToken: who('hr', ['hr_staff'], { claims: { token_use: 'access' } }),
  noRecord: who('norecord', ['employee'], { person: undefined }),
  emp: who('emp', ['employee']),
  emp2: who('emp2', ['employee']),
  leaver: who('leaver', ['employee']),
  withdrawn: who('withdrawn', ['employee']),
  double: who('double', ['employee']),
  manager: who('manager', ['manager']),
  hr: who('hr', ['hr_staff']),
  admin: who('admin', ['admin']),
  hrAdmin: who('hradmin', ['hr_staff', 'admin']),
  guest: who('guest', ['guest']),
  named: who('named', ['employee']),
  handed: who('handed', ['employee']),
  hrB: who('hr', ['hr_staff'], { sub: 'sub-hr-b', tenant: B, person: 'hr-b' }),
} satisfies Record<string, Caller>;
export type CallerName = keyof typeof CALLERS;
export const makeCaller = who;

const PEOPLE_A: Person[] = [
  ...['emp', 'emp2', 'manager', 'hr', 'hr2', 'admin', 'hradmin', 'guest', 'named', 'handed', 'other'].map((n) => ({ id: `${n}-a`, sub: `sub-${n}-a` })),
  { id: 'leaver-a', sub: 'sub-leaver-a', status: 'LEFT' }, { id: 'withdrawn-a', sub: 'sub-withdrawn-a', status: 'WITHDRAWN' },
  { id: 'double-a', sub: 'sub-double-a' }, { id: 'double2-a', sub: 'sub-double-a' },
];
const PEOPLE_B: Person[] = ['emp', 'hr'].map((n) => ({ id: `${n}-b`, sub: `sub-${n}-b` }));
/** HR people of B fill the first page of the sign-in list, so a reader of one page misses A's. */
const FILL = Array.from({ length: 70 }, (_x, i) => `sub-fill${i}-b`);
export const USERS: User[] = [
  ...FILL.map((sub) => ({ sub, email: `${sub}@nh458.example`, groups: ['hr_staff'] })),
  ...['hr-a', 'hr2-a', 'hradmin-a', 'hr-b'].map((n) => ({ sub: `sub-${n}`, email: `${n}@nh458.example`, groups: ['hr_staff'] })),
  { sub: 'sub-off-a', email: 'off-a@nh458.example', groups: ['hr_staff'], enabled: false },
  { sub: 'sub-nowhere', email: 'nowhere@nh458.example', groups: ['hr_staff'] },
  { sub: 'sub-emp-a', email: 'emp-a@nh458.example', groups: ['employee'] },
];

// ---------------------------------------------------------------- help desk rows

const stamp = (tenant: string) => ({ tenant_id: tenant, note_of_test: mark(tenant) });
export const setting = (tenant: string, type: string, value: Record<string, unknown>): Row[] => ['ACTIVE', 'V#000001'].map((sk) => ({
  pk: T(tenant, 'SETTINGS'), sk: `${type}#${sk}`, ...stamp(tenant), version: 1, saved_by: 'admin-a', saved_at: at('mon'), value,
}));
export type Answerer = { kind: 'person' | 'group'; id: string; since: string };
export const topics = (tenant: string, list: Record<string, Answerer[]>): Row[] => setting(tenant, 'TOPICS', { topics: Object.entries(list).map(([id, answerers]) => ({ id, name: `${mark(tenant)} ${id}`, answerers })) });
export const byName = (id: string, since: string): Answerer => ({ kind: 'person', id, since });
export const byGroup = (id: string, since: string): Answerer => ({ kind: 'group', id, since });
export const groups = (tenant: string, list: Record<string, { person_id: string; since: string }[]>): Row[] => setting(tenant, 'GROUPS', { groups: Object.entries(list).map(([id, members]) => ({ id, name: id, members })) });
export const standIns = (tenant: string, list: { away_id: string; person_id: string; from: string; to: string; since: string }[]): Row[] => setting(tenant, 'STAND_INS', { stand_ins: list });
export const open = (tenant: string, value: boolean): Row[] => setting(tenant, 'OPEN', { open: value });

export type Head = { asker?: string; topic?: string; since?: string; handed?: string; limit?: string[] };
/** A whole question: its head, a message, a file that is in the store, and a note of HR's. */
export function question(tenant: string, id: string, h: Head = {}): Row[] {
  const end = tenant === A ? 'a' : 'b';
  const asker = h.asker ?? `emp-${end}`;
  const since = h.since ?? at('wed');
  return [
    {
      pk: T(tenant, 'Q', id), sk: 'HEAD', ...stamp(tenant), question_id: id, asker_id: asker, topic_id: h.topic ?? 'pay', topic_since: since, state: 'WAITING', version: 1, asked_at: since, waiting_since: since,
      ...(h.handed ? { handed_to: h.handed } : {}), ...(h.limit ? { limit: h.limit } : {}),
      hr_pk: T(tenant, 'STATE', 'WAITING'), hr_sk: `${since}#${id}`, person_pk: T(tenant, 'ASKER', asker), person_sk: `${since}#${id}`,
    },
    { pk: T(tenant, 'Q', id), sk: `MSG#${since}#m-1`, ...stamp(tenant), question_id: id, message_id: 'm-1', by: asker, at: since, words: `Words of ${mark(tenant)}`, files: ['f-1'] },
    { pk: T(tenant, 'Q', id), sk: 'FILE#f-1', ...stamp(tenant), question_id: id, file_id: 'f-1', name: 'payslip.pdf', type: 'application/pdf', size: 20, key: `help-desk/${tenant}/questions/${id}/f-1` },
    { pk: T(tenant, 'QHR', id), sk: `NOTE#${since}#n-1`, ...stamp(tenant), question_id: id, note_id: 'n-1', by: `hr-${end}`, at: since, words: `Note of ${mark(tenant)}` },
  ];
}
export type Audience = Record<string, unknown>;
export function item(tenant: string, id: string, state = 'PUBLISHED', audience: Audience = { kind: 'all' }): Row[] {
  const file = { file_id: 'f-1', name: 'guide.pdf', type: 'application/pdf', size: 20, key: `help-desk/${tenant}/items/${id}/f-1` };
  const body = { item_id: id, kind: 'file', title: `Title of ${mark(tenant)}`, words: `Words of ${mark(tenant)}`, topic_id: 'pay', audience, file, owner_id: 'hr-a', review_on: '2027-06-01' };
  return [
    { pk: T(tenant, 'ITEMS'), sk: `ITEM#${id}`, ...stamp(tenant), ...body, state, version: 1, published_version: 1 },
    { pk: T(tenant, 'ITEM', id), sk: 'V#0001', ...stamp(tenant), ...body, version: 1, published_at: at('mon'), published_by: 'hr-a' },
  ];
}
const upload = (tenant: string, id: string, sub: string): Row => ({
  pk: T(tenant, 'UPLOADS'), sk: `UP#${id}`, ...stamp(tenant), upload_id: id, maker_sub: sub, for: 'sheet', name: 'answers.csv', type: 'text/csv', size: 40, state: 'WAITING',
  key: `help-desk-incoming/${tenant}/${id}`, created_at: NOW, expires_at: Math.floor(Date.parse(NOW) / 1000) + 86_400,
});

const ITEMS: [string, string?, Audience?][] = [
  ['i-1'], ['i-own', 'PUBLISHED', { kind: 'department', department: 'Kitchen' }], ['i-other', 'PUBLISHED', { kind: 'department', department: 'Front desk' }],
  ['i-near', 'PUBLISHED', { kind: 'department', department: 'kitchen' }], ['i-nodept', 'PUBLISHED', { kind: 'department' }],
  ['i-hr', 'PUBLISHED', { kind: 'hr' }], ['i-draft', 'DRAFT'], ['i-off', 'OFF'], ['i-odd', 'PUBLISHED', { kind: 'managers' }], ['i-noaudience', 'PUBLISHED', {}], ['i-oddstate', 'LIVE'],
];
/** In company A only: ids that company B sends (AC-4). */
export const ONLY_A = { item: 'i-only', question: 'q-only', upload: 'up-only' };
const filesOf = (rows: Row[], uploads: Row[]) => Object.fromEntries([
  ...rows.flatMap((r) => [r['key'], (r['file'] as { key?: string } | undefined)?.key]).filter((k): k is string => typeof k === 'string').map((k) => [k, { type: 'application/pdf', body: Buffer.from('%PDF-1.4 made up %%EOF').toString('base64') }]),
  ...uploads.map((u) => [u['key'], { type: 'text/csv', body: Buffer.from('Question,Answer\nTest question,Test answer\n').toString('base64') }]),
]);

const UPLOADS = [upload(A, 'up-1', 'sub-emp-a'), upload(A, ONLY_A.upload, 'sub-emp-a'), upload(B, 'up-1', 'sub-hr-b')];
const DESK: Row[] = [
  ...open(A, true), ...topics(A, { pay: [byName('named-a', at('tue'))], leave: [] }), ...open(B, true), ...topics(B, { pay: [] }),
  ...question(A, 'q-1', { handed: 'handed-a' }), ...question(A, ONLY_A.question, { handed: 'handed-a' }), ...question(B, 'q-1'),
  ...ITEMS.flatMap(([id, state, audience]) => item(A, id, state, audience)), ...item(A, ONLY_A.item), ...item(B, 'i-1'),
  ...UPLOADS,
];
export const WORLD = {
  now: NOW,
  tables: {
    help_desk: DESK,
    core_people: [...PEOPLE_A.map((p) => person(A, p)), ...PEOPLE_B.map((p) => person(B, p))],
    tenants: [
      company(A), company(B),
      ...[...PEOPLE_A.map((p) => p.sub), 'sub-norecord-a', 'sub-off-a'].map((s) => member(s, A)), ...[...PEOPLE_B.map((p) => p.sub), ...FILL].map((s) => member(s, B)),
    ],
  } as Record<Table, Row[]>,
  users: USERS,
  files: filesOf(DESK, UPLOADS),
};

// ---------------------------------------------------------------- sending a request

export type Fail = { op: string; table?: Table; has?: string; secret?: string };
export type Step = {
  fn: Fn; event?: unknown; now?: string; put?: Rows; remove?: Partial<Record<Table, { pk: string; sk: string }[]>>; users?: User[]; fail?: Fail; pageSize?: number;
  module?: string; call?: string; args?: unknown[];
};
export type AwsCall = { service: string; op: string; input: any; write: boolean; error?: string; ai?: boolean };
export type Result = { value: any; names?: string[]; threw?: { name: string; message: string }; calls: AwsCall[]; lines: { level: string; text: string }[] };

/** The settings each function has on AWS (T-458.3; AC-12 checks the Terraform gives exactly these names). */
const COMMON = { HELP_DESK_TABLE: 'naleko-people-test-help-desk', TENANTS_TABLE: 'naleko-people-test-tenants', UPLOAD_BUCKET: 'test-uploads', LEGACY_TENANT_ID: LEGACY };
const PEOPLE_ENV = { CORE_PEOPLE_TABLE: 'naleko-people-test-core-people' };
export const ENV: Record<Fn, Record<string, string>> = {
  helpDeskMe: { ...COMMON, ...PEOPLE_ENV },
  helpDeskHr: {
    ...COMMON, ...PEOPLE_ENV, COGNITO_POOL_ID: 'af-south-1_test458', POSTMARK_API_TOKEN: 'test', POSTMARK_SENDER_EMAIL: 'sender@nh458.example', HELP_DESK_EMAIL_MODE: 'TEST_ADDRESS', HELP_DESK_TEST_EMAIL: 'test@nh458.example',
  },
  helpDeskReader: COMMON,
};
const RUN = join(__dirname, 'stand-in', 'run.mjs');
const REGISTER = join(__dirname, 'stand-in', 'register.mjs');

/** Runs the steps in order, one warm process for each function. A step that changes the company list gets its own: that answer may be kept for a minute (modules.mjs). */
export function run(steps: Step[]): Result[] {
  const sets = new Map<string, number[]>();
  steps.forEach((s, i) => {
    const key = `${s.fn} ${JSON.stringify([s.put?.tenants, s.remove?.tenants, s.fail?.table === 'tenants' ? s.fail : null])}`;
    sets.set(key, [...(sets.get(key) ?? []), i]);
  });
  const out: Result[] = new Array(steps.length);
  for (const list of sets.values()) {
    const fn = steps[list[0]!]!.fn;
    const r = spawnSync(process.execPath, ['--no-warnings', '--import', REGISTER, RUN], {
      cwd: REPO, encoding: 'utf8', maxBuffer: 512 * 1024 * 1024, timeout: 150_000,
      input: JSON.stringify({ fn, repo: REPO, env: { ...ENV[fn], AWS_REGION: 'af-south-1', AWS_LAMBDA_FUNCTION_NAME: fn }, world: WORLD, steps: list.map((i) => steps[i]) }),
    });
    const last = r.stdout?.trim().split('\n').at(-1) ?? '';
    let results: Result[];
    try { results = JSON.parse(last) as Result[]; } catch { throw new Error(`the stand-in run of ${fn} did not finish: ${(r.stderr ?? '').slice(0, 1500)}`); }
    list.forEach((i, n) => { out[i] = results[n]!; });
  }
  return out;
}

export type Send = { id?: string; type?: string; body?: unknown; query?: Record<string, string>; headers?: Record<string, string>; path?: Record<string, string>; claims?: Record<string, unknown> };
const IDS = { item: 'i-1', question: 'q-1', upload: 'up-1' };
/** The request API Gateway hands over (payload 2.0), with the caller's token already checked. */
export function eventOf(c: Call, by: Caller, s: Send = {}): Record<string, unknown> {
  const path: Record<string, string> = {
    ...(c.id ? { id: s.id ?? IDS[c.id] } : {}), ...(c.path.includes('{fileId}') ? { fileId: 'f-1' } : {}), ...(c.path.includes('{type}') ? { type: s.type ?? 'topics' } : {}), ...s.path,
  };
  const raw = c.path.replace(/\{(\w+)\}/g, (_m, k: string) => encodeURIComponent(path[k] ?? ''));
  const body = s.body ?? c.body;
  return {
    version: '2.0', routeKey: c.key, rawPath: raw, rawQueryString: '', headers: { 'content-type': 'application/json', ...s.headers }, pathParameters: path,
    queryStringParameters: { ...(c.path.endsWith('/search') ? { q: 'pay' } : {}), ...s.query }, isBase64Encoded: false, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    requestContext: {
      http: { method: c.method, path: raw }, routeKey: c.key, stage: '$default',
      authorizer: {
        jwt: {
          claims: {
            sub: by.sub, email: `${by.sub}@nh458.example`, email_verified: 'true', token_use: 'id', ...(by.groups.length ? { 'cognito:groups': `[${by.groups.join(' ')}]` } : {}),
            ...(by.tenant ? { tenant_id: by.tenant } : {}), ...by.claims, ...s.claims,
          },
          scopes: null,
        },
      },
    },
  };
}
export const step = (c: Call, by: Caller, s: Send = {}, more: Partial<Step> = {}): Step => ({ fn: c.fn, event: eventOf(c, by, s), ...more });

// ---------------------------------------------------------------- reading a result

export const statusOf = (r: Result): number | 'threw' => (r.threw ? 'threw' : r.value?.statusCode);
export const bodyOf = (r: Result): any => { try { return JSON.parse(r.value?.body); } catch { return r.value?.body; } };
/** "Allowed" (D-458.9): it was not refused and nothing was thrown. What it answers instead is a later card's business, so no test here says 501. */
export const allowed = (r: Result): boolean => !r.threw && typeof r.value?.statusCode === 'number' && ![401, 403, 404].includes(r.value.statusCode);
/** One word for an answer: allowed, 403, 403 NOT_OPEN, 404, or "threw …". */
export function verdict(r: Result): string {
  if (r.threw) return `threw ${r.threw.name} ${r.threw.message.slice(0, 160)}`;
  if (allowed(r)) return 'allowed';
  const code = bodyOf(r)?.error;
  return `${r.value?.statusCode}${code === 'NOT_OPEN' || code === 'NO_RECORD' ? ` ${code}` : ''}`;
}
export const writes = (r: Result) => r.calls.filter((c) => c.write);
/** Every key value a request sends to a table, with the field it is for. */
export function keysOf(c: AwsCall): { table: string; index?: string; field: string; value: string }[] {
  if (c.service !== 'dynamodb') return [];
  const parts: any[] = c.input.TransactItems ? c.input.TransactItems.flatMap((t: object) => Object.values(t)) : [c.input];
  return parts.flatMap((i) => {
    const base = { table: String(i.TableName ?? ''), ...(i.IndexName ? { index: String(i.IndexName) } : {}) };
    const fixed = Object.entries({ ...(i.Key ?? {}), ...Object.fromEntries(Object.entries(i.Item ?? {}).filter(([k]) => /^(pk|sk|\w+_pk|\w+_sk)$/.test(k))) }).map(([field, v]: [string, any]) => ({ ...base, field, value: String(v?.S ?? '') }));
    const asked = [...String(i.KeyConditionExpression ?? '').matchAll(/(#?\w+)\s*(?:=|,)\s*(:\w+)/g)].map((m) => ({ ...base, field: i.ExpressionAttributeNames?.[m[1]!] ?? m[1]!, value: String(i.ExpressionAttributeValues?.[m[2]!]?.S ?? '') }));
    return [...fixed, ...asked];
  });
}
