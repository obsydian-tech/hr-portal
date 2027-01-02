import type { Page } from '@playwright/test';
import { ON_DEV, ON_SIGN_IN, avatarButton, expect } from './support/fixtures';
import { closeNav, openNav } from './support/mod-02/shell-snapshot';
import { SetUpFake, UsersFake, W as SETUP } from './support/nh-397-page/world';
import { inSight, sideways } from './support/nh-380-page/team';
import { watchErrors } from './support/rec-ui/harness';
import {
  COMPANY, ENTRY, FRAMES, ID, OFF, ON, P, PAGES, PAIRS, SINGLES, enter, group, heading, hop, isOpen, launcher, may, menuFor, menuIs, openTiles, page_,
  readMenu, sentHome, settled, signOutInApp, signedOut, addPerson, test, tile, type_, type Person, type State, type Today, type World,
} from './support/nh-459/world';
import { F, HELP_DESK, PEOPLE, SHOP, FACTORY, companyRow, loader, memberOf, otherCompanies, peopleOf, plantOld, rowsOutside, runSeed, settingsOf, switchModules, logins } from './support/nh-459/seed';

/**
 * NH-459 (HD-02) · The help desk's place in the app, and two made-up companies on the test system.
 * Spec: onboarding-cards/specs/NH-459.md. Notes for the builder: cards/nh-459.md. The people, addresses and who may see what: support/nh-459/world.ts.
 * No test calls AWS, Bedrock or any paid AI. AC-13 runs on the test system only and only reads.
 */
const here = (): void => { test.skip(ON_DEV, 'Runs against stand-ins only.'); };
const once = (project: string): void => { test.skip(project !== 'desktop-1280', 'Runs once: the 390 wide run has AC-2, AC-7 and AC-9.'); };
const OPEN: State = { open: true };
const CLOSED: State = { open: false };
const uses = (p: Person, r: string): boolean => p.groups.includes(r);

/** Every address, reached inside the running app: open where the person may be, home where not. */
async function walk(w: World, p: Person, s: State, paths = PAGES.map((d) => d.path)): Promise<void> {
  for (const path of paths) {
    const d = page_(path);
    await hop(w.page, path);
    if (may(p, d.kind, s)) await isOpen(w.page, p, d);
    else await sentHome(w.page, p, path);
  }
}

test.describe('NH-459 The help desk in the app', () => {
  // ------------------------------------------------------------------------------------------------ AC-1

  for (const p of SINGLES) {
    test(`AC-1 Off, ${p.label}: no menu entry, every address goes to the first page, and no help desk call is made; the same when the modules answer fails; switched on, it is there`, async ({ w }, testInfo) => {
      here(); once(testInfo.project.name);
      test.setTimeout(120_000);
      w.modules.answers.A = [...OFF];
      await enter(w, p);
      await settled(w.page);
      await menuIs(w.page, [], `${p.label}, module off`);
      for (const path of ['/help-desk', ...PAGES.map((d) => d.path)]) { await hop(w.page, path); await sentHome(w.page, p, path); }
      await type_(w.page, `/help-desk/questions/${ID}`);
      await sentHome(w.page, p, 'one question, typed');
      await settled(w.page);
      expect(w.desk.any, `${p.label}: no help desk call in a company without the module`).toEqual([]);

      // The modules answer fails: nothing is taken to be on.
      w.modules.answers.A = [...ON];
      for (const mode of ['offline', 'forbidden'] as const) {
        w.modules.mode = mode;
        await w.page.reload();
        await settled(w.page);
        await menuIs(w.page, [], `${p.label}, modules answer ${mode}`);
        for (const path of ['/ask-hr', `/help-desk/questions/${ID}`, '/help-desk/questions', '/help-desk/settings/topics']) { await hop(w.page, path); await sentHome(w.page, p, path); }
      }
      expect(w.desk.any, `${p.label}: no help desk call when the modules are not known`).toEqual([]);

      // The same person, module on: the checks above would have seen it.
      w.modules.mode = 'ok';
      await w.page.reload();
      await menuIs(w.page, menuFor(p, OPEN), `${p.label}, module on`);
      await hop(w.page, `/help-desk/questions/${ID}`);
      await isOpen(w.page, p, page_(`/help-desk/questions/${ID}`));
    });
  }

  // Two roles together: the entries and addresses a pair has whatever the help desk answers must still need the module.
  test('AC-1 Off, the four pairs: no menu entry, every address goes to the first page, and no help desk call is made', async ({ w }, testInfo) => {
    here(); once(testInfo.project.name);
    test.setTimeout(150_000);
    w.modules.answers.A = [...OFF];
    for (const p of PAIRS) {
      await enter(w, p);
      await settled(w.page);
      await menuIs(w.page, [], `${p.label}, module off`);
      for (const path of ['/help-desk', ...PAGES.map((d) => d.path)]) { await hop(w.page, path); await sentHome(w.page, p, path); }
      await settled(w.page);
      expect(w.desk.any, `${p.label}: no help desk call in a company without the module`).toEqual([]);
      await signedOut(w);
    }
  });

  /**
   * A guest cannot sign in (AC-5 of mod-02), so a person signed in as an employee is turned into a guest inside the running app: the app's own
   * menu, guard and tile then decide. This reads the sign-in service through Angular's development hook and names no function of this card.
   */
  test('AC-1, AC-3 and AC-7 A guest gets nothing from the menu, the guard and the tile', async ({ w }, testInfo) => {
    here(); once(testInfo.project.name);
    await enter(w, P.employee);
    await menuIs(w.page, menuFor(P.employee, OPEN), 'before: an employee');
    await w.page.evaluate((frame) => {
      const c = (window as any).ng.getComponent(document.querySelector(frame));
      const auth = Object.values(c).find((x: any) => x && typeof x.restore === 'function' && typeof x.user === 'function') as any;
      auth.current.set({ ...auth.user(), groups: ['guest'] });
      (window as any).ng.applyChanges(c);
    }, FRAMES.employee);
    await menuIs(w.page, [], 'a guest');
    await openTiles(w.page);
    await expect(tile(w.page), 'a guest: the tile').toHaveAttribute('data-state', 'no-access');
    await w.page.keyboard.press('Escape');
    // The guard: the address never opens (a guest has no first page, so where the app then stands is not this card's).
    for (const path of ['/ask-hr', `/help-desk/questions/${ID}`, '/help-desk/questions', '/help-desk/answers', '/help-desk/settings/open']) {
      await hop(w.page, path);
      await expect.poll(() => new URL(w.page.url()).pathname, { message: `a guest is not let in to ${path}` }).not.toBe(path);
      await expect(w.page.getByText('Coming soon', { exact: true }), `a guest at ${path}`).toHaveCount(0);
    }
  });

  // ------------------------------------------------------------------------------------------------ AC-2

  test('AC-2 Menu: each of the four roles and the four pairs sees exactly their entries, in order, with their addresses and icons, open and not open', async ({ w }) => {
    here();
    test.setTimeout(240_000);
    for (const p of [...SINGLES, ...PAIRS]) {
      w.desk.mode = 'open-501';
      await enter(w, p);
      await menuIs(w.page, menuFor(p, OPEN), `${p.label}, open`, true);
      w.desk.mode = 'NOT_OPEN';
      await w.page.reload();
      await settled(w.page);
      await menuIs(w.page, menuFor(p, CLOSED), `${p.label}, not open yet`);
      await signedOut(w);
    }
  });

  test('AC-2 Menu: pressing an entry opens its page and marks it as the current one', async ({ w }, testInfo) => {
    here(); once(testInfo.project.name);
    await enter(w, P.hrAdmin);
    await menuIs(w.page, menuFor(P.hrAdmin, OPEN), 'HR and Administrator');
    for (const e of menuFor(P.hrAdmin, OPEN)) {
      await group(w.page).getByRole('link', { name: e.label, exact: true }).click();
      await isOpen(w.page, P.hrAdmin, page_(e.route));
      await expect(group(w.page).getByRole('link', { name: e.label, exact: true }), `${e.label} is the current page`).toHaveAttribute('aria-current', 'page');
    }
  });

  // ------------------------------------------------------------------------------------------------ AC-3

  for (const p of [...SINGLES, ...PAIRS]) {
    test(`AC-3 Addresses, ${p.label}: every address opens for the right people with its heading, "Coming soon", tab title and frame; anyone else goes to their first page`, async ({ w }, testInfo) => {
      here(); once(testInfo.project.name);
      test.setTimeout(150_000);
      const errors = watchErrors(w.page);
      await enter(w, p);
      await walk(w, p, OPEN);
      await hop(w.page, '/help-desk');
      if (may(p, 'list', OPEN)) await isOpen(w.page, p, page_('/help-desk/questions'));
      else await sentHome(w.page, p, '/help-desk');
      if (!uses(p, 'hr_staff')) {
        // HR's frame reads HR's lists: nobody else's visit may ask for them.
        expect(w.employees.calls.length, `${p.label}: HR's lists are never asked for`).toBe(0);
      }
      expect(errors, `${p.label}: no error in the console`).toEqual([]);
    });
  }

  for (const p of [P.hr, P.admin, P.employee]) {
    test(`AC-3 Addresses typed in the address bar, ${p.label}: the same on a fresh page load`, async ({ w }, testInfo) => {
      here(); once(testInfo.project.name);
      test.setTimeout(150_000);
      await enter(w, p);
      const paths = p === P.employee ? PAGES.filter((d) => d.kind === 'ask' || d.kind === 'one') : PAGES;
      for (const d of paths) {
        await type_(w.page, d.path);
        if (may(p, d.kind, OPEN)) await isOpen(w.page, p, d);
        else await sentHome(w.page, p, d.path);
      }
    });
  }

  test('AC-3 The tab says the heading alone until the company\'s name is known, then "<heading> · <company>", never Naleko People', async ({ w }, testInfo) => {
    here(); once(testInfo.project.name);
    await enter(w, P.employee);
    for (const path of ['/ask-hr/new', `/help-desk/questions/${ID}`]) {
      w.company.mode = 'hold';
      await type_(w.page, path);
      await isOpen(w.page, P.employee, page_(path), page_(path).heading);
      w.company.release();
      await expect(w.page, `${path}: once the name is known`).toHaveTitle(`${page_(path).heading} · ${COMPANY}`);
    }
  });

  // ------------------------------------------------------------------------------------------------ AC-3b

  for (const p of [...SINGLES, ...PAIRS]) {
    const pair = PAIRS.includes(p);
    test(`AC-3b Back after sign-in, ${p.label}: signed out, ${pair ? 'one address of each kind' : 'each address'} asks for a sign-in and then opens, or goes to the first page if not allowed`, async ({ w }, testInfo) => {
      here(); once(testInfo.project.name);
      test.setTimeout(180_000);
      await addPerson(w, p);
      const kinds = new Set<string>();
      const some = PAGES.filter((d) => !kinds.has(d.kind) && kinds.add(d.kind));
      for (const d of pair ? some : PAGES) {
        await signedOut(w);
        await type_(w.page, d.path);
        await expect(w.page, `${d.path} signed out`).toHaveURL(ON_SIGN_IN);
        await w.signIn.signInAs(p);
        if (may(p, d.kind, OPEN)) await isOpen(w.page, p, d);
        else await sentHome(w.page, p, d.path);
      }
    });
  }

  const BAD: Array<[string, string]> = [
    ['another site', 'https://evil.example/ask-hr'],
    ['another site with no scheme', '//evil.example/ask-hr'],
    ['two slashes first', '//ask-hr'],
    ['two slashes inside', '/ask-hr//new'],
    ['a backslash', '/\\evil.example/ask-hr'],
    ['dots', '/ask-hr/../admin/people'],
    ['dots as an id', '/help-desk/questions/..'],
    ['a hidden slash', '/help-desk/questions/a%2fb'],
    ['a hidden slash, capitals', '/ask-hr%2Fnew'],
    ['a tab character', '/ask-hr/\tnew'],
    ['a tab at the end', '/ask-hr\t'],
    ['a new line at the end', '/ask-hr/new\n'],
    ['a query on the end', '/ask-hr/new?next=https://evil.example'],
    ['a mark on the end', '/ask-hr/new#x'],
    ['a slash on the end', '/ask-hr/new/'],
    ['only starts like ours', '/ask-hrx'],
    ['not one of ours', '/help-desk/other'],
    ['something after an id', '/help-desk/questions/abc/more'],
    ['an id of 101 characters', `/help-desk/questions/${'a'.repeat(101)}`],
    ['ours in the middle', '/x/ask-hr/new'],
  ];
  for (const p of SINGLES) {
    test(`AC-3b Bad return addresses, ${p.label}: ignored, the person lands where they do today`, async ({ w }, testInfo) => {
      here(); once(testInfo.project.name);
      test.setTimeout(150_000);
      await addPerson(w, p);
      const seen: string[] = [];
      w.page.on('framenavigated', (f) => { if (f === w.page.mainFrame()) seen.push(f.url()); });
      // HR and an employee try them all; the other two take another way through the sign-in page, so they try a few.
      const few = ['another site', 'dots', 'a hidden slash', 'a tab character', 'a query on the end', 'only starts like ours', 'not one of ours'];
      for (const [what, back] of p === P.hr || p === P.employee ? BAD : BAD.filter(([w_]) => few.includes(w_))) {
        await signedOut(w);
        await type_(w.page, `/sign-in?returnUrl=${encodeURIComponent(back)}`);
        seen.length = 0;
        await w.signIn.signInAs(p);
        await sentHome(w.page, p, `${what} (${JSON.stringify(back)})`);
        expect(seen.map((u) => new URL(u).pathname).filter((x) => x !== '/sign-in'), `${what}: straight there, by no other address`).toEqual([p.lands]);
      }
      // The longest good id, and every kind of character an id may hold.
      for (const id of ['a'.repeat(100), 'aZ09-_']) {
        await signedOut(w);
        await type_(w.page, `/sign-in?returnUrl=${encodeURIComponent(`/help-desk/questions/${id}`)}`);
        await w.signIn.signInAs(p);
        await expect(w.page, `a good id of ${id.length} characters`).toHaveURL(`/help-desk/questions/${id}`);
      }
    });
  }

  // ------------------------------------------------------------------------------------------------ AC-4

  for (const mode of ['NOT_OPEN', 'NO_RECORD', 'error-500', 'offline'] as const) {
    test(`AC-4 Not open (${mode}): a plain employee or manager sees no entry and cannot open an Ask HR page, but can open one question; the others are unaffected`, async ({ w }, testInfo) => {
      here(); once(testInfo.project.name);
      test.setTimeout(240_000);
      w.desk.mode = mode;
      for (const p of [P.employee, P.manager, P.managerEmployee]) {
        await enter(w, p);
        await settled(w.page);
        await menuIs(w.page, [], `${p.label}, ${mode}`);
        await walk(w, p, CLOSED);
        await menuIs(w.page, [], `${p.label}, ${mode}, after the walk`);
        await type_(w.page, '/ask-hr');
        await sentHome(w.page, p, '/ask-hr typed');
        await type_(w.page, `/help-desk/questions/${ID}`);
        await isOpen(w.page, p, page_(`/help-desk/questions/${ID}`));
        await signedOut(w);
      }
      if (mode === 'NO_RECORD') return; // the same 403 as NOT_OPEN
      for (const p of [P.hr, P.admin, P.hrEmployee, P.adminManager]) {
        await enter(w, p);
        await settled(w.page);
        await menuIs(w.page, menuFor(p, CLOSED), `${p.label}, ${mode}`);
        await walk(w, p, CLOSED, ['/ask-hr', `/ask-hr/questions/${ID}`, '/help-desk/questions', `/help-desk/questions/${ID}`, '/help-desk/answers', '/help-desk/settings/open']);
        await signedOut(w);
      }
    });
  }

  // ------------------------------------------------------------------------------------------------ AC-5

  for (const mode of ['open-200', 'open-501', 'NOT_OPEN'] as Today[]) {
    test(`AC-5 The answer is kept a minute (${String(mode)}): no second call within it, one after it`, async ({ w }, testInfo) => {
      here(); once(testInfo.project.name);
      const s = mode === 'NOT_OPEN' ? CLOSED : OPEN;
      await w.page.clock.install();
      w.desk.mode = mode;
      await enter(w, P.employee);
      await menuIs(w.page, menuFor(P.employee, s), String(mode));
      await walk(w, P.employee, s, ['/ask-hr', `/help-desk/questions/${ID}`, '/ask-hr/new']);
      await w.page.clock.fastForward(45_000);
      await walk(w, P.employee, s, ['/ask-hr/questions', `/help-desk/questions/${ID}`]);
      expect(w.desk.callsOf(P.employee), 'one call in the first minute').toBe(1);
      // After the minute the next page asks again, and a changed answer shows.
      w.desk.mode = mode === 'NOT_OPEN' ? 'open-200' : 'NOT_OPEN';
      await w.page.clock.fastForward(20_000);
      const next = mode === 'NOT_OPEN' ? OPEN : CLOSED;
      await walk(w, P.employee, next, ['/ask-hr']);
      await expect.poll(() => w.desk.callsOf(P.employee), 'a second call after a minute').toBe(2);
      await menuIs(w.page, menuFor(P.employee, next), 'the new answer');
    });
  }

  for (const mode of ['error-500', 'offline'] as const) {
    test(`AC-5 A failed answer (${mode}) is not kept: the next page asks again, and a good answer then shows the entries`, async ({ w }, testInfo) => {
      here(); once(testInfo.project.name);
      w.desk.mode = mode;
      await enter(w, P.employee);
      await settled(w.page);
      const first = w.desk.callsOf(P.employee);
      expect(first, 'the app asked').toBeGreaterThanOrEqual(1);
      await w.page.waitForTimeout(1500);
      expect(w.desk.callsOf(P.employee), 'it does not keep asking while the person stays on the page').toBe(first);
      await menuIs(w.page, [], mode);
      w.desk.mode = 'open-200';
      await hop(w.page, `/help-desk/questions/${ID}`);
      await isOpen(w.page, P.employee, page_(`/help-desk/questions/${ID}`));
      await menuIs(w.page, menuFor(P.employee, OPEN), 'the next page asked again');
      await walk(w, P.employee, OPEN, ['/ask-hr']);
      expect(w.desk.callsOf(P.employee), 'and the good answer is kept').toBe(first + 1);
    });
  }

  test('AC-5 HR never makes the call, whatever other role they hold, and nobody\'s fixed entries wait for it', async ({ w }, testInfo) => {
    here(); once(testInfo.project.name);
    test.setTimeout(90_000);
    for (const p of [P.hr, P.hrEmployee, P.hrAdmin]) {
      await enter(w, p);
      await walk(w, p, OPEN, ['/ask-hr', '/help-desk/questions', `/help-desk/questions/${ID}`]);
      await settled(w.page);
      expect(w.desk.callsOf(p), `${p.label} makes no call`).toBe(0);
      await signedOut(w);
    }
    // An Administrator's settings, and what a pair always has, are there while the answer is still on its way.
    for (const p of [P.admin, P.adminManager]) {
      w.desk.hold(p);
      await enter(w, p);
      await expect.poll(() => w.desk.heldFor(p), `${p.label} makes the call`).toBe(1);
      await menuIs(w.page, menuFor(p, CLOSED), `${p.label}, still waiting`);
      await walk(w, p, CLOSED, ['/help-desk/settings/topics', ...(p === P.adminManager ? ['/ask-hr'] : [])]);
      w.desk.release(p);
      await signedOut(w);
    }
  });

  test('AC-5 While the answer is on its way a plain employee sees no entry; an address typed waits for it', async ({ w }, testInfo) => {
    here(); once(testInfo.project.name);
    w.desk.hold(P.employee);
    await enter(w, P.employee);
    await expect.poll(() => w.desk.heldFor(P.employee)).toBe(1);
    await menuIs(w.page, [], 'still waiting');
    w.desk.release(P.employee);
    await menuIs(w.page, menuFor(P.employee, OPEN), 'answered');
    w.desk.hold(P.employee);
    await type_(w.page, '/ask-hr');
    await expect.poll(() => w.desk.heldFor(P.employee)).toBe(1);
    await w.page.waitForTimeout(500);
    await expect(w.page.getByText('Coming soon', { exact: true }), 'not opened before the answer').toHaveCount(0);
    w.desk.release(P.employee);
    await isOpen(w.page, P.employee, page_('/ask-hr'));
  });

  test('AC-5 After sign-out the next person never gets the last person\'s answer, not even one that comes late', async ({ w }, testInfo) => {
    here(); once(testInfo.project.name);
    test.setTimeout(90_000);
    await addPerson(w, P.other);
    w.desk.per.set(P.employee.email, { answers: true });
    w.desk.per.set(P.other.email, 'NOT_OPEN');
    await enter(w, P.employee);
    await menuIs(w.page, menuFor(P.employee, { open: true, answers: true }), 'the first person');
    await signOutInApp(w.page);
    w.desk.hold(P.other);
    await w.signIn.signInAs(P.other);
    await expect(w.page).toHaveURL(P.other.lands);
    await expect.poll(() => w.desk.heldFor(P.other), 'the next person asks for their own answer').toBe(1);
    await menuIs(w.page, [], 'the next person, before their answer');
    w.desk.release(P.other);
    await settled(w.page);
    await menuIs(w.page, [], 'the next person, after it');
    await walk(w, P.other, CLOSED, ['/ask-hr', '/help-desk/questions']);
    await signedOut(w);

    // The first person's answer is still on its way when they sign out; it comes when the next person is in.
    w.desk.hold(P.employee);
    await enter(w, P.employee);
    await expect.poll(() => w.desk.heldFor(P.employee)).toBe(1);
    await signOutInApp(w.page);
    await w.signIn.signInAs(P.other);
    await expect(w.page).toHaveURL(P.other.lands);
    await settled(w.page);
    w.desk.release(P.employee);
    await settled(w.page);
    await menuIs(w.page, [], 'the next person, after the late answer');
    await walk(w, P.other, CLOSED, ['/ask-hr', '/help-desk/questions']);
  });

  // ------------------------------------------------------------------------------------------------ AC-6

  test('AC-6 A person outside HR named to answer a topic also gets Questions and its list, and nothing more', async ({ w }, testInfo) => {
    here(); once(testInfo.project.name);
    test.setTimeout(180_000);
    const s: State = { open: true, answers: true };
    w.desk.mode = { answers: true };
    for (const p of [P.employee, P.manager, P.admin, P.adminManager]) {
      await enter(w, p);
      await menuIs(w.page, menuFor(p, s), `${p.label} who answers`);
      await walk(w, p, s);
      await type_(w.page, '/help-desk/questions');
      await isOpen(w.page, p, page_('/help-desk/questions'));
      await signedOut(w);
    }
  });

  test('AC-6 With the field missing, false or not a plain true: no Questions entry, the list sends them home, one question still opens', async ({ w }, testInfo) => {
    here(); once(testInfo.project.name);
    test.setTimeout(120_000);
    for (const p of [P.employee, P.admin]) {
      for (const answers of [undefined, false, 'false']) {
        w.desk.mode = { answers };
        await enter(w, p);
        await settled(w.page);
        await menuIs(w.page, menuFor(p, OPEN), `${p.label}, answers ${JSON.stringify(answers)}`);
        await walk(w, p, OPEN, ['/help-desk/questions', `/help-desk/questions/${ID}`]);
        await signedOut(w);
      }
    }
  });

  // ------------------------------------------------------------------------------------------------ AC-7

  test('AC-7 The tile: each person, module off, open, not open yet, and answering a topic; and where it opens', async ({ w }, testInfo) => {
    here();
    test.setTimeout(300_000);
    const goes = (p: Person): string => (uses(p, 'hr_staff') ? '/help-desk/questions' : uses(p, 'admin') ? '/help-desk/settings/topics' : '/ask-hr');
    const plain = (p: Person): boolean => !uses(p, 'hr_staff') && !uses(p, 'admin');
    for (const p of testInfo.project.name === 'phone-390' ? [P.hr, P.employee, P.adminManager] : [...SINGLES, ...PAIRS]) {
      await enter(w, p);
      for (const state of ['off', 'closed', 'open', 'answers'] as const) {
        w.modules.answers.A = state === 'off' ? [...OFF] : [...ON];
        w.desk.mode = state === 'closed' ? 'NOT_OPEN' : state === 'answers' ? { answers: true } : 'open-501';
        await type_(w.page, p.lands);
        await expect(avatarButton(w.page)).toBeVisible();
        await settled(w.page);
        await openTiles(w.page);
        const say = `${p.label}, ${state}`;
        const works = state !== 'off' && !(state === 'closed' && plain(p));
        await expect(tile(w.page), `${say}: the tile`).toHaveAttribute('data-state', works ? 'open' : 'not-on');
        const words = (await tile(w.page).innerText()).replace(/\s+/g, ' ');
        expect(words, `${say}: its name`).toContain('HR Help Desk');
        expect(words, `${say}: its line`).toContain('Employee questions in one queue, answered from company policy.');
        expect(words.includes('Not switched on'), `${say}: says "Not switched on"`).toBe(!works);
        expect(words, `${say}: not the other words`).not.toMatch(/Coming soon|No access|Ask an Admin/);
        if (!works) {
          if (!uses(p, 'admin')) await expect(tile(w.page).locator('a[href],button'), `${say}: nothing to press`).toHaveCount(0);
          await w.page.keyboard.press('Escape');
          continue;
        }
        await tile(w.page).click();
        await isOpen(w.page, p, page_(goes(p)));
        await expect(launcher(w.page), `${say}: the box closes`).toHaveCount(0);
      }
      await signedOut(w);
    }
  });

  // ------------------------------------------------------------------------------------------------ AC-8

  test('AC-8 Company set-up: one row, HR Help Desk, On or Off; a company with only the help desk is not told "You have Employee Records"', async ({ w, context, baseURL }, testInfo) => {
    here(); once(testInfo.project.name);
    const origin = new URL(baseURL!).origin;
    const subOf = (e: string) => w.cognito.subOf(e);
    const setUp = new SetUpFake(origin, subOf); const users = new UsersFake(origin, subOf);
    await setUp.install(context); await users.install(context);
    await enter(w, P.admin);
    const card = w.page.locator('main pp-card').filter({ has: w.page.getByRole('heading', { name: SETUP.modules, exact: true }) });
    const row = card.getByRole('row').filter({ has: w.page.getByRole('cell', { name: 'HR Help Desk', exact: true }) });
    const only = w.page.locator('main').getByText(SETUP.onlyHeading, { exact: true });
    for (const [modules, status, alone] of [[[], 'Off', true], [['help_desk'], 'On', false], [['onboarding'], 'Off', false], [['onboarding', 'help_desk'], 'On', false]] as Array<[string[], string, boolean]>) {
      w.modules.answers.A = modules;
      await type_(w.page, '/admin/set-up');
      await expect(row, `modules ${modules.join(', ') || 'none'}: one row`).toHaveCount(1);
      await expect(row.getByRole('cell').nth(1), `modules ${modules.join(', ') || 'none'}`).toHaveText(status);
      await expect(only, `modules ${modules.join(', ') || 'none'}: "You have Employee Records"`).toHaveCount(alone ? 1 : 0);
    }
  });

  // ------------------------------------------------------------------------------------------------ AC-9

  for (const p of [P.hrAdmin, P.employee, P.manager]) {
    test(`AC-9 At 390 wide, ${p.label}: the entries are in the drawer and work; every page fits, its heading whole and clear of the top bar`, async ({ w }, testInfo) => {
      here();
      test.skip(testInfo.project.name !== 'phone-390', 'The phone run only.');
      test.setTimeout(150_000);
      await enter(w, p);
      await menuIs(w.page, menuFor(p, OPEN), p.label);
      for (const e of menuFor(p, OPEN)) {
        await openNav(w.page);
        const link = group(w.page).getByRole('link', { name: e.label, exact: true });
        await link.scrollIntoViewIfNeeded();
        await expect(link, `${e.label} is in the drawer`).toBeInViewport();
        await link.click();
        await isOpen(w.page, p, page_(e.route));
        await expect(w.page.locator('pp-side-navigation'), `${e.label}: the drawer closes`).not.toHaveAttribute('data-open', 'true');
        // It slides away: until it is gone it still lies over the heading.
        await expect(w.page.locator('pp-side-navigation'), `${e.label}: the drawer is off the screen`).not.toBeInViewport();
      }
      for (const d of PAGES.filter((x) => may(p, x.kind, OPEN))) {
        await hop(w.page, d.path);
        await isOpen(w.page, p, d);
        expect(await sideways(w.page), `${d.path}: no sideways scroll`).toBeLessThanOrEqual(0);
        await inSight(w.page, heading(w.page), `${d.path}: the heading`);
        const cut = await heading(w.page).evaluate((h) => h.scrollWidth > h.clientWidth + 1 || h.scrollHeight > h.clientHeight + 2);
        expect(cut, `${d.path}: the heading is not cut off`).toBe(false);
      }
      await closeNav(w.page);
    });
  }
});

// ================================================================================================ the test data

test.describe('NH-459 Two made-up companies', () => {
  test.beforeEach(({}, testInfo) => { here(); once(testInfo.project.name); });

  test('AC-10 One seed run makes the shop and the factory: names, modules, people, sign-ins, roles, and only the factory open to staff', async () => {
    const o = runSeed();
    expect(o.code, `the seed ends well: ${o.stderr.slice(-400)}`).toBe(0);
    for (const co of [SHOP, FACTORY]) {
      const card = companyRow(o, co.tenant);
      expect(card, `${co.name}: a company card`).toBeTruthy();
      expect.soft(card!['name']?.S, 'its name').toBe(co.name);
      expect.soft(card!['tenant_id']?.S, `${co.name}: its own id on the card`).toBe(co.tenant);
      expect.soft(card!['status']?.S, `${co.name}: active`).toBe('ACTIVE');
      expect.soft([...(card!['modules']?.SS ?? [])].sort(), `${co.name}: modules, as a string set`).toEqual([...co.modules].sort());
      const people = peopleOf(o, co.tenant);
      expect.soft(people.map((r) => r['person_id']?.S).sort(), `${co.name}: exactly the people of dev-ids.json`).toEqual(co.people.map((x) => x.id).sort());
      for (const x of co.people) {
        const r = people.find((q) => q['person_id']?.S === x.id);
        if (!r) continue;
        expect.soft([r['pk']?.S, r['sk']?.S, r['kind']?.S], `${x.first} ${x.last}: a record HD-01's reads find`).toEqual([`TENANT#${co.tenant}#PERSON#${x.id}`, 'PROFILE', 'PROFILE']);
        expect.soft([r['first_name']?.S, r['last_name']?.S, r['status']?.S], `${x.id}: name and status`).toEqual([x.first, x.last, 'ACTIVE']);
        expect.soft(String(r['list_key']?.S), `${x.id}: listed under Active`).toMatch(/^ACTIVE#/);
        expect.soft(r['work_email']?.S ?? null, `${x.id}: work email`).toBe(x.email);
        expect.soft(r['user_sub']?.S ?? null, `${x.id}: sign-in`).toBe(x.login ? `sub-pepla-e2e-${x.login}@blackhole.postmarkapp.com` : null);
        expect.soft(Object.keys(r).filter((k) => /id_?number|bank|salary|tax|birth/i.test(k)), `${x.id}: no ID, bank, pay or birth details`).toEqual([]);
      }
    }
    // The numbers the card names, counted in what was written.
    const noMail = (t: string) => peopleOf(o, t).filter((r) => !r['work_email']?.S).length;
    expect.soft([peopleOf(o, SHOP.tenant).length, noMail(SHOP.tenant)], 'the shop: 12 people, all with email').toEqual([12, 0]);
    expect.soft([peopleOf(o, FACTORY.tenant).length, noMail(FACTORY.tenant)], 'the factory: 150 people, 8 without email').toEqual([150, 8]);
    expect.soft(FACTORY.name, 'the factory of the approved screens').toBe('Marula Foods');

    // The six sign-ins: in the right groups, each in its own company and nowhere else.
    const want: Record<string, string[]> = { 'hr-shop': ['admin', 'hr_staff'], 'employee-shop': ['employee'], 'hr-factory': ['hr_staff'], 'admin-factory': ['admin'], 'manager-factory': ['manager'], 'employee-factory': ['employee'] };
    const app = ['admin', 'hr_staff', 'manager', 'employee', 'guest'];
    expect(logins().map((l) => l.login).sort(), 'the six').toEqual(Object.keys(want).sort());
    for (const { login, tenant } of logins()) {
      const user = o.cognito.users.naleko[`pepla-e2e-${login}@blackhole.postmarkapp.com`];
      expect(user, `${login} exists`).toBeTruthy();
      expect.soft(user!.groups.filter((g) => app.includes(g)).sort(), `${login}: roles`).toEqual(want[login]);
      expect.soft(user!.groups.includes('e2e-robots'), `${login}: kept away from AI`).toBe(true);
      expect.soft(memberOf(o, login), `${login}: belongs to its one company`).toEqual([tenant]);
    }

    // Open to staff: the factory, in HD-01's shape (NH-458 section 2.3 with N-4), and not the shop.
    const open = settingsOf(o, FACTORY.tenant).filter((r) => String(r['sk']?.S).startsWith('OPEN#'));
    expect.soft(open.map((r) => r['sk']?.S).sort(), 'the factory\'s "open" rows').toEqual(['OPEN#ACTIVE', 'OPEN#V#000001']);
    for (const r of open) {
      expect.soft(r['tenant_id'], `${r['sk']?.S}: tenant_id`).toEqual({ S: FACTORY.tenant });
      expect.soft(r['version'], `${r['sk']?.S}: version 1`).toEqual({ N: '1' });
      expect.soft(r['value']?.M?.['open'], `${r['sk']?.S}: value.open is true`).toEqual({ BOOL: true });
    }
    expect.soft(settingsOf(o, SHOP.tenant).filter((r) => String(r['sk']?.S).startsWith('OPEN#') && r['value']?.M?.['open']?.BOOL !== false), 'the shop is not open to staff').toEqual([]);

    // Batches: the seed runs before every run on the test system. The stand-in leaves some rows of each batch for a second try, as AWS may.
    expect.soft(o.peopleCalls, 'the 162 people are written in batches, not one by one').toBeLessThanOrEqual(40);
    expect.soft(`${o.stdout}${o.stderr}`, 'nothing printed names a person, an address or a password').not.toMatch(/Marula|Bergh|Mthembu|pepla-e2e-(hr|employee|admin|manager)-(shop|factory)@/);
  });

  test('AC-10 A second run adds no row anywhere and changes nothing that matters; a row changed by a test is put back', async () => {
    const one = runSeed();
    const world = structuredClone(one.world);
    const victim = (world.tables[PEOPLE] ?? []).find((r) => r['person_id']?.S === FACTORY.people[9]!.id)!;
    victim['first_name'] = { S: 'Changed' };
    const two = runSeed(world);
    expect(two.code).toBe(0);
    for (const t of [PEOPLE, F.TENANTS, HELP_DESK]) expect.soft((two.tables[t] ?? []).length, `${t}: as many rows as after the first run`).toBe((one.tables[t] ?? []).length);
    const steady = (r: Record<string, unknown>) => JSON.stringify(Object.fromEntries(Object.entries(r).filter(([k]) => !/_at$/.test(k)).sort(([a], [b]) => (a < b ? -1 : 1))));
    for (const co of [SHOP, FACTORY]) {
      expect.soft(peopleOf(two, co.tenant).map(steady).sort(), `${co.name}: the same people`).toEqual(peopleOf(one, co.tenant).map(steady).sort());
      expect.soft(steady(companyRow(two, co.tenant)!), `${co.name}: the same card`).toBe(steady(companyRow(one, co.tenant)!));
      expect.soft(settingsOf(two, co.tenant).map(steady).sort(), `${co.name}: the same settings`).toEqual(settingsOf(one, co.tenant).map(steady).sort());
    }
  });

  test('AC-10 If the help desk table is not there yet, the seed warns, carries on and still writes the people', async () => {
    const o = runSeed({}, { missing: [HELP_DESK] });
    expect(o.code, 'it still ends well').toBe(0);
    expect.soft(o.lines.filter((l) => /^warning/i.test(l) && /help[ -]?desk/i.test(l)).length, 'one warning that names the help desk').toBeGreaterThanOrEqual(1);
    expect.soft([peopleOf(o, SHOP.tenant).length, peopleOf(o, FACTORY.tenant).length], 'the people are there').toEqual([12, 150]);
    expect.soft([...(companyRow(o, FACTORY.tenant)?.['modules']?.SS ?? [])].sort(), 'and the modules').toEqual([...FACTORY.modules].sort());
  });

  test('AC-10 The logins loader hands on the six new sign-ins, each password and address hidden in the log', async () => {
    const r = loader();
    expect(r.code).toBe(0);
    const names: Record<string, string> = { 'hr-shop': 'E2E_HR_SHOP', 'employee-shop': 'E2E_EMP_SHOP', 'hr-factory': 'E2E_HR_FACTORY', 'admin-factory': 'E2E_ADMIN_FACTORY', 'manager-factory': 'E2E_MANAGER_FACTORY', 'employee-factory': 'E2E_EMP_FACTORY' };
    const masked = r.stdout.split('\n').filter((l) => l.startsWith('::add-mask::')).map((l) => l.slice('::add-mask::'.length));
    for (const [login, name] of Object.entries(names)) {
      expect.soft(r.requested, `${login} is read`).toContain(`pepla-dev/e2e/${login}`);
      for (const k of ['EMAIL', 'PASSWORD']) {
        expect.soft(r.env[`${name}_${k}`], `${name}_${k} is handed on`).toBeTruthy();
        expect.soft(masked, `${name}_${k} is hidden`).toContain(r.env[`${name}_${k}`]);
      }
    }
  });

  test('AC-11 Nothing else moves: every other made-up company keeps its card, modules, people and sign-ins', async () => {
    const world = plantOld();
    const o = runSeed(structuredClone(world));
    expect(o.code).toBe(0);
    // Rows planted before the run in each older company are still there, untouched.
    for (const [table, rows] of Object.entries(world.tables)) for (const r of rows) {
      if (!r['marker']) continue;
      const now = (o.tables[table] ?? []).find((q) => q['pk']?.S === r['pk']?.S && q['sk']?.S === r['sk']?.S);
      expect.soft(now, `${table} ${r['pk']?.S}: still as it was`).toEqual(r);
    }
    for (const [name, tenant] of otherCompanies()) {
      const card = companyRow(o, tenant);
      expect(card, `company ${name} has its card`).toBeTruthy();
      if (name === 'A') { // NH-617: the founding company has the help desk on and open to staff
        expect.soft(card!['modules']?.SS ?? [], 'company A: the help desk is on').toContain('help_desk');
        expect.soft(settingsOf(o, tenant).filter((r) => String(r['sk']?.S).startsWith('OPEN#')).map((r) => [r['sk']?.S, r['value']?.M?.['open']?.BOOL]).sort(), 'company A: opened to staff').toEqual([['OPEN#ACTIVE', true], ['OPEN#V#000001', true]]);
        continue;
      }
      expect.soft(card!['modules']?.SS ?? [], `company ${name}: the help desk stays off`).not.toContain('help_desk');
      expect.soft(settingsOf(o, tenant).filter((r) => String(r['sk']?.S).startsWith('OPEN#')), `company ${name}: not opened to staff`).toEqual([]);
    }
    // Nothing of the two new companies is in any row of another company.
    const ours = [SHOP.tenant, FACTORY.tenant, ...[...SHOP.people, ...FACTORY.people].flatMap((x) => [x.id, ...(x.email ? [x.email] : [])])];
    const outside = rowsOutside(o, [SHOP.tenant, FACTORY.tenant]).map((r) => JSON.stringify(r));
    expect.soft(ours.filter((v) => outside.some((r) => r.includes(v))), 'no id or address of theirs in another company\'s row').toEqual([]);
    // And only the six sign-ins belong to them.
    const members = (o.tables[F.TENANTS] ?? []).filter((r) => String(r['pk']?.S).startsWith('USER#') && [SHOP.tenant, FACTORY.tenant].includes(String(r['tenant_id']?.S)));
    expect.soft(members.length, 'six sign-ins in the two new companies').toBe(6);
  });

  test('AC-12 The switch script turns the help desk on and off for a company on the test system, with a history row each time; a founding company with no list does not have it', async () => {
    const before = ['onboarding', 'recruitment'];
    const on = switchModules('on', { modules: before });
    expect(on.code, `on: ${on.said}`).toBe(0);
    expect.soft(on.modules, 'on: added, the others stay').toEqual(['help_desk', ...before].sort());
    expect.soft(on.history.map((h) => [h.from, h.to]), 'on: one history row').toEqual([[before, ['help_desk', ...before].sort()]]);
    const off = switchModules('off', on);
    expect(off.code, `off: ${off.said}`).toBe(0);
    expect.soft(off.modules, 'off: taken away, the others stay').toEqual(before);
    expect.soft(off.history.length, 'off: a second history row').toBe(2);
    const founding = switchModules('on', { modules: null, founding: true });
    expect(founding.code, `founding: ${founding.said}`).toBe(0);
    expect.soft(founding.history[0]?.from, 'a founding company with no list starts without the help desk').not.toContain('help_desk');
    expect.soft(founding.history[0]?.to, 'and has it once switched on').toContain('help_desk');
  });
});

// ================================================================================================ on the test system

test.describe('NH-459 On the test system', () => {
  test('AC-13 @pepla-dev The factory\'s employee sees Ask HR and opens it; the shop\'s employee sees nothing and is sent back; company B\'s HR sees no entry and is sent back', async ({ page, signIn }, testInfo) => {
    test.skip(!ON_DEV, 'Runs on the test system only.');
    test.skip(testInfo.project.name !== 'desktop-1280', 'Runs once.');
    test.setTimeout(5 * 60_000);
    const login = (prefix: string) => {
      const l = { email: process.env[`${prefix}_EMAIL`] ?? '', password: process.env[`${prefix}_PASSWORD`] ?? '' };
      expect(!!l.email && !!l.password, `the ${prefix} sign-in is loaded (load-e2e-logins.py)`).toBe(true);
      return l;
    };
    /** The company's modules, and the help desk's own answer when the app asks, are in. */
    const go = async (prefix: string, lands: string, asks: number | null): Promise<void> => {
      const modules = page.waitForResponse((r) => /\/v1\/company\/modules$/.test(new URL(r.url()).pathname) && r.request().method() === 'GET', { timeout: 60_000 });
      const today = asks === null ? null : page.waitForResponse((r) => /\/v1\/help-desk\/today$/.test(new URL(r.url()).pathname) && r.request().method() === 'GET', { timeout: 60_000 });
      await signIn.open();
      await signIn.signInAs(login(prefix));
      await expect(page).toHaveURL(lands, { timeout: 60_000 });
      expect((await modules).status(), `${prefix}: the modules answer`).toBe(200);
      if (today) {
        const status = (await today).status();
        expect(asks === 403 ? status === 403 : [200, 501].includes(status), `${prefix}: the help desk answers ${asks === 403 ? '403, not open' : '200 or 501, open'} (got ${status})`).toBe(true);
      }
      await page.waitForTimeout(1000);
    };
    const back = async (path: string, lands: string): Promise<void> => {
      await page.goto(path);
      await expect(page, `${path} goes back to ${lands}`).toHaveURL(lands, { timeout: 60_000 });
    };
    const next = async (p: Page) => { await signOutInApp(p); await p.context().clearCookies(); };

    await go('E2E_EMP_FACTORY', '/start', 200);
    await expect.poll(() => readMenu(page), { message: 'the factory\'s employee', timeout: 30_000 }).toEqual([ENTRY.ask, ENTRY.mine].map(({ label, route }) => ({ label, route })));
    await group(page).getByRole('link', { name: 'Ask HR', exact: true }).click();
    await expect(page).toHaveURL('/ask-hr');
    await expect(page.locator('main h1')).toHaveText('Ask HR');
    await next(page);

    await go('E2E_EMP_SHOP', '/start', 403);
    expect(await readMenu(page), 'the shop\'s employee sees nothing').toEqual([]);
    await back('/ask-hr', '/start');
    await next(page);

    await go('E2E_HR_B', '/hr', null); // NH-617: the founding company has the help desk on; company B has not
    expect(await readMenu(page), 'company B\'s HR sees no entry').toEqual([]);
    await back('/help-desk/questions', '/hr');
  });
});
