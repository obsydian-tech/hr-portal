import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { blocks, stripComments } from './support/infra-harness';
import { ON_DEV, expect, test } from './support/fixtures';
import {
  A, B, EMPLOYEES, TODAY, TOMORROW, counts, due, employee, itemOf, logObjects, logsNamed, pid, pk, plainRow, profile, row, rowsOf, shift, type Row, type Run,
} from './support/nh-371-daily/world';
import { dailyFunctions, settingsOf } from './support/nh-371-daily/terraform';
import { baseCommit, changedFiles, textAt, textNow } from './support/rec-06.2/terraform';
import { dailyDeployed, dailyWith, deployedLegacy } from './support/nh-408/run';

/**
 * NH-408 (ER-07 follow-up, red): the daily status job counts an old onboarding row with no company as the founding client's, so that
 * person waits for their documents like everyone else (spec onboarding-cards/specs/NH-408.md, D-408.1 to D-408.7). One test per criterion,
 * AC-1 to AC-8. AC-1 to AC-6 run the real lambda/peopleDaily in a fresh Node process against the nh-371-daily stand-in
 * (support/nh-371-daily/fake-aws, imported, not edited), through support/nh-408/run.ts, which adds LEGACY_TENANT_ID to the job's two table
 * settings. Company A plays the founding client, B a second company. AC-1, AC-2 and AC-6 run the job with the setting infra/ gives it
 * (var.legacy_tenant_id stands for A; no setting is no setting; anything else is another company), so they fail until the build adds it;
 * AC-3 to AC-5 give the value themselves, to judge the rule the setting switches on. AC-7 reads Terraform; AC-8 reads the change's own diff (base = the
 * merge-base with develop, REC-06.2's rule). They run once, at 1280, with no browser. No pepla-dev test (D-408.7). Nothing calls Bedrock or any AI.
 *
 * What the tests fix that the spec leaves open: an old row is an employees item with no tenant_id attribute at all; "waits" is AC-16's
 * documents-not-verified result of nh-371-daily (due_at re-armed to tomorrow, every other attribute unchanged, no HIST line, counted waiting).
 */
const once = (t: import('@playwright/test').TestInfo) => test.skip(t.project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at one width, before merge: it runs a handler or reads files.');
const show = (r: Run) => `${r.error ? JSON.stringify(r.error).slice(0, 900) : ''} ${r.logs.slice(-6).join(' | ').slice(0, 900)}`;
const strip = (o: Record<string, any> | undefined, ...names: string[]) => (o ? Object.fromEntries(Object.entries(o).filter(([k]) => !names.includes(k))) : o);
const histFor = (r: Run, id: string, t = A) => rowsOf(r).filter((x) => x['pk']?.S === pk(id, t) && x['kind']?.S === 'HIST').map((x) => plainRow(x)!);
/** An onboarding row made before companies existed: no tenant_id at all. */
const oldRow = (employee_id: string, stage: string): Row => row({ employee_id, stage, first_name: 'Old', last_name: 'Caserow', email: 'old.caserow@sunbird.example' });
/** The calls a run made to the employees table, as [op, employee_id], sorted. */
const empCalls = (r: Run) => r.dynamo.filter((c) => c.table === EMPLOYEES).map((c) => [String(c.op), String(c.input?.Key?.employee_id?.S)]).sort();
/** The names of the log lines (message field), sorted. */
const logNames = (r: Run) => logObjects(r).map((l) => String(l['message'] ?? '')).sort();
/** The core-people table with the random parts (hist_id, and any random id in a HIST sort key) taken out, as sorted text. */
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
const tableText = (r: Run) => rowsOf(r).map((x) => {
  const p = plainRow(x)!;
  const hist = p['kind'] === 'HIST';
  const o = Object.fromEntries(Object.entries(p).filter(([k]) => !(hist && k === 'hist_id')).map(([k, v]) => [k, hist && k === 'sk' ? String(v).replace(UUID, '<id>') : v]).sort(([a], [b]) => (a < b ? -1 : 1)));
  return JSON.stringify(o);
}).sort().join('\n');
/** A person record's end state, for comparing two runs. */
const endState = (r: Run, id: string, t: string) => {
  const p = itemOf(r, pk(id, t), 'PROFILE');
  return { status: p?.status, version: p?.version, due: p?.due, due_at: p?.due_at, list_key: p?.list_key, hist: histFor(r, id, t).map((h) => [h['field'], h['old'], h['new']]) };
};
const countsOf = (r: Run) => strip(counts(r), 'message', 'level', 'timestamp', 'service', 'xray_trace_id', 'function_request_id', 'cold_start', 'function_name', 'function_arn', 'function_memory_size', 'sampling_rate');

/** AC-1's world: two New people of A, start reached, each pointing at an old row (no company) whose documents are not verified. */
const W1 = () => {
  const inv = { id: pid(1, '408a') }; const sub = { id: pid(2, '408a') };
  const rows = [
    profile({ ...inv, first: 'Thandi', last: 'Oldrow', employee_id: 'emp-408-old-inv', start: TODAY }),
    profile({ ...sub, first: 'Sipho', last: 'Oldrow', employee_id: 'emp-408-old-sub', start: shift(TODAY, -2), dueAt: shift(TODAY, -2) }),
  ];
  return { inv, sub, rows, employees: [oldRow('emp-408-old-inv', 'INVITED'), oldRow('emp-408-old-sub', 'SUBMITTED')] };
};
/** AC-2's world: one New person of A, start reached, pointing at an old row whose documents are verified. */
const W2 = () => {
  const v = { id: pid(1, '408v') };
  return { v, rows: [profile({ ...v, first: 'Ayanda', last: 'Oldrow', employee_id: 'emp-408-old-ver', start: shift(TODAY, -1), dueAt: shift(TODAY, -1), version: 5 })], employees: [oldRow('emp-408-old-ver', 'VERIFIED')] };
};
/** AC-3's people: one New person of company t, start reached, pointing at emp-408-old-x. */
const W3 = (t: string) => {
  const x = { id: pid(1, t === B ? '408b' : '408c'), tenant: t };
  return { x, rows: [profile({ ...x, first: 'Lerato', last: 'Crossco', employee_id: 'emp-408-old-x', start: shift(TODAY, -1), dueAt: shift(TODAY, -1) })] };
};

test.describe('NH-408 · ER-07 follow-up The daily job counts an old row with no company as the founding client\'s', () => {
  test('AC-1 Old row, not verified: with the setting infra/ gives peopleDaily (var.legacy_tenant_id = A, the founding client), a New person of A whose case row has no company and stage INVITED (and another, SUBMITTED) stays New: due re-armed to tomorrow, nothing else changes, no HIST line, counts waiting 2 and activated 0, no PEOPLE_DAILY_NO_CASE, one GetItem of each case, nothing written to employees', async ({}, testInfo) => {
    once(testInfo);
    test.setTimeout(180_000);
    const w = W1();
    const r = dailyDeployed({ rows: w.rows, employees: w.employees });
    expect(r.error, `the handler runs (${show(r)})`).toBeUndefined();
    expect.soft(deployedLegacy().found, 'peopleDaily runs with the setting infra/ gives it').toBe('var.legacy_tenant_id');
    for (const [p, i, name] of [[w.inv, 0, 'INVITED'], [w.sub, 1, 'SUBMITTED']] as const) {
      const was = plainRow(w.rows[i]!);
      const now = itemOf(r, pk(p.id), 'PROFILE');
      expect.soft(now?.status, `${name}: stays New`).toBe('NEW');
      expect.soft(now?.due_at, `${name}: due_at re-armed to tomorrow`).toBe(due(TOMORROW, pk(p.id), 'PROFILE'));
      expect.soft(now?.due, `${name}: still on the due list`).toBe('DUE');
      expect.soft(strip(now, 'due_at'), `${name}: status, version, changed_at and every other attribute unchanged`).toEqual(strip(was, 'due_at'));
      expect.soft(histFor(r, p.id).length, `${name}: no HIST line`).toBe(0);
    }
    const c = counts(r);
    expect.soft(c && [c['waiting'], c['activated']], 'counts: waiting 2, activated 0').toEqual([2, 0]);
    expect.soft(logsNamed(r, 'PEOPLE_DAILY_NO_CASE').length, 'no PEOPLE_DAILY_NO_CASE: the old row is the founding client\'s case').toBe(0);
    expect.soft(empCalls(r), 'one GetItem of each case and nothing else on the employees table').toEqual([['GetItem', 'emp-408-old-inv'], ['GetItem', 'emp-408-old-sub']]);
    expect.soft((r.tables[EMPLOYEES] ?? []).map((x) => JSON.stringify(x)).sort(), 'the employees table is as it was').toEqual(w.employees.map((x) => JSON.stringify(x)).sort());
  });

  test('AC-2 Old row, verified: with the setting infra/ gives peopleDaily, the same person whose old row has stage VERIFIED becomes Active (status, version + 1, HIST NEW to ACTIVE, due keys gone), activated 1, no PEOPLE_DAILY_NO_CASE', async ({}, testInfo) => {
    once(testInfo);
    test.setTimeout(180_000);
    const w = W2();
    const r = dailyDeployed({ rows: w.rows, employees: w.employees });
    expect(r.error, `the handler runs (${show(r)})`).toBeUndefined();
    const a = itemOf(r, pk(w.v.id), 'PROFILE');
    expect.soft([a?.status, a?.list_key, a?.version, a?.due, a?.due_at], 'Active, the list order key, version + 1, no due keys').toEqual(['ACTIVE', 'ACTIVE#oldrow#ayanda', 6, undefined, undefined]);
    expect.soft(histFor(r, w.v.id).map((h) => [h['field'], h['old'], h['new'], h['origin']]), 'one status HIST line NEW to ACTIVE, origin daily').toEqual([['status', 'NEW', 'ACTIVE', 'daily']]);
    const c = counts(r);
    expect.soft(c && [c['activated'], c['waiting']], 'counts: activated 1, waiting 0').toEqual([1, 0]);
    expect.soft(logsNamed(r, 'PEOPLE_DAILY_NO_CASE').length, 'no PEOPLE_DAILY_NO_CASE: the documents were checked').toBe(0);
    expect.soft(empCalls(r), 'one GetItem of the case').toEqual([['GetItem', 'emp-408-old-ver']]);
  });

  test('AC-3 Company B never inherits an old row: with LEGACY_TENANT_ID = A, B\'s person pointing at a row with no company (INVITED) ends exactly as the same person with no employees row; with LEGACY_TENANT_ID = B, A\'s person pointing at it ends exactly as A\'s person with no row', async ({}, testInfo) => {
    once(testInfo);
    test.setTimeout(240_000);
    for (const [legacy, t, name] of [[A, B, 'setting A, person of B'], [B, A, 'setting B, person of A']] as const) {
      const w = W3(t);
      const withOld = dailyWith(legacy, { rows: w.rows, employees: [oldRow('emp-408-old-x', 'INVITED')] });
      const noRow = dailyWith(legacy, { rows: w.rows, employees: [] });
      expect(withOld.error, `${name}: the handler runs (${show(withOld)})`).toBeUndefined();
      expect(noRow.error, `${name}, no row: the handler runs (${show(noRow)})`).toBeUndefined();
      expect.soft(endState(withOld, w.x.id, t), `${name}: the record ends as with no employees row (status, version, due keys, HIST)`).toEqual(endState(noRow, w.x.id, t));
      expect.soft(countsOf(withOld), `${name}: the same counts as with no row`).toEqual(countsOf(noRow));
      expect.soft(logsNamed(withOld, 'PEOPLE_DAILY_NO_CASE').length, `${name}: as many PEOPLE_DAILY_NO_CASE lines as with no row`).toBe(logsNamed(noRow, 'PEOPLE_DAILY_NO_CASE').length);
      expect.soft(endState(withOld, w.x.id, t).due_at, `${name}: not held back to wait for documents (that is the founding client's rule only)`).not.toBe(due(TOMORROW, pk(w.x.id, t), 'PROFILE'));
      expect.soft(empCalls(withOld), `${name}: one GetItem of the case`).toEqual([['GetItem', 'emp-408-old-x']]);
    }
  });

  test('AC-4 Rows with a company are unchanged: AC-16\'s world of stamped A cases, and its "row of company B" case, give the same tables, counts and log names with LEGACY_TENANT_ID = A as with no setting', async ({}, testInfo) => {
    once(testInfo);
    test.setTimeout(240_000);
    const P = (n: number) => ({ id: pid(n, 'new') });
    const v = P(1); const inv = P(2); const act = P(3); const none = P(4); const ahead = P(5); const active = P(6); const gone = P(7); const wd = P(8);
    const main = {
      rows: [
        profile({ ...v, first: 'Ayanda', last: 'Khumalo', employee_id: 'emp-v', start: shift(TODAY, -10), dueAt: shift(TODAY, -10), version: 3 }),
        profile({ ...inv, employee_id: 'emp-inv', start: TODAY }),
        profile({ ...act, employee_id: 'emp-act', start: shift(TODAY, -2), dueAt: shift(TODAY, -2) }),
        profile({ ...none, employee_id: null, start: TODAY }),
        profile({ ...ahead, employee_id: 'emp-ahead', start: shift(TODAY, 20), dueAt: TODAY }),
        profile({ ...active, status: 'ACTIVE', employee_id: 'emp-active', start: shift(TODAY, -30), dueAt: shift(TODAY, -1) }),
        profile({ ...gone, status: 'LEFT', employee_id: 'emp-gone', dueAt: shift(TODAY, -1) }),
        profile({ ...wd, status: 'WITHDRAWN', employee_id: 'emp-wd', dueAt: shift(TODAY, -1) }),
      ],
      employees: [employee('emp-v', A, 'VERIFIED'), employee('emp-inv', A, 'INVITED'), employee('emp-act', A, 'ACTIVE'), employee('emp-ahead', A, 'VERIFIED'), employee('emp-active', A, 'VERIFIED')],
    };
    const x = P(9);
    const other = { rows: [profile({ ...x, employee_id: 'emp-x', start: shift(TODAY, -1), dueAt: shift(TODAY, -1) })], employees: [employee('emp-x', B, 'INVITED')] };
    for (const [name, w] of [['AC-16\'s main world', main], ['a case row of company B', other]] as const) {
      const on = dailyWith(A, w);
      const off = dailyWith(undefined, w);
      expect(on.error, `${name}, setting A: the handler runs (${show(on)})`).toBeUndefined();
      expect(off.error, `${name}, no setting: the handler runs (${show(off)})`).toBeUndefined();
      expect.soft(tableText(on), `${name}: the same records, due keys and HIST lines`).toBe(tableText(off));
      expect.soft(countsOf(on), `${name}: the same counts`).toEqual(countsOf(off));
      expect.soft(logNames(on), `${name}: the same log lines`).toEqual(logNames(off));
      expect.soft(empCalls(on), `${name}: the same reads of the employees table`).toEqual(empCalls(off));
    }
  });

  test('AC-5 Empty or unset is today\'s rule: AC-1\'s world with LEGACY_TENANT_ID set to \'\' and with it unset: both people go Active with PEOPLE_DAILY_NO_CASE, as today', async ({}, testInfo) => {
    once(testInfo);
    test.setTimeout(240_000);
    for (const [legacy, name] of [['', 'set to \'\''], [undefined, 'unset']] as const) {
      const w = W1();
      const r = dailyWith(legacy, { rows: w.rows, employees: w.employees });
      expect(r.error, `${name}: the handler runs (${show(r)})`).toBeUndefined();
      for (const p of [w.inv, w.sub]) {
        const now = itemOf(r, pk(p.id), 'PROFILE');
        expect.soft([now?.status, now?.due, now?.due_at], `${name}: Active, keys gone (no case)`).toEqual(['ACTIVE', undefined, undefined]);
      }
      expect.soft(logsNamed(r, 'PEOPLE_DAILY_NO_CASE').length, `${name}: PEOPLE_DAILY_NO_CASE for each`).toBe(2);
      const c = counts(r);
      expect.soft(c && [c['activated'], c['waiting']], `${name}: counts activated 2, waiting 0`).toEqual([2, 0]);
    }
  });

  test('AC-6 No data in logs: in the runs of AC-1 to AC-3 no log line holds an employee_id, person id, name, stage value or company id', async ({}, testInfo) => {
    once(testInfo);
    test.setTimeout(300_000);
    const w1 = W1(); const w2 = W2(); const wb = W3(B); const wa = W3(A);
    const runs: [string, Run][] = [
      ['AC-1', dailyDeployed({ rows: w1.rows, employees: w1.employees })],
      ['AC-2', dailyDeployed({ rows: w2.rows, employees: w2.employees })],
      ['AC-3 B', dailyWith(A, { rows: wb.rows, employees: [oldRow('emp-408-old-x', 'INVITED')] })],
      ['AC-3 A', dailyWith(B, { rows: wa.rows, employees: [oldRow('emp-408-old-x', 'INVITED')] })],
    ];
    const secrets = [
      'emp-408-old-inv', 'emp-408-old-sub', 'emp-408-old-ver', 'emp-408-old-x', w1.inv.id, w1.sub.id, w2.v.id, wb.x.id, wa.x.id,
      'Thandi', 'Sipho', 'Ayanda', 'Lerato', 'Oldrow', 'Crossco', 'Caserow', 'INVITED', 'SUBMITTED', 'VERIFIED', A, B, 'TENANT#',
    ];
    for (const [name, r] of runs) {
      expect(r.error, `${name}: the handler runs (${show(r)})`).toBeUndefined();
      expect.soft(r.logs.length, `${name}: it logged (at least the done line)`).toBeGreaterThan(0);
      const text = r.logs.join('\n');
      expect.soft(secrets.filter((s) => text.includes(s)), `${name}: no log line holds an id, name, stage or company`).toEqual([]);
    }
  });

  test('AC-7 The setting in Terraform: peopleDaily has exactly three settings, the two tables by reference and LEGACY_TENANT_ID = var.legacy_tenant_id (not var.founding_tenant_id, not a quoted id); variable "legacy_tenant_id" and env/dev.tfvars\'s legacy line are as on the base', async ({}, testInfo) => {
    once(testInfo);
    const fns = dailyFunctions();
    expect(fns.map((f) => f.stack), 'exactly one function peopleDaily, in infra/').toEqual(['infra']);
    const set = settingsOf(fns[0]!.block);
    expect.soft(set.get('LEGACY_TENANT_ID'), 'LEGACY_TENANT_ID = var.legacy_tenant_id').toBe('var.legacy_tenant_id');
    expect.soft([...set.entries()].sort(), 'its settings: the two tables by reference and the old-row company').toEqual([
      ['CORE_PEOPLE_TABLE', 'aws_dynamodb_table.core_people.name'], ['EMPLOYEES_TABLE', 'aws_dynamodb_table.employees.name'], ['LEGACY_TENANT_ID', 'var.legacy_tenant_id'],
    ]);
    const base = baseCommit();
    const varBlock = (text: string | null) => {
      if (text === null) return null;
      const f = join(mkdtempSync(join(tmpdir(), 'nh-408-vars-')), 'variables.tf');
      writeFileSync(f, text);
      const b = blocks([f], 'variable').filter((x) => x.labels[0] === 'legacy_tenant_id');
      return b.length === 1 ? stripComments(b[0]!.raw).replace(/\s+/g, '') : `found ${b.length}`;
    };
    expect.soft(varBlock(textNow('infra/variables.tf')), 'variable "legacy_tenant_id" is as on the base (default, empty allowed, its check)').toBe(varBlock(textAt(base, 'infra/variables.tf')));
    const legacyLines = (text: string | null) => (text ?? '').split('\n').filter((l) => /^\s*legacy_tenant_id\s*=/.test(l)).map((l) => l.replace(/\s+/g, ''));
    expect.soft(legacyLines(textNow('infra/env/dev.tfvars')), 'env/dev.tfvars\'s legacy_tenant_id line is as on the base').toEqual(legacyLines(textAt(base, 'infra/env/dev.tfvars')));
  });

  test('AC-8 Only the one file: the change that gives peopleDaily LEGACY_TENANT_ID touches infra/people-daily.tf and nothing else outside the acceptance tests (not lambda/, infra/variables.tf, infra/env/, talent-flow-infra/, scripts/)', async ({}, testInfo) => {
    once(testInfo);
    const base = baseCommit();
    const had = /LEGACY_TENANT_ID/.test(stripComments(textAt(base, 'infra/people-daily.tf') ?? ''));
    const has = /LEGACY_TENANT_ID/.test(stripComments(textNow('infra/people-daily.tf') ?? ''));
    test.skip(had || !has, 'judged on the change that adds LEGACY_TENANT_ID to infra/people-daily.tf: this change does not');
    const outside = changedFiles(base).filter((f) => f !== 'infra/people-daily.tf' && !f.startsWith('pepla-web/e2e/acceptance/'));
    expect(outside, 'no file outside infra/people-daily.tf and the locked acceptance tests changed').toEqual([]);
  });
});
