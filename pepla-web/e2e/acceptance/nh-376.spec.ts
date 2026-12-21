import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { load as yamlLoad } from 'js-yaml';
import { blocks, stripComments, tfFiles } from './support/infra-harness';
import { ON_DEV, expect, test } from './support/fixtures';
import { forgetSignIn } from './support/sign-in-again';
import { runPinsCheck } from './support/nh-413/pins-check';
import {
  A, B, F, CORE, EMPLOYEES, FAILED, HR_A, HR_B, ITEMS, NOTICE, NOT_FOUND, NOW, OWNER_A, PAUSED, POOL, REASONS, REFUSED, REHIRE, REPO, ROUTES, TENANTS, TODAY, WITHDRAW,
  active, after, awsCalls, caseRow, changeJob, cognitoCalls, cognitoWrites, daily, dynamo, emp, itemOf, itemsOf, job, left, leftEvent, leaving, logLines, logObjects, member, nextDay,
  pay, pid, pk, profile, read, reveal, row, rowsOf, signIn, streamEvents, tableReads, tableWrites, transactions, user, userAfter, words, world,
  type Caller, type P, type Row, type Run, type World,
} from './support/nh-376/world';

/**
 * NH-376 (ER-12) step A, lock nh-376: leaving and rehire, server half. Spec: onboarding-cards/specs/NH-376.md step A, AC-A1 to AC-A16 (spec
 * check passed after round 2). Contract the tests pin beyond the spec's words: cards/nh-376.md (T-376A.x).
 *
 * AC-A1 to AC-A14 run the real code (lambda/personLeaving, lambda/personLeftSignIn, and with them lambda/peopleDaily, personGet,
 * revealPersonField and personChangeJob) once per call in a fresh Node process against a fake AWS (support/nh-376/world.ts). AC-A11 and
 * AC-A15 also read the Terraform, OpenAPI, the walk rows and the declaration, and run the pins and permission checks on the pull request that
 * brings the card in. Nothing reaches AWS or any AI. They run once, at 1280, before merge. AC-A16 is the one dev test (the new routes, the new
 * role and the encrypted table on the real API, and company B), once per dev run at desktop.
 *
 * Expected on today's develop: every test fails (nothing records notice, nothing switches a leaver's sign-in off).
 */
const once = (): void => test.skip(test.info().project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at 1280, before merge: it runs handlers or reads files.');
const T = (n = 3) => test.setTimeout(n * 60_000);
const TOO_FAR = { error: 'TOO_FAR' };
const NEEDS_OWNER = { error: 'NEEDS_OWNER' };
const OWN = { error: 'OWN_RECORD' };
const CHANGED = { error: 'CHANGED' };
const bad = (field: string) => ({ error: 'BAD_VALUE', field });
const UNKNOWN = { error: 'Unknown field' };
const HR_NAME = 'Naledi Hrperson';
const MGR = pid(900);
const MGR_P: P = { id: MGR, first: 'Pieter', last: 'Manager', sub: 'sub-n376-mgr' };

/** A record notice body. */
const notice = (o: Record<string, unknown> = {}) => ({ expected_version: 7, reason: 'RESIGNATION', last_day: '2027-01-31', ...o });
/** A rehire body. */
const rehire = (o: Record<string, unknown> = {}, j: Record<string, unknown> = {}) => ({ expected_version: 7, start_date: '2027-01-04', same_person: true, job: { job_title: 'Head Baker', ...j }, ...o });
/** An On notice person: last day 2027-01-31, Resignation, the EMP's due key on 2027-02-01. */
const onNotice = (p: P, last = '2027-01-31', reason = 'RESIGNATION'): Row[] => [
  profile({ ...p, status: 'ON_NOTICE' }), emp(p, p.start ?? '2025-03-01', { end: last, reason, due: nextDay(last) }), job(p, p.start ?? '2025-03-01'),
];
/** The usual world around one person: their sign-in in the pool with one Member row of A (unless `o` says otherwise). */
function oneWorld(people: Row[], p: P, o: { groups?: string[]; members?: Row[]; users?: ReturnType<typeof user>[]; cases?: Row[] } = {}): World {
  const sub = p.sub === undefined ? `sub-n376-${p.id.slice(-3)}` : p.sub;
  const email = `${(p.first ?? 'Ayanda').toLowerCase()}.${p.id.slice(-3)}@sunbird-test.example`;
  return world(people, {
    members: o.members ?? (sub ? [member(sub, p.tenant ?? A)] : []),
    users: o.users ?? (sub ? [user(sub, email, o.groups ?? ['employee'])] : []),
    cases: o.cases,
  });
}
/** Nothing written anywhere: no table write, no pool write, the tables as they were. */
function nothingWritten(what: string, r: Run) {
  expect.soft(tableWrites(r).map((c) => `${c.op} ${c.input?.TableName ?? ''}`), `${what}: no table write`).toEqual([]);
  expect.soft(cognitoWrites(r).map((c) => c.op), `${what}: no pool write`).toEqual([]);
  expect.soft(JSON.stringify(rowsOf(r)), `${what}: the people table is as it was`).toBe(JSON.stringify(rowsOf(r.before)));
}
/** A version or condition refusal (409 CHANGED): the guarded transaction may be tried and cancelled, but nothing is saved. */
function nothingSaved(what: string, r: Run) {
  expect.soft(tableWrites(r).map((c) => c.op).filter((op) => op !== 'TransactWriteItems'), `${what}: no write outside the guarded transaction`).toEqual([]);
  expect.soft(cognitoWrites(r).map((c) => c.op), `${what}: no pool write`).toEqual([]);
  expect.soft(JSON.stringify(rowsOf(r)), `${what}: the people table is as it was`).toBe(JSON.stringify(rowsOf(r.before)));
}
const answer = (r: Run) => [r.status, r.body];
/** personLeaving never writes to the pool (across the suite): it may only read a sign-in and its groups. */
function call(route: string, id: string, body: unknown, w: World, caller: Caller | null = HR_A, o: Parameters<typeof leaving>[5] = {}): Run {
  const r = leaving(route, id, body, w, caller, o);
  expect.soft(cognitoCalls(r).filter((c) => !/^(AdminGetUser|AdminListGroupsForUser)$/.test(String(c.op))).map((c) => c.op), `${route}: personLeaving only reads the pool`).toEqual([]);
  expect.soft(r.error ? `${r.error.name}: ${r.error.message.slice(0, 300)}` : '', `${route}: the handler answers (it does not throw)`).toBe('');
  return r;
}
const hist = (r: Run, id: string) => itemsOf(r, id, 'HIST').filter((h) => !itemsOf(r.before as any, id, 'HIST').some((o) => o['sk'] === h['sk']));
const histOf = (lines: Record<string, any>[]) => lines.map((h) => ({ field: h['field'], old: h['old'], new: h['new'], by: h['changed_by_name'] })).sort((a, b) => (a.field < b.field ? -1 : 1));

test.describe('NH-376 step A · leaving and rehire (server)', () => {
  // ------------------------------------------------------------------------------------------------ AC-A1
  test('AC-A1 HR only and own record: employee, manager, Administrator without HR, guest, no groups, an access token and the Agent API get 403 on all three routes with no read; HR on their own record (by user_sub, and by work_email in another letter case) gets 403 OWN_RECORD, also when the caller holds admin', () => {
    once(); T(4);
    const p: P = { id: pid(1) };
    const w = oneWorld([...active(p), ...onNotice({ id: pid(2) }), ...left({ id: pid(3) })], p);
    const base = { sub: 'sub-n376-not-hr', email: 'kagiso@sunbird-test.example' };
    const notHr: [string, Caller | null, unknown?][] = [
      ['employee', { ...base, groups: ['employee'] }], ['manager', { ...base, groups: ['manager', 'perm-recruitment'] }], ['Administrator without HR', { ...base, groups: ['admin'] }],
      ['guest', { ...base, groups: ['guest'] }], ['no groups', { ...base, groups: [] }], ['an old TalentFlow HR group only', { ...base, groups: ['naleko-talentflow-hr'] }],
      ['an HR access token', { ...HR_A, token: 'access' }], ['no caller', null], ['the Agent API', null, { lambda: { actor: 'AGENT', tenant_id: A, scopes: ['people:write'] } }],
    ];
    const bodies: Record<string, unknown> = { [NOTICE]: notice(), [WITHDRAW]: { expected_version: 7 }, [REHIRE]: rehire() };
    const ids: Record<string, string> = { [NOTICE]: pid(1), [WITHDRAW]: pid(2), [REHIRE]: pid(3) };
    for (const route of ROUTES) {
      for (const [who, caller, authorizer] of notHr) {
        const r = call(route, ids[route]!, bodies[route], w, caller, { authorizer });
        expect.soft(r.status, `${route}, ${who}: 403`).toBe(403);
        if (caller) expect.soft(r.body, `${route}, ${who}: NH-371's words`).toEqual(REFUSED);
        expect.soft(awsCalls(r).map((c) => `${c.service} ${c.op}`), `${route}, ${who}: no read and no write at all`).toEqual([]);
      }
    }
    // Own record: HR A's own PROFILE in the status each route needs, so only the own-record rule can refuse it.
    const me = (status: string, o: Partial<P> = {}): P => ({ id: pid(10), first: 'Naledi', last: 'Hrperson', ...o, status });
    const mine = (status: string, o: Partial<P> = {}): Row[] => status === 'ON_NOTICE' ? onNotice(me(status, o)) : status === 'LEFT' ? left(me(status, o)) : active(me(status, o));
    const statusFor: Record<string, string> = { [NOTICE]: 'ACTIVE', [WITHDRAW]: 'ON_NOTICE', [REHIRE]: 'LEFT' };
    for (const route of ROUTES) {
      const st = statusFor[route]!;
      const bySub = world(mine(st, { sub: HR_A.sub }), { members: [member(HR_A.sub, A)], users: [user(HR_A.sub, HR_A.email, ['hr_staff'])] });
      const r1 = call(route, pid(10), bodies[route], bySub);
      expect.soft(answer(r1), `${route}: HR on their own record (user_sub) is refused`).toEqual([403, OWN]);
      nothingWritten(`${route} own by sub`, r1);
      const byMail = world(mine(st, { sub: null, email: 'Naledi.HR@Sunbird-Test.example' }), { users: [user(HR_A.sub, HR_A.email, ['hr_staff'])] });
      const r2 = call(route, pid(10), bodies[route], byMail);
      expect.soft(answer(r2), `${route}: HR on their own record (work_email, other letter case, no user_sub) is refused`).toEqual([403, OWN]);
      nothingWritten(`${route} own by email`, r2);
      const owner = world(mine(st, { sub: OWNER_A.sub }), { members: [member(OWNER_A.sub, A)], users: [user(OWNER_A.sub, OWNER_A.email, ['hr_staff', 'admin'])] });
      const r3 = call(route, pid(10), bodies[route], owner, OWNER_A);
      expect.soft(answer(r3), `${route}: the owner (admin) on their own record is refused too (no owner exception)`).toEqual([403, OWN]);
      nothingWritten(`${route} owner's own`, r3);
    }
    // T-376A.2: an unverified token email never makes a record "own" (D-371.7's test); the caller is then just HR on someone else's record.
    const unverified = world(mine('ACTIVE', { sub: 'sub-n376-someone-else', email: HR_A.email }), { members: [member('sub-n376-someone-else', A)], users: [user('sub-n376-someone-else', HR_A.email)] });
    const r4 = call(NOTICE, pid(10), notice(), unverified, { ...HR_A, sub: 'sub-n376-hr-a-2', verified: false });
    expect.soft(r4.status, 'an unverified email matching work_email is not "own": notice is recorded').toBe(200);
  });

  // ------------------------------------------------------------------------------------------------ AC-A1a
  test('AC-A1a An Administrator\'s notice: on a person whose sign-in is in admin (or an old admin group, or found by email) HR without admin gets 403 NEEDS_OWNER with no write; HR with admin succeeds; a Cognito read error is 500 with no write; change and withdraw are not checked; no sign-in found needs no check', () => {
    once(); T(3);
    const p: P = { id: pid(20), sub: 'sub-n376-boss' };
    for (const groups of [['admin'], ['admin', 'hr_staff'], ['TalentFlowAdmin'], ['naleko-talentflow-admin']]) {
      const w = oneWorld(active(p), p, { groups });
      const r = call(NOTICE, p.id, notice(), w);
      expect.soft(answer(r), `sign-in in ${groups.join('+')}: HR without admin is refused`).toEqual([403, NEEDS_OWNER]);
      nothingWritten(`admin ${groups.join('+')}`, r);
      expect.soft(cognitoCalls(r).some((c) => c.op === 'AdminListGroupsForUser' && c.input?.Username === p.sub && c.input?.UserPoolId === POOL), 'the groups were read for the person\'s sign-in, on the pool').toBe(true);
      const ok = call(NOTICE, p.id, notice(), w, OWNER_A);
      expect.soft(ok.status, `sign-in in ${groups.join('+')}: an HR caller who holds admin records it`).toBe(200);
      expect.soft(itemOf(ok, p.id, 'PROFILE')?.['status'], 'and the person is On notice').toBe('ON_NOTICE');
    }
    // Found by email (no user_sub on the record): the same rule.
    const q: P = { id: pid(21), sub: null, first: 'Bongani' };
    const byMail = world(active(q), { users: [user('sub-n376-boss-2', 'bongani.021@sunbird-test.example', ['admin'])], members: [member('sub-n376-boss-2', A)] });
    expect.soft(answer(call(NOTICE, q.id, notice(), byMail)), 'an Administrator found by work_email: refused for HR without admin').toEqual([403, NEEDS_OWNER]);
    // Not an Administrator: fine. No sign-in at all: no check needed.
    expect.soft(call(NOTICE, p.id, notice(), oneWorld(active(p), p, { groups: ['employee', 'hr_staff', 'manager'] })).status, 'employee/hr/manager sign-in: HR records notice').toBe(200);
    expect.soft(call(NOTICE, q.id, notice(), world(active(q))).status, 'no user_sub and the email unknown to the pool: HR records notice').toBe(200);
    // A Cognito read error fails closed.
    for (const op of ['AdminListGroupsForUser', 'AdminGetUser']) {
      const w = op === 'AdminGetUser' ? { ...byMail, extra: { cognitoFail: [op] } } : { ...oneWorld(active(p), p, { groups: ['employee'] }), extra: { cognitoFail: [op] } };
      const r = call(NOTICE, op === 'AdminGetUser' ? q.id : p.id, notice(), w);
      expect.soft(answer(r), `${op} fails: 500 Something went wrong`).toEqual([500, FAILED]);
      nothingWritten(`${op} fails`, r);
    }
    // Change and withdraw on an Administrator's notice: no group check, HR without admin may do them.
    const n = oneWorld(onNotice(p), p, { groups: ['admin'] });
    const ch = call(NOTICE, p.id, notice({ last_day: '2027-02-28' }), n);
    expect.soft(ch.status, 'change notice on an Administrator: HR without admin may').toBe(200);
    const wd = call(WITHDRAW, p.id, { expected_version: 7 }, n);
    expect.soft(wd.status, 'withdraw on an Administrator: HR without admin may').toBe(200);
  });

  // ------------------------------------------------------------------------------------------------ AC-A2
  test('AC-A2 Company: company B\'s HR with a company-A id gets 404 Not found on all three routes with no write and no event; a row planted under A\'s key with B\'s company is 404 for A; a paused company gets 403 Company paused before any read; no company claim is refused', () => {
    once(); T(3);
    const a1: P = { id: pid(30) }; const a2: P = { id: pid(31) }; const a3: P = { id: pid(32) };
    const w = world([...active(a1), ...onNotice(a2), ...left(a3)], { members: [member('sub-n376-030', A)] });
    const pairs: [string, string, unknown][] = [[NOTICE, a1.id, notice()], [WITHDRAW, a2.id, { expected_version: 7 }], [REHIRE, a3.id, rehire()]];
    for (const [route, id, body] of pairs) {
      const r = call(route, id, body, w, HR_B);
      expect.soft(answer(r), `${route}: B's HR on A's person`).toEqual([404, NOT_FOUND]);
      nothingWritten(`${route} by B`, r);
      expect.soft(streamEvents(r), `${route} by B: no event`).toEqual([]);
      expect.soft(tableReads(r).every((c) => JSON.stringify(c.input).includes(`TENANT#${B}#`) || c.input?.TableName !== CORE), `${route} by B: every read of the people table is under B's key`).toBe(true);
      const paused = call(route, id, body, w, { ...HR_A, paused: true });
      expect.soft(answer(paused), `${route}: a paused company`).toEqual([403, PAUSED]);
      expect.soft(awsCalls(paused).map((c) => `${c.service} ${c.op}`), `${route} paused: no read at all`).toEqual([]);
      const noCo = call(route, id, body, w, { ...HR_A, tenant: null });
      expect.soft(noCo.status, `${route}: no company claim is refused`).toBe(403);
      expect.soft(awsCalls(noCo).length, `${route} no company: no read`).toBe(0);
    }
    // A row planted under A's key that says it is B's.
    const planted = world([profile({ id: pid(33), extra: { tenant_id: B } }), emp({ id: pid(33) }, '2025-03-01'), job({ id: pid(33) }, '2025-03-01')]);
    const r = call(NOTICE, pid(33), notice(), planted);
    expect.soft(answer(r), 'A row in A\'s partition carrying B\'s company: 404').toEqual([404, NOT_FOUND]);
    nothingWritten('planted row', r);
    // The company comes from the token only: B's HR sending A's id in a header or the path makes no difference (the path id is A's person).
    const hdr = leaving(NOTICE, a1.id, notice(), w, { ...HR_B });
    expect.soft(hdr.status, 'B\'s HR on A\'s id: still 404').toBe(404);
  });

  // ------------------------------------------------------------------------------------------------ AC-A3
  test('AC-A3 Record notice: one transaction; PROFILE On notice (list key, version + 1, origin hr, changed_by); the open EMP has end_date, leave_reason, due DUE and due_at for the day AFTER the last day; three HIST lines with changed_by_name; no retain_until; the stream makes person.updated ACTIVE to ON_NOTICE; the answer as D-376.8 with no-store', () => {
    once(); T(3);
    const p: P = { id: pid(40), first: 'Thabo', last: 'Ndlovu' };
    const w = oneWorld([...active(p), profile({ id: MGR, first: 'Pieter', last: 'Manager' })], p);
    const r = call(NOTICE, p.id, notice(), w, { ...HR_A });
    expect(answer(r), 'the answer').toEqual([200, { version: 8, status: 'ON_NOTICE', last_day: '2027-01-31', leaves_on: '2027-02-01' }]);
    expect.soft(r.headers['cache-control'], 'Cache-Control: no-store').toBe('no-store');
    expect.soft(transactions(r).length, 'one transaction').toBe(1);
    expect.soft(tableWrites(r).filter((c) => c.op !== 'TransactWriteItems').map((c) => c.op), 'no write outside it').toEqual([]);
    expect.soft(JSON.stringify(transactions(r)).includes('"Delete"'), 'never a Delete').toBe(false);
    const prof = itemOf(r, p.id, 'PROFILE')!;
    expect.soft({ status: prof['status'], list_key: prof['list_key'], version: prof['version'], origin: prof['origin'], changed_by: prof['changed_by'], changed_at: prof['changed_at'] }, 'the PROFILE')
      .toEqual({ status: 'ON_NOTICE', list_key: 'ON_NOTICE#ndlovu#thabo', version: 8, origin: 'hr', changed_by: HR_A.sub, changed_at: NOW });
    expect.soft(prof['open_employment'], 'the open employment is kept').toBe('EMP#2025-03-01');
    expect.soft('retain_until' in prof, 'no retain_until is written').toBe(false);
    const e = itemOf(r, p.id, 'EMP#2025-03-01')!;
    expect.soft({ end_date: e['end_date'], leave_reason: e['leave_reason'], due: e['due'], due_at: e['due_at'], origin: e['origin'] }, 'the open EMP')
      .toEqual({ end_date: '2027-01-31', leave_reason: 'RESIGNATION', due: 'DUE', due_at: `2027-02-01#${pk(p.id)}#EMP#2025-03-01`, origin: 'hr' });
    expect.soft(histOf(hist(r, p.id)), 'three HIST lines, each with the HR person\'s name').toEqual([
      { field: 'last_day', old: undefined, new: '2027-01-31', by: HR_NAME },
      { field: 'leave_reason', old: undefined, new: 'RESIGNATION', by: HR_NAME },
      { field: 'status', old: 'ACTIVE', new: 'ON_NOTICE', by: HR_NAME },
    ]);
    expect.soft(rowsOf(r).some((x) => 'retain_until' in x), 'no item anywhere holds retain_until').toBe(false);
    const ev = streamEvents(r).filter((x) => x.detailType.startsWith('person.'));
    expect.soft(ev.map((x) => [x.detailType, x.detail.status_from, x.detail.status_to]), 'the stream: person.updated ACTIVE to ON_NOTICE').toEqual([['person.updated', 'ACTIVE', 'ON_NOTICE']]);
    // Each of the five reasons; a last day at the end of a year moves the due date into the next year.
    for (const reason of REASONS) {
      const x = call(NOTICE, p.id, notice({ reason, last_day: '2026-12-31' }), w);
      expect.soft([x.status, itemOf(x, p.id, 'EMP#2025-03-01')?.['leave_reason'], x.body?.leaves_on], `reason ${reason}, last day 31 Dec`).toEqual([200, reason, '2027-01-01']);
      expect.soft(String(itemOf(x, p.id, 'EMP#2025-03-01')?.['due_at']).startsWith('2027-01-01#'), `${reason}: the due key is on 1 Jan 2027`).toBe(true);
    }
    // Feb 28 in a non-leap year: the day after is 1 March.
    const feb = call(NOTICE, p.id, notice({ last_day: '2027-02-28' }), w);
    expect.soft(feb.body?.leaves_on, 'last day 28 Feb 2027: leaves on 1 Mar 2027').toBe('2027-03-01');
  });

  // ------------------------------------------------------------------------------------------------ AC-A4
  test('AC-A4 Last day rules: today, 3 months back and 1 year ahead are accepted; one day older than 3 months is 403 NEEDS_OWNER (accepted for an owner); more than a year ahead 400 TOO_FAR; before the employment\'s start 400 BEFORE_START; a non-date, a bad reason, an extra or missing key, a bad expected_version are 400 with the field; none writes', () => {
    once(); T(4);
    const p: P = { id: pid(50), start: '2024-01-15' };
    const w = oneWorld(active(p), p);
    for (const [day, leaves] of [[TODAY, '2026-12-22'], ['2026-09-21', '2026-09-22'], ['2027-12-21', '2027-12-22']] as const) {
      const r = call(NOTICE, p.id, notice({ last_day: day }), w);
      expect.soft([r.status, r.body?.leaves_on], `last day ${day} is accepted`).toEqual([200, leaves]);
    }
    const old = call(NOTICE, p.id, notice({ last_day: '2026-09-20' }), w);
    expect.soft(answer(old), 'one day older than 3 months: needs the owner').toEqual([403, NEEDS_OWNER]);
    nothingWritten('too old', old);
    expect.soft(call(NOTICE, p.id, notice({ last_day: '2026-09-20' }), w, OWNER_A).status, 'the owner may').toBe(200);
    const far = call(NOTICE, p.id, notice({ last_day: '2027-12-22' }), w);
    expect.soft(answer(far), 'a year and a day ahead').toEqual([400, TOO_FAR]);
    nothingWritten('too far', far);
    const recent: P = { id: pid(51), start: '2026-11-02' };
    const wr = oneWorld(active(recent), recent);
    const before = call(NOTICE, recent.id, notice({ last_day: '2026-11-01' }), wr);
    expect.soft(answer(before), 'the day before the employment started').toEqual([400, { error: 'BEFORE_START' }]);
    nothingWritten('before start', before);
    expect.soft(call(NOTICE, recent.id, notice({ last_day: '2026-11-02' }), wr).status, 'the start day itself is a valid last day').toBe(200);
    const cases: [string, unknown, unknown][] = [
      ['31 Feb', notice({ last_day: '2027-02-31' }), bad('last_day')], ['a slash date', notice({ last_day: '31/01/2027' }), bad('last_day')], ['a number', notice({ last_day: 20270131 }), bad('last_day')],
      ['a time', notice({ last_day: '2027-01-31T00:00:00Z' }), bad('last_day')], ['no last day', { expected_version: 7, reason: 'RESIGNATION' }, bad('last_day')],
      ['the word Resignation', notice({ reason: 'Resignation' }), bad('reason')], ['OTHER', notice({ reason: 'OTHER' }), bad('reason')], ['no reason', { expected_version: 7, last_day: '2027-01-31' }, bad('reason')],
      ['an extra key', notice({ status: 'LEFT' }), UNKNOWN], ['tenant_id in the body', notice({ tenant_id: B }), UNKNOWN], ['retain_until', notice({ retain_until: '2030-01-01' }), UNKNOWN],
      ['no version', { reason: 'RESIGNATION', last_day: '2027-01-31' }, bad('expected_version')], ['version 0', notice({ expected_version: 0 }), bad('expected_version')],
      ['version as text', notice({ expected_version: '7' }), bad('expected_version')], ['version 7.5', notice({ expected_version: 7.5 }), bad('expected_version')],
      ['not JSON', '{"expected_version":7,', UNKNOWN], ['a list', [notice()], UNKNOWN],
    ];
    for (const [what, body, want] of cases) {
      const r = call(NOTICE, p.id, body, w);
      expect.soft(answer(r), what).toEqual([400, want]);
      nothingWritten(what, r);
    }
    expect.soft(answer(call(NOTICE, 'bad#id', notice(), w)), 'a path id with # is 400 BAD_ID').toEqual([400, { error: 'BAD_ID' }]);
  });

  // ------------------------------------------------------------------------------------------------ AC-A5
  test('AC-A5 Wrong status: NEW, LEFT and WITHDRAWN get 409 WRONG_STATUS with the status and no write; a stale expected_version gets 409 CHANGED with nothing written; an Active person with no open employment gets 409 NO_EMPLOYMENT', () => {
    once(); T(3);
    for (const [n, status] of [[60, 'NEW'], [61, 'LEFT'], [62, 'WITHDRAWN']] as const) {
      const p: P = { id: pid(n), status };
      const rows = status === 'LEFT' ? left(p) : [profile(p), emp(p, '2025-03-01'), job(p, '2025-03-01')];
      const r = call(NOTICE, p.id, notice(), oneWorld(rows, p));
      expect.soft(answer(r), `${status}: wrong status`).toEqual([409, { error: 'WRONG_STATUS', status }]);
      nothingWritten(status, r);
    }
    const p: P = { id: pid(63) };
    const w = oneWorld(active(p), p);
    for (const v of [6, 8]) {
      const r = call(NOTICE, p.id, notice({ expected_version: v }), w);
      expect.soft(answer(r), `expected_version ${v} (the record is at 7)`).toEqual([409, CHANGED]);
      nothingSaved(`stale ${v}`, r);
    }
    const q: P = { id: pid(64), open: null };
    const r = call(NOTICE, q.id, notice(), oneWorld(active(q), q));
    expect.soft(answer(r), 'Active with no open employment').toEqual([409, { error: 'NO_EMPLOYMENT' }]);
    nothingWritten('no employment', r);
    expect.soft(words(r), 'logged PERSON_NO_EMPLOYMENT').toContain('PERSON_NO_EMPLOYMENT');
    // The EMP already has an end date (an older notice half-written): the transaction's condition stops it.
    const z: P = { id: pid(65) };
    const zw = oneWorld([profile(z), emp(z, '2025-03-01', { end: '2027-05-31', reason: 'RETIREMENT' }), job(z, '2025-03-01')], z);
    const zr = call(NOTICE, z.id, notice(), zw);
    expect.soft(answer(zr), 'an Active person whose open EMP already has an end date: CHANGED').toEqual([409, CHANGED]);
    nothingSaved('EMP has end', zr);
  });

  // ------------------------------------------------------------------------------------------------ AC-A6
  test('AC-A6 Change notice: on an On notice person a new last day moves the EMP\'s end_date and due_at, the PROFILE version goes up and the status stays, only the changed HIST lines; the same values are 400 NOTHING_CHANGED; the daily job then waits for the new day', () => {
    once(); T(3);
    const p: P = { id: pid(70), first: 'Lindiwe', last: 'Mokoena' };
    const w = oneWorld(onNotice(p), p);
    const r = call(NOTICE, p.id, notice({ last_day: '2027-02-28' }), w);
    expect(answer(r), 'the answer').toEqual([200, { version: 8, status: 'ON_NOTICE', last_day: '2027-02-28', leaves_on: '2027-03-01' }]);
    const e = itemOf(r, p.id, 'EMP#2025-03-01')!;
    expect.soft({ end_date: e['end_date'], leave_reason: e['leave_reason'], due: e['due'], due_at: e['due_at'] }, 'the EMP moves').toEqual({ end_date: '2027-02-28', leave_reason: 'RESIGNATION', due: 'DUE', due_at: `2027-03-01#${pk(p.id)}#EMP#2025-03-01` });
    const prof = itemOf(r, p.id, 'PROFILE')!;
    expect.soft([prof['status'], prof['version'], prof['list_key']], 'status stays, version + 1').toEqual(['ON_NOTICE', 8, 'ON_NOTICE#mokoena#lindiwe']);
    expect.soft(histOf(hist(r, p.id)), 'only the last day line').toEqual([{ field: 'last_day', old: '2027-01-31', new: '2027-02-28', by: HR_NAME }]);
    expect.soft(transactions(r).length, 'one transaction').toBe(1);
    const why = call(NOTICE, p.id, notice({ reason: 'CONTRACT_END' }), w);
    expect.soft(histOf(hist(why, p.id)), 'a new reason only: one line').toEqual([{ field: 'leave_reason', old: 'RESIGNATION', new: 'CONTRACT_END', by: HR_NAME }]);
    expect.soft(itemOf(why, p.id, 'EMP#2025-03-01')?.['due_at'], 'the due key stays when the day stays').toBe(`2027-02-01#${pk(p.id)}#EMP#2025-03-01`);
    const both = call(NOTICE, p.id, notice({ reason: 'DISMISSAL', last_day: '2027-01-15' }), w);
    expect.soft(histOf(hist(both, p.id)).map((h) => h.field), 'both: two lines').toEqual(['last_day', 'leave_reason']);
    const same = call(NOTICE, p.id, notice(), w);
    expect.soft(answer(same), 'the same values').toEqual([400, { error: 'NOTHING_CHANGED' }]);
    nothingWritten('same values', same);
    expect.soft(answer(call(NOTICE, p.id, notice({ expected_version: 6, last_day: '2027-02-28' }), w)), 'stale version on a change').toEqual([409, CHANGED]);
    expect.soft(streamEvents(r).filter((x) => x.detailType === 'person.left'), 'no person.left from a change').toEqual([]);
    // The daily job on the old day keeps the person On notice; on the day after the new last day they leave.
    const d1 = daily(after(r), '2027-02-01');
    expect.soft(itemOf(d1, p.id, 'PROFILE')?.['status'], 'the daily job on the old due day: still On notice').toBe('ON_NOTICE');
    const d2 = daily(after(r), '2027-03-01');
    expect.soft(itemOf(d2, p.id, 'PROFILE')?.['status'], 'the daily job on the day after the new last day: Left').toBe('LEFT');
  });

  // ------------------------------------------------------------------------------------------------ AC-A7
  test('AC-A7 Withdraw: On notice back to Active; the EMP has no end_date, leave_reason, due or due_at; HIST status line; the stream makes person.updated ON_NOTICE to ACTIVE; on an Active (or Left) person 409 WRONG_STATUS; a body other than {expected_version} is refused; a stale version or a lost race is 409 CHANGED', () => {
    once(); T(3);
    const p: P = { id: pid(80), first: 'Sizwe', last: 'Khumalo' };
    const w = oneWorld(onNotice(p), p);
    const r = call(WITHDRAW, p.id, { expected_version: 7 }, w);
    expect(answer(r), 'the answer').toEqual([200, { version: 8, status: 'ACTIVE' }]);
    expect.soft(r.headers['cache-control'], 'no-store').toBe('no-store');
    const e = itemOf(r, p.id, 'EMP#2025-03-01')!;
    expect.soft(['end_date', 'leave_reason', 'due', 'due_at'].filter((k) => k in e), 'the EMP is open again, with no due key').toEqual([]);
    const prof = itemOf(r, p.id, 'PROFILE')!;
    expect.soft([prof['status'], prof['version'], prof['list_key'], prof['open_employment']], 'the PROFILE').toEqual(['ACTIVE', 8, 'ACTIVE#khumalo#sizwe', 'EMP#2025-03-01']);
    const lines = histOf(hist(r, p.id));
    expect.soft(lines.find((h) => h.field === 'status'), 'the status line').toEqual({ field: 'status', old: 'ON_NOTICE', new: 'ACTIVE', by: HR_NAME });
    expect.soft(lines.every((h) => ['status', 'last_day'].includes(h.field)), 'only status (and last day) lines').toBe(true);
    expect.soft(transactions(r).length, 'one transaction').toBe(1);
    expect.soft(streamEvents(r).filter((x) => x.detailType.startsWith('person.')).map((x) => [x.detailType, x.detail.status_from, x.detail.status_to]), 'the stream').toEqual([['person.updated', 'ON_NOTICE', 'ACTIVE']]);
    for (const [status, rows] of [['ACTIVE', active({ id: pid(81) })], ['LEFT', left({ id: pid(81) })]] as const) {
      const x = call(WITHDRAW, pid(81), { expected_version: 7 }, oneWorld(rows as Row[], { id: pid(81) }));
      expect.soft(answer(x), `withdraw on ${status}`).toEqual([409, { error: 'WRONG_STATUS', status }]);
      nothingWritten(`withdraw ${status}`, x);
    }
    for (const [what, body, want] of [['an extra key', { expected_version: 7, last_day: '2027-01-31' }, UNKNOWN], ['{}', {}, bad('expected_version')], ['version as text', { expected_version: '7' }, bad('expected_version')]] as const) {
      const x = call(WITHDRAW, p.id, body, w);
      expect.soft(answer(x), `withdraw, ${what}`).toEqual([400, want]);
      nothingWritten(`withdraw ${what}`, x);
    }
    const stale = call(WITHDRAW, p.id, { expected_version: 6 }, w);
    expect.soft(answer(stale), 'stale version').toEqual([409, CHANGED]);
    nothingSaved('withdraw stale', stale);
    // The daily job moved the person on between the read and the write: the transaction is cancelled.
    const race = call(WITHDRAW, p.id, { expected_version: 7 }, { ...w, extra: { failTransactItem: { index: 0 } } });
    expect.soft(answer(race), 'a lost race').toEqual([409, CHANGED]);
  });

  // ------------------------------------------------------------------------------------------------ AC-A8
  test('AC-A8 With the daily job (unchanged): after notice with last day D the job on D leaves the person On notice and on D + 1 moves them to Left with person.left; a back-dated last day moves them at the next run; after a withdraw the job on D + 1 reads no key for them', () => {
    once(); T(3);
    const p: P = { id: pid(90) };
    const w = oneWorld(active(p), p);
    const r = call(NOTICE, p.id, notice(), w);
    expect(r.status, 'notice recorded').toBe(200);
    const onD = daily(after(r), '2027-01-31');
    expect.soft(itemOf(onD, p.id, 'PROFILE')?.['status'], 'on the last day: still On notice (they work their last day)').toBe('ON_NOTICE');
    expect.soft(streamEvents(onD).map((x) => x.detailType), 'no event on the last day').toEqual([]);
    const next = daily(after(r), '2027-02-01');
    expect.soft(itemOf(next, p.id, 'PROFILE')?.['status'], 'the day after: Left').toBe('LEFT');
    const ev = streamEvents(next).filter((x) => x.detailType === 'person.left');
    expect.soft(ev.map((x) => [x.detail.tenant_id, x.detail.person_id, x.detail.status_from]), 'person.left').toEqual([[A, p.id, 'ON_NOTICE']]);
    // Back-dated: recorded today for a last day two weeks ago.
    const back = call(NOTICE, p.id, notice({ last_day: '2026-12-07' }), w);
    expect.soft(String(itemOf(back, p.id, 'EMP#2025-03-01')?.['due_at']).slice(0, 10), 'back-dated: the due key is the day after the last day').toBe('2026-12-08');
    const tonight = daily(after(back), nextDay(TODAY));
    expect.soft(itemOf(tonight, p.id, 'PROFILE')?.['status'], 'back-dated: Left at the next nightly run').toBe('LEFT');
    // Withdrawn: the job finds nothing of theirs.
    const wd = call(WITHDRAW, p.id, { expected_version: 8 }, after(r));
    expect(wd.status, 'withdrawn').toBe(200);
    const quiet = daily(after(wd), '2027-02-01');
    expect.soft(itemOf(quiet, p.id, 'PROFILE')?.['status'], 'after a withdraw: Active the day after').toBe('ACTIVE');
    const done = logObjects(quiet).find((l) => l['message'] === 'PEOPLE_DAILY_DONE');
    expect.soft([done?.['read'], done?.['waiting_last_day']], 'the job read no key for them (none left behind)').toEqual([0, 0]);
  });

  // ------------------------------------------------------------------------------------------------ AC-A9
  test('AC-A9 Sign-in off: person.left for a Left person whose user_sub has exactly one Member row, of that company: one AdminDisableUser and one AdminUserGlobalSignOut with that sub on the Naleko pool, log LEFT_SIGNIN_OFF with ids only; a second run succeeds too; no Member row, no pending move row and the fallback company equal to theirs: switched off too', () => {
    once(); T(3);
    const p: P = { id: pid(100), sub: 'sub-n376-leaver' };
    const w = oneWorld(left(p), p);
    const r = signIn(leftEvent(A, p.id), w);
    expect(r.error, 'the handler does not throw').toBeUndefined();
    expect.soft(cognitoWrites(r).map((c) => [c.op, c.input?.Username, c.input?.UserPoolId]), 'exactly the two calls, in order, with the sub on the pool')
      .toEqual([['AdminDisableUser', p.sub, POOL], ['AdminUserGlobalSignOut', p.sub, POOL]]);
    expect.soft(userAfter(r, p.sub!)?.enabled, 'the sign-in is off').toBe(false);
    expect.soft(userAfter(r, p.sub!)?.groups, 'its groups are kept').toEqual(['employee']);
    expect.soft(words(r), 'logged LEFT_SIGNIN_OFF').toEqual(['LEFT_SIGNIN_OFF']);
    const off = logObjects(r).find((l) => l['message'] === 'LEFT_SIGNIN_OFF')!;
    expect.soft([off['tenant_id'], off['person_id']], 'with the ids').toEqual([A, p.id]);
    expect.soft(tableWrites(r).map((c) => c.op), 'no table write').toEqual([]);
    const again = signIn(leftEvent(A, p.id), after(r));
    expect.soft(again.error, 'a second run (already disabled) succeeds').toBeUndefined();
    expect.soft(words(again), 'and logs LEFT_SIGNIN_OFF again').toEqual(['LEFT_SIGNIN_OFF']);
    // No Member row, no pending move row, the fallback company is theirs (the prod founding company's people).
    const q: P = { id: pid(101), sub: 'sub-n376-founding' };
    const wf = oneWorld(left(q), q, { members: [] });
    const fb = signIn(leftEvent(A, q.id), wf, { SIGN_IN_FALLBACK_TENANT_ID: A });
    expect.soft(cognitoWrites(fb).map((c) => [c.op, c.input?.Username]), 'no Member row, fallback = this company: switched off').toEqual([['AdminDisableUser', q.sub], ['AdminUserGlobalSignOut', q.sub]]);
    expect.soft(words(fb), 'LEFT_SIGNIN_OFF').toEqual(['LEFT_SIGNIN_OFF']);
  });

  // ------------------------------------------------------------------------------------------------ AC-A10
  test('AC-A10 Sign-in not touched: status no longer Left, another company\'s PROFILE, no record, no sign-in, only another company\'s Member row, Member rows of two companies, no Member row with another fallback or a pending move row, found by email but linked to another person, a bad event: no Cognito write and one log word each; found by email with the Member row check passing: switched off by the sub', () => {
    once(); T(4);
    const quiet = (what: string, r: Run, word: string) => {
      expect.soft(r.error, `${what}: no throw (no retry)`).toBeUndefined();
      expect.soft(cognitoWrites(r).map((c) => c.op), `${what}: no Cognito write`).toEqual([]);
      expect.soft(tableWrites(r).map((c) => c.op), `${what}: no table write`).toEqual([]);
      expect.soft(words(r), `${what}: one log word`).toEqual([word]);
    };
    const p: P = { id: pid(110), sub: 'sub-n376-110' };
    const withLeft = (rows: Row[], o: Parameters<typeof oneWorld>[2] = {}) => oneWorld(rows, p, o);
    // 1. Rehired (or withdrawn) in between: not Left any more.
    for (const status of ['NEW', 'ACTIVE', 'ON_NOTICE']) quiet(`status ${status}`, signIn(leftEvent(A, p.id), withLeft([profile({ ...p, status })])), 'LEFT_SIGNIN_SKIPPED');
    // 2. Another company's PROFILE at that key; no record at all.
    quiet('the row at the key says company B', signIn(leftEvent(A, p.id), withLeft([profile({ ...p, status: 'LEFT', extra: { tenant_id: B } })])), 'LEFT_SIGNIN_SKIPPED');
    quiet('no record', signIn(leftEvent(A, pid(119)), withLeft(left(p))), 'LEFT_SIGNIN_SKIPPED');
    quiet('company B\'s event for A\'s person id', signIn(leftEvent(B, p.id), withLeft(left(p))), 'LEFT_SIGNIN_SKIPPED');
    // 3. No sign-in.
    const n: P = { id: pid(111), sub: null, first: 'Musa' };
    quiet('no user_sub, email unknown to the pool', signIn(leftEvent(A, n.id), world(left(n), { users: [user('sub-n376-other', 'someone.else@sunbird-test.example')] })), 'LEFT_SIGNIN_NONE');
    quiet('no user_sub and no work_email', signIn(leftEvent(A, pid(112)), world(left({ id: pid(112), sub: null, email: null }))), 'LEFT_SIGNIN_NONE');
    // 4. The company check.
    quiet('the only Member row is company B\'s', signIn(leftEvent(A, p.id), withLeft(left(p), { members: [member(p.sub!, B)] })), 'LEFT_SIGNIN_OTHER_COMPANY');
    quiet('Member rows of A and B', signIn(leftEvent(A, p.id), withLeft(left(p), { members: [member(p.sub!, A), member(p.sub!, B)] })), 'LEFT_SIGNIN_SHARED');
    quiet('no Member row, the fallback is another company', signIn(leftEvent(A, p.id), withLeft(left(p), { members: [] }), { SIGN_IN_FALLBACK_TENANT_ID: F }), 'LEFT_SIGNIN_NO_MEMBER');
    quiet('no Member row, no fallback set', signIn(leftEvent(A, p.id), withLeft(left(p), { members: [] }), { SIGN_IN_FALLBACK_TENANT_ID: undefined }), 'LEFT_SIGNIN_NO_MEMBER');
    const pending = row({ pk: `MIGRATE#ayanda.110@sunbird-test.example`, sk: `TENANT#${B}`, legacy_user_id: 'old-110', expires_at: 1893456000 });
    quiet('no Member row, fallback is theirs but a pending move row exists', signIn(leftEvent(A, p.id), withLeft(left(p), { members: [pending] }), { SIGN_IN_FALLBACK_TENANT_ID: A }), 'LEFT_SIGNIN_NO_MEMBER');
    // The pool keeps the case the address was typed in; the move row's key is lower case (as tenantPreToken and cognitoPostAuth read it).
    const upper = withLeft(left(p), { members: [pending], users: [user(p.sub!, 'Ayanda.110@Sunbird-Test.example')] });
    const mixed = signIn(leftEvent(A, p.id), upper, { SIGN_IN_FALLBACK_TENANT_ID: A });
    quiet('pending move row, the pool holds the email with capitals', mixed, 'LEFT_SIGNIN_NO_MEMBER');
    // 5. Found by email only, but the sign-in is linked to another person of the company (HR typed a colleague's address).
    const e: P = { id: pid(113), sub: null, first: 'Zodwa' };
    const colleague: P = { id: pid(114), sub: 'sub-n376-colleague', first: 'Precious' };
    const conflict = world([...left(e), ...active(colleague)], { members: [member(colleague.sub!, A)], users: [user(colleague.sub!, 'zodwa.113@sunbird-test.example')] });
    quiet('found by email, by_signin names another person', signIn(leftEvent(A, e.id), conflict), 'LEFT_SIGNIN_CONFLICT');
    // 6. Bad events.
    for (const [what, ev] of [
      ['a bad company id', leftEvent('TEN_x', p.id)], ['a person id with #', leftEvent(A, 'x#y')], ['no detail', { ...leftEvent(A, p.id), detail: undefined }],
      ['another detail-type', { ...leftEvent(A, p.id), 'detail-type': 'person.updated' }], ['an empty person id', leftEvent(A, '')],
    ] as const) {
      const r = signIn(ev, withLeft(left(p)));
      quiet(what, r, 'LEFT_SIGNIN_BAD_EVENT');
      expect.soft(awsCalls(r).length, `${what}: not even a read`).toBe(0);
    }
    // 7. Found by email (no user_sub), Member row of A only: switched off, by the sub AdminGetUser gave (never the email).
    const m: P = { id: pid(115), sub: null, first: 'Nandi' };
    const byMail = world(left(m), { members: [member('sub-n376-nandi', A)], users: [user('sub-n376-nandi', 'nandi.115@sunbird-test.example')] });
    const ok = signIn(leftEvent(A, m.id), byMail);
    expect.soft(cognitoWrites(ok).map((c) => [c.op, c.input?.Username]), 'found by email: switched off by the sub').toEqual([['AdminDisableUser', 'sub-n376-nandi'], ['AdminUserGlobalSignOut', 'sub-n376-nandi']]);
    expect.soft(words(ok), 'LEFT_SIGNIN_OFF').toEqual(['LEFT_SIGNIN_OFF']);
  });

  // ------------------------------------------------------------------------------------------------ AC-A11
  test('AC-A11 Errors retry: a Cognito error other than "already disabled" makes the handler throw; Terraform: the rule is exactly source naleko.people and detail-type person.left on the onboarding bus, its target has retries and a dead-letter queue, the function has an on_failure SQS destination, alarms on that queue and on the function\'s Errors, and a metric filter alarm on the four left-on words', () => {
    once(); T(3);
    const p: P = { id: pid(120), sub: 'sub-n376-120' };
    const w = oneWorld(left(p), p);
    for (const op of ['AdminDisableUser', 'AdminUserGlobalSignOut']) {
      for (const name of ['TooManyRequestsException', 'InternalErrorException']) {
        const r = signIn(leftEvent(A, p.id), { ...w, extra: { cognitoFailOnce: { op, name } } });
        expect.soft(r.error?.name, `${op} refused with ${name}: the handler throws so Lambda retries`).toBe(name);
        expect.soft(words(r).includes('LEFT_SIGNIN_OFF'), `${op} refused: not logged as off`).toBe(false);
      }
    }
    const readFail = signIn(leftEvent(A, p.id), { ...w, extra: { fail: { service: 'dynamodb', ops: ['GetItem'], message: 'throttled' } } });
    expect.soft(readFail.error?.message, 'a table read error throws too').toBeTruthy();
    const disabled = signIn(leftEvent(A, p.id), { ...w, users: [{ ...user(p.sub!, 'x@sunbird-test.example'), enabled: false }] });
    expect.soft([disabled.error, words(disabled)], 'already disabled: fine').toEqual([undefined, ['LEFT_SIGNIN_OFF']]);
    // Terraform.
    const all = blocks(tfFiles(), 'resource');
    const fn = all.find((b) => b.labels[0] === 'aws_lambda_function' && /function_name\s*=\s*"personLeftSignIn"/.test(b.body));
    expect(fn, 'a function named personLeftSignIn').toBeTruthy();
    const ref = `aws_lambda_function.${fn!.labels[1]}`;
    const targets = all.filter((b) => b.labels[0] === 'aws_cloudwatch_event_target' && b.body.includes(`${ref}.arn`));
    expect(targets.length, 'one EventBridge target for it').toBe(1);
    const tb = stripComments(targets[0]!.body);
    const ruleLabel = /rule\s*=\s*aws_cloudwatch_event_rule\.([\w-]+)\.name/.exec(tb)?.[1] ?? '';
    const rule = all.find((b) => b.labels[0] === 'aws_cloudwatch_event_rule' && b.labels[1] === ruleLabel);
    expect(rule, 'its rule').toBeTruthy();
    const rb = stripComments(rule!.body);
    expect.soft(/event_bus_name\s*=\s*aws_cloudwatch_event_bus\.naleko_onboarding\.name/.test(rb) && /event_bus_name\s*=\s*aws_cloudwatch_event_bus\.naleko_onboarding\.name/.test(tb), 'rule and target on the onboarding bus').toBe(true);
    const pattern = /event_pattern\s*=\s*jsonencode\(\{([\s\S]*?)\}\)/.exec(rb)?.[1] ?? '';
    const pat = Object.fromEntries([...pattern.matchAll(/"?([\w-]+)"?\s*=\s*\[([^\]]*)\]/g)].map((m) => [m[1], m[2]!.split(',').map((x) => x.trim().replace(/^"|"$/g, '')).filter(Boolean)]));
    expect.soft(pat, 'the pattern is exactly source naleko.people and detail-type person.left').toEqual({ source: ['naleko.people'], 'detail-type': ['person.left'] });
    expect.soft(/state\s*=\s*"DISABLED"/.test(rb), 'the rule is not disabled').toBe(false);
    expect.soft(/retry_policy\s*\{[\s\S]*?maximum_retry_attempts\s*=\s*\d+/.test(tb), 'the target has a retry policy').toBe(true);
    const dlq = /dead_letter_config\s*\{\s*arn\s*=\s*aws_sqs_queue\.([\w-]+)\.arn/.exec(tb)?.[1];
    expect.soft(dlq && all.some((b) => b.labels[0] === 'aws_sqs_queue' && b.labels[1] === dlq), 'the target has a dead-letter queue').toBeTruthy();
    const perm = all.filter((b) => b.labels[0] === 'aws_lambda_permission' && b.body.includes(`${ref}.function_name`));
    expect.soft(perm.length === 1 && /principal\s*=\s*"events\.amazonaws\.com"/.test(perm[0]!.body) && perm[0]!.body.includes(`aws_cloudwatch_event_rule.${ruleLabel}.arn`), 'one invoke permission for events, from that rule only').toBe(true);
    const invoke = all.filter((b) => b.labels[0] === 'aws_lambda_function_event_invoke_config' && b.body.includes(ref));
    expect(invoke.length, 'one event invoke config for the function').toBe(1);
    const failQ = /on_failure\s*\{\s*destination\s*=\s*aws_sqs_queue\.([\w-]+)\.arn/.exec(stripComments(invoke[0]!.body))?.[1] ?? '';
    expect.soft(failQ && all.some((b) => b.labels[0] === 'aws_sqs_queue' && b.labels[1] === failQ), 'its on_failure destination is an SQS queue').toBeTruthy();
    const retries = /maximum_retry_attempts\s*=\s*(\d+)/.exec(stripComments(invoke[0]!.body))?.[1];
    expect.soft(retries === undefined || retries === '2', `Lambda keeps its two retries before the failure queue (M-1): maximum_retry_attempts ${retries ?? 'not set'}`).toBe(true);
    const alarms = all.filter((b) => b.labels[0] === 'aws_cloudwatch_metric_alarm').map((b) => stripComments(b.body));
    expect.soft(alarms.some((a) => /namespace\s*=\s*"AWS\/SQS"/.test(a) && a.includes(`aws_sqs_queue.${failQ}.name`) && /threshold\s*=\s*0\b/.test(a) && /module\.alarms\[\*\]\.sns_topic_arn/.test(a)), 'an alarm when the failure queue holds a message').toBe(true);
    expect.soft(alarms.some((a) => /metric_name\s*=\s*"Errors"/.test(a) && a.includes(`${ref}.function_name`) && /module\.alarms\[\*\]\.sns_topic_arn/.test(a)), 'an alarm on the function\'s Errors').toBe(true);
    const filters = all.filter((b) => b.labels[0] === 'aws_cloudwatch_log_metric_filter' && /log_group_name\s*=\s*"\/aws\/lambda\/personLeftSignIn"/.test(b.body)).map((b) => stripComments(b.body));
    const LEFT_ON = ['LEFT_SIGNIN_SHARED', 'LEFT_SIGNIN_OTHER_COMPANY', 'LEFT_SIGNIN_NO_MEMBER', 'LEFT_SIGNIN_CONFLICT'];
    const f = filters.find((x) => LEFT_ON.every((wd) => x.includes(wd)));
    expect(f, 'a metric filter on the personLeftSignIn log group that names the four left-on words').toBeTruthy();
    expect.soft(/LEFT_SIGNIN_OFF|LEFT_SIGNIN_SKIPPED|LEFT_SIGNIN_NONE/.test(f!), 'and not the quiet words').toBe(false);
    const metric = /metric_transformation\s*\{[\s\S]*?name\s*=\s*"([^"]+)"[\s\S]*?namespace\s*=\s*"([^"]+)"/.exec(f!);
    expect.soft(alarms.some((a) => metric && a.includes(`metric_name         = "${metric[1]}"`.replace(/ +/g, ' ')) || (metric && new RegExp(`metric_name\\s*=\\s*"${metric[1]}"`).test(a) && new RegExp(`namespace\\s*=\\s*"${metric[2]!.replace('/', '\\/')}"`).test(a) && /module\.alarms\[\*\]\.sns_topic_arn/.test(a))), 'an alarm on that filter\'s metric').toBe(true);
  });

  // ------------------------------------------------------------------------------------------------ AC-A12
  test('AC-A12 Rehire: a Left person gets a new employment in one transaction (PROFILE New with the new start, open employment, job copy and due key; new EMP and JOB "Rehire"; the old last line ends on the old end date, a later planned line untouched; HIST; person.updated LEFT to NEW); an old case not VERIFIED answers waiting_for_documents; every refusal of D-376.13 and D-376.14 writes nothing', () => {
    once(); T(5);
    const p: P = { id: pid(130), first: 'Lerato', last: 'Sibiya', employee_id: 'emp-old-130' };
    const mgr = active(MGR_P);
    const w = oneWorld([...left(p), ...mgr], p, { cases: [caseRow('emp-old-130', 'VERIFIED')] });
    const r = call(REHIRE, p.id, rehire({}, { department: 'Pastry', manager_id: MGR, location: 'Sandton', work_type: 'Fixed term' }), w);
    expect(answer(r), 'the answer').toEqual([200, { version: 8, status: 'NEW', start_date: '2027-01-04' }]);
    expect.soft(r.headers['cache-control'], 'no-store').toBe('no-store');
    expect.soft(transactions(r).length, 'one transaction').toBe(1);
    expect.soft(JSON.stringify(transactions(r)).includes('"Delete"'), 'never a Delete').toBe(false);
    const prof = itemOf(r, p.id, 'PROFILE')!;
    expect.soft({
      status: prof['status'], list_key: prof['list_key'], start_date: prof['start_date'], open_employment: prof['open_employment'], version: prof['version'], origin: prof['origin'], due: prof['due'], due_at: prof['due_at'],
      job_title: prof['job_title'], department: prof['department'], manager_id: prof['manager_id'], manager_name: prof['manager_name'], mgr_key: prof['mgr_key'], location: prof['location'], work_type: prof['work_type'],
    }, 'the PROFILE').toEqual({
      status: 'NEW', list_key: 'NEW#sibiya#lerato', start_date: '2027-01-04', open_employment: 'EMP#2027-01-04', version: 8, origin: 'hr', due: 'DUE', due_at: `2027-01-04#${pk(p.id)}#PROFILE`,
      job_title: 'Head Baker', department: 'Pastry', manager_id: MGR, manager_name: 'Pieter Manager', mgr_key: `TENANT#${A}#MGR#${MGR}`, location: 'Sandton', work_type: 'Fixed term',
    });
    const ne = itemOf(r, p.id, 'EMP#2027-01-04')!;
    expect.soft({ start_date: ne?.['start_date'], source: ne?.['source'], end_date: ne?.['end_date'] }, 'the new EMP').toEqual({ start_date: '2027-01-04', source: 'hr', end_date: undefined });
    expect.soft(itemOf(r, p.id, 'EMP#2025-03-01')?.['end_date'], 'the old EMP keeps its end').toBe('2026-11-30');
    const nj = itemOf(r, p.id, 'JOB#2027-01-04#1')!;
    expect.soft({ effective_from: nj?.['effective_from'], reason: nj?.['reason'], job_title: nj?.['job_title'], manager_id: nj?.['manager_id'], manager_name: nj?.['manager_name'], due: nj?.['due'] }, 'the new JOB line, reason Rehire')
      .toEqual({ effective_from: '2027-01-04', reason: 'Rehire', job_title: 'Head Baker', manager_id: MGR, manager_name: 'Pieter Manager', due: 'DUE' });
    expect.soft(itemOf(r, p.id, 'JOB#2025-03-01#1')?.['effective_to'], 'the old last job line ends on the old end date').toBe('2026-11-30');
    const lines = histOf(hist(r, p.id));
    expect.soft(lines.find((h) => h.field === 'status'), 'HIST status').toEqual({ field: 'status', old: 'LEFT', new: 'NEW', by: HR_NAME });
    expect.soft(lines.find((h) => h.field === 'start_date'), 'HIST start date').toEqual({ field: 'start_date', old: '2025-03-01', new: '2027-01-04', by: HR_NAME });
    expect.soft(lines.find((h) => h.field === 'job_title')?.new, 'HIST job title as a new value').toBe('Head Baker');
    expect.soft(lines.find((h) => h.field === 'department')?.new, 'HIST department as a new value, named exactly department (the two-stores check frees a field by this name)').toBe('Pastry');
    expect.soft(lines.find((h) => h.field === 'manager')?.new, 'HIST manager holds the name, never the id').toBe('Pieter Manager');
    expect.soft(JSON.stringify(lines).includes(MGR), 'no HIST line holds the manager id').toBe(false);
    expect.soft(streamEvents(r).filter((x) => x.detailType.startsWith('person.')).map((x) => [x.detailType, x.detail.status_from, x.detail.status_to]), 'the stream').toEqual([['person.updated', 'LEFT', 'NEW']]);
    // Job copy: what the new line lacks goes from the PROFILE, mgr_key too; the due key is today when the start is not ahead.
    const r2 = call(REHIRE, p.id, rehire({ start_date: '2026-12-01' }), w);
    const p2 = itemOf(r2, p.id, 'PROFILE')!;
    expect.soft(['department', 'location', 'work_type', 'manager_id', 'manager_name', 'mgr_key'].filter((k) => k in p2), 'only a job title: the old job copy is gone').toEqual([]);
    expect.soft(p2['due_at'], 'a start already past: due today').toBe(`${TODAY}#${pk(p.id)}#PROFILE`);
    expect.soft(itemOf(r2, p.id, 'JOB#2026-12-01#1')?.['due'], 'a line already in force has no due key').toBeUndefined();
    // The newest line on or before the old end date gets the end, not an older line and not a later planned one.
    const q: P = { id: pid(131) };
    const lw = oneWorld([profile({ ...q, status: 'LEFT' }), emp(q, '2025-03-01', { end: '2026-11-30', reason: 'RESIGNATION' }),
      job(q, '2025-03-01', { to: '2025-12-31' }), job(q, '2026-01-01', { title: 'Senior Baker' }), job(q, '2027-02-01', { title: 'Planned', due: true })], q);
    const r3 = call(REHIRE, q.id, rehire({ start_date: '2027-03-01' }), lw);
    expect(r3.status, 'rehire after a planned line').toBe(200);
    expect.soft([itemOf(r3, q.id, 'JOB#2025-03-01#1')?.['effective_to'], itemOf(r3, q.id, 'JOB#2026-01-01#1')?.['effective_to'], itemOf(r3, q.id, 'JOB#2027-02-01#1')?.['effective_to']], 'only the newest line on or before the old end is closed')
      .toEqual(['2025-12-31', '2026-11-30', undefined]);
    // Old onboarding case.
    for (const [stage, tenant, waits] of [['DOCUMENTS_PENDING', A, true], ['VERIFIED', A, false], ['DOCUMENTS_PENDING', B, false]] as const) {
      const cw = oneWorld(left(p), p, { cases: [caseRow('emp-old-130', stage, tenant)] });
      const x = call(REHIRE, p.id, rehire(), cw);
      expect.soft([x.status, x.body?.waiting_for_documents], `old case ${stage} of ${tenant === A ? 'A' : 'B'}`).toEqual([200, waits ? true : undefined]);
      if (waits) expect.soft(words(x), 'logged REHIRE_CASE_NOT_VERIFIED').toContain('REHIRE_CASE_NOT_VERIFIED');
    }
    // Refusals: nothing written.
    const refuse = (what: string, x: Run, want: unknown[]) => { expect.soft(answer(x), what).toEqual(want); nothingWritten(what, x); };
    refuse('same_person false', call(REHIRE, p.id, rehire({ same_person: false }), w), [400, bad('same_person')]);
    refuse('same_person "true"', call(REHIRE, p.id, rehire({ same_person: 'true' }), w), [400, bad('same_person')]);
    refuse('no same_person', call(REHIRE, p.id, { expected_version: 7, start_date: '2027-01-04', job: { job_title: 'Baker' } }, w), [400, bad('same_person')]);
    refuse('no job title', call(REHIRE, p.id, rehire({ job: { department: 'Kitchen' } }), w), [400, bad('job_title')]);
    refuse('a blank job title', call(REHIRE, p.id, rehire({}, { job_title: '   ' }), w), [400, bad('job_title')]);
    refuse('a salary key', call(REHIRE, p.id, rehire({ salary: { currency: 'ZAR', amounts: [{ period: 'month', value: '1' }] } }), w), [400, UNKNOWN]);
    refuse('a salary inside job', call(REHIRE, p.id, rehire({}, { salary: '1' }), w), [400, UNKNOWN]);
    refuse('start on the old end date', call(REHIRE, p.id, rehire({ start_date: '2026-11-30' }), w), [400, { error: 'START_BEFORE_LEFT' }]);
    refuse('start before the old end date', call(REHIRE, p.id, rehire({ start_date: '2026-10-01' }), w), [400, { error: 'START_BEFORE_LEFT' }]);
    refuse('start more than a year ahead', call(REHIRE, p.id, rehire({ start_date: '2027-12-22' }), w), [400, TOO_FAR]);
    refuse('a start that is not a date', call(REHIRE, p.id, rehire({ start_date: '2027-13-01' }), w), [400, bad('start_date')]);
    const longGone: P = { id: pid(132) };
    const lg = oneWorld(left(longGone, '2026-08-31'), longGone);
    refuse('start more than 3 months back', call(REHIRE, longGone.id, rehire({ start_date: '2026-09-01' }), lg), [403, NEEDS_OWNER]);
    expect.soft(call(REHIRE, longGone.id, rehire({ start_date: '2026-09-01' }), lg, OWNER_A).status, 'the owner may').toBe(200);
    const planned = oneWorld([...left(p), job(p, '2027-01-10', { title: 'Planned' })], p);
    refuse('a JOB line dated after the new start', call(REHIRE, p.id, rehire(), planned), [409, { error: 'LINE_AFTER_START', effective_from: '2027-01-10' }]);
    refuse('a JOB line on the new start', call(REHIRE, p.id, rehire({ start_date: '2027-01-10' }), planned), [409, { error: 'LINE_AFTER_START', effective_from: '2027-01-10' }]);
    const payLater = oneWorld([...left(p), pay(p, '2027-02-01')], p);
    refuse('a PAY line dated after the new start', call(REHIRE, p.id, rehire(), payLater), [409, { error: 'LINE_AFTER_START', effective_from: '2027-02-01' }]);
    const stray = oneWorld([...left(p), emp(p, '2027-01-04')], p);
    refuse('an EMP of that start date already there', call(REHIRE, p.id, rehire(), stray), [409, CHANGED]);
    for (const status of ['ACTIVE', 'ON_NOTICE', 'NEW', 'WITHDRAWN']) {
      const sw = oneWorld([profile({ ...p, status }), emp(p, '2025-03-01'), job(p, '2025-03-01')], p);
      refuse(`rehire on ${status}`, call(REHIRE, p.id, rehire(), sw), [409, { error: 'WRONG_STATUS', status }]);
    }
    { const x = call(REHIRE, p.id, rehire({ expected_version: 6 }), w); expect.soft(answer(x), 'stale version').toEqual([409, CHANGED]); nothingSaved('stale version', x); }
    refuse('a manager of company B', call(REHIRE, p.id, rehire({}, { manager_id: pid(139) }), world([...left(p), ...active({ id: pid(139), tenant: B })])), [400, { error: 'MANAGER_NOT_FOUND' }]);
    refuse('a Left manager', call(REHIRE, p.id, rehire({}, { manager_id: pid(138) }), world([...left(p), ...left({ id: pid(138) })])), [400, { error: 'MANAGER_NOT_ACTIVE' }]);
    refuse('themself as manager', call(REHIRE, p.id, rehire({}, { manager_id: p.id }), w), [400, { error: 'MANAGER_LOOP' }]);
  });

  // ------------------------------------------------------------------------------------------------ AC-A13
  test('AC-A13 After the rehire: the daily job on the start date makes the person Active; personGet shows the new employment, employments 2, the new line upcoming then current, the old lines past, salary not held; Show salary is 404 Not on the record; after Change job on the start date with replace and a salary the new figure only shows and the old last line still ends on the old end date; Change job inside the gap is 400 BEFORE_START', () => {
    once(); T(4);
    const p: P = { id: pid(140), first: 'Kabelo', last: 'Moloi' };
    const w = oneWorld(left(p), p);
    // A Left person's record shows the end and the reason (the code).
    const g0 = read(p.id, w);
    expect.soft(g0.body?.employment, 'a Left record: end and reason').toEqual({ start_date: '2025-03-01', end_date: '2026-11-30', source: 'hr', leave_reason: 'RESIGNATION' });
    expect.soft(g0.body?.employments, 'one employment').toBe(1);
    const r = call(REHIRE, p.id, rehire({ start_date: '2027-01-04' }), w);
    expect(r.status, 'rehired').toBe(200);
    const g1 = read(p.id, after(r));
    expect.soft(g1.body?.employment, 'before the start: the new employment').toEqual({ start_date: '2027-01-04', end_date: null, source: 'hr', leave_reason: null });
    expect.soft(g1.body?.employments, 'two employments').toBe(2);
    expect.soft(g1.body?.jobs?.map((j: any) => [j.effective_from, j.when, j.effective_to]), 'the new line upcoming, the old line past, ending on the old end')
      .toEqual([['2027-01-04', 'upcoming', null], ['2025-03-01', 'past', '2026-11-30']]);
    expect.soft(g1.body?.hidden?.salary, 'the old salary is not held').toEqual({ held: false, currency: null });
    const s1 = reveal(p.id, after(r));
    expect.soft(answer(s1), 'Show salary: Not on the record').toEqual([404, { error: 'Not on the record' }]);
    expect.soft(JSON.stringify(s1.body).includes('32000'), 'never the old figure').toBe(false);
    // The start date comes: the daily job makes them Active.
    const start = '2027-01-04';
    const d = daily(after(r), start);
    expect.soft(itemOf(d, p.id, 'PROFILE')?.['status'], 'the daily job on the start date: Active').toBe('ACTIVE');
    const onStart = { ...after(d), extra: { now: `${start}T08:00:00.000Z` } };
    const g2 = read(p.id, onStart);
    expect.soft(g2.body?.jobs?.map((j: any) => [j.effective_from, j.when]), 'on the start date: the new line current, the old past').toEqual([['2027-01-04', 'current'], ['2025-03-01', 'past']]);
    expect.soft(g2.body?.hidden?.salary?.held, 'still no salary held').toBe(false);
    expect.soft(reveal(p.id, onStart).status, 'Show salary still 404').toBe(404);
    // Pay on the start date with Change job (same date, replace).
    const v = itemOf(d, p.id, 'PROFILE')!['version'] as number;
    const cj = changeJob(p.id, { expected_version: v, effective_from: start, reason: 'Pay change', replace: true, salary: { currency: 'ZAR', amounts: [{ period: 'month', value: '41000.00' }] } }, onStart);
    expect(cj.status, `Change job with a salary on the start date (${JSON.stringify(cj.body)})`).toBe(200);
    expect.soft(itemOf(cj, p.id, 'JOB#2025-03-01#1')?.['effective_to'], 'the old last job line still ends on the old end date').toBe('2026-11-30');
    const g3 = read(p.id, { ...after(cj), extra: onStart.extra });
    expect.soft(g3.body?.hidden?.salary, 'salary held').toEqual({ held: true, currency: 'ZAR' });
    const s3 = reveal(p.id, { ...after(cj), extra: onStart.extra });
    expect.soft([s3.status, s3.body?.amounts], 'Show salary: the new figure only').toEqual([200, [{ period: 'month', value: '41000.00' }]]);
    // Change job inside the gap (after the old end, before the new start).
    const gap = changeJob(p.id, { expected_version: 8, effective_from: '2026-12-15', reason: 'Other', job: { department: 'Gap' } }, after(r));
    expect.soft(answer(gap), 'Change job in the gap').toEqual([400, { error: 'BEFORE_START' }]);
    expect.soft(tableWrites(gap).length, 'nothing written').toBe(0);
    // T-376A.11: a pay line left from the old employment, planned between its end and the new start, belongs to the old employment:
    // Change job on the new start (replace, with a salary) is not blocked by it (no FUTURE_LINE_EXISTS) and leaves it as it was.
    const planted = { ...after(r), tables: { ...after(r).tables, [CORE]: [...after(r).tables[CORE]!, pay(p, '2026-12-28', '3300000')] } };
    const vr = itemOf(r, p.id, 'PROFILE')!['version'] as number;
    const cjPlanned = changeJob(p.id, { expected_version: vr, effective_from: '2027-01-04', reason: 'Pay change', replace: true, salary: { currency: 'ZAR', amounts: [{ period: 'month', value: '41000.00' }] } }, planted);
    expect.soft([cjPlanned.status, cjPlanned.body?.error], 'an old employment\'s planned pay line does not block Change job on the new start').toEqual([200, undefined]);
    expect.soft(JSON.stringify(itemOf(cjPlanned, p.id, 'PAY#2026-12-28') ?? null), 'and is left as it was').toBe(JSON.stringify(itemOf(planted, p.id, 'PAY#2026-12-28') ?? null));
    // And dated before the old employment altogether.
    expect.soft(answer(changeJob(p.id, { expected_version: 8, effective_from: '2026-11-01', reason: 'Other', job: { department: 'Old' } }, after(r))), 'Change job on an old employment date').toEqual([400, { error: 'BEFORE_START' }]);
  });

  // ------------------------------------------------------------------------------------------------ AC-A14
  test('AC-A14 Logs and answers carry no personal data: no name, email, sub, phone, reason text or date in any log line of personLeaving or personLeftSignIn across notice, change, withdraw, rehire, refusals, errors and every sign-in path; each answer holds only its fields', () => {
    once(); T(4);
    const p: P = { id: pid(150), first: 'Nomsa', last: 'Zulu', sub: 'sub-n376-nomsa', employee_id: 'emp-old-150' };
    const runs: Run[] = [];
    const w = oneWorld([...active(p), ...active(MGR_P)], p, { cases: [caseRow('emp-old-150', 'DOCUMENTS_PENDING')], groups: ['admin'] });
    const n1 = call(NOTICE, p.id, notice(), w, OWNER_A); runs.push(n1);
    expect(Object.keys(n1.body ?? {}).sort(), 'notice answer fields').toEqual(['last_day', 'leaves_on', 'status', 'version']);
    const n2 = call(NOTICE, p.id, notice({ expected_version: 8, last_day: '2027-02-28', reason: 'DEATH' }), after(n1)); runs.push(n2);
    const wd = call(WITHDRAW, p.id, { expected_version: 9 }, after(n2)); runs.push(wd);
    expect(Object.keys(wd.body ?? {}).sort(), 'withdraw answer fields').toEqual(['status', 'version']);
    runs.push(call(NOTICE, p.id, notice(), w)); // NEEDS_OWNER (an Administrator)
    runs.push(call(NOTICE, p.id, notice(), { ...w, extra: { cognitoFail: ['AdminListGroupsForUser'] } })); // 500
    runs.push(call(NOTICE, p.id, notice({ expected_version: 3 }), w, OWNER_A)); // CHANGED
    const back = call(NOTICE, p.id, notice({ last_day: '2026-12-07' }), w, OWNER_A); runs.push(back);
    const gone = daily(after(back), nextDay(TODAY));
    const off = signIn(leftEvent(A, p.id), after(gone)); runs.push(off);
    const rh = call(REHIRE, p.id, rehire({ expected_version: 9, start_date: '2027-01-04' }, { manager_id: MGR }), after(gone)); runs.push(rh);
    expect(Object.keys(rh.body ?? {}).sort(), 'rehire answer fields (old case not checked)').toEqual(['start_date', 'status', 'version', 'waiting_for_documents']);
    runs.push(call(REHIRE, p.id, rehire({ expected_version: 9 }), { ...after(gone), extra: { fail: { service: 'dynamodb', ops: ['TransactWriteItems'], message: `boom ${p.first} ${p.sub}` } } }));
    // Every sign-in path.
    const s = (rows: Row[], members: Row[], users: ReturnType<typeof user>[], env: Record<string, string | undefined> = {}) => signIn(leftEvent(A, p.id), world(rows, { members, users }), env);
    const u = user(p.sub!, 'nomsa.150@sunbird-test.example');
    runs.push(s(left(p), [member(p.sub!, A), member(p.sub!, B)], [u]), s(left(p), [member(p.sub!, B)], [u]), s(left(p), [], [u], { SIGN_IN_FALLBACK_TENANT_ID: F }));
    runs.push(s(left({ ...p, sub: null }), [], [u]), s(left({ ...p, sub: null }), [member(p.sub!, A)], [u]), s([...left({ ...p, sub: null }), ...active({ id: pid(151), sub: p.sub })], [member(p.sub!, A)], [u]));
    runs.push(s([profile({ ...p, status: 'ACTIVE' })], [], [u]));
    runs.push(signIn(leftEvent(A, p.id), { ...world(left(p), { members: [member(p.sub!, A)], users: [u] }), extra: { cognitoFailOnce: { op: 'AdminDisableUser', name: 'TooManyRequestsException' } } }));
    const personal = [p.first!, p.last!, 'Pieter', 'Manager', 'Naledi', 'Hrperson', 'Thandi', 'Owner', p.sub!, HR_A.sub, OWNER_A.sub, 'sunbird-test', '@', '082 555', '0825550147'];
    for (const [i, r] of runs.entries()) {
      const lines = logLines(r);
      for (const l of lines) {
        const hits = personal.filter((x) => l.toLowerCase().includes(x.toLowerCase()));
        expect.soft(hits, `run ${i}: a log line holds no name, email, sub, phone or reason text: ${l.slice(0, 200)}`).toEqual([]);
        expect.soft(/\d{4}-\d{2}-\d{2}/.test(l), `run ${i}: a log line holds no date: ${l.slice(0, 200)}`).toBe(false);
      }
      if (r.body !== undefined) expect.soft(JSON.stringify(r.body ?? '').includes(p.sub!) || /boom/.test(JSON.stringify(r.body ?? '')), `run ${i}: the answer holds no sub or error text`).toBe(false);
    }
    expect(runs.filter((r) => logLines(r).length > 0).length, 'the runs logged something').toBeGreaterThan(10);
  });

  // ------------------------------------------------------------------------------------------------ AC-A15
  test('AC-A15 Permissions: personLeaving and personLeftSignIn roles hold exactly the lines of AC-A15 (no kms:Encrypt or Cognito write on the first; no AdminEnableUser, group action or table write on the second); three JWT routes on one integration with one permission; settings, log groups, OpenAPI, the walk rows and the declaration; on the landing pull request nothing else changed and the pins and permission checks pass', () => {
    once(); T(10);
    const all = blocks(tfFiles(), 'resource');
    const pins = (...a: string[]) => JSON.parse(execFileSync('node', [join(__dirname, 'support', 'pins', 'pins.mjs'), 'iam', '--root', REPO, ...a], { cwd: REPO, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }));
    const iam = pins();
    const LOG = (n: string) => `arn:aws:logs:\${var.aws_region}:\${var.aws_account_id}:log-group:/aws/lambda/${n}:*`;
    const KMS = (a: string) => `Allow kms:${a} module.kms_pii.key_arn {"StringEquals":{"kms:ViaService":"dynamodb.\${var.aws_region}.amazonaws.com"}}`;
    const POOL_ARN = 'aws_cognito_user_pool.naleko_dev.arn';
    const roleOf = (name: string) => {
      const fn = all.find((b) => b.labels[0] === 'aws_lambda_function' && new RegExp(`function_name\\s*=\\s*"${name}"`).test(b.body));
      expect(fn, `a function named ${name}`).toBeTruthy();
      const fb = stripComments(fn!.body);
      expect.soft(/runtime\s*=\s*"nodejs22\.x"/.test(fb), `${name}: Node 22`).toBe(true);
      expect.soft(/log_format\s*=\s*"JSON"/.test(fb), `${name}: JSON logs`).toBe(true);
      expect.soft(/reserved_concurrent_executions/.test(fb), `${name}: no reserved concurrency`).toBe(false);
      const roleLabel = /role\s*=\s*aws_iam_role\.([\w-]+)\.arn/.exec(fb)?.[1] ?? '';
      expect.soft(all.filter((b) => b.labels[0] === 'aws_lambda_function' && new RegExp(`aws_iam_role\\.${roleLabel}\\.arn`).test(b.body)).length, `${name}: no other function uses its role`).toBe(1);
      const onRole = (k: string) => (iam.owners[k].lines ?? []).some((l: string) => new RegExp(`role = aws_iam_role\\.${roleLabel}\\.(name|id)$`).test(l));
      const owners = Object.keys(iam.owners).filter((k) => /aws_iam_role_policy(_attachment)?\./.test(k) && onRole(k));
      expect(owners.length, `${name}: one policy on its role (${owners.join(', ')})`).toBe(1);
      const settings = Object.fromEntries([...fb.matchAll(/^\s*([A-Z_]+)\s*=\s*(\S+)\s*$/gm)].map((m) => [m[1], m[2]]));
      return { fn: fn!, fb, roleLabel, lines: (iam.owners[owners[0]!].lines ?? []).filter((l: string) => /^(Allow|Deny) /.test(l)).sort() as string[], settings };
    };
    const leavingRole = roleOf('personLeaving');
    expect.soft(leavingRole.lines, 'personLeaving: exactly these lines').toEqual([
      `Allow cognito-idp:AdminGetUser ${POOL_ARN} null`, `Allow cognito-idp:AdminListGroupsForUser ${POOL_ARN} null`,
      'Allow dynamodb:ConditionCheckItem aws_dynamodb_table.core_people.arn null', 'Allow dynamodb:GetItem aws_dynamodb_table.core_people.arn null', 'Allow dynamodb:GetItem aws_dynamodb_table.employees.arn null',
      'Allow dynamodb:PutItem aws_dynamodb_table.core_people.arn null', 'Allow dynamodb:Query aws_dynamodb_table.core_people.arn null', 'Allow dynamodb:UpdateItem aws_dynamodb_table.core_people.arn null',
      KMS('Decrypt'), KMS('DescribeKey'), KMS('GenerateDataKey'),
      `Allow logs:CreateLogStream ${LOG('personLeaving')} null`, `Allow logs:PutLogEvents ${LOG('personLeaving')} null`, 'Allow xray:PutTelemetryRecords * null', 'Allow xray:PutTraceSegments * null',
    ].sort());
    expect.soft(leavingRole.lines.filter((l) => /kms:Encrypt|cognito-idp:Admin(?!GetUser|ListGroupsForUser)/.test(l)), 'personLeaving: no kms:Encrypt, no Cognito write').toEqual([]);
    expect.soft({ CORE_PEOPLE_TABLE: leavingRole.settings['CORE_PEOPLE_TABLE'], EMPLOYEES_TABLE: leavingRole.settings['EMPLOYEES_TABLE'], COGNITO_POOL_ID: leavingRole.settings['COGNITO_POOL_ID'] }, 'personLeaving settings')
      .toEqual({ CORE_PEOPLE_TABLE: 'aws_dynamodb_table.core_people.name', EMPLOYEES_TABLE: 'aws_dynamodb_table.employees.name', COGNITO_POOL_ID: 'aws_cognito_user_pool.naleko_dev.id' });
    const signRole = roleOf('personLeftSignIn');
    const kmsOnList = (() => {
      const kms = Object.entries(iam.owners).find(([k]) => /module\.kms_pii$/.test(k))?.[1] as { lines?: string[] } | undefined;
      const list = ((kms?.lines ?? []).find((l) => l.startsWith('dynamodb_read_role_arns = [')) ?? '').replace(/^[^[]*\[|\]$/g, '').split(',').map((x) => x.trim());
      return list.includes(`aws_iam_role.${signRole.roleLabel}.arn`);
    })();
    const failQ = /destination\s*=\s*aws_sqs_queue\.([\w-]+)\.arn/.exec(stripComments(all.find((b) => b.labels[0] === 'aws_lambda_function_event_invoke_config' && b.body.includes(`aws_lambda_function.${signRole.fn.labels[1]}`))?.body ?? ''))?.[1] ?? 'none';
    expect.soft(signRole.lines, 'personLeftSignIn: exactly these lines (KMS read through DynamoDB for both tables: on its role, or the key\'s read list)').toEqual([
      `Allow cognito-idp:AdminDisableUser ${POOL_ARN} null`, `Allow cognito-idp:AdminGetUser ${POOL_ARN} null`, `Allow cognito-idp:AdminUserGlobalSignOut ${POOL_ARN} null`,
      'Allow dynamodb:GetItem aws_dynamodb_table.core_people.arn null', 'Allow dynamodb:Query ${aws_dynamodb_table.core_people.arn}/index/by_signin null', 'Allow dynamodb:Query aws_dynamodb_table.tenants.arn null',
      ...(kmsOnList ? [] : [KMS('Decrypt'), KMS('DescribeKey')]),
      `Allow logs:CreateLogStream ${LOG('personLeftSignIn')} null`, `Allow logs:PutLogEvents ${LOG('personLeftSignIn')} null`,
      `Allow sqs:SendMessage aws_sqs_queue.${failQ}.arn null`, 'Allow xray:PutTelemetryRecords * null', 'Allow xray:PutTraceSegments * null',
    ].sort());
    expect.soft({ CORE_PEOPLE_TABLE: signRole.settings['CORE_PEOPLE_TABLE'], TENANTS_TABLE: signRole.settings['TENANTS_TABLE'], COGNITO_POOL_ID: signRole.settings['COGNITO_POOL_ID'], SIGN_IN_FALLBACK_TENANT_ID: signRole.settings['SIGN_IN_FALLBACK_TENANT_ID'] }, 'personLeftSignIn settings')
      .toEqual({ CORE_PEOPLE_TABLE: 'aws_dynamodb_table.core_people.name', TENANTS_TABLE: 'aws_dynamodb_table.tenants.name', COGNITO_POOL_ID: 'aws_cognito_user_pool.naleko_dev.id', SIGN_IN_FALLBACK_TENANT_ID: 'var.sign_in_fallback_tenant_id' });
    expect.soft(/timeout\s*=\s*30\b/.test(signRole.fb), 'personLeftSignIn: timeout 30 s').toBe(true);
    // Routes: three JWT routes on one integration of personLeaving, one permission.
    const integ = all.filter((b) => b.labels[0] === 'aws_apigatewayv2_integration' && b.body.includes(`aws_lambda_function.${leavingRole.fn.labels[1]}.invoke_arn`));
    expect(integ.length, 'one integration').toBe(1);
    const routes = all.filter((b) => b.labels[0] === 'aws_apigatewayv2_route' && b.body.includes(`aws_apigatewayv2_integration.${integ[0]!.labels[1]}.id`));
    expect.soft(routes.map((b) => /route_key\s*=\s*"([^"]+)"/.exec(b.body)?.[1]).sort(), 'exactly the three routes').toEqual([...ROUTES].sort());
    for (const r of routes) expect.soft(/api_id\s*=\s*aws_apigatewayv2_api\.employees_api\.id/.test(r.body) && /authorization_type\s*=\s*"JWT"/.test(r.body) && /authorizer_id\s*=\s*aws_apigatewayv2_authorizer\.employees_api_cognito\.id/.test(r.body), 'employees API, Cognito authoriser').toBe(true);
    const perms = all.filter((b) => b.labels[0] === 'aws_lambda_permission' && b.body.includes(`aws_lambda_function.${leavingRole.fn.labels[1]}.`));
    expect.soft(perms.length === 1 && /principal\s*=\s*"apigateway\.amazonaws\.com"/.test(perms[0]!.body) && perms[0]!.body.includes('aws_apigatewayv2_api.employees_api.execution_arn'), 'one invoke permission from the employees API').toBe(true);
    for (const fn of [leavingRole.fn, signRole.fn]) expect.soft(all.filter((b) => /^(aws_lambda_function_url|aws_lambda_event_source_mapping)$/.test(b.labels[0]!) && b.body.includes(`aws_lambda_function.${fn.labels[1]}`)).length, 'no function URL or event source').toBe(0);
    const cw = stripComments(readFileSync(join(REPO, 'infra', 'cloudwatch.tf'), 'utf8'));
    for (const n of ['personLeaving', 'personLeftSignIn']) expect.soft(cw.match(new RegExp(`"/aws/lambda/${n}"`, 'g'))?.length ?? 0, `${n}'s log group is on the list in cloudwatch.tf, once`).toBe(1);
    // OpenAPI, types, walk rows.
    const api = yamlLoad(readFileSync(join(REPO, 'api', 'openapi.yaml'), 'utf8')) as any;
    for (const route of ROUTES) {
      const path = route.split(' ')[1]!;
      const op = api?.paths?.[path]?.post;
      expect.soft([op?.['x-tenant'], op?.['x-roles']], `OpenAPI ${route}: company from the token, HR`).toEqual(['token', ['hr_staff']]);
    }
    const dts = readFileSync(join(REPO, 'pepla-web', 'src', 'app', 'core', 'api', 'openapi.d.ts'), 'utf8');
    for (const route of ROUTES) expect.soft(dts.includes(`"${route.split(' ')[1]}"`), `openapi.d.ts has ${route}`).toBe(true);
    const walk = JSON.parse(readFileSync(join(REPO, 'scripts', 'tenancy', 'ten-04-rows.json'), 'utf8'));
    for (const route of ROUTES) expect.soft([walk[route]?.kind, walk[route]?.ids?.id], `walk row for ${route}: by id`).toEqual(['byId', 'employee']);
    // The store: three commands, the five reasons, no delete.
    const items = readFileSync(ITEMS, 'utf8');
    for (const name of ['noticeCommand', 'withdrawNoticeCommand', 'rehireCommand', 'LEAVE_REASONS']) expect.soft(new RegExp(`export (const|function) ${name}\\b`).test(items), `people-items.mjs exports ${name}`).toBe(true);
    // The declaration is the card's.
    const declared = JSON.parse(readFileSync(join(__dirname, 'allow', 'nh-376.json'), 'utf8')) as { card: string; iam: { role: string; line: string }[] };
    expect(declared.card, 'allow/nh-376.json is the card\'s').toBe('nh-376');
    const declaredLines = (label: string) => declared.iam.filter((x) => x.role.endsWith(`aws_iam_role_policy.${label}`) && /^(Allow|Deny) /.test(x.line)).map((x) => x.line).sort();
    expect.soft(declaredLines(leavingRole.roleLabel), 'the declaration holds personLeaving\'s lines').toEqual(leavingRole.lines);
    expect.soft(declaredLines(signRole.roleLabel), 'the declaration holds personLeftSignIn\'s lines').toEqual(signRole.lines);
    // On the pull request that brings the card in: no other role or policy changed, and the guarded checks pass.
    const base = baseCommit();
    if (!landing(base)) return;
    const was = pins('--at', base);
    const newLabels = [leavingRole.roleLabel, signRole.roleLabel, leavingRole.fn.labels[1]!, signRole.fn.labels[1]!, integ[0]!.labels[1]!, perms[0]?.labels[1] ?? '', ...routes.map((r) => r.labels[1]!)];
    const permSign = all.filter((b) => b.labels[0] === 'aws_lambda_permission' && b.body.includes(`aws_lambda_function.${signRole.fn.labels[1]}.`)).map((b) => b.labels[1]!);
    const queuePolicies = all.filter((b) => b.labels[0] === 'aws_sqs_queue_policy' && Object.keys(iam.owners).some((k) => k.endsWith(`aws_sqs_queue_policy.${b.labels[1]}`)) && !Object.keys(was.owners).some((k) => k.endsWith(`aws_sqs_queue_policy.${b.labels[1]}`))).map((b) => b.labels[1]!);
    const isNew = (k: string) => [...newLabels, ...permSign, ...queuePolicies].some((l) => l && k.endsWith(`.${l}`));
    const kmsKey = Object.keys(iam.owners).find((k) => /module\.kms_pii$/.test(k)) ?? '';
    const changed = [...new Set([...Object.keys(was.owners), ...Object.keys(iam.owners)])].filter((k) => !isNew(k) && k !== kmsKey && JSON.stringify(was.owners[k] ?? null) !== JSON.stringify(iam.owners[k] ?? null));
    expect.soft(changed, 'no other role, policy, route or permission changed (personChangeJob, personGet and revealPersonField included)').toEqual([]);
    const listOf = (o: { lines?: string[] } | undefined) => ((o?.lines ?? []).find((l) => l.startsWith('dynamodb_read_role_arns = [')) ?? '').replace(/^[^[]*\[|\]$/g, '').split(',').map((x) => x.trim()).filter(Boolean);
    const extra = listOf(iam.owners[kmsKey]).filter((x) => !listOf(was.owners[kmsKey]).includes(x));
    expect.soft(extra.every((x) => x === `aws_iam_role.${signRole.roleLabel}.arn`), 'the key\'s read list gains at most personLeftSignIn\'s role').toBe(true);
    expect.soft(JSON.stringify((was.owners[kmsKey]?.lines ?? []).filter((l: string) => !l.startsWith('dynamodb_read_role_arns ='))), 'nothing else on the key moves (no encrypt grant)').toBe(JSON.stringify((iam.owners[kmsKey]?.lines ?? []).filter((l: string) => !l.startsWith('dynamodb_read_role_arns ='))));
    const check = runPinsCheck(REPO);
    expect(check.timedOut, `the pins check ran to the end (${check.ms} ms)`).toBe(false);
    expect([check.status, check.output.match(/ok: every guarded change is declared exactly/)?.[0]], `every guarded change is declared exactly:\n${check.output.slice(-1200)}`).toEqual([0, 'ok: every guarded change is declared exactly']);
    let perm = { status: 0, out: '' };
    try { perm.out = execFileSync('python3', [join(REPO, 'scripts', 'ci', 'check-permissions.py'), '--mode', 'enforce', '--base-ref', base], { cwd: REPO, encoding: 'utf8', stdio: 'pipe', maxBuffer: 64 * 1024 * 1024 }); } catch (e) {
      const err = e as { status?: number; stdout?: string; stderr?: string };
      perm = { status: err.status ?? 1, out: `${err.stdout ?? ''}${err.stderr ?? ''}` };
    }
    expect(perm.status, `scripts/ci/check-permissions.py --mode enforce passes:\n${perm.out.slice(-1200)}`).toBe(0);
    expect.soft(perm.out.split('\n').filter((l) => /^(missing|key missing|warning)\s+person(Leaving|LeftSignIn)\b/.test(l)), 'no missing permission or warning for the two new functions').toEqual([]);
  });
});

const git = (...a: string[]): string => execFileSync('git', a, { cwd: REPO, encoding: 'utf8', stdio: 'pipe', maxBuffer: 64 * 1024 * 1024 });
function gitOk(base: string, path: string): boolean {
  try { execFileSync('git', ['cat-file', '-e', `${base}:${path}`], { cwd: REPO, stdio: 'pipe' }); return true; } catch { return false; }
}
/** The pull request that brings personLeaving in: the base has no lambda/personLeaving/index.mjs, this tree has it. */
const landing = (base: string): boolean => !gitOk(base, 'lambda/personLeaving/index.mjs') && existsSync(join(REPO, 'lambda', 'personLeaving', 'index.mjs'));
function baseCommit(): string {
  const g = (...a: string[]) => git(...a).trim();
  for (const ref of ['origin/develop', 'develop']) { try { return g('merge-base', 'HEAD', ref); } catch { /* next */ } }
  if (process.env['GITHUB_ACTIONS'] === 'true') {
    try { g('rev-parse', '--verify', '-q', 'HEAD^1'); } catch { g('fetch', '--no-tags', '--quiet', '--depth=2', 'origin', process.env['GITHUB_SHA'] ?? g('rev-parse', 'HEAD')); }
    try { return g('rev-parse', 'HEAD^1'); } catch { /* none */ }
  }
  throw new Error('develop is not known (git merge-base HEAD origin/develop): no base');
}

// ---------------------------------------------------------------- AC-A16 On pepla-dev (judged after merge)

/** The seeded company-A test person for this test (scripts/ci/seed-dev.py, T-376A.9): Active, no sign-in, reset before each run. Test data. */
const DEV_PERSON = '01940376-0000-7000-8000-000000000376';

test('AC-A16 @pepla-dev Company A\'s HR records notice on the seeded Active test person (no sign-in) with a last day months ahead, changes it and withdraws it through the real API; company B\'s HR gets 404 on all three routes with the same id', async ({ page, signIn: signInPage, hr }, testInfo) => {
  test.skip(!ON_DEV, 'Runs on pepla-dev only: AC-A1 to AC-A15 hold the rest before merge.');
  test.skip(testInfo.project.name !== 'desktop-1280', 'Runs once per dev run, at desktop (the seed runs once).');
  test.setTimeout(6 * 60_000);
  const envText = readFileSync(join(__dirname, '..', '..', 'src', 'environments', 'environment.ts'), 'utf8');
  const api = /employeesApiUrl\s*:\s*['"]([^'"]+)['"]/.exec(envText)?.[1]?.replace(/\/+$/, '');
  expect(api, 'environment.ts names employeesApiUrl').toBeTruthy();
  const bLogin = { email: process.env['E2E_B_HR_EMAIL'] ?? '', password: process.env['E2E_B_HR_PASSWORD'] ?? '' };
  expect(bLogin.email && bLogin.password, 'company B\'s HR login (E2E_B_HR_EMAIL, E2E_B_HR_PASSWORD) is set').toBeTruthy();
  const tokenOf = async (login: { email: string; password: string }): Promise<string> => {
    let token = '';
    const listen = async (r: import('@playwright/test').Response) => {
      if (!/cognito-idp\.[a-z0-9-]+\.amazonaws\.com/.test(r.url()) || r.request().method() !== 'POST') return;
      try { const b = (await r.json()) as { AuthenticationResult?: { IdToken?: string } }; if (b.AuthenticationResult?.IdToken) token = b.AuthenticationResult.IdToken; } catch { /* not JSON */ }
    };
    page.on('response', listen);
    await forgetSignIn(page);
    await signInPage.open();
    await signInPage.signInAs(login);
    await expect.poll(() => token, { message: `Cognito hands ${login.email.split('@')[0]} an ID token`, timeout: 30_000 }).not.toBe('');
    page.off('response', listen);
    return token;
  };
  const send = async (method: 'GET' | 'POST', path: string, t: string, data?: unknown) => {
    const r = await page.request.fetch(`${api}${path}`, { method, headers: { Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' }, data: data === undefined ? undefined : JSON.stringify(data) });
    const text = await r.text().catch(() => '');
    let body: any = null; try { body = JSON.parse(text); } catch { /* not JSON */ }
    return { status: r.status(), body, text };
  };
  // Last days 5 and 6 months ahead (UTC+2), so a failed run can never make anyone Left; the seed resets the person before the next run.
  const ahead = (m: number) => { const d = new Date(Date.now() + 2 * 3600_000); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + m, 10)).toISOString().slice(0, 10); };
  const a = await tokenOf(hr);
  const rec0 = await send('GET', `/v1/people/${DEV_PERSON}`, a);
  expect(rec0.status, `A's HR reads the seeded test person (${rec0.text.slice(0, 200)})`).toBe(200);
  expect(rec0.body?.person?.status, 'the seed left them Active').toBe('ACTIVE');
  const v0 = rec0.body.person.version as number;
  const b = await tokenOf(bLogin);
  for (const [path, body] of [[`/v1/people/${DEV_PERSON}/notice`, { expected_version: v0, reason: 'RESIGNATION', last_day: ahead(5) }], [`/v1/people/${DEV_PERSON}/notice/withdraw`, { expected_version: v0 }],
    [`/v1/people/${DEV_PERSON}/rehire`, { expected_version: v0, start_date: ahead(5), same_person: true, job: { job_title: 'Walk' } }]] as const) {
    const r = await send('POST', path, b, body);
    expect.soft([r.status, r.body], `B's HR on A's person: ${path.split('/').slice(4).join('/')}`).toEqual([404, { error: 'Not found' }]);
  }
  const n = await send('POST', `/v1/people/${DEV_PERSON}/notice`, a, { expected_version: v0, reason: 'RESIGNATION', last_day: ahead(5) });
  expect([n.status, n.body?.status, n.body?.last_day], `A's HR records notice (${n.text.slice(0, 200)})`).toEqual([200, 'ON_NOTICE', ahead(5)]);
  const c = await send('POST', `/v1/people/${DEV_PERSON}/notice`, a, { expected_version: v0 + 1, reason: 'CONTRACT_END', last_day: ahead(6) });
  expect.soft([c.status, c.body?.last_day], `A's HR changes the last day (${c.text.slice(0, 200)})`).toEqual([200, ahead(6)]);
  const rec1 = await send('GET', `/v1/people/${DEV_PERSON}`, a);
  expect.soft([rec1.body?.person?.status, rec1.body?.employment?.end_date, rec1.body?.employment?.leave_reason], 'the record reads On notice with the new last day and reason').toEqual(['ON_NOTICE', ahead(6), 'CONTRACT_END']);
  const wd = await send('POST', `/v1/people/${DEV_PERSON}/notice/withdraw`, a, { expected_version: v0 + 2 });
  expect([wd.status, wd.body?.status], `A's HR withdraws it (${wd.text.slice(0, 200)})`).toEqual([200, 'ACTIVE']);
  const rec2 = await send('GET', `/v1/people/${DEV_PERSON}`, a);
  expect.soft([rec2.body?.person?.status, rec2.body?.employment?.end_date], 'Active again, no last day').toEqual(['ACTIVE', null]);
});
