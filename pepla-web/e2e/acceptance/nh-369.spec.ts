import { isNh545Policy } from './support/nh-545/older'; // child lock nh-545.1
import { isNh458Policy } from './support/nh-458/older'; // child lock nh-458.1
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { Locator, Page, TestInfo } from '@playwright/test';
import { load as yamlLoad } from 'js-yaml';
import { attributes, stripComments } from './support/infra-harness';
import { FAKE, ON_DEV, expect, test as base, type Login } from './support/fixtures';
import type { CognitoFake, FakeAccount } from './support/cognito-fake';
import { ModulesFake } from './support/mod-02/modules-fake';
import { employeeItems, employeeRecordsPage } from './support/nh-372/shell'; // child lock nh-369.7 (NH-372)
import { forgetSignIn } from './support/sign-in-again';
import {
  A, ANSWER_KEYS, B, HANDLER, HANDLER_DIR, HEADERS, INDEX, LIST_KEYS, NOT_HR, NOW, ONE_MB, PROJECTED, REFUSED, REPO, TABLE, WORDS,
  call, crowd, csvRows, idsOf, logsNamed, person, pid, type Row, type Run,
} from './support/nh-369/world';
import {
  FUNCTION_NAME, LOG_GROUP, ROLE_NAME, blocksOf, isNh369Policy, logGroupNames, nh369RoleLabel, peopleFunctions, peopleRoutes, policyLines, read, settingNames,
} from './support/nh-369/terraform';
import { PeopleFake, many, type FakePerson } from './support/nh-369/people-fake';
import { OFFLINE_SIGNED_IN, signedInTitle } from './support/nh-388/titles'; // child lock of nh-388 (MT-02 titles and words)
import { NH373_PEOPLE_ROUTE_KEYS } from './support/nh-373/terraform'; // child lock nh-369.8
import { isNh376RouteKey } from './support/nh-376-older/grants'; // child lock nh-376.1
import { isNh375Policy, isNh375RouteKey } from './support/nh-375-older/grants'; // child lock nh-375.1
import { isNh397Policy } from './support/nh-397/grants'; // child lock nh-397.1

/**
 * NH-369 (ER-05) HR People list: /hr/people, GET /v1/people and GET /v1/people/export (spec onboarding-cards/specs/NH-369.md, red; card
 * notes cards/nh-369.md T-369.1 to T-369.6). One test per criterion.
 *
 * AC-1 to AC-8 run the real handler (lambda/peopleList/index.mjs) in a fresh Node process against support/nh-369/fake-aws: a core-people
 * table whose by_company index answers in list_key order and cuts pages at 1 MB of real item sizes, a set clock, and planted rows. AC-9 reads
 * Terraform, OpenAPI and the handler's folder, and runs the two CI checks. These run once, at 1280, with no browser.
 * AC-10 to AC-16 open the app against the people stand-in (support/nh-369/people-fake.ts, D-369.20) at 1280 and 390.
 * AC-17 is the one dev test (@pepla-dev): the real role, the encrypted table and company B. Nothing here calls Bedrock or any paid AI.
 */

type Fixtures = { people: PeopleFake | null; modules: ModulesFake | null };
const test = base.extend<Fixtures>({
  people: [
    async ({ context }, use) => {
      if (ON_DEV) return use(null);
      const fake = new PeopleFake();
      await fake.install(context);
      await use(fake);
    },
    { auto: true },
  ],
  modules: [
    async ({ context, cognito }, use) => {
      if (ON_DEV) return use(null);
      const fake = new ModulesFake((email) => cognito!.subOf(email));
      await fake.install(context);
      await use(fake);
    },
    { auto: true },
  ],
});
const once = (t: TestInfo) => test.skip(t.project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at one width, before merge: it runs the handler or reads files.');
const screen = () => test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the people stand-in.');
const PEOPLE = '/hr/people';
const asJson = (r: Run) => `${r.status} ${r.raw.slice(0, 300)} ${r.error ? JSON.stringify(r.error).slice(0, 600) : ''}`;

// ---------------------------------------------------------------- the server world

/** The named people of company A the filter tests use (D-369.6 to D-369.9). */
const T = {
  thandi: person({ id: pid(1), first: 'Thandi', last: 'Mokoena', preferred: 'Tee', status: 'ACTIVE', department: 'Sales' }),
  sipho: person({ id: pid(2), first: 'Sipho', last: 'Dube', status: 'NEW', department: 'Production', start: '2026-12-20' }),
  lerato: person({ id: pid(3), first: 'Lerato', last: 'Naidoo', status: 'ON_NOTICE', department: 'Transport' }),
  left: person({ id: pid(4), first: 'Johan', last: 'Botha', status: 'LEFT', department: 'Sales' }),
  withdrawn: person({ id: pid(5), first: 'Ayesha', last: 'Khumalo', status: 'WITHDRAWN', department: ' sales ' }),
  pieter: person({ id: pid(6), first: 'Pieter', last: 'Mokwena', status: 'ACTIVE', department: 'SALES' }),
};
const NAMED = Object.values(T);
const idOf = (r: Row) => r['person_id']!.S as string;

// ---------------------------------------------------------------- AC-1 to AC-9: the server, once

test.describe('NH-369 server (runs the handler once, at 1280)', () => {
  test('AC-1 HR only: an hr_staff ID token gets 200 on both routes; an access token, an employee, a manager, an Admin without HR, a guest, no groups and the Agent API get 403 with the people-list words and no Query; no company gets 403 and no Query', async ({}, testInfo) => {
    once(testInfo);
    for (const route of ['list', 'export'] as const) {
      const ok = call({ route, who: 'hrA' }, { rows: NAMED });
      expect(ok.status, `HR on ${route}: ${asJson(ok)}`).toBe(200);
      for (const who of NOT_HR) {
        const r = call({ route, who }, { rows: NAMED });
        expect.soft(r.status, `${who} on ${route}: 403 (${asJson(r)})`).toBe(403);
        expect.soft(r.body, `${who} on ${route}: exactly the people-list words`).toEqual(REFUSED);
        expect.soft(r.dynamo, `${who} on ${route}: no read of any table`).toEqual([]);
        for (const p of NAMED) expect.soft(r.raw, `${who} on ${route}: no person`).not.toContain(idOf(p));
      }
      const none = call({ route, who: 'noTenant' }, { rows: NAMED });
      expect.soft(none.status, `HR with no company on ${route}: 403 (${asJson(none)})`).toBe(403);
      expect.soft(none.dynamo, `HR with no company on ${route}: no read`).toEqual([]);
    }
  });

  test('AC-2 Company walk: A sees only A, B only B, on both routes and every filter; a company in the query, a header or the body changes nothing; the Query is by_company with the token\'s company; a planted other-company or non-PROFILE row is dropped and counted once', async ({}, testInfo) => {
    once(testInfo);
    const twinA = person({ id: pid(70), first: 'Naledi', last: 'Twin', status: 'ACTIVE', department: 'Sales', email: 'naledi.a@a.example' });
    const twinB = person({ id: pid(70, 'b'), first: 'Naledi', last: 'Twin', status: 'ACTIVE', department: 'Sales', tenant: B, email: 'naledi.b@b.example' });
    const aRows = [...NAMED, twinA, ...crowd(20)];
    const bRows = [twinB, ...crowd(15, { tenant: B })];
    const rows = [...bRows.slice(0, 5), ...aRows, ...bRows.slice(5)];
    const aIds = aRows.map(idOf).sort();
    const bIds = bRows.map(idOf).sort();
    const queries: Record<string, string>[] = [{ status: 'all' }, { status: 'all', q: 'twin' }, { status: 'all', department: 'sales' }, { status: 'ACTIVE' }, {}];
    for (const q of queries) {
      const a = call({ who: 'hrA', query: q }, { rows });
      const b = call({ who: 'hrB', query: q }, { rows });
      expect(a.status, asJson(a)).toBe(200);
      expect(b.status, asJson(b)).toBe(200);
      expect.soft(idsOf(a).filter((x) => !aIds.includes(x)), `A ${JSON.stringify(q)}: only A's people`).toEqual([]);
      expect.soft(idsOf(b).filter((x) => !bIds.includes(x)), `B ${JSON.stringify(q)}: only B's people`).toEqual([]);
      expect.soft(a.raw, `A ${JSON.stringify(q)}: no B email or id`).not.toMatch(/@b\.example|@company-b\.example|0193b3c0-b000/);
      const ea = call({ who: 'hrA', route: 'export', query: q }, { rows });
      expect.soft(ea.raw, `A's file ${JSON.stringify(q)}: no B email`).not.toMatch(/@b\.example|@company-b\.example/);
      const eb = call({ who: 'hrB', route: 'export', query: q }, { rows });
      expect.soft(eb.raw, `B's file ${JSON.stringify(q)}: no A email`).not.toMatch(/@a\.example|@company-a\.example/);
    }
    const allA = call({ who: 'hrA', query: { status: 'all' } }, { rows });
    expect(allA.body.total, 'A\'s total is A\'s count').toBe(aRows.length);
    const allB = call({ who: 'hrB', query: { status: 'all' } }, { rows });
    expect(allB.body.total, 'B\'s total is B\'s count').toBe(bRows.length);
    expect(idsOf(allB).sort(), 'B gets exactly B\'s people').toEqual(bIds);
    // The company never comes from the request.
    const tricks = [
      call({ who: 'hrA', query: { status: 'all', tenant_id: B, tenantId: B, company: B } }, { rows }),
      call({ who: 'hrA', query: { status: 'all' }, headers: { 'x-tenant-id': B, tenant_id: B, 'x-company': B } }, { rows }),
      call({ who: 'hrA', query: { status: 'all' }, body: { tenant_id: B } }, { rows }),
    ];
    for (const t of tricks) {
      expect.soft(t.status, asJson(t)).toBe(200);
      expect.soft(t.body.total, 'a company in the query, a header or the body changes nothing').toBe(aRows.length);
      expect.soft(idsOf(t).filter((x) => !aIds.includes(x)), 'still only A').toEqual([]);
    }
    // The recorded Query.
    for (const [r, co] of [[allA, A], [allB, B]] as const) {
      expect.soft(r.queries.length, 'at least one Query').toBeGreaterThan(0);
      for (const q of r.queries) {
        const i = q.input;
        expect.soft([i.TableName, i.IndexName], 'the Query reads by_company of the core-people table').toEqual([TABLE, INDEX]);
        const names = (i.ExpressionAttributeNames ?? {}) as Record<string, string>;
        const key = String(i.KeyConditionExpression ?? '').replace(/#\w+/g, (n) => names[n] ?? n).replace(/\s+/g, ' ').trim();
        const m = /^tenant_id = (:\w+)$/.exec(key);
        expect.soft(m, `the key condition is tenant_id = :value only (${key})`).not.toBeNull();
        if (m) expect.soft(i.ExpressionAttributeValues?.[m[1]!], 'the value is the token\'s company').toEqual({ S: co });
        expect.soft(i.FilterExpression ?? null, 'no filter expression (D-369.4 filters in the Lambda)').toBeNull();
      }
    }
    // Planted rows the stand-in index answers wrongly: another company's person, and a JOB item of A's own.
    const planted = [
      person({ id: pid(90, 'b'), first: 'Planted', last: 'Otherco', tenant: B, email: 'planted.otherco@b.example' }),
      person({ id: pid(91), first: 'Planted', last: 'Jobitem', kind: 'JOB', email: 'planted.job@a.example' }),
    ];
    for (const route of ['list', 'export'] as const) {
      const r = call({ who: 'hrA', route, query: { status: 'all' } }, { rows: aRows, plant: planted });
      expect(r.status, asJson(r)).toBe(200);
      expect.soft(r.raw, `${route}: neither planted row`).not.toMatch(/Otherco|Jobitem|planted\.otherco|planted\.job/);
      if (route === 'list') expect.soft(r.body.total, 'list: the total leaves them out').toBe(aRows.length);
      const d = logsNamed(r, 'PEOPLE_LIST_DROPPED');
      expect.soft(d.length, `${route}: one PEOPLE_LIST_DROPPED line`).toBe(1);
      expect.soft(JSON.stringify(d[0] ?? {}), `${route}: with the count 2`).toMatch(/"count":2\b/);
    }
    const clean = call({ who: 'hrA' }, { rows: aRows });
    expect.soft(logsNamed(clean, 'PEOPLE_LIST_DROPPED'), 'nothing dropped, no line').toEqual([]);
  });

  test('AC-3 Fields: each person has exactly the nine keys (a missing value is null); extra fields the index returns (phone, personal email, date of birth, cipher, last four, salary) are in neither the list nor the file, work_email only as the file\'s Email', async ({}, testInfo) => {
    once(testInfo);
    const planted = {
      phone: '082 555 0142', personal_email: 'thandi.home@gmail-planted.example', date_of_birth: '1986-01-01', id_number: { ct: 'Q0lQSEVSVEVYVFBMQU5URUQ=', last4: '9087' },
      bank_last4: '6789', salary: 'R 45 000 planted', address: '12 Planted Street', manager_id: 'mgr-planted-id', version: 77, staff_note: 'planted note',
    };
    const bare = person({ id: pid(40), first: 'Bare', last: 'Person', job: null, department: null, manager: null, start: null });
    const rows = [person({ id: pid(41), first: 'Thandi', last: 'Mokoena', extra: planted, email: 'thandi.work@sunbird-planted.example', location: 'Planted Location', staff: 'SB-PLANTED', workType: 'Planted type' }), bare];
    const r = call({ query: { status: 'all' } }, { rows, ignoreProjection: true });
    expect(r.status, asJson(r)).toBe(200);
    expect(Object.keys(r.body).sort(), 'the answer has exactly its seven keys').toEqual(ANSWER_KEYS);
    for (const p of r.body.people) expect.soft(Object.keys(p).sort(), 'each person has exactly the nine keys').toEqual(LIST_KEYS);
    const b = r.body.people.find((p: any) => p.person_id === pid(40));
    expect(b, 'the bare person is listed').toBeTruthy();
    expect.soft([b.preferred_name, b.job_title, b.department, b.manager_name, b.start_date], 'missing values are null').toEqual([null, null, null, null, null]);
    const values = ['082 555 0142', '0825550142', 'gmail-planted', '1986-01-01', 'Q0lQSEVSVEVYVFBMQU5URUQ', '9087', '6789', 'R 45 000', 'Planted Street', 'mgr-planted-id', 'planted note'];
    for (const v of [...values, 'thandi.work@sunbird-planted.example', 'Planted Location', 'SB-PLANTED', 'Planted type']) expect.soft(r.raw, `the list answer holds no ${v}`).not.toContain(v);
    const e = call({ route: 'export', query: { status: 'all' } }, { rows, ignoreProjection: true });
    expect(e.status, asJson(e)).toBe(200);
    for (const v of values) expect.soft(e.raw, `the file holds no ${v}`).not.toContain(v);
    const t = csvRows(e.raw).find((row) => row[0] === 'Thandi')!;
    expect.soft(t[HEADERS.indexOf('Email')], 'work_email is the file\'s Email').toBe('thandi.work@sunbird-planted.example');
    expect.soft([t[HEADERS.indexOf('Location')], t[HEADERS.indexOf('Work type')], t[HEADERS.indexOf('Staff number')]], 'location, work type and staff number in their columns').toEqual(['Planted Location', 'Planted type', 'SB-PLANTED']);
    expect.soft(t.length, 'and nothing past the twelve columns').toBe(12);
  });

  test('AC-4 Filters and search: default hides Left and keeps Withdrawn, all and each status, department ignoring case and outer spaces, q per D-369.6, 400 BAD_QUERY for bad values, a page past the last gives no people and the true total', async ({}, testInfo) => {
    once(testInfo);
    const rows = NAMED;
    const ids = (q: Record<string, string>) => { const r = call({ query: q }, { rows }); expect(r.status, `${JSON.stringify(q)}: ${asJson(r)}`).toBe(200); return idsOf(r).sort(); };
    const id = (r: Row) => idOf(r);
    const all = NAMED.map(id).sort();
    expect.soft(ids({}), 'default: everyone but Left (Withdrawn stays)').toEqual(all.filter((x) => x !== id(T.left)));
    expect.soft(ids({ status: 'not_left' }), 'not_left as the default').toEqual(all.filter((x) => x !== id(T.left)));
    expect.soft(ids({ status: 'all' }), 'all: every status').toEqual(all);
    const byStatus: Record<string, Row[]> = { NEW: [T.sipho], ACTIVE: [T.thandi, T.pieter], ON_NOTICE: [T.lerato], LEFT: [T.left], WITHDRAWN: [T.withdrawn] };
    for (const [s, want] of Object.entries(byStatus)) expect.soft(ids({ status: s }), `${s}: only ${s}`).toEqual(want.map(id).sort());
    const sales = [T.thandi, T.left, T.withdrawn, T.pieter].map(id).sort();
    expect.soft(ids({ status: 'all', department: 'sales' }), 'department: case and outer spaces ignored').toEqual(sales);
    expect.soft(ids({ status: 'all', department: '  SALES ' }), 'the asked value is trimmed too').toEqual(sales);
    expect.soft(ids({ status: 'all', department: 'Sale' }), 'exact match, not part of a word').toEqual([]);
    expect.soft(ids({ department: 'Sales' }), 'department with the default status').toEqual(sales.filter((x) => x !== id(T.left)));
    const finds: Array<[string, Row[]]> = [
      ['mok', [T.thandi, T.pieter]], ['THANDI', [T.thandi]], ['tee', [T.thandi]], ['thandi mokoena', [T.thandi]], ['  thandi   mokoena ', [T.thandi]],
      ['andi mok', [T.thandi]], ['tee mokoena', [T.thandi]], ['pieter mokwena', [T.pieter]], ['zama', []], ['mokoena thandi', []], ['ubE', [T.sipho]],
    ];
    for (const [q, want] of finds) expect.soft(ids({ status: 'all', q }), `q "${q}"`).toEqual(want.map(id).sort());
    expect.soft(ids({ q: 'botha' }), 'q with the default status still hides Left').toEqual([]);
    for (const q of [{ status: 'Gone' }, { status: 'active' }, { q: 'x'.repeat(101) }, { department: 'd'.repeat(101) }, { page: '0' }, { page: '-1' }, { page: '1.5' }, { page: 'two' }]) {
      const r = call({ query: q }, { rows });
      expect.soft([r.status, r.body], `${JSON.stringify(q).slice(0, 60)}: 400 BAD_QUERY`).toEqual([400, { error: 'BAD_QUERY' }]);
      expect.soft(r.dynamo, `${JSON.stringify(q).slice(0, 60)}: no read`).toEqual([]);
    }
    for (const q of [{ q: `  ${'x'.repeat(100)}  ` }, { department: 'd'.repeat(100) }]) expect.soft(call({ query: q }, { rows }).status, '100 characters (after trimming) are allowed').toBe(200);
    const past = call({ query: { status: 'all', page: '9' } }, { rows });
    expect.soft([past.status, past.body.people, past.body.total, past.body.page], 'a page past the last: no people, the true total').toEqual([200, [], NAMED.length, 9]);
  });

  test('AC-5 Order, paging and counts: last name, first name, then person_id; 50 a page with no person twice; departments distinct, sorted, no blanks, unfiltered; counts per D-369.8 on the SAST date', async ({}, testInfo) => {
    once(testInfo);
    const rows = crowd(116);
    // Two people with the same name (only person_id tells them apart), a name with a capital inside, and one with an accent.
    rows.push(person({ id: pid(200), first: 'Zola', last: 'Same' }), person({ id: pid(199), first: 'Zola', last: 'Same' }));
    rows.push(person({ id: pid(201), first: 'Anna', last: 'de Villiers' }), person({ id: pid(202), first: 'Émile', last: 'Ébert' }));
    const pages = [1, 2, 3].map((p) => call({ query: { page: String(p) } }, { rows }));
    for (const p of pages) expect(p.status, asJson(p)).toBe(200);
    expect.soft(pages.map((p) => p.body.people.length), 'page sizes 50, 50, 20').toEqual([50, 50, 20]);
    expect.soft(pages.map((p) => [p.body.total, p.body.page, p.body.page_size]), 'total, page and page_size').toEqual([[120, 1, 50], [120, 2, 50], [120, 3, 50]]);
    const got = pages.flatMap((p) => p.body.people as any[]);
    expect.soft(new Set(got.map((p) => p.person_id)).size, 'no person on two pages, none missing').toBe(120);
    const low = (s: string) => s.toLocaleLowerCase('en');
    const want = [...got].sort((a, b) => low(a.last_name).localeCompare(low(b.last_name), 'en') || low(a.first_name).localeCompare(low(b.first_name), 'en') || String(a.person_id).localeCompare(String(b.person_id), 'en'));
    expect.soft(got.map((p) => p.person_id), 'in last name, first name, person_id order (localeCompare, en)').toEqual(want.map((p) => p.person_id));
    const at = (pidx: string) => got.findIndex((p) => p.person_id === pidx);
    expect.soft(at(pid(199)) < at(pid(200)), 'the same name: person_id decides').toBe(true);
    expect.soft(at(pid(202)) < got.findIndex((p) => p.last_name === 'Govender'), 'Ébert sorts with E, before Govender').toBe(true);
    const again = call({ query: { page: '2' } }, { rows: [...rows].reverse() });
    expect.soft(idsOf(again), 'the same page whatever order the index answered in').toEqual(idsOf(pages[1]!));
    // Departments: distinct, sorted, blanks skipped, the same whatever the filter.
    const deps = [...rows, person({ id: pid(300), first: 'No', last: 'Dept', department: null }), person({ id: pid(301), first: 'Blank', last: 'Dept', department: '   ' }), person({ id: pid(302), first: 'Left', last: 'Dept', department: 'Archive', status: 'LEFT' })];
    const d1 = call({}, { rows: deps });
    expect.soft(d1.body.departments, 'distinct, sorted, no blanks, from every row (Left too)').toEqual(['Archive', 'Finance', 'Production', 'Sales', 'Transport']);
    const d2 = call({ query: { department: 'Sales', q: 'thandi' } }, { rows: deps });
    expect.soft(d2.body.departments, 'a filter does not shrink the list').toEqual(d1.body.departments);
    // Counts at 23:30 UTC on 30 Nov: SAST is already 1 Dec.
    const c = (id: number, status: string, start: string | null) => person({ id: pid(id, 'c'), first: `C${id}`, last: 'Count', status, start });
    const counted = [
      c(1, 'NEW', '2026-12-01'), c(2, 'NEW', '2026-12-31'), c(3, 'NEW', '2027-01-01'), c(4, 'NEW', '2026-11-30'), c(5, 'NEW', null), c(6, 'NEW', '2026-12-15'),
      c(7, 'ACTIVE', '2026-12-10'), c(8, 'ON_NOTICE', '2026-12-10'), c(9, 'LEFT', '2026-12-10'), c(10, 'WITHDRAWN', '2026-12-10'), c(11, 'NEW', '2026-12-31'),
    ];
    const k = call({ query: { status: 'LEFT', q: 'nobody' } }, { rows: counted, now: '2026-11-30T23:30:00.000Z' });
    expect(k.status, asJson(k)).toBe(200);
    // SAST today is 1 Dec: 1 Dec, 15 Dec and the two 31 Dec count; 30 Nov (UTC's today), 1 Jan (day 31), a blank date do not.
    expect.soft(k.body.counts, 'people = New + Active + On notice (9); starting soon = New starting 1 Dec to 31 Dec SAST (4); filters ignored').toEqual({ people: 9, starting_soon: 4 });
    const k2 = call({}, { rows: counted, now: '2026-12-16T08:00:00.000Z' });
    expect.soft(k2.body.counts.starting_soon, 'on 16 Dec: the two 31 Dec and 1 Jan').toBe(3);
  });

  test('AC-6 Reads: 1,000 people cost one Query; three pages are all read; 5,001 are capped at 5,000 with one line; never a Scan, GetItem, other index or Limit; the projection is exactly D-369.4\'s fields', async ({}, testInfo) => {
    once(testInfo);
    test.setTimeout(240_000);
    const thousand = crowd(1000);
    const one = call({}, { rows: thousand });
    expect(one.status, asJson(one)).toBe(200);
    expect.soft(one.queries.length, 'page 1 of 1,000 people (about half a megabyte) is one Query').toBe(1);
    expect.soft(one.body.total, 'all 1,000 counted').toBe(1000);
    const three = call({ query: { page: '3' } }, { rows: crowd(120), pageRows: 40 });
    expect.soft(three.queries.length, '120 people over three stand-in pages: three Queries').toBe(3);
    expect.soft([three.body.total, three.body.people.length], 'all 120 counted, page 3 holds 20').toEqual([120, 20]);
    expect.soft(three.queries.slice(1).every((q) => !!q.input.ExclusiveStartKey), 'each next page starts where the last ended').toBe(true);
    const big = call({ query: { status: 'all' } }, { rows: crowd(5001) });
    expect(big.status, asJson(big)).toBe(200);
    expect.soft([big.body.total, big.body.capped], '5,001 people: 5,000 read, capped').toEqual([5000, true]);
    const capped = logsNamed(big, 'PEOPLE_LIST_CAPPED');
    expect.soft(capped.length, 'one PEOPLE_LIST_CAPPED line').toBe(1);
    expect.soft(JSON.stringify(capped[0] ?? {}), 'with the company').toContain(A);
    expect.soft(one.body.capped, '1,000: not capped').toBe(false);
    expect.soft(logsNamed(one, 'PEOPLE_LIST_CAPPED'), '1,000: no capped line').toEqual([]);
    for (const r of [one, three, big, call({ route: 'export' }, { rows: thousand })]) {
      expect.soft(r.dynamo.filter((c) => c.op !== 'Query').map((c) => c.op), 'no Scan, GetItem or any other call').toEqual([]);
      for (const q of r.queries) {
        expect.soft([q.input.TableName, q.input.IndexName], 'by_company of the core-people table only').toEqual([TABLE, INDEX]);
        expect.soft(q.input.Limit, 'no Limit').toBeUndefined();
        const names = (q.input.ExpressionAttributeNames ?? {}) as Record<string, string>;
        const fields = String(q.input.ProjectionExpression ?? '').split(',').map((s) => s.trim()).filter(Boolean).map((n) => (n.startsWith('#') ? names[n] : n));
        expect.soft([...fields].sort(), 'the projection is exactly the fifteen fields').toEqual([...PROJECTED].sort());
        expect.soft(q.input.ConsistentRead ?? false, 'eventually consistent (a GSI allows nothing else)').toBe(false);
      }
    }
    // Real item sizes: the thousand fit one 1 MB page, so the one-Query check means something.
    const bytes = JSON.stringify(thousand).length;
    expect(bytes, 'the 1,000 index items are under 1 MB as the stand-in counts them').toBeLessThan(ONE_MB * 1.4);
  });

  test('AC-7 Export: the twelve headers in order, every match in list order, status words, YYYY-MM-DD, byte-order mark, CRLF, RFC 4180 quoting, the formula guard, the file headers with the SAST date, one PEOPLE_EXPORTED line', async ({}, testInfo) => {
    once(testInfo);
    const rows = crowd(130);
    rows.push(person({ id: pid(400), first: 'Left', last: 'Out', status: 'LEFT' }));
    const e = call({ route: 'export' }, { rows, now: '2026-11-30T23:30:00.000Z' });
    expect(e.status, asJson(e)).toBe(200);
    expect.soft(e.raw.startsWith('﻿'), 'the body starts with the UTF-8 byte-order mark').toBe(true);
    expect.soft(e.raw.replace(/\r\n/g, '').match(/[\r\n]/g), 'every line ends CRLF').toBeNull();
    const all = csvRows(e.raw);
    expect.soft(all[0], 'the headers, exactly, in order').toEqual(HEADERS);
    const body = all.slice(1).filter((r) => r.length > 1 || r[0] !== '');
    expect.soft(body.length, '130 matching people give 130 rows (Left left out by default)').toBe(130);
    const list = [1, 2, 3].flatMap((p) => call({ query: { page: String(p) } }, { rows }).body.people as any[]);
    expect.soft(body.map((r) => `${r[0]}|${r[1]}`), 'the rows in the list\'s order').toEqual(list.map((p) => `${p.first_name}|${p.last_name}`));
    expect.soft([...new Set(body.map((r) => r[6]))], 'status in screen words').toEqual(['Active']);
    expect.soft(body.every((r) => /^\d{4}-\d{2}-\d{2}$/.test(r[7]!)), 'start date as YYYY-MM-DD').toBe(true);
    expect.soft(e.headers['content-type'], 'Content-Type').toBe('text/csv; charset=utf-8');
    expect.soft(e.headers['content-disposition'], 'the file name carries the SAST date (1 Dec at 23:30 UTC on 30 Nov)').toBe('attachment; filename="people-2026-12-01.csv"');
    expect.soft(e.headers['cache-control'], 'never kept by a cache').toBe('no-store');
    // Every status word, and quoting.
    const odd = [
      person({ id: pid(500), first: 'Comma, Inside', last: 'Quote "Q"', status: 'NEW', job: 'Line\nBreak', department: 'Ops', start: '2027-02-01' }),
      person({ id: pid(501), first: '=SUM(A1:A9)', last: '+27 82', status: 'ON_NOTICE', job: '-1', department: '@cmd', manager: '\tTabbed', start: '2025-05-05' }),
      person({ id: pid(502), first: '\rReturn', last: 'Normal', status: 'LEFT', job: 'Plain, then =not at start' }),
      person({ id: pid(503), first: 'Wendy', last: 'Withdrawn', status: 'WITHDRAWN' }),
      person({ id: pid(504), first: 'Anele', last: 'Active', status: 'ACTIVE' }),
    ];
    const f = call({ route: 'export', query: { status: 'all' } }, { rows: odd });
    expect(f.status, asJson(f)).toBe(200);
    const fr = csvRows(f.raw).slice(1).filter((r) => r.length > 1);
    const byId = (first: string) => fr.find((r) => r[0] === first || r[0] === `'${first}`)!;
    const q = byId('Comma, Inside');
    expect.soft([q[0], q[1], q[3]], 'a comma, a quote and a line break inside a value come back whole').toEqual(['Comma, Inside', 'Quote "Q"', 'Line\nBreak']);
    expect.soft(f.raw, 'the quote is doubled inside quotes').toContain('"Quote ""Q"""');
    const g = byId('=SUM(A1:A9)');
    expect.soft([g[0], g[1], g[3], g[4], g[5]], 'a value starting with =, +, -, @ or tab starts with \' in the file').toEqual(["'=SUM(A1:A9)", "'+27 82", "'-1", "'@cmd", "'\tTabbed"]);
    expect.soft(byId('\rReturn')[0], 'a value starting with a carriage return starts with \'').toBe("'\rReturn");
    expect.soft(byId('\rReturn')[3], 'a sign inside a value is left as it is').toBe('Plain, then =not at start');
    // List order, not the index's (the index sorts by status first): the file holds the five in the list's order.
    const listed = (call({ query: { status: 'all' } }, { rows: odd }).body.people as any[]).map((p) => String(p.last_name));
    expect.soft(fr.map((r) => r[1]!.replace(/^'/, '')), 'the file is in the list\'s order (last name, first name), not the index\'s').toEqual(listed);
    expect.soft(listed[0], '(the stand-in check: "+27 82" sorts first by name, but its status ON_NOTICE is not first in the index)').toBe('+27 82');
    expect.soft(fr.map((r) => r[6]).sort(), 'the five status words').toEqual(['Active', 'Left', 'New employee', 'On notice', 'Withdrawn']);
    expect.soft(Object.values(WORDS).sort(), '(the words of W-369.6)').toEqual(['Active', 'Left', 'New employee', 'On notice', 'Withdrawn']);
    // The log line.
    const x = call({ route: 'export', query: { q: 'Plantedsearch', department: 'Plantdept', status: 'ACTIVE' } }, { rows: crowd(5) });
    const lines = logsNamed(x, 'PEOPLE_EXPORTED');
    expect.soft(lines.length, 'one PEOPLE_EXPORTED line').toBe(1);
    const l = JSON.stringify(lines[0] ?? {});
    expect.soft(l, 'it carries the company').toContain(A);
    expect.soft(l, 'and the count').toMatch(/"count":0\b/);
    expect.soft(l, 'and the filter names').toMatch(/\bq\b[\s\S]*department|department[\s\S]*\bq\b/);
    expect.soft(l, 'never the q text (any case)').not.toMatch(/plantedsearch/i);
    expect.soft(l, 'nor the department value (any case)').not.toMatch(/plantdept/i);
    const y = call({ route: 'export' }, { rows: crowd(7) });
    expect.soft(JSON.stringify(logsNamed(y, 'PEOPLE_EXPORTED')[0] ?? {}), 'the count is the rows in the file').toMatch(/"count":7\b/);
    expect.soft(logsNamed(call({}, { rows: crowd(3) }), 'PEOPLE_EXPORTED'), 'the list route writes no export line').toEqual([]);
  });

  test('AC-8 Logs and errors: no log line of either route holds a name, an email, the q text, a department value or a row; a failing Query gives 500 with only the words', async ({}, testInfo) => {
    once(testInfo);
    const rows = [...NAMED, person({ id: pid(60), first: 'Plantedfirst', last: 'Plantedlast', department: 'Planteddept', manager: 'Plantedmanager', email: 'planted.mail@a.example', tenant: A }), person({ id: pid(61, 'b'), first: 'Bplanted', last: 'Bperson', tenant: B })];
    const runs = [
      call({ query: { q: 'Plantedfirst', department: 'Planteddept' } }, { rows, plant: [person({ id: pid(62, 'b'), first: 'Dropplanted', last: 'Row', tenant: B })] }),
      call({ route: 'export', query: { q: 'Plantedlast', department: 'Planteddept', status: 'all' } }, { rows }),
      call({ query: { status: 'all' } }, { rows: [...rows, ...crowd(5001)] }),
    ];
    const secrets = ['Plantedfirst', 'Plantedlast', 'Planteddept', 'Plantedmanager', 'planted.mail', 'Bplanted', 'Dropplanted', 'Mokoena', 'Thandi', 'Senior Sales Consultant', '@company-a.example', 'Johannesburg head office'];
    for (const r of runs) {
      expect(r.status, asJson(r)).toBe(200);
      for (const s of secrets) expect.soft(r.logs.filter((l) => l.toLowerCase().includes(s.toLowerCase())), `no log line holds ${s} (any case)`).toEqual([]);
      expect.soft(r.logs.filter((l) => /PROFILE|list_key|0193b3c0-a/.test(l)), 'no row or person id in a log line').toEqual([]);
    }
    for (const route of ['list', 'export'] as const) {
      const r = call({ route }, { rows, fail: { service: 'dynamodb', ops: ['Query'], message: 'ProvisionedThroughputExceeded planted-aws-words Mokoena' } });
      expect.soft(r.status, `${route}: a failing Query is a 500`).toBe(500);
      expect.soft(r.raw, `${route}: with only the words`).toBe(JSON.stringify({ error: 'Something went wrong' }));
      for (const s of ['planted-aws-words', 'Mokoena']) expect.soft(r.logs.filter((l) => l.includes(s)), `${route}: the error words are not logged with a name`).toEqual(r.logs.filter((l) => l.includes(s) && !l.includes('Mokoena')));
    }
  });

  test('AC-9 Infra and wiring: one peopleList function and role with exactly D-369.12\'s policy, two JWT routes and one permission as D-369.13, the log group, no reserved concurrency; OpenAPI holds both paths with security, x-tenant and x-roles; the handler calls requireTenant; the route and permission checks pass', async ({}, testInfo) => {
    once(testInfo);
    test.setTimeout(180_000);
    const fns = peopleFunctions();
    expect(fns.map((f) => `${f.stack}/${f.block.labels[1]}`), 'exactly one function peopleList, label people_list, in infra/ (T-369.1)').toEqual(['infra/people_list']);
    const fn = fns[0]!.block;
    const a = attributes(fn.body);
    expect.soft([a.get('runtime'), a.get('handler'), a.get('role')], 'nodejs22.x, index.handler, its own role').toEqual(['"nodejs22.x"', '"index.handler"', 'aws_iam_role.people_list.arn']);
    expect.soft(settingNames(fn), 'one setting, CORE_PEOPLE_TABLE').toEqual(['CORE_PEOPLE_TABLE']);
    expect.soft(stripComments(fn.body).replace(/\s+/g, ''), 'CORE_PEOPLE_TABLE is the table\'s own name').toContain('CORE_PEOPLE_TABLE=aws_dynamodb_table.core_people.name');
    expect.soft(stripComments(fn.body), 'no reserved concurrency (dev\'s account limit is 10)').not.toMatch(/reserved_concurrent_executions/);
    expect.soft(stripComments(fn.body).replace(/\s+/g, ''), 'JSON logs to its own group').toMatch(/log_format="JSON"[\s\S]*log_group="\/aws\/lambda\/peopleList"/);
    expect.soft(stripComments(fn.body).replace(/\s+/g, ''), 'placeholder zip, code changes ignored as the others').toMatch(/ignore_changes=\[filename,source_code_hash\]/);
    expect.soft(logGroupNames().filter((n) => n === LOG_GROUP).length, 'the log group is in lambda_log_groups once').toBe(1);
    expect.soft(nh369RoleLabel(), `the role ${ROLE_NAME} is aws_iam_role.people_list`).toBe('people_list');
    const role = blocksOf('aws_iam_role').find((b) => b.block.labels[1] === 'people_list')!;
    expect.soft(attributes(role.block.body).get('path'), 'path /naleko/').toBe('"/naleko/"');
    const pl = policyLines();
    const mine = Object.entries(pl).filter(([, v]) => v.role === 'people_list');
    expect(mine.map(([k]) => k), 'one inline policy on the role').toEqual(['infra/people_list']);
    expect(mine[0]![1].pairs ?? mine[0]![1].squash, 'the policy reads as a document').toBeTruthy();
    expect(isNh369Policy('infra/people_list', mine[0]![1].pairs), `exactly D-369.12's seven lines (logs x2 on its group, xray x2, Query on index/by_company, Decrypt and DescribeKey with both conditions):\n${(mine[0]![1].pairs ?? []).join('\n')}`).toBe(true);
    for (const t of ['aws_iam_role_policy_attachment', 'aws_iam_policy_attachment']) expect.soft(blocksOf(t).filter((b) => /people_list|peopleList/.test(b.block.raw)).length, `no ${t} on the role`).toBe(0);
    expect.soft(Object.entries(pl).filter(([k, v]) => v.role !== 'people_list' && !isNh545Policy(k, v.pairs) /* child lock nh-545.1: phoneHr's own policy, only while it holds exactly the lines of allow/nh-545.json; nh-545.spec.ts AC-8 */ && !isNh458Policy(k, v.pairs) /* child lock nh-458.1: helpDeskHr's own policy, only while it holds exactly its lines; nh-458.spec.ts AC-10 */ && !isNh397Policy(k, v.pairs) /* child lock nh-397.1: companySetUp's own policy, exactly spec A3's lines; nh-397.spec.ts AC-A12 judges it */ && !isNh375Policy(k, v.pairs) /* child lock nh-375.1: peopleUpload's own policy, exactly its pinned lines; nh-375.spec.ts AC-A13 judges it */ && JSON.stringify(v).includes('index/by_company')).map(([k]) => k), 'no other role gains the by_company index').toEqual([]);
    expect.soft(stripComments(read('infra/kms.tf')), 'kms.tf does not name the new role').not.toMatch(/people_list|peopleList/);
    for (const b of blocksOf('aws_apigatewayv2_api')) expect.soft(stripComments(b.block.body), `${b.block.labels[1]}: no CORS change for this card`).not.toMatch(/people/i);
    const routes = peopleRoutes().filter((r) => !['"GET/v1/people/{id}"', '"POST/v1/people/{id}/reveal"', '"PATCH/v1/people/{id}"', '"POST/v1/people/{id}/job-changes"' /* child lock nh-369.5: NH-371's two routes, judged in nh-371.spec.ts AC-14 */, ...NH373_PEOPLE_ROUTE_KEYS /* child lock nh-369.8: NH-373's five HR request routes, judged in nh-373.spec.ts AC-13 */].includes(attributes(r.block.body).get('route_key') ?? '') && !isNh376RouteKey(attributes(r.block.body).get('route_key') ?? '') && !isNh375RouteKey(attributes(r.block.body).get('route_key') ?? '') /* child lock nh-375.1 */ /* child lock nh-376.1: NH-376's three routes (notice, withdraw, rehire), judged in nh-376.spec.ts AC-A15 */); // child lock nh-370.1: NH-370's two routes are judged in nh-370.spec.ts AC-9
    expect(routes.map((r) => attributes(r.block.body).get('route_key')).sort(), 'exactly the two route keys').toEqual(['"GET/v1/people"', '"GET/v1/people/export"']);
    for (const r of routes) {
      const ra = attributes(r.block.body);
      expect.soft([r.stack, ra.get('api_id'), ra.get('authorization_type'), ra.get('authorizer_id')], `${ra.get('route_key')}: employees_api, JWT, its Cognito authorizer`).toEqual(['infra', 'aws_apigatewayv2_api.employees_api.id', '"JWT"', 'aws_apigatewayv2_authorizer.employees_api_cognito.id']);
      expect.soft(ra.get('target'), `${ra.get('route_key')}: to the people_list integration`).toBe('"integrations/${aws_apigatewayv2_integration.people_list.id}"');
    }
    expect.soft(routes.map((r) => r.block.labels[1]).sort(), 'route labels people_list and people_export (T-369.1)').toEqual(['people_export', 'people_list']);
    const integ = blocksOf('aws_apigatewayv2_integration').filter((b) => /aws_lambda_function\.people_list\./.test(b.block.body));
    expect(integ.map((b) => b.block.labels[1]), 'one integration, people_list').toEqual(['people_list']);
    const ia = attributes(integ[0]!.block.body);
    expect.soft([ia.get('api_id'), ia.get('integration_type'), ia.get('integration_uri'), ia.get('payload_format_version')], 'AWS_PROXY, payload 2.0').toEqual(['aws_apigatewayv2_api.employees_api.id', '"AWS_PROXY"', 'aws_lambda_function.people_list.invoke_arn', '"2.0"']);
    const perms = blocksOf('aws_lambda_permission').filter((b) => /aws_lambda_function\.people_list\./.test(b.block.body));
    expect(perms.map((b) => b.block.labels[1]), 'one permission, people_list').toEqual(['people_list']);
    const pa = attributes(perms[0]!.block.body);
    expect.soft([pa.get('action'), pa.get('principal'), pa.get('source_arn')], 'API Gateway may invoke it from employees_api only').toEqual(['"lambda:InvokeFunction"', '"apigateway.amazonaws.com"', '"${aws_apigatewayv2_api.employees_api.execution_arn}/*/*"']);
    // OpenAPI.
    const api = yamlLoad(read('api/openapi.yaml')) as any;
    for (const [path, page] of [['/v1/people', true], ['/v1/people/export', false]] as const) {
      const op = api.paths?.[path]?.get;
      expect(op, `${path} has a get`).toBeTruthy();
      expect.soft([op.security, op['x-tenant'], op['x-roles']], `${path}: security, x-tenant, x-roles`).toEqual([[{ CognitoJWT: [] }], 'token', ['hr_staff']]);
      const params = Object.fromEntries((op.parameters ?? []).map((p: any) => [p.name, p]));
      expect.soft(Object.keys(params).sort(), `${path}: its query parameters`).toEqual(page ? ['department', 'page', 'q', 'status'] : ['department', 'q', 'status']);
      expect.soft([...(params.status?.schema?.enum ?? [])].sort(), `${path}: the seven status values`).toEqual(['ACTIVE', 'LEFT', 'NEW', 'ON_NOTICE', 'WITHDRAWN', 'all', 'not_left'].sort());
      expect.soft(Object.keys(op.responses ?? {}).sort(), `${path}: 200, 400, 403, 500`).toEqual(expect.arrayContaining(['200', '400', '403', '500']));
    }
    const ok = api.paths['/v1/people'].get.responses['200'].content['application/json'].schema;
    const resolve = (s: any): any => (s?.$ref ? api.components.schemas[s.$ref.split('/').pop()] : s);
    expect.soft(Object.keys(resolve(ok).properties ?? {}).sort(), 'the list answer\'s seven keys').toEqual(ANSWER_KEYS);
    expect.soft(Object.keys(resolve(resolve(ok).properties.people.items).properties ?? {}).sort(), 'a person\'s nine keys').toEqual(LIST_KEYS);
    expect.soft(Object.keys(api.paths['/v1/people/export'].get.responses['200'].content ?? {}), 'the export answers text/csv').toEqual(['text/csv']);
    // The handler folder.
    expect(existsSync(HANDLER), 'lambda/peopleList/index.mjs exists').toBe(true);
    const src = readdirSync(HANDLER_DIR).filter((f) => /\.(m?js|cjs)$/.test(f)).map((f) => readFileSync(join(HANDLER_DIR, f), 'utf8')).join('\n');
    const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
    expect.soft(code, 'the handler itself calls requireTenant(').toMatch(/\brequireTenant\s*\(/);
    expect.soft(code, 'and hrOnly(').toMatch(/\bhrOnly\s*\(/);
    const imports = [...code.matchAll(/\bfrom\s+['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => m[1] ?? m[2]!);
    expect.soft(imports.filter((i) => !/^@aws-sdk\/(client-dynamodb|util-dynamodb|lib-dynamodb)$/.test(i) && !/^\.\.\/shared\/[\w-]+\.mjs$/.test(i) && !/^node:/.test(i)), 'it imports only the DynamoDB SDK, node: and ../shared (no package the Lambda would lack)').toEqual([]);
    expect.soft(code, 'it writes nothing and scans nothing').not.toMatch(/\b(PutItem|UpdateItem|DeleteItem|BatchWriteItem|TransactWriteItems|Scan|GetItem|BatchGetItem|Put|Update|Delete|TransactWrite|BatchWrite|BatchGet|Get)Command\b/);
    expect.soft(code, 'no bus event, no AI').not.toMatch(/client-eventbridge|PutEvents|bedrock|anthropic/i);
    expect.soft(readdirSync(HANDLER_DIR).filter((f) => f === 'package.json' || f === 'node_modules'), 'no package of its own').toEqual([]);
    // The two CI checks.
    const routesCheck = spawnSync(process.execPath, [join(REPO, 'scripts', 'ci', 'routes-match-openapi.mjs')], { cwd: REPO, encoding: 'utf8', timeout: 120_000 });
    expect.soft(routesCheck.status, `routes-match-openapi passes (${(routesCheck.stdout + routesCheck.stderr).slice(-600)})`).toBe(0);
    const perm = spawnSync('python3', [join(REPO, 'scripts', 'ci', 'check-permissions.py')], { cwd: REPO, encoding: 'utf8', timeout: 150_000 });
    const out = `${perm.stdout}${perm.stderr}`;
    expect.soft(perm.status, `check-permissions.py exits 0 (${out.slice(-400)})`).toBe(0);
    expect.soft(out.split('\n').filter((l) => /^(MISSING|key missing)/i.test(l) && /peopleList/.test(l)), 'it finds no missing right for peopleList').toEqual([]);
    expect.soft(out, 'it read the function').toMatch(/functions read: \d+/);
    void FUNCTION_NAME;
  });
});

// ---------------------------------------------------------------- AC-10 to AC-16: the screen

const PASSWORD = 'winter-protea-2026';
type Who = FakeAccount & { password: string };
const ADMIN: Who = { email: 'nomsa.dlamini@sunbird-bakery.co.za', givenName: 'Nomsa', familyName: 'Dlamini', groups: ['admin'], password: PASSWORD };

const sidebar = (page: Page) => page.getByRole('navigation', { name: 'Main', exact: true });
const main = (page: Page) => page.locator('main');
const table = (page: Page) => main(page).getByRole('table', { name: 'People', exact: true });
const search = (page: Page) => main(page).getByRole('searchbox', { name: 'Search', exact: true });
const statusSelect = (page: Page) => main(page).getByRole('combobox', { name: 'Status', exact: true });
const deptSelect = (page: Page) => main(page).getByRole('combobox', { name: 'Department', exact: true });
const exportButton = (page: Page) => main(page).getByRole('button', { name: 'Export', exact: true });
const addPerson = (page: Page) => main(page).getByRole('link', { name: 'Add a person', exact: true }).or(main(page).getByRole('button', { name: 'Add a person', exact: true }));

async function openSidebar(page: Page): Promise<void> {
  const menu = page.getByRole('button', { name: 'Open menu', exact: true });
  const phone = (page.viewportSize()?.width ?? 1280) < 768;
  if (phone) await expect(menu, 'the menu button, on a phone').toBeVisible();
  if (phone || (await menu.isVisible())) {
    // The drawer slides in: press, wait for it, press again only if it is still off screen.
    await expect(async () => {
      const box = await sidebar(page).boundingBox();
      if (!box || box.x < 0 || box.x + box.width > 390 + 1 || box.x + box.width <= 0) await menu.click();
      await page.waitForTimeout(400);
      const now = await sidebar(page).boundingBox();
      expect(now && now.x >= 0 && now.x < 390, 'the drawer is on screen').toBe(true);
    }).toPass({ timeout: 15_000 });
  }
  await expect(sidebar(page)).toBeVisible();
}
async function signInAs(page: Page, signIn: any, cognito: CognitoFake | null, modules: ModulesFake | null, who: Login, lands: RegExp): Promise<void> {
  if (cognito && cognito.subOf(who.email) === undefined) cognito.addAccount(who as unknown as FakeAccount);
  modules?.assign(who.email, 'A');
  await signIn.open();
  await signIn.signInAs(who);
  await expect(page).toHaveURL(lands, { timeout: 20_000 });
}
async function asHr(page: Page, signIn: any, cognito: CognitoFake | null, modules: ModulesFake | null, hr: Login, path = PEOPLE): Promise<void> {
  await signInAs(page, signIn, cognito, modules, hr, /\/hr$/);
  await page.goto(path);
  await expect(main(page).getByRole('heading', { level: 1, name: 'People', exact: true })).toBeVisible({ timeout: 20_000 });
}
const P = (o: Partial<FakePerson> & { person_id: string; first_name: string; last_name: string }): FakePerson => ({ status: 'ACTIVE', job_title: 'Baker', department: 'Production', manager_name: 'Pieter van Wyk', start_date: '2025-03-01', ...o });
const SMALL: FakePerson[] = [
  P({ person_id: 'p-thandi', first_name: 'Thandi', last_name: 'Mokoena', preferred_name: 'Tee', job_title: 'Senior Sales Consultant', department: 'Sales', manager_name: 'Pieter van Wyk', start_date: '2025-03-01' }),
  P({ person_id: 'p-sipho', first_name: 'Sipho', last_name: 'Dube', status: 'NEW', department: 'Transport', start_date: '2026-12-20' }),
  P({ person_id: 'p-blank', first_name: 'Blank', last_name: 'Cells', job_title: null, department: null, manager_name: null, start_date: null, status: 'ON_NOTICE' }),
  P({ person_id: 'p-johan', first_name: 'Johan', last_name: 'Botha', status: 'LEFT' }),
  P({ person_id: 'p-ayesha', first_name: 'Ayesha', last_name: 'Khumalo', status: 'WITHDRAWN' }),
];

test.describe('NH-369 screen (1280 and 390)', () => {
  test('AC-10 Sidebar and launcher: HR sees Records, People (users icon, /hr/people, marked open there); HR\'s Employee Records tile opens /hr/people; the employee and an Admin without HR are as before; an employee at /hr/people is sent away with no people call', async ({ page, signIn, cognito, modules, people, hr, employee }) => {
    screen();
    people!.people = SMALL;
    await signInAs(page, signIn, cognito, modules, hr, /\/hr$/);
    await openSidebar(page);
    await expect(sidebar(page).getByRole('link'), 'HR: Today, Documents to check, then People').toHaveText(['Today', 'Documents to check', 'People']);
    const records = sidebar(page).getByRole('list', { name: 'Records', exact: true });
    await expect(records.getByRole('link'), 'People sits under the heading Records, alone').toHaveText(['People']);
    expect(await records.getByRole('link', { name: 'People' }).getAttribute('href'), 'People links to /hr/people').toBe(PEOPLE);
    await sidebar(page).getByRole('link', { name: 'People', exact: true }).click();
    await expect(page).toHaveURL(PEOPLE);
    await openSidebar(page);
    await expect(sidebar(page).getByRole('link', { name: 'People', exact: true }), 'marked as the open page').toHaveAttribute('aria-current', 'page');
    // The registry entry (the icon is not in the page's words).
    const nav = stripComments(readFileSync(join(REPO, 'pepla-web', 'src', 'app', 'core', 'nav.ts'), 'utf8'));
    const entry = [...nav.matchAll(/\{\s*id\s*:\s*'([^']+)'[^{}]*\}/g)].map((m) => m[0]).filter((t) => /\/hr\/people/.test(t));
    expect(entry.length, 'one registry entry for /hr/people').toBe(1);
    expect(entry[0]!.replace(/\s+/g, ' '), 'D-369.14 exactly').toMatch(/^\{ id: 'hr-people', group: 'Records', label: 'People', icon: 'users', route: '\/hr\/people', roles: \[ROLE\.hrStaff\],? \}$/);
    // The launcher.
    if ((page.viewportSize()?.width ?? 1280) < 768) await page.keyboard.press('Escape');
    await page.goto('/hr');
    const trigger = page.locator('pp-top-navigation').getByRole('button', { name: 'Modules', exact: true });
    await expect(trigger).toBeVisible();
    await trigger.click();
    const dialog = page.getByRole('dialog', { name: 'Modules', exact: true });
    await dialog.locator('[data-module="records"]').click();
    await expect(page, 'HR\'s Employee Records tile opens /hr/people').toHaveURL(PEOPLE);
    // The employee.
    await forgetSignIn(page);
    await signInAs(page, signIn, cognito, modules, employee, /\/start$/);
    await openSidebar(page);
    await expect(sidebar(page).getByRole('link'), 'the employee\'s sidebar is as before').toHaveText(employeeItems(['Today', 'My onboarding'])); // child lock nh-369.7: plus NH-372's My details once D-372.14's entry is in (support/nh-372/shell.ts)
    if ((page.viewportSize()?.width ?? 1280) < 768) await page.keyboard.press('Escape');
    await trigger.click();
    const tile = dialog.locator('[data-module="records"]');
    await expect(tile, 'the employee\'s tile still reads My details').toContainText('My details');
    await tile.click();
    await expect(page, 'and goes to /start').toHaveURL(new RegExp(`${employeeRecordsPage('/start').replace(/\//g, '\\/')}$`)); // child lock nh-369.7: /me once NH-372's entry is in
    const before = people!.calls.length;
    await page.goto(PEOPLE);
    await expect(page, 'an employee at /hr/people is sent where hrGuard sends them').toHaveURL(/\/start$/);
    await page.waitForTimeout(500);
    expect(people!.calls.length, 'no people call').toBe(before);
    // An Admin without HR.
    await forgetSignIn(page);
    await signInAs(page, signIn, cognito, modules, ADMIN as unknown as Login, /\/admin\/ask-batsi$/);
    await openSidebar(page);
    await expect(sidebar(page).getByRole('link', { name: 'People', exact: true }), 'an Admin without HR has no People').toHaveCount(0);
    if ((page.viewportSize()?.width ?? 1280) < 768) await page.keyboard.press('Escape');
    await trigger.click();
    const adminTile = dialog.locator('[data-module="records"]');
    await expect(adminTile).toHaveCount(1);
    expect(await adminTile.getAttribute('href'), 'and their tile does not open /hr/people').not.toBe(PEOPLE);
  });

  test('AC-11 The page: title and browser title, count line, Add a person in the header, Export under the filters, Search, Status and Department with their options, the table\'s headers and a row\'s cells, names plain text, Upload staff once (child lock nh-369.10)', async ({ page, signIn, cognito, modules, people, hr }) => {
    screen();
    people!.people = SMALL;
    people!.counts = { people: 42, starting_soon: 2 };
    await asHr(page, signIn, cognito, modules, hr);
    await expect(page).toHaveTitle(signedInTitle('People'));
    await expect(main(page).getByText('42 people · 2 starting soon', { exact: true }), 'the count line').toBeVisible();
    const header = main(page).locator('pp-page-header');
    await expect(header.getByRole('link', { name: 'Add a person' }).or(header.getByRole('button', { name: 'Add a person' })), 'Add a person is in the page header').toHaveCount(1);
    await expect(header.getByRole('button', { name: 'Export' }), 'Export is not in the header').toHaveCount(0);
    await expect(exportButton(page), 'Export is on the page once').toHaveCount(1);
    const y = async (l: Locator) => (await l.boundingBox())!.y;
    expect(await y(exportButton(page)), 'Export sits below the filters').toBeGreaterThan(await y(search(page)));
    expect(await y(exportButton(page)), 'and above the table').toBeLessThan(await y(table(page)));
    await expect(search(page)).toHaveAttribute('placeholder', 'Name');
    await expect(statusSelect(page).locator('option'), 'the Status options in order').toHaveText(['Everyone but Left', 'Everyone', 'New employee', 'Active', 'On notice', 'Left', 'Withdrawn']);
    await expect(statusSelect(page).locator('option:checked'), 'Everyone but Left is chosen').toHaveText('Everyone but Left');
    await expect(deptSelect(page).locator('option'), 'All departments, then the answer\'s departments').toHaveText(['All departments', 'Production', 'Sales', 'Transport']);
    await expect(deptSelect(page).locator('option:checked')).toHaveText('All departments');
    await expect(table(page), 'the table is captioned People').toBeVisible();
    await expect(table(page).getByRole('columnheader'), 'the headers').toHaveText(['Name', 'Job title', 'Department', 'Manager', 'Status', 'Start date']);
    const rows = table(page).locator('tbody tr');
    await expect(rows, 'everyone but Left, by last name').toHaveCount(4);
    const cells = (i: number) => rows.nth(i).getByRole('cell');
    const text = async (i: number) => (await cells(i).allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim().replace(/^(Name|Job title|Department|Manager|Status|Start date)\s*/, ''));
    const thandi = (await rows.allInnerTexts()).findIndex((t) => t.includes('Mokoena'));
    expect(thandi, 'Thandi\'s row is there').toBeGreaterThanOrEqual(0);
    const tc = await text(thandi);
    expect(tc.slice(1), 'job title, department, manager, status word, start date as 1 Mar 2025').toEqual(['Senior Sales Consultant', 'Sales', 'Pieter van Wyk', 'Active', '1 Mar 2025']);
    expect(tc[0], 'the preferred name, then the last name').toMatch(/(^|\s)Tee Mokoena$/);
    await expect(rows.nth(thandi).locator('pp-avatar'), 'the initials avatar before the name').toHaveCount(1);
    await expect(rows.nth(thandi).locator('pp-avatar'), 'with the person\'s initials').toHaveText('TM');
    // T-369.e: the initials repeat the name, so a screen reader hears the name once (the avatar is decorative).
    await expect(rows.nth(thandi).locator('pp-avatar'), 'the avatar is hidden from screen readers').toHaveAttribute('aria-hidden', 'true');
    await expect(rows.nth(thandi).getByText('Thandi', { exact: false }), 'the first name is not shown when there is a preferred name').toHaveCount(0);
    const blank = (await rows.allInnerTexts()).findIndex((t) => t.includes('Cells'));
    const bc = await text(blank);
    expect([bc[1], bc[2], bc[3], bc[5]], 'blank values are empty cells').toEqual(['', '', '', '']);
    expect(bc[4], 'On notice').toBe('On notice');
    expect((await text((await rows.allInnerTexts()).findIndex((t) => t.includes('Dube'))))[4], 'New employee').toBe('New employee');
    // Child lock nh-369.3: NH-370 makes each name a link to its record (judged in nh-370-page.spec.ts AC-13); nothing else in the table is a link.
    const nameLinks = table(page).getByRole('link');
    await expect(nameLinks, 'one link per row, the name').toHaveCount(await table(page).locator('tbody tr').count());
    for (const href of await nameLinks.evaluateAll((as) => as.map((a) => a.getAttribute('href') ?? ''))) expect.soft(href, 'each goes to /hr/people/{id}').toMatch(/^\/hr\/people\/[\w-]+$/);
    // Child lock nh-369.10: NH-375 adds Upload staff once, after Export (where and how is judged in nh-375-page.spec.ts AC-B1).
    await expect(page.getByText(/Upload staff/i), 'Upload staff once, NH-375\'s button').toHaveCount(1);
    await addPerson(page).click();
    await expect(page, 'Add a person goes to /hr/employees/new').toHaveURL(/\/hr\/employees\/new$/);
    // The other count lines.
    for (const [counts, line] of [[{ people: 1, starting_soon: 0 }, '1 person'], [{ people: 12, starting_soon: 0 }, '12 people'], [{ people: 1, starting_soon: 1 }, '1 person · 1 starting soon']] as const) {
      people!.counts = { ...counts };
      await page.goto(PEOPLE);
      await expect(main(page).getByText(line, { exact: true }), `count line "${line}"`).toBeVisible();
      await expect(main(page).getByText(/starting soon/), line).toHaveCount(line.includes('soon') ? 1 : 0);
    }
  });

  test('AC-12 Filters drive the call and the address: one call after the pause, status and department with page 1, the address holds them, Back restores, a reload opens the same filters and page, "Showing 51–100 of 120 people"', async ({ page, signIn, cognito, modules, people, hr }) => {
    screen();
    people!.people = [...many(120), P({ person_id: 'p-mok', first_name: 'Thandi', last_name: 'Mokoena', department: 'Sales' })];
    await asHr(page, signIn, cognito, modules, hr);
    await expect(table(page).locator('tbody tr')).toHaveCount(50);
    expect(people!.listCalls().at(-1)!.query, 'the first call has no filters').toEqual({});
    expect(people!.listCalls().every((c) => /^Bearer /.test(c.auth)), 'every call carries the token').toBe(true);
    let n = people!.listCalls().length;
    await search(page).pressSequentially('mok', { delay: 60 });
    await expect.poll(() => people!.listCalls().length, { message: 'one call after the pause' }).toBe(n + 1);
    await page.waitForTimeout(700);
    expect(people!.listCalls().length, 'not one call per key').toBe(n + 1);
    expect(people!.listCalls().at(-1)!.query, 'with q=mok').toEqual({ q: 'mok' });
    await expect(page).toHaveURL(/[?&]q=mok(&|$)/);
    await expect(table(page).locator('tbody tr')).toHaveCount(1);
    n = people!.listCalls().length;
    await statusSelect(page).selectOption({ label: 'Active' });
    await expect.poll(() => people!.listCalls().length).toBe(n + 1);
    expect(people!.listCalls().at(-1)!.query, 'status with the search, page 1').toEqual({ q: 'mok', status: 'ACTIVE' });
    await expect(page).toHaveURL(/status=ACTIVE/);
    n = people!.listCalls().length;
    await deptSelect(page).selectOption({ label: 'Sales' });
    await expect.poll(() => people!.listCalls().length).toBe(n + 1);
    expect(people!.listCalls().at(-1)!.query, 'department too').toEqual({ q: 'mok', status: 'ACTIVE', department: 'Sales' });
    await expect(page).toHaveURL(/department=Sales/);
    await page.goBack();
    await expect(page).not.toHaveURL(/department=/);
    await expect(deptSelect(page).locator('option:checked'), 'Back restores the department').toHaveText('All departments');
    await expect(statusSelect(page).locator('option:checked'), 'and keeps the status').toHaveText('Active');
    await expect(search(page)).toHaveValue('mok');
    expect(people!.listCalls().at(-1)!.query, 'and lists again with the earlier filters').toEqual({ q: 'mok', status: 'ACTIVE' });
    // Paging.
    await page.goto(PEOPLE);
    await expect(table(page).locator('tbody tr')).toHaveCount(50);
    // A phone hides the page numbers (the design system shows "Page 1 of 3" and Next instead).
    const toPage2 = (page.viewportSize()?.width ?? 1280) < 768 ? 'Next page' : 'Page 2';
    await main(page).getByRole('link', { name: toPage2, exact: true }).or(main(page).getByRole('button', { name: toPage2, exact: true })).first().click();
    await expect(page).toHaveURL(/[?&]page=2(&|$)/);
    await expect(main(page).getByText(/Showing\s*51–100\s*of\s*121\s*people/), 'page 2 of 121').toBeVisible();
    expect(people!.listCalls().at(-1)!.query.page, 'the call asks for page 2').toBe('2');
    const firstOnTwo = await table(page).locator('tbody tr').first().innerText();
    // Changing a filter goes back to page 1.
    await statusSelect(page).selectOption({ label: 'Everyone' });
    await expect.poll(() => people!.listCalls().at(-1)!.query).toEqual({ status: 'all' });
    await expect(page).not.toHaveURL(/page=2/);
    // A reload of a full address.
    people!.people = many(120);
    await page.goto(`${PEOPLE}?q=a&status=ACTIVE&page=2`);
    await expect(main(page).getByText(/Showing\s*51–100\s*of\s*120\s*people/), 'reloading opens page 2 of 120').toBeVisible();
    expect(people!.listCalls().at(-1)!.query, 'with those filters and that page').toEqual({ q: 'a', status: 'ACTIVE', page: '2' });
    await expect(search(page)).toHaveValue('a');
    await expect(statusSelect(page).locator('option:checked')).toHaveText('Active');
    await page.reload();
    await expect(main(page).getByText(/Showing\s*51–100\s*of\s*120\s*people/), 'and so does a reload').toBeVisible();
    void firstOnTwo;
  });

  test('AC-13 States: loading shows the skeleton; total 0 with no filter "No one yet"; with a filter "No people match" and its line; a 500 shows the danger message and Try again repeats the call; a page past the last shows the last page', async ({ page, signIn, cognito, modules, people, hr }) => {
    screen();
    people!.people = [];
    people!.hold = true;
    await signInAs(page, signIn, cognito, modules, hr, /\/hr$/);
    await page.goto(PEOPLE);
    await expect(main(page).locator('pp-skeleton-group'), 'loading: the skeleton').toBeVisible();
    people!.hold = false;
    people!.release();
    await expect(main(page).getByText('No one yet', { exact: true }), 'an empty company').toBeVisible();
    await expect(table(page)).toHaveCount(0);
    await page.goto(`${PEOPLE}?q=zzz`);
    await expect(main(page).getByText('No people match', { exact: true }), 'no match').toBeVisible();
    await expect(main(page).getByText('Check the spelling, or try part of a name.', { exact: true })).toBeVisible();
    await expect(main(page).getByText('No one yet', { exact: true })).toHaveCount(0);
    people!.people = SMALL;
    people!.failList = 1;
    await page.goto(PEOPLE);
    await expect(main(page).getByText('People could not be loaded.', { exact: true }), 'a 500').toBeVisible();
    await expect(main(page).locator('pp-section-message'), 'as a section message').toHaveCount(1);
    const n = people!.listCalls().length;
    await main(page).getByRole('button', { name: 'Try again', exact: true }).click();
    await expect(table(page).locator('tbody tr'), 'Try again shows the rows').toHaveCount(4);
    expect(people!.listCalls().length, 'with one more call').toBe(n + 1);
    await expect(main(page).getByText('People could not be loaded.', { exact: true })).toHaveCount(0);
    people!.people = many(60);
    await page.goto(`${PEOPLE}?page=5`);
    await expect(main(page).getByText(/Showing\s*51–60\s*of\s*60\s*people/), 'an old link past the end shows the last page').toBeVisible();
    await expect(table(page).locator('tbody tr')).toHaveCount(10);
  });

  test('AC-14 Export: calls the export with the current filters and no page, saves the file under the answer\'s name, busy while it works with no second call, a 500 shows the export line and the table stays', async ({ page, signIn, cognito, modules, people, hr }) => {
    screen();
    people!.people = many(180); // 60 in Sales: page 2 is a real page, so the export is pressed with page=2 in the address
    people!.exportName = 'people-2026-12-12.csv';
    await asHr(page, signIn, cognito, modules, hr, `${PEOPLE}?status=ACTIVE&department=Sales&page=2`);
    await expect(table(page).locator('tbody tr').first()).toBeVisible();
    await expect(page, 'on page 2 when Export is pressed').toHaveURL(/[?&]page=2(&|$)/);
    people!.hold = true;
    const download = page.waitForEvent('download');
    await exportButton(page).click();
    await expect.poll(() => people!.exportCalls().length).toBe(1);
    await expect(exportButton(page), 'busy while it works').toHaveAttribute('aria-busy', 'true');
    await exportButton(page).click({ force: true });
    await page.waitForTimeout(400);
    expect(people!.exportCalls().length, 'a second press makes no second call').toBe(1);
    people!.hold = false;
    people!.release();
    const file = await download;
    expect(file.suggestedFilename(), 'saved under the answer\'s name').toBe('people-2026-12-12.csv');
    expect(people!.exportCalls()[0]!.query, 'the current filters, no page').toEqual({ status: 'ACTIVE', department: 'Sales' });
    expect(people!.exportCalls()[0]!.auth, 'through the API client, with the token').toMatch(/^Bearer /);
    await expect(exportButton(page)).not.toHaveAttribute('aria-busy', 'true');
    people!.failExport = 1;
    const rowsBefore = await table(page).locator('tbody tr').count();
    const listBefore = people!.listCalls().length;
    await exportButton(page).click();
    await expect(main(page).getByText('People could not be exported. Try again.', { exact: true }), 'a failed export').toBeVisible();
    await expect(table(page).locator('tbody tr'), 'the table stays').toHaveCount(rowsBefore);
    expect(people!.listCalls().length, 'the list is not loaded again').toBe(listBefore);
  });

  test('AC-15 Phone: title, count line, Export, Add a person, Search, Status and Department visible and not under the top bar; rows stack with labels; nothing scrolls sideways; the drawer shows Records, People', async ({ page, signIn, cognito, modules, people, hr }, testInfo) => {
    screen();
    test.skip(testInfo.project.name !== 'phone-390', 'The phone criterion.');
    people!.people = SMALL;
    people!.counts = { people: 42, starting_soon: 2 };
    await asHr(page, signIn, cognito, modules, hr);
    const bar = await page.locator('pp-top-navigation').boundingBox();
    const items = [
      main(page).getByRole('heading', { level: 1, name: 'People' }), main(page).getByText('42 people · 2 starting soon', { exact: true }), exportButton(page), addPerson(page),
      search(page), statusSelect(page), deptSelect(page),
    ];
    for (const l of items) {
      await l.scrollIntoViewIfNeeded();
      await expect(l).toBeVisible();
      const box = (await l.boundingBox())!;
      const top = (await page.locator('pp-top-navigation').boundingBox())!;
      expect(box.y, `${await l.evaluate((e) => (e.textContent || e.getAttribute('aria-label') || e.tagName).trim().slice(0, 30))}: not under the top bar`).toBeGreaterThanOrEqual(top.y + top.height - 1);
      expect(box.x + box.width, 'inside the screen').toBeLessThanOrEqual(391);
    }
    void bar;
    const row = table(page).locator('tbody tr').first();
    const rb = (await row.boundingBox())!;
    const cellBoxes = await row.getByRole('cell').evaluateAll((cs) => cs.map((c) => c.getBoundingClientRect().y));
    expect(new Set(cellBoxes.map(Math.round)).size, 'a row stacks: its cells sit one under another').toBeGreaterThan(3);
    expect(rb.width, 'a stacked row fits the screen').toBeLessThanOrEqual(391);
    // A stacked cell shows its label above the value (the design system draws it from data-label).
    const labelled = await table(page).locator('tbody tr').first().getByRole('cell').evaluateAll((cs) => cs.map((c) => {
      const before = getComputedStyle(c, '::before').content.replace(/^"|"$/g, '');
      return before && before !== 'none' ? before : '';
    }));
    expect(labelled.filter((t) => /^(Job title|Department|Manager|Status|Start date)$/.test(t)).sort(), 'stacked cells carry their labels').toEqual(['Department', 'Job title', 'Manager', 'Start date', 'Status']);
    const sideways = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(sideways, 'nothing scrolls sideways').toBeLessThanOrEqual(0);
    await openSidebar(page);
    await expect(sidebar(page).getByRole('list', { name: 'Records', exact: true }).getByRole('link'), 'the drawer shows Records, People').toHaveText(['People']);
  });

  test('AC-16 Design system: the page uses the parts the spec names and carries no styles of its own; verify:design passes', async ({}, testInfo) => {
    once(testInfo);
    const app = join(REPO, 'pepla-web', 'src', 'app');
    const routes = readFileSync(join(app, 'app.routes.ts'), 'utf8');
    const m = /path:\s*'people'\s*,\s*loadComponent:\s*\(\)\s*=>\s*import\('([^']+)'\)\.then\(\(m\)\s*=>\s*m\.(\w+)\)\s*,\s*title:\s*'People · Naleko People'/.exec(routes);
    expect(m, 'the hr child route people loads one page, titled "People · Naleko People"').not.toBeNull();
    const hrBlock = routes.slice(routes.indexOf("path: 'hr'"), routes.indexOf("path: 'people'"));
    expect(hrBlock, 'and it is a child of the hr route (hrGuard and the HR shell)').not.toMatch(/\n\s{2}\{ path: '/);
    const file = join(app, `${m![1]!.replace(/^\.\//, '')}.ts`);
    const src = readFileSync(file, 'utf8');
    for (const tag of ['pp-page-header', 'pp-search', 'pp-select', 'pp-person-status', 'pp-pagination', 'pp-empty-state', 'pp-section-message', 'pp-skeleton-group', 'pp-avatar']) expect.soft(src, `uses <${tag}>`).toContain(`<${tag}`);
    expect.soft(src, 'uses the ppTable directive with stack').toMatch(/ppTable[^>]*\[?stack\]?/);
    expect.soft(src, 'uses ppButton').toMatch(/\bppButton\b/);
    expect.soft(src, 'pagination with noun people, page size 50 and urlParam page').toMatch(/<pp-pagination[^>]*noun="people"[^>]*/);
    expect.soft(src.match(/<pp-pagination[^>]*>/)?.[0] ?? '', 'urlParam="page"').toMatch(/urlParam="page"/);
    expect.soft(src, 'no styles of its own').not.toMatch(/\bstyles\s*:|styleUrls?\s*:|\sstyle="|\[style[.\]]|\[ngStyle\]/);
    const v = spawnSync(process.execPath, [join(REPO, 'pepla-web', 'scripts', 'verify-design.mjs')], { cwd: join(REPO, 'pepla-web'), encoding: 'utf8', timeout: 120_000 });
    expect(v.status, `verify:design passes (${(v.stdout + v.stderr).slice(-500)})`).toBe(0);
  });
});

// ---------------------------------------------------------------- AC-17 On pepla-dev (the one dev test; judged after merge)

test('AC-17 @pepla-dev Company walk on the real API: HR A registers a person and finds them within 60 s; HR B does not, B\'s list holds none of A\'s ids, B\'s file holds no A row; the employee gets 403', async ({ page, signIn, hr, employee }, testInfo) => {
  test.skip(!ON_DEV, 'Runs on pepla-dev only: AC-1 to AC-16 hold the rest before merge.');
  test.skip(testInfo.project.name !== 'desktop-1280', 'Runs once, at one width.');
  test.setTimeout(6 * 60_000);
  const envText = readFileSync(join(__dirname, '..', '..', 'src', 'environments', 'environment.ts'), 'utf8');
  const api = /employeesApiUrl\s*:\s*['"]([^'"]+)['"]/.exec(envText)?.[1]?.replace(/\/+$/, '');
  expect(api, 'environment.ts names employeesApiUrl').toBeTruthy();
  const bLogin = { email: process.env['E2E_B_HR_EMAIL'] ?? '', password: process.env['E2E_B_HR_PASSWORD'] ?? '' };
  expect(bLogin.email && bLogin.password, 'company B\'s HR login (E2E_B_HR_EMAIL, E2E_B_HR_PASSWORD) is set in the main run').toBeTruthy();
  const tokenOf = async (login: { email: string; password: string }): Promise<string> => {
    let token = '';
    const listen = async (r: import('@playwright/test').Response) => {
      if (!/cognito-idp\.[a-z0-9-]+\.amazonaws\.com/.test(r.url()) || r.request().method() !== 'POST') return;
      try { const b = (await r.json()) as { AuthenticationResult?: { IdToken?: string } }; if (b.AuthenticationResult?.IdToken) token = b.AuthenticationResult.IdToken; } catch { /* not JSON */ }
    };
    page.on('response', listen);
    await forgetSignIn(page);
    await signIn.open();
    await signIn.signInAs(login);
    await expect.poll(() => token, { message: `Cognito hands ${login.email.split('@')[0]} an ID token`, timeout: 30_000 }).not.toBe('');
    page.off('response', listen);
    return token;
  };
  const a = await tokenOf(hr);
  const h = (t: string) => ({ Authorization: `Bearer ${t}` });
  const partners = (await (await page.request.get(`${api}/v1/hr-partners`, { headers: h(a) })).json().catch(() => ({}))) as any;
  const list0 = partners.hr_partners ?? partners.partners ?? partners ?? [];
  const hrId = list0[0]?.hr_staff_id ?? list0[0]?.staff_id ?? list0[0]?.id;
  const last = `Nhpeople${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
  const created = await page.request.post(`${api}/v1/employees`, {
    headers: { ...h(a), 'Content-Type': 'application/json' },
    data: { first_name: 'Ereo', last_name: last, email: `e2e.run-nh369-${Date.now()}@blackhole.postmarkapp.com`, phone: '000 000 0000', department: 'Operations', job_title: 'Tester', hr_staff_id: hrId, planned_start_date: '2099-02-01' },
  });
  expect(created.status(), `createEmployee answers 201 (${(await created.text()).slice(0, 200)})`).toBe(201);
  const getJson = async (path: string, t: string) => { const r = await page.request.get(`${api}${path}`, { headers: h(t) }); return { status: r.status(), body: (await r.json().catch(() => null)) as any, text: '' }; };
  let found: any = null;
  for (let i = 0; i < 13 && !found; i++) {
    const r = await getJson(`/v1/people?q=${encodeURIComponent(last)}&status=all`, a);
    expect(r.status, `A's list answers 200 (${JSON.stringify(r.body).slice(0, 200)})`).toBe(200);
    found = (r.body.people ?? []).find((p: any) => p.last_name === last) ?? null;
    if (!found) await new Promise((res) => setTimeout(res, 5_000));
  }
  expect(found, 'within 60 seconds A\'s HR finds the new person').toBeTruthy();
  // A's ids (every page; dev holds many test people).
  const idsFor = async (t: string): Promise<Set<string>> => {
    const out = new Set<string>();
    for (let p = 1; p < 200; p++) {
      const r = await getJson(`/v1/people?status=all&page=${p}`, t);
      expect(r.status, `list page ${p}`).toBe(200);
      for (const x of r.body.people ?? []) out.add(x.person_id);
      if (p * (r.body.page_size ?? 50) >= r.body.total) break;
    }
    return out;
  };
  const aIds = await idsFor(a);
  expect(aIds.has(found.person_id), 'A\'s whole list holds the person').toBe(true);
  const b = await tokenOf(bLogin);
  const bSearch = await getJson(`/v1/people?q=${encodeURIComponent(last)}&status=all`, b);
  expect([bSearch.status, bSearch.body?.total], 'B\'s HR does not find them').toEqual([200, 0]);
  const bIds = await idsFor(b);
  expect([...bIds].filter((x) => aIds.has(x)), 'B\'s list holds none of A\'s ids').toEqual([]);
  const file = await page.request.get(`${api}/v1/people/export?status=all`, { headers: h(b) });
  expect(file.status(), 'B\'s export answers 200').toBe(200);
  const csv = await file.text();
  expect(csv, 'B\'s file holds no A row').not.toContain(last);
  const e = await tokenOf(employee);
  const er = await getJson('/v1/people', e);
  expect([er.status, er.body], 'the employee gets 403 with the people-list words').toEqual([403, REFUSED]);
});
