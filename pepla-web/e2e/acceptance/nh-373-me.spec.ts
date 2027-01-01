import type { Locator, Page, Request } from '@playwright/test';
import { ON_DEV, expect, test as base, type Login } from './support/fixtures';
import type { CognitoFake, FakeAccount } from './support/cognito-fake';
import { ModulesFake } from './support/mod-02/modules-fake';
import { MyDetailsFake, details } from './support/nh-372/me-fake';
import { forgetSignIn } from './support/sign-in-again';
import { API, FILE_HOST, MyRequestsFake, mineOf, rid, type Mine } from './support/nh-373-me/requests-fake';
import { askButton, askDialog, typePassword } from './support/nh-558/password'; // NH-558: a bank change asks for the password first

/**
 * NH-373 step C (ER-09, the employee side): change requests on the employee's own screens. Spec onboarding-cards/specs/NH-373.md
 * (D-373.26 to D-373.29a, AC-C1 to AC-C6, words W-373.4, W-373.5 and W-373.7 and the kit's "My details" and "Change bank account" screens).
 * Lock acceptance-lock/nh-373-me. Every test runs at 1280 and 390 wide against stand-ins in the browser:
 *   - support/nh-373-me/requests-fake.ts: the employee's request routes step A built (list, proof link, the file store's PUT, create, cancel),
 *     with step A's checks, answers and errors; the person is never named in a call.
 *   - support/nh-372/me-fake.ts: My details (GET /v1/me/details), NH-372's page these screens add to.
 * Step C adds no role, route or permission, so it has no dev test (D-373.33).
 * Words: the kit's, and W-373.4, W-373.5 and W-373.7, taken under rule 7a and logged; if Iggie changes one, a child lock moves that line.
 * Words the spec does not give are not tested (see the kit's report): the bank field problems step A answers as codes, a REQUEST_OPEN
 * for the other four types, a failed cancel, a failed list read, the browser titles.
 * Nothing here calls AWS, Bedrock or any paid AI.
 */
type Fixtures = { mine: MyDetailsFake | null; reqs: MyRequestsFake | null; modules: ModulesFake | null };
const test = base.extend<Fixtures>({
  mine: [async ({ context }, use) => { if (ON_DEV) return use(null); const f = new MyDetailsFake(); await f.install(context); await use(f); }, { auto: true }],
  reqs: [async ({ page }, use) => { if (ON_DEV) return use(null); const f = new MyRequestsFake(); f.clock = NOW; await f.install(page); await use(f); }, { auto: true }],
  modules: [async ({ context, cognito }, use) => { if (ON_DEV) return use(null); const f = new ModulesFake((e) => cognito!.subOf(e)); await f.install(context); await use(f); }, { auto: true }],
});
test.beforeEach(() => test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the stand-ins. Step C has no dev test (D-373.33).'));

// ---------------------------------------------------------------- words (NH-373.md D-373.26 to D-373.29a and "Screen words")
const W = {
  waiting: 'Waiting for HR',
  approved: 'Approved',
  declined: 'Declined',
  view: 'View',
  cancel: 'Cancel request',
  cancelAsk: 'Cancel this request?', // W-373.4
  keep: 'Keep it', // W-373.4
  changeBank: 'Change bank account', // kit
  requestChange: 'Request a change', // kit
  back: 'Back to My details', // kit
  bankHeading: 'Change your bank account', // kit
  bankLead: 'HR checks the new account before it is used. Your current account stays in use until then.', // kit
  bankProof: 'Bank letter or statement', // kit
  send: 'Send to HR', // kit
  after: 'After you send it', // kit
  afterLines: ['HR approves or declines it.', 'My details shows "Waiting for HR" at the top until then.'], // kit
  batsiLine: 'If your company uses Batsi, it reads the letter. HR checks it either way.', // kit, left out in this card (D-373.27)
  newHeading: 'Request a change', // W-373.5
  what: 'What do you want to change?', // W-373.5
  uploadFailed: 'The file could not be uploaded. Try again.', // W-373.4
  bankOpen: 'You already have a bank account change waiting. Cancel it on My details to send a new one.', // W-373.4
  sendFailed: 'This could not be sent. Your changes are still here. Try again.', // W-373.4
  notFound: "We can't find this request.", // W-373.4
  same: 'This is the same as what we have.', // W-373.7
  proofFirst: 'Upload the proof first.', // W-373.7
  idProblem: 'Check the ID number. It has 13 digits.',
  taxProblem: 'Check the tax number. It has 10 digits.', // W-373.7
  required: 'This is required',
  tooLong: 'Use 100 characters or fewer',
  dateProblem: 'Check the date', // W-373.7
  bankWaitingLine: 'Your pay still goes to your current account until HR approves it.', // kit
};
/** The four choices of Request a change and the proof box each names (D-373.28, W-373.5). */
const CHOICES = [
  { type: 'legal_name', label: 'Legal name', proof: 'Marriage certificate or ID', detail: 'legal name' },
  { type: 'id_number', label: 'ID number', proof: 'ID document', detail: 'ID number' },
  { type: 'tax_number', label: 'Tax number', proof: 'SARS letter', detail: 'tax number' },
  { type: 'date_of_birth', label: 'Date of birth', proof: 'ID document', detail: 'date of birth' },
] as const;
const titleOf = (detail: string) => `Your ${detail} change`; // kit "Your bank account change"

// ---------------------------------------------------------------- the world
/** The browser's clock: 12 Dec 2026, 10:00 in Johannesburg. */
const NOW = '2026-12-12T08:00:00.000Z';
const NEW_ACCOUNT = '1234569035';
const NEW_ID = '9407155012086';
const NEW_TAX = '0123456789';
const PDF = { name: 'Bank letter, 10 Dec 2026.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n% NH-373 step C test letter\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n') };
const PNG = { name: 'ID photo.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64') };
const JPG = { name: 'SARS letter.jpg', mimeType: 'image/jpeg', buffer: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]) };
const NAMES = ['person_id', 'employee_id', 'tenant_id', 'tenantId', 'user_sub'];
const ADMIN = { email: 'nomsa.dlamini@sunbird-bakery.co.za', givenName: 'Nomsa', familyName: 'Dlamini', groups: ['admin'], password: 'winter-protea-2026' };

// ---------------------------------------------------------------- helpers
const main = (page: Page) => page.locator('main');
const clean = (s: string) => s.replace(/\s+/g, ' ').trim();
const phone = (page: Page) => (page.viewportSize()?.width ?? 1280) < 768;
const heading = (page: Page, name: string) => main(page).getByRole('heading', { name, exact: true });
/** A section of My details, by its heading. */
const section = (page: Page, name: string) => main(page).locator('pp-section-card, pp-card').filter({ has: page.getByRole('heading', { name, exact: true }) });
/** The request cards on the page. */
const cards = (page: Page) => main(page).locator('pp-request-card');
const cardTitled = (page: Page, title: string) => cards(page).filter({ has: page.getByRole('heading', { name: title, exact: true }) });
const btn = (scope: Page | Locator, name: string) => scope.getByRole('button', { name, exact: true });
/** A link or a button with these words (the spec names the control, not its kind). */
const control = (scope: Page | Locator, name: string) => scope.getByRole('link', { name, exact: true }).or(scope.getByRole('button', { name, exact: true }));
/** A box, list or file box by its label (never a choice of Request a change, whose words can be the same). */
const field = (page: Page, label: string) => main(page).getByLabel(label, { exact: true }).and(page.locator(':not([type="radio"]):not([role="radio"]):not(option)'));
const sendBtn = (page: Page) => btn(main(page), W.send);
const everything = async (page: Page) => `${await page.locator('body').innerText()}\n${await page.content()}`;
/** "9 Dec" as the kit writes it, with the year allowed after it ("9 Dec 2026"). */
const dated = (before: string, day: string, after = '') => new RegExp(`${before.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}${day}( 2026)?${after.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`);
async function before(a: Locator, b: Locator): Promise<boolean> {
  const hb = await b.elementHandle();
  return a.evaluate((x, y) => !!(x.compareDocumentPosition(y as Node) & Node.DOCUMENT_POSITION_FOLLOWING), hb);
}

async function signInAs(page: Page, signIn: any, cognito: CognitoFake | null, modules: ModulesFake | null, who: Login, lands: RegExp): Promise<void> {
  if (cognito && cognito.subOf(who.email) === undefined) cognito.addAccount(who as unknown as FakeAccount);
  modules?.assign(who.email, 'A');
  await signIn.open();
  await signIn.signInAs(who);
  await expect(page).toHaveURL(lands, { timeout: 20_000 });
}
/** Sign in as the employee, set the browser's clock to NOW and open `path` by its address. */
async function asEmployee(page: Page, signIn: any, cognito: CognitoFake | null, modules: ModulesFake | null, employee: Login, path = '/me'): Promise<void> {
  await signInAs(page, signIn, cognito, modules, employee, /\/start$/);
  await page.clock.install({ time: new Date(NOW) });
  await page.goto(path);
}
/** My details with its record and its request list read. */
async function myDetails(page: Page, reqs: MyRequestsFake): Promise<void> {
  if (new URL(page.url()).pathname !== '/me') await page.goto('/me');
  await expect(page.getByRole('heading', { level: 1 }), 'My details has loaded').toBeVisible({ timeout: 15_000 });
  await expect.poll(() => reqs.of('list').length, 'My details reads GET /v1/me/requests').toBeGreaterThan(0);
  await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => undefined);
  await page.waitForTimeout(300);
}
/** A request page with its heading drawn. */
async function opened(page: Page, path: string, name: string): Promise<void> {
  if (new URL(page.url()).pathname !== path) await page.goto(path);
  await expect(page.getByRole('heading', { level: 1, name, exact: true })).toBeVisible({ timeout: 15_000 });
}
/** The cancel question, wherever the page puts it: the smallest part of the page holding the question and Keep it. */
/** Child lock nh-373-me.1 (NH-439): words planted as the reason of an approved request. The server sends a reason only when declined; neither screen may show one for any other status. */
const PLANTED = 'PLANTED-REASON on an approved request';
const asking = (page: Page) => page.locator('*', { has: page.getByText(W.cancelAsk, { exact: true }) }).filter({ has: btn(page, W.keep) }).last();
/** Choose a type on Request a change: a radio, or an option of a list box, named for it. */
async function choose(page: Page, label: string): Promise<void> {
  const radio = main(page).getByRole('radio', { name: new RegExp(`^${label}`) });
  if (await radio.count()) { await radio.check(); return; }
  await main(page).getByRole('combobox', { name: W.what }).selectOption({ label });
}
/** A choice of Request a change (radio or option). */
const choice = (page: Page, label: string) => main(page).getByRole('radio', { name: new RegExp(`^${label}`) }).or(main(page).getByRole('option', { name: new RegExp(`^${label}`) }));
/** The date box: an <input type="date"> takes the ISO date as it is; a typed date box reads "1994-07-15" too. */
async function fillDate(page: Page, iso: string): Promise<void> {
  const box = field(page, 'Date of birth').first();
  await box.fill(iso);
  await box.press('Tab').catch(() => undefined);
}
async function fillBank(page: Page, o: { bank?: string; account?: string; type?: string } = {}): Promise<void> {
  await field(page, 'Bank').fill(o.bank ?? 'Capitec');
  await field(page, 'Account number').fill(o.account ?? NEW_ACCOUNT);
  await field(page, 'Account type').selectOption(o.type ?? 'Savings');
}
/** Choose a file in the proof box named `label` and wait for "{file} · uploaded". */
async function upload(page: Page, label: string, file: typeof PDF): Promise<void> {
  await field(page, label).setInputFiles(file);
  await expect(main(page).getByText(`${file.name} · uploaded`, { exact: true }), 'the kit\'s "{file} · uploaded"').toBeVisible();
}
/** Nothing in the page, its storage or its console holds these. */
async function nowhere(page: Page, values: string[], console: string[], why: string): Promise<void> {
  const t = await everything(page);
  const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }));
  for (const v of values) {
    expect(t, `${why}: ${v.slice(0, 3)}… is not in the page`).not.toContain(v);
    expect(stored, `${why}: ${v.slice(0, 3)}… is not kept in the browser's storage`).not.toContain(v);
    expect(console.join('\n'), `${why}: ${v.slice(0, 3)}… is not written to the console`).not.toContain(v);
  }
}

/** Everything that may not move on a 390 wide screen (AC-C6): visible, not cut off, not under the top bar, not covered, and 44 px where `tall`. */
async function reachable(page: Page, where: string, items: { l: Locator; tall?: boolean }[]): Promise<void> {
  for (const { l, tall = true } of items) {
    await l.scrollIntoViewIfNeeded();
    await expect(l, `${where}: visible`).toBeVisible();
    const box = (await l.boundingBox())!;
    const bar = await page.locator('pp-top-navigation').first().boundingBox();
    const label = clean((await l.getAttribute('aria-label')) ?? (await l.innerText().catch(() => '')) ?? '').slice(0, 40) || (await l.evaluate((e) => e.tagName.toLowerCase()));
    if (tall) expect(box.height, `${where}: "${label}" is at least 44 px tall`).toBeGreaterThanOrEqual(44 - 0.5);
    expect(box.x, `${where}: "${label}" is not cut off on the left`).toBeGreaterThanOrEqual(-1);
    expect(box.x + box.width, `${where}: "${label}" is not cut off on the right`).toBeLessThanOrEqual(390 + 1);
    if (bar) expect(box.y, `${where}: "${label}" is not under the top bar`).toBeGreaterThanOrEqual(bar.y + bar.height - 1);
    // The middle and four points just inside each edge must all land on it, so a part cut off by a box around it is caught too.
    expect(await l.evaluate((el) => {
      const r = el.getBoundingClientRect(); const i = Math.min(3, r.width / 4, r.height / 4); const cx = r.left + r.width / 2; const cy = r.top + r.height / 2;
      return [[cx, cy], [cx, r.top + i], [cx, r.bottom - i], [r.left + i, cy], [r.right - i, cy]].every(([x, y]) => {
        const t = document.elementFromPoint(x!, y!);
        return !!t && (t === el || el.contains(t) || (el instanceof HTMLInputElement && !!el.labels && [...el.labels].some((lb) => lb.contains(t))));
      });
    }), `${where}: "${label}" is not covered or clipped`).toBe(true);
    // A box around it that hides what spills out must hold all of it, unscrolled (a person cannot scroll a box that hides its overflow).
    expect(await l.evaluate((el) => {
      const r = el.getBoundingClientRect();
      for (let a = el.parentElement; a && a !== document.body && a !== document.documentElement; a = a.parentElement) {
        const s = getComputedStyle(a); const b = a.getBoundingClientRect();
        if (/hidden|clip/.test(s.overflowY) && (a.scrollTop > 0 || r.top < b.top - 1 || r.bottom > b.bottom + 1)) return false;
        if (/hidden|clip/.test(s.overflowX) && (a.scrollLeft > 0 || r.left < b.left - 1 || r.right > b.right + 1)) return false;
      }
      return true;
    }), `${where}: "${label}" is not cut off by a box around it`).toBe(true);
  }
  const sideways = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(sideways, `${where}: no sideways scroll`).toBeLessThanOrEqual(1);
}

// ================================================================ AC-C1 My details: the request card at the top
test.describe('AC-C1 My details: the request cards at the top', () => {
  test('AC-C1 Waiting requests: a compact request card each, above the sections, "Your {detail} change", Waiting for HR, the kit\'s bank line or "Sent {date}. HR will check it." (the date in Johannesburg), then View and Cancel request; View opens /me/requests/{id}', async ({ page, signIn, cognito, modules, mine, reqs, employee }) => {
    mine!.details = details();
    reqs!.requests = [
      mineOf({ request_id: rid(2), request_type: 'id_number', created_at: '2026-12-10T09:00:00.000Z', file_name: 'ID photo.png', asked_last4: '2086' }),
      mineOf({ request_id: rid(1), request_type: 'bank_account', created_at: '2026-12-08T22:30:00.000Z' }), // 00:30 on 9 Dec in Johannesburg
    ];
    await asEmployee(page, signIn, cognito, modules, employee);
    await myDetails(page, reqs!);
    await expect(cards(page), 'one card per waiting request').toHaveCount(2);
    const bank = cardTitled(page, titleOf('bank account'));
    const id = cardTitled(page, titleOf('ID number'));
    for (const [c, what] of [[bank, 'bank'], [id, 'ID number']] as const) {
      await expect(c, `${what}: the card`).toBeVisible();
      await expect(c.getByText(W.waiting, { exact: true }), `${what}: Waiting for HR`).toBeVisible();
      await expect(c.getByRole('button'), `${what}: View, then Cancel request`).toHaveText([W.view, W.cancel]);
      expect(await before(page.getByRole('heading', { level: 1 }), c), `${what}: below the name`).toBe(true);
      expect(await before(c, heading(page, 'Contact')), `${what}: above the sections (at the top)`).toBe(true);
    }
    await expect(bank, 'the kit\'s bank line, dated in Johannesburg').toContainText(dated('Sent ', '9 Dec', `. ${W.bankWaitingLine}`));
    await expect(id, 'W-373.4 for the other types').toContainText(dated('Sent ', '10 Dec', '. HR will check it.'));
    await expect(id, 'the pay sentence is for the bank only').not.toContainText('Your pay');
    expect(await everything(page), 'never "Masked"').not.toMatch(/\bMasked\b/);
    // View.
    await btn(id, W.view).click();
    await expect(page, 'View opens the request').toHaveURL(new RegExp(`/me/requests/${rid(2)}$`));
  });

  test('AC-C1 Decided requests: approved and declined in the last 14 days show with "Approved {date}." or "Reason: {reason}" and View only; one decided 15 days ago and a cancelled one do not show', async ({ page, signIn, cognito, modules, mine, reqs, employee }) => {
    mine!.details = details();
    reqs!.requests = [
      mineOf({ request_id: rid(5), request_type: 'id_number', status: 'cancelled', created_at: '2026-12-11T07:00:00.000Z', decided_at: '2026-12-11T08:00:00.000Z' }),
      mineOf({ request_id: rid(4), request_type: 'legal_name', status: 'declined', created_at: '2026-12-02T07:00:00.000Z', decided_at: '2026-12-05T09:00:00.000Z', reason: 'The certificate is not readable.', file_name: 'Marriage certificate.pdf' }),
      mineOf({ request_id: rid(3), request_type: 'tax_number', status: 'approved', created_at: '2026-11-20T07:00:00.000Z', decided_at: '2026-12-01T22:30:00.000Z', effective_from: '2026-12-02', file_name: 'SARS letter.jpg', asked_last4: '6789', reason: PLANTED }), // 2 Dec in Johannesburg; child lock nh-373-me.1: a planted reason on an approved request
      mineOf({ request_id: rid(2), request_type: 'bank_account', status: 'approved', created_at: '2026-11-25T07:00:00.000Z', decided_at: '2026-11-29T00:00:00.000Z', effective_from: '2026-11-29' }), // 13 days and 8 hours before
      mineOf({ request_id: rid(1), request_type: 'date_of_birth', status: 'declined', created_at: '2026-11-20T07:00:00.000Z', decided_at: '2026-11-27T06:00:00.000Z', reason: 'Old reason', file_name: 'ID.pdf' }), // 15 days before
    ];
    await asEmployee(page, signIn, cognito, modules, employee);
    await myDetails(page, reqs!);
    await expect(cards(page), 'three cards: the two in the last 14 days and the one 13 days ago').toHaveCount(3);
    const tax = cardTitled(page, titleOf('tax number'));
    await expect(tax.getByText(W.approved, { exact: true }), 'Approved').toBeVisible();
    await expect(tax, 'W-373.4 "Approved {date}." with the day it was decided in Johannesburg').toContainText(dated('Approved ', '2 Dec', '.'));
    await expect(tax, 'an approved request shows no "Reason:" line (child lock nh-373-me.1)').not.toContainText('Reason:');
    await expect(main(page), 'and none of the planted words anywhere on My details').not.toContainText(PLANTED);
    const name = cardTitled(page, titleOf('legal name'));
    await expect(name.getByText(W.declined, { exact: true }), 'Declined').toBeVisible();
    await expect(name, 'the card\'s own reason line').toContainText('Reason: The certificate is not readable.');
    const bank = cardTitled(page, titleOf('bank account'));
    await expect(bank, '13 days and 8 hours ago still shows').toContainText(dated('Approved ', '29 Nov', '.'));
    for (const [c, what] of [[tax, 'approved tax'], [name, 'declined legal name'], [bank, 'approved bank']] as const) {
      await expect(c.getByRole('button'), `${what}: View only`).toHaveText([W.view]);
    }
    await expect(cardTitled(page, titleOf('date of birth')), 'decided 15 days ago: not shown').toHaveCount(0);
    await expect(cardTitled(page, titleOf('ID number')), 'cancelled: not shown').toHaveCount(0);
    await expect(main(page).getByText('Old reason'), 'nothing of the old one').toHaveCount(0);
    await btn(name, W.view).click();
    await expect(page, 'View opens the request').toHaveURL(new RegExp(`/me/requests/${rid(4)}$`));
  });

  test('AC-C1 Cancel asks once: "Cancel this request?" with Cancel request and Keep it; Keep it sends nothing and keeps the card; Cancel request sends exactly one POST /v1/me/requests/{id}/cancel naming nobody, even when pressed twice, and the card goes', async ({ page, signIn, cognito, modules, mine, reqs, employee }) => {
    mine!.details = details();
    reqs!.requests = [mineOf({ request_id: rid(7), request_type: 'bank_account' }), mineOf({ request_id: rid(6), request_type: 'tax_number', created_at: '2026-12-11T10:00:00.000Z', asked_last4: '6789' })];
    await asEmployee(page, signIn, cognito, modules, employee);
    await myDetails(page, reqs!);
    const bank = cardTitled(page, titleOf('bank account'));
    await btn(bank, W.cancel).click();
    await expect(page.getByText(W.cancelAsk, { exact: true }), 'the question').toBeVisible();
    await btn(asking(page), W.keep).click();
    await expect(page.getByText(W.cancelAsk, { exact: true }), 'Keep it closes the question').toBeHidden();
    await page.waitForTimeout(300);
    expect(reqs!.of('cancel'), 'Keep it sends nothing').toEqual([]);
    await expect(bank, 'and the card stays').toBeVisible();
    // Again, and this time cancel. Pressed twice while it sends: one call.
    await btn(bank, W.cancel).click();
    await expect(page.getByText(W.cancelAsk, { exact: true })).toBeVisible();
    reqs!.holding.add('cancel');
    const yes = btn(asking(page), W.cancel);
    await yes.click();
    await yes.click({ force: true, timeout: 2_000 }).catch(() => undefined);
    await page.waitForTimeout(400);
    reqs!.holding.delete('cancel');
    reqs!.release();
    await expect(bank, 'the cancelled request is not shown').toHaveCount(0);
    await expect(cardTitled(page, titleOf('tax number')), 'the other one stays').toBeVisible();
    const sent = reqs!.of('cancel');
    expect(sent.length, 'one cancel').toBe(1);
    expect(sent[0]!.path, 'for that request, by its id only').toBe(`/v1/me/requests/${rid(7)}/cancel`);
    expect(sent[0]!.query, 'no query').toBe('');
    expect(NAMES.filter((k) => sent[0]!.body && typeof sent[0]!.body === 'object' && k in sent[0]!.body), 'the body names nobody').toEqual([]);
  });
});

// ================================================================ AC-C2 The two buttons
test.describe('AC-C2 Change bank account and Request a change', () => {
  test('AC-C2 For an active record: Change bank account in Bank account opens /me/bank, Request a change in Identity opens /me/requests/new; a waiting bank request hides Change bank account only; a waiting ID request hides neither; a declined or cancelled bank request shows it again', async ({ page, signIn, cognito, modules, mine, reqs, employee }) => {
    mine!.details = details();
    await asEmployee(page, signIn, cognito, modules, employee);
    await myDetails(page, reqs!);
    const change = control(section(page, 'Bank account'), W.changeBank);
    const request = control(section(page, 'Identity'), W.requestChange);
    await expect(change, 'Change bank account in the Bank account section').toBeVisible();
    await expect(request, 'Request a change in the Identity section').toBeVisible();
    await change.click();
    await expect(page).toHaveURL(/\/me\/bank$/);
    await page.goBack();
    await myDetails(page, reqs!);
    await control(section(page, 'Identity'), W.requestChange).click();
    await expect(page).toHaveURL(/\/me\/requests\/new$/);

    const states: [Mine[], boolean, string][] = [
      [[mineOf({ request_type: 'bank_account' })], false, 'a bank request waits'],
      [[mineOf({ request_type: 'id_number', asked_last4: '2086' })], true, 'an ID request waits'],
      [[mineOf({ request_type: 'bank_account', status: 'declined', decided_at: '2026-12-11T08:00:00.000Z', reason: 'Wrong letter' })], true, 'the bank request was declined'],
      [[mineOf({ request_type: 'bank_account', status: 'cancelled', decided_at: '2026-12-11T08:00:00.000Z' })], true, 'the bank request was cancelled'],
    ];
    for (const [list, shown, what] of states) {
      reqs!.requests = list;
      const reads = reqs!.of('list').length;
      await page.goto('/me');
      await myDetails(page, reqs!);
      await expect.poll(() => reqs!.of('list').length, `${what}: the list is read`).toBeGreaterThan(reads);
      if (list[0]!.status !== 'cancelled') await expect(cards(page), `${what}: its card is drawn`).toHaveCount(1);
      await expect(control(main(page), W.changeBank), `${what}: Change bank account ${shown ? 'shows' : 'is hidden'}`).toHaveCount(shown ? 1 : 0);
      await expect(control(section(page, 'Identity'), W.requestChange), `${what}: Request a change still shows`).toBeVisible();
    }
  });

  test('AC-C2 A closed record (LEFT, WITHDRAWN): neither Change bank account nor Request a change', async ({ page, signIn, cognito, modules, mine, reqs, employee }) => {
    reqs!.requests = [mineOf({ request_type: 'tax_number', status: 'approved', decided_at: '2026-12-10T08:00:00.000Z', effective_from: '2026-12-10' })];
    mine!.details = details();
    await asEmployee(page, signIn, cognito, modules, employee);
    await myDetails(page, reqs!);
    await expect(control(main(page), W.changeBank), 'active: shown').toBeVisible();
    for (const status of ['LEFT', 'WITHDRAWN']) {
      mine!.details = details({ me: { status } });
      reqs!.profile = { ...reqs!.profile!, status };
      await page.reload();
      await myDetails(page, reqs!);
      await expect(cards(page), `${status}: the page has drawn its requests`).toHaveCount(1);
      await expect(control(main(page), W.changeBank), `${status}: no Change bank account`).toHaveCount(0);
      await expect(control(main(page), W.requestChange), `${status}: no Request a change`).toHaveCount(0);
    }
  });
});

// ================================================================ AC-C3 Change bank account
test.describe('AC-C3 /me/bank Change bank account', () => {
  test('AC-C3 The page in the kit\'s words: Back to My details, "Change your bank account" and its lead, Bank, Account number (number keyboard, no autocomplete), Account type (Cheque, Savings, Transmission), "Bank letter or statement" taking a PDF, JPG or PNG with the camera not forced, Send to HR, and "After you send it" with the kit\'s two lines and not the Batsi line; no file call before a file is chosen', async ({ page, signIn, cognito, modules, reqs, employee }) => {
    await asEmployee(page, signIn, cognito, modules, employee, '/me/bank');
    await opened(page, '/me/bank', W.bankHeading);
    await expect(main(page).getByText(W.bankLead, { exact: true }), 'the kit\'s lead').toBeVisible();
    await expect(main(page).getByRole('textbox', { name: 'Bank', exact: true }), 'Bank, a text box').toBeVisible();
    const account = field(page, 'Account number');
    await expect(account, 'number keyboard').toHaveAttribute('inputmode', 'numeric');
    await expect(account, 'no autocomplete').toHaveAttribute('autocomplete', 'off');
    const types = await field(page, 'Account type').locator('option:not([disabled])').allInnerTexts();
    expect(types.map(clean).filter((t) => t !== ''), 'Cheque, Savings, Transmission').toEqual(['Cheque', 'Savings', 'Transmission']);
    const file = field(page, W.bankProof);
    await expect(file, 'a file box').toHaveAttribute('type', 'file');
    expect(((await file.getAttribute('accept')) ?? '').split(',').map((s) => s.trim()).sort(), 'PDF, JPG or PNG').toEqual(['application/pdf', 'image/jpeg', 'image/png']);
    expect(await file.getAttribute('capture'), 'the camera is not forced: the phone offers both').toBeNull();
    await expect(sendBtn(page), 'Send to HR').toBeVisible();
    await expect(main(page).getByText(W.after, { exact: true }), 'After you send it').toBeVisible();
    for (const l of W.afterLines) await expect(main(page).getByText(l, { exact: true }), l).toBeVisible();
    const text = clean(await main(page).innerText());
    expect(text, 'the Batsi line is left out (D-373.27)').not.toContain(W.batsiLine);
    expect(text, 'no Batsi at all').not.toContain('Batsi');
    expect(await everything(page), 'never "Masked"').not.toMatch(/\bMasked\b/);
    expect(reqs!.of('link').length + reqs!.of('put').length + reqs!.of('create').length, 'no file or create call before a file is chosen').toBe(0);
    await control(main(page), W.back).click();
    await expect(page, 'Back to My details').toHaveURL(/\/me$/);
  });

  test('AC-C3 The file goes up when chosen: one proof link (bank_account, the file\'s name, type and size), then one PUT of the file to that address with its type and no sign-in token, then "{file} · uploaded"; Send to HR stays off until every field is filled and the file is up, and while it uploads', async ({ page, signIn, cognito, modules, reqs, employee }) => {
    await asEmployee(page, signIn, cognito, modules, employee, '/me/bank');
    await opened(page, '/me/bank', W.bankHeading);
    await expect(sendBtn(page), 'off on an empty form').toBeDisabled();
    await fillBank(page);
    await expect(sendBtn(page), 'off with no file').toBeDisabled();
    reqs!.holding.add('put');
    await field(page, W.bankProof).setInputFiles(PDF);
    await expect.poll(() => reqs!.of('put').length, 'the upload starts when the file is chosen').toBe(1);
    await expect(sendBtn(page), 'off while it uploads').toBeDisabled();
    reqs!.holding.delete('put');
    reqs!.release();
    await expect(main(page).getByText(`${PDF.name} · uploaded`, { exact: true }), '"{file} · uploaded"').toBeVisible();
    await expect(sendBtn(page), 'on once everything is there').toBeEnabled();
    const links = reqs!.of('link');
    expect(links.length, 'one proof link').toBe(1);
    expect(links[0]!.body, 'the link names the type and the file, nothing else').toEqual({ request_type: 'bank_account', fileName: PDF.name, contentType: 'application/pdf', fileSize: PDF.buffer.length });
    const put = reqs!.of('put').filter((c) => c.method === 'PUT');
    expect(put.length, 'one PUT').toBe(1);
    expect(`${FILE_HOST}${put[0]!.path}${put[0]!.query}`, 'to the address it was given').toBe(reqs!.issued[0]!.url);
    expect(put[0]!.headers['content-type'], 'with the file\'s type').toBe('application/pdf');
    expect(put[0]!.size, 'the whole file').toBe(PDF.buffer.length);
    expect(put[0]!.auth, 'no sign-in token to the file store').toBe('');
    expect(links[0]!.seq, 'the link comes first').toBeLessThan(put[0]!.seq);
    expect(reqs!.of('create'), 'nothing sent to HR yet').toEqual([]);
    // Each field counts.
    for (const [label, refill] of [['Bank', 'Capitec'], ['Account number', NEW_ACCOUNT]] as const) {
      await field(page, label).fill('');
      await expect(sendBtn(page), `off without ${label}`).toBeDisabled();
      await field(page, label).fill(refill);
      await expect(sendBtn(page), `on again with ${label}`).toBeEnabled();
    }
    // Account type counts too: a fresh form with everything but the type.
    await page.reload();
    await opened(page, '/me/bank', W.bankHeading);
    await field(page, 'Bank').fill('Capitec');
    await field(page, 'Account number').fill(NEW_ACCOUNT);
    await upload(page, W.bankProof, PDF);
    await expect(sendBtn(page), 'off without Account type').toBeDisabled();
    await field(page, 'Account type').selectOption('Savings');
    await expect(sendBtn(page), 'on again with Account type').toBeEnabled();
  });

  test('AC-C3 Send: proof link, PUT, then one create, in that order, with request_type, the value (bank, account number, type; no branch), the proof id and the file name and nothing naming a person; a second press while it sends makes no second call; after 201 back on /me with "Your bank account change" waiting at the top and the full account number nowhere', async ({ page, signIn, cognito, modules, mine, reqs, employee }) => {
    mine!.details = details();
    const logs: string[] = [];
    page.on('console', (m) => logs.push(m.text()));
    await asEmployee(page, signIn, cognito, modules, employee, '/me/bank');
    await opened(page, '/me/bank', W.bankHeading);
    await fillBank(page);
    await upload(page, W.bankProof, PDF);
    reqs!.holding.add('create');
    await sendBtn(page).click();
    await typePassword(page, 'employee'); // NH-558
    await askButton(askDialog(page, 'employee'), 'Send to HR').click({ force: true, timeout: 2_000 }).catch(() => undefined); // NH-558: the second press is on the box's own button
    await page.waitForTimeout(400);
    reqs!.holding.delete('create');
    reqs!.release();
    await expect(page, 'back on My details').toHaveURL(/\/me$/);
    const creates = reqs!.of('create');
    expect(creates.length, 'one create').toBe(1);
    const [link, put, create] = [reqs!.of('link')[0]!, reqs!.of('put').filter((c) => c.method === 'PUT')[0]!, creates[0]!];
    expect(link.seq < put.seq && put.seq < create.seq, 'proof link, then PUT, then create').toBe(true);
    expect(Object.keys(create.body).sort(), 'request_type, value, proof_id and file_name only').toEqual(['file_name', 'proof_id', 'request_type', 'value']);
    expect(create.body.request_type).toBe('bank_account');
    expect(Object.keys(create.body.value).sort(), 'bank, account number and type; the page never sends a branch').toEqual(['account_number', 'bank', 'type']);
    expect(create.body.value.bank).toBe('Capitec');
    expect(String(create.body.value.account_number).replace(/\s+/g, ''), 'the account number typed').toBe(NEW_ACCOUNT);
    expect(create.body.value.type).toBe('Savings');
    expect(create.body.proof_id, 'the proof id the link gave').toBe(reqs!.issued[0]!.proof_id);
    expect(create.body.file_name, 'the file\'s name').toBe(PDF.name);
    expect(create.path, 'POST /v1/me/requests').toBe('/v1/me/requests');
    expect(create.query, 'no query').toBe('');
    await myDetails(page, reqs!);
    const card = cardTitled(page, titleOf('bank account'));
    await expect(card, 'the new request at the top').toBeVisible();
    await expect(card.getByText(W.waiting, { exact: true })).toBeVisible();
    await expect(card, 'sent today').toContainText(dated('Sent ', '12 Dec', `. ${W.bankWaitingLine}`));
    expect(await before(card, heading(page, 'Contact')), 'at the top').toBe(true);
    await expect(control(main(page), W.changeBank), 'and no Change bank account while it waits').toHaveCount(0);
    await nowhere(page, [NEW_ACCOUNT], logs, 'after sending');
  });

  test('AC-C3 States: a failed link, a refused upload and no network give "The file could not be uploaded. Try again." with Send off, and choosing the file again uploads it; REQUEST_OPEN gives W-373.4\'s line; problems show under their fields; PROOF_MISSING gives "Upload the proof first." at the file box; 500, RECORD_CLOSED and no network give "This could not be sent. Your changes are still here. Try again." with every value kept and Send on again', async ({ page, signIn, cognito, modules, reqs, employee }) => {
    await asEmployee(page, signIn, cognito, modules, employee, '/me/bank');
    await opened(page, '/me/bank', W.bankHeading);
    await fillBank(page);
    const failed = main(page).getByText(W.uploadFailed, { exact: true });
    for (const [kind, canned, what] of [['link', { status: 500, body: { error: 'Something went wrong' } }, 'the link fails'], ['link', { status: 400, body: { error: 'Unsupported contentType.' } }, 'the link is refused'], ['put', { status: 403 }, 'the store refuses the PUT'], ['put', 'offline', 'no network for the PUT']] as const) {
      reqs!.next[kind].push(canned as any);
      await field(page, W.bankProof).setInputFiles(PDF);
      await expect(failed, `${what}: W-373.4`).toBeVisible();
      await expect(main(page).getByText(`${PDF.name} · uploaded`, { exact: true }), `${what}: not uploaded`).toHaveCount(0);
      await expect(sendBtn(page), `${what}: Send stays off`).toBeDisabled();
    }
    expect(reqs!.of('put').filter((c) => c.method === 'PUT').length, 'no PUT without a link').toBe(2);
    await upload(page, W.bankProof, PDF);
    await expect(failed, 'choosing the file again uploads it').toBeHidden();
    await expect(sendBtn(page)).toBeEnabled();
    expect(reqs!.of('create'), 'nothing sent while uploads failed').toEqual([]);

    // REQUEST_OPEN.
    reqs!.next.create.push({ status: 409, body: { error: 'REQUEST_OPEN' } });
    await sendBtn(page).click();
    await typePassword(page, 'employee'); // NH-558
    await expect(main(page).getByText(W.bankOpen, { exact: true }), 'REQUEST_OPEN: W-373.4').toBeVisible();
    await expect(page, 'stays on the page').toHaveURL(/\/me\/bank$/);
    // Problems under their fields.
    reqs!.next.create.push({ status: 400, body: { problems: { bank: W.required, account_number: W.required, type: W.required } } });
    await sendBtn(page).click();
    await typePassword(page, 'employee'); // NH-558
    for (const l of ['Bank', 'Account number', 'Account type']) await expect(field(page, l), `the problem under ${l}`).toHaveAccessibleDescription(new RegExp(W.required));
    // PROOF_MISSING.
    reqs!.next.create.push({ status: 400, body: { error: 'PROOF_MISSING' } });
    await sendBtn(page).click();
    await typePassword(page, 'employee'); // NH-558
    await expect(field(page, W.bankProof), 'PROOF_MISSING: at the file box (W-373.7)').toHaveAccessibleDescription(new RegExp(W.proofFirst.replace('.', '\\.')));
    // Everything else: the app's line, the values kept, Send on again. Each on a fresh form, so no line is left from the one before.
    for (const [canned, what] of [[{ status: 500, body: { error: 'Something went wrong' } }, '500'], [{ status: 409, body: { error: 'RECORD_CLOSED' } }, 'RECORD_CLOSED'], ['offline', 'no network']] as const) {
      await page.reload();
      await opened(page, '/me/bank', W.bankHeading);
      await fillBank(page);
      await expect(main(page).getByText(W.sendFailed, { exact: true }), `${what}: a fresh form`).toHaveCount(0);
      await upload(page, W.bankProof, PDF);
      reqs!.next.create.push(canned as any);
      await sendBtn(page).click();
      await typePassword(page, 'employee'); // NH-558
      await expect(main(page).getByText(W.sendFailed, { exact: true }), `${what}: W-373.4`).toBeVisible();
      await expect(field(page, 'Bank'), `${what}: the bank kept`).toHaveValue('Capitec');
      await expect(field(page, 'Account number'), `${what}: the account number kept`).toHaveValue(NEW_ACCOUNT);
      await expect(field(page, 'Account type'), `${what}: the type kept`).toHaveValue('Savings');
      await expect(sendBtn(page), `${what}: Send on again`).toBeEnabled();
      await expect(page, `${what}: still on the page`).toHaveURL(/\/me\/bank$/);
    }
  });
});

// ================================================================ AC-C4 Request a change
test.describe('AC-C4 /me/requests/new Request a change', () => {
  test('AC-C4 The page: "Request a change", "What do you want to change?" with Legal name, ID number, Tax number and Date of birth (no bank account); a type already waiting is disabled with "Waiting for HR"; each choice shows its fields and its proof box; Send to HR and the kit\'s two "After you send it" lines, not the Batsi line', async ({ page, signIn, cognito, modules, reqs, employee }) => {
    reqs!.requests = [
      mineOf({ request_id: rid(3), request_type: 'id_number', asked_last4: '2086' }),
      mineOf({ request_id: rid(2), request_type: 'bank_account' }),
      mineOf({ request_id: rid(1), request_type: 'tax_number', status: 'declined', decided_at: '2026-12-10T08:00:00.000Z', reason: 'Not readable', asked_last4: '6789' }),
    ];
    await asEmployee(page, signIn, cognito, modules, employee, '/me/requests/new');
    await opened(page, '/me/requests/new', W.newHeading);
    await expect(main(page).getByText(W.what, { exact: true }), 'the question (W-373.5)').toBeVisible();
    for (const c of CHOICES) await expect(choice(page, c.label), c.label).toHaveCount(1);
    await expect(choice(page, 'Bank account'), 'bank changes stay on /me/bank').toHaveCount(0);
    await expect(choice(page, 'ID number'), 'a waiting type is disabled').toBeDisabled();
    await expect(main(page).getByText(W.waiting, { exact: true }), 'with "Waiting for HR"').toHaveCount(1);
    for (const l of ['Legal name', 'Tax number', 'Date of birth']) await expect(choice(page, l), `${l}: not waiting, so open`).toBeEnabled();
    await expect(sendBtn(page), 'Send to HR').toBeVisible();
    await expect(sendBtn(page), 'off before a choice').toBeDisabled();
    await expect(main(page).getByText(W.after, { exact: true })).toBeVisible();
    for (const l of W.afterLines) await expect(main(page).getByText(l, { exact: true }), l).toBeVisible();
    expect(clean(await main(page).innerText()), 'no Batsi line').not.toContain('Batsi');
    // Each choice: its fields and proof box (nothing waiting now).
    reqs!.requests = [];
    await page.reload();
    await opened(page, '/me/requests/new', W.newHeading);
    const fields: Record<string, string[]> = { legal_name: ['First name', 'Last name'], id_number: ['ID number'], tax_number: ['Tax number'], date_of_birth: ['Date of birth'] };
    for (const c of CHOICES) {
      await choose(page, c.label);
      for (const f of fields[c.type]!) await expect(field(page, f).first(), `${c.label}: ${f}`).toBeVisible();
      await expect(field(page, c.proof), `${c.label}: the proof box "${c.proof}"`).toHaveAttribute('type', 'file');
      await expect(main(page).locator('input[type="file"]'), `${c.label}: one proof box`).toHaveCount(1);
      expect(((await field(page, c.proof).getAttribute('accept')) ?? '').split(',').map((s) => s.trim()).sort(), `${c.label}: PDF, JPG or PNG`).toEqual(['application/pdf', 'image/jpeg', 'image/png']);
    }
    await expect(field(page, 'ID number').or(field(page, 'Tax number')).or(field(page, 'First name')), 'only the chosen type\'s fields').toHaveCount(0);
    await choose(page, 'ID number');
    await expect(field(page, 'ID number'), 'the ID box: number keyboard').toHaveAttribute('inputmode', 'numeric');
    expect(await everything(page), 'never "Masked"').not.toMatch(/\bMasked\b/);
  });

  test('AC-C4 Send each type: proof link with the type, PUT, then one create with the type\'s value, the proof id and the file name; Send off until filled and uploaded; back on /me with "Your {detail} change" and "Sent {date}. HR will check it."; the new number or name nowhere', async ({ page, signIn, cognito, modules, mine, reqs, employee }) => {
    mine!.details = details();
    const logs: string[] = [];
    page.on('console', (m) => logs.push(m.text()));
    await asEmployee(page, signIn, cognito, modules, employee, '/me/requests/new');
    // `clear` empties a box after the file is up, to show the box counts on its own (the date picker has no plain way to empty it).
    const plan: { c: (typeof CHOICES)[number]; file: typeof PDF; fill: () => Promise<void>; clear?: () => Promise<void>; value: Record<string, string> }[] = [
      { c: CHOICES[0], file: PDF, fill: async () => { await field(page, 'First name').fill('Thandiwe'); await field(page, 'Last name').fill('Ndlovu'); }, clear: async () => field(page, 'Last name').fill(''), value: { first_name: 'Thandiwe', last_name: 'Ndlovu' } },
      { c: CHOICES[1], file: PNG, fill: async () => field(page, 'ID number').fill(NEW_ID), clear: async () => field(page, 'ID number').fill(''), value: { id_number: NEW_ID } },
      { c: CHOICES[2], file: JPG, fill: async () => field(page, 'Tax number').fill(NEW_TAX), clear: async () => field(page, 'Tax number').fill(''), value: { tax_number: NEW_TAX } },
      { c: CHOICES[3], file: PNG, fill: async () => fillDate(page, '1994-07-15'), value: { date_of_birth: '1994-07-15' } },
    ];
    for (const [i, p] of plan.entries()) {
      await opened(page, '/me/requests/new', W.newHeading);
      await expect.poll(() => reqs!.of('list').length, 'the page reads the list for the waiting types').toBeGreaterThan(i);
      await choose(page, p.c.label);
      await expect(sendBtn(page), `${p.c.label}: off before anything`).toBeDisabled();
      await p.fill();
      await expect(sendBtn(page), `${p.c.label}: off with no file`).toBeDisabled();
      await upload(page, p.c.proof, p.file);
      await expect(sendBtn(page), `${p.c.label}: on`).toBeEnabled();
      if (p.clear) {
        await p.clear();
        await expect(sendBtn(page), `${p.c.label}: off again with the file up but a box empty`).toBeDisabled();
        await p.fill();
        await expect(sendBtn(page), `${p.c.label}: on again`).toBeEnabled();
      }
      await sendBtn(page).click();
      await expect(page, `${p.c.label}: back on My details`).toHaveURL(/\/me$/);
      const link = reqs!.of('link').at(-1)!;
      const put = reqs!.of('put').filter((c) => c.method === 'PUT').at(-1)!;
      const create = reqs!.of('create').at(-1)!;
      expect(reqs!.of('create').length, `${p.c.label}: one create`).toBe(i + 1);
      expect(link.body, `${p.c.label}: the link names its type and the file`).toEqual({ request_type: p.c.type, fileName: p.file.name, contentType: p.file.mimeType, fileSize: p.file.buffer.length });
      expect(put.auth, `${p.c.label}: no sign-in token to the store`).toBe('');
      expect(link.seq < put.seq && put.seq < create.seq, `${p.c.label}: link, PUT, create`).toBe(true);
      expect(Object.keys(create.body).sort(), `${p.c.label}: the create's keys`).toEqual(['file_name', 'proof_id', 'request_type', 'value']);
      expect(create.body.request_type).toBe(p.c.type);
      const sentValue = Object.fromEntries(Object.entries(create.body.value ?? {}).map(([k, v]) => [k, p.c.type === 'id_number' || p.c.type === 'tax_number' ? String(v).replace(/\s+/g, '') : v]));
      expect(sentValue, `${p.c.label}: the value in the server's shape`).toEqual(p.value);
      expect(create.body.proof_id, `${p.c.label}: the proof id the link gave`).toBe(reqs!.issued.at(-1)!.proof_id);
      expect(create.body.file_name).toBe(p.file.name);
      await myDetails(page, reqs!);
      const card = cardTitled(page, titleOf(p.c.detail));
      await expect(card.getByText(W.waiting, { exact: true }), `${p.c.label}: waiting at the top`).toBeVisible();
      await expect(card, `${p.c.label}: W-373.4`).toContainText(dated('Sent ', '12 Dec', '. HR will check it.'));
      await nowhere(page, [NEW_ID, NEW_TAX, 'Ndlovu', '15 Jul 1994', '1994-07-15'], logs, `${p.c.label}: after sending`);
      await page.goto('/me/requests/new');
    }
  });

  test('AC-C4 States: the server\'s problems under their fields (ID number, tax number, first and last name, date of birth); SAME_AS_NOW gives "This is the same as what we have."; PROOF_MISSING "Upload the proof first." at the file box; a failed upload "The file could not be uploaded. Try again."; 500 "This could not be sent. Your changes are still here. Try again." with the value kept', async ({ page, signIn, cognito, modules, reqs, employee }) => {
    await asEmployee(page, signIn, cognito, modules, employee, '/me/requests/new');
    await opened(page, '/me/requests/new', W.newHeading);
    // ID number: the server's check.
    await choose(page, 'ID number');
    await field(page, 'ID number').fill('940714');
    await upload(page, 'ID document', PNG);
    await sendBtn(page).click();
    await expect(field(page, 'ID number'), 'under the ID box').toHaveAccessibleDescription(new RegExp(W.idProblem.replace(/\./g, '\\.')));
    await expect(field(page, 'ID number'), 'the typed value stays').toHaveValue('940714');
    // Tax number.
    await choose(page, 'Tax number');
    await field(page, 'Tax number').fill('12345');
    await upload(page, 'SARS letter', JPG);
    await sendBtn(page).click();
    await expect(field(page, 'Tax number'), 'under the tax box (W-373.7)').toHaveAccessibleDescription(new RegExp(W.taxProblem.replace(/\./g, '\\.')));
    // Legal name: each box its own problem.
    await choose(page, 'Legal name');
    await field(page, 'First name').fill('T'.repeat(101));
    await field(page, 'Last name').fill('Mokoena');
    await upload(page, 'Marriage certificate or ID', PDF);
    reqs!.next.create.push({ status: 400, body: { problems: { first_name: W.tooLong, last_name: W.required } } });
    await sendBtn(page).click();
    await expect(field(page, 'First name'), 'under First name').toHaveAccessibleDescription(new RegExp(W.tooLong));
    await expect(field(page, 'Last name'), 'under Last name').toHaveAccessibleDescription(new RegExp(W.required));
    // SAME_AS_NOW: the server's check against the record (Thandiwe Mokoena).
    await field(page, 'First name').fill('Thandiwe');
    await sendBtn(page).click();
    await expect(main(page).getByText(W.same, { exact: true }), 'SAME_AS_NOW (W-373.7)').toBeVisible();
    // Date of birth: tomorrow is refused by the server.
    await choose(page, 'Date of birth');
    await fillDate(page, '2026-12-13');
    await upload(page, 'ID document', PNG);
    await sendBtn(page).click();
    await expect(field(page, 'Date of birth').first(), 'under the date (W-373.7)').toHaveAccessibleDescription(new RegExp(W.dateProblem));
    // PROOF_MISSING.
    await fillDate(page, '1994-07-15');
    reqs!.next.create.push({ status: 400, body: { error: 'PROOF_MISSING' } });
    await sendBtn(page).click();
    await expect(field(page, 'ID document'), 'at the file box').toHaveAccessibleDescription(new RegExp(W.proofFirst.replace('.', '\\.')));
    // A failed upload.
    reqs!.next.put.push({ status: 403 });
    await field(page, 'ID document').setInputFiles(PNG);
    await expect(main(page).getByText(W.uploadFailed, { exact: true }), 'a failed upload (W-373.4)').toBeVisible();
    await expect(sendBtn(page), 'Send off').toBeDisabled();
    // 500.
    await upload(page, 'ID document', PNG);
    reqs!.next.create.push({ status: 500, body: { error: 'Something went wrong' } });
    await sendBtn(page).click();
    await expect(main(page).getByText(W.sendFailed, { exact: true }), '500 (W-373.4)').toBeVisible();
    await expect(page, 'still on the page').toHaveURL(/\/me\/requests\/new$/);
    await expect(sendBtn(page), 'Send on again').toBeEnabled();
    expect(reqs!.of('create').filter((c) => c.body?.request_type === 'date_of_birth').at(-1)!.body.value, 'the date kept and sent again as typed').toEqual({ date_of_birth: '1994-07-15' });
  });
});

// ================================================================ AC-C5 One request
test.describe('AC-C5 /me/requests/:id', () => {
  test('AC-C5 A waiting request, from the list read only: its title, Waiting for HR, "Sent {date}", the file name as plain text, and Cancel request, which sends one cancel for it', async ({ page, signIn, cognito, modules, reqs, employee }) => {
    reqs!.requests = [mineOf({ request_id: rid(1), request_type: 'bank_account', created_at: '2026-12-08T22:30:00.000Z', file_name: 'Bank letter, 8 Dec 2026.pdf' })];
    await asEmployee(page, signIn, cognito, modules, employee, `/me/requests/${rid(1)}`);
    await expect(main(page).getByRole('heading', { name: /bank account/i }).first(), 'the type\'s title').toBeVisible({ timeout: 15_000 });
    await expect(main(page).getByText(W.waiting, { exact: true }), 'Waiting for HR').toBeVisible();
    await expect(main(page), '"Sent {date}", in Johannesburg').toContainText(dated('Sent ', '9 Dec'));
    await expect(main(page).getByText('Bank letter, 8 Dec 2026.pdf', { exact: true }), 'the file name').toBeVisible();
    await expect(main(page).getByRole('link', { name: /Bank letter/ }), 'no link to the file').toHaveCount(0);
    await page.waitForTimeout(300);
    expect(reqs!.calls.filter((c) => c.method !== 'OPTIONS').map((c) => `${c.method} ${c.path}`), 'the list read only').toEqual(['GET /v1/me/requests']);
    await btn(main(page), W.cancel).click();
    // Child lock nh-373-me.1 (NH-439, step C L-2): the question is required here, and Keep it is tried first.
    const question = page.getByText(W.cancelAsk, { exact: true });
    await expect(question, 'Cancel request asks "Cancel this request?"').toBeVisible();
    await page.waitForTimeout(300);
    expect(reqs!.of('cancel'), 'nothing is sent while it asks').toEqual([]);
    await btn(asking(page), W.keep).click();
    await expect(question, 'Keep it closes the question').toBeHidden();
    await page.waitForTimeout(300);
    expect(reqs!.of('cancel'), 'Keep it sends nothing').toEqual([]);
    await expect(main(page).getByText(W.waiting, { exact: true }), 'and the request still says Waiting for HR').toBeVisible();
    await btn(main(page), W.cancel).click();
    await expect(question, 'Cancel request asks again').toBeVisible();
    await btn(asking(page), W.cancel).click();
    await expect.poll(() => reqs!.of('cancel').length, 'one cancel').toBe(1);
    expect(reqs!.of('cancel')[0]!.path, 'for this request').toBe(`/v1/me/requests/${rid(1)}/cancel`);
  });

  test('AC-C5 Approved shows Approved and "From {effective date}"; declined shows Declined and "Reason: {reason}"; neither offers Cancel request', async ({ page, signIn, cognito, modules, reqs, employee }) => {
    reqs!.requests = [
      mineOf({ request_id: rid(2), request_type: 'tax_number', status: 'declined', created_at: '2026-12-03T07:00:00.000Z', decided_at: '2026-12-04T07:00:00.000Z', reason: 'The letter is for another person.', file_name: 'SARS letter.jpg', asked_last4: '6789' }),
      mineOf({ request_id: rid(1), request_type: 'bank_account', status: 'approved', created_at: '2026-12-03T07:00:00.000Z', decided_at: '2026-12-10T22:30:00.000Z', effective_from: '2026-12-11', reason: PLANTED }), // child lock nh-373-me.1 (NH-439, step C L-1): a reason the data carries on an approved request, which no screen may show
    ];
    await asEmployee(page, signIn, cognito, modules, employee, `/me/requests/${rid(1)}`);
    await expect(main(page).getByRole('heading', { name: /bank account/i }).first()).toBeVisible({ timeout: 15_000 });
    await expect(main(page).getByText(W.approved, { exact: true }), 'Approved').toBeVisible();
    await expect(main(page), '"From {effective date}"').toContainText(dated('From ', '11 Dec'));
    await expect(main(page), '"Sent {date}" still').toContainText(dated('Sent ', '3 Dec'));
    await expect(btn(main(page), W.cancel), 'no Cancel request').toHaveCount(0);
    await expect(main(page), 'an approved request shows no reason line').not.toContainText('Reason:');
    await expect(main(page), 'and none of the planted words').not.toContainText(PLANTED);
    await page.goto(`/me/requests/${rid(2)}`);
    await expect(main(page).getByRole('heading', { name: /tax number/i }).first()).toBeVisible({ timeout: 15_000 });
    await expect(main(page).getByText(W.declined, { exact: true }), 'Declined').toBeVisible();
    await expect(main(page), 'the reason').toContainText('Reason: The letter is for another person.');
    await expect(btn(main(page), W.cancel), 'no Cancel request').toHaveCount(0);
  });

  test('AC-C5 Not found: an id that is not in the employee\'s list (another person\'s, made up, not an id) shows "We can\'t find this request." and Back to My details, no request and no cancel', async ({ page, signIn, cognito, modules, reqs, employee }) => {
    reqs!.requests = [mineOf({ request_id: rid(1) })];
    await asEmployee(page, signIn, cognito, modules, employee, `/me/requests/${rid(66)}`);
    for (const id of [rid(66), 'req_00000000-0000-7000-8000-000000000000', 'p-thandi']) {
      await page.goto(`/me/requests/${id}`);
      await expect(main(page).getByText(W.notFound, { exact: true }), `${id}: W-373.4`).toBeVisible({ timeout: 15_000 });
      await expect(control(main(page), W.back), `${id}: Back to My details`).toBeVisible();
      await expect(main(page).getByText(W.waiting, { exact: true }), `${id}: no request drawn`).toHaveCount(0);
      await expect(btn(main(page), W.cancel), `${id}: no Cancel request`).toHaveCount(0);
    }
    expect(reqs!.calls.filter((c) => c.method !== 'OPTIONS' && c.kind !== 'list'), 'only list reads').toEqual([]);
    await control(main(page), W.back).click();
    await expect(page).toHaveURL(/\/me$/);
  });
});

// ================================================================ AC-C6 Phone, and nothing else
test.describe('AC-C6 Phone and calls', () => {
  test('AC-C6 At 390 wide: My details (the card\'s View and Cancel request, Change bank account, Request a change), /me/bank, /me/requests/new and a request page have every heading, field, file box and button visible, not under the top bar, not covered, 44 px tall, with no sideways scroll; the account and ID boxes use the number keyboard', async ({ page, signIn, cognito, modules, mine, reqs, employee }) => {
    test.skip(!phone(page), 'Phone only: 390 wide. AC-C1 to AC-C5 run at 1280 as well.');
    mine!.details = details();
    reqs!.requests = [mineOf({ request_id: rid(1), request_type: 'tax_number', asked_last4: '6789' })];
    await asEmployee(page, signIn, cognito, modules, employee);
    await myDetails(page, reqs!);
    const card = cardTitled(page, titleOf('tax number'));
    await reachable(page, 'My details', [
      { l: card.getByRole('heading', { name: titleOf('tax number'), exact: true }), tall: false }, { l: btn(card, W.view) }, { l: btn(card, W.cancel) },
      { l: control(main(page), W.changeBank) }, { l: control(main(page), W.requestChange) },
    ]);
    await page.goto('/me/bank');
    await opened(page, '/me/bank', W.bankHeading);
    await reachable(page, '/me/bank', [
      { l: page.getByRole('heading', { level: 1, name: W.bankHeading }), tall: false }, { l: control(main(page), W.back) },
      { l: field(page, 'Bank') }, { l: field(page, 'Account number') }, { l: field(page, 'Account type') }, { l: main(page).locator('pp-file-upload') }, { l: sendBtn(page) },
    ]);
    await expect(field(page, 'Account number'), 'the number keyboard').toHaveAttribute('inputmode', 'numeric');
    const waiting = reqs!.requests;
    reqs!.requests = [];
    await page.goto('/me/requests/new');
    await opened(page, '/me/requests/new', W.newHeading);
    await reachable(page, '/me/requests/new', [
      { l: page.getByRole('heading', { level: 1, name: W.newHeading }), tall: false }, ...CHOICES.map((c) => ({ l: choice(page, c.label), tall: false })), { l: sendBtn(page) },
    ]);
    for (const c of CHOICES) {
      await choose(page, c.label);
      const boxes = { legal_name: ['First name', 'Last name'], id_number: ['ID number'], tax_number: ['Tax number'], date_of_birth: ['Date of birth'] }[c.type];
      await reachable(page, `/me/requests/new, ${c.label}`, [...boxes.map((b) => ({ l: field(page, b).first() })), { l: main(page).locator('pp-file-upload') }, { l: sendBtn(page) }]);
    }
    await choose(page, 'ID number');
    await expect(field(page, 'ID number'), 'the number keyboard').toHaveAttribute('inputmode', 'numeric');
    reqs!.requests = waiting;
    await page.goto(`/me/requests/${rid(1)}`);
    await expect(main(page).getByRole('heading', { name: /tax number/i }).first()).toBeVisible({ timeout: 15_000 });
    await reachable(page, 'the request page', [{ l: main(page).getByRole('heading', { name: /tax number/i }).first(), tall: false }, { l: btn(main(page), W.cancel) }, { l: control(main(page), W.back) }]);
  });

  test('AC-C6 No other calls: through My details, a bank change, an ID change, a request page and a cancel, the pages call only /v1/me/… routes and the file address they were given; never /v1/people or /v1/employees; no person, employee or company id or the sign-in sub in any address or body; the sign-in token only goes to the API', async ({ page, signIn, cognito, modules, mine, reqs, employee }) => {
    mine!.details = details();
    reqs!.requests = [mineOf({ request_id: rid(1), request_type: 'tax_number', asked_last4: '6789' })];
    const seen: { method: string; url: string; body: string; auth: string }[] = [];
    page.on('request', (r: Request) => {
      const u = r.url();
      if (r.method() === 'OPTIONS' || !/^https?:/.test(u) || u.startsWith(new URL(page.url() || 'http://localhost').origin)) return;
      seen.push({ method: r.method(), url: u, body: r.postData() ?? '', auth: r.headers()['authorization'] ?? '' });
    });
    await asEmployee(page, signIn, cognito, modules, employee);
    await myDetails(page, reqs!);
    await page.goto('/me/bank');
    await opened(page, '/me/bank', W.bankHeading);
    await fillBank(page);
    await upload(page, W.bankProof, PDF);
    await sendBtn(page).click();
    await typePassword(page, 'employee'); // NH-558
    await expect(page).toHaveURL(/\/me$/);
    await page.goto('/me/requests/new');
    await opened(page, '/me/requests/new', W.newHeading);
    await choose(page, 'ID number');
    await field(page, 'ID number').fill(NEW_ID);
    await upload(page, 'ID document', PNG);
    await sendBtn(page).click();
    await expect(page).toHaveURL(/\/me$/);
    await page.goto(`/me/requests/${rid(1)}`);
    await btn(main(page), W.cancel).click();
    await expect(page.getByText(W.cancelAsk, { exact: true }), 'child lock nh-373-me.1: the question must show before the cancel is confirmed').toBeVisible();
    await btn(asking(page), W.cancel).click();
    await expect.poll(() => reqs!.of('cancel').length).toBe(1);
    await page.waitForTimeout(300);
    const api = seen.filter((s) => s.url.startsWith(`${API}/`));
    const store = seen.filter((s) => s.url.startsWith(`${FILE_HOST}/`));
    expect(api.filter((s) => /\/v1\/(people|employees)\b/.test(new URL(s.url).pathname)).map((s) => s.url), 'never a people or employees route').toEqual([]);
    const requestCalls = api.filter((s) => /\/v1\/me\/requests/.test(s.url)).map((s) => `${s.method} ${new URL(s.url).pathname}`);
    expect([...new Set(requestCalls)].sort(), 'the request calls are the four of the employee routes').toEqual([
      'GET /v1/me/requests', 'POST /v1/me/requests', `POST /v1/me/requests/${rid(1)}/cancel`, 'POST /v1/me/requests/proof-link',
    ].sort());
    for (const s of store) {
      expect(s.method, 'the file store gets PUTs only').toBe('PUT');
      expect(reqs!.issued.map((l) => l.url), 'to an address the link gave').toContain(s.url);
      expect(s.auth, 'no sign-in token to the file store').toBe('');
    }
    expect(store.length, 'two uploads').toBe(2);
    const sub = cognito!.subOf(employee.email)!;
    const ids = new RegExp(`p-[a-z0-9]|PERSON#|TENANT#|EMP-|${sub}|${NAMES.join('|')}`, 'i');
    for (const s of api.filter((x) => /\/v1\/me\//.test(x.url))) {
      expect(`${new URL(s.url).pathname}${new URL(s.url).search}`, `${s.method} ${new URL(s.url).pathname}: no id in the address`).not.toMatch(ids);
      expect(s.body, `${s.method} ${new URL(s.url).pathname}: no id in the body`).not.toMatch(ids);
    }
  });

  test('AC-C6 Only the employee: HR, an Admin and a signed-out visitor at /me/bank, /me/requests/new and /me/requests/{id} are sent where employeeGuard sends them, and no request call is made', async ({ page, signIn, cognito, modules, reqs, hr }) => {
    reqs!.requests = [mineOf({ request_id: rid(1) })];
    const paths = ['/me/bank', '/me/requests/new', `/me/requests/${rid(1)}`];
    await signInAs(page, signIn, cognito, modules, hr, /\/hr$/);
    for (const p of paths) {
      await page.goto(p);
      await expect(page, `HR at ${p}: sent away`).not.toHaveURL(new RegExp(`${p.replace(/\//g, '\\/')}$`));
    }
    await forgetSignIn(page);
    await signInAs(page, signIn, cognito, modules, ADMIN as unknown as Login, /\/admin\/ask-batsi$/);
    for (const p of paths) {
      await page.goto(p);
      await expect(page, `an Admin at ${p}: sent away`).not.toHaveURL(new RegExp(`${p.replace(/\//g, '\\/')}$`));
    }
    await forgetSignIn(page);
    for (const p of paths) {
      await page.goto(p);
      await expect(page, `signed out at ${p}: to the sign-in page`).toHaveURL(/\/sign-in/);
    }
    await page.waitForTimeout(400);
    expect(reqs!.calls.filter((c) => c.method !== 'OPTIONS'), 'no request call for anyone but the employee').toEqual([]);
  });
});
