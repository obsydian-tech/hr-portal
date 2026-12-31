import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { expect } from '../fixtures';
import { REPO } from '../infra-harness';
import { callOf, type Call } from '../nh-458/calls';
import { ENV, USERS, eventOf, mark, question, type Caller, type Row, type Send } from '../nh-458/world';
import { partsOf } from '../nh-460/world';
import { A, B, OLD, T, WHO, active, bodyOf, saved, someone, statusOf, worldOf, writes, type Desk, type Played, type Step as Old, type World } from '../nh-469/world';

/**
 * NH-470 (HD-13): the made-up company the private people, opening, the checklist and the stand-ins run against. Every company, person and word is
 * invented. The stand-in AWS is nh-458's: it refuses whatever the calling function's own role refuses. Most helpers are nh-469's.
 */
export { A, B, OLD, T, WHO, active, bodyOf, saved, someone, statusOf, writes, type Desk, type Played, type Row };
export { getAll, getOne, library, oneOf, put, read, settingRows, standard, today, versions } from '../nh-469/world';
export type User = (typeof USERS)[number];
/** `races`: rows somebody else writes just before each write of this step. `conflicts`: how many of its writes AWS turns away because two met. */
export type Step = Old & { users?: User[]; races?: Row[][]; conflicts?: number };

// ---------------------------------------------------------------- people

/** Beside nh-469's people: somebody in HR whose sign-in is switched off, one in the HR group who works on another floor, one outside it with an HR title. */
const EXTRA: Row[] = [
  someone(A, 'off-a'), someone(A, 'hr2-a', { department: 'Front desk', job_title: 'Receptionist' }), someone(A, 'titled-a', { job_title: 'HR manager', department: 'HR' }),
  someone(A, 'nomail-a', { work_email: undefined, job_title: undefined }), someone(A, 'fourth-a'), someone(B, 'second-b'),
];
/** The sign-in list with this person in the HR group, out of it, or in it with their sign-in switched off. */
export const hrList = (change: Record<string, 'in' | 'out' | 'off'> = {}): User[] => [
  ...USERS.filter((u) => change[u.sub.replace(/^sub-/, '')] === undefined),
  ...Object.entries(change).filter(([, how]) => how !== 'out').map(([id, how]) => ({ sub: `sub-${id}`, email: `${id}@nh458.example`, groups: ['hr_staff'], enabled: how === 'in' })),
];
const member = (id: string, tenant = A): Row => ({ pk: `USER#sub-${id}`, sk: `TENANT#${tenant}`, tenant_id: tenant });

const PLAY = join(__dirname, 'play.mjs');
const REGISTER = join(__dirname, '..', 'nh-458', 'stand-in', 'register.mjs');
export function theWorld(desk: Desk, folk: Row[] = [], only = false, users?: User[], tenants: Row[] = []): World {
  const w = worldOf(desk, only ? folk : [...EXTRA, ...folk], only);
  const ids = new Set(w.tables.core_people.filter((p) => p['tenant_id'] === A && p['user_sub']).map((p) => String(p['user_sub']).replace(/^sub-/, '')));
  w.tables.tenants = [...w.tables.tenants, ...[...ids].map((id) => member(id)), ...tenants];
  if (users) w.users = users;
  return w;
}
export type Story = { folk?: Row[]; only?: boolean; users?: User[]; tenants?: Row[] };
/** Runs the steps in order, in one warm process, on one set of tables that each step may change. */
export function play(steps: Step[], desk: Desk = [], s: Story = {}): Played[] {
  const r = spawnSync(process.execPath, ['--no-warnings', '--import', REGISTER, PLAY], {
    cwd: REPO, encoding: 'utf8', maxBuffer: 512 * 1024 * 1024, timeout: 150_000,
    input: JSON.stringify({ repo: REPO, envs: ENV, world: theWorld(desk, s.folk, s.only, s.users, s.tenants), steps }),
  });
  const last = r.stdout?.trim().split('\n').at(-1) ?? '';
  try { return JSON.parse(last) as Played[]; } catch { throw new Error(`the stand-in run did not finish: ${(r.stderr ?? '').slice(0, 1500)}`); }
}

// ---------------------------------------------------------------- the calls

const go = (c: Call, by: Caller, s: Send = {}, more: Partial<Step> = {}): Step => ({ fn: c.fn as Step['fn'], event: eventOf(c, by, s), ...more });
export const send = (method: string, path: string, by: Caller, s: Send = {}, more: Partial<Step> = {}): Step => go(callOf(method, path), by, s, more);
export const confirm = (expected: unknown, by: Caller = WHO.admin, more: Partial<Step> = {}) => send('POST', '/settings/private/confirm', by, { body: { expected_version: expected } }, more);
export const opening = (expected: unknown, open: unknown = true, by: Caller = WHO.admin, more: Partial<Step> = {}) => send('POST', '/settings/open', by, { body: { expected_version: expected, open } }, more);
export const readyCall = (by: Caller = WHO.admin, more: Partial<Step> = {}) => send('GET', '/settings/ready', by, {}, more);
export const questions = (by: Caller, more: Partial<Step> = {}) => send('GET', '/hr/questions', by, {}, more);
/** Asks for a link to upload a file for a reply to this question. */
export const uploadFor = (id: string, by: Caller, more: Partial<Step> = {}) =>
  send('POST', '/hr/uploads', by, { body: { name: 'answer.pdf', type: 'application/pdf', size: 1024, for: 'reply', question_id: id, request_id: 'once-470-0001' } }, more);
/** The one door an Administrator has to a limited question: open only when nobody on the limit can read it any more. */
export const limitCall = (id: string, by: Caller = WHO.admin, more: Partial<Step> = {}) => send('POST', '/hr/questions/{id}/limit', by, { id }, more);
/** Any employee's own call: the way to see that the help desk is open to staff. */
export const mine = (by: Caller = WHO.emp, more: Partial<Step> = {}) => send('GET', '/home', by, {}, more);

// ---------------------------------------------------------------- the two people

export const PHONE = '082 555 0134';
/** What the page sends for one person. */
export const one = (id: string, phone = PHONE) => ({ person_id: id, phone });
/** What the server keeps for them (nh-458's people: name, job and work email are made from their id). */
export const copy = (id: string, in_hr: boolean, more: Record<string, unknown> = {}) =>
  ({ person_id: id, phone: PHONE, name: `First-${id} ${mark(A)}-${id}`, job_title: 'Baker', email: `${id}@nh458.example`, in_hr, ...more });
export const pair = (...people: unknown[]) => ({ people, outside_route: true });
/** hr-a is in HR and other-a is not. */
export const GOOD = pair(one('hr-a'), one('other-a'));
export const GOOD_KEPT = pair(copy('hr-a', true), copy('other-a', false));
/** PRIVATE as saved: `version` rows of it, the newest confirmed or not. */
export function privateRows(value: unknown, more: { confirmed?: boolean; version?: number; by?: string } = {}): Row[] {
  const n = more.version ?? 1;
  const rows = saved(A, 'PRIVATE', value, { by: more.by, older: Array.from({ length: n - 1 }, () => ({ value })) });
  return rows.map((r) => (more.confirmed && r['version'] === n ? { ...r, confirmed: true } : r));
}
export const openRows = (open: boolean, version = 1): Row[] => saved(A, 'OPEN', { open }, { older: Array.from({ length: version - 1 }, () => ({ value: { open } })) });

// ---------------------------------------------------------------- stand-ins and questions

export type Entry = { away_id: string; person_id: string; from: string; to: string; since?: string; away_in_hr?: unknown };
export const standIn = (away_id: string, person_id: string, from: string, to: string, more: Partial<Entry> = {}): Entry => ({ away_id, person_id, from, to, ...more });
export const list = (...stand_ins: unknown[]) => ({ stand_ins });
/** A question from emp2-a, who never stands in for anyone. `topic: ''` is a question with no topic. */
export function ask(id: string, topic: string, since: string | undefined, more: { asker?: string; limit?: string[]; handed?: string } = {}): Row[] {
  return question(A, id, { asker: 'emp2-a', topic, since: since ?? T.after, ...more }).map((r) => {
    if (r.sk !== 'HEAD') return r;
    const { topic_since, topic_id, ...rest } = r;
    return { ...rest, ...(topic ? { topic_id } : {}), ...(since === undefined ? {} : { topic_since }) } as Row;
  });
}

// ---------------------------------------------------------------- reading an answer, and what every answer keeps to

export const say = (r: Played) => `${statusOf(r)} ${JSON.stringify(bodyOf(r) ?? r.threw ?? '').slice(0, 600)}`;
export const ok = (r: Played, what: string) => expect(statusOf(r), `${what}: ${say(r)}`).toBe(200);
/** "open": not refused and nothing thrown. What a question call answers is HD-09's business. */
export const gate = (r: Played): string => (r.threw ? `threw ${r.threw.name}` : [401, 403, 404].includes(r.value?.statusCode) ? String(r.value.statusCode) : typeof r.value?.statusCode === 'number' ? 'open' : 'no answer');
export const problems = (r: Played): string[] => ((bodyOf(r)?.problems ?? []) as { path: unknown; code: string }[]).map((p) => `${partsOf(p.path).join('.')} ${p.code}`).sort();
/** "400 INVALID_SETTING people TWO_NEEDED": the whole refusal in one line. */
export const refusal = (r: Played): string => (r.threw ? `threw ${r.threw.name}` : [statusOf(r), bodyOf(r)?.error, ...(bodyOf(r)?.problems ? [problems(r).join(', ')] : [])].filter((x) => x !== undefined).join(' '));
/** A 400 with a problem at this place (or inside it), and this code when the spec names one. */
export function refusedAt(r: Played, place: (string | number)[], code?: string): string {
  if (statusOf(r) !== 400 || bodyOf(r)?.error !== 'INVALID_SETTING') return `not refused: ${say(r)}`;
  const here = ((bodyOf(r).problems ?? []) as { path: unknown; code: unknown }[]).filter((p) => place.every((x, i) => partsOf(p.path)[i] === String(x)));
  if (!here.length) return `no problem at ${place.join('.')}: ${say(r)}`;
  if (code ? !here.some((p) => p.code === code) : !here.every((p) => typeof p.code === 'string' && p.code !== '')) return `not ${code ?? 'a code'}: ${say(r)}`;
  return 'refused';
}
export const signInReads = (r: Played) => r.calls.filter((c) => c.op === 'ListUsersInGroup');

/** Words that may never be in a log line: every name and address in the stand-in store carries one of these, and every phone number here starts so. */
const SECRET = [mark(A), mark(B), 'First-', '@nh458.example', '555', '-a"', 'sub-'];
export function always(results: Played[], secrets: string[] = []): void {
  const bad: string[] = [];
  for (const r of results) {
    if (r.value?.statusCode !== undefined && Object.entries(r.value.headers ?? {}).find(([k]) => k.toLowerCase() === 'cache-control')?.[1] !== 'no-store') bad.push(`no "no-store" on ${r.value.statusCode}`);
    for (const c of r.calls) {
      // NH-468: a file for a reply now gets its upload link, signed with no call to the file store but the one named link:PutObject.
      if (c.ai || (['network', 'postmark', 'sqs', 's3'].includes(c.service) && !(c.service === 's3' && c.op === 'link:PutObject'))) bad.push(`called ${c.service} ${c.op}`);
      if (c.error === 'AccessDeniedException') bad.push(`the role refuses ${c.op} ${JSON.stringify(c.input).slice(0, 300)}`);
      if (c.service === 'dynamodb' && /Delete/.test(c.op)) bad.push(`deletes: ${c.op}`);
      if (c.write && /#MAIL/.test(JSON.stringify(c.input))) bad.push('queues an email');
    }
    if (typeof r.value?.statusCode === 'number' && r.value.statusCode >= 400 && writes(r).some((c) => !c.error)) bad.push(`a ${r.value.statusCode} wrote`);
    for (const l of r.lines) for (const m of [...SECRET, ...secrets]) if (l.text.includes(m)) bad.push(`a log line holds "${m}": ${l.text.slice(0, 200)}`);
  }
  expect([...new Set(bad)], 'what holds for every answer').toEqual([]);
}
/** Open to staff never stands beside fewer than two private people. */
export function neverHalfOpen(results: Played[]): void {
  for (const [i, r] of results.entries()) {
    if (active(r, 'OPEN')?.value.open !== true) continue;
    expect.soft(active(r, 'PRIVATE')?.value.people.length, `after step ${i + 1}: open to staff with two people for private matters`).toBe(2);
  }
}
