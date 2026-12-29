/**
 * NH-460: runs a list of steps against one real function, in one warm process, on the nh-458 stand-in AWS (which judges every request by the
 * function's own role). Unlike nh-458's run.mjs the tables are NOT put back between steps: each step sees what the steps before it wrote, so a
 * save, a second save and a read of the versions are one story. A step may still fail one request on purpose (fail), like nh-458's.
 * stdin: { fn, repo, env, world, steps }. stdout, last line: one result for each step, with the help desk table as it is after that step.
 */
import { NAMES, state } from '../nh-458/stand-in/aws.mjs';
import { marshall, unmarshall } from '../nh-435/fake-aws/util-dynamodb.mjs';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const { fn, repo, env, world, steps } = JSON.parse(readFileSync(0, 'utf8'));
for (const k of Object.keys(process.env)) if (/^(AWS|HELP_DESK|TENANTS|CORE|UPLOAD|COGNITO|POSTMARK|LEGACY)_/.test(k)) delete process.env[k];
Object.assign(process.env, env);
state.fn = fn;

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
state.tables = Object.fromEntries(Object.keys(NAMES).map((t) => [t, new Map((world.tables[t] ?? []).map((r) => {
  const m = marshall(r, { removeUndefinedValues: true });
  if (Array.isArray(r.modules)) m.modules = { SS: r.modules };
  return [idOf(r), m];
}))]));
state.users = world.users ?? [];
state.files = {};

const url = (rel) => pathToFileURL(`${repo}/${rel}`).href;
let loaded = null;
const results = [];
for (const step of steps) {
  state.calls = [];
  const real = step.fail ?? null;
  let raced = false;
  // state.fail is read by aws.mjs on every request, after the request is written down: the one place to step in between a read and a write.
  // fail.cancel: the transaction is cancelled for those reasons (none of them a failed condition, e.g. a clash or a throttle) and writes nothing.
  state.fail = !step.race && !real?.cancel ? real : {
    get op() {
      const c = state.calls.at(-1);
      if (step.race && !raced && c?.write && c.service === 'dynamodb') {
        raced = true;
        for (const r of step.race) state.tables.help_desk.set(idOf(r), marshall(r, { removeUndefinedValues: true }));
      }
      if (real?.cancel && c?.op === 'TransactWriteItems') {
        c.error = 'TransactionCanceledException';
        throw Object.assign(new Error(`Transaction cancelled, please refer cancellation reasons for specific reasons [${real.cancel.join(', ')}] ${real.secret ?? ''}`), {
          name: 'TransactionCanceledException', CancellationReasons: real.cancel.map((Code) => ({ Code })),
        });
      }
      return real?.cancel ? '\u0000none' : real?.op ?? '\u0000none';
    },
    get table() { return real?.table; }, get has() { return real?.has; }, get secret() { return real?.secret; },
  };
  state.pageSize = 1000;
  lines = [];
  if (step.now) clock = RealDate.parse(step.now);
  const r = { value: undefined };
  try {
    if (step.module) {
      const m = await import(url(step.module));
      r.names = Object.keys(m).sort();
      if (step.call) r.value = typeof m[step.call] === 'function' ? await m[step.call](...(step.args ?? [])) : m[step.call];
    } else {
      loaded ??= (await import(url(`lambda/${fn}/index.mjs`))).handler;
      r.value = await loaded(structuredClone(step.event), { functionName: fn, awsRequestId: 'req-460', getRemainingTimeInMillis: () => 10_000 });
    }
  } catch (e) { r.threw = { name: e?.name ?? 'Error', message: String(e?.message ?? e) }; }
  r.calls = state.calls;
  r.lines = lines;
  r.rows = [...state.tables.help_desk.values()].map((m) => unmarshall(m)).sort((a, b) => (idOf(a) < idOf(b) ? -1 : 1));
  results.push(JSON.parse(JSON.stringify(r)));
}
out(`\n${JSON.stringify(results)}\n`, () => process.exit(0));
