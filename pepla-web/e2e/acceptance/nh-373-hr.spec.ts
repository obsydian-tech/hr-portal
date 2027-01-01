import AxeBuilder from '@axe-core/playwright';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as ts from 'typescript';
import type { Locator, Page } from '@playwright/test';
import { REPO } from './support/infra-harness';
import { ON_DEV, expect, test as base, type Login } from './support/fixtures';
import type { CognitoFake, FakeAccount } from './support/cognito-fake';
import { ModulesFake } from './support/mod-02/modules-fake';
import { PeopleFake } from './support/nh-369/people-fake';
import { DocumentsFake, storedEmployee, type FakePerson as StoredPerson } from './support/documents-fake';
import { EmployeesFake } from './support/employees-fake';
import { RecordFake, answer, type RecordAnswer } from './support/nh-370/record-fake';
import { forgetSignIn } from './support/sign-in-again';
import { signedInTitle } from './support/nh-388/titles';
import { DETAIL, RequestsFake, request, rid, type ListItem, type OneAnswer } from './support/nh-373-hr/requests-fake';
import { P as REC, W as REC_WORDS, test as recTest } from './support/rec-ui-05/flags-fake';
import { enter as enterAsRecruiter, quiet } from './support/rec-ui/harness';
import { typePassword } from './support/nh-558/password'; // NH-558: a bank change asks for the password first


/** Child lock nh-373-hr.1 (NH-439): every route of app.routes.ts with its full address, read with the TypeScript parser. It starts at `routes` and follows a `children:` that is a name (appRoutes) to that array. */
type RouteRow = { full: string; index: number; parent: RouteRow | null; canActivate: string; title: string; load: string };
function routeTable(source: string): RouteRow[] {
  const sf = ts.createSourceFile('app.routes.ts', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const unwrap = (e: ts.Expression): ts.Expression => (ts.isAsExpression(e) || ts.isSatisfiesExpression(e) || ts.isParenthesizedExpression(e) || ts.isNonNullExpression(e) ? unwrap(e.expression) : e);
  const arrays = new Map<string, ts.ArrayLiteralExpression>();
  for (const st of sf.statements) {
    if (!ts.isVariableStatement(st)) continue;
    for (const d of st.declarationList.declarations) {
      const init = d.initializer ? unwrap(d.initializer) : undefined;
      if (ts.isIdentifier(d.name) && init && ts.isArrayLiteralExpression(init)) arrays.set(d.name.text, init);
    }
  }
  const prop = (o: ts.ObjectLiteralExpression, name: string) => o.properties.find((x): x is ts.PropertyAssignment => ts.isPropertyAssignment(x) && (ts.isIdentifier(x.name) || ts.isStringLiteral(x.name)) && x.name.text === name);
  const out: RouteRow[] = [];
  const walk = (arr: ts.ArrayLiteralExpression, prefix: string, parent: RouteRow | null, seen: Set<ts.Node>) => {
    if (seen.has(arr)) return;
    seen.add(arr);
    const objects = arr.elements.map((e) => unwrap(e)).filter(ts.isObjectLiteralExpression);
    objects.forEach((o, index) => {
      const path = prop(o, 'path')?.initializer;
      const seg = path && ts.isStringLiteralLike(path) ? path.text : '';
      const full = [prefix, seg].filter((x) => x !== '').join('/');
      const row: RouteRow = {
        full, index, parent, canActivate: prop(o, 'canActivate')?.initializer.getText(sf) ?? '', load: prop(o, 'loadComponent')?.initializer.getText(sf) ?? '',
        title: ((t) => (t && ts.isStringLiteralLike(t) ? t.text : ''))(prop(o, 'title')?.initializer),
      };
      out.push(row);
      const kids = prop(o, 'children')?.initializer;
      const k = kids ? unwrap(kids) : undefined;
      const list = k && ts.isArrayLiteralExpression(k) ? k : k && ts.isIdentifier(k) ? arrays.get(k.text) : undefined;
      if (list) walk(list, full, row, seen);
    });
  };
  const root = arrays.get('routes');
  if (root) walk(root, '', null, new Set());
  return out;
}

/**
 * NH-373 step D (ER-09, HR side): change requests on HR's screens. Spec onboarding-cards/specs/NH-373.md (D-373.29 to D-373.31, AC-D1 to AC-D4)
 * as refreshed by onboarding-cards/specs/NH-373-HR-side.md (D-373B.3 to D-373B.19, AC-D1 to AC-D5, W-373B.1 to W-373B.4). Lock
 * acceptance-lock/nh-373-hr. One test per criterion part, every one at 1280 and 390 wide, against stand-ins in the browser:
 *   - support/nh-373-hr/requests-fake.ts: the five HR request routes step A built (list, one, proof link, asked value, decide), with step A's
 *     answers and errors; the company comes from the token, so company B's HR gets 404 for company A's request (the company walk on screen).
 *   - support/nh-370/record-fake.ts: the record (GET /v1/people/{id}) and NH-370's Show (POST /v1/people/{id}/reveal) for "Now".
 * Step D adds no role, route or permission, so it has no dev test (D-373B.18 is step B's; step A's AC-12 proved the routes on dev).
 * Words: Iggie's ("Batsi did not read this letter. Compare it with the account yourself."), the kit's, and W-373.3, W-373.4, W-373.6,
 * W-373B.1 to W-373B.4, taken under rule 7a and logged; if Iggie changes one, a child lock moves that line.
 * Nothing here calls AWS, Bedrock or any paid AI.
 */
type Fixtures = { list: EmployeesFake | null; req: RequestsFake | null; rec: RecordFake | null; people: PeopleFake | null; modules: ModulesFake | null; docs: DocumentsFake | null };
const test = base.extend<Fixtures>({
  // HR Today reads the employees list; answering it keeps Today quiet.
  list: [async ({ context, baseURL }, use) => { if (ON_DEV) return use(null); const f = new EmployeesFake(new URL(baseURL!).origin); await f.install(context); await use(f); }, { auto: true }],
  req: [async ({ page, context }, use) => { if (ON_DEV) return use(null); const f = new RequestsFake(); await f.install(page, context); await use(f); }, { auto: true }],
  rec: [async ({ context }, use) => { if (ON_DEV) return use(null); const f = new RecordFake(); await f.install(context); await use(f); }, { auto: true }],
  people: [async ({ context }, use) => { if (ON_DEV) return use(null); const f = new PeopleFake(); await f.install(context); await use(f); }, { auto: true }],
  modules: [async ({ context, cognito }, use) => { if (ON_DEV) return use(null); const f = new ModulesFake((e) => cognito!.subOf(e)); await f.install(context); await use(f); }, { auto: true }],
  docs: [async ({ context, baseURL }, use) => { if (ON_DEV) return use(null); const f = new DocumentsFake(new URL(baseURL!).origin); await f.install(context); await use(f); }, { auto: true }],
});
test.beforeEach(() => test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the stand-ins. Step D has no dev test.'));

// ---------------------------------------------------------------- words (spec section 5 and NH-373.md "Screen words")
const W = {
  cardHeading: 'Change requests', // W-373B.3 [M-1]
  recordPanel: 'Waiting for you', // kit, record Overview only (D-373B.5)
  waitingStatus: 'Waiting for HR',
  open: 'Open',
  showAll: (n: number) => `Show all (${n})`, // W-373.4
  listFailed: 'Requests could not be loaded.', // W-373.4
  tryAgain: 'Try again',
  title: 'Request', // W-373B.1 "Request · Naleko People"; since NH-388 the tab names the company (support/nh-388/titles.ts)
  crumb: 'Change request', // W-373B.1
  batsi: 'Batsi did not read this letter. Compare it with the account yourself.', // Iggie's Jira words
  other: 'Nobody else read this document. Compare it with the request yourself.', // W-373.6
  payroll: 'Update this in your payroll.', // W-373.3, designer F3
  reasonBox: 'Reason, if you decline',
  approve: 'Approve',
  decline: 'Decline',
  writeReason: 'Write a reason to decline.',
  changed: 'Someone else changed this. Here is the latest.',
  closed: "This person has left, so the change can't be approved. You can still decline it.", // W-373B.2
  own: "You can't decide your own request. Another HR person or the owner can.", // W-373.4
  failed: 'This could not be saved. Your changes are still here. Try again.', // the card's failed() line
  notFound: "We can't find this request.", // W-373.4, D-373B.19
  back: 'Back to People',
  oneFailed: 'This request could not be loaded.', // W-373B.4
  blocked: 'If no new tab opened, use this link.', // ONB-15
  openFile: 'Open the file', // ONB-15
  approvedBy: (name: string, date: string) => `Approved by ${name} on ${date}`, // W-373.4
  declinedBy: (name: string, date: string) => `Declined by ${name} on ${date}`, // W-373.4
  asked: (when: string) => `Asked ${when} · from My details`,
};

// ---------------------------------------------------------------- the world
const PID = 'p-thandi';
const REQ = 'req_0b9a4f3e-6c1d-4e2a-9f7b-2d5c8e1a7b40';
const PAGE = `/hr/people/${PID}/requests/${REQ}`;
const NOW_BANK = { bank: 'FNB', branch: '250655', type: 'Cheque', account_number: '62001234417' };
const ASKED_BANK = { bank: 'Capitec', branch: '470010', type: 'Savings', account_number: '1234569035' };
const NOW_SHOWN = 'FNB · 250655 · Cheque · 62001234417';
const ASKED_SHOWN = 'Capitec · 470010 · Savings · 1234569035';
const HELD = { id_number: { held: true, last4: '2088' }, tax_number: { held: true, last4: '7890' }, bank_account: { held: true, last4: '4417' }, salary: { held: true, currency: 'ZAR' } };
const SECRETS = { id_number: '9407145012088', tax_number: '1234567890', bank_account: NOW_BANK };
const B_HR = { email: 'lindiwe.zulu@kestrel-freight.co.za', givenName: 'Lindiwe', familyName: 'Zulu', groups: ['hr_staff'] };
const B_LOGIN: Login = { email: B_HR.email, givenName: B_HR.givenName, password: 'winter-protea-2026' };

// ---------------------------------------------------------------- helpers
const main = (page: Page) => page.locator('main');
const clean = (s: string) => s.replace(/\s+/g, ' ').trim();
const phone = (page: Page) => (page.viewportSize()?.width ?? 1280) < 768;
const heading = (page: Page, name: string) => main(page).getByRole('heading', { name, exact: true });
/** The nearest card or section around this heading. */
const cardOf = (page: Page, name: string): Locator =>
  heading(page, name).locator('xpath=ancestor::*[self::section or self::article or contains(concat(" ", normalize-space(@class), " "), " pp-card ")][1]');
const todayCard = (page: Page) => cardOf(page, W.cardHeading);
const reqCards = (scope: Locator) => scope.locator('pp-request-card');
const titles = async (scope: Locator) => (await reqCards(scope).locator('h1, h2, h3, h4, h5').allInnerTexts()).map(clean);
const btn = (scope: Page | Locator, name: string) => scope.getByRole('button', { name, exact: true });
const show = (scope: Locator) => scope.getByRole('button', { name: /^Show\b/ });
/** The value cell of a row in the request card's description list. */
const row = (page: Page, term: string): Locator => main(page).locator('pp-request-card dt').filter({ hasText: new RegExp(`^\\s*${term}\\s*$`) }).locator('xpath=following-sibling::dd[1]');
const fullCard = (page: Page) => main(page).locator('pp-request-card').first();
const everything = async (page: Page) => `${await page.locator('body').innerText()}\n${await page.content()}`;
const SAST_DAY = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Johannesburg', day: 'numeric', month: 'short', year: 'numeric' });
/** "12 Dec 2026", the date in Johannesburg (the design system's formatDate with the year). */
const sastDay = (iso: string) => SAST_DAY.format(new Date(iso)).replace('Sept', 'Sep');
/** a comes before b in the page. */
async function before(a: Locator, b: Locator): Promise<boolean> {
  const hb = await b.elementHandle();
  return a.evaluate((x, y) => !!(x.compareDocumentPosition(y as Node) & Node.DOCUMENT_POSITION_FOLLOWING), hb);
}

async function signInAs(page: Page, signIn: any, cognito: CognitoFake | null, modules: ModulesFake | null, who: Login, lands: RegExp, company: 'A' | 'B' = 'A'): Promise<void> {
  if (cognito && cognito.subOf(who.email) === undefined) cognito.addAccount(who as unknown as FakeAccount);
  modules?.assign(who.email, company);
  await signIn.open();
  await signIn.signInAs(who);
  await expect(page).toHaveURL(lands, { timeout: 20_000 });
}
/** Sign in as HR (lands on Today). */
async function asHr(page: Page, signIn: any, cognito: CognitoFake | null, modules: ModulesFake | null, hr: Login): Promise<void> {
  await signInAs(page, signIn, cognito, modules, hr, /\/hr$/);
}
/** Today with its first load done. */
async function today(page: Page): Promise<void> {
  if (!/\/hr$/.test(new URL(page.url()).pathname)) await page.goto('/hr');
  await expect(heading(page, 'New employees')).toBeVisible();
  await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => undefined);
  await page.waitForTimeout(300);
}
/** The request page, drawn. */
async function openRequest(page: Page, path = PAGE): Promise<void> {
  await page.goto(path);
  await expect(fullCard(page).or(main(page).getByText(W.notFound, { exact: true })).or(main(page).getByText(W.oneFailed, { exact: true }))).toBeVisible();
}
const listItem = (n: number, o: Partial<ListItem> = {}): ListItem => ({
  person_id: `p-${n}`, request_id: rid(n), request_type: 'bank_account', display_name: `Person ${n} Ndlovu`, created_at: new Date(Date.UTC(2026, 11, 1, 6, n)).toISOString(), ...o,
});
const stored = (): StoredPerson => ({ employee: storedEmployee({ first_name: 'Sipho', last_name: 'Dube', stage: 'ACTIVE', step: 'Documents' } as any), documents: [] });
const putRecord = (rec: RecordFake, a: RecordAnswer) => { rec.records.set(a['person'].person_id, a); rec.secrets.set(a['person'].person_id, SECRETS); };
/** A bank request on Thandi (company A), her record for NH-370's Show, and the full asked value. */
function world(req: RequestsFake, rec: RecordFake, over: Parameters<typeof request>[0] = {}): OneAnswer {
  const a = request(over);
  req.put('A', a, PID);
  req.asked.set(`${PID}/${a.request.request_id}`, a.request.request_type === 'bank_account' ? ASKED_BANK : a.request.request_type === 'id_number' ? { value: '9407155012086' } : { value: '9876544321' });
  putRecord(rec, answer({ person: { person_id: PID }, hidden: HELD }));
  return a;
}

/** Everything that may not move on a 390 wide screen (AC-D4): visible, not cut off sideways, not under the top bar, at least 44 px for the named controls. */
async function reachable(page: Page, where: string, controls: Locator[], headings: Locator[] = []): Promise<void> {
  for (const h of headings) {
    await h.scrollIntoViewIfNeeded();
    await expect(h, `${where}: visible`).toBeVisible();
    const box = (await h.boundingBox())!;
    const bar = await page.locator('pp-top-navigation').first().boundingBox();
    expect(box.x + box.width, `${where}: not cut off`).toBeLessThanOrEqual(390 + 1);
    if (bar) expect(box.y, `${where}: not under the top bar`).toBeGreaterThanOrEqual(bar.y + bar.height - 1);
    expect(await h.evaluate((el) => { const r = el.getBoundingClientRect(); const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!t && (t === el || el.contains(t)); }), `${where}: not covered or clipped`).toBe(true);
  }
  for (const c of controls) {
    await c.scrollIntoViewIfNeeded();
    await expect(c, `${where}: visible`).toBeVisible();
    const box = (await c.boundingBox())!;
    const bar = await page.locator('pp-top-navigation').first().boundingBox();
    const label = clean((await c.getAttribute('aria-label')) ?? (await c.innerText().catch(() => '')) ?? '').slice(0, 40);
    expect(box.height, `${where}: "${label}" is at least 44 px tall`).toBeGreaterThanOrEqual(44 - 0.5);
    expect(box.x, `${where}: "${label}" is not cut off on the left`).toBeGreaterThanOrEqual(-1);
    expect(box.x + box.width, `${where}: "${label}" is not cut off on the right`).toBeLessThanOrEqual(390 + 1);
    if (bar) expect(box.y, `${where}: "${label}" is not under the top bar`).toBeGreaterThanOrEqual(bar.y + bar.height - 1);
    expect(await c.evaluate((el) => { const r = el.getBoundingClientRect(); const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!t && (t === el || el.contains(t)); }), `${where}: "${label}" is not covered or clipped`).toBe(true);
  }
  const sideways = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(sideways, `${where}: no sideways scroll`).toBeLessThanOrEqual(1);
}
async function axe(page: Page, where: string): Promise<void> {
  const results = await new AxeBuilder({ page }).include('main').analyze();
  const bad = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.impact}: ${v.id} :: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`);
  expect(bad, `axe on ${where}`).toEqual([]);
}

// ================================================================ AC-D1 Today
test.describe('AC-D1 Today: the "Change requests" card', () => {
  test('AC-D1 One compact card per waiting request in the server\'s order, the title "{display_name} asked to change the {detail}" for all five types, the asked line, Waiting for HR and Open to the request page; the card sits before the counts and New employees; nothing on Today is named "Waiting for you"; one read', async ({ page, signIn, cognito, modules, req, hr }) => {
    const types = ['bank_account', 'legal_name', 'id_number', 'tax_number', 'date_of_birth'];
    const names = ['Thandi Mokoena', 'Sizwe', 'Pieter van Wyk', 'Naledi Sithole', 'Johan Botha'];
    req!.lists.A = types.map((t, i) => listItem(i + 1, { request_type: t, display_name: names[i]!, created_at: `2026-12-1${i}T16:40:00.000Z` }));
    await asHr(page, signIn, cognito, modules, hr);
    await today(page);
    await expect(heading(page, W.cardHeading), 'the card\'s heading').toBeVisible();
    const card = todayCard(page);
    await expect(reqCards(card)).toHaveCount(5);
    expect(await titles(card), 'one title per request, in the server\'s order, the display name as answered').toEqual(types.map((t, i) => `${names[i]} asked to change the ${DETAIL[t]}`));
    for (let i = 0; i < 5; i++) {
      const c = reqCards(card).nth(i);
      await expect(c, `request ${i + 1}: the asked line`).toContainText(W.asked(`1${i} Dec 2026, 18:40`));
      await expect(c, `request ${i + 1}: the status`).toContainText(W.waitingStatus);
      await expect(c.getByRole('button'), `request ${i + 1}: Open is its one button`).toHaveText([W.open]);
    }
    await expect(btn(card, W.showAll(5)), 'five or fewer: no Show all').toHaveCount(0);
    expect(await before(heading(page, W.cardHeading), heading(page, 'New employees')), 'the card comes before New employees').toBe(true);
    expect(await before(heading(page, W.cardHeading), main(page).locator('pp-stat-row').first()), 'and before the counts').toBe(true);
    for (const role of ['link', 'heading', 'button'] as const) await expect(main(page).getByRole(role, { name: W.recordPanel, exact: true }), `no ${role} named "Waiting for you" on Today`).toHaveCount(0);
    await expect(main(page).getByText(W.recordPanel, { exact: true })).toHaveCount(0);
    expect(req!.of('list').length, 'one read of the list').toBe(1);
    expect(req!.of('list')[0]!.next, 'the first page').toBeNull();
    expect(req!.calls.filter((c) => c.kind !== 'list').length, 'no other request route on Today').toBe(0);
    await btn(reqCards(card).nth(2), W.open).click();
    await expect(page, 'Open goes to the request page').toHaveURL(new RegExp(`/hr/people/p-3/requests/${rid(3)}$`));
  });

  test('AC-D1 More than five: the first five, then "Show all (7)" opens the other two in place with no new call', async ({ page, signIn, cognito, modules, req, hr }) => {
    req!.lists.A = Array.from({ length: 7 }, (_, i) => listItem(i + 1));
    await asHr(page, signIn, cognito, modules, hr);
    await today(page);
    const card = todayCard(page);
    await expect(reqCards(card)).toHaveCount(5);
    expect(await titles(card)).toEqual([1, 2, 3, 4, 5].map((n) => `Person ${n} Ndlovu asked to change the bank account`));
    const calls = req!.calls.length;
    await btn(card, W.showAll(7)).click();
    await expect(reqCards(card)).toHaveCount(7);
    expect(await titles(card), 'all seven, oldest first').toEqual([1, 2, 3, 4, 5, 6, 7].map((n) => `Person ${n} Ndlovu asked to change the bank account`));
    await expect(page, 'in place: Today stays').toHaveURL(/\/hr$/);
    await page.waitForTimeout(300);
    expect(req!.calls.length, 'Show all makes no call').toBe(calls);
  });

  test('AC-D1 Two pages (53 waiting): Today reads each page once, the second with the first answer\'s next, and "Show all (53)" counts them all; a repeated next stops the reading; a failed second page shows the failure line and no request', async ({ page, signIn, cognito, modules, req, hr }) => {
    req!.lists.A = Array.from({ length: 53 }, (_, i) => listItem(i + 1));
    await asHr(page, signIn, cognito, modules, hr);
    await today(page);
    const card = todayCard(page);
    await expect(btn(card, W.showAll(53)), 'the whole count').toBeVisible();
    const reads = req!.of('list');
    expect(reads.length, 'two reads').toBe(2);
    expect(reads[0]!.next, 'first page').toBeNull();
    expect(reads[1]!.next, 'the second with the first answer\'s next').toBe(Buffer.from('page-50').toString('base64url'));
    const calls = req!.calls.length;
    await btn(card, W.showAll(53)).click();
    await expect(reqCards(card)).toHaveCount(53);
    expect((await titles(card)).at(-1)).toBe('Person 53 Ndlovu asked to change the bank account');
    await page.waitForTimeout(300);
    expect(req!.calls.length, 'Show all makes no call').toBe(calls);

    req!.repeatNext = true;
    req!.calls = [];
    await page.reload();
    await today(page);
    await expect(heading(page, W.cardHeading)).toBeVisible();
    await page.waitForTimeout(500);
    expect(req!.of('list').length, 'a next that repeats is not read again').toBe(2);
    req!.repeatNext = false;

    req!.calls = [];
    req!.pageAnswer.set(1, { status: 500 });
    await page.reload();
    await today(page);
    await expect(todayCard(page).getByText(W.listFailed, { exact: true }), 'a failed page: the failure line').toBeVisible();
    await expect(reqCards(todayCard(page)), 'and no half list').toHaveCount(0);
    await expect(btn(todayCard(page), W.showAll(53))).toHaveCount(0);
  });

  test('AC-D1 No request: no card. 403 and 404: no card and no error. 500 and no answer: the failure line with Try again inside the card, and the rest of Today works; Try again reads again and draws the card', async ({ page, signIn, cognito, modules, req, hr }) => {
    await asHr(page, signIn, cognito, modules, hr);
    await today(page);
    await expect(heading(page, W.cardHeading), 'none waiting: no card').toHaveCount(0);
    await expect(main(page).locator('pp-request-card')).toHaveCount(0);
    for (const status of [403, 404]) {
      req!.listAnswer = { status };
      await page.reload();
      await today(page);
      await expect(heading(page, W.cardHeading), `${status}: no card`).toHaveCount(0);
      await expect(main(page).getByText(W.listFailed, { exact: true }), `${status}: no error`).toHaveCount(0);
      await expect(main(page).getByText('New employees could not be loaded.'), `${status}: New employees as before`).toHaveCount(0);
    }
    for (const failure of [{ status: 500 }, { status: 503 }, 'abort'] as const) {
      req!.listAnswer = failure;
      await page.reload();
      await today(page);
      const label = typeof failure === 'string' ? 'no answer' : String(failure.status);
      const card = todayCard(page);
      await expect(card.getByText(W.listFailed, { exact: true }), `${label}: the failure line in the card`).toBeVisible();
      await expect(btn(card, W.tryAgain), `${label}: Try again in the card`).toBeVisible();
      await expect(main(page).getByText('New employees could not be loaded.'), `${label}: the rest of Today works`).toHaveCount(0);
      await expect(main(page).locator('pp-stat-row'), `${label}: the counts are drawn`).toBeVisible();
    }
    req!.listAnswer = null;
    req!.lists.A = [listItem(1, { display_name: 'Thandi Mokoena' })];
    const reads = req!.of('list').length;
    await btn(todayCard(page), W.tryAgain).click();
    await expect(reqCards(todayCard(page)), 'Try again draws the card').toHaveCount(1);
    await expect(main(page).getByText(W.listFailed, { exact: true })).toHaveCount(0);
    expect(req!.of('list').length, 'one more read').toBe(reads + 1);
  });

  test('AC-D1 A login that is not HR makes no request read: an employee signs in and nothing asks GET /v1/people/requests', async ({ page, signIn, cognito, modules, req, employee }) => {
    req!.lists.A = [listItem(1)];
    await signInAs(page, signIn, cognito, modules, employee, /\/start$/);
    await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => undefined);
    await page.goto('/hr');
    await expect(page, 'hrGuard sends an employee away').toHaveURL(/\/start$/);
    await page.waitForTimeout(500);
    expect(req!.calls.filter((c) => c.method !== 'OPTIONS'), 'no request route is asked').toEqual([]);
  });
});

recTest.describe('AC-D1 Beside the Recruiter section', () => {
  recTest.beforeEach(() => recTest.skip(ON_DEV, 'Runs in the no-backend run only: it needs the stand-ins.'));
  recTest('AC-D1 A Recruiter with a draft open: the Recruiter section stays first, the "Change requests" card comes after it and before New employees, and Today has exactly one link named "Waiting for you" (the Recruiter\'s, to /hire/waiting)', async ({ page, context, signIn, cognito, modules, hire }) => {
    const req = new RequestsFake();
    await req.install(page, context);
    req.lists.A = [listItem(1, { display_name: 'Thandi Mokoena' }), listItem(2, { request_type: 'tax_number', display_name: 'Sizwe Dube' })];
    await enterAsRecruiter(page, signIn, cognito, modules, hire, REC.recruiter);
    if (!/\/hr$/.test(new URL(page.url()).pathname)) await page.goto('/hr');
    await expect(heading(page, REC_WORDS.actions)).toBeVisible();
    await expect(heading(page, W.cardHeading)).toBeVisible();
    await quiet(page);
    expect(await before(heading(page, REC_WORDS.actions), heading(page, W.cardHeading)), 'the Recruiter section keeps first place').toBe(true);
    expect(await before(heading(page, W.cardHeading), heading(page, 'New employees')), 'the card comes before New employees').toBe(true);
    const links = main(page).getByRole('link', { name: W.recordPanel, exact: true });
    await expect(links, 'exactly one "Waiting for you" link').toHaveCount(1);
    await expect(links).toHaveAttribute('href', '/hire/waiting');
    await expect(main(page).getByRole('heading', { name: W.recordPanel, exact: true }), 'and no heading of that name').toHaveCount(0);
    expect(await titles(todayCard(page))).toEqual(['Thandi Mokoena asked to change the bank account', 'Sizwe Dube asked to change the tax number']);
  });
});

// ================================================================ AC-D2 The record's Overview
test.describe('AC-D2 The record Overview: "Waiting for you"', () => {
  test('AC-D2 One compact card per open request from the record\'s open_requests, first on Overview (above Onboarding and Key facts), titled with the first name ("Thandi asked to change the bank account"), the asked line and Waiting for HR; Open goes to the request page; no call beyond the record read; not on the other tabs', async ({ page, signIn, cognito, modules, docs, rec, req, hr }) => {
    const n = stored();
    (n.employee as any).risk_band = 'LOW';
    docs!.add(n);
    const r1 = rid(1); const r2 = rid(2);
    putRecord(rec!, answer({ person: { person_id: PID, status: 'NEW', employee_id: n.employee.employee_id }, hidden: HELD, open_requests: [
      { request_id: r1, request_type: 'bank_account', created_at: '2026-12-10T16:40:00.000Z' },
      { request_id: r2, request_type: 'legal_name', created_at: '2026-12-11T07:05:00.000Z' },
    ] }));
    await asHr(page, signIn, cognito, modules, hr);
    await today(page);
    const before0 = req!.calls.length;
    await page.goto(`/hr/people/${PID}`);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Thandi Mokoena');
    await expect(heading(page, W.recordPanel), 'the panel').toBeVisible();
    await expect(heading(page, 'Onboarding'), 'Onboarding shows for this New employee').toBeVisible();
    expect(await before(heading(page, W.recordPanel), heading(page, 'Onboarding')), 'above Onboarding').toBe(true);
    expect(await before(heading(page, W.recordPanel), heading(page, 'Key facts')), 'above Key facts').toBe(true);
    const panel = cardOf(page, W.recordPanel);
    expect(await titles(panel), 'first name, then the detail').toEqual(['Thandi asked to change the bank account', 'Thandi asked to change the legal name']);
    await expect(reqCards(panel).nth(0)).toContainText(W.asked('10 Dec 2026, 18:40'));
    await expect(reqCards(panel).nth(1)).toContainText(W.asked('11 Dec 2026, 09:05'));
    for (let i = 0; i < 2; i++) {
      await expect(reqCards(panel).nth(i)).toContainText(W.waitingStatus);
      await expect(reqCards(panel).nth(i).getByRole('button'), 'Open is its one button').toHaveText([W.open]);
    }
    await page.waitForTimeout(300);
    expect(rec!.reads(PID).length, 'one record read').toBe(1);
    expect(req!.calls.length, 'no request route is asked by the record page').toBe(before0);
    for (const t of ['Personal', 'Job and pay', 'Documents']) {
      await page.getByRole('tab', { name: t, exact: true }).click();
      await expect(heading(page, W.recordPanel), `not on ${t}`).toHaveCount(0);
    }
    await page.getByRole('tab', { name: 'Overview', exact: true }).click();
    await btn(reqCards(cardOf(page, W.recordPanel)).nth(1), W.open).click();
    await expect(page, 'Open goes to the request page').toHaveURL(new RegExp(`/hr/people/${PID}/requests/${r2}$`));
  });

  test('AC-D2 The first name is the preferred name when set, else the first name; no open request: no panel', async ({ page, signIn, cognito, modules, rec, hr }) => {
    putRecord(rec!, answer({ person: { person_id: 'p-nopref', preferred_name: null }, open_requests: [{ request_id: rid(3), request_type: 'date_of_birth', created_at: '2026-12-10T16:40:00.000Z' }] }));
    putRecord(rec!, answer({ person: { person_id: 'p-none' }, open_requests: [] }));
    await asHr(page, signIn, cognito, modules, hr);
    await page.goto('/hr/people/p-nopref');
    await expect(heading(page, W.recordPanel)).toBeVisible();
    expect(await titles(cardOf(page, W.recordPanel))).toEqual(['Thandiwe asked to change the date of birth']);
    await page.goto('/hr/people/p-none');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Thandi Mokoena');
    await expect(heading(page, 'Key facts')).toBeVisible();
    await expect(heading(page, W.recordPanel), 'none open: no panel').toHaveCount(0);
    await expect(main(page).locator('pp-request-card')).toHaveCount(0);
  });
});

// ================================================================ AC-D3 The request page
test.describe('AC-D3 The request page', () => {
  test('AC-D3 Frame and a waiting bank request: browser title, breadcrumbs People › name › Change request, the full card (title, asked line, Waiting for HR), Now and Asked for as "•••• last four" with no bank name or number in the page, Proof with the file name, Iggie\'s note, the reason box, Approve and Decline; one read and no proof link or Show on load', async ({ page, signIn, cognito, modules, rec, req, hr }) => {
    world(req!, rec!);
    await asHr(page, signIn, cognito, modules, hr);
    await today(page);
    const calls0 = req!.calls.length;
    await openRequest(page);
    await expect(page).toHaveTitle(signedInTitle(W.title));
    const crumbs = page.getByRole('navigation', { name: 'Breadcrumb' });
    expect(clean(await crumbs.evaluate((n) => n.textContent ?? '')), 'People › name › Change request').toMatch(/^People\s*›?\s*Thandi Mokoena\s*›?\s*Change request$/);
    if (!phone(page)) {
      await expect(crumbs.getByRole('link', { name: 'People', exact: true })).toHaveAttribute('href', '/hr/people');
      await expect(crumbs.getByRole('link', { name: 'Thandi Mokoena', exact: true })).toHaveAttribute('href', `/hr/people/${PID}`);
    }
    const card = fullCard(page);
    await expect(card.locator('h1, h2, h3, h4').first()).toHaveText('Thandi Mokoena asked to change the bank account');
    await expect(card).toContainText(W.asked('10 Dec 2026, 18:40'));
    await expect(card).toContainText(W.waitingStatus);
    await expect(row(page, 'Now')).toContainText('•••• 4417');
    await expect(row(page, 'Asked for')).toContainText('•••• 9035');
    const t = await everything(page);
    for (const s of ['FNB', 'Capitec', '62001234417', '1234569035', '250655', '470010']) expect(t, `before Show: "${s}" is not in the page`).not.toContain(s);
    await expect(row(page, 'Proof').getByRole('link', { name: 'capitec-letter.pdf', exact: true }), 'Proof is the file name').toBeVisible();
    await expect(card.getByText(W.batsi, { exact: true }), 'Iggie\'s note on a bank request').toBeVisible();
    await expect(card.getByText(W.other, { exact: true })).toHaveCount(0);
    await expect(card.getByRole('textbox', { name: W.reasonBox })).toBeVisible();
    await expect(btn(card, W.approve)).toBeVisible();
    await expect(btn(card, W.decline)).toBeVisible();
    await expect(main(page).getByText(W.payroll, { exact: true }), 'no payroll line while it waits').toHaveCount(0);
    await page.waitForTimeout(400);
    const mine = req!.calls.slice(calls0).filter((c) => c.method !== 'OPTIONS');
    expect(mine.map((c) => c.kind), 'one read of this request and nothing else').toEqual(['one']);
    expect(mine[0]!.path).toBe(`/v1/people/${PID}/requests/${REQ}`);
    expect(rec!.reveals().length, 'no Show on load').toBe(0);
  });

  test('AC-D3 Show: Now calls NH-370\'s reveal with the field, Asked for calls the request\'s own reveal; each shows the whole value (bank, branch, type, number) and hides again on Hide, after 2 minutes, and on leaving', async ({ page, signIn, cognito, modules, rec, req, hr }) => {
    world(req!, rec!);
    await page.clock.install();
    await asHr(page, signIn, cognito, modules, hr);
    await openRequest(page);
    await show(row(page, 'Now')).click();
    await expect(row(page, 'Now')).toContainText(NOW_SHOWN);
    expect(rec!.reveals().map((c) => `${c.id} ${c.field}`), 'Now: POST /v1/people/{id}/reveal with the field').toEqual([`${PID} bank_account`]);
    expect(req!.of('reveal').length, 'not the request\'s reveal').toBe(0);
    await row(page, 'Now').getByRole('button', { name: /^Hide\b/ }).click();
    await expect(row(page, 'Now')).not.toContainText('62001234417');
    await show(row(page, 'Asked for')).click();
    await expect(row(page, 'Asked for')).toContainText(ASKED_SHOWN);
    expect(req!.of('reveal').map((c) => c.path), 'Asked for: POST …/requests/{request_id}/reveal').toEqual([`/v1/people/${PID}/requests/${REQ}/reveal`]);
    expect(rec!.reveals().length, 'one NH-370 reveal only').toBe(1);
    await page.clock.fastForward('01:50');
    await expect(row(page, 'Asked for'), 'still shown before 2 minutes').toContainText('1234569035');
    await page.clock.fastForward('00:15');
    await expect(row(page, 'Asked for'), 'hidden after 2 minutes').not.toContainText('1234569035');
    await show(row(page, 'Now')).click();
    await expect(row(page, 'Now')).toContainText(NOW_SHOWN);
    await page.goto('/hr/people');
    await openRequest(page);
    const t = await everything(page);
    for (const s of ['62001234417', '1234569035', 'Capitec']) expect(t, `after leaving: "${s}" is hidden`).not.toContain(s);
  });

  test('AC-D3 Proof: no call on load; each click asks the proof link once and opens that address in a new tab (a fresh link per click); with the new tab blocked the page shows "If no new tab opened, use this link." and Open the file to the address', async ({ page, context, signIn, cognito, modules, rec, req, hr }) => {
    world(req!, rec!);
    await asHr(page, signIn, cognito, modules, hr);
    await openRequest(page);
    await page.waitForTimeout(300);
    expect(req!.of('proof').length, 'none on load').toBe(0);
    const proof = row(page, 'Proof').getByRole('link', { name: 'capitec-letter.pdf', exact: true });
    const urls: string[] = [];
    for (let i = 1; i <= 2; i++) {
      const tab = context.waitForEvent('page');
      await proof.click();
      const opened = await tab;
      await opened.waitForLoadState('domcontentloaded').catch(() => undefined);
      urls.push(opened.url());
      await opened.close();
      expect(req!.of('proof').length, `click ${i}: one proof link call`).toBe(i);
      expect(req!.of('proof')[i - 1]!.path).toBe(`/v1/people/${PID}/requests/${REQ}/proof-link`);
    }
    expect(urls[0], 'the address the route gave').toMatch(/^https:\/\/files\.invalid\/proof\/1\//);
    expect(urls[1], 'a fresh one for the second click').toMatch(/^https:\/\/files\.invalid\/proof\/2\//);
    await expect(page, 'the page itself stays').toHaveURL(new RegExp(`${PAGE}$`));
    // A blocked new tab.
    await page.evaluate(() => { (window as any).open = () => null; });
    await proof.click();
    await expect(main(page).getByText(W.blocked)).toBeVisible();
    await expect(main(page).getByRole('link', { name: W.openFile, exact: true })).toHaveAttribute('href', /^https:\/\/files\.invalid\/proof\/3\//);
    expect(req!.of('proof').length, 'one call for the third click').toBe(3);
  });

  test('AC-D3 Approve a bank request: one decide call with decision and the version, the answer drawn with no second read, Approved, "Approved by {name} on {date}", no buttons, and "Update this in your payroll."; reopened later it still says so; an approved tax request has no payroll line', async ({ page, signIn, cognito, modules, rec, req, hr }) => {
    world(req!, rec!);
    await asHr(page, signIn, cognito, modules, hr);
    await openRequest(page);
    await btn(fullCard(page), W.approve).click();
    await typePassword(page, 'hr'); // NH-558
    await expect(fullCard(page)).toContainText('Approved');
    const decides = req!.of('decide');
    expect(decides.length, 'one decide call').toBe(1);
    expect(decides[0]!.path).toBe(`/v1/people/${PID}/requests/${REQ}/decide`);
    expect(decides[0]!.body.decision).toBe('approve');
    expect(decides[0]!.body.version, 'the version from the read').toBe(4);
    expect(Object.keys(decides[0]!.body).filter((k) => !['decision', 'reason', 'version'].includes(k)), 'nothing else in the body').toEqual([]);
    await expect(main(page).getByText(W.approvedBy('Jane Smith', sastDay(new Date().toISOString())))).toBeVisible();
    await expect(main(page).getByText(W.payroll, { exact: true }), 'the payroll line').toBeVisible();
    await expect(btn(main(page), W.approve)).toHaveCount(0);
    await expect(btn(main(page), W.decline)).toHaveCount(0);
    await expect(main(page).getByRole('textbox', { name: W.reasonBox })).toHaveCount(0);
    expect(req!.of('one').length, 'no second read').toBe(1);
    await page.reload();
    await expect(fullCard(page)).toContainText('Approved');
    await expect(main(page).getByText(W.payroll, { exact: true }), 'reopened: still there').toBeVisible();
    // A tax request: no payroll line.
    const tax = request({ request: { request_type: 'tax_number', request_id: rid(9) } });
    req!.put('A', tax, PID);
    await openRequest(page, `/hr/people/${PID}/requests/${rid(9)}`);
    await btn(fullCard(page), W.approve).click();
    await expect(fullCard(page)).toContainText('Approved');
    await expect(main(page).getByText(W.payroll, { exact: true }), 'tax: no payroll line').toHaveCount(0);
  });

  test('AC-D3 Decline: no reason gives "Write a reason to decline." and no call; with a reason one decide call with decision, reason and version; Declined, "Reason: …", "Declined by {name} on {date}", no buttons, no payroll line', async ({ page, signIn, cognito, modules, rec, req, hr }) => {
    world(req!, rec!);
    await asHr(page, signIn, cognito, modules, hr);
    await openRequest(page);
    await btn(fullCard(page), W.decline).click();
    await expect(fullCard(page).getByText(W.writeReason, { exact: true })).toBeVisible();
    await page.waitForTimeout(300);
    expect(req!.of('decide').length, 'no call without a reason').toBe(0);
    await fullCard(page).getByRole('textbox', { name: W.reasonBox }).fill('  The letter is for another account.  ');
    await btn(fullCard(page), W.decline).click();
    await expect(fullCard(page)).toContainText('Declined');
    const d = req!.of('decide');
    expect(d.length).toBe(1);
    expect(d[0]!.body.decision).toBe('decline');
    expect(d[0]!.body.reason, 'the reason, trimmed').toBe('The letter is for another account.');
    expect(d[0]!.body.version, 'the version on decline too').toBe(4);
    await expect(fullCard(page)).toContainText('Reason: The letter is for another account.');
    await expect(main(page).getByText(W.declinedBy('Jane Smith', sastDay(new Date().toISOString())))).toBeVisible();
    await expect(btn(main(page), W.approve)).toHaveCount(0);
    await expect(main(page).getByText(W.payroll, { exact: true })).toHaveCount(0);
  });

  test('AC-D3 Someone else first: CHANGED reads again, says "Someone else changed this. Here is the latest." and sends the new version next time; NOT_WAITING reads again and shows who decided, with no buttons', async ({ page, signIn, cognito, modules, rec, req, hr }) => {
    const a = world(req!, rec!);
    await asHr(page, signIn, cognito, modules, hr);
    await openRequest(page);
    a.person.version = 5;
    await btn(fullCard(page), W.approve).click();
    await typePassword(page, 'hr'); // NH-558
    await expect(main(page).getByText(W.changed, { exact: true })).toBeVisible();
    expect(req!.of('one').length, 'read again').toBe(2);
    expect(req!.of('decide')[0]!.body.version).toBe(4);
    await btn(fullCard(page), W.approve).click();
    await typePassword(page, 'hr'); // NH-558
    await expect(fullCard(page)).toContainText('Approved');
    expect(req!.of('decide')[1]!.body.version, 'the latest version').toBe(5);
    // NOT_WAITING.
    const b = request({ request: { request_id: rid(7) } });
    req!.put('A', b, PID);
    await openRequest(page, `/hr/people/${PID}/requests/${rid(7)}`);
    Object.assign(b.request, { status: 'declined', decided_by_name: 'Sipho Dlamini', decided_at: '2026-12-12T08:00:00.000Z', reason: 'Wrong letter' });
    await btn(fullCard(page), W.approve).click();
    await typePassword(page, 'hr'); // NH-558
    await expect(main(page).getByText(W.declinedBy('Sipho Dlamini', '12 Dec 2026'))).toBeVisible();
    expect(req!.of('one').filter((c) => c.path.endsWith(rid(7))).length, 'read again').toBe(2);
    await expect(btn(main(page), W.approve)).toHaveCount(0);
    await expect(btn(main(page), W.decline)).toHaveCount(0);
    await expect(main(page).getByText(W.failed, { exact: true })).toHaveCount(0);
  });

  test('AC-D3 A closed record: RECORD_CLOSED shows "This person has left, so the change can\'t be approved. You can still decline it." with no failure line and Decline still works; LEFT and WITHDRAWN show the line on load with Approve still drawn', async ({ page, signIn, cognito, modules, rec, req, hr }) => {
    const a = world(req!, rec!);
    await asHr(page, signIn, cognito, modules, hr);
    await openRequest(page);
    await expect(main(page).getByText(W.closed, { exact: true }), 'Active: no line on load').toHaveCount(0);
    a.person.status = 'LEFT';
    await btn(fullCard(page), W.approve).click();
    await typePassword(page, 'hr'); // NH-558
    await expect(main(page).getByText(W.closed, { exact: true })).toBeVisible();
    await expect(main(page).getByText(W.failed, { exact: true }), 'not the failure line').toHaveCount(0);
    await expect(btn(main(page), W.tryAgain)).toHaveCount(0);
    await fullCard(page).getByRole('textbox', { name: W.reasonBox }).fill('Left the company');
    await btn(fullCard(page), W.decline).click();
    await expect(fullCard(page)).toContainText('Declined');
    expect(req!.of('decide').map((c) => c.body.decision)).toEqual(['approve', 'decline']);
    for (const [i, status] of (['LEFT', 'WITHDRAWN'] as const).entries()) {
      const b = request({ request: { request_id: rid(20 + i) }, person: { status } });
      req!.put('A', b, PID);
      await openRequest(page, `/hr/people/${PID}/requests/${rid(20 + i)}`);
      await expect(main(page).getByText(W.closed, { exact: true }), `${status}: the line on load`).toBeVisible();
      await expect(btn(fullCard(page), W.approve), `${status}: Approve is still drawn`).toBeVisible();
      await btn(fullCard(page), W.approve).click();
      await typePassword(page, 'hr'); // NH-558
      await expect(main(page).getByText(W.closed, { exact: true })).toBeVisible();
      await expect(main(page).getByText(W.failed, { exact: true }), `${status}: not the failure line`).toHaveCount(0);
      await expect(btn(fullCard(page), W.decline), `${status}: Decline usable`).toBeEnabled();
    }
  });

  test('AC-D3 Other failures: a 500 or a 403 from decide shows the card\'s failure line and the buttons work again with the reason kept', async ({ page, signIn, cognito, modules, rec, req, hr }) => {
    world(req!, rec!);
    await asHr(page, signIn, cognito, modules, hr);
    await openRequest(page);
    req!.decideAnswers = [{ status: 500 }];
    await btn(fullCard(page), W.approve).click();
    await typePassword(page, 'hr'); // NH-558
    await expect(fullCard(page).getByText(W.failed, { exact: true })).toBeVisible();
    req!.decideAnswers = [{ status: 403, body: { error: 'Only HR can decide a request' } }];
    await fullCard(page).getByRole('textbox', { name: W.reasonBox }).fill('Not this one');
    await btn(fullCard(page), W.decline).click();
    await expect(fullCard(page).getByText(W.failed, { exact: true })).toBeVisible();
    await expect(fullCard(page).getByRole('textbox', { name: W.reasonBox }), 'the reason is kept').toHaveValue('Not this one');
    await btn(fullCard(page), W.decline).click();
    await expect(fullCard(page)).toContainText('Declined');
    expect(req!.of('decide').length).toBe(3);
  });

  test('AC-D3 Their own request: with own true no decision part and "You can\'t decide your own request. Another HR person or the owner can."; an OWN_REQUEST answer gives the same', async ({ page, signIn, cognito, modules, rec, req, hr }) => {
    world(req!, rec!, { request: { own: true } });
    await asHr(page, signIn, cognito, modules, hr);
    await openRequest(page);
    await expect(main(page).getByText(W.own, { exact: true })).toBeVisible();
    await expect(btn(main(page), W.approve)).toHaveCount(0);
    await expect(btn(main(page), W.decline)).toHaveCount(0);
    await expect(main(page).getByRole('textbox', { name: W.reasonBox })).toHaveCount(0);
    const b = request({ request: { request_id: rid(30) } });
    req!.put('A', b, PID);
    await openRequest(page, `/hr/people/${PID}/requests/${rid(30)}`);
    b.request.own = true;
    await btn(fullCard(page), W.approve).click();
    await typePassword(page, 'hr'); // NH-558
    await expect(main(page).getByText(W.own, { exact: true })).toBeVisible();
    await expect(btn(main(page), W.approve)).toHaveCount(0);
    await expect(main(page).getByText(W.failed, { exact: true })).toHaveCount(0);
  });

  test('AC-D3 Each of the other four types: the detail in the title, W-373.6 as the note (never Iggie\'s bank line), legal name and date of birth plain with no Show, ID and tax number as "•••• last four" with a Show each', async ({ page, signIn, cognito, modules, rec, req, hr }) => {
    putRecord(rec!, answer({ person: { person_id: PID }, hidden: HELD }));
    await asHr(page, signIn, cognito, modules, hr);
    const cases: [string, string, string | RegExp, string | RegExp, boolean][] = [
      ['legal_name', 'legal name', 'Thandiwe Mokoena', 'Thandiwe Dlamini', false],
      ['date_of_birth', 'date of birth', /14 Jul 1994|1994-07-14/, /15 Jul 1994|1994-07-15/, false],
      ['id_number', 'ID number', '•••• 2088', '•••• 5086', true],
      ['tax_number', 'tax number', '•••• 7890', '•••• 4321', true],
    ];
    for (const [i, [type, words, now, asked, hidden]] of cases.entries()) {
      const a = request({ request: { request_type: type, request_id: rid(40 + i) } });
      req!.put('A', a, PID);
      await openRequest(page, `/hr/people/${PID}/requests/${rid(40 + i)}`);
      await expect(fullCard(page).locator('h1, h2, h3, h4').first(), type).toHaveText(`Thandi Mokoena asked to change the ${words}`);
      await expect(row(page, 'Now'), `${type}: Now`).toContainText(now);
      await expect(row(page, 'Asked for'), `${type}: Asked for`).toContainText(asked);
      await expect(show(fullCard(page)), `${type}: Show buttons`).toHaveCount(hidden ? 2 : 0);
      await expect(fullCard(page).getByText(W.other, { exact: true }), `${type}: W-373.6`).toBeVisible();
      await expect(main(page).getByText(W.batsi, { exact: true }), `${type}: never the bank line`).toHaveCount(0);
      await expect(row(page, 'Proof').getByRole('link', { name: a.request.file_name!, exact: true })).toBeVisible();
    }
  });

  test('AC-D3 A decided request: its outcome, who decided and when, no buttons and no reason box; Asked for keeps "•••• last four" with no Show (Now keeps its Show); an approved bank request shows the payroll line, a declined one its reason and no payroll line', async ({ page, signIn, cognito, modules, rec, req, hr }) => {
    world(req!, rec!, { request: { status: 'approved', decided_by_name: 'Sipho Dlamini', decided_at: '2026-12-12T08:00:00.000Z' } });
    const d = request({ request: { request_id: rid(50), request_type: 'id_number', status: 'declined', decided_by_name: 'Sipho Dlamini', decided_at: '2026-12-13T22:30:00.000Z', reason: 'The ID copy is unclear.' } });
    req!.put('A', d, PID);
    await asHr(page, signIn, cognito, modules, hr);
    await openRequest(page);
    await expect(fullCard(page)).toContainText('Approved');
    await expect(main(page).getByText(W.approvedBy('Sipho Dlamini', '12 Dec 2026'))).toBeVisible();
    await expect(row(page, 'Asked for')).toContainText('•••• 9035');
    await expect(show(row(page, 'Asked for')), 'no Show once decided').toHaveCount(0);
    await expect(show(row(page, 'Now')), 'Now keeps its Show').toHaveCount(1);
    await expect(btn(main(page), W.approve)).toHaveCount(0);
    await expect(btn(main(page), W.decline)).toHaveCount(0);
    await expect(main(page).getByRole('textbox', { name: W.reasonBox })).toHaveCount(0);
    await expect(main(page).getByText(W.payroll, { exact: true })).toBeVisible();
    await openRequest(page, `/hr/people/${PID}/requests/${rid(50)}`);
    await expect(fullCard(page)).toContainText('Declined');
    await expect(main(page).getByText(W.declinedBy('Sipho Dlamini', '14 Dec 2026')), 'the date in Johannesburg (00:30 on 14 Dec; 13 Dec in UTC)').toBeVisible();
    await expect(fullCard(page)).toContainText('Reason: The ID copy is unclear.');
    await expect(show(row(page, 'Asked for'))).toHaveCount(0);
    await expect(main(page).getByText(W.payroll, { exact: true })).toHaveCount(0);
    await page.waitForTimeout(300);
    expect(req!.of('reveal').length, 'no Show was asked').toBe(0);
  });

  test('AC-D3 Not found: a made-up request id, a request of another person and a malformed person id (400) show only "We can\'t find this request." and Back to People, breadcrumbs without a name, and make no proof link or Show call; 5xx shows "This request could not be loaded." with Try again', async ({ page, signIn, cognito, modules, rec, req, hr }) => {
    world(req!, rec!);
    putRecord(rec!, answer({ person: { person_id: 'p-sipho', first_name: 'Sipho', preferred_name: null, last_name: 'Dube' } }));
    await asHr(page, signIn, cognito, modules, hr);
    for (const [label, path] of [
      ['made-up id', `/hr/people/${PID}/requests/${rid(999)}`],
      ['another person\'s request', `/hr/people/p-sipho/requests/${REQ}`],
      ['malformed person id', `/hr/people/p.thandi/requests/${REQ}`],
    ] as const) {
      await openRequest(page, path);
      await expect(main(page).getByText(W.notFound, { exact: true }), label).toBeVisible();
      await expect(main(page).getByRole('link', { name: W.back, exact: true }), `${label}: Back to People`).toHaveAttribute('href', '/hr/people');
      await expect(main(page).locator('pp-request-card'), `${label}: no card`).toHaveCount(0);
      for (const b of [W.approve, W.decline]) await expect(btn(main(page), b)).toHaveCount(0);
      await expect(show(main(page))).toHaveCount(0);
      const crumbs = clean(await page.getByRole('navigation', { name: 'Breadcrumb' }).evaluate((n) => n.textContent ?? ''));
      expect(crumbs, `${label}: breadcrumbs People › Change request`).toMatch(/^People\s*›?\s*Change request$/);
      const t = await everything(page);
      for (const s of ['Thandi', 'Mokoena', '4417', '9035', 'capitec-letter', 'bank account']) expect(t, `${label}: "${s}" is not in the page`).not.toContain(s);
    }
    expect(req!.of('one').map((c) => c.path), 'the page asked the address it was given').toContain(`/v1/people/p.thandi/requests/${REQ}`);
    expect(req!.of('proof').length + req!.of('reveal').length + rec!.reveals().length, 'no proof link or Show call').toBe(0);
    await page.getByRole('link', { name: W.back, exact: true }).click();
    await expect(page).toHaveURL(/\/hr\/people$/);
    // 5xx and no answer.
    for (const failure of [{ status: 500 }, 'abort'] as const) {
      req!.oneAnswer = failure;
      await openRequest(page);
      await expect(main(page).getByText(W.oneFailed, { exact: true })).toBeVisible();
      await expect(main(page).getByText(W.notFound, { exact: true })).toHaveCount(0);
      await expect(btn(main(page), W.tryAgain)).toBeVisible();
    }
    req!.oneAnswer = null;
    await btn(main(page), W.tryAgain).click();
    await expect(fullCard(page).locator('h1, h2, h3, h4').first(), 'Try again reads and draws the request').toHaveText('Thandi Mokoena asked to change the bank account');
  });

  test('AC-D3 Company walk on the screen: company B\'s HR opens company A\'s request address and sees only the not-found state; the page holds none of company A\'s name, last four, file name or request words; B\'s Today shows none of A\'s requests', async ({ page, signIn, cognito, modules, rec, req }) => {
    world(req!, rec!);
    req!.lists.A = [listItem(1, { person_id: PID, request_id: REQ, display_name: 'Thandi Mokoena' })];
    req!.emails.set(B_HR.email, 'B');
    await signInAs(page, signIn, cognito, modules, { ...B_LOGIN, familyName: B_HR.familyName, groups: B_HR.groups } as any, /\/hr$/, 'B');
    await today(page);
    await expect(heading(page, W.cardHeading), 'B has no waiting request: no card').toHaveCount(0);
    expect(req!.of('list').every((c) => c.company === 'B'), 'B\'s Today asked as company B').toBe(true);
    await openRequest(page);
    await expect(main(page).getByText(W.notFound, { exact: true })).toBeVisible();
    await expect(main(page).locator('pp-request-card')).toHaveCount(0);
    const t = await everything(page);
    for (const s of ['Thandi', 'Mokoena', '4417', '9035', 'capitec-letter', 'bank account', 'Waiting for HR']) expect(t, `"${s}" is not in B's page`).not.toContain(s);
    expect(req!.of('one').at(-1)!.company, 'asked as company B').toBe('B');
    expect(req!.of('proof').length + req!.of('reveal').length + req!.of('decide').length, 'nothing else asked').toBe(0);
  });

  test('AC-D3 The route and the parts: /hr/people/:id/requests/:requestId is its own line after people/:id inside the hr block with the title "Request · Naleko People"; the page uses the design system\'s request card and Hidden field; no "Masked", no own styles, no Lambda code imported', async () => {
    // Child lock nh-373-hr.1 (NH-439, step D L-3): the route is found by its full address in the parsed routes, not by cutting the file's text,
    // so a moved line, a route written over several lines or a renamed variable changes nothing, and a moved route does.
    const table = routeTable(readFileSync(join(REPO, 'pepla-web', 'src', 'app', 'app.routes.ts'), 'utf8'));
    const found = table.filter((r) => r.full === 'hr/people/:id/requests/:requestId');
    expect(found.length, 'exactly one route has the full address hr/people/:id/requests/:requestId').toBe(1);
    const route = found[0]!;
    expect(route.parent?.full, 'it sits inside the hr block').toBe('hr');
    expect(route.parent?.canActivate ?? '', 'and hr is behind hrGuard').toMatch(/\bhrGuard\b/);
    expect(route.title, 'its title').toBe('Request · Naleko People');
    const record = table.find((r) => r.full === 'hr/people/:id' && r.parent === route.parent);
    expect(record, 'people/:id is in the same list').toBeTruthy();
    expect(route.index, 'after people/:id in that list').toBeGreaterThan(record!.index);
    const page = route.load.match(/import\('\.\/([^']+)'\)/)?.[1];
    expect(page, 'the page is loaded lazily from features').toBeTruthy();
    const src = readFileSync(join(REPO, 'pepla-web', 'src', 'app', `${page}.ts`), 'utf8');
    expect(src, 'the design system request card').toMatch(/<pp-request-card\b/);
    expect(src, 'the design system Hidden field for Show').toMatch(/<pp-masked-field\b/);
    expect(src, 'never "Masked" in words').not.toMatch(/['"`>][^'"`<]*\bMasked\b/);
    expect(src, 'no styles of its own').not.toMatch(/\bstyles\s*:|styleUrls?\s*:|\sstyle="|\[style[.\]]|\[ngStyle\]/);
    expect(src, 'no Lambda code').not.toMatch(/from\s+['"][^'"]*lambda\//);
  });
});

// ================================================================ AC-D4 Phone
test.describe('AC-D4 Phone', () => {
  test('AC-D4 At 390 wide: on the request page the heading, both Show buttons, Proof, the reason box, Approve and Decline are visible, not under the top bar, at least 44 px, with no sideways scroll; Today\'s card and the record panel the same for Open; axe finds nothing serious on the three', async ({ page, signIn, cognito, modules, rec, req, hr }) => {
    test.skip(!phone(page), 'Phone only: 390 wide. AC-D1 to AC-D3 run at 1280 as well.');
    world(req!, rec!);
    req!.lists.A = [listItem(1, { person_id: PID, request_id: REQ, display_name: 'Thandi Mokoena' })];
    putRecord(rec!, answer({ person: { person_id: PID }, hidden: HELD, open_requests: [{ request_id: REQ, request_type: 'bank_account', created_at: '2026-12-10T16:40:00.000Z' }] }));
    await asHr(page, signIn, cognito, modules, hr);
    await today(page);
    await reachable(page, 'Today', [btn(reqCards(todayCard(page)).first(), W.open)], [heading(page, W.cardHeading)]);
    await axe(page, 'Today with the card');
    await page.goto(`/hr/people/${PID}`);
    await expect(heading(page, W.recordPanel)).toBeVisible();
    await reachable(page, 'record Overview', [btn(reqCards(cardOf(page, W.recordPanel)).first(), W.open)], [heading(page, W.recordPanel)]);
    await axe(page, 'record Overview with the panel');
    await openRequest(page);
    const card = fullCard(page);
    // Proof is the design system card's inline link (D-373B.9: no design system change), so it is held to visible, not cut off and not
    // under the top bar, but not to 44 px (finding T-D5 in the kit's report: a 44 px Proof needs a design system change).
    await reachable(page, 'request page', [
      show(row(page, 'Now')), show(row(page, 'Asked for')), card.getByRole('textbox', { name: W.reasonBox }), btn(card, W.approve), btn(card, W.decline),
    ], [card.locator('h1, h2, h3, h4').first(), row(page, 'Proof').getByRole('link')]);
    await axe(page, 'request page');
  });

  test('AC-D4 At 1280 wide the request page has nothing serious for axe either', async ({ page, signIn, cognito, modules, rec, req, hr }) => {
    test.skip(phone(page), 'Desktop only: the phone test covers 390.');
    world(req!, rec!);
    await asHr(page, signIn, cognito, modules, hr);
    await openRequest(page);
    await axe(page, 'request page');
  });
});

// ================================================================ AC-D5 Nothing else changes
test.describe('AC-D5 Nothing else changes', () => {
  test('AC-D5 With no open request the record page makes its one record read and no request call; HR Today makes exactly one request read (one page) and no other request call; after signing out and in as an employee, none', async ({ page, signIn, cognito, modules, rec, req, hr, employee }) => {
    putRecord(rec!, answer({ person: { person_id: 'p-quiet' }, open_requests: [] }));
    await asHr(page, signIn, cognito, modules, hr);
    await today(page);
    expect(req!.calls.filter((c) => c.method !== 'OPTIONS').map((c) => `${c.method} ${c.path}`), 'Today: one read').toEqual(['GET /v1/people/requests']);
    req!.calls = [];
    await page.goto('/hr/people/p-quiet');
    await expect(heading(page, 'Key facts')).toBeVisible();
    await page.waitForTimeout(400);
    expect(rec!.calls.filter((c) => c.id === 'p-quiet').map((c) => c.kind), 'the record: one read, as before').toEqual(['read']);
    expect(req!.calls.filter((c) => c.method !== 'OPTIONS'), 'no request call from the record page').toEqual([]);
    await forgetSignIn(page);
    await signInAs(page, signIn, cognito, modules, employee, /\/start$/);
    await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => undefined);
    await page.waitForTimeout(400);
    expect(req!.calls.filter((c) => c.method !== 'OPTIONS'), 'an employee: none').toEqual([]);
  });
});
