import type { BrowserContext, Locator, Page, Request, Route } from '@playwright/test';
import type { CognitoFake } from '../cognito-fake';
import { EmployeesFake } from '../employees-fake';
import { ON_DEV, expect, test as base, type SignInPage } from '../fixtures';
import { ModulesFake } from '../mod-02/modules-fake';
import { openNav } from '../mod-02/shell-snapshot';
import { CompanyFake, NAMES } from '../nh-388/company-fake';
import { AnswersFake } from '../nh-461/desk-fake';
import { AskFake } from '../nh-462/ask-fake';
import { MineFake } from '../nh-465/mine-fake';
import { drawsIcon } from '../rec-ui/harness';

/**
 * NH-459 (HD-02) · The help desk's place in the app: the people, the address table, who may see what, and a stand-in for the one call
 * the app makes. Spec: onboarding-cards/specs/NH-459.md. Choices where the spec is silent: cards/nh-459.md.
 *
 * GET /v1/help-desk/today is answered as HD-01 fixes it (NH-458, D-458.11): 200 or 501 when the person may use the help desk, 403
 * { error: 'NOT_OPEN' } or { error: 'NO_RECORD' } when not. HR and Administrators are never refused as "not open" by the server, so a
 * call made for HR would get a 501 here: the tests see it in `calls`. Nothing here calls AWS or any AI. Every person is invented.
 */

// ---------------------------------------------------------------- the pages (spec table 2)
/** ask: the Ask HR pages. list: the Questions list. one: one question. hr: HR only. admin: the settings. */
export type Kind = 'ask' | 'list' | 'one' | 'hr' | 'admin';
export type HdPage = { path: string; heading: string; kind: Kind; /** The page names itself from what it loads, once its own card has built it. */ named?: true };
export const ID = 'hdq_01JF-test';
export const PAGES: HdPage[] = [
  { path: '/ask-hr', heading: 'Ask HR', kind: 'ask' },
  { path: `/ask-hr/answers/${ID}`, heading: 'Ask HR', kind: 'ask', named: true },
  { path: '/ask-hr/new', heading: 'Ask HR a question', kind: 'ask' },
  { path: '/ask-hr/private', heading: 'Something private', kind: 'ask' },
  { path: '/ask-hr/questions', heading: 'My questions', kind: 'ask' },
  { path: `/ask-hr/questions/${ID}`, heading: 'My questions', kind: 'ask', named: true },
  { path: '/help-desk/questions', heading: 'Questions', kind: 'list' },
  { path: `/help-desk/questions/${ID}`, heading: 'Questions', kind: 'one', named: true },
  { path: '/help-desk/numbers', heading: 'Numbers', kind: 'hr' },
  { path: '/help-desk/answers', heading: 'Company answers', kind: 'hr' },
  { path: `/help-desk/answers/${ID}`, heading: 'Company answers', kind: 'hr', named: true },
  { path: '/help-desk/answers/new/article', heading: 'Write an article', kind: 'hr' },
  { path: '/help-desk/answers/new/link', heading: 'Add a link', kind: 'hr' },
  // Child lock nh-459.1 (NH-461, HD-04): the question form's own address, and the four answer pages leave COMING_SOON below.
  { path: '/help-desk/answers/new/question', heading: 'Question and answer', kind: 'hr' },
  { path: '/help-desk/answers/new/document', heading: 'Add a document', kind: 'hr' },
  { path: '/help-desk/answers/spreadsheet', heading: 'Check your questions and answers', kind: 'hr' },
  { path: '/help-desk/answers/due', heading: 'Due for a check', kind: 'hr' },
  { path: '/help-desk/settings/topics', heading: 'Topics', kind: 'admin' },
  { path: `/help-desk/settings/topics/${ID}`, heading: 'Topics', kind: 'admin', named: true },
  { path: '/help-desk/settings/times', heading: 'Reply times and emails', kind: 'admin' },
  { path: '/help-desk/settings/private', heading: 'Private matters', kind: 'admin' },
  { path: '/help-desk/settings/open', heading: 'Open the help desk to staff', kind: 'admin' },
];
/** Addresses whose page is not built yet: heading and "Coming soon". THE CARD THAT BUILDS A PAGE REMOVES ITS LINE HERE (a child lock). */
// Child lock nh-459.5 (NH-464, HD-07): '/help-desk/answers/spreadsheet' is built, so it left this list.
export const COMING_SOON = new Set<string>([
  // Child lock nh-459.2 (NH-462, HD-05): '/ask-hr' and one answer are built.
  // Child lock nh-459.3 (NH-465, HD-08): asking HR, Something private, My questions and one question are built.
  // Child lock nh-459.4 (NH-463, HD-06): Add a document is built.
  // Child lock nh-459.6 (NH-469, HD-12): Topics and one topic are built.
  // Child lock nh-459.8 (NH-466, HD-09): HR's questions and one question are built.
  // Child lock nh-459.10 (NH-470, HD-13): Reply times and emails, Private matters and Open the help desk to staff are built.
  '/help-desk/numbers',
  '/help-desk/answers/due',
]);
export const page_ = (path: string): HdPage => PAGES.find((p) => p.path === path)!;

// ---------------------------------------------------------------- the people
export type Role = 'hr_staff' | 'admin' | 'manager' | 'employee';
export type Person = { email: string; givenName: string; familyName: string; groups: string[]; password: string; lands: string; label: string };
const who = (label: string, givenName: string, familyName: string, groups: Role[], lands: string): Person =>
  ({ label, givenName, familyName, groups, lands, email: `${givenName}.${familyName}@sunbird-bakery.co.za`.toLowerCase(), password: 'winter-protea-2026' });
/** `lands` is today's first page (core/nav.ts) in a company without Recruitment. */
export const P = {
  hr: who('HR', 'Nandi', 'Buthelezi', ['hr_staff'], '/hr'),
  admin: who('Administrator', 'Hennie', 'Steyn', ['admin'], '/admin/ask-batsi'),
  employee: who('employee', 'Zodwa', 'Ngcobo', ['employee'], '/start'),
  manager: who('manager', 'Kagiso', 'Moloi', ['manager'], '/team'),
  hrEmployee: who('HR and employee', 'Palesa', 'Radebe', ['hr_staff', 'employee'], '/hr'),
  hrAdmin: who('HR and Administrator', 'Johan', 'Visser', ['hr_staff', 'admin'], '/hr'),
  adminManager: who('Administrator and manager', 'Busi', 'Gumede', ['admin', 'manager'], '/admin/ask-batsi'),
  managerEmployee: who('manager and employee', 'Themba', 'Shezi', ['manager', 'employee'], '/start'),
  /** A second plain employee, for "the next person". */
  other: who('another employee', 'Ayesha', 'Jacobs', ['employee'], '/start'),
};
export const SINGLES = [P.hr, P.admin, P.employee, P.manager];
export const PAIRS = [P.hrEmployee, P.hrAdmin, P.adminManager, P.managerEmployee];

// ---------------------------------------------------------------- who may see what (spec tables 1 to 3, D-459.3, .8, .9)
export type State = { open: boolean; answers?: boolean };
const is = (p: Person, r: Role): boolean => p.groups.includes(r);
const staff = (p: Person): boolean => is(p, 'employee') || is(p, 'manager');
export function may(p: Person, kind: Kind, s: State): boolean {
  if (kind === 'admin') return is(p, 'admin');
  if (kind === 'one') return true;
  if (is(p, 'hr_staff')) return true;
  if (kind === 'ask') return staff(p) && (is(p, 'admin') || s.open);
  if (kind === 'list') return s.open && !!s.answers;
  return false;
}
export const FRAMES = { hr: 'app-hr-shell', employee: 'app-employee-shell', manager: 'app-manager-shell', admin: 'app-admin-shell' } as const;
export function frameOf(p: Person, kind: Kind): string {
  if (kind === 'admin') return FRAMES.admin;
  return is(p, 'hr_staff') ? FRAMES.hr : is(p, 'employee') ? FRAMES.employee : is(p, 'manager') ? FRAMES.manager : FRAMES.admin;
}
export type Entry = { label: string; route: string; icon: string };
export const ENTRY = {
  questions: { label: 'Questions', route: '/help-desk/questions', icon: 'inbox' },
  answers: { label: 'Company answers', route: '/help-desk/answers', icon: 'notebook-pen' },
  ask: { label: 'Ask HR', route: '/ask-hr', icon: 'life-buoy' },
  mine: { label: 'My questions', route: '/ask-hr/questions', icon: 'messages-square' },
  topics: { label: 'Topics', route: '/help-desk/settings/topics', icon: 'layers' },
  times: { label: 'Reply times and emails', route: '/help-desk/settings/times', icon: 'clock' },
  private: { label: 'Private matters', route: '/help-desk/settings/private', icon: 'shield' },
  open: { label: 'Open to staff', route: '/help-desk/settings/open', icon: 'rocket' },
} satisfies Record<string, Entry>;
export function menuFor(p: Person, s: State): Entry[] {
  const hr = is(p, 'hr_staff');
  const admin = is(p, 'admin');
  return [
    ...(hr || (s.open && s.answers) ? [ENTRY.questions] : []),
    ...(hr ? [ENTRY.answers] : []),
    ...(staff(p) && (hr || admin || s.open) ? [ENTRY.ask, ENTRY.mine] : []),
    ...(admin ? [ENTRY.topics, ENTRY.times, ENTRY.private, ENTRY.open] : []),
  ];
}

// ---------------------------------------------------------------- the stand-in for GET /v1/help-desk/today
export type Today = 'open-200' | 'open-501' | 'NOT_OPEN' | 'NO_RECORD' | 'error-500' | 'offline' | { answers: unknown };
export type TodayCall = { email: string | null; at: number };
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'GET, OPTIONS' };
export class TodayFake {
  readonly calls: TodayCall[] = [];
  /** Every request to any help desk address of the API, by path. */
  readonly any: string[] = [];
  answered = 0;
  mode: Today = 'open-501';
  /** What one person gets instead (by email). */
  readonly per = new Map<string, Today>();
  private readonly holding = new Set<string>();
  private readonly held: Array<{ email: string; go: () => void }> = [];

  callsOf(p: Person): number { return this.calls.filter((c) => c.email === p.email).length; }
  hold(p: Person): void { this.holding.add(p.email); }
  heldFor(p: Person): number { return this.held.filter((h) => h.email === p.email).length; }
  release(p: Person): void {
    this.holding.delete(p.email);
    for (const h of this.held.splice(0)) { if (h.email === p.email) h.go(); else this.held.push(h); }
  }
  watch(page: Page): void {
    page.on('request', (r: Request) => { const u = new URL(r.url()); if (/\/v1\/help-desk(\/|$)/.test(u.pathname) && r.method() !== 'OPTIONS') this.any.push(u.pathname); });
  }
  async install(context: BrowserContext): Promise<void> {
    await context.route((u) => /\/v1\/help-desk\/today\/?$/.test(u.pathname), (r) => this.answer(r));
  }
  private async answer(route: Route): Promise<void> {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const email = emailOf(req.headers()['authorization']);
    // Child lock nh-459.11 (NH-467, HD-10): the start page asks the same address for HR's replies, with "?with=replied". That is not the question
    // this card counts and holds ("is the help desk open"); it gets the same refusal, or no replies.
    const replies = new URL(req.url()).searchParams.has('with');
    if (!replies) this.calls.push({ email, at: Date.now() });
    // The answer is settled before any hold: it is the one the server had made for that person then.
    const mode = (email && this.per.get(email)) || this.mode;
    if (!replies && email && this.holding.has(email)) await new Promise<void>((go) => this.held.push({ email, go }));
    const send = (status: number, body: unknown) => route.fulfill({ status, headers: { ...CORS, 'cache-control': 'no-store', 'content-type': 'application/json' }, body: JSON.stringify(body) }).catch(() => undefined);
    try {
      if (!email) return await send(401, { message: 'Unauthorized' });
      if (req.method() !== 'GET') return await send(404, { message: 'Not Found' });
      if (mode === 'offline') return await route.abort('internetdisconnected');
      if (mode === 'error-500') return await send(500, { error: 'Something went wrong' });
      if (mode === 'NOT_OPEN' || mode === 'NO_RECORD') return await send(403, { error: mode });
      if (replies) return await send(200, { answers: false, replied: [] });
      if (mode === 'open-501') return await send(501, { error: 'NOT_READY' });
      if (mode === 'open-200') return await send(200, {});
      return await send(200, mode.answers === undefined ? { waiting: [] } : { waiting: [], answers: mode.answers });
    } finally { if (!replies) this.answered++; }
  }
}
function emailOf(authorization: string | undefined): string | null {
  const m = /^Bearer eyJ[\w-]+\.(eyJ[\w-]+)\.[\w-]*$/.exec(authorization ?? '');
  if (!m) return null;
  try { const c = JSON.parse(Buffer.from(m[1]!, 'base64url').toString('utf8')); return typeof c.email === 'string' ? c.email : null; } catch { return null; }
}

// ---------------------------------------------------------------- the test set-up
export type World = { page: Page; signIn: SignInPage; cognito: CognitoFake; modules: ModulesFake; company: CompanyFake; desk: TodayFake; employees: EmployeesFake };
export const ON = ['help_desk', 'onboarding'];
export const OFF = ['onboarding'];
export const COMPANY = NAMES.A;
export const test = base.extend<{ w: World }>({
  w: async ({ context, page, baseURL, cognito, signIn }, use) => {
    if (ON_DEV) return use(null as unknown as World);
    const subOf = (email: string) => cognito!.subOf(email);
    const employees = new EmployeesFake(new URL(baseURL!).origin);
    const modules = new ModulesFake(subOf);
    const company = new CompanyFake(subOf);
    const desk = new TodayFake();
    await employees.install(context);
    await modules.install(context);
    await company.install(context);
    await desk.install(context);
    await new AnswersFake().install(context); // nh-459.1: the answer pages are built; an empty library, the topics and the departments
    await new AskFake().install(context); // nh-459.2 (NH-462): Ask HR and one answer are built; the topics and no answers
    await new MineFake().install(context); // nh-459.3: asking HR is built; the form, no questions yet and nobody named for private matters
    desk.watch(page);
    modules.answers.A = [...ON];
    await use({ page, signIn, cognito: cognito!, modules, company, desk, employees });
  },
});

export async function addPerson(w: World, p: Person): Promise<void> {
  if (w.cognito.subOf(p.email) === undefined) w.cognito.addAccount(p);
}
/** Signs in on the sign-in page and waits for the person's own first page. */
export async function enter(w: World, p: Person): Promise<void> {
  await addPerson(w, p);
  await w.signIn.open();
  await w.signIn.signInAs(p);
  await expect(w.page, `${p.label} lands on their first page`).toHaveURL(p.lands);
  await expect(w.page.locator('main h1').first()).toBeVisible();
}
/** Nobody signed in, as in a new browser. The clearing runs on a blank page at the app's address, so no app code writes a session back. */
export async function signedOut(w: World): Promise<void> {
  const blank = '**/__acceptance-blank';
  await w.page.context().clearCookies();
  await w.page.route(blank, (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><title>blank</title>' }));
  await w.page.goto('/__acceptance-blank');
  await w.page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
  await w.page.unroute(blank);
}
export async function signOutInApp(page: Page): Promise<void> {
  await page.getByRole('button', { name: /^Your account/ }).click();
  await page.getByRole('menuitem', { name: 'Sign out', exact: true }).click();
  await expect(page).toHaveURL(/sign-in/);
}

// ---------------------------------------------------------------- going to an address
const stale = (page: Page): Promise<void> => page.evaluate(() => { for (const h of document.querySelectorAll('main h1')) h.setAttribute('data-before', ''); });
/** Goes to an address inside the running app (as the browser's Back button does), so nothing kept in memory is lost. Quick: no page load. */
export async function hop(page: Page, path: string): Promise<void> {
  await stale(page);
  await page.evaluate((p) => { history.pushState(null, '', p); dispatchEvent(new PopStateEvent('popstate', { state: null })); }, path);
}
/** Types the address: a fresh page load. */
export const type_ = async (page: Page, path: string): Promise<void> => { await page.goto(path); };
export const heading = (page: Page): Locator => page.locator('main h1:not([data-before])');
/** The page is open: its address, heading, words, tab title and frame. */
export async function isOpen(page: Page, p: Person, d: HdPage, title = `${d.heading} · ${COMPANY}`): Promise<void> {
  const say = `${p.label} at ${d.path}`;
  const built = !COMING_SOON.has(d.path);
  if (built && d.named) await expect(heading(page), `${say}: a page opens`).toHaveCount(1);
  else {
    await expect(heading(page), `${say}: the heading`).toHaveText(d.heading);
    await expect(page, `${say}: the tab title`).toHaveTitle(title);
  }
  await expect(page, `${say}: the address stays`).toHaveURL(d.path);
  if (!built) await expect(page.locator('main').getByText('Coming soon', { exact: true }), `${say}: "Coming soon"`).toBeVisible();
  const frames = await page.evaluate((tags) => tags.filter((t) => document.querySelector(t)), Object.values(FRAMES) as string[]);
  expect(frames, `${say}: the frame around the page`).toEqual([frameOf(p, d.kind)]);
}
/** The person was sent to their own first page. */
export async function sentHome(page: Page, p: Person, path: string): Promise<void> {
  await expect(page, `${p.label} at ${path} is sent to their first page`).toHaveURL(p.lands);
  await expect(page.locator('main h1').first(), `${p.label}: the first page draws`).toBeVisible();
}

// ---------------------------------------------------------------- the menu and the tile
export const group = (page: Page): Locator => page.locator('pp-side-navigation').getByRole('list', { name: 'Help desk', exact: true });
export async function readMenu(page: Page): Promise<Array<{ label: string; route: string }>> {
  return page.locator('pp-side-navigation').evaluate((nav) => {
    const clean = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
    return [...nav.querySelectorAll('a.pp-side-navigation__item')]
      .map((a) => ({ label: clean(a.querySelector('.pp-side-navigation__label')?.textContent), route: a.getAttribute('href') ?? '' }))
      .filter((e) => /^\/(ask-hr|help-desk)(\/|$)/.test(e.route));
  });
}
/** The Help desk entries are exactly these, in this order, under one "Help desk" heading (none: no heading either). */
export async function menuIs(page: Page, want: Entry[], say: string, icons = false): Promise<void> {
  await expect.poll(() => readMenu(page), { message: `${say}: the Help desk entries` }).toEqual(want.map(({ label, route }) => ({ label, route })));
  const heads = await page.locator('pp-side-navigation .pp-side-navigation__heading').evaluateAll((hs) => hs.map((h) => (h.textContent ?? '').trim()));
  expect(heads.filter((h) => h === 'Help desk').length, `${say}: the "Help desk" heading`).toBe(want.length ? 1 : 0);
  if (!icons || !want.length) return;
  await openNav(page);
  await expect(group(page).getByRole('link'), `${say}: they are all in the Help desk group`).toHaveCount(want.length);
  for (const e of want) expect(await drawsIcon(group(page).getByRole('link', { name: e.label, exact: true }), e.icon), `${say}: ${e.label} has the ${e.icon} icon`).toBe(true);
}
export const launcher = (page: Page): Locator => page.getByRole('dialog', { name: 'Modules', exact: true });
export const tile = (page: Page): Locator => launcher(page).locator('[data-module="help-desk"]');
export async function openTiles(page: Page): Promise<void> {
  await page.locator('pp-top-navigation').getByRole('button', { name: 'Modules', exact: true }).click();
  await expect(tile(page)).toBeVisible();
}
/** The app has its answers (modules, and the help desk's when it asks) and has drawn them. */
export async function settled(page: Page): Promise<void> {
  await page.waitForLoadState('networkidle', { timeout: 3_000 }).catch(() => undefined);
  await page.waitForTimeout(250);
}
