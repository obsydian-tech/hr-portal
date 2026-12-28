import AxeBuilder from '@axe-core/playwright';
import type { Locator, Page } from '@playwright/test';
import { ON_DEV, expect, test as base, type Login } from './support/fixtures';
import type { CognitoFake, FakeAccount } from './support/cognito-fake';
import { ModulesFake } from './support/mod-02/modules-fake';
import { PeopleFake } from './support/nh-369/people-fake';
import { DocumentsFake, answerFor, storedDocument, storedEmployee, type FakePerson, type StoredDocument, type StoredEmployee } from './support/documents-fake';
import { InviteFake } from './support/onb-18/invite-fake';
import { RecordFake, answer, type RecordAnswer } from './support/nh-370/record-fake';

/**
 * NH-484 One calm employee record (spec employee-record/redesign/SPEC.md; decisions W-484.1 to 5 and D-484.1 to 5 in onboarding-cards/DECISIONS.md).
 * Two pages show one person: /hr/employees/:id (onboarding) and /hr/people/:id (the record). One test per criterion, at 1280 and 390, in the
 * no-backend run: nothing changes on the server, so there is no dev test. The older tests of these pages that moved are listed in cards/nh-484.md.
 * Only what a person sees, hears or presses is judged, and where things stand. No file text, hash or whole-page picture is pinned.
 */
type Fixtures = { docs: DocumentsFake | null; inv: InviteFake | null; rec: RecordFake | null; people: PeopleFake | null; modules: ModulesFake | null };
const test = base.extend<Fixtures>({
  docs: [async ({ context, baseURL }, use) => { if (ON_DEV) return use(null); const f = new DocumentsFake(new URL(baseURL!).origin); await f.install(context); await use(f); }, { auto: true }],
  inv: [async ({ context, baseURL }, use) => { if (ON_DEV) return use(null); const f = new InviteFake(new URL(baseURL!).origin); await f.install(context); await use(f); }, { auto: true }],
  rec: [async ({ context }, use) => { if (ON_DEV) return use(null); const f = new RecordFake(); await f.install(context); await use(f); }, { auto: true }],
  people: [async ({ context }, use) => { if (ON_DEV) return use(null); const f = new PeopleFake(); await f.install(context); await use(f); }, { auto: true }],
  modules: [async ({ context, cognito }, use) => { if (ON_DEV) return use(null); const f = new ModulesFake((e) => cognito!.subOf(e)); await f.install(context); await use(f); }, { auto: true }],
});
test.beforeEach(() => { test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the stand-ins.'); });

// ---------------------------------------------------------------- words

const DETAILS = 'Employee details';
const STEPS = ['Invited', 'Documents', 'In review', 'Verified'];
/** The step as the server stores it. */
const STORED_STEP: Record<string, string> = { Invited: 'INVITED', Documents: 'DOCUMENTS', 'In review': 'IN_REVIEW', Verified: 'VERIFIED' };
const NOT_UPLOADED = 'Not uploaded yet';
const RECORDED = 'Showing this is recorded';
const RISK: Record<string, string> = { LOW: 'Batsi rated the risk low', MEDIUM: 'Batsi rated the risk medium', HIGH: 'Batsi rated the risk high', UNKNOWN: 'Batsi could not check the risk' };

// ---------------------------------------------------------------- made-up people

/** Long ids like the real ones: letters and digits in blocks, so a part of one can be told from every other word on the page. */
const EMPLOYEE_ID = '7f3a9c2e-5b1d-4e8f-a6c0-91d2b3e4f507';
const PERSON_ID = 'c48e0d71-2a9b-4f36-8d5e-60b7f1a3c92d';
const NEW_ID = '9803145800876';
const OLD_ID = '9803145800421';

/** Two National IDs, two bank letters, no matric, one tertiary; given in an order that is not the page's. */
const uploads = (): StoredDocument[] => [
  storedDocument({ document_id: 'doc-bank-old', document_type: 'BANK_CONFIRMATION', file_name: 'old-letter.pdf', ocr_status: 'FAILED', uploaded_at: '2026-11-03T10:00:00Z', verification: { confidence: 41 }, hr_reviewed_at: '2026-11-05T12:00:00Z' }),
  storedDocument({ document_id: 'doc-id-old', document_type: 'NATIONAL_ID', file_name: 'id-first-try.jpg', ocr_status: 'FAILED', uploaded_at: '2026-11-02T10:00:00Z', verification: { confidence: 60, idNumber: OLD_ID }, hr_reviewed_at: '2026-11-04T12:00:00Z' }),
  storedDocument({ document_id: 'doc-tert', document_type: 'TERTIARY_QUALIFICATION', file_name: 'honours.pdf', ocr_status: 'PENDING', uploaded_at: '2026-11-10T11:00:00Z' }),
  // 22:30 UTC on 8 November is 9 November in South Africa.
  storedDocument({ document_id: 'doc-id-new', document_type: 'NATIONAL_ID', file_name: 'kagiso-id-front.pdf', ocr_status: 'PASSED', uploaded_at: '2026-11-08T22:30:00Z', verification: { confidence: 96, idNumber: NEW_ID }, hr_reviewed_at: '2026-11-11T12:00:00Z' }),
  storedDocument({ document_id: 'doc-bank-new', document_type: 'BANK_CONFIRMATION', file_name: 'capitec-letter.pdf', ocr_status: 'MANUAL_REVIEW', uploaded_at: '2026-11-09T10:00:00Z', verification: { confidence: 64 } }),
];
type Row = { name: string; file: string | null; day: string | null; status: string; decision: string | null; href: string | null };
/** The rows as the pages must show them: the four types in order, each upload once, the newest first. */
const ROWS: Row[] = [
  { name: 'National ID', file: 'kagiso-id-front.pdf', day: '9 Nov 2026', status: 'Matches', decision: 'Accepted, 11 Nov 2026', href: '/hr/documents/doc-id-new' },
  { name: 'National ID', file: 'id-first-try.jpg', day: '2 Nov 2026', status: 'Needs a look', decision: 'New one asked for, 4 Nov 2026', href: '/hr/documents/doc-id-old' },
  { name: 'Bank confirmation', file: 'capitec-letter.pdf', day: '9 Nov 2026', status: 'Needs a look', decision: 'Not decided', href: '/hr/documents/doc-bank-new' },
  { name: 'Bank confirmation', file: 'old-letter.pdf', day: '3 Nov 2026', status: 'Needs a look', decision: 'New one asked for, 5 Nov 2026', href: '/hr/documents/doc-bank-old' },
  { name: 'Matric certificate', file: null, day: null, status: NOT_UPLOADED, decision: null, href: null },
  { name: 'Tertiary qualification', file: 'honours.pdf', day: '10 Nov 2026', status: 'Being checked', decision: 'Not decided', href: '/hr/documents/doc-tert' },
];
const kagiso = (over: Partial<StoredEmployee> = {}, documents: StoredDocument[] = uploads()): FakePerson => ({
  employee: storedEmployee({ employee_id: EMPLOYEE_ID, first_name: 'Kagiso', last_name: 'Molefe', job_title: 'Bookkeeper', department: 'Finance', email: 'kagiso.molefe@kestrel-foods.co.za', phone: '+27 82 941 7736', stage: 'DOCUMENTS_SUBMITTED', step: 'IN_REVIEW', risk_band: null, risk_reason: null, risk_assessed_at: null, ...over }),
  documents,
});
const record = (person: Record<string, unknown> = {}, over: Record<string, unknown> = {}): RecordAnswer =>
  answer({ person: { person_id: PERSON_ID, employee_id: EMPLOYEE_ID, first_name: 'Kagiso', last_name: 'Molefe', preferred_name: null, status: 'NEW', job_title: 'Bookkeeper', department: 'Finance', work_email: 'kagiso.molefe@kestrel-foods.co.za', ...person }, ...over });
const REQUEST = { request_id: 'req-1', request_type: 'PERSONAL', status: 'OPEN', created_at: '2026-12-10T08:00:00Z' };

// ---------------------------------------------------------------- the pages

const phone = (page: Page) => (page.viewportSize()?.width ?? 1280) < 768;
const main = (page: Page) => page.locator('main');
const clean = (s: string) => s.replace(/\s+/g, ' ').trim();
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const heading = (page: Page, name: string) => main(page).getByRole('heading', { level: 2, name, exact: true });
const card = (page: Page, name: string) => main(page).locator('.pp-card').filter({ has: page.getByRole('heading', { name, exact: true }) });
const facts = (scope: Locator, term: string) => scope.locator('dt').filter({ hasText: new RegExp(`^\\s*${esc(term)}\\s*$`) }).locator('xpath=following-sibling::dd[1]');
const crumbs = (page: Page) => page.getByRole('navigation', { name: 'Breadcrumb' });
const tracker = (page: Page) => main(page).getByRole('list', { name: 'Onboarding steps', exact: true });
const header = (page: Page) => page.locator('pp-person-header');

async function signIn(page: Page, signInPage: any, cognito: CognitoFake | null, modules: ModulesFake | null, hr: Login): Promise<void> {
  if (cognito && cognito.subOf(hr.email) === undefined) cognito.addAccount(hr as unknown as FakeAccount);
  modules?.assign(hr.email, 'A');
  await signInPage.open();
  await signInPage.signInAs(hr);
  await expect(page).toHaveURL(/\/hr$/, { timeout: 20_000 });
}
async function openEmployee(page: Page, name = 'Kagiso Molefe'): Promise<void> {
  await page.goto(`/hr/employees/${EMPLOYEE_ID}`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(name);
}
async function openRecord(page: Page, tab = ''): Promise<void> {
  await page.goto(`/hr/people/${PERSON_ID}${tab ? `?tab=${tab}` : ''}`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Kagiso Molefe');
}

// ---------------------------------------------------------------- what the page says

const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
/** The id, and its first and last block alone, compared without dashes or spaces: a shortened or spaced-out id counts too. */
const partsOf = (id: string) => [plain(id), plain(id.split('-')[0]!), plain(id.split('-').at(-1)!)];

/**
 * Every place a person can meet a piece of an id: the browser title, all text of the app (seen, or only for a screen reader), the names and
 * descriptions a screen reader hears, and the attributes that become words. Web addresses are not read: the id may stay there (D-484.5).
 */
async function idPlaces(page: Page, ids: string[]): Promise<string[]> {
  const heard = (await page.locator('body').ariaSnapshot()).split('\n').filter((l) => !/^\s*- \/url:/.test(l)).join('\n');
  const said = await page.evaluate(() => {
    const words = ['title', 'alt', 'placeholder', 'value', 'label', 'content', 'aria-label', 'aria-description', 'aria-valuetext', 'aria-roledescription', 'aria-placeholder'];
    const attrs: string[] = [];
    for (const el of document.body.querySelectorAll('*')) {
      for (const a of words) { const v = el.getAttribute(a); if (v) attrs.push(`${a}="${v}" on <${el.tagName.toLowerCase()}>`); }
      if ('value' in el && typeof (el as HTMLInputElement).value === 'string' && (el as HTMLInputElement).value) attrs.push(`value ${(el as HTMLInputElement).value}`);
    }
    const app = document.querySelector('app-root') ?? document.body;
    return { title: document.title, text: app.textContent ?? '', seen: document.body.innerText, attrs };
  });
  const places: [string, string][] = [['browser title', said.title], ['text of the page', said.text], ['text on screen', said.seen], ['screen reader', heard], ...said.attrs.map((a): [string, string] => ['attribute', a])];
  const out: string[] = [];
  for (const [where, text] of places) for (const id of ids) for (const part of partsOf(id)) if (plain(text).includes(part)) out.push(`${where}: ${part}`);
  return [...new Set(out)];
}

/** The words of an element a sighted person sees: the parts kept for screen readers only are left out. */
const seenText = (loc: Locator) => loc.evaluate((el) => {
  const out: string[] = [];
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    let hidden = false;
    for (let p = n.parentElement; p && el.contains(p); p = p.parentElement) {
      const r = p.getBoundingClientRect();
      const s = getComputedStyle(p);
      if (s.display !== 'inline' && (r.width <= 1 || r.height <= 1) || s.visibility === 'hidden' || s.display === 'none') hidden = true;
    }
    if (!hidden) out.push(n.textContent ?? '');
  }
  return out.join('').replace(/\s+/g, ' ').trim();
});

/** The part can be read: inside the window's width, not cut off by its own box or a box around it, and nothing lies over its middle. */
async function readable(loc: Locator, what: string): Promise<void> {
  await expect(loc, what).toBeVisible();
  const wrong = await loc.evaluate((el) => {
    el.scrollIntoView({ block: 'center', behavior: 'instant' });
    const r = el.getBoundingClientRect();
    if (r.left < -0.5 || r.right > document.documentElement.clientWidth + 0.5) return `runs past the side of the window (${Math.round(r.left)} to ${Math.round(r.right)})`;
    for (let p: Element | null = el; p && p !== document.body; p = p.parentElement) {
      const s = getComputedStyle(p);
      const b = p.getBoundingClientRect();
      if (s.display === 'inline') continue;
      if (s.overflowX !== 'visible' && (r.right > b.right + 1 || r.left < b.left - 1 || (p === el && p.scrollWidth > p.clientWidth + 1))) return `is cut off at the side by <${p.tagName.toLowerCase()} class="${p.className}">`;
      if ((s.overflowY === 'hidden' || s.overflowY === 'clip') && (r.bottom > b.bottom + 1 || r.top < b.top - 1)) return `is cut off by <${p.tagName.toLowerCase()} class="${p.className}">`;
    }
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return hit && el.contains(hit) ? '' : `is covered by <${hit?.tagName.toLowerCase()} class="${hit?.className}">`;
  });
  expect(wrong, `${what} ${wrong}`).toBe('');
}
const boxOf = async (loc: Locator) => (await loc.boundingBox())!;

/** The one list of documents, row by row, as a person sees and hears it. */
async function readRows(page: Page): Promise<{ rows: (Omit<Row, 'file' | 'day'> & { meta: string; seen: string; name2: string | null })[] }> {
  await expect(heading(page, 'Documents'), 'one Documents heading').toHaveCount(1);
  const rows = main(page).locator('li.pp-document-row');
  await expect(rows.first()).toBeVisible();
  const lists = new Set(await rows.evaluateAll((els) => { const all = [...document.querySelectorAll('main ul, main ol')]; return els.map((e) => all.indexOf(e.closest('ul, ol')!)); }));
  expect(lists.size, 'all documents stand in one list').toBe(1);
  const out = [];
  for (const row of await rows.all()) {
    const lines = (await row.locator('.pp-document-row__meta').allInnerTexts()).map(clean).filter(Boolean);
    const links = row.getByRole('link');
    const n = await links.count();
    expect(n, 'at most one link on a row').toBeLessThanOrEqual(1);
    expect(await row.getByRole('button').count(), 'no other button on a row').toBe(0);
    out.push({
      name: clean(await row.locator('.pp-document-row__name').innerText()),
      meta: lines.find((l) => !l.startsWith('HR decision:')) ?? '',
      status: clean(await row.locator('.pp-document-row__status').innerText()),
      decision: lines.find((l) => l.startsWith('HR decision:'))?.replace('HR decision: ', '') ?? null,
      href: n ? await links.first().getAttribute('href') : null,
      seen: n ? await seenText(links.first()) : '',
      name2: n ? (await links.first().ariaSnapshot()).split('\n')[0]!.replace(/^- link "(.*)":?$/, '$1') : null,
    });
  }
  return { rows: out };
}
async function judgeRows(page: Page, where: string, required: boolean): Promise<void> {
  const { rows } = await readRows(page);
  expect(rows.map((r) => ({ name: r.name, status: r.status, decision: r.decision, href: r.href })), `${where}: every upload once, the newest first, with its check and HR's decision`).toEqual(ROWS.map(({ name, status, decision, href }) => ({ name, status, decision, href })));
  for (const [i, r] of rows.entries()) {
    const want = ROWS[i]!;
    const quiet = required ? r.meta.replace(/^Required( · |$)/, '') : r.meta;
    expect(quiet, `${where}: ${want.name}: the file and the South African day`).toBe(want.file ? `${want.file} · Uploaded ${want.day}` : '');
    expect(r.seen, `${where}: ${want.name}: the button says Open`).toBe(want.href ? 'Open' : '');
    expect(r.name2, `${where}: ${want.name}: a screen reader hears which document`).toBe(want.href ? `Open ${want.name}` : null);
  }
  expect(await main(page).innerText(), `${where}: the check is said once, by the status`).not.toMatch(/Check: /);
}
const noSideways = async (page: Page, where: string) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${where}: no sideways scroll`).toBeLessThanOrEqual(0);
const axe = async (page: Page, where: string) => expect((await new AxeBuilder({ page }).analyze()).violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`), `${where}: accessibility check`).toEqual([]);

test.describe('NH-484 one calm employee record (1280 and 390)', () => {
  test("AC-1 The person's long id is nowhere on the onboarding page: not in the text, what a screen reader hears or the browser title; ready, just invited, loading, failed and not found", async ({ page, signIn: s, cognito, modules, hr, docs, inv }) => {
    await signIn(page, s, cognito, modules, hr);
    docs!.add(kagiso());
    await openEmployee(page);
    await expect(card(page, DETAILS)).toBeVisible();
    expect(await idPlaces(page, [EMPLOYEE_ID]), 'ready').toEqual([]);

    docs!.add(kagiso({ step: 'INVITED', stage: 'INVITED' }, []));
    inv!.set(EMPLOYEE_ID, { status: 'ok', sentAt: '2026-11-10T08:00:00Z', expiresAt: '2026-11-17T08:00:00Z', sentTo: 'kagiso.molefe@kestrel-foods.co.za' });
    await openEmployee(page);
    await expect(heading(page, 'Invite link')).toBeVisible();
    await expect(card(page, DETAILS)).toBeVisible();
    expect(await idPlaces(page, [EMPLOYEE_ID]), 'just invited').toEqual([]);

    docs!.mode = 'hold';
    await page.goto(`/hr/employees/${EMPLOYEE_ID}`);
    await expect(page.locator('pp-skeleton-group').first()).toBeVisible();
    expect(await idPlaces(page, [EMPLOYEE_ID]), 'loading').toEqual([]);
    docs!.release();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Kagiso Molefe');

    docs!.mode = 'error';
    await page.goto(`/hr/employees/${EMPLOYEE_ID}`);
    await expect(main(page).getByText('This employee could not be loaded.')).toBeVisible();
    expect(await idPlaces(page, [EMPLOYEE_ID]), 'failed').toEqual([]);

    docs!.mode = 'ok';
    docs!.people.clear();
    await page.goto(`/hr/employees/${EMPLOYEE_ID}`);
    await expect(main(page).getByText('This employee could not be found.')).toBeVisible();
    expect(await idPlaces(page, [EMPLOYEE_ID]), 'not found').toEqual([]);
  });

  test('AC-2 The header is calm: "Job title · Department" under the name, only the start date and the HR partner as facts, nothing left hanging when a part is blank; "Home / name" at 1280, "Home" at 390, and Home works', async ({ page, signIn: s, cognito, modules, hr, docs }) => {
    await signIn(page, s, cognito, modules, hr);
    const linesOf = async () => (await header(page).innerText()).split('\n').map(clean).filter(Boolean);
    docs!.add(kagiso());
    await openEmployee(page);
    const lines = await linesOf();
    expect(lines, 'the role line').toContain('Bookkeeper · Finance');
    expect(lines, 'the step').toContain('In review');
    const rest = lines.filter((l) => !['KM', 'Kagiso Molefe', 'Bookkeeper · Finance', 'In review', 'Open the record'].includes(l));
    expect(rest, 'two facts and nothing else').toEqual(['Starts 1 Dec 2026', 'HR partner: Jane Smith']);
    const back = crumbs(page).getByRole('link', { name: 'Home', exact: true });
    await readable(back, 'the way back to Home');
    if (phone(page)) await expect(crumbs(page).getByText('Kagiso Molefe')).toBeHidden();
    else await expect(crumbs(page)).toContainText(/Home[\s\S]*Kagiso Molefe/);
    await back.click();
    await expect(page).toHaveURL(/\/hr$/);

    docs!.add(kagiso({ department: '' }));
    await openEmployee(page);
    expect(await linesOf(), 'no department: no dot').toContain('Bookkeeper');
    expect(await header(page).innerText()).not.toContain('·');
    docs!.add(kagiso({ job_title: '', planned_start_date: '', hr_staff_name: '' }));
    await openEmployee(page);
    const bare = await linesOf();
    expect(bare, 'no job title: the department alone').toContain('Finance');
    expect(bare).toEqual(expect.arrayContaining(['Start date not set', 'HR partner not assigned']));
  });

  test('AC-3 The four steps stand under the header with the right one marked for each step, down the page on a phone and across on a computer; no step, no list', async ({ page, signIn: s, cognito, modules, hr, docs }) => {
    await signIn(page, s, cognito, modules, hr);
    const want: Record<string, string[]> = {
      Invited: ['Current step: Invited', 'Not started: Documents', 'Not started: In review', 'Not started: Verified'],
      Documents: ['Done: Invited', 'Current step: Documents', 'Not started: In review', 'Not started: Verified'],
      'In review': ['Done: Invited', 'Done: Documents', 'Current step: In review', 'Not started: Verified'],
      Verified: ['Done: Invited', 'Done: Documents', 'Done: In review', 'Done: Verified'],
    };
    for (const step of STEPS) {
      docs!.add(kagiso({ step: STORED_STEP[step] }));
      await openEmployee(page);
      const items = tracker(page).getByRole('listitem');
      await expect(items, step).toHaveCount(4);
      expect((await items.evaluateAll((els) => els.map((e) => e.textContent ?? ''))).map(clean), `${step}: what is done and where the person is`).toEqual(want[step]);
      await expect(tracker(page).locator('[aria-current="step"]'), `${step}: the current step is marked`).toHaveCount(step === 'Verified' ? 0 : 1);
    }
    const boxes = [];
    for (const [i, item] of (await tracker(page).getByRole('listitem').all()).entries()) {
      await readable(item, `the step ${STEPS[i]}`);
      boxes.push(await item.evaluate((e) => { const r = e.getBoundingClientRect(); return { x: r.left + window.scrollX, y: r.top + window.scrollY }; }));
    }
    for (let i = 1; i < 4; i++) {
      if (phone(page)) { expect(boxes[i]!.y, 'one under the other').toBeGreaterThan(boxes[i - 1]!.y + 10); expect(Math.abs(boxes[i]!.x - boxes[0]!.x)).toBeLessThan(2); }
      else { expect(boxes[i]!.x, 'side by side').toBeGreaterThan(boxes[i - 1]!.x + 40); expect(Math.abs(boxes[i]!.y - boxes[0]!.y)).toBeLessThan(2); }
    }
    docs!.add(kagiso({ step: null }));
    await openEmployee(page);
    await expect(heading(page, 'Documents')).toBeVisible();
    await expect(tracker(page), 'a person with no step has no steps list').toHaveCount(0);
  });

  test('AC-4 Onboarding page: every upload stands once in one Documents list, newest first in its type, with its file, day, check and HR decision; a missing one says "Not uploaded yet" with nothing to press; Open leads to that document with one read of the server', async ({ page, signIn: s, cognito, modules, hr, docs, inv }) => {
    await signIn(page, s, cognito, modules, hr);
    docs!.add(kagiso());
    await openEmployee(page);
    await judgeRows(page, 'onboarding', true);
    expect(docs!.calls.map((c) => `${c.method} ${c.url.pathname}`), 'one read of the server, as before').toEqual([`GET /v1/employees/${EMPLOYEE_ID}/verifications`]);
    expect(inv!.calls, 'no invite read past the Invited step').toEqual([]);
    await main(page).locator('li.pp-document-row').filter({ hasText: 'id-first-try.jpg' }).getByRole('link', { name: 'Open National ID', exact: true }).click();
    await expect(page).toHaveURL(/\/hr\/documents\/doc-id-old$/);
    expect(await page.evaluate(() => (history.state as { employeeId?: string }).employeeId), 'the document page is told whose it is, as before').toBe(EMPLOYEE_ID);
  });

  test('AC-5 "Employee details" holds the email, the phone, one ID number and "Risk check: Not assessed"; the number is the newest upload\'s that can be shown, else the newest with its last four digits and no Show, else no line', async ({ page, signIn: s, cognito, modules, hr, docs }) => {
    await signIn(page, s, cognito, modules, hr);
    const details = card(page, DETAILS);
    const terms = async () => (await details.locator('dt').allInnerTexts()).map(clean);
    docs!.add(kagiso());
    await openEmployee(page);
    await expect(heading(page, DETAILS)).toBeVisible();
    expect(await terms(), 'the lines in order').toEqual(['Email', 'Phone', 'ID number', 'Risk check']);
    await expect(facts(details, 'Email')).toHaveText('kagiso.molefe@kestrel-foods.co.za');
    await expect(facts(details, 'Phone')).toHaveText('+27 82 941 7736');
    await expect(facts(details, 'Risk check')).toHaveText('Not assessed');
    await expect(main(page).getByText('ID number', { exact: true }), 'one ID number on the page').toHaveCount(1);
    await expect(main(page).getByRole('button', { name: 'Show', exact: true }), 'one Show on the page').toHaveCount(1);
    const last4 = async (want: string, not: string, why: string) => {
      const text = clean(await facts(details, 'ID number').innerText());
      expect(text, why).toMatch(new RegExp(`^•+ ?${want}\\b`));
      expect(text, why).not.toContain(not);
    };
    await last4('0876', '0421', 'the newest upload');
    expect(plain(await page.locator('body').innerText()), 'no full number on the page').not.toMatch(/98031458/);

    // Other answers of the same route, which the stored rows cannot give: a number that is known by its last four digits only, or not at all.
    let edit: (id: string, v: any) => any = (_id, v) => v;
    await page.route((url) => url.pathname === `/v1/employees/${EMPLOYEE_ID}/verifications`, async (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      const body: any = answerFor(kagiso());
      for (const d of body.documents) if (d.document_type === 'NATIONAL_ID') d.verification = edit(d.document_id, d.verification);
      await route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, body: JSON.stringify(body) });
    });
    edit = (id, v) => (id === 'doc-id-new' ? null : v);
    await openEmployee(page);
    await last4('0421', '0876', 'the newest was not read: the older one');
    edit = (id, v) => (id === 'doc-id-new' ? { ...v, id_number_available: false } : v);
    await openEmployee(page);
    await last4('0421', '0876', 'the newest cannot be shown: the older one, with Show');
    await expect(details.getByRole('button', { name: 'Show', exact: true })).toHaveCount(1);
    edit = (_id, v) => ({ ...v, id_number_available: false });
    await openEmployee(page);
    await last4('0876', '0421', 'none can be shown: the newest');
    await expect(main(page).getByRole('button', { name: 'Show', exact: true }), 'nothing to show, no Show').toHaveCount(0);
    edit = () => null;
    await openEmployee(page);
    expect(await terms(), 'no number at all: no line').toEqual(['Email', 'Phone', 'Risk check']);
  });

  test('AC-6 Show in "Employee details" asks the server once, for that upload and person, and only then shows the number; the page still says showing is recorded', async ({ page, signIn: s, cognito, modules, hr, docs }) => {
    await signIn(page, s, cognito, modules, hr);
    docs!.add(kagiso());
    await openEmployee(page);
    const details = card(page, DETAILS);
    await readable(details.getByText(RECORDED, { exact: true }), 'the line that showing is recorded');
    expect(docs!.reveal.calls, 'nothing asked before Show').toEqual([]);
    docs!.reveal.mode = 'hold';
    await details.getByRole('button', { name: 'Show', exact: true }).click();
    await expect.poll(() => docs!.reveal.posts().length).toBe(1);
    expect(plain(await page.locator('body').innerText()), 'not shown before it is recorded').not.toContain(NEW_ID);
    docs!.reveal.release();
    await expect(facts(details, 'ID number')).toContainText(/9\s*8\s*0\s*3\s*1\s*4\s*5\s*8\s*0\s*0\s*8\s*7\s*6/);
    expect(docs!.reveal.posts().map((c) => ({ document: c.documentId, body: c.body })), 'one call, as before').toEqual([{ document: 'doc-id-new', body: { field: 'id_number', employee_id: EMPLOYEE_ID } }]);
    await details.getByRole('button', { name: 'Hide', exact: true }).click();
    await expect(facts(details, 'ID number')).toContainText(/•+ ?0876/);
    expect(plain(await page.locator('body').innerText()), 'hidden again').not.toContain(NEW_ID);
    expect(docs!.reveal.posts().length, 'Hide asks nothing').toBe(1);
  });

  test('AC-7 A real risk result is shown in full (result, time, reason) above "Employee details", and "Not assessed" goes; a person whose answer has no risk has neither', async ({ page, signIn: s, cognito, modules, hr, docs }) => {
    await signIn(page, s, cognito, modules, hr);
    for (const [band, words] of Object.entries(RISK)) {
      const reason = `The start date is close and one document needs a look (${band.length}).`;
      docs!.add(kagiso({ risk_band: band, risk_reason: reason, risk_assessed_at: '2026-11-11T12:32:00Z' }));
      await openEmployee(page);
      const message = main(page).locator('pp-section-message').filter({ hasText: words });
      await expect(message, band).toHaveCount(1);
      const text = clean(await message.innerText());
      expect(text, `${band}: in full`).toBe(`Risk check ${words} on 11 Nov 2026, 14:32. ${reason}`);
      await readable(message.getByText(words), `${band}: the result`);
      await expect(card(page, DETAILS).locator('dt').filter({ hasText: 'Risk check' }), `${band}: not said twice`).toHaveCount(0);
      const [m, d] = [await boxOf(message), await boxOf(card(page, DETAILS))];
      expect(m.y + m.height, `${band}: above the details`).toBeLessThanOrEqual(d.y + 1);
      expect(Math.abs(m.x - d.x), `${band}: in the same column`).toBeLessThan(3);
    }
    const p = kagiso();
    delete p.employee.risk_band; delete p.employee.risk_reason; delete p.employee.risk_assessed_at;
    docs!.add(p);
    await openEmployee(page);
    await expect(card(page, DETAILS)).toBeVisible();
    await expect(main(page).getByText('Risk check'), 'no risk in the answer, none on the page').toHaveCount(0);
  });

  test('AC-8 Onboarding page layout: documents beside the details at 1280, documents then details at 390; "Open the record" above the steps, a full-width button on a phone, and it opens the record; everything readable, no sideways scroll, axe clean', async ({ page, signIn: s, cognito, modules, hr, docs, rec }) => {
    await signIn(page, s, cognito, modules, hr);
    // Long words, so a line that does not wrap shows.
    const long = uploads();
    long[3]!.file_name = 'kagiso-molefe-national-identity-document-front-and-back-scan-november.pdf';
    docs!.add(kagiso({ job_title: 'Senior Bookkeeper and Payroll Administrator', department: 'Finance and Shared Services', email: 'kagiso.boitumelo.molefe-ramaphosa@kestrel-foods.co.za' }, long));
    await openEmployee(page);
    const documents = main(page).locator('pp-document-checklist');
    const details = card(page, DETAILS);
    const button = header(page).getByRole('link', { name: 'Open the record', exact: true });
    await noSideways(page, 'onboarding');
    const [d, e, b, t, h] = [await boxOf(documents), await boxOf(details), await boxOf(button), await boxOf(tracker(page)), await boxOf(header(page))];
    expect(b.y + b.height, 'the button stands above the steps').toBeLessThanOrEqual(t.y);
    expect(t.y + t.height, 'the steps stand above the documents').toBeLessThanOrEqual(d.y);
    if (phone(page)) {
      expect(b.width, 'the button is as wide as the page part').toBeGreaterThanOrEqual(Math.min(h.width, d.width) - 34);
      expect(b.height, 'and big enough for a finger').toBeGreaterThanOrEqual(43.5);
      expect(d.y + d.height, 'documents first, then the details').toBeLessThanOrEqual(e.y);
      expect(Math.abs(d.width - e.width), 'one column').toBeLessThan(3);
    } else {
      expect(b.width, 'an ordinary button on a computer').toBeLessThan(260);
      expect(Math.abs(d.y - e.y), 'side by side').toBeLessThan(3);
      expect(d.x + d.width, 'documents on the left').toBeLessThanOrEqual(e.x);
      expect(d.width, 'documents have the wide part').toBeGreaterThan(e.width);
    }
    for (const row of await documents.locator('li.pp-document-row').all()) {
      const name = clean(await row.locator('.pp-document-row__name').innerText());
      for (const part of ['.pp-document-row__name', '.pp-document-row__meta', '.pp-document-row__status']) for (const el of await row.locator(part).all()) if (clean(await el.innerText())) await readable(el, `${name}: ${part}`);
      if (await row.getByRole('link').count()) {
        await readable(row.getByRole('link'), `${name}: Open`);
        const [o, st] = [await boxOf(row.getByRole('link')), await boxOf(row.locator('.pp-document-row__status'))];
        expect(Math.abs(o.y + o.height / 2 - (st.y + st.height / 2)), `${name}: the status and Open share a line`).toBeLessThan(4);
      }
    }
    for (const dd of await details.locator('dt, dd').all()) await readable(dd, 'a line of the details');
    await axe(page, 'onboarding');
    rec!.records.set(EMPLOYEE_ID, record({ person_id: EMPLOYEE_ID }));
    await button.click();
    await expect(page).toHaveURL(new RegExp(`/hr/people/${EMPLOYEE_ID}$`));
  });

  test("AC-9 The record: neither of the person's long ids is anywhere on its four tabs, nor while it loads, fails or is not found", async ({ page, signIn: s, cognito, modules, hr, docs, rec }) => {
    await signIn(page, s, cognito, modules, hr);
    const ids = [PERSON_ID, EMPLOYEE_ID];
    docs!.add(kagiso());
    rec!.records.set(PERSON_ID, record({}, { open_requests: [REQUEST], recent_changes: [{ field: 'phone', at: '2026-12-09T08:14:00Z' }] }));
    await openRecord(page);
    await expect(heading(page, 'Onboarding')).toBeVisible();
    expect(await idPlaces(page, ids), 'Overview').toEqual([]);
    for (const [tab, ready] of [['Documents', 'Documents'], ['Personal', 'Bank account'], ['Job and pay', 'Current job']] as const) {
      await page.getByRole('tab', { name: tab, exact: true }).click();
      await expect(main(page).getByRole('heading', { name: ready, exact: true })).toBeVisible();
      if (tab === 'Documents') await expect(main(page).locator('li.pp-document-row').first(), 'the same list as on the onboarding page').toBeVisible();
      expect(await idPlaces(page, ids), tab).toEqual([]);
    }
    rec!.hold = true;
    await page.goto(`/hr/people/${PERSON_ID}`);
    await expect(page.locator('pp-skeleton-group').first()).toBeVisible();
    expect(await idPlaces(page, ids), 'loading').toEqual([]);
    rec!.hold = false;
    rec!.release();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Kagiso Molefe');
    rec!.failRead = 1;
    await page.goto(`/hr/people/${PERSON_ID}`);
    await expect(main(page).getByText('The record could not be loaded.')).toBeVisible();
    expect(await idPlaces(page, ids), 'failed').toEqual([]);
    rec!.records.clear();
    await page.goto(`/hr/people/${PERSON_ID}`);
    await expect(main(page).getByText('This person could not be found.')).toBeVisible();
    expect(await idPlaces(page, ids), 'not found').toEqual([]);
  });

  test('AC-10 The record, Documents: the same one list as the onboarding page, from one read of the server; readable, no sideways scroll, axe clean', async ({ page, signIn: s, cognito, modules, hr, docs, rec }) => {
    await signIn(page, s, cognito, modules, hr);
    docs!.add(kagiso());
    rec!.records.set(PERSON_ID, record({ status: 'ACTIVE' }));
    await openRecord(page, 'documents');
    await judgeRows(page, 'record', false);
    expect(docs!.calls.map((c) => `${c.method} ${c.url.pathname}`), 'one read of the server, as before').toEqual([`GET /v1/employees/${EMPLOYEE_ID}/verifications`]);
    expect(rec!.reads().length).toBe(1);
    for (const el of await main(page).locator('li.pp-document-row').locator('.pp-document-row__name, .pp-document-row__status, a').all()) await readable(el, `record: "${clean(await el.innerText())}"`);
    await noSideways(page, 'record, Documents');
    await axe(page, 'record, Documents');
    await main(page).locator('li.pp-document-row').filter({ hasText: 'capitec-letter.pdf' }).getByRole('link').click();
    await expect(page).toHaveURL(/\/hr\/documents\/doc-bank-new$/);
  });

  test('AC-11 The record, Overview: two even columns at 1280 (Waiting for you, Onboarding and Recent changes on the left, Key facts on the right), one column at 390 in that order; readable, no sideways scroll, axe clean', async ({ page, signIn: s, cognito, modules, hr, docs, rec }) => {
    await signIn(page, s, cognito, modules, hr);
    docs!.add(kagiso());
    rec!.records.set(PERSON_ID, record({}, { open_requests: [REQUEST] }));
    await openRecord(page);
    const names = ['Waiting for you', 'Onboarding', 'Recent changes', 'Key facts'];
    for (const n of names) await readable(heading(page, n), `the card "${n}"`);
    await page.evaluate(() => window.scrollTo(0, 0));
    const boxes = [];
    for (const n of names) boxes.push(await boxOf(card(page, n)));
    const [waiting, onboarding, changes, key] = boxes as [typeof boxes[0], typeof boxes[0], typeof boxes[0], typeof boxes[0]];
    for (const [a, b] of [[waiting, onboarding], [onboarding, changes]] as const) {
      expect(a.y + a.height, 'one under the other').toBeLessThanOrEqual(b.y);
      expect(Math.abs(a.x - b.x), 'in one column').toBeLessThan(3);
    }
    if (phone(page)) {
      expect(changes.y + changes.height, 'Key facts last').toBeLessThanOrEqual(key.y);
      expect(Math.abs(key.width - waiting.width)).toBeLessThan(3);
    } else {
      expect(Math.abs(key.y - waiting.y), 'the columns start level').toBeLessThan(3);
      expect(key.x, 'Key facts on the right').toBeGreaterThanOrEqual(waiting.x + waiting.width);
      expect(Math.abs(key.width - waiting.width), 'the columns are even').toBeLessThan(3);
    }
    await noSideways(page, 'record, Overview');
    await axe(page, 'record, Overview');
    // Nobody waiting: the left column starts with Onboarding, still level with Key facts.
    rec!.records.set(PERSON_ID, record());
    await openRecord(page);
    await expect(heading(page, 'Onboarding')).toBeVisible();
    await expect(heading(page, 'Waiting for you')).toHaveCount(0);
    if (!phone(page)) expect(Math.abs((await boxOf(card(page, 'Onboarding'))).y - (await boxOf(card(page, 'Key facts'))).y)).toBeLessThan(3);
  });
});
