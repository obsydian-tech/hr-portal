import type { Locator, Page } from '@playwright/test';
import { ON_DEV, avatarButton, expectNoSession, FAKE, ON_SIGN_IN } from './support/fixtures';
import { FAILING_MODES } from './support/mod-02/modules-fake';
import { navHeadings, navItems, navLabels, openNav } from './support/mod-02/shell-snapshot';
import { forgetSignIn } from './support/sign-in-again';
import { COMPANY_ID, WHO, quiet, watchErrors } from './support/rec-ui/harness';
import { main as recMain } from './support/rec-ui-02/record';
import { KIT } from './support/nh-301-b/kit';
import { CAND, MGR, MW, enterAs, expect, isPhone, mainText, noBackendOnly, seedTasks, seedWorld, test } from './support/nh-301-b/world';

/**
 * NH-301 step B · The hiring manager signs in and gets one page (Jira NH-301, red; lock acceptance-lock/nh-301.1).
 * Spec: onboarding-cards/specs/NH-301.md (rules B1 to B11, AC-1 to AC-13, D-301.1 to .16), checks NH-301-spec-check.md (F-1 to F-8) and -r2.
 * Notes: cards/nh-301.1.md (T-301.B1 up) says what these tests take where the spec is silent. The people, the fake API and the words are in
 * support/nh-301-b/world.ts; the kit's structure is support/nh-301-b/kit.ts (generated). Every test runs at 1280 and 390 wide unless it says why not.
 * The older tests whose manager lines move are child locks of this one (mod-02.13, chat-03.2, rec-ui-01.6.1, rec-ui-01.11, rec-ui-02.16,
 * rec-ui-04.6, rec-ui-05.5). Nothing here calls Bedrock or any paid AI.
 * Child lock nh-301.2 (NH-310, Decide for the hiring manager, onboarding-cards/specs/NH-310.md): AC-7's first test (a Decide link per
 * Decisions row), AC-8 Bongani and Tendai (Decide now shows for them) and AC-12 through a regenerated support/nh-301-b/kit.ts (the Decisions
 * screens keep the row's Decide button). Nothing else in this file changed.
 * Child lock nh-301.3 (NH-346, Batsi's flags on the manager's own pages, onboarding-cards/specs/NH-346.md): AC-4's "nothing else is read on
 * opening" also lets one `GET /v1/intelligence/tiles` through (the manager's own flags for My tasks), and its message no longer says "no tiles".
 * The world answers that read `{ tiles: [] }`, so every count and row here stays as it was. Nothing else in this file changed.
 */

const HIRE_MINE = /\/hire\/mine(\?.*)?$/;
const ON_TEAM = /\/team(\?.*)?$/;
const path = (page: Page): string => new URL(page.url()).pathname;
const main = (page: Page): Locator => page.locator('main');
const norm = (s: string): string => s.replace(/[\s  ]+/g, ' ').trim();
const A_NAMES = ['Bongani Mthembu', 'Tendai Ncube', 'Pule Maseko', 'Amahle Dlamini', 'Tariro Moyo', 'Kagiso Molefe', 'Dineo Kruger', 'Nomvula Zulu', 'Lwazi Buthelezi', 'Zanele Pillay', 'Karabo Jacobs', 'Vusi Naidoo', 'Palesa Mofokeng', 'Ayanda Mkhize'];

type Tabs = Array<{ label: string; count: number | null; selected: boolean }>;
async function readTabs(page: Page): Promise<Tabs> {
  return main(page).getByRole('tab').evaluateAll((els) => els.map((e) => {
    const c = e.querySelector('.pp-tabs__count');
    const count = c ? (c.textContent ?? '').trim() : null;
    const label = (e.textContent ?? '').replace(count ?? '', '').replace(/[\s  ]+/g, ' ').trim();
    return { label, count: count === null || count === '' ? null : Number(count), selected: e.getAttribute('aria-selected') === 'true' };
  }));
}
const tab = (page: Page, label: string): Locator => main(page).getByRole('tab', { name: new RegExp(`^${label}`) });
const rows = (page: Page): Locator => main(page).locator('.pp-proposal--compact');
type TaskRow = { title: string; meta: string; rest: string; links: Array<{ name: string; href: string | null }>; buttons: number };
async function readRows(page: Page): Promise<TaskRow[]> {
  return rows(page).evaluateAll((els) => els.map((r) => {
    const t = (sel: string) => (r.querySelector(sel)?.textContent ?? '').replace(/[\s  ]+/g, ' ').trim();
    const title = t('.pp-proposal__title'), meta = t('.pp-proposal__meta');
    const links = [...r.querySelectorAll('a')].map((a) => ({ name: (a.textContent ?? '').replace(/[\s  ]+/g, ' ').trim(), href: a.getAttribute('href') }));
    const rest = (r.textContent ?? '').replace(/[\s  ]+/g, ' ').replace(title, '').replace(meta, '').replace('Capture feedback', '').trim();
    return { title, meta, rest, links, buttons: r.querySelectorAll('button').length };
  }));
}

/** Signs a manager in and waits for the page, then for its reads to settle. */
async function land(fx: { page: Page; signIn: Parameters<typeof enterAs>[1] }, who: typeof MGR.a): Promise<void> {
  await enterAs(fx.page, fx.signIn, who, HIRE_MINE);
  await expect(main(fx.page).getByRole('heading', { level: 1 })).toHaveText(MW.title);
  await quiet(fx.page);
}

test.describe('NH-301 step B · AC-1 Sign-in', () => {
  test('AC-1 A hiring manager of a company with Recruitment on signs in, lands on /hire/mine and a reload keeps them there; the Recruitment tick changes nothing', async ({ page, signIn, mgr }) => {
    noBackendOnly();
    seedWorld(mgr!);
    await land({ page, signIn }, MGR.a);
    expect(path(page)).toBe('/hire/mine');
    await page.reload();
    await expect(page).toHaveURL(HIRE_MINE);
    await expect(main(page).getByRole('heading', { level: 1 })).toHaveText(MW.title);
    await forgetSignIn(page);
    await land({ page, signIn }, MGR.tick);
    expect(path(page), 'a manager who also holds the Recruitment tick (not HR) lands there too').toBe('/hire/mine');
  });

  test('AC-1 A manager-only login that came from a feedback link signs in to that feedback page, not to /hire/mine', async ({ page, signIn, mgr }) => {
    noBackendOnly();
    seedWorld(mgr!);
    await page.goto('/hire/feedback/iv-tendai-9');
    await expect(page, 'signed out: to sign-in, with the way back').toHaveURL(`/sign-in?returnUrl=${encodeURIComponent('/hire/feedback/iv-tendai-9')}`);
    await signIn.signInAs(MGR.a);
    await expect(page, 'signed in: back to the feedback page').toHaveURL(/\/hire\/feedback\/iv-tendai-9$/);
    await expect(page.getByRole('heading', { name: 'Interview feedback for Tendai Ncube' })).toBeVisible();
  });

  // Child lock nh-301.5 (NH-380 D-380.14): the next three were "refused" and "signed out" (D-301.1). A manager's sign-in no longer hangs on
  // Recruitment: with it off, or the modules call failing, they land on My team and stay signed in. The hiring pages stay closed.
  test('AC-1 With Recruitment off for the company a manager signs in and lands on /team; /hire/mine ends there too, and no Recruitment request is made', async ({ page, signIn, modules, mgr }) => {
    noBackendOnly();
    seedWorld(mgr!);
    modules!.answers.A = ['onboarding'];
    await signIn.open();
    await signIn.signInAs(MGR.a);
    await expect(page, 'lands on My team').toHaveURL(ON_TEAM);
    await expect(signIn.message(MW.refused), 'no refusal line').toHaveCount(0);
    await page.goto('/hire/mine');
    await expect(page, '/hire/mine ends on My team').toHaveURL(ON_TEAM);
    expect(mgr!.requests.map((c) => `${c.method} ${c.path}`), 'no Recruitment request was made').toEqual([]);
  });

  for (const mode of FAILING_MODES) {
    test(`AC-1 With the modules call failing (${mode}) the manager lands on /team and is not refused`, async ({ page, signIn, modules, mgr }) => {
      noBackendOnly();
      seedWorld(mgr!);
      modules!.mode = mode;
      await signIn.open();
      await signIn.signInAs(MGR.a);
      await expect(page).toHaveURL(ON_TEAM, { timeout: 20_000 });
      await expect(signIn.message(MW.refused)).toHaveCount(0);
      expect(mgr!.requests, 'no Recruitment request').toEqual([]);
    });
  }

  test('AC-1 A kept session whose modules read fails at reload stays signed in and ends on /team; when the read works again /hire/mine opens', async ({ page, signIn, modules, mgr }) => {
    noBackendOnly();
    seedWorld(mgr!);
    await land({ page, signIn }, MGR.a);
    modules!.mode = 'offline';
    await page.reload();
    await expect(page, 'a failed modules read at reload: My team, not the sign-in page').toHaveURL(ON_TEAM, { timeout: 20_000 });
    await expect(signIn.message(MW.refused)).toHaveCount(0);
    modules!.mode = 'ok';
    await page.goto('/hire/mine');
    await expect(page, 'the session was kept').toHaveURL(HIRE_MINE);
    await expect(main(page).getByRole('heading', { level: 1 })).toHaveText(MW.title);
  });

  const AS_TODAY: Array<[string, typeof MGR[keyof typeof MGR], string]> = [
    ['manager and employee land on /start', MGR.employee, '/start'],
    ['manager and Recruiter land on /hr', MGR.recruiter, '/hr'],
    ['manager and HR (no Recruitment tick) land on /hr', MGR.hr, '/hr'],
    ['manager and admin land on the admin screen', MGR.admin, '/admin/ask-batsi'],
  ];
  for (const [label, who, lands] of AS_TODAY) {
    test(`AC-1 ${label}, as today (D-301.2)`, async ({ page, signIn, mgr }) => {
      noBackendOnly();
      seedWorld(mgr!);
      await enterAs(page, signIn, who, lands);
      expect(path(page)).toBe(lands);
      await page.reload();
      expect(path(page), 'a reload keeps it').toBe(lands);
    });
  }

  for (const [label, who] of [['a guest alone', MGR.guestOnly], ['a person in no group', { ...FAKE.noAccess, password: 'winter-protea-2026', company: 'A' as const, lands: null, full: 'Lee Ndlovu' }]] as const) {
    test(`AC-1 ${label} is refused as today and keeps no session`, async ({ page, signIn, cognito, modules, mgr }) => {
      noBackendOnly();
      seedWorld(mgr!);
      if (cognito!.subOf(who.email) === undefined) cognito!.addAccount(who);
      modules!.assign(who.email, 'A');
      await signIn.open();
      await signIn.signInAs(who);
      await expect(signIn.message(MW.refused)).toBeVisible();
      await expect(page).toHaveURL(ON_SIGN_IN);
      await expectNoSession(page);
    });
  }
});

test.describe('NH-301 step B · AC-2 Guard', () => {
  const visitors: Array<[string, typeof WHO[keyof typeof WHO]]> = [
    ['an Employee', WHO.employeeA], ['HR without the manager role and without the tick', WHO.hrNoTickA], ['a Recruiter without the manager role', WHO.recruiterA], ['an admin', WHO.adminA],
  ];
  for (const [label, who] of visitors) {
    test(`AC-2 ${label} never sees /hire/mine or the record there: each goes to their own first page`, async ({ page, signIn, mgr }) => {
      noBackendOnly();
      seedWorld(mgr!);
      await signIn.open();
      await signIn.signInAs(who);
      await expect(page).toHaveURL(who.lands!);
      for (const to of ['/hire/mine', `/hire/mine/candidates/${CAND.bongani}`]) {
        await page.goto(to);
        await quiet(page);
        await expect(page, `${to} sends ${who.full} to ${who.lands}`).toHaveURL(who.lands!);
        await expect(page.getByText(MW.title, { exact: true }), 'the manager page never shows').toHaveCount(0);
      }
    });
  }

  test('AC-2 A signed-out visitor never sees /hire/mine or the record there: each ends on the sign-in page', async ({ page, signIn, mgr }) => {
    noBackendOnly();
    seedWorld(mgr!);
    for (const to of ['/hire/mine', `/hire/mine/candidates/${CAND.bongani}`]) {
      await page.goto(to);
      await expect(page, `${to} ends on the sign-in page`).toHaveURL(ON_SIGN_IN);
      await expect(signIn.email).toBeVisible();
    }
    expect(mgr!.requests).toEqual([]);
  });

  test('AC-2 A manager cannot reach the HR pages: each address ends on /hire/mine, and no request to the Roles list or to offers is made', async ({ page, signIn, mgr }) => {
    noBackendOnly();
    seedWorld(mgr!);
    await land({ page, signIn }, MGR.a);
    const before = mgr!.calls.length;
    const visited: string[] = [];
    page.on('framenavigated', (f) => { if (f === page.mainFrame()) visited.push(new URL(f.url()).pathname); });
    for (const to of ['/hire/roles', '/hire/pipeline', '/hire/candidates', '/hire/offers', '/hire/candidates/' + CAND.bongani, '/hr', '/hr/documents']) {
      await page.goto(to);
      await quiet(page);
      expect(path(page), `${to} ends on /hire/mine`).toBe('/hire/mine');
      await expect(main(page).getByRole('heading', { level: 1 })).toHaveText(MW.title);
    }
    const asked = mgr!.calls.slice(before).map((c) => `${c.method} ${c.path}`);
    expect(asked.filter((a) => /\/v1\/(roles|offers)/.test(a)), 'no request to the Roles list or to offers').toEqual([]);
    expect(visited, 'straight to /hire/mine, never by way of the sign-in page (F-7b)').not.toContain('/sign-in');
  });

  test('AC-2 A Recruiter who also holds manager has no "My candidates" entry, /hire/mine sends them to /hr, and their HR sidebar equals a Recruiter\'s without manager', async ({ page, signIn, mgr }) => {
    noBackendOnly();
    seedWorld(mgr!);
    await signIn.open();
    await signIn.signInAs(MGR.recruiter);
    await expect(page).toHaveURL('/hr');
    await quiet(page);
    await openNav(page);
    const both = { labels: await navLabels(page), headings: await navHeadings(page) };
    expect(both.labels, 'no My candidates entry').not.toContain(MW.entry);
    expect(both.headings, 'the Hire group is the Recruiter\'s').toContain(MW.hire);
    await page.goto('/hire/mine');
    await quiet(page);
    await expect(page, '/hire/mine sends a Recruiter who is also a manager to /hr').toHaveURL('/hr');
    await forgetSignIn(page);
    await signIn.open();
    await signIn.signInAs(WHO.recruiterA);
    await expect(page).toHaveURL('/hr');
    await quiet(page);
    await openNav(page);
    expect({ labels: await navLabels(page), headings: await navHeadings(page) }, 'the sidebar is exactly a Recruiter\'s').toEqual(both);
  });
});

test.describe('NH-301 step B · AC-3 Frame', () => {
  test('AC-3 The page has the kit\'s frame: the sidebar with Hire, My candidates (current), the Modules button and the account menu with Sign out; no HR text, no /hr link, no Ask Batsi, no HR or chat request', async ({ page, signIn, mgr }) => {
    noBackendOnly();
    seedWorld(mgr!);
    const asked: string[] = [];
    page.on('request', (r) => { const u = new URL(r.url()); if (/\/agent\/v1\/|\/v1\/(verifications|chats|employees)(\/|$)/.test(u.pathname)) asked.push(`${r.method()} ${u.pathname}`); });
    const errors = watchErrors(page);
    await land({ page, signIn }, MGR.a);
    await openNav(page);
    expect(await navHeadings(page), 'the group is Hire').toContain(MW.hire);
    const mine = navItems(page).filter({ hasText: new RegExp(`^${MW.entry}$`) });
    await expect(mine, 'one entry My candidates').toHaveCount(1);
    await expect(mine).toHaveAttribute('aria-current', 'page');
    await expect(mine).toHaveAttribute('href', '/hire/mine');
    expect(await navLabels(page), 'no HR entries').not.toEqual(expect.arrayContaining(['Roles']));
    await expect(page.locator('pp-top-navigation').getByRole('button', { name: 'Modules' }), 'the Modules button').toBeVisible();
    expect(await page.evaluate(() => document.body.innerText), 'no "HR" text anywhere on the page').not.toMatch(/\bHR\b/);
    await expect(page.locator('a[href="/hr"], a[href^="/hr/"]'), 'no link to /hr').toHaveCount(0);
    await expect(page.getByRole('button', { name: /Ask Batsi/i }), 'no Ask Batsi button').toHaveCount(0);
    await expect(page.getByRole('link', { name: /Ask Batsi/i })).toHaveCount(0);
    if (await page.getByRole('button', { name: 'Open menu' }).isVisible()) await page.keyboard.press('Escape');
    await avatarButton(page).click();
    await page.getByRole('menuitem', { name: 'Sign out' }).click();
    await expect(page, 'Sign out leads to the sign-in page').toHaveURL(ON_SIGN_IN);
    await expectNoSession(page);
    expect(asked, 'no request to the HR count or the chat routes').toEqual([]);
    expect(errors, 'no console error').toEqual([]);
  });

  test('AC-3 The feedback page keeps its guest frame for a manager-only login (no sidebar), and a manager-only login\'s Cancel goes to /hire/mine, never the sign-in page', async ({ page, signIn, mgr }) => {
    noBackendOnly();
    seedWorld(mgr!);
    await land({ page, signIn }, MGR.a);
    await page.goto('/hire/feedback/iv-tendai-9');
    await expect(page.getByRole('heading', { name: 'Interview feedback for Tendai Ncube' })).toBeVisible();
    await expect(page.locator('pp-side-navigation'), 'the guest frame: no sidebar').toHaveCount(0);
    const visited: string[] = [];
    page.on('framenavigated', (f) => { if (f === page.mainFrame()) visited.push(new URL(f.url()).pathname); });
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(page, 'Cancel (nothing to go back to) goes to /hire/mine').toHaveURL(HIRE_MINE);
    expect(visited, 'straight there, never by way of the sign-in page').not.toContain('/sign-in');
    await expect(main(page).getByRole('heading', { level: 1 })).toHaveText(MW.title);
  });
});

test.describe('NH-301 step B · AC-4 Header and counts', () => {
  test('AC-4 The heading, the line with the first name and the active count, three tabs with the counts of rule B6; the page reads only the three lists, once, and no record', async ({ page, signIn, mgr }) => {
    noBackendOnly();
    seedWorld(mgr!);
    await land({ page, signIn }, MGR.a);
    await expect(main(page).getByRole('heading', { level: 1 })).toHaveText(MW.title);
    await expect(main(page).locator('.pp-page-header__description')).toHaveText(MW.hello('Sipho', 8));
    expect(await readTabs(page)).toEqual([
      { label: 'My tasks', count: 4, selected: true }, { label: 'My candidates', count: 10, selected: false }, { label: 'Decisions', count: 2, selected: false },
    ]);
    const calls = mgr!.requests.map((c) => `${c.method} ${c.path}`);
    expect(calls.filter((c) => c === 'GET /v1/feedback-due'), 'one read of the feedback owed').toHaveLength(1);
    expect(calls.filter((c) => c === 'GET /v1/intelligence/tiles').length, 'at most one read of the caller\'s own tiles (child lock nh-301.3, NH-346)').toBeLessThanOrEqual(1);
    expect(calls.filter((c) => !/^GET \/v1\/(feedback-due|candidates|intelligence\/tiles)$/.test(c)), 'nothing else is read on opening: no record, no roles, no offers').toEqual([]);
    const lists = mgr!.requests.filter((c) => c.path.endsWith('/v1/candidates'));
    expect(lists.every((c) => c.query['mine'] === 'true'), 'every candidate read is the manager\'s own (mine=true)').toBe(true);
    expect(lists.some((c) => c.query['awaiting_decision'] === 'true'), 'one list is the awaiting_decision read').toBe(true);
    expect(lists.filter((c) => c.query['awaiting_decision'] === 'true').length, 'the awaiting_decision list is read to its end (2 rows: one page)').toBe(1);
    expect(lists.filter((c) => c.query['awaiting_decision'] !== 'true').length, 'the ten rows come in four pages of three: every page is read (nextToken)').toBe(4);
  });

  test('AC-4 One of each says "1 active candidate" and "1 thing needs you"; a failed list shows no number on its tab', async ({ page, signIn, modules, mgr, hire }) => {
    noBackendOnly();
    seedWorld(mgr!);
    modules!.answers.B = ['onboarding', 'recruitment'];
    hire!.world.cands = hire!.world.cands.filter((c) => c.id !== CAND.mandla);
    await land({ page, signIn }, MGR.b);
    await expect(main(page).locator('.pp-page-header__description')).toHaveText(MW.hello('Lindiwe', 1));
    await expect(main(page)).toContainText(MW.things(1));
    expect(await readTabs(page)).toEqual([
      { label: 'My tasks', count: 1, selected: true }, { label: 'My candidates', count: 1, selected: false }, { label: 'Decisions', count: null, selected: false },
    ]); // zero draws no badge in the design system's tabs
    await forgetSignIn(page);
    // the plain list fails, the other two draw
    mgr!.refuse('GET', /\/v1\/candidates$/, 500, false, (q) => q['awaiting_decision'] !== 'true');
    await land({ page, signIn }, MGR.a);
    const tabs = await readTabs(page);
    expect(tabs.map((t) => t.count), 'My candidates shows no number, the others keep theirs').toEqual([4, null, 2]);
  });
});

test.describe('NH-301 step B · AC-5 My tasks', () => {
  test('AC-5 The rows are exactly the feedback owed, in the server\'s order: title, meta with and without role and date, due words, one Capture feedback link each, no form and no extra row', async ({ page, signIn, mgr }) => {
    noBackendOnly();
    seedWorld(mgr!);
    await land({ page, signIn }, MGR.a);
    await expect(main(page).getByRole('heading', { level: 2, name: MW.tasksHeading })).toBeVisible();
    await expect(main(page)).toContainText(MW.things(4));
    const r = await readRows(page);
    expect(r.map((x) => [x.title, x.meta, x.rest])).toEqual([
      [MW.taskTitle('Tendai', 'Ncube'), 'Warehouse supervisor · Technical interview on 10 Nov', 'Due today'],
      [MW.taskTitle('Vusi', 'Naidoo'), 'Finance analyst · Final interview', 'Overdue by 2 days'],
      [MW.taskTitle('Palesa', 'Mofokeng'), 'Phone screen interview on 12 Nov', 'Due in 3 days'],
      [MW.taskTitle('Ayanda', 'Mkhize'), 'Fleet controller · Behavioral interview on 13 Nov', ''],
    ]);
    expect(r.map((x) => x.links), 'one Capture feedback link per row, to its feedback page').toEqual([
      [{ name: MW.capture, href: '/hire/feedback/iv-tendai-9' }], [{ name: MW.capture, href: '/hire/feedback/iv-vusi-1' }],
      [{ name: MW.capture, href: '/hire/feedback/iv-palesa-1' }], [{ name: MW.capture, href: '/hire/feedback/iv-ayanda-1' }],
    ]);
    expect(r.map((x) => x.buttons), 'no More actions menu or other button on a row').toEqual([0, 0, 0, 0]);
    await expect(main(page).locator('form, textarea, input[type="radio"], input[type="range"]'), 'no scoring form on the page').toHaveCount(0);
    const text = await mainText(page);
    expect(text, 'no flag row, no laptop row, no "Batsi noticed"').not.toMatch(/Batsi noticed|laptop|Laptop|More actions/);
  });

  test('AC-5 An empty list says "No one yet" without the count line; a failed read says "My tasks could not be loaded." with Try again, the other tabs still draw, and Try again reads again', async ({ page, signIn, mgr }) => {
    noBackendOnly();
    seedWorld(mgr!);
    mgr!.tasks.set(MGR.a.email, []);
    await land({ page, signIn }, MGR.a);
    await expect(main(page).getByText(MW.empty, { exact: true })).toBeVisible();
    await expect(main(page)).not.toContainText('things need you');
    expect(await readRows(page)).toEqual([]);
    await forgetSignIn(page);
    seedTasks(mgr!);
    mgr!.refuse('GET', /\/v1\/feedback-due$/, 500);
    await land({ page, signIn }, MGR.a);
    await expect(main(page).getByText(MW.tasksFailed, { exact: true })).toBeVisible();
    expect((await readTabs(page)).map((t) => t.count), 'the tasks tab has no number, the others do').toEqual([null, 10, 2]);
    await tab(page, 'Decisions').click();
    await expect(rows(page)).toHaveCount(2);
    await tab(page, 'My tasks').click();
    mgr!.lift();
    await main(page).getByRole('button', { name: MW.tryAgain, exact: true }).click();
    await expect(rows(page)).toHaveCount(4);
    expect((await readTabs(page))[0]!.count).toBe(4);
  });
});

// ================================================================ the list and the record
type ListRow = { name: string; stage: string; href: string | null };
/** The My candidates table as a person reads it: name, stage, where the open link goes. */
async function readList(page: Page): Promise<ListRow[]> {
  return main(page).locator('table tbody tr').evaluateAll((trs) => trs.map((tr) => {
    const a = tr.querySelector('a[aria-label^="Open "]');
    const name = (a?.getAttribute('aria-label') ?? '').replace(/^Open /, '');
    const cells = [...tr.querySelectorAll('td')].map((td) => (td.textContent ?? '').replace(/[\s  ]+/g, ' ').trim());
    return { name, stage: cells[1] ?? '', href: a?.getAttribute('href') ?? null };
  }));
}
const names = (r: ListRow[]): string[] => r.map((x) => x.name).sort();
const SIPHO_TEN = ['Amahle Dlamini', 'Bongani Mthembu', 'Dineo Kruger', 'Kagiso Molefe', 'Lwazi Buthelezi', 'Nomvula Zulu', 'Pule Maseko', 'Tariro Moyo', 'Tendai Ncube', 'Zanele Pillay'];
async function pick(page: Page, label: string, option: string): Promise<void> {
  const field = main(page).getByLabel(label, { exact: true });
  if ((await field.evaluate((el) => el.tagName)) === 'SELECT') await field.selectOption({ label: option });
  else { await field.click(); await page.getByRole('option', { name: option, exact: true }).click(); }
}
const openTab = async (page: Page, label: string): Promise<void> => { await tab(page, label).click(); await expect(tab(page, label)).toHaveAttribute('aria-selected', 'true'); };

test.describe('NH-301 step B · AC-6 My candidates', () => {
  test('AC-6 The list holds exactly the manager\'s own ten, read over every page; search, Role and Stage narrow it; a row opens /hire/mine/candidates/{id}', async ({ page, signIn, mgr }) => {
    noBackendOnly();
    seedWorld(mgr!);
    await land({ page, signIn }, MGR.a);
    await openTab(page, 'My candidates');
    expect(page.url()).toContain('tab=candidates');
    const all = await readList(page);
    expect(names(all), 'only Sipho\'s ten: not Farai\'s, not company B\'s, not a panel-only candidate').toEqual(SIPHO_TEN);
    expect(all.find((r) => r.name === 'Tendai Ncube')).toEqual({ name: 'Tendai Ncube', stage: 'Interview', href: '/hire/mine/candidates/cand-m-tendai' });
    expect(all.every((r) => r.href === `/hire/mine/candidates/${(r.href ?? '').split('/').pop()}` && !!r.href), 'every open link is under /hire/mine/candidates').toBe(true);
    const pages = mgr!.to('GET', /\/v1\/candidates$/).filter((c) => c.query['mine'] === 'true' && c.query['awaiting_decision'] === undefined);
    expect(pages.length, 'the page followed nextToken to the end (ten rows, three a page)').toBe(4);
    await main(page).getByRole('searchbox').or(main(page).getByRole('textbox', { name: /Search by name/ })).first().fill('tend');
    await expect.poll(async () => names(await readList(page))).toEqual(['Tendai Ncube']);
    await main(page).getByRole('searchbox').or(main(page).getByRole('textbox', { name: /Search by name/ })).first().fill('');
    await expect.poll(async () => (await readList(page)).length).toBe(10);
    await pick(page, 'Role', 'Warehouse supervisor');
    await expect.poll(async () => names(await readList(page))).toEqual(['Kagiso Molefe', 'Pule Maseko', 'Tendai Ncube', 'Zanele Pillay']);
    await pick(page, 'Stage', 'Interview');
    await expect.poll(async () => names(await readList(page))).toEqual(['Pule Maseko', 'Tendai Ncube', 'Zanele Pillay']);
    await page.getByRole('link', { name: 'Open Tendai Ncube' }).click();
    await expect(page).toHaveURL(/\/hire\/mine\/candidates\/cand-m-tendai$/);
    await expect(main(page).locator('.pp-person-header')).toContainText('Tendai Ncube');
    expect(mgr!.requests.filter((c) => /\/v1\/candidates\/cand-m-tendai$/.test(c.path)).length, 'the record is read when opened').toBeGreaterThan(0);
  });

  test('AC-6 A manager with nobody sees "No one yet"; a failed read says "Candidates could not be loaded." with Try again, and Try again reads again', async ({ page, signIn, mgr }) => {
    noBackendOnly();
    seedWorld(mgr!);
    await land({ page, signIn }, MGR.tick);
    await openTab(page, 'My candidates');
    await expect(main(page).getByText(MW.empty, { exact: true })).toBeVisible();
    expect(await readList(page)).toEqual([]);
    await forgetSignIn(page);
    mgr!.refuse('GET', /\/v1\/candidates$/, 500, false, (q) => q['awaiting_decision'] !== 'true');
    await land({ page, signIn }, MGR.a);
    await openTab(page, 'My candidates');
    await expect(main(page).getByText(MW.candidatesFailed, { exact: true })).toBeVisible();
    expect(await readList(page)).toEqual([]);
    mgr!.lift();
    await main(page).getByRole('button', { name: MW.tryAgain, exact: true }).click();
    await expect.poll(async () => (await readList(page)).length).toBe(10);
  });
});

test.describe('NH-301 step B · AC-7 Decisions', () => {
  test('AC-7 Decisions lists the rows of the awaiting read only (Bongani and Tendai), name and role, each opens the record, and each row has one Decide link to the record with Decide open (child lock nh-301.2, NH-310 rule 5)', async ({ page, signIn, mgr }) => {
    noBackendOnly();
    seedWorld(mgr!);
    await land({ page, signIn }, MGR.a);
    await openTab(page, 'Decisions');
    expect(page.url()).toContain('tab=decisions');
    await expect(main(page).getByRole('heading', { name: MW.decisionsHeading })).toBeVisible();
    const r = await readRows(page);
    expect(r.map((x) => x.title), 'only those two: Pule (1 of 2 done), Lwazi (HR only), Zanele (Not hired waiting), Kagiso (Offer) are in the plain list but not here').toEqual(['Bongani Mthembu', 'Tendai Ncube']);
    expect(r.map((x) => x.meta)).toEqual(['Fleet controller', 'Warehouse supervisor']);
    expect(r.map((x) => x.links.map((l) => [l.name, l.href])), 'the name link, then Decide (NH-310 rule 5: a link, it opens a page)').toEqual([
      [['Bongani Mthembu', '/hire/mine/candidates/cand-m-bongani?tab=decisions'], ['Decide', '/hire/mine/candidates/cand-m-bongani?tab=interviews&decide=1']],
      [['Tendai Ncube', '/hire/mine/candidates/cand-m-tendai?tab=decisions'], ['Decide', '/hire/mine/candidates/cand-m-tendai?tab=interviews&decide=1']],
    ]);
    expect(r.map((x) => x.buttons), 'no button element on a row: Decide is a link (NH-310 D-310.5)').toEqual([0, 0]);
    await expect(main(page).getByRole('button', { name: /Decide/ }), 'no Decide button on the tab').toHaveCount(0);
    await expect(main(page).getByRole('link', { name: /^Decide/ }), 'one Decide per row, nothing else named Decide').toHaveCount(2);
    for (const n of ['Bongani Mthembu', 'Tendai Ncube']) await expect(main(page).getByRole('listitem', { name: n }).getByRole('link', { name: 'Decide', exact: true }), `${n}: Decide is inside the row named by the candidate`).toHaveCount(1);
    expect(await mainText(page)).not.toMatch(/required interviews|Split panel|More actions/);
    await main(page).getByRole('link', { name: 'Bongani Mthembu' }).click();
    await expect(page).toHaveURL(/\/hire\/mine\/candidates\/cand-m-bongani(\?|$)/);
  });

  test('AC-7 A candidate in the plain list but not in the awaiting answer is not shown: with the awaiting read empty the tab says "No one yet"; a failed awaiting read shows its own failure line and the other tabs draw', async ({ page, signIn, mgr }) => {
    noBackendOnly();
    seedWorld(mgr!);
    mgr!.refuse('GET', /\/v1\/candidates$/, 500, false, (q) => q['awaiting_decision'] === 'true');
    await land({ page, signIn }, MGR.a);
    expect((await readTabs(page)).map((t) => t.count), 'Decisions keeps no number when its read failed').toEqual([4, 10, null]);
    await openTab(page, 'Decisions');
    await expect(main(page).getByText(MW.candidatesFailed, { exact: true })).toBeVisible();
    mgr!.lift();
    await main(page).getByRole('button', { name: MW.tryAgain, exact: true }).click();
    await expect(rows(page)).toHaveCount(2);
    await forgetSignIn(page);
    await land({ page, signIn }, MGR.tick);
    await openTab(page, 'Decisions');
    await expect(main(page).getByText(MW.empty, { exact: true })).toBeVisible();
    await expect(rows(page)).toHaveCount(0);
  });
});

// ---------------------------------------------------------------- the record
const SCHEDULE = /Schedule/, OFFER_BTN = /Make an offer/, DECIDE = /^Decide/, ONBOARDING = /Open in Onboarding/;
const openRec = async (page: Page, id: string): Promise<void> => {
  await page.goto(`/hire/mine/candidates/${id}`);
  await expect(main(page).locator('.pp-person-header').or(main(page).getByText(MW.notFound, { exact: true })).first()).toBeVisible();
  await quiet(page);
};
const has = (page: Page, name: string | RegExp): Locator => main(page).getByRole('button', { name }).or(main(page).getByRole('link', { name }));
/** Child lock nh-301.2 (NH-310): for a manager who may decide, Decide shows; the other HR-only controls stay absent. */
async function noHrButDecide(page: Page, why: string): Promise<void> {
  for (const n of [SCHEDULE, OFFER_BTN, ONBOARDING]) await expect(has(page, n), `${why}: no ${n}`).toHaveCount(0);
  await expect(main(page).getByRole('tab', { name: 'Offer' }), `${why}: no Offer tab`).toHaveCount(0);
  expect(await mainText(page), `${why}: no salary`).not.toMatch(/salary/i);
}
const headerButtons = (page: Page): Promise<Array<{ name: string; primary: boolean }>> => main(page).locator('.pp-person-header').first().evaluate((el) =>
  [...el.querySelectorAll('button, a[href]')].map((b) => ({ name: (b.getAttribute('aria-label') ?? b.textContent ?? '').replace(/\s+/g, ' ').trim(), primary: b.classList.contains('pp-button--primary') })));
const headerDecide = (page: Page): Locator => main(page).locator('.pp-person-header').getByRole('button', { name: 'Decide', exact: true });
async function noHrControls(page: Page, why: string): Promise<void> {
  for (const n of [SCHEDULE, OFFER_BTN, DECIDE, ONBOARDING]) await expect(has(page, n), `${why}: no ${n}`).toHaveCount(0);
  await expect(main(page).getByRole('tab', { name: 'Offer' }), `${why}: no Offer tab`).toHaveCount(0);
  expect(await mainText(page), `${why}: no salary`).not.toMatch(/salary/i);
}

test.describe('NH-301 step B · AC-8 The record', () => {
  test('AC-8 Bongani (the manager may decide, not move): Not hired and Decide show, Move does not; none of Schedule, Make an offer, Offer tab (child lock nh-301.2, NH-310 rule 1)', async ({ page, signIn, mgr }) => {
    noBackendOnly();
    seedWorld(mgr!);
    await land({ page, signIn }, MGR.a);
    await openRec(page, CAND.bongani);
    await expect(has(page, 'Not hired')).toBeVisible();
    await expect(has(page, 'Move')).toHaveCount(0);
    await expect(headerDecide(page), 'Bongani: Decide in the header').toBeVisible();
    expect((await headerButtons(page)).filter((b) => b.primary).map((b) => b.name), 'Bongani: Decide is the header\'s one primary button').toEqual(['Decide']);
    await noHrButDecide(page, 'Bongani');
    await main(page).getByRole('tab', { name: 'Interviews' }).click();
    await expect(headerDecide(page)).toBeVisible();
    await noHrButDecide(page, 'Bongani Interviews tab');
    await expect(main(page)).toContainText('3 of 3 required interviews done');
    await main(page).getByRole('tab', { name: 'Notes' }).click();
    await expect(headerDecide(page)).toBeVisible();
    await noHrButDecide(page, 'Bongani Notes tab');
  });

  test('AC-8 Tendai (move and decide allowed, at Interview with every interview done): Move, Not hired and Decide show, Decide primary and Move default; still no Schedule, Make an offer or Offer tab (child lock nh-301.2, NH-310 rule 1)', async ({ page, signIn, mgr }) => {
    noBackendOnly();
    seedWorld(mgr!);
    await land({ page, signIn }, MGR.a);
    await openRec(page, CAND.tendai);
    await expect(has(page, 'Not hired')).toBeVisible();
    await expect(has(page, 'Move')).toBeVisible();
    await expect(headerDecide(page)).toBeVisible();
    const head = await headerButtons(page);
    expect(head.filter((b) => ['Not hired', 'Move', 'Decide'].includes(b.name)), 'Tendai: Not hired, Move (default), Decide (primary)').toEqual([
      { name: 'Not hired', primary: false }, { name: 'Move', primary: false }, { name: 'Decide', primary: true }]);
    await noHrButDecide(page, 'Tendai');
    await main(page).getByRole('tab', { name: 'Interviews' }).click();
    await expect(headerDecide(page)).toBeVisible();
    await noHrButDecide(page, 'Tendai Interviews tab');
  });

  test('AC-8 Kagiso at Offer, Dineo hired, Pule with no flags: controls follow the flags and nothing HR-only appears (no Make an offer, no Offer tab, no Open in Onboarding)', async ({ page, signIn, mgr }) => {
    noBackendOnly();
    seedWorld(mgr!);
    await land({ page, signIn }, MGR.a);
    await openRec(page, CAND.kagiso);
    await expect(has(page, 'Move')).toBeVisible();
    await noHrControls(page, 'Kagiso at Offer');
    await openRec(page, CAND.dineo);
    await expect(main(page).getByText('Hired', { exact: false }).first()).toBeVisible();
    await noHrControls(page, 'Dineo hired');
    await expect(main(page).locator('a[href^="/hr"], a[href*="onboarding"]'), 'no link into HR or Onboarding').toHaveCount(0);
    await openRec(page, CAND.pule);
    await expect(has(page, 'Move')).toHaveCount(0);
    await expect(has(page, 'Not hired')).toHaveCount(0);
    await noHrControls(page, 'Pule');
    await main(page).getByRole('tab', { name: 'Interviews' }).click();
    await expect(main(page).getByText('No interviews yet.', { exact: true }), 'Pule has no interview: the HR page would offer Schedule here').toBeVisible();
    await noHrControls(page, 'Pule Interviews tab');
  });

  test('AC-8 The record\'s breadcrumbs and links stay under /hire/mine: the first crumb goes to /hire/mine and nothing on the page links to /hire/candidates or /hr', async ({ page, signIn, mgr }) => {
    noBackendOnly();
    seedWorld(mgr!);
    await land({ page, signIn }, MGR.a);
    await openRec(page, CAND.tendai);
    const crumbs = await main(page).locator('nav[aria-label="Breadcrumb"], nav.pp-breadcrumbs').first().locator('li').evaluateAll((lis) => lis.map((li) => li.querySelector('a')?.getAttribute('href') ?? null));
    expect(crumbs[0], 'the way back goes to the manager\'s page').toBe('/hire/mine');
    const hrefs = await page.locator('main a[href]').evaluateAll((as) => as.map((a) => a.getAttribute('href') ?? ''));
    expect(hrefs.filter((h) => /^\/hire\/candidates|^\/hr(\/|$)|^\/hire\/pipeline|^\/hire\/roles/.test(h)), 'no HR address').toEqual([]);
  });

  test('AC-8 Not found: another manager\'s candidate (no panel seat), company B\'s candidate and an unknown id show the not-found state and never echo the id', async ({ page, signIn, mgr }) => {
    noBackendOnly();
    seedWorld(mgr!);
    await land({ page, signIn }, MGR.a);
    for (const id of [CAND.karabo, CAND.mandla, CAND.hlengiwe, 'cand-does-not-exist']) {
      await openRec(page, id);
      await expect(main(page).getByText(MW.notFound, { exact: true }), `${id} is not found`).toBeVisible();
      expect(await page.evaluate(() => document.body.innerText), 'the id is not echoed').not.toContain(id);
      expect(await page.title(), 'nor in the title').not.toContain(id);
      await noHrControls(page, `not found ${id}`);
    }
  });

  test('AC-8 Panel seat only (Vusi, whose hiring manager is Farai): the panel view the server sends, own interview and own vote, no Move, Not hired, Reopen, Decide, Schedule, Make an offer or Offer tab; never on My candidates or Decisions', async ({ page, signIn, mgr }) => {
    noBackendOnly();
    seedWorld(mgr!);
    await land({ page, signIn }, MGR.a);
    await openRec(page, CAND.vusi);
    await expect(main(page).locator('.pp-person-header')).toContainText('Vusi Naidoo');
    for (const n of ['Move', 'Not hired', 'Reopen', 'Decide']) await expect(has(page, n), `no ${n}`).toHaveCount(0);
    await noHrControls(page, 'Vusi panel view');
    await main(page).getByRole('tab', { name: 'Interviews' }).click();
    await expect(main(page).getByRole('tabpanel'), 'own interview shown').toContainText('Technical');
    await expect(main(page).getByRole('tabpanel'), 'the other interview of the panel (Final) is not shown').not.toContainText('Final');
    await page.goto('/hire/mine?tab=candidates');
    await expect.poll(async () => (await readList(page)).length).toBe(10);
    expect(names(await readList(page))).not.toContain('Vusi Naidoo');
  });
});

test.describe('NH-301 step B · AC-9 Company B', () => {
  test('AC-9 A company B manager sees only company B on every tab and on the record; company A\'s ids are not found; no company A name, role or number is on the page or in a request', async ({ page, signIn, modules, mgr }) => {
    noBackendOnly();
    seedWorld(mgr!);
    modules!.answers.B = ['onboarding', 'recruitment'];
    await land({ page, signIn }, MGR.b);
    const seen: string[] = [];
    for (const label of ['My tasks', 'My candidates', 'Decisions']) { await openTab(page, label); seen.push(await mainText(page)); }
    expect((await readList(page)).length, 'the Decisions tab is not a table').toBe(0);
    await openTab(page, 'My candidates');
    expect(names(await readList(page))).toEqual(['Hlengiwe Sibiya', 'Mandla Cele']);
    await openTab(page, 'Decisions');
    expect((await readRows(page)).map((x) => x.title)).toEqual(['Mandla Cele']);
    await openTab(page, 'My tasks');
    expect((await readRows(page)).map((x) => x.title)).toEqual(['Interview feedback: Hlengiwe Sibiya']);
    await openRec(page, CAND.mandla);
    await expect(main(page).locator('.pp-person-header')).toContainText('Mandla Cele');
    seen.push(await mainText(page));
    await openRec(page, CAND.bongani);
    await expect(main(page).getByText(MW.notFound, { exact: true })).toBeVisible();
    seen.push(await mainText(page));
    const body = seen.join('\n');
    for (const n of A_NAMES) expect(body, `company A's ${n} is not on the page`).not.toContain(n);
    for (const w of ['Fleet controller', 'Warehouse supervisor', 'Finance analyst', 'Sipho', 'Farai']) expect(body, w).not.toContain(w);
    const wire = mgr!.requests.map((c) => `${c.path}?${JSON.stringify(c.query)}`).join('\n');
    for (const id of [CAND.bongani, CAND.tendai, CAND.pule, CAND.karabo, CAND.vusi]) if (id !== CAND.bongani) expect(wire, `no company A id (${id}) in a request`).not.toContain(id);
  });
  test('AC-9 Company A\'s manager signs out from the menu and company B\'s manager signs in on the same page with no reload: nothing of company A is left on any tab or on B\'s record, and every request after that is B\'s', async ({ page, signIn, modules, mgr }) => {
    noBackendOnly();
    seedWorld(mgr!);
    modules!.answers.B = ['onboarding', 'recruitment'];
    await land({ page, signIn }, MGR.a);
    for (const label of ['My tasks', 'My candidates', 'Decisions']) await openTab(page, label);
    await openRec(page, CAND.tendai);
    await expect(main(page).locator('.pp-person-header')).toContainText('Tendai Ncube');
    await page.goto('/hire/mine');
    await expect(main(page).getByRole('heading', { level: 1 })).toHaveText(MW.title);
    // No reload from here on: the app keeps its memory between the two sign-ins.
    if (await page.getByRole('button', { name: 'Open menu' }).isVisible()) await page.keyboard.press('Escape');
    await avatarButton(page).click();
    await page.getByRole('menuitem', { name: 'Sign out' }).click();
    await expect(page, 'signed out from the menu').toHaveURL(ON_SIGN_IN);
    const mark = mgr!.calls.length;
    await signIn.signInAs(MGR.b);
    await expect(page).toHaveURL(HIRE_MINE);
    await expect(main(page).getByRole('heading', { level: 1 })).toHaveText(MW.title);
    await quiet(page);
    const seen: string[] = [];
    expect((await readTabs(page)).map((t) => t.count), 'the numbers are company B\'s').toEqual([1, 2, 1]);
    for (const label of ['My tasks', 'My candidates', 'Decisions']) { await openTab(page, label); seen.push(await mainText(page)); }
    await openTab(page, 'My candidates');
    expect(names(await readList(page))).toEqual(['Hlengiwe Sibiya', 'Mandla Cele']);
    await page.getByRole('link', { name: 'Open Mandla Cele' }).click();
    await expect(main(page).locator('.pp-person-header')).toContainText('Mandla Cele');
    seen.push(await mainText(page));
    const body = seen.join('\n');
    for (const n of A_NAMES) expect(body, `company A's ${n} is not on the page`).not.toContain(n);
    for (const w of ['Fleet controller', 'Warehouse supervisor', 'Finance analyst', 'Sipho', 'Farai']) expect(body, w).not.toContain(w);
    const after = mgr!.calls.slice(mark).filter((c) => c.method !== 'OPTIONS');
    expect(after.length, 'the page asked for its lists again').toBeGreaterThan(0);
    expect(after.map((c) => c.email), 'every request after the second sign-in carries company B\'s manager').toEqual(after.map(() => MGR.b.email));
  });
});

test.describe('NH-301 step B · AC-10 Return addresses', () => {
  test('AC-10 Back from the record returns to the tab it came from (My candidates, Decisions), and back from the feedback page returns to My tasks', async ({ page, signIn, mgr }) => {
    noBackendOnly();
    seedWorld(mgr!);
    await land({ page, signIn }, MGR.a);
    await openTab(page, 'Decisions');
    await main(page).getByRole('link', { name: 'Tendai Ncube' }).click();
    await expect(page).toHaveURL(/\/hire\/mine\/candidates\/cand-m-tendai/);
    await page.goBack();
    await expect(tab(page, 'Decisions')).toHaveAttribute('aria-selected', 'true');
    await openTab(page, 'My candidates');
    await page.getByRole('link', { name: 'Open Pule Maseko' }).click();
    await expect(page).toHaveURL(/\/hire\/mine\/candidates\/cand-m-pule/);
    await page.goBack();
    await expect(tab(page, 'My candidates')).toHaveAttribute('aria-selected', 'true');
    await openTab(page, 'My tasks');
    await main(page).getByRole('link', { name: MW.capture }).first().click();
    await expect(page).toHaveURL(/\/hire\/feedback\/iv-tendai-9/);
    await page.goBack();
    await expect(page).toHaveURL(HIRE_MINE);
    await expect(tab(page, 'My tasks')).toHaveAttribute('aria-selected', 'true');
  });
});

test.describe('NH-301 step B · AC-11 Phone', () => {
  test('AC-11 At 390 wide the menu button opens the sidebar, every heading, tab and button is visible and clear of the top bar, and nothing scrolls sideways (all three tabs and a record)', async ({ page, signIn, mgr }) => {
    noBackendOnly();
    test.skip(!isPhone(), 'Phone width only (rule B11).');
    seedWorld(mgr!);
    await land({ page, signIn }, MGR.a);
    const bar = (await page.locator('pp-top-navigation').boundingBox())!;
    const sideways = async (): Promise<number> => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    for (const label of ['My tasks', 'My candidates', 'Decisions']) {
      await openTab(page, label);
      await expect(main(page).getByRole('heading', { level: 1 })).toBeVisible();
      const h = (await main(page).getByRole('heading', { level: 1 }).boundingBox())!;
      expect(h.y, `${label}: the heading is not under the top bar`).toBeGreaterThanOrEqual(bar.y + bar.height - 1);
      for (const t of ['My tasks', 'My candidates', 'Decisions']) await expect(tab(page, t), `${label}: tab ${t} visible`).toBeVisible();
      expect(await sideways(), `${label}: no sideways scroll`).toBeLessThanOrEqual(0);
    }
    await openTab(page, 'My tasks');
    for (const b of await main(page).getByRole('link', { name: MW.capture }).all()) await expect(b).toBeVisible();
    await openNav(page);
    await expect(navItems(page).filter({ hasText: new RegExp(`^${MW.entry}$`) })).toBeVisible();
    await page.keyboard.press('Escape');
    await openRec(page, CAND.tendai);
    for (const n of ['Not hired', 'Move']) await expect(has(page, n)).toBeVisible();
    expect(await sideways(), 'the record: no sideways scroll').toBeLessThanOrEqual(0);
  });
});

// ---------------------------------------------------------------- the kit
async function classesOfMain(page: Page): Promise<string[]> {
  return main(page).evaluate((m) => {
    const set = new Set<string>();
    for (const el of [m, ...m.querySelectorAll('*')]) for (const c of el.classList) if (c.startsWith('pp-')) set.add(c);
    return [...set].sort();
  });
}
test.describe('NH-301 step B · AC-12 The kit', () => {
  test('AC-12 My tasks and Decisions use the pp-* parts of the kit screens (nothing more, nothing less) and the kit\'s fixed words', async ({ page, signIn, mgr }) => {
    noBackendOnly();
    seedWorld(mgr!);
    const phone = isPhone();
    await land({ page, signIn }, MGR.a);
    const tasks = KIT.screens[phone ? 'My tasks on a phone' : 'My tasks'];
    const decisions = KIT.screens[phone ? 'Decisions (phone)' : 'Decisions'];
    const got = await classesOfMain(page);
    expect(got.filter((c) => !tasks.main.includes(c) && !/^pp-deadline|^pp-lozenge--/.test(c)), 'My tasks: parts the kit does not draw (the due words come from ppDeadline, rule B7)').toEqual([]);
    expect(tasks.main.filter((c) => !got.includes(c) && c !== 'pp-lozenge--warning'), 'My tasks: kit parts missing').toEqual([]);
    const words = await main(page).evaluate((m) => { const w = document.createTreeWalker(m, NodeFilter.SHOW_TEXT); const out: string[] = []; for (let n = w.nextNode(); n; n = w.nextNode()) { const t = (n.textContent ?? '').replace(/[\s  ]+/g, ' ').trim(); if (t) out.push(t); } return out; });
    for (const fixed of ['My hiring dashboard', 'My tasks', 'My candidates', 'Decisions', 'Capture feedback']) expect(words, `My tasks word "${fixed}"`).toContain(fixed);
    expect(words.filter((x) => /^Interview feedback: /.test(x)).length).toBe(4);
    await openTab(page, 'Decisions');
    const gotD = await classesOfMain(page);
    expect(gotD.filter((c) => !decisions.main.includes(c)), 'Decisions: parts the kit does not draw').toEqual([]);
    expect(decisions.main.filter((c) => !gotD.includes(c)), 'Decisions: kit parts missing').toEqual([]);
  });
});

// ---------------------------------------------------------------- the one dev test
test.describe('NH-301 step B · AC-13 @pepla-dev', () => {
  test('AC-13 @pepla-dev The dev hiring manager signs in, lands on /hire/mine, sees exactly its one seeded candidate, opens it without Schedule, Make an offer, Decide or an Offer tab, and the other manager\'s candidate is not found', async ({ page, signIn }) => {
    test.skip(!ON_DEV, 'Runs on pepla-dev only: it proves a real sign-in of a new kind of account.');
    const email = process.env['E2E_MANAGER_EMAIL'], password = process.env['E2E_MANAGER_PASSWORD'];
    expect(email && password, 'the manager test login is set (E2E_MANAGER_EMAIL and _PASSWORD)').toBeTruthy();
    await signIn.open();
    await signIn.signInAs({ email: email!, password: password! });
    await expect(page).toHaveURL(HIRE_MINE, { timeout: 30_000 });
    await expect(main(page).getByRole('heading', { level: 1 })).toHaveText(MW.title);
    await openTab(page, 'My candidates');
    await expect.poll(async () => (await readList(page)).length, { timeout: 30_000 }).toBe(1);
    const only = (await readList(page))[0]!;
    expect(only.name).toBe('Thabo Seed-One');
    expect(only.href).toBe('/hire/mine/candidates/CAND-SEEDDEV00000000000000001');
    await page.getByRole('link', { name: 'Open Thabo Seed-One' }).click();
    await expect(main(page).locator('.pp-person-header')).toContainText('Thabo Seed-One', { timeout: 30_000 });
    await noHrControls(page, 'the dev record');
    await page.goto('/hire/mine/candidates/CAND-SEEDREC030000000000001');
    await expect(main(page).getByText(MW.notFound, { exact: true })).toBeVisible({ timeout: 30_000 });
  });
});
