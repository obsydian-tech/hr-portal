import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { load as yamlLoad } from 'js-yaml';
import { blocks, stripComments } from './support/infra-harness';
import { ON_DEV, expect, test } from './support/fixtures';
import { devEnv } from './support/ten-02/dev';
import { pinsMessage, runPinsCheck } from './support/nh-413/pins-check';
import { Store } from './support/nh-365/store';
import { attributeDecls, coreTables, gsisOf } from './support/nh-365/terraform';
import { NH368_LINES } from './support/nh-368/grants';
import { expression } from './support/nh-368/world';
import { explainWorld, runExplain } from './support/nh-449/world';
import { filesOf, policyLines } from './support/rec-04/iam';
import { runSeed } from './support/nh-380/world';
import { A as SEED_A, B as SEED_B } from './support/nh-389/world';
import * as up from './support/nh-375/world';
import {
  A, B, DEV_ACCOUNT, EVENTS_FILE, ITEMS_FILE, KEY, MAIL, MAIL_TYPED, NOW_OLD, P, PLANTED, PROD_ACCOUNT, REPO, SCRIPT_FILE, SUB, TABLE, TABLE_PROD, TF_ROW,
  addKeys, av, coreCalls, coreOps, coreText, coreWrites, countsOf, emailLookups, employee, extraOf, hana, hanaWorld, itemsBeside, keyOfPerson, linkLines, linkModule, linkStepLogs, load, logsNamed,
  member, oldPeople, postAuthProdSettings, postAuthSettings, profileOf, rowsOf, signIn, sts, tables, trackedTf, unmarshall, uploaded, type Row, type Run, type Tables,
} from './support/nh-449-link/world';

/**
 * NH-449 (ER-16 follow-up) step B, lock nh-449-link: a person HR uploaded (no old `employees` row) is tied to their sign-in by work email, so a
 * manager sees their team. Spec: onboarding-cards/specs/NH-449.md, AC-5 to AC-13. What the tests pin beyond the spec's words: cards/nh-449-link.md
 * (T-449L.1 on). Red: the extra Opus security review runs before merge.
 *
 * AC-5 to AC-10 run the real sign-in trigger, and AC-11 the real writers, seed and script, each in a fresh process against stand-ins that
 * refuse what DynamoDB refuses; AC-13 reads Terraform and runs the two CI checks. They run once, at 1280, with no browser. AC-12 is the one
 * dev test (@pepla-dev): what stand-ins cannot prove (the real index, the real role, the real sign-in). Nothing here calls Bedrock or any paid
 * AI. Every person, address and number is invented.
 *
 * Child lock nh-449-link.2 (NH-486, spec onboarding-cards/specs/NH-486.md, A-2): in AC-11 (c) the refused calls now carry a message that names
 * a key, an address and a person, as a real AWS refusal can; before, the stand-in always said `fake DynamoDB: <name>`, so a script that printed
 * the error's message, stack or the error itself still passed (NH-449 build review B9). The stand-in change only adds `message`.
 */
const once = (t: import('@playwright/test').TestInfo) => test.skip(t.project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at one width, before merge: it runs a handler or reads files.');
const read = (rel: string) => readFileSync(join(REPO, rel), 'utf8');
const why = (r: Run) => JSON.stringify({ error: r.error, lines: linkLines(r), ops: coreOps(r) }).slice(0, 700);
const subOf = (r: Run | Tables, t: string, pid: string) => profileOf('tables' in r ? (r as Run).tables : (r as Tables), t, pid)?.['user_sub'];
/** Cognito gets its own event back, whatever happened. */
function answered(r: Run, event: unknown, what: string) {
  expect.soft(r.error, `${what}: the trigger does not throw`).toBeUndefined();
  expect.soft(r.response, `${what}: it answers Cognito with the same event`).toEqual(event);
}
/** Nothing written to core-people; the sign-in goes on as before (the TalentFlow login is still tracked). */
function refused(r: Run, t: Tables, event: unknown, what: string) {
  answered(r, event, what);
  expect.soft(coreText(r.tables), `${what}: core-people is exactly as it was (${why(r)})`).toBe(coreText(t));
  expect.soft(coreWrites(r).filter((c) => !c.fault).length, `${what}: no write is even tried`).toBe(0);
}
/** The address in any spelling, the sign-ins, the names, the phone: none may be in a log line of the link step. */
const NEVER_LOGGED = [MAIL, 'hana.uploaded', 'planted-link.example', '@', PLANTED.first, PLANTED.last, PLANTED.phone, SUB.thandi, SUB.other, SUB.bee, 'EMAIL#'];
function quiet(r: Run, what: string, more: string[] = []) {
  const text = JSON.stringify(linkStepLogs(r)).toLowerCase();
  for (const v of [...NEVER_LOGGED, ...more]) expect.soft(text.includes(v.toLowerCase()), `${what}: "${v.slice(0, 9)}..." is not in a log line of the link step`).toBe(false);
}

test.describe('NH-449 step B · an uploaded manager is tied to their own record at sign-in (runs once, at 1280)', () => {
  // ---------------------------------------------------------------- AC-5

  test('AC-5 An uploaded person with no employees row is tied at a verified sign-in whose address is their work email: one UpdateItem, only who-and-when fields move, version stays; a second sign-in writes nothing; statuses New, Active and On notice; a row with no employee_id too', async ({}, testInfo) => {
    once(testInfo);
    test.setTimeout(3 * 60_000);
    const t = hanaWorld();
    const r = signIn(hana(), t);
    answered(r, hana(), 'Hana signs in');
    const before = profileOf(t, A, P.hana)!;
    const after = profileOf(r.tables, A, P.hana)!;
    expect(after['user_sub'], `Hana's PROFILE holds this sign-in (${why(r)})`).toBe(SUB.thandi);
    const { changed_at: at, ...rest } = after;
    const { changed_at: _was, ...restBefore } = before;
    expect.soft(rest, 'user_sub set, changed_by and origin say who and how; version and everything else as it was').toEqual({ ...restBefore, user_sub: SUB.thandi, changed_by: SUB.thandi, origin: 'app' });
    expect.soft(Date.now() - Date.parse(String(at)), 'changed_at is now').toBeLessThan(120_000);
    expect.soft(rowsOf(r.tables).filter((x) => x['sk'] !== 'PROFILE'), 'the person\'s other items are untouched').toEqual(rowsOf(t).filter((x) => x['sk'] !== 'PROFILE'));
    expect.soft(rowsOf(r.tables).length, 'no item is added').toBe(rowsOf(t).length);
    expect.soft(coreWrites(r).map((c) => c.op), 'one write, an UpdateItem').toEqual(['UpdateItem']);
    expect.soft(trackedTf(r), 'the TalentFlow login is still tracked after the step').toBe(true);
    // The lookup: this company, this address in lower case, two answers at most, a normal read of the index.
    const look = emailLookups(r);
    expect(look.length, 'one by_work_email lookup').toBe(1);
    expect.soft(Object.values(look[0]!.input.ExpressionAttributeValues).map((v: any) => v.S), 'asked with the sign-in\'s own company and the address in lower case').toEqual([KEY(A)]);
    expect.soft(look[0]!.input.Limit, 'Limit 2: enough to see that an address is shared').toBe(2);
    expect.soft(look[0]!.input.FilterExpression, 'no filter: a filtered-out hit would hide that an address is shared').toBeUndefined();
    const gets = coreCalls(r).filter((c) => c.op === 'GetItem');
    expect.soft(gets.map((c) => unmarshall(c.input.Key)), 'the PROFILE itself is read before anything is decided').toEqual([{ pk: `TENANT#${A}#PERSON#${P.hana}`, sk: 'PROFILE' }]);
    // The log says it was linked by this route, and who.
    const done = logsNamed(r, 'PERSON_LINKED');
    expect.soft(done.length, 'one PERSON_LINKED line').toBe(1);
    expect.soft(extraOf(done[0]), 'with the route').toContain('"route":"email"');
    expect.soft([extraOf(done[0]).includes(P.hana), extraOf(done[0]).includes(A)], 'the person id and the company').toEqual([true, true]);
    quiet(r, 'linked');
    // The next sign-in changes nothing.
    const again = signIn(hana(), r.tables);
    expect.soft(coreText(again.tables), 'a second sign-in writes nothing').toBe(coreText(r.tables));
    expect.soft(linkLines(again), 'and says why').toEqual(['PERSON_LINK_SKIPPED already']);
    quiet(again, 'already linked');
    // Every status that may be linked, a work email HR typed with capitals and spaces around the sign-in's, email_verified as a boolean.
    const goes: [string, Row, unknown][] = [
      ['New', uploaded(A, P.hana, { status: 'NEW' }), hana()], ['On notice', uploaded(A, P.hana, { status: 'ON_NOTICE' }), hana()],
      ['the work email typed with capitals', uploaded(A, P.hana, { work_email: MAIL_TYPED }), hana({ email: MAIL })],
      ['email_verified true (not the word)', uploaded(A, P.hana), hana({ verified: true })],
    ];
    for (const [what, row, ev] of goes) {
      const x = signIn(ev, hanaWorld([row]));
      expect.soft(subOf(x, A, P.hana), `${what}: linked (${why(x)})`).toBe(SUB.thandi);
    }
    // A person whose one old row has no employee_id takes the same route, and the row is not written.
    const noId = hanaWorld([uploaded(A, P.hana)], { employees: [employee(undefined as any, { employee_id: undefined, email: MAIL, stage: 'VERIFIED' })] });
    const n = signIn(hana(), noId);
    answered(n, hana(), 'a row with no employee_id');
    expect.soft(subOf(n, A, P.hana), `a row with no employee_id: linked by work email (${why(n)})`).toBe(SUB.thandi);
    expect.soft(n.tables['employees'], 'that row is untouched').toEqual(noId['employees']);
    // The table comes from the setting: on prod names, the prod table.
    const prod = signIn(hana(), { ...hanaWorld(), ...{ [TABLE_PROD]: [uploaded(A, P.hana)], 'naleko-people-prod-tenants': [member(SUB.thandi, A)] } }, {}, postAuthProdSettings());
    expect.soft([profileOf(prod.tables, A, P.hana, TABLE_PROD)?.['user_sub'], subOf(prod, A, P.hana)], 'prod settings: the prod table is written, the dev one is not').toEqual([SUB.thandi, undefined]);
    expect.soft([...new Set(coreCalls(prod).map((c) => c.table))], 'prod settings: every one of the four calls goes to the prod table').toEqual([TABLE_PROD]);
  });

  // ---------------------------------------------------------------- AC-6

  test('AC-6 Each refusal, one at a time: no link, no write, the sign-in goes on, one logged reason from the one list, and no address, sub or name in it; a hit that is not this company\'s PROFILE is dropped and counted, never followed', async ({}, testInfo) => {
    once(testInfo);
    test.setTimeout(6 * 60_000);
    const { LINK_REASONS } = await linkModule();
    // A row another company's pk or another item carries with A's key: the index gives it back, the code must not follow it.
    const foreign = (pid = P.bOther, over = {}) => uploaded(B, pid, { email_key: KEY(A), ...over });
    const child = (pid = P.hana) => ({ ...itemsBeside(A, pid)[0]!, ...av({ email_key: KEY(A), work_email: MAIL }) });
    const none: [string, Tables, unknown, string[], { reads?: number }?][] = [
      ['the address is not verified', hanaWorld(), hana({ verified: 'false' }), ['PERSON_LINK_SKIPPED unverified'], { reads: 0 }],
      ['email_verified is false (not the word)', hanaWorld(), hana({ verified: false }), ['PERSON_LINK_SKIPPED unverified'], { reads: 0 }],
      ['email_verified is missing', hanaWorld(), hana({ verified: null }), ['PERSON_LINK_SKIPPED unverified'], { reads: 0 }],
      ['email_verified is another word', hanaWorld(), hana({ verified: 'yes' }), ['PERSON_LINK_SKIPPED unverified'], { reads: 0 }],
      ['two people share the address', hanaWorld([uploaded(A, P.hana), uploaded(A, P.twin)]), hana(), ['PERSON_LINK_AMBIGUOUS ambiguous']],
      ['two share it and one has left', hanaWorld([uploaded(A, P.hana), uploaded(A, P.twin, { status: 'LEFT' })]), hana(), ['PERSON_LINK_AMBIGUOUS ambiguous']],
      ['three share it', hanaWorld([uploaded(A, P.hana), uploaded(A, P.twin), uploaded(A, P.other)]), hana(), ['PERSON_LINK_AMBIGUOUS ambiguous']],
      ['nobody has the address', hanaWorld([uploaded(A, P.hana, { work_email: 'x@planted-link.example', email_key: KEY(A, 'x@planted-link.example') })]), hana(), ['PERSON_LINK_SKIPPED none_found']],
      ['the person has it but no key yet (before the back-fill)', hanaWorld([uploaded(A, P.hana, { email_key: undefined })]), hana(), ['PERSON_LINK_SKIPPED none_found']],
      ['the person has left', hanaWorld([uploaded(A, P.hana, { status: 'LEFT' })]), hana(), ['PERSON_LINK_SKIPPED status']],
      ['the person was withdrawn', hanaWorld([uploaded(A, P.hana, { status: 'WITHDRAWN' })]), hana(), ['PERSON_LINK_SKIPPED status']],
      ['a status nobody knows', hanaWorld([uploaded(A, P.hana, { status: 'PAUSED' })]), hana(), ['PERSON_LINK_SKIPPED status']],
      ['the person holds another sign-in', hanaWorld([uploaded(A, P.hana, { user_sub: SUB.other })]), hana(), ['PERSON_LINK_CONFLICT conflict']],
      ['this sign-in is already another person of the company', hanaWorld([uploaded(A, P.hana), uploaded(A, P.other, { work_email: 'o@planted-link.example', email_key: KEY(A, 'o@planted-link.example'), user_sub: SUB.thandi })]), hana(), ['PERSON_LINK_SKIPPED signin_taken']],
      ['the PROFILE row is of another kind', hanaWorld([uploaded(A, P.hana, { kind: 'NOTE' })]), hana(), ['PERSON_LINK_SKIPPED mismatch']],
      ['the PROFILE says it is another company\'s', hanaWorld([uploaded(A, P.hana, { tenant_id: B })]), hana(), ['PERSON_LINK_SKIPPED mismatch']],
      ['the index is behind: the person\'s own work email is another one now', hanaWorld([uploaded(A, P.hana, { work_email: 'new@planted-link.example' })]), hana(), ['PERSON_LINK_SKIPPED mismatch']],
      ['the index is behind: the person has no work email now', hanaWorld([uploaded(A, P.hana, { work_email: undefined })]), hana(), ['PERSON_LINK_SKIPPED mismatch']],
      ['a hit whose pk is another company\'s', hanaWorld([foreign()]), hana(), ['PERSON_LINK_SKIPPED none_found']],
      ['a hit of another company that says it is this one\'s', hanaWorld([foreign(P.bOther, { tenant_id: A })]), hana(), ['PERSON_LINK_SKIPPED none_found']],
    ];
    for (const [what, t, ev, lines, o] of none) {
      const r = signIn(ev, t);
      refused(r, t, ev, what);
      expect.soft(linkLines(r), `${what}: one line, with the reason`).toEqual(lines);
      expect.soft(lines.every((l) => (LINK_REASONS as string[]).includes(l.split(' ')[1]!)), `${what}: the reason is on the one list`).toBe(true);
      expect.soft(trackedTf(r), `${what}: the TalentFlow login is still tracked`).toBe(true);
      expect.soft(extraOf(logsNamed(r, 'PERSON_LINK')[0]).includes(A), `${what}: the line names the company`).toBe(true);
      if (o?.reads !== undefined) expect.soft(coreCalls(r).length, `${what}: core-people is not asked`).toBe(o.reads);
      quiet(r, what);
    }
    // An item beside the PROFILE that carries the key (only a PROFILE may): dropped and counted, and the person beside it is not linked through it.
    const beside = tables({ core: [uploaded(A, P.hana, { email_key: undefined }), child(), itemsBeside(A, P.hana)[1]!], tenants: [member(SUB.thandi, A)], tf: [TF_ROW()] });
    const s = signIn(hana(), beside);
    refused(s, beside, hana(), 'a hit whose sk is not PROFILE');
    expect.soft(linkLines(s), 'a hit whose sk is not PROFILE: none found').toEqual(['PERSON_LINK_SKIPPED none_found']);
    expect.soft(extraOf(logsNamed(s, 'PERSON_LINK')[0]), 'a hit whose sk is not PROFILE: the line counts what was dropped').toMatch(/"dropped":1\b/);
    const f = signIn(hana(), hanaWorld([foreign()]));
    expect.soft(extraOf(logsNamed(f, 'PERSON_LINK')[0]), 'a hit of another company: the line counts what was dropped').toMatch(/"dropped":1\b/);
    expect.soft(coreCalls(f).filter((c) => c.op === 'GetItem').length, 'a hit of another company: its record is never read').toBe(0);
    expect.soft(extraOf(logsNamed(f, 'PERSON_LINK')[0]), 'and the line names neither that company nor that person').not.toMatch(new RegExp(`${B}|${P.bOther}`));
    // A foreign hit beside this company's own: whatever is answered, no foreign record is touched, and with two own people nobody is linked
    // (Limit 2 can hide the second one, so one own hit out of two is not proof of one person).
    const orders: [string, Row[]][] = [
      ['a foreign hit first, then two of our own', [foreign(), uploaded(A, P.hana), uploaded(A, P.twin)]], ['one of our own, a foreign hit, another of our own', [uploaded(A, P.hana), foreign(), uploaded(A, P.twin)]],
      ['two of our own, then a foreign hit', [uploaded(A, P.hana), uploaded(A, P.twin), foreign()]], ['an item beside a PROFILE first, then two of our own', [child(P.other), uploaded(A, P.hana), uploaded(A, P.twin)]],
    ];
    for (const [what, core] of orders) {
      const t = hanaWorld(core);
      const r = signIn(hana(), t);
      refused(r, t, hana(), what);
      quiet(r, what);
    }
    // No company for this sign-in: no lookup at all, whatever the people table holds.
    const lost = hanaWorld(undefined, { tenants: [] });
    const l = signIn(hana(), lost);
    refused(l, lost, hana(), 'no member row');
    expect.soft([coreCalls(l).length, JSON.stringify(l.logs).includes('"reason":"no_member"')], 'no member row: core-people is not asked, and the reason is logged').toEqual([0, true]);
    // A wildcard or a separator in the address never reaches another key.
    for (const odd of [`x#TENANT#${B}@planted-link.example`, '*@planted-link.example']) {
      const t = hanaWorld();
      const r = signIn(hana({ email: odd }), t);
      refused(r, t, hana({ email: odd }), `an address like ${odd.slice(0, 3)}`);
      for (const c of emailLookups(r)) expect.soft(String(Object.values(c.input.ExpressionAttributeValues as Record<string, any>)[0]!.S).startsWith(`TENANT#${A}#EMAIL#`), 'the key always starts with this company').toBe(true);
    }
  });

  // ---------------------------------------------------------------- AC-7

  test('AC-7 Company B: the same work email in both companies; A\'s sign-in is tied to A\'s person only and B\'s to B\'s only; no answer, key or log line names the other company', async ({}, testInfo) => {
    once(testInfo);
    test.setTimeout(2 * 60_000);
    const both = hanaWorld([uploaded(A, P.hana), uploaded(B, P.bHana)], { tenants: [member(SUB.thandi, A), member(SUB.bee, B)] });
    const sides = [{ me: A, pid: P.hana, sub: SUB.thandi, them: B, theirs: P.bHana }, { me: B, pid: P.bHana, sub: SUB.bee, them: A, theirs: P.hana }];
    for (const s of sides) {
      const ev = hana({ sub: s.sub });
      const r = signIn(ev, both);
      answered(r, ev, `company ${s.me.slice(4, 6)}`);
      expect.soft([subOf(r, s.me, s.pid), subOf(r, s.them, s.theirs)], `the sign-in of ${s.me.slice(4, 6)}: its own person only (${why(r)})`).toEqual([s.sub, undefined]);
      expect.soft(profileOf(r.tables, s.them, s.theirs), 'the other company\'s person is exactly as they were').toEqual(profileOf(both, s.them, s.theirs));
      expect.soft(JSON.stringify(r.logs).includes(s.them) || JSON.stringify(r.logs).includes(s.theirs), 'no log line names the other company or its person').toBe(false);
      expect.soft(JSON.stringify(coreCalls(r).map((c) => c.input)).includes(s.them), 'no call asks for anything of the other company').toBe(false);
      quiet(r, 'company B check');
    }
    // One after the other: both are tied, each to their own.
    const second = signIn(hana({ sub: SUB.bee }), signIn(hana(), both).tables);
    expect.soft([subOf(second, A, P.hana), subOf(second, B, P.bHana)], 'both signed in: each tied to their own').toEqual([SUB.thandi, SUB.bee]);
    // Only company B has the address: A's sign-in finds nobody.
    const onlyB = hanaWorld([uploaded(B, P.bHana)]);
    const n = signIn(hana(), onlyB);
    refused(n, onlyB, hana(), 'only company B has the address');
    expect.soft(linkLines(n), 'only company B has the address: none found').toEqual(['PERSON_LINK_SKIPPED none_found']);
    // The same sign-in id already tied in company B does not stop the tie in A (one person may work at two companies).
    const elsewhere = hanaWorld([uploaded(A, P.hana), uploaded(B, P.bHana, { user_sub: SUB.thandi })]);
    expect.soft(subOf(signIn(hana(), elsewhere), A, P.hana), 'tied in B: A\'s own person is still tied').toBe(SUB.thandi);
  });

  // ---------------------------------------------------------------- AC-8

  test('AC-8 The old route first: one employees row with an employee_id is linked or refused by the old rule alone and the work email is never looked up; two rows are linked by neither route', async ({}, testInfo) => {
    once(testInfo);
    test.setTimeout(2 * 60_000);
    const row = (over = {}) => employee(P.hana, { email: MAIL, stage: 'VERIFIED', ...over });
    const old = (prof: Record<string, any> = {}) => uploaded(A, P.hana, { employee_id: P.hana, ...prof });
    const linked = signIn(hana(), hanaWorld([old()], { employees: [row()] }));
    expect.soft(subOf(linked, A, P.hana), 'one row with an id: linked').toBe(SUB.thandi);
    expect.soft([coreOps(linked), emailLookups(linked).length], 'by the old three calls, no work email lookup').toEqual([['GetItem', 'Query', 'UpdateItem'], 0]);
    expect.soft(extraOf(logsNamed(linked, 'PERSON_LINKED')[0]).includes('"route":"email"'), 'and not marked as the new route').toBe(false);
    // The old rule said no: the new route is not a second chance.
    const refusals: [string, Tables, string][] = [
      ['the row\'s person has left', hanaWorld([old({ status: 'LEFT' })], { employees: [row()] }), 'PERSON_LINK_SKIPPED status'],
      ['the row holds another sign-in', hanaWorld([old()], { employees: [row({ user_sub: SUB.other })] }), 'PERSON_LINK_CONFLICT conflict'],
      ['the row points at nobody, someone else has the address', hanaWorld([uploaded(A, P.twin)], { employees: [row()] }), 'PERSON_LINK_SKIPPED no_person'],
      ['the person found by the id has another employee id', hanaWorld([old({ employee_id: 'another' })], { employees: [row()] }), 'PERSON_LINK_SKIPPED mismatch'],
    ];
    for (const [what, t, line] of refusals) {
      const r = signIn(hana(), t);
      refused(r, t, hana(), what);
      expect.soft([linkLines(r), emailLookups(r).length], `${what}: the old rule's reason, no work email lookup`).toEqual([[line], 0]);
    }
    const unv = hanaWorld([old()], { employees: [row()] });
    const u = signIn(hana({ verified: 'false' }), unv);
    refused(u, unv, hana({ verified: 'false' }), 'one row, address not verified');
    expect.soft(emailLookups(u).length, 'one row, address not verified: no work email lookup').toBe(0);
    for (const [what, rows] of [['two rows with ids', [row(), employee(P.twin, { email: MAIL })]], ['two rows, one typed with capitals', [row(), employee(P.twin, { email: MAIL_TYPED })]]] as [string, Row[]][]) {
      const t = hanaWorld([uploaded(A, P.hana)], { employees: rows });
      const r = signIn(hana(), t);
      refused(r, t, hana(), what);
      expect.soft([coreCalls(r).length, JSON.stringify(r.logs).includes('"reason":"two_rows"')], `${what}: neither route asks core-people; the reason is logged`).toEqual([0, true]);
    }
  });

  // ---------------------------------------------------------------- AC-9

  test('AC-9 The write is guarded: its condition alone refuses a person of another company or kind, one already tied, one who left and one whose work email moved, and asks no employee id; anything that changes between the read and the write leaves the person as they are, reason changed, and the sign-in goes on', async ({}, testInfo) => {
    once(testInfo);
    test.setTimeout(3 * 60_000);
    const r = signIn(hana(), hanaWorld([uploaded(A, P.hana, { work_email: MAIL_TYPED })]));
    const w = coreWrites(r)[0]?.input;
    expect(w, `the write (${why(r)})`).toBeTruthy();
    expect.soft(unmarshall(w.Key), 'on the person\'s own PROFILE').toEqual({ pk: `TENANT#${A}#PERSON#${P.hana}`, sk: 'PROFILE' });
    const { compile } = await expression();
    const holds = (over: Record<string, any>) => compile(w.ConditionExpression, w.ExpressionAttributeNames, w.ExpressionAttributeValues)(uploaded(A, P.hana, { work_email: MAIL_TYPED, ...over })) as boolean;
    const cases: [string, Record<string, any>, boolean][] = [
      ['the person as read', {}, true], ['New', { status: 'NEW' }, true], ['On notice', { status: 'ON_NOTICE' }, true], ['a person with some employee id', { employee_id: 'e-1' }, true],
      ['another sign-in arrived', { user_sub: SUB.other }, false], ['this same sign-in arrived', { user_sub: SUB.thandi }, false], ['Left', { status: 'LEFT' }, false], ['Withdrawn', { status: 'WITHDRAWN' }, false],
      ['the work email moved', { work_email: 'moved@planted-link.example' }, false], ['the work email was cleared', { work_email: undefined }, false], ['another company', { tenant_id: B }, false], ['another kind', { kind: 'NOTE' }, false],
    ];
    for (const [what, over, want] of cases) expect.soft(holds(over), `the condition on its own, ${what}: ${want ? 'writes' : 'refuses'}`).toBe(want);
    expect.soft(compile(w.ConditionExpression, w.ExpressionAttributeNames, w.ExpressionAttributeValues)({}), 'nobody there: refuses (never makes a person)').toBe(false);
    expect.soft(JSON.stringify([w.ConditionExpression, w.ExpressionAttributeNames ?? {}]), 'no employee id in the condition').not.toMatch(/employee_id/);
    // The same, live: the item changes after the read and just before the write.
    const races: [string, Record<string, any>][] = [['the work email moved', { work_email: 'moved@planted-link.example', email_key: KEY(A, 'moved@planted-link.example') }], ['another sign-in was tied first', { user_sub: SUB.other }], ['the person left', { status: 'LEFT' }]];
    for (const [what, over] of races) {
      const t = hanaWorld();
      const now = uploaded(A, P.hana, over);
      const x = signIn(hana(), t, { raceBeforeWrite: { table: TABLE, match: { pk: { S: `TENANT#${A}#PERSON#${P.hana}` }, sk: { S: 'PROFILE' } }, replace: now } });
      answered(x, hana(), what);
      expect.soft(coreWrites(x).length, `${what}: the write was tried once`).toBe(1);
      expect.soft(profileOf(x.tables, A, P.hana), `${what}: the person is exactly as the other change left them`).toEqual(unmarshall(now as any));
      expect.soft(linkLines(x), `${what}: reason changed, not an error`).toEqual(['PERSON_LINK_SKIPPED changed']);
      expect.soft(trackedTf(x), `${what}: the TalentFlow login is still tracked`).toBe(true);
      quiet(x, what);
    }
  });

  // ---------------------------------------------------------------- AC-10

  test('AC-10 Never blocks the sign-in: each of the four calls failing or never answering, a missing setting and slow answers leave the answer unchanged within 3 s, with one PERSON_LINK_FAILED that names the step and the error and nobody; under 3.5 s left the step is skipped', async ({}, testInfo) => {
    once(testInfo);
    test.setTimeout(6 * 60_000);
    const steps = new Map<string, string>();
    const calls: [string, { op: string; index?: string }, string[]][] = [
      ['the work email lookup', { op: 'Query', index: 'by_work_email' }, []], ['the read', { op: 'GetItem' }, ['Query']],
      ['the sign-in lookup', { op: 'Query', index: 'by_signin' }, ['Query', 'GetItem']], ['the write', { op: 'UpdateItem' }, ['Query', 'GetItem', 'Query']],
    ];
    for (const [call, at, before] of calls) {
      for (const fault of [{ name: 'AccessDeniedException' }, { name: 'ThrottlingException' }, { name: 'ResourceNotFoundException' }, { hang: true }] as { name?: string; hang?: boolean }[]) {
        const what = `${call} ${fault.name ?? 'never answers'}`;
        const t = hanaWorld();
        const r = signIn(hana(), t, { coreFaults: [{ ...at, ...fault }] });
        answered(r, hana(), what);
        expect.soft(coreText(r.tables), `${what}: nobody is linked`).toBe(coreText(t));
        expect.soft(r.elapsedMs, `${what}: answered within 3 s (${r.elapsedMs} ms)`).toBeLessThan(3000);
        expect.soft(trackedTf(r), `${what}: the TalentFlow login is still tracked`).toBe(true);
        expect.soft(coreOps(r), `${what}: the step stops at its first failure`).toEqual([...before, ...(fault.name ? [at.op] : [])]);
        const failed = logsNamed(r, 'PERSON_LINK_FAILED');
        expect.soft([linkLines(r), failed.length], `${what}: one line, PERSON_LINK_FAILED, reason error`).toEqual([['PERSON_LINK_FAILED error'], 1]);
        if (fault.name) expect.soft(extraOf(failed[0]), `${what}: it names the error`).toContain(fault.name);
        const step = /"step":"([^"]+)"/.exec(extraOf(failed[0]))?.[1];
        expect.soft(step, `${what}: it names the step`).toBeTruthy();
        if (step) steps.set(call, step);
        quiet(r, what);
      }
    }
    // Slow but answering: one deadline of about 1.5 s for the whole step, not one per call.
    for (const delay of [900, 1400]) {
      const r = signIn(hana(), hanaWorld(), { coreFaults: [{ op: '*', delay }] });
      answered(r, hana(), `each call takes ${delay} ms`);
      expect.soft(r.elapsedMs, `each call takes ${delay} ms: answered within 3 s (${r.elapsedMs} ms)`).toBeLessThan(3000);
      expect.soft(trackedTf(r), `each call takes ${delay} ms: the TalentFlow login is still tracked`).toBe(true);
      quiet(r, `each call takes ${delay} ms`);
    }
    expect.soft(subOf(signIn(hana(), hanaWorld(), { coreFaults: [{ op: '*', delay: 200 }] }), A, P.hana), 'each call takes 0.2 s: still linked').toBe(SUB.thandi);
    const over = signIn(hana(), hanaWorld(), { coreFaults: [{ op: '*', delay: 550 }] });
    expect.soft([subOf(over, A, P.hana), linkLines(over)], 'each call takes 0.55 s, 2.2 s in all: the step gave up at about 1.5 s, before the write').toEqual([undefined, ['PERSON_LINK_FAILED error']]);
    // The clock.
    expect.soft(subOf(signIn(hana(), hanaWorld(), { context: { remaining: 3600 } }), A, P.hana), '3 600 ms left: linked').toBe(SUB.thandi);
    const late = hanaWorld();
    const l = signIn(hana(), late, { context: { remaining: 3400 } });
    refused(l, late, hana(), '3 400 ms left');
    expect.soft([coreCalls(l).length, linkLines(l), trackedTf(l)], '3 400 ms left: no call, reason time, tracking goes on').toEqual([0, ['PERSON_LINK_SKIPPED time'], true]);
    expect.soft(subOf(signIn(hana(), hanaWorld(), { context: 'none' }), A, P.hana), 'called with the event alone: linked').toBe(SUB.thandi);
    // No table setting: a failure line, never another table and never a throw.
    const t = hanaWorld();
    const m = signIn(hana(), t, {}, { ...postAuthSettings(), CORE_PEOPLE_TABLE: '' });
    refused(m, t, hana(), 'no table setting');
    expect.soft(linkLines(m), 'no table setting: PERSON_LINK_FAILED').toEqual(['PERSON_LINK_FAILED error']);
    steps.set('the setting', /"step":"([^"]+)"/.exec(extraOf(logsNamed(m, 'PERSON_LINK_FAILED')[0]))?.[1] ?? '');
    expect.soft(new Set(steps.values()).size, `the setting and the four calls are named as five different steps (${[...steps.values()].join(', ')})`).toBe(5);
    // The row with no employee_id: a failing step does not stop the stage move that follows it.
    const inv = hanaWorld(undefined, { employees: [employee(undefined as any, { employee_id: undefined, email: MAIL, stage: 'INVITED' })] });
    answered(signIn(hana(), inv, { coreFaults: [{ op: '*', name: 'ThrottlingException' }] }), hana(), 'a row with no employee_id, core-people down');
  });

  // ---------------------------------------------------------------- AC-11

  test('AC-11 (a) The key is kept by every writer: a new person, Upload staff, hand-over and the copy of a new employee each write it once, on the PROFILE only, lower case; a changed work email moves it and a cleared one removes it in the same write; no address, no key; and it makes no person.updated of its own', async ({}, testInfo) => {
    once(testInfo);
    test.setTimeout(3 * 60_000);
    const m = await load(ITEMS_FILE);
    const who = { tenant_id: A, person_id: P.hana, origin: 'app', changed_by: 'sub-hr', changed_at: '2026-12-27T08:00:00.000Z' };
    const base = { first_name: 'Hana', last_name: 'Upload', status: 'ACTIVE', start_date: '2025-03-01' };
    const keyIn = (items: Row[]) => items.filter((i) => i['email_key'] !== undefined).map((i) => `${i['sk']!.S} ${i['email_key']!.S}`);
    const fresh = async (profile: Record<string, any>) => {
      const s = new Store(TABLE);
      await s.run(m['newPersonCommand'](TABLE, who, { profile: { ...base, ...profile }, employment: { start_date: '2025-03-01', source: 'hr' }, job: { effective_from: '2025-03-01', seq: 1 } }));
      return s;
    };
    const s = await fresh({ work_email: `  ${MAIL_TYPED} ` });
    expect.soft(keyIn(s.all()), 'a new person: on the PROFILE and nowhere else, trimmed and lower case').toEqual([`PROFILE ${KEY(A)}`]);
    for (const none of [undefined, '', '   ']) expect.soft(keyIn((await fresh(none === undefined ? {} : { work_email: none })).all()), `a new person with ${JSON.stringify(none)}: no key`).toEqual([]);
    // Change a work email, change something else, clear it: always in the one write.
    const pk = `TENANT#${A}#PERSON#${P.hana}`;
    const now = () => unmarshall(s.get(pk, 'PROFILE')! as any) as any;
    const change = async (set: Record<string, unknown>) => { const cmd = m['profileUpdateCommand'](TABLE, who, { expected_version: now().version, set }); expect.soft(cmd.TransactItems.filter((x: any) => (x.Update ?? x.Put)?.Key?.sk?.S === 'PROFILE' || x.Put?.Item?.sk?.S === 'PROFILE').length, `${Object.keys(set)}: one write of the PROFILE`).toBe(1); await s.run(cmd); return now(); };
    const moved = await change({ work_email: 'New.Address@Planted-Link.example' });
    expect.soft([moved.work_email, moved.email_key], 'a changed work email moves the key').toEqual(['New.Address@Planted-Link.example', KEY(A, 'new.address@planted-link.example')]);
    const phone = await change({ phone: '083 000 0449' });
    expect.soft([phone.phone, phone.email_key], 'another change leaves the key alone').toEqual(['083 000 0449', KEY(A, 'new.address@planted-link.example')]);
    for (const none of [null, '']) {
      await change({ work_email: MAIL });
      const gone = await change({ work_email: none });
      expect.soft('email_key' in gone, `a work email set to ${JSON.stringify(none)}: the key goes in the same write`).toBe(false);
    }
    const back = await change({ work_email: MAIL, phone: '083 000 0450' });
    expect.soft([back.email_key, back.phone, back.version], 'given back beside another field: the key is back and version moved once per change').toEqual([KEY(A), '083 000 0450', 8]);
    // Upload staff: the real two handlers.
    const w = up.world([], {});
    const added = up.call(up.ADD, up.rowsBody([up.line(1, { email: 'Sihle.Upload@Sunbird-Test.example' }), up.line(2)]), w);
    const saved = up.saveQueued(added, up.after(added));
    const people = up.rowsOf(saved).filter((x) => x['pk']!.S!.includes('#PERSON#'));
    expect.soft(people.filter((x) => x['sk']!.S === 'PROFILE').length, `Upload staff saved two people (${added.status})`).toBe(2);
    expect.soft(keyIn(people as any).sort(), 'Upload staff: each PROFILE has its key and no other item has').toEqual([`PROFILE TENANT#${up.A}#EMAIL#sihle.upload@sunbird-test.example`, `PROFILE TENANT#${up.A}#EMAIL#thabo.2@sunbird-test.example`]);
    // Hand-over from an accepted offer, and the copy createEmployee makes.
    const emp = { employee_id: P.extra, tenant_id: A, first_name: 'Hana', last_name: 'Offer', email: MAIL, planned_start_date: '2099-02-01', created_by: 'sub-hr', created_at: NOW_OLD, stage: 'INVITED', job_title: 'Baker' };
    const h = await load(join(REPO, 'lambda', 'shared', 'people-hand-over.mjs'));
    const hs = new Store(TABLE);
    await hs.run({ TransactItems: h['handOverItems']({ tenantId: A, employee: emp, offer: { offer_id: 'offer-449' }, at: '2026-12-27T08:00:00.000Z', table: TABLE }) });
    expect.soft(keyIn(hs.all()), 'hand-over: the PROFILE only').toEqual([`PROFILE ${KEY(A)}`]);
    const mi = await load(join(REPO, 'lambda', 'shared', 'people-mirror.mjs'));
    const ms = new Store(TABLE);
    await mi['mirrorNewEmployee']({ transact: (c: unknown) => ms.run(c), table: TABLE, row: emp, staffId: 'sub-hr' });
    expect.soft(keyIn(ms.all()), 'a new employee made by HR: the PROFILE only').toEqual([`PROFILE ${KEY(A)}`]);
    // A key added by the back-fill, or moved with the address, is not news of its own: no event for it, and never a value.
    const ev = await load(EVENTS_FILE);
    const plainPerson = unmarshall(uploaded(A, P.hana, { email_key: undefined }) as any) as Record<string, unknown>;
    const streamed = (after: Record<string, unknown>, before: Record<string, unknown>) => ev['eventFor']({ eventID: 'e-449', eventName: 'MODIFY', dynamodb: { Keys: { pk: av({ x: after['pk'] as string })['x'], sk: { S: 'PROFILE' } }, NewImage: av(after as any), OldImage: av(before as any) } });
    expect.soft(streamed({ ...plainPerson, email_key: KEY(A) }, plainPerson), 'the back-fill: no event').toBeNull();
    const both = streamed({ ...plainPerson, work_email: 'n@planted-link.example', email_key: KEY(A, 'n@planted-link.example') }, { ...plainPerson, email_key: KEY(A) });
    expect.soft(both?.detail?.fields, 'a new work email: person.updated names work_email only').toEqual(['work_email']);
    expect.soft(JSON.stringify(both), 'and holds no address').not.toContain('@');
  });

  test('AC-11 (b) The dev seed writes the key on every person it gives a work email, and two uploaded managers for AC-12; a second run puts them back untied', async ({}, testInfo) => {
    once(testInfo);
    test.setTimeout(3 * 60_000);
    const ids = JSON.parse(read('pepla-web/e2e/acceptance/support/nh-449-link/dev-ids.json'));
    const first = runSeed();
    expect(first.code, `the seed runs (${(first.stdout + first.stderr).slice(-500)})`).toBe(0);
    const people = (t: Record<string, any[]>) => (t[TABLE] ?? []).map((x) => unmarshall(x) as Record<string, any>);
    const at = (t: Record<string, any[]>, tenant: string, pid: string) => people(t).find((p) => p['pk'] === `TENANT#${tenant}#PERSON#${pid}` && p['sk'] === 'PROFILE');
    const seeded = people(first.tables).filter((p) => p['sk'] === 'PROFILE');
    const wrong = seeded.filter((p) => p['email_key'] !== (p['work_email'] ? `TENANT#${p['tenant_id']}#EMAIL#${String(p['work_email']).trim().toLowerCase()}` : undefined)).map((p) => p['person_id']);
    expect.soft(seeded.length, 'the seed writes people').toBeGreaterThan(5);
    expect.soft(wrong, 'every seeded person has the key of their own work email, and none without one').toEqual([]);
    expect.soft(people(first.tables).filter((p) => p['sk'] !== 'PROFILE' && p['email_key']).length, 'no other item has it').toBe(0);
    const logins = first.world.cognito.users.naleko as Record<string, any>;
    const same = (mail: unknown) => Object.keys(logins).filter((u) => u.toLowerCase() === String(mail).toLowerCase() || String(logins[u]?.attributes?.email ?? '').toLowerCase() === String(mail).toLowerCase());
    const check = (t: Record<string, any[]>, what: string) => {
      const m = at(t, SEED_A, ids.manager.id);
      const r = at(t, SEED_A, ids.report.id);
      const o = at(t, SEED_A, ids.other.id);
      expect.soft([m?.['status'], r?.['status'], o?.['status']], `${what}: the three are Active in company A`).toEqual(['ACTIVE', 'ACTIVE', 'ACTIVE']);
      expect.soft([m?.['user_sub'], m?.['employee_id'], o?.['user_sub']], `${what}: tied to no sign-in, no old row`).toEqual([undefined, undefined, undefined]);
      expect.soft(r?.['mgr_key'], `${what}: the report reports to the manager`).toBe(`TENANT#${SEED_A}#MGR#${ids.manager.id}`);
      expect.soft(same(m?.['work_email']).length, `${what}: the manager's work email is a real login's`).toBe(1);
      expect.soft([same(o?.['work_email']).length, o?.['work_email']], `${what}: the other manager's is nobody's`).toEqual([0, ids.other.email]);
      expect.soft(people(t).filter((p) => p['sk'] === 'PROFILE' && p['tenant_id'] === SEED_A && String(p['work_email'] ?? '').toLowerCase() === String(m?.['work_email']).toLowerCase()).length, `${what}: nobody else in company A has that address`).toBe(1);
      expect.soft((t['employees'] ?? []).map((x) => unmarshall(x) as any).filter((x) => String(x.email ?? '').toLowerCase() === String(m?.['work_email']).toLowerCase()).length, `${what}: that login has no employees row`).toBe(0);
      expect.soft([ids.manager.id, ids.report.id, ids.other.id].filter((x) => at(t, SEED_B, x)), `${what}: none in company B`).toEqual([]);
    };
    check(first.tables, 'first run');
    const world = structuredClone(first.world);
    for (const p of world.tables[TABLE] ?? []) if (String(p['pk']?.S).endsWith(ids.manager.id)) Object.assign(p, { user_sub: { S: 'sub-of-the-last-run' }, email_key: { S: 'x' } });
    const second = runSeed(world);
    expect(second.code, 'a second run works').toBe(0);
    check(second.tables, 'a run after a sign-in tied them');
    const strays = people(second.tables).filter((p) => p['sk'] === 'PROFILE').length;
    expect.soft(strays, 'a second run adds nobody').toBe(seeded.length);
  });

  test('AC-11 (c) add-email-keys.mjs gives old people the key: a dry run by default, --apply writes email_key only and only where it is missing or wrong, --check exits 1, prod needs --prod-account and the right login, counts only, and a person who changes meanwhile is left alone', async ({}, testInfo) => {
    once(testInfo);
    test.setTimeout(4 * 60_000);
    expect(existsSync(SCRIPT_FILE), 'scripts/people/add-email-keys.mjs exists').toBe(true);
    const old = oldPeople();
    const dev = { tables: old, sts: sts(DEV_ACCOUNT) };
    const LEAKS = ['planted-link', '@', PLANTED.first, PLANTED.last, PLANTED.phone, 'TENANT#', A, B, ...Object.values(P)];
    const clean = (o: ReturnType<typeof addKeys>, what: string) => { for (const v of LEAKS) expect.soft(o.all.toLowerCase().includes(v.toLowerCase()), `${what}: "${v.slice(0, 10)}" is not in its output`).toBe(false); expect.soft(countsOf(o.stdout).other, `${what}: counts only`).toEqual([]); };
    // Dry run.
    const dry = addKeys(['--env', 'dev'], dev);
    expect.soft([dry.code, dry.writes.length, coreText(dry.tables)], 'no flag: a dry run, exit 0, nothing written').toEqual([0, 0, coreText(old)]);
    expect.soft(countsOf(dry.stdout).counts, 'the dry run\'s counts').toMatchObject({ people: 6, no_work_email: 1, already: 1, would_write: 4, error: 0 });
    clean(dry, 'dry run');
    expect.soft(dry.dynamo.filter((c) => c.op === 'Scan' && /core-people/.test(c.table ?? '')).length, 'core-people is never scanned').toBe(0);
    // Check before: exit 1, nothing written.
    const no = addKeys(['--env', 'dev', '--check'], dev);
    expect.soft([no.code, no.writes.length, countsOf(no.stdout).counts['missing']], '--check before: exit 1, 4 missing or wrong, nothing written').toEqual([1, 0, 4]);
    // Apply (small pages of people and of companies, so every page is read).
    const done = addKeys(['--env', 'dev', '--apply'], { ...dev, queryPageSize: 2, pageSize: 1 });
    expect.soft([done.code, countsOf(done.stdout).counts], '--apply: exit 0 and the counts').toEqual([0, expect.objectContaining({ people: 6, no_work_email: 1, already: 1, written: 4, error: 0 })]);
    clean(done, 'apply');
    expect.soft([keyOfPerson(done.tables, A, P.hana), keyOfPerson(done.tables, A, P.twin), keyOfPerson(done.tables, A, P.other), keyOfPerson(done.tables, A, P.extra), keyOfPerson(done.tables, B, P.bHana)],
      'missing: written in lower case; right: kept; wrong: put right; no address: removed; company B: company B\'s key').toEqual([KEY(A), KEY(A, 'right@planted-link.example'), KEY(A, 'moved@planted-link.example'), undefined, KEY(B)]);
    const drop = (t: Tables) => rowsOf(t).map(({ email_key: _k, ...x }) => x);
    expect.soft(drop(done.tables), 'nothing but email_key moved: no version, no changed_by, no changed_at').toEqual(drop(old));
    expect.soft(rowsOf(done.tables).filter((x) => x['sk'] !== 'PROFILE' && x['email_key']).length, 'only a PROFILE gets it').toBe(0);
    expect.soft(coreText(done.tables, TABLE_PROD), 'the prod table is not touched').toBe(coreText(old, TABLE_PROD));
    // Again: nothing to do, and the check passes.
    const again = addKeys(['--env', 'dev', '--apply'], { ...dev, tables: done.tables });
    expect.soft([again.code, again.writes.length, countsOf(again.stdout).counts['written']], '--apply again writes nothing').toEqual([0, 0, 0]);
    expect.soft(addKeys(['--env', 'dev', '--check'], { ...dev, tables: done.tables }).code, '--check after: exit 0').toBe(0);
    // Refusals: nothing is read from or written to a table.
    const refusals: [string, string[], object][] = [
      ['no --env', [], {}], ['an unknown --env', ['--env', 'test'], {}], ['a made-up flag', ['--env', 'dev', '--aply'], {}], ['two modes', ['--env', 'dev', '--apply', '--check'], {}],
      ['prod without --prod-account', ['--env', 'prod', '--apply'], { sts: sts(PROD_ACCOUNT) }], ['prod dry run without --prod-account', ['--env', 'prod'], { sts: sts(PROD_ACCOUNT) }],
      ['prod with another account id', ['--env', 'prod', '--apply', '--prod-account', DEV_ACCOUNT], { sts: sts(PROD_ACCOUNT) }],
      ['a dev login on prod', ['--env', 'prod', '--apply', '--prod-account', PROD_ACCOUNT], { sts: sts(DEV_ACCOUNT) }], ['a prod login on dev', ['--env', 'dev', '--apply'], { sts: sts(PROD_ACCOUNT) }],
      ['a login that cannot be checked', ['--env', 'dev', '--apply'], { stsFails: true }],
    ];
    for (const [what, args, over] of refusals) {
      const o = addKeys(args, { ...dev, ...over });
      expect.soft([o.code !== 0, o.dynamo.length], `${what}: refused before any table is touched`).toEqual([true, 0]);
    }
    const prod = addKeys(['--env', 'prod', '--apply', '--prod-account', PROD_ACCOUNT], { ...dev, sts: sts(PROD_ACCOUNT) });
    expect.soft([prod.code, keyOfPerson(prod.tables, A, P.hana, TABLE_PROD), keyOfPerson(prod.tables, A, P.hana)], 'prod asked for in full: the prod table only').toEqual([0, KEY(A), undefined]);
    // The address moves between the script's read and its write: the newer key stays.
    const one = tables({ core: [uploaded(A, P.hana, { email_key: undefined })], tenants: [av({ pk: `TENANT#${A}`, sk: 'PROFILE', tenant_id: A })] });
    const newer = uploaded(A, P.hana, { work_email: 'newer@planted-link.example', email_key: KEY(A, 'newer@planted-link.example') });
    const race = addKeys(['--env', 'dev', '--apply'], { ...dev, tables: one, raceBeforeWrite: { table: TABLE, match: { sk: { S: 'PROFILE' } }, replace: newer } });
    expect.soft([keyOfPerson(race.tables, A, P.hana), countsOf(race.stdout).counts['written']], 'the work email moved meanwhile: the newer key stays, not counted as written').toEqual([KEY(A, 'newer@planted-link.example'), 0]);
    clean(race, 'the work email moved meanwhile');
    // The same for a person who had no address: a key to remove, and an address that arrives before the removal.
    const bare = tables({ core: [uploaded(A, P.hana, { work_email: undefined, email_key: KEY(A, 'gone@planted-link.example') })], tenants: [av({ pk: `TENANT#${A}`, sk: 'PROFILE', tenant_id: A })] });
    const given = addKeys(['--env', 'dev', '--apply'], { ...dev, tables: bare, raceBeforeWrite: { table: TABLE, match: { sk: { S: 'PROFILE' } }, replace: newer } });
    expect.soft([keyOfPerson(given.tables, A, P.hana), countsOf(given.stdout).counts['written']], 'an address arrived meanwhile: its key is not removed, not counted as written').toEqual([KEY(A, 'newer@planted-link.example'), 0]);
    clean(given, 'an address arrived meanwhile');
    // A failing call is never a quiet success, whichever call and mode, and what it prints names nobody.
    const broken = addKeys(['--env', 'dev', '--apply'], { ...dev, coreFaults: [{ op: 'UpdateItem', name: 'AccessDeniedException' }] });
    expect.soft([broken.code !== 0, countsOf(broken.stdout).counts], 'a refused write: exit not 0, and counted').toEqual([true, expect.objectContaining({ written: 0, error: 4 })]);
    clean(broken, 'a refused write');
    // NH-486 (child lock nh-449-link.2): a real refusal's message can name the key, the address and the person, so the script must not print it.
    const said = (op: string) => `${op} refused for ${KEY(A)} (person ${P.hana})`;
    const told = addKeys(['--env', 'dev', '--apply'], { ...dev, coreFaults: [{ op: 'UpdateItem', name: 'AccessDeniedException', message: said('UpdateItem') }] });
    expect.soft([told.code !== 0, countsOf(told.stdout).counts], 'a refused write that names the key: exit not 0, and counted').toEqual([true, expect.objectContaining({ written: 0, error: 4 })]);
    clean(told, 'a refused write that names the key');
    for (const [op, table] of [['GetItem', TABLE], ['Query', TABLE], ['Scan', 'naleko-people-dev-tenants']]) for (const mode of [[], ['--check'], ['--apply']]) {
      const o = addKeys(['--env', 'dev', ...mode], { ...dev, coreFaults: [{ op, table, name: 'AccessDeniedException', message: said(op) }] });
      expect.soft(o.dynamo.some((c) => c.op === op && c.table === table), `${op} on ${table} is asked`).toBe(true);
      expect.soft([o.code !== 0, o.writes.length], `${op} refused, ${mode[0] ?? 'dry run'}: exit not 0, nothing written`).toEqual([true, 0]);
      for (const v of LEAKS.filter((x) => x !== '@')) expect.soft(o.all.toLowerCase().includes(v.toLowerCase()), `${op} refused, ${mode[0] ?? 'dry run'}: "${v.slice(0, 10)}" is not in its output`).toBe(false);
    }
  });

  test('AC-11 (d) The dev run fills and checks the keys after the seed and before the tests, on dev only; the report script says its causes do not add up', async ({}, testInfo) => {
    once(testInfo);
    const wf = yamlLoad(read('.github/workflows/app-e2e-dev.yml')) as any;
    const jobs = Object.entries(wf.jobs as Record<string, any>).filter(([, j]) => JSON.stringify(j.steps ?? []).includes('add-email-keys.mjs'));
    expect(jobs.length, 'one job runs add-email-keys.mjs').toBe(1);
    const steps = jobs[0]![1].steps as any[];
    const at = (re: RegExp) => steps.findIndex((s) => re.test(String(s.run ?? '')));
    const apply = at(/node scripts\/people\/add-email-keys\.mjs --env dev --apply/);
    const check = at(/node scripts\/people\/add-email-keys\.mjs --env dev --check/);
    const seed = at(/python3?\s+\S*seed-dev\.py/);
    const tests = at(/playwright test/);
    expect.soft([seed >= 0, seed < apply, apply < check, check < tests], `the seed (${seed}), then --apply (${apply}), then --check (${check}), then the tests (${tests})`).toEqual([true, true, true, true]);
    for (const i of [apply, check]) expect.soft([steps[i]?.['continue-on-error'] ?? false, /\|\||;|set \+e/.test(String(steps[i]?.run))], 'a failure stops the run').toEqual([false, false]);
    for (const i of [apply, check]) expect.soft(steps[i]?.['if'], 'the step has no condition: it always runs').toBeUndefined();
    expect.soft(JSON.stringify(wf), 'never on prod').not.toMatch(/add-email-keys\.mjs[^"]*--env prod/);
    const help = runExplain([], explainWorld());
    expect.soft(help.code, 'explain-unlinked.mjs with no --env: usage, not 0').not.toBe(0);
    expect.soft(`${help.stdout}${help.stderr}`, 'its help says the causes will not add up').toMatch(/causes will not add up/i);
  });

  // ---------------------------------------------------------------- AC-13

  test('AC-13 AWS lines: one attribute and one KEYS_ONLY index more on core_people, one Query line on index/by_work_email for cognitoPostAuth, nothing else in Terraform; the lookup is written where the permission check can read it, so a missing line is found; check-permissions.py and pins pass', async ({}, testInfo) => {
    once(testInfo);
    test.setTimeout(8 * 60_000);
    const LINE = 'Allow dynamodb:Query ${aws_dynamodb_table.core_people.arn}/index/by_work_email null';
    const table = coreTables();
    expect(table.length, 'one core-people table').toBe(1);
    const body = table[0]!.block.body;
    expect.soft(gsisOf(body).filter((g) => g.name === 'by_work_email'), 'by_work_email: by email_key alone, KEYS_ONLY, so it can never show pay, bank, ID or tax values').toEqual([{ name: 'by_work_email', hash: 'email_key', range: undefined, projection: 'KEYS_ONLY', include: [] }]);
    expect.soft(attributeDecls(body).filter((a) => a.startsWith('email_key')), 'email_key is a text attribute').toEqual(['email_key:S']);
    const all = policyLines();
    const mine = all['infra/cognito_post_auth']?.pairs ?? [];
    expect.soft(mine.filter((l) => /by_work_email/.test(l)), 'cognitoPostAuth may Query that index').toEqual([LINE]);
    expect.soft(mine.filter((l) => /core_people|core-people/.test(l)).filter((l) => /\*/.test(l) || (/(Query|Scan)/.test(l) && !/\/index\/by_\w+ null$/.test(l))), 'no wildcard, no Query or Scan of the table itself').toEqual([]);
    expect.soft(Object.entries(all).filter(([k, v]) => k !== 'infra/cognito_post_auth' && /by_work_email/.test(JSON.stringify(v))).map(([k]) => k), 'no other role may').toEqual([]);
    expect.soft(stripComments(read('infra/kms.tf')), 'kms.tf does not name it').not.toMatch(/by_work_email|email_key/);
    // This change only, against its base.
    const base = baseCommit();
    if (landed(base)) test.info().annotations.push({ type: 'note', description: 'NH-449 step B is already in develop: the diff checks judged its own merge.' });
    else {
      const tf = [...git('diff', '--name-only', base).split('\n'), ...git('ls-files', '--others', '--exclude-standard').split('\n')].filter((f) => /\.(tf|tfvars|hcl)$/.test(f)).sort();
      expect.soft(tf, 'the only Terraform files this change touches').toEqual(['infra/core-people.tf', 'infra/iam_per_lambda.tf']);
      const parsed = (rel: string, text: string) => { const f = join(mkdtempSync(join(tmpdir(), 'nh-449-tf-')), rel.split('/').pop()!); writeFileSync(f, text); return blocks([f], 'resource'); };
      const was = parsed('core-people.tf', git('show', `${base}:infra/core-people.tf`));
      const isNow = parsed('core-people.tf', read('infra/core-people.tf'));
      const sq = (b: { raw: string }) => stripComments(b.raw).replace(/\s+/g, '');
      const name = (b: { labels: string[] }) => b.labels.join('.');
      const T = 'aws_dynamodb_table.core_people';
      expect.soft(isNow.filter((b) => name(b) !== T).map(sq), 'core-people.tf: every other resource as before').toEqual(was.filter((b) => name(b) !== T).map(sq));
      const oldBody = was.find((b) => name(b) === T)!;
      const without = sq(isNow.find((b) => name(b) === T)!).replace(/attribute\{name="email_key"type="S"\}/, '').replace(/attribute\{type="S"name="email_key"\}/, '').replace(/global_secondary_index\{[^{}]*by_work_email[^{}]*\}/, '');
      expect.soft(without, 'the table without the new attribute and the new index is the old table').toBe(sq(oldBody));
      const pol = (text: string) => parsed('iam_per_lambda.tf', text).map((b) => `${name(b)}=${sq(b)}`);
      const [pNow, pWas] = [pol(read('infra/iam_per_lambda.tf')), pol(git('show', `${base}:infra/iam_per_lambda.tf`))];
      expect.soft(pNow.filter((x) => !pWas.includes(x)).map((x) => x.split('=')[0]), 'iam_per_lambda.tf: only cognitoPostAuth\'s policy moves').toEqual(['aws_iam_role_policy.cognito_post_auth']);
      expect.soft(pWas.length, 'no resource added or removed there').toBe(pNow.length);
      expect.soft(mine.filter((l) => /core_people|core-people/.test(l)).sort(), 'NH-368\'s three lines and this one').toEqual([...NH368_LINES, LINE].sort());
    }
    // The permission check passes, and it can see this grant: take the line away and it says what is missing.
    const perm = (root: string) => { const r = spawnSync('python3', [join(REPO, 'scripts', 'ci', 'check-permissions.py'), '--root', root], { cwd: REPO, encoding: 'utf8', timeout: 150_000, maxBuffer: 64 * 1024 * 1024 }); return { status: r.status, out: `${r.stdout}${r.stderr}` }; };
    const missing = (out: string) => out.split('\n').filter((l) => /^(MISSING|key missing)/i.test(l.trim()) && /cognitoPostAuth|cognito_post_auth/.test(l));
    const now = perm(REPO);
    expect.soft(now.status, `check-permissions.py exits 0 (${now.out.slice(-400)})`).toBe(0);
    expect.soft(missing(now.out), 'nothing is missing for cognitoPostAuth').toEqual([]);
    const dir = mkdtempSync(join(tmpdir(), 'nh-449-perm-'));
    for (const d of ['infra', 'talent-flow-infra', 'lambda', 'scripts']) cpSync(join(REPO, d), join(dir, d), { recursive: true, filter: (s) => !/node_modules|\.terraform/.test(s) });
    const iam = join(dir, 'infra', 'iam_per_lambda.tf');
    const cut = readFileSync(iam, 'utf8').replace('/index/by_work_email"', '/index/by_signin"');
    expect.soft(cut, 'the copy lost the line').not.toBe(read('infra/iam_per_lambda.tf'));
    writeFileSync(iam, cut);
    expect.soft(missing(perm(dir).out).filter((l) => /by_work_email|dynamodb:Query/.test(l)).length, 'without the line, the check names the missing Query of cognitoPostAuth').toBeGreaterThan(0);
    const allow = JSON.parse(read('pepla-web/e2e/acceptance/allow/nh-449-link.json'));
    expect.soft(allow.card, 'allow/nh-449-link.json is this card\'s declaration').toBe('nh-449-link');
    const pins = runPinsCheck(REPO);
    expect.soft(pins.status, pinsMessage(pins)).toBe(0);
  });
});

// ---------------------------------------------------------------- AC-12 On pepla-dev (judged after merge)

test('AC-12 @pepla-dev The real index, role and sign-in: an uploaded manager with no old row, whose work email is their login\'s address, signs in and GET /v1/me/team finds them and their one report; a manager login whose address is on no record is not found', async ({ page }, testInfo) => {
  test.skip(!ON_DEV, 'Runs on pepla-dev only: AC-5 to AC-11 and AC-13 hold the rest before merge.');
  test.skip(testInfo.project.name !== 'desktop-1280', 'Runs once, at one width.');
  test.setTimeout(5 * 60_000);
  const login = (p: string) => ({ email: process.env[`${p}_EMAIL`] ?? '', password: process.env[`${p}_PASSWORD`] ?? '' });
  const uploadedLogin = login('E2E_HM_IT');
  const otherLogin = login('E2E_TF');
  expect(uploadedLogin.email && uploadedLogin.password && otherLogin.email && otherLogin.password, 'the hm-it and tf test logins are loaded (load-e2e-logins.py)').toBeTruthy();
  const ids = JSON.parse(read('pepla-web/e2e/acceptance/support/nh-449-link/dev-ids.json'));
  const { api, clientId, region } = devEnv();
  const tokenOf = async (l: { email: string; password: string }): Promise<string> => {
    const r = await page.request.post(`https://cognito-idp.${region}.amazonaws.com/`, {
      headers: { 'content-type': 'application/x-amz-json-1.1', 'x-amz-target': 'AWSCognitoIdentityProviderService.InitiateAuth' },
      data: JSON.stringify({ AuthFlow: 'USER_PASSWORD_AUTH', ClientId: clientId, AuthParameters: { USERNAME: l.email, PASSWORD: l.password } }),
    });
    expect(r.status(), 'the login signs in at Cognito').toBe(200);
    return ((await r.json()) as any).AuthenticationResult.IdToken as string;
  };
  // Signs in, then reads: the tie is made by the sign-in. The step is best effort (1.5 s, skipped on a slow start), so a few sign-ins are allowed.
  const team = async (l: { email: string; password: string }) => {
    const r = await page.request.get(`${api}/v1/me/team`, { headers: { Authorization: `Bearer ${await tokenOf(l)}` } });
    return { status: r.status(), body: (await r.json().catch(() => null)) as any };
  };
  await expect.poll(async () => { const x = await team(uploadedLogin); return [x.status, x.body?.found]; }, { message: 'the uploaded manager is found after signing in', timeout: 90_000, intervals: [2_000, 5_000, 10_000, 15_000] }).toEqual([200, true]);
  const mine = await team(uploadedLogin);
  expect.soft(mine.body.people.map((p: any) => [p.first_name, p.last_name, p.email]), 'and sees exactly their one report').toEqual([[ids.report.first, ids.report.last, ids.report.email]]);
  const other = await team(otherLogin);
  expect.soft([other.status, other.body?.found, other.body?.people], 'a manager login whose address is on no record: not found, nobody listed').toEqual([200, false, []]);
});

// ---------------------------------------------------------------- git

const git = (...a: string[]): string => execFileSync('git', a, { cwd: REPO, encoding: 'utf8', stdio: 'pipe', maxBuffer: 64 * 1024 * 1024 });
function baseCommit(): string {
  const g = (...a: string[]) => git(...a).trim();
  for (const ref of ['origin/develop', 'develop']) { try { return g('merge-base', 'HEAD', ref); } catch { /* next */ } }
  if (process.env['GITHUB_ACTIONS'] === 'true') {
    try { g('rev-parse', '--verify', '-q', 'HEAD^1'); } catch { g('fetch', '--no-tags', '--quiet', '--depth=2', 'origin', process.env['GITHUB_SHA'] ?? g('rev-parse', 'HEAD')); }
    try { return g('rev-parse', 'HEAD^1'); } catch { /* none */ }
  }
  throw new Error('develop is not known (git merge-base HEAD origin/develop): no base');
}
/** This card's index and spec are already in the merge base: a later card's pull request, where "this change touches only ..." no longer applies. */
function landed(base: string): boolean {
  try { git('cat-file', '-e', `${base}:pepla-web/e2e/acceptance/nh-449-link.spec.ts`); return /by_work_email/.test(git('show', `${base}:infra/core-people.tf`)); } catch { return false; }
}
