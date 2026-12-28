// NH-487: REC-06's stand-in for DynamoDB (not changed) with what this card needs around each call. Test support only; nothing reaches AWS.
//   - A write refused by its condition carries the row that is there (`Item` on the error), only when it asks for it with
//     ReturnValuesOnConditionCheckFailure: 'ALL_OLD', as DynamoDB does.
//   - Child lock nh-487.2 (NH-490, code added only): the same for each item of a refused transaction: its reason carries the row that is there
//     (`CancellationReasons[n].Item`), only for an item that asks for it with ReturnValuesOnConditionCheckFailure: 'ALL_OLD', as DynamoDB does.
//   - world.trouble = [{ what, op?, table, nth? }] makes one thing go wrong at the nth matching call (1 = the first), once:
//       'fails'       the call is not carried out and throws (the database is down)
//       'answer lost' the call is carried out, then throws (the caller cannot know it worked)
//       'finds nothing' a look-up answers with no rows (the index has not caught up yet)
//       'sent twice'  the call is carried out twice and the second answer is given (the AWS client sends a write again)
//       'cut before' / 'cut after'  the program is stopped just before / just after the call: no answer, no clean-up
//     `op` is a list of operation names; left out, it is every write.
export * from '../rec-06/fake-aws/client-dynamodb.mjs';
import { DynamoDBClient as Base } from '../rec-06/fake-aws/client-dynamodb.mjs';
import { KEYS, awsError, world } from '../rec-06/fake-aws/world.mjs';

const WRITES = ['PutItem', 'UpdateItem', 'DeleteItem', 'BatchWriteItem', 'TransactWriteItems'];
const tablesOf = (i) => (i.TableName ? [i.TableName] : i.TransactItems ? i.TransactItems.map((t) => Object.values(t)[0].TableName) : Object.keys(i.RequestItems ?? {}));

function troubleAt(cmd) {
  let hit;
  for (const t of world.trouble ?? []) {
    if (!(t.op ?? WRITES).includes(cmd.op) || !tablesOf(cmd.input).includes(t.table)) continue;
    t.seen = (t.seen ?? 0) + 1;
    if (t.seen === (t.nth ?? 1)) { t.done = true; hit = t.what; }
  }
  return hit;
}
const down = () => Object.assign(awsError('InternalServerError', 'down'), { $fault: 'server', $metadata: { httpStatusCode: 500 } });

function rowThere(input) {
  const key = input.Key ?? input.Item;
  return (world.tables[input.TableName] ?? []).find((r) => KEYS[input.TableName].every((k) => JSON.stringify(r[k]) === JSON.stringify(key[k])));
}

export class DynamoDBClient extends Base {
  async #once(cmd) {
    try {
      return await super.send(cmd);
    } catch (e) {
      if (e?.name === 'ConditionalCheckFailedException' && cmd.input.ReturnValuesOnConditionCheckFailure === 'ALL_OLD') {
        const old = rowThere(cmd.input);
        if (old) e.Item = structuredClone(old);
      }
      if (e?.name === 'TransactionCanceledException' && cmd.op === 'TransactWriteItems') {
        (e.CancellationReasons ?? []).forEach((reason, n) => {
          const item = Object.values(cmd.input.TransactItems?.[n] ?? {})[0];
          const old = reason?.Code === 'ConditionalCheckFailed' && item?.ReturnValuesOnConditionCheckFailure === 'ALL_OLD' ? rowThere(item) : undefined;
          if (old) reason.Item = structuredClone(old);
        });
      }
      throw e;
    }
  }
  async send(cmd) {
    const what = troubleAt(cmd);
    if (what === 'fails') throw down();
    if (what === 'finds nothing') return { Items: [], Count: 0, ScannedCount: 0 };
    if (what === 'cut before') globalThis.nh487CutOff();
    if (what === 'sent twice') await this.#once(cmd);
    const out = await this.#once(cmd);
    if (what === 'cut after') globalThis.nh487CutOff();
    if (what === 'answer lost') throw down();
    return out;
  }
}
