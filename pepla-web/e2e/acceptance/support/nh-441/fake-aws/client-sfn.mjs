// NH-441: copied from ../../nh-396/fake-aws (code added only where marked "NH-441").
// NH-396: copied from ../../nh-396-cap/fake-aws (code added only where marked "NH-396").
// NH-396-cap: copied from ../../nh-394/fake-aws unchanged.
// NH-394: copied from ../../nh-374/fake-aws unchanged.
// Step Functions that records task-token callbacks.
import { calls } from './world.mjs';
class Command { constructor(input) { this.input = input; } }
export class SendTaskSuccessCommand extends Command { get op() { return 'SendTaskSuccess'; } }
export class SendTaskFailureCommand extends Command { get op() { return 'SendTaskFailure'; } }
export class SendTaskHeartbeatCommand extends Command { get op() { return 'SendTaskHeartbeat'; } }
export class StartExecutionCommand extends Command { get op() { return 'StartExecution'; } }
export class SFNClient {
  async send(cmd) { calls.push({ service: 'sfn', op: cmd.op }); return {}; }
}
