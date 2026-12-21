// NH-431 (spec section 6, AC-9 (b) and (c)): NH-394's fake DynamoDB client, unchanged, with a refusal plan by transaction number.
// world.refusePlan = [{ index, code }, ...]: before the nth TransactWriteItems the nth entry (if any) is handed to the fake's own
// refusal, once: code 'ConditionalCheckFailed' as world.failTransactItem { index }, any other code (for example 'TransactionConflict') as
// world.cancelTransactItem { index, code }. A missing or null entry lets that transaction run as the fake runs it. The fake records the
// call and throws its own TransactionCanceledException with one reason per item, so the handler meets exactly what it meets today.
// With no plan in the world this file only passes every call on. It holds no handler logic.
import * as fake from '../nh-394/fake-aws/client-dynamodb.mjs';
export * from '../nh-394/fake-aws/client-dynamodb.mjs';

const { world } = fake;
let transactions = 0;

export class DynamoDBClient extends fake.DynamoDBClient {
  async send(cmd) {
    if (cmd?.op === 'TransactWriteItems' && Array.isArray(world.refusePlan)) {
      const step = world.refusePlan[transactions];
      transactions += 1;
      delete world.failTransactItem;
      delete world.cancelTransactItem;
      if (step && step.code === 'ConditionalCheckFailed') world.failTransactItem = { index: step.index, times: 1 };
      else if (step) world.cancelTransactItem = { index: step.index, code: step.code, times: 1 };
    }
    return super.send(cmd);
  }
}
