import { readFileSync } from 'node:fs';
import type { Server } from 'node:http';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { ON_DEV } from './support/fixtures';
import { WHO, enter, expect, test } from './support/rec-ui/harness';
import { SHELL, build, drawnAddresses, removeBuild, serve } from './support/nh-501/build';
import { calm, colours, contrast, device, differences, drawn, expectDevice, expectNoFlash, few, hold, moveTo, record, recorded, tone } from './support/nh-501/look';

/**
 * NH-501 · The public site stays light on a device set to dark; the sign-in and signed-in pages keep following the device. See cards/nh-501.md.
 * Every test runs at 1280 and 390 wide, with motion stopped. AC-3 and the first AC-5 test run on the production build; the rest on the served app.
 */

/** Every kind of public page: the landing page and its older address, the Learn more pages, an address nobody made, and the forms gallery. */
const SITE_PAGES = ['/', '/Home', '/product/recruitment', '/product/onboarding', '/product/compliance', '/product/leave', '/trust', '/platform', '/no-such-page', '/dev/site-forms'];

let site: { server: Server; origin: string } | undefined;
async function built(): Promise<string> {
  if (!site) site = await serve(build());
  return site.origin;
}
test.afterAll(async () => {
  if (site) await new Promise((ok) => { site!.server.close(ok); site!.server.closeAllConnections(); });
  site = undefined;
  removeBuild();
});

const signInHeading = (page: Page) => page.getByRole('heading', { name: 'Sign in', exact: true });
const siteHeader = (page: Page) => page.locator('.pp-site-header').first();

test.describe('NH-501 The public site stays light', () => {
  test.beforeEach(async ({ page }) => {
    test.skip(ON_DEV, 'Runs in the no-backend run only.');
    await calm(page);
  });

  // ================================================================ AC-1
  for (const path of SITE_PAGES) {
    test(`AC-1 ${path} has the same colours on a dark device as on a light one`, async ({ page }) => {
      test.setTimeout(120_000);
      await device(page, 'light');
      await page.goto(path);
      await drawn(page);
      const light = await colours(page);
      expect(await tone(page), 'on a light device the page is light').toBe('light');

      await device(page, 'dark');
      await page.goto(path);
      await drawn(page);
      await expectDevice(page, 'dark');
      await expect(siteHeader(page), 'a public page is on screen').toBeVisible();
      const dark = await colours(page);
      expect(await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme), 'the colour scheme of the page').toBe('light');
      expect(few(differences(light, dark)), 'things on the page whose colours differ on a dark device').toEqual({ count: 0, first: [] });
    });
  }

  // ================================================================ AC-2
  test('AC-2 On a dark device the words of the announcement bar on / have a contrast of at least 4.5 to 1', async ({ page }) => {
    await device(page, 'dark');
    await page.goto('/');
    await drawn(page);
    await expectDevice(page, 'dark');
    const bar = page.getByText('Naleko People is open for pilot companies.').first();
    await expect(bar).toBeVisible();
    expect(await bar.evaluate(contrast), 'the sentence').toBeGreaterThanOrEqual(4.5);
    expect(await bar.getByRole('link').evaluate(contrast), 'the link in the bar').toBeGreaterThanOrEqual(4.5);
  });

  // ================================================================ AC-3, on the production build
  test('AC-3 Every page the build draws ahead of time is light on a dark device before any script runs, and the empty app shell is not marked', async ({ browser }) => {
    test.setTimeout(20 * 60_000);
    const origin = await built();
    const pages = drawnAddresses(build());
    expect(pages, 'the build draws the landing page and the Learn more pages').toEqual(expect.arrayContaining(['/', '/product/recruitment', '/trust']));
    const { viewport, isMobile, hasTouch } = test.info().project.use;
    const open = async (scheme: 'light' | 'dark') => {
      const context = await browser.newContext({ viewport: viewport!, isMobile, hasTouch, colorScheme: scheme, reducedMotion: 'reduce', javaScriptEnabled: false });
      await context.route((url) => url.origin !== origin, (r) => r.abort());
      return context.newPage();
    };
    const [light, dark] = [await open('light'), await open('dark')];
    const fails: string[] = [];
    for (const path of pages) {
      await light.goto(origin + path);
      await dark.goto(origin + path);
      await expectDevice(dark, 'dark');
      await expect(dark.locator('h1').first()).toBeVisible();
      const scheme = await dark.evaluate(() => getComputedStyle(document.documentElement).colorScheme);
      const d = few(differences(await colours(light), await colours(dark)));
      if (scheme !== 'light' || d.count) fails.push(`${path}: colour scheme ${scheme}, ${d.count} things differ: ${d.first.join(' | ')}`);
    }
    expect(fails, 'pages that are not light before the scripts run').toEqual([]);

    const shell = await dark.goto(`${origin}/sign-in`);
    expect(await shell!.text(), 'an app address gets the empty shell').toBe(readFileSync(join(build(), SHELL), 'utf8'));
    expect(await dark.locator('html[data-theme], body[data-theme], body [data-theme]').count(), 'marks in the empty shell').toBe(0);
    expect(await dark.evaluate(() => getComputedStyle(document.documentElement).colorScheme), 'the empty shell follows the device').toBe('dark');
    await light.context().close();
    await dark.context().close();
  });

  // ================================================================ AC-5, on the production build
  test('AC-5 On a dark device / then Log in, Back and Forward is light, dark, light, dark, starting from the page the build drew ahead of time', async ({ page }) => {
    test.setTimeout(20 * 60_000);
    const origin = await built();
    await device(page, 'dark');
    await page.goto(`${origin}/`);
    await drawn(page);
    await expectDevice(page, 'dark');
    expect.soft(await tone(page), '/').toBe('light');
    await record(page);
    await page.locator('a[href="/sign-in"]:visible').first().click();
    await expect(signInHeading(page)).toBeVisible();
    expect.soft(await tone(page), 'the sign-in page after Log in').toBe('dark');
    await page.goBack();
    await expect(siteHeader(page)).toBeVisible();
    expect.soft(await tone(page), '/ after Back').toBe('light');
    await page.goForward();
    await expect(signInHeading(page)).toBeVisible();
    expect.soft(await tone(page), 'the sign-in page after Forward').toBe('dark');
    expectNoFlash(await recorded(page), ['site', 'app', 'site', 'app']);
  });

  // ================================================================ AC-4
  test('AC-4 The sign-in page opened directly is dark on a dark device and light on a light one', async ({ page }) => {
    for (const scheme of ['dark', 'light'] as const) {
      await device(page, scheme);
      await page.goto('/sign-in');
      await expect(signInHeading(page)).toBeVisible();
      await expectDevice(page, scheme);
      expect(await tone(page), `on a ${scheme} device`).toBe(scheme);
      const [words, behind] = await signInHeading(page).evaluate(lightness);
      expect(words! > behind!, `on a ${scheme} device the heading is ${scheme === 'dark' ? 'lighter' : 'darker'} than what is behind it`).toBe(scheme === 'dark');
    }
  });

  test('AC-4 A signed-in HR page is dark on a dark device and light on a light one', async ({ page, signIn, cognito, modules, hire }) => {
    await device(page, 'dark');
    await enter(page, signIn, cognito, modules, hire, WHO.hrNoTickA);
    const heading = page.locator('main h1').first();
    for (const scheme of ['dark', 'light'] as const) {
      await device(page, scheme);
      await page.goto('/hr');
      await expect(heading).toBeVisible();
      await expectDevice(page, scheme);
      expect(await tone(page), `on a ${scheme} device`).toBe(scheme);
      const [words, behind] = await heading.evaluate(lightness);
      expect(words! > behind!, `on a ${scheme} device the heading is ${scheme === 'dark' ? 'lighter' : 'darker'} than what is behind it`).toBe(scheme === 'dark');
    }
  });

  // ================================================================ AC-5, moves
  test('AC-5 On a dark device a signed-in page, then /, Back and Forward is dark, light, dark, light, and the signed-in page stays dark while the site stylesheet is slow', async ({ page, signIn, cognito, modules, hire }) => {
    await device(page, 'dark');
    await enter(page, signIn, cognito, modules, hire, WHO.hrNoTickA);
    await expectDevice(page, 'dark');
    const heading = page.locator('main h1').first();
    const css = await hold(page, /\/site[^/]*\.css$/);
    await record(page);
    await moveTo(page, '/');
    await expect.poll(css.asked, { message: 'the site stylesheet is asked for' }).toBeGreaterThan(0);
    await page.waitForTimeout(1_200); // the page waits up to 4 s for the stylesheet; the old page is still there
    await expect(heading, 'the signed-in page is still on screen').toBeVisible();
    await expect(siteHeader(page)).toHaveCount(0);
    expect.soft(await tone(page), 'the signed-in page while the stylesheet is on its way').toBe('dark');
    css.release();
    await expect(siteHeader(page)).toBeVisible();
    expect.soft(await tone(page), '/').toBe('light');
    await page.goBack();
    await expect(page).toHaveURL('/hr');
    await expect(siteHeader(page)).toHaveCount(0);
    await expect(heading).toBeVisible();
    expect.soft(await tone(page), 'the signed-in page after Back').toBe('dark');
    await page.goForward();
    await expect(siteHeader(page)).toBeVisible();
    expect.soft(await tone(page), '/ after Forward').toBe('light');
    expectNoFlash(await recorded(page), ['app', 'site', 'app', 'site']);
  });

  test('AC-5 On a dark device the sign-in page stays dark while the site stylesheet is slow, then the site page is light', async ({ page }) => {
    await device(page, 'dark');
    await page.goto('/sign-in');
    await expect(signInHeading(page)).toBeVisible();
    await expectDevice(page, 'dark');
    const css = await hold(page, /\/site[^/]*\.css$/);
    await record(page);
    await moveTo(page, '/trust');
    await expect.poll(css.asked, { message: 'the site stylesheet is asked for' }).toBeGreaterThan(0);
    await page.waitForTimeout(1_200);
    await expect(signInHeading(page), 'the sign-in page is still on screen').toBeVisible();
    css.release();
    await expect(siteHeader(page)).toBeVisible();
    expect.soft(await tone(page), '/trust').toBe('light');
    expectNoFlash(await recorded(page), ['app', 'site']);
  });

  test('AC-5 On a dark device / stays light while the sign-in page is slow to arrive', async ({ page }) => {
    await device(page, 'dark');
    await page.goto('/');
    await drawn(page);
    await expectDevice(page, 'dark');
    const scripts = await hold(page, /\.js$/);
    await record(page);
    await page.locator('a[href="/sign-in"]:visible').first().click();
    await expect.poll(scripts.asked, { message: 'the sign-in page is asked for' }).toBeGreaterThan(0);
    await page.waitForTimeout(1_200);
    await expect(siteHeader(page), 'the landing page is still on screen').toBeVisible();
    scripts.release();
    await expect(signInHeading(page)).toBeVisible();
    expect.soft(await tone(page), 'the sign-in page').toBe('dark');
    expectNoFlash(await recorded(page), ['site', 'app']);
  });

  // ================================================================ AC-6
  test('AC-6 Switching the device to dark while / is open changes no colour on it', async ({ page }) => {
    await device(page, 'light');
    await page.goto('/');
    await drawn(page);
    const before = await colours(page);
    await device(page, 'dark');
    await expectDevice(page, 'dark');
    expect(few(differences(before, await colours(page))), 'things on the page that changed colour').toEqual({ count: 0, first: [] });
  });

  test('AC-6 Switching the device to dark while the sign-in page is open turns it dark', async ({ page }) => {
    await device(page, 'light');
    await page.goto('/sign-in');
    await expect(signInHeading(page)).toBeVisible();
    expect(await tone(page), 'before').toBe('light');
    await device(page, 'dark');
    await expectDevice(page, 'dark');
    await expect.poll(() => tone(page), { message: 'after' }).toBe('dark');
  });
});

/** How light an element's words are, and how light the first solid colour behind them is (0 to 1). */
function lightness(el: Element): number[] {
  const parts = (c: string) => (c.match(/[\d.]+/g) ?? []).map(Number);
  const lum = ([r = 0, g = 0, b = 0]: number[]) => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  let behind: Element | null = el;
  while (behind && (parts(getComputedStyle(behind).backgroundColor)[3] ?? 1) === 0) behind = behind.parentElement;
  return [lum(parts(getComputedStyle(el).color)), behind ? lum(parts(getComputedStyle(behind).backgroundColor)) : -1];
}
