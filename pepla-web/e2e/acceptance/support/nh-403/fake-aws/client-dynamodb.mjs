// NH-403: copied from ../../nh-396/fake-aws (code added only, marked "NH-403").
// NH-396: copied from ../../nh-396-cap/fake-aws (code added only where marked "NH-396").
// NH-396-cap: copied from ../../nh-394/fake-aws (code added only, marked "NH-396-cap": the call's input goes to failIfAsked).
// NH-394: copied from ../../nh-374/fake-aws unchanged.
// NH-374: copied from ../../nh-376/fake-aws (code added only, marked "NH-374").
// NH-376: copied from ../../nh-395/fake-aws (code added only, marked "NH-376").
// NH-395: copied from ../../nh-373/fake-aws unchanged.
// NH-373: copied from ../../nh-372/fake-aws (code added only, marked "NH-373": the open_requests index answers its keys and the
// attributes infra/core-people.tf projects into it (INCLUDE), nothing else; a Query with a Limit pages with a LastEvaluatedKey).
// NH-372: copied from ../../nh-370/fake-aws (code added only, marked "NH-372").
// NH-369: copied from ../../nh-367/fake-aws (code added only, marked "NH-369" below: an index with a sort key answers in that key's
// order, world.queryPageBytes cuts a Query page at that many bytes of index items, world.indexPlant adds rows to an index's answer,
// world.ignoreProjection answers whole rows whatever the ProjectionExpression says).
// NH-367: copied from ../../rec-06.1/fake-aws (code added only, marked "NH-367" below).
// REC-06.1: copied from ../../rec-06/fake-aws (code added only: world.cancelTransactItem, world.cancelUnreadable,
// world.staleIndex, world.landBeforeOp and world.failUpdate, each marked "REC-06.1" below).
// REC-06: copied from ../../rec-05/fake-aws (code added only: world.failTransactItem, world.landBeforeTransact and the
// cancellation reasons on a cancelled transaction, below).
// REC-05: copied from ../../rec-14/fake-aws (code added only: world.denyReads and world.raceBeforeWrite, below).
// REC-14: copied from ../../rec-04/fake-aws (code added only: world.clashBeforeTransact, below).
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
export class TransactionCanceledException extends Error { constructor(o = {}) { super(o.message ?? 'Transaction cancelled'); this.name = 'TransactionCanceledException'; if (o.CancellationReasons) this.CancellationReasons = o.CancellationReasons; } }

// NH-369 (code added only): an item's size as DynamoDB counts it: every attribute name plus its value (strings in UTF-8 bytes,
// numbers about one byte a digit pair plus one, maps and lists their parts plus 3 bytes, booleans and nulls 1 byte).
function valueBytes(v) {
  if (v.S !== undefined) return Buffer.byteLength(v.S, 'utf8');
  if (v.N !== undefined) return Math.ceil(String(v.N).replace(/[^0-9]/g, '').length / 2) + 1;
  if (v.M !== undefined) return 3 + Object.entries(v.M).reduce((n, [k, x]) => n + Buffer.byteLength(k, 'utf8') + valueBytes(x) + 1, 0);
  if (v.L !== undefined) return 3 + v.L.reduce((n, x) => n + valueBytes(x) + 1, 0);
  if (v.SS !== undefined) return v.SS.reduce((n, x) => n + Buffer.byteLength(x, 'utf8'), 0);
  return 1;
}
export const itemBytes = (row) => Object.entries(row).reduce((n, [k, v]) => n + Buffer.byteLength(k, 'utf8') + valueBytes(v), 0);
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

export async function answer(op, input) {
  const tableName = input.TableName ?? Object.keys(input.RequestItems ?? {}).join(',');
  calls.push({ service: 'dynamodb', op, table: tableName || undefined, input });
  failIfAsked('dynamodb', op, input); // NH-396-cap: input added
  await slowRead(op, input); // NH-403
  failCardRead(op, input); // NH-403
  denyRead(op, input);
  raceBefore(op, input);
  landBeforeOp(op, input);
  failUpdate(op, input);
  if (op === 'Query') {
    // NH-374 (code added only): world.failIndex = 'name' makes every Query on that index throw (recorded first); world.failTableQueriesAfter = n lets the
    // first n Queries of the table itself through and fails the later ones (a reader that looks up a request first, then reads more).
    if (world.failIndex && input.IndexName === world.failIndex) { const e = new Error('fake DynamoDB: the index is not answering'); e.name = 'InternalServerError'; throw e; }
    if (world.failTableQueriesAfter !== undefined && !input.IndexName) {
      world.tableQueries = (world.tableQueries ?? 0) + 1;
      if (world.tableQueries > world.failTableQueriesAfter) { const e = new Error('fake DynamoDB: the table is not answering'); e.name = 'InternalServerError'; throw e; }
    }
    if (input.IndexName && !INDEXES[input.IndexName]) throw new Error(`fake DynamoDB: no index ${input.IndexName}; query the table by its key`);
    const { rows } = table(input.TableName);
    const k = compile(input.KeyConditionExpression, input.ExpressionAttributeNames, input.ExpressionAttributeValues);
    // BE-17: an index holds only rows that carry its key attributes.
    const inIndex = input.IndexName ? rows.filter((r) => INDEXES[input.IndexName].every((a) => r[a] !== undefined)) : rows;
    let matched = inIndex.filter(k);
    // NH-370 (code added only): a Query on the table itself answers in sort key order (byte order), as DynamoDB does.
    if (!input.IndexName) {
      const sk = table(input.TableName).keys[1];
      if (sk) matched = matched.map((r, i) => ({ r, i })).sort((a, b) => Buffer.compare(Buffer.from(String(a.r[sk]?.S ?? ''), 'utf8'), Buffer.from(String(b.r[sk]?.S ?? ''), 'utf8')) || a.i - b.i).map((x) => x.r);
      if (input.ScanIndexForward === false) matched.reverse();
    }
    // NH-369 (code added only): an index with a sort key (world.indexes name -> [hash, range]) answers in the sort key's order, as
    // DynamoDB does (byte order of the string; ScanIndexForward false turns it round). Ties keep the table's order.
    const sortAttr = input.IndexName ? INDEXES[input.IndexName]?.[1] : undefined;
    if (sortAttr) {
      const sv = (r) => Buffer.from(String(r[sortAttr]?.S ?? r[sortAttr]?.N ?? ''), 'utf8');
      matched = matched.map((r, i) => ({ r, i })).sort((a, b) => Buffer.compare(sv(a.r), sv(b.r)) || a.i - b.i).map((x) => x.r);
      if (input.ScanIndexForward === false) matched.reverse();
    }
    // NH-369 (code added only): world.indexPlant = { index, rows } adds those rows to the first page of every Query on that index,
    // whatever its key condition (a stand-in that answers wrongly), so a test can see whether the reader checks each row itself.
    if (world.indexPlant && input.IndexName === world.indexPlant.index && !input.ExclusiveStartKey) matched = [...world.indexPlant.rows, ...matched];
    // REC-06.1 (code added only): world.staleIndex = { index, hide: [{ attr: AttributeValue }] } leaves the rows that match any `hide`
    // entry out of that index's answers, as a global index that has not caught up with a write yet (its reads are eventually
    // consistent). The table itself still holds them.
    const stale = world.staleIndex;
    if (stale && input.IndexName === stale.index) matched = matched.filter((r) => !(stale.hide ?? []).some((h) => Object.entries(h).every(([a, v]) => JSON.stringify(r[a]) === JSON.stringify(v))));
    // REC-02 (code added only): with world.queryPageSize set, a Query answers that many key matches a page and a LastEvaluatedKey, as
    // DynamoDB does when a page reaches 1 MB; the filter runs after the page is cut, so a page can hold fewer rows or none.
    let lastKey;
    // NH-369 (code added only): with world.queryPageBytes set, a page holds rows until the next would take it past that many bytes
    // (DynamoDB's 1 MB, counted the way DynamoDB counts an item: each attribute name plus its value), then answers a LastEvaluatedKey.
    if (world.queryPageBytes && input.Limit === undefined) {
      let from = 0;
      if (input.ExclusiveStartKey) {
        from = matched.findIndex((r) => sameKey(r, input.ExclusiveStartKey)) + 1;
        if (from < 1) throw new Error('fake DynamoDB: ExclusiveStartKey is not a key this Query returned');
      }
      let to = from; let bytes = 0;
      while (to < matched.length && (to === from || bytes + itemBytes(matched[to]) <= world.queryPageBytes)) { bytes += itemBytes(matched[to]); to++; }
      const page = matched.slice(from, to);
      if (to < matched.length) lastKey = keyOf(page[page.length - 1], [...table(input.TableName).keys, ...(input.IndexName ? INDEXES[input.IndexName] : [])]);
      matched = page;
    } else if (world.queryPageSize && input.Limit === undefined) {
      let from = 0;
      if (input.ExclusiveStartKey) {
        from = matched.findIndex((r) => sameKey(r, input.ExclusiveStartKey)) + 1;
        if (from < 1) throw new Error('fake DynamoDB: ExclusiveStartKey is not a key this Query returned');
      }
      const page = matched.slice(from, from + world.queryPageSize);
      if (from + world.queryPageSize < matched.length) lastKey = keyOf(page[page.length - 1], [...table(input.TableName).keys, ...(input.IndexName ? INDEXES[input.IndexName] : [])]);
      matched = page;
    } else if (input.Limit !== undefined || input.ExclusiveStartKey) {
      // NH-373 (code added only): a Limit answers that many key matches and a LastEvaluatedKey when more remain, and an
      // ExclusiveStartKey starts after that key, as DynamoDB does (the filter runs after the page is cut).
      let from = 0;
      if (input.ExclusiveStartKey) {
        from = matched.findIndex((r) => sameKey(r, input.ExclusiveStartKey)) + 1;
        if (from < 1) throw new Error('fake DynamoDB: ExclusiveStartKey is not a key this Query returned');
      }
      const size = input.Limit ?? Infinity;
      const page = matched.slice(from, from + size);
      if (from + size < matched.length) lastKey = keyOf(page[page.length - 1], [...table(input.TableName).keys, ...(input.IndexName ? INDEXES[input.IndexName] : [])]);
      matched = page;
    }
    let items = filtered(input, matched);
    if (input.ProjectionExpression && !world.ignoreProjection) items = items.map((item) => project(item, input));
    // NH-372 (code added only): by_signin is KEYS_ONLY (infra/core-people.tf): it answers the table's keys and its own, nothing else.
    if (input.IndexName === 'by_signin') items = items.map((item) => Object.fromEntries(Object.entries(item).filter(([a]) => ['pk', 'sk', 'user_sub', 'tenant_id'].includes(a))));
    // NH-374 (code added only): bank_account is KEYS_ONLY (infra/core-people.tf): the table's keys and its own, nothing else.
    if (input.IndexName === 'bank_account') items = items.map((item) => Object.fromEntries(Object.entries(item).filter(([a]) => ['pk', 'sk', 'tenant_id', 'bank_hash'].includes(a))));
    // NH-373 (code added only): open_requests is INCLUDE (kind, person_id, request_id, request_type, display_name, created_at).
    if (input.IndexName === 'open_requests') items = items.map((item) => Object.fromEntries(Object.entries(item).filter(([a]) => ['pk', 'sk', 'tenant_id', 'req_open', 'kind', 'person_id', 'request_id', 'request_type', 'display_name', 'created_at'].includes(a))));
    return { Items: items, Count: items.length, ScannedCount: matched.length, ...(lastKey ? { LastEvaluatedKey: lastKey } : {}) };
  }
  if (op === 'GetItem') {
    const { rows } = table(input.TableName);
    checkKey(input.TableName, input.Key);
    const item = rows.find((r) => sameKey(r, input.Key));
    if (!item) return {};
    if (!input.ProjectionExpression) return { Item: item };
    return { Item: project(item, input) };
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
    // NH-403 (code added only): a Scan honours its ProjectionExpression too.
    const out = { Items: input.ProjectionExpression ? items.map((item) => project(item, input)) : items, Count: items.length, ScannedCount: page.length };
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
    // NH-367 (code added only): DynamoDB refuses, before any condition is read, a transaction of more than 100 items or one that names
    // the same item (table and key) twice: ValidationException, nothing written.
    if (steps.length > 100) throw awsError('ValidationException', 'Member must have length less than or equal to 100');
    const seenItems = new Set();
    for (const [, i] of steps) {
      const keys = KEYS[i.TableName];
      const key = keys ? JSON.stringify(keys.map((k) => (i.Key ?? i.Item ?? {})[k])) : '';
      const id = `${i.TableName}|${key}`;
      if (seenItems.has(id)) throw awsError('ValidationException', 'Transaction request cannot include multiple operations on one item');
      seenItems.add(id);
    }
    // REC-14 (code added only): world.clashBeforeTransact = { table, key, times, add: [department map, ...] } makes another person
    // change the row at `key` just before each of the first `times` transactions that touch it: its version goes up by one and one
    // department is added to its list, as if an Admin saved in between this caller's read and its write.
    const clash = world.clashBeforeTransact;
    if (clash && (clash.done ?? 0) < clash.times && steps.some(([, i]) => i.TableName === clash.table && sameKey(i.Key ?? i.Item ?? {}, clash.key))) {
      const target = table(clash.table).rows.find((r) => sameKey(r, clash.key));
      if (target) {
        target.version = { N: String(Number(target.version?.N ?? 0) + 1) };
        const extra = clash.add?.[clash.done ?? 0];
        if (extra) target.departments = { L: [...(target.departments?.L ?? []), extra] };
      }
      clash.done = (clash.done ?? 0) + 1;
    }
    // REC-06 (code added only): world.landBeforeTransact = { tables: { name: rows } } lets another request's whole write land just
    // before this caller's first transaction: each named table's rows are replaced by the given rows (once). The caller read the
    // world as it was; its conditions now meet the other request's rows, as two calls at once would in DynamoDB.
    const land = world.landBeforeTransact;
    if (land && !land.done) {
      for (const [name, rows] of Object.entries(land.tables ?? {})) world.tables[name] = structuredClone(rows);
      land.done = true;
    }
    // REC-06.1 (code added only): world.cancelTransactItem = { index, code, times? } cancels the transaction at that item with that
    // reason code (for example 'TransactionConflict', which DynamoDB gives when another transaction is writing the same item at the
    // same instant), for the first `times` transactions (default 1) that have such an item. Nothing of the transaction is written.
    const cancel = world.cancelTransactItem;
    if (cancel && (cancel.done ?? 0) < (cancel.times ?? 1) && steps.length > cancel.index) {
      cancel.done = (cancel.done ?? 0) + 1;
      const reasons = steps.map((_s, n) => ({ Code: n === cancel.index ? cancel.code : 'None' }));
      throw new TransactionCanceledException({ message: `Transaction cancelled, please refer cancellation reasons for specific reasons [${reasons.map((r) => r.Code).join(', ')}]`, CancellationReasons: reasons });
    }
    // REC-06.1 (code added only): world.cancelUnreadable = { reasons?, times? } cancels the transaction with reasons the caller cannot
    // read by position: no CancellationReasons at all and a message with no list (reasons absent), or the given list of codes (for
    // example one too short). Nothing of the transaction is written.
    const unreadable = world.cancelUnreadable;
    if (unreadable && (unreadable.done ?? 0) < (unreadable.times ?? 1)) {
      unreadable.done = (unreadable.done ?? 0) + 1;
      throw new TransactionCanceledException(unreadable.reasons
        ? { message: 'Transaction cancelled', CancellationReasons: unreadable.reasons.map((Code) => ({ Code })) }
        : { message: 'Transaction cancelled' });
    }
    // REC-06 (code added only): world.failTransactItem = { index, times? } cancels the transaction at that item (0 = the first), as
    // DynamoDB does when that item's condition fails, for the first `times` transactions (default 1) that have such an item. Nothing
    // of the transaction is written. The reasons list names the item, the others are None.
    const inject = world.failTransactItem;
    if (inject && (inject.done ?? 0) < (inject.times ?? 1) && steps.length > inject.index) {
      inject.done = (inject.done ?? 0) + 1;
      const reasons = steps.map((_s, n) => ({ Code: n === inject.index ? 'ConditionalCheckFailed' : 'None' }));
      throw new TransactionCanceledException({ message: `Transaction cancelled, please refer cancellation reasons for specific reasons [${reasons.map((r) => r.Code).join(', ')}]`, CancellationReasons: reasons });
    }
    const reasons = [];
    for (const [kind, i] of steps) {
      try { write(kind, i, true); reasons.push({ Code: 'None' }); } catch (e) {
        if (e.name !== 'ConditionalCheckFailedException') throw e;
        reasons.push({ Code: 'ConditionalCheckFailed' });
      }
    }
    if (reasons.some((r) => r.Code !== 'None')) {
      throw new TransactionCanceledException({ message: `Transaction cancelled, please refer cancellation reasons for specific reasons [${reasons.map((r) => r.Code).join(', ')}]`, CancellationReasons: reasons });
    }
    for (const [kind, i] of steps) write(kind, i);
    return {};
  }
  throw new Error(`fake DynamoDB: ${op} is not supported`);
}

// REC-05 (code added only): world.denyReads = [{ table, pk?, sk? }] refuses, with AccessDeniedException as IAM does, every read
// (GetItem, BatchGetItem, Query, Scan) of that table that would touch a row whose pk/PK starts with `pk` and whose sk/SK starts with
// `sk` (a missing prefix matches every row). A test uses it to prove a caller's answer is built without reading the candidate, the
// role or the people.
const strOf = (v) => (v && typeof v === 'object' ? v.S ?? v.N ?? '' : '');
function rowMatches(rule, row) {
  const pk = strOf(row.PK ?? row.pk);
  const sk = strOf(row.SK ?? row.sk);
  return (rule.pk === undefined || pk.startsWith(rule.pk)) && (rule.sk === undefined || sk.startsWith(rule.sk));
}
function denyRead(op, input) {
  const rules = world.denyReads;
  if (!Array.isArray(rules) || !/^(GetItem|BatchGetItem|Query|Scan)$/.test(op)) return;
  const refuse = (name) => { throw awsError('AccessDeniedException', `fake DynamoDB: this caller may not read ${name}`); };
  for (const rule of rules) {
    if (op === 'BatchGetItem') {
      const req = input.RequestItems?.[rule.table];
      if (req && (req.Keys ?? []).some((k) => rowMatches(rule, k))) refuse(rule.table);
      continue;
    }
    if (input.TableName !== rule.table) continue;
    if (op === 'GetItem') { if (rowMatches(rule, input.Key ?? {})) refuse(rule.table); continue; }
    if ((world.tables[rule.table] ?? []).some((r) => rowMatches(rule, r))) {
      // A Query or Scan is refused when any row it could read matches (the key condition is checked first for a Query).
      if (op === 'Query') {
        const k = compile(input.KeyConditionExpression, input.ExpressionAttributeNames, input.ExpressionAttributeValues);
        const idx = input.IndexName ? INDEXES[input.IndexName] : undefined;
        const rows = (world.tables[rule.table] ?? []).filter((r) => (!idx || idx.every((a) => r[a] !== undefined)) && k(r));
        if (rows.some((r) => rowMatches(rule, r))) refuse(rule.table);
      } else refuse(rule.table);
    }
  }
}
// REC-05 (code added only): world.raceBeforeWrite = { table, match: { attr: AttributeValue }, replace: Row } makes another request win
// between this caller's read and its write: just before the first write of any kind to that table, the row that matches `match` is
// replaced by `replace` (once). A write whose condition still names what the caller read then fails, as it would in DynamoDB.
function raceBefore(op, input) {
  const race = world.raceBeforeWrite;
  if (!race || race.done || !/^(PutItem|UpdateItem|DeleteItem|BatchWriteItem|TransactWriteItems)$/.test(op)) return;
  const touches = op === 'TransactWriteItems'
    ? (input.TransactItems ?? []).some((t) => Object.values(t)[0]?.TableName === race.table)
    : op === 'BatchWriteItem' ? Boolean(input.RequestItems?.[race.table]) : input.TableName === race.table;
  if (!touches) return;
  // NH-396 (code added only): with `beforeKey`, the other request lands just before this caller's first write to the row whose pk is
  // `beforeKey` (so a count read earlier and then written without a condition is caught, whatever the order of the caller's writes).
  if (race.beforeKey !== undefined) {
    const pks = op === 'TransactWriteItems'
      ? (input.TransactItems ?? []).map((t) => Object.values(t)[0]).map((x) => x?.Key?.pk?.S ?? x?.Item?.pk?.S)
      : [input.Key?.pk?.S ?? input.Item?.pk?.S];
    if (!pks.includes(race.beforeKey)) return;
  }
  const rows = table(race.table).rows;
  const at = rows.findIndex((r) => Object.entries(race.match).every(([k, v]) => JSON.stringify(r[k]) === JSON.stringify(v)));
  if (at >= 0) rows[at] = structuredClone(race.replace);
  race.done = true;
}

// REC-06.1 (code added only): world.landBeforeOp = { op, table?, nth?, tables } lets another request's whole write land just before
// this caller's nth call (default the first) of `op` (on `table`, when given): each named table's rows are replaced by the given rows
// (once). It is landBeforeTransact for any call, so a test can stop a run between two of its own writes (between the accept's
// transaction and its next update, say) and let another call's finished writes in there.
function landBeforeOp(op, input) {
  const land = world.landBeforeOp;
  if (!land || land.done || land.op !== op) return;
  if (land.table && input.TableName !== land.table) return;
  land.seen = (land.seen ?? 0) + 1;
  if (land.seen !== (land.nth ?? 1)) return;
  for (const [name, rows] of Object.entries(land.tables ?? {})) world.tables[name] = structuredClone(rows);
  land.done = true;
}
// REC-06.1 (code added only): world.failUpdate = [{ sets?, removes?, name?, times? }] makes an UpdateItem fail (after it is recorded,
// before it changes anything) when its UpdateExpression, with #names put back, SETs a path ending in `sets` or REMOVEs a path ending
// in `removes`; at most `times` such calls fail (default every one). The error is `name` (default InternalServerError), as a
// throttled or failed write would be.
function updatePaths(input) {
  const names = input.ExpressionAttributeNames ?? {};
  const text = String(input.UpdateExpression ?? '').replace(/#[A-Za-z0-9_]+/g, (m) => names[m] ?? m);
  const out = { set: [], remove: [] };
  for (const part of text.split(/\b(?=SET\b|REMOVE\b|ADD\b|DELETE\b)/)) {
    const m = /^(SET|REMOVE|ADD|DELETE)\s+([\s\S]*)$/.exec(part.trim());
    if (!m) continue;
    for (const clause of m[2].split(',')) {
      const path = clause.split('=')[0].trim();
      if (m[1] === 'SET') out.set.push(path);
      if (m[1] === 'REMOVE') out.remove.push(path);
    }
  }
  return out;
}
const endsWith = (path, name) => path === name || path.endsWith(`.${name}`);
function failUpdate(op, input) {
  if (op !== 'UpdateItem' || !Array.isArray(world.failUpdate)) return;
  const paths = updatePaths(input);
  for (const rule of world.failUpdate) {
    const hit = (rule.sets && paths.set.some((p) => endsWith(p, rule.sets))) || (rule.removes && paths.remove.some((p) => endsWith(p, rule.removes)));
    if (!hit || (rule.times !== undefined && (rule.done ?? 0) >= rule.times)) continue;
    rule.done = (rule.done ?? 0) + 1;
    throw awsError(rule.name ?? 'InternalServerError', 'fake DynamoDB: this update failed');
  }
}

// NH-403 (code added only): world.slowReads = { table, ms } makes every read of that table answer after that many milliseconds of real time.
async function slowRead(op, input) {
  const s = world.slowReads;
  if (s && /^(GetItem|BatchGetItem|Query|Scan)$/.test(op) && (input.TableName ?? Object.keys(input.RequestItems ?? {})[0]) === s.table) await new Promise((done) => setTimeout(done, s.ms));
}
// NH-403 (code added only): world.failCardRead = { pk, from } makes the from-th and every later read of that company's card (pk TENANT#<id>,
// sk PROFILE, by GetItem, BatchGetItem or Query) fail after it is recorded, so the read that asks which modules are on can work and the
// read of the name fail. A read that could return the card counts, whatever attributes it asks for.
function failCardRead(op, input) {
  const f = world.failCardRead;
  if (!f) return;
  const isCard = (k) => k?.pk?.S === f.pk && k?.sk?.S === 'PROFILE';
  const values = Object.values(input.ExpressionAttributeValues ?? {}).map((v) => v?.S);
  const hit = op === 'GetItem' ? isCard(input.Key)
    : op === 'BatchGetItem' ? Object.values(input.RequestItems ?? {}).some((r) => (r.Keys ?? []).some(isCard))
      : op === 'Query' && !input.IndexName && values.includes(f.pk) && (values.length === 1 || values.includes('PROFILE'));
  if (!hit) return;
  f.seen = (f.seen ?? 0) + 1;
  if (f.seen >= f.from) { const e = new Error('fake DynamoDB: the company card is not answering'); e.name = 'InternalServerError'; throw e; }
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

// NH-370 (code added only): a projection that follows dotted paths. "a" keeps the attribute a; "a.b" keeps only b inside the map a
// (and keeps nothing of a when it has no b); each part may be a #name alias.
function project(item, input) {
  const paths = input.ProjectionExpression.split(',').map((p) => p.trim()).map((p) => p.split('.').map((seg) => (seg.startsWith('#') ? input.ExpressionAttributeNames?.[seg] : seg)));
  const out = {};
  for (const path of paths) {
    const [head, ...rest] = path;
    if (item[head] === undefined) continue;
    if (!rest.length) { out[head] = item[head]; continue; }
    let src = item[head]; let dst = out[head];
    if (!src.M) continue;
    if (!dst) dst = out[head] = { M: {} };
    let from = src.M; let to = dst.M;
    for (let i = 0; i < rest.length; i++) {
      const seg = rest[i];
      if (from[seg] === undefined) { if (i === 0 && !Object.keys(to).length && !paths.some((q) => q[0] === head && q.length === 1)) delete out[head]; break; }
      if (i === rest.length - 1) to[seg] = from[seg];
      else if (from[seg].M) { to[seg] ??= { M: {} }; from = from[seg].M; to = to[seg].M; } else break;
    }
  }
  return out;
}
