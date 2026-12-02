// REC-08: the metric names sent are recorded too.
// CloudWatch that records metrics.
import { calls } from './world.mjs';
export class PutMetricDataCommand { constructor(input) { this.input = input; } }
export class CloudWatchClient {
  async send(cmd) { calls.push({ service: 'cloudwatch', op: 'PutMetricData', namespace: cmd.input?.Namespace, metrics: (cmd.input?.MetricData ?? []).map((m) => m.MetricName) }); return {}; }
}
