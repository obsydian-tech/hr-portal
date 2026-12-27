// NH-379: new, beside run.mjs (same set-up: console lines and fetch recorded, world.now as the clock). Runs a real handler for a list
// of events in ONE process, as one warm Lambda container does: the module is imported once, so anything the code keeps between runs
// (the AI guard's robot mark, the company switch cache) carries over, as it would in AWS.
//   node --import ./register.mjs run-many.mjs <handler file> <events file>
// The events file is { events: [...], together?: true }. One after the other by default; with together, all at once (two deliveries
// of one event landing in two containers at the same moment are closest to this: their calls interleave). A { service: 'run', n } call
// marks where each run starts. Prints one line: { outcomes: [{ response } | { error }], calls, tables, objects }.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { format } from 'node:util';
import { calls, world } from './world.mjs';
for (const level of ['log', 'info', 'warn', 'error', 'debug', 'trace']) {
  console[level] = (...args) => calls.push({ service: 'log', level: `console.${level}`, message: format(...args) });
}
globalThis.fetch = async (url, init = {}) => {
  calls.push({ service: 'http', op: `${init.method ?? 'GET'} ${String(url)}` });
  throw new Error('NH-379 harness: no outbound HTTP call is allowed');
};
if (world.now) {
  const RealDate = Date;
  const fixed = RealDate.parse(world.now);
  class SetDate extends RealDate {
    constructor(...a) { if (a.length === 0) super(fixed); else super(...a); }
    static now() { return fixed; }
  }
  globalThis.Date = SetDate;
}
const [handlerFile, eventsFile] = process.argv.slice(2);
const { events, together } = JSON.parse(readFileSync(eventsFile, 'utf8'));
const out = { calls, outcomes: [] };
const one = async (event, n) => {
  calls.push({ service: 'run', n });
  try {
    return { response: await handler(event, { awsRequestId: `nh-379-run-${n}`, functionName: 'readRequestProof', getRemainingTimeInMillis: () => 100_000 }) };
  } catch (e) {
    return { error: { name: e?.name, message: String(e?.message ?? e) } };
  }
};
let handler;
try {
  ({ handler } = await import(pathToFileURL(handlerFile).href));
  if (typeof handler !== 'function') throw new Error('the file exports no handler');
  if (together) out.outcomes = await Promise.all(events.map((e, n) => one(e, n)));
  else for (let n = 0; n < events.length; n++) out.outcomes.push(await one(events[n], n));
} catch (e) {
  out.loadError = { name: e?.name, message: String(e?.message ?? e) };
}
out.tables = world.tables;
out.objects = world.s3?.objects ?? {};
process.stdout.write('\n@@NH379@@' + JSON.stringify(out, (_k, v) => (typeof v === 'bigint' ? String(v) : v instanceof Uint8Array ? `<${v.length} bytes>` : v)) + '\n');
