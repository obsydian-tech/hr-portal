// ASK-REC-02: new, copied from ../../rec-10/fake-aws/client-lambda.mjs (the map is ASKREC02_FUNCTIONS). A Lambda client over the real
// handlers: ASKREC02_FUNCTIONS = { "<function name>": "<handler file>" }. Invoke runs that handler in this process with the payload as
// the event (what Lambda does) and answers the handler's response as the payload. Every call is recorded with its payload. A name not in
// the map is ResourceNotFoundException. world.invokeFail: 'throw' (the SDK call throws) or 'function-error' (the handler failed).
import { calls, world, awsError } from './world.mjs';
import { pathToFileURL } from 'node:url';
class Command { constructor(input) { this.input = input; } }
export class InvokeCommand extends Command { get op() { return 'Invoke'; } }
const text = (p) => (typeof p === 'string' ? p : Buffer.from(p ?? new Uint8Array()).toString('utf8'));
export class LambdaClient {
  constructor(config = {}) { this.config = config; }
  async send(cmd) {
    if (!(cmd instanceof InvokeCommand)) throw new Error('fake Lambda: only Invoke is supported');
    const name = String(cmd.input.FunctionName ?? '').split(':').filter(Boolean).pop() ?? '';
    let payload;
    try { payload = JSON.parse(text(cmd.input.Payload) || 'null'); } catch { payload = text(cmd.input.Payload); }
    calls.push({ service: 'lambda', op: 'Invoke', functionName: String(cmd.input.FunctionName), invocationType: cmd.input.InvocationType ?? 'RequestResponse', payload });
    const files = JSON.parse(process.env.ASKREC02_FUNCTIONS ?? '{}');
    if (!files[name]) throw awsError('ResourceNotFoundException', `Function not found: ${cmd.input.FunctionName}`);
    if (world.invokeFail === 'throw') { const e = new Error('Task timed out'); e.name = 'TimeoutError'; throw e; }
    if (cmd.input.InvocationType === 'Event') return { StatusCode: 202, Payload: new Uint8Array() };
    if (world.invokeFail === 'function-error') {
      return { StatusCode: 200, FunctionError: 'Unhandled', Payload: new TextEncoder().encode(JSON.stringify({ errorType: 'Error', errorMessage: 'boom' })) };
    }
    const mod = await import(pathToFileURL(files[name]).href);
    const handler = mod.handler ?? mod.default?.handler;
    let out;
    try { out = await handler(payload, { awsRequestId: 'ask-rec-02-invoke', functionName: name }); }
    catch (e) { return { StatusCode: 200, FunctionError: 'Unhandled', Payload: new TextEncoder().encode(JSON.stringify({ errorType: e?.name ?? 'Error', errorMessage: String(e?.message ?? e) })) }; }
    return { StatusCode: 200, Payload: new TextEncoder().encode(JSON.stringify(out ?? null)) };
  }
  destroy() {}
}
