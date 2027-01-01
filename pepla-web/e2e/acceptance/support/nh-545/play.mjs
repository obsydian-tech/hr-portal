/**
 * NH-545: runs requests, one after the other, against the real handlers on the stand-in AWS (aws.mjs) in one warm process. Every step starts from the same rows.
 * stdin: { repo, env, role (the policy's statements, or null), now, rows, steps: [{ fn, event, put?, drop?, stale? (older copies, seen through an index only), fail?, slow?, pageSize? }] }.
 * stdout, last line: { results } with { value | threw, ms, calls, lines } for each step.
 */
import { TABLES, keyOf, marshall, state } from './aws.mjs';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const { repo, env, role, now, rows, steps } = JSON.parse(readFileSync(0, 'utf8'));
for (const k of Object.keys(process.env)) if (/_(TABLE|TABLE_NAME|TENANT_ID|BUCKET|NAME)$|^AWS_/.test(k)) delete process.env[k];
Object.assign(process.env, { AWS_REGION: 'af-south-1' }, env);

/** What each step may call. The web's routes are here to be compared with, and no role judges them. */
const HANDLERS = {
  phoneHr: 'phoneHr/index.mjs', documents: 'getDocumentVerifications/index.mjs', questions: 'helpDeskHr/index.mjs', offers: 'manageOffers/index.mjs', actions: 'approveAgentAction/index.mjs',
  feedback: 'submitVote/feedback-due.mjs', requests: 'personRequestsRead/index.mjs', people: 'peopleList/index.mjs', candidates: 'getCandidates/index.js', roles: 'manageRoles/index.mjs',
};
const out = process.stdout.write.bind(process.stdout);
const RealDate = Date;
const base = RealDate.parse(now);
let began = performance.now();
const clock = () => Math.floor(base + performance.now() - began);
globalThis.Date = class extends RealDate {
  constructor(...a) { if (a.length) super(...a); else super(clock()); }
  static now() { return clock(); }
};
globalThis.fetch = async (url) => { state.calls.push({ service: 'network', op: 'fetch', input: { url: String(url) } }); throw new Error('stand-in: no network'); };
let lines = [];
const textOf = (a) => (typeof a === 'string' ? a : a instanceof Error ? `${a.name}: ${a.message}\n${a.stack}` : JSON.stringify(a));
for (const level of ['log', 'info', 'warn', 'error', 'debug', 'trace']) console[level] = (...a) => { lines.push(a.map(textOf).join(' ')); };
process.stdout.write = (t) => { lines.push(String(t)); return true; };
process.stderr.write = (t) => { lines.push(String(t)); return true; };
// A failure nobody waits for ends the whole call in AWS (Runtime.UnhandledPromiseRejection), so each one is written down. A part given up on may fail later, but caught.
let loose = [];
process.on('unhandledRejection', (e) => { loose.push(String(e?.name ?? e)); });

const problem = (e) => ({ name: e?.name ?? 'Error', message: String(e?.message ?? e).slice(0, 500) });
const rowIn = (r) => { const m = marshall(r, { removeUndefinedValues: true }); if (Array.isArray(r.modules)) m.modules = { SS: r.modules }; return m; };
const filled = (all) => Object.fromEntries(Object.keys(TABLES).map((l) => [l, new Map((all?.[l] ?? []).map((r) => { const m = rowIn(r); return [keyOf(l, m), m]; }))]));
const kept = filled(rows);
const loaded = {};
const results = [];
for (const step of steps) {
  state.tables = Object.fromEntries(Object.entries(kept).map(([l, m]) => [l, new Map(m)]));
  for (const [l, list] of Object.entries(step.drop ?? {})) for (const r of list) state.tables[l].delete(keyOf(l, rowIn(r)));
  for (const [l, m] of Object.entries(filled(step.put))) for (const [k, r] of m) state.tables[l].set(k, r);
  const calls = [];
  const own = [];
  Object.assign(state, { calls, role: step.fn === 'phoneHr' ? role : null, fail: step.fail ?? [], slow: step.slow ?? [], stale: filled(step.stale), pageSize: step.pageSize ?? 1000 });
  lines = own;
  loose = [];
  began = performance.now();
  const r = {};
  try {
    const mod = (loaded[step.fn] ??= await import(pathToFileURL(`${repo}/lambda/${HANDLERS[step.fn]}`).href));
    const start = performance.now();
    try { r.value = await (mod.handler ?? mod.default?.handler ?? mod.feedbackDue)(structuredClone(step.event), { functionName: step.fn, awsRequestId: 'req-545', getRemainingTimeInMillis: () => 25_000 }); } catch (e) { r.threw = problem(e); }
    r.ms = Math.round(performance.now() - start);
    for (let i = 0; i < 3; i += 1) await new Promise((next) => { setImmediate(next); });
  } catch (e) { r.threw = { ...problem(e), loading: true }; }
  results.push(JSON.parse(JSON.stringify({ ...r, calls, lines: own, loose })));
}
out(`\n${JSON.stringify({ results })}\n`, () => process.exit(0));
