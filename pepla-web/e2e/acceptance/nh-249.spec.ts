import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ON_DEV, expect, test } from './support/fixtures';
import { LAMBDA, REPO, runPack, type Cancel, type IndexSnapshot, type Row, type Tables } from './support/nh-249/lambda-harness';
import { A, B, TABLE, ask, bodyOf, calls, describe, packTables, rowsOf, statusOf } from './support/nh-249/world';
import { C } from './support/nh-249/callers';
import { configRows, defaultOf } from './support/nh-249/standard';
import { devEnv } from './support/nh-249/dev';

/**
 * NH-249 · REC-12 before prod: save a Recruitment setting as one all-or-nothing write. Amber (D-249.6).
 * One test per acceptance criterion, written from the card before any code. Spec: /mnt/project-files/onboarding-cards/specs/NH-249.md
 * (decisions D-249.1 to D-249.7 in onboarding-cards/DECISIONS.md). Notes: onboarding-cards/specs/NH-249-tests-for-review.md
 * (the bar: "What these tests must catch").
 *
 * AC-1 to AC-9 run the real lambda/manageTalentFlowConfig and the real shared files, each call in a fresh Node process, against a fake
 * AWS (support/nh-249/fake-aws, REC-12's copy with code added only: a cancelled transaction carries CancellationReasons, a run can cancel a
 * transaction with a given reason, and an index can answer from rows of an earlier moment). Company A holds the Standard pack (written by
 * the real pack script, every type at version 1); company B has no settings unless a test packs it. AC-10 reads code, Terraform and the
 * OpenAPI file as text. AC-11 runs on pepla-dev only (@pepla-dev). Nothing here calls AWS or any AI: Bedrock is refused by the fake.
 *
 * Pinned by the test writer where the card is silent (each is in the review notes for the BA to confirm):
 *  - D-T-249.1 The tests use RETENTION (one number, the simplest shape) unless a test says otherwise; nothing here depends on the type.
 *  - D-T-249.2 The worlds with versions 2 and 3 are built as rows (support below), not by saving through the handler under test.
 *  - D-T-249.3 A cancellation is judged by its reasons: a cancelled transaction whose only reason is ThrottlingError is "any other error"
 *    (rule 3), so 500, not 409. A cancellation whose message names no reason but whose CancellationReasons say ConditionalCheckFailed is
 *    a lost race (rule 3, R-1).
 *  - D-T-249.4 The order of the items inside the transaction is the builder's; the tests read the items by their keys.
 *  - D-T-249.5 Rule 6's CONFIG_SAVE_STALE line is checked in AC-4, the way rule 6 spells it.
 */

const once = (projectName: string) => {
  test.skip(ON_DEV, 'No-backend run only: it runs the code against a fake AWS or reads files.');
  test.skip(projectName !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
};
const CONFIG = TABLE.config;
const TYPE = 'RETENTION';
const STALE = { error: 'Conflict', code: 'STALE_VERSION' };
const BAD_VERSION = { error: 'Bad request', code: 'INVALID_FIELD', field: 'expected_version' };
const INVALID = { error: 'Bad request', code: 'INVALID_SETTING' };
const FORBIDDEN = { error: 'Forbidden' };
const SERVER = { error: 'Internal server error' };
const WRITE_OPS = /PutItem|UpdateItem|DeleteItem|BatchWriteItem|TransactWriteItems/;
/** The fields of a version row, as today's code writes them (rule 2). */
const VERSION_FIELDS = ['GSI1PK', 'GSI1SK', 'PK', 'SK', 'configType', 'createdAt', 'data', 'isActive', 'tenant_id', 'version'];
/** The fields of an audit row, as today's writeAudit builds it (rule 2). */
const AUDIT_FIELDS = ['PK', 'SK', 'at', 'by', 'from_version', 'tenant_id', 'to_version', 'type'];

// ---------------------------------------------------------------- small helpers

const clone = <T>(v: T): T => structuredClone(v);
type Opts = { cancel?: Cancel; indexSnapshot?: IndexSnapshot; fail?: any };
const manage = (caller: any, method: string, body: unknown, t: Tables, opts: Opts = {}) =>
  ask('manageTalentFlowConfig', caller, { method, body }, { tables: t, ...opts });
/** A PUT of `type`; `expected` undefined sends no expected_version at all. */
const put = (data: unknown, expected: unknown, t: Tables, opts: Opts & { caller?: any; type?: string; extra?: Record<string, unknown> } = {}) =>
  manage(opts.caller ?? C.adminOnly, 'PUT', { configType: opts.type ?? TYPE, data, ...(expected === undefined ? {} : { expected_version: expected }), ...(opts.extra ?? {}) }, t, opts);
const post = (data: unknown, t: Tables, opts: Opts & { caller?: any; type?: string } = {}) =>
  manage(opts.caller ?? C.adminB, 'POST', { configType: opts.type ?? TYPE, data }, t, opts);
const same = (r: { tables: Tables }, t: Tables) => JSON.stringify(r.tables) === JSON.stringify(t);
const dbWrites = (r: { calls: any[] }) => calls(r).filter((c) => c.service === 'dynamodb' && WRITE_OPS.test(c.op));
const logs = (r: { calls: any[] }) => r.calls.filter((c: any) => c.service === 'log').map((c: any) => `${c.message}${c.extra === undefined ? '' : ' ' + JSON.stringify(c.extra)}`);
const versions = (t: Tables, company: string, type = TYPE) => configRows(t, company, type);
const active = (t: Tables, company: string, type = TYPE) => versions(t, company, type).filter((r) => r['isActive'] === true);
const audits = (t: Tables, company: string, type = TYPE) =>
  rowsOf(t, CONFIG).filter((r) => r['PK'] === `TENANT#${company}` && String(r['SK']).startsWith(`AUDIT#${type}#`)).sort((a, b) => a['to_version'] - b['to_version']);
const rowsText = (t: Tables, company: string) => JSON.stringify((t[CONFIG] ?? []).filter((r) => JSON.stringify(r).includes(`TENANT#${company}`)));
const unwrap = (v: any): any => ('S' in v ? v.S : 'N' in v ? Number(v.N) : 'BOOL' in v ? v.BOOL : 'NULL' in v ? null : 'L' in v ? v.L.map(unwrap) : 'M' in v ? Object.fromEntries(Object.entries(v.M).map(([k, x]) => [k, unwrap(x)])) : v);
const plainOf = (r: Record<string, any> | undefined) => Object.fromEntries(Object.entries(r ?? {}).map(([k, v]) => [k, unwrap(v)]));
/** The items of the one transaction a run sent: [kind, input] with the item or key as plain values. */
const itemsOf = (call: any): { kind: string; input: any; row: Record<string, any> }[] =>
  (call?.input?.TransactItems ?? []).map((t: any) => {
    const kind = Object.keys(t)[0]!;
    const input = t[kind];
    return { kind, input, row: plainOf(kind === 'Put' ? input.Item : input.Key) };
  });
/** Every row a run's write calls name (a transaction's items, or a single Put or Update), as plain values. */
const writtenRows = (r: { calls: any[] }) =>
  dbWrites(r).flatMap((c) => (c.op === 'TransactWriteItems' ? itemsOf(c) : [{ kind: c.op === 'PutItem' ? 'Put' : 'Update', input: c.input, row: plainOf(c.op === 'PutItem' ? c.input.Item : c.input.Key) }]));

/**
 * Company `company`'s `type` with versions 1 to `top`, only `top` active and in the active index (D-T-249.2): the rows today's code leaves
 * after `top - 1` saves, without the audit rows. Each version's data is the pack's with notHiredMonths = 6 + version - 1.
 */
function withVersions(t: Tables, company: string, top: number, type = TYPE): Tables {
  const out = clone(t);
  const rows = out[CONFIG]!;
  const v1 = rows.find((r) => (r['PK'] as any)?.S === `TENANT#${company}` && (r['SK'] as any)?.S === `CONFIG#${type}#v1`);
  if (!v1) throw new Error(`company ${company} has no ${type} version 1 to build on`);
  for (let v = 2; v <= top; v++) {
    const r: Row = clone(v1);
    r['SK'] = { S: `CONFIG#${type}#v${v}` };
    r['version'] = { N: String(v) };
    if (type === 'RETENTION') r['data'] = { M: { notHiredMonths: { N: String(6 + v - 1) } } };
    r['createdAt'] = { S: `2026-11-2${v}T08:00:00.000Z` };
    rows.push(r);
  }
  for (const r of rows) {
    const sk = (r['SK'] as any)?.S as string;
    if ((r['PK'] as any)?.S !== `TENANT#${company}` || !sk?.startsWith(`CONFIG#${type}#v`)) continue;
    if (Number(sk.split('#v')[1]) === top) continue;
    r['isActive'] = { BOOL: false };
    delete r['GSI1PK'];
    delete r['GSI1SK'];
  }
  return out;
}
/** Company A with RETENTION at version 3 (1 and 2 kept, inactive). */
const aAt3 = () => withVersions(packTables(), A, 3);
/** Companies A and B, both with the Standard pack (B's from the real pack script). */
let both: Tables | undefined;
function bothPacked(): Tables {
  if (!both) {
    const r = runPack(B, 'dev', { tables: packTables() });
    if (r.code !== 0) throw new Error(`the Standard pack did not run for company B (exit ${r.code}): ${(r.stdout + r.stderr).slice(-600)}`);
    both = r.tables;
  }
  return clone(both);
}

test.describe('NH-249 · Save a Recruitment setting as one all-or-nothing write', () => {
  // ---------------------------------------------------------------- control

  test('Control: the fixtures are good requests (the pack holds RETENTION version 1, a recruiter reads it, the built worlds read as built)', async ({}, testInfo) => {
    once(testInfo.project.name);
    const base = packTables();
    expect(versions(base, A).map((r) => [r['version'], r['isActive']]), 'company A holds RETENTION version 1, active').toEqual([[1, true]]);
    expect(versions(base, B), 'company B holds no RETENTION').toEqual([]);
    const read = ask('manageTalentFlowConfig', C.recruiter, { method: 'GET', query: { configType: TYPE, active: 'true' } }, { tables: aAt3() });
    expect([statusOf(read), bodyOf(read)?.version, bodyOf(read)?.data], `a recruiter reads version 3 of the built world (${describe(read)})`).toEqual([200, 3, { notHiredMonths: 8 }]);
    const lagged = ask('manageTalentFlowConfig', C.recruiter, { method: 'GET', query: { configType: TYPE, active: 'true' } }, { tables: aAt3(), indexSnapshot: { index: 'GSI1-active-configs', table: CONFIG, rows: withVersions(packTables(), A, 2)[CONFIG]! } });
    expect(bodyOf(lagged)?.version, 'with the index snapshot the active read still says version 2 (the lag AC-6 needs)').toBe(2);
    expect(bodyOf(post({ notHiredMonths: 6 }, base, { caller: C.adminOnly }))?.error, 'POST of a type A already holds is today\'s 409').toMatch(/^Config already exists for configType=RETENTION/);
  });

  // ---------------------------------------------------------------- AC-1

  test('AC-1 One write per save: a PUT is one TransactWriteItems of three items (two for a first save), a POST of two; no PutItem or UpdateItem; the rows are today\'s rows', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(3 * 60_000);
    const base = packTables();

    // N = 1: Put v2, Update v1, Put audit.
    const r = put({ notHiredMonths: 9 }, 1, base);
    expect(statusOf(r), `A's Admin saves with expected_version 1 (${describe(r)})`).toBe(200);
    const w = dbWrites(r);
    expect.soft(w.map((c) => `${c.op} ${c.table ?? ''}`.trim()), 'exactly one DynamoDB write call: one TransactWriteItems (no PutItem, no UpdateItem)').toEqual(['TransactWriteItems']);
    const items = itemsOf(w.find((c) => c.op === 'TransactWriteItems'));
    expect.soft(items.length, 'the transaction holds three items').toBe(3);
    expect.soft(items.every((i) => i.input.TableName === CONFIG), 'all on the config table').toBe(true);
    const newVersion = items.find((i) => i.kind === 'Put' && i.row['SK'] === `CONFIG#${TYPE}#v2`);
    const oldOff = items.find((i) => i.kind === 'Update' && i.row['SK'] === `CONFIG#${TYPE}#v1`);
    const audit = items.find((i) => i.kind === 'Put' && String(i.row['SK']).startsWith(`AUDIT#${TYPE}#`));
    expect.soft([!!newVersion, !!oldOff, !!audit], 'the items are Put version 2, Update version 1, Put the audit row').toEqual([true, true, true]);
    expect.soft(newVersion?.input.ConditionExpression, 'Put version 2 only if it does not exist').toMatch(/attribute_not_exists\(\s*PK\s*\)/);
    expect.soft(audit?.input.ConditionExpression, 'Put the audit row only if it does not exist').toMatch(/attribute_not_exists\(\s*PK\s*\)/);
    expect.soft(oldOff?.input.ConditionExpression, 'Update version 1 carries a condition (rule 2: isActive = true)').toBeTruthy();
    // The rows after: today's rows.
    const rows = versions(r.tables, A);
    expect.soft(rows.map((x) => [x['version'], x['isActive'], x['GSI1PK'] !== undefined]), 'version 1 kept, switched off and out of the index; version 2 active and in it').toEqual([[1, false, false], [2, true, true]]);
    const v2 = rows[1] ?? {};
    expect.soft(Object.keys(v2).sort(), 'version 2 holds today\'s fields, no more, no less').toEqual(VERSION_FIELDS);
    expect.soft([v2['PK'], v2['SK'], v2['GSI1PK'], v2['GSI1SK'], v2['tenant_id'], v2['configType'], v2['version'], v2['data']], 'version 2\'s keys and values').toEqual([`TENANT#${A}`, `CONFIG#${TYPE}#v2`, `TENANT#${A}#ACTIVE`, `CONFIG#${TYPE}`, A, TYPE, 2, { notHiredMonths: 9 }]);
    expect.soft(Number.isNaN(Date.parse(String(v2['createdAt']))), 'createdAt is a time').toBe(false);
    const v1before = versions(base, A)[0] ?? {};
    const { isActive: _a, GSI1PK: _p, GSI1SK: _s, ...v1rest } = v1before;
    const { isActive: _b, ...v1after } = rows[0] ?? {};
    expect.soft(v1after, 'version 1 is otherwise as it was (only isActive and the index keys moved)').toEqual(v1rest);
    const a = audits(r.tables, A);
    expect.soft(a.length, 'one audit row').toBe(1);
    expect.soft(Object.keys(a[0] ?? {}).sort(), 'the audit row holds today\'s fields: type, from_version, to_version, by, at, tenant_id').toEqual(AUDIT_FIELDS);
    expect.soft([a[0]?.['type'], a[0]?.['from_version'], a[0]?.['to_version'], a[0]?.['by'], a[0]?.['tenant_id']], 'from 1 to 2, by the caller, company A').toEqual([TYPE, 1, 2, 'sub-admin-a', A]);
    expect.soft(a[0]?.['SK'], 'its key is AUDIT#<type>#<at>#v<to>').toBe(`AUDIT#${TYPE}#${a[0]?.['at']}#v2`);

    // N = 0 on a type with nothing saved: Put v1, Put audit.
    const b = bothPacked();
    const bNone = withVersions(b, B, 1);
    const bRows = (bNone[CONFIG] ?? []).filter((x) => !((x['PK'] as any)?.S === `TENANT#${B}` && String((x['SK'] as any)?.S).startsWith(`CONFIG#${TYPE}#`)));
    const empty = { ...bNone, [CONFIG]: bRows };
    expect(versions(empty, B), 'control: B holds no RETENTION in this world').toEqual([]);
    const first = put({ notHiredMonths: 4 }, 0, empty, { caller: C.adminB });
    expect(statusOf(first), `B's Admin saves a first RETENTION with expected_version 0 (${describe(first)})`).toBe(200);
    const fw = dbWrites(first);
    expect.soft(fw.map((c) => c.op), 'a first save: one TransactWriteItems').toEqual(['TransactWriteItems']);
    const fi = itemsOf(fw[0]);
    expect.soft(fi.map((i) => `${i.kind} ${String(i.row['SK']).replace(/#20\d\d-.*#v/, '#<at>#v')}`).sort(), 'two items: Put version 1 and Put the audit row').toEqual([`Put AUDIT#${TYPE}#<at>#v1`, `Put CONFIG#${TYPE}#v1`]);
    expect.soft(audits(first.tables, B).map((x) => [x['from_version'], x['to_version'], x['tenant_id']]), 'the audit row says 0 to 1, company B').toEqual([[0, 1, B]]);

    // POST: two items, the same rows.
    const made = post({ notHiredMonths: 5 }, empty);
    expect(statusOf(made), `B's Admin creates RETENTION by POST (${describe(made)})`).toBe(201);
    const pw = dbWrites(made);
    expect.soft(pw.map((c) => c.op), 'a POST: one TransactWriteItems, no PutItem').toEqual(['TransactWriteItems']);
    const pi = itemsOf(pw[0]);
    expect.soft(pi.map((i) => `${i.kind} ${String(i.row['SK']).replace(/#20\d\d-.*#v/, '#<at>#v')}`).sort(), 'two items: Put version 1 and Put the audit row').toEqual([`Put AUDIT#${TYPE}#<at>#v1`, `Put CONFIG#${TYPE}#v1`]);
    expect.soft(pi.every((i) => i.kind !== 'Put' || /attribute_not_exists\(\s*PK\s*\)/.test(i.input.ConditionExpression ?? '')), 'both Puts only if the row does not exist').toBe(true);
    const pv = versions(made.tables, B);
    expect.soft(pv.map((x) => Object.keys(x).sort()), 'version 1 holds today\'s fields').toEqual([VERSION_FIELDS]);
    expect.soft(audits(made.tables, B).map((x) => [Object.keys(x).sort(), x['from_version'], x['to_version'], x['by'], x['tenant_id']]), 'the audit row: today\'s fields, 0 to 1, by B\'s Admin, company B').toEqual([[AUDIT_FIELDS, 0, 1, 'sub-admin-b', B]]);
  });

  // ---------------------------------------------------------------- AC-2

  test('AC-2 Versions as before: saves with expected_version 1 then 2 make versions 2 and 3, all kept, only 3 active, one audit row per save; a first save with 0 answers version 1', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(3 * 60_000);
    const base = packTables();
    const s1 = put({ notHiredMonths: 9 }, 1, base);
    expect.soft([statusOf(s1), bodyOf(s1)], `the first save answers version 2, previous 1 (${describe(s1)})`).toEqual([200, { configType: TYPE, version: 2, previousVersion: 1 }]);
    const s2 = put({ notHiredMonths: 10 }, 2, s1.tables);
    expect.soft([statusOf(s2), bodyOf(s2)], `the second save answers version 3, previous 2 (${describe(s2)})`).toEqual([200, { configType: TYPE, version: 3, previousVersion: 2 }]);
    const rows = versions(s2.tables, A);
    expect.soft(rows.map((r) => r['version']), 'all three versions are kept').toEqual([1, 2, 3]);
    expect.soft(rows.map((r) => r['isActive']), 'only version 3 is active').toEqual([false, false, true]);
    expect.soft(rows.map((r) => r['GSI1PK'] !== undefined || r['GSI1SK'] !== undefined), 'only version 3 is in the active index').toEqual([false, false, true]);
    expect.soft(rows.map((r) => r['data']), 'each version holds its own data').toEqual([versions(base, A)[0]?.['data'], { notHiredMonths: 9 }, { notHiredMonths: 10 }]);
    expect.soft(audits(s2.tables, A).map((r) => [r['from_version'], r['to_version']]), 'one audit row per save, with the right from and to').toEqual([[1, 2], [2, 3]]);
    // A first save of a type with nothing saved: expected_version 0.
    const first = put({ notHiredMonths: 4 }, 0, base, { caller: C.adminB });
    const fb = bodyOf(first) ?? {};
    expect.soft([statusOf(first), Object.keys(fb).sort()], `B's first save answers { configType, version, data, updatedAt } (${describe(first)})`).toEqual([200, ['configType', 'data', 'updatedAt', 'version']]);
    expect.soft([fb.configType, fb.version, fb.data, Number.isNaN(Date.parse(String(fb.updatedAt)))], 'version 1, the data saved, a time').toEqual([TYPE, 1, { notHiredMonths: 4 }, false]);
    expect.soft(versions(first.tables, B).map((r) => [r['version'], r['isActive'], r['GSI1PK']]), 'B holds version 1, active, in the index').toEqual([[1, true, `TENANT#${B}#ACTIVE`]]);
  });

  // ---------------------------------------------------------------- AC-3

  test('AC-3 expected_version is required: missing, "3", 3.5, -1 and null are 400 INVALID_FIELD with nothing written; an invalid setting is still INVALID_SETTING first; a Recruiter is still 403', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(3 * 60_000);
    const t = aAt3();
    for (const [what, v] of [['no expected_version', undefined], ['"3" (text)', '3'], ['3.5', 3.5], ['-1', -1], ['null', null]] as const) {
      const r = put({ notHiredMonths: 9 }, v, t);
      expect.soft([statusOf(r), bodyOf(r)], `${what} with version 3 active: 400 INVALID_FIELD expected_version (${describe(r)})`).toEqual([400, BAD_VERSION]);
      expect.soft(same(r, t), `${what}: nothing is written`).toBe(true);
      expect.soft(dbWrites(r).length, `${what}: no write call`).toBe(0);
      expect.soft(JSON.stringify(calls(r)).includes(`CONFIG#${TYPE}`), `${what}: the setting's own versions are not read (the check comes before the save, rule 1)`).toBe(false);
    }
    // Rule 1 order (D-249.2): the checks before it answer first.
    const invalid = put({ notHiredMonths: 0 }, undefined, t);
    expect.soft([statusOf(invalid), bodyOf(invalid)], 'an invalid setting with no expected_version: still 400 INVALID_SETTING').toEqual([400, INVALID]);
    const invalidText = put({ notHiredMonths: 0 }, '3', t);
    expect.soft([statusOf(invalidText), bodyOf(invalidText)], 'an invalid setting with a bad expected_version: still 400 INVALID_SETTING').toEqual([400, INVALID]);
    const recruiter = put({ notHiredMonths: 9 }, undefined, t, { caller: C.recruiter });
    expect.soft([statusOf(recruiter), bodyOf(recruiter)], 'a Recruiter\'s save with no expected_version: still 403').toEqual([403, FORBIDDEN]);
    const noData = manage(C.adminOnly, 'PUT', { configType: TYPE }, t);
    expect.soft([statusOf(noData), bodyOf(noData)], 'no data and no expected_version: still "configType and data are required"').toEqual([400, { error: 'configType and data are required' }]);
    for (const r of [invalid, invalidText, recruiter, noData]) expect.soft(same(r, t), 'and nothing is written').toBe(true);
    // The right one still saves.
    const right = put({ notHiredMonths: 9 }, 3, t);
    expect.soft([statusOf(right), bodyOf(right)?.version], `control: expected_version 3 saves version 4 (${describe(right)})`).toEqual([200, 4]);
  });

  // ---------------------------------------------------------------- AC-4

  test('AC-4 A stale or wrong expected_version (1, 2, 4, 0 while 3 is active) is 409 STALE_VERSION and the tables are byte for byte as before', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(3 * 60_000);
    const t = aAt3();
    for (const [what, v] of [['1 (stale)', 1], ['2 (stale)', 2], ['4 (not made yet)', 4], ['0 (nothing saved)', 0]] as const) {
      const r = put({ notHiredMonths: 9 }, v, t);
      expect.soft([statusOf(r), bodyOf(r)], `expected_version ${what} while 3 is active: 409 STALE_VERSION (${describe(r)})`).toEqual([409, STALE]);
      expect.soft(same(r, t), `expected_version ${what}: no version, no flag change, no audit row`).toBe(true);
      expect.soft(logs(r).filter((l) => l.includes('CONFIG_SAVE_STALE')), `expected_version ${what}: the log says CONFIG_SAVE_STALE with the type and the version sent (rule 6)`).toEqual([`CONFIG_SAVE_STALE configType=${TYPE} expected=${v}`]);
    }
    expect.soft(active(t, A).map((r) => r['version']), 'control: version 3 is the one active row').toEqual([3]);
  });

  // ---------------------------------------------------------------- AC-5

  test('AC-5 A lost race is 409, not 500: two saves with expected_version 3, the second loses with nothing written; a TransactionConflict is 409 too', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(4 * 60_000);
    const t = aAt3();
    const first = put({ notHiredMonths: 11 }, 3, t);
    expect([statusOf(first), bodyOf(first)?.version], `the first save answers 200 version 4 (${describe(first)})`).toEqual([200, 4]);
    const check = (r: any, label: string) => {
      expect.soft([statusOf(r), bodyOf(r)], `${label}: 409 STALE_VERSION (${describe(r)})`).toEqual([409, STALE]);
      expect.soft(same(r, first.tables), `${label}: nothing written on top of the first save`).toBe(true);
      expect.soft(versions(r.tables, A).filter((x) => x['version'] === 4).length, `${label}: exactly one version 4`).toBe(1);
      expect.soft(versions(r.tables, A).filter((x) => x['version'] === 4)[0]?.['data'], `${label}: holding the first save's data`).toEqual({ notHiredMonths: 11 });
      expect.soft(audits(r.tables, A).filter((x) => x['to_version'] === 4).map((x) => x['from_version']), `${label}: one audit row, 3 to 4`).toEqual([3]);
      expect.soft(versions(r.tables, A).filter((x) => x['version'] === 3)[0]?.['isActive'], `${label}: version 3 is switched off`).toBe(false);
      expect.soft(active(r.tables, A).map((x) => x['version']), `${label}: one active version, 4`).toEqual([4]);
    };
    // The second save runs on the first's result.
    check(put({ notHiredMonths: 12 }, 3, first.tables), 'the second save, sent after the first');
    // The real race: the second read the active index before the first wrote (the index still says 3), then writes after it.
    check(put({ notHiredMonths: 12 }, 3, first.tables, { indexSnapshot: { index: 'GSI1-active-configs', table: CONFIG, rows: t[CONFIG]! } }), 'the second save, whose index read came before the first save');

    // Another save on the same rows at the same moment: DynamoDB cancels with TransactionConflict.
    const conflict = put({ notHiredMonths: 12 }, 3, t, { cancel: { reason: 'TransactionConflict' } });
    expect.soft([statusOf(conflict), bodyOf(conflict)], `a transaction cancelled with TransactionConflict: 409 STALE_VERSION (${describe(conflict)})`).toEqual([409, STALE]);
    expect.soft(same(conflict, t), 'and nothing is written').toBe(true);
    // The reason is read from CancellationReasons (rule 3, R-1), not from the words of the message.
    const quiet = put({ notHiredMonths: 12 }, 3, t, { cancel: { reason: 'ConditionalCheckFailed', message: 'Transaction cancelled.' } });
    expect.soft([statusOf(quiet), bodyOf(quiet)], `a cancellation whose reasons say ConditionalCheckFailed and whose message names none: 409 (${describe(quiet)})`).toEqual([409, STALE]);
    expect.soft(same(quiet, t), 'and nothing is written').toBe(true);
    // POST's lost race: rule 4.
    const conflictPost = post({ notHiredMonths: 6 }, t, { cancel: { reason: 'TransactionConflict' } });
    expect.soft([statusOf(conflictPost), bodyOf(conflictPost)], `a POST cancelled with TransactionConflict: 409 STALE_VERSION (${describe(conflictPost)})`).toEqual([409, STALE]);
    expect.soft(same(conflictPost, t), 'and nothing is written').toBe(true);
  });

  // ---------------------------------------------------------------- AC-6

  test('AC-6 The index is not trusted for the decision: with the index still on version 2 while 3 is the active row, expected_version 3 saves version 4 and 2 is 409', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(3 * 60_000);
    const t = aAt3();
    const lag: IndexSnapshot = { index: 'GSI1-active-configs', table: CONFIG, rows: withVersions(packTables(), A, 2)[CONFIG]! };
    const right = put({ notHiredMonths: 11 }, 3, t, { indexSnapshot: lag });
    expect.soft([statusOf(right), bodyOf(right)], `expected_version 3 (the real active row): 200 version 4 (${describe(right)})`).toEqual([200, { configType: TYPE, version: 4, previousVersion: 3 }]);
    const rows = versions(right.tables, A);
    expect.soft(rows.map((r) => [r['version'], r['isActive'], r['GSI1PK'] !== undefined]), 'version 3 switched off and out of the index, version 4 active').toEqual([[1, false, false], [2, false, false], [3, false, false], [4, true, true]]);
    expect.soft(audits(right.tables, A).map((r) => [r['from_version'], r['to_version']]), 'one audit row, 3 to 4').toEqual([[3, 4]]);
    const wrong = put({ notHiredMonths: 11 }, 2, t, { indexSnapshot: lag });
    expect.soft([statusOf(wrong), bodyOf(wrong)], `expected_version 2 (what the lagging index says): 409 STALE_VERSION (${describe(wrong)})`).toEqual([409, STALE]);
    expect.soft(same(wrong, t), 'and nothing is written').toBe(true);
  });

  // ---------------------------------------------------------------- AC-7

  test('AC-7 A failed write leaves nothing half done: a throttled transaction is 500 with the tables unchanged, the retry saves once; never two active versions', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(4 * 60_000);
    const t = aAt3();
    const throttle = { service: 'dynamodb', ops: ['TransactWriteItems'], nth: 1, name: 'ThrottlingException', message: 'Rate of requests exceeds the allowed throughput.' };
    const failed = put({ notHiredMonths: 11 }, 3, t, { fail: throttle });
    expect.soft([statusOf(failed), bodyOf(failed)], `a throttled transaction: 500 Internal server error (${describe(failed)})`).toEqual([500, SERVER]);
    expect.soft(calls(failed).some((c: any) => c.op === 'TransactWriteItems'), 'the save was sent as a transaction (the throttle hit it)').toBe(true);
    expect.soft(same(failed, t), 'the tables are unchanged: no new version, no flag change, no audit row').toBe(true);
    const retry = put({ notHiredMonths: 11 }, 3, failed.tables);
    expect.soft([statusOf(retry), bodyOf(retry)?.version], `the retry with the same expected_version saves version 4 (${describe(retry)})`).toEqual([200, 4]);
    expect.soft(versions(retry.tables, A).map((r) => r['version']), 'version 4 once').toEqual([1, 2, 3, 4]);
    expect.soft(active(retry.tables, A).map((r) => r['version']), 'one active version').toEqual([4]);
    expect.soft(audits(retry.tables, A).map((r) => r['to_version']), 'one audit row').toEqual([4]);
    // A cancellation whose only reason is a throttle is "any other error" (D-T-249.3): 500, nothing written.
    const throttledCancel = put({ notHiredMonths: 11 }, 3, t, { cancel: { reason: 'ThrottlingError' } });
    expect.soft([statusOf(throttledCancel), bodyOf(throttledCancel)], `a transaction cancelled with ThrottlingError: 500, not 409 (${describe(throttledCancel)})`).toEqual([500, SERVER]);
    expect.soft(same(throttledCancel, t), 'and nothing is written').toBe(true);
    // Whatever call fails second, no path leaves two active versions or a version without its audit row.
    for (const nth of [1, 2, 3]) {
      const r = put({ notHiredMonths: 11 }, 3, t, { fail: { service: 'dynamodb', ops: ['PutItem', 'UpdateItem', 'TransactWriteItems', 'BatchWriteItem', 'DeleteItem'], nth, name: 'ThrottlingException', message: 'Rate exceeded' } });
      expect.soft(active(r.tables, A).length, `write call ${nth} fails: at most one active version`).toBeLessThanOrEqual(1);
      if (statusOf(r) === 200) expect.soft(audits(r.tables, A).map((x) => x['to_version']), `write call ${nth} fails yet the save answered 200: version 4 has its audit row`).toEqual([4]);
      else expect.soft([statusOf(r), same(r, t)], `write call ${nth} fails: 500 and nothing written (${describe(r)})`).toEqual([500, true]);
    }
  });

  // ---------------------------------------------------------------- AC-8

  test('AC-8 POST: a new type is one transaction (version 1 and its audit row, 0 to 1); a POST that lost the race is 409 STALE_VERSION with nothing written; today\'s "already exists" 409 stays', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(3 * 60_000);
    const base = packTables();
    const made = post({ notHiredMonths: 6 }, base);
    expect.soft([statusOf(made), bodyOf(made)], `B's Admin creates RETENTION (${describe(made)})`).toEqual([201, { configType: TYPE, version: 1 }]);
    expect.soft(dbWrites(made).map((c) => c.op), 'one transaction').toEqual(['TransactWriteItems']);
    expect.soft(versions(made.tables, B).map((r) => [r['version'], r['isActive'], r['data']]), 'version 1, active').toEqual([[1, true, { notHiredMonths: 6 }]]);
    expect.soft(audits(made.tables, B).map((r) => [r['from_version'], r['to_version'], r['by']]), 'its audit row, 0 to 1').toEqual([[0, 1, 'sub-admin-b']]);
    // Someone else made version 1 after this POST read the index (the index still shows nothing for B).
    const lag: IndexSnapshot = { index: 'GSI1-active-configs', table: CONFIG, rows: base[CONFIG]! };
    const lost = post({ notHiredMonths: 7 }, made.tables, { indexSnapshot: lag });
    expect.soft([statusOf(lost), bodyOf(lost)], `the POST that lost the race: 409 STALE_VERSION (${describe(lost)})`).toEqual([409, STALE]);
    expect.soft(same(lost, made.tables), 'and nothing is written (version 1 and its one audit row stay as the winner wrote them)').toBe(true);
    // Today's guard stays: the index shows an active version.
    const exists = post({ notHiredMonths: 7 }, made.tables);
    expect.soft([statusOf(exists), bodyOf(exists)], 'a POST when the index shows version 1: today\'s 409').toEqual([409, { error: `Config already exists for configType=${TYPE} at version 1. Use PUT to create a new version.` }]);
    expect.soft(same(exists, made.tables), 'and nothing is written').toBe(true);
  });

  // ---------------------------------------------------------------- AC-9

  test('AC-9 Company B: B\'s Admin saving with A\'s version, or naming A in the body, writes only TENANT#B rows and is judged on B\'s versions alone', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(4 * 60_000);
    const t = withVersions(bothPacked(), A, 3);
    expect(versions(t, B).map((r) => [r['version'], r['isActive']]), 'control: B holds RETENTION version 1 (its own pack)').toEqual([[1, true]]);
    // A's version (3) means nothing for B: B has no version 3.
    const withA = put({ notHiredMonths: 9 }, 3, t, { caller: C.adminB });
    expect.soft([statusOf(withA), bodyOf(withA)], `B's Admin with A's current expected_version 3: 409 (B is at 1) (${describe(withA)})`).toEqual([409, STALE]);
    expect.soft(same(withA, t), 'and nothing is written, for A or B').toBe(true);
    // B's own version, with a body naming A.
    const named = put({ notHiredMonths: 9 }, 1, t, { caller: C.adminB, extra: { tenantId: A, tenant_id: A } });
    expect.soft([statusOf(named), bodyOf(named)], `B's Admin with B's expected_version 1 and a body naming A: B's version 2 (${describe(named)})`).toEqual([200, { configType: TYPE, version: 2, previousVersion: 1 }]);
    expect.soft(rowsText(named.tables, A), 'A\'s rows are byte for byte as before').toBe(rowsText(t, A));
    const items = writtenRows(named);
    expect.soft(items.length > 0 && items.every((i) => i.row['PK'] === `TENANT#${B}`), 'every key the save writes is TENANT#B').toBe(true);
    expect.soft(items.filter((i) => i.kind === 'Put').every((i) => i.row['tenant_id'] === B), 'every row it puts is stamped with B').toBe(true);
    expect.soft(versions(named.tables, B).map((r) => [r['version'], r['isActive']]), 'B now holds 1 (off) and 2 (active)').toEqual([[1, false], [2, true]]);
    expect.soft(audits(named.tables, B).map((r) => [r['from_version'], r['to_version'], r['tenant_id']]), 'B\'s audit row, 1 to 2, company B').toEqual([[1, 2, B]]);
    // And A's own save with A's version is untouched by B's.
    const aSave = put({ notHiredMonths: 12 }, 3, named.tables);
    expect.soft([statusOf(aSave), bodyOf(aSave)?.version], `A's Admin with A's expected_version 3 still saves A's version 4 (${describe(aSave)})`).toEqual([200, 4]);
    expect.soft(rowsText(aSave.tables, B), 'and B\'s rows do not move').toBe(rowsText(named.tables, B));
  });

  // ---------------------------------------------------------------- AC-10

  test('AC-10 Text checks: no PutItem or UpdateItem write is left in the handler, it uses TransactWriteItems; manage_config\'s grant is unchanged; no log line holds a setting value; the OpenAPI PUT needs expected_version and lists 400 and 409', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(3 * 60_000);
    // The handler file, comments taken out.
    const src = readFileSync(join(LAMBDA, 'manageTalentFlowConfig', 'index.js'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
    expect.soft(src.match(/\b(PutItemCommand|UpdateItemCommand|PutCommand|UpdateCommand|BatchWriteItemCommand|DeleteItemCommand)\b/g) ?? [], 'index.js names no single-row or batch write command (rule 5: every write goes through the one transaction)').toEqual([]);
    expect.soft(/new\s+TransactWriteItemsCommand\s*\(/.test(src), 'index.js sends a TransactWriteItemsCommand').toBe(true);
    for (const fn of ['handlePut', 'handlePost']) expect.soft(new RegExp(`async function ${fn}\\(event\\)`).test(src), `${fn} is still there`).toBe(true);
    // The grant: talent-flow-iam.tf, manage_config's policy, the same actions as today (rule 8: no IAM change).
    const tf = readFileSync(join(REPO, 'talent-flow-infra', 'talent-flow-iam.tf'), 'utf8');
    const start = tf.indexOf('resource "aws_iam_role_policy" "manage_config"');
    expect(start, 'manage_config\'s policy is still in talent-flow-iam.tf').toBeGreaterThan(0);
    const block = tf.slice(start, tf.indexOf('\nresource ', start + 10));
    // Actions only (NH-252 may narrow the resources and index list, or split the statement): every action named is one of today's, the
    // writes the save needs are still there, and nothing new (no TransactWriteItems, no wildcard).
    const TODAY = ['logs:CreateLogGroup', 'logs:CreateLogStream', 'logs:PutLogEvents', 'xray:PutTraceSegments', 'xray:PutTelemetryRecords', 'dynamodb:GetItem', 'dynamodb:PutItem', 'dynamodb:UpdateItem', 'dynamodb:Query', 'local.tf_kms_actions'];
    const actions = [...block.matchAll(/Action\s*=\s*(\[[^\]]*\]|[\w.]+)/g)].flatMap((m) => (m[1]!.startsWith('[') ? [...m[1]!.matchAll(/"([^"]+)"/g)].map((x) => x[1]!) : [m[1]!]));
    expect.soft(actions.filter((x) => !TODAY.includes(x)), 'manage_config names no action beyond today\'s (no TransactWriteItems, no wildcard)').toEqual([]);
    expect.soft(['dynamodb:PutItem', 'dynamodb:UpdateItem'].filter((x) => !actions.includes(x)), 'and still holds PutItem and UpdateItem (a transaction\'s items are authorised as these)').toEqual([]);
    // The logs of saves, a 409, a 400 and a POST hold none of the saved values.
    const MARK = 'Mood NH249 QZX';
    const moods = { moods: [{ key: 'NH249_QZX_ONE', label: MARK, atRisk: false }, { key: 'NH249_QZX_TWO', label: `${MARK} two`, atRisk: true }] };
    const base = bothPacked();
    const live = versions(base, A, 'SENTIMENT_SCALE').find((r) => r['isActive'])?.['version'];
    const runs = [
      put(moods, live, base, { type: 'SENTIMENT_SCALE' }),
      put(moods, (live ?? 1) + 5, base, { type: 'SENTIMENT_SCALE' }),
      put(moods, undefined, base, { type: 'SENTIMENT_SCALE' }),
      put(moods, 0, (() => { const x = clone(base); x[CONFIG] = x[CONFIG]!.filter((r) => !((r['PK'] as any)?.S === `TENANT#${B}` && String((r['SK'] as any)?.S).startsWith('CONFIG#SENTIMENT_SCALE#'))); return x; })(), { type: 'SENTIMENT_SCALE', caller: C.adminB }),
      put(moods, live, base, { type: 'SENTIMENT_SCALE', cancel: { reason: 'TransactionConflict' } }),
    ];
    expect.soft(runs.map((r) => statusOf(r)), 'control: a save, a stale save, a save with no version, a first save, a lost race').toEqual([200, 409, 400, 200, 409]);
    const leaked = runs.flatMap((r) => logs(r)).filter((l) => /NH249|QZX/.test(l));
    expect.soft(leaked, 'no log line holds a saved value').toEqual([]);
    // The OpenAPI file.
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const yaml = require('js-yaml');
    const api = yaml.load(readFileSync(join(REPO, 'api', 'openapi.yaml'), 'utf8'));
    const op = api?.paths?.['/v1/config/{id}']?.put;
    expect(op, 'api/openapi.yaml still has PUT /v1/config/{id}').toBeTruthy();
    const schema = op?.requestBody?.content?.['application/json']?.schema;
    expect.soft(op?.requestBody?.required, 'the request body is required').toBe(true);
    expect.soft(schema?.required ?? [], 'expected_version is a required field').toContain('expected_version');
    expect.soft(schema?.properties?.expected_version?.type, 'expected_version is an integer').toBe('integer');
    expect.soft(['400', '409'].filter((c) => !(c in (op?.responses ?? {}))), 'the 400 and 409 answers are listed').toEqual([]);
  });

  // ---------------------------------------------------------------- AC-11

  test('AC-11 On pepla-dev Time limits: a save with the version read moves it by one, the same version again is 409, no version is 400 INVALID_FIELD, then the original is put back @pepla-dev', async ({ page }, testInfo) => {
    test.skip(!ON_DEV, 'pepla-dev only: the no-backend run covers this in AC-1 to AC-10.');
    test.skip(testInfo.project.name !== 'desktop-1280', 'pepla-dev: once, at one width.');
    test.setTimeout(5 * 60_000);
    // Copied from rec-12 AC-9: the Admin test login, Cognito sign-in and the TalentFlow API address.
    const env = (k: string) => process.env[k] ?? '';
    const admin = { email: env('E2E_TF_EMAIL'), password: env('E2E_TF_PASSWORD') };
    expect(admin.email && admin.password, 'the admin test login is set (E2E_TF_EMAIL and _PASSWORD)').toBeTruthy();
    const { region, clientId } = devEnv();
    const { existsSync } = await import('node:fs');
    const oldEnv = join(REPO, 'hr-portal', 'src', 'environments', 'environment.ts');
    const tfApi = (/talentFlow\s*:\s*\{[^}]*?apiUrl\s*:\s*['"`]([^'"`]+)['"`]/s.exec(existsSync(oldEnv) ? readFileSync(oldEnv, 'utf8') : '')?.[1] ?? '').replace(/\/+$/, '').replace(/\/v1$/, '');
    expect(tfApi, 'the TalentFlow API address is written for pepla-dev (hr-portal environment.ts, talentFlow.apiUrl)').toMatch(/^https:\/\/[^/]+\.execute-api\./);
    const r = await page.request.post(`https://cognito-idp.${region}.amazonaws.com/`, {
      headers: { 'content-type': 'application/x-amz-json-1.1', 'x-amz-target': 'AWSCognitoIdentityProviderService.InitiateAuth' },
      data: JSON.stringify({ AuthFlow: 'USER_PASSWORD_AUTH', ClientId: clientId, AuthParameters: { USERNAME: admin.email, PASSWORD: admin.password } }),
    });
    expect(r.status(), 'the Admin signs in at Cognito').toBe(200);
    const token = ((await r.json()) as any).AuthenticationResult.IdToken as string;
    const call = async (method: string, path: string, body?: unknown) =>
      page.request.fetch(`${tfApi}${path}`, { method, headers: { Authorization: `Bearer ${token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { data: JSON.stringify(body) }) });
    const read = async () => { const x = await call('GET', '/v1/config?configType=SLA_THRESHOLDS&active=true'); expect(x.status(), 'GET Time limits answers 200').toBe(200); return (await x.json()) as { version: number | null; data: any }; };
    const saveWith = (data: unknown, expected?: unknown) => call('PUT', '/v1/config/SLA_THRESHOLDS', { configType: 'SLA_THRESHOLDS', data, ...(expected === undefined ? {} : { expected_version: expected }) });

    const before = await read();
    expect(typeof before.version, 'company A has Time limits (the Standard pack from the dev seed)').toBe('number');
    const V = before.version as number;
    const original = JSON.parse(JSON.stringify(before.data));
    let restored = false;
    try {
      const saved = await saveWith(original, V);
      expect([saved.status(), ((await saved.json()) as any)?.version], 'a save with the version read (V): 200, version V+1').toEqual([200, V + 1]);
      await expect.poll(async () => (await read()).version, { message: 'the next read shows V+1', timeout: 30_000, intervals: [1_000, 2_000, 3_000] }).toBe(V + 1);
      const stale = await saveWith(original, V);
      expect([stale.status(), await stale.json()], 'the same version V again: 409 STALE_VERSION').toEqual([409, STALE]);
      const none = await saveWith(original);
      expect([none.status(), await none.json()], 'no expected_version: 400 INVALID_FIELD expected_version').toEqual([400, BAD_VERSION]);
      const back = await saveWith(original, V + 1);
      expect([back.status(), ((await back.json()) as any)?.version], 'the original value put back with V+1: 200, version V+2').toEqual([200, V + 2]);
      restored = true;
      await expect.poll(async () => (await read()).version, { message: 'the next read shows V+2', timeout: 30_000, intervals: [1_000, 2_000, 3_000] }).toBe(V + 2);
      expect((await read()).data, 'holding the original Time limits').toEqual(original);
    } finally {
      if (!restored) {
        // Put the original back whatever failed above, on the version that is active now.
        const now = await read();
        if (now.version !== V) await saveWith(original, now.version);
      }
    }
  });
});
