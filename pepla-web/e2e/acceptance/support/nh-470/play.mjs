/**
 * NH-470: runs one story against the real helpDeskHr and helpDeskMe in one warm process, on the nh-458 stand-in AWS (which judges every request by
 * the calling function's own role). It is nh-469's player with what this card needs: a step may change the sign-in list first (users), let other
 * people write between a read and a write more than once (races: one list of rows for each write of the step), and have AWS answer its first writes
 * with "two transactions met" (conflicts: how many). One person's rows are looked up by their key, as DynamoDB does, so 5,000 people take no minute.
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
let conflicts = 0;
for (const [pkg, name] of [['@aws-sdk/client-dynamodb', 'DynamoDBClient'], ['@aws-sdk/lib-dynamodb', 'DynamoDBDocumentClient']]) {
  const proto = offer(pkg, name).prototype;
  const send = proto.send;
  proto.send = async function slow(command) {
    const people = command?.input?.TableName === NAMES.core_people && !command.input.IndexName;
    if (people) { underWay += 1; most = Math.max(most, underWay); await new Promise((done) => { setImmediate(done); }); }
    try {
      if (command?.op === 'TransactWriteItems' && conflicts > 0) {
        conflicts -= 1;
        state.calls.push({ service: 'dynamodb', op: command.op, input: JSON.parse(JSON.stringify(command.input)), write: true, error: 'TransactionCanceledException' });
        const Code = 'TransactionConflict';
        throw Object.assign(new Error(`Transaction cancelled, please refer cancellation reasons for specific reasons [${Code}]`), { name: 'TransactionCanceledException', CancellationReasons: [{ Code }, ...command.input.TransactItems.slice(1).map(() => ({ Code: 'None' }))] });
      }
      const pk = people && Object.values(command.input.ExpressionAttributeValues ?? {}).map((v) => v?.S ?? v).find((v) => /#PERSON#/.test(String(v)));
      if (!pk) return await send.call(this, command);
      // aws.mjs answers before its first wait, so the whole table is back in its place before anything else can look at it.
      const all = state.tables.core_people;
      state.tables.core_people = new Map(['PROFILE'].map((sk) => `${pk}\u0000${sk}`).filter((k) => all.has(k)).map((k) => [k, all.get(k)]));
      const answer = send.call(this, command);
      state.tables.core_people = all;
      return await answer;
    } finally { if (people) underWay -= 1; }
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
  if (step.users) state.users = step.users;
  conflicts = step.conflicts ?? 0;
  const races = [...(step.races ?? [])];
  let seen = null;
  // Read by aws.mjs on every request, after the request is written down: the one place to step in between a read and a write.
  state.fail = !step.races ? step.fail ?? null : {
    get op() {
      const c = state.calls.at(-1);
      if (c?.write && c.service === 'dynamodb' && c !== seen) { seen = c; for (const r of races.shift() ?? []) state.tables.help_desk.set(idOf(r), rowOf(r)); }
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
      r.value = await loaded[step.fn](structuredClone(step.event), { functionName: step.fn, awsRequestId: 'req-470', getRemainingTimeInMillis: () => 29_000 });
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
