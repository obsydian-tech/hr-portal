import { mergeTests, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { ON_DEV, type SignInPage } from './support/fixtures';
import type { CognitoFake } from './support/cognito-fake';
import type { ModulesFake } from './support/mod-02/modules-fake';
import { PASSWORD, WHO, iso, quiet, signInAs, type HireFake, type Who } from './support/rec-ui/harness';
import { forgetSignIn } from './support/sign-in-again';
import { DECISIONS, type Snapshot } from './support/rec-ui-03/capture';
import { GuestFake, type GuestAnswer } from './support/rec-ui-03/guest-fake';
import { OW, P, expect, test as ownTest, type OwnFake, type OwnIv, type Requests } from './support/rec-ui-03/own';
import { MGR, MW, test as mgrTest } from './support/nh-301-b/world';

/**
 * NH-362 · The panel member's own feedback page `/hire/feedback/:interviewId` gets a way back once there is no form: one link
 * "Back to home" to the person's own first page (Jira NH-362, green, standard lane). Lock acceptance-lock/nh-362, one commit that also
 * carries child lock acceptance-lock/rec-ui-03.4.1 (the older whole-page word checks of this page allow the one new text, and
 * support/rec-ui-03/own.ts gains OW.home). Spec: /mnt/project-files/onboarding-cards/specs/NH-362.md (rules R-1 to R-7, AC-1 to AC-10,
 * decisions D-362.1 to .7), spec checks NH-362-spec-check.md rounds 1 and 2. Notes: cards/nh-362.md (T-362.1 up).
 *
 * The words: only "Back to home", the app's existing words (add-employee page, D-362.1, rule 7a). Every other line of the page is the
 * one rec-ui-03.4 already pins. The fakes are rec-ui-03.4's (support/rec-ui-03/own.ts) and, for the hiring-manager-only login and its
 * page /hire/mine, NH-301 step B's (support/nh-301-b/world.ts), both used as they are; REC-UI-03's guest fake for /score.
 *
 * Every test runs at 1280 and 390 wide. Page time is 19 Nov 2026 10:00 in Johannesburg. No pepla-dev test (D-362.7: screen only,
 * the stand-ins prove it). Nothing here calls Bedrock or any paid AI.
 */

type GuestFx = { guest: GuestFake | null };
const test = mergeTests(ownTest, mgrTest).extend<GuestFx>({
  guest: async ({ context, baseURL }, use) => {
    if (ON_DEV) return use(null);
    const fake = new GuestFake(new URL(baseURL!).origin);
    await fake.install(context);
    await use(fake);
    expect(fake.contractErrors, 'every answer of the guest fake matches api/openapi.yaml').toEqual([]);
  },
});
type Fx = {
  page: Page; context: BrowserContext; signIn: SignInPage; cognito: CognitoFake | null; modules: ModulesFake | null; hire: HireFake | null; own: OwnFake | null;
  requests: Requests; appOrigin: string;
};

const HOME = OW.home;
const sast = (day: number, hh: number, mm = 0) => iso(Date.UTC(2026, 10, day, hh - 2, mm));
const SNAP: Snapshot = [{ key: 'forklift_safety', label: 'Forklift safety' }, { key: 'route_planning', label: 'Route planning' }, { key: 'customer_care', label: 'Talks to customers' }];
const IV = 'iv-home-1';
const TITLE = OW.title('Bongani', 'Mthembu');
const LINE = 'Fleet controller · Technical interview on 18 Nov 2026';
const LINE_20 = 'Fleet controller · Technical interview on 20 Nov 2026';

/** HR who is also an Employee: HR's first page wins (landingFor: HR, Admin, employee, then manager). */
const HR_EMP: Who = {
  email: 'palesa.radebe@sunbird-bakery.co.za', givenName: 'Palesa', familyName: 'Radebe', groups: ['hr_staff', 'employee'], password: PASSWORD,
  company: 'A', lands: '/hr', full: 'Palesa Radebe',
};
/** The hiring-manager-only login of NH-301 step B (groups ["manager"]), whose first page is /hire/mine. */
const MGR_ONLY: Who = { ...MGR.a, lands: '/hire/mine' };
/** The Admin-only login of the harness (groups ["admin"]). */
const ADMIN: Who = WHO.adminA;

/** Every login of these tests sits on the panel of the interview. */
const PANEL = [P.employee, P.manager, P.hr, HR_EMP, MGR_ONLY, ADMIN];

/** Bongani Mthembu, Technical, Fleet controller, started yesterday 09:00 (or as `extra` says); nobody has voted. */
function base(fx: Fx, extra: Partial<OwnIv> = {}): OwnIv {
  for (const w of PANEL) fx.own!.assign(w);
  return fx.own!.put({
    id: IV, company: 'A', first: 'Bongani', last: 'Mthembu', role: 'Fleet controller', type: 'TECHNICAL', at: sast(18, 9), status: 'SCHEDULED', snapshot: SNAP,
    panel: PANEL.map((w) => w.email), ...extra,
  });
}

/** Signs `who` in at /sign-in and waits for their first page to settle. */
async function signedIn(fx: Fx, who: Who): Promise<void> {
  await signInAs(fx.signIn, fx.cognito, fx.modules, fx.hire, who);
  await expect(fx.page).toHaveURL(new RegExp(`${who.lands!.replace(/\//g, '\\/')}(\\?.*)?$`));
  await quiet(fx.page);
}
const heading = (page: Page) => page.getByRole('heading', { level: 1 });
const body = (page: Page) => page.locator('body');
const home = (page: Page) => page.getByRole('link', { name: HOME, exact: true });
/** Anything at all that says "Back to home": a link, a button, plain text. */
const homeWords = (page: Page) => page.getByText(HOME, { exact: true });
const submit = (page: Page) => page.getByRole('button', { name: OW.submit, exact: true });
const cancel = (page: Page) => page.getByRole('button', { name: OW.cancel, exact: true });
async function settled(page: Page): Promise<void> {
  await expect(heading(page).filter({ hasText: /\S/ }).or(page.getByText(OW.notFound, { exact: true })).or(page.getByText(OW.loadFailed, { exact: true })).first()).toBeVisible();
  await expect(page.locator('.pp-skeleton')).toHaveCount(0);
}
async function open(page: Page, id = IV): Promise<void> {
  await page.goto(`/hire/feedback/${encodeURIComponent(id)}`);
  await settled(page);
}
/** The in-app jump the app makes for a link (no page load), carrying the router's own history state. */
const inApp = (page: Page, path: string, navigationId?: number) => page.evaluate(([x, n]) => {
  const state = n === null ? {} : { navigationId: n };
  history.pushState(state, '', x as string);
  dispatchEvent(new PopStateEvent('popstate', { state }));
}, [path, navigationId ?? null] as const);
async function vote(page: Page): Promise<void> {
  for (const c of SNAP) await page.getByRole('slider', { name: c.label, exact: true }).fill('4');
  const i = DECISIONS.findIndex((d) => d.label === 'Yes');
  await page.getByRole('radio').nth(i).check({ force: true });
  await submit(page).click();
  await expect(page.getByText(OW.done, { exact: true })).toBeVisible();
}
/** The visible lines of the page, the logo's own words left out (as rec-ui-03.4's `shown`). */
const LOGO = /^(Naleko|People|Naleko People|(Naleko People ?)?by Naleko)$/i;
async function shown(page: Page): Promise<string[]> {
  return (await body(page).innerText()).split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter((l) => l && !LOGO.test(l));
}
async function noForm(page: Page): Promise<void> {
  await expect(page.getByRole('slider')).toHaveCount(0);
  await expect(page.getByRole('radio')).toHaveCount(0);
  await expect(page.getByRole('textbox')).toHaveCount(0);
  await expect(submit(page)).toHaveCount(0);
  await expect(cancel(page)).toHaveCount(0);
}
/** The one link and where it points. */
async function oneHome(page: Page, where: string): Promise<string | null> {
  await expect(home(page), `${where}: one "${HOME}" link`).toHaveCount(1);
  await expect(homeWords(page), `${where}: "${HOME}" said once`).toHaveCount(1);
  await expect(home(page), where).toBeVisible();
  return home(page).getAttribute('href');
}
/** The calls to any API since `from`, the guard's one modules read left out (as rec-ui-03.4 AC-4.6). */
const apiOf = (fx: Fx, from: number) => fx.requests.apiSince(from, fx.appOrigin).filter((c) => c !== 'GET /v1/company/modules' && c !== 'GET /v1/company'); // child lock of nh-388: + the company name read (MT-02)

/** The four states that get the link, each set up for P.employee, with every line the page shows. */
type Case = { name: string; setup: (fx: Fx) => Promise<void> | void; id: string; lines: string[] };
const STATES: Case[] = [
  { name: 'given, with the own line', setup: (fx) => { base(fx).votes.set(P.employee.email.toLowerCase(), { scores: { forklift_safety: 4, route_planning: 3, customer_care: 4 }, rating: 'YES' }); }, id: IV, lines: [TITLE, LINE, 'Yes · 3.7 out of 5', HOME] },
  {
    name: 'given, no own line (a vote with neither rating nor number)',
    setup: (fx) => {
      base(fx);
      fx.own!.answerNext({ id: IV, candidate_first: 'Bongani', candidate_last: 'Mthembu', role_title: 'Fleet controller', type: 'TECHNICAL', at: sast(18, 9), status: 'SCHEDULED', criteria: SNAP, my_feedback: 'GIVEN', my_vote: { rating: null, overall: null }, can: { capture_feedback: false }, why: 'GIVEN' });
    },
    id: IV, lines: [TITLE, LINE, HOME],
  },
  { name: 'not started', setup: (fx) => { base(fx, { at: sast(20, 9) }); }, id: IV, lines: [TITLE, LINE_20, OW.notStarted, HOME] },
  { name: 'not found, an unknown id', setup: (fx) => { base(fx); }, id: 'iv-never-issued', lines: [OW.notFound, HOME] },
  { name: 'not found, a closed interview the person did not vote on', setup: (fx) => { base(fx, { status: 'CANCELLED' }); }, id: IV, lines: [OW.notFound, HOME] },
];

// ================================================================ AC-1 The thank-you
test.describe('AC-1 After the vote', () => {
  test.beforeEach(() => test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the fake API.'));

  test('AC-1 After a successful vote the page shows exactly the title, the interview line, the thank-you line and one link "Back to home"; no slider, Decision, Notes, Submit feedback or Cancel', async ({ page, context, signIn, cognito, modules, hire, own, requests, appOrigin }) => {
    const fx: Fx = { page, context, signIn, cognito, modules, hire, own, requests, appOrigin };
    await own!.install(context); // ahead of NH-301's fake, which would answer a manager's interview calls itself
    base(fx);
    await signedIn(fx, P.employee);
    await open(page);
    await expect(homeWords(page), 'no link while the form is up').toHaveCount(0);
    await vote(page);
    await noForm(page);
    expect(await oneHome(page, 'thank you')).toBe('/start');
    expect(await shown(page), 'exactly these four texts, in this order').toEqual([TITLE, LINE, OW.done, HOME]);
  });
});

// ================================================================ AC-2 The other states with no form
test.describe('AC-2 The other states with no form', () => {
  test.beforeEach(() => test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the fake API.'));

  for (const c of STATES) {
    test(`AC-2 ${c.name}: the state's own words unchanged and one link "Back to home", nothing else`, async ({ page, context, signIn, cognito, modules, hire, own, requests, appOrigin }) => {
      const fx: Fx = { page, context, signIn, cognito, modules, hire, own, requests, appOrigin };
      await own!.install(context); // ahead of NH-301's fake, which would answer a manager's interview calls itself
      await c.setup(fx);
      await signedIn(fx, P.employee);
      await open(page, c.id);
      await noForm(page);
      expect(await oneHome(page, c.name)).toBe('/start');
      expect(await shown(page), c.name).toEqual(c.lines);
    });
  }

  test('AC-2 not found, another company\'s interview: an Employee of company B (Recruitment on) sees the not-found line and one link to their own first page', async ({ page, context, signIn, cognito, modules, hire, own, requests, appOrigin }) => {
    const fx: Fx = { page, context, signIn, cognito, modules, hire, own, requests, appOrigin };
    await own!.install(context); // ahead of NH-301's fake, which would answer a manager's interview calls itself
    base(fx);
    modules!.answers.B = ['onboarding', 'recruitment'];
    await signedIn(fx, P.employeeB);
    await open(page);
    expect(own!.gets.at(-1)!.status, 'the server answered 404').toBe(404);
    await noForm(page);
    expect(await oneHome(page, 'company B')).toBe('/start');
    expect(await shown(page)).toEqual([OW.notFound, HOME]);
    for (const v of ['Bongani', 'Mthembu', 'Fleet controller']) expect(await page.content(), `nothing of company A ("${v}")`).not.toContain(v);
  });
});

// ================================================================ AC-3 Where it goes, by login
test.describe('AC-3 Where it goes', () => {
  test.beforeEach(() => test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the fake API.'));

  const LOGINS: Array<[string, Who, RegExp, (page: Page) => Locator]> = [
    ['HR', P.hr, /\/hr$/, (page) => page.locator('main h1').first()],
    ['HR who is also an Employee', HR_EMP, /\/hr$/, (page) => page.locator('main h1').first()],
    ['an Employee', P.employee, /\/start$/, (page) => page.locator('main h1').first()],
    ['a hiring manager who is also an Employee', P.manager, /\/start$/, (page) => page.locator('main h1').first()],
    ['a hiring manager only (Recruitment on)', MGR_ONLY, /\/hire\/mine$/, (page) => page.locator('main').getByRole('heading', { name: MW.tasksHeading, exact: true })],
    ['an Admin only', ADMIN, /\/admin\/ask-batsi$/, (page) => page.locator('main h1').first()],
  ];
  for (const [kind, who, to, landed] of LOGINS) {
    test(`AC-3 For ${kind}, "Back to home" points at ${who.lands} and pressing it goes there inside the app, never by way of /sign-in`, async ({ page, context, signIn, cognito, modules, hire, own, requests, appOrigin }) => {
      const fx: Fx = { page, context, signIn, cognito, modules, hire, own, requests, appOrigin };
      await own!.install(context); // ahead of NH-301's fake, which would answer a manager's interview calls itself
      base(fx);
      await signedIn(fx, who);
      const first = new URL(page.url()).pathname;
      await open(page);
      await vote(page);
      expect(await oneHome(page, kind), `${kind}: the link's address`).toBe(who.lands);
      const visited: string[] = [];
      page.on('framenavigated', (f) => { if (f === page.mainFrame()) visited.push(new URL(f.url()).pathname); });
      let loads = 0;
      page.on('load', () => { loads++; });
      await page.evaluate(() => { (window as unknown as { __nh362: number }).__nh362 = 362; });
      await home(page).click();
      await expect(page, `${kind}: lands on the first page`).toHaveURL(to);
      expect(first, `${kind}: the same first page the app gave at sign-in`).toMatch(to);
      await expect(landed(page), `${kind}: the first page shows`).toBeVisible();
      if (who === MGR_ONLY) await expect(page.locator('main h1').first()).toHaveText(MW.title);
      expect(visited, `${kind}: never by way of the sign-in page`).not.toContain('/sign-in');
      expect(visited.filter((v) => v.startsWith('/hire/feedback')), `${kind}: not back to the feedback page`).toEqual([]);
      expect(loads, `${kind}: no page load`).toBe(0);
      expect(await page.evaluate(() => (window as unknown as { __nh362?: number }).__nh362), `${kind}: the same page (moved in the app)`).toBe(362);
    });
  }
  // Lock check round 1, F-1: the target per login is checked in every state that has the link, not only on the thank-you.
  for (const [kind, who] of [['HR', P.hr], ['a hiring manager only (Recruitment on)', MGR_ONLY]] as const) {
    test(`AC-3 For ${kind}, the link in the already given, not started and not found states also points at ${who.lands}`, async ({ page, context, signIn, cognito, modules, hire, own, requests, appOrigin }) => {
      const fx: Fx = { page, context, signIn, cognito, modules, hire, own, requests, appOrigin };
      await own!.install(context); // ahead of NH-301's fake, which would answer a manager's interview calls itself
      base(fx).votes.set(who.email.toLowerCase(), { scores: { forklift_safety: 4, route_planning: 3, customer_care: 4 }, rating: 'YES' });
      own!.put({ id: 'iv-home-later', company: 'A', first: 'Bongani', last: 'Mthembu', role: 'Fleet controller', type: 'TECHNICAL', at: sast(20, 9), status: 'SCHEDULED', snapshot: SNAP, panel: PANEL.map((w) => w.email) });
      await signedIn(fx, who);
      await open(page);
      expect(await shown(page), `${kind}: already given`).toEqual([TITLE, LINE, 'Yes · 3.7 out of 5', HOME]);
      expect(await oneHome(page, `${kind}: already given`), `${kind}: already given, the link's address`).toBe(who.lands);
      await open(page, 'iv-home-later');
      expect(await shown(page), `${kind}: not started`).toEqual([TITLE, LINE_20, OW.notStarted, HOME]);
      expect(await oneHome(page, `${kind}: not started`), `${kind}: not started, the link's address`).toBe(who.lands);
      await open(page, 'iv-never-issued');
      expect(await shown(page), `${kind}: not found`).toEqual([OW.notFound, HOME]);
      expect(await oneHome(page, `${kind}: not found`), `${kind}: not found, the link's address`).toBe(who.lands);
    });
  }
});

// ================================================================ AC-4 The first page, also with history
test.describe('AC-4 Always the first page', () => {
  test.beforeEach(() => test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the fake API.'));

  test('AC-4 Arrived from inside the app (another interview\'s form, then this one, with the router\'s history), voted: "Back to home" lands on /start, not on the page before and not on the form again', async ({ page, context, signIn, cognito, modules, hire, own, requests, appOrigin }) => {
    const fx: Fx = { page, context, signIn, cognito, modules, hire, own, requests, appOrigin };
    await own!.install(context); // ahead of NH-301's fake, which would answer a manager's interview calls itself
    base(fx);
    own!.put({ id: 'iv-home-2', company: 'A', first: 'Lindiwe', last: 'Peters', role: null, type: 'CULTURE_FIT', at: sast(17, 14), status: 'SCHEDULED', snapshot: SNAP, panel: [P.employee.email] });
    await signedIn(fx, P.employee);
    await inApp(page, '/hire/feedback/iv-home-2', 4);
    await settled(page);
    await expect(heading(page)).toHaveText(OW.title('Lindiwe', 'Peters'));
    await inApp(page, `/hire/feedback/${IV}`, 5);
    await settled(page);
    await expect(heading(page)).toHaveText(TITLE);
    expect(await page.evaluate(() => (history.state as { navigationId?: number } | null)?.navigationId ?? 0), 'there is history to go back to').toBeGreaterThan(1);
    await vote(page);
    await home(page).click();
    await expect(page).toHaveURL(/\/start$/);
    await expect(page.locator('main h1').first()).toBeVisible();
    await page.waitForTimeout(500);
    await expect(page, 'still on the first page').toHaveURL(/\/start$/);
    await expect(heading(page)).not.toHaveText(OW.title('Lindiwe', 'Peters'));
    await expect(page.getByRole('slider'), 'not the form again').toHaveCount(0);
  });
});

// ================================================================ AC-5 Not in the form, loading or load failure
test.describe('AC-5 Where it is not', () => {
  test.beforeEach(() => test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the fake API.'));

  test('AC-5 No "Back to home" in the form (Submit feedback and Cancel stay), while it loads, after a refused vote, or on the load failure (only its line and Try again)', async ({ page, context, signIn, cognito, modules, hire, own, requests, appOrigin }) => {
    const fx: Fx = { page, context, signIn, cognito, modules, hire, own, requests, appOrigin };
    await own!.install(context); // ahead of NH-301's fake, which would answer a manager's interview calls itself
    base(fx);
    await signedIn(fx, P.employee);
    own!.refuse('GET', { hold: true });
    await page.goto(`/hire/feedback/${IV}`);
    await expect.poll(() => own!.heldCount).toBe(1);
    await expect(page.locator('.pp-skeleton').first(), 'loading').toBeVisible();
    await expect(homeWords(page), 'loading: no link').toHaveCount(0);
    own!.release();
    await settled(page);
    await expect(submit(page)).toBeVisible();
    await expect(cancel(page)).toBeVisible();
    await expect(homeWords(page), 'form: no link').toHaveCount(0);
    await expect(page.locator('a[href]'), 'form: no link of any kind').toHaveCount(0);
    for (const c of SNAP) await page.getByRole('slider', { name: c.label, exact: true }).fill('3');
    await page.getByRole('radio').nth(DECISIONS.findIndex((d) => d.label === 'No')).check({ force: true });
    own!.refuse('POST', { status: 500 });
    await submit(page).click();
    await expect(page.getByText(OW.saveFail, { exact: true })).toBeVisible();
    await expect(homeWords(page), 'refused vote, the form stays: no link').toHaveCount(0);
    await expect(cancel(page)).toBeVisible();
    own!.refuse('GET', { status: 503 });
    await open(page);
    await expect(page.getByText(OW.loadFailed, { exact: true })).toBeVisible();
    await expect(homeWords(page), 'load failure: no link').toHaveCount(0);
    expect(await shown(page), 'load failure: its line and Try again only').toEqual([OW.loadFailed, OW.tryAgain]);
  });
});

// ================================================================ AC-6 No new request
test.describe('AC-6 Requests', () => {
  test.beforeEach(() => test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the fake API.'));

  test('AC-6 Showing the link makes no call: per opening only GET /v1/interviews/{id} in the given, not started and not found states, and the read plus the one vote in the thank-you state', async ({ page, context, signIn, cognito, modules, hire, own, requests, appOrigin }) => {
    const fx: Fx = { page, context, signIn, cognito, modules, hire, own, requests, appOrigin };
    await own!.install(context); // ahead of NH-301's fake, which would answer a manager's interview calls itself
    const x = base(fx, { at: sast(20, 9) });
    await signedIn(fx, P.employee);
    const states: Array<[string, () => void, string]> = [
      ['not started', () => undefined, IV],
      ['given', () => { x.at = sast(18, 9); x.votes.set(P.employee.email.toLowerCase(), { scores: { forklift_safety: 3, route_planning: 3, customer_care: 3 }, rating: 'YES' }); }, IV],
      ['not found', () => undefined, 'iv-never-issued'],
      ['closed', () => { x.votes.clear(); x.status = 'DID_NOT_HAPPEN'; }, IV],
    ];
    for (const [where, setup, id] of states) {
      setup();
      const from = requests.mark;
      await open(page, id);
      await quiet(page);
      expect(apiOf(fx, from), where).toEqual([`GET /v1/interviews/${id}`]);
    }
    x.status = 'SCHEDULED';
    const from = requests.mark;
    await open(page);
    await vote(page);
    await quiet(page);
    expect(apiOf(fx, from), 'thank you: the read and the one vote').toEqual([`GET /v1/interviews/${IV}`, `POST /v1/interviews/${IV}/votes`]);
  });
});

// ================================================================ AC-7 Design system
test.describe('AC-7 Design system', () => {
  test.beforeEach(() => test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the fake API.'));

  test('AC-7 The link is a design system button (pp-button, not primary) inside the sign-in card, in every state that has it; the page has no shell part and no custom element but pp-* and app-*', async ({ page, context, signIn, cognito, modules, hire, own, requests, appOrigin }) => {
    const fx: Fx = { page, context, signIn, cognito, modules, hire, own, requests, appOrigin };
    await own!.install(context); // ahead of NH-301's fake, which would answer a manager's interview calls itself
    const x = base(fx, { at: sast(20, 9) });
    await signedIn(fx, P.employee);
    const judge = async (where: string) => {
      await expect(home(page), where).toHaveCount(1);
      const link = await home(page).evaluate((a) => ({
        tag: a.tagName.toLowerCase(), classes: [...a.classList], inCard: !!a.closest('pp-sign-in-page .pp-sign-in__card'), inFrame: !!a.closest('pp-sign-in-page'),
      }));
      expect(link.tag, `${where}: a link element`).toBe('a');
      expect(link.classes, `${where}: a design system button`).toContain('pp-button');
      expect(link.classes, `${where}: not the primary button`).not.toContain('pp-button--primary');
      expect([link.inFrame, link.inCard], `${where}: inside the sign-in card`).toEqual([true, true]);
      expect(await page.locator('.pp-app-shell, .pp-side-navigation, .pp-top-navigation, pp-app-shell, pp-side-navigation, pp-top-navigation').count(), `${where}: no shell part`).toBe(0);
      const tags = await body(page).evaluate((el) => [...new Set([...el.querySelectorAll('*')].map((e) => e.tagName.toLowerCase()).filter((t) => t.includes('-') && !t.startsWith('pp-') && !t.startsWith('app-') && t !== 'router-outlet'))]);
      expect(tags, `${where}: no custom element but pp-* and app-*`).toEqual([]);
    };
    await open(page);
    await judge('not started');
    x.at = sast(18, 9);
    x.votes.set(P.employee.email.toLowerCase(), { scores: { forklift_safety: 2, route_planning: 2, customer_care: 2 }, rating: 'NO' });
    await open(page);
    await judge('given');
    await open(page, 'iv-never-issued');
    await judge('not found');
    x.votes.clear();
    await open(page);
    await vote(page);
    await judge('thank you');
  });
});

// ================================================================ AC-8 Desktop and phone
test.describe('AC-8 Desktop and phone', () => {
  test.beforeEach(() => test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the fake API.'));

  /** The link on screen: inside the screen, not covered, not cut off by a box that hides overflow, and no sideways scroll of the page or
   * of the sign-in frame (pp-sign-in-page scrolls inside itself, NH-360 lesson), measured on the elements, not on `document` alone. */
  async function onScreen(page: Page, where: string): Promise<void> {
    const width = page.viewportSize()!.width;
    const el = home(page);
    await el.scrollIntoViewIfNeeded();
    await expect(el, where).toBeInViewport({ ratio: 0.99 });
    const box = (await el.boundingBox())!;
    expect(box.width * box.height, `${where}: has a size`).toBeGreaterThan(0);
    expect(box.x, `${where}: starts inside the screen`).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width, `${where}: ends inside the screen`).toBeLessThanOrEqual(width + 0.5);
    const facts = await el.evaluate((a) => {
      const r = a.getBoundingClientRect();
      const cut: string[] = [];
      for (let p = a.parentElement; p && p !== document.documentElement; p = p.parentElement) {
        const s = getComputedStyle(p);
        if (!/(hidden|clip)/.test(`${s.overflowX} ${s.overflowY}`)) continue;
        const b = p.getBoundingClientRect();
        if (r.top < b.top - 0.5 || r.bottom > b.bottom + 0.5 || r.left < b.left - 0.5 || r.right > b.right + 0.5) cut.push(p.tagName.toLowerCase());
      }
      // The words themselves: a link whose text runs past its own box (no wrap, clipped) is cut too.
      const range = document.createRange();
      range.selectNodeContents(a);
      const t = range.getBoundingClientRect();
      const style = document.createElement('style');
      style.textContent = '* { pointer-events: auto !important; }';
      document.head.appendChild(style);
      let covered = true;
      try {
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        // Only the link itself or a part inside it may be the top thing at its middle: a box that merely holds it (the card) on top is a cover.
        covered = !(hit && a.contains(hit));
      } finally { style.remove(); }
      const frames = [document.documentElement, document.body, ...document.querySelectorAll('pp-sign-in-page, pp-sign-in-page *')]
        .filter((e) => e === document.documentElement || e === document.body || /(auto|scroll)/.test(getComputedStyle(e).overflowX) || e.tagName.toLowerCase() === 'pp-sign-in-page')
        .map((e) => e.scrollWidth - e.clientWidth);
      return { cut, covered, text: { left: t.left, right: t.right }, link: { left: r.left, right: r.right }, overflow: Math.max(0, ...frames) };
    });
    expect(facts.cut, `${where}: no box around it cuts it off`).toEqual([]);
    expect(facts.covered, `${where}: nothing covers it`).toBe(false);
    expect(facts.text.left, `${where}: its words start inside the screen`).toBeGreaterThanOrEqual(-0.5);
    expect(facts.text.right, `${where}: its words end inside the screen`).toBeLessThanOrEqual(width + 0.5);
    expect(facts.overflow, `${where}: no sideways scroll of the page or the sign-in frame`).toBeLessThanOrEqual(0.5);
  }

  test('AC-8 At 1280 and 390 wide the link is visible, not covered, not clipped, inside the screen, and nothing scrolls sideways: thank-you, given, not started and not found', async ({ page, context, signIn, cognito, modules, hire, own, requests, appOrigin }) => {
    const fx: Fx = { page, context, signIn, cognito, modules, hire, own, requests, appOrigin };
    await own!.install(context); // ahead of NH-301's fake, which would answer a manager's interview calls itself
    const x = base(fx, { at: sast(20, 9) });
    await signedIn(fx, P.employee);
    await open(page);
    await onScreen(page, 'not started');
    x.at = sast(18, 9);
    x.votes.set(P.employee.email.toLowerCase(), { scores: { forklift_safety: 2, route_planning: 2, customer_care: 2 }, rating: 'NO' });
    await open(page);
    await onScreen(page, 'given');
    await open(page, 'iv-never-issued');
    await onScreen(page, 'not found');
    x.votes.clear();
    await open(page);
    await vote(page);
    await onScreen(page, 'thank you');
  });
});

// ================================================================ AC-10 The guest page is not changed
test.describe('AC-10 The guest page', () => {
  test.beforeEach(() => test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the fake API.'));

  test('AC-10 The guest page /score#token=... shows no "Back to home" before or after submit, and no link to any page of the app', async ({ page, guest }) => {
    const token = 'nh362guestlinktokenxxxxxxxxxxxxx';
    const answer: GuestAnswer = {
      candidate_first: 'Bongani', candidate_last: 'Mthembu', role_title: 'Fleet controller', interview_type: 'TECHNICAL', interview_at: sast(18, 9),
      criteria: [{ key: 'forklift_safety', label: 'Forklift safety' }, { key: 'route_planning', label: 'Route planning' }], expires_at: sast(26, 9),
    };
    await forgetSignIn(page);
    guest!.add(token, answer);
    await page.goto(`/score#token=${token}`);
    await expect(heading(page)).toHaveText(TITLE);
    await expect(page.getByRole('slider')).toHaveCount(2);
    await expect(homeWords(page), 'the form: no link').toHaveCount(0);
    expect(await body(page).innerText()).not.toContain(HOME);
    for (const c of answer.criteria) await page.getByRole('slider', { name: c.label, exact: true }).fill('4');
    await page.getByRole('radio').nth(DECISIONS.findIndex((d) => d.label === 'Yes')).check({ force: true });
    await submit(page).click();
    await expect(page.getByRole('slider')).toHaveCount(0);
    await expect(heading(page)).toHaveText(TITLE);
    await quiet(page);
    await expect(homeWords(page), 'after submit: no link').toHaveCount(0);
    expect(await body(page).innerText()).not.toContain(HOME);
    expect(await page.locator('a[href]').evaluateAll((as) => as.map((a) => new URL((a as HTMLAnchorElement).href).pathname).filter((p) => /^\/(hr|start|hire|admin)(\/|$)/.test(p))), 'no link into the app').toEqual([]);
  });
});
