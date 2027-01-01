// NH-499: loads the built getCandidates package once, the way AWS does, then hands it requests one after the other in the same process.
//   node <Lambda's two flags> --import <fake-aws>/register.mjs play.mjs <package folder> <requests.json> <"away" | "stay">
// "away": once the package is loaded, and before the first request, its whole folder is moved, so nothing more can be read from it.
// Prints one line of JSON: { loadError?, exported, loadCalls, answers: [{ response, error, calls, claims }] }. Test support only; no application code.
import { existsSync, readFileSync, renameSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { format } from 'node:util';
import { calls } from '../rec-14/fake-aws/world.mjs';

for (const level of ['log', 'info', 'warn', 'error', 'debug', 'trace']) {
  console[level] = (...args) => calls.push({ service: 'log', level, message: format(...args) });
}
globalThis.fetch = async (url) => {
  calls.push({ service: 'http', op: String(url) });
  throw new Error('NH-499 tests: no outbound HTTP call is allowed');
};

/** AWS reads "index.handler" as index.js, index.mjs or index.cjs; an index.js is a module only when package.json beside it says so. */
async function load(dir) {
  const name = ['index.js', 'index.mjs', 'index.cjs'].find((f) => existsSync(join(dir, f)));
  if (!name) throw new Error('the package has no index file');
  const pkg = join(dir, 'package.json');
  const type = existsSync(pkg) ? JSON.parse(readFileSync(pkg, 'utf8')).type : undefined;
  const esm = name.endsWith('.mjs') || (name.endsWith('.js') && type === 'module');
  return esm ? import(pathToFileURL(join(dir, name)).href) : createRequire(import.meta.url)(join(dir, name));
}

const [dir, requests, folder] = process.argv.slice(2);
const events = JSON.parse(readFileSync(requests, 'utf8'));
const out = { exported: 'nothing', loadCalls: [], answers: [] };
const errorOf = (e) => ({ name: String(e?.name), message: String(e?.message ?? e) });
try {
  const m = await load(dir);
  out.exported = typeof m.handler;
  // Anything the package starts while it loads, and does not wait for, still counts as made while loading.
  await new Promise((ok) => { setTimeout(ok, 20); });
  out.loadCalls = calls.splice(0);
  if (folder === 'away') renameSync(dir, `${dir}-away`);
  for (const event of events) {
    const answer = { claims: [] };
    const jwt = event.requestContext?.authorizer?.jwt;
    // Which parts of the sign-in are read, in order.
    if (jwt?.claims) jwt.claims = new Proxy(jwt.claims, { get(t, k) { if (typeof k === 'string') answer.claims.push(k); return t[k]; } });
    try { answer.response = await m.handler(event, { awsRequestId: 'nh-499-test', functionName: 'getCandidates' }); } catch (e) { answer.error = errorOf(e); }
    answer.calls = calls.splice(0);
    out.answers.push(answer);
  }
} catch (e) { out.loadError = errorOf(e); }
process.stdout.write(`\n@@NH499@@${JSON.stringify(out)}\n`);
