/**
 * NH-527: the stand-in AWS for myPhones. One table (the phones), held as AWS holds it (every value with its type), and a role that may only put and
 * delete rows whose key starts with PHONE#, without asking for the old row. Everything else is refused, as the role in spec section 5 does. Every request
 * is written down. nh-458's loader (../nh-458/stand-in/register.mjs) puts this in the place of every AWS package, whichever way the code imports it.
 */
import { compile } from '../nh-435/fake-aws/expression.mjs';
import { marshall, unmarshall } from '../nh-435/fake-aws/util-dynamodb.mjs';

export const TABLE = 'naleko-people-test-phones';
export const state = { rows: new Map(), calls: [], fail: null };

const made = new Map();
class AwsError extends Error { constructor(name, message = name) { super(message); this.name = name; this.$metadata = { httpStatusCode: 400 }; } }
const errorNamed = (name, message) => { const C = offer('@aws-sdk/client-dynamodb', name); return new C({ message, $metadata: { httpStatusCode: 400 } }); };
const refuse = (what) => { throw errorNamed('AccessDeniedException', `myPhones is not authorized to perform ${what}`); };

/** A comparison between two different types is false on AWS, never an error and never a conversion: "17" is not a number there. */
function holds(input, row) {
  if (!input.ConditionExpression) return true;
  const names = input.ExpressionAttributeNames ?? {};
  const values = { ...(input.ExpressionAttributeValues ?? {}) };
  for (const m of input.ConditionExpression.matchAll(/(#?\w+)\s*(?:<=|>=|<>|<|>|=)\s*(:\w+)/g)) {
    const mine = row?.[names[m[1]] ?? m[1]];
    const sent = values[m[2]];
    if (mine && sent && Object.keys(mine)[0] !== Object.keys(sent)[0]) values[m[2]] = { N: 'NaN' };
  }
  return compile(input.ConditionExpression, names, values)(row ?? {});
}
const typed = (item) => { for (const [k, v] of Object.entries(item ?? {})) if (!v || typeof v !== 'object' || Object.keys(v).length !== 1) throw errorNamed('ValidationException', `${k} has no type`); };
function judge(op, input) {
  if (input.TableName !== TABLE) refuse(`dynamodb:${op} on ${input.TableName}`);
  const pk = (input.Key ?? input.Item)?.pk?.S;
  if (typeof pk !== 'string' || !pk.startsWith('PHONE#')) refuse(`dynamodb:${op} on key ${pk}`);
  if (input.ReturnValues !== undefined && input.ReturnValues !== 'NONE') refuse(`dynamodb:${op} with ReturnValues ${input.ReturnValues}`);
  return pk;
}
const OPS = {
  PutItem(input) {
    const pk = judge('PutItem', input);
    typed(input.Item);
    if (!holds(input, state.rows.get(pk))) throw errorNamed('ConditionalCheckFailedException', 'The conditional request failed');
    state.rows.set(pk, structuredClone(input.Item));
    return {};
  },
  DeleteItem(input) {
    const pk = judge('DeleteItem', input);
    if (!holds(input, state.rows.get(pk))) throw errorNamed('ConditionalCheckFailedException', 'The conditional request failed');
    state.rows.delete(pk);
    return {};
  },
};

async function ask(service, op, input) {
  const call = { service, op, input: JSON.parse(JSON.stringify(input ?? {})) };
  state.calls.push(call);
  try {
    if (state.fail) throw errorNamed(state.fail.name, `${state.fail.message} ${JSON.stringify(input)}`);
    if (service !== 'dynamodb' || !OPS[op]) refuse(`${service}:${op}`);
    return OPS[op](input);
  } catch (err) { call.error = err.name; throw err; }
}

const DOCUMENT = { Get: 'GetItem', Put: 'PutItem', Update: 'UpdateItem', Delete: 'DeleteItem', TransactWrite: 'TransactWriteItems', BatchWrite: 'BatchWriteItem' };
const plainIn = (input) => { const out = { ...input }; for (const k of ['Key', 'Item', 'ExpressionAttributeValues']) if (out[k]) out[k] = marshall(out[k], { removeUndefinedValues: true }); return out; };
function client(pkg, documents) {
  return class {
    constructor() { this.middlewareStack = { add() {}, use() {} }; this.config = {}; }
    async send(command) {
      const service = pkg.replace(/^@aws-sdk\/(client-|lib-)?/, '');
      if (documents) return ask('dynamodb', DOCUMENT[command.op] ?? command.op, plainIn(command.input));
      return ask(service, command.op, command.input);
    }
    destroy() {}
  };
}
function build(pkg, name) {
  if (pkg === '@aws-sdk/util-dynamodb') return { marshall, unmarshall }[name];
  if (pkg === '@aws-sdk/lib-dynamodb' && name === 'DynamoDBDocumentClient') { const C = client(pkg, true); C.from = () => new C(); return C; }
  if (/Command$/.test(name)) return class { constructor(input) { this.input = input ?? {}; this.op = name.replace(/Command$/, ''); } };
  if (/Client$/.test(name)) return client(pkg, false);
  if (name === 'Logger') {
    const say = (level) => (message, extra) => console.log(JSON.stringify({ level, ...(typeof message === 'string' ? { message } : message), ...(extra instanceof Error ? { error: extra.name, detail: extra.message } : extra) }));
    return class { constructor() { for (const l of ['debug', 'info', 'warn', 'error', 'critical']) this[l] = say(l.toUpperCase()); this.addContext = this.appendKeys = () => {}; } };
  }
  if (/(Exception|Error)$/.test(name)) return class extends AwsError { constructor(o) { super(name, String(o?.message ?? o ?? name)); } };
  return (...args) => { throw new Error(`stand-in: ${pkg} has no ${name} (${args.length} arguments)`); };
}
export function offer(pkg, name) {
  const id = `${pkg} ${name}`;
  if (!made.has(id)) made.set(id, build(pkg, name));
  return made.get(id);
}
globalThis.__nh458 = { offer };
