/**
 * NH-463: nh-461's player (support/nh-461/play.mjs), with the file store kept between steps as well. Files are seeded with `files` (key: { type,
 * base64, tag }), and come back after each step as { key: { sha, type, tag, size } }. A file request can be failed on purpose (`failFile`: the request's
 * name, such as PutObjectTagging or GetObject, and the error's name). As on AWS, tagging a file that is not there is NoSuchKey.
 * stdin: { repo, env, world, steps }. stdout, last line: one result for each step.
 */
import { createHash } from 'node:crypto';
import { NAMES, state } from '../nh-458/stand-in/aws.mjs';
import { extra, marshall, unmarshall } from '../nh-461/aws.mjs';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';

const { repo, env, world, steps } = JSON.parse(readFileSync(0, 'utf8'));
for (const k of Object.keys(process.env)) if (/^(AWS|HELP_DESK|TENANTS|CORE|UPLOAD|COGNITO|POSTMARK|LEGACY)_/.test(k)) delete process.env[k];
Object.assign(process.env, env);

const out = process.stdout.write.bind(process.stdout);
const RealDate = Date;
let clock = RealDate.parse(world.now);
globalThis.Date = class extends RealDate {
  constructor(...a) { if (a.length) super(...a); else super(clock); }
  static now() { return clock; }
};
globalThis.fetch = async (url) => { state.calls.push({ service: 'network', op: 'fetch', input: { url: String(url) }, write: true }); throw new Error('stand-in: no network'); };

let lines = [];
const textOf = (a) => (typeof a === 'string' ? a : a instanceof Error ? `${a.name}: ${a.message}\n${a.stack}` : JSON.stringify(a));
for (const level of ['log', 'info', 'warn', 'error', 'debug', 'trace']) console[level] = (...a) => { lines.push({ level, text: a.map(textOf).join(' ') }); };
process.stdout.write = (t) => { lines.push({ level: 'stdout', text: String(t) }); return true; };
process.stderr.write = (t) => { lines.push({ level: 'stderr', text: String(t) }); return true; };

const idOf = (r) => `${r.pk}\u0000${r.sk}`;
const rowIn = (r) => {
  const m = marshall(Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v && typeof v === 'object' && 'gz' in v ? gzipSync(Buffer.from(v.gz, 'utf8')) : v])), { removeUndefinedValues: true });
  if (Array.isArray(r.modules)) m.modules = { SS: r.modules };
  for (const v of Object.values(m)) if (v.B) v.B = Buffer.from(v.B).toString('base64');
  return m;
};
const rowOut = (m) => Object.fromEntries(Object.entries(unmarshall(m)).map(([k, v]) => {
  if (!(v instanceof Uint8Array)) return [k, v];
  try { return [k, { gz: gunzipSync(v).toString('utf8') }]; } catch { return [k, { bytes: Buffer.from(v).toString('base64') }]; }
}));
state.tables = Object.fromEntries(Object.keys(NAMES).map((t) => [t, new Map((world.tables[t] ?? []).map((r) => [idOf(r), rowIn(r)]))]));
state.users = world.users ?? [];
state.files = Object.fromEntries(Object.entries(world.files ?? {}).map(([k, f]) => [k, { type: f.type, body: f.base64, tag: f.tag }]));

/** Tagging a missing file is NoSuchKey, and a file request may fail on purpose. */
let failFile = null;
const base = globalThis.__nh458.offer;
class NoSuch extends Error { constructor(name) { super(name); this.name = name; this.$metadata = { httpStatusCode: 404 }; } }
globalThis.__nh458.offer = (pkg, name) => {
  const made = base(pkg, name);
  if (pkg !== '@aws-sdk/client-s3' || name !== 'S3Client') return made;
  return class extends made {
    async send(command) {
      if (failFile && failFile.op === command.op) { state.calls.push({ service: 's3', op: command.op, input: { Key: command.input?.Key }, write: false, error: failFile.name }); throw new NoSuch(failFile.name); }
      if (command.op === 'PutObjectTagging' && !state.files[command.input?.Key]) { state.calls.push({ service: 's3', op: command.op, input: { Key: command.input?.Key }, write: true, error: 'NoSuchKey' }); throw new NoSuch('NoSuchKey'); }
      return super.send(command);
    }
  };
};
/** The options of a signed link (expiresIn, signableHeaders) are kept on its call as `options`: a header binds the upload only when it is signed. */
const offered = globalThis.__nh458.offer;
globalThis.__nh458.offer = (pkg, name) => {
  const made = offered(pkg, name);
  if (name !== 'getSignedUrl') return made;
  return async (client, command, options) => {
    const url = await made(client, command, options);
    const last = state.calls.filter((c) => c.op === `link:${command.op}`).at(-1);
    if (last) last.options = { expiresIn: options?.expiresIn ?? null, signableHeaders: [...(options?.signableHeaders ?? [])].map((h) => String(h).toLowerCase()).sort() };
    return url;
  };
};
const tagText = (t) => (typeof t === 'string' ? t : t?.TagSet ? t.TagSet.map((x) => `${x.Key}=${x.Value}`).join('&') : t ?? null);
const filesNow = () => Object.fromEntries(Object.entries(state.files).map(([k, f]) => { const b = Buffer.from(f.body ?? '', 'base64'); return [k, { sha: createHash('sha256').update(b).digest('hex'), type: f.type ?? null, tag: tagText(f.tag), size: b.length }]; }));

const handlers = {};
async function call(step) {
  const r = { value: undefined };
  const calls = [];
  const own = [];
  state.calls = calls;
  lines = own;
  state.fn = step.fn ?? 'helpDeskHr';
  state.pageSize = step.pageSize ?? 1000;
  if (step.now) clock = RealDate.parse(step.now);
  Object.assign(extra, { fail: step.fail ?? null, wrote: false, reads: 0, mostReads: 0, between: null });
  failFile = step.failFile ?? null;
  if (step.cross || step.land) {
    extra.between = async () => {
      const mine = { ...extra };
      for (const row of step.land ?? []) state.tables.help_desk.set(idOf(row), rowIn(row));
      if (step.cross) r.crossed = await call(step.cross);
      Object.assign(extra, mine);
      state.calls = calls;
      lines = own;
      state.fn = step.fn ?? 'helpDeskHr';
    };
  }
  const { fn } = state;
  try {
    handlers[fn] ??= (await import(pathToFileURL(`${repo}/lambda/${fn}/index.mjs`).href)).handler;
    r.value = await handlers[fn](structuredClone(step.event), { functionName: fn, awsRequestId: 'req-463', getRemainingTimeInMillis: () => 10_000 });
  } catch (e) { r.threw = { name: e?.name ?? 'Error', message: String(e?.message ?? e).slice(0, 400) }; }
  r.calls = calls;
  r.lines = own;
  r.mostReads = extra.mostReads;
  return r;
}
const results = [];
for (const step of steps) {
  for (const row of step.put ?? []) state.tables.help_desk.set(idOf(row), rowIn(row));
  for (const k of step.remove ?? []) state.tables.help_desk.delete(idOf(k));
  for (const [k, f] of Object.entries(step.files ?? {})) { if (f === null) delete state.files[k]; else state.files[k] = { type: f.type, body: f.base64, tag: f.tag }; }
  const r = await call(step);
  if (!step.quiet) r.files = filesNow();
  if (!step.quiet) r.rows = [...state.tables.help_desk.values()].map(rowOut).sort((a, b) => (idOf(a) < idOf(b) ? -1 : 1));
  results.push(JSON.parse(JSON.stringify(r)));
}
out(`\n${JSON.stringify(results)}\n`, () => process.exit(0));
