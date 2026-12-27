// NH-403: copied from ../../nh-396/fake-aws (code added only, marked "NH-403").
// NH-396: copied from ../../nh-396-cap/fake-aws (code added only where marked "NH-396").
// NH-396-cap: copied from ../../nh-394/fake-aws unchanged.
// NH-394: copied from ../../nh-374/fake-aws unchanged.
// NH-374: copied from ../../nh-376/fake-aws (code added only, marked "NH-374").
// NH-376: copied from ../../nh-395/fake-aws (code added only, marked "NH-376").
// NH-395: copied from ../../nh-390-b/fake-aws unchanged.
// NH-369: copied from ../../nh-367/fake-aws (code added only, marked "NH-369": a set clock, and the tables left out of the result
// when world.tablesOut is false, so a run over 5,000 people stays small).
// TEN-01: copied from ../../be-17/fake-aws; console output is recorded as log lines too (the BE-15 settings
// check and a trigger may log with console.*), and the result line is marked @@TEN03@@.
// Runs a real handler once, in a fresh process (a cold Lambda):
//   node --import ./register.mjs run.mjs <handler file> <event file>
// Prints one line of JSON: { response, error, calls, tables }. The tables are the world's tables after
// the handler ran, writes included, so the next run can start from them.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { format } from 'node:util';
import { calls, world } from './world.mjs';
// TEN-01: every console line is a recorded log line (never printed, so nothing is lost or mixed into the result).
for (const level of ['log', 'info', 'warn', 'error', 'debug', 'trace']) {
  console[level] = (...args) => calls.push({ service: 'log', level: `console.${level}`, message: format(...args) });
}
// BE-17: no outbound HTTP (Batsi chat calls the Agent API with fetch). Recorded, then refused.
globalThis.fetch = async (url, init = {}) => {
  calls.push({ service: 'http', op: `${init.method ?? 'GET'} ${String(url)}` });
  throw new Error('TEN-01 harness: no outbound HTTP call is allowed');
};
// NH-369 (code added only): world.now (an ISO time) sets the clock the handler sees: new Date() and Date.now() answer it.
// NH-374 (code added only): an event of a batch may carry "@at" (an ISO time): the clock is moved to it before that event runs.
let fixed = 0;
const RealDate = Date;
if (world.now) {
  fixed = RealDate.parse(world.now);
  class SetDate extends RealDate {
    constructor(...a) { if (a.length === 0) super(fixed); else super(...a); }
    static now() { return fixed; }
  }
  globalThis.Date = SetDate;
}
const setClock = (e) => { if (e && e['@at']) { fixed = RealDate.parse(e['@at']); delete e['@at']; } };
// NH-403 (code added only): the time left, for the reminder run (it stops when little is left).
const context = { awsRequestId: 'ten-01-test', functionName: 'ten-01', getRemainingTimeInMillis: () => 290_000 };
const [handlerFile, eventFile] = process.argv.slice(2);
const out = { calls };
try {
  const { handler } = await import(pathToFileURL(handlerFile).href);
  const event = JSON.parse(readFileSync(eventFile, 'utf8'));
  out.t0 = performance.now(); // NH-403: when the handler was called
  // NH-374 (code added only): an event file { "@batch": [event, ...] } runs the handler once per event in this one process (a warm Lambda);
  // out.responses holds each answer and out.response the last.
  if (event && Array.isArray(event['@batch'])) {
    // NH-403 (code added only): an event that throws does not stop the batch: out.errors holds each event's error (or null), out.error the first.
    out.responses = [];
    out.errors = [];
    for (const e of event['@batch']) {
      setClock(e);
      calls.push({ service: 'step', phase: 'begin', t: performance.now() });
      try {
        out.responses.push(await handler(e, context));
        out.errors.push(null);
      } catch (err) {
        out.responses.push(null);
        out.errors.push({ name: err?.name, message: String(err?.message ?? err) });
      }
    }
    out.error = out.errors.find((x) => x) ?? undefined;
    out.response = out.responses[out.responses.length - 1];
  } else out.response = await handler(event, context);
} catch (e) {
  out.error = { name: e?.name, message: String(e?.message ?? e), stack: String(e?.stack ?? e) };
}
out.tables = world.tablesOut === false ? {} : world.tables;
// TEN-03: the pool after the run too (invites create users and set passwords).
out.cognito = world.cognito;
// NH-403: the process ends once the result is out, so a read that is still waiting does not hold the run.
process.stdout.write('\n@@TEN03@@' + JSON.stringify(out, (_k, v) => (typeof v === 'bigint' ? String(v) : v instanceof Uint8Array ? `<${v.length} bytes>` : v)) + '\n', () => process.exit(0));
