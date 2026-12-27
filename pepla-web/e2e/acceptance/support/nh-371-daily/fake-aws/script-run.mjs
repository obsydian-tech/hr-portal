// TEN-03: runs a Node script (the backfill) once, in this process, under the same fake AWS hooks as run.mjs:
//   node --import ./register.mjs script-run.mjs <script file> [script args...]
// The script sees only its own arguments in process.argv. Console output still reaches stdout and stderr (the
// script's report is part of what is tested), and is recorded as log lines too. When the process ends, however it
// ends (return, process.exit or an uncaught error), the world after the run is written to the file named by
// TEN03_WORLD_OUT: { tables, cognito, calls }.
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { format } from 'node:util';
import { calls, world } from './world.mjs';
for (const level of ['log', 'info', 'warn', 'error', 'debug', 'trace']) {
  const original = console[level].bind(console);
  console[level] = (...args) => {
    calls.push({ service: 'log', level: `console.${level}`, message: format(...args) });
    original(...args);
  };
}
globalThis.fetch = async (url, init = {}) => {
  calls.push({ service: 'http', op: `${init.method ?? 'GET'} ${String(url)}` });
  throw new Error('TEN-03 harness: no outbound HTTP call is allowed');
};
// nh-371-daily.5 (code added only): world.now (an ISO time) sets the clock the script sees, as run.mjs does for a handler,
// so a test that dates its rows from TODAY does not go red once the real date passes them (AC-21 went red on 25 Dec 2026).
if (world.now) {
  const RealDate = Date;
  const fixed = RealDate.parse(world.now);
  class SetDate extends RealDate {
    constructor(...a) { if (a.length === 0) super(fixed); else super(...a); }
    static now() { return fixed; }
  }
  globalThis.Date = SetDate;
}
const [scriptFile, ...args] = process.argv.slice(2);
process.argv = [process.argv[0], scriptFile, ...args];
let saved = false;
const save = () => {
  if (saved) return;
  saved = true;
  writeFileSync(process.env.TEN03_WORLD_OUT, JSON.stringify({ tables: world.tables, cognito: world.cognito, calls }, (_k, v) => (typeof v === 'bigint' ? String(v) : v instanceof Uint8Array ? `<${v.length} bytes>` : v)));
};
process.on('exit', save);
try {
  await import(pathToFileURL(scriptFile).href);
} catch (e) {
  console.error(String(e?.stack ?? e));
  process.exitCode = 1;
}
