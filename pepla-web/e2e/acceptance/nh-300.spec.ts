import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ON_DEV, expect, test } from './support/fixtures';
import { REPO } from './support/rec-14/lambda-harness';
import { interviewRow, type IvSpec } from './support/int-01/world';
import {
  H, K4, P, PEOPLE, TABLE, W, act, byTemplate, emailsOf, fileOf, icsLines, ivRow, mailLogs, rowsOf, withRows, world, type Run, type Tables,
} from './support/int-04/world';

/**
 * NH-300 · Closing an old interview fails if the same person is on its panel twice (REC-UI-03 server leftover, red). Spec:
 * /mnt/project-files/onboarding-cards/specs/NH-300.md (Rule 1, Rule 1a, Rule 2, Rule 3, AC-1 to AC-7 with AC-3b, D-300.1 to D-300.8), checked
 * in two rounds (specs/NH-300-spec-check.md). Card notes: cards/nh-300.md.
 *
 * Every test runs the real scheduleInterview handler (POST /v1/candidates/{id}/interviews/{interviewId}, `act`) in a fresh Node process,
 * against REC-14's fake AWS, over INT-04's world (INT-01's companies, people and clock, A's interview emails ON, INT-04's candidate
 * `book` and its preload that records every queued SQS message). Nothing here is changed in those files.
 *
 * D-300.3: the fake DynamoDB applies a transaction's items one after another and does NOT refuse two items on one key, as real DynamoDB
 * does (ValidationException, a 500 today). So every test reads the recorded TransactWriteItems call itself: no two of its items may name
 * the same table and key. A status code alone would pass on today's code.
 *
 * Pinned by the test writer where the spec is silent (each is in cards/nh-300.md):
 *  - T-300.1 "The same body shape as today" is: exactly the keys interview_id, sequence and status, status the action's closed status
 *    (SCHEDULED for a reschedule), interview_id the interview's id.
 *  - T-300.2 On a repeat row, a request's transaction items, its answer and its queued emails equal those of the same request on the
 *    same interview stored with the repeat taken out (first-seen order), with one exception: the stored row's own fields are not read
 *    back (AC-5 says they stay). This is how AC-1 and AC-3 judge "one each" and "each name once" without pinning today's text.
 *  - T-300.3 "The panel list in those emails" is the calendar invite's ATTENDEE lines (the panel the job carries). The E4C/E3 first
 *    names line is not judged here: a time-only reschedule sends no panel names to the candidate.
 *  - T-300.4 AC-5 "only the fields a cancel sets today changed" is judged as: the set of row fields that changed equals the set the same
 *    action changes on the same interview stored without the repeat.
 *  - T-300.5 AC-7 reads only lambda/scheduleInterview/int01.mjs's `act` function, from its first `ownsRow(iv` to its first feedback-due
 *    item (`FD.doneItem(` or `FD.openItem(`): exactly one `new Set(` on `iv.panelMemberIds` must sit there. No hash, no whole-file
 *    text (standing list line 14).
 *  - T-300.6 "Keeping first-seen order" (Rule 1) is judged on the transaction: the feedback-due items follow the stored panel's order
 *    with each person at their first place (AC-1), and a panel without a repeat keeps its stored order, [P2, P1] included (AC-6).
 *    AC-1 and AC-2 also use stored panels [P1, P2, P1] and [P1, P1, P1, P2] (lock check round 1, F-1), so a fix that keeps the last
 *    sighting, drops only neighbouring repeats or drops only the first repeat is caught.
 *
 * No screen width: every test runs once, at 1280. No pepla-dev test (D-300.4).
 */

const once = (projectName: string) => {
  test.skip(ON_DEV, 'No-backend run only: it runs the code against a fake AWS or reads a file.');
  test.skip(projectName !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
};

const ivId = (n: number) => `a3000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const CAND = K4.book;
const FUT = H(30);
const PAST = H(-2);
const REPEAT = () => [P.p1, P.p1, P.p2];
const CLEAN = () => [P.p1, P.p2];
const zoned = (iso: string) => new Date(Date.parse(iso) + 2 * 3_600_000).toISOString().replace(/\.\d{3}Z$/, '+02:00');
const CANCEL = () => ({ action: 'cancel', reason: 'CANDIDATE_ASKED' });
const DNH = () => ({ action: 'did_not_happen', reason: 'CANDIDATE_DID_NOT_COME' });
const DONE = () => ({ action: 'complete', reason: 'FEEDBACK_GIVEN_ANOTHER_WAY' });
const RES = (o: Record<string, unknown>) => ({ action: 'reschedule', ...o });
type Closing = { name: string; body: () => unknown; at: string; status: string };
const CLOSES: Closing[] = [
  { name: 'cancel', body: CANCEL, at: FUT, status: 'CANCELLED' },
  { name: 'did_not_happen', body: DNH, at: PAST, status: 'DID_NOT_HAPPEN' },
  { name: 'complete', body: DONE, at: PAST, status: 'COMPLETED' },
];
const EMAIL_OF: Record<string, string> = { [P.p1]: PEOPLE.p1.email, [P.p2]: PEOPLE.p2.email, [P.p3]: PEOPLE.p3.email };

/** INT-04's world with one interview of candidate `book` (company A) stored with `panel` exactly as given. */
function stored(n: number, panel: string[], o: Partial<IvSpec> = {}): Tables {
  return withRows(world(), [interviewRow({ id: ivId(n), cand: CAND, at: FUT, panel, ...o })]);
}

// ---------------------------------------------------------------- reading a run

const statusOf = (r: Run) => r.response?.statusCode as number | undefined;
const bodyOf = (r: Run) => { try { return JSON.parse(r.response?.body ?? 'null'); } catch { return r.response?.body; } };
const say = (r: Run) => `${statusOf(r)} ${JSON.stringify(bodyOf(r)).slice(0, 300)}${r.error ? ` (threw ${r.error.name}: ${String(r.error.message).slice(0, 200)})` : ''}`;
/** The run's DynamoDB writes, but the request key's own rows (the idempotency table, written and released on every request). */
const dbWrites = (r: Run) => (r.calls as any[]).filter((c) => c.service === 'dynamodb' && /^(PutItem|UpdateItem|DeleteItem|BatchWriteItem|TransactWriteItems|ExecuteStatement|BatchExecuteStatement)$/.test(c.op)
  && String(c.input?.TableName ?? c.table ?? '') !== TABLE.idempotency);
const txCalls = (r: Run) => (r.calls as any[]).filter((c) => c.service === 'dynamodb' && c.op === 'TransactWriteItems');
/** The items of the run's one TransactWriteItems call (asserts there is exactly one). */
function txItems(r: Run, label: string): any[] {
  const txs = txCalls(r);
  expect(txs.length, `${label}: exactly one TransactWriteItems call`).toBe(1);
  return txs[0]?.input?.TransactItems ?? [];
}
const kindOf = (it: any) => Object.keys(it)[0]!;
/** The table and key an item names: the Key of an Update, Delete or ConditionCheck; PK and SK of a Put's Item. */
function keyOf(it: any): string {
  const k = kindOf(it);
  const x = it[k] ?? {};
  const key = x.Key ?? { PK: x.Item?.PK, SK: x.Item?.SK };
  const s = (v: any) => (v && typeof v === 'object' ? v.S ?? v.N ?? JSON.stringify(v) : String(v));
  return `${x.TableName} ${s(key.PK)} ${s(key.SK)}`;
}
/** D-300.3: no two items of one transaction name the same table and key. */
function noRepeatedKeys(items: any[], label: string) {
  const seen = new Map<string, number>();
  for (const it of items) seen.set(keyOf(it), (seen.get(keyOf(it)) ?? 0) + 1);
  const twice = [...seen].filter(([, n]) => n > 1).map(([k, n]) => `${k} x${n}`);
  expect.soft(twice, `${label}: no two items of the transaction name the same table and key`).toEqual([]);
}
/** A feedback-due item, read: [kind, person, state, done_reason]. */
function dueItems(items: any[]): { kind: string; person: string; state?: string; reason?: string }[] {
  const out: { kind: string; person: string; state?: string; reason?: string }[] = [];
  for (const it of items) {
    const kind = kindOf(it);
    const x = it[kind] ?? {};
    const pk = String(x.Key?.PK?.S ?? x.Item?.PK?.S ?? '');
    if (!pk.startsWith('FEEDBACK_DUE#')) continue;
    const person = pk.split('#').pop()!;
    if (kind === 'Put') out.push({ kind, person, state: x.Item?.state?.S });
    else out.push({ kind, person, state: x.ExpressionAttributeValues?.[':s']?.S, reason: x.ExpressionAttributeValues?.[':r']?.S });
  }
  return out;
}
const sortedDue = (items: any[]) => dueItems(items).map((d) => `${d.kind} ${d.person} ${d.state ?? ''}${d.reason ? `/${d.reason}` : ''}`).sort();
/** T-300.1: the answer is exactly { interview_id, sequence, status }. */
function answer(r: Run, status: string, id: string, label: string) {
  expect(statusOf(r), `${label}: 200 (${say(r)})`).toBe(200);
  const b = bodyOf(r) ?? {};
  expect.soft(Object.keys(b).sort(), `${label}: the answer's keys are as today`).toEqual(['interview_id', 'sequence', 'status']);
  expect.soft(b.status, `${label}: status`).toBe(status);
  expect.soft(b.interview_id, `${label}: interview_id`).toBe(id);
  expect.soft(typeof b.sequence, `${label}: sequence is a number`).toBe('number');
  return b;
}
const storedRow = (t: Tables, n: number) => ivRow(t, CAND, ivId(n)) as Record<string, any> | undefined;
/** The calendar invite's attendee addresses of a queued message, as listed (T-300.3). */
const attendees = (m: any) => icsLines(fileOf(m)).filter((l) => l.startsWith('ATTENDEE')).map((l) => l.slice(l.lastIndexOf('mailto:') + 7).toLowerCase());
/** Every queued email of a run as "template -> recipient", sorted. */
const mails = (r: Run) => emailsOf(r).map((m: any) => `${m.template} -> ${m.recipientEmail}`).sort();
/** No person gets the same template twice from one request (AC-3). */
function oncePerTemplate(r: Run, label: string) {
  const all = mails(r);
  const twice = all.filter((x, i) => all.indexOf(x) !== i);
  expect.soft(twice, `${label}: no person is queued the same template twice`).toEqual([]);
}
/** Every queued email of a run lists each attendee once (the panel list names each person once). */
function namesOnce(r: Run, label: string) {
  for (const m of emailsOf(r)) {
    const a = attendees(m);
    const twice = a.filter((x, i) => a.indexOf(x) !== i);
    expect.soft(twice, `${label}: ${m.template} to ${m.recipientEmail}: each attendee of its invite listed once`).toEqual([]);
  }
}
/** The whole queued messages of a run, in a fixed order (T-300.2). */
const wholeMails = (r: Run) => emailsOf(r).map((m: any) => JSON.stringify(m)).sort();
/** The row fields that differ between two copies of the interview row. */
function changedFields(before: Record<string, any> | undefined, after: Record<string, any> | undefined): string[] {
  const keys = new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})]);
  return [...keys].filter((k) => JSON.stringify(before?.[k]) !== JSON.stringify(after?.[k])).sort();
}

test.describe('NH-300 · a person on a stored panel twice', () => {
  // ---------------------------------------------------------------- AC-1

  test('AC-1 Cancel, Did not happen and Mark as done on a panel [P1, P1, P2], old way and new way: 200, one DONE update each for P1 and P2, no two items on one key', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(300_000);
    let n = 10;
    for (const way of ['new way', 'old way'] as const) {
      for (const c of CLOSES) {
        const id = ivId(++n);
        const label = `${c.name}, ${way}`;
        const seq = way === 'old way' ? { sequence: null } : {};
        const t = stored(n, REPEAT(), { at: c.at, ...seq });
        const r = act(W.recruiter, CAND, id, c.body(), t);
        answer(r, c.status, id, label);
        const items = txItems(r, label);
        noRepeatedKeys(items, label);
        expect.soft(sortedDue(items), `${label}: exactly one DONE update for P1 and one for P2, with the action's reason`).toEqual([`Update ${P.p1} DONE/${c.status}`, `Update ${P.p2} DONE/${c.status}`].sort());
        expect.soft(dueItems(items).map((d) => d.person), `${label}: in the panel's first-seen order`).toEqual([P.p1, P.p2]);
        const doneRows = rowsOf(r.tables, TABLE.state).filter((x) => String(x['SK']).endsWith(`#INTERVIEW#${id}`) && String(x['PK']).startsWith('FEEDBACK_DUE#'));
        expect.soft(doneRows.map((x) => `${x['person_id']} ${x['state']}/${x['done_reason']}`).sort(), `${label}: the stored rows`).toEqual([`${P.p1} DONE/${c.status}`, `${P.p2} DONE/${c.status}`]);
        // T-300.2: the same request on the interview stored without the repeat writes the same items and gives the same answer.
        const plain = act(W.recruiter, CAND, id, c.body(), stored(n, CLEAN(), { at: c.at, ...seq }));
        expect.soft(statusOf(plain), `${label}: the same request without the repeat (${say(plain)})`).toBe(200);
        expect.soft(JSON.stringify(items), `${label}: the transaction equals the one of the same interview stored as [P1, P2]`).toBe(JSON.stringify(txCalls(plain)[0]?.input?.TransactItems ?? null));
        expect.soft(bodyOf(r), `${label}: the answer equals the one without the repeat`).toEqual(bodyOf(plain));
      }
    }
    // Lock check round 1, F-1: a repeat that is not next to its first sighting, and a person three times. Each person once, first-seen order.
    for (const [shape, panel] of [['[P1, P2, P1]', [P.p1, P.p2, P.p1]], ['[P1, P1, P1, P2]', [P.p1, P.p1, P.p1, P.p2]]] as [string, string[]][]) {
      for (const c of CLOSES) {
        const id = ivId(++n);
        const label = `${c.name} on ${shape}`;
        const r = act(W.recruiter, CAND, id, c.body(), stored(n, panel, { at: c.at }));
        answer(r, c.status, id, label);
        const items = txItems(r, label);
        noRepeatedKeys(items, label);
        expect.soft(dueItems(items).map((d) => `${d.kind} ${d.person} ${d.state}/${d.reason}`), `${label}: one DONE update for P1 then one for P2, in first-seen order`).toEqual([`Update ${P.p1} DONE/${c.status}`, `Update ${P.p2} DONE/${c.status}`]);
      }
    }
  });

  // ---------------------------------------------------------------- AC-2

  test('AC-2 Reschedule taking the repeated person off ([P1, P1, P2] to [P2, P3]): 200, one REMOVED update for P1, an OPEN put each for P2 and P3, removed_panel_ids [P1]', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(180_000);
    for (const [label, body] of [
      ['panel only', RES({ panel: [P.p2, P.p3] })],
      ['panel and a new time', RES({ panel: [P.p2, P.p3], at: zoned(H(50)) })],
    ] as [string, unknown][]) {
      const t = stored(30, REPEAT());
      const r = act(W.recruiter, CAND, ivId(30), body, t);
      answer(r, 'SCHEDULED', ivId(30), label);
      const items = txItems(r, label);
      noRepeatedKeys(items, label);
      expect.soft(sortedDue(items), `${label}: one REMOVED update for P1, one OPEN put each for P2 and P3`).toEqual([`Put ${P.p2} OPEN`, `Put ${P.p3} OPEN`, `Update ${P.p1} DONE/REMOVED`].sort());
      const row = storedRow(r.tables, 30);
      expect.soft(row?.['removed_panel_ids'], `${label}: the stored removed_panel_ids`).toEqual([P.p1]);
      expect.soft(row?.['panelMemberIds'], `${label}: the stored panel is the new one`).toEqual([P.p2, P.p3]);
      const plain = act(W.recruiter, CAND, ivId(30), body, stored(30, CLEAN()));
      expect.soft(JSON.stringify(items), `${label}: the transaction equals the one of the same interview stored as [P1, P2]`).toBe(JSON.stringify(txCalls(plain)[0]?.input?.TransactItems ?? null));
    }
    // Lock check round 1, F-1: the same reschedule on [P1, P2, P1] and [P1, P1, P1, P2].
    for (const [shape, panel] of [['[P1, P2, P1]', [P.p1, P.p2, P.p1]], ['[P1, P1, P1, P2]', [P.p1, P.p1, P.p1, P.p2]]] as [string, string[]][]) {
      const label = `panel only, on ${shape}`;
      const r = act(W.recruiter, CAND, ivId(31), RES({ panel: [P.p2, P.p3] }), stored(31, panel));
      answer(r, 'SCHEDULED', ivId(31), label);
      const items = txItems(r, label);
      noRepeatedKeys(items, label);
      expect.soft(sortedDue(items), `${label}: one REMOVED update for P1, one OPEN put each for P2 and P3`).toEqual([`Put ${P.p2} OPEN`, `Put ${P.p3} OPEN`, `Update ${P.p1} DONE/REMOVED`].sort());
      expect.soft(storedRow(r.tables, 31)?.['removed_panel_ids'], `${label}: the stored removed_panel_ids`).toEqual([P.p1]);
    }
  });

  // ---------------------------------------------------------------- AC-3

  test('AC-3 One email each and each name once: cancel (E5P), the AC-2 reschedule (E6P) and a time-only reschedule (E4P) on [P1, P1, P2]', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(240_000);
    const cases: [string, unknown, [string, string, number][]][] = [
      ['(a) cancel', CANCEL(), [['E5P', P.p1, 1], ['E5P', P.p2, 1]]],
      ['(b) reschedule to [P2, P3]', RES({ panel: [P.p2, P.p3] }), [['E6P', P.p1, 1], ['E4P', P.p2, 1], ['E1', P.p3, 1], ['E4P', P.p1, 0], ['E5P', P.p1, 0]]],
      ['(c) time-only reschedule', RES({ at: zoned(H(50)) }), [['E4P', P.p1, 1], ['E4P', P.p2, 1]]],
    ];
    for (const [label, body, want] of cases) {
      const r = act(W.recruiter, CAND, ivId(40), body, stored(40, REPEAT()));
      expect(statusOf(r), `${label}: 200 (${say(r)})`).toBe(200);
      for (const [tpl, who, count] of want) {
        expect.soft(byTemplate(r, tpl).filter((m: any) => m.recipientEmail === EMAIL_OF[who]).length, `${label}: ${tpl} to ${who} queued ${count} time(s)`).toBe(count);
      }
      oncePerTemplate(r, label);
      namesOnce(r, label);
      for (const m of byTemplate(r, label.startsWith('(b)') ? 'E4P' : label.startsWith('(a)') ? 'E5P' : 'E4P')) {
        expect.soft(attendees(m).filter((a) => a === PEOPLE.p1.email.toLowerCase()).length, `${label}: ${m.template} to ${m.recipientEmail}: P1 named ${label.startsWith('(b)') ? 'no' : 'one'} time(s) in the panel list`).toBe(label.startsWith('(b)') ? 0 : 1);
      }
      const logged = mailLogs(r).reduce((s, j) => s + Number(j.queued ?? 0), 0);
      expect.soft(logged, `${label}: the log's queued count is the number of emails queued`).toBe(emailsOf(r).length);
      // T-300.2: the same emails, word for word and file for file, as the interview stored without the repeat.
      const plain = act(W.recruiter, CAND, ivId(40), body, stored(40, CLEAN()));
      expect.soft(wholeMails(r), `${label}: the queued emails equal those of the same interview stored as [P1, P2]`).toEqual(wholeMails(plain));
    }
  });

  // ---------------------------------------------------------------- AC-3b

  test('AC-3b A reschedule whose only change is panel [P1, P2] on a stored [P1, P1, P2] still answers 200 and writes the clean list and counts', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(120_000);
    for (const [label, panel] of [['[P1, P2]', [P.p1, P.p2]], ['[P2, P1]', [P.p2, P.p1]]] as [string, string[]][]) {
      const r = act(W.recruiter, CAND, ivId(50), RES({ panel }), stored(50, REPEAT()));
      answer(r, 'SCHEDULED', ivId(50), `only the repeat removed, ${label}`);
      const items = txItems(r, label);
      noRepeatedKeys(items, label);
      const row = storedRow(r.tables, 50);
      expect.soft(row?.['panelMemberIds'], `${label}: the stored panel`).toEqual(panel);
      expect.soft(row?.['votesRequired'], `${label}: votesRequired`).toBe(2);
      expect.soft(row?.['PANEL_FEEDBACK_PENDING_COUNT'], `${label}: PANEL_FEEDBACK_PENDING_COUNT`).toBe(2);
      expect.soft(row && 'removed_panel_ids' in row, `${label}: no removed_panel_ids`).toBe(false);
      expect.soft(dueItems(items).filter((d) => d.kind !== 'Put').map((d) => d.person), `${label}: nobody is marked removed`).toEqual([]);
    }
  });

  // ---------------------------------------------------------------- AC-4

  test('AC-4 Cancel of a started interview on [P1, P1, P2] is the same 409 as without the repeat and writes nothing', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(120_000);
    for (const [label, body, at] of [['cancel after the start', CANCEL(), PAST], ['did not happen before the start', DNH(), FUT], ['mark as done before the start', DONE(), FUT]] as [string, unknown, string][]) {
      const t = stored(60, REPEAT(), { at });
      const r = act(W.recruiter, CAND, ivId(60), body, t);
      const plain = act(W.recruiter, CAND, ivId(60), body, stored(60, CLEAN(), { at }));
      expect(statusOf(plain), `${label}: without the repeat it is a 409 (${say(plain)})`).toBe(409);
      expect.soft(statusOf(r), `${label}: 409 (${say(r)})`).toBe(409);
      expect.soft(bodyOf(r), `${label}: the same answer as without the repeat`).toEqual(bodyOf(plain));
      expect.soft(dbWrites(r).map((c: any) => c.op), `${label}: no write was sent`).toEqual([]);
      expect.soft(JSON.stringify(r.tables[TABLE.state]), `${label}: the state table is as it was`).toBe(JSON.stringify(t[TABLE.state]));
      expect.soft(emailsOf(r).length, `${label}: no email queued`).toBe(0);
    }
  });

  // ---------------------------------------------------------------- AC-5

  test('AC-5 A close leaves the stored panel [P1, P1, P2] and its counts as they were; only the fields the action sets today changed', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(180_000);
    for (const c of CLOSES) {
      const t = stored(70, REPEAT(), { at: c.at });
      const r = act(W.recruiter, CAND, ivId(70), c.body(), t);
      expect(statusOf(r), `${c.name}: 200 (${say(r)})`).toBe(200);
      const before = storedRow(t, 70);
      const after = storedRow(r.tables, 70);
      expect.soft(after?.['panelMemberIds'], `${c.name}: the stored panel is still [P1, P1, P2]`).toEqual(REPEAT());
      expect.soft(after?.['votesRequired'], `${c.name}: votesRequired unchanged`).toBe(before?.['votesRequired']);
      expect.soft(after?.['PANEL_FEEDBACK_PENDING_COUNT'], `${c.name}: PANEL_FEEDBACK_PENDING_COUNT unchanged`).toBe(before?.['PANEL_FEEDBACK_PENDING_COUNT']);
      const t2 = stored(70, CLEAN(), { at: c.at });
      const r2 = act(W.recruiter, CAND, ivId(70), c.body(), t2);
      expect.soft(changedFields(before, after), `${c.name}: the fields that changed are those the same action changes without the repeat`).toEqual(changedFields(storedRow(t2, 70), storedRow(r2.tables, 70)));
    }
  });

  // ---------------------------------------------------------------- AC-6

  test('AC-6 No repeat, no change: the four actions on [P1, P2] write one feedback-due item per person, answer as today and queue one email per person', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(240_000);
    for (const c of CLOSES) {
      const r = act(W.recruiter, CAND, ivId(80), c.body(), stored(80, CLEAN(), { at: c.at }));
      answer(r, c.status, ivId(80), c.name);
      const items = txItems(r, c.name);
      noRepeatedKeys(items, c.name);
      expect.soft(sortedDue(items), `${c.name}: one DONE update per panel person`).toEqual([`Update ${P.p1} DONE/${c.status}`, `Update ${P.p2} DONE/${c.status}`].sort());
      expect.soft(kindOf(items[0]), `${c.name}: the interview row's update comes first`).toBe('Update');
      expect.soft(dueItems(items).map((d) => d.person), `${c.name}: in the stored panel's order`).toEqual(CLEAN());
      const back = act(W.recruiter, CAND, ivId(83), c.body(), stored(83, [P.p2, P.p1], { at: c.at }));
      expect.soft(dueItems(txItems(back, `${c.name} on [P2, P1]`)).map((d) => d.person), `${c.name} on [P2, P1]: in the stored panel's order`).toEqual([P.p2, P.p1]);
      expect.soft(storedRow(r.tables, 80)?.['panelMemberIds'], `${c.name}: the stored panel`).toEqual(CLEAN());
      if (c.name === 'cancel') expect.soft(mails(r).filter((m) => m.startsWith('E5P')), 'cancel: one E5P each').toEqual([`E5P -> ${PEOPLE.p1.email}`, `E5P -> ${PEOPLE.p2.email}`].sort());
      else expect.soft(mails(r), `${c.name}: no email`).toEqual([]);
      oncePerTemplate(r, c.name);
      namesOnce(r, c.name);
    }
    const r = act(W.recruiter, CAND, ivId(81), RES({ panel: [P.p2, P.p3] }), stored(81, CLEAN()));
    answer(r, 'SCHEDULED', ivId(81), 'reschedule');
    const items = txItems(r, 'reschedule');
    noRepeatedKeys(items, 'reschedule');
    expect.soft(sortedDue(items), 'reschedule: as today').toEqual([`Put ${P.p2} OPEN`, `Put ${P.p3} OPEN`, `Update ${P.p1} DONE/REMOVED`].sort());
    expect.soft(storedRow(r.tables, 81)?.['removed_panel_ids'], 'reschedule: removed_panel_ids').toEqual([P.p1]);
    expect.soft(mails(r).filter((m) => /^E(1|4P|6P) /.test(m)), 'reschedule: E6P to P1, E4P to P2, E1 to P3').toEqual([`E1 -> ${PEOPLE.p3.email}`, `E4P -> ${PEOPLE.p2.email}`, `E6P -> ${PEOPLE.p1.email}`].sort());
    oncePerTemplate(r, 'reschedule');
    namesOnce(r, 'reschedule');
    const timeOnly = act(W.recruiter, CAND, ivId(82), RES({ at: zoned(H(50)) }), stored(82, CLEAN()));
    answer(timeOnly, 'SCHEDULED', ivId(82), 'time-only reschedule');
    expect.soft(dueItems(txItems(timeOnly, 'time-only reschedule')), 'time-only reschedule: no feedback-due item').toEqual([]);
    expect.soft(mails(timeOnly).filter((m) => m.startsWith('E4P')), 'time-only reschedule: one E4P each').toEqual([`E4P -> ${PEOPLE.p1.email}`, `E4P -> ${PEOPLE.p2.email}`].sort());
  });

  // ---------------------------------------------------------------- AC-7

  test('AC-7 int01.mjs act makes iv.panelMemberIds unique once, after the ownership check and before the first feedback-due item', async ({}, testInfo) => {
    once(testInfo.project.name);
    const src = readFileSync(join(REPO, 'lambda', 'scheduleInterview', 'int01.mjs'), 'utf8');
    const start = src.indexOf('export function act(');
    expect(start, 'int01.mjs has export function act(').toBeGreaterThanOrEqual(0);
    const rest = src.slice(start);
    const end = rest.search(/\n}\n/);
    const body = end >= 0 ? rest.slice(0, end) : rest;
    const owns = body.indexOf('ownsRow(iv');
    expect(owns, 'act checks ownsRow(iv, ...)').toBeGreaterThanOrEqual(0);
    const firstItem = Math.min(...['FD.doneItem(', 'FD.openItem('].map((s) => { const i = body.indexOf(s, owns); return i < 0 ? Infinity : i; }));
    expect(Number.isFinite(firstItem), 'act builds feedback-due items after the ownership check').toBe(true);
    const between = body.slice(owns, firstItem);
    const sets = [...between.matchAll(/new Set\(\s*iv\.panelMemberIds\b/g)];
    expect.soft(sets.length, 'exactly one new Set( on iv.panelMemberIds between the ownership check and the first feedback-due item').toBe(1);
    const all = [...body.matchAll(/new Set\(\s*iv\.panelMemberIds\b/g)];
    expect.soft(all.length, 'and no other one in act').toBe(1);
    const before = body.slice(0, owns);
    expect.soft(/new Set\(\s*iv\.panelMemberIds\b/.test(before), 'none before the ownership check').toBe(false);
  });
});

