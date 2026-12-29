/**
 * NH-461: runs a story, step by step, against the real helpDeskHr and helpDeskMe in one warm process. The tables are kept between steps, so
 * what HR's call wrote is what the employee's call is judged by. A step may have another person's whole call land between its own last read and
 * its first write (`cross`), or fail one request on purpose (`fail`).
 * stdin: { repo, env, world, steps }. stdout, last line: one result for each step, with the help desk table as it is after it. Binary fields
 * come out as { gz: "the words" } when they are gzip, else as { bytes: base64 }.
 */
import { NAMES, state } from '../nh-458/stand-in/aws.mjs';
import { extra, marshall, unmarshall } from './aws.mjs';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';

const { repo, env, world, steps } = JSON.parse(readFileSync(0, 'utf8'));
for (const k of Object.keys(process.env)) if (/^(AWS|HELP_DESK|TENANTS|CORE|UPLOAD|COGNITO|POSTMARK|LEGACY)_/.test(k)) delete process.env[k];
Object.assign(process.env, env);

const out = process.stdout.write.bind(process.stdout);
const RealDate = Date;
let clock = RealDate.parse(world.now);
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
const rowIn = (r) => {
  const m = marshall(Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v && typeof v === 'object' && 'gz' in v ? gzipSync(Buffer.from(v.gz, 'utf8')) : v])), { removeUndefinedValues: true });
  if (Array.isArray(r.modules)) m.modules = { SS: r.modules };
  for (const v of Object.values(m)) if (v.B) v.B = Buffer.from(v.B).toString('base64');
  return m;
};
const rowOut = (m) => Object.fromEntries(Object.entries(unmarshall(m)).map(([k, v]) => {
  if (!(v instanceof Uint8Array)) return [k, v];
  try { return [k, { gz: gunzipSync(v).toString('utf8') }]; } catch { return [k, { bytes: Buffer.from(v).toString('base64') }]; }
}));
state.tables = Object.fromEntries(Object.keys(NAMES).map((t) => [t, new Map((world.tables[t] ?? []).map((r) => [idOf(r), rowIn(r)]))]));
state.users = world.users ?? [];
state.files = {};

const handlers = {};
async function call(step) {
  const r = { value: undefined };
  const calls = [];
  const own = [];
  state.calls = calls;
  lines = own;
  state.fn = step.fn ?? 'helpDeskHr';
  state.pageSize = step.pageSize ?? 1000;
  if (step.now) clock = RealDate.parse(step.now);
  Object.assign(extra, { fail: step.fail ?? null, wrote: false, reads: 0, mostReads: 0, between: null });
  if (step.cross || step.land) {
    extra.between = async () => {
      const mine = { ...extra };
      for (const row of step.land ?? []) state.tables.help_desk.set(idOf(row), rowIn(row));
      if (step.cross) r.crossed = await call(step.cross);
      Object.assign(extra, mine);
      state.calls = calls;
      lines = own;
      state.fn = step.fn ?? 'helpDeskHr';
    };
  }
  const { fn } = state;
  try {
    handlers[fn] ??= (await import(pathToFileURL(`${repo}/lambda/${fn}/index.mjs`).href)).handler;
    r.value = await handlers[fn](structuredClone(step.event), { functionName: fn, awsRequestId: 'req-461', getRemainingTimeInMillis: () => 10_000 });
  } catch (e) { r.threw = { name: e?.name ?? 'Error', message: String(e?.message ?? e).slice(0, 400) }; }
  r.calls = calls;
  r.lines = own;
  r.mostReads = extra.mostReads;
  return r;
}
const results = [];
for (const step of steps) {
  for (const row of step.put ?? []) state.tables.help_desk.set(idOf(row), rowIn(row));
  const r = await call(step);
  if (!step.quiet) r.rows = [...state.tables.help_desk.values()].map(rowOut).sort((a, b) => (idOf(a) < idOf(b) ? -1 : 1));
  results.push(JSON.parse(JSON.stringify(r)));
}
out(`\n${JSON.stringify(results)}\n`, () => process.exit(0));
