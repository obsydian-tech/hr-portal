// NH-379: new, in place of bedrock-refused.mjs for this card. InvokeModel answers what world.ai.bedrock scripts (ai-script.mjs): an entry
// { text } is the model's answer, sent back in the Anthropic messages shape ({ content: [{ type: 'text', text }] }); { raw } is sent back
// as the whole body, as it is. Each try records the model id and the request body as text, so a test can read what the model was given.
import { calls } from './world.mjs';
import { tryScript } from './ai-script.mjs';
class Command { constructor(input) { this.input = input; } }
export class InvokeModelCommand extends Command { get op() { return 'InvokeModel'; } }
export class InvokeModelWithResponseStreamCommand extends Command { get op() { return 'InvokeModelWithResponseStream'; } }
export class ConverseCommand extends Command { get op() { return 'Converse'; } }
export class ConverseStreamCommand extends Command { get op() { return 'ConverseStream'; } }
const text = (b) => (b === undefined || b === null ? '' : typeof b === 'string' ? b : Buffer.from(b).toString('utf8'));
export class BedrockRuntimeClient {
  constructor(config = {}) { this.config = config; }
  async send(cmd, opts) {
    if (cmd.op !== 'InvokeModel') {
      calls.push({ service: 'bedrock', op: cmd.op, unexpected: true, body: JSON.stringify(cmd.input ?? {}) });
      throw new Error(`NH-379 harness: Bedrock ${cmd.op} was called; the reader uses InvokeModel only`);
    }
    return tryScript('bedrock', this, cmd, opts, (c) => ({ modelId: c.input?.modelId ?? null, body: text(c.input?.body) }), (a) => {
      const body = a.raw !== undefined ? a.raw : JSON.stringify({ id: 'msg_nh379', type: 'message', role: 'assistant', content: [{ type: 'text', text: a.text }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } });
      return { body: new Uint8Array(Buffer.from(body, 'utf8')), contentType: 'application/json', $metadata: { httpStatusCode: 200 } };
    });
  }
  destroy() {}
}
