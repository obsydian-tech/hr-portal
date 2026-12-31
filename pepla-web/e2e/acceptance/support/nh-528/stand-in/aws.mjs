/**
 * NH-528: the stand-in AWS. Four tables, the by_person index, the sign-in list and one secret, held in memory; each request is judged by the
 * role (../rules.mjs) before it is answered, as AWS does. Everything is written down on one timeline with what reaches the stand-in Apple.
 * Every refusal and failure carries the request and a planted text in its message, as AWS's messages carry names of ours.
 */
import { compile } from '../../nh-435/fake-aws/expression.mjs';
import { marshall, unmarshall } from '../../nh-435/fake-aws/util-dynamodb.mjs';
import { SECRET, allows, secretArn } from '../rules.mjs';

export const NAMES = { employees: 'test-employees', documents: 'test-documents', tenants: 'test-tenants', phones: 'test-phones' };
export const POOL = 'af-south-1_test528';
export const AWS_WORDS = 'aws-message-nobody-may-log';
const KEYS = { employees: ['employee_id'], documents: ['employee_id', 'document_id'], tenants: ['pk', 'sk'], phones: ['pk'] };

/** `old` holds what a read that is not fresh, and the index, still show: { table: rows }. */
export const state = { tables: {}, old: {}, users: [], secret: null, fail: [], time: [], n: 0 };
export const note = (entry) => { const e = { n: ++state.n, at: performance.now(), ...entry }; state.time.push(e); return e; };

const classes = new Map();
export function errorClass(name) {
  if (!classes.has(name)) {
    classes.set(name, class extends Error {
      constructor(o) { super(typeof o === 'string' ? o : o?.message ?? name); this.name = name; this.$fault = 'client'; this.$metadata = { httpStatusCode: 400, requestId: 'r-1' }; }
    });
  }
  return classes.get(name);
}
const fail = (name, what) => { throw new (errorClass(name))(`${what} ${AWS_WORDS}`); };
const refuse = (what) => fail('AccessDeniedException', `User: arn:aws:sts::000000000000:assumed-role/naleko-sendPhoneAlert-role is not authorized to perform ${what}`);
export const keyOf = (table, row) => KEYS[table].map((k) => row[k]?.S).join('\u0000');
const labelOf = (input) => Object.keys(NAMES).find((k) => NAMES[k] === input.TableName) ?? refuse(`a request on table ${input.TableName}`);

const EXPRESSIONS = ['ProjectionExpression', 'KeyConditionExpression', 'FilterExpression', 'ConditionExpression'];
function namesIn(input) {
  const alias = input.ExpressionAttributeNames ?? {};
  const out = new Set(Object.keys(input.Key ?? input.Item ?? {}));
  for (const k of EXPRESSIONS) {
    for (const m of String(input[k] ?? '').matchAll(/(\.?)([#:]?[A-Za-z_]\w*)(\s*\()?/g)) {
      if (m[1] || m[2].startsWith(':') || (m[3] && !m[2].startsWith('#')) || /^(AND|OR|NOT|IN|BETWEEN)$/i.test(m[2])) continue;
      out.add(m[2].startsWith('#') ? alias[m[2]] ?? m[2] : m[2]);
    }
  }
  return [...out];
}
function hashOf(input, field) {
  const alias = input.ExpressionAttributeNames ?? {};
  for (const m of String(input.KeyConditionExpression ?? '').matchAll(/(#?\w+)\s*=\s*(:\w+)/g)) if ((alias[m[1]] ?? m[1]) === field) return input.ExpressionAttributeValues?.[m[2]]?.S;
  return fail('ValidationException', `Query condition missed key schema element: ${field}`);
}
function judge(op, input) {
  const label = labelOf(input);
  const said = EXPRESSIONS.map((k) => input[k] ?? '').join(' ');
  for (const k of ['ExpressionAttributeNames', 'ExpressionAttributeValues']) {
    if (input[k] && !Object.keys(input[k]).length) fail('ValidationException', `${k} must not be empty`);
    for (const n of Object.keys(input[k] ?? {})) if (!new RegExp(`${n}(?!\\w)`).test(said)) fail('ValidationException', `Value provided in ${k} unused: ${n}`);
  }
  if (input.Key && Object.keys(input.Key).sort().join() !== [...KEYS[label]].sort().join()) fail('ValidationException', 'The provided key element does not match the schema');
  if (input.IndexName && (label !== 'phones' || input.IndexName !== 'by_person')) fail('ValidationException', `The table does not have the specified index: ${input.IndexName}`);
  const hash = op === 'Query' ? hashOf(input, input.IndexName ? 'person_key' : KEYS[label][0]) : (input.Key ?? input.Item)?.[KEYS[label][0]]?.S;
  if (!hash) fail('ValidationException', 'One or more parameter values were invalid: an empty key');
  const arn = `aws_dynamodb_table.${label}.arn`;
  const has = {
    'dynamodb:LeadingKeys': [hash], 'dynamodb:Attributes': namesIn(input), 'dynamodb:ReturnValues': input.ReturnValues,
    'dynamodb:Select': input.Select ?? (['GetItem', 'Query'].includes(op) ? (input.ProjectionExpression ? 'SPECIFIC_ATTRIBUTES' : 'ALL_ATTRIBUTES') : undefined),
  };
  if (!allows(`dynamodb:${op}`, input.IndexName ? `\${${arn}}/index/${input.IndexName}` : arn, has)) refuse(`dynamodb:${op} on ${label} ${JSON.stringify(input)}`);
  return label;
}
const holds = (expr, input, row) => compile(expr, input.ExpressionAttributeNames, input.ExpressionAttributeValues)(row ?? {});
function project(row, input) {
  if (!input.ProjectionExpression) return structuredClone(row);
  const wanted = input.ProjectionExpression.split(',').map((p) => input.ExpressionAttributeNames?.[p.trim()] ?? p.trim());
  return structuredClone(Object.fromEntries(Object.entries(row).filter(([k]) => wanted.includes(k))));
}
/** The rows a request sees: the table, or for a read that is not fresh and for the index what they showed a moment ago. */
function seen(label, fresh) {
  const rows = new Map(state.tables[label]);
  if (!fresh) for (const [k, r] of state.old[label] ?? []) rows.set(k, r);
  return rows;
}
const check = (input, row) => { if (input.ConditionExpression && !holds(input.ConditionExpression, input, row)) fail('ConditionalCheckFailedException', 'The conditional request failed'); };

const OPS = {
  GetItem(input) { const label = judge('GetItem', input); const row = seen(label, input.ConsistentRead === true).get(keyOf(label, input.Key)); return row ? { Item: project(row, input) } : {}; },
  Query(input) {
    const label = judge('Query', input);
    if (input.IndexName && input.ConsistentRead) fail('ValidationException', 'Consistent reads are not supported on global secondary indexes');
    const range = input.IndexName ? 'registered_at' : 'sk';
    const all = [...seen(label, input.ConsistentRead === true).values()].filter((r) => r[range]?.S !== undefined && holds(input.KeyConditionExpression, input, r))
      .sort((a, b) => (a[range].S < b[range].S ? -1 : a[range].S > b[range].S ? 1 : 0));
    if (input.ScanIndexForward === false) all.reverse();
    const from = input.ExclusiveStartKey ? all.findIndex((r) => keyOf(label, r) === keyOf(label, input.ExclusiveStartKey)) + 1 : 0;
    const page = all.slice(from, from + (input.Limit ?? Infinity));
    const kept = input.FilterExpression ? page.filter((r) => holds(input.FilterExpression, input, r)) : page;
    const last = page.at(-1);
    const more = last && from + page.length < all.length;
    return {
      Items: kept.map((r) => project(r, input)), Count: kept.length, ScannedCount: page.length,
      ...(more ? { LastEvaluatedKey: Object.fromEntries([...KEYS[label], ...(input.IndexName ? ['person_key', range] : [])].map((k) => [k, last[k]])) } : {}),
    };
  },
  PutItem(input) { const label = judge('PutItem', input); const k = keyOf(label, input.Item); check(input, state.tables[label].get(k)); state.tables[label].set(k, structuredClone(input.Item)); return {}; },
  DeleteItem(input) { const label = judge('DeleteItem', input); const k = keyOf(label, input.Key); check(input, state.tables[label].get(k)); state.tables[label].delete(k); return {}; },
  /** Found by its sub, or by any address in `finds` (else its own address): a pool finds people by an address that may since have changed. */
  AdminGetUser(input) {
    if (!allows('cognito-idp:AdminGetUser', 'aws_cognito_user_pool.naleko_dev.arn') || input.UserPoolId !== POOL) refuse('cognito-idp:AdminGetUser');
    const u = state.users.find((x) => [x.sub, ...(x.finds ?? [x.email])].includes(input.Username));
    if (!u) fail('UserNotFoundException', `User does not exist: ${input.Username}`);
    const more = u.verified === null ? [] : [{ Name: 'email_verified', Value: u.verified === false ? 'false' : 'true' }];
    return { Username: u.sub, Enabled: u.enabled ?? true, UserStatus: u.status ?? 'CONFIRMED', UserAttributes: [{ Name: 'email', Value: u.email }, ...more, { Name: 'sub', Value: u.says ?? u.sub }] };
  },
  GetSecretValue(input) {
    if (!allows('secretsmanager:GetSecretValue', secretArn(`${input.SecretId}-AbCdEf`))) refuse(`secretsmanager:GetSecretValue on ${input.SecretId}`);
    if (input.SecretId !== SECRET || state.secret === null) fail('ResourceNotFoundException', "Secrets Manager can't find the specified secret.");
    return { Name: SECRET, SecretString: state.secret };
  },
};

const later = (ms) => new Promise((ok) => { setTimeout(ok, ms); });
/** One request: written down, failed on purpose if the step says so, else judged and answered. A write takes a moment, so one that is not waited for shows. */
async function ask(service, op, input) {
  const table = Object.keys(NAMES).find((k) => NAMES[k] === input?.TableName);
  const e = note({ what: 'aws', service, op, table, input: JSON.parse(JSON.stringify(input ?? {})) });
  await later(1);
  try {
    if (state.fail.some((f) => f.op === op && (!f.table || f.table === table))) fail('InternalServerError', `could not answer ${JSON.stringify(input)}`);
    const answer = (OPS[op] ?? (() => refuse(`${service}:${op}`)))(input);
    await later(op === 'PutItem' ? 40 : 1);
    return answer;
  } catch (err) { e.error = err.name; throw err; } finally { e.done = ++state.n; }
}

// ---------------------------------------------------------------- what the importing files get

const VALUES = ['Key', 'Item', 'ExpressionAttributeValues', 'ExclusiveStartKey'];
const swap = (o, keys, turn) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, keys.includes(k) && v ? turn(v) : v]));
const plainIn = (i) => swap(i, VALUES, (v) => marshall(v, { removeUndefinedValues: true }));
const plainOut = (r) => ({ ...swap(r, ['Item', 'Attributes', 'LastEvaluatedKey'], unmarshall), ...(r.Items ? { Items: r.Items.map(unmarshall) } : {}) });
const DOCUMENT = { Get: 'GetItem', Put: 'PutItem', Update: 'UpdateItem', Delete: 'DeleteItem' };
const client = (pkg, documents) => class {
  constructor(config) { this.config = config ?? {}; this.middlewareStack = { add() {}, use() {} }; }
  async send(command) {
    const service = pkg.replace(/^@aws-sdk\/(client-)?/, '');
    if (documents) return plainOut(await ask('dynamodb', DOCUMENT[command.op] ?? command.op, plainIn(command.input)));
    return ask(service, command.op, command.input);
  }
  destroy() {}
};
function build(pkg, name) {
  if (pkg === '@aws-sdk/util-dynamodb') return { marshall, unmarshall }[name];
  if (pkg === '@aws-sdk/lib-dynamodb' && name === 'DynamoDBDocumentClient') { const C = client(pkg, true); C.from = () => new C(); return C; }
  if (/Command$/.test(name)) return class { constructor(input) { this.input = input ?? {}; this.op = name.replace(/Command$/, ''); } };
  if (/Client$/.test(name)) return client(pkg, false);
  if (/(Exception|Error|NotFound)$/.test(name)) return errorClass(name);
  if (name === 'Logger') {
    const say = (level) => (message, extra) => console.log(JSON.stringify({ level, message, ...(extra instanceof Error ? { error: extra.name, detail: extra.message } : extra) }));
    return class { constructor() { for (const l of ['debug', 'info', 'warn', 'error', 'critical']) this[l] = say(l.toUpperCase()); this.addContext = this.appendKeys = () => {}; } };
  }
  return (...args) => { throw new Error(`stand-in: ${pkg} has no ${name} (${args.length} arguments)`); };
}
const made = new Map();
globalThis.__nh528 = {
  offer(pkg, name) { const id = `${pkg} ${name}`; if (!made.has(id)) made.set(id, build(pkg, name)); return made.get(id); },
};
