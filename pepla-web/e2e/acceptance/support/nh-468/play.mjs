/**
 * NH-468: NH-466's player (../nh-466/play.mjs: steps against the real helpDeskMe and helpDeskHr on the stand-in AWS) with a store added.
 *   - A file is there unless its key holds "gone": then marking it answers NoSuchKey.
 *   - `fail` of a step also fails a request to the store (PutObjectTagging), or the making of a link (`link:GetObject`, `link:PutObject`).
 *   - A link is written down with how long it is good for and which headers are signed.
 *   - `fail: { op: 'cross early', has }` moves the `cross` of a step forward, to just before its first read that holds that text.
 */
import { ask, state } from '../nh-458/stand-in/aws.mjs';
import { extra } from '../nh-461/aws.mjs';

const failing = (op, input, service = 's3') => {
  const f = extra.fail;
  if (!f || f.op !== op || (f.has && !JSON.stringify(input).includes(f.has))) return;
  f.skip = (f.skip ?? 0) - 1;
  if (f.skip >= 0) return;
  if (f.once) extra.fail = null;
  throw fault(f.name ?? 'InternalServerError', op, input, service);
};
const fault = (name, op, input, service) => {
  state.calls.push({ service, op, input: JSON.parse(JSON.stringify(input)), write: op.startsWith('Put'), error: name });
  return Object.assign(new Error(`on purpose ${JSON.stringify(input)}`), { name });
};
class Store {
  constructor() { this.middlewareStack = { add() {}, use() {} }; this.config = {}; }
  async send(command) {
    await new Promise((r) => { setImmediate(r); });
    failing(command.op, command.input);
    if (/Tagging$/.test(command.op) && String(command.input.Key).includes('gone')) throw fault('NoSuchKey', command.op, command.input, 's3');
    return ask('s3', command.op, command.input);
  }
  destroy() {}
}
const base = globalThis.__nh458.offer;
globalThis.__nh458.offer = (pkg, name) => {
  if (pkg === '@aws-sdk/client-s3' && (name === 'S3Client' || name === 'S3')) return Store;
  if (name !== 'getSignedUrl') return base(pkg, name);
  return async (client, command, how = {}) => {
    failing(`link:${command.op}`, command.input);
    const url = await base(pkg, name)(client, command);
    Object.assign(state.calls.findLast((c) => c.op === `link:${command.op}`).input, { good_for: how.expiresIn ?? null, signed: [...(how.signableHeaders ?? [])].sort() });
    return url;
  };
};
for (const [pkg, name] of [['@aws-sdk/client-dynamodb', 'DynamoDBClient'], ['@aws-sdk/lib-dynamodb', 'DynamoDBDocumentClient']]) {
  const { prototype } = base(pkg, name); const { send } = prototype;
  prototype.send = async function sendAfterTheOther(command) {
    const f = extra.fail;
    if (f?.op === 'cross early' && extra.between && !extra.wrote && JSON.stringify(command.input).includes(f.has)) { extra.wrote = true; await extra.between(); }
    return send.call(this, command);
  };
}
await import('../nh-466/play.mjs');
