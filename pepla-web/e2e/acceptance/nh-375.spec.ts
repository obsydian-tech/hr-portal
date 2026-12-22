import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { load as yamlLoad } from 'js-yaml';
import { REPO, blocks, stripComments, tfFiles } from './support/infra-harness';
import { ON_DEV, expect, test } from './support/fixtures';
import { forgetSignIn } from './support/sign-in-again';
import { runPinsCheck } from './support/nh-413/pins-check';
import {
  A, ADD, B, CHECK, CORE, CURRENT, EMPLOYEES, HR_A, HR_B, HR_L, HR_NAME, ITEMS, L, NOW, PAUSED, ROUTES, TODAY, UPLOAD,
  active, after, awsCalls, call, caseRow, currentItem, currentPk, dynamo, itemOf, itemsOf, job, kindOf, left, line, logLines, logObjects, nothingWritten, pid, pk, plain, profile, queued, retried, row, rowsBody,
  rowsOf, run, save, saveQueued, streamEvents, tableReads, tableWrites, transactions, uploadEvent, uploadItem, uploadPk, user, words, world, personIdFor,
  type Caller, type Line, type P, type Row, type Run, type World,
} from './support/nh-375/world';

/**
 * NH-375 (ER-11) step A, lock nh-375: upload current staff, server half. Spec: onboarding-cards/specs/NH-375.md step A, AC-A1 to AC-A15 (spec
 * check passed after round 2). Contract the tests pin beyond the spec's words: cards/nh-375.md (T-375.x).
 *
 * AC-A1 to AC-A12 run the real code (lambda/peopleUpload and lambda/peopleUploadSave, with lambda/shared/people-items.mjs and the people
 * stream's own rule) once per call in a fresh Node process against a fake AWS (support/nh-375/world.ts): the saving job is handed the very
 * messages the first one put on the queue. AC-A13 reads the Terraform, OpenAPI, the walk rows and the declaration, and runs the pins and
 * permission checks on the pull request that brings the card in. AC-A15 runs scripts/ci/cleanup-dev-e2e.py against a fake boto3. Nothing reaches
 * AWS or any AI. They run once, at 1280, before merge. AC-A14 is the one dev test (the real queue, the two roles, the encrypted table and
 * company B), once per dev run at desktop.
 *
 * Expected on today's develop: every test fails (there is no upload route, no saving job, no clean-up of people).
 */
const once = (): void => test.skip(test.info().project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at 1280, before merge: it runs handlers, reads files or runs a script.');
const T = (n = 3) => test.setTimeout(n * 60_000);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const U1 = '0a375000-0000-4000-8000-000000000001';
const U2 = '0a375000-0000-4000-8000-000000000002';
const minutesAgo = (n: number, from = NOW) => new Date(Date.parse(from) - n * 60_000).toISOString();

/** The people already in company A for the checks: an Active, a Left, a Withdrawn and an On notice person (and one more Left and Withdrawn, who only serve as managers), with the emails below. */
const MAIL = (n: number) => `ayanda.${String(n).padStart(3, '0')}@sunbird-test.example`;
const ACTIVE1 = (): Row[] => active({ id: pid(1) });
const PEOPLE_A = (): Row[] => [...ACTIVE1(), ...left({ id: pid(2) }), ...active({ id: pid(3), status: 'WITHDRAWN' }), ...active({ id: pid(4), status: 'ON_NOTICE' }), ...left({ id: pid(5) }), ...active({ id: pid(6), status: 'WITHDRAWN' })];
const CASE_A = (): Row => row({ employee_id: 'emp-n375-case-a', email: 'onboarding.person@sunbird-test.example', tenant_id: A, stage: 'documents' });
/** Company A with the people above and one onboarding case; company B with a person and a case that hold the emails a file may also use. */
function companies(extra: Row[] = [], o: { env?: Record<string, unknown> } = {}): World {
  const bPerson = profile({ id: pid(50), tenant: B, first: 'Bongani', last: 'Companyb', email: 'shared.person@sunbird-test.example' });
  const bCase = row({ employee_id: 'emp-n375-case-b', email: 'case.b@sunbird-test.example', tenant_id: B, stage: 'documents' });
  return world([...PEOPLE_A(), bPerson, ...extra], { cases: [CASE_A(), bCase], extra: o.env });
}
/** The checks' answer for rows, as company A's HR. */
const check = (rows: Line[], w: World = companies(), caller: Caller | null = HR_A, o: Parameters<typeof call>[4] = {}): Run => call(CHECK, rowsBody(rows), w, caller, o);
const problemsOf = (r: Run): string[] => (r.body?.problems ?? []).map((p: any) => `${p.row}|${p.column}|${p.code}`).sort();
const chars = (n: number, c = 'x') => c.repeat(n);
/** A clean file of n rows (distinct emails, names and start dates). */
const clean = (n: number, from = 1): Line[] => Array.from({ length: n }, (_x, i) => line(from + i, { job_title: 'Baker', department: 'Kitchen', location: 'Rosebank', work_type: 'Permanent' }));

test.describe('NH-375 step A · upload current staff (server)', () => {
  // ------------------------------------------------------------------------------------------------ AC-A1
  test('AC-A1 Check finds every problem by row, column and code (required values, lengths, formats, dates, emergency contact, staff number, duplicates against the company\'s people, its onboarding cases and the file, managers), whole-file codes, at most 200 listed with the total; a clean file is ready with the people as read; nothing is written or queued', () => {
    once(); T(6);
    const w = companies([profile({ id: pid(7), email: 'Capital.Person@Sunbird-Test.Example' })]); // a person whose stored email has capitals: the file's lower case copy is still the same email (row 33)
    const rows: Line[] = [
      line(1, { first_name: '', last_name: '   ', email: '', start_date: '' }),
      line(2, { first_name: undefined }),
      line(3, { first_name: chars(101), last_name: chars(101), preferred_name: chars(101), job_title: chars(121), department: chars(121), location: chars(121), work_type: chars(61), address: chars(201), emergency_name: chars(101), emergency_phone: '082 555 0101', emergency_relationship: chars(51) }),
      line(4, { first_name: chars(100), last_name: chars(100), preferred_name: chars(100), job_title: chars(120), department: chars(120), location: chars(120), work_type: chars(60), address: chars(200), emergency_name: chars(100), emergency_phone: '+27 82 555 0102', emergency_relationship: chars(50) }),
      line(5, { email: 'not-an-email', personal_email: 'a@b' }),
      line(6, { phone: '081-234-5678', emergency_name: 'Nomsa', emergency_phone: '12345' }),
      line(7, { start_date: '31/02/2025' }), line(8, { start_date: '2026-12-22' }), line(9, { start_date: '1949-12-31' }),
      line(10, { emergency_name: 'Only Name' }), line(11, { emergency_phone: '082 555 0111' }),
      line(12, { staff_number: 'SB#1' }),
      line(13, { email: '  AYANDA.001@Sunbird-Test.example ' }), line(14, { email: MAIL(2) }), line(15, { email: MAIL(3) }), line(16, { email: 'Onboarding.Person@sunbird-test.example' }),
      line(17, { email: 'twice@sunbird-test.example' }), line(18, { email: ' TWICE@sunbird-test.example' }),
      line(19, { manager_email: 'THABO.19@sunbird-test.example' }), line(20, { manager_email: MAIL(5) }), line(21, { manager_email: MAIL(6) }), line(22, { manager_email: 'nobody@sunbird-test.example' }),
      line(23, { manager_email: 'thabo.24@sunbird-test.example' }), line(24, { manager_email: 'thabo.23@sunbird-test.example' }), line(25, { manager_email: 'thabo.23@sunbird-test.example' }),
      line(26, { staff_number: 'sb-0042' }), line(27, { staff_number: ' ab-1 ' }), line(28, { staff_number: 'AB-1' }),
      line(29, { manager_email: MAIL(1), email: 'with.good.manager@sunbird-test.example' }), line(30, { manager_email: MAIL(4), email: 'with.notice.manager@sunbird-test.example' }),
      line(31, { email: 'shared.person@sunbird-test.example' }), line(32, { email: 'case.b@sunbird-test.example' }), line(33, { email: 'capital.person@sunbird-test.example' }),
    ];
    const r = check(rows, w);
    expect(r.status, `check answers 200 (${JSON.stringify(r.body).slice(0, 200)}${r.error ? ` ${r.error.message.slice(0, 300)}` : ''})`).toBe(200);
    const want = [
      '1|first_name|REQUIRED', '1|last_name|REQUIRED', '1|email|REQUIRED', '1|start_date|REQUIRED', '2|first_name|REQUIRED',
      ...['first_name', 'last_name', 'preferred_name', 'job_title', 'department', 'location', 'work_type', 'address', 'emergency_name', 'emergency_relationship'].map((c) => `3|${c}|TOO_LONG`),
      '5|email|EMAIL_FORMAT', '5|personal_email|EMAIL_FORMAT', '6|phone|PHONE_FORMAT', '6|emergency_phone|PHONE_FORMAT',
      '7|start_date|DATE_FORMAT', '8|start_date|START_FUTURE', '9|start_date|START_TOO_OLD',
      '10|emergency_phone|EMERGENCY_INCOMPLETE', '11|emergency_name|EMERGENCY_INCOMPLETE', '12|staff_number|STAFF_NUMBER_FORMAT',
      '13|email|EMAIL_IN_PEOPLE', '33|email|EMAIL_IN_PEOPLE', '14|email|EMAIL_LEFT', '15|email|EMAIL_IN_PEOPLE', '16|email|EMAIL_IN_ONBOARDING', '17|email|EMAIL_TWICE', '18|email|EMAIL_TWICE',
      '19|manager_email|MANAGER_SELF', '20|manager_email|MANAGER_LEFT', '21|manager_email|MANAGER_LEFT', '22|manager_email|MANAGER_UNKNOWN',
      '23|manager_email|MANAGER_LOOP', '24|manager_email|MANAGER_LOOP',
      '26|staff_number|STAFF_NUMBER_TAKEN', '27|staff_number|STAFF_NUMBER_TWICE', '28|staff_number|STAFF_NUMBER_TWICE',
    ].sort();
    expect.soft(problemsOf(r), 'exactly these problems, each with its row, column and code (rows 4, 25, 29, 30, 31, 32 have none: the longest allowed values, a manager that leads into a loop but is not in it, an Active and an On notice manager, and emails that only another company holds)').toEqual(want);
    expect.soft([r.body?.ready, r.body?.total, r.body?.problems_total, r.body?.file_problems], 'not ready; 33 rows; the total of problems; no whole-file problem').toEqual([false, 33, want.length, []]);
    expect.soft(JSON.stringify(r.body).includes('Bongani') || JSON.stringify(r.body).includes('Companyb'), 'the answer never names company B\'s person').toBe(false);
    expect.soft(nothingWritten(r), 'check writes nothing and queues nothing').toEqual([]);
    expect.soft(awsCalls(r).filter((c) => c.service !== 'dynamodb').map((c) => `${c.service} ${c.op}`), 'check calls nothing but the tables').toEqual([]);

    // A clean file: ready, the people as read (first 50), dates as YYYY-MM-DD, emails lower case, the manager's display name.
    const ok = check([
      line(1, { first_name: ' Thabo ', last_name: 'Mokoena', preferred_name: 'TJ', email: '  Thabo.1@Sunbird-Test.Example ', start_date: '1/3/2025', job_title: 'Baker', department: 'Kitchen', manager_email: MAIL(1) }),
      line(2, { email: 'second@sunbird-test.example', start_date: '2024/12/05', manager_email: 'thabo.1@sunbird-test.example', job_title: 'Cook' }),
      line(3, { email: 'third@sunbird-test.example', start_date: '2023-06-30' }),
    ], w);
    expect.soft([ok.status, ok.body?.ready, ok.body?.total, ok.body?.problems, ok.body?.file_problems, ok.body?.problems_total ?? 0], 'a clean 3-row file is ready with no problem').toEqual([200, true, 3, [], [], 0]);
    expect.soft(ok.body?.people, 'the people as read').toEqual([
      { row: 1, name: 'TJ', email: 'thabo.1@sunbird-test.example', job_title: 'Baker', department: 'Kitchen', manager: 'Ayanda Dube001', start_date: '2025-03-01' },
      { row: 2, name: 'Thabo2 Mokoena2', email: 'second@sunbird-test.example', job_title: 'Cook', department: null, manager: 'TJ', start_date: '2024-12-05' },
      { row: 3, name: 'Thabo3 Mokoena3', email: 'third@sunbird-test.example', job_title: null, department: null, manager: null, start_date: '2023-06-30' },
    ]);
    expect.soft(nothingWritten(ok), 'a clean check writes nothing and queues nothing').toEqual([]);

    // Whole-file codes and the cap.
    const none = check([], w);
    expect.soft([none.status, none.body?.ready, none.body?.file_problems], 'no rows: NO_ROWS').toEqual([200, false, ['NO_ROWS']]);
    const many = check(Array.from({ length: 250 }, (_x, i) => line(i + 1, { first_name: '' })), w);
    expect.soft([many.body?.problems?.length, many.body?.problems_total, many.body?.ready], 'at most 200 problems listed, with the total').toEqual([200, 250, false]);
    const sixty = check(clean(60), w);
    expect.soft([sixty.body?.ready, sixty.body?.people?.length], 'the first 50 people come back').toEqual([true, 50]);
    expect.soft(sixty.body?.people?.map((p: any) => p.row), 'in file order').toEqual(Array.from({ length: 50 }, (_x, i) => i + 1));
    const crowd = (n: number) => world([...PEOPLE_A(), ...Array.from({ length: n }, (_x, i) => profile({ id: pid(1000 + i), email: `crowd.${i}@sunbird-test.example`, staff_number: undefined as any, extra: { staff_number: undefined } }))], { extra: { tablesOut: false } });
    const over = check(clean(20), crowd(4_988));
    expect.soft([over.body?.file_problems, over.body?.ready], 'a company of 4,994 people (6 + 4,988) and 20 more passes 5,000: TOO_MANY_PEOPLE').toEqual([['TOO_MANY_PEOPLE'], false]);
    const edge = check(clean(6), crowd(4_988));
    expect.soft([edge.body?.file_problems, edge.body?.ready], 'exactly 5,000 after the upload is allowed').toEqual([[], true]);
  });

  // ------------------------------------------------------------------------------------------------ AC-A2
  test('AC-A2 Dates: four written forms are read as one date, impossible dates are DATE_FORMAT, the day is South Africa\'s (not UTC), 1950-01-01 is the oldest allowed', () => {
    once(); T(4);
    const w = companies();
    const forms = ['2025-03-01', '2025/03/01', '01/03/2025', '1/3/2025'];
    const r = check(forms.map((d, i) => line(i + 1, { start_date: d })), w);
    expect.soft([r.body?.ready, (r.body?.people ?? []).map((p: any) => p.start_date)], 'the four forms are one date').toEqual([true, forms.map(() => '2025-03-01')]);
    const bad = check(['31/02/2025', '2025-13-01', '03-01-2025', '2025-02-30', '2025-3-1x', '1 March 2025'].map((d, i) => line(i + 1, { start_date: d })), w);
    expect.soft(problemsOf(bad), 'impossible or other forms are DATE_FORMAT').toEqual([1, 2, 3, 4, 5, 6].map((n) => `${n}|start_date|DATE_FORMAT`));
    const edge = (startDate: string, at: string) => check([line(1, { start_date: startDate })], w, HR_A, { at });
    expect.soft(problemsOf(edge('2026-12-22', '2026-12-21T21:59:59.000Z')), 'at 23:59:59 on 21 Dec in South Africa, 22 Dec is the future').toEqual(['1|start_date|START_FUTURE']);
    expect.soft(problemsOf(edge('2026-12-21', '2026-12-21T21:59:59.000Z')), 'and 21 Dec is today').toEqual([]);
    expect.soft(problemsOf(edge('2026-12-22', '2026-12-21T22:00:00.000Z')), 'at 22:00 UTC it is 22 Dec in South Africa: allowed').toEqual([]);
    expect.soft(problemsOf(edge('2026-12-22', '2026-12-21T22:30:00.000Z')), 'and half an hour later too').toEqual([]);
    expect.soft(problemsOf(edge('2026-12-23', '2026-12-21T22:30:00.000Z')), 'the day after is the future').toEqual(['1|start_date|START_FUTURE']);
    expect.soft(problemsOf(edge('1950-01-01', NOW)), '1950-01-01 is allowed').toEqual([]);
    expect.soft(problemsOf(edge('1949-12-31', NOW)), '1949-12-31 is START_TOO_OLD').toEqual(['1|start_date|START_TOO_OLD']);
  });

  // ------------------------------------------------------------------------------------------------ AC-A3
  test('AC-A3 Duplicates are the company\'s own: another company\'s person or onboarding case is no problem; the reads are one Query on by_company, one Query on the employees tenant-index, never a Scan of the people table; the Founding client\'s older onboarding rows (no company) are found by the company-filtered scan and only for it', () => {
    once(); T(4);
    const w = companies();
    const r = check([line(1, { email: 'shared.person@sunbird-test.example' }), line(2, { email: 'case.b@sunbird-test.example' }), line(3, { email: 'ayanda.001@sunbird-test.example' }), line(4, { email: 'onboarding.person@sunbird-test.example' })], w);
    expect.soft(problemsOf(r), 'only company A\'s own people and cases count').toEqual(['3|email|EMAIL_IN_PEOPLE', '4|email|EMAIL_IN_ONBOARDING']);
    const reads = tableReads(r).map((c) => `${c.op} ${c.input?.TableName} ${c.input?.IndexName ?? ''}`.trim());
    expect.soft(reads.filter((x) => x.startsWith('Scan')), 'no Scan at all for an ordinary company').toEqual([]);
    expect.soft(reads.some((x) => x === `Query ${CORE} by_company`), 'the people are read with a Query on by_company').toBe(true);
    expect.soft(reads.some((x) => x.startsWith(`Query ${EMPLOYEES}`) && x.endsWith('tenant-index')), 'the onboarding cases with a Query on the employees tenant-index').toBe(true);
    for (const c of tableReads(r).filter((x) => x.op === 'Query' && x.input?.TableName === CORE)) expect.soft(JSON.stringify(c.input), 'the people Query carries company A and nothing from B').toContain(A);
    expect.soft(JSON.stringify(tableReads(r)), 'company B is never named in a read').not.toContain(B);

    // The Founding client: an older onboarding row has no company at all.
    const old = row({ employee_id: 'emp-n375-old', email: 'old.case@founding-test.example' });
    const wl = world([], { cases: [old, row({ employee_id: 'emp-n375-b', email: 'b.case@founding-test.example', tenant_id: B })] });
    const env = { LEGACY_TENANT_ID: L };
    const l = check([line(1, { email: 'old.case@founding-test.example' }), line(2, { email: 'b.case@founding-test.example' })], wl, HR_L, { env });
    expect.soft(problemsOf(l), 'the Founding client finds its older row, and not company B\'s').toEqual(['1|email|EMAIL_IN_ONBOARDING']);
    expect.soft(tableReads(l).some((c) => c.op === 'Scan' && c.input?.TableName === EMPLOYEES), 'by a Scan of employees with the company filter').toBe(true);
    expect.soft(tableReads(l).some((c) => c.op === 'Scan' && c.input?.TableName === CORE), 'and still never a Scan of the people table').toBe(false);
    const a = check([line(1, { email: 'old.case@founding-test.example' })], wl, HR_A, { env });
    expect.soft(problemsOf(a), 'another company never sees the older row as its own').toEqual([]);
    expect.soft(tableReads(a).some((c) => c.op === 'Scan'), 'and does no Scan').toBe(false);
  });

  // ------------------------------------------------------------------------------------------------ AC-A4
  test('AC-A4 The body: only "rows", at most 1,000, only the template\'s keys with text values of at most 300 characters, at most 2 MB; company only from the token; each failure is a 400 with nothing read or written', () => {
    once(); T(6);
    const w = companies();
    const refused = (label: string, body: unknown, o: Parameters<typeof call>[4] = {}, code?: string) => {
      for (const route of [CHECK, ADD]) {
        const r = call(route, body, w, HR_A, o);
        expect.soft(r.status, `${label} (${route}): 400`).toBe(400);
        if (code) expect.soft(r.body?.error, `${label} (${route}): ${code}`).toBe(code);
        expect.soft(nothingWritten(r), `${label} (${route}): nothing written or queued`).toEqual([]);
      }
    };
    refused('a key outside the template (salary)', { rows: [{ ...line(1), salary: '100' }] });
    refused('id_number', { rows: [{ ...line(1), id_number: '8001015009087' }] });
    refused('bank_account', { rows: [{ ...line(1), bank_account: '123' }] });
    refused('a company in the body', { tenant_id: B, rows: [line(1)] });
    refused('a second top-level key', { rows: [line(1)], note: 'x' });
    refused('a number as a value', { rows: [{ ...line(1), first_name: 5 }] });
    refused('a list as a value', { rows: [{ ...line(1), first_name: ['a'] }] });
    refused('a value over 300 characters', { rows: [{ ...line(1), address: chars(301) }] });
    refused('a row that is not an object', { rows: ['x'] });
    refused('rows not a list', { rows: 'x' });
    refused('no row number', { rows: [{ first_name: 'A', last_name: 'B', email: 'a@b.example', start_date: '2025-03-01' }] });
    refused('row number 0', { rows: [line(0)] });
    refused('not JSON', undefined, { raw: '{not json' });
    refused('1,001 rows', { rows: Array.from({ length: 1001 }, (_x, i) => line(i + 1)) }, {});
    const fat = (n: number) => line(n, { first_name: chars(300), last_name: chars(300), preferred_name: chars(300), job_title: chars(300), department: chars(300), location: chars(300), work_type: chars(300), address: chars(300), emergency_name: chars(300), emergency_relationship: chars(300) });
    const big = call(CHECK, { rows: Array.from({ length: 800 }, (_x, i) => fat(i + 1)) }, w, HR_A);
    expect.soft([big.status, big.body?.error], '800 rows but more than 2 MB: 400 TOO_LARGE').toEqual([400, 'TOO_LARGE']);
    expect.soft(awsCalls(big), 'with no read at all').toEqual([]);
    const thousand = check(clean(1000), w);
    expect.soft([thousand.status, thousand.body?.total, thousand.body?.ready], '1,000 rows is allowed').toEqual([200, 1000, true]);
    // The company is the token's, whatever the query, header or path says.
    for (const route of ROUTES) {
      const sneaky = call(route, route === CURRENT ? undefined : rowsBody(clean(1)), w, HR_A, { query: { tenant_id: B }, headers: { 'x-tenant-id': B, tenant_id: B } });
      expect.soft(JSON.stringify(awsCalls(sneaky)), `${route}: a company named in the query or a header is ignored (reads, writes and messages)`).not.toContain(B);
      expect.soft(sneaky.status, `${route}: the call still answers`).toBe(route === ADD ? 202 : 200);
    }
  });

  // ------------------------------------------------------------------------------------------------ AC-A5
  test('AC-A5 Who: only HR of a company; everyone else, no caller, an access token, the Agent API and HR with no company get 403 with no read and no write; company B never sees company A\'s upload', () => {
    once(); T(6);
    const w = companies();
    const base = { sub: 'sub-n375-not-hr', email: 'kagiso@sunbird-test.example' };
    const notHr: [string, Caller | null, unknown?][] = [
      ['employee', { ...base, groups: ['employee'] }], ['manager', { ...base, groups: ['manager', 'perm-recruitment'] }], ['Administrator without HR', { ...base, groups: ['admin'] }],
      ['guest', { ...base, groups: ['guest'] }], ['no groups', { ...base, groups: [] }], ['an old TalentFlow HR group only', { ...base, groups: ['naleko-talentflow-hr'] }],
      ['an HR access token', { ...HR_A, token: 'access' }], ['no caller', null], ['the Agent API', null, { lambda: { actor: 'AGENT', tenant_id: A, scopes: ['people:write'] } }],
      ['HR with no company', { ...HR_A, tenant: null }],
    ];
    for (const route of ROUTES) {
      for (const [who, caller, authorizer] of notHr) {
        const r = call(route, route === CURRENT ? undefined : rowsBody(clean(1)), w, caller, { authorizer });
        expect.soft(r.status, `${route}, ${who}: 403`).toBe(403);
        expect.soft(awsCalls(r).map((c) => `${c.service} ${c.op}`), `${route}, ${who}: no read and no write at all`).toEqual([]);
      }
    }
    // Company B never sees A's upload.
    const started = call(ADD, rowsBody(clean(3)), w, HR_A, { env: {} });
    expect.soft(started.status, 'A starts an upload').toBe(202);
    const seenByB = call(CURRENT, undefined, after(started), HR_B);
    expect.soft([seenByB.status, seenByB.body?.upload ?? null, JSON.stringify(seenByB.body).includes(started.body?.upload_id ?? 'none')], 'B\'s current answer is empty and never names A\'s upload').toEqual([200, null, false]);
    const seenByA = call(CURRENT, undefined, after(started), HR_A);
    expect.soft([seenByA.status, seenByA.body?.upload?.upload_id], 'A sees its own').toEqual([200, started.body?.upload_id]);
    expect.soft(nothingWritten(seenByA), 'reading the current upload writes nothing').toEqual([]);
  });

  // ------------------------------------------------------------------------------------------------ AC-A6
  test('AC-A6 A paused company: check and add are 403 Company paused before any read or write; the current answer still works', () => {
    once(); T(3);
    const w = companies();
    const paused = { ...HR_A, paused: true };
    for (const route of [CHECK, ADD]) {
      const r = call(route, rowsBody(clean(2)), w, paused);
      expect.soft([r.status, r.body], `${route}: 403 Company paused`).toEqual([403, PAUSED]);
      expect.soft(awsCalls(r).map((c) => `${c.service} ${c.op}`), `${route}: nothing read, written or queued`).toEqual([]);
    }
    const cur = call(CURRENT, undefined, w, paused);
    expect.soft(cur.status, 'the current answer is a read and still answers').toBe(200);
  });

  // ------------------------------------------------------------------------------------------------ AC-A7
  /** 60 clean rows: row 1 has an existing person as manager and a messy email, row 2 has row 1 as manager. */
  const sixty = (): Line[] => [
    line(1, { first_name: ' Thabo ', preferred_name: 'TJ', email: '  Thabo.1@Sunbird-Test.Example ', start_date: '1/3/2025', manager_email: MAIL(1), phone: '082 555 0100', emergency_name: 'Nomsa', emergency_phone: '0825550101', job_title: 'Baker', department: 'Kitchen', location: 'Rosebank', work_type: 'Permanent', staff_number: ' sb-9001 ' }),
    line(2, { manager_email: 'thabo.1@sunbird-test.example' }),
    ...clean(58, 3),
  ];
  test('AC-A7 Add queues the batches: 202 with the counts; the UPLOAD and CURRENT items in one transaction before the first message; 25 rows per FIFO message with group and dedup ids; messages hold only what D-375.14 says; a file with a problem is 422 and writes nothing; a second upload while one runs is 409; a stuck one (over 30 minutes) is stopped and replaced', () => {
    once(); T(6);
    const w = companies();
    const r = call(ADD, rowsBody(sixty()), w, HR_A, { env: {} });
    const id = r.body?.upload_id as string;
    expect.soft([r.status, Object.keys(r.body ?? {}).sort(), r.body?.total, r.body?.queued_rows, UUID.test(id ?? '')], '202 with upload_id, total 60, queued_rows 60').toEqual([202, ['queued_rows', 'total', 'upload_id'], 60, 60, true]);
    const tx = transactions(r);
    expect.soft(tx.length, 'one transaction put the two items').toBe(1);
    const puts = (tx[0] ?? []).map((t: any) => t.Put).filter(Boolean);
    const up = puts.find((x: any) => x.Item?.pk?.S === uploadPk(A, id));
    const cur = puts.find((x: any) => x.Item?.pk?.S === currentPk(A));
    expect.soft(!!up && !!cur && (tx[0] ?? []).length === 2, 'the UPLOAD item and the CURRENT item, nothing else').toBe(true);
    expect.soft(plain(up?.Item), 'the UPLOAD item').toMatchObject({ kind: 'UPLOAD', tenant_id: A, upload_id: id, status: 'SAVING', total: 60, batches_total: 3, created_at: NOW, created_by: HR_A.sub });
    expect.soft(plain(cur?.Item), 'CURRENT').toMatchObject({ kind: 'UPLOAD_CURRENT', tenant_id: A, upload_id: id, running: true });
    expect.soft(/attribute_not_exists\(pk\)/.test(String(cur?.ConditionExpression)) && /running\s*=\s*:\w+/.test(String(cur?.ConditionExpression)) && /started_at\s*<\s*:\w+/.test(String(cur?.ConditionExpression)), 'CURRENT is put only if none, not running or stuck (30 minutes)').toBe(true);
    const itemText = JSON.stringify(plain(up?.Item));
    expect.soft(/Thabo|Mokoena|sunbird|@|0825550101|sb-9001/i.test(itemText), 'the UPLOAD item holds no name, email, phone or row data').toBe(false);
    const order = r.calls.map((c) => `${c.service}:${c.op}`);
    expect.soft(order.indexOf('dynamodb:TransactWriteItems') < order.indexOf('sqs:SendMessage'), 'the items are written before the first message is sent').toBe(true);
    const q = queued(r);
    expect.soft(q.map((x) => [x.group, x.dedup, x.body?.rows?.length]), 'three messages, group = upload id, dedup = id#n').toEqual([[id, `${id}#1`, 25], [id, `${id}#2`, 25], [id, `${id}#3`, 10]]);
    for (const [i, m] of q.entries()) {
      expect.soft(Object.keys(m.body).sort(), `message ${i + 1} holds exactly batch, rows, tenant_id, upload_id`).toEqual(['batch', 'rows', 'tenant_id', 'upload_id']);
      expect.soft([m.body.batch, m.body.tenant_id, m.body.upload_id], `message ${i + 1}: batch, company from the token, upload id`).toEqual([i + 1, A, id]);
      for (const rw of m.body.rows) {
        expect.soft(Object.keys(rw).every((k) => ['row', 'values', 'manager'].includes(k)), `row ${rw.row}: only row, values, manager (no person_id, changed_by, profile, job or batches_total)`).toBe(true);
        expect.soft(Object.keys(rw.values).some((k) => ['tenant_id', 'person_id', 'origin', 'changed_by', 'batches_total'].includes(k)), `row ${rw.row}: no bookkeeping key in values`).toBe(false);
      }
    }
    const r1 = q[0]!.body.rows[0], r2 = q[0]!.body.rows[1];
    expect.soft([r1.row, r1.values.first_name, r1.values.email, r1.values.start_date, r1.values.staff_number], 'row 1 as checked: trimmed, lower case email, YYYY-MM-DD, trimmed staff number').toEqual([1, 'Thabo', 'thabo.1@sunbird-test.example', '2025-03-01', 'sb-9001']);
    expect.soft(r1.manager?.person_id, 'row 1\'s manager is the existing person').toBe(pid(1));
    expect.soft(r2.manager?.row, 'row 2\'s manager is file row 1').toBe(1);
    expect.soft(r1.values.emergency_name === 'Nomsa' && r1.values.emergency_phone === '0825550101', 'the emergency contact keys').toBe(true);

    // A file with a problem: 422, nothing written or queued.
    const bad = call(ADD, rowsBody([...clean(5), line(6, { email: 'not-an-email' })]), w, HR_A);
    expect.soft([bad.status, problemsOf(bad)], 'a problem file is 422 with its problems').toEqual([422, ['6|email|EMAIL_FORMAT']]);
    expect.soft(nothingWritten(bad), 'and nothing is written or queued').toEqual([]);

    // One at a time.
    const second = call(ADD, rowsBody(clean(3, 100)), after(r), HR_A);
    expect.soft([second.status, second.body?.code], 'a second upload while one runs: 409 UPLOAD_RUNNING').toEqual([409, 'UPLOAD_RUNNING']);
    expect.soft([queued(second).length, JSON.stringify(second.tables) === JSON.stringify(after(r).tables)], 'nothing queued and no item changed').toEqual([0, true]);
    const other = call(ADD, rowsBody(clean(2, 200)), { ...after(r) }, HR_B);
    expect.soft(other.status, 'company B is not blocked by A\'s upload').toBe(202);

    // Stuck: 31 minutes is stopped and replaced, 29 minutes is still running.
    const old = call(ADD, rowsBody(clean(3)), w, HR_A, { at: minutesAgo(31) });
    const over = call(ADD, rowsBody(clean(3, 50)), after(old), HR_A, {});
    expect.soft(over.status, 'a start 31 minutes ago may be replaced').toBe(202);
    expect.soft([uploadItem(over, old.body.upload_id)?.status, currentItem(over)?.upload_id, currentItem(over)?.running], 'the old upload is STOPPED and CURRENT names the new one').toEqual(['STOPPED', over.body.upload_id, true]);
    const young = call(ADD, rowsBody(clean(3)), w, HR_A, { at: minutesAgo(29) });
    const refused = call(ADD, rowsBody(clean(3, 50)), after(young), HR_A, {});
    expect.soft([refused.status, refused.body?.code], 'a start 29 minutes ago is still running: 409').toEqual([409, 'UPLOAD_RUNNING']);
  });

  // ------------------------------------------------------------------------------------------------ AC-A8
  const saved60 = (): { r: Run; s: Run; id: string; created: string } => {
    const r = call(ADD, rowsBody(sixty()), companies(), HR_A);
    const s = saveQueued(r, after(r));
    return { r, s, id: r.body.upload_id, created: NOW };
  };
  test('AC-A8 Saving writes exactly what D-375.11 lists, per person in one transaction, with the ids D-375.10 works out; nothing but the people table is touched', () => {
    once(); T(6);
    const { r, s, id, created } = saved60();
    expect.soft(retried(s), 'the saver asks for no retry').toEqual([]);
    const profiles = rowsOf(s).filter((x) => x['kind']?.S === 'PROFILE' && x['upload_id']?.S === id);
    expect.soft(profiles.length, '60 people are saved').toBe(60);
    expect.soft(profiles.map((x) => x['person_id']!.S).sort(), 'with the person ids worked out from the upload id and the row').toEqual(Array.from({ length: 60 }, (_x, i) => personIdFor(id, i + 1, created)).sort());
    const txs = transactions(s).filter((t) => String(t[0]?.Put?.Item?.pk?.S).includes('#PERSON#'));
    expect.soft([txs.length, txs.every((t) => t.length === 3)], 'one transaction of three items per person').toEqual([60, true]);
    expect.soft(txs.every((t) => /attribute_not_exists\(pk\)/.test(String(t[0]?.Put?.ConditionExpression))), 'each guarded with attribute_not_exists(pk)').toBe(true);
    const p1 = personIdFor(id, 1, created), p2 = personIdFor(id, 2, created);
    const prof = itemOf(s, p1, 'PROFILE')!;
    expect.soft(prof, 'row 1\'s PROFILE').toMatchObject({
      kind: 'PROFILE', tenant_id: A, person_id: p1, origin: 'upload', changed_by: HR_A.sub, changed_at: NOW, first_name: 'Thabo', last_name: 'Mokoena1', preferred_name: 'TJ', work_email: 'thabo.1@sunbird-test.example',
      phone: '082 555 0100', status: 'ACTIVE', start_date: '2025-03-01', upload_id: id, staff_number: 'sb-9001', manager_id: pid(1), version: 1,
    });
    expect.soft(prof['emergency_contact']?.[0], 'the emergency contact').toMatchObject({ name: 'Nomsa', phone: '0825550101' });
    expect.soft(prof['mgr_key'], 'the manager key as NH-365 builds it').toBe(`TENANT#${A}#MGR#${pid(1)}`);
    expect.soft(itemsOf(s, p1, 'EMP')[0], 'EMP').toMatchObject({ start_date: '2025-03-01', source: 'upload', origin: 'upload', changed_by: HR_A.sub });
    const jobRow = itemsOf(s, p1, 'JOB');
    expect.soft(jobRow.length, 'one JOB').toBe(1);
    expect.soft(jobRow[0], 'JOB').toMatchObject({ effective_from: '2025-03-01', job_title: 'Baker', department: 'Kitchen', location: 'Rosebank', work_type: 'Permanent', manager_id: pid(1), manager_name: 'Ayanda Dube001', origin: 'upload' });
    expect.soft(rowsOf(s).find((x) => x['pk']?.S === pk(p1) && x['kind']?.S === 'JOB')?.['sk']?.S, 'JOB sequence 1').toBe('JOB#2025-03-01#1');
    expect.soft(itemOf(s, p2, 'PROFILE')?.['manager_id'], 'row 2\'s manager is row 1\'s worked-out person id').toBe(p1);
    expect.soft(itemOf(s, p2, 'PROFILE')?.['manager_name'], 'with its display name').toBe('TJ');
    const mine = rowsOf(s).filter((x) => x['pk']?.S?.startsWith(`TENANT#${A}#PERSON#`) && [p1, p2].some((p) => x['pk']!.S!.endsWith(p)));
    expect.soft(mine.map((x) => x['kind']?.S).sort(), 'only PROFILE, EMP and JOB for each person: no HIST, PAY, SECURE or OFFER').toEqual(['EMP', 'EMP', 'JOB', 'JOB', 'PROFILE', 'PROFILE']);
    const ours = new Set(profiles.map((x) => x['person_id']!.S));
    const text = JSON.stringify(rowsOf(s).filter((x) => ours.has(String(x['pk']?.S).split('#PERSON#')[1] ?? '')));
    expect.soft(/employee_id|user_sub|"due"|due_at|offer_id/.test(text), 'no employee_id, sign-in, due keys or offer link').toBe(false);
    expect.soft(awsCalls(s).filter((c) => c.service !== 'dynamodb').map((c) => `${c.service} ${c.op}`), 'nothing but DynamoDB is called: no email, no sign-in user, no queue, no event').toEqual([]);
    expect.soft(dynamo(s).filter((c) => c.input?.TableName === EMPLOYEES || JSON.stringify(c.input?.TransactItems ?? '').includes(EMPLOYEES)).length, 'the employees table is never touched').toBe(0);
    expect.soft(rowsOf(s, EMPLOYEES).length, 'and holds only the onboarding case it had').toBe(2);
  });

  // ------------------------------------------------------------------------------------------------ AC-A9
  test('AC-A9 Retries: the same message twice saves and counts once; a crash after the people were saved and before they were counted is mended by the retry; another upload\'s person at the same key is a failed row', () => {
    once(); T(6);
    const r = call(ADD, rowsBody(clean(60)), companies(), HR_A);
    const id = r.body.upload_id as string;
    const q = queued(r);
    const m1 = { body: q[0]!.body, group: id, id: 'nh375-m1' };
    const first = save([m1], after(r));
    const twice = save([m1], after(first));
    expect.soft(retried(twice), 'no retry asked').toEqual([]);
    expect.soft([uploadItem(twice, id)?.saved, uploadItem(twice, id)?.failed, rowsOf(twice).filter((x) => x['kind']?.S === 'PROFILE' && x['upload_id']?.S === id).length], 'saved 25, failed 0, 25 people: counted once').toEqual([25, 0, 25]);
    const rest = save([{ body: q[1]!.body, group: id, id: 'nh375-m2' }, { body: q[2]!.body, group: id, id: 'nh375-m3' }], after(twice));
    expect.soft([uploadItem(rest, id)?.status, uploadItem(rest, id)?.saved, currentItem(rest)?.running], 'all three batches: SAVED, 60, not running').toEqual(['SAVED', 60, false]);

    // Crash after the save, before the count: the people are in, the batch is not counted; the retry counts it and finishes.
    const one = call(ADD, rowsBody(clean(10)), companies(), HR_A);
    const oid = one.body.upload_id as string;
    const crash = save([{ body: queued(one)[0]!.body, group: oid, id: 'nh375-c1' }], { ...after(one), extra: { fail: { service: 'dynamodb', ops: ['UpdateItem'], nth: 1, message: 'the count failed' } } });
    expect.soft(retried(crash), 'the failed count asks for a retry').toEqual(['nh375-c1']);
    expect.soft([rowsOf(crash).filter((x) => x['kind']?.S === 'PROFILE' && x['upload_id']?.S === oid).length, uploadItem(crash, oid)?.saved ?? 0], 'ten people are in, none counted').toEqual([10, 0]);
    const again = save([{ body: queued(one)[0]!.body, group: oid, id: 'nh375-c1' }], { tables: crash.tables, users: [] });
    expect.soft(retried(again), 'the retry goes through').toEqual([]);
    expect.soft([uploadItem(again, oid)?.status, uploadItem(again, oid)?.saved, uploadItem(again, oid)?.failed, rowsOf(again).filter((x) => x['kind']?.S === 'PROFILE' && x['upload_id']?.S === oid).length, currentItem(again)?.running], 'counted as saved once, upload finished').toEqual(['SAVED', 10, 0, 10, false]);

    // Counted but not finished (the finish step failed): the retry finishes it.
    const two = call(ADD, rowsBody(clean(10)), companies(), HR_A);
    const tid = two.body.upload_id as string;
    const m = { body: queued(two)[0]!.body, group: tid, id: 'nh375-f1' };
    const nofinish = save([m], { ...after(two), extra: { fail: { service: 'dynamodb', ops: ['TransactWriteItems'], nth: 11, message: 'the finish failed' } } });
    const done = save([m], { tables: nofinish.tables, users: [] });
    expect.soft([uploadItem(done, tid)?.status, currentItem(done)?.running, uploadItem(done, tid)?.saved], 'a batch already counted still finishes the upload on its retry (once, with the right count)').toEqual(['SAVED', false, 10]);

    // Someone else's person already at the row's key: a failed row, not saved.
    const clash = call(ADD, rowsBody(clean(3)), companies(), HR_A);
    const cid = clash.body.upload_id as string;
    const key = personIdFor(cid, 2, NOW);
    const planted = world([...PEOPLE_A(), ...active({ id: key, email: 'someone.else@sunbird-test.example' })], { cases: [CASE_A()] });
    const mixed = save([{ body: queued(clash)[0]!.body, group: cid }], { tables: { ...after(clash).tables, [CORE]: [...after(clash).tables[CORE]!, ...planted.tables[CORE]!.filter((x) => x['pk']!.S!.endsWith(key))] }, users: [] });
    expect.soft([uploadItem(mixed, cid)?.saved, uploadItem(mixed, cid)?.failed, uploadItem(mixed, cid)?.failed_rows, uploadItem(mixed, cid)?.status], 'row 2 failed, 2 saved, SAVED_WITH_PROBLEMS').toEqual([2, 1, [2], 'SAVED_WITH_PROBLEMS']);
  });

  // ------------------------------------------------------------------------------------------------ AC-A10
  const started = (n = 60, w: World = companies(), o: Parameters<typeof call>[4] = {}): Run => call(ADD, rowsBody(clean(n)), w, HR_A, o);
  const msg = (r: Run, i = 0): { body: any; group: string; id: string } => ({ body: queued(r)[i]!.body, group: r.body.upload_id, id: `nh375-t${i + 1}` });
  const people = (r: Run | World, id: string, t = A): number => rowsOf(r).filter((x) => x['kind']?.S === 'PROFILE' && x['upload_id']?.S === id && x['tenant_id']?.S === t).length;
  test('AC-A10 Finish and failures: SAVED with finished_at and CURRENT not running; a bad row is a failed row and the rest are saved; tampered messages write nothing wrong; throttling counts nothing; a partial queue ends STOPPED in either order; a stuck upload is shown STOPPED and a late message is dropped', () => {
    once(); T(8);
    // Finish.
    const r = started();
    const s = saveQueued(r, after(r));
    const id = r.body.upload_id as string;
    expect.soft([uploadItem(s, id)?.status, uploadItem(s, id)?.saved, uploadItem(s, id)?.failed, uploadItem(s, id)?.finished_at, currentItem(s)?.running], 'SAVED, 60, 0 failed, finished_at, CURRENT not running').toEqual(['SAVED', 60, 0, NOW, false]);
    const cur = call(CURRENT, undefined, after(s), HR_A);
    expect.soft(cur.body?.upload, 'the current answer after the end').toMatchObject({ upload_id: id, status: 'SAVED', total: 60, saved: 60, failed: 0, failed_rows: [], created_by_name: HR_NAME, finished_at: NOW });

    // A row that fails in the saver is a failed row; the others are saved.
    const bad = started(10);
    const m = msg(bad);
    m.body.rows[2].values.first_name = chars(101);
    m.body.rows[4].values.email = 'not-an-email';
    m.body.rows[6].values.start_date = '2025-02-30';
    m.body.rows[7].values.tenant_id = B; // not a template value
    m.body.rows[8].values.person_id = pid(77);
    m.body.rows[9].values.changed_by = 'someone-else';
    const sb = save([m], after(bad));
    const bid = bad.body.upload_id as string;
    expect.soft(retried(sb), 'no throw out of the batch').toEqual([]);
    expect.soft([uploadItem(sb, bid)?.status, uploadItem(sb, bid)?.saved, uploadItem(sb, bid)?.failed, [...(uploadItem(sb, bid)?.failed_rows ?? [])].sort((x: number, y: number) => x - y)], 'SAVED_WITH_PROBLEMS, 4 saved, 6 failed rows listed').toEqual(['SAVED_WITH_PROBLEMS', 4, 6, [3, 5, 7, 8, 9, 10]]);
    expect.soft([people(sb, bid), people(sb, bid, B), itemOf(sb, pid(77), 'PROFILE'), rowsOf(sb).some((x) => x['changed_by']?.S === 'someone-else')], 'no person under company B, none with the message\'s person id or changed_by').toEqual([4, 0, undefined, false]);
    expect.soft(rowsOf(sb).some((x) => x['tenant_id']?.S === B && x['pk']?.S?.includes('#PERSON#') && x['pk']?.S?.includes(personIdFor(bid, 1, NOW))), 'nothing written under B\'s key').toBe(false);

    // Messages the saver must refuse: dropped, no write, not retried.
    const base = started(5);
    const bidd = base.body.upload_id as string;
    const good = msg(base).body;
    const refusals: [string, unknown][] = [
      ['an unknown upload', { ...good, upload_id: U2 }],
      ['another company named in the message', { ...good, tenant_id: B }],
      ['a bad company id', { ...good, tenant_id: 'ten_x' }],
      ['a bad upload id', { ...good, upload_id: 'not-a-uuid' }],
      ['not JSON', '{nope'],
      ['no rows', { ...good, rows: undefined }],
      ['a batch that is not a number', { ...good, batch: 'x' }],
    ];
    for (const [label, body] of refusals) {
      const x = save([{ body, group: bidd, id: 'nh375-x' }], after(base));
      expect.soft(retried(x), `${label}: not retried`).toEqual([]);
      expect.soft(JSON.stringify(x.tables) === JSON.stringify(after(base).tables), `${label}: nothing written`).toBe(true);
      expect.soft(words(x).includes('UPLOAD_MESSAGE_REFUSED'), `${label}: UPLOAD_MESSAGE_REFUSED is logged`).toBe(true);
    }
    // An upload that is not SAVING: dropped.
    const stopped = { ...after(base), tables: { ...after(base).tables, [CORE]: after(base).tables[CORE]!.map((x) => (x['pk']?.S === uploadPk(A, bidd) ? { ...x, status: { S: 'STOPPED' } } : x)) } };
    const late = save([{ body: good, group: bidd }], stopped);
    expect.soft([people(late, bidd), words(late).includes('UPLOAD_MESSAGE_REFUSED')], 'a message for an upload already STOPPED writes nothing').toEqual([0, true]);
    // The message's own batches_total is never used.
    const total = save([{ body: { ...good, batches_total: 99 }, group: bidd }], after(base));
    expect.soft([uploadItem(total, bidd)?.status, people(total, bidd)], 'a batches_total in a message is ignored: the upload still finishes on its own count').toEqual(['SAVED', 5]);
    // Company B's upload, company A named in the message: the item's company wins (refused).
    const bw = call(ADD, rowsBody(clean(2, 300)), companies(), HR_B);
    const crossed = save([{ body: { ...queued(bw)[0]!.body, tenant_id: A }, group: bw.body.upload_id }], after(bw));
    expect.soft([people(crossed, bw.body.upload_id, A), people(crossed, bw.body.upload_id, B)], 'a message for B\'s upload naming A writes nothing for A or B').toEqual([0, 0]);

    // Throttling fails the whole message and counts nothing.
    const th = started(10);
    const t1 = save([msg(th)], { ...after(th), extra: { fail: { service: 'dynamodb', ops: ['TransactWriteItems'], nth: 3, message: 'Rate exceeded', name: 'ThrottlingException' } } });
    expect.soft(retried(t1), 'the message is handed back to the queue').toEqual(['nh375-t1']);
    expect.soft([uploadItem(t1, th.body.upload_id)?.saved ?? 0, uploadItem(t1, th.body.upload_id)?.done_batches ?? null], 'and nothing is counted').toEqual([0, null]);

    // Manager who left between check and save: saved without manager, counted as dropped.
    const mg = call(ADD, rowsBody([line(1, { manager_email: MAIL(1) }), ...clean(2, 2)]), companies(), HR_A);
    const gone = { ...after(mg), tables: { ...after(mg).tables, [CORE]: after(mg).tables[CORE]!.map((x) => (x['pk']?.S === pk(pid(1)) && x['sk']?.S === 'PROFILE' ? { ...x, status: { S: 'LEFT' } } : x)) } };
    const sm = save([msg(mg)], gone);
    const mid = personIdFor(mg.body.upload_id, 1, NOW);
    expect.soft([itemOf(sm, mid, 'PROFILE')?.['manager_id'] ?? null, people(sm, mg.body.upload_id), JSON.stringify([logObjects(sm), uploadItem(sm, mg.body.upload_id)]).includes('"manager_dropped":1')], 'row 1 saved without its manager, and the drop is counted').toEqual([null, 3, true]);
    // A manager from another company is dropped the same way.
    const bm = { ...after(mg), tables: { ...after(mg).tables, [CORE]: [...after(mg).tables[CORE]!, ...active({ id: pid(88), tenant: B, first: 'Bongani', last: 'Companyb', email: 'b.manager@mokoena-test.example' })] } };
    const crossMsg = msg(mg); crossMsg.body.rows[0].manager = { person_id: pid(88), name: 'Bongani Companyb' };
    const sx = save([crossMsg], bm);
    expect.soft(itemOf(sx, personIdFor(mg.body.upload_id, 1, NOW), 'PROFILE')?.['manager_id'] ?? null, 'a manager of another company is never used').toBe(null);

    // Partial queue: 2 of 3 batches, in both orders.
    const extra = { uuids: [U1], sqsRefuse: { dedupEndsWith: ['#3'] } };
    const wPartial = (): World => ({ ...companies(), extra });
    const p1 = call(ADD, rowsBody(clean(60)), wPartial(), HR_A);
    expect.soft([p1.status, p1.body?.upload_id, p1.body?.total, p1.body?.queued_rows], 'two of three batches queued: 202 with queued_rows 50').toEqual([202, U1, 60, 50]);
    const p1s = save(queued(p1).map((q, i) => ({ body: q.body, group: q.group, id: `p${i}` })), after(p1));
    expect.soft([uploadItem(p1s, U1)?.status, currentItem(p1s)?.running, uploadItem(p1s, U1)?.saved], 'savers after the lowering: STOPPED, CURRENT not running, 50 saved').toEqual(['STOPPED', false, 50]);
    // Savers first: the world where both batches were saved against the original count, then the lowering.
    const full = call(ADD, rowsBody(clean(60)), { ...companies(), extra: { uuids: [U1] } }, HR_A);
    const savedFirst = save(queued(full).slice(0, 2).map((q, i) => ({ body: q.body, group: q.group, id: `q${i}` })), after(full));
    const p2 = call(ADD, rowsBody(clean(60)), { ...companies(), extra: { ...extra, landAfterQueue: { tables: { [CORE]: savedFirst.tables[CORE] } } } }, HR_A);
    expect.soft([p2.status, p2.body?.queued_rows], 'the same partial queue with the savers first: 202, 50').toEqual([202, 50]);
    expect.soft([uploadItem(p2, U1)?.status, currentItem(p2)?.running, uploadItem(p2, U1)?.saved], 'the lowering finds both batches done and ends STOPPED, CURRENT not running').toEqual(['STOPPED', false, 50]);
    // None queued: 503, STOPPED, not running.
    const none = call(ADD, rowsBody(clean(30)), { ...companies(), extra: { uuids: [U1], sqsRefuse: { dedupEndsWith: ['#1', '#2'] } } }, HR_A);
    expect.soft([none.status, uploadItem(none, U1)?.status, currentItem(none)?.running], 'nothing could be queued: 503, STOPPED, not running').toEqual([503, 'STOPPED', false]);

    // Stuck: shown STOPPED with a flag, nothing written by the read.
    const old = started(30, companies(), { at: minutesAgo(31) });
    const seen = call(CURRENT, undefined, after(old), HR_A);
    expect.soft([seen.body?.upload?.status, seen.body?.upload?.stuck, nothingWritten(seen)], 'a SAVING upload 31 minutes old is answered STOPPED, stuck, and the read writes nothing').toEqual(['STOPPED', true, []]);
    const young = started(30, companies(), { at: minutesAgo(29) });
    expect.soft([call(CURRENT, undefined, after(young), HR_A).body?.upload?.status], 'at 29 minutes it is still SAVING').toEqual(['SAVING']);
    const over = call(ADD, rowsBody(clean(3, 400)), after(old), HR_A);
    const lateMsg = save([msg(old)], after(over));
    expect.soft([people(lateMsg, old.body.upload_id), words(lateMsg).includes('UPLOAD_MESSAGE_REFUSED')], 'a late message of the replaced upload writes nothing').toEqual([0, true]);
  });

  // ------------------------------------------------------------------------------------------------ AC-A11
  test('AC-A11 Store rules: people-items accepts a UUID upload_id on a PROFILE, refuses another, and a profile update cannot set it; the stream makes person.created and job.changed for an uploaded person (origin upload, actor the HR person) and nothing for the UPLOAD items', () => {
    once(); T(4);
    const code = `import(${JSON.stringify(ITEMS)}).then((m) => {
      const out = {};
      const input = { tenant_id: ${JSON.stringify(A)}, person_id: ${JSON.stringify(pid(9))}, origin: 'upload', changed_by: 'sub-hr', changed_at: ${JSON.stringify(NOW)} };
      const parts = (u) => ({ profile: { first_name: 'Thabo', last_name: 'Mokoena', status: 'ACTIVE', start_date: '2025-03-01', ...(u === undefined ? {} : { upload_id: u }) }, employment: { start_date: '2025-03-01', source: 'upload' }, job: { effective_from: '2025-03-01', seq: 1 } });
      const tryIt = (k, f) => { try { const r = f(); out[k] = r && r.TransactItems ? r.TransactItems[0].Put?.Item?.upload_id?.S ?? 'ok' : 'ok'; } catch (e) { out[k] = 'refused: ' + String(e.message).slice(0, 80); } };
      tryIt('uuid', () => m.newPersonCommand('t', input, parts(${JSON.stringify(U1)})));
      tryIt('none', () => m.newPersonCommand('t', input, parts(undefined)));
      tryIt('notUuid', () => m.newPersonCommand('t', input, parts('not-a-uuid')));
      tryIt('empty', () => m.newPersonCommand('t', input, parts('')));
      tryIt('update', () => m.profileUpdateCommand('t', input, { expected_version: 1, set: { upload_id: ${JSON.stringify(U1)} } }));
      tryIt('phone', () => m.profileUpdateCommand('t', input, { expected_version: 1, set: { phone: '082 555 0100' } }));
      process.stdout.write(JSON.stringify(out));
    });`;
    const o = spawnSync(process.execPath, ['-e', code], { encoding: 'utf8' });
    expect(o.status, `the store module runs: ${o.stderr?.slice(0, 300)}`).toBe(0);
    const res = JSON.parse(o.stdout);
    expect.soft(res.uuid, 'a UUID upload_id is accepted and kept').toBe(U1);
    expect.soft(res.none, 'no upload_id is fine').toBe('ok');
    expect.soft([res.notUuid, res.empty].every((x: string) => x.startsWith('refused')), 'anything else is refused').toBe(true);
    expect.soft(res.update.startsWith('refused'), 'a profile update cannot set upload_id').toBe(true);
    expect.soft(res.phone, 'other profile updates are unchanged').toBe('ok');

    const r = started(5);
    const s = saveQueued(r, after(r));
    const ev = streamEvents(s);
    const created = ev.filter((e) => e.detailType === 'person.created');
    expect.soft(created.length, 'one person.created for each uploaded person').toBe(5);
    expect.soft(created.every((e) => e.detail?.origin === 'upload' && (e.detail?.actor === HR_A.sub || e.detail?.changed_by === HR_A.sub)), 'origin upload, the HR person as actor').toBe(true);
    expect.soft(ev.filter((e) => e.detailType === 'job.changed').length, 'and one job.changed each').toBe(5);
    expect.soft(ev.length, 'nothing else, and nothing for the UPLOAD or CURRENT items').toBe(10);
  });

  // ------------------------------------------------------------------------------------------------ AC-A12
  test('AC-A12 Logs: no name, email, phone, address, emergency contact or staff number from the file appears in any log line of check, add, save, current or a refused message', () => {
    once(); T(6);
    const rich = (n: number, o: Record<string, string> = {}): Line => line(n, { first_name: 'Zodwa', last_name: 'Qwabe', preferred_name: 'Zozo', email: `zodwa.${n}@private-test.example`, personal_email: `zodwa.home${n}@private-test.example`, phone: '083 111 2222', address: '14 Marula Crescent, Parkhurst', emergency_name: 'Mpho Qwabe', emergency_phone: '0831112299', emergency_relationship: 'Sister', staff_number: `QW-${n}00`, ...o });
    const secrets = ['Zodwa', 'Qwabe', 'Zozo', 'private-test.example', '083 111 2222', 'Marula', 'Mpho', '0831112299', 'Sister', 'QW-'];
    const w = companies();
    const runs: [string, Run][] = [];
    runs.push(['check', check([rich(1), rich(2, { email: 'broken' })], w)]);
    runs.push(['check (clean)', check([rich(1), rich(2)], w)]);
    const add = call(ADD, rowsBody([rich(1), rich(2), rich(3, { manager_email: 'zodwa.1@private-test.example' })]), w, HR_A);
    runs.push(['add', add]);
    runs.push(['add (409)', call(ADD, rowsBody([rich(1)]), after(add), HR_A)]);
    runs.push(['add (422)', call(ADD, rowsBody([rich(1, { email: 'broken' })]), w, HR_A)]);
    const sv = saveQueued(add, after(add));
    runs.push(['save', sv]);
    runs.push(['save again', saveQueued(add, after(sv))]);
    const tampered = msg(add); tampered.body.rows[0].values.first_name = chars(101); tampered.body.rows[1].values.tenant_id = B;
    runs.push(['save (bad rows)', save([tampered], after(add))]);
    runs.push(['save (refused)', save([{ body: { ...queued(add)[0]!.body, tenant_id: B }, group: add.body.upload_id }], after(add))]);
    runs.push(['save (throttled)', save([msg(add)], { ...after(add), extra: { fail: { service: 'dynamodb', ops: ['TransactWriteItems'], nth: 1, message: 'Zodwa Qwabe could not be saved', name: 'ThrottlingException' } } })]);
    runs.push(['current', call(CURRENT, undefined, after(sv), HR_A)]);
    runs.push(['too large', call(CHECK, undefined, w, HR_A, { raw: JSON.stringify({ rows: [rich(1, { address: chars(300) })] }) + ' '.repeat(2_100_000) })]);
    runs.push(['db error on check', check([rich(1)], { ...w, extra: { fail: { service: 'dynamodb', ops: ['Query'], message: 'Zodwa Qwabe zodwa.1@private-test.example' } } })]);
    for (const [label, r] of runs) {
      const text = logLines(r).join('\n');
      for (const sct of secrets) expect.soft(text.includes(sct), `${label}: no "${sct}" in any log line`).toBe(false);
      expect.soft(JSON.stringify(r.body ?? '').includes('Qwabe') && label.startsWith('db error'), `${label}: the error answer does not repeat the cause`).toBe(false);
    }
    expect.soft(runs.some(([, r]) => logLines(r).length > 0), 'something is logged (the test looks at real lines)').toBe(true);
  });

  // ------------------------------------------------------------------------------------------------ AC-A13
  test('AC-A13 Infrastructure: two functions with their own roles holding exactly the lines of AC-A13 (the upload role reaches only UPLOAD items by key, Queries only by_company, Scans only employees, sends to the queue; the saver reads and writes core-people and receives from the queue; no delete, batch write, condition check or wildcard); FIFO queue and dead-letter queue with SSE-SQS, redrive 3, 4 days; one mapping with batch size 1 and 2 at once; the alarm; three JWT routes on one integration; settings; OpenAPI; walk rows; the declaration; on the landing pull request nothing else changed and the pins and permission checks pass', () => {
    once(); T(10);
    const all = blocks(tfFiles(), 'resource');
    const pins = (...a: string[]) => JSON.parse(execFileSync('node', [join(__dirname, 'support', 'pins', 'pins.mjs'), 'iam', '--root', REPO, ...a], { cwd: REPO, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }));
    const iam = pins();
    const LOG = (n: string) => `arn:aws:logs:\${var.aws_region}:\${var.aws_account_id}:log-group:/aws/lambda/${n}:*`;
    const VIA = 'dynamodb.${var.aws_region}.amazonaws.com';
    /** A pinned line as [effect action resource, its condition parsed (or null)]. */
    const split = (l: string): [string, any] => { const m = /^((?:Allow|Deny) \S+ \S+) (null|\{.*\})$/.exec(l); return m ? [m[1]!, m[2] === 'null' ? null : JSON.parse(m[2]!)] : [l, 'unreadable']; };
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
      const lines = (iam.owners[owners[0]!].lines ?? []).filter((l: string) => /^(Allow|Deny) /.test(l)).map(split);
      const raw = (iam.owners[owners[0]!].lines ?? []).filter((l: string) => /^(Allow|Deny) /.test(l)).sort() as string[];
      return { fn: fn!, fb, roleLabel, lines, raw, heads: lines.map((x: [string, any]) => x[0]).sort() as string[], settings, cond: (head: string) => lines.filter((x: [string, any]) => x[0] === head).map((x: [string, any]) => x[1]) };
    };
    const queueOf = (name: string) => all.find((b) => b.labels[0] === 'aws_sqs_queue' && new RegExp(`name\\s*=\\s*"${name}"`).test(b.body));
    const queue = queueOf('naleko-people-upload.fifo');
    const dlq = queueOf('naleko-people-upload-dlq.fifo');
    expect(!!queue && !!dlq, 'the FIFO queue and its dead-letter queue exist').toBe(true);
    const qLabel = queue!.labels[1]!;
    const QARN = `aws_sqs_queue.${qLabel}.arn`;
    const KMSHEAD = (a: string) => `Allow kms:${a} module.kms_pii.key_arn`;

    const up = roleOf('peopleUpload');
    expect.soft(up.heads, 'peopleUpload: exactly these lines (no Delete, BatchWrite, ConditionCheckItem, wildcard or other Scan)').toEqual([
      'Allow dynamodb:GetItem aws_dynamodb_table.core_people.arn', 'Allow dynamodb:PutItem aws_dynamodb_table.core_people.arn', 'Allow dynamodb:UpdateItem aws_dynamodb_table.core_people.arn',
      'Allow dynamodb:Query ${aws_dynamodb_table.core_people.arn}/index/by_company', 'Allow dynamodb:Query ${aws_dynamodb_table.employees.arn}/index/tenant-index', 'Allow dynamodb:Scan aws_dynamodb_table.employees.arn',
      KMSHEAD('Decrypt'), KMSHEAD('DescribeKey'), KMSHEAD('GenerateDataKey'),
      `Allow logs:CreateLogStream ${LOG('peopleUpload')}`, `Allow logs:PutLogEvents ${LOG('peopleUpload')}`, `Allow sqs:SendMessage ${QARN}`, 'Allow xray:PutTelemetryRecords *', 'Allow xray:PutTraceSegments *',
    ].sort());
    for (const a of ['GetItem', 'PutItem', 'UpdateItem']) {
      expect.soft(up.cond(`Allow dynamodb:${a} aws_dynamodb_table.core_people.arn`), `peopleUpload: ${a} on the people table only for UPLOAD items by key`).toEqual([{ 'ForAllValues:StringLike': { 'dynamodb:LeadingKeys': ['TENANT#*#UPLOAD#*'] } }]);
    }
    for (const a of ['Decrypt', 'DescribeKey', 'GenerateDataKey']) {
      const c = up.cond(KMSHEAD(a))[0] ?? {};
      const names = [].concat(c?.StringEquals?.['kms:EncryptionContext:aws:dynamodb:tableName'] ?? []).sort();
      expect.soft([c?.StringEquals?.['kms:ViaService'], names], `peopleUpload: kms:${a} only through DynamoDB and only for the people and employees tables`).toEqual([VIA, ['aws_dynamodb_table.core_people.name', 'aws_dynamodb_table.employees.name']]);
    }
    expect.soft({ CORE_PEOPLE_TABLE: up.settings['CORE_PEOPLE_TABLE'], EMPLOYEES_TABLE: up.settings['EMPLOYEES_TABLE'], UPLOAD_QUEUE_URL: up.settings['UPLOAD_QUEUE_URL'], LEGACY_TENANT_ID: up.settings['LEGACY_TENANT_ID'] }, 'peopleUpload settings')
      .toEqual({ CORE_PEOPLE_TABLE: 'aws_dynamodb_table.core_people.name', EMPLOYEES_TABLE: 'aws_dynamodb_table.employees.name', UPLOAD_QUEUE_URL: `aws_sqs_queue.${qLabel}.url`, LEGACY_TENANT_ID: 'var.legacy_tenant_id' });
    expect.soft([/timeout\s*=\s*30\b/.test(up.fb), /memory_size\s*=\s*512\b/.test(up.fb)], 'peopleUpload: timeout 30 s, 512 MB').toEqual([true, true]);

    const sv = roleOf('peopleUploadSave');
    // The older locks leave step A's things out by exact label (child lock nh-375.1): the labels are fixed.
    expect.soft([up.fn.labels[1], sv.fn.labels[1], up.roleLabel, sv.roleLabel, qLabel, dlq!.labels[1]], 'the labels the older locks leave out: people_upload, people_upload_save, their roles, people_upload, people_upload_dlq').toEqual(['people_upload', 'people_upload_save', 'people_upload', 'people_upload_save', 'people_upload', 'people_upload_dlq']);
    expect.soft(sv.heads, 'peopleUploadSave: exactly these lines').toEqual([
      'Allow dynamodb:GetItem aws_dynamodb_table.core_people.arn', 'Allow dynamodb:PutItem aws_dynamodb_table.core_people.arn', 'Allow dynamodb:UpdateItem aws_dynamodb_table.core_people.arn',
      KMSHEAD('Decrypt'), KMSHEAD('DescribeKey'), KMSHEAD('GenerateDataKey'),
      `Allow logs:CreateLogStream ${LOG('peopleUploadSave')}`, `Allow logs:PutLogEvents ${LOG('peopleUploadSave')}`,
      `Allow sqs:DeleteMessage ${QARN}`, `Allow sqs:GetQueueAttributes ${QARN}`, `Allow sqs:ReceiveMessage ${QARN}`, 'Allow xray:PutTelemetryRecords *', 'Allow xray:PutTraceSegments *',
    ].sort());
    for (const a of ['Decrypt', 'DescribeKey', 'GenerateDataKey']) {
      const c = sv.cond(KMSHEAD(a))[0] ?? {};
      const names = [].concat(c?.StringEquals?.['kms:EncryptionContext:aws:dynamodb:tableName'] ?? []);
      expect.soft([c?.StringEquals?.['kms:ViaService'], names], `peopleUploadSave: kms:${a} only through DynamoDB and only for the people table`).toEqual([VIA, ['aws_dynamodb_table.core_people.name']]);
    }
    for (const [label, role] of [['peopleUpload', up], ['peopleUploadSave', sv]] as const) {
      expect.soft(role.heads.filter((h: string) => /dynamodb:(DeleteItem|BatchWriteItem|ConditionCheckItem|BatchGetItem|\*)|:\*( |$)|^Deny /.test(h) && !/^Allow logs:/.test(h)), `${label}: no delete, batch write, condition check or action wildcard`).toEqual([]);
      expect.soft(role.heads.filter((h: string) => / \*$/.test(h) && !/^Allow xray:/.test(h)), `${label}: no resource * but xray`).toEqual([]);
    }
    expect.soft({ CORE_PEOPLE_TABLE: sv.settings['CORE_PEOPLE_TABLE'] }, 'peopleUploadSave settings').toEqual({ CORE_PEOPLE_TABLE: 'aws_dynamodb_table.core_people.name' });
    expect.soft([/timeout\s*=\s*60\b/.test(sv.fb), /memory_size\s*=\s*256\b/.test(sv.fb)], 'peopleUploadSave: timeout 60 s, 256 MB').toEqual([true, true]);

    // The queues.
    const q = stripComments(queue!.body), d = stripComments(dlq!.body);
    for (const [label, body] of [['queue', q], ['dead-letter queue', d]] as const) {
      expect.soft([/fifo_queue\s*=\s*true/.test(body), /sqs_managed_sse_enabled\s*=\s*true/.test(body), /content_based_deduplication\s*=\s*false/.test(body), /kms_master_key_id/.test(body)], `the ${label}: FIFO, SSE-SQS, no deduplication by content, no custom key`).toEqual([true, true, true, false]);
    }
    expect.soft([/visibility_timeout_seconds\s*=\s*360\b/.test(q), /message_retention_seconds\s*=\s*86400\b/.test(q), /maxReceiveCount\s*=\s*3\b/.test(q), new RegExp(`deadLetterTargetArn\\s*=\\s*aws_sqs_queue\\.${dlq!.labels[1]}\\.arn`).test(q)], 'queue: visibility 360 s, 1 day, redrive after 3 to the dead-letter queue').toEqual([true, true, true, true]);
    expect.soft(/message_retention_seconds\s*=\s*345600\b/.test(d), 'dead-letter queue keeps 4 days').toBe(true);
    const esm = all.filter((b) => b.labels[0] === 'aws_lambda_event_source_mapping' && b.body.includes(`aws_sqs_queue.${qLabel}.arn`));
    expect(esm.length, 'one event source mapping from the queue').toBe(1);
    const eb = stripComments(esm[0]!.body);
    expect.soft([eb.includes(`aws_lambda_function.${sv.fn.labels[1]}.`), /batch_size\s*=\s*1\b/.test(eb), /maximum_concurrency\s*=\s*2\b/.test(eb), /ReportBatchItemFailures/.test(eb)], 'it feeds peopleUploadSave, batch size 1, at most 2 at once, partial batch responses').toEqual([true, true, true, true]);
    const alarm = all.find((b) => b.labels[0] === 'aws_cloudwatch_metric_alarm' && b.body.includes(`aws_sqs_queue.${dlq!.labels[1]}.name`));
    const ab = stripComments(alarm?.body ?? '');
    expect.soft([/metric_name\s*=\s*"ApproximateNumberOfMessagesVisible"/.test(ab), /namespace\s*=\s*"AWS\/SQS"/.test(ab), /GreaterThanThreshold/.test(ab), /threshold\s*=\s*0\b/.test(ab), /alarm_actions\s*=\s*module\.alarms\[\*\]\.sns_topic_arn/.test(ab), /period\s*=\s*300\b/.test(ab)], 'an alarm on the dead-letter queue above 0 for 5 minutes, to the alarm topic').toEqual([true, true, true, true, true, true]);
    for (const n of ['peopleUpload', 'peopleUploadSave']) {
      expect.soft(all.filter((b) => b.labels[0] === 'aws_lambda_event_source_mapping' && b.body.includes(`aws_lambda_function.${n === 'peopleUpload' ? up.fn.labels[1] : sv.fn.labels[1]}.`)).length, `${n}: ${n === 'peopleUpload' ? 'no event source' : 'one event source'}`).toBe(n === 'peopleUpload' ? 0 : 1);
    }

    // Routes: three JWT routes on one integration of peopleUpload, one permission.
    const integ = all.filter((b) => b.labels[0] === 'aws_apigatewayv2_integration' && b.body.includes(`aws_lambda_function.${up.fn.labels[1]}.invoke_arn`));
    expect(integ.length, 'one integration').toBe(1);
    const routes = all.filter((b) => b.labels[0] === 'aws_apigatewayv2_route' && b.body.includes(`aws_apigatewayv2_integration.${integ[0]!.labels[1]}.id`));
    expect.soft(routes.map((b) => /route_key\s*=\s*"([^"]+)"/.exec(b.body)?.[1]).sort(), 'exactly the three routes').toEqual([...ROUTES].sort());
    for (const r of routes) expect.soft(/api_id\s*=\s*aws_apigatewayv2_api\.employees_api\.id/.test(r.body) && /authorization_type\s*=\s*"JWT"/.test(r.body) && /authorizer_id\s*=\s*aws_apigatewayv2_authorizer\.employees_api_cognito\.id/.test(r.body), 'employees API, Cognito authoriser').toBe(true);
    const perms = all.filter((b) => b.labels[0] === 'aws_lambda_permission' && b.body.includes(`aws_lambda_function.${up.fn.labels[1]}.`));
    expect.soft(perms.length === 1 && /principal\s*=\s*"apigateway\.amazonaws\.com"/.test(perms[0]!.body) && perms[0]!.body.includes('aws_apigatewayv2_api.employees_api.execution_arn'), 'one invoke permission from the employees API').toBe(true);
    for (const fn of [up.fn, sv.fn]) expect.soft(all.filter((b) => b.labels[0] === 'aws_lambda_function_url' && b.body.includes(`aws_lambda_function.${fn.labels[1]}`)).length, 'no function URL').toBe(0);
    const cw = stripComments(readFileSync(join(REPO, 'infra', 'cloudwatch.tf'), 'utf8'));
    for (const n of ['peopleUpload', 'peopleUploadSave']) expect.soft(cw.match(new RegExp(`"/aws/lambda/${n}"`, 'g'))?.length ?? 0, `${n}'s log group is on the list in cloudwatch.tf, once`).toBe(1);
    expect.soft(Object.keys(iam.owners).filter((k) => /kms\.tf|module\.kms_pii/.test(k)).some((k) => (iam.owners[k].lines ?? []).some((l: string) => /people_upload/.test(l))), 'the key\'s own lists name neither role (no kms.tf line)').toBe(false);

    // OpenAPI, types, walk rows.
    const api = yamlLoad(readFileSync(join(REPO, 'api', 'openapi.yaml'), 'utf8')) as any;
    for (const route of ROUTES) {
      const [method, path] = [route.split(' ')[0]!.toLowerCase(), route.split(' ')[1]!];
      const op = api?.paths?.[path]?.[method];
      expect.soft([op?.['x-tenant'], op?.['x-roles']], `OpenAPI ${route}: company from the token, HR`).toEqual(['token', ['hr_staff']]);
    }
    const dts = readFileSync(join(REPO, 'pepla-web', 'src', 'app', 'core', 'api', 'openapi.d.ts'), 'utf8');
    for (const route of ROUTES) expect.soft(dts.includes(`"${route.split(' ')[1]}"`), `openapi.d.ts has ${route}`).toBe(true);
    const walk = JSON.parse(readFileSync(join(REPO, 'scripts', 'tenancy', 'ten-04-rows.json'), 'utf8'));
    for (const route of ROUTES) expect.soft(!!walk[route], `a walk row for ${route} (company B cannot reach company A's)`).toBe(true);
    for (const route of [CHECK, ADD]) expect.soft(JSON.stringify(walk[route]?.forbiddenBody ?? walk[route]?.forbidden ?? ''), `walk row for ${route}: its refusal is the handler's words`).toContain('Only HR');
    const items = readFileSync(ITEMS, 'utf8');
    expect.soft(/upload_id/.test(items), 'people-items.mjs knows upload_id').toBe(true);

    // The declaration is the card's.
    const declared = JSON.parse(readFileSync(join(__dirname, 'allow', 'nh-375.json'), 'utf8')) as { card: string; iam: { role: string; line: string }[] };
    expect(declared.card, 'allow/nh-375.json is the card\'s').toBe('nh-375');
    const declaredLines = (label: string) => declared.iam.filter((x) => x.role.endsWith(`aws_iam_role_policy.${label}`) && /^(Allow|Deny) /.test(x.line)).map((x) => x.line).sort();
    expect.soft(declaredLines(up.roleLabel), 'the declaration holds peopleUpload\'s lines, conditions included').toEqual(up.raw);
    // Child lock nh-375.2 (NH-423): the saver's three dynamodb lines are declared by allow/nh-423.json (the key limit); the other lines stay with this card's declaration.
    const limited = JSON.parse(readFileSync(join(__dirname, 'allow', 'nh-423.json'), 'utf8')) as { card: string; iam: { role: string; line: string }[] };
    const isDb = (l: string) => /^Allow dynamodb:(GetItem|PutItem|UpdateItem) /.test(l);
    const savedBy423 = limited.iam.filter((x) => x.role.endsWith(`aws_iam_role_policy.${sv.roleLabel}`)).map((x) => x.line);
    expect.soft(limited.card, 'allow/nh-423.json is NH-423\'s').toBe('nh-423');
    expect.soft([...declaredLines(sv.roleLabel).filter((l: string) => !isDb(l)), ...savedBy423].sort(), 'the declarations hold peopleUploadSave\'s lines, conditions included (its three dynamodb lines are NH-423\'s)').toEqual(sv.raw);

    // The route check (every route described, with security, x-tenant and x-roles) passes on the real repo.
    let rm = { status: 0, out: '' };
    try { rm.out = execFileSync('node', [join(REPO, 'scripts', 'ci', 'routes-match-openapi.mjs')], { cwd: REPO, encoding: 'utf8', stdio: 'pipe' }); } catch (e) {
      const err = e as { status?: number; stdout?: string; stderr?: string };
      rm = { status: err.status ?? 1, out: `${err.stdout ?? ''}${err.stderr ?? ''}` };
    }
    expect.soft(rm.status, `scripts/ci/routes-match-openapi.mjs passes:\n${rm.out.slice(-800)}`).toBe(0);

    // On the pull request that brings the card in: no other role or policy changed, and the guarded checks pass.
    if (test.info().errors.length) return; // already red: the slow guarded checks add nothing
    const base = baseCommit();
    if (!landing(base)) return;
    const was = pins('--at', base);
    const mine = [up.roleLabel, sv.roleLabel, up.fn.labels[1]!, sv.fn.labels[1]!, integ[0]!.labels[1]!, perms[0]?.labels[1] ?? '', esm[0]!.labels[1]!, qLabel, dlq!.labels[1]!, alarm?.labels[1] ?? '', ...routes.map((r) => r.labels[1]!)];
    const isNew = (k: string) => mine.some((l) => l && k.endsWith(`.${l}`));
    const changed = [...new Set([...Object.keys(was.owners), ...Object.keys(iam.owners)])].filter((k) => !isNew(k) && JSON.stringify(was.owners[k] ?? null) !== JSON.stringify(iam.owners[k] ?? null));
    expect.soft(changed, 'no other role, policy, route, permission or key list changed').toEqual([]);
    const check = runPinsCheck(REPO);
    expect(check.timedOut, `the pins check ran to the end (${check.ms} ms)`).toBe(false);
    expect([check.status, check.output.match(/ok: every guarded change is declared exactly/)?.[0]], `every guarded change is declared exactly:\n${check.output.slice(-1200)}`).toEqual([0, 'ok: every guarded change is declared exactly']);
    let perm = { status: 0, out: '' };
    try { perm.out = execFileSync('python3', [join(REPO, 'scripts', 'ci', 'check-permissions.py'), '--mode', 'enforce', '--base-ref', base], { cwd: REPO, encoding: 'utf8', stdio: 'pipe', maxBuffer: 64 * 1024 * 1024 }); } catch (e) {
      const err = e as { status?: number; stdout?: string; stderr?: string };
      perm = { status: err.status ?? 1, out: `${err.stdout ?? ''}${err.stderr ?? ''}` };
    }
    expect(perm.status, `scripts/ci/check-permissions.py --mode enforce passes:\n${perm.out.slice(-1200)}`).toBe(0);
    expect.soft(perm.out.split('\n').filter((l) => /^(missing|key missing|warning)\s+people(Upload|UploadSave)\b/.test(l)), 'no missing permission or warning for the two new functions').toEqual([]);
  });

  // ------------------------------------------------------------------------------------------------ AC-A15
  test('AC-A15 Dev clean-up: scripts/ci/cleanup-dev-e2e.py removes every item of a person whose PROFILE work_email starts e2e.run- and every UPLOAD and UPLOAD_CURRENT item from the people table, paging through it, prints counts only, keeps every ordinary person, and does nothing when the table does not exist yet', () => {
    once(); T(4);
    const dir = mkdtempSync(join(tmpdir(), 'nh-375-boto-'));
    const S = (v: string) => ({ S: v });
    const mkPerson = (n: number, email: string, extra: Record<string, unknown> = {}): Record<string, any>[] => {
      const p = `TENANT#${A}#PERSON#${pid(n)}`;
      return [
        { pk: S(p), sk: S('PROFILE'), kind: S('PROFILE'), work_email: S(email), first_name: S('Test'), ...Object.fromEntries(Object.entries(extra).map(([k, v]) => [k, S(String(v))])) },
        { pk: S(p), sk: S('EMP#2025-03-01'), kind: S('EMP') }, { pk: S(p), sk: S('JOB#2025-03-01#1'), kind: S('JOB') }, { pk: S(p), sk: S('HIST#2026-12-01#a'), kind: S('HIST') },
      ];
    };
    const marked = Array.from({ length: 30 }, (_x, i) => mkPerson(100 + i, `e2e.run-nh375-${i}@blackhole.postmarkapp.com`)).flat();
    const ordinary = [
      ...mkPerson(1, 'real.person@sunbird-test.example'),
      ...mkPerson(2, 'ayanda.dube@sunbird-test.example', { personal_email: 'e2e.run-in-another-field@blackhole.postmarkapp.com' }),
      ...mkPerson(3, 'someone.e2e.run-in-the-middle@sunbird-test.example'),
      ...mkPerson(4, 'E2E.RUN-capitals@sunbird-test.example'),
      { pk: S(`TENANT#${A}#MGR#x`), sk: S('PROFILE'), kind: S('SOMETHING_ELSE'), work_email: S('e2e.run-not-a-profile@x.example') },
    ];
    const uploads = [
      { pk: S(`TENANT#${A}#UPLOAD#${U1}`), sk: S('UPLOAD'), kind: S('UPLOAD') }, { pk: S(`TENANT#${A}#UPLOAD#CURRENT`), sk: S('UPLOAD'), kind: S('UPLOAD_CURRENT') },
      { pk: S(`TENANT#${B}#UPLOAD#${U2}`), sk: S('UPLOAD'), kind: S('UPLOAD') },
    ];
    const employees = [{ employee_id: S('emp-keep'), email: S('real.employee@sunbird-test.example') }, { employee_id: S('emp-run'), email: S('e2e.run-employee@blackhole.postmarkapp.com') }];
    const documents = [{ employee_id: S('emp-run'), document_id: S('d1') }, { employee_id: S('emp-keep'), document_id: S('d2') }];
    const tables = (withPeople: boolean) => ({
      ...(withPeople ? { 'naleko-people-dev-core-people': { keys: ['pk', 'sk'], rows: [...marked, ...ordinary, ...uploads] } } : {}),
      employees: { keys: ['employee_id'], rows: employees }, documents: { keys: ['employee_id', 'document_id'], rows: documents },
      employee_invites: { keys: ['token_hash'], rows: [] },
    });
    const runScript = (label: string, world: Record<string, unknown>) => {
      const wf = join(dir, `${label}.world.json`), out = join(dir, `${label}.out.json`);
      writeFileSync(wf, JSON.stringify({ account: '424556617428', pageSize: 25, tables: world }));
      const r = spawnSync('python3', [join(REPO, 'scripts', 'ci', 'cleanup-dev-e2e.py')], { cwd: dir, encoding: 'utf8', timeout: 60_000, env: { PATH: process.env['PATH'] ?? '', PYTHONPATH: join(__dirname, 'support', 'nh-375', 'fake-boto'), NH375_WORLD: wf, NH375_OUT: out } });
      const end = existsSync(out) ? JSON.parse(readFileSync(out, 'utf8')) : { tables: {} };
      return { status: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '', tables: end.tables as Record<string, any[]> };
    };
    const keyOf = (r: any) => `${r.pk?.S}|${r.sk?.S}`;
    const a = runScript('with', tables(true));
    expect(a.status, `the script ends well (${a.stderr.slice(-400)})`).toBe(0);
    const left = (a.tables['naleko-people-dev-core-people'] ?? []).map(keyOf).sort();
    expect.soft(left, 'only the ordinary people stay (a marker in another field, in the middle, in capitals, or on another kind of item is not a marker), and no upload record').toEqual(ordinary.map(keyOf).sort());
    expect.soft((a.tables['employees'] ?? []).map((r) => r.employee_id.S), 'the employees clean-up it had is unchanged').toEqual(['emp-keep']);
    expect.soft((a.tables['documents'] ?? []).map((r) => r.document_id.S), 'and so are the documents of a removed employee').toEqual(['d2']);
    expect.soft(/e2e\.run|@|sunbird|blackhole|TENANT#|ten_/i.test(a.stdout), `what it prints holds counts only, no email, key or company: ${a.stdout.slice(0, 300)}`).toBe(false);
    expect.soft(/\b30\b/.test(a.stdout) && /\b3\b/.test(a.stdout), 'and the counts are there (30 people and 3 upload records)').toBe(true);
    const again = runScript('again', Object.fromEntries(Object.entries(a.tables).map(([n, rows]) => [n, { keys: (tables(true) as any)[n].keys, rows }])));
    expect.soft([again.status, JSON.stringify(again.tables) === JSON.stringify(a.tables)], 'run again it changes nothing').toEqual([0, true]);
    const none = runScript('none', tables(false));
    expect.soft([none.status, (none.tables['employees'] ?? []).length], 'with no people table yet it does nothing about people and still does the rest (exit 0)').toEqual([0, 1]);
    const wrong = join(dir, 'wrong.world.json');
    writeFileSync(wrong, JSON.stringify({ account: '937137806477', pageSize: 25, tables: tables(true) }));
    const refused = spawnSync('python3', [join(REPO, 'scripts', 'ci', 'cleanup-dev-e2e.py')], { cwd: dir, encoding: 'utf8', timeout: 60_000, env: { PATH: process.env['PATH'] ?? '', PYTHONPATH: join(__dirname, 'support', 'nh-375', 'fake-boto'), NH375_WORLD: wrong, NH375_OUT: join(dir, 'wrong.out.json') } });
    const wrongOut = JSON.parse(readFileSync(join(dir, 'wrong.out.json'), 'utf8'));
    expect.soft([refused.status !== 0, (wrongOut.tables['naleko-people-dev-core-people'] ?? []).length], 'in any other account it refuses and deletes nothing').toEqual([true, marked.length + ordinary.length + uploads.length]);
  });
});

// ---------------------------------------------------------------- AC-A14 On pepla-dev (judged after merge)

test('AC-A14 @pepla-dev Company A\'s HR checks and adds a 2-row file through the real routes; within 5 minutes the current upload reads SAVED with 2 saved; both people are in A\'s People list as Active; company B\'s HR sees neither', async ({ page, signIn: signInPage, hr }, testInfo) => {
  test.skip(!ON_DEV, 'Runs on pepla-dev only: AC-A1 to AC-A13 and AC-A15 hold the rest before merge.');
  test.skip(testInfo.project.name !== 'desktop-1280', 'Runs once per dev run, at desktop.');
  test.setTimeout(10 * 60_000);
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
  // Test data: two people named "E2E Upload" with this run's id; the dev clean-up removes them (AC-A15).
  const runId = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`;
  const rows = [1, 2].map((n) => ({ row: n, first_name: 'E2E Upload', last_name: `Run${runId}x${n}`, email: `e2e.run-${runId}-${n}@blackhole.postmarkapp.com`, start_date: '2025-03-01', job_title: 'Test', department: 'E2E' }));
  const a = await tokenOf(hr);
  const idle = await send('GET', '/v1/people/uploads/current', a);
  expect([idle.status], `A's HR reads the current upload (${idle.text.slice(0, 200)})`).toEqual([200]);
  if (idle.body?.upload?.status === 'SAVING') test.skip(true, 'An earlier upload is still running on dev: the next run tries again.');
  const chk = await send('POST', '/v1/people/uploads/check', a, { rows });
  expect([chk.status, chk.body?.ready, chk.body?.total, chk.body?.problems], `the check is ready (${chk.text.slice(0, 300)})`).toEqual([200, true, 2, []]);
  const add = await send('POST', '/v1/people/uploads', a, { rows });
  expect([add.status, add.body?.total, add.body?.queued_rows], `the add is queued (${add.text.slice(0, 300)})`).toEqual([202, 2, 2]);
  await expect.poll(async () => (await send('GET', '/v1/people/uploads/current', a)).body?.upload?.status, { message: 'the current upload reads SAVED within 5 minutes', timeout: 5 * 60_000, intervals: [3_000] }).not.toBe('SAVING');
  const cur = await send('GET', '/v1/people/uploads/current', a);
  expect.soft([cur.body?.upload?.upload_id, cur.body?.upload?.status, cur.body?.upload?.saved, cur.body?.upload?.failed], 'SAVED, 2 saved, none failed').toEqual([add.body.upload_id, 'SAVED', 2, 0]);
  const list = await send('GET', `/v1/people?q=${encodeURIComponent(`Run${runId}`)}&status=all`, a);
  expect.soft([list.status, (list.body?.people ?? []).map((p: any) => [p.first_name, p.last_name, p.status]).sort()], 'both are in company A\'s People list, Active').toEqual([200, [['E2E Upload', `Run${runId}x1`, 'ACTIVE'], ['E2E Upload', `Run${runId}x2`, 'ACTIVE']]]);
  const b = await tokenOf(bLogin);
  const bList = await send('GET', `/v1/people?q=${encodeURIComponent(`Run${runId}`)}&status=all`, b);
  expect.soft([bList.status, (bList.body?.people ?? []).length], 'company B\'s HR sees neither').toEqual([200, 0]);
  const bCur = await send('GET', '/v1/people/uploads/current', b);
  expect.soft([bCur.status, JSON.stringify(bCur.body).includes(add.body.upload_id)], 'and B\'s current upload never names A\'s').toEqual([200, false]);
});

const git = (...a: string[]): string => execFileSync('git', a, { cwd: REPO, encoding: 'utf8', stdio: 'pipe', maxBuffer: 64 * 1024 * 1024 });
function gitOk(base: string, path: string): boolean {
  try { execFileSync('git', ['cat-file', '-e', `${base}:${path}`], { cwd: REPO, stdio: 'pipe' }); return true; } catch { return false; }
}
/** The pull request that brings peopleUpload in: the base has no lambda/peopleUpload/index.mjs, this tree has it. */
const landing = (base: string): boolean => !gitOk(base, 'lambda/peopleUpload/index.mjs') && existsSync(join(REPO, 'lambda', 'peopleUpload', 'index.mjs'));
function baseCommit(): string {
  const g = (...a: string[]) => git(...a).trim();
  for (const ref of ['origin/develop', 'develop']) { try { return g('merge-base', 'HEAD', ref); } catch { /* next */ } }
  if (process.env['GITHUB_ACTIONS'] === 'true') {
    try { g('rev-parse', '--verify', '-q', 'HEAD^1'); } catch { g('fetch', '--no-tags', '--quiet', '--depth=2', 'origin', process.env['GITHUB_SHA'] ?? g('rev-parse', 'HEAD')); }
    try { return g('rev-parse', 'HEAD^1'); } catch { /* none */ }
  }
  throw new Error('develop is not known (git merge-base HEAD origin/develop): no base');
}
