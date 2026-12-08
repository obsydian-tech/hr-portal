// NH-289: ../../ten-02/fake-aws/run.mjs (TEN-02 lock) with one thing added: the process is held open while the handler runs, as the
// Lambda runtime holds it (an abort-signal timer alone does not, Node unrefs it), so a write that never answers ends at the caller's
// own time limit and not at a process that simply exits. Same world (TEN02_WORLD), same result line (@@TEN02@@).
//   node --import ./register.mjs run.mjs <handler file> <event file>
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { format } from 'node:util';
import { calls, world } from '../../ten-02/fake-aws/world.mjs';
for (const level of ['log', 'info', 'warn', 'error', 'debug', 'trace']) {
  console[level] = (...args) => calls.push({ service: 'log', level: `console.${level}`, message: format(...args) });
}
globalThis.fetch = async (url, init = {}) => {
  calls.push({ service: 'http', op: `${init.method ?? 'GET'} ${String(url)}` });
  throw new Error('NH-289 harness: no outbound HTTP call is allowed');
};
const [handlerFile, eventFile] = process.argv.slice(2);
const out = { calls };
const keepAlive = setInterval(() => {}, 1000);
try {
  const { handler } = await import(pathToFileURL(handlerFile).href);
  out.response = await handler(JSON.parse(readFileSync(eventFile, 'utf8')), { awsRequestId: 'nh-289-test', functionName: 'nh-289' });
} catch (e) {
  out.error = { name: e?.name, message: String(e?.message ?? e), stack: String(e?.stack ?? e) };
}
clearInterval(keepAlive);
out.tables = world.tables;
out.cognito = world.cognito;
process.stdout.write('\n@@TEN02@@' + JSON.stringify(out, (_k, v) => (typeof v === 'bigint' ? String(v) : v instanceof Uint8Array ? `<${v.length} bytes>` : v)) + '\n');
process.exit(0);
