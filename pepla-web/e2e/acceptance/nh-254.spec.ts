import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ON_DEV, expect, test } from './support/fixtures';
import { REPO, runPack, type Run, type Tables } from './support/nh-254/lambda-harness';
import { A, B, COMPANY_NAME, TABLE, ask, av, bodyOf, calls, describe, packTables, statusOf, type Ask, type Caller } from './support/nh-254/world';
import { C } from './support/nh-254/callers';
import { activeRow, defaultOf, TYPES, type SettingType } from './support/nh-254/standard';

/**
 * NH-254 · REC-12 before prod: a settings save refuses an address that does not match the setting. Amber (D-254.6).
 * One test per acceptance criterion, written from the card before any code. Spec: /mnt/project-files/onboarding-cards/nh-254/NH-254.md
 * (decisions D-254.1 to D-254.7 in onboarding-cards/DECISIONS.md). Notes and the bar ("What these tests must catch"):
 * onboarding-cards/nh-254/NH-254-tests-for-review.md.
 *
 * Written on top of the NH-253 lock (acceptance-lock/nh-253): the handler under test is develop plus NH-253's change plus this card's.
 * AC-1 to AC-8 run the real lambda/manageTalentFlowConfig handler, each call in a fresh Node process, against a fake AWS
 * (support/nh-254/fake-aws, NH-253's copy unchanged). A save through the API is an event in the real HTTP API v2 shape:
 * `pathParameters: { id: '<TYPE>' }` and routeKey `PUT /v1/config/{id}`. There is no dev test (item 9, D-254.5). Nothing here calls AWS or any AI.
 *
 * The world: company A holds the real Standard pack (every type at version 1, written by the real pack script); company B holds nothing
 * unless a test gives it rows. Saves are by A's Admin with the active version as expected_version, unless a test says otherwise.
 *
 * Pinned by the test writer where the card is silent (each is in the review notes):
 *  - D-T-254.1 "Refused" is judged as the card says: 400 { error: 'Bad request', code: 'INVALID_FIELD', field: 'id' } exactly, no DynamoDB
 *    write call of any kind, the tables byte for byte as before, no call on the settings table at all (the company check reads only the
 *    company list), and exactly one CONFIG_INVALID line, `CONFIG_INVALID configType=<TYPE|INVALID_NAME> check=ADDRESS`, at any console level.
 *  - D-T-254.2 "As today" for a save or a guard is judged against the same request with no pathParameters, run on the same world: same
 *    status, same answer (times aside), same rows written (times aside). So the tests do not pin today's wording of an answer they do not own.
 *  - D-T-254.3 APPROVAL_RULES has one valid value (mode ONE_APPROVER), so its "valid change" in AC-3 is the default itself saved again.
 */

const once = (projectName: string) => {
  test.skip(ON_DEV, 'No-backend run only: it runs the code against a fake AWS or reads files.');
  test.skip(projectName !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
};
const CONFIG = TABLE.config;
const ROUTE = 'PUT /v1/config/{id}';
const ADDRESS_REFUSED = { error: 'Bad request', code: 'INVALID_FIELD', field: 'id' };
const WRITE_OPS = /PutItem|UpdateItem|DeleteItem|BatchWriteItem|TransactWriteItems/;
const clone = <T>(v: T): T => structuredClone(v);
const S = (v: unknown) => (v as any)?.S as string | undefined;
const D = (t: SettingType) => defaultOf(t);
const mod = (t: SettingType, f: (d: any) => void): any => { const d = D(t); f(d); return d; };

// ---------------------------------------------------------------- worlds

const pack = (): Tables => packTables();
const isConfigOf = (r: any, company: string) => S(r['PK']) === `TENANT#${company}` && String(S(r['SK'])).startsWith('CONFIG#');
let bothBuilt: Tables | undefined;
/** Company A and company B both with the real Standard pack. */
function bothPacked(): Tables {
  if (!bothBuilt) {
    const r = runPack(B, 'dev', { tables: pack() });
    if (r.code !== 0) throw new Error(`the Standard pack did not run for company B (exit ${r.code}): ${(r.stdout + r.stderr).slice(-600)}`);
    bothBuilt = r.tables;
  }
  return clone(bothBuilt);
}

// ---------------------------------------------------------------- calls

const seenVersion = (type: unknown, t: Tables, company: string) =>
  typeof type !== 'string' ? 0
    : Math.max(0, ...(t[CONFIG] ?? []).filter((r) => S(r['PK']) === `TENANT#${company}` && S(r['configType']) === type && (r['isActive'] as any)?.BOOL === true).map((r) => Number((r['version'] as any)?.N)));
const companyOfCaller = (caller: Caller) => (caller?.company === 'B' ? B : A);
/** The body of a save of `type` with the caller's company's active version as expected_version. */
const bodyFor = (type: unknown, data: unknown, t: Tables, caller: Caller = C.adminOnly, extra: Record<string, unknown> = {}) =>
  ({ configType: type, data, expected_version: seenVersion(type, t, companyOfCaller(caller)), ...extra });
/** The address part of an event: { id } as API Gateway hands it over for PUT /v1/config/{id}, or the given pathParameters as they are. */
const at = (id: unknown): Ask => ({ pathParameters: { id }, routeKey: ROUTE, rawPath: `/v1/config/${typeof id === 'string' ? encodeURIComponent(id) : String(id)}` });
const send = (caller: Caller, method: string, body: unknown, t: Tables, address: Ask = {}) =>
  ask('manageTalentFlowConfig', caller, { method, body, ...address }, { tables: t });
/** A PUT through the API: PUT /v1/config/<id> with a save of `type`. */
const putAt = (id: unknown, type: unknown, data: unknown, t: Tables, caller: Caller = C.adminOnly, extra: Record<string, unknown> = {}) =>
  send(caller, 'PUT', bodyFor(type, data, t, caller, extra), t, at(id));
/** The same PUT with no pathParameters (today's fixtures). */
const putBare = (type: unknown, data: unknown, t: Tables, caller: Caller = C.adminOnly, extra: Record<string, unknown> = {}) =>
  send(caller, 'PUT', bodyFor(type, data, t, caller, extra), t);

const logs = (r: { calls: any[] }) => r.calls.filter((c: any) => c.service === 'log').map((c: any) => `${c.message}${c.extra === undefined ? '' : ' ' + JSON.stringify(c.extra)}`);
const invalidLines = (r: { calls: any[] }) => logs(r).filter((l) => l.includes('CONFIG_INVALID'));
const dbWrites = (r: { calls: any[] }) => calls(r).filter((c) => c.service === 'dynamodb' && WRITE_OPS.test(c.op)).map((c) => `${c.op} ${c.table ?? ''}`);
const configCalls = (r: { calls: any[] }) => calls(r).filter((c) => c.service === 'dynamodb' && c.table === CONFIG);
const keyOf = (c: any) => {
  const v = c.input?.ExpressionAttributeValues ?? {};
  const k = c.input?.Key ?? {};
  return { pk: String(S(v[':pk']) ?? S(k['PK']) ?? ''), sk: String(S(v[':sk']) ?? S(v[':skPrefix']) ?? S(k['SK']) ?? '') };
};
const same = (a: Tables, b: Tables) => JSON.stringify(a) === JSON.stringify(b);
/** Times taken out, so two runs of the same save compare equal. */
const untimed = (v: unknown) => JSON.stringify(v ?? null).replace(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z/g, '<time>');
/** The settings rows of a world (times aside), as one sorted list. */
const configRowsOf = (t: Tables) => (t[CONFIG] ?? []).map((r) => untimed(r)).sort();

/** Refused as the card says (D-T-254.1). */
function expectRefused(r: Run, before: Tables, what: string, type: string) {
  expect.soft(statusOf(r), `${what}: 400 (${describe(r)})`).toBe(400);
  expect.soft(bodyOf(r), `${what}: exactly ${JSON.stringify(ADDRESS_REFUSED)}`).toEqual(ADDRESS_REFUSED);
  expect.soft(dbWrites(r), `${what}: no DynamoDB write of any kind (no version, no audit row, no switch-off)`).toEqual([]);
  expect.soft(same(r.tables, before), `${what}: the tables are as before`).toBe(true);
  expect.soft(configCalls(r).map((c) => `${c.op} ${keyOf(c).sk}`), `${what}: no call on the settings table (the address check runs before any read)`).toEqual([]);
  expect.soft(invalidLines(r), `${what}: one log line CONFIG_INVALID configType=${type} check=ADDRESS`).toEqual([`CONFIG_INVALID configType=${type} check=ADDRESS`]);
}
/** The same answer and the same rows as the request with no address (D-T-254.2). */
function expectAsToday(withAddress: Run, bare: Run, what: string) {
  expect.soft(statusOf(withAddress), `${what}: the same status as with no address (${describe(withAddress)} / ${describe(bare)})`).toBe(statusOf(bare));
  expect.soft(untimed(bodyOf(withAddress)), `${what}: the same answer as with no address`).toBe(untimed(bodyOf(bare)));
  expect.soft(configRowsOf(withAddress.tables), `${what}: the same settings rows written (version, switch-off, audit row) as with no address`).toEqual(configRowsOf(bare.tables));
  expect.soft(invalidLines(withAddress), `${what}: no CONFIG_INVALID line more than with no address`).toEqual(invalidLines(bare));
}

/** A valid change of each type's default (D-T-254.3 for APPROVAL_RULES). */
const CHANGE: Record<SettingType, () => any> = {
  STAGE_CONFIG: () => mod('STAGE_CONFIG', (d) => { d.screening = !d.screening; }),
  SENIORITY_PROFILES: () => mod('SENIORITY_PROFILES', (d) => { d.levels[0].label = 'Entry'; }),
  INTERVIEW_TYPES: () => mod('INTERVIEW_TYPES', (d) => { d.types[0].label = 'Phone call'; }),
  PANEL_CONFIG: () => mod('PANEL_CONFIG', (d) => { d.guestAllowed = !d.guestAllowed; }),
  SCORING_WEIGHTS: () => mod('SCORING_WEIGHTS', (d) => { d.defaultCriteria[0].label = 'Tech skills'; }),
  REJECTION_RULES: () => mod('REJECTION_RULES', (d) => { d.decider.JUNIOR = 'HR_ONLY'; }),
  APPROVAL_RULES: () => D('APPROVAL_RULES'),
  SLA_THRESHOLDS: () => mod('SLA_THRESHOLDS', (d) => { d.feedbackDueHours = 36; }),
  SENTIMENT_SCALE: () => mod('SENTIMENT_SCALE', (d) => { d.moods[0].label = 'Keen'; }),
  EMAIL_TEMPLATES: () => mod('EMAIL_TEMPLATES', (d) => { d.interviewer_reminder.subject = 'Feedback on {candidate} is due'; }),
  INTELLIGENCE_RULES: () => mod('INTELLIGENCE_RULES', (d) => { d.rules[0].enabled = !d.rules[0].enabled; }),
  RETENTION: () => mod('RETENTION', (d) => { d.notHiredMonths = 12; }),
};
const SLA = () => CHANGE.SLA_THRESHOLDS();

test.describe('NH-254 · A settings save refuses an address that names another setting', () => {
  // ---------------------------------------------------------------- control

  test('Control: the pack world is as built, and a matching-address Time limits save is 200, so the fixtures are good requests', async ({}, testInfo) => {
    once(testInfo.project.name);
    const t = pack();
    for (const type of TYPES) expect.soft(activeRow(t, A, type)?.['version'], `A's ${type} is at version 1`).toBe(1);
    expect.soft((t[CONFIG] ?? []).filter((r) => isConfigOf(r, B)), 'B holds no settings').toEqual([]);
    const r = putAt('SLA_THRESHOLDS', 'SLA_THRESHOLDS', SLA(), t);
    expect.soft([statusOf(r), bodyOf(r)?.version], `PUT /v1/config/SLA_THRESHOLDS saves version 2 (${describe(r)})`).toEqual([200, 2]);
    expect.soft(invalidLines(r), 'a save that passes writes no CONFIG_INVALID line').toEqual([]);
  });

  // ---------------------------------------------------------------- AC-1

  test('AC-1 The Jira example: PUT /v1/config/RETENTION with a Time limits change is refused, both settings stay at version 1, nothing is read or written', async ({}, testInfo) => {
    once(testInfo.project.name);
    const base = pack();
    const r = putAt('RETENTION', 'SLA_THRESHOLDS', SLA(), base);
    expectRefused(r, base, 'PUT /v1/config/RETENTION with configType SLA_THRESHOLDS', 'SLA_THRESHOLDS');
    for (const type of ['SLA_THRESHOLDS', 'RETENTION'] as const) {
      const row = activeRow(r.tables, A, type);
      expect.soft([row?.['version'], row?.['data']], `${type} is still at version 1 with its data unchanged`).toEqual([1, D(type)]);
    }
    expect.soft(calls(r).filter((c) => c.service === 'dynamodb' && (c.op === 'TransactWriteItems' || (c.op === 'Query' && c.table === CONFIG))).map((c) => `${c.op} ${c.table ?? ''}`), 'no TransactWriteItems and no settings-table Query is recorded').toEqual([]);
  });

  // ---------------------------------------------------------------- AC-2

  test('AC-2 Every mismatch is refused: another type, a type outside the twelve, case, a trailing space, empty, a number, null, the reverse, and a POST with an id', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(5 * 60_000);
    const base = pack();
    const addresses: [string, unknown][] = [
      ['SCORING_WEIGHTS (another covered type)', 'SCORING_WEIGHTS'],
      ['IT_QUEUES (a type outside the twelve)', 'IT_QUEUES'],
      ['sla_thresholds (case)', 'sla_thresholds'],
      ['"SLA_THRESHOLDS " (a trailing space)', 'SLA_THRESHOLDS '],
      ['" SLA_THRESHOLDS" (a leading space)', ' SLA_THRESHOLDS'],
      ["'' (empty)", ''],
      ['5 (not a string)', 5],
      ['null (the key is present)', null],
    ];
    for (const [what, id] of addresses) expectRefused(putAt(id, 'SLA_THRESHOLDS', SLA(), base), base, `address ${what}, SLA_THRESHOLDS body`, 'SLA_THRESHOLDS');
    // The reverse: the address is a covered type, the body a type outside the twelve.
    expectRefused(putAt('SLA_THRESHOLDS', 'IT_QUEUES', { queues: [] }, base), base, 'address SLA_THRESHOLDS, IT_QUEUES body', 'IT_QUEUES');
    // The body differs from the address only by case or a space (the compare must not trim or fold either side).
    expectRefused(putAt('SLA_THRESHOLDS', 'sla_thresholds', SLA(), base), base, 'address SLA_THRESHOLDS, body type sla_thresholds', 'sla_thresholds');
    expectRefused(putAt('SLA_THRESHOLDS', 'SLA_THRESHOLDS ', SLA(), base), base, 'address SLA_THRESHOLDS, body type "SLA_THRESHOLDS "', 'INVALID_NAME');
    // Outside the twelve on both sides, but different.
    expectRefused(putAt('WORKFLOW_TEMPLATES', 'IT_QUEUES', { queues: [] }, base), base, 'address WORKFLOW_TEMPLATES, IT_QUEUES body', 'IT_QUEUES');
    // A POST carrying an id that differs from its body (rule 1: any save with an id). IT_QUEUES is not saved yet, so a missing check would create it.
    expectRefused(send(C.adminOnly, 'POST', { configType: 'IT_QUEUES', data: { queues: [] } }, base, at('RETENTION')), base, 'POST with id RETENTION, IT_QUEUES body', 'IT_QUEUES');
    expectRefused(send(C.adminOnly, 'POST', { configType: 'IT_QUEUES', data: { queues: [] } }, base, at('it_queues')), base, 'POST with id it_queues, IT_QUEUES body', 'IT_QUEUES');
    expectRefused(send(C.adminOnly, 'POST', { configType: 'IT_QUEUES', data: { queues: [] } }, base, at('')), base, "POST with id '', IT_QUEUES body", 'IT_QUEUES');
  });

  // ---------------------------------------------------------------- AC-3

  test('AC-3 A matching address saves as today: each of the twelve types moves by one with the same answer and audit row as with no address; IT_QUEUES at version 0 answers its first version', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(8 * 60_000);
    const base = pack();
    for (const type of TYPES) {
      const data = CHANGE[type]();
      const r = putAt(type, type, data, base);
      expect.soft([statusOf(r), bodyOf(r)?.version, activeRow(r.tables, A, type)?.['version']], `PUT /v1/config/${type}: 200, version 2 (${describe(r)})`).toEqual([200, 2, 2]);
      expect.soft(activeRow(r.tables, A, type)?.['data'], `PUT /v1/config/${type}: the active version holds what was sent`).toEqual(data);
      expectAsToday(r, putBare(type, data, base), `PUT /v1/config/${type}`);
    }
    // IT_QUEUES: no row in the pack, expected_version 0 (spec check round 1).
    const queues = { queues: [{ id: 'q1', name: 'Laptops' }] };
    const it = putAt('IT_QUEUES', 'IT_QUEUES', queues, base);
    expect.soft(statusOf(it), `PUT /v1/config/IT_QUEUES at version 0: 200 (${describe(it)})`).toBe(200);
    const b = bodyOf(it) ?? {};
    expect.soft([Object.keys(b).sort(), b.configType, b.version, b.data], 'the answer is { configType, version: 1, data, updatedAt }').toEqual([['configType', 'data', 'updatedAt', 'version'], 'IT_QUEUES', 1, queues]);
    expect.soft(typeof b.updatedAt, 'updatedAt is a time').toBe('string');
    expectAsToday(it, putBare('IT_QUEUES', queues, base), 'PUT /v1/config/IT_QUEUES at version 0');
  });

  // ---------------------------------------------------------------- AC-4

  test('AC-4 No id, no change: a PUT with no pathParameters, null or {} saves as today, a POST with none creates version 1, and a POST with a matching id too', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(5 * 60_000);
    const base = pack();
    const bare = putBare('SLA_THRESHOLDS', SLA(), base);
    expect.soft([statusOf(bare), bodyOf(bare)?.version], `a PUT with no pathParameters saves version 2 (${describe(bare)})`).toEqual([200, 2]);
    expect.soft(invalidLines(bare), 'and logs no CONFIG_INVALID line').toEqual([]);
    for (const [what, p] of [['pathParameters: null', null], ['pathParameters: {}', {}]] as const) {
      const r = send(C.adminOnly, 'PUT', bodyFor('SLA_THRESHOLDS', SLA(), base), base, { pathParameters: p, routeKey: ROUTE });
      expect.soft([statusOf(r), bodyOf(r)?.version], `a PUT with ${what} saves version 2 (${describe(r)})`).toEqual([200, 2]);
      expectAsToday(r, bare, `a PUT with ${what}`);
    }
    // POST: the only POST route has no {id}.
    const post = send(C.adminOnly, 'POST', { configType: 'IT_QUEUES', data: { queues: [] } }, base);
    expect.soft([statusOf(post), bodyOf(post)], `a POST with no pathParameters creates version 1 (${describe(post)})`).toEqual([201, { configType: 'IT_QUEUES', version: 1 }]);
    expect.soft(activeRow(post.tables, A, 'IT_QUEUES')?.['version'], 'IT_QUEUES is at version 1').toBe(1);
    expect.soft(invalidLines(post), 'and logs no CONFIG_INVALID line').toEqual([]);
    const postNull = send(C.adminOnly, 'POST', { configType: 'IT_QUEUES', data: { queues: [] } }, base, { pathParameters: null });
    expectAsToday(postNull, post, 'a POST with pathParameters: null');
    const postMatch = send(C.adminOnly, 'POST', { configType: 'IT_QUEUES', data: { queues: [] } }, base, at('IT_QUEUES'));
    expectAsToday(postMatch, post, 'a POST with a matching id');
  });

  // ---------------------------------------------------------------- AC-5

  test('AC-5 Order of the guards: with a mismatched address the role, JSON, company and required-field answers come first; an invalid, oversize, versionless or levels-breaking save answers the address refusal with no settings read', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(8 * 60_000);
    const base = pack();
    // Answers that come before the address check: the same as with no address (D-T-254.2), and no CONFIG_INVALID line.
    const adminNoCompany: Caller = { name: 'Admin with no company', groups: ['admin'], sub: 'sub-admin-none', company: null };
    const adminD: Caller = { name: 'Admin of D (Recruitment off)', groups: ['admin'], sub: 'sub-admin-d', company: 'D' };
    const before: [string, Caller, unknown, number | undefined][] = [
      ['a Recruiter (not an Admin)', C.recruiter, bodyFor('SLA_THRESHOLDS', SLA(), base), 403],
      ['an Employee', C.employee, bodyFor('SLA_THRESHOLDS', SLA(), base), 403],
      ['a body that is not JSON', C.adminOnly, '{"configType": "SLA_THRESHOLDS", ', 400],
      ['a body with no configType', C.adminOnly, { data: SLA(), expected_version: 1 }, 400],
      ['a body with no data', C.adminOnly, { configType: 'SLA_THRESHOLDS', expected_version: 1 }, 400],
      ['an Admin with no company', adminNoCompany, bodyFor('SLA_THRESHOLDS', SLA(), base), undefined],
      ['an Admin of a company with Recruitment off', adminD, bodyFor('SLA_THRESHOLDS', SLA(), base), undefined],
    ];
    for (const [what, caller, body, status] of before) {
      const r = send(caller, 'PUT', body, base, at('RETENTION'));
      const bare = send(caller, 'PUT', body, base);
      if (status !== undefined) expect.soft(statusOf(r), `${what}, address RETENTION: ${status} as today (${describe(r)})`).toBe(status);
      expect.soft(statusOf(r), `${what}, address RETENTION: refused (${describe(r)})`).toBeGreaterThanOrEqual(400);
      expect.soft(bodyOf(r), `${what}, address RETENTION: not the address refusal`).not.toEqual(ADDRESS_REFUSED);
      expectAsToday(r, bare, `${what}, address RETENTION`);
      expect.soft(invalidLines(r), `${what}: no CONFIG_INVALID line`).toEqual([]);
      expect.soft(same(r.tables, base), `${what}: the tables are as before`).toBe(true);
    }
    expect.soft(bodyOf(send(C.recruiter, 'PUT', bodyFor('SLA_THRESHOLDS', SLA(), base), base, at('RETENTION'))), 'a Recruiter is told Forbidden').toEqual({ error: 'Forbidden' });
    expect.soft(bodyOf(send(C.adminOnly, 'PUT', '{"configType": ', base, at('RETENTION'))), 'a body that is not JSON is told so').toEqual({ error: 'Invalid JSON body' });
    expect.soft(bodyOf(send(C.adminOnly, 'PUT', { data: SLA() }, base, at('RETENTION'))), 'no configType is told so').toEqual({ error: 'configType and data are required' });

    // Saves that would fail a later check: the address refusal answers first, with no settings-table call at all.
    const twoA = mod('SENTIMENT_SCALE', (d) => { d.moods[0].key = 'A'; d.moods[1].key = 'A'; });
    const oversize = mod('EMAIL_TEMPLATES', (d) => { d.candidate_check_in.body = 'x'.repeat(120000); });
    const later: [string, Run, string][] = [
      ['an invalid setting (two moods keyed A), address RETENTION', putAt('RETENTION', 'SENTIMENT_SCALE', twoA, base), 'SENTIMENT_SCALE'],
      ['a save over 100 000 bytes, address RETENTION', putAt('RETENTION', 'EMAIL_TEMPLATES', oversize, base), 'EMAIL_TEMPLATES'],
      ['an IT_QUEUES save over 100 000 bytes, address RETENTION', putAt('RETENTION', 'IT_QUEUES', { note: 'q'.repeat(120000) }, base), 'IT_QUEUES'],
      ['no expected_version, address RETENTION', send(C.adminOnly, 'PUT', { configType: 'SLA_THRESHOLDS', data: SLA() }, base, at('RETENTION')), 'SLA_THRESHOLDS'],
      ['levels [LEAD] that the levels re-check refuses, address RETENTION', putAt('RETENTION', 'SENIORITY_PROFILES', { levels: [{ key: 'LEAD', label: 'Lead', order: 1 }] }, base), 'SENIORITY_PROFILES'],
      ['a valid levels label change (would read the levels), address INTERVIEW_TYPES', putAt('INTERVIEW_TYPES', 'SENIORITY_PROFILES', CHANGE.SENIORITY_PROFILES(), base), 'SENIORITY_PROFILES'],
    ];
    for (const [what, r, type] of later) expectRefused(r, base, what, type);
    // Control: without the address, the same saves meet the later checks (so the cases above really were later refusals).
    expect.soft(bodyOf(putBare('SENTIMENT_SCALE', twoA, base)), 'control: two moods keyed A with no address is INVALID_SETTING').toEqual({ error: 'Bad request', code: 'INVALID_SETTING' });
    expect.soft(bodyOf(send(C.adminOnly, 'PUT', { configType: 'SLA_THRESHOLDS', data: SLA() }, base)), 'control: no expected_version with no address names expected_version').toEqual({ error: 'Bad request', code: 'INVALID_FIELD', field: 'expected_version' });
    expect.soft(configCalls(putBare('SLA_THRESHOLDS', SLA(), base)).length, 'control: a Time limits save with no address reads the settings table').toBeGreaterThan(0);
  });

  // ---------------------------------------------------------------- AC-6

  test('AC-6 The log line: one CONFIG_INVALID check=ADDRESS line per refusal with the body\'s type, INVALID_NAME for a bad body type, never the address, no saved value, name or email', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(5 * 60_000);
    const base = pack();
    // The body's type is logged (AC-1, AC-2 and AC-5 judge one line each through expectRefused; these add the name cases).
    for (const [what, type, data] of [['bad name <b>QZX</b>', 'bad name <b>QZX</b>', { a: 1 }], ['the number 7', 7, { a: 1 }], ['SCORING_WEIGHTS#v9', 'SCORING_WEIGHTS#v9', { a: 1 }]] as const) {
      const r = putAt('RETENTION', type, data, base);
      expectRefused(r, base, `body type ${what}, address RETENTION`, 'INVALID_NAME');
      expect.soft(logs(r).filter((l) => /QZX|<b>|configType=7|#v9/.test(l)), `body type ${what}: its text is not printed`).toEqual([]);
    }
    // The address is never logged.
    for (const id of ['RETENTION_QZX7', 'bad <b>QZX</b>', 'QZX']) {
      const r = putAt(id, 'SLA_THRESHOLDS', SLA(), base);
      expectRefused(r, base, `address ${JSON.stringify(id)}, SLA_THRESHOLDS body`, 'SLA_THRESHOLDS');
      expect.soft(logs(r).filter((l) => l.includes('QZX')), `address ${JSON.stringify(id)}: no log line holds it`).toEqual([]);
    }
    // Marked refusals: no log line holds a saved value, a label, a template text, the caller's email or a company name.
    const MARK = 'Nh254Mark';
    const cases: [string, string, unknown][] = [
      ['a marked mood label', 'SENTIMENT_SCALE', mod('SENTIMENT_SCALE', (d) => { d.moods[0].label = MARK; })],
      ['a marked template body', 'EMAIL_TEMPLATES', mod('EMAIL_TEMPLATES', (d) => { d.interviewer_reminder.body = `${MARK} {candidate}`; })],
      ['a marked IT_QUEUES note', 'IT_QUEUES', { note: MARK }],
    ];
    for (const [what, type, data] of cases) {
      const r = putAt('RETENTION', type, data, base);
      expectRefused(r, base, `${what}, address RETENTION`, type);
      const text = logs(r).join('\n');
      for (const never of [MARK, '@example.test', 'sub-admin-a', COMPANY_NAME[A]!, 'RETENTION']) expect.soft(text.includes(never), `${what}: no log line holds "${never}"`).toBe(false);
    }
  });

  // ---------------------------------------------------------------- AC-7

  test('AC-7 Company walk: B\'s matching save changes B only, through B\'s keys; B\'s mismatched save is refused with nothing of A and no echo', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(5 * 60_000);
    const both = bothPacked();
    const aBefore = activeRow(both, A, 'SLA_THRESHOLDS');
    // A body naming company A changes nothing: the company is the sign-in's.
    const forged = { tenantId: A, tenant_id: A, company: A };
    const ok = putAt('SLA_THRESHOLDS', 'SLA_THRESHOLDS', SLA(), both, C.adminB, forged);
    expect.soft([statusOf(ok), bodyOf(ok)?.version], `B saves PUT /v1/config/SLA_THRESHOLDS: 200, version 2 (${describe(ok)})`).toEqual([200, 2]);
    expect.soft(activeRow(ok.tables, B, 'SLA_THRESHOLDS')?.['data'], 'B\'s active Time limits hold what B sent').toEqual(SLA());
    expect.soft(activeRow(ok.tables, A, 'SLA_THRESHOLDS'), 'A\'s Time limits are unchanged').toEqual(aBefore);
    expect.soft((ok.tables[CONFIG] ?? []).filter((r) => isConfigOf(r, A)).map(untimed).sort(), 'none of A\'s settings rows changed').toEqual((both[CONFIG] ?? []).filter((r) => isConfigOf(r, A)).map(untimed).sort());
    expect.soft(JSON.stringify(configCalls(ok)), 'every settings-table call of B\'s save names company B only (no A key)').not.toContain(A);
    expect.soft(configCalls(ok).map((c) => keyOf(c).pk).filter((pk) => pk && !pk.startsWith(`TENANT#${B}`)), 'every key read names TENANT#<B>').toEqual([]);
    // B's mismatched save: refused exactly, neither company changes.
    const bad = putAt('RETENTION', 'SLA_THRESHOLDS', SLA(), both, C.adminB, forged);
    expectRefused(bad, both, 'B sends PUT /v1/config/RETENTION with a Time limits body', 'SLA_THRESHOLDS');
    const text = bad.response?.body ?? '';
    for (const never of [A, COMPANY_NAME[A]!, 'RETENTION', 'SLA_THRESHOLDS']) expect.soft(String(text).includes(never), `the refusal holds no "${never}"`).toBe(false);
  });

  // ---------------------------------------------------------------- AC-8

  test('AC-8 What stays: the OpenAPI PUT keeps its version rule and 400/409 with the new 400 text; GET answers as before, a GET with an address too; the older suites are run on the throwaway', async ({}, testInfo) => {
    once(testInfo.project.name);
    // The OpenAPI file (rule 6).
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const yaml = require('js-yaml');
    const api = yaml.load(readFileSync(join(REPO, 'api', 'openapi.yaml'), 'utf8'));
    const op = api?.paths?.['/v1/config/{id}']?.put;
    expect(op, 'api/openapi.yaml still has PUT /v1/config/{id}').toBeTruthy();
    const schema = op?.requestBody?.content?.['application/json']?.schema;
    expect.soft(schema?.required ?? [], 'expected_version is still required').toContain('expected_version');
    expect.soft(['400', '409'].filter((c) => !(c in (op?.responses ?? {}))), 'the 400 and 409 answers are listed').toEqual([]);
    expect.soft(op?.responses?.['400']?.description, 'the 400 description is the card\'s rule 6 text').toBe('Bad request (INVALID_SETTING, or INVALID_FIELD with field expected_version or id)');

    // GET answers as before, with or without an address on the event (the GET route has none; the check is on saves only).
    const base = pack();
    const query = { configType: 'SCORING_WEIGHTS', active: 'true' };
    const get = ask('manageTalentFlowConfig', C.recruiter, { method: 'GET', query }, { tables: base });
    expect.soft(statusOf(get), `a recruiter reads SCORING_WEIGHTS (${describe(get)})`).toBe(200);
    expect.soft([bodyOf(get)?.version, bodyOf(get)?.data], 'the active version and its data').toEqual([1, D('SCORING_WEIGHTS')]);
    expect.soft(configCalls(get).map((c) => `${c.op} ${keyOf(c).sk}`), 'one active-index read of that type').toEqual(['Query CONFIG#SCORING_WEIGHTS']);
    for (const [what, p] of [['{ id: RETENTION }', { id: 'RETENTION' }], ['{ id: SCORING_WEIGHTS }', { id: 'SCORING_WEIGHTS' }], ['null', null]] as const) {
      const g = ask('manageTalentFlowConfig', C.recruiter, { method: 'GET', query, pathParameters: p }, { tables: base });
      expect.soft(untimed([statusOf(g), bodyOf(g)]), `a GET whose event carries pathParameters ${what} answers as with none`).toBe(untimed([statusOf(get), bodyOf(get)]));
      expect.soft(invalidLines(g), `a GET with pathParameters ${what} logs no CONFIG_INVALID line`).toEqual([]);
    }
    const list = ask('manageTalentFlowConfig', C.recruiter, { method: 'GET', query: { configType: 'SCORING_WEIGHTS' }, pathParameters: { id: 'RETENTION' } }, { tables: base });
    expect.soft([statusOf(list), bodyOf(list)?.count], 'the list of versions, with an address on the event: one').toEqual([200, 1]);
    // rec-ui-06 AC-10 (the moved hash), nh-249 AC-10, ten-04 AC-1 and AC-2, rec-14.3 AC-7 and the older suites are judged by running them
    // on the throwaway build (review notes).
  });
});
