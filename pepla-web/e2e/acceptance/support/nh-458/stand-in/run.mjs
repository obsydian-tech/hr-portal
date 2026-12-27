/**
 * NH-458: runs steps against the real functions, in one process for each function, so they are warm between steps as they are on AWS.
 * stdin: { fn, env, world, steps }. stdout, last line: one result for each step. Before each step the tables go back to the world plus that
 * step's own changes, so anything a function keeps in memory between two requests and should not, shows.
 */
import { NAMES, state } from './aws.mjs';
import { marshall } from '../../nh-435/fake-aws/util-dynamodb.mjs';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const { fn, repo, env, world, steps } = JSON.parse(readFileSync(0, 'utf8'));
for (const k of Object.keys(process.env)) if (/^(AWS|HELP_DESK|TENANTS|CORE|UPLOAD|COGNITO|POSTMARK|LEGACY)_/.test(k)) delete process.env[k];
Object.assign(process.env, env);
state.fn = fn;

const out = process.stdout.write.bind(process.stdout);
const RealDate = Date;
let clock = 0;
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
function reset(step) {
  state.tables = Object.fromEntries(Object.keys(NAMES).map((t) => {
    const rows = new Map(world.tables[t].map((r) => [idOf(r), r]));
    for (const r of step.put?.[t] ?? []) rows.set(idOf(r), r);
    for (const r of step.remove?.[t] ?? []) rows.delete(idOf(r));
    return [t, new Map([...rows].map(([, r]) => { const m = marshall(r); if (Array.isArray(r.modules)) m.modules = { SS: r.modules }; return [`${r.pk}\u0000${r.sk}`, m]; }))];
  }));
  state.users = step.users ?? world.users;
  state.files = structuredClone(world.files);
  state.calls = [];
  state.fail = step.fail ?? null;
  state.pageSize = step.pageSize ?? 1000;
  lines = [];
  clock = RealDate.parse(step.now ?? world.now);
}
const problem = (e) => ({ name: e?.name ?? 'Error', message: String(e?.message ?? e) });

const url = (rel) => pathToFileURL(`${repo}/${rel}`).href;
let loaded = null;
const results = [];
for (const step of steps) {
  reset(step);
  const r = { value: undefined };
  try {
    if (step.module) {
      const m = await import(url(step.module));
      r.names = Object.keys(m).sort();
      if (step.call) { const v = typeof m[step.call] === 'function' ? await m[step.call](...(step.args ?? [])) : m[step.call]; r.value = v instanceof Set ? [...v] : v; }
    } else {
      loaded ??= (await import(url(`lambda/${fn}/index.mjs`))).handler;
      r.value = await loaded(structuredClone(step.event), { functionName: fn, awsRequestId: 'req-458', getRemainingTimeInMillis: () => 10_000 });
    }
  } catch (e) { r.threw = problem(e); }
  r.calls = state.calls;
  r.lines = lines;
  results.push(JSON.parse(JSON.stringify(r)));
}
out(`\n${JSON.stringify(results)}\n`, () => process.exit(0));
