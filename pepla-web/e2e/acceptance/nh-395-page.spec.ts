import type { Locator, Page } from '@playwright/test';
import type { CognitoFake, FakeAccount } from './support/cognito-fake';
import { DocumentsFake } from './support/documents-fake';
import { EmployeesFake } from './support/employees-fake';
import { FAKE, ON_DEV, expect, test as base, type Login, type SignInPage } from './support/fixtures';
import { ModulesFake } from './support/mod-02/modules-fake';
import { PeopleFake } from './support/nh-369/people-fake';
import { RecordFake, answer } from './support/nh-370/record-fake';
import { EditFake } from './support/nh-371-page/edit-fake';
import { MyDetailsFake } from './support/nh-372/me-fake';
import { RequestsFake, request } from './support/nh-373-hr/requests-fake';
import { DetailsFake, type Card as DetailsCard } from './support/nh-391-page/details-fake';
import { ColourFake, type Card as ColourCard } from './support/nh-392/colour-fake';
import { AdminSwitchFake } from './support/chat-03/admin-fake';
import { ChatsFake, chat } from './support/chat-14/chats-fake';
import { InviteFake, newToken, type Invite } from './support/onb-17/invite-fake';
import { GuestFake, type GuestAnswer } from './support/rec-ui-03/guest-fake';
import { VERSION } from './support/onb-05/notice';
import { forgetSignIn } from './support/sign-in-again';
import { PAUSED_BODY, PauseFake, Traffic, W, inReach, markTokens, markedToken, off, refreshes } from './support/nh-395-page/world';

/**
 * NH-395 (MT-09) step B, lock nh-395-page: the screens of a paused company. Spec: onboarding-cards/specs/NH-395.md, step B,
 * AC-B1 to AC-B9; words W-395.1 to W-395.4 (section 7, rule 7a); decisions D-395.1 (the paused mark), D-395.3 (outsider links),
 * D-395.6 (look and export stay), D-395.10 (Ask Batsi hidden, chats kept). Card notes: cards/nh-395-page.md.
 *
 * Every test opens the app at 1280 and 390 (AC-B8 at 390 only) against stand-ins: "my company" (support/nh-395-page/world.ts,
 * paused or not), the Cognito stand-in with the paused mark in the tokens it issues (step A's claim, company_paused "true"), and
 * the earlier cards' stand-ins for each page (People NH-369, record NH-370/371, requests NH-373, My details NH-372, start ONB-05/06,
 * Company NH-391, Logo and colour NH-392, Ask Batsi switch CHAT-03, chats CHAT-14, set password ONB-17, guest feedback REC-UI-03).
 * No dev test (spec: step A's AC-A13 proves the real server; these are screens). Company names are test data and never Sunbird
 * Bakery (NH-411). Nothing here calls AWS, Bedrock or any paid AI.
 */
type Fixtures = {
  pause: PauseFake | null; traffic: Traffic; list: EmployeesFake | null; docs: DocumentsFake | null; people: PeopleFake | null; rec: RecordFake | null;
  edit: EditFake | null; req: RequestsFake | null; modules: ModulesFake | null; mine: MyDetailsFake | null;
};
const test = base.extend<Fixtures>({
  list: [async ({ context, baseURL }, use) => { if (ON_DEV) return use(null); const f = new EmployeesFake(new URL(baseURL!).origin); await f.install(context); await use(f); }, { auto: true }],
  docs: [async ({ context, baseURL }, use) => { if (ON_DEV) return use(null); const f = new DocumentsFake(new URL(baseURL!).origin); await f.install(context); await use(f); }, { auto: true }],
  rec: [async ({ context }, use) => { if (ON_DEV) return use(null); const f = new RecordFake(); await f.install(context); await use(f); }, { auto: true }],
  people: [async ({ context }, use) => { if (ON_DEV) return use(null); const f = new PeopleFake(); await f.install(context); await use(f); }, { auto: true }],
  edit: [async ({ context, rec, people }, use) => { if (ON_DEV || !rec || !people) return use(null); const f = new EditFake(rec); await f.install(context); await use(f); }, { auto: true }],
  req: [async ({ page, context }, use) => { if (ON_DEV) return use(null); const f = new RequestsFake(); await f.install(page, context); await use(f); }, { auto: true }],
  modules: [async ({ context, cognito }, use) => { if (ON_DEV) return use(null); const f = new ModulesFake((e) => cognito!.subOf(e)); await f.install(context); await use(f); }, { auto: true }],
  mine: [async ({ context }, use) => { if (ON_DEV) return use(null); const f = new MyDetailsFake(); await f.install(context); await use(f); }, { auto: true }],
  // On the page: answers "my company" before every context route (the fixtures' default name, NH-392's colour stand-in).
  pause: [async ({ page, cognito }, use) => { if (ON_DEV) return use(null); const f = new PauseFake((e) => cognito!.subOf(e)); await f.install(page); await use(f); }, { auto: true }],
  traffic: [async ({ context }, use) => { const t = new Traffic(); t.track(context); await use(t); }, { auto: true }],
});
test.beforeEach(() => test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the stand-ins (no dev test in step B).'));
test.use({ actionTimeout: 15_000 });

// ---------------------------------------------------------------- the people (test data, cards/nh-395-page.md T-1)
const PASSWORD = 'winter-protea-2026';
const KESTREL = 'kestrel-freight.co.za';
type Who = FakeAccount & { lands: RegExp };
const P = {
  hr: { ...FAKE.hr, lands: /\/hr$/ } as Who,
  recruiter: { email: `sipho.zulu@${KESTREL}`, givenName: 'Sipho', familyName: 'Zulu', groups: ['hr_staff', 'perm-recruitment'], lands: /\/hr$/ } as Who,
  hrB: { email: 'lindiwe.zulu@umoya-water.co.za', givenName: 'Lindiwe', familyName: 'Zulu', groups: ['hr_staff'], lands: /\/hr$/ } as Who,
  admin: { email: `nomsa.dlamini@${KESTREL}`, givenName: 'Nomsa', familyName: 'Dlamini', groups: ['admin'], lands: /\/admin\/ask-batsi$/ } as Who,
  adminHr: { email: `thandi.dube@${KESTREL}`, givenName: 'Thandi', familyName: 'Dube', groups: ['admin', 'hr_staff'], lands: /\/hr$/ } as Who,
  employee: { ...FAKE.employee, lands: /\/start$/ } as Who,
  managerEmployee: { email: `bongani.mthembu@${KESTREL}`, givenName: 'Bongani', familyName: 'Mthembu', groups: ['employee', 'manager'], lands: /\/start$/ } as Who,
};
const login = (w: Who): Login => ({ email: w.email, password: PASSWORD, givenName: w.givenName });
/** Company A's modules when it is not paused (the module list is untouched by a pause, D-395.4). */
const A_MODULES = ['onboarding', 'recruitment', 'ask_batsi'];

type S = { page: Page; signIn: SignInPage; cognito: CognitoFake | null; pause: PauseFake | null; modules: ModulesFake | null };

/** Pauses or lifts company A everywhere the app can see it: "my company", the modules read (a paused company has none, step A fact 1). */
function setPaused(s: S, paused: boolean): void {
  s.pause!.answers.A.paused = paused;
  s.modules!.answers.A = paused ? [] : [...A_MODULES];
}
/** The tokens agree with the company: each carries the mark while its person's company is paused at the moment it is issued. */
function tokensFollowCompany(s: S) {
  return markTokens(s.cognito!, (email) => s.pause!.pausedFor(email));
}
async function enter(s: S, who: Who, company: 'A' | 'B' = 'A'): Promise<void> {
  if (s.cognito!.subOf(who.email) === undefined) s.cognito!.addAccount(who);
  s.pause!.assign(who.email, company);
  s.modules!.assign(who.email, company);
  await s.signIn.open();
  await s.signIn.signInAs(login(who));
  await expect(s.page).toHaveURL(who.lands, { timeout: 20_000 });
}
async function leave(s: S): Promise<void> {
  await forgetSignIn(s.page);
}
/** A page of the app, drawn (a heading in its main part has words) and quiet. */
async function visit(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await expect(page.locator('main').getByRole('heading').first()).not.toHaveText('', { timeout: 15_000 });
  await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => undefined);
  await page.waitForTimeout(300);
}

const main = (page: Page) => page.locator('main');
const isPhone = (page: Page) => (page.viewportSize()?.width ?? 1280) < 768;
/** The staff notice: a pp-banner holding W-395.1. */
const staffBanner = (page: Page) => page.locator('pp-banner').filter({ hasText: W.staff });
/** The employee notice: a warning pp-inline-message holding W-395.2. */
const employeeNotice = (page: Page) => main(page).locator('pp-inline-message.pp-inline-message--warning').filter({ hasText: W.employee });
const anyText = (page: Page, text: string) => page.getByText(text, { exact: false });
const linkOrButton = (scope: Locator, name: string) => scope.getByRole('link', { name, exact: true }).or(scope.getByRole('button', { name, exact: true }));
/** Every write control AC-B3 switches off, found the same way in AC-B3 (off) and AC-B7 (on), so a wrong name fails AC-B7. */
const C = {
  addNew: (page: Page) => linkOrButton(main(page), 'Add new employee'), // HR Today (it opens the same registration as Add a person)
  addPerson: (page: Page) => linkOrButton(main(page), 'Add a person'),
  edits: (page: Page) => main(page).getByRole('button', { name: /^Edit\b/ }),
  changeJob: (page: Page) => main(page).getByRole('button', { name: 'Change job', exact: true }),
  approve: (page: Page) => main(page).locator('pp-request-card').getByRole('button', { name: 'Approve', exact: true }),
  decline: (page: Page) => main(page).locator('pp-request-card').getByRole('button', { name: 'Decline', exact: true }),
  accept: (page: Page) => main(page).getByRole('button', { name: 'Accept and continue', exact: true }),
  choose: (page: Page) => main(page).locator('input[type="file"]'), // the file field behind 'Take a photo or choose a file'
  askChange: (page: Page) => linkOrButton(main(page), 'Ask for a change'),
  editCompany: (page: Page) => main(page).getByRole('button', { name: 'Edit company details', exact: true }),
  saveColour: (page: Page) => main(page).getByRole('button', { name: 'Save accent colour', exact: true }),
  resetColour: (page: Page) => main(page).getByRole('button', { name: 'Use the standard colour', exact: true }),
  toggle: (page: Page) => page.getByRole('switch', { name: /^Use Ask Batsi/ }),
  saveSwitch: (page: Page) => main(page).getByRole('button', { name: 'Save changes', exact: true }),
  exportPeople: (page: Page) => main(page).getByRole('button', { name: 'Export', exact: true }),
  shows: (page: Page) => main(page).getByRole('button', { name: /^Show\b/ }),
};

async function expectStaffNotice(page: Page, where: string): Promise<void> {
  await expect(staffBanner(page), `${where}: one staff notice`).toHaveCount(1);
  await expect(staffBanner(page), `${where}: exactly W-395.1`).toHaveText(W.staff, { useInnerText: true });
  await expect(staffBanner(page), `${where}: shown`).toBeVisible();
  // At the top of the frame: inside the app frame, above the page's own content.
  expect(await staffBanner(page).evaluate((n) => !!n.closest('pp-app-shell')), `${where}: inside the app frame`).toBe(true);
  const b = (await staffBanner(page).boundingBox())!;
  const m = (await main(page).boundingBox())!;
  expect(b.y, `${where}: above the page's content`).toBeLessThanOrEqual(m.y + 1);
  await inReach(page, staffBanner(page), `${where}: the staff notice`);
  await expect(anyText(page, W.employee), `${where}: not the employee notice`).toHaveCount(0);
}
async function expectNoNotice(page: Page, where: string): Promise<void> {
  await page.waitForTimeout(300);
  await expect(anyText(page, W.staff), `${where}: no staff notice`).toHaveCount(0);
  await expect(anyText(page, W.employee), `${where}: no employee notice`).toHaveCount(0);
}

// ---------------------------------------------------------------- the world of the record and request pages
const PID = 'p-lerato';
const REQ = 'req_0b9a4f3e-6c1d-4e2a-9f7b-2d5c8e1a7b40';
const HELD = { id_number: { held: true, last4: '2088' }, tax_number: { held: true, last4: '7890' }, bank_account: { held: true, last4: '4417' }, salary: { held: true, currency: 'ZAR' } };
const SECRETS = { id_number: '9407145012088', tax_number: '1234567890', bank_account: { bank: 'FNB', branch: '250655', type: 'Cheque', account_number: '62001234417' } };
function records(rec: RecordFake, req: RequestsFake, people: PeopleFake): void {
  const a = answer({ person: { person_id: PID, first_name: 'Lerato', last_name: 'Khumalo', preferred_name: null, status: 'ACTIVE' } as any, hidden: HELD });
  rec.records.set(PID, a);
  rec.secrets.set(PID, SECRETS as any);
  people.people = [{ person_id: PID, first_name: 'Lerato', last_name: 'Khumalo', status: 'ACTIVE', job_title: 'Dispatch clerk', department: 'Operations', manager_name: null, start_date: '2025-03-01' } as any];
  const r = request({ request: { request_id: REQ } as any });
  req.put('A', r, PID);
  req.asked.set(`${PID}/${REQ}`, { bank: 'Capitec', branch: '470010', type: 'Savings', account_number: '1234569035' });
}
const RECORD = `/hr/people/${PID}?tab=personal`;
const RECORD_JOB = `/hr/people/${PID}?tab=job`;
const REQUEST = `/hr/people/${PID}/requests/${REQ}`;

// ---------------------------------------------------------------- the admin pages' stand-ins (installed per test: they share routes)
const CARD = (name: string): DetailsCard => ({ details: { name, country: 'ZA', registration_number: null, address: '12 Dock Road, Cape Town, 8001', size: 'SMALL' }, version: 2, history: [] });
async function companyPage(s: S & { context: any }): Promise<DetailsFake> {
  const f = new DetailsFake((e) => s.cognito!.subOf(e), { A: CARD('Kestrel Freight (Pty) Ltd'), B: CARD('Umoya Water Co') });
  await f.install(s.context);
  f.assign(P.admin.email, 'A');
  return f;
}
async function colourPage(s: S & { context: any }): Promise<ColourFake> {
  const c = (name: string): ColourCard => ({ ...CARD(name), colour: '00668D' }) as ColourCard;
  const f = new ColourFake((e) => s.cognito!.subOf(e), { A: c('Kestrel Freight (Pty) Ltd'), B: c('Umoya Water Co') });
  await f.install(s.context);
  f.assign(P.admin.email, 'A');
  return f;
}
async function switchPage(s: S & { context: any }, baseURL: string, modules: string[]): Promise<AdminSwitchFake> {
  const f = new AdminSwitchFake(new URL(baseURL).origin, (e) => s.cognito!.subOf(e));
  f.state.A = [...modules];
  await f.install(s.context);
  f.assign(P.admin.email, 'A');
  return f;
}

// ================================================================ AC-B1 and AC-B2: the notices
test.describe('NH-395 step B: the notices (1280 and 390)', () => {
  test('AC-B1 Paused: HR, a recruiter, an Administrator who is also HR, and an Administrator each see one pp-banner with exactly W-395.1 at the top of the frame on every signed-in page they open; never the employee notice; company B, not paused, sees none meanwhile; not paused: no notice at all', async ({ page, signIn, cognito, pause, modules }) => {
    test.setTimeout(240_000);
    const s: S = { page, signIn, cognito, pause, modules };
    tokensFollowCompany(s);
    setPaused(s, true);
    const pages: Array<[Who, string[]]> = [
      [P.hr, ['/hr', '/hr/people', RECORD, '/hr/documents']],
      [P.recruiter, ['/hr', '/hr/people']],
      [P.adminHr, ['/hr', '/admin/company', '/admin/ask-batsi']],
      [P.admin, ['/admin/ask-batsi', '/admin/company', '/admin/logo-and-colour']],
    ];
    for (const [who, paths] of pages) {
      await enter(s, who);
      for (const path of paths) {
        await visit(page, path);
        await expectStaffNotice(page, `${who.givenName} on ${path}`);
      }
      await leave(s);
    }
    // LC-1: a manager who is also an employee works in the employee frame: the staff notice, not only the employee one.
    await enter(s, P.managerEmployee);
    for (const path of ['/start', '/me']) {
      await visit(page, path);
      await expect(staffBanner(page), `Bongani on ${path}: one staff notice`).toHaveCount(1);
      await expect(staffBanner(page), `Bongani on ${path}: exactly W-395.1`).toHaveText(W.staff, { useInnerText: true });
      expect(await staffBanner(page).evaluate((n) => !!n.closest('pp-app-shell')), `Bongani on ${path}: inside the app frame`).toBe(true);
      expect((await staffBanner(page).boundingBox())!.y, `Bongani on ${path}: above the page's content`).toBeLessThanOrEqual((await main(page).boundingBox())!.y + 1);
      await inReach(page, staffBanner(page), `Bongani on ${path}: the staff notice`);
    }
    await leave(s);
    // Company B is not paused: its HR sees no notice and keeps Add a person, while company A is paused.
    await enter(s, P.hrB, 'B');
    for (const path of ['/hr', '/hr/people']) {
      await visit(page, path);
      await expectNoNotice(page, `company B on ${path}`);
    }
    await expect(C.addPerson(page), 'company B: Add a person stays on').toBeEnabled();
    await leave(s);
    setPaused(s, false);
    for (const [who, paths] of pages) {
      await enter(s, who);
      for (const path of paths) {
        await visit(page, path);
        await expectNoNotice(page, `not paused: ${who.givenName} on ${path}`);
      }
      await leave(s);
    }
  });

  test('AC-B2 Paused: an employee-only person sees a warning pp-inline-message with exactly W-395.2 on the start page and on My details, and no staff banner; not paused: neither', async ({ page, signIn, cognito, pause, modules }) => {
    test.setTimeout(180_000);
    const s: S = { page, signIn, cognito, pause, modules };
    tokensFollowCompany(s);
    setPaused(s, true);
    await enter(s, P.employee);
    for (const path of ['/start', '/me']) {
      await visit(page, path);
      await expect(employeeNotice(page), `${path}: one employee notice`).toHaveCount(1);
      await expect(employeeNotice(page), `${path}: exactly W-395.2`).toHaveText(W.employee, { useInnerText: true });
      await inReach(page, employeeNotice(page), `${path}: the employee notice`);
      await expect(page.locator('pp-banner'), `${path}: no banner`).toHaveCount(0);
      await expect(anyText(page, W.staff), `${path}: never the staff words`).toHaveCount(0);
    }
    await leave(s);
    setPaused(s, false);
    await enter(s, P.employee);
    for (const path of ['/start', '/me']) {
      await visit(page, path);
      await expectNoNotice(page, `not paused: ${path}`);
    }
  });
});

// ================================================================ AC-B3: writes off, looking on
test.describe('NH-395 step B: buttons off, look on (1280 and 390)', () => {
  test('AC-B3 HR, paused: Today\'s "Add new employee" and People\'s "Add a person" are off; the record page has no working Edit or "Change job"; a change request has no working Approve or Decline; Export and Show still work; nothing is sent that changes anything', async ({ page, signIn, cognito, pause, modules, rec, req, people, traffic }) => {
    test.setTimeout(240_000);
    const s: S = { page, signIn, cognito, pause, modules };
    tokensFollowCompany(s);
    setPaused(s, true);
    records(rec!, req!, people!);
    await enter(s, P.hr);
    await visit(page, '/hr');
    await off(page, traffic, C.addNew(page), 'Today: Add new employee');
    await visit(page, '/hr/people');
    await expect(main(page).getByText('Lerato Khumalo').first(), 'People lists the person').toBeVisible();
    await off(page, traffic, C.addPerson(page), 'People: Add a person');
    await expect(C.exportPeople(page), 'People: Export stays on').toBeEnabled();
    const downloads = people!.exportCalls().length;
    await C.exportPeople(page).click();
    await expect.poll(() => people!.exportCalls().length, { message: 'People: Export still asks for the file' }).toBe(downloads + 1);

    await visit(page, RECORD);
    await expect(C.shows(page).first(), 'the record page is drawn').toBeVisible();
    await off(page, traffic, C.edits(page), 'record: Edit');
    await expect(C.shows(page).first(), 'record: Show stays on').toBeEnabled();
    await C.shows(page).first().click();
    await expect.poll(() => rec!.reveals().length, { message: 'record: Show still asks the server' }).toBe(1);
    await expect(main(page).getByText(/9407145012088|1234567890|62001234417/).first(), 'record: and shows the value').toBeVisible();
    await visit(page, RECORD_JOB);
    await expect(page.getByRole('tab', { name: 'Job and pay', selected: true }), 'the Job and pay tab is open').toBeVisible();
    await page.waitForTimeout(500);
    await off(page, traffic, C.changeJob(page), 'record: Change job');

    await visit(page, REQUEST);
    await expect(main(page).locator('pp-request-card').first(), 'the request page is drawn').toBeVisible();
    await off(page, traffic, C.approve(page), 'request: Approve');
    await off(page, traffic, C.decline(page), 'request: Decline');
    expect(req!.of('decide'), 'no decide call').toEqual([]);
    expect(traffic.writes().map((r) => `${r.method} ${r.path}`), 'nothing that changes anything was sent').toEqual([]);
  });

  test('AC-B3 Employee, paused: "Accept and continue" on the start page and the file button on a document page are off; My details has no working Edit or "Ask for a change"; Show still works there; nothing that changes anything is sent', async ({ page, signIn, cognito, pause, modules, me, mine, traffic }) => {
    test.setTimeout(180_000);
    const s: S = { page, signIn, cognito, pause, modules };
    tokensFollowCompany(s);
    setPaused(s, true);
    await enter(s, P.employee);
    await visit(page, '/start');
    await off(page, traffic, C.accept(page), 'start: Accept and continue');
    const tick = main(page).getByRole('checkbox', { name: /^I have read and agree/ });
    if ((await tick.count()) && (await tick.isEnabled())) {
      await tick.check({ force: true }).catch(() => undefined);
      await off(page, traffic, C.accept(page), 'start: Accept and continue, with the box ticked');
    }
    expect(me!.posts(), 'no consent call').toEqual([]);
    await leave(s);
    // A person who has accepted the notice, on a document page.
    me!.people.set(P.employee.email.toLowerCase(), { firstName: P.employee.givenName, company: 'Kestrel Freight (Pty) Ltd', department: 'Operations', startDate: '2026-12-01', consents: { [VERSION]: '2026-11-16T06:42:00.000Z' } });
    await enter(s, P.employee);
    await visit(page, '/start/documents/national-id');
    await off(page, traffic, C.choose(page), 'document page: choose a file');
    // Dropping a file on the drop area sends nothing either.
    const zone = main(page).locator('pp-file-upload, .pp-file-upload').first();
    if (await zone.count()) {
      const before = traffic.seen.length;
      await zone.evaluate((el) => {
        const dt = new DataTransfer();
        dt.items.add(new File(['%PDF-1.4 nh-395-page'], 'my-id.pdf', { type: 'application/pdf' }));
        for (const t of ['dragenter', 'dragover', 'drop']) el.dispatchEvent(new DragEvent(t, { bubbles: true, cancelable: true, dataTransfer: dt }));
      });
      await page.waitForTimeout(800);
      expect(traffic.writes(before).map((r) => `${r.method} ${r.path}`), 'document page: a dropped file sends nothing').toEqual([]);
    }
    await visit(page, '/me');
    await expect(main(page).getByRole('heading', { name: 'Contact', exact: true }), 'My details is drawn').toBeVisible();
    await off(page, traffic, C.edits(page), 'My details: Edit');
    await off(page, traffic, C.askChange(page), 'My details: Ask for a change');
    const shows = C.shows(page);
    if (await shows.count()) {
      await expect(shows.first(), 'My details: Show stays on').toBeEnabled();
      await shows.first().click();
      await expect.poll(() => mine!.reveals().length, { message: 'My details: Show still asks the server' }).toBe(1);
    }
    expect(traffic.writes().map((r) => `${r.method} ${r.path}`), 'nothing that changes anything was sent').toEqual([]);
  });

  test('AC-B3 Administrator, paused: the Company page\'s Edit, Logo and colour\'s save and reset, and the Ask Batsi switch are off; Users and roles is not offered; nothing that changes anything is sent', async ({ page, signIn, cognito, pause, modules, context, baseURL, traffic }) => {
    test.setTimeout(180_000);
    const s = { page, signIn, cognito, pause, modules, context };
    tokensFollowCompany(s);
    setPaused(s, true);
    await companyPage(s);
    await enter(s, P.admin);
    await visit(page, '/admin/company');
    await expect(main(page).getByText('12 Dock Road, Cape Town, 8001'), 'the Company page shows the details').toBeVisible();
    await off(page, traffic, C.editCompany(page), 'Company: Edit company details');
    await expect(page.getByRole('link', { name: 'Users and roles', exact: true }), 'Users and roles is not offered').toHaveCount(0);
    await leave(s);

    await colourPage(s);
    await enter(s, P.admin);
    await visit(page, '/admin/logo-and-colour');
    await off(page, traffic, C.saveColour(page), 'Logo and colour: Save accent colour');
    await off(page, traffic, C.resetColour(page), 'Logo and colour: Use the standard colour');
    await leave(s);

    const sw = await switchPage(s, baseURL!, []);
    await enter(s, P.admin);
    await visit(page, '/admin/ask-batsi');
    await page.waitForTimeout(500);
    await off(page, traffic, C.toggle(page), 'Ask Batsi: the switch');
    await off(page, traffic, C.saveSwitch(page), 'Ask Batsi: Save changes');
    expect(sw.writes(), 'no switch write').toEqual([]);
    expect(traffic.writes().map((r) => `${r.method} ${r.path}`), 'nothing that changes anything was sent').toEqual([]);
  });

  test('AC-B7 Not paused, nothing changes: no notice; every control AC-B3 switches off is there and on (Add new employee, Add a person, Edit, Change job, Approve, Decline, Accept and continue, the file button, Edit company details, the colour buttons, the Ask Batsi switch)', async ({ page, signIn, cognito, pause, modules, rec, req, people, me, context, baseURL }) => {
    test.setTimeout(240_000);
    const s = { page, signIn, cognito, pause, modules, context };
    tokensFollowCompany(s);
    setPaused(s, false);
    records(rec!, req!, people!);
    await enter(s, P.hr);
    await visit(page, '/hr');
    await expect(C.addNew(page)).toBeEnabled();
    await visit(page, '/hr/people');
    await expect(C.addPerson(page)).toBeEnabled();
    await visit(page, RECORD);
    await expect(C.edits(page)).toHaveCount(3);
    for (let i = 0; i < 3; i++) await expect(C.edits(page).nth(i)).toBeEnabled();
    await visit(page, RECORD_JOB);
    await expect(C.changeJob(page)).toBeEnabled();
    await visit(page, REQUEST);
    await expect(C.approve(page)).toBeEnabled();
    await expect(C.decline(page)).toBeEnabled();
    await expectNoNotice(page, 'HR');
    await leave(s);
    await enter(s, P.employee);
    await visit(page, '/start');
    await expect(C.accept(page)).toBeEnabled();
    await expectNoNotice(page, 'employee');
    await leave(s);
    me!.people.set(P.employee.email.toLowerCase(), { firstName: P.employee.givenName, company: 'Kestrel Freight (Pty) Ltd', department: 'Operations', startDate: '2026-12-01', consents: { [VERSION]: '2026-11-16T06:42:00.000Z' } });
    await enter(s, P.employee);
    await visit(page, '/start/documents/national-id');
    await expect(C.choose(page)).toBeEnabled();
    await visit(page, '/me');
    await expect(C.edits(page).first()).toBeVisible();
    for (let i = 0; i < (await C.edits(page).count()); i++) await expect(C.edits(page).nth(i)).toBeEnabled();
    await leave(s);
    await companyPage(s);
    await enter(s, P.admin);
    await visit(page, '/admin/company');
    await expect(C.editCompany(page)).toBeEnabled();
    await leave(s);
    await colourPage(s);
    await enter(s, P.admin);
    await visit(page, '/admin/logo-and-colour');
    await expect(C.saveColour(page)).toBeEnabled();
    await expect(C.resetColour(page)).toBeEnabled();
    await leave(s);
    await switchPage(s, baseURL!, [...A_MODULES]);
    await enter(s, P.admin);
    await visit(page, '/admin/ask-batsi');
    await expect(C.toggle(page)).toBeEnabled();
    await expectNoNotice(page, 'Administrator');
  });
});

// ================================================================ AC-B4: the token catches up
test.describe('NH-395 step B: the token catches up with the company (1280 and 390)', () => {
  test('AC-B4 Paused after sign-in: on the next page load "my company" says paused while the token has no mark, so the app refreshes the sign-in once, and the calls after it carry the new, marked token; the notice shows', async ({ page, signIn, cognito, pause, modules, traffic }) => {
    test.setTimeout(120_000);
    const s: S = { page, signIn, cognito, pause, modules };
    const issued = tokensFollowCompany(s);
    setPaused(s, false);
    await enter(s, P.hr);
    await visit(page, '/hr');
    expect(refreshes(cognito!), 'no refresh while they agree').toBe(0);
    setPaused(s, true);
    await page.reload();
    await expect.poll(() => refreshes(cognito!), { message: 'one refresh on load', timeout: 15_000 }).toBe(1);
    expect(issued.at(-1)?.marked, 'the refreshed token carries the mark').toBe(true);
    await expectStaffNotice(page, 'after the refresh');
    const after = traffic.seen.length;
    await visit(page, '/hr/people');
    const later = traffic.seen.slice(after).filter((r) => r.hasToken);
    expect(later.length, 'calls were made after the refresh').toBeGreaterThan(0);
    expect(later.filter((r) => !r.marked).map((r) => `${r.method} ${r.path}`), 'every call after the refresh uses the new token').toEqual([]);
    expect(refreshes(cognito!), 'and no second refresh').toBe(1);
  });

  test('AC-B4 Lifted after sign-in: a token with the mark meets "not paused" on load: one refresh, the calls after it carry no mark, no notice', async ({ page, signIn, cognito, pause, modules, traffic }) => {
    test.setTimeout(120_000);
    const s: S = { page, signIn, cognito, pause, modules };
    const issued = tokensFollowCompany(s);
    setPaused(s, true);
    await enter(s, P.hr);
    await visit(page, '/hr');
    expect(issued.at(-1)?.marked, 'signed in while paused: the token has the mark').toBe(true);
    setPaused(s, false);
    await page.reload();
    await expect.poll(() => refreshes(cognito!), { message: 'one refresh on load', timeout: 15_000 }).toBe(1);
    expect(issued.at(-1)?.marked, 'the refreshed token has no mark').toBe(false);
    const after = traffic.seen.length;
    await visit(page, '/hr/people');
    const later = traffic.seen.slice(after).filter((r) => r.hasToken);
    expect(later.length).toBeGreaterThan(0);
    expect(later.filter((r) => r.marked).map((r) => `${r.method} ${r.path}`), 'no call after the refresh carries the mark').toEqual([]);
    await expectNoNotice(page, 'after the lift');
  });

  test('AC-B4 No loop: when the refreshed token still disagrees, the app refreshes once on that page load and not again, however long it stays or wherever it goes inside the app; a new page load may try once more; while they agree it never refreshes', async ({ page, signIn, cognito, pause, modules }) => {
    test.setTimeout(120_000);
    const s: S = { page, signIn, cognito, pause, modules };
    let stale = false;
    markTokens(cognito!, (email) => (stale ? false : pause!.pausedFor(email)));
    setPaused(s, true);
    await enter(s, P.hr);
    await visit(page, '/hr');
    await page.reload();
    await visit(page, '/hr/people');
    expect(refreshes(cognito!), 'they agree: no refresh at sign-in or on loads').toBe(0);
    await leave(s);
    // The tokens never catch up (stale): company paused, every token unmarked.
    stale = true;
    await enter(s, P.hr);
    await page.waitForTimeout(4_000);
    const r0 = refreshes(cognito!);
    expect(r0, 'the page load that signed in: at most one refresh').toBeLessThanOrEqual(1);
    await page.reload();
    await expect.poll(() => refreshes(cognito!), { message: 'one refresh on load', timeout: 15_000 }).toBe(r0 + 1);
    await page.waitForTimeout(4_000);
    expect(refreshes(cognito!), 'one refresh on this page load, no loop').toBe(r0 + 1);
    await page.getByRole('link', { name: 'People', exact: true }).first().click({ timeout: 5_000 }).catch(async () => {
      await page.getByRole('button', { name: 'Open menu', exact: true }).click();
      await page.getByRole('link', { name: 'People', exact: true }).first().click();
    });
    await expect(page).toHaveURL(/\/hr\/people$/);
    await page.waitForTimeout(2_000);
    expect(refreshes(cognito!), 'moving inside the app refreshes nothing more').toBe(r0 + 1);
    await page.reload();
    await page.waitForTimeout(4_000);
    expect(refreshes(cognito!), 'a new page load: at most one more').toBeLessThanOrEqual(r0 + 2);
    await expectStaffNotice(page, 'the notice follows "my company"');
  });
});

// ================================================================ AC-B5: a write refused anyway
test.describe('NH-395 step B: a write refused because the company was paused (1280 and 390)', () => {
  test('AC-B5 A page opened before the pause: a save answered 403 "Company paused" shows W-395.1 as the page\'s message, not "could not be saved"; another 403 still shows the page\'s own failure line', async ({ page, signIn, cognito, pause, modules, rec, req, people, context, baseURL, edit }) => {
    test.setTimeout(240_000);
    const s = { page, signIn, cognito, pause, modules, context };
    tokensFollowCompany(s);
    setPaused(s, false);
    records(rec!, req!, people!);
    const FAILED = 'This could not be saved. Your changes are still here. Try again.';
    const answerWrites = async (path: RegExp, method: string, status: number, body: unknown) => {
      await page.unroute(path).catch(() => undefined);
      await page.route(path, (route) => route.request().method() === method
        ? route.fulfill({ status, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, body: JSON.stringify(body) })
        : route.request().method() === 'OPTIONS'
          ? route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS' } })
          : route.fallback());
    };
    await enter(s, P.hr);
    // The record page: a contact edit.
    const PEOPLE = /\.invalid\/v1\/people\/p-lerato$/;
    for (const [body, paused] of [[PAUSED_BODY, true], [{ error: 'Forbidden' }, false]] as const) {
      await visit(page, RECORD);
      await expectNoNotice(page, 'opened before the pause');
      await answerWrites(PEOPLE, 'PATCH', 403, body);
      const contact = main(page).locator('pp-section-card').filter({ has: page.getByRole('heading', { name: 'Contact', exact: true }) });
      await main(page).getByRole('button', { name: 'Edit contact', exact: true }).click();
      await contact.getByLabel('Mobile', { exact: true }).fill('083 111 2222');
      await contact.getByRole('button', { name: 'Save', exact: true }).click();
      if (paused) {
        await expect(anyText(page, W.staff).first(), 'record: W-395.1 is the message').toBeVisible();
        await expect(page.getByText(FAILED, { exact: true }), 'record: not the "could not be saved" line').toHaveCount(0);
      } else {
        await expect(page.getByText(FAILED, { exact: true }).first(), 'record: another 403 keeps its own failure line').toBeVisible();
        await expect(anyText(page, W.staff), 'record: and never W-395.1').toHaveCount(0);
      }
    }
    void edit;
    await leave(s);
    // The Company page: Edit and Save.
    await page.unroute(PEOPLE).catch(() => undefined);
    await companyPage(s);
    await enter(s, P.admin);
    await visit(page, '/admin/company');
    await answerWrites(/\.invalid\/v1\/admin\/company\/details$/, 'PATCH', 403, PAUSED_BODY);
    await C.editCompany(page).click();
    await main(page).getByLabel('Address', { exact: true }).fill('14 Dock Road, Cape Town, 8001');
    await main(page).getByRole('button', { name: 'Save', exact: true }).click();
    await expect(anyText(page, W.staff).first(), 'Company: W-395.1 is the message').toBeVisible();
    await expect(page.getByText(FAILED, { exact: true }), 'Company: not the "could not be saved" line').toHaveCount(0);
    await leave(s);
    // The Ask Batsi switch.
    await switchPage(s, baseURL!, [...A_MODULES]);
    await enter(s, P.admin);
    await visit(page, '/admin/ask-batsi');
    await answerWrites(/\.invalid\/v1\/admin\/company\/ask-batsi$/, 'PUT', 403, PAUSED_BODY);
    await C.toggle(page).click();
    await C.saveSwitch(page).click();
    await expect(anyText(page, W.staff).first(), 'Ask Batsi: W-395.1 is the message').toBeVisible();
    await expect(page.getByText('We could not save your change. Try again.', { exact: true }), 'Ask Batsi: not its failure line').toHaveCount(0);
  });
});

// ================================================================ AC-B6 and AC-B8: the outsider pages, and phones
const STARTER: FakeAccount = { email: 'ayanda.mokoena@example.com', givenName: 'Ayanda', familyName: 'Mokoena', groups: ['employee'] };
const invite = (): Invite => ({ company: 'Kestrel Freight (Pty) Ltd', hrPartnerName: 'Jane Smith', person: STARTER, startDate: '2026-12-01', state: 'ok' });
const GUEST: GuestAnswer = {
  candidate_first: 'Thabo', candidate_last: 'Nkosi', role_title: 'Dispatch clerk', interview_type: 'PHONE_SCREEN',
  interview_at: '2026-11-06T07:00:00.000Z', criteria: [{ key: 'accuracy', label: 'Accuracy' }], expires_at: '2026-11-13T07:00:00.000Z',
};
const NOT_AVAILABLE = { error: 'Not available' };
const outsiderHeading = (page: Page) => page.getByRole('heading', { level: 1, name: W.outsiderHeading, exact: true });
async function expectNotAvailable(page: Page, where: string): Promise<void> {
  await expect(outsiderHeading(page), `${where}: heading W-395.3`).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText(W.outsiderLine, { exact: true }), `${where}: line W-395.4`).toBeVisible();
  await expect(page.locator('input[type="password"]'), `${where}: no password field`).toHaveCount(0);
  await expect(page.getByRole('slider'), `${where}: no scores`).toHaveCount(0);
  await expect(page.getByRole('radio'), `${where}: no decision`).toHaveCount(0);
  await expect(page.getByRole('textbox'), `${where}: no text box`).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Set password|Submit feedback|Try again/ }), `${where}: no form button`).toHaveCount(0);
  await expect(page.getByText(/expired|could not be found/i), `${where}: not "expired" or "not found"`).toHaveCount(0);
}
type Outsider = { invites: InviteFake; guest: GuestFake };
const outside = base.extend<{ outsider: Outsider | null }>({
  outsider: async ({ context, cognito, baseURL }, use) => {
    if (ON_DEV) return use(null);
    const origin = new URL(baseURL!).origin;
    const invites = new InviteFake(origin, cognito);
    await invites.install(context);
    const guest = new GuestFake(origin);
    await guest.install(context);
    await use({ invites, guest });
  },
});
outside.beforeEach(() => outside.skip(ON_DEV, 'Runs in the no-backend run only: it needs the stand-ins.'));

outside.describe('NH-395 step B: links sent to outsiders (1280 and 390)', () => {
  outside('AC-B6 Set-password link of a paused company: the look-up answers "unavailable", so the page shows W-395.3 and W-395.4 and no form; a set password refused with 410 "unavailable" does the same; an expired link still says it has expired', async ({ page, outsider }) => {
    const o = outsider!;
    const t1 = o.invites.add(invite());
    o.invites.nextLookups.push({ status: 200, body: { status: 'unavailable' } });
    await page.goto(`/set-password#token=${t1}`);
    await expectNotAvailable(page, 'look-up unavailable');
    expect(o.invites.redeems(), 'nothing is sent to set a password').toEqual([]);
    // Opened before the pause, sent after it.
    const t2 = o.invites.add(invite());
    await page.goto('about:blank');
    await page.goto(`/set-password#token=${t2}`);
    const fields = page.locator('input[type="password"]');
    await expect(fields.first(), 'the form, before the pause').toBeVisible({ timeout: 15_000 });
    for (let i = 0; i < (await fields.count()); i++) await fields.nth(i).fill('Winter-Protea-2026!');
    o.invites.nextRedeems.push({ status: 410, body: { status: 'unavailable' } });
    await page.getByRole('button', { name: /Set password/ }).first().click();
    await expectNotAvailable(page, 'set password refused, unavailable');
    // An expired link is unchanged.
    const t3 = o.invites.add({ ...invite(), state: 'expired' });
    await page.goto('about:blank');
    await page.goto(`/set-password#token=${t3}`);
    await expect(page.getByRole('heading', { level: 1, name: 'This link has expired', exact: true }), 'an expired link still says so').toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(W.outsiderHeading, { exact: true })).toHaveCount(0);
  });

  outside('AC-B6 Guest feedback link of a paused company: the page read answered 410 "Not available" shows W-395.3 and W-395.4 and no form; a vote answered 410 "Not available" does the same; an expired link still says "This link could not be found."', async ({ page, outsider }) => {
    const o = outsider!;
    await page.clock.install({ time: new Date('2026-11-06T09:00:00.000Z') });
    const t1 = o.guest.add('pausedReadLinkNh395Page000000001', GUEST);
    o.guest.nextGet({ status: 410, body: NOT_AVAILABLE });
    await page.goto(`/score#token=${encodeURIComponent(t1)}`);
    await expectNotAvailable(page, 'page read');
    // Opened before the pause, sent after it.
    const t2 = o.guest.add('pausedVoteLinkNh395Page000000002', GUEST);
    await page.goto('about:blank');
    await page.goto(`/score#token=${encodeURIComponent(t2)}`);
    await expect(page.getByRole('slider').first(), 'the form, before the pause').toBeVisible({ timeout: 15_000 });
    await page.getByRole('slider', { name: 'Accuracy', exact: true }).fill('4');
    await page.getByRole('radio').nth(2).check({ force: true });
    o.guest.nextPost({ status: 410, body: NOT_AVAILABLE });
    await page.getByRole('button', { name: 'Submit feedback', exact: true }).click();
    await expectNotAvailable(page, 'vote refused');
    // An expired link is unchanged (today's words).
    const t3 = o.guest.add('expiredLinkNh395Page0000000000003', GUEST, 'expired');
    await page.goto('about:blank');
    await page.goto(`/score#token=${encodeURIComponent(t3)}`);
    await expect(page.getByRole('heading', { level: 1, name: 'This link could not be found.', exact: true }), 'an expired link keeps its words').toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(W.outsiderHeading, { exact: true })).toHaveCount(0);
  });

  outside('AC-B8 Phone, outsider pages: at 390 the heading and the line are visible, not cut off and not covered, on the set-password page and the guest page', async ({ page, outsider }) => {
    outside.skip(!isPhone(page), 'AC-B8 is the phone criterion: 390 only.');
    const o = outsider!;
    const t1 = o.invites.add(invite());
    o.invites.nextLookups.push({ status: 200, body: { status: 'unavailable' } });
    await page.goto(`/set-password#token=${t1}`);
    await expect(outsiderHeading(page)).toBeVisible({ timeout: 15_000 });
    await inReach(page, outsiderHeading(page), 'set password: heading');
    await inReach(page, page.getByText(W.outsiderLine, { exact: true }), 'set password: line');
    const t2 = o.guest.add('pausedPhoneLinkNh395Page00000004', GUEST);
    o.guest.nextGet({ status: 410, body: NOT_AVAILABLE });
    await page.goto('about:blank');
    await page.goto(`/score#token=${encodeURIComponent(t2)}`);
    await expect(outsiderHeading(page)).toBeVisible({ timeout: 15_000 });
    await inReach(page, outsiderHeading(page), 'guest: heading');
    await inReach(page, page.getByText(W.outsiderLine, { exact: true }), 'guest: line');
  });
});

test.describe('NH-395 step B: phones (390)', () => {
  test('AC-B8 Phone, paused: at 390 every heading, notice and look button is visible, not cut off and not under the top bar on People, the record page, My details and the start page', async ({ page, signIn, cognito, pause, modules, rec, req, people }) => {
    test.skip(!isPhone(page), 'AC-B8 is the phone criterion: 390 only.');
    test.setTimeout(180_000);
    const s: S = { page, signIn, cognito, pause, modules };
    tokensFollowCompany(s);
    setPaused(s, true);
    records(rec!, req!, people!);
    await enter(s, P.hr);
    await visit(page, '/hr/people');
    await inReach(page, page.getByRole('heading', { level: 1 }).first(), 'People: heading');
    await inReach(page, staffBanner(page), 'People: notice');
    await inReach(page, C.exportPeople(page), 'People: Export');
    await visit(page, RECORD);
    await inReach(page, page.getByRole('heading', { level: 1 }).first(), 'record: heading');
    await inReach(page, staffBanner(page), 'record: notice');
    await inReach(page, C.shows(page).first(), 'record: Show');
    await leave(s);
    await enter(s, P.employee);
    for (const path of ['/start', '/me']) {
      await visit(page, path);
      await inReach(page, page.getByRole('heading', { level: 1 }).first(), `${path}: heading`);
      await inReach(page, employeeNotice(page), `${path}: notice`);
    }
    const sideways = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(sideways, 'no sideways scroll').toBeLessThanOrEqual(1);
  });
});

// ================================================================ AC-B9: Ask Batsi
const withChats = base.extend<{ chats: ChatsFake | null; pause: PauseFake | null; modules: ModulesFake | null; list: EmployeesFake | null; docs: DocumentsFake | null; traffic: Traffic }>({
  list: [async ({ context, baseURL }, use) => { if (ON_DEV) return use(null); const f = new EmployeesFake(new URL(baseURL!).origin); await f.install(context); await use(f); }, { auto: true }],
  docs: [async ({ context, baseURL }, use) => { if (ON_DEV) return use(null); const f = new DocumentsFake(new URL(baseURL!).origin); await f.install(context); await use(f); }, { auto: true }],
  modules: [async ({ context, cognito }, use) => { if (ON_DEV) return use(null); const f = new ModulesFake((e) => cognito!.subOf(e)); await f.install(context); await use(f); }, { auto: true }],
  chats: [async ({ context, baseURL }, use) => { if (ON_DEV) return use(null); const f = new ChatsFake(new URL(baseURL!).origin); await f.install(context); await use(f); }, { auto: true }],
  pause: [async ({ page, cognito }, use) => { if (ON_DEV) return use(null); const f = new PauseFake((e) => cognito!.subOf(e)); await f.install(page); await use(f); }, { auto: true }],
  traffic: [async ({ context }, use) => { const t = new Traffic(); t.track(context); await use(t); }, { auto: true }],
});
withChats.beforeEach(() => withChats.skip(ON_DEV, 'Runs in the no-backend run only: it needs the stand-ins.'));
const PAST = 'Who in finance has leave left?';

withChats.describe('NH-395 step B: Ask Batsi while paused (1280 and 390)', () => {
  withChats('AC-B9 Paused: the Ask Batsi button is not in the top bar on HR pages and no chat is deleted; after the lift the button is back and the past chat is listed again', async ({ page, signIn, cognito, pause, modules, chats, traffic }) => {
    withChats.setTimeout(120_000);
    const s: S = { page, signIn, cognito, pause, modules };
    tokensFollowCompany(s);
    setPaused(s, true);
    chats!.seed(P.hr.email, [chat(3, PAST, '2026-12-10T08:00:00.000Z')]);
    await enter(s, P.hr);
    const ask = page.locator('pp-top-navigation').getByRole('button', { name: /^Ask Batsi/ });
    for (const path of ['/hr', '/hr/people']) {
      await visit(page, path);
      await expect(ask, `${path}: no Ask Batsi button while paused`).toHaveCount(0);
    }
    expect(traffic.seen.filter((r) => r.method === 'DELETE').map((r) => r.path), 'no delete call').toEqual([]);
    expect(chats!.calls.filter((c: any) => c.method === 'DELETE'), 'no chat deleted').toEqual([]);
    setPaused(s, false);
    await page.reload();
    await visit(page, '/hr');
    await expect(ask, 'after the lift: the Ask Batsi button is back').toBeVisible({ timeout: 15_000 });
    await ask.click();
    const panel = page.getByRole('dialog', { name: 'Ask Batsi', exact: true });
    await expect(panel).toBeVisible();
    await expect(panel.getByText(PAST, { exact: true }).first(), 'the past chat is listed again').toBeVisible({ timeout: 15_000 });
  });
});

void markedToken;
