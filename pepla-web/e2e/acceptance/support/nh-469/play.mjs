/**
 * NH-469: runs one story against the real helpDeskHr and helpDeskMe in one warm process, on the nh-458 stand-in AWS (which judges every request by
 * the calling function's own role). Like nh-460's player the tables are kept between steps. It adds what this card needs: a step names its function,
 * may change people or rows first (put, remove), may read in small pages (pageSize), and the most requests of one kind under way at once are counted.
 * stdin: { repo, envs, world, steps }. stdout, last line: one result for each step, with the help desk table as it is after that step.
 * With "--live" the first line of stdin is that object without steps; then each line is one step and each answer one line (the page tests use it).
 */
import { NAMES, offer, state } from '../nh-458/stand-in/aws.mjs';
import { marshall, unmarshall } from '../nh-435/fake-aws/util-dynamodb.mjs';
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';

const live = process.argv.includes('--live');
const asked = live ? createInterface({ input: process.stdin })[Symbol.asyncIterator]() : null;
const { repo, envs, world, steps } = JSON.parse(live ? (await asked.next()).value : readFileSync(0, 'utf8'));
const out = process.stdout.write.bind(process.stdout);
const use = (fn) => {
  for (const k of Object.keys(process.env)) if (/^(AWS|HELP_DESK|TENANTS|CORE|UPLOAD|COGNITO|POSTMARK|LEGACY)_/.test(k)) delete process.env[k];
  Object.assign(process.env, envs[fn], { AWS_REGION: 'af-south-1', AWS_LAMBDA_FUNCTION_NAME: fn });
  state.fn = fn;
};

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

// Reads of the people table under way at once. A real read takes a moment, so each one here waits for the next turn of the loop.
let underWay = 0;
let most = 0;
for (const [pkg, name] of [['@aws-sdk/client-dynamodb', 'DynamoDBClient'], ['@aws-sdk/lib-dynamodb', 'DynamoDBDocumentClient']]) {
  const proto = offer(pkg, name).prototype;
  const send = proto.send;
  proto.send = async function slow(command) {
    const people = command?.input?.TableName === NAMES.core_people && !command.input.IndexName;
    if (people) { underWay += 1; most = Math.max(most, underWay); await new Promise((done) => { setImmediate(done); }); }
    try { return await send.call(this, command); } finally { if (people) underWay -= 1; }
  };
}

const idOf = (r) => `${r.pk}\u0000${r.sk}`;
const rowOf = (r) => { const m = marshall(r, { removeUndefinedValues: true }); if (Array.isArray(r.modules)) m.modules = { SS: r.modules }; return m; };
state.tables = Object.fromEntries(Object.keys(NAMES).map((t) => [t, new Map((world.tables[t] ?? []).map((r) => [idOf(r), rowOf(r)]))]));
state.users = world.users ?? [];
state.files = {};

const loaded = {};
async function one(step) {
  use(step.fn);
  state.calls = [];
  state.pageSize = step.pageSize ?? 1000;
  lines = [];
  most = 0;
  for (const [t, rows] of Object.entries(step.put ?? {})) for (const r of rows) state.tables[t].set(idOf(r), rowOf(r));
  for (const [t, keys] of Object.entries(step.remove ?? {})) for (const k of keys) state.tables[t].delete(idOf(k));
  let raced = false;
  // Read by aws.mjs on every request, after the request is written down: the one place to step in between a read and a write.
  state.fail = !step.race ? step.fail ?? null : {
    get op() {
      const c = state.calls.at(-1);
      if (!raced && c?.write && c.service === 'dynamodb') { raced = true; for (const r of step.race) state.tables.help_desk.set(idOf(r), rowOf(r)); }
      return '\u0000none';
    },
  };
  if (step.now) clock = RealDate.parse(step.now);
  const r = { value: undefined };
  try {
    if (step.module) {
      const m = await import(pathToFileURL(`${repo}/${step.module}`).href);
      r.value = typeof m[step.call] === 'function' ? await m[step.call](...(step.args ?? [])) : m[step.call];
    } else {
      loaded[step.fn] ??= (await import(pathToFileURL(`${repo}/lambda/${step.fn}/index.mjs`).href)).handler;
      r.value = await loaded[step.fn](structuredClone(step.event), { functionName: step.fn, awsRequestId: 'req-469', getRemainingTimeInMillis: () => 29_000 });
    }
  } catch (e) { r.threw = { name: e?.name ?? 'Error', message: String(e?.message ?? e) }; }
  // A read still under way when another one failed belongs to this step, not to the next one.
  while (underWay > 0) await new Promise((done) => { setImmediate(done); });
  r.calls = state.calls;
  r.lines = lines;
  r.most = most;
  r.rows = [...state.tables.help_desk.values()].map((m) => unmarshall(m)).sort((a, b) => (idOf(a) < idOf(b) ? -1 : 1));
  return JSON.parse(JSON.stringify(r));
}
if (live) {
  for (let next = await asked.next(); !next.done; next = await asked.next()) if (next.value.trim()) out(`${JSON.stringify(await one(JSON.parse(next.value)))}\n`);
  process.exit(0);
}
const results = [];
for (const step of steps) results.push(await one(step));
out(`\n${JSON.stringify(results)}\n`, () => process.exit(0));
