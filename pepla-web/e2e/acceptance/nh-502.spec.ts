import type { Page } from '@playwright/test';
import { CompanyFake } from './support/nh-388/company-fake';
import { SHADES, TEAL, rgb } from './support/nh-392/shades';
import { expect } from './support/fixtures';
import { P, enter, hop, signOutInApp, test, type Person } from './support/nh-459/world';
import { build, removeBuild, serve } from './support/nh-501/build';
import { calm, colours, device, differences, drawn, expectDevice, expectNoFlash, few, hold, record, recorded, tone, type Device } from './support/nh-501/look';
import {
  APPEARANCE, CHOICES, SAVED, errors, expectDeviceAndLooks, expectLooks, expectTicked, goElsewhere, group, item, mark, menu, notOnDev, openMenu, painted, pick, round,
  sameDocument, saved, signOutItem, storedNames, systemColour, ticked, type Choice,
} from './support/nh-502/choice';

/**
 * NH-502 · Light, Dark or Same as device, in the account menu. Spec: onboarding-cards/specs/NH-502.md; choices where it is silent: cards/nh-502.md.
 * Every test runs at 1280 and 390 wide with motion stopped, in the run without a server. The two tests named "on the production build" run on
 * that build; the rest on the served app. "The four people" are HR, an Administrator, a manager and an employee.
 */
const FOUR: Person[] = [P.hr, P.admin, P.manager, P.employee];
const fullName = (p: Person) => `${p.givenName} ${p.familyName}`;
/** A device, and the pick that goes against it. */
const AGAINST: Array<{ on: Device; choice: Choice; looks: Device }> = [{ on: 'light', choice: 'Dark', looks: 'dark' }, { on: 'dark', choice: 'Light', looks: 'light' }];
const other = (d: Device): Device => (d === 'light' ? 'dark' : 'light');
const siteHeader = (page: Page) => page.locator('.pp-site-header').first();

let site: Awaited<ReturnType<typeof serve>> | undefined;
const built = async (): Promise<string> => (site ??= await serve(build())).origin;
test.afterAll(async () => {
  if (site) await new Promise((ok) => { site!.server.close(ok); site!.server.closeAllConnections(); });
  site = undefined;
  removeBuild();
});

test.beforeEach(async ({ page }) => {
  test.skip(notOnDev, 'Runs in the no-backend run only: it needs the stand-ins.');
  await calm(page);
  await device(page, 'light');
});

// ================================================================ AC-1
for (const p of FOUR) {
  test(`AC-1 The account menu shows the name, Appearance with its three choices, then Sign out: ${p.label}`, async ({ w }) => {
    const { page } = w;
    await enter(w, p);
    await openMenu(page);
    const words = () => menu(page).evaluate((m) => (m as HTMLElement).innerText.split('\n').map((s) => s.trim()).filter(Boolean));
    await expect.poll(words, { message: 'the words of the menu, top to bottom' }).toEqual([fullName(p), APPEARANCE, ...CHOICES, 'Sign out']);
    expect(await ticked(page), 'at first exactly "Same as device" is ticked').toEqual({ drawn: ['Same as device'], said: ['Same as device'] });

    // Where things stand once the menu has come to rest: in order, whole, inside the window, and nothing lies over them.
    await expect(async () => {
      const at = await menu(page).evaluate((m) => {
        const box = m.getBoundingClientRect();
        return {
          menu: [box.left, box.top, innerWidth - box.right, innerHeight - box.bottom].map(Math.floor),
          cut: m.scrollHeight - m.clientHeight,
          items: [...m.querySelectorAll<HTMLElement>('[role^="menuitem"]')].map((el) => {
            const r = el.getBoundingClientRect();
            const over = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
            return { name: el.innerText.trim(), top: r.top, free: !!over && el.contains(over), cut: el.scrollWidth > el.clientWidth };
          }),
        };
      });
      expect(Math.min(...at.menu), `the whole menu is inside the window (room left, top, right, bottom: ${at.menu.join(', ')})`).toBeGreaterThanOrEqual(0);
      expect(at.cut, 'nothing in the menu has to be scrolled to').toBeLessThanOrEqual(0);
      expect(at.items.map((i) => i.name)).toEqual([...CHOICES, 'Sign out']);
      expect(at.items.filter((i) => !i.free || i.cut), 'items that are covered or cut off').toEqual([]);
      expect(at.items.map((i) => i.top), 'they stand one under the other in that order').toEqual(at.items.map((i) => i.top).sort((a, b) => a - b));
    }).toPass({ timeout: 5_000 });

    // The dividing line between the choices and Sign out.
    const last = item(page, 'Same as device');
    expect(await signOutItem(page).evaluate((out, same) => {
      for (let el: Element | null = out; el && !el.contains(same); el = el.parentElement) {
        const s = getComputedStyle(el);
        if (parseFloat(s.borderTopWidth) > 0 && s.borderTopStyle !== 'none' && el.getBoundingClientRect().top >= same!.getBoundingClientRect().bottom - 1) return true;
      }
      return false;
    }, await last.elementHandle()), 'a line stands between the choices and Sign out').toBe(true);

    await signOutItem(page).click();
    await expect(page).toHaveURL(/sign-in/);
    await expect(w.signIn.email, 'Sign out still works').toBeVisible();
  });
}

// ================================================================ AC-2
for (const p of FOUR) {
  for (const { on, choice, looks } of AGAINST) {
    test(`AC-2 ${choice} on a ${on} device turns the page ${looks} at once and stays: another page, a reload, Sign out: ${p.label}`, async ({ w }) => {
      const { page } = w;
      await device(page, on);
      await enter(w, p);
      await expectDeviceAndLooks(page, on, on, 'before the pick');
      await mark(page);
      await pick(page, choice);
      await expectDeviceAndLooks(page, on, looks, 'after the pick');
      await expectTicked(page, choice, 'after the pick');

      await goElsewhere(page, p);
      await expectLooks(page, looks, 'on another page');
      expect(await sameDocument(page), 'the pick, and the move to another page, changed the page without loading it again').toBe(true);
      await page.reload();
      await expectDeviceAndLooks(page, on, looks, 'after a reload');
      await expectTicked(page, choice, 'after a reload');

      await signOutInApp(page);
      await expect(w.signIn.email).toBeVisible();
      await expectLooks(page, looks, 'the sign-in page after Sign out');
      await page.reload();
      await expect(w.signIn.email).toBeVisible();
      await expectDeviceAndLooks(page, on, looks, 'the sign-in page after a reload');
    });
  }
}

test('AC-2 A choice does not move when the device changes, shows on the guest page, and is there for the next person on the same computer', async ({ w }) => {
  const { page } = w;
  await enter(w, P.hr);
  await pick(page, 'Dark');
  await expectDeviceAndLooks(page, 'light', 'dark', 'Dark on a light device');
  await device(page, 'dark');
  await expectDeviceAndLooks(page, 'dark', 'dark', 'the device turned dark');
  await pick(page, 'Light');
  await expectDeviceAndLooks(page, 'dark', 'light', 'Light on a dark device');
  await device(page, 'light');
  await expectDeviceAndLooks(page, 'light', 'light', 'the device turned light');
  await pick(page, 'Dark');
  await signOutInApp(page);

  await page.goto('/score');
  await expect(page.getByRole('heading', { name: 'This link could not be found.' }), 'the guest feedback page, without a link').toBeVisible();
  await expectDeviceAndLooks(page, 'light', 'dark', 'the guest page');

  await enter(w, P.employee);
  await expectDeviceAndLooks(page, 'light', 'dark', 'the next person');
  await expectTicked(page, 'Dark', 'the next person');
});

// ================================================================ AC-3
test('AC-3 With nothing picked every page follows the device, also when it changes while the page is open, and nothing is stored', async ({ w }) => {
  const { page } = w;
  await w.signIn.open();
  for (const d of ['dark', 'light'] as const) { await device(page, d); await expectDeviceAndLooks(page, d, d, `the sign-in page, the device turned ${d}`); }
  await enter(w, P.hr);
  for (const d of ['dark', 'light'] as const) { await device(page, d); await expectDeviceAndLooks(page, d, d, `a signed-in page, the device turned ${d}`); }
  await device(page, 'dark');
  await page.reload();
  await expectDeviceAndLooks(page, 'dark', 'dark', 'opened on a dark device');
  await round(page).click();
  await expect(menu(page)).toBeVisible();
  await page.keyboard.press('Escape');
  expect(await saved(page), 'no choice is stored').toBeNull();
  expect((await storedNames(page)).filter((k) => /theme|appearance|colou?r|dark|light/i.test(k)), 'nothing about light or dark is stored under another name').toEqual([]);
});

for (const { on, choice, looks } of AGAINST) {
  test(`AC-3 Same as device, picked after ${choice} on a ${on} device, follows the device again and stores nothing`, async ({ w }) => {
    const { page } = w;
    await device(page, on);
    await enter(w, P.employee);
    await pick(page, choice);
    await expectLooks(page, looks, `after ${choice}`);
    expect(await saved(page), `${choice} is stored`).toBe(choice.toLowerCase());
    await pick(page, 'Same as device');
    await expectDeviceAndLooks(page, on, on, 'after Same as device');
    expect(await saved(page), 'the stored choice is gone').toBeNull();
    await expectTicked(page, 'Same as device', 'after Same as device');
    await device(page, other(on));
    await expectDeviceAndLooks(page, other(on), other(on), 'the device changed while the page is open');
    await page.reload();
    await expectDeviceAndLooks(page, other(on), other(on), 'after a reload');
    await device(page, on);
    await expectDeviceAndLooks(page, on, on, 'the device changed back');
    await expectTicked(page, 'Same as device', 'after a reload');
  });
}

// ================================================================ AC-4 and AC-5, on the production build
type Pair = { on: Device; stored: Device | null; looks: Device };
const PAIRS: Pair[] = (['light', 'dark'] as const).flatMap((on) => ([null, 'light', 'dark'] as const).map((stored) => ({ on, stored, looks: stored ?? on })));
const words = (x: Pair) => `${x.on} device, ${x.stored === null ? 'nothing' : x.stored} chosen`;

test('AC-4 On the production build the first paint of the sign-in page has the right page colour for every device and choice, and the early dark is the design system\'s', async ({ browser }) => {
  test.setTimeout(20 * 60_000);
  const origin = await built();
  const { viewport, isMobile, hasTouch } = test.info().project.use;
  const fails: string[] = [];
  for (const x of PAIRS) {
    const context = await browser.newContext({
      viewport: viewport!, isMobile, hasTouch, colorScheme: x.on, reducedMotion: 'reduce',
      storageState: { cookies: [], origins: x.stored ? [{ origin, localStorage: [{ name: SAVED, value: x.stored }] }] : [] },
    });
    await context.route((url) => url.origin !== origin, (r) => r.abort());
    const page = await context.newPage();
    // The slow line: first neither the scripts nor the stylesheet have come, then only the scripts, then both.
    const scripts = await hold(page, /\.js$/);
    const css = await hold(page, /\.css$/);
    await page.goto(`${origin}/sign-in`, { waitUntil: 'commit' });
    await expect.poll(() => Math.min(scripts.asked(), css.asked()), { message: 'the page asked for its scripts and its stylesheet, and both are held' }).toBeGreaterThan(0);
    await page.waitForFunction(() => !!document.querySelector('app-root'));
    await expectDevice(page, x.on);
    const first = await painted(browser, page);
    scripts.release();
    await expect(page.getByLabel('Email', { exact: true }), 'the app has started, its stylesheet has not come').toBeVisible();
    const second = await painted(browser, page, 'right edge');
    css.release();
    await expect.poll(() => tone(page), { message: `${words(x)}: with the stylesheet in` }).toBe(x.looks);
    const right = await systemColour(page, x.looks);
    if (x.looks === 'dark') expect(luminance(right), 'the design system\'s dark page colour is dark').toBeLessThan(0.2);
    else expect(luminance(right), 'the design system\'s light page colour is light').toBeGreaterThan(0.9);
    if (first !== right) fails.push(`${words(x)}: the first paint is ${first}, it must be ${right}`);
    if (second !== right) fails.push(`${words(x)}: before the stylesheet the page is ${second}, it must be ${right}`);
    await context.close();
  }
  expect(fails, 'first paints with the wrong colour').toEqual([]);
});
const luminance = (c: string): number => { const [r = 0, g = 0, b = 0] = c.split(',').map(Number); return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255; };

test('AC-5 On the production build / and /trust are light from the first paint with Dark chosen, on a light and on a dark device', async ({ browser }) => {
  test.setTimeout(20 * 60_000);
  const origin = await built();
  const { viewport, isMobile, hasTouch } = test.info().project.use;
  const fails: string[] = [];
  for (const on of ['light', 'dark'] as const) {
    const context = await browser.newContext({
      viewport: viewport!, isMobile, hasTouch, colorScheme: on, reducedMotion: 'reduce',
      storageState: { cookies: [], origins: [{ origin, localStorage: [{ name: SAVED, value: 'dark' }] }] },
    });
    await context.route((url) => url.origin !== origin, (r) => r.abort());
    await calm(context);
    for (const path of ['/', '/trust']) {
      const page = await context.newPage();
      const scripts = await hold(page, /\.js$/);
      await page.goto(origin + path, { waitUntil: 'commit' });
      await expect.poll(scripts.asked).toBeGreaterThan(0);
      await expect(siteHeader(page)).toBeVisible();
      await expectDevice(page, on);
      await record(page);
      scripts.release();
      await drawn(page);
      const seen = await recorded(page);
      if (seen.some((f) => f.shows === 'site' && f.tone !== 'light')) fails.push(`${path} on a ${on} device: ${seen.map((f) => `${f.shows} ${f.tone} x${f.frames}`).join(', ')}`);
      expect(seen.some((f) => f.shows === 'site'), 'the recording saw the page').toBe(true);
      await page.close();
    }
    await context.close();
  }
  expect(fails, 'public pages that were not light in every frame').toEqual([]);
});

// ================================================================ AC-5, on the served app
for (const path of ['/', '/trust']) {
  test(`AC-5 ${path} has the same colours whatever was picked in the menu`, async ({ w }) => {
    test.setTimeout(120_000);
    const { page } = w;
    await page.goto(path);
    await drawn(page);
    const plain = await colours(page);
    await enter(w, P.hr);
    await pick(page, 'Dark');
    await expectLooks(page, 'dark', 'the app');
    for (const on of ['light', 'dark'] as const) {
      await device(page, on);
      await page.goto(path);
      await drawn(page);
      await expectDevice(page, on);
      expect(await tone(page), `${path} on a ${on} device, Dark picked`).toBe('light');
      expect(few(differences(plain, await colours(page))), `things on ${path} whose colours differ on a ${on} device with Dark picked`).toEqual({ count: 0, first: [] });
    }
    expect(await saved(page), 'the visit did not touch the stored choice').toBe('dark');
  });
}

test('AC-5 With Dark picked on a light device, from the app to / and back is dark, light, dark in every frame', async ({ w }) => {
  const { page } = w;
  await enter(w, P.hr);
  await pick(page, 'Dark');
  await expectDeviceAndLooks(page, 'light', 'dark', 'the app');
  await record(page);
  await hop(page, '/');
  await expect(siteHeader(page)).toBeVisible();
  expect.soft(await tone(page), '/').toBe('light');
  await page.goBack();
  await expect(siteHeader(page)).toHaveCount(0);
  await expectLooks(page, 'dark', 'the app after Back');
  expectNoFlash(await recorded(page), ['app', 'site', 'app']);
  await expectTicked(page, 'Dark', 'after the visit');
});

test('AC-5 With Light picked on a dark device, / and the app after it are both light', async ({ w }) => {
  const { page } = w;
  await device(page, 'dark');
  await enter(w, P.hr);
  await pick(page, 'Light');
  await hop(page, '/');
  await expect(siteHeader(page)).toBeVisible();
  expect(await tone(page), '/').toBe('light');
  await page.goBack();
  await expect(siteHeader(page)).toHaveCount(0);
  await expectDeviceAndLooks(page, 'dark', 'light', 'the app after Back');
});

// ================================================================ AC-6
/** The top bar, and a main button and a link drawn the way the design system draws them. */
const branded = (page: Page) => page.evaluate(() => {
  const host = document.querySelector('main');
  const nav = document.querySelector('pp-top-navigation');
  if (!host || !nav) return null; // the page is still loading
  const b = document.createElement('button'); b.className = 'pp-button pp-button--primary'; b.textContent = 'probe';
  const a = document.createElement('a'); a.className = 'pp-link'; a.href = '#probe'; a.textContent = 'probe';
  host.append(b, a);
  const bar = getComputedStyle(nav);
  const out = { bar: bar.backgroundColor, words: bar.color, button: getComputedStyle(b).backgroundColor, link: getComputedStyle(a).color };
  b.remove(); a.remove();
  return out;
});
const shades = SHADES[TEAL]!;
/** In light the link is the bold shade, in dark the hovered one (NH-392, D-392.15). */
const COMPANY: Record<Device, Awaited<ReturnType<typeof branded>>> = {
  light: { bar: rgb(shades.light['header']!), words: rgb(shades.light['header_text']!), button: rgb(shades.light['bold']!), link: rgb(shades.light['bold']!) },
  dark: { bar: rgb(shades.dark['header']!), words: rgb(shades.dark['header_text']!), button: rgb(shades.dark['bold']!), link: rgb(shades.dark['hovered']!) },
};
for (const p of FOUR) {
  test(`AC-6 The company colour is in its dark shades with Dark on a light device, and in its light shades with Light on a dark one: ${p.label}`, async ({ w }) => {
    const { page } = w;
    (w.company as CompanyFake).answers.A = { ...w.company.answers.A, colour: shades } as CompanyFake['answers']['A'];
    await enter(w, p);
    const shows = (d: Device, say: string) => expect.poll(() => branded(page), { message: say }).toEqual(COMPANY[d]);
    await shows('light', 'nothing picked, a light device');
    await pick(page, 'Dark');
    await expectDevice(page, 'light');
    await shows('dark', 'Dark on a light device');
    await page.reload();
    await shows('dark', 'Dark on a light device, after a reload');
    await device(page, 'dark');
    await pick(page, 'Light');
    await expectDevice(page, 'dark');
    await shows('light', 'Light on a dark device');
    await page.reload();
    await shows('light', 'Light on a dark device, after a reload');
  });
}

// ================================================================ AC-7
for (const p of FOUR) {
  test(`AC-7 With the keyboard: the arrows reach every item, Enter picks, Escape closes, and the choices are said as one of several named Appearance: ${p.label}`, async ({ w }) => {
    const { page } = w;
    await enter(w, p);
    await round(page).focus();
    await page.keyboard.press('Enter');
    await expect(menu(page)).toBeVisible();
    await expect(item(page, 'Light'), 'the menu opens with the keyboard on its first item').toBeFocused();
    const all = [item(page, 'Light'), item(page, 'Dark'), item(page, 'Same as device'), signOutItem(page)];
    for (const next of [all[1]!, all[2]!, all[3]!, all[0]!]) { await page.keyboard.press('ArrowDown'); await expect(next, 'the down arrow goes to the next item, and round').toBeFocused(); }
    for (const next of [all[3]!, all[2]!, all[1]!, all[0]!]) { await page.keyboard.press('ArrowUp'); await expect(next, 'the up arrow goes the other way').toBeFocused(); }

    await expect(group(page).getByRole('menuitemradio'), 'three choices in the group named Appearance').toHaveText([...CHOICES]);
    await expect(group(page).getByRole('menuitem'), 'Sign out is not one of them').toHaveCount(0);
    for (const c of CHOICES) await expect(item(page, c), `${c}: said as ${c === 'Same as device' ? '' : 'not '}checked`).toHaveAttribute('aria-checked', String(c === 'Same as device'));

    await page.keyboard.press('ArrowDown');
    await expect(all[1]!).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(menu(page), 'Enter picks and closes the menu').toHaveCount(0);
    await expect(round(page), 'after a pick the focus is on the round button').toBeFocused();
    await expectDeviceAndLooks(page, 'light', 'dark', 'after Enter on Dark');

    await page.keyboard.press('Enter');
    await expect(menu(page)).toBeVisible();
    for (const c of CHOICES) await expect(item(page, c), `${c}: after the pick`).toHaveAttribute('aria-checked', String(c === 'Dark'));
    await expect(item(page, 'Light')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(menu(page), 'Escape closes the menu').toHaveCount(0);
    await expect(round(page), 'after Escape the focus is on the round button').toBeFocused();
    await expectLooks(page, 'dark', 'Escape changed nothing');
  });
}

// ================================================================ AC-8
test('AC-8 A pick in one tab changes the other open tabs with no reload, the sign-in page too; an open public page stays light', async ({ w, context }) => {
  test.setTimeout(120_000);
  const { page } = w;
  const tab = async (path: string): Promise<Page> => {
    const t = await context.newPage();
    await calm(t);
    await device(t, 'light');
    await t.goto(path);
    return t;
  };
  // Opened before anyone signs in, so it stays the sign-in page.
  const signInTab = await tab('/sign-in');
  await expect(signInTab.getByLabel('Email', { exact: true })).toBeVisible();
  await enter(w, P.hr);
  const appTab = await tab('/hr');
  await expect(appTab.locator('main h1').first()).toBeVisible();
  const siteTab = await tab('/trust');
  await drawn(siteTab);
  for (const t of [signInTab, appTab, siteTab]) await mark(t);
  await record(siteTab);
  const all = async (want: Device, say: string) => {
    await expectLooks(page, want, `${say}: this tab`);
    await expectLooks(appTab, want, `${say}: another signed-in tab`);
    await expect(signInTab.getByLabel('Email', { exact: true })).toBeVisible();
    await expectLooks(signInTab, want, `${say}: a tab on the sign-in page`);
    expect(await tone(siteTab), `${say}: a tab on a public page`).toBe('light');
  };
  await pick(page, 'Dark');
  await all('dark', 'Dark');
  await expectTicked(appTab, 'Dark', 'the menu of the other tab');
  await pick(appTab, 'Light');
  await all('light', 'Light, picked in the other tab');
  await pick(page, 'Dark');
  await all('dark', 'Dark again');
  await pick(page, 'Same as device');
  await all('light', 'Same as device');
  await expectTicked(appTab, 'Same as device', 'the menu of the other tab');
  await pick(page, 'Dark');
  await all('dark', 'Dark once more');
  expect((await recorded(siteTab)).filter((f) => f.tone !== 'light'), 'the public page was light in every frame').toEqual([]);
  await hop(siteTab, '/hr');
  await expect(siteTab.locator('main h1').first()).toBeVisible();
  await expectLooks(siteTab, 'dark', 'the public tab once it goes to the app');
  for (const t of [signInTab, appTab, siteTab]) expect(await sameDocument(t), 'no tab was loaded again').toBe(true);

  // Everything the browser stored is cleared in one go.
  await page.evaluate(() => localStorage.clear());
  await expectLooks(signInTab, 'light', 'a full clear in another tab: the sign-in page');
});

// ================================================================ AC-9
const BLOCKED = 'nh-502: storage is blocked';
for (const how of ['reading and writing', 'writing'] as const) {
  test(`AC-9 With ${how} the choice blocked, a pick changes the page, lasts until a reload, and no error reaches the page`, async ({ w }) => {
    const { page } = w;
    // Only the choice's own name is blocked: the sign-in keeps its session in the same storage.
    await page.addInitScript(({ name, read, message }) => {
      const block = (method: 'getItem' | 'setItem' | 'removeItem') => {
        const real = Storage.prototype[method] as (...a: string[]) => unknown;
        (Storage.prototype as unknown as Record<string, unknown>)[method] = function (this: Storage, ...a: string[]) { if (a[0] === name) throw new DOMException(message, 'SecurityError'); return real.apply(this, a); };
      };
      block('setItem'); block('removeItem');
      if (read) block('getItem');
    }, { name: SAVED, read: how !== 'writing', message: BLOCKED });
    const seen = errors(page);
    await enter(w, P.hr);
    await expectLooks(page, 'light', 'the app opens');
    for (const [c, want] of [['Dark', 'dark'], ['Light', 'light'], ['Dark', 'dark']] as Array<[Choice, Device]>) { await pick(page, c); await expectLooks(page, want, `after ${c}`); await expectTicked(page, c, `after ${c}`); }
    await goElsewhere(page, P.hr);
    await expectLooks(page, 'dark', 'on another page');
    await pick(page, 'Same as device');
    await expectDeviceAndLooks(page, 'light', 'light', 'after Same as device');
    await pick(page, 'Dark');
    await page.reload();
    await expectDeviceAndLooks(page, 'light', 'light', 'after a reload it follows the device again');
    await expectTicked(page, 'Same as device', 'after a reload');
    expect(seen, 'errors on the page').toEqual([]);
  });
}

test('AC-9 With all storage blocked the sign-in page opens, follows the device, and no error reaches the page', async ({ w }) => {
  const { page } = w;
  await page.addInitScript((message) => {
    for (const name of ['localStorage', 'sessionStorage']) Object.defineProperty(window, name, { configurable: true, get() { throw new DOMException(message, 'SecurityError'); } });
  }, BLOCKED);
  const seen = errors(page);
  await device(page, 'dark');
  await w.signIn.open();
  await expectDeviceAndLooks(page, 'dark', 'dark', 'on a dark device');
  await device(page, 'light');
  await expectDeviceAndLooks(page, 'light', 'light', 'on a light device');
  expect(seen, 'errors on the page').toEqual([]);
});

test('AC-9 A stored value that is neither Light nor Dark acts as Same as device', async ({ w }) => {
  test.setTimeout(120_000);
  const { page } = w;
  await enter(w, P.hr);
  const seen = errors(page);
  for (const value of ['', 'DARK', 'device', 'blue', '{"theme":"dark"}']) {
    await page.evaluate(([k, v]) => localStorage.setItem(k!, v!), [SAVED, value]);
    for (const d of ['dark', 'light'] as const) {
      await device(page, d);
      await page.reload();
      await expectDeviceAndLooks(page, d, d, `"${value}" stored, a ${d} device`);
    }
    await expectTicked(page, 'Same as device', `"${value}" stored`);
  }
  expect(seen, 'errors on the page').toEqual([]);
});
