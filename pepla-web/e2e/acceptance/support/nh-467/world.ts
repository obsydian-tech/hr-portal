import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { REPO } from '../infra-harness';
import { callOf } from '../nh-458/calls';
import { ENV, company, makeCaller, open, type Caller, type Row, type Send } from '../nh-458/world';
import { A, B, LONG_AGO, NOW, TOPICS, WHO, ask, bodyOf, headOf, hrMessage, human, made, pk, statusOf, topics, writes, PEOPLE, type Made, type More, type Played, type Step } from '../nh-465/world';

/**
 * NH-467 (HD-10): on nh-465's two companies (Sunbird A and Protea B, with the same topic ids and the same person names). People this card needs besides:
 * somebody with no email and no sign-in, somebody with an email who cannot sign in, somebody known by another first name with a surname in two parts.
 * Every person and word is invented. Nothing here calls AWS, any AI or any email.
 */
export { A, B };
export const ago = (days: number, minutes = 0): string => new Date(Date.parse(NOW) - days * 86_400_000 - minutes * 60_000).toISOString();
export const IN_A_YEAR = '2028-01-11';

export const FOLK: Row[] = [
  human(A, 'mandla-a', { first_name: 'Mandla', last_name: 'Dlamini', job_title: 'Night cleaner', work_email: undefined, user_sub: undefined }),
  human(A, 'thabo-a', { first_name: 'Thabo', last_name: 'Nkosi', user_sub: undefined }),
  human(A, 'sipho2-a', { first_name: 'Siphosethu', preferred_name: 'Sipho', last_name: 'van Wyk' }),
  human(A, 'gone-a', { first_name: 'Pieter', last_name: 'Botha', status: 'WITHDRAWN' }),
  human(A, 'twice-a', { user_sub: 'sub-twice' }), human(A, 'twice2-a', { user_sub: 'sub-twice' }),
  human(B, 'onlyb-b', { first_name: 'Naledi', last_name: 'Protea' }), human(B, 'mandla-a', { first_name: 'Mandla', last_name: 'OfProtea' }),
];
const hrIs = (name: string, more: Partial<Caller> = {}): Caller => makeCaller(name, ['hr_staff'], { tenant: A, sub: `sub-${name}-a`, person: `${name}-a`, ...more });
export const HR = {
  hr: WHO.hr, two: WHO.hrAdmin, b: WHO.hrB,
  /** HR's sign-in without a record, with and without a name in the token. */
  noRecord: hrIs('norecord', { person: undefined, claims: { given_name: 'Lindiwe', family_name: 'Sithole' } }), noName: hrIs('noname', { person: undefined }),
  left: hrIs('left'), twice: hrIs('twice', { sub: 'sub-twice' }),
  /** Company B's HR person with the very sign-in id of A's: only the company tells them apart. */
  twin: makeCaller('hr', ['hr_staff'], { tenant: B, sub: 'sub-hr-a', person: 'hr-b' }),
};
export const TWIN_RECORD = human(B, 'hr-b', { user_sub: 'sub-hr-a' });

// ---------------------------------------------------------------- the calls
export const C = {
  save: callOf('POST', '/hr/items'), item: callOf('GET', '/hr/items/{id}'), put: callOf('PUT', '/hr/items/{id}'), publish: callOf('POST', '/hr/items/{id}/publish'), staffItem: callOf('GET', '/items/{id}'), staffSearch: callOf('GET', '/search'),
  add: callOf('POST', '/hr/questions'), hrList: callOf('GET', '/hr/questions'), hrOne: callOf('GET', '/hr/questions/{id}'), hrReply: callOf('POST', '/hr/questions/{id}/reply'), assign: callOf('POST', '/hr/questions/{id}/assign'),
  hrToday: callOf('GET', '/hr/today'), today: callOf('GET', '/today'), people: callOf('GET', '/people'), one: callOf('GET', '/questions/{id}'), mine: callOf('GET', '/questions'), send: callOf('POST', '/questions'),
};
export type Body = Record<string, unknown>;
/** One request of any call, by the function that has it. */
export const call = (c: (typeof C)[keyof typeof C], by: Caller, s: Send = {}, more: More = {}): Step => ask(c, by, s, { fn: c.fn as Step['fn'], ...more });
export const ITEM: Body = { kind: 'question', title: 'How do I get a letter for my bank?', words: 'Ask HR. It takes a day.', topic_id: 'pay', audience: { kind: 'all' }, review_on: IN_A_YEAR };
export const saveIt = (by: Caller, from: unknown, b: Body = {}, more: More = {}): Step => call(C.save, by, { body: { request_id: 'save-467-0001', ...ITEM, ...(from === undefined ? {} : { from_question: from }), ...b } }, { as: 'item', ...more });
export const ADDED = 'He asks when his last payslip comes.\nHe works nights.';
export const addIt = (by: Caller, b: Body = {}, more: More = {}): Step => call(C.add, by, { body: { request_id: 'add-467-0001', person_id: 'mandla-a', words: ADDED, topic_id: null, answered_by: null, ...b } }, { as: 'q', ...more });
export const hrToday = (by: Caller, more: More = {}): Step => call(C.hrToday, by, {}, more);
export const hrList = (by: Caller, query: Record<string, string> = {}, more: More = {}): Step => call(C.hrList, by, { query }, more);
export const hrOne = (by: Caller, id: string, more: More = {}): Step => call(C.hrOne, by, { id }, more);
export const today = (by: Caller, query: Record<string, string> = { with: 'replied' }, more: More = {}): Step => call(C.today, by, { query }, more);

// ---------------------------------------------------------------- questions as rows
/** A question HR answered: the head as NH-466 leaves it, the employee's words and HR's reply. */
export function answered(id: string, m: Made & { reply?: string } = {}): Row[] {
  const at = m.changed ?? ago(1);
  return [...made(id, { state: 'EMPLOYEE', at: ago(3), changed: at, words: `Asked in ${id}`, ...m, more: { hr_last: 'reply', first_reply_at: at, version: 4, ...m.more } }), hrMessage(id, at, 'hr1', m.tenant ?? A, m.reply ?? 'Your letter is ready.')];
}
export type Line = { side: 'asker' | 'hr'; at: string; words?: string; kind?: 'reply' | 'ask' };
/** A question with these messages, the last of them setting nothing by itself: the head is what `m` says. */
export function talk(id: string, lines: Line[], m: Made = {}): Row[] {
  const [head, first] = made(id, { state: 'EMPLOYEE', at: ago(40), words: `Asked in ${id}`, ...m }) as [Row, Row];
  const tenant = m.tenant ?? A;
  return [head, first, ...lines.map((l, i): Row => (l.side === 'hr' ? { ...hrMessage(id, l.at, `l${i}`, tenant, l.words ?? `Reply in ${id}`), kind: l.kind ?? 'reply' }
    : { ...first, sk: `MSG#${l.at}#l${i}`, message_id: `l${i}`, at: l.at, words: l.words ?? `Back in ${id}` }))];
}

// ---------------------------------------------------------------- the player
const PLAY = join(__dirname, 'play.mjs');
const REGISTER = join(__dirname, '..', 'nh-458', 'stand-in', 'register.mjs');
const HR_USERS = ['hr-a', 'hradmin-a', 'hr-b', 'left-a', 'norecord-a', 'noname-a'].map((n) => ({ sub: `sub-${n}`, email: `${n}@nh467.example`, groups: ['hr_staff'] }));
/** `desk` is added to two companies open to staff, `more` people to the usual ones; `behind`: what the indexes still show for these rows. */
export function play(steps: Step[], desk: Row[] = [], more: Row[] = [], behind: Row[] = []): Played[] {
  const core = [...PEOPLE, ...FOLK, ...more];
  const subs = [...core.filter((p) => p['user_sub']).map((p) => [String(p['user_sub']), String(p['tenant_id'])]), ['sub-norecord-a', A], ['sub-noname-a', A]] as [string, string][];
  const r = spawnSync(process.execPath, ['--no-warnings', '--import', REGISTER, PLAY], {
    cwd: REPO, encoding: 'utf8', maxBuffer: 512 * 1024 * 1024, timeout: 150_000, env: { ...process.env, NH467_BEHIND: JSON.stringify(behind) },
    input: JSON.stringify({
      repo: REPO, env: { ...ENV.helpDeskHr, ...ENV.helpDeskMe, AWS_REGION: 'af-south-1' }, now: NOW, users: HR_USERS, steps,
      tables: {
        help_desk: [...open(A, true), ...open(B, true), ...topics(TOPICS), ...topics(TOPICS, B), ...desk], core_people: core,
        tenants: [company(A, { country: 'ZA' }), company(B, { country: 'ZA' }), ...subs.map(([sub, t]): Row => ({ pk: `USER#${sub}`, sk: `TENANT#${t}`, tenant_id: t, created_at: LONG_AGO }))],
      },
    }),
  });
  const last = r.stdout?.trim().split('\n').at(-1) ?? '';
  try { return JSON.parse(last) as Played[]; } catch { throw new Error(`the stand-in run did not finish: ${(r.stderr ?? '').slice(0, 2000)}`); }
}

// ---------------------------------------------------------------- reading what came back
export const itemRows = (r: Played, tenant = A): Row[] => (r.rows ?? []).filter((x) => x.pk === pk(tenant, 'ITEMS') || x.pk.startsWith(`${pk(tenant, 'ITEM')}#`) || x.pk === pk(tenant, 'SEARCH'));
export const eventRows = (r: Played, id: string, tenant = A): Row[] => (r.rows ?? []).filter((x) => x.pk === pk(tenant, 'QHR', id) && x['event'] !== undefined);
export { NOW, WHO, bodyOf, headOf, statusOf, writes, type More, type Played, type Row, type Step };
