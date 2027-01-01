/**
 * NH-553: support/nh-528/play.mjs with a stand-in Google beside Apple. Runs a story, step by step, against the real sendPhoneAlert in one warm process.
 * A step: { events, copies, shift, put, remove, old, secret, users, fail, apple, normal, google }. `shift` moves the clock on (ms); `copies` runs the
 * events at the same time, each in a copy of the function of its own; `old` is what the index and a read that is not fresh still show.
 * stdin: { repo, env, now, tables, users, secret, steps }. stdout, last line: one result for each step.
 */
import { google } from './stand-in/google.mjs'; // first: it takes Node's own ways out before they are closed
import { NAMES, keyOf, state } from '../nh-528/stand-in/aws.mjs';
import { apple, leftOpen } from '../nh-528/stand-in/apple.mjs';
import { marshall, unmarshall } from '../nh-435/fake-aws/util-dynamodb.mjs';
import { existsSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const { repo, env, now, tables, users, secret, steps } = JSON.parse(readFileSync(0, 'utf8'));
const asked = new Set();
const own = Object.fromEntries(Object.entries(process.env).filter(([k]) => /^(PATH|HOME|TZ|LANG)$/.test(k)));
const saw = (t, k) => { if (typeof k === 'string') asked.add(k); };
Object.defineProperty(process, 'env', {
  configurable: true, enumerable: true,
  value: new Proxy({ ...own, AWS_REGION: 'af-south-1', AWS_LAMBDA_FUNCTION_NAME: 'sendPhoneAlert', ...env }, { get(t, k) { saw(t, k); return t[k]; }, has(t, k) { saw(t, k); return k in t; } }),
});

const out = process.stdout.write.bind(process.stdout);
const RealDate = Date;
let ahead = RealDate.parse(now) - RealDate.now();
globalThis.Date = class extends RealDate {
  constructor(...a) { if (a.length) super(...a); else super(RealDate.now() + ahead); }
  static now() { return RealDate.now() + ahead; }
};

let lines = [];
const full = (o) => { const more = []; for (let e = o; e instanceof Error && more.length < 5; e = e.cause) more.push(`${e.name}: ${e.message}\n${e.stack}\n${JSON.stringify(e)}`); return more.join('\n'); };
/** What an error says in its own words, without the stack: its name, message and own fields, and those of its causes. */
const saidBy = (o) => { const out = []; for (let e = o; e instanceof Error && out.length < 5; e = e.cause) out.push(`${e.name} ${e.message} ${JSON.stringify(e)}`); return out.join(' ') || String(o); };
const textOf = (a) => (typeof a === 'string' ? a : a instanceof Error ? full(a) : JSON.stringify(a, (k, v) => (v instanceof Error ? full(v) : v)));
for (const level of ['log', 'info', 'warn', 'error', 'debug', 'trace', 'dir', 'table']) console[level] = (...a) => { lines.push({ level, text: a.map(textOf).join(' ') }); };
process.stdout.write = (t) => { lines.push({ level: 'stdout', text: String(t).trimEnd() }); return true; };
process.stderr.write = (t) => { lines.push({ level: 'stderr', text: String(t).trimEnd() }); return true; };
const loose = [];
for (const k of ['unhandledRejection', 'uncaughtException']) process.on(k, (e) => { loose.push(`${k} ${e?.code ?? ''} ${e?.message ?? e}`); });

const mapOf = (table, rows) => new Map(rows.map((r) => { const m = marshall(r, { removeUndefinedValues: true }); if (Array.isArray(r.modules)) m.modules = { SS: r.modules }; return [keyOf(table, m), m]; }));
const put = (all) => { for (const [t, rows] of Object.entries(all ?? {})) for (const [k, v] of mapOf(t, rows)) state.tables[t].set(k, v); };
state.tables = Object.fromEntries(Object.keys(NAMES).map((t) => [t, new Map()]));
put(tables);
state.users = users ?? [];
state.secret = secret ?? null;
apple.land = put;
google.land = put;

const FILE = `${repo}/lambda/sendPhoneAlert/index.mjs`;
const handlers = {};
async function call(event, copy) {
  try {
    handlers[copy] ??= (await import(`${pathToFileURL(FILE).href}?copy=${copy}`)).handler;
    const value = await handlers[copy](structuredClone(event), { functionName: 'sendPhoneAlert', awsRequestId: 'req-528', getRemainingTimeInMillis: () => 30_000 });
    return { value: value ?? null };
  } catch (e) { return { threw: { name: String(e?.name ?? 'Error'), text: full(e) || String(e), said: saidBy(e) } }; }
}
async function play(step) {
  ahead += step.shift ?? 0;
  put(step.put);
  for (const [t, keys] of Object.entries(step.remove ?? {})) for (const k of keys) state.tables[t].delete(keyOf(t, marshall(k)));
  state.old = Object.fromEntries(Object.entries(step.old ?? {}).map(([t, rows]) => [t, mapOf(t, rows)]));
  if (step.users) state.users = step.users;
  if (step.secret !== undefined) state.secret = step.secret;
  state.fail = step.fail ? [step.fail].flat() : [];
  apple.answers = step.apple ?? {};
  apple.normal = step.normal ?? {};
  google.plan = step.google ?? {};
  state.time = []; state.n = 0; lines = [];
  const at = Date.now();
  const began = performance.now();
  const runs = step.copies ? await Promise.all(step.events.map((e, i) => call(e, i + 1))) : [];
  if (!step.copies) for (const e of step.events) runs.push(await call(e, 0));
  const took = performance.now() - began;
  const length = state.time.length;
  const open = leftOpen();
  await new Promise((ok) => { setTimeout(ok, 60); });
  const late = state.time.slice(length).filter((e) => ['aws', 'connect', 'request', 'outside', 'google'].includes(e.what)).map((e) => `${e.what} ${e.op ?? e.side ?? e.call ?? e.to}`);
  const time = structuredClone(state.time); // Apple and Google hear of a given-up request a moment later
  open.push(...time.filter((e) => e.what === 'google' && e.done === undefined).map((e) => `google ${e.call}`));
  return { at, took, runs, time, lines, open, late, loose: loose.splice(0), rows: [...state.tables.phones.values()].map(unmarshall).sort((a, b) => (a.pk < b.pk ? -1 : 1)) };
}
const results = [];
for (const step of steps) results.push(await play(step));
out(`\n${JSON.stringify({ there: existsSync(FILE), asked: [...asked], results })}\n`, () => process.exit(0));
