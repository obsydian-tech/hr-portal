import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { load as yamlLoad } from 'js-yaml';
import { attributes, stripComments } from './support/infra-harness';
import { ON_DEV, expect, test } from './support/fixtures';
import { forgetSignIn } from './support/sign-in-again';
import {
  A, ARM_SCRIPT, B, DAILY_DIR, DAILY_HANDLER, DEV_ACCOUNT, DEV_CORE, EMPLOYEES, EVENTS_FILE, MGR, NOW, PROD_ACCOUNT, REPO, SCHEDULED, STREAM_DIR, TABLE, TODAY, TOMORROW,
  armDue, counts, daily, due, emp, employee, itemOf, job, keysIn, logObjects, logsNamed, pid, pk, plainRow, profile, record, row, rowsOf, shift, snapshot,
  stream, transactionKeys, withAttrs, writes, type Row, type Run,
} from './support/nh-371-daily/world';
import {
  DAILY_FN, DAILY_LINES, DAILY_LOG, SCHEDULE, STREAM_NEW_LINES, STREAM_OLD_LINES, blocksOf, dailyFunctions, dailyLabels, logGroupNames, norm, policyLines, read,
  settingsOf, squashed,
} from './support/nh-371-daily/terraform';

/**
 * NH-371 (ER-07) step B, the daily job and the manager-name refresh (spec onboarding-cards/specs/NH-371.md, D-371.21 to D-371.28, red).
 * One test per criterion, AC-15 to AC-22. AC-15 to AC-20 run the real handlers (lambda/peopleDaily, lambda/peopleChangeStream) and
 * scripts/people/arm-due.mjs in a fresh Node process against support/nh-371-daily/fake-aws: a core-people table whose indexes answer only
 * what infra/core-people.tf projects (due_dates: keys only), an employees table, transactions that refuse a stale version, a set clock that
 * can move with each call, and a Lambda context counting down from 120 s. AC-21 reads Terraform, the workflow and the files, and runs the
 * script. They run once, at 1280, with no browser. AC-22 is the one dev test (@pepla-dev). Nothing here calls Bedrock or any paid AI.
 *
 * What the tests fix that the spec leaves to the builder (the kit's note lists them): the handler is lambda/peopleDaily/index.mjs with
 * settings CORE_PEOPLE_TABLE and EMPLOYEES_TABLE; the stream reads the table name from CORE_PEOPLE_TABLE when it has it (the setting may be
 * added; nothing else may); the counts are the fields of the one PEOPLE_DAILY_DONE log line; a key whose item no longer holds that due_at
 * (the due list lags the table) is "already"; a key whose pk company differs from the item's tenant_id is "skipped", with no write;
 * arm-due.mjs takes no argument but --apply, reads the dev table names when CORE_PEOPLE_TABLE and TENANTS_TABLE are not set, and lists the
 * companies from the tenants table (the core-people table is never scanned).
 */
const once = (t: import('@playwright/test').TestInfo) => test.skip(t.project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at one width, before merge: it runs a handler or reads files.');
const show = (r: Run) => `${r.error ? JSON.stringify(r.error).slice(0, 900) : ''} ${r.logs.slice(-6).join(' | ').slice(0, 900)}`;
const P = (n: number, tag = 'd') => ({ id: pid(n, tag) });
const strip = (o: Record<string, any> | undefined, ...names: string[]) => (o ? Object.fromEntries(Object.entries(o).filter(([k]) => !names.includes(k))) : o);
const histFor = (r: Run, id: string, t = A) => rowsOf(r).filter((x) => x['pk']?.S === pk(id, t) && x['kind']?.S === 'HIST').map((x) => plainRow(x)!);
const noLeak = (r: Run, secrets: string[]) => secrets.filter((s) => r.logs.join('\n').includes(s));
async function eventsModule(): Promise<any> { return import(pathToFileURL(EVENTS_FILE).href); }
/** The event the stream makes for one change of an item (old row -> new row), as people-events.mjs maps it. */
async function eventOf(before: Row | undefined, after: Row) {
  const m = await eventsModule();
  return m.eventFor({ eventID: 'evt-check', eventName: before ? 'MODIFY' : 'INSERT', dynamodb: { NewImage: after, ...(before ? { OldImage: before } : {}) } });
}
const fullRow = (r: Run, key: string, sk: string) => rowsOf(r).find((x) => x['pk']?.S === key && x['sk']?.S === sk);

test.describe('NH-371 · ER-07 step B The daily job and the manager-name refresh', () => {
  test('AC-15 What it reads: one Query on due_dates per page (DUE, up to today, oldest first), never a Scan, another index or by_company; today is the UTC+2 date (22:10 UTC on 31 Dec is 1 Jan, 21:59 is still 31 Dec); a key for tomorrow is not read; a key with no company is skipped (PEOPLE_DAILY_BADKEY); 2,001 keys: 2,000 handled, PEOPLE_DAILY_CAPPED once, the next run handles the rest; it stops with 15 seconds of its time left', async ({}, testInfo) => {
    once(testInfo);
    test.setTimeout(300_000);
    // 1. What it reads, and what it does not.
    const p1 = P(1); const p2 = P(2);
    const badPk = 'TENANT#not-a-company#PERSON#0193c4d0-bad0-7000-8000-000000000001';
    const rows = [
      profile({ ...p1, employee_id: null, start: shift(TODAY, -3) }),
      profile({ ...p2, status: 'ACTIVE', employee_id: null, dueAt: null }), job(p2, TOMORROW, { dueAt: TOMORROW, title: 'Team Lead' }),
      row({ pk: badPk, sk: 'PROFILE', kind: 'PROFILE', tenant_id: A, person_id: 'x', status: 'NEW', first_name: 'Bad', last_name: 'Key', version: 1, start_date: TODAY, due: 'DUE', due_at: `${TODAY}#${badPk}#PROFILE` }),
    ];
    const r = daily({ rows, pageRows: 1 }, { ...SCHEDULED, today: '2030-01-01', detail: { today: '2030-01-01' } });
    expect(r.error, `the handler runs (${show(r)})`).toBeUndefined();
    const ops = [...new Set(r.dynamo.map((c) => c.op))];
    expect.soft(ops.filter((o) => !['Query', 'GetItem', 'UpdateItem', 'TransactWriteItems', 'PutItem'].includes(String(o))), 'no Scan, BatchGet, Delete or BatchWrite').toEqual([]);
    const dueQ = r.dynamo.filter((c) => c.op === 'Query' && c.input.IndexName === 'due_dates');
    expect(dueQ.length, 'it reads the due list').toBeGreaterThan(0);
    expect.soft(r.dynamo.filter((c) => c.op === 'Query' && c.input.IndexName && c.input.IndexName !== 'due_dates').map((c) => c.input.IndexName), 'no other index (no by_company, by_manager, by_signin)').toEqual([]);
    for (const q of r.dynamo.filter((c) => c.op === 'Query' && !c.input.IndexName)) {
      const vals = JSON.stringify(q.input.ExpressionAttributeValues ?? {});
      expect.soft(/"S":"TENANT#ten_[0-9a-z]{26}#PERSON#[^"#]+"/.test(vals) && !/FilterExpression/.test(JSON.stringify(Object.keys(q.input))), `a Query on the table reads one person's partition by its key (${vals.slice(0, 200)})`).toBe(true);
    }
    for (const q of dueQ) {
      expect.soft(q.table, 'on the core-people table').toBe(TABLE);
      expect.soft(Object.values(q.input.ExpressionAttributeValues ?? {}).some((v: any) => v?.S === 'DUE'), 'due = "DUE"').toBe(true);
      expect.soft(q.input.ScanIndexForward, 'oldest first').not.toBe(false);
      expect.soft(q.input.FilterExpression, 'the bound is in the key condition, not a filter').toBeUndefined();
      expect.soft((q.returned ?? []).every((d) => String(d) <= `${TODAY}#~`), 'every key it got back is dated today or earlier').toBe(true);
    }
    expect.soft(dueQ.length, 'page by page: with one key a page it asks again after the last key').toBeGreaterThanOrEqual(2);
    expect.soft(dueQ.slice(1).every((q) => q.input.ExclusiveStartKey), 'each later page starts after the last key').toBe(true);
    expect.soft(dueQ.flatMap((q) => q.returned ?? []).some((d) => String(d).startsWith(TOMORROW)), 'the key for tomorrow is not read').toBe(false);
    expect.soft(itemOf(r, pk(p2.id), 'PROFILE')?.job_title, 'tomorrow\'s line is not made current').toBe('Consultant');
    expect.soft(itemOf(r, pk(p1.id), 'PROFILE')?.status, 'a date planted in the event changes nothing: today is the clock\'s').toBe('ACTIVE');
    expect.soft(r.dynamo.filter((c) => keysIn(c).some((k) => k.includes('not-a-company'))).filter((c) => c.input.IndexName !== 'due_dates').length, 'the key with no company is never read or written').toBe(0);
    expect.soft(logsNamed(r, 'PEOPLE_DAILY_BADKEY').length, 'PEOPLE_DAILY_BADKEY is logged').toBeGreaterThan(0);
    expect.soft(logsNamed(r, 'PEOPLE_DAILY_CAPPED').length, 'not capped').toBe(0);

    // 2. Today is the date in UTC+2.
    const n = P(3);
    const ny = [profile({ ...n, employee_id: null, start: '2027-01-01', dueAt: '2027-01-01' })];
    const late = daily({ rows: ny, now: '2026-12-31T22:10:00.000Z' });
    expect.soft(itemOf(late, pk(n.id), 'PROFILE')?.status, `22:10 UTC on 31 Dec is 1 Jan in South Africa: the 1 Jan start moves (${show(late)})`).toBe('ACTIVE');
    const early = daily({ rows: ny, now: '2026-12-31T21:59:00.000Z' });
    expect.soft(itemOf(early, pk(n.id), 'PROFILE')?.status, '21:59 UTC is still 31 Dec: nothing moves').toBe('NEW');
    expect.soft(early.dynamo.filter((c) => c.input.IndexName === 'due_dates').flatMap((c) => c.returned ?? []), 'and the 1 Jan key is not read').toEqual([]);
    expect.soft(writes(early).length, 'and nothing is written').toBe(0);

    // 3. The cap: 2,001 keys.
    const many: Row[] = [];
    for (let i = 1; i <= 2001; i++) many.push(profile({ id: pid(i, 'cap'), employee_id: null, start: shift(TODAY, -40), dueAt: `${shift(TODAY, -40 + Math.floor((i - 1) / 60))}` }));
    const big = daily({ rows: many, pageRows: 700 });
    expect(big.error, `the 2,001 run ends (${show(big)})`).toBeUndefined();
    const left = rowsOf(big).filter((x) => x['sk']?.S === 'PROFILE' && x['status']?.S === 'NEW');
    expect.soft(rowsOf(big).filter((x) => x['sk']?.S === 'PROFILE' && x['status']?.S === 'ACTIVE').length, '2,000 are handled').toBe(2000);
    expect.soft(left.map((x) => x['person_id']?.S), 'the one left is the newest key (oldest first)').toEqual([pid(2001, 'cap')]);
    expect.soft(logsNamed(big, 'PEOPLE_DAILY_CAPPED').length, 'PEOPLE_DAILY_CAPPED once').toBe(1);
    expect.soft(counts(big)?.['read'], 'the count of keys read is 2,000').toBe(2000);
    const next = daily({ rows: rowsOf(big) });
    expect.soft(itemOf(next, pk(pid(2001, 'cap')), 'PROFILE')?.status, 'the next run handles the rest').toBe('ACTIVE');
    expect.soft(logsNamed(next, 'PEOPLE_DAILY_CAPPED').length, 'and is not capped').toBe(0);

    // 4. The time left: one second a call, 120 s to run.
    const slow: Row[] = [];
    for (let i = 1; i <= 80; i++) slow.push(profile({ id: pid(i, 'slw'), employee_id: null, start: shift(TODAY, -5), dueAt: shift(TODAY, -5) }));
    const s = daily({ rows: slow, msPerCall: 1000 });
    expect(s.error, `the slow run ends (${show(s)})`).toBeUndefined();
    const lastAt = Math.max(0, ...s.dynamo.map((c) => Number(c.at ?? 0)));
    expect.soft(lastAt, 'no call is made with less than 10 seconds left (it stops at 15)').toBeLessThanOrEqual(110_000);
    expect.soft(lastAt, 'and it does not stop with more than 25 seconds left').toBeGreaterThanOrEqual(95_000);
    expect.soft(logsNamed(s, 'PEOPLE_DAILY_CAPPED').length, 'PEOPLE_DAILY_CAPPED once').toBe(1);
    const done = rowsOf(s).filter((x) => x['sk']?.S === 'PROFILE' && x['status']?.S === 'ACTIVE').length;
    expect.soft(done > 20 && done < 80, `some were handled and some left for the next night (${done})`).toBe(true);
  });

  test('AC-16 New to Active: start reached and documents verified (or no case, or the case is missing or another company\'s) moves to Active with list_key, version + 1, no due keys, a status HIST line, origin daily, and the stream\'s person.updated; documents not verified re-arms to tomorrow and changes nothing else; a start still ahead re-arms to it; a person who is not New loses the keys and nothing else', async ({}, testInfo) => {
    once(testInfo);
    test.setTimeout(180_000);
    const v = P(1, 'new'); const inv = P(2, 'new'); const act = P(3, 'new'); const none = P(4, 'new'); const ahead = P(5, 'new');
    const active = P(6, 'new'); const gone = P(7, 'new'); const wd = P(8, 'new');
    const rows = [
      profile({ ...v, first: 'Ayanda', last: 'Khumalo', employee_id: 'emp-v', start: shift(TODAY, -10), dueAt: shift(TODAY, -10), version: 3 }),
      profile({ ...inv, employee_id: 'emp-inv', start: TODAY }),
      profile({ ...act, employee_id: 'emp-act', start: shift(TODAY, -2), dueAt: shift(TODAY, -2) }),
      profile({ ...none, employee_id: null, start: TODAY }),
      profile({ ...ahead, employee_id: 'emp-ahead', start: shift(TODAY, 20), dueAt: TODAY }),
      profile({ ...active, status: 'ACTIVE', employee_id: 'emp-active', start: shift(TODAY, -30), dueAt: shift(TODAY, -1) }),
      profile({ ...gone, status: 'LEFT', employee_id: 'emp-gone', dueAt: shift(TODAY, -1) }),
      profile({ ...wd, status: 'WITHDRAWN', employee_id: 'emp-wd', dueAt: shift(TODAY, -1) }),
    ];
    const emps = [employee('emp-v', A, 'VERIFIED'), employee('emp-inv', A, 'INVITED'), employee('emp-act', A, 'ACTIVE'), employee('emp-ahead', A, 'VERIFIED'), employee('emp-active', A, 'VERIFIED')];
    const r = daily({ rows, employees: emps });
    expect(r.error, `the handler runs (${show(r)})`).toBeUndefined();
    // Verified.
    const before = rows[0]!;
    const after = fullRow(r, pk(v.id), 'PROFILE');
    const a = plainRow(after);
    expect.soft([a?.status, a?.list_key, a?.version, a?.due, a?.due_at], 'verified: Active, the list order key, version + 1, no due keys').toEqual(['ACTIVE', 'ACTIVE#khumalo#ayanda', 4, undefined, undefined]);
    expect.soft([a?.origin, a?.changed_by, a?.changed_at], 'stamped by the daily job at the time it ran').toEqual(['daily', 'peopleDaily', NOW]);
    expect.soft(strip(a, 'status', 'list_key', 'version', 'due', 'due_at', 'origin', 'changed_by', 'changed_at'), 'nothing else on the record changes').toEqual(strip(plainRow(before), 'status', 'list_key', 'version', 'due', 'due_at', 'origin', 'changed_by', 'changed_at'));
    const h = histFor(r, v.id);
    expect.soft(h.map((x) => [x['field'], x['old'], x['new'], x['origin'], x['tenant_id'], x['changed_by_name']]), 'one status HIST line NEW to ACTIVE by Naleko, origin daily').toEqual([['status', 'NEW', 'ACTIVE', 'daily', A, 'Naleko']]);
    const ev = after ? await eventOf(before, after) : null;
    expect.soft([ev?.detailType, ev?.detail?.status_from, ev?.detail?.status_to], 'the stream makes person.updated with the status move').toEqual(['person.updated', 'NEW', 'ACTIVE']);
    // Not verified (INVITED, ACTIVE stage): re-armed to tomorrow, nothing else.
    for (const [p, i, name] of [[inv, 1, 'INVITED'], [act, 2, 'ACTIVE stage']] as const) {
      const was = plainRow(rows[i]!);
      const now = itemOf(r, pk(p.id), 'PROFILE');
      expect.soft(now?.due_at, `${name}: due_at re-armed to tomorrow`).toBe(due(TOMORROW, pk(p.id), 'PROFILE'));
      expect.soft(strip(now, 'due_at'), `${name}: status, version, changed_at and every other attribute unchanged`).toEqual(strip(was, 'due_at'));
      expect.soft(histFor(r, p.id).length, `${name}: no HIST line`).toBe(0);
    }
    // No case at all.
    expect.soft([itemOf(r, pk(none.id), 'PROFILE')?.status, itemOf(r, pk(none.id), 'PROFILE')?.due], 'no employee_id: Active, keys gone').toEqual(['ACTIVE', undefined]);
    // A start date still ahead.
    const ah = itemOf(r, pk(ahead.id), 'PROFILE');
    expect.soft(ah?.due_at, 'a start date still ahead: re-armed to the start date').toBe(due(shift(TODAY, 20), pk(ahead.id), 'PROFILE'));
    expect.soft(strip(ah, 'due_at'), 'and nothing else changes').toEqual(strip(plainRow(rows[4]!), 'due_at'));
    // Not New.
    for (const [p, i, name] of [[active, 5, 'ACTIVE'], [gone, 6, 'LEFT'], [wd, 7, 'WITHDRAWN']] as const) {
      expect.soft(itemOf(r, pk(p.id), 'PROFILE'), `${name} with a due key: the keys go, nothing else`).toEqual(strip(plainRow(rows[i]!), 'due', 'due_at'));
    }
    expect.soft(r.dynamo.filter((c) => c.table === EMPLOYEES && c.op !== 'GetItem').map((c) => c.op), 'the employees table is only read by key').toEqual([]);
    const c = counts(r);
    expect.soft(c && [c['activated'], c['waiting'], c['rearmed'], c['cleared']], 'counts: 2 activated, 2 waiting, 1 re-armed, 3 cleared').toEqual([2, 2, 1, 3]);
    expect.soft(logsNamed(r, 'PEOPLE_DAILY_NO_CASE').length, 'no PEOPLE_DAILY_NO_CASE when every case was found or there was none').toBe(0);
    // A missing case row, and a case of another company: Active, logged.
    for (const [name, emps2] of [['no employees row', []], ['a row of company B', [employee('emp-x', B, 'INVITED')]]] as const) {
      const x = P(9, 'new');
      const r2 = daily({ rows: [profile({ ...x, employee_id: 'emp-x', start: shift(TODAY, -1), dueAt: shift(TODAY, -1) })], employees: [...emps2] });
      expect.soft(itemOf(r2, pk(x.id), 'PROFILE')?.status, `${name}: Active, so nobody is stranded (${show(r2)})`).toBe('ACTIVE');
      expect.soft(logsNamed(r2, 'PEOPLE_DAILY_NO_CASE').length, `${name}: PEOPLE_DAILY_NO_CASE`).toBeGreaterThan(0);
      expect.soft(r2.dynamo.filter((cl) => cl.table === EMPLOYEES).map((cl) => [cl.op, cl.input.Key?.employee_id?.S]), `${name}: one GetItem of that case`).toEqual([['GetItem', 'emp-x']]);
    }
  });

  test('AC-17 Planned job lines: the line in force today goes onto the record (job copy, manager and mgr_key, version + 1) and its due keys go, in one transaction; a later line already in force wins and every older due key goes with it; a line dated tomorrow is re-armed and untouched; a version clash is retried once, then left with PEOPLE_DAILY_RETRY and its key; a record already holding the line only loses the key', async ({}, testInfo) => {
    once(testInfo);
    test.setTimeout(180_000);
    const NEWMGR = '0193c4d0-mgr1-7000-8000-000000000002';
    const base = (p: { id: string }, extra: Record<string, unknown> = {}) => profile({ ...p, status: 'ACTIVE', dueAt: null, version: 4, start: '2025-03-01', extra });
    const l0 = (p: { id: string }, to: string) => job(p, '2025-03-01', { to, reason: 'Hire' });
    const today = (p: { id: string }, o: Record<string, unknown> = {}) => job(p, TODAY, { title: 'Team Lead', dept: 'Operations', manager: NEWMGR, managerName: 'Lindiwe Dube', location: null, workType: 'Contractor', dueAt: TODAY, ...o });
    // 1. A line dated today.
    const j1 = P(1, 'job');
    const r = daily({ rows: [base(j1), l0(j1, shift(TODAY, -1)), today(j1)] });
    expect(r.error, `the handler runs (${show(r)})`).toBeUndefined();
    const p1 = itemOf(r, pk(j1.id), 'PROFILE');
    expect.soft([p1?.job_title, p1?.department, p1?.manager_id, p1?.manager_name, p1?.location, p1?.work_type, p1?.mgr_key], 'the line\'s fields are on the record (a cleared location too), with the manager\'s key').toEqual(['Team Lead', 'Operations', NEWMGR, 'Lindiwe Dube', undefined, 'Contractor', `TENANT#${A}#MGR#${NEWMGR}`]);
    expect.soft([p1?.version, p1?.origin, p1?.changed_by], 'version + 1, origin daily').toEqual([5, 'daily', 'peopleDaily']);
    const line = itemOf(r, pk(j1.id), `JOB#${TODAY}#1`);
    expect.soft([line?.due, line?.due_at], 'the line\'s due keys are gone').toEqual([undefined, undefined]);
    expect.soft(strip(line, 'due', 'due_at'), 'and the line is otherwise as it was').toEqual(strip(plainRow(today(j1)), 'due', 'due_at'));
    const mine = transactionKeys(r).filter((t) => t.some((k) => k.startsWith(pk(j1.id))));
    expect.soft(mine.length === 1 && mine[0]!.includes(`${pk(j1.id)}|PROFILE`) && mine[0]!.includes(`${pk(j1.id)}|JOB#${TODAY}#1`), `one transaction holds the record and the line (${JSON.stringify(mine)})`).toBe(true);
    expect.soft(writes(r).filter((c) => c.op !== 'TransactWriteItems' && keysIn(c).some((k) => k.startsWith(pk(j1.id)))).length, 'no write outside it').toBe(0);
    expect.soft(counts(r)?.['jobs_current'], 'counted jobs_current').toBe(1);
    // 2. The job was off for days: a later line is already in force.
    const j2 = P(2, 'job');
    const older = job(j2, shift(TODAY, -5), { title: 'Supervisor', dueAt: shift(TODAY, -5), to: shift(TODAY, -2) });
    const later = job(j2, shift(TODAY, -1), { title: 'Manager', dept: 'Retail', manager: NEWMGR, managerName: 'Lindiwe Dube', dueAt: shift(TODAY, -1) });
    const r2 = daily({ rows: [base(j2), l0(j2, shift(TODAY, -6)), older, later] });
    const p2 = itemOf(r2, pk(j2.id), 'PROFILE');
    expect.soft([p2?.job_title, p2?.department, p2?.version], `the later line wins, version + 1 once (${show(r2)})`).toEqual(['Manager', 'Retail', 5]);
    expect.soft([itemOf(r2, pk(j2.id), older['sk']!.S)?.due_at, itemOf(r2, pk(j2.id), later['sk']!.S)?.due_at], 'both due keys are gone').toEqual([undefined, undefined]);
    const t2 = transactionKeys(r2).filter((t) => t.some((k) => k.startsWith(pk(j2.id))) && t.includes(`${pk(j2.id)}|PROFILE`));
    expect.soft(t2.length === 1 && t2[0]!.includes(`${pk(j2.id)}|${older['sk']!.S}`) && t2[0]!.includes(`${pk(j2.id)}|${later['sk']!.S}`), `one transaction moves the record and removes both keys (${JSON.stringify(transactionKeys(r2))})`).toBe(true);
    // 3. A line dated tomorrow, armed for today by mistake.
    const j3 = P(3, 'job');
    const tom = job(j3, TOMORROW, { title: 'Lead', dueAt: TODAY });
    const r3 = daily({ rows: [base(j3), l0(j3, TODAY), tom] });
    expect.soft(itemOf(r3, pk(j3.id), `JOB#${TOMORROW}#1`)?.due_at, `a line dated tomorrow is re-armed to its date (${show(r3)})`).toBe(due(TOMORROW, pk(j3.id), `JOB#${TOMORROW}#1`));
    expect.soft(strip(itemOf(r3, pk(j3.id), `JOB#${TOMORROW}#1`), 'due_at'), 'and is untouched otherwise').toEqual(strip(plainRow(tom), 'due_at'));
    expect.soft(itemOf(r3, pk(j3.id), 'PROFILE'), 'the record is untouched').toEqual(plainRow(base(j3)));
    // 4. A version clash, once: retried and done.
    const j4 = P(4, 'job');
    const k4 = { pk: { S: pk(j4.id) }, sk: { S: 'PROFILE' } };
    const r4 = daily({ rows: [base(j4), l0(j4, shift(TODAY, -1)), today(j4)], clashBeforeTransact: { table: TABLE, key: k4, times: 1 } });
    const p4 = itemOf(r4, pk(j4.id), 'PROFILE');
    expect.soft([p4?.job_title, p4?.version, itemOf(r4, pk(j4.id), `JOB#${TODAY}#1`)?.due], `a clash once: read again, retried, done (version 4, +1 by the clash, +1) (${show(r4)})`).toEqual(['Team Lead', 6, undefined]);
    expect.soft(logsNamed(r4, 'PEOPLE_DAILY_RETRY').length, 'no PEOPLE_DAILY_RETRY').toBe(0);
    // 5. A version clash, twice: left for tomorrow.
    const r5 = daily({ rows: [base(j4), l0(j4, shift(TODAY, -1)), today(j4)], clashBeforeTransact: { table: TABLE, key: k4, times: 5 } });
    const p5 = itemOf(r5, pk(j4.id), 'PROFILE');
    expect.soft([p5?.job_title, itemOf(r5, pk(j4.id), `JOB#${TODAY}#1`)?.due_at], 'a clash twice: the record keeps its copy and the line keeps its key').toEqual(['Consultant', due(TODAY, pk(j4.id), `JOB#${TODAY}#1`)]);
    expect.soft(r5.dynamo.filter((c) => c.op === 'TransactWriteItems').length, 'retried once only: two tries').toBe(2);
    expect.soft(logsNamed(r5, 'PEOPLE_DAILY_RETRY').length, 'PEOPLE_DAILY_RETRY').toBeGreaterThan(0);
    // 6. The record already holds the line.
    const j6 = P(6, 'job');
    const held = base(j6, { job_title: 'Team Lead', department: 'Operations', manager_id: NEWMGR, manager_name: 'Lindiwe Dube', location: undefined, work_type: 'Contractor', mgr_key: `TENANT#${A}#MGR#${NEWMGR}` });
    delete held['location'];
    const r6 = daily({ rows: [held, l0(j6, shift(TODAY, -1)), today(j6)] });
    expect.soft(itemOf(r6, pk(j6.id), 'PROFILE'), `a record already holding the line is not written (${show(r6)})`).toEqual(plainRow(held));
    expect.soft(itemOf(r6, pk(j6.id), `JOB#${TODAY}#1`)?.due_at, 'and the line loses its key').toBeUndefined();
  });

  test('AC-18 Last day: an ON_NOTICE person whose end date has come becomes Left (list_key, HIST, the EMP\'s due keys gone, the stream\'s person.left); an Active or New person is not written and counts waiting_last_day; an already Left person only loses the keys', async ({}, testInfo) => {
    once(testInfo);
    test.setTimeout(120_000);
    const on = P(1, 'emp'); const act = P(2, 'emp'); const nw = P(3, 'emp'); const lf = P(4, 'emp'); const later = P(5, 'emp');
    const prof = (p: { id: string }, status: string, extra: Record<string, unknown> = {}) => profile({ ...p, first: 'Sipho', last: 'Ndlovu', status, dueAt: null, start: '2025-03-01', version: 7, extra });
    const rows = [
      prof(on, 'ON_NOTICE'), emp(on, '2025-03-01', { end: TODAY, dueAt: TODAY }),
      prof(act, 'ACTIVE'), emp(act, '2025-03-01', { end: shift(TODAY, -1), dueAt: shift(TODAY, -1) }),
      prof(nw, 'NEW'), emp(nw, '2025-03-01', { end: shift(TODAY, -1), dueAt: shift(TODAY, -1) }),
      prof(lf, 'LEFT'), emp(lf, '2025-03-01', { end: shift(TODAY, -3), dueAt: shift(TODAY, -3) }),
      // The last day was moved to tomorrow after the key was set for today: not Left yet.
      prof(later, 'ON_NOTICE'), emp(later, '2025-03-01', { end: TOMORROW, dueAt: TODAY }),
    ];
    const r = daily({ rows });
    expect(r.error, `the handler runs (${show(r)})`).toBeUndefined();
    const after = fullRow(r, pk(on.id), 'PROFILE');
    const a = plainRow(after);
    expect.soft([a?.status, a?.list_key, a?.version, a?.origin], 'On notice to Left, the list order key, version + 1, origin daily').toEqual(['LEFT', 'LEFT#ndlovu#sipho', 8, 'daily']);
    expect.soft(histFor(r, on.id).map((x) => [x['field'], x['old'], x['new'], x['origin']]), 'a status HIST line').toEqual([['status', 'ON_NOTICE', 'LEFT', 'daily']]);
    expect.soft([itemOf(r, pk(on.id), 'EMP#2025-03-01')?.due, itemOf(r, pk(on.id), 'EMP#2025-03-01')?.due_at, itemOf(r, pk(on.id), 'EMP#2025-03-01')?.end_date], 'the EMP\'s due keys are gone, its end date kept').toEqual([undefined, undefined, TODAY]);
    const ev = after ? await eventOf(rows[0], after) : null;
    expect.soft([ev?.detailType, ev?.detail?.status_from], 'the stream makes person.left').toEqual(['person.left', 'ON_NOTICE']);
    for (const [p, i, name] of [[act, 2, 'Active'], [nw, 4, 'New']] as const) {
      expect.soft([itemOf(r, pk(p.id), 'PROFILE'), itemOf(r, pk(p.id), 'EMP#2025-03-01')], `${name}: nothing written, the key stays`).toEqual([plainRow(rows[i]!), plainRow(rows[i + 1]!)]);
      expect.soft(writes(r).filter((c) => keysIn(c).some((k) => k.startsWith(pk(p.id)))).length, `${name}: no write`).toBe(0);
    }
    expect.soft([itemOf(r, pk(lf.id), 'PROFILE'), itemOf(r, pk(lf.id), 'EMP#2025-03-01')], 'already Left: only the EMP\'s keys go').toEqual([plainRow(rows[6]!), strip(plainRow(rows[7]!), 'due', 'due_at')]);
    expect.soft(counts(r)?.['waiting_last_day'], 'waiting_last_day counts the Active and the New person').toBe(2);
    expect.soft(counts(r)?.['left'], 'left counts one').toBe(1);
    expect.soft(itemOf(r, pk(later.id), 'PROFILE'), 'an end date of tomorrow: still On notice, the record not written').toEqual(plainRow(rows[8]!));
    expect.soft(itemOf(r, pk(later.id), 'EMP#2025-03-01')?.end_date, 'and its end date kept').toBe(TOMORROW);
  });

  test('AC-19 Safe twice and across companies: a second run writes nothing; a second run over a due list that still shows yesterday\'s keys changes nothing and counts them already; each company\'s person is moved in its own partition only; a key whose pk company differs from the item\'s company is skipped and counted with no write; no log line holds a name, id, email or key', async ({}, testInfo) => {
    once(testInfo);
    test.setTimeout(180_000);
    const a1 = P(1, 'sfa'); const a2 = P(2, 'sfa'); const a3 = P(3, 'sfa'); const a4 = P(4, 'sfa');
    const b1 = { id: pid(1, 'sfb'), tenant: B }; const b2 = { id: pid(2, 'sfb'), tenant: B };
    const planted = P(9, 'sfa');
    const rows = [
      profile({ ...a1, first: 'Nomsa', last: 'Zungu', employee_id: 'emp-a1', start: shift(TODAY, -1), dueAt: shift(TODAY, -1) }),
      profile({ ...a2, employee_id: 'emp-a2', start: TODAY }),
      profile({ ...a3, status: 'ACTIVE', dueAt: null, version: 4 }), job(a3, '2025-03-01', { to: shift(TODAY, -1) }), job(a3, TODAY, { title: 'Head Baker', dueAt: TODAY }),
      profile({ ...a4, status: 'ON_NOTICE', dueAt: null }), emp(a4, '2025-03-01', { end: TODAY, dueAt: TODAY }),
      profile({ ...b1, first: 'Bongani', last: 'Mthembu', employee_id: 'emp-b1', start: shift(TODAY, -2), dueAt: shift(TODAY, -2) }),
      profile({ ...b2, status: 'ACTIVE', dueAt: null, version: 4 }), job(b2, '2025-03-01', { to: shift(TODAY, -1) }), job(b2, TODAY, { title: 'Driver', dueAt: TODAY }),
      profile({ ...planted, rowTenant: B, first: 'Planted', last: 'Row', employee_id: null, start: shift(TODAY, -1), dueAt: shift(TODAY, -1) }),
    ];
    const emps = [employee('emp-a1', A, 'VERIFIED'), employee('emp-a2', A, 'INVITED'), employee('emp-b1', B, 'VERIFIED')];
    const r1 = daily({ rows, employees: emps });
    expect(r1.error, `the first run (${show(r1)})`).toBeUndefined();
    expect.soft([itemOf(r1, pk(a1.id), 'PROFILE')?.status, itemOf(r1, pk(b1.id, B), 'PROFILE')?.status], 'A\'s and B\'s verified people are Active').toEqual(['ACTIVE', 'ACTIVE']);
    expect.soft([itemOf(r1, pk(a3.id), 'PROFILE')?.job_title, itemOf(r1, pk(b2.id, B), 'PROFILE')?.job_title], 'A\'s and B\'s lines are current').toEqual(['Head Baker', 'Driver']);
    expect.soft(itemOf(r1, pk(a4.id), 'PROFILE')?.status, 'A\'s last day is Left').toBe('LEFT');
    expect.soft(histFor(r1, b1.id, B).map((x) => x['tenant_id']), 'B\'s HIST line is B\'s').toEqual([B]);
    // The company of every key: no call for one company's key names another company.
    const read = new Set(r1.dynamo.filter((c) => c.input?.IndexName === 'due_dates').flatMap((c) => c.returned ?? []).map((d) => String(d).split('#').slice(1, 5).join('#')));
    for (const c of r1.dynamo.filter((x) => x.input?.IndexName !== 'due_dates' && x.table !== EMPLOYEES)) {
      const ks = keysIn(c).map((k) => k.split('#').slice(0, 4).join('#'));
      const parts = new Set(ks.filter((k) => /^TENANT#ten_[0-9a-z]{26}#PERSON#/.test(k)));
      expect.soft([...parts].every((k) => read.has(k)) && parts.size <= 1, `${c.op} names one partition, of a key it read (${[...parts].join(', ')})`).toBe(true);
      const companies = new Set(keysIn(c).map((k) => /^TENANT#(ten_[0-9a-z]{26})#/.exec(k)?.[1]).filter(Boolean));
      expect.soft(companies.size <= 1, `${c.op} names one company`).toBe(true);
    }
    for (const c of r1.dynamo.filter((x) => x.table === EMPLOYEES)) expect.soft(['emp-a1', 'emp-a2', 'emp-b1'].includes(c.input.Key?.employee_id?.S), 'the employees table is read only for a key\'s own case').toBe(true);
    // The planted row: A's partition, B's company.
    expect.soft(itemOf(r1, pk(planted.id), 'PROFILE'), 'a key whose pk company differs from the item\'s company: nothing written').toEqual(plainRow(rows[rows.length - 1]!));
    expect.soft(writes(r1).filter((c) => keysIn(c).some((k) => k.startsWith(pk(planted.id)))).length, 'no write names it').toBe(0);
    expect.soft((counts(r1)?.['skipped'] ?? 0) >= 1, 'and it is counted skipped').toBe(true);
    expect.soft(logsNamed(r1, 'PEOPLE_DAILY_BADKEY').length, 'its pk holds a valid company, so it is not a bad key (the company comes from the key)').toBe(0);
    // Round 2 (lock check F-2): a job line and a last day in A's partition whose rows hold B's company: skipped, nothing written.
    const pj = P(7, 'sfa'); const pe = P(8, 'sfa');
    const bad = [
      profile({ ...pj, rowTenant: B, status: 'ACTIVE', dueAt: null, version: 4 }), job({ ...pj, rowTenant: B }, '2025-03-01', { to: shift(TODAY, -1) }), job({ ...pj, rowTenant: B }, TODAY, { title: 'Planted Title', dueAt: TODAY }),
      profile({ ...pe, rowTenant: B, status: 'ON_NOTICE', dueAt: null, version: 4 }), withAttrs(emp(pe, '2025-03-01', { end: TODAY, dueAt: TODAY }), { tenant_id: B }),
    ];
    const r5 = daily({ rows: bad });
    expect(r5.error, `the run with planted job and last-day rows (${show(r5)})`).toBeUndefined();
    expect.soft(snapshot(rowsOf(r5)), 'a job line and a last day whose rows hold another company: every row unchanged').toBe(snapshot(bad.map((x) => x)));
    expect.soft(writes(r5).filter((c) => keysIn(c).some((k) => k.startsWith(pk(pj.id)) || k.startsWith(pk(pe.id)))).map((c) => c.op), 'no write names either').toEqual([]);
    expect.soft(counts(r5)?.['skipped'], 'both counted skipped').toBe(2);
    expect.soft([counts(r5)?.['jobs_current'], counts(r5)?.['left']], 'nobody moved').toEqual([0, 0]);
    // Twice.
    const r2 = daily({ rows: rowsOf(r1), employees: emps });
    expect.soft(writes(r2).map((c) => c.op), `the second run writes nothing (${show(r2)})`).toEqual([]);
    expect.soft(snapshot(rowsOf(r2)), 'the table is as the first run left it').toBe(snapshot(rowsOf(r1)));
    const r3 = daily({ rows: rowsOf(r1), employees: emps, staleDue: rows });
    expect.soft(snapshot(rowsOf(r3)), `a due list still showing yesterday's keys changes nothing (${show(r3)})`).toBe(snapshot(rowsOf(r1)));
    const c1 = counts(r1)!;
    const moved = (c1['activated'] ?? 0) + (c1['jobs_current'] ?? 0) + (c1['left'] ?? 0);
    expect.soft((counts(r3)?.['already'] ?? 0) >= moved, `and counts at least the ${moved} moved keys as already`).toBe(true);
    expect.soft([counts(r3)?.['activated'], counts(r3)?.['jobs_current'], counts(r3)?.['left']], 'and moves nobody again').toEqual([0, 0, 0]);
    // Logs: counts only.
    const secrets = [a1.id, a2.id, a3.id, a4.id, b1.id, b2.id, planted.id, 'emp-a1', 'emp-a2', 'emp-b1', 'Nomsa', 'Zungu', 'Bongani', 'Mthembu', 'Planted', 'TENANT#', A, B, '@sunbird.example', 'Head Baker', '082 555 0147'];
    // A run with a missing case (PEOPLE_DAILY_NO_CASE) and one failed read: its log lines hold no name or key either.
    const gone = P(5, 'sfa'); const broken = P(6, 'sfa');
    const r4 = daily({ rows: [profile({ ...gone, first: 'Lindiwe', last: 'Sithole', employee_id: 'emp-gone', start: shift(TODAY, -1), dueAt: shift(TODAY, -1) }), profile({ ...broken, first: 'Zanele', last: 'Khoza', employee_id: null, start: TODAY })], fail: { service: 'dynamodb', ops: ['GetItem'], nth: 3, message: 'boom-371d-secret' } });
    expect.soft(logsNamed(r4, 'PEOPLE_DAILY_NO_CASE').length, `the missing case is logged (${show(r4)})`).toBe(1);
    for (const r of [r1, r2, r3, r4]) expect.soft(noLeak(r, [...secrets, gone.id, broken.id, 'emp-gone', 'Lindiwe', 'Sithole', 'Zanele', 'Khoza', 'boom-371d-secret']), 'no log line holds a name, id, email, key, value or error text').toEqual([]);
    expect.soft(logObjects(r1).filter((l) => JSON.stringify(l).includes('PEOPLE_DAILY_DONE')).length, 'one PEOPLE_DAILY_DONE line').toBe(1);
    const d = counts(r1) ?? {};
    expect.soft(['read', 'activated', 'jobs_current', 'left', 'waiting', 'rearmed', 'cleared', 'already', 'skipped', 'ms'].filter((k) => typeof d[k] !== 'number'), 'it holds every count of D-371.24 as a number').toEqual([]);
  });

  test('AC-20 Manager-name refresh in peopleChangeStream: a name change queries by_manager with the record\'s own company and sets each report\'s manager_name to the new display name (no version, stamp or origin change, guarded by company, manager key and name); a report already holding it is not written; 201 reports: 200 and MANAGER_NAME_CAPPED; B\'s person with the same manager id is never touched; migration, a non-name change and other kinds make no query; a failed refresh logs MANAGER_NAME_FAILED and fails nothing; events are as before', async ({}, testInfo) => {
    once(testInfo);
    test.setTimeout(180_000);
    const M = pid(2, 'mgr'); // not MGR: the manager reports to MGR, not to himself
    const mk = `TENANT#${A}#MGR#${M}`;
    const mgrOld = profile({ id: M, first: 'Mandla', last: 'Dube', status: 'ACTIVE', dueAt: null, version: 5 });
    const mgrNew = withAttrs(mgrOld, { preferred_name: 'Mandy', version: 6, origin: 'hr', changed_by: 'sub-hr', changed_at: NOW });
    const rep = (n: number, name = 'Mandla Dube', t = A, extra: Record<string, unknown> = {}) => profile({ id: pid(n, 'rep'), tenant: t, status: 'ACTIVE', dueAt: null, version: 2, job: { job_title: 'Baker', department: 'Kitchen', manager_id: M, manager_name: name, location: 'Soweto', work_type: 'Full time' }, extra });
    const r1 = rep(1); const r2 = rep(2); const r3 = rep(3, 'Mandy'); const rB = rep(4, 'Mandla Dube', B);
    const plantedB = rep(5, 'Mandla Dube', A, { tenant_id: B });
    const base = [mgrNew, r1, r2, r3, rB, plantedB];
    const run = stream([record('MODIFY', mgrNew, mgrOld)], { rows: base });
    expect(run.error, `the handler runs (${show(run)})`).toBeUndefined();
    expect.soft(run.response, 'the batch fails nothing').toEqual({ batchItemFailures: [] });
    const q = run.dynamo.filter((c) => c.op === 'Query');
    expect.soft(q.map((c) => [c.input.IndexName, Object.values(c.input.ExpressionAttributeValues ?? {}).map((v: any) => v.S)]), 'one Query on by_manager with A\'s key for the manager').toEqual([['by_manager', [mk]]]);
    for (const x of [r1, r2]) {
      const now = itemOf(run, x['pk']!.S, 'PROFILE');
      expect.soft(now?.manager_name, 'each report shows the new display name').toBe('Mandy');
      expect.soft(strip(now, 'manager_name'), 'and nothing else changes: no version, origin, changed_by or changed_at').toEqual(strip(plainRow(x), 'manager_name'));
    }
    expect.soft(itemOf(run, r3['pk']!.S, 'PROFILE'), 'a report already holding the name is not written').toEqual(plainRow(r3));
    expect.soft(run.dynamo.filter((c) => c.op === 'UpdateItem' && keysIn(c).some((k) => k.startsWith(r3['pk']!.S!))).length, 'and no update is even sent for it').toBe(0);
    expect.soft(itemOf(run, rB['pk']!.S, 'PROFILE'), 'B\'s person with the same manager id is untouched').toEqual(plainRow(rB));
    expect.soft(run.dynamo.filter((c) => keysIn(c).some((k) => k.includes(B))).length, 'and no call names company B').toBe(0);
    expect.soft(itemOf(run, plantedB['pk']!.S, 'PROFILE'), 'a row in A\'s partition holding B\'s company is not written (condition tenant_id)').toEqual(plainRow(plantedB));
    const ups = run.dynamo.filter((c) => c.op === 'UpdateItem');
    expect.soft(ups.every((c) => /\bSET\b/.test(c.input.UpdateExpression ?? '') && !/version|origin|changed_/.test(JSON.stringify([c.input.UpdateExpression, c.input.ExpressionAttributeNames ?? {}]))), 'each update sets manager_name only').toBe(true);
    expect.soft(run.dynamo.filter((c) => !['Query', 'UpdateItem'].includes(String(c.op))).map((c) => c.op), 'no other kind of call (no Scan, Put, Delete, transaction)').toEqual([]);
    // The manager key condition: a report whose manager changed between the read and the write keeps its new manager's name.
    const moved = withAttrs(r1, { mgr_key: `TENANT#${A}#MGR#${pid(9, 'mgr')}`, manager_id: pid(9, 'mgr'), manager_name: 'Someone Else' });
    const race = stream([record('MODIFY', mgrNew, mgrOld)], { rows: [mgrNew, r1], raceBeforeWrite: { table: TABLE, match: { pk: r1['pk'], sk: r1['sk'] }, replace: moved } });
    expect.soft(itemOf(race, r1['pk']!.S, 'PROFILE')?.manager_name, `a report moved to another manager meanwhile is not overwritten (condition mgr_key) (${show(race)})`).toBe('Someone Else');
    // Preferred name cleared: first and last.
    const cleared = withAttrs(mgrNew, { preferred_name: undefined, last_name: 'Dube-Khumalo', version: 7 });
    const run2 = stream([record('MODIFY', cleared, mgrNew)], { rows: [cleared, rep(1, 'Mandy')] });
    expect.soft(itemOf(run2, r1['pk']!.S, 'PROFILE')?.manager_name, 'with no preferred name the display name is first and last').toBe('Mandla Dube-Khumalo');
    // Round 2 (lock check F-1): a change of the last name alone, and of the first name alone, by a manager with no preferred name.
    for (const [what, set, want] of [['last name', { last_name: 'Dube-Zulu' }, 'Mandla Dube-Zulu'], ['first name', { first_name: 'Mandlenkosi' }, 'Mandlenkosi Dube']] as const) {
      const changed = withAttrs(mgrOld, { ...set, version: 6, origin: 'hr', changed_by: 'sub-hr', changed_at: NOW });
      const one = stream([record('MODIFY', changed, mgrOld)], { rows: [changed, rep(1), rep(2)] });
      expect.soft(one.dynamo.filter((c) => c.op === 'Query').map((c) => [c.input.IndexName, Object.values(c.input.ExpressionAttributeValues ?? {}).map((v: any) => v.S)]), `the ${what} alone: one Query on by_manager with A's key (${show(one)})`).toEqual([['by_manager', [mk]]]);
      expect.soft([itemOf(one, r1['pk']!.S, 'PROFILE')?.manager_name, itemOf(one, r2['pk']!.S, 'PROFILE')?.manager_name], `the ${what} alone: each report shows ${want}`).toEqual([want, want]);
    }
    // 201 reports.
    const many = Array.from({ length: 201 }, (_x, i) => rep(100 + i));
    const big = stream([record('MODIFY', mgrNew, mgrOld)], { rows: [mgrNew, ...many], pageRows: 80 });
    expect.soft(rowsOf(big).filter((x) => x['manager_name']?.S === 'Mandy' && many.some((m) => m['pk']!.S === x['pk']?.S)).length, `201 reports: 200 updated (${show(big)})`).toBe(200);
    expect.soft(logsNamed(big, 'MANAGER_NAME_CAPPED').length, 'MANAGER_NAME_CAPPED once').toBe(1);
    expect.soft(big.response, 'and the batch fails nothing').toEqual({ batchItemFailures: [] });
    // No query: migration, a change of something else, an insert, another kind.
    const mig = withAttrs(mgrNew, { origin: 'migration' });
    const phone = withAttrs(mgrOld, { phone: '082 000 0000', version: 6, origin: 'hr' });
    const jobOld = job({ id: M }, '2025-03-01');
    for (const [name, rec] of [
      ['origin migration', record('MODIFY', mig, mgrOld)], ['a phone change', record('MODIFY', phone, mgrOld)], ['a new person', record('INSERT', mgrNew)],
      ['a job line', record('MODIFY', withAttrs(jobOld, { manager_name: 'X Y', job_title: 'Other' }), jobOld)], ['a removed item', record('REMOVE', undefined, mgrOld)],
    ] as const) {
      const x = stream([rec], { rows: base });
      expect.soft(x.dynamo.map((c) => c.op), `${name}: no DynamoDB call (${show(x)})`).toEqual([]);
    }
    const mismatch = withAttrs(mgrNew, { tenant_id: B });
    const mm = stream([record('MODIFY', mismatch, withAttrs(mgrOld, { tenant_id: B }))], { rows: base });
    expect.soft(mm.dynamo.map((c) => c.op), 'a record whose company differs from its key: no DynamoDB call').toEqual([]);
    // A failed refresh.
    const fail = stream([record('MODIFY', mgrNew, mgrOld)], { rows: base, fail: { service: 'dynamodb', message: 'boom-371-secret' } });
    expect.soft(fail.response, `a failed refresh fails nothing (${show(fail)})`).toEqual({ batchItemFailures: [] });
    const failLines = logsNamed(fail, 'MANAGER_NAME_FAILED');
    expect.soft(failLines.length, 'MANAGER_NAME_FAILED is logged').toBeGreaterThan(0);
    expect.soft(fail.logs.join('\n').includes('boom-371-secret'), 'with the error name only').toBe(false);
    expect.soft(fail.calls.filter((c) => c.service === 'events' && !c.failed).map((c) => c.detailType), 'and the event still goes to the bus').toEqual(['person.updated']);
    // Events exactly as before.
    const m = await eventsModule();
    const recs = [
      record('MODIFY', mgrNew, mgrOld), record('INSERT', profile({ id: pid(7, 'rep'), status: 'NEW' })), record('INSERT', job({ id: M }, TODAY)),
      record('MODIFY', phone, mgrOld), record('MODIFY', mig, mgrOld), record('MODIFY', withAttrs(mgrOld, { status: 'LEFT', version: 9 }), withAttrs(mgrOld, { status: 'ON_NOTICE' })),
    ];
    const ev = stream(recs, { rows: base });
    const want = recs.map((x) => m.eventFor(x)).filter(Boolean).map((e: any) => [e.detailType, JSON.stringify(e.detail)]);
    expect.soft(ev.calls.filter((c) => c.service === 'events' && !c.failed).map((c) => [c.detailType, JSON.stringify(c.detail)]), 'one entry per mapped record, in order, exactly as people-events.mjs maps it').toEqual(want);
    expect.soft(noLeak(run, ['Mandla', 'Mandy', 'Dube', M, r1['pk']!.S, 'TENANT#']), 'no log line holds a name, id or key').toEqual([]);
  });

  test('AC-21 Infra and the script: one peopleDaily function and role with exactly D-371.26\'s lines; the stream role gains exactly its three lines with one KMS statement; the 22:10 UTC rule from var.people_daily_enabled (on for dev, off by default), its target, permission and log group; timeout 120; the three alarms; kms.tf untouched; the declaration; arm-due.mjs is a dry run by default, dev only, never scans the core table and writes only with --apply under attribute_not_exists(due); the dev workflow runs it after the seed', async ({}, testInfo) => {
    once(testInfo);
    test.setTimeout(300_000);
    const pl = policyLines();
    // The function.
    const fns = dailyFunctions();
    expect(fns.map((f) => f.stack), 'exactly one function peopleDaily, in infra/').toEqual(['infra']);
    const fn = fns[0]!.block;
    const fa = attributes(fn.body);
    const { fn: label, role } = dailyLabels();
    expect.soft([fa.get('runtime'), fa.get('handler'), fa.get('timeout'), fa.get('memory_size')], 'nodejs22.x, index.handler, 120 s, 256 MB').toEqual(['"nodejs22.x"', '"index.handler"', '120', '256']);
    expect.soft(stripComments(fn.body), 'no reserved concurrency (dev\'s account limit is 10)').not.toMatch(/reserved_concurrent_executions/);
    expect.soft([...settingsOf(fn).entries()].sort(), 'its settings: the two tables by reference and the old-row company').toEqual([['CORE_PEOPLE_TABLE', 'aws_dynamodb_table.core_people.name'], ['EMPLOYEES_TABLE', 'aws_dynamodb_table.employees.name'], ['LEGACY_TENANT_ID', 'var.legacy_tenant_id']]);
    const body = squashed(fn);
    expect.soft(body, 'JSON logs to its own group').toContain('log_format="JSON"');
    expect.soft(body, 'its own log group').toContain(`log_group="${DAILY_LOG}"`);
    expect.soft(body, 'placeholder zip, code changes ignored').toMatch(/ignore_changes=\[filename,source_code_hash\]/);
    expect.soft(logGroupNames().filter((n) => n === DAILY_LOG).length, 'in lambda_log_groups once').toBe(1);
    // Its role.
    const mine = Object.entries(pl).filter(([, v]) => v.role === role);
    expect(mine.map(([k]) => k), 'one inline policy on its role').toEqual([`infra/${mine[0]?.[0].replace('infra/', '')}`]);
    const lines = (mine[0]?.[1].pairs ?? []).map(norm).sort();
    expect.soft(lines, 'exactly D-371.26: logs, X-Ray, the five actions on the table, Query on due_dates only, GetItem on employees only, the three KMS actions through DynamoDB').toEqual(DAILY_LINES.map(norm).sort());
    const kmsStatements = (stripComments(blocksOf('aws_iam_role_policy').find((b) => b.block.labels[1] === mine[0]?.[0].replace('infra/', ''))?.block.body ?? '').match(/"?Action"?\s*=\s*\[[^\]]*kms:/g) ?? []).length;
    expect.soft(kmsStatements, 'one KMS statement').toBe(1);
    for (const t of ['aws_iam_role_policy_attachment', 'aws_iam_policy_attachment']) expect.soft(blocksOf(t).filter((b) => b.block.raw.includes(`aws_iam_role.${role}`)).length, `no ${t}`).toBe(0);
    const roleBlock = blocksOf('aws_iam_role').find((b) => b.block.labels[1] === role);
    expect.soft(stripComments(roleBlock?.block.body ?? '').replace(/\s/g, ''), 'assumed by Lambda only').toMatch(/Principal=\{Service="lambda\.amazonaws\.com"\}/);
    expect.soft(stripComments(roleBlock?.block.body ?? ''), 'no managed or inline policies on the role itself').not.toMatch(/managed_policy_arns|inline_policy/);
    expect.soft(Object.entries(pl).filter(([k, v]) => v.role !== role && (JSON.stringify(v).includes(`aws_iam_role.${role}`) || /peopleDaily|people_daily/.test(JSON.stringify(v)))).map(([k]) => k), 'no other policy names the new role or function').toEqual([]);
    // The schedule.
    const rules = blocksOf('aws_cloudwatch_event_rule').filter((b) => (attributes(b.block.body).get('schedule_expression') ?? '') === `"${SCHEDULE}"`.replace(/\s/g, ''));
    expect(rules.map((b) => b.stack), 'one rule cron(10 22 * * ? *) in infra/').toEqual(['infra']);
    const ra = attributes(rules[0]!.block.body);
    expect.soft((ra.get('state') ?? '').replace(/\s/g, ''), 'its state from var.people_daily_enabled').toBe('var.people_daily_enabled?"ENABLED":"DISABLED"');
    expect.soft([ra.get('event_bus_name'), ra.get('event_pattern')], 'on the default bus, a schedule only').toEqual([undefined, undefined]);
    const targets = blocksOf('aws_cloudwatch_event_target').filter((b) => (attributes(b.block.body).get('arn') ?? '') === `aws_lambda_function.${label}.arn`);
    expect.soft(targets.map((b) => attributes(b.block.body).get('rule')), 'one target: the rule to peopleDaily').toEqual([`aws_cloudwatch_event_rule.${rules[0]!.block.labels[1]}.name`]);
    expect.soft(targets.map((b) => attributes(b.block.body).get('input') ?? attributes(b.block.body).get('input_transformer') ?? null), 'with no input (no date from outside)').toEqual([null]);
    const perms = blocksOf('aws_lambda_permission').filter((b) => new RegExp(`aws_lambda_function\\.${label}\\.`).test(b.block.body));
    expect.soft(perms.map((b) => { const a = attributes(b.block.body); return [a.get('action'), a.get('principal'), a.get('source_arn')]; }), 'one permission: EventBridge, from that rule only').toEqual([['"lambda:InvokeFunction"', '"events.amazonaws.com"', `aws_cloudwatch_event_rule.${rules[0]!.block.labels[1]}.arn`]]);
    expect.soft(blocksOf('aws_apigatewayv2_integration').concat(blocksOf('aws_lambda_function_url'), blocksOf('aws_lambda_event_source_mapping')).filter((b) => new RegExp(`aws_lambda_function\\.${label}\\.`).test(b.block.body)).length, 'no route, URL or event source reaches it').toBe(0);
    const v = /variable\s+"people_daily_enabled"\s*\{([\s\S]*?)\n\}/.exec(stripComments(read('infra/variables.tf')))?.[1] ?? '';
    expect.soft([/type\s*=\s*bool/.test(v), /default\s*=\s*false/.test(v)], 'variable people_daily_enabled: bool, off by default').toEqual([true, true]);
    expect.soft(/^\s*people_daily_enabled\s*=\s*true\s*$/m.test(stripComments(read('infra/env/dev.tfvars'))), 'on for dev').toBe(true);
    const tfvars = readdirSync(join(REPO, 'infra', 'env')).filter((f) => f.endsWith('.tfvars') && f !== 'dev.tfvars');
    for (const f of tfvars) expect.soft(/people_daily_enabled\s*=\s*true/.test(stripComments(read(`infra/env/${f}`))), `${f} does not turn it on`).toBe(false);
    // The three alarms.
    const alarms = blocksOf('aws_cloudwatch_metric_alarm').map((b) => ({ b, a: attributes(b.block.body) }));
    const onFn = alarms.filter(({ a }) => new RegExp(`aws_lambda_function\\.${label}\\.function_name|"${DAILY_FN}"`).test(a.get('dimensions') ?? ''));
    const dur = onFn.filter(({ a }) => a.get('metric_name') === '"Duration"');
    expect.soft(dur.map(({ a }) => [a.get('namespace'), a.get('threshold'), a.get('comparison_operator')]), 'Duration over 60 seconds').toEqual([['"AWS/Lambda"', '60000', '"GreaterThanThreshold"']]);
    const err = onFn.filter(({ a }) => a.get('metric_name') === '"Errors"');
    expect.soft(err.map(({ a }) => [a.get('namespace'), a.get('threshold'), a.get('comparison_operator')]), 'Errors at least 1').toEqual([['"AWS/Lambda"', '1', '"GreaterThanOrEqualToThreshold"']]);
    const filters = blocksOf('aws_cloudwatch_log_metric_filter').filter((b) => attributes(b.block.body).get('log_group_name') === `"${DAILY_LOG}"`);
    expect.soft(filters.length === 1 && /PEOPLE_DAILY_CAPPED/.test(attributes(filters[0]!.block.body).get('pattern') ?? ''), 'a metric filter on PEOPLE_DAILY_CAPPED in its log group').toBe(true);
    const fm = /metric_transformation\s*\{([\s\S]*?)\}/.exec(stripComments(filters[0]?.block.body ?? ''))?.[1] ?? '';
    const fName = /\bname\s*=\s*("[^"]+")/.exec(fm)?.[1]; const fNs = /\bnamespace\s*=\s*("[^"]+")/.exec(fm)?.[1];
    const cap = alarms.filter(({ a }) => a.get('metric_name') === fName && a.get('namespace') === fNs);
    expect.soft(cap.length, 'one alarm on that metric').toBe(1);
    for (const x of [...dur, ...err, ...cap]) expect.soft([x.a.get('alarm_actions'), x.a.get('ok_actions')], `${x.b.block.labels[1]}: to the ops topic, as people_stream_behind`).toEqual(['module.alarms[*].sns_topic_arn', 'module.alarms[*].sns_topic_arn']);
    // The stream role.
    const sp = pl['infra/people_change_stream']?.pairs ?? [];
    expect.soft(sp.map(norm).sort(), 'the stream role holds NH-365\'s lines plus exactly Query on by_manager, UpdateItem on the table and GenerateDataKey under both conditions').toEqual([...STREAM_OLD_LINES, ...STREAM_NEW_LINES].map(norm).sort());
    const sBody = stripComments(blocksOf('aws_iam_role_policy').find((b) => b.block.labels[1] === 'people_change_stream')?.block.body ?? '');
    expect.soft((sBody.match(/kms:/g) ?? []).length > 0 && (sBody.match(/"?Action"?\s*=\s*\[[^\]]*kms:/g) ?? []).length, 'still exactly one KMS statement on the stream role').toBe(1);
    const streamFn = blocksOf('aws_lambda_function').find((b) => b.block.labels[1] === 'people_change_stream');
    const ss = streamFn ? [...settingsOf(streamFn.block).entries()] : [];
    expect.soft(ss.filter(([k]) => k !== 'EVENT_BUS_NAME'), 'the stream gains at most CORE_PEOPLE_TABLE, the table\'s own name').toEqual(ss.some(([k]) => k === 'CORE_PEOPLE_TABLE') ? [['CORE_PEOPLE_TABLE', 'aws_dynamodb_table.core_people.name']] : []);
    expect.soft(stripComments(read('infra/kms.tf')), 'kms.tf names neither role').not.toMatch(/people_daily|peopleDaily|people_change_stream|peopleChangeStream/);
    // The code.
    expect(existsSync(DAILY_HANDLER), 'lambda/peopleDaily/index.mjs exists').toBe(true);
    for (const [dir, what] of [[DAILY_DIR, 'peopleDaily'], [STREAM_DIR, 'peopleChangeStream']] as const) {
      const src = readdirSync(dir).filter((f) => /\.(m?js|cjs)$/.test(f)).map((f) => readFileSync(join(dir, f), 'utf8')).join('\n');
      const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
      expect.soft(code, `${what}: no Scan, no Delete, no batch write`).not.toMatch(/\b(ScanCommand|DeleteItemCommand|BatchWriteItemCommand|ExecuteStatementCommand)\b/);
      expect.soft(code, `${what}: no AI`).not.toMatch(/bedrock|anthropic|textract/i);
      const imports = [...code.matchAll(/\bfrom\s+['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g)].map((x) => x[1] ?? x[2]!);
      expect.soft(imports.filter((i) => !/^@aws-sdk\/(client-dynamodb|util-dynamodb|client-eventbridge)$/.test(i) && !/^\.\.\/shared\/[\w-]+\.mjs$/.test(i) && !/^node:/.test(i)), `${what}: only the SDK, node: and ../shared`).toEqual([]);
      expect.soft(readdirSync(dir).filter((f) => f === 'package.json' || f === 'node_modules'), `${what}: no package of its own`).toEqual([]);
    }
    // The declaration.
    const allowPath = join(REPO, 'pepla-web', 'e2e', 'acceptance', 'allow', 'nh-371-daily.json');
    expect(existsSync(allowPath), 'allow/nh-371-daily.json exists').toBe(true);
    const allow = JSON.parse(readFileSync(allowPath, 'utf8'));
    expect.soft(allow.card, 'it is this card\'s declaration').toBe('nh-371-daily');
    const declared = (allow.iam ?? []).map((l: any) => l.role);
    expect.soft([declared.includes(`infra/aws_iam_role_policy.${mine[0]?.[0].replace('infra/', '')}`), declared.includes('infra/aws_iam_role_policy.people_change_stream')], 'it declares the new policy and the stream role\'s lines').toEqual([true, true]);
    // The script.
    expect(existsSync(ARM_SCRIPT), 'scripts/people/arm-due.mjs exists').toBe(true);
    const tenants = [A, B].map((t) => row({ pk: `TENANT#${t}`, sk: 'PROFILE', tenant_id: t, name: `Company ${t.slice(-1)}`, status: 'ACTIVE' }));
    const n1 = P(1, 'arm'); const n2 = P(2, 'arm'); const n3 = P(3, 'arm'); const nb = { id: pid(4, 'arm'), tenant: B };
    const people = [
      profile({ ...n1, start: shift(TODAY, 10), dueAt: null }), profile({ ...n2, start: shift(TODAY, -3), dueAt: shift(TODAY, -3) }),
      profile({ ...n3, status: 'ACTIVE', dueAt: null }), profile({ ...nb, start: shift(TODAY, -1), dueAt: null }),
    ];
    const tables = (r: Run) => r.tables[DEV_CORE] ?? [];
    const dry = armDue([], { rows: people, tenants, sts: { Account: DEV_ACCOUNT } });
    expect.soft(dry.exit, `a dry run ends well (${dry.all.slice(-600)})`).toBe(0);
    expect.soft(writes(dry).map((c) => c.op), 'a dry run writes nothing').toEqual([]);
    expect.soft(snapshot(tables(dry)), 'and the table is unchanged').toBe(snapshot(people));
    expect.soft(dry.dynamo.filter((c) => c.op === 'Scan' && c.table === DEV_CORE).length, 'it never scans the core-people table').toBe(0);
    expect.soft(dry.dynamo.filter((c) => c.op === 'Query' && c.table === DEV_CORE && c.input.IndexName !== 'by_company').map((c) => c.input.IndexName ?? 'table'), 'people are read through by_company').toEqual([]);
    const ap = armDue(['--apply'], { rows: people, tenants, sts: { Account: DEV_ACCOUNT } });
    expect.soft(ap.exit, `--apply ends well (${ap.all.slice(-600)})`).toBe(0);
    const armed = (id: string, t = A) => itemOf(tables(ap), pk(id, t), 'PROFILE');
    expect.soft([armed(n1.id)?.due, String(armed(n1.id)?.due_at ?? '').startsWith(shift(TODAY, 10))], 'a New person with a start ahead gets DUE at the start date').toEqual(['DUE', true]);
    expect.soft([armed(nb.id, B)?.due, String(armed(nb.id, B)?.due_at ?? '').endsWith(`${pk(nb.id, B)}#PROFILE`)], 'company B\'s New person too, with their own key').toEqual(['DUE', true]);
    expect.soft(armed(n2.id), 'a person who already has a due key is unchanged').toEqual(plainRow(people[1]!));
    expect.soft(armed(n3.id), 'an Active person is unchanged').toEqual(plainRow(people[2]!));
    expect.soft([armed(n1.id)?.version, armed(nb.id, B)?.version], 'no version change').toEqual([3, 3]);
    for (const c of writes(ap)) {
      const p = c.op === 'TransactWriteItems' ? (c.input.TransactItems as any[]).map((x) => Object.values(x)[0] as any) : [c.input];
      for (const x of p) {
        const cond = String(x.ConditionExpression ?? '').replace(/#\w+/g, (m) => x.ExpressionAttributeNames?.[m] ?? m);
        expect.soft(/attribute_not_exists\(\s*due\s*\)/.test(cond), `every write carries attribute_not_exists(due) (${cond})`).toBe(true);
      }
    }
    for (const [acct, name] of [[PROD_ACCOUNT, 'the prod account'], ['111122223333', 'another account']] as const) {
      const no = armDue(['--apply'], { rows: people, tenants, sts: { Account: acct } });
      expect.soft([no.exit === 0, no.dynamo.length], `${name}: refused, with no DynamoDB call`).toEqual([false, 0]);
    }
    // The workflow.
    const wf = yamlLoad(read('.github/workflows/app-e2e-dev.yml')) as any;
    const steps: any[] = Object.values(wf.jobs ?? {}).flatMap((j: any) => j.steps ?? []);
    const at = (re: RegExp) => steps.findIndex((s) => re.test(String(s.run ?? '')));
    const arm = at(/node scripts\/people\/arm-due\.mjs --apply\b/);
    expect.soft(arm, 'the dev workflow runs arm-due.mjs --apply').toBeGreaterThanOrEqual(0);
    expect.soft(arm > at(/seed-dev\.py/), 'after the seed').toBe(true);
    // The CI checks.
    const perm = spawnSync('python3', [join(REPO, 'scripts', 'ci', 'check-permissions.py')], { cwd: REPO, encoding: 'utf8', timeout: 150_000 });
    const out = `${perm.stdout}${perm.stderr}`;
    expect.soft(perm.status, `check-permissions.py exits 0 (${out.slice(-400)})`).toBe(0);
    expect.soft(out.split('\n').filter((l) => /^(MISSING|key missing)/i.test(l) && /peopleDaily|peopleChangeStream/.test(l)), 'no missing right for the job or the stream').toEqual([]);
    if (spawnSync('git', ['rev-parse', '--is-shallow-repository'], { cwd: REPO, encoding: 'utf8' }).stdout.trim() === 'true') spawnSync('git', ['fetch', '--quiet', '--unshallow', '--no-tags', 'origin'], { cwd: REPO, encoding: 'utf8', timeout: 170_000 });
    const pins = spawnSync(process.execPath, [join(REPO, 'pepla-web', 'e2e', 'acceptance', 'support', 'pins', 'pins.mjs'), 'check', '--root', REPO], { cwd: REPO, encoding: 'utf8', timeout: 180_000 });
    expect.soft(pins.status, `pins.mjs check passes (${(pins.stdout + pins.stderr).slice(-600)})`).toBe(0);
  });
});

// ---------------------------------------------------------------- AC-22 On pepla-dev (judged after merge)

/** A valid South African ID number for a person born 1990-01-01, with the Luhn check digit. */
function saId(seed: number): string {
  const body = `900101${String(5000 + (seed % 4999)).padStart(4, '0')}08`;
  let sum = 0;
  for (let i = 0; i < 12; i++) { let d = Number(body[i]); if (i % 2 === 1) { d *= 2; if (d > 9) d -= 9; } sum += d; }
  return `${body}${(10 - (sum % 10)) % 10}`;
}

test('AC-22 @pepla-dev Manager-name refresh on the real stream: HR A makes one person the manager of another with Change job, changes the manager\'s preferred name, and within 60 seconds the report\'s record shows the new name with its version unmoved; HR B gets 404 on the report', async ({ page, signIn, hr }, testInfo) => {
  test.skip(!ON_DEV, 'Runs on pepla-dev only: AC-15 to AC-21 hold the rest before merge.');
  test.skip(testInfo.project.name !== 'desktop-1280', 'Runs once, at one width.');
  test.setTimeout(8 * 60_000);
  const envText = readFileSync(join(__dirname, '..', '..', 'src', 'environments', 'environment.ts'), 'utf8');
  const api = /employeesApiUrl\s*:\s*['"]([^'"]+)['"]/.exec(envText)?.[1]?.replace(/\/+$/, '');
  expect(api, 'environment.ts names employeesApiUrl').toBeTruthy();
  const bLogin = { email: process.env['E2E_B_HR_EMAIL'] ?? '', password: process.env['E2E_B_HR_PASSWORD'] ?? '' };
  expect(bLogin.email && bLogin.password, 'company B\'s HR login (E2E_B_HR_EMAIL, E2E_B_HR_PASSWORD) is set in the main run').toBeTruthy();
  const tokenOf = async (login: { email: string; password: string }): Promise<string> => {
    let token = '';
    const listen = async (r: import('@playwright/test').Response) => {
      if (!/cognito-idp\.[a-z0-9-]+\.amazonaws\.com/.test(r.url()) || r.request().method() !== 'POST') return;
      try { const b = (await r.json()) as { AuthenticationResult?: { IdToken?: string } }; if (b.AuthenticationResult?.IdToken) token = b.AuthenticationResult.IdToken; } catch { /* not JSON */ }
    };
    page.on('response', listen);
    await forgetSignIn(page);
    await signIn.open();
    await signIn.signInAs(login);
    await expect.poll(() => token, { message: `Cognito hands ${login.email.split('@')[0]} an ID token`, timeout: 30_000 }).not.toBe('');
    page.off('response', listen);
    return token;
  };
  const a = await tokenOf(hr);
  const send = async (method: 'GET' | 'POST' | 'PATCH', path: string, t: string, data?: unknown) => {
    const r = await page.request.fetch(`${api}${path}`, { method, headers: { Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' }, data: data === undefined ? undefined : JSON.stringify(data) });
    const text = await r.text().catch(() => '');
    let body: any = null; try { body = JSON.parse(text); } catch { /* not JSON */ }
    return { status: r.status(), body, text };
  };
  const partners = (await send('GET', '/v1/hr-partners', a)).body ?? {};
  const list0 = partners.hr_partners ?? partners.partners ?? partners ?? [];
  const hrId = list0[0]?.hr_staff_id ?? list0[0]?.staff_id ?? list0[0]?.id;
  const stamp = Date.now().toString(36);
  const last = `Nhdaily${stamp}${Math.floor(Math.random() * 1e4)}`;
  const mk = async (lastName: string) => {
    const r = await send('POST', '/v1/employees', a, { first_name: 'Ereo', last_name: lastName, email: `e2e.run-nh371d-${Date.now()}-${Math.floor(Math.random() * 1e4)}@blackhole.postmarkapp.com`, phone: '000 000 0000', department: 'Operations', job_title: 'Tester', hr_staff_id: hrId, planned_start_date: '2020-01-01', id_number: saId(Date.now() + Math.floor(Math.random() * 1000)) });
    expect(r.status, `createEmployee answers 201 (${r.text.slice(0, 200)})`).toBe(201);
    let personId = '';
    for (let i = 0; i < 13 && !personId; i++) {
      const f = await send('GET', `/v1/people?q=${encodeURIComponent(lastName)}&status=all`, a);
      personId = (f.body?.people ?? []).find((p: any) => p.last_name === lastName)?.person_id ?? '';
      if (personId && (await send('GET', `/v1/people/${personId}`, a)).status !== 200) personId = '';
      if (!personId) await new Promise((res) => setTimeout(res, 5_000));
    }
    expect(personId, `within 60 seconds A's HR reads ${lastName}'s record`).toBeTruthy();
    return personId;
  };
  const reportId = await mk(last);
  const managerId = await mk(`${last}Mgr`);
  // The manager, set with Change job dated today (AC-12's way).
  const rec0 = await send('GET', `/v1/people/${reportId}`, a);
  const today = new Date(Date.now() + 2 * 3600_000).toISOString().slice(0, 10);
  const set = await send('POST', `/v1/people/${reportId}/job-changes`, a, { expected_version: rec0.body.person.version, effective_from: today, reason: 'Transfer', job: { manager_id: managerId } });
  expect(set.status, `Change job sets the manager (${set.text.slice(0, 200)})`).toBe(200);
  const rec1 = await send('GET', `/v1/people/${reportId}`, a);
  expect(rec1.body.person.manager_name, 'the report shows the manager\'s name').toBe(`Ereo ${last}Mgr`);
  const v1 = rec1.body.person.version as number;
  // The manager's preferred name changes.
  const m0 = await send('GET', `/v1/people/${managerId}`, a);
  const nick = `Mgr${stamp}`;
  const edit = await send('PATCH', `/v1/people/${managerId}`, a, { expected_version: m0.body.person.version, set: { preferred_name: nick } });
  expect(edit.status, `the manager's preferred name is saved (${edit.text.slice(0, 200)})`).toBe(200);
  let shown = '';
  let version = v1;
  for (let i = 0; i < 13 && shown !== nick; i++) {
    const r = await send('GET', `/v1/people/${reportId}`, a);
    shown = r.body?.person?.manager_name ?? '';
    version = r.body?.person?.version ?? version;
    if (shown !== nick) await new Promise((res) => setTimeout(res, 5_000));
  }
  expect.soft(shown, 'within 60 seconds the report shows the manager\'s new display name (the stream role\'s Query on by_manager, UpdateItem and GenerateDataKey on the real key)').toBe(nick);
  expect.soft(version, 'and the report\'s version has not moved').toBe(v1);
  const b = await tokenOf(bLogin);
  const bGet = await send('GET', `/v1/people/${reportId}`, b);
  expect.soft([bGet.status, bGet.body], 'company B\'s HR sees nothing of it').toEqual([404, { error: 'Not found' }]);
});
