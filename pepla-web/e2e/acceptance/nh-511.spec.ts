import type { Locator, Page } from '@playwright/test';
import { ON_DEV, avatarButton, expect } from './support/fixtures';
import { P, enter as enterDesk, hop, test as deskBase, type World } from './support/nh-459/world';
import { AnswersFake } from './support/nh-461/desk-fake';
import { showStage } from './support/ang-01/gallery';
import { enter as enterHire } from './support/rec-ui/harness';
import { FLAGS, P as HIRE, main, rows, seedTiles, test as hireTest } from './support/rec-ui-05/flags-fake';

/**
 * NH-511, lock nh-511: a menu opens fully on the screen, on a phone too. Spec: onboarding-cards/specs/NH-511.md. Card notes: cards/nh-511.md.
 * Company answers (Add), a role's board and Today's flags, because the fix belongs in the menu part they share. Stand-ins only: no backend, no AI.
 * Boxes are measured: Playwright's toBeVisible() and click() both pass on a menu that is half off the screen.
 */
type Desk = { w: World; page: Page; api: AnswersFake };
const deskTest = deskBase.extend<{ d: Desk }>({
  d: async ({ w, page, context }, use) => {
    if (ON_DEV) return use(null as unknown as Desk);
    const api = new AnswersFake();
    await api.install(context);
    await enterDesk(w, P.hr);
    await use({ w, page, api });
  },
});
const standInsOnly = () => { deskTest.skip(ON_DEV, 'Runs in the no-backend run only: it needs the stand-ins.'); };
const phone = () => deskTest.info().project.name === 'phone-390';

const HOME = '/help-desk/answers';
const CHOICES = [['Question and answer', `${HOME}/new/question`], ['Write an article', `${HOME}/new/article`], ['Add a link', `${HOME}/new/link`]] as const;

// ---------------------------------------------------------------- measuring
type Box = { left: number; top: number; right: number; bottom: number };
const boxOf = (l: Locator): Promise<Box> => l.evaluate((e) => { const { left, top, right, bottom } = e.getBoundingClientRect(); return { left, top, right, bottom }; });
/** Where the words themselves are drawn, not the element around them. */
const wordsOf = (l: Locator): Promise<Box> => l.evaluate((e) => { const r = document.createRange(); r.selectNodeContents(e); const { left, top, right, bottom } = r.getBoundingClientRect(); return { left, top, right, bottom }; });
const openMenu = (page: Page): Locator => page.getByRole('menu');
const items = (page: Page): Locator => openMenu(page).getByRole('menuitem').or(openMenu(page).getByRole('menuitemradio'));

/** The menu has stopped moving: nothing on it is still animating, and its box is the same for 10 frames. */
async function still(page: Page): Promise<void> {
  await expect(openMenu(page), 'one menu is open').toHaveCount(1);
  await openMenu(page).evaluate(async (menu) => {
    await Promise.all(menu.getAnimations({ subtree: true }).map((a) => a.finished.catch(() => undefined)));
    const at = () => { const r = menu.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom].join(); };
    for (let last = at(), same = 0, frames = 0; same < 10 && frames < 300; frames++) {
      await new Promise(requestAnimationFrame);
      const now = at();
      same = now === last ? same + 1 : 0;
      last = now;
    }
  });
}
async function open(page: Page, button: Locator): Promise<void> {
  await button.click();
  await still(page);
}
function inside(b: Box, screen: { width: number; height: number }, what: string): void {
  expect.soft(b.left, `${what}: left edge on the screen`).toBeGreaterThanOrEqual(-0.5);
  expect.soft(b.top, `${what}: top edge on the screen`).toBeGreaterThanOrEqual(-0.5);
  expect.soft(b.right, `${what}: right edge on the screen`).toBeLessThanOrEqual(screen.width + 0.5);
  expect.soft(b.bottom, `${what}: bottom edge on the screen`).toBeLessThanOrEqual(screen.height + 0.5);
}
/** "Fully on screen" (spec): the menu's box and every choice's box. */
async function onScreen(page: Page, what: string): Promise<void> {
  const screen = page.viewportSize()!;
  inside(await boxOf(openMenu(page)), screen, `${what}, the menu`);
  const all = await items(page).all();
  expect(all.length, `${what}: the menu has choices`).toBeGreaterThan(0);
  for (const i of all) inside(await boxOf(i), screen, `${what}, "${(await i.innerText()).trim()}"`);
}
const near = (a: number, b: number, what: string): void => { expect.soft(Math.abs(a - b), `${what} (${a} and ${b})`).toBeLessThanOrEqual(1); };
async function close(page: Page): Promise<void> {
  await page.keyboard.press('Escape');
  await expect(openMenu(page)).toHaveCount(0);
}

// ---------------------------------------------------------------- the screens
const add = (page: Page): Locator => page.locator('main').getByRole('button', { name: 'Add', exact: true });
/** Company answers with a full page of eight, so a phone has something to scroll. */
async function answers({ page, api }: Desk): Promise<void> {
  if (!api.items.length) for (let i = 1; i <= 9; i++) api.add({ title: `Shift rule ${i}` });
  await hop(page, HOME);
  await expect(page.locator('main table tbody tr')).toHaveCount(8);
  await expect(add(page)).toBeVisible();
}
async function board(page: Page): Promise<void> {
  await page.goto('/hire/pipeline?role=role-fleet&view=board');
  await expect(page.locator('main h1').first()).toHaveText('Fleet controller');
  await expect(main(page).locator('.pp-pipeline').first()).toBeVisible();
}
const flagMore = (row: Locator): Locator => row.getByRole('button', { name: 'More actions', exact: true });

// ---------------------------------------------------------------- Company answers
deskTest.describe('NH-511 Company answers', () => {
  deskTest.beforeEach(standInsOnly);

  deskTest('AC-1 The Add menu is fully on the screen with its three choices, none cut short; on a phone it starts where Add starts, also at 320 and 360 wide', async ({ d }) => {
    const { page } = d;
    await answers(d);
    const height = page.viewportSize()!.height;
    for (const width of phone() ? [390, 320, 360] : [1280]) {
      await page.setViewportSize({ width, height });
      await open(page, add(page));
      const at = `${width} wide`;
      // Child lock nh-511.1 (NH-464, HD-07): a fourth choice, "Upload a spreadsheet", below the three; AC-2 still judges the three that open a new answer.
      expect.soft((await items(page).allInnerTexts()).map((t) => t.trim()), `${at}: the choices`).toEqual([...CHOICES.map(([name]) => name), 'Upload a spreadsheet']);
      await onScreen(page, at);
      for (const i of await items(page).all()) {
        const words = await wordsOf(i);
        const own = await boxOf(i);
        const name = (await i.innerText()).trim();
        expect.soft(words.left >= own.left - 0.5 && words.right <= own.right + 0.5 && words.top >= own.top - 0.5 && words.bottom <= own.bottom + 0.5, `${at}: the words "${name}" fit in their choice`).toBe(true);
        expect.soft(await i.evaluate((e) => [e, ...e.querySelectorAll('span')].some((x) => getComputedStyle(x).display !== 'inline' && x.scrollWidth > x.clientWidth + 1)), `${at}: "${name}" is cut short`).toBe(false);
      }
      if (phone()) near((await boxOf(openMenu(page))).left, (await boxOf(add(page))).left, `${at}: the menu starts where Add starts`);
      await close(page);
    }
  });

  deskTest('AC-2 Each choice opens its page when it is tapped or clicked at the start of its words', async ({ d }) => {
    const { page } = d;
    for (const [name, path] of CHOICES) {
      await answers(d);
      await open(page, add(page));
      const words = await wordsOf(items(page).filter({ hasText: name }));
      const x = words.left + 3;
      const y = (words.top + words.bottom) / 2;
      expect(x, `the start of "${name}" is on the screen`).toBeGreaterThan(0);
      if (phone()) await page.touchscreen.tap(x, y);
      else await page.mouse.click(x, y);
      await expect(page, `"${name}" opens its page`).toHaveURL((u) => u.pathname === path);
      await expect(page.locator('main h1:not([data-before])')).toHaveText(name);
    }
  });

  deskTest('AC-4 Menus that were right do not move: Your account at both widths, and Add at 1280, hang below their button with the right edges in line', async ({ d }) => {
    const { page } = d;
    await answers(d);
    const menus: Array<[string, Locator]> = [['Your account', avatarButton(page)], ...(phone() ? [] : [['Add', add(page)] as [string, Locator]])];
    for (const [name, button] of menus) {
      await open(page, button);
      const menu = await boxOf(openMenu(page));
      const b = await boxOf(button);
      near(menu.right, b.right, `${name}: the right edges`);
      expect.soft(menu.top, `${name}: the menu is below its button`).toBeGreaterThanOrEqual(b.bottom);
      await onScreen(page, name);
      await close(page);
    }
  });

  deskTest('AC-5 Keyboard: opening Add puts the focus on the first choice, and Escape closes the menu and puts it back on Add', async ({ d }) => {
    const { page } = d;
    await answers(d);
    await add(page).focus();
    await page.keyboard.press('Enter');
    await still(page);
    await expect(items(page).first()).toBeFocused();
    await expect(items(page).first()).toHaveText(CHOICES[0][0]);
    await page.keyboard.press('Escape');
    await expect(openMenu(page)).toHaveCount(0);
    await expect(add(page)).toBeFocused();
  });

  deskTest('AC-6 On a phone an open menu stays under its button while the page scrolls', async ({ d }) => {
    deskTest.skip(!phone(), 'Phone only: the spec asks for this at 390.');
    const { page } = d;
    await answers(d);
    await open(page, add(page));
    const before = await boxOf(add(page));
    near((await boxOf(openMenu(page))).top, before.bottom + 4, 'before the scroll: 4 px under Add');
    await page.evaluate(() => window.scrollBy({ top: 400, behavior: 'instant' }));
    await expect.poll(async () => Math.round(before.top - (await boxOf(add(page))).top), { message: 'the page scrolled 400 px' }).toBe(400);
    await still(page);
    near((await boxOf(openMenu(page))).top, (await boxOf(add(page))).bottom + 4, 'after the scroll: still 4 px under Add');
  });
});

// ---------------------------------------------------------------- the other menus made by the same part
hireTest.describe('NH-511 Recruitment', () => {
  hireTest.beforeEach(standInsOnly);

  hireTest('AC-3 A role\'s "More actions" on its board is fully on the screen', async ({ page, signIn, cognito, modules, hire }) => {
    await enterHire(page, signIn, cognito, modules, hire, HIRE.recruiter);
    await board(page);
    await open(page, main(page).getByRole('button', { name: 'More actions for Fleet controller', exact: true }));
    await expect(items(page).filter({ hasText: 'Close role' })).toHaveCount(1);
    await onScreen(page, 'the role');
  });

  hireTest('AC-3 "More actions" on each flag on Today is fully on the screen; AC-4 at 1280 its right edge is in line with its button\'s', async ({ page, signIn, cognito, modules, hire, flags }) => {
    flags!.tiles = seedTiles();
    await enterHire(page, signIn, cognito, modules, hire, HIRE.recruiter);
    await expect(rows(page).first()).toBeVisible();
    const all = main(page).getByRole('button', { name: /^View all \d+$/ });
    if (await all.count()) await all.first().click();
    await expect(rows(page)).toHaveCount(FLAGS.length);
    for (const [n, row] of (await rows(page).all()).entries()) {
      await open(page, flagMore(row));
      await onScreen(page, `flag ${n + 1}`);
      if (!phone()) near((await boxOf(openMenu(page))).right, (await boxOf(flagMore(row))).right, `flag ${n + 1}: the right edges`);
      await close(page);
    }
  });

  hireTest('AC-4 At 1280 a candidate card\'s "More actions" does not move: its right edge is in line with its button\'s', async ({ page, signIn, cognito, modules, hire }) => {
    hireTest.skip(phone(), 'Desktop only: the spec asks for this at 1280.');
    await enterHire(page, signIn, cognito, modules, hire, HIRE.recruiter);
    await board(page);
    await showStage(main(page), 'Applied');
    const more = main(page).getByRole('button', { name: 'More actions for Amahle', exact: true });
    await open(page, more);
    near((await boxOf(openMenu(page))).right, (await boxOf(more)).right, 'the right edges');
    await onScreen(page, 'the candidate card');
  });
});
