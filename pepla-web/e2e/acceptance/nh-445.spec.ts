import AxeBuilder from '@axe-core/playwright';
import type { Locator, Page } from '@playwright/test';
import type { CognitoFake, FakeAccount } from './support/cognito-fake';
import { DocumentsFake } from './support/documents-fake';
import { EmployeesFake } from './support/employees-fake';
import { FAKE, ON_DEV, expect, test as base, type Login, type SignInPage } from './support/fixtures';
import { ModulesFake } from './support/mod-02/modules-fake';
import { PeopleFake } from './support/nh-369/people-fake';
import { RecordFake } from './support/nh-370/record-fake';
import { MyDetailsFake, details } from './support/nh-372/me-fake';
import { RequestsFake, request, type OneAnswer } from './support/nh-373-hr/requests-fake';
import { MyRequestsFake, mineOf, rid as myRid } from './support/nh-373-me/requests-fake';
import { PauseFake, inReach, markTokens } from './support/nh-395-page/world';
import { SetUpFake, UsersFake, type Company } from './support/nh-397-page/world';
import { typePassword } from './support/nh-558/password'; // NH-558: a bank change asks for the password first

/**
 * NH-445 (ER-10 step B, the step B of NH-374): HR sees the bank change warnings on the change request page. Spec
 * onboarding-cards/specs/NH-445.md, AC-1 to AC-10, D-445.1 to D-445.12. Lock acceptance-lock/nh-445. Card notes: cards/nh-445.md.
 *
 * The server already sends `request.checks` (openapi.yaml BankChecks): worked out now on a waiting bank request, kept with the decision on a
 * decided one (`kept_at` set), null for every other request. A name is read live and can be null (NH-425). These tests hand the page those
 * answers through NH-373 step D's stand-in (unchanged: it answers the stored object as is, so `checks` rides along) and read only the
 * screen: which lines, in which order, in which tone, where on the card, and what the page calls. Both frames of the page: HR's
 * (/hr/people/:id/requests/:requestId) and the owner's (/admin/requests/:id/:requestId, NH-397), each at 1280 and 390.
 * Words: W-374.0 to W-374.7 (specs/NH-374.md section 6) and W-445.1, taken under rule 7a and logged; if Iggie changes one, a child lock
 * moves that line. No dev test: the stand-ins prove all of it (step A's AC-A11 proved the read on dev). Nothing here calls AWS, Bedrock
 * or any paid AI.
 */
type Fixtures = {
  list: EmployeesFake | null; docs: DocumentsFake | null; rec: RecordFake | null; people: PeopleFake | null; req: RequestsFake | null;
  modules: ModulesFake | null; setup: SetUpFake | null; users: UsersFake | null; pause: PauseFake | null;
};
const test = base.extend<Fixtures>({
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
/** The employee's side (AC-7): NH-372's My details stand-in and NH-373 step C's own-requests stand-in. */
type MeFixtures = { mine: MyDetailsFake | null; reqs: MyRequestsFake | null; modules: ModulesFake | null };
const meTest = base.extend<MeFixtures>({
  mine: [async ({ context }, use) => { if (ON_DEV) return use(null); const f = new MyDetailsFake(); await f.install(context); await use(f); }, { auto: true }],
  reqs: [async ({ page }, use) => { if (ON_DEV) return use(null); const f = new MyRequestsFake(); await f.install(page); await use(f); }, { auto: true }],
  modules: [async ({ context, cognito }, use) => { if (ON_DEV) return use(null); const f = new ModulesFake((e) => cognito!.subOf(e)); await f.install(context); await use(f); }, { auto: true }],
});
for (const t of [test, meTest]) t.beforeEach(() => t.skip(ON_DEV, 'Runs in the no-backend run only: it needs the stand-ins. NH-445 has no dev test.'));
test.use({ actionTimeout: 15_000 });

// ---------------------------------------------------------------- words (specs/NH-374.md section 6, specs/NH-445.md section 5)
const W = {
  none: 'No warnings from the bank checks.', // W-374.0
  same: (names: string) => `The same account number is on another person's record: ${names}.`, // W-374.1
  notice: 'This person is on notice.', // W-374.2
  left: 'This person has left.', // W-374.3 (Left and Withdrawn)
  recent: (date: string, word: string) => `Another bank change was asked for on ${date}: ${word}.`, // W-374.4
  sameNotChecked: 'We could not check whether another person has this account.', // W-374.5
  recentNotChecked: 'We could not check for other bank changes in the last 30 days.', // W-374.6
  lead: 'Checks when this was decided', // W-374.7
  hiddenOne: "1 person whose name we can't show", // W-445.1
  hiddenMany: (k: number) => `${k} people whose names we can't show`, // W-445.1
  closed: "This person has left, so the change can't be approved. You can still decline it.", // W-373B.2, as today
  own: "You can't decide your own request. Another HR person or the owner can.", // W-373.4, as today
  note: 'Batsi did not read this letter. Compare it with the account yourself.', // Iggie's, as today
  notFound: "We can't find this request.", // W-373.4, as today
  reasonBox: 'Reason, if you decline',
  approve: 'Approve',
  decline: 'Decline',
};
/** Every fixed check word and the fixed part of each phrase: none of them may show where the spec says nothing shows. */
const EVERY_WORD = [
  W.none, "The same account number is on another person's record", W.notice, W.left, 'Another bank change was asked for on', W.sameNotChecked,
  W.recentNotChecked, W.lead, "whose name we can't show", "whose names we can't show",
];

// ---------------------------------------------------------------- the world
const PASSWORD = 'winter-protea-2026';
const KESTREL = 'kestrel-freight.co.za';
const PID = 'p-thandi';
const REQ = 'req_0b9a4f3e-6c1d-4e2a-9f7b-2d5c8e1a7b40';
const TITLE = 'Thandi Mokoena asked to change the bank account';
type Who = FakeAccount & { lands: RegExp; company: Company };
const HR: Who = { ...FAKE.hr, lands: /\/hr$/, company: 'A' };
const OWNER: Who = { email: `nomsa.dlamini@${KESTREL}`, givenName: 'Nomsa', familyName: 'Dlamini', groups: ['admin'], lands: /\/admin\/ask-batsi$/, company: 'A' };
const B_HR: Who = { email: 'lindiwe.zulu@sunbird-bakery.co.za', givenName: 'Lindiwe', familyName: 'Zulu', groups: ['hr_staff'], lands: /\/hr$/, company: 'B' };
const HR_PATH = `/hr/people/${PID}/requests/${REQ}`;
const OWNER_PATH = `/admin/requests/${PID}/${REQ}`;
const FRAMES = [
  { frame: 'HR page', who: HR, path: HR_PATH },
  { frame: 'admin page', who: OWNER, path: OWNER_PATH },
];

/** Other people of company A whose records hold the same account (names as the server reads them). */
const SIPHO = { person_id: 'p-sipho', name: 'Sipho Dlamini' };
const LERATO = { person_id: 'p-lerato', name: 'Lerato Khumalo' };
const PIETER = { person_id: 'p-pieter', name: 'Pieter van Wyk' };
const ZANELE = { person_id: 'p-zanele', name: 'Zanele Ndlovu' };
const ANDILE = { person_id: 'p-andile', name: 'Andile Nkosi' };
const gone = (n: number) => ({ person_id: `p-gone-${n}`, name: null });
/** Two earlier bank requests in the last 30 days, newest first, at midday in Johannesburg (so the day is the same in every zone). */
const EARLIER = [
  { request_id: 'req_11111111-6c1d-4e2a-9f7b-2d5c8e1a7b40', at: '2026-12-03T10:00:00.000Z', status: 'declined' as const },
  { request_id: 'req_22222222-6c1d-4e2a-9f7b-2d5c8e1a7b40', at: '2026-11-21T10:00:00.000Z', status: 'cancelled' as const },
];
const EARLIER_LINES = [W.recent('3 Dec 2026', 'Declined'), W.recent('21 Nov 2026', 'Cancelled')];

type Checks = {
  same_account: { result: 'found' | 'none' | 'not_checked'; people: Array<{ person_id: string; name: string | null }>; more: number };
  status: { result: 'found' | 'none'; status: 'ON_NOTICE' | 'LEFT' | 'WITHDRAWN' | null };
  recent: { result: 'found' | 'none' | 'not_checked'; requests: Array<{ request_id: string; at: string; status: 'approved' | 'declined' | 'cancelled' }> };
  kept_at: string | null;
};
/** The checks as the server answers them: nothing found unless told. */
function checks(over: { same?: Partial<Checks['same_account']>; status?: Checks['status']['status']; recent?: Partial<Checks['recent']>; kept_at?: string | null } = {}): Checks {
  const same = { result: 'none' as const, people: [], more: 0, ...over.same };
  const s = over.status ?? null;
  return {
    same_account: same, status: { result: s ? 'found' : 'none', status: s },
    recent: { result: 'none', requests: [], ...over.recent }, kept_at: over.kept_at ?? null,
  };
}
const ALL_FOUND = (o: { status?: Checks['status']['status'] } = {}) => checks({ same: { result: 'found', people: [SIPHO, LERATO] }, status: o.status ?? 'ON_NOTICE', recent: { result: 'found', requests: EARLIER } });
/** One request answer with these checks (the stand-in's OneAnswer plus the field the server adds). */
function bank(c: Checks | null, over: { request?: Partial<OneAnswer['request']>; person?: Partial<OneAnswer['person']> } = {}): OneAnswer {
  const a = request({ request: { request_id: REQ, request_type: 'bank_account', ...over.request }, person: over.person });
  (a.request as any).checks = c;
  return a;
}

type S = { page: Page; signIn: SignInPage; cognito: CognitoFake | null; modules: ModulesFake | null; setup: SetUpFake | null; users: UsersFake | null; pause: PauseFake | null; req: RequestsFake | null };
/** Company A with Onboarding on, not paused, and this request of Thandi's. */
function world(s: S, a: OneAnswer): void {
  s.pause!.answers.A.paused = false;
  s.pause!.answers.B.paused = false;
  s.modules!.answers.A = ['onboarding'];
  s.modules!.answers.B = ['onboarding'];
  s.users!.hasRecruitment = () => false;
  markTokens(s.cognito!, (email) => s.pause!.pausedFor(email));
  s.req!.put('A', a, PID);
}
async function enter(s: S, who: Who): Promise<void> {
  if (s.cognito!.subOf(who.email) === undefined) s.cognito!.addAccount(who);
  for (const f of [s.pause, s.modules, s.setup, s.users]) f!.assign(who.email, who.company);
  s.req!.emails.set(who.email.toLowerCase(), who.company);
  await s.signIn.open();
  await s.signIn.signInAs({ email: who.email, password: PASSWORD, givenName: who.givenName } as Login);
  await expect(s.page).toHaveURL(who.lands, { timeout: 20_000 });
}

// ---------------------------------------------------------------- the page
const main = (page: Page) => page.locator('main');
const clean = (s: string) => s.replace(/\s+/g, ' ').trim();
const card = (page: Page) => main(page).locator('pp-request-card').first();
const title = (page: Page) => main(page).getByRole('heading', { name: TITLE, exact: true });
const btn = (page: Page, name: string) => card(page).getByRole('button', { name, exact: true });
/** The card's own checks slot (`[checks]`, D-445.2). */
const slot = (page: Page) => card(page).locator('.pp-request-card__checks');
/** Every inline message in the checks slot, in page order. */
const lines = (page: Page) => slot(page).locator('pp-inline-message');
const lead = (page: Page) => card(page).getByText(W.lead, { exact: true });
const allText = async (page: Page) => `${await page.locator('body').innerText()}\n${await page.content()}`;

async function openRequest(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await expect(title(page)).toBeVisible({ timeout: 15_000 });
}
/** a comes before b in the page. */
async function before(a: Locator, b: Locator): Promise<boolean> {
  const hb = await b.elementHandle();
  return a.evaluate((x, y) => !!(x.compareDocumentPosition(y as Node) & Node.DOCUMENT_POSITION_FOLLOWING), hb);
}
const WARN = /(^|\s)pp-inline-message--warning(\s|$)/;
const ANY_TONE = /(^|\s)pp-inline-message--(warning|error|success|agent)(\s|$)/;
/**
 * The checks slot holds exactly these lines, in this order, each a design system inline message in its tone (warning unless said), and
 * nothing else in the slot but the lead line; every line sits under Now, Asked for and Proof, above the note and above Approve and
 * Decline; no line links anywhere, and none holds a number (a last 4, an id) or a person id.
 */
async function expectLines(page: Page, want: Array<string | { info: string }>, where: string): Promise<void> {
  const texts = want.map((x) => (typeof x === 'string' ? x : x.info));
  await expect(lines(page), `${where}: the lines, in order`).toHaveText(texts, { useInnerText: true });
  for (let i = 0; i < want.length; i++) {
    const l = lines(page).nth(i);
    if (typeof want[i] === 'string') await expect(l, `${where}: line ${i + 1} in the warning tone`).toHaveClass(WARN);
    else await expect(l, `${where}: line ${i + 1} in the information tone`).not.toHaveClass(ANY_TONE);
    await expect(l, `${where}: line ${i + 1} is visible`).toBeVisible();
  }
  const slotText = clean(await slot(page).innerText());
  const leadText = (await lead(page).count()) ? `${W.lead} ` : '';
  expect(slotText, `${where}: nothing else in the checks area`).toBe(clean(`${leadText}${texts.join(' ')}`));
  await expect(slot(page).locator('a'), `${where}: names are plain text, not links (D-445.4)`).toHaveCount(0);
  expect(slotText.replace(/\b20\d\d\b/g, ''), `${where}: no number of 4 or more digits (a last 4, an id) in a line`).not.toMatch(/\d{4,}/);
  expect(slotText, `${where}: no masked number in a line`).not.toContain('••••');
  expect(slotText, `${where}: no person id in a line`).not.toMatch(/\bp-[a-z]/);
  const proof = card(page).locator('dl');
  const note = card(page).getByText(W.note, { exact: true });
  for (let i = 0; i < want.length; i++) {
    const l = lines(page).nth(i);
    expect(await before(proof, l), `${where}: line ${i + 1} is under Now, Asked for and Proof`).toBe(true);
    expect(await before(l, note), `${where}: line ${i + 1} is above the note`).toBe(true);
    if (await btn(page, W.approve).count()) expect(await before(l, btn(page, W.approve)), `${where}: line ${i + 1} is above Approve`).toBe(true);
  }
  // Each check word shows once, inside the slot only: never above the card, after the decision, or twice.
  const body = await main(page).innerText();
  for (const t of texts) expect(body.split(t).length - 1, `${where}: "${t}" shows once on the page`).toBe(texts.filter((x) => x === t).length);
}
/** None of W-374.0 to W-374.7 or W-445.1, anywhere in the page, text or HTML. */
async function expectNoCheckWords(page: Page, where: string, alsoNot: string[] = []): Promise<void> {
  await page.waitForTimeout(300);
  const all = await allText(page);
  for (const w of [...EVERY_WORD, ...alsoNot]) expect(all, `${where}: "${w}" nowhere in the page`).not.toContain(w);
  if (await card(page).count()) await expect(lines(page), `${where}: no line in the checks area`).toHaveCount(0);
}
/** Approve and Decline are there and usable whatever the lines say (D-445.6). */
async function expectButtons(page: Page, where: string): Promise<void> {
  for (const name of [W.approve, W.decline]) {
    await expect(btn(page, name), `${where}: ${name} is visible`).toBeVisible();
    await expect(btn(page, name), `${where}: ${name} is enabled`).toBeEnabled();
    await expect(btn(page, name), `${where}: ${name} is not aria-disabled`).not.toHaveAttribute('aria-disabled', 'true');
  }
}

// ================================================================ AC-1
test.describe('NH-445 warnings on a waiting request', () => {
  for (const f of FRAMES) {
    test(`AC-1 ${f.frame}: same account found (2 names), on notice and 2 earlier requests show W-374.1 with both names, W-374.2, then one W-374.4 per earlier request (date and word), in that order, in the warning tone, inside the card above the note and Approve; Approve still sends its call`, async ({ page, signIn, cognito, modules, setup, users, pause, req }) => {
      const s: S = { page, signIn, cognito, modules, setup, users, pause, req };
      world(s, bank(ALL_FOUND()));
      await enter(s, f.who);
      await openRequest(page, f.path);
      await expectLines(page, [W.same('Sipho Dlamini and Lerato Khumalo'), W.notice, ...EARLIER_LINES], 'all three found');
      await expectButtons(page, 'beside the warnings');
      await btn(page, W.approve).click();
      await typePassword(page, 'hr'); // NH-558
      await expect.poll(() => req!.of('decide').length, 'Approve sends one decide call').toBe(1);
      expect(req!.of('decide')[0]!.body.decision, 'an approval').toBe('approve');
    });
  }

  test('AC-1 HR page: Decline still sends its call, with its reason, beside the warnings', async ({ page, signIn, cognito, modules, setup, users, pause, req }) => {
    const s: S = { page, signIn, cognito, modules, setup, users, pause, req };
    world(s, bank(ALL_FOUND()));
    await enter(s, HR);
    await openRequest(page, HR_PATH);
    await expectLines(page, [W.same('Sipho Dlamini and Lerato Khumalo'), W.notice, ...EARLIER_LINES], 'all three found');
    await card(page).getByLabel(W.reasonBox).fill('The letter is for another account.');
    await btn(page, W.decline).click();
    await expect.poll(() => req!.of('decide').length, 'Decline sends one decide call').toBe(1);
    expect(req!.of('decide')[0]!.body, 'a decline with its reason').toMatchObject({ decision: 'decline', reason: 'The letter is for another account.' });
  });

  test('AC-1 HR page [S-3]: a found check and a could-not-check mix in the spec\'s order: on notice with same account not checked gives W-374.2 then W-374.5', async ({ page, signIn, cognito, modules, setup, users, pause, req }) => {
    const s: S = { page, signIn, cognito, modules, setup, users, pause, req };
    world(s, bank(checks({ same: { result: 'not_checked' }, status: 'ON_NOTICE' })));
    await enter(s, HR);
    await openRequest(page, HR_PATH);
    await expectLines(page, [W.notice, W.sameNotChecked], 'found and not checked');
    await expectButtons(page, 'beside the warnings');
  });
});

// ================================================================ AC-2
test.describe('NH-445 the names and the status words', () => {
  const CASES: Array<{ what: string; c: Checks; want: string[] }> = [
    { what: 'six found: five names and "1 more"', c: checks({ same: { result: 'found', people: [SIPHO, LERATO, PIETER, ZANELE, ANDILE], more: 1 } }),
      want: [W.same('Sipho Dlamini, Lerato Khumalo, Pieter van Wyk, Zanele Ndlovu, Andile Nkosi and 1 more')] },
    { what: 'one name we cannot show, after the named one even when the server sends it first', c: checks({ same: { result: 'found', people: [gone(1), SIPHO] } }),
      want: [W.same(`Sipho Dlamini and ${W.hiddenOne}`)] },
    { what: 'two names we cannot show, grouped as one phrase, and more', c: checks({ same: { result: 'found', people: [SIPHO, gone(1), LERATO, gone(2)], more: 2 } }),
      want: [W.same(`Sipho Dlamini, Lerato Khumalo, ${W.hiddenMany(2)} and 2 more`)] },
    { what: 'only names we cannot show: the line still shows', c: checks({ same: { result: 'found', people: [gone(1), gone(2)] } }),
      want: [W.same(W.hiddenMany(2))] },
    { what: 'one name we cannot show and more', c: checks({ same: { result: 'found', people: [gone(1)], more: 2 } }),
      want: [W.same(`${W.hiddenOne} and 2 more`)] },
    { what: '[S-4] found with no people and nothing more: one person whose name we cannot show', c: checks({ same: { result: 'found', people: [], more: 0 } }),
      want: [W.same(W.hiddenOne)] },
    { what: 'Left gives W-374.3', c: checks({ status: 'LEFT' }), want: [W.left] },
    { what: 'Withdrawn gives W-374.3', c: checks({ status: 'WITHDRAWN' }), want: [W.left] },
    { what: 'one earlier request, approved', c: checks({ recent: { result: 'found', requests: [{ request_id: 'req_33333333-6c1d-4e2a-9f7b-2d5c8e1a7b40', at: '2026-12-09T10:00:00.000Z', status: 'approved' }] } }),
      want: [W.recent('9 Dec 2026', 'Approved')] },
  ];
  test('AC-2 HR page: names in the server\'s order, names we cannot show as W-445.1 (never "null", "undefined" or dropped), "{n} more" from the server, Left and Withdrawn as W-374.3, and the date and word of an earlier approved request', async ({ page, signIn, cognito, modules, setup, users, pause, req }) => {
    test.setTimeout(150_000);
    const s: S = { page, signIn, cognito, modules, setup, users, pause, req };
    world(s, bank(CASES[0]!.c));
    await enter(s, HR);
    for (const c of CASES) {
      // The status case keeps the person active on the record: the line comes from the check, not the record.
      req!.put('A', bank(c.c), PID, false);
      await openRequest(page, HR_PATH);
      await expectLines(page, c.want, c.what);
      const all = await allText(page);
      for (const bad of ['null', 'undefined', 'p-gone']) expect(clean(await slot(page).innerText()), `${c.what}: no "${bad}" in the lines`).not.toContain(bad);
      expect(all, `${c.what}: no empty name (", ," or ": .")`).not.toMatch(/record: \.|, ,|, and |: and /);
      await expectButtons(page, c.what);
    }
  });

  test('AC-2 admin page: names we cannot show and "{n} more" read the same in the owner\'s frame', async ({ page, signIn, cognito, modules, setup, users, pause, req }) => {
    const s: S = { page, signIn, cognito, modules, setup, users, pause, req };
    world(s, bank(checks({ same: { result: 'found', people: [gone(1), SIPHO, gone(2)], more: 3 }, status: 'WITHDRAWN' })));
    await enter(s, OWNER);
    await openRequest(page, OWNER_PATH);
    await expectLines(page, [W.same(`Sipho Dlamini, ${W.hiddenMany(2)} and 3 more`), W.left], 'owner');
  });
});

// ================================================================ AC-3
test.describe('NH-445 nothing found', () => {
  for (const f of FRAMES) {
    test(`AC-3 ${f.frame}: all three checks ran and found nothing: only W-374.0, in the information tone, and no warning line`, async ({ page, signIn, cognito, modules, setup, users, pause, req }) => {
      const s: S = { page, signIn, cognito, modules, setup, users, pause, req };
      world(s, bank(checks()));
      await enter(s, f.who);
      await openRequest(page, f.path);
      await expectLines(page, [{ info: W.none }], 'nothing found');
      await expect(card(page).locator('pp-inline-message.pp-inline-message--warning'), 'no warning line on the card').toHaveCount(0);
      await expectButtons(page, 'nothing found');
    });
  }
});

// ================================================================ AC-4
test.describe('NH-445 could not check', () => {
  test('AC-4 HR page: same account and recent not checked, status none: W-374.5 and W-374.6 in the warning tone and no W-374.0; each not-checked alone gives only its own line', async ({ page, signIn, cognito, modules, setup, users, pause, req }) => {
    const s: S = { page, signIn, cognito, modules, setup, users, pause, req };
    world(s, bank(checks({ same: { result: 'not_checked' }, recent: { result: 'not_checked' } })));
    await enter(s, HR);
    await openRequest(page, HR_PATH);
    await expectLines(page, [W.sameNotChecked, W.recentNotChecked], 'both not checked');
    for (const [what, c, want] of [
      ['same account not checked alone', checks({ same: { result: 'not_checked' } }), [W.sameNotChecked]],
      ['recent not checked alone', checks({ recent: { result: 'not_checked' } }), [W.recentNotChecked]],
    ] as const) {
      req!.put('A', bank(c), PID, false);
      await openRequest(page, HR_PATH);
      await expectLines(page, [...want], what);
      expect(await allText(page), `${what}: no W-374.0`).not.toContain(W.none);
    }
  });

  test('AC-4 admin page: both not checked read the same in the owner\'s frame', async ({ page, signIn, cognito, modules, setup, users, pause, req }) => {
    const s: S = { page, signIn, cognito, modules, setup, users, pause, req };
    world(s, bank(checks({ same: { result: 'not_checked' }, recent: { result: 'not_checked' } })));
    await enter(s, OWNER);
    await openRequest(page, OWNER_PATH);
    await expectLines(page, [W.sameNotChecked, W.recentNotChecked], 'both not checked');
  });
});

// ================================================================ AC-5
const KEPT_AT = '2026-12-11T09:15:00.000Z';
test.describe('NH-445 decided requests show the checks kept with the decision', () => {
  for (const f of FRAMES) {
    for (const status of ['approved', 'declined'] as const) {
      test(`AC-5 ${f.frame}: a ${status} request shows W-374.7 then the kept lines, with the status kept at the decision (on notice) not today's (Left); one GET of the request and no other call for the checks`, async ({ page, signIn, cognito, modules, setup, users, pause, req }) => {
        const s: S = { page, signIn, cognito, modules, setup, users, pause, req };
        const kept = checks({ same: { result: 'found', people: [SIPHO] }, status: 'ON_NOTICE', kept_at: KEPT_AT });
        world(s, bank(kept, {
          request: { status, decided_at: KEPT_AT, decided_by_name: 'Jane Smith', reason: status === 'declined' ? 'The letter is for another account.' : null },
          person: { status: 'LEFT' },
        }));
        await enter(s, f.who);
        const seen: string[] = [];
        page.on('request', (r) => { if (r.method() !== 'OPTIONS' && /check/i.test(new URL(r.url()).pathname)) seen.push(`${r.method()} ${r.url()}`); });
        await openRequest(page, f.path);
        await expectLines(page, [W.same('Sipho Dlamini'), W.notice], `${status}`);
        await expect(lead(page), 'W-374.7 shows once').toHaveCount(1);
        await expect(lead(page), 'W-374.7 is visible').toBeVisible();
        expect(await lead(page).evaluate((n) => !!n.closest('pp-inline-message')), 'W-374.7 is a plain line, not a message box').toBe(false);
        expect(await before(lead(page), lines(page).first()), 'W-374.7 comes first').toBe(true);
        expect(await allText(page), 'today\'s status (Left) is not shown as a check line').not.toContain(W.left);
        await page.waitForTimeout(500);
        expect(req!.of('one').length, 'exactly one GET of the request').toBe(1);
        expect(seen, 'no other call for the checks').toEqual([]);
      });
    }
  }

  test('AC-5 HR page: after Approve on a waiting request the lines come from the decide answer, W-374.7 appears, and no second GET is made', async ({ page, signIn, cognito, modules, setup, users, pause, req }) => {
    const s: S = { page, signIn, cognito, modules, setup, users, pause, req };
    world(s, bank(checks()));
    await enter(s, HR);
    await openRequest(page, HR_PATH);
    await expectLines(page, [{ info: W.none }], 'before Approve');
    await expect(lead(page), 'no W-374.7 on a waiting request').toHaveCount(0);
    // [S-1] The decide answer carries the checks kept with the decision (they differ from the page's, so their source shows).
    const after = bank(checks({ same: { result: 'found', people: [LERATO] }, recent: { result: 'not_checked' }, kept_at: KEPT_AT }), {
      request: { status: 'approved', decided_at: KEPT_AT, decided_by_name: 'Jane Smith' },
    });
    after.person.version = 5;
    req!.decideAnswers.push({ status: 200, body: after });
    await btn(page, W.approve).click();
    await typePassword(page, 'hr'); // NH-558
    await expect.poll(() => req!.of('decide').length, 'one decide call').toBe(1);
    await expect(lead(page), 'W-374.7 appears').toBeVisible();
    await expectLines(page, [W.same('Lerato Khumalo'), W.recentNotChecked], 'after Approve');
    expect(await before(lead(page), lines(page).first()), 'W-374.7 comes first').toBe(true);
    await page.waitForTimeout(500);
    expect(req!.of('one').length, 'no second GET of the request').toBe(1);
  });

  test('AC-5 admin page: after Decline the lines come from the decide answer, with W-374.7, and no second GET', async ({ page, signIn, cognito, modules, setup, users, pause, req }) => {
    const s: S = { page, signIn, cognito, modules, setup, users, pause, req };
    world(s, bank(ALL_FOUND()));
    await enter(s, OWNER);
    await openRequest(page, OWNER_PATH);
    const after = bank(checks({ status: 'WITHDRAWN', kept_at: KEPT_AT }), { request: { status: 'declined', decided_at: KEPT_AT, decided_by_name: 'Nomsa Dlamini', reason: 'Not this account.' } });
    req!.decideAnswers.push({ status: 200, body: after });
    await card(page).getByLabel(W.reasonBox).fill('Not this account.');
    await btn(page, W.decline).click();
    await expect.poll(() => req!.of('decide').length, 'one decide call').toBe(1);
    await expect(lead(page), 'W-374.7 appears').toBeVisible();
    await expectLines(page, [W.left], 'after Decline');
    await page.waitForTimeout(500);
    expect(req!.of('one').length, 'no second GET of the request').toBe(1);
  });
});

// ================================================================ AC-6
test.describe('NH-445 nothing for other requests', () => {
  test('AC-6 HR page: ID, tax, name and date requests (checks null, and one that wrongly carries checks), a decided bank request with checks null, a waiting bank request with checks null, and a cancelled one show no check line at all', async ({ page, signIn, cognito, modules, setup, users, pause, req }) => {
    test.setTimeout(150_000);
    const s: S = { page, signIn, cognito, modules, setup, users, pause, req };
    const titled = (type: string) => `Thandi Mokoena asked to change the ${{ id_number: 'ID number', tax_number: 'tax number', legal_name: 'legal name', date_of_birth: 'date of birth', bank_account: 'bank account' }[type]}`;
    const one = (type: string, c: Checks | null, over: Partial<OneAnswer['request']> = {}) => {
      const a = request({ request: { request_id: REQ, request_type: type, ...over } });
      (a.request as any).checks = c;
      return a;
    };
    const cases: Array<[string, OneAnswer]> = [
      ...['id_number', 'tax_number', 'legal_name', 'date_of_birth'].map((t) => [`${t}, checks null`, one(t, null)] as [string, OneAnswer]),
      ['id_number carrying checks (bank requests only, D-445.3)', one('id_number', ALL_FOUND())],
      ['date_of_birth carrying checks that found nothing', one('date_of_birth', checks())],
      ['approved bank request, checks null', one('bank_account', null, { status: 'approved', decided_at: KEPT_AT, decided_by_name: 'Jane Smith' })],
      ['declined bank request, checks null', one('bank_account', null, { status: 'declined', decided_at: KEPT_AT, decided_by_name: 'Jane Smith', reason: 'Not this one.' })],
      ['waiting bank request, checks null', one('bank_account', null)],
      ['cancelled bank request, checks null', one('bank_account', null, { status: 'cancelled' })],
    ];
    world(s, cases[0]![1]);
    await enter(s, HR);
    for (const [what, a] of cases) {
      req!.put('A', a, PID, false);
      await page.goto(HR_PATH);
      await expect(main(page).getByRole('heading', { name: titled(a.request.request_type), exact: true }), `${what}: the page`).toBeVisible({ timeout: 15_000 });
      await expectNoCheckWords(page, what, ['Sipho Dlamini', 'Lerato Khumalo']);
    }
  });
});

// ================================================================ AC-7
meTest.describe('NH-445 never the employee', () => {
  meTest('AC-7 My details and the employee\'s own request view show none of W-374.0 to W-374.7 or W-445.1, and no other person\'s name, even when the stand-in wrongly adds checks to their answers', async ({ page, signIn, cognito, modules, mine, reqs, employee }) => {
    const wrong = ALL_FOUND();
    wrong.same_account.people = [SIPHO, gone(1)];
    const d = details() as any;
    d.checks = wrong;
    mine!.details = d;
    const waiting = mineOf({ request_id: myRid(1), request_type: 'bank_account', created_at: '2026-12-10T09:00:00.000Z' }) as any;
    const decided = mineOf({ request_id: myRid(2), request_type: 'bank_account', status: 'approved', created_at: '2026-12-05T09:00:00.000Z', decided_at: '2026-12-06T09:00:00.000Z' }) as any;
    waiting.checks = wrong;
    decided.checks = { ...wrong, kept_at: '2026-12-06T09:00:00.000Z' };
    reqs!.requests = [waiting, decided];
    reqs!.clock = '2026-12-12T08:00:00.000Z';
    if (cognito!.subOf(employee.email) === undefined) cognito!.addAccount(employee as unknown as FakeAccount);
    modules!.assign(employee.email, 'A');
    await signIn.open();
    await signIn.signInAs(employee);
    await expect(page).toHaveURL(/\/start$/, { timeout: 20_000 });
    await page.clock.install({ time: new Date('2026-12-12T08:00:00.000Z') });
    for (const [path, what] of [['/me', 'My details'], [`/me/requests/${myRid(1)}`, 'the waiting request'], [`/me/requests/${myRid(2)}`, 'the approved request']] as const) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 }).first(), `${what}: has loaded`).toBeVisible({ timeout: 15_000 });
      await expect.poll(() => reqs!.of('list').length, `${what}: the requests were read`).toBeGreaterThan(0);
      await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => undefined);
      await expectNoCheckWords(page, what, ['Sipho Dlamini']);
    }
  });
});

// ================================================================ AC-8
test.describe('NH-445 on the screen', () => {
  for (const f of FRAMES) {
    test(`AC-8 ${f.frame}: a Left person's waiting request with same account (2 names), Left and 2 earlier requests: W-373B.2 above the card, W-374.1, W-374.3 and two W-374.4 inside it; the heading, every line in full, Approve and Decline visible, not cut off, not under the top bar, the lines above the buttons; no sideways scroll; axe finds nothing serious (390 wide, and 1280)`, async ({ page, signIn, cognito, modules, setup, users, pause, req }) => {
      test.setTimeout(120_000);
      const s: S = { page, signIn, cognito, modules, setup, users, pause, req };
      world(s, bank(ALL_FOUND({ status: 'LEFT' }), { person: { status: 'LEFT' } }));
      await enter(s, f.who);
      await openRequest(page, f.path);
      const want = [W.same('Sipho Dlamini and Lerato Khumalo'), W.left, ...EARLIER_LINES];
      await expectLines(page, want, 'Left person');
      const closed = main(page).getByText(W.closed, { exact: true });
      await expect(closed, 'W-373B.2 shows, as today').toBeVisible();
      expect(await before(closed, card(page)), 'W-373B.2 is above the card').toBe(true);
      const width = page.viewportSize()!.width;
      const parts: Array<[string, Locator]> = [
        ['heading', title(page)], ['W-373B.2', closed],
        ...want.map((t, i) => [`line ${i + 1}`, lines(page).nth(i)] as [string, Locator]),
        ['Approve', btn(page, W.approve)], ['Decline', btn(page, W.decline)],
      ];
      for (const [what, el] of parts) {
        await el.evaluate((n) => n.scrollIntoView({ block: 'center' }));
        await inReach(page, el, what);
      }
      for (let i = 0; i < want.length; i++) {
        // In full: the line's own box is not clipped by a parent (its text fits its width and it is not cut short).
        const fits = await lines(page).nth(i).evaluate((n) => {
          const r = n.getBoundingClientRect();
          let p = n.parentElement;
          while (p && p !== document.body) {
            const s = getComputedStyle(p);
            if (s.overflow !== 'visible' || s.overflowX !== 'visible' || s.overflowY !== 'visible') {
              const q = p.getBoundingClientRect();
              if (r.left < q.left - 1 || r.right > q.right + 1 || r.top < q.top - 1 || r.bottom > q.bottom + 1) return false;
            }
            p = p.parentElement;
          }
          return n.scrollWidth <= n.clientWidth + 1 && getComputedStyle(n).textOverflow !== 'ellipsis' && getComputedStyle(n).whiteSpace !== 'nowrap';
        });
        expect(fits, `line ${i + 1} shows in full`).toBe(true);
        expect(await before(lines(page).nth(i), btn(page, W.approve)), `line ${i + 1} is above Approve`).toBe(true);
        expect(await before(lines(page).nth(i), btn(page, W.decline)), `line ${i + 1} is above Decline`).toBe(true);
      }
      const w = await page.evaluate(() => ({ inner: window.innerWidth, over: document.documentElement.scrollWidth - document.documentElement.clientWidth }));
      expect(w.inner, `the page is ${width} wide`).toBeLessThanOrEqual(width + 1);
      expect(w.over, 'no sideways scroll').toBeLessThanOrEqual(1);
      const results = await new AxeBuilder({ page }).include('main').analyze();
      expect(results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`), 'axe').toEqual([]);
    });
  }
});

// ================================================================ AC-9
test.describe('NH-445 company walk on screen', () => {
  test('AC-9 Company B\'s HR at company A\'s request address sees "We can\'t find this request." and the page holds no check words and no name from company A\'s checks', async ({ page, signIn, cognito, modules, setup, users, pause, req }) => {
    const s: S = { page, signIn, cognito, modules, setup, users, pause, req };
    world(s, bank(ALL_FOUND()));
    await enter(s, B_HR);
    await page.goto(HR_PATH);
    await expect(main(page).getByRole('heading', { name: W.notFound, exact: true }), 'not found').toBeVisible({ timeout: 15_000 });
    expect(req!.of('one').map((c) => c.company), 'the read was company B\'s').toEqual(['B']);
    await expectNoCheckWords(page, 'company B', ['Sipho Dlamini', 'Lerato Khumalo', 'Thandi Mokoena']);
  });
});

// ================================================================ AC-10
test.describe('NH-445 own request', () => {
  for (const f of FRAMES) {
    test(`AC-10 ${f.frame}: HR's own waiting bank request with every check found shows no check line and none of the other people's names; the own-request line still shows`, async ({ page, signIn, cognito, modules, setup, users, pause, req }) => {
      const s: S = { page, signIn, cognito, modules, setup, users, pause, req };
      world(s, bank(ALL_FOUND(), { request: { own: true } }));
      await enter(s, f.who);
      await openRequest(page, f.path);
      await expect(main(page).getByText(W.own, { exact: true }), 'the own-request line, as today').toBeVisible();
      await expectNoCheckWords(page, 'own request', ['Sipho Dlamini', 'Lerato Khumalo']);
    });
  }

  test('AC-10 HR page (D-445.11): when Approve meets the OWN_REQUEST refusal, the checks go and the other people\'s names with them', async ({ page, signIn, cognito, modules, setup, users, pause, req }) => {
    const s: S = { page, signIn, cognito, modules, setup, users, pause, req };
    world(s, bank(ALL_FOUND()));
    await enter(s, HR);
    await openRequest(page, HR_PATH);
    await expectLines(page, [W.same('Sipho Dlamini and Lerato Khumalo'), W.notice, ...EARLIER_LINES], 'before Approve');
    req!.decideAnswers.push({ status: 403, body: { error: 'OWN_REQUEST' } });
    await btn(page, W.approve).click();
    await typePassword(page, 'hr'); // NH-558
    await expect(main(page).getByText(W.own, { exact: true }), 'the own-request line').toBeVisible();
    await expectNoCheckWords(page, 'after OWN_REQUEST', ['Sipho Dlamini', 'Lerato Khumalo']);
  });
});
