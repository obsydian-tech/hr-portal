/**
 * NH-465: runs a story, step by step, against the real helpDeskMe and helpDeskHr in one warm process, on nh-458's stand-in AWS (each request is judged by
 * the role of the function that sends it) with nh-461's additions. The tables are kept between steps. A step may
 *   - use what an earlier step answered: "{{form:topics.pay.seen}}" in the body or the path (a list is looked up by position or by id);
 *   - have rows land, or another whole call happen, between its last read and its first write (`land`, `cross`);
 *   - have rows land straight after it read a certain row, two seconds passing (`after`: { has, rows }; "@now" in a row is that moment);
 *   - fail one request on purpose (`fail`, as in ../nh-461/aws.mjs).
 * stdin: { repo, env, now, tables, users, steps }. stdout, last line: one result for each step.
 */
import { NAMES, state } from '../nh-458/stand-in/aws.mjs';
import { extra, marshall, unmarshall } from '../nh-461/aws.mjs';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const { repo, env, now, tables, users, steps } = JSON.parse(readFileSync(0, 'utf8'));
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
/** A table that can let something happen straight after one row was read. */
class Table extends Map {
  get(k) {
    const row = super.get(k);
    if (after && k.includes(after.has)) { const { rows } = after; after = null; clock += 1000; put(rows); clock += 1000; }
    return row;
  }
}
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
async function call(step) {
  const r = { value: undefined };
  const calls = [];
  const own = [];
  const fn = step.fn ?? 'helpDeskMe';
  const mine = () => { state.calls = calls; lines = own; state.fn = fn; process.env.AWS_LAMBDA_FUNCTION_NAME = fn; };
  mine();
  state.pageSize = step.pageSize ?? 1000;
  if (step.now) clock = RealDate.parse(step.now);
  after = step.after ?? null;
  Object.assign(extra, { fail: step.fail ?? null, wrote: false, reads: 0, mostReads: 0, between: null });
  if (step.cross || step.land) {
    extra.between = async () => {
      const kept = { ...extra };
      put(step.land);
      if (step.cross) r.crossed = await call(step.cross);
      Object.assign(extra, kept);
      mine();
    };
  }
  try {
    handlers[fn] ??= (await import(pathToFileURL(`${repo}/lambda/${fn}/index.mjs`).href)).handler;
    r.value = await handlers[fn](eventFor(step.event), { functionName: fn, awsRequestId: 'req-465', getRemainingTimeInMillis: () => 10_000 });
  } catch (e) { r.threw = { name: e?.name ?? 'Error', message: String(e?.message ?? e).slice(0, 400) }; }
  if (step.as) { try { answers[step.as] = JSON.parse(r.value.body); } catch { /* nothing to use later */ } }
  Object.assign(r, { calls, lines: own, mostReads: extra.mostReads });
  return r;
}
const results = [];
for (const step of steps) {
  if (step.now) clock = RealDate.parse(step.now);
  put(step.put);
  for (const [t, keys] of Object.entries(step.remove ?? {})) for (const k of keys) state.tables[t].delete(idOf(k));
  // An update made outside any call (what a later card's own call would do): fields changed on a row that is there; null takes one away.
  for (const [has, fields] of Object.entries(fill(step.bend ?? {}))) {
    for (const [k, m] of state.tables.help_desk) {
      if (!k.includes(has.startsWith('{{') ? String(look(has.slice(2, -2))) : has) || !k.endsWith('\u0000HEAD')) continue;
      const row = unmarshall(m);
      for (const [f, v] of Object.entries(fields)) { if (v === null) delete row[f]; else row[f] = v === '+1' ? row[f] + 1 : v; }
      state.tables.help_desk.set(k, marshall(row));
    }
  }
  if (!step.event) { results.push({ calls: [], lines: [] }); continue; }
  const r = await call(step);
  if (!step.quiet) r.rows = [...state.tables.help_desk.values()].map(unmarshall).sort((a, b) => (idOf(a) < idOf(b) ? -1 : 1));
  results.push(JSON.parse(JSON.stringify(r)));
}
out(`\n${JSON.stringify(results)}\n`, () => process.exit(0));
