import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { REPO } from '../infra-harness';
import { callOf, type Call } from '../nh-458/calls';
import { A, B, CALLERS, ENV, WORLD, company, eventOf, makeCaller, person, type Caller, type Fail, type Result, type Row, type Rows, type Send } from '../nh-458/world';

/**
 * NH-469 (HD-12): the made-up companies the topics, groups, "people" and "today" calls run against. Every company, person and word is invented.
 * The stand-in AWS is nh-458's: it refuses whatever the calling function's own role refuses.
 */
export { A, B };
/** Four moments: a question from before, the first save, a question from after, a later save. */
export const T = { before: '2027-01-08T08:00:00.000Z', save: '2027-01-08T09:00:00.000Z', after: '2027-01-08T10:00:00.000Z', later: '2027-01-08T11:00:00.000Z', last: '2027-01-08T12:00:00.000Z', end: '2027-01-08T13:00:00.000Z' };
/** Long ago, on rows a story starts with. */
export const OLD = '2027-01-04T06:00:00.000Z';

const who = (n: string, groups: string[] = ['employee']): Caller => makeCaller(n, groups);
export const WHO = {
  admin: CALLERS.admin, hr: CALLERS.hr, hrAdmin: CALLERS.hrAdmin, emp: CALLERS.emp, emp2: CALLERS.emp2, manager: CALLERS.manager,
  named: CALLERS.named, other: who('other'), noRecord: CALLERS.noRecord, leaver: CALLERS.leaver,
  adminB: makeCaller('admin', ['admin'], { tenant: B, sub: 'sub-admin-b', person: 'admin-b' }),
  empB: makeCaller('emp', ['employee'], { tenant: B, sub: 'sub-emp-b', person: 'emp-b' }),
} satisfies Record<string, Caller>;

/** Someone in the employee store, with any of their fields changed. */
export const someone = (tenant: string, id: string, more: Record<string, unknown> & { sub?: string } = {}): Row => {
  const { sub = `sub-${id}`, ...fields } = more;
  return { ...person(tenant, { id, sub, status: fields['status'] as string | undefined }), ...fields } as Row;
};
export const personKey = (tenant: string, id: string) => ({ pk: `TENANT#${tenant}#PERSON#${id}`, sk: 'PROFILE' });
/** Beside nh-458's people: one with no sign-in, a second one to name, and people only company B has. */
const EXTRA: Row[] = [
  someone(A, 'nosign-a', { sub: '' }), someone(A, 'second-a'), someone(A, 'third-a'),
  someone(B, 'admin-b'), someone(B, 'only-b'),
];
export const ONLY_IN = { a: 'second-a', b: 'only-b' };

export type Desk = Row[];
export type World = { now: string; tables: { help_desk: Row[]; core_people: Row[]; tenants: Row[] }; users: unknown[] };
export function worldOf(desk: Desk, people: Row[] = [], only = false): World {
  // A person given by a story replaces the one of the same key.
  const base = [...new Map((only ? people : [...(WORLD.tables.core_people as Row[]), ...EXTRA, ...people]).map((r) => [`${r.pk}|${r.sk}`, r])).values()];
  return {
    now: T.save,
    tables: {
      help_desk: desk, core_people: base,
      tenants: [...(WORLD.tables.tenants as Row[]).filter((r) => r.sk !== 'PROFILE'), company(A, { country: 'ZA' }), company(B, { country: 'ZA' })],
    },
    users: WORLD.users,
  };
}

// ---------------------------------------------------------------- the calls

type Fn = 'helpDeskHr' | 'helpDeskMe';
export type Step = { fn: Fn; event?: unknown; now?: string; race?: Row[]; fail?: Fail; put?: Rows; remove?: Partial<Record<string, { pk: string; sk: string }[]>>; pageSize?: number; module?: string; call?: string; args?: unknown[] };
export type Played = Result & { rows: Row[]; most: number };
const go = (c: Call, by: Caller, s: Send = {}, more: Partial<Step> = {}): Step => ({ fn: c.fn as Fn, event: eventOf(c, by, s), ...more });
const C = {
  all: callOf('GET', '/settings'), one: callOf('GET', '/settings/{type}'), put: callOf('PUT', '/settings/{type}'),
  versions: callOf('GET', '/settings/{type}/versions'), standard: callOf('POST', '/settings/{type}/standard'),
  people: callOf('GET', '/people'), today: callOf('GET', '/today'), question: callOf('GET', '/hr/questions/{id}'), items: callOf('GET', '/hr/items'),
};
export const getAll = (by: Caller = WHO.admin, more: Partial<Step> = {}) => go(C.all, by, {}, more);
export const getOne = (type: string, by: Caller = WHO.admin, more: Partial<Step> = {}, s: Send = {}) => go(C.one, by, { type, ...s }, more);
export const put = (type: string, expected: number, value: unknown, by: Caller = WHO.admin, more: Partial<Step> = {}, s: Send = {}) =>
  go(C.put, by, { type, body: { expected_version: expected, value }, ...s }, more);
export const versions = (type: string, by: Caller = WHO.admin, more: Partial<Step> = {}) => go(C.versions, by, { type }, more);
export const standard = (type: string, expected: number, by: Caller = WHO.admin, more: Partial<Step> = {}) => go(C.standard, by, { type, body: { expected_version: expected } }, more);
export const people = (q: string | undefined, by: Caller = WHO.admin, more: Partial<Step> = {}, s: Send = {}) => go(C.people, by, { ...s, query: { ...(q === undefined ? {} : { q }), ...s.query } }, more);
export const today = (by: Caller, more: Partial<Step> = {}, s: Send = {}) => go(C.today, by, s, more);
export const read = (id: string, by: Caller, more: Partial<Step> = {}) => go(C.question, by, { id }, more);
export const library = (by: Caller) => go(C.items, by);

const PLAY = join(__dirname, 'play.mjs');
const REGISTER = join(__dirname, '..', 'nh-458', 'stand-in', 'register.mjs');
/** Runs the steps in order, in one warm process, on one set of tables that each step may change. */
export function play(steps: Step[], desk: Desk = [], folk: Row[] = [], only = false): Played[] {
  const r = spawnSync(process.execPath, ['--no-warnings', '--import', REGISTER, PLAY], {
    cwd: REPO, encoding: 'utf8', maxBuffer: 512 * 1024 * 1024, timeout: 150_000,
    input: JSON.stringify({ repo: REPO, envs: ENV, world: worldOf(desk, folk, only), steps }),
  });
  const last = r.stdout?.trim().split('\n').at(-1) ?? '';
  try { return JSON.parse(last) as Played[]; } catch { throw new Error(`the stand-in run did not finish: ${(r.stderr ?? '').slice(0, 1500)}`); }
}

// ---------------------------------------------------------------- rows a story may start with

const six = (n: number) => String(n).padStart(6, '0');
/** A saved setting (NH-458 2.3): its ACTIVE row and its version rows, oldest value first. */
export function saved(tenant: string, type: 'TOPICS' | 'GROUPS' | 'STAND_INS' | 'OPEN' | 'TIMES' | 'PRIVATE', value: unknown, more: { by?: string | null; at?: string; older?: { value: unknown; by?: string }[] } = {}): Row[] {
  const all = [...(more.older ?? []), { value, by: more.by === undefined ? `sub-admin-${tenant === A ? 'a' : 'b'}` : more.by }];
  const row = (sk: string, i: number): Row => ({ pk: `TENANT#${tenant}#SETTINGS`, sk, tenant_id: tenant, version: i + 1, ...(all[i]!.by === null ? {} : { saved_by: all[i]!.by ?? 'sub-admin-a' }), saved_at: more.at ?? OLD, value: all[i]!.value });
  return [row(`${type}#ACTIVE`, all.length - 1), ...all.map((_v, i) => row(`${type}#V#${six(i + 1)}`, i))];
}

// ---------------------------------------------------------------- reading an answer

export const statusOf = (r: Played): number | string => (r.threw ? `threw ${r.threw.name}` : r.value?.statusCode);
export const bodyOf = (r: Played): any => { try { return JSON.parse(r.value?.body); } catch { return r.value?.body; } };
export const writes = (r: Played) => r.calls.filter((c) => c.write);
/** One setting out of a one-setting answer (T-460.1: the setting itself, or under `setting`, or under `settings.<word>`). */
export function oneOf(r: Played, word: string): any {
  const b = bodyOf(r);
  if (b && typeof b === 'object' && 'version' in b && 'value' in b) return b;
  if (b?.setting && typeof b.setting === 'object') return b.setting;
  return b?.settings?.[word];
}
/** The ACTIVE row of one setting in the table after a step. */
export const active = (r: Played, type: string, tenant = A): any => r.rows.find((x) => x.pk === `TENANT#${tenant}#SETTINGS` && x.sk === `${type}#ACTIVE`);
export const settingRows = (r: Played, tenant = A): Row[] => r.rows.filter((x) => x.pk === `TENANT#${tenant}#SETTINGS`);
/** Reads of the people table, and the records or index they were for. */
export const peopleReads = (r: Played) => r.calls.filter((c) => c.service === 'dynamodb' && /core-people/.test(String(c.input?.TableName ?? '')));
