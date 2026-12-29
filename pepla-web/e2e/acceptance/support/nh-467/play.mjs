/**
 * NH-467: nh-465's player (support/nh-465/play.mjs) with one thing more: an index that runs behind. Rows given in NH467_BEHIND (a list) are what the
 * indexes still show for those keys, while a read of the row itself gives the row as it is. AWS does this for a moment after every write.
 */
import { NAMES, state } from '../nh-458/stand-in/aws.mjs';
import { marshall } from '../nh-461/aws.mjs';

const behind = new Map(JSON.parse(process.env['NH467_BEHIND'] ?? '[]').map((r) => [`${r.pk}\u0000${r.sk}`, marshall(r)]));
let tables = state.tables;
Object.defineProperty(state, 'tables', {
  get: () => tables,
  set(next) {
    tables = next;
    const desk = next.help_desk;
    if (!desk || behind.size === 0) return;
    desk.values = () => {
      const c = state.calls.at(-1);
      const byIndex = c?.op === 'Query' && c.input?.TableName === NAMES.help_desk && c.input.IndexName;
      return [...desk.entries()].map(([k, row]) => (byIndex && behind.get(k)) || row)[Symbol.iterator]();
    };
  },
});
await import('../nh-465/play.mjs');
