import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ON_DEV, expect, test } from './support/fixtures';
import { REPO } from './support/rec-14/lambda-harness';
import { K, TABLE, av, evaluate, firings, notifRows, plain, world, type Run, type Tables } from './support/rec-09/world';

/**
 * NH-568 The flag cooldown check reads only the cooldown window of a person's notifications (amber, server only).
 *
 * Today lambda/evaluateIntelligenceRules checkCooldown reads ALL of a person's notification rows of the last 30 days (key PK USER#<sub>,
 * SK begins_with NOTIF#) and filters them. Rows are keyed by time (SK NOTIF#<time>...), so it can ask for the rows from the cooldown start
 * on. The answer must not change. Runs the real evaluateIntelligenceRules against REC-14's fake AWS over REC-09's world (fixed clock
 * 2026-11-23 12:00 UTC). Nothing calls AWS or any AI. Each test runs once (no screen width) and not on pepla-dev.
 *
 * Pinned by the test writer: the fake DynamoDB answers a Query from its KeyConditionExpression, so AC-3 runs the Query the engine really
 * sends (read back from the recorded call) against sample rows with the fake's own expression reader. A read that still asks for the
 * whole 30 days matches the old row and fails AC-3.
 */
const once = (projectName: string) => {
  test.skip(ON_DEV, 'No-backend run only: it runs the code against a fake AWS.');
  test.skip(projectName !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
};

const NOTIFS = TABLE.notifications;
const HOUR = 3600_000;
const T0 = '2026-11-23T12:00:00.000Z'; // the world's clock: the first firing
const at = (iso: string, hours: number) => new Date(Date.parse(iso) + hours * HOUR).toISOString();

/** The person-keyed notification rows copied to another time (key, created time and index key), as if written then. */
function copiedTo(t: Tables, iso: string): Record<string, any>[] {
  return (t[NOTIFS] ?? [])
    .filter((r: any) => String(r['PK']?.S).startsWith('USER#') && String(r['SK']?.S).startsWith('NOTIF#'))
    .map((r: any) => {
      const copy = structuredClone(r);
      const tail = String(copy['SK'].S).replace(/^NOTIF#[^#]*/, '');
      copy['SK'] = { S: `NOTIF#${iso}${tail}` };
      copy['createdAt'] = { S: iso };
      if (copy['GSI1SK']) copy['GSI1SK'] = { S: `NOTIF#${iso}${tail}` };
      return copy;
    });
}
/** The world with the rows of `t` moved to another time. */
const movedTo = (t: Tables, iso: string): Tables => ({ ...structuredClone(t), [NOTIFS]: [...(t[NOTIFS] ?? []).filter((r: any) => !String(r['PK']?.S).startsWith('USER#')), ...copiedTo(t, iso)] });
/** The world with old copies of its rows added beside them. */
const withOldCopies = (t: Tables, iso: string): Tables => ({ ...structuredClone(t), [NOTIFS]: [...(t[NOTIFS] ?? []), ...copiedTo(t, iso)] });
/** The rows a run read from a person's notifications: the Query calls the engine sent for them. */
const notifQueries = (r: Run) => (r.calls as any[]).filter((c) => c.service === 'dynamodb' && c.op === 'Query' && c.table === NOTIFS
  && Object.values(c.input?.ExpressionAttributeValues ?? {}).some((v: any) => /^USER#/.test(String(v?.S ?? ''))));
/** The saga of a candidate changed (as rec-09 does). */
const withSaga = (t: Tables, id: string, change: Record<string, any>): Tables => {
  const out = structuredClone(t);
  out[TABLE.state] = (out[TABLE.state] ?? []).map((r) => (r['PK']?.['S'] !== `CANDIDATE#${id}` || r['SK']?.['S'] !== 'SAGA' ? r : av({ ...plain(r), ...change })));
  return out;
};
const countOf = (t: Tables) => notifRows(t).filter((n) => n['candidateId'] === K.late).length;

test.describe('NH-568 flag cooldown reads only its window', () => {
  test('AC-1 An old row does not hold a flag back: a person whose only row for the rule and candidate is older than the cooldown is told again', async ({}, testInfo) => {
    once(testInfo.project.name);
    const first = evaluate(world(), [K.late]);
    expect(first.error, 'the first firing runs').toBeUndefined();
    const n1 = countOf(first.tables);
    expect(n1, 'the first firing tells people').toBeGreaterThan(0);
    // The same rows 20 days old (inside the 30 days the table keeps them), the fresh ones taken away.
    const oldOnly = movedTo(first.tables, '2026-11-03T12:00:00.000Z');
    expect(countOf(oldOnly), 'the world now holds only the 20 day old rows').toBe(n1);
    const again = evaluate(oldOnly, [K.late], { now: at(T0, 1) });
    expect(again.error, 'the run works').toBeUndefined();
    expect.soft(countOf(again.tables), 'told again: the old rows are past the 24 hour cooldown').toBe(n1 * 2);
    expect.soft(firings(again.tables).length, 'and one event row for the new firing').toBeGreaterThan(0);
  });

  test('AC-2 A recent row still holds it back, even with old rows next to it, and the same rows do not hold back another rule, another candidate or another person', async ({}, testInfo) => {
    once(testInfo.project.name);
    const first = evaluate(world(), [K.late]);
    const n1 = countOf(first.tables);
    // Inside the cooldown, with an old copy of each row beside the recent one: no repeat.
    const mixed = withOldCopies(first.tables, '2026-11-03T12:00:00.000Z');
    const soon = evaluate(mixed, [K.late], { now: at(T0, 1) });
    expect.soft(countOf(soon.tables), 'an hour later, with old rows beside: no repeat (old rows n1 + recent n1)').toBe(n1 * 2);
    expect.soft((soon.calls as any[]).filter((c) => c.service === 'log' && /within cooldown/i.test(String(c.message))).length, 'it says why').toBeGreaterThan(0);
    // Exactly inside the window: 23 hours on is still held back, 25 hours on is told again (24 hour rule).
    const late23 = evaluate(first.tables, [K.late], { now: at(T0, 23) });
    expect.soft(countOf(late23.tables), '23 hours later: held back').toBe(n1);
    const late25 = evaluate(first.tables, [K.late], { now: at(T0, 25) });
    expect.soft(countOf(late25.tables), '25 hours later: told again').toBe(n1 * 2);
    const late24 = evaluate(first.tables, [K.late], { now: at(T0, 24) });
    expect.soft(countOf(late24.tables), 'exactly 24 hours later: told again (the cooldown is over)').toBe(n1 * 2);
    // A sender row (time only) written before the flag row sits beside it and changes nothing.
    const senderFirst = structuredClone(first.tables);
    senderFirst[NOTIFS] = [...(senderFirst[NOTIFS] ?? []), ...(first.tables[NOTIFS] ?? []).filter((r: any) => String(r['PK']?.S).startsWith('USER#')).map((r: any) => ({
      PK: r['PK'], SK: { S: `NOTIF#${at(T0, -1)}` }, type: { S: 'INTERVIEW_SCHEDULED' }, createdAt: { S: at(T0, -1) }, tenant_id: r['tenant_id'] }))];
    expect.soft(countOf(evaluate(senderFirst, [K.late], { now: at(T0, 1) }).tables), 'a sender row before the flag row: still held back').toBe(n1);
    // A longer cooldown: Strong no holds for 72 hours, not 24.
    const strong = withSaga(world(), K.strong, { strong_no_count: 1 });
    const s1 = evaluate(strong, [K.strong]);
    const sn = notifRows(s1.tables).filter((n) => n['candidateId'] === K.strong).length;
    expect(sn, 'Strong no tells people').toBeGreaterThan(0);
    expect.soft(notifRows(evaluate(s1.tables, [K.strong], { now: at(T0, 50) }).tables).filter((n) => n['candidateId'] === K.strong).length, 'Strong no 50 hours later: held back (72 hour cooldown)').toBe(sn);
    expect.soft(notifRows(evaluate(s1.tables, [K.strong], { now: at(T0, 73) }).tables).filter((n) => n['candidateId'] === K.strong).length, 'Strong no 73 hours later: told again').toBe(sn * 2);
    // The clock runs on: a flag written in 2031 still holds for an hour (no fixed end year in the read).
    const y2031 = '2031-06-01T12:00:00.000Z';
    const farFirst = evaluate(world(), [K.late], { now: y2031 });
    const farN = countOf(farFirst.tables);
    expect.soft(farN, 'fires in 2031').toBeGreaterThan(0);
    expect.soft(countOf(evaluate(farFirst.tables, [K.late], { now: at(y2031, 1) }).tables), 'an hour later in 2031: held back').toBe(farN);
    // Another candidate is not held back by these rows.
    const alone = evaluate(world(), [K.lateHm2], { now: at(T0, 1) });
    const aloneN = notifRows(alone.tables).filter((n) => n['candidateId'] === K.lateHm2).length;
    const other = evaluate(first.tables, [K.lateHm2], { now: at(T0, 1) });
    expect.soft(aloneN, 'the other candidate fires on its own').toBeGreaterThan(0);
    expect.soft(notifRows(other.tables).filter((n) => n['candidateId'] === K.lateHm2).length, 'another candidate: told at once, everyone who would be told on an empty table').toBe(aloneN);
  });

  test('AC-3 The read asks only for rows from the cooldown start on: the Query for a person leaves out a row older than the cooldown and takes a row inside it', async ({}, testInfo) => {
    once(testInfo.project.name);
    const first = evaluate(world(), [K.late]);
    const now = at(T0, 1);
    const run = evaluate(first.tables, [K.late], { now });
    expect(run.error, 'the run works').toBeUndefined();
    const qs = notifQueries(run);
    expect(qs.length, 'the engine reads each person\'s notifications with a Query on the person\'s key').toBeGreaterThan(0);
    const ex = await import(pathToFileURL(join(REPO, 'pepla-web', 'e2e', 'acceptance', 'support', 'rec-14', 'fake-aws', 'expression.mjs')).href);
    const nowMs = Date.parse(now);
    const row = (sub: string, iso: string, tail = '#RULE-SLA-001#x') => ({ PK: { S: `USER#${sub}` }, SK: { S: `NOTIF#${iso}${tail}` } });
    for (const q of qs) {
      const pk = Object.values(q.input.ExpressionAttributeValues ?? {}).map((v: any) => v.S).find((s: any) => /^USER#/.test(String(s)));
      const sub = String(pk).replace(/^USER#/, '');
      const keep = ex.compile(q.input.KeyConditionExpression, q.input.ExpressionAttributeNames, q.input.ExpressionAttributeValues);
      const label = `Query for ${sub}: ${q.input.KeyConditionExpression}`;
      expect.soft(keep(row(sub, new Date(nowMs - 20 * 24 * HOUR).toISOString())), `${label} leaves out a row 20 days old`).toBe(false);
      expect.soft(keep(row(sub, new Date(nowMs - 25 * HOUR).toISOString())), `${label} leaves out a row 25 hours old (past the 24 hour cooldown)`).toBe(false);
      expect.soft(keep(row(sub, new Date(nowMs - 23 * HOUR).toISOString())), `${label} takes a row 23 hours old`).toBe(true);
      expect.soft(keep(row(sub, new Date(nowMs - 1 * HOUR).toISOString())), `${label} takes a row 1 hour old`).toBe(true);
      expect.soft(keep(row(sub, new Date(nowMs - 23 * HOUR).toISOString(), '')), `${label} takes a notification-sender row (time only, no rule in the key)`).toBe(true);
      expect.soft(keep(row('someone-else', new Date(nowMs - 1 * HOUR).toISOString())), `${label} takes nobody else's row`).toBe(false);
    }
  });

  test('AC-4 Rows that are not flags do not hold a flag back: a notification-sender row and another rule\'s row for the person inside the window', async ({}, testInfo) => {
    once(testInfo.project.name);
    const base = evaluate(world(), [K.late]);
    const n1 = countOf(base.tables);
    // Replace the flag rows by sender-shaped rows (time only in the key, no ruleId) and by another rule's rows, all fresh.
    const t = structuredClone(base.tables);
    t[NOTIFS] = (t[NOTIFS] ?? []).map((r: any) => {
      if (!String(r['PK']?.S).startsWith('USER#')) return r;
      const copy = structuredClone(r);
      copy['SK'] = { S: `NOTIF#${copy['createdAt'].S}` };
      delete copy['ruleId'];
      copy['type'] = { S: 'INTERVIEW_SCHEDULED' };
      return copy;
    });
    const sender = evaluate(t, [K.late], { now: at(T0, 1) });
    const flagsOf = (x: Tables) => notifRows(x).filter((n) => n['ruleId'] === 'RULE-SLA-001' && n['candidateId'] === K.late).length;
    expect.soft(flagsOf(sender.tables), 'sender rows inside the window: the flag still fires for everyone').toBe(n1);
    const otherRule = structuredClone(base.tables);
    otherRule[NOTIFS] = (otherRule[NOTIFS] ?? []).map((r: any) => {
      if (!String(r['PK']?.S).startsWith('USER#')) return r;
      const copy = structuredClone(r);
      copy['ruleId'] = { S: 'RULE-OTHER-999' };
      copy['SK'] = { S: String(copy['SK'].S).replace('RULE-SLA-001', 'RULE-OTHER-999') };
      return copy;
    });
    const second = evaluate(otherRule, [K.late], { now: at(T0, 1) });
    expect.soft(flagsOf(second.tables), 'another rule\'s rows inside the window: the flag still fires for everyone').toBe(n1);
  });
});
