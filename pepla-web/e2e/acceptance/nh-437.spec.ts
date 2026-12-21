import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ON_DEV, expect, test } from './support/fixtures';
import {
  DETAIL_TYPES, ME, REPO, STATUS_OF, TABLE, changed, event, plain, req, reqRow, run, say, world,
  type DetailType, type PostmarkMode, type Row, type Run,
} from './support/nh-373-mail/world';

/**
 * NH-437 (L-8 from the NH-373 step B lock check), lock nh-437: the marker fields the change-request email handler writes on a request
 * item are fields a request item may hold, and writing them makes no bus event. Spec: onboarding-cards/specs/NH-437.md AC-2 and AC-3,
 * with spec check F-2 and F-3 (onboarding-cards/specs/NH-437-spec-check.md). The contract is in cards/nh-437.md (T-437.n).
 *
 * This is a pin card: both tests pass on today's develop. They are judged by planted faults (a marker renamed on either side, a marker
 * dropped from the list, a stream that fires on any request change).
 *
 * AC-2 runs the real lambda/sendPersonRequestEmail/index.mjs through nh-373-mail's stand-ins (support/nh-373-mail/world.ts, imported read
 * only), reads which attributes each run changed on the request item, and builds a request item with each one through
 * lambda/shared/people-items.mjs buildItem('REQ', ...). AC-3 gives each name to the stream's event maker (lambda/shared/people-events.mjs
 * eventFor). No name list, file text or hash is copied here: the names come from what the handler writes. Nothing reaches AWS, Postmark
 * or any AI. Both run once, at 1280, before merge. No dev test (spec item 9: the stand-ins prove all of it).
 */
const once = (): void => test.skip(test.info().project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at 1280, before merge: it runs the handler or reads files.');
const T = (n = 4) => test.setTimeout(n * 60_000);

/** The request item `n` of a run's table, as stored (raw attribute values). */
const reqOf = (rows: Row[] | undefined): Record<string, any> | undefined => reqRow(rows) as Record<string, any> | undefined;
/** The stored world for one message: the request in the status its event needs, the person around it. */
const rowsFor = (dt: DetailType) => world(req(ME, 1, 'bank_account', STATUS_OF[dt]));
const ev = (dt: DetailType) => event(dt, { type: 'bank_account' });

type Step = { what: string; dt: DetailType; before: Record<string, any> | undefined; run: Run; names: string[] };
/**
 * Every path the handler writes on a request item (spec check F-2): SENT, FAILED (Postmark answers 4xx), SEND_UNKNOWN (no answer), and a
 * re-claim of a FAILED message that is then SENT, for each of the three messages. Names come from comparing the item before and after.
 */
function walk(): Step[] {
  const steps: Step[] = [];
  const one = (what: string, dt: DetailType, rows: Row[], postmark: PostmarkMode[]) => {
    const before = reqOf(rows);
    const r = run(ev(dt), rows, { postmark });
    const step = { what, dt, before, run: r, names: changed(before as Row, reqOf(r.tables[TABLE]) as Row) };
    steps.push(step);
    return step;
  };
  for (const dt of DETAIL_TYPES) {
    one(`${dt}, sent`, dt, rowsFor(dt), ['ok']);
    const failed = one(`${dt}, Postmark answers 400`, dt, rowsFor(dt), ['http400']);
    one(`${dt}, claimed again after the 400 and sent`, dt, failed.run.tables[TABLE] ?? [], ['ok']);
    one(`${dt}, no answer from Postmark`, dt, rowsFor(dt), ['timeout']);
  }
  return steps;
}
/** The plain values of the attributes `names` hold on a stored item. */
const valuesOf = (item: Record<string, any> | undefined, names: string[]) => Object.fromEntries(names.map((n) => [n, plain({ [n]: item?.[n] } as Row)![n]]));
/** A complete request item input for buildItem('REQ', ...): the common fields and the four a request needs, read from the stored item. */
const baseInput = (item: Record<string, any>) => {
  const p = plain(item as Row)!;
  return {
    tenant_id: p['tenant_id'], person_id: p['person_id'], origin: p['origin'], changed_by: p['changed_by'], changed_at: p['changed_at'],
    request_id: p['request_id'], request_type: p['request_type'], created_at: p['created_at'], request_status: p['request_status'],
  };
};
const thrown = (f: () => unknown): string | undefined => { try { f(); return undefined; } catch (e) { return String((e as Error)?.message ?? e); } };

test.describe('NH-437: the request marker fields (runs the handler once per call, at 1280)', () => {
  test('AC-2 The marker fields the handler writes on a request item (claim, SENT, FAILED, no answer, claimed again; created, approved and declined) all start msg_, and a request item built by people-items.mjs with the four fields it needs may hold each of them; names for both the created and the decided message are seen', async () => {
    once(); T(6);
    const { buildItem } = await import(pathToFileURL(join(REPO, 'lambda', 'shared', 'people-items.mjs')).href);
    const steps = walk();
    // Every run reached a write on the request item and ended as its path should (so a run that crashed or wrote nothing cannot pass).
    for (const s of steps) {
      expect.soft(s.names.length, `${s.what}: the run changed the request item (${say(s.run)})`).toBeGreaterThan(0);
    }
    const after = (s: Step) => plain(reqOf(s.run.tables[TABLE]) as Row) ?? {};
    const valuesWritten = (s: Step) => s.names.map((n) => after(s)[n]);
    for (const s of steps.filter((x) => x.what.endsWith(', sent') || x.what.endsWith('and sent'))) {
      expect.soft(valuesWritten(s).includes('SENT'), `${s.what}: a marker reads SENT (${say(s.run)})`).toBe(true);
    }
    for (const s of steps.filter((x) => x.what.endsWith('400'))) {
      expect.soft([Boolean(s.run.error), valuesWritten(s).includes('FAILED')], `${s.what}: the run fails and a marker reads FAILED (${say(s.run)})`).toEqual([true, true]);
    }
    for (const s of steps.filter((x) => x.what.endsWith('no answer from Postmark'))) {
      expect.soft(valuesWritten(s).includes('SENDING'), `${s.what}: a marker stays SENDING (${say(s.run)})`).toBe(true);
    }
    const names = [...new Set(steps.flatMap((s) => s.names))].sort();
    // At least one name for each message (spec AC-2): the created message and the decided one write different markers.
    const createdNames = [...new Set(steps.filter((s) => s.dt === 'request.created').flatMap((s) => s.names))];
    const decidedNames = [...new Set(steps.filter((s) => s.dt !== 'request.created').flatMap((s) => s.names))];
    expect(createdNames.length, `the created message writes at least one name (${createdNames})`).toBeGreaterThan(0);
    expect(decidedNames.length, `the decided messages write at least one name (${decidedNames})`).toBeGreaterThan(0);
    expect.soft(createdNames.filter((n) => decidedNames.includes(n)), 'the created and the decided message share no marker name').toEqual([]);
    // (b) Each name starts msg_ (nothing else on the request item is touched).
    expect.soft(names.filter((n) => !n.startsWith('msg_')), 'every attribute the handler changes on a request item starts msg_').toEqual([]);
    // (a) A complete request item builds without its markers (the control), refuses a name not on its list and names it, and takes each
    // marker with the value the handler wrote. Each kind of stored request the handler wrote on is used as the base.
    const refused = 'msg_nh437_not_a_field';
    for (const s of steps) {
      const base = baseInput(s.before!);
      expect(thrown(() => buildItem('REQ', base)), `${s.what}: control, a complete request item with no marker builds`).toBeUndefined();
      expect.soft(thrown(() => buildItem('REQ', { ...base, [refused]: 'SENT' })) ?? '', `${s.what}: control, a name that is not on the request list is refused, by name`).toContain(refused);
      const values = valuesOf(reqOf(s.run.tables[TABLE]), s.names);
      for (const n of s.names) {
        expect.soft(thrown(() => buildItem('REQ', { ...base, [n]: values[n] })), `${s.what}: a request item may hold ${n} (value ${JSON.stringify(values[n])})`).toBeUndefined();
      }
      expect.soft(thrown(() => buildItem('REQ', { ...base, ...values })), `${s.what}: a request item may hold all of ${s.names} at once`).toBeUndefined();
    }
  });

  test('AC-3 A marker-only change makes no bus event: for each name the handler writes, a request MODIFY whose old and new images differ only in that field (set, or changed from SENDING) gives no event from the stream\'s eventFor, on a stored request in each status; the same base image still gives request.created on INSERT and request.approved when its status moves from OPEN to APPROVED', async () => {
    once(); T(6);
    const { eventFor } = await import(pathToFileURL(join(REPO, 'lambda', 'shared', 'people-events.mjs')).href);
    const steps = walk();
    // name -> the stored value the handler left (raw attribute value), from the runs.
    const written = new Map<string, unknown>();
    for (const s of steps) {
      const item = reqOf(s.run.tables[TABLE]) ?? {};
      for (const n of s.names) if (item[n] !== undefined && !written.has(n)) written.set(n, item[n]);
    }
    expect(written.size, `the handler wrote marker fields (${[...written.keys()]})`).toBeGreaterThan(0);
    const base = (status: 'OPEN' | 'APPROVED' | 'DECLINED') => reqOf(world(req(ME, 1, 'bank_account', status)))!;
    let id = 0;
    const record = (eventName: string, oldImage: unknown, newImage: unknown) => ({ eventName, eventID: `nh437-${++id}`, dynamodb: { ...(oldImage ? { OldImage: oldImage } : {}), NewImage: newImage } });
    // The base image is a real stored request (spec check F-3): kind REQ, an origin that is not migration.
    const open = base('OPEN');
    expect([open['kind']?.S, open['origin']?.S === 'migration'], 'the base image is a stored request, not a migration one').toEqual(['REQ', false]);
    // The controls, on the same base image: the stream does make events for this request.
    expect(eventFor(record('INSERT', undefined, open))?.detailType, 'control: the base request, inserted, makes request.created').toBe('request.created');
    expect(eventFor(record('MODIFY', open, { ...open, request_status: { S: 'APPROVED' } }))?.detailType, 'control: the base request, OPEN to APPROVED, makes request.approved').toBe('request.approved');
    for (const status of ['OPEN', 'APPROVED', 'DECLINED'] as const) {
      const b = base(status);
      for (const [n, v] of written) {
        const without = { ...b };
        delete without[n];
        expect.soft(eventFor(record('MODIFY', without, { ...without, [n]: v })), `${status} request: setting ${n} alone makes no event`).toBeNull();
        expect.soft(eventFor(record('MODIFY', { ...without, [n]: { S: 'SENDING' } }, { ...without, [n]: v })), `${status} request: ${n} changed from SENDING alone makes no event`).toBeNull();
      }
      // All markers of one write together (the handler sets two or three names in one UpdateItem).
      const all = Object.fromEntries(written);
      expect.soft(eventFor(record('MODIFY', b, { ...b, ...all })), `${status} request: all markers set at once make no event`).toBeNull();
    }
  });
});
