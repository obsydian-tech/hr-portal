import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { REPO } from '../infra-harness';
import { callOf, type Call } from '../nh-458/calls';
import { A, B, ENV, company, eventOf, makeCaller, open, person, setting, type Answerer, type AwsCall, type Caller, type Row, type Send } from '../nh-458/world';

/**
 * NH-465 (HD-08): the made-up companies whose people ask HR. Sunbird (A) and Protea (B) use the same topic ids and the same person names, so a row of the
 * wrong company shows. Who may read a question from HR's side is asked of helpDeskHr itself, never worked out here. Every person and word is invented.
 */
export { A, B };
/** Monday 11 January 2027, 09:14 in South Africa. */
export const NOW = '2027-01-11T07:14:00.000Z';
export const LONG_AGO = '2026-06-01T08:00:00.000Z';
export const pk = (tenant: string, ...rest: string[]) => ['TENANT', tenant, ...rest].join('#');

// ---------------------------------------------------------------- people
export const end = (tenant: string) => (tenant === A ? 'a' : 'b');
const who = (name: string, groups: string[], tenant = A): Caller => makeCaller(name, groups, { tenant, sub: `sub-${name}-${end(tenant)}`, person: `${name}-${end(tenant)}` });
export const WHO = {
  sipho: who('sipho', ['employee']),
  zodwa: who('zodwa', ['employee']),
  manager: who('manager', ['manager']),
  hr: who('hr', ['hr_staff']),
  admin: who('admin', ['admin']),
  hrAdmin: who('hradmin', ['hr_staff', 'admin']),
  named: who('named', ['employee']),
  away: who('away', ['employee']),
  standin: who('standin', ['employee']),
  handed: who('handed', ['employee']),
  member: who('member', ['employee']),
  left: who('left', ['employee']),
  nosignin: who('nosignin', ['employee']),
  exhr: who('exhr', ['employee']),
  siphoB: who('sipho', ['employee'], B),
  namedB: who('named', ['employee'], B),
  hrB: who('hr', ['hr_staff'], B),
};
const NAMES = ['sipho', 'zodwa', 'manager', 'hr', 'admin', 'hradmin', 'named', 'away', 'standin', 'handed', 'member', 'left', 'nosignin', 'exhr'];
/** "named-a" is called "Vusi KhumaloNamedA": the name never holds the person's id, so an id in an answer shows. */
const surname = (id: string) => `Khumalo${id.split('-').map((p) => p[0]!.toUpperCase() + p.slice(1)).join('')}`;
export const nameOf = (id: string) => `Vusi ${surname(id)}`;
export const human = (tenant: string, id: string, more: Record<string, unknown> = {}): Row => ({
  ...person(tenant, { id, sub: `sub-${id}`, department: id.startsWith('sipho') ? 'Packing' : 'Office' }), first_name: 'Vusi', last_name: surname(id), manager_id: `manager-${end(tenant)}`, ...more,
});
export const PEOPLE: Row[] = [A, B].flatMap((t) => NAMES.map((n) => human(t, `${n}-${end(t)}`, n === 'left' ? { status: 'LEFT' } : n === 'nosignin' ? { user_sub: undefined } : {})));
const HR_USERS = ['hr-a', 'hradmin-a', 'hr-b'].map((n) => ({ sub: `sub-${n}`, email: `${n}@nh465.example`, groups: ['hr_staff'] }));

// ---------------------------------------------------------------- settings
export type Extra = { id: string; label: string; kind: string; required: boolean; choices?: string[] };
export type Topic = { id: string; name: string; shown: boolean; reply_days: number | null; answerers: Answerer[]; extra_questions: Extra[] };
export const topic = (id: string, more: Partial<Topic> = {}): Topic => ({ id, name: `Topic ${id}`, shown: true, reply_days: null, answerers: [], extra_questions: [], ...more });
/** One row of the setting in force (what readSetting reads). */
export const active = (tenant: string, type: string, value: Record<string, unknown>): Row[] => setting(tenant, type, value).slice(0, 1);
export const topics = (list: Topic[], tenant = A): Row[] => active(tenant, 'TOPICS', { topics: list });
export const TIMES = { reply_days: 2, working_days: ['MON', 'TUE', 'WED', 'THU', 'FRI'], remind_day_before: true };
export const times = (more: Partial<typeof TIMES>, tenant = A): Row[] => active(tenant, 'TIMES', { ...TIMES, ...more });
export const page = (after_send: string, tenant = A): Row[] => active(tenant, 'PAGE', { welcome: 'Hello.', after_send });
export const groups = (list: Record<string, { name: string; members: { person_id: string; since: string }[] }>, tenant = A): Row[] => active(tenant, 'GROUPS', { groups: Object.entries(list).map(([id, g]) => ({ id, ...g })) });
export type StandIn = { away_id: string; person_id: string; from: string; to: string; since: string };
export const standIns = (list: StandIn[], tenant = A): Row[] => active(tenant, 'STAND_INS', { stand_ins: list });
export const contacts = (people: unknown[], outside_route = true, tenant = A): Row[] => active(tenant, 'PRIVATE', { people, outside_route });
export const LETTER: Extra[] = [
  { id: 'who', label: 'Who is the letter for?', kind: 'text', required: true }, { id: 'more', label: 'Anything else?', kind: 'long_text', required: false }, { id: 'when', label: 'When do you need it?', kind: 'date', required: true },
  { id: 'copies', label: 'How many copies?', kind: 'number', required: false }, { id: 'how', label: 'How do you want it?', kind: 'choice', required: false, choices: ['Printed', 'By email'] }, { id: 'pay', label: 'Must it show your pay?', kind: 'yes_no', required: false },
];
export const LETTER_ANSWERS = { who: 'My bank, for a home loan', more: 'Two lines.\nPlease.', when: '2027-01-15', copies: 2, how: 'Printed', pay: false };
/** Three shown topics and a hidden one. */
export const TOPICS = [topic('letters', { extra_questions: LETTER }), topic('pay'), topic('leave', { reply_days: 1 }), topic('hours', { shown: false })];

// ---------------------------------------------------------------- a story
type Rows = Partial<Record<'help_desk' | 'core_people' | 'tenants', Row[]>>;
export type Fail = { op: string; table?: string; has?: string; once?: boolean; skip?: number; reasons?: string[]; name?: string; secret?: string };
export type Step = {
  as?: string; fn?: 'helpDeskMe' | 'helpDeskHr'; event?: unknown; now?: string; pageSize?: number; fail?: Fail; quiet?: boolean; put?: Rows; remove?: Partial<Record<'help_desk' | 'core_people', { pk: string; sk: string }[]>>;
  /** Fields of a question's own row changed between two calls, by a piece of its key ("{{q:id}}"). null takes a field away, "+1" adds one. */ bend?: Record<string, Record<string, unknown>>;
  land?: Rows; cross?: Step; after?: { has: string; rows: Rows };
};
export type Played = { value: any; threw?: { name: string; message: string }; calls: AwsCall[]; lines: { level: string; text: string }[]; rows?: Row[]; crossed?: Played; mostReads: number };
const PLAY = join(__dirname, 'play.mjs');
const REGISTER = join(__dirname, '..', 'nh-458', 'stand-in', 'register.mjs');

/** `desk` is added to two companies open to staff; `more` people are added to the usual ones. */
export function play(steps: Step[], desk: Row[] = [], more: Row[] = [], repo = REPO): Played[] {
  const core = [...PEOPLE, ...more];
  const members = core.filter((p) => p['user_sub']).map((p): Row => ({ pk: `USER#${String(p['user_sub'])}`, sk: `TENANT#${String(p['tenant_id'])}`, tenant_id: p['tenant_id'], created_at: LONG_AGO }));
  const r = spawnSync(process.execPath, ['--no-warnings', '--import', REGISTER, PLAY], {
    cwd: REPO, encoding: 'utf8', maxBuffer: 512 * 1024 * 1024, timeout: 120_000,
    input: JSON.stringify({
      repo, env: { ...ENV.helpDeskHr, ...ENV.helpDeskMe, AWS_REGION: 'af-south-1' }, now: NOW, users: HR_USERS, steps,
      tables: { help_desk: [...open(A, true), ...open(B, true), ...topics(TOPICS), ...topics(TOPICS, B), ...desk], core_people: core, tenants: [company(A, { country: 'ZA' }), company(B, { country: 'ZA' }), ...members] },
    }),
  });
  const last = r.stdout?.trim().split('\n').at(-1) ?? '';
  try { return JSON.parse(last) as Played[]; } catch { throw new Error(`the stand-in run did not finish: ${(r.stderr ?? '').slice(0, 2000)}`); }
}

// ---------------------------------------------------------------- the calls
export const C = {
  form: callOf('GET', '/ask-form'), send: callOf('POST', '/questions'), list: callOf('GET', '/questions'), one: callOf('GET', '/questions/{id}'), reply: callOf('POST', '/questions/{id}/reply'),
  outcome: callOf('POST', '/questions/{id}/outcome'), contacts: callOf('GET', '/private-contacts'), hrOne: callOf('GET', '/hr/questions/{id}'),
};
export type More = Partial<Step>;
export const ask = (c: Call, by: Caller, s: Send = {}, more: More = {}): Step => ({ event: eventOf(c, by, s), ...more });
/** Makes an event whose body is exactly this text. */
export const raw = (step: Step, body: string | undefined): Step => { const event = { ...(step.event as Record<string, unknown>) }; if (body === undefined) delete event['body']; else event['body'] = body; return { ...step, event }; };
export const form = (by: Caller, more: More = {}): Step => ask(C.form, by, {}, { as: 'form', ...more });
export const seenFor = (topicId: string, as = 'form') => (topicId ? `{{${as}:topics.${topicId}.seen}}` : `{{${as}:none.seen}}`);
export type Ask = { request_id?: unknown; words?: unknown; topic_id?: unknown; extra?: unknown; seen?: unknown; after_item?: unknown } & Record<string, unknown>;
export const REQ = 'request-0001';
export const WORDS = 'I need a letter for my bank that says I work here.\nIt is for a home loan.';
export const send = (by: Caller, b: Ask = {}, more: More = {}): Step => ask(C.send, by, { body: { request_id: REQ, words: WORDS, topic_id: '', seen: seenFor(String(b.topic_id ?? '')), ...b } }, { as: 'q', ...more });
export const list = (by: Caller, more: More = {}): Step => ask(C.list, by, {}, { as: 'list', ...more });
export const one = (by: Caller, id = '{{q:id}}', more: More = {}): Step => ask(C.one, by, { id }, { as: 'one', ...more });
export const reply = (by: Caller, b: Record<string, unknown> = {}, more: More = {}, id = '{{q:id}}'): Step => ask(C.reply, by, { id, body: { request_id: 'reply-0001', words: 'One more thing.', seen: '{{q:seen}}', ...b } }, more);
export const outcome = (by: Caller, b: Record<string, unknown> = {}, more: More = {}, id = '{{q:id}}'): Step => ask(C.outcome, by, { id, body: { request_id: 'outcome-0001', outcome: 'sorted', version: '{{q:version}}', ...b } }, more);
export const privateOnes = (by: Caller, more: More = {}): Step => ask(C.contacts, by, {}, more);
/** What helpDeskHr says to this person who opens the question from HR's side. */
export const hrSide = (by: Caller, id = '{{q:id}}', more: More = {}): Step => ask(C.hrOne, by, { id }, { fn: 'helpDeskHr', ...more });

/** HR's own reply, as HD-09 will write it: the question goes to the asker and its version goes up. */
export const HR_WORDS = 'Your letter is ready.';
export const hrMessage = (id: string, at: string, mid = 'hr1', tenant = A, words = HR_WORDS): Row => ({ pk: pk(tenant, 'Q', id), sk: `MSG#${at}#${mid}`, tenant_id: tenant, message_id: mid, by: `hr-${end(tenant)}`, by_name: 'Lerato Mokoena', side: 'hr', at, words, files: [] });
/** A question as rows: every state, made by hand where no built call can make it yet. */
export type Made = { asker?: string; state?: 'WAITING' | 'EMPLOYEE' | 'CLOSED'; at?: string; changed?: string; words?: string; topic?: Topic | null; more?: Record<string, unknown>; tenant?: string };
export function made(id: string, m: Made = {}): Row[] {
  const tenant = m.tenant ?? A;
  const asker = m.asker ?? `sipho-${end(tenant)}`;
  const at = m.at ?? '2027-01-08T08:00:00.000Z';
  const changed = m.changed ?? at;
  const state = m.state ?? 'WAITING';
  const t = m.topic ?? null;
  return [{
    pk: pk(tenant, 'Q', id), sk: 'HEAD', tenant_id: tenant, question_id: id, asker_id: asker, topic_id: t?.id ?? '', topic_since: at, topic: t ? { id: t.id, name: t.name, extra_questions: t.extra_questions } : null, asked_at: at, changed_at: changed, state,
    waiting_since: at, reply_by: '2027-01-12', reply_days: 2, hr_last: state === 'WAITING' ? null : 'reply', closed_at: state === 'CLOSED' ? changed : null, closed_by: state === 'CLOSED' ? 'asker' : null, source: 'asker', handed_to: null, limit: null, version: 1,
    hr_pk: pk(tenant, 'STATE', state), hr_sk: `${changed}#${id}`, person_pk: pk(tenant, 'ASKER', asker), person_sk: `${at}#${id}`, ...(state === 'WAITING' ? { day_pk: 'DAY#2027-01-12', day_sk: `${tenant}#${id}` } : {}), ...m.more,
  }, { pk: pk(tenant, 'Q', id), sk: `MSG#${at}#m1`, tenant_id: tenant, message_id: 'm1', by: asker, side: 'asker', at, words: m.words ?? `Words of ${id}`, files: [], extra: [] }];
}

// ---------------------------------------------------------------- reading a result
export const statusOf = (r: Played): number | 'threw' => (r.threw ? 'threw' : r.value?.statusCode);
export const bodyOf = (r: Played): any => { try { return JSON.parse(r.value?.body); } catch { return r.value?.body; } };
export const writes = (r: Played) => r.calls.filter((c) => c.write);
export const heads = (r: Played, tenant = A) => (r.rows ?? []).filter((x) => x.sk === 'HEAD' && x.pk.startsWith(`${pk(tenant, 'Q')}#`));
export const headOf = (r: Played, id: string, tenant = A) => (r.rows ?? []).find((x) => x.sk === 'HEAD' && x.pk === pk(tenant, 'Q', id));
export const messagesOf = (r: Played, id: string, tenant = A) => (r.rows ?? []).filter((x) => x.sk.startsWith('MSG#') && x.pk === pk(tenant, 'Q', id));
export const counted = (r: Played, tenant = A, month = '2027-01') => Number((r.rows ?? []).find((x) => x.pk === pk(tenant, 'STATS') && x.sk === `MONTH#${month}`)?.['asked_after'] ?? 0);
/** Past the refusal, whatever a later card answers (D-458.9). */
export const letIn = (r: Played) => !r.threw && ![401, 403, 404].includes(r.value?.statusCode);
export const say = (r: Played) => `${statusOf(r)} ${JSON.stringify(r.threw ?? bodyOf(r) ?? '').slice(0, 500)}`;
