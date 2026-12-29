import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { REPO } from '../infra-harness';
import { callOf, type Call } from '../nh-458/calls';
import { A, B, ENV, company, eventOf, makeCaller, open, person, type AwsCall, type Caller, type Row, type Send } from '../nh-458/world';

/**
 * NH-462 (HD-05): the made-up companies whose people look for an answer. HR's own calls (NH-461's writer, in helpDeskHr) make every row an
 * employee then reads through helpDeskMe, so these tests hold no second idea of what a row looks like. `bend` changes one field of such a row
 * for the cases the writer refuses to make. One warm process, one set of tables, on nh-458's stand-in AWS, which refuses whatever the
 * function's own role refuses (play.mjs). Every company, person and word is invented.
 */
export { A, B };
export const NOW = '2027-01-08T09:00:00.000Z';
export const HR_NAME = 'Nandi Buthelezi';
export const pk = (tenant: string, ...rest: string[]) => ['TENANT', tenant, ...rest].join('#');

// ---------------------------------------------------------------- people
const who = (name: string, groups: string[], tenant = A, claims: Record<string, unknown> = {}): Caller => {
  const end = tenant === A ? 'a' : 'b';
  return makeCaller(name, groups, { tenant, sub: `sub-${name}-${end}`, person: `${name}-${end}`, claims });
};
const NAMED = { given_name: 'Nandi', family_name: 'Buthelezi' };
export const WHO = {
  packing: who('packing', ['employee']),
  dispatch: who('dispatch', ['employee']),
  noDepartment: who('nodept', ['employee']),
  manager: who('manager', ['manager']),
  hr: who('hr', ['hr_staff'], A, NAMED),
  admin: who('admin', ['admin']),
  noRecord: who('norecord', ['employee']),
  /** HR whose sign-in carries no name: what they publish is confirmed by nobody named. */
  hrNoName: who('hr', ['hr_staff']),
  packingB: who('packing', ['employee'], B),
  hrB: who('hr', ['hr_staff'], B, NAMED),
};
const DEPARTMENTS: Record<string, string | null> = { packing: 'Packing', dispatch: 'Dispatch', nodept: null, manager: 'Site', hr: 'Office', admin: 'Office' };
export const record = (tenant: string, name: string, department = DEPARTMENTS[name] ?? null): Row => {
  const end = tenant === A ? 'a' : 'b';
  return person(tenant, { id: `${name}-${end}`, sub: `sub-${name}-${end}`, department });
};
const PEOPLE = [A, B].flatMap((t) => Object.keys(DEPARTMENTS).map((n) => record(t, n)));
const paused = (by: Caller): Caller => ({ ...by, claims: { ...by.claims, company_paused: 'true' } });
export const inPause = paused;

// ---------------------------------------------------------------- a story: steps run in order on one set of tables
export type Key = { pk: string; sk: string };
export type Fail = { op: string; table?: string; has?: string; secret?: string };
export type Step = {
  fn?: 'helpDeskMe' | 'helpDeskHr'; event?: unknown; now?: string; pageSize?: number; fail?: Fail;
  put?: Partial<Record<'help_desk' | 'core_people' | 'tenants', Row[]>>; remove?: Key[];
};
export type Played = { value: any; threw?: { name: string; message: string }; calls: AwsCall[]; lines: { level: string; text: string }[]; rows?: Row[] };
const PLAY = join(__dirname, 'play.mjs');
const REGISTER = join(__dirname, '..', 'nh-458', 'stand-in', 'register.mjs');

/** `desk` is added to two companies open to staff. `repo` is the tree whose lambda/ runs. The help desk rows come back with the last step only. */
export function play(steps: Step[], desk: Row[] = [], repo = REPO): Played[] {
  const members = PEOPLE.map((p): Row => ({ pk: `USER#${String(p['user_sub'])}`, sk: `TENANT#${String(p['tenant_id'])}`, tenant_id: p['tenant_id'], created_at: '2026-01-05T08:00:00.000Z' }));
  const r = spawnSync(process.execPath, ['--no-warnings', '--import', REGISTER, PLAY], {
    cwd: REPO, encoding: 'utf8', maxBuffer: 512 * 1024 * 1024, timeout: 170_000,
    input: JSON.stringify({
      repo, env: { ...ENV.helpDeskHr, ...ENV.helpDeskMe, AWS_REGION: 'af-south-1' }, now: NOW, steps,
      tables: { help_desk: [...open(A, true), ...open(B, true), ...desk], core_people: PEOPLE, tenants: [company(A, { country: 'ZA' }), company(B, { country: 'ZA' }), ...members] },
    }),
  });
  const last = r.stdout?.trim().split('\n').at(-1) ?? '';
  try { return JSON.parse(last) as Played[]; } catch { throw new Error(`the stand-in run did not finish: ${(r.stderr ?? '').slice(0, 2000)}`); }
}

// ---------------------------------------------------------------- the calls
export const HOME = callOf('GET', '/home');
export const SEARCH = callOf('GET', '/search');
export const OPEN_ONE = callOf('GET', '/items/{id}');
export const HELPED = callOf('POST', '/items/{id}/helped');
export const FOUR: Call[] = [HOME, SEARCH, OPEN_ONE, HELPED];
const NO_Q = { q: undefined } as unknown as Record<string, string>;

export const ask = (c: Call, by: Caller, s: Send = {}, more: Partial<Step> = {}): Step => ({ fn: 'helpDeskMe', event: eventOf(c, by, s), ...more });
export const home = (by: Caller, more: Partial<Step> = {}): Step => ask(HOME, by, {}, more);
/** Sends exactly these query fields, none added. */
export const query = (by: Caller, q: Record<string, string>, more: Partial<Step> = {}): Step => ask(SEARCH, by, { query: { ...NO_Q, ...q } }, more);
export const find = (by: Caller, q: string, more: Partial<Step> = {}): Step => query(by, { q }, more);
export const topic = (by: Caller, id: string, more: Partial<Step> = {}): Step => query(by, { topic: id }, more);
export const read = (by: Caller, id: string, more: Partial<Step> = {}): Step => ask(OPEN_ONE, by, { id }, more);
export const helped = (by: Caller, id: string, more: Partial<Step> = {}): Step => ask(HELPED, by, { id }, more);

// ---------------------------------------------------------------- the library, made by HR's own calls
export type Audience = { kind: 'all' } | { kind: 'hr' } | { kind: 'department'; department: string };
export const ALL: Audience = { kind: 'all' };
export const HR_ONLY: Audience = { kind: 'hr' };
export const dept = (department: string): Audience => ({ kind: 'department', department });
export type Def = {
  key: string; kind?: 'question' | 'article' | 'link'; title: string; words?: string; summary?: string; url?: string; topic?: string; audience?: Audience;
  /** published (at `at`) unless said. */ state?: 'published' | 'draft' | 'off'; at?: string; by?: Caller;
};
const C = {
  create: callOf('POST', '/hr/items'), change: callOf('PUT', '/hr/items/{id}'), publish: callOf('POST', '/hr/items/{id}/publish'), off: callOf('POST', '/hr/items/{id}/unpublish'),
};
const hrStep = (c: Call, by: Caller, s: Send, now?: string): Step => ({ fn: 'helpDeskHr', event: eventOf(c, by, s), ...(now ? { now } : {}) });
export const bodyFor = (d: Def): Record<string, unknown> => ({
  kind: d.kind ?? 'question', title: d.title, topic_id: d.topic ?? 'pay', audience: d.audience ?? ALL, review_on: '2027-06-01',
  ...(d.kind === 'link' ? { summary: d.summary ?? 'One line', url: d.url ?? 'https://example.org/page' } : { words: d.words ?? 'Some words.' }),
});
/** The minutes of a December day: later in the list is confirmed later, unless a definition says when. */
const minute = (i: number) => new Date(Date.parse('2026-12-01T08:00:00.000Z') + i * 60_000).toISOString();
export type Library = { rows: Row[]; id: Record<string, string>; defs: Def[] };
const made = new Map<string, Library>();

/** Rows for a company, written by helpDeskHr itself. The run stops with the answer when HR's call is refused. */
export function library(defs: Def[], tenant = A): Library {
  if (!defs.length) return { rows: [], id: {}, defs };
  const known = JSON.stringify([tenant, defs]);
  if (made.has(known)) return structuredClone(made.get(known)!);
  const hrOf = (d: Def): Caller => d.by ?? (tenant === A ? WHO.hr : WHO.hrB);
  const first = play(defs.map((d, i) => hrStep(C.create, hrOf(d), { body: { ...bodyFor(d), request_id: `nh462-${String(i).padStart(4, '0')}` } }, minute(0))));
  first.forEach((r, i) => { if (r.value?.statusCode !== 201) throw new Error(`HR could not create "${defs[i]!.key}": ${JSON.stringify(r.threw ?? r.value).slice(0, 400)} (NH-461's writer must be in this tree)`); });
  const ids = first.map((r) => JSON.parse(r.value.body).id as string);
  const start = ours(first.at(-1)!.rows!);
  const live = defs.flatMap((d, i) => (d.state === 'draft' ? [] : [
    hrStep(C.publish, hrOf(d), { id: ids[i]!, body: { version: 1, request_id: 'nh462-publish' } }, d.at ?? minute(i + 1)),
    ...(d.state === 'off' ? [hrStep(C.off, hrOf(d), { id: ids[i]!, body: { version: 1, request_id: 'nh462-off' } }, minute(i + 1))] : []),
  ]));
  const then = live.length ? play(live, start) : [];
  then.forEach((r) => { if (r.value?.statusCode !== 200) throw new Error(`HR could not publish: ${JSON.stringify(r.threw ?? r.value).slice(0, 400)}`); });
  const lib = { rows: then.length ? ours(then.at(-1)!.rows!) : start, id: Object.fromEntries(defs.map((d, i) => [d.key, ids[i]!])), defs };
  made.set(known, structuredClone(lib));
  return lib;
}
/** Item, version and search rows only: the settings are the story's own. */
const ours = (rows: Row[]) => rows.filter((r) => /#(ITEMS|ITEM#.+|SEARCH)$/.test(r.pk));
/** HR's later calls inside a story. */
export const change = (id: string, d: Def, version: number, by: Caller = WHO.hr, now?: string): Step => hrStep(C.change, by, { id, body: { ...bodyFor(d), version, request_id: 'nh462-change' } }, now);
export const publish = (id: string, version: number, by: Caller = WHO.hr, now?: string): Step => hrStep(C.publish, by, { id, body: { version, request_id: 'nh462-publish' } }, now);
export const takeOff = (id: string, version: number, by: Caller = WHO.hr): Step => hrStep(C.off, by, { id, body: { version, request_id: 'nh462-off' } });

// ---------------------------------------------------------------- rows the writer would not make
export const itemRow = (rows: Row[], id: string): Row => rows.find((r) => r.pk.endsWith('#ITEMS') && r['item_id'] === id)!;
export const searchRow = (rows: Row[], id: string): Row => rows.find((r) => r.pk.endsWith('#SEARCH') && r['item_id'] === id)!;
export const versionRow = (rows: Row[], id: string, version = 1): Row => rows.find((r) => r.pk.endsWith(`#ITEM#${id}`) && r['version'] === version)!;
export const without = (rows: Row[], gone: Row): Row[] => rows.filter((r) => !(r.pk === gone.pk && r.sk === gone.sk));
/** One row with fields changed (undefined takes a field away); the rest as the writer made it. */
export const bend = (rows: Row[], row: Row, fields: Record<string, unknown>): Row[] => rows.map((r) => (r.pk === row.pk && r.sk === row.sk ? { ...r, ...fields } : r));
/** Binary in a row, as play.mjs carries it. */
export const zip = (words: string) => ({ $bin: gzipSync(Buffer.from(words, 'utf8')).toString('base64') });
const unzip = (v: any): string => { const b = Buffer.from(v?.$bin ?? '', 'base64'); return b.length ? gunzipSync(b).toString('utf8') : ''; };
/** Company A's rows as company B would have them: the same ids and topics, its own words. */
export function moveTo(rows: Row[], from: string, to: string, swap: [RegExp, string]): Row[] {
  const text = (v: unknown): unknown => (typeof v === 'string' ? v.replaceAll(from, to).replace(swap[0], swap[1])
    : v && typeof v === 'object' && '$bin' in v ? zip(unzip(v).replace(swap[0], swap[1])) : Array.isArray(v) ? v.map(text) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, text(x)])) : v);
  return rows.map((r) => text(r) as Row);
}
/** The counts of one month, as they stand. */
export const monthRow = (rows: Row[], month: string, tenant = A): Row | undefined => rows.find((r) => r.pk === pk(tenant, 'STATS') && r.sk === `MONTH#${month}`);

// ---------------------------------------------------------------- reading an answer
export const statusOf = (r: Played): number | string => (r.threw ? `threw ${r.threw.name}` : r.value?.statusCode);
export const bodyOf = (r: Played): any => { try { return JSON.parse(r.value?.body); } catch { return r.value?.body; } };
export const idsOf = (r: Played): string[] => (bodyOf(r)?.items ?? []).map((i: any) => i.id);
export const writes = (r: Played) => r.calls.filter((c) => c.write);
/** What a request asks of one group of help desk rows (ITEMS, SEARCH, STATS ...). */
export const asked = (r: Played, op: string, group: RegExp) => r.calls.filter((c) => c.op === op && group.test(JSON.stringify(c.input.Key ?? c.input.ExpressionAttributeValues ?? '')));
export const libraryReads = (r: Played) => [...asked(r, 'Query', /#(ITEMS|SEARCH)"/), ...asked(r, 'GetItem', /#SEARCH"/), ...asked(r, 'GetItem', /#ITEM#/)];
