// INT-UI-07: the model, answered from a script in the world. Nothing here reaches a network or any AI service. A world with no
// `notesModel` refuses every send, so a run that was not given answers fails if it calls the model.
//
// world.notesModel = { answers: [ { text, stop_reason? } | { content: [...], stop_reason? } | { error: { name, message } } ] }
//   one answer per send, in order; a send with no answer left throws (so "exactly one call" is judged by the answers too).
// Every send is recorded as { service: 'bedrock', op, modelId, body } (body = the parsed request), BEFORE any answer or error,
// so a test sees exactly what was sent. The calls list is CHAT-02's (same world module), so run.mjs hands it back.
import { calls, world } from '../../chat-02/fake-aws/world.mjs';
class Command { constructor(input) { this.input = input; } }
export class InvokeModelCommand extends Command { get op() { return 'InvokeModel'; } }
export class InvokeModelWithResponseStreamCommand extends Command { get op() { return 'InvokeModelWithResponseStream'; } }
export class ConverseCommand extends Command { get op() { return 'Converse'; } }
export class ConverseStreamCommand extends Command { get op() { return 'ConverseStream'; } }
const enc = (o) => new TextEncoder().encode(JSON.stringify(o));
let n = 0;
export class BedrockRuntimeClient {
  constructor(config = {}) { this.config = config; }
  async send(cmd) {
    let body = {};
    try { body = JSON.parse(cmd?.input?.body ?? '{}'); } catch { /* recorded as empty */ }
    const script = world.notesModel;
    calls.push({ service: 'bedrock', op: cmd?.op ?? 'unknown', modelId: cmd?.input?.modelId, body, ...(script && cmd?.op === 'InvokeModel' ? {} : { refused: true }) });
    if (cmd?.op !== 'InvokeModel' || !script) throw new Error('INT-UI-07 harness: a model was called with no answers given. Nothing automated may call paid AI.');
    const next = (script.answers ?? []).shift();
    if (!next) throw new Error('INT-UI-07 harness: the script has no more answers');
    n += 1;
    if (next.error) { const e = new Error(next.error.message ?? next.error.name); e.name = next.error.name ?? 'ModelError'; e.$metadata = { httpStatusCode: next.error.status ?? 400 }; throw e; }
    const content = next.content ?? [{ type: 'text', text: next.text ?? '' }];
    return { body: enc({ id: `msg_intui07_${n}`, type: 'message', role: 'assistant', content, stop_reason: next.stop_reason ?? 'end_turn', usage: { input_tokens: 123, output_tokens: 45 } }), $metadata: { requestId: `intui07-fake-request-${n}` } };
  }
  destroy() {}
}
