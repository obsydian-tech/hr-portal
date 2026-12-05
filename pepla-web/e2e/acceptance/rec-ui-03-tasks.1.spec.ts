import { ON_DEV, expect, test } from './support/fixtures';
import { answerSchema, checker, readDoc, type Doc } from './support/rec-14/schema';
import { candidateRow } from './support/rec-15/world';
import { R } from './support/rec-04/roles';
import {
  H, K as K01, P, SUB, TABLE, W, awsOf, bodyOf, describe, interviewRow, logsOf, statusOf, voteRow, withRows, type Caller, type Row, type Run, type Tables,
} from './support/int-01/world';
import { A, B, ROUTE_DUE, due, duePk, dueRow, listPks, plain, world } from './support/rec-ui-03-tasks/world';

/**
 * REC-UI-03 server, child lock .1 · The feedback-due list counts owed interviews toward 200, not rows (red). Card B of
 * /mnt/project-files/onboarding-cards/specs/FEEDBACK-DUE-200-CUT.md (rules B1 to B5, tests T-B1 to T-B4). Review page:
 * /mnt/project-files/onboarding-cards/rec-ui-03-tasks.1/REC-UI-03-tasks.1-tests-for-review.md (the bar).
 *
 * Why: lambda/submitVote/feedback-due.mjs stops after 200 OPEN rows and only then drops the ones that are not owed, so 200 stale OPEN rows
 * that sort first hide every owed interview (dev red REC-UI-03 AC-13, 5 Dec). After this card the list stops at 200 OWED items, reads at
 * most 1,000 OPEN rows per call (ROW_BUDGET), and says more: true when it stopped early and another OPEN row follows.
 *
 * The runs are the real submitVote handler on REC-14's fake AWS over INT-01's world, through rec-ui-03-tasks' due() (unchanged). The
 * fake answers a Query's rows in the order they were added; every test adds the feedback-due rows sorted by SK, so that order is also
 * DynamoDB's key order. With queryPageSize the fake cuts a Query into pages of that many key matches (the filter runs after the cut).
 * Nothing calls AWS or any AI. Nothing here has a screen width: each test runs once, at 1280. No dev test: REC-UI-03 AC-13 on pepla-dev
 * already covers the real login (spec, Card B).
 *
 * Pinned by the test writer where the spec is silent (review page, W-1 to W-5):
 *  - W-1 "Rows read" is the OPEN rows the list takes to judge. Each judged row costs one GetItem of its interview row (today's check
 *    order), so the tests count GetItem calls on INTERVIEW# keys; the list Query items handed back are allowed one page past the budget.
 *  - W-2 The budget is exactly 1,000 OPEN rows: 1,000 OPEN rows are all judged, the 1,001st is not.
 *  - W-3 DONE rows never count toward the budget or toward the 200 (they are filtered out, as today).
 *  - W-4 The 200 listed are the first 200 owed in key order (rule 4.2 of the REC-UI-03 spec, now counted over owed items).
 *  - W-5 After the 200th owed item, "more" is not pinned when only rows that are not owed follow (spec B3 reads either way).
 */

const once = (projectName: string) => {
  test.skip(ON_DEV, 'No-backend run only: it runs the code against a fake AWS.');
  test.skip(projectName !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
};

const PAGE = { queryPageSize: 50 };
const PAST = H(-2);
const FUT = H(24);
const ITEM_KEYS = ['at', 'candidate_first', 'candidate_last', 'due_at', 'interview_id', 'kind', 'role_title', 'type'];
const sorted = <T>(a: Iterable<T>) => [...a].sort();
/** Interview ids of this file (their own number range, so no clash with rec-ui-03-tasks' own). */
const iv = (n: number) => `1a7e3100-0000-4000-8000-${String(n).padStart(12, '0')}`;
/** A company A candidate whose id sorts before every other candidate of the world (so rows pointing at it come first in key order). */
const AWALK = 'CAND-01INT01AWALKAAAAAAAAAA1';
const K = { ...K01, awalk: AWALK };
const pB: Caller = { ...W.p1, name: 'p1\'s person id signed in with company B', company: 'B' as const };

let docCache: Doc | undefined;
const doc = () => (docCache ??= readDoc());

/** The kinds of OPEN row that are not owed (spec T-B1). Each one is a row the list must judge and leave out. */
type Stale = 'missing' | 'notStarted' | 'cancelled' | 'voted' | 'offPanel' | 'otherCompany';
const BIG: Stale[] = ['missing', 'notStarted', 'cancelled', 'offPanel', 'otherCompany'];
const ALL: Stale[] = ['missing', 'notStarted', 'cancelled', 'voted', 'offPanel', 'otherCompany'];

/**
 * `n` OPEN rows of company A's p1 that are not owed, cycling through `kinds`, with the rows they point at. Candidates bee (company B)
 * and book sort before fresh, so these rows come before every owed row below in key order.
 */
function stale(n: number, from: number, kinds: Stale[] = BIG): Row[] {
  const out: Row[] = [];
  for (let i = 0; i < n; i += 1) {
    const id = iv(from + i);
    const kind = kinds[i % kinds.length]!;
    if (kind === 'missing') out.push(dueRow(A, P.p1, K.book, id));
    if (kind === 'notStarted') out.push(interviewRow({ id, cand: K.book, at: FUT, panel: [P.p1] }), dueRow(A, P.p1, K.book, id));
    if (kind === 'cancelled') out.push(interviewRow({ id, cand: K.book, at: PAST, status: 'CANCELLED', panel: [P.p1] }), dueRow(A, P.p1, K.book, id));
    if (kind === 'voted') out.push(interviewRow({ id, cand: K.book, at: PAST, panel: [P.p1] }), voteRow(K.book, id, P.p1), dueRow(A, P.p1, K.book, id));
    if (kind === 'offPanel') out.push(interviewRow({ id, cand: K.book, at: PAST, panel: [P.p2] }), dueRow(A, P.p1, K.book, id));
    // Under company A's key, pointing at company B's interview (p1 is on its panel).
    if (kind === 'otherCompany') out.push(interviewRow({ id, cand: K.bee, company: B, at: PAST, panel: [P.p1] }), dueRow(A, P.p1, K.bee, id));
  }
  return out;
}
/** `n` interviews company A's p1 owes (started, SCHEDULED, on the panel, no vote), each with its OPEN row. */
function owed(n: number, from: number): { rows: Row[]; ids: string[] } {
  const ids = Array.from({ length: n }, (_x, i) => iv(from + i));
  return { ids, rows: ids.flatMap((id) => [interviewRow({ id, cand: K.fresh, at: PAST, panel: [P.p1] }), dueRow(A, P.p1, K.fresh, id)]) };
}
/** `n` DONE rows of p1 (finished work: they never count). */
const done = (n: number, from: number, cand = K.fresh) => Array.from({ length: n }, (_x, i) => dueRow(A, P.p1, cand, iv(from + i), 'DONE'));

/** The world with these rows: interview, vote and saga rows first, then every feedback-due row sorted by SK (DynamoDB's key order). */
function build(rows: Row[], t: Tables = world()): Tables {
  const isDue = (r: Row) => String(plain(r)['PK'] ?? '').startsWith('FEEDBACK_DUE#');
  const dueOnes = rows.filter(isDue).sort((a, b) => {
    const [x, y] = [plain(a), plain(b)];
    return String(x['PK']).localeCompare(String(y['PK'])) || (String(x['SK']) < String(y['SK']) ? -1 : String(x['SK']) > String(y['SK']) ? 1 : 0);
  });
  return withRows(withRows(t, rows.filter((r) => !isDue(r))), dueOnes);
}

/** A 200 answer of the list, checked against rule 5's keys and the API file. */
function listed(label: string, r: Run): { items: any[]; more: boolean } {
  expect(statusOf(r), `${label}: 200 (${describe(r)})`).toBe(200);
  const b = bodyOf(r) ?? {};
  expect.soft(sorted(Object.keys(b)), `${label}: the answer is { items, more }`).toEqual(['items', 'more']);
  for (const it of b.items ?? []) expect.soft(sorted(Object.keys(it)), `${label}: each item has exactly rule 5's keys`).toEqual(ITEM_KEYS);
  expect.soft(checker(doc()).check(answerSchema(doc(), ROUTE_DUE, 200), b), `${label}: the answer passes api/openapi.yaml`).toEqual([]);
  return { items: b.items ?? [], more: b.more };
}
const ids = (b: { items: any[] }) => b.items.map((i) => i.interview_id);
/** The interview rows the run read (one per judged row, W-1). */
const judged = (r: Run) => awsOf(r).filter((c: any) => c.service === 'dynamodb' && c.op === 'GetItem' && /^INTERVIEW#/.test(String(c.input?.Key?.SK?.S ?? '')));
/** The list Query calls of a run (on a FEEDBACK_DUE# key). */
const listQueries = (r: Run) => awsOf(r).filter((c: any) => c.service === 'dynamodb' && c.op === 'Query' && listPks({ calls: [c] } as any).length > 0);
const writes = (r: Run) => awsOf(r).filter((c: any) => c.service === 'dynamodb' && /^(PutItem|UpdateItem|DeleteItem|BatchWriteItem|TransactWriteItems|ExecuteStatement|BatchExecuteStatement)$/.test(c.op));
/** The read writes nothing and logs no person id, candidate id or interview id (REC-UI-03 AC-10 holds on every run here too). */
function quiet(r: Run, label: string, someIds: string[]) {
  expect.soft(writes(r).map((c: any) => c.op), `${label}: the read makes no write call`).toEqual([]);
  const logs = logsOf(r).join('\n');
  expect.soft([P.p1, P.p2, SUB.recA, K.book, K.fresh, K.bee, AWALK, ...someIds.slice(0, 20)].filter((x) => logs.includes(x)), `${label}: no person, candidate or interview id in a log line`).toEqual([]);
}
/** The test's own world is built as intended: the not-owed rows sort ahead of the owed ones. */
function ahead(t: Tables, owedIds: string[], label: string) {
  const mine = (t[TABLE.state] ?? []).map((r) => plain(r)).filter((x) => x['PK'] === duePk(A, P.p1) && x['state'] === 'OPEN');
  const first = mine.findIndex((x) => owedIds.includes(String(x['interview_id'])));
  return { open: mine.length, firstOwedAt: first, label };
}

test.describe('REC-UI-03 server .1 The feedback-due list counts owed interviews toward 200, not rows (GET /v1/feedback-due)', () => {
  // ---------------------------------------------------------------- AC-1 (T-B1)

  test('AC-1 Not-owed OPEN rows that sort first (no interview, not started, cancelled, voted, off the panel, another company\'s) do not use up the 200: the 3 owed behind 252 of them are listed, more false', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(300_000);
    const o = owed(3, 90_000);
    const t = build([...stale(252, 10_000, ALL), ...done(60, 80_000, K.book), ...o.rows]);
    const shape = ahead(t, o.ids, 'AC-1');
    expect([shape.open, shape.firstOwedAt], 'the world: 255 OPEN rows of p1, the first owed one is the 253rd').toEqual([255, 252]);
    for (const [label, opts] of [['one page', {}], ['pages of 50', PAGE]] as const) {
      const r = due(W.p1, t, {}, opts);
      const b = listed(`p1, ${label}`, r);
      expect.soft(sorted(ids(b)), `${label}: the 3 owed interviews are listed`).toEqual(sorted(o.ids));
      expect.soft(b.more, `${label}: more false (nothing else is owed and no OPEN row follows)`).toBe(false);
      const leaked = JSON.stringify(bodyOf(r) ?? {});
      expect.soft(['Bee', 'Bcompany', K.bee].filter((x) => leaked.includes(x)), `${label}: nothing of company B's candidate in the answer`).toEqual([]);
      expect.soft(listQueries(r).every((c: any) => listPks({ calls: [c] } as any).every((pk) => pk === duePk(A, P.p1))), `${label}: every list Query is on p1's own company A key`).toBe(true);
      quiet(r, label, o.ids);
    }
  });

  // ---------------------------------------------------------------- AC-2 (T-B2)

  test('AC-2 Row budget: 1,100 not-owed OPEN rows, then 1 owed: the call judges at most 1,000 rows, does not list the owed one, and answers more true', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(420_000);
    const o = owed(1, 91_000);
    const t = build([...stale(1_100, 20_000), ...done(300, 81_000, K.book), ...o.rows]);
    expect(ahead(t, o.ids, 'AC-2').firstOwedAt, 'the world: the owed row is the 1,101st OPEN row').toBe(1_100);
    for (const [label, opts] of [['one page', {}], ['pages of 50', PAGE]] as const) {
      const r = due(W.p1, t, {}, opts);
      const b = listed(`p1, ${label}`, r);
      expect.soft(judged(r).length, `${label}: at most 1,000 interview rows read (one per judged row)`).toBeLessThanOrEqual(1_000);
      expect.soft(judged(r).length, `${label}: and the budget is used, not cut at 200 rows as before`).toBeGreaterThanOrEqual(990);
      expect.soft(ids(b), `${label}: the owed row past the budget is not reached`).toEqual([]);
      expect.soft(b.more, `${label}: more true (stopped at the budget, more OPEN rows follow)`).toBe(true);
      if (opts === PAGE) {
        expect.soft(listQueries(r).length, `${label}: the list Query stops near the budget (at most 1,000 / 50 + 2 pages, not all 29)`).toBeLessThanOrEqual(22);
      }
      quiet(r, label, o.ids);
    }
  });

  // ---------------------------------------------------------------- AC-3 (W-2, W-3)

  test('AC-3 The budget is exactly 1,000 OPEN rows and DONE rows do not count: 997 not-owed then 3 owed are all listed (more false); 998 then 3 lists the first 2 (more true)', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(480_000);
    const o = owed(3, 92_000);
    // 400 DONE rows sit among the OPEN ones (under book, after the not-owed rows in key order) and after the owed ones (under screening).
    const doneRows = [...done(400, 82_000, K.book), ...done(100, 83_000, K.screening)];
    const fits = build([...stale(997, 30_000), ...doneRows, ...o.rows]);
    expect(ahead(fits, o.ids, 'AC-3').firstOwedAt, 'the world: the first owed row is the 998th OPEN row').toBe(997);
    for (const [label, opts] of [['one page', {}], ['pages of 50', PAGE]] as const) {
      const r = due(W.p1, fits, {}, opts);
      const b = listed(`997 + 3, ${label}`, r);
      expect.soft(sorted(ids(b)), `997 + 3, ${label}: all 3 owed listed (1,000 OPEN rows fit the budget; DONE rows do not count)`).toEqual(sorted(o.ids));
      expect.soft(b.more, `997 + 3, ${label}: more false (no OPEN row follows)`).toBe(false);
      quiet(r, `997 + 3, ${label}`, o.ids);
    }
    const over = build([...stale(998, 30_000), ...doneRows, ...o.rows]);
    for (const [label, opts] of [['one page', {}], ['pages of 50', PAGE]] as const) {
      const r = due(W.p1, over, {}, opts);
      const b = listed(`998 + 3, ${label}`, r);
      expect.soft(sorted(ids(b)), `998 + 3, ${label}: the 999th and 1,000th OPEN rows are judged and listed, the 1,001st is not`).toEqual(sorted(o.ids.slice(0, 2)));
      expect.soft(b.more, `998 + 3, ${label}: more true (stopped at the budget, an OPEN row follows)`).toBe(true);
      expect.soft(judged(r).length, `998 + 3, ${label}: at most 1,000 interview rows read`).toBeLessThanOrEqual(1_000);
    }
  });

  // ---------------------------------------------------------------- AC-4 (T-B3)

  test('AC-4 The 200 are owed items: 201 owed behind 150 not-owed lists the first 200 owed in key order with more true; exactly 200 owed behind 150 not-owed lists all 200 with more false', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(480_000);
    const o = owed(201, 93_000);
    const st = stale(150, 40_000);
    const t201 = build([...st, ...o.rows]);
    expect(ahead(t201, o.ids, 'AC-4').firstOwedAt, 'the world: the first owed row is the 151st OPEN row').toBe(150);
    for (const [label, opts] of [['one page', {}], ['pages of 50', PAGE]] as const) {
      const b = listed(`150 + 201, ${label}`, due(W.p1, t201, {}, opts));
      expect.soft(b.items.length, `150 + 201, ${label}: 200 items`).toBe(200);
      expect.soft(b.more, `150 + 201, ${label}: more true`).toBe(true);
      expect.soft(new Set(ids(b)).size, `150 + 201, ${label}: no interview twice`).toBe(b.items.length);
      expect.soft(sorted(ids(b)), `150 + 201, ${label}: the first 200 owed in key order (the 201st is the one left out)`).toEqual(sorted(o.ids.slice(0, 200)));
    }
    const o200 = { ids: o.ids.slice(0, 200), rows: owed(200, 93_000).rows };
    const t200 = build([...st, ...o200.rows, ...done(50, 84_000, K.screening)]);
    for (const [label, opts] of [['one page', {}], ['pages of 50', PAGE]] as const) {
      const r = due(W.p1, t200, {}, opts);
      const b = listed(`150 + 200, ${label}`, r);
      expect.soft([b.items.length, b.more], `150 + 200, ${label}: 200 items, more false (only DONE rows follow)`).toEqual([200, false]);
      expect.soft(sorted(ids(b)), `150 + 200, ${label}: every owed interview`).toEqual(sorted(o200.ids));
      quiet(r, `150 + 200, ${label}`, o200.ids);
    }
  });

  // ---------------------------------------------------------------- AC-5 (T-B4)

  test('AC-5 Company walk with the new cut: company B\'s caller with 250 of A\'s owed interviews planted under B\'s key gets only B\'s 3, after reading nothing of A but the interview rows; company A\'s caller with 250 of B\'s planted gets only A\'s 3', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(420_000);
    // 250 company A interviews p1 really owes (started, SCHEDULED, on the panel, candidate AWALK's saga is A's).
    const aIds = Array.from({ length: 250 }, (_x, i) => iv(50_000 + i));
    const sagaA = candidateRow(AWALK, { first: 'Awalk', last: 'Person', company: A, stage: 'INTERVIEW', role: R.fleet, hm: SUB.hmA, entered: 20 });
    const aRows = aIds.map((id) => interviewRow({ id, cand: AWALK, at: PAST, panel: [P.p1] }));
    // 3 company B interviews p1's id is on (candidate bee is B's).
    const bIds = [iv(95_000), iv(95_001), iv(95_002)];
    const bRows = bIds.map((id) => interviewRow({ id, cand: K.bee, company: B, at: PAST, panel: [P.p1] }));
    const t = build([
      sagaA, ...aRows, ...bRows,
      // Forged: under B's key, pointing at A's owed interviews (AWALK sorts before bee, so these come first).
      ...aIds.map((id) => dueRow(B, P.p1, AWALK, id)),
      ...bIds.map((id) => dueRow(B, P.p1, K.bee, id)),
      // Control: A's own rows for 3 of A's interviews.
      ...aIds.slice(0, 3).map((id) => dueRow(A, P.p1, AWALK, id)),
    ]);
    expect.soft(sorted(ids(listed('control: p1 in company A', due(W.p1, t)))), 'control: the planted interviews are really owed by p1 in company A').toEqual(sorted(aIds.slice(0, 3)));
    for (const [label, opts] of [['one page', {}], ['pages of 50', PAGE]] as const) {
      const r = due(pB, t, {}, opts);
      const b = listed(`p1's id in company B, ${label}`, r);
      expect.soft(sorted(ids(b)), `${label}: company B gets its own 3 and none of A's`).toEqual(sorted(bIds));
      expect.soft(b.more, `${label}: more false`).toBe(false);
      const text = JSON.stringify(bodyOf(r) ?? {});
      expect.soft(['Awalk', AWALK, ...aIds].filter((x) => text.includes(x)), `${label}: nothing of company A in the answer`).toEqual([]);
      expect.soft([...new Set(listPks(r))], `${label}: every list Query is on B's own key`).toEqual([duePk(B, P.p1)]);
      const ofA = awsOf(r).filter((c: any) => !JSON.stringify(c.input ?? {}).includes('FEEDBACK_DUE#') && JSON.stringify(c.input ?? {}).includes(`CANDIDATE#${AWALK}`));
      expect.soft([...new Set(ofA.map((c: any) => `${c.op} ${String(c.input?.Key?.SK?.S ?? '').replace(/#.*/, '#')}`))], `${label}: of A's candidate, only interview rows read by key`).toEqual(ofA.length ? ['GetItem INTERVIEW#'] : []);
      expect.soft(ofA.length, `${label}: at most one read per planted row`).toBeLessThanOrEqual(250);
      quiet(r, `company B, ${label}`, aIds);
    }
    // The other way: A's caller, 250 of B's interviews planted under A's key (bee sorts before fresh), then 3 owed of A's.
    const o = owed(3, 96_000);
    const bPlanted = Array.from({ length: 250 }, (_x, i) => iv(60_000 + i));
    const t2 = build([
      ...bPlanted.flatMap((id) => [interviewRow({ id, cand: K.bee, company: B, at: PAST, panel: [P.p1] }), dueRow(A, P.p1, K.bee, id)]),
      ...o.rows,
    ]);
    for (const [label, opts] of [['one page', {}], ['pages of 50', PAGE]] as const) {
      const r = due(W.p1, t2, {}, opts);
      const b = listed(`p1 in company A, ${label}`, r);
      expect.soft(sorted(ids(b)), `${label}: company A gets its own 3 and none of B's`).toEqual(sorted(o.ids));
      expect.soft(b.more, `${label}: more false`).toBe(false);
      const ofB = awsOf(r).filter((c: any) => !JSON.stringify(c.input ?? {}).includes('FEEDBACK_DUE#') && JSON.stringify(c.input ?? {}).includes(`CANDIDATE#${K.bee}`));
      expect.soft([...new Set(ofB.map((c: any) => `${c.op} ${String(c.input?.Key?.SK?.S ?? '').replace(/#.*/, '#')}`))], `${label}: of B's candidate, only interview rows read by key`).toEqual(ofB.length ? ['GetItem INTERVIEW#'] : []);
      quiet(r, `company A, ${label}`, bPlanted);
    }
  });
});
