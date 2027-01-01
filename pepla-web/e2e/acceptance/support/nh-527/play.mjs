/**
 * NH-527: runs a story, step by step, against the real myPhones in one warm process, on the stand-in AWS. The table is kept between the steps.
 * stdin: { repo, env, steps: [{ event, now, fail? }] }. stdout, last line: { load, results }; `load` is set when the function does not even start.
 */
import { TABLE, state } from './aws.mjs';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const { repo, env, steps } = JSON.parse(readFileSync(0, 'utf8'));
for (const k of Object.keys(process.env)) if (/^(AWS|PHONES|TENANTS|LEGACY)_/.test(k)) delete process.env[k];
Object.assign(process.env, env ?? { PHONES_TABLE: TABLE });

const out = process.stdout.write.bind(process.stdout);
const RealDate = Date;
let clock = RealDate.parse('2027-01-01T00:00:00.000Z');
globalThis.Date = class extends RealDate {
  constructor(...a) { if (a.length) super(...a); else super(clock); }
  static now() { return clock; }
};
globalThis.fetch = async (url) => { state.calls.push({ service: 'network', op: 'fetch', input: { url: String(url) } }); throw new Error('stand-in: no network'); };
let lines = [];
const textOf = (a) => (typeof a === 'string' ? a : a instanceof Error ? `${a.name}: ${a.message}\n${a.stack}` : JSON.stringify(a));
for (const level of ['log', 'info', 'warn', 'error', 'debug', 'trace']) console[level] = (...a) => { lines.push(a.map(textOf).join(' ')); };
process.stdout.write = (t) => { lines.push(String(t)); return true; };
process.stderr.write = (t) => { lines.push(String(t)); return true; };

const problem = (e) => ({ name: e?.name ?? 'Error', message: String(e?.message ?? e) });
const results = [];
let load = null;
let handler;
try { handler = (await import(pathToFileURL(`${repo}/lambda/myPhones/index.mjs`).href)).handler; } catch (e) { load = problem(e); }
if (!load) for (const step of steps) {
  clock = RealDate.parse(step.now);
  state.calls = []; state.fail = step.fail ?? null; lines = [];
  const r = {};
  try { r.value = await handler(structuredClone(step.event), { functionName: 'myPhones', awsRequestId: 'req-527', getRemainingTimeInMillis: () => 9000 }); } catch (e) { r.threw = problem(e); }
  results.push(JSON.parse(JSON.stringify({ ...r, calls: state.calls, lines, rows: [...state.rows.values()] })));
}
out(`\n${JSON.stringify({ load, results })}\n`, () => process.exit(0));
