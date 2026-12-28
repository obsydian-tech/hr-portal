// Child lock nh-487.2 (NH-490): REC-06's stand-in for Step Functions (not changed) records the operation only. This one also records what was asked
// (`input`: the state machine, the name and the input text), and world.sfn = { mode } makes every StartExecution answer as AWS would:
//   'taken'  ExecutionAlreadyExists (a run with that name is there)   'denied'  AccessDeniedException   'busy'  ThrottlingException
// Test support only; nothing reaches AWS.
export * from '../rec-06/fake-aws/client-sfn.mjs';
import { awsError, calls, world } from '../rec-06/fake-aws/world.mjs';

const ERRORS = { taken: 'ExecutionAlreadyExists', denied: 'AccessDeniedException', busy: 'ThrottlingException' };
export class SFNClient {
  async send(cmd) {
    calls.push({ service: 'sfn', op: cmd.op, input: JSON.parse(JSON.stringify(cmd.input ?? null)) });
    const mode = world.sfn?.mode;
    if (cmd.op === 'StartExecution' && ERRORS[mode]) throw awsError(ERRORS[mode], `nh-487 stand-in: ${ERRORS[mode]}`);
    return cmd.op === 'StartExecution' ? { executionArn: `arn:aws:states:af-south-1:000000000000:execution:nh487-fake:${cmd.input?.name}`, startDate: new Date() } : {};
  }
}
