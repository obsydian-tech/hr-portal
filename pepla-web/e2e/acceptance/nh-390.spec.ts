import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { blocks, REPO, stripComments, tfFiles } from './support/infra-harness';
import { httpEvent, jwtAuthorizer } from './support/ten-02/lambda-harness';
import {
  A, ADMIN_EMAIL, ANSWERS, APP_URL, B, CARD, INVITES, NEW_COMPANY, NOW, OPERATOR, POOL, STRONG, TENANTS, TEST_MAILBOX, after, cardOf, cognitoOps, create, everything, fn, FILE, hashOf,
  lookup, made, plain, redeem, rows, runFile, script, tokenIn, tokenOf, userOf, world, writes, type Run, type World,
} from './support/nh-390/world';

/**
 * NH-390 (MT-04) step A, lock nh-390: create a company. Spec: onboarding-cards/specs/NH-390.md step A, AC-A1 to AC-A17 (spec check round 2
 * passed). Contract the tests pin (the request and answer shapes, which the spec leaves to the builder): cards/nh-390.md.
 *
 * Every criterion but AC-A16 runs the real createCompany, lookupInvite and redeemInvite handlers, or the real guided script, once each in a fresh
 * Node process against a fake AWS (support/nh-390/world.ts), or reads files and runs the permission check. Nothing reaches AWS, Postmark or any AI.
 * AC-A16 is the one page test (the set-password page, with the two public routes answered by the test). They run once, at 1280, except AC-A16.
 * Company A is "Kestrel Freight (Pty) Ltd", B "Umoya Water Co"; the new company is "Mokoena Logistics". The clock of every run is 14 Dec 2026 08:00 UTC.
 * There is no dev test in CI for this step (D-390.12): the operator run on dev is owed (cards/nh-390.md).
 */
const once = (): void => test.skip(test.info().project.name === 'phone-390', 'Runs once, at 1280: it runs handlers, the script or reads files.');
const T = (n = 3) => test.setTimeout(n * 60_000);
const asText = (r: Run): string => `${JSON.stringify(r.response)} ${r.error ? `${r.error.name}: ${r.error.message.slice(0, 600)}` : ''} ${r.logs.slice(-4).join(' | ').slice(0, 400)}`;
const TENANT_ID = /^ten_[0-9a-z]{26}$/;
const sameUsers = (a: World, b: World) => JSON.stringify(a.cognito.users) === JSON.stringify(b.cognito.users);
const sameTables = (a: World, b: World) => JSON.stringify(a.tables) === JSON.stringify(b.tables);
const noWrites = (r: Run) => writes(r).map((c) => `${c.op} ${c.table ?? c.input?.TableName ?? ''}`);
const mutating = (r: Run) => cognitoOps(r).filter((o) => /^(AdminCreateUser|AdminAddUserToGroup|AdminDeleteUser|AdminSetUserPassword)$/.test(o));
const POSTS = (r: Run) => r.mail.length;

test.describe('NH-390 step A: create a company (runs the handlers and the script once, at 1280)', () => {
  test('AC-A1 One create makes one company card with exactly the card fields, no modules and no founding mark; its id is ten_ and 26 characters', () => {
    once(); T();
    const w = world();
    const r = create({}, { world: w });
    expect(r.response?.ok, `create answers ok (${asText(r)})`).toBe(true);
    const id = r.response.tenantId as string;
    expect(id, 'the id is ten_ and 26 characters of 0-9a-z').toMatch(TENANT_ID);
    expect([A, B], 'a new id, not an existing one').not.toContain(id);
    const c = cardOf(after(r), id);
    expect(c, 'the company card is there').toBeTruthy();
    expect(Object.keys(c!).sort(), 'exactly these card fields: no modules, no founding, no size, registration number, address, colour or logo').toEqual(
      ['country', 'created_at', 'created_by', 'how', 'name', 'pk', 'sk', 'status', 'tenant_id'].sort());
    expect.soft(c, 'the card holds what was asked and who ran it').toMatchObject({ pk: `TENANT#${id}`, sk: 'PROFILE', tenant_id: id, name: 'Mokoena Logistics', country: 'ZA', status: 'ACTIVE', created_by: OPERATOR, how: 'naleko-script' });
    expect.soft(c!['created_at'], 'created_at is the time of the call').toBe(NOW);
    expect.soft(Date.parse(String(c!['created_at'])), 'created_at is a time').not.toBeNaN();
    // The cards that were there stay as they were.
    for (const t of [A, B]) expect.soft(cardOf(after(r), t), `company ${t === A ? 'A' : 'B'}'s card is untouched`).toEqual(cardOf(w, t));
    // Employee Records only: no `modules` attribute and no `founding` mark, which is exactly how the module reader counts a company with none switched on.
    const check = fn({ action: 'check', tenantId: id }, { world: after(r) });
    expect.soft(check.response?.parts?.modules, 'a check of the new company shows no modules').toEqual([]);
    // Names are trimmed, the country comes back as the code.
    const r2 = create({ name: '  Spaced Out Ltd  ' }, { world: w });
    expect.soft(cardOf(after(r2), r2.response?.tenantId)?.['name'], 'the name is trimmed').toBe('Spaced Out Ltd');
  });

  test('AC-A2 The card, the first Administrator\'s Member row, one history line and the starting departments go in ONE transaction, all or nothing; the history holds no name or address', () => {
    once(); T();
    const w = world();
    const r = create({}, { world: w });
    expect(r.response?.ok, asText(r)).toBe(true);
    const id = r.response.tenantId as string;
    const sub = r.response.adminSub as string;
    expect(sub, 'create answers the new sign-in\'s id').toBeTruthy();
    const tx = r.calls.filter((c) => c.service === 'dynamodb' && c.op === 'TransactWriteItems');
    expect(tx, 'exactly one transaction').toHaveLength(1);
    expect(writes(r).map((c) => c.op), 'and no other write to any table').toEqual(['TransactWriteItems']);
    const items: any[] = tx[0]!.input.TransactItems;
    expect(items.map((i) => Object.keys(i)[0]), 'four Puts').toEqual(['Put', 'Put', 'Put', 'Put']);
    const put = items.map((i) => i.Put);
    expect(put.every((p) => p.TableName === TENANTS && /attribute_not_exists/.test(p.ConditionExpression ?? '')), 'each Put is on the company list and conditional on not existing').toBe(true);
    const keys = put.map((p) => `${p.Item.pk.S} | ${p.Item.sk.S}`);
    expect.soft(keys.some((k) => k === `TENANT#${id} | PROFILE`), 'the card').toBe(true);
    expect.soft(keys.some((k) => k === `USER#${sub} | TENANT#${id}`), 'the Member row of the new sign-in').toBe(true);
    expect.soft(keys.filter((k) => k.startsWith(`TENANT#${id} | HISTORY#`)), 'one history line').toHaveLength(1);
    expect.soft(keys.some((k) => k === `TENANT#${id} | DEPARTMENTS`), 'the departments').toBe(true);
    const history = rows(after(r), TENANTS).find((x) => String(x['sk']).startsWith('HISTORY#') && x['pk'] === `TENANT#${id}`)!;
    expect.soft(history, 'the history line says who, how and when').toMatchObject({ kind: 'CREATED', by: OPERATOR, how: 'naleko-script', at: NOW, admin_sub: sub });
    expect.soft(JSON.stringify(history), 'the history holds no name and no address').not.toMatch(/John|Doe|mokoena-test|@/);
    expect.soft(String(history['sk']), 'HISTORY#<iso time>#<id>').toMatch(/^HISTORY#2026-12-14T08:00:00\.000Z#[0-9A-Z]{26}$/);
    const member = rows(after(r), TENANTS).find((x) => x['pk'] === `USER#${sub}`)!;
    expect.soft(member, 'the Member row is for the new company').toMatchObject({ sk: `TENANT#${id}`, tenant_id: id });
    const deps = rows(after(r), TENANTS).find((x) => x['pk'] === `TENANT#${id}` && x['sk'] === 'DEPARTMENTS')!;
    expect.soft(deps['version'], 'departments version 1').toBe('1');
    const list = (deps['departments'] as any[]).map((d) => d.M);
    expect.soft(list.map((d) => d.name.S), 'the four starting names').toEqual(['Engineering', 'Finance', 'Operations', 'People']);
    expect.soft(list.every((d) => d.status.S === 'ACTIVE' && /^dep_[0-9A-HJKMNP-TV-Z]{26}$/.test(d.id.S)), 'all active, with well-formed ids').toBe(true);
    // All or nothing: when the fake refuses the transaction, none of the four is written, and nothing else is.
    const failed = create({}, { world: w, fail: { service: 'dynamodb', ops: ['TransactWriteItems'], name: 'ProvisionedThroughputExceededException', message: 'nh390-secret-words' } });
    expect(failed.response?.ok, 'a refused transaction is not a success').toBe(false);
    expect(sameTables(after(failed), w), 'no row of the four, and no other row, was written').toBe(true);
    expect(everything(failed), 'the error\'s words reach no answer or log').not.toContain('nh390-secret-words');
  });

  test('AC-A3 The order is: sign-in, roles, the transaction, then the invite row, then the email; the sign-in is made with no password and cannot sign in', () => {
    once(); T();
    const m = made();
    expect(m.c.response?.ok && m.s.response?.ok, `create and send both answer ok (${asText(m.c)} / ${asText(m.s)})`).toBe(true);
    const seq = [...m.c.calls, ...m.s.calls].filter((c) => (c.service === 'cognito' && /^Admin(CreateUser|AddUserToGroup)$/.test(c.op!)) || (c.service === 'dynamodb' && /^(TransactWriteItems|PutItem)$/.test(c.op!)) || c.service === 'postmark')
      .map((c) => (c.service === 'dynamodb' ? `${c.op}:${c.input?.TableName ?? c.table ?? (c.input?.TransactItems ? TENANTS : '')}` : c.service === 'postmark' ? 'postmark' : c.op));
    expect(seq, 'the order of the calls').toEqual(['AdminCreateUser', 'AdminAddUserToGroup', 'AdminAddUserToGroup', `TransactWriteItems:${TENANTS}`, `PutItem:${INVITES}`, 'postmark']);
    const make = m.c.calls.find((c) => c.service === 'cognito' && c.op === 'AdminCreateUser')!;
    expect.soft(make.input.MessageAction, 'made with SUPPRESS: no Cognito email').toBe('SUPPRESS');
    expect.soft(Object.keys(make.input).filter((k) => /password/i.test(k)), 'no password and no temporary password given').toEqual([]);
    const attrs = Object.fromEntries((make.input.UserAttributes as any[]).map((a) => [a.Name, a.Value]));
    expect.soft(attrs, 'name, address and role of the sign-in').toMatchObject({ email: ADMIN_EMAIL, email_verified: 'true', given_name: 'John', family_name: 'Doe', 'custom:role': 'admin' });
    expect.soft([...m.c.calls, ...m.s.calls].filter((c) => c.service === 'cognito' && /Password/.test(c.op!)).length, 'no call ever sets a password').toBe(0);
    const u = userOf(after(m.s), ADMIN_EMAIL)!;
    expect.soft([u.status, u.password, (u as any).tempPassword], 'waiting for its first password, none exists: it cannot sign in').toEqual(['FORCE_CHANGE_PASSWORD', undefined, undefined]);
  });

  test('AC-A4 The first Administrator is in exactly admin and hr_staff: no employee, no tick (perm-*), no old TalentFlow group', () => {
    once(); T();
    const r = create();
    expect(userOf(after(r), ADMIN_EMAIL)?.groups.slice().sort()).toEqual(['admin', 'hr_staff']);
    expect(cognitoOps(r).filter((o) => o === 'AdminAddUserToGroup'), 'two group calls').toHaveLength(2);
  });

  test('AC-A5 Failures leave nothing usable: a failed roles step or transaction deletes the sign-in just made; a failed link keeps the company; a failed delete is reported with its id; an existing sign-in is never deleted', () => {
    once(); T(4);
    const w = world();
    const before = JSON.stringify(w.cognito.users);
    // (a) adding the groups fails: the sign-in it just made is deleted, by its id, nothing is written, no invite, no email.
    const a = create({}, { world: w, extra: { cognitoFail: ['AdminAddUserToGroup'] } });
    expect.soft(a.response?.ok, 'a: not ok').toBe(false);
    const del = a.calls.filter((c) => c.service === 'cognito' && c.op === 'AdminDeleteUser');
    const made1 = a.calls.find((c) => c.service === 'cognito' && c.op === 'AdminCreateUser');
    expect.soft(del, 'a: one delete').toHaveLength(1);
    expect.soft(JSON.stringify(a.cognito.users), 'a: the pool is as it was (the sign-in is gone)').toBe(before);
    expect.soft(noWrites(a), 'a: nothing written').toEqual([]);
    expect.soft(POSTS(a), 'a: no email').toBe(0);
    expect(made1, 'a: the sign-in was made first').toBeTruthy();
    expect.soft(JSON.stringify(del[0]?.input), 'a: deleted by the id it got back, never by the typed address').toContain('sub-101-new');
    expect.soft(JSON.stringify(del[0]?.input), 'a: never by the typed address').not.toContain(ADMIN_EMAIL);
    // (b) the transaction fails: the sign-in is deleted, nothing else written, no email.
    const b = create({}, { world: w, fail: { service: 'dynamodb', ops: ['TransactWriteItems'], name: 'InternalServerError', message: 'x' } });
    expect.soft(b.response?.ok, 'b: not ok').toBe(false);
    expect.soft(JSON.stringify(b.cognito.users), 'b: the sign-in is gone').toBe(before);
    expect.soft(sameTables(after(b), w), 'b: no row written').toBe(true);
    expect.soft(POSTS(b) + b.calls.filter((c) => c.service === 'dynamodb' && c.table === INVITES).length, 'b: no invite, no email').toBe(0);
    // (d) a delete that fails is itself reported and logged with the sign-in's id: never silent.
    const d = create({}, { world: w, extra: { cognitoFail: ['AdminAddUserToGroup', 'AdminDeleteUser'] } });
    expect.soft(d.response?.ok, 'd: not ok').toBe(false);
    expect.soft(d.logs.filter((l) => /^(error|console\.error|warn|console\.warn)/.test(l) && l.includes('sub-101-new')).length, `d: a log line at error level names the sign-in's id (${d.logs.join(' | ').slice(0, 400)})`).toBeGreaterThanOrEqual(1);
    expect.soft(JSON.stringify(d.response), 'd: the answer does not claim success').not.toMatch(/"ok":true/);
    // (e) a race: the address was free at the check and taken at the create. It refuses and deletes nothing (it is somebody else's sign-in).
    const e = create({}, { world: w, extra: { existsOnCreate: true } });
    expect.soft(e.response?.ok, 'e: not ok').toBe(false);
    expect.soft(mutating(e).filter((o) => o === 'AdminDeleteUser' || o === 'AdminAddUserToGroup'), 'e: no delete, no groups added').toEqual([]);
    expect.soft(noWrites(e), 'e: nothing written').toEqual([]);
    expect.soft(JSON.stringify(e.cognito.users), 'e: the pool is untouched').toBe(before);
    // (c) the link or the email fails: the company and the sign-in STAY, no password exists, the answer says the link was not sent, and a later send works.
    const c = create({}, { world: w });
    const id = c.response.tenantId as string;
    for (const [label, opts] of [
      ['the invite row fails', { fail: { service: 'dynamodb', ops: ['PutItem'], name: 'InternalServerError', message: 'x' } }],
      ['the email fails', { extra: { postmarkFail: true } }],
    ] as const) {
      const s = fn({ action: 'send', tenantId: id }, { world: after(c), ...opts });
      expect.soft(s.response?.ok, `c (${label}): not ok`).toBe(false);
      expect.soft(String(s.response?.message), `c (${label}): the answer says, in these words, that the link was not sent`).toBe('Company made, link not sent');
      expect.soft(cardOf(after(s), id), `c (${label}): the company stays`).toBeTruthy();
      const u = userOf(after(s), ADMIN_EMAIL)!;
      expect.soft([u?.status, u?.password], `c (${label}): the sign-in stays, with no password`).toEqual(['FORCE_CHANGE_PASSWORD', undefined]);
      expect.soft(cognitoOps(s).filter((o) => o === 'AdminDeleteUser'), `c (${label}): nothing is deleted`).toEqual([]);
    }
    const retry = fn({ action: 'send', tenantId: id }, { world: after(c) });
    expect.soft([retry.response?.ok, POSTS(retry)], 'a later send works').toEqual([true, 1]);
  });

  test('AC-A6 An address that already has a sign-in is refused with the same plain answer whatever the cause; nothing is touched', () => {
    once(); T();
    const w = world();
    const answers: unknown[] = [];
    for (const [label, email] of [['another company\'s person', 'bongani.hr@company-b.example'], ['the same capitals changed', '  BONGANI.HR@Company-B.example '], ['an employee waiting for a password', 'john.smith@company-a.example']] as const) {
      const r = create({ email }, { world: w });
      expect.soft(r.response?.ok, `${label}: refused`).toBe(false);
      expect.soft(mutating(r), `${label}: no sign-in made, no group added, nothing deleted`).toEqual([]);
      expect.soft(noWrites(r), `${label}: no row written`).toEqual([]);
      expect.soft([POSTS(r), sameUsers(after(r), w), sameTables(after(r), w)], `${label}: no email, the pool and tables as they were`).toEqual([0, true, true]);
      answers.push(JSON.stringify({ ok: r.response?.ok, refused: r.response?.refused, message: r.response?.message }));
    }
    expect(new Set(answers).size, `the same answer for every cause (${answers.join(' / ')})`).toBe(1);
    // A second create with the same address after a success is refused the same way and writes nothing.
    const first = create({}, { world: w });
    expect(first.response?.ok).toBe(true);
    const second = create({}, { world: after(first) });
    expect.soft(second.response?.ok, 'a second create: refused').toBe(false);
    expect.soft(noWrites(second), 'a second create writes nothing').toEqual([]);
    expect.soft(mutating(second), 'and changes no sign-in').toEqual([]);
    expect.soft(rows(after(second), TENANTS).filter((x) => x['sk'] === 'PROFILE'), 'still one new card, not two').toHaveLength(3);
  });

  test('AC-A7 Bad input is refused with nothing written; a company named by the request is refused; boundaries are accepted; an id clash retries with a new id and three clashes refuse', () => {
    once(); T(5);
    const w = world();
    const refused: Array<[string, Record<string, unknown>]> = [
      ['an empty company name', { name: '' }], ['a name of 101 characters', { name: 'x'.repeat(101) }], ['a name with a control character', { name: 'Bad\u0007Name' }], ['a name with a line break', { name: 'Bad\nName' }], ['a name with a delete character', { name: 'Bad\u007fName' }], ['a name with a line separator', { name: 'Bad\u2028Name' }], ['a name of only digits', { name: '12345' }],
      ['a name that is not text', { name: 42 }], ['a country outside ZA, ZW, ZM', { country: 'US' }], ['no country', { country: '' }],
      ['an empty first name', { firstName: '' }], ['a first name with a control character', { firstName: 'Jo\u0007' }], ['a last name with a line break', { lastName: 'Do\ne' }], ['a first name of 61 characters', { firstName: 'f'.repeat(61) }], ['an empty last name', { lastName: '   ' }], ['a last name of 61 characters', { lastName: 'l'.repeat(61) }],
      ['an address that is not an address', { email: 'not-an-email' }], ['two addresses with a comma', { email: 'a@mokoena-test.example, b@mokoena-test.example' }], ['two addresses with a comma and no space', { email: 'a@mokoena-test.example,b@mokoena-test.example' }], ['two addresses with a semicolon', { email: 'a@mokoena-test.example;b@mokoena-test.example' }], ['an address in angle brackets', { email: '<a@mokoena-test.example>' }], ['two addresses with a space', { email: 'a@mokoena-test.example b@mokoena-test.example' }],
      ['an address of 255 characters', { email: `${'a'.repeat(64)}@${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(57)}.example` }], ['no address', { email: undefined }],
      ['a tenant_id field', { tenant_id: A }], ['a tenantId field', { tenantId: A }], ['a company field', { company: A }], ['a how field (the way in is the function\'s, not the caller\'s)', { how: 'self-sign-up' }],
    ];
    for (const [label, over] of refused) {
      const r = create(over, { world: w });
      expect.soft(r.response?.ok, `${label}: refused (${asText(r)})`).toBe(false);
      expect.soft([mutating(r), noWrites(r), POSTS(r)], `${label}: nothing made, nothing written, no email`).toEqual([[], [], 0]);
      expect.soft(sameTables(after(r), w) && sameUsers(after(r), w), `${label}: the world is as it was`).toBe(true);
    }
    // The address is trimmed and lower-cased before anything is made or written (spec: "one address, lower-cased").
    const mixed = create({ email: '  John.DOE@Mokoena-Test.example ' }, { world: w });
    expect.soft(mixed.response?.ok, `a typed address with capitals and spaces is accepted (${asText(mixed)})`).toBe(true);
    const mixedUser = mixed.calls.find((c) => c.service === 'cognito' && c.op === 'AdminCreateUser');
    expect.soft(JSON.stringify(mixedUser?.input ?? {}), 'the sign-in is made with the address trimmed and lower-cased').toContain('john.doe@mokoena-test.example');
    expect.soft(JSON.stringify(mixedUser?.input ?? {}), 'and no capital of the typed address is kept').not.toMatch(/John\.DOE|Mokoena-Test/);
    const ok = create({ name: 'n'.repeat(100), firstName: 'f'.repeat(60), lastName: 'l'.repeat(60) }, { world: w });
    expect.soft(ok.response?.ok, `the longest good names are accepted (${asText(ok)})`).toBe(true);
    // An id clash: the card's own conditional Put is refused. One clash retries with a new id; three clashes refuse and leave nothing.
    const one = create({}, { world: w, extra: { failTransactItem: { index: 0, times: 1 } } });
    expect.soft(one.response?.ok, `one clash: a new id, made (${asText(one)})`).toBe(true);
    expect.soft(one.calls.filter((c) => c.service === 'dynamodb' && c.op === 'TransactWriteItems'), 'one clash: two transactions').toHaveLength(2);
    const ids = one.calls.filter((c) => c.op === 'TransactWriteItems').map((c) => c.input.TransactItems[0].Put.Item.tenant_id.S);
    expect.soft(new Set(ids).size, 'one clash: a different id the second time').toBe(2);
    expect.soft(mutating(one).filter((o) => o === 'AdminCreateUser'), 'one clash: one sign-in only').toHaveLength(1);
    const three = create({}, { world: w, extra: { failTransactItem: { index: 0, times: 3 } } });
    expect.soft(three.response?.ok, 'three clashes: refused').toBe(false);
    expect.soft(three.calls.filter((c) => c.op === 'TransactWriteItems'), 'three clashes: three tries, no more').toHaveLength(3);
    expect.soft(sameUsers(after(three), w) && sameTables(after(three), w), 'three clashes: nothing left behind (the sign-in is deleted)').toBe(true);
  });

  test('AC-A8 No web address and no delete on any table: no route, integration or function URL points at createCompany; the role holds exactly the named lines; AdminDeleteUser is called by no path but the undo and cleanup; the declaration matches', () => {
    once(); T(6);
    const tf = tfFiles().map((f) => [f, stripComments(readFileSync(f, 'utf8'))] as const);
    const fnBlock = blocks(tfFiles(), 'resource').find((b) => b.labels[0] === 'aws_lambda_function' && /function_name\s*=\s*"createCompany"/.test(b.body));
    expect(fnBlock, 'a function named createCompany').toBeTruthy();
    const label = fnBlock!.labels[1]!;
    const web = blocks(tfFiles(), 'resource').filter((b) => /^(aws_apigatewayv2_(route|integration|api)|aws_api_gateway_|aws_lambda_function_url|aws_lambda_permission|aws_lambda_event_source_mapping|aws_cloudfront_)/.test(b.labels[0]!)
      && (b.body.includes(`aws_lambda_function.${label}`) || /createCompany/.test(b.body)));
    expect(web.map((b) => `${b.labels[0]}.${b.labels[1]}`), 'nothing makes it reachable from the web').toEqual([]);
    // Terraform never writes a row (Lesson of 17 Nov): no table item is made for the company list or the invites table, by this step or any file.
    const items = blocks(tfFiles(), 'resource').filter((b) => /^aws_dynamodb_table_item$|^aws_dynamodb_table_items?$/.test(b.labels[0]!) && /aws_dynamodb_table\.(tenants|employee_invites)|create_company/i.test(b.body));
    expect(items.map((b) => `${b.labels[0]}.${b.labels[1]}`), 'no company or invite row is written from the AWS setup files').toEqual([]);
    // The function's log group is on the one list in cloudwatch.tf that makes every Lambda's log group (a function with none logs into a group nobody keeps or alarms on).
    expect(stripComments(readFileSync(join(REPO, 'infra', 'cloudwatch.tf'), 'utf8')).match(/"\/aws\/lambda\/createCompany"/g)?.length ?? 0, 'createCompany\'s log group is on the list in infra/cloudwatch.tf, once').toBe(1);
    expect(readFileSync(join(REPO, 'api', 'openapi.yaml'), 'utf8'), 'the API description does not name it').not.toMatch(/createCompany/);
    void tf;
    // The role: its lines, read the way the pins checker reads them.
    const iam = JSON.parse(execFileSync('node', [join(__dirname, 'support', 'pins', 'pins.mjs'), 'iam', '--root', REPO], { cwd: REPO, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }));
    const owner = Object.keys(iam.owners).find((k) => /aws_iam_role_policy\.create_company$/.test(k));
    expect(owner, 'the role has a policy').toBeTruthy();
    const lines: string[] = (iam.owners[owner!].lines ?? []).filter((l: string) => /^Allow /.test(l));
    const parsed = lines.map((l) => { const m = /^Allow (\S+) (.+?)(?: null)?$/.exec(l)!; return { action: m[1]!, resource: m[2]!, line: l }; });
    expect(parsed.filter((p) => /DeleteItem|Scan|BatchWrite|\*$|:\*|Delete(?!User)|kms:/.test(p.action)).map((p) => p.line), 'no delete on a table, no scan, no wildcard action, no KMS line in the role').toEqual([]);
    expect(parsed.filter((p) => /\*/.test(p.resource) && !/^(xray|logs):/.test(p.action)).map((p) => p.line), 'no wildcard resource except X-Ray and its own log group').toEqual([]);
    const pair = (re: RegExp) => parsed.filter((p) => re.test(p.resource)).map((p) => p.action).sort();
    expect.soft(parsed.filter((p) => /^cognito-idp:/.test(p.action)).map((p) => p.action).sort(), 'the sign-in pool: five actions').toEqual(['cognito-idp:AdminAddUserToGroup', 'cognito-idp:AdminCreateUser', 'cognito-idp:AdminDeleteUser', 'cognito-idp:AdminGetUser', 'cognito-idp:AdminListGroupsForUser']);
    expect.soft(parsed.filter((p) => /^cognito-idp:/.test(p.action)).every((p) => /cognito|userpool/i.test(p.resource) && !/\*/.test(p.resource)), 'on the one pool').toBe(true);
    expect.soft(pair(/tenants/), 'the company list: Put, Get and Query only (no Update, no Delete)').toEqual(['dynamodb:GetItem', 'dynamodb:PutItem', 'dynamodb:Query']);
    expect.soft(pair(/employee_invites(?!.*\/index)/), 'the invites table: Put and Update only').toEqual(['dynamodb:PutItem', 'dynamodb:UpdateItem']);
    expect.soft(pair(/employee_invites.*\/index\/employee-index/), 'the invites index: Query only').toEqual(['dynamodb:Query']);
    expect.soft(parsed.filter((p) => /^dynamodb:/.test(p.action)).length, 'six DynamoDB lines in all (three, two, one)').toBe(6);
    expect.soft(parsed.filter((p) => /^logs:/.test(p.action)).every((p) => /createCompany/.test(p.resource)), 'logs only for its own group').toBe(true);
    // AdminDeleteUser appears in no file but the shared piece and the function itself.
    const hits: string[] = [];
    const walk = (d: string): void => { for (const n of readdirSync(d)) { if (n === 'node_modules') continue; const p = join(d, n); if (statSync(p).isDirectory()) walk(p); else if (/\.m?js$/.test(n) && /AdminDeleteUser/.test(readFileSync(p, 'utf8'))) hits.push(relative(join(REPO, 'lambda'), p)); } };
    walk(join(REPO, 'lambda'));
    // Child lock of nh-406 (NH-406): adminCreateUser deletes the one sign-in it just made when its Member write fails (by sub; nh-406.spec.ts AC-5 judges it).
    expect(hits.filter((h) => !/^(shared\/create-company\.mjs|createCompany\/)/.test(h) && h !== 'adminCreateUser/index.js' /* child lock of nh-406 */ && !/\.test\.mjs$/.test(h)), 'no other function deletes a sign-in').toEqual([]);
    // The calls: send, resend, check and a refused create never delete anything; an undo deletes only the sign-in the call just made.
    const m = made();
    const again = fn({ action: 'send', tenantId: m.tenantId }, { world: after(m.s) });
    const chk = fn({ action: 'check', tenantId: m.tenantId }, { world: after(again) });
    const dup = create({}, { world: after(m.s) });
    for (const [what, r] of [['send', m.s], ['resend', again], ['check', chk], ['a refused create', dup]] as const) expect.soft(cognitoOps(r).filter((o) => o === 'AdminDeleteUser'), `${what}: never deletes a sign-in`).toEqual([]);
    // The declaration: the new lines are exactly the declared ones; the permission check is clean.
    const base = baseCommit();
    if (landedAt(base, 'nh-390.spec.ts')) return;
    const declared = JSON.parse(readFileSync(join(__dirname, 'allow', 'nh-390.json'), 'utf8')) as { card: string; iam?: Array<{ role: string; line: string }> };
    expect(declared.card, 'the declaration is the card\'s').toBe('nh-390');
    const pins = execFileSync('node', [join(__dirname, 'support', 'pins', 'pins.mjs'), 'check', '--root', REPO], { cwd: REPO, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
    expect(pins, 'every guarded change is declared exactly').toMatch(/ok: every guarded change is declared exactly/);
    expect((declared.iam ?? []).filter((d) => /create_company/.test(d.role)).length, 'the declaration lists the role\'s lines').toBeGreaterThanOrEqual(parsed.length);
    let check = { status: 0, out: '' };
    try { check.out = execFileSync('python3', [join(REPO, 'scripts', 'ci', 'check-permissions.py'), '--mode', 'enforce', '--base-ref', base], { cwd: REPO, encoding: 'utf8', stdio: 'pipe', maxBuffer: 64 * 1024 * 1024 }); } catch (e) {
      const err = e as { status?: number; stdout?: string; stderr?: string };
      check = { status: err.status ?? 1, out: `${err.stdout ?? ''}${err.stderr ?? ''}` };
    }
    expect(check.status, `scripts/ci/check-permissions.py --mode enforce passes:\n${check.out.slice(-1200)}`).toBe(0);
    // If something did point at it, the function itself still refuses what a web request looks like (even one that carries a good company).
    for (const [label, shape] of [
      ['an API Gateway v2 request', { requestContext: { http: { method: 'POST' } }, rawPath: '/create-company' }],
      ['an API Gateway v1 request', { httpMethod: 'POST', requestContext: { stage: 'x' } }],
      ['a function URL request', { rawPath: '/', requestContext: { domainName: 'x.lambda-url.af-south-1.on.aws' } }],
    ] as const) {
      const web = fn({ action: 'create', ...NEW_COMPANY, ...shape }, { world: world() });
      expect.soft([web.response?.ok, cognitoOps(web), noWrites(web), POSTS(web)], `${label}: refused, nothing made, written or sent (${asText(web)})`).toEqual([false, [], [], 0]);
      const known = create({}, { world: world() });
      const later = fn({ action: 'send', tenantId: known.response?.tenantId as string, ...shape }, { world: after(known) });
      expect.soft([later.response?.ok, POSTS(later), noWrites(later)], `${label} that names a send for a real company: refused, no email, nothing written`).toEqual([false, 0, []]);
      const withBody = fn({ ...shape, body: JSON.stringify({ action: 'create', ...NEW_COMPANY }) }, { world: world() });
      expect.soft([withBody.response?.ok, cognitoOps(withBody), noWrites(withBody)], `${label} with the request in its body: refused, nothing made`).toEqual([false, [], []]);
    }
  });

  test('AC-A9 The invite row is a company-admin row holding only the hash, lasting 7 days; a newer link replaces the earlier unused one; the token is in no log, no answer (unless the dev setting is on) and no history', () => {
    once(); T();
    const w = world();
    const c = create({}, { world: w });
    const id = c.response.tenantId as string;
    expect.soft(c.response?.link, 'create makes no link').toBeUndefined();
    const s1 = fn({ action: 'send', tenantId: id }, { world: after(c), env: { COMPANY_ADMIN_TEST_LINK: 'true' } });
    const link1 = s1.response?.link as string;
    const token1 = tokenIn(link1);
    expect(token1, 'with the dev setting on, the answer carries the link <APP_URL>/set-password#token=<43 characters>').toHaveLength(43);
    const row1 = rows(after(s1), INVITES).find((r) => r['token_hash'] === hashOf(token1))!;
    expect(row1, 'the row is keyed by the hash of the token').toBeTruthy();
    expect.soft(row1, 'a first-Administrator row').toMatchObject({ kind: 'company-admin', employee_id: `company-admin#${id}`, tenant_id: id, sub: c.response.adminSub, email: ADMIN_EMAIL, first_name: 'John', created_at: NOW, expires_at: '2026-12-21T08:00:00.000Z' });
    expect.soft(JSON.stringify(rows(after(s1), INVITES)), 'only the hash is stored').not.toContain(token1);
    expect.soft(Number(row1['ttl']), 'a time to live after the expiry').toBeGreaterThan(Date.parse('2026-12-21T08:00:00.000Z') / 1000);
    expect.soft(row1['sent_by'], 'sent_by is set').toBeTruthy();
    // Without the dev setting the answer has no link at all.
    const s2 = fn({ action: 'send', tenantId: id }, { world: after(s1) });
    expect.soft(JSON.stringify(s2.response), 'the answer has no link and no token with the dev setting off').not.toMatch(/set-password|token/);
    const token2 = /set-password#token=([A-Za-z0-9_-]{43})/.exec(String(s2.mail[0]?.TextBody))?.[1] ?? '';
    expect(token2, 'the email carries the new link').toHaveLength(43);
    expect(token2, 'a new link, a different token').not.toBe(token1);
    const r1 = rows(after(s2), INVITES).find((r) => r['token_hash'] === hashOf(token1))!;
    expect.soft(r1['replaced_at'], 'the earlier unused link is marked replaced').toBeTruthy();
    expect.soft(rows(after(s2), INVITES).find((r) => r['token_hash'] === hashOf(token2))!['replaced_at'], 'the new one is live').toBeUndefined();
    // A third send, a day later: the first link keeps the time it was replaced at (a replaced link is not replaced again), the second is replaced now.
    const s3 = fn({ action: 'send', tenantId: id }, { world: after(s2), now: '2026-12-15T08:00:00.000Z' });
    expect.soft(rows(after(s3), INVITES).find((r) => r['token_hash'] === hashOf(token1))!['replaced_at'], 'a link that was already replaced keeps its first replaced time').toBe(r1['replaced_at']);
    expect.soft(rows(after(s3), INVITES).find((r) => r['token_hash'] === hashOf(token2))!['replaced_at'], 'the second link is replaced by the third').toBe('2026-12-15T08:00:00.000Z');
    for (const [what, r] of [['create', c], ['first send', s1], ['second send', s2]] as const) {
      expect.soft(JSON.stringify(r.logs) + JSON.stringify(r.calls.filter((x) => x.service === 'http')), `${what}: no token, no link in any log`).not.toMatch(new RegExp(`${token1}|${token2}|set-password#token`));
    }
    const history = rows(after(s2), TENANTS).filter((x) => String(x['sk']).startsWith('HISTORY#'));
    expect.soft(JSON.stringify(history), 'no token in the history').not.toMatch(new RegExp(`${token1}|${token2}|set-password`));
    expect.soft(JSON.stringify(rows(after(s2), TENANTS)), 'no token anywhere in the company list').not.toMatch(new RegExp(`${token1}|${token2}`));
    // A send for a company that is not there, or whose Administrator has set a password, makes nothing.
    const none = fn({ action: 'send', tenantId: 'ten_zzzzzzzzzzzzzzzzzzzzzzzzzz' }, { world: after(s2) });
    expect.soft([none.response?.ok, POSTS(none), noWrites(none)], 'no such company: refused, nothing written, no email').toEqual([false, 0, []]);
  });

  test('AC-A10 Looking up a first-Administrator link answers the company\'s own card name, the first name and the address, and nothing else; used, expired, replaced, five wrong tries and unknown tokens answer as for employees', () => {
    once(); T();
    const m = made();
    const w = after(m.s);
    const ok = lookup(m.token, { world: w });
    expect(ok.status, asText(ok)).toBe(200);
    expect(ok.body, 'a good link').toEqual({ status: 'ok', kind: 'company-admin', company: 'Mokoena Logistics', firstName: 'John', email: ADMIN_EMAIL });
    expect.soft(ok.raw, 'no id, no sub, no company id, no HR partner').not.toMatch(/ten_|sub-|hrPartner|tenant/);
    // Expired (the clock moves past the 7 days), replaced, five wrong tries, used, unknown, badly shaped: answered as for an employee link.
    const late = lookup(m.token, { world: w, now: '2026-12-30T00:00:00.000Z' });
    expect.soft(late.body, 'expired').toEqual({ status: 'expired', kind: 'company-admin', company: 'Mokoena Logistics' });
    const newer = fn({ action: 'send', tenantId: m.tenantId }, { world: w });
    expect.soft(lookup(m.token, { world: after(newer) }).body, 'replaced by a newer link').toEqual({ status: 'expired', kind: 'company-admin', company: 'Mokoena Logistics' });
    const tried = JSON.parse(JSON.stringify(after(m.s))) as typeof w;
    tried.tables[INVITES]!.forEach((r) => { if (r['token_hash']!.S === hashOf(m.token)) r['failed_attempts'] = { N: '5' }; });
    expect.soft(lookup(m.token, { world: tried }).body, 'five wrong tries').toEqual({ status: 'expired', kind: 'company-admin', company: 'Mokoena Logistics' });
    const used = redeem(m.token, STRONG, { world: w });
    expect(used.status, `the link is used (${asText(used)})`).toBe(204);
    expect.soft(lookup(m.token, { world: after(used) }).body, 'used').toEqual({ status: 'used', kind: 'company-admin', company: 'Mokoena Logistics' });
    expect.soft(lookup(tokenOf('nothing'), { world: w }).body, 'an unknown token').toEqual({ status: 'invalid' });
    expect.soft(lookup('short', { world: w }).body, 'a token of the wrong shape').toEqual({ status: 'invalid' });
    expect.soft(lookup(undefined, { world: w }).body, 'no token: answered as for employees').toEqual({ status: 'invalid' });
    // Two companies: each link shows its own company's name and never the other's, and never company A's or B's.
    const second = made({ name: 'Second Holdings', email: 'amy.lee@second-test.example', firstName: 'Amy', lastName: 'Lee' }, after(m.s));
    const one = lookup(m.token, { world: after(second.s) });
    const two = lookup(second.token, { world: after(second.s) });
    expect.soft([(one.body as any).company, (two.body as any).company], 'each link shows its own company\'s card name').toEqual(['Mokoena Logistics', 'Second Holdings']);
    for (const r of [one, two]) expect.soft(r.raw, 'never company A\'s or B\'s name').not.toMatch(new RegExp(`${CARD.A.replace(/[()]/g, '.')}|${CARD.B}`));
    // No name on the card: the lookup answers 500 and says nothing about the person.
    const nameless = after(m.s);
    nameless.tables[TENANTS]!.forEach((r) => { if (r['sk']!.S === 'PROFILE' && r['tenant_id']!.S === m.tenantId) delete r['name']; });
    const no = lookup(m.token, { world: nameless });
    expect.soft([no.status, no.raw.includes(ADMIN_EMAIL)], 'a card with no name: 500, no address in the answer').toEqual([500, false]);
  });

  test('AC-A11 Using a first-Administrator link sets the password only for the one sign-in it was made for; every other case answers 410 used with no password set; employee links are unchanged', () => {
    once(); T(6);
    const m = made();
    const good = redeem(m.token, STRONG, { world: after(m.s) });
    expect(good.status, `a good link: 204 (${asText(good)})`).toBe(204);
    const u = userOf(after(good), ADMIN_EMAIL)!;
    expect.soft([u.status, u.password], 'the password is set and the sign-in is confirmed').toEqual(['CONFIRMED', STRONG]);
    expect.soft(rows(after(good), INVITES).find((r) => r['token_hash'] === hashOf(m.token))!['used_at'], 'the link is marked used').toBeTruthy();
    expect.soft(redeem(m.token, STRONG, { world: after(good) }).status, 'a second use: 410').toBe(410);
    // A weak password is a 400 and does not use the link up.
    const weak = redeem(m.token, 'short', { world: after(m.s) });
    expect.soft(weak.status, 'a weak password: 400').toBe(400);
    expect.soft(rows(after(weak), INVITES).find((r) => r['token_hash'] === hashOf(m.token))!['used_at'], 'and the link is not used up').toBeUndefined();
    // Each case below changes the sign-in or its rows after the link was made. All must refuse: 410 { status: used }, link stays used, no password.
    const tamper: Array<[string, (w: World) => void]> = [
      ['the sign-in is already confirmed', (w) => { userOf(w, ADMIN_EMAIL)!.status = 'CONFIRMED'; }],
      ['the sign-in is disabled', (w) => { userOf(w, ADMIN_EMAIL)!.enabled = false; }],
      ['it is in an extra group (employee)', (w) => { userOf(w, ADMIN_EMAIL)!.groups.push('employee'); }],
      ['it is in an extra group (perm-recruitment)', (w) => { userOf(w, ADMIN_EMAIL)!.groups.push('perm-recruitment'); }],
      ['it has only one of the two groups', (w) => { userOf(w, ADMIN_EMAIL)!.groups = ['admin']; }],
      ['it has no Member row', (w) => { w.tables[TENANTS] = w.tables[TENANTS]!.filter((r) => !r['pk']!.S.startsWith(`USER#${m.sub}`)); }],
      ['its Member row is another company\'s', (w) => { w.tables[TENANTS]!.forEach((r) => { if (r['pk']!.S === `USER#${m.sub}`) { r['sk'] = { S: `TENANT#${B}` }; r['tenant_id'] = { S: B }; } }); }],
      ['it has two Member rows', (w) => { w.tables[TENANTS]!.push({ pk: { S: `USER#${m.sub}` }, sk: { S: `TENANT#${B}` }, tenant_id: { S: B } }); }],
      ['its id is not the row\'s (even with a Member row of its own for this company)', (w) => { userOf(w, ADMIN_EMAIL)!.sub = 'sub-someone-else'; w.tables[TENANTS]!.push({ pk: { S: 'USER#sub-someone-else' }, sk: { S: `TENANT#${m.tenantId}` }, tenant_id: { S: m.tenantId } }); w.tables[TENANTS] = w.tables[TENANTS]!.filter((r) => r['pk']!.S !== `USER#${m.sub}`); }],
      ['its address is not the row\'s', (w) => { userOf(w, ADMIN_EMAIL)!.attributes['email'] = 'someone.else@mokoena-test.example'; }],
    ];
    for (const [label, change] of tamper) {
      const w = structuredClone(after(m.s));
      change(w);
      const r = redeem(m.token, STRONG, { world: w });
      expect.soft([r.status, r.body], `${label}: 410 used (${asText(r)})`).toEqual([410, { status: 'used' }]);
      expect.soft(cognitoOps(r).filter((o) => o === 'AdminSetUserPassword'), `${label}: no password set`).toEqual([]);
      expect.soft(rows(after(r), INVITES).find((x) => x['token_hash'] === hashOf(m.token))!['used_at'], `${label}: the link stays used`).toBeTruthy();
    }
    // A link of company X cannot set the password of a sign-in that belongs to company Y (even with Y's id and address written on X's row).
    const y = made({ name: 'Why Holdings', email: 'yvonne.ng@why-test.example', firstName: 'Yvonne', lastName: 'Ng' }, after(m.s));
    const both = structuredClone(after(y.s));
    both.tables[INVITES]!.forEach((r) => { if (r['token_hash']!.S === hashOf(m.token)) { r['sub'] = { S: y.sub }; r['email'] = { S: 'yvonne.ng@why-test.example' }; } });
    const cross = redeem(m.token, STRONG, { world: both });
    expect.soft([cross.status, cognitoOps(cross).filter((o) => o === 'AdminSetUserPassword')], 'company X\'s link on company Y\'s sign-in: refused, no password').toEqual([410, []]);
    expect.soft(userOf(after(cross), 'yvonne.ng@why-test.example')!.password, 'company Y\'s Administrator has no password').toBeUndefined();
    // Employee links stay as they are: the plain one works; one whose sign-in has the admin group is still refused.
    const emp = redeem(tokenOf('empLink'), STRONG, { world: world() });
    expect.soft(emp.status, `an employee link works (${asText(emp)})`).toBe(204);
    const adminEmp = world();
    userOf(adminEmp, 'john.smith@company-a.example')!.groups.push('admin');
    const refusedEmp = redeem(tokenOf('empLink'), STRONG, { world: adminEmp });
    expect.soft([refusedEmp.status, cognitoOps(refusedEmp).filter((o) => o === 'AdminSetUserPassword')], 'an employee link for a sign-in with the admin group: refused').toEqual([410, []]);
    const hr = world();
    userOf(hr, 'john.smith@company-a.example')!.groups = ['employee', 'hr_staff'];
    expect.soft(redeem(tokenOf('empLink'), STRONG, { world: hr }).status, 'an employee link for a sign-in with hr_staff: refused').toBe(410);
  });

  test('AC-A12 Company B walk: the new company\'s Administrator sees nothing of companies A, B or the others; they cannot see the new company', () => {
    once(); T(6);
    const m = made();
    const done = redeem(m.token, STRONG, { world: after(m.s) });
    const w = after(done);
    w.tables['employees'] = [...(w.tables['employees'] ?? [])];
    const asNew = (extra: Record<string, unknown> = {}) => ({ sub: m.sub, email: ADMIN_EMAIL, email_verified: 'true', token_use: 'id', 'cognito:groups': '[admin hr_staff]', tenant_id: m.tenantId, ...extra });
    const call = (file: string, tokenClaims: Record<string, unknown>, route: string, path: string, over: { query?: Record<string, string>; pathp?: Record<string, string> } = {}) => {
      const e = httpEvent({ authorizer: jwtAuthorizer(tokenClaims), query: over.query, path: over.pathp });
      e.routeKey = route; e.requestContext.routeKey = route; e.requestContext.http.method = route.split(' ')[0]; e.requestContext.http.path = path; e.rawPath = path;
      return runFile(join(REPO, 'lambda', file, 'index.mjs'), e, { world: w }, { TENANTS_TABLE: TENANTS, COGNITO_POOL_ID: POOL, LEGACY_TENANT_ID: A, EMPLOYEES_TABLE: 'employees' });
    };
    // The new company's own reads: its name, no modules, no people.
    const mine = call('getCompanyModules', asNew(), 'GET /v1/company', '/v1/company');
    expect.soft([mine.status, mine.body], `the new company reads its own card (${asText(mine)})`).toEqual([200, { name: 'Mokoena Logistics', paused: false }]);
    const mods = call('getCompanyModules', asNew(), 'GET /v1/company/modules', '/v1/company/modules');
    expect.soft([mods.status, mods.body], 'the new company\'s modules answer is empty').toEqual([200, { modules: [] }]);
    const people = call('getEmployees', asNew(), 'GET /v1/employees', '/v1/employees');
    expect.soft(people.status, `the People list answers (${asText(people)})`).toBe(200);
    expect.soft(people.raw, 'the People list holds none of A\'s, B\'s or anyone\'s people').not.toMatch(/John|Smith|emp-a-0001|company-a\.example|company-b\.example/);
    const person = call('getEmployee', asNew(), 'GET /v1/employees/{id}', '/v1/employees/emp-a-0001', { pathp: { id: 'emp-a-0001' } });
    expect.soft(person.status, 'company A\'s person by id: not found, never 403').toBe(404);
    // The others never see the new company: the card they read is their own, and nothing of the new company is in their answers.
    for (const [who, tenant, name] of [['A', A, CARD.A], ['B', B, CARD.B]] as const) {
      const claims = { sub: `sub-hr-${who.toLowerCase()}`, email: `x@company-${who.toLowerCase()}.example`, token_use: 'id', 'cognito:groups': '[admin hr_staff]', tenant_id: tenant };
      const c = call('getCompanyModules', claims, 'GET /v1/company', '/v1/company');
      expect.soft(c.body, `company ${who}'s Administrator reads company ${who}'s card`).toMatchObject({ name });
      const l = call('getEmployees', claims, 'GET /v1/employees', '/v1/employees');
      expect.soft(l.raw + c.raw, `company ${who}: nothing of the new company or its Administrator in what they read`).not.toMatch(/Mokoena|mokoena-test|John Doe/);
      const direct = call('getEmployee', claims, 'GET /v1/employees/{id}', `/v1/employees/${m.sub}`, { pathp: { id: m.sub } });
      expect.soft(direct.status, `company ${who}: the new company's Administrator by id: not found`).toBe(404);
    }
  });

  test('AC-A13 The email: in test mode it goes only to the blackhole address and never to the Administrator; in ADMIN mode to the Administrator; the function refuses to start with a wrong mode or a test address that is not blackhole; the words are W-390.1 to W-390.4', () => {
    once(); T(6);
    const w0 = world();
    const c = create({}, { world: w0 });
    const id = c.response.tenantId as string;
    // The words use the card's name AS IT IS when the email is made: rename the card first.
    const renamed = after(c);
    renamed.tables[TENANTS]!.forEach((r) => { if (r['pk']!.S === `TENANT#${id}` && r['sk']!.S === 'PROFILE') r['name'] = { S: 'Mokoena Holdings' }; });
    const test = fn({ action: 'send', tenantId: id }, { world: renamed });
    expect(test.mail, `one email (${asText(test)})`).toHaveLength(1);
    const mail = test.mail[0]!;
    expect.soft([mail.To, mail.Cc ?? '', mail.Bcc ?? ''], 'test mode: only the blackhole address').toEqual([TEST_MAILBOX, '', '']);
    expect.soft(JSON.stringify(mail), 'test mode: the Administrator\'s address is nowhere in the message').not.toContain(ADMIN_EMAIL);
    expect.soft(mail.From, 'sent from the company\'s name at POSTMARK_SENDER_EMAIL (child lock nh-403.1)').toBe('"Mokoena Holdings" <sender@obsydian-test.example>');
    expect.soft(mail.Subject, 'W-390.1').toBe('Mokoena Holdings: set your password');
    for (const part of ['TextBody', 'HtmlBody'] as const) {
      const t = String(mail[part]).replace(/&amp;/g, '&');
      expect.soft(t, `${part}: W-390.2 heading`).toContain('Get ready to set up Mokoena Holdings');
      expect.soft(t, `${part}: W-390.3 first line`).toContain('Hi John. You are the Administrator of Mokoena Holdings. Set your password to get started.');
      expect.soft(t, `${part}: W-390.4 button words`).toContain('Set your password');
      expect.soft(t, `${part}: W-390.4 footer with the date 7 days on`).toMatch(/The link works once and expires on 21 Dec 2026\./);
      expect.soft(t, `${part}: no Naleko and no Powered by`).not.toMatch(/naleko|powered by/i);
      expect.soft(t, `${part}: the link has the shape <APP_URL>/set-password#token=<43 characters>`).toMatch(new RegExp(`${APP_URL.replace(/\./g, '\\.')}/set-password#token=[A-Za-z0-9_-]{43}`));
    }
    expect.soft(mail.Subject, 'no Naleko in the subject').not.toMatch(/naleko/i);
    expect.soft(JSON.stringify([c.logs, test.logs]), 'the recipient is never logged').not.toMatch(new RegExp(`${ADMIN_EMAIL}|${TEST_MAILBOX}`));
    // ADMIN mode: the Administrator, and not the test address.
    const live = fn({ action: 'send', tenantId: id }, { world: after(c), env: { COMPANY_ADMIN_EMAIL_MODE: 'ADMIN' } });
    expect.soft([live.mail[0]?.To, JSON.stringify(live.mail[0] ?? {}).includes(TEST_MAILBOX)], 'ADMIN mode: to the Administrator only').toEqual([ADMIN_EMAIL, false]);
    expect.soft(live.response?.sentTo ?? live.response?.mode, 'the answer tells which mode it was').toBeTruthy();
    expect.soft(live.response?.mode, 'the answer names the mode').toBe('ADMIN');
    expect.soft([JSON.stringify(test.response), JSON.stringify(live.response)].join(' '), 'neither answer holds an address (sentTo is a word)').not.toMatch(/@/);
    expect.soft(test.response?.mode, 'test mode is named too').toBe('TEST_ADDRESS');
    // The function refuses to start with a wrong mode or a test address that is not on the blackhole domain: nothing runs.
    for (const [label, env, unset] of [
      ['a mode that is neither', { COMPANY_ADMIN_EMAIL_MODE: 'LIVE' }, []], ['no mode', {}, ['COMPANY_ADMIN_EMAIL_MODE']], ['a test address that is a real address', { COMPANY_ADMIN_TEST_EMAIL: 'someone@gmail.com' }, []], ['no test address', {}, ['COMPANY_ADMIN_TEST_EMAIL']],
    ] as const) {
      const r = fn({ action: 'create', ...NEW_COMPANY }, { world: w0, env: env as Record<string, string>, unset: unset as unknown as string[] });
      expect.soft([r.response === undefined, !!r.error], `${label}: it does not start`).toEqual([true, true]);
      expect.soft([cognitoOps(r), noWrites(r), POSTS(r)], `${label}: nothing is made, written or sent`).toEqual([[], [], 0]);
    }
  });

  test('AC-A14 Settings: the mode is TEST_ADDRESS and the dev link is off in Terraform\'s defaults (the dev file may turn the link on, never the mode); the test address is blackhole; LEGACY_TENANT_ID is not on the function; its time limit is 60 seconds; its package is installable', () => {
    once(); T();
    const files = tfFiles();
    const fnBlock = blocks(files, 'resource').find((b) => b.labels[0] === 'aws_lambda_function' && /function_name\s*=\s*"createCompany"/.test(b.body))!;
    expect(fnBlock, 'a function named createCompany').toBeTruthy();
    const envOf = (body: string): Map<string, string> => {
      const at = body.search(/variables\s*=\s*\{/);
      const m = new Map<string, string>();
      if (at < 0) return m;
      let depth = 0; let i = body.indexOf('{', at);
      const start = i;
      for (; i < body.length; i++) { if (body[i] === '{') depth++; else if (body[i] === '}' && --depth === 0) break; }
      for (const line of body.slice(start + 1, i).split('\n')) { const x = /^\s*([A-Z0-9_]+)\s*=\s*(.+?)\s*$/.exec(line); if (x) m.set(x[1]!, x[2]!); }
      return m;
    };
    const env = envOf(fnBlock.body);
    const defaults = new Map<string, string>();
    for (const v of blocks(files, 'variable')) { const d = /default\s*=\s*(.+)/.exec(v.body)?.[1]?.trim(); if (d !== undefined) defaults.set(v.labels[0]!, d.replace(/^"|"$/g, '')); }
    const resolve = (expr: string): string => {
      const e = expr.trim();
      const v = /^var\.(\w+)$/.exec(e)?.[1];
      if (v) return defaults.get(v) ?? '(no default)';
      const t = /^var\.(\w+)\s*\?\s*"true"\s*:\s*"false"$/.exec(e)?.[1];
      if (t) return defaults.get(t) === 'true' ? 'true' : 'false';
      return e.replace(/^"|"$/g, '');
    };
    expect.soft(resolve(env.get('COMPANY_ADMIN_EMAIL_MODE') ?? '(unset)'), 'the mode is TEST_ADDRESS by default').toBe('TEST_ADDRESS');
    expect.soft(resolve(env.get('COMPANY_ADMIN_TEST_LINK') ?? '(unset)'), 'the dev link is off by default').toBe('false');
    expect.soft(env.get('COMPANY_ADMIN_TEST_LINK') ?? '', 'and is never a literal "true" in the function').not.toMatch(/^"true"$/);
    expect.soft(resolve(env.get('COMPANY_ADMIN_TEST_EMAIL') ?? '(unset)'), 'the test address is on the blackhole domain').toMatch(/@blackhole\.postmarkapp\.com$/);
    for (const k of ['TENANTS_TABLE', 'COGNITO_POOL_ID', 'APP_URL', 'INVITES_TABLE', 'POSTMARK_API_TOKEN', 'POSTMARK_SENDER_EMAIL']) expect.soft(env.has(k), `${k} is set`).toBe(true);
    expect.soft(env.has('LEGACY_TENANT_ID'), 'no LEGACY_TENANT_ID on this function').toBe(false);
    expect.soft(/timeout\s*=\s*60\b/.test(fnBlock.body), 'the time limit is 60 seconds').toBe(true);
    // Every environment file: the mode is never ADMIN, and the dev link is only ever turned on in the dev file.
    const envDir = join(REPO, 'infra', 'env');
    for (const f of readdirSync(envDir).filter((n) => n.endsWith('.tfvars'))) {
      const t = stripComments(readFileSync(join(envDir, f), 'utf8'));
      expect.soft(/company_admin_email_mode\s*=\s*"ADMIN"/.test(t), `${f}: the mode is not ADMIN`).toBe(false);
      if (f !== 'dev.tfvars') expect.soft(/company_admin_test_link\s*=\s*true/.test(t), `${f}: the dev link is not on`).toBe(false);
    }
    // The settings check passes, and the package can be installed on its own (postmark needs its lock file).
    const chk = (() => { try { return { status: 0, out: execFileSync('python3', [join(REPO, 'scripts', 'ci', 'check-lambda-settings.py')], { cwd: REPO, encoding: 'utf8', stdio: 'pipe' }) }; } catch (e) { const x = e as { status?: number; stdout?: string; stderr?: string }; return { status: x.status ?? 1, out: `${x.stdout ?? ''}${x.stderr ?? ''}` }; } })();
    expect.soft(chk.status, `scripts/ci/check-lambda-settings.py passes:\n${chk.out.slice(-800)}`).toBe(0);
    const pkg = JSON.parse(readFileSync(join(REPO, 'lambda', 'createCompany', 'package.json'), 'utf8'));
    expect.soft(Object.keys(pkg.dependencies ?? {}), 'its package lists postmark').toContain('postmark');
    expect.soft(existsSync(join(REPO, 'lambda', 'createCompany', 'package-lock.json')), 'and has a package-lock.json (the build runs npm ci only then)').toBe(true);
    const sp = JSON.parse(readFileSync(join(REPO, 'scripts', 'package.json'), 'utf8'));
    expect.soft(Object.keys(sp.dependencies ?? {}), 'the scripts package lists the Lambda client the guided script uses').toContain('@aws-sdk/client-lambda');
    expect.soft(readFileSync(join(REPO, 'scripts', 'package-lock.json'), 'utf8'), 'and its lock file holds it').toContain('node_modules/@aws-sdk/client-lambda');
  });

  test('AC-A15 The guided script: no --apply writes nothing; anything but yes stops; prod needs the typed word; with yes it creates, switches the modules on, then sends the link last; no result line holds an address, a link or a password; in test mode it never says the person was emailed', () => {
    once(); T(8);
    const stopped = (s: ReturnType<typeof script>, what: string, w: World) => {
      expect.soft(s.invokes.filter((c) => c.payload?.action === 'create' || c.payload?.action === 'send'), `${what}: the function is not asked to create or send`).toEqual([]);
      expect.soft(sameTables(s.world, w) && sameUsers(s.world, w), `${what}: nothing written`).toBe(true);
      expect.soft(s.calls.filter((c) => c.service === 'postmark'), `${what}: no email`).toEqual([]);
    };
    const w0 = world();
    // No --apply: the plan, nothing written.
    const dry = script(['--env', 'dev'], ANSWERS({ go: 'yes' }), { world: w0 });
    expect(dry.code, `a dry run ends cleanly (${dry.out.slice(-400)})`).toBe(0);
    expect(dry.stdout, 'it shows what it will do').toMatch(/This will:[\s\S]*Mokoena Logistics[\s\S]*John Doe[\s\S]*works once, 7 days/);
    stopped(dry, 'no --apply', w0);
    // An answer other than yes stops it.
    for (const go of ['no', '', 'y', 'YES please', 'maybe']) {
      const s = script(['--env', 'dev', '--apply'], ANSWERS({ go }), { world: w0 });
      expect.soft(s.stdout, `"${go}": it asked "Go ahead? (yes/no)"`).toContain('Go ahead? (yes/no)');
      stopped(s, `the answer "${go}"`, w0);
    }
    // prod needs the typed word, asked after yes. The fake company list of prod is the same shape.
    const prodWorld = world();
    prodWorld.tables['naleko-people-prod-tenants'] = prodWorld.tables[TENANTS]!;
    const prodEnv = { TENANTS_TABLE: 'naleko-people-prod-tenants' };
    // nh-390.1 (NH-405): the script now checks the AWS account against --env first, so the prod runs sign in as the prod account.
    const prodSignIn = { sts: { Account: '937137806477', Arn: 'arn:aws:sts::937137806477:assumed-role/nh390-operator/nh390-prod-test' } };
    const noWord = script(['--env', 'prod', '--apply'], ANSWERS({ go: 'yes', confirm: 'dev' }), { world: prodWorld, env: prodEnv, extra: prodSignIn });
    stopped(noWord, 'prod without the typed word', prodWorld);
    expect.soft(noWord.stdout, 'prod without the typed word: the word was asked').toContain('Type prod to confirm:');
    const noAsk = script(['--env', 'prod', '--apply'], ANSWERS({ go: 'yes' }), { world: prodWorld, env: prodEnv, extra: prodSignIn });
    stopped(noAsk, 'prod with no word typed at all', prodWorld);
    const prodOk = script(['--env', 'prod', '--apply'], ANSWERS({ go: 'yes', confirm: 'prod' }), { world: prodWorld, env: prodEnv, extra: prodSignIn });
    expect.soft(prodOk.invokes.some((c) => c.payload?.action === 'create'), `prod with the typed word goes ahead (${prodOk.out.slice(-300)})`).toBe(true);
    // The full run on dev.
    const full = script(['--env', 'dev', '--apply'], ANSWERS(), { world: w0 });
    expect(full.code, `the full run ends 0 (${full.out.slice(-600)})`).toBe(0);
    const actions = full.invokes.map((c) => c.payload?.action);
    expect(actions, 'the function is asked to create, then to send, and nothing else').toEqual(['create', 'send']);
    expect.soft(full.invokes.every((c) => c.fn === 'createCompany'), 'the function is createCompany').toBe(true);
    const newCard = rows(full.world, TENANTS).find((r) => r['sk'] === 'PROFILE' && r['name'] === 'Mokoena Logistics')!;
    expect(newCard, 'the company was made').toBeTruthy();
    expect.soft((newCard['modules'] as string[]).slice().sort(), 'the chosen modules were switched on').toEqual(['onboarding', 'recruitment']);
    expect.soft(rows(full.world, TENANTS).filter((r) => String(r['sk']).startsWith('MODULES#') && r['pk'] === newCard['pk']), 'one audit row for the modules').toHaveLength(1);
    expect.soft(rows(full.world, TENANTS).filter((r) => r['pk'] === newCard['pk'] && r['sk'] === 'DEPARTMENTS'), 'one department list').toHaveLength(1);
    const seq = full.calls.filter((c) => (c.service === 'lambda') || (c.service === 'dynamodb' && c.op === 'TransactWriteItems') || c.service === 'postmark').map((c) => (c.service === 'lambda' ? `lambda:${c.payload?.action}` : c.service === 'postmark' ? 'postmark' : 'transaction'));
    expect.soft(seq.slice(0, 2), 'create, then its transaction').toEqual(['lambda:create', 'transaction']);
    expect.soft(seq.slice(-2), 'the send and the email come last').toEqual(['lambda:send', 'postmark']);
    expect.soft(seq.slice(2, -2).every((x) => x === 'transaction') && seq.filter((x) => x === 'lambda:create').length === 1, 'between them only the modules writes (the existing set-modules library)').toBe(true);
    expect.soft(full.calls.filter((c) => c.service === 'postmark').map((c) => c.message.To), 'the email went to the test address').toEqual([TEST_MAILBOX]);
    // What it says: after the question, no address, no link, no password; test mode says the link went to the test address only.
    const after_ = full.stdout.slice(full.stdout.indexOf('Go ahead? (yes/no)') + 18);
    expect.soft(after_, 'no address in the result lines').not.toContain(ADMIN_EMAIL);
    expect.soft(full.out, 'no link, no token, no password, no Postmark token anywhere in the output').not.toMatch(/set-password|#token=|[A-Za-z0-9_-]{43}|Blue-kettle|nh390-fake-token/);
    expect.soft(after_, 'it says Done').toMatch(/Done\./);
    expect.soft(after_, 'in test mode it does not say the Administrator was emailed').not.toMatch(/email sent|emailed|we have sent/i);
    expect.soft(after_, 'it says the link went to the test address only').toMatch(/test address only/i);
    expect.soft(after_, 'and that nothing was sent to the person').toMatch(/nothing was sent to/i);
    // The dev setting puts the link in the function's answer for the operator run; the script still prints no link, no token.
    const withLink = script(['--env', 'dev', '--apply'], ANSWERS(), { world: world(), env: { COMPANY_ADMIN_TEST_LINK: 'true' } });
    expect.soft(withLink.code, `a run against a function that carries the link ends 0 (${withLink.out.slice(-300)})`).toBe(0);
    expect.soft(withLink.out, 'the script prints no link, no token, even when the function answers one').not.toMatch(/set-password|#token=|[A-Za-z0-9_-]{43}/);
    // ADMIN mode says "Email sent."
    const live = script(['--env', 'dev', '--apply'], ANSWERS(), { world: world(), env: { COMPANY_ADMIN_EMAIL_MODE: 'ADMIN' } });
    expect.soft(live.stdout, 'ADMIN mode: "Email sent."').toMatch(/Done\. Created .*Email sent\./);
    // A second --apply with the same address creates nothing.
    const second = script(['--env', 'dev', '--apply'], ANSWERS(), { world: full.world });
    expect.soft(rows(second.world, TENANTS).filter((r) => r['sk'] === 'PROFILE'), 'a second apply makes no second company').toHaveLength(3);
    expect.soft(second.calls.filter((c) => c.service === 'postmark'), 'and sends no second email').toEqual([]);
    expect.soft(second.out, 'and never says Done').not.toMatch(/Done\./);
    // Modules fail: the company stays with Employee Records only, no link is sent, and it says which command finishes it.
    const mods = script(['--env', 'dev', '--apply'], ANSWERS(), { world: world(), fail: { service: 'dynamodb', ops: ['TransactWriteItems'], nth: 2, name: 'InternalServerError', message: 'x' } });
    expect.soft(mods.invokes.map((c) => c.payload?.action), 'a modules failure: no send').toEqual(['create']);
    expect.soft(mods.calls.filter((c) => c.service === 'postmark'), 'a modules failure: no email').toEqual([]);
    expect.soft(mods.code, 'a modules failure: a failing exit').not.toBe(0);
    expect.soft(mods.out, 'a modules failure: it says which command finishes it').toMatch(/set-modules\.mjs/);
    expect.soft(mods.out, 'a modules failure: it does not say Done').not.toMatch(/Done\./);
    expect.soft(rows(mods.world, TENANTS).find((r) => r['sk'] === 'PROFILE' && r['name'] === 'Mokoena Logistics')?.['modules'], 'a modules failure: the company stays with no modules').toBeUndefined();
    // Nothing to ask the function when the typed answers are wrong.
    const badCountry = script(['--env', 'dev', '--apply'], ANSWERS({ country: 'Narnia' }), { world: w0 });
    expect.soft([badCountry.code !== 0, badCountry.invokes.length], 'an unknown country is refused before anything is asked of the function').toEqual([true, 0]);
    const badEnv = script(['--env', 'staging', '--apply'], ANSWERS(), { world: w0 });
    expect.soft([badEnv.code !== 0, badEnv.invokes.length], 'an unknown environment is refused').toEqual([true, 0]);
    // The function is not there (prod before its apply): it says so and writes nothing.
    const missing = script(['--env', 'dev', '--apply'], ANSWERS(), { world: w0, extra: { lambdaFail: 'missing' } });
    expect.soft(missing.out, 'a function that is not found: it says so').toMatch(/not found/i);
    expect.soft([missing.code !== 0, sameTables(missing.world, w0)], 'and writes nothing').toEqual([true, true]);
    // A call that does not answer: "unknown result", never success.
    const timeout = script(['--env', 'dev', '--apply'], ANSWERS(), { world: w0, extra: { lambdaFail: 'timeout' } });
    expect.soft(timeout.out, 'a time-out is reported as an unknown result').toMatch(/unknown result/i);
    expect.soft(timeout.code, 'a time-out ends non-zero').not.toBe(0);
    expect.soft(timeout.out, 'a time-out never says Done').not.toMatch(/Done\./);
    expect.soft(timeout.out, 'and points at --check or --cleanup').toMatch(/--check|--cleanup/);
    const fnError = script(['--env', 'dev', '--apply'], ANSWERS(), { world: w0, extra: { lambdaFail: 'function-error' } });
    expect.soft([fnError.code !== 0, /unknown result/i.test(fnError.out), /Done\./.test(fnError.out)], 'a function error is an unknown result too').toEqual([true, true, false]);
  });

  test('AC-A15 (resend and check) --resend sends a new link to the same Administrator and refuses one who has set a password; --check reports what is missing and exits 1; both read the company id from --tenant only', () => {
    once(); T(6);
    const m = made();
    const w = after(m.s);
    const resend = script(['--env', 'dev', '--resend', '--tenant', m.tenantId, '--apply'], '', { world: w });
    expect(resend.code, `a resend ends 0 (${resend.out.slice(-400)})`).toBe(0);
    expect.soft(resend.invokes.map((c) => c.payload?.action), 'it asks the function to send').toEqual(['send']);
    expect.soft(resend.calls.filter((c) => c.service === 'postmark'), 'one email').toHaveLength(1);
    expect.soft(rows(resend.world, INVITES).filter((r) => r['kind'] === 'company-admin' && !r['replaced_at']), 'one live link, the earlier one replaced').toHaveLength(1);
    expect.soft(resend.out, 'no address, link or token in the output').not.toMatch(new RegExp(`${ADMIN_EMAIL}|set-password|[A-Za-z0-9_-]{43}`));
    expect.soft(resend.out, 'in test mode it says the link went to the test address only').toMatch(/test address only/i);
    const dry = script(['--env', 'dev', '--resend', '--tenant', m.tenantId], '', { world: w });
    expect.soft([dry.invokes.length, dry.calls.filter((c) => c.service === 'postmark').length], 'without --apply a resend sends nothing').toEqual([0, 0]);
    const set = redeem(m.token, STRONG, { world: w });
    const confirmed = script(['--env', 'dev', '--resend', '--tenant', m.tenantId, '--apply'], '', { world: after(set) });
    expect.soft([confirmed.code !== 0, confirmed.calls.filter((c) => c.service === 'postmark').length], 'a person who already set a password: refused, no email').toEqual([true, 0]);
    expect.soft(confirmed.out, 'it says why').toMatch(/already set a password/i);
    // The company id is read from --tenant only: a setting in the environment is not a stand-in for it.
    for (const mode of ['--resend', '--check']) {
      const fromEnv = script(['--env', 'dev', mode, ...(mode === '--resend' ? ['--apply'] : [])], '', { world: w, env: { TENANT: m.tenantId, TENANT_ID: m.tenantId, COMPANY_ID: m.tenantId } });
      expect.soft([fromEnv.code !== 0, fromEnv.invokes.length], `${mode} with no --tenant is refused before the function is asked, whatever the environment says`).toEqual([true, 0]);
    }
    const bad = script(['--env', 'dev', '--resend', '--tenant', 'not-an-id', '--apply'], '', { world: w });
    expect.soft([bad.code !== 0, bad.invokes.length], 'a tenant that is not an id: refused before the function is asked').toEqual([true, 0]);
    // --check: read only.
    const ok = script(['--env', 'dev', '--check', '--tenant', m.tenantId], '', { world: w });
    expect.soft(ok.code, `a whole company: exit 0 (${ok.out.slice(-300)})`).toBe(0);
    expect.soft(ok.calls.filter((c) => c.service === 'dynamodb' && /Put|Update|Delete|Write/.test(c.op ?? '')), 'check writes nothing').toEqual([]);
    expect.soft(ok.out, 'check prints no address or link').not.toMatch(new RegExp(`${ADMIN_EMAIL}|set-password`));
    const noMember = structuredClone(w);
    noMember.tables[TENANTS] = noMember.tables[TENANTS]!.filter((r) => r['pk']!.S !== `USER#${m.sub}`);
    const missing = script(['--env', 'dev', '--check', '--tenant', m.tenantId], '', { world: noMember });
    expect.soft(missing.code, 'a missing Member row: exit 1').toBe(1);
    expect.soft(missing.out, 'and it names the missing part').toMatch(/member/i);
    for (const [label, pick] of [['the history line', (r: any) => String(r['sk']?.S).startsWith('HISTORY#')], ['the departments', (r: any) => r['sk']?.S === 'DEPARTMENTS'], ['the card', (r: any) => r['sk']?.S === 'PROFILE' && r['tenant_id']?.S === m.tenantId]] as const) {
      const lost = structuredClone(w);
      lost.tables[TENANTS] = lost.tables[TENANTS]!.filter((r) => !(r['pk']!.S === `TENANT#${m.tenantId}` && pick(r)));
      expect.soft(script(['--env', 'dev', '--check', '--tenant', m.tenantId], '', { world: lost }).code, `${label} missing: exit 1`).toBe(1);
    }
    const noUser = structuredClone(w);
    noUser.cognito.users = noUser.cognito.users.filter((u) => u.username !== ADMIN_EMAIL);
    expect.soft(script(['--env', 'dev', '--check', '--tenant', m.tenantId], '', { world: noUser }).code, 'the sign-in missing: exit 1').toBe(1);
  });

  test('AC-A15b Cleanup: a stuck sign-in (no Member row, waiting for its password, only admin and hr_staff, older than 15 minutes) is deleted, and only that one; every other case is refused untouched', () => {
    once(); T(6);
    const w = world();
    const mk = (email: string, over: Record<string, unknown> = {}) => ({ username: email, sub: `sub-${email.split('@')[0]}`, attributes: { email, given_name: 'S', family_name: 'T' }, groups: ['admin', 'hr_staff'], status: 'FORCE_CHANGE_PASSWORD', created: '2026-12-14T07:00:00.000Z', ...over });
    const stuck = mk('stuck@cleanup-test.example');
    w.cognito.users.push(stuck as any, mk('also.stuck@cleanup-test.example') as any, mk('has.row@cleanup-test.example') as any, mk('confirmed@cleanup-test.example', { status: 'CONFIRMED', password: 'x' }) as any,
      mk('disabled@cleanup-test.example', { enabled: false }) as any, mk('emp@cleanup-test.example', { groups: ['employee'] }) as any, mk('three@cleanup-test.example', { groups: ['admin', 'hr_staff', 'employee'] }) as any,
      mk('tick@cleanup-test.example', { groups: ['admin', 'hr_staff', 'perm-recruitment'] }) as any, mk('young@cleanup-test.example', { created: '2026-12-14T07:50:00.000Z' }) as any);
    w.tables[TENANTS]!.push({ pk: { S: 'USER#sub-has.row' }, sk: { S: `TENANT#${A}` }, tenant_id: { S: A } });
    const ok = fn({ action: 'cleanup', email: 'stuck@cleanup-test.example' }, { world: w });
    expect(ok.response?.ok, `a stuck sign-in is cleaned up (${asText(ok)})`).toBe(true);
    const gone = cognitoOps(ok).filter((o) => o === 'AdminDeleteUser');
    expect.soft(gone, 'one delete').toHaveLength(1);
    expect.soft(JSON.stringify(ok.calls.find((c) => c.op === 'AdminDeleteUser')?.input), 'of that sign-in\'s id').toContain('sub-stuck');
    expect.soft(ok.cognito.users.map((u) => u.username), 'only that one is gone').toEqual(w.cognito.users.map((u) => u.username).filter((u) => u !== 'stuck@cleanup-test.example'));
    expect.soft(noWrites(ok), 'and no table row is written or deleted').toEqual([]);
    for (const email of ['has.row@cleanup-test.example', 'confirmed@cleanup-test.example', 'disabled@cleanup-test.example', 'emp@cleanup-test.example', 'three@cleanup-test.example', 'tick@cleanup-test.example', 'young@cleanup-test.example', 'john.smith@company-a.example', 'thandi.hr@company-a.example', 'nobody@cleanup-test.example']) {
      const r = fn({ action: 'cleanup', email }, { world: w });
      expect.soft(r.response?.ok, `${email}: refused`).toBe(false);
      expect.soft(String(r.response?.message ?? ''), `${email}: with a plain reason`).not.toBe('');
      expect.soft([cognitoOps(r).filter((o) => o === 'AdminDeleteUser'), sameUsers(after(r), w), sameTables(after(r), w)], `${email}: nothing deleted or changed`).toEqual([[], true, true]);
    }
    // The other actions never delete: a placed or confirmed person is refused by send, too.
    const m = made();
    const set = redeem(m.token, STRONG, { world: after(m.s) });
    const send = fn({ action: 'send', tenantId: m.tenantId }, { world: after(set) });
    expect.soft([send.response?.ok, POSTS(send), cognitoOps(send).filter((o) => o === 'AdminDeleteUser')], 'a send for a confirmed Administrator: refused, no email, no delete').toEqual([false, 0, []]);
    const clean = fn({ action: 'cleanup', email: ADMIN_EMAIL }, { world: after(set) });
    expect.soft([clean.response?.ok, cognitoOps(clean).filter((o) => o === 'AdminDeleteUser')], 'cleanup of a confirmed first Administrator: refused').toEqual([false, []]);
    const placed = made();
    const old = after(placed.s);
    userOf(old, ADMIN_EMAIL)!.created = '2026-12-14T06:00:00.000Z';
    const placedClean = fn({ action: 'cleanup', email: ADMIN_EMAIL }, { world: old });
    expect.soft([placedClean.response?.ok, cognitoOps(placedClean).filter((o) => o === 'AdminDeleteUser')], 'cleanup of a made company\'s Administrator (it has a Member row): refused').toEqual([false, []]);
  });

  test('AC-A16 Phone and page: the set-password page for a first-Administrator link shows its heading, the address, the password field and the button, none under the top bar; the expired page shows W-390.5; employee pages keep today\'s words', async ({ page }) => {
    const KIT_EXPIRED = 'Links work once and for 7 days. If yours has expired, ask the person who set up your company for a new one.';
    const answer = (body: unknown) => async (route: any) => {
      const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'POST, OPTIONS' };
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
      return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    };
    const open = async (p: Page, body: unknown): Promise<void> => {
      await p.unroute(/\/v1\/invites\/lookup$/).catch(() => undefined);
      await p.route(/\/v1\/invites\/lookup$/, answer(body));
      await p.goto('about:blank');
      await p.goto(`/set-password#token=${tokenOf('page')}`);
    };
    const onScreen = async (p: Page, what: string, parts: ReturnType<Page['locator']>[]): Promise<void> => {
      const viewport = p.viewportSize()!;
      for (const part of parts) {
        await expect(part, `${what}: visible`).toBeVisible();
        // Sideways, in the page's own coordinates and BEFORE anything is scrolled (scrolling a part into view must not bring back a part that sits off to the side).
        const at = await part.evaluate((el) => { const r = el.getBoundingClientRect(); return { left: r.left + window.scrollX, right: r.right + window.scrollX, top: r.top + window.scrollY }; });
        expect.soft([at.left >= 0, at.right <= viewport.width, at.top >= 0], `${what}: inside the screen`).toEqual([true, true, true]);
        await part.scrollIntoViewIfNeeded();
        const onTop = await part.evaluate((el) => { const r = el.getBoundingClientRect(); const hit = document.elementFromPoint(r.x + r.width / 2, r.y + Math.min(r.height / 2, 8)); return !!hit && (el === hit || el.contains(hit) || hit.contains(el)); });
        expect.soft(onTop, `${what}: nothing sits on top of it (not under a top bar)`).toBe(true);
      }
      const scroll = await p.evaluate(() => ({ doc: document.documentElement.scrollWidth, win: window.innerWidth }));
      expect.soft(scroll.doc, `${what}: no sideways scroll`).toBeLessThanOrEqual(scroll.win);
    };
    await open(page, { status: 'ok', kind: 'company-admin', company: 'Mokoena Logistics', firstName: 'John', email: ADMIN_EMAIL });
    const heading = page.getByRole('heading', { name: 'Set your password', exact: true });
    await expect(heading).toBeVisible();
    await onScreen(page, 'the form', [heading, page.getByLabel('Email', { exact: true }), page.getByLabel('New password', { exact: true }), page.getByRole('button', { name: 'Set password and continue', exact: true })]);
    await expect.soft(page.getByLabel('Email', { exact: true }), 'the address is shown').toHaveValue(ADMIN_EMAIL);
    await expect.soft(page.getByText('Mokoena Logistics').first(), 'the company\'s name is shown').toBeVisible();
    for (const status of ['expired', 'used']) {
      await open(page, { status, kind: 'company-admin', company: 'Mokoena Logistics' });
      const expired = page.getByRole('heading', { name: 'This link has expired', exact: true });
      await expect(expired).toBeVisible();
      await onScreen(page, `the ${status} page`, [expired, page.getByText(KIT_EXPIRED, { exact: true })]);
      await expect.soft(page.getByText(/at Mokoena Logistics can send you a new one|HR at your new company/), `the ${status} page names no HR partner`).toHaveCount(0);
    }
    // Employee links keep today's words (AC-A17).
    await open(page, { status: 'expired', company: 'Mokoena Logistics', hrPartnerName: 'Thandeka Dlamini' });
    await expect.soft(page.getByText('Links work once and for 7 days. Thandeka Dlamini at Mokoena Logistics can send you a new one.', { exact: true })).toBeVisible();
    await open(page, { status: 'expired' });
    await expect.soft(page.getByText('Links work once and for 7 days. HR at your new company can send you a new one.', { exact: true })).toBeVisible();
  });

  test('AC-A17 Unchanged: an employee link looks up and redeems as before (company name from the card, HR partner, start date; no kind); createEmployee and resendInvite are not edited by this step', () => {
    once(); T();
    const l = lookup(tokenOf('empLink'), { world: world() });
    expect(l.body, 'an employee link\'s answer, as it was').toEqual({ status: 'ok', company: CARD.A, firstName: 'John', email: 'john.smith@company-a.example', startDate: '2099-02-01', hrPartnerName: 'Thandi Hr' });
    const base = baseCommit();
    if (landedAt(base, 'nh-390.spec.ts')) return;
    const git = (...a: string[]) => execFileSync('git', a, { cwd: REPO, encoding: 'utf8', stdio: 'pipe' });
    expect.soft(git('diff', '--name-only', base, '--', 'lambda/createEmployee/', 'lambda/resendInvite/', 'lambda/adminCreateUser/', 'lambda/shared/invite-email.mjs', 'lambda/shared/hr-group.mjs', 'lambda/adminOfferApprovers/').trim(), 'these are not edited by this step').toBe('');
  });
});

/** True when the base already holds this acceptance file (the step it belongs to has merged). */
function landedAt(base: string, file: string): boolean {
  try { execFileSync('git', ['cat-file', '-e', `${base}:pepla-web/e2e/acceptance/${file}`], { cwd: REPO, stdio: 'pipe' }); return true; } catch { return false; }
}
function baseCommit(): string {
  const git = (...a: string[]) => execFileSync('git', a, { cwd: REPO, encoding: 'utf8', stdio: 'pipe' }).trim();
  for (const ref of ['origin/develop', 'develop']) { try { return git('merge-base', 'HEAD', ref); } catch { /* next */ } }
  if (process.env['GITHUB_ACTIONS'] === 'true') {
    try { git('rev-parse', '--verify', '-q', 'HEAD^1'); } catch { git('fetch', '--no-tags', '--quiet', '--depth=2', 'origin', process.env['GITHUB_SHA'] ?? git('rev-parse', 'HEAD')); }
    try { return git('rev-parse', 'HEAD^1'); } catch { /* none */ }
  }
  throw new Error('develop is not known (git merge-base HEAD origin/develop): no base');
}
void mkdtempSync; void rmSync; void tmpdir; void plain; void FILE;
