// NH-421: copied from ../../nh-356/fake-aws at develop c888473; one addition: a change of world.offerAppears can also `drop` rows (the candidate's row is gone,
//  rule 2 (b) of the spec). Nothing else changed.
// NH-356: copied from ../../rec-03/fake-aws at develop d7ce49d (D-356.9). Two additions, nothing else changed:
//  1. world.offerAppears: a list of changes, each applied once, either just BEFORE the first write that touches `before` (a key of the
//     state table, in any write: PutItem, UpdateItem, DeleteItem, BatchWriteItem or any item of a TransactWriteItems) or just AFTER the
//     first GetItem of the key `after` has been answered. A change can put rows (an offer row, its lock) and change fields on rows that
//     exist (bump offer_seq, move currentStage, add or drop not_hired_pending). This is "an offer appears between the check and the write".
//  2. A cancelled TransactWriteItems throws TransactionCanceledException with CancellationReasons, one entry per item in item order
//     ({ Code: 'None' } or { Code: 'ConditionalCheckFailed', Message }), and the same codes in the message, as DynamoDB does.
//     world.cancelTx = { touches: key, reasons?: string[] | null, message?: string } makes the first transaction touching `touches`
//     cancel with exactly that shape (no array when reasons is null or missing), to judge the answer to each shape (AC-11).
// Copied from ../../onb-07/fake-aws (ONB-07 lock); GetItem also honours ProjectionExpression (top-level names).
// A DynamoDB client over the fake tables (AttributeValue form). Reads as ../../onb-13/fake-aws does
// (Scan in pages of at most world.pageSize rows, filter after the page is read). Writes change the
// tables: PutItem, UpdateItem, DeleteItem, BatchWriteItem and TransactWriteItems, each honouring its
// ConditionExpression (a failed condition throws ConditionalCheckFailedException, as DynamoDB does).
import { world, calls, table, awsError, KEYS, INDEXES, failIfAsked } from './world.mjs';
import { compile } from './expression.mjs';
import { applyUpdate } from './update.mjs';
import { marshall, unmarshall } from './util-dynamodb.mjs';

class Command { constructor(input) { this.input = input; } }
export class QueryCommand extends Command { get op() { return 'Query'; } }
export class GetItemCommand extends Command { get op() { return 'GetItem'; } }
export class ScanCommand extends Command { get op() { return 'Scan'; } }
export class BatchGetItemCommand extends Command { get op() { return 'BatchGetItem'; } }
export class PutItemCommand extends Command { get op() { return 'PutItem'; } }
export class UpdateItemCommand extends Command { get op() { return 'UpdateItem'; } }
export class DeleteItemCommand extends Command { get op() { return 'DeleteItem'; } }
export class BatchWriteItemCommand extends Command { get op() { return 'BatchWriteItem'; } }
export class TransactWriteItemsCommand extends Command { get op() { return 'TransactWriteItems'; } }
export class ConditionalCheckFailedException extends Error { constructor(o = {}) { super(o.message ?? 'The conditional request failed'); this.name = 'ConditionalCheckFailedException'; } }
export class TransactionCanceledException extends Error { constructor(o = {}) { super(o.message ?? 'Transaction cancelled'); this.name = 'TransactionCanceledException'; } }

const keyOf = (row, keys) => Object.fromEntries(keys.map((k) => [k, row[k]]));
const sameKey = (row, key) => Object.entries(key).every(([k, v]) => JSON.stringify(row[k]) === JSON.stringify(v));

function filtered(input, rows) {
  if (!input.FilterExpression) return rows;
  const f = compile(input.FilterExpression, input.ExpressionAttributeNames, input.ExpressionAttributeValues);
  return rows.filter(f);
}

function checkKey(name, key) {
  const want = KEYS[name];
  const got = Object.keys(key ?? {}).sort();
  if (JSON.stringify(got) !== JSON.stringify([...want].sort())) throw awsError('ValidationException', `The provided key element does not match the schema of ${name}`);
}

function condition(input, current) {
  if (!input.ConditionExpression) return true;
  return compile(input.ConditionExpression, input.ExpressionAttributeNames, input.ExpressionAttributeValues)(current ?? {});
}

/** One write, applied to the tables (or only checked, when `dry`). Returns the old item. */
function write(kind, input, dry = false) {
  const { rows, keys } = table(input.TableName);
  if (kind === 'Put') {
    const key = keyOf(input.Item, keys);
    checkKey(input.TableName, key);
    const at = rows.findIndex((r) => sameKey(r, key));
    const old = at >= 0 ? rows[at] : undefined;
    if (!condition(input, old)) throw new ConditionalCheckFailedException();
    if (!dry) { if (at >= 0) rows[at] = input.Item; else rows.push(input.Item); }
    return old;
  }
  checkKey(input.TableName, input.Key);
  const at = rows.findIndex((r) => sameKey(r, input.Key));
  const old = at >= 0 ? rows[at] : undefined;
  if (!condition(input, old)) throw new ConditionalCheckFailedException();
  if (dry || kind === 'ConditionCheck') return old;
  if (kind === 'Delete') { if (at >= 0) rows.splice(at, 1); return old; }
  const next = applyUpdate(old ?? { ...input.Key }, input.UpdateExpression, input.ExpressionAttributeNames, input.ExpressionAttributeValues);
  Object.assign(next, input.Key);
  if (at >= 0) rows[at] = next; else rows.push(next);
  return old;
}

const WRITES = ['PutItem', 'UpdateItem', 'DeleteItem', 'BatchWriteItem', 'TransactWriteItems'];
/** NH-356: the state-table keys a write touches. */
function keysTouched(op, input) {
  const one = (kind, i) => (kind === 'Put' ? i.Item : i.Key);
  if (op === 'TransactWriteItems') return input.TransactItems.map((t) => { const kind = Object.keys(t)[0]; return one(kind, t[kind]); });
  if (op === 'BatchWriteItem') return Object.values(input.RequestItems).flat().map((r) => r.PutRequest?.Item ?? r.DeleteRequest?.Key);
  if (op === 'PutItem') return [input.Item];
  return [input.Key];
}
const hit = (keys, key) => keys.some((k) => k && Object.entries(key).every(([n, v]) => JSON.stringify(k[n]) === JSON.stringify(v)));
/** NH-356: applies one change of world.offerAppears to the tables. */
function appear(h) {
  h.done = true;
  const name = h.table ?? 'talent-flow-state';
  const { rows, keys } = table(name);
  for (const r of h.put ?? []) {
    const at = rows.findIndex((x) => sameKey(x, keyOf(r, keys)));
    if (at >= 0) rows[at] = structuredClone(r); else rows.push(structuredClone(r));
  }
  // NH-421: rows that disappear (a drop is a delete done by someone else).
  for (const k of h.drop ?? []) {
    const at = rows.findIndex((x) => sameKey(x, k));
    if (at >= 0) rows.splice(at, 1);
  }
  for (const s of h.set ?? []) {
    const target = rows.find((x) => sameKey(x, s.key));
    if (!target) throw new Error('fake DynamoDB: offerAppears names a row that is not there');
    Object.assign(target, structuredClone(s.fields ?? {}));
    for (const n of s.remove ?? []) delete target[n];
  }
}
function beforeWrite(op, input) {
  if (!WRITES.includes(op)) return;
  const touched = keysTouched(op, input);
  for (const h of world.offerAppears ?? []) if (!h.done && h.before && hit(touched, h.before)) appear(h);
}
function afterRead(op, input) {
  if (op !== 'GetItem') return;
  for (const h of world.offerAppears ?? []) if (!h.done && h.after && hit([input.Key], h.after)) appear(h);
}

export async function answer(op, input) {
  const out = await answerOnce(op, input);
  afterRead(op, input);
  return out;
}

async function answerOnce(op, input) {
  const tableName = input.TableName ?? Object.keys(input.RequestItems ?? {}).join(',');
  calls.push({ service: 'dynamodb', op, table: tableName || undefined, input });
  failIfAsked('dynamodb', op);
  beforeWrite(op, input);
  if (op === 'Query') {
    if (input.IndexName && !INDEXES[input.IndexName]) throw new Error(`fake DynamoDB: no index ${input.IndexName}; query the table by its key`);
    const { rows } = table(input.TableName);
    const k = compile(input.KeyConditionExpression, input.ExpressionAttributeNames, input.ExpressionAttributeValues);
    // BE-17: an index holds only rows that carry its key attributes.
    const inIndex = input.IndexName ? rows.filter((r) => INDEXES[input.IndexName].every((a) => r[a] !== undefined)) : rows;
    let matched = inIndex.filter(k);
    // REC-02 (code added only): with world.queryPageSize set, a Query answers that many key matches a page and a LastEvaluatedKey, as
    // DynamoDB does when a page reaches 1 MB; the filter runs after the page is cut, so a page can hold fewer rows or none.
    let lastKey;
    if (world.queryPageSize && input.Limit === undefined) {
      let from = 0;
      if (input.ExclusiveStartKey) {
        from = matched.findIndex((r) => sameKey(r, input.ExclusiveStartKey)) + 1;
        if (from < 1) throw new Error('fake DynamoDB: ExclusiveStartKey is not a key this Query returned');
      }
      const page = matched.slice(from, from + world.queryPageSize);
      if (from + world.queryPageSize < matched.length) lastKey = keyOf(page[page.length - 1], [...table(input.TableName).keys, ...(input.IndexName ? INDEXES[input.IndexName] : [])]);
      matched = page;
    } else matched = matched.slice(0, input.Limit ?? Infinity);
    let items = filtered(input, matched);
    if (input.ProjectionExpression) {
      const names = input.ProjectionExpression.split(',').map((n) => n.trim()).map((n) => (n.startsWith('#') ? input.ExpressionAttributeNames?.[n] : n));
      items = items.map((item) => Object.fromEntries(Object.entries(item).filter(([key]) => names.includes(key))));
    }
    return { Items: items, Count: items.length, ScannedCount: matched.length, ...(lastKey ? { LastEvaluatedKey: lastKey } : {}) };
  }
  if (op === 'GetItem') {
    const { rows } = table(input.TableName);
    checkKey(input.TableName, input.Key);
    const item = rows.find((r) => sameKey(r, input.Key));
    if (!item) return {};
    // NH-356: a copy, so a change applied after this read cannot reach the answer already given.
    if (!input.ProjectionExpression) return { Item: structuredClone(item) };
    const names = input.ProjectionExpression.split(',').map((n) => n.trim()).map((n) => (n.startsWith('#') ? input.ExpressionAttributeNames?.[n] : n));
    return { Item: Object.fromEntries(Object.entries(item).filter(([k]) => names.includes(k))) };
  }
  if (op === 'Scan') {
    if (input.IndexName) throw new Error(`fake DynamoDB: no index ${input.IndexName}`);
    const { rows: all, keys } = table(input.TableName);
    const rows = input.TotalSegments ? all.filter((_r, i) => i % input.TotalSegments === (input.Segment ?? 0)) : all;
    let from = 0;
    if (input.ExclusiveStartKey) {
      const at = rows.findIndex((r) => sameKey(r, input.ExclusiveStartKey));
      if (at < 0) throw new Error('fake DynamoDB: ExclusiveStartKey is not a key of this table');
      from = at + 1;
    }
    const size = Math.max(1, Math.min(input.Limit ?? Infinity, world.pageSize ?? Infinity));
    const page = rows.slice(from, from + size);
    const items = filtered(input, page);
    const out = { Items: items, Count: items.length, ScannedCount: page.length };
    if (from + size < rows.length && page.length) out.LastEvaluatedKey = keyOf(page[page.length - 1], keys);
    return out;
  }
  if (op === 'BatchGetItem') {
    const Responses = {};
    for (const [name, req] of Object.entries(input.RequestItems)) {
      if (req.Keys.length > 100) throw new Error('fake DynamoDB: BatchGetItem takes at most 100 keys');
      const { rows } = table(name);
      Responses[name] = req.Keys.map((key) => rows.find((r) => sameKey(r, key))).filter(Boolean);
    }
    return { Responses, UnprocessedKeys: {} };
  }
  if (op === 'PutItem' || op === 'UpdateItem' || op === 'DeleteItem') {
    // TEN-03: world.flipOnUpdate = { table, set } changes the target row (e.g. to another company) just before the
    // first update of that table, as if it changed between the route's read and its write.
    const flip = world.flipOnUpdate;
    if (op === 'UpdateItem' && flip && flip.table === input.TableName && !flip.done) {
      const target = table(input.TableName).rows.find((r) => sameKey(r, input.Key));
      if (target) Object.assign(target, flip.set);
      flip.done = true;
    }
    const kind = { PutItem: 'Put', UpdateItem: 'Update', DeleteItem: 'Delete' }[op];
    const old = write(kind, input);
    const out = {};
    if (input.ReturnValues === 'ALL_OLD' && old) out.Attributes = old;
    if (input.ReturnValues === 'ALL_NEW' && kind === 'Update') out.Attributes = table(input.TableName).rows.find((r) => sameKey(r, input.Key));
    return out;
  }
  if (op === 'BatchWriteItem') {
    for (const [TableName, reqs] of Object.entries(input.RequestItems)) {
      for (const r of reqs) {
        if (r.PutRequest) write('Put', { TableName, Item: r.PutRequest.Item });
        if (r.DeleteRequest) write('Delete', { TableName, Key: r.DeleteRequest.Key });
      }
    }
    return { UnprocessedItems: {} };
  }
  if (op === 'TransactWriteItems') {
    const steps = input.TransactItems.map((t) => {
      const kind = Object.keys(t)[0];
      return [kind, t[kind]];
    });
    // NH-356: a forced cancel of one shape (AC-11).
    const forced = world.cancelTx;
    if (forced && !forced.done && hit(keysTouched(op, input), forced.touches)) {
      forced.done = true;
      const e = new TransactionCanceledException({ message: forced.message ?? 'Transaction cancelled' });
      if (Array.isArray(forced.reasons)) e.CancellationReasons = forced.reasons.map((Code) => ({ Code }));
      throw e;
    }
    // NH-356: every item is checked, and each gets its own reason, in item order.
    const codes = steps.map(([kind, i]) => {
      try { write(kind, i, true); return 'None'; } catch (e) {
        if (e.name === 'ConditionalCheckFailedException') return 'ConditionalCheckFailed';
        throw e;
      }
    });
    if (codes.includes('ConditionalCheckFailed')) {
      const e = new TransactionCanceledException({ message: `Transaction cancelled, please refer cancellation reasons for specific reasons [${codes.join(', ')}]` });
      e.CancellationReasons = codes.map((Code) => (Code === 'None' ? { Code } : { Code, Message: 'The conditional request failed' }));
      throw e;
    }
    for (const [kind, i] of steps) write(kind, i);
    return {};
  }
  throw new Error(`fake DynamoDB: ${op} is not supported`);
}

async function* pages(client, Cmd, input) {
  let key = input.ExclusiveStartKey;
  do {
    const out = await client.send(new Cmd({ ...input, ExclusiveStartKey: key }));
    yield out;
    key = out.LastEvaluatedKey;
  } while (key);
}
export function paginateScan(config, input) { return pages(config.client, ScanCommand, input); }
export function paginateQuery(config, input) { return pages(config.client, QueryCommand, input); }

export class DynamoDBClient {
  constructor() { this.config = {}; this.middlewareStack = { add() {}, use() {} }; }
  async send(cmd) { return answer(cmd.op, cmd.input); }
  destroy() {}
}
export { marshall, unmarshall, world };
