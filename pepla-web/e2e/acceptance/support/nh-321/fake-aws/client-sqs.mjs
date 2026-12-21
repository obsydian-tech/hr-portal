// NH-321: copied from ../../rec-08/fake-aws unchanged.
// TEN-03: new. SQS that records every message sent (service 'sqs'). Nothing is delivered.
// REC-08: world.fail { service: 'sqs' } makes a send fail after it is recorded.
import { calls, failIfAsked } from './world.mjs';
export class SendMessageCommand { constructor(input) { this.input = input; } }
export class SQSClient {
  constructor() { this.config = {}; }
  async send(cmd) {
    let body = cmd.input?.MessageBody;
    try { body = JSON.parse(body); } catch { /* keep text */ }
    calls.push({ service: 'sqs', op: 'SendMessage', queue: cmd.input?.QueueUrl, body, groupId: cmd.input?.MessageGroupId, dedupId: cmd.input?.MessageDeduplicationId });
    failIfAsked('sqs', 'SendMessage');
    return { MessageId: 'ten03-message' };
  }
  destroy() {}
}
