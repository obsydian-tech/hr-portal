/**
 * NH-458: the stand-in AWS. Tables with their indexes, the file store, the sign-in list and the failure queue, held in memory, and each request
 * judged by the caller's role (../rules.mjs) before it is answered, as AWS does. Everything asked of it is written down. AI is refused.
 */
import { compile } from '../../nh-435/fake-aws/expression.mjs';
import { applyUpdate } from '../../nh-435/fake-aws/update.mjs';
import { marshall, unmarshall } from '../../nh-435/fake-aws/util-dynamodb.mjs';
import { allows } from '../rules.mjs';

export const NAMES = { help_desk: 'naleko-people-test-help-desk', core_people: 'naleko-people-test-core-people', tenants: 'naleko-people-test-tenants' };
export const BUCKET = 'test-uploads';
export const POOL = 'af-south-1_test458';
export const QUEUE = 'https://sqs.test/naleko-help-desk-failed';

const LISTED = ['kind', 'person_id', 'first_name', 'last_name', 'preferred_name', 'status', 'job_title', 'department', 'manager_id', 'manager_name', 'location', 'start_date', 'work_email', 'staff_number', 'work_type', 'version'];
const INDEXES = {
  help_desk: { hr_list: ['hr_pk', 'hr_sk', null], by_person: ['person_pk', 'person_sk', null], by_day: ['day_pk', 'day_sk', []] },
  core_people: { by_company: ['tenant_id', 'list_key', LISTED], by_signin: ['user_sub', 'tenant_id', []] },
  tenants: {},
};

export const state = { fn: '', tables: {}, users: [], files: {}, calls: [], fail: null, pageSize: 1000 };

class AwsError extends Error { constructor(name, message = name) { super(message); this.name = name; this.$metadata = { httpStatusCode: 400 }; } }
const refuse = (what) => { throw new AwsError('AccessDeniedException', `${state.fn} is not authorized to perform ${what}`); };
const keyOf = (r) => `${r.pk?.S}\u0000${r.sk?.S}`;
const labelOf = (input) => { const l = Object.keys(NAMES).find((k) => NAMES[k] === input.TableName); if (!l) refuse(`a request on table ${input.TableName}`); return l; };

/** The top-level fields a request names, as AWS counts them for its field rule. */
function namesIn(input) {
  const out = new Set(Object.keys(input.Key ?? {}).concat(Object.keys(input.Item ?? {})));
  const ALIAS = input.ExpressionAttributeNames ?? {};
  for (const e of [input.ProjectionExpression, input.KeyConditionExpression, input.FilterExpression, input.UpdateExpression, input.ConditionExpression]) {
    for (const m of String(e ?? '').matchAll(/(\.?)([#:]?[A-Za-z_]\w*)(\s*\()?/g)) {
      if (m[1] || m[2].startsWith(':') || (m[3] && !m[2].startsWith('#'))) continue;
      if (/^(SET|REMOVE|ADD|DELETE|AND|OR|NOT|IN|BETWEEN)$/i.test(m[2])) continue;
      out.add(m[2].startsWith('#') ? ALIAS[m[2]] ?? m[2] : m[2]);
    }
  }
  return [...out];
}
function hashOf(input, field) {
  const ALIAS = input.ExpressionAttributeNames ?? {};
  for (const m of String(input.KeyConditionExpression ?? '').matchAll(/(#?\w+)\s*=\s*(:\w+)/g)) if ((ALIAS[m[1]] ?? m[1]) === field) return input.ExpressionAttributeValues?.[m[2]]?.S;
  throw new AwsError('ValidationException', `Query condition missed key schema element: ${field}`);
}

function judge(op, input) {
  const label = labelOf(input);
  const index = input.IndexName;
  if (index && !INDEXES[label][index]) throw new AwsError('ValidationException', `No index ${index}`);
  const hash = op === 'Query' ? hashOf(input, index ? INDEXES[label][index][0] : 'pk') : (input.Key ?? input.Item)?.pk?.S;
  const arn = `aws_dynamodb_table.${label}.arn`;
  const has = {
    'dynamodb:LeadingKeys': hash === undefined ? [] : [hash], 'dynamodb:Attributes': namesIn(input), 'dynamodb:Select': input.Select,
    'dynamodb:ReturnValues': input.ReturnValues,
  };
  if (!allows(state.fn, `dynamodb:${op}`, index ? `\${${arn}}/index/${index}` : arn, has)) refuse(`dynamodb:${op} on ${label}${index ? `/${index}` : ''} (${hash})`);
  return label;
}
const test = (expr, input, row) => compile(expr, input.ExpressionAttributeNames, input.ExpressionAttributeValues)(row ?? {});
function project(row, input, only) {
  const expr = input.ProjectionExpression;
  const kept = only ? Object.fromEntries(Object.entries(row).filter(([k]) => only.includes(k))) : row;
  if (!expr) return structuredClone(kept);
  const wanted = expr.split(',').map((p) => { const t = p.trim().split('.')[0]; return input.ExpressionAttributeNames?.[t] ?? t; });
  return structuredClone(Object.fromEntries(Object.entries(kept).filter(([k]) => wanted.includes(k))));
}

const DYNAMO = {
  GetItem(input) {
    const rows = state.tables[judge('GetItem', input)];
    const row = rows.get(keyOf(input.Key));
    return row ? { Item: project(row, input) } : {};
  },
  Query(input) {
    const label = judge('Query', input);
    if (input.Select === 'SPECIFIC_ATTRIBUTES' && !input.ProjectionExpression) throw new AwsError('ValidationException', 'SPECIFIC_ATTRIBUTES needs a ProjectionExpression');
    if (input.IndexName && input.ConsistentRead) throw new AwsError('ValidationException', 'Consistent reads are not supported on global secondary indexes');
    const [hash, range, extra] = input.IndexName ? INDEXES[label][input.IndexName] : ['pk', 'sk', null];
    const all = [...state.tables[label].values()].filter((r) => r[hash]?.S !== undefined && r[range]?.S !== undefined && test(input.KeyConditionExpression, input, r))
      .sort((a, b) => (a[range].S < b[range].S ? -1 : a[range].S > b[range].S ? 1 : 0));
    if (input.ScanIndexForward === false) all.reverse();
    const from = input.ExclusiveStartKey ? all.findIndex((r) => keyOf(r) === keyOf(input.ExclusiveStartKey)) + 1 : 0;
    const size = Math.min(input.Limit ?? Infinity, state.pageSize);
    const page = all.slice(from, from + size);
    const kept = input.FilterExpression ? page.filter((r) => test(input.FilterExpression, input, r)) : page;
    const last = page.at(-1);
    const more = last && from + size < all.length;
    const Items = kept.map((r) => project(r, input, extra ? ['pk', 'sk', hash, range, ...extra] : null));
    return { ...(input.Select === 'COUNT' ? {} : { Items }), Count: kept.length, ScannedCount: page.length, ...(more ? { LastEvaluatedKey: { pk: last.pk, sk: last.sk } } : {}) };
  },
  PutItem(input) {
    const rows = state.tables[judge('PutItem', input)];
    const old = rows.get(keyOf(input.Item));
    if (input.ConditionExpression && !test(input.ConditionExpression, input, old)) throw new AwsError('ConditionalCheckFailedException', 'The conditional request failed');
    rows.set(keyOf(input.Item), structuredClone(input.Item));
    return input.ReturnValues === 'ALL_OLD' && old ? { Attributes: old } : {};
  },
  UpdateItem(input) {
    const rows = state.tables[judge('UpdateItem', input)];
    const old = rows.get(keyOf(input.Key));
    if (input.ConditionExpression && !test(input.ConditionExpression, input, old)) throw new AwsError('ConditionalCheckFailedException', 'The conditional request failed');
    const made = applyUpdate(old ?? input.Key, input.UpdateExpression, input.ExpressionAttributeNames, input.ExpressionAttributeValues);
    rows.set(keyOf(input.Key), made);
    return /^ALL_NEW|UPDATED_NEW$/.test(input.ReturnValues ?? '') ? { Attributes: structuredClone(made) } : input.ReturnValues === 'ALL_OLD' && old ? { Attributes: old } : {};
  },
  ConditionCheckItem(input) {
    const row = state.tables[judge('ConditionCheckItem', input)].get(keyOf(input.Key));
    if (!test(input.ConditionExpression, input, row)) throw new AwsError('ConditionalCheckFailedException', 'The conditional request failed');
    return {};
  },
  TransactGetItems(input) { return { Responses: input.TransactItems.map((t) => DYNAMO.GetItem(t.Get)) }; },
  TransactWriteItems(input) {
    const before = Object.fromEntries(Object.entries(state.tables).map(([k, v]) => [k, new Map(v)]));
    const OPS = { Put: 'PutItem', Update: 'UpdateItem', ConditionCheck: 'ConditionCheckItem' };
    try {
      for (const t of input.TransactItems) { const [k] = Object.keys(t); if (!OPS[k]) refuse(`dynamodb:${k}Item`); DYNAMO[OPS[k]](t[k]); }
    } catch (err) {
      state.tables = before;
      if (err.name !== 'ConditionalCheckFailedException') throw err;
      const e = new AwsError('TransactionCanceledException', 'Transaction cancelled');
      e.CancellationReasons = input.TransactItems.map(() => ({ Code: 'ConditionalCheckFailed' }));
      throw e;
    }
    return {};
  },
};

const fileRight = (action, key, bucket) => { if (bucket !== BUCKET || !allows(state.fn, `s3:${action}`, `\${aws_s3_bucket.document_uploads.arn}/${key}`)) refuse(`s3:${action} on ${key}`); };
const bodyOf = (f) => {
  const bytes = Buffer.from(f.body, 'base64');
  return { ContentType: f.type, ContentLength: bytes.length, Metadata: f.meta ?? {}, ETag: '"1"' , bytes };
};
const FILES = {
  GetObject({ Bucket, Key }) {
    fileRight('GetObject', Key, Bucket);
    if (!state.files[Key]) refuse(`s3:ListBucket (no file at ${Key})`); // AWS answers a missing file this way to a role that may not list
    const { bytes, ...rest } = bodyOf(state.files[Key]);
    return { ...rest, Body: { transformToByteArray: async () => new Uint8Array(bytes), transformToString: async (e = 'utf8') => bytes.toString(e), async* [Symbol.asyncIterator]() { yield bytes; } } };
  },
  HeadObject({ Bucket, Key }) { fileRight('GetObject', Key, Bucket); if (!state.files[Key]) refuse(`s3:ListBucket (no file at ${Key})`); const { bytes, ...rest } = bodyOf(state.files[Key]); return rest; },
  PutObject(i) { fileRight('PutObject', i.Key, i.Bucket); if (i.Tagging) fileRight('PutObjectTagging', i.Key, i.Bucket); state.files[i.Key] = { type: i.ContentType, body: Buffer.from(i.Body ?? '').toString('base64'), tag: i.Tagging }; return {}; },
  PutObjectTagging(i) { fileRight('PutObjectTagging', i.Key, i.Bucket); if (state.files[i.Key]) state.files[i.Key].tag = i.Tagging; return {}; },
  CopyObject(i) {
    const [bucket, ...rest] = decodeURIComponent(i.CopySource).replace(/^\//, '').split('/');
    fileRight('GetObject', rest.join('/'), bucket); fileRight('PutObject', i.Key, i.Bucket);
    if (!state.files[rest.join('/')]) refuse('s3:ListBucket');
    state.files[i.Key] = { ...state.files[rest.join('/')], tag: i.Tagging }; return {};
  },
};
const OTHERS = {
  ListUsersInGroup(i) {
    if (!allows(state.fn, 'cognito-idp:ListUsersInGroup', 'aws_cognito_user_pool.naleko_dev.arn') || i.UserPoolId !== POOL) refuse('cognito-idp:ListUsersInGroup');
    const from = Number(i.NextToken ?? 0);
    const size = Math.min(i.Limit ?? 60, 60);
    const all = state.users.filter((u) => u.groups.includes(i.GroupName));
    const Users = all.slice(from, from + size).map((u) => ({ Username: u.sub, Enabled: u.enabled !== false, UserStatus: 'CONFIRMED', Attributes: [{ Name: 'sub', Value: u.sub }, { Name: 'email', Value: u.email }] }));
    return { Users, ...(from + size < all.length ? { NextToken: String(from + size) } : {}) };
  },
  SendMessage(i) { if (!allows(state.fn, 'sqs:SendMessage', 'aws_sqs_queue.help_desk_failed.arn') || i.QueueUrl !== QUEUE) refuse('sqs:SendMessage'); return { MessageId: 'm-1' }; },
};

const WRITES = /^(Put|Update|Delete|Transact[W]|BatchW|Copy|Send|Publish|Invoke|Start|Admin|Create)/;
/** One request: written down, failed on purpose if the step says so, else judged and answered. */
export async function ask(service, op, input) {
  const call = { service, op, input: JSON.parse(JSON.stringify(input ?? {}, (k, v) => (k === 'Body' ? '(bytes)' : v))), write: WRITES.test(op) };
  state.calls.push(call);
  const f = state.fail;
  if (f && f.op === op && (!f.table || NAMES[f.table] === input.TableName) && (!f.has || JSON.stringify(input).includes(f.has))) {
    call.error = 'InternalServerError';
    throw new AwsError('InternalServerError', `could not read ${JSON.stringify(input)} ${f.secret ?? ''}`);
  }
  try {
    const handler = { ...DYNAMO, ...FILES, ...OTHERS }[op];
    if (!handler) refuse(`${service}:${op}`);
    return handler(input);
  } catch (err) { call.error = err.name; throw err; }
}

// ---------------------------------------------------------------- what the importing files get

const plainIn = (input) => {
  const out = { ...input };
  for (const k of ['Key', 'Item', 'ExpressionAttributeValues', 'ExclusiveStartKey']) if (out[k]) out[k] = marshall(out[k], { removeUndefinedValues: true });
  if (out.TransactItems) out.TransactItems = out.TransactItems.map((t) => Object.fromEntries(Object.entries(t).map(([k, v]) => [k, plainIn(v)])));
  return out;
};
const plainOut = (r) => {
  const out = { ...r };
  for (const k of ['Item', 'Attributes', 'LastEvaluatedKey']) if (out[k]) out[k] = unmarshall(out[k]);
  if (out.Items) out.Items = out.Items.map((i) => unmarshall(i));
  if (out.Responses) out.Responses = out.Responses.map(plainOut);
  return out;
};
const DOCUMENT = { Get: 'GetItem', Put: 'PutItem', Update: 'UpdateItem', Delete: 'DeleteItem', Query: 'Query', Scan: 'Scan', TransactWrite: 'TransactWriteItems', TransactGet: 'TransactGetItems', BatchGet: 'BatchGetItem', BatchWrite: 'BatchWriteItem' };
const made = new Map();
const text = (v) => (typeof v === 'string' ? v : JSON.stringify(v));

function client(pkg, documents) {
  return class {
    constructor() { this.middlewareStack = { add() {}, use() {} }; this.config = {}; }
    async send(command) {
      const service = pkg.replace(/^@aws-sdk\/(client-)?/, '');
      if (/bedrock|textract|anthropic/.test(service)) { state.calls.push({ service, op: command.op, input: {}, write: true, ai: true }); throw new AwsError('AI_REFUSED'); }
      if (documents) return plainOut(await ask('dynamodb', DOCUMENT[command.op] ?? command.op, plainIn(command.input)));
      return ask(service, command.op, command.input);
    }
    destroy() {}
  };
}
function build(pkg, name) {
  if (pkg === '@aws-sdk/util-dynamodb') return { marshall, unmarshall }[name];
  if (pkg === '@aws-sdk/lib-dynamodb' && name === 'DynamoDBDocumentClient') { const C = client(pkg, true); C.from = () => new C(); return C; }
  if (name === 'getSignedUrl') {
    return async (_client, command) => {
      const right = { PutObject: 'PutObject', GetObject: 'GetObject' }[command.op];
      state.calls.push({ service: 's3', op: `link:${command.op}`, input: JSON.parse(JSON.stringify(command.input)), write: false });
      fileRight(right ?? command.op, command.input.Key, command.input.Bucket);
      if (command.input.Tagging) fileRight('PutObjectTagging', command.input.Key, command.input.Bucket);
      return `https://files.test/${command.input.Key}?signed=${command.op}`;
    };
  }
  if (/Command$/.test(name)) return class { constructor(input) { this.input = input ?? {}; this.op = name.replace(/Command$/, ''); } };
  if (name === 'ServerClient') return class { async sendEmail(m) { state.calls.push({ service: 'postmark', op: 'SendEmail', input: m, write: true }); return { ErrorCode: 0, MessageID: 'pm-1' }; } };
  if (/Client$/.test(name)) return client(pkg, false);
  if (/(Exception|Error)$/.test(name)) return class extends AwsError { constructor(o) { super(name, text(o?.message ?? o ?? name)); } };
  if (name === 'Logger') {
    const say = (level) => (message, extra) => console.log(JSON.stringify({ level, message, ...(extra instanceof Error ? { error: extra.name, detail: extra.message } : extra) }));
    return class { constructor() { for (const l of ['debug', 'info', 'warn', 'error', 'critical']) this[l] = say(l.toUpperCase()); this.addContext = this.appendKeys = () => {}; } };
  }
  if (name === 'ulid' && pkg === 'ulid') { let n = 0; return () => `01JNH458${String(++n).padStart(18, '0')}`; }
  return (...args) => { throw new Error(`stand-in: ${pkg} has no ${name} (${args.length} arguments)`); };
}
export function offer(pkg, name) {
  const id = `${pkg} ${name}`;
  if (!made.has(id)) made.set(id, build(pkg, name));
  return made.get(id);
}
globalThis.__nh458 = { offer };
