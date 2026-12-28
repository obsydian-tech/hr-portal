import AxeBuilder from '@axe-core/playwright';
import type { Locator, Page } from '@playwright/test';
import { ON_DEV, expect, test as base, type Login } from './support/fixtures';
import type { CognitoFake, FakeAccount } from './support/cognito-fake';
import { ModulesFake } from './support/mod-02/modules-fake';
import { DocumentsFake, storedDocument, storedEmployee, type StoredEmployee } from './support/documents-fake';
import { InviteFake } from './support/onb-18/invite-fake';

/**
 * NH-496 On a phone, a High risk result stands above the documents (spec onboarding-cards/specs/NH-496.md, D-496.1 to 6).
 * One page: /hr/employees/:id. The two columns become one at 1023 wide and below, so a phone held sideways and a tablet count too; each
 * test sets the widths it is about, in both runs. Nothing changes on the server, so there is no dev test.
 * Only AC-1 is red before the build. AC-2 to AC-5 are guards: they hold today and must still hold after it. AC-6 is held by nh-484 AC-6.
 * Judged by where things stand, their order in the page and the words. No file text, hash or picture is pinned.
 */
type Fixtures = { docs: DocumentsFake | null; inv: InviteFake | null; modules: ModulesFake | null };
const test = base.extend<Fixtures>({
  docs: [async ({ context, baseURL }, use) => { if (ON_DEV) return use(null); const f = new DocumentsFake(new URL(baseURL!).origin); await f.install(context); await use(f); }, { auto: true }],
  inv: [async ({ context, baseURL }, use) => { if (ON_DEV) return use(null); const f = new InviteFake(new URL(baseURL!).origin); await f.install(context); await use(f); }, { auto: true }],
  modules: [async ({ context, cognito }, use) => { if (ON_DEV) return use(null); const f = new ModulesFake((e) => cognito!.subOf(e)); await f.install(context); await use(f); }, { auto: true }],
});
test.beforeEach(() => { test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the stand-ins.'); });

// ---------------------------------------------------------------- widths, words and one made-up person

type Size = { width: number; height: number };
const UPRIGHT: Size = { width: 390, height: 844 };
const SIDEWAYS: Size = { width: 844, height: 390 };
const COMPUTER: Size = { width: 1280, height: 800 };
/** One column at each of these: a phone upright, a phone sideways, a tablet upright, and the last width that always has one column. */
const ONE_COLUMN: Size[] = [UPRIGHT, SIDEWAYS, { width: 768, height: 1024 }, { width: 1023, height: 768 }];

const RISK = { LOW: 'Batsi rated the risk low', MEDIUM: 'Batsi rated the risk medium', HIGH: 'Batsi rated the risk high', UNKNOWN: 'Batsi could not check the risk' };
const REASON = 'The bank letter does not match the account holder.';
const AT = '2026-11-11T12:32:00Z';
const HIGH = { risk_band: 'HIGH', risk_reason: REASON, risk_assessed_at: AT };
const HIGH_TEXT = `Risk check ${RISK.HIGH} on 11 Nov 2026, 14:32. ${REASON}`;

const ID = '5d0c7b1e-83f2-4a69-b7d4-2e9a6c10f385';
const person = (over: Partial<StoredEmployee>) => ({
  employee: storedEmployee({ employee_id: ID, first_name: 'Naledi', last_name: 'Khumalo', job_title: 'Bookkeeper', department: 'Finance', email: 'naledi.khumalo@kestrel-foods.co.za', phone: '+27 82 941 7736', stage: 'DOCUMENTS_SUBMITTED', step: 'IN_REVIEW', risk_band: null, risk_reason: null, risk_assessed_at: null, ...over }),
  documents: [
    storedDocument({ document_id: 'doc-id', document_type: 'NATIONAL_ID', file_name: 'naledi-id.pdf', ocr_status: 'PASSED', uploaded_at: '2026-11-08T10:00:00Z', verification: { confidence: 96, idNumber: '9803145800876' } }),
    storedDocument({ document_id: 'doc-bank', document_type: 'BANK_CONFIRMATION', file_name: 'capitec-letter.pdf', ocr_status: 'MANUAL_REVIEW', uploaded_at: '2026-11-09T10:00:00Z', verification: { confidence: 64 } }),
  ],
});
const INVITED: Partial<StoredEmployee> = { step: 'INVITED', stage: 'INVITED' };

// ---------------------------------------------------------------- the page

const clean = (s: string) => s.replace(/\s+/g, ' ').trim();
const main = (page: Page) => page.locator('main');
const heading = (page: Page, name: string) => main(page).getByRole('heading', { level: 2, name, exact: true });
const card = (page: Page, name: string) => main(page).locator('.pp-card').filter({ has: page.getByRole('heading', { name, exact: true }) });
const details = (page: Page) => card(page, 'Employee details');
const documents = (page: Page) => main(page).locator('pp-document-checklist');
const tracker = (page: Page) => main(page).getByRole('list', { name: 'Onboarding steps', exact: true });
const message = (page: Page) => main(page).locator('pp-section-message').filter({ hasText: 'Risk check' });
type Box = { x: number; y: number; width: number; height: number };
const boxOf = async (loc: Locator): Promise<Box> => (await loc.boundingBox())!;
/** A number worked out from where two parts stand, asked until it is `most` or less: a part that is just being moved is nowhere for a moment. */
const settles = (one: Locator, two: Locator, sum: (a: Box, b: Box) => number, most: number, why: string) =>
  expect.poll(async () => { const [a, b] = [await one.boundingBox(), await two.boundingBox()]; return a && b ? Math.round(sum(a, b)) : Infinity; }, { message: why }).toBeLessThanOrEqual(most);

type Kit = { page: Page; signIn: any; cognito: CognitoFake | null; modules: ModulesFake | null; hr: Login; docs: DocumentsFake | null; inv: InviteFake | null };
async function signedIn({ page, signIn, cognito, modules, hr, inv }: Kit): Promise<void> {
  if (cognito && cognito.subOf(hr.email) === undefined) cognito.addAccount(hr as unknown as FakeAccount);
  modules?.assign(hr.email, 'A');
  inv!.set(ID, { status: 'ok', sentAt: '2026-11-10T08:00:00Z', expiresAt: '2026-11-17T08:00:00Z', sentTo: 'naledi.khumalo@kestrel-foods.co.za' });
  await signIn.open();
  await signIn.signInAs(hr);
  await expect(page).toHaveURL(/\/hr$/, { timeout: 20_000 });
}
/** Opens the person afresh at this size, and waits until everything the page reads has come. */
async function open({ page, docs }: Kit, size: Size, over: Partial<StoredEmployee>): Promise<void> {
  docs!.add(person(over));
  await page.setViewportSize(size);
  await page.goto(`/hr/employees/${ID}`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Naledi Khumalo');
  await expect(details(page)).toBeVisible();
  if (over.step === 'INVITED') await expect(heading(page, 'Invite link')).toBeVisible();
  else await expect(heading(page, 'Invite link')).toHaveCount(0);
}

/** `first` is read before `next` and stands wholly above it: in the page itself (what a screen reader follows) and on the screen. */
async function before(first: Locator, next: Locator, why: string): Promise<void> {
  await expect(first, why).toHaveCount(1);
  await expect(next, why).toHaveCount(1);
  const readFirst = async () => {
    const [a, b] = [await first.elementHandle(), await next.elementHandle()]; // both afresh each time: a moved part is a new one
    return !!a && !!b && a.evaluate((x, y) => x.isConnected && (y as Node).isConnected && !!(x.compareDocumentPosition(y as Node) & Node.DOCUMENT_POSITION_FOLLOWING), b);
  };
  await expect.poll(readFirst, { message: `${why}: read first` }).toBe(true);
  await settles(first, next, (a, b) => a.y + a.height - b.y, 1, `${why}: stands above (pixels past its top)`);
}
const sameColumn = (one: Locator, two: Locator, why: string) => settles(one, two, (a, b) => Math.abs(a.x - b.x) + Math.abs(a.width - b.width), 2, why);
async function highFirst(page: Page, where: string, invite: boolean): Promise<void> {
  if (invite) await before(message(page), card(page, 'Invite link'), `${where}: High, then the invite card`);
  await before(message(page), heading(page, 'Documents'), `${where}: High, then Documents`);
  await before(tracker(page), message(page), `${where}: the steps, then High`);
  await sameColumn(message(page), documents(page), `${where}: as wide as the documents, in the same column`);
}
async function besideDocuments(page: Page, where: string): Promise<void> {
  await expect(message(page), where).toHaveCount(1);
  await settles(message(page), documents(page), (m, d) => d.x + d.width - m.x, 0, `${where}: right of the documents`);
  await sameColumn(message(page), details(page), `${where}: in the column of the details`);
  await before(message(page), details(page), `${where}: High, then the details`);
}
/** Said once, in the approved words, in the colour of danger, and readable: inside the window, not cut off and not covered. */
async function saidOnce(page: Page, where: string, text = HIGH_TEXT): Promise<void> {
  // Counted in the page itself, so a second copy that is only hidden counts too.
  await expect(main(page).getByText(RISK.HIGH), `${where}: the result once`).toHaveCount(1);
  await expect(main(page).getByText('Risk check', { exact: true }), `${where}: the heading once`).toHaveCount(1);
  await expect(message(page).getByRole('heading', { name: 'Risk check', exact: true }), `${where}: its heading`).toBeVisible();
  await expect.poll(async () => clean(await message(page).innerText()), { message: `${where}: the approved words` }).toBe(text);
  // Asked until it holds: when the window changes, the menu takes a moment to slide away.
  const look = () => message(page).evaluate((el) => {
    el.scrollIntoView({ block: 'center', behavior: 'instant' });
    const probe = document.body.appendChild(document.createElement('i'));
    probe.style.background = 'var(--color-background-danger-subtle)';
    const danger = getComputedStyle(probe).backgroundColor;
    probe.remove();
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return { danger: getComputedStyle(el).backgroundColor === danger, inside: r.left >= -0.5 && r.right <= document.documentElement.clientWidth + 0.5, whole: el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1, uncovered: !!hit && el.contains(hit) };
  });
  await expect.poll(look, { message: `${where}: the colour, and readable` }).toEqual({ danger: true, inside: true, whole: true, uncovered: true });
}
const at = (s: Size) => `${s.width} wide`;

test.describe('NH-496 a High risk result above the documents where the page has one column', () => {
  test('AC-1 In one column (390, 844, 768 and 1023 wide) a High result is the first thing under the steps, above the invite card and Documents; also with no reason or no time, and when a wide window is made narrow', async ({ page, signIn, cognito, modules, hr, docs, inv }) => {
    const kit: Kit = { page, signIn, cognito, modules, hr, docs, inv };
    await signedIn(kit);
    for (const size of ONE_COLUMN) {
      await open(kit, size, HIGH);
      await highFirst(page, at(size), false);
      // The steps keep their own break: under each other below 768, in one row from there.
      const rows = () => tracker(page).getByRole('listitem').evaluateAll((els) => new Set(els.map((e) => Math.round(e.getBoundingClientRect().top))).size > 1);
      await expect.poll(rows, { message: `${at(size)}: the steps under each other` }).toBe(size.width < 768);
      await open(kit, size, { ...HIGH, ...INVITED });
      await highFirst(page, `${at(size)}, just invited`, true);
    }
    await open(kit, UPRIGHT, { ...HIGH, risk_reason: null });
    await highFirst(page, 'no reason', false);
    await open(kit, UPRIGHT, { ...HIGH, risk_assessed_at: null });
    await highFirst(page, 'no time', false);
    await open(kit, COMPUTER, HIGH);
    await page.setViewportSize(SIDEWAYS);
    await highFirst(page, 'made narrow with the page open', false);
  });

  test('AC-2 In one column a Low, Medium or could-not-check result, and "Not assessed", stay below the documents and with the details', async ({ page, signIn, cognito, modules, hr, docs, inv }) => {
    const kit: Kit = { page, signIn, cognito, modules, hr, docs, inv };
    await signedIn(kit);
    for (const size of [UPRIGHT, SIDEWAYS]) {
      for (const band of ['LOW', 'MEDIUM', 'UNKNOWN'] as const) {
        await open(kit, size, { risk_band: band, risk_reason: REASON, risk_assessed_at: AT });
        await expect(message(page)).toContainText(RISK[band]);
        await before(documents(page), message(page), `${band}, ${at(size)}: Documents, then the result`);
        await before(message(page), details(page), `${band}, ${at(size)}: the result, then the details`);
      }
      await open(kit, size, {});
      await expect(message(page), `no result, ${at(size)}: no message`).toHaveCount(0);
      const line = details(page).locator('dt').filter({ hasText: /^\s*Risk check\s*$/ });
      await expect(line.locator('xpath=following-sibling::dd[1]')).toHaveText('Not assessed');
      await before(documents(page), line, `no result, ${at(size)}: Documents, then "Not assessed"`);
    }
  });

  test('AC-3 At 1280 a High result stays in the side column, level with the top of the left column and above the details; also when a narrow window is made wide', async ({ page, signIn, cognito, modules, hr, docs, inv }) => {
    const kit: Kit = { page, signIn, cognito, modules, hr, docs, inv };
    await signedIn(kit);
    await open(kit, COMPUTER, HIGH);
    await besideDocuments(page, '1280');
    expect(Math.abs((await boxOf(message(page))).y - (await boxOf(documents(page))).y), 'level with the documents').toBeLessThan(3);
    await open(kit, COMPUTER, { ...HIGH, ...INVITED });
    await besideDocuments(page, '1280, just invited');
    expect(Math.abs((await boxOf(message(page))).y - (await boxOf(card(page, 'Invite link'))).y), 'level with the invite card').toBeLessThan(3);
    await open(kit, UPRIGHT, HIGH);
    await page.setViewportSize(COMPUTER);
    await besideDocuments(page, 'made wide with the page open');
  });

  test('AC-4 A High result is said once at every width, in the approved words and colour, also with no reason, with no time, and while the phone is turned, which reads nothing again', async ({ page, signIn, cognito, modules, hr, docs, inv }) => {
    const kit: Kit = { page, signIn, cognito, modules, hr, docs, inv };
    await signedIn(kit);
    for (const size of [...ONE_COLUMN, COMPUTER]) {
      await open(kit, size, HIGH);
      await saidOnce(page, at(size));
    }
    for (const size of [UPRIGHT, COMPUTER]) {
      await open(kit, size, { ...HIGH, risk_reason: null });
      await saidOnce(page, `no reason, ${at(size)}`, `Risk check ${RISK.HIGH} on 11 Nov 2026, 14:32.`);
      await open(kit, size, { ...HIGH, risk_assessed_at: null });
      await saidOnce(page, `no time, ${at(size)}`, `Risk check ${RISK.HIGH}. ${REASON}`);
    }
    await open(kit, UPRIGHT, HIGH);
    const reads = docs!.calls.length;
    for (const size of [SIDEWAYS, COMPUTER, UPRIGHT]) {
      await page.setViewportSize(size);
      await saidOnce(page, `turned to ${at(size)}`);
    }
    expect(docs!.calls.length - reads, 'turning the phone reads nothing again').toBe(0);
  });

  test('AC-5 In one column with a High result: no sideways scroll, axe clean, and what a screen reader reads is in the order on the screen', async ({ page, signIn, cognito, modules, hr, docs, inv }) => {
    const kit: Kit = { page, signIn, cognito, modules, hr, docs, inv };
    await signedIn(kit);
    for (const size of [UPRIGHT, SIDEWAYS, { width: 1023, height: 768 }]) {
      for (const over of [HIGH, { ...HIGH, ...INVITED }]) {
        const where = `${at(size)}${'step' in over ? ', just invited' : ''}`;
        await open(kit, size, over);
        await expect(message(page), where).toHaveCount(1);
        expect(await message(page).evaluate((el) => [el, ...el.querySelectorAll<HTMLElement>('*')].filter((e) => (e as HTMLElement).tabIndex >= 0).length), `${where}: nothing to tab to`).toBe(0);
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${where}: no sideways scroll`).toBeLessThanOrEqual(0);
        // Every heading and document row, as they follow each other in the page: each must stand lower than the one before.
        const tops = await main(page).locator('h1, h2, h3, [role="heading"], li.pp-document-row').evaluateAll((els) => els.map((e) => ({ what: (e.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 40), top: Math.round(e.getBoundingClientRect().top) })));
        expect(tops.map((t) => t.what), where).toEqual(expect.arrayContaining(['Naledi Khumalo', 'Risk check', 'Documents', 'Employee details']));
        expect(tops, `${where}: read in the order on the screen`).toEqual([...tops].sort((a, b) => a.top - b.top));
        expect((await new AxeBuilder({ page }).analyze()).violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`), `${where}: accessibility check`).toEqual([]);
      }
    }
  });
});
