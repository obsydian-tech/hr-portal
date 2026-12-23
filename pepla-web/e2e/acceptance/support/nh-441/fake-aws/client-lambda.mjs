// NH-441: copied from ../../nh-396/fake-aws (code added only where marked "NH-441").
// NH-396: copied from ../../nh-396-cap/fake-aws (rewritten, each piece marked "NH-396"; the history of the older copy: NH-396-cap, NH-394,
// NH-395, NH-390: a Lambda client that records every Invoke).
// NH-396: a Lambda client that records every Invoke (service 'lambda': fn, payload, type) and then answers like this, so signUpConfirm and
// selfSignUpCompany share one fake world in one process:
//   - world.lambdaStub[<function name>] answers with that value, and the function is NOT run;
//   - else world.lambdaFiles[<function name>] (a handler file) is run in this process with process.env replaced by world.lambdaEnv[<name>]
//     (that function's own settings, as Lambda gives each function its own), then put back; the calls it makes are recorded between a
//     { service: 'run', fn, phase: 'begin' } and a { phase: 'end' } line, so a test can tell which function made which call;
//   - world.lambdaFail: 'timeout' (a TimeoutError), 'missing' (ResourceNotFoundException), 'function-error' (the answer carries FunctionError).
// Nothing reaches AWS.
import { pathToFileURL } from 'node:url';
import { calls, world, awsError } from './world.mjs';
export class InvokeCommand { constructor(input) { this.input = input; } }
export class LambdaClient {
  constructor() { this.config = {}; }
  async send(cmd) {
    let payload = cmd.input?.Payload;
    try { payload = JSON.parse(typeof payload === 'string' ? payload : Buffer.from(payload ?? '').toString('utf8')); } catch { /* keep */ }
    const fn = cmd.input?.FunctionName;
    calls.push({ service: 'lambda', op: 'Invoke', fn, payload, type: cmd.input?.InvocationType });
    if (world.lambdaFail === 'timeout') { const e = new Error('Request timed out'); e.name = 'TimeoutError'; throw e; }
    if (world.lambdaFail === 'missing') throw awsError('ResourceNotFoundException', 'Function not found');
    const stub = (world.lambdaStub ?? {})[fn];
    if (stub !== undefined) return { StatusCode: 200, Payload: Buffer.from(JSON.stringify(stub)) };
    const file = (world.lambdaFiles ?? {})[fn];
    if (!file) return { StatusCode: 202, Payload: new Uint8Array() };
    const saved = process.env;
    process.env = { ...((world.lambdaEnv ?? {})[fn] ?? {}) };
    calls.push({ service: 'run', fn, phase: 'begin' });
    let res;
    try {
      const { handler } = await import(pathToFileURL(file).href);
      res = await handler(payload, { awsRequestId: 'nh-396', functionName: fn });
    } finally {
      calls.push({ service: 'run', fn, phase: 'end' });
      process.env = saved;
    }
    return { StatusCode: 200, ...(world.lambdaFail === 'function-error' ? { FunctionError: 'Unhandled' } : {}), Payload: Buffer.from(JSON.stringify(res ?? null)) };
  }
  destroy() {}
}
