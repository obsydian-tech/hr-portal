import { ON_DEV } from './support/fixtures';
import type { Locator, Page } from '@playwright/test';
import { WHO, enter, expect, quiet, test, watchErrors } from './support/rec-ui/harness';
import type { CognitoFake } from './support/cognito-fake';
import type { SignInPage } from './support/fixtures';
import type { HireFake } from './support/rec-ui/harness';
import type { ModulesFake } from './support/mod-02/modules-fake';

/**
 * NH-402 · Board columns white (Jira NH-402, amber). Lock acceptance-lock/nh-402: one commit with this file, cards/nh-402.md and the move of the
 * 18 design system pins from 0a95cdc to the NH-402 ref (the design system PR that makes the five Board columns white). Spec:
 * onboarding-cards/specs/NH-402-pipeline-white.md (spec check 13 Dec, PASS ON CONDITION, fixes applied): D-402.1 columns only (read-only fields stay
 * cream, nh-359 AC-5 still says so), D-402.2 a 1px edge like the cards and the drop-target wash and the phone list unchanged, D-402.3 dark follows and
 * the public site's Board mock stays beige.
 *
 * What the app sees after the sync is judged here, by computed style: the colour of a Board column, its edge, the drop-target wash, the phone list and
 * the dark theme. No test reads a file's text or a hash (standing line 14); every colour is compared with the design system's own token as the browser
 * resolves it. Words: none (no screen text changes). Every screen test runs at 1280 and 390 wide unless it says why not. No backend call is made except
 * the fakes' own. No dev test (nothing here the stand-ins cannot prove).
 */

const noBackendOnly = () => test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the fake API.');
const phone = () => test.info().project.name === 'phone-390';
const desktopOnly = (why: string) => test.skip(phone(), `Desktop only: ${why}`);
const phoneOnly = (why: string) => test.skip(!phone(), `Phone only: ${why}`);

type Fx = { page: Page; signIn: SignInPage; cognito: CognitoFake | null; modules: ModulesFake | null; hire: HireFake | null };

/** Signs in as a Recruiter of company A and opens the Fleet controller board. */
async function openBoard(fx: Fx): Promise<Locator> {
  await enter(fx.page, fx.signIn, fx.cognito, fx.modules, fx.hire, WHO.recruiterA);
  await fx.page.goto('/hire/pipeline?role=role-fleet&view=board');
  await expect(fx.page.locator('main h1').first()).toHaveText('Fleet controller');
  const board = fx.page.locator('main .pp-pipeline').first();
  await expect(board).toBeVisible();
  await expect(board.locator('.pp-pipeline__card').first(), 'the board has its cards').toBeAttached();
  return board;
}

/** The design system's own colour or length, as the browser turns it into a value. */
async function token(page: Page, prop: 'background-color' | 'border-top-color' | 'padding-top' | 'border-top-left-radius', value: string): Promise<string> {
  return page.evaluate(([p, v]) => {
    const d = document.createElement('div');
    if (p === 'background-color') d.style.background = v!;
    else if (p === 'border-top-color') d.style.border = `1px solid ${v}`;
    else d.style.setProperty(p!, v!);
    document.body.appendChild(d);
    const out = getComputedStyle(d).getPropertyValue(p!);
    d.remove();
    return out;
  }, [prop, value] as [string, string]);
}

type Look = { bg: string; borderWidth: string; borderStyle: string; borderColor: string; padding: string; radius: string; display: string; w: number; h: number };
const lookOf = (c: Locator): Promise<Look> => c.evaluate((el) => {
  const s = getComputedStyle(el);
  const r = el.getBoundingClientRect();
  return { bg: s.backgroundColor, borderWidth: s.borderTopWidth, borderStyle: s.borderTopStyle, borderColor: s.borderTopColor, padding: s.paddingTop, radius: s.borderTopLeftRadius, display: s.display, w: r.width, h: r.height };
});
/** The columns ease their colour (design system motion); a test that changes the state reads the end colour, not the middle of the ease. */
const still = (page: Page) => page.addStyleTag({ content: '*, *::before, *::after { transition: none !important; animation: none !important; }' });
const columns = (board: Locator): Locator => board.locator('.pp-pipeline__board > .pp-pipeline__column');
const WHITE = 'rgb(255, 255, 255)';
const TRANSPARENT = 'rgba(0, 0, 0, 0)';

test.describe('NH-402 Board columns', () => {
  test.beforeEach(() => noBackendOnly());

  // ================================================================ AC-1 white
  test('AC-1 At 1280 the five Board columns are white, the colour of the page behind them and of the candidate cards', async ({ page: _p, signIn: _s, cognito: _c, modules: _m, hire: _h }) => {
    desktopOnly('the five columns show side by side at 1280; the phone shows one plain list (AC-5)');
    const fx: Fx = { page: _p, signIn: _s, cognito: _c, modules: _m, hire: _h };
    const board = await openBoard(fx);
    const cols = columns(board);
    await expect(cols, 'five columns: Applied, Screening, Interview, Offer, Hired').toHaveCount(5);
    const surface = await token(fx.page, 'background-color', 'var(--elevation-surface)');
    const sunken = await token(fx.page, 'background-color', 'var(--elevation-surface-sunken)');
    expect(surface, 'the design system surface is white').toBe(WHITE);
    expect(sunken, 'the beige token is a different colour').not.toBe(WHITE);
    const pageBg = await fx.page.locator('main').first().evaluate((el) => getComputedStyle(el).backgroundColor === 'rgba(0, 0, 0, 0)' ? getComputedStyle(document.body).backgroundColor : getComputedStyle(el).backgroundColor);
    expect(pageBg, 'the page behind the board is white').toBe(WHITE);
    for (let i = 0; i < 5; i++) {
      const name = (await cols.nth(i).locator('.pp-pipeline__column-name').first().textContent())?.trim();
      const look = await lookOf(cols.nth(i));
      expect(look.bg, `${name} column is white`).toBe(WHITE);
      expect(look.bg, `${name} column is not the beige of before`).not.toBe(sunken);
      expect(look.display, `${name} column is shown`).not.toBe('none');
    }
    const cardBg = await board.locator('.pp-pipeline__card').first().evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(cardBg, 'the candidate cards stay white').toBe(WHITE);
  });

  // ================================================================ AC-2 edge
  test('AC-2 At 1280 each column has a 1px solid edge in the same colour and width as the candidate cards, so a white column shows on a white page', async ({ page: _p, signIn: _s, cognito: _c, modules: _m, hire: _h }) => {
    desktopOnly('the columns show at 1280 (AC-5 for the phone)');
    const fx: Fx = { page: _p, signIn: _s, cognito: _c, modules: _m, hire: _h };
    const board = await openBoard(fx);
    const edge = await token(fx.page, 'border-top-color', 'var(--color-border)');
    const cardLook = await lookOf(board.locator('.pp-pipeline__card').first());
    expect(cardLook.borderWidth, 'a card has a 1px edge').toBe('1px');
    expect(cardLook.borderColor, 'a card edge is the design system border colour').toBe(edge);
    const cols = columns(board);
    for (let i = 0; i < 5; i++) {
      const look = await lookOf(cols.nth(i));
      expect(look.borderStyle, `column ${i + 1} edge is solid`).toBe('solid');
      expect(look.borderWidth, `column ${i + 1} edge is 1px`).toBe('1px');
      expect(look.borderColor, `column ${i + 1} edge is the cards' colour`).toBe(edge);
      expect(look.borderColor, `column ${i + 1} edge can be told from the white column`).not.toBe(look.bg);
    }
  });

  // ================================================================ AC-3 shape unchanged
  test('AC-3 At 1280 a column keeps its padding, its round corners and its layout: only the colour and the edge change', async ({ page: _p, signIn: _s, cognito: _c, modules: _m, hire: _h }) => {
    desktopOnly('the columns show at 1280');
    const fx: Fx = { page: _p, signIn: _s, cognito: _c, modules: _m, hire: _h };
    const board = await openBoard(fx);
    const pad = await token(fx.page, 'padding-top', 'var(--space-150)');
    const radius = await token(fx.page, 'border-top-left-radius', 'var(--radius-large)');
    const cols = columns(board);
    const boxes: Array<{ left: number; right: number; top: number }> = [];
    for (let i = 0; i < 5; i++) {
      const look = await lookOf(cols.nth(i));
      expect(look.padding, `column ${i + 1} padding`).toBe(pad);
      expect(look.radius, `column ${i + 1} corners`).toBe(radius);
      expect(look.display, `column ${i + 1} is a column of cards`).toBe('flex');
      expect(look.w, `column ${i + 1} is at least 256px wide`).toBeGreaterThanOrEqual(255);
      boxes.push(await cols.nth(i).evaluate((el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top }; }));
    }
    for (let i = 1; i < 5; i++) {
      expect(boxes[i]!.left, `column ${i + 1} sits after column ${i}, with a gap`).toBeGreaterThan(boxes[i - 1]!.right);
      expect(Math.abs(boxes[i]!.top - boxes[0]!.top), `column ${i + 1} starts on the same line`).toBeLessThan(1);
    }
    // each card sits inside its column's edge
    const inside = await board.locator('.pp-pipeline__card').evaluateAll((cards) => cards.every((c) => {
      const col = c.closest('.pp-pipeline__column')!.getBoundingClientRect();
      const r = c.getBoundingClientRect();
      return r.left >= col.left && r.right <= col.right && r.top >= col.top && r.bottom <= col.bottom;
    }));
    expect(inside, 'every card is inside its column').toBe(true);
  });

  // ================================================================ AC-4 drop target
  test('AC-4 A column that a card is dragged over keeps the selected edge and the selected wash, and goes back to white when the card leaves', async ({ page: _p, signIn: _s, cognito: _c, modules: _m, hire: _h }) => {
    desktopOnly('dragging is a desktop action; the phone moves cards with the Move button');
    const fx: Fx = { page: _p, signIn: _s, cognito: _c, modules: _m, hire: _h };
    const board = await openBoard(fx);
    const selectedEdge = await token(fx.page, 'border-top-color', 'var(--color-border-selected)');
    const wash = await token(fx.page, 'background-color', 'var(--color-background-selected)');
    expect(wash, 'the wash is not white').not.toBe(WHITE);
    await still(fx.page);
    const col = columns(board).nth(2);
    const before = await lookOf(col);
    await col.evaluate((el) => el.classList.add('pp-pipeline__column--drop-target'));
    const over = await lookOf(col);
    expect(over.borderColor, 'the drop target edge is the selected edge').toBe(selectedEdge);
    expect(over.bg, 'the drop target wash').toBe(wash);
    expect(over.borderWidth, 'the edge stays 1px').toBe('1px');
    await col.evaluate((el) => el.classList.remove('pp-pipeline__column--drop-target'));
    const after = await lookOf(col);
    expect(after.bg, 'back to white').toBe(WHITE);
    expect(after.borderColor, 'back to the plain edge').toBe(before.borderColor);
    // a real drag picks the same colours: the app's own receiving class carries them
    const real = await fx.page.evaluate(() => [...document.styleSheets].flatMap((s) => { try { return [...s.cssRules]; } catch { return []; } }).some((r) => r instanceof CSSStyleRule && r.selectorText.includes('pp-pipeline__column--drop-target')));
    expect(real, 'the drop target rule is in the page styles').toBe(true);
  });

  // ================================================================ AC-5 phone
  test('AC-5 At 390 the Board is still a stage picker and one plain list: the shown column has no background, no edge and no padding, and the other columns stay hidden', async ({ page: _p, signIn: _s, cognito: _c, modules: _m, hire: _h }) => {
    phoneOnly('the picker and the one list are the phone layout');
    const fx: Fx = { page: _p, signIn: _s, cognito: _c, modules: _m, hire: _h };
    const board = await openBoard(fx);
    await expect(board.getByLabel('Stage', { exact: true }), 'the stage picker shows').toBeVisible();
    const cols = columns(board);
    const shown: Look[] = [];
    for (let i = 0; i < 5; i++) {
      const look = await lookOf(cols.nth(i));
      if (look.display !== 'none') shown.push(look);
    }
    expect(shown.length, 'one column shows').toBe(1);
    const only = shown[0]!;
    expect(only.bg, 'no background on the phone list').toBe(TRANSPARENT);
    expect(only.borderWidth, 'no edge on the phone list').toBe('0px');
    expect(only.padding, 'no padding on the phone list').toBe('0px');
    const sideways = await fx.page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
    expect(sideways, 'no sideways scroll at 390').toBe(false);
  });

  // ================================================================ AC-6 dark
  test('AC-6 In the dark theme a Board column is the dark page surface with the dark edge (not the older darker sunken colour), and the cards inside stay raised above it', async ({ page: _p, signIn: _s, cognito: _c, modules: _m, hire: _h }) => {
    desktopOnly('the columns show at 1280; the dark phone list has no column colour (AC-5)');
    const fx: Fx = { page: _p, signIn: _s, cognito: _c, modules: _m, hire: _h };
    const board = await openBoard(fx);
    await still(fx.page);
    await fx.page.emulateMedia({ colorScheme: 'dark' });
    await fx.page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
    const surface = await token(fx.page, 'background-color', 'var(--elevation-surface)');
    const sunken = await token(fx.page, 'background-color', 'var(--elevation-surface-sunken)');
    const raised = await token(fx.page, 'background-color', 'var(--elevation-surface-raised)');
    const edge = await token(fx.page, 'border-top-color', 'var(--color-border)');
    expect(surface, 'the dark theme is on (its surface is not white)').not.toBe(WHITE);
    const col = columns(board).nth(1);
    const look = await lookOf(col);
    expect(look.bg, 'dark column is the dark surface').toBe(surface);
    expect(look.bg, 'dark column is not the dark sunken colour').not.toBe(sunken);
    expect(look.borderColor, 'dark column edge is the dark border colour').toBe(edge);
    expect(look.borderColor, 'the dark edge can be told from the dark column').not.toBe(look.bg);
    expect(look.borderWidth).toBe('1px');
    const card = await lookOf(board.locator('.pp-pipeline__card').first());
    expect(card.bg, 'dark cards stay raised').toBe(raised);
    expect(card.bg, 'dark cards can be told from the dark column').not.toBe(look.bg);
  });

  // ================================================================ AC-7 the beige that stays
  test('AC-7 The public site\'s Board picture keeps its beige columns (a different part of the design system), and the sunken beige colour itself is unchanged', async ({ page }) => {
    desktopOnly('one look is enough');
    await page.goto('/product/recruitment');
    const cols = page.locator('[id="hiring-board"] .pp-site-board__col');
    await expect(cols.first()).toBeAttached();
    expect(await cols.count(), 'the site Board has its columns').toBeGreaterThanOrEqual(4);
    const sunken = await token(page, 'background-color', 'var(--elevation-surface-sunken)');
    expect(sunken, 'the sunken token is still cream').toBe('rgb(243, 238, 229)');
    for (let i = 0; i < (await cols.count()); i++) expect((await lookOf(cols.nth(i))).bg, `site Board column ${i + 1} stays beige`).toBe(sunken);
  });

  // ================================================================ AC-8 console
  test('AC-8 The Board opens with no console error and nothing is sent that was not sent before the colour change', async ({ page: _p, signIn: _s, cognito: _c, modules: _m, hire: _h }) => {
    const fx: Fx = { page: _p, signIn: _s, cognito: _c, modules: _m, hire: _h };
    const errors = watchErrors(fx.page);
    const board = await openBoard(fx);
    await quiet(fx.page);
    await expect(columns(board).first()).toBeAttached();
    expect(errors, 'no console error').toEqual([]);
    expect(fx.hire!.to('POST', /./), 'opening the board only reads').toEqual([]);
    expect(fx.hire!.to('PUT', /./), 'opening the board only reads').toEqual([]);
  });
});

