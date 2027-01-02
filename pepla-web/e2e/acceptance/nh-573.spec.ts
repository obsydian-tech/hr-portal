import { execFileSync } from 'node:child_process';
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { Page } from '@playwright/test';
import { ON_DEV, expect } from './support/fixtures';
import { ChatFake } from './support/chat-01/chat-fake';
import { ChatsFake } from './support/chat-14/chats-fake';
import { LONG_NAME, NAMES } from './support/nh-388/company-fake';
import { SHADES, TEAL, VIOLET, YELLOW, rgb } from './support/nh-392/shades';
import { LOGO_HOST, PICTURE, hexId, logoOf } from './support/nh-393-page/logo-fake';
import { W as PAUSED_WORDS } from './support/nh-395-page/world';
import { addPerson, hop, signOutInApp, signedOut, test as base, type World } from './support/nh-459/world';
import { expectLooks, item, ticked } from './support/nh-502/choice';
import { BACK, KEPT, Switch, TRY, WHO, account, accountMenu, bar, expectBar, kept, look, main, mark, marks, menuShape, menuWords, moreButton, notLoadedAgain, onNewBar, open, openAccount, pageReady, read, readMore, settled, signIn, type Link } from './support/nh-573/bar';
import { frame, shape } from './support/nh-573/shape';

/**
 * NH-573 (NAV-02+04): the first preview of the top bar, on the HR pages, behind a switch that is off for customers.
 * Spec: onboarding-cards/specs/NH-571.md; checks C-1, C-2, C-3 (on screen), C-4, C-7 and C-10 for the HR frame. The table's own rules are in nh-573-table.spec.ts.
 * Choices where the spec is silent: cards/nh-573.md. No number is judged here (NAV-06a), and no phone layout (NAV-01b): on a phone only which bar stands there.
 */
const REPO = resolve(__dirname, '..', '..', '..');
const test = base.extend<{ sw: Switch; chat: ChatFake }>({
  sw: [async ({ context, baseURL }, use) => {
    const sw = new Switch(new URL(baseURL!).origin);
    if (!ON_DEV) await sw.install(context);
    await use(sw);
  }, { auto: true }],
  chat: [async ({ context, baseURL }, use) => {
    const chat = new ChatFake(new URL(baseURL!).origin);
    if (!ON_DEV) await chat.install(context);
    await use(chat);
  }, { auto: true }],
});
test.beforeEach(async ({ w }) => {
  test.skip(ON_DEV, 'The switch is tried here by changing the served setting.');
  w.modules.answers.A = ['help_desk', 'onboarding', 'recruitment'];
});
const computer = (why = 'the phone rows of the new bar are NAV-01b'): void => test.skip(test.info().project.name !== 'desktop-1280', `On a computer only: ${why}.`);
const found = (sw: Switch): void => expect(sw.found, 'the setting newTopBar is false in the scripts the app is served with (T-573.2)').toBeGreaterThan(0);
const panel = (page: Page) => page.getByRole('dialog', { name: 'Ask Batsi', exact: true });
const askButton = (page: Page) => bar(page).getByRole('button', { name: /^Ask Batsi/ });

// ================================================================ C-1 the switch
test('C-1 The setting is off as committed and on for pepla-dev, and both files hold the same settings (once)', () => {
  computer('it reads two files');
  const dir = mkdtempSync(join(tmpdir(), 'nh573-env-'));
  try {
    for (const d of ['bin', 'hr-portal/src/environments', 'pepla-web/src/environments', 'scripts/ci']) mkdirSync(join(dir, d), { recursive: true });
    cpSync(join(REPO, 'scripts', 'ci', 'dev-frontend-env.sh'), join(dir, 'scripts', 'ci', 'dev-frontend-env.sh'));
    writeFileSync(join(dir, 'bin', 'aws'), '#!/bin/sh\ncase "$*" in *get-caller-identity*) echo 424556617428;; *get-apis*) echo https://made-up.example.invalid;; *) echo made-up;; esac\n');
    chmodSync(join(dir, 'bin', 'aws'), 0o755);
    execFileSync('bash', ['scripts/ci/dev-frontend-env.sh'], { cwd: dir, env: { PATH: `${join(dir, 'bin')}:${process.env['PATH']}` }, stdio: 'pipe' });
    const committed = settingsOf(join(REPO, 'pepla-web'));
    const dev = settingsOf(join(dir, 'pepla-web'));
    expect([committed['newTopBar'], dev['newTopBar']], 'newTopBar: committed, pepla-dev').toEqual([false, true]);
    expect(Object.keys(dev).sort(), 'the same settings in both').toEqual(Object.keys(committed).sort());
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
function settingsOf(app: string): Record<string, unknown> {
  const ts = readFileSync(join(app, 'src', 'environments', 'environment.ts'), 'utf8');
  const body = /export const environment\s*(?::[^=]+)?=\s*(\{[\s\S]*\})\s*(?:as const)?\s*;?\s*$/.exec(ts.trim())?.[1];
  expect(body, 'environment.ts holds one settings object').toBeTruthy();
  return new Function(`return (${body});`)() as Record<string, unknown>;
}

test('C-1 Off: the address, a saved choice and a fresh visit all give the old bar, and the account menu has no line about the look', async ({ w, sw }) => {
  sw.on = false;
  const { page } = w;
  await signIn(w, WHO.hr);
  found(sw);
  await expectBar(page, 'old', 'a fresh visit');
  await open(page, '/hr?nav=top');
  await expectBar(page, 'old', 'with ?nav=top');
  await page.evaluate((k) => sessionStorage.setItem(k, 'top'), KEPT);
  await open(page, '/hr/people');
  await expectBar(page, 'old', 'with a saved choice');
  await openAccount(page);
  const words = await menuWords(page);
  expect(words, 'the menu is there').toContain('Sign out');
  expect(words.filter((t) => /\blook\b/i.test(t)), 'nothing about a new or an old look').toEqual([]);
});

test('C-1 On: old until asked; ?nav=top stays through moves, other areas and a reload; another value changes nothing; ?nav=old goes back; a new tab starts old', async ({ w, sw }) => {
  const { page } = w;
  const both = { ...WHO.hr, groups: ['hr_staff', 'admin'], label: 'HR and Administrator' };
  await signIn(w, both);
  found(sw);
  await expectBar(page, 'old', 'nothing chosen');
  await open(page, '/hr?nav=top');
  await expectBar(page, 'new', 'with ?nav=top');
  await hop(page, '/hr/people');
  await expect(page.locator('main h1:not([data-before])').first()).toBeVisible();
  await expectBar(page, 'new', 'on the next page');
  await hop(page, '/admin/ask-batsi');
  await expect(page.locator('main h1:not([data-before])').first(), 'an Administrator page opens').toBeVisible();
  await hop(page, '/hr');
  await expect(page.locator('main h1:not([data-before])').first()).toBeVisible();
  await expectBar(page, 'new', 'back from an Administrator page');
  await open(page, '/hr/people');
  await expectBar(page, 'new', 'after a fresh load of the tab');
  for (const other of ['sideways', '', 'TOP', 'true']) {
    await open(page, `/hr?nav=${other}`);
    await expectBar(page, 'new', `?nav=${other} changes nothing`);
  }
  await open(page, '/hr?nav=old');
  await expectBar(page, 'old', 'with ?nav=old');
  await open(page, '/hr?nav=sideways');
  await expectBar(page, 'old', '?nav=sideways changes nothing here either');
  await open(page, '/hr/people?nav=top');
  await expectBar(page, 'new', 'chosen again');
  const tab = await page.context().newPage();
  await open(tab, '/hr');
  await expectBar(tab, 'old', 'a new tab');
  await tab.close();
});

test('C-1 On: ?nav=top on an address opened signed out is kept through sign-in; a page of the public site never reads it', async ({ w, sw }) => {
  const { page } = w;
  await signIn(w, WHO.hr);
  await signedOut(w);
  await page.goto('/?nav=top');
  await expect(page.locator('h1').first()).toBeVisible();
  await settled(page);
  found(sw);
  expect(await kept(page), 'the public site keeps nothing').toBeNull();
  await w.signIn.open();
  await w.signIn.signInAs(WHO.hr);
  await expect(page).toHaveURL('/hr');
  await expectBar(page, 'old', 'signed in after a visit to the public site');
  await signedOut(w);
  await page.goto('/hr/people?nav=top');
  await expect(page, 'sent to sign in').toHaveURL(/sign-in/);
  await w.signIn.signInAs(WHO.hr);
  await expect(page, 'signed in').not.toHaveURL(/sign-in/);
  await pageReady(page);
  await expectBar(page, 'new', 'after signing in');
});

test('C-1 On, with the browser keeping nothing: the choice lasts until the page is loaded again, and nothing breaks', async ({ w, sw }) => {
  const { page } = w;
  await page.addInitScript((key) => {
    const no = (k: string) => { if (k === key) throw new DOMException('blocked', 'SecurityError'); };
    for (const m of ['getItem', 'setItem', 'removeItem'] as const) {
      const real = Storage.prototype[m] as (...a: string[]) => unknown;
      (Storage.prototype as unknown as Record<string, unknown>)[m] = function (this: Storage, ...a: string[]) { no(a[0]!); return real.apply(this, a); };
    }
  }, KEPT);
  await signIn(w, WHO.hr);
  found(sw);
  await open(page, '/hr?nav=top');
  await expectBar(page, 'new', 'chosen');
  await hop(page, '/hr/people');
  await expect(page.locator('main h1:not([data-before])').first()).toBeVisible();
  await expectBar(page, 'new', 'on the next page');
  await open(page, '/hr');
  await expectBar(page, 'old', 'after a fresh load');
});

test('C-1 On: the account menu changes the look and back, just above Sign out, without loading the page again, and the account button has the focus', async ({ w, sw }) => {
  computer();
  const { page } = w;
  await signIn(w, WHO.hr);
  found(sw);
  await mark(page);
  for (const [press, now] of [[TRY, 'new'], [BACK, 'old'], [TRY, 'new']] as const) {
    await openAccount(page);
    const words = await menuWords(page);
    expect(words.slice(words.indexOf('Sign out') - 1), 'the line stands just above Sign out').toEqual([press, 'Sign out']);
    expect(words, 'one of the two lines').not.toContain(press === TRY ? BACK : TRY);
    await look(page, press).click();
    await expectBar(page, now, `after "${press}"`);
    await expect(accountMenu(page), 'the menu closed').toHaveCount(0);
    await expect(account(page), 'the account button has the focus').toBeFocused();
  }
  await notLoadedAgain(page, 'changing the look');
  await open(page, '/hr/people');
  await expectBar(page, 'new', 'the choice is kept');
});

for (const p of [WHO.hr, WHO.employee, WHO.manager, WHO.admin]) {
  test(`C-1 On: the line is in the menu exactly where the new bar can be had: ${p.label}`, async ({ w, sw }) => {
    computer();
    const { page } = w;
    await signIn(w, p);
    found(sw);
    await settled(page);
    await openAccount(page);
    if (await look(page, TRY).count()) {
      await look(page, TRY).click();
      await expectBar(page, 'new', 'the line does what it says');
    } else {
      expect(p, 'HR has the line').not.toBe(WHO.hr);
      await open(page, `${new URL(page.url()).pathname}?nav=top`);
      await expectBar(page, 'old', 'no line, so the old bar whatever the choice is');
      await openAccount(page);
      expect((await menuWords(page)).filter((t) => /\blook\b/i.test(t))).toEqual([]);
    }
  });
}

// ================================================================ C-2 the old bar is as it was
for (const p of [WHO.hr, WHO.employee, WHO.manager, WHO.admin]) {
  test(`C-2 With the old bar the frame is the same with the switch on as with it off: ${p.label}`, async ({ w, sw }) => {
    const { page } = w;
    sw.on = false;
    await signIn(w, p);
    found(sw);
    const first = new URL(page.url()).pathname;
    const paths = p === WHO.hr ? [first, '/hr/ask-batsi'] : [first];
    for (const path of paths) for (const paused of [false, true]) {
      w.company.answers.A = { ...w.company.answers.A, paused };
      const say = `${path}${paused ? ', paused' : ''}`;
      sw.on = false;
      await open(page, path);
      await settled(page);
      const off = await shape(page);
      expect(off.length, `${say}: the frame was read`).toBeGreaterThan(10);
      sw.on = true;
      await open(page, path);
      await settled(page);
      expect(await shape(page), say).toEqual(off);
    }
  });
}

// ================================================================ C-3 and C-10 on screen
/** Words that are in today's bar for somebody. A page added later brings a word that is not here, and is left alone. */
const HIRE = [['Roles', '/hire/roles'], ['Pipeline', '/hire/pipeline'], ['Candidates', '/hire/candidates'], ['Offers', '/hire/offers']] as const;
const WORDS = ['Today', 'Documents', 'People', 'Hire', 'Offers', 'My candidates', 'Help desk', 'My start page', 'My onboarding', 'My details', 'Change requests', 'Roles', 'Pipeline', 'Candidates', 'Questions', 'Company answers', 'Ask HR', 'My questions'];
const pairs = (ls: Link[]): Array<[string, string]> => ls.filter((l) => WORDS.includes(l.word)).map((l) => [l.word, l.to]);
const COMMON: Array<[string, string]> = [['Today', '/hr'], ['Documents', '/hr/documents'], ['People', '/hr/people']];
const DESK: [string, string] = ['Help desk', '/help-desk/questions'];
const ROWS = [
  { p: WHO.hr, at: '/hr', words: [...COMMON, DESK] },
  { p: WHO.recruiter, at: '/hr', words: [...COMMON, ['Hire', '/hire/roles'], DESK] },
  { p: WHO.recruiterAdmin, at: '/hr', words: [...COMMON, ['Hire', '/hire/roles'], DESK], settings: true },
  { p: WHO.hrApprover, at: '/hr', words: [...COMMON, ['Offers', '/hire/offers'], DESK] },
  { p: WHO.hrManager, at: '/hr', words: [...COMMON, ['My candidates', '/hire/mine'], DESK] },
  { p: WHO.recruiterEmployee, at: '/hr', words: [...COMMON, ['Hire', '/hire/roles'], DESK, ['My start page', '/start']], more: [['My onboarding', '/start/onboarding'], ['My details', '/me']] },
  { p: WHO.employeeApprover, at: '/hire/offers', words: [['Today', '/start'], ['My onboarding', '/start/onboarding'], ['My details', '/me'], ['Offers', '/hire/offers'], ['Help desk', '/ask-hr']] },
] as Array<{ p: (typeof WHO)[keyof typeof WHO]; at: string; words: Array<[string, string]>; more?: Array<[string, string]>; settings?: true }>;
for (const r of ROWS) {
  test(`C-3 The words on screen, where they lead, More and Settings: ${r.p.label}`, async ({ w }) => {
    const { page } = w;
    await onNewBar(w, r.p, r.at);
    const now = await read(page);
    // nh-573.2 (NH-574): on a phone nothing goes into More: the places of More follow the words in the row.
    const phone = test.info().project.name !== 'desktop-1280';
    expect(pairs(now.words), 'the words in the row').toEqual(phone ? [...r.words, ...(r.more ?? [])] : r.words);
    expect(now.more, 'More is there').toBe(phone ? false : !!r.more);
    expect(!!now.settings, 'Settings is there').toBe(!!r.settings);
    if (r.settings) expect(now.settings!.to, 'Settings opens the first settings page (NAV-07a: its own)').toMatch(/^\/admin\/(set-up|settings)$/);
    const docs = now.words.find((l) => l.word === 'Documents');
    if (docs) expect(docs.name, 'the whole name is spoken').toMatch(/^Documents to check( \d+ waiting)?$/);
    if (r.more && test.info().project.name === 'desktop-1280') {
      expect(pairs(await readMore(page)), 'the places in More').toEqual(r.more);
      await page.keyboard.press('Escape');
      await expect(moreButton(page), 'Escape closes More').toHaveAttribute('aria-expanded', 'false');
      await expect(moreButton(page), 'and the focus is on More again').toBeFocused();
      await moreButton(page).click();
      await expect(moreButton(page)).toHaveAttribute('aria-expanded', 'true');
      await page.locator('main h1').first().click();
      await expect(moreButton(page), 'a click outside closes it too').toHaveAttribute('aria-expanded', 'false');
    }
  });
}

test('C-10 A Recruiter opens Hire and reaches Roles, Pipeline, Candidates and Offers from the line under it; the open one is marked', async ({ w }) => {
  computer();
  const { page } = w;
  await onNewBar(w, WHO.recruiter);
  await mark(page);
  await main(page).getByRole('link', { name: 'Hire', exact: true }).click();
  await expect(page).toHaveURL('/hire/roles');
  const band = bar(page).getByRole('navigation', { name: 'Hire', exact: true });
  for (const [word, to] of [...HIRE.slice(1), HIRE[0]!]) {
    await band.getByRole('link', { name: word, exact: false }).first().click();
    await expect(page, `${word} opens`).toHaveURL(to);
    await pageReady(page);
    await expectBar(page, 'new', to);
    await expect.poll(() => marks(page), { message: `marked at ${to}` }).toEqual(['Hire (true)', `${word} (page)`]);
    expect(pairs((await read(page)).band.links), 'every place of the group').toEqual(HIRE.map((h) => [...h]));
  }
  await notLoadedAgain(page, 'the words and the line under them');
});

test('C-3 What is marked and what the line under the words says, page by page, in the HR frame', async ({ w }) => {
  const { page } = w;
  await onNewBar(w, WHO.recruiterAdmin, '/hr/people');
  for (const [at, marked, name, text] of [
    ['/hr', ['Today (page)'], null, 'Today'],
    ['/hr/documents', ['Documents (page)'], null, 'Documents to check'],
    ['/hr/people?x=1', ['People (page)'], null, 'People'],
    ['/hire/waiting', ['Hire (true)'], 'Hire', null],
    ['/help-desk/answers', ['Help desk (true)', 'Company answers (page)'], 'Help desk', null],
    ['/hr/ask-batsi', [], null, 'Ask Batsi'],
  ] as Array<[string, string[], string | null, string | null]>) {
    await hop(page, at);
    await expect(page, at).toHaveURL(at);
    await expect.poll(() => marks(page), { message: `marked at ${at}` }).toEqual(marked);
    const { band } = await read(page);
    expect(band.name, `${at}: the line under the words is a navigation only when it holds links`).toBe(name);
    // nh-573.2 (NH-574): on a phone the Ask Batsi page has its Chats button at the end of the band.
    const phone = test.info().project.name !== 'desktop-1280';
    if (text) expect(band.text, `${at}: its words`).toBe(phone && at === '/hr/ask-batsi' ? 'Ask Batsi Chats' : text);
    await expect(bar(page).getByRole('heading'), 'no heading in the bar').toHaveCount(0);
  }
});

test('C-3 Settings opens the first settings page', async ({ w }) => {
  computer();
  const { page } = w;
  await onNewBar(w, WHO.recruiterAdmin);
  await main(page).getByRole('link', { name: 'Settings', exact: true }).click();
  await expect(page).toHaveURL(/\/admin\/(set-up|settings)$/);
  await pageReady(page);
});

test('C-3 The next person in the same tab, without a page load, gets only their own places', async ({ w }) => {
  computer();
  const { page } = w;
  const first = { ...WHO.recruiterEmployee, groups: [...WHO.recruiterEmployee.groups, 'admin'], label: 'Recruiter, employee and Administrator' };
  await onNewBar(w, first, '/hire/pipeline');
  const had = await read(page);
  expect([had.more, !!had.settings, had.band.name, had.words.some((l) => l.word === 'Hire')], 'the first person has More, Settings and Hire, and Hire is open').toEqual([true, true, 'Hire', true]);
  await mark(page);
  await signOutInApp(page);
  await addPerson(w, WHO.hr);
  await w.signIn.signInAs(WHO.hr);
  await expect(page, 'the next person lands on their first page').toHaveURL(WHO.hr.lands);
  await pageReady(page);
  await settled(page);
  await notLoadedAgain(page, 'signing out and in');
  await expectBar(page, 'new', 'the tab keeps the new bar');
  await expect(account(page), 'it is the next person').toHaveAccessibleName('Your account, Nandi Buthelezi');
  const now = await read(page);
  expect(pairs(now.words), 'only their own words').toEqual([...COMMON, DESK]);
  expect([now.more, !!now.settings], 'no More and no Settings').toEqual([false, false]);
  expect([now.band.name, now.band.text], 'the line under the words is theirs').toEqual([null, 'Today']);
  await main(page).getByRole('link', { name: 'Help desk', exact: true }).click();
  await expect(page).toHaveURL('/help-desk/questions');
  await expect.poll(async () => pairs((await read(page)).band.links), { message: 'and so is the group: no Ask HR or My questions of the first person' }).toEqual([['Questions', '/help-desk/questions'], ['Company answers', '/help-desk/answers']]);
});

test('C-3 The words come once the company\'s modules are known: without Recruitment there is no Hire', async ({ w }) => {
  const { page } = w;
  w.modules.answers.A = ['onboarding'];
  await onNewBar(w, WHO.recruiter);
  expect(pairs((await read(page)).words)).toEqual(COMMON);
});

// ================================================================ C-4 how the bar is built
test('C-4 One bar with both rows, one way to skip it, one "Main"; the words seen are in the names spoken; no pictures in the words', async ({ w }) => {
  const { page } = w;
  await onNewBar(w, WHO.recruiterAdmin, '/hire/pipeline');
  const b = await frame(page);
  expect(b.tag, 'the tag that older tests measure (D-571.2)').toBe('pp-top-navigation');
  expect(b.classes, 'its class').toContain('pp-top-bar');
  expect(b.classes.filter((c) => c.startsWith(b.tag)), 'none of the classes of the part with the same tag').toEqual([]);
  expect(b.rows, 'the two rows, directly in the bar').toEqual(['pp-top-bar__row', 'pp-top-bar__band']);
  expect(b.inFrame, 'the bar stands directly in the frame, not in the page').toBe(true);
  await expect(page.getByRole('navigation', { name: 'Main', exact: true, includeHidden: true }), 'one Main').toHaveCount(1);
  await expect(page.locator('a[href$="#main"]'), 'one link that skips to the page').toHaveCount(1);
  await expect(page.locator('[aria-current="page"]'), 'one open place').toHaveCount(1);
  const r = await read(page);
  for (const l of [...r.words, ...r.band.links, r.settings!]) expect(l.name, `"${l.word}" is in its spoken name`).toContain(l.word);
  await expect(main(page).getByRole('link').locator('svg, img'), 'no pictures in the words').toHaveCount(0);
  const names = await bar(page).getByRole('button').evaluateAll((bs) => bs.map((x) => x.getAttribute('aria-label') ?? (x as HTMLElement).innerText.trim()));
  expect(names.filter((n) => !/^(Ask Batsi|Your account|More)/.test(n)), 'no other button: no bell, no list of modules (D-571.13)').toEqual([]);
  expect(names.length, 'Ask Batsi and the account').toBeGreaterThanOrEqual(2);
});

/** Every role HR can hold, a long company name and a long family name: more than fits in one line until the words are measured (NAV-01b), so only "nothing over anything else" is asked of it. */
const everything = { ...WHO.recruiterEmployee, label: 'every role at once, with long names', groups: [...WHO.recruiterEmployee.groups, 'admin', 'manager', 'perm-approve-offers'], familyName: 'Radebe-Ntshangase' };
for (const p of [WHO.recruiterAdmin, WHO.recruiterEmployee, everything]) test(`C-4 On a computer the bar fits, nothing is over anything else or cut, and it stays at the top: ${p.label}`, async ({ w }) => {
  computer();
  const { page } = w;
  if (p === everything) w.company.answers.A = { ...w.company.answers.A, name: LONG_NAME };
  await onNewBar(w, p, '/hire/pipeline');
  const g = await bar(page).evaluate((b) => {
    const box = (e: Element) => { const r = e.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom, h: r.height }; };
    const shown = (e: Element) => { const r = e.getBoundingClientRect(); return r.width > 1 && r.height > 1; };
    const parts = [...b.querySelectorAll('a, button')].filter(shown).filter((e) => !e.getAttribute('href')?.endsWith('#main'));
    return {
      bar: box(b), row: box(b.querySelector('.pp-top-bar__row')!), band: box(b.querySelector('.pp-top-bar__band')!), wide: innerWidth, doc: document.documentElement.scrollWidth,
      parts: parts.map((e) => ({ what: e.getAttribute('aria-label') ?? (e as HTMLElement).innerText.trim(), ...box(e), cut: e.scrollWidth > e.clientWidth + 1 })),
    };
  });
  expect(Math.round(g.band.h), 'the band').toBe(44);
  if (p !== everything) {
    expect(Math.round(g.row.h), 'the row').toBe(56);
    expect(g.bar.h, 'both, and the line under them').toBeGreaterThanOrEqual(100);
    expect(g.bar.h).toBeLessThanOrEqual(102);
  }
  expect([g.bar.l, Math.round(g.bar.r)], 'the whole width').toEqual([0, g.wide]);
  expect(g.doc, 'nothing sticks out at the side').toBeLessThanOrEqual(g.wide);
  expect(g.parts.length).toBeGreaterThan(11);
  for (const [i, a] of g.parts.entries()) {
    expect(a.r, `${a.what} is inside the window`).toBeLessThanOrEqual(g.wide);
    if (!/ home$/.test(a.what)) expect(a.cut, `${a.what} is not cut`).toBe(false);
    for (const o of g.parts.slice(i + 1)) expect(Math.min(a.r, o.r) - Math.max(a.l, o.l) > 1 && Math.min(a.b, o.b) - Math.max(a.t, o.t) > 2, `${a.what} and ${o.what} are not over each other`).toBe(false);
  }
  // The page scrolls under it: a tall block is put at the end of the page, so this does not hang on how long the page is.
  await page.evaluate(() => { const d = document.createElement('div'); d.style.height = '3000px'; document.querySelector('main')!.append(d); d.scrollIntoView({ block: 'end' }); });
  await expect.poll(() => bar(page).evaluate((b) => Math.round(b.getBoundingClientRect().top)), { message: 'the bar stays at the top' }).toBe(0);
  expect(await bar(page).evaluate((b) => { const r = b.getBoundingClientRect(); return b.contains(document.elementFromPoint(r.width / 2, r.bottom - 8)); }), 'and over the page').toBe(true);
});

test('C-4 Tab goes the way the eye does: skip, logo, words, Ask Batsi, Settings, account, the line under, the page', async ({ w }) => {
  computer();
  const { page } = w;
  await onNewBar(w, WHO.recruiterAdmin, '/hire/pipeline');
  await open(page, '/hire/pipeline');
  await settled(page);
  const r = await read(page);
  const want = ['skip', 'logo', ...r.words.map((l) => l.word), 'Ask Batsi', 'Settings', 'account', ...r.band.links.map((l) => l.word), 'page'];
  const got: string[] = [];
  for (let i = 0; i < want.length; i++) {
    await page.keyboard.press('Tab');
    got.push(await page.evaluate(() => {
      const e = document.activeElement as HTMLElement;
      if (e.getAttribute('href')?.endsWith('#main')) return 'skip';
      if (e.closest('main')) return 'page';
      const n = e.getAttribute('aria-label') ?? e.innerText.trim();
      return / home$/.test(n) ? 'logo' : /^Your account/.test(n) ? 'account' : /^Ask Batsi/.test(n) ? 'Ask Batsi' : e.innerText.trim().replace(/\s+\d+$/, '');
    }));
  }
  expect(got).toEqual(want);
});

test('C-4 The line under the open word has the company\'s safe colour, violet without one; the words can be read in light and dark; they never move', async ({ w }) => {
  computer();
  const { page } = w;
  await onNewBar(w, WHO.hr);
  const line = () => main(page).locator('[aria-current="page"]').evaluate((a) => { const s = getComputedStyle(a); return [s.borderBottomWidth, s.borderBottomStyle, s.borderBottomColor]; });
  const at = async () => (await main(page).getByRole('link').evaluateAll((ls) => ls.map((l) => Math.round(l.getBoundingClientRect().left * 10) / 10)));
  const before = await at();
  await expect.poll(line, { message: 'no colour: violet' }).toEqual(['2px', 'solid', VIOLET.light]);
  await main(page).getByRole('link', { name: 'People', exact: true }).click();
  await expect.poll(() => marks(page)).toEqual(['People (page)']);
  expect(await at(), 'the words stand where they stood').toEqual(before);
  for (const [hex, light, dark] of [[TEAL, SHADES[TEAL]!.light['bold']!, SHADES[TEAL]!.dark['hovered']!], [YELLOW, null, null]] as const) {
    w.company.answers.A = { ...w.company.answers.A, colour: { hex, ...SHADES[hex] } } as typeof w.company.answers.A;
    for (const mode of ['light', 'dark'] as const) {
      await page.evaluate((m) => localStorage.setItem('naleko-theme', m), mode);
      await open(page, '/hr');
      await settled(page);
      const say = `${hex}, ${mode}`;
      const want = mode === 'light' ? light : dark;
      if (want) await expect.poll(line, { message: say }).toEqual(['2px', 'solid', rgb(want)]);
      else await expect.poll(line, { message: `${say}: a colour for the header only gives violet` }).toEqual(['2px', 'solid', mode === 'light' ? VIOLET.light : expect.not.stringContaining(rgb(hex))]);
      const poor = await bar(page).evaluate(contrast);
      expect(poor.read, `${say}: the words were read`).toBeGreaterThan(5);
      expect(poor.low, `${say}: words that are hard to read`).toEqual([]);
    }
  }
});
function contrast(b: Element): { read: number; low: string[] } {
  const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
  const px = (c: string): number[] => { ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = c; ctx.fillRect(0, 0, 1, 1); return [...ctx.getImageData(0, 0, 1, 1).data]; };
  const lum = (c: number[]) => { const [r, g, bl] = c.slice(0, 3).map((v) => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r! + 0.7152 * g! + 0.0722 * bl!; };
  const low: string[] = [];
  let read = 0;
  for (const e of b.querySelectorAll<HTMLElement>('a, button, .pp-top-bar__band *')) {
    if (!e.innerText?.trim() || e.closest('pp-company-logo') || e.getAttribute('href')?.endsWith('#main')) continue;
    let back: Element | null = e;
    while (back && px(getComputedStyle(back).backgroundColor)[3] === 0) back = back.parentElement;
    const behind = back ? getComputedStyle(back).backgroundColor : 'white';
    const y = lum(px(behind));
    // The words as seen: a see-through colour or a faded part is laid over what is behind it.
    for (let p: Element | null = e; p && p !== back; p = p.parentElement) ctx.globalAlpha *= Number(getComputedStyle(p).opacity);
    ctx.fillStyle = getComputedStyle(e).color;
    ctx.fillRect(0, 0, 1, 1);
    ctx.globalAlpha = 1;
    const x = lum([...ctx.getImageData(0, 0, 1, 1).data]);
    const ratio = (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
    read++;
    if (ratio < 4.5) low.push(`${e.innerText.trim()} ${ratio.toFixed(2)}`);
  }
  return { read, low };
}

// ================================================================ C-7 the other things in the bar
test('C-7 A paused company: the message stands above the bar at full width, and Ask Batsi is not there', async ({ w }) => {
  const { page } = w;
  w.company.answers.A = { ...w.company.answers.A, paused: true };
  await onNewBar(w, WHO.hr);
  const words = page.getByText(PAUSED_WORDS.staff, { exact: true });
  await expect(words).toBeVisible();
  const [m, b] = [(await words.boundingBox())!, (await bar(page).boundingBox())!];
  expect(m.y + m.height, 'above the bar').toBeLessThanOrEqual(b.y + 1);
  await expect(askButton(page), 'no Ask Batsi').toHaveCount(0);
  await page.locator('body').press('/');
  await page.waitForTimeout(300);
  await expect(panel(page), 'and "/" opens nothing').toHaveCount(0);
});

test('C-7 The logo leads home and says so; a long company name is cut at 180 px with the whole name kept for the pointer', async ({ w }) => {
  computer();
  const { page } = w;
  w.company.answers.A = { ...w.company.answers.A, name: LONG_NAME };
  await onNewBar(w, WHO.hr, '/hr/people');
  const home = bar(page).getByRole('link', { name: `${LONG_NAME} home`, exact: true });
  await expect(home).toHaveCount(1);
  const whole = bar(page).locator(`[title="${LONG_NAME}"]`).first();
  await expect(whole, 'the whole name for the pointer').toBeVisible();
  const d = await whole.evaluate((e) => { const c = [e, ...e.querySelectorAll('*')].find((x) => getComputedStyle(x).textOverflow === 'ellipsis') as HTMLElement | undefined; return c ? { w: c.clientWidth, cut: c.scrollWidth > c.clientWidth } : null; });
  expect(d, 'the name ends in dots').toEqual({ w: expect.any(Number), cut: true });
  expect(d!.w, 'at 180 px').toBeLessThanOrEqual(180);
  await home.click();
  await expect(page).toHaveURL('/hr');
});

test('C-7 With a logo the company\'s name stands beside it, once; a long one ends in dots at 180 px', async ({ w }) => {
  computer('a phone shows the logo only');
  const { page } = w;
  await page.context().route((u) => u.hostname === LOGO_HOST, (r) => r.fulfill({ contentType: 'image/png', headers: { 'access-control-allow-origin': '*' }, body: PICTURE }));
  for (const name of [NAMES.A, LONG_NAME]) {
    w.company.answers.A = { ...w.company.answers.A, name, logo: logoOf('A', hexId(573)) } as typeof w.company.answers.A;
    if (name === NAMES.A) await onNewBar(w, WHO.hr);
    else { await open(page, '/hr'); await settled(page); }
    const picture = bar(page).locator('img');
    await expect(picture, `${name}: the logo is there`).toBeVisible();
    await expect.poll(() => picture.evaluate((i: HTMLImageElement) => i.naturalWidth), { message: 'and it was drawn' }).toBeGreaterThan(0);
    await expect(bar(page).getByRole('link', { name: `${name} home`, exact: true }), `${name}: the link home`).toHaveCount(1);
    const words = bar(page).getByText(name, { exact: true });
    await expect(words, `${name}: the name is there once`).toHaveCount(1);
    await expect(words).toBeVisible();
    const [i, t, first] = [(await picture.boundingBox())!, (await words.boundingBox())!, (await main(page).getByRole('link').first().boundingBox())!];
    expect(t.x, `${name}: right of the logo`).toBeGreaterThanOrEqual(i.x + i.width - 1);
    expect(t.x - (i.x + i.width), `${name}: beside it`).toBeLessThanOrEqual(40);
    expect(Math.abs(t.y + t.height / 2 - (i.y + i.height / 2)), `${name}: on the same line`).toBeLessThanOrEqual(6);
    expect(t.x + t.width, `${name}: clear of the first word`).toBeLessThanOrEqual(first.x);
    expect(t.width, `${name}: at most 180 px`).toBeLessThanOrEqual(181);
    if (name === LONG_NAME) {
      await expect(bar(page).locator(`[title="${name}"]`).first(), 'the whole name for the pointer').toBeVisible();
      expect(await words.evaluate((e) => [getComputedStyle(e).textOverflow, e.scrollWidth > e.clientWidth]), 'it ends in dots').toEqual(['ellipsis', true]);
    }
  }
});

test('C-7 The account: the person\'s name, the menu right under it, Escape gives the focus back, and Sign out signs out', async ({ w }) => {
  computer();
  const { page } = w;
  await onNewBar(w, WHO.hr);
  const button = bar(page).getByRole('button', { name: 'Your account, Nandi Buthelezi', exact: true });
  await expect(button, 'the name is on it').toContainText('Nandi');
  await button.click();
  await expect(accountMenu(page)).toBeVisible();
  await expect(button).toHaveAttribute('aria-expanded', 'true');
  const [b, m] = [(await button.boundingBox())!, (await accountMenu(page).boundingBox())!];
  expect(m.y - (b.y + b.height), 'right under the button').toBeGreaterThanOrEqual(-2);
  expect(m.y - (b.y + b.height)).toBeLessThanOrEqual(16);
  expect(Math.min(m.x + m.width, b.x + b.width) - Math.max(m.x, b.x), 'not beside it').toBeGreaterThan(20);
  await page.keyboard.press('Escape');
  await expect(accountMenu(page)).toHaveCount(0);
  await expect(button, 'the focus is back').toBeFocused();
  await button.click();
  await accountMenu(page).getByRole('menuitem', { name: 'Sign out', exact: true }).click();
  await expect(page).toHaveURL(/sign-in/);
});

test('C-7 The account menu holds all it holds on the old bar, and the line about the look; Dark chosen there turns the page dark', async ({ w, sw }) => {
  computer();
  const { page } = w;
  await signIn(w, WHO.hr);
  found(sw);
  await page.emulateMedia({ colorScheme: 'light' });
  const held = async (line: string) => {
    await openAccount(page);
    const all = await menuShape(page);
    expect(all.filter((l) => l === `menuitem  ${line}`), `one line "${line}"`).toHaveLength(1);
    await page.keyboard.press('Escape');
    await expect(accountMenu(page)).toHaveCount(0);
    return all.filter((l) => l !== `menuitem  ${line}`).map((l) => l.replace(` ${line}`, ''));
  };
  const old = await held(TRY);
  for (const words of ['Nandi Buthelezi', 'Appearance', 'Light', 'Dark', 'Same as device', 'Sign out']) expect(old[0], `the old bar's menu has "${words}"`).toContain(words);
  await open(page, '/hr?nav=top');
  await expectBar(page, 'new', 'the same person');
  expect(await held(BACK), 'the same lines, in the same order').toEqual(old);
  await expectLooks(page, 'light', 'before');
  await openAccount(page);
  await item(page, 'Dark').click();
  await expect(accountMenu(page)).toHaveCount(0);
  await expectLooks(page, 'dark', 'after Dark');
  await openAccount(page);
  expect(await ticked(page), 'Dark has the tick').toEqual({ drawn: ['Dark'], said: ['Dark'] });
});

test('C-7 Ask Batsi: the button and "/" open the panel, "/" in a field is a letter, and what waits is on the button', async ({ w, chat }) => {
  computer();
  const { page } = w;
  await onNewBar(w, WHO.hr);
  chat.pending = [{ actionId: 'a-1', title: 'One' }, { actionId: 'a-2', title: 'Two' }];
  await expect(askButton(page)).toHaveAccessibleName('Ask Batsi');
  await askButton(page).click();
  await expect(panel(page)).toBeVisible();
  await panel(page).getByRole('button', { name: /^Close/ }).first().click();
  await expect(panel(page)).toHaveCount(0);
  await expect(askButton(page), 'said and shown').toHaveAccessibleName('Ask Batsi, 2 waiting');
  await expect(askButton(page)).toContainText('2');
  await hop(page, '/hr/people');
  await expect(page.locator('main h1:not([data-before])').first()).toBeVisible();
  await page.evaluate(() => { const i = document.createElement('input'); i.id = 'field-573'; document.querySelector('main')!.prepend(i); i.focus(); });
  await page.keyboard.press('/');
  await expect(page.locator('#field-573'), 'a letter in a field').toHaveValue('/');
  await expect(panel(page)).toHaveCount(0);
  await page.evaluate(() => { document.getElementById('field-573')!.remove(); });
  await page.keyboard.press('/');
  await expect(panel(page), '"/" anywhere else opens it').toBeVisible();
});

test('C-7 On a Recruitment page Ask Batsi is only there for a Recruiter, as today', async ({ w }) => {
  const { page } = w;
  await onNewBar(w, WHO.hrApprover);
  await expect(askButton(page), 'on an HR page').toHaveCount(1);
  await hop(page, '/hire/offers');
  await expect(page.locator('main h1:not([data-before])').first()).toBeVisible();
  await expect(askButton(page), 'not on a Recruitment page without the Recruitment tick').toHaveCount(0);
  await signedOut(w);
  await onNewBar(w, WHO.recruiter, '/hire/offers');
  await expect(askButton(page), 'there for a Recruiter').toHaveCount(1);
});

test('C-7 The Ask Batsi page: the past chats stand at the left under the whole bar', async ({ w, baseURL }) => {
  computer('the phone\'s Chats button is NAV-01b and NAV-08');
  const { page } = w;
  await new ChatsFake(new URL(baseURL!).origin).install(page.context());
  await onNewBar(w, WHO.hr, '/hr/ask-batsi');
  const list = page.getByRole('navigation', { name: 'Chats', exact: true });
  await expect(list).toBeVisible();
  const [l, b] = [(await list.boundingBox())!, (await bar(page).boundingBox())!];
  expect(l.y, 'under both rows').toBeGreaterThanOrEqual(b.y + b.height - 1);
  expect(l.x, 'at the left').toBeLessThan(40);
  expect([b.x, Math.round(b.width)], 'the bar goes over it').toEqual([0, 1280]);
});

test('The new part is on the page that shows every part of the app (spec section 14, 2b)', async ({ page }) => {
  computer('it is one example');
  await page.goto('/dev/parity');
  const shown = page.locator('[data-parity^="top-bar|"] .pp-top-bar').first();
  await expect(shown).toBeVisible({ timeout: 30_000 });
  await expect(shown.getByRole('navigation', { name: 'Main', exact: true }).getByRole('link').first()).toBeVisible();
});
