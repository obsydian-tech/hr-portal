import type { Locator, Page } from '@playwright/test';
import type { CognitoFake, FakeAccount } from './support/cognito-fake';
import { DocumentsFake, storedEmployee, type FakePerson } from './support/documents-fake';
import { FAKE, ON_DEV, avatarButton, expect, expectNoSession, test as base, type Login, type SignInPage } from './support/fixtures';
import { ModulesFake } from './support/mod-02/modules-fake';
import { PeopleFake } from './support/nh-369/people-fake';
import { RecordFake, answer } from './support/nh-370/record-fake';
import { EditFake } from './support/nh-371-page/edit-fake';
import { MyDetailsFake } from './support/nh-372/me-fake';
import { RequestsFake, request } from './support/nh-373-hr/requests-fake';
import { MyRequestsFake, mineOf } from './support/nh-373-me/requests-fake';
import { ColourFake, type Card as ColourCard } from './support/nh-392/colour-fake';
import { DocumentFake, type FakeDocument } from './support/onb-15/document-fake';
import { InviteFake } from './support/onb-18/invite-fake';
import { RegistrationFake, threePartners } from './support/onb-03/registration-fake';
import { VERSION } from './support/onb-05/notice';
import { forgetSignIn } from './support/sign-in-again';
import { PauseFake, Traffic, W, inReach, markTokens, off, refreshes } from './support/nh-395-page/world';
import { COLOUR, MyCompany, OTHER_403, PAUSED, SERVER_500, cognitoKeys, refuse, rgbOf, signOutHere, type Refusal } from './support/nh-412/world';
import { typePassword } from './support/nh-558/password'; // NH-558: a bank change asks for the password first

/**
 * NH-412 (MT-09 screens follow-up), lock nh-412: a paused company's leftover buttons and messages, and two sign-in notes.
 * Spec: onboarding-cards/specs/NH-412.md (draft 2, spec check passed round 2: NH-412-spec-check.md, C-1 to C-6, A-1, A-2).
 * Words: only W-395.1 (staff) and W-395.2 (employee), as approved for NH-395 (spec NH-395.md section 7, rule 7a); no new words.
 * Card notes: cards/nh-412.md.
 *
 * Every test opens the app at 1280 and 390 (AC-6 at 390 only) against stand-ins: the NH-395 step B world (support/nh-395-page,
 * locked: "my company" paused or not, the paused mark in the Cognito stand-in's tokens, the traffic log, `off` and `inReach`),
 * the earlier cards' stand-ins for each page (document ONB-15, invite ONB-18, registration ONB-03, record NH-370/371, requests
 * NH-373, My details NH-372, start ONB-05/06, Logo and colour NH-392), and support/nh-412/world.ts (a colour per company on
 * "my company", a refused write, the Cognito library's storage keys, sign out from the account menu). A write refused because the
 * company was paused gets the server's own answer, 403 { error: "Company paused" } (NH-395 step A, D-395.2).
 * No dev test (spec: screens only; the server's refusal is proven by NH-395 AC-A13). Company names are test data and never Sunbird
 * Bakery (NH-411). Nothing here calls AWS, Bedrock or any paid AI.
 */
type Fixtures = {
  pause: PauseFake | null; traffic: Traffic; list: RegistrationFake | null; docs: DocumentsFake | null; people: PeopleFake | null; rec: RecordFake | null;
  edit: EditFake | null; req: RequestsFake | null; modules: ModulesFake | null; mine: MyDetailsFake | null; doc: DocumentFake | null; inv: InviteFake | null;
};
const test = base.extend<Fixtures>({
  list: [async ({ context, baseURL }, use) => { if (ON_DEV) return use(null); const f = new RegistrationFake(new URL(baseURL!).origin); await f.install(context); await use(f); }, { auto: true }],
  docs: [async ({ context, baseURL }, use) => { if (ON_DEV) return use(null); const f = new DocumentsFake(new URL(baseURL!).origin); await f.install(context); await use(f); }, { auto: true }],
  rec: [async ({ context }, use) => { if (ON_DEV) return use(null); const f = new RecordFake(); await f.install(context); await use(f); }, { auto: true }],
  people: [async ({ context }, use) => { if (ON_DEV) return use(null); const f = new PeopleFake(); await f.install(context); await use(f); }, { auto: true }],
  edit: [async ({ context, rec, people }, use) => { if (ON_DEV || !rec || !people) return use(null); const f = new EditFake(rec); await f.install(context); await use(f); }, { auto: true }],
  req: [async ({ page, context }, use) => { if (ON_DEV) return use(null); const f = new RequestsFake(); await f.install(page, context); await use(f); }, { auto: true }],
  modules: [async ({ context, cognito }, use) => { if (ON_DEV) return use(null); const f = new ModulesFake((e) => cognito!.subOf(e)); await f.install(context); await use(f); }, { auto: true }],
  mine: [async ({ context }, use) => { if (ON_DEV) return use(null); const f = new MyDetailsFake(); await f.install(context); await use(f); }, { auto: true }],
  doc: [async ({ context, baseURL }, use) => { if (ON_DEV) return use(null); const f = new DocumentFake(new URL(baseURL!).origin); await f.install(context); await use(f); }, { auto: true }],
  inv: [async ({ context, baseURL }, use) => { if (ON_DEV) return use(null); const f = new InviteFake(new URL(baseURL!).origin); await f.install(context); await use(f); }, { auto: true }],
  pause: [async ({ page, cognito }, use) => { if (ON_DEV) return use(null); const f = new PauseFake((e) => cognito!.subOf(e)); await f.install(page); await use(f); }, { auto: true }],
  traffic: [async ({ context }, use) => { const t = new Traffic(); t.track(context); await use(t); }, { auto: true }],
});
test.beforeEach(() => test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the stand-ins (no dev test on this card).'));
test.use({ actionTimeout: 15_000 });

// ---------------------------------------------------------------- the people (test data, cards/nh-412.md T-412.1)
const PASSWORD = 'winter-protea-2026';
const KESTREL = 'kestrel-freight.co.za';
type Who = FakeAccount & { lands: RegExp };
const P = {
  hr: { ...FAKE.hr, lands: /\/hr$/ } as Who,
  hrB: { email: 'lindiwe.zulu@umoya-water.co.za', givenName: 'Lindiwe', familyName: 'Zulu', groups: ['hr_staff'], lands: /\/hr$/ } as Who,
  admin: { email: `nomsa.dlamini@${KESTREL}`, givenName: 'Nomsa', familyName: 'Dlamini', groups: ['admin'], lands: /\/admin\/ask-batsi$/ } as Who,
  employee: { ...FAKE.employee, lands: /\/start$/ } as Who,
};
const login = (w: Who): Login => ({ email: w.email, password: PASSWORD, givenName: w.givenName });
const A_MODULES = ['onboarding', 'recruitment', 'ask_batsi'];
const NAME = { A: 'Kestrel Freight (Pty) Ltd', B: 'Umoya Water Co' };

type S = { page: Page; signIn: SignInPage; cognito: CognitoFake | null; pause: PauseFake | null; modules: ModulesFake | null };

/** Pauses or lifts company A everywhere the app can see it: "my company", and the modules read (a paused company has none). */
function setPaused(s: S, paused: boolean): void {
  s.pause!.answers.A.paused = paused;
  s.modules!.answers.A = paused ? [] : [...A_MODULES];
}
/** The tokens agree with the company: each carries the paused mark while its person's company is paused when it is issued. */
const tokensFollowCompany = (s: S) => markTokens(s.cognito!, (email) => s.pause!.pausedFor(email));
function know(s: S, who: Who, company: 'A' | 'B'): void {
  if (s.cognito!.subOf(who.email) === undefined) s.cognito!.addAccount(who);
  s.pause!.assign(who.email, company);
  s.modules!.assign(who.email, company);
}
async function enter(s: S, who: Who, company: 'A' | 'B' = 'A'): Promise<void> {
  know(s, who, company);
  await s.signIn.open();
  await s.signIn.signInAs(login(who));
  await expect(s.page).toHaveURL(who.lands, { timeout: 20_000 });
}
const leave = (s: S) => forgetSignIn(s.page);
/** A page of the app, drawn (a heading in its main part has words) and quiet. */
async function visit(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await expect(page.locator('main').getByRole('heading').first()).not.toHaveText('', { timeout: 15_000 });
  await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => undefined);
  await page.waitForTimeout(300);
}

const main = (page: Page) => page.locator('main');
const isPhone = (page: Page) => (page.viewportSize()?.width ?? 1280) < 768;
const staffBanner = (page: Page) => page.locator('pp-banner').filter({ hasText: W.staff });
const employeeNotice = (page: Page) => main(page).locator('pp-inline-message.pp-inline-message--warning').filter({ hasText: W.employee });
/** The server's words for a pause must never reach the screen (case as the server writes them). */
const RAW = /Company paused/;
const exact = (page: Page, text: string) => page.getByText(text, { exact: true });

/** After a write refused because the company was paused: the staff notice, never the employee one, never the server's words. */
async function expectStaffPaused(page: Page, where: string): Promise<void> {
  await expect(staffBanner(page), `${where}: W-395.1 shows`).toHaveCount(1, { timeout: 10_000 });
  await expect(staffBanner(page), `${where}: exactly W-395.1`).toHaveText(W.staff, { useInnerText: true });
  await expect(staffBanner(page), `${where}: the staff notice is visible`).toBeVisible();
  await expect(page.getByText(W.employee), `${where}: never the employee notice`).toHaveCount(0);
  await expect(page.getByText(RAW), `${where}: the words "Company paused" are nowhere on screen`).toHaveCount(0);
}
/** After a write refused because the company was paused: the employee notice, never the staff one, never the server's words. */
async function expectEmployeePaused(page: Page, where: string): Promise<void> {
  await expect(employeeNotice(page), `${where}: W-395.2 shows`).toHaveCount(1, { timeout: 10_000 });
  await expect(employeeNotice(page), `${where}: exactly W-395.2`).toHaveText(W.employee, { useInnerText: true });
  await expect(employeeNotice(page), `${where}: the employee notice is visible`).toBeVisible();
  await expect(page.getByText(W.staff), `${where}: never the staff notice`).toHaveCount(0);
  await expect(page.getByText(RAW), `${where}: the words "Company paused" are nowhere on screen`).toHaveCount(0);
}
/** Another refusal: no notice of either kind (the page keeps its own answer, checked by the caller). */
async function expectNoNotice(page: Page, where: string): Promise<void> {
  await page.waitForTimeout(300);
  await expect(page.getByText(W.staff), `${where}: no staff notice`).toHaveCount(0);
  await expect(page.getByText(W.employee), `${where}: no employee notice`).toHaveCount(0);
}
const ANSWERS: Array<[string, Refusal]> = [['403 "Company paused"', PAUSED], ['another 403', OTHER_403], ['a 500', SERVER_500]];

// ---------------------------------------------------------------- the pages' worlds
// The record and request pages (NH-370, NH-371, NH-373 step D).
const PID = 'p-lerato';
const REQ = 'req_0b9a4f3e-6c1d-4e2a-9f7b-2d5c8e1a7b41';
const HELD = { id_number: { held: true, last4: '2088' }, tax_number: { held: true, last4: '7890' }, bank_account: { held: true, last4: '4417' }, salary: { held: true, currency: 'ZAR' } };
function records(rec: RecordFake, req: RequestsFake, people: PeopleFake): void {
  rec.records.set(PID, answer({ person: { person_id: PID, first_name: 'Lerato', last_name: 'Khumalo', preferred_name: null, status: 'ACTIVE' } as any, hidden: HELD }));
  people.people = [{ person_id: PID, first_name: 'Lerato', last_name: 'Khumalo', status: 'ACTIVE', job_title: 'Dispatch clerk', department: 'Operations', manager_name: null, start_date: '2025-03-01' } as any];
  req.put('A', request({ request: { request_id: REQ } as any }), PID);
  req.asked.set(`${PID}/${REQ}`, { bank: 'Capitec', branch: '470010', type: 'Savings', account_number: '1234569035' });
}
const RECORD_JOB = `/hr/people/${PID}?tab=job`;
const REQUEST = `/hr/people/${PID}/requests/${REQ}`;
const FAILED = 'This could not be saved. Your changes are still here. Try again.';

// One document for HR to decide (ONB-15): Batsi has read it, nobody has decided.
const DOC_ID = 'doc_1766000000412';
const DOC: FakeDocument = {
  document_id: DOC_ID,
  employee: { employee_id: 'EMP-4120001', first_name: 'Naledi', last_name: 'Dlamini', id_number_last4: '0876' },
  document_type: 'BANK_CONFIRMATION',
  file_name: 'bank-letter.pdf',
  uploaded_at: '2026-12-15T08:00:00Z',
  ocr_status: 'MANUAL_REVIEW',
  ocr_completed_at: '2026-12-15T08:02:00Z',
  verification: { confidence: 62, read: { account_holder: 'MS N DLAMINI', bank_name: 'Ubuntu Mutual Bank', account_number: '62845519023', branch_code: '250655', account_type: 'Cheque' } },
};
const DOC_PAGE = `/hr/documents/${DOC_ID}`;
const NOT_DECIDED = 'Your choice could not be saved. Try again.';

// An Invited person on the old employee page (ONB-18).
function invited(): FakePerson {
  return { employee: storedEmployee({ first_name: 'Ayanda', last_name: 'Zulu', email: 'ayanda.zulu@example.com', stage: 'INVITED', job_title: 'Bookkeeper', department: 'Finance' }), documents: [] };
}
const NOT_SENT = 'The welcome email was not sent.';

// The register form, opened by its address on step 4 with a draft (ONB-03, ONB-05: the draft lives in the tab's session storage).
const DRAFT = { step: 4, firstName: 'Ayanda', middleName: '', lastName: 'Zulu', email: 'ayanda.zulu@example.com', phone: '082 555 0142', department: 'Operations', jobTitle: 'Dispatch clerk', startDate: '2026-12-01', offerDate: '', partnerId: 'AS00002' };
const NOT_REGISTERED = 'Registering did not work. Your answers are kept.';
async function openRegister(page: Page, list: RegistrationFake): Promise<void> {
  list.partners = threePartners(P.hr.email);
  await page.evaluate((d) => sessionStorage.setItem('naleko.registration.draft', JSON.stringify(d)), DRAFT);
  await visit(page, '/hr/employees/new');
  await expect(main(page).getByRole('heading', { name: 'Assigned HR partner', exact: true }), 'the register form is on its last step').toBeVisible();
}

// The employee's start pages (ONB-05, ONB-06).
const accepted = { firstName: P.employee.givenName, company: NAME.A, department: 'Operations', startDate: '2026-12-01', consents: { [VERSION]: '2026-11-16T06:42:00.000Z' } };
const UPLOAD = '/start/documents/national-id';
const OFFLINE = "We can't connect right now. Check your connection and try again.";

// The Logo and colour page (NH-392).
async function colourPage(s: S & { context: any }): Promise<ColourFake> {
  const card = (name: string): ColourCard => ({ details: { name, country: 'ZA', registration_number: null, address: '12 Dock Road, Cape Town, 8001', size: 'SMALL' }, version: 2, history: [], colour: '00668D' }) as ColourCard;
  const f = new ColourFake((e) => s.cognito!.subOf(e), { A: card(NAME.A), B: card(NAME.B) });
  await f.install(s.context);
  f.assign(P.admin.email, 'A');
  return f;
}

/** The controls this card switches off, found the same way when off (AC-1, AC-2) and on (AC-5), so a wrong name fails AC-5. */
const C = {
  accept: (page: Page) => main(page).getByRole('button', { name: 'Accept document', exact: true }),
  askNew: (page: Page) => main(page).getByRole('button', { name: 'Ask for a new one', exact: true }),
  reason: (page: Page) => main(page).getByRole('textbox', { name: 'Reason', exact: true }),
  resend: (page: Page) => main(page).getByRole('button', { name: 'Resend link', exact: true }),
  register: (page: Page) => main(page).getByRole('button', { name: `Register ${DRAFT.firstName}`, exact: true }),
  tryAgain: (page: Page) => main(page).getByRole('button', { name: 'Try again', exact: true }),
  cancelRequest: (page: Page) => main(page).locator('pp-request-card').getByRole('button', { name: 'Cancel request', exact: true }),
  confirmCancel: (page: Page) => page.getByRole('dialog').getByRole('button', { name: 'Cancel request', exact: true }),
  changeJob: (page: Page) => main(page).getByRole('button', { name: 'Change job', exact: true }),
  approve: (page: Page) => main(page).locator('pp-request-card').getByRole('button', { name: 'Approve', exact: true }),
  decline: (page: Page) => main(page).locator('pp-request-card').getByRole('button', { name: 'Decline', exact: true }),
  editContact: (page: Page) => main(page).getByRole('button', { name: 'Edit contact', exact: true }),
  edits: (page: Page) => main(page).getByRole('button', { name: /^Edit\b/ }),
  consent: (page: Page) => main(page).getByRole('button', { name: 'Accept and continue', exact: true }),
  tick: (page: Page) => main(page).getByRole('checkbox', { name: /^I have read and agree/ }),
  choose: (page: Page) => main(page).locator('input[type="file"]'),
  saveColour: (page: Page) => main(page).getByRole('button', { name: 'Save accent colour', exact: true }),
  resetColour: (page: Page) => main(page).getByRole('button', { name: 'Use the standard colour', exact: true }),
};
const drawer = (page: Page) => page.getByRole('dialog', { name: 'Change job' });
const PDF = { name: 'my-id.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n% nh-412 test file\n') };

// ================================================================ AC-1: buttons off while paused
test.describe('NH-412: buttons still on while paused (1280 and 390)', () => {
  test('AC-1 HR, paused: on a document page "Accept document" and "Ask for a new one" are off; on the old employee page "Resend link" is off; the register form opened by its address shows W-395.1 and "Register {first name}" is off; a forced press sends no write and goes nowhere', async ({ page, signIn, cognito, pause, modules, doc, docs, inv, list, traffic }) => {
    test.setTimeout(180_000);
    const s: S = { page, signIn, cognito, pause, modules };
    tokensFollowCompany(s);
    setPaused(s, true);
    doc!.add(DOC);
    const person = invited();
    docs!.add(person);
    inv!.set(person.employee.employee_id, { status: 'ok', sentAt: '2026-12-14T12:32:00.000Z', expiresAt: '2026-12-21T12:32:00.000Z', sentTo: person.employee.email });
    await enter(s, P.hr);

    await visit(page, DOC_PAGE);
    await expect(main(page).getByRole('heading', { name: 'Uploaded document', exact: true }), 'the document page is drawn').toBeVisible();
    await expect(main(page).getByRole('button', { name: 'Open document', exact: true }), 'looking stays: Open document is on').toBeEnabled();
    await off(page, traffic, C.accept(page), 'document: Accept document');
    await off(page, traffic, C.askNew(page), 'document: Ask for a new one');
    await expect(C.reason(page), 'document: no reason box opened').toHaveCount(0);
    expect(doc!.decisions(), 'document: no decision sent').toEqual([]);

    await visit(page, `/hr/employees/${person.employee.employee_id}`);
    await expect(main(page).getByRole('heading', { name: 'Invite link', exact: true }), 'the old employee page shows the invite link').toBeVisible();
    await off(page, traffic, C.resend(page), 'old employee page: Resend link');
    expect(inv!.posts(), 'no resend sent').toEqual([]);

    await openRegister(page, list!);
    await expectStaffPaused(page, 'register form opened by its address');
    await expect(C.register(page), 'register: the button is drawn').toHaveCount(1);
    await off(page, traffic, C.register(page), `register: Register ${DRAFT.firstName}`);
    expect(list!.posts, 'register: nothing registered').toEqual([]);
    expect(traffic.writes().map((r) => `${r.method} ${r.path}`), 'nothing that changes anything was sent').toEqual([]);
  });

  test('AC-1 Employee, paused: on My details "Cancel request" on a waiting request is off or not drawn, "View" stays; a forced press opens nothing and sends nothing', async ({ page, signIn, cognito, pause, modules, traffic }) => {
    test.setTimeout(120_000);
    const s: S = { page, signIn, cognito, pause, modules };
    tokensFollowCompany(s);
    setPaused(s, true);
    const mine = new MyRequestsFake();
    mine.requests = [mineOf()];
    await mine.install(page);
    await enter(s, P.employee);
    await visit(page, '/me');
    const card = main(page).locator('pp-request-card');
    await expect(card, 'My details shows the waiting request').toHaveCount(1);
    await expect(card.getByRole('button', { name: 'View', exact: true }), 'View stays on').toBeEnabled();
    await off(page, traffic, C.cancelRequest(page), 'My details: Cancel request');
    await expect(page.getByRole('dialog'), 'no "Cancel this request?" question').toHaveCount(0);
    expect(mine.of('cancel'), 'no cancel sent').toEqual([]);
    expect(traffic.writes().map((r) => `${r.method} ${r.path}`), 'nothing that changes anything was sent').toEqual([]);
  });
});

// ================================================================ AC-2: a write refused because the company was paused
test.describe('NH-412: the right message when a write is refused (1280 and 390)', () => {
  test('AC-2 Change job: 403 "Company paused" shows W-395.1, not the drawer\'s failure line, and Change job is then off; another 403 and a 500 keep "This could not be saved."', async ({ page, signIn, cognito, pause, modules, rec, req, people, traffic }) => {
    test.setTimeout(180_000);
    const s: S = { page, signIn, cognito, pause, modules };
    tokensFollowCompany(s);
    setPaused(s, false);
    records(rec!, req!, people!);
    await enter(s, P.hr);
    for (const [what, ans] of ANSWERS) {
      await visit(page, RECORD_JOB);
      await expectNoNotice(page, `Change job, before (${what})`);
      const r = await refuse(page, 'POST', /\/v1\/people\/p-lerato\/job-changes$/, ans);
      await C.changeJob(page).click();
      const d = drawer(page);
      await d.getByLabel('Job title', { exact: true }).fill('Senior dispatch clerk');
      await d.getByRole('button', { name: 'Save', exact: true }).click();
      await expect.poll(r.count, { message: `Change job (${what}): the save was sent` }).toBe(1);
      if (ans === PAUSED) {
        await expectStaffPaused(page, 'Change job');
        await expect(exact(page, FAILED), 'Change job: not the failure line').toHaveCount(0);
        if (await d.isVisible()) await off(page, traffic, d.getByRole('button', { name: 'Save', exact: true }), 'Change job: the drawer\'s Save');
        await page.keyboard.press('Escape');
        await expect(d, 'the drawer closes').toHaveCount(0);
        await off(page, traffic, C.changeJob(page), 'Change job, after the refusal');
      } else {
        await expect(d.getByText(FAILED, { exact: true }), `Change job (${what}): the failure line, as today`).toBeVisible();
        await expectNoNotice(page, `Change job (${what})`);
      }
      await r.stop();
    }
  });

  test('AC-2 A change request: Approve and Decline answered 403 "Company paused" show W-395.1, not the card\'s failure line, and both are then off; another 403 and a 500 keep the failure line', async ({ page, signIn, cognito, pause, modules, rec, req, people, traffic }) => {
    test.setTimeout(240_000);
    const s: S = { page, signIn, cognito, pause, modules };
    tokensFollowCompany(s);
    setPaused(s, false);
    records(rec!, req!, people!);
    await enter(s, P.hr);
    for (const how of ['Approve', 'Decline'] as const) {
      for (const [what, ans] of ANSWERS) {
        await visit(page, REQUEST);
        await expect(C.approve(page), 'the request card is drawn').toBeVisible();
        await expectNoNotice(page, `${how}, before (${what})`);
        const r = await refuse(page, 'POST', /\/requests\/[^/]+\/decide$/, ans);
        if (how === 'Decline') {
          await main(page).locator('pp-request-card').getByLabel('Reason, if you decline', { exact: true }).fill('The letter is for another account.');
          await C.decline(page).click();
        } else { await C.approve(page).click(); await typePassword(page, 'hr'); } // NH-558
        await expect.poll(r.count, { message: `${how} (${what}): the decision was sent` }).toBe(1);
        if (ans === PAUSED) {
          await expectStaffPaused(page, how);
          await expect(exact(page, FAILED), `${how}: not the card's failure line`).toHaveCount(0);
          await off(page, traffic, C.approve(page), `${how}: Approve, after the refusal`);
          await off(page, traffic, C.decline(page), `${how}: Decline, after the refusal`);
        } else {
          await expect(main(page).locator('pp-request-card').getByText(FAILED, { exact: true }), `${how} (${what}): the card's failure line, as today`).toBeVisible();
          await expectNoNotice(page, `${how} (${what})`);
        }
        await r.stop();
      }
    }
  });

  test('AC-2 A document decision: "Ask for a new one" answered 403 "Company paused" shows W-395.1, not "Your choice could not be saved.", and the decision buttons are then off; another 403 and a 500 keep that line', async ({ page, signIn, cognito, pause, modules, doc, traffic }) => {
    test.setTimeout(180_000);
    const s: S = { page, signIn, cognito, pause, modules };
    tokensFollowCompany(s);
    setPaused(s, false);
    doc!.add(DOC);
    await enter(s, P.hr);
    for (const [what, ans] of ANSWERS) {
      await visit(page, DOC_PAGE);
      await expectNoNotice(page, `document, before (${what})`);
      const r = await refuse(page, 'PATCH', /\/v1\/verifications\/[^/]+\/review$/, ans);
      await C.askNew(page).click();
      await C.reason(page).fill('The letter is not dated.');
      await C.askNew(page).click();
      await expect.poll(r.count, { message: `document (${what}): the decision was sent` }).toBe(1);
      if (ans === PAUSED) {
        await expectStaffPaused(page, 'document decision');
        await expect(exact(page, NOT_DECIDED), 'document: not its failure line').toHaveCount(0);
        await off(page, traffic, C.askNew(page), 'document: Ask for a new one, after the refusal');
        await off(page, traffic, C.accept(page), 'document: Accept document, after the refusal');
      } else {
        await expect(exact(page, NOT_DECIDED), `document (${what}): its failure line, as today`).toBeVisible();
        await expectNoNotice(page, `document (${what})`);
      }
      await r.stop();
    }
  });

  test('AC-2 Resend link: 403 "Company paused" shows W-395.1, not "The welcome email was not sent.", and Resend link is then off; another 403 and a 500 keep that line', async ({ page, signIn, cognito, pause, modules, docs, inv, traffic }) => {
    test.setTimeout(180_000);
    const s: S = { page, signIn, cognito, pause, modules };
    tokensFollowCompany(s);
    setPaused(s, false);
    const person = invited();
    docs!.add(person);
    inv!.set(person.employee.employee_id, { status: 'ok', sentAt: '2026-12-14T12:32:00.000Z', expiresAt: '2026-12-21T12:32:00.000Z', sentTo: person.employee.email });
    await enter(s, P.hr);
    for (const [what, ans] of ANSWERS) {
      await visit(page, `/hr/employees/${person.employee.employee_id}`);
      await expectNoNotice(page, `Resend, before (${what})`);
      const r = await refuse(page, 'POST', /\/v1\/employees\/[^/]+\/invite$/, ans);
      await C.resend(page).click();
      await expect.poll(r.count, { message: `Resend (${what}): sent` }).toBe(1);
      if (ans === PAUSED) {
        await expectStaffPaused(page, 'Resend link');
        await expect(exact(page, NOT_SENT), 'Resend: not the not-sent line').toHaveCount(0);
        await off(page, traffic, C.resend(page), 'Resend link, after the refusal');
      } else {
        await expect(exact(page, NOT_SENT), `Resend (${what}): the not-sent line, as today`).toBeVisible();
        await expectNoNotice(page, `Resend (${what})`);
      }
      await r.stop();
    }
  });

  test('AC-2 Register: "Register {first name}" answered 403 "Company paused" shows W-395.1, not "Registering did not work.", and the button and its Try again are then off; another 403 and a 500 keep that message', async ({ page, signIn, cognito, pause, modules, list, traffic }) => {
    test.setTimeout(180_000);
    const s: S = { page, signIn, cognito, pause, modules };
    tokensFollowCompany(s);
    setPaused(s, false);
    await enter(s, P.hr);
    for (const [what, ans] of ANSWERS) {
      await openRegister(page, list!);
      await expectNoNotice(page, `Register, before (${what})`);
      const r = await refuse(page, 'POST', /\/v1\/employees$/, ans);
      await C.register(page).click();
      await expect.poll(r.count, { message: `Register (${what}): sent` }).toBe(1);
      if (ans === PAUSED) {
        await expectStaffPaused(page, 'Register');
        await expect(exact(page, NOT_REGISTERED), 'Register: not its failure message').toHaveCount(0);
        await off(page, traffic, C.register(page), `Register ${DRAFT.firstName}, after the refusal`);
        await off(page, traffic, C.tryAgain(page), 'Register: Try again, after the refusal');
      } else {
        await expect(exact(page, NOT_REGISTERED), `Register (${what}): its failure message, as today`).toBeVisible();
        await expectNoNotice(page, `Register (${what})`);
      }
      await r.stop();
    }
    // Lock check r1 C-1: reach Try again while paused. A 500 first (the failure message and Try again show), then Try again
    // answered 403 "Company paused".
    await openRegister(page, list!);
    const r500 = await refuse(page, 'POST', /\/v1\/employees$/, SERVER_500);
    await C.register(page).click();
    await expect.poll(r500.count, { message: 'Register then Try again: the first press sent' }).toBe(1);
    await expect(exact(page, NOT_REGISTERED), 'Register then Try again: the failure message after the 500').toBeVisible();
    await expect(C.tryAgain(page), 'Register then Try again: Try again shows after the 500').toBeEnabled();
    await r500.stop();
    const rp = await refuse(page, 'POST', /\/v1\/employees$/, PAUSED);
    await C.tryAgain(page).click();
    await expect.poll(rp.count, { message: 'Register then Try again: Try again sent' }).toBe(1);
    await expectStaffPaused(page, 'Register then Try again');
    await expect(exact(page, NOT_REGISTERED), 'Register then Try again: the old failure message is gone').toHaveCount(0);
    await off(page, traffic, C.tryAgain(page), 'Register then Try again: Try again, after the paused refusal');
    await off(page, traffic, C.register(page), `Register then Try again: Register ${DRAFT.firstName}, after the paused refusal`);
    await rp.stop();
  });

  test('AC-2 Logo and colour: Save answered 403 "Company paused" shows W-395.1, not "This could not be saved.", and save and reset are then off; another 403 and a 500 keep that line', async ({ page, signIn, cognito, pause, modules, context, traffic }) => {
    test.setTimeout(180_000);
    const s = { page, signIn, cognito, pause, modules, context };
    tokensFollowCompany(s);
    setPaused(s, false);
    await colourPage(s);
    await enter(s, P.admin);
    for (const [what, ans] of ANSWERS) {
      await visit(page, '/admin/logo-and-colour');
      await expect(C.saveColour(page), 'the colour page is drawn').toBeEnabled();
      await expectNoNotice(page, `colour, before (${what})`);
      const r = await refuse(page, 'PATCH', /\/v1\/admin\/company\/details$/, ans);
      await C.saveColour(page).click();
      await expect.poll(r.count, { message: `colour (${what}): sent` }).toBe(1);
      if (ans === PAUSED) {
        await expectStaffPaused(page, 'Logo and colour');
        await expect(exact(page, FAILED), 'colour: not its failure line').toHaveCount(0);
        await off(page, traffic, C.saveColour(page), 'Save accent colour, after the refusal');
        await off(page, traffic, C.resetColour(page), 'Use the standard colour, after the refusal');
      } else {
        await expect(exact(page, FAILED), `colour (${what}): its failure line, as today`).toBeVisible();
        await expectNoNotice(page, `colour (${what})`);
      }
      await r.stop();
    }
  });

  test('AC-2 My details: a Contact save and a request\'s "Cancel request" answered 403 "Company paused" show W-395.2, not the card\'s failure line, and Edit and Cancel request are then off; another 403 and a 500 keep what the page does today', async ({ page, signIn, cognito, pause, modules, traffic }) => {
    test.setTimeout(240_000);
    const s: S = { page, signIn, cognito, pause, modules };
    tokensFollowCompany(s);
    setPaused(s, false);
    const mine = new MyRequestsFake();
    mine.requests = [mineOf()];
    await mine.install(page);
    await enter(s, P.employee);
    for (const [what, ans] of ANSWERS) {
      await visit(page, '/me');
      await expect(main(page).getByRole('heading', { name: 'Contact', exact: true }), 'My details is drawn').toBeVisible();
      await expectNoNotice(page, `My details save, before (${what})`);
      const r = await refuse(page, 'PATCH', /\/v1\/me\/details$/, ans);
      const contact = main(page).locator('pp-section-card').filter({ has: page.getByRole('heading', { name: 'Contact', exact: true }) });
      await C.editContact(page).click();
      await contact.getByLabel('Mobile', { exact: true }).fill('083 111 2222');
      await contact.getByRole('button', { name: 'Save', exact: true }).click();
      await expect.poll(r.count, { message: `My details save (${what}): sent` }).toBe(1);
      if (ans === PAUSED) {
        await expectEmployeePaused(page, 'My details save');
        await expect(exact(page, FAILED), 'My details save: not the card\'s failure line').toHaveCount(0);
        await off(page, traffic, C.edits(page), 'My details: Edit, after the refusal');
      } else {
        await expect(contact.getByText(FAILED, { exact: true }), `My details save (${what}): the card's failure line, as today`).toBeVisible();
        await expectNoNotice(page, `My details save (${what})`);
      }
      await r.stop();
    }
    for (const [what, ans] of ANSWERS) {
      await visit(page, '/me');
      await expect(C.cancelRequest(page), 'the waiting request offers Cancel request').toBeEnabled();
      await expectNoNotice(page, `Cancel request, before (${what})`);
      const r = await refuse(page, 'POST', /\/v1\/me\/requests\/[^/]+\/cancel$/, ans);
      await C.cancelRequest(page).click();
      await C.confirmCancel(page).click();
      await expect.poll(r.count, { message: `Cancel request (${what}): sent` }).toBe(1);
      if (ans === PAUSED) {
        await expectEmployeePaused(page, 'Cancel request');
        await off(page, traffic, C.cancelRequest(page), 'Cancel request, after the refusal');
      } else {
        await expect(page.getByRole('dialog'), `Cancel request (${what}): the question closes, as today`).toHaveCount(0);
        await expect(C.cancelRequest(page), `Cancel request (${what}): the request stays waiting, as today`).toBeEnabled();
        await expectNoNotice(page, `Cancel request (${what})`);
      }
      await r.stop();
    }
  });

  test('AC-2 Consent: "Accept and continue" answered 403 "Company paused" shows W-395.2 and keeps the start page in its normal state (never the server\'s words, never its refused state); another 403 still shows the refused state with the server\'s words; a 500 still shows the connection line', async ({ page, signIn, cognito, pause, modules, traffic }) => {
    test.setTimeout(180_000);
    const s: S = { page, signIn, cognito, pause, modules };
    tokensFollowCompany(s);
    setPaused(s, false);
    await enter(s, P.employee);
    for (const [what, ans] of ANSWERS) {
      await visit(page, '/start');
      await expect(C.consent(page), 'the consent form is drawn').toBeVisible();
      await expectNoNotice(page, `consent, before (${what})`);
      const r = await refuse(page, 'POST', /\/v1\/me\/consent$/, ans);
      await C.tick(page).check({ force: true });
      await C.consent(page).click();
      await expect.poll(r.count, { message: `consent (${what}): sent` }).toBe(1);
      if (ans === PAUSED) {
        await expectEmployeePaused(page, 'consent');
        await expect(main(page).locator('pp-progress-tracker'), 'consent: the start page keeps its normal state (its steps)').toBeVisible();
        await expect(main(page).locator('pp-section-message.pp-section-message--danger, pp-section-message[tone="danger"]'), 'consent: no refused or failure message').toHaveCount(0);
        await off(page, traffic, C.consent(page), 'consent: Accept and continue, after the refusal');
      } else if (ans === OTHER_403) {
        await expect(main(page).getByText((OTHER_403.body as { error: string }).error, { exact: true }), 'consent (another 403): the refused state with the server\'s words, as today').toBeVisible();
        await expectNoNotice(page, `consent (${what})`);
      } else {
        await expect(main(page).getByText(OFFLINE, { exact: true }).first(), 'consent (a 500): the connection line, as today').toBeVisible();
        await expectNoNotice(page, `consent (${what})`);
      }
      await r.stop();
    }
  });

  test('AC-2 Upload: a file whose upload link is answered 403 "Company paused" shows W-395.2 at the top of the page, no failed file and never the server\'s words, and the file button is then off; another 403 still shows the server\'s words on the file; a 500 the connection line; and a fresh load while paused shows W-395.2', async ({ page, signIn, cognito, pause, modules, me, traffic }) => {
    test.setTimeout(180_000);
    const s: S = { page, signIn, cognito, pause, modules };
    tokensFollowCompany(s);
    setPaused(s, false);
    me!.people.set(P.employee.email.toLowerCase(), structuredClone(accepted));
    await enter(s, P.employee);
    for (const [what, ans] of ANSWERS) {
      await visit(page, UPLOAD);
      await expect(C.choose(page), 'the file button is there').toHaveCount(1);
      await expectNoNotice(page, `upload, before (${what})`);
      const r = await refuse(page, 'POST', /\/v1\/me\/documents\/upload-url$/, ans);
      await C.choose(page).setInputFiles(PDF);
      await expect.poll(r.count, { message: `upload (${what}): the link was asked for` }).toBe(1);
      if (ans === PAUSED) {
        await expectEmployeePaused(page, 'upload');
        const m = (await main(page).boundingBox())!;
        const n = (await employeeNotice(page).boundingBox())!;
        const list = main(page).locator('pp-file-list');
        if (await list.count()) expect(n.y, 'upload: the notice is above the files').toBeLessThan((await list.first().boundingBox())!.y);
        expect(n.y, 'upload: the notice is at the top of the page').toBeGreaterThanOrEqual(m.y - 1);
        await expect(main(page).locator('pp-file').filter({ hasText: PDF.name }), 'upload: no failed file').toHaveCount(0);
        await off(page, traffic, C.choose(page), 'upload: the file button, after the refusal');
      } else if (ans === OTHER_403) {
        await expect(main(page).getByText((OTHER_403.body as { error: string }).error).first(), 'upload (another 403): the server\'s words on the file, as today').toBeVisible();
        await expectNoNotice(page, `upload (${what})`);
      } else {
        await expect(main(page).getByText(OFFLINE).first(), 'upload (a 500): the connection line, as today').toBeVisible();
        await expectNoNotice(page, `upload (${what})`);
      }
      await r.stop();
    }
    // A fresh load while paused: the notice is there from the start.
    await leave(s);
    setPaused(s, true);
    await enter(s, P.employee);
    await visit(page, UPLOAD);
    await expectEmployeePaused(page, 'upload page opened while paused');
    await off(page, traffic, C.choose(page), 'upload page opened while paused: the file button');
  });
});

// ================================================================ AC-3: sign-out wins over a late renewal
/** Signs `who` in while the company is not paused, then pauses it and holds the renewal the next page load asks for. */
async function heldRenewal(s: S, who: Who): Promise<() => void> {
  setPaused(s, false);
  await enter(s, who);
  await visit(s.page, '/hr');
  expect(refreshes(s.cognito!), 'no renewal while the token and the company agree').toBe(0);
  setPaused(s, true);
  const release = s.cognito!.hold('InitiateAuth');
  await s.page.reload();
  await expect.poll(() => refreshes(s.cognito!), { message: 'the page load asks for a renewal (held back)', timeout: 15_000 }).toBe(1);
  await expect(s.page.locator('main').getByRole('heading').first()).not.toHaveText('', { timeout: 15_000 });
  return release;
}
const ownName = (page: Page, who: Who) => avatarButton(page).and(page.getByRole('button', { name: `Your account, ${who.givenName} ${who.familyName}`, exact: true }));

test.describe('NH-412: signing out while a renewal is on its way (1280 and 390)', () => {
  test('AC-3 (a) Signed out while a renewal is held back, then the renewal answers: no Cognito token key and no "last signed-in person" key are left, and after a reload nobody is signed in', async ({ page, signIn, cognito, pause, modules }) => {
    test.setTimeout(120_000);
    const s: S = { page, signIn, cognito, pause, modules };
    tokensFollowCompany(s);
    const release = await heldRenewal(s, P.hr);
    await signOutHere(page);
    release();
    await page.waitForTimeout(2_500);
    const keys = await cognitoKeys(page);
    expect(keys.tokens, 'no token key is written back').toEqual([]);
    expect(keys.last, 'no "last signed-in person" key is written back').toEqual([]);
    await page.reload();
    await expect(signIn.email, 'after a reload: the sign-in page').toBeVisible({ timeout: 15_000 });
    await page.goto('/hr');
    await expect(page, 'nobody is signed in: /hr goes to the sign-in page').toHaveURL(/\/sign-in(\?.*)?$/, { timeout: 15_000 });
    await expectNoSession(page);
  });

  test('AC-3 (b) Person A signs out while A\'s renewal is held back, person B signs in on the same tab, then A\'s renewal answers: after a reload B is signed in (B\'s name, B\'s company), never A, and only B\'s keys are kept', async ({ page, signIn, cognito, pause, modules }) => {
    test.setTimeout(120_000);
    const s: S = { page, signIn, cognito, pause, modules };
    tokensFollowCompany(s);
    know(s, P.hrB, 'B');
    const release = await heldRenewal(s, P.hr);
    await signOutHere(page);
    await signIn.signInAs(login(P.hrB));
    await expect(page, 'B is in').toHaveURL(P.hrB.lands, { timeout: 20_000 });
    await expect(ownName(page, P.hrB), 'B\'s name in the account menu').toHaveCount(1);
    release();
    await page.waitForTimeout(2_500);
    const subB = cognito!.subOf(P.hrB.email)!;
    const subA = cognito!.subOf(P.hr.email)!;
    const keys = await cognitoKeys(page);
    expect(keys.last, 'the "last signed-in person" key still names B').toEqual([subB]);
    expect(keys.tokens.filter((t) => t.user === subA).map((t) => t.kind), 'none of A\'s token keys are left').toEqual([]);
    expect(keys.tokens.filter((t) => t.user === subB).map((t) => t.kind).sort(), 'B\'s token keys are kept').toEqual(['accessToken', 'idToken', 'refreshToken']);
    await page.reload();
    await expect(page, 'after a reload: still B\'s page').toHaveURL(P.hrB.lands, { timeout: 20_000 });
    await expect(ownName(page, P.hrB), 'after a reload: B\'s name, never A\'s').toHaveCount(1, { timeout: 15_000 });
    await expect(page.getByRole('button', { name: `Your account, ${P.hr.givenName} ${P.hr.familyName}`, exact: true }), 'never A').toHaveCount(0);
    await expect(page.locator('pp-top-navigation').getByText(NAME.B, { exact: true }).first(), 'after a reload: B\'s company in the frame').toBeAttached({ timeout: 15_000 });
    await expect(page.getByText(NAME.A), 'never A\'s company').toHaveCount(0);
  });

  test('AC-3 A normal renewal with nobody signing out still keeps the person signed in after a reload', async ({ page, signIn, cognito, pause, modules }) => {
    test.setTimeout(120_000);
    const s: S = { page, signIn, cognito, pause, modules };
    tokensFollowCompany(s);
    const release = await heldRenewal(s, P.hr);
    release();
    await page.waitForTimeout(2_500);
    const keys = await cognitoKeys(page);
    const sub = cognito!.subOf(P.hr.email)!;
    expect(keys.last, 'the "last signed-in person" key names them').toEqual([sub]);
    expect(keys.tokens.filter((t) => t.user === sub).map((t) => t.kind).sort(), 'their token keys are kept').toEqual(['accessToken', 'idToken', 'refreshToken']);
    await page.reload();
    await expect(page, 'still signed in after a reload').toHaveURL(P.hr.lands, { timeout: 20_000 });
    await expect(ownName(page, P.hr), 'their own name').toHaveCount(1, { timeout: 15_000 });
  });
});

// ================================================================ AC-4: the colour stays with its company
const barColour = (page: Page) => page.locator('pp-top-navigation').first().evaluate((n) => getComputedStyle(n).backgroundColor);

test.describe('NH-412: the company colour on a shared tab (1280 and 390)', () => {
  for (const bFails of [false, true]) {
    test(`AC-4 Person A signs out and person B signs in on the same tab while A's company read waits on a renewal: B's header never shows A's colour or name, before and after A's renewal answers${bFails ? ' (B\'s own company read fails: no colour, never A\'s)' : ''}`, async ({ page, signIn, cognito, pause, modules }) => {
      test.setTimeout(120_000);
      const s: S = { page, signIn, cognito, pause, modules };
      tokensFollowCompany(s);
      know(s, P.hrB, 'B');
      const mc = new MyCompany(pause!, (e) => cognito!.subOf(e), () => [P.hr.email, P.hrB.email]);
      await mc.install(page);
      // The colour reaches the header in this world: A's own colour, before anything else.
      setPaused(s, false);
      await enter(s, P.hr);
      await expect.poll(() => barColour(page), { message: 'A\'s header has A\'s colour (the world draws colours)', timeout: 15_000 }).toBe(rgbOf(COLOUR.A));
      await leave(s);
      // A again, then paused: the next load's company read waits on a renewal that is held back.
      const release = await heldRenewal(s, P.hr);
      await signOutHere(page);
      if (bFails) mc.failing.add('B');
      await signIn.signInAs(login(P.hrB));
      await expect(page, 'B is in').toHaveURL(P.hrB.lands, { timeout: 20_000 });
      const nav = page.locator('pp-top-navigation').first();
      if (!bFails) {
        await expect.poll(() => barColour(page), { message: 'B\'s header shows B\'s colour', timeout: 15_000 }).toBe(rgbOf(COLOUR.B));
        await expect(nav.getByText(NAME.B, { exact: true }).first(), 'B\'s header carries B\'s name').toBeAttached();
      } else {
        await expect.poll(() => mc.reads.filter((r) => r.company === 'B').length, { message: 'B\'s company read was made (and failed)', timeout: 15_000 }).toBeGreaterThan(0);
        await page.waitForTimeout(1_000);
      }
      expect(await barColour(page), 'before the renewal answers: never A\'s colour').not.toBe(rgbOf(COLOUR.A));
      await expect(page.getByText(NAME.A), 'before the renewal answers: never A\'s name').toHaveCount(0);
      release();
      await page.waitForTimeout(2_500);
      expect(await barColour(page), 'after A\'s renewal answers: never A\'s colour').not.toBe(rgbOf(COLOUR.A));
      await expect(page.getByText(NAME.A), 'after A\'s renewal answers: never A\'s name').toHaveCount(0);
      if (!bFails) {
        expect(await barColour(page), 'after A\'s renewal answers: still B\'s colour').toBe(rgbOf(COLOUR.B));
        await expect(nav.getByText(NAME.B, { exact: true }).first(), 'still B\'s name').toBeAttached();
      } else {
        await expect(page.locator('#company-colour-style'), 'B\'s read failed: no company colour at all').toHaveCount(0);
      }
    });
  }
});

// ================================================================ AC-5: an active company sees no change
test.describe('NH-412: an active company (1280 and 390)', () => {
  test('AC-5 Not paused: every control this card switches off is there and on (Accept document, Ask for a new one, Resend link, Register {first name}, Cancel request) and no notice shows', async ({ page, signIn, cognito, pause, modules, doc, docs, inv, list }) => {
    test.setTimeout(180_000);
    const s: S = { page, signIn, cognito, pause, modules };
    tokensFollowCompany(s);
    setPaused(s, false);
    doc!.add(DOC);
    const person = invited();
    docs!.add(person);
    inv!.set(person.employee.employee_id, { status: 'ok', sentAt: '2026-12-14T12:32:00.000Z', expiresAt: '2026-12-21T12:32:00.000Z', sentTo: person.employee.email });
    const mine = new MyRequestsFake();
    mine.requests = [mineOf()];
    await mine.install(page);
    await enter(s, P.hr);
    await visit(page, DOC_PAGE);
    await expect(C.accept(page)).toBeEnabled();
    await expect(C.askNew(page)).toBeEnabled();
    await C.askNew(page).click();
    await expect(C.reason(page), 'the reason box opens').toBeVisible();
    await expect(C.askNew(page), 'the second Ask for a new one').toBeEnabled();
    await expectNoNotice(page, 'document page');
    await visit(page, `/hr/employees/${person.employee.employee_id}`);
    await expect(C.resend(page)).toBeEnabled();
    await expectNoNotice(page, 'old employee page');
    await openRegister(page, list!);
    await expect(C.register(page)).toBeEnabled();
    await expectNoNotice(page, 'register form');
    await leave(s);
    await enter(s, P.employee);
    await visit(page, '/me');
    await expect(C.cancelRequest(page)).toBeEnabled();
    await C.cancelRequest(page).click();
    await expect(C.confirmCancel(page), 'Cancel request asks first').toBeVisible();
    await expectNoNotice(page, 'My details');
  });
});

// ================================================================ AC-6: phones
test.describe('NH-412: phones (390)', () => {
  test('AC-6 Phone: at 390 the notice after a refused write (document page, register form, consent) and on the upload page opened while paused is visible, not cut off and not under the top bar', async ({ page, signIn, cognito, pause, modules, doc, list, me }) => {
    test.skip(!isPhone(page), 'AC-6 is the phone criterion: 390 only.');
    test.setTimeout(180_000);
    const s: S = { page, signIn, cognito, pause, modules };
    tokensFollowCompany(s);
    setPaused(s, false);
    doc!.add(DOC);
    await enter(s, P.hr);
    await visit(page, DOC_PAGE);
    let r = await refuse(page, 'PATCH', /\/v1\/verifications\/[^/]+\/review$/, PAUSED);
    await C.accept(page).click();
    await expect.poll(r.count).toBe(1);
    await expect(staffBanner(page)).toHaveCount(1, { timeout: 10_000 });
    await inReach(page, staffBanner(page), 'document page: the staff notice');
    await r.stop();
    await openRegister(page, list!);
    r = await refuse(page, 'POST', /\/v1\/employees$/, PAUSED);
    await C.register(page).click();
    await expect.poll(r.count).toBe(1);
    await expect(staffBanner(page)).toHaveCount(1, { timeout: 10_000 });
    await inReach(page, staffBanner(page), 'register form: the staff notice');
    await r.stop();
    await leave(s);
    await enter(s, P.employee);
    await visit(page, '/start');
    r = await refuse(page, 'POST', /\/v1\/me\/consent$/, PAUSED);
    await C.tick(page).check({ force: true });
    await C.consent(page).click();
    await expect.poll(r.count).toBe(1);
    await expect(employeeNotice(page)).toHaveCount(1, { timeout: 10_000 });
    await inReach(page, employeeNotice(page), 'start page: the employee notice');
    await r.stop();
    await leave(s);
    setPaused(s, true);
    me!.people.set(P.employee.email.toLowerCase(), structuredClone(accepted));
    await enter(s, P.employee);
    await visit(page, UPLOAD);
    await inReach(page, employeeNotice(page), 'upload page: the employee notice');
    const sideways = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(sideways, 'no sideways scroll').toBeLessThanOrEqual(1);
  });
});
