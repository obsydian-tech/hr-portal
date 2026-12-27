// NH-441: copied from ../../nh-396/fake-aws (code added only where marked "NH-441").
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
// NH-441 (code added only): world.turnstile makes the person check provider's address answer (every other address is still refused).
// It is one answer or a list (one per call, the last repeated): { status?: 200, body?: object or text, delayMs?: n, never?: true,
// network?: true }. `never` waits until the caller's signal ends the wait; `network` fails as a refused connection does. Each call is
// recorded with its form fields (`form`) and whether it carried a signal. A signal that ends the wait rejects with its reason, as fetch does.
const VERIFY = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
let turnstileSeen = 0;
globalThis.fetch = async (url, init = {}) => {
  const op = `${init.method ?? 'GET'} ${String(url)}`;
  if (!(world.turnstile && String(url) === VERIFY)) {
    calls.push({ service: 'http', op });
    throw new Error('TEN-01 harness: no outbound HTTP call is allowed');
  }
  let form = {};
  try { form = Object.fromEntries(new URLSearchParams(init.body instanceof URLSearchParams ? init.body : String(init.body ?? ''))); } catch { form = { '@unreadable': String(init.body) }; }
  calls.push({ service: 'http', op, url: String(url), form, headers: init.headers ?? {}, signal: Boolean(init.signal) });
  const list = Array.isArray(world.turnstile) ? world.turnstile : [world.turnstile];
  const a = list[Math.min(turnstileSeen++, list.length - 1)] ?? {};
  const signal = init.signal;
  await new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const onAbort = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => { signal?.removeEventListener?.('abort', onAbort); resolve(); }, a.never ? 30_000 : (a.delayMs ?? 0));
    signal?.addEventListener?.('abort', onAbort, { once: true });
  });
  if (a.never) throw new Error('NH-441 harness: the provider never answered and nothing ended the wait');
  if (a.network) throw new TypeError('fetch failed');
  const status = a.status ?? 200;
  const text = typeof a.body === 'string' ? a.body : JSON.stringify(a.body ?? { success: true });
  return { status, ok: status >= 200 && status < 300, headers: new Map([['content-type', typeof a.body === 'string' ? 'text/plain' : 'application/json']]),
    async json() { return JSON.parse(text); }, async text() { return text; } };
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
const [handlerFile, eventFile] = process.argv.slice(2);
const out = { calls };
try {
  const { handler } = await import(pathToFileURL(handlerFile).href);
  const event = JSON.parse(readFileSync(eventFile, 'utf8'));
  // NH-374 (code added only): an event file { "@batch": [event, ...] } runs the handler once per event in this one process (a warm Lambda);
  // out.responses holds each answer and out.response the last.
  // NH-441 (code added only): an event file { "@parallel": [event, ...] } runs every event at once in this one process (requests in
  // flight together); out.responses holds the answers in the order of the events. out.elapsedMs holds each event's real time taken.
  if (event && Array.isArray(event['@parallel'])) {
    out.elapsedMs = [];
    out.responses = await Promise.all(event['@parallel'].map(async (e, i) => { const t0 = performance.now(); const r = await handler(e, { awsRequestId: `nh-441-${i}`, functionName: 'nh-441' }); out.elapsedMs[i] = performance.now() - t0; return r; }));
    out.response = out.responses[out.responses.length - 1];
  } else if (event && Array.isArray(event['@batch'])) {
    out.elapsedMs = [];
    out.responses = [];
    for (const e of event['@batch']) { setClock(e); const t0 = performance.now(); out.responses.push(await handler(e, { awsRequestId: 'ten-01-test', functionName: 'ten-01' })); out.elapsedMs.push(performance.now() - t0); }
    out.response = out.responses[out.responses.length - 1];
  } else { const t0 = performance.now(); out.response = await handler(event, { awsRequestId: 'ten-01-test', functionName: 'ten-01' }); out.elapsedMs = [performance.now() - t0]; }
} catch (e) {
  out.error = { name: e?.name, message: String(e?.message ?? e), stack: String(e?.stack ?? e) };
}
out.tables = world.tablesOut === false ? {} : world.tables;
// TEN-03: the pool after the run too (invites create users and set passwords).
out.cognito = world.cognito;
process.stdout.write('\n@@TEN03@@' + JSON.stringify(out, (_k, v) => (typeof v === 'bigint' ? String(v) : v instanceof Uint8Array ? `<${v.length} bytes>` : v)) + '\n');
