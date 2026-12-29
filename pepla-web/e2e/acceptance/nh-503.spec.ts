import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { BrowserContext, Locator, Page } from '@playwright/test';
import { DocumentsFake, storedEmployee } from './support/documents-fake';
import { EmployeesFake } from './support/employees-fake';
import { FAKE, ON_DEV, avatarButton, expect, test as base, type Login, type SignInPage } from './support/fixtures';
import type { CognitoFake, FakeAccount } from './support/cognito-fake';
import { ModulesFake } from './support/mod-02/modules-fake';
import { forgetSignIn } from './support/sign-in-again';
import { PeopleFake } from './support/nh-369/people-fake';
import { RecordFake, answer } from './support/nh-370/record-fake';
import { RequestsFake, request, rid } from './support/nh-373-hr/requests-fake';
import { MyDetailsFake } from './support/nh-372/me-fake';
import { MyRequestsFake, mineOf, rid as myRid } from './support/nh-373-me/requests-fake';
import { PauseFake } from './support/nh-395-page/world';
import { giveSteps } from './support/onb-19/step-me';
import { VERSION } from './support/onb-05/notice';
import { UploadFake } from './support/nh-375-page/upload-fake';
import { Chat08Fake } from './support/chat-08/chat-fake';
import { ChatsFake, chat as pastChat } from './support/chat-14/chats-fake';
import { AdminSwitchFake } from './support/chat-03/admin-fake';
import { PersonCheckFake, SignUpFake, openDoor } from './support/nh-396-page/world';
import { InviteFake } from './support/onb-17/invite-fake';
import { GuestFake } from './support/rec-ui-03/guest-fake';
import { DocumentFake } from './support/onb-15/document-fake';
import { WaitingFake } from './support/onb-13/waiting-fake';
import { SetUpFake, UsersFake } from './support/nh-397-page/world';
import { DetailsFake } from './support/nh-391-page/details-fake';
import { ColourFake, type Card, type Company } from './support/nh-392/colour-fake';
import { LogoFake } from './support/nh-393-page/logo-fake';
import { SHADES, TEAL, rgb } from './support/nh-392/shades';
import { test as recBase, WHO, enter as recEnter } from './support/rec-ui/harness';
import { SettingsFake } from './support/rec-ui-06/settings-fake';
import { P as SettingsPeople, PAGES as SETTINGS, seed as seedSettings } from './support/rec-ui-06/world';
import { test as flagsBase, P as FlagPeople, FLAGS, tileId, } from './support/rec-ui-05/flags-fake';
import { CAND, O, as, openRecord, test as recordTest, type Fx } from './support/nh-354/world';
import { iv } from './support/int-ui/interviews';
import { bookedIv, field, openSchedule, openPanel, timeList, SW } from './support/int-ui/schedule';
import { MGR, CAND as MCAND, enterAs, seedWorld } from './support/nh-301-b/world';
import { A as FLAG, test as managerBase } from './support/nh-346/tiles';
import { TeamFake, TEAM_A } from './support/nh-380-page/team';
import { P as OwnPeople, test as ownTest } from './support/rec-ui-03/own';
import { dark, judge, see, visit, isPhone, faint } from './support/nh-503/dark';
import { calm, tone } from './support/nh-501/look';

/**
 * NH-503 (DARK-03), lock nh-503: every app screen checked in dark. Spec: onboarding-cards/specs/NH-503.md. Card notes: cards/nh-503.md.
 *
 * AC-1 to AC-5 are guards (the app is already right); only AC-6 is red before the build. The list of screens is here and is never
 * compared with the app's routes (D-503.5), so a card that adds a page does not turn this red. Stand-ins only: no backend, no AI.
 */
base.describe.configure({ timeout: 6 * 60_000 });
const skipOnDev = () => base.skip(ON_DEV, 'Runs in the no-backend run only: it needs the stand-ins.');
base.beforeEach(skipOnDev);

const main = (page: Page) => page.locator('main');
const words = (page: Page, text: string | RegExp) => main(page).getByText(text).first();
const h1 = (page: Page, name: string | RegExp) => page.getByRole('heading', { level: 1, name });

// ================================================================================================ AC-1, AC-2: nobody signed in

const GUEST = {
  candidate_first: 'Lerato', candidate_last: 'Mokoena', role_title: 'Fleet controller', interview_type: 'TECHNICAL',
  interview_at: '2026-11-17T08:00:00.000Z', expires_at: '2026-11-24T08:00:00.000Z',
  criteria: [{ key: 'forklift_safety', label: 'Forklift safety' }, { key: 'route_planning', label: 'Route planning' }, { key: 'communication', label: 'Communication' }],
};
const token = (seed: string) => seed.padEnd(43, 'x');

base.describe('NH-503 nobody signed in', () => {
  base('AC-1 AC-2 Sign-in, forgot password, get started, set password and the guest pages are dark and can be read', async ({ page, context, baseURL, cognito, signIn }) => {
    const origin = new URL(baseURL!).origin;
    await dark(page);
    await openDoor(context, origin);
    await new SignUpFake(origin).install(context);
    const check = new PersonCheckFake();
    await check.install(context);
    const invite = new InviteFake(origin, cognito!);
    await invite.install(context);
    const guest = new GuestFake(origin);
    await guest.install(context);

    await visit(page, '/sign-in', signIn.password);

    await signIn.forgot.click();
    await see(page, '/forgot-password', page.getByRole('button', { name: 'Send code', exact: true }));
    await page.getByLabel('Email', { exact: true }).fill(FAKE.hr.email);
    await page.getByRole('button', { name: 'Send code', exact: true }).click();
    await see(page, '/forgot-password', page.getByLabel('Code', { exact: true }));

    await visit(page, '/get-started', page.locator('[data-person-check-widget]'));
    await page.getByLabel('Company name', { exact: true }).fill('Marula Freight (Pty) Ltd');
    await page.getByLabel('Country', { exact: true }).selectOption('Zambia');
    await page.getByLabel('Your name', { exact: true }).fill('Naledi Khumalo');
    await page.getByLabel('Email', { exact: true }).fill('naledi@marula-freight.example');
    await page.getByRole('checkbox').check();
    await page.getByRole('button', { name: 'Send me a code', exact: true }).click();
    await see(page, '/get-started', page.getByRole('button', { name: 'Create my company', exact: true }));

    const link = invite.add({ company: 'Mokoena Logistics', hrPartnerName: 'Thandeka Dlamini', person: { email: 'lerato.molefe@gmail.com', givenName: 'Lerato', familyName: 'Molefe', groups: ['employee'] }, startDate: '2026-12-01', state: 'ok' });
    await page.goto(`/set-password#token=${link}`);
    await see(page, '/set-password', page.getByLabel('New password', { exact: true }));

    guest.addLoose(token('beforeStart'), { ...GUEST, open: false });
    guest.add(token('openNow'), GUEST);
    await page.goto('about:blank');
    await page.goto(`/score#token=${token('beforeStart')}`);
    await see(page, '/score', page.getByText(/You can give feedback from/));
    await page.goto('about:blank');
    await page.goto(`/score#token=${token('openNow')}`);
    await see(page, '/score', page.getByRole('slider').first());
  });
});

// ================================================================================================ AC-1, AC-2: HR

type HrFx = { list: EmployeesFake | null; req: RequestsFake; rec: RecordFake; people: PeopleFake; modules: ModulesFake; docs: DocumentsFake; chats: ChatsFake; chat: Chat08Fake; pause: PauseFake; up: UploadFake; waiting: WaitingFake; one: DocumentFake };
const hrTest = base.extend<HrFx>({
  list: [async ({ context, baseURL }, use) => { const f = new EmployeesFake(new URL(baseURL!).origin); await f.install(context); await use(f); }, { auto: true }],
  req: [async ({ page, context }, use) => { const f = new RequestsFake(); await f.install(page, context); await use(f); }, { auto: true }],
  rec: [async ({ context }, use) => { const f = new RecordFake(); await f.install(context); await use(f); }, { auto: true }],
  people: [async ({ context }, use) => { const f = new PeopleFake(); await f.install(context); await use(f); }, { auto: true }],
  modules: [async ({ context, cognito }, use) => { const f = new ModulesFake((e) => cognito!.subOf(e)); await f.install(context); await use(f); }, { auto: true }],
  docs: [async ({ context, baseURL }, use) => { const f = new DocumentsFake(new URL(baseURL!).origin); await f.install(context); await use(f); }, { auto: true }],
  // Before `chat`: a route added later answers first, so a question still goes to `chat`.
  chats: [async ({ context, baseURL }, use) => { const f = new ChatsFake(new URL(baseURL!).origin); await f.install(context); await use(f); }, { auto: true }],
  chat: [async ({ context, baseURL }, use) => { const f = new Chat08Fake(new URL(baseURL!).origin); await f.install(context); await use(f); }, { auto: true }],
  pause: [async ({ page, cognito }, use) => { const f = new PauseFake((e) => cognito!.subOf(e)); f.answers.A.paused = false; f.answers.B.paused = false; await f.install(page); await use(f); }, { auto: true }],
  up: [async ({ context, cognito }, use) => { const f = new UploadFake((e) => cognito!.subOf(e)); await f.install(context); await use(f); }, { auto: true }],
  waiting: [async ({ context, baseURL }, use) => { const f = new WaitingFake(new URL(baseURL!).origin); await f.install(context); await use(f); }, { auto: true }],
  one: [async ({ context, baseURL, waiting }, use) => { void waiting; const f = new DocumentFake(new URL(baseURL!).origin); await f.install(context); await use(f); }, { auto: true }],
});

async function signInTo(page: Page, signIn: SignInPage, cognito: CognitoFake | null, modules: ModulesFake, who: Login | FakeAccount, login: Login, lands: RegExp): Promise<void> {
  if (cognito && cognito.subOf(who.email) === undefined) cognito.addAccount(who as FakeAccount);
  modules.assign(who.email, 'A');
  await signIn.open();
  await signIn.signInAs(login);
  await expect(page).toHaveURL(lands, { timeout: 20_000 });
}

const PID = 'p-thandi';
const REQ = 'req_0b9a4f3e-6c1d-4e2a-9f7b-2d5c8e1a7b40';
const ASKED_BANK = { bank: 'Capitec', branch: '470010', type: 'Savings', account_number: '1234569035' };
const NALEDI = { employee_id: 'EMP-1501', first_name: 'Naledi', last_name: 'Dlamini', id_number_last4: '0876' };

hrTest.describe('NH-503 HR', () => {
  hrTest.beforeEach(skipOnDev);
  hrTest('AC-1 AC-2 Every HR screen is dark and can be read', async ({ page, signIn, cognito, hr, modules, req, rec, people, docs, waiting, one, chats }) => {
    await dark(page);
    chats.seed(hr.email, [pastChat(1, 'Who starts on Monday?', '2026-11-04T08:00:00.000Z')]);
    modules.answers.A = ['onboarding', 'recruitment'];
    const asked = request();
    req.put('A', asked, PID);
    req.asked.set(`${PID}/${asked.request.request_id}`, ASKED_BANK);
    rec.records.set(PID, answer({ person: { person_id: PID } }));
    people.people = [{ person_id: PID, first_name: 'Thandiwe', last_name: 'Mokoena', status: 'ACTIVE', job_title: 'Senior Sales Consultant', department: 'Sales', manager_name: 'Pieter van Wyk', start_date: '2025-03-01' }];
    docs.add({ employee: storedEmployee({ first_name: 'Sipho', last_name: 'Dube', stage: 'ACTIVE', step: 'Documents' } as never), documents: [] });
    const item = { document_id: 'doc_1763000000001', document_type: 'NATIONAL_ID', employee: NALEDI, file_name: 'national-id.pdf', uploaded_at: '2026-11-04T08:00:00Z', ocr_status: 'MANUAL_REVIEW', ocr_completed_at: '2026-11-04T08:02:00Z' };
    waiting.items = [{ document_id: item.document_id, document_type: 'NATIONAL_ID', employee_id: NALEDI.employee_id, employee_name: 'Naledi Dlamini', check: 'NEEDS_A_LOOK', arrived_at: item.uploaded_at }];
    one.add(item as never);
    await signInTo(page, signIn, cognito, modules, hr, hr, /\/hr$/);

    await see(page, '/hr', words(page, 'New employees'));
    await visit(page, '/hr/ask-batsi', words(page, 'Who starts on Monday?').or(page.getByText('Who starts on Monday?')), { heading: main(page).getByRole('heading').first() });
    await visit(page, '/hr/people', words(page, /Mokoena/));
    await visit(page, '/hr/people/upload', main(page).locator('input[type="file"]').locator('xpath=ancestor::*[self::section or self::div][1]'));
    await visit(page, `/hr/people/${PID}`, words(page, 'Pieter van Wyk'));
    await visit(page, `/hr/people/${PID}/requests/${asked.request.request_id}`, words(page, /asked to change the bank account/), { heading: main(page).getByRole('heading').first() });
    await visit(page, '/hr/documents', words(page, /Naledi Dlamini/));
    await visit(page, `/hr/documents/${item.document_id}`, main(page).getByRole('button', { name: 'Accept document', exact: true }));
    await visit(page, '/hr/employees/new', main(page).getByRole('textbox').first());
    await visit(page, `/hr/employees/${[...docs.people.keys()][0]}`, words(page, /Sipho/));
  });
});

// ================================================================================================ AC-1, AC-2: the employee and the new starter

const MY_NOW = '2026-12-12T08:00:00.000Z';
type MeFx = { mine: MyDetailsFake; reqs: MyRequestsFake; modules: ModulesFake };
const meTest = base.extend<MeFx>({
  mine: [async ({ context }, use) => { const f = new MyDetailsFake(); await f.install(context); await use(f); }, { auto: true }],
  reqs: [async ({ page }, use) => { const f = new MyRequestsFake(); f.clock = MY_NOW; await f.install(page); await use(f); }, { auto: true }],
  modules: [async ({ context, cognito }, use) => { const f = new ModulesFake((e) => cognito!.subOf(e)); await f.install(context); await use(f); }, { auto: true }],
});

meTest.describe('NH-503 employee', () => {
  meTest.beforeEach(skipOnDev);
  meTest('AC-1 AC-2 My details and the change requests are dark and can be read', async ({ page, signIn, cognito, employee, modules, reqs }) => {
    await dark(page);
    reqs.requests = [mineOf({ request_id: myRid(1), request_type: 'bank_account' })];
    await signInTo(page, signIn, cognito, modules, employee, employee, /\/start$/);
    await page.clock.install({ time: new Date(MY_NOW) });
    await visit(page, '/me', words(page, /Bank account/));
    await visit(page, '/me/bank', main(page).getByRole('textbox').first());
    await visit(page, '/me/requests/new', main(page).getByRole('button').first());
    await visit(page, `/me/requests/${myRid(1)}`, words(page, /Cancel/));
  });
});

base.describe('NH-503 new starter', () => {
  base('AC-1 AC-2 The first-days screens are dark and can be read', async ({ page, signIn, employee, me }) => {
    await dark(page);
    await signIn.open();
    await signIn.signInAs(employee);
    await expect(page).toHaveURL(/\/start$/, { timeout: 20_000 });
    giveSteps(me!);
    await see(page, '/start', words(page, 'Declaration and consent')); // before the consent
    me!.people.set(employee.email, { ...me!.defaultPerson(employee.givenName), consents: { [VERSION]: '2026-11-16T06:42:00.000Z' }, step: 'DOCUMENTS' } as never);
    await visit(page, '/start', words(page, /of 4 complete/));
    await visit(page, '/start/privacy-notice', words(page, /personal information/i));
    await visit(page, '/start/onboarding', main(page).getByRole('heading', { level: 2 }));
    await visit(page, '/start/documents/matric', words(page, /PDF/));
  });
});

// ================================================================================================ AC-1 to AC-3: the Recruiter

const recFx = (a: Fx): Fx => a;

recordTest.describe('NH-503 Recruiter', () => {
  recordTest.beforeEach(skipOnDev);
  recordTest('AC-1 AC-2 Every hiring screen of a Recruiter is dark and can be read', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, offers }) => {
    await dark(page);
    await as(recFx({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, offers }));
    await page.goto('/hire');
    await see(page, new URL(page.url()).pathname, main(page).getByRole('heading').first());
    await visit(page, '/hire/roles', words(page, /Fleet controller/));
    await visit(page, '/hire/roles/new', main(page).getByRole('textbox').first());
    await visit(page, '/hire/pipeline?role=role-fleet&view=list', words(page, /Bongani/));
    // One role: with all roles the Board is off and the list is shown instead.
    await visit(page, '/hire/pipeline?role=role-fleet&view=board', main(page).locator('pp-pipeline-board').filter({ hasText: /Bongani/ }));
    await visit(page, '/hire/candidates', words(page, /Bongani/));
    await visit(page, '/hire/candidates/old-system', main(page).locator('h1'));
    interviews!.set('cand-bongani', [iv('iv-done', '2026-11-17T08:00:00.000Z', 'COMPLETED'), bookedIv('iv-next', '2026-11-24T08:00:00.000Z', { type: 'CULTURE_FIT' })]);
    await openRecord(page, 'cand-bongani');
    const tabs = main(page).getByRole('tab');
    await expect(tabs.first()).toBeVisible();
    for (const name of await tabs.allInnerTexts()) {
      await main(page).getByRole('tab', { name: name.trim(), exact: true }).click();
      await expect(main(page).getByRole('tab', { name: name.trim(), exact: true })).toHaveAttribute('aria-selected', 'true');
      await see(page, '/hire/candidates/cand-bongani', name.trim() === 'Overview' ? main(page).getByRole('heading', { name: 'Next step', exact: true }) : page.getByRole('tabpanel', { name: name.trim() }));
    }
    await visit(page, '/hire/offers', words(page, /Dineo Kruger|Kagiso Molefe/));
    await visit(page, `/hire/offers/new?candidate=${CAND.fresh}`, main(page).getByRole('textbox').first(), { heading: main(page).getByRole('heading').first() });
    await visit(page, `/hire/offers/${O.sent}`, words(page, /Kagiso Molefe/));
  });
});

flagsBase.describe('NH-503 Recruiter flags', () => {
  flagsBase.beforeEach(skipOnDev);
  flagsBase('AC-1 AC-2 Waiting for you and Why Batsi flagged this are dark and can be read', async ({ page, signIn, cognito, modules, hire, flags }) => {
    await dark(page);
    await recEnter(page, signIn, cognito, modules, hire, FlagPeople.recruiter);
    await visit(page, '/hire/waiting', main(page).getByRole('article'));
    await visit(page, `/hire/why/${tileId(FLAGS[0]!)}`, main(page).locator('dl'));
  });
});

// ================================================================================================ AC-1, AC-2: the hiring manager and the panel

managerBase.describe('NH-503 hiring manager', () => {
  managerBase.beforeEach(skipOnDev);
  managerBase('AC-1 AC-2 The hiring manager screens are dark and can be read', async ({ page, signIn, context, mgr, tiles }) => {
    await dark(page);
    const team = new TeamFake();
    team.teams.set(MGR.a.email, structuredClone(TEAM_A));
    await team.install(context);
    seedWorld(mgr!);
    tiles!.set(MGR.a, [FLAG.offer!.tile, FLAG.overTime!.tile]);
    await enterAs(page, signIn, MGR.a, '/hire/mine');
    await see(page, '/hire/mine', words(page, /Fleet|Mthembu|Ncube/));
    await visit(page, `/hire/mine/candidates/${MCAND.bongani}`, words(page, /Bongani/));
    await visit(page, `/hire/mine/why/${FLAG.offer!.tile.id}`, main(page).locator('dl'));
    await visit(page, '/team', main(page).locator('table, li').first());
  });
});

ownTest.describe('NH-503 panel member', () => {
  ownTest.beforeEach(skipOnDev);
  ownTest('AC-1 AC-2 The interview feedback page is dark and can be read', async ({ page, signIn, cognito, modules, hire, own }) => {
    await dark(page);
    own!.put({
      id: 'iv-own-1', company: 'A', first: 'Bongani', last: 'Mthembu', role: 'Fleet controller', type: 'TECHNICAL', at: '2026-11-18T07:00:00.000Z', status: 'SCHEDULED',
      snapshot: [{ key: 'forklift_safety', label: 'Forklift safety' }, { key: 'route_planning', label: 'Route planning' }],
      panel: [OwnPeople.manager.email], votes: new Map(), secret: { candidate_email: 'bongani.mthembu@example.test', phone: '082 555 0199' },
    });
    await recEnter(page, signIn, cognito, modules, hire, OwnPeople.manager);
    await visit(page, '/hire/feedback/iv-own-1', page.getByRole('slider').first());
  });
});

// ================================================================================================ AC-1 to AC-4: the Administrator

const PASSWORD = 'winter-protea-2026';
const ADMIN: FakeAccount = { email: 'nomsa.dlamini@kestrel-freight.co.za', givenName: 'Nomsa', familyName: 'Dlamini', groups: ['admin'] };
const ADMIN_LOGIN: Login = { email: ADMIN.email, givenName: ADMIN.givenName, password: PASSWORD };
const CARD = (colour: string | null): Card => ({
  details: { name: 'Kestrel Freight (Pty) Ltd', country: 'ZA', registration_number: null, address: '12 Dock Road, Cape Town, 8001', size: 'SMALL' },
  version: 3, colour, history: [{ kind: 'CREATED', at: '2026-12-01T06:00:00.000Z', how: 'onboarding_call' } as never],
});
const CARDS = (colour: string | null): Record<Company, Card> => ({ A: CARD(colour), B: { ...CARD(null), version: 0 } });

/** The Administrator's frame, signed in, with every stand-in the admin pages read. */
async function asAdmin(page: Page, context: BrowserContext, baseURL: string, cognito: CognitoFake, signIn: SignInPage, colour: string | null): Promise<void> {
  const origin = new URL(baseURL).origin;
  const sub = (e: string) => cognito.subOf(e);
  cognito.addAccount(ADMIN);
  const modules = new ModulesFake(sub);
  const setup = new SetUpFake(origin, sub);
  const users = new UsersFake(origin, sub);
  const req = new RequestsFake();
  const details = new DetailsFake(sub, CARDS(colour));
  const colours = new ColourFake(sub, CARDS(colour));
  const logos = new LogoFake(sub, colours);
  const batsi = new AdminSwitchFake(origin, sub);
  await modules.install(context);
  await setup.install(context);
  await users.install(context);
  await req.install(page, context);
  await details.install(context);
  await colours.install(context);
  await logos.install(context);
  await batsi.install(context);
  modules.answers.A = ['onboarding', 'recruitment'];
  for (const f of [modules, setup, users, batsi]) f.assign(ADMIN.email, 'A');
  users.people.A = [
    { id: 'p-nomsa', name: 'Nomsa Dlamini', email: ADMIN.email, roles: ['admin'], ticks: [], approve_offers: false, approve_offers_locked: false },
    { id: 'p-thandi', name: 'Thandi Mokoena', email: 'thandi.mokoena@kestrel-freight.co.za', roles: ['hr_staff'], ticks: ['perm-recruitment'], approve_offers: false, approve_offers_locked: false },
  ];
  users.hasRecruitment = () => true;
  for (const f of [details, colours, logos]) f.assign(ADMIN.email, 'A', 'Nomsa Dlamini');
  req.emails.set(ADMIN.email, 'A');
  const asked = request();
  req.put('A', asked, PID);
  req.asked.set(`${PID}/${asked.request.request_id}`, ASKED_BANK);
  await signIn.open();
  await signIn.signInAs(ADMIN_LOGIN);
  await expect(page).toHaveURL(/\/admin\//, { timeout: 20_000 });
}

base.describe('NH-503 Administrator', () => {
  base('AC-1 AC-2 The company pages are dark and can be read', async ({ page, context, baseURL, cognito, signIn }) => {
    await dark(page);
    await asAdmin(page, context, baseURL!, cognito!, signIn, null);
    await visit(page, '/admin/company', main(page).getByRole('heading', { name: 'Company details', exact: true }), { heading: main(page).getByRole('heading', { level: 1 }) });
    await visit(page, '/admin/logo-and-colour', words(page, /Light/));
    await visit(page, '/admin/users', words(page, /@/));
    await visit(page, '/admin/ask-batsi', main(page).getByRole('switch').or(main(page).getByRole('checkbox')));
    await visit(page, '/admin/set-up', main(page).getByRole('listitem'));
    await visit(page, '/admin/requests', words(page, /Thandi|Lerato|Mokoena/));
    await visit(page, `/admin/requests/${PID}/${request().request.request_id}`, words(page, /asked to change/), { heading: main(page).getByRole('heading').first() });
  });
});

type SetFx = { settings: SettingsFake };
const settingsTest = recBase.extend<SetFx>({
  // After `hire`: a route added later answers first, so /v1/config is this fake, not the harness's.
  settings: [async ({ context, cognito, modules, hire }, use) => { void hire; modules!.answers.B = ['onboarding', 'recruitment']; const f = new SettingsFake((e) => cognito!.subOf(e)); seedSettings(f); f.assign(SettingsPeople.adminA); await f.install(context); await use(f); }, { auto: true }],
});

settingsTest.describe('NH-503 recruitment settings', () => {
  settingsTest.beforeEach(skipOnDev);
  settingsTest('AC-1 AC-2 The eight recruitment settings pages are dark and can be read', async ({ page, signIn, cognito, modules, hire }) => {
    await dark(page);
    await recEnter(page, signIn, cognito, modules, hire, SettingsPeople.adminA);
    for (const p of [...SETTINGS.map((s) => s.path), 'flags']) {
      await visit(page, `/hire/settings/${p}`, main(page).locator('.pp-card').locator('input, select, textarea, table, [role="switch"], dd, li').filter({ visible: true }));
    }
  });
});

// ================================================================================================ AC-5: the parts themselves

base.describe('NH-503 the parts', () => {
  base('AC-5 The design system gallery is dark and every part can be read', async ({ page }) => {
    await dark(page);
    await visit(page, '/dev/design-system', page.locator('.pp-button').first(), { heading: page.locator('h1, h2').first(), showsLoading: true });
  });
});

// ================================================================================================ AC-6: the person check follows the pick

base.describe('NH-503 the person check', () => {
  const ROWS = [
    { device: 'light', saved: null, page: 'light' },
    { device: 'light', saved: 'light', page: 'light' },
    { device: 'light', saved: 'dark', page: 'dark' },
    { device: 'dark', saved: null, page: 'dark' },
    { device: 'dark', saved: 'light', page: 'light' },
    { device: 'dark', saved: 'dark', page: 'dark' },
  ] as const;
  for (const row of ROWS) {
    base(`AC-6 On a ${row.device} device with ${row.saved ? `"${row.saved}" picked` : 'nothing picked'}, the person check looks like our page (${row.page})`, async ({ page, context, baseURL }) => {
      await calm(page);
      await page.emulateMedia({ colorScheme: row.device, reducedMotion: 'reduce' });
      if (row.saved) await page.addInitScript((v) => localStorage.setItem('naleko-theme', v), row.saved);
      const origin = new URL(baseURL!).origin;
      await openDoor(context, origin);
      await new SignUpFake(origin).install(context);
      await new PersonCheckFake().install(context);
      await page.goto('/get-started');
      await expect(page.locator('[data-person-check-widget]'), 'the box is drawn once').toHaveCount(1, { timeout: 30_000 });
      expect(await page.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches), `the browser reports a ${row.device} device`).toBe(row.device === 'dark');
      await expect.poll(() => tone(page), { message: `our page is ${row.page}` }).toBe(row.page);
      const told = await page.evaluate(() => (window as unknown as { personCheckTold?: string[] }).personCheckTold ?? []);
      expect(told, 'the box is drawn once').toHaveLength(1);
      const opts = JSON.parse(told[0]!) as { theme?: string };
      const word = opts.theme ?? 'auto';
      if (!row.saved) expect(word, 'with nothing picked the box is left to follow the device').toBe('auto');
      expect(word === 'auto' ? row.device : word, 'the box ends up in the same look as our page').toBe(row.page);
      expect(told[0], 'the box is told no name and no email address').not.toMatch(/@|"(email|name|user|cData)"/i);
    });
  }
});

// ================================================================================================ AC-3: what opens on top

/** Judges one thing open on top of the page: its words with axe, the whole page for pale patches. */
const onTop = (page: Page, name: string, box: string, heading: Locator) => judge(page, name, { within: box, heading });
const DRAWER = '.pp-drawer[role="dialog"]';

hrTest.describe('NH-503 on top: HR', () => {
  hrTest.beforeEach(skipOnDev);
  hrTest('AC-3 The account menu and the Ask Batsi panel with a table and a chart are dark and can be read', async ({ page, signIn, cognito, hr, modules, chat }) => {
    await dark(page);
    modules.answers.A = ['onboarding', 'recruitment'];
    chat.reply = () => ({
      message: 'Here they are.',
      blocks: [
        { kind: 'text', text: 'Here they are.' },
        { kind: 'table', columns: [{ key: 'name', label: 'Employee' }, { key: 'step', label: 'Step' }], rows: [{ cells: { name: 'Lerato Molefe', step: 'Documents' } }, { cells: { name: 'Sipho Dube', step: 'In review' } }] },
        { kind: 'chart', type: 'bar', title: 'People by step', bars: [{ label: 'Invited', value: 3 }, { label: 'Documents', value: 5 }, { label: 'Verified', value: 1 }] },
      ],
    });
    await signInTo(page, signIn, cognito, modules, hr, hr, /\/hr$/);

    await avatarButton(page).click();
    const menu = page.getByRole('menu');
    await expect(menu).toBeVisible();
    await onTop(page, 'the account menu', '[role="menu"]', menu.getByRole('menuitem').first());
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);

    await page.getByRole('button', { name: 'Ask Batsi', exact: true }).click();
    const panel = page.getByRole('dialog', { name: 'Ask Batsi' }).or(page.getByRole('complementary', { name: 'Ask Batsi' })).first();
    await expect(panel).toBeVisible();
    const box = panel.getByRole('textbox').first();
    await box.fill('Who is still onboarding?');
    await box.press('Enter');
    await expect(panel.getByText('People by step').first(), 'the chart is drawn').toBeVisible();
    await expect(panel.getByRole('table').first(), 'the table is drawn').toBeVisible();
    await panel.evaluate((el) => el.setAttribute('data-nh503-panel', ''));
    await onTop(page, 'the Ask Batsi panel', '[data-nh503-panel]', panel.getByRole('heading').first());
    // axe cannot tell about the chart's own words, so they are measured here.
    expect(await faint(panel.locator('figure figcaption, figure [aria-hidden="true"] span:not(:has(*))').filter({ hasText: /\S/ })), 'the chart: words nobody can read in dark').toEqual([]);
  });
});

meTest.describe('NH-503 on top: employee', () => {
  meTest.beforeEach(skipOnDev);
  meTest('AC-3 An "are you sure" dialog is dark and can be read', async ({ page, signIn, cognito, employee, modules, reqs }) => {
    await dark(page);
    reqs.requests = [mineOf({ request_id: myRid(1), request_type: 'bank_account' })];
    await signInTo(page, signIn, cognito, modules, employee, employee, /\/start$/);
    await page.clock.install({ time: new Date(MY_NOW) });
    await page.goto('/me');
    await page.getByRole('button', { name: 'Cancel request', exact: true }).first().click();
    const ask = page.getByRole('dialog', { name: 'Cancel this request?' }).or(page.getByRole('alertdialog', { name: 'Cancel this request?' })).first();
    await expect(ask).toBeVisible();
    await ask.evaluate((el) => el.setAttribute('data-nh503-ask', ''));
    await onTop(page, 'the "are you sure" dialog', '[data-nh503-ask]', ask.getByRole('heading').first());
  });
});

recordTest.describe('NH-503 on top: Recruiter', () => {
  recordTest.beforeEach(skipOnDev);
  recordTest('AC-3 Schedule an interview, its list of choices, its calendar and time list are dark and can be read', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, offers }) => {
    await dark(page);
    await as(recFx({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, scores, offers }));
    interviews!.set('cand-bongani', [iv('iv-done', '2026-11-17T08:00:00.000Z', 'COMPLETED')]);
    await openRecord(page, 'cand-bongani');
    await main(page).getByRole('tab', { name: 'Interviews', exact: true }).click();
    const drawer = await openSchedule(page);
    const title = drawer.getByRole('heading').first();
    await onTop(page, 'the Schedule an interview drawer', DRAWER, title);

    const people = field(drawer, SW.panel);
    await people.click();
    const list = page.getByRole('listbox');
    await expect(list.getByRole('option').first()).toBeVisible();
    await onTop(page, 'a list of choices', '[role="listbox"]', list.getByRole('option').first());
    await people.click();
    await expect(list).toHaveCount(0);

    await openPanel(drawer);
    await expect(timeList(page).getByRole('option').first()).toBeVisible();
    await onTop(page, 'the calendar and the time list', '.pp-date-picker__panel', title);
  });
});

// ================================================================================================ AC-4: with a company colour

async function coloured(context: BrowserContext, cognito: CognitoFake, who: { email: string }): Promise<void> {
  const colours = new ColourFake((e) => cognito.subOf(e), CARDS(TEAL));
  await colours.install(context);
  colours.assign(who.email, 'A', 'Nomsa Dlamini');
}
/** The main button wears the company's dark shade, not the standard violet. */
async function expectCompanyButton(page: Page, where: string): Promise<void> {
  const button = main(page).locator('.pp-button--primary:visible:enabled').first();
  await expect(button, `${where}: a main button`).toBeVisible();
  await page.mouse.move(0, 0);
  await expect.poll(() => button.evaluate((el) => getComputedStyle(el).backgroundColor), { message: `${where}: the main button has the company's dark shade` }).toBe(rgb(SHADES[TEAL]!.dark['bold']!));
}

recBase.describe('NH-503 company colour: hiring', () => {
  recBase.beforeEach(skipOnDev);
  recBase('AC-4 Today and Candidates in a company colour are dark and can be read', async ({ page, context, signIn, cognito, modules, hire }) => {
    await dark(page);
    await coloured(context, cognito!, WHO.recruiterA);
    await recEnter(page, signIn, cognito, modules, hire, WHO.recruiterA);
    await see(page, '/hr', main(page).getByRole('heading', { level: 1 }));
    await visit(page, '/hire/candidates', words(page, /Bongani/));
    await expectCompanyButton(page, '/hire/candidates');
    // A screen with links, so that the company's link shade is read too (the two above have none).
    await visit(page, '/hire/roles', main(page).getByRole('link').first());
  });
});

base.describe('NH-503 company colour: Administrator', () => {
  base('AC-4 Logo and colour in a company colour is dark and can be read', async ({ page, context, baseURL, cognito, signIn }) => {
    await dark(page);
    await asAdmin(page, context, baseURL!, cognito!, signIn, TEAL);
    await visit(page, '/admin/logo-and-colour', words(page, /Light/));
    await expectCompanyButton(page, '/admin/logo-and-colour');
  });
});
