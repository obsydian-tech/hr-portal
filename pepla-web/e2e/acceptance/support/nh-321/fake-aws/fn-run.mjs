// NH-321: copied from ../../rec-08/fake-aws unchanged.
// REC-10: new. Calls one exported function of a module in a fresh process, under the same fake AWS as run.mjs:
//   node --import ./register.mjs fn-run.mjs <module.mjs> <steps file>
// steps = { fn: "<export name>", calls: [[arg1, arg2, ...], ...] }. Each call is awaited in turn and records { result } or { error }.
// Prints one line: { answers, exports, calls, tables }, marker @@REC08@@.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { format } from 'node:util';
import { calls, world } from './world.mjs';
// REC-08: the fake clock (world.now), before the handler is loaded.
import './clock.mjs';
import { installFetch } from './fetch.mjs';
for (const level of ['log', 'info', 'warn', 'error', 'debug', 'trace']) {
  console[level] = (...args) => calls.push({ service: 'log', level: `console.${level}`, message: format(...args) });
}
installFetch();
const [moduleFile, stepsFile] = process.argv.slice(2);
const steps = JSON.parse(readFileSync(stepsFile, 'utf8'));
const out = { answers: [], calls };
try {
  const mod = await import(pathToFileURL(moduleFile).href);
  out.exports = Object.keys(mod);
  if (typeof mod[steps.fn] !== 'function') throw new Error(`the module has no function ${steps.fn}`);
  for (const args of steps.calls ?? []) {
    try { out.answers.push({ result: await mod[steps.fn](...args) }); }
    catch (e) { out.answers.push({ error: String(e?.message ?? e) }); }
  }
} catch (e) {
  out.error = { name: e?.name, message: String(e?.message ?? e), stack: String(e?.stack ?? e) };
}
await new Promise((resolve) => setTimeout(resolve, 25));
out.tables = world.tables;
// REC-08: the bucket after the run too.
out.s3 = world.s3;
process.stdout.write('\n@@REC08@@' + JSON.stringify(out, (_k, v) => (typeof v === 'bigint' ? String(v) : v instanceof Uint8Array ? `<${v.length} bytes>` : v)) + '\n');
