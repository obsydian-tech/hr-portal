import AxeBuilder from '@axe-core/playwright';
import type { Locator, Page } from '@playwright/test';
import type { CognitoFake, FakeAccount } from './support/cognito-fake';
import { COGNITO_ERRORS } from './support/cognito-fake';
import { DocumentsFake } from './support/documents-fake';
import { EmployeesFake } from './support/employees-fake';
import { FAKE, ON_DEV, expect, test as base, type Login, type SignInPage } from './support/fixtures';
import { ModulesFake } from './support/mod-02/modules-fake';
import { PeopleFake } from './support/nh-369/people-fake';
import { RecordFake } from './support/nh-370/record-fake';
import { MyDetailsFake, details } from './support/nh-372/me-fake';
import { authorizer, goodBody, type Type, type Who } from './support/nh-373/world';
import { RequestsFake, request as hrRequest, rid, type OneAnswer } from './support/nh-373-hr/requests-fake';
import { MyRequestsFake } from './support/nh-373-me/requests-fake';
import {
  A, B, DIGITS, ME, NOW, PEOPLE_DAY, before, bankReq, hashOf, indexQueries, itemsOf, me, person, plain, profile, proofObjects, reqAfter, reqId, request, run, someone, type Opts, type Out, type Row,
} from './support/nh-374/world';
import { PauseFake, markTokens } from './support/nh-395-page/world';
import { SetUpFake, UsersFake, type Company } from './support/nh-397-page/world';
import { ASK, PASSWORD, askButton, askDialog, passwordBox } from './support/nh-558/password';

/**
 * NH-558: the password is asked again before a bank change is sent (employee) or approved (HR, owner), and the server refuses without it.
 * Spec onboarding-cards/specs/NH-558.md, AC-A1 to AC-A13, D-558.1 to D-558.3. Lock acceptance-lock/nh-558. Card notes: cards/nh-558.md.
 *
 * Server (AC-A1 to A6): the real handlers in a fresh Node process against NH-374's fake AWS, once, at 1280, with a set clock.
 * Pages (AC-A6 to A11, A13): the real web app and the real sign-in library against stand-ins in the browser, at 1280 and 390. The sign-in
 * stand-in checks the typed password by the same secure method as the real one. AC-A12 is the one dev test: it reads two times out of two
 * tokens and sends no request. All people, numbers and passwords here are invented. Nothing calls a paid AI.
 */

// ================================================================ the server
const once = (t: import('@playwright/test').TestInfo) => base.skip(t.project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at one width, before merge: it runs a handler.');
const shown = (r: Out) => `${r.status} ${r.raw.slice(0, 200)} ${r.error ? JSON.stringify(r.error).slice(0, 400) : ''}`;
const T = Date.parse(NOW) / 1000;
const NEEDED = { error: 'PASSWORD_NEEDED' };
const H = hashOf(A, DIGITS);
const OLD = hashOf(A, '1100000009');
const CREATED = '2026-12-10T16:01:00.000Z';
const OTHER_TYPES: Type[] = ['id_number', 'tax_number', 'legal_name', 'date_of_birth'];
/** A caller whose token says this about the password (and anything else given). `auth_time: undefined`: the token does not have it. */
function caller(who: Who, change: Record<string, unknown>): unknown {
  const a = structuredClone(authorizer(who)) as { jwt: { claims: Record<string, unknown> } };
  Object.assign(a.jwt.claims, change);
  return a;
}
const STALE: Array<[string, Record<string, unknown>]> = [
  ['301 seconds old (text)', { auth_time: String(T - 301) }],
  ['301 seconds old (a number)', { auth_time: T - 301 }],
  ['missing', { auth_time: undefined }],
  ['empty', { auth_time: '' }],
  ['text that is not a number', { auth_time: 'just now' }],
  ['a date written out', { auth_time: new Date((T - 30) * 1000).toISOString() }],
  ['not a whole number', { auth_time: `${T - 30}.5` }],
  ['61 seconds ahead', { auth_time: String(T + 61) }],
];
const OLD_SIGN_IN = { auth_time: String(T - 4 * 3600) };
const send = (claims: Record<string, unknown>, o: { who?: Who; body?: unknown; rows?: Row[]; type?: Type } = {}) =>
  run({ route: 'myCreate', authorizer: caller(o.who ?? 'me', claims), body: o.body ?? goodBody(o.type ?? 'bank_account') }, { rows: o.rows ?? person(ME), objects: proofObjects() });
const waiting = (extra: Row[] = [], o: { status?: string } = {}): Row[] => me([bankReq(ME, 1, { hash: H, at: CREATED }), ...extra], { hash: OLD, status: o.status });
const decide = (claims: Record<string, unknown>, o: { who?: Who; body?: unknown; rows?: Row[] } = {}) =>
  run({ route: 'decide', authorizer: caller(o.who ?? 'hrA', claims), body: o.body ?? { decision: 'approve', version: 4 } }, { rows: o.rows ?? waiting(), objects: proofObjects(ME, 1) });
/** Nothing was written, tagged, opened, read from the key store or announced. */
const touched = (r: Out) => ({ writes: r.writes.length, files: r.s3.length, keys: r.kms.length + r.secretCalls.length, events: r.events.length });
const NOTHING = { writes: 0, files: 0, keys: 0, events: 0 };
const checksOf = (r: Out) => (r.body as any)?.request?.checks;

base.describe('NH-558 the server asks for a fresh password (runs the handlers once, at 1280)', () => {
  base('AC-A1 Sending a bank change: a password typed more than 5 minutes ago, missing, empty, not a whole number, or over a minute ahead is 403 PASSWORD_NEEDED with no table, file, key or event call; at 300 seconds it is sent; the same proof works on the next try; an access token is refused as today', async ({}, info) => {
    once(info);
    base.setTimeout(120_000);
    const access = send({ token_use: 'access', auth_time: String(T - 5) });
    expect.soft([access.status, access.body], 'a fresh access token: refused, as today').toEqual([403, { error: 'Forbidden' }]);
    for (const [what, claims] of STALE) {
      const r = send(claims);
      expect.soft([r.status, r.body], `${what}: refused (${shown(r)})`).toEqual([403, NEEDED]);
      expect.soft([touched(r), r.dynamo.length], `${what}: nothing read, written, opened or announced`).toEqual([NOTHING, 0]);
      expect.soft(r.headers, `${what}: no-store and the same headers as the other refusals`).toEqual(access.headers);
      expect.soft(r.headers['cache-control'], `${what}: no-store`).toContain('no-store');
    }
    for (const [what, auth_time] of [['300 seconds old', String(T - 300)], ['300 seconds old, a number', T - 300], ['just now', String(T)], ['60 seconds ahead', String(T + 60)]] as const) {
      const r = send({ auth_time });
      expect.soft(r.status, `${what}: sent (${shown(r)})`).toBe(201);
      expect.soft(itemsOf(r, 'REQ').length, `${what}: the request is kept`).toBe(1);
    }
    // The order: a wrong value is not looked at first; an unknown type still answers as today.
    const wrong = send(OLD_SIGN_IN, { body: { ...goodBody('bank_account'), value: {} } });
    expect.soft([wrong.status, wrong.body], 'the password comes before the value').toEqual([403, NEEDED]);
    const unknown = send(OLD_SIGN_IN, { body: { ...goodBody('bank_account'), request_type: 'shoe_size' } });
    expect.soft(unknown.status, 'an unknown type: 400, as today').toBe(400);
  });

  base('AC-A2 Approving a bank change: the same refusals, before the version and the bank checks and with nothing written; at 300 seconds it is approved; declining and cancelling a bank change, and sending and approving the four other types, need no fresh password', async ({}, info) => {
    once(info);
    base.setTimeout(180_000);
    for (const [what, claims] of STALE) {
      const r = decide(claims, { body: { decision: 'approve', version: 1 } });
      expect.soft([r.status, r.body], `${what}: refused, before the version is compared (${shown(r)})`).toEqual([403, NEEDED]);
      expect.soft([touched(r), indexQueries(r).length], `${what}: nothing written, no bank check worked out`).toEqual([NOTHING, 0]);
      expect.soft(reqAfter(r)?.['request_status'], `${what}: still waiting`).toBe('OPEN');
    }
    const owner = decide(OLD_SIGN_IN, { who: 'adminA' });
    expect.soft([owner.status, owner.body, touched(owner)], 'the owner too').toEqual([403, NEEDED, NOTHING]);
    const ok = decide({ auth_time: String(T - 300) });
    expect.soft([ok.status, reqAfter(ok)?.['request_status']], `300 seconds old: approved (${shown(ok)})`).toEqual([200, 'APPROVED']);
    // What came first before still comes first.
    expect.soft(decide(OLD_SIGN_IN, { who: 'hrB' }).status, 'company B\'s HR: 404, as today').toBe(404);
    expect.soft(decide(OLD_SIGN_IN, { who: 'hrIsMe' }).body, 'their own request: as today').toEqual({ error: 'OWN_REQUEST' });
    expect.soft(decide(OLD_SIGN_IN, { rows: waiting([], { status: 'LEFT' }) }).body, 'a closed record: as today').toEqual({ error: 'RECORD_CLOSED' });
    // No password needed.
    const no = decide(OLD_SIGN_IN, { body: { decision: 'decline', reason: 'The letter is not clear.' } });
    expect.soft([no.status, reqAfter(no)?.['request_status']], `declining (${shown(no)})`).toEqual([200, 'DECLINED']);
    const cancel = run({ route: 'myCancel', authorizer: caller('me', OLD_SIGN_IN) }, { rows: waiting(), objects: proofObjects(ME, 1) });
    expect.soft([cancel.status, reqAfter(cancel)?.['request_status']], `cancelling (${shown(cancel)})`).toEqual([200, 'CANCELLED']);
    for (const type of OTHER_TYPES) {
      const sent = send(OLD_SIGN_IN, { type });
      expect.soft(sent.status, `sending ${type} (${shown(sent)})`).toBe(201);
      const rows = [profile({ ...ME, markers: { [type]: reqId(1) } }), ...person(ME).slice(1), request(ME, { n: 1, type })];
      const approved = decide({ auth_time: undefined }, { rows });
      expect.soft([approved.status, reqAfter(approved)?.['request_status']], `approving ${type} (${shown(approved)})`).toEqual([200, 'APPROVED']);
    }
  });

  base('AC-A3 A renewed session: a token made just now (iat) from a password typed hours ago is refused on both calls; a token made earlier whose password is fresh is taken', async ({}, info) => {
    once(info);
    const renewed = { iat: String(T - 2), ...OLD_SIGN_IN };
    for (const [what, r] of [['send', send(renewed)], ['approve', decide(renewed)]] as const) expect.soft([r.status, r.body, touched(r)], `${what}: refused (${shown(r)})`).toEqual([403, NEEDED, NOTHING]);
    const fresh = { iat: String(T - 4000), auth_time: String(T - 100) };
    expect.soft([send(fresh).status, decide(fresh).status], 'the time the password was typed is what counts').toEqual([201, 200]);
  });

  base('AC-A4 The refusal is logged as PASSWORD_NEEDED with the company and the route, and holds no account number, last four, bank, name, email, file name or token', async ({}, info) => {
    once(info);
    for (const [what, r, route] of [['send', send(OLD_SIGN_IN), /requests/], ['approve', decide(OLD_SIGN_IN), /decide/]] as const) {
      const line = r.logs.find((l) => l.includes('PASSWORD_NEEDED'));
      expect(line, `${what}: a PASSWORD_NEEDED line`).toBeTruthy();
      expect.soft(line!, `${what}: the company`).toContain(A);
      expect.soft(line!, `${what}: the route`).toMatch(route);
      for (const [name, secret] of [['account number', DIGITS], ['account number as typed', '1520 0990 35'], ['last four', '9035'], ['bank', 'Capitec'], ['first name', 'Thandi'], ['HR name', 'Naledi'], ['email', '@'], ['token', 'eyJ'], ['the sign-in time', OLD_SIGN_IN.auth_time]] as const) {
        expect.soft(r.all, `${what}: no ${name} in any log`).not.toContain(secret);
      }
      expect.soft(r.all, `${what}: no file name in any log`).not.toMatch(/\.(png|pdf|jpe?g)\b/i);
    }
  });

  base('AC-A5 "No other change this year": year is the newest other bank change approved in the 366 days before this one was sent, with the day it was asked for; declined, cancelled, older, later, other types, other people and company B do not count; a failed read is not_checked; kept with the decision and read back the same', async ({}, info) => {
    once(info);
    base.setTimeout(180_000);
    const ago = (days: number) => before(CREATED, days * PEOPLE_DAY);
    const old = (n: number, o: Parameters<typeof bankReq>[2]) => bankReq(ME, n, { hash: OLD, ...o });
    const read = (rows: Row[], w: Opts = {}) => run({ route: 'hrOne', who: 'hrA' }, { rows: waiting(rows), ...w });
    const year = (rows: Row[], w: Opts = {}) => checksOf(read(rows, w))?.year;
    const NONE = { result: 'none', request_id: null, at: null };
    const fromB = old(2, { status: 'APPROVED', at: ago(9), decidedAt: ago(8) });
    fromB['tenant_id'] = { S: B };
    const cases: Array<[string, Row[], unknown]> = [
      ['no other request', [], NONE],
      ['approved 364 days before, asked for 370 days before: found, with the day it was asked for', [old(2, { status: 'APPROVED', at: ago(370), decidedAt: ago(364) })], { result: 'found', request_id: reqId(2), at: ago(370) }],
      ['approved 367 days before', [old(2, { status: 'APPROVED', at: ago(368), decidedAt: ago(367) })], NONE],
      ['declined and cancelled ones', [old(2, { status: 'DECLINED', at: ago(9), decidedAt: ago(8) }), old(3, { status: 'CANCELLED', at: ago(7), decidedAt: ago(6) })], NONE],
      ['two approved: the newest', [old(2, { status: 'APPROVED', at: ago(200), decidedAt: ago(199) }), old(3, { status: 'APPROVED', at: ago(100), decidedAt: ago(99) }), old(4, { status: 'DECLINED', at: ago(50), decidedAt: ago(49) })], { result: 'found', request_id: reqId(3), at: ago(100) }],
      ['approved after this one was sent', [old(2, { status: 'APPROVED', at: ago(-1), decidedAt: ago(-2) })], NONE],
      ['another type', [request(ME, { n: 2, type: 'tax_number', status: 'APPROVED', at: ago(9), decidedAt: ago(8) })], NONE],
      ['another person', [bankReq(someone(40, {}).person, 2, { status: 'APPROVED', at: ago(9), decidedAt: ago(8) })], NONE],
      ['company B\'s person with the same id', [bankReq({ ...ME, tenant: B }, 2, { status: 'APPROVED', at: ago(9), decidedAt: ago(8) })], NONE],
      ['an item of company B under this person', [fromB], NONE],
    ];
    for (const [what, rows, want] of cases) expect.soft(year(rows), what).toEqual(want);
    const ten = old(2, { status: 'APPROVED', at: ago(10), decidedAt: ago(9) });
    const both = checksOf(read([ten]));
    expect.soft([both?.year, both?.recent], 'inside 30 days: in both, and recent is as before').toEqual([{ result: 'found', request_id: reqId(2), at: ago(10) }, { result: 'found', requests: [{ request_id: reqId(2), at: ago(10), status: 'approved' }] }]);
    const down = read([ten], { failTableQueriesAfter: 1 });
    expect.soft([down.status, checksOf(down)?.year, checksOf(down)?.recent?.result], `a failed read: not_checked, and the page still opens (${shown(down)})`).toEqual([200, { result: 'not_checked', request_id: null, at: null }, 'not_checked']);
    // Kept with the decision, and read back the same.
    const want = { result: 'found', request_id: reqId(2), at: ago(300) };
    for (const body of [{ decision: 'approve', version: 4 }, { decision: 'decline', reason: 'The letter is not clear.' }]) {
      const d = decide({ auth_time: String(T - 10) }, { body, rows: waiting([old(2, { status: 'APPROVED', at: ago(300), decidedAt: ago(299) })]) });
      expect.soft([d.status, reqAfter(d)?.['guard_results']?.year, checksOf(d)?.year], `${body.decision}: kept and answered (${shown(d)})`).toEqual([200, want, want]);
      const again = run({ route: 'hrOne', who: 'hrA' }, { rows: Object.values(d.tables).flat() as Row[] });
      expect.soft(checksOf(again)?.year, `${body.decision}: read back the same`).toEqual(want);
    }
  });

  base('AC-A6 A request decided before this card, kept without year, still opens with its other checks as they were, and no year is made up for it', async ({}, info) => {
    once(info);
    const keep = { v: 1, checked_at: '2026-12-11T09:00:00.000Z', same_account: { result: 'none', people: [], more: 0 }, status: { result: 'none', status: null }, recent: { result: 'none', requests: [] } };
    const rows = me([bankReq(ME, 1, { hash: H, status: 'APPROVED', at: CREATED, decidedAt: keep.checked_at, extra: { guard_results: keep } })], { hash: OLD });
    const r = run({ route: 'hrOne', who: 'hrA' }, { rows });
    expect(r.status, shown(r)).toBe(200);
    expect(checksOf(r)).toEqual({ same_account: keep.same_account, status: keep.status, recent: keep.recent, kept_at: keep.checked_at });
  });
});

// ================================================================ the pages
type Fixtures = {
  list: EmployeesFake | null; docs: DocumentsFake | null; rec: RecordFake | null; people: PeopleFake | null; req: RequestsFake | null;
  modules: ModulesFake | null; setup: SetUpFake | null; users: UsersFake | null; pause: PauseFake | null;
};
const hrTest = base.extend<Fixtures>({
  list: [async ({ context, baseURL }, use) => { if (ON_DEV) return use(null); const f = new EmployeesFake(new URL(baseURL!).origin); await f.install(context); await use(f); }, { auto: true }],
  docs: [async ({ context, baseURL }, use) => { if (ON_DEV) return use(null); const f = new DocumentsFake(new URL(baseURL!).origin); await f.install(context); await use(f); }, { auto: true }],
  rec: [async ({ context }, use) => { if (ON_DEV) return use(null); const f = new RecordFake(); await f.install(context); await use(f); }, { auto: true }],
  people: [async ({ context }, use) => { if (ON_DEV) return use(null); const f = new PeopleFake(); await f.install(context); await use(f); }, { auto: true }],
  req: [async ({ page, context }, use) => { if (ON_DEV) return use(null); const f = new RequestsFake(); await f.install(page, context); await use(f); }, { auto: true }],
  modules: [async ({ context, cognito }, use) => { if (ON_DEV) return use(null); const f = new ModulesFake((e) => cognito!.subOf(e)); await f.install(context); await use(f); }, { auto: true }],
  setup: [async ({ context, cognito, baseURL }, use) => { if (ON_DEV) return use(null); const f = new SetUpFake(new URL(baseURL!).origin, (e) => cognito!.subOf(e)); await f.install(context); await use(f); }, { auto: true }],
  users: [async ({ context, cognito, baseURL }, use) => { if (ON_DEV) return use(null); const f = new UsersFake(new URL(baseURL!).origin, (e) => cognito!.subOf(e)); await f.install(context); await use(f); }, { auto: true }],
  pause: [async ({ page, cognito }, use) => { if (ON_DEV) return use(null); const f = new PauseFake((e) => cognito!.subOf(e)); await f.install(page); await use(f); }, { auto: true }],
});
type MeFixtures = { mine: MyDetailsFake | null; reqs: MyRequestsFake | null; modules: ModulesFake | null };
const meTest = base.extend<MeFixtures>({
  mine: [async ({ context }, use) => { if (ON_DEV) return use(null); const f = new MyDetailsFake(); f.details = details(); await f.install(context); await use(f); }, { auto: true }],
  reqs: [async ({ page }, use) => { if (ON_DEV) return use(null); const f = new MyRequestsFake(); await f.install(page); await use(f); }, { auto: true }],
  modules: [async ({ context, cognito }, use) => { if (ON_DEV) return use(null); const f = new ModulesFake((e) => cognito!.subOf(e)); await f.install(context); await use(f); }, { auto: true }],
});
// A beforeEach at file level runs for every test of the file, AC-A12 too, whichever test object it is called on: so it leaves the dev test out by its tag.
base.beforeEach(({}, info) => base.skip(ON_DEV && !info.title.includes('@pepla-dev'), 'Runs in the no-backend run only: it needs the stand-ins. The one dev test is AC-A12.'));
base.use({ actionTimeout: 15_000 });

/** The password typed into the box (invented): the stand-in checks it once the person is signed in. */
const TYPED = 'Acacia-thorn-77-river';
const ACCOUNT = '1234569035';
const PDF = { name: 'Bank letter.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n% NH-558 test letter\n%%EOF\n') };
const SEND_FAILED = 'This could not be sent. Your changes are still here. Try again.'; // W-373.4, as today
const PAUSED = /paused/i;
const main = (page: Page) => page.locator('main');
const field = (page: Page, label: string) => main(page).getByLabel(label, { exact: true });
const sendBtn = (page: Page) => main(page).getByRole('button', { name: 'Send to HR', exact: true });
/** Everything the browser keeps for the app, as one text. */
const kept = (page: Page) => page.evaluate(() => JSON.stringify([Object.entries({ ...localStorage }).sort(), Object.entries({ ...sessionStorage }).sort(), document.cookie]));
const claimsOf = (auth: string) => JSON.parse(Buffer.from(auth.replace('Bearer ', '').split('.')[1]!, 'base64url').toString('utf8')) as Record<string, any>;
/** The text of the box's own error or of a message in it. */
const says = (d: Locator, text: string) => d.getByText(text, { exact: true }).first();
/** Every request the page makes from now on: address, headers and body, as one text each. */
function watch(page: Page): string[] {
  const seen: string[] = [];
  page.on('request', (r) => { seen.push(`${r.url()} ${JSON.stringify(r.headers())} ${r.postData() ?? ''}`); });
  page.on('framenavigated', (f) => { seen.push(f.url()); });
  return seen;
}
/** The one extra sign-in gave the token that was sent, its own refresh token alone was dropped, and the stored session did not move. */
async function expectOneCallToken(page: Page, cognito: CognitoFake, auth: string, who: { email: string }, session: string, first: number): Promise<void> {
  const made = cognito.issued.slice(first);
  expect(made.map((t) => t.by), 'one extra sign-in, by password').toEqual(['password']);
  const claims = claimsOf(auth);
  expect(claims['token_use'], 'an ID token').toBe('id');
  expect(claims['sub'], 'of the same person').toBe(cognito.subOf(who.email));
  expect(auth === `Bearer ${made[0]!.idToken}`, 'the ID token of the second sign-in').toBe(true);
  await expect.poll(() => cognito.callsTo('RevokeToken').length, 'the extra sign-in is dropped').toBe(1);
  expect(cognito.callsTo('RevokeToken')[0]!.body['Token'] === made[0]!.refreshToken, 'by its own refresh token').toBe(true);
  expect(cognito.callsTo('GlobalSignOut').length, 'never every session of the person').toBe(0);
  expect((await kept(page)) === session, 'the stored session is the same, byte for byte').toBe(true);
}

// ---------------------------------------------------------------- the employee
async function bankForm(page: Page, signIn: SignInPage, cognito: CognitoFake, modules: ModulesFake, employee: Login): Promise<void> {
  cognito.revocable = true;
  modules.assign(employee.email, 'A');
  await signIn.open();
  await signIn.signInAs(employee);
  await expect(page).toHaveURL(/\/start$/, { timeout: 20_000 });
  cognito.checkPasswordOf(employee.email, TYPED);
  await page.goto('/me/bank');
  await expect(page.getByRole('heading', { level: 1, name: 'Change your bank account', exact: true })).toBeVisible({ timeout: 15_000 });
  await field(page, 'Bank').fill('Capitec');
  await field(page, 'Account number').fill(ACCOUNT);
  await field(page, 'Account type').selectOption('Savings');
  await field(page, 'Bank letter or statement').setInputFiles(PDF);
  await expect(main(page).getByText(`${PDF.name} · uploaded`, { exact: true })).toBeVisible();
}
async function expectFilled(page: Page, where: string): Promise<void> {
  await expect(field(page, 'Bank'), `${where}: the bank is still there`).toHaveValue('Capitec');
  await expect(field(page, 'Account number'), `${where}: the account number`).toHaveValue(ACCOUNT);
  await expect(field(page, 'Account type'), `${where}: the type`).toHaveValue('Savings');
  await expect(main(page).getByText(`${PDF.name} · uploaded`, { exact: true }), `${where}: the letter`).toBeVisible();
  await expect(page, `${where}: still on the page`).toHaveURL(/\/me\/bank$/);
}

meTest('AC-A7 Employee: Send to HR opens the password box in the agreed words and sends nothing yet; with the right password the request goes once with the ID token of that second sign-in, which is dropped after the call; the stored session does not change, even during the call; the password is in no request, storage, address or page', async ({ page, signIn, cognito, modules, reqs, employee }) => {
  await bankForm(page, signIn, cognito!, modules!, employee);
  const session = await kept(page);
  const seen = watch(page);
  const first = cognito!.issued.length;
  await sendBtn(page).click();
  const d = askDialog(page, 'employee');
  await expect(d, 'the password box opens').toBeVisible();
  await expect(d.getByText(ASK.employee.line, { exact: true })).toBeVisible();
  await expect(d.getByText(/alert|email/i), 'no promise of an alert or an email yet').toHaveCount(0);
  await expect(passwordBox(d), 'empty').toHaveValue('');
  await expect(passwordBox(d), 'hidden as it is typed').toHaveAttribute('type', 'password');
  await page.waitForTimeout(300);
  expect([reqs!.of('create').length, cognito!.issued.length], 'nothing sent and nobody signed in yet').toEqual([0, first]);
  reqs!.holding.add('create');
  await passwordBox(d).fill(TYPED);
  await askButton(d, ASK.employee.action).click();
  await expect.poll(() => reqs!.of('create').length, 'the request goes').toBe(1);
  expect((await kept(page)) === session, 'the stored session is the same while the request is on its way').toBe(true);
  expect(cognito!.callsTo('RevokeToken').length, 'the extra sign-in is dropped after the call, not before').toBe(0);
  reqs!.holding.delete('create');
  reqs!.release();
  await expect(page, 'back on My details').toHaveURL(/\/me$/);
  expect(reqs!.of('create').length, 'sent once').toBe(1);
  await expectOneCallToken(page, cognito!, reqs!.of('create')[0]!.auth, employee, session, first);
  const again = cognito!.callsTo('InitiateAuth').at(-1)!.body['AuthParameters'] as Record<string, string>;
  expect([employee.email, cognito!.subOf(employee.email)], 'the second sign-in is for the person signed in').toContain(again['USERNAME']);
  expect(seen.some((s) => s.includes(TYPED) || s.includes(encodeURIComponent(TYPED))), 'the password is in no request and no address').toBe(false);
  expect(`${await kept(page)} ${await page.content()}`.includes(TYPED), 'nor in storage or the page').toBe(false);
  await page.reload();
  await expect(page, 'still signed in').toHaveURL(/\/me$/);
  await expect(main(page).getByText('Waiting for HR', { exact: true }).first()).toBeVisible();
});

meTest('AC-A9 Employee: no password, a wrong one, too many tries and no connection each say so in the box, send nothing, and keep the form and the session; Cancel sends nothing, also while the password is being checked; then the right password sends it', async ({ page, signIn, cognito, modules, reqs, employee }) => {
  meTest.setTimeout(120_000);
  await bankForm(page, signIn, cognito!, modules!, employee);
  const session = await kept(page);
  const d = askDialog(page, 'employee');
  await sendBtn(page).click();
  const calls = cognito!.signInCalls().length;
  await askButton(d, ASK.employee.action).click();
  await expect(says(d, ASK.empty), 'no password').toBeVisible();
  expect(cognito!.signInCalls().length, 'an empty box is not tried').toBe(calls);
  const tries: Array<[string, string, () => void, () => void]> = [
    ['a wrong password', ASK.wrong, () => undefined, () => undefined],
    ['locked after too many', ASK.tooMany, () => cognito!.rejectNextSignIn(COGNITO_ERRORS.lockedOut), () => undefined],
    ['too many requests', ASK.tooMany, () => cognito!.rejectNextSignIn(COGNITO_ERRORS.throttled), () => undefined],
    ['no connection', ASK.offline, () => { cognito!.offline = true; }, () => { cognito!.offline = false; }],
  ];
  for (const [what, words, start, end] of tries) {
    start();
    await passwordBox(d).fill('Not-the-password-1');
    await askButton(d, ASK.employee.action).click();
    await expect(says(d, words), `${what}: says so`).toBeVisible({ timeout: 20_000 });
    await expect(passwordBox(d), `${what}: the box is emptied`).toHaveValue('');
    end();
    await expectFilled(page, what);
    expect(reqs!.of('create').length, `${what}: nothing sent`).toBe(0);
    expect((await kept(page)) === session, `${what}: the session is untouched`).toBe(true);
  }
  // Cancel, then Cancel while the password is being checked.
  await passwordBox(d).fill(TYPED);
  await askButton(d, ASK.cancel).click();
  await expect(d, 'Cancel closes it').toBeHidden();
  await sendBtn(page).click();
  await expect(passwordBox(d), 'nothing is left in the box').toHaveValue('');
  await expect(says(d, ASK.offline), 'and no old line').toHaveCount(0);
  const go = cognito!.hold('InitiateAuth');
  await passwordBox(d).fill(TYPED);
  await askButton(d, ASK.employee.action).click();
  await askButton(d, ASK.cancel).click();
  go();
  await expect(d).toBeHidden();
  await page.waitForTimeout(1_000);
  expect(reqs!.of('create').length, 'cancelled while it was being checked: nothing sent').toBe(0);
  await expectFilled(page, 'after Cancel');
  await sendBtn(page).click();
  await passwordBox(d).fill(TYPED);
  await askButton(d, ASK.employee.action).click();
  await expect(page, 'the right password sends it').toHaveURL(/\/me$/);
  expect(reqs!.of('create').length).toBe(1);
});

meTest('AC-A9 Employee: PASSWORD_NEEDED after the password opens the box again with the form as it was, not as "Company paused", and the next try signs in again and sends; a 401 on the call, or a drop that fails, does not sign the person out', async ({ page, signIn, cognito, modules, reqs, employee }) => {
  await bankForm(page, signIn, cognito!, modules!, employee);
  const session = await kept(page);
  const d = askDialog(page, 'employee');
  const answer = async () => { await passwordBox(d).fill(TYPED); await askButton(d, ASK.employee.action).click(); };
  reqs!.next.create.push({ status: 403, body: NEEDED });
  await sendBtn(page).click();
  await answer();
  await expect.poll(() => reqs!.of('create').length).toBe(1);
  await expect(d, 'the box is open').toBeVisible();
  await expect(passwordBox(d), 'and empty').toHaveValue('');
  await expect(says(d, ASK.empty), 'and asks').toBeVisible();
  await expectFilled(page, 'PASSWORD_NEEDED');
  await expect(page.getByText(PAUSED), 'not read as a paused company').toHaveCount(0);
  await expect(page.getByText(SEND_FAILED, { exact: true }), 'nor as a failed send').toHaveCount(0);
  reqs!.next.create.push({ status: 401, body: { message: 'Unauthorized' } });
  await answer();
  await expect(main(page).getByText(SEND_FAILED, { exact: true }), 'a 401: the line for a failed send').toBeVisible();
  await expectFilled(page, 'a 401');
  expect((await kept(page)) === session, 'still signed in').toBe(true);
  cognito!.failNext('RevokeToken', { type: 'UnsupportedOperationException', message: 'Revocation is not enabled' });
  await sendBtn(page).click();
  await answer();
  await expect(page, 'sent, though the drop failed').toHaveURL(/\/me$/);
  const sent = reqs!.of('create').map((c) => c.auth);
  expect([sent.length, new Set(sent).size], 'each try has its own token').toEqual([3, 3]);
  expect((await kept(page)) === session, 'and the session is the same').toBe(true);
});

meTest('AC-A10 A sign-in that comes back as another person is not used: nothing is sent, the person is told, and the stored session stays theirs', async ({ page, signIn, cognito, modules, reqs, employee }) => {
  await bankForm(page, signIn, cognito!, modules!, employee);
  const session = await kept(page);
  const d = askDialog(page, 'employee');
  await sendBtn(page).click();
  cognito!.answerNextSignInAs(FAKE.hr.email);
  const first = cognito!.issued.length;
  await passwordBox(d).fill(TYPED);
  await askButton(d, ASK.employee.action).click();
  await expect.poll(() => cognito!.issued.slice(first).map((t) => t.sub), 'the other person\'s tokens came back').toEqual([cognito!.subOf(FAKE.hr.email)]);
  await expect(d.locator('[role="alert"], [aria-live], .pp-field__error').filter({ hasText: /\w/ }).first(), 'the person is told').toBeVisible();
  await page.waitForTimeout(500);
  expect(reqs!.of('create').length, 'nothing sent').toBe(0);
  expect((await kept(page)) === session, 'the stored session is the same').toBe(true);
  await expectFilled(page, 'another person');
});

// ---------------------------------------------------------------- HR and the owner
const PID = 'p-thandi';
const REQ = rid(1);
type Staff = FakeAccount & { lands: RegExp; company: Company };
const HR: Staff = { ...FAKE.hr, lands: /\/hr$/, company: 'A' };
const OWNER: Staff = { email: 'nomsa.dlamini@kestrel-freight.co.za', givenName: 'Nomsa', familyName: 'Dlamini', groups: ['admin'], lands: /\/admin\/ask-batsi$/, company: 'A' };
const FRAMES = [
  { frame: 'HR page', who: HR, path: (r: string) => `/hr/people/${PID}/requests/${r}` },
  { frame: 'admin page', who: OWNER, path: (r: string) => `/admin/requests/${PID}/${r}` },
];
type S = { page: Page; signIn: SignInPage; cognito: CognitoFake | null; modules: ModulesFake | null; setup: SetUpFake | null; users: UsersFake | null; pause: PauseFake | null; req: RequestsFake | null };
type Year = { result: 'found' | 'none' | 'not_checked'; request_id: string | null; at: string | null };
type Recent = Array<{ request_id: string; at: string; status: 'approved' | 'declined' | 'cancelled' }>;
const YEAR_NONE: Year = { result: 'none', request_id: null, at: null };
const checks = (o: { year?: Year; recent?: Recent | 'not_checked'; kept_at?: string } = {}) => ({
  same_account: { result: 'none', people: [], more: 0 }, status: { result: 'none', status: null },
  recent: o.recent === 'not_checked' ? { result: 'not_checked', requests: [] } : { result: o.recent?.length ? 'found' : 'none', requests: o.recent ?? [] },
  ...(o.year ? { year: o.year } : {}), kept_at: o.kept_at ?? null,
});
function bank(c: unknown, over: Partial<OneAnswer['request']> = {}): OneAnswer {
  const a = hrRequest({ request: { request_id: REQ, request_type: 'bank_account', ...over } });
  (a.request as any).checks = c;
  return a;
}
async function staff(s: S, who: Staff, answers: OneAnswer[]): Promise<void> {
  s.cognito!.revocable = true;
  for (const c of ['A', 'B'] as const) { s.pause!.answers[c].paused = false; s.modules!.answers[c] = ['onboarding']; }
  s.users!.hasRecruitment = () => false;
  markTokens(s.cognito!, (email) => s.pause!.pausedFor(email));
  for (const a of answers) s.req!.put('A', a, PID);
  if (s.cognito!.subOf(who.email) === undefined) s.cognito!.addAccount(who);
  for (const f of [s.pause, s.modules, s.setup, s.users]) f!.assign(who.email, who.company);
  s.req!.emails.set(who.email.toLowerCase(), who.company);
  await s.signIn.open();
  await s.signIn.signInAs({ email: who.email, password: PASSWORD });
  await expect(s.page).toHaveURL(who.lands, { timeout: 20_000 });
  s.cognito!.checkPasswordOf(who.email, TYPED);
}
const card = (page: Page) => main(page).locator('pp-request-card').first();
const btn = (page: Page, name: string) => card(page).getByRole('button', { name, exact: true });
async function openRequest(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await expect(card(page)).toBeVisible({ timeout: 15_000 });
}

for (const f of FRAMES) {
  hrTest(`AC-A8 ${f.frame}: Approve on a bank change asks for the password in the agreed words, naming the person and the last four; Cancel sends nothing and Approve works again; the approval goes once with the ID token of the second sign-in, the session unchanged and the password nowhere`, async ({ page, signIn, cognito, modules, setup, users, pause, req }) => {
    await staff({ page, signIn, cognito, modules, setup, users, pause, req }, f.who, [bank(checks({ year: YEAR_NONE }))]);
    await openRequest(page, f.path(REQ));
    const session = await kept(page);
    const seen = watch(page);
    const first = cognito!.issued.length;
    const d = askDialog(page, 'hr');
    await btn(page, 'Approve').click();
    await expect(d, 'the password box opens').toBeVisible();
    await expect(d.getByText(ASK.hr.line('Thandi Mokoena', '9035'), { exact: true })).toBeVisible();
    await expect(d.getByText(/alert|email/i), 'no promise of an alert or an email yet').toHaveCount(0);
    await askButton(d, ASK.cancel).click();
    await expect(d).toBeHidden();
    expect([req!.of('decide').length, cognito!.issued.length], 'Cancel: nothing decided, nobody signed in').toEqual([0, first]);
    await expect(btn(page, 'Decline'), 'the card works again').toBeEnabled();
    await btn(page, 'Approve').click();
    await passwordBox(d).fill(TYPED);
    await askButton(d, ASK.hr.action).click();
    await expect(card(page)).toContainText('Approved');
    await expect(d, 'the box is gone').toBeHidden();
    expect(req!.of('decide').map((c) => c.body), 'decided once, as today').toEqual([{ decision: 'approve', version: 4 }]);
    await expectOneCallToken(page, cognito!, req!.of('decide')[0]!.auth, f.who, session, first);
    expect(seen.some((s) => s.includes(TYPED) || s.includes(encodeURIComponent(TYPED))), 'the password is in no request and no address').toBe(false);
    expect(`${await kept(page)} ${await page.content()}`.includes(TYPED), 'nor in storage or the page').toBe(false);
  });
}

hrTest('AC-A8 HR: declining a bank change, and approving another type of change, ask for no password and sign nobody in again', async ({ page, signIn, cognito, modules, setup, users, pause, req }) => {
  const tax = hrRequest({ request: { request_id: rid(2), request_type: 'tax_number' } });
  await staff({ page, signIn, cognito, modules, setup, users, pause, req }, HR, [bank(checks({ year: YEAR_NONE })), tax]);
  const first = cognito!.issued.length;
  await openRequest(page, FRAMES[0]!.path(REQ));
  await card(page).getByLabel('Reason, if you decline').fill('The letter is not clear.');
  await btn(page, 'Decline').click();
  await expect(card(page)).toContainText('Declined');
  await openRequest(page, FRAMES[0]!.path(rid(2)));
  await btn(page, 'Approve').click();
  await expect(card(page)).toContainText('Approved');
  expect([req!.of('decide').map((c) => c.body.decision), cognito!.issued.length], 'two decisions, no extra sign-in').toEqual([['decline', 'approve'], first]);
});

hrTest('AC-A9 HR: a wrong password says so and decides nothing; PASSWORD_NEEDED after the password opens the box again, not as "Company paused"; a 401 does not sign them out; then it is approved', async ({ page, signIn, cognito, modules, setup, users, pause, req }) => {
  await staff({ page, signIn, cognito, modules, setup, users, pause, req }, HR, [bank(checks({ year: YEAR_NONE }))]);
  await openRequest(page, FRAMES[0]!.path(REQ));
  await card(page).getByLabel('Reason, if you decline').fill('Half a thought');
  const session = await kept(page);
  const d = askDialog(page, 'hr');
  const answer = async (p: string) => { await passwordBox(d).fill(p); await askButton(d, ASK.hr.action).click(); };
  await btn(page, 'Approve').click();
  await answer('Not-the-password-1');
  await expect(says(d, ASK.wrong)).toBeVisible();
  await expect(passwordBox(d), 'the box is emptied').toHaveValue('');
  expect(req!.of('decide').length, 'nothing decided').toBe(0);
  req!.decideAnswers = [{ status: 403, body: NEEDED }, { status: 401, body: { message: 'Unauthorized' } }];
  await answer(TYPED);
  await expect.poll(() => req!.of('decide').length).toBe(1);
  await expect(says(d, ASK.empty), 'PASSWORD_NEEDED: the box asks again').toBeVisible();
  await expect(passwordBox(d)).toHaveValue('');
  await expect(page.getByText(PAUSED), 'not read as a paused company').toHaveCount(0);
  await answer(TYPED);
  await expect.poll(() => req!.of('decide').length).toBe(2);
  await page.waitForTimeout(500);
  await expect(card(page).getByLabel('Reason, if you decline'), 'what was typed is still there').toHaveValue('Half a thought');
  await expect(page, 'still on the page').toHaveURL(new RegExp(`${REQ}$`));
  expect((await kept(page)) === session, 'still signed in').toBe(true);
  await openRequest(page, FRAMES[0]!.path(REQ));
  await btn(page, 'Approve').click();
  await answer(TYPED);
  await expect(card(page)).toContainText('Approved');
});

hrTest('AC-A9 HR: too many tries and no connection each say so and decide nothing; Cancel, or leaving the page, while the password is being checked approves nothing', async ({ page, signIn, cognito, modules, setup, users, pause, req }) => {
  await staff({ page, signIn, cognito, modules, setup, users, pause, req }, HR, [bank(checks({ year: YEAR_NONE }))]);
  await openRequest(page, FRAMES[0]!.path(REQ));
  const session = await kept(page);
  const d = askDialog(page, 'hr');
  const answer = async (p: string) => { await passwordBox(d).fill(p); await askButton(d, ASK.hr.action).click(); };
  await btn(page, 'Approve').click();
  cognito!.rejectNextSignIn(COGNITO_ERRORS.lockedOut);
  await answer('Not-the-password-1');
  await expect(says(d, ASK.tooMany), 'too many tries').toBeVisible({ timeout: 20_000 });
  await expect(passwordBox(d), 'the box is emptied').toHaveValue('');
  cognito!.offline = true;
  await answer(TYPED);
  await expect(says(d, ASK.offline), 'no connection').toBeVisible({ timeout: 20_000 });
  await expect(passwordBox(d), 'the box is emptied').toHaveValue('');
  cognito!.offline = false;
  // Cancel while the password is being checked.
  let first = cognito!.issued.length;
  let go = cognito!.hold('InitiateAuth');
  await answer(TYPED);
  await askButton(d, ASK.cancel).click();
  await expect(d).toBeHidden();
  go();
  await expect.poll(() => cognito!.issued.length, 'the check itself finishes').toBe(first + 1);
  await page.waitForTimeout(1_000);
  expect(req!.of('decide').length, 'cancelled while it was being checked: nothing decided').toBe(0);
  await expect(btn(page, 'Decline'), 'the card works again').toBeEnabled();
  // Leaving the page while the password is being checked (a link of the app, so the app stays loaded).
  await btn(page, 'Approve').click();
  first = cognito!.issued.length;
  go = cognito!.hold('InitiateAuth');
  await answer(TYPED);
  await main(page).locator('a[href="/hr/people"]').first().evaluate((a: HTMLElement) => a.click());
  await expect(page).not.toHaveURL(new RegExp(`${REQ}$`));
  go();
  await expect.poll(() => cognito!.issued.length, 'the check itself finishes').toBe(first + 1);
  await page.waitForTimeout(1_000);
  expect(req!.of('decide').length, 'left while it was being checked: nothing decided').toBe(0);
  expect((await kept(page)) === session, 'the stored session is the same').toBe(true);
});

const line = (day: string, word: string) => `Another bank change was asked for on ${day}: ${word}.`; // W-374.4
const NO_WARNINGS = 'No warnings from the bank checks.'; // W-374.0
const AT = (day: string) => `${day}T10:00:00.000Z`;
hrTest('AC-A6 AC-A11 HR: a change approved in the last 12 months has its line, once, also when it is one of the recent three or behind three newer ones; "No warnings from the bank checks." needs that check to be clear; an older answer without it reads as today', async ({ page, signIn, cognito, modules, setup, users, pause, req }) => {
  hrTest.setTimeout(120_000);
  const spring = { result: 'found' as const, request_id: rid(50), at: AT('2026-03-04') };
  const three: Recent = [{ request_id: rid(41), at: AT('2026-12-08'), status: 'declined' }, { request_id: rid(42), at: AT('2026-12-05'), status: 'cancelled' }, { request_id: rid(43), at: AT('2026-12-02'), status: 'declined' }];
  const threeLines = [line('8 Dec 2026', 'Declined'), line('5 Dec 2026', 'Cancelled'), line('2 Dec 2026', 'Declined')];
  const cases: Array<[string, unknown, string[]]> = [
    ['approved months ago', checks({ year: spring }), [line('4 Mar 2026', 'Approved')]],
    ['also one of the recent ones', checks({ year: { result: 'found', request_id: rid(44), at: AT('2026-12-03') }, recent: [{ request_id: rid(44), at: AT('2026-12-03'), status: 'approved' }] }), [line('3 Dec 2026', 'Approved')]],
    ['the oldest of four in 30 days', checks({ year: { result: 'found', request_id: rid(45), at: AT('2026-11-24') }, recent: three }), [...threeLines, line('24 Nov 2026', 'Approved')]],
    ['no other change', checks({ year: YEAR_NONE }), [NO_WARNINGS]],
    ['that check could not be made', checks({ year: { result: 'not_checked', request_id: null, at: null }, recent: 'not_checked' }), ['We could not check for other bank changes in the last 30 days.']],
    ['kept with a decision', checks({ year: spring, kept_at: AT('2026-12-11') }), [line('4 Mar 2026', 'Approved')]],
    ['decided before this card: no year', checks({ kept_at: AT('2026-12-11') }), [NO_WARNINGS]],
    ['decided before this card, with a recent one', checks({ kept_at: AT('2026-12-11'), recent: three.slice(0, 1) }), threeLines.slice(0, 1)],
  ];
  const s: S = { page, signIn, cognito, modules, setup, users, pause, req };
  const over = (c: any) => (c.kept_at ? { status: 'approved' as const, decided_at: c.kept_at, decided_by_name: 'Jane Smith' } : {});
  await staff(s, HR, [bank(cases[0]![1])]);
  for (const [what, c, want] of cases) {
    req!.put('A', bank(c, over(c)), PID, false);
    await openRequest(page, FRAMES[0]!.path(REQ));
    const lines = card(page).locator('.pp-request-card__checks pp-inline-message');
    await expect(lines, `${what}: the number of lines`).toHaveCount(want.length);
    const got = (await lines.allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim());
    expect([...got].sort(), what).toEqual([...want].sort());
  }
});

// ---------------------------------------------------------------- seen and reached
/** All of it is inside the window and nothing covers or cuts it. */
async function inView(page: Page, items: Array<[string, Locator]>): Promise<void> {
  const v = page.viewportSize()!;
  for (const [what, l] of items) {
    await expect(l, `${what}: visible`).toBeVisible();
    const b = (await l.boundingBox())!;
    expect(b.x >= 0 && b.y >= 0 && b.x + b.width <= v.width + 1 && b.y + b.height <= v.height + 1, `${what}: inside the window`).toBe(true);
    expect(await l.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return [[r.left + r.width / 2, r.top + r.height / 2], [r.left + 3, r.top + r.height / 2], [r.right - 3, r.top + r.height / 2]].every(([x, y]) => {
        const t = document.elementFromPoint(x!, y!);
        return !!t && (t === el || el.contains(t) || t.contains(el) || !!el.parentElement?.contains(t));
      });
    }), `${what}: not covered or cut off`).toBe(true);
  }
}
/** Tab from the password box reaches both buttons; the box itself has the keyboard, or one Tab round gives it. */
async function byKeyboard(page: Page, d: Locator, names: string[]): Promise<void> {
  const reached = new Set<string>();
  for (let i = 0; i < 10; i++) {
    await page.keyboard.press('Tab');
    reached.add(await d.evaluate((el) => { const a = document.activeElement as HTMLElement | null; return a && el.contains(a) ? (a instanceof HTMLInputElement ? 'the password box' : (a.innerText || a.getAttribute('aria-label') || '').trim()) : 'outside'; }));
  }
  for (const n of ['the password box', ...names]) expect([...reached], `Tab reaches ${n}`).toContain(n);
}
async function usable(page: Page, who: 'employee' | 'hr', words: string): Promise<void> {
  const d = askDialog(page, who);
  await expect(d).toBeVisible();
  await askButton(d, ASK[who].action).click();
  await expect(says(d, ASK.empty)).toBeVisible();
  await expect(passwordBox(d), 'the error belongs to the box').toHaveAccessibleDescription(new RegExp(ASK.empty));
  await page.waitForTimeout(400); // the dialog has finished opening
  const items: Array<[string, Locator]> = [['the heading', d.getByRole('heading', { name: ASK[who].heading, exact: true })], ['the line', d.getByText(words, { exact: true })], ['the password box', passwordBox(d)], ['the error', says(d, ASK.empty)], ['Cancel', askButton(d, ASK.cancel)], [ASK[who].action, askButton(d, ASK[who].action)]];
  await inView(page, items);
  await byKeyboard(page, d, [ASK.cancel, ASK[who].action]);
  const axe = await new AxeBuilder({ page }).include('[role="dialog"]').withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(axe.violations.map((v) => v.id), 'no accessibility fault in the box').toEqual([]);
}
meTest('AC-A13 Employee: the password box, its error and both buttons can be seen whole and reached by keyboard, at 1280 and 390', async ({ page, signIn, cognito, modules, employee }) => {
  await bankForm(page, signIn, cognito!, modules!, employee);
  await sendBtn(page).click();
  await usable(page, 'employee', ASK.employee.line);
});
hrTest('AC-A13 HR: the password box, its error and both buttons can be seen whole and reached by keyboard, at 1280 and 390', async ({ page, signIn, cognito, modules, setup, users, pause, req }) => {
  await staff({ page, signIn, cognito, modules, setup, users, pause, req }, HR, [bank(checks({ year: YEAR_NONE }))]);
  await openRequest(page, FRAMES[0]!.path(REQ));
  await btn(page, 'Approve').click();
  await usable(page, 'hr', ASK.hr.line('Thandi Mokoena', '9035'));
});

// ================================================================ the one dev test
base('AC-A12 @pepla-dev Renewing a sign-in on our own sign-in service makes a new token (iat moves) and leaves the time the password was typed (auth_time) where it was; no request is sent and nobody is emailed', async ({ page, signIn, employee }, info) => {
  base.skip(!ON_DEV, 'Runs on pepla-dev only: it is about the real sign-in service.');
  base.skip(info.project.name !== 'desktop-1280', 'Runs once per dev run.');
  let first: { IdToken?: string; RefreshToken?: string } = {};
  let clientId = '';
  let address = '';
  page.on('response', async (r) => {
    if (!/^https:\/\/cognito-idp\.[a-z0-9-]+\.amazonaws\.com/.test(r.url()) || r.request().method() !== 'POST') return;
    const b = (await r.json().catch(() => ({}))) as { AuthenticationResult?: typeof first };
    if (!b.AuthenticationResult?.RefreshToken) return;
    first = b.AuthenticationResult; address = r.url();
    clientId = String((JSON.parse(r.request().postData() ?? '{}') as { ClientId?: string }).ClientId ?? '');
  });
  await signIn.open();
  await signIn.signInAs(employee);
  await expect.poll(() => !!first.RefreshToken, { message: 'the employee test login signs in', timeout: 30_000 }).toBe(true);
  // Only the two times leave the tokens: a token is never in a message of this test.
  const times = (t: string) => { const c = claimsOf(t); return { auth_time: Number(c['auth_time']), iat: Number(c['iat']) }; };
  const a = times(first.IdToken!);
  expect(Number.isInteger(a.auth_time) && a.auth_time > 0, 'the ID token says when the password was typed').toBe(true);
  await page.waitForTimeout(3_000);
  const r = await page.request.post(address, {
    headers: { 'content-type': 'application/x-amz-json-1.1', 'x-amz-target': 'AWSCognitoIdentityProviderService.InitiateAuth' },
    data: JSON.stringify({ AuthFlow: 'REFRESH_TOKEN_AUTH', ClientId: clientId, AuthParameters: { REFRESH_TOKEN: first.RefreshToken } }),
  });
  expect(r.status(), 'the sign-in is renewed').toBe(200);
  const b = times(((await r.json()) as { AuthenticationResult: { IdToken: string } }).AuthenticationResult.IdToken);
  expect(b.iat, 'a new token').toBeGreaterThan(a.iat);
  expect(b.auth_time, 'the time the password was typed has not moved').toBe(a.auth_time);
});
