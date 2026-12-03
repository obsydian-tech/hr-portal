// NH-250: runs the settings reader's functions in one fresh process under the fake AWS (started by lambda-harness.ts runProbe):
//   node --require ./fake-aws/cjs-hook.cjs --import ./fake-aws/register.mjs probe.mjs <recruitment-settings.mjs> <world is TEN03_WORLD> <steps file>
// For a thrown error it answers every field the error carries (name, constructor, message, type, version, its own fields and its
// stack), and whether the module exports SettingVersionMissingError and the error is one of it. Prints @@TEN03@@{ results, exports, calls, tables }.
import { readFileSync } from 'node:fs';
import { format } from 'node:util';
import { pathToFileURL } from 'node:url';
import { calls, world } from './fake-aws/world.mjs';
for (const level of ['log', 'info', 'warn', 'error', 'debug', 'trace']) {
  console[level] = (...args) => calls.push({ service: 'log', level: `console.${level}`, message: format(...args) });
}
globalThis.fetch = async (url, init = {}) => {
  calls.push({ service: 'http', op: `${init.method ?? 'GET'} ${String(url)}` });
  throw new Error('NH-250 harness: no outbound HTTP call is allowed');
};
const [moduleFile, stepsFile] = process.argv.slice(2);
const steps = JSON.parse(readFileSync(stepsFile, 'utf8'));
const out = { results: [], exports: [], calls };
const plainOf = (v) => JSON.parse(JSON.stringify(v ?? null, (_k, x) => (typeof x === 'bigint' ? String(x) : x instanceof Map ? Object.fromEntries(x) : x)));
try {
  const mod = await import(pathToFileURL(moduleFile).href);
  out.exports = Object.keys(mod).sort();
  const cache = {};
  for (const s of steps) {
    calls.push({ service: 'step', n: out.results.length });
    try {
      const v = await mod[s.fn](...(s.args ?? []), ...(s.cache ? [cache] : []));
      out.results.push({ ok: true, value: plainOf(v) });
    } catch (e) {
      const own = {};
      for (const k of Object.getOwnPropertyNames(e ?? {})) { try { own[k] = plainOf(e[k]); } catch { own[k] = String(e[k]); } }
      const Ctor = mod.SettingVersionMissingError;
      out.results.push({ ok: false, error: {
        name: String(e?.name ?? ''), ctor: String(e?.constructor?.name ?? ''), message: String(e?.message ?? e), type: plainOf(e?.type), version: plainOf(e?.version),
        own, stack: String(e?.stack ?? ''), isError: e instanceof Error, exported: typeof Ctor === 'function' && e instanceof Ctor,
      } });
    }
  }
} catch (e) {
  out.importError = { name: String(e?.name ?? ''), message: String(e?.message ?? e) };
}
out.tables = world.tables;
process.stdout.write('\n@@TEN03@@' + JSON.stringify(out) + '\n');
