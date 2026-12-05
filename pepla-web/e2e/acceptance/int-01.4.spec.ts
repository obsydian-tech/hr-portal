import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { ON_DEV, expect, test } from './support/fixtures';

/**
 * INT-01.4 · The dev seed closes the feedback-due rows it orphans (child lock on INT-01; Card A of the feedback-due 200-row cut).
 * Spec: /mnt/project-files/onboarding-cards/specs/FEEDBACK-DUE-200-CUT.md, section 3, Card A (rules A1 to A6, tests T-A1 to T-A6).
 * Kit and bar: /mnt/project-files/onboarding-cards/int-01.4/. Green tier, short lane, dev seed only.
 *
 * Each run of the INT-01 dev test books interviews on the INT-01 dev candidate, and every booking writes one OPEN feedback-due row
 * (FEEDBACK_DUE#<company>#<person> / CANDIDATE#<candidate>#INTERVIEW#<interview>) for each panel member. The next seed run deletes
 * every row under the candidate, the interviews included, and never closes those rows. They pile up until the feedback-due list
 * cuts at 200 (REC-UI-03 AC-13 red on pepla-dev). seed_int01 must close them: put_item each orphan back as DONE, done_reason
 * SEED_RESET, every other field kept, nothing deleted, company A only.
 *
 * How: scripts/ci/seed-dev.py is loaded with a fake boto3 (support/int-01.4/seed-run.py) and seed_int01(ddb, company A, (panel 1,
 * panel 2)) runs twice on one in-memory world. A query page holds at most 50 key matches, so a reader that does not follow pages
 * misses rows. Nothing reaches AWS. No dev test: the existing REC-UI-03 AC-13 on pepla-dev is this card's dev proof (spec item 9).
 *
 * The world (all made up):
 *  - Panel logins P1 and P2 (the two subs the seed passes); P3 is on an old interview whose row sorts first under the candidate (it
 *    is gone once the existing delete runs, so the interviews must be read BEFORE the delete, rule A1); P4 is on an old interview
 *    whose row is on the second page of the candidate's rows (rule A1: follow pages).
 *  - Under the candidate: SAGA, the seed's own past and future interviews, and 55 old interviews (iv-old-000 to 054).
 *  - Orphan OPEN rows (must come out DONE): P1 250 rows for interviews already gone (iv-gone-000 to 249) and 55 for the old
 *    interviews; P2 20 gone and 55 old; P3 one (iv-old-000); P4 one (iv-old-054). 382 in all.
 *  - Rows that must stay byte for byte: P1/P2 OPEN rows of the seed's own past and future interviews; P1 DONE rows under the
 *    candidate; OPEN rows of three other candidates (one id starts with the dev candidate's id); company B's OPEN rows for the
 *    dev candidate.
 */

const REPO = resolve(__dirname, '..', '..', '..');
const SEED = join(REPO, 'scripts', 'ci', 'seed-dev.py');
const STATE = 'talent-flow-state';
const IDS = JSON.parse(readFileSync(join(__dirname, 'support', 'int-01', 'dev-ids.json'), 'utf8')) as Record<string, string>;
const CID = IDS['candidate'];
const A = 'ten_int014companyaaaaaaaaaaa';
const B = 'ten_b2e2ec0mpanyb00000000000da';
const P1 = 'sub-int014-panel-emp-0001';
const P2 = 'sub-int014-panel-it-0002';
const P3 = 'sub-int014-first-row-0003';
const P4 = 'sub-int014-page-two-0004';
const OLD_STAMP = '2026-11-20T08:00:00.000Z';
const OTHER_CIDS = ['CAND-AAAAINT014OTHERAAAAAAAAA1', `${CID}X`, 'CAND-ZZZZINT014OTHERZZZZZZZZZ9'];

type AV = Record<string, any>;
type Item = Record<string, AV>;
const S = (s: string) => ({ S: s });
const pad = (n: number) => String(n).padStart(3, '0');
const due = (tenant: string, person: string, cid: string, iv: string, state: 'OPEN' | 'DONE', n: number): Item => {
  const item: Item = {
    PK: S(`FEEDBACK_DUE#${tenant}#${person}`), SK: S(`CANDIDATE#${cid}#INTERVIEW#${iv}`), tenant_id: S(tenant), person_id: S(person),
    interview_id: S(iv), candidate_id: S(cid), state: S(state), updated_at: S(OLD_STAMP), row_marker: S(`int014-row-${n}`),
  };
  if (state === 'DONE') item['done_reason'] = S('CANCELLED');
  return item;
};
const keyOf = (i: Item) => `${i['PK']?.S}|${i['SK']?.S}`;

/** Builds the world and the two lists the tests judge: the rows that must close and the rows that must stay as they are. */
function buildWorld() {
  const rows: Item[] = [];
  const close: Item[] = [];
  const keep: Item[] = [];
  let n = 0;
  const add = (i: Item, list: Item[] | null) => { rows.push(i); if (list) list.push(i); };
  const cpk = `CANDIDATE#${CID}`;
  const interview = (iv: string, panel: string[]): Item => ({
    PK: S(cpk), SK: S(`INTERVIEW#${iv}`), interviewId: S(iv), candidateId: S(CID), tenant_id: S(A), interviewType: S('TECHNICAL'),
    status: S('SCHEDULED'), scheduledAt: S(OLD_STAMP), sequence: { N: '1' }, panelMemberIds: { L: panel.map(S) }, createdAt: S(OLD_STAMP),
  });
  add({ PK: S(cpk), SK: S('SAGA'), candidateId: S(CID), tenant_id: S(A), currentStage: S('INTERVIEW') }, null);
  add(interview(IDS['pastInterview'], [P1, P2]), null);
  add(interview(IDS['futureInterview'], [P1, P2]), null);
  for (let i = 0; i < 55; i++) {
    const extra = i === 0 ? [P3] : i === 54 ? [P4] : [];
    add(interview(`iv-old-${pad(i)}`, [P1, P2, ...extra]), null);
  }
  for (let i = 0; i < 250; i++) add(due(A, P1, CID, `iv-gone-${pad(i)}`, 'OPEN', n++), close);
  for (let i = 0; i < 20; i++) add(due(A, P2, CID, `iv-gone-${pad(i)}`, 'OPEN', n++), close);
  for (const p of [P1, P2]) for (let i = 0; i < 55; i++) add(due(A, p, CID, `iv-old-${pad(i)}`, 'OPEN', n++), close);
  add(due(A, P3, CID, 'iv-old-000', 'OPEN', n++), close);
  add(due(A, P4, CID, 'iv-old-054', 'OPEN', n++), close);
  for (const p of [P1, P2]) for (const iv of [IDS['pastInterview'], IDS['futureInterview']]) add(due(A, p, CID, iv, 'OPEN', n++), keep);
  for (let i = 0; i < 5; i++) add(due(A, P1, CID, `iv-gone-done-${pad(i)}`, 'DONE', n++), keep);
  for (const p of [P1, P2, P3, P4]) for (const c of OTHER_CIDS) add(due(A, p, c, `iv-other-${p.slice(-4)}`, 'OPEN', n++), keep);
  for (const p of [P1, P2, P3]) for (const iv of ['iv-gone-000', 'iv-old-000']) add(due(B, p, CID, iv, 'OPEN', n++), keep);
  return { rows, close, keep };
}

type Call = { op: string; TableName?: string; Key?: Item; Item?: Item; KeyConditionExpression?: string; ExpressionAttributeValues?: Record<string, AV> };
type Run = { calls: Call[]; stdout: string; error: string | null; t0: number; t1: number; tables: Record<string, Item[]> };
let cached: { error: string | null; runs: Run[]; stderr: string; world: ReturnType<typeof buildWorld> } | undefined;
function seedTwice() {
  if (cached) return cached;
  const world = buildWorld();
  const dir = mkdtempSync(join(tmpdir(), 'int-01.4-'));
  writeFileSync(join(dir, 'world.json'), JSON.stringify({ tenant: A, panel: [P1, P2], tables: { [STATE]: world.rows } }));
  const r = spawnSync('python3', ['-I', join(__dirname, 'support', 'int-01.4', 'seed-run.py'), SEED, join(dir, 'world.json'), join(dir, 'out.json')], { encoding: 'utf8', timeout: 120_000 });
  const out = existsSync(join(dir, 'out.json')) ? JSON.parse(readFileSync(join(dir, 'out.json'), 'utf8')) : { error: `seed-run wrote nothing (exit ${r.status})`, runs: [] };
  cached = { error: out.error, runs: out.runs ?? [], stderr: `${r.stderr ?? ''}`.slice(0, 2000), world };
  return cached;
}
const rowsAfter = (run: Run | undefined) => new Map((run?.tables?.[STATE] ?? []).map((i) => [keyOf(i), i] as const));
const isDue = (k: string | undefined) => (k ?? '').startsWith('FEEDBACK_DUE#');
/** The DynamoDB key a call names (Key, or the key of Item). */
const callKey = (c: Call) => (c.Key ? c.Key['PK']?.S : c.Item ? c.Item['PK']?.S : undefined);
/** How many of the rows that must close came out DONE with SEED_RESET (the precondition each guard test leans on). */
function closedCount(run: Run | undefined, world: ReturnType<typeof buildWorld>) {
  const after = rowsAfter(run);
  return world.close.filter((i) => after.get(keyOf(i))?.['state']?.S === 'DONE' && after.get(keyOf(i))?.['done_reason']?.S === 'SEED_RESET').length;
}
const once = (project: string) => test.skip(project !== 'desktop-1280', 'Seed check: once, at one width (no screen in this card).');
const ran = (c: NonNullable<typeof cached>) => {
  expect(c.error, `the seed file loads and has seed_int01 (${c.stderr})`).toBeNull();
  expect(c.runs.length, 'the seed ran twice').toBe(2);
  expect(c.runs[0].error, 'run 1 ends without an error').toBeNull();
  expect(c.runs[1].error, 'run 2 ends without an error').toBeNull();
};

test.describe('INT-01.4 · The dev seed closes the feedback-due rows it orphans', () => {
  test.skip(ON_DEV, 'No-backend run only: it runs the seed against a fake boto3.');

  // ---------------------------------------------------------------- AC-1 (T-A1, rules A1, A2)
  test('AC-1 Every orphan OPEN row of the dev candidate (panel logins P1 and P2, and the panel members of the interviews the seed deletes) comes out DONE, done_reason SEED_RESET, updated_at of this run, same key, every other field kept', ({}, testInfo) => {
    once(testInfo.project.name);
    const c = seedTwice();
    ran(c);
    const run = c.runs[0];
    const after = rowsAfter(run);
    const wrong: string[] = [];
    for (const before of c.world.close) {
      const got = after.get(keyOf(before));
      if (!got) { wrong.push(`${keyOf(before)}: gone`); continue; }
      const { state: s, updated_at: u, done_reason: d, ...rest } = got;
      const { state: _s, updated_at: _u, ...was } = before;
      if (s?.S !== 'DONE') wrong.push(`${keyOf(before)}: state ${JSON.stringify(s)}`);
      if (d?.S !== 'SEED_RESET') wrong.push(`${keyOf(before)}: done_reason ${JSON.stringify(d)}`);
      const t = Date.parse(u?.S ?? '');
      if (!(t >= run.t0 * 1000 - 2000 && t <= run.t1 * 1000 + 2000)) wrong.push(`${keyOf(before)}: updated_at ${JSON.stringify(u)} is not this run`);
      if (JSON.stringify(rest, Object.keys(rest).sort()) !== JSON.stringify(was, Object.keys(was).sort())) wrong.push(`${keyOf(before)}: other fields changed ${JSON.stringify(rest)}`);
    }
    expect(wrong.slice(0, 10), `${wrong.length} of ${c.world.close.length} orphan rows not closed as asked`).toEqual([]);
    const byWho = (p: string) => c.world.close.filter((i) => i['PK'].S === `FEEDBACK_DUE#${A}#${p}`).length - c.world.close.filter((i) => i['PK'].S === `FEEDBACK_DUE#${A}#${p}` && after.get(keyOf(i))?.['state']?.S !== 'DONE').length;
    expect.soft(byWho(P3), 'P3 (on an old interview whose row the existing delete removes first): its row is closed, so the interviews are read before the delete').toBe(1);
    expect.soft(byWho(P4), 'P4 (on an old interview on the second page of the candidate\'s rows): its row is closed, so the interview read follows pages').toBe(1);
  });

  // ---------------------------------------------------------------- AC-2 (T-A2, rule A2: all pages)
  test('AC-2 More than one page: all 305 orphan OPEN rows of P1 (250 for interviews already gone, 55 for old ones; 50 to a page) are closed, none left OPEN under the dev candidate apart from the seed\'s own two interviews', ({}, testInfo) => {
    once(testInfo.project.name);
    const c = seedTwice();
    ran(c);
    const after = rowsAfter(c.runs[0]);
    const p1 = c.world.close.filter((i) => i['PK'].S === `FEEDBACK_DUE#${A}#${P1}`);
    expect(p1.length, 'the world has 305 orphan rows for P1').toBe(305);
    expect(p1.filter((i) => after.get(keyOf(i))?.['state']?.S === 'DONE').length, 'P1: all 305 closed').toBe(305);
    const ownIvs = new Set([IDS['pastInterview'], IDS['futureInterview']]);
    const stillOpen = [...after.values()].filter((i) => i['PK']?.S?.startsWith(`FEEDBACK_DUE#${A}#`) && i['SK']?.S?.startsWith(`CANDIDATE#${CID}#INTERVIEW#`)
      && i['state']?.S === 'OPEN' && !ownIvs.has(i['SK'].S.split('#INTERVIEW#')[1]));
    expect(stillOpen.map(keyOf).slice(0, 10), `company A rows of the dev candidate still OPEN after run 1 (${stillOpen.length})`).toEqual([]);
  });

  // ---------------------------------------------------------------- AC-3 (T-A3, rules A2, A4)
  test('AC-3 Untouched, byte for byte and with no write: rows of the seed\'s own past and future interviews, DONE rows, rows of every other candidate (one id starts with the dev candidate\'s id) and company B\'s rows', ({}, testInfo) => {
    once(testInfo.project.name);
    const c = seedTwice();
    ran(c);
    expect(closedCount(c.runs[0], c.world), 'precondition: the seed closed the orphan rows').toBe(c.world.close.length);
    for (const [i, run] of c.runs.entries()) {
      const after = rowsAfter(run);
      const changed = c.world.keep.filter((k) => JSON.stringify(after.get(keyOf(k))) !== JSON.stringify(k)).map(keyOf);
      expect.soft(changed.slice(0, 10), `run ${i + 1}: rows that must stay exactly as they were (${changed.length} changed or gone)`).toEqual([]);
      const keepKeys = new Set(c.world.keep.map(keyOf));
      const written = run.calls.filter((x) => x.op !== 'query' && x.op !== 'get_item' && (x.Item || x.Key) && keepKeys.has(keyOf((x.Item ?? x.Key) as Item))).map((x) => `${x.op} ${keyOf((x.Item ?? x.Key) as Item)}`);
      expect.soft(written.slice(0, 10), `run ${i + 1}: no write call names a row that must stay (${written.length})`).toEqual([]);
    }
  });

  // ---------------------------------------------------------------- AC-4 (T-A4, rules A3, A4)
  test('AC-4 Closing is put_item only: no delete_item, update_item, batch or transaction on any FEEDBACK_DUE# key, no scan, no call outside query, get_item, put_item and delete_item; feedback-due reads stay in company A', ({}, testInfo) => {
    once(testInfo.project.name);
    const c = seedTwice();
    ran(c);
    expect(closedCount(c.runs[0], c.world), 'precondition: the seed closed the orphan rows').toBe(c.world.close.length);
    for (const [i, run] of c.runs.entries()) {
      const ops = [...new Set(run.calls.map((x) => x.op))].sort();
      expect.soft(ops.filter((o) => !['query', 'get_item', 'put_item', 'delete_item'].includes(o)), `run ${i + 1}: no call the seed's role may not already make (scan, update_item, batch_write_item, transact_write_items, ...)`).toEqual([]);
      const dueWrites = run.calls.filter((x) => x.op !== 'query' && x.op !== 'get_item' && x.op !== 'put_item' && JSON.stringify(x).includes('FEEDBACK_DUE#'));
      expect.soft(dueWrites.map((x) => x.op), `run ${i + 1}: nothing but put_item writes a FEEDBACK_DUE# row`).toEqual([]);
      const dueReads = run.calls.filter((x) => x.op === 'query' && Object.values(x.ExpressionAttributeValues ?? {}).some((v) => `${v?.S ?? ''}`.startsWith('FEEDBACK_DUE#')));
      const outside = dueReads.filter((x) => !Object.values(x.ExpressionAttributeValues ?? {}).some((v) => `${v?.S ?? ''}`.startsWith(`FEEDBACK_DUE#${A}#`)));
      expect.soft(outside.map((x) => JSON.stringify(x.ExpressionAttributeValues)).slice(0, 5), `run ${i + 1}: every feedback-due read is a company A partition`).toEqual([]);
      const deletes = run.calls.filter((x) => x.op === 'delete_item').map((x) => callKey(x)).filter((k) => k !== `CANDIDATE#${CID}`);
      expect.soft(deletes.slice(0, 5), `run ${i + 1}: delete_item only on the dev candidate's own rows, as today`).toEqual([]);
    }
    const dueOnB = [...rowsAfter(c.runs[1]).values()].filter((i) => isDue(i['PK']?.S) && i['PK'].S.startsWith(`FEEDBACK_DUE#${B}#`)).length;
    expect.soft(dueOnB, 'company B still has its 6 rows').toBe(6);
  });

  // ---------------------------------------------------------------- AC-5 (T-A5, repeatable)
  test('AC-5 Repeatable: the second run closes nothing (no FEEDBACK_DUE# write at all) and every feedback-due row after it is exactly as after the first run', ({}, testInfo) => {
    once(testInfo.project.name);
    const c = seedTwice();
    ran(c);
    expect(closedCount(c.runs[0], c.world), 'precondition: run 1 closed the orphan rows').toBe(c.world.close.length);
    const writes = c.runs[1].calls.filter((x) => x.op !== 'query' && x.op !== 'get_item' && isDue(callKey(x)));
    expect.soft(writes.map((x) => `${x.op} ${keyOf((x.Item ?? x.Key) as Item)}`).slice(0, 10), `run 2: FEEDBACK_DUE# writes (${writes.length})`).toEqual([]);
    const dueOf = (run: Run) => [...rowsAfter(run).values()].filter((i) => isDue(i['PK']?.S)).map((i) => JSON.stringify(i, Object.keys(i).sort())).sort();
    const [one, two] = [dueOf(c.runs[0]), dueOf(c.runs[1])];
    expect.soft(two.length, 'same number of feedback-due rows after run 2').toBe(one.length);
    expect.soft(two.filter((x) => !one.includes(x)).slice(0, 5), 'feedback-due rows that differ after run 2').toEqual([]);
  });

  // ---------------------------------------------------------------- AC-6 (T-A6, rule A4: one count line, nothing else)
  test('AC-6 Output: a line with the number of rows closed (382 on run 1), and no person sub, candidate or interview id, company id or email in anything either run prints', ({}, testInfo) => {
    once(testInfo.project.name);
    const c = seedTwice();
    ran(c);
    expect(closedCount(c.runs[0], c.world), 'precondition: run 1 closed the orphan rows').toBe(c.world.close.length);
    expect.soft(c.runs[0].stdout.split('\n').some((l) => /(^|\D)382(\D|$)/.test(l)), `run 1 prints the count of rows closed (382): ${JSON.stringify(c.runs[0].stdout.slice(0, 300))}`).toBe(true);
    const printed = c.runs.map((r) => r.stdout).join('\n');
    const secret = [P1, P2, P3, P4, CID, A, B, 'iv-gone-', 'iv-old-', IDS['pastInterview'], IDS['futureInterview'], 'FEEDBACK_DUE#', 'CANDIDATE#', '@'];
    expect(secret.filter((s) => printed.includes(s)), 'nothing printed names a person, candidate, interview, company or email').toEqual([]);
  });
});
