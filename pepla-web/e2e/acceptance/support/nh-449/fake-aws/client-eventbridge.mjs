// NH-365: copied from ../../rec-16/fake-aws (code added only: entry-level failures and a thrown send at a chosen entry).
// EventBridge that records every entry put on a bus. Nothing is delivered anywhere: the tests read what was put.
//   world.eventsFailAt = [k, ...]  the k-th entry of the run (0 = the first, counted over every PutEvents call) is refused
//                                  the way EventBridge refuses one entry: the call answers FailedEntryCount and an ErrorCode on it.
//   world.eventsThrowAt = k        the call that holds the k-th entry throws (nothing in that call is put).
// Each recorded entry carries `failed: true` when it was not put.
import { calls, failIfAsked, world } from './world.mjs';
export class PutEventsCommand { constructor(input) { this.input = input; } }
let seen = 0;
export class EventBridgeClient {
  constructor() { this.config = {}; }
  async send(cmd) {
    if (!(cmd instanceof PutEventsCommand)) throw new Error('fake EventBridge: only PutEvents is supported');
    const entries = cmd.input.Entries ?? [];
    const first = seen;
    seen += entries.length;
    const throwAt = world.eventsThrowAt;
    const throws = Number.isInteger(throwAt) && throwAt >= first && throwAt < first + entries.length;
    const failAt = new Set(world.eventsFailAt ?? []);
    const results = entries.map((e, i) => {
      const failed = throws || failAt.has(first + i);
      calls.push({ service: 'events', op: 'PutEvents', bus: e.EventBusName, source: e.Source, detailType: e.DetailType, detailText: e.Detail ?? '', detail: JSON.parse(e.Detail ?? '{}'), failed });
      return failed ? { ErrorCode: 'InternalFailure', ErrorMessage: 'nh-365 fake: entry refused' } : { EventId: `nh365-event-${first + i}` };
    });
    if (throws) {
      const e = new Error('nh-365 fake: PutEvents failed');
      e.name = 'InternalException';
      e.$fault = 'server';
      throw e;
    }
    failIfAsked('events', 'PutEvents');
    return { FailedEntryCount: results.filter((r) => r.ErrorCode).length, Entries: results };
  }
  destroy() {}
}
