// Child lock chat-05.4 (REC-10): copied from ../../rec-10/fake-aws unchanged. hooks.mjs already names this file; it was missing, so a Lambda
// that imports this AWS client (Ask Batsi's Recruitment reads do) could not load here.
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
