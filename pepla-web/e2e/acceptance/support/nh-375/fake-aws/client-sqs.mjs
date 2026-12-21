// NH-375: copied from ../../nh-376/fake-aws and extended (code added only, marked "NH-375"): SendMessageBatch with its group and dedup ids, a
// FIFO queue's refusal of a message with no group id or a dedup id seen before, partial failures (world.sqsRefuse), and one recorded call
// per message (service 'sqs', op 'SendMessage') whichever command sent it.
// TEN-03: new. SQS that records every message sent (service 'sqs'). Nothing is delivered.
import { calls, world } from './world.mjs';
export class SendMessageCommand { constructor(input) { this.input = input; } }
export class SendMessageBatchCommand { constructor(input) { this.input = input; } }
const seen = new Set();
// NH-375: world.sqsRefuse = { dedupEndsWith: ['#3'] } makes every message whose dedup id ends with one of these fail (every try), as
// SendMessageBatch's Failed list; a plain SendMessage throws.
const refused = (dedup) => (world.sqsRefuse?.dedupEndsWith ?? []).some((x) => String(dedup ?? '').endsWith(x));
function record(input, entry) {
  let body = entry.MessageBody;
  try { body = JSON.parse(body); } catch { /* keep text */ }
  calls.push({ service: 'sqs', op: 'SendMessage', queue: input?.QueueUrl, body, group: entry.MessageGroupId, dedup: entry.MessageDeduplicationId });
}
function accept(input, entry) {
  if (!entry.MessageGroupId) throw Object.assign(new Error('The request must contain the parameter MessageGroupId.'), { name: 'MissingParameter' });
  if (!String(input?.QueueUrl ?? '').includes('.fifo') && entry.MessageGroupId) { /* a standard queue ignores it */ }
  if (refused(entry.MessageDeduplicationId)) { calls.push({ service: 'sqs', op: 'SendMessageRefused', dedup: entry.MessageDeduplicationId }); return false; }
  if (entry.MessageDeduplicationId && seen.has(`${input?.QueueUrl}|${entry.MessageDeduplicationId}`)) return true; // a repeat inside five minutes is accepted and dropped
  if (entry.MessageDeduplicationId) seen.add(`${input?.QueueUrl}|${entry.MessageDeduplicationId}`);
  record(input, entry);
  return true;
}
export class SQSClient {
  constructor() { this.config = {}; }
  async send(cmd) {
    if (cmd instanceof SendMessageBatchCommand) {
      const entries = cmd.input?.Entries ?? [];
      if (entries.length > 10) throw Object.assign(new Error('Maximum number of entries per request are 10.'), { name: 'TooManyEntriesInBatchRequest' });
      const ids = entries.map((e) => e.Id);
      if (new Set(ids).size !== ids.length) throw Object.assign(new Error('Two entries have the same Id.'), { name: 'BatchEntryIdsNotDistinct' });
      const Successful = []; const Failed = [];
      for (const e of entries) (accept(cmd.input, e) ? Successful.push({ Id: e.Id, MessageId: `nh375-${e.Id}` }) : Failed.push({ Id: e.Id, SenderFault: false, Code: 'InternalError', Message: 'fake refusal' }));
      calls.push({ service: 'sqs', op: 'SendMessageBatch', queue: cmd.input?.QueueUrl, entries: entries.length });
      return { Successful, Failed };
    }
    if (!accept(cmd.input, cmd.input ?? {})) throw Object.assign(new Error('fake refusal'), { name: 'InternalError' });
    return { MessageId: 'ten03-message' };
  }
  destroy() {}
}
