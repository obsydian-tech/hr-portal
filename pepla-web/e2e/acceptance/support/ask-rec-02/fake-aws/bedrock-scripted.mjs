// ASK-REC-02: new, copied from ../../rec-10/fake-aws/bedrock-scripted.mjs (code added only: one answer may hold several tool calls).
// The model, answered from a script in the world. Nothing here reaches a network or any AI service: the answers are the ones the
// test wrote. A world with no `bedrock` script refuses every send, so a run that was not given answers fails if it calls the model.
// Every send is recorded as { service: 'bedrock', op: 'InvokeModel', kind, modelId, body } (the parsed request), so a test can read
// exactly what the Lambda sent: the instructions, the tool list, the history, the question and every tool result.
//
// world.bedrock = {
//   answers: [ { text } | { tool: { name, input } } | { tools: [{ name, input }, ...] } | { error: { name, message } } ]   in order
//   intent: 'SIMPLE' | 'TOOL_REQUIRED'   what the intent classifier call (max_tokens <= 10) answers (default TOOL_REQUIRED)
//   summary: '...'                        what any other call without tools (a history or notes summary) answers
// }
import { calls, world } from './world.mjs';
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
    const script = world.bedrock;
    if (cmd?.op !== 'InvokeModel' || !script) {
      calls.push({ service: 'bedrock', op: cmd?.op ?? 'unknown', refused: true });
      throw new Error('ASK-REC-02 harness: a model was called with no answers given. Nothing automated may call paid AI.');
    }
    let body = {};
    try { body = JSON.parse(cmd.input.body); } catch { /* recorded as empty */ }
    const kind = body.tools ? 'answer' : body.max_tokens <= 10 ? 'intent' : 'summary';
    calls.push({ service: 'bedrock', op: 'InvokeModel', kind, modelId: cmd.input.modelId, body });
    const usage = { input_tokens: 11, output_tokens: 7 };
    n += 1;
    const $metadata = { requestId: `askrec02-fake-request-${n}` };
    if (kind === 'intent') return { body: enc({ content: [{ type: 'text', text: script.intent ?? 'TOOL_REQUIRED' }], usage }), $metadata };
    if (kind === 'summary') return { body: enc({ content: [{ type: 'text', text: script.summary ?? 'Summary of the earlier questions.' }], stop_reason: 'end_turn', usage }), $metadata };
    const next = (script.answers ?? []).shift();
    if (!next) throw new Error('ASK-REC-02 harness: the script has no more answers');
    if (next.error) { const e = new Error(next.error.message ?? next.error.name); e.name = next.error.name ?? 'ModelError'; throw e; }
    const uses = next.tools ?? (next.tool ? [next.tool] : null);
    if (uses) {
      return { body: enc({ content: uses.map((t, i) => ({ type: 'tool_use', id: `toolu_askrec02_${n}_${i}`, name: t.name, input: t.input ?? {} })), stop_reason: 'tool_use', usage }), $metadata };
    }
    return { body: enc({ content: [{ type: 'text', text: next.text }], stop_reason: 'end_turn', usage }), $metadata };
  }
  destroy() {}
}
