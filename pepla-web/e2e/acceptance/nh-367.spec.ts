import { expect, test, type TestInfo } from '@playwright/test';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stripComments } from './support/infra-harness';
import { baseCommit, changedFiles, envOf, resource, statementKey, statementsOf, textAt, textNow, withoutEnv } from './support/rec-06.2/terraform';
import { record as streamRecord } from './support/nh-365/world';
import { NH367_ADDED, NH367_CHANGED, NH367_TEXT_SHA, nh367Text, offersWithoutNh367, shaOf } from './support/nh-367/offers-lines';
import { runSeedFn, SEED_CORE, type SeedRun } from './support/nh-367/seed';
import {
  A, B, C, CORE, EMPLOYEES, HAND_OVER_FILE, KC, KT, OFFERS_FILE, P, R, REPO, TABLE, accept, act, answerOf, at, av, bodyOf, builder, coreCalls, coreRaw, coreRows, describe,
  dynamoCalls, employeeIdOf, events, eventsOf, ok, plain, rowsOf, sentOffer, snapshot, statusOf, tableOfItem, transactions, world, CONFIRMED,
  type Caller, type Run, type Sent, type Tables,
} from './support/nh-367/world';

/**
 * NH-367 · ER-03 An accepted offer creates the person record in the same save. Spec onboarding-cards/specs/NH-367.md (spec check passed in two
 * rounds, F-1 to F-7 in; Q-367.1 to Q-367.5 taken as recommended). Lock acceptance-lock/nh-367. Red card. Test writer's pins are T-367.1 to
 * T-367.6 in cards/nh-367.md (the exact offers.mjs lines, the module, the setting, the seed).
 *
 * No screen: every test runs once, at 1280 (the phone copy skips). AC-1 to AC-7 run the real manageOffers in a fresh Node process against a
 * fake AWS whose DynamoDB evaluates every condition of a transaction and refuses what DynamoDB refuses (support/nh-367/fake-aws), and the real
 * NH-365 builder and event mapping. AC-8 and AC-9 read Terraform and the repository and judge the pull request's own diff (merge-base with
 * develop), only on the pull request that introduces the hand-over module. AC-10 pins the exact offers.mjs text the older hash locks tolerate.
 * AC-11 is the one dev test (@pepla-dev). AC-12 runs the dev seed's reset functions on a fake boto3 (writer decision D-367.T1: a reset
 * offer's person record is cleared with its employee row, or the second dev run's accept fails). Nothing here calls AWS (except AC-11 on dev),
 * Postmark or any AI.
 */

const ON_DEV = process.env['ACCEPTANCE_TARGET'] === 'pepla-dev';
const once = (testInfo: TestInfo) => test.skip(testInfo.project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at 1280, before merge: nothing here has a screen width.');
const read = (rel: string) => readFileSync(join(REPO, rel), 'utf8');
/** AC-8 and AC-9 judge the pull request that INTRODUCES the hand-over (the module is not at the base yet). Later pull requests change other files on purpose. */
const introducing = () => textAt(baseCommit(), 'lambda/shared/people-hand-over.mjs') === null;
const onlyIntroducing = () => test.skip(!introducing(), 'Judged on the pull request that introduces the hand-over; later pull requests change other things.');
const sorted = <T,>(x: T[]) => [...x].sort();
const runText = (r: Run) => describe(r);
const KINDS = ['PROFILE', 'EMP', 'JOB', 'OFFER_LINK'];
const RENAMED = 'Renamed after the offer';
/** Every role row of company A with a new title. */
const renamedRoles = (t: Tables): Tables => ({ ...t, [TABLE.roles]: (t[TABLE.roles] ?? []).map((r) => (plain(r)['tenant_id'] === A ? { ...r, job_title: { S: RENAMED } } : r)) });
/** The candidate's SAGA row without its department. */
const noDepartment = (t: Tables, cand: string): Tables => ({ ...t, [TABLE.state]: (t[TABLE.state] ?? []).map((r) => {
  const x = plain(r);
  if (x['PK'] !== `CANDIDATE#${cand}` || x['SK'] !== 'SAGA') return r;
  const { department: _gone, ...rest } = r as Record<string, unknown>;
  return rest as typeof r;
}) });
/** The offer row (state table, PK OFFER#<id>). */
const offerRowOf = (t: Tables, id: string) => plain((t[TABLE.state] ?? []).find((r) => plain(r)['PK'] === `OFFER#${id}` && plain(r)['SK'] === 'OFFER') ?? {});
/** What a core-people item of an offer may hold (D-367.2, D-367.3): NH-365's common fields, the PROFILE fields named in the spec, the builder's own. */
const ALLOWED_KEYS = new Set(['pk', 'sk', 'tenant_id', 'kind', 'person_id', 'origin', 'changed_by', 'changed_at', 'first_name', 'last_name', 'status', 'start_date', 'work_email', 'phone', 'employee_id',
  'job_title', 'department', 'version', 'list_key', 'due', 'due_at', 'open_employment', 'source', 'effective_from', 'offer_id',
  'email_key']); // child lock nh-367.3 (NH-449 step B, D-449.3): the key of by_work_email, on the PROFILE only (judged below)
/** The caller's staff number, else the sign-in id (REC-06 rule 4, computed here, never with the build's own function). */
const staffOf = (c: Caller) => (typeof (c.claims as any)?.['custom:staff_id'] === 'string' ? (c.claims as any)['custom:staff_id'] : c.sub!);
const employeeRow = (t: Tables, eid: string) => rowsOf(t, EMPLOYEES).find((r) => r['employee_id'] === eid)!;
/** A failed accept leaves the world as it was. */
const unchanged = (label: string, before: Tables, r: Run) => expect.soft(snapshot(r.tables), `${label}: nothing is written anywhere`).toEqual(snapshot(before));
const noEvents = (label: string, r: Run) => expect.soft(eventsOf(r).map((e: any) => e.detailType), `${label}: no event is sent (no CandidateHired, no OfferAnswered)`).toEqual([]);
/** The stage history row's sort key ends in four random bytes: masked for a before/after comparison. */
const maskRandom = (x: unknown) => JSON.parse(JSON.stringify(x).replace(/(STAGE#\d{4}-\d{2}-\d{2}T[\d:.]+Z#)[0-9a-f]{8}/g, '$1********'));

let cachedSent: Record<string, Sent> = {};
/** An offer of `candidate` taken to SENT with a signed copy (built once per candidate; each test gets the same, fixed world). */
function sent(candidate: string, company = A): Sent {
  return (cachedSent[`${candidate}|${company}`] ??= sentOffer(world(), candidate, 0, company));
}
const ACCEPT_AT = 20;

/** The four items NH-365's own builder makes for this accept (independent of the build: the inputs come from the spec, D-367.2). */
async function expectedItems(r: Run, s: Sent, who: Caller, n = ACCEPT_AT) {
  const { newPersonCommand } = await builder();
  const tenant = s.company;
  const eid = employeeIdOf(tenant, s.id);
  const row = employeeRow(r.tables, eid);
  const has = (v: unknown) => typeof v === 'string' && v.trim() !== '';
  const job: Record<string, unknown> = { effective_from: CONFIRMED, seq: 1 };
  if (has(row['job_title'])) job['job_title'] = row['job_title'];
  if (has(row['department'])) job['department'] = row['department'];
  const profile: Record<string, unknown> = { first_name: row['first_name'], last_name: row['last_name'], status: 'NEW', start_date: CONFIRMED, employee_id: eid };
  if (has(row['email'])) profile['work_email'] = row['email'];
  if (has(row['phone'])) profile['phone'] = row['phone'];
  const input = { tenant_id: tenant, person_id: eid, origin: 'offer', changed_by: staffOf(who), changed_at: at(n) };
  return newPersonCommand(CORE, input, { profile, employment: { start_date: CONFIRMED, source: `offer:${s.id}` }, job, offer_id: s.id }).TransactItems as any[];
}

test.describe('NH-367 · ER-03 An accepted offer creates the person record in the same save', () => {
  // ---------------------------------------------------------------- AC-1 Items

  test('AC-1 One transaction: the five items of today unchanged and in order, then exactly PROFILE, EMP, JOB and the OFFER link, built by NH-365\'s builder from the employee row; v5 id; no manager, pay, history or secure item', async ({}, testInfo) => {
    once(testInfo);
    for (const [label, cand, who] of [['main (Recruiter, no staff number)', KC.main, C.recA], ['main (HR with staff number STAFF-0042)', KC.main, P.staffA], ['no phone', KC.noPhone, C.recA], ['role with department text', KC.roleText, C.recA], ['role row missing', KC.noRole, C.recA], ['role renamed after the offer', KC.main, C.recA], ['no department anywhere', KC.noRole, C.recA]] as const) {
      const s0 = sent(cand);
      // The role renamed between the offer and the accept: the employee row takes the role's title now, the offer row keeps the old one;
      // the record copies the employee row (D-367.2), so the two must differ here.
      // No role row and no department on the candidate: the employee row's department is '', and the record leaves the field out.
      const s = label === 'role renamed after the offer' ? { ...s0, t: renamedRoles(s0.t) } : label === 'no department anywhere' ? { ...s0, t: noDepartment(s0.t, cand) } : s0;
      const r = accept(who, s, s.t, ACCEPT_AT);
      expect(ok(r), `${label}: the accept answers 200 (${runText(r)})`).toBe(true);
      const eid = employeeIdOf(A, s.id);
      const tx = transactions(r);
      expect(tx.length, `${label}: exactly one transaction`).toBe(1);
      const items = tx[0]!;
      expect.soft(items.map(tableOfItem), `${label}: nine items: employees, the offer, the candidate, the history row, the email lock, then four on core-people`)
        .toEqual([EMPLOYEES, TABLE.state, TABLE.state, TABLE.state, TABLE.state, CORE, CORE, CORE, CORE]);
      expect.soft(items.map((i) => Object.keys(i)[0]), `${label}: Put, Put, Update, Put, Put, then four Puts`).toEqual(['Put', 'Put', 'Update', 'Put', 'Put', 'Put', 'Put', 'Put', 'Put']);
      const lock = plain(items[4]!.Put.Item);
      expect.soft([lock['SK'], String(lock['PK']).startsWith(`EMAIL_LOCK#${A}#`)], `${label}: the fifth item (index 4) is still the email lock`).toEqual(['EMAIL_LOCK', true]);
      expect.soft(items.slice(5), `${label}: items 6 to 9 are exactly what NH-365's newPersonCommand makes for D-367.2's inputs`).toEqual(await expectedItems(r, s, who));
      const core = coreRows(r.tables);
      expect.soft(sorted(core.map((i) => i['kind'])), `${label}: the table holds PROFILE, EMP, JOB and the OFFER link, nothing else`).toEqual(sorted(KINDS));
      const prof = core.find((i) => i['kind'] === 'PROFILE') ?? {};
      const emp = core.find((i) => i['kind'] === 'EMP') ?? {};
      const job = core.find((i) => i['kind'] === 'JOB') ?? {};
      const link = core.find((i) => i['kind'] === 'OFFER_LINK') ?? {};
      const row = employeeRow(r.tables, eid);
      if (label === 'no department anywhere') expect.soft([row['department'], 'department' in prof, 'department' in job], `${label}: the employee row's department is empty and the record has none`).toEqual(['', false, false]);
      if (label === 'role renamed after the offer') {
        expect.soft([row['job_title'], offerRowOf(r.tables, s.id)['role_title'] !== RENAMED], `${label}: the employee row has the new title, the offer row not`).toEqual([RENAMED, true]);
      }
      expect.soft([prof['pk'], prof['sk'], prof['person_id'], prof['employee_id']], `${label}: PROFILE under A's key, person id = employee id (v5, D-367.1)`).toEqual([`TENANT#${A}#PERSON#${eid}`, 'PROFILE', eid, eid]);
      expect.soft(eid, `${label}: the id is a version 5 UUID, never a version 7`).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
      expect.soft([prof['status'], prof['start_date'], prof['first_name'], prof['last_name']], `${label}: NEW, the confirmed start date, the names of the employee row`).toEqual(['NEW', CONFIRMED, row['first_name'], row['last_name']]);
      expect.soft(prof['work_email'], `${label}: work_email is the employee row's lower-case address`).toBe(String(row['email']).toLowerCase());
      expect.soft(core.map((i) => i['email_key']).filter(Boolean), `${label}: the PROFILE alone carries the key a sign-in finds it by (child lock nh-367.3)`).toEqual([`TENANT#${A}#EMAIL#${String(row['email']).toLowerCase()}`]);
      expect.soft([prof['job_title'], prof['department'], job['job_title'], job['department']], `${label}: the job copy and the JOB line equal the employee row's title and department`)
        .toEqual([row['job_title'] || undefined, row['department'] || undefined, row['job_title'] || undefined, row['department'] || undefined]);
      expect.soft(['manager_id', 'manager_name', 'mgr_key', 'location', 'work_type'].filter((k) => k in prof || k in job), `${label}: no manager, location or work type (D-367.5)`).toEqual([]);
      expect.soft([prof['due'], prof['due_at']], `${label}: due, because the start date is in the future`).toEqual(['DUE', `${CONFIRMED}#TENANT#${A}#PERSON#${eid}#PROFILE`]);
      expect.soft([emp['sk'], emp['source'], emp['start_date']], `${label}: EMP from the offer`).toEqual([`EMP#${CONFIRMED}`, `offer:${s.id}`, CONFIRMED]);
      expect.soft([job['sk'], job['effective_from']], `${label}: the first JOB line, seq 1`).toEqual([`JOB#${CONFIRMED}#1`, CONFIRMED]);
      expect.soft([link['pk'], link['sk'], link['person_id']], `${label}: the OFFER link keyed by the offer id`).toEqual([`TENANT#${A}#OFFER#${s.id}`, 'PERSON', eid]);
      expect.soft([...new Set(core.map((i) => i['origin']))], `${label}: origin offer on every item`).toEqual(['offer']);
      expect.soft([...new Set(core.map((i) => i['changed_by']))], `${label}: changed_by is the caller's staff number, else sign-in id (the row's created_by)`).toEqual([staffOf(who)]);
      expect.soft(row['created_by'], `${label}: which is the employee row's created_by`).toBe(staffOf(who));
      expect.soft([...new Set(core.map((i) => i['changed_at']))], `${label}: changed_at is the accept's time`).toEqual([at(ACCEPT_AT)]);
      expect.soft(core.flatMap((i) => Object.keys(i).filter((k) => !ALLOWED_KEYS.has(k)).map((k) => `${i['kind']}.${k}`)), `${label}: no field outside D-367.2`).toEqual([]);
    }
  });

  // ---------------------------------------------------------------- AC-2 All or none

  test('AC-2 All or none: a failure at any of the nine items saves nothing and sends nothing; index 4 with nine reasons is EMAIL_IS_EMPLOYEE, anything else STALE; a thrown error is not swallowed; no setting, no save', async ({}, testInfo) => {
    once(testInfo);
    const s = sent(KC.main);
    for (let i = 0; i < 9; i++) {
      const r = accept(C.recA, s, s.t, ACCEPT_AT, { extra: { failTransactItem: { index: i } } });
      const label = `condition fails at item ${i}`;
      expect.soft(answerOf(r), `${label}: 409 ${i === 4 ? 'EMAIL_IS_EMPLOYEE' : 'STALE'}`).toEqual([409, { error: 'Conflict', code: i === 4 ? 'EMAIL_IS_EMPLOYEE' : 'STALE' }]);
      unchanged(label, s.t, r);
      noEvents(label, r);
      expect.soft(transactions(r).map((x) => x.length), `${label}: the one transaction held nine items`).toEqual([9]);
    }
    const reasons = (codes: Record<number, string>, n: number) => Array.from({ length: n }, (_x, k) => codes[k] ?? 'None');
    const cases: [string, Record<string, unknown>, string][] = [
      ['TransactionConflict at index 4', { cancelTransactItem: { index: 4, code: 'TransactionConflict' } }, 'STALE'],
      ['no reasons at all', { cancelUnreadable: {} }, 'STALE'],
      ['five reasons, the fifth ConditionalCheckFailed (the old length)', { cancelUnreadable: { reasons: reasons({ 4: 'ConditionalCheckFailed' }, 5) } }, 'STALE'],
      ['eight reasons, index 4 ConditionalCheckFailed', { cancelUnreadable: { reasons: reasons({ 4: 'ConditionalCheckFailed' }, 8) } }, 'STALE'],
      ['ten reasons, index 4 ConditionalCheckFailed', { cancelUnreadable: { reasons: reasons({ 4: 'ConditionalCheckFailed' }, 10) } }, 'STALE'],
      ['nine reasons, index 0 and 4 ConditionalCheckFailed', { cancelUnreadable: { reasons: reasons({ 0: 'ConditionalCheckFailed', 4: 'ConditionalCheckFailed' }, 9) } }, 'EMAIL_IS_EMPLOYEE'],
      ['nine reasons, index 5 ConditionalCheckFailed', { cancelUnreadable: { reasons: reasons({ 5: 'ConditionalCheckFailed' }, 9) } }, 'STALE'],
      ['nine reasons, index 8 ConditionalCheckFailed', { cancelUnreadable: { reasons: reasons({ 8: 'ConditionalCheckFailed' }, 9) } }, 'STALE'],
      ['nine reasons, index 3 ConditionalCheckFailed', { cancelUnreadable: { reasons: reasons({ 3: 'ConditionalCheckFailed' }, 9) } }, 'STALE'],
    ];
    for (const [label, extra, code] of cases) {
      const r = accept(C.recA, s, s.t, ACCEPT_AT, { extra: extra as any });
      expect.soft(answerOf(r), `${label}: 409 ${code}`).toEqual([409, { error: 'Conflict', code }]);
      unchanged(label, s.t, r);
      noEvents(label, r);
    }
    for (const name of ['AccessDeniedException', 'ResourceNotFoundException', 'ValidationException']) {
      const r = accept(C.recA, s, s.t, ACCEPT_AT, { extra: { fail: { service: 'dynamodb', ops: ['TransactWriteItems'], name, message: `planted ${name}` } } });
      const label = `the transaction throws ${name}`;
      expect.soft(ok(r) || statusOf(r) === 409, `${label}: not a success and not a 409 (the error is not swallowed) (${runText(r)})`).toBe(false);
      unchanged(label, s.t, r);
      noEvents(label, r);
      expect.soft(dynamoCalls(r).filter((c: any) => /PutItem|UpdateItem|TransactWriteItems|BatchWriteItem/.test(c.op)).length, `${label}: no write is tried again without the record`).toBe(1);
    }
    for (const [label, value] of [['CORE_PEOPLE_TABLE missing', undefined], ['CORE_PEOPLE_TABLE empty', '']] as const) {
      const r = accept(C.recA, s, s.t, ACCEPT_AT, { env: { CORE_PEOPLE_TABLE: value } });
      expect.soft(ok(r), `${label}: the accept does not succeed without the record (no skip switch, D-367.7) (${runText(r)})`).toBe(false);
      unchanged(label, s.t, r);
      noEvents(label, r);
      expect.soft(transactions(r).filter((x) => !x.some((i) => tableOfItem(i) === CORE)).length, `${label}: no transaction without the core-people items`).toBe(0);
    }
    // The good path: the record is written only inside the one transaction (no second write after it, no best-effort write).
    const good = accept(C.recA, s, s.t, ACCEPT_AT);
    expect(ok(good), `the good accept answers 200 (${runText(good)})`).toBe(true);
    expect.soft(coreCalls(good).map((c: any) => `${c.op}:${c.op === 'TransactWriteItems' ? c.input.TransactItems.length : ''}`), 'the only call that names core-people is the one nine-item transaction').toEqual(['TransactWriteItems:9']);
    expect.soft(dynamoCalls(good).filter((c: any) => c.op === 'TransactWriteItems').length, 'one transaction in all').toBe(1);
    expect.soft(dynamoCalls(good).filter((c: any) => c.op === 'PutItem' && c.table === EMPLOYEES).length, 'the employee row is never written outside the transaction').toBe(0);
  });

  // ---------------------------------------------------------------- AC-3 Repeat and race

  test('AC-3 Repeat and race: a second accept writes no record item; two accepts at once give one person and one link; a PROFILE or link already there fails the accept whole with STALE', async ({}, testInfo) => {
    once(testInfo);
    const s = sent(KC.main);
    const r1 = accept(C.recA, s, s.t, ACCEPT_AT);
    expect(ok(r1), `first accept (${runText(r1)})`).toBe(true);
    const r2 = accept(C.recA, s, r1.tables, ACCEPT_AT + 5);
    expect.soft(answerOf(r2), 'the repeat answers as today: 200 with the stored offer').toEqual([200, bodyOf(r1)]);
    expect.soft(coreCalls(r2), 'the repeat makes no call that names core-people').toEqual([]);
    expect.soft(snapshot({ c: coreRaw(r2.tables) }), 'the record is as the first accept left it').toEqual(snapshot({ c: coreRaw(r1.tables) }));
    // Two accepts at once: the second read the world before the first's transaction landed.
    const landed = { [TABLE.state]: r1.tables[TABLE.state] ?? [], [EMPLOYEES]: r1.tables[EMPLOYEES] ?? [], [CORE]: r1.tables[CORE] ?? [] };
    const race = accept(C.recA, s, s.t, ACCEPT_AT + 1, { extra: { landBeforeTransact: { tables: landed } } });
    expect.soft([statusOf(race), bodyOf(race).state, bodyOf(race).employee_id], 'the loser gets the repeat answer').toEqual([200, 'ACCEPTED', employeeIdOf(A, s.id)]);
    const kinds = coreRows(race.tables).map((i) => `${i['kind']}:${i['pk']}`);
    expect.soft(sorted(kinds), 'one person and one OFFER link in all').toEqual(sorted(coreRows(r1.tables).map((i) => `${i['kind']}:${i['pk']}`)));
    expect.soft(snapshot({ c: coreRaw(race.tables) }), 'the winner\'s items are untouched').toEqual(snapshot({ c: coreRaw(r1.tables) }));
    // A PROFILE already there (another origin) or an OFFER link already there: the whole accept fails, nothing else is written.
    const eid = employeeIdOf(A, s.id);
    const plantedProfile = av({ pk: `TENANT#${A}#PERSON#${eid}`, sk: 'PROFILE', tenant_id: A, kind: 'PROFILE', person_id: eid, origin: 'upload', changed_by: 'planted', changed_at: '2026-11-01T08:00:00.000Z', first_name: 'Planted', last_name: 'Person', status: 'ACTIVE', start_date: '2026-01-01', version: 3 });
    const plantedLink = av({ pk: `TENANT#${A}#OFFER#${s.id}`, sk: 'PERSON', tenant_id: A, kind: 'OFFER_LINK', person_id: 'someone-else', origin: 'app', changed_by: 'planted', changed_at: '2026-11-01T08:00:00.000Z', offer_id: s.id });
    for (const [label, row] of [['a PROFILE already under that id', plantedProfile], ['an OFFER link already for that offer', plantedLink]] as const) {
      const t = { ...structuredClone(s.t), [CORE]: [row] };
      const r = accept(C.recA, s, t, ACCEPT_AT);
      expect.soft(answerOf(r), `${label}: 409 STALE`).toEqual([409, { error: 'Conflict', code: 'STALE' }]);
      unchanged(label, t, r);
      noEvents(label, r);
    }
  });

  // ---------------------------------------------------------------- AC-4 Duplicate address

  test('AC-4 An address that is already an employee is refused before any write, with no call to core-people; the accept never reads core-people', async ({}, testInfo) => {
    once(testInfo);
    for (const [label, cand] of [['the rehire address', KC.rehire], ['the same address stored with capitals', KC.capsStored]] as const) {
      const s = sent(cand);
      const r = accept(C.recA, s, s.t, ACCEPT_AT);
      expect.soft(answerOf(r), `${label}: 409 EMAIL_IS_EMPLOYEE`).toEqual([409, { error: 'Conflict', code: 'EMAIL_IS_EMPLOYEE' }]);
      expect.soft(transactions(r), `${label}: no transaction`).toEqual([]);
      expect.soft(coreCalls(r), `${label}: no read and no write of core-people`).toEqual([]);
      unchanged(label, s.t, r);
    }
    const s = sent(KC.main);
    const r = accept(C.recA, s, s.t, ACCEPT_AT);
    expect(ok(r), runText(r)).toBe(true);
    expect.soft(dynamoCalls(r).filter((c: any) => /GetItem|Query|Scan|BatchGetItem/.test(c.op) && JSON.stringify(c.input).includes(CORE)).map((c: any) => c.op), 'a good accept reads nothing of core-people').toEqual([]);
  });

  // ---------------------------------------------------------------- AC-5 Only from stored rows

  test('AC-5 Only from stored rows: planted request values reach no record item; nothing secret or about pay is written; the employee row, the five old items, the events and the answer are byte for byte as without this card', async ({}, testInfo) => {
    once(testInfo);
    const s = sent(KC.main);
    const planted = {
      first_name: 'Plantedfirst', last_name: 'Plantedlast', email: 'planted.person@planted.example', work_email: 'planted.work@planted.example', phone: '+27 99 999 9999', department: 'Planted department',
      job_title: 'Planted title', start_date: '2031-03-03', manager_id: 'planted-manager', hiringManagerId: 'planted-hm', salary: 987654, period: 'monthly', person_id: 'planted-person', employee_id: 'planted-employee',
      tenant_id: B, origin: 'migration', status: 'ACTIVE', user_sub: 'planted-sub', location: 'Planted town',
    };
    const r = accept(C.recA, s, s.t, ACCEPT_AT, { body: planted });
    expect(ok(r), `the accept with planted values answers 200 (${runText(r)})`).toBe(true);
    expect(sorted(coreRows(r.tables).map((i) => i['kind'])), 'the accept wrote the record (four items)').toEqual(sorted(KINDS));
    const text = JSON.stringify(coreRaw(r.tables));
    for (const [k, v] of Object.entries(planted)) expect.soft(text.includes(String(v)), `the planted ${k} (${v}) is in no record item`).toBe(false);
    for (const v of ['412000', '412 000', 'ZAR', 'benefit', 'Signed offer', s.key]) expect.soft(text.includes(v), `no offer detail in the record (${v})`).toBe(false);
    const keys = new Set(coreRows(r.tables).flatMap((i) => Object.keys(i)));
    for (const k of ['salary', 'currency', 'period', 'benefits', 'notes', 'scores', 'cv', 'id_number', 'bank_account', 'tax_number', 'user_sub', 'hr_staff_id', 'hr_staff_name', 'hr_staff_email', 'middle_name', 'sfn_task_token', 'manager_id', 'hiringManagerId'])
      expect.soft(keys.has(k), `no ${k} on any record item`).toBe(false);
    expect.soft(coreRows(r.tables).filter((i) => ['PAY', 'SECURE', 'HIST', 'REQ'].includes(i['kind'])).length, 'no PAY, SECURE, HIST or REQ item').toBe(0);
    // The same accept without this card (offers.mjs with exactly NH-367's lines taken out): everything else is byte for byte the same.
    for (const [label, who, body] of [['plain accept', C.recA, {}], ['planted values', C.recA, planted], ['staff number', P.staffA, {}]] as const) {
      const now = accept(who, s, s.t, ACCEPT_AT, { body });
      const was = accept(who, s, s.t, ACCEPT_AT, { body, asBefore: true });
      expect(ok(was), `${label}: the accept without this card answers 200 (${runText(was)})`).toBe(true);
      expect.soft(answerOf(now), `${label}: the answer is the same`).toEqual(answerOf(was));
      expect.soft(rowsOf(now.tables, EMPLOYEES), `${label}: the employees table is the same`).toEqual(rowsOf(was.tables, EMPLOYEES));
      expect.soft(maskRandom(transactions(now)[0]?.slice(0, 5)), `${label}: the five old items are the same, in the same order`).toEqual(maskRandom(transactions(was)[0]));
      expect.soft(maskRandom(rowsOf(now.tables, TABLE.state)), `${label}: the state table is the same`).toEqual(maskRandom(rowsOf(was.tables, TABLE.state)));
      expect.soft(eventsOf(now).map((e: any) => [e.detailType, e.detail]), `${label}: the same events, once`).toEqual(eventsOf(was).map((e: any) => [e.detailType, e.detail]));
      expect.soft(sorted(Object.keys(now.tables)), `${label}: no other table is written`).toEqual(sorted(Object.keys(was.tables)));
    }
  });

  // ---------------------------------------------------------------- AC-6 Company walk

  test('AC-6 Company walk: every item carries the caller\'s company and sits under its key; another company\'s offer refuses before any write; A and B never meet', async ({}, testInfo) => {
    once(testInfo);
    const sA = sent(KC.main);
    const rA = accept(C.recA, sA, sA.t, ACCEPT_AT);
    expect(ok(rA), runText(rA)).toBe(true);
    const sB = sentOffer(rA.tables, KC.bMain, 40, B);
    const rB = accept(C.recB, sB, sB.t, 60);
    expect(ok(rB), `B's accept (${runText(rB)})`).toBe(true);
    const all = coreRows(rB.tables);
    expect.soft(all.length, 'A\'s four items and B\'s four').toBe(8);
    for (const i of all) expect.soft(String(i['pk']).startsWith(`TENANT#${i['tenant_id']}#`), `${i['kind']} ${String(i['pk']).slice(0, 40)}: the key is under the item's own company`).toBe(true);
    const eidA = employeeIdOf(A, sA.id);
    const eidB = employeeIdOf(B, sB.id);
    expect.soft(sorted(all.filter((i) => i['tenant_id'] === A).map((i) => i['person_id'])), 'A\'s items are A\'s person').toEqual([eidA, eidA, eidA, eidA]);
    expect.soft(sorted(all.filter((i) => i['tenant_id'] === B).map((i) => i['person_id'])), 'B\'s items are B\'s person').toEqual([eidB, eidB, eidB, eidB]);
    expect.soft(all.filter((i) => i['kind'] === 'OFFER_LINK').map((i) => [i['tenant_id'], i['pk']]).sort(), 'each OFFER link under its own company')
      .toEqual([[A, `TENANT#${A}#OFFER#${sA.id}`], [B, `TENANT#${B}#OFFER#${sB.id}`]].sort());
    expect.soft(JSON.stringify(all.filter((i) => i['tenant_id'] === A)), 'nothing of B in A\'s items').not.toContain(B);
    expect.soft(JSON.stringify(all.filter((i) => i['tenant_id'] === B)), 'nothing of A in B\'s items').not.toContain(A);
    // B's Recruiter answers A's offer: refused as today (404), before any write; nothing in core-people moves.
    const sA2 = sent(KC.p[0]!);
    const cross = act(R.answer, C.recB, sA2.id, { answer: 'ACCEPTED', signed_key: sA2.key, confirmed_start_date: CONFIRMED }, sA2.t, { now: at(ACCEPT_AT), extra: { s3: sA2.s3 } });
    expect.soft(statusOf(cross), 'B on A\'s offer: 404').toBe(404);
    expect.soft(coreCalls(cross), 'B on A\'s offer: no call to core-people').toEqual([]);
    unchanged('B on A\'s offer', sA2.t, cross);
    // REC-06.1's twins: A's two candidates and B's one share an address; only the first of A's is accepted, B's is its own person.
    const t1 = sent(KT.a1);
    const ra = accept(C.recA, t1, t1.t, ACCEPT_AT);
    expect(ok(ra), runText(ra)).toBe(true);
    const tb = sentOffer(ra.tables, KT.b1, 40, B);
    const rb = accept(C.recB, tb, tb.t, 60);
    expect(ok(rb), `B's twin (${runText(rb)})`).toBe(true);
    const profiles = coreRows(rb.tables).filter((i) => i['kind'] === 'PROFILE').map((i) => [i['tenant_id'], i['work_email'], i['pk']]);
    expect.soft(profiles.sort(), 'the same address is two people, each under its own company').toEqual([[A, 'shared.twin@example.test', `TENANT#${A}#PERSON#${employeeIdOf(A, t1.id)}`], [B, 'shared.twin@example.test', `TENANT#${B}#PERSON#${employeeIdOf(B, tb.id)}`]].sort());
  });

  // ---------------------------------------------------------------- AC-7 Events

  test('AC-7 Events through NH-365\'s mapping: one person.created (origin offer, the employee id, no value) and the JOB line\'s job.changed; nothing for EMP or the OFFER link; never origin migration', async ({}, testInfo) => {
    once(testInfo);
    const { eventFor } = await events();
    const s = sent(KC.main);
    const r = accept(C.recA, s, s.t, ACCEPT_AT);
    expect(ok(r), runText(r)).toBe(true);
    const items = coreRows(r.tables);
    const out = items.map((i) => ({ kind: i['kind'], ev: eventFor(streamRecord('INSERT', i)) }));
    const eid = employeeIdOf(A, s.id);
    const created = out.filter((o) => o.ev?.detailType === 'person.created');
    expect(created.length, 'exactly one person.created').toBe(1);
    expect.soft(created[0]!.kind, 'from the PROFILE').toBe('PROFILE');
    const d = created[0]!.ev.detail;
    expect.soft([d.origin, d.employee_id, d.person_id, d.tenant_id, d.status], 'origin offer, the employee id, A, NEW').toEqual(['offer', eid, eid, A, 'NEW']);
    const row = employeeRow(r.tables, eid);
    const values = [row['first_name'], row['last_name'], row['email'], row['phone'], CONFIRMED, String(row['phone']).slice(-4)].filter((v) => typeof v === 'string' && v !== '');
    for (const v of values) expect.soft(JSON.stringify(d).includes(v), `person.created holds no value (${v})`).toBe(false);
    // NH-365's merged mapping (D-365.11) makes job.changed for a JOB INSERT (the spec's "no event for JOB" is gap G-1 in the review note).
    expect.soft(out.filter((o) => o.ev).map((o) => [o.kind, o.ev.detailType, o.ev.detail.line ?? null]).sort(), 'events: person.created for the PROFILE, job.changed (line job) for the JOB, none for EMP or the link')
      .toEqual([['JOB', 'job.changed', 'job'], ['PROFILE', 'person.created', null]]);
    for (const o of out.filter((x) => x.ev)) for (const v of [row['first_name'], row['last_name'], row['email'], row['phone']]) expect.soft(JSON.stringify(o.ev.detail).includes(String(v)), `${o.kind}'s event holds no name, address or phone`).toBe(false);
  });

  // ---------------------------------------------------------------- AC-8 Infra

  test('AC-8 Infra: manage_offers gains exactly one PutItem statement on the core-people table and one setting; locals.tf one local; nothing else in Terraform changes', async ({}, testInfo) => {
    once(testInfo);
    // Always: the role can write the table the setting names (the code needs both).
    const now = [join(REPO, 'talent-flow-infra', 'talent-flow-offers.tf')];
    const fn = resource(now, 'aws_lambda_function', 'manage_offers');
    const pol = resource(now, 'aws_iam_role_policy', 'manage_offers');
    expect(fn && pol, 'manage_offers function and policy found').toBeTruthy();
    expect.soft(envOf(fn!).get('CORE_PEOPLE_TABLE'), 'the function has CORE_PEOPLE_TABLE = local.tf_core_people_table').toBe('local.tf_core_people_table');
    expect.soft(/^\s*tf_core_people_table\s*=\s*"naleko-people-\$\{var\.environment\}-core-people"\s*$/m.test(read('talent-flow-infra/locals.tf')), 'locals.tf names the table as NH-365 made it').toBe(true);
    const WANT = { Sid: 'CorePeopleWrite', Effect: 'Allow', Action: ['dynamodb:PutItem'], Resource: ['arn:aws:dynamodb:af-south-1:000000000000:table/${local.tf_core_people_table}'] }; // the reader writes var.aws_account_id as 000000000000
    const coreStatements = statementsOf(pol!).filter((st) => /core.people|core_people/i.test(JSON.stringify(st)));
    expect.soft(coreStatements.map(statementKey), 'manage_offers names core-people in exactly D-367.11\'s statement: PutItem on the table, not its indexes, no wildcard').toEqual([statementKey(WANT as any)]);
    onlyIntroducing();
    const base = baseCommit();
    const dir = mkdtempSync(join(tmpdir(), 'nh-367-base-tf-'));
    const baseFile = join(dir, 'talent-flow-offers.tf');
    writeFileSync(baseFile, textAt(base, 'talent-flow-infra/talent-flow-offers.tf') ?? '');
    const bFn = resource([baseFile], 'aws_lambda_function', 'manage_offers')!;
    const bPol = resource([baseFile], 'aws_iam_role_policy', 'manage_offers')!;
    expect.soft(sorted(statementsOf(pol!).map(statementKey)), 'the policy is the base policy plus exactly that statement').toEqual(sorted([...statementsOf(bPol).map(statementKey), statementKey(WANT as any)]));
    const envNow = [...envOf(fn!).entries()].map(([k, v]) => `${k}=${v}`);
    expect.soft(sorted(envNow), 'the settings are the base settings plus exactly CORE_PEOPLE_TABLE').toEqual(sorted([...[...envOf(bFn).entries()].map(([k, v]) => `${k}=${v}`), 'CORE_PEOPLE_TABLE=local.tf_core_people_table']));
    expect.soft(withoutEnv(fn!), 'nothing else about the function changes').toBe(withoutEnv(bFn));
    const squash = (s: string) => stripComments(s).replace(/\s+/g, '');
    const fileNow = read('talent-flow-infra/talent-flow-offers.tf');
    const fileBase = textAt(base, 'talent-flow-infra/talent-flow-offers.tf') ?? '';
    expect.soft(squash(fileNow.replace(pol!.raw, '').replace(fn!.raw, '')), 'the rest of talent-flow-offers.tf is unchanged').toBe(squash(fileBase.replace(bPol.raw, '').replace(bFn.raw, '')));
    const localsNow = read('talent-flow-infra/locals.tf').split('\n');
    const localsBase = (textAt(base, 'talent-flow-infra/locals.tf') ?? '').split('\n');
    const added = localsNow.filter((l) => !localsBase.includes(l));
    expect.soft(added.map((l) => l.trim().replace(/\s+/g, ' ')), 'locals.tf gains exactly the one local').toEqual(['tf_core_people_table = "naleko-people-${var.environment}-core-people"']);
    expect.soft(localsBase.filter((l) => !localsNow.includes(l)), 'and loses nothing').toEqual([]);
    const tf = changedFiles(base).filter((f) => /^(infra|talent-flow-infra|bootstrap)\//.test(f));
    expect.soft(sorted(tf), 'no other Terraform file changes (no kms.tf, no infra/, no other role)').toEqual(['talent-flow-infra/locals.tf', 'talent-flow-infra/talent-flow-offers.tf']);
  });

  // ---------------------------------------------------------------- AC-9 Scope

  test('AC-9 Scope: only the module, offers.mjs (exactly T-367.1\'s lines), the two Terraform files and the dev seed change; the module imports only node: and people-items; no model client', async ({}, testInfo) => {
    once(testInfo);
    expect(existsSync(HAND_OVER_FILE), 'lambda/shared/people-hand-over.mjs exists').toBe(true);
    const mod = readFileSync(HAND_OVER_FILE, 'utf8');
    const imports = [...stripComments(mod).matchAll(/(?:^|\n)\s*(?:import|export)\s[^;]*?from\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)|require\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => m[1] ?? m[2] ?? m[3]);
    expect.soft(imports.filter((i) => !(i!.startsWith('node:') || i === './people-items.mjs')), 'the module imports only node: modules and ./people-items.mjs').toEqual([]);
    expect.soft(/bedrock|anthropic|openai|claude|InvokeModel|@aws-sdk/i.test(stripComments(mod)), 'it names no model client and no SDK').toBe(false);
    expect.soft(/newPersonCommand/.test(mod), 'it builds through NH-365\'s newPersonCommand').toBe(true);
    expect.soft(/newPersonId|buildItem/.test(stripComments(mod)), 'it makes no id of its own and no item by hand (names neither newPersonId nor buildItem)').toBe(false);
    const fromItems = [...stripComments(mod).matchAll(/import\s*\{([^}]*)\}\s*from\s*['"]\.\/people-items\.mjs['"]/g)].flatMap((m) => m[1]!.split(',').map((x) => x.trim()).filter(Boolean));
    expect.soft(fromItems, 'from people-items.mjs it takes exactly newPersonCommand').toEqual(['newPersonCommand']);
    onlyIntroducing();
    const base = baseCommit();
    const outside = changedFiles(base).filter((f) => !f.startsWith('pepla-web/e2e/acceptance/'));
    expect.soft(sorted(outside), 'only these files change outside the tests').toEqual(sorted([
      'lambda/shared/people-hand-over.mjs', 'lambda/shared/recruitment-actions/offers.mjs', 'scripts/ci/seed-dev.py', 'talent-flow-infra/locals.tf', 'talent-flow-infra/talent-flow-offers.tf',
    ]));
    const before = textAt(base, 'lambda/shared/recruitment-actions/offers.mjs') ?? '';
    expect.soft(offersWithoutNh367(read('lambda/shared/recruitment-actions/offers.mjs')) === before, 'offers.mjs is the base file plus exactly T-367.1\'s lines (D-367.10)').toBe(true);
  });

  // ---------------------------------------------------------------- AC-10 The hash pins

  test('AC-10 The older hash pins tolerate exactly T-367.1: the card holds the same text and hash; without those lines offers.mjs carries no trace of this card', async ({}, testInfo) => {
    once(testInfo);
    expect.soft(shaOf(nh367Text()), 'the lines in support/nh-367/offers-lines.ts hash to the pinned value').toBe(NH367_TEXT_SHA);
    const card = readFileSync(join(__dirname, 'cards', 'nh-367.md'), 'utf8');
    const block = /<!-- T-367\.1 begin -->\s*```[a-z]*\n([\s\S]*?)\n```\s*<!-- T-367\.1 end -->/.exec(card)?.[1] ?? '';
    expect.soft(shaOf(block.split('\n').map((l) => l.trim().replace(/[ \t]+/g, ' ')).join('\n')), 'cards/nh-367.md T-367.1 is exactly the same text').toBe(NH367_TEXT_SHA);
    expect.soft(card.includes(NH367_TEXT_SHA), 'and names the hash').toBe(true);
    const kept = offersWithoutNh367(readFileSync(OFFERS_FILE, 'utf8'));
    expect.soft(kept.split('\n').filter((l) => /NH-367|handOverItems|people-hand-over|CORE_PEOPLE_TABLE|reasons\.length === 9/.test(l)), 'with T-367.1\'s lines read back, no trace of this card is left in offers.mjs').toEqual([]);
    // The helper reads back exactly the lines, once each.
    const sample = ['a\n', `  ${NH367_ADDED[0]}\n`, `    ${NH367_CHANGED[0]![0]}\n`, `${NH367_ADDED[1]} \n`, `    ${NH367_ADDED[2]}\n`, 'b\n'].join('');
    expect.soft(offersWithoutNh367(sample), 'the four lines read back').toBe(`a\n    ${NH367_CHANGED[0]![1]}\nb\n`);
    expect.soft(offersWithoutNh367(`${NH367_ADDED[2]}\n${NH367_ADDED[2]}\n`), 'a second copy of a line stays').toBe(`${NH367_ADDED[2]}\n`);
    expect.soft(offersWithoutNh367(`${NH367_ADDED[2]} extra();\n`), 'a line with more on it stays').toBe(`${NH367_ADDED[2]} extra();\n`);
  });

  // ---------------------------------------------------------------- AC-12 The dev seed (writer decision D-367.T1)

  test('AC-12 The dev seed: each offer it puts back to SENT also has its person record cleared (keyed, on condition of the company); NH-367\'s own dev offer is seeded; nothing else in core-people moves; no scan', async ({}, testInfo) => {
    once(testInfo);
    const runs: [string, SeedRun][] = [];
    for (const [fn, args] of [['seed_rec06', [A]], ['seed_rec06_1', [A]], ['seed_rec16', [A, 'sub-hm-it']], ['seed_nh367', [A]]] as const) runs.push([fn, runSeedFn(fn, [...args])]);
    for (const [fn, r] of runs) {
      expect.soft(r.code, `${fn}: runs (exit 0) (${r.stderr.slice(-400)})`).toBe(0);
      const left = r.tables[SEED_CORE]!.map((x) => `${x['pk']!.S}|${x['sk']!.S}`);
      for (const k of r.planted.cleared) expect.soft(left.includes(k), `${fn}: ${k.slice(0, 70)} is cleared`).toBe(false);
      for (const k of r.planted.kept) expect.soft(left.includes(k), `${fn}: ${k.slice(0, 70)} is kept (another company, another person, or not this seed's offer)`).toBe(true);
      expect.soft(r.calls.filter((c) => c.op === 'Scan' && c.params.TableName === SEED_CORE).length, `${fn}: no scan of core-people`).toBe(0);
      expect.soft(r.calls.filter((c) => c.op === 'DeleteItem' && c.params.TableName === SEED_CORE && !/tenant_id\s*=\s*:/.test(String(c.params.ConditionExpression ?? ''))).length, `${fn}: every delete in core-people is on condition of the company`).toBe(0);
      expect.soft(r.calls.filter((c) => /PutItem|UpdateItem|BatchWriteItem|TransactWriteItems/.test(c.op) && c.params.TableName === SEED_CORE).length, `${fn}: nothing is written to core-people`).toBe(0);
    }
    const nh = runs.find(([fn]) => fn === 'seed_nh367')![1];
    const ids = JSON.parse(readFileSync(join(__dirname, 'support', 'nh-367', 'dev-ids.json'), 'utf8')) as Record<string, string>;
    const state = nh.tables['talent-flow-state']!.map((x) => Object.fromEntries(Object.entries(x).map(([k, v]) => [k, (v as any).S ?? (v as any).N])));
    expect.soft(state.find((x) => x['PK'] === `OFFER#${ids['offer']}`)?.['state'], 'seed_nh367 puts NH-367\'s offer back to SENT').toBe('SENT');
    expect.soft(state.find((x) => x['PK'] === `CANDIDATE#${ids['candidate']}` && x['SK'] === 'SAGA')?.['currentStage'], 'and its candidate back to OFFER').toBe('OFFER');
    expect.soft(state.find((x) => x['PK'] === `CANDIDATE#${ids['candidate']}` && x['SK'] === 'SAGA')?.['email'], 'with the robot address').toBe(ids['email']);
    expect.soft(/@blackhole\.postmarkapp\.com$/.test(ids['email'] ?? ''), 'the dev address is a robot address').toBe(true);
    const main = read('scripts/ci/seed-dev.py');
    expect.soft(/\n\s+seed_nh367\(\s*ddb\s*,/.test(main.slice(main.indexOf('def main('))), 'main() calls seed_nh367').toBe(true);
  });
});

// ---------------------------------------------------------------- AC-11 pepla-dev

test('AC-11 @pepla-dev A real accept writes the record under company A in the same save: PROFILE, EMP, JOB and the link with the employee id; a repeat keeps one; person.created in the audit log; company B cannot see or change it', async ({ page }, testInfo) => {
  test.skip(!ON_DEV, 'pepla-dev only: AC-1 to AC-10 and AC-12 hold the rest before merge.');
  test.skip(testInfo.project.name !== 'desktop-1280', 'pepla-dev: once, at one width (the seed runs once).');
  test.setTimeout(10 * 60_000);
  const envOf2 = (k: string) => process.env[k] ?? '';
  const login = (p: string) => ({ email: envOf2(`${p}_EMAIL`), password: envOf2(`${p}_PASSWORD`) });
  const logins = { hr: login('E2E_HR'), companyB: login('E2E_HR_B') };
  for (const [who, l] of Object.entries(logins)) expect(l.email && l.password, `the ${who} test login is set`).toBeTruthy();
  const { devEnv } = await import('./support/ten-02/dev');
  const { region, clientId } = devEnv();
  const appEnv = read('pepla-web/src/environments/environment.ts');
  const tfApi = (/talentFlowApiUrl\s*:\s*['"`]([^'"`]+)['"`]/.exec(appEnv)?.[1] ?? '').replace(/\/+$/, '').replace(/\/v1$/, '');
  expect(tfApi, 'pepla-web\'s talentFlowApiUrl points at pepla-dev\'s TalentFlow API').toMatch(/^https:\/\/[^/]+\.execute-api\./);
  const signIn = async (l: { email: string; password: string }) => {
    const r = await page.request.post(`https://cognito-idp.${region}.amazonaws.com/`, {
      headers: { 'content-type': 'application/x-amz-json-1.1', 'x-amz-target': 'AWSCognitoIdentityProviderService.InitiateAuth' },
      data: JSON.stringify({ AuthFlow: 'USER_PASSWORD_AUTH', ClientId: clientId, AuthParameters: { USERNAME: l.email, PASSWORD: l.password } }),
    });
    expect(r.status(), 'signs in at Cognito').toBe(200);
    return ((await r.json()) as any).AuthenticationResult.IdToken as string;
  };
  const claimsOf = (token: string) => JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString('utf8')) as Record<string, any>;
  const call2 = async (token: string, method: string, path: string, body?: unknown) =>
    page.request.fetch(`${tfApi}${path}`, { method, headers: { Authorization: `Bearer ${token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { data: JSON.stringify(body) }) });
  const aws = (...args: string[]) => {
    const r = spawnSync('aws', [...args, '--output', 'json'], { encoding: 'utf8', timeout: 120_000, env: process.env, maxBuffer: 64 * 1024 * 1024 });
    return { ok: r.status === 0, out: r.stdout ? (() => { try { return JSON.parse(r.stdout); } catch { return r.stdout; } })() : null, err: String(r.stderr ?? '').slice(-400) };
  };
  const table = 'naleko-people-dev-core-people';
  const s = (v: any) => v?.S as string | undefined;
  const itemsUnder = (pk: string) => (aws('dynamodb', 'query', '--table-name', table, '--consistent-read', '--key-condition-expression', 'pk = :pk', '--expression-attribute-values', JSON.stringify({ ':pk': { S: pk } })).out?.Items ?? []) as Record<string, any>[];
  const ids = JSON.parse(readFileSync(join(__dirname, 'support', 'nh-367', 'dev-ids.json'), 'utf8')) as Record<string, string>;
  const [hr, companyB] = await Promise.all([signIn(logins.hr), signIn(logins.companyB)]);
  const tenant = claimsOf(hr)['tenant_id'] as string;
  const tenantB = claimsOf(companyB)['tenant_id'] as string;
  expect(tenant, 'the HR login carries its company').toMatch(/^ten_[0-9a-z]{26}$/);
  expect(tenantB, 'the company B login carries another company').toMatch(/^ten_[0-9a-z]{26}$/);
  expect(tenantB).not.toBe(tenant);
  const eid = employeeIdOf(tenant, ids['offer']!);
  // Before: the seed cleared the record of this offer.
  expect(itemsUnder(`TENANT#${tenant}#PERSON#${eid}`), 'the seed left no record for the seeded offer (the dev role reads core-people)').toEqual([]);
  const before = (await (await call2(hr, 'GET', `/v1/offers/${ids['offer']}`)).json()) as any;
  expect(before.state, 'the seeded offer is SENT').toBe('SENT');
  // (d) B cannot see it or answer it.
  expect.soft((await call2(companyB, 'GET', `/v1/offers/${ids['offer']}`)).status(), 'B reads A\'s offer: 404').toBe(404);
  const pdf = Buffer.concat([Buffer.from('%PDF-1.4\n% NH-367 dev test signed copy\n'), Buffer.alloc(2048, 32), Buffer.from('\n%%EOF\n')]);
  const up = await call2(hr, 'POST', `/v1/offers/${ids['offer']}/signed-upload`, { file_name: 'Signed offer.pdf', content_type: 'application/pdf', file_size: pdf.length });
  expect(up.status(), `an upload link (${await up.text()})`).toBe(200);
  const { upload_url: url, signed_key: key } = (await up.json()) as { upload_url: string; signed_key: string };
  const put = await page.request.fetch(url, { method: 'PUT', headers: { 'content-type': 'application/pdf' }, data: pdf });
  expect([200, 204], `the signed copy is stored (${put.status()})`).toContain(put.status());
  const bAnswer = await call2(companyB, 'POST', `/v1/offers/${ids['offer']}/answer`, { answer: 'ACCEPTED', signed_key: key, confirmed_start_date: ids['startDate'] });
  expect.soft(bAnswer.status(), 'B answering A\'s offer: 404').toBe(404);
  // (a) The accept.
  const acc = await call2(hr, 'POST', `/v1/offers/${ids['offer']}/answer`, { answer: 'ACCEPTED', signed_key: key, confirmed_start_date: ids['startDate'] });
  const accBody = (await acc.json()) as any;
  expect(acc.status(), `the Recruiter records the accept (${JSON.stringify(accBody).slice(0, 300)}) (a 500 here is most likely the role or the setting: the apply must finish before the code)`).toBe(200);
  expect([accBody.state, accBody.employee_id], 'ACCEPTED with the version 5 id').toEqual(['ACCEPTED', eid]);
  let items: Record<string, any>[] = [];
  for (let i = 0; i < 7 && items.length < 3; i++) { items = itemsUnder(`TENANT#${tenant}#PERSON#${eid}`); if (items.length < 3) await new Promise((r) => setTimeout(r, 10_000)); }
  expect(items.map((i) => (s(i['sk']) ?? '').split('#')[0]).sort(), 'within 60 seconds: PROFILE, EMP and JOB under company A\'s key').toEqual(['EMP', 'JOB', 'PROFILE']);
  const prof = items.find((i) => s(i['sk']) === 'PROFILE')!;
  expect.soft([s(prof['person_id']), s(prof['employee_id']), s(prof['status']), s(prof['start_date']), s(prof['origin']), s(prof['tenant_id'])], 'the same id as the employees row, NEW, the confirmed date, origin offer, company A')
    .toEqual([eid, eid, 'NEW', ids['startDate'], 'offer', tenant]);
  const link = itemsUnder(`TENANT#${tenant}#OFFER#${ids['offer']}`);
  expect.soft(link.map((i) => [s(i['sk']), s(i['person_id'])]), 'one OFFER link to that person').toEqual([['PERSON', eid]]);
  expect.soft(itemsUnder(`TENANT#${tenantB}#PERSON#${eid}`), 'nothing under company B\'s key for that id').toEqual([]);
  expect.soft(itemsUnder(`TENANT#${tenantB}#OFFER#${ids['offer']}`), 'no link under company B').toEqual([]);
  // (e) The employees row and the candidate are as REC-06 makes them.
  const emp = aws('dynamodb', 'get-item', '--table-name', 'employees', '--key', JSON.stringify({ employee_id: { S: eid } })).out?.Item ?? {};
  expect.soft([s(emp['tenant_id']), s(emp['email']), s(emp['stage']), s(emp['planned_start_date'])], 'the employees row: company A, the robot address, INVITED, the confirmed date').toEqual([tenant, ids['email'], 'INVITED', ids['startDate']]);
  const cand = (await (await call2(hr, 'GET', `/v1/candidates/${ids['candidate']}`)).json()) as any;
  expect.soft(cand.stage, 'the candidate reads HIRED').toBe('HIRED');
  // (b) A repeat: the same answer, still one person, one link.
  const again = await call2(hr, 'POST', `/v1/offers/${ids['offer']}/answer`, { answer: 'ACCEPTED', signed_key: key, confirmed_start_date: ids['startDate'] });
  expect.soft([again.status(), ((await again.json()) as any).employee_id], 'a second call: 200 with the same employee').toEqual([200, eid]);
  expect.soft(itemsUnder(`TENANT#${tenant}#PERSON#${eid}`).length, 'still three items under the person').toBe(3);
  expect.soft(itemsUnder(`TENANT#${tenant}#OFFER#${ids['offer']}`).length, 'still one link').toBe(1);
  // (c) The stream's person.created in the audit log, with no value in it.
  const find = () => ((aws('dynamodb', 'scan', '--table-name', 'onboarding-events', '--filter-expression', '#s = :src AND contains(#d, :id)', '--expression-attribute-names', JSON.stringify({ '#s': 'source', '#d': 'detail' }), '--expression-attribute-values', JSON.stringify({ ':src': { S: 'naleko.people' }, ':id': { S: eid } })).out?.Items ?? []) as any[]);
  let rows: any[] = [];
  for (let i = 0; i < 30 && !rows.some((r) => r.detailType?.S === 'person.created'); i++) { rows = find(); if (!rows.some((r) => r.detailType?.S === 'person.created')) await new Promise((r) => setTimeout(r, 10_000)); }
  expect.soft(rows.map((r) => r.detailType?.S), 'the audit log holds person.created for the employee').toEqual(expect.arrayContaining(['person.created']));
  const detail = JSON.stringify(rows.map((r) => r.detail?.S));
  expect.soft([...new Set(rows.filter((r) => r.detailType?.S === 'person.created').map((r) => { try { return JSON.parse(r.detail?.S ?? '')?.origin; } catch { return undefined; } }))], 'with origin offer').toEqual(['offer']);
  for (const v of [ids['email']!, 'Nh367', 'Seed-Hire']) expect.soft(detail, `no value in the event (${v})`).not.toContain(v);
});
