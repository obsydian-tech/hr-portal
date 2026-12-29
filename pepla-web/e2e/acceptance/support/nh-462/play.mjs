/**
 * NH-462: runs a list of steps against the real helpDeskHr (which makes the rows, NH-461) and the real helpDeskMe (which reads them), in one warm
 * process, on the nh-458 stand-in AWS. Each request is judged by the role of the function that sends it. The tables are kept between steps, as in
 * NH-460's player. Binary (the zipped words of a search row) travels as { $bin: base64 } in and out.
 * stdin: { repo, env, now, tables, steps }. stdout, last line: one result for each step; the help desk table comes with the last one.
 */
import { NAMES, state } from '../nh-458/stand-in/aws.mjs';
import { marshall, unmarshall } from '../nh-461/aws.mjs';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const { repo, env, now, tables, steps } = JSON.parse(readFileSync(0, 'utf8'));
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
/** A plain row to the table's own form, and back. Inside the tables binary is base64 (../nh-461/aws.mjs). */
const isBin = (v) => v !== null && typeof v === 'object' && '$bin' in v;
const stored = (r) => {
  const m = marshall(Object.fromEntries(Object.entries(r).filter(([, v]) => !isBin(v))), { removeUndefinedValues: true });
  for (const [k, v] of Object.entries(r)) if (isBin(v)) m[k] = { B: v.$bin };
  if (Array.isArray(r.modules)) m.modules = { SS: r.modules };
  return m;
};
const plain = (m) => Object.fromEntries(Object.entries(unmarshall(m)).map(([k, v]) => [k, v instanceof Uint8Array ? { $bin: Buffer.from(v).toString('base64') } : v]));
state.tables = Object.fromEntries(Object.keys(NAMES).map((t) => [t, new Map((tables[t] ?? []).map((r) => [idOf(r), stored(r)]))]));
state.users = [];
state.files = {};

const loaded = {};
const results = [];
for (const [n, step] of steps.entries()) {
  for (const [t, rows] of Object.entries(step.put ?? {})) for (const r of rows) state.tables[t].set(idOf(r), stored(r));
  for (const k of step.remove ?? []) state.tables.help_desk.delete(idOf(k));
  state.calls = [];
  state.fail = step.fail ?? null;
  state.pageSize = step.pageSize ?? 1000;
  lines = [];
  clock = RealDate.parse(step.now ?? now);
  const fn = step.fn ?? 'helpDeskMe';
  state.fn = fn;
  process.env.AWS_LAMBDA_FUNCTION_NAME = fn;
  const r = { value: undefined };
  try {
    if (step.event) {
      loaded[fn] ??= (await import(pathToFileURL(`${repo}/lambda/${fn}/index.mjs`).href)).handler;
      r.value = await loaded[fn](structuredClone(step.event), { functionName: fn, awsRequestId: 'req-462', getRemainingTimeInMillis: () => 10_000 });
    }
  } catch (e) { r.threw = { name: e?.name ?? 'Error', message: String(e?.message ?? e) }; }
  r.calls = state.calls;
  r.lines = lines;
  if (n === steps.length - 1) r.rows = [...state.tables.help_desk.values()].map(plain).sort((a, b) => (idOf(a) < idOf(b) ? -1 : 1));
  results.push(JSON.parse(JSON.stringify(r)));
}
out(`\n${JSON.stringify(results)}\n`, () => process.exit(0));
