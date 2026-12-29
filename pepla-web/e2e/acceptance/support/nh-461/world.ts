import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { REPO } from '../infra-harness';
import { ITEM, callOf, type Call } from '../nh-458/calls';
import { A, B, CALLERS, ENV, WORLD, company, eventOf, makeCaller, person, type AwsCall, type Caller, type Person, type Row, type Send } from '../nh-458/world';

/**
 * NH-461 (HD-04): the made-up companies the seven answer calls run against, and the player that keeps the tables between steps (play.mjs).
 * It stands on nh-458's locked stand-in only. Every company, person and word is invented.
 */
export { A, B };
export const NOW = '2027-01-08T09:00:00.000Z';
export const TODAY = '2027-01-08';
export const TOMORROW = '2027-01-09';
export const IN_A_YEAR = '2028-01-08';

/** People of company A by department, and one HR person of B. Names are in the token (given_name, family_name), as they are on AWS. */
const names = (given_name: string, family_name: string) => ({ claims: { given_name, family_name } });
export const WHO = {
  hr: makeCaller('hr', ['hr_staff'], names('Naledi', 'Khoza')),
  hr2: makeCaller('hr2', ['hr_staff'], names('Pieter', 'Botha')),
  noName: makeCaller('hr', ['hr_staff']),
  hrAdmin: CALLERS.hrAdmin,
  emp: CALLERS.emp,
  manager: CALLERS.manager,
  admin: CALLERS.admin,
  named: CALLERS.named,
  packing: makeCaller('packing', ['employee']),
  dispatch: makeCaller('dispatch', ['employee']),
  nowhere: makeCaller('nowhere', ['employee']),
  hrB: makeCaller('hr', ['hr_staff'], { tenant: B, sub: 'sub-hr-b', person: 'hr-b', ...names('Tariro', 'Moyo') }),
  /** Company B's HR person with the very sign-in id of A's: only the company tells them apart. */
  hrTwin: makeCaller('hr', ['hr_staff'], { tenant: B, sub: 'sub-hr-a', person: 'hr-b' }),
  paused: makeCaller('hr', ['hr_staff'], { claims: { company_paused: 'true' } }),
} satisfies Record<string, Caller>;
const MORE: Person[] = [
  { id: 'packing-a', sub: 'sub-packing-a', department: 'Packing' }, { id: 'dispatch-a', sub: 'sub-dispatch-a', department: 'Dispatch' }, { id: 'nowhere-a', sub: 'sub-nowhere-a', department: null },
];

// ---------------------------------------------------------------- the settings a story starts with

const S = (tenant: string, type: string, value: unknown): Row => ({ pk: `TENANT#${tenant}#SETTINGS`, sk: `${type}#ACTIVE`, tenant_id: tenant, version: 1, saved_by: 'sub-admin-a', saved_at: NOW, value });
const topic = (id: string, name: string, shown = true) => ({ id, name, shown, reply_days: null, answerers: [], extra_questions: [] });
/** Company A's own Topics: Pay and Leave shown, "Old topic" hidden, "Only at A" unknown to B. */
export const topicsRow = (tenant = A, hidden: string[] = ['t-old']): Row => S(tenant, 'TOPICS', {
  topics: [['leave', 'Leave'], ['pay', 'Pay'], ['t-old', 'Old topic'], ...(tenant === A ? [['t-only-a', 'Only at A']] : [])].map(([id, name]) => topic(id!, name!, !hidden.includes(id!))),
});
/** Someone is named for Pay, so "a named answerer" really is one. */
const namedRow = (): Row => {
  const row = topicsRow();
  (row['value'] as { topics: { id: string; answerers: unknown[] }[] }).topics.find((t) => t.id === 'pay')!.answerers.push({ kind: 'person', id: 'named-a', since: '2027-01-04T08:00:00.000Z' });
  return row;
};
export const DESK: Row[] = [namedRow(), topicsRow(B), S(A, 'OPEN', { open: true }), S(B, 'OPEN', { open: true })];

// ---------------------------------------------------------------- steps

export const LIST = callOf('GET', '/hr/items');
export const CREATE = callOf('POST', '/hr/items');
export const GET = callOf('GET', '/hr/items/{id}');
export const PUT = callOf('PUT', '/hr/items/{id}');
export const PUBLISH = callOf('POST', '/hr/items/{id}/publish');
export const UNPUBLISH = callOf('POST', '/hr/items/{id}/unpublish');
export const VERSIONS = callOf('GET', '/hr/items/{id}/versions');
export const SEVEN: Call[] = [LIST, CREATE, GET, PUT, PUBLISH, UNPUBLISH, VERSIONS];

export type Fail = { op: string; table?: string; has?: string; secret?: string; name?: string; reasons?: string[]; skip?: number; once?: boolean };
export type Step = { fn?: string; event: unknown; now?: string; put?: Row[]; fail?: Fail; cross?: Step; land?: Row[]; pageSize?: number; quiet?: boolean };
export type Played = { value: any; threw?: { name: string; message: string }; calls: AwsCall[]; lines: { level: string; text: string }[]; rows: Row[]; mostReads: number; crossed?: Played };
type More = Omit<Step, 'event' | 'fn'>;

const at = (c: Call, by: Caller, s: Send = {}, more: More = {}): Step => ({ fn: c.fn, event: eventOf(c, by, s), ...more });
/** A request whose body is this very text (or none at all). */
export const raw = (c: Call, by: Caller, id: string, body: string | undefined): Step => {
  const s = at(c, by, { id, body: {} });
  const event = s.event as Record<string, unknown>;
  if (body === undefined) delete event['body']; else event['body'] = body;
  return s;
};
let n = 0;
export const requestId = (): string => `req-461-${String(++n).padStart(6, '0')}`;

export type Body = Record<string, unknown>;
export const article = (more: Body = {}): Body => ({ kind: 'article', title: 'How we book leave', words: 'First ask your manager.\n\nThen fill in the form.', topic_id: 'leave', audience: { kind: 'all' }, review_on: IN_A_YEAR, ...more });
export const faq = (more: Body = {}): Body => ({ kind: 'question', title: 'When is payday?', words: 'On the 25th.\nOr the Friday before.', topic_id: 'pay', audience: { kind: 'all' }, review_on: IN_A_YEAR, ...more });
export const link = (more: Body = {}): Body => ({ kind: 'link', title: 'Provident fund site', summary: 'Your balance and your forms.', url: 'https://fund.example/members?tab=forms#top', topic_id: 'pay', audience: { kind: 'all' }, review_on: IN_A_YEAR, ...more });

export const create = (body: Body, by: Caller = WHO.hr, more: More = {}, s: Send = {}): Step => at(CREATE, by, { body: { request_id: requestId(), ...body }, ...s }, more);
export const get = (id: string, by: Caller = WHO.hr, more: More = {}, s: Send = {}): Step => at(GET, by, { id, ...s }, more);
export const put = (id: string, version: unknown, body: Body, by: Caller = WHO.hr, more: More = {}, s: Send = {}): Step => at(PUT, by, { id, body: { ...body, version }, ...s }, more);
export const publish = (id: string, version: unknown, by: Caller = WHO.hr, more: More = {}, s: Send = {}): Step => at(PUBLISH, by, { id, body: { version, request_id: 'once-461-0001' }, ...s }, more);
export const unpublish = (id: string, version: unknown, by: Caller = WHO.hr, more: More = {}, s: Send = {}): Step => at(UNPUBLISH, by, { id, body: { version, request_id: 'once-461-0002' }, ...s }, more);
export const versions = (id: string, query: Record<string, string> = {}, by: Caller = WHO.hr, more: More = {}, s: Send = {}): Step => at(VERSIONS, by, { id, query, ...s }, more);
export const list = (query: Record<string, string> = {}, by: Caller = WHO.hr, more: More = {}, s: Send = {}): Step => at(LIST, by, { query, ...s }, more);
/** The three calls an employee has on one item: read it, its file, and "this helped". */
export const staff = (id: string, by: Caller): Step[] => ITEM.map((c) => at(c, by, { id }, { quiet: true }));

// ---------------------------------------------------------------- the player

const PLAY = join(__dirname, 'play.mjs');
const REGISTER = join(__dirname, '..', 'nh-458', 'stand-in', 'register.mjs');
export function play(steps: Step[], desk: Row[] = DESK, repo = REPO): Played[] {
  const world = {
    now: NOW, users: WORLD.users,
    tables: {
      help_desk: desk,
      core_people: [...(WORLD.tables.core_people as Row[]), ...MORE.map((p) => person(A, p))],
      tenants: [...(WORLD.tables.tenants as Row[]).filter((r) => r.sk !== 'PROFILE'), company(A, { country: 'ZA' }), company(B, { country: 'ZA' })],
    },
  };
  const r = spawnSync(process.execPath, ['--no-warnings', '--import', REGISTER, PLAY], {
    cwd: REPO, encoding: 'utf8', maxBuffer: 1024 * 1024 * 1024, timeout: 120_000,
    input: JSON.stringify({ repo, env: { ...ENV.helpDeskMe, ...ENV.helpDeskHr, AWS_REGION: 'af-south-1' }, world, steps }),
  });
  const last = r.stdout?.trim().split('\n').at(-1) ?? '';
  try { return JSON.parse(last) as Played[]; } catch { throw new Error(`the stand-in run did not finish: ${(r.stderr ?? '').slice(0, 1500)}`); }
}

// ---------------------------------------------------------------- reading what came back

export const statusOf = (r: Played): number | string => (r.threw ? `threw ${r.threw.name}` : r.value?.statusCode);
export const bodyOf = (r: Played): any => { try { return JSON.parse(r.value?.body); } catch { return r.value?.body; } };
export const writes = (r: Played): AwsCall[] => r.calls.filter((c) => c.write);
export const itemRow = (r: Played, id: string, tenant = A): any => r.rows.find((x) => x.pk === `TENANT#${tenant}#ITEMS` && x.sk === `ITEM#${id}`);
export const versionRows = (r: Played, id: string, tenant = A): any[] => r.rows.filter((x) => x.pk === `TENANT#${tenant}#ITEM#${id}`);
export const searchRows = (r: Played, tenant = A): any[] => r.rows.filter((x) => x.pk === `TENANT#${tenant}#SEARCH`);
/** Everything the search rows of a company say, as one text. */
export const searchText = (r: Played, tenant = A): string => searchRows(r, tenant).map((x) => (x.words?.gz ?? JSON.stringify(x.words ?? ''))).join('\n');

// ---------------------------------------------------------------- rows made here, for a big or an odd library

export type Made = { id: string; tenant?: string; state?: string; kind?: string; title?: string; words?: string; summary?: string; url?: string; topic?: string; audience?: unknown; review?: string; changed?: string; bytes?: number; searchable?: boolean };
/** The rows of one item as spec section 2 describes them: the item, its version 1 and, when it is published, its search row. */
export function made(m: Made): Row[] {
  const tenant = m.tenant ?? A;
  const kind = m.kind ?? 'article';
  const state = m.state ?? 'PUBLISHED';
  const live = state === 'PUBLISHED';
  const text = kind === 'link' ? undefined : m.words ?? `Words of ${m.id}`;
  const shared = { tenant_id: tenant, item_id: m.id, kind, title: m.title ?? `Title ${m.id}`, ...(kind === 'link' ? { summary: m.summary ?? `Line ${m.id}`, url: m.url ?? 'https://made.example/' } : {}), topic_id: m.topic ?? 'pay', audience: m.audience ?? { kind: 'all' }, review_on: m.review ?? IN_A_YEAR, version: 1 };
  const changed = m.changed ?? '2027-01-05T08:00:00.000Z';
  const searchable = m.searchable ?? true;
  return [
    {
      pk: `TENANT#${tenant}#ITEMS`, sk: `ITEM#${m.id}`, ...shared, state, rev: 1, published_version: state === 'DRAFT' ? null : 1, words_bytes: m.bytes ?? Buffer.byteLength(text ?? ''), searchable, created_at: changed, created_by: 'sub-hr-a', changed_at: changed, changed_by: 'sub-hr-a',
      confirmed_at: live ? changed : null, confirmed_by: live ? 'sub-hr-a' : null, confirmed_by_name: live ? 'Naledi Khoza' : null,
    },
    { pk: `TENANT#${tenant}#ITEM#${m.id}`, sk: 'V#0001', ...shared, ...(text === undefined ? {} : { words: text }), saved_at: changed, saved_by: 'sub-hr-a', ...(state === 'DRAFT' ? {} : { published_at: changed, published_by: 'sub-hr-a' }) },
    ...(state === 'DRAFT' ? [] : [{ pk: `TENANT#${tenant}#SEARCH`, sk: `${m.id}#1`, tenant_id: tenant, item_id: m.id, version: 1, words: { gz: live && searchable ? text ?? '' : '' } }]),
  ];
}
