/**
 * NH-461: what this card needs on top of nh-458's stand-in AWS (which still judges every request by the function's own role):
 *   - binary fields: the search row holds the words gzipped, as binary. Bytes travel inside the stand-in as base64 and come out as bytes.
 *   - a failure on purpose for any read or transaction, with the reasons AWS gives for a cancelled transaction, one for each of its rows;
 *   - something else happening between a call's last read and its first write (`between`), and how many reads run at the same time;
 *   - three rules AWS keeps and nh-458's stand-in does not: undefined values are refused, a transaction may not name one row twice, and
 *     expressions may not use a reserved word bare or carry a value they do not use.
 */
import { NAMES, ask, state } from '../nh-458/stand-in/aws.mjs';
import { compile } from '../nh-435/fake-aws/expression.mjs';

export const extra = { fail: null, between: null, wrote: false, reads: 0, mostReads: 0 };

const isBytes = (v) => v instanceof Uint8Array;
class AwsError extends Error { constructor(name, message = name) { super(message); this.name = name; this.$metadata = { httpStatusCode: 400 }; } }

// ---------------------------------------------------------------- values

function toAttr(v, opts) {
  if (v === undefined) throw new Error('Pass options.removeUndefinedValues=true to remove undefined values from map/array/set.');
  if (v === null) return { NULL: true };
  if (isBytes(v)) return { B: v };
  if (typeof v === 'string') return { S: v };
  if (typeof v === 'number') { if (!Number.isFinite(v)) throw new Error(`Special numeric value ${String(v)} is not allowed`); return { N: String(v) }; }
  if (typeof v === 'boolean') return { BOOL: v };
  if (Array.isArray(v)) return { L: v.filter((x) => x !== undefined || !opts.removeUndefinedValues).map((x) => toAttr(x, opts)) };
  if (v instanceof Set) return { SS: [...v] };
  return { M: marshall(v, opts) };
}
export const marshall = (o, opts = {}) => Object.fromEntries(Object.entries(o ?? {}).filter(([, v]) => v !== undefined || !opts.removeUndefinedValues).map(([k, v]) => [k, toAttr(v, opts)]));
function fromAttr(a) {
  if ('B' in a) return typeof a.B === 'string' ? new Uint8Array(Buffer.from(a.B, 'base64')) : a.B;
  if ('S' in a) return a.S;
  if ('N' in a) return Number(a.N);
  if ('BOOL' in a) return a.BOOL;
  if ('NULL' in a) return null;
  if ('M' in a) return unmarshall(a.M);
  if ('L' in a) return a.L.map(fromAttr);
  if ('SS' in a) return new Set(a.SS);
  throw new Error(`unmarshall: unknown attribute ${JSON.stringify(a)}`);
}
export const unmarshall = (o) => Object.fromEntries(Object.entries(o ?? {}).map(([k, v]) => [k, fromAttr(v)]));

/** Bytes to base64 on the way in, base64 to bytes on the way out, wherever a value `{ B }` stands. */
function walk(v, inward) {
  if (Array.isArray(v)) return v.map((x) => walk(x, inward));
  if (v === null || typeof v !== 'object' || isBytes(v)) return v;
  if (Object.keys(v).length === 1 && 'B' in v && (isBytes(v.B) || typeof v.B === 'string')) {
    if (inward && !isBytes(v.B)) throw new TypeError('A binary value must be bytes');
    return { B: inward ? Buffer.from(v.B).toString('base64') : new Uint8Array(Buffer.from(v.B, 'base64')) };
  }
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, inward)]));
}

// ---------------------------------------------------------------- one request

const parts = (input) => (input.TransactItems ? input.TransactItems.map((t) => Object.values(t)[0]) : [input]);
const RESERVED = /^(state|url|name|value|status|items|key|date|day|time|user|size|type)$/i;
const EXPRESSIONS = ['ProjectionExpression', 'KeyConditionExpression', 'FilterExpression', 'UpdateExpression', 'ConditionExpression'];
function rules(input) {
  const seen = new Set();
  for (const p of parts(input)) {
    const k = p.Key ?? p.Item;
    if (input.TransactItems) {
      const id = `${p.TableName} ${k?.pk?.S} ${k?.sk?.S}`;
      if (seen.has(id)) throw new AwsError('ValidationException', 'Transaction request cannot include multiple operations on one item');
      seen.add(id);
    }
    const all = EXPRESSIONS.map((e) => p[e] ?? '').join(' ; ');
    for (const w of all.match(/(?<![#:\w])[A-Za-z_]\w*(?!\w*\s*\()/g) ?? []) if (RESERVED.test(w)) throw new AwsError('ValidationException', `Attribute name is a reserved keyword; reserved keyword: ${w}`);
    for (const field of ['ExpressionAttributeValues', 'ExpressionAttributeNames']) {
      for (const n of Object.keys(p[field] ?? {})) if (!new RegExp(`${n}(?!\\w)`).test(all)) throw new AwsError('ValidationException', `Value unused in expressions: ${n}`);
    }
  }
}
const rowOf = (p) => { const k = p.Key ?? p.Item; const label = Object.keys(NAMES).find((l) => NAMES[l] === p.TableName); return state.tables[label]?.get(`${k?.pk?.S}\u0000${k?.sk?.S}`); };

async function send(op, given) {
  const input = walk(given, true);
  const write = /^(Put|Update|Delete|Transact[W]|BatchW)/.test(op);
  if (write && !extra.wrote) {
    extra.wrote = true;
    if (extra.between) await extra.between();
  }
  if (!write) { extra.reads += 1; extra.mostReads = Math.max(extra.mostReads, extra.reads); }
  try {
    if (!write) await new Promise((r) => { setImmediate(r); });
    const f = extra.fail;
    const text = JSON.stringify(input);
    if (f && f.op === op && (!f.table || parts(input).some((p) => p.TableName === NAMES[f.table])) && (!f.has || text.includes(f.has))) {
      f.skip = (f.skip ?? 0) - 1;
      if (f.skip < 0) {
        const name = f.reasons ? 'TransactionCanceledException' : f.name ?? 'InternalServerError';
        state.calls.push({ service: 'dynamodb', op, input: JSON.parse(text), write, error: name });
        const e = new AwsError(name, `on purpose ${text} ${f.secret ?? ''}`);
        if (f.reasons) e.CancellationReasons = parts(input).map((_p, i) => ({ Code: f.reasons[i] ?? 'None' }));
        if (f.once) extra.fail = null;
        throw e;
      }
    }
    rules(input);
    let out;
    try { out = await ask('dynamodb', op, input); } catch (err) {
      if (err.name === 'TransactionCanceledException') {
        err.CancellationReasons = parts(input).map((p) => ({ Code: p.ConditionExpression && !compile(p.ConditionExpression, p.ExpressionAttributeNames, p.ExpressionAttributeValues)(rowOf(p) ?? {}) ? 'ConditionalCheckFailed' : 'None' }));
      }
      throw err;
    }
    return walk(out, false);
  } finally { if (!write) extra.reads -= 1; }
}

// ---------------------------------------------------------------- what the functions' own files import

const DOCUMENT = { Get: 'GetItem', Put: 'PutItem', Update: 'UpdateItem', Delete: 'DeleteItem', TransactWrite: 'TransactWriteItems', TransactGet: 'TransactGetItems' };
const VALUES = ['Key', 'Item', 'ExpressionAttributeValues', 'ExclusiveStartKey'];
const low = (input, opts) => Object.fromEntries(Object.entries(input).map(([k, v]) => [k, v === undefined ? v : VALUES.includes(k) ? marshall(v, opts) : k === 'TransactItems' ? v.map((t) => Object.fromEntries(Object.entries(t).map(([w, x]) => [w, low(x, opts)]))) : v]));
const high = (r) => ({
  ...r, ...Object.fromEntries(['Item', 'Attributes', 'LastEvaluatedKey'].filter((k) => r[k]).map((k) => [k, unmarshall(r[k])])),
  ...(r.Items ? { Items: r.Items.map(unmarshall) } : {}), ...(r.Responses ? { Responses: r.Responses.map(high) } : {}),
});
class Plain { constructor() { this.middlewareStack = { add() {}, use() {} }; this.config = {}; } send(command) { return send(command.op, command.input); } destroy() {} }
class Documents {
  constructor(opts) { this.opts = opts?.marshallOptions ?? {}; }
  static from(_client, opts) { return new Documents(opts); }
  async send(command) { return high(await send(DOCUMENT[command.op] ?? command.op, low(command.input, this.opts))); }
  destroy() {}
}
const base = globalThis.__nh458.offer;
globalThis.__nh458.offer = (pkg, name) => {
  if (pkg === '@aws-sdk/util-dynamodb' && (name === 'marshall' || name === 'unmarshall')) return { marshall, unmarshall }[name];
  if (pkg === '@aws-sdk/client-dynamodb' && name === 'DynamoDBClient') return Plain;
  if (pkg === '@aws-sdk/lib-dynamodb' && name === 'DynamoDBDocumentClient') return Documents;
  return base(pkg, name);
};
