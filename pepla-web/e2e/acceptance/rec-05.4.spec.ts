import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import type { CognitoFake, FakeAccount } from './support/cognito-fake';
import { EmployeesFake } from './support/employees-fake';
import { ON_DEV, expect, test, test as base, type SignInPage } from './support/fixtures';
import { forgetSignIn } from './support/sign-in-again';
import { navHeadings, navItems, navLabels, openNav } from './support/mod-02/shell-snapshot';
import { ApproversFake, SERVER_WORDS, type Line } from './support/rec-05.4/approvers-fake';
import { STACKS, filesOf, kmsList, lambdaNamed, policyLines, resourcesOf, roleResourceOf, settingsOf, squash, valueOf } from './support/rec-04/iam';
import { INFRA, attributes, blocks, stripComments } from './support/infra-harness';
import {
  A, B, C, DEV_OLD_GROUPS, LISTED_A, LISTED_B, NOT_LISTED_A, OLD_GROUPS, PEOPLE, PERMS, ROLES, SUB, TENANTS, TICK,
  accessRows, after, awsCalls, bodyOf, cognitoCalls, cognitoWrites, describe, dynamoCalls, emailOf, groupsAfter, groupsIn, isModulesRead, list,
  logLines, manyEmployees, nameOf, phoneOf, set, statusOf, STAFF_NO, tableWrites, world, type Key, type RunOut, type World, type Caller,
} from './support/rec-05.4/world';
import { FORGED_HEADERS_A, FORGED_QUERY_A } from './support/rec-05.4/forged';

/**
 * REC-05.4 (NH-326) · A screen to give someone the Approve offers tick. Child lock rec-05.4.
 * Spec: /mnt/project-files/onboarding-cards/specs/NH-326.md (passed spec check rounds 1 and 2). Notes and the test writer's choices:
 * cards/rec-05.4.md.
 *
 * AC-1 to AC-7 run the real handler lambda/adminOfferApprovers once per call in a fresh Node process against a fake AWS
 * (support/rec-05.4/fake-aws). AC-8 reads infra/ as text. AC-9 to AC-15 are the screen, with a stand-in for the two new routes in the
 * browser (support/rec-05.4/approvers-fake.ts). AC-16 runs on pepla-dev only. Nothing here calls AWS, Bedrock or any paid AI service.
 *
 * Expected on today's develop: every line fails (no handler file, no Terraform, no page). The AC-2 lines also prove the route exists
 * for an Admin, so they cannot pass on develop by the route being absent.
 */

const once = (projectName: string) => {
  test.skip(ON_DEV, 'No-backend run only: it runs the code against a fake AWS or reads files.');
  test.skip(projectName !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
};

const FIELDS = ['approve_offers', 'approve_offers_locked', 'email', 'id', 'name', 'roles', 'ticks'];
const FORBIDDEN = { error: 'Forbidden' };
const NO_SIGN_IN_ROLE = { error: 'NO_SIGN_IN_ROLE' };
const OLDER_ACCESS = { error: 'OLDER_ACCESS' };

const peopleOf = (r: RunOut): any[] => (Array.isArray(bodyOf(r)?.people) ? bodyOf(r).people : []);
const idsOf = (r: RunOut): string[] => peopleOf(r).map((p) => p.id);
const lineOf = (r: RunOut, k: Key) => peopleOf(r).find((p) => p.id === SUB[k]);
const ok = (r: RunOut) => statusOf(r) === 200 && !r.error;
/** A list for A's Admin that must work (the route exists): checked, then handed back. */
const listOk = (who: Caller, w: World, what: string) => {
  const r = list(who, w);
  expect(ok(r), `${what}: the list answers 200 (${describe(r)})`).toBe(true);
  return r;
};
/** Nothing written: no group change, no row. */
const nothingWritten = (what: string, r: RunOut) => {
  expect.soft(cognitoWrites(r).map((c) => `${c.op} ${c.input?.GroupName ?? ''}`), `${what}: no Cognito write`).toEqual([]);
  expect.soft(tableWrites(r).map((c) => `${c.op} ${c.table}`), `${what}: no table write`).toEqual([]);
};
const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;
/** One audit row exactly as rule 5 says. */
function expectAuditRow(what: string, row: Record<string, any> | undefined, company: string, person: string, by: string, from: boolean, to: boolean) {
  expect(row, `${what}: one audit row`).toBeTruthy();
  const [kind, when, id, ...rest] = String(row!['sk']).split('#');
  expect.soft([row!['pk'], kind, rest.length], `${what}: pk TENANT#<company>, sk ACCESS#<time>#<ULID>`).toEqual([`TENANT#${company}`, 'ACCESS', 0]);
  expect.soft(new Date(when ?? '').toISOString(), `${what}: the sk carries an ISO time`).toBe(when);
  expect.soft(ULID.test(id ?? ''), `${what}: the sk ends in a ULID (${id})`).toBe(true);
  expect.soft(Object.keys(row!).sort(), `${what}: exactly these fields (no name, no email)`).toEqual(['at', 'by', 'from', 'person_id', 'pk', 'sk', 'tenant_id', 'tick', 'to']);
  expect.soft({ tenant_id: row!['tenant_id'], person_id: row!['person_id'], tick: row!['tick'], from: row!['from'], to: row!['to'], by: row!['by'] }, `${what}: the row's values`)
    .toEqual({ tenant_id: company, person_id: person, tick: TICK, from, to, by });
  expect.soft(row!['at'], `${what}: at is the time in the sk`).toBe(when);
}
const putOf = (r: RunOut) => dynamoCalls(r).filter((c) => c.op === 'PutItem');

test.describe('REC-05.4 the Approve offers tick routes (Lambda, fake AWS)', () => {
  test.describe.configure({ mode: 'default' });

  // ---------------------------------------------------------------- AC-1 The list

  test('AC-1 The list: exactly A\'s people who can sign in, with one Member row for A; seven fields; exact group names only; the tick and its lock; sorted by name ignoring case', ({}, testInfo) => {
    once(testInfo.project.name);
    const w = world();
    const r = listOk(C.adminA, w, 'A\'s Admin');
    expect.soft(Object.keys(bodyOf(r) ?? {}), 'the answer is { people: [...] } and nothing else').toEqual(['people']);
    expect.soft([...idsOf(r)].sort(), 'exactly A\'s listed people').toEqual(LISTED_A.map((k) => SUB[k]).sort());
    for (const k of NOT_LISTED_A) expect.soft(idsOf(r), `${k} is not listed`).not.toContain(SUB[k]);
    for (const k of LISTED_B) expect.soft(idsOf(r), `B's ${k} is not listed`).not.toContain(SUB[k]);
    expect.soft(idsOf(r), 'D\'s employee is not listed').not.toContain(SUB.empD);
    for (const p of peopleOf(r)) expect.soft(Object.keys(p).sort(), `${p.id}: exactly the seven fields of rule 3`).toEqual(FIELDS);
    // Values, person by person.
    const want: Partial<Record<Key, { roles: string[]; ticks: string[]; approve_offers: boolean; approve_offers_locked: boolean }>> = {
      adminA: { roles: ['admin'], ticks: [], approve_offers: false, approve_offers_locked: false },
      hrRecA: { roles: ['hr_staff'], ticks: ['perm-recruitment', 'perm-it'], approve_offers: false, approve_offers_locked: false },
      empA: { roles: ['employee'], ticks: [], approve_offers: false, approve_offers_locked: false },
      empTickA: { roles: ['employee'], ticks: [TICK], approve_offers: true, approve_offers_locked: false },
      hrOldA: { roles: ['hr_staff'], ticks: [], approve_offers: false, approve_offers_locked: false }, // naleko-talentflow-hr adds no tick to `ticks`
      mgrEmpA: { roles: ['manager', 'employee'], ticks: [], approve_offers: false, approve_offers_locked: false },
      itEmpA: { roles: ['employee'], ticks: ['perm-it'], approve_offers: false, approve_offers_locked: false },
      financeA: { roles: ['employee'], ticks: [], approve_offers: true, approve_offers_locked: true },
      financeTickA: { roles: ['employee'], ticks: [TICK], approve_offers: true, approve_offers_locked: true },
      tfAdminA: { roles: ['hr_staff'], ticks: [], approve_offers: true, approve_offers_locked: true }, // TalentFlowAdmin adds no role and no tick to the lists
      isAdminAttrA: { roles: ['employee'], ticks: [], approve_offers: true, approve_offers_locked: true }, // fake only: custom:isAdmin = "true"
      customRolesA: { roles: ['employee'], ticks: [], approve_offers: true, approve_offers_locked: true }, // custom:roles ["ADMIN"] (roles.mjs counts it)
    };
    for (const [k, v] of Object.entries(want) as [Key, NonNullable<(typeof want)[Key]>][]) {
      const line = lineOf(r, k);
      expect.soft(line, `${k} is listed`).toBeTruthy();
      if (!line) continue;
      expect.soft({ id: line.id, name: line.name, email: line.email }, `${k}: id is the sub, name is given and family name, the email`).toEqual({ id: SUB[k], name: nameOf(k), email: emailOf(k) });
      expect.soft([...line.roles].sort(), `${k}: roles are the exact ROLES group names`).toEqual([...v.roles].sort());
      expect.soft([...line.ticks].sort(), `${k}: ticks are the exact PERMS group names`).toEqual([...v.ticks].sort());
      expect.soft([line.approve_offers, line.approve_offers_locked], `${k}: approve_offers, approve_offers_locked`).toEqual([v.approve_offers, v.approve_offers_locked]);
    }
    expect.soft(lineOf(r, 'nameless')?.name, 'a person with no given or family name is named by the email').toBe(emailOf('nameless'));
    // Sorted by name, ignoring case ("buhle Molefe" sorts among the B names, not after the Z names as a case-sensitive sort puts it).
    const names = peopleOf(r).map((p) => String(p.name));
    expect.soft(names, 'sorted by name ignoring case').toEqual([...names].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase())));
    expect.soft(names.indexOf(nameOf('empTickA')), 'the lower-case name is not put last').toBeLessThan(names.length - 1);
    // Nothing else about a person goes out.
    const text = JSON.stringify(bodyOf(r));
    for (const k of LISTED_A) {
      expect.soft(text, `${k}'s phone number is not in the answer`).not.toContain(phoneOf(k));
      expect.soft(text, `${k}'s staff number is not in the answer`).not.toContain(STAFF_NO(k));
    }
    for (const word of ['CONFIRMED', 'UserStatus', 'Enabled', 'phone', 'custom:', 'email_verified', 'Member', 'tenant', A]) expect.soft(text, `no ${word} in the answer`).not.toContain(word);
    nothingWritten('the list', r);
  });

  test('AC-1 Every group is read once, page by page; no call per person; a person with no Member row is never the founding company\'s', ({}, testInfo) => {
    once(testInfo.project.name);
    // 65 more employees of A: the employee group is more than one Cognito page (60).
    const bulk = manyEmployees(65);
    const w = world(bulk);
    const r = listOk(C.adminA, w, 'A\'s Admin with 78 people');
    for (const b of bulk) expect.soft(idsOf(r), `${b.sub} (past the first page) is listed`).toContain(b.sub);
    expect.soft(idsOf(r).length, 'everyone listed once').toBe(new Set(idsOf(r)).size);
    const reads = cognitoCalls(r).filter((c) => c.op === 'ListUsersInGroup');
    const byGroup = (g: string) => reads.filter((c) => c.input?.GroupName === g);
    for (const g of [...ROLES, ...PERMS, ...OLD_GROUPS]) expect.soft(byGroup(g).length, `the group ${g} is read`).toBeGreaterThan(0);
    expect.soft(byGroup('employee').length, 'the employee group is read page by page (two pages)').toBeGreaterThanOrEqual(2);
    expect.soft(byGroup('employee').slice(1).every((c) => typeof c.input?.NextToken === 'string'), 'the next page is asked for with NextToken').toBe(true);
    for (const c of reads) expect.soft(c.input?.UserPoolId, 'every read is on the sign-in pool').toBe('af-south-1_Rec01Fake');
    expect.soft(cognitoCalls(r).filter((c) => c.op !== 'ListUsersInGroup').map((c) => c.op), 'no call per person (no AdminGetUser, no AdminListGroupsForUser, no ListUsers)').toEqual([]);
    nothingWritten('the list', r);
    // LEGACY_TENANT_ID is A in every run (world.ts ENV): a person with no Member row is still not listed, also one holding the tick.
    const n = listOk(C.adminA, world(), 'A\'s Admin, A founding');
    expect.soft(idsOf(n), 'no Member row: not listed although A is the founding company').not.toContain(SUB.noMemberA);
    expect.soft(idsOf(n), 'no Member row, holding the tick: not listed').not.toContain(SUB.noMemberTickA);
    const nl = list(C.adminA, world(), { env: { LEGACY_TENANT_ID: '' } });
    expect.soft([...idsOf(nl)].sort(), 'with no founding company set, the same list').toEqual([...idsOf(n)].sort());
  });

  test('AC-1 An old group the pool does not have is skipped; a missing new group, or any other failed read, answers 500', ({}, testInfo) => {
    once(testInfo.project.name);
    // The dev pool: only three old names exist (no FinanceLead, no TalentFlowAdmin, no naleko-talentflow-admin, ...).
    const dev = world();
    dev.groups = [...ROLES, ...PERMS, ...DEV_OLD_GROUPS];
    for (const u of dev.users) u.groups = u.groups.filter((g) => dev.groups.includes(g));
    const r = list(C.adminA, dev);
    expect.soft(statusOf(r), `missing old groups are skipped: 200 (${describe(r)})`).toBe(200);
    expect.soft([...idsOf(r)].sort(), 'and everyone else is listed').toEqual(LISTED_A.map((k) => SUB[k]).sort());
    const reads = cognitoCalls(r).filter((c) => c.op === 'ListUsersInGroup').map((c) => c.input?.GroupName);
    for (const g of ['FinanceLead', 'TalentFlowAdmin', 'naleko-talentflow-admin']) expect.soft(reads, `${g} was asked for (and skipped)`).toContain(g);
    // A missing new group is a 500, never a shorter list.
    for (const g of ['employee', TICK, 'admin', 'perm-recruitment']) {
      const w = world();
      w.groups = w.groups.filter((x) => x !== g);
      for (const u of w.users) u.groups = u.groups.filter((x) => x !== g);
      const m = list(C.adminA, w);
      expect.soft([statusOf(m), bodyOf(m)?.people], `the pool has no ${g} group: 500 and no list (${describe(m)})`).toEqual([500, undefined]);
    }
    // Any other failed read of a group (new or old) is a 500.
    for (const g of ['manager', 'naleko-talentflow-hr', 'FinanceLead']) {
      const f = list(C.adminA, world(), { cognitoFailGroups: [g] });
      expect.soft([statusOf(f), bodyOf(f)?.people], `reading ${g} fails: 500 and no list (${describe(f)})`).toEqual([500, undefined]);
      expect.soft(JSON.stringify(bodyOf(f)), 'the error words do not reach the answer').not.toContain('fake Cognito');
    }
    const q = list(C.adminA, world(), { fail: { service: 'dynamodb', ops: ['Query'], message: 'fake DynamoDB: Query is unavailable' } });
    expect.soft([statusOf(q), bodyOf(q)?.people], `the Member rows cannot be read: 500 (${describe(q)})`).toEqual([500, undefined]);
  });

  // ---------------------------------------------------------------- AC-2 Who may call

  test('AC-2 Who may call: HR, an employee with the tick, a Recruiter, an access token and a token with no company get 403 with no Cognito or table call; Recruitment off: the list answers, the tick is 403 after the company check; both routes', ({}, testInfo) => {
    once(testInfo.project.name);
    const w = world();
    // The routes exist for an Admin (so a 403 below is a refusal, not a missing route).
    listOk(C.adminA, w, 'A\'s Admin');
    const give = set(C.adminA, SUB.empA, { approve_offers: true }, w);
    expect(ok(give), `A's Admin can give the tick (${describe(give)})`).toBe(true);
    const refused: Caller[] = [C.hrA, C.empTickA, C.recruiterA, C.adminAccessToken, C.adminNoCompany];
    for (const who of refused) {
      for (const [route, r] of [['GET', list(who, w)], ['PUT', set(who, SUB.empA, { approve_offers: true }, w)]] as const) {
        expect.soft([statusOf(r), bodyOf(r)], `${route} by ${who.name}: 403`).toEqual([403, FORBIDDEN]);
        expect.soft(awsCalls(r).map((c) => `${c.service} ${c.op}`), `${route} by ${who.name}: no Cognito or table call`).toEqual([]);
      }
    }
    // Child lock nh-397.1 (NH-397 step A, AC-A4 and AC-A7): with Recruitment off the list answers 200 and writes nothing; the tick is still refused.
    const listD = list(C.adminD, w);
    expect.soft(statusOf(listD), `GET by D's Admin (Recruitment off): 200 (${describe(listD)})`).toBe(200);
    nothingWritten('GET by D\'s Admin', listD);
    // Recruitment off (company D): the tick is 403 after the company check, at most the company row read, no Cognito call.
    for (const [route, r] of [['PUT', set(C.adminD, SUB.empD, { approve_offers: true }, w)]] as const) {
      expect.soft([statusOf(r), bodyOf(r)], `${route} by D's Admin (Recruitment off): 403`).toEqual([403, FORBIDDEN]);
      expect.soft(cognitoCalls(r).map((c) => c.op), `${route} by D's Admin: no Cognito call`).toEqual([]);
      expect.soft(awsCalls(r).filter((c) => !isModulesRead(c)).map((c) => `${c.service} ${c.op}`), `${route} by D's Admin: only the company row read`).toEqual([]);
      nothingWritten(`${route} by D's Admin`, r);
    }
    // A's Recruitment turned off: A's Admin is refused too.
    const off = structuredClone(w);
    off.tables[TENANTS] = off.tables[TENANTS]!.map((row) => (row['pk']?.['S'] === `TENANT#${A}` && row['sk']?.['S'] === 'PROFILE' ? { ...row, modules: { SS: ['onboarding'] } } : row));
    expect.soft(statusOf(list(C.adminA, off)), 'A with Recruitment off: the list answers 200 (child lock nh-397.1)').toBe(200);
    for (const r of [set(C.adminA, SUB.empA, { approve_offers: true }, off)]) {
      expect.soft([statusOf(r), bodyOf(r), cognitoCalls(r).length], 'A with Recruitment off: the tick is 403, no Cognito call').toEqual([403, FORBIDDEN, 0]);
    }
  });

  // ---------------------------------------------------------------- AC-3 Giving

  test('AC-3 Giving: one AdminAddUserToGroup with perm-approve-offers only, one audit row, the person\'s line in the answer; nothing else moves; already ticked is a quiet 200', ({}, testInfo) => {
    once(testInfo.project.name);
    const w = world();
    const r = set(C.adminA, SUB.empA, { approve_offers: true }, w);
    expect(statusOf(r), `give the tick to A's employee: 200 (${describe(r)})`).toBe(200);
    expect.soft(cognitoWrites(r).map((c) => [c.op, c.input?.GroupName, c.input?.Username, c.input?.UserPoolId]), 'exactly one add, of perm-approve-offers, on that person, in the pool')
      .toEqual([['AdminAddUserToGroup', TICK, SUB.empA, 'af-south-1_Rec01Fake']]);
    expect.soft(groupsAfter(r, SUB.empA), 'the person\'s groups: before plus the tick').toEqual([...groupsIn(w, SUB.empA), TICK].sort());
    const rows = accessRows(r.tables);
    expect.soft(rows.length, 'one audit row').toBe(1);
    expectAuditRow('give', rows[0], A, SUB.empA, SUB.adminA, false, true);
    expect.soft(putOf(r).every((c) => c.input?.ConditionExpression === 'attribute_not_exists(pk)'), 'the row is written with attribute_not_exists(pk)').toBe(true);
    expect.soft(putOf(r).map((c) => c.table), 'the row goes to the company list').toEqual([TENANTS]);
    expect.soft(Object.keys(bodyOf(r) ?? {}).sort(), 'the answer is one line of the list (seven fields)').toEqual(FIELDS);
    expect.soft(bodyOf(r)?.approve_offers, 'approve_offers is true in the answer').toBe(true);
    // The answer is the person's line exactly as the list then shows it.
    const l = listOk(C.adminA, after(w, r), 'the list after');
    expect.soft(bodyOf(r), 'the answer equals the list line after the change').toEqual(lineOf(l, 'empA'));
    // Every other person and every other group stayed as it was.
    for (const u of w.users) if (u.sub !== SUB.empA) expect.soft(groupsAfter(r, u.sub), `${u.sub}: groups unchanged`).toEqual(groupsIn(w, u.sub));
    expect.soft(JSON.stringify(r.cognito?.users.map((u) => u.attributes)), 'no attribute changed').toBe(JSON.stringify(w.users.map((u) => u.attributes)));

    // HR with Recruitment and Laptop and access: those stay; no remove call at all.
    const h = set(C.adminA, SUB.hrRecA, { approve_offers: true }, w);
    expect(statusOf(h), `give to HR with two ticks: 200 (${describe(h)})`).toBe(200);
    expect.soft(cognitoWrites(h).map((c) => `${c.op} ${c.input?.GroupName}`), 'one add of the tick and no remove').toEqual([`AdminAddUserToGroup ${TICK}`]);
    expect.soft(groupsAfter(h, SUB.hrRecA), 'hr_staff, perm-recruitment and perm-it stay').toEqual(['hr_staff', 'perm-approve-offers', 'perm-it', 'perm-recruitment']);
    expect.soft([bodyOf(h)?.roles, [...(bodyOf(h)?.ticks ?? [])].sort(), bodyOf(h)?.approve_offers], 'the answer shows it').toEqual([['hr_staff'], ['perm-approve-offers', 'perm-it', 'perm-recruitment'], true]);

    // Already ticked: 200, no add, no row.
    const a = set(C.adminA, SUB.empTickA, { approve_offers: true }, w);
    expect.soft([statusOf(a), bodyOf(a)?.approve_offers], `already ticked: 200 with the line (${describe(a)})`).toEqual([200, true]);
    nothingWritten('already ticked', a);

    // An Admin gives their own tick and takes it away again.
    const own = set(C.adminA, SUB.adminA, { approve_offers: true }, w);
    expect(statusOf(own), `A's Admin gives themself the tick: 200 (${describe(own)})`).toBe(200);
    expect.soft(cognitoWrites(own).map((c) => `${c.op} ${c.input?.GroupName} ${c.input?.Username}`), 'one add on themself').toEqual([`AdminAddUserToGroup ${TICK} ${SUB.adminA}`]);
    expectAuditRow('own give', accessRows(own.tables)[0], A, SUB.adminA, SUB.adminA, false, true);
    const back = set(C.adminA, SUB.adminA, { approve_offers: false }, after(w, own));
    expect(statusOf(back), `and takes it away again: 200 (${describe(back)})`).toBe(200);
    expect.soft(cognitoWrites(back).map((c) => `${c.op} ${c.input?.GroupName} ${c.input?.Username}`), 'one remove on themself').toEqual([`AdminRemoveUserFromGroup ${TICK} ${SUB.adminA}`]);
    const ownRows = accessRows(back.tables).sort((x, y) => String(x['sk']).localeCompare(String(y['sk'])));
    expect.soft(ownRows.length, 'two rows in all').toBe(2);
    expectAuditRow('own take-away', ownRows.find((x) => x['to'] === false), A, SUB.adminA, SUB.adminA, true, false);
    expect.soft(groupsAfter(back, SUB.adminA), 'back to admin only').toEqual(['admin']);
  });

  // ---------------------------------------------------------------- AC-4 Taking away

  test('AC-4 Taking away: one AdminRemoveUserFromGroup with perm-approve-offers only, one row; a tick from an older group or attribute is 409 OLDER_ACCESS; not ticked is a quiet 200', ({}, testInfo) => {
    once(testInfo.project.name);
    const w = world();
    const r = set(C.adminA, SUB.empTickA, { approve_offers: false }, w);
    expect(statusOf(r), `take the tick away: 200 (${describe(r)})`).toBe(200);
    expect.soft(cognitoWrites(r).map((c) => [c.op, c.input?.GroupName, c.input?.Username]), 'exactly one remove, of perm-approve-offers').toEqual([['AdminRemoveUserFromGroup', TICK, SUB.empTickA]]);
    expect.soft(groupsAfter(r, SUB.empTickA), 'employee stays').toEqual(['employee']);
    const rows = accessRows(r.tables);
    expect.soft(rows.length, 'one audit row').toBe(1);
    expectAuditRow('take away', rows[0], A, SUB.empTickA, SUB.adminA, true, false);
    expect.soft([bodyOf(r)?.approve_offers, bodyOf(r)?.approve_offers_locked, Object.keys(bodyOf(r) ?? {}).sort()], 'the answer: the line with approve_offers false').toEqual([false, false, FIELDS]);
    expect.soft(bodyOf(r), 'the answer equals the list line after').toEqual(lineOf(listOk(C.adminA, after(w, r), 'list after'), 'empTickA'));
    // Locked: by an old group (also when the person is in the tick group too), or by an old attribute.
    for (const k of ['financeA', 'financeTickA', 'tfAdminA', 'isAdminAttrA', 'customRolesA'] as Key[]) {
      const l = set(C.adminA, SUB[k], { approve_offers: false }, w);
      expect.soft([statusOf(l), bodyOf(l)], `${k}: 409 OLDER_ACCESS`).toEqual([409, OLDER_ACCESS]);
      nothingWritten(`${k} (locked)`, l);
      expect.soft(groupsAfter(l, SUB[k]), `${k}: groups unchanged`).toEqual(groupsIn(w, SUB[k]));
    }
    // Not ticked: 200, no call, no row.
    const n = set(C.adminA, SUB.empA, { approve_offers: false }, w);
    expect.soft([statusOf(n), bodyOf(n)?.approve_offers], `not ticked: 200 with the line (${describe(n)})`).toEqual([200, false]);
    nothingWritten('not ticked', n);
  });

  // ---------------------------------------------------------------- AC-5 Refused targets and bodies

  test('AC-5 Refused targets and bodies: 409 NO_SIGN_IN_ROLE for a manager-only person; 404 for unknown, disabled, not confirmed, no Member row, two Member rows; 400 for any body but { approve_offers: boolean }; nothing written', ({}, testInfo) => {
    once(testInfo.project.name);
    const w = world();
    listOk(C.adminA, w, 'the route exists');
    for (const k of ['managerOnlyA', 'guestOnlyA'] as Key[]) {
      const r = set(C.adminA, SUB[k], { approve_offers: true }, w);
      expect.soft([statusOf(r), bodyOf(r)], `give to ${k}: 409 NO_SIGN_IN_ROLE`).toEqual([409, NO_SIGN_IN_ROLE]);
      nothingWritten(`give to ${k}`, r);
    }
    const ghosts: [string, string][] = [['an unknown id', 'sub-r054-nobody-at-all'], ['a disabled person', SUB.disabledA], ['a person not yet confirmed', SUB.unconfirmedA],
      ['a person with no Member row', SUB.noMemberA], ['a person with no Member row holding the tick', SUB.noMemberTickA], ['a person with two Member rows', SUB.twoMemberA]];
    for (const [what, id] of ghosts) {
      for (const want of [true, false]) {
        const r = set(C.adminA, id, { approve_offers: want }, w);
        expect.soft(statusOf(r), `${what}, approve_offers ${want}: 404 (${describe(r)})`).toBe(404);
        nothingWritten(`${what}, ${want}`, r);
      }
    }
    const bodies: [string, unknown, string | null | undefined][] = [
      ['no body', undefined, null], ['not JSON', undefined, '{approve_offers: true'], ['{}', {}, undefined], ['a string "true"', { approve_offers: 'true' }, undefined],
      ['null', { approve_offers: null }, undefined], ['a number 1', { approve_offers: 1 }, undefined], ['a list', [true], undefined], ['JSON null', undefined, 'null'],
      ['with a role', { approve_offers: true, role: 'admin' }, undefined], ['with permissions', { approve_offers: true, permissions: ['perm-approve-offers'] }, undefined],
      ['with tenant_id A', { approve_offers: true, tenant_id: A }, undefined], ['with a group', { approve_offers: true, group: 'admin' }, undefined],
      ['another key only', { approve: true }, undefined],
    ];
    for (const [what, body, raw] of bodies) {
      for (const k of ['empA', 'empTickA'] as Key[]) {
        const r = set(C.adminA, SUB[k], body, w, raw === undefined ? {} : { rawBody: raw });
        expect.soft(statusOf(r), `${what} on ${k}: 400 (${describe(r)})`).toBe(400);
        nothingWritten(`${what} on ${k}`, r);
      }
    }
  });

  // ---------------------------------------------------------------- AC-6 Company B

  test('AC-6 Company B: B\'s Admin on an A person is 404 with nothing changed, also naming A in headers, query and body; each list holds only its own company; A\'s Admin never changes a B person', ({}, testInfo) => {
    once(testInfo.project.name);
    const w = world();
    const bl = listOk(C.adminB, w, 'B\'s Admin');
    expect.soft([...idsOf(bl)].sort(), 'B\'s list: exactly B\'s people').toEqual(LISTED_B.map((k) => SUB[k]).sort());
    const al = listOk(C.adminA, w, 'A\'s Admin');
    for (const k of LISTED_B) expect.soft(idsOf(al), `A's list has no ${k}`).not.toContain(SUB[k]);
    // B's Admin naming A everywhere still sees B's list.
    const forged = list(C.adminB, w, { headers: FORGED_HEADERS_A, query: FORGED_QUERY_A });
    expect.soft([...idsOf(forged)].sort(), 'B\'s Admin with headers and query naming A: still only B\'s people').toEqual(LISTED_B.map((k) => SUB[k]).sort());
    // B's Admin on A's people: 404, nothing changed.
    for (const [k, want] of [['empA', true], ['empTickA', false], ['adminA', true]] as [Key, boolean][]) {
      for (const [how, o] of [['plain', {}], ['with headers and query naming A', { headers: FORGED_HEADERS_A, query: FORGED_QUERY_A }]] as const) {
        const r = set(C.adminB, SUB[k], { approve_offers: want }, w, o);
        expect.soft([statusOf(r), bodyOf(r)?.id], `B's Admin, ${k}, ${how}: 404 (${describe(r)})`).toEqual([404, undefined]);
        nothingWritten(`B's Admin on ${k}, ${how}`, r);
        expect.soft(accessRows(r.tables), 'no audit row').toEqual([]);
      }
      const b = set(C.adminB, SUB[k], { approve_offers: want, tenant_id: A }, w, { headers: FORGED_HEADERS_A, query: FORGED_QUERY_A });
      expect.soft(statusOf(b), `B's Admin, ${k}, tenant_id A in the body: 400`).toBe(400);
      nothingWritten(`B's Admin on ${k} with tenant_id A`, b);
    }
    // The 404 for another company's person is the same as for an unknown id.
    const ghost = set(C.adminB, 'sub-r054-nobody-at-all', { approve_offers: true }, w);
    expect.soft(bodyOf(set(C.adminB, SUB.empA, { approve_offers: true }, w)), 'the same answer as an unknown id').toEqual(bodyOf(ghost));
    // A's Admin on B's people: 404.
    for (const [k, want] of [['empB', true], ['empTickB', false]] as [Key, boolean][]) {
      const r = set(C.adminA, SUB[k], { approve_offers: want }, w);
      expect.soft(statusOf(r), `A's Admin on B's ${k}: 404 (${describe(r)})`).toBe(404);
      nothingWritten(`A's Admin on B's ${k}`, r);
    }
    // B's Admin's own change is stamped with B.
    const own = set(C.adminB, SUB.empB, { approve_offers: true }, w, { headers: FORGED_HEADERS_A, query: FORGED_QUERY_A });
    expect(statusOf(own), `B's Admin gives B's employee the tick: 200 (${describe(own)})`).toBe(200);
    expectAuditRow('B\'s change', accessRows(own.tables)[0], B, SUB.empB, SUB.adminB, false, true);
  });

  // ---------------------------------------------------------------- AC-7 Half-done changes

  test('AC-7 Half-done changes: a failed audit row puts the group back (both ways); a failed put-back is 500 with one log line of ids only; a failed group change is 500 with no row', ({}, testInfo) => {
    once(testInfo.project.name);
    const w = world();
    const rowFails = { service: 'dynamodb' as const, ops: ['PutItem'], message: 'fake DynamoDB: PutItem is unavailable' };
    const noNames = (what: string, r: RunOut) => {
      const text = logLines(r).map((l) => l.text).join('\n');
      for (const k of Object.keys(PEOPLE) as Key[]) {
        for (const v of [nameOf(k), emailOf(k), phoneOf(k)].filter((x) => x.length > 3)) expect.soft(text, `${what}: no log line holds ${v}`).not.toContain(v);
      }
    };
    // Give, row fails: the group is removed again.
    const g = set(C.adminA, SUB.empA, { approve_offers: true }, w, { fail: rowFails });
    expect.soft(statusOf(g), `give, the row fails: 500 (${describe(g)})`).toBe(500);
    expect.soft(cognitoWrites(g).map((c) => `${c.op} ${c.input?.GroupName}`), 'added, then removed again').toEqual([`AdminAddUserToGroup ${TICK}`, `AdminRemoveUserFromGroup ${TICK}`]);
    expect.soft(groupsAfter(g, SUB.empA), 'nothing left changed').toEqual(groupsIn(w, SUB.empA));
    expect.soft(accessRows(g.tables), 'no audit row').toEqual([]);
    noNames('give, row fails', g);
    // Take away, row fails: the group is added again.
    const t = set(C.adminA, SUB.empTickA, { approve_offers: false }, w, { fail: rowFails });
    expect.soft(statusOf(t), `take away, the row fails: 500 (${describe(t)})`).toBe(500);
    expect.soft(cognitoWrites(t).map((c) => `${c.op} ${c.input?.GroupName}`), 'removed, then added again').toEqual([`AdminRemoveUserFromGroup ${TICK}`, `AdminAddUserToGroup ${TICK}`]);
    expect.soft(groupsAfter(t, SUB.empTickA), 'the tick is back').toEqual(groupsIn(w, SUB.empTickA));
    expect.soft(accessRows(t.tables), 'no audit row').toEqual([]);
    // The put-back fails too: 500, one error log line with the company id, person id and tick.
    for (const [what, k, want, backOp] of [['give', 'empA', true, 'AdminRemoveUserFromGroup'], ['take away', 'empTickA', false, 'AdminAddUserToGroup']] as [string, Key, boolean, string][]) {
      const r = set(C.adminA, SUB[k], { approve_offers: want }, w, { fail: rowFails, cognitoFail: [backOp] });
      expect.soft(statusOf(r), `${what}, the row and the put-back fail: 500 (${describe(r)})`).toBe(500);
      expect.soft(accessRows(r.tables), `${what}: no audit row`).toEqual([]);
      const errors = logLines(r).filter((l) => /error/i.test(l.level) || /"level":"ERROR"/i.test(l.text));
      const naming = errors.filter((l) => l.text.includes(A) && l.text.includes(SUB[k]) && l.text.includes(TICK));
      expect.soft(naming.length, `${what}: exactly one error log line names the company id, the person id and the tick (${errors.map((e) => e.text).join(' | ')})`).toBe(1);
      noNames(`${what}, put-back fails`, r);
    }
    // The group change itself fails: 500, no row.
    for (const [what, k, want, op] of [['give', 'empA', true, 'AdminAddUserToGroup'], ['take away', 'empTickA', false, 'AdminRemoveUserFromGroup']] as [string, Key, boolean, string][]) {
      const r = set(C.adminA, SUB[k], { approve_offers: want }, w, { cognitoFail: [op] });
      expect.soft(statusOf(r), `${what}, ${op} fails: 500 (${describe(r)})`).toBe(500);
      expect.soft(tableWrites(r).map((c) => c.op), `${what}, ${op} fails: no row written`).toEqual([]);
      expect.soft(accessRows(r.tables), 'no audit row').toEqual([]);
      expect.soft(groupsAfter(r, SUB[k]), 'groups unchanged').toEqual(groupsIn(w, SUB[k]));
    }
  });

  // ---------------------------------------------------------------- AC-8 Terraform text

  test('AC-8 Terraform: one Lambda adminOfferApprovers with its own role; exact actions on the pool and the company list only; two JWT routes; one scoped permission; key read list; alarms; no table data', ({}, testInfo) => {
    once(testInfo.project.name);
    const fn = lambdaNamed('adminOfferApprovers');
    expect(fn.length, 'one aws_lambda_function named adminOfferApprovers').toBe(1);
    expect.soft(fn[0]!.stack, 'in infra/').toBe('infra');
    const fnBlock = fn[0]!.block;
    const role = roleResourceOf(fnBlock);
    expect(role, 'it runs as an aws_iam_role of its own').toBeTruthy();
    // Its own role: no other function runs as it.
    const others = STACKS.flatMap((s) => resourcesOf(s, 'aws_lambda_function').filter((b) => !(s === 'infra' && b.labels[1] === fnBlock.labels[1]) && roleResourceOf(b) === role));
    expect.soft(others.map((b) => b.labels[1]), 'no other function runs as this role').toEqual([]);
    const policies = Object.entries(policyLines()).filter(([, p]) => p.stack === 'infra' && p.role === role);
    expect.soft(policies.length, 'one inline policy on the role').toBe(1);
    const lines = policies.flatMap(([, p]) => p.pairs ?? [`unreadable ${p.squash}`]);
    const roleBlk = blocks(filesOf('infra'), 'resource').find((b) => b.labels[0] === 'aws_iam_role' && b.labels[1] === role);
    expect.soft(/managed_policy_arns|inline_policy/.test(stripComments(roleBlk?.body ?? '')), 'no managed or inline policy inside the role block').toBe(false);
    const trust = squash(attributes(roleBlk?.body ?? '').get('assume_role_policy') ?? '');
    expect.soft([trust.split('Principal').length - 1, /Principal=\{Service="lambda\.amazonaws\.com"\}/.test(trust), /AWS|Federated|NotPrincipal|\*/.test(trust)], 'the role is assumed by lambda.amazonaws.com only, in one statement').toEqual([1, true, false]);
    expect.soft(resourcesOf('infra', 'aws_iam_role_policy_attachment').filter((b) => (attributes(b.body).get('role') ?? '').includes(`aws_iam_role.${role}.`)).length, 'no managed policy attached').toBe(0);
    const POOL = /^(aws_cognito_user_pool\.naleko_dev\.arn|arn:aws:cognito-idp:\$\{var\.aws_region\}:\$\{var\.aws_account_id\}:userpool\/\$\{aws_cognito_user_pool\.naleko_dev\.id\})$/;
    const TENANTS_ARN = /^aws_dynamodb_table\.tenants\.arn$/;
    const LOGS = /^arn:aws:logs:[^:\s]+:[^:\s]+:log-group:\/aws\/lambda\/adminOfferApprovers(:\*)?$/;
    const allowed = (line: string): boolean => {
      const [effect, action, resource, cond] = line.split(' ');
      if (effect !== 'Allow' || cond !== 'null') return false;
      if (/^logs:(CreateLogGroup|CreateLogStream|PutLogEvents)$/.test(action!)) return LOGS.test(resource!);
      if (/^xray:(PutTraceSegments|PutTelemetryRecords)$/.test(action!)) return resource === '*';
      if (/^cognito-idp:(ListUsersInGroup|AdminGetUser|AdminListGroupsForUser|AdminAddUserToGroup|AdminRemoveUserFromGroup)$/.test(action!)) return POOL.test(resource!);
      if (/^dynamodb:(GetItem|Query|PutItem)$/.test(action!)) return TENANTS_ARN.test(resource!);
      return false;
    };
    for (const line of lines) expect.soft(allowed(line), `${line}: an action and resource AC-8 allows`).toBe(true);
    for (const need of ['cognito-idp:ListUsersInGroup', 'cognito-idp:AdminAddUserToGroup', 'cognito-idp:AdminRemoveUserFromGroup', 'dynamodb:Query', 'dynamodb:PutItem', 'dynamodb:GetItem']) {
      expect.soft(lines.some((l) => l.split(' ')[1] === need), `the role has ${need} (the routes need it)`).toBe(true);
    }
    expect.soft(lines.filter((l) => /\*/.test(l.split(' ')[1] ?? '')), 'no wildcard action').toEqual([]);
    // Settings: the company list and the pool, from Terraform.
    const env = settingsOf(fnBlock);
    expect.soft(env.get('TENANTS_TABLE'), 'TENANTS_TABLE is the company list').toBe('aws_dynamodb_table.tenants.name');
    expect.soft(env.get('COGNITO_POOL_ID'), 'COGNITO_POOL_ID is the sign-in pool').toBe('aws_cognito_user_pool.naleko_dev.id');
    // Two routes on the employees API, both behind the JWT authorizer, both to this function.
    const routes = resourcesOf('infra', 'aws_apigatewayv2_route').map((b) => ({ b, a: attributes(b.body) })).filter(({ a }) => /offer-approvers/.test(a.get('route_key') ?? ''));
    expect.soft(routes.map(({ a }) => valueOf('infra', a.get('route_key')).replace(/^(GET|PUT)(?=\/)/, '$1 ')).sort(), 'exactly the two routes').toEqual(['GET /v1/admin/company/offer-approvers', 'PUT /v1/admin/company/offer-approvers/{personId}']);
    const integrations = resourcesOf('infra', 'aws_apigatewayv2_integration').filter((b) => (attributes(b.body).get('integration_uri') ?? '') === 'aws_lambda_function.' + fnBlock.labels[1] + '.invoke_arn');
    expect.soft(integrations.length, 'one integration to the function').toBe(1);
    for (const { a } of routes) {
      expect.soft(a.get('api_id'), 'on the employees API').toBe('aws_apigatewayv2_api.employees_api.id');
      expect.soft(valueOf('infra', a.get('authorization_type')), 'JWT').toBe('JWT');
      expect.soft(a.get('authorizer_id'), 'the employees API Cognito authorizer').toBe('aws_apigatewayv2_authorizer.employees_api_cognito.id');
      expect.soft(a.get('target') ?? '', 'to the function\'s integration').toContain(`aws_apigatewayv2_integration.${integrations[0]?.labels[1]}.id`);
    }
    // One permission, scoped to those routes.
    const perms = resourcesOf('infra', 'aws_lambda_permission').filter((b) => (attributes(b.body).get('function_name') ?? '').includes(`aws_lambda_function.${fnBlock.labels[1]}.`));
    expect.soft(perms.length, 'one aws_lambda_permission for the function').toBe(1);
    const src = valueOf('infra', attributes(perms[0]?.body ?? '').get('source_arn'));
    expect.soft(src, 'the permission is for the employees API').toContain('aws_apigatewayv2_api.employees_api.execution_arn');
    expect.soft(src, 'the permission names the offer-approvers routes, not every route').toMatch(/\/v1\/admin\/company\/offer-approvers/);
    expect.soft(valueOf('infra', attributes(perms[0]?.body ?? '').get('principal')), 'for API Gateway').toBe('apigateway.amazonaws.com');
    // The company list is encrypted with the PII key (infra/tenancy.tf): the role is on the key's read list once, not on its encrypt list.
    const read = kmsList('dynamodb_read_role_arns');
    const enc = kmsList('allowed_role_arns');
    expect.soft(read.split(`aws_iam_role.${role}.arn`).length - 1, 'the role is on the PII key\'s read list once').toBe(1);
    expect.soft(enc.includes(`aws_iam_role.${role}.arn`), 'and not on its encrypt list').toBe(false);
    // On the Lambda error alarms.
    const alarms = stripComments(readFileSync(join(INFRA, 'alarms.tf'), 'utf8'));
    expect.soft(alarms.includes('"adminOfferApprovers"'), 'adminOfferApprovers is in the alarms list (infra/alarms.tf)').toBe(true);
    // No table data, anywhere.
    expect.soft(STACKS.flatMap((s) => resourcesOf(s, 'aws_dynamodb_table_item').map((b) => b.labels[1])), 'no aws_dynamodb_table_item').toEqual([]);
    expect.soft(blocks(filesOf('infra'), 'resource').filter((b) => b.labels[0] === 'aws_iam_role' && b.labels[1] === role).length, 'the role resource exists once').toBe(1);
  });
});

// ======================================================================================== the screen (AC-9 to AC-15)

type ScreenFixtures = { api: ApproversFake | null; staff: EmployeesFake | null };
const st = base.extend<ScreenFixtures>({
  // HR home reads the employees list; answering it keeps the HR pages quiet (as chat-03.spec.ts does).
  staff: [async ({ context, baseURL }, use) => {
    if (ON_DEV) return use(null);
    const fake = new EmployeesFake(new URL(baseURL!).origin);
    await fake.install(context);
    await use(fake);
  }, { auto: true }],
  api: [async ({ context, baseURL, cognito }, use) => {
    if (ON_DEV) return use(null);
    const fake = new ApproversFake(new URL(baseURL!).origin, (email) => cognito!.subOf(email));
    await fake.install(context);
    await use(fake);
  }, { auto: true }],
});

const SCREEN = '/admin/users';
const W = {
  entry: 'Users and roles', title: 'Users and roles', search: 'Search users', searchHint: 'Search by name or email', caption: 'Users and their roles',
  drawer: 'Edit roles', extra: 'Extra access', tick: 'Approve offers', tickHelp: 'Approve an offer before it is sent', save: 'Save roles', cancel: 'Cancel', close: 'Close',
  locked: 'Comes with an older role. It cannot be changed here.', // W-326.1
  loadFail: 'We could not load the users. Try again.', // W-326.2
  saveFail: 'We could not save your change. Try again.', // CHAT-03 approved
  saved: 'Saved.', tryAgain: 'Try again',
};
const PASSWORD = 'winter-protea-2026';
type Who = FakeAccount & { company: 'A' | 'B'; password: string; lands: string };
const who = (p: Omit<Who, 'password'>): Who => ({ ...p, password: PASSWORD });
const SUNBIRD = 'sunbird-bakery.co.za';
const U = {
  adminA: who({ email: `nomsa.dlamini@${SUNBIRD}`, givenName: 'Nomsa', familyName: 'Dlamini', groups: ['admin'], company: 'A', lands: '/admin/ask-batsi' }),
  adminHrA: who({ email: `thandi.dube@${SUNBIRD}`, givenName: 'Thandi', familyName: 'Dube', groups: ['admin', 'hr_staff'], company: 'A', lands: '/hr' }),
  hrA: who({ email: `bongani.cele@${SUNBIRD}`, givenName: 'Bongani', familyName: 'Cele', groups: ['hr_staff'], company: 'A', lands: '/hr' }),
  recruiterA: who({ email: `sipho.zulu@${SUNBIRD}`, givenName: 'Sipho', familyName: 'Zulu', groups: ['hr_staff', 'perm-recruitment'], company: 'A', lands: '/hr' }),
  empTickA: who({ email: `lindiwe.mahlangu@${SUNBIRD}`, givenName: 'Lindiwe', familyName: 'Mahlangu', groups: ['employee', 'perm-approve-offers'], company: 'A', lands: '/start' }),
  adminB: who({ email: `lerato.molefe@${SUNBIRD}`, givenName: 'Lerato', familyName: 'Molefe', groups: ['admin'], company: 'B', lands: '/admin/ask-batsi' }),
};
const line = (id: string, name: string, email: string, roles: string[], ticks: string[], extra: Partial<Line> = {}): Line =>
  ({ id, name, email, roles, ticks, approve_offers: ticks.includes('perm-approve-offers'), approve_offers_locked: false, ...extra });
/** AC-10's four people of A, sorted by name as the server sends them. */
const FOUR: Line[] = [
  line('p-a-kagiso', 'Kagiso Sithole', `kagiso.sithole@${SUNBIRD}`, ['employee'], []),
  line('p-a-lindiwe', 'Lindiwe Mahlangu', U.empTickA.email, ['employee'], ['perm-approve-offers']),
  line('p-a-nomsa', 'Nomsa Dlamini', U.adminA.email, ['admin'], []),
  line('p-a-sipho', 'Sipho Zulu', U.recruiterA.email, ['hr_staff'], ['perm-recruitment']),
];
const LOCKED = line('p-a-ayanda', 'Ayanda Mkhize', `ayanda.mkhize@${SUNBIRD}`, ['employee'], [], { approve_offers: true, approve_offers_locked: true });
const B_PEOPLE: Line[] = [
  line('p-b-lerato', 'Lerato Molefe', U.adminB.email, ['admin'], []),
  line('p-b-oupa', 'Oupa Vilakazi', `oupa.vilakazi@${SUNBIRD}`, ['employee'], ['perm-approve-offers']),
];

const pathOf = (page: Page) => new URL(page.url()).pathname;
const main = (page: Page) => page.locator('main');
const rows = (page: Page) => main(page).locator('table tbody tr');
const rowOf = (page: Page, name: string) => rows(page).filter({ has: page.getByRole('button', { name: `Edit ${name}'s roles`, exact: true }) });
const drawer = (page: Page) => page.getByRole('dialog', { name: W.drawer });
const tickBox = (page: Page) => drawer(page).getByRole('checkbox', { name: new RegExp(`^${W.tick}`) });
const saveButton = (page: Page) => drawer(page).getByRole('button', { name: W.save, exact: true });
const norm = (s: string) => s.replace(/\s+/g, ' ').trim();

/** Every request the page makes to the new routes, on any host. */
function watchApprovers(page: Page): string[] {
  const seen: string[] = [];
  page.on('request', (r) => { const u = new URL(r.url()); if (u.pathname.includes('/offer-approvers') && r.method() !== 'OPTIONS') seen.push(`${r.method()} ${u.pathname}${u.search}`); });
  return seen;
}
async function enter(page: Page, signIn: SignInPage, cognito: CognitoFake | null, api: ApproversFake | null, p: Who): Promise<void> {
  if (cognito && cognito.subOf(p.email) === undefined) cognito.addAccount(p);
  api?.assign(p.email, p.company);
  await signIn.open();
  await signIn.signInAs(p);
  await expect.poll(() => pathOf(page), { message: `${p.givenName} lands on ${p.lands}` }).toBe(p.lands);
  await expect(page.locator('main h1').first()).toBeVisible();
}
/** Opens Users and roles from the sidebar and waits for the heading. */
async function openUsers(page: Page): Promise<void> {
  await openNav(page);
  await navItems(page).filter({ hasText: /^\s*Users and roles\s*$/ }).click();
  await expect.poll(() => pathOf(page)).toBe(SCREEN);
  await expect(page.getByRole('heading', { level: 1, name: W.title, exact: true })).toBeVisible();
}
/** The Roles cell of a row, as text. */
const rolesCell = async (page: Page, name: string) => norm(await rowOf(page, name).locator('td').nth(1).innerText());
const extraLine = (page: Page, name: string) => rowOf(page, name).getByText(/^Extra access: /);

st.describe('REC-05.4 the Users and roles screen (no-backend run)', () => {
  st.skip(ON_DEV, 'Runs in the no-backend run only: it needs the fake company API.');

  // ---------------------------------------------------------------- AC-9 The entry

  st('AC-9 An Admin of A sees Users and roles in Settings in the Admin shell and in the HR shell when also HR; it opens /admin/users', async ({ page, signIn, cognito, api }) => {
    api!.people.A = structuredClone(FOUR);
    await enter(page, signIn, cognito, api, U.adminA);
    await openNav(page);
    // Child lock rec-05.6 (NH-232, REC-UI-06 rule 2): company A has Recruitment on, so the Admin shell may also hold the "Recruitment settings"
    // group; its entries all link under /hire/settings/ and are left out here (rec-ui-06 AC-1 checks them).
    const settingsPages = await page.locator('pp-side-navigation a[href^="/hire/settings/"]').evaluateAll((as) => as.map((a) => (a.querySelector('.pp-side-navigation__label')?.textContent ?? '').replace(/\s+/g, ' ').trim()));
    const labels = (await navLabels(page)).filter((l) => !settingsPages.includes(l)).sort();
    // Child lock nh-391-page (NH-391 step B, MT-05): "Company" is the first item in Settings (nh-391-page AC-B1 judges it).
    // Child lock nh-397-page (NH-397 step B, MT-11): an Administrator without HR also has "Set-up" (first in Settings) and "Change requests" (Records); nh-397-page AC-B1 and AC-B6 judge them.
    expect(labels, 'the Admin shell: Back to Today, Ask Batsi, Company, Logo and colour and Users and roles (apart from the Recruitment settings pages)').toEqual(['Ask Batsi', 'Back to Today', 'Change requests', 'Company', 'Logo and colour', 'Set-up', 'Users and roles']);
    const entry = navItems(page).filter({ hasText: /^\s*Users and roles\s*$/ });
    await expect(entry, 'one Users and roles entry').toHaveCount(1);
    await expect(entry).toHaveAttribute('href', SCREEN);
    expect(await navHeadings(page), 'under Settings').toContain('Settings');
    await expect(page.locator('pp-side-navigation .pp-side-navigation__section, pp-side-navigation section, pp-side-navigation nav').filter({ hasText: 'Settings' }).filter({ hasText: W.entry }).first()).toBeAttached();
    await page.keyboard.press('Escape');
    await openUsers(page);
    await expect.poll(() => api!.reads().length, { message: 'the list is read' }).toBe(1);
    // An Admin who is also HR: the HR shell has it too.
    await forgetSignIn(page);
    await enter(page, signIn, cognito, api, U.adminHrA);
    await openNav(page);
    expect(await navLabels(page), 'the HR shell of an Admin who is HR has Users and roles').toContain(W.entry);
    await page.keyboard.press('Escape');
    await openUsers(page);
  });

  st('AC-9 HR, an employee with the tick and a Recruiter: no entry, /admin/users sends them to their own first page, no request', async ({ page, signIn, cognito, api }) => {
    const seen = watchApprovers(page);
    api!.people.A = structuredClone(FOUR);
    api!.people.B = structuredClone(B_PEOPLE);
    const cases: [string, Who, () => void][] = [
      ['HR without the admin role', U.hrA, () => {}],
      ['an employee with the tick', U.empTickA, () => {}],
      ['a Recruiter', U.recruiterA, () => {}],
      // Child lock nh-397-page (NH-397 step B, MT-11, D-397.1): Users and roles opens for every company, so an Admin of a company without
      // Recruitment, and an Admin while the modules read fails, now have the entry (nh-397-page AC-B5 judges it); HR, a tick holder and a Recruiter still have none.
    ];
    let first = true;
    for (const [what, p, setUp] of cases) {
      if (!first) await forgetSignIn(page);
      first = false;
      api!.modulesMode = 'ok';
      setUp();
      await enter(page, signIn, cognito, api, p);
      await openNav(page);
      expect(await navLabels(page), `${what}: no Users and roles entry`).not.toContain(W.entry);
      await page.keyboard.press('Escape');
      await page.goto(SCREEN);
      await expect.poll(() => pathOf(page), { message: `${what}: /admin/users sends them to ${p.lands}` }).toBe(p.lands);
      await expect(page.locator('main h1').first()).toBeVisible();
      await expect(page.getByRole('heading', { level: 1, name: W.title, exact: true }), `${what}: no Users and roles page`).toHaveCount(0);
      expect(seen, `${what}: no request to the offer-approvers routes`).toEqual([]);
    }
  });

  // ---------------------------------------------------------------- AC-10 The list

  st('AC-10 The list: one GET; "4 people."; rows as the answer; role names and Extra access as rule 7; no Invite, Status, Added or Deactivate; the search filters on the screen with no request', async ({ page, signIn, cognito, api }) => {
    api!.people.A = structuredClone(FOUR);
    const seen = watchApprovers(page);
    await enter(page, signIn, cognito, api, U.adminA);
    await openUsers(page);
    await expect(rows(page)).toHaveCount(4);
    expect(seen, 'one GET of the list and nothing else').toEqual(['GET /v1/admin/company/offer-approvers']);
    await expect(main(page).getByText('4 people.', { exact: true }), 'the description').toBeVisible();
    await expect(main(page).locator('table caption'), 'the table caption').toHaveText(W.caption);
    const heads = (await main(page).getByRole('columnheader').allInnerTexts()).map(norm).filter(Boolean);
    expect(heads.slice(0, 2), 'the columns: User, then Roles').toEqual(['User', 'Roles']);
    expect(heads.length, 'at most one more column (the actions column)').toBeLessThanOrEqual(3);
    for (const h of ['Status', 'Added', 'Email', 'Role']) expect(heads, `no ${h} column`).not.toContain(h);
    // Rows in the answer's order, each with the person's name, email and edit button.
    const names = FOUR.map((p) => p.name);
    for (const [i, p] of FOUR.entries()) {
      const row = rows(page).nth(i);
      await expect(row.getByText(p.name, { exact: true }), `row ${i + 1} is ${p.name}`).toBeVisible();
      await expect(row.getByText(p.email, { exact: true }), `${p.name}'s email`).toBeVisible();
      await expect(row.getByRole('button', { name: `Edit ${p.name}'s roles`, exact: true }), `${p.name}'s edit button`).toBeVisible();
    }
    expect(names.length, 'four names').toBe(4);
    // Role names (plain text, kit order) and the Extra access line.
    expect(await rolesCell(page, 'Kagiso Sithole'), 'an employee with no tick: Employee only').toBe('Employee');
    expect(await rolesCell(page, 'Lindiwe Mahlangu'), 'an employee with the tick').toBe('Employee Extra access: Approve offers');
    expect(await rolesCell(page, 'Nomsa Dlamini'), 'the Admin').toBe('Admin');
    expect(await rolesCell(page, 'Sipho Zulu'), 'HR with Recruitment').toBe('HR Extra access: Recruitment');
    await expect(extraLine(page, 'Kagiso Sithole'), 'no Extra access line without a tick').toHaveCount(0);
    // None of the cut parts of the kit (D-326.4).
    for (const name of [/invite/i, /deactivate/i]) await expect(page.getByRole('button', { name }), `no ${name} button`).toHaveCount(0);
    for (const word of ['Status', 'Added', 'Invite', 'Deactivate', 'Pending']) await expect(main(page).getByText(word, { exact: true }), `no ${word}`).toHaveCount(0);
    await expect(main(page).locator('pp-role, .pp-role'), 'no role pill (D-326.4)').toHaveCount(0);
    // The search: name part, email part, nothing found; no request.
    const search = main(page).getByRole('searchbox', { name: W.search });
    await expect(search).toBeVisible();
    await expect(search).toHaveAttribute('placeholder', W.searchHint);
    await search.fill('lindi');
    await expect(rows(page)).toHaveCount(1);
    await expect(rowOf(page, 'Lindiwe Mahlangu')).toHaveCount(1);
    await search.fill('SIPHO.ZULU@');
    await expect(rows(page), 'an email part, any case').toHaveCount(1);
    await expect(rowOf(page, 'Sipho Zulu')).toHaveCount(1);
    await search.fill('');
    await expect(rows(page)).toHaveCount(4);
    expect(seen, 'the search made no request').toEqual(['GET /v1/admin/company/offer-approvers']);
    // No browser storage holds the people.
    const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }));
    for (const p of FOUR.filter((x) => x.email !== U.adminA.email)) expect(stored, `nothing about ${p.name} in browser storage`).not.toContain(p.email);
  });

  st('AC-10 Rule 7 words: roles in kit order joined with ", "; several ticks in kit order; Approve offers once; "1 person." and "0 people." with no table', async ({ page, signIn, cognito, api }) => {
    api!.people.A = [
      line('p-a-1', 'Amahle Admin-HR', `amahle@${SUNBIRD}`, ['hr_staff', 'admin'], ['perm-it', 'perm-approve-offers', 'perm-recruitment']),
      line('p-a-2', 'Bheki Manager', `bheki@${SUNBIRD}`, ['employee', 'manager'], []),
      line('p-a-3', 'Cebo Old-Tick', `cebo@${SUNBIRD}`, ['employee'], [], { approve_offers: true, approve_offers_locked: true }),
      line('p-a-4', 'Duduzile Everything', `dudu@${SUNBIRD}`, ['guest', 'employee', 'manager', 'hr_staff', 'admin'], ['perm-it']),
    ];
    await enter(page, signIn, cognito, api, U.adminA);
    await openUsers(page);
    await expect(rows(page)).toHaveCount(4);
    expect(await rolesCell(page, 'Amahle Admin-HR'), 'Admin before HR; three ticks in the kit order; Approve offers once').toBe('Admin, HR Extra access: Recruitment, Approve offers, Laptop and access');
    expect(await rolesCell(page, 'Bheki Manager'), 'Manager before Employee').toBe('Manager, Employee');
    expect(await rolesCell(page, 'Cebo Old-Tick'), 'approve_offers from an older role still shows').toBe('Employee Extra access: Approve offers');
    expect(await rolesCell(page, 'Duduzile Everything'), 'all five roles in the kit order').toBe('Admin, HR, Manager, Employee, Guest Extra access: Laptop and access');
    // One person.
    api!.people.A = [FOUR[2]!];
    await page.reload();
    await expect(main(page).getByText('1 person.', { exact: true }), 'one person (W-326.3)').toBeVisible();
    await expect(rows(page)).toHaveCount(1);
    // Nobody (a founding-company Admin with no Member row of their own).
    api!.people.A = [];
    await page.reload();
    await expect(main(page).getByText('0 people.', { exact: true }), 'an empty list (W-326.5)').toBeVisible();
    await expect(main(page).locator('table'), 'no table').toHaveCount(0);
    await expect(main(page).getByRole('searchbox'), 'no search').toHaveCount(0);
  });

  // ---------------------------------------------------------------- AC-11 Giving

  st('AC-11 Giving: the drawer, Save roles off until the tick changes, one PUT with exactly {"approve_offers":true}, the drawer closes, "Saved.", the row shows Approve offers; Cancel and Close send nothing', async ({ page, signIn, cognito, api }) => {
    api!.people.A = structuredClone(FOUR);
    await enter(page, signIn, cognito, api, U.adminA);
    await openUsers(page);
    const kagiso = FOUR[0]!;
    // Cancel, Close and Escape, after ticking, send nothing.
    for (const how of ['Cancel', 'Close', 'Escape']) {
      await rowOf(page, kagiso.name).getByRole('button', { name: `Edit ${kagiso.name}'s roles` }).click();
      await expect(drawer(page)).toBeVisible();
      await tickBox(page).check();
      if (how === 'Escape') await page.keyboard.press('Escape');
      else await drawer(page).getByRole('button', { name: how === 'Cancel' ? W.cancel : W.close, exact: true }).click();
      await expect(drawer(page), `${how} closes the drawer`).toHaveCount(0);
      expect(api!.writes(), `${how} sends nothing`).toEqual([]);
      expect(await rolesCell(page, kagiso.name), `${how}: the row is unchanged`).toBe('Employee');
    }
    await rowOf(page, kagiso.name).getByRole('button', { name: `Edit ${kagiso.name}'s roles` }).click();
    const d = drawer(page);
    await expect(d.getByRole('heading', { name: W.drawer, exact: true })).toBeVisible();
    await expect(d.getByText(`${kagiso.name} · ${kagiso.email}`, { exact: true }), 'the drawer description').toBeVisible();
    await expect(d.getByRole('group', { name: W.extra }), 'one Extra access fieldset').toHaveCount(1);
    // Child lock nh-397-page (NH-397 step B, MT-11): the drawer's field holds HR as well as the tick (nh-397-page AC-B5 judges the HR box).
    await expect(d.getByRole('checkbox'), 'two boxes: HR and the tick').toHaveCount(2);
    await expect(d.getByRole('group', { name: W.extra }).getByRole('checkbox', { name: new RegExp(`^${W.tick}`) })).toBeVisible();
    await expect(d.getByText(W.tickHelp, { exact: true }), 'the tick\'s description').toBeVisible();
    await expect(tickBox(page)).not.toBeChecked();
    await expect(tickBox(page)).toBeEnabled();
    await expect(saveButton(page), 'Save roles is off until the tick changes').toBeDisabled();
    await tickBox(page).check();
    await expect(saveButton(page)).toBeEnabled();
    await tickBox(page).uncheck();
    await expect(saveButton(page), 'back to the saved state: off again').toBeDisabled();
    await tickBox(page).check();
    await saveButton(page).click();
    await expect(drawer(page), 'the drawer closes').toHaveCount(0);
    await expect(main(page).getByText(W.saved, { exact: true }), '"Saved." shows').toBeVisible();
    expect(api!.writes().map((c) => [c.url.pathname.replace(/^.*(\/v1\/)/, '$1'), c.url.search, c.rawBody]), 'exactly one PUT, to that person, with exactly {"approve_offers":true}')
      .toEqual([[`/v1/admin/company/offer-approvers/${kagiso.id}`, '', '{"approve_offers":true}']]);
    expect(api!.writes()[0]!.headers['content-type'] ?? '', 'sent as JSON').toContain('application/json');
    expect(await rolesCell(page, kagiso.name), 'the row now shows the tick').toBe('Employee Extra access: Approve offers');
    expect(api!.reads().length, 'no second list read').toBe(1);
  });

  // ---------------------------------------------------------------- AC-12 Taking away and locked

  st('AC-12 Taking away sends {"approve_offers":false}; a locked tick is ticked and disabled with W-326.1 and Save roles stays off', async ({ page, signIn, cognito, api }) => {
    api!.people.A = [...structuredClone(FOUR), structuredClone(LOCKED)].sort((a, b) => a.name.localeCompare(b.name));
    await enter(page, signIn, cognito, api, U.adminA);
    await openUsers(page);
    const lindiwe = FOUR[1]!;
    await rowOf(page, lindiwe.name).getByRole('button', { name: `Edit ${lindiwe.name}'s roles` }).click();
    await expect(tickBox(page)).toBeChecked();
    await expect(saveButton(page)).toBeDisabled();
    await tickBox(page).uncheck();
    await saveButton(page).click();
    await expect(drawer(page)).toHaveCount(0);
    await expect(main(page).getByText(W.saved, { exact: true })).toBeVisible();
    expect(api!.writes().map((c) => [c.url.pathname.replace(/^.*(\/v1\/)/, '$1'), c.rawBody]), 'one PUT with exactly {"approve_offers":false}')
      .toEqual([[`/v1/admin/company/offer-approvers/${lindiwe.id}`, '{"approve_offers":false}']]);
    expect(await rolesCell(page, lindiwe.name), 'the row no longer shows Approve offers').toBe('Employee');
    // Locked.
    await rowOf(page, LOCKED.name).getByRole('button', { name: `Edit ${LOCKED.name}'s roles` }).click();
    await expect(tickBox(page), 'locked: ticked').toBeChecked();
    await expect(tickBox(page), 'locked: cannot be changed').toBeDisabled();
    await expect(drawer(page).getByText(W.locked, { exact: true }), 'locked: W-326.1').toBeVisible();
    await expect(drawer(page).getByText(W.tickHelp, { exact: true }), 'not the kit description').toHaveCount(0);
    await expect(saveButton(page)).toBeDisabled();
    await tickBox(page).click({ force: true, trial: false }).catch(() => undefined);
    await saveButton(page).dispatchEvent('click');
    await page.waitForTimeout(300);
    expect(api!.writes().length, 'no PUT for the locked person').toBe(1);
  });

  // ---------------------------------------------------------------- AC-13 Failures

  st('AC-13 A failed list read shows W-326.2 and Try again, no table; Try again reads once more and shows the table', async ({ page, signIn, cognito, api }) => {
    api!.people.A = structuredClone(FOUR);
    for (const mode of ['server-error', 'forbidden', 'offline', 'not-json', 'wrong-shape'] as const) {
      api!.listMode = mode;
      const before = api!.reads().length;
      if (mode === 'server-error') { await enter(page, signIn, cognito, api, U.adminA); await openUsers(page); } else await page.reload();
      await expect(main(page).getByText(W.loadFail, { exact: true }), `${mode}: W-326.2`).toBeVisible();
      await expect(main(page).locator('table'), `${mode}: no table`).toHaveCount(0);
      await expect(main(page).getByText(/people\.|person\./), `${mode}: no count`).toHaveCount(0);
      await expect(main(page).getByRole('button', { name: W.tryAgain, exact: true })).toBeVisible();
      for (const word of SERVER_WORDS) await expect(main(page).getByText(word), `${mode}: the server's words are not shown`).toHaveCount(0);
      await expect.poll(() => api!.reads().length - before, { message: `${mode}: one read, no retry by itself` }).toBe(1);
      await page.waitForTimeout(300);
      expect(api!.reads().length - before, `${mode}: still one read`).toBe(1);
    }
    api!.listMode = 'ok';
    const before = api!.reads().length;
    await main(page).getByRole('button', { name: W.tryAgain, exact: true }).click();
    await expect(rows(page)).toHaveCount(4);
    await expect(main(page).getByText(W.loadFail, { exact: true }), 'the failure line goes').toHaveCount(0);
    expect(api!.reads().length - before, 'Try again reads once').toBe(1);
  });

  st('AC-13 A failed save keeps the drawer, puts the tick back and shows the save failure line; a 404 also reads the list again once; a second click while saving sends nothing', async ({ page, signIn, cognito, api }) => {
    api!.people.A = structuredClone(FOUR);
    await enter(page, signIn, cognito, api, U.adminA);
    await openUsers(page);
    const kagiso = FOUR[0]!;
    await rowOf(page, kagiso.name).getByRole('button', { name: `Edit ${kagiso.name}'s roles` }).click();
    for (const mode of ['server-error', 'conflict', 'forbidden', 'offline', 'not-found'] as const) {
      api!.writeMode = mode;
      const reads = api!.reads().length;
      const writes = api!.writes().length;
      await tickBox(page).check();
      await saveButton(page).click();
      await expect(drawer(page).getByText(W.saveFail, { exact: true }), `${mode}: the save failure line`).toBeVisible();
      await expect(drawer(page), `${mode}: the drawer stays open`).toBeVisible();
      await expect(tickBox(page), `${mode}: the tick is back to the saved state`).not.toBeChecked();
      await expect(saveButton(page), `${mode}: Save roles off again`).toBeDisabled();
      await expect(main(page).getByText(W.saved, { exact: true }), `${mode}: no "Saved."`).toHaveCount(0);
      for (const word of SERVER_WORDS) await expect(page.getByText(word), `${mode}: no server words`).toHaveCount(0);
      expect(api!.writes().length - writes, `${mode}: one PUT`).toBe(1);
      if (mode === 'not-found') await expect.poll(() => api!.reads().length - reads, { message: '404: the list is read again once' }).toBe(1);
      else { await page.waitForTimeout(300); expect(api!.reads().length - reads, `${mode}: the list is not read again`).toBe(0); }
      expect(await rolesCell(page, kagiso.name), `${mode}: the row is unchanged`).toBe('Employee');
    }
    // One save at a time: a second click while the first runs sends nothing.
    api!.writeMode = 'hold';
    const writes = api!.writes().length;
    await tickBox(page).check();
    await saveButton(page).click();
    await expect.poll(() => api!.writes().length - writes).toBe(1);
    await saveButton(page).click({ force: true }).catch(() => undefined);
    await saveButton(page).dispatchEvent('click').catch(() => undefined);
    await page.waitForTimeout(300);
    expect(api!.writes().length - writes, 'still one PUT while the first runs').toBe(1);
    api!.release();
    await expect(drawer(page)).toHaveCount(0);
    await expect(main(page).getByText(W.saved, { exact: true })).toBeVisible();
    expect(api!.writes().length - writes, 'one PUT in all').toBe(1);
  });

  // ---------------------------------------------------------------- AC-14 Phone

  st('AC-14 At 390 wide: heading, search and every row\'s name and edit button are visible and not under the top bar; the drawer fills the screen and its tick and buttons are reachable', async ({ page, signIn, cognito, api }, testInfo) => {
    st.skip(testInfo.project.name !== 'phone-390', 'The phone line runs at 390 wide.');
    api!.people.A = [...structuredClone(FOUR), structuredClone(LOCKED)].sort((a, b) => a.name.localeCompare(b.name));
    await enter(page, signIn, cognito, api, U.adminA);
    await openUsers(page);
    const topBar = await page.locator('pp-top-navigation').boundingBox();
    expect(topBar, 'the top bar').toBeTruthy();
    const clear = async (what: string, l: Locator) => {
      await l.scrollIntoViewIfNeeded();
      await expect(l, `${what} is visible`).toBeVisible();
      const box = await l.boundingBox();
      expect(box, `${what} has a box`).toBeTruthy();
      const top = await page.evaluate(() => document.querySelector('pp-top-navigation')!.getBoundingClientRect().bottom);
      expect(box!.y, `${what} is not under the top bar`).toBeGreaterThanOrEqual(top - 1);
      expect(box!.x + box!.width, `${what} fits the width`).toBeLessThanOrEqual(391);
      expect(box!.x, `${what} starts on screen`).toBeGreaterThanOrEqual(-1);
    };
    await clear('the heading', page.getByRole('heading', { level: 1, name: W.title, exact: true }));
    await clear('the search', main(page).getByRole('searchbox', { name: W.search }));
    for (const p of api!.people.A) {
      await clear(`${p.name}'s name`, rowOf(page, p.name).getByText(p.name, { exact: true }));
      await clear(`${p.name}'s edit button`, rowOf(page, p.name).getByRole('button', { name: `Edit ${p.name}'s roles`, exact: true }));
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth), 'no sideways scroll').toBeLessThanOrEqual(390);
    await rowOf(page, FOUR[0]!.name).getByRole('button', { name: `Edit ${FOUR[0]!.name}'s roles` }).click();
    // The drawer slides in: wait until it has stopped moving.
    await expect.poll(async () => { const b = await page.locator('.pp-drawer').boundingBox(); return b ? [Math.round(b.x), Math.round(b.width)] : null; }, { message: 'the drawer fills the width of the screen' }).toEqual([0, 390]);
    for (const [what, l] of [['the tick', tickBox(page)], ['Cancel', drawer(page).getByRole('button', { name: W.cancel, exact: true })], ['Save roles', saveButton(page)]] as [string, Locator][]) {
      await l.scrollIntoViewIfNeeded();
      await expect(l, `${what} is visible`).toBeVisible();
      const b = await l.boundingBox();
      const top = await page.evaluate(() => document.querySelector('pp-top-navigation')!.getBoundingClientRect().bottom);
      const drawerTop = (await page.locator('.pp-drawer').boundingBox())!.y;
      expect(b!.y, `${what} is not under the top bar`).toBeGreaterThanOrEqual(Math.min(top, drawerTop) - 1);
      expect(b!.y + b!.height, `${what} is on the screen`).toBeLessThanOrEqual(844 + 1);
    }
    await tickBox(page).check();
    await saveButton(page).click();
    await expect(drawer(page)).toHaveCount(0);
    expect(api!.writes().length, 'the phone save works').toBe(1);
  });

  // ---------------------------------------------------------------- AC-15 Company B

  st('AC-15 B\'s Admin (B\'s Recruitment turned on here) sees only B\'s people; no A name or email on the page', async ({ page, signIn, cognito, api }) => {
    api!.people.A = structuredClone(FOUR);
    api!.people.B = structuredClone(B_PEOPLE);
    api!.modules.B = ['onboarding', 'recruitment'];
    await enter(page, signIn, cognito, api, U.adminB);
    await openUsers(page);
    await expect(rows(page)).toHaveCount(2);
    await expect(main(page).getByText('2 people.', { exact: true })).toBeVisible();
    const text = await page.locator('body').innerText();
    for (const p of FOUR) {
      expect(text, `no ${p.name}`).not.toContain(p.name);
      expect(text, `no ${p.email}`).not.toContain(p.email);
    }
    for (const p of B_PEOPLE) await expect(rowOf(page, p.name), `${p.name} is listed`).toHaveCount(1);
    expect(api!.reads().every((c) => c.company === 'B'), 'every read was made as B').toBe(true);
    expect(api!.reads().every((c) => c.url.search === ''), 'no query names a company').toBe(true);
  });
});

// ======================================================================================== AC-16 on pepla-dev

test.describe('AC-16 pepla-dev', () => {
  test.skip(!ON_DEV, 'AC-16 runs on pepla-dev only.');
  const env = (k: string) => process.env[k] ?? '';
  /** The new seed login of company A (seed-dev.py "offer-tick", secret pepla-dev/e2e/offer-tick, load-e2e-logins.py E2E_OFFER_TICK). */
  const seedLogin = () => ({ email: env('E2E_OFFER_TICK_EMAIL'), password: env('E2E_OFFER_TICK_PASSWORD') });
  const APPROVER_NAME = 'Anele Demo-Approver';

  test('AC-16 @pepla-dev tf gives the seed login the tick on the screen, the seed login then sees Offers, tf takes it away; the walk company\'s Admin sees none of A\'s ids and gets 404 on the seed login', async ({ page, signIn }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop-1280', 'pepla-dev: once, at 1280.');
    test.setTimeout(6 * 60_000);
    const tf = { email: env('E2E_TF_EMAIL'), password: env('E2E_TF_PASSWORD') };
    const tfB = { email: env('E2E_TF_B_EMAIL'), password: env('E2E_TF_B_PASSWORD') };
    const seed = seedLogin();
    for (const [what, l] of [['tf (E2E_TF)', tf], ['tf-b (E2E_TF_B)', tfB], ['the seed login (E2E_OFFER_TICK)', seed]] as const) expect(l.email && l.password, `${what} is set`).toBeTruthy();
    const listOf = async (): Promise<{ people: Line[]; url: string; auth: string }> => {
      const res = page.waitForResponse((r) => r.request().method() === 'GET' && /\/v1\/admin\/company\/offer-approvers$/.test(new URL(r.url()).pathname));
      await openUsers(page);
      const r = await res;
      expect(r.status(), 'the list answers 200').toBe(200);
      return { people: ((await r.json()) as { people: Line[] }).people, url: r.url(), auth: r.request().headers()['authorization'] ?? '' };
    };
    const signInAs = async (l: { email: string; password: string }) => {
      await forgetSignIn(page);
      await signIn.open();
      await signIn.signInAs(l);
      await expect.poll(() => pathOf(page), { timeout: 30_000 }).not.toMatch(/sign-in/);
      await expect(page.locator('main h1').first()).toBeVisible();
    };
    let seedId = '';
    let tfList: Line[] = [];
    try {
      await signInAs(tf);
      const first = await listOf();
      tfList = first.people;
      const approver = tfList.find((p) => p.name === APPROVER_NAME);
      expect(approver, `${APPROVER_NAME} is listed`).toBeTruthy();
      expect(approver?.approve_offers, 'the approver has the tick').toBe(true);
      await expect(extraLine(page, APPROVER_NAME), 'and the row says so').toHaveText(/Approve offers/);
      const seedLine = tfList.find((p) => p.email.toLowerCase() === seed.email.toLowerCase());
      expect(seedLine, 'the seed login is listed').toBeTruthy();
      seedId = seedLine!.id;
      expect(seedLine!.approve_offers, 'the seed login starts without the tick (the seed removes it every run)').toBe(false);
      // Give it on the screen.
      await rowOf(page, seedLine!.name).getByRole('button', { name: `Edit ${seedLine!.name}'s roles` }).click();
      await tickBox(page).check();
      const put = page.waitForResponse((r) => r.request().method() === 'PUT' && new URL(r.url()).pathname.endsWith(`/offer-approvers/${seedId}`));
      await saveButton(page).click();
      expect((await put).status(), 'the PUT answers 200').toBe(200);
      await expect(page.getByText(W.saved, { exact: true })).toBeVisible();
      await expect(extraLine(page, seedLine!.name)).toHaveText(/Approve offers/);
      await page.reload();
      await expect(extraLine(page, seedLine!.name), 'read again: the list shows it').toHaveText(/Approve offers/);
      // The seed login signs in fresh: its sidebar has Offers.
      await signInAs(seed);
      await openNav(page);
      expect(await navLabels(page), 'the seed login now has Offers').toContain('Offers');
      // tf takes it away.
      await signInAs(tf);
      await listOf();
      await rowOf(page, seedLine!.name).getByRole('button', { name: `Edit ${seedLine!.name}'s roles` }).click();
      await tickBox(page).uncheck();
      const put2 = page.waitForResponse((r) => r.request().method() === 'PUT' && new URL(r.url()).pathname.endsWith(`/offer-approvers/${seedId}`));
      await saveButton(page).click();
      expect((await put2).status(), 'taking it away answers 200').toBe(200);
      await expect(extraLine(page, seedLine!.name), 'the list shows it gone').toHaveCount(0);
      // The walk company's Admin: none of A's ids; a PUT on the seed login is 404 (a real call with a real preflight, from the page).
      await signInAs(tfB);
      const other = await listOf();
      for (const p of tfList) expect.soft(other.people.map((x) => x.id), `tf-b's list has no ${p.name}`).not.toContain(p.id);
      const status = await page.evaluate(async ({ url, auth, id }) => {
        const r = await fetch(`${url}/${encodeURIComponent(id)}`, { method: 'PUT', headers: { Authorization: auth, 'Content-Type': 'application/json' }, body: JSON.stringify({ approve_offers: true }) });
        return r.status;
      }, { url: other.url, auth: other.auth, id: seedId });
      expect(status, 'tf-b on A\'s seed login: 404').toBe(404);
    } finally {
      // Always end with the seed login's tick taken away.
      if (seedId) {
        await signInAs(tf).catch(() => undefined);
        const l = await listOf().catch(() => null);
        const mine = l?.people.find((p) => p.id === seedId);
        if (l && mine?.approve_offers) {
          await page.evaluate(async ({ url, auth, id }) => {
            await fetch(`${url}/${encodeURIComponent(id)}`, { method: 'PUT', headers: { Authorization: auth, 'Content-Type': 'application/json' }, body: JSON.stringify({ approve_offers: false }) });
          }, { url: l.url, auth: l.auth, id: seedId }).catch(() => undefined);
        }
      }
    }
  });
});
