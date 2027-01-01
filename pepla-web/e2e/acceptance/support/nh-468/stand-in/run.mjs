/**
 * NH-468: NH-463's runner (support/nh-463/stand-in/run.mjs), and the bytes of every kept file are written down too: `<n>-<k>.kept`.
 * It runs real checks of real files through helpDeskReader as it is built for AWS (with its real libraries), in ONE warm process. AWS is NH-458's
 * stand-in, which refuses whatever the function's role would refuse. It adds what this card needs: bytes in rows, a clock that moves, AWS's limits on
 * one save, several checks at once, and an incoming file that is swapped straight after it was read.
 * argv[2]: a folder with plan.json; out.json is written there. Nothing is caught of what the function prints: the caller reads it.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { register } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const dir = process.argv[2];
const { handler: file, helpers, world, steps, atOnce, day } = JSON.parse(readFileSync(join(dir, 'plan.json'), 'utf8'));
register(pathToFileURL(join(helpers, 'hooks.mjs')));
const { BUCKET, NAMES, ask, offer, state } = await import(pathToFileURL(join(helpers, 'aws.mjs')));

const bytesOf = (v) => v instanceof Uint8Array || v instanceof ArrayBuffer;
const toAttr = (v) => (bytesOf(v) ? { B: new Uint8Array(v) } : v === null ? { NULL: true } : typeof v === 'string' ? { S: v } : typeof v === 'boolean' ? { BOOL: v }
  : typeof v === 'number' ? (Number.isFinite(v) ? { N: String(v) } : (() => { throw new Error('a number that is not a number'); })()) : Array.isArray(v) ? { L: v.map(toAttr) } : v instanceof Set ? { SS: [...v] } : { M: marshall(v) });
const marshall = (o) => Object.fromEntries(Object.entries(o ?? {}).filter(([, v]) => v !== undefined).map(([k, v]) => [k, toAttr(v)]));
const fromAttr = (a) => { const [[k, v]] = Object.entries(a); return { S: () => v, N: () => Number(v), BOOL: () => v, NULL: () => null, B: () => new Uint8Array(v), L: () => v.map(fromAttr), M: () => unmarshall(v), SS: () => new Set(v), NS: () => new Set(v.map(Number)) }[k](); };
const unmarshall = (o) => Object.fromEntries(Object.entries(o ?? {}).map(([k, v]) => [k, fromAttr(v)]));

class AwsError extends Error { constructor(name, message) { super(message); this.name = name; } }
const refuse = (why) => { throw new AwsError('ValidationException', why); };
const sizeOf = (v) => (bytesOf(v) ? v.byteLength : typeof v === 'string' ? Buffer.byteLength(v) : v && typeof v === 'object' ? Object.entries(v).reduce((n, [k, x]) => n + (/^\d+$/.test(k) ? 0 : k.length) + sizeOf(x), 0) : 1);

const swaps = new Map(); // incoming key -> what is there after the first read
async function send(service, op, input) {
  if (op === 'TransactWriteItems') {
    const rows = input.TransactItems ?? [];
    const each = rows.map((r) => Object.values(r)[0]);
    if (!rows.length || rows.length > 100) refuse(`${rows.length} rows in one save`);
    if (each.some((r) => sizeOf(r.Item) > 400_000)) refuse('a row over 400 KB');
    if (sizeOf(rows) > 4 * 1024 * 1024) refuse('a save over 4 MB');
    if (new Set(each.map((r) => { const k = r.Item ?? r.Key; return `${k?.pk?.S} ${k?.sk?.S}`; })).size !== rows.length) refuse('one row twice in a save');
  }
  if (op === 'PutItem' && sizeOf(input.Item) > 400_000) refuse('a row over 400 KB');
  const bad = running.getStore()?.fail; // NH-505: this request fails on purpose
  if (bad?.op === op && (!bad.has || JSON.stringify(input.Key ?? {}).includes(bad.has))) { state.calls.push({ service, op, input, write: op !== 'GetObject' && op !== 'GetItem', error: bad.name }); throw new AwsError(bad.name, `on purpose ${JSON.stringify(input.Key ?? {})}`); }
  const asked = ask(service, op, input); // the stand-in reads at once, so the swap below comes before anybody else's read
  if (op === 'GetObject' && swaps.has(input.Key)) { state.files[input.Key] = { type: 'application/pdf', body: swaps.get(input.Key).toString('base64') }; swaps.delete(input.Key); }
  return asked;
}
const DOCUMENT = { Get: 'GetItem', Put: 'PutItem', Update: 'UpdateItem', Delete: 'DeleteItem', TransactWrite: 'TransactWriteItems', TransactGet: 'TransactGetItems', BatchGet: 'BatchGetItem', BatchWrite: 'BatchWriteItem' };
const plainIn = (i) => { const o = { ...i }; for (const k of ['Key', 'Item', 'ExpressionAttributeValues', 'ExclusiveStartKey']) if (o[k]) o[k] = marshall(o[k]); if (o.TransactItems) o.TransactItems = o.TransactItems.map((t) => Object.fromEntries(Object.entries(t).map(([k, v]) => [k, plainIn(v)]))); return o; };
const plainOut = (r) => { const o = { ...r }; for (const k of ['Item', 'Attributes', 'LastEvaluatedKey']) if (o[k]) o[k] = unmarshall(o[k]); if (o.Items) o.Items = o.Items.map(unmarshall); if (o.Responses) o.Responses = o.Responses.map(plainOut); return o; };
class Client { constructor() { this.config = {}; this.middlewareStack = { add() {}, use() {} }; } destroy() {} }
const made = {
  '@aws-sdk/client-dynamodb DynamoDBClient': class extends Client { send(c) { return send('dynamodb', c.op, c.input); } }, '@aws-sdk/client-s3 S3Client': class extends Client { send(c) { return send('s3', c.op, c.input); } },
  '@aws-sdk/lib-dynamodb DynamoDBDocumentClient': class extends Client { static from() { return new this(); } async send(c) { return plainOut(await send('dynamodb', DOCUMENT[c.op] ?? c.op, plainIn(c.input))); } },
  '@aws-sdk/util-dynamodb marshall': marshall, '@aws-sdk/util-dynamodb unmarshall': unmarshall,
};
globalThis.__nh458 = { offer: (pkg, name) => made[`${pkg} ${name}`] ?? offer(pkg, name) };

const running = new AsyncLocalStorage();
const stray = [];
Object.defineProperty(state, 'calls', { get: () => running.getStore() ?? stray, set() {} });
const RealDate = Date; let began = performance.now(); let start = RealDate.parse(world.now);
globalThis.Date = class extends RealDate { constructor(...a) { if (a.length) super(...a); else super(start + performance.now() - began); } static now() { return Math.floor(start + performance.now() - began); } };
globalThis.fetch = async (url) => { state.calls.push({ service: 'network', op: 'fetch', input: { url: String(url) }, write: true }); throw new Error('stand-in: no network'); };

state.fn = 'helpDeskReader';
state.users = world.users;
state.files = {};
state.tables = Object.fromEntries(Object.keys(NAMES).map((t) => [t, new Map(world.tables[t].map((r) => { const m = marshall(r); if (Array.isArray(r.modules)) m.modules = { SS: r.modules }; return [`${r.pk}\u0000${r.sk}`, m]; }))]));
const desk = () => state.tables.help_desk; // a failed save puts back another map
const sha = (b) => createHash('sha256').update(b).digest('hex');
const mine = () => { const rss = Number(readFileSync('/proc/self/statm', 'utf8').split(' ')[1]) * 4096; const kids = readdirSync('/proc/self/task').flatMap((t) => { try { return readFileSync(`/proc/self/task/${t}/children`, 'utf8').split(' ').filter(Boolean); } catch { return []; } }); return { rss, kids: kids.length }; };

const { handler } = await import(pathToFileURL(file));
const results = [];
async function one(i) {
  const s = steps[i];
  const { row, incoming } = s;
  if (s.now) { began = performance.now(); start = RealDate.parse(s.now); } // NH-505: the clock stands here when this file is checked
  const id = `${row.pk}\u0000${row.sk}`;
  desk().set(id, marshall(row));
  if (s.file) state.files[incoming] = { type: row.type, body: readFileSync(join(dir, s.file)).toString('base64') };
  if (s.swap) swaps.set(incoming, readFileSync(join(dir, s.swap)));
  const call = async () => {
    const calls = []; calls.fail = s.fail; const from = performance.now(); const r = {};
    try { r.value = await running.run(calls, () => handler(structuredClone(s.event), { functionName: state.fn, awsRequestId: `req-${i}`, getRemainingTimeInMillis: () => 29_000 })); } catch (e) { r.threw = `${e?.name}: ${String(e?.message).slice(0, 300)}`; }
    r.ms = performance.now() - from;
    r.calls = calls.map((c) => ({ service: c.service, op: c.op, key: c.input?.Key ?? null, write: c.write, error: c.error }));
    return r;
  };
  const answers = [];
  for (let n = 0; n < (s.again ?? 1); n += 1) answers.push(...await Promise.all(Array.from({ length: s.together ?? 1 }, call)));
  const now = unmarshall(desk().get(id));
  const under = [...desk().values()].map(unmarshall).filter((r) => r.pk === row.pk && r.sk.startsWith(`${row.sk}#`));
  const files = [...new Set(answers.flatMap((a) => a.calls.filter((c) => c.service === 's3' && c.write).map((c) => c.key)))].filter((k) => state.files[k]).map((k) => [k, state.files[k]]).map(([key, f]) => ({ key, sha: sha(Buffer.from(f.body, 'base64')), type: f.type, tag: f.tag ?? null }));
  files.forEach((f, k) => writeFileSync(join(dir, `${i}-${k}.kept`), Buffer.from(state.files[f.key].body, 'base64')));
  results[i] = { answers, row: now, words: under.map((r) => ({ ...r, words: bytesOf(r.words) ? { packed: Buffer.from(r.words).toString('base64') } : r.words })), files, ...(atOnce === 1 ? { after: mine() } : {}) };
  if (day) results[i].counts = [...desk().values()].map(unmarshall).filter((r) => String(r.sk).startsWith('COUNT#'));
  for (const [k, r] of desk()) { const x = unmarshall(r); if (x.pk === row.pk && (x.sk.startsWith(row.sk) || (!day && x.sk.startsWith('COUNT#')))) desk().delete(k); } // NH-505: the day's count too, unless a test is about it
  for (const k of [incoming, ...files.map((f) => f.key)]) delete state.files[k];
}
let next = 0;
await Promise.all(Array.from({ length: atOnce }, async () => { while (next < steps.length) { const i = next; next += 1; await one(i); } }));
writeFileSync(join(dir, 'out.json'), JSON.stringify({ results, stray: stray.map((c) => `${c.service}:${c.op}`), bucket: BUCKET }));
process.exit(0);
