/**
 * NH-545: the stand-in AWS for phoneHr and the web's own routes. Ten tables with their real keys, indexes and index fields, held as AWS holds them. A request of phoneHr
 * is judged by the role in the Terraform (iam.mjs) before it is answered. A request can be made to fail, be slow, or never answer. Writes, files, the sign-in list, events
 * and models are refused for everyone. nh-458's loader (../nh-458/stand-in/register.mjs) puts this in the place of every AWS package.
 */
import { compile } from '../nh-435/fake-aws/expression.mjs';
import { marshall, unmarshall } from '../nh-435/fake-aws/util-dynamodb.mjs';
import { HIRE_KEY, PII_KEY, mayRead } from './iam.mjs';

const PERSON = ['kind', 'person_id', 'first_name', 'last_name', 'preferred_name', 'status', 'job_title', 'department', 'manager_id', 'manager_name', 'location', 'start_date', 'work_email', 'staff_number', 'work_type', 'version'];
/** label: [name, keys, the key it is encrypted with, { index: [hash, range, its fields (null: all)] }] */
export const TABLES = {
  tenants: ['naleko-people-test-tenants', ['pk', 'sk'], PII_KEY, { 'tenant-index': ['tenant_id', 'pk', null] }],
  documents: ['documents', ['employee_id', 'document_id'], PII_KEY, { 'tenant-index': ['tenant_id', 'employee_id', null] }],
  employees: ['employees', ['employee_id'], PII_KEY, { 'tenant-index': ['tenant_id', 'employee_id', null], 'email-index': ['email', null, null], 'stage-index': ['stage', null, null] }],
  verification: ['document-verification', ['verificationId'], PII_KEY, { 'tenant-index': ['tenant_id', null, null] }],
  core_people: ['naleko-people-test-core-people', ['pk', 'sk'], PII_KEY, {
    by_company: ['tenant_id', 'list_key', PERSON], by_signin: ['user_sub', 'tenant_id', []], open_requests: ['tenant_id', 'req_open', ['kind', 'person_id', 'request_id', 'request_type', 'display_name', 'created_at']],
    by_manager: ['mgr_key', 'list_key', PERSON], due_dates: ['due', 'due_at', []], by_work_email: ['email_key', null, []], bank_account: ['tenant_id', 'bank_hash', []],
  }],
  help_desk: ['naleko-people-test-help-desk', ['pk', 'sk'], PII_KEY, { hr_list: ['hr_pk', 'hr_sk', null], by_person: ['person_pk', 'person_sk', null], by_day: ['day_pk', 'day_sk', []] }],
  actions: ['naleko-pending-actions', ['actionId'], PII_KEY, { 'tenant-index': ['tenant_id', 'createdAt', null] }],
  state: ['talent-flow-state', ['PK', 'SK'], HIRE_KEY, { GSI1: ['GSI1PK', 'GSI1SK', null], GSI2: ['GSI2PK', 'GSI2SK', null], 'role-id-index': ['role_id', null, null], 'interview-id-index': ['interviewId', null, null] }],
  roles: ['talent-flow-roles', ['pk', 'sk'], HIRE_KEY, {}],
  config: ['talent-flow-config', ['PK', 'SK'], HIRE_KEY, { 'GSI1-active-configs': ['GSI1PK', 'GSI1SK', null] }],
};
export const state = { tables: {}, calls: [], role: null, fail: [], slow: [], pageSize: 1000, stale: {} };

class AwsError extends Error { constructor(name, message = name) { super(message); this.name = name; this.$metadata = { httpStatusCode: 400 }; } }
const refuse = (what) => { throw new AwsError('AccessDeniedException', `not authorized to perform ${what}`); };
export const keyOf = (label, row) => TABLES[label][1].map((k) => row?.[k]?.S).join('\u0000');
const labelOf = (name) => Object.keys(TABLES).find((l) => TABLES[l][0] === name);
const EXPRESSIONS = ['ProjectionExpression', 'KeyConditionExpression', 'FilterExpression'];
/** The names AWS refuses bare, of those these rows use. */
const RESERVED = /^(state|url|name|value|values|status|items|key|date|day|time|user|size|type|role|location|data|source|level|by|to|from|order|domain|group|groups|hash|range|year|month|count)$/i;

/** The top-level fields a request names, as AWS counts them for its field rule. A word used bare that AWS keeps for itself is an error there, and here. */
function namesIn(input) {
  const out = new Set(Object.keys(input.Key ?? {}));
  const alias = input.ExpressionAttributeNames ?? {};
  for (const e of EXPRESSIONS) for (const m of String(input[e] ?? '').matchAll(/(\.?)([#:]?[A-Za-z_]\w*)(\s*\()?/g)) {
    if (m[1] || m[2].startsWith(':') || (m[3] && !m[2].startsWith('#')) || /^(AND|OR|NOT|IN|BETWEEN)$/i.test(m[2])) continue;
    if (!m[2].startsWith('#') && RESERVED.test(m[2])) throw new AwsError('ValidationException', `Attribute name is a reserved keyword: ${m[2]}`);
    if (m[2].startsWith('#') && !alias[m[2]]) throw new AwsError('ValidationException', `An expression attribute name used in the document path is not defined: ${m[2]}`);
    out.add(m[2].startsWith('#') ? alias[m[2]] : m[2]);
  }
  const all = EXPRESSIONS.map((e) => input[e] ?? '').join(' ; ');
  for (const f of ['ExpressionAttributeValues', 'ExpressionAttributeNames']) for (const n of Object.keys(input[f] ?? {})) if (!new RegExp(`${n}(?!\\w)`).test(all)) throw new AwsError('ValidationException', `Value unused in expressions: ${n}`);
  return [...out];
}
const test = (expr, input, row) => compile(expr, input.ExpressionAttributeNames, input.ExpressionAttributeValues)(row);
function project(row, input, only) {
  const kept = only ? Object.fromEntries(Object.entries(row).filter(([k]) => only.includes(k))) : row;
  if (!input.ProjectionExpression) return structuredClone(kept);
  const wanted = input.ProjectionExpression.split(',').map((p) => { const t = p.trim().split('.')[0]; return input.ExpressionAttributeNames?.[t] ?? t; });
  return structuredClone(Object.fromEntries(Object.entries(kept).filter(([k]) => wanted.includes(k))));
}
function hashOf(input, field) {
  const alias = input.ExpressionAttributeNames ?? {};
  for (const m of String(input.KeyConditionExpression ?? '').matchAll(/(#?\w+)\s*=\s*(:\w+)/g)) if ((alias[m[1]] ?? m[1]) === field) return input.ExpressionAttributeValues?.[m[2]]?.S;
  throw new AwsError('ValidationException', `Query condition missed key schema element: ${field}`);
}
/** One page of rows that are already in order. */
function page(label, all, input, fields) {
  const from = input.ExclusiveStartKey ? all.findIndex((r) => keyOf(label, r) === keyOf(label, input.ExclusiveStartKey)) + 1 : 0;
  const size = Math.min(input.Limit ?? Infinity, state.pageSize);
  const some = all.slice(from, from + size);
  const kept = input.FilterExpression ? some.filter((r) => test(input.FilterExpression, input, r)) : some;
  const last = some.at(-1);
  const keys = last && from + size < all.length ? Object.fromEntries([...new Set([...TABLES[label][1], ...(input.IndexName ? TABLES[label][3][input.IndexName].slice(0, 2).filter(Boolean) : [])])].map((k) => [k, last[k]])) : null;
  return { ...(input.Select === 'COUNT' ? {} : { Items: kept.map((r) => project(r, input, fields)) }), Count: kept.length, ScannedCount: some.length, ...(keys ? { LastEvaluatedKey: keys } : {}) };
}
function dynamo(op, input) {
  const label = labelOf(input.TableName);
  if (!label) refuse(`dynamodb:${op} on ${input.TableName}`);
  if (op === 'BatchGetItem' || !['GetItem', 'Query', 'Scan'].includes(op)) refuse(`dynamodb:${op}`);
  const [table, keys, key, indexes] = TABLES[label];
  const index = input.IndexName;
  if (index && !indexes[index]) throw new AwsError('ValidationException', `The table does not have the specified index: ${index}`);
  const [hash, range, extra] = index ? indexes[index] : [keys[0], keys[1] ?? null, null];
  const fields = namesIn(input);
  if (state.role) {
    const no = mayRead(state.role, { op, table, index, key, fields, select: input.Select, hash: op === 'Scan' ? undefined : op === 'Query' ? hashOf(input, hash) : input.Key?.[keys[0]]?.S });
    if (no) refuse(no);
  }
  // An index can run a moment behind its table: a step may hold older copies of rows, which only an index hands over.
  const rows = index && state.stale[label] ? new Map([...state.tables[label], ...state.stale[label]]) : state.tables[label];
  if (op === 'GetItem') {
    if (keys.some((k) => typeof input.Key?.[k]?.S !== 'string') || Object.keys(input.Key).length !== keys.length) throw new AwsError('ValidationException', 'The provided key element does not match the schema');
    const row = rows.get(keyOf(label, input.Key));
    return row ? { Item: project(row, input) } : {};
  }
  if (input.Select === 'SPECIFIC_ATTRIBUTES' && !input.ProjectionExpression) throw new AwsError('ValidationException', 'SPECIFIC_ATTRIBUTES needs a ProjectionExpression');
  if (index && input.ConsistentRead) throw new AwsError('ValidationException', 'Consistent reads are not supported on global secondary indexes');
  const only = extra ? [...new Set([...keys, hash, range, ...extra])] : null;
  if (op === 'Scan') return page(label, [...rows.values()], input, only);
  hashOf(input, hash);
  const all = [...rows.values()].filter((r) => r[hash]?.S !== undefined && (!range || r[range]?.S !== undefined) && test(input.KeyConditionExpression, input, r))
    .sort((a, b) => (!range || a[range].S === b[range].S ? 0 : a[range].S < b[range].S ? -1 : 1));
  if (input.ScanIndexForward === false) all.reverse();
  return page(label, all, input, only);
}

const hits = (rule, op, input) => (!rule.op || rule.op === op) && (!rule.table || TABLES[rule.table][0] === input.TableName) && (rule.index === undefined || (input.IndexName ?? null) === rule.index) && (!rule.has || JSON.stringify(input).includes(rule.has))
  && (!rule.after || (rule.seen = (rule.seen ?? 0) + 1) > rule.after); // after: 1 leaves the first one alone
async function ask(service, op, given) {
  const input = JSON.parse(JSON.stringify(given ?? {}));
  const call = { service, op, input };
  state.calls.push(call);
  const { fail, slow } = state;
  const wait = slow.find((s) => hits(s, op, input));
  if (wait) { call.slow = true; await new Promise((r) => { if (wait.ms !== null) setTimeout(r, wait.ms); else setInterval(() => {}, 60_000); }); } else await new Promise((r) => { setImmediate(r); });
  try {
    const broken = fail.find((f) => hits(f, op, input));
    if (broken) throw new AwsError(broken.name ?? 'InternalServerError', `on purpose ${JSON.stringify(input)}`);
    if (service !== 'dynamodb') refuse(`${service}:${op}`);
    return dynamo(op, input);
  } catch (err) { call.error = err.name; call.message = String(err.message).slice(0, 300); throw err; }
}

const DOCUMENT = { Get: 'GetItem', Put: 'PutItem', Update: 'UpdateItem', Delete: 'DeleteItem' };
const plainIn = (input) => { const out = { ...input }; for (const k of ['Key', 'Item', 'ExpressionAttributeValues', 'ExclusiveStartKey']) if (out[k]) out[k] = marshall(out[k], { removeUndefinedValues: true }); return out; };
const plainOut = (r) => ({ ...r, ...Object.fromEntries(['Item', 'LastEvaluatedKey'].filter((k) => r[k]).map((k) => [k, unmarshall(r[k])])), ...(r.Items ? { Items: r.Items.map(unmarshall) } : {}) });
function client(pkg, documents) {
  return class {
    constructor() { this.middlewareStack = { add() {}, use() {} }; this.config = {}; }
    async send(command) {
      if (documents) return plainOut(await ask('dynamodb', DOCUMENT[command.op] ?? command.op, plainIn(command.input)));
      return ask(pkg.replace(/^@aws-sdk\/(client-|lib-)?/, ''), command.op, command.input);
    }
    destroy() {}
  };
}
const made = new Map();
function build(pkg, name) {
  // A file that spreads both packages into one object gets the client's names from either (recruitment-settings.mjs does).
  if (pkg === '@aws-sdk/util-dynamodb') return { marshall, unmarshall }[name] ?? globalThis.__nh458.offer('@aws-sdk/client-dynamodb', name);
  if (pkg === '@aws-sdk/lib-dynamodb' && name === 'DynamoDBDocumentClient') { const C = client(pkg, true); C.from = () => new C(); return C; }
  if (/Command$/.test(name)) return class { constructor(input) { this.input = input ?? {}; this.op = name.replace(/Command$/, ''); } };
  if (/Client$/.test(name)) return client(pkg, false);
  if (name === 'Logger') {
    const say = (level) => (message, extra) => console.log(JSON.stringify({ level, ...(typeof message === 'string' ? { message } : message), ...(extra instanceof Error ? { error: extra.name, detail: extra.message } : extra) }));
    return class { constructor() { for (const l of ['debug', 'info', 'warn', 'error', 'critical']) this[l] = say(l.toUpperCase()); this.addContext = this.appendKeys = () => {}; } };
  }
  if (name === 'Tracer') return class { constructor() { return new Proxy(this, { get: () => () => undefined }); } };
  if (/(Exception|Error)$/.test(name)) return class extends AwsError { constructor(o) { super(name, String(o?.message ?? o ?? name)); } };
  return (...args) => { throw new Error(`stand-in: ${pkg} has no ${name} (${args.length} arguments)`); };
}
globalThis.__nh458 = { offer(pkg, name) { const id = `${pkg} ${name}`; if (!made.has(id)) made.set(id, build(pkg, name)); return made.get(id); } };
export { marshall, unmarshall };
