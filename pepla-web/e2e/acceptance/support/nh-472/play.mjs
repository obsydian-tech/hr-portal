/**
 * NH-472 (HD-15) step A: runs a story, step by step, against the real helpDeskHr and helpDeskMe in one warm process, on nh-458's stand-in AWS (each request
 * is judged by the role of the function that sends it) with nh-461's additions. The tables are kept between steps. It is NH-466's player with what work
 * without a caller needs:
 *   - a step's event may be any event (`event`), and how much time is left goes down with each company the run has finished (`slow`, in ms);
 *   - the clock moves on a millisecond with every request, so "longest ago first" can be told apart;
 *   - the sign-in list may change between steps (`users`), and a failure on purpose may last a number of times (`fail.times`);
 *   - somebody else may write just before each write of a step (`races`: one list of rows for each write).
 * "{{as:path}}" in a body or path takes what an earlier step answered; `land` and `cross` happen between a call's last read and its first write.
 * With "--live" the first line of stdin is the story without steps, then each line is one step and each answer one line (the page tests use it).
 * stdin: { repo, env, now, tables, users, steps }. stdout, last line: one result for each step.
 */
import { NAMES, state } from '../nh-458/stand-in/aws.mjs';
import { extra, marshall, unmarshall } from '../nh-461/aws.mjs';
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';

const live = process.argv.includes('--live');
const asked = live ? createInterface({ input: process.stdin })[Symbol.asyncIterator]() : null;
const { repo, env, now, tables, users, steps } = JSON.parse(live ? (await asked.next()).value : readFileSync(0, 'utf8'));
for (const k of Object.keys(process.env)) if (/^(AWS|HELP_DESK|TENANTS|CORE|UPLOAD|COGNITO|POSTMARK|LEGACY)_/.test(k)) delete process.env[k];
Object.assign(process.env, env);

const out = process.stdout.write.bind(process.stdout);
const RealDate = Date;
let clock = RealDate.parse(now);
globalThis.Date = class extends RealDate {
  constructor(...a) { if (a.length) super(...a); else super(clock); }
  static now() { return clock; }
};
globalThis.fetch = async (url) => { state.calls.push({ service: 'network', op: 'fetch', input: { url: String(url) }, write: true }); throw new Error('stand-in: no network'); };

let lines = [];
const textOf = (a) => (typeof a === 'string' ? a : a instanceof Error ? `${a.name}: ${a.message}\n${a.stack}` : JSON.stringify(a));
for (const level of ['log', 'info', 'warn', 'error', 'debug', 'trace']) console[level] = (...a) => { lines.push({ level, text: a.map(textOf).join(' ') }); };
process.stdout.write = (t) => { lines.push({ level: 'stdout', text: String(t) }); return true; };
process.stderr.write = (t) => { lines.push({ level: 'stderr', text: String(t) }); return true; };

const idOf = (r) => `${r.pk}\u0000${r.sk}`;
const rowIn = (r) => { const m = marshall(JSON.parse(JSON.stringify(r).replaceAll('"@now"', JSON.stringify(new RealDate(clock).toISOString()))), { removeUndefinedValues: true }); if (Array.isArray(r.modules)) m.modules = { SS: r.modules }; return m; };
let after = null;
let lag = null;
/** A table that can let something happen straight after one row was read. */
class Table extends Map {
  get(k) {
    const row = super.get(k);
    if (after && k.includes(after.has)) { const { rows } = after; after = null; clock += 1000; put(rows); clock += 1000; }
    return row;
  }
  /** Only the list index is behind: the request being answered is the last one written down. */
  values() {
    const all = [...super.values()];
    if (!lag || state.calls.at(-1)?.input?.IndexName !== 'hr_list') return all;
    const old = new Map(lag.map((r) => [idOf(r), rowIn(r)]));
    return [...all.filter((m) => !old.has(`${m.pk.S}\u0000${m.sk.S}`)), ...old.values()];
  }
}
/** Every request of the functions, in both forms they may use: the clock moves on, and somebody else may write first. */
let races = [];
const push = Array.prototype.push;
class Calls extends Array { push(c) { clock += 1; return push.call(this, c); } }
function put(all) { for (const [t, rows] of Object.entries(all ?? {})) for (const r of rows) state.tables[t].set(idOf(r), rowIn(r)); }
state.tables = Object.fromEntries(Object.keys(NAMES).map((t) => [t, new Table()]));
put(tables);
state.users = users ?? [];
state.files = {};

const answers = {};
const look = (token) => {
  const [as, path] = token.split(':');
  let v = answers[as];
  for (const p of path.split('.')) v = Array.isArray(v) ? v.find((x) => x?.id === p) ?? v[Number(p)] : v?.[p];
  return v === undefined ? `nothing-at-${as}-${path.replace(/\W/g, '-')}` : v;
};
const fill = (v) => {
  if (typeof v === 'string') { const m = /^\{\{([^}]+)\}\}$/.exec(v); return m ? look(m[1]) : v; }
  if (Array.isArray(v)) return v.map(fill);
  return v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fill(x)])) : v;
};
function eventFor(event) {
  const e = structuredClone(event);
  e.pathParameters = fill(e.pathParameters);
  e.rawPath = String(e.rawPath).replace(/%7B%7B(.+?)%7D%7D/g, (_m, t) => encodeURIComponent(String(look(decodeURIComponent(t)))));
  if (typeof e.body === 'string') { try { e.body = JSON.stringify(fill(JSON.parse(e.body))); } catch { /* sent as it is */ } }
  return e;
}

const handlers = {};
/** A failure that lasts `times` requests; without it, `once` or for ever. */
function failing(f) {
  if (!f?.times) return f ?? null;
  let left = f.times;
  return { ...f, get once() { left -= 1; return left <= 0; } };
}
/** What is left of 29 seconds: each company finished in this step took `slow` ms. */
function timeLeft(step) {
  const done = () => [...state.tables.help_desk.values()].filter((m) => m.sk.S === 'PRIVATE#ACTIVE' && m.run_done).map((m) => `${m.pk.S} ${JSON.stringify(m.run_done)}`);
  const before = new Set(done());
  return () => 29_000 - (step.slow ?? 0) * done().filter((x) => !before.has(x)).length;
}
async function call(step) {
  const r = { value: undefined };
  const calls = new Calls();
  const own = [];
  const fn = step.fn ?? 'helpDeskMe';
  const mine = () => { state.calls = calls; lines = own; state.fn = fn; process.env.AWS_LAMBDA_FUNCTION_NAME = fn; };
  mine();
  state.pageSize = step.pageSize ?? 1000;
  if (step.now) clock = RealDate.parse(step.now);
  if (step.users) state.users = step.users;
  races = [...(step.races ?? [])];
  after = step.after ?? null;
  lag = step.lag ?? null;
  state.fail = step.fail?.op === 'ListUsersInGroup' ? step.fail : null;
  Object.assign(extra, { fail: failing(step.fail), wrote: false, reads: 0, mostReads: 0, between: null });
  if (step.races) {
    // Read by nh-461's send() at every write, before it is judged.
    Object.defineProperty(extra, 'wrote', { configurable: true, get: () => false, set: () => undefined });
    extra.between = async () => { put({ help_desk: races.shift() ?? [] }); };
  } else if (Object.getOwnPropertyDescriptor(extra, 'wrote').get) Object.defineProperty(extra, 'wrote', { configurable: true, writable: true, value: false });
  if (step.cross || step.land) {
    extra.between = async () => {
      const kept = { ...extra };
      put(step.land);
      if (step.cross) r.crossed = await call(step.cross);
      Object.assign(extra, kept);
      mine();
    };
  }
  const left = timeLeft(step);
  try {
    handlers[fn] ??= (await import(pathToFileURL(`${repo}/lambda/${fn}/index.mjs`).href)).handler;
    r.value = await handlers[fn](step.event.requestContext ? eventFor(step.event) : structuredClone(step.event), { functionName: fn, awsRequestId: 'req-472', getRemainingTimeInMillis: left });
  } catch (e) { r.threw = { name: e?.name ?? 'Error', message: String(e?.message ?? e).slice(0, 400) }; }
  if (step.as) { try { answers[step.as] = JSON.parse(r.value.body); } catch { /* nothing to use later */ } }
  Object.assign(r, { calls, lines: own, mostReads: extra.mostReads });
  return r;
}
async function play(step) {
  if (step.now) clock = RealDate.parse(step.now);
  put(step.put);
  for (const [t, keys] of Object.entries(step.remove ?? {})) for (const k of keys) state.tables[t].delete(idOf(k));
  if (step.users) state.users = step.users;
  if (!step.event) return { calls: [], lines: [], rows: rowsNow() };
  const r = await call(step);
  if (!step.quiet) r.rows = rowsNow();
  return JSON.parse(JSON.stringify(r));
}
const rowsNow = () => [...state.tables.help_desk.values()].map(unmarshall).sort((a, b) => (idOf(a) < idOf(b) ? -1 : 1));
if (live) {
  for (let next = await asked.next(); !next.done; next = await asked.next()) if (next.value.trim()) out(`${JSON.stringify(await play(JSON.parse(next.value)))}\n`);
  process.exit(0);
}
const results = [];
for (const step of steps) results.push(await play(step));
out(`\n${JSON.stringify(results)}\n`, () => process.exit(0));
