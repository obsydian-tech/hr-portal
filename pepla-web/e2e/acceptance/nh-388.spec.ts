import AxeBuilder from '@axe-core/playwright';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { DocumentsFake, storedEmployee, type FakePerson } from './support/documents-fake';
import { EmployeesFake } from './support/employees-fake';
import { ChatFake, ROWS, SAID, type ChatProposal } from './support/chat-01/chat-fake';
import { FAKE, ON_DEV, avatarButton, expect, test as base, type Login, type SignInPage } from './support/fixtures';
import type { CognitoFake, FakeAccount } from './support/cognito-fake';
import { ModulesFake } from './support/mod-02/modules-fake';
import { forgetSignIn } from './support/sign-in-again';
import { stripComments } from './support/infra-harness';
import { CompanyFake, LONG_NAME, NAMES, type Company } from './support/nh-388/company-fake';
import { A, B, CARD_NAME, REPO, TENANTS, call, card, cards, devFoundingId, runSeed, seedCompanyBName, type Row, type Run } from './support/nh-388/world';

/**
 * NH-388 (MT-02) step A · Company name from the company card on screens; the "my company" read (Jira NH-388, red).
 * Spec: onboarding-cards/specs/NH-388.md (spec check round 2 PASS), step A items 1 to 14, AC-A1 to AC-A16. Card notes: cards/nh-388.md.
 * Lock acceptance-lock/nh-388. Steps B (nh-388-b) and C (nh-388-c) have their own files.
 *
 * AC-A1 to AC-A4 run the real handler (lambda/getCompanyModules/index.mjs) in a fresh Node process against support/nh-388/fake-aws.
 * AC-A5 reads Terraform and OpenAPI and runs the permission check. AC-A17 (spec item 11, the dev seed) runs scripts/ci/seed-dev.py
 * against MOD-01's fake boto3. These run once, at 1280, with no browser.
 * AC-A6 to AC-A14 and AC-A16 open the app with the fake API: the company read is support/nh-388/company-fake.ts (company A
 * "Kestrel Freight (Pty) Ltd", company B "Umoya Water Co": neither is the start page's "Mokoena Logistics", so a frame that still
 * reads the start page shows). Every screen test runs at 1280 and 390 unless it says one width.
 * AC-A15 is the one dev test (@pepla-dev, item 9): real sign-in, company B. Nothing here calls Bedrock or any paid AI.
 */

type Fixtures = { company: CompanyFake | null; modules: ModulesFake | null; chat: ChatFake | null; docs: DocumentsFake | null; list: EmployeesFake | null };
const test = base.extend<Fixtures>({
  company: [async ({ context, cognito }, use) => {
    if (ON_DEV) return use(null);
    const fake = new CompanyFake((email) => cognito!.subOf(email));
    await fake.install(context);
    await use(fake);
  }, { auto: true }],
  modules: [async ({ context, cognito }, use) => {
    if (ON_DEV) return use(null);
    const fake = new ModulesFake((email) => cognito!.subOf(email));
    await fake.install(context);
    await use(fake);
  }, { auto: true }],
  chat: [async ({ context, baseURL }, use) => {
    if (ON_DEV) return use(null);
    const fake = new ChatFake(new URL(baseURL!).origin);
    await fake.install(context);
    await use(fake);
  }, { auto: true }],
  docs: [async ({ context, baseURL }, use) => {
    if (ON_DEV) return use(null);
    const fake = new DocumentsFake(new URL(baseURL!).origin);
    await fake.install(context);
    await use(fake);
  }, { auto: true }],
  list: [async ({ context, baseURL }, use) => {
    if (ON_DEV) return use(null);
    const fake = new EmployeesFake(new URL(baseURL!).origin);
    await fake.install(context);
    await use(fake);
  }, { auto: true }],
});

const isPhone = (): boolean => test.info().project.name === 'phone-390';
const once = (): void => test.skip(ON_DEV || isPhone(), 'Runs once, at 1280, before merge: it runs the handler or reads files.');
const screen = (): void => test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the fake API.');
const desktopOnly = (): void => test.skip(ON_DEV || isPhone(), 'A desktop criterion: runs in the 1280 run.');
const phoneOnly = (): void => test.skip(ON_DEV || !isPhone(), 'A phone criterion: runs in the 390 run.');
const asText = (r: Run): string => `${r.status} ${r.raw.slice(0, 300)}${r.error ? ` ${r.error.name}: ${r.error.message.slice(0, 800)}` : ''}`;

// ------------------------------------------------------------------------------------------------ words (spec "Words")

/** W-388.2 (to confirm, rule 7a). */
const OFFLINE_SIGNED_IN = "We can't connect right now. Check your connection and try again.";
/** Today's words, kept on the shared sign-in, forgot-password and set-password pages. */
const OFFLINE_SHARED = "We can't reach Naleko People. Check your connection and try again.";
/** W-388.11 and W-388.12 (to confirm, rule 7a). */
const CARD_NOTE = 'Nothing leaves your company. Kept in Cape Town.';
const ROW_NOTE = 'Nothing leaves your company';
const PRODUCT = 'Naleko People';
const SEP = ' · ';
const homeName = (c: string): string => `${c} home`;

// ------------------------------------------------------------------------------------------------ people (cards/nh-388.md T-388.3)

type Who = FakeAccount & { company: Company; lands: RegExp; home: string };
const person = (p: Who): Who => p;
const WHO = {
  hrA: person({ ...FAKE.hr, company: 'A', lands: /\/hr$/, home: '/hr' }),
  recA: person({ email: 'sipho.zulu@kestrel-freight.co.za', givenName: 'Sipho', familyName: 'Zulu', groups: ['hr_staff', 'perm-recruitment'], company: 'A', lands: /\/hr$/, home: '/hr' }),
  hrB: person({ email: 'pieter.vanwyk@umoya-water.co.za', givenName: 'Pieter', familyName: 'van Wyk', groups: ['hr_staff'], company: 'B', lands: /\/hr$/, home: '/hr' }),
  adminA: person({ email: 'nomsa.dlamini@kestrel-freight.co.za', givenName: 'Nomsa', familyName: 'Dlamini', groups: ['admin'], company: 'A', lands: /\/admin\/ask-batsi$/, home: '/admin/ask-batsi' }),
  // Child lock nh-388.3 (NH-380 D-380.12): a manager's pages lead home to the person's own first page, so an employee who is also a manager goes to /start.
  managerA: person({ email: 'refilwe.sithole@kestrel-freight.co.za', givenName: 'Refilwe', familyName: 'Sithole', groups: ['manager', 'employee'], company: 'A', lands: /\/start(\/.*)?$/, home: '/start' }),
  empA: person({ ...FAKE.employee, company: 'A', lands: /\/start(\/.*)?$/, home: '/start' }),
};

type World = { page: Page; signIn: SignInPage; cognito: CognitoFake | null; company: CompanyFake | null; modules: ModulesFake | null };

async function enter(w: World, who: Who, opts: { wait?: boolean; here?: boolean } = {}): Promise<void> {
  if (w.cognito && w.cognito.subOf(who.email) === undefined) w.cognito.addAccount(who);
  w.company?.assign(who.email, who.company);
  w.modules?.assign(who.email, who.company);
  // `here`: sign in on the sign-in page the app is already showing (no page load), as a person on a shared computer does.
  if (opts.here) await expect(w.page, 'the app shows the sign-in page').toHaveURL(/\/sign-in(\?|$)/, { timeout: 15_000 });
  else await w.signIn.open();
  await w.signIn.signInAs({ email: who.email, password: 'winter-protea-2026' });
  await expect(w.page).toHaveURL(who.lands, { timeout: 20_000 });
  await expect(w.page.locator('main h1, main h2').first()).toBeVisible({ timeout: 20_000 });
  if (opts.wait !== false && w.company?.mode === 'ok') await expect.poll(() => w.company!.gets().length, { message: 'the app read GET /v1/company' }).toBeGreaterThan(0);
}

const banner = (page: Page): Locator => page.getByRole('banner');
const sideMenu = (page: Page): Locator => page.getByRole('navigation', { name: 'Main' });
/** The frame: the top bar and the side menu (the chat list on the Ask Batsi page has no company slot). */
async function frameText(page: Page): Promise<string> {
  return page.evaluate(() => {
    const parts = [...document.querySelectorAll('[role="banner"], [role="navigation"][aria-label="Main"]')];
    return parts.map((p) => [(p as HTMLElement).innerText, ...[...p.querySelectorAll('[aria-label], [title], img[alt]')].map((e) => `${e.getAttribute('aria-label') ?? ''} ${e.getAttribute('title') ?? ''} ${e.getAttribute('alt') ?? ''}`)].join(' ')).join(' ').replace(/\s+/g, ' ');
  });
}

/** The visible frame names the company in its logo box (text mode, no logo yet: MT-07), and nothing of Naleko People.
 *  Child lock nh-388.1 (NH-398): `logo` "text or image" lets the logo box hold the name as text or only the image with alt "<name> logo"
 *  (company B on pepla-dev gets a logo from NH-398's walk, D-398.4). Only AC-A15 passes it; every other caller still needs the text.
 *  Child lock nh-388.2: the box is drawn before GET /v1/company answers (empty, no image), and the answer may bring the name first and
 *  the logo after it. So "text or image" is one retried check of the whole box, never a branch chosen on a first look. */
async function expectCompanyFrame(page: Page, name: string, how: string, logo: 'text' | 'text or image' = 'text'): Promise<void> {
  const box = async (el: Locator, what: string) => {
    if (logo === 'text or image') {
      const either = [`text '${name}'`, `image alt '${name} logo', text ''`];
      // What the box holds now, as one line; the poll ends when it is one of the two right states. A failure shows the last state seen.
      const seen = () => el.evaluateAll((els) => {
        if (els.length !== 1) return `${els.length} boxes`;
        const text = `text '${(els[0]!.textContent ?? '').replace(/\s+/g, ' ').trim()}'`;
        const images = [...els[0]!.querySelectorAll('img')].map((i) => `image alt '${i.getAttribute('alt') ?? ''}'`);
        return images.length ? `${images.join(', ')}, ${text}` : text;
      });
      await expect.poll(async () => { const now = await seen(); return either.includes(now) ? 'one of the two' : now; }, {
        message: `${what}: the logo box holds the company name as text, or only the image with alt "${name} logo" (wanted ${either.join(' or ')})`, timeout: 20_000,
      }).toBe('one of the two');
    } else await expect(el, `${what}: the logo box holds the company name as text`).toHaveText(name);
  };
  if (isPhone()) {
    const link = banner(page).getByRole('link', { name: homeName(name), exact: true });
    await expect(link, `${how}: the phone top bar's company link "${homeName(name)}"`).toBeVisible({ timeout: 15_000 });
    await box(link, `${how}: the link`);
  } else {
    const header = sideMenu(page).locator('.pp-side-navigation__header');
    await expect(header.locator('.pp-company-logo'), `${how}: the side menu header has the logo box`).toHaveCount(1, { timeout: 15_000 });
    await box(header.locator('.pp-company-logo'), how);
    expect((await header.innerText()).replace(/\s+/g, ' ').trim(), `${how}: the side menu header says the company name and nothing else ("Admin", "HR" gone)`).toBe(name);
  }
  const frame = await frameText(page);
  expect(frame, `${how}: no "${PRODUCT}" (text, name or label) in the frame`).not.toContain(PRODUCT);
  await expect(page.locator('[role="banner"] .pp-logo__mark, [role="navigation"][aria-label="Main"] .pp-logo__mark'), `${how}: no Naleko mark in the frame`).toHaveCount(0);
}

/** Opens a side menu page the way a person does (the phone opens the menu first): an in-app navigation, not a page load. */
async function go(page: Page, label: string, path: RegExp): Promise<void> {
  if (isPhone()) await banner(page).getByRole('button', { name: 'Open menu', exact: true }).click();
  await sideMenu(page).getByRole('link', { name: label, exact: true }).click();
  await expect(page).toHaveURL(path);
}

async function signOut(page: Page): Promise<void> {
  await avatarButton(page).click();
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/sign-in/);
}

// ================================================================================================ AC-A1 to AC-A5: the server, once

test.describe('NH-388 step A server: GET /v1/company on getCompanyModules (runs the handler once, at 1280)', () => {
  test('AC-A1 A company A sign-in gets 200 { name, paused } and nothing else: the card\'s name on one trimmed line, paused false only for ACTIVE, Cache-Control private, no-store; one read of the card', () => {
    once();
    for (const who of ['hrA', 'empA', 'managerA', 'adminA'] as const) {
      const r = call({ who });
      expect(r.status, `${who}: ${asText(r)}`).toBe(200);
      expect(Object.keys(r.body ?? {}).sort(), `${who}: exactly name and paused`).toEqual(['name', 'paused']);
      expect(r.body, `${who}: company A's card`).toEqual({ name: CARD_NAME.A, paused: false });
      expect.soft(r.headers['cache-control'], `${who}: Cache-Control`).toBe('private, no-store');
      const gets = r.dynamo.filter((c) => c.op === 'GetItem');
      expect.soft(gets.map((c) => [c.input?.TableName, c.input?.Key?.pk?.S, c.input?.Key?.sk?.S]), `${who}: one read of A's card`).toEqual([[TENANTS, `TENANT#${A}`, 'PROFILE']]);
      expect.soft(r.dynamo.filter((c) => c.op !== 'GetItem').map((c) => c.op), `${who}: no other table call`).toEqual([]);
    }
    for (const [stored, want] of [[`  ${CARD_NAME.A}  `, CARD_NAME.A], ['Kestrel Freight\r\n(Pty)\tLtd ', 'Kestrel Freight (Pty) Ltd'], ['Kestrel\n\nFreight', 'Kestrel Freight']] as const) {
      const r = call({}, { rows: [card({ id: A, name: stored })] });
      expect.soft(r.body?.name, `stored ${JSON.stringify(stored)}: one trimmed line`).toBe(want);
    }
    for (const [status, paused] of [['ACTIVE', false], ['SUSPENDED', true], ['PAUSED', true], ['CLOSED', true], [null, true]] as const) {
      const r = call({}, { rows: [card({ id: A, status })] });
      expect.soft([r.status, r.body?.paused], `status ${status ?? '(none)'}: paused ${paused}`).toEqual([200, paused]);
    }
  });

  test('AC-A2 Company B walk: B gets B\'s name; a company in the query, body, path or a header changes nothing; A\'s name and id are in no part of B\'s answer or log', () => {
    once();
    const sneak = { query: { tenant_id: A, tenantId: A, company: A }, headers: { 'x-tenant-id': A, 'x-company-id': A, tenant_id: A }, body: { tenant_id: A, company: A }, path: { id: A, tenantId: A } };
    const plain = call({ who: 'hrB' });
    expect(plain.status, asText(plain)).toBe(200);
    expect(plain.body).toEqual({ name: CARD_NAME.B, paused: false });
    const r = call({ who: 'hrB', ...sneak });
    expect(r.status, asText(r)).toBe(200);
    expect(r.body, 'B with A\'s id in the request: still B').toEqual({ name: CARD_NAME.B, paused: false });
    for (const run of [plain, r]) {
      expect.soft(run.raw, 'no A name in B\'s answer').not.toContain(CARD_NAME.A);
      expect.soft(run.raw, 'no A id in B\'s answer').not.toContain(A);
      expect.soft(run.logs.join('\n'), 'no A name in the log').not.toContain(CARD_NAME.A);
      expect.soft(run.dynamo.map((c) => c.input?.Key?.pk?.S).filter(Boolean), 'B\'s calls read only B\'s card').toEqual(run.dynamo.map(() => `TENANT#${B}`));
    }
    const back = call({ who: 'hrA', query: { tenant_id: B }, headers: { 'x-tenant-id': B }, body: { tenant_id: B }, path: { id: B } });
    expect(back.body, 'A with B\'s id in the request: still A').toEqual({ name: CARD_NAME.A, paused: false });
    expect.soft(back.raw, 'no B name in A\'s answer').not.toContain(CARD_NAME.B);
  });

  test('AC-A3 No company on the sign-in: 403 and no read. No card, no name, or a card stamped with another company: 404 { error: "Not found" }. A read error: 500 and one log line with the company id and error name only', () => {
    once();
    const none = call({ who: 'noTenant' });
    expect(none.status, asText(none)).toBe(403);
    expect(none.body).toEqual({ error: 'Forbidden' });
    expect(none.dynamo, 'no read without a company').toEqual([]);
    const cases: Array<[string, Row[]]> = [
      ['no card', [card({ id: B })]],
      ['a card with no name', [card({ id: A, name: null })]],
      ['a card with an empty name', [card({ id: A, name: '' })]],
      ['a card whose name is only spaces', [card({ id: A, name: '  \n ' })]],
      ['A\'s key holding a card stamped for B', [card({ id: A, tenant: B, name: CARD_NAME.B })]],
    ];
    for (const [what, rows] of cases) {
      const r = call({}, { rows });
      expect.soft([r.status, r.body], `${what}: 404 (${asText(r)})`).toEqual([404, { error: 'Not found' }]);
      expect.soft(r.raw, `${what}: no B name`).not.toContain(CARD_NAME.B);
    }
    const SECRET = 'planted-detail-nh388-arn:aws:dynamodb:af-south-1:424556617428';
    const failed = call({}, { fail: { service: 'dynamodb', name: 'ProvisionedThroughputExceededException', message: SECRET } });
    expect(failed.status, asText(failed)).toBe(500);
    expect(failed.body).toEqual({ error: 'Something went wrong' });
    const lines = failed.logs.filter((l) => l.includes('Company read failed'));
    expect(lines, `one "Company read failed" line (logs: ${JSON.stringify(failed.logs).slice(0, 600)})`).toHaveLength(1);
    expect.soft(lines[0], 'it names the company').toContain(A);
    expect.soft(lines[0], 'and the error name').toContain('ProvisionedThroughputExceededException');
    expect.soft(failed.logs.join('\n'), 'no error message, ARN or stack in any log line').not.toContain(SECRET);
    expect.soft(failed.raw, 'nor in the answer').not.toContain(SECRET);
  });

  test('AC-A4 GET /v1/company/modules answers exactly as today, and an event with no route answers { modules }', () => {
    once();
    for (const [who, want] of [['hrA', ['onboarding', 'recruitment']], ['hrB', ['onboarding']]] as const) {
      for (const route of ['modules', 'none'] as const) {
        const r = call({ who, route });
        expect.soft(r.status, `${who} ${route}: ${asText(r)}`).toBe(200);
        expect.soft(r.body, `${who} ${route}: { modules } only, sorted`).toEqual({ modules: want });
        expect.soft(r.headers['cache-control'], `${who} ${route}: Cache-Control`).toBe('private, no-store');
        expect.soft(r.raw, `${who} ${route}: no company name`).not.toMatch(/Kestrel|Umoya|"name"|"paused"/);
      }
    }
    const off = call({ route: 'modules' }, { rows: [card({ id: A, status: 'SUSPENDED' })] });
    expect.soft([off.status, off.body], 'a company that is not active: no modules, as today').toEqual([200, { modules: [] }]);
    const broken = call({ route: 'modules' }, { fail: { service: 'dynamodb', name: 'InternalServerError', message: 'x' } });
    expect.soft([broken.status, broken.body], 'a read error: [] and 200, as today').toEqual([200, { modules: [] }]);
    const none = call({ who: 'noTenant', route: 'modules' });
    expect.soft([none.status, none.body], 'no company: 403 as today').toEqual([403, { error: 'Forbidden' }]);
  });

  test('AC-A5 No new IAM role or line; the route is GET /v1/company on the employees API with its Cognito authorizer and getCompanyModules\' integration; OpenAPI has it; the permission check passes and its "functions read:" line moves only by the card read\'s call', () => {
    once();
    test.setTimeout(5 * 60_000);
    // The route, on the same Lambda and authorizer as the modules read (D-388.2).
    const tf = stripComments(readFileSync(join(REPO, 'infra', 'apigateway.tf'), 'utf8'));
    const routes = blocks(tf, 'aws_apigatewayv2_route').filter((b) => /route_key\s*=\s*"GET \/v1\/company"/.test(b.body));
    expect(routes, 'one aws_apigatewayv2_route with route_key "GET /v1/company"').toHaveLength(1);
    const body = routes[0]!.body;
    expect.soft(body, 'on the employees API').toMatch(/api_id\s*=\s*aws_apigatewayv2_api\.employees_api\.id/);
    expect.soft(body, 'JWT').toMatch(/authorization_type\s*=\s*"JWT"/);
    expect.soft(body, 'the Cognito authorizer of the employees API').toMatch(/authorizer_id\s*=\s*aws_apigatewayv2_authorizer\.employees_api_cognito\.id/);
    const target = /target\s*=\s*"integrations\/\$\{aws_apigatewayv2_integration\.(\w+)\.id\}"/.exec(body)?.[1];
    expect(target, 'it targets an integration').toBeTruthy();
    const integ = blocks(tf, 'aws_apigatewayv2_integration').find((b) => b.name === target)?.body ?? '';
    expect.soft(integ, 'which invokes getCompanyModules (no new Lambda)').toMatch(/integration_uri\s*=\s*aws_lambda_function\.get_company_modules\.invoke_arn/);
    const openapi = readFileSync(join(REPO, 'api', 'openapi.yaml'), 'utf8');
    expect.soft(openapi, 'api/openapi.yaml has the path /v1/company with a get').toMatch(/\n\s{2}\/v1\/company:\s*\n(\s{4}[^\n]*\n|\s*\n)*?\s{4}get:/);

    // IAM: the lines the shared checker reads equal the base's (pins.mjs iam), and the permission check line is develop's.
    const base = baseCommit();
    // Judged on this card's own change only: once step A is in develop (this file is at the base), later cards' lines are theirs to declare.
    if (landedAt(base, 'nh-388.spec.ts')) return;
    const iam = (at?: string) => JSON.parse(execFileSync('node', [join(__dirname, 'support', 'pins', 'pins.mjs'), 'iam', '--root', REPO, ...(at ? ['--at', at] : [])], { cwd: REPO, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }));
    const added = (now: any, was: any): string[] => Object.entries(now.owners as Record<string, { lines: string[] }>)
      .flatMap(([owner, o]) => (o.lines ?? [JSON.stringify(o)]).filter((l) => !(was.owners[owner]?.lines ?? (was.owners[owner] ? [JSON.stringify(was.owners[owner])] : [])).includes(l)).map((l) => `${owner} | ${l}`)).sort();
    const [here, there] = [iam(), iam(base)];
    const declared = JSON.parse(readFileSync(join(__dirname, 'allow', 'nh-388.json'), 'utf8')) as { iam?: Array<{ role: string; line: string }>; files?: unknown[]; permission_lines?: unknown[] };
    expect(declared.iam?.map((d) => d.role).every((r) => /^infra\/aws_apigatewayv2_route\.\w+$/.test(r)), 'allow/nh-388.json declares only the new route\'s lines').toBe(true);
    expect([declared.files ?? [], declared.permission_lines ?? []], 'and no watched file or permission line').toEqual([[], []]);
    expect(added(here, there), 'the only new IAM lines are the route\'s, exactly as declared (no new role, statement, permission or attachment)').toEqual((declared.iam ?? []).map((d) => `${d.role} | ${d.line}`).sort());
    expect(added(there, here), 'no IAM line goes away').toEqual([]);
    const run = (cwd: string) => {
      try { return { status: 0, out: execFileSync('python3', [join(cwd, 'scripts', 'ci', 'check-permissions.py'), '--mode', 'enforce', '--base-ref', base], { cwd, encoding: 'utf8', stdio: 'pipe', maxBuffer: 64 * 1024 * 1024 }) }; } catch (e) {
        const err = e as { status?: number; stdout?: string; stderr?: string };
        return { status: err.status ?? 1, out: `${err.stdout ?? ''}${err.stderr ?? ''}` };
      }
    };
    const line = (s: string) => s.split('\n').find((x) => x.startsWith('functions read:')) ?? '(no line)';
    const mine = run(REPO);
    expect.soft(mine.status, `scripts/ci/check-permissions.py --mode enforce passes:\n${mine.out.slice(-1500)}`).toBe(0);
    const dir = mkdtempSync(join(tmpdir(), 'nh-388-base-'));
    try {
      execFileSync('git', ['worktree', 'add', '--detach', '--quiet', dir, base], { cwd: REPO, stdio: 'pipe' });
      // The read of the card may add its own call site (a GetItem on the company list, allowed by the role it already has): calls
      // found and allowed may move together by one or two; nothing else moves (no new function, no missing or could-not-judge line).
      const was = counts(line(run(dir).out));
      const now = counts(line(mine.out));
      expect(now && was, `both "functions read:" lines read (develop: ${JSON.stringify(was)}, here: ${JSON.stringify(now)})`).toBeTruthy();
      const moved = Object.fromEntries(Object.keys(was!).map((k) => [k, now![k]! - was![k]!]));
      expect.soft(moved['calls found'], 'calls found and allowed move together').toBe(moved['allowed']);
      expect.soft(moved['calls found']! >= 0 && moved['calls found']! <= 2, `calls found moves by 0 to 2 (moved ${moved['calls found']})`).toBe(true);
      expect.soft(Object.entries(moved).filter(([k, v]) => !['calls found', 'allowed'].includes(k) && v !== 0), 'no other count moves').toEqual([]);
    } finally {
      try { execFileSync('git', ['worktree', 'remove', '--force', dir], { cwd: REPO, stdio: 'pipe' }); } catch { rmSync(dir, { recursive: true, force: true }); }
    }
  });

  test('AC-A17 (item 11) The dev seed names company A "Sunbird Bakery": a new row, and a stored "Founding client" row, become "Sunbird Bakery"; a card renamed since is left alone; B and C keep theirs', () => {
    once();
    test.setTimeout(3 * 60_000);
    const id = devFoundingId();
    const fresh = runSeed([]);
    expect(fresh.code, `the seed runs (${fresh.stderr})`).toBe(0);
    const a = fresh.cards.find((r) => r['pk']?.S === `TENANT#${id}`);
    expect(a?.['name']?.S, 'a new first company row is named Sunbird Bakery').toBe('Sunbird Bakery');
    expect.soft([a?.['status']?.S, a?.['founding']?.BOOL, a?.['tenant_id']?.S], 'still ACTIVE, founding, stamped').toEqual(['ACTIVE', true, id]);
    const names = Object.fromEntries(fresh.cards.map((r) => [r['tenant_id']?.S, r['name']?.S]));
    expect.soft(Object.values(names).filter((n) => n === 'Founding client'), 'no card is left named "Founding client"').toEqual([]);
    // Child lock nh-458.1 (HD-01): B and C are picked by the seed's own ids, so another card's made-up company never moves this test (it replaces the leave-outs of nh-395.1 and nh-396-cap.1).
    const bAndC = ['SECOND_TENANT_ID', 'WALK_TENANT_ID'].map((k) => new RegExp(`^${k}\\s*=\\s*"(ten_[0-9a-z]{26})"`, 'm').exec(readFileSync(join(REPO, 'scripts', 'ci', 'seed-dev.py'), 'utf8'))?.[1]);
    const others = Object.entries(names).filter(([t]) => bAndC.includes(t)).map(([, n]) => n).sort();
    // B and C keep the names the seed itself writes for them (read from seed-dev.py, so MT-03 may rename them there).
    const seedText = readFileSync(join(REPO, 'scripts', 'ci', 'seed-dev.py'), 'utf8');
    expect.soft(others, 'B and C have cards').toHaveLength(2);
    for (const n of others) {
      expect.soft(n, 'B and C are not renamed by the company A change').not.toMatch(/^(Sunbird Bakery|Founding client)$/);
      expect.soft(seedText.includes(JSON.stringify(n)), `B or C keeps "${n}" as the seed writes it`).toBe(true);
    }

    const stored = card({ id, name: 'Founding client', founding: true, modules: ['onboarding', 'recruitment', 'ask_batsi'] });
    const renamed = runSeed([stored]);
    const r = renamed.cards.find((x) => x['pk']?.S === `TENANT#${id}`);
    expect(r?.['name']?.S, 'a stored "Founding client" card becomes Sunbird Bakery').toBe('Sunbird Bakery');
    expect.soft(r?.['created_at']?.S, 'the rest of the stored card stays (the row is not written again)').toBe(stored['created_at']!.S);
    const kept = runSeed([card({ id, name: 'Renamed Since Ltd', founding: true })]);
    expect(kept.cards.find((x) => x['pk']?.S === `TENANT#${id}`)?.['name']?.S, 'a card renamed since (MT-03, MT-05) is not undone').toBe('Renamed Since Ltd');
  });
});

/** Every `resource "<type>" "<name>" { ... }` block of a Terraform text, braces balanced (a body may hold "${...}"). */
function blocks(tf: string, type: string): Array<{ name: string; body: string }> {
  const out: Array<{ name: string; body: string }> = [];
  const head = new RegExp(`resource\\s+"${type}"\\s+"(\\w+)"\\s*\\{`, 'g');
  for (let m = head.exec(tf); m; m = head.exec(tf)) {
    let depth = 1;
    let i = head.lastIndex;
    for (; i < tf.length && depth > 0; i++) { if (tf[i] === '{') depth++; else if (tf[i] === '}') depth--; }
    out.push({ name: m[1]!, body: tf.slice(head.lastIndex, i - 1) });
  }
  return out;
}

const COUNT_NAMES = ['functions read', 'workflows read', 'calls found', 'allowed', 'missing', 'key missing', 'could not judge', 'warnings', 'accepted'];
/** The nine counts of the permission check's "functions read:" line; null when it cannot be read. */
function counts(l: string): Record<string, number> | null {
  const m = /^functions read: (\d+), workflows read: (\d+), calls found: (\d+), allowed: (\d+), missing: (\d+), key missing: (\d+), could not judge: (\d+), warnings: (\d+), accepted: (\d+)$/.exec(l);
  return m ? Object.fromEntries(COUNT_NAMES.map((n, i) => [n, Number(m[i + 1])])) : null;
}

/** True when the base already holds this acceptance file (the card it belongs to has merged). */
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
void cards;

// ================================================================================================ AC-A6 to AC-A8: the frames

test.describe('NH-388 step A frames (fake API, 1280 and 390)', () => {
  test('AC-A6 HR, Admin, Manager and Employee frames show the company card\'s name in the logo box; no "Admin" or "HR" in that slot; nothing of Naleko People in any signed-in frame', async ({ page, signIn, cognito, company, modules }) => {
    screen();
    const w = { page, signIn, cognito, company, modules };
    await enter(w, WHO.hrA);
    await expectCompanyFrame(page, NAMES.A, 'HR on /hr');
    await go(page, 'People', /\/hr\/people$/);
    await expectCompanyFrame(page, NAMES.A, 'HR on /hr/people');
    await signOut(page);
    await forgetSignIn(page);

    await enter(w, WHO.adminA);
    await expectCompanyFrame(page, NAMES.A, 'Admin on /admin/ask-batsi');
    await signOut(page);
    await forgetSignIn(page);

    await enter(w, WHO.managerA);
    await page.goto('/hire/mine');
    await expect(page).toHaveURL(/\/hire\/mine$/);
    await expectCompanyFrame(page, NAMES.A, 'Manager on /hire/mine');
    await signOut(page);
    await forgetSignIn(page);

    await enter(w, WHO.empA);
    await expectCompanyFrame(page, NAMES.A, 'Employee on /start');
    expect(await frameText(page), 'the employee frame takes the name from the company read, not the start page answer').not.toContain('Mokoena Logistics');
  });

  test('AC-A7 Phone: the top bar\'s company link is named "{company} home", goes to the person\'s home, and Enter goes there', async ({ page, signIn, cognito, company, modules }) => {
    phoneOnly();
    const w = { page, signIn, cognito, company, modules };
    for (const [who, from] of [[WHO.hrA, '/hr/people'], [WHO.adminA, '/admin/users'], [WHO.managerA, '/hire/mine'], [WHO.empA, '/start/onboarding']] as const) {
      await enter(w, who);
      await page.goto(from);
      const link = banner(page).getByRole('link', { name: homeName(NAMES.A), exact: true });
      await expect(link, `${who.givenName}: "${homeName(NAMES.A)}"`).toBeVisible({ timeout: 15_000 });
      expect(new URL((await link.getAttribute('href'))!, 'http://x').pathname, `${who.givenName}: goes home`).toBe(who.home);
      await expect(banner(page).getByRole('link', { name: 'Naleko People home' }), `${who.givenName}: no "Naleko People home"`).toHaveCount(0);
      await link.focus();
      await page.keyboard.press('Enter');
      await expect(page, `${who.givenName}: Enter on the link goes home`).toHaveURL(new RegExp(`${who.home.replace(/\//g, '\\/')}$`));
      await signOut(page);
      await forgetSignIn(page);
    }
  });

  test('AC-A8 No company colour yet: the top bar\'s background, text colour and bottom border equal the standard bar\'s, and pp-top-navigation--company is not on it', async ({ page, signIn, cognito, company, modules }) => {
    screen();
    await enter({ page, signIn, cognito, company, modules }, WHO.hrA);
    await expectCompanyFrame(page, NAMES.A, 'HR on /hr');
    const bar = banner(page);
    await expect(bar).not.toHaveClass(/pp-top-navigation--company/);
    const [got, standard] = await bar.evaluate((n) => {
      const pick = (s: CSSStyleDeclaration) => ({ background: s.backgroundColor, color: s.color, border: `${s.borderBottomWidth} ${s.borderBottomStyle} ${s.borderBottomColor}` });
      const probe = document.createElement('div');
      probe.className = 'pp-top-navigation';
      probe.style.position = 'absolute';
      probe.style.left = '-9999px';
      n.parentElement!.appendChild(probe);
      const out = [pick(getComputedStyle(n)), pick(getComputedStyle(probe))];
      probe.remove();
      return out;
    });
    expect(got, 'the live bar is the standard bar (D-388.4: no colour until MT-06)').toEqual(standard);
  });
});

// ================================================================================================ AC-A9 to AC-A13: titles, one read, words

/** The signed-in routes, the person who may open them, and the page part of their title (the route source's text before " · "). */
type Stop = { path: string; who: keyof typeof WHO; page: string | RegExp };
const SELF = /^(?!.* · ).+$/; // a page that builds its own title from what it loads (a name), so any one-part title
const STOPS: Stop[] = [
  { path: '/hr', who: 'recA', page: 'Today' },
  { path: '/hr/ask-batsi', who: 'recA', page: 'Ask Batsi' },
  { path: '/hr/people', who: 'recA', page: 'People' },
  { path: '/hr/documents', who: 'recA', page: 'Documents to check' },
  { path: '/hr/documents/doc-nh388-1', who: 'recA', page: SELF },
  { path: '/hr/employees/new', who: 'recA', page: 'Register a new employee' },
  { path: '/hr/employees/emp-nh388-kagiso', who: 'recA', page: 'Kagiso Molefe' },
  { path: '/hire/feedback/int-nh388-1', who: 'recA', page: 'Interview feedback' },
  { path: '/hire/offers', who: 'recA', page: 'Offers' },
  { path: '/hire/offers/new', who: 'recA', page: 'Offer' },
  { path: '/hire/offers/off-nh388-1', who: 'recA', page: 'Offer' },
  { path: '/hire/roles', who: 'recA', page: 'Roles' },
  { path: '/hire/roles/new', who: 'recA', page: 'Open a role' },
  { path: '/hire/pipeline', who: 'recA', page: 'Pipeline' },
  { path: '/hire/candidates', who: 'recA', page: 'Candidates' },
  { path: '/hire/candidates/old-system', who: 'recA', page: 'Not hired by the old system' },
  { path: '/hire/candidates/cand-nh388-1', who: 'recA', page: SELF },
  { path: '/hire/waiting', who: 'recA', page: 'Waiting for you' },
  { path: '/hire/why/tile-nh388-1', who: 'recA', page: 'Why Batsi flagged this' },
  { path: '/admin/ask-batsi', who: 'adminA', page: 'Ask Batsi' },
  { path: '/admin/users', who: 'adminA', page: 'Users and roles' },
  ...['Stages', 'Seniority levels', 'Interviews per level', 'What the panel scores', 'Not hired', 'Time limits', 'Flags', 'Mood scale'].map((p) => ({
    path: `/hire/settings/${p.toLowerCase().replace(/ /g, '-')}`.replace('seniority-levels', 'seniority-levels'), who: 'adminA' as const, page: p,
  })),
  { path: '/hire/mine', who: 'managerA', page: 'My hiring dashboard' },
  { path: '/hire/mine/candidates/cand-nh388-1', who: 'managerA', page: SELF },
  { path: '/hire/mine/why/tile-nh388-1', who: 'managerA', page: 'Why Batsi flagged this' },
  { path: '/start', who: 'empA', page: /^(Welcome|Privacy notice)$/ },
  { path: '/start/onboarding', who: 'empA', page: 'My onboarding' },
  { path: '/start/privacy-notice', who: 'empA', page: 'Privacy notice' },
  { path: '/start/documents/id', who: 'empA', page: SELF },
];
const KAGISO: FakePerson = { employee: { ...storedEmployee({ first_name: 'Kagiso', last_name: 'Molefe', job_title: 'Payroll Clerk', department: 'Finance' }), employee_id: 'emp-nh388-kagiso' }, documents: [] };

function pagePart(title: string, company: string): string | null {
  const tail = `${SEP}${company}`;
  return title.endsWith(tail) ? title.slice(0, -tail.length) : null;
}
const matches = (part: string, want: string | RegExp): boolean => (typeof want === 'string' ? part === want : want.test(part));

test.describe('NH-388 step A titles and the one read', () => {
  test('AC-A9 Every signed-in route\'s tab title is "{page} · {company}" once the name arrives; never "Naleko People"', async ({ page, signIn, cognito, company, modules, docs }) => {
    desktopOnly();
    test.setTimeout(8 * 60_000);
    docs!.add(KAGISO);
    const w = { page, signIn, cognito, company, modules };
    let current: keyof typeof WHO | null = null;
    for (const stop of STOPS) {
      if (current !== stop.who) {
        if (current) { await signOut(page); await forgetSignIn(page); }
        await enter(w, WHO[stop.who]);
        current = stop.who;
      }
      await page.goto(stop.path);
      await expect.poll(async () => pagePart(await page.title(), NAMES.A) !== null, { message: `${stop.path}: the title ends " · ${NAMES.A}" (got "${await page.title()}")`, timeout: 15_000 }).toBe(true);
      // A page that builds its own title may still be loading what it names: wait for the title to settle.
      await page.waitForTimeout(400);
      const title = await page.title();
      const part = pagePart(title, NAMES.A);
      expect.soft(part !== null && matches(part, stop.page), `${stop.path}: "${title}" is "{page} · ${NAMES.A}" with page ${String(stop.page)}`).toBe(true);
      expect.soft(title, `${stop.path}: never "${PRODUCT}"`).not.toContain(PRODUCT);
      expect.soft(title.split(SEP).length, `${stop.path}: two parts only`).toBe(2);
    }
  });

  test('AC-A9 Before the name arrives the title is "{page}" alone, then "{page} · {company}"; a page that builds its own title follows; after a failed read it stays "{page}"', async ({ page, signIn, cognito, company, modules, docs }) => {
    screen();
    docs!.add(KAGISO);
    const w = { page, signIn, cognito, company, modules };
    company!.mode = 'hold';
    await enter(w, WHO.hrA, { wait: false });
    await expect(page).toHaveTitle('Today', { timeout: 15_000 });
    await page.goto('/hr/employees/emp-nh388-kagiso');
    await expect(page.getByRole('heading', { level: 1, name: 'Kagiso Molefe' })).toBeVisible({ timeout: 15_000 });
    await expect(page, 'a page with its own title, name held back').toHaveTitle('Kagiso Molefe');
    company!.release();
    await expect(page, 'then the company joins its own title').toHaveTitle(`Kagiso Molefe${SEP}${NAMES.A}`, { timeout: 15_000 });
    await page.goto('/hr/documents');
    await expect(page).toHaveTitle(`Documents to check${SEP}${NAMES.A}`);
    await signOut(page);
    await expect(page, 'shared page after sign out').toHaveTitle(`Sign in${SEP}${PRODUCT}`);
    await forgetSignIn(page);

    for (const mode of ['fail', 'not-found', 'offline'] as const) {
      company!.mode = mode;
      await enter(w, WHO.hrA, { wait: false });
      await expect.poll(() => company!.gets().length).toBeGreaterThan(0);
      await expect(page, `${mode}: "{page}" alone`).toHaveTitle('Today', { timeout: 15_000 });
      await go(page, 'People', /\/hr\/people$/);
      await expect(page, `${mode}: "{page}" alone after a navigation`).toHaveTitle('People');
      expect(await frameText(page), `${mode}: no "${PRODUCT}" in the frame while the name is missing`).not.toContain(PRODUCT);
      await expect(page.locator('.pp-company-logo').locator('visible=true').first(), `${mode}: the logo box shows no placeholder words`).toHaveText('');
      await signOut(page);
      await forgetSignIn(page);
    }
  });

  test('AC-A10 Shared pages keep their titles exactly: sign in, reset and set your password, guest interview feedback, the public site; signed in or not', async ({ page, signIn, cognito, company, modules }) => {
    screen();
    const shared: Array<[string, string]> = [
      ['/sign-in', `Sign in${SEP}${PRODUCT}`], ['/forgot-password', `Reset your password${SEP}${PRODUCT}`], ['/set-password', `Set your password${SEP}${PRODUCT}`],
      ['/score', `Interview feedback${SEP}${PRODUCT}`], ['/score/old-link-nh388', `Interview feedback${SEP}${PRODUCT}`],
      ['/', PRODUCT], ['/product/recruitment', `Recruitment${SEP}${PRODUCT}`], ['/trust', `Security and POPIA${SEP}${PRODUCT}`],
    ];
    for (const [path, title] of shared) {
      await page.goto(path);
      await expect(page, `${path} signed out`).toHaveTitle(title, { timeout: 15_000 });
    }
    await enter({ page, signIn, cognito, company, modules }, WHO.recA);
    await expect(page).toHaveTitle(`Today${SEP}${NAMES.A}`, { timeout: 15_000 });
    for (const [path, title] of shared.filter(([p]) => !['/sign-in', '/forgot-password'].includes(p))) {
      await page.goto(path);
      await page.waitForTimeout(500);
      await expect(page, `${path} signed in: decided by the route, not the words`).toHaveTitle(title, { timeout: 15_000 });
    }
  });

  test('AC-A11 Sign out as company A, sign in as company B with B\'s answer held back: neither frame nor title shows A\'s name at any moment; then B\'s name shows', async ({ page, signIn, cognito, company, modules }) => {
    screen();
    const w = { page, signIn, cognito, company, modules };
    await enter(w, WHO.hrA);
    await expectCompanyFrame(page, NAMES.A, 'A');
    await page.addInitScript(WATCH, NAMES.A);
    await signOut(page);
    await page.evaluate(WATCH, NAMES.A);
    company!.mode = 'hold';
    await enter(w, WHO.hrB, { wait: false, here: true });
    await expect.poll(() => company!.gets().filter((c) => c.company === 'B').length, { message: 'B\'s read was asked' }).toBeGreaterThan(0);
    await page.waitForTimeout(1500);
    await expect(page, 'B, held: "{page}" alone').toHaveTitle('Today');
    expect(await frameText(page), 'B, held: no A in the frame').not.toContain(NAMES.A);
    company!.release();
    await expectCompanyFrame(page, NAMES.B, 'B after the answer');
    await expect(page).toHaveTitle(`Today${SEP}${NAMES.B}`);
    const hits = await page.evaluate(() => JSON.parse(sessionStorage.getItem('nh388-hits') ?? '[]') as string[]);
    expect(hits, 'A\'s name never showed in the frame or the title after A signed out').toEqual([]);
  });

  test('AC-A12 One GET /v1/company per sign-in or page load, not per navigation; a failed read is not retried on each navigation and the pages keep working', async ({ page, signIn, cognito, company, modules }) => {
    screen();
    const w = { page, signIn, cognito, company, modules };
    await enter(w, WHO.hrA);
    await expectCompanyFrame(page, NAMES.A, 'signed in');
    for (const [label, path] of [['People', /\/hr\/people$/], ['Documents to check', /\/hr\/documents$/], ['Today', /\/hr$/], ['People', /\/hr\/people$/]] as const) {
      await go(page, label, path);
      await expect(page.locator('main h1').first()).toBeVisible();
    }
    await page.waitForTimeout(800);
    expect(company!.gets(), 'one read for the sign-in and four navigations').toHaveLength(1);
    await page.reload();
    await expectCompanyFrame(page, NAMES.A, 'after a reload');
    await page.waitForTimeout(800);
    expect(company!.gets(), 'one more for the page load').toHaveLength(2);
    await signOut(page);
    await forgetSignIn(page);

    company!.mode = 'fail';
    const before = company!.gets().length;
    await enter(w, WHO.hrA, { wait: false });
    await expect.poll(() => company!.gets().length).toBe(before + 1);
    for (const [label, path] of [['People', /\/hr\/people$/], ['Documents to check', /\/hr\/documents$/], ['Today', /\/hr$/]] as const) {
      await go(page, label, path);
      await expect(page.locator('main h1').first(), `${label} works after the failed read`).toBeVisible();
    }
    await page.waitForTimeout(800);
    expect(company!.gets().length, 'a failed read is not asked again on each navigation').toBe(before + 1);
    expect(company!.gets().every((c) => c.method === 'GET'), 'only GETs').toBe(true);
  });

  test('AC-A13 Signed-in pages that cannot reach the server say W-388.2; the sign-in and forgot-password pages keep today\'s words', async ({ page, signIn, cognito, company, modules, me }) => {
    screen();
    const w = { page, signIn, cognito, company, modules };
    await enter(w, WHO.empA);
    for (const path of ['/start', '/start/onboarding', '/start/privacy-notice']) {
      me!.nextGets.push('offline', 'offline', 'offline');
      await page.goto(path);
      await expect(page.getByText(OFFLINE_SIGNED_IN, { exact: true }), `${path}: W-388.2`).toBeVisible({ timeout: 15_000 });
      await expect(page.getByText(OFFLINE_SHARED, { exact: true }), `${path}: not the shared page words`).toHaveCount(0);
      expect(await page.locator('main').innerText(), `${path}: no "${PRODUCT}" in the page`).not.toContain(PRODUCT);
      me!.nextGets.length = 0;
    }
    await signOut(page);
    await forgetSignIn(page);
    await signIn.open();
    cognito!.offline = true;
    await signIn.signInAs({ email: WHO.hrA.email, password: 'winter-protea-2026' });
    await expect(signIn.message(OFFLINE_SHARED), 'sign-in keeps today\'s words').toBeVisible();
    await page.goto('/forgot-password');
    await page.getByLabel('Email', { exact: true }).fill(WHO.hrA.email);
    await page.getByRole('button', { name: /^Send/ }).click();
    await expect(page.getByText(OFFLINE_SHARED, { exact: true }), 'forgot password keeps today\'s words').toBeVisible();
    await expect(page.getByText(OFFLINE_SIGNED_IN, { exact: true })).toHaveCount(0);
  });

  test('AC-A16 The Ask Batsi proposal card says W-388.11 and its short row W-388.12; no "Naleko People" in the signed-in Ask Batsi panel', async ({ page, signIn, cognito, company, modules, chat, docs }) => {
    screen();
    await page.goto('/dev/parity');
    await expect(page.getByText(CARD_NOTE, { exact: true }).first(), 'the proposal card note (W-388.11)').toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(new RegExp(`(^|· )${ROW_NOTE}$`)).first(), 'the short row note (W-388.12)').toBeVisible();
    const parity = await page.locator('body').innerText();
    expect(parity, 'no "Nothing leaves Naleko People" left in the cards').not.toContain('Nothing leaves Naleko People');
    await page.goto('/dev/design-system');
    await expect(page.locator('main, body').first()).toBeVisible();
    await page.waitForTimeout(1500);
    expect(await page.locator('body').innerText(), 'nor in the gallery\'s cards').not.toContain('Nothing leaves Naleko People');

    docs!.add(KAGISO);
    await enter({ page, signIn, cognito, company, modules }, WHO.hrA);
    await page.goto('/hr/employees/emp-nh388-kagiso');
    await page.getByRole('button', { name: /^Ask Batsi/ }).click();
    const panel = page.getByRole('dialog', { name: 'Ask Batsi', exact: true });
    await expect(panel).toBeVisible();
    expect(await panel.innerText(), 'the open panel: no product name').not.toContain(PRODUCT);
    const proposal: ChatProposal = { actionId: 'act-nh388-1', title: 'Ask Kagiso for his UIF reference number?', draft: 'Hi Kagiso, please add your UIF reference number in your portal.', canApprove: true };
    chat!.reply = () => ({ message: SAID.ready, checks: ROWS, proposals: [proposal] });
    await page.getByRole('textbox', { name: 'Message Batsi' }).fill('Is Kagiso ready to start on Monday?');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(panel.getByText(proposal.title).first()).toBeVisible({ timeout: 15_000 });
    expect(await panel.innerText(), 'an answer with a proposal card: no product name').not.toContain(PRODUCT);
    chat!.mode = 'failed';
    await page.getByRole('textbox', { name: 'Message Batsi' }).fill('And Lerato?');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await page.waitForTimeout(1500);
    expect(await panel.innerText(), 'a failed answer: no product name').not.toContain(PRODUCT);
  });
});

/** Records, in sessionStorage, every moment the frame or the tab title shows `name` (AC-A11). Runs in the page. */
function WATCH(name: string): void {
  const w = window as unknown as { __nh388?: boolean };
  if (w.__nh388) return;
  w.__nh388 = true;
  sessionStorage.setItem('nh388-watch', name);
  const look = (): void => {
    const watch = sessionStorage.getItem('nh388-watch');
    if (!watch) return;
    const parts = [...document.querySelectorAll('[role="banner"], [role="navigation"][aria-label="Main"]')];
    const text = parts.map((p) => `${(p as HTMLElement).innerText} ${[...p.querySelectorAll('[aria-label],[title]')].map((e) => `${e.getAttribute('aria-label')} ${e.getAttribute('title')}`).join(' ')}`).join(' ');
    const where = document.title.includes(watch) ? `title "${document.title}"` : text.includes(watch) ? 'frame' : '';
    if (where) {
      const hits = JSON.parse(sessionStorage.getItem('nh388-hits') ?? '[]') as string[];
      hits.push(`${location.pathname}: ${where}`);
      sessionStorage.setItem('nh388-hits', JSON.stringify(hits));
    }
  };
  const start = (): void => {
    new MutationObserver(look).observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
    setInterval(look, 20);
    look();
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
}

// ================================================================================================ AC-A14 phone, axe

test.describe('NH-388 step A phone and axe', () => {
  test('AC-A14 At 390 wide with a 60 character company name: every heading and button visible and not under the top bar; the name ends in an ellipsis inside the box with the full name in its title', async ({ page, signIn, cognito, company, modules }) => {
    screen();
    expect(LONG_NAME.length, 'the sample name is 60 characters').toBe(60);
    company!.answers.A = { name: LONG_NAME, paused: false };
    for (const who of [WHO.hrA, WHO.empA] as const) {
      await enter({ page, signIn, cognito, company, modules }, who);
      const box = (isPhone() ? banner(page) : sideMenu(page)).locator('.pp-company-logo').first();
      await expect(box).toBeVisible({ timeout: 15_000 });
      await expect(box, 'the full name in the box\'s title').toHaveAttribute('title', LONG_NAME);
      const fit = await box.evaluate((n) => {
        const inner = (n.querySelector('.pp-company-logo__name') ?? n) as HTMLElement;
        const s = getComputedStyle(inner);
        const r = n.getBoundingClientRect();
        return { cut: inner.scrollWidth > inner.clientWidth + 1, ellipsis: s.textOverflow === 'ellipsis', nowrap: s.whiteSpace === 'nowrap' || s.whiteSpace === 'pre', lines: Math.round(inner.getBoundingClientRect().height / parseFloat(s.lineHeight || '20')), right: r.right, left: r.left };
      });
      expect.soft(fit.cut, `${who.givenName}: the long name is cut`).toBe(true);
      expect.soft(fit.ellipsis, `${who.givenName}: with an ellipsis`).toBe(true);
      expect.soft(fit.nowrap, `${who.givenName}: on one line`).toBe(true);
      const vw = page.viewportSize()!.width;
      expect.soft(fit.left >= 0 && fit.right <= vw + 0.5, `${who.givenName}: the box is inside the ${vw} px screen (${fit.left}..${fit.right})`).toBe(true);
      if (isPhone()) {
        const bad = await page.evaluate((width) => {
          const bar = document.querySelector('[role="banner"]')!.getBoundingClientRect();
          const out: string[] = [];
          for (const el of document.querySelectorAll('[role="banner"] button, [role="banner"] a, main h1, main h2, main button')) {
            const r = el.getBoundingClientRect();
            if (r.width === 0 || r.height === 0) continue;
            const label = (el.getAttribute('aria-label') ?? (el as HTMLElement).innerText).trim().slice(0, 40);
            if (r.left < -0.5 || r.right > width + 0.5) out.push(`${label}: outside the screen (${r.left}..${r.right})`);
            const inBar = el.closest('[role="banner"]');
            if (!inBar && r.top < bar.bottom - 0.5 && r.bottom > 0) out.push(`${label}: under the top bar`);
            const cx = Math.min(Math.max(r.left + r.width / 2, 0), width - 1);
            const cy = r.top + r.height / 2;
            if (cy > 0 && cy < innerHeight) {
              const top = document.elementFromPoint(cx, cy);
              if (top && top !== el && !el.contains(top) && !top.contains(el)) out.push(`${label}: covered by ${top.className || top.tagName}`);
            }
          }
          if (document.documentElement.scrollWidth > width + 1) out.push(`the page scrolls sideways (${document.documentElement.scrollWidth} > ${width})`);
          return out;
        }, vw);
        expect.soft(bad, `${who.givenName} at 390: headings and buttons visible, not covered, not under the bar`).toEqual([]);
      }
      await signOut(page);
      await forgetSignIn(page);
    }
  });

  test('AC-A14 axe finds nothing serious or critical in the HR, Admin, Manager and Employee frames', async ({ page, signIn, cognito, company, modules }) => {
    screen();
    test.setTimeout(3 * 60_000);
    const w = { page, signIn, cognito, company, modules };
    for (const [who, path] of [[WHO.hrA, '/hr'], [WHO.adminA, '/admin/ask-batsi'], [WHO.managerA, '/hire/mine'], [WHO.empA, '/start']] as const) {
      await enter(w, who);
      if (!who.lands.test(path)) await page.goto(path);
      await expectCompanyFrame(page, NAMES.A, `${who.givenName} on ${path}`);
      const r = await new AxeBuilder({ page }).include('[role="banner"]').include('[role="navigation"][aria-label="Main"]').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
      const bad = r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`);
      expect.soft(bad, `${who.givenName}'s frame: no serious or critical axe finding`).toEqual([]);
      await signOut(page);
      await forgetSignIn(page);
    }
  });
});

// ================================================================================================ AC-A15 pepla-dev

test('AC-A15 @pepla-dev Company B\'s HR login sees company B\'s card name (as seed-dev.py writes it) in the frame and the tab title, and no "Founding client", "Sunbird Bakery" or "Naleko People"', async ({ page, signIn }) => {
  test.skip(!ON_DEV, 'Runs on pepla-dev only: real sign-in, the real card, company B.');
  const email = process.env['E2E_B_HR_EMAIL'];
  const password = process.env['E2E_B_HR_PASSWORD'];
  expect(email && password, 'E2E_B_HR_EMAIL and E2E_B_HR_PASSWORD (company B\'s seeded HR login) are set').toBeTruthy();
  const name = seedCompanyBName();
  await signIn.open();
  await signIn.signInAs({ email: email!, password: password! });
  await expect(page).toHaveURL(/\/hr$/, { timeout: 30_000 });
  await expectCompanyFrame(page, name, 'company B on pepla-dev', 'text or image'); // child lock nh-388.1 (NH-398)
  await expect(page).toHaveTitle(`Today${SEP}${name}`, { timeout: 20_000 });
  const seen = `${await frameText(page)} ${await page.title()}`;
  for (const other of ['Founding client', 'Sunbird Bakery', PRODUCT]) expect.soft(seen, `no "${other}"`).not.toContain(other);
});
