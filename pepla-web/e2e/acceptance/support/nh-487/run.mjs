// NH-487: runs a real handler in a fresh process, as ../rec-06/fake-aws/run.mjs does, with two differences: several events may run at the same
// time in the one process, and the program can be cut off part way (nh487CutOff): then there is no answer, and the tables are as they were at that moment.
//   node ... run.mjs <handler file> <events file> <result file>
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { format } from 'node:util';
import { calls, world } from '../rec-06/fake-aws/world.mjs';

for (const level of ['log', 'info', 'warn', 'error', 'debug', 'trace']) {
  console[level] = (...args) => calls.push({ service: 'log', level: `console.${level}`, message: format(...args) });
}
globalThis.fetch = async (url, init = {}) => {
  calls.push({ service: 'http', op: `${init.method ?? 'GET'} ${String(url)}` });
  throw new Error('NH-487 harness: no outbound HTTP call is allowed');
};
const [handlerFile, eventsFile, resultFile] = process.argv.slice(2);
function finish(out) {
  const all = { ...out, calls, tables: world.tables, cognito: world.cognito, trouble: world.trouble ?? [] };
  writeFileSync(resultFile, JSON.stringify(all, (_k, v) => (typeof v === 'bigint' ? String(v) : v instanceof Uint8Array ? `<${v.length} bytes>` : v)));
  process.exit(0);
}
globalThis.nh487CutOff = () => finish({ cut: true, answers: [] });
const { handler } = await import(pathToFileURL(handlerFile).href);
const answers = await Promise.all(JSON.parse(readFileSync(eventsFile, 'utf8')).map(async (event) => {
  try {
    return { response: await handler(event, { awsRequestId: 'nh-487-test', functionName: 'nh-487' }) };
  } catch (e) {
    return { error: { name: e?.name, message: String(e?.message ?? e), stack: String(e?.stack ?? e) } };
  }
}));
finish({ cut: false, answers });
