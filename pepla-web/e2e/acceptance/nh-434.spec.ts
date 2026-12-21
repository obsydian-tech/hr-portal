import { expect, test, ON_DEV } from './support/fixtures';
import { firstDifference } from './support/ten-04/walk';
import { LIST, dynamoCalls, listEvent, row, runHandler, type Caller, type Row, type World } from './support/onb-09/lambda-harness';

/**
 * NH-434 · The employee list comes back short when other companies' rows share the table (Jira NH-434; found by the dev
 * company walk, TEN-04 AC-7: company A's list read 41 before and 40 after company B's create).
 * Amber, small. One test per acceptance criterion, written from the card before any code.
 * Spec: /mnt/project-files/onboarding-cards/specs/NH-434.md (21 Dec 2026).
 *
 * The real getEmployees runs in its own Node process against a fake DynamoDB (support/onb-09/fake-aws, which reads a Scan
 * page first and filters it after, as DynamoDB does, and answers ScannedCount). Nothing here calls AWS or any AI.
 * The company is the founding (legacy) one: its rows have no company on them, so it reads the table with a Scan.
 */

const FOUNDING = 'ten_f0undingc0mpany0000000000a';
const OTHER = 'ten_c3w4lkc0mpanyc0000000000ab';
const HR: Caller = { kind: 'jwt', email: 'thandi.demo-hr@kestrel-foods.co.za', groups: ['hr_staff'], givenName: 'Thandi', familyName: 'Demo-HR' };
const ENV = { LEGACY_TENANT_ID: FOUNDING };

function only434(testInfo: { project: { name: string } }): void {
  test.skip(ON_DEV, 'No-backend run only: it runs the Lambda against a fake AWS.');
  test.skip(testInfo.project.name !== 'desktop-1280', 'Runs the Lambda once: it has no screen width.');
}

/** One person. A founding-company row carries no company; another company's row carries its own. */
const person = (id: string, mine: boolean, stage = 'ACTIVE'): Row =>
  row({
    employee_id: id,
    first_name: 'First' + id,
    last_name: 'Last' + id,
    email: `${id.toLowerCase()}@kestrel-foods.co.za`,
    stage,
    department: 'Finance',
    job_title: 'Bookkeeper',
    created_at: '2026-11-01T08:00:00.000Z',
    created_by: 'E2EHR01',
    hr_staff_email: 'jane.smith@kestrel-foods.co.za',
    ...(mine ? {} : { tenant_id: OTHER }),
  });

const worldOf = (employees: Row[], pageSize = 1000): World => ({ tables: { employees, documents: [], 'document-verification': [], 'talent-flow-users': [] }, pageSize });

/** GET /v1/employees as the founding company's HR login. */
function listAs(world: World, query: Record<string, string> = {}) {
  const event = listEvent(HR, query) as any;
  event.requestContext.authorizer.jwt.claims.tenant_id = FOUNDING;
  return runHandler(LIST, world, event, ENV);
}

/** Every page, following lastKey: each answer's ids, and the number of Scans each page cost. */
function pagesOf(world: World, query: Record<string, string> = {}) {
  const pages: Array<{ ids: string[]; count: number; more: boolean; scans: number }> = [];
  let key: string | undefined;
  do {
    const run = listAs(world, { ...query, ...(key ? { lastKey: key } : {}) });
    expect(run.error, 'getEmployees finishes without throwing').toBeUndefined();
    expect(run.status, `getEmployees answers 200 (${run.raw.slice(0, 200)})`).toBe(200);
    const items = (run.body?.items ?? []) as Array<{ employee_id: string }>;
    pages.push({ ids: items.map((i) => i.employee_id), count: run.body?.count, more: !!run.body?.lastKey, scans: dynamoCalls(run).filter((c) => c.op === 'Scan').length });
    key = run.body?.lastKey;
  } while (key && pages.length < 40);
  return pages;
}

/** 120 rows, every sixth another company's (20 of them), the rest the founding company's (100). */
const mixed = (stage = (_i: number) => 'ACTIVE'): Row[] =>
  Array.from({ length: 120 }, (_, i) => person(`EMP-434${String(i).padStart(3, '0')}`, i % 6 !== 0, stage(i)));
const idOf = (r: Row) => String((r as any).employee_id.S);
const isMine = (r: Row) => (r as any).tenant_id === undefined;
const mineIn = (rows: Row[]) => rows.filter(isMine).map(idOf);

test.describe('NH-434 · a page of the employee list is full of the company\'s own rows', () => {
  test('AC-1 The ids used here are company ids', async ({}, testInfo) => {
    only434(testInfo);
    expect.soft(FOUNDING, 'the founding id has the shape of a company id').toMatch(/^ten_[0-9a-z]{26}$/);
    expect.soft(OTHER, 'the other id has the shape of a company id').toMatch(/^ten_[0-9a-z]{26}$/);
  });

  test('AC-2 A page holds 50 of the company\'s people although other companies\' rows sit among the first 50 scanned', async ({}, testInfo) => {
    only434(testInfo);
    const rows = mixed();
    const pages = pagesOf(worldOf(rows));
    expect.soft(pages[0]?.ids.length, 'the first page holds 50 people, not the 41 that survive the filter of the first 50 rows').toBe(50);
    expect.soft(pages[0]?.count, 'its count says 50').toBe(50);
    expect.soft(pages[1]?.ids.length, 'the second page holds 50 people').toBe(50);
    expect.soft(pages[0]?.more, 'more follows the first page').toBe(true);
  });

  test('AC-3 Following the pages gives each of the company\'s people once, and nobody else', async ({}, testInfo) => {
    only434(testInfo);
    const rows = mixed();
    const pages = pagesOf(worldOf(rows));
    const all = pages.flatMap((p) => p.ids);
    expect.soft(new Set(all).size, 'nobody is answered twice').toBe(all.length);
    expect.soft([...all].sort(), 'exactly the company\'s 100 people, none from another company').toEqual(mineIn(rows).sort());
    expect.soft(pages.at(-1)?.more, 'the last page says there is no more').toBe(false);
  });

  test('AC-4 The same list, read before and after another company adds a row, is the same', async ({}, testInfo) => {
    only434(testInfo);
    const rows = mixed();
    const before = pagesOf(worldOf(rows)).flatMap((p) => p.ids).sort();
    // company B's create: one more row of another company, landing among the first rows scanned
    const added = [person('EMP-434-NEW', false), ...rows];
    const after = pagesOf(worldOf(added)).flatMap((p) => p.ids).sort();
    expect.soft(after, 'the company\'s list does not move when another company adds a row').toEqual(before);
    const firstPage = pagesOf(worldOf(added))[0];
    expect.soft(firstPage?.ids.length, 'and the first page is still 50 people').toBe(50);
  });

  test('AC-5 A limit in the question is the page size, and the stage filter still applies', async ({}, testInfo) => {
    only434(testInfo);
    const rows = mixed((i) => (i % 2 === 0 ? 'ACTIVE' : 'INVITED'));
    const ten = pagesOf(worldOf(rows), { limit: '10' });
    expect.soft(ten[0]?.ids.length, 'limit=10 gives a first page of 10').toBe(10);
    expect.soft(ten.every((p) => p.ids.length <= 10), 'no page is longer than 10').toBe(true);
    const active = pagesOf(worldOf(rows), { stage: 'ACTIVE' });
    const wanted = rows.filter((r) => isMine(r) && (r as any).stage.S === 'ACTIVE').map(idOf).sort();
    expect.soft(active.flatMap((p) => p.ids).sort(), 'stage=ACTIVE answers the company\'s ACTIVE people, all of them').toEqual(wanted);
    expect.soft(active[0]?.ids.length, 'a page of them is full').toBe(Math.min(50, wanted.length));
  });

  test('AC-6 When no row is lost to the company filter, a page still costs one read', async ({}, testInfo) => {
    only434(testInfo);
    const rows = Array.from({ length: 30 }, (_, i) => person(`EMP-434${String(i).padStart(3, '0')}`, true));
    const pages = pagesOf(worldOf(rows, 4));
    expect.soft(pages.length, 'with 4 rows to a read the 30 people come in more than one page').toBeGreaterThan(1);
    expect.soft(pages.every((p) => p.scans === 1), 'every page cost exactly one Scan').toBe(true);
    expect.soft(pages.flatMap((p) => p.ids).length, 'and all 30 people are answered').toBe(30);
  });

  test('AC-7 A table with nothing of the company\'s answers an empty list and ends', async ({}, testInfo) => {
    only434(testInfo);
    const rows = Array.from({ length: 200 }, (_, i) => person(`EMP-434${String(i).padStart(3, '0')}`, false));
    const pages = pagesOf(worldOf(rows));
    expect.soft(pages.flatMap((p) => p.ids), 'nobody is answered').toEqual([]);
    expect.soft(pages.at(-1)?.more, 'the answer ends').toBe(false);
    expect.soft(pages.length, 'it ends in a few answers').toBeLessThan(10);
  });

  test('AC-8 Another company\'s person is never in an answer, at any page', async ({}, testInfo) => {
    only434(testInfo);
    const rows = mixed();
    const others = new Set(rows.filter((r) => !isMine(r)).map(idOf));
    const leaked = pagesOf(worldOf(rows)).flatMap((p) => p.ids).filter((id) => others.has(id));
    expect.soft(leaked, 'no other company\'s person appears').toEqual([]);
  });

  // Child lock ten-04.13: the walk says which people moved when company A's list is not as it was.
  test('AC-9 When two answers differ, the line names the people only in one of them', async ({}, testInfo) => {
    only434(testInfo);
    const list = (...ids: string[]) => JSON.stringify({ count: ids.length, items: ids.map((employee_id) => ({ employee_id, first_name: 'X' })) });
    const gone = firstDifference(list('EMP-a', 'EMP-b', 'EMP-c'), list('EMP-a', 'EMP-c'));
    expect.soft(gone, 'a person who is no longer there is named').toMatch(/only before:[^;]*EMP-b/);
    expect.soft(gone, 'and the ones who stayed are not named as moved').not.toMatch(/only (before|after):[^;]*EMP-a/);
    const came = firstDifference(list('EMP-a'), list('EMP-a', 'EMP-z'));
    expect.soft(came, 'a person who is new is named').toMatch(/only after:[^;]*EMP-z/);
    const same = firstDifference('{"a":1,"data":{"x":1}}', '{"a":1,"data":{"x":2}}');
    expect.soft(same, 'an answer with no people says nothing about people').not.toMatch(/only (before|after)/);
    expect.soft(same, 'and still says what it was and what it is now').toContain('"x":1');
  });
});
