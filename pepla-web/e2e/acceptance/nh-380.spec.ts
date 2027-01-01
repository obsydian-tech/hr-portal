import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { load as yamlLoad } from 'js-yaml';
import { attributes, stripComments } from './support/infra-harness';
import { ON_DEV, expect, test } from './support/fixtures';
import { devEnv } from './support/ten-02/dev';
import { pinsMessage, runPinsCheck } from './support/nh-413/pins-check';
import { A as SEED_A, B as SEED_B, clone, subOf, type Row as SeedRow } from './support/nh-389/world';
import {
  A, A_WORDS, B, BOSS, B_WORDS, DIR, FAILED, FORBIDDEN, HANDLER, M1, M1B, M2, MB, MGR_KEY, NOT_MANAGER, NO_RECORD, PERSON_KEYS, PRIVATE, PROJECTION, REPO, SUB, TEAM_A, TEAM_B, TOP_KEYS,
  av, call, keyStrings, logsNamed, person, pid, projected, resolved, runSeed, valuesOf, world, type Row, type Run, type SeedOut, type Who,
} from './support/nh-380/world';
import { EXPECTED, TEAM, blocksOf, functionsNamed, isNh380Policy, isNh380Resource, logGroupNames, read, roleLabelByName, settingNames, squashed, teamRoutes } from './support/nh-380/terraform';
import { policyLines } from './support/rec-04/iam';

/**
 * NH-380 (ER-16) step A, lock nh-380: a manager reads their own direct team on the server, GET /v1/me/team (getMyTeam). Spec:
 * onboarding-cards/specs/NH-380.md (spec check round 2 passed), step A, AC-1 to AC-9. Contract the tests pin beyond the spec's words:
 * cards/nh-380.md. Red: the extra Opus security review runs before merge.
 *
 * AC-1 to AC-8 run the real handler in a fresh Node process against support/nh-380/fake-aws (nh-372's stand-ins plus the by_manager index,
 * which answers only what infra/core-people.tf projects into it, and a refusal of consistent reads on an index), or read the store,
 * Terraform, OpenAPI, the seed and files. They run once, at 1280, with no browser. AC-9 is the one dev test (@pepla-dev): what the stand-ins
 * cannot prove (the real index, the real role, the real sign-in, a manager in each of two companies). The page is step B (nh-380-page).
 * Nothing here calls Bedrock or any paid AI. Every person, address and number is invented.
 */
const once = (t: import('@playwright/test').TestInfo) => test.skip(t.project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at one width, before merge: it runs a handler or reads files.');
const asJson = (r: Run) => `${r.status} ${r.raw.slice(0, 300)} ${r.error ? JSON.stringify(r.error).slice(0, 600) : ''}`;
const keys = (o: unknown) => Object.keys((o ?? {}) as object).sort();
const WRITE_OR_OTHER = (r: Run) => r.other.length + r.writes.length + r.kms.length + r.events.length;
const named = (r: Run) => ((r.body?.people ?? []) as any[]).map((p) => `${p.first_name} ${p.last_name}`);
const titled = (r: Run) => ((r.body?.people ?? []) as any[]).map((p) => `${p.first_name} ${p.last_name}|${p.job_title}`);
const WANT = ['Anele Dlamini|Delivery Driver', 'Sipho Khumalo|null', 'Thandiwe Mokoena|Senior Sales Consultant', 'Thandiwe Mokoena|Baker', 'Zodwa Zulu|Cashier'];
const leaks = (text: string, words: string[]) => words.filter((w) => text.includes(w));
/** Words that may never reach a log line of the Lambda: names, emails, sub-ins and every private value of the stand-in. */
const NOT_IN_LOGS = [...A_WORDS, ...B_WORDS.filter((w) => !/^0193b3c0/.test(w)), 'Mpho', 'Mahlangu', 'Mkhize', 'Bhekisisa', 'mpho.mahlangu', 'mary.mkhize', 'Twin-Planted', ...Object.values(SUB), ...Object.values(PRIVATE)];
const idsOf = (rs: Run[]) => rs.map((r) => r.status);
/** M1's own PROFILE with the sign-in taken off. */
const unlink = (rows: Row[]): Row[] => rows.map((r) => (r['pk']?.S === `TENANT#${A}#PERSON#${M1.id}` && r['sk']?.S === 'PROFILE' ? Object.fromEntries(Object.entries(r).filter(([k]) => k !== 'user_sub')) : r));
const crowd = (n: number, status: string, manager = M1, tag = 'cr'): Row[] => Array.from({ length: n }, (_x, i) => person({ id: pid(5000 + i, tag), tenant: A }, { first: `P${String(i).padStart(4, '0')}`, last: 'Crowd', status, manager, email: `p${i}@sunbirdbakery.example` }));

test.describe('NH-380 step A: the server (runs the handler once, at 1280)', () => {
  test('AC-1 Managers only: a manager ID token gets 200 (also when it holds employee, hr_staff or admin too, or ticks); an access token, an employee, HR, an Admin without Manager, a guest, no groups, a near name, a tick alone and the Agent API get 403 Forbidden with no DynamoDB, KMS or bus call; no company gets 403 and no call', async ({}, testInfo) => {
    once(testInfo);
    for (const who of ['m1', 'm1AndEmployee', 'm1AndHr', 'm1AndAdmin', 'm1WithTicks'] as const satisfies readonly Who[]) {
      const ok = call({ who });
      expect.soft([ok.status, ok.body?.found], `${who}: 200 and found (${asJson(ok)})`).toEqual([200, true]);
      expect.soft(named(ok), `${who}: reads the manager's own team`).toHaveLength(5);
    }
    for (const who of NOT_MANAGER) {
      const r = call({ who });
      expect.soft([r.status, r.body], `${who}: 403 Forbidden (${asJson(r)})`).toEqual([403, FORBIDDEN]);
      expect.soft([r.dynamo.length, r.kms.length, r.events.length], `${who}: no DynamoDB, KMS or bus call`).toEqual([0, 0, 0]);
      expect.soft(r.headers['cache-control'], `${who}: the refusal is no-store too`).toBe('no-store');
      expect.soft(leaks(r.raw, ['Dlamini', 'Mokoena', 'Zulu']), `${who}: no name in the refusal`).toEqual([]);
    }
    const noCompany = call({ who: 'noTenant' });
    expect.soft([noCompany.status, noCompany.body, noCompany.dynamo.length, noCompany.kms.length, noCompany.events.length], 'a manager with no company: 403 Forbidden and no call').toEqual([403, FORBIDDEN, 0, 0, 0]);
    expect.soft(noCompany.headers['cache-control'], 'no company: no-store').toBe('no-store');
    const noAuth = call({ authorizer: {} });
    expect.soft([noAuth.status, noAuth.body, noAuth.dynamo.length], 'no authorizer at all: 403 Forbidden, no call').toEqual([403, FORBIDDEN, 0]);
    const noEvent = call({ authorizer: undefined });
    expect.soft([noEvent.status, noEvent.dynamo.length], 'an event with no authorizer key: 403, no call').toEqual([403, 0]);
    const notACompany = call({ who: 'm1', authorizer: { jwt: { claims: { sub: SUB.m1, token_use: 'id', 'cognito:groups': '[manager]', tenant_id: 'not-a-company' } } } });
    expect.soft([notACompany.status, notACompany.dynamo.length], 'a company claim that is not a company id: 403, no call').toEqual([403, 0]);
  });

  test('AC-2 Your own team only: found by by_signin with the token\'s sub and company only, then by_manager with the key of the person found; a person, manager, company or sub in the query, a header, the path or the body changes nothing; another manager\'s reports, a report\'s reports and a person with the same email are never listed', async ({}, testInfo) => {
    once(testInfo);
    const plain = call({ who: 'm1' });
    expect(plain.status, asJson(plain)).toBe(200);
    expect.soft(titled(plain), 'M1 reads exactly M1\'s direct reports').toEqual(WANT);
    expect.soft(leaks(plain.raw, ['OfManagerTwo-Planted', 'Level-Planted', 'Mpho', 'Mkhize']), 'not M2\'s report, not a report\'s report, not M1 or M2 themselves').toEqual([]);
    expect(plain.signin.length, 'one by_signin Query').toBe(1);
    expect(plain.manager.length, 'one by_manager Query').toBe(1);
    const s = plain.signin[0]!.input;
    const cond = resolved(s.KeyConditionExpression, s.ExpressionAttributeNames);
    expect.soft(s.TableName, 'the people table').toBe('nh380-core-people-under-test');
    expect.soft(cond, 'by user_sub and tenant_id').toMatch(/user_sub\s*=\s*:\w+[\s\S]*tenant_id\s*=\s*:\w+|tenant_id\s*=\s*:\w+[\s\S]*user_sub\s*=\s*:\w+/);
    expect.soft(valuesOf(plain.signin[0]!), 'with the token\'s sub and company, nothing else').toEqual([SUB.m1, A].sort());
    expect.soft(s.Limit, 'Limit 2, so two linked people are seen').toBe(2);
    expect.soft(s.ConsistentRead, 'no consistent read on an index (DynamoDB refuses it)').not.toBe(true);
    const m = plain.manager[0]!.input;
    expect.soft(m.IndexName, 'by_manager').toBe('by_manager');
    expect.soft(resolved(m.KeyConditionExpression, m.ExpressionAttributeNames), 'by mgr_key').toMatch(/mgr_key\s*=\s*:\w+/);
    expect.soft(valuesOf(plain.manager[0]!), 'the key of company A and the person the first Query found, nothing else').toEqual([MGR_KEY(A, M1.id)]);
    expect.soft(m.ConsistentRead, 'no consistent read on an index').not.toBe(true);
    // The second manager, with their own sub.
    const two = call({ who: 'm2' });
    expect.soft([two.body?.found, named(two)], 'M2 reads M2\'s own report only').toEqual([true, ['Mandla OfManagerTwo-Planted']]);
    expect.soft(valuesOf(two.signin[0]!), 'M2: M2\'s sub').toEqual([SUB.m2, A].sort());
    expect.soft(valuesOf(two.manager[0]!), 'M2: M2\'s key').toEqual([MGR_KEY(A, M2.id)]);
    // The request names neither the person nor the company.
    const ids = { person_id: M2.id, manager_id: M2.id, employee_id: M2.id, tenant_id: B, tenantId: B, user_sub: SUB.m2, sub: SUB.m2, id: M2.id, mgr_key: MGR_KEY(A, M2.id), company: B };
    const tricks: [string, Run][] = [
      ['query string', call({ who: 'm1', query: ids })],
      ['headers', call({ who: 'm1', headers: { 'x-tenant-id': B, 'x-person-id': M2.id, 'x-user-sub': SUB.m2, 'x-manager-id': M2.id, 'x-mgr-key': MGR_KEY(A, M2.id) } })],
      ['path', call({ who: 'm1', path: ids })],
      ['body', call({ who: 'm1', body: ids })],
    ];
    for (const [what, t] of tricks) {
      expect.soft([t.status, t.body], `${what}: the same answer as without it`).toEqual([200, plain.body]);
      expect.soft(valuesOf(t.signin[0]!), `${what}: by_signin still uses the token only`).toEqual([SUB.m1, A].sort());
      expect.soft(t.manager.map(valuesOf), `${what}: by_manager still uses M1's key only`).toEqual([[MGR_KEY(A, M1.id)]]);
      expect.soft(keyStrings(t).filter((k) => !k.includes(M1.id)), `${what}: no key of anyone else was used`).toEqual([]);
    }
    // Found by the sign-in, not by an email: another person of company A holds the token's email, with a team of their own.
    const impostor = { id: pid(60, 'im'), tenant: A };
    const mail = 'mpho.mahlangu@sunbirdbakery.example';
    const byMail = call({ who: 'm1' }, { rows: [...world(), person(impostor, { first: 'Imposter', last: 'Samemail-Planted', email: mail, sub: SUB.stranger, manager: BOSS }), person({ id: pid(61, 'im'), tenant: A }, { first: 'Hers', last: 'Report-Planted', manager: impostor })] });
    expect.soft(titled(byMail), 'the token\'s email finds nobody: M1\'s own team').toEqual(WANT);
    expect.soft(leaks(byMail.raw, ['Samemail-Planted', 'Report-Planted']), 'nothing of the person who holds the same email').toEqual([]);
    // The manager is dropped from their own team when their record says they report to themselves.
    const selfRows = world().map((r) => (r['pk']?.S === `TENANT#${A}#PERSON#${M1.id}` && r['sk']?.S === 'PROFILE' ? person(M1, { first: 'Mpho', last: 'Mahlangu', sub: SUB.m1, manager: M1 }) : r));
    const self = call({ who: 'm1' }, { rows: selfRows });
    expect.soft([self.status, titled(self), self.raw.includes('Mahlangu')], 'a manager whose record names them as their own manager does not list themselves').toEqual([200, WANT, false]);
    // Each key any call used starts with the token's company.
    for (const k of keyStrings(plain)) expect.soft(k.startsWith(`TENANT#${A}#`), `key ${k} is company A's`).toBe(true);
  });

  test('AC-3 Company B: a manager of company B with the same person id and the same sign-in as M1 reads only company B\'s team, M1 only company A\'s; nothing of the other company is answered or logged; another company\'s row the stand-in returns for this key is dropped and counted', async ({}, testInfo) => {
    once(testInfo);
    const a = call({ who: 'm1' });
    const b = call({ who: 'm1b' });
    expect.soft([a.status, titled(a)], 'A\'s token: company A\'s team').toEqual([200, WANT]);
    expect.soft(leaks(a.raw, B_WORDS), 'A\'s answer holds no word of company B').toEqual([]);
    expect.soft([b.status, b.body?.found, named(b)], 'B\'s token with the same sign-in: company B\'s team (the answer is A-free)').toEqual([200, true, ['Bongani Elsewhere-Planted', 'Busisiwe Elsewhere-Planted']]);
    expect.soft(leaks(b.raw, [...A_WORDS, 'Mpho Mahlangu']), 'B\'s answer holds no word of company A').toEqual([]);
    expect.soft(valuesOf(b.signin[0]!), 'B: the same sub with company B').toEqual([SUB.m1, B].sort());
    expect.soft(valuesOf(b.manager[0]!), 'B: company B\'s key with the same person id').toEqual([MGR_KEY(B, M1B.id)]);
    expect.soft(valuesOf(a.manager[0]!), 'A: company A\'s key with that person id').toEqual([MGR_KEY(A, M1.id)]);
    for (const r of [a, b]) expect.soft(leaks(r.logs.join('\n'), NOT_IN_LOGS), 'no name, email, sub or number in the logs').toEqual([]);
    expect.soft(leaks(a.logs.join('\n'), [B]), 'A\'s logs do not name company B').toEqual([]);
    expect.soft(leaks(b.logs.join('\n'), [A]), 'B\'s logs do not name company A').toEqual([]);
    const mb = call({ who: 'mb' });
    expect.soft([mb.status, mb.body?.found, named(mb), leaks(mb.raw, [...A_WORDS, 'Elsewhere-Planted'])], 'company B\'s own manager reads their one report (M1B), nothing of company A and nothing of M1B\'s team').toEqual([200, true, ['Mpho Bee-Planted'], []]);
    // The stand-in answers company A's key with company B's row and with items of company A's people that are not a PROFILE.
    const foreign = person({ id: TEAM_B[0]!.id, tenant: B }, { first: 'Bongani', last: 'Elsewhere-Planted', manager: M1B, email: 'bongani.elsewhere@companyb.example' });
    const secure = person({ id: TEAM_A.listed[0]!.id, tenant: A }, { first: 'Anele', last: 'Dlamini', manager: M1, sk: 'SECURE', kind: 'SECURE' });
    const hist = person({ id: TEAM_A.listed[4]!.id, tenant: A }, { first: 'Zodwa', last: 'Zulu', manager: M1, sk: 'HIST#2026-01-01T00:00:00.000Z#h1', kind: 'HIST', extra: { first_name: 'Planted-History-Name' } });
    const planted = call({ who: 'm1' }, { indexPlant: { index: 'by_manager', rows: [foreign, secure, hist] } });
    expect.soft([planted.status, titled(planted)], 'with the planted rows: still exactly company A\'s five').toEqual([200, WANT]);
    expect.soft(leaks(planted.raw, ['Elsewhere-Planted', 'Planted-History-Name', 'companyb.example']), 'none of them is answered').toEqual([]);
    const dropped = logsNamed(planted, 'MY_TEAM_DROPPED');
    expect.soft(dropped.length, 'the drop is counted in a MY_TEAM_DROPPED line').toBeGreaterThan(0);
    expect.soft(JSON.stringify(dropped), 'the line counts the three rows').toMatch(/\b3\b/);
    expect.soft(leaks(JSON.stringify(dropped), NOT_IN_LOGS), 'the line holds no name, email or number').toEqual([]);
    // The same, with company B's sign-in asking: company A's row in company B's answer is dropped.
    const foreignA = person({ id: TEAM_A.listed[1]!.id, tenant: A }, { first: 'Sipho', last: 'Khumalo', manager: M1, email: 'sipho.khumalo@sunbirdbakery.example' });
    const plantedB = call({ who: 'm1b' }, { indexPlant: { index: 'by_manager', rows: [foreignA] } });
    expect.soft([plantedB.status, named(plantedB), leaks(plantedB.raw, ['Khumalo'])], 'company A\'s row in company B\'s answer is dropped').toEqual([200, ['Bongani Elsewhere-Planted', 'Busisiwe Elsewhere-Planted'], []]);
    // The stand-in answers company A's sign-in query with company B's row: the manager is not that person.
    const keyOfB = person(MB, { first: 'Bhekisisa', last: 'Bee-Boss-Planted', sub: SUB.m1 });
    const wrongCompany = call({ who: 'm1' }, { rows: unlink(world()), indexPlant: { index: 'by_signin', rows: [keyOfB] } });
    expect.soft([wrongCompany.status, wrongCompany.body, wrongCompany.manager.length], 'a sign-in row of company B in company A\'s answer is no record, no team read').toEqual([200, NO_RECORD, 0]);
  });

  test('AC-4 No record: nobody linked, two people linked, or a key of another shape (an offer, company B\'s person, an item that is not the PROFILE, a person id holding #) is 200 with exactly { found: false, people: [], capped: false } and no by_manager Query; the walk\'s two unlinked managers, in company A and company B, get the same', async ({}, testInfo) => {
    once(testInfo);
    const rows = unlink(world());
    const none = call({ who: 'm1' }, { rows });
    expect.soft([none.status, none.body], `nobody linked: 200 with the exact body (${asJson(none)})`).toEqual([200, NO_RECORD]);
    expect.soft([none.manager.length, WRITE_OR_OTHER(none)], 'nobody linked: no by_manager Query, nothing else read').toEqual([0, 0]);
    expect.soft(none.headers['cache-control'], 'no-store').toBe('no-store');
    for (const who of ['stranger', 'strangerB'] as const) {
      const r = call({ who });
      expect.soft([r.status, r.body], `the walk's unlinked manager (${who}): 200 and no record`).toEqual([200, NO_RECORD]);
      expect.soft([r.manager.length, WRITE_OR_OTHER(r)], `${who}: no team read`).toEqual([0, 0]);
      expect.soft(leaks(r.raw, [...A_WORDS, ...B_WORDS]), `${who}: nothing of anyone`).toEqual([]);
    }
    const twice = call({ who: 'm1' }, { rows: [...world(), person({ id: pid(40, 'tw'), tenant: A }, { first: 'Second', last: 'Twin-Planted', sub: SUB.m1, manager: M1 })] });
    expect.soft([twice.status, twice.body], 'two people linked to the sign-in: no record').toEqual([200, NO_RECORD]);
    expect.soft([twice.manager.length, WRITE_OR_OTHER(twice)], 'two linked: no team read').toEqual([0, 0]);
    expect.soft(logsNamed(twice, 'PERSON_SIGNIN_TWICE').length, 'two linked: one PERSON_SIGNIN_TWICE line').toBe(1);
    expect.soft(leaks(twice.logs.join('\n'), NOT_IN_LOGS), 'two linked: the log names nobody').toEqual([]);
    const key = (pk: string, sk = 'PROFILE'): Row => ({ pk: av(pk), sk: av(sk), user_sub: av(SUB.m1), tenant_id: av(A) });
    const odd: [string, Row][] = [
      ['an offer key', key(`TENANT#${A}#OFFER#offer-0001`, 'PERSON')],
      ['company B\'s person', key(`TENANT#${B}#PERSON#${MB.id}`)],
      ['an item of the person that is not the PROFILE', key(`TENANT#${A}#PERSON#${M1.id}`, 'HIST#2026-01-01T00:00:00.000Z#h1')],
      ['a person id holding #', key(`TENANT#${A}#PERSON#${M1.id}#X`)],
      ['no person at all', key(`TENANT#${A}#PERSON#`)],
    ];
    for (const [what, plant] of odd) {
      const r = call({ who: 'm1' }, { rows, indexPlant: { index: 'by_signin', rows: [plant] } });
      expect.soft([r.status, r.body], `the index answers ${what}: no record`).toEqual([200, NO_RECORD]);
      expect.soft([r.manager.length, WRITE_OR_OTHER(r)], `${what}: nothing read with it`).toEqual([0, 0]);
      expect.soft(logsNamed(r, 'PERSON_SIGNIN_BAD_KEY').length, `${what}: one PERSON_SIGNIN_BAD_KEY line`).toBe(1);
    }
  });

  test('AC-5 Exactly these fields: the answer\'s keys, the seven person keys, null for what is missing; when the stand-in answers whole rows with phone, personal email, address, date of birth, ID, tax, bank, salary, department, location, staff number, ids, manager and sign-in, none is in the answer or a log; the by_manager projection names exactly pk, sk, kind and the five fields', async ({}, testInfo) => {
    once(testInfo);
    const honest = call({ who: 'm1' });
    expect(honest.status, asJson(honest)).toBe(200);
    expect.soft(keys(honest.body), 'the three top-level keys').toEqual(TOP_KEYS);
    for (const p of honest.body.people as any[]) expect.soft(keys(p), `${p.first_name}: the seven person keys`).toEqual(PERSON_KEYS);
    const people = honest.body.people as any[];
    expect.soft(people[0], 'a full row: the five fields as stored, the preferred name and the status as stored').toEqual({ first_name: 'Anele', last_name: 'Dlamini', preferred_name: 'Ane', job_title: 'Delivery Driver', email: 'anele.dlamini@sunbirdbakery.example', status: 'ON_NOTICE', start_date: '2024-02-01' });
    expect.soft(people[1], 'a new employee with no job title, no start date and no preferred name: null, not blank, not left out').toEqual({ first_name: 'Sipho', last_name: 'Khumalo', preferred_name: null, job_title: null, email: 'sipho.khumalo@sunbirdbakery.example', status: 'NEW', start_date: null });
    expect.soft(people[2], 'a person with no email: null').toEqual({ first_name: 'Thandiwe', last_name: 'Mokoena', preferred_name: 'Zed', job_title: 'Senior Sales Consultant', email: null, status: 'ACTIVE', start_date: '2025-03-01' });
    expect.soft(people[3]?.preferred_name, 'the preferred name is the stored one, never the first name filled in').toBe('Anna');
    expect.soft(people.map((p) => p.status), 'the status is what is stored').toEqual(['ON_NOTICE', 'NEW', 'ACTIVE', 'ACTIVE', 'ACTIVE']);
    expect.soft(projected(honest.manager[0]!), 'the by_manager projection names exactly pk, sk, kind and the five fields').toEqual(PROJECTION);
    // An empty string and a missing value are both null.
    const blank = call({ who: 'm1' }, { rows: [...world().filter((r) => !String(r['pk']?.S).includes(TEAM_A.listed[0]!.id)), person({ id: TEAM_A.listed[0]!.id, tenant: A }, { first: 'Anele', last: 'Dlamini', manager: M1, preferred: '', title: '', email: '', start: '' })] });
    expect.soft((blank.body?.people ?? []).find((p: any) => p.first_name === 'Anele'), 'empty strings are null').toMatchObject({ preferred_name: null, job_title: null, email: null, start_date: null });
    // A stand-in that answers whole rows (every private value on them) must show nothing more.
    const whole = call({ who: 'm1' }, { ignoreProjection: true, indexAll: true });
    expect.soft([whole.status, whole.body], 'the same answer when the stand-in ignores the projection').toEqual([200, honest.body]);
    const every = [...Object.values(PRIVATE), ...Object.values(SUB), 'person_id', 'user_sub', 'mgr_key', 'list_key', 'manager_id', 'employee_id', 'tenant_id', 'TENANT#', 'department', 'location', 'staff_number', 'version', 'origin', 'changed_by', pid(11, 'r1'), pid(13, 'r3'), M1.id, M2.id];
    for (const [what, r] of [['honest', honest], ['whole rows', whole]] as const) {
      expect.soft(leaks(r.raw, every), `${what}: nothing private, no id and no key in the answer`).toEqual([]);
      expect.soft(leaks(r.logs.join('\n'), [...NOT_IN_LOGS, ...Object.values(PRIVATE)]), `${what}: nothing private and no name in a log line`).toEqual([]);
    }
    // Every log line is short JSON: tenant, the manager's own person id, a count.
    const read = logsNamed(whole, 'MY_TEAM_READ');
    expect.soft(read.length, 'one MY_TEAM_READ line').toBe(1);
    expect.soft([read[0]?.['tenant_id'], read[0]?.['person_id'], Object.values(read[0] ?? {}).includes(5)], 'it holds the company, the manager\'s person id and a count of 5').toEqual([A, M1.id, true]);
    expect.soft(leaks(JSON.stringify(read), [...NOT_IN_LOGS, SUB.m1]), 'and no name, email or sub').toEqual([]);
  });

  test('AC-6 Who is listed: New employee, Active and On notice; never Left, Withdrawn or the manager; sorted by last name, first name, then person id whatever order the index answers; a manager with no reports gets found true and []', async ({}, testInfo) => {
    once(testInfo);
    const r = call({ who: 'm1' });
    expect(r.status, asJson(r)).toBe(200);
    expect.soft(titled(r), 'five people, sorted by last name, first name, then person id (the two Thandiwe Mokoena by id)').toEqual(WANT);
    expect.soft(leaks(r.raw, ['Left-Planted', 'Withdrawn-Planted', 'lindiwe.left', 'wanda.withdrawn']), 'a Left and a Withdrawn person are never sent').toEqual([]);
    expect.soft(r.body.capped, 'not capped').toBe(false);
    // One status at a time: each of the five is listed or not on its own.
    for (const [status, listed] of [['NEW', true], ['ACTIVE', true], ['ON_NOTICE', true], ['LEFT', false], ['WITHDRAWN', false]] as const) {
      const one = call({ who: 'm1' }, { rows: [world().find((x) => x['pk']?.S === `TENANT#${A}#PERSON#${M1.id}`)!, person({ id: pid(70, 'st'), tenant: A }, { first: 'Only', last: 'One', status, manager: M1 })] });
      expect.soft(named(one), `status ${status}: ${listed ? 'listed' : 'not listed'}`).toEqual(listed ? ['Only One'] : []);
      expect.soft(one.body?.found, `status ${status}: the manager is still found`).toBe(true);
    }
    // The order does not depend on the status or the stored order: same last name, first names out of order, then two with the same name.
    const order = call({ who: 'm1' }, { rows: [world().find((x) => x['pk']?.S === `TENANT#${A}#PERSON#${M1.id}`)!, ...['Zane', 'Abel', 'Mia'].map((f, i) => person({ id: pid(80 + i, 'so'), tenant: A }, { first: f, last: 'Same', status: i === 1 ? 'ON_NOTICE' : 'ACTIVE', manager: M1 })), person({ id: pid(90, 'so'), tenant: A }, { first: 'Zed', last: 'Aardvark', status: 'ON_NOTICE', manager: M1 })] });
    expect.soft(named(order), 'by last name, then first name').toEqual(['Zed Aardvark', 'Abel Same', 'Mia Same', 'Zane Same']);
    const empty = call({ who: 'm1' }, { rows: world().filter((x) => x['mgr_key']?.S !== MGR_KEY(A, M1.id)) });
    expect.soft([empty.status, empty.body], 'a manager with no reports: found true, no people, not capped').toEqual([200, { found: true, people: [], capped: false }]);
    const allGone = call({ who: 'm1' }, { rows: [world().find((x) => x['pk']?.S === `TENANT#${A}#PERSON#${M1.id}`)!, person({ id: pid(70, 'st'), tenant: A }, { first: 'Gone', last: 'Left', status: 'LEFT', manager: M1 })] });
    expect.soft([allGone.body?.found, allGone.body?.people], 'only a Left report: found true and []').toEqual([true, []]);
  });

  test('AC-7 Reads and failures: one by_signin and one by_manager Query (a page each when split, following the key to the end), never a table read, Scan, write, KMS or bus call; over 10 pages or 500 people with capped true and one MY_TEAM_CAPPED line; either Query failing (any page) is 500 Something went wrong with no team; no-store on every answer; logs hold no name, email or sub', async ({}, testInfo) => {
    once(testInfo);
    test.setTimeout(240_000);
    const r = call({ who: 'm1' });
    expect.soft([r.signin.length, r.manager.length, WRITE_OR_OTHER(r)], 'one by_signin Query, one by_manager Query, nothing else').toEqual([1, 1, 0]);
    expect.soft(r.dynamo.every((c) => c.op === 'Query' && c.input?.IndexName), 'every DynamoDB call is a Query of an index').toBe(true);
    expect.soft([r.signin[0]!.input.TableName, r.manager[0]!.input.TableName], 'both on the people table').toEqual(['nh380-core-people-under-test', 'nh380-core-people-under-test']);
    expect.soft(r.headers['cache-control'], '200: no-store').toBe('no-store');
    expect.soft(r.headers['content-type'], 'JSON').toMatch(/application\/json/);
    // Pages: the Query follows the key to the end and the answer is the same.
    const split = call({ who: 'm1' }, { pageRows: 2 });
    expect.soft([split.status, split.body], 'a page of two rows: the same answer').toEqual([200, r.body]);
    expect.soft(split.manager.length, 'seven rows of M1 in pages of two: four by_manager Queries').toBe(4);
    expect.soft(split.manager.slice(1).every((q) => q.input.ExclusiveStartKey), 'each later page carries the key to start from').toBe(true);
    expect.soft(new Set(split.manager.map((q) => JSON.stringify(valuesOf(q)))).size, 'every page asks for the same manager').toBe(1);
    expect.soft(split.signin.length, 'still one by_signin Query').toBe(1);
    // The cap on people: 520 reports, a hundred a page.
    const big = call({ who: 'm1' }, { rows: [...world(), ...crowd(520, 'ACTIVE')], pageRows: 100 });
    expect.soft([big.status, big.body?.capped, big.body?.people?.length], 'over 500 people: capped true and 500 sent').toEqual([200, true, 500]);
    expect.soft(logsNamed(big, 'MY_TEAM_CAPPED').length, 'one MY_TEAM_CAPPED line').toBe(1);
    expect.soft(big.manager.length, 'it stopped reading at 500 people').toBeLessThanOrEqual(6);
    expect.soft(leaks(big.logs.join('\n'), NOT_IN_LOGS), 'the line names nobody').toEqual([]);
    expect.soft(big.headers['cache-control'], 'capped: no-store').toBe('no-store');
    // The cap on pages: twelve hundred Left people, fifty a page, so ten pages are read and nobody is sent.
    const left = call({ who: 'm1' }, { rows: [...world().filter((x) => x['mgr_key']?.S !== MGR_KEY(A, M1.id)), ...crowd(1200, 'LEFT', M1, 'lf')], pageRows: 50 });
    expect.soft([left.status, left.body?.found, left.body?.capped, left.body?.people?.length], 'over 10 pages: capped true').toEqual([200, true, true, 0]);
    expect.soft(left.manager.length, 'ten pages and no more').toBe(10);
    expect.soft(logsNamed(left, 'MY_TEAM_CAPPED').length, 'one MY_TEAM_CAPPED line').toBe(1);
    // A read that fails is a failure, never an empty team.
    const failures: [string, unknown][] = [
      ['the sign-in Query', { service: 'dynamodb', ops: ['Query'], nth: 1, message: 'SECRET-WORDS-Mokoena' }],
      ['the first team Query', { service: 'dynamodb', ops: ['Query'], nth: 2, message: 'SECRET-WORDS-Mokoena' }],
      ['every Query', { service: 'dynamodb', ops: ['Query'], message: 'SECRET-WORDS-Mokoena' }],
    ];
    for (const [what, fail] of failures) {
      const f = call({ who: 'm1' }, { fail });
      expect.soft([f.status, f.body], `${what} fails: 500 with the exact words (${asJson(f)})`).toEqual([500, FAILED]);
      expect.soft(f.headers['cache-control'], `${what} fails: no-store`).toBe('no-store');
      expect.soft(leaks(f.raw, ['Mokoena', 'SECRET-WORDS', 'Dlamini']), `${what} fails: no exception words, no name in the answer`).toEqual([]);
      expect.soft(leaks(f.logs.join('\n'), ['SECRET-WORDS-Mokoena', ...NOT_IN_LOGS]), `${what} fails: nor in a log line`).toEqual([]);
    }
    const later = call({ who: 'm1' }, { pageRows: 2, fail: { service: 'dynamodb', ops: ['Query'], nth: 4, message: 'x' } });
    expect.soft([later.status, later.body], 'a later page failing: 500, not the people read so far').toEqual([500, FAILED]);
    // Logs, over every kind of answer.
    const all = [r, split, big, left, call({ who: 'm1b' }), call({ who: 'stranger' }), call({ who: 'hr' }), call({ who: 'm1' }, { fail: failures[1]![1] })];
    for (const x of all) expect.soft(leaks(x.logs.join('\n'), NOT_IN_LOGS), 'no log line holds a name, email, sub or private value').toEqual([]);
    expect.soft(all.map((x) => x.headers['cache-control']), 'no-store on every answer: 200, capped, no record, 403, 500').toEqual(all.map(() => 'no-store'));
    expect(idsOf(all), 'status codes as expected').toEqual([200, 200, 200, 200, 200, 200, 403, 500]);
  });

  test('AC-8 AWS lines, wiring and the dev seed: one new Lambda, role, policy, JWT route and permission with D-380.9\'s lines and no more (the two indexes, never the table itself), no change to kms.tf, core-people.tf or another role on this change, OpenAPI, requireTenant, the walk row, both CI checks and pins, and a seed that gives the two managers their teams', async ({}, testInfo) => {
    once(testInfo);
    test.setTimeout(420_000);
    const pl = policyLines();
    const fns = functionsNamed(TEAM.fn);
    expect(fns.map((f) => `${f.stack}/${f.block.labels[1]}`), `exactly one function ${TEAM.fn}, label ${TEAM.label}, in infra/`).toEqual([`infra/${TEAM.label}`]);
    const fn = fns[0]!.block;
    const fa = attributes(fn.body);
    expect.soft([fa.get('runtime'), fa.get('handler'), fa.get('role')], 'nodejs22.x, index.handler, its own role').toEqual(['"nodejs22.x"', '"index.handler"', `aws_iam_role.${TEAM.label}.arn`]);
    expect.soft(settingNames(fn), 'its only setting: the table name').toEqual(['CORE_PEOPLE_TABLE']);
    const body = squashed(fn);
    expect.soft(body, 'CORE_PEOPLE_TABLE is the table\'s name').toContain('CORE_PEOPLE_TABLE=aws_dynamodb_table.core_people.name');
    expect.soft(stripComments(fn.body), 'no reserved concurrency').not.toMatch(/reserved_concurrent_executions/);
    expect.soft(body, 'JSON logs').toContain('log_format="JSON"');
    expect.soft(body, 'its own log group').toContain(`log_group="${TEAM.log}"`);
    expect.soft(body, 'placeholder zip, code changes ignored').toMatch(/ignore_changes=\[filename,source_code_hash\]/);
    expect.soft(body, 'X-Ray on').toMatch(/tracing_config\{mode=(?:"Active"|local\.lambda_tracing_mode)\}/);
    expect.soft(logGroupNames().filter((n) => n === TEAM.log).length, 'in lambda_log_groups once').toBe(1);
    expect.soft(roleLabelByName(TEAM.role), `the role ${TEAM.role} is aws_iam_role.${TEAM.label}`).toBe(TEAM.label);
    const mine = Object.entries(pl).filter(([, v]) => v.role === TEAM.label);
    expect(mine.map(([k]) => k), 'one inline policy on the role').toEqual([`infra/${TEAM.label}`]);
    expect(isNh380Policy(`infra/${TEAM.label}`, mine[0]![1].pairs), `exactly D-380.9's lines:\n${(mine[0]![1].pairs ?? []).join('\n')}\nwanted:\n${EXPECTED.join('\n')}`).toBe(true);
    const lines = mine[0]![1].pairs ?? [];
    expect.soft(lines.filter((l) => /^Allow dynamodb:/.test(l) && !/\/index\/by_(signin|manager) null$/.test(l)), 'no DynamoDB line names the table itself or another index').toEqual([]);
    expect.soft(lines.filter((l) => /^Allow dynamodb:/.test(l) && !/^Allow dynamodb:Query /.test(l)), 'Query is the only DynamoDB action').toEqual([]);
    expect.soft(lines.filter((l) => l.split(' ')[2] === '*' && !/^Allow xray:/.test(l)), 'no wildcard resource but X-Ray').toEqual([]);
    expect.soft(lines.filter((l) => !/^Allow /.test(l)), 'no deny and no other effect').toEqual([]);
    for (const t of ['aws_iam_role_policy_attachment', 'aws_iam_policy_attachment']) expect.soft(blocksOf(t).filter((b) => b.block.raw.includes(TEAM.label) || b.block.raw.includes(TEAM.fn)).length, `no ${t}`).toBe(0);
    const integ = blocksOf('aws_apigatewayv2_integration').filter((b) => new RegExp(`aws_lambda_function\\.${TEAM.label}\\.`).test(b.block.body));
    expect(integ.map((b) => b.block.labels[1]), 'one integration').toEqual([TEAM.label]);
    const ia = attributes(integ[0]!.block.body);
    expect.soft([ia.get('api_id'), ia.get('integration_type'), ia.get('integration_uri'), ia.get('payload_format_version')], 'AWS_PROXY 2.0 on employees_api').toEqual(['aws_apigatewayv2_api.employees_api.id', '"AWS_PROXY"', `aws_lambda_function.${TEAM.label}.invoke_arn`, '"2.0"']);
    const perms = blocksOf('aws_lambda_permission').filter((b) => new RegExp(`aws_lambda_function\\.${TEAM.label}\\.`).test(b.block.body));
    expect(perms.map((b) => b.block.labels[1]), 'one permission').toEqual([TEAM.label]);
    const pa = attributes(perms[0]!.block.body);
    expect.soft([pa.get('action'), pa.get('principal'), pa.get('source_arn')], 'API Gateway from employees_api only').toEqual(['"lambda:InvokeFunction"', '"apigateway.amazonaws.com"', '"${aws_apigatewayv2_api.employees_api.execution_arn}/*/*"']);
    const routes = teamRoutes();
    expect(routes.map((x) => attributes(x.block.body).get('route_key')), 'exactly one route key').toEqual(['"GET/v1/me/team"']); // attribute text has no whitespace
    const ra = attributes(routes[0]!.block.body);
    expect.soft([routes[0]!.stack, ra.get('api_id'), ra.get('authorization_type'), ra.get('authorizer_id')], 'employees_api, JWT, its Cognito authorizer').toEqual(['infra', 'aws_apigatewayv2_api.employees_api.id', '"JWT"', 'aws_apigatewayv2_authorizer.employees_api_cognito.id']);
    expect.soft(ra.get('target'), 'to its own integration').toBe(`"integrations/\${aws_apigatewayv2_integration.${TEAM.label}.id}"`);
    expect.soft(Object.entries(pl).filter(([k, v]) => k.replace('infra/', '') !== TEAM.label && /get_my_team|getMyTeam/.test(JSON.stringify(v))).map(([k]) => k), 'no other role names the new role or function').toEqual([]);
    expect.soft(stripComments(read('infra/kms.tf')), 'kms.tf does not name the new role (the policy needs none: getMyDetails reads the same table the same way)').not.toMatch(/my_team|MyTeam/);
    // This change only: kms.tf and core-people.tf are not touched, and no other role's lines move.
    const base = baseCommit();
    if (landed(base)) test.info().annotations.push({ type: 'note', description: 'NH-380 is already in develop: the diff checks judged its own merge.' });
    else {
      const changed = [...git('diff', '--name-only', base, '--', 'infra/kms.tf', 'infra/core-people.tf', 'infra/modules', 'talent-flow-infra', 'bootstrap').split('\n'), ...git('ls-files', '--others', '--exclude-standard', '--', 'infra/kms.tf', 'infra/core-people.tf', 'infra/modules', 'talent-flow-infra', 'bootstrap').split('\n')].filter(Boolean);
      expect.soft(changed, 'this change touches no line of kms.tf, core-people.tf, the modules, talent-flow-infra or bootstrap').toEqual([]);
      const infraChanged = [...git('diff', '--name-only', base, '--', 'infra').split('\n'), ...git('ls-files', '--others', '--exclude-standard', '--', 'infra').split('\n')].filter(Boolean).sort();
      expect.soft(infraChanged.filter((f) => !['infra/people-team.tf', 'infra/cloudwatch.tf'].includes(f)), 'the only Terraform files this change touches are the new file and the log group list').toEqual([]);
      const cw = git('diff', '-U0', base, '--', 'infra/cloudwatch.tf').split('\n').filter((l) => /^[+-][^+-]/.test(l));
      expect.soft(cw, 'cloudwatch.tf: exactly one added line, the log group').toEqual(['+    "/aws/lambda/getMyTeam",']);
    }
    // OpenAPI.
    const doc = yamlLoad(read('api/openapi.yaml')) as any;
    const op = doc.paths?.['/v1/me/team']?.get;
    expect(op, 'GET /v1/me/team is in api/openapi.yaml').toBeTruthy();
    expect.soft([op.security, op['x-tenant'], op['x-roles']], 'security, x-tenant, x-roles').toEqual([[{ CognitoJWT: [] }], 'token', ['manager']]);
    expect.soft((op.parameters ?? []).filter((p: any) => p.in === 'path' || p.in === 'query'), 'no id in the path or the query').toEqual([]);
    const schemas = doc.components?.schemas ?? {};
    const resolve = (s: any): any => (s?.$ref ? schemas[String(s.$ref).split('/').pop()!] : s);
    const ok = resolve(op.responses?.['200']?.content?.['application/json']?.schema);
    expect.soft(keys(ok?.properties), 'the answer\'s three keys').toEqual(TOP_KEYS);
    expect.soft(keys(resolve(ok?.properties?.people?.items)?.properties), 'the person\'s seven keys').toEqual(PERSON_KEYS);
    expect.soft(Object.keys(op.responses ?? {}).sort(), 'the answers it names: 200, 403, 500').toEqual(['200', '403', '500']);
    // The handler's folder.
    expect(existsSync(HANDLER), `${DIR} holds index.mjs`).toBe(true);
    const src = readdirSync(DIR).filter((f) => /\.(m?js|cjs)$/.test(f)).map((f) => readFileSync(join(DIR, f), 'utf8')).join('\n').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
    expect.soft(src, 'calls requireTenant(').toMatch(/\brequireTenant\s*\(/);
    expect.soft(src, 'asks the Manager role through the house rule, by exact role name').toMatch(/\bholds\s*\(/);
    const imports = [...src.matchAll(/\bfrom\s+['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)|\bimport\s+['"]([^'"]+)['"]|\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => m[1] ?? m[2] ?? m[3] ?? m[4]!);
    expect.soft(imports.filter((i) => !/^@aws-sdk\/(client-dynamodb|util-dynamodb|lib-dynamodb)$/.test(i) && !/^\.\.\/shared\/[\w-]+\.mjs$/.test(i) && !/^node:/.test(i)), 'only the DynamoDB SDK, node: and ../shared').toEqual([]);
    expect.soft(imports.filter((i) => /my-details/.test(i)), 'never imports my-details.mjs (it also holds a read of the table itself)').toEqual([]);
    expect.soft(src, 'no AI, no email, no KMS, no event bus').not.toMatch(/bedrock|anthropic|textract|postmark|client-ses|client-kms|client-eventbridge/i);
    expect.soft(readdirSync(DIR).filter((f) => f === 'package.json' || f === 'node_modules'), 'no package of its own').toEqual([]);
    // The walk row, exactly as D-380.10 writes it.
    const rowsJson = JSON.parse(read('scripts/tenancy/ten-04-rows.json'));
    expect.soft(rowsJson['GET /v1/me/team'], 'the walk row for GET /v1/me/team').toEqual({ kind: 'list' });
    // The declaration, both CI checks and pins.
    const allow = JSON.parse(read('pepla-web/e2e/acceptance/allow/nh-380.json'));
    expect.soft(allow.card, 'allow/nh-380.json is this card\'s declaration').toBe('nh-380');
    expect.soft(allow.files ?? [], 'it declares no watched file').toEqual([]);
    expect.soft((allow.iam ?? []).map((l: any) => l.role).filter((k: string) => !isNh380Resource(k)), 'it declares lines of this card\'s own resources only').toEqual([]);
    expect.soft(new Set((allow.iam ?? []).map((l: any) => l.role)).has(`infra/aws_iam_role_policy.${TEAM.label}`), 'it declares the role\'s lines').toBe(true);
    const routesCheck = spawnSync(process.execPath, [join(REPO, 'scripts', 'ci', 'routes-match-openapi.mjs')], { cwd: REPO, encoding: 'utf8', timeout: 120_000 });
    expect.soft(routesCheck.status, `routes-match-openapi passes (${(routesCheck.stdout + routesCheck.stderr).slice(-600)})`).toBe(0);
    const perm = spawnSync('python3', [join(REPO, 'scripts', 'ci', 'check-permissions.py')], { cwd: REPO, encoding: 'utf8', timeout: 150_000 });
    const out = `${perm.stdout}${perm.stderr}`;
    expect.soft(perm.status, `check-permissions.py exits 0 (${out.slice(-400)})`).toBe(0);
    expect.soft(out.split('\n').filter((l) => /^(MISSING|key missing)/i.test(l) && /getMyTeam/.test(l)), 'no missing right for the new function').toEqual([]);
    expect.soft(out, 'it read the functions').toMatch(/functions read: \d+/);
    const pins = runPinsCheck(REPO);
    expect.soft(pins.status, pinsMessage(pins)).toBe(0);
    // The dev seed: both managers get their teams, whole, on every run (D-380.11).
    const seedText = readFileSync(join(REPO, 'scripts', 'ci', 'seed-dev.py'), 'utf8');
    expect.soft(seedText, 'main() calls seed_nh380').toMatch(/seed_nh380\(\s*ddb\s*,/);
    const ids = JSON.parse(readFileSync(join(__dirname, 'support', 'nh-380', 'dev-ids.json'), 'utf8'));
    expect.soft(ids.managerA.id !== ids.managerB.id, 'the two managers have different person ids (nh-369\'s dev test needs it)').toBe(true);
    const first = runSeed();
    expect(first.code, `the seed runs (${(first.stdout + first.stderr).slice(-600)})`).toBe(0);
    const coreOf = (o: SeedOut): SeedRow[] => (o.tables['naleko-people-dev-core-people'] ?? []) as SeedRow[];
    const S = (r: SeedRow | undefined, k: string) => (r?.[k] as any)?.S as string | undefined;
    const find = (o: SeedOut, t: string, id: string) => coreOf(o).find((r) => S(r, 'pk') === `TENANT#${t}#PERSON#${id}` && S(r, 'sk') === 'PROFILE');
    const check = (o: SeedOut, what: string) => {
      const mA = find(o, SEED_A, ids.managerA.id);
      const mB = find(o, SEED_B, ids.managerB.id);
      expect.soft(S(mA, 'user_sub'), `${what}: company A's manager is linked to the manager login's real sub`).toBe(subOf('manager'));
      expect.soft(S(mB, 'user_sub'), `${what}: company B's manager is linked to the manager-b login's real sub`).toBe(subOf('manager-b'));
      expect.soft([S(mA, 'tenant_id'), S(mB, 'tenant_id')], `${what}: each in their own company`).toEqual([SEED_A, SEED_B]);
      for (const r of ids.reportsA) {
        const x = find(o, SEED_A, r.id);
        expect.soft([S(x, 'mgr_key'), S(x, 'status'), S(x, 'work_email'), S(x, 'job_title'), S(x, 'start_date')], `${what}: ${r.first} reports to company A's manager`).toEqual([`TENANT#${SEED_A}#MGR#${ids.managerA.id}`, r.status, r.email, r.title, r.start]);
      }
      expect.soft(S(find(o, SEED_A, ids.leftA.id), 'status'), `${what}: a Left report`).toBe('LEFT');
      expect.soft(S(find(o, SEED_A, ids.leftA.id), 'mgr_key'), `${what}: of company A's manager`).toBe(`TENANT#${SEED_A}#MGR#${ids.managerA.id}`);
      expect.soft(S(find(o, SEED_A, ids.otherA.id), 'mgr_key'), `${what}: a person of another manager`).toBe(`TENANT#${SEED_A}#MGR#${ids.bossA.id}`);
      for (const r of ids.reportsB) expect.soft(S(find(o, SEED_B, r.id), 'mgr_key'), `${what}: company B's report reports to company B's manager`).toBe(`TENANT#${SEED_B}#MGR#${ids.managerB.id}`);
      const strays = coreOf(o).filter((r) => /(^|#)(PERSON#01940380-)/.test(S(r, 'pk') ?? '') && S(r, 'sk') === 'PROFILE');
      expect.soft(strays.length, `${what}: exactly the ${ids.reportsA.length + ids.reportsB.length + 6 - 1} seeded people, each once`).toBe(1 + 1 + 1 + ids.reportsA.length + 1 + 1 + ids.reportsB.length);
      expect.soft(coreOf(o).filter((r) => S(r, 'pk')?.includes('#PERSON#01940380-') && S(r, 'tenant_id') !== S(r, 'pk')?.split('#')[1]).length, `${what}: every seeded row carries its own company`).toBe(0);
    };
    check(first, 'first run');
    const spoiled = clone(first.world);
    spoiled.tables['naleko-people-dev-core-people'] = coreOf(first).map((r) => (S(r, 'pk')?.endsWith(`#PERSON#${ids.reportsA[0].id}`) ? { ...r, status: { S: 'LEFT' }, mgr_key: { S: 'TENANT#x#MGR#y' } } : S(r, 'pk')?.endsWith(`#PERSON#${ids.managerA.id}`) ? Object.fromEntries(Object.entries(r).filter(([k]) => k !== 'user_sub')) : r));
    const second = runSeed(spoiled);
    expect(second.code, 'a second run works').toBe(0);
    check(second, 'a run after a test changed them');
  });
});

// ---------------------------------------------------------------- AC-9 On pepla-dev (judged after merge)

test('AC-9 @pepla-dev The real thing: E2E_MANAGER reads exactly the two seeded reports (Active and On notice) with the seven keys and nobody else; E2E_MANAGER_B reads only company B\'s one report; the employee and company A\'s HR get 403 Forbidden; nothing is written', async ({ page }, testInfo) => {
  test.skip(!ON_DEV, 'Runs on pepla-dev only: AC-1 to AC-8 hold the rest before merge.');
  test.skip(testInfo.project.name !== 'desktop-1280', 'Runs once, at one width.');
  test.setTimeout(8 * 60_000);
  const env = (k: string) => process.env[k] ?? '';
  const login = (p: string) => ({ email: env(`${p}_EMAIL`), password: env(`${p}_PASSWORD`) });
  const logins = { manager: login('E2E_MANAGER'), managerB: login('E2E_MANAGER_B'), employee: login('E2E_EMP'), hr: login('E2E_HR') };
  for (const [who, l] of Object.entries(logins)) expect(l.email && l.password, `the ${who} test login is loaded (load-e2e-logins.py)`).toBeTruthy();
  const { region, clientId } = devEnv();
  const envText = readFileSync(join(__dirname, '..', '..', 'src', 'environments', 'environment.ts'), 'utf8');
  const api = /employeesApiUrl\s*:\s*['"]([^'"]+)['"]/.exec(envText)?.[1]?.replace(/\/+$/, '');
  expect(api, 'environment.ts names employeesApiUrl').toBeTruthy();
  const tokenOf = async (l: { email: string; password: string }): Promise<string> => {
    const r = await page.request.post(`https://cognito-idp.${region}.amazonaws.com/`, {
      headers: { 'content-type': 'application/x-amz-json-1.1', 'x-amz-target': 'AWSCognitoIdentityProviderService.InitiateAuth' },
      data: JSON.stringify({ AuthFlow: 'USER_PASSWORD_AUTH', ClientId: clientId, AuthParameters: { USERNAME: l.email, PASSWORD: l.password } }),
    });
    expect(r.status(), `${l.email.split('@')[0]} signs in at Cognito`).toBe(200);
    return ((await r.json()) as any).AuthenticationResult.IdToken as string;
  };
  const get = async (token: string, extra: Record<string, string> = {}) => {
    const r = await page.request.fetch(`${api}/v1/me/team`, { method: 'GET', headers: { Authorization: `Bearer ${token}`, ...extra } });
    const text = await r.text().catch(() => '');
    let body: any = null; try { body = JSON.parse(text); } catch { /* not JSON */ }
    return { status: r.status(), body, text, cache: r.headers()['cache-control'] };
  };
  const ids = JSON.parse(readFileSync(join(__dirname, 'support', 'nh-380', 'dev-ids.json'), 'utf8'));
  const want = (rs: any[]) => rs.map((r) => ({ first_name: r.first, last_name: r.last, preferred_name: r.preferred ?? null, job_title: r.title, email: r.email, status: r.status, start_date: r.start }))
    .sort((a, b) => (a.last_name < b.last_name ? -1 : a.last_name > b.last_name ? 1 : a.first_name < b.first_name ? -1 : a.first_name > b.first_name ? 1 : 0));
  const [m, mb, e, h] = [await tokenOf(logins.manager), await tokenOf(logins.managerB), await tokenOf(logins.employee), await tokenOf(logins.hr)];
  const mine = await get(m);
  expect(mine.status, `the manager reads their team (${mine.text.slice(0, 300)})`).toBe(200);
  expect.soft(keys(mine.body), 'the three keys').toEqual(TOP_KEYS);
  expect.soft([mine.body.found, mine.body.capped], 'found, not capped').toEqual([true, false]);
  expect.soft(mine.body.people, 'exactly the two seeded reports, Active and On notice, with the seven keys, in order; not the Left one, not another manager\'s').toEqual(want(ids.reportsA));
  expect.soft(mine.cache, 'no-store').toBe('no-store');
  expect.soft(leaks(mine.text, [ids.leftA.last, ids.otherA.last, ...ids.reportsB.map((r: any) => r.last), ids.managerA.id, ids.managerB.id, ...Object.keys(PRIVATE)]), 'nobody else, no id, no private field').toEqual([]);
  // The company is the token's, not the request's.
  const trick = await get(m, { 'x-tenant-id': 'ten_b2e2ec0mpanyb00000000000da', 'x-person-id': ids.managerB.id });
  expect.soft([trick.status, trick.body?.people?.length], 'a header naming company B changes nothing').toEqual([200, 2]);
  const other = await get(mb);
  expect(other.status, `company B's manager reads their team (${other.text.slice(0, 300)})`).toBe(200);
  expect.soft(other.body.people, 'only company B\'s one report').toEqual(want(ids.reportsB));
  expect.soft(leaks(other.text, [...ids.reportsA.map((r: any) => r.last), ids.leftA.last, ids.otherA.last]), 'nothing of company A').toEqual([]);
  for (const [who, t] of [['employee', e], ['company A\'s HR', h]] as const) {
    const r = await get(t);
    expect.soft([r.status, r.body], `${who}: 403 Forbidden`).toEqual([403, FORBIDDEN]);
  }
  const none = await page.request.fetch(`${api}/v1/me/team`, { method: 'GET' });
  expect.soft(none.status(), 'no token at all: the API refuses it (401)').toBe(401);
});

// ---------------------------------------------------------------- this change against its base (git)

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
/** NH-380's own handler and spec are already in the merge base: a later card's pull request, where "this change touches no line of ..." no longer applies. */
function landed(base: string): boolean {
  try { git('cat-file', '-e', `${base}:pepla-web/e2e/acceptance/nh-380.spec.ts`); git('cat-file', '-e', `${base}:lambda/getMyTeam/index.mjs`); return true; } catch { return false; }
}
void stripComments;
