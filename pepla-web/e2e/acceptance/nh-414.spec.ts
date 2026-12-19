import { readFileSync } from 'node:fs';
import type { BrowserContext, Download, Page, Route } from '@playwright/test';
import { ON_DEV, expect, test as base, type Login } from './support/fixtures';
import type { CognitoFake, FakeAccount } from './support/cognito-fake';
import { ModulesFake } from './support/mod-02/modules-fake';
import { PeopleFake, many, type FakePerson } from './support/nh-369/people-fake';

/**
 * NH-414 People list export file name (spec onboarding-cards/specs/NH-414.md, amber; card notes cards/nh-414.md). One test per criterion.
 *
 * On dev and prod the employees API does not expose Content-Disposition (infra/apigateway.tf expose_headers = []), so the browser cannot
 * read the server's file name. The app then names the file people-<today in South Africa>.csv itself. The NH-369 stand-in always exposes the
 * header, so these tests add one more route on the export address, newer than the stand-in's (Playwright tries the newest route first), that
 * answers the same file with the header hidden (AC-1 to AC-5, AC-8) or present without a file name (AC-7). nh-369.spec.ts and
 * support/nh-369/* are only read (D-414.2), so no child lock.
 *
 * Clock (spec check F-2): sign in with the real clock, then set the page's clock to a moment in the past, then open the People list, because
 * the Cognito stand-in mints its tokens on the real clock. The page's zone is Africa/Johannesburg (acceptance config); AC-2 and AC-4 also run
 * with the page in America/New_York and in UTC, so a build that uses the browser's own day is caught.
 * AC-1 to AC-8 run at 1280 and 390 against the stand-ins. AC-9 is the one dev test (@pepla-dev), once at 1280, on the real API.
 * Nothing here calls Bedrock or any paid AI.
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
const screen = () => test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the people stand-in.');
const PEOPLE = '/hr/people';
const DATED = /^people-\d{4}-\d{2}-\d{2}\.csv$/;
const EXPORT_FAILED = 'People could not be exported. Try again.';

// Copied from nh-369.spec.ts (not exported there; a spec file cannot import another spec file).
const main = (page: Page) => page.locator('main');
const table = (page: Page) => main(page).getByRole('table', { name: 'People', exact: true });
const exportButton = (page: Page) => main(page).getByRole('button', { name: 'Export', exact: true });
async function signInAs(page: Page, signIn: any, cognito: CognitoFake | null, modules: ModulesFake | null, who: Login, lands: RegExp): Promise<void> {
  if (cognito && cognito.subOf(who.email) === undefined) cognito.addAccount(who as unknown as FakeAccount);
  modules?.assign(who.email, 'A');
  await signIn.open();
  await signIn.signInAs(who);
  await expect(page).toHaveURL(lands, { timeout: 20_000 });
}
const P = (o: Partial<FakePerson> & { person_id: string; first_name: string; last_name: string }): FakePerson => ({ status: 'ACTIVE', job_title: 'Baker', department: 'Production', manager_name: 'Pieter van Wyk', start_date: '2025-03-01', ...o });
const SMALL: FakePerson[] = [
  P({ person_id: 'p-thandi', first_name: 'Thandi', last_name: 'Mokoena', department: 'Sales' }),
  P({ person_id: 'p-sipho', first_name: 'Sipho', last_name: 'Dube', status: 'NEW', department: 'Transport', start_date: '2026-12-20' }),
];

/**
 * The export answer as the real API gives it to a page on another address: the same file, but the browser may not read its name
 * ('hidden': Content-Disposition sent, not exposed) or the header is readable with no file name in it ('bare': `attachment`).
 * Only GET .../v1/people/export is answered here; the preflight and the list fall through to the NH-369 stand-in. The call is recorded
 * on the stand-in and needs a Bearer token, as the stand-in's own export does.
 */
async function exportAnswer(context: BrowserContext, people: PeopleFake, mode: 'hidden' | 'bare'): Promise<void> {
  await context.route(/^https:\/\/employees-api\.invalid\/v1\/people\/export(\?.*)?$/, async (route: Route) => {
    const req = route.request();
    if (req.method() !== 'GET') return route.fallback();
    const url = new URL(req.url());
    const auth = (await req.allHeaders())['authorization'] ?? '';
    people.calls.push({ route: 'export', query: Object.fromEntries(url.searchParams), auth, at: Date.now() });
    const base = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization,content-type', 'access-control-allow-methods': 'GET,OPTIONS' };
    if (!/^Bearer eyJ[\w-]+\.eyJ[\w-]+\.[\w-]*$/.test(auth)) return route.fulfill({ status: 401, headers: base, contentType: 'application/json', body: JSON.stringify({ message: 'Unauthorized' }) });
    const headers: Record<string, string> = mode === 'hidden'
      ? { ...base, 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="${people.exportName}"`, 'cache-control': 'no-store' }
      : { ...base, 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment', 'cache-control': 'no-store', 'access-control-expose-headers': 'Content-Disposition' };
    return route.fulfill({ status: 200, headers, body: people.exportBody });
  });
}

/** Sign in as HR with the real clock, then set the page's clock to `at` (a moment in the past), then open the People list. */
async function openAt(page: Page, signIn: any, cognito: CognitoFake | null, modules: ModulesFake | null, hr: Login, at: string, path = PEOPLE): Promise<void> {
  await signInAs(page, signIn, cognito, modules, hr, /\/hr$/);
  await page.clock.install({ time: new Date(at) });
  await page.goto(path);
  await expect(main(page).getByRole('heading', { level: 1, name: 'People', exact: true })).toBeVisible({ timeout: 20_000 });
  await expect(table(page).locator('tbody tr').first()).toBeVisible({ timeout: 20_000 });
}

/** Pin the page's clock to `at`, press Export, and give back the download. */
async function exportAt(page: Page, at: string): Promise<Download> {
  await page.clock.setFixedTime(new Date(at));
  const download = page.waitForEvent('download', { timeout: 20_000 });
  await exportButton(page).click();
  return download;
}

/** The checks every hidden-name moment shares: the exact name, never the bare name, the dated form (AC-5), and the file's bytes. */
async function expectSaved(file: Download, people: PeopleFake, name: string): Promise<void> {
  const got = file.suggestedFilename();
  expect(got, 'saved under the South African date of the moment').toBe(name);
  expect(got, 'never the bare name').not.toBe('people.csv');
  expect(got, 'always people-YYYY-MM-DD.csv').toMatch(DATED);
  const path = await file.path();
  expect(path, 'the file was saved').toBeTruthy();
  expect(readFileSync(path!).equals(Buffer.from(people.exportBody, 'utf8')), 'the saved bytes are the export answer, byte-order mark included').toBe(true);
}

// The moments (all in the past, spec check F-2) and the names they give.
const AC1 = { at: '2026-12-10T10:00:00.000Z', name: 'people-2026-12-10.csv' };
const AC2 = { at: '2026-12-10T22:30:00.000Z', name: 'people-2026-12-11.csv' };
const AC3 = { at: '2026-12-10T21:59:00.000Z', name: 'people-2026-12-10.csv' };
const AC4 = { at: '2025-12-31T22:00:00.000Z', name: 'people-2026-01-01.csv' };

async function hiddenCase(page: Page, context: BrowserContext, signIn: any, cognito: CognitoFake | null, modules: ModulesFake | null, people: PeopleFake, hr: Login, m: { at: string; name: string }): Promise<void> {
  people.people = SMALL;
  await exportAnswer(context, people, 'hidden');
  await openAt(page, signIn, cognito, modules, hr, m.at);
  const file = await exportAt(page, m.at);
  await expectSaved(file, people, m.name);
  expect(people.exportCalls().length, 'one export call, answered with the name hidden').toBe(1);
}

test.describe('NH-414 export name (1280 and 390)', () => {
  test('AC-1 Hidden name, daytime: at 10:00 UTC on 10 Dec 2026 the file saves as people-2026-12-10.csv with the export\'s bytes', async ({ page, context, signIn, cognito, modules, people, hr }) => {
    screen();
    await hiddenCase(page, context, signIn, cognito, modules, people!, hr, AC1);
  });

  test('AC-2 Hidden name, late evening: at 22:30 UTC on 10 Dec 2026 (already 11 Dec in South Africa) the file saves as people-2026-12-11.csv', async ({ page, context, signIn, cognito, modules, people, hr }) => {
    screen();
    await hiddenCase(page, context, signIn, cognito, modules, people!, hr, AC2);
  });

  test('AC-3 Hidden name, just before midnight in South Africa: at 21:59 UTC on 10 Dec 2026 the file saves as people-2026-12-10.csv', async ({ page, context, signIn, cognito, modules, people, hr }) => {
    screen();
    await hiddenCase(page, context, signIn, cognito, modules, people!, hr, AC3);
  });

  test('AC-4 Hidden name, month and year turn: at 22:00 UTC on 31 Dec 2025 the file saves as people-2026-01-01.csv', async ({ page, context, signIn, cognito, modules, people, hr }) => {
    screen();
    await hiddenCase(page, context, signIn, cognito, modules, people!, hr, AC4);
  });

  test('AC-5 Never the bare name: at each of the AC-1 to AC-4 moments, on one page, the hidden-name file is never people.csv and always people-YYYY-MM-DD.csv', async ({ page, context, signIn, cognito, modules, people, hr }) => {
    screen();
    people!.people = SMALL;
    await exportAnswer(context, people!, 'hidden');
    await openAt(page, signIn, cognito, modules, hr, AC4.at); // the earliest moment
    const seen: string[] = [];
    for (const m of [AC1, AC2, AC3, AC4]) {
      const file = await exportAt(page, m.at);
      await expect(exportButton(page)).not.toHaveAttribute('aria-busy', 'true');
      seen.push(file.suggestedFilename());
    }
    for (const name of seen) {
      expect(name, 'never the bare name').not.toBe('people.csv');
      expect(name, 'always people-YYYY-MM-DD.csv').toMatch(DATED);
    }
    expect(seen, 'each moment named by its own South African day').toEqual([AC1.name, AC2.name, AC3.name, AC4.name]);
  });

  test('AC-6 Readable name still wins: with the header readable (people-2026-12-12.csv) and the clock at 10 Dec 2026, the file saves under the server\'s name', async ({ page, signIn, cognito, modules, people, hr }) => {
    screen();
    people!.people = SMALL;
    people!.exportName = 'people-2026-12-12.csv';
    await openAt(page, signIn, cognito, modules, hr, AC1.at);
    const file = await exportAt(page, AC1.at);
    expect(file.suggestedFilename(), 'the server\'s name, not the clock\'s date').toBe('people-2026-12-12.csv');
    expect(people!.exportCalls().length, 'answered by the stand-in, header readable').toBe(1);
  });

  test('AC-7 Header readable but with no file name (attachment): at 10:00 UTC on 10 Dec 2026 the file saves as people-2026-12-10.csv', async ({ page, context, signIn, cognito, modules, people, hr }) => {
    screen();
    people!.people = SMALL;
    await exportAnswer(context, people!, 'bare');
    await openAt(page, signIn, cognito, modules, hr, AC1.at);
    const file = await exportAt(page, AC1.at);
    expect(file.suggestedFilename(), 'dated when the header holds no file name').toBe(AC1.name);
    expect(file.suggestedFilename()).not.toBe('people.csv');
  });

  test('AC-8 One call, filters kept: with the name hidden, the export is called once with the page\'s filters and no page, the button is not busy after, and no error line shows', async ({ page, context, signIn, cognito, modules, people, hr }) => {
    screen();
    people!.people = many(180); // 60 in Sales: page 2 is a real page, so Export is pressed with page=2 in the address
    await exportAnswer(context, people!, 'hidden');
    await openAt(page, signIn, cognito, modules, hr, AC1.at, `${PEOPLE}?status=ACTIVE&department=Sales&page=2`);
    await expect(page, 'on page 2 when Export is pressed').toHaveURL(/[?&]page=2(&|$)/);
    await exportAt(page, AC1.at); // the name is judged in AC-1; this test is the call guard and passes with or without the dated name
    await page.waitForTimeout(400);
    expect(people!.exportCalls().length, 'one export call').toBe(1);
    expect(people!.exportCalls()[0]!.query, 'the current filters, no page').toEqual({ status: 'ACTIVE', department: 'Sales' });
    expect(people!.exportCalls()[0]!.auth, 'with the token').toMatch(/^Bearer /);
    await expect(exportButton(page), 'not busy afterwards').not.toHaveAttribute('aria-busy', 'true');
    await expect(main(page).getByText(EXPORT_FAILED, { exact: true }), 'no export error line').toHaveCount(0);
  });
});

// AC-2 and AC-4 again with the page in other zones: the name follows South Africa's day, not the browser's (planted fault f).
for (const zone of ['America/New_York', 'UTC']) {
  test.describe(`NH-414 export name, page zone ${zone} (1280 and 390)`, () => {
    test.use({ timezoneId: zone });

    test(`AC-2 Hidden name, late evening, page in ${zone}: at 22:30 UTC on 10 Dec 2026 the file saves as people-2026-12-11.csv`, async ({ page, context, signIn, cognito, modules, people, hr }) => {
      screen();
      await hiddenCase(page, context, signIn, cognito, modules, people!, hr, AC2);
    });

    test(`AC-4 Hidden name, month and year turn, page in ${zone}: at 22:00 UTC on 31 Dec 2025 the file saves as people-2026-01-01.csv`, async ({ page, context, signIn, cognito, modules, people, hr }) => {
      screen();
      await hiddenCase(page, context, signIn, cognito, modules, people!, hr, AC4);
    });
  });
}

// ---------------------------------------------------------------- AC-9 On pepla-dev (the one dev test; judged after merge)

/** Today's date in South Africa (UTC+2, no daylight saving) on the runner's clock. */
const sastNow = () => new Date(Date.now() + 2 * 3600 * 1000).toISOString().slice(0, 10);

test('AC-9 @pepla-dev Real API: HR A presses Export on People and the file saves as people-<South African date>.csv, never people.csv', async ({ page, signIn, hr }, testInfo) => {
  test.skip(!ON_DEV, 'Runs on pepla-dev only: AC-1 to AC-8 hold the rest before merge.');
  test.skip(testInfo.project.name !== 'desktop-1280', 'Runs once, at one width.');
  test.setTimeout(3 * 60_000);
  await signIn.open();
  await signIn.signInAs(hr);
  await expect(page).toHaveURL(/\/hr(\/|$|\?)/, { timeout: 30_000 });
  await page.goto(PEOPLE);
  await expect(main(page).getByRole('heading', { level: 1, name: 'People', exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(table(page)).toBeVisible({ timeout: 30_000 });
  const before = sastNow();
  const download = page.waitForEvent('download', { timeout: 60_000 });
  await exportButton(page).click();
  const file = await download;
  const after = sastNow();
  const name = file.suggestedFilename();
  expect(name, 'never the bare name').not.toBe('people.csv');
  expect(name, 'always people-YYYY-MM-DD.csv').toMatch(DATED);
  expect([`people-${before}.csv`, `people-${after}.csv`], 'dated with South Africa\'s day, taken just before or just after the click').toContain(name);
});
