import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { TestInfo } from '@playwright/test';
import { ON_DEV, expect, test, type Login } from './support/fixtures';
import { forgetSignIn } from './support/sign-in-again';
import { blocks } from './support/infra-harness';
import { baseCommit, baseInfra, changedFiles, nowInfra, resource, resourceKeys, squash, statementKey, statementsOf, textAt, textNow } from './support/rec-06.2/terraform';
import { runSeed } from './support/rec-06.2/seed';
import {
  A, B, DOC, HR_A, HR_B, ID, MAIL, OTHER_A, SUB, after, cognitoCalls, dyn, employee, employeeToken, employeeWrites, holds, leaves, mails, meRoutes, newLines, norm,
  ownerRoutes, resend, row, rowOf, starts, subOf, tables, unusedSignIn, world, type Line, type Row, type Run, type World,
} from './support/nh-289/harness';

/**
 * NH-289 · A recruitment hire uploads their own documents (REC-06.2 leftovers, Q-1 a; red). Jira NH-289, follow-up of REC-06.2 (NH-285).
 * Spec: /mnt/project-files/onboarding-cards/specs/NH-289.md (AC-1 to AC-10, AC-1b; spec check passed in two rounds, 8 Dec 2026). Decisions D-289.1 to D-289.9.
 * Notes and the choices the spec leaves open: cards/nh-289.md.
 *
 * When HR sends the invite again (POST /v1/employees/{id}/invite) and the invite succeeds, resendInvite writes the sign-in the invite made or reused
 * into the row's user_sub when the row has no owner: one conditional UpdateItem (the row exists, the caller's company, no other owner), best effort.
 *
 * Lambda tests (AC-1 to AC-7) run the real lambda/resendInvite, the three owner routes and the four /v1/me routes, each call in a fresh Node process,
 * against the TEN-02 fake AWS with support/nh-289/fake-aws in front of it (the owner write can fail, hang or race a delete). AC-8 and AC-9 read infra/
 * and the Lambda folder as text and judge THIS CHANGE (the pull request's own diff against its base), never a fixed commit. AC-10 is the seed (text and a
 * real run against an in-memory DynamoDB) and one test on pepla-dev in the company walk step (judged after merge, red until then).
 * Everything runs once, at 1280: nothing here has a screen. Nothing calls AWS, Postmark or any AI service.
 */

// ---------------------------------------------------------------- set-up

function once(testInfo: TestInfo): void {
  test.skip(ON_DEV, 'No-backend run only: it runs the Lambdas against a fake AWS or reads the repository as text.');
  test.skip(testInfo.project.name !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
}

/** AC-8 and AC-9 judge this change's own diff, so they mean something only on a change that builds NH-289 (one that touches lambda/resendInvite/). */
// Child lock of nh-388-b (NH-388 step B): once NH-289 is in the base (its own spec file is there), a later card that edits resendInvite is
// not NH-289's build; AC-8 and AC-9 judge NH-289's own change only.
const nh289Landed = (base: string): boolean => textAt(base, 'pepla-web/e2e/acceptance/nh-289.spec.ts') !== null;
const buildsThisCard = (changed: string[], base = baseCommit()): boolean => changed.some((f) => /^lambda\/resendInvite\//.test(f)) && !nh289Landed(base);

function ok(r: Run, status: number, what: string): void {
  expect(r.hung, `${what}: the handler answered (${r.hung})`).toBeUndefined();
  expect(r.error, `${what}: the handler did not throw (${r.error?.message})`).toBeUndefined();
  expect(r.status, `${what}: HTTP ${status} (got ${r.status}, ${r.raw.slice(0, 300)})`).toBe(status);
}
const sorted = (o: unknown) => Object.keys((o ?? {}) as object).sort();
const S = (r: Row | undefined, k: string) => (r?.[k] as { S?: string } | undefined)?.S;
/** A row without the given attributes, as canonical text. */
const without = (r: Row | undefined, ...keys: string[]) => norm(Object.fromEntries(Object.entries(r ?? {}).filter(([k]) => !keys.includes(k)).sort(([a], [b]) => a.localeCompare(b))));
const withAttrs = (r: Row, set: Record<string, string | undefined>): Row => {
  const out: Row = { ...r };
  for (const [k, v] of Object.entries(set)) { if (v === undefined) delete out[k]; else out[k] = { S: v }; }
  return out;
};
/** Today's answer fields (REC-06.2 AC-1, written out): a field added for everyone is caught too. */
const TODAY_FIELDS = ['email', 'expiresAt', 'sentAt', 'sentTo', 'status'];

/** The one owner write: exactly one write call on employees, an UpdateItem keyed by employee_id only. */
function theOwnerWrite(r: Run, id: string, what: string) {
  const w = employeeWrites(r);
  expect(w.map((c) => c.op), `${what}: exactly one write to employees, an UpdateItem (no PutItem that replaces the row, no batch or transaction)`).toEqual(['UpdateItem']);
  expect(w[0]!.input?.Key, `${what}: keyed by employee_id only, this person's`).toEqual({ employee_id: { S: id } });
  return w[0]!;
}

/** After the write the row is exactly the row before plus user_sub (nothing else set, removed or changed). */
function onlyOwnerAdded(before: Row, r: Run, id: string, sub: string, what: string): void {
  const now = rowOf(r.tables, id);
  expect(now, `${what}: the row is still there`).toBeTruthy();
  expect(S(now, 'user_sub'), `${what}: user_sub is the sign-in the invite made or reused`).toBe(sub);
  expect(without(now, 'user_sub'), `${what}: and nothing else on the row changed`).toBe(without(before, 'user_sub'));
  expect((r.tables['employees'] ?? []).length, `${what}: no row was added to employees`).toBe(tables()['employees']!.length);
}

/** The write's condition, read as DynamoDB reads it, on the row and on the rows it must refuse. */
function conditionGuards(write: { input: any }, before: Row, sub: string, caller: string, what: string, legacyRow = false): void {
  const otherCompany = caller === A ? B : A;
  const cases: Array<[string, Row, boolean]> = [
    ['the row as it was read', before, true],
    ['the row moved to another company', withAttrs(before, { tenant_id: otherCompany }), false],
    ['the row with another owner', withAttrs(before, { user_sub: SUB.someoneElse }), false],
    ['no row at all (a delete between the read and the write)', {}, false],
  ];
  if (!legacyRow) cases.push(['the same row with no company field, while the caller is not the founding client', withAttrs(before, { tenant_id: undefined }), false]);
  const got = holds(write, cases.map((c) => c[1]));
  cases.forEach(([label, , want], i) => expect(got[i], `${what}: the write's condition ${want ? 'holds' : 'refuses'} ${label}`).toBe(want));
  expect(JSON.stringify(write.input?.ExpressionAttributeValues ?? {}), `${what}: the condition carries the caller's company`).toContain(caller);
  expect(JSON.stringify(write.input ?? {}), `${what}: the write carries the new owner's sub`).toContain(sub);
}

const ERROR_NAME = /^[A-Z][A-Za-z]*(Exception|Error)$/;
/** One new log line: the employee id and, at most, one error name; nothing else (no email, name, phone, link, token, sub, company). */
function oneQuietLine(lines: Line[], id: string, what: string, names?: string[]): void {
  expect(lines, `${what}: exactly one new log line (${JSON.stringify(lines).slice(0, 400)})`).toHaveLength(1);
  const l = leaves(lines[0]!.extra);
  expect(l, `${what}: it names the employee id`).toContain(id);
  const rest = l.filter((x) => x !== id);
  expect(rest.length, `${what}: and at most one error name besides (${JSON.stringify(rest)})`).toBeLessThanOrEqual(1);
  for (const x of rest) expect(x, `${what}: the other value is an error name`).toMatch(ERROR_NAME);
  if (names) expect(names, `${what}: the error name is ${names.join(' or ')}`).toContain(rest[0]);
}

/** No log line of the run holds an address, a name, the phone, a link, a token, a sign-in id or a company id. */
function cleanLogs(r: Run, subs: string[], what: string): void {
  const FORBIDDEN: Array<[string, RegExp]> = [
    ['an address', /@/],
    ['a name', /naledi|dlamini|ndlovu|mokoena|ayanda|khumalo/i],
    ['the phone number', /082\s?555\s?0199|0825550199/],
    ['an invite link', /set-password|https?:/i],
    ['a token', /(?<![A-Za-z0-9_-])[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])/],
    ['a company id', /ten_[0-9a-z]{26}/],
  ];
  for (const l of r.calls.filter((c) => c.service === 'log') as Line[]) {
    const text = `${l.message} ${leaves(l.extra).join(' ')}`;
    for (const [thing, re] of FORBIDDEN) expect(text, `${what}: no log line holds ${thing}: ${text.slice(0, 300)}`).not.toMatch(re);
    for (const s of subs.filter(Boolean)) expect(text, `${what}: no log line holds a sign-in id: ${text.slice(0, 300)}`).not.toContain(s);
  }
}

/** A good send: HR of A to A's recruitment hire (no owner, no sign-in yet). */
const goodSend = (over: Partial<World> = {}) => resend(HR_A, ID.hireA, world(over));

// ---------------------------------------------------------------- the tests

test.describe('NH-289 A recruitment hire owns their record once HR sends the invite', () => {
  // -------------------------------------------------------------- AC-1
  test('AC-1 The owner is recorded: HR of A sends the invite to A\'s INVITED recruitment hire with no owner: 200 as today, exactly one UpdateItem on employees for that id setting only user_sub to the sub of the sign-in the invite made; the same for an existing unused sign-in (its sub), and for a founding-client row with no company field when HR of the founding client sends (legacy rule on), where HR of any other company gets 404 and nothing is written', async ({}, testInfo) => {
    once(testInfo);
    // (a) A new sign-in.
    const before = rowOf(tables(), ID.hireA)!;
    const run = goodSend();
    ok(run, 200, '(a) HR of A sends the invite to A\'s recruitment hire');
    expect(run.body.status, '(a) the answer says ok').toBe('ok');
    expect(sorted(run.body), '(a) the answer has exactly today\'s fields').toEqual(TODAY_FIELDS);
    expect(run.body.sentTo, '(a) sentTo is the person\'s address as today').toBe(MAIL.hireA);
    const sub = subOf(run, MAIL.hireA);
    expect(sub, '(a) the invite made a sign-in for the person').toBeTruthy();
    expect([SUB.hrA, SUB.hrB, SUB.otherA, ID.hireA, STAFF_OF_A], '(a) the sign-in is the person\'s own, not HR\'s, not the path\'s, not anything in the request').not.toContain(sub);
    const w = theOwnerWrite(run, ID.hireA, '(a)');
    onlyOwnerAdded(before, run, ID.hireA, sub!, '(a)');
    conditionGuards(w, before, sub!, A, '(a)');
    expect(starts(run), '(a) the workflow start happens as today (one StartExecution)').toHaveLength(1);
    expect(mails(run).map((m: any) => m.message?.To), '(a) the email goes to the person as today').toEqual([MAIL.hireA]);
    cleanLogs(run, [sub!], '(a)');

    // (b) The sign-in already exists and nobody has used it (an earlier invite): the existing sign-in's sub is written.
    const earlier = 'nh289-sub-hire-a-earlier';
    const runB = goodSend({ cognito: { users: [...world().cognito.users, unusedSignIn(MAIL.hireA, earlier)] } });
    ok(runB, 200, '(b) the invite again, the person\'s sign-in already made and unused');
    expect(cognitoCalls(runB).map((c: any) => c.op), '(b) the existing sign-in is reused (UsernameExistsException path)').toContain('AdminGetUser');
    expect(runB.cognito.users.filter((u) => u.username.toLowerCase() === MAIL.hireA).map((u) => u.sub), '(b) no second sign-in is made').toEqual([earlier]);
    const wB = theOwnerWrite(runB, ID.hireA, '(b)');
    onlyOwnerAdded(before, runB, ID.hireA, earlier, '(b)');
    conditionGuards(wB, before, earlier, A, '(b)');
    sameAnswer(runB, run, '(b)');

    // (c) A founding-client row with no company field, HR of the founding client (legacy rule on, A is the founding client): the owner is written.
    const legacyBefore = rowOf(tables(), ID.legacy)!;
    expect(S(legacyBefore, 'tenant_id'), '(c) the founding-client row has no company field').toBeUndefined();
    const runC = resend(HR_A, ID.legacy, world(), { legacy: true });
    ok(runC, 200, '(c) HR of the founding client sends the invite to a founding-client row');
    const subC = subOf(runC, MAIL.legacy);
    expect(subC, '(c) a sign-in was made').toBeTruthy();
    const wC = theOwnerWrite(runC, ID.legacy, '(c)');
    onlyOwnerAdded(legacyBefore, runC, ID.legacy, subC!, '(c)');
    conditionGuards(wC, legacyBefore, subC!, A, '(c)', true);
    // (c') HR of any other company on that row: 404, nothing written, no sign-in made.
    const cross = resend(HR_B, ID.legacy, world(), { legacy: true });
    ok(cross, 404, '(c\') HR of B on the founding-client row');
    expect(employeeWrites(cross), '(c\') nothing written to employees').toEqual([]);
    expect(subOf(cross, MAIL.legacy), '(c\') no sign-in made').toBeUndefined();
    // (c'') The legacy rule off: the same row is nobody's, so HR of A gets 404 and nothing is written (no "missing company" shortcut).
    const off = resend(HR_A, ID.legacy, world(), { legacy: false });
    ok(off, 404, '(c\'\') the legacy rule off, HR of A on the founding-client row');
    expect(employeeWrites(off), '(c\'\') nothing written to employees').toEqual([]);
  });

  // -------------------------------------------------------------- AC-1b
  test('AC-1b Never makes a row: a founding-client row (legacy rule on) that is deleted between the read and the write: the write fails on its own condition, no item appears in employees, and the answer is today\'s 200', async ({}, testInfo) => {
    once(testInfo);
    const base = resend(HR_A, ID.legacy, world(), { legacy: true });
    ok(base, 200, 'the plain send on the founding-client row');
    const run = resend(HR_A, ID.legacy, world({ nh289: { vanish: true } }), { legacy: true });
    ok(run, 200, 'the row goes between the read and the write');
    expect(run.calls.some((c: any) => c.service === 'nh289' && c.op === 'vanished'), 'the fake deleted the row just before the write (the write was tried)').toBe(true);
    const w = employeeWrites(run);
    expect(w.map((c) => c.op), 'the one write tried is an UpdateItem').toEqual(['UpdateItem']);
    expect(String(w[0]!.input?.ConditionExpression ?? ''), 'its condition says the row must exist').toMatch(/attribute_exists\s*\(\s*(#\w+|employee_id)\s*\)/);
    expect(holds(w[0]!, [{}])[0], 'and that condition refuses a missing row').toBe(false);
    expect(rowOf(run.tables, ID.legacy), 'no row with that id exists afterwards (no stub of employee_id and user_sub)').toBeUndefined();
    expect((run.tables['employees'] ?? []).length, 'employees holds one row fewer than at the start, none added').toBe(tables()['employees']!.length - 1);
    sameAnswer(run, base, 'the answer');
    expect(starts(run), 'the workflow start still happens').toHaveLength(1);
    expect(mails(run), 'the email still goes').toHaveLength(1);
    oneQuietLine(newLines(run, base), ID.legacy, 'the failed write', ['ConditionalCheckFailedException']);
  });

  // -------------------------------------------------------------- AC-2
  test('AC-2 Never takes over: a row whose owner is already this sign-in is left as it is; a row whose owner is a different sign-in keeps that owner, the answer is 200 as today, the email and the workflow start happen, and one log line names the employee id and the error name only', async ({}, testInfo) => {
    once(testInfo);
    const base = goodSend();
    ok(base, 200, 'the plain send');
    // Same owner: the row already holds this sign-in (an earlier, unused one).
    const earlier = 'nh289-sub-hire-a-earlier';
    const same = world({ cognito: { users: [...world().cognito.users, unusedSignIn(MAIL.hireA, earlier)] } });
    same.tables['employees'] = same.tables['employees']!.map((r) => (S(r, 'employee_id') === ID.hireA ? withAttrs(r, { user_sub: earlier }) : r));
    const sameBefore = rowOf(same.tables, ID.hireA)!;
    const r1 = resend(HR_A, ID.hireA, same);
    ok(r1, 200, 'the row already has this owner');
    expect(norm(rowOf(r1.tables, ID.hireA)), 'the row is exactly as it was').toBe(norm(sameBefore));
    expect(employeeWrites(r1).filter((c) => c.op !== 'UpdateItem'), 'no PutItem, delete, batch or transaction on employees').toEqual([]);
    expect(newLines(r1, base).filter((l) => /warn|error/.test(l.level)), 'no warning or error line').toEqual([]);
    sameAnswer(r1, base, 'same owner');

    // A different owner: the invite makes a new sign-in, the write is refused, the old owner stays.
    const other = world();
    other.tables['employees'] = other.tables['employees']!.map((r) => (S(r, 'employee_id') === ID.hireA ? withAttrs(r, { user_sub: SUB.someoneElse }) : r));
    const otherBefore = rowOf(other.tables, ID.hireA)!;
    const r2 = resend(HR_A, ID.hireA, other);
    ok(r2, 200, 'the row has another owner');
    expect(S(rowOf(r2.tables, ID.hireA), 'user_sub'), 'the other owner stays').toBe(SUB.someoneElse);
    expect(norm(rowOf(r2.tables, ID.hireA)), 'the row is exactly as it was').toBe(norm(otherBefore));
    sameAnswer(r2, base, 'another owner');
    expect(mails(r2), 'the email goes as today').toHaveLength(1);
    expect(starts(r2), 'the workflow start happens as today').toHaveLength(1);
    oneQuietLine(newLines(r2, base), ID.hireA, 'another owner');
    cleanLogs(r2, [subOf(r2, MAIL.hireA)!, SUB.someoneElse], 'another owner');
  });

  // -------------------------------------------------------------- AC-3
  test('AC-3 Hand-added rows: an INVITED hand-added row that already has its owner gets nothing written to employees; one with no owner (its first invite failed) gets its owner as in AC-1; neither starts the workflow once it has started (child lock nh-289.3, NH-490: one with no workflow yet starts it once)', async ({}, testInfo) => {
    once(testInfo);
    // Child lock nh-289.3 (NH-490): Resend link starts the workflow for a person whose workflow never started. These two registered in full, so their
    // workflow wrote its ARN on the row in its first step; the last part asks the same for a person with no workflow yet.
    const started = (): World => {
      const w = world();
      w.tables['employees'] = (w.tables['employees'] ?? []).map((r) => ([ID.handOwned, ID.handNoOwner] as string[]).includes(String((r['employee_id'] as any)?.S))
        ? { ...r, sfn_execution_arn: { S: `arn:aws:states:af-south-1:000000000000:execution:nh289-fake:onboarding-${(r['employee_id'] as any).S}` } } : r);
      return w;
    };
    const owned = resend(HR_A, ID.handOwned, started());
    ok(owned, 200, 'a hand-added person with an owner');
    expect(employeeWrites(owned), 'nothing written to employees').toEqual([]);
    expect(starts(owned), 'no workflow start for a hand-added person').toEqual([]);
    expect(S(rowOf(owned.tables, ID.handOwned), 'user_sub'), 'the owner is the same').toBe(SUB.handOwned);

    const before = rowOf(started().tables, ID.handNoOwner)!;
    const none = resend(HR_A, ID.handNoOwner, started());
    ok(none, 200, 'a hand-added person with no owner');
    const sub = subOf(none, MAIL.handNoOwner);
    expect(sub, 'the invite made a sign-in').toBeTruthy();
    const w = theOwnerWrite(none, ID.handNoOwner, 'hand-added, no owner');
    onlyOwnerAdded(before, none, ID.handNoOwner, sub!, 'hand-added, no owner');
    conditionGuards(w, before, sub!, A, 'hand-added, no owner');
    expect(starts(none), 'no workflow start for a hand-added person').toEqual([]);

    const fresh = resend(HR_A, ID.handNoOwner, world());
    ok(fresh, 200, 'a hand-added person with no owner and no workflow yet');
    onlyOwnerAdded(rowOf(tables(), ID.handNoOwner)!, fresh, ID.handNoOwner, subOf(fresh, MAIL.handNoOwner)!, 'hand-added, no owner, no workflow yet');
    expect(starts(fresh), 'no workflow yet: it starts once (its name and input are judged in nh-490.spec.ts AC-3)').toHaveLength(1);
  });

  // -------------------------------------------------------------- AC-4
  test('AC-4 A failed owner write changes nothing else: access denied, a failed condition (an owner written meanwhile), a throttle, a server error, and a write that never answers (ended by a limit of at most 3 seconds): the answer is today\'s 200 byte for byte, the email and the workflow start still happen, the row keeps its owner field as it was, and one log line holds only the employee id and the error name', async ({}, testInfo) => {
    once(testInfo);
    test.setTimeout(120_000);
    const base = goodSend();
    ok(base, 200, 'the plain send');
    const cases: Array<[string, Partial<World>, string[], string | undefined]> = [
      ['access denied', { nh289: { ownerWrite: 'denied' } }, ['AccessDeniedException'], undefined],
      ['an owner written meanwhile (condition fails)', { flipOnUpdate: { table: 'employees', set: { user_sub: { S: SUB.someoneElse } } } }, ['ConditionalCheckFailedException'], SUB.someoneElse],
      ['a throttle', { nh289: { ownerWrite: 'throttle' } }, ['ThrottlingException'], undefined],
      ['a server error', { nh289: { ownerWrite: 'server' } }, ['InternalServerError'], undefined],
      ['a write that never answers', { nh289: { ownerWrite: 'hang' } }, ['AbortError', 'TimeoutError'], undefined],
    ];
    for (const [what, over, names, owner] of cases) {
      const r = goodSend(over);
      ok(r, 200, what);
      sameAnswer(r, base, what);
      expect(employeeWrites(r).map((c) => c.op), `${what}: the owner write was tried once (no retry loop)`).toEqual(['UpdateItem']);
      expect(mails(r).map((m: any) => m.message?.To), `${what}: the email goes as today`).toEqual([MAIL.hireA]);
      expect(starts(r), `${what}: the workflow start happens as today`).toHaveLength(1);
      expect(S(rowOf(r.tables, ID.hireA), 'user_sub'), `${what}: the row's owner field is as the failure left it`).toBe(owner);
      oneQuietLine(newLines(r, base), ID.hireA, what, names);
      cleanLogs(r, [subOf(r, MAIL.hireA)!, SUB.someoneElse], what);
      if (what === 'a write that never answers') {
        expect(r.ms, 'a write that never answers ends at a limit of at most 3 seconds (the rest is the process starting)').toBeLessThan(4500);
      }
    }
  });

  // -------------------------------------------------------------- AC-5
  test('AC-5 No write on any refusal: a non-HR caller (403), another company\'s row (404), an unknown id (404), a person not INVITED (409 not-invited), a refused invite (409 refused) and a failed invite (502 failed) answer exactly as today and write nothing to employees; in the same world a good send does write the owner', async ({}, testInfo) => {
    once(testInfo);
    const inUse = world({ cognito: { users: [...world().cognito.users, { username: MAIL.hireA, sub: 'nh289-sub-hire-a-in-use', status: 'CONFIRMED', enabled: true, attributes: { email: MAIL.hireA, email_verified: 'true' }, groups: ['employee'] }] } });
    const moved = world();
    moved.tables['employees'] = moved.tables['employees']!.map((r) => (S(r, 'employee_id') === ID.hireA ? withAttrs(r, { stage: 'DOCUMENTS_SUBMITTED' }) : r));
    const failing = world({ cognitoFail: ['AdminCreateUser'] });
    const cases: Array<[string, World, Run, number, unknown]> = [
      ['a non-HR caller', world(), resend(OTHER_A, ID.hireA, world()), 403, undefined],
      ['another company\'s HR on A\'s hire', world(), resend(HR_B, ID.hireA, world()), 404, { error: 'Not found' }],
      ['an id nobody has', world(), resend(HR_A, '5f1c0a9e-0000-4c2a-9e1d-2b6f8a4c3eff', world()), 404, { error: 'Not found' }],
      ['a person not INVITED', moved, resend(HR_A, ID.hireA, moved), 409, { status: 'not-invited' }],
      ['a refused invite (the address has a sign-in in use)', inUse, resend(HR_A, ID.hireA, inUse), 409, { status: 'refused' }],
      ['a failed invite (the sign-in service is down)', failing, resend(HR_A, ID.hireA, failing), 502, { status: 'failed' }],
    ];
    for (const [what, w0, r, status, body] of cases) {
      ok(r, status, what);
      if (body) expect(r.body, `${what}: the answer is today's`).toEqual(body);
      expect(employeeWrites(r), `${what}: nothing written to employees`).toEqual([]);
      expect(norm(r.tables['employees']), `${what}: employees is exactly as it was`).toBe(norm(w0.tables['employees']));
    }
    // The control: in the same world, the good send writes the owner (so "nothing written" above is the refusal, not a fake that cannot write).
    const good = goodSend();
    ok(good, 200, 'the good send');
    expect(S(rowOf(good.tables, ID.hireA), 'user_sub'), 'the good send writes the owner').toBe(subOf(good, MAIL.hireA));
  });

  // -------------------------------------------------------------- AC-6
  test('AC-6 Company walk (before merge): HR of B on A\'s hire is 404 with nothing written and no sign-in or member row made; HR of B on B\'s own hire writes B\'s sign-in as owner and changes nothing of A\'s; A\'s hire\'s own token on B\'s employee gets the owner routes\' answers for another company (403), and HR of B on A\'s hire\'s verifications and on A\'s document link gets 404 exactly', async ({}, testInfo) => {
    once(testInfo);
    test.setTimeout(120_000);
    const start = world();
    const cross = resend(HR_B, ID.hireA, start);
    ok(cross, 404, 'HR of B on A\'s hire');
    expect(cross.body, 'the plain "not found"').toEqual({ error: 'Not found' });
    expect(employeeWrites(cross), 'nothing written to employees').toEqual([]);
    expect(dyn(cross).filter((c) => ['PutItem', 'UpdateItem', 'DeleteItem', 'BatchWriteItem', 'TransactWriteItems'].includes(c.op)), 'nothing written anywhere (no invite row, no member row)').toEqual([]);
    expect(cognitoCalls(cross), 'no sign-in made or looked up').toEqual([]);
    expect(norm(cross.tables), 'every table is as it was').toBe(norm(start.tables));

    const own = resend(HR_B, ID.hireB, start);
    ok(own, 200, 'HR of B on B\'s own recruitment hire');
    const subB = subOf(own, MAIL.hireB);
    expect(subB, 'B\'s person got a sign-in').toBeTruthy();
    const w = theOwnerWrite(own, ID.hireB, 'B\'s own hire');
    onlyOwnerAdded(rowOf(start.tables, ID.hireB)!, own, ID.hireB, subB!, 'B\'s own hire');
    conditionGuards(w, rowOf(start.tables, ID.hireB)!, subB!, B, 'B\'s own hire');
    for (const id of [ID.hireA, ID.legacy, ID.handOwned, ID.handNoOwner, ID.otherA]) {
      expect(norm(rowOf(own.tables, id)), `B's send changes nothing of A's (${id})`).toBe(norm(rowOf(start.tables, id)));
    }

    // A's hire, owner written, signs in with their own token and asks about B's person: the owner routes answer as they do today for another company.
    const a = goodSend();
    ok(a, 200, 'A\'s hire gets their owner');
    const subA = subOf(a, MAIL.hireA)!;
    const hireA = employeeToken(subA, MAIL.hireA, A);
    const wA = after(a);
    const up = ownerRoutes.uploadUrl(hireA, ID.hireB, wA);
    ok(up, 403, 'A\'s hire asks for an upload link on B\'s person');
    expect(up.body, 'with today\'s words').toEqual({ error: 'You can only upload documents to your own record' });
    const ver = ownerRoutes.verifications(hireA, ID.hireB, wA);
    ok(ver, 403, 'A\'s hire asks for B\'s person\'s verifications');
    expect(ver.body).toEqual({ error: 'Forbidden' });
    const doc = ownerRoutes.documentUrl(hireA, DOC.hireB, wA);
    ok(doc, 403, 'A\'s hire asks for B\'s person\'s document link');
    expect(doc.body).toEqual({ error: 'You can only open your own documents' });
    // HR of B on A's hire's record and document: 404 exactly.
    const bVer = ownerRoutes.verifications(HR_B, ID.hireA, wA);
    ok(bVer, 404, 'HR of B on A\'s hire\'s verifications');
    expect(bVer.body).toEqual({ error: 'Employee not found' });
    const bDoc = ownerRoutes.documentUrl(HR_B, DOC.hireA, wA);
    ok(bDoc, 404, 'HR of B on A\'s hire\'s document link');
    expect(bDoc.body).toEqual({ error: 'Not found' });
    const bUp = ownerRoutes.uploadUrl(HR_B, ID.hireA, wA);
    ok(bUp, 404, 'HR of B asks for an upload link on A\'s hire');
  });

  // -------------------------------------------------------------- AC-7
  test('AC-7 The hire opens their own record: after the owner write, the hire\'s own token gets 200 on the upload link, on their verifications (no risk_ key anywhere) and on their own document link; before it (the write failed, the sign-in exists), 403 on all three; another employee of A gets 403 on the hire\'s record; the four /v1/me routes answer the same before and after', async ({}, testInfo) => {
    once(testInfo);
    test.setTimeout(180_000);
    const done = goodSend();
    ok(done, 200, 'the send that records the owner');
    const sub = subOf(done, MAIL.hireA)!;
    expect(S(rowOf(done.tables, ID.hireA), 'user_sub'), 'the owner is recorded').toBe(sub);
    // The same send where the owner write was refused: the sign-in exists, the row has no owner (the state before this card).
    const notYet = goodSend({ nh289: { ownerWrite: 'denied' } });
    ok(notYet, 200, 'the send whose owner write was refused');
    expect(subOf(notYet, MAIL.hireA), 'the same kind of sign-in exists').toBeTruthy();
    expect(S(rowOf(notYet.tables, ID.hireA), 'user_sub'), 'and the row has no owner').toBeUndefined();
    const subBefore = subOf(notYet, MAIL.hireA)!;

    const me = employeeToken(sub, MAIL.hireA, A);
    const meBefore = employeeToken(subBefore, MAIL.hireA, A);
    const wAfter = after(done);
    const wBefore = after(notYet);

    const up = ownerRoutes.uploadUrl(me, ID.hireA, wAfter);
    ok(up, 200, 'after: the hire asks for an upload link on their own record');
    expect(String(up.body?.uploadUrl ?? up.body?.url ?? ''), 'after: a link comes back').not.toBe('');
    const ver = ownerRoutes.verifications(me, ID.hireA, wAfter);
    ok(ver, 200, 'after: the hire reads their own verifications');
    expect(ver.raw, 'after: no risk_ key anywhere in the answer').not.toMatch(/"risk_/);
    const doc = ownerRoutes.documentUrl(me, DOC.hireA, wAfter);
    ok(doc, 200, 'after: the hire opens their own document');

    for (const [what, r] of [
      ['upload link', ownerRoutes.uploadUrl(meBefore, ID.hireA, wBefore)],
      ['verifications', ownerRoutes.verifications(meBefore, ID.hireA, wBefore)],
      ['document link', ownerRoutes.documentUrl(meBefore, DOC.hireA, wBefore)],
    ] as Array<[string, Run]>) ok(r, 403, `before the owner write: the hire's ${what}`);

    for (const [what, r] of [
      ['upload link', ownerRoutes.uploadUrl(OTHER_A, ID.hireA, wAfter)],
      ['verifications', ownerRoutes.verifications(OTHER_A, ID.hireA, wAfter)],
      ['document link', ownerRoutes.documentUrl(OTHER_A, DOC.hireA, wAfter)],
    ] as Array<[string, Run]>) ok(r, 403, `another employee of A on the hire's ${what}`);

    // The app's own screens (the four /v1/me routes) answer the same before and after: they find the person by the verified email.
    const walk = (token: typeof me, w0: World) => {
      const start = meRoutes.start(token, w0);
      ok(start, 200, 'GET /v1/me');
      const version = String(start.body?.notice?.version ?? '');
      expect(version, 'the notice has a version').not.toBe('');
      const consent = meRoutes.consent(token, after(start), version);
      const docs = meRoutes.documents(token, after(consent));
      const link = meRoutes.uploadLink(token, after(docs));
      return [start, consent, docs, link].map((r) => `${r.status} ${norm(r.body).replace(new RegExp(sub, 'g'), '<me>').replace(new RegExp(subBefore, 'g'), '<me>')}`);
    };
    const meAfter = walk(me, wAfter);
    for (const x of meAfter) expect(Number(x.split(' ')[0]), `after: ${x.slice(0, 120)}`).toBeLessThan(300);
    expect(meAfter, 'the four /v1/me routes answer the same before and after the owner write').toEqual(walk(meBefore, wBefore));
  });

  // -------------------------------------------------------------- AC-8
  test('AC-8 Terraform, as text, judged on this change: resend_invite\'s policy is today\'s plus exactly one statement (Allow dynamodb:UpdateItem on the employees table address, no condition, no index, no wildcard), StartExecution on the onboarding state machine is still there, nothing else in infra/ or talent-flow-infra/ changes (kms.tf byte for byte), no new role, policy, attachment, function or table, and the permission check passes', async ({}, testInfo) => {
    once(testInfo);
    const base = baseCommit();
    const changed = changedFiles(base);
    test.skip(!buildsThisCard(changed), 'this change touches nothing in lambda/resendInvite/, so it is not NH-289\'s build');
    const before = baseInfra(base);
    const after = nowInfra();

    expect(changed.filter((f) => f.startsWith('infra/') && f !== 'infra/iam_per_lambda.tf'), 'infra/ changes only in iam_per_lambda.tf').toEqual([]);
    expect(changed.filter((f) => f.startsWith('talent-flow-infra/')), 'talent-flow-infra/ does not change').toEqual([]);
    expect(textNow('infra/kms.tf'), 'infra/kms.tf is byte for byte as at the base (no key change: the role already reads the key, D-289.7)').toBe(textAt(base, 'infra/kms.tf'));

    const policyBefore = resource(before, 'aws_iam_role_policy', 'resend_invite');
    const policyAfter = resource(after, 'aws_iam_role_policy', 'resend_invite');
    expect(policyBefore, 'resend_invite\'s policy exists at the base').toBeTruthy();
    expect(policyAfter, 'resend_invite\'s policy exists').toBeTruthy();
    const was = statementsOf(policyBefore!).map(statementKey);
    const now = statementsOf(policyAfter!);
    expect(was.filter((k) => !now.map(statementKey).includes(k)), 'no statement of today\'s is lost or changed (StartExecution included)').toEqual([]);
    const gained = now.filter((s) => !was.includes(statementKey(s)));
    expect(gained, 'exactly one statement is added').toHaveLength(1);
    const g = gained[0]!;
    expect(g.Effect, 'it allows').toBe('Allow');
    expect([].concat((g.Action ?? []) as never), 'one action: dynamodb:UpdateItem').toEqual(['dynamodb:UpdateItem']);
    const res = [].concat((g.Resource ?? []) as never) as string[];
    expect(res, 'one resource').toHaveLength(1);
    expect(res[0], 'the employees table itself (no index, no wildcard, no other table)').toMatch(/^(?:\$\{aws_dynamodb_table\.employees\.arn\}|aws_dynamodb_table\.employees\.arn|arn:aws:dynamodb:(?:af-south-1|\$\{var\.aws_region\}):(?:\d{12}|\$\{var\.aws_account_id\}):table\/employees)$/);
    expect(g.Condition, 'no condition (D-289.6)').toBeUndefined();
    expect(g.NotAction ?? g.NotResource, 'no NotAction or NotResource').toBeUndefined();
    expect(now.some((s) => JSON.stringify(s.Action ?? '').includes('states:StartExecution') && JSON.stringify(s.Resource ?? '').includes('aws_sfn_state_machine.onboarding.arn')), 'StartExecution on the onboarding state machine is still there (Jira T-2)').toBe(true);
    expect(squash(resource(after, 'aws_iam_role', 'resend_invite')!.raw), 'the role itself is unchanged').toBe(squash(resource(before, 'aws_iam_role', 'resend_invite')!.raw));

    const keysBefore = resourceKeys(before);
    const keysAfter = resourceKeys(after);
    expect(keysAfter.filter((k) => !keysBefore.includes(k)), 'no new resource in infra/ (no role, policy, attachment, function, rule or table)').toEqual([]);
    expect(keysBefore.filter((k) => !keysAfter.includes(k)), 'no resource is removed').toEqual([]);
    for (const type of ['aws_iam_role_policy', 'aws_iam_role', 'aws_iam_policy', 'aws_iam_role_policy_attachment', 'aws_lambda_function']) {
      for (const b of blocks(before, 'resource').filter((x) => x.labels[0] === type && !(type === 'aws_iam_role_policy' && x.labels[1] === 'resend_invite'))) {
        expect(squash(resource(after, type, b.labels[1]!)?.raw ?? ''), `${type}.${b.labels[1]} is unchanged by this change`).toBe(squash(b.raw));
      }
    }

    // The repository's own check of roles against code, in its pull-request mode: nothing missing that this change brings in.
    const ROOT = join(__dirname, '..', '..', '..');
    let out = '';
    let status = 0;
    try { out = execFileSync('python3', [join(ROOT, 'scripts', 'ci', 'check-permissions.py'), '--mode', 'enforce', '--base-ref', base], { cwd: ROOT, encoding: 'utf8', stdio: 'pipe' }); } catch (e) {
      const err = e as { status?: number; stdout?: string; stderr?: string };
      status = err.status ?? 1;
      out = `${err.stdout ?? ''}${err.stderr ?? ''}`;
    }
    expect(status, `scripts/ci/check-permissions.py --mode enforce passes:\n${out.slice(-1500)}`).toBe(0);
    expect(out.split('\n').filter((l) => /^(missing|key missing)\b/.test(l) && /resendInvite/.test(l)), 'no missing or key-missing line for resendInvite').toEqual([]);
    expect(readFileSync(join(ROOT, 'lambda', 'resendInvite', 'index.mjs'), 'utf8'), 'resendInvite makes an UpdateItem (the grant is for something)').toMatch(/UpdateItemCommand/);
  });

  // -------------------------------------------------------------- AC-9
  test('AC-9 Code scope, judged on this change: the only Lambda file changed is lambda/resendInvite/index.mjs (no new package), and nothing under classifyOnboardingRisk, the workflow definition, lambda/shared/ or the app\'s source changes', async ({}, testInfo) => {
    once(testInfo);
    const changed = changedFiles(baseCommit());
    test.skip(!buildsThisCard(changed), 'this change touches nothing in lambda/resendInvite/, so it is not NH-289\'s build');
    expect(changed.filter((f) => /^lambda\//.test(f)), 'the only Lambda file changed is lambda/resendInvite/index.mjs (no package.json or lock file change)').toEqual(['lambda/resendInvite/index.mjs']);
    expect(changed.filter((f) => /^lambda\/classifyOnboardingRisk\//.test(f) || /^infra\/step-functions\//.test(f) || f === 'infra/stepfunctions.tf' || /^lambda\/shared\//.test(f) || /^pepla-web\/src\//.test(f)), 'nothing under classifyOnboardingRisk, the workflow, lambda/shared/ or pepla-web/src/').toEqual([]);
  });

  // -------------------------------------------------------------- AC-10 (the seed and the dev test)
  const ids = JSON.parse(readFileSync(join(__dirname, 'support', 'nh-289', 'dev-ids.json'), 'utf8')) as Record<string, string>;
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

  test('AC-10 pepla-dev seed (text): seed_nh289 exists, main() calls it, it reads support/nh-289/dev-ids.json, uses the run id and the attempt, scans nothing, the address is a robot address with the clean-up marker, and seed_rec06_2 is untouched by this change', async ({}, testInfo) => {
    once(testInfo);
    expect(ids['email'], 'the seeded address is a robot address').toMatch(/@blackhole\.postmarkapp\.com$/);
    expect(ids['email'], 'with the marker the dev clean-up removes by (e2e.run-)').toMatch(/^e2e\.run-/);
    const src = readFileSync(join(__dirname, '..', '..', '..', 'scripts', 'ci', 'seed-dev.py'), 'utf8');
    const start = src.indexOf('def seed_nh289(');
    expect(start, 'seed-dev.py has seed_nh289').toBeGreaterThan(-1);
    const end = src.indexOf('\ndef ', start + 10);
    const body = src.slice(start, end === -1 ? undefined : end);
    expect.soft(src.slice(src.indexOf('def main(')), 'main() calls seed_nh289(ddb, ...)').toMatch(/seed_nh289\(\s*ddb\s*,/);
    expect.soft(body, 'it reads support/nh-289/dev-ids.json').toMatch(/nh-289[\s\S]*dev-ids\.json/);
    expect.soft(body, 'the id depends on the workflow run id').toMatch(/GITHUB_RUN_ID/);
    expect.soft(body, 'and on the attempt').toMatch(/GITHUB_RUN_ATTEMPT/);
    expect.soft(/\bScan\b|scan\(|get_paginator\(\s*["']scan/.test(body), 'it scans nothing').toBe(false);
    const was = textAt(baseCommit(), 'scripts/ci/seed-dev.py') ?? '';
    const fn = (s: string) => { const i = s.indexOf('def seed_rec06_2('); return i < 0 ? '' : s.slice(i, s.indexOf('\ndef ', i + 10)); };
    expect(fn(src), 'seed_rec06_2 is exactly as at the base').toBe(fn(was));
  });

  test('AC-10 pepla-dev seed, run for real against a fake DynamoDB: one INVITED recruitment hire of A with no owner and a new id on every attempt, the earlier runs\' rows of A gone, B\'s row and other people stay, no scan, deletes held to the company', async ({}, testInfo) => {
    once(testInfo);
    const mine = (t: Record<string, any[]>) => (t['employees'] ?? []).filter((r) => r['email']?.S === ids['email']);
    const plainRow = (r: Record<string, any>) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, (v as any).S ?? (v as any).N ?? (v as any).M ?? null]));
    const old = (tenant: string, id: string) => row({ employee_id: id, email: ids['email'], tenant_id: tenant, first_name: 'Old', last_name: 'Run', stage: 'INVITED', user_sub: `old-owner-${id}` });
    const unrelated = row({ employee_id: 'unrelated-0001', email: 'someone.else@blackhole.postmarkapp.com', tenant_id: A, stage: 'ACTIVE' });
    const start = (): Record<string, any[]> => ({ employees: [old(A, 'old-run-a-1'), old(A, 'old-run-a-2'), old(B, 'old-run-b-1'), unrelated] });
    const env = (run: string, attempt: string) => ({ GITHUB_RUN_ID: run, GITHUB_RUN_ATTEMPT: attempt });
    const checkCalls = (r: ReturnType<typeof runSeed>, what: string) => {
      expect(r.code, `${what}: the seed function ran (${r.stderr.slice(-500)})`).toBe(0);
      expect(r.calls.filter((c) => /^(Scan|BatchWriteItem|TransactWriteItems)$/.test(c.op)).map((c) => c.op), `${what}: no scan, batch or transaction`).toEqual([]);
      expect(r.calls.filter((c) => c.op === 'DeleteItem' && !/tenant_id/.test(String(c.params?.['ConditionExpression'] ?? ''))).length, `${what}: every delete is held to the company`).toBe(0);
    };
    const r1 = runSeed(start() as never, 'seed_nh289', [A], env('9101', '1'));
    checkCalls(r1, 'first attempt');
    const a1 = mine(r1.tables as never).filter((r) => r['tenant_id']?.S === A);
    expect(a1, 'A has exactly one row with the seeded address').toHaveLength(1);
    const p = plainRow(a1[0]!);
    expect(String(p['employee_id']), 'its id is a UUID').toMatch(UUID);
    expect(['old-run-a-1', 'old-run-a-2'], 'and it is not an old id').not.toContain(p['employee_id']);
    expect([p['stage'], p['tenant_id'], p['email']], 'INVITED, company A, the robot address').toEqual(['INVITED', A, ids['email']]);
    const fr = (p['from_recruitment'] ?? {}) as Record<string, { S?: string }>;
    expect(Object.keys(fr).sort().filter((k) => k !== 'role_id'), 'a from_recruitment MAP with the candidate and the offer').toEqual(['candidate_id', 'offer_id']);
    for (const k of ['user_sub', 'sfn_task_token', 'sfn_execution_arn']) expect(p[k], `no ${k} (the invite writes the owner; the workflow writes its own)`).toBeUndefined();
    expect(mine(r1.tables as never).filter((r) => r['tenant_id']?.S === B).map((r) => r['employee_id']?.S), 'B\'s row of the same address stays').toEqual(['old-run-b-1']);
    expect((r1.tables['employees'] ?? []).some((r) => (r as any)['employee_id']?.S === 'unrelated-0001'), 'another person\'s row stays').toBe(true);
    const r2 = runSeed(r1.tables as never, 'seed_nh289', [A], env('9101', '2'));
    checkCalls(r2, 'a re-run (attempt 2)');
    const a2 = mine(r2.tables as never).filter((r) => r['tenant_id']?.S === A).map((r) => r['employee_id']?.S);
    expect(a2, 'a re-run leaves one row').toHaveLength(1);
    expect(a2[0], 'with a new id (a closed workflow run holds its name for 90 days)').not.toBe(p['employee_id']);
    const ids62 = JSON.parse(readFileSync(join(__dirname, 'support', 'rec-06.2', 'dev-ids.json'), 'utf8')) as Record<string, string>;
    expect(ids['email'], 'its own address, not REC-06.2\'s seeded person').not.toBe(ids62['email']);
    expect(ids['namespace'], 'and its own id namespace').not.toBe(ids62['namespace']);
  });

  test('AC-10 @pepla-dev company B walk on pepla-dev: the seeded recruitment hire gets the invite, sets a password, accepts the notice and uploads the ID and the bank letter with their own token; their own verifications answer 200 (the owner write worked on the encrypted table); HR sees the stand-in risk result; HR of B gets 404 on the person\'s verifications and document link and does not list them', async ({ page, signIn, hr }, testInfo) => {
    test.skip(!ON_DEV, 'Runs on pepla-dev only (the company walk step): AC-1 to AC-7 hold the Lambda to this in the no-backend run.');
    test.skip(testInfo.project.name !== 'desktop-1280', 'Runs once, at one width (the seed runs once).');
    test.setTimeout(540_000);
    const AI_SKIPPED_LABEL = 'AI skipped: this is test data (cost guardrail). Nothing was sent to an AI service.';
    const envFile = join(__dirname, '..', '..', 'src', 'environments', 'environment.ts');
    const envText = existsSync(envFile) ? readFileSync(envFile, 'utf8') : '';
    const apiOf = (key: string) => {
      const m = new RegExp(`${key}\\s*:\\s*['"]([^'"]+)['"]`).exec(envText);
      expect(m, `environment.ts names ${key}`).toBeTruthy();
      return m![1]!.replace(/\/+$/, '');
    };
    const employeesApi = apiOf('employeesApiUrl');
    const documentsApi = apiOf('documentUploadApiUrl');
    const PDF = Buffer.from(
      '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n' +
        '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n',
    );
    const signInForToken = async (login: Login): Promise<string> => {
      let token = '';
      const listen = async (r: import('@playwright/test').Response) => {
        if (!/cognito-idp\.[a-z0-9-]+\.amazonaws\.com/.test(r.url()) || r.request().method() !== 'POST') return;
        try {
          const body = (await r.json()) as { AuthenticationResult?: { IdToken?: string } };
          if (body.AuthenticationResult?.IdToken) token = body.AuthenticationResult.IdToken;
        } catch { /* not JSON */ }
      };
      page.on('response', listen);
      await signIn.open();
      await signIn.signInAs(login);
      await expect.poll(() => token, { message: `Cognito hands ${login.email} an ID token`, timeout: 30_000 }).not.toBe('');
      page.off('response', listen);
      return token;
    };
    const asHr = { Authorization: `Bearer ${await signInForToken(hr)}` };
    const logB = { email: process.env['E2E_HR_B_EMAIL'] ?? '', password: process.env['E2E_HR_B_PASSWORD'] ?? '', givenName: 'Company B' };
    expect(logB.email && logB.password, 'the company B (walk company) test login is set').toBeTruthy();
    const everyone = async (headers: Record<string, string>) => {
      const out: any[] = [];
      let lastKey: string | undefined;
      for (let i = 0; i < 50; i++) {
        const r = await page.request.get(`${employeesApi}/v1/employees?limit=200${lastKey ? `&lastKey=${encodeURIComponent(lastKey)}` : ''}`, { headers });
        expect(r.status(), 'GET /v1/employees').toBe(200);
        const b = (await r.json()) as { items: any[]; lastKey?: string };
        out.push(...b.items);
        lastKey = b.lastKey;
        if (!lastKey) break;
      }
      return out;
    };
    const found = (await everyone(asHr)).filter((e) => e.email === ids['email']);
    expect(found.map((e) => [e.stage, String(e.employee_id).length]), 'A\'s list has the seeded recruitment hire once, INVITED').toEqual([['INVITED', 36]]);
    const employeeId = String(found[0]!.employee_id);

    // HR sends the invite: 200 with the link (a test address and a test login on dev).
    const sent = await page.request.post(`${employeesApi}/v1/employees/${encodeURIComponent(employeeId)}/invite`, { headers: asHr });
    const sentBody = (await sent.json()) as { status?: string; invite?: { link?: string } };
    expect(sent.status(), `HR sends the invite: ${JSON.stringify(sentBody).replace(/token=[\w-]+/, 'token=…')}`).toBe(200);
    const link = sentBody.invite?.link ?? '';
    expect(link, 'invite.link is present on dev').toMatch(/\/set-password#token=[\w-]{43}$/);

    // The person sets a password and signs in with real Cognito.
    const path = new URL(link);
    await forgetSignIn(page);
    await page.goto(`${path.pathname}${path.hash}`);
    await expect(page.getByRole('heading', { name: 'Set your password', exact: true })).toBeVisible({ timeout: 30_000 });
    const password = `Dev-${randomBytes(6).toString('base64url')}-7!aA`;
    await page.getByLabel('New password', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Set password and continue', exact: true }).click();
    await expect(page).toHaveURL(/\/start$/, { timeout: 60_000 });
    await forgetSignIn(page);
    const asPerson = { Authorization: `Bearer ${await signInForToken({ email: ids['email']!, password, givenName: ids['firstName']! })}` };

    // Their own start page, the notice, and two uploads through the app's own routes, with their own token.
    const meRes = await page.request.get(`${employeesApi}/v1/me`, { headers: asPerson });
    expect(meRes.status(), 'GET /v1/me with the person\'s own token').toBe(200);
    const meBody = (await meRes.json()) as { firstName?: string; notice?: { version?: string } };
    expect(meBody.firstName, 'their own start page').toBe(ids['firstName']);
    const consent = await page.request.post(`${employeesApi}/v1/me/consent`, { headers: { ...asPerson, 'Content-Type': 'application/json' }, data: { version: meBody.notice?.version } });
    expect([200, 201], `POST /v1/me/consent: ${consent.status()}`).toContain(consent.status());
    const docIds: string[] = [];
    for (const [type, fileName] of [['NATIONAL_ID', 'nh289-id.pdf'], ['BANK_CONFIRMATION', 'nh289-bank.pdf']] as const) {
      const r = await page.request.post(`${employeesApi}/v1/me/documents/upload-url`, {
        headers: { ...asPerson, 'Content-Type': 'application/json' },
        data: { documentType: type, fileName, contentType: 'application/pdf', fileSize: PDF.length },
      });
      expect(r.status(), `the person's own upload link for ${type}: ${await r.text()}`).toBe(200);
      const { url, documentId, headers } = (await r.json()) as { url: string; documentId: string; headers?: Record<string, string> };
      docIds.push(documentId);
      const put = await page.request.put(url, { headers: { 'Content-Type': 'application/pdf', ...(headers ?? {}) }, data: PDF });
      expect(put.ok(), `the test PDF uploads (${put.status()})`).toBe(true);
    }
    // A file shows on this list only once the file reader has started on it (an S3 event, a moment after the upload), so wait for it.
    let mineText = '';
    await expect
      .poll(async () => {
        const mine = await page.request.get(`${employeesApi}/v1/me/documents`, { headers: asPerson });
        if (mine.status() !== 200) return `HTTP ${mine.status()}`;
        mineText = JSON.stringify(await mine.json());
        return /WITH_HR[\s\S]*WITH_HR|"state":"(WITH_HR|ACCEPTED|SENT_BACK)"[\s\S]*"state"/.test(mineText) ? 'both files show as with HR' : 'not yet';
      }, { message: 'within 120 seconds of the uploads both files show as with HR on GET /v1/me/documents', timeout: 120_000, intervals: [3_000] })
      .toBe('both files show as with HR');

    // The owner route with the person's own token: 200 means the invite wrote the owner on the encrypted table (F-4, D-289.7).
    const own = await page.request.get(`${documentsApi}/v1/employees/${encodeURIComponent(employeeId)}/verifications`, { headers: asPerson });
    expect(own.status(), `the person reads their own verifications: ${own.status()} (403 means no owner was written)`).toBe(200);
    expect(await own.text(), 'with no risk_ key anywhere').not.toMatch(/"risk_/);

    // HR sees the stand-in risk result: the workflow the invite started saw the person's own uploads.
    let last: Record<string, unknown> = {};
    await expect
      .poll(async () => {
        const r = await page.request.get(`${documentsApi}/v1/employees/${encodeURIComponent(employeeId)}/verifications`, { headers: asHr });
        if (r.status() !== 200) return `HTTP ${r.status()}`;
        last = ((await r.json()) as { employee: Record<string, unknown> }).employee;
        return last['risk_assessed_at'] ? 'assessed' : `step ${String(last['step'])}, no check yet`;
      }, { message: 'within 240 seconds of the uploads the risk check has run', timeout: 240_000, intervals: [5_000] })
      .toBe('assessed');
    expect(last['step'], 'the person is In review').toBe('IN_REVIEW');
    expect(last['risk_reason'], 'with the stand-in result ("AI skipped")').toBe(AI_SKIPPED_LABEL);

    // Company walk: HR of B (the walk company here) gets 404 on the person's verifications and document link, and does not list them.
    await forgetSignIn(page);
    const asB = { Authorization: `Bearer ${await signInForToken(logB)}` };
    const bVer = await page.request.get(`${documentsApi}/v1/employees/${encodeURIComponent(employeeId)}/verifications`, { headers: asB });
    expect(bVer.status(), 'HR of B on the person\'s verifications: 404').toBe(404);
    const bDoc = await page.request.get(`${documentsApi}/v1/documents/${encodeURIComponent(docIds[0]!)}/url`, { headers: asB });
    expect(bDoc.status(), 'HR of B on the person\'s document link: 404').toBe(404);
    expect((await everyone(asB)).some((e) => e.employee_id === employeeId || e.email === ids['email']), 'B\'s list does not have the person').toBe(false);
  });
});

// ---------------------------------------------------------------- helpers that read better below the tests

/** HR of A's staff id: never a sign-in id. */
const STAFF_OF_A = 'HRA289';
/** The answer matches the other run's: same status, same body (the link token and times aside). */
function sameAnswer(run: Run, base: Run, what: string): void {
  expect(run.status, `${what}: the same status as the plain send`).toBe(base.status);
  expect(norm(run.body), `${what}: the same answer body as the plain send, byte for byte but the token and times`).toBe(norm(base.body));
  expect(sorted(run.body), `${what}: exactly today's fields`).toEqual(TODAY_FIELDS);
}
