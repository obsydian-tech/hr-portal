import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { load as yamlLoad } from 'js-yaml';
import { blocks, stripComments, tfFiles } from './support/infra-harness';
import { ON_DEV, expect, test } from './support/fixtures';
import { forgetSignIn } from './support/sign-in-again';
import { runPinsCheck } from './support/nh-413/pins-check';
import {
  A, B, C, CORE, DONE_CARD, FIVE, HR, LISTED_A, LISTED_B, O, PEOPLE, POOL, R, REFUSED, REPO, SETUP_HANDLER, SUB, TENANTS, TICK, USERS_HANDLER,
  A_KEYS, accessRows, after, awsCalls, bodyOf, callerOf, card, cognitoCalls, cognitoWrites, dynamoCalls, emailOf, groupMoves, groupsAfter, groupsIn, headerOf, idsOf,
  list, logLines, nameOf, peopleOf, personRow, put, row, say, setUp, statusOf, tableWrites, world, type Key, type Run, type World,
} from './support/nh-397/world';

/**
 * NH-397 (MT-11) step A, lock nh-397: Users and roles open to every company (HR given or taken on the same route), and the set-up read.
 * Spec: onboarding-cards/specs/NH-397.md step A, AC-A1 to AC-A13 (spec check passed after round 2). Contract the tests pin beyond the
 * spec's words: cards/nh-397.md (T-397A.x).
 *
 * AC-A1 to AC-A11 run the real handlers (lambda/companySetUp, lambda/adminOfferApprovers) once per call in a fresh Node process against a fake
 * AWS (support/nh-397/world.ts over nh-395's harness). AC-A12 reads the Terraform, OpenAPI, walk rows and the declaration, and runs the pins
 * and permission checks on the pull request that brings the card in. Nothing reaches AWS or any AI. They run once, at 1280, before merge.
 * AC-A13 is the one dev test (the new role, the key line and the real pool), read only, once per dev run at desktop.
 *
 * Expected on today's develop (spec section 6): the guard checks AC-A7, AC-A8 (company with Recruitment) and AC-A10 (paused hr change) pass;
 * every other test fails.
 */
const once = (): void => test.skip(test.info().project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at 1280, before merge: it runs handlers or reads files.');
const T = (n = 3) => test.setTimeout(n * 60_000);
const FORBIDDEN = { error: 'Forbidden' };
const PAUSED = { error: 'Company paused' };
const LINE_FIELDS = ['approve_offers', 'approve_offers_locked', 'email', 'id', 'name', 'roles', 'ticks'];
const ROW_FIELDS = ['at', 'by', 'from', 'person_id', 'pk', 'role', 'sk', 'tenant_id', 'to'];
const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const MOVABLE = [HR, TICK];
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;

/** AC-A8 "across every case in the suite": every PUT this file sends moves only hr_staff or the tick, and never admin. */
function change(who: Parameters<typeof put>[0], personId: string, body: unknown, w: World, o: Parameters<typeof put>[4] = {}): Run {
  const r = put(who, personId, body, w, o);
  const moved = cognitoCalls(r).filter((c) => /^Admin(AddUserToGroup|RemoveUserFromGroup)$/.test(c.op ?? ''));
  expect.soft(moved.filter((c) => !MOVABLE.includes(String(c.input?.GroupName))).map((c) => `${c.op} ${c.input?.GroupName}`), `PUT ${JSON.stringify(body)}: only hr_staff or the tick ever moves`).toEqual([]);
  expect.soft(cognitoWrites(r).filter((c) => !/^Admin(AddUserToGroup|RemoveUserFromGroup)$/.test(c.op ?? '')).map((c) => c.op), `PUT ${JSON.stringify(body)}: no other pool write`).toEqual([]);
  return r;
}
const nothingWritten = (what: string, r: Run) => {
  expect.soft(cognitoWrites(r).map((c) => `${c.op} ${c.input?.GroupName ?? ''}`), `${what}: no pool write`).toEqual([]);
  expect.soft(tableWrites(r).map((c) => `${c.op} ${c.input?.TableName ?? ''}`), `${what}: no table write`).toEqual([]);
};
/** One audit row of an HR change, exactly as spec A1 says (role in place of tick, ids and booleans only). */
function expectHrRow(what: string, row: Record<string, any> | undefined, company: string, person: string, by: string, from: boolean, to: boolean) {
  expect(row, `${what}: one audit row`).toBeTruthy();
  const [kind, when, id, ...rest] = String(row!['sk']).split('#');
  expect.soft([row!['pk'], kind, rest.length], `${what}: pk TENANT#<company>, sk ACCESS#<time>#<ULID>`).toEqual([`TENANT#${company}`, 'ACCESS', 0]);
  expect.soft(new Date(when ?? '').toISOString(), `${what}: the sk carries an ISO time`).toBe(when);
  expect.soft(ULID.test(id ?? ''), `${what}: the sk ends in a ULID (${id})`).toBe(true);
  expect.soft(Object.keys(row!).sort(), `${what}: exactly these fields (role, no tick, no name, no email)`).toEqual(ROW_FIELDS);
  expect.soft({ tenant_id: row!['tenant_id'], person_id: row!['person_id'], role: row!['role'], from: row!['from'], to: row!['to'], by: row!['by'] }, `${what}: the row's values`)
    .toEqual({ tenant_id: company, person_id: person, role: HR, from, to, by });
  expect.soft(row!['at'], `${what}: at is the time in the sk`).toBe(when);
}
const facts = (r: Run) => bodyOf(r) as Record<string, unknown>;
const setUpOk = (who: Parameters<typeof setUp>[0], w: World, what: string, o: Parameters<typeof setUp>[2] = {}) => {
  const r = setUp(who, w, o);
  expect(statusOf(r), `${what}: the set-up read answers 200 (${say(r)})`).toBe(200);
  return r;
};
const listOk = (who: Parameters<typeof list>[0], w: World, what: string) => {
  const r = list(who, w);
  expect(statusOf(r), `${what}: the list answers 200 (${say(r)})`).toBe(200);
  return r;
};
const lineOf = (r: Run, k: Key) => peopleOf(r).find((x) => x.id === SUB[k]);
/** A world where only these people of A hold HR (the others lose hr_staff). */
const hrOnly = (keep: Key[], o: Parameters<typeof world>[0] = {}) => {
  const groups: Partial<Record<Key, string[]>> = {};
  for (const k of ['ownerA', 'hrA'] as Key[]) if (!keep.includes(k)) groups[k] = PEOPLE[k].groups.filter((g) => g !== HR);
  return world({ ...o, groups: { ...groups, ...(o.groups ?? {}) } });
};
const modulesRead = (c: any) => c.service === 'dynamodb' && c.op === 'GetItem' && JSON.stringify(c.input?.Key ?? {}).includes('PROFILE');

test.describe('NH-397 step A · Users and roles for every company, and the set-up read (server)', () => {
  // ===================================================================================================== AC-A1 to AC-A3: the set-up read

  test('AC-A1 Set-up read, who: an Administrator gets 200 with exactly the five booleans and Cache-Control private, no-store; HR, employee, manager, guest, tick-only, access token and no company get 403 with no table or pool call; no modules and paused still 200', () => {
    once(); T();
    expect(existsSync(SETUP_HANDLER), 'lambda/companySetUp/index.mjs exists').toBe(true);
    const w = world();
    const r = setUpOk(C.adminA, w, 'A\'s Administrator (A has no modules)');
    expect.soft(Object.keys(facts(r) ?? {}).sort(), 'exactly details, logo, colour, people, hr').toEqual(FIVE);
    for (const k of FIVE) expect.soft(typeof facts(r)?.[k], `${k} is a boolean`).toBe('boolean');
    expect.soft(headerOf(r, 'Cache-Control'), 'Cache-Control: private, no-store').toBe('private, no-store');
    expect.soft(setUp(C.ownerA, w).response?.statusCode, 'the first Administrator (also HR) gets 200').toBe(200);
    for (const [what, who] of REFUSED) {
      const x = setUp(who, w);
      expect.soft([statusOf(x), bodyOf(x)], `${what}: 403`).toEqual([403, FORBIDDEN]);
      expect.soft(awsCalls(x).map((c) => `${c.service} ${c.op}`), `${what}: no table or pool call`).toEqual([]);
    }
    // A company with no modules (A, above), Onboarding only (O), and a paused company's Administrator.
    setUpOk(C.adminO, w, 'O\'s Administrator (Onboarding only)');
    const paused = world({ cards: { [A]: card(A, { status: 'PAUSED' }) } });
    const p = setUpOk(C.pausedAdminA, paused, 'a paused company\'s Administrator');
    expect.soft(Object.keys(facts(p) ?? {}).sort(), 'paused: the same five facts').toEqual(FIVE);
  });

  test('AC-A2 Each fact: details needs registration number, address and size all set; logo only a 32-character lower-case hex logo_id; colour only 6 upper-case hex; people needs one own PROFILE row; hr needs two counted HR sign-ins of the company', () => {
    once(); T(6);
    const fact = (k: string, w: World) => { const r = setUpOk(C.adminA, w, k); return facts(r)?.[k]; };
    const withCard = (over: Record<string, string | null>) => world({ cards: { [A]: card(A, over) } });
    // details
    expect.soft(fact('details', withCard({ registration_number: '2019/123456/07', address: '12 Harbour Road, Durban', size: 'SMALL' })), 'details: all three set').toBe(true);
    for (const f of ['registration_number', 'address', 'size']) {
      const full: Record<string, string | null> = { registration_number: '2019/123456/07', address: '12 Harbour Road, Durban', size: 'SMALL' };
      expect.soft(fact('details', withCard({ ...full, [f]: null })), `details: ${f} missing`).toBe(false);
      expect.soft(fact('details', withCard({ ...full, [f]: '   ' })), `details: ${f} blank`).toBe(false);
      expect.soft(fact('details', withCard({ ...full, [f]: '' })), `details: ${f} empty`).toBe(false);
    }
    expect.soft(fact('details', world()), 'details: a new card (name and country only)').toBe(false);
    // logo
    expect.soft(fact('logo', withCard({ logo_id: 'a0a0a0a0b1b1b1b1c2c2c2c2d3d3d3d3' })), 'logo: 32 lower-case hex').toBe(true);
    for (const [what, v] of [['none', null], ['ABC', 'ABC'], ['../x', '../x'], ['31 characters', 'a0a0a0a0b1b1b1b1c2c2c2c2d3d3d3d'], ['upper case', 'A0A0A0A0B1B1B1B1C2C2C2C2D3D3D3D3'], ['33 characters', 'a0a0a0a0b1b1b1b1c2c2c2c2d3d3d3d3e']] as const) {
      expect.soft(fact('logo', withCard({ logo_id: v })), `logo: ${what}`).toBe(false);
    }
    // colour
    expect.soft(fact('colour', withCard({ colour: '00668D' })), 'colour: 6 upper-case hex').toBe(true);
    for (const [what, v] of [['none', null], ['12345', '12345'], ['lower case (D-397.9: exactly 6 of 0-9A-F)', '00668d'], ['7 characters', '00668DA']] as const) {
      expect.soft(fact('colour', withCard({ colour: v })), `colour: ${what}`).toBe(false);
    }
    // Logo and colour are separate facts: one does not make the other yes.
    const onlyColour = setUpOk(C.adminA, withCard({ colour: '00668D' }), 'colour only');
    expect.soft([facts(onlyColour)?.['colour'], facts(onlyColour)?.['logo']], 'a colour alone: colour yes, logo no').toEqual([true, false]);
    // people
    expect.soft(fact('people', world({ people: [personRow(A, 1)] })), 'people: one PROFILE row of A').toBe(true);
    expect.soft(fact('people', world({ people: [personRow(B, 1), personRow(B, 2)] })), 'people: only company B\'s rows').toBe(false);
    expect.soft(fact('people', world({ people: [personRow(A, 1, 'REQUEST'), personRow(A, 2, 'HISTORY'), personRow(A, 3, 'JOB')] })), 'people: only non-PROFILE rows of A').toBe(false);
    expect.soft(fact('people', world()), 'people: no rows').toBe(false);
    // A stale index answer holding company B's PROFILE row for A's key: still no (the row's own company is read).
    const stale = world({ people: [personRow(A, 1, 'REQUEST')] });
    stale.extra = { indexPlant: { index: 'by_company', rows: [personRow(B, 7)] } };
    expect.soft(fact('people', stale), 'people: a company B PROFILE row in A\'s index answer does not count').toBe(false);
    // Paging: the own PROFILE row is on a later page.
    const paged = world({ people: [...Array.from({ length: 7 }, (_, i) => personRow(A, i + 1, 'REQUEST')), personRow(A, 50)] });
    paged.extra = { queryPageSize: 3 };
    const pr = setUpOk(C.adminA, paged, 'people on the third page');
    expect.soft(facts(pr)?.['people'], 'people: a PROFILE row on a later page counts').toBe(true);
    // Stops at the first match: once a page held an own PROFILE row, no further page is asked for (T-397A.5).
    const first = world({ people: [personRow(A, 1), ...Array.from({ length: 8 }, (_, i) => personRow(A, i + 2, 'REQUEST'))] });
    first.extra = { queryPageSize: 3 };
    const fr = setUpOk(C.adminA, first, 'a PROFILE row on the first page');
    const coreQueries = dynamoCalls(fr).filter((c) => c.op === 'Query' && c.input?.TableName === CORE);
    expect.soft([facts(fr)?.['people'], coreQueries.length], 'people yes after one page of the index').toEqual([true, 1]);
    expect.soft(coreQueries.every((c) => c.input?.IndexName === 'by_company'), 'the core people table is read through by_company').toBe(true);
    // hr
    expect.soft(fact('hr', world()), 'hr: the first Administrator and a second HR person of A').toBe(true);
    expect.soft(fact('hr', hrOnly(['ownerA'])), 'hr: one HR person').toBe(false);
    expect.soft(fact('hr', hrOnly(['ownerA'], { groups: { empA: ['employee', HR] } })), 'hr: the second HR person is an employee given HR').toBe(true);
    const notCounted = hrOnly(['ownerA']);
    expect.soft(fact('hr', notCounted), 'hr: with a disabled, an unconfirmed, a two-company and a no-Member-row HR sign-in, and B\'s two HR people, still one').toBe(false);
    for (const k of ['disabledHrA', 'unconfirmedHrA', 'twoCoHrA', 'noMemberHrA'] as Key[]) {
      expect.soft(fact('hr', hrOnly(['ownerA'], { drop: (['disabledHrA', 'unconfirmedHrA', 'twoCoHrA', 'noMemberHrA'] as Key[]).filter((x) => x !== k) })), `hr: ${k} does not count`).toBe(false);
    }
    expect.soft(fact('hr', hrOnly([])), 'hr: nobody').toBe(false);
    // Stops when two are found (T-397A.5): A's two HR people come first in the pool and 40 more of company B after them, over two pages.
    const crowd = world({ moreHrB: 40 });
    const hrRun = setUpOk(C.adminA, crowd, 'hr read with 40 more HR sign-ins of company B');
    expect.soft(facts(hrRun)?.['hr'], 'hr: yes').toBe(true);
    const hrSignIns = crowd.users.filter((u) => u.groups.includes(HR)).length;
    const memberReads = dynamoCalls(hrRun).filter((c) => c.op === 'Query' && c.input?.TableName === TENANTS).length;
    expect.soft(cognitoCalls(hrRun).filter((c) => c.op === 'ListUsersInGroup').map((c) => c.input?.GroupName), 'only the hr_staff group is read').toEqual(
      cognitoCalls(hrRun).filter((c) => c.op === 'ListUsersInGroup').map(() => HR));
    expect.soft(memberReads, `the Member-row reads stop once two are found (${memberReads} reads, ${hrSignIns} HR sign-ins in the pool)`).toBeLessThanOrEqual(5);
    // And paging: A's second HR person is past the first page of the group (60 a page).
    const late = world({ moreHrB: 70, drop: ['hrA'] });
    late.users.push({ ...late.users.find((u) => u.sub === SUB.ownerA), username: 'sub-n397-late-hr-a', sub: 'sub-n397-late-hr-a', groups: [HR], attributes: { sub: 'sub-n397-late-hr-a', email: 'late-hr-a@example-sunbird.co.za', given_name: 'Late', family_name: 'Hr' } });
    late.tables[TENANTS]!.push(row({ pk: 'USER#sub-n397-late-hr-a', sk: `TENANT#${A}`, tenant_id: A, created_at: '2026-12-01T08:00:00.000Z' }));
    expect.soft(fact('hr', late), 'hr: the second HR person on the second page of the group counts').toBe(true);
  });

  test('AC-A3 Read only, company from the sign-in: only GetItem or Query on the two tables and ListUsersInGroup; no write, email or event; a tenant_id in the query, body or a header changes nothing; another company\'s card is 404; a read error is 500 with one line of ids and error name', () => {
    once(); T(4);
    const done = world({ cards: { [A]: card(A, DONE_CARD), [B]: card(B) }, people: [personRow(A, 1)] });
    const plain = setUpOk(C.adminB, done, 'B\'s Administrator');
    const forged = [
      setUp(C.adminB, done, { query: { tenant_id: A, tenantId: A } }),
      setUp(C.adminB, done, { body: { tenant_id: A } }),
      setUp(C.adminB, done, { headers: { 'x-tenant-id': A, 'x-tenant': A, 'tenant-id': A } }),
    ];
    for (const f of forged) expect.soft([statusOf(f), bodyOf(f)], 'naming A in the query, body or a header: the same answer as B\'s own').toEqual([200, bodyOf(plain)]);
    for (const r of [plain, ...forged, setUpOk(C.adminA, done, 'A'), setUpOk(C.pausedAdminA, done, 'A paused')]) {
      const bad = awsCalls(r).filter((c) => !(
        (c.service === 'dynamodb' && ['GetItem', 'Query'].includes(String(c.op)) && [TENANTS, CORE].includes(String(c.input?.TableName))) ||
        (c.service === 'cognito' && c.op === 'ListUsersInGroup')));
      expect.soft(bad.map((c) => `${c.service} ${c.op} ${c.input?.TableName ?? ''}`), 'only GetItem or Query on the company list and core people, and ListUsersInGroup').toEqual([]);
      expect.soft(tableWrites(r).length + cognitoWrites(r).length, 'nothing written').toBe(0);
    }
    // The card read and the people read name the caller's company only.
    const cardReads = dynamoCalls(plain).filter((c) => c.op === 'GetItem');
    expect.soft(cardReads.map((c) => c.input?.Key?.pk?.S), 'the card read is B\'s card').toEqual(cardReads.map(() => `TENANT#${B}`));
    const peopleReads = dynamoCalls(plain).filter((c) => c.op === 'Query' && c.input?.TableName === CORE);
    expect.soft(JSON.stringify(peopleReads.map((c) => c.input?.ExpressionAttributeValues)).includes(A), 'the people read never names A').toBe(false);
    // A missing card, or a card stamped for another company: 404 Not found.
    const none = world();
    none.tables[TENANTS] = none.tables[TENANTS]!.filter((x) => !(x['pk']?.S === `TENANT#${A}` && x['sk']?.S === 'PROFILE'));
    const missing = setUp(C.adminA, none);
    expect.soft([statusOf(missing), bodyOf(missing)], 'no card: 404').toEqual([404, { error: 'Not found' }]);
    const stamped = world({ cards: { [A]: card(A, { ...DONE_CARD, tenant_id: B }) } });
    const st = setUp(C.adminA, stamped);
    expect.soft([statusOf(st), bodyOf(st)], 'a card stamped for company B: 404').toEqual([404, { error: 'Not found' }]);
    // A read error: 500, one log line with the company id and the error name only.
    for (const [what, o] of [['the card read', { fail: { service: 'dynamodb', ops: ['GetItem'], message: 'fake DynamoDB: GetItem is unavailable', name: 'ProvisionedThroughputExceededException' } }],
      ['the people read', { fail: { service: 'dynamodb', ops: ['Query'], message: 'fake DynamoDB: Query is unavailable', name: 'ProvisionedThroughputExceededException' } }],
      ['the HR read', { cognitoFail: ['ListUsersInGroup'] }]] as const) {
      const x = setUp(C.adminA, world(), o as any);
      expect.soft([statusOf(x), bodyOf(x)], `${what} fails: 500`).toEqual([500, { error: 'Something went wrong' }]);
      const lines = logLines(x.calls);
      expect.soft(lines.filter((l) => l.includes(A)).length, `${what} fails: one log line names the company (${lines.join(' | ').slice(0, 400)})`).toBe(1);
      expect.soft(lines.join('\n'), `${what}: no error words reach a log line`).not.toMatch(/fake DynamoDB|fake Cognito/);
      expect.soft(JSON.stringify(bodyOf(x)), `${what}: no error words in the answer`).not.toMatch(/fake|unavailable/);
      expect.soft(lines.join('\n'), `${what}: no email in a log line`).not.toMatch(EMAIL);
    }
    // No email client, event bus or queue is ever used.
    for (const r of [plain, setUp(C.adminA, done)]) expect.soft(awsCalls(r).filter((c) => /postmark|events|eventbridge|sqs|sns|ses|lambda|http/i.test(c.service)).map((c) => c.service), 'no email or event').toEqual([]);
  });

  // ===================================================================================================== AC-A4 to AC-A9: Users and roles

  test('AC-A4 Users and roles lists for every company: a company with no modules and one with Onboarding only get 200 with their people in today\'s line shape; with Recruitment on the answer is as today', () => {
    once(); T();
    const w = world();
    const a = listOk(C.adminA, w, 'A\'s Administrator (no modules)');
    expect.soft(Object.keys(bodyOf(a) ?? {}), 'the answer is { people: [...] }').toEqual(['people']);
    expect.soft([...idsOf(a)].sort(), 'exactly A\'s people who are in the company').toEqual(LISTED_A.map((k) => SUB[k]).sort());
    for (const x of peopleOf(a)) expect.soft(Object.keys(x).sort(), `${x.id}: today's seven fields`).toEqual(LINE_FIELDS);
    expect.soft(lineOf(a, 'ownerA') && { name: lineOf(a, 'ownerA').name, email: lineOf(a, 'ownerA').email, roles: [...lineOf(a, 'ownerA').roles].sort() }, 'the first Administrator\'s line').toEqual({ name: nameOf('ownerA'), email: emailOf('ownerA'), roles: ['admin', HR] });
    nothingWritten('the list', a);
    const o = listOk(C.adminO, w, 'O\'s Administrator (Onboarding only)');
    expect.soft([...idsOf(o)].sort(), 'exactly O\'s people').toEqual([SUB.adminO, SUB.empO].sort());
    const r = listOk(C.adminR, w, 'R\'s Administrator (Recruitment on)');
    expect.soft([...idsOf(r)].sort(), 'R: exactly R\'s people').toEqual([SUB.adminR, SUB.hrR, SUB.empR, SUB.empTickR].sort());
    expect.soft(lineOf(r, 'empTickR' as Key)?.approve_offers, 'R: the tick shows as today').toBe(true);
    for (const x of peopleOf(r)) expect.soft(Object.keys(x).sort(), `${x.id}: today's seven fields`).toEqual(LINE_FIELDS);
  });

  test('AC-A5 Give HR: {"hr": true} with Recruitment off adds hr_staff once and writes one audit row; already HR is a quiet 200; no sign-in role is 409 NO_SIGN_IN_ROLE; an Administrator may give HR to themselves, with by and person_id both theirs', () => {
    once(); T(5);
    const w = world();
    const r = change(C.adminA, SUB.empA, { hr: true }, w);
    expect(statusOf(r), `give HR to A's employee: 200 (${say(r)})`).toBe(200);
    expect.soft(cognitoWrites(r).map((c) => [c.op, c.input?.GroupName, c.input?.Username, c.input?.UserPoolId]), 'exactly one add, of hr_staff, on that person, in the pool').toEqual([['AdminAddUserToGroup', HR, SUB.empA, POOL]]);
    expect.soft(groupsAfter(r, SUB.empA), 'the person\'s groups: before plus hr_staff').toEqual([...groupsIn(w, SUB.empA), HR].sort());
    const rows = accessRows(r.tables);
    expect.soft(rows.length, 'one audit row').toBe(1);
    expectHrRow('give', rows[0], A, SUB.empA, SUB.adminA, false, true);
    const puts = dynamoCalls(r).filter((c) => c.op === 'PutItem');
    expect.soft(puts.map((c) => [c.input?.TableName, c.input?.ConditionExpression]), 'the row goes to the company list with attribute_not_exists(pk)').toEqual([[TENANTS, 'attribute_not_exists(pk)']]);
    expect.soft(bodyOf(r)?.roles, 'the answer line\'s roles include hr_staff').toContain(HR);
    expect.soft(Object.keys(bodyOf(r) ?? {}).sort(), 'the answer is one line (today\'s seven fields)').toEqual(LINE_FIELDS);
    expect.soft(bodyOf(r), 'the answer equals the list line after the change').toEqual(lineOf(listOk(C.adminA, after(w, r), 'list after'), 'empA'));
    for (const u of w.users) if (u.sub !== SUB.empA) expect.soft(groupsAfter(r, u.sub), `${u.sub}: groups unchanged`).toEqual(groupsIn(w, u.sub));
    // Onboarding only, and with Recruitment on: the same.
    const o = change(C.adminO, SUB.empO, { hr: true }, w);
    expect.soft([statusOf(o), groupMoves(o)], 'O (Onboarding only): one add').toEqual([200, [`AdminAddUserToGroup ${HR} ${SUB.empO}`]]);
    const rr = change(C.adminR, SUB.empR, { hr: true }, w);
    expect.soft([statusOf(rr), groupMoves(rr)], 'R (Recruitment on): one add').toEqual([200, [`AdminAddUserToGroup ${HR} ${SUB.empR}`]]);
    expectHrRow('give in R', accessRows(rr.tables)[0], R, SUB.empR, SUB.adminR, false, true);
    // Already HR: 200 with the line, no write, no row.
    const already = change(C.adminA, SUB.hrA, { hr: true }, w);
    expect.soft([statusOf(already), bodyOf(already)?.id, bodyOf(already)?.roles], `already HR: 200 with the line (${say(already)})`).toEqual([200, SUB.hrA, [HR]]);
    nothingWritten('already HR', already);
    expect.soft(accessRows(already.tables), 'already HR: no row').toEqual([]);
    // No sign-in role: 409.
    for (const k of ['mgrA', 'guestA', 'tickOnlyA'] as Key[]) {
      const x = change(C.adminA, SUB[k], { hr: true }, w);
      expect.soft([statusOf(x), bodyOf(x)], `${k}: 409 NO_SIGN_IN_ROLE`).toEqual([409, { error: 'NO_SIGN_IN_ROLE' }]);
      nothingWritten(k, x);
    }
    // Not in the company: 404, as today.
    for (const k of ['disabledHrA', 'unconfirmedHrA', 'twoCoHrA', 'noMemberHrA'] as Key[]) {
      const x = change(C.adminA, SUB[k], { hr: true }, w);
      expect.soft(statusOf(x), `${k}: 404`).toBe(404);
      nothingWritten(k, x);
    }
    // HR given to the caller themselves (D-397.20): allowed, one add on the caller, the row names the caller as by and person_id.
    const self = change(C.adminA, SUB.adminA, { hr: true }, w);
    expect(statusOf(self), `A's Administrator gives themselves HR: 200 (${say(self)})`).toBe(200);
    expect.soft(groupMoves(self), 'exactly one add of hr_staff on the caller').toEqual([`AdminAddUserToGroup ${HR} ${SUB.adminA}`]);
    expectHrRow('self', accessRows(self.tables)[0], A, SUB.adminA, SUB.adminA, false, true);
    expect.soft(groupsAfter(self, SUB.adminA), 'admin stays, hr_staff added').toEqual(['admin', HR]);
  });

  test('AC-A6 Take HR: {"hr": false} on one of two HR holders removes hr_staff once with one row; on the only HR holder (themself or another) it is 409 LAST_HR with nothing written; an Administrator may take away their own HR while another holds it', () => {
    once(); T(5);
    const w = world();
    const r = change(C.adminA, SUB.hrA, { hr: false }, w);
    expect(statusOf(r), `take HR from A's second HR person: 200 (${say(r)})`).toBe(200);
    expect.soft(cognitoWrites(r).map((c) => [c.op, c.input?.GroupName, c.input?.Username]), 'exactly one remove, of hr_staff').toEqual([['AdminRemoveUserFromGroup', HR, SUB.hrA]]);
    expectHrRow('take', accessRows(r.tables)[0], A, SUB.hrA, SUB.adminA, true, false);
    expect.soft(accessRows(r.tables).length, 'one row').toBe(1);
    expect.soft(bodyOf(r)?.roles ?? ['?'], 'the answer line no longer holds hr_staff').not.toContain(HR);
    // The only HR holder: 409, by another Administrator and by themself.
    const one = hrOnly(['ownerA']);
    for (const [what, who] of [['A\'s Administrator on the first Administrator', C.adminA], ['the first Administrator on themself', C.ownerA]] as const) {
      const x = change(who, SUB.ownerA, { hr: false }, one);
      expect.soft([statusOf(x), bodyOf(x)], `${what}: 409 LAST_HR`).toEqual([409, { error: 'LAST_HR' }]);
      nothingWritten(what, x);
      expect.soft(accessRows(x.tables), `${what}: no row`).toEqual([]);
      expect.soft(groupsAfter(x, SUB.ownerA), `${what}: HR kept`).toEqual(['admin', HR]);
    }
    // HR sign-ins that are not in the company do not count as a second holder.
    const onlyHrA = hrOnly(['hrA']);
    const lone = change(C.adminA, SUB.hrA, { hr: false }, onlyHrA);
    expect.soft([statusOf(lone), bodyOf(lone)], 'the only counted holder, with disabled, unconfirmed, two-company, no-Member-row and company B HR sign-ins in the pool: 409 LAST_HR').toEqual([409, { error: 'LAST_HR' }]);
    nothingWritten('lone holder', lone);
    // An Administrator takes away their own HR while another holds it.
    const own = change(C.ownerA, SUB.ownerA, { hr: false }, w);
    expect(statusOf(own), `the first Administrator takes away their own HR, hrA keeps it: 200 (${say(own)})`).toBe(200);
    expect.soft(groupMoves(own), 'one remove on themself').toEqual([`AdminRemoveUserFromGroup ${HR} ${SUB.ownerA}`]);
    expectHrRow('own take', accessRows(own.tables)[0], A, SUB.ownerA, SUB.ownerA, true, false);
    expect.soft(groupsAfter(own, SUB.ownerA), 'admin stays').toEqual(['admin']);
    // After that, hrA is the last one.
    const next = change(C.ownerA, SUB.hrA, { hr: false }, after(w, own));
    expect.soft([statusOf(next), bodyOf(next)], 'then hrA is the last holder: 409 LAST_HR').toEqual([409, { error: 'LAST_HR' }]);
    // Not HR already: quiet 200, no write.
    const none = change(C.adminA, SUB.empA, { hr: false }, w);
    expect.soft([statusOf(none), bodyOf(none)?.id], 'not HR: 200 with the line').toEqual([200, SUB.empA]);
    nothingWritten('not HR', none);
  });

  test('AC-A7 The tick stays Recruitment-only: {"approve_offers"} with Recruitment off gets today\'s module refusal with no pool call; with Recruitment on it behaves exactly as today', () => {
    once(); T(3);
    const w = world();
    for (const [what, who, id] of [['A (no modules)', C.adminA, SUB.empA], ['O (Onboarding only)', C.adminO, SUB.empO]] as const) {
      for (const want of [true, false]) {
        const x = change(who, id, { approve_offers: want }, w);
        expect.soft([statusOf(x), bodyOf(x)], `${what}, approve_offers ${want}: 403`).toEqual([403, FORBIDDEN]);
        expect.soft(cognitoCalls(x).map((c) => c.op), `${what}, approve_offers ${want}: no pool call`).toEqual([]);
        expect.soft(awsCalls(x).filter((c) => !modulesRead(c)).map((c) => `${c.service} ${c.op}`), `${what}: at most the card read`).toEqual([]);
        nothingWritten(`${what} ${want}`, x);
      }
    }
    // Recruitment on: give and take the tick as today.
    const g = change(C.adminR, SUB.empR, { approve_offers: true }, w);
    expect(statusOf(g), `R gives the tick: 200 (${say(g)})`).toBe(200);
    expect.soft(groupMoves(g), 'one add of the tick').toEqual([`AdminAddUserToGroup ${TICK} ${SUB.empR}`]);
    const gr = accessRows(g.tables)[0] ?? {};
    expect.soft(Object.keys(gr).sort(), 'today\'s audit row: tick, not role').toEqual(['at', 'by', 'from', 'person_id', 'pk', 'sk', 'tenant_id', 'tick', 'to']);
    expect.soft([gr['tick'], gr['from'], gr['to'], gr['by'], gr['tenant_id']], 'its values').toEqual([TICK, false, true, SUB.adminR, R]);
    expect.soft(bodyOf(g)?.approve_offers, 'the answer line shows the tick').toBe(true);
    const t = change(C.adminR, SUB.empTickR, { approve_offers: false }, w);
    expect.soft([statusOf(t), groupMoves(t)], 'R takes the tick away: one remove').toEqual([200, [`AdminRemoveUserFromGroup ${TICK} ${SUB.empTickR}`]]);
    const q = change(C.adminR, SUB.empTickR, { approve_offers: true }, w);
    expect.soft([statusOf(q), bodyOf(q)?.approve_offers], 'already ticked: quiet 200').toEqual([200, true]);
    nothingWritten('already ticked', q);
  });

  test('AC-A8 Body and groups (company with Recruitment): both keys, hr not a boolean, any other key, an empty object or not JSON are 400 with no pool write; across the suite only hr_staff and the tick move, admin never', () => {
    once(); T(4);
    const w = world();
    const bodies: [string, unknown, string | null | undefined][] = [
      ['both keys', { hr: true, approve_offers: true }, undefined], ['both keys, false', { hr: false, approve_offers: false }, undefined],
      ['hr a string', { hr: 'true' }, undefined], ['hr a number', { hr: 1 }, undefined], ['hr null', { hr: null }, undefined], ['hr a list', { hr: [true] }, undefined],
      ['role', { role: 'admin' }, undefined], ['groups', { groups: ['admin'] }, undefined], ['admin', { admin: true }, undefined], ['tenant_id', { tenant_id: R }, undefined],
      ['group', { group: 'admin' }, undefined], ['hr with a group', { hr: true, group: 'admin' }, undefined], ['hr with a role', { hr: true, role: 'admin' }, undefined],
      ['hr with tenant_id', { hr: true, tenant_id: A }, undefined], ['an empty object', {}, undefined], ['not JSON', undefined, '{hr: true'], ['no body', undefined, null],
      ['a list', [{ hr: true }], undefined], ['JSON null', undefined, 'null'],
    ];
    for (const [what, body, raw] of bodies) {
      for (const k of ['empR', 'adminR'] as Key[]) {
        const x = change(C.adminR, SUB[k], body, w, raw === undefined ? {} : { rawBody: raw });
        expect.soft(statusOf(x), `${what} on ${k}: 400 (${say(x)})`).toBe(400);
        nothingWritten(`${what} on ${k}`, x);
      }
    }
    // The groups: a sweep of every kind of change, including on Administrators. Only hr_staff and the tick ever move; admin never.
    const sweep: Run[] = [];
    let cur = world();
    for (const [who, k, body] of [
      [C.adminR, 'empR', { hr: true }], [C.adminR, 'empR', { hr: false }], [C.adminR, 'adminR', { hr: false }], [C.adminR, 'adminR', { hr: true }],
      [C.adminR, 'empR', { approve_offers: true }], [C.adminR, 'adminR', { approve_offers: true }], [C.adminR, 'adminR', { admin: false }], [C.adminR, 'adminR', { role: 'employee' }],
      [C.adminR, 'hrR', { hr: false }], [C.adminR, 'empTickR', { approve_offers: false }],
    ] as [typeof C.adminR, Key, unknown][]) {
      const x = change(who, SUB[k], body, cur);
      sweep.push(x);
      if (statusOf(x) === 200) cur = after(cur, x);
    }
    const moved = sweep.flatMap((x) => cognitoCalls(x).filter((c) => /^Admin(AddUserToGroup|RemoveUserFromGroup)$/.test(c.op ?? '')).map((c) => String(c.input?.GroupName)));
    expect.soft([...new Set(moved)].filter((g) => !MOVABLE.includes(g)), 'only hr_staff and perm-approve-offers move').toEqual([]);
    expect.soft(moved.includes('admin'), 'admin never moves').toBe(false);
    for (const k of ['adminR'] as Key[]) expect.soft(((cur.users.find((u) => u.sub === SUB[k])?.groups ?? []) as string[]).includes('admin'), `${k} is still an Administrator`).toBe(true);
  });

  test('AC-A8 Body and groups (company without Recruitment): the same bodies are 400 with no pool write, before any module check', () => {
    once(); T(3);
    const w = world();
    const bodies: [string, unknown, string | null | undefined][] = [
      ['both keys', { hr: true, approve_offers: true }, undefined], ['hr a string', { hr: 'true' }, undefined], ['hr null', { hr: null }, undefined],
      ['role', { role: 'admin' }, undefined], ['groups', { groups: ['admin'] }, undefined], ['admin', { admin: true }, undefined], ['tenant_id', { tenant_id: A }, undefined],
      ['group', { group: 'admin' }, undefined], ['an empty object', {}, undefined], ['not JSON', undefined, '{hr: true'],
    ];
    for (const [what, body, raw] of bodies) {
      const x = change(C.adminA, SUB.empA, body, w, raw === undefined ? {} : { rawBody: raw });
      expect.soft(statusOf(x), `A (no modules), ${what}: 400 (${say(x)})`).toBe(400);
      nothingWritten(`A, ${what}`, x);
    }
  });

  test('AC-A9 Company B walk: B\'s list holds none of A\'s people; {"hr"} on A\'s person is 404 with nothing changed; B\'s set-up read with A all done and B nothing answers all no; nothing of A in any B answer; walk rows for the set-up read and the hr change', () => {
    once(); T(4);
    // A has everything done (details, logo, colour, people, two HR people); B has nothing (one HR person: hrB2 is an employee here).
    const done = world({ cards: { [A]: card(A, DONE_CARD), [B]: card(B) }, people: [personRow(A, 1), personRow(A, 2)], groups: { hrB2: ['employee'] } });
    const aText = [A, 'Sunbird Bakery', ...A_KEYS.flatMap((k) => [SUB[k], emailOf(k), nameOf(k)])];
    const bl = listOk(C.adminB, done, 'B\'s Administrator');
    expect.soft([...idsOf(bl)].sort(), 'B\'s list: exactly B\'s people').toEqual(LISTED_B.map((k) => SUB[k]).sort());
    const bs = setUpOk(C.adminB, done, 'B\'s set-up read');
    expect.soft(facts(bs), 'B\'s facts: all no').toEqual({ details: false, logo: false, colour: false, people: false, hr: false });
    const as = setUpOk(C.adminA, done, 'A\'s set-up read');
    expect.soft(facts(as), 'A\'s facts: all yes (the same world)').toEqual({ details: true, logo: true, colour: true, people: true, hr: true });
    const tries: Run[] = [];
    for (const [k, want] of [['empA', true], ['hrA', false], ['ownerA', false], ['adminA', true]] as [Key, boolean][]) {
      const x = change(C.adminB, SUB[k], { hr: want }, done);
      tries.push(x);
      expect.soft([statusOf(x), bodyOf(x)], `B's Administrator, {"hr": ${want}} on A's ${k}: 404`).toEqual([404, { error: 'Not found' }]);
      nothingWritten(`B on A's ${k}`, x);
      expect.soft(groupsAfter(x, SUB[k]), `A's ${k}: groups unchanged`).toEqual(groupsIn(done, SUB[k]));
      expect.soft(accessRows(x.tables), 'no audit row').toEqual([]);
    }
    const ghost = change(C.adminB, 'sub-n397-nobody-at-all', { hr: true }, done);
    expect.soft(bodyOf(tries[0]!), 'the same answer as an unknown id').toEqual(bodyOf(ghost));
    for (const x of [bl, bs, ...tries]) {
      const text = JSON.stringify(bodyOf(x));
      for (const v of aText) expect.soft(text.includes(v), `nothing of A in a B answer (${v})`).toBe(false);
    }
    // A's Administrator on B's people: 404.
    const ab = change(C.adminA, SUB.hrB, { hr: false }, done);
    expect.soft(statusOf(ab), 'A on B\'s HR person: 404').toBe(404);
    nothingWritten('A on B', ab);
    // Walk rows (scripts/tenancy/ten-04-rows.json).
    const walk = JSON.parse(readFileSync(join(REPO, 'scripts', 'tenancy', 'ten-04-rows.json'), 'utf8')) as Record<string, any>;
    expect.soft(walk['GET /v1/admin/company/set-up']?.kind, 'a walk row for the set-up read, kind list').toBe('list');
    const hrRow = walk['PUT /v1/admin/company/offer-approvers/{personId}'];
    expect.soft([hrRow?.kind, hrRow?.ids, Object.keys(hrRow?.body ?? {}), typeof hrRow?.body?.hr, hrRow?.read?.op], 'the change\'s walk row: by id, a person, the hr body, read back with the list (T-397A.2)')
      .toEqual(['byId', { personId: 'user' }, ['hr'], 'boolean', 'GET /v1/admin/company/offer-approvers']);
  });

  // ===================================================================================================== AC-A10 and AC-A11

  test('AC-A10 Paused: {"hr"} gets 403 Company paused with no write (guard, as NH-395)', () => {
    once(); T();
    const w = world({ cards: { [A]: card(A, { status: 'PAUSED' }), [R]: card(R, { status: 'PAUSED' }) } });
    for (const [what, who, id] of [['A', C.pausedAdminA, SUB.empA], ['A, own line', C.pausedOwnerA, SUB.ownerA], ['R', callerOf('adminR', { paused: 'true' }), SUB.empR]] as const) {
      for (const want of [true, false]) {
        const x = change(who, id, { hr: want }, w);
        expect.soft([statusOf(x), bodyOf(x)], `${what}, {"hr": ${want}}: 403 Company paused`).toEqual([403, PAUSED]);
        nothingWritten(`${what} ${want}`, x);
      }
    }
  });

  test('AC-A10 Paused: the Users and roles list and the set-up read still answer 200', () => {
    once(); T();
    const w = world({ cards: { [A]: card(A, { status: 'PAUSED' }), [R]: card(R, { status: 'PAUSED' }) } });
    const l = list(C.pausedAdminA, w);
    expect.soft([statusOf(l), [...idsOf(l)].sort()], `a paused company's list: 200 with its people (${say(l)})`).toEqual([200, LISTED_A.map((k) => SUB[k]).sort()]);
    const lr = list(callerOf('adminR', { paused: 'true' }), w);
    expect.soft(statusOf(lr), `R paused (its card no longer ACTIVE): 200 (${say(lr)})`).toBe(200);
    const s = setUp(C.pausedAdminA, w);
    expect.soft([statusOf(s), Object.keys(bodyOf(s) ?? {}).sort()], `a paused company's set-up read: 200 (${say(s)})`).toEqual([200, FIVE]);
    for (const x of [l, lr, s]) nothingWritten('a paused look', x);
  });

  test('AC-A11 Put back: when the audit row of an hr change is refused, the group change is reversed and the answer is 500; a failed reversal logs one line with ids and error names only', () => {
    once(); T(4);
    const w = world();
    const rowFails = { service: 'dynamodb', ops: ['PutItem'], message: 'fake DynamoDB: PutItem is unavailable', name: 'ConditionalCheckFailedException' };
    const g = change(C.adminA, SUB.empA, { hr: true }, w, { fail: rowFails });
    expect.soft([statusOf(g), bodyOf(g)], `give, the row fails: 500 (${say(g)})`).toEqual([500, { error: 'Something went wrong' }]);
    expect.soft(groupMoves(g), 'added, then removed again').toEqual([`AdminAddUserToGroup ${HR} ${SUB.empA}`, `AdminRemoveUserFromGroup ${HR} ${SUB.empA}`]);
    expect.soft(groupsAfter(g, SUB.empA), 'nothing left changed').toEqual(groupsIn(w, SUB.empA));
    expect.soft(accessRows(g.tables), 'no audit row').toEqual([]);
    const t = change(C.adminA, SUB.hrA, { hr: false }, w, { fail: rowFails });
    expect.soft([statusOf(t), bodyOf(t)], `take, the row fails: 500 (${say(t)})`).toEqual([500, { error: 'Something went wrong' }]);
    expect.soft(groupMoves(t), 'removed, then added again').toEqual([`AdminRemoveUserFromGroup ${HR} ${SUB.hrA}`, `AdminAddUserToGroup ${HR} ${SUB.hrA}`]);
    expect.soft(groupsAfter(t, SUB.hrA), 'HR is back').toEqual(groupsIn(w, SUB.hrA));
    for (const [what, k, want, backOp] of [['give', 'empA', true, 'AdminRemoveUserFromGroup'], ['take', 'hrA', false, 'AdminAddUserToGroup']] as [string, Key, boolean, string][]) {
      const x = change(C.adminA, SUB[k], { hr: want }, w, { fail: rowFails, cognitoFail: [backOp] });
      expect.soft(statusOf(x), `${what}, the row and the put-back fail: 500 (${say(x)})`).toBe(500);
      expect.soft(accessRows(x.tables), `${what}: no audit row`).toEqual([]);
      const lines = logLines(x.calls);
      const naming = lines.filter((l) => l.includes(A) && l.includes(SUB[k]));
      expect.soft(naming.length, `${what}: exactly one log line names the company id and the person id (${lines.join(' | ').slice(0, 500)})`).toBe(1);
      expect.soft(naming.join(' '), `${what}: the line holds the error names`).toMatch(/ConditionalCheckFailedException/);
      const text = lines.join('\n');
      for (const p of Object.keys(PEOPLE) as Key[]) for (const v of [nameOf(p), emailOf(p)]) expect.soft(text.includes(v), `${what}: no log line holds ${v}`).toBe(false);
      expect.soft(text, `${what}: no error words in a log line`).not.toMatch(/fake DynamoDB|fake Cognito/);
    }
  });

  // ===================================================================================================== AC-A12 Permissions

  test('AC-A12 Permissions: the new role holds exactly the A3 lines; the key read list gains exactly that role; one GET route with the Cognito authoriser and a permission for that path; the log group listed; OpenAPI; the adminOfferApprovers role and every other role unchanged; the declaration matches; the permission check passes', () => {
    once(); T(10);
    const all = blocks(tfFiles(), 'resource');
    const pins = (...a: string[]) => JSON.parse(execFileSync('node', [join(__dirname, 'support', 'pins', 'pins.mjs'), 'iam', '--root', REPO, ...a], { cwd: REPO, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }));
    const iam = pins();
    const fn = all.find((b) => b.labels[0] === 'aws_lambda_function' && /function_name\s*=\s*"companySetUp"/.test(b.body));
    expect(fn, 'a function named companySetUp').toBeTruthy();
    const fb = stripComments(fn!.body);
    expect.soft(/runtime\s*=\s*"nodejs22\.x"/.test(fb), 'Node 22').toBe(true);
    const settings = Object.fromEntries([...fb.matchAll(/^\s*([A-Z_]+)\s*=\s*(\S+)\s*$/gm)].map((m) => [m[1], m[2]]));
    expect.soft({ TENANTS_TABLE: settings['TENANTS_TABLE'], CORE_PEOPLE_TABLE: settings['CORE_PEOPLE_TABLE'], COGNITO_POOL_ID: settings['COGNITO_POOL_ID'], LEGACY_TENANT_ID: settings['LEGACY_TENANT_ID'] }, 'its four settings')
      .toEqual({ TENANTS_TABLE: 'aws_dynamodb_table.tenants.name', CORE_PEOPLE_TABLE: 'aws_dynamodb_table.core_people.name', COGNITO_POOL_ID: 'aws_cognito_user_pool.naleko_dev.id', LEGACY_TENANT_ID: 'var.legacy_tenant_id' });
    const roleLabel = /role\s*=\s*aws_iam_role\.([\w-]+)\.arn/.exec(fb)?.[1] ?? '';
    const roleBody = stripComments(all.find((b) => b.labels[0] === 'aws_iam_role' && b.labels[1] === roleLabel)?.body ?? '');
    expect.soft(/name\s*=\s*"naleko-companySetUp-role"/.test(roleBody), 'its own role naleko-companySetUp-role').toBe(true);
    expect.soft(all.filter((b) => b.labels[0] === 'aws_lambda_function' && new RegExp(`aws_iam_role\\.${roleLabel}\\.arn`).test(b.body)).map((b) => b.labels[1]), 'no other function uses the role').toEqual([fn!.labels[1]]);
    const onRole = (k: string) => (iam.owners[k].lines ?? []).some((l: string) => new RegExp(`role = aws_iam_role\\.${roleLabel}\\.(name|id)$`).test(l));
    const policyOwners = Object.keys(iam.owners).filter((k) => /aws_iam_role_policy(_attachment)?\./.test(k) && onRole(k));
    expect(policyOwners.length, `one policy on the role (${policyOwners.join(', ')})`).toBe(1);
    const lines: string[] = (iam.owners[policyOwners[0]!].lines ?? []).filter((l: string) => /^(Allow|Deny) /.test(l)).sort();
    const LOG = 'arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/companySetUp:*';
    expect(lines, 'exactly the A3 lines').toEqual([
      'Allow cognito-idp:ListUsersInGroup aws_cognito_user_pool.naleko_dev.arn null',
      'Allow dynamodb:GetItem aws_dynamodb_table.tenants.arn null',
      'Allow dynamodb:Query ${aws_dynamodb_table.core_people.arn}/index/by_company null',
      'Allow dynamodb:Query aws_dynamodb_table.tenants.arn null',
      `Allow logs:CreateLogGroup ${LOG} null`, `Allow logs:CreateLogStream ${LOG} null`, `Allow logs:PutLogEvents ${LOG} null`,
      'Allow xray:PutTelemetryRecords * null', 'Allow xray:PutTraceSegments * null',
    ].sort());
    // The key: once on dynamodb_read_role_arns, not on allowed_role_arns.
    const kms = Object.entries(iam.owners).find(([k]) => /module\.kms_pii$/.test(k))?.[1] as { lines?: string[] } | undefined;
    const listOf = (o: { lines?: string[] } | undefined, name: string) => ((o?.lines ?? []).find((l) => l.startsWith(`${name} = [`)) ?? '').replace(/^[^[]*\[|\]$/g, '').split(',').map((x) => x.trim()).filter(Boolean);
    const roleArn = `aws_iam_role.${roleLabel}.arn`;
    expect.soft(listOf(kms, 'dynamodb_read_role_arns').filter((x) => x === roleArn).length, 'once on the key\'s read list').toBe(1);
    expect.soft(listOf(kms, 'allowed_role_arns').includes(roleArn), 'not on the key\'s encrypt list').toBe(false);
    // The route, its integration and its permission.
    const integ = all.filter((b) => b.labels[0] === 'aws_apigatewayv2_integration' && b.body.includes(`aws_lambda_function.${fn!.labels[1]}.invoke_arn`));
    expect(integ.length, 'one integration').toBe(1);
    expect.soft(/api_id\s*=\s*aws_apigatewayv2_api\.employees_api\.id/.test(integ[0]!.body), 'on the employees API').toBe(true);
    const routes = all.filter((b) => b.labels[0] === 'aws_apigatewayv2_route' && b.body.includes(`aws_apigatewayv2_integration.${integ[0]!.labels[1]}.id`));
    expect.soft(routes.map((b) => /route_key\s*=\s*"([^"]+)"/.exec(b.body)?.[1]), 'exactly one route').toEqual(['GET /v1/admin/company/set-up']);
    for (const r of routes) expect.soft(/api_id\s*=\s*aws_apigatewayv2_api\.employees_api\.id/.test(r.body) && /authorization_type\s*=\s*"JWT"/.test(r.body) && /authorizer_id\s*=\s*aws_apigatewayv2_authorizer\.employees_api_cognito\.id/.test(r.body), 'employees API, Cognito authoriser').toBe(true);
    const perms = all.filter((b) => b.labels[0] === 'aws_lambda_permission' && b.body.includes(`aws_lambda_function.${fn!.labels[1]}.`));
    const src = perms.map((b) => /source_arn\s*=\s*"([^"]+)"/.exec(b.body)?.[1] ?? '');
    expect.soft(src.length === 1 && src[0]!.startsWith('${aws_apigatewayv2_api.employees_api.execution_arn}/') && src[0]!.endsWith('/v1/admin/company/set-up'), `one invoke permission, scoped to that path (${src.join(', ')})`).toBe(true);
    expect.soft(all.filter((b) => /^(aws_lambda_function_url|aws_lambda_event_source_mapping)$/.test(b.labels[0]!) && b.body.includes(fn!.labels[1]!)).length, 'no function URL or event source').toBe(0);
    expect.soft(stripComments(readFileSync(join(REPO, 'infra', 'cloudwatch.tf'), 'utf8')).match(/"\/aws\/lambda\/companySetUp"/g)?.length ?? 0, 'its log group is on the list in cloudwatch.tf, once').toBe(1);
    // The new file never says "modules" (mod-01 AC-7 reads that word as a writer of the modules attribute).
    expect.soft(/\bmodules\b/i.test(readFileSync(join(REPO, 'lambda', 'companySetUp', 'index.mjs'), 'utf8')), 'the word "modules" is not in lambda/companySetUp/index.mjs').toBe(false);
    // OpenAPI: the new route and the hr body; the types file carries both.
    const api = yamlLoad(readFileSync(join(REPO, 'api', 'openapi.yaml'), 'utf8')) as any;
    const g = api?.paths?.['/v1/admin/company/set-up']?.get;
    expect.soft([g?.['x-tenant'], g?.['x-roles']], 'OpenAPI GET /v1/admin/company/set-up: company from the sign-in, Administrators').toEqual(['token', ['admin']]);
    const putOp = api?.paths?.['/v1/admin/company/offer-approvers/{personId}']?.put;
    expect.soft(/"hr":\{"type":"boolean"\}/.test(JSON.stringify(putOp?.requestBody ?? {})), 'OpenAPI: the PUT body names hr as a boolean').toBe(true);
    const dts = readFileSync(join(REPO, 'pepla-web', 'src', 'app', 'core', 'api', 'openapi.d.ts'), 'utf8');
    expect.soft(dts.includes('"/v1/admin/company/set-up"'), 'openapi.d.ts has the new route').toBe(true);
    expect.soft(/PUT_v1_admin_company_offer_approvers_personId: \{[\s\S]*?\bhr\??: boolean[\s\S]*?\n {4}\};/.test(dts), 'openapi.d.ts: the PUT body has hr: boolean').toBe(true);
    // The declaration is the card's.
    const declared = JSON.parse(readFileSync(join(__dirname, 'allow', 'nh-397.json'), 'utf8')) as { card: string; iam: { role: string; line: string }[] };
    expect(declared.card, 'allow/nh-397.json is the card\'s').toBe('nh-397');
    expect.soft(declared.iam.filter((x) => /aws_iam_role_policy\./.test(x.role) && /^(Allow|Deny) /.test(x.line)).map((x) => x.line).sort(), 'the declaration holds exactly the A3 lines').toEqual(lines);
    // On the pull request that brings the card in: nothing else changed, and the guarded checks pass.
    const base = baseCommit();
    if (!landing(base)) return;
    const was = pins('--at', base);
    const isNew = (k: string) => new RegExp(`\\.${roleLabel}$`).test(k) || new RegExp(`\\.${fn!.labels[1]}$`).test(k) || k.endsWith(`.${routes[0]?.labels[1]}`) || k.endsWith(`.${perms[0]?.labels[1]}`) || k.endsWith(`.${integ[0]?.labels[1]}`);
    const changed = [...new Set([...Object.keys(was.owners), ...Object.keys(iam.owners)])].filter((k) => !isNew(k) && JSON.stringify(was.owners[k] ?? null) !== JSON.stringify(iam.owners[k] ?? null));
    const kmsKey = Object.keys(iam.owners).find((k) => /module\.kms_pii$/.test(k)) ?? '';
    expect.soft(changed.filter((k) => k !== kmsKey), 'no other role, policy, route or permission changed (the adminOfferApprovers role included)').toEqual([]);
    const before = listOf(was.owners[kmsKey], 'dynamodb_read_role_arns');
    const now = listOf(iam.owners[kmsKey], 'dynamodb_read_role_arns');
    const i = now.indexOf(roleArn);
    expect.soft(i >= 0 ? [...now.slice(0, i), ...now.slice(i + 1)] : now, 'the key read list gains exactly that role and nothing else').toEqual(before);
    expect.soft(JSON.stringify((was.owners[kmsKey]?.lines ?? []).filter((l: string) => !l.startsWith('dynamodb_read_role_arns ='))), 'nothing else on the key moves').toBe(JSON.stringify((iam.owners[kmsKey]?.lines ?? []).filter((l: string) => !l.startsWith('dynamodb_read_role_arns ='))));
    // The pins check through NH-413's helper (deepens a shallow checkout, time for a busy shard); the status must be 0, as everywhere.
    const check = runPinsCheck(REPO);
    expect(check.timedOut, `the pins check ran to the end (${check.ms} ms)`).toBe(false);
    expect([check.status, check.output.match(/ok: every guarded change is declared exactly/)?.[0]], `every guarded change is declared exactly:\n${check.output.slice(-1200)}`).toEqual([0, 'ok: every guarded change is declared exactly']);
    let perm = { status: 0, out: '' };
    try { perm.out = execFileSync('python3', [join(REPO, 'scripts', 'ci', 'check-permissions.py'), '--mode', 'enforce', '--base-ref', base], { cwd: REPO, encoding: 'utf8', stdio: 'pipe', maxBuffer: 64 * 1024 * 1024 }); } catch (e) {
      const err = e as { status?: number; stdout?: string; stderr?: string };
      perm = { status: err.status ?? 1, out: `${err.stdout ?? ''}${err.stderr ?? ''}` };
    }
    expect(perm.status, `scripts/ci/check-permissions.py --mode enforce passes:\n${perm.out.slice(-1200)}`).toBe(0);
  });
});

const git = (...a: string[]): string => execFileSync('git', a, { cwd: REPO, encoding: 'utf8', stdio: 'pipe', maxBuffer: 64 * 1024 * 1024 });
function gitOk(base: string, path: string): boolean {
  try { execFileSync('git', ['cat-file', '-e', `${base}:${path}`], { cwd: REPO, stdio: 'pipe' }); return true; } catch { return false; }
}
/** The pull request that brings companySetUp in: the base has no lambda/companySetUp/index.mjs, this tree has it. */
const landing = (base: string): boolean => !gitOk(base, 'lambda/companySetUp/index.mjs') && existsSync(join(REPO, 'lambda', 'companySetUp', 'index.mjs'));
function baseCommit(): string {
  const g = (...a: string[]) => git(...a).trim();
  for (const ref of ['origin/develop', 'develop']) { try { return g('merge-base', 'HEAD', ref); } catch { /* next */ } }
  if (process.env['GITHUB_ACTIONS'] === 'true') {
    try { g('rev-parse', '--verify', '-q', 'HEAD^1'); } catch { g('fetch', '--no-tags', '--quiet', '--depth=2', 'origin', process.env['GITHUB_SHA'] ?? g('rev-parse', 'HEAD')); }
    try { return g('rev-parse', 'HEAD^1'); } catch { /* none */ }
  }
  throw new Error('develop is not known (git merge-base HEAD origin/develop): no base');
}

// ---------------------------------------------------------------- AC-A13 On pepla-dev (judged after merge)

test('AC-A13 @pepla-dev Company B\'s Administrator: the set-up read is 200 with five booleans; the Users and roles list is 200 with none of company A\'s seeded emails; the tick on a B person gets the module refusal; nothing changes', async ({ page, signIn }, testInfo) => {
  test.skip(!ON_DEV, 'Runs on pepla-dev only: the other criteria hold the rest before merge.');
  test.skip(testInfo.project.name !== 'desktop-1280', 'Runs once per dev run, at desktop.');
  test.setTimeout(5 * 60_000);
  const adminB = { email: process.env['E2E_ADMIN_B_EMAIL'] ?? '', password: process.env['E2E_ADMIN_B_PASSWORD'] ?? '' };
  expect(adminB.email && adminB.password, 'E2E_ADMIN_B (admin-b, company B\'s Administrator) is set').toBeTruthy();
  const aEmails = ['E2E_HR_EMAIL', 'E2E_EMP_EMAIL', 'E2E_TF_EMAIL', 'E2E_IT_EMAIL', 'E2E_GUEST_EMAIL', 'E2E_MANAGER_EMAIL', 'E2E_HR_NOTICK_EMAIL', 'E2E_APPROVER_EMAIL', 'E2E_OFFER_TICK_EMAIL']
    .map((k) => (process.env[k] ?? '').toLowerCase()).filter(Boolean);
  expect(aEmails.length, 'company A\'s seeded logins are set (at least HR and employee)').toBeGreaterThanOrEqual(2);
  const envText = readFileSync(join(__dirname, '..', '..', 'src', 'environments', 'environment.ts'), 'utf8');
  const api = /employeesApiUrl\s*:\s*['"]([^'"]+)['"]/.exec(envText)?.[1]?.replace(/\/+$/, '');
  expect(api, 'environment.ts names employeesApiUrl').toBeTruthy();
  let token = '';
  const listen = async (r: import('@playwright/test').Response) => {
    if (!/cognito-idp\.[a-z0-9-]+\.amazonaws\.com/.test(r.url()) || r.request().method() !== 'POST') return;
    try { const b = (await r.json()) as { AuthenticationResult?: { IdToken?: string } }; if (b.AuthenticationResult?.IdToken) token = b.AuthenticationResult.IdToken; } catch { /* not JSON */ }
  };
  page.on('response', listen);
  await forgetSignIn(page);
  await signIn.open();
  await signIn.signInAs(adminB);
  await expect.poll(() => token, { message: 'Cognito hands admin-b an ID token', timeout: 30_000 }).not.toBe('');
  page.off('response', listen);
  const send = async (method: 'GET' | 'PUT', path: string, data?: unknown) => {
    const r = await page.request.fetch(`${api}${path}`, { method, headers: { Authorization: `Bearer ${token}`, ...(data === undefined ? {} : { 'Content-Type': 'application/json' }) }, ...(data === undefined ? {} : { data }) });
    const text = await r.text().catch(() => '');
    let body: any = null; try { body = JSON.parse(text); } catch { /* not JSON */ }
    return { status: r.status(), body, text };
  };
  const s = await send('GET', '/v1/admin/company/set-up');
  expect.soft(s.status, `the set-up read (${s.text.slice(0, 300)})`).toBe(200);
  expect.soft(Object.keys(s.body ?? {}).sort(), 'exactly the five facts').toEqual(FIVE);
  expect.soft(Object.values(s.body ?? {}).every((v) => typeof v === 'boolean'), 'each a boolean').toBe(true);
  const l = await send('GET', '/v1/admin/company/offer-approvers');
  expect(l.status, `the Users and roles list (${l.text.slice(0, 300)})`).toBe(200);
  const people: any[] = Array.isArray(l.body?.people) ? l.body.people : [];
  const emails = people.map((x) => String(x.email ?? '').toLowerCase());
  expect.soft(emails, 'admin-b is on company B\'s list').toContain(adminB.email.toLowerCase());
  for (const e of aEmails) expect.soft(emails.includes(e), 'none of company A\'s seeded logins is on B\'s list').toBe(false);
  // The tick on a B person: the module refusal (B has Onboarding only). The body asks for what the person already has, so even a wrong build changes nothing.
  const target = people.find((x) => String(x.email ?? '').toLowerCase() === adminB.email.toLowerCase()) ?? people[0];
  expect(target, 'a B person to aim at').toBeTruthy();
  const t = await send('PUT', `/v1/admin/company/offer-approvers/${encodeURIComponent(String(target.id))}`, { approve_offers: Boolean(target.approve_offers) });
  expect.soft([t.status, t.body], 'the tick in company B (no Recruitment): the module refusal').toEqual([403, { error: 'Forbidden' }]);
});
