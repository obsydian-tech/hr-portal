import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { REPO } from '../infra-harness';
import { callOf, type Call } from '../nh-458/calls';
import { ENV, byGroup, byName, company, eventOf, makeCaller, open, type Answerer, type Caller, type Row, type Send } from '../nh-458/world';
import {
  A, B, LONG_AGO, NOW, PEOPLE as FOLK, TOPICS, WHO as THEY, end, groups, human, made, nameOf, pk, standIns, topic, topics, type Fail, type Made, type Played, type StandIn, type Step as OldStep, type Topic,
} from '../nh-465/world';

/**
 * NH-466 (HD-09): the made-up companies whose HR answers questions. The people, the topics and the rows of a question are NH-465's; this file adds more of
 * HR, what must never be shown (planted on every person and on two change requests), notes, openings, and the eight calls. Sunbird (A) and Protea (B) use
 * the same topic, group and question ids. Every person and word is invented.
 */
export { A, B, LONG_AGO, NOW, end, groups, human, nameOf, pk, standIns, topic, topics, type Played, type StandIn, type Topic };

// ---------------------------------------------------------------- people
const who = (name: string, roles: string[], tenant = A, more: Partial<Caller> = {}): Caller => makeCaller(name, roles, { tenant, sub: `sub-${name}-${end(tenant)}`, person: `${name}-${end(tenant)}`, ...more });
export const WHO = {
  ...THEY,
  hr2: who('hrtwo', ['hr_staff']),
  hr3: who('hrthree', ['hr_staff']),
  second: who('second', ['employee']),
  /** In HR without an employee record; the token carries a name. And one whose token carries none, only an email. */
  paperless: who('paperless', ['hr_staff'], A, { person: undefined, claims: { given_name: 'Norma', family_name: 'Paperless' } }),
  nameless: who('nameless', ['hr_staff'], A, { person: undefined }),
  handedB: who('handed', ['employee'], B),
  adminB: who('admin', ['admin'], B),
};
/** Never in any answer or log line, and never asked for. A bank number is not to be shown in part either: every four figures of it differ from the rest. */
export const HIDDEN = {
  id_number: '8203145083081', tax_number: '9412675308', bank_account: '62471938507', salary: 'R 48 215,60', phone: '+27 82 555 7719', personal_email: 'planted.private@home.example', address: '17 Kingfisher Lane, Planted',
  date_of_birth: '1982-03-14', emergency_contact: 'Planted Aunt 083 555 6120', work_email: 'planted.work@sunbird.example',
};
export const NEW_BANK = '40918273645';
const facts = (n: string, t: string) => ({ manager_name: `Boss-${end(t)}`, start_date: '2024-03-01', work_type: 'Permanent', job_title: `Job of ${n}-${end(t)}`, ...HIDDEN });
const EXTRA = ['hrtwo', 'hrthree', 'second'];
export const PEOPLE: Row[] = [...FOLK.map((r) => ({ ...r, ...facts(String(r['person_id']).split('-')[0]!, String(r['tenant_id'])) })), ...EXTRA.map((n) => human(A, `${n}-a`, facts(n, A)))];
export const request = (tenant: string, person: string, id: string, type: string, status = 'OPEN', at = '2027-01-05T08:00:00.000Z'): Row => ({
  pk: pk(tenant, 'PERSON', person), sk: `REQ#${at}#${id}`, kind: 'REQ', tenant_id: tenant, request_id: id, request_type: type, request_status: status, created_at: at, new_value: { account_number: NEW_BANK, holder: 'Planted Holder' }, new_bank_hash: 'planted-hash', reason: 'Planted reason', proof_file_name: 'planted-proof.pdf',
});
/** Two open and one decided, in A; one in B with B's own id. */
export const REQUESTS = [request(A, 'sipho-a', 'req-bank-a', 'bank_account'), request(A, 'sipho-a', 'req-address-a', 'address', 'OPEN', '2027-01-06T08:00:00.000Z'), request(A, 'sipho-a', 'req-old-a', 'phone', 'APPROVED', '2027-01-04T08:00:00.000Z'), request(B, 'sipho-b', 'req-bank-b', 'bank_account')];
const HR_NAMES = ['hr-a', 'hradmin-a', 'hrtwo-a', 'hrthree-a', 'paperless-a', 'nameless-a', 'hr-b'];
type User = { sub: string; email: string; groups: string[]; enabled?: boolean };
/** HR of company B fills the first page of the sign-in list, so a reader of one page misses A's. */
export const USERS: User[] = [...Array.from({ length: 62 }, (_x, i) => `fill${i}-b`), ...HR_NAMES].map((n) => ({ sub: `sub-${n}`, email: `${n}@nh466.example`, groups: ['hr_staff'] }));

// ---------------------------------------------------------------- questions
export const [PAY, LEAVE, LETTERS] = ['pay', 'leave', 'letters'].map((id) => TOPICS.find((t) => t.id === id)!) as [Topic, Topic, Topic];
export const OLD = '2027-01-08T08:00:00.000Z';
export type Q = Made & { handed?: string | null; limit?: string[] | null; version?: number; reply_by?: string };
/** A question under "pay", asked by Sipho on Friday 8 January, waiting for HR at version 1. */
export function q(id: string, m: Q = {}): Row[] {
  const { handed, limit, version, reply_by, ...rest } = m;
  return made(id, { topic: PAY, ...rest, more: { ...(handed === undefined ? {} : { handed_to: handed }), ...(limit === undefined ? {} : { limit }), ...(version === undefined ? {} : { version }), ...(reply_by === undefined ? {} : { reply_by }), ...rest.more } });
}
export const headOf = (rows: Row[]): Row => rows.find((r) => r.sk === 'HEAD')!;
export const hrSaid = (id: string, at: string, words: string, tenant = A, more: Record<string, unknown> = {}): Row => ({ pk: pk(tenant, 'Q', id), sk: `MSG#${at}#hr-${at}`, tenant_id: tenant, message_id: `hr-${at}`, by: `hr-${end(tenant)}`, by_name: nameOf(`hr-${end(tenant)}`), side: 'hr', kind: 'reply', at, words, files: [], ...more });
export const noteRow = (id: string, nid: string, by: string, words: string, tenant = A, more: Record<string, unknown> = {}): Row => ({ pk: pk(tenant, 'QHR', id), sk: `NOTE#2027-01-09T08:00:00.000Z#${nid}`, tenant_id: tenant, note_id: nid, by: `${by}-${end(tenant)}`, by_sub: `sub-${by}-${end(tenant)}`, by_name: nameOf(`${by}-${end(tenant)}`), at: '2027-01-09T08:00:00.000Z', words, ...more });
export const openedRow = (id: string, by: string, day: string, tenant = A): Row => ({ pk: pk(tenant, 'QHR', id), sk: `OPEN#${by}-${end(tenant)}#${day}`, tenant_id: tenant, person_id: `${by}-${end(tenant)}`, name: nameOf(`${by}-${end(tenant)}`), at: `${day}T08:00:00.000Z` });
export const by = { name: (id: string, since = LONG_AGO): Answerer => byName(id, since), group: (id: string, since = LONG_AGO): Answerer => byGroup(id, since) };
/** The topics with these answerers for "pay" (and for others). */
export const answered = (list: Record<string, Answerer[]>, tenant = A): Row[] => topics(TOPICS.map((t) => ({ ...t, answerers: list[t.id] ?? [] })), tenant);
export const crew = (list: Record<string, [string, string?][]>, tenant = A): Row[] => groups(Object.fromEntries(Object.entries(list).map(([id, m]) => [id, { name: `Crew ${id} ${end(tenant)}`, members: m.map(([person_id, since = LONG_AGO]) => ({ person_id, since })) }])), tenant);

// ---------------------------------------------------------------- a story
export type Step = OldStep & { lag?: Row[] };
export type { Fail };
export const PLAY = join(__dirname, 'play.mjs');
export const REGISTER = join(__dirname, '..', 'nh-458', 'stand-in', 'register.mjs');
/** What the player needs before its first step. `desk` is added to two companies open to staff; a later row with the same key wins. */
export function story(desk: Row[] = [], people: Row[] = [], now = NOW): Record<string, unknown> {
  const core = [...PEOPLE, ...REQUESTS, ...people];
  const subs = [...core.filter((p) => p['user_sub']).map((p) => [String(p['user_sub']), String(p['tenant_id'])]), ['sub-paperless-a', A], ['sub-nameless-a', A], ...USERS.filter((u) => u.sub.includes('fill')).map((u) => [u.sub, B])] as [string, string][];
  const members = subs.map(([sub, tenant]): Row => ({ pk: `USER#${sub}`, sk: `TENANT#${tenant}`, tenant_id: tenant, created_at: LONG_AGO }));
  return {
    repo: REPO, env: { ...ENV.helpDeskHr, ...ENV.helpDeskMe, AWS_REGION: 'af-south-1' }, now, users: USERS,
    tables: { help_desk: [...open(A, true), ...open(B, true), ...topics(TOPICS), ...topics(TOPICS, B), ...desk], core_people: core, tenants: [company(A, { country: 'ZA' }), company(B, { country: 'ZA' }), ...members] },
  };
}
export function play(steps: Step[], desk: Row[] = [], people: Row[] = []): Played[] {
  const r = spawnSync(process.execPath, ['--no-warnings', '--import', REGISTER, PLAY], { cwd: REPO, encoding: 'utf8', maxBuffer: 1024 * 1024 * 1024, timeout: 150_000, input: JSON.stringify({ ...story(desk, people), steps }) });
  const last = r.stdout?.trim().split('\n').at(-1) ?? '';
  try { return JSON.parse(last) as Played[]; } catch { throw new Error(`the stand-in run did not finish: ${(r.stderr ?? '').slice(0, 2000)}`); }
}

// ---------------------------------------------------------------- the eight calls
const hr = (method: string, path: string) => callOf(method, `/hr/questions${path}`);
export const C = {
  list: hr('GET', ''), one: hr('GET', '/{id}'), reply: hr('POST', '/{id}/reply'), ask: hr('POST', '/{id}/ask-back'), note: hr('POST', '/{id}/notes'), assign: hr('POST', '/{id}/assign'), limit: hr('POST', '/{id}/limit'), close: hr('POST', '/{id}/close'),
};
export type More = Partial<Step>;
type Body = Record<string, unknown>;
export const step = (c: Call, who_: Caller, s: Send = {}, more: More = {}): Step => ({ fn: 'helpDeskHr', event: eventOf(c, who_, s), ...more });
export const list = (w: Caller, query: Record<string, string> = {}, more: More = {}): Step => step(C.list, w, { query }, more);
export const one = (w: Caller, id = 'q1', more: More = {}): Step => step(C.one, w, { id }, more);
export const withReaders = (w: Caller, id = 'q1', more: More = {}): Step => step(C.one, w, { id, query: { with: 'readers' } }, more);
export const REPLY = 'Your letter is at the front desk.';
export const ASK = 'Which bank is it for?';
export const NOTE = 'Zebra7 checked the payroll file.';
const post = (c: Call, usual: Body) => (w: Caller, b: Body = {}, more: More = {}, id = 'q1'): Step => step(c, w, { id, body: { ...usual, ...b } }, more);
export const reply = post(C.reply, { request_id: 'reply-0001', version: 1, words: REPLY });
export const askBack = post(C.ask, { request_id: 'ask-000001', version: 1, words: ASK });
export const note = post(C.note, { request_id: 'note-00001', words: NOTE });
export const assign = post(C.assign, { version: 1 });
export const limit = post(C.limit, { version: 1 });
export const close = post(C.close, { version: 1 });
/** The seven calls on one question, each as good as it can be. */
export const seven = (w: Caller, id = 'q1', version = 1): [string, Step][] => [
  ['open', one(w, id)], ['reply', reply(w, { version }, {}, id)], ['ask back', askBack(w, { version }, {}, id)], ['note', note(w, {}, {}, id)], ['close', close(w, { version }, {}, id)], ['hand over', assign(w, { version, person_id: 'zodwa-a' }, {}, id)], ['limit', limit(w, { version, people: ['hr-a'] }, {}, id)],
];

// ---------------------------------------------------------------- reading a result
export const statusOf = (r: Played): number | 'threw' => (r.threw ? 'threw' : r.value?.statusCode);
export const bodyOf = (r: Played): any => { try { return JSON.parse(r.value?.body); } catch { return r.value?.body; } };
export const say = (r: Played) => `${statusOf(r)} ${JSON.stringify(r.threw ?? bodyOf(r) ?? '').slice(0, 600)}`;
export const answer = (r: Played) => [statusOf(r), bodyOf(r)];
export const ids = (r: Played): string[] => (bodyOf(r)?.questions ?? [say(r)]).map((x: any) => x?.id ?? x);
export const saved = (r: Played, id = 'q1', tenant = A): any => (r.rows ?? []).find((x) => x.pk === pk(tenant, 'Q', id) && x.sk === 'HEAD');
export const under = (r: Played, part: 'MSG#' | 'ONCE#' | 'NOTE#' | 'OPEN#', id = 'q1', tenant = A): any[] => (r.rows ?? []).filter((x) => x.pk === pk(tenant, part === 'NOTE#' || part === 'OPEN#' ? 'QHR' : 'Q', id) && x.sk.startsWith(part));
export const notes = (r: Played, id = 'q1', tenant = A) => under(r, 'NOTE#', id, tenant).filter((x) => !x['event']);
export const events = (r: Played, id = 'q1', tenant = A) => under(r, 'NOTE#', id, tenant).filter((x) => x['event']);
export const writes = (r: Played) => r.calls.filter((c) => c.write && !c.error);
const OPENING = /"S":"OPEN#/;
/** Writes that changed something; recording that somebody opened the question is not one. */
export const changes = (r: Played) => writes(r).filter((c) => !OPENING.test(JSON.stringify(c.input)));
export const isOpening = (c: { write: boolean; input: unknown }) => c.write && OPENING.test(JSON.stringify(c.input));
