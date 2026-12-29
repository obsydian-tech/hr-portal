import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { REPO } from '../infra-harness';
import { callOf } from '../nh-458/calls';
import { company, makeCaller, open, type Caller, type Row } from '../nh-458/world';
import {
  A, B, LONG_AGO, NOW, PAY, REGISTER, USERS, WHO as THEY, answered, bodyOf, by, human, nameOf, pk, q, statusOf, step, story, type Played as Old, type Q, type Step as OldStep,
} from '../nh-466/world';

/**
 * NH-472 (HD-15) step A: the made-up companies somebody leaves. The people, topics and questions are NH-466's; this file adds Zinhle and Nomsa, who answer
 * questions outside HR, their employment rows, the two people for private matters, the event and the timer, and three more companies for the daily run.
 * Every person and word is invented.
 */
export { A, B, LONG_AGO, NOW, PAY, open, answered, bodyOf, by, human, nameOf, pk, q, statusOf, type Caller, type Q, type Row };
export { LEAVE, LETTERS, OLD, topic, topics, assign, close, crew, events, headOf, hrSaid, limit, list, note, notes, one, reply, askBack, saved, standIns, type StandIn } from '../nh-466/world';

type User = { sub: string; email: string; groups: string[]; enabled?: boolean };
export type Step = OldStep & { users?: User[]; races?: Row[][]; slow?: number };
export type Played = Old;
/** Friday 8 January 2027 is the last day; the event comes in the night after it. NOW is Monday 11 January. */
export const LAST_DAY = '2027-01-08';

// ---------------------------------------------------------------- people
const who = (name: string, roles = ['employee']): Caller => makeCaller(name, roles, { tenant: A, sub: `sub-${name}-a`, person: `${name}-a` });
export const WHO = { ...THEY, zinhle: who('zinhle'), nomsa: who('nomsa'), thabo: who('thabo'), kagiso: who('kagiso') };
export const [ZINHLE, NOMSA, THABO, KAGISO] = ['zinhle-a', 'nomsa-a', 'thabo-a', 'kagiso-a'];
/** One employment row. No end date means nobody recorded one. */
export const job = (id: string, start: string, end?: string, tenant = A): Row => ({ pk: pk(tenant, 'PERSON', id), sk: `EMP#${start}`, kind: 'EMP', tenant_id: tenant, person_id: id, start_date: start, source: 'hire', ...(end ? { end_date: end, leave_reason: 'Planted reason to leave' } : {}) });
/** Somebody as they are after leaving: the sign-in is still on their record (NH-376 only switches it off). */
export const gone = (id: string, more: Record<string, unknown> = {}, tenant = A): Row => human(tenant, id, { status: 'LEFT', ...more });
export const here = (id: string, more: Record<string, unknown> = {}, tenant = A): Row => human(tenant, id, more);
export const CREW: Row[] = [ZINHLE, NOMSA, THABO, KAGISO].map((id) => here(id));
/** Zinhle after her last day, with an older job before this one. */
export const LEFT: Row[] = [gone(ZINHLE), job(ZINHLE, '2021-02-01', '2023-05-31'), job(ZINHLE, '2024-03-01', LAST_DAY)];

/** The sign-in list with these people in the HR group, out of it, or in it with their sign-in switched off. */
export const hrList = (change: Record<string, 'in' | 'out' | 'off'> = {}): User[] => [
  ...USERS.filter((u) => change[u.sub.replace(/^sub-/, '')] === undefined),
  ...Object.entries(change).filter(([, how]) => how !== 'out').map(([id, how]) => ({ sub: `sub-${id}`, email: `${id}@nh472.example`, groups: ['hr_staff'], enabled: how === 'in' })),
];

// ---------------------------------------------------------------- the work without a caller
export const leaving = (person_id: unknown = ZINHLE, more: Partial<Step> = {}, tenant_id: unknown = A): Step => ({
  fn: 'helpDeskHr', ...more,
  event: { version: '0', id: 'e-1', 'detail-type': 'person.left', source: 'naleko.people', account: '000000000000', time: NOW, region: 'af-south-1', resources: [], detail: { tenant_id, person_id } },
});
/** The timer at 07:10 in South Africa on a day. */
export const timer = (day = '2027-01-11', more: Partial<Step> = {}): Step => ({
  fn: 'helpDeskHr', now: `${day}T05:10:00.000Z`, ...more,
  event: { version: '0', id: 'e-2', 'detail-type': 'Scheduled Event', source: 'aws.events', account: '000000000000', time: `${day}T05:10:00Z`, region: 'af-south-1', resources: [], detail: {} },
});

// ---------------------------------------------------------------- the two people for private matters
export const PHONE = '082 555 0134';
export const copy = (id: string, in_hr: boolean, more: Record<string, unknown> = {}) => ({ person_id: id, phone: PHONE, name: nameOf(id), job_title: `Job of ${id}`, email: `${id}@nh472.example`, in_hr, ...more });
/** Their record says the same as their copy. */
export const like = (id: string, more: Record<string, unknown> = {}, tenant = A): Row => human(tenant, id, { job_title: `Job of ${id}`, work_email: `${id}@nh472.example`, ...more });
type Private = { confirmed?: boolean; version?: number; tenant?: string; route?: boolean; more?: Record<string, unknown>; dayKey?: boolean };
/** PRIVATE as saved and, unless said otherwise, confirmed by the Administrator on 5 January, with the key the daily run finds it by. */
export function priv(people: unknown[], p: Private = {}): Row[] {
  const tenant = p.tenant ?? A;
  const n = p.version ?? 2;
  const at = '2027-01-05T08:00:00.000Z';
  const row = (sk: string, more: Record<string, unknown> = {}): Row => ({
    pk: pk(tenant, 'SETTINGS'), sk, tenant_id: tenant, version: n, saved_by: 'sub-admin-a', saved_at: at, value: { people, outside_route: p.route ?? true },
    ...(p.confirmed === false ? {} : { confirmed: true, confirmed_by: 'sub-admin-a', confirmed_at: at }), ...more, ...p.more,
  });
  return [row(`PRIVATE#V#${String(n).padStart(6, '0')}`), row('PRIVATE#ACTIVE', p.dayKey === false ? {} : { day_pk: 'DAY#private', day_sk: `${tenant}#PRIVATE` })].map((r) => (r.sk === 'PRIVATE#ACTIVE' || !p.more ? r : Object.fromEntries(Object.entries(r).filter(([k]) => !/^run_|^closed_from$/.test(k))) as Row));
}
/** Hr-a is in HR and Kagiso is not: the usual pair, and their records. */
export const PAIR = [copy('hr-a', true), copy(KAGISO, false)];
export const PAIR_FOLK = [like('hr-a'), like(KAGISO)];

// ---------------------------------------------------------------- more companies
export const COMPANIES = ['ten_c4720c0mpanyc000000000000c', 'ten_d4720c0mpanyd000000000000d', 'ten_e4720c0mpanye000000000000e'].map((t) => t.slice(0, 30));

const PLAY = join(__dirname, 'play.mjs');
export function theStory(desk: Row[] = [], people: Row[] = [], now = NOW): Record<string, any> {
  const s = story(desk, [...CREW, ...people], now) as any;
  const others = COMPANIES.map((t) => company(t, { country: 'ZA' }));
  // Somebody with two records of one sign-in is one member.
  s.tables.tenants = [...new Map([...others, ...s.tables.tenants].map((r: Row) => [`${r.pk} ${r.sk}`, r])).values()];
  return s;
}
export function play(steps: Step[], desk: Row[] = [], people: Row[] = [], more: { users?: User[] } = {}): Played[] {
  const r = spawnSync(process.execPath, ['--no-warnings', '--import', REGISTER, PLAY], { cwd: REPO, encoding: 'utf8', maxBuffer: 1024 * 1024 * 1024, timeout: 150_000, input: JSON.stringify({ ...theStory(desk, people), ...more, steps }) });
  const last = r.stdout?.trim().split('\n').at(-1) ?? '';
  try { return JSON.parse(last) as Played[]; } catch { throw new Error(`the stand-in run did not finish: ${(r.stderr ?? '').slice(0, 2000)}`); }
}
export const PLAYER = PLAY;

// ---------------------------------------------------------------- the calls of the settings
const S = { ready: callOf('GET', '/settings/ready'), all: callOf('GET', '/settings'), one: callOf('GET', '/settings/{type}'), put: callOf('PUT', '/settings/{type}'), versions: callOf('GET', '/settings/{type}/versions'), standard: callOf('POST', '/settings/{type}/standard'), confirm: callOf('POST', '/settings/private/confirm') };
type More = Partial<Step>;
export const ready = (w: Caller = WHO.admin, more: More = {}): Step => step(S.ready, w, {}, more) as Step;
export const getAll = (w: Caller = WHO.admin, more: More = {}): Step => step(S.all, w, {}, more) as Step;
export const getOne = (type: string, w: Caller = WHO.admin, more: More = {}): Step => step(S.one, w, { type }, more) as Step;
export const versions = (type: string, w: Caller = WHO.admin, more: More = {}): Step => step(S.versions, w, { type }, more) as Step;
export const put = (type: string, expected: number, value: unknown, w: Caller = WHO.admin, more: More = {}): Step => step(S.put, w, { type, body: { expected_version: expected, value } }, more) as Step;
export const standard = (type: string, expected: number, w: Caller = WHO.admin, more: More = {}): Step => step(S.standard, w, { type, body: { expected_version: expected } }, more) as Step;
export const confirm = (expected: number, w: Caller = WHO.admin, more: More = {}): Step => step(S.confirm, w, { body: { expected_version: expected } }, more) as Step;
/** What an Administrator sends to give a stuck question to people in HR. */
export const free = (people: unknown, w: Caller = WHO.admin, id = 'q1', more: More = {}): Step => step(callOf('POST', '/hr/questions/{id}/limit'), w, { id, body: { people } }, more) as Step;
/** The employee's own calls. */
const E = { one: callOf('GET', '/questions/{id}'), reply: callOf('POST', '/questions/{id}/reply'), outcome: callOf('POST', '/questions/{id}/outcome'), contacts: callOf('GET', '/private-contacts') };
const mine = (c: (typeof E)[keyof typeof E], w: Caller, s: Parameters<typeof step>[2], more: More): Step => ({ ...step(c, w, s, more), fn: 'helpDeskMe' }) as Step;
export const own = { one: (id = 'q1', more: More = {}) => mine(E.one, WHO.sipho, { id }, { as: 'mine', ...more }),
  reply: (id = 'q1', more: More = {}) => mine(E.reply, WHO.sipho, { id, body: { request_id: 'mine-000001', words: 'One more thing.', seen: '{{mine:seen}}' } }, more),
  sorted: (id = 'q1', more: More = {}) => mine(E.outcome, WHO.sipho, { id, body: { request_id: 'mine-000002', outcome: 'sorted', version: '{{mine:version}}' } }, more),
  contacts: (w: Caller = WHO.sipho, more: More = {}) => mine(E.contacts, w, {}, more) };

// ---------------------------------------------------------------- reading a result
export const head = (r: Played, id = 'q1', tenant = A): any => (r.rows ?? []).find((x) => x.pk === pk(tenant, 'Q', id) && x.sk === 'HEAD');
export const active = (r: Played, type: string, tenant = A): any => (r.rows ?? []).find((x) => x.pk === pk(tenant, 'SETTINGS') && x.sk === `${type}#ACTIVE`);
export const versionRows = (r: Played, type: string, tenant = A): any[] => (r.rows ?? []).filter((x) => x.pk === pk(tenant, 'SETTINGS') && x.sk.startsWith(`${type}#V#`));
/** Requests that changed a row. */
export const wrote = (r: Played) => r.calls.filter((c) => c.write && !c.error);
export const ok = (r: Played) => r.threw === undefined;
/** The mark without anything a test does not ask for. */
export const markOf = (r: Played, id = 'q1', tenant = A): unknown => { const m = head(r, id, tenant)?.came_back; return m ? { person_id: m.person_id, name: m.name, left_on: m.left_on ?? null } : null; };
export const without = (row: any, ...fields: string[]): any => Object.fromEntries(Object.entries(row ?? {}).filter(([k]) => !fields.includes(k)));
/** The rows of the table, one line each, for "the same rows". */
export const photo = (r: Played): string[] => (r.rows ?? []).map((x) => JSON.stringify(Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1)))));
