// NH-441: copied from ../../nh-396/fake-aws (code added only where marked "NH-441").
// NH-396: copied from ../../nh-396-cap/fake-aws (code added only where marked "NH-396").
// NH-396-cap: copied from ../../nh-394/fake-aws unchanged.
// NH-394: copied from ../../nh-374/fake-aws unchanged.
// TEN-03: new. SQS that records every message sent (service 'sqs'). Nothing is delivered.
import { calls } from './world.mjs';
export class SendMessageCommand { constructor(input) { this.input = input; } }
export class SQSClient {
  constructor() { this.config = {}; }
  async send(cmd) {
    let body = cmd.input?.MessageBody;
    try { body = JSON.parse(body); } catch { /* keep text */ }
    calls.push({ service: 'sqs', op: 'SendMessage', queue: cmd.input?.QueueUrl, body });
    return { MessageId: 'ten03-message' };
  }
  destroy() {}
}
