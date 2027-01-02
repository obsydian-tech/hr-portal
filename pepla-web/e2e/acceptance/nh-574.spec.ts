import type { Page } from '@playwright/test';
import { ON_DEV, expect } from './support/fixtures';
import { ChatFake } from './support/chat-01/chat-fake';
import { ChatsFake, chatId } from './support/chat-14/chats-fake';
import { LONG_NAME } from './support/nh-388/company-fake';
import { LOGO_HOST, PICTURE, hexId, logoOf, png } from './support/nh-393-page/logo-fake';
import { W as PAUSED_WORDS } from './support/nh-395-page/world';
import { hop, signedOut, test as base, type Person } from './support/nh-459/world';
import { Switch, WHO, bar, main, moreButton, onNewBar, open, read, readMore, settled, signIn } from './support/nh-573/bar';
import { expectAway, expectShown, rowWords, askBatsi, accountButton, listShown, logoTap, away, band, box, chatList, chatsButton, colours, contrast, cutsAWord, first, lines, overlap, rowAt, rows, scrollY, shown, sideways, tall, tidy, touchable, wheel, wholeIn } from './support/nh-574/phone';
import { cutGap, fitWords } from '../../src/app/ds/navigation/fit-words';

/**
 * NH-574 (NAV-01b): the top bar on phones, and a More that measures. Spec: onboarding-cards/specs/NH-574.md, criteria AC-1 to AC-16.
 * Choices where the spec is silent: cards/nh-574.md. Scrolling is done with the wheel, never by setting a position.
 * The hiding is judged with a margin: no test pins the pixel at which the row hides (spec section 9).
 */
const test = base.extend<{ sw: Switch; chat: ChatFake }>({
  sw: [async ({ context, baseURL }, use) => { const sw = new Switch(new URL(baseURL!).origin); if (!ON_DEV) await sw.install(context); await use(sw); }, { auto: true }],
  chat: [async ({ context, baseURL }, use) => { const chat = new ChatFake(new URL(baseURL!).origin); if (!ON_DEV) await chat.install(context); await use(chat); }, { auto: true }],
});
test.beforeEach(async ({ w }) => {
  test.skip(ON_DEV, 'The switch is tried here by changing the served setting.');
  w.modules.answers.A = ['help_desk', 'onboarding', 'recruitment'];
});
const phoneOnly = (): void => test.skip(test.info().project.name !== 'phone-390', 'On a phone only.');
const computerOnly = (): void => test.skip(test.info().project.name !== 'desktop-1280', 'On a computer only.');
const long = (p: Person): Person => ({ ...p, givenName: 'Bartholomew-Christopher', familyName: 'Vandermerwe-Oppenheimer', email: `long.${p.email}` });
const EVERYTHING: Person = { ...WHO.recruiterAdmin, label: 'every role', groups: ['hr_staff', 'admin', 'employee', 'manager', 'perm-recruitment', 'perm-approve-offers'], email: 'every.role.574@sunbird-bakery.co.za' };
const WIDE = png(400, 50);
const withLogo = async (w: { page: Page; company: { answers: { A: Record<string, unknown> } } }, name?: string, picture = PICTURE): Promise<void> => {
  await w.page.context().route((u) => u.hostname === LOGO_HOST, (r) => r.fulfill({ contentType: 'image/png', headers: { 'access-control-allow-origin': '*' }, body: picture }));
  w.company.answers.A = { ...w.company.answers.A, ...(name ? { name } : {}), logo: logoOf('A', hexId(574)) };
};
const names = async (page: Page, which = main(page)): Promise<string[]> => (await which.getByRole('link').all()).length ? which.getByRole('link').evaluateAll((a) => a.map((x) => (x as HTMLElement).innerText.replace(/\s+/g, ' ').trim())) : [];

// ================================================================ AC-1 the order
test('AC-1 On a phone the parts come in the order they are seen, for the eye and for Tab: logo, Ask Batsi, account, words, Settings, the band; one of each, no More', async ({ w }) => {
  phoneOnly();
  const { page } = w;
  await onNewBar(w, WHO.recruiterAdmin, '/hire/pipeline');
  await expect(page.getByRole('banner')).toHaveCount(1);
  await expect(page.getByRole('navigation', { name: 'Main', exact: true })).toHaveCount(1);
  await expect(page.getByRole('link', { name: /skip/i })).toHaveCount(1);
  await expect(bar(page).getByRole('button', { name: /^Ask Batsi/ })).toHaveCount(1);
  await expect(bar(page).getByRole('link', { name: 'Settings', exact: true })).toHaveCount(1);
  await expect(moreButton(page), 'no More on a phone').toHaveCount(0);
  const l = await lines(page);
  expect(l.ask, 'Ask Batsi is there').not.toBeNull();
  expect([l.logo.x < l.ask!.x, l.ask!.x < l.account.x, Math.abs(l.ask!.y - l.account.y) < 30, Math.abs(l.logo.y - l.account.y) < 30], 'logo, Ask Batsi, account: left to right on the first line').toEqual([true, true, true, true]);
  expect(l.words.y, 'the words under them').toBeGreaterThanOrEqual(l.account.y + l.account.height - 2);
  expect(l.band.y, 'then the band').toBeGreaterThanOrEqual(l.words.y + l.words.height - 2);
  const words = await names(page);
  expect(words.at(-1), 'Settings is the last word').toBe('Settings');
  // Tab from the start of the page: the order of the eye.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  const seen: string[] = [];
  for (let i = 0; i < 14; i++) {
    await page.keyboard.press('Tab');
    const n = await page.evaluate(() => { const e = document.activeElement as HTMLElement; return e ? (e.getAttribute('aria-label') ?? e.innerText ?? '').replace(/\s+/g, ' ').trim() : ''; });
    if (n) seen.push(n);
  }
  const at = (re: RegExp): number => seen.findIndex((s) => re.test(s));
  expect(at(/^Ask Batsi/), 'Tab reaches Ask Batsi').toBeGreaterThanOrEqual(0);
  expect([at(/home$|Naleko|Sunbird/i) < at(/^Ask Batsi/), at(/^Ask Batsi/) < at(/^Your account/), at(/^Your account/) < at(/^Today/), at(/^Today/) < at(/^Documents/), at(/^Documents/) < at(/^People/)], `Tab goes ${seen.join(' > ')}`).toEqual([true, true, true, true, true]);
});

// ================================================================ AC-2 nothing touches
for (const width of [390, 360, 320]) {
  test(`AC-2 At ${width} wide the first line has room, the page is not wider than the screen, the long name ends in dots, every tap place is 44 px high`, async ({ w, chat }) => {
    phoneOnly();
    const { page } = w;
    w.company.answers.A = { ...w.company.answers.A, name: LONG_NAME };
    chat.pending = Array.from({ length: 12 }, (_, i) => ({ actionId: `a-${i}`, title: `Waiting ${i}` }));
    for (const [who, wide] of [[WHO.hr, false], [long(WHO.recruiterAdmin), false], [long(EVERYTHING), true]] as const) {
      if (who !== WHO.hr) await signedOut(w);
      await page.setViewportSize({ width, height: 780 });
      if (wide) await withLogo(w, LONG_NAME, WIDE);
      await onNewBar(w, who, '/hr');
      await tidy(page, width);
      const say = `${who.label} at ${width}`;
      await askBatsi(page).click();
      await page.getByRole('dialog', { name: 'Ask Batsi', exact: true }).getByRole('button', { name: /^Close/ }).first().click();
      await expect(askBatsi(page), `${say}: what waits is said`).toHaveAccessibleName('Ask Batsi, 12 waiting');
      await expect(askBatsi(page), `${say}: and the 12 is seen`).toContainText('12');
      await expect(bar(page).locator('[data-account]'), `${say}: the account shows the first word of the name only`).toHaveText(who.givenName);
      const { scroll, view } = await sideways(page);
      expect(scroll, `${say}: the page is not wider than the screen`).toBeLessThanOrEqual(view);
      const l = await lines(page);
      const parts = [l.logo, ...(l.ask ? [l.ask] : []), l.account];
      for (let i = 0; i < parts.length - 1; i++) {
        expect(parts[i + 1]!.x - (parts[i]!.x + parts[i]!.width), `${say}: at least 12px between the parts of the first line (${i})`).toBeGreaterThanOrEqual(11.5);
        expect(overlap(parts[i]!, parts[i + 1]!), `${say}: nothing over anything (${i})`).toBe(false);
      }
      expect(l.account.x + l.account.width, `${say}: the account is on the screen`).toBeLessThanOrEqual(width + 0.5);
      await expect(accountButton(page), `${say}: said with the whole name`).toHaveAccessibleName(`Your account, ${who.givenName} ${who.familyName}`);
      for (const t of (await touchable(page)).filter((x) => !/ home$/.test(x.name))) expect(t.box.height, `${say}: "${t.name}" is 44px high to tap`).toBeGreaterThanOrEqual(43.5);
      expect(await logoTap(page), `${say}: the logo's area to tap is 44px (its box stays 36)`).toBeGreaterThanOrEqual(43.5);
      const home = bar(page).getByRole('link', { name: new RegExp('home$') }).first();
      await expect(home, `${say}: the way home`).toBeVisible();
      const name = await bar(page).locator(`[title="${LONG_NAME}"], [aria-label="${LONG_NAME} home"]`).first().evaluate((e) => { const c = [e, ...e.querySelectorAll('*')].find((x) => getComputedStyle(x).textOverflow === 'ellipsis') as HTMLElement | undefined; return c ? c.scrollWidth > c.clientWidth : null; }).catch(() => null);
      if (!wide) expect(name, `${say}: the long name ends in dots (no logo: the name is shown)`).toBe(true);
    }
  });
}

// ================================================================ AC-3 sideways
test('AC-3 Every word and Settings, and every place of the band, can be reached by scrolling the row sideways; the page itself does not move sideways', async ({ w }) => {
  phoneOnly();
  const { page } = w;
  await page.setViewportSize({ width: 320, height: 780 });
  await onNewBar(w, EVERYTHING, '/hire/pipeline');
  await tidy(page, 320);
  const row = main(page).locator('.pp-top-bar__list');
  expect(await row.evaluate((r) => r.scrollWidth > r.clientWidth), 'the words do not all fit, so the row moves').toBe(true);
  const links = main(page).getByRole('link');
  const count = await links.count();
  for (let i = 0; i < count; i++) {
    await links.nth(i).scrollIntoViewIfNeeded();
    expect(await wholeIn(links.nth(i), row), `word ${i} can be brought into view`).toBe(true);
  }
  expect(await names(page), 'Settings is the last').toContain('Settings');
  await row.evaluate((r) => { r.scrollLeft = 0; });
  await page.mouse.move(150, 90);
  await page.mouse.wheel(300, 0);
  await page.waitForTimeout(300);
  expect((await sideways(page)).scroll, 'the page itself stays put').toBeLessThanOrEqual((await sideways(page)).view);
  expect(await page.evaluate(() => Math.round(window.scrollX)), 'the window did not move sideways').toBe(0);
  for (const band of await page.locator('.pp-top-bar__places').all()) {
    for (const a of await band.getByRole('link').all()) { await a.scrollIntoViewIfNeeded(); expect(await wholeIn(a, band), 'a place of the band').toBe(true); }
  }
});

// ================================================================ AC-4 the half-cut word
test('AC-4 Where a row does not fit, the right edge cuts a word (12px seen, 12px hidden): the Recruiter who is an Administrator at 360, and all widths from 320 to 767 with a very few misses', async ({ w }) => {
  phoneOnly();
  const { page } = w;
  await page.setViewportSize({ width: 360, height: 780 });
  await onNewBar(w, WHO.recruiterAdmin, '/hr');
  await tidy(page, 360);
  expect(await cutsAWord(main(page).locator('.pp-top-bar__list')), 'at 360 an edge cuts a word').toBe(true);
  let tried = 0, missed: number[] = [];
  for (const who of [WHO.recruiterAdmin, EVERYTHING]) {
    if (who !== WHO.recruiterAdmin) { await signedOut(w); await onNewBar(w, who, '/hr'); }
    expect(await rowWords(page), `${who.label}: the row holds its words`).not.toHaveLength(0);
    for (let width = 320; width <= 767; width += 9) {
      await page.setViewportSize({ width, height: 780 });
      await settled(page);
      tried++;
      if (!(await cutsAWord(main(page).locator('.pp-top-bar__list')))) missed.push(width);
    }
  }
  expect(missed.length / tried, `misses at ${missed.join(', ')}`).toBeLessThanOrEqual(0.03);
  // The band too: a place whose edge falls between two places is cut in half as well. Two bands, several people.
  let bandTried = 0; const bandMissed: string[] = [];
  for (const [who, at] of [[WHO.hr, '/help-desk/questions'], [EVERYTHING, '/hire/pipeline'], [EVERYTHING, '/hr/people']] as const) {
    await signedOut(w);
    await onNewBar(w, who, at);
    for (let width = 320; width <= 767; width += 7) {
      await page.setViewportSize({ width, height: 780 });
      await settled(page);
      const band = page.locator('.pp-top-bar__places').first();
      if (!(await band.evaluate((r) => r.scrollWidth > r.clientWidth + 1))) continue;
      bandTried++;
      if (!(await cutsAWord(band))) bandMissed.push(`${at}@${width}`);
    }
  }
  expect(bandTried, 'some widths where a band does not fit were tried').toBeGreaterThan(10);
  expect(bandMissed.length / bandTried, `the band: misses at ${bandMissed.join(', ')}`).toBeLessThanOrEqual(0.03);
});
    await settled(page);
    bandTried++;
    if (!(await cutsAWord(page.locator('.pp-top-bar__places').first()))) bandMissed.push(width);
  }
  expect(bandMissed.length / bandTried, `the band: misses at ${bandMissed.join(', ')}`).toBeLessThanOrEqual(0.03);
});

// The rule itself, without the browser.
test('AC-4 The choosing of the space between words: whenever a space from 16 to 28 makes an edge cut a word, it finds one', () => {
  computerOnly();
  const rows = [[62, 88, 72, 48, 70, 61], [50, 90, 64, 83, 55], [60, 100, 70, 110, 80, 64, 59], [44, 53, 64, 70]];
  let wrong = 0, far = 0;
  for (const widths of rows) for (let view = 320; view <= 767; view++) {
    const cuts = (g: number): boolean => { let x = 16; const p = widths.map((ww) => { const a = x; x += ww + g; return [a, a + ww]; }); return x - g + 16 <= view + 0.5 || p.some(([a, b]) => a! + 12 <= view && view <= b! - 12); };
    const anyWorks = Array.from({ length: 13 }, (_, i) => 16 + i).some(cuts);
    const g = cutGap(widths, view, 16);
    if (anyWorks && !cuts(g)) wrong++;
    if (anyWorks) {
      const best = Math.min(...Array.from({ length: 13 }, (_, i) => 16 + i).filter(cuts).map((c) => Math.abs(c - 20)));
      if (Math.abs(g - 20) !== best) far++;
    }
    expect(g === 20 || (g >= 16 && g <= 28), 'twenty or a whole number from 16 to 28').toBe(true);
  }
  expect(wrong, 'cases where one works and none was found').toBe(0);
  expect(far, 'cases where the space chosen is not the nearest to twenty that works').toBe(0);
});

// ================================================================ AC-5 the open word slides into view
test('AC-5 Opening a page whose word is out of view brings the word whole into view in both rows, also after a full load; a word already whole in view leaves the row at its start; the page does not move', async ({ w }) => {
  phoneOnly();
  const { page } = w;
  await page.setViewportSize({ width: 320, height: 780 });
  await onNewBar(w, EVERYTHING, '/hr');
  await tidy(page, 320);
  const row = main(page).locator('.pp-top-bar__list');
  await page.waitForTimeout(500);
  expect(await row.evaluate((r) => Math.round(r.scrollLeft)), 'Today is in view: the row stands at its start').toBe(0);
  for (const at of ['/help-desk/questions', '/hire/offers']) {
    await hop(page, at);
    await tidy(page, 320);
    await page.waitForTimeout(700);
    const on = main(page).locator('[aria-current]').first();
    await expect(on, `${at}: a word is marked`).toBeVisible();
    expect(await wholeIn(on, row), `${at}: the open word is whole in view after a move`).toBe(true);
    await open(page, at);
    await tidy(page, 320);
    await page.waitForTimeout(700);
    expect(await wholeIn(main(page).locator('[aria-current]').first(), row), `${at}: and after a full load`).toBe(true);
    for (const b of await page.locator('.pp-top-bar__places').all()) {
      const mark = b.locator('[aria-current="page"]').first();
      if (await mark.count()) expect(await wholeIn(mark, b), `${at}: the open place of the band`).toBe(true);
    }
    expect(await scrollY(page), `${at}: the page did not scroll`).toBe(0);
  }
  // People is in view from the start: the row stays at its start. A band place out of view moves the band.
  await hop(page, '/hr/people');
  await tidy(page, 320);
  await page.waitForTimeout(700);
  expect(await row.evaluate((r) => Math.round(r.scrollLeft)), 'People is in view at 320: the row stays at its start').toBe(0);
  await hop(page, '/ask-hr/questions');
  await tidy(page, 320);
  await expect.poll(async () => {
    const b = page.locator('.pp-top-bar__places').first();
    const mark = b.locator('[aria-current="page"]').first();
    return (await mark.count()) ? await wholeIn(mark, b) : false;
  }, { message: 'the open place of the band is brought whole into view', timeout: 4000 }).toBe(true);
  expect(await page.locator('.pp-top-bar__places').first().evaluate((b) => Math.round(b.scrollLeft)), 'and the band moved to do it').toBeGreaterThan(0);
});

// ================================================================ AC-6 hiding
test.describe('Hiding on scroll', () => {
  test.beforeEach(async ({ w }) => {
    phoneOnly();
    await onNewBar(w, WHO.recruiterAdmin, '/hire/pipeline');
    await tall(w.page);
  });
  test('AC-6 Down hides the top row and the band stays at the top; up shows it; at the very top it shows', async ({ w }) => {
    const { page } = w;
    await expectShown(page, 'the page opens with the row');
    await wheel(page, 700);
    await expectAway(page, 'down hides the top row');
    const b = await box(band(page));
    expect(Math.round(b.y), 'the band stays at the top of the screen').toBeLessThanOrEqual(1);
    expect(Math.round(b.y), 'and is seen').toBeGreaterThanOrEqual(-1);
    await wheel(page, -120);
    await expectShown(page, 'up shows it');
    await wheel(page, 200);
    await expectAway(page, 'away now');
    await wheel(page, -3000);
    expect(await scrollY(page), 'the very top').toBe(0);
    await expectShown(page, 'at the very top it shows');
  });
  test('AC-6 Less than 8 px does nothing, and many small steps add up', async ({ w }) => {
    const { page } = w;
    await wheel(page, 700);
    await wheel(page, -120);
    await expectShown(page, 'shown now');
    await wheel(page, 3, 3);
    await expectShown(page, '3 px changes nothing');
    await wheel(page, 40, 3);
    await expectAway(page, 'many steps of 3 px add up');
  });
  test('AC-6 A page change through the band, far down with the row hidden, shows the row and it stays while the page loads, until the next swipe; tapping a word does not stop hiding', async ({ w }) => {
    const { page } = w;
    await wheel(page, 900);
    await expectAway(page, 'away now');
    await band(page).getByRole('link', { name: 'Candidates', exact: true }).click();
    await expect(page).toHaveURL(/\/hire\/candidates/);
    for (let i = 0; i < 4; i++) { await page.waitForTimeout(250); await expectShown(page, `after the page changed (${i})`); }
    // The new page's content moves the position while it loads: that is not the person scrolling.
    await page.evaluate(() => window.scrollBy(0, 300));
    await page.waitForTimeout(400);
    await expectShown(page, 'movement the person did not make does not hide the row');
    await wheel(page, 500);
    await expectAway(page, 'after tapping a word, scrolling down still hides');
  });
  test('AC-6 Keyboard focus in the top row shows it and holds it while it is there', async ({ w }) => {
    const { page } = w;
    await wheel(page, 900);
    await expectAway(page, 'away now');
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    // The keyboard moves the focus into the row without moving the page (so the row is really away when it arrives).
    await page.keyboard.press('Shift');
    await page.evaluate(() => (document.querySelector('.pp-top-bar__row a') as HTMLElement).focus({ preventScroll: true }));
    expect(await page.evaluate(() => document.activeElement?.matches(':focus-visible') && !!document.activeElement?.closest('.pp-top-bar__row')), 'the keyboard is in the row').toBe(true);
    await expectShown(page, 'focus by the keyboard shows it');
    await wheel(page, 400);
    await expectShown(page, 'and it stays while the focus is there');
  });
  test('AC-6 An open account menu holds the row', async ({ w }) => {
    const { page } = w;
    await accountButton(page).click();
    await expect(page.getByRole('menu', { name: 'Your account' })).toBeVisible();
    await wheel(page, 600);
    await expectShown(page, 'an open menu holds the row');
  });
  test('AC-6 The page at its very end: moving up past the top or down past the end changes nothing', async ({ w }) => {
    const { page } = w;
    await wheel(page, 9000, 200);
    await expectAway(page, 'at the end the row is away');
    await wheel(page, 200, 100);
    await expectAway(page, 'pushing past the end changes nothing');
  });
  test('AC-6 When the window becomes 768 wide or more, the row shows and a computer never hides it', async ({ w }) => {
    const { page } = w;
    await wheel(page, 900);
    await expectAway(page, 'away now');
    await expect(bar(page), 'the top row is marked away on a phone').toHaveAttribute('data-row-hidden', 'true');
    await page.setViewportSize({ width: 1024, height: 780 });
    await expect(bar(page), 'wider than a phone: not away').not.toHaveAttribute('data-row-hidden', 'true');
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.mouse.move(500, 400);
    await page.mouse.wheel(0, 400);
    await page.waitForTimeout(400);
    await expect(bar(page), 'and a computer does not hide it').not.toHaveAttribute('data-row-hidden', 'true');
  });
  test('AC-8 With less motion asked for the top row gets to its place at once', async ({ w }) => {
    const { page } = w;
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.mouse.move(200, 400);
    for (let i = 0; i < 20; i++) await page.mouse.wheel(0, 40);
    await expectAway(page, 'the row is away');
    const transition = await first(page).evaluate((e) => getComputedStyle(e.closest('.pp-top-bar')!).transitionDuration);
    expect(transition.split(',').every((d) => parseFloat(d) === 0), 'no movement drawn').toBe(true);
  });
  test('AC-8 With less motion asked for an open word is brought into view at once, not glided', async ({ w }) => {
    const { page } = w;
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 320, height: 780 });
    await hop(page, '/hr');
    const row = main(page).locator('.pp-top-bar__list');
    await row.evaluate((r) => { const seen: number[] = []; (window as unknown as { __seen: number[] }).__seen = seen; const t = (): void => { seen.push(Math.round(r.scrollLeft)); requestAnimationFrame(t); }; t(); });
    await hop(page, '/help-desk/questions');
    await page.waitForTimeout(900);
    const seen = await page.evaluate(() => (window as unknown as { __seen: number[] }).__seen);
    const steps = new Set(seen.filter((x, i) => i === 0 || x !== seen[i - 1]));
    expect(Math.max(...seen), 'the row did move to show the word').toBeGreaterThan(20);
    expect(steps.size, `the row jumps: positions seen ${[...steps].join(', ')}`).toBeLessThanOrEqual(3);
  });
  test('AC-9 A button scrolled into view from below is not behind the bar', async ({ w }) => {
    const { page } = w;
    await page.evaluate(() => document.getElementById('b574')!.scrollIntoView({ block: 'start' }));
    await page.waitForTimeout(300);
    const [b, whole] = [await box(page.locator('#b574')), await box(bar(page))];
    expect(b.y, 'under the whole bar, whichever row is shown').toBeGreaterThanOrEqual(whole.y + whole.height - 1);
    await page.evaluate(() => { window.scrollTo(0, 0); });
    await page.evaluate(() => document.getElementById('b574')!.scrollIntoView({ block: 'start' }));
    await page.waitForTimeout(300);
    expect((await box(page.locator('#b574'))).y, 'the same from the top').toBeGreaterThanOrEqual(133);
  });
});

test('AC-7 A paused company: the message stands above the bar and is never covered; the row hides only past the message and its own height', async ({ w }) => {
  phoneOnly();
  const { page } = w;
  w.company.answers.A = { ...w.company.answers.A, paused: true };
  await onNewBar(w, WHO.recruiterAdmin, '/hr/people');
  await tall(page);
  const message = page.getByText(PAUSED_WORDS.staff, { exact: true });
  await expect(message).toBeVisible();
  const [m, b] = [await box(message), await box(bar(page))];
  expect(b.y, 'the bar is under the message').toBeGreaterThanOrEqual(m.y + m.height - 1);
  expect(m.height, 'the message has a height of its own').toBeGreaterThan(20);
  await wheel(page, Math.round(m.height) + 20, 20);
  await expectShown(page, `a move of ${Math.round(m.height) + 20}px (past the message, not past the message and the row) does not hide it`);
  await wheel(page, 900);
  await expectAway(page, 'a long one does');
  const l = await lines(page);
  expect(Math.round(l.band.y), 'the band is at the top with no empty strip').toBeLessThanOrEqual(1);
});

// ================================================================ AC-10 the Chats button
test.describe('The Chats button', () => {
  test.beforeEach(async ({ w, baseURL }) => {
    phoneOnly();
    const fake = new ChatsFake(new URL(baseURL!).origin);
    await fake.install(w.page.context());
    const now = new Date().toISOString();
    fake.seed(WHO.hr.email, [1, 2, 3].map((n) => ({ chatId: chatId(n), title: `Question ${n}`, created: now, updated: now, messages: [{ role: 'person' as const, text: `Question ${n}`, at: now }] })));
  });
  test('AC-10 On the Ask Batsi page the band has a Chats button that opens the list exactly under the bar and closes it, and the focus returns', async ({ w }) => {
    const { page } = w;
    await onNewBar(w, WHO.hr, '/hr/ask-batsi');
    await expect(chatsButton(page)).toBeVisible();
    await expect(chatsButton(page)).toHaveAttribute('aria-expanded', 'false');
    await expect(chatsButton(page)).toHaveAttribute('aria-controls', 'pp-side-navigation');
    expect((await box(chatsButton(page))).height, '44px to tap').toBeGreaterThanOrEqual(43.5);
    await chatsButton(page).click();
    await expect.poll(() => listShown(page), { message: 'the list is open' }).toBe(true);
    await expect(chatsButton(page)).toHaveAttribute('aria-expanded', 'true');
    const [l, b] = [await box(chatList(page)), await box(bar(page))];
    expect(Math.abs(l.y - (b.y + b.height)), 'the list starts where the bar ends').toBeLessThanOrEqual(2);
    expect(Math.round(l.y + l.height), 'and fills the rest of the screen').toBeGreaterThanOrEqual(780 - 2);
    await chatsButton(page).click();
    await expect.poll(() => listShown(page), { message: 'the list is closed' }).toBe(false);
    await expect(chatsButton(page)).toBeFocused();
  });
  test('AC-10 An open chat list holds the top row: a swipe on the page behind it does not hide the row', async ({ w }) => {
    const { page } = w;
    await onNewBar(w, WHO.hr, '/hr/ask-batsi');
    await tall(page);
    await wheel(page, 200);
    await chatsButton(page).click();
    await expect.poll(() => listShown(page), { message: 'the list is open' }).toBe(true);
    await expectShown(page, 'the row is shown with the list open');
    const before = await scrollY(page);
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    for (let i = 0; i < 4; i++) { await page.keyboard.press('PageDown'); await page.waitForTimeout(150); }
    expect(await scrollY(page), 'the page moved behind the open list').toBeGreaterThan(before + 100);
    await expectShown(page, 'and the row is still held');
  });
  test('AC-10 For a paused company the message stands above the bar, and Chats and New chat are in view', async ({ w }) => {
    const { page } = w;
    w.company.answers.A = { ...w.company.answers.A, paused: true };
    await onNewBar(w, WHO.hr, '/hr/ask-batsi');
    await expect(page.getByText(PAUSED_WORDS.staff, { exact: true })).toBeVisible();
    await chatsButton(page).click();
    await expect.poll(() => listShown(page), { message: 'the list is open' }).toBe(true);
    const [l, b] = [await box(chatList(page)), await box(bar(page))];
    expect(Math.abs(l.y - (b.y + b.height)), 'the list starts under the bar, wherever that is').toBeLessThanOrEqual(2);
    const n = await box(chatList(page).getByRole('button', { name: 'New chat', exact: true }));
    expect(n.y, 'New chat is not behind the bar').toBeGreaterThanOrEqual(b.y + b.height - 1);
    expect(n.y + n.height, 'and is on the screen').toBeLessThanOrEqual(780);
  });
  test('AC-10 Escape in the search ends the search, in the delete dialog closes the dialog, and only then closes the list and gives the focus to Chats', async ({ w }) => {
    const { page } = w;
    await onNewBar(w, WHO.hr, '/hr/ask-batsi');
    await chatsButton(page).click();
    await expect.poll(() => listShown(page), { message: 'the list is open' }).toBe(true);
    await chatList(page).getByRole('button', { name: 'Search chats', exact: true }).click();
    const search = chatList(page).getByRole('searchbox', { name: 'Search chats' });
    await expect(search).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(search, 'the search ended').toHaveCount(0);
    expect(await listShown(page), 'the list stays open').toBe(true);
    await chatList(page).getByRole('button', { name: 'Delete all my chats', exact: true }).click();
    const dialog = page.getByRole('dialog').or(page.getByRole('alertdialog'));
    await expect(dialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog, 'the dialog closed').toHaveCount(0);
    await page.waitForTimeout(500);
    expect(await listShown(page), 'the list stays open').toBe(true);
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press('Escape');
    await expect.poll(() => listShown(page), { message: 'now it closes' }).toBe(false);
    await expect(chatsButton(page), 'and the focus is on Chats').toBeFocused();
  });
  test('AC-10 Choosing "New chat" closes the list; the button is on no other page and not on a computer', async ({ w }) => {
    const { page } = w;
    await onNewBar(w, WHO.hr, '/hr/ask-batsi');
    await chatsButton(page).click();
    await chatList(page).getByRole('button', { name: 'New chat', exact: true }).click();
    await expect.poll(() => listShown(page), { message: 'the list is closed' }).toBe(false);
    await hop(page, '/hr/people');
    await expect(page.locator('main h1:not([data-before])').first()).toBeVisible();
    await expect(chatsButton(page), 'no Chats on another page').toHaveCount(0);
    await page.setViewportSize({ width: 1024, height: 780 });
    await hop(page, '/hr/ask-batsi');
    await settled(page);
    await expect(chatsButton(page), 'none on a computer').toHaveCount(0);
  });
  test('AC-10 With the old bar the list stands where it is today, under that bar', async ({ w }) => {
    const { page } = w;
    await signIn(w, WHO.hr);
    await open(page, '/hr/ask-batsi');
    await settled(page);
    await expect(page.locator('.pp-top-bar')).toHaveCount(0);
    await expect(chatsButton(page)).toHaveCount(0);
    await page.getByRole('button', { name: /^Open menu/ }).click();
    await expect.poll(() => listShown(page), { message: 'the list is open' }).toBe(true);
    const [l, b] = [await box(chatList(page)), await box(page.getByRole('banner'))];
    expect(Math.abs(l.y - (b.y + b.height)), 'as today: the list starts where the old bar ends').toBeLessThanOrEqual(2);
  });
});

// ================================================================ AC-11 to AC-14 the computer
const WIDTHS = [1280, 1024, 900, 800, 768];
const wordsNow = async (page: Page) => { const r = await read(page); return { row: r.words.map((l) => l.to), settings: r.settings?.to ?? null }; };
test('AC-11 At 1280 to 768, with long names, with and without a logo: one line of words, nothing cut or over anything else, and every place is in the row, in More or in Settings', async ({ w }) => {
  computerOnly();
  const { page } = w;
  let again = false;
  for (const [who, logo] of [[long(WHO.hr), false], [long(WHO.recruiterAdmin), true], [long(EVERYTHING), false], [long(WHO.recruiterEmployee), true]] as const) {
    if (again) await signedOut(w);
    again = true;
    if (logo) await withLogo(w, LONG_NAME); else w.company.answers.A = { ...w.company.answers.A, name: LONG_NAME, logo: undefined };
    await page.setViewportSize({ width: 1280, height: 800 });
    await onNewBar(w, who, '/hr');
    await settled(page);
    const everything = async (): Promise<string[]> => {
      const r = await read(page);
      const inMore = r.more ? (await readMore(page)).map((l) => l.to) : [];
      if (r.more) await page.keyboard.press('Escape');
      return [...r.words.map((l) => l.to), ...inMore, ...(r.settings ? [r.settings.to] : [])].sort();
    };
    const all = await everything();
    for (const width of WIDTHS) {
      await tidy(page, width, 800);
      const say = `${who.label}${logo ? ' with a logo' : ''} at ${width}`;
      expect(await everything(), `${say}: the same places`).toEqual(all);
      const ys = await main(page).locator('.pp-top-bar__list > li').evaluateAll((li) => li.map((e) => Math.round(e.getBoundingClientRect().top)));
      expect(new Set(ys).size, `${say}: one line of words`).toBe(1);
      const parts = [await box(first(page).locator('.pp-top-bar__brand')), await box(main(page)), await box(accountButton(page))];
      for (let i = 0; i < parts.length - 1; i++) expect(overlap(parts[i]!, parts[i + 1]!), `${say}: nothing over anything (${i})`).toBe(false);
      expect(await rows(page).first().evaluate((r) => r.scrollWidth <= r.clientWidth + 1), `${say}: no word is cut`).toBe(true);
      expect((await sideways(page)).scroll, `${say}: the page is not wider than the screen`).toBeLessThanOrEqual(width);
      const nav = await box(main(page));
      expect(nav.x + nav.width, `${say}: inside the bar`).toBeLessThanOrEqual(width + 0.5);
    }
  }
});

test('AC-11 At 768 with a logo a Recruiter who is an Administrator keeps every word: the company name beside the logo goes first (D-574.9); without a logo the name stays', async ({ w }) => {
  computerOnly();
  const { page } = w;
  await withLogo(w, LONG_NAME);
  await onNewBar(w, WHO.recruiterAdmin, '/hr');
  await tidy(page, 1280, 800);
  await expect(bar(page).locator('.pp-top-bar__name:visible')).toHaveCount(1);
  const before = (await names(page)).length;
  await tidy(page, 768, 800);
  expect(await names(page), 'every word is still in the row').toHaveLength(before);
  expect(await moreButton(page).count(), 'nothing moved to More for the name\'s sake').toBe(0);
  await expect(bar(page).locator('.pp-top-bar__name:visible'), 'the name beside the logo went').toHaveCount(0);
  await expect(bar(page).locator('.pp-top-bar__brand a').first(), 'the logo says the company').toHaveAccessibleName(`${LONG_NAME} home`);
  await tidy(page, 1280, 800);
  await expect(bar(page).locator('.pp-top-bar__name:visible'), 'wide again: the name beside the logo is back').toHaveCount(1);
});

test('AC-12 The order of leaving: the name, then words without a number from the right, the first never; a narrower then a wider window gives the same words back', async ({ w }) => {
  computerOnly();
  const { page } = w;
  await withLogo(w, LONG_NAME);
  await onNewBar(w, long(WHO.recruiterEmployee), '/hr');
  const seen = new Map<number, string[]>();
  let last: string[] | null = null;
  for (const width of [1280, 1150, 1024, 960, 900, 850, 800, 768]) {
    await tidy(page, width, 800);
    const row = (await read(page)).words.map((l) => l.word);
    expect(row[0], `${width}: the first word never moves`).toBe('Today');
    if (last) {
      expect(row.every((x, i) => x === last![i]), `${width}: words only leave from the right (${last.join(',')} to ${row.join(',')})`).toBe(true);
      expect(row.length, 'never more words when narrower').toBeLessThanOrEqual(last.length);
    }
    seen.set(width, row);
    last = row;
  }
  for (const width of [768, 900, 1024, 1280, 900, 768]) { await tidy(page, width, 800); expect((await read(page)).words.map((l) => l.word), `${width}: the same words back`).toEqual(seen.get(width) ?? (await read(page)).words.map((l) => l.word)); }
  expect(seen.get(768)!.length, 'fewer words at 768 than at 1280').toBeLessThan(seen.get(1280)!.length);
  await tidy(page, 768, 800);
  await expect(bar(page).locator('.pp-top-bar__name:visible'), 'at 768 the name beside the logo has gone').toHaveCount(0);
  // More lists what left in the order of the table: the words that moved (as they stood in the wide row), then the places that always live there.
  await tidy(page, 900, 800);
  const wide = seen.get(1280)!;
  const narrow = (await read(page)).words.map((l) => l.word);
  const moved = wide.filter((x) => !narrow.includes(x));
  const inMore = (await readMore(page)).map((l) => l.word);
  await page.keyboard.press('Escape');
  expect(inMore.slice(0, moved.length), 'More starts with the words that left, in the order of the wide row').toEqual(moved);
  const r = await read(page);
  expect([r.settings, r.more].every((x) => x !== undefined)).toBe(true);
});
test('AC-12 The rule, without the browser: words without a number go first from the right, then those with one from the right, the first never', () => {
  computerOnly();
  const widths = [60, 90, 70, 50, 80, 64];
  expect(fitWords(widths, [false, false, false, false, false, false], 1000, 60, 20), 'everything fits').toEqual([]);
  const out = fitWords(widths, [false, true, false, false, true, false], 330, 60, 20);
  expect(out, 'sorted ids, the first never').not.toContain(0);
  expect([...out].sort((a, b) => a - b), 'sorted').toEqual(out);
  // 3 (no number) goes before 2 before 5? without numbers from the right: 5, 3, 2; then numbers: 4, 1
  const leave = [5, 3, 2, 4, 1];
  for (let room = 520; room >= 60; room -= 10) {
    const got = fitWords(widths, [false, true, false, false, true, false], room, 60, 20);
    expect(got, `room ${room}: the words that leave are the first ones of the order 5, 3, 2 (no number), 4, 1 (a number)`).toEqual(leave.slice(0, got.length).sort((x, y) => x - y));
  }
});

test('AC-13 While More is open or the keyboard is in the row a change of width moves no word; afterwards it does', async ({ w }) => {
  computerOnly();
  const { page } = w;
  await onNewBar(w, WHO.recruiterEmployee, '/hr');
  await tidy(page, 1280, 800);
  await expect(moreButton(page), 'the seven-word cap puts two places in More').toHaveCount(1);
  await readMore(page);
  const open1 = (await rowWords(page));
  await page.setViewportSize({ width: 800, height: 800 });
  await page.waitForTimeout(500);
  expect((await rowWords(page)), 'More is open: nothing moved').toEqual(open1);
  await page.keyboard.press('Escape');
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.locator('main h1').first().click();
  await expect.poll(async () => (await rowWords(page)).length, { message: 'afterwards it catches up' }).toBeLessThan(open1.length);
  await tidy(page, 1280, 800);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  for (let i = 0; i < 6 && !(await page.evaluate(() => !!document.activeElement?.closest('.pp-top-bar__row'))); i++) await page.keyboard.press('Tab');
  const held = (await rowWords(page));
  expect(await page.evaluate(() => !!document.activeElement?.closest('.pp-top-bar__row')), 'the keyboard is in the row').toBe(true);
  await page.setViewportSize({ width: 800, height: 800 });
  await page.waitForTimeout(500);
  expect((await rowWords(page)), 'the keyboard is in the row: nothing moved').toEqual(held);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.locator('main h1').first().click();
  await expect.poll(async () => (await rowWords(page)).length, { message: 'when that ends it catches up' }).toBeLessThan(held.length);
});

test('AC-14 A group in More that holds the open page: the button is marked open and says "true", the group in More says "true", and at most one thing in the page says "page"', async ({ w }) => {
  computerOnly();
  const { page } = w;
  await onNewBar(w, WHO.recruiterAdmin, '/hire/pipeline');
  await tidy(page, 800, 800);
  await expect(moreButton(page), 'Hire is in More at 800').toHaveCount(1);
  await expect(moreButton(page), 'More is marked').toHaveAttribute('aria-current', 'true');
  await moreButton(page).click();
  const group = page.locator('[data-list] a[aria-current]');
  await expect(group.first()).toBeVisible();
  expect(await group.evaluateAll((e) => e.map((x) => x.getAttribute('aria-current'))), 'the group in More is marked "true", not "page"').toEqual(['true']);
  expect(await page.locator('[aria-current="page"]').count(), 'one open place at most').toBeLessThanOrEqual(1);
  await page.keyboard.press('Escape');
  await page.locator('main h1').first().click();
  await tidy(page, 1280, 800);
  await expect(moreButton(page), 'no More, no mark').toHaveCount(0);
});

// ================================================================ AC-16 zoom and colour
test('AC-16 At 1280 with 200% zoom (640 wide) the phone rows show and nothing touches; words are 4.5:1 and the open underline 3:1, light and dark', async ({ w }) => {
  computerOnly();
  const { page } = w;
  await onNewBar(w, WHO.recruiterAdmin, '/hr');
  await page.setViewportSize({ width: 640, height: 400 });
  await settled(page);
  await expect(moreButton(page), 'phone rows: no More').toHaveCount(0);
  const l = await lines(page);
  expect(l.account.x + l.account.width).toBeLessThanOrEqual(640.5);
  if (l.ask) expect(overlap(l.ask, l.account)).toBe(false);
  expect((await sideways(page)).scroll).toBeLessThanOrEqual(640);
  for (const t of (await touchable(page)).filter((x) => !/ home$/.test(x.name))) expect(t.box.height, `"${t.name}" is 44px high`).toBeGreaterThanOrEqual(43.5);
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.waitForTimeout(200);
    const word = main(page).getByRole('link', { name: 'Documents to check' }).first();
    const c = await colours(word);
    expect(contrast(c.text, c.back), `${scheme}: words`).toBeGreaterThanOrEqual(4.5);
    const mark = main(page).locator('[aria-current]').first();
    const u = await mark.evaluate((e) => { const s = getComputedStyle(e), a = getComputedStyle(e, '::after'); return { line: s.borderBottomColor, width: parseFloat(s.borderBottomWidth), under: a.backgroundColor }; });
    const back = (await colours(mark)).back;
    expect(Math.max(contrast(u.line, back), contrast(u.under, back)), `${scheme}: the underline`).toBeGreaterThanOrEqual(3);
  }
});

test('AC-15 (D-574.11) A sample bar on the page that shows every part never hides, and never sets the room under the bar', async ({ page }) => {
  phoneOnly();
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto('/dev/parity');
  await expect(page.locator('[data-parity^="top-bar|"] .pp-top-bar').first()).toBeVisible({ timeout: 30_000 });
  await wheel(page, 1500);
  await wheel(page, 1500);
  expect(await scrollY(page), 'the page really moved').toBeGreaterThan(300);
  await page.waitForTimeout(500);
  expect(await page.locator('.pp-top-bar[data-row-hidden="true"]').count(), 'no sample bar is away').toBe(0);
  expect(await page.evaluate(() => document.documentElement.style.getPropertyValue('--_bar-bottom')), 'no room under the bar was set').toBe('');
});

test('AC-6 Tapping a word in the top row does not stop the hiding: People is tapped, then a swipe down hides the row', async ({ w }) => {
  phoneOnly();
  const { page } = w;
  await onNewBar(w, WHO.hr, '/hr');
  await tall(page);
  await expectShown(page, 'the row is shown at the start');
  await first(page).getByRole('link', { name: 'People', exact: true }).tap();
  await expect(page).toHaveURL(/\/hr\/people/);
  await tall(page);
  await wheel(page, 900);
  await expectAway(page, 'after the tap, down still hides the row');
});
