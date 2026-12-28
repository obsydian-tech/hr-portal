import type { Locator, Page } from '@playwright/test';
import { ON_DEV, expect } from './support/fixtures';
import { ChatFake } from './support/chat-01/chat-fake';
import { DocumentsFake, storedDocument, storedEmployee } from './support/documents-fake';
import { openNav } from './support/mod-02/shell-snapshot';
import { PeopleFake } from './support/nh-369/people-fake';
import { RecordFake, answer } from './support/nh-370/record-fake';
import { MyDetailsFake } from './support/nh-372/me-fake';
import { InviteFake } from './support/onb-18/invite-fake';
import { P, enter, hop, signOutInApp, test as base, type Person, type World } from './support/nh-459/world';

/**
 * NH-485 The page frame: no empty gap over the page, no white edge round the app, one lit menu item.
 * Spec: onboarding-cards/specs/NH-485.md. Choices where the spec is silent: cards/nh-485.md.
 *
 * All four frames (HR, Administrator, manager, employee), at 1280 and 390, in the no-backend run. Nothing changes on the server, so there
 * is no dev test. Only what a person sees is judged: where things stand, what scrolls, which item is lit. No file text and no stored picture.
 */
const EMPLOYEE_ID = '7f3a9c2e-5b1d-4e8f-a6c0-91d2b3e4f507';
const PERSON_ID = 'c48e0d71-2a9b-4f36-8d5e-60b7f1a3c92d';
const RECORD = `/hr/people/${PERSON_ID}`;
const EMPLOYEE = `/hr/employees/${EMPLOYEE_ID}`;
const DOCUMENT = '/hr/documents/doc-id';

type Fakes = { chat: ChatFake };
/** The stand-ins of the pages, put in place after the world's own, so theirs answer first. */
const test = base.extend<{ fakes: Fakes }>({
  fakes: [async ({ w, context, baseURL }, use) => {
    if (ON_DEV) return use(null as unknown as Fakes);
    const origin = new URL(baseURL!).origin;
    const docs = new DocumentsFake(origin);
    docs.people.set(EMPLOYEE_ID, {
      employee: storedEmployee({ employee_id: EMPLOYEE_ID, first_name: 'Kagiso', last_name: 'Molefe', job_title: 'Bookkeeper', department: 'Finance' }),
      documents: [storedDocument({ document_id: 'doc-id', document_type: 'NATIONAL_ID', file_name: 'kagiso-id.pdf', ocr_status: 'MANUAL_REVIEW', uploaded_at: '2026-11-09T10:00:00Z', verification: { confidence: 64 } })],
    });
    await docs.install(context);
    await new InviteFake(origin).install(context);
    const people = new PeopleFake();
    people.people = [{ person_id: PERSON_ID, first_name: 'Kagiso', last_name: 'Molefe', job_title: 'Bookkeeper', department: 'Finance', status: 'ACTIVE', start_date: '2026-11-02' }];
    await people.install(context);
    const rec = new RecordFake();
    rec.records.set(PERSON_ID, answer({ person: { person_id: PERSON_ID, employee_id: EMPLOYEE_ID, first_name: 'Kagiso', last_name: 'Molefe', preferred_name: null, status: 'NEW', job_title: 'Bookkeeper', department: 'Finance', work_email: 'kagiso.molefe@sunbird-bakery.co.za' } }));
    await rec.install(context);
    await new MyDetailsFake().install(context);
    const chat = new ChatFake(origin);
    await chat.install(context);
    void w;
    await use({ chat });
  }, { auto: true }],
});
test.beforeEach(() => { test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the stand-ins.'); });

// ---------------------------------------------------------------- reading the frame
const phone = (page: Page): boolean => page.viewportSize()!.width < 768;
type Frame = {
  /** From the bottom of the top bar to the top of the first thing the open page draws. */ gap: number;
  banner: number; left: number; top: number; right: number; bottom: number; width: number; height: number;
  /** How far the window could scroll. */ down: number; side: number;
};
const read = (page: Page): Promise<Frame | null> => page.evaluate(() => {
  const shell = document.querySelector('.pp-app-shell');
  const bar = document.querySelector('.pp-app-shell > .pp-top-navigation');
  const routed = document.querySelector('.pp-app-shell main router-outlet + *');
  if (!shell || !bar || !routed) return null;
  // The routed page, or, when its own tag has no box, the first thing in it that has one.
  const tops = [routed, ...routed.querySelectorAll('*')].map((e) => e.getBoundingClientRect()).filter((r) => r.width > 1 && r.height > 1).map((r) => r.top);
  if (!tops.length) return null;
  const s = shell.getBoundingClientRect();
  const d = document.documentElement;
  const one = (n: number) => Math.round(n * 10) / 10;
  return {
    gap: one(Math.min(...tops) - bar.getBoundingClientRect().bottom),
    banner: one(document.querySelector('.pp-app-shell > .pp-banner')?.getBoundingClientRect().height ?? 0),
    left: one(s.left + scrollX), top: one(s.top + scrollY), right: one(s.right + scrollX), bottom: one(s.bottom + scrollY),
    width: innerWidth, height: innerHeight, down: d.scrollHeight - innerHeight, side: d.scrollWidth - innerWidth,
  };
});
const title = (page: Page): Locator => page.locator('main').getByRole('heading', { level: 1 }).first();
/** Opens an address by typing it and waits until the page has drawn its heading. */
async function open(page: Page, path: string, h1?: string): Promise<void> {
  await page.goto(path);
  await expect(page, `${path} stays open`).toHaveURL(path);
  if (h1) await expect(title(page), `${path}: loaded`).toHaveText(h1);
  else await expect(title(page), `${path}: loaded`).toBeVisible();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
}
/** The open page's own part of the frame. */
const routed = (page: Page): Locator => page.locator('.pp-app-shell main router-outlet + *');
/** Every frame, with one page or more of its own. HR's two are the pages the card names. */
const FRAMES: Array<{ who: Person; pages: Array<[path: string, h1?: string]> }> = [
  { who: P.hr, pages: [['/hr'], [RECORD, 'Kagiso Molefe'], [EMPLOYEE, 'Kagiso Molefe'], ['/hr/people']] },
  { who: P.employee, pages: [['/start'], ['/start/onboarding']] },
  { who: P.manager, pages: [['/team']] },
  { who: P.admin, pages: [['/admin/ask-batsi'], ['/admin/company']] },
];

// ---------------------------------------------------------------- AC-1
async function gapIsRight(page: Page, say: string): Promise<void> {
  const want = phone(page) ? 16 : 24;
  await expect(async () => {
    const f = await read(page);
    expect(f, `${say}: the frame is drawn`).not.toBeNull();
    expect(Math.abs(f!.gap - want), `${say}: from the top bar to the page is ${f!.gap}, it must be ${want}`).toBeLessThanOrEqual(1);
  }).toPass({ timeout: 5_000 });
}
for (const { who, pages } of FRAMES) {
  test(`AC-1 The page starts right under the top bar: ${who.label}`, async ({ w }) => {
    await enter(w, who);
    for (const [path, h1] of pages) { await open(w.page, path, h1); await gapIsRight(w.page, `${who.label} at ${path}`); }
  });
}
for (const [who, path] of [[P.hr, '/hr/people'], [P.admin, '/admin/company'], [P.manager, '/team'], [P.managerEmployee, '/start']] as Array<[Person, string]>) {
  test(`AC-1 The same with the paused notice on top: ${who.label}`, async ({ w }) => {
    w.company.answers.A.paused = true;
    await enter(w, who);
    await open(w.page, path);
    await expect(w.page.locator('.pp-app-shell > .pp-banner'), 'the paused notice shows').toBeVisible();
    await gapIsRight(w.page, `${who.label} at ${path}, paused`);
    const f = (await read(w.page))!;
    expect([f.left, f.top, f.right], 'the frame reaches the top, left and right edges with the notice too').toEqual([0, 0, f.width]);
  });
}

// ---------------------------------------------------------------- AC-2
/** The frame fills the window. On a phone a long page makes the frame longer than the window, and it must reach the end of what scrolls. */
async function fills(page: Page, say: string): Promise<Frame> {
  let f: Frame | null = null;
  await expect(async () => {
    f = await read(page);
    expect(f, `${say}: the frame is drawn`).not.toBeNull();
    const end = phone(page) ? f!.height + f!.down : f!.height;
    expect({ left: f!.left, top: f!.top, right: f!.right, bottom: f!.bottom }, `${say}: the frame goes from edge to edge`).toEqual({ left: 0, top: 0, right: f!.width, bottom: end });
    expect(f!.side, `${say}: nothing scrolls sideways`).toBeLessThanOrEqual(0);
    if (!phone(page)) expect(f!.down, `${say}: the window does not scroll`).toBeLessThanOrEqual(0);
  }).toPass({ timeout: 5_000 });
  return f!;
}
for (const { who, pages } of FRAMES) {
  test(`AC-2 No white edge round the app: ${who.label}`, async ({ w }) => {
    await enter(w, who);
    for (const [path, h1] of pages) { await open(w.page, path, h1); await fills(w.page, `${who.label} at ${path}`); }
  });
}
for (const { who, pages } of FRAMES) {
  test(`AC-2 A page shorter than the window does not scroll: ${who.label}`, async ({ w }) => {
    await enter(w, who);
    const [path, h1] = pages[0]!;
    await open(w.page, path, h1);
    // The page is cut short for certain, so this does not lean on how much it shows today.
    await routed(w.page).evaluate((e) => { const s = (e as HTMLElement).style; s.display = 'block'; s.height = '200px'; s.overflow = 'hidden'; });
    const f = await fills(w.page, `${who.label} at ${path}, short`);
    expect(f.down, `${path}, short: the window does not scroll`).toBeLessThanOrEqual(0);
  });
}
test('AC-2 On a long page the page scrolls, and on a computer the window does not', async ({ w }) => {
  const { page } = w;
  await enter(w, P.hr);
  await open(page, RECORD, 'Kagiso Molefe');
  // The record is made long for certain, so this does not lean on how much it shows today.
  await routed(page).evaluate((e) => { const long = document.createElement('div'); long.style.height = '1500px'; e.append(long); });
  await fills(page, 'a long page');
  // Scrolled the way a person does (the wheel; on a phone it stands in for a finger), so a window that cannot scroll is seen.
  const { width, height } = page.viewportSize()!;
  await page.mouse.move(width / 2, height / 2);
  await page.mouse.wheel(0, 20_000);
  await expect.poll(() => routed(page).evaluate((e) => Math.round(e.lastElementChild!.getBoundingClientRect().bottom) - innerHeight), { message: 'the long page can be read to its end' }).toBeLessThanOrEqual(0);
  const after = await page.evaluate(() => ({ main: document.querySelector('main')!.scrollTop, window: scrollY, bar: document.querySelector('.pp-app-shell > .pp-top-navigation')!.getBoundingClientRect().top }));
  expect({ main: after.main > 0, window: after.window > 0, bar: after.bar }, 'what moved, and the top bar stays at the top').toEqual(phone(page) ? { main: false, window: true, bar: 0 } : { main: true, window: false, bar: 0 });
});

// ---------------------------------------------------------------- AC-3
test('AC-3 The Ask Batsi page fills the window and its message box is on screen', async ({ w }) => {
  const { page } = w;
  await enter(w, P.hr);
  await page.goto('/hr/ask-batsi');
  const box = page.getByRole('textbox', { name: 'Message Batsi' });
  await expect(box).toBeVisible();
  await expect(async () => {
    const f = await page.evaluate(() => {
      const s = document.querySelector('.pp-app-shell')!.getBoundingClientRect();
      const m = document.querySelector('.pp-app-shell main')!.getBoundingClientRect();
      const form = document.querySelector('.pp-app-shell main form')!.getBoundingClientRect();
      const d = document.documentElement;
      const field = document.querySelector('.pp-app-shell main form textarea, .pp-app-shell main form input')!;
      const r = field.getBoundingClientRect();
      const over = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return { frame: [s.left, s.top, s.right, s.bottom], page: m.bottom, form: form.bottom, field: [r.top, r.bottom], free: !!over && (over === field || field.contains(over)), down: d.scrollHeight - innerHeight, side: d.scrollWidth - innerWidth, w: innerWidth, h: innerHeight };
    });
    expect(f.frame, 'the frame ends exactly at the edges of the window').toEqual([0, 0, f.w, f.h]);
    expect(f.page, 'the chat ends at the bottom of the window, no strip under it').toBe(f.h);
    expect(f.form, 'the message box is on screen').toBeLessThanOrEqual(f.h);
    expect(f.h - f.form, 'the message box is at the bottom').toBeLessThanOrEqual(40);
    expect(f.field[0], 'the field starts on screen').toBeGreaterThan(0);
    expect(f.free, 'nothing lies over the message box').toBe(true);
    expect(f.down, 'the window does not scroll').toBeLessThanOrEqual(0);
    expect(f.side, 'nothing scrolls sideways').toBeLessThanOrEqual(0);
  }).toPass({ timeout: 5_000 });
  await page.evaluate(() => scrollTo(0, 100));
  expect(await page.evaluate(() => scrollY), 'the window stays put').toBe(0);
});

// ---------------------------------------------------------------- AC-4
/** The words of every lit item in the menu (the phone's closed menu holds them too). */
const lit = (page: Page): Promise<string[]> => page.locator('pp-side-navigation').evaluate((nav) =>
  [...nav.querySelectorAll('[aria-current]:not([aria-current="false"])')].map((e) => `${(e.querySelector('.pp-side-navigation__label')?.textContent ?? e.textContent ?? '').replace(/\s+/g, ' ').trim()} (${e.getAttribute('aria-current')})`));
const onlyLit = (page: Page, label: string | null, say: string): Promise<void> =>
  expect.poll(() => lit(page), { message: `${say}: the lit menu item` }).toEqual(label ? [`${label} (page)`] : []);

const LIT: Array<{ who: Person; at: Array<[path: string, label: string | null]> }> = [
  { who: P.hr, at: [
    // HR's menu has no Ask HR items: nothing is lit there, as today (spec AC-4, D-485.4).
    ['/ask-hr', null], ['/ask-hr/questions', null],
    ['/hr', 'Today'], ['/hr/people', 'People'], ['/hr/people?x=1', 'People'], ['/hr/people#top', 'People'], [RECORD, 'People'],
    ['/hr/documents', 'Documents to check'], [DOCUMENT, 'Documents to check'], [EMPLOYEE, 'Today'], ['/hr/employees/new', 'Today'],
  ] },
  { who: P.employee, at: [
    ['/start', 'Today'], ['/start/onboarding', 'My onboarding'], ['/start/privacy-notice', 'Today'], ['/ask-hr', 'Ask HR'], ['/ask-hr/questions', 'My questions'], ['/me', 'My details'],
  ] },
  { who: P.manager, at: [['/team', 'My team'], ['/ask-hr', 'Ask HR'], ['/ask-hr/questions', 'My questions']] },
  // An Administrator without HR: "Back to Today" goes to the same address as "Ask Batsi".
  { who: P.admin, at: [['/admin/ask-batsi', 'Ask Batsi'], ['/admin/company', 'Company'], ['/admin/requests', 'Change requests'], ['/help-desk/settings/topics', 'Topics']] },
];
for (const { who, at } of LIT) {
  test(`AC-4 One menu item is lit, the right one: ${who.label}`, async ({ w }) => {
    w.modules.answers.A = ['help_desk', 'onboarding', 'records'];
    w.desk.mode = 'open-200';
    await enter(w, who);
    for (const [path, label] of at) { await open(w.page, path); await onlyLit(w.page, label, `${who.label} at ${path}`); }
  });
}
test('AC-4 The lit item follows a click and the Back button', async ({ w }) => {
  const { page } = w;
  await enter(w, P.hr);
  await onlyLit(page, 'Today', 'at first');
  const click = async (label: RegExp, path: string) => {
    await openNav(page);
    await page.locator('pp-side-navigation').getByRole('link', { name: label }).click();
    await expect(page).toHaveURL(path);
  };
  await click(/^People$/, '/hr/people');
  await onlyLit(page, 'People', 'after a click on People');
  await page.locator('main').getByRole('link', { name: /Kagiso Molefe/ }).first().click();
  await expect(page).toHaveURL(RECORD);
  await onlyLit(page, 'People', 'after opening a person');
  await click(/^Documents to check/, '/hr/documents');
  await onlyLit(page, 'Documents to check', 'after a click on Documents to check');
  await page.goBack();
  await expect(page).toHaveURL(RECORD);
  await onlyLit(page, 'People', 'after Back');
  await page.goBack();
  await page.goBack();
  await expect(page).toHaveURL('/hr');
  await onlyLit(page, 'Today', 'after Back to the start');
  await page.goForward();
  await expect(page).toHaveURL('/hr/people');
  await onlyLit(page, 'People', 'after Forward');
});
/** No real menu has items named or placed like the next two tests need, so one more goes in by the app's own test door (cards/mod-02.md). */
const oneMoreItem = (page: Page, group: string, label: string, route: string): Promise<unknown> => page.addInitScript((e) => {
  (globalThis as { __nalekoTestSetup?: unknown }).__nalekoTestSetup = { entries: [e] };
}, { id: 'nh485', group, label, icon: 'users', route, roles: ['hr_staff'] });
test('AC-4 An item is lit only for its own address and the ones under it, never for one that starts with the same letters', async ({ w }) => {
  await oneMoreItem(w.page, 'Records', 'Employ', '/hr/employ');
  await enter(w, P.hr);
  await open(w.page, '/hr/employees/new');
  await expect(w.page.locator('pp-side-navigation a[href="/hr/employ"]'), 'the extra item is in the menu').toHaveCount(1);
  await onlyLit(w.page, 'Today', '/hr/employees/new, with an item for /hr/employ');
});
test('AC-4 The closest item is lit wherever it stands in the menu, and of two with the same address the later one', async ({ w }) => {
  await oneMoreItem(w.page, 'Settings', 'Home again', '/hr');
  await enter(w, P.hr);
  await expect(w.page.locator('pp-side-navigation a[href="/hr"]'), 'the extra item is in the menu').toHaveCount(2);
  await onlyLit(w.page, 'Home again', '/hr, with a second item for it at the end');
  await open(w.page, '/hr/people');
  await onlyLit(w.page, 'People', '/hr/people, with an item for /hr after it');
});

// ---------------------------------------------------------------- AC-5
const avatar = (page: Page): Locator => page.getByRole('button', { name: /^Your account/ });
async function menuUnderAvatar(page: Page, say: string): Promise<Locator> {
  await avatar(page).click();
  const menu = page.getByRole('menu', { name: 'Your account' });
  await expect(menu, `${say}: the account menu opens`).toBeVisible();
  await expect(async () => {
    const m = (await menu.boundingBox())!;
    const a = (await avatar(page).boundingBox())!;
    const { width, height } = page.viewportSize()!;
    expect(m.y - (a.y + a.height), `${say}: it starts just under the avatar`).toBeGreaterThanOrEqual(-1);
    expect(m.y - (a.y + a.height), `${say}: it starts just under the avatar`).toBeLessThanOrEqual(16);
    expect(m.x < a.x + a.width && m.x + m.width > a.x, `${say}: it hangs from the avatar, not from a corner`).toBe(true);
    expect(m.x >= 0 && m.x + m.width <= width && m.y + m.height <= height, `${say}: it is inside the window`).toBe(true);
  }).toPass({ timeout: 5_000 });
  return menu;
}
for (const { who, pages } of FRAMES) {
  test(`AC-5 The account menu opens under the avatar and works: ${who.label}`, async ({ w }) => {
    const { page } = w;
    await enter(w, who);
    await open(page, pages[0]![0]);
    const menu = await menuUnderAvatar(page, who.label);
    const out = menu.getByRole('menuitem', { name: 'Sign out', exact: true });
    await page.keyboard.press('ArrowDown');
    await expect(out, 'the arrow key reaches Sign out').toBeFocused();
    await page.keyboard.press('Escape');
    await expect(menu, 'Escape closes it').toHaveCount(0);
    await expect(avatar(page), 'and gives the focus back to the avatar').toBeFocused();
    await signOutInApp(page);
    await expect(w.signIn.email).toBeVisible();
  });
}

// ---------------------------------------------------------------- AC-6
/** How the open page stands in the window, and the browser's margin round it. */
const stands = (page: Page, parts: string[]) => page.evaluate((sel) => {
  const d = document.documentElement;
  return {
    margin: getComputedStyle(document.body).margin, down: d.scrollHeight - innerHeight, side: d.scrollWidth - innerWidth,
    parts: sel.map((s) => { const r = document.querySelector(s)?.getBoundingClientRect(); return r ? [r.left, r.top, r.width, r.height].map((n) => Math.round(n)) : null; }),
  };
}, parts);
const SIGN_IN_PARTS = ['pp-sign-in-page', 'form', 'input[type="email"]', 'form button[type="submit"]'];
const SITE_PARTS = ['header.pp-site-header', 'main', 'main h1'];
async function sameAsFresh(w: World, path: string, parts: string[], ready: Locator): Promise<void> {
  const { page } = w;
  await expect(ready).toBeVisible();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  const left = await stands(page, parts);
  await page.goto(path);
  await expect(ready).toBeVisible();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await expect.poll(() => stands(page, parts), { message: `${path} after the frame stands as it does when opened by itself`, timeout: 5_000 }).toEqual(left);
}
test('AC-6 After Sign out the sign-in page and the public page look as they do when opened by themselves', async ({ w }) => {
  const { page } = w;
  await enter(w, P.hr);
  await signOutInApp(page);
  await sameAsFresh(w, '/sign-in', SIGN_IN_PARTS, w.signIn.email);
  await enter(w, P.hr);
  await signOutInApp(page);
  await hop(page, '/');
  await expect(page.locator('header.pp-site-header')).toBeAttached();
  await expect(page.locator('pp-app-shell, pp-sign-in-page')).toHaveCount(0);
  await sameAsFresh(w, '/', SITE_PARTS, page.locator('header.pp-site-header'));
});
