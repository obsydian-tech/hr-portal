// NH-396-cap: copied from ../../nh-394/fake-aws unchanged.
// NH-394: copied from ../../nh-374/fake-aws unchanged.
// NH-395: copied from ../../nh-390-b/fake-aws unchanged.
// NH-390: new (replaces nh-388's recording-only copy). Lambda client that records every Invoke (service 'lambda') and, when the call names
// createCompany, RUNS the real handler in this same process (world.createCompanyFile) so the guided script and the function share one
// fake world. world.lambdaFail: 'timeout' (the call never answers: a TimeoutError), 'missing' (ResourceNotFoundException),
// 'function-error' (the answer carries FunctionError). Nothing reaches AWS.
import { pathToFileURL } from 'node:url';
import { calls, world, awsError } from './world.mjs';
export class InvokeCommand { constructor(input) { this.input = input; } }
export class LambdaClient {
  constructor() { this.config = {}; }
  async send(cmd) {
    let payload = cmd.input?.Payload;
    try { payload = JSON.parse(typeof payload === 'string' ? payload : Buffer.from(payload ?? '').toString('utf8')); } catch { /* keep */ }
    calls.push({ service: 'lambda', op: 'Invoke', fn: cmd.input?.FunctionName, payload, type: cmd.input?.InvocationType });
    if (world.lambdaFail === 'timeout') { const e = new Error('Request timed out'); e.name = 'TimeoutError'; throw e; }
    if (world.lambdaFail === 'missing') throw awsError('ResourceNotFoundException', 'Function not found');
    if (cmd.input?.FunctionName !== 'createCompany' || !world.createCompanyFile) return { StatusCode: 202, Payload: new Uint8Array() };
    const { handler } = await import(pathToFileURL(world.createCompanyFile).href);
    const res = await handler(payload, { awsRequestId: 'nh-390', functionName: 'createCompany' });
    return { StatusCode: 200, ...(world.lambdaFail === 'function-error' ? { FunctionError: 'Unhandled' } : {}), Payload: Buffer.from(JSON.stringify(res ?? null)) };
  }
  destroy() {}
}
