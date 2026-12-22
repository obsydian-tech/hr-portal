import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { blocks, stripComments, tfFiles } from './support/infra-harness';
import { ON_DEV, expect, test } from './support/fixtures';
import { runPinsCheck } from './support/nh-413/pins-check';
import { REPO, type Run } from './support/nh-395/world';
import { C, bodyOf, callerOf, say, statusOf } from './support/nh-397/world';
import {
  COUNT_FAILED, HR, LAST_HR, SUB, after, emailOf, countCalls, groupMoves, groupsAfter, move, poolWrites, tableWrites, takeAway, usersRowAfter, world, type Key, type World,
} from './support/nh-433/world';

/**
 * NH-433 (NH-397 follow-up, S-4), lock nh-433: moving an HR person to another role on the older Users route
 * (PUT /v1/admin/users/{userId}, lambda/adminUpdateUser) must not leave a company with no HR person. Red.
 * Spec: onboarding-cards/specs/NH-433.md (spec check passed in round 2). The contract the tests pin beyond the spec's words:
 * cards/nh-433.md (T-433.x).
 *
 * AC-1 to AC-8 run the real handler (and, for AC-3, NH-397's lambda/adminOfferApprovers too) once per call in a fresh Node process against
 * nh-395's fake AWS, over nh-397's world (support/nh-433/world.ts). AC-9 and AC-10 read the Terraform, the declaration and the files the pull
 * request changes, and run the pins and permission checks on the pull request that brings the card in. Nothing reaches AWS or any AI. They run
 * once, at 1280, before merge. AC-11 is the one dev test (the new Cognito permission and the first read of the encrypted company list by this
 * Lambda), once per dev run at desktop.
 *
 * Known limit, not closed by this card (spec D-433.7): two role moves at the same moment on a company's two HR holders can both pass the
 * count and leave none, on this route and on NH-397's. A later card.
 *
 * Expected on today's develop: AC-2, AC-4, AC-5 and AC-8 pass (today's behaviour that must stay); every other test fails.
 */
const once = (): void => test.skip(test.info().project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at 1280, before merge: it runs handlers or reads files.');
const T = (n = 3) => test.setTimeout(n * 60_000);
const NOT_FOUND = { error: 'Not found' };
const FORBIDDEN = { error: 'Forbidden' };
const PAUSED = { error: 'Company paused' };
const INACTIVE = { error: 'Cannot update roles for an inactive user' };

/** The five moves that take hr_staff away (spec section 2 points 1 and 4): three new-shape roles and the old ADMIN and HM. */
const DROPS: [string, unknown][] = [
  ['{"role":"employee"}', { role: 'employee' }],
  ['{"role":"manager"}', { role: 'manager' }],
  ['{"role":"admin"}', { role: 'admin' }],
  ['{"roles":["ADMIN"]}', { roles: ['ADMIN'] }],
  ['{"roles":["HM"]}', { roles: ['HM'] }],
];
/** The moves that keep hr_staff (AC-4). */
const KEEPS: [string, unknown][] = [
  ['{"role":"hr_staff"}', { role: 'hr_staff' }],
  ['{"role":"hr_staff","permissions":["perm-recruitment"]}', { role: 'hr_staff', permissions: ['perm-recruitment'] }],
  ['{"roles":["IT"]}', { roles: ['IT'] }],
  ['{"roles":["TA"]}', { roles: ['TA'] }],
];

/** Nothing written: no group added or removed, no other pool write, no table write; the person's groups and users row as before. */
function nothingWritten(what: string, r: Run, w: World, k: Key) {
  expect.soft(poolWrites(r).map((c) => `${c.op} ${c.input?.GroupName ?? ''}`), `${what}: no pool write`).toEqual([]);
  expect.soft(tableWrites(r).map((c) => `${c.op} ${c.input?.TableName ?? ''}`), `${what}: no table write`).toEqual([]);
  expect.soft(groupsAfter(r, SUB[k]), `${what}: the person's groups are unchanged`).toEqual([...(w.users.find((u) => u.sub === SUB[k])?.groups ?? [])].sort());
  expect.soft(JSON.stringify(usersRowAfter(r, SUB[k])), `${what}: the users row is unchanged`).toBe(JSON.stringify((w.tables['talent-flow-users'] ?? []).find((x) => x['PK']?.S === `USER#${SUB[k]}`)));
}
const lastHr = (what: string, r: Run, w: World, k: Key) => {
  expect.soft([statusOf(r), bodyOf(r)], `${what}: 409 LAST_HR (${say(r)})`).toEqual([409, LAST_HR]);
  nothingWritten(what, r, w, k);
};
/** A 200 move that took hr_staff away from `k` and wrote the users row once. */
const moved = (what: string, r: Run, k: Key) => {
  expect(statusOf(r), `${what}: 200 (${say(r)})`).toBe(200);
  expect.soft(groupsAfter(r, SUB[k]).includes(HR), `${what}: hr_staff is gone from the person`).toBe(false);
  expect.soft(groupMoves(r).filter((m) => m.startsWith('AdminRemoveUserFromGroup')).includes(`AdminRemoveUserFromGroup ${HR}`), `${what}: hr_staff removed once`).toBe(true);
  expect.soft(tableWrites(r).map((c) => `${c.op} ${c.input?.TableName}`), `${what}: the users row is written once`).toEqual(['UpdateItem talent-flow-users']);
};
const counted = (r: Run) => countCalls(r).length > 0;

test.describe('NH-433 · A role move never leaves a company with no HR person (server)', () => {
  // ================================================================================================= AC-1 the only HR holder

  test('AC-1 Only HR holder, moved away: the five moves that drop hr_staff (role employee, manager, admin; old ADMIN and HM) on the only counted HR holder answer 409 LAST_HR and write nothing', () => {
    once(); T(6);
    // hrA is A's only counted HR holder (ownerA lost HR); the pool still has disabled, unconfirmed, two-company, no-Member-row and other companies' HR sign-ins.
    const onlyHrA = world({ hrKeep: ['hrA'] });
    for (const [what, body] of DROPS) lastHr(`A's Administrator moves the only HR holder (hrA) with ${what}`, move(C.adminA, SUB.hrA, body, onlyHrA), onlyHrA, 'hrA');
    // ownerA (admin and HR) is the only holder: moved by another Administrator, and by themself.
    const onlyOwner = world({ hrKeep: ['ownerA'] });
    for (const [what, body] of DROPS) lastHr(`A's Administrator moves the only HR holder (ownerA) with ${what}`, move(C.adminA, SUB.ownerA, body, onlyOwner), onlyOwner, 'ownerA');
    lastHr('the only HR holder moves themself with {"role":"admin"}', move(C.ownerA, SUB.ownerA, { role: 'admin' }, onlyOwner), onlyOwner, 'ownerA');
    // The count is what decides: it was read.
    expect.soft(counted(move(C.adminA, SUB.hrA, { role: 'employee' }, onlyHrA)), 'the 409 comes after reading the hr_staff group and the company list').toBe(true);
  });

  // ================================================================================================= AC-1.1 moved TalentFlow people (child lock nh-433.1)

  test('AC-1.1 A person moved over from TalentFlow (their users row still keyed by the old TalentFlow id, a different id from their sign-in) is still the person being moved: as the only HR holder, a move that drops hr_staff answers 409 LAST_HR and writes nothing; with another holder it answers 200', () => {
    once(); T(4);
    // Child lock nh-433.1, from the NH-433 security review F-1 (onboarding-cards/nh-433/NH-433-security-review.md). TEN-06 gave every TalentFlow
    // person moved to the one sign-in a NEW sign-in id and kept their users row as it was (USER#<old TalentFlow id>), so the admin screen sends the
    // old id as the path. The route changes the sign-in found by the row's email, so the count must skip that person by email too, not only by id.
    const LEGACY: Partial<Record<Key, string>> = { hrA: 'tf-legacy-n433-hr-a', ownerA: 'tf-legacy-n433-owner-a' };
    const legacy = (k: Key, email?: string) => ({ PK: `USER#${LEGACY[k]}`, userId: LEGACY[k]!, ...(email ? { email } : {}) });
    const rowOf = (t: { tables: Record<string, any[]> }, id: string) => (t.tables['talent-flow-users'] ?? []).find((x) => x['PK']?.S === `USER#${id}`);
    const groupsOf = (w: World, k: Key) => [...(w.users.find((u) => u.sub === SUB[k])?.groups ?? [])].sort();
    const refused = (what: string, r: Run, w: World, k: Key) => {
      expect.soft([statusOf(r), bodyOf(r)], `${what}: 409 LAST_HR (${say(r)})`).toEqual([409, LAST_HR]);
      expect.soft(poolWrites(r).map((c) => `${c.op} ${c.input?.GroupName ?? ''}`), `${what}: no pool write`).toEqual([]);
      expect.soft(tableWrites(r).map((c) => `${c.op} ${c.input?.TableName ?? ''}`), `${what}: no table write`).toEqual([]);
      expect.soft(groupsAfter(r, SUB[k]), `${what}: the person's sign-in keeps its groups`).toEqual(groupsOf(w, k));
      expect.soft(JSON.stringify(rowOf(r, LEGACY[k]!)), `${what}: the users row is unchanged`).toBe(JSON.stringify(rowOf(w, LEGACY[k]!)));
      expect.soft(rowOf(w, LEGACY[k]!), `${what}: (setup) the users row is keyed by the old TalentFlow id`).toBeTruthy();
      expect.soft(counted(r), `${what}: the 409 comes after reading the count`).toBe(true);
    };
    // hrA is A's only counted HR holder, and their users row is keyed by the old TalentFlow id.
    const onlyHrA = world({ hrKeep: ['hrA'], rows: { hrA: legacy('hrA') } });
    for (const [what, body] of DROPS) refused(`A's Administrator moves the only HR holder (hrA, old TalentFlow row) with ${what}`, move(C.adminA, LEGACY.hrA!, body, onlyHrA), onlyHrA, 'hrA');
    // The row's email in another case than the sign-in's: the route still finds that sign-in (usernames are not case-sensitive), so it is still them.
    const upper = world({ hrKeep: ['hrA'], rows: { hrA: legacy('hrA', emailOf('hrA').toUpperCase()) } });
    refused('the only HR holder\'s old row holds the email in capitals', move(C.adminA, LEGACY.hrA!, { role: 'employee' }, upper), upper, 'hrA');
    // ownerA (admin and HR) is the only holder, with an old TalentFlow row: moved by another Administrator, and by themself.
    const onlyOwner = world({ hrKeep: ['ownerA'], rows: { ownerA: legacy('ownerA') } });
    refused('A\'s Administrator moves the only HR holder (ownerA, old TalentFlow row) with {"role":"admin"}', move(C.adminA, LEGACY.ownerA!, { role: 'admin' }, onlyOwner), onlyOwner, 'ownerA');
    refused('the only HR holder (old TalentFlow row) moves themself with {"role":"admin"}', move(C.ownerA, LEGACY.ownerA!, { role: 'admin' }, onlyOwner), onlyOwner, 'ownerA');
    // With another counted holder the move goes through as today: the email skip takes out the person being moved and nobody else.
    for (const [what, body] of DROPS) {
      const w = world({ rows: { hrA: legacy('hrA') } });
      const r = move(C.adminA, LEGACY.hrA!, body, w);
      expect(statusOf(r), `hrA (old TalentFlow row) moved with ${what} while ownerA holds HR: 200 (${say(r)})`).toBe(200);
      expect.soft(groupsAfter(r, SUB.hrA).includes(HR), `${what}: hr_staff is gone from hrA's sign-in`).toBe(false);
      expect.soft(groupsAfter(r, SUB.ownerA), `${what}: ownerA keeps admin and HR`).toEqual(['admin', HR]);
      expect.soft(tableWrites(r).map((c) => `${c.op} ${c.input?.TableName}`), `${what}: the users row is written once`).toEqual(['UpdateItem talent-flow-users']);
    }
  });

  // ================================================================================================= AC-2 another HR holder exists

  test('AC-2 Another HR holder exists: the same five moves on one of two counted HR holders answer 200, take hr_staff away from that person only, and the other keeps it', () => {
    once(); T(6);
    for (const [what, body] of DROPS) {
      const w = world();
      const r = move(C.adminA, SUB.hrA, body, w);
      moved(`hrA moved with ${what} while ownerA holds HR`, r, 'hrA');
      expect.soft(groupsAfter(r, SUB.ownerA), `${what}: ownerA keeps admin and HR`).toEqual(['admin', HR]);
      const back = move(C.adminA, SUB.ownerA, body, w);
      moved(`ownerA moved with ${what} while hrA holds HR`, back, 'ownerA');
      expect.soft(groupsAfter(back, SUB.hrA), `${what}: hrA keeps HR`).toEqual([HR]);
    }
  });

  // ================================================================================================= AC-3 same rule as NH-397, two doors

  test('AC-3 Same rule on both doors: NH-397\'s case table gives the same answer on the role move route and on the take-away route ({"hr": false})', () => {
    once(); T(8);
    type Case = { what: string; w: World; who: typeof C.adminA; k: Key; body: unknown; want: number };
    const full = world();
    const ownGone = move(C.ownerA, SUB.ownerA, { role: 'admin' }, full);
    const cases: Case[] = [
      { what: 'two counted holders, one moved', w: world(), who: C.adminA, k: 'hrA', body: { role: 'employee' }, want: 200 },
      { what: 'the only counted holder, with disabled, unconfirmed, two-company, no-Member-row and other companies\' HR sign-ins in the pool', w: world({ hrKeep: ['hrA'] }), who: C.adminA, k: 'hrA', body: { role: 'employee' }, want: 409 },
      { what: 'the only holder is the first Administrator, moved by another Administrator', w: world({ hrKeep: ['ownerA'] }), who: C.adminA, k: 'ownerA', body: { role: 'admin' }, want: 409 },
      { what: 'the only holder takes away their own HR', w: world({ hrKeep: ['ownerA'] }), who: C.ownerA, k: 'ownerA', body: { role: 'admin' }, want: 409 },
      { what: 'an Administrator takes away their own HR while another holds it', w: world(), who: C.ownerA, k: 'ownerA', body: { role: 'admin' }, want: 200 },
      { what: 'after that, the last holder', w: after(full, ownGone), who: C.ownerA, k: 'hrA', body: { role: 'employee' }, want: 409 },
    ];
    expect(statusOf(ownGone), `setting up "after that": ownerA takes away their own HR (${say(ownGone)})`).toBe(200);
    for (const c of cases) {
      const users = move(c.who, SUB[c.k], c.body, c.w);
      const approvers = takeAway(c.who, SUB[c.k], c.w);
      expect.soft(statusOf(approvers), `${c.what}: the take-away route answers ${c.want} (${say(approvers)})`).toBe(c.want);
      expect.soft(statusOf(users), `${c.what}: the role move route answers ${c.want} (${say(users)})`).toBe(c.want);
      if (c.want === 409) {
        expect.soft([bodyOf(users), bodyOf(approvers)], `${c.what}: both say LAST_HR`).toEqual([LAST_HR, LAST_HR]);
        nothingWritten(`${c.what} (role move)`, users, c.w, c.k);
      } else {
        expect.soft(groupsAfter(users, SUB[c.k]).includes(HR), `${c.what}: the role move took hr_staff away`).toBe(false);
      }
    }
    // Each kind of HR sign-in that does not count, on its own, is not "another holder": hrA is the only counted one in every world below.
    for (const [what, k] of [['disabled', 'disabledHrA'], ['not confirmed', 'unconfirmedHrA'], ['in two companies', 'twoCoHrA'], ['no Member row', 'noMemberHrA'], ['company B\'s', 'hrB']] as [string, Key][]) {
      const others = (['disabledHrA', 'unconfirmedHrA', 'twoCoHrA', 'noMemberHrA', 'hrB', 'hrB2', 'adminO', 'adminR', 'hrR'] as Key[]).filter((x) => x !== k);
      const w = world({ hrKeep: ['hrA'], drop: others });
      const r = move(C.adminA, SUB.hrA, { role: 'employee' }, w);
      expect.soft([statusOf(r), bodyOf(r)], `the only other HR sign-in is ${what}: still 409 LAST_HR (${say(r)})`).toEqual([409, LAST_HR]);
    }
    // The target is checked for holding hr_staff, not for being counted (step A's rule): a two-company HR person, no counted holder in A.
    const none = world({ hrKeep: [] });
    lastHr('a two-company HR person moved while A has no counted HR holder', move(C.adminA, SUB.twoCoHrA, { role: 'employee' }, none), none, 'twoCoHrA');
  });

  // ================================================================================================= AC-4 moves that keep HR

  test('AC-4 Moves that keep HR are untouched: role hr_staff, role hr_staff with a tick, old IT and old TA on the only HR holder answer 200, keep hr_staff and never read the count', () => {
    once(); T(4);
    const w = world({ hrKeep: ['hrA'] });
    const want: Record<string, string[]> = {
      '{"role":"hr_staff"}': [HR],
      '{"role":"hr_staff","permissions":["perm-recruitment"]}': [HR, 'perm-recruitment'].sort(),
      '{"roles":["IT"]}': [HR, 'perm-it'].sort(),
      '{"roles":["TA"]}': [HR, 'perm-recruitment'].sort(),
    };
    for (const [what, body] of KEEPS) {
      const r = move(C.adminA, SUB.hrA, body, w);
      expect(statusOf(r), `${what} on the only HR holder: 200 (${say(r)})`).toBe(200);
      expect.soft(groupsAfter(r, SUB.hrA), `${what}: these groups after`).toEqual(want[what]);
      expect.soft(groupMoves(r).filter((m) => m.endsWith(` ${HR}`)), `${what}: hr_staff is neither added nor removed`).toEqual([]);
      expect.soft(tableWrites(r).map((c) => `${c.op} ${c.input?.TableName}`), `${what}: the users row is written once`).toEqual(['UpdateItem talent-flow-users']);
      expect.soft(countCalls(r).map((c) => `${c.service} ${c.op}`), `${what}: the count is never read`).toEqual([]);
    }
  });

  // ================================================================================================= AC-5 people without HR

  test('AC-5 People without hr_staff (an employee, a manager, an Administrator with no HR) are moved as today even when the company has no counted HR holder: 200, never LAST_HR, the count never read', () => {
    once(); T(4);
    const none = world({ hrKeep: [] });
    for (const [what, who, k, body, groups] of [
      ['an employee becomes a manager', C.adminA, 'empA', { role: 'manager' }, ['manager']],
      ['a manager becomes an employee', C.adminA, 'mgrA', { role: 'employee' }, ['employee']],
      ['an Administrator with no HR becomes an employee', C.ownerA, 'adminA', { role: 'employee' }, ['employee']],
      ['an employee gets old ADMIN', C.adminA, 'empA', { roles: ['ADMIN'] }, ['admin', 'perm-approve-offers', 'perm-it', 'perm-recruitment']],
    ] as [string, typeof C.adminA, Key, unknown, string[]][]) {
      const r = move(who, SUB[k], body, none);
      expect(statusOf(r), `${what}: 200 (${say(r)})`).toBe(200);
      expect.soft(groupsAfter(r, SUB[k]), `${what}: these groups after`).toEqual([...groups].sort());
      expect.soft(countCalls(r).map((c) => `${c.service} ${c.op}`), `${what}: the count is never read`).toEqual([]);
    }
  });

  // ================================================================================================= AC-6 every page

  test('AC-6 Every page of hr_staff is read: the only other counted holder on page 2 (page 1 full of HR sign-ins that do not count) lets the move through; with none on any page it is 409 LAST_HR', () => {
    once(); T(4);
    // 70 HR sign-ins that never count for A go first in the pool, so A's own holders sit after the first 60.
    const w = world({ fillers: 70 });
    const r = move(C.adminA, SUB.hrA, { role: 'employee' }, w);
    moved('the other holder (ownerA) is on page 2', r, 'hrA');
    const pages = r.calls.filter((c) => c.service === 'cognito' && c.op === 'ListUsersInGroup' && c.input?.GroupName === HR);
    expect.soft(pages.length, 'more than one page of hr_staff was read').toBeGreaterThan(1);
    const none = world({ fillers: 70, hrKeep: ['hrA'] });
    const x = move(C.adminA, SUB.hrA, { role: 'employee' }, none);
    lastHr('no other counted holder on any page', x, none, 'hrA');
    expect.soft(x.calls.filter((c) => c.service === 'cognito' && c.op === 'ListUsersInGroup' && c.input?.GroupName === HR).length, 'the 409 came after reading every page').toBeGreaterThan(1);
  });

  // ================================================================================================= AC-7 fail closed, only when needed

  test('AC-7 Fail closed and only when needed: if the group list fails, the company list fails or TENANTS_TABLE is missing, a move that drops hr_staff answers 500 and writes nothing; a move that keeps HR and a move of someone without HR answer 200 without reading the count', () => {
    once(); T(6);
    const w = world();
    const failures: [string, Parameters<typeof move>[4]][] = [
      ['the hr_staff group list fails', { cognitoFail: ['ListUsersInGroup'] }],
      ['the company list (Member rows) fails', { fail: { service: 'dynamodb', ops: ['Query'], name: 'InternalServerError', message: 'fake DynamoDB: Query is unavailable' } }],
      ['TENANTS_TABLE is missing', { env: { TENANTS_TABLE: undefined } }],
    ];
    for (const [what, o] of failures) {
      // hrA has another holder (ownerA), so a build that "assumes another holder" on a failure would answer 200 here.
      const r = move(C.adminA, SUB.hrA, { role: 'employee' }, w, o);
      expect.soft([statusOf(r), bodyOf(r)], `${what}, a move that drops hr_staff: 500 (${say(r)})`).toEqual([500, COUNT_FAILED]);
      nothingWritten(`${what}, a move that drops hr_staff`, r, w, 'hrA');
      const keep = move(C.adminA, SUB.hrA, { roles: ['IT'] }, w, o);
      expect.soft(statusOf(keep), `${what}, a move that keeps HR: 200 (${say(keep)})`).toBe(200);
      expect.soft(countCalls(keep).map((c) => `${c.service} ${c.op}`), `${what}, a move that keeps HR: the count is never read`).toEqual([]);
      const plain = move(C.adminA, SUB.empA, { role: 'manager' }, w, o);
      expect.soft(statusOf(plain), `${what}, a move of someone without HR: 200 (${say(plain)})`).toBe(200);
      expect.soft(countCalls(plain).map((c) => `${c.service} ${c.op}`), `${what}, a move of someone without HR: the count is never read`).toEqual([]);
    }
  });

  // ================================================================================================= AC-8 nothing else moves

  test('AC-8 The checks in front stay in front: company B\'s Administrator gets 404, a paused company 403, an access token and a non-Administrator 403, an inactive user 409 as today, and none of them reach the count or write', () => {
    once(); T(4);
    const only = world({ hrKeep: ['hrA'] });
    const refused: [string, typeof C.adminA, unknown[], Record<string, unknown>?][] = [
      ['company B\'s Administrator on A\'s only HR holder', C.adminB, [404, NOT_FOUND]],
      ['a paused company\'s Administrator', C.pausedAdminA, [403, PAUSED]],
      ['an Administrator\'s access token', callerOf('adminA', { extra: { token_use: 'access' } }), [403, { error: 'Admin role required' }]],
      ['HR who is not an Administrator', callerOf('hrA'), [403, FORBIDDEN]],
    ];
    for (const [what, who, want] of refused) {
      const r = move(who, SUB.hrA, { role: 'employee' }, only);
      expect.soft([statusOf(r), bodyOf(r)], `${what}: ${want[0]} as today (${say(r)})`).toEqual(want);
      expect.soft(countCalls(r).map((c) => `${c.service} ${c.op}`), `${what}: never reaches the count`).toEqual([]);
      nothingWritten(what, r, only, 'hrA');
    }
    const inactive = world({ hrKeep: ['hrA'], rows: { hrA: { status: 'INACTIVE' } } });
    const x = move(C.adminA, SUB.hrA, { role: 'employee' }, inactive);
    expect.soft([statusOf(x), bodyOf(x)], `an inactive user: 409 with today's words (${say(x)})`).toEqual([409, INACTIVE]);
    expect.soft(countCalls(x).map((c) => `${c.service} ${c.op}`), 'an inactive user: never reaches the count').toEqual([]);
    nothingWritten('an inactive user', x, inactive, 'hrA');
  });

  // ================================================================================================= AC-9 permissions

  test('AC-9 Permissions: the adminUpdateUser policy gains exactly ListUsersInGroup on its pool and one Query-only statement on the tenants table; the function gets TENANTS_TABLE; no AdminGetUser, no new key line, no wildcard; the declaration matches; on the pull request nothing else in IAM moves and the pins and permission checks pass', () => {
    once(); T(10);
    const pins = (...a: string[]) => JSON.parse(execFileSync('node', [join(__dirname, 'support', 'pins', 'pins.mjs'), 'iam', '--root', REPO, ...a], { cwd: REPO, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }));
    const OWNER = 'talent-flow-infra/aws_iam_role_policy.admin_update_user';
    const POOL = 'arn:aws:cognito-idp:af-south-1:${var.aws_account_id}:userpool/${local.tf_naleko_pool_id}';
    const NEW = [
      `Allow cognito-idp:ListUsersInGroup ${POOL} null`,
      'Allow dynamodb:Query arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_tenants_table} null',
    ];
    const now = pins();
    const lines: string[] = (now.owners[OWNER]?.lines ?? []).filter((l: string) => /^(Allow|Deny) /.test(l));
    for (const l of NEW) expect.soft(lines.filter((x) => x === l).length, `the policy holds "${l}" once`).toBe(1);
    expect.soft(lines.filter((l) => /dynamodb:/.test(l) && /tenants/.test(l)), 'Query is the only action on the tenants table').toEqual([NEW[1]]);
    expect.soft(lines.filter((l) => /cognito-idp:AdminGetUser /.test(l)), 'no AdminGetUser').toEqual([]);
    expect.soft(lines.filter((l) => (/^Allow \S+ \* /.test(l) && !/^Allow xray:/.test(l)) || /(userpool|table)\/\*/.test(l)), 'no wildcard resource (X-Ray aside), no "every pool" or "every table"').toEqual([]);
    expect.soft(lines.filter((l) => /^Allow \S*\*\S* /.test(l)), 'no wildcard action').toEqual([]);
    // The function: TENANTS_TABLE from the same local as the policy.
    const fn = blocks(tfFiles(join(REPO, 'talent-flow-infra')), 'resource').find((b) => b.labels[0] === 'aws_lambda_function' && b.labels[1] === 'admin_update_user');
    expect(fn, 'aws_lambda_function.admin_update_user').toBeTruthy();
    expect.soft(/^\s*TENANTS_TABLE\s*=\s*local\.tf_tenants_table\s*$/m.test(stripComments(fn!.body)), 'the function gets TENANTS_TABLE = local.tf_tenants_table').toBe(true);
    // The declaration is the card's, with exactly the two lines and the one permission-check line.
    const declared = JSON.parse(readFileSync(join(__dirname, 'allow', 'nh-433.json'), 'utf8'));
    expect(declared.card, 'allow/nh-433.json is the card\'s').toBe('nh-433');
    expect.soft((declared.iam ?? []).map((x: any) => `${x.role} ${x.line}`).sort(), 'the declaration holds exactly the two new lines').toEqual(NEW.map((l) => `${OWNER} ${l}`).sort());
    expect.soft(declared.files ?? [], 'the declaration changes no watched file').toEqual([]);
    // On the pull request that brings the card in: only this policy moved, by exactly the two lines; nothing else; the checks pass.
    const base = baseCommit();
    expect(landing(base) || landed(base), 'the build is here: lambda/shared/last-hr.mjs exists').toBe(true);
    if (!landing(base)) return;
    const was = pins('--at', base);
    const keys = [...new Set([...Object.keys(was.owners), ...Object.keys(now.owners)])];
    const changed = keys.filter((k) => JSON.stringify(was.owners[k] ?? null) !== JSON.stringify(now.owners[k] ?? null));
    expect.soft(changed.filter((k) => k !== OWNER && !/aws_lambda_function\.admin_update_user$/.test(k)), 'no other role, policy, function, route or key changed').toEqual([]);
    const before: string[] = (was.owners[OWNER]?.lines ?? []);
    const nowAll: string[] = (now.owners[OWNER]?.lines ?? []);
    expect.soft(before.filter((l) => !nowAll.includes(l)), 'nothing left the policy').toEqual([]);
    expect.soft(nowAll.filter((l) => !before.includes(l)).sort(), 'exactly the two lines joined the policy').toEqual([...NEW].sort());
    const tfChanged = git('diff', '--name-only', `${base}...HEAD`, '--', 'talent-flow-infra', 'infra').split('\n').filter(Boolean).sort();
    expect.soft(tfChanged, 'only these Terraform files change').toEqual(['talent-flow-infra/talent-flow-iam.tf', 'talent-flow-infra/talent-flow-lambdas.tf']);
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

  // ================================================================================================= AC-10 nothing outside the door

  test('AC-10 Nothing outside the door: the build touches only adminUpdateUser, the new lambda/shared/last-hr.mjs and the two Terraform files; adminOfferApprovers, the app, the API, infra/, the help pictures and every other shared file are unchanged; the new file names no AWS write', () => {
    once(); T(3);
    const file = join(REPO, 'lambda', 'shared', 'last-hr.mjs');
    expect(existsSync(file), 'lambda/shared/last-hr.mjs exists').toBe(true);
    const src = stripJs(readFileSync(file, 'utf8'));
    expect.soft(/export\s+(async\s+)?function\s+otherHrHolder\s*\(/.test(src), 'last-hr.mjs exports otherHrHolder').toBe(true);
    expect.soft(src.match(/\b(Admin(Add|Remove)\w*|AdminCreateUser|AdminDeleteUser|AdminDisableUser|PutItem|UpdateItem|DeleteItem|TransactWriteItems|BatchWriteItem)Command\b/g) ?? [], 'last-hr.mjs makes no AWS write').toEqual([]);
    const base = baseCommit();
    if (!landing(base)) return;
    const ALLOWED = new Set([
      'lambda/adminUpdateUser/index.js', 'lambda/adminUpdateUser/settings.test.js', 'lambda/shared/last-hr.mjs',
      'talent-flow-infra/talent-flow-iam.tf', 'talent-flow-infra/talent-flow-lambdas.tf', 'scripts/ci/acceptance-spec-seconds.json',
    ]);
    // Files under pepla-web/e2e/acceptance/ come with the lock commits; the "Acceptance tests locked" check judges them.
    const changed = git('diff', '--name-only', `${base}...HEAD`).split('\n').filter(Boolean).filter((f) => !f.startsWith('pepla-web/e2e/acceptance/'));
    expect.soft(changed.filter((f) => !ALLOWED.has(f)), 'no other file changes (pepla-web, api, openapi.d.ts, infra/, adminOfferApprovers, other shared files, help pictures)').toEqual([]);
  });
});

// ---------------------------------------------------------------- AC-11 On pepla-dev (judged after merge)

test('AC-11 @pepla-dev Company B\'s Administrator moves its own test person (holds HR, never signs in) off HR: the count runs on the real pool and company list, so the answer is 200 or 409 LAST_HR, never 500', async ({ page }, testInfo) => {
  test.skip(!ON_DEV, 'Runs on pepla-dev only: a new Cognito permission and the first read of the encrypted company list by this Lambda.');
  test.skip(testInfo.project.name !== 'desktop-1280', 'Runs once per dev run, at desktop.');
  test.setTimeout(5 * 60_000);
  const env = (k: string): string => process.env[k] ?? '';
  const adminB = { email: env('E2E_ADMIN_B_EMAIL'), password: env('E2E_ADMIN_B_PASSWORD') };
  expect(adminB.email && adminB.password, 'E2E_ADMIN_B (admin-b, company B\'s Administrator) is loaded').toBeTruthy();
  const { devEnv } = await import('./support/ten-02/dev');
  const { clientId, region } = devEnv();
  const appEnv = readFileSync(join(REPO, 'pepla-web', 'src', 'environments', 'environment.ts'), 'utf8');
  const tfApi = (/talentFlowApiUrl\s*:\s*['"`]([^'"`]+)['"`]/.exec(appEnv)?.[1] ?? '').replace(/\/+$/, '').replace(/\/v1$/, '');
  expect(tfApi, 'pepla-web\'s talentFlowApiUrl points at pepla-dev\'s TalentFlow API').toMatch(/^https:\/\/[^/]+\.execute-api\./);
  const signedIn = await page.request.post(`https://cognito-idp.${region}.amazonaws.com/`, {
    headers: { 'content-type': 'application/x-amz-json-1.1', 'x-amz-target': 'AWSCognitoIdentityProviderService.InitiateAuth' },
    data: JSON.stringify({ AuthFlow: 'USER_PASSWORD_AUTH', ClientId: clientId, AuthParameters: { USERNAME: adminB.email, PASSWORD: adminB.password } }),
  });
  expect(signedIn.status(), 'admin-b signs in at Cognito').toBe(200);
  const token = ((await signedIn.json()) as any).AuthenticationResult.IdToken as string;
  const send = async (method: 'GET' | 'POST' | 'PUT', path: string, data?: unknown) => {
    const r = await page.request.fetch(`${tfApi}${path}`, { method, headers: { Authorization: `Bearer ${token}`, ...(data === undefined ? {} : { 'content-type': 'application/json' }) }, ...(data === undefined ? {} : { data: JSON.stringify(data) }) });
    const text = await r.text().catch(() => '');
    let body: any = null; try { body = JSON.parse(text); } catch { /* not JSON */ }
    return { status: r.status(), body, text };
  };
  // The card's own test person in company B (a blackhole address; made once, kept). It never signs in, so it is never a counted HR holder,
  // and moving it changes nobody else. 201 the first time, 409 (already there) after that.
  const made = await send('POST', '/v1/admin/users', { email: AC11_EMAIL, givenName: 'Nhfour', familyName: 'Threethree', role: 'hr_staff' });
  expect([201, 200, 409], `the test person is made or already there (${made.text.slice(0, 300)})`).toContain(made.status);
  // Company B's user list, every page (the list reads the users table a page at a time and hands back nextToken).
  let me: any;
  let next = '';
  for (let i = 0; i < 50 && !me; i++) {
    const list = await send('GET', `/v1/admin/users${next ? `?nextToken=${encodeURIComponent(next)}` : ''}`);
    expect(list.status, `company B's user list (${list.text.slice(0, 300)})`).toBe(200);
    me = ((list.body?.users ?? []) as any[]).find((u) => String(u.email ?? '').toLowerCase() === AC11_EMAIL);
    next = String(list.body?.nextToken ?? '');
    if (!next) break;
  }
  expect(me?.userId, 'the test person is on company B\'s user list').toBeTruthy();
  const path = `/v1/admin/users/${encodeURIComponent(String(me.userId))}`;
  // Give HR (adds hr_staff: no count), then take it away (drops hr_staff: the count runs).
  const give = await send('PUT', path, { role: 'hr_staff' });
  expect(give.status, `the test person holds HR again (${give.text.slice(0, 300)})`).toBe(200);
  const take = await send('PUT', path, { role: 'employee' });
  expect.soft(take.body, `the count did not fail (a missing permission or key line answers 500 "Failed to verify HR holders") (${take.text.slice(0, 300)})`).not.toEqual(COUNT_FAILED);
  expect([200, 409], `the move answers 200 (company B has a counted HR holder) or 409 LAST_HR (it has none) (${take.text.slice(0, 300)})`).toContain(take.status);
  if (take.status === 409) expect(take.body, 'a 409 here is LAST_HR').toEqual(LAST_HR);
});

const AC11_EMAIL = 'pepla-e2e-nh433@blackhole.postmarkapp.com';

const git = (...a: string[]): string => execFileSync('git', a, { cwd: REPO, encoding: 'utf8', stdio: 'pipe', maxBuffer: 64 * 1024 * 1024 });
function gitOk(base: string, path: string): boolean {
  try { execFileSync('git', ['cat-file', '-e', `${base}:${path}`], { cwd: REPO, stdio: 'pipe' }); return true; } catch { return false; }
}
/** The pull request that brings the build in: the base has no lambda/shared/last-hr.mjs, this tree has it. */
const landing = (base: string): boolean => !gitOk(base, 'lambda/shared/last-hr.mjs') && existsSync(join(REPO, 'lambda', 'shared', 'last-hr.mjs'));
/** After the merge: the base has it too. */
const landed = (base: string): boolean => gitOk(base, 'lambda/shared/last-hr.mjs') && existsSync(join(REPO, 'lambda', 'shared', 'last-hr.mjs'));
/** Comments out of a JS file (line and block). */
const stripJs = (s: string): string => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
function baseCommit(): string {
  const g = (...a: string[]) => git(...a).trim();
  for (const ref of ['origin/develop', 'develop']) { try { return g('merge-base', 'HEAD', ref); } catch { /* next */ } }
  if (process.env['GITHUB_ACTIONS'] === 'true') {
    try { g('rev-parse', '--verify', '-q', 'HEAD^1'); } catch { g('fetch', '--no-tags', '--quiet', '--depth=2', 'origin', process.env['GITHUB_SHA'] ?? g('rev-parse', 'HEAD')); }
    try { return g('rev-parse', 'HEAD^1'); } catch { /* none */ }
  }
  throw new Error('develop is not known (git merge-base HEAD origin/develop): no base');
}
